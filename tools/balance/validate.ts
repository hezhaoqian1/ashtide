/**
 * Schema, bounds, anti-filler rule-mutation, referential integrity,
 * and originality validator for Ashtide game data bundles.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import { isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import {
  DEFAULT_TURRET_SPEC,
  MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
  REDLINE_MAX_RATIO,
  REDLINE_MIN_RATIO,
  ROAD_LEFT,
  ROAD_RIGHT,
  THROTTLE_TIERS,
} from '../../src/sim/constants.ts';
import {
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
} from '../../src/sim/engine.ts';
import { MAX_DEPLOYABLES } from '../../src/sim/types.ts';
import {
  BURN_SOURCE_EFFECT_KINDS,
  STATUS_SOURCE_EFFECT_KINDS,
} from '../../src/data/draft.ts';
import {
  ASHLING_ARCHETYPES,
  CARD_CATEGORIES,
  CARD_RARITIES,
  HEAT_MAX,
  LANE_HALF_WIDTH,
  RECOIL_TIERS,
  ROAD_LENGTH,
  RULE_CARD_DRAFT_TIDES,
  RULE_TARGETS,
  RULE_TRIGGERS,
  TIDEBRINGER_DEATH_TIERS,
  TIDEBRINGER_IDS,
  TIDE_PHASES,
  TURRET_DELIVERIES,
  TURRET_IDS,
} from '../../src/data/types.ts';
import type {
  AshlingArchetype,
  AshlingDef,
  CardEffect,
  DraftableCardDef,
  FieldTuningDef,
  TidebringerDef,
  TidebringerId,
  TidebringerSummonDef,
  TideDef,
  TurretDef,
  UpgradeCardDef,
} from '../../src/data/types.ts';
import { cardProvidesStatusSource } from '../../src/data/draft.ts';
import { CARD_ARCHETYPES } from '../../src/data/cardsExpansion.ts';
import type {
  AllExpansionCardEffect,
  AnyExpansionUpgradeCardDef,
  CardVisualMeta,
} from '../../src/data/cardsExpansion.ts';
import {
  ASHLING_ELITE_AFFIX_IDS,
  ASHLING_ELITE_DEBUT_TIDE,
  ASHLING_ELITE_HARDNESS_CAP,
} from '../../src/data/ashlingsExpansion.ts';
import type {
  AshlingDebutMeta,
  AshlingEliteAffixDef,
  AshlingEliteTideSchedule,
  AshlingEliteVariantDef,
  AshlingTideReplacementRule,
  ExpansionAshlingDef,
} from '../../src/data/ashlingsExpansion.ts';

export interface GameDataBundle {
  readonly turrets: readonly TurretDef[];
  readonly cards: readonly UpgradeCardDef[];
  readonly ashlings: readonly AshlingDef[];
  readonly tides: readonly TideDef[];
  readonly tunings?: readonly FieldTuningDef[];
  readonly tidebringers?: readonly TidebringerDef[];
  readonly expansionCards?: readonly AnyExpansionUpgradeCardDef[];
  readonly cardVisualMeta?: Readonly<Record<string, CardVisualMeta>>;
  readonly expansionAshlings?: readonly ExpansionAshlingDef[];
  readonly ashlingDebutByTide?: Readonly<Record<number, AshlingDebutMeta>>;
  readonly expansionTideReplacements?: Readonly<Record<number, AshlingTideReplacementRule>>;
  readonly tidebringerExpansionSummonOverrides?: Readonly<
    Partial<Record<TidebringerId, Readonly<Partial<Record<1 | 2 | 3, TidebringerSummonDef>>>>>
  >;
  readonly eliteAffixes?: readonly AshlingEliteAffixDef[];
  readonly eliteVariants?: readonly AshlingEliteVariantDef[];
  readonly eliteSchedule?: Readonly<Record<number, readonly AshlingEliteTideSchedule[]>>;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: string[];
  readonly warnings: string[];
}

const EXPECTED_TIDE_COUNT = 20;
const MAX_DRAFTABLE_RULE_TIDE = Math.max(...RULE_CARD_DRAFT_TIDES) + 1;
const ELITE_TIDE_NUMBERS: readonly number[] = [5, 10, 15, 20];
// Live 60Hz src/sim/ world highway geometry (ROAD_LEFT=50..ROAD_RIGHT=490 -> half-width 220px, TURRET_Y=860 - DEFENSE_LINE_Y=820 = 40px, 0.75 px/road-unit)
const WORLD_ROAD_HALF_WIDTH_PX = 220;
const WORLD_TURRET_DEFENSE_GAP_PX = 40;
const ROAD_TO_WORLD_SCALE = 0.75;

/**
 * Dual-engine 2D worst-case turret reach: covers BOTH 1D/2D road-unit corridor
 * hypot(roadRange, LANE_HALF_WIDTH) AND live 60Hz src/sim/ world-pixel corner
 * hypot(220 - enemyRadiusPx, 40 + 0.75 * roadRange) so neither engine can soft-lock.
 */
function computeWorstCase2DReach(roadRange: number, enemyRadiusPx = 12): number {
  const road2d = Math.ceil(Math.hypot(roadRange, LANE_HALF_WIDTH));
  const clampedRadius = Math.max(0, Math.min(WORLD_ROAD_HALF_WIDTH_PX - 1, enemyRadiusPx));
  const world2d = Math.ceil(
    Math.hypot(
      WORLD_ROAD_HALF_WIDTH_PX - clampedRadius,
      WORLD_TURRET_DEFENSE_GAP_PX + ROAD_TO_WORLD_SCALE * roadRange,
    ),
  );
  return Math.max(road2d, world2d);
}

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
      if (
        !isFiniteNum(effect.countMultiplier) ||
        !Number.isInteger(effect.countMultiplier) ||
        effect.countMultiplier < 2
      ) {
        errors.push(`${cardContext}[split_projectile]: countMultiplier must be an integer >= 2`);
      }
      if (!isFiniteNum(effect.spreadAddDeg) || effect.spreadAddDeg < 10) {
        errors.push(`${cardContext}[split_projectile]: spreadAddDeg must be >= 10`);
      }
      const hasDownside = isFiniteNum(effect.damageMultiplier) && effect.damageMultiplier < 1;
      if (!isFiniteNum(effect.damageMultiplier) || effect.damageMultiplier <= 0 || effect.damageMultiplier >= 1) {
        errors.push(`${cardContext}[split_projectile]: damageMultiplier must be in (0, 1) to enforce trade-off`);
      }
      if (
        isFiniteNum(effect.countMultiplier) &&
        isFiniteNum(effect.damageMultiplier) &&
        effect.countMultiplier * effect.damageMultiplier > 1.35 + 1e-9
      ) {
        errors.push(
          `${cardContext}[split_projectile]: countMultiplier * damageMultiplier (${(effect.countMultiplier * effect.damageMultiplier).toFixed(3)}) must be <= 1.35 to prevent pure DPS stat-sticks`,
        );
      }
      if (!isFiniteNum(effect.pierceDelta) || !Number.isInteger(effect.pierceDelta) || effect.pierceDelta > 0) {
        errors.push(`${cardContext}[split_projectile]: pierceDelta must be a finite integer <= 0`);
      }
      if (
        isFiniteNum(effect.countMultiplier) &&
        isFiniteNum(effect.damageMultiplier) &&
        isFiniteNum(effect.pierceDelta) &&
        effect.pierceDelta >= 0 &&
        (effect.countMultiplier * effect.damageMultiplier > 1.25 + 1e-9 ||
          !isFiniteNum(effect.spreadAddDeg) ||
          effect.spreadAddDeg < 22 - 1e-9)
      ) {
        errors.push(
          `${cardContext}[split_projectile]: pierceDelta >= 0 requires spreadAddDeg >= 22 and countMultiplier * damageMultiplier <= 1.25 to prevent tight boss-melting stat-sticks`,
        );
      }
      if (
        isFiniteNum(effect.countMultiplier) &&
        isFiniteNum(effect.damageMultiplier) &&
        effect.countMultiplier * effect.damageMultiplier > 1.25 + 1e-9 &&
        !(
          isFiniteNum(effect.pierceDelta) &&
          effect.pierceDelta <= -1 &&
          isFiniteNum(effect.spreadAddDeg) &&
          effect.spreadAddDeg >= 18 - 1e-9
        )
      ) {
        errors.push(
          `${cardContext}[split_projectile]: countMultiplier * damageMultiplier > 1.25 requires both pierceDelta <= -1 and spreadAddDeg >= 18 to prevent tight boss-melting stat-sticks`,
        );
      }
      if (
        !isFiniteNum(effect.blastRadiusMultiplier) ||
        effect.blastRadiusMultiplier <= 0 ||
        effect.blastRadiusMultiplier > 1 + 1e-9
      ) {
        errors.push(`${cardContext}[split_projectile]: blastRadiusMultiplier must be in (0, 1]`);
      }
      return { hasDownside };
    }

    case 'kill_heat_vent': {
      if (!isFiniteNum(effect.heatRefund) || effect.heatRefund <= 0 || effect.heatRefund > HEAT_MAX) {
        errors.push(`${cardContext}[kill_heat_vent]: heatRefund must be in (0, ${HEAT_MAX}]`);
      }
      if (
        !isFiniteNum(effect.maxHeatRefundPerSec) ||
        effect.maxHeatRefundPerSec <= 0 ||
        effect.maxHeatRefundPerSec > HEAT_MAX ||
        (isFiniteNum(effect.heatRefund) && effect.maxHeatRefundPerSec < effect.heatRefund)
      ) {
        errors.push(
          `${cardContext}[kill_heat_vent]: maxHeatRefundPerSec is required and must be in [heatRefund, ${HEAT_MAX}]`,
        );
      }
      if (!isFiniteNum(effect.overheatLockCutSec) || effect.overheatLockCutSec < 0 || effect.overheatLockCutSec > 0.5 + 1e-9) {
        errors.push(`${cardContext}[kill_heat_vent]: overheatLockCutSec must be in [0, 0.50]`);
      }
      if (
        !isFiniteNum(effect.maxLockCutRatio) ||
        effect.maxLockCutRatio <= 0 ||
        effect.maxLockCutRatio > 0.75
      ) {
        errors.push(`${cardContext}[kill_heat_vent]: maxLockCutRatio is required and must be in (0, 0.75]`);
      }
      const hasDownside =
        isFiniteNum(effect.passiveCoolMultiplier) && effect.passiveCoolMultiplier <= 0.85 + 1e-9;
      if (
        !isFiniteNum(effect.passiveCoolMultiplier) ||
        effect.passiveCoolMultiplier <= 0 ||
        effect.passiveCoolMultiplier > 0.85 + 1e-9
      ) {
        errors.push(
          `${cardContext}[kill_heat_vent]: passiveCoolMultiplier must be in (0, 0.85] to enforce meaningful cooling trade-off`,
        );
      }
      return { hasDownside };
    }

    case 'missing_hp_overdrive': {
      if (
        !isFiniteNum(effect.fireRatePer10PctMissing) ||
        effect.fireRatePer10PctMissing <= 0 ||
        effect.fireRatePer10PctMissing > 0.25 + 1e-9
      ) {
        errors.push(`${cardContext}[missing_hp_overdrive]: fireRatePer10PctMissing must be in (0, 0.25]`);
      }
      if (!isFiniteNum(effect.heatPerShotPer10PctMissing) || effect.heatPerShotPer10PctMissing < 0.005 - 1e-9) {
        errors.push(`${cardContext}[missing_hp_overdrive]: heatPerShotPer10PctMissing must be >= 0.005`);
      }
      if (
        isFiniteNum(effect.fireRatePer10PctMissing) &&
        isFiniteNum(effect.heatPerShotPer10PctMissing) &&
        effect.heatPerShotPer10PctMissing < effect.fireRatePer10PctMissing * 0.45 - 1e-9
      ) {
        errors.push(
          `${cardContext}[missing_hp_overdrive]: heatPerShotPer10PctMissing (${effect.heatPerShotPer10PctMissing}) must be >= 0.45 * fireRatePer10PctMissing (${(effect.fireRatePer10PctMissing * 0.45).toFixed(4)}) to prevent Tier-0 Redline zero-overheat steamroll`,
        );
      }
      if (
        !isFiniteNum(effect.tideRepairMultiplier) ||
        effect.tideRepairMultiplier < 0 ||
        effect.tideRepairMultiplier > 0.65 + 1e-9
      ) {
        errors.push(`${cardContext}[missing_hp_overdrive]: tideRepairMultiplier must be in [0, 0.65]`);
      }
      const hasDownside =
        isFiniteNum(effect.heatPerShotPer10PctMissing) &&
        effect.heatPerShotPer10PctMissing >= 0.005 - 1e-9 &&
        isFiniteNum(effect.tideRepairMultiplier) &&
        effect.tideRepairMultiplier <= 0.65 + 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[missing_hp_overdrive]: must impose both heatPerShotPer10PctMissing >= 0.005 and tideRepairMultiplier <= 0.65`,
        );
      }
      return { hasDownside };
    }

    case 'overheat_blast': {
      if (!isFiniteNum(effect.damage) || effect.damage <= 0 || effect.damage > 300) {
        errors.push(`${cardContext}[overheat_blast]: damage must be in (0, 300]`);
      }
      if (!isFiniteNum(effect.radius) || effect.radius <= 0 || effect.radius > 300) {
        errors.push(`${cardContext}[overheat_blast]: radius must be in (0, 300]`);
      }
      if (!isFiniteNum(effect.knockback) || effect.knockback < 0 || effect.knockback > 250) {
        errors.push(`${cardContext}[overheat_blast]: knockback must be in [0, 250]`);
      }
      if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 1) {
        errors.push(`${cardContext}[overheat_blast]: armorShred must be in [0, 1]`);
      }
      if (
        effect.heatPerShotMultiplier === undefined ||
        !isFiniteNum(effect.heatPerShotMultiplier) ||
        effect.heatPerShotMultiplier < 1.03 - 1e-9
      ) {
        errors.push(`${cardContext}[overheat_blast]: heatPerShotMultiplier is required and must be >= 1.03`);
      }
      const hasDownside = isFiniteNum(effect.extraLockSec) && effect.extraLockSec >= 0.25 - 1e-9;
      if (!hasDownside) {
        errors.push(`${cardContext}[overheat_blast]: extraLockSec must be >= 0.25 to enforce trade-off`);
      }
      return { hasDownside };
    }

    case 'ricochet_on_hit': {
      if (!isFiniteNum(effect.bounces) || !Number.isInteger(effect.bounces) || effect.bounces < 1) {
        errors.push(`${cardContext}[ricochet_on_hit]: bounces must be an integer >= 1`);
      }
      if (!isFiniteNum(effect.searchRadius) || effect.searchRadius <= 0 || effect.searchRadius > 120) {
        errors.push(`${cardContext}[ricochet_on_hit]: searchRadius must be in (0, 120]`);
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
      if (
        !isFiniteNum(effect.bouncedDamageMultiplier) ||
        effect.bouncedDamageMultiplier <= 0 ||
        (isFiniteNum(effect.directDamageMultiplier) &&
          effect.bouncedDamageMultiplier <= effect.directDamageMultiplier + 1e-9)
      ) {
        errors.push(
          `${cardContext}[ricochet_on_hit]: bouncedDamageMultiplier must strictly exceed directDamageMultiplier`,
        );
      }
      if (
        isFiniteNum(effect.directDamageMultiplier) &&
        isFiniteNum(effect.bounces) &&
        isFiniteNum(effect.bouncedDamageMultiplier)
      ) {
        const totalRicochetMult =
          effect.directDamageMultiplier + effect.bounces * effect.bouncedDamageMultiplier;
        if (totalRicochetMult > 1.55 + 1e-9) {
          errors.push(
            `${cardContext}[ricochet_on_hit]: combined direct + bounced multiplier (${totalRicochetMult.toFixed(3)}) must be <= 1.55 to avoid must-pick horde DPS domination`,
          );
        }
      }
      return { hasDownside };
    }

    case 'tide_rush_wager': {
      if (!isFiniteNum(effect.spawnRateMultiplier) || effect.spawnRateMultiplier < 1.05 - 1e-9) {
        errors.push(`${cardContext}[tide_rush_wager]: spawnRateMultiplier must be >= 1.05 to prevent epsilon tempo bypass`);
      }
      if (!isFiniteNum(effect.enemySpeedMultiplier) || effect.enemySpeedMultiplier < 1.03 - 1e-9) {
        errors.push(`${cardContext}[tide_rush_wager]: enemySpeedMultiplier must be >= 1.03 to prevent epsilon tempo bypass`);
      }
      const hasTempoRisk =
        isFiniteNum(effect.spawnRateMultiplier) &&
        effect.spawnRateMultiplier >= 1.05 - 1e-9 &&
        isFiniteNum(effect.enemySpeedMultiplier) &&
        effect.enemySpeedMultiplier >= 1.03 - 1e-9;
      if (!hasTempoRisk) {
        errors.push(
          `${cardContext}[tide_rush_wager]: requires spawnRateMultiplier >= 1.05 and enemySpeedMultiplier >= 1.03`,
        );
      }
      const hasBreachRisk =
        isFiniteNum(effect.breachDamageTakenMultiplier) &&
        effect.breachDamageTakenMultiplier >= 1.25 - 1e-9;
      if (!hasBreachRisk) {
        errors.push(
          `${cardContext}[tide_rush_wager]: breachDamageTakenMultiplier must be >= 1.25 to enforce non-zero breach risk even on low-damage Ashlings`,
        );
      }
      if (
        effect.cleanClearMaxHullLossRatio !== undefined &&
        (!isFiniteNum(effect.cleanClearMaxHullLossRatio) ||
          effect.cleanClearMaxHullLossRatio < 0 ||
          effect.cleanClearMaxHullLossRatio > 0.08 + 1e-9)
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: optional cleanClearMaxHullLossRatio must be in [0, 0.08]`,
        );
      }
      if (
        effect.cleanClearMaxHullLossRatio !== undefined &&
        isFiniteNum(effect.cleanClearMaxHullLossRatio) &&
        isFiniteNum(effect.breachDamageTakenMultiplier) &&
        effect.breachDamageTakenMultiplier > 0 &&
        effect.cleanClearMaxHullLossRatio / effect.breachDamageTakenMultiplier > 0.055 + 1e-9
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: effective raw hull-loss allowance cleanClearMaxHullLossRatio/breachDamageTakenMultiplier (${(effect.cleanClearMaxHullLossRatio / effect.breachDamageTakenMultiplier).toFixed(4)}) must be <= 0.055 to enforce strict clean-clear discipline`,
        );
      }
      if (
        !isFiniteNum(effect.cleanClearNextTideArmorShredBonus) ||
        effect.cleanClearNextTideArmorShredBonus < 0 ||
        effect.cleanClearNextTideArmorShredBonus > 0.45 + 1e-9
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: cleanClearNextTideArmorShredBonus must be in [0, 0.45]`,
        );
      }
      if (
        !isFiniteNum(effect.cleanClearNextTideDamageBonus) ||
        effect.cleanClearNextTideDamageBonus < 0 ||
        effect.cleanClearNextTideDamageBonus > 0.35 + 1e-9
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: cleanClearNextTideDamageBonus must be in [0, 0.35]`,
        );
      }
      if (
        isFiniteNum(effect.cleanClearNextTideDamageBonus) &&
        isFiniteNum(effect.cleanClearNextTideArmorShredBonus) &&
        effect.cleanClearNextTideDamageBonus + 0.5 * effect.cleanClearNextTideArmorShredBonus > 0.3 + 1e-9
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: combined reward score dmg + 0.5*shred (${(effect.cleanClearNextTideDamageBonus + 0.5 * effect.cleanClearNextTideArmorShredBonus).toFixed(3)}) must be <= 0.30 to prevent must-pick snowball dominance`,
        );
      }
      if (
        !isFiniteNum(effect.cleanClearExtraDraftChoices) ||
        !Number.isInteger(effect.cleanClearExtraDraftChoices) ||
        effect.cleanClearExtraDraftChoices < 0 ||
        effect.cleanClearExtraDraftChoices > 2
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: cleanClearExtraDraftChoices must be an integer in [0, 2]`,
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

    case 'cold_bore_burst': {
      const validCold =
        isFiniteNum(effect.coldThreshold) && effect.coldThreshold > 0 && effect.coldThreshold <= 40 + 1e-9;
      if (!validCold) {
        errors.push(
          `${cardContext}[cold_bore_burst]: coldThreshold must be in (0, 40] (strictly below 70-90% Redline band to block Redline-stacking stat-sticks)`,
        );
      }
      const validHot =
        isFiniteNum(effect.hotThreshold) && effect.hotThreshold > 0 && effect.hotThreshold < HEAT_MAX;
      if (!validHot) {
        errors.push(`${cardContext}[cold_bore_burst]: hotThreshold must be in (0, ${HEAT_MAX})`);
      }
      if (validCold && validHot && effect.coldThreshold >= effect.hotThreshold) {
        errors.push(
          `${cardContext}[cold_bore_burst]: coldThreshold (${effect.coldThreshold}) must be < hotThreshold (${effect.hotThreshold})`,
        );
      } else if (validCold && validHot && effect.hotThreshold - effect.coldThreshold < 15 - 1e-9) {
        errors.push(
          `${cardContext}[cold_bore_burst]: hotThreshold (${effect.hotThreshold}) - coldThreshold (${effect.coldThreshold}) must be >= 15 to enforce a genuine neutral band`,
        );
      }
      if (
        !isFiniteNum(effect.coldDamageMultiplier) ||
        effect.coldDamageMultiplier <= 1 ||
        effect.coldDamageMultiplier > 1.6 + 1e-9
      ) {
        errors.push(`${cardContext}[cold_bore_burst]: coldDamageMultiplier must be in (1, 1.60]`);
      }
      // [Commit 6D / R47-SYS-2] Optional shield-only cold-bore multiplier contract (for Core Slice K anti-shield cold-sniper differentiation)
      if (
        effect.coldShieldDamageMultiplier !== undefined &&
        (!isFiniteNum(effect.coldShieldDamageMultiplier) ||
          effect.coldShieldDamageMultiplier < 1 - 1e-9 ||
          effect.coldShieldDamageMultiplier > 1.6 + 1e-9)
      ) {
        errors.push(`${cardContext}[cold_bore_burst]: optional coldShieldDamageMultiplier must be in [1.0, 1.60]`);
      }
      if (
        !isFiniteNum(effect.coldArmorShredBonus) ||
        effect.coldArmorShredBonus < 0 ||
        effect.coldArmorShredBonus > 0.35 + 1e-9
      ) {
        errors.push(`${cardContext}[cold_bore_burst]: coldArmorShredBonus must be in [0, 0.35]`);
      }
      // [Commit 7I / #751 Core Slice AU R2] Optional integer coldPierceBonus contract (mirrors src/sim/upgrades.ts:2099-2110 [0, 1])
      if (
        effect.coldPierceBonus !== undefined &&
        (!isFiniteNum(effect.coldPierceBonus) ||
          !Number.isInteger(effect.coldPierceBonus) ||
          effect.coldPierceBonus < 0 ||
          effect.coldPierceBonus > 1)
      ) {
        errors.push(`${cardContext}[cold_bore_burst]: optional coldPierceBonus must be an integer in [0, 1]`);
      }
      const hasHotDownside =
        isFiniteNum(effect.hotDamageMultiplier) &&
        effect.hotDamageMultiplier > 0 &&
        effect.hotDamageMultiplier <= 0.85 + 1e-9;
      if (!hasHotDownside) {
        errors.push(
          `${cardContext}[cold_bore_burst]: hotDamageMultiplier must be in (0, 0.85] to enforce trade-off`,
        );
      }
      const hasCoolDownside =
        isFiniteNum(effect.passiveCoolMultiplier) &&
        effect.passiveCoolMultiplier > 0 &&
        effect.passiveCoolMultiplier <= 0.92 + 1e-9;
      if (!hasCoolDownside) {
        errors.push(
          `${cardContext}[cold_bore_burst]: passiveCoolMultiplier must be in (0, 0.92] to prevent zero-cost cold-tap stat sticks`,
        );
      }
      if (
        isFiniteNum(effect.coldDamageMultiplier) &&
        isFiniteNum(effect.passiveCoolMultiplier) &&
        effect.coldDamageMultiplier * effect.passiveCoolMultiplier > 1.38 + 1e-9
      ) {
        errors.push(
          `${cardContext}[cold_bore_burst]: coldDamageMultiplier * passiveCoolMultiplier (${(effect.coldDamageMultiplier * effect.passiveCoolMultiplier).toFixed(4)}) must be <= 1.38 so cold-bore sustained DPS cannot obsolete 1.45x Redline`,
        );
      }
      if (
        validCold &&
        validHot &&
        effect.coldThreshold < effect.hotThreshold &&
        isFiniteNum(effect.coldDamageMultiplier) &&
        isFiniteNum(effect.hotDamageMultiplier)
      ) {
        const uniformBlindEv =
          (effect.coldThreshold * effect.coldDamageMultiplier +
            (effect.hotThreshold - effect.coldThreshold) * 1.0 +
            (HEAT_MAX - effect.hotThreshold) * effect.hotDamageMultiplier) /
          HEAT_MAX;
        if (uniformBlindEv > 1 + 1e-9) {
          errors.push(
            `${cardContext}[cold_bore_burst]: uniform blind-fire EV (${uniformBlindEv.toFixed(4)}) must be <= 1.0 so holding LMB is never a disguised stat-stick`,
          );
        }
      }
      return { hasDownside: hasHotDownside && hasCoolDownside };
    }

    case 'charge_release_cadence': {
      if (
        !isFiniteNum(effect.damageMultiplier) ||
        effect.damageMultiplier <= 1 ||
        effect.damageMultiplier > 2.0 + 1e-9
      ) {
        errors.push(`${cardContext}[charge_release_cadence]: damageMultiplier must be in (1, 2.0]`);
      }
      if (
        !isFiniteNum(effect.pierceBonus) ||
        !Number.isInteger(effect.pierceBonus) ||
        effect.pierceBonus < 0 ||
        effect.pierceBonus > 2
      ) {
        errors.push(`${cardContext}[charge_release_cadence]: pierceBonus must be an integer in [0, 2]`);
      }
      if (
        !isFiniteNum(effect.knockbackMultiplier) ||
        effect.knockbackMultiplier < 1 ||
        effect.knockbackMultiplier > 2.2 + 1e-9
      ) {
        errors.push(`${cardContext}[charge_release_cadence]: knockbackMultiplier must be in [1, 2.20]`);
      }
      const hasFireRateDownside =
        isFiniteNum(effect.fireRateMultiplier) &&
        effect.fireRateMultiplier > 0 &&
        effect.fireRateMultiplier <= 0.75 + 1e-9;
      if (!hasFireRateDownside) {
        errors.push(
          `${cardContext}[charge_release_cadence]: fireRateMultiplier must be in (0, 0.75] to enforce heavy-charge cadence trade-off`,
        );
      }
      const hasHeatDownside =
        isFiniteNum(effect.heatPerShotMultiplier) && effect.heatPerShotMultiplier >= 1.35 - 1e-9;
      if (!hasHeatDownside) {
        errors.push(
          `${cardContext}[charge_release_cadence]: heatPerShotMultiplier must be >= 1.35 to enforce per-shot overheat spike trade-off`,
        );
      }
      if (
        isFiniteNum(effect.fireRateMultiplier) &&
        isFiniteNum(effect.damageMultiplier) &&
        effect.fireRateMultiplier * effect.damageMultiplier > 1 + 1e-9
      ) {
        errors.push(
          `${cardContext}[charge_release_cadence]: fireRateMultiplier * damageMultiplier (${(effect.fireRateMultiplier * effect.damageMultiplier).toFixed(3)}) must be <= 1.0 so single-target DPS is not a free stat upgrade`,
        );
      }
      if (
        isFiniteNum(effect.damageMultiplier) &&
        isFiniteNum(effect.heatPerShotMultiplier) &&
        effect.heatPerShotMultiplier > 0 &&
        effect.damageMultiplier / effect.heatPerShotMultiplier > 0.98 + 1e-9
      ) {
        errors.push(
          `${cardContext}[charge_release_cadence]: damageMultiplier / heatPerShotMultiplier (${(effect.damageMultiplier / effect.heatPerShotMultiplier).toFixed(4)}) must be <= 0.98 so heat-limited single-target DPS pays a real trade-off for +pierce`,
        );
      }
      return { hasDownside: hasFireRateDownside && hasHeatDownside };
    }

    case 'alternating_salvo_polarity': {
      if (
        !isFiniteNum(effect.oddArmorShredBonus) ||
        effect.oddArmorShredBonus <= 0 ||
        effect.oddArmorShredBonus > 0.75 + 1e-9
      ) {
        errors.push(`${cardContext}[alternating_salvo_polarity]: oddArmorShredBonus must be in (0, 0.75]`);
      }
      if (
        effect.oddShieldDamageMultiplier !== undefined &&
        (!isFiniteNum(effect.oddShieldDamageMultiplier) ||
          effect.oddShieldDamageMultiplier < 1 - 1e-9 ||
          effect.oddShieldDamageMultiplier > 1.6 + 1e-9)
      ) {
        errors.push(
          `${cardContext}[alternating_salvo_polarity]: optional oddShieldDamageMultiplier must be in [1.0, 1.60]`,
        );
      }
      if (
        !isFiniteNum(effect.oddKnockbackMultiplier) ||
        effect.oddKnockbackMultiplier < 0 ||
        effect.oddKnockbackMultiplier > 0.5 + 1e-9
      ) {
        errors.push(`${cardContext}[alternating_salvo_polarity]: oddKnockbackMultiplier must be in [0, 0.50]`);
      }
      if (
        !isFiniteNum(effect.evenDamageMultiplier) ||
        effect.evenDamageMultiplier <= 1 ||
        effect.evenDamageMultiplier > 1.35 + 1e-9
      ) {
        errors.push(`${cardContext}[alternating_salvo_polarity]: evenDamageMultiplier must be in (1, 1.35]`);
      }
      if (
        !isFiniteNum(effect.evenKnockbackMultiplier) ||
        effect.evenKnockbackMultiplier <= 1 ||
        effect.evenKnockbackMultiplier > 3.0 + 1e-9
      ) {
        errors.push(`${cardContext}[alternating_salvo_polarity]: evenKnockbackMultiplier must be in (1, 3.0]`);
      }
      if (
        isFiniteNum(effect.oddKnockbackMultiplier) &&
        isFiniteNum(effect.evenKnockbackMultiplier) &&
        (effect.oddKnockbackMultiplier + effect.evenKnockbackMultiplier) / 2 > 1.35 + 1e-9
      ) {
        errors.push(
          `${cardContext}[alternating_salvo_polarity]: average knockback multiplier (${((effect.oddKnockbackMultiplier + effect.evenKnockbackMultiplier) / 2).toFixed(3)}) must be <= 1.35 to prevent blind auto-fire knockback stat upgrades`,
        );
      }
      const hasOddDamageDownside =
        isFiniteNum(effect.oddDamageMultiplier) &&
        effect.oddDamageMultiplier > 0 &&
        effect.oddDamageMultiplier <= 0.9 + 1e-9;
      if (!hasOddDamageDownside) {
        errors.push(
          `${cardContext}[alternating_salvo_polarity]: oddDamageMultiplier must be in (0, 0.90] to enforce trade-off`,
        );
      }
      const hasEvenShredDownside =
        isFiniteNum(effect.evenArmorShredMultiplier) &&
        effect.evenArmorShredMultiplier >= 0 &&
        effect.evenArmorShredMultiplier <= 0.1 + 1e-9;
      if (!hasEvenShredDownside) {
        errors.push(
          `${cardContext}[alternating_salvo_polarity]: evenArmorShredMultiplier must be in [0, 0.10] to enforce meaningful armor-shred trade-off`,
        );
      }
      if (
        isFiniteNum(effect.oddDamageMultiplier) &&
        isFiniteNum(effect.evenDamageMultiplier) &&
        (effect.oddDamageMultiplier + effect.evenDamageMultiplier) / 2 > 1 + 1e-9
      ) {
        errors.push(
          `${cardContext}[alternating_salvo_polarity]: average raw damage multiplier (${((effect.oddDamageMultiplier + effect.evenDamageMultiplier) / 2).toFixed(3)}) must be <= 1.0 to prevent blind single-target stat upgrades`,
        );
      }
      return { hasDownside: hasOddDamageDownside && hasEvenShredDownside };
    }

    case 'corpse_shrapnel_burst': {
      // [Commit 6W / R73B-3b] Bounds calibrated to live src/sim/engine.ts:4645-4703 dual-body-radius 2D world-px reach (radius*0.75 + targetRad + otherRad)
      if (!isFiniteNum(effect.radius) || effect.radius < 30 - 1e-9 || effect.radius > 42 + 1e-9) {
        errors.push(`${cardContext}[corpse_shrapnel_burst]: radius must be in [30, 42] under live dual-body-radius reach`);
      }
      if (
        !isFiniteNum(effect.maxHpDamageRatio) ||
        effect.maxHpDamageRatio < 0.075 - 1e-9 ||
        effect.maxHpDamageRatio > 0.11 + 1e-9
      ) {
        errors.push(`${cardContext}[corpse_shrapnel_burst]: maxHpDamageRatio must be in [0.075, 0.11] under live dual-body-radius reach`);
      }
      if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 1) {
        errors.push(`${cardContext}[corpse_shrapnel_burst]: armorShred must be in [0, 1]`);
      }
      if (
        !isFiniteNum(effect.healthyTargetThreshold) ||
        effect.healthyTargetThreshold <= 0 ||
        effect.healthyTargetThreshold > 0.7 + 1e-9
      ) {
        errors.push(`${cardContext}[corpse_shrapnel_burst]: healthyTargetThreshold must be in (0, 0.70]`);
      }
      const hasDownside =
        isFiniteNum(effect.healthyTargetDamageMultiplier) &&
        effect.healthyTargetDamageMultiplier > 0 &&
        effect.healthyTargetDamageMultiplier <= 0.8 + 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[corpse_shrapnel_burst]: healthyTargetDamageMultiplier must be in (0, 0.80] to enforce trade-off`,
        );
      }
      return { hasDownside };
    }

    case 'impact_snare_anchor': {
      if (
        !isFiniteNum(effect.slowSpeedMultiplier) ||
        effect.slowSpeedMultiplier < 0.35 - 1e-9 ||
        effect.slowSpeedMultiplier >= 1
      ) {
        errors.push(`${cardContext}[impact_snare_anchor]: slowSpeedMultiplier must be in [0.35, 1)`);
      }
      if (!isFiniteNum(effect.durationSec) || effect.durationSec <= 0 || effect.durationSec > 5.0 + 1e-9) {
        errors.push(`${cardContext}[impact_snare_anchor]: durationSec must be in (0, 5.0]`);
      }
      const hasKnockbackDownside =
        isFiniteNum(effect.knockbackMultiplier) &&
        effect.knockbackMultiplier >= 0 &&
        effect.knockbackMultiplier <= 0.2 + 1e-9;
      if (!hasKnockbackDownside) {
        errors.push(
          `${cardContext}[impact_snare_anchor]: knockbackMultiplier must be in [0, 0.20] to enforce meaningful knockback trade-off`,
        );
      }
      if (
        isFiniteNum(effect.slowSpeedMultiplier) &&
        effect.slowSpeedMultiplier < 0.5 &&
        isFiniteNum(effect.knockbackMultiplier) &&
        effect.knockbackMultiplier > 0.1 + 1e-9
      ) {
        errors.push(
          `${cardContext}[impact_snare_anchor]: strong snare (slowSpeedMultiplier=${effect.slowSpeedMultiplier} < 0.50) must cap knockbackMultiplier <= 0.10`,
        );
      }
      const hasDirectDamageDownside =
        isFiniteNum(effect.directDamageMultiplier) &&
        effect.directDamageMultiplier > 0 &&
        effect.directDamageMultiplier <= 0.96 + 1e-9;
      if (!hasDirectDamageDownside) {
        errors.push(
          `${cardContext}[impact_snare_anchor]: directDamageMultiplier must be in (0, 0.96] to enforce trade-off`,
        );
      }
      return { hasDownside: hasKnockbackDownside && hasDirectDamageDownside };
    }

    case 'long_range_acceleration': {
      const validNear =
        isFiniteNum(effect.nearThreshold) &&
        effect.nearThreshold >= 200 &&
        effect.nearThreshold < ROAD_LENGTH;
      if (!validNear) {
        errors.push(
          `${cardContext}[long_range_acceleration]: nearThreshold must be in [200, ${ROAD_LENGTH})`,
        );
      }
      const validFar =
        isFiniteNum(effect.farThreshold) &&
        effect.farThreshold > 0 &&
        effect.farThreshold <= ROAD_LENGTH;
      if (!validFar) {
        errors.push(
          `${cardContext}[long_range_acceleration]: farThreshold must be in (0, ${ROAD_LENGTH}]`,
        );
      }
      if (validNear && validFar && effect.farThreshold - effect.nearThreshold < 150 - 1e-9) {
        errors.push(
          `${cardContext}[long_range_acceleration]: farThreshold (${effect.farThreshold}) - nearThreshold (${effect.nearThreshold}) must be >= 150 to prevent wall-cliff EV gaming`,
        );
      }
      if (
        !isFiniteNum(effect.farDamageMultiplier) ||
        effect.farDamageMultiplier <= 1 ||
        effect.farDamageMultiplier > 1.4 + 1e-9
      ) {
        errors.push(`${cardContext}[long_range_acceleration]: farDamageMultiplier must be in (1, 1.40]`);
      }
      if (
        !isFiniteNum(effect.farCritChanceBonus) ||
        effect.farCritChanceBonus < 0 ||
        effect.farCritChanceBonus > 0.2 + 1e-9
      ) {
        errors.push(`${cardContext}[long_range_acceleration]: farCritChanceBonus must be in [0, 0.20]`);
      }
      const hasDownside =
        isFiniteNum(effect.nearDamageMultiplier) &&
        effect.nearDamageMultiplier >= 0.5 - 1e-9 &&
        effect.nearDamageMultiplier <= 0.85 + 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[long_range_acceleration]: nearDamageMultiplier must be in [0.50, 0.85] to enforce trade-off without cliff EV gaming`,
        );
      }
      if (effect.farPierceBonus !== undefined) {
        if (
          !isFiniteNum(effect.farPierceBonus) ||
          !Number.isInteger(effect.farPierceBonus) ||
          effect.farPierceBonus < 1 ||
          effect.farPierceBonus > 2
        ) {
          errors.push(
            `${cardContext}[long_range_acceleration]: optional farPierceBonus must be an integer in [1, 2] matching engine.ts:9562 LONG_RANGE_FAR_PIERCE_BONUS_MAX`,
          );
        }
      }
      return { hasDownside };
    }

    case 'regenerating_aegis_plate': {
      if (!isFiniteNum(effect.rechargeSec) || effect.rechargeSec <= 0) {
        errors.push(`${cardContext}[regenerating_aegis_plate]: rechargeSec must be > 0`);
      }
      const hasDownside =
        isFiniteNum(effect.maxHpMultiplier) &&
        effect.maxHpMultiplier > 0 &&
        effect.maxHpMultiplier <= 0.92 + 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[regenerating_aegis_plate]: maxHpMultiplier must be in (0, 0.92] to enforce trade-off`,
        );
      }
      // [Commit 6X / #13 Core Slice AF Contract] Validate optional active-aegis fields (kill-reforge + heat refund on block)
      if (effect.rechargeCutOnKillSec !== undefined) {
        if (
          !isFiniteNum(effect.rechargeCutOnKillSec) ||
          effect.rechargeCutOnKillSec < 0 ||
          effect.rechargeCutOnKillSec > 1.5 + 1e-9
        ) {
          errors.push(
            `${cardContext}[regenerating_aegis_plate]: rechargeCutOnKillSec must be in [0, 1.50]`,
          );
        }
        if (effect.rechargeCutOnKillSec > 0 && effect.minRechargeSec === undefined) {
          errors.push(
            `${cardContext}[regenerating_aegis_plate]: minRechargeSec is required when rechargeCutOnKillSec > 0`,
          );
        }
      }
      if (effect.minRechargeSec !== undefined) {
        if (
          !isFiniteNum(effect.minRechargeSec) ||
          effect.minRechargeSec < 1.5 - 1e-9 ||
          (isFiniteNum(effect.rechargeSec) && effect.minRechargeSec > effect.rechargeSec + 1e-9)
        ) {
          errors.push(
            `${cardContext}[regenerating_aegis_plate]: minRechargeSec must be in [1.50, rechargeSec]`,
          );
        }
      }
      if (effect.heatRefundOnBlock !== undefined) {
        if (
          !isFiniteNum(effect.heatRefundOnBlock) ||
          effect.heatRefundOnBlock < 0 ||
          effect.heatRefundOnBlock > 40 + 1e-9
        ) {
          errors.push(
            `${cardContext}[regenerating_aegis_plate]: heatRefundOnBlock must be in [0, 40]`,
          );
        }
      }
      return { hasDownside };
    }

    case 'hold_fire_field_repair': {
      if (!isFiniteNum(effect.holdDelaySec) || effect.holdDelaySec < 0.5 - 1e-9) {
        errors.push(`${cardContext}[hold_fire_field_repair]: holdDelaySec must be >= 0.50`);
      }
      if (!isFiniteNum(effect.repairPerSec) || effect.repairPerSec <= 0 || effect.repairPerSec > 12 + 1e-9) {
        errors.push(`${cardContext}[hold_fire_field_repair]: repairPerSec must be in (0, 12]`);
      }
      const hasDownside =
        isFiniteNum(effect.tideRepairMultiplier) &&
        effect.tideRepairMultiplier >= 0 &&
        effect.tideRepairMultiplier <= 0.7 + 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[hold_fire_field_repair]: tideRepairMultiplier must be in [0, 0.70] to enforce meaningful tide-repair trade-off`,
        );
      }
      if (!isFiniteNum(effect.maxRepairPerTide) || effect.maxRepairPerTide <= 0 || effect.maxRepairPerTide > 24 + 1e-9) {
        errors.push(`${cardContext}[hold_fire_field_repair]: maxRepairPerTide is required and must be in (0, 24]`);
      }
      // [Commit 7C / #708 Core Slice AO -> Commit 7J / #766 Core Slice AX R2] Optional post-hold empower contract bounds & cross-field consistency (mirrors src/sim/upgrades.ts:2203-2212)
      const rawEmpSec = effect.postHoldEmpowerSec;
      const rawEmpDmg = effect.postHoldDamageMultiplier;
      const rawEmpShred = effect.postHoldArmorShredBonus;
      const rawEmpMaxVolleys = effect.postHoldMaxVolleys;
      if (rawEmpSec !== undefined && (!isFiniteNum(rawEmpSec) || rawEmpSec < 0 || rawEmpSec > 2.0 + 1e-9)) {
        errors.push(`${cardContext}[hold_fire_field_repair]: postHoldEmpowerSec must be in [0, 2.0] when specified`);
      }
      if (rawEmpDmg !== undefined && (!isFiniteNum(rawEmpDmg) || rawEmpDmg < 1.0 - 1e-9 || rawEmpDmg > 1.35 + 1e-9)) {
        errors.push(`${cardContext}[hold_fire_field_repair]: postHoldDamageMultiplier must be in [1.0, 1.35] when specified`);
      }
      if (rawEmpShred !== undefined && (!isFiniteNum(rawEmpShred) || rawEmpShred < 0 || rawEmpShred > 0.25 + 1e-9)) {
        errors.push(`${cardContext}[hold_fire_field_repair]: postHoldArmorShredBonus must be in [0, 0.25] when specified`);
      }
      if (
        rawEmpMaxVolleys !== undefined &&
        (!isFiniteNum(rawEmpMaxVolleys) ||
          !Number.isInteger(rawEmpMaxVolleys) ||
          rawEmpMaxVolleys < 1 ||
          rawEmpMaxVolleys > MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS)
      ) {
        errors.push(
          `${cardContext}[hold_fire_field_repair]: postHoldMaxVolleys must be an integer in [1, ${MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS}] when specified`,
        );
      }
      const empSecVal = rawEmpSec !== undefined && isFiniteNum(rawEmpSec) ? rawEmpSec : 0;
      const empDmgVal = rawEmpDmg !== undefined && isFiniteNum(rawEmpDmg) ? rawEmpDmg : 1;
      const empShredVal = rawEmpShred !== undefined && isFiniteNum(rawEmpShred) ? rawEmpShred : 0;
      if (empSecVal > 0 && empDmgVal <= 1 + 1e-9 && empShredVal <= 1e-9) {
        errors.push(
          `${cardContext}[hold_fire_field_repair]: postHoldEmpowerSec > 0 requires postHoldDamageMultiplier > 1 or postHoldArmorShredBonus > 0`,
        );
      }
      if (empSecVal <= 0 && (empDmgVal > 1 + 1e-9 || empShredVal > 1e-9)) {
        errors.push(
          `${cardContext}[hold_fire_field_repair]: postHoldDamageMultiplier > 1 or postHoldArmorShredBonus > 0 requires postHoldEmpowerSec > 0`,
        );
      }
      if (empSecVal <= 0 && rawEmpMaxVolleys !== undefined) {
        errors.push(
          `${cardContext}[hold_fire_field_repair]: postHoldMaxVolleys requires postHoldEmpowerSec > 0`,
        );
      }
      return { hasDownside };
    }

    case 'hit_triggered_counter_salvo': {
      if (
        !isFiniteNum(effect.counterShots) ||
        !Number.isInteger(effect.counterShots) ||
        effect.counterShots < 1 ||
        effect.counterShots > 2
      ) {
        errors.push(`${cardContext}[hit_triggered_counter_salvo]: counterShots must be an integer in [1, 2]`);
      }
      if (
        !isFiniteNum(effect.heatRefundOnHit) ||
        effect.heatRefundOnHit < 0 ||
        effect.heatRefundOnHit > 4 + 1e-9
      ) {
        errors.push(`${cardContext}[hit_triggered_counter_salvo]: heatRefundOnHit must be in [0, 4]`);
      }
      const effectiveCounterPayload =
        isFiniteNum(effect.counterShots)
          ? effect.counterShots * (effect.counterDamageMultiplier ?? 1)
          : Number.NaN;
      if (!isFiniteNum(effectiveCounterPayload) || effectiveCounterPayload > 1.1 + 1e-9) {
        errors.push(
          `${cardContext}[hit_triggered_counter_salvo]: counterShots * counterDamageMultiplier (${Number.isFinite(effectiveCounterPayload) ? effectiveCounterPayload.toFixed(2) : 'NaN'}) must be <= 1.10`,
        );
      }
      const hasDownside = isFiniteNum(effect.fireStaggerSec) && effect.fireStaggerSec >= 0.25 - 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[hit_triggered_counter_salvo]: fireStaggerSec must be >= 0.25 to enforce trade-off`,
        );
      }
      if (
        !isFiniteNum(effect.counterCooldownSec) ||
        effect.counterCooldownSec < 0.5 - 1e-9
      ) {
        errors.push(
          `${cardContext}[hit_triggered_counter_salvo]: counterCooldownSec must be a finite number >= 0.50`,
        );
      } else if (hasDownside && effect.fireStaggerSec >= effect.counterCooldownSec) {
        errors.push(
          `${cardContext}[hit_triggered_counter_salvo]: fireStaggerSec (${effect.fireStaggerSec}s) must be strictly < counterCooldownSec (${effect.counterCooldownSec}s) to prevent perpetual main-gun stun-lock`,
        );
      }
      if (
        effect.counterDamageMultiplier !== undefined &&
        (!isFiniteNum(effect.counterDamageMultiplier) ||
          effect.counterDamageMultiplier <= 0 ||
          effect.counterDamageMultiplier > 1)
      ) {
        errors.push(
          `${cardContext}[hit_triggered_counter_salvo]: counterDamageMultiplier must be in (0, 1] when specified`,
        );
      }
      return { hasDownside };
    }

    case 'manual_vent_barrier': {
      const validCool =
        isFiniteNum(effect.coolTargetHeat) &&
        effect.coolTargetHeat >= 0 &&
        effect.coolTargetHeat < HEAT_MAX;
      if (!validCool) {
        errors.push(`${cardContext}[manual_vent_barrier]: coolTargetHeat must be in [0, ${HEAT_MAX})`);
      }
      const validPeak =
        isFiniteNum(effect.minPeakHeat) &&
        effect.minPeakHeat > 0 &&
        effect.minPeakHeat <= HEAT_MAX;
      if (!validPeak || effect.minPeakHeat < 55 - 1e-9) {
        errors.push(`${cardContext}[manual_vent_barrier]: minPeakHeat must be in [55, ${HEAT_MAX}]`);
      }
      if (validCool && validPeak) {
        if (effect.coolTargetHeat >= effect.minPeakHeat) {
          errors.push(
            `${cardContext}[manual_vent_barrier]: coolTargetHeat (${effect.coolTargetHeat}) must be < minPeakHeat (${effect.minPeakHeat})`,
          );
        } else if (effect.minPeakHeat - effect.coolTargetHeat < 7 - 1e-9) {
          errors.push(
            `${cardContext}[manual_vent_barrier]: minPeakHeat (${effect.minPeakHeat}) - coolTargetHeat (${effect.coolTargetHeat}) must be >= 7`,
          );
        }
      }
      if (!isFiniteNum(effect.barrierGrant) || effect.barrierGrant <= 0 || effect.barrierGrant > 20) {
        errors.push(`${cardContext}[manual_vent_barrier]: barrierGrant must be in (0, 20]`);
      }
      if (
        !isFiniteNum(effect.maxBarrier) ||
        effect.maxBarrier <= 0 ||
        effect.maxBarrier > 36 ||
        (isFiniteNum(effect.barrierGrant) && effect.maxBarrier < effect.barrierGrant)
      ) {
        errors.push(`${cardContext}[manual_vent_barrier]: maxBarrier must be in [barrierGrant, 36]`);
      }
      const hasDownside =
        isFiniteNum(effect.overheatSelfDamage) && effect.overheatSelfDamage >= 5 - 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[manual_vent_barrier]: overheatSelfDamage must be >= 5 to enforce trade-off`,
        );
      }
      if (
        !isFiniteNum(effect.maxGrantsPerTide) ||
        !Number.isInteger(effect.maxGrantsPerTide) ||
        effect.maxGrantsPerTide < 1 ||
        effect.maxGrantsPerTide > 3
      ) {
        errors.push(
          `${cardContext}[manual_vent_barrier]: maxGrantsPerTide is required and must be an integer in [1, 3]`,
        );
      } else if (
        isFiniteNum(effect.barrierGrant) &&
        effect.barrierGrant * effect.maxGrantsPerTide > 36 + 1e-9
      ) {
        errors.push(
          `${cardContext}[manual_vent_barrier]: barrierGrant * maxGrantsPerTide (${(effect.barrierGrant * effect.maxGrantsPerTide).toFixed(1)}) must be <= 36 per tide`,
        );
      }
      return { hasDownside };
    }

    case 'armor_break_salvage_surge': {
      if (
        !isFiniteNum(effect.minExtraTide) ||
        !Number.isInteger(effect.minExtraTide) ||
        effect.minExtraTide < 1 ||
        effect.minExtraTide > EXPECTED_TIDE_COUNT
      ) {
        errors.push(
          `${cardContext}[armor_break_salvage_surge]: minExtraTide must be an integer in 1..${EXPECTED_TIDE_COUNT}`,
        );
      }
      if (
        !isFiniteNum(effect.pulseRadius) ||
        effect.pulseRadius <= 0 ||
        effect.pulseRadius > 220
      ) {
        errors.push(
          `${cardContext}[armor_break_salvage_surge]: pulseRadius must be in (0, 220]`,
        );
      }
      if (
        !isFiniteNum(effect.nearbyShieldStripRatio) ||
        effect.nearbyShieldStripRatio <= 0 ||
        effect.nearbyShieldStripRatio > 0.65 + 1e-9
      ) {
        errors.push(
          `${cardContext}[armor_break_salvage_surge]: nearbyShieldStripRatio must be in (0, 0.65]`,
        );
      }
      if (!isFiniteNum(effect.hullHealOnBreak) || effect.hullHealOnBreak < 0 || effect.hullHealOnBreak > 4 + 1e-9) {
        errors.push(`${cardContext}[armor_break_salvage_surge]: hullHealOnBreak must be in [0, 4]`);
      }
      if (effect.maxHealPerTide !== undefined) {
        const minValidCap = isFiniteNum(effect.hullHealOnBreak) && effect.hullHealOnBreak > 0 ? effect.hullHealOnBreak : 1;
        if (
          !isFiniteNum(effect.maxHealPerTide) ||
          !Number.isInteger(effect.maxHealPerTide) ||
          effect.maxHealPerTide < minValidCap ||
          effect.maxHealPerTide > 36
        ) {
          errors.push(
            `${cardContext}[armor_break_salvage_surge]: optional maxHealPerTide (${String(effect.maxHealPerTide)}) must be an integer in [${minValidCap}, 36]`,
          );
        }
      }
      const hasDownside =
        isFiniteNum(effect.extraArmoredPerTide) &&
        Number.isInteger(effect.extraArmoredPerTide) &&
        effect.extraArmoredPerTide >= 1;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[armor_break_salvage_surge]: extraArmoredPerTide must be an integer >= 1 to enforce trade-off`,
        );
      }
      return { hasDownside };
    }

    case 'corridor_chokepoint_compression': {
      if (
        !isFiniteNum(effect.spawnWidthMultiplier) ||
        effect.spawnWidthMultiplier < 0.5 - 1e-9 ||
        effect.spawnWidthMultiplier >= 1
      ) {
        errors.push(
          `${cardContext}[corridor_chokepoint_compression]: spawnWidthMultiplier must be in [0.50, 1)`,
        );
      }
      const hasDownside = isFiniteNum(effect.enemyHpMultiplier) && effect.enemyHpMultiplier >= 1.1 - 1e-9;
      if (!hasDownside) {
        errors.push(
          `${cardContext}[corridor_chokepoint_compression]: enemyHpMultiplier must be >= 1.10 to enforce trade-off`,
        );
      }
      return { hasDownside };
    }

    case 'splitter_frenzy_harvest': {
      if (
        !isFiniteNum(effect.minExtraTide) ||
        !Number.isInteger(effect.minExtraTide) ||
        effect.minExtraTide < 1 ||
        effect.minExtraTide > EXPECTED_TIDE_COUNT
      ) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: minExtraTide must be an integer in 1..${EXPECTED_TIDE_COUNT}`,
        );
      }
      if (
        !isFiniteNum(effect.critChancePerOffspringKill) ||
        effect.critChancePerOffspringKill < 0 ||
        effect.critChancePerOffspringKill > 0.03 + 1e-9
      ) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: critChancePerOffspringKill must be in [0, 0.03]`,
        );
      }
      if (
        !isFiniteNum(effect.critMultPerOffspringKill) ||
        effect.critMultPerOffspringKill < 0 ||
        effect.critMultPerOffspringKill > 0.06 + 1e-9
      ) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: critMultPerOffspringKill must be in [0, 0.06]`,
        );
      }
      const hasCritReward =
        (isFiniteNum(effect.critChancePerOffspringKill) && effect.critChancePerOffspringKill > 0) ||
        (isFiniteNum(effect.critMultPerOffspringKill) && effect.critMultPerOffspringKill > 0);
      if (!hasCritReward) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: must grant critChancePerOffspringKill > 0 or critMultPerOffspringKill > 0`,
        );
      }
      if (
        !isFiniteNum(effect.maxStacksPerTide) ||
        !Number.isInteger(effect.maxStacksPerTide) ||
        effect.maxStacksPerTide < 6
      ) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: maxStacksPerTide must be an integer >= 6 to prevent 1-kill permanent crit stat-sticks`,
        );
      }
      if (
        isFiniteNum(effect.maxStacksPerTide) &&
        isFiniteNum(effect.critChancePerOffspringKill) &&
        effect.maxStacksPerTide * effect.critChancePerOffspringKill > 0.3 + 1e-9
      ) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: max stacked critChance bonus (${(effect.maxStacksPerTide * effect.critChancePerOffspringKill).toFixed(3)}) must be <= 0.30`,
        );
      }
      if (
        isFiniteNum(effect.maxStacksPerTide) &&
        isFiniteNum(effect.critMultPerOffspringKill) &&
        effect.maxStacksPerTide * effect.critMultPerOffspringKill > 0.6 + 1e-9
      ) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: max stacked critMult bonus (${(effect.maxStacksPerTide * effect.critMultPerOffspringKill).toFixed(3)}) must be <= 0.60`,
        );
      }
      const hasExtraOffspringDownside =
        isFiniteNum(effect.extraOffspringPerSplit) &&
        Number.isInteger(effect.extraOffspringPerSplit) &&
        effect.extraOffspringPerSplit >= 1;
      if (!hasExtraOffspringDownside) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: extraOffspringPerSplit must be an integer >= 1 to enforce trade-off`,
        );
      }
      const hasExtraSplittersDownside =
        isFiniteNum(effect.extraSplittersPerTide) &&
        Number.isInteger(effect.extraSplittersPerTide) &&
        effect.extraSplittersPerTide >= 1;
      if (!hasExtraSplittersDownside) {
        errors.push(
          `${cardContext}[splitter_frenzy_harvest]: extraSplittersPerTide must be an integer >= 1 to enforce trade-off`,
        );
      }
      // [Commit 7N / #831 Core Slice BJ R2] Optional #19 offspring-kill crit prime & max-stack crit armor shred contract bounds
      if (effect.offspringKillCritPrimeCooldownSec !== undefined) {
        if (
          !isFiniteNum(effect.offspringKillCritPrimeCooldownSec) ||
          effect.offspringKillCritPrimeCooldownSec < 0 ||
          effect.offspringKillCritPrimeCooldownSec > 60 + 1e-9
        ) {
          errors.push(
            `${cardContext}[splitter_frenzy_harvest]: offspringKillCritPrimeCooldownSec must be in [0, 60]`,
          );
        }
      }
      if (effect.critArmorShredBonusAtMaxStacks !== undefined) {
        if (
          !isFiniteNum(effect.critArmorShredBonusAtMaxStacks) ||
          effect.critArmorShredBonusAtMaxStacks < 0 ||
          effect.critArmorShredBonusAtMaxStacks > MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS + 1e-9
        ) {
          errors.push(
            `${cardContext}[splitter_frenzy_harvest]: critArmorShredBonusAtMaxStacks must be in [0, ${MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS.toFixed(2)}]`,
          );
        }
      }
      return { hasDownside: hasExtraOffspringDownside && hasExtraSplittersDownside };
    }

    case 'mutual_fragility_pact': {
      if (
        !isFiniteNum(effect.enemyHpMultiplier) ||
        effect.enemyHpMultiplier < 0.65 - 1e-9 ||
        effect.enemyHpMultiplier >= 1
      ) {
        errors.push(`${cardContext}[mutual_fragility_pact]: enemyHpMultiplier must be in [0.65, 1)`);
      }
      const hasIncomingDownside =
        isFiniteNum(effect.incomingDamageMultiplier) && effect.incomingDamageMultiplier >= 1.25 - 1e-9;
      if (!hasIncomingDownside) {
        errors.push(
          `${cardContext}[mutual_fragility_pact]: incomingDamageMultiplier must be >= 1.25 to survive integer rounding`,
        );
      }
      const hasSpeedDownside =
        isFiniteNum(effect.enemySpeedMultiplier) && effect.enemySpeedMultiplier >= 1.04 - 1e-9;
      if (!hasSpeedDownside) {
        errors.push(
          `${cardContext}[mutual_fragility_pact]: enemySpeedMultiplier must be >= 1.04 to enforce trade-off`,
        );
      }
      if (
        isFiniteNum(effect.enemyHpMultiplier) &&
        isFiniteNum(effect.enemySpeedMultiplier) &&
        effect.enemyHpMultiplier * effect.enemySpeedMultiplier < 0.85 - 1e-9
      ) {
        errors.push(
          `${cardContext}[mutual_fragility_pact]: enemyHpMultiplier * enemySpeedMultiplier (${(effect.enemyHpMultiplier * effect.enemySpeedMultiplier).toFixed(3)}) must be >= 0.85 to prevent free breach-safety inversion`,
        );
      }
      // [Commit 7M / #807 Core Slice BE R2] Tightened optional killHeatRefund contract bounds (mirrors src/sim/constants.ts:69-71 [0, 0.75])
      if (effect.killHeatRefund !== undefined) {
        if (
          !isFiniteNum(effect.killHeatRefund) ||
          effect.killHeatRefund < 0 ||
          effect.killHeatRefund > MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX + 1e-9
        ) {
          errors.push(
            `${cardContext}[mutual_fragility_pact]: killHeatRefund must be a finite number in [0, ${MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX}]`,
          );
        }
      }
      return { hasDownside: hasIncomingDownside && hasSpeedDownside };
    }

    default: {
      const unknownEffect: never = effect;
      errors.push(`${cardContext}: unrecognized effect kind "${String(unknownEffect)}"`);
      return { hasDownside: false };
    }
  }
}

function calc4TierSustainedFr(
  gross: number,
  cool: number,
  frScale: number,
  heatScale: number,
): number {
  // Real src/sim/constants.ts THROTTLE_TIERS convex hull: {0, T0 0.65/0.45, T1 1.0/1.0, T2 1.28/1.20, T3 1.55/1.90}
  const pts: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [0.65 * frScale, gross * 0.65 * 0.45 * frScale * heatScale],
    [1.0 * frScale, gross * 1.0 * 1.0 * frScale * heatScale],
    [1.28 * frScale, gross * 1.28 * 1.2 * frScale * heatScale],
    [1.55 * frScale, gross * 1.55 * 1.9 * frScale * heatScale],
  ];
  let best = 0;
  for (let a = 0; a < pts.length; a++) {
    const [frA, hA] = pts[a]!;
    if (hA <= cool + 1e-9 && frA > best) best = frA;
    for (let b = a + 1; b < pts.length; b++) {
      const [frB, hB] = pts[b]!;
      if ((hA <= cool && hB >= cool) || (hB <= cool && hA >= cool)) {
        const frac = Math.abs(hB - hA) < 1e-9 ? 0 : (cool - hA) / (hB - hA);
        const frMix = frA + frac * (frB - frA);
        if (frMix > best) best = frMix;
      }
    }
  }
  return best;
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
  const seenEffectKinds = new Map<string, string>();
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
      if (hook.ruleChangeSummary.trim().length > 250) {
        errors.push(
          `${ctx}: ruleHook.ruleChangeSummary length (${hook.ruleChangeSummary.trim().length}) must be <= 250 chars`,
        );
      }
    }

    if (!isNonEmptyString(hook.playstyleShift)) {
      errors.push(`${ctx}: ruleHook.playstyleShift must be non-empty`);
    } else {
      checkOriginality(hook.playstyleShift, `${ctx}.playstyleShift`, errors);
      if (hook.playstyleShift.trim().length < 12) {
        errors.push(
          `${ctx}: ruleHook.playstyleShift must be at least 12 characters (got ${hook.playstyleShift.trim().length})`,
        );
      }
    }

    if (!isNonEmptyString(hook.tradeoffSummary)) {
      errors.push(`${ctx}: ruleHook.tradeoffSummary must be non-empty`);
    } else {
      checkOriginality(hook.tradeoffSummary, `${ctx}.tradeoffSummary`, errors);
      if (hook.tradeoffSummary.trim().length < 12) {
        errors.push(
          `${ctx}: ruleHook.tradeoffSummary must be at least 12 characters (got ${hook.tradeoffSummary.trim().length})`,
        );
      }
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
        const existingFamilyCardId = seenEffectKinds.get(effect.kind);
        if (existingFamilyCardId !== undefined) {
          errors.push(
            `${ctx}: duplicate mechanic family "${effect.kind}" already used by card "${existingFamilyCardId}" (no second copy in the same family)`,
          );
        } else {
          seenEffectKinds.set(effect.kind, card.id);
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
      policy.minTide > MAX_DRAFTABLE_RULE_TIDE
    ) {
      errors.push(`${ctx}: draftPolicy.minTide must be an integer in 1..${MAX_DRAFTABLE_RULE_TIDE}`);
    }
    if (!isFiniteNum(policy.maxStacks) || !Number.isInteger(policy.maxStacks) || policy.maxStacks < 1) {
      errors.push(`${ctx}: draftPolicy.maxStacks must be an integer >= 1`);
    }
    if (!isFiniteNum(policy.powerBudget) || policy.powerBudget < 1 || policy.powerBudget > 10) {
      errors.push(`${ctx}: draftPolicy.powerBudget must be in [1, 10]`);
    }
    if (policy.excludedTurrets !== undefined) {
      const seenExcluded = new Set<string>();
      for (const excludedId of policy.excludedTurrets) {
        if (!turretIds.has(excludedId)) {
          errors.push(`${ctx}: draftPolicy.excludedTurrets references unknown turret "${String(excludedId)}"`);
        } else if (seenExcluded.has(excludedId)) {
          errors.push(`${ctx}: draftPolicy.excludedTurrets contains duplicate turret "${excludedId}"`);
        } else {
          seenExcluded.add(excludedId);
        }
      }
      const minEligibleTurrets = turretIds.size >= 2 ? 2 : 1;
      if (turretIds.size > 0 && turretIds.size - seenExcluded.size < minEligibleTurrets) {
        errors.push(
          `${ctx}: draftPolicy.excludedTurrets must leave at least ${minEligibleTurrets} eligible turret${minEligibleTurrets > 1 ? 's' : ''}`,
        );
      }
    }
    if (policy.exclusiveGroup !== undefined) {
      if (!isNonEmptyString(policy.exclusiveGroup)) {
        errors.push(`${ctx}: draftPolicy.exclusiveGroup must be a non-empty string when specified`);
      } else {
        checkOriginality(policy.exclusiveGroup, `${ctx}.draftPolicy.exclusiveGroup`, errors);
      }
    }
    if (policy.requiresBurnSource !== undefined && typeof policy.requiresBurnSource !== 'boolean') {
      errors.push(`${ctx}: draftPolicy.requiresBurnSource must be a boolean when specified`);
    } else if (policy.requiresBurnSource === true) {
      const excludedSet = new Set(policy.excludedTurrets ?? []);
      const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
      const hasNativeBurn = eligibleTurrets.some(
        (t) =>
          isFiniteNum(t.stats.burnDurationSec) &&
          t.stats.burnDurationSec > 0 &&
          isFiniteNum(t.stats.burnDps) &&
          t.stats.burnDps > 0,
      );
      const forwardConflicts = new Set(policy.conflictsWithCardIds ?? []);
      const otherBurnCards: readonly {
        readonly id: string;
        readonly draftPolicy: UpgradeCardDef['draftPolicy'];
        readonly ruleHook: { readonly effects: readonly unknown[] };
      }[] = [...bundle.cards, ...(bundle.expansionCards ?? [])];
      const hasCardBurn = otherBurnCards.some(
        (other) =>
          other !== undefined &&
          other.id !== card.id &&
          other.draftPolicy.requiresBurnSource !== true &&
          !(
            policy.exclusiveGroup !== undefined &&
            other.draftPolicy.exclusiveGroup === policy.exclusiveGroup
          ) &&
          !forwardConflicts.has(other.id) &&
          !(other.draftPolicy.conflictsWithCardIds?.includes(card.id) ?? false) &&
          other.ruleHook.effects.some((oe) => {
            if (oe === null || typeof oe !== 'object') return false;
            const oeRec = oe as Readonly<Record<string, unknown>>;
            const oeKind = oeRec['kind'];
            return (
              typeof oeKind === 'string' &&
              BURN_SOURCE_EFFECT_KINDS.has(oeKind) &&
              isFiniteNum(oeRec['burnDurationSec']) &&
              (oeRec['burnDurationSec'] as number) > 0 &&
              isFiniteNum(oeRec['burnDps']) &&
              (oeRec['burnDps'] as number) > 0
            );
          }) &&
          eligibleTurrets.some((t) => !(other.draftPolicy.excludedTurrets ?? []).includes(t.id)),
      );
      if (!hasNativeBurn && !hasCardBurn) {
        errors.push(
          `${ctx}: draftPolicy.requiresBurnSource=true is unreachable (no eligible native-burn turret or co-draftable burn card)`,
        );
      }
    }
    if (policy.requiresStatusSource !== undefined && typeof policy.requiresStatusSource !== 'boolean') {
      errors.push(`${ctx}: draftPolicy.requiresStatusSource must be a boolean when specified`);
    } else if (policy.requiresStatusSource === true) {
      const excludedSet = new Set(policy.excludedTurrets ?? []);
      const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
      const hasNativeStatus = eligibleTurrets.some(
        (t) =>
          isFiniteNum(t.stats.burnDurationSec) &&
          t.stats.burnDurationSec > 0 &&
          isFiniteNum(t.stats.burnDps) &&
          t.stats.burnDps > 0,
      );
      const forwardConflicts = new Set(policy.conflictsWithCardIds ?? []);
      const allStatusCandidates: readonly {
        readonly id: string;
        readonly draftPolicy: UpgradeCardDef['draftPolicy'];
        readonly ruleHook: { readonly effects: readonly unknown[] };
      }[] = [...bundle.cards, ...(bundle.expansionCards ?? [])];
      const hasCardStatus = allStatusCandidates.some(
        (other) =>
          other !== undefined &&
          other.id !== card.id &&
          other.draftPolicy.requiresStatusSource !== true &&
          other.draftPolicy.requiresBurnSource !== true &&
          !(
            policy.exclusiveGroup !== undefined &&
            other.draftPolicy.exclusiveGroup === policy.exclusiveGroup
          ) &&
          !forwardConflicts.has(other.id) &&
          !(other.draftPolicy.conflictsWithCardIds?.includes(card.id) ?? false) &&
          other.ruleHook.effects.some((oe) => {
            if (oe === null || typeof oe !== 'object') return false;
            const oeKind = (oe as Readonly<Record<string, unknown>>)['kind'];
            return typeof oeKind === 'string' && STATUS_SOURCE_EFFECT_KINDS.has(oeKind);
          }) &&
          cardProvidesStatusSource(other as unknown as DraftableCardDef) &&
          eligibleTurrets.some((t) => !(other.draftPolicy.excludedTurrets ?? []).includes(t.id)),
      );
      if (!hasNativeStatus && !hasCardStatus) {
        errors.push(
          `${ctx}: draftPolicy.requiresStatusSource=true is unreachable (no eligible native-burn turret or co-draftable status-source card)`,
        );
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
      ash.shieldDamageReduction >= 1
    ) {
      errors.push(`${ctx}: shieldDamageReduction must be in [0, 1)`);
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
    // Dual-engine 2D reachability contract: covers both road-unit hypot(attackRange, LANE_HALF_WIDTH)
    // and live 60Hz src/sim/ world-pixel corner distance hypot(220 - radius, 40 + 0.75 * attackRange).
    const minReachableRange = computeWorstCase2DReach(maxAshlingAttackRange, 12);
    for (const turret of bundle.turrets) {
      if (isFiniteNum(turret.stats.range) && turret.stats.range < minReachableRange) {
        errors.push(
          `turret[${turret.id}]: stats.range (${turret.stats.range}) is shorter than dual-engine 2D worst-case reach ${minReachableRange} for ashling[${farthestAshlingId}].attackRange (${maxAshlingAttackRange}, road half-width ${LANE_HALF_WIDTH} / 60Hz world corner), causing an unwinnable soft-lock`,
        );
      }
    }
  }

  // [C2] Cross-entity Aegis anti-invincibility check: rechargeSec must strictly exceed max enemy/Tidebringer attackCooldownSec
  let maxEnemyAttackCooldown = 0;
  for (const ash of bundle.ashlings) {
    if (isFiniteNum(ash.attackCooldownSec) && ash.attackCooldownSec > maxEnemyAttackCooldown) {
      maxEnemyAttackCooldown = ash.attackCooldownSec;
    }
  }
  for (const tb of bundle.tidebringers ?? []) {
    if (isFiniteNum(tb.attackCooldownSec) && tb.attackCooldownSec > maxEnemyAttackCooldown) {
      maxEnemyAttackCooldown = tb.attackCooldownSec;
    }
    for (const phase of tb.phases) {
      if (
        phase.pressure?.kind === 'ranged_barrage' &&
        isFiniteNum(phase.pressure.intervalSec)
      ) {
        const barrageCycleSec =
          phase.pressure.intervalSec +
          (isFiniteNum(phase.pressure.telegraphSec) ? phase.pressure.telegraphSec : 0);
        if (barrageCycleSec > maxEnemyAttackCooldown) {
          maxEnemyAttackCooldown = barrageCycleSec;
        }
      }
    }
  }
  if (maxEnemyAttackCooldown > 0) {
    for (const card of bundle.cards) {
      for (const eff of card.ruleHook.effects) {
        if (
          eff.kind === 'regenerating_aegis_plate' &&
          isFiniteNum(eff.rechargeSec) &&
          eff.rechargeSec <= maxEnemyAttackCooldown
        ) {
          errors.push(
            `card[${card.id}][regenerating_aegis_plate]: rechargeSec (${eff.rechargeSec}s) must exceed max enemy/Tidebringer attackCooldownSec (${maxEnemyAttackCooldown}s) to prevent infinite invincibility`,
          );
        }
      }
    }
  }

  // [R8-P1-4 / R10-Audit] Cross-entity card cap guards: hold_fire_field_repair, kill_heat_vent & overheat_blast
  const tuningTideCount = Math.max(0, EXPECTED_TIDE_COUNT - 1 - RULE_CARD_DRAFT_TIDES.length);
  const uncappedTuningStacks = Math.max(1, tuningTideCount);
  const resolveTuningStacks = (tuning: FieldTuningDef): number =>
    tuning.maxStacks === undefined
      ? uncappedTuningStacks
      : isFiniteNum(tuning.maxStacks) && Number.isInteger(tuning.maxStacks) && tuning.maxStacks >= 1
        ? tuning.maxStacks
        : uncappedTuningStacks;
  let maxCoolTuningBonus = 0;
  let maxCoolHeatCapBonus = 0;
  let maxBarrelDamageBonus = 0;
  let maxBarrelDamageStacks = 0;
  const furnaceFeedCandidates: Array<{ id: string; rateBonus: number; heatMult: number; stacks: number }> = [];
  const furnaceRateCandidates: Array<{ id: string; rateBonus: number; heatMult: number; stacks: number }> = [];
  const heatReducingFeeds: Array<{ rateBonus: number; heatMult: number; stacks: number }> = [];
  for (const tuning of bundle.tunings ?? []) {
    const stacks = resolveTuningStacks(tuning);
    if (tuning.effect.kind === 'cooling_capacity') {
      if (isFiniteNum(tuning.effect.coolRateBonusRatio) && tuning.effect.coolRateBonusRatio > 0) {
        maxCoolTuningBonus += tuning.effect.coolRateBonusRatio * stacks;
      }
      if (isFiniteNum(tuning.effect.heatCapacityBonus) && tuning.effect.heatCapacityBonus > 0) {
        maxCoolHeatCapBonus += tuning.effect.heatCapacityBonus * stacks;
      }
    } else if (
      tuning.effect.kind === 'barrel_damage' &&
      isFiniteNum(tuning.effect.damageBonusRatio) &&
      tuning.effect.damageBonusRatio > 0
    ) {
      maxBarrelDamageBonus += tuning.effect.damageBonusRatio * stacks;
      maxBarrelDamageStacks += stacks;
    } else if (tuning.effect.kind === 'fire_cadence') {
      const rateBonus =
        isFiniteNum(tuning.effect.fireRateBonusRatio) && tuning.effect.fireRateBonusRatio > 0
          ? tuning.effect.fireRateBonusRatio
          : 0;
      const heatMult =
        tuning.effect.heatPerShotMultiplier !== undefined &&
        isFiniteNum(tuning.effect.heatPerShotMultiplier) &&
        tuning.effect.heatPerShotMultiplier > 0
          ? tuning.effect.heatPerShotMultiplier
          : 1;
      if (rateBonus > 0) {
        furnaceRateCandidates.push({ id: tuning.id, rateBonus, heatMult, stacks });
        if ((1 + rateBonus) * heatMult > 1 + 1e-9) {
          furnaceFeedCandidates.push({ id: tuning.id, rateBonus, heatMult, stacks });
        }
      }
      if (
        tuning.effect.heatPerShotMultiplier !== undefined &&
        isFiniteNum(tuning.effect.heatPerShotMultiplier) &&
        tuning.effect.heatPerShotMultiplier > 0 &&
        tuning.effect.heatPerShotMultiplier < 1
      ) {
        heatReducingFeeds.push({
          rateBonus,
          heatMult: tuning.effect.heatPerShotMultiplier,
          stacks,
        });
      }
    }
  }
  // [Commit 5T / R36-SYS-2 & R2 P2-1] Achievable fire_cadence bundles remaining after max barrel_damage slots (e.g., 9 - 5 = 4x tuning-feed-servo):
  // evaluate both gross-heat-sorted ((1+r)*m > 1) and rate-sorted (all rateBonus > 0, catching discrete 60Hz reheat speedup even when (1+r)*m <= 1).
  interface FurnaceFeedBundle {
    readonly stacks: number;
    readonly frMult: number;
    readonly heatMult: number;
    readonly label: string;
  }
  const buildFurnaceFeedBundle = (
    candidates: ReadonlyArray<{ id: string; rateBonus: number; heatMult: number; stacks: number }>,
    slotBudget: number = Math.max(0, tuningTideCount - maxBarrelDamageStacks),
  ): FurnaceFeedBundle => {
    let remaining = Math.max(0, slotBudget);
    let totalStacks = 0;
    let rateBonusSum = 0;
    let heatProd = 1;
    let label = 'fire_cadence';
    for (const fc of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(fc.stacks, remaining);
      if (take <= 0) continue;
      if (totalStacks === 0) label = fc.id;
      totalStacks += take;
      rateBonusSum += fc.rateBonus * take;
      heatProd *= Math.pow(fc.heatMult, take);
      remaining -= take;
    }
    return { stacks: totalStacks, frMult: 1 + rateBonusSum, heatMult: heatProd, label };
  };
  furnaceFeedCandidates.sort((a, b) => (1 + b.rateBonus) * b.heatMult - (1 + a.rateBonus) * a.heatMult);
  furnaceRateCandidates.sort((a, b) => b.rateBonus - a.rateBonus || b.heatMult - a.heatMult);
  const furnaceFeedBundles: FurnaceFeedBundle[] = [];
  const grossHeatBundle = buildFurnaceFeedBundle(furnaceFeedCandidates);
  if (grossHeatBundle.stacks > 0) furnaceFeedBundles.push(grossHeatBundle);
  const rateSortedBundle = buildFurnaceFeedBundle(furnaceRateCandidates);
  if (
    rateSortedBundle.stacks > 0 &&
    (grossHeatBundle.stacks === 0 ||
      Math.abs(rateSortedBundle.frMult - grossHeatBundle.frMult) > 1e-9 ||
      Math.abs(rateSortedBundle.heatMult - grossHeatBundle.heatMult) > 1e-9)
  ) {
    furnaceFeedBundles.push(rateSortedBundle);
  }
  // Because ln((1 + sum r_i*s_i) * prod m_i^s_i) is concave in s_i and m_i >= 1 tunings can never reduce gross heat,
  // the worst-case gross-heat multiplier over achievable stacks <= uncappedTuningStacks occurs at a vertex subset of m_i < 1 tunings.
  let minGrossHeatFactor = 1;
  const evalFeedSubset = (entries: ReadonlyArray<{ rateBonus: number; heatMult: number; stacks: number }>): number => {
    const ordered = [...entries].sort((a, b) => a.heatMult - b.heatMult);
    let remaining = uncappedTuningStacks;
    let rateSum = 0;
    let heatProd = 1;
    for (const item of ordered) {
      const take = Math.min(item.stacks, remaining);
      if (take <= 0) break;
      rateSum += item.rateBonus * take;
      heatProd *= Math.pow(item.heatMult, take);
      remaining -= take;
    }
    return (1 + rateSum) * heatProd;
  };
  if (heatReducingFeeds.length <= 12) {
    const maskCount = 1 << heatReducingFeeds.length;
    for (let mask = 1; mask < maskCount; mask += 1) {
      const subset: Array<{ rateBonus: number; heatMult: number; stacks: number }> = [];
      for (let bit = 0; bit < heatReducingFeeds.length; bit += 1) {
        if ((mask & (1 << bit)) !== 0) {
          subset.push(heatReducingFeeds[bit]!);
        }
      }
      const factor = evalFeedSubset(subset);
      if (factor < minGrossHeatFactor) {
        minGrossHeatFactor = factor;
      }
    }
  } else {
    for (const item of heatReducingFeeds) {
      const factor = evalFeedSubset([item]);
      if (factor < minGrossHeatFactor) {
        minGrossHeatFactor = factor;
      }
    }
    const greedyFactor = evalFeedSubset(heatReducingFeeds);
    if (greedyFactor < minGrossHeatFactor) {
      minGrossHeatFactor = greedyFactor;
    }
  }
  let maxSprinterSpeed = 0;
  for (const ash of [...bundle.ashlings, ...(bundle.expansionAshlings ?? [])]) {
    if (ash.archetype === 'sprinter' && isFiniteNum(ash.speed) && ash.speed > maxSprinterSpeed) {
      maxSprinterSpeed = ash.speed;
    }
  }
  const sprinterTraverseSec =
    maxSprinterSpeed > 0 ? ROAD_LENGTH / maxSprinterSpeed : Number.POSITIVE_INFINITY;
  for (const card of bundle.cards) {
    const excludedSet = new Set(card.draftPolicy.excludedTurrets ?? []);
    const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
    if (eligibleTurrets.length === 0) continue;
    for (const eff of card.ruleHook.effects) {
      if (eff.kind === 'overheat_blast' && isFiniteNum(eff.extraLockSec) && Number.isFinite(sprinterTraverseSec)) {
        for (const t of eligibleTurrets) {
          if (!isFiniteNum(t.stats.overheatLockSec)) continue;
          const totalSilenceSec = t.stats.overheatLockSec + eff.extraLockSec;
          if (totalSilenceSec >= sprinterTraverseSec) {
            errors.push(
              `card[${card.id}][overheat_blast]: turret[${t.id}] total silence (${totalSilenceSec.toFixed(2)}s) must be < sprinter full-highway traversal (${sprinterTraverseSec.toFixed(2)}s); exclude long-lock turrets`,
            );
          }
          if (
            isFiniteNum(eff.damage) &&
            isFiniteNum(eff.heatPerShotMultiplier) &&
            eff.heatPerShotMultiplier > 0 &&
            isFiniteNum(t.stats.fireRate) &&
            t.stats.fireRate > 0 &&
            isFiniteNum(t.stats.heatPerShot) &&
            t.stats.heatPerShot > 0 &&
            isFiniteNum(t.stats.coolPerSec) &&
            t.stats.coolPerSec >= 0
          ) {
            const unlockRatio = DEFAULT_TURRET_SPEC.overheatUnlockRatio;
            const tier3NetHeatPerSec = Math.max(
              0.1,
              t.stats.fireRate *
                t.stats.heatPerShot *
                THROTTLE_TIERS[3].fireRateMult *
                THROTTLE_TIERS[3].heatPerShotMult *
                eff.heatPerShotMultiplier -
                t.stats.coolPerSec,
            );
            // Mirror real src/sim/constants.ts DEFAULT_TURRET_SPEC.overheatUnlockRatio (steady-state reheat is 25 -> 100 = 75 heat, not 100)
            const continuousCycleSec = (HEAT_MAX * (1 - unlockRatio)) / tier3NetHeatPerSec + totalSilenceSec;
            // Discrete 60Hz Tier-3 reheat simulation from heat = 25 to >= 100 matching src/sim/engine.ts
            const dt = 1 / 60;
            const t3ShotHeat = t.stats.heatPerShot * THROTTLE_TIERS[3].heatPerShotMult * eff.heatPerShotMultiplier;
            const t3ShotIntervalSec = 1 / (t.stats.fireRate * THROTTLE_TIERS[3].fireRateMult);
            const coolPerTick = t.stats.coolPerSec * dt;
            let simHeat = HEAT_MAX * unlockRatio;
            let cdSec = 0;
            let reheatTicks = 0;
            while (simHeat < HEAT_MAX - 1e-9 && reheatTicks < 60 * 60) {
              if (cdSec > 0) cdSec -= dt;
              let shotsInTick = 0;
              while (cdSec <= 1e-9 && simHeat < HEAT_MAX - 1e-9 && shotsInTick < 8) {
                simHeat += t3ShotHeat;
                cdSec += t3ShotIntervalSec;
                shotsInTick += 1;
              }
              if (simHeat < HEAT_MAX - 1e-9) {
                simHeat = Math.max(0, simHeat - coolPerTick);
              }
              reheatTicks += 1;
            }
            // +1 tick matches overheat-entry tick (overheatedBeforeThrottle in src/sim/engine.ts:6710)
            const discreteCycleSec = (reheatTicks + 1) / 60 + totalSilenceSec;
            const effectiveCycleSec = Math.min(continuousCycleSec, discreteCycleSec);
            const cycleAoeDps = eff.damage / effectiveCycleSec;
            // [Commit 6U / R69-2] Tighten standalone overheat_blast Tier-3 25%-unlock cap from 72 -> 64 AoE DPS (prevents tidereel 71.38 standalone / 72.12 with 2x feed-servo domination)
            if (cycleAoeDps > 64 + 1e-9) {
              errors.push(
                `card[${card.id}][overheat_blast]: turret[${t.id}] Tier-3 25%-unlock overheat-cycle AoE DPS (${cycleAoeDps.toFixed(2)}, cycle ${effectiveCycleSec.toFixed(2)}s) must be <= 64`,
              );
            }
          }
        }
      }
      if (
        eff.kind === 'split_projectile' &&
        isFiniteNum(eff.blastRadiusMultiplier) &&
        eff.blastRadiusMultiplier > 0.75 + 1e-9
      ) {
        for (const t of eligibleTurrets) {
          if (t.delivery === 'delayed_mortar') {
            errors.push(
              `card[${card.id}][split_projectile]: delayed_mortar turret[${t.id}] must be excluded when blastRadiusMultiplier (${eff.blastRadiusMultiplier}) > 0.75`,
            );
          }
        }
      }
      if (
        eff.kind === 'cold_bore_burst' &&
        isFiniteNum(eff.coldDamageMultiplier) &&
        isFiniteNum(eff.passiveCoolMultiplier)
      ) {
        for (const t of eligibleTurrets) {
          if (
            !isFiniteNum(t.stats.fireRate) ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec) ||
            t.stats.coolPerSec <= 0
          ) {
            continue;
          }
          const gross = t.stats.fireRate * t.stats.heatPerShot;
          const baseRedlineDps = calc4TierSustainedFr(gross, t.stats.coolPerSec, 1, 1) * 1.45;
          const coldSustainedDps =
            calc4TierSustainedFr(gross, t.stats.coolPerSec * eff.passiveCoolMultiplier, 1, 1) *
            eff.coldDamageMultiplier;
          if (baseRedlineDps > 0 && coldSustainedDps / baseRedlineDps > 1.0 + 1e-9) {
            errors.push(
              `card[${card.id}][cold_bore_burst]: turret[${t.id}] 4-tier cold sustained DPS / baseline Redline (${(coldSustainedDps / baseRedlineDps).toFixed(4)}x) must be <= 1.00x so cold-bore cannot obsolete Redline`,
            );
          }
        }
        // [Commit 6E / R49-SYS-5 -> Commit 6J / R58-SYS-3 -> Commit 6L] #519 Core Slice P wired coldShieldDamageMultiplier
        // in live src/sim/upgrades.ts, engine.ts & hash.ts ([1.0, 1.60]); enforce 1:1 copy disclosure when active (> 1.0).
        if (
          eff.coldShieldDamageMultiplier !== undefined &&
          isFiniteNum(eff.coldShieldDamageMultiplier) &&
          eff.coldShieldDamageMultiplier > 1 + 1e-9
        ) {
          const sm = eff.coldShieldDamageMultiplier;
          const summaryText = card.ruleHook.ruleChangeSummary;
          const hasNumToken =
            summaryText.includes(`${sm.toFixed(2)}x`) ||
            summaryText.includes(`${sm.toFixed(2)}×`) ||
            summaryText.includes(`${Number(sm.toFixed(2))}x`) ||
            summaryText.includes(`${Number(sm.toFixed(2))}×`) ||
            summaryText.includes(`${Math.round(sm * 100)}%`);
          const hasShieldToken = summaryText.includes('护盾') || summaryText.includes('破盾');
          if (!hasNumToken || !hasShieldToken) {
            errors.push(
              `card[${card.id}][cold_bore_burst]: active coldShieldDamageMultiplier (${sm.toFixed(2)}x) must be disclosed with multiplier and shield wording in ruleChangeSummary`,
            );
          }
          // [Commit 6M / R62-1] Also verify live UI hover detailSummary discloses active coldShieldDamageMultiplier
          const visualMeta =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (visualMeta !== undefined && visualMeta !== null && typeof visualMeta === 'object' && !Array.isArray(visualMeta) && typeof visualMeta.detailSummary === 'string') {
            const detailText = visualMeta.detailSummary;
            const detailHasNum =
              detailText.includes(`${sm.toFixed(2)}x`) ||
              detailText.includes(`${sm.toFixed(2)}×`) ||
              detailText.includes(`${Number(sm.toFixed(2))}x`) ||
              detailText.includes(`${Number(sm.toFixed(2))}×`) ||
              detailText.includes(`${Math.round(sm * 100)}%`);
            const detailHasShield = detailText.includes('护盾') || detailText.includes('破盾');
            if (!detailHasNum || !detailHasShield) {
              warnings.push(
                `card[${card.id}][cold_bore_burst]: cardVisualMeta.detailSummary omits active coldShieldDamageMultiplier (${sm.toFixed(2)}x) shield wording (UI hover mismatch)`,
              );
            }
          }
        }
        // [Commit 7I / #751 Core Slice AU R2 + R85-2] Enforce copy disclosure & UI hover parity for active coldPierceBonus (>= 1)
        // and guard unshielded multi-target T0/cold-hover domination vs optimal 0-overheat Redline hover (src/sim/engine.ts:7846-7852,8330-8338,8431-8439,11901)
        if (eff.coldPierceBonus !== undefined && Number.isInteger(eff.coldPierceBonus) && eff.coldPierceBonus >= 1) {
          const cp = eff.coldPierceBonus;
          const summaryText07 = card.ruleHook.ruleChangeSummary;
          const hasPierceNum =
            summaryText07.includes(`+${cp}`) ||
            summaryText07.includes(`＋${cp}`) ||
            summaryText07.includes(`追加 ${cp}`) ||
            summaryText07.includes(`额外 ${cp}`);
          const hasPierceWord = summaryText07.includes('贯穿') || summaryText07.includes('穿透');
          if (!hasPierceNum || !hasPierceWord) {
            errors.push(
              `card[${card.id}][cold_bore_burst]: active coldPierceBonus (+${cp}) must be disclosed with +${cp} and pierce wording in ruleChangeSummary`,
            );
          }
          // [Commit 7M / R92-5] Active #07 coldPierceBonus is clamped inside #33 maxStartingPierceLeft=2 on 3/3 shared turrets (src/sim/engine.ts:8673,8753); enforce honest disclosure matching #12
          const hasTerminalCapNote =
            summaryText07.includes('末穿') || summaryText07.includes('断头刃');
          if (!hasTerminalCapNote) {
            errors.push(
              `card[${card.id}][cold_bore_burst]: active coldPierceBonus (+${cp}) must disclose #33 末穿断头刃 maxStartingPierceLeft=2 clamping in ruleChangeSummary`,
            );
          }
          const visualMeta07Cp =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta07Cp !== undefined &&
            visualMeta07Cp !== null &&
            typeof visualMeta07Cp === 'object' &&
            !Array.isArray(visualMeta07Cp) &&
            typeof visualMeta07Cp.detailSummary === 'string'
          ) {
            const detailText07 = visualMeta07Cp.detailSummary;
            const detailHasNum =
              detailText07.includes(`+${cp}`) ||
              detailText07.includes(`＋${cp}`) ||
              detailText07.includes(`追加 ${cp}`) ||
              detailText07.includes(`额外 ${cp}`);
            const detailHasWord = detailText07.includes('贯穿') || detailText07.includes('穿透');
            if (!detailHasNum || !detailHasWord) {
              warnings.push(
                `card[${card.id}][cold_bore_burst]: cardVisualMeta.detailSummary omits active coldPierceBonus (+${cp}) pierce wording (UI hover mismatch)`,
              );
            }
          }
          // [R85-2] Unshielded multi-target T0 / cold-hover crush check across eligible non-mortar turrets
          if (
            isFiniteNum(eff.coldDamageMultiplier) &&
            isFiniteNum(eff.passiveCoolMultiplier) &&
            eff.passiveCoolMultiplier > 0
          ) {
            const t0Fr852 = THROTTLE_TIERS[0].fireRateMult;
            const t0Heat852 = THROTTLE_TIERS[0].heatPerShotMult;
            const crushed852: string[] = [];
            for (const t of eligibleTurrets) {
              if (
                t.delivery === 'delayed_mortar' ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                t.stats.heatPerShot <= 0 ||
                !isFiniteNum(t.stats.coolPerSec) ||
                t.stats.coolPerSec <= 0 ||
                !isFiniteNum(t.stats.pierce) ||
                t.stats.pierce < 1
              ) {
                continue;
              }
              const baseGross = t.stats.fireRate * t.stats.heatPerShot;
              const coldCool = t.stats.coolPerSec * eff.passiveCoolMultiplier;
              if (baseGross * t0Fr852 * t0Heat852 - coldCool > 1e-9) continue;
              const optRedlineFr = calc4TierSustainedFr(baseGross, t.stats.coolPerSec, 1, 1);
              const optColdHoverFr = calc4TierSustainedFr(baseGross, coldCool, 1, 1);
              if (!(optRedlineFr > 1e-9)) continue;
              const baseHits = Math.max(1, Math.trunc(t.stats.pierce));
              const pelletCount = Math.max(1, Math.trunc(t.stats.projectileCount));
              // [Commit 7L / #800 Core Slice BC R2] Multi-pellet turrets grant coldPierceBonus strictly to the center pellet
              // (src/sim/engine.ts:8374-8376), and tidereel applies it outbound-only (src/sim/engine.ts:8627-8646).
              const pierceGainMult =
                t.delivery === 'returning_blade'
                  ? (2 * pelletCount * baseHits + cp) / (2 * pelletCount * baseHits)
                  : (pelletCount * baseHits + cp) / (pelletCount * baseHits);
              const baseRedlineUnsh = optRedlineFr * 1.45;
              const t0UnshRatio = (t0Fr852 * eff.coldDamageMultiplier * pierceGainMult) / baseRedlineUnsh;
              const hoverUnshRatio = (optColdHoverFr * eff.coldDamageMultiplier * pierceGainMult) / baseRedlineUnsh;
              if (t0UnshRatio > 1.05 + 1e-9 || hoverUnshRatio > 1.15 + 1e-9) {
                crushed852.push(`${t.id}(T0=${t0UnshRatio.toFixed(2)}x,hov=${hoverUnshRatio.toFixed(2)}x)`);
              }
            }
            if (crushed852.length > 0) {
              warnings.push(
                `card[${card.id}][cold_bore_burst]: coldPierceBonus=+${cp} unshielded multi-target T0/cold-hover DPS crushes optimal Redline hover on [${crushed852.join(', ')}] (src/sim/engine.ts:8374-8376,8627-8646,8711-8735)`,
              );
            }
          }
        }
        // [Commit 7N / R94-4] Post-#831 Core Slice BJ R2: #07 must unconditionally disclose #08/#32 165% joint cap & cold-bore refund floor
        {
          const summaryText07Bj = typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
          if (
            !summaryText07Bj.includes('蓄压重发') ||
            !summaryText07Bj.includes('缩膛收束套') ||
            !(summaryText07Bj.includes('165%') || summaryText07Bj.includes('1.65')) ||
            !(summaryText07Bj.includes('退热') || summaryText07Bj.includes('冷膛窗'))
          ) {
            errors.push(
              `card[${card.id}][cold_bore_burst]: ruleChangeSummary must disclose #831 BJ #08 蓄压重发 / #32 缩膛收束套 165% joint cap and cold-bore refund floor (退热/冷膛窗)`,
            );
          }
        }
        // [Commit 6Y / R76-1] Monitor #07 cold_bore_burst Tier-0 infinite zero-heat full-auto & <=coldThreshold cold-hover vs optimal zero-overheat Redline hover
        if (
          isFiniteNum(eff.coldDamageMultiplier) &&
          isFiniteNum(eff.coldArmorShredBonus) &&
          isFiniteNum(eff.passiveCoolMultiplier) &&
          eff.passiveCoolMultiplier > 0
        ) {
          const coldShieldMult =
            eff.coldShieldDamageMultiplier !== undefined &&
            isFiniteNum(eff.coldShieldDamageMultiplier) &&
            eff.coldShieldDamageMultiplier > 1
              ? Math.min(1.6, eff.coldShieldDamageMultiplier)
              : 1;
          let maxBaseShieldDr = 0;
          for (const a of bundle.ashlings) {
            if (
              a !== null &&
              typeof a === 'object' &&
              isFiniteNum(a.shield) &&
              a.shield > 0 &&
              isFiniteNum(a.shieldDamageReduction) &&
              a.shieldDamageReduction > maxBaseShieldDr
            ) {
              maxBaseShieldDr = a.shieldDamageReduction;
            }
          }
          const t0Fr = THROTTLE_TIERS[0].fireRateMult;
          const t0Heat = THROTTLE_TIERS[0].heatPerShotMult;
          const domTurrets07: string[] = [];
          for (const t of eligibleTurrets) {
            if (
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              t.stats.coolPerSec <= 0 ||
              !isFiniteNum(t.stats.armorShred)
            ) {
              continue;
            }
            const baseGross = t.stats.fireRate * t.stats.heatPerShot;
            const coldCool = t.stats.coolPerSec * eff.passiveCoolMultiplier;
            const t0NetCold = baseGross * t0Fr * t0Heat - coldCool;
            if (t0NetCold > 1e-9) continue; // Tier-0 actually heats up
            const optRedlineFr = calc4TierSustainedFr(baseGross, t.stats.coolPerSec, 1, 1);
            const optColdHoverFr = calc4TierSustainedFr(baseGross, coldCool, 1, 1);
            if (!(optRedlineFr > 1e-9)) continue;
            const s = Math.min(1, Math.max(0, t.stats.armorShred));
            const sCold = Math.min(1, Math.max(0, s + eff.coldArmorShredBonus));
            const shBasePass = maxBaseShieldDr > 0 ? 1 - maxBaseShieldDr * (1 - s) : 1;
            const shColdPass = maxBaseShieldDr > 0 ? 1 - maxBaseShieldDr * (1 - sCold) : 1;
            const baseRedlineSh = optRedlineFr * 1.45 * shBasePass;
            const t0ColdSh = t0Fr * eff.coldDamageMultiplier * coldShieldMult * shColdPass;
            const hoverColdSh = optColdHoverFr * eff.coldDamageMultiplier * coldShieldMult * shColdPass;
            const t0ShRatio = t0ColdSh / baseRedlineSh;
            const hoverShRatio = hoverColdSh / baseRedlineSh;
            if (t0ShRatio > 1.25 + 1e-9 || hoverShRatio > 1.5 + 1e-9) {
              domTurrets07.push(`${t.id}(T0sh=${t0ShRatio.toFixed(2)}x,hovSh=${hoverShRatio.toFixed(2)}x)`);
            }
          }
          if (domTurrets07.length > 0) {
            warnings.push(
              `card[${card.id}][cold_bore_burst]: Tier-0/cold-hover DPS exceeds optimal Redline hover on shields (zero-heat T0 + Law-3 bypass) on [${domTurrets07.join(', ')}]`,
            );
          }
        }
      }
      // [Commit 6N / R63-1] Enforce 1:1 copy parity for #18 corridor_chokepoint_compression width & enemy HP percentages
      if (
        eff.kind === 'corridor_chokepoint_compression' &&
        isFiniteNum(eff.spawnWidthMultiplier) &&
        isFiniteNum(eff.enemyHpMultiplier)
      ) {
        const widthPct = Math.round(eff.spawnWidthMultiplier * 100);
        const hpPct = Math.round(eff.enemyHpMultiplier * 100);
        const hpDeltaPct = Math.round((eff.enemyHpMultiplier - 1) * 100);
        const summaryText = card.ruleHook.ruleChangeSummary;
        const hasWidthCopy = summaryText.includes(`${widthPct}%`);
        const hasHpCopy = summaryText.includes(`${hpPct}%`) || summaryText.includes(`+${hpDeltaPct}%`);
        if (!hasWidthCopy || !hasHpCopy) {
          errors.push(
            `card[${card.id}][corridor_chokepoint_compression]: ruleChangeSummary must disclose exact spawnWidthMultiplier (${widthPct}%) and enemyHpMultiplier (${hpPct}%)`,
          );
        }
      }
      // [Commit 6U / R69-3] Enforce copy honesty on #15 hit_triggered_counter_salvo when referencing split (#01):
      // live engine.ts fires 1 single counter projectile with #01 per-beam damage scaling (no 3-beam fan split).
      if (eff.kind === 'hit_triggered_counter_salvo') {
        const summaryText = card.ruleHook.ruleChangeSummary;
        if (
          typeof summaryText === 'string' &&
          summaryText.includes('折裂') &&
          !summaryText.includes('单弹折裂') &&
          !summaryText.includes('不含三束') &&
          !summaryText.includes('不分裂') &&
          !summaryText.includes('不分叉')
        ) {
          errors.push(
            `card[${card.id}][hit_triggered_counter_salvo]: ruleChangeSummary cites "折裂" without disclosing single-beam / non-split counter behavior`,
          );
        }
        // [Commit 7M / R91-5] Monitor #15 cardVisualMeta.detailSummary omitting lock-cool refund block & #14 hold-timer reset (src/data/cardsExpansion.ts:156-171)
        const visualMeta15 =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
            ? bundle.cardVisualMeta[card.id]
            : undefined;
        if (
          visualMeta15 !== undefined &&
          visualMeta15 !== null &&
          typeof visualMeta15 === 'object' &&
          !Array.isArray(visualMeta15) &&
          typeof visualMeta15.detailSummary === 'string'
        ) {
          const d15 = visualMeta15.detailSummary;
          const missing15Detail: string[] = [];
          if (!d15.includes('锁冷')) missing15Detail.push('红线/逆温锁冷不退热');
          if (!d15.includes('静默自修') && !d15.includes('停火计时')) missing15Detail.push('重置静默自修停火计时');
          if (missing15Detail.length > 0) {
            warnings.push(
              `card[${card.id}][hit_triggered_counter_salvo]: cardVisualMeta.detailSummary omits live constraints [${missing15Detail.join(', ')}] (src/data/cardsExpansion.ts:156-171)`,
            );
          }
        }
      }
      // [Commit 6V / R71-1 -> Commit 6X / R75-1] #09 alternating_salvo_polarity copy-parity, pierce=0 & deep-pierce shielded DPS monitors
      if (
        eff.kind === 'alternating_salvo_polarity' &&
        isFiniteNum(eff.oddDamageMultiplier) &&
        isFiniteNum(eff.oddArmorShredBonus) &&
        isFiniteNum(eff.evenDamageMultiplier) &&
        isFiniteNum(eff.evenArmorShredMultiplier)
      ) {
        if (
          eff.oddShieldDamageMultiplier !== undefined &&
          isFiniteNum(eff.oddShieldDamageMultiplier) &&
          eff.oddShieldDamageMultiplier > 1 + 1e-9
        ) {
          const osm = eff.oddShieldDamageMultiplier;
          const summaryText = card.ruleHook.ruleChangeSummary;
          const hasNumToken =
            typeof summaryText === 'string' &&
            (summaryText.includes(`${osm.toFixed(2)}x`) ||
              summaryText.includes(`${osm.toFixed(2)}×`) ||
              summaryText.includes(`${Number(osm.toFixed(2))}x`) ||
              summaryText.includes(`${Number(osm.toFixed(2))}×`) ||
              summaryText.includes(`${Math.round(osm * 100)}%`));
          const hasShieldToken =
            typeof summaryText === 'string' &&
            (summaryText.includes('护盾') || summaryText.includes('破盾'));
          if (!hasNumToken || !hasShieldToken) {
            errors.push(
              `card[${card.id}][alternating_salvo_polarity]: active oddShieldDamageMultiplier (${osm.toFixed(2)}x) must be disclosed with multiplier and shield wording in ruleChangeSummary`,
            );
          }
          const visualMeta09 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta09 !== undefined &&
            visualMeta09 !== null &&
            typeof visualMeta09 === 'object' &&
            !Array.isArray(visualMeta09) &&
            typeof visualMeta09.detailSummary === 'string'
          ) {
            const detailText = visualMeta09.detailSummary;
            const detailHasNum =
              detailText.includes(`${osm.toFixed(2)}x`) ||
              detailText.includes(`${osm.toFixed(2)}×`) ||
              detailText.includes(`${Number(osm.toFixed(2))}x`) ||
              detailText.includes(`${Number(osm.toFixed(2))}×`) ||
              detailText.includes(`${Math.round(osm * 100)}%`);
            const detailHasShield = detailText.includes('护盾') || detailText.includes('破盾');
            if (!detailHasNum || !detailHasShield) {
              warnings.push(
                `card[${card.id}][alternating_salvo_polarity]: cardVisualMeta.detailSummary omits active oddShieldDamageMultiplier (${osm.toFixed(2)}x) shield wording (UI hover mismatch)`,
              );
            }
          }
        }
        let maxShieldDr = 0;
        for (const a of bundle.ashlings) {
          if (
            a !== null &&
            a !== undefined &&
            isFiniteNum(a.shield) &&
            a.shield > 0 &&
            isFiniteNum(a.shieldDamageReduction) &&
            a.shieldDamageReduction < 1 &&
            a.shieldDamageReduction > maxShieldDr
          ) {
            maxShieldDr = a.shieldDamageReduction;
          }
        }
        if (maxShieldDr > 0) {
          const oddShieldMult =
            eff.oddShieldDamageMultiplier !== undefined &&
            isFiniteNum(eff.oddShieldDamageMultiplier) &&
            eff.oddShieldDamageMultiplier > 1
              ? Math.min(1.6, eff.oddShieldDamageMultiplier)
              : 1;
          const degradedShieldTurrets: string[] = [];
          const degradedDeepPierceTurrets: string[] = [];
          const degradedPooledTuningTurrets: string[] = [];
          let maxPooledArmorPenBonus = 0;
          for (const tuning of bundle.tunings ?? []) {
            if (
              tuning !== null &&
              typeof tuning === 'object' &&
              tuning.effect?.kind === 'armor_penetration' &&
              isFiniteNum(tuning.effect.armorShredBonus) &&
              tuning.effect.armorShredBonus > 0 &&
              isFiniteNum(tuning.maxStacks) &&
              tuning.maxStacks > 0
            ) {
              maxPooledArmorPenBonus += tuning.effect.armorShredBonus * tuning.maxStacks;
            }
          }
          maxPooledArmorPenBonus = Math.min(1, maxPooledArmorPenBonus);
          for (const t of eligibleTurrets) {
            if (!isFiniteNum(t.stats.armorShred)) continue;
            const s = Math.min(1, Math.max(0, t.stats.armorShred));
            const baseMult = 1 - maxShieldDr * (1 - s);
            if (!(baseMult > 1e-9)) continue;
            const oddShred = Math.min(1, Math.max(0, s + eff.oddArmorShredBonus));
            const evenShred = Math.min(1, Math.max(0, s * eff.evenArmorShredMultiplier));
            const oddEff = eff.oddDamageMultiplier * oddShieldMult * (1 - maxShieldDr * (1 - oddShred));
            const evenEff = eff.evenDamageMultiplier * (1 - maxShieldDr * (1 - evenShred));
            const ratio = (oddEff + evenEff) / (2 * baseMult);
            if (ratio < 0.995 - 1e-9) {
              degradedShieldTurrets.push(`${t.id}(${ratio.toFixed(3)}x)`);
            }
            // [Commit 6Y / R76-2] Check pooled armor_penetration tuning (e.g. 4x tuning-slag-coating=+32%) wiped on even shots (engine.ts:7683,11627-11637)
            if (maxPooledArmorPenBonus > 1e-9) {
              const sPooled = Math.min(1, s + maxPooledArmorPenBonus);
              const pooledBaseMult = 1 - maxShieldDr * (1 - sPooled);
              if (pooledBaseMult > 1e-9) {
                const pooledOddShred = Math.min(1, sPooled + eff.oddArmorShredBonus);
                const pooledEvenShred = Math.min(1, sPooled * eff.evenArmorShredMultiplier);
                const pooledOddEff = eff.oddDamageMultiplier * oddShieldMult * (1 - maxShieldDr * (1 - pooledOddShred));
                const pooledEvenEff = eff.evenDamageMultiplier * (1 - maxShieldDr * (1 - pooledEvenShred));
                const pooledRatio = (pooledOddEff + pooledEvenEff) / (2 * pooledBaseMult);
                if (pooledRatio < 0.995 - 1e-9) {
                  degradedPooledTuningTurrets.push(`${t.id}(${pooledRatio.toFixed(3)}x)`);
                }
              }
            }
            // [Commit 6X / R75-1] Also check deep-pierce ramp turrets (e.g. ashlance pierce=4) where even-shot zeroing wipes pierceArmorShredRamp (engine.ts:11519-11535)
            if (
              isFiniteNum(t.stats.pierceArmorShredRamp) &&
              t.stats.pierceArmorShredRamp > 0 &&
              isFiniteNum(t.stats.pierce) &&
              t.stats.pierce >= 3
            ) {
              const depth = Math.min(4, Math.floor(t.stats.pierce) - 1);
              const rampBaseShred = Math.min(1, Math.max(0, s + depth * t.stats.pierceArmorShredRamp));
              const rampBaseMult = 1 - maxShieldDr * (1 - rampBaseShred);
              if (rampBaseMult > 1e-9) {
                const rampOddShred = Math.min(1, Math.max(0, rampBaseShred + eff.oddArmorShredBonus));
                const rampEvenShred = Math.min(
                  1,
                  Math.max(0, (s + depth * t.stats.pierceArmorShredRamp) * eff.evenArmorShredMultiplier),
                );
                const rampOddEff = eff.oddDamageMultiplier * oddShieldMult * (1 - maxShieldDr * (1 - rampOddShred));
                const rampEvenEff = eff.evenDamageMultiplier * (1 - maxShieldDr * (1 - rampEvenShred));
                const rampRatio = (rampOddEff + rampEvenEff) / (2 * rampBaseMult);
                if (rampRatio < 0.995 - 1e-9) {
                  degradedDeepPierceTurrets.push(`${t.id}@p${depth}(${rampRatio.toFixed(3)}x)`);
                }
              }
            }
          }
          if (degradedShieldTurrets.length > 0) {
            warnings.push(
              `card[${card.id}][alternating_salvo_polarity]: 2-shot shielded DPS (DR=${(maxShieldDr * 100).toFixed(0)}%, oddShieldMult=${oddShieldMult.toFixed(2)}x) regresses below baseline on [${degradedShieldTurrets.join(', ')}]`,
            );
          }
          if (degradedDeepPierceTurrets.length > 0) {
            warnings.push(
              `card[${card.id}][alternating_salvo_polarity]: deep-pierce 2-shot shielded DPS (DR=${(maxShieldDr * 100).toFixed(0)}%, oddShieldMult=${oddShieldMult.toFixed(2)}x) regresses via even-shot shredRamp wipe on [${degradedDeepPierceTurrets.join(', ')}]`,
            );
          }
          if (degradedPooledTuningTurrets.length > 0) {
            warnings.push(
              `card[${card.id}][alternating_salvo_polarity]: pooled armor_penetration tuning (+${Math.round(maxPooledArmorPenBonus * 100)}% shred) 2-shot shielded DPS regresses via even-shot full shred wipe on [${degradedPooledTuningTurrets.join(', ')}]`,
            );
          }
        }
      }
      // [Commit 6D / R47-SYS-1] Discrete heat-chunk Redline-singularity guard for charge_release_cadence (#08):
      // flags turrets where T1 safe ceiling (96 - chargedHeat) drops below Redline min (70%) AND T0 reload cooling
      // ejects wider than the entire [70%,90%] Redline band (-20 heat), collapsing Redline uptime.
      if (
        eff.kind === 'charge_release_cadence' &&
        isFiniteNum(eff.fireRateMultiplier) &&
        eff.fireRateMultiplier > 0 &&
        isFiniteNum(eff.heatPerShotMultiplier) &&
        eff.heatPerShotMultiplier > 0
      ) {
        const redlineMinPct = REDLINE_MIN_RATIO * HEAT_MAX;
        const redlineWidthPct = (REDLINE_MAX_RATIO - REDLINE_MIN_RATIO) * HEAT_MAX;
        const singularityTurrets: string[] = [];
        for (const t of eligibleTurrets) {
          if (
            !isFiniteNum(t.stats.fireRate) ||
            t.stats.fireRate <= 0 ||
            !isFiniteNum(t.stats.heatPerShot) ||
            t.stats.heatPerShot <= 0 ||
            !isFiniteNum(t.stats.coolPerSec) ||
            t.stats.coolPerSec <= 0
          ) {
            continue;
          }
          const chargedHeat = t.stats.heatPerShot * eff.heatPerShotMultiplier;
          const chargedFr = t.stats.fireRate * eff.fireRateMultiplier;
          const t1SafeAt96 = 96 - chargedHeat;
          const t0ReloadSec = 1 / (chargedFr * THROTTLE_TIERS[0].fireRateMult);
          const t0NetHeat = chargedHeat * THROTTLE_TIERS[0].heatPerShotMult - t.stats.coolPerSec * t0ReloadSec;
          if (t1SafeAt96 < 60 - 1e-9 && t0NetHeat < -30 - 1e-9) {
            errors.push(
              `card[${card.id}][charge_release_cadence]: turret[${t.id}] severe discrete heat-chunk Redline singularity (T1safe=${t1SafeAt96.toFixed(1)}% < 60%, T0net=${t0NetHeat.toFixed(1)} < -30)`,
            );
          } else if (t1SafeAt96 < redlineMinPct - 1e-9 && t0NetHeat < -redlineWidthPct - 1e-9) {
            singularityTurrets.push(
              `${t.id}(T1safe=${t1SafeAt96.toFixed(1)}%<${redlineMinPct.toFixed(0)}%, T0net=${t0NetHeat.toFixed(1)}<-${redlineWidthPct.toFixed(0)})`,
            );
          }
        }
        if (singularityTurrets.length > 0) {
          warnings.push(
            `card[${card.id}][charge_release_cadence]: discrete heat-chunk Redline singularity collapses Redline uptime on [${singularityTurrets.join(', ')}]`,
          );
        }
      }
      if (
        eff.kind === 'missing_hp_overdrive' &&
        isFiniteNum(eff.fireRatePer10PctMissing) &&
        isFiniteNum(eff.heatPerShotPer10PctMissing)
      ) {
        for (const t of eligibleTurrets) {
          if (
            !isFiniteNum(t.stats.fireRate) ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec) ||
            t.stats.coolPerSec <= 0
          ) {
            continue;
          }
          const gross = t.stats.fireRate * t.stats.heatPerShot;
          const baseRedline = calc4TierSustainedFr(gross, t.stats.coolPerSec, 1, 1) * 1.45;
          const halfHpRedline =
            calc4TierSustainedFr(
              gross,
              t.stats.coolPerSec,
              1 + 5 * eff.fireRatePer10PctMissing,
              1 + 5 * eff.heatPerShotPer10PctMissing,
            ) * 1.45;
          const lowHpRedline =
            calc4TierSustainedFr(
              gross,
              t.stats.coolPerSec,
              1 + 9 * eff.fireRatePer10PctMissing,
              1 + 9 * eff.heatPerShotPer10PctMissing,
            ) * 1.45;
          if (baseRedline > 0 && halfHpRedline / baseRedline > 1.27 + 1e-9) {
            errors.push(
              `card[${card.id}][missing_hp_overdrive]: turret[${t.id}] 4-tier Redline sustained DPS gain at 50% HP (${(halfHpRedline / baseRedline).toFixed(3)}x) must be <= 1.27x`,
            );
          }
          if (baseRedline > 0) {
            let peakGain = 0;
            let peakStep = 0;
            for (let missing10 = 1; missing10 <= 9; missing10 += 1) {
              const stepRedline =
                calc4TierSustainedFr(
                  gross,
                  t.stats.coolPerSec,
                  1 + missing10 * eff.fireRatePer10PctMissing,
                  1 + missing10 * eff.heatPerShotPer10PctMissing,
                ) * 1.45;
              const gain = stepRedline / baseRedline;
              if (gain > peakGain) {
                peakGain = gain;
                peakStep = missing10;
              }
            }
            if (peakGain > 1.32 + 1e-9) {
              errors.push(
                `card[${card.id}][missing_hp_overdrive]: turret[${t.id}] 4-tier Redline peak sustained DPS gain (${peakGain.toFixed(3)}x at ${100 - peakStep * 10}% HP) must be <= 1.32x across all missing-HP bands`,
              );
            }
          }
          if (baseRedline > 0 && lowHpRedline / baseRedline < 1.05 - 1e-9) {
            errors.push(
              `card[${card.id}][missing_hp_overdrive]: turret[${t.id}] 4-tier Redline sustained DPS at 10% HP (${(lowHpRedline / baseRedline).toFixed(3)}x) must be >= 1.05x (no low-HP inversion below baseline)`,
            );
          }
          if (
            isFiniteNum(t.hull.tideClearRepair) &&
            t.hull.tideClearRepair > 0 &&
            isFiniteNum(eff.tideRepairMultiplier)
          ) {
            const actualRatio = Math.round(t.hull.tideClearRepair * eff.tideRepairMultiplier) / t.hull.tideClearRepair;
            if (Math.abs(actualRatio - eff.tideRepairMultiplier) > 0.025 + 1e-9) {
              errors.push(
                `card[${card.id}][missing_hp_overdrive]: turret[${t.id}] integer-rounded tide repair (${(actualRatio * 100).toFixed(1)}%) drifts > 2.5pp from declared tideRepairMultiplier (${(eff.tideRepairMultiplier * 100).toFixed(1)}%)`,
              );
            }
          }
        }
      }
      if (eff.kind === 'hold_fire_field_repair' && isFiniteNum(eff.maxRepairPerTide)) {
        let maxClearRepairLoss = 0;
        let minTurretMaxHp = Number.POSITIVE_INFINITY;
        for (const t of eligibleTurrets) {
          if (isFiniteNum(t.hull.tideClearRepair) && isFiniteNum(eff.tideRepairMultiplier)) {
            const loss = t.hull.tideClearRepair * (1 - eff.tideRepairMultiplier);
            if (loss > maxClearRepairLoss) maxClearRepairLoss = loss;
            if (t.hull.tideClearRepair > 0) {
              const actualRatio = Math.round(t.hull.tideClearRepair * eff.tideRepairMultiplier) / t.hull.tideClearRepair;
              if (Math.abs(actualRatio - eff.tideRepairMultiplier) > 0.025 + 1e-9) {
                errors.push(
                  `card[${card.id}][hold_fire_field_repair]: turret[${t.id}] integer-rounded tide repair (${(actualRatio * 100).toFixed(1)}%) drifts > 2.5pp from declared tideRepairMultiplier (${(eff.tideRepairMultiplier * 100).toFixed(1)}%)`,
                );
              }
            }
          }
          if (isFiniteNum(t.hull.maxHp) && t.hull.maxHp < minTurretMaxHp) {
            minTurretMaxHp = t.hull.maxHp;
          }
        }
        if (eff.maxRepairPerTide <= maxClearRepairLoss) {
          errors.push(
            `card[${card.id}][hold_fire_field_repair]: maxRepairPerTide (${eff.maxRepairPerTide}) must strictly exceed max tide-clear repair loss (${maxClearRepairLoss.toFixed(2)})`,
          );
        }
        if (Number.isFinite(minTurretMaxHp) && eff.maxRepairPerTide > minTurretMaxHp * 0.35) {
          errors.push(
            `card[${card.id}][hold_fire_field_repair]: maxRepairPerTide (${eff.maxRepairPerTide}) must be <= 35% of min eligible turret maxHp (${(minTurretMaxHp * 0.35).toFixed(2)})`,
          );
        }
        // [Commit 7C / #708 Core Slice AO] Active post-hold empower copy-parity hard error & cardVisualMeta.detailSummary UI drift monitor
        const empSec14 =
          eff.postHoldEmpowerSec !== undefined && isFiniteNum(eff.postHoldEmpowerSec) ? eff.postHoldEmpowerSec : 0;
        const empDmg14 =
          eff.postHoldDamageMultiplier !== undefined && isFiniteNum(eff.postHoldDamageMultiplier)
            ? eff.postHoldDamageMultiplier
            : 1;
        const empShred14 =
          eff.postHoldArmorShredBonus !== undefined && isFiniteNum(eff.postHoldArmorShredBonus)
            ? eff.postHoldArmorShredBonus
            : 0;
        const empMaxVolleys14 =
          eff.postHoldMaxVolleys !== undefined &&
          isFiniteNum(eff.postHoldMaxVolleys) &&
          Number.isInteger(eff.postHoldMaxVolleys) &&
          eff.postHoldMaxVolleys >= 1
            ? Math.min(MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS, eff.postHoldMaxVolleys)
            : MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS;
        if (empSec14 > 0 && (empDmg14 > 1 + 1e-9 || empShred14 > 1e-9)) {
          const summary14 =
            typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
          const fmtEmpowerNumRe = (n: number): RegExp => {
            const rawVars = [n.toFixed(2), String(Number(n.toFixed(2)))];
            if (Math.abs(n * 10 - Math.round(n * 10)) < 1e-6) rawVars.push(n.toFixed(1));
            const vars = Array.from(new Set(rawVars)).map((s) => s.replace('.', '\\.'));
            return new RegExp(`(?<![\\d.])${vars.length === 1 ? vars[0]! : `(?:${vars.join('|')})`}(?![\\d.%])`);
          };
          const dmgPctFull = Math.round(empDmg14 * 100);
          const dmgPctDelta = Math.round((empDmg14 - 1) * 100);
          const shredPct = Math.round(empShred14 * 100);
          const dmgPctRe = new RegExp(`(?<!\\d)(?:${dmgPctFull}%|\\+\\s*${dmgPctDelta}%)`);
          const shredPctRe = new RegExp(`(?<!\\d)\\+?\\s*${shredPct}%`);
          const volleyCapRe = new RegExp(`(?<![\\d.])${empMaxVolleys14}\\s*(?:发|轮)`);
          const missing14Summary: string[] = [];
          if (!fmtEmpowerNumRe(empSec14).test(summary14)) {
            missing14Summary.push(`postHoldEmpowerSec=${empSec14}`);
          }
          if (empDmg14 > 1 + 1e-9 && !dmgPctRe.test(summary14)) {
            missing14Summary.push(`postHoldDamageMultiplier=${empDmg14}`);
          }
          if (empShred14 > 1e-9 && (!summary14.includes('破甲') || !shredPctRe.test(summary14))) {
            missing14Summary.push(`postHoldArmorShredBonus=${empShred14}`);
          }
          if (!summary14.includes('回膛')) {
            missing14Summary.push('回膛(weaponReadyToFire)');
          }
          if (!volleyCapRe.test(summary14)) {
            missing14Summary.push(`postHoldMaxVolleys=${empMaxVolleys14}`);
          }
          if (missing14Summary.length > 0) {
            errors.push(
              `card[${card.id}][hold_fire_field_repair]: ruleChangeSummary must disclose active post-hold empower fields [${missing14Summary.join(', ')}]`,
            );
          }
          const visualMeta14 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta14 !== undefined &&
            visualMeta14 !== null &&
            typeof visualMeta14 === 'object' &&
            !Array.isArray(visualMeta14) &&
            typeof visualMeta14.detailSummary === 'string'
          ) {
            const detail14 = visualMeta14.detailSummary;
            const missing14Detail: string[] = [];
            if (!fmtEmpowerNumRe(empSec14).test(detail14)) {
              missing14Detail.push(`postHoldEmpowerSec=${empSec14}`);
            }
            if (empDmg14 > 1 + 1e-9 && !dmgPctRe.test(detail14)) {
              missing14Detail.push(`postHoldDamageMultiplier=${empDmg14}`);
            }
            if (empShred14 > 1e-9 && (!detail14.includes('破甲') || !shredPctRe.test(detail14))) {
              missing14Detail.push(`postHoldArmorShredBonus=${empShred14}`);
            }
            if (!detail14.includes('回膛')) {
              missing14Detail.push('回膛(weaponReadyToFire)');
            }
            if (!volleyCapRe.test(detail14)) {
              missing14Detail.push(`postHoldMaxVolleys=${empMaxVolleys14}`);
            }
            if (missing14Detail.length > 0) {
              warnings.push(
                `card[${card.id}][hold_fire_field_repair]: cardVisualMeta.detailSummary omits active post-hold empower fields [${missing14Detail.join(', ')}] (UI hover mismatch)`,
              );
            }
          }
          // [Commit 7J / #766 Core Slice AX R2] R85-3a (base #14 reload gate) retired (weaponReadyToFire now gated strictly on postHoldEmpower at src/sim/engine.ts:8948-8960);
          // R85-3b bounded by postHoldMaxVolleys (<=6 at src/sim/engine.ts:223,7926-7998) -> verify capped shot-count disparity stays <= 4.0x across eligible turrets.
          if (empSec14 > 0) {
            const excl853b = new Set<string>(
              Array.isArray(card.draftPolicy?.excludedTurrets) ? card.draftPolicy.excludedTurrets : [],
            );
            let minShots853: { id: string; shots: number } | undefined;
            let maxShots853: { id: string; shots: number } | undefined;
            let minT0Shots853: { id: string; shots: number } | undefined;
            let maxT0Shots853: { id: string; shots: number } | undefined;
            const t0FrMult853 = THROTTLE_TIERS[0].fireRateMult;
            for (const t of bundle.turrets) {
              if (excl853b.has(t.id) || !isFiniteNum(t.stats.fireRate) || t.stats.fireRate <= 0) continue;
              const t1Shots = Math.min(empMaxVolleys14, Math.floor(empSec14 * t.stats.fireRate) + 1);
              const t0Shots = Math.min(empMaxVolleys14, Math.floor(empSec14 * t.stats.fireRate * t0FrMult853) + 1);
              if (minShots853 === undefined || t1Shots < minShots853.shots) {
                minShots853 = { id: t.id, shots: t1Shots };
              }
              if (maxShots853 === undefined || t1Shots > maxShots853.shots) {
                maxShots853 = { id: t.id, shots: t1Shots };
              }
              if (minT0Shots853 === undefined || t0Shots < minT0Shots853.shots) {
                minT0Shots853 = { id: t.id, shots: t0Shots };
              }
              if (maxT0Shots853 === undefined || t0Shots > maxT0Shots853.shots) {
                maxT0Shots853 = { id: t.id, shots: t0Shots };
              }
            }
            if (
              minShots853 !== undefined &&
              maxShots853 !== undefined &&
              minShots853.shots > 0 &&
              maxShots853.shots / minShots853.shots > 4.0 + 1e-9
            ) {
              warnings.push(
                `card[${card.id}][hold_fire_field_repair]: ${empSec14.toFixed(2)}s post-hold empower (cap=${empMaxVolleys14}) creates ${(maxShots853.shots / minShots853.shots).toFixed(1)}x empowered-shot disparity (${maxShots853.id}=${maxShots853.shots} vs ${minShots853.id}=${minShots853.shots} T1 shots > 4.0x; src/sim/engine.ts:7926-7998)`,
              );
            } else if (
              minT0Shots853 !== undefined &&
              maxT0Shots853 !== undefined &&
              minT0Shots853.shots > 0 &&
              maxT0Shots853.shots / minT0Shots853.shots > 4.0 + 1e-9
            ) {
              warnings.push(
                `card[${card.id}][hold_fire_field_repair]: ${empSec14.toFixed(2)}s post-hold empower (cap=${empMaxVolleys14}) creates ${(maxT0Shots853.shots / minT0Shots853.shots).toFixed(1)}x empowered-shot disparity (${maxT0Shots853.id}=${maxT0Shots853.shots} vs ${minT0Shots853.id}=${minT0Shots853.shots} T0 shots > 4.0x; src/sim/engine.ts:7926-7998)`,
              );
            }
          }
        }
      }
      if (
        eff.kind === 'long_range_acceleration' &&
        isFiniteNum(eff.nearThreshold) &&
        isFiniteNum(eff.farThreshold) &&
        isFiniteNum(eff.nearDamageMultiplier) &&
        isFiniteNum(eff.farDamageMultiplier) &&
        isFiniteNum(eff.farCritChanceBonus)
      ) {
        // [Commit 6Z / #682 Core Slice AI] Enforce honest ruleChangeSummary copy and monitor cardVisualMeta UI parity when farPierceBonus is active
        if (eff.farPierceBonus !== undefined && Number.isInteger(eff.farPierceBonus) && eff.farPierceBonus >= 1) {
          const summaryText =
            typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
          const summaryNumPattern = new RegExp(`(?:\\+\\s*|额外\\s*)${eff.farPierceBonus}(?!\\d|%)`);
          const summaryHasNum = summaryNumPattern.test(summaryText);
          const summaryHasPierce = summaryText.includes('贯穿') || summaryText.includes('穿透');
          if (!summaryHasNum || !summaryHasPierce) {
            errors.push(
              `card[${card.id}][long_range_acceleration]: ruleChangeSummary must disclose active farPierceBonus (+${eff.farPierceBonus}) pierce bonus`,
            );
          }
          const visualMeta12 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta12 !== undefined &&
            visualMeta12 !== null &&
            typeof visualMeta12 === 'object' &&
            !Array.isArray(visualMeta12) &&
            typeof visualMeta12.detailSummary === 'string'
          ) {
            const detailText = visualMeta12.detailSummary;
            const detailNumPattern = new RegExp(`\\+\\s*${eff.farPierceBonus}(?!\\d|%)`);
            const detailHasNum = detailNumPattern.test(detailText);
            const detailHasPierce = detailText.includes('贯穿') || detailText.includes('穿透');
            if (!detailHasNum || !detailHasPierce) {
              warnings.push(
                `card[${card.id}][long_range_acceleration]: cardVisualMeta.detailSummary omits active farPierceBonus (+${eff.farPierceBonus}) pierce wording (UI hover mismatch)`,
              );
            }
          }
        }
        for (const t of eligibleTurrets) {
          if (
            !isFiniteNum(t.stats.range) ||
            t.stats.range <= 0 ||
            !isFiniteNum(t.stats.critChance) ||
            !isFiniteNum(t.stats.critMultiplier)
          ) {
            continue;
          }
          const nearLen = Math.min(t.stats.range, Math.max(0, eff.nearThreshold));
          const farStart = Math.min(t.stats.range, Math.max(nearLen, eff.farThreshold));
          const midLen = Math.max(0, farStart - nearLen);
          const farLen = Math.max(0, t.stats.range - farStart);
          const baseCritEv = 1 + t.stats.critChance * (t.stats.critMultiplier - 1);
          const farCritChance = Math.min(1, t.stats.critChance + eff.farCritChanceBonus);
          const farCritEv = 1 + farCritChance * (t.stats.critMultiplier - 1);
          const farEffMult = eff.farDamageMultiplier * (farCritEv / baseCritEv);
          const uniformRoadEv =
            (nearLen * eff.nearDamageMultiplier + midLen * 1 + farLen * farEffMult) / t.stats.range;
          if (uniformRoadEv > 1.08 + 1e-9) {
            errors.push(
              `card[${card.id}][long_range_acceleration]: turret[${t.id}] 1D uniform-road DPS EV (${uniformRoadEv.toFixed(4)}) must be <= 1.08 to prevent hidden stat-stick dominance`,
            );
          }
          // Real src/sim/ 2D highway uniform-area integration (road [50,490] x [74,820], turret (270,860), turretAdapter range in world px, sniper thresholds in road units / 0.75)
          let areaCells = 0;
          let areaEvSum = 0;
          for (let ix = 0; ix < 44; ix++) {
            const wx = 50 + ((ix + 0.5) * 440) / 44;
            for (let iy = 0; iy < 75; iy++) {
              const wy = 74 + ((iy + 0.5) * 746) / 75;
              const distPx = Math.hypot(wx - 270, wy - 860);
              if (distPx > t.stats.range) continue;
              const distRoad = distPx / 0.75;
              areaCells += 1;
              areaEvSum +=
                distRoad < eff.nearThreshold
                  ? eff.nearDamageMultiplier
                  : distRoad > eff.farThreshold
                    ? farEffMult
                    : 1;
            }
          }
          if (areaCells > 0) {
            const highway2dEv = areaEvSum / areaCells;
            if (highway2dEv > 1.08 + 1e-9) {
              errors.push(
                `card[${card.id}][long_range_acceleration]: turret[${t.id}] 2D highway uniform-area DPS EV (${highway2dEv.toFixed(4)}) must be <= 1.08 to prevent real-geometry stat-stick dominance`,
              );
            }
          }
        }
      }
      if (
        eff.kind === 'kill_heat_vent' &&
        isFiniteNum(eff.maxHeatRefundPerSec) &&
        isFiniteNum(eff.passiveCoolMultiplier)
      ) {
        for (const t of eligibleTurrets) {
          if (
            !isFiniteNum(t.stats.fireRate) ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec)
          ) {
            continue;
          }
          // [H6 / R16] Under 4-tier manual throttle:
          // (1) base kill-vent cooling (without cooling_capacity) must stay < Tier-1 gross fire heat * minGrossHeatFactor (blocks feed-servo smuggling)
          // (2) kill-vent + max cooling_capacity tunings must stay < Tier-2 sustained burst gross (1.28 * 1.20 = 1.536x)
          // (3) base kill-vent cooling must strictly beat max-stacked cooling_capacity tuning alone.
          const gross = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
          const tier2BurstGross = gross * 1.28 * 1.2;
          const baseMaxCool = t.stats.coolPerSec * eff.passiveCoolMultiplier + eff.maxHeatRefundPerSec;
          const maxCoolWithTuning =
            t.stats.coolPerSec * (1 + maxCoolTuningBonus) * eff.passiveCoolMultiplier +
            eff.maxHeatRefundPerSec;
          if (baseMaxCool >= gross) {
            errors.push(
              `card[${card.id}][kill_heat_vent]: turret[${t.id}] capped kill-vent cooling (${baseMaxCool.toFixed(2)}/s) must stay strictly < gross fire heat (${gross.toFixed(2)}/s)`,
            );
          }
          if (maxCoolWithTuning >= tier2BurstGross) {
            errors.push(
              `card[${card.id}][kill_heat_vent]: turret[${t.id}] max cooling with cooling_capacity tunings (${maxCoolWithTuning.toFixed(2)}/s) must stay strictly < Tier-2 gross fire heat (${tier2BurstGross.toFixed(2)}/s)`,
            );
          }
          const maxTuningCool = t.stats.coolPerSec * (1 + maxCoolTuningBonus);
          if (baseMaxCool <= maxTuningCool) {
            errors.push(
              `card[${card.id}][kill_heat_vent]: turret[${t.id}] capped kill-vent cooling (${baseMaxCool.toFixed(2)}/s) must strictly exceed max-stacked cooling_capacity tuning (${maxTuningCool.toFixed(2)}/s)`,
            );
          }
        }
        // [Commit 7M / R93-3 + Commit 7N / R94-4] Post-#819 BH R2 & #831 BJ R2: #02 kill_heat_vent is blocked inside #22/#26 lock-cool & #07 cold-bore floor (src/sim/engine.ts:2769-2797);
        // enforce core ruleChangeSummary disclosure & monitor cardVisualMeta.detailSummary UI drift.
        const summary02 = typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
        if (!summary02.includes('锁冷')) {
          errors.push(
            `card[${card.id}][kill_heat_vent]: ruleChangeSummary must disclose #22/#26 lock-cool suppression (锁冷) after #819 Core Slice BH R2`,
          );
        }
        if (!summary02.includes('冷膛')) {
          errors.push(
            `card[${card.id}][kill_heat_vent]: ruleChangeSummary must disclose #07 cold-bore heat-floor suppression (冷膛) after #831 Core Slice BJ R2`,
          );
        }
        const visualMeta02 =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
            ? bundle.cardVisualMeta[card.id]
            : undefined;
        if (
          visualMeta02 !== undefined &&
          visualMeta02 !== null &&
          typeof visualMeta02 === 'object' &&
          !Array.isArray(visualMeta02) &&
          typeof visualMeta02.detailSummary === 'string' &&
          !visualMeta02.detailSummary.includes('锁冷')
        ) {
          warnings.push(
            `card[${card.id}][kill_heat_vent]: cardVisualMeta.detailSummary omits #22/#26 lock-cool refund suppression (UI hover mismatch; src/data/cardsExpansion.ts:113-122)`,
          );
        }
      }
      // [Commit 7A / R77-2 -> Commit 7G / #735 Core Slice AR] mutual_fragility_pact killHeatRefund copy/hover guards + no-kill-payoff STK/pressure monitors
      if (
        eff.kind === 'mutual_fragility_pact' &&
        isFiniteNum(eff.enemyHpMultiplier) &&
        eff.enemyHpMultiplier > 0 &&
        eff.enemyHpMultiplier < 1 &&
        isFiniteNum(eff.enemySpeedMultiplier) &&
        eff.enemySpeedMultiplier > 0 &&
        isFiniteNum(eff.incomingDamageMultiplier) &&
        eff.incomingDamageMultiplier > 0
      ) {
        const killHeatRefund20 =
          eff.killHeatRefund !== undefined && isFiniteNum(eff.killHeatRefund) ? eff.killHeatRefund : 0;
        if (killHeatRefund20 > 0) {
          const summary20 =
            typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
          const rawRefundVars = [killHeatRefund20.toFixed(2), String(Number(killHeatRefund20.toFixed(2)))];
          if (Math.abs(killHeatRefund20 * 10 - Math.round(killHeatRefund20 * 10)) < 1e-6) {
            rawRefundVars.push(killHeatRefund20.toFixed(1));
          }
          const refundVars = Array.from(new Set(rawRefundVars)).map((s) => s.replace('.', '\\.'));
          const refundNumRe = new RegExp(
            `(?<![\\d.])${refundVars.length === 1 ? refundVars[0]! : `(?:${refundVars.join('|')})`}(?![\\d.%])`,
          );
          const cap075Re = /(?<![\d.])0\.75\s*(?:点)?\/秒/;
          const missing20Summary: string[] = [];
          if (!refundNumRe.test(summary20)) {
            missing20Summary.push(`killHeatRefund=${killHeatRefund20}`);
          }
          if (!summary20.includes('热量')) {
            missing20Summary.push('热量');
          }
          if (!cap075Re.test(summary20)) {
            missing20Summary.push(`cap=${MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC}/s`);
          }
          if (missing20Summary.length > 0) {
            errors.push(
              `card[${card.id}][mutual_fragility_pact]: ruleChangeSummary must disclose active killHeatRefund fields [${missing20Summary.join(', ')}]`,
            );
          }
          const visualMeta20 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta20 !== undefined &&
            visualMeta20 !== null &&
            typeof visualMeta20 === 'object' &&
            !Array.isArray(visualMeta20) &&
            typeof visualMeta20.detailSummary === 'string'
          ) {
            const detail20 = visualMeta20.detailSummary;
            const missing20Detail: string[] = [];
            if (!refundNumRe.test(detail20)) {
              missing20Detail.push(`killHeatRefund=${killHeatRefund20}`);
            }
            if (!detail20.includes('热量')) {
              missing20Detail.push('热量');
            }
            if (!cap075Re.test(detail20)) {
              missing20Detail.push(`cap=${MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC}/s`);
            }
            if (missing20Detail.length > 0) {
              warnings.push(
                `card[${card.id}][mutual_fragility_pact]: cardVisualMeta.detailSummary omits active killHeatRefund fields [${missing20Detail.join(', ')}] (UI hover mismatch)`,
              );
            }
          }
          // [Commit 7M / #807 Core Slice BE R2] Monitor pooled Tier-1 sustain (>38.0s) under live MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC (0.75/s at src/sim/constants.ts:69-71)
          const pooledCap20 = Math.min(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, killHeatRefund20);
          const pooledExceed891: string[] = [];
          for (const t of eligibleTurrets) {
            if (
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              t.stats.coolPerSec <= 0
            ) {
              continue;
            }
            const pooledGross = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
            const pooledCool = t.stats.coolPerSec * (1 + maxCoolTuningBonus);
            const pooledNet = pooledGross - pooledCool - pooledCap20;
            const pooledSustain =
              pooledNet <= 1e-9 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / pooledNet;
            if (pooledSustain > 38.0 + 1e-9) {
              pooledExceed891.push(
                `${t.id}(pooled=${Number.isFinite(pooledSustain) ? `${pooledSustain.toFixed(1)}s` : 'Inf'})`,
              );
            }
          }
          if (pooledExceed891.length > 0) {
            warnings.push(
              `card[${card.id}][mutual_fragility_pact]: pooled Tier-1 sustain under ${pooledCap20.toFixed(2)}/s killHeatRefund cap exceeds 38s on [${pooledExceed891.join(', ')}] (src/sim/constants.ts:69-71, src/sim/engine.ts:2891-2987)`,
            );
          }
        }
        if (killHeatRefund20 <= 0) {
          const sampleTides = bundle.tides.filter(
            (td) =>
              td !== null &&
              td !== undefined &&
              isFiniteNum(td.hpScale) &&
              td.hpScale > 0 &&
              (td.tideNumber === 1 ||
                td.tideNumber === 5 ||
                td.tideNumber === 10 ||
                td.tideNumber === 15 ||
                td.tideNumber === 20),
          );
          if (sampleTides.length > 0 && bundle.ashlings.length > 0) {
            const overkillTurrets: string[] = [];
            for (const t of eligibleTurrets) {
              if (
                !isFiniteNum(t.stats.damage) ||
                t.stats.damage <= 0 ||
                !isFiniteNum(t.stats.projectileCount) ||
                t.stats.projectileCount <= 0
              ) {
                continue;
              }
              const volleyDmg =
                t.stats.damage *
                (t.delivery === 'breach_scatter'
                  ? Math.min(3, t.stats.projectileCount)
                  : t.stats.projectileCount);
              const shred = isFiniteNum(t.stats.armorShred) ? Math.min(1, Math.max(0, t.stats.armorShred)) : 0;
              let zeroSavings = 0;
              let totalPairs = 0;
              for (const td of sampleTides) {
                for (const a of bundle.ashlings) {
                  if (a === null || a === undefined || !isFiniteNum(a.hp) || a.hp <= 0) continue;
                  const sh = isFiniteNum(a.shield) && a.shield > 0 ? a.shield : 0;
                  const dr =
                    sh > 0 && isFiniteNum(a.shieldDamageReduction) && a.shieldDamageReduction > 0 && a.shieldDamageReduction < 1
                      ? a.shieldDamageReduction
                      : 0;
                  const shMult = Math.max(0.05, 1 - dr * (1 - shred));
                  const effHp0 = a.hp * td.hpScale + (sh * td.hpScale) / shMult;
                  const effHp1 = effHp0 * eff.enemyHpMultiplier;
                  const stk0 = Math.ceil(effHp0 / volleyDmg);
                  const stk1 = Math.ceil(effHp1 / volleyDmg);
                  totalPairs += 1;
                  if (stk1 >= stk0) {
                    zeroSavings += 1;
                  }
                }
              }
              const zeroFrac = totalPairs > 0 ? zeroSavings / totalPairs : 0;
              if (zeroFrac >= 0.7 - 1e-9) {
                overkillTurrets.push(`${t.id}(${(zeroFrac * 100).toFixed(1)}%=${zeroSavings}/${totalPairs})`);
              }
            }
            if (overkillTurrets.length > 0) {
              warnings.push(
                `card[${card.id}][mutual_fragility_pact]: discrete STK saves 0 shots on >=70% of T1/5/10/15/20 pairings for [${overkillTurrets.join(', ')}] (overkill trap awaiting kill-payoff hook)`,
              );
            }
          }
          const contPressure = eff.enemyHpMultiplier * eff.enemySpeedMultiplier;
          const ehpFrac = 1 / eff.incomingDamageMultiplier;
          if (contPressure > ehpFrac + 1e-9) {
            warnings.push(
              `card[${card.id}][mutual_fragility_pact]: continuous pressure (${contPressure.toFixed(4)}x = -${((1 - contPressure) * 100).toFixed(1)}%) saves less than incomingDamageMultiplier effective-hull cut (${ehpFrac.toFixed(4)}x = -${((1 - ehpFrac) * 100).toFixed(1)}%) without kill payoff`,
            );
          }
        }
      }
      // [Commit 7A / R77-3] hit_triggered_counter_salvo live 60Hz non-overheat stagger-vs-single-pellet DPS monitor (engine.ts:20725-20736,20803-20835)
      if (
        eff.kind === 'hit_triggered_counter_salvo' &&
        isFiniteNum(eff.counterShots) &&
        eff.counterShots > 0 &&
        isFiniteNum(eff.fireStaggerSec) &&
        eff.fireStaggerSec > 0
      ) {
        const counterDmgMult =
          eff.counterDamageMultiplier !== undefined && isFiniteNum(eff.counterDamageMultiplier)
            ? eff.counterDamageMultiplier
            : 1;
        const procCadenceSec = Math.max(
          eff.counterCooldownSec !== undefined && isFiniteNum(eff.counterCooldownSec) ? eff.counterCooldownSec : 0.7,
          1.2,
        );
        const trappedCounterTurrets: string[] = [];
        for (const t of eligibleTurrets) {
          if (
            !isFiniteNum(t.stats.damage) ||
            t.stats.damage <= 0 ||
            !isFiniteNum(t.stats.fireRate) ||
            t.stats.fireRate <= 0 ||
            !isFiniteNum(t.stats.projectileCount) ||
            t.stats.projectileCount <= 0
          ) {
            continue;
          }
          const baseVolleyDps = t.stats.damage * t.stats.projectileCount * t.stats.fireRate;
          // Live engine.ts:20725-20735 fires 1 single pellet (spec.damage * counterDmgMult * counterShots) regardless of projectileCount
          const counterPayload = t.stats.damage * counterDmgMult * eff.counterShots;
          const staggerLoss = eff.fireStaggerSec * baseVolleyDps;
          const nonOhRatio = (baseVolleyDps * procCadenceSec + counterPayload - staggerLoss) / (baseVolleyDps * procCadenceSec);
          if (nonOhRatio < 0.985) {
            trappedCounterTurrets.push(
              `${t.id}(${(nonOhRatio * 100).toFixed(1)}%${t.stats.projectileCount > 1 ? ',1-pellet' : ''})`,
            );
          }
        }
        if (trappedCounterTurrets.length > 0) {
          warnings.push(
            `card[${card.id}][hit_triggered_counter_salvo]: non-overheat 60Hz stagger (${eff.fireStaggerSec.toFixed(2)}s) vs single-pellet counter-shot regresses net DPS on [${trappedCounterTurrets.join(', ')}] (engine.ts:20725-20736,20803-20835)`,
          );
        }
      }
      // [Commit 7A / R77-5] regenerating_aegis_plate active Core Slice AF copy-parity hard error & cardVisualMeta.detailSummary UI drift monitor
      if (eff.kind === 'regenerating_aegis_plate') {
        const activeKillCut =
          eff.rechargeCutOnKillSec !== undefined && isFiniteNum(eff.rechargeCutOnKillSec) && eff.rechargeCutOnKillSec > 0
            ? eff.rechargeCutOnKillSec
            : 0;
        const activeHeatRefund =
          eff.heatRefundOnBlock !== undefined && isFiniteNum(eff.heatRefundOnBlock) && eff.heatRefundOnBlock > 0
            ? eff.heatRefundOnBlock
            : 0;
        if (activeKillCut > 0 || activeHeatRefund > 0) {
          const summaryText =
            typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
          const fmtNumRe = (n: number): RegExp => {
            const rawVariants = [n.toFixed(2), String(Number(n.toFixed(2)))];
            if (Math.abs(n * 10 - Math.round(n * 10)) < 1e-6) {
              rawVariants.push(n.toFixed(1));
            }
            const variants = Array.from(new Set(rawVariants)).map((s) => s.replace('.', '\\.'));
            const body = variants.length === 1 ? variants[0]! : `(?:${variants.join('|')})`;
            return new RegExp(`(?<![\\d.])${body}(?![\\d.%])`);
          };
          const missingSummaryParts: string[] = [];
          if (activeKillCut > 0 && (!summaryText.includes('击杀') || !fmtNumRe(activeKillCut).test(summaryText))) {
            missingSummaryParts.push(`rechargeCutOnKillSec=${activeKillCut}`);
          }
          if (
            activeHeatRefund > 0 &&
            (!(summaryText.includes('排热') || summaryText.includes('热量') || summaryText.includes('散热')) ||
              !fmtNumRe(activeHeatRefund).test(summaryText))
          ) {
            missingSummaryParts.push(`heatRefundOnBlock=${activeHeatRefund}`);
          }
          if (missingSummaryParts.length > 0) {
            errors.push(
              `card[${card.id}][regenerating_aegis_plate]: ruleChangeSummary must disclose active Core Slice AF fields [${missingSummaryParts.join(', ')}]`,
            );
          }
          const visualMeta13 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta13 !== undefined &&
            visualMeta13 !== null &&
            typeof visualMeta13 === 'object' &&
            !Array.isArray(visualMeta13) &&
            typeof visualMeta13.detailSummary === 'string'
          ) {
            const detailText = visualMeta13.detailSummary;
            const missingDetailParts: string[] = [];
            if (activeKillCut > 0 && (!detailText.includes('击杀') || !fmtNumRe(activeKillCut).test(detailText))) {
              missingDetailParts.push(`rechargeCutOnKillSec=${activeKillCut}`);
            }
            if (
              activeHeatRefund > 0 &&
              (!(detailText.includes('排热') || detailText.includes('热')) || !fmtNumRe(activeHeatRefund).test(detailText))
            ) {
              missingDetailParts.push(`heatRefundOnBlock=${activeHeatRefund}`);
            }
            if (missingDetailParts.length > 0) {
              warnings.push(
                `card[${card.id}][regenerating_aegis_plate]: cardVisualMeta.detailSummary omits active Slice AF fields [${missingDetailParts.join(', ')}] (UI hover mismatch)`,
              );
            }
          }
        }
      }
      // [Commit 7N / R94-4] Post-#831 Core Slice BJ R2: #08 charge_release_cadence core copy & hover detailSummary disclosure of #07 165% joint cap
      if (eff.kind === 'charge_release_cadence' && isFiniteNum(eff.damageMultiplier) && eff.damageMultiplier > 1) {
        const summary08 = typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
        if (!summary08.includes('冷膛') || !(summary08.includes('165%') || summary08.includes('1.65'))) {
          errors.push(
            `card[${card.id}][charge_release_cadence]: ruleChangeSummary must disclose #831 BJ #07 冷膛首弹 165% joint cap`,
          );
        }
        const visualMeta08 =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
            ? bundle.cardVisualMeta[card.id]
            : undefined;
        if (
          visualMeta08 !== undefined &&
          visualMeta08 !== null &&
          typeof visualMeta08 === 'object' &&
          !Array.isArray(visualMeta08) &&
          typeof visualMeta08.detailSummary === 'string' &&
          (!visualMeta08.detailSummary.includes('冷膛') ||
            !(visualMeta08.detailSummary.includes('165%') || visualMeta08.detailSummary.includes('1.65')))
        ) {
          warnings.push(
            `card[${card.id}][charge_release_cadence]: cardVisualMeta.detailSummary omits #831 BJ #07 165% joint cap (UI hover mismatch; src/data/cardsExpansion.ts:136; src/sim/engine.ts:8275-8413)`,
          );
        }
      }
      // [Commit 7N / #831 Core Slice BJ R2] #19 splitter_frenzy_harvest optional crit-prime & max-stack armor-shred copy/hover guards
      if (eff.kind === 'splitter_frenzy_harvest') {
        const primeCd19 =
          eff.offspringKillCritPrimeCooldownSec !== undefined &&
          isFiniteNum(eff.offspringKillCritPrimeCooldownSec) &&
          eff.offspringKillCritPrimeCooldownSec > 0
            ? eff.offspringKillCritPrimeCooldownSec
            : 0;
        const maxShred19 =
          eff.critArmorShredBonusAtMaxStacks !== undefined &&
          isFiniteNum(eff.critArmorShredBonusAtMaxStacks) &&
          eff.critArmorShredBonusAtMaxStacks > 0
            ? eff.critArmorShredBonusAtMaxStacks
            : 0;
        if (primeCd19 > 0 || maxShred19 > 0) {
          const summary19 = typeof card.ruleHook.ruleChangeSummary === 'string' ? card.ruleHook.ruleChangeSummary : '';
          const missing19: string[] = [];
          if (primeCd19 > 0 && (!summary19.includes('必暴') && !summary19.includes('连暴'))) {
            missing19.push(`offspringKillCritPrimeCooldownSec=${primeCd19}`);
          }
          if (maxShred19 > 0 && !summary19.includes('破甲')) {
            missing19.push(`critArmorShredBonusAtMaxStacks=${maxShred19}`);
          }
          if (missing19.length > 0) {
            errors.push(
              `card[${card.id}][splitter_frenzy_harvest]: ruleChangeSummary must disclose active Core Slice BJ fields [${missing19.join(', ')}]`,
            );
          }
          const visualMeta19 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, card.id)
              ? bundle.cardVisualMeta[card.id]
              : undefined;
          if (
            visualMeta19 !== undefined &&
            visualMeta19 !== null &&
            typeof visualMeta19 === 'object' &&
            !Array.isArray(visualMeta19) &&
            typeof visualMeta19.detailSummary === 'string'
          ) {
            const d19 = visualMeta19.detailSummary;
            const missing19Detail: string[] = [];
            if (primeCd19 > 0 && !d19.includes('必暴') && !d19.includes('连暴')) {
              missing19Detail.push(`offspringKillCritPrimeCooldownSec=${primeCd19}`);
            }
            if (maxShred19 > 0 && !d19.includes('破甲')) {
              missing19Detail.push(`critArmorShredBonusAtMaxStacks=${maxShred19}`);
            }
            if (missing19Detail.length > 0) {
              warnings.push(
                `card[${card.id}][splitter_frenzy_harvest]: cardVisualMeta.detailSummary omits active Slice BJ fields [${missing19Detail.join(', ')}] (UI hover mismatch)`,
              );
            }
          }
        }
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

  // --- 5. Cross-entity Card minTide vs Earliest Archetype Appearance (no dead-on-arrival cards) ---
  const earliestTideByArchetype = new Map<AshlingArchetype, number>();
  for (const tide of bundle.tides) {
    if (!isFiniteNum(tide.tideNumber)) {
      continue;
    }
    for (const group of tide.groups) {
      const ash = ashlingMap.get(group.ashlingId);
      if (ash === undefined) {
        continue;
      }
      const prev = earliestTideByArchetype.get(ash.archetype);
      if (prev === undefined || tide.tideNumber < prev) {
        earliestTideByArchetype.set(ash.archetype, tide.tideNumber);
      }
    }
  }

  for (const card of bundle.cards) {
    const minTide = card.draftPolicy.minTide;
    if (!isFiniteNum(minTide)) {
      continue;
    }
    for (const effect of card.ruleHook.effects) {
      if (effect.kind === 'armor_break_salvage_surge') {
        const earliestNative = earliestTideByArchetype.get('armored') ?? Number.POSITIVE_INFINITY;
        const earliestExtra = isFiniteNum(effect.minExtraTide)
          ? effect.minExtraTide
          : Number.POSITIVE_INFINITY;
        const earliestActive = Math.min(earliestNative, earliestExtra);
        if (Number.isFinite(earliestActive) && minTide < earliestActive) {
          errors.push(
            `card[${card.id}]: draftPolicy.minTide (${minTide}) is earlier than earliest armored tide (${earliestActive}), creating a dead-on-arrival card`,
          );
        }
        if (
          Number.isFinite(earliestNative) &&
          isFiniteNum(effect.minExtraTide) &&
          effect.minExtraTide > Math.max(earliestNative, minTide)
        ) {
          errors.push(
            `card[${card.id}][armor_break_salvage_surge]: minExtraTide (${effect.minExtraTide}) must be <= ${Math.max(earliestNative, minTide)} so extra armored spawns cannot be deferred past mid-game tides`,
          );
        }
      } else if (effect.kind === 'alternating_salvo_polarity') {
        const earliestArmored = earliestTideByArchetype.get('armored') ?? Number.POSITIVE_INFINITY;
        if (Number.isFinite(earliestArmored) && minTide < earliestArmored) {
          errors.push(
            `card[${card.id}]: draftPolicy.minTide (${minTide}) is earlier than earliest armored tide (${earliestArmored}), leaving odd armor-shred shots dead-on-arrival`,
          );
        }
      } else if (effect.kind === 'splitter_frenzy_harvest') {
        const earliestNative = earliestTideByArchetype.get('splitter') ?? Number.POSITIVE_INFINITY;
        const earliestExtra = isFiniteNum(effect.minExtraTide)
          ? effect.minExtraTide
          : Number.POSITIVE_INFINITY;
        const earliestActive = Math.min(earliestNative, earliestExtra);
        if (Number.isFinite(earliestActive) && minTide < earliestActive) {
          errors.push(
            `card[${card.id}]: draftPolicy.minTide (${minTide}) is earlier than earliest splitter tide (${earliestActive}), creating a dead-on-arrival card`,
          );
        }
        if (
          Number.isFinite(earliestNative) &&
          isFiniteNum(effect.minExtraTide) &&
          effect.minExtraTide > Math.max(earliestNative, minTide)
        ) {
          errors.push(
            `card[${card.id}][splitter_frenzy_harvest]: minExtraTide (${effect.minExtraTide}) must be <= ${Math.max(earliestNative, minTide)} so extra splitter spawns cannot be deferred past mid-game tides`,
          );
        }
      }
    }
  }

  // --- 6. Two-Tier Draft Schedule & Field Tunings ---
  if (RULE_CARD_DRAFT_TIDES.length < 8 || RULE_CARD_DRAFT_TIDES.length > 10) {
    errors.push(
      `draftSchedule: RULE_CARD_DRAFT_TIDES length (${RULE_CARD_DRAFT_TIDES.length}) must be in 8..10`,
    );
  }
  let prevRuleTide = 0;
  for (const rt of RULE_CARD_DRAFT_TIDES) {
    if (!isFiniteNum(rt) || !Number.isInteger(rt) || rt < 1 || rt >= EXPECTED_TIDE_COUNT) {
      errors.push(`draftSchedule: RULE_CARD_DRAFT_TIDES entry "${String(rt)}" must be an integer in 1..${EXPECTED_TIDE_COUNT - 1}`);
    } else if (rt <= prevRuleTide) {
      errors.push(`draftSchedule: RULE_CARD_DRAFT_TIDES must be strictly ascending (got ${rt} after ${prevRuleTide})`);
    } else {
      prevRuleTide = rt;
    }
  }
  for (const eliteTide of ELITE_TIDE_NUMBERS) {
    if (eliteTide < EXPECTED_TIDE_COUNT && !RULE_CARD_DRAFT_TIDES.includes(eliteTide)) {
      errors.push(`draftSchedule: elite Tide ${eliteTide} must be included in RULE_CARD_DRAFT_TIDES`);
    }
  }

  if (bundle.tunings !== undefined) {
    const tuningIds = new Set<string>();
    if (bundle.tunings.length < 3) {
      errors.push('tunings: must define at least 3 field tunings for 3-choice maintenance drafts');
    }
    let unconditionalEarlyCount = 0;
    const unconditionalEarlyCapacities: number[] = [];
    for (let i = 0; i < bundle.tunings.length; i++) {
      const tuning = bundle.tunings[i];
      if (tuning === undefined) {
        continue;
      }
      const tCtx = `tuning[${i}:${tuning.id}]`;
      if (!isNonEmptyString(tuning.id)) {
        errors.push(`${tCtx}: id must be non-empty`);
      } else {
        if (tuningIds.has(tuning.id)) {
          errors.push(`${tCtx}: duplicate tuning id "${tuning.id}"`);
        }
        tuningIds.add(tuning.id);
        checkOriginality(tuning.id, `${tCtx}.id`, errors);
      }
      if (!isNonEmptyString(tuning.name)) {
        errors.push(`${tCtx}: name must be non-empty`);
      } else {
        checkOriginality(tuning.name, `${tCtx}.name`, errors);
      }
      if (!isNonEmptyString(tuning.summary)) {
        errors.push(`${tCtx}: summary must be non-empty`);
      } else {
        checkOriginality(tuning.summary, `${tCtx}.summary`, errors);
      }
      if (
        tuning.minTide !== undefined &&
        (!isFiniteNum(tuning.minTide) ||
          !Number.isInteger(tuning.minTide) ||
          tuning.minTide < 1 ||
          tuning.minTide > EXPECTED_TIDE_COUNT)
      ) {
        errors.push(`${tCtx}: minTide must be an integer in 1..${EXPECTED_TIDE_COUNT}`);
      }
      if (
        tuning.maxStacks !== undefined &&
        (!isFiniteNum(tuning.maxStacks) ||
          !Number.isInteger(tuning.maxStacks) ||
          tuning.maxStacks < 1)
      ) {
        errors.push(`${tCtx}: maxStacks must be a positive integer when specified`);
      }
      const eff = tuning.effect;
      if ((tuning.minTide ?? 1) <= 1 && eff.kind !== 'hull_repair' && eff.kind !== 'armor_penetration') {
        unconditionalEarlyCount += 1;
        if (tuning.maxStacks === undefined) {
          unconditionalEarlyCapacities.push(Number.POSITIVE_INFINITY);
        } else if (isFiniteNum(tuning.maxStacks) && Number.isInteger(tuning.maxStacks) && tuning.maxStacks >= 1) {
          unconditionalEarlyCapacities.push(tuning.maxStacks);
        }
      }
      switch (eff.kind) {
        case 'barrel_damage':
          if (!isFiniteNum(eff.damageBonusRatio) || eff.damageBonusRatio <= 0 || eff.damageBonusRatio > 0.03 + 1e-9) {
            errors.push(`${tCtx}[barrel_damage]: damageBonusRatio must be in (0, 0.03] to prevent single-stack tuning spikes`);
          }
          break;
        case 'fire_cadence':
          if (!isFiniteNum(eff.fireRateBonusRatio) || eff.fireRateBonusRatio <= 0 || eff.fireRateBonusRatio > 0.03 + 1e-9) {
            errors.push(`${tCtx}[fire_cadence]: fireRateBonusRatio must be in (0, 0.03] to prevent single-stack tuning spikes`);
          }
          if (
            eff.heatPerShotMultiplier !== undefined &&
            (!isFiniteNum(eff.heatPerShotMultiplier) ||
              eff.heatPerShotMultiplier < 0.96 - 1e-9 ||
              eff.heatPerShotMultiplier > 1)
          ) {
            errors.push(`${tCtx}[fire_cadence]: optional heatPerShotMultiplier must be in [0.96, 1.0]`);
          }
          break;
        case 'cooling_capacity': {
          if (!isFiniteNum(eff.coolRateBonusRatio) || eff.coolRateBonusRatio < 0 || eff.coolRateBonusRatio > 0.03 + 1e-9) {
            errors.push(`${tCtx}[cooling_capacity]: coolRateBonusRatio must be in [0, 0.03] to prevent single-stack tuning spikes`);
          }
          if (!isFiniteNum(eff.heatCapacityBonus) || eff.heatCapacityBonus < 0 || eff.heatCapacityBonus > 6 + 1e-9) {
            errors.push(`${tCtx}[cooling_capacity]: heatCapacityBonus must be in [0, 6] to prevent single-stack tuning spikes`);
          }
          if ((eff.coolRateBonusRatio <= 0) && (eff.heatCapacityBonus <= 0)) {
            errors.push(`${tCtx}[cooling_capacity]: must grant coolRateBonusRatio > 0 or heatCapacityBonus > 0`);
          }
          const coolStacks =
            tuning.maxStacks === undefined
              ? uncappedTuningStacks
              : isFiniteNum(tuning.maxStacks) && Number.isInteger(tuning.maxStacks) && tuning.maxStacks >= 1
                ? tuning.maxStacks
                : uncappedTuningStacks;
          if (isFiniteNum(eff.coolRateBonusRatio) && eff.coolRateBonusRatio * coolStacks > 0.09 + 1e-9) {
            errors.push(
              `${tCtx}[cooling_capacity]: max stacked coolRateBonusRatio (${(eff.coolRateBonusRatio * coolStacks).toFixed(4)}) must be <= 0.090 to avoid dominating other field tunings`,
            );
          }
          if (isFiniteNum(eff.heatCapacityBonus) && eff.heatCapacityBonus * coolStacks > 20 + 1e-9) {
            errors.push(
              `${tCtx}[cooling_capacity]: max stacked heatCapacityBonus (${eff.heatCapacityBonus * coolStacks}) must be <= 20 to avoid dominating other field tunings`,
            );
          }
          break;
        }
        case 'hull_repair':
          if (!isFiniteNum(eff.instantRepair) || eff.instantRepair <= 0 || eff.instantRepair > 22 + 1e-9) {
            errors.push(`${tCtx}[hull_repair]: instantRepair must be in (0, 22]`);
          }
          break;
        case 'hull_plating':
          if (!isFiniteNum(eff.maxHpBonus) || eff.maxHpBonus <= 0 || eff.maxHpBonus > 14 + 1e-9) {
            errors.push(`${tCtx}[hull_plating]: maxHpBonus must be in (0, 14]`);
          }
          if (!isFiniteNum(eff.instantRepair) || eff.instantRepair < 0 || eff.instantRepair > eff.maxHpBonus) {
            errors.push(`${tCtx}[hull_plating]: instantRepair must be in [0, maxHpBonus]`);
          }
          break;
        case 'armor_penetration':
          if (!isFiniteNum(eff.armorShredBonus) || eff.armorShredBonus <= 0 || eff.armorShredBonus > 0.08 + 1e-9) {
            errors.push(`${tCtx}[armor_penetration]: armorShredBonus must be in (0, 0.08]`);
          }
          break;
        default: {
          const unknownEff: never = eff;
          errors.push(`${tCtx}: unrecognized tuning effect kind "${String(unknownEff)}"`);
        }
      }
    }
    if (unconditionalEarlyCount < 3) {
      errors.push(
        `tunings: must have at least 3 unconditionally eligible early full-HP tunings (got ${unconditionalEarlyCount})`,
      );
    }
    // [R8-P1-1 / P1-4] Cross-tuning non-dominance & defensive ceiling guards
    const minTurretHpForTuning = bundle.turrets.reduce(
      (min, t) => (isFiniteNum(t.hull.maxHp) && t.hull.maxHp < min ? t.hull.maxHp : min),
      Number.POSITIVE_INFINITY,
    );
    const minTideClearRepairForTuning = bundle.turrets.reduce(
      (min, t) =>
        isFiniteNum(t.hull.tideClearRepair) && t.hull.tideClearRepair < min ? t.hull.tideClearRepair : min,
      Number.POSITIVE_INFINITY,
    );
    const hullRepairs = bundle.tunings.filter(
      (t): t is FieldTuningDef & { effect: Extract<FieldTuningDef['effect'], { kind: 'hull_repair' }> } =>
        t.effect.kind === 'hull_repair',
    );
    const hullPlatings = bundle.tunings.filter(
      (t): t is FieldTuningDef & { effect: Extract<FieldTuningDef['effect'], { kind: 'hull_plating' }> } =>
        t.effect.kind === 'hull_plating',
    );
    for (const hp of hullPlatings) {
      if (Number.isFinite(minTurretHpForTuning) && hp.effect.maxHpBonus >= minTurretHpForTuning * 0.1) {
        errors.push(
          `tuning[${hp.id}][hull_plating]: maxHpBonus (${hp.effect.maxHpBonus}) must be strictly < 10% of min turret maxHp (${(minTurretHpForTuning * 0.1).toFixed(2)})`,
        );
      }
      for (const hr of hullRepairs) {
        if (hr.effect.instantRepair < hp.effect.instantRepair * 2.0) {
          errors.push(
            `tuning[${hp.id}][hull_plating]: instantRepair (${hp.effect.instantRepair}) dominates tuning[${hr.id}][hull_repair] (${hr.effect.instantRepair}); hull_repair.instantRepair must be >= 2.0x hull_plating.instantRepair`,
          );
        }
      }
    }
    for (const hr of hullRepairs) {
      if (
        Number.isFinite(minTideClearRepairForTuning) &&
        hr.effect.instantRepair > minTideClearRepairForTuning * 1.5
      ) {
        errors.push(
          `tuning[${hr.id}][hull_repair]: instantRepair (${hr.effect.instantRepair}) must be <= 1.5x min turret tideClearRepair (${(minTideClearRepairForTuning * 1.5).toFixed(2)})`,
        );
      }
    }
    // [R10-Audit P1-2] Pooled stacked field-tuning caps across all tuning kinds + armor_penetration earliest-tide guard
    let pooledBarrelDmg = 0;
    let pooledFeedRate = 0;
    let pooledFeedHeatMult = 1;
    let pooledCoolRate = 0;
    let pooledHeatCap = 0;
    let pooledHullPlatingHp = 0;
    let pooledArmorPen = 0;
    let minBarrelDmgPerStack = Number.POSITIVE_INFINITY;
    let maxCadenceWithHeatDiscount = 0;
    const earliestArmoredTide = earliestTideByArchetype.get('armored') ?? Number.POSITIVE_INFINITY;
    for (const tuning of bundle.tunings) {
      const stacks = resolveTuningStacks(tuning);
      const eff = tuning.effect;
      switch (eff.kind) {
        case 'barrel_damage':
          if (isFiniteNum(eff.damageBonusRatio) && eff.damageBonusRatio > 0) {
            pooledBarrelDmg += eff.damageBonusRatio * stacks;
            minBarrelDmgPerStack = Math.min(minBarrelDmgPerStack, eff.damageBonusRatio);
          }
          break;
        case 'fire_cadence':
          if (isFiniteNum(eff.fireRateBonusRatio) && eff.fireRateBonusRatio > 0) {
            pooledFeedRate += eff.fireRateBonusRatio * stacks;
          }
          if (
            eff.heatPerShotMultiplier !== undefined &&
            isFiniteNum(eff.heatPerShotMultiplier) &&
            eff.heatPerShotMultiplier > 0 &&
            eff.heatPerShotMultiplier < 1
          ) {
            pooledFeedHeatMult *= Math.pow(eff.heatPerShotMultiplier, stacks);
            if (isFiniteNum(eff.fireRateBonusRatio) && eff.fireRateBonusRatio > maxCadenceWithHeatDiscount) {
              maxCadenceWithHeatDiscount = eff.fireRateBonusRatio;
            }
          }
          break;
        case 'cooling_capacity':
          if (isFiniteNum(eff.coolRateBonusRatio) && eff.coolRateBonusRatio > 0) {
            pooledCoolRate += eff.coolRateBonusRatio * stacks;
          }
          if (isFiniteNum(eff.heatCapacityBonus) && eff.heatCapacityBonus > 0) {
            pooledHeatCap += eff.heatCapacityBonus * stacks;
          }
          break;
        case 'hull_plating':
          if (isFiniteNum(eff.maxHpBonus) && eff.maxHpBonus > 0) {
            pooledHullPlatingHp += eff.maxHpBonus * stacks;
          }
          break;
        case 'armor_penetration':
          if (isFiniteNum(eff.armorShredBonus) && eff.armorShredBonus > 0) {
            pooledArmorPen += eff.armorShredBonus * stacks;
          }
          if (Number.isFinite(earliestArmoredTide) && (tuning.minTide ?? 1) < earliestArmoredTide) {
            errors.push(
              `tuning[${tuning.id}][armor_penetration]: minTide (${tuning.minTide ?? 1}) is earlier than earliest armored tide (${earliestArmoredTide}), creating a dead early tuning slot`,
            );
          }
          break;
        case 'hull_repair':
          if (isFiniteNum(eff.instantRepair) && eff.instantRepair > 12 + 1e-9) {
            errors.push(
              `tuning[${tuning.id}][hull_repair]: instantRepair (${eff.instantRepair}) must be <= 12 to prevent unbounded sustain inflation`,
            );
          }
          break;
      }
    }
    if (pooledBarrelDmg > 0.08 + 1e-9) {
      errors.push(
        `tunings[barrel_damage]: pooled max stacked damageBonusRatio (${pooledBarrelDmg.toFixed(4)}) must be <= 0.08`,
      );
    }
    if (
      Number.isFinite(minBarrelDmgPerStack) &&
      maxCadenceWithHeatDiscount > 0 &&
      minBarrelDmgPerStack <= maxCadenceWithHeatDiscount + 1e-9
    ) {
      errors.push(
        `tunings[barrel_damage]: damageBonusRatio (${minBarrelDmgPerStack.toFixed(4)}) must strictly exceed fire_cadence (${maxCadenceWithHeatDiscount.toFixed(4)}) when fire_cadence also discounts heatPerShotMultiplier < 1`,
      );
    }
    if (pooledFeedRate > 0.08 + 1e-9) {
      errors.push(
        `tunings[fire_cadence]: pooled max stacked fireRateBonusRatio (${pooledFeedRate.toFixed(4)}) must be <= 0.08`,
      );
    }
    if (pooledFeedHeatMult < 0.94 - 1e-9) {
      errors.push(
        `tunings[fire_cadence]: pooled cumulative heatPerShotMultiplier (${pooledFeedHeatMult.toFixed(4)}) must be >= 0.94 to preserve net-positive fire heat`,
      );
    }
    if (pooledCoolRate > 0.09 + 1e-9) {
      errors.push(
        `tunings[cooling_capacity]: pooled max stacked coolRateBonusRatio (${pooledCoolRate.toFixed(4)}) must be <= 0.090`,
      );
    }
    if (pooledHeatCap > 20 + 1e-9) {
      errors.push(
        `tunings[cooling_capacity]: pooled max stacked heatCapacityBonus (${pooledHeatCap}) must be <= 20`,
      );
    }
    if (Number.isFinite(minTurretHpForTuning) && pooledHullPlatingHp > minTurretHpForTuning * 0.45 + 1e-9) {
      errors.push(
        `tunings[hull_plating]: pooled max stacked maxHpBonus (${pooledHullPlatingHp}) must be <= 45% of min turret maxHp (${(minTurretHpForTuning * 0.45).toFixed(2)})`,
      );
    }
    if (pooledArmorPen > 0.32 + 1e-9) {
      errors.push(
        `tunings[armor_penetration]: pooled max stacked armorShredBonus (${pooledArmorPen.toFixed(4)}) must be <= 0.32`,
      );
    }
    // [Commit 6V / R70-2] T5-T20 weighted shielded-EHP DPS ROI hard floor for armor_penetration tunings (>= 70% of barrel_damage on best turret)
    if (Number.isFinite(minBarrelDmgPerStack) && minBarrelDmgPerStack > 0 && bundle.tides.length > 0 && bundle.turrets.length > 0) {
      const tuningAshMap = new Map(bundle.ashlings.map((a) => [a.id, a]));
      for (const tuning of bundle.tunings) {
        if (
          tuning.effect.kind !== 'armor_penetration' ||
          !isFiniteNum(tuning.effect.armorShredBonus) ||
          tuning.effect.armorShredBonus <= 0
        ) {
          continue;
        }
        const startTide = tuning.minTide ?? 1;
        const shredDelta = tuning.effect.armorShredBonus;
        let bestGain = 0;
        let bestTurretId = '';
        let hasShieldedEhp = false;
        for (const t of bundle.turrets) {
          if (!isFiniteNum(t.stats.armorShred)) continue;
          const s = Math.min(1, Math.max(0, t.stats.armorShred));
          let baseShots = 0;
          let tunedShots = 0;
          for (const tide of bundle.tides) {
            if (tide.tideNumber < startTide || !isFiniteNum(tide.hpScale) || tide.hpScale <= 0) continue;
            for (const g of tide.groups) {
              const a = tuningAshMap.get(g.ashlingId);
              if (a === undefined || !isFiniteNum(g.count) || g.count <= 0) continue;
              const hpPool = isFiniteNum(a.hp) && a.hp > 0 ? g.count * a.hp * tide.hpScale : 0;
              const shPool = isFiniteNum(a.shield) && a.shield > 0 ? g.count * a.shield * tide.hpScale : 0;
              const dr =
                isFiniteNum(a.shieldDamageReduction) && a.shieldDamageReduction > 0 && a.shieldDamageReduction < 1
                  ? a.shieldDamageReduction
                  : 0;
              if (shPool > 0 && dr > 0) hasShieldedEhp = true;
              const m0 = 1 - dr * (1 - s);
              const m1 = 1 - dr * (1 - Math.min(1, s + shredDelta));
              baseShots += hpPool + (shPool > 0 && m0 > 1e-9 ? shPool / m0 : 0);
              tunedShots += hpPool + (shPool > 0 && m1 > 1e-9 ? shPool / m1 : 0);
            }
          }
          if (tunedShots > 1e-9 && baseShots > 0) {
            const gain = baseShots / tunedShots - 1;
            if (gain > bestGain) {
              bestGain = gain;
              bestTurretId = t.id;
            }
          }
        }
        const minRoiFloor = 0.7 * minBarrelDmgPerStack;
        if (hasShieldedEhp && bestGain < minRoiFloor - 1e-9) {
          errors.push(
            `tuning[${tuning.id}][armor_penetration]: best-turret (${bestTurretId}) T5-T20 weighted DPS gain (+${(bestGain * 100).toFixed(2)}%) falls below 70% barrel_damage floor (+${(minRoiFloor * 100).toFixed(2)}%), creating a dead tuning option`,
          );
        }
        // [Commit 7A / R77-4] Single-stack shielded bottleneck dominance hard cap (<= 5.0x barrel_damage on native shielded enemies)
        let maxCoreShieldDr = 0;
        for (const a of bundle.ashlings) {
          if (
            a !== null &&
            a !== undefined &&
            isFiniteNum(a.shield) &&
            a.shield > 0 &&
            isFiniteNum(a.shieldDamageReduction) &&
            a.shieldDamageReduction > maxCoreShieldDr &&
            a.shieldDamageReduction < 1
          ) {
            maxCoreShieldDr = a.shieldDamageReduction;
          }
        }
        if (maxCoreShieldDr > 0) {
          let maxBottleneckRatio = 0;
          let maxBottleneckTurret = '';
          for (const t of bundle.turrets) {
            if (!isFiniteNum(t.stats.armorShred)) continue;
            const s = Math.min(1, Math.max(0, t.stats.armorShred));
            const m0 = 1 - maxCoreShieldDr * (1 - s);
            const m1 = 1 - maxCoreShieldDr * (1 - Math.min(1, s + shredDelta));
            if (m0 > 1e-9) {
              const singleStackGain = m1 / m0 - 1;
              const ratio = singleStackGain / minBarrelDmgPerStack;
              if (ratio > maxBottleneckRatio) {
                maxBottleneckRatio = ratio;
                maxBottleneckTurret = t.id;
              }
            }
          }
          if (maxBottleneckRatio > 5.0 + 1e-9) {
            errors.push(
              `tuning[${tuning.id}][armor_penetration]: single-stack shielded bottleneck gain on ${maxBottleneckTurret} (${maxBottleneckRatio.toFixed(2)}x barrel_damage vs ${(maxCoreShieldDr * 100).toFixed(0)}% shieldDR) exceeds 5.0x auto-pick ceiling`,
            );
          }
        }
      }
    }
    if (unconditionalEarlyCapacities.length >= 3) {
      // Exact pigeonhole condition: sorting capacities c_1 <= ... <= c_k, worst-case greedy depletion
      // across (tuningTideCount - 1) prior picks still leaves >= 3 options on the final tuning tide
      // iff sum_{i=0}^{k-3} c_i >= tuningTideCount.
      const sortedCaps = [...unconditionalEarlyCapacities].sort((a, b) => a - b);
      let worstCaseDepletableCapacity = 0;
      for (let i = 0; i < sortedCaps.length - 2; i++) {
        worstCaseDepletableCapacity += sortedCaps[i] ?? 0;
      }
      if (worstCaseDepletableCapacity < tuningTideCount) {
        errors.push(
          `tunings: worst-case unconditional stack capacity (${worstCaseDepletableCapacity}, sum of smallest ${sortedCaps.length - 2} early unconditional tunings) must be >= ${tuningTideCount} to prevent 3-choice offer starvation`,
        );
      }
    }
  }

  // --- 7. Tidebringers (Three-Phase Milestone Encounters) ---
  if (bundle.tidebringers !== undefined) {
    if (bundle.tidebringers.length === 0) {
      errors.push('tidebringers: must define at least 1 Tidebringer when provided');
    }
    let minTurretRange = Number.POSITIVE_INFINITY;
    for (const turret of bundle.turrets) {
      if (isFiniteNum(turret.stats.range) && turret.stats.range < minTurretRange) {
        minTurretRange = turret.stats.range;
      }
    }

    const tidebringerIds = new Set<string>();
    const seenTidebringerTides = new Set<number>();
    const expansionAshlingIdSet = new Set<string>(
      (bundle.expansionAshlings ?? [])
        .map((a) => a?.id)
        .filter((id): id is string => isNonEmptyString(id)),
    );
    for (let i = 0; i < bundle.tidebringers.length; i++) {
      const tb = bundle.tidebringers[i];
      if (tb === undefined) {
        continue;
      }
      const tbCtx = `tidebringer[${i}:${tb.id}]`;

      if (!isNonEmptyString(tb.id)) {
        errors.push(`${tbCtx}: id must be non-empty`);
      } else {
        if (!inList(TIDEBRINGER_IDS, tb.id)) {
          errors.push(
            `${tbCtx}: id "${tb.id}" is not in TIDEBRINGER_IDS [${TIDEBRINGER_IDS.join(', ')}]`,
          );
        }
        if (tidebringerIds.has(tb.id)) {
          errors.push(`${tbCtx}: duplicate tidebringer id "${tb.id}"`);
        }
        tidebringerIds.add(tb.id);
        checkOriginality(tb.id, `${tbCtx}.id`, errors);
      }
      if (!isNonEmptyString(tb.name)) {
        errors.push(`${tbCtx}: name must be non-empty`);
      } else {
        checkOriginality(tb.name, `${tbCtx}.name`, errors);
      }
      if (!isNonEmptyString(tb.subtitle)) {
        errors.push(`${tbCtx}: subtitle must be non-empty`);
      } else {
        checkOriginality(tb.subtitle, `${tbCtx}.subtitle`, errors);
      }
      if (
        !isFiniteNum(tb.tideNumber) ||
        !Number.isInteger(tb.tideNumber) ||
        !ELITE_TIDE_NUMBERS.includes(tb.tideNumber)
      ) {
        errors.push(
          `${tbCtx}: tideNumber (${String(tb.tideNumber)}) must be one of elite milestone tides [${ELITE_TIDE_NUMBERS.join(', ')}]`,
        );
      } else if (seenTidebringerTides.has(tb.tideNumber)) {
        errors.push(
          `${tbCtx}: duplicate tidebringer tideNumber ${tb.tideNumber} (collides in TIDEBRINGER_BY_TIDE)`,
        );
      } else {
        seenTidebringerTides.add(tb.tideNumber);
      }
      if (tb.deathTier !== undefined && !inList(TIDEBRINGER_DEATH_TIERS, tb.deathTier)) {
        errors.push(
          `${tbCtx}: deathTier (${String(tb.deathTier)}) must be one of [${TIDEBRINGER_DEATH_TIERS.join(', ')}]`,
        );
      }
      if (!isFiniteNum(tb.spawnDelaySec) || tb.spawnDelaySec < 0) {
        errors.push(`${tbCtx}: spawnDelaySec must be >= 0`);
      }
      if (!isFiniteNum(tb.baseHp) || tb.baseHp <= 0) {
        errors.push(`${tbCtx}: baseHp must be > 0`);
      }
      if (!isFiniteNum(tb.bodyRadius) || tb.bodyRadius <= 0 || tb.bodyRadius > LANE_HALF_WIDTH) {
        errors.push(`${tbCtx}: bodyRadius must be in (0, ${LANE_HALF_WIDTH}]`);
      }
      if (!isFiniteNum(tb.contactDamage) || tb.contactDamage <= 0) {
        errors.push(`${tbCtx}: contactDamage must be > 0`);
      }
      if (!isFiniteNum(tb.attackCooldownSec) || tb.attackCooldownSec <= 0) {
        errors.push(`${tbCtx}: attackCooldownSec must be > 0`);
      }
      if (!isFiniteNum(tb.reward) || tb.reward < 0) {
        errors.push(`${tbCtx}: reward must be >= 0`);
      }
      if (!isFiniteNum(tb.threatWeight) || tb.threatWeight <= 0) {
        errors.push(`${tbCtx}: threatWeight must be > 0`);
      }

      if (tb.phases.length !== 3) {
        errors.push(`${tbCtx}: must define exactly 3 phases, got ${tb.phases.length}`);
      }
      let prevThreshold = Number.POSITIVE_INFINITY;
      for (let pIdx = 0; pIdx < tb.phases.length; pIdx++) {
        const phase = tb.phases[pIdx];
        if (phase === undefined) {
          continue;
        }
        const pCtx = `${tbCtx}.phase[${pIdx + 1}]`;
        if (phase.phaseIndex !== pIdx + 1) {
          errors.push(`${pCtx}: phaseIndex must be ${pIdx + 1}, got ${String(phase.phaseIndex)}`);
        }
        if (!isNonEmptyString(phase.name)) {
          errors.push(`${pCtx}: name must be non-empty`);
        } else {
          checkOriginality(phase.name, `${pCtx}.name`, errors);
        }
        if (
          !isFiniteNum(phase.hpThresholdRatio) ||
          phase.hpThresholdRatio <= 0 ||
          phase.hpThresholdRatio > 1
        ) {
          errors.push(`${pCtx}: hpThresholdRatio must be in (0, 1]`);
        } else {
          if (pIdx === 0 && phase.hpThresholdRatio !== 1) {
            errors.push(`${pCtx}: phase 1 hpThresholdRatio must equal 1`);
          }
          if (phase.hpThresholdRatio >= prevThreshold) {
            errors.push(
              `${pCtx}: hpThresholdRatio (${phase.hpThresholdRatio}) must be strictly less than previous phase (${prevThreshold})`,
            );
          }
          prevThreshold = phase.hpThresholdRatio;
        }
        if (!isFiniteNum(phase.transitionStaggerSec) || phase.transitionStaggerSec < 0) {
          errors.push(`${pCtx}: transitionStaggerSec must be >= 0`);
        } else if (pIdx === 0 && phase.transitionStaggerSec !== 0) {
          errors.push(`${pCtx}: phase 1 transitionStaggerSec must be 0`);
        }
        if (!isFiniteNum(phase.speed) || phase.speed <= 0) {
          errors.push(`${pCtx}: speed must be > 0`);
        }
        if (!isFiniteNum(phase.stopRange) || phase.stopRange < 0 || phase.stopRange >= ROAD_LENGTH) {
          errors.push(`${pCtx}: stopRange must be in [0, ${ROAD_LENGTH})`);
        } else if (phase.stopRange > 0 && Number.isFinite(minTurretRange)) {
          const bossRadiusPx = isFiniteNum(tb.bodyRadius)
            ? Math.max(12, Math.round(tb.bodyRadius * ROAD_TO_WORLD_SCALE))
            : 12;
          const reqRange = computeWorstCase2DReach(phase.stopRange, bossRadiusPx);
          if (reqRange > minTurretRange) {
            errors.push(
              `${pCtx}: stopRange (${phase.stopRange}) requires 2D turret range ${reqRange} > min turret range (${minTurretRange}), causing soft-lock`,
            );
          }
        }
        if (!isFiniteNum(phase.shieldGrantRatio) || phase.shieldGrantRatio < 0) {
          errors.push(`${pCtx}: shieldGrantRatio must be >= 0`);
        }
        if (
          !isFiniteNum(phase.shieldDamageReduction) ||
          phase.shieldDamageReduction < 0 ||
          phase.shieldDamageReduction > 0.9
        ) {
          errors.push(`${pCtx}: shieldDamageReduction must be in [0, 0.9]`);
        }
        if (
          isFiniteNum(phase.shieldGrantRatio) &&
          phase.shieldGrantRatio === 0 &&
          isFiniteNum(phase.shieldDamageReduction) &&
          phase.shieldDamageReduction > 0
        ) {
          errors.push(`${pCtx}: shieldDamageReduction > 0 requires shieldGrantRatio > 0`);
        }
        if (!isFiniteNum(phase.armorHardness) || phase.armorHardness < 0 || phase.armorHardness > 1) {
          errors.push(`${pCtx}: armorHardness must be in [0, 1]`);
        }
        if (
          !isFiniteNum(phase.knockbackResist) ||
          phase.knockbackResist < 0 ||
          phase.knockbackResist > 1
        ) {
          errors.push(`${pCtx}: knockbackResist must be in [0, 1]`);
        }

        if (phase.summon !== undefined) {
          const s = phase.summon;
          if (!isNonEmptyString(s.ashlingId) || (!ashlingMap.has(s.ashlingId) && !expansionAshlingIdSet.has(s.ashlingId))) {
            errors.push(`${pCtx}.summon: ashlingId "${String(s.ashlingId)}" does not exist in ashlings or expansionAshlings`);
          }
          if (!isFiniteNum(s.onEnterCount) || !Number.isInteger(s.onEnterCount) || s.onEnterCount < 0) {
            errors.push(`${pCtx}.summon: onEnterCount must be an integer >= 0`);
          }
          if (
            !isFiniteNum(s.periodicCount) ||
            !Number.isInteger(s.periodicCount) ||
            s.periodicCount < 0
          ) {
            errors.push(`${pCtx}.summon: periodicCount must be an integer >= 0`);
          }
          if (isFiniteNum(s.onEnterCount) && isFiniteNum(s.periodicCount) && s.onEnterCount + s.periodicCount <= 0) {
            errors.push(`${pCtx}.summon: must spawn at least 1 escort via onEnterCount or periodicCount`);
          }
          if (s.periodicCount > 0) {
            if (!isFiniteNum(s.intervalSec) || s.intervalSec <= 0) {
              errors.push(`${pCtx}.summon: intervalSec must be > 0 when periodicCount > 0`);
            }
          } else if (!isFiniteNum(s.intervalSec) || s.intervalSec !== 0) {
            errors.push(`${pCtx}.summon: intervalSec must be 0 when periodicCount === 0`);
          }
          const safeOnEnter = isFiniteNum(s.onEnterCount) && s.onEnterCount >= 0 ? s.onEnterCount : 0;
          const safePeriodic = isFiniteNum(s.periodicCount) && s.periodicCount > 0 ? s.periodicCount : 0;
          const minRequiredCap = Math.max(1, safeOnEnter + safePeriodic);
          if (
            !isFiniteNum(s.maxTotalSummons) ||
            !Number.isInteger(s.maxTotalSummons) ||
            s.maxTotalSummons < 1 ||
            s.maxTotalSummons < minRequiredCap
          ) {
            errors.push(
              `${pCtx}.summon: maxTotalSummons must be an integer >= ${minRequiredCap} (onEnterCount + at least one periodic batch when periodicCount > 0)`,
            );
          }
          if (!isFiniteNum(s.flankOffset) || s.flankOffset < 0 || s.flankOffset > LANE_HALF_WIDTH) {
            errors.push(`${pCtx}.summon: flankOffset must be in [0, ${LANE_HALF_WIDTH}]`);
          }
        }

        if (phase.pressure !== undefined) {
          const pr = phase.pressure;
          switch (pr.kind) {
            case 'escort_bulwark':
              if (!isFiniteNum(pr.auraRadius) || pr.auraRadius <= 0 || pr.auraRadius > ROAD_LENGTH) {
                errors.push(`${pCtx}[escort_bulwark]: auraRadius must be in (0, ${ROAD_LENGTH}]`);
              }
              if (
                !isFiniteNum(pr.escortDamageReduction) ||
                pr.escortDamageReduction <= 0 ||
                pr.escortDamageReduction > 0.75
              ) {
                errors.push(`${pCtx}[escort_bulwark]: escortDamageReduction must be in (0, 0.75]`);
              }
              break;
            case 'heat_flare':
              if (!isFiniteNum(pr.intervalSec) || pr.intervalSec <= 0) {
                errors.push(`${pCtx}[heat_flare]: intervalSec must be > 0`);
              }
              if (
                !isFiniteNum(pr.telegraphSec) ||
                pr.telegraphSec <= 0 ||
                (isFiniteNum(pr.intervalSec) && pr.telegraphSec >= pr.intervalSec)
              ) {
                errors.push(`${pCtx}[heat_flare]: telegraphSec must be in (0, intervalSec)`);
              }
              if (
                !isFiniteNum(pr.turretHeatAdd) ||
                pr.turretHeatAdd <= 0 ||
                pr.turretHeatAdd > HEAT_MAX
              ) {
                errors.push(`${pCtx}[heat_flare]: turretHeatAdd must be in (0, ${HEAT_MAX}]`);
              }
              break;
            case 'lunge_surge':
              if (!isFiniteNum(pr.intervalSec) || pr.intervalSec <= 0) {
                errors.push(`${pCtx}[lunge_surge]: intervalSec must be > 0`);
              }
              if (!isFiniteNum(pr.telegraphSec) || pr.telegraphSec <= 0) {
                errors.push(`${pCtx}[lunge_surge]: telegraphSec must be > 0`);
              }
              if (!isFiniteNum(pr.durationSec) || pr.durationSec <= 0) {
                errors.push(`${pCtx}[lunge_surge]: durationSec must be > 0`);
              }
              if (
                isFiniteNum(pr.intervalSec) &&
                isFiniteNum(pr.telegraphSec) &&
                isFiniteNum(pr.durationSec) &&
                pr.telegraphSec + pr.durationSec >= pr.intervalSec
              ) {
                errors.push(`${pCtx}[lunge_surge]: telegraphSec + durationSec must be < intervalSec`);
              }
              if (!isFiniteNum(pr.speedMultiplier) || pr.speedMultiplier <= 1) {
                errors.push(`${pCtx}[lunge_surge]: speedMultiplier must be > 1`);
              }
              if (
                !isFiniteNum(pr.surgeKnockbackResist) ||
                pr.surgeKnockbackResist < 0 ||
                pr.surgeKnockbackResist > 1
              ) {
                errors.push(`${pCtx}[lunge_surge]: surgeKnockbackResist must be in [0, 1]`);
              }
              if (
                pr.launchTurretHeatAdd !== undefined &&
                (!isFiniteNum(pr.launchTurretHeatAdd) ||
                  pr.launchTurretHeatAdd <= 0 ||
                  pr.launchTurretHeatAdd > 40)
              ) {
                errors.push(`${pCtx}[lunge_surge]: launchTurretHeatAdd must be in (0, 40]`);
              }
              break;
            case 'ranged_barrage':
              if (!isFiniteNum(pr.range) || pr.range <= 0 || pr.range >= ROAD_LENGTH) {
                errors.push(`${pCtx}[ranged_barrage]: range must be in (0, ${ROAD_LENGTH})`);
              } else {
                if (Number.isFinite(minTurretRange)) {
                  const bossRadiusPx = isFiniteNum(tb.bodyRadius)
                    ? Math.max(12, Math.round(tb.bodyRadius * ROAD_TO_WORLD_SCALE))
                    : 12;
                  const reqRange = computeWorstCase2DReach(pr.range, bossRadiusPx);
                  if (reqRange > minTurretRange) {
                    errors.push(
                      `${pCtx}[ranged_barrage]: range (${pr.range}) requires 2D turret range ${reqRange} > min turret range (${minTurretRange}), causing soft-lock`,
                    );
                  }
                }
                if (isFiniteNum(phase.stopRange) && phase.stopRange > 0 && pr.range < phase.stopRange) {
                  errors.push(
                    `${pCtx}[ranged_barrage]: range (${pr.range}) is shorter than phase stopRange (${phase.stopRange}), so barrage can never fire`,
                  );
                }
              }
              if (!isFiniteNum(pr.intervalSec) || pr.intervalSec <= 0) {
                errors.push(`${pCtx}[ranged_barrage]: intervalSec must be > 0`);
              }
              if (
                !isFiniteNum(pr.telegraphSec) ||
                pr.telegraphSec <= 0 ||
                (isFiniteNum(pr.intervalSec) && pr.telegraphSec >= pr.intervalSec)
              ) {
                errors.push(`${pCtx}[ranged_barrage]: telegraphSec must be in (0, intervalSec)`);
              }
              if (
                !isFiniteNum(pr.projectileCount) ||
                !Number.isInteger(pr.projectileCount) ||
                pr.projectileCount < 1
              ) {
                errors.push(`${pCtx}[ranged_barrage]: projectileCount must be an integer >= 1`);
              }
              if (!isFiniteNum(pr.damagePerHit) || pr.damagePerHit <= 0) {
                errors.push(`${pCtx}[ranged_barrage]: damagePerHit must be > 0`);
              }
              break;
            default: {
              const unknownPr: never = pr;
              errors.push(`${pCtx}: unrecognized pressure kind "${String(unknownPr)}"`);
            }
          }
        }

        if (phase.shieldTether !== undefined) {
          const st = phase.shieldTether;
          if (
            !isFiniteNum(st.bossDamageReduction) ||
            st.bossDamageReduction <= 0 ||
            st.bossDamageReduction > 0.75
          ) {
            errors.push(`${pCtx}.shieldTether: bossDamageReduction must be in (0, 0.75]`);
          }
          if (!isFiniteNum(st.maxLinks) || !Number.isInteger(st.maxLinks) || st.maxLinks < 1) {
            errors.push(`${pCtx}.shieldTether: maxLinks must be an integer >= 1`);
          }
          if (phase.summon === undefined) {
            errors.push(
              `${pCtx}.shieldTether: requires phase.summon so tethered escorts can spawn`,
            );
          }
        }

        if (phase.chargeInterrupt !== undefined) {
          const ci = phase.chargeInterrupt;
          if (
            !isFiniteNum(ci.damageThresholdRatio) ||
            ci.damageThresholdRatio <= 0 ||
            ci.damageThresholdRatio > 0.35
          ) {
            errors.push(`${pCtx}.chargeInterrupt: damageThresholdRatio must be in (0, 0.35]`);
          }
          if (!isFiniteNum(ci.staggerSec) || ci.staggerSec <= 0 || ci.staggerSec > 5) {
            errors.push(`${pCtx}.chargeInterrupt: staggerSec must be in (0, 5]`);
          }
          if (
            !isFiniteNum(ci.pushbackRoadUnits) ||
            ci.pushbackRoadUnits < 0 ||
            ci.pushbackRoadUnits > 300
          ) {
            errors.push(`${pCtx}.chargeInterrupt: pushbackRoadUnits must be in [0, 300]`);
          }
          if (
            phase.pressure?.kind !== 'lunge_surge' &&
            phase.pressure?.kind !== 'ranged_barrage'
          ) {
            errors.push(
              `${pCtx}.chargeInterrupt: requires phase.pressure.kind === "lunge_surge" or "ranged_barrage"`,
            );
          }
          if (ci.counterplayTurretHeatCool !== undefined) {
            if (phase.pressure?.kind !== 'lunge_surge') {
              errors.push(
                `${pCtx}.chargeInterrupt: counterplayTurretHeatCool requires phase.pressure.kind === "lunge_surge"`,
              );
            }
            if (
              !isFiniteNum(ci.counterplayTurretHeatCool) ||
              ci.counterplayTurretHeatCool <= 0 ||
              ci.counterplayTurretHeatCool > 40
            ) {
              errors.push(`${pCtx}.chargeInterrupt: counterplayTurretHeatCool must be in (0, 40]`);
            }
          }
          if (ci.backfireShieldRatio !== undefined) {
            if (phase.pressure?.kind !== 'lunge_surge') {
              errors.push(
                `${pCtx}.chargeInterrupt: backfireShieldRatio requires phase.pressure.kind === "lunge_surge"`,
              );
            }
            if (
              !isFiniteNum(ci.backfireShieldRatio) ||
              ci.backfireShieldRatio <= 0 ||
              ci.backfireShieldRatio > 0.5
            ) {
              errors.push(`${pCtx}.chargeInterrupt: backfireShieldRatio must be in (0, 0.5]`);
            }
          }
        }

        if (phase.ruleOverride !== undefined) {
          const ro = phase.ruleOverride;
          if (!isNonEmptyString(ro.label)) {
            errors.push(`${pCtx}.ruleOverride: label must be non-empty`);
          } else {
            checkOriginality(ro.label, `${pCtx}.ruleOverride.label`, errors);
          }
          if (!isNonEmptyString(ro.summary)) {
            errors.push(`${pCtx}.ruleOverride: summary must be non-empty`);
          } else {
            checkOriginality(ro.summary, `${pCtx}.ruleOverride.summary`, errors);
          }
          switch (ro.kind) {
            case 'thermal_suppression':
              if (
                !isFiniteNum(ro.coolRateMultiplier) ||
                ro.coolRateMultiplier <= 0 ||
                ro.coolRateMultiplier >= 1
              ) {
                errors.push(
                  `${pCtx}.ruleOverride[thermal_suppression]: coolRateMultiplier must be in (0, 1)`,
                );
              }
              break;
            case 'swarm_tempo_surge':
              if (
                !isFiniteNum(ro.enemySpeedMultiplier) ||
                ro.enemySpeedMultiplier <= 1 ||
                ro.enemySpeedMultiplier > 2.5
              ) {
                errors.push(
                  `${pCtx}.ruleOverride[swarm_tempo_surge]: enemySpeedMultiplier must be in (1, 2.5]`,
                );
              }
              if (
                !isFiniteNum(ro.escortDamageReduction) ||
                ro.escortDamageReduction < 0 ||
                ro.escortDamageReduction > 0.5
              ) {
                errors.push(
                  `${pCtx}.ruleOverride[swarm_tempo_surge]: escortDamageReduction must be in [0, 0.5]`,
                );
              }
              break;
            case 'redline_brinkmanship':
              if (
                !isFiniteNum(ro.heatPerShotMultiplier) ||
                ro.heatPerShotMultiplier <= 1 ||
                ro.heatPerShotMultiplier > 2.5
              ) {
                errors.push(
                  `${pCtx}.ruleOverride[redline_brinkmanship]: heatPerShotMultiplier must be in (1, 2.5]`,
                );
              }
              if (
                !isFiniteNum(ro.heatThresholdRatio) ||
                ro.heatThresholdRatio <= 0 ||
                ro.heatThresholdRatio >= 1
              ) {
                errors.push(
                  `${pCtx}.ruleOverride[redline_brinkmanship]: heatThresholdRatio must be in (0, 1)`,
                );
              }
              if (
                !isFiniteNum(ro.hotDamageBonusRatio) ||
                ro.hotDamageBonusRatio <= 0 ||
                ro.hotDamageBonusRatio > 1.5
              ) {
                errors.push(
                  `${pCtx}.ruleOverride[redline_brinkmanship]: hotDamageBonusRatio must be in (0, 1.5]`,
                );
              }
              break;
            default: {
              const unknownRo: never = ro;
              const unknownKind =
                typeof unknownRo === 'object' && unknownRo !== null && 'kind' in unknownRo
                  ? (unknownRo as { readonly kind?: unknown }).kind
                  : unknownRo;
              errors.push(`${pCtx}.ruleOverride: unrecognized kind "${String(unknownKind)}"`);
            }
          }
        }
      }
    }
  }

  // --- 8. Optional Expansion Cards, Visual Meta & Synergy Graph (Commit 4B / 4C Batch 2A / Commit 6E Batch 4) ---
  const validateExpansionCardEffect = (
    effect: AllExpansionCardEffect,
    cardContext: string,
    excludedSet: ReadonlySet<string>,
    cardPolicy: AnyExpansionUpgradeCardDef['draftPolicy'],
    cardId: string,
  ): { readonly hasDownside: boolean } => {
    if (effect === null || typeof effect !== 'object') {
      errors.push(`${cardContext}: expansion effect entry must be a non-null object`);
      return { hasDownside: false };
    }
    switch (effect.kind) {
      case 'throttle_gearshift_surge': {
        if (!isFiniteNum(effect.triggerCooldownSec) || effect.triggerCooldownSec <= 0 || effect.triggerCooldownSec > 15) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: triggerCooldownSec must be in (0, 15]`);
        }
        if (
          !isFiniteNum(effect.windowSec) ||
          effect.windowSec <= 0 ||
          (isFiniteNum(effect.triggerCooldownSec) &&
            (effect.windowSec >= effect.triggerCooldownSec ||
              effect.windowSec > effect.triggerCooldownSec * 0.6 + 1e-9))
        ) {
          errors.push(
            `${cardContext}[throttle_gearshift_surge]: windowSec must be in (0, 0.60 * triggerCooldownSec]`,
          );
        }
        if (!isFiniteNum(effect.minShots) || !Number.isInteger(effect.minShots) || effect.minShots < 1) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: minShots must be an integer >= 1`);
        }
        if (
          !isFiniteNum(effect.maxShots) ||
          !Number.isInteger(effect.maxShots) ||
          effect.maxShots > 8 ||
          (isFiniteNum(effect.minShots) && effect.maxShots < effect.minShots)
        ) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: maxShots must be an integer in [minShots, 8]`);
        }
        if (!isFiniteNum(effect.surgeHeatMultiplier) || effect.surgeHeatMultiplier < 0.35 - 1e-9 || effect.surgeHeatMultiplier > 1) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: surgeHeatMultiplier must be in [0.35, 1]`);
        }
        if (!isFiniteNum(effect.surgeDamageMultiplier) || effect.surgeDamageMultiplier < 1 || effect.surgeDamageMultiplier > 2) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: surgeDamageMultiplier must be in [1, 2.0]`);
        }
        if (!isFiniteNum(effect.bonusCritChance) || effect.bonusCritChance < 0 || effect.bonusCritChance > 0.6) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: bonusCritChance must be in [0, 0.60]`);
        }
        if (
          !isFiniteNum(effect.staleTierThresholdSec) ||
          effect.staleTierThresholdSec <= 0 ||
          (isFiniteNum(effect.triggerCooldownSec) &&
            effect.triggerCooldownSec - effect.staleTierThresholdSec < 0.25 - 1e-9)
        ) {
          errors.push(
            `${cardContext}[throttle_gearshift_surge]: staleTierThresholdSec must be > 0 and leave >= 0.25s stale window before triggerCooldownSec`,
          );
        }
        const hasDownside =
          isFiniteNum(effect.staleTierHeatMultiplier) &&
          effect.staleTierHeatMultiplier >= 1.1 - 1e-9 &&
          effect.staleTierHeatMultiplier <= 2.5 &&
          isFiniteNum(effect.staleTierThresholdSec) &&
          effect.staleTierThresholdSec > 0;
        if (!hasDownside) {
          errors.push(`${cardContext}[throttle_gearshift_surge]: staleTierHeatMultiplier must be in [1.10, 2.5] to enforce meaningful trade-off`);
        }
        if (
          isFiniteNum(effect.triggerCooldownSec) &&
          effect.triggerCooldownSec > 0 &&
          isFiniteNum(effect.windowSec) &&
          isFiniteNum(effect.staleTierThresholdSec) &&
          isFiniteNum(effect.surgeHeatMultiplier) &&
          isFiniteNum(effect.staleTierHeatMultiplier)
        ) {
          const midSpan = Math.max(0, effect.staleTierThresholdSec - effect.windowSec);
          const staleSpan = Math.max(0, effect.triggerCooldownSec - effect.staleTierThresholdSec);
          const cycleHeat =
            (effect.windowSec * effect.surgeHeatMultiplier +
              midSpan * 1 +
              staleSpan * effect.staleTierHeatMultiplier) /
            effect.triggerCooldownSec;
          if (cycleHeat < 1 - 1e-9) {
            warnings.push(
              `${cardContext}[throttle_gearshift_surge]: time-weighted continuous-fire cycle heat (${cycleHeat.toFixed(3)}x) is < 1.0x (stale gap ${staleSpan.toFixed(2)}s too narrow vs surge discount)`,
            );
          }
          // [R35-SYS-1] Discrete shot-window packing check: fast-cadence turrets pack floor(windowSec * fr) + 1 shots into surgeHeatMultiplier,
          // pushing Tier-1 continuous-fire overheat past the <=38s sustain ceiling even at 0 tunings (and worse under pooled cooling_capacity).
          if (isFiniteNum(effect.maxShots) && effect.maxShots >= 1) {
            const pooledCoolMult = 1 + maxCoolTuningBonus;
            const pooledHeatCap = HEAT_MAX + maxCoolHeatCapBonus;
            const slowTurrets: string[] = [];
            for (const t of bundle.turrets) {
              if (
                excludedSet.has(t.id) ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                !isFiniteNum(t.stats.coolPerSec)
              ) {
                continue;
              }
              const shotsPerCycle = Math.max(1, effect.triggerCooldownSec * t.stats.fireRate);
              const surgeShots = Math.min(
                shotsPerCycle,
                effect.maxShots,
                Math.floor(effect.windowSec * t.stats.fireRate) + 1,
              );
              const staleShots = Math.min(
                Math.max(0, shotsPerCycle - surgeShots),
                staleSpan * t.stats.fireRate,
              );
              const normalShots = Math.max(0, shotsPerCycle - surgeShots - staleShots);
              const discreteCycleHeat =
                (surgeShots * effect.surgeHeatMultiplier +
                  normalShots +
                  staleShots * effect.staleTierHeatMultiplier) /
                shotsPerCycle;
              if (discreteCycleHeat < 0.7 - 1e-9) {
                errors.push(
                  `${cardContext}[throttle_gearshift_surge]: turret[${t.id}] discrete-shot cycle heat (${discreteCycleHeat.toFixed(3)}x) < 0.70x extreme cooling runaway`,
                );
                continue;
              }
              const grossT1 = t.stats.fireRate * t.stats.heatPerShot * discreteCycleHeat * minGrossHeatFactor;
              const netBase = grossT1 - t.stats.coolPerSec;
              const netPooled = grossT1 - t.stats.coolPerSec * pooledCoolMult;
              const ohBase = netBase <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / netBase;
              const ohPooled = netPooled <= 1e-6 ? Number.POSITIVE_INFINITY : pooledHeatCap / netPooled;
              if (ohBase > 38 + 1e-9 || ohPooled > 38 + 1e-9) {
                const fmtSec = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
                slowTurrets.push(`${t.id}(base=${fmtSec(ohBase)},pooled=${fmtSec(ohPooled)})`);
              }
            }
            if (slowTurrets.length > 0) {
              warnings.push(
                `${cardContext}[throttle_gearshift_surge]: discrete shot-window packing pushes Tier-1 overheat > 38s on [${slowTurrets.join(', ')}]`,
              );
            }
          }
        }
        // [Commit 7M / R93-2] Monitor #21 ruleChangeSummary omitting #819 BH R2 joint 1.65x cap with #07 cold_bore_burst (src/sim/engine.ts:8143-8257)
        const cardObj21 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
        const rc21 = cardObj21?.ruleHook?.ruleChangeSummary;
        if (typeof rc21 === 'string' && !rc21.includes('冷膛') && !rc21.includes('165%') && !rc21.includes('1.65')) {
          warnings.push(
            `${cardContext}[throttle_gearshift_surge]: ruleChangeSummary omits #07 cold-bore joint 1.65x cap disclosure (src/data/cardsExpansion.ts:986-988; src/sim/engine.ts:8143-8257)`,
          );
        }
        return { hasDownside };
      }

      case 'redline_governor_valve': {
        if (!isFiniteNum(effect.redlineHeatMultiplier) || effect.redlineHeatMultiplier < 0.5 - 1e-9 || effect.redlineHeatMultiplier >= 1) {
          errors.push(`${cardContext}[redline_governor_valve]: redlineHeatMultiplier must be in [0.50, 1)`);
        }
        if (!isFiniteNum(effect.redlinePierceBonus) || !Number.isInteger(effect.redlinePierceBonus) || effect.redlinePierceBonus < 0 || effect.redlinePierceBonus > 4) {
          errors.push(`${cardContext}[redline_governor_valve]: redlinePierceBonus must be an integer in [0, 4]`);
        }
        if (!isFiniteNum(effect.redlineMortarBlastMult) || effect.redlineMortarBlastMult < 1 || effect.redlineMortarBlastMult > 2) {
          errors.push(`${cardContext}[redline_governor_valve]: redlineMortarBlastMult must be in [1, 2.0]`);
        }
        if (!isFiniteNum(effect.redlineArmorShredBonus) || effect.redlineArmorShredBonus < 0 || effect.redlineArmorShredBonus > 0.5) {
          errors.push(`${cardContext}[redline_governor_valve]: redlineArmorShredBonus must be in [0, 0.50]`);
        }
        const validForced = isFiniteNum(effect.forcedOverheatRatio) && effect.forcedOverheatRatio > 0.7 && effect.forcedOverheatRatio <= 0.95 + 1e-9;
        if (!validForced) {
          errors.push(`${cardContext}[redline_governor_valve]: forcedOverheatRatio must be in (0.70, 0.95]`);
        }
        const validSub = isFiniteNum(effect.subRedlineDamageMultiplier) && effect.subRedlineDamageMultiplier > 0 && effect.subRedlineDamageMultiplier <= 0.92 + 1e-9;
        if (!validSub) {
          errors.push(`${cardContext}[redline_governor_valve]: subRedlineDamageMultiplier must be in (0, 0.92]`);
        }
        if (validForced && isFiniteNum(effect.redlineHeatMultiplier)) {
          const bandWidth = (effect.forcedOverheatRatio - 0.7) * HEAT_MAX;
          for (const t of bundle.turrets) {
            if (excludedSet.has(t.id) || !isFiniteNum(t.stats.heatPerShot)) continue;
            const tier2RedlineShot = t.stats.heatPerShot * 1.2 * effect.redlineHeatMultiplier;
            if (tier2RedlineShot >= bandWidth - 1e-9) {
              warnings.push(
                `${cardContext}[redline_governor_valve]: turret[${t.id}] Tier-2 redline shot heat (${tier2RedlineShot.toFixed(2)}) >= redline band width (${bandWidth.toFixed(2)}); consider excluding or widening band`,
              );
            }
          }
          // Cross-card overheat_blast x redline_governor_valve discrete 60Hz cycle AoE DPS warning
          if (effect.forcedOverheatRatio < 1 - 1e-9) {
            const forcedHeatLimit = HEAT_MAX * effect.forcedOverheatRatio;
            for (const baseCard of bundle.cards) {
              if (
                (isNonEmptyString(cardPolicy.exclusiveGroup) &&
                  baseCard.draftPolicy.exclusiveGroup === cardPolicy.exclusiveGroup) ||
                (Array.isArray(cardPolicy.conflictsWithCardIds) &&
                  cardPolicy.conflictsWithCardIds.includes(baseCard.id)) ||
                (Array.isArray(baseCard.draftPolicy.conflictsWithCardIds) &&
                  baseCard.draftPolicy.conflictsWithCardIds.includes(cardId))
              ) {
                continue;
              }
              const baseExcl = new Set(baseCard.draftPolicy.excludedTurrets ?? []);
              for (const baseEff of baseCard.ruleHook.effects) {
                if (
                  baseEff.kind !== 'overheat_blast' ||
                  !isFiniteNum(baseEff.damage) ||
                  !isFiniteNum(baseEff.extraLockSec) ||
                  !isFiniteNum(baseEff.heatPerShotMultiplier)
                ) {
                  continue;
                }
                for (const t of bundle.turrets) {
                  if (
                    excludedSet.has(t.id) ||
                    baseExcl.has(t.id) ||
                    !isFiniteNum(t.stats.fireRate) ||
                    t.stats.fireRate <= 0 ||
                    !isFiniteNum(t.stats.heatPerShot) ||
                    t.stats.heatPerShot <= 0 ||
                    !isFiniteNum(t.stats.coolPerSec) ||
                    !isFiniteNum(t.stats.overheatLockSec)
                  ) {
                    continue;
                  }
                  const dt = 1 / 60;
                  const t3BaseShot = t.stats.heatPerShot * THROTTLE_TIERS[3].heatPerShotMult * baseEff.heatPerShotMultiplier;
                  const t3Interval = 1 / (t.stats.fireRate * THROTTLE_TIERS[3].fireRateMult);
                  const coolPerTick = t.stats.coolPerSec * dt;
                  let simHeat = HEAT_MAX * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
                  let cdSec = 0;
                  let reheatTicks = 0;
                  while (simHeat < forcedHeatLimit - 1e-9 && reheatTicks < 60 * 60) {
                    if (cdSec > 0) cdSec -= dt;
                    let shotsInTick = 0;
                    while (cdSec <= 1e-9 && simHeat < forcedHeatLimit - 1e-9 && shotsInTick < 8) {
                      const inRedline = simHeat >= HEAT_MAX * REDLINE_MIN_RATIO - 1e-9;
                      simHeat += t3BaseShot * (inRedline ? effect.redlineHeatMultiplier : 1);
                      cdSec += t3Interval;
                      shotsInTick += 1;
                    }
                    if (simHeat < forcedHeatLimit - 1e-9) {
                      simHeat = Math.max(0, simHeat - coolPerTick);
                    }
                    reheatTicks += 1;
                  }
                  const discreteCycleSec = (reheatTicks + 1) / 60 + t.stats.overheatLockSec + baseEff.extraLockSec;
                  // [R23-5] Mirror src/sim/engine.ts:5794 — #22 redline governor damps #04 overheat_blast by 0.72x
                  const cycleAoeDps = (baseEff.damage * 0.72) / discreteCycleSec;
                  if (cycleAoeDps > 72 + 1e-9) {
                    warnings.push(
                      `${cardContext}[redline_governor_valve]: co-draft with card[${baseCard.id}][overheat_blast] on turret[${t.id}] pushes discrete 60Hz cycle AoE DPS to ${cycleAoeDps.toFixed(2)} (> 72, forcedOverheatRatio=${effect.forcedOverheatRatio}); consider sharing exclusiveGroup "overheat_stance"`,
                    );
                  }
                }
              }
            }
          }
          // [R26-D3 / R34-SYS-3A] Mirror Commit Q1 src/sim/cardsExpansion.ts:2851-2895: #22 neutralizes tuningCoolRateBonus inside Redline [redlineMinRatio, forcedOverheatRatio),
          // while 5x cooling-fins still expands Redline band by +maxCoolHeatCapBonus; reject both infinite sustain (netHeat <= 0) AND >38s Tier-1 Redline hover!
          const bandHeat22 =
            (HEAT_MAX + maxCoolHeatCapBonus) * Math.max(0.01, effect.forcedOverheatRatio - REDLINE_MIN_RATIO);
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              !isFiniteNum(t.stats.heatPerShot) ||
              !isFiniteNum(t.stats.coolPerSec)
            ) {
              continue;
            }
            const t1RedlineGross =
              t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor * effect.redlineHeatMultiplier;
            const netHeat = t1RedlineGross - t.stats.coolPerSec;
            if (netHeat <= 0) {
              errors.push(
                `${cardContext}[redline_governor_valve]: turret[${t.id}] base Tier-1 Redline net heat (${netHeat.toFixed(2)}/s) <= 0 (infinite Tier-1 Redline sustain without tunings)`,
              );
            } else {
              const hoverSec = bandHeat22 / netHeat;
              if (hoverSec > 38 + 1e-9) {
                errors.push(
                  `${cardContext}[redline_governor_valve]: turret[${t.id}] Tier-1 Redline hover stretches to ${hoverSec.toFixed(1)}s (> 38s, bandHeat=${bandHeat22.toFixed(1)}, netHeat=${netHeat.toFixed(3)}/s)`,
                );
              }
            }
          }
        }
        return { hasDownside: validForced && validSub };
      }

      case 'skewer_rupture_ramp': {
        const hasDownside = isFiniteNum(effect.firstHitDamageMultiplier) && effect.firstHitDamageMultiplier > 0 && effect.firstHitDamageMultiplier <= 0.95 + 1e-9;
        if (!hasDownside) {
          errors.push(`${cardContext}[skewer_rupture_ramp]: firstHitDamageMultiplier must be in (0, 0.95]`);
        }
        if (!isFiniteNum(effect.perPierceDamageBonus) || effect.perPierceDamageBonus <= 0 || effect.perPierceDamageBonus > 0.35 + 1e-9) {
          errors.push(`${cardContext}[skewer_rupture_ramp]: perPierceDamageBonus must be in (0, 0.35]`);
        }
        if (!isFiniteNum(effect.maxRampStacks) || !Number.isInteger(effect.maxRampStacks) || effect.maxRampStacks < 1 || effect.maxRampStacks > 6) {
          errors.push(`${cardContext}[skewer_rupture_ramp]: maxRampStacks must be an integer in [1, 6]`);
        }
        if (!isFiniteNum(effect.totalPierceRampHardCap) || effect.totalPierceRampHardCap <= 1 || effect.totalPierceRampHardCap > 3 + 1e-9) {
          errors.push(`${cardContext}[skewer_rupture_ramp]: totalPierceRampHardCap must be in (1, 3.0]`);
        }
        if (!isFiniteNum(effect.ruptureIncomingBonus) || effect.ruptureIncomingBonus < 0 || effect.ruptureIncomingBonus > 0.35 + 1e-9) {
          errors.push(`${cardContext}[skewer_rupture_ramp]: ruptureIncomingBonus must be in [0, 0.35]`);
        }
        if (!isFiniteNum(effect.ruptureDurationSec) || effect.ruptureDurationSec <= 0 || effect.ruptureDurationSec > 6 + 1e-9) {
          errors.push(`${cardContext}[skewer_rupture_ramp]: ruptureDurationSec must be in (0, 6.0]`);
        }
        const flagged28: string[] = [];
        for (const t of bundle.turrets) {
          if (!excludedSet.has(t.id) && isFiniteNum(t.stats.pierce)) {
            if (t.stats.pierce < 2) {
              warnings.push(`${cardContext}[skewer_rupture_ramp]: eligible turret[${t.id}] has pierce=${t.stats.pierce} < 2`);
            } else if (
              isFiniteNum(effect.firstHitDamageMultiplier) &&
              isFiniteNum(effect.perPierceDamageBonus) &&
              isFiniteNum(effect.maxRampStacks) &&
              isFiniteNum(effect.totalPierceRampHardCap) &&
              isFiniteNum(effect.ruptureIncomingBonus)
            ) {
              // [Commit 6T / R68-2] Steady-state 2-target & 4-target zero-tax DPS domination audit (additive native ramp + hardCap per cardsExpansion.ts:4534-4535)
              const kTargets = Math.min(4, Math.trunc(t.stats.pierce));
              const maxStacks = Math.min(6, Math.max(0, Math.trunc(effect.maxRampStacks)));
              const ramp = isFiniteNum(t.stats.pierceDamageRamp) && t.stats.pierceDamageRamp > 0 ? t.stats.pierceDamageRamp : 0;
              let baseSum = 1;
              let modSum = effect.firstHitDamageMultiplier;
              let ratio2 = 1;
              for (let idx = 1; idx < kTargets; idx++) {
                const baseI = 1 + idx * ramp;
                const combinedRamp = Math.min(
                  effect.totalPierceRampHardCap,
                  1 + idx * ramp + Math.min(idx, maxStacks) * effect.perPierceDamageBonus,
                );
                const modI = combinedRamp * (1 + effect.ruptureIncomingBonus);
                baseSum += baseI;
                modSum += modI;
                if (idx === 1) {
                  ratio2 = modSum / baseSum;
                }
              }
              const ratioK = modSum / baseSum;
              if (ratio2 > 1.12 + 1e-9 || ratioK > 1.3 + 1e-9) {
                flagged28.push(`${t.id}(2t=${ratio2.toFixed(3)}x,${kTargets}t=${ratioK.toFixed(3)}x)`);
              }
            }
          }
        }
        if (flagged28.length > 0) {
          warnings.push(
            `${cardContext}[skewer_rupture_ramp]: zero-tax steady-state multi-target DPS domination on [${flagged28.join(', ')}]`,
          );
        }
        return { hasDownside };
      }

      case 'guardrail_bankshot_ricochet': {
        if (!isFiniteNum(effect.maxWallBounces) || !Number.isInteger(effect.maxWallBounces) || effect.maxWallBounces < 1 || effect.maxWallBounces > 3) {
          errors.push(`${cardContext}[guardrail_bankshot_ricochet]: maxWallBounces must be an integer in [1, 3]`);
        }
        const hasDownside = isFiniteNum(effect.unbankedDamageMultiplier) && effect.unbankedDamageMultiplier > 0 && effect.unbankedDamageMultiplier <= 0.92 + 1e-9;
        if (!hasDownside) {
          errors.push(`${cardContext}[guardrail_bankshot_ricochet]: unbankedDamageMultiplier must be in (0, 0.92]`);
        }
        if (!isFiniteNum(effect.bankedDamageMultiplier) || effect.bankedDamageMultiplier <= 1 || effect.bankedDamageMultiplier > 2.5) {
          errors.push(`${cardContext}[guardrail_bankshot_ricochet]: bankedDamageMultiplier must be in (1, 2.5]`);
        }
        if (!isFiniteNum(effect.bankedPierceBonus) || !Number.isInteger(effect.bankedPierceBonus) || effect.bankedPierceBonus < 0 || effect.bankedPierceBonus > 4) {
          errors.push(`${cardContext}[guardrail_bankshot_ricochet]: bankedPierceBonus must be an integer in [0, 4]`);
        }
        if (!isFiniteNum(effect.bankedArmorShredBonus) || effect.bankedArmorShredBonus < 0 || effect.bankedArmorShredBonus > 0.6) {
          errors.push(`${cardContext}[guardrail_bankshot_ricochet]: bankedArmorShredBonus must be in [0, 0.60]`);
        }
        if (!isFiniteNum(effect.bankedRangeMultiplier) || effect.bankedRangeMultiplier < 1 || effect.bankedRangeMultiplier > 2) {
          errors.push(`${cardContext}[guardrail_bankshot_ricochet]: bankedRangeMultiplier must be in [1, 2.0]`);
        }
        for (const t of bundle.turrets) {
          if (
            (t.delivery === 'delayed_mortar' ||
              t.delivery === 'returning_blade' ||
              t.delivery === 'breach_scatter') &&
            !excludedSet.has(t.id)
          ) {
            errors.push(`${cardContext}[guardrail_bankshot_ricochet]: incompatible delivery turret[${t.id}] (${t.delivery}) must be excluded`);
          }
        }
        // [Commit 6N / R63-6] Monitor extreme break-even bank rate (>75%) or negligible banked payoff (<=1.05x with 0 pierce/shred/range bonus)
        if (
          hasDownside &&
          isFiniteNum(effect.bankedDamageMultiplier) &&
          effect.bankedDamageMultiplier > effect.unbankedDamageMultiplier + 1e-9
        ) {
          const breakEvenBankRate =
            (1 - effect.unbankedDamageMultiplier) /
            (effect.bankedDamageMultiplier - effect.unbankedDamageMultiplier);
          const zeroExtras =
            effect.bankedPierceBonus === 0 &&
            effect.bankedArmorShredBonus <= 1e-9 &&
            effect.bankedRangeMultiplier <= 1 + 1e-9;
          const breakEvenOver75 = breakEvenBankRate > 0.75 + 1e-9;
          if (breakEvenOver75 || (effect.bankedDamageMultiplier <= 1.05 + 1e-9 && zeroExtras)) {
            const rateLabel = breakEvenOver75
              ? `${(breakEvenBankRate * 100).toFixed(1)}% > 75.0%`
              : `${(breakEvenBankRate * 100).toFixed(1)}%`;
            warnings.push(
              `${cardContext}[guardrail_bankshot_ricochet]: break-even bank rate (${rateLabel}) with ${effect.bankedDamageMultiplier.toFixed(2)}x banked payoff${zeroExtras ? ' and 0 pierce/shred/range bonus' : ''} creates near-dead trap`,
            );
          }
        }
        // [Commit 7C / R79-3] Monitor stale pierce-reset copy post-#705 Core Slice AJ (cardsExpansion.ts:4833-4850,5050-5062,6763-6778 preserves #28 ramp via totalPiercedCount while resetting native ramp)
        const bankCardObj = (bundle.expansionCards ?? []).find((c) => c !== null && typeof c === 'object' && c.id === cardId);
        const bankSummary =
          typeof bankCardObj?.ruleHook?.ruleChangeSummary === 'string' ? bankCardObj.ruleHook.ruleChangeSummary : '';
        if (bankSummary.includes('重置贯穿递增计数')) {
          warnings.push(
            `${cardContext}[guardrail_bankshot_ricochet]: stale pierce-reset copy ("重置贯穿递增计数") diverges from post-#705 Core Slice AJ totalPiercedCount preservation for #28 vs native ashlance ramp reset (cardsExpansion.ts:4833-4850,5050-5062,6763-6778)`,
          );
        }
        return { hasDownside };
      }

      case 'overkill_concussion_blast': {
        const hasDownside = isFiniteNum(effect.directDamageMultiplier) && effect.directDamageMultiplier > 0 && effect.directDamageMultiplier <= 0.95 + 1e-9;
        if (!hasDownside) {
          errors.push(`${cardContext}[overkill_concussion_blast]: directDamageMultiplier must be in (0, 0.95]`);
        }
        if (!isFiniteNum(effect.overkillTransferRatio) || effect.overkillTransferRatio <= 0 || effect.overkillTransferRatio > 1.5) {
          errors.push(`${cardContext}[overkill_concussion_blast]: overkillTransferRatio must be in (0, 1.5]`);
        }
        if (!isFiniteNum(effect.radiusRoadUnits) || effect.radiusRoadUnits <= 0 || effect.radiusRoadUnits > 200) {
          errors.push(`${cardContext}[overkill_concussion_blast]: radiusRoadUnits must be in (0, 200]`);
        }
        if (!isFiniteNum(effect.coneHalfAngleDeg) || effect.coneHalfAngleDeg < 10 || effect.coneHalfAngleDeg > 90) {
          errors.push(`${cardContext}[overkill_concussion_blast]: coneHalfAngleDeg must be in [10, 90]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8) {
          errors.push(`${cardContext}[overkill_concussion_blast]: armorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.knockbackRoadUnits) || effect.knockbackRoadUnits < 0 || effect.knockbackRoadUnits > 100) {
          errors.push(`${cardContext}[overkill_concussion_blast]: knockbackRoadUnits must be in [0, 100]`);
        }
        if (!isFiniteNum(effect.maxBlastBaseDamageMult) || effect.maxBlastBaseDamageMult <= 0 || effect.maxBlastBaseDamageMult > 3) {
          errors.push(`${cardContext}[overkill_concussion_blast]: maxBlastBaseDamageMult must be in (0, 3.0]`);
        }
        if (!isFiniteNum(effect.maxTriggersPerTick) || !Number.isInteger(effect.maxTriggersPerTick) || effect.maxTriggersPerTick < 1 || effect.maxTriggersPerTick > 6) {
          errors.push(`${cardContext}[overkill_concussion_blast]: maxTriggersPerTick must be an integer in [1, 6]`);
        }
        for (const t of bundle.turrets) {
          if (t.delivery === 'delayed_mortar' && !excludedSet.has(t.id)) {
            errors.push(`${cardContext}[overkill_concussion_blast]: delayed_mortar turret[${t.id}] must be excluded`);
          }
        }
        // [Commit 7I / R84-5] Monitor #35 "税前溢出伤" copy mismatch: runtime (src/sim/engine.ts:4850,4945-4949; src/sim/cardsExpansion.ts:7275-7317) strips crit only without restoring own directDamageMultiplier tax (-11.1%..-100% deficit)
        const overkillCardObj = (bundle.expansionCards ?? []).find((c) => c !== null && typeof c === 'object' && c.id === cardId);
        const overkillSummary =
          typeof overkillCardObj?.ruleHook?.ruleChangeSummary === 'string' ? overkillCardObj.ruleHook.ruleChangeSummary : '';
        if (hasDownside && effect.directDamageMultiplier < 1 - 1e-9 && overkillSummary.includes('税前')) {
          warnings.push(
            `${cardContext}[overkill_concussion_blast]: ruleChangeSummary claims pre-tax ("税前溢出伤") while runtime computes overkill post-${effect.directDamageMultiplier.toFixed(2)}x tax (-11.1%..-100% deficit; src/data/cardsExpansion.ts:1140, src/sim/cardsExpansion.ts:7275-7317)`,
          );
        }
        return { hasDownside };
      }

      case 'ember_detonator_charges': {
        const hasDirect =
          isFiniteNum(effect.directDamageMultiplier) &&
          effect.directDamageMultiplier > 0 &&
          effect.directDamageMultiplier <= 0.95 + 1e-9;
        const hasHold =
          isFiniteNum(effect.holdFireDetonateSec) &&
          effect.holdFireDetonateSec >= 0.25 - 1e-9 &&
          effect.holdFireDetonateSec <= 3;
        if (!hasDirect) {
          errors.push(`${cardContext}[ember_detonator_charges]: directDamageMultiplier must be in (0, 0.95]`);
        }
        if (!hasHold) {
          errors.push(`${cardContext}[ember_detonator_charges]: holdFireDetonateSec must be in [0.25, 3.0]`);
        }
        if (!isFiniteNum(effect.maxChargesPerTarget) || !Number.isInteger(effect.maxChargesPerTarget) || effect.maxChargesPerTarget < 2 || effect.maxChargesPerTarget > 8) {
          errors.push(`${cardContext}[ember_detonator_charges]: maxChargesPerTarget must be an integer in [2, 8]`);
        }
        if (
          !isFiniteNum(effect.maxGlobalCharges) ||
          !Number.isInteger(effect.maxGlobalCharges) ||
          effect.maxGlobalCharges > 80 ||
          (isFiniteNum(effect.maxChargesPerTarget) && effect.maxGlobalCharges < effect.maxChargesPerTarget)
        ) {
          errors.push(`${cardContext}[ember_detonator_charges]: maxGlobalCharges must be an integer in [maxChargesPerTarget, 80]`);
        }
        if (!isFiniteNum(effect.chargeDurationSec) || effect.chargeDurationSec <= 0 || effect.chargeDurationSec > 20) {
          errors.push(`${cardContext}[ember_detonator_charges]: chargeDurationSec must be in (0, 20]`);
        }
        if (!isFiniteNum(effect.perTargetAttachCooldownSec) || effect.perTargetAttachCooldownSec < 0.1 - 1e-9 || effect.perTargetAttachCooldownSec > 3) {
          errors.push(`${cardContext}[ember_detonator_charges]: perTargetAttachCooldownSec must be in [0.10, 3.0]`);
        }
        if (
          !isFiniteNum(effect.flatBlastDamage) ||
          effect.flatBlastDamage < 0 ||
          effect.flatBlastDamage > 80 + 1e-9 ||
          !isFiniteNum(effect.baseDamageScale) ||
          effect.baseDamageScale <= 0 ||
          effect.baseDamageScale > 1
        ) {
          errors.push(`${cardContext}[ember_detonator_charges]: flatBlastDamage in [0, 80] and baseDamageScale in (0, 1] required`);
        }
        if (!isFiniteNum(effect.autoOverloadDamageMultiplier) || effect.autoOverloadDamageMultiplier <= 0 || effect.autoOverloadDamageMultiplier > 0.8 + 1e-9) {
          errors.push(`${cardContext}[ember_detonator_charges]: autoOverloadDamageMultiplier must be in (0, 0.80]`);
        }
        if (!isFiniteNum(effect.blastRadiusRoadUnits) || effect.blastRadiusRoadUnits <= 0 || effect.blastRadiusRoadUnits > 180) {
          errors.push(`${cardContext}[ember_detonator_charges]: blastRadiusRoadUnits must be in (0, 180]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8) {
          errors.push(`${cardContext}[ember_detonator_charges]: armorShred must be in [0, 0.80]`);
        }
        if (
          !isFiniteNum(effect.burnDurationSec) ||
          effect.burnDurationSec < 0 ||
          effect.burnDurationSec > 6 + 1e-9 ||
          !isFiniteNum(effect.burnDps) ||
          effect.burnDps < 0 ||
          effect.burnDps > 50 + 1e-9
        ) {
          errors.push(`${cardContext}[ember_detonator_charges]: burnDurationSec must be in [0, 6] and burnDps in [0, 50]`);
        }
        // [Commit 6C / R45-1] Per-turret volley direct-damage tax vs full-detonation charge payback guard
        // Mirrors getUninflatedVolleyBaseDamage (src/sim/cardsExpansion.ts:915 -> turret.spec.damage, per-pellet on multi-pellet guns)
        if (
          hasDirect &&
          isFiniteNum(effect.flatBlastDamage) &&
          effect.flatBlastDamage >= 0 &&
          isFiniteNum(effect.baseDamageScale) &&
          effect.baseDamageScale > 0
        ) {
          const emberTrapTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0
            ) {
              continue;
            }
            const volleyTax = t.stats.damage * t.stats.projectileCount * (1 - effect.directDamageMultiplier);
            if (!(volleyTax > 1e-9)) continue;
            const chargeBlast = effect.flatBlastDamage + t.stats.damage * effect.baseDamageScale;
            const payback1 = chargeBlast / volleyTax;
            const payback3 = (3 * chargeBlast) / volleyTax;
            if (payback3 < 0.45 - 1e-9) {
              errors.push(
                `${cardContext}[ember_detonator_charges]: turret[${t.id}] full-detonation 3-target charge payback (${(payback3 * 100).toFixed(1)}%, 1-tgt=${(payback1 * 100).toFixed(1)}%) falls below 45% hard trap floor (add to excludedTurrets)`,
              );
            } else if (payback3 < 1.0 - 1e-9) {
              emberTrapTurrets.push(
                `${t.id}(1-tgt=${(payback1 * 100).toFixed(1)}%, 3-tgt=${(payback3 * 100).toFixed(1)}%)`,
              );
            }
          }
          if (emberTrapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[ember_detonator_charges]: full-detonation 3-target charge payback falls below 100% of volley direct-damage tax on [${emberTrapTurrets.join(', ')}]`,
            );
          }
        }
        // [Commit 7J / #764 Core Slice AW R2] R84-1 (#36 unscaled spec.fireRate attach cooldown) retired:
        // getEffectiveEmberAttachCooldownTicks (src/sim/cardsExpansion.ts:1491-1526) now scales with effective fire rate.
        // [Commit 7K / R87-5A] Monitor undisclosed perTargetAttachCooldownSec hard floor dropping fast-turret hits (src/sim/cardsExpansion.ts:1491-1526)
        if (isFiniteNum(effect.perTargetAttachCooldownSec) && effect.perTargetAttachCooldownSec > 0) {
          const fastDropTurrets = bundle.turrets
            .filter(
              (t) =>
                !excludedSet.has(t.id) &&
                isFiniteNum(t.stats.fireRate) &&
                t.stats.fireRate > 0 &&
                1 / t.stats.fireRate < effect.perTargetAttachCooldownSec - 1e-9,
            )
            .map((t) => `${t.id}(T1=${(1 / t.stats.fireRate).toFixed(3)}s)`);
          if (fastDropTurrets.length > 0) {
            const emberCardObj = (bundle.expansionCards ?? []).find(
              (c) => c !== null && typeof c === 'object' && c.id === cardId,
            );
            const emberSummary =
              typeof emberCardObj?.ruleHook?.ruleChangeSummary === 'string'
                ? emberCardObj.ruleHook.ruleChangeSummary
                : '';
            const cdStr = effect.perTargetAttachCooldownSec.toFixed(2);
            const cdTrim = String(Number(cdStr));
            const disclosesCd =
              (emberSummary.includes(cdStr) || emberSummary.includes(cdTrim)) &&
              (emberSummary.includes('间隔') || emberSummary.includes('冷却'));
            if (!disclosesCd) {
              warnings.push(
                `${cardContext}[ember_detonator_charges]: undisclosed perTargetAttachCooldownSec (${cdStr}s) floor silently drops hits on fast turrets [${fastDropTurrets.join(', ')}] (src/data/cardsExpansion.ts:231,1178-1191; src/sim/cardsExpansion.ts:1491-1526)`,
              );
            }
          }
        }
        return { hasDownside: hasDirect && hasHold };
      }

      case 'arc_conductor_web': {
        const hasDownside = isFiniteNum(effect.directDamageMultiplier) && effect.directDamageMultiplier > 0 && effect.directDamageMultiplier <= 0.95 + 1e-9;
        if (!hasDownside) {
          errors.push(`${cardContext}[arc_conductor_web]: directDamageMultiplier must be in (0, 0.95]`);
        }
        if (!isFiniteNum(effect.anchorDurationSec) || effect.anchorDurationSec <= 0 || effect.anchorDurationSec > 20) {
          errors.push(`${cardContext}[arc_conductor_web]: anchorDurationSec must be in (0, 20]`);
        }
        if (!isFiniteNum(effect.maxGlobalAnchors) || !Number.isInteger(effect.maxGlobalAnchors) || effect.maxGlobalAnchors < 2 || effect.maxGlobalAnchors > 24) {
          errors.push(`${cardContext}[arc_conductor_web]: maxGlobalAnchors must be an integer in [2, 24]`);
        }
        if (!isFiniteNum(effect.chainSearchRadiusRoadUnits) || effect.chainSearchRadiusRoadUnits <= 0 || effect.chainSearchRadiusRoadUnits > 360) {
          errors.push(`${cardContext}[arc_conductor_web]: chainSearchRadiusRoadUnits must be in (0, 360]`);
        }
        if (!isFiniteNum(effect.maxHops) || !Number.isInteger(effect.maxHops) || effect.maxHops < 1 || effect.maxHops > 8) {
          errors.push(`${cardContext}[arc_conductor_web]: maxHops must be an integer in [1, 8]`);
        }
        if (!isFiniteNum(effect.arcDamageRatio) || effect.arcDamageRatio <= 0 || effect.arcDamageRatio > 1.2) {
          errors.push(`${cardContext}[arc_conductor_web]: arcDamageRatio must be in (0, 1.2]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8) {
          errors.push(`${cardContext}[arc_conductor_web]: armorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.dischargeCooldownSec) || effect.dischargeCooldownSec < 0.15 - 1e-9 || effect.dischargeCooldownSec > 3) {
          errors.push(`${cardContext}[arc_conductor_web]: dischargeCooldownSec must be in [0.15, 3.0]`);
        }
        // [Commit 7K / R87-5B] Monitor #42 static "50% 基伤" copy vs live Redline/thermal pre-crit hit-damage scaling (src/sim/cardsExpansion.ts:5270,7172-7190)
        const arcCardObj = (bundle.expansionCards ?? []).find(
          (c) => c !== null && typeof c === 'object' && c.id === cardId,
        );
        const arcSummary =
          typeof arcCardObj?.ruleHook?.ruleChangeSummary === 'string'
            ? arcCardObj.ruleHook.ruleChangeSummary
            : '';
        if (arcSummary.includes('基伤') && !arcSummary.includes('非暴') && !arcSummary.includes('直击')) {
          warnings.push(
            `${cardContext}[arc_conductor_web]: ruleChangeSummary uses static "基伤" copy while 60Hz runtime scales off pre-crit actual hit damage (up to 2.04x Redline/card swing; src/data/cardsExpansion.ts:233,1222; src/sim/cardsExpansion.ts:5270,7172-7190)`,
          );
        }
        return { hasDownside };
      }

      case 'aegis_shield_discharge': {
        if (!isFiniteNum(effect.minMaxBarrier) || effect.minMaxBarrier <= 0 || effect.minMaxBarrier > 120) {
          errors.push(`${cardContext}[aegis_shield_discharge]: minMaxBarrier must be in (0, 120]`);
        }
        if (
          !isFiniteNum(effect.tideStartShield) ||
          effect.tideStartShield < 0 ||
          (isFiniteNum(effect.minMaxBarrier) && effect.tideStartShield > effect.minMaxBarrier * 0.75 + 1e-9)
        ) {
          errors.push(`${cardContext}[aegis_shield_discharge]: tideStartShield must be in [0, 0.75 * minMaxBarrier]`);
        }
        if (!isFiniteNum(effect.hitsPerShieldRefill) || !Number.isInteger(effect.hitsPerShieldRefill) || effect.hitsPerShieldRefill < 1 || effect.hitsPerShieldRefill > 10) {
          errors.push(`${cardContext}[aegis_shield_discharge]: hitsPerShieldRefill must be an integer in [1, 10]`);
        }
        if (!isFiniteNum(effect.shieldRefillAmount) || effect.shieldRefillAmount <= 0 || effect.shieldRefillAmount > 8 + 1e-9 || (isFiniteNum(effect.minMaxBarrier) && effect.shieldRefillAmount > effect.minMaxBarrier)) {
          errors.push(`${cardContext}[aegis_shield_discharge]: shieldRefillAmount must be in (0, min(8, minMaxBarrier)]`);
        }
        if (!isFiniteNum(effect.forgeCooldownSec) || effect.forgeCooldownSec <= 0 || effect.forgeCooldownSec > 3) {
          errors.push(`${cardContext}[aegis_shield_discharge]: forgeCooldownSec must be in (0, 3.0]`);
        }
        const minForgeCap = isFiniteNum(effect.shieldRefillAmount) ? Math.max(0, effect.shieldRefillAmount) : 0;
        if (
          !isFiniteNum(effect.maxShieldForgedPerTide) ||
          effect.maxShieldForgedPerTide <= 0 ||
          effect.maxShieldForgedPerTide < minForgeCap - 1e-9 ||
          effect.maxShieldForgedPerTide > 72 + 1e-9
        ) {
          errors.push(
            `${cardContext}[aegis_shield_discharge]: maxShieldForgedPerTide must be finite and in [max(>0, shieldRefillAmount), 72]`,
          );
        }
        if (!isFiniteNum(effect.shieldCostPerTrigger) || effect.shieldCostPerTrigger < 4 - 1e-9 || (isFiniteNum(effect.minMaxBarrier) && effect.shieldCostPerTrigger > effect.minMaxBarrier)) {
          errors.push(`${cardContext}[aegis_shield_discharge]: shieldCostPerTrigger must be in [4, minMaxBarrier]`);
        }
        if (
          isFiniteNum(effect.shieldRefillAmount) &&
          isFiniteNum(effect.shieldCostPerTrigger) &&
          effect.shieldRefillAmount > effect.shieldCostPerTrigger + 1e-9
        ) {
          errors.push(`${cardContext}[aegis_shield_discharge]: shieldRefillAmount (${effect.shieldRefillAmount}) must be <= shieldCostPerTrigger (${effect.shieldCostPerTrigger})`);
        }
        if (!isFiniteNum(effect.minDischargeIntervalSec) || effect.minDischargeIntervalSec <= 0 || effect.minDischargeIntervalSec > 3) {
          errors.push(`${cardContext}[aegis_shield_discharge]: minDischargeIntervalSec must be in (0, 3.0]`);
        }
        if (!isFiniteNum(effect.empoweredWindowSec) || effect.empoweredWindowSec <= 0 || effect.empoweredWindowSec > 3) {
          errors.push(`${cardContext}[aegis_shield_discharge]: empoweredWindowSec must be in (0, 3.0]`);
        }
        if (!isFiniteNum(effect.empoweredMaxShots) || !Number.isInteger(effect.empoweredMaxShots) || effect.empoweredMaxShots < 1 || effect.empoweredMaxShots > 8) {
          errors.push(`${cardContext}[aegis_shield_discharge]: empoweredMaxShots must be an integer in [1, 8]`);
        }
        if (!isFiniteNum(effect.empoweredDamageMultiplier) || effect.empoweredDamageMultiplier <= 1 || effect.empoweredDamageMultiplier > 1.5 + 1e-9) {
          errors.push(`${cardContext}[aegis_shield_discharge]: empoweredDamageMultiplier must be in (1, 1.50]`);
        }
        if (!isFiniteNum(effect.empoweredArmorShredBonus) || effect.empoweredArmorShredBonus < 0 || effect.empoweredArmorShredBonus > 0.6) {
          errors.push(`${cardContext}[aegis_shield_discharge]: empoweredArmorShredBonus must be in [0, 0.60]`);
        }
        if (!isFiniteNum(effect.empoweredKnockbackBonusRoadUnits) || effect.empoweredKnockbackBonusRoadUnits < 0 || effect.empoweredKnockbackBonusRoadUnits > 80) {
          errors.push(`${cardContext}[aegis_shield_discharge]: empoweredKnockbackBonusRoadUnits must be in [0, 80]`);
        }
        const hasUnemp =
          isFiniteNum(effect.unempoweredDirectDamageMultiplier) &&
          effect.unempoweredDirectDamageMultiplier > 0 &&
          effect.unempoweredDirectDamageMultiplier <= 0.98 + 1e-9;
        const hasVuln =
          isFiniteNum(effect.unshieldedIncomingDamageMultiplier) &&
          effect.unshieldedIncomingDamageMultiplier >= 1.15 - 1e-9 &&
          effect.unshieldedIncomingDamageMultiplier <= 2;
        if (!hasUnemp) {
          errors.push(`${cardContext}[aegis_shield_discharge]: unempoweredDirectDamageMultiplier must be in (0, 0.98]`);
        }
        if (!hasVuln) {
          errors.push(`${cardContext}[aegis_shield_discharge]: unshieldedIncomingDamageMultiplier must be in [1.15, 2.0]`);
        }
        if (hasVuln && isFiniteNum(effect.tideStartShield)) {
          const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
          if (eligibleTurrets.length > 0) {
            const minHp = Math.min(...eligibleTurrets.map((t) => t.hull.maxHp));
            if (isFiniteNum(minHp) && effect.tideStartShield + minHp / effect.unshieldedIncomingDamageMultiplier > minHp) {
              warnings.push(
                `${cardContext}[aegis_shield_discharge]: passive tideStartShield (${effect.tideStartShield}) yields net-positive single-tide EHP on minHp=${minHp} turret without forging`,
              );
            }
          }
        }
        // [Commit 6V / R71-3] Discrete 60Hz Tier-3 empowered volley disparity monitor across eligible turrets
        if (
          isFiniteNum(effect.empoweredWindowSec) &&
          effect.empoweredWindowSec > 0 &&
          isFiniteNum(effect.empoweredMaxShots) &&
          effect.empoweredMaxShots >= 3
        ) {
          const aegisEligible = bundle.turrets.filter((t) => !excludedSet.has(t.id));
          const windowTicks = Math.max(1, Math.round(effect.empoweredWindowSec * 60));
          const pinnedOne: string[] = [];
          let maxVolleys = 0;
          let maxTurret = '';
          for (const t of aegisEligible) {
            if (!isFiniteNum(t.stats.fireRate) || t.stats.fireRate <= 0) continue;
            const t3ShotTicks = Math.max(1, Math.ceil(60 / (t.stats.fireRate * THROTTLE_TIERS[3].fireRateMult)));
            const volleys = Math.min(effect.empoweredMaxShots, 1 + Math.floor((windowTicks - 1) / t3ShotTicks));
            if (volleys > maxVolleys) {
              maxVolleys = volleys;
              maxTurret = t.id;
            }
            if (volleys <= 1) {
              pinnedOne.push(`${t.id}(1/${effect.empoweredMaxShots})`);
            }
          }
          if (pinnedOne.length >= 2 && maxVolleys >= 3) {
            warnings.push(
              `${cardContext}[aegis_shield_discharge]: 60Hz Tier-3 empowered volley disparity (${maxTurret}=${maxVolleys} vs 1-shot cap on ${pinnedOne.length}/${aegisEligible.length} turrets: [${pinnedOne.join(', ')}])`,
            );
          }
        }
        // [Commit 6W / R73B-2] Detect copy claiming solo cap 24 while live runtime clamps in-combat forging to minMaxBarrier=36 then truncates to 24 on tide clear
        if (isFiniteNum(effect.minMaxBarrier) && effect.minMaxBarrier > 24 + 1e-9) {
          const cardObj49 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
          const rc49 = cardObj49?.ruleHook?.ruleChangeSummary;
          if (typeof rc49 === 'string' && /单持?限\s*24/.test(rc49) && !rc49.includes('战内')) {
            warnings.push(
              `${cardContext}[aegis_shield_discharge]: in-combat solo cap mismatch (copy claims solo cap 24 while live cardsExpansion.ts:6487-6500 clamps forging to minMaxBarrier=${effect.minMaxBarrier} then truncates to 24 on tide clear)`,
            );
          }
          // [Commit 7L / R90-5] Monitor undisclosed #800 Core Slice BC joint 1.65x/+40% cap with #07 cold_bore_burst (src/sim/engine.ts:8119-8286)
          if (
            typeof rc49 === 'string' &&
            isFiniteNum(effect.empoweredDamageMultiplier) &&
            effect.empoweredDamageMultiplier > 1.15 + 1e-9 &&
            !/(?:165%|1\.65)/.test(rc49)
          ) {
            warnings.push(
              `${cardContext}[aegis_shield_discharge]: ruleChangeSummary omits #07 cold-bore joint 1.65x/+40% empower cap (src/data/cardsExpansion.ts:1259-1260; src/sim/engine.ts:8119-8286)`,
            );
          }
        }
        return { hasDownside: hasUnemp && hasVuln };
      }

      case 'shoulder_autocannon_pair': {
        if (!isFiniteNum(effect.turretFireRate) || effect.turretFireRate <= 0 || effect.turretFireRate > 10) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: turretFireRate must be in (0, 10]`);
        }
        if (!isFiniteNum(effect.turretDamage) || effect.turretDamage <= 0 || effect.turretDamage > 60) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: turretDamage must be in (0, 60]`);
        }
        if (
          isFiniteNum(effect.turretFireRate) &&
          isFiniteNum(effect.turretDamage) &&
          effect.turretFireRate * effect.turretDamage > 80 + 1e-9
        ) {
          errors.push(
            `${cardContext}[shoulder_autocannon_pair]: autonomous turret DPS (${(effect.turretFireRate * effect.turretDamage).toFixed(1)}) must be <= 80`,
          );
        }
        if (!isFiniteNum(effect.turretArmorShred) || effect.turretArmorShred < 0 || effect.turretArmorShred > 0.8) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: turretArmorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.turretRangeRoadUnits) || effect.turretRangeRoadUnits <= 0 || effect.turretRangeRoadUnits >= ROAD_LENGTH) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: turretRangeRoadUnits must be in (0, ${ROAD_LENGTH})`);
        }
        if (!isFiniteNum(effect.maxAmmoCharges) || !Number.isInteger(effect.maxAmmoCharges) || effect.maxAmmoCharges < 1 || effect.maxAmmoCharges > 30) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: maxAmmoCharges must be an integer in [1, 30]`);
        }
        if (!isFiniteNum(effect.tideStartAmmoCharges) || !Number.isInteger(effect.tideStartAmmoCharges) || effect.tideStartAmmoCharges < 0 || (isFiniteNum(effect.maxAmmoCharges) && effect.tideStartAmmoCharges > effect.maxAmmoCharges)) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: tideStartAmmoCharges must be an integer in [0, maxAmmoCharges]`);
        }
        if (!isFiniteNum(effect.heatPerCharge) || effect.heatPerCharge < 4 - 1e-9 || effect.heatPerCharge > HEAT_MAX) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: heatPerCharge must be in [4, ${HEAT_MAX}]`);
        }
        if (!isFiniteNum(effect.minBaseHeatFloorRatio) || effect.minBaseHeatFloorRatio <= 0 || effect.minBaseHeatFloorRatio > 1.5) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: minBaseHeatFloorRatio must be in (0, 1.5]`);
        }
        if (!isFiniteNum(effect.mainTurretFireRateMultiplier) || effect.mainTurretFireRateMultiplier <= 0.5 || effect.mainTurretFireRateMultiplier > 1) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: mainTurretFireRateMultiplier must be in (0.5, 1]`);
        }
        if (!isFiniteNum(effect.mainTurretHeatMultiplier) || effect.mainTurretHeatMultiplier < 1 || effect.mainTurretHeatMultiplier > 1.8) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: mainTurretHeatMultiplier must be in [1, 1.8]`);
        }
        const hasDownside =
          (isFiniteNum(effect.mainTurretFireRateMultiplier) && effect.mainTurretFireRateMultiplier <= 0.95 + 1e-9) ||
          (isFiniteNum(effect.mainTurretHeatMultiplier) && effect.mainTurretHeatMultiplier >= 1.05 - 1e-9);
        if (!hasDownside) {
          errors.push(`${cardContext}[shoulder_autocannon_pair]: requires mainTurretFireRateMultiplier <= 0.95 or mainTurretHeatMultiplier >= 1.05`);
        }
        // [Commit 6C / R46-4] Per-turret single-target damage-per-heat payback guard against mainTurretHeatMultiplier tax
        if (
          isFiniteNum(effect.turretDamage) &&
          effect.turretDamage > 0 &&
          isFiniteNum(effect.heatPerCharge) &&
          effect.heatPerCharge > 0 &&
          isFiniteNum(effect.mainTurretHeatMultiplier) &&
          effect.mainTurretHeatMultiplier > 1 + 1e-9
        ) {
          const shoulderTrapTurrets: string[] = [];
          let maxShieldDr55 = 0;
          for (const a of bundle.ashlings) {
            if (
              a !== null &&
              a !== undefined &&
              isFiniteNum(a.shield) &&
              a.shield > 0 &&
              isFiniteNum(a.shieldDamageReduction) &&
              a.shieldDamageReduction < 1 &&
              a.shieldDamageReduction > maxShieldDr55
            ) {
              maxShieldDr55 = a.shieldDamageReduction;
            }
          }
          const shoulderShred55 = isFiniteNum(effect.turretArmorShred)
            ? Math.min(1, Math.max(0, effect.turretArmorShred))
            : 0;
          const shoulderArmMult55 = maxShieldDr55 > 0 ? 1 - maxShieldDr55 * (1 - shoulderShred55) : 1;
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.critChance) ||
              !isFiniteNum(t.stats.critMultiplier)
            ) {
              continue;
            }
            const critMultEff =
              1 + Math.min(1, Math.max(0, t.stats.critChance)) * Math.max(0, t.stats.critMultiplier - 1);
            const mainDmgPerHeat = (t.stats.damage * t.stats.projectileCount * critMultEff) / t.stats.heatPerShot;
            const lostMainDmgPerCharge =
              mainDmgPerHeat * effect.heatPerCharge * (1 - 1 / effect.mainTurretHeatMultiplier);
            if (!(lostMainDmgPerCharge > 1e-9)) continue;
            const payback = effect.turretDamage / lostMainDmgPerCharge;
            // [Commit 6V / R72-4] Shielded + native burn + delayed_mortar 2-target splash payback check (catches cinderlob alongside mawbore)
            const nativeBurnPerShot =
              isFiniteNum(t.stats.burnDps) &&
              t.stats.burnDps > 0 &&
              isFiniteNum(t.stats.burnDurationSec) &&
              t.stats.burnDurationSec > 0
                ? t.stats.burnDps * t.stats.burnDurationSec
                : 0;
            const splashTargets =
              t.delivery === 'delayed_mortar' && isFiniteNum(t.stats.blastRadius) && t.stats.blastRadius > 0 ? 2 : 1;
            const mainShred55 = isFiniteNum(t.stats.armorShred) ? Math.min(1, Math.max(0, t.stats.armorShred)) : 0;
            const mainArmMult55 = maxShieldDr55 > 0 ? 1 - maxShieldDr55 * (1 - mainShred55) : 1;
            const shieldedMainPerHeat =
              ((t.stats.damage * t.stats.projectileCount * critMultEff + nativeBurnPerShot) *
                splashTargets *
                mainArmMult55) /
              t.stats.heatPerShot;
            const lostShieldedPerCharge =
              shieldedMainPerHeat * effect.heatPerCharge * (1 - 1 / effect.mainTurretHeatMultiplier);
            const shieldedPayback =
              lostShieldedPerCharge > 1e-9 ? (effect.turretDamage * shoulderArmMult55) / lostShieldedPerCharge : payback;
            if (payback < 0.4 - 1e-9) {
              errors.push(
                `${cardContext}[shoulder_autocannon_pair]: turret[${t.id}] single-target damage-per-heat payback (${(payback * 100).toFixed(1)}%) falls below 40% hard trap floor (add to excludedTurrets)`,
              );
            } else if (payback < 1.0 - 1e-9 || shieldedPayback < 1.0 - 1e-9) {
              shoulderTrapTurrets.push(
                payback < 1.0 - 1e-9
                  ? `${t.id}(${(payback * 100).toFixed(1)}%)`
                  : `${t.id}(sh=${(shieldedPayback * 100).toFixed(1)}%)`,
              );
            }
          }
          if (shoulderTrapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[shoulder_autocannon_pair]: single-target damage-per-heat payback vs mainTurretHeatMultiplier falls below 100% on [${shoulderTrapTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside };
      }

      case 'arc_pylon_beacon_deploy': {
        if (!isFiniteNum(effect.heatSpentThreshold) || effect.heatSpentThreshold < 40 - 1e-9 || effect.heatSpentThreshold > 500) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: heatSpentThreshold must be in [40, 500]`);
        }
        if (!isFiniteNum(effect.minBaseHeatFloorRatio) || effect.minBaseHeatFloorRatio <= 0 || effect.minBaseHeatFloorRatio > 1.5) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: minBaseHeatFloorRatio must be in (0, 1.5]`);
        }
        if (!isFiniteNum(effect.pylonLifetimeSec) || effect.pylonLifetimeSec <= 0 || effect.pylonLifetimeSec > 30) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: pylonLifetimeSec must be in (0, 30]`);
        }
        if (!isFiniteNum(effect.maxActivePylons) || !Number.isInteger(effect.maxActivePylons) || effect.maxActivePylons < 1 || effect.maxActivePylons > 4) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: maxActivePylons must be an integer in [1, 4]`);
        }
        if (!isFiniteNum(effect.pulseIntervalSec) || effect.pulseIntervalSec < 0.5 - 1e-9 || effect.pulseIntervalSec > 10) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: pulseIntervalSec must be in [0.50, 10]`);
        }
        if (!isFiniteNum(effect.pulseRadiusRoadUnits) || effect.pulseRadiusRoadUnits <= 0 || effect.pulseRadiusRoadUnits > 300) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: pulseRadiusRoadUnits must be in (0, 300]`);
        }
        if (!isFiniteNum(effect.pulseMaxTargets) || !Number.isInteger(effect.pulseMaxTargets) || effect.pulseMaxTargets < 1 || effect.pulseMaxTargets > 4) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: pulseMaxTargets must be an integer in [1, 4]`);
        }
        if (!isFiniteNum(effect.pulseDamage) || effect.pulseDamage <= 0 || effect.pulseDamage > 100) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: pulseDamage must be in (0, 100]`);
        }
        if (
          isFiniteNum(effect.pulseDamage) &&
          isFiniteNum(effect.pulseIntervalSec) &&
          effect.pulseIntervalSec > 0 &&
          isFiniteNum(effect.maxActivePylons) &&
          (effect.pulseDamage / effect.pulseIntervalSec) * effect.maxActivePylons > 90 + 1e-9
        ) {
          errors.push(
            `${cardContext}[arc_pylon_beacon_deploy]: autonomous pylon pulse DPS (${((effect.pulseDamage / effect.pulseIntervalSec) * effect.maxActivePylons).toFixed(1)}) must be <= 90`,
          );
        }
        if (!isFiniteNum(effect.pulseArmorShred) || effect.pulseArmorShred < 0 || effect.pulseArmorShred > 0.8) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: pulseArmorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.relayRadiusRoadUnits) || effect.relayRadiusRoadUnits <= 0 || effect.relayRadiusRoadUnits > 360) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: relayRadiusRoadUnits must be in (0, 360]`);
        }
        if (!isFiniteNum(effect.relayMaxTargets) || !Number.isInteger(effect.relayMaxTargets) || effect.relayMaxTargets < 1 || effect.relayMaxTargets > 6) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: relayMaxTargets must be an integer in [1, 6]`);
        }
        if (!isFiniteNum(effect.relayDamageRatio) || effect.relayDamageRatio <= 0 || effect.relayDamageRatio > 1.2) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: relayDamageRatio must be in (0, 1.2]`);
        }
        if (!isFiniteNum(effect.relayArmorShred) || effect.relayArmorShred < 0 || effect.relayArmorShred > 0.8) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: relayArmorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.relayCooldownSec) || effect.relayCooldownSec < 0.15 - 1e-9 || effect.relayCooldownSec > 3) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: relayCooldownSec must be in [0.15, 3.0]`);
        }
        const hasDownside =
          isFiniteNum(effect.mainTurretDirectDamageMultiplier) &&
          effect.mainTurretDirectDamageMultiplier > 0 &&
          effect.mainTurretDirectDamageMultiplier <= 0.96 + 1e-9;
        if (!hasDownside) {
          errors.push(`${cardContext}[arc_pylon_beacon_deploy]: mainTurretDirectDamageMultiplier must be in (0, 0.96]`);
        }
        // [Commit 6E / R49-SYS-3 + Commit 6G / R52-2 & R54-3 -> Commit 6X / #658 Slice AC Sync]
        // Live src/sim/cardsExpansion.ts:1211-1213,:8184 applies distance-tapered native scatter compensation
        // (closeMult = min(2.875, 1 + (pellets-1)*0.46875)) on breach_scatter optimal-range single-pellet relays.
        if (
          hasDownside &&
          isFiniteNum(effect.relayDamageRatio) &&
          effect.relayDamageRatio > 0 &&
          isFiniteNum(effect.relayCooldownSec) &&
          effect.relayCooldownSec > 0
        ) {
          const relayWarnTurrets: string[] = [];
          const relayErrTurrets: string[] = [];
          const relayTrapTurrets: string[] = [];
          const cdTicks = Math.max(1, Math.round(effect.relayCooldownSec * 60));
          for (const t of bundle.turrets) {
            if (excludedSet.has(t.id) || !isFiniteNum(t.stats.fireRate) || t.stats.fireRate <= 0) continue;
            const pelletsPerVolley =
              isFiniteNum(t.stats.projectileCount) && t.stats.projectileCount > 1
                ? Math.round(t.stats.projectileCount)
                : 1;
            const nativeScatterCloseMult =
              t.delivery === 'breach_scatter' && pelletsPerVolley > 1
                ? Math.min(2.875, 1 + (pelletsPerVolley - 1) * 0.46875)
                : 1;
            const shotTicks = Math.max(1, Math.ceil(60 / t.stats.fireRate));
            const relayProcRate = 1 / Math.max(1, Math.ceil(cdTicks / shotTicks));
            const effMult =
              effect.mainTurretDirectDamageMultiplier +
              ((effect.relayDamageRatio * nativeScatterCloseMult) / pelletsPerVolley) * relayProcRate;
            if (effMult > 1.65 + 1e-9) {
              relayErrTurrets.push(`${t.id}(${effMult.toFixed(2)}x)`);
            } else if (effMult > 1.25 + 1e-9) {
              relayWarnTurrets.push(`${t.id}(${effMult.toFixed(2)}x)`);
            } else if (pelletsPerVolley > 1 && effMult < 1.0 - 1e-9) {
              relayTrapTurrets.push(`${t.id}(${effMult.toFixed(2)}x)`);
            }
          }
          if (relayErrTurrets.length > 0) {
            errors.push(
              `${cardContext}[arc_pylon_beacon_deploy]: 1-target effective relay DPS exceeds 1.65x hard ceiling on [${relayErrTurrets.join(', ')}]`,
            );
          } else if (relayWarnTurrets.length > 0) {
            warnings.push(
              `${cardContext}[arc_pylon_beacon_deploy]: 1-target effective relay DPS exceeds 1.25x on [${relayWarnTurrets.join(', ')}]`,
            );
          }
          if (relayTrapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[arc_pylon_beacon_deploy]: multi-pellet 1-target relay DPS drops below 1.00x (single-pellet CD trap) on [${relayTrapTurrets.join(', ')}]`,
            );
          }
          // [Commit 7K / R87-5B] Monitor #56 static "35% 基伤" copy vs live Redline/thermal pre-crit projectile scaling (src/sim/cardsExpansion.ts:8329,8631-8670)
          const pylonCardObj = (bundle.expansionCards ?? []).find(
            (c) => c !== null && typeof c === 'object' && c.id === cardId,
          );
          const pylonSummary =
            typeof pylonCardObj?.ruleHook?.ruleChangeSummary === 'string'
              ? pylonCardObj.ruleHook.ruleChangeSummary
              : '';
          if (pylonSummary.includes('基伤') && !pylonSummary.includes('非暴') && !pylonSummary.includes('直击')) {
            warnings.push(
              `${cardContext}[arc_pylon_beacon_deploy]: ruleChangeSummary uses static "基伤" copy while 60Hz runtime scales off pre-crit projectile damage (up to 2.04x Redline/card swing; src/data/cardsExpansion.ts:239,1346; src/sim/cardsExpansion.ts:8329,8631-8670)`,
            );
          }
          // [Commit 7E / R81-4] Aim-point pylon spawn (cardsExpansion.ts:4248-4274,8140-8317) gives 1-target net-gain (>1.00x) across ALL eligible turrets + 3-target cluster domination (>1.35x)
          if (
            isFiniteNum(effect.pulseDamage) &&
            effect.pulseDamage > 0 &&
            isFiniteNum(effect.pulseIntervalSec) &&
            effect.pulseIntervalSec > 0 &&
            isFiniteNum(effect.relayMaxTargets) &&
            effect.relayMaxTargets >= 1 &&
            isFiniteNum(effect.pulseMaxTargets) &&
            effect.pulseMaxTargets >= 1
          ) {
            const elig56 = bundle.turrets.filter(
              (t) =>
                !excludedSet.has(t.id) &&
                isFiniteNum(t.stats.fireRate) &&
                t.stats.fireRate > 0 &&
                isFiniteNum(t.stats.damage) &&
                t.stats.damage > 0,
            );
            const pulseDps1 = effect.pulseDamage / effect.pulseIntervalSec;
            const relayTargets3 = Math.min(3, Math.trunc(effect.relayMaxTargets));
            const pulseTargets3 = Math.min(3, Math.trunc(effect.pulseMaxTargets));
            let oneTargetGainCount = 0;
            const clusterDomTurrets: string[] = [];
            for (const t of elig56) {
              const pelletsPerVolley =
                isFiniteNum(t.stats.projectileCount) && t.stats.projectileCount > 1
                  ? Math.round(t.stats.projectileCount)
                  : 1;
              const nativeScatterCloseMult =
                t.delivery === 'breach_scatter' && pelletsPerVolley > 1
                  ? Math.min(2.875, 1 + (pelletsPerVolley - 1) * 0.46875)
                  : 1;
              const shotTicks = Math.max(1, Math.ceil(60 / t.stats.fireRate));
              const relayProcRate = 1 / Math.max(1, Math.ceil(cdTicks / shotTicks));
              const baseDps = t.stats.damage * pelletsPerVolley * t.stats.fireRate;
              const oneTargetMult =
                effect.mainTurretDirectDamageMultiplier +
                ((effect.relayDamageRatio * nativeScatterCloseMult) / pelletsPerVolley) * relayProcRate +
                pulseDps1 / baseDps;
              if (oneTargetMult > 1.0 + 1e-9) {
                oneTargetGainCount += 1;
              }
              const threeTargetMult =
                effect.mainTurretDirectDamageMultiplier +
                ((effect.relayDamageRatio * nativeScatterCloseMult * relayTargets3) / pelletsPerVolley) * relayProcRate +
                (pulseDps1 * pulseTargets3) / baseDps;
              if (threeTargetMult > 1.35 + 1e-9) {
                clusterDomTurrets.push(`${t.id}(3t=${threeTargetMult.toFixed(2)}x)`);
              }
            }
            if (elig56.length > 0 && oneTargetGainCount === elig56.length && clusterDomTurrets.length > 0) {
              warnings.push(
                `${cardContext}[arc_pylon_beacon_deploy]: aim-point pylon relay + pulse beats 1.00x on 1 target across all ${oneTargetGainCount}/${elig56.length} turrets & exceeds 1.35x on 3-target clusters [${clusterDomTurrets.join(', ')}] (cardsExpansion.ts:4248-4274,8140-8317)`,
              );
            }
          }
        }
        return { hasDownside };
      }

      case 'quench_discharge_cone': {
        const validMinHeat =
          isFiniteNum(effect.minHeatRatio) && effect.minHeatRatio >= 0.35 - 1e-9 && effect.minHeatRatio < 1;
        if (!validMinHeat) {
          errors.push(`${cardContext}[quench_discharge_cone]: minHeatRatio must be in [0.35, 1)`);
        }
        const validCd =
          isFiniteNum(effect.cooldownSec) && effect.cooldownSec >= 2 - 1e-9 && effect.cooldownSec <= 20;
        if (!validCd) {
          errors.push(`${cardContext}[quench_discharge_cone]: cooldownSec must be in [2.0, 20]`);
        }
        const validMaxVent =
          isFiniteNum(effect.maxVentHeat) && effect.maxVentHeat > 0 && effect.maxVentHeat <= HEAT_MAX;
        if (!validMaxVent) {
          errors.push(`${cardContext}[quench_discharge_cone]: maxVentHeat must be in (0, ${HEAT_MAX}]`);
        }
        const validMinVent =
          isFiniteNum(effect.minVentHeat) &&
          effect.minVentHeat >= 0 &&
          effect.minVentHeat <= (validMaxVent ? effect.maxVentHeat + 1e-9 : HEAT_MAX);
        if (!validMinVent) {
          errors.push(
            `${cardContext}[quench_discharge_cone]: minVentHeat must be finite and in [0, ${validMaxVent ? effect.maxVentHeat : HEAT_MAX}]`,
          );
        }
        if (validCd && validMaxVent && effect.maxVentHeat / effect.cooldownSec > 10 + 1e-9) {
          errors.push(
            `${cardContext}[quench_discharge_cone]: maxVentHeat / cooldownSec (${(effect.maxVentHeat / effect.cooldownSec).toFixed(2)}/s) must be <= 10.0/s`,
          );
        }
        if (
          !isFiniteNum(effect.rangeRoadUnits) ||
          effect.rangeRoadUnits <= 0 ||
          effect.rangeRoadUnits > 450 + 1e-9 ||
          effect.rangeRoadUnits >= ROAD_LENGTH
        ) {
          errors.push(`${cardContext}[quench_discharge_cone]: rangeRoadUnits must be in (0, min(450, ${ROAD_LENGTH}))`);
        }
        if (!isFiniteNum(effect.coneHalfAngleDeg) || effect.coneHalfAngleDeg < 5 || effect.coneHalfAngleDeg > 45 + 1e-9) {
          errors.push(`${cardContext}[quench_discharge_cone]: coneHalfAngleDeg must be in [5, 45]`);
        }
        if (!isFiniteNum(effect.baseDamage) || effect.baseDamage < 0 || effect.baseDamage > 200) {
          errors.push(`${cardContext}[quench_discharge_cone]: baseDamage must be in [0, 200]`);
        }
        if (
          !isFiniteNum(effect.damagePerVentedHeat) ||
          effect.damagePerVentedHeat < 0 ||
          effect.damagePerVentedHeat > 10
        ) {
          errors.push(`${cardContext}[quench_discharge_cone]: damagePerVentedHeat must be in [0, 10]`);
        }
        if (isFiniteNum(effect.baseDamage) && isFiniteNum(effect.damagePerVentedHeat) && validMaxVent) {
          // [Commit 6V / R72-5] Post-#619 Core Slice Z (cardsExpansion.ts:3348-3350): scale quench payload by pooled 1 + maxBarrelDamageBonus
          const riflingMult23 = 1 + maxBarrelDamageBonus;
          const rawMaxPayload = effect.baseDamage + effect.maxVentHeat * effect.damagePerVentedHeat;
          const maxPayload = rawMaxPayload * riflingMult23;
          if (rawMaxPayload <= 0 || maxPayload > 250 + 1e-9) {
            errors.push(
              `${cardContext}[quench_discharge_cone]: max payload (${maxPayload.toFixed(1)}, raw=${rawMaxPayload.toFixed(1)} x ${riflingMult23.toFixed(2)}x rifling) must be in (0, 250]`,
            );
          }
          if (validCd && maxPayload / effect.cooldownSec > 40 + 1e-9) {
            errors.push(
              `${cardContext}[quench_discharge_cone]: max AoE DPS (${(maxPayload / effect.cooldownSec).toFixed(1)}, raw=${(rawMaxPayload / effect.cooldownSec).toFixed(1)} x ${riflingMult23.toFixed(2)}x rifling) must be <= 40`,
            );
          }
        }
        // [Commit 6V / R72-5] Verify draft ruleChangeSummary & hover detailSummary disclose post-#619 tuningDamageBonus scaling ("吃整备"/"随整备")
        {
          const cardObj23 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
          const rc23 = cardObj23?.ruleHook?.ruleChangeSummary;
          const ds23 = bundle.cardVisualMeta?.[cardId]?.detailSummary;
          const hasScaleWord = (s: string): boolean => s.includes('吃整备') || s.includes('随整备');
          const missingRc = typeof rc23 === 'string' && !hasScaleWord(rc23);
          const missingDs = typeof ds23 === 'string' && !hasScaleWord(ds23);
          if (missingRc || missingDs) {
            const where = [missingRc ? 'ruleChangeSummary' : '', missingDs ? 'detailSummary' : ''].filter(Boolean).join('+');
            warnings.push(
              `${cardContext}[quench_discharge_cone]: missing tuning-scaling disclosure ("吃整备"/"随整备") in ${where} despite post-#619 Core Slice Z tuningDamageBonus (cardsExpansion.ts:3348-3350)`,
            );
          }
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8 + 1e-9) {
          errors.push(`${cardContext}[quench_discharge_cone]: armorShred must be in [0, 0.80]`);
        }
        if (
          !isFiniteNum(effect.slowSpeedMultiplier) ||
          effect.slowSpeedMultiplier < 0.15 - 1e-9 ||
          effect.slowSpeedMultiplier >= 1
        ) {
          errors.push(`${cardContext}[quench_discharge_cone]: slowSpeedMultiplier must be in [0.15, 1)`);
        }
        if (!isFiniteNum(effect.slowDurationSec) || effect.slowDurationSec <= 0 || effect.slowDurationSec > 10) {
          errors.push(`${cardContext}[quench_discharge_cone]: slowDurationSec must be in (0, 10]`);
        }
        const validCoolTierFr =
          isFiniteNum(effect.coolTierFireRateMultiplier) &&
          effect.coolTierFireRateMultiplier > 0.1 &&
          effect.coolTierFireRateMultiplier <= 0.6 + 1e-9;
        if (!validCoolTierFr) {
          errors.push(
            `${cardContext}[quench_discharge_cone]: coolTierFireRateMultiplier must be in (0.10, 0.60] (strictly below 0.65 Tier-0 baseline)`,
          );
        }
        const maxRec = validCd ? Math.min(5, effect.cooldownSec) : 5;
        const validRec =
          isFiniteNum(effect.recoveryDurationSec) &&
          effect.recoveryDurationSec >= 0.25 - 1e-9 &&
          effect.recoveryDurationSec < maxRec - 1e-9;
        if (!validRec) {
          errors.push(
            `${cardContext}[quench_discharge_cone]: recoveryDurationSec must be in [0.25, min(5, cooldownSec))`,
          );
        }
        if (
          validMinVent &&
          validMaxVent &&
          isFiniteNum(effect.damagePerVentedHeat) &&
          effect.damagePerVentedHeat > 0 &&
          effect.minVentHeat >= effect.maxVentHeat - 1e-9
        ) {
          warnings.push(
            `${cardContext}[quench_discharge_cone]: minVentHeat (${effect.minVentHeat}) >= maxVentHeat (${effect.maxVentHeat}) constant-folds vented damage`,
          );
        }
        if (validCd && isFiniteNum(effect.slowDurationSec) && effect.slowDurationSec >= effect.cooldownSec - 1e-9) {
          warnings.push(
            `${cardContext}[quench_discharge_cone]: slowDurationSec (${effect.slowDurationSec}s) >= cooldownSec (${effect.cooldownSec}s) allows permanent chill`,
          );
        }
        if (validMaxVent && validRec && validCoolTierFr) {
          const recLossSec = effect.recoveryDurationSec * (1 - effect.coolTierFireRateMultiplier);
          const paybackTurrets: string[] = [];
          let maxPaybackRatio = 0;
          let worstTurretId = '';
          let worstPaybackSec = 0;
          for (const t of bundle.turrets) {
            if (excludedSet.has(t.id) || !isFiniteNum(t.stats.coolPerSec) || t.stats.coolPerSec <= 0) continue;
            const ventPaybackSec = effect.maxVentHeat / t.stats.coolPerSec;
            if (ventPaybackSec > recLossSec + 1e-9) {
              const ratio = recLossSec > 1e-9 ? ventPaybackSec / recLossSec : Number.POSITIVE_INFINITY;
              paybackTurrets.push(`${t.id}(${ventPaybackSec.toFixed(2)}s=${ratio.toFixed(2)}x)`);
              if (ratio > maxPaybackRatio) {
                maxPaybackRatio = ratio;
                worstTurretId = t.id;
                worstPaybackSec = ventPaybackSec;
              }
            }
          }
          if (paybackTurrets.length > 0) {
            if (maxPaybackRatio > 4.0 + 1e-9) {
              errors.push(
                `${cardContext}[quench_discharge_cone]: turret[${worstTurretId}] vent cooling payback (${worstPaybackSec.toFixed(2)}s / ${recLossSec.toFixed(2)}s = ${maxPaybackRatio.toFixed(2)}x) exceeds 4.0x hard cap`,
              );
            } else {
              warnings.push(
                `${cardContext}[quench_discharge_cone]: vent cooling payback exceeds recovery firing loss (${recLossSec.toFixed(2)}s) on ${paybackTurrets.length} turrets [${paybackTurrets.join(', ')}]`,
              );
            }
          }
          // [Commit 5U / R37-SYS-1B] Solo Tier-1 continuous-fire sustain guard under periodic #23 venting
          if (validCd) {
            const ventRatePerSec = effect.maxVentHeat / effect.cooldownSec;
            if (ventRatePerSec > 10 + 1e-9) {
              errors.push(
                `${cardContext}[quench_discharge_cone]: vent rate (${ventRatePerSec.toFixed(2)}/s) exceeds 10.0/s hard ceiling`,
              );
            }
            const cycleFireSec =
              Math.max(0, effect.cooldownSec - effect.recoveryDurationSec) +
              effect.recoveryDurationSec * effect.coolTierFireRateMultiplier;
            const sustainTurrets: string[] = [];
            for (const t of bundle.turrets) {
              if (
                excludedSet.has(t.id) ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                !isFiniteNum(t.stats.coolPerSec)
              ) {
                continue;
              }
              const cycleGross = (cycleFireSec / effect.cooldownSec) * t.stats.fireRate * t.stats.heatPerShot;
              const netPerSec = cycleGross - t.stats.coolPerSec - ventRatePerSec;
              const ohSec = netPerSec <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / netPerSec;
              if (ohSec > 38 + 1e-9) {
                sustainTurrets.push(`${t.id}(${Number.isFinite(ohSec) ? `${ohSec.toFixed(1)}s` : 'Inf'})`);
              }
            }
            if (sustainTurrets.length > 0) {
              warnings.push(
                `${cardContext}[quench_discharge_cone]: Tier-1 continuous-fire sustain exceeds 38s (0-tuning) on [${sustainTurrets.join(', ')}]`,
              );
            }
          }
        }
        // [Commit 7M / R93-1] Monitor #23 ruleChangeSummary omitting #819 BH R2 #22 lock-cool suppression (src/sim/cardsExpansion.ts:3618)
        const cardObj23 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
        const rc23 = cardObj23?.ruleHook?.ruleChangeSummary;
        if (typeof rc23 === 'string' && !rc23.includes('锁冷')) {
          warnings.push(
            `${cardContext}[quench_discharge_cone]: ruleChangeSummary omits #22 redline lock-cool suppression (src/data/cardsExpansion.ts:1394-1396; src/sim/cardsExpansion.ts:3587-3625)`,
          );
        }
        return { hasDownside: validCoolTierFr && validRec };
      }

      case 'casing_bypass_core': {
        const validBypass =
          isFiniteNum(effect.shieldBypassRatio) &&
          effect.shieldBypassRatio > 0 &&
          effect.shieldBypassRatio <= 0.85 + 1e-9;
        if (!validBypass) {
          errors.push(`${cardContext}[casing_bypass_core]: shieldBypassRatio must be in (0, 0.85]`);
        }
        if (
          !isFiniteNum(effect.heavyArmorShredBonus) ||
          effect.heavyArmorShredBonus < 0 ||
          effect.heavyArmorShredBonus > 0.6 + 1e-9
        ) {
          errors.push(`${cardContext}[casing_bypass_core]: heavyArmorShredBonus must be in [0, 0.60]`);
        }
        const hasDownside =
          isFiniteNum(effect.unshieldedDamageMultiplier) &&
          effect.unshieldedDamageMultiplier > 0 &&
          effect.unshieldedDamageMultiplier <= 0.96 + 1e-9;
        if (!hasDownside) {
          errors.push(
            `${cardContext}[casing_bypass_core]: unshieldedDamageMultiplier must be in (0, 0.96] to enforce non-epsilon trade-off`,
          );
        }
        if (typeof effect.suppressShieldBreakTriggers !== 'boolean') {
          errors.push(`${cardContext}[casing_bypass_core]: suppressShieldBreakTriggers must be boolean`);
        } else if (!effect.suppressShieldBreakTriggers) {
          warnings.push(`${cardContext}[casing_bypass_core]: suppressShieldBreakTriggers is false (allows shield-break synergy double-dip)`);
        }
        // [Commit 6G / R53-5] Validate Q10P optional heatPerShotMultiplier in [1.0, 1.35] so stat-stick heat discounts (<1) or NaN cannot slip through
        const rawBypassHeatMult = (effect as unknown as Record<string, unknown>).heatPerShotMultiplier;
        if (rawBypassHeatMult !== undefined) {
          if (
            !isFiniteNum(rawBypassHeatMult) ||
            rawBypassHeatMult < 1 - 1e-9 ||
            rawBypassHeatMult > 1.35 + 1e-9
          ) {
            errors.push(
              `${cardContext}[casing_bypass_core]: heatPerShotMultiplier must be finite in [1.0, 1.35] when specified`,
            );
          }
        }
        // Early-draft trap warning: check if card can appear before earliest shielded enemy tide
        const allAshlingMap = new Map<string, { readonly shield: number }>();
        for (const a of bundle.ashlings) allAshlingMap.set(a.id, a);
        for (const a of bundle.expansionAshlings ?? []) allAshlingMap.set(a.id, a);
        let earliestShieldedTide = Number.POSITIVE_INFINITY;
        for (const tide of bundle.tides) {
          for (const g of tide.groups) {
            const def = allAshlingMap.get(g.ashlingId);
            if (def !== undefined && isFiniteNum(def.shield) && def.shield > 0 && tide.tideNumber < earliestShieldedTide) {
              earliestShieldedTide = tide.tideNumber;
            }
          }
        }
        for (const tb of bundle.tidebringers ?? []) {
          if (tb.phases.some((p) => isFiniteNum(p.shieldGrantRatio) && p.shieldGrantRatio > 0) && tb.tideNumber < earliestShieldedTide) {
            earliestShieldedTide = tb.tideNumber;
          }
        }
        for (const rule of Object.values(bundle.expansionTideReplacements ?? {})) {
          if (rule === undefined) continue;
          for (const g of rule.addGroups) {
            const def = allAshlingMap.get(g.ashlingId);
            if (def !== undefined && isFiniteNum(def.shield) && def.shield > 0 && rule.tideNumber < earliestShieldedTide) {
              earliestShieldedTide = rule.tideNumber;
            }
          }
        }
        if (Number.isFinite(earliestShieldedTide) && isFiniteNum(cardPolicy.minTide)) {
          const earliestUpcomingDraftTide = RULE_CARD_DRAFT_TIDES.map((dt) => dt + 1).find(
            (upcoming) => upcoming >= cardPolicy.minTide,
          );
          if (earliestUpcomingDraftTide !== undefined && earliestUpcomingDraftTide < earliestShieldedTide) {
            warnings.push(
              `${cardContext}[casing_bypass_core]: draftable for upcoming Tide ${earliestUpcomingDraftTide} before earliest shielded enemy Tide ${earliestShieldedTide}`,
            );
          }
        }
        // Tower-shield TTK collapse warning across base + expansion + resolved eliteVariants shielded ashlings [R26-D5 / R31A-1]
        // Mirrors post-Q7 src/sim/engine.ts:3654-3663, 3701-3731: tower-shield (shieldBlocksPierce===true) halves bypassRatio & applies (1 - effDr), plus heavyArmorShredBonus
        const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        if (validBypass && eligibleTurrets.length > 0) {
          const minShred = Math.min(...eligibleTurrets.map((t) => (isFiniteNum(t.stats.armorShred) ? t.stats.armorShred : 0)));
          const heavyBonus = isFiniteNum(effect.heavyArmorShredBonus) ? effect.heavyArmorShredBonus : 0;
          const baseAndExpAshlings: readonly (AshlingDef & { readonly shieldBlocksPierce?: boolean })[] = [
            ...bundle.ashlings,
            ...(bundle.expansionAshlings ?? []),
          ];
          const baseAshlingById = new Map(baseAndExpAshlings.map((a) => [a.id, a]));
          const affixById = new Map((bundle.eliteAffixes ?? []).map((a) => [a.id, a]));
          const resolvedElites: {
            readonly id: string;
            readonly hp: number;
            readonly shield: number;
            readonly shieldDamageReduction: number;
            readonly shieldBlocksPierce?: boolean;
          }[] = [];
          for (const variant of bundle.eliteVariants ?? []) {
            if (variant === undefined || variant === null) continue;
            const baseUnit = baseAshlingById.get(variant.baseAshlingId);
            const affix = affixById.get(variant.affixId);
            if (baseUnit === undefined || affix === undefined) continue;
            const hp = Math.round(baseUnit.hp * affix.hpMultiplier);
            const shield =
              baseUnit.shield > 0
                ? Math.round(baseUnit.shield * (affix.shieldMultiplier ?? 1))
                : isFiniteNum(affix.grantShieldHpRatio) && affix.grantShieldHpRatio > 0
                  ? Math.max(
                      isFiniteNum(affix.grantShieldMin) ? affix.grantShieldMin : 0,
                      Math.round(hp * affix.grantShieldHpRatio),
                    )
                  : 0;
            const shieldDamageReduction =
              shield > 0
                ? Math.max(
                    isFiniteNum(baseUnit.shieldDamageReduction) ? baseUnit.shieldDamageReduction : 0,
                    isFiniteNum(affix.shieldDamageReductionFloor) ? affix.shieldDamageReductionFloor : 0,
                  )
                : 0;
            resolvedElites.push({
              id: variant.id,
              hp,
              shield,
              shieldDamageReduction,
              shieldBlocksPierce: baseUnit.shieldBlocksPierce,
            });
          }
          const shieldedUnits: ReadonlyArray<{
            readonly id: string;
            readonly hp: number;
            readonly shield: number;
            readonly shieldDamageReduction: number;
            readonly shieldBlocksPierce?: boolean;
          }> = [...baseAndExpAshlings, ...resolvedElites];
          for (const unit of shieldedUnits) {
            if (!isFiniteNum(unit.shield) || unit.shield <= 0 || !isFiniteNum(unit.hp) || unit.hp <= 0) continue;
            const dr = isFiniteNum(unit.shieldDamageReduction) ? unit.shieldDamageReduction : 0;
            const baseDr = Math.min(0.95, Math.max(0, dr * (1 - minShred)));
            const baseEhp = unit.shield / Math.max(0.05, 1 - baseDr) + unit.hp;
            const effShred = Math.min(1, Math.max(0, minShred + heavyBonus));
            const effDr = Math.min(0.95, Math.max(0, dr * (1 - effShred)));
            const isTower = unit.shieldBlocksPierce === true;
            const bypassRatio = isTower ? effect.shieldBypassRatio * 0.5 : effect.shieldBypassRatio;
            const hpPerRaw = isTower ? bypassRatio * Math.max(0.05, 1 - effDr) : bypassRatio;
            const shieldPerRaw = (1 - bypassRatio) * Math.max(0.05, 1 - effDr);
            const rawViaBypass = hpPerRaw > 0 ? unit.hp / hpPerRaw : Number.POSITIVE_INFINITY;
            const rawBreak = shieldPerRaw > 0 ? unit.shield / shieldPerRaw : Number.POSITIVE_INFINITY;
            const cardEhp =
              rawViaBypass <= rawBreak
                ? rawViaBypass
                : rawBreak + Math.max(0, unit.hp - rawBreak * hpPerRaw);
            if (cardEhp > 0 && baseEhp / cardEhp > 2.5 + 1e-9) {
              warnings.push(
                `${cardContext}[casing_bypass_core]: ${(baseEhp / cardEhp).toFixed(2)}x TTK collapse vs shielded unit "${unit.id}" (shieldBypassRatio=${effect.shieldBypassRatio})`,
              );
            }
          }
          // [Commit 7C / R79-5] Discrete integer STK zero-shot-saved trap monitor vs native slag-carapace (engine.ts:4516-4547)
          const carapaceUnit = bundle.ashlings.find((a) => a !== null && a !== undefined && a.id === 'slag-carapace');
          if (
            carapaceUnit !== undefined &&
            isFiniteNum(carapaceUnit.hp) &&
            carapaceUnit.hp > 0 &&
            isFiniteNum(carapaceUnit.shield) &&
            carapaceUnit.shield > 0 &&
            isFiniteNum(carapaceUnit.shieldDamageReduction)
          ) {
            const cDr = carapaceUnit.shieldDamageReduction;
            const simDiscreteShots = (rawShot: number, baseShred: number, withCard: boolean): number => {
              let remHp = carapaceUnit.hp;
              let remSh = carapaceUnit.shield;
              const s = Math.min(1, Math.max(0, baseShred + (withCard ? heavyBonus : 0)));
              const effDr = Math.min(0.95, Math.max(0, cDr * (1 - s)));
              const bp = withCard ? effect.shieldBypassRatio : 0;
              let shots = 0;
              while (remHp > 1e-6 && shots < 200) {
                shots += 1;
                if (remSh > 1e-6) {
                  const hpPart = rawShot * bp;
                  const shPart = rawShot * (1 - bp) * Math.max(0.05, 1 - effDr);
                  if (shPart >= remSh - 1e-9) {
                    const remainFrac = shPart > 1e-9 ? Math.max(0, 1 - remSh / shPart) : 0;
                    remSh = 0;
                    remHp -= hpPart + rawShot * (1 - bp) * remainFrac;
                  } else {
                    remSh -= shPart;
                    remHp -= hpPart;
                  }
                } else {
                  remHp -= rawShot;
                }
              }
              return shots;
            };
            const zeroSavedTurrets: string[] = [];
            for (const t of eligibleTurrets) {
              if (
                !isFiniteNum(t.stats.damage) ||
                t.stats.damage <= 0 ||
                !isFiniteNum(t.stats.projectileCount) ||
                t.stats.projectileCount <= 0
              ) {
                continue;
              }
              const rawVolley = t.stats.damage * t.stats.projectileCount;
              const baseS = isFiniteNum(t.stats.armorShred) ? t.stats.armorShred : 0;
              const baseShots = simDiscreteShots(rawVolley, baseS, false);
              const cardShots = simDiscreteShots(rawVolley, baseS, true);
              if (cardShots >= baseShots) {
                zeroSavedTurrets.push(`${t.id}(${baseShots}->${cardShots})`);
              }
            }
            if (zeroSavedTurrets.length >= 2) {
              warnings.push(
                `${cardContext}[casing_bypass_core]: discrete STK saves 0 shots on shielded heavy-shell target (${zeroSavedTurrets.length}/${eligibleTurrets.length} turrets: [${zeroSavedTurrets.join(', ')}]) while taxing heat/unshielded damage (engine.ts:4516-4547)`,
              );
            }
          }
        }
        return { hasDownside };
      }

      case 'scorch_fuel_air_blast': {
        const validArm =
          isFiniteNum(effect.armingGraceSec) &&
          effect.armingGraceSec >= 0.1 - 1e-9 &&
          effect.armingGraceSec <= 3 + 1e-9;
        if (!validArm) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: armingGraceSec must be in [0.10, 3.0]`);
        }
        if (
          !isFiniteNum(effect.blastRadiusMultiplier) ||
          effect.blastRadiusMultiplier <= 1 ||
          effect.blastRadiusMultiplier > 2.5 + 1e-9
        ) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: blastRadiusMultiplier must be in (1, 2.5]`);
        }
        if (
          !isFiniteNum(effect.maxBlastRadiusPx) ||
          effect.maxBlastRadiusPx <= 0 ||
          effect.maxBlastRadiusPx > 260
        ) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: maxBlastRadiusPx must be in (0, 260]`);
        }
        if (
          !isFiniteNum(effect.remainingBurnDamageRatio) ||
          effect.remainingBurnDamageRatio <= 0 ||
          effect.remainingBurnDamageRatio > 3 + 1e-9
        ) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: remainingBurnDamageRatio must be in (0, 3.0]`);
        }
        const validFlat =
          isFiniteNum(effect.flatBonusDamage) &&
          effect.flatBonusDamage >= 0 &&
          effect.flatBonusDamage <= 80 + 1e-9;
        if (!validFlat) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: flatBonusDamage must be in [0, 80]`);
        }
        if (
          !isFiniteNum(effect.minDamageCap) ||
          effect.minDamageCap <= 0 ||
          effect.minDamageCap > 250 ||
          (validFlat && effect.minDamageCap < effect.flatBonusDamage)
        ) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: minDamageCap must be in [max(>0, flatBonusDamage), 250]`);
        }
        if (
          !isFiniteNum(effect.maxBaseDamageCapMult) ||
          effect.maxBaseDamageCapMult <= 0 ||
          effect.maxBaseDamageCapMult > 4 + 1e-9
        ) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: maxBaseDamageCapMult must be in (0, 4.0]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8 + 1e-9) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: armorShred must be in [0, 0.80]`);
        }
        if (
          !isFiniteNum(effect.maxDetonationsPerTick) ||
          !Number.isInteger(effect.maxDetonationsPerTick) ||
          effect.maxDetonationsPerTick < 1 ||
          effect.maxDetonationsPerTick > 6
        ) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: maxDetonationsPerTick must be an integer in [1, 6]`);
        }
        const validHeatMult =
          isFiniteNum(effect.heatPerShotMultiplier) &&
          effect.heatPerShotMultiplier >= 1.05 - 1e-9 &&
          effect.heatPerShotMultiplier <= 1.8 + 1e-9;
        if (!validHeatMult) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: heatPerShotMultiplier must be in [1.05, 1.8]`);
        }
        const validMortarMult =
          isFiniteNum(effect.mortarBlastRadiusMultiplier) &&
          effect.mortarBlastRadiusMultiplier > 0.4 &&
          effect.mortarBlastRadiusMultiplier <= 0.95 + 1e-9;
        if (!validMortarMult) {
          errors.push(`${cardContext}[scorch_fuel_air_blast]: mortarBlastRadiusMultiplier must be in (0.4, 0.95]`);
        }
        const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        if (
          cardPolicy.requiresBurnSource !== true &&
          eligibleTurrets.some((t) => !isFiniteNum(t.stats.burnDurationSec) || t.stats.burnDurationSec <= 0)
        ) {
          errors.push(
            `${cardContext}[scorch_fuel_air_blast]: must set draftPolicy.requiresBurnSource=true when non-burn turrets are eligible`,
          );
        }
        let maxNativeBurnTotal = 0;
        for (const t of eligibleTurrets) {
          if (isFiniteNum(t.stats.burnDurationSec) && t.stats.burnDurationSec > 0) {
            if (validArm && effect.armingGraceSec >= t.stats.burnDurationSec - 1e-9) {
              errors.push(
                `${cardContext}[scorch_fuel_air_blast]: armingGraceSec (${effect.armingGraceSec}s) >= turret[${t.id}] burnDurationSec (${t.stats.burnDurationSec}s)`,
              );
            }
            if (isFiniteNum(t.stats.burnDps) && t.stats.burnDps > 0) {
              maxNativeBurnTotal = Math.max(maxNativeBurnTotal, t.stats.burnDps * t.stats.burnDurationSec);
            }
          }
          if (
            t.delivery === 'delayed_mortar' &&
            validMortarMult &&
            isFiniteNum(effect.blastRadiusMultiplier) &&
            effect.mortarBlastRadiusMultiplier * effect.blastRadiusMultiplier > 1.15 + 1e-9
          ) {
            warnings.push(
              `${cardContext}[scorch_fuel_air_blast]: mortar[${t.id}] chained blast ratio (${(effect.mortarBlastRadiusMultiplier * effect.blastRadiusMultiplier).toFixed(3)}x) exceeds 1.15x baseline radius`,
            );
          }
        }
        for (const other of bundle.expansionCards ?? []) {
          if (other === undefined || other.id === cardId) continue;
          if (
            cardPolicy.exclusiveGroup !== undefined &&
            other.draftPolicy.exclusiveGroup === cardPolicy.exclusiveGroup
          ) {
            continue;
          }
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const sharesTurret = eligibleTurrets.some((t) => !otherExcl.has(t.id));
          if (!sharesTurret) continue;
          for (const oe of other.ruleHook.effects) {
            if (oe === null || typeof oe !== 'object') continue;
            const oeRec = oe as unknown as Readonly<Record<string, unknown>>;
            const oeKind = oeRec['kind'];
            const oeBurnDur = oeRec['burnDurationSec'];
            const oeBurnDps = oeRec['burnDps'];
            if (
              typeof oeKind === 'string' &&
              BURN_SOURCE_EFFECT_KINDS.has(oeKind) &&
              isFiniteNum(oeBurnDps) &&
              oeBurnDps > 0 &&
              isFiniteNum(oeBurnDur) &&
              oeBurnDur > 0
            ) {
              if (validArm && effect.armingGraceSec >= oeBurnDur - 1e-9) {
                errors.push(
                  `${cardContext}[scorch_fuel_air_blast]: armingGraceSec (${effect.armingGraceSec}s) >= card[${other.id}] burnDurationSec (${oeBurnDur}s)`,
                );
              }
            }
          }
        }
        if (
          validFlat &&
          maxNativeBurnTotal > 0 &&
          isFiniteNum(effect.remainingBurnDamageRatio) &&
          effect.flatBonusDamage > maxNativeBurnTotal * effect.remainingBurnDamageRatio + 1e-9
        ) {
          warnings.push(
            `${cardContext}[scorch_fuel_air_blast]: flatBonusDamage (${effect.flatBonusDamage}) exceeds max native burn scaling (${(maxNativeBurnTotal * effect.remainingBurnDamageRatio).toFixed(1)})`,
          );
        }
        return { hasDownside: validHeatMult && validMortarMult };
      }

      case 'pain_shackle_link': {
        if (!isFiniteNum(effect.linkTimeoutSec) || effect.linkTimeoutSec <= 0 || effect.linkTimeoutSec > 10) {
          errors.push(`${cardContext}[pain_shackle_link]: linkTimeoutSec must be in (0, 10]`);
        }
        const validLinkDist =
          isFiniteNum(effect.linkMaxDistRoadUnits) &&
          effect.linkMaxDistRoadUnits > 0 &&
          effect.linkMaxDistRoadUnits <= 400;
        if (!validLinkDist) {
          errors.push(`${cardContext}[pain_shackle_link]: linkMaxDistRoadUnits must be in (0, 400]`);
        }
        if (!isFiniteNum(effect.linkDurationSec) || effect.linkDurationSec <= 0 || effect.linkDurationSec > 15) {
          errors.push(`${cardContext}[pain_shackle_link]: linkDurationSec must be in (0, 15]`);
        }
        if (
          !isFiniteNum(effect.maxActiveLinks) ||
          !Number.isInteger(effect.maxActiveLinks) ||
          effect.maxActiveLinks < 1 ||
          effect.maxActiveLinks > 6
        ) {
          errors.push(`${cardContext}[pain_shackle_link]: maxActiveLinks must be an integer in [1, 6]`);
        }
        if (
          !isFiniteNum(effect.breakDistRoadUnits) ||
          effect.breakDistRoadUnits > 500 ||
          (validLinkDist && effect.breakDistRoadUnits < effect.linkMaxDistRoadUnits)
        ) {
          errors.push(`${cardContext}[pain_shackle_link]: breakDistRoadUnits must be in [linkMaxDistRoadUnits, 500]`);
        }
        const validTransfer =
          isFiniteNum(effect.transferRatio) && effect.transferRatio > 0 && effect.transferRatio <= 1 + 1e-9;
        if (!validTransfer) {
          errors.push(`${cardContext}[pain_shackle_link]: transferRatio must be in (0, 1.0]`);
        }
        const maxBossTransfer = validTransfer ? Math.min(0.75, effect.transferRatio) : 0.75;
        if (
          !isFiniteNum(effect.bossTransferRatio) ||
          effect.bossTransferRatio <= 0 ||
          effect.bossTransferRatio > maxBossTransfer + 1e-9
        ) {
          errors.push(`${cardContext}[pain_shackle_link]: bossTransferRatio must be in (0, min(0.75, transferRatio)]`);
        }
        if (
          !isFiniteNum(effect.maxBaseDamageCapMult) ||
          effect.maxBaseDamageCapMult <= 0 ||
          effect.maxBaseDamageCapMult > 4 + 1e-9
        ) {
          errors.push(`${cardContext}[pain_shackle_link]: maxBaseDamageCapMult must be in (0, 4.0]`);
        }
        const hasDownside =
          isFiniteNum(effect.activeHeatMultiplier) &&
          effect.activeHeatMultiplier >= 1.05 - 1e-9 &&
          effect.activeHeatMultiplier <= 1.8 + 1e-9;
        if (!hasDownside) {
          errors.push(`${cardContext}[pain_shackle_link]: activeHeatMultiplier must be in [1.05, 1.8]`);
        }
        if (
          effect.directDamageMultiplier !== undefined &&
          (!isFiniteNum(effect.directDamageMultiplier) ||
            effect.directDamageMultiplier <= 0 ||
            effect.directDamageMultiplier > 1 + 1e-9)
        ) {
          errors.push(`${cardContext}[pain_shackle_link]: optional directDamageMultiplier must be in (0, 1.0]`);
        }
        if (
          effect.armorShred !== undefined &&
          (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.75 + 1e-9)
        ) {
          errors.push(`${cardContext}[pain_shackle_link]: optional armorShred must be in [0, 0.75]`);
        }
        for (const t of bundle.turrets) {
          if (t.delivery === 'delayed_mortar' && !excludedSet.has(t.id)) {
            errors.push(`${cardContext}[pain_shackle_link]: delayed_mortar turret[${t.id}] must be excluded`);
          }
        }
        // Early-tide 1-shot dead-link warning
        let maxEarlyNonArmoredHp = 0;
        const ashById = new Map(bundle.ashlings.map((a) => [a.id, a]));
        for (const tide of bundle.tides) {
          if (tide.tideNumber > 4) continue;
          for (const g of tide.groups) {
            const a = ashById.get(g.ashlingId);
            if (a !== undefined && a.shield <= 0 && isFiniteNum(a.hp) && isFiniteNum(tide.hpScale)) {
              maxEarlyNonArmoredHp = Math.max(maxEarlyNonArmoredHp, a.hp * tide.hpScale);
            }
          }
        }
        if (maxEarlyNonArmoredHp > 0) {
          for (const t of bundle.turrets) {
            if (!excludedSet.has(t.id) && isFiniteNum(t.stats.damage) && t.stats.damage > maxEarlyNonArmoredHp + 1e-9) {
              warnings.push(
                `${cardContext}[pain_shackle_link]: eligible turret[${t.id}] base damage (${t.stats.damage}) one-shots all T1-T4 non-armored targets (max ${maxEarlyNonArmoredHp.toFixed(1)} HP)`,
              );
            }
          }
        }
        if (validTransfer && hasDownside && (1 + effect.transferRatio) / effect.activeHeatMultiplier > 1.25 + 1e-9) {
          warnings.push(
            `${cardContext}[pain_shackle_link]: single-link heat efficiency (1+transferRatio)/activeHeatMultiplier (${((1 + effect.transferRatio) / effect.activeHeatMultiplier).toFixed(3)}x) exceeds 1.25x`,
          );
        }
        // [Commit 6V / R71-5] Standalone linked DPH (directMult + transferRatio) / activeHeatMultiplier (>1.15x normal or >1.12x Boss)
        if (validTransfer && isFiniteNum(effect.bossTransferRatio) && hasDownside) {
          const directMult43 =
            effect.directDamageMultiplier !== undefined && isFiniteNum(effect.directDamageMultiplier)
              ? effect.directDamageMultiplier
              : 1;
          const linkedDph = (directMult43 + effect.transferRatio) / effect.activeHeatMultiplier;
          const bossLinkedDph = (directMult43 + effect.bossTransferRatio) / effect.activeHeatMultiplier;
          if (linkedDph > 1.15 + 1e-9 || bossLinkedDph > 1.12 + 1e-9) {
            warnings.push(
              `${cardContext}[pain_shackle_link]: standalone linked DPH (${linkedDph.toFixed(3)}x vs 1.15x cap, Boss ${bossLinkedDph.toFixed(3)}x vs 1.12x cap)`,
            );
          }
        }
        return { hasDownside };
      }

      case 'kinetic_bulwark_slam': {
        const validMaxBar =
          isFiniteNum(effect.minMaxBarrier) && effect.minMaxBarrier > 0 && effect.minMaxBarrier <= 120;
        if (!validMaxBar) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: minMaxBarrier must be in (0, 120]`);
        }
        if (
          !isFiniteNum(effect.tideStartShield) ||
          effect.tideStartShield < 0 ||
          effect.tideStartShield > 30 + 1e-9 ||
          (validMaxBar && effect.tideStartShield > effect.minMaxBarrier * 0.75 + 1e-9)
        ) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: tideStartShield must be in [0, min(30, 0.75 * minMaxBarrier)]`);
        }
        const validThresh =
          isFiniteNum(effect.absorbTriggerThreshold) &&
          effect.absorbTriggerThreshold >= 10 - 1e-9 &&
          (!validMaxBar || effect.absorbTriggerThreshold <= effect.minMaxBarrier + 1e-9);
        if (!validThresh) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: absorbTriggerThreshold must be in [10, minMaxBarrier]`);
        }
        if (
          !isFiniteNum(effect.minShatterAbsorb) ||
          effect.minShatterAbsorb < 5 - 1e-9 ||
          (validThresh && effect.minShatterAbsorb >= effect.absorbTriggerThreshold - 1e-9)
        ) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: minShatterAbsorb must be in [5, absorbTriggerThreshold)`);
        }
        const validSlamCd =
          isFiniteNum(effect.cooldownSec) && effect.cooldownSec >= 1.5 - 1e-9 && effect.cooldownSec <= 15;
        if (!validSlamCd) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: cooldownSec must be in [1.5, 15]`);
        }
        const validCap =
          isFiniteNum(effect.maxCycleAbsorbCap) &&
          effect.maxCycleAbsorbCap <= 120 &&
          (validThresh ? effect.maxCycleAbsorbCap >= effect.absorbTriggerThreshold - 1e-9 : effect.maxCycleAbsorbCap > 0);
        if (!validCap) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: maxCycleAbsorbCap must be in [absorbTriggerThreshold, 120]`);
        }
        if (
          !isFiniteNum(effect.slamRadiusRoadUnits) ||
          effect.slamRadiusRoadUnits <= 0 ||
          effect.slamRadiusRoadUnits > 380 + 1e-9 ||
          effect.slamRadiusRoadUnits >= ROAD_LENGTH
        ) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: slamRadiusRoadUnits must be in (0, min(380, ${ROAD_LENGTH}))`);
        }
        if (!isFiniteNum(effect.baseDamage) || effect.baseDamage < 0 || effect.baseDamage > 200) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: baseDamage must be in [0, 200]`);
        }
        if (!isFiniteNum(effect.damagePerAbsorbed) || effect.damagePerAbsorbed < 0 || effect.damagePerAbsorbed > 5) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: damagePerAbsorbed must be in [0, 5]`);
        }
        if (isFiniteNum(effect.baseDamage) && isFiniteNum(effect.damagePerAbsorbed) && validCap) {
          const maxSlamDmg = effect.baseDamage + effect.maxCycleAbsorbCap * effect.damagePerAbsorbed;
          if (maxSlamDmg <= 0 || maxSlamDmg > 300 + 1e-9) {
            errors.push(`${cardContext}[kinetic_bulwark_slam]: max slam damage (${maxSlamDmg.toFixed(1)}) must be in (0, 300]`);
          }
          if (validSlamCd && maxSlamDmg / effect.cooldownSec > 80 + 1e-9) {
            errors.push(
              `${cardContext}[kinetic_bulwark_slam]: max slam AoE DPS (${(maxSlamDmg / effect.cooldownSec).toFixed(1)}) must be <= 80`,
            );
          }
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8 + 1e-9) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: armorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.knockbackRoadUnits) || effect.knockbackRoadUnits <= 0 || effect.knockbackRoadUnits > 300) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: knockbackRoadUnits must be in (0, 300]`);
        }
        if (!isFiniteNum(effect.kbResistBypassRatio) || effect.kbResistBypassRatio < 0 || effect.kbResistBypassRatio > 0.8 + 1e-9) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: kbResistBypassRatio must be in [0, 0.80]`);
        }
        const validNormalKb =
          isFiniteNum(effect.normalKnockbackMultiplier) &&
          effect.normalKnockbackMultiplier >= 0 &&
          effect.normalKnockbackMultiplier <= 0.85 + 1e-9;
        if (!validNormalKb) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: normalKnockbackMultiplier must be in [0, 0.85]`);
        }
        const validDirectDmg =
          isFiniteNum(effect.directDamageMultiplier) &&
          effect.directDamageMultiplier > 0 &&
          effect.directDamageMultiplier <= 0.96 + 1e-9;
        if (!validDirectDmg) {
          errors.push(`${cardContext}[kinetic_bulwark_slam]: directDamageMultiplier must be in (0, 0.96]`);
        }
        if (validCap && validMaxBar && effect.maxCycleAbsorbCap > effect.minMaxBarrier + 1e-9) {
          warnings.push(
            `${cardContext}[kinetic_bulwark_slam]: maxCycleAbsorbCap (${effect.maxCycleAbsorbCap}) exceeds minMaxBarrier (${effect.minMaxBarrier})`,
          );
        }
        // [Commit 6W / R73B-2] Detect copy claiming solo cap 24 while live runtime clamps in-combat rebuild to minMaxBarrier=36 then truncates to 24 on tide clear
        if (validMaxBar && effect.minMaxBarrier > 24 + 1e-9) {
          const cardObj50 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
          const rc50 = cardObj50?.ruleHook?.ruleChangeSummary;
          if (typeof rc50 === 'string' && /单持?限\s*24/.test(rc50) && !rc50.includes('战内')) {
            warnings.push(
              `${cardContext}[kinetic_bulwark_slam]: in-combat solo cap mismatch (copy claims solo cap 24 while live cardsExpansion.ts:6961-6970 clamps rebuild to minMaxBarrier=${effect.minMaxBarrier} then truncates to 24 on tide clear)`,
            );
          }
        }
        return { hasDownside: validNormalKb && validDirectDmg };
      }

      case 'furnace_overpressure_chamber': {
        const heatPerStack = effect.heatPerStack;
        const maxStacks = effect.maxStacks;
        const idleResetSec = effect.idleResetSec;
        const directDmgPerStack = effect.directDamageBonusPerStack;
        const blastRadius = effect.blastRadiusRoadUnits;
        const blastDmgPerStack = effect.blastDamagePerStack;
        const blastCap = effect.blastDamageCap;
        const blastShred = effect.blastArmorShred;
        const tier3Spread = effect.tier3SpreadAddDeg;
        if (!isFiniteNum(heatPerStack) || heatPerStack < 10 - 1e-9 || heatPerStack > 60) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: heatPerStack must be in [10, 60]`);
        }
        if (!isFiniteNum(maxStacks) || !Number.isInteger(maxStacks) || maxStacks < 1 || maxStacks > 10) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: maxStacks must be an integer in [1, 10]`);
        }
        if (isFiniteNum(heatPerStack) && isFiniteNum(maxStacks) && heatPerStack * maxStacks > HEAT_MAX * 0.75 + 1e-9) {
          errors.push(
            `${cardContext}[furnace_overpressure_chamber]: heatPerStack * maxStacks (${(heatPerStack * maxStacks).toFixed(1)}) must be <= 75 (reachable in 1 overheat cycle from 25% unlock)`,
          );
        }
        if (!isFiniteNum(idleResetSec) || idleResetSec <= 0 || idleResetSec > 10) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: idleResetSec must be in (0, 10]`);
        }
        if (!isFiniteNum(directDmgPerStack) || directDmgPerStack <= 0 || directDmgPerStack > 0.08 + 1e-9) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: directDamageBonusPerStack must be in (0, 0.08]`);
        }
        if (isFiniteNum(maxStacks) && isFiniteNum(directDmgPerStack) && maxStacks * directDmgPerStack > 0.35 + 1e-9) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: maxStacks * directDamageBonusPerStack must be <= 0.35`);
        }
        if (!isFiniteNum(blastRadius) || blastRadius <= 0 || blastRadius > 360) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: blastRadiusRoadUnits must be in (0, 360]`);
        }
        if (!isFiniteNum(blastDmgPerStack) || blastDmgPerStack <= 0 || blastDmgPerStack > 120) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: blastDamagePerStack must be in (0, 120]`);
        }
        if (!isFiniteNum(blastCap) || blastCap <= 0 || blastCap > 300 + 1e-9) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: blastDamageCap must be in (0, 300]`);
        }
        if (!isFiniteNum(blastShred) || blastShred < 0 || blastShred > 0.85) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: blastArmorShred must be in [0, 0.85]`);
        }
        const hasSpreadDownside = isFiniteNum(tier3Spread) && tier3Spread >= 3 - 1e-9 && tier3Spread <= 25;
        if (!hasSpreadDownside) {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: tier3SpreadAddDeg must be in [3, 25]`);
        }
        if (cardPolicy.exclusiveGroup !== 'overheat_stance') {
          errors.push(`${cardContext}[furnace_overpressure_chamber]: draftPolicy.exclusiveGroup must be "overheat_stance"`);
        }
        // Per-turret silence (< sprinter full-highway traversal) & discrete 60Hz Tier-3 overheat-cycle AoE DPS (<= 72)
        const maxFurnaceBlast =
          isFiniteNum(maxStacks) && isFiniteNum(blastDmgPerStack) && isFiniteNum(blastCap)
            ? Math.min(blastCap, maxStacks * blastDmgPerStack)
            : 0;
        const furnaceEligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        for (const t of furnaceEligibleTurrets) {
          if (Number.isFinite(sprinterTraverseSec) && t.stats.overheatLockSec >= sprinterTraverseSec) {
            errors.push(
              `${cardContext}[furnace_overpressure_chamber]: turret[${t.id}] overheatLockSec (${t.stats.overheatLockSec.toFixed(2)}s) must be < sprinter full-highway traversal (${sprinterTraverseSec.toFixed(2)}s)`,
            );
          }
          if (
            maxFurnaceBlast > 0 &&
            isFiniteNum(t.stats.fireRate) &&
            t.stats.fireRate > 0 &&
            isFiniteNum(t.stats.heatPerShot) &&
            t.stats.heatPerShot > 0 &&
            isFiniteNum(t.stats.coolPerSec) &&
            t.stats.coolPerSec >= 0
          ) {
            // [R26-D1 / R27-P1-1 / Commit 5T R36-SYS-2] Mirror live Commit Q2 src/sim/cardsExpansion.ts:702-715: armed zero-heat shot interval before reheat resumes + 3-tier overheat-lock cut (2->0.80x, 3-4->0.75x, >=5->0.70x)
            const runFurnaceCycle = (
              frMult: number,
              heatMult: number,
            ): { readonly achievedStacks: number; readonly effectiveLockSec: number; readonly cycleAoeDps: number } => {
              const dt = 1 / 60;
              const t3ShotHeat = t.stats.heatPerShot * heatMult * THROTTLE_TIERS[3].heatPerShotMult;
              const t3Interval = 1 / (t.stats.fireRate * frMult * THROTTLE_TIERS[3].fireRateMult);
              const coolPerTick = t.stats.coolPerSec * dt;
              let simHeat = HEAT_MAX * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
              let cdSec = t3Interval;
              let heatSpent = 0;
              let reheatTicks = 0;
              while (simHeat < HEAT_MAX - 1e-9 && reheatTicks < 60 * 60) {
                if (cdSec > 0) cdSec -= dt;
                let shotsInTick = 0;
                while (cdSec <= 1e-9 && simHeat < HEAT_MAX - 1e-9 && shotsInTick < 8) {
                  simHeat += t3ShotHeat;
                  heatSpent += t3ShotHeat;
                  cdSec += t3Interval;
                  shotsInTick += 1;
                }
                if (simHeat < HEAT_MAX - 1e-9) {
                  simHeat = Math.max(0, simHeat - coolPerTick);
                }
                reheatTicks += 1;
              }
              const achievedStacks =
                isFiniteNum(heatPerStack) && heatPerStack > 0 && isFiniteNum(maxStacks)
                  ? Math.min(maxStacks, Math.floor(heatSpent / heatPerStack + 1e-9))
                  : 0;
              const lockScale =
                achievedStacks >= 5
                  ? 0.7
                  : achievedStacks >= 3
                    ? 0.75
                    : achievedStacks >= 2
                      ? 0.8
                      : 1;
              const effectiveLockSec = t.stats.overheatLockSec * lockScale;
              const cycleSec = (reheatTicks + 1) / 60 + effectiveLockSec;
              return { achievedStacks, effectiveLockSec, cycleAoeDps: maxFurnaceBlast / cycleSec };
            };
            const baseCycle = runFurnaceCycle(1, 1);
            if (baseCycle.cycleAoeDps > 72 + 1e-9) {
              errors.push(
                `${cardContext}[furnace_overpressure_chamber]: turret[${t.id}] discrete 60Hz overheat-cycle AoE DPS (${baseCycle.cycleAoeDps.toFixed(2)}, stacks=${baseCycle.achievedStacks}, effectiveLock=${baseCycle.effectiveLockSec.toFixed(2)}s) exceeds 72; exclude fast-unlock turrets`,
              );
            } else if (maxBarrelDamageBonus > 0 || furnaceFeedBundles.length > 0) {
              const dmgTuningLabel =
                (bundle.tunings ?? []).find((tn) => tn.effect.kind === 'barrel_damage')?.id ?? 'barrel_damage';
              const riflingMult = 1 + maxBarrelDamageBonus;
              let scaledAoeDps = baseCycle.cycleAoeDps * riflingMult;
              let winningFeed: FurnaceFeedBundle | undefined;
              for (const fb of furnaceFeedBundles) {
                const tunedScaledDps = runFurnaceCycle(fb.frMult, fb.heatMult).cycleAoeDps * riflingMult;
                if (tunedScaledDps > scaledAoeDps + 1e-9) {
                  scaledAoeDps = tunedScaledDps;
                  winningFeed = fb;
                }
              }
              if (scaledAoeDps > 72 + 1e-9) {
                const feedDesc =
                  winningFeed !== undefined
                    ? ` + ${winningFeed.stacks}x ${winningFeed.label} (${winningFeed.frMult.toFixed(3)}x RoF, ${winningFeed.heatMult.toFixed(3)}x heat)`
                    : '';
                // [Commit 5T / R36-SYS-2] Promoted from [WARN] to hard [ERR] (matching #25 and #25+#24)
                errors.push(
                  `${cardContext}[furnace_overpressure_chamber]: turret[${t.id}] with pooled ${dmgTuningLabel} (${riflingMult.toFixed(2)}x rifling${feedDesc}) pushes 60Hz AoE DPS to ${scaledAoeDps.toFixed(2)} > 72 (0-rifling=${baseCycle.cycleAoeDps.toFixed(2)})`,
                );
              }
            }
          }
        }
        return { hasDownside: hasSpreadDownside };
      }

      case 'vacuum_slipstream_lane': {
        const minDistinctHits = effect.minDistinctHits;
        const laneDurationSec = effect.laneDurationSec;
        const laneWidthRoadUnits = effect.laneWidthRoadUnits;
        const maxActiveLanes = effect.maxActiveLanes;
        const pullSpeedRoadUnitsPerSec = effect.pullSpeedRoadUnitsPerSec;
        const bossBonus = effect.bossInLaneDamageBonus;
        const knockbackMultiplier = effect.knockbackMultiplier;
        const heatPerShotMultiplier = effect.heatPerShotMultiplier;
        if (!isFiniteNum(minDistinctHits) || !Number.isInteger(minDistinctHits) || minDistinctHits < 2 || minDistinctHits > 5) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: minDistinctHits must be an integer in [2, 5]`);
        }
        if (!isFiniteNum(laneDurationSec) || laneDurationSec <= 0 || laneDurationSec > 8) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: laneDurationSec must be in (0, 8]`);
        }
        if (!isFiniteNum(laneWidthRoadUnits) || laneWidthRoadUnits < 40 - 1e-9 || laneWidthRoadUnits > 120 + 1e-9) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: laneWidthRoadUnits must be in [40, 120]`);
        }
        if (!isFiniteNum(maxActiveLanes) || !Number.isInteger(maxActiveLanes) || maxActiveLanes < 1 || maxActiveLanes > 4) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: maxActiveLanes must be an integer in [1, 4]`);
        }
        if (!isFiniteNum(pullSpeedRoadUnitsPerSec) || pullSpeedRoadUnitsPerSec < 20 - 1e-9 || pullSpeedRoadUnitsPerSec > 140 + 1e-9) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: pullSpeedRoadUnitsPerSec must be in [20, 140]`);
        }
        if (!isFiniteNum(bossBonus) || bossBonus <= 0 || bossBonus > 0.5 + 1e-9) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: bossInLaneDamageBonus must be in (0, 0.50]`);
        }
        const hasKbDownside = isFiniteNum(knockbackMultiplier) && knockbackMultiplier === 0;
        if (!hasKbDownside) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: knockbackMultiplier must equal 0`);
        }
        const hasHeatDownside = isFiniteNum(heatPerShotMultiplier) && heatPerShotMultiplier > 1 + 1e-9 && heatPerShotMultiplier <= 1.5;
        if (!hasHeatDownside) {
          errors.push(`${cardContext}[vacuum_slipstream_lane]: heatPerShotMultiplier must be in (1, 1.5]`);
        }
        const vacuumEligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        const lowKbTurrets: string[] = [];
        for (const t of vacuumEligibleTurrets) {
          if (t.delivery === 'delayed_mortar') {
            errors.push(`${cardContext}[vacuum_slipstream_lane]: delayed_mortar turret[${t.id}] must be excluded`);
          } else if (isFiniteNum(minDistinctHits) && isFiniteNum(t.stats.pierce) && t.stats.pierce < minDistinctHits) {
            errors.push(
              `${cardContext}[vacuum_slipstream_lane]: turret[${t.id}] pierce (${t.stats.pierce}) < minDistinctHits (${minDistinctHits}); exclude low-pierce turrets`,
            );
          }
          if (isFiniteNum(t.stats.knockback) && t.stats.knockback <= 5 + 1e-9) {
            lowKbTurrets.push(`${t.id}(kb=${t.stats.knockback})`);
          }
        }
        // [Commit 6T / R68-3] Standalone Boss DPH (>1.18x) on low-knockback turrets where kbMultiplier=0 is near-free
        if (
          isFiniteNum(bossBonus) &&
          isFiniteNum(heatPerShotMultiplier) &&
          heatPerShotMultiplier > 0 &&
          lowKbTurrets.length > 0
        ) {
          const bossDph = (1 + bossBonus) / heatPerShotMultiplier;
          if (bossDph > 1.18 + 1e-9) {
            warnings.push(
              `${cardContext}[vacuum_slipstream_lane]: standalone Boss DPH (${bossDph.toFixed(3)}x > 1.18x) on low-knockback turret(s) [${lowKbTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: hasKbDownside && hasHeatDownside };
      }

      case 'resonance_crater_anchor': {
        const anchorRadius = effect.anchorRadiusRoadUnits;
        const anchorDur = effect.anchorDurationSec;
        const reqStacks = effect.requiredStacks;
        const maxStacksPerVolley = effect.maxStacksPerVolley;
        const cd = effect.cooldownSec;
        const craterRadius = effect.craterRadiusRoadUnits;
        const dmgScale = effect.damageScalePerStack;
        const maxDmgCap = effect.maxDamageCap;
        const shred = effect.armorShred;
        const kb = effect.knockbackRoadUnits;
        const offAnchorMult = effect.offAnchorDamageMultiplier;
        if (!isFiniteNum(anchorRadius) || anchorRadius < 40 - 1e-9 || anchorRadius > 100 + 1e-9) {
          errors.push(`${cardContext}[resonance_crater_anchor]: anchorRadiusRoadUnits must be in [40, 100]`);
        }
        if (!isFiniteNum(anchorDur) || anchorDur <= 0 || anchorDur > 10) {
          errors.push(`${cardContext}[resonance_crater_anchor]: anchorDurationSec must be in (0, 10]`);
        }
        if (!isFiniteNum(reqStacks) || !Number.isInteger(reqStacks) || reqStacks < 2 || reqStacks > 6) {
          errors.push(`${cardContext}[resonance_crater_anchor]: requiredStacks must be an integer in [2, 6]`);
        }
        if (
          !isFiniteNum(maxStacksPerVolley) ||
          !Number.isInteger(maxStacksPerVolley) ||
          maxStacksPerVolley < 1 ||
          maxStacksPerVolley > 3 ||
          (isFiniteNum(reqStacks) && maxStacksPerVolley >= reqStacks)
        ) {
          errors.push(`${cardContext}[resonance_crater_anchor]: maxStacksPerVolley must be an integer in [1, min(3, requiredStacks - 1)]`);
        }
        if (!isFiniteNum(cd) || cd < 0.25 - 1e-9 || cd > 10) {
          errors.push(`${cardContext}[resonance_crater_anchor]: cooldownSec must be in [0.25, 10]`);
        }
        if (!isFiniteNum(craterRadius) || craterRadius <= 0 || craterRadius > 300) {
          errors.push(`${cardContext}[resonance_crater_anchor]: craterRadiusRoadUnits must be in (0, 300]`);
        }
        if (!isFiniteNum(dmgScale) || dmgScale <= 0 || dmgScale > 1.5) {
          errors.push(`${cardContext}[resonance_crater_anchor]: damageScalePerStack must be in (0, 1.5]`);
        }
        if (!isFiniteNum(maxDmgCap) || maxDmgCap <= 0 || maxDmgCap > 400) {
          errors.push(`${cardContext}[resonance_crater_anchor]: maxDamageCap must be in (0, 400]`);
        }
        if (!isFiniteNum(shred) || shred < 0 || shred > 0.85) {
          errors.push(`${cardContext}[resonance_crater_anchor]: armorShred must be in [0, 0.85]`);
        }
        if (!isFiniteNum(kb) || kb < 0 || kb > 250) {
          errors.push(`${cardContext}[resonance_crater_anchor]: knockbackRoadUnits must be in [0, 250]`);
        }
        const hasOffAnchorDownside = isFiniteNum(offAnchorMult) && offAnchorMult > 0 && offAnchorMult <= 0.96 + 1e-9;
        if (!hasOffAnchorDownside) {
          errors.push(`${cardContext}[resonance_crater_anchor]: offAnchorDamageMultiplier must be in (0, 0.96]`);
        }
        // [Commit 6V / R70-3] Standalone stationary/slow Boss DPH monitor across Tier-0/Tier-1 (>1.18x)
        if (
          isFiniteNum(reqStacks) &&
          reqStacks >= 2 &&
          isFiniteNum(maxStacksPerVolley) &&
          maxStacksPerVolley >= 1 &&
          isFiniteNum(cd) &&
          cd >= 0 &&
          isFiniteNum(dmgScale) &&
          dmgScale > 0 &&
          isFiniteNum(maxDmgCap) &&
          maxDmgCap > 0
        ) {
          const highBossDphTurrets: string[] = [];
          const shotsToFill = Math.ceil(reqStacks / maxStacksPerVolley);
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0 ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0
            ) {
              continue;
            }
            const critEv =
              isFiniteNum(t.stats.critChance) && isFiniteNum(t.stats.critMultiplier)
                ? 1 + Math.min(1, Math.max(0, t.stats.critChance)) * Math.max(0, t.stats.critMultiplier - 1)
                : 1;
            const rawVolleyDmg = t.stats.damage * t.stats.projectileCount;
            const expVolleyDmg = rawVolleyDmg * critEv;
            const craterDmg = Math.min(maxDmgCap, reqStacks * rawVolleyDmg * dmgScale);
            let worstDph = 1;
            for (const tierIdx of [0, 1] as const) {
              const tierFr = t.stats.fireRate * THROTTLE_TIERS[tierIdx].fireRateMult;
              const blockedShots = Math.floor(cd * tierFr + 1e-9);
              const shotsPerCycle = Math.max(shotsToFill, shotsToFill + blockedShots);
              const dph = 1 + craterDmg / (shotsPerCycle * expVolleyDmg);
              if (dph > worstDph) worstDph = dph;
            }
            if (worstDph > 1.18 + 1e-9) {
              highBossDphTurrets.push(`${t.id}(${worstDph.toFixed(3)}x)`);
            }
          }
          if (highBossDphTurrets.length > 0) {
            warnings.push(
              `${cardContext}[resonance_crater_anchor]: standalone Boss DPH exceeds 1.18x on [${highBossDphTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: hasOffAnchorDownside };
      }

      case 'capacitor_five_hit_strike': {
        const hitsReq = effect.hitsRequired;
        const maxHitsPerVolley = effect.maxHitsPerVolley;
        const cd = effect.cooldownSec;
        const chainRad = effect.chainRadiusRoadUnits;
        const maxHops = effect.maxHops;
        const baseDmg = effect.baseDamage;
        const baseScale = effect.baseDamageScale;
        const critConv = effect.critConversionScale;
        const dmgCap = effect.damageCap;
        const shred = effect.armorShred;
        const stunDur = effect.stunDurationSec;
        const stunImm = effect.stunImmunitySec;
        if (!isFiniteNum(hitsReq) || !Number.isInteger(hitsReq) || hitsReq < 4 || hitsReq > 10) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: hitsRequired must be an integer in [4, 10]`);
        }
        if (
          !isFiniteNum(maxHitsPerVolley) ||
          !Number.isInteger(maxHitsPerVolley) ||
          maxHitsPerVolley < 1 ||
          maxHitsPerVolley > 4 ||
          (isFiniteNum(hitsReq) && maxHitsPerVolley >= hitsReq)
        ) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: maxHitsPerVolley must be an integer in [1, min(4, hitsRequired - 1)]`);
        }
        if (!isFiniteNum(cd) || cd < 0.5 - 1e-9 || cd > 5) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: cooldownSec must be in [0.50, 5]`);
        }
        if (!isFiniteNum(chainRad) || chainRad <= 0 || chainRad > 320) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: chainRadiusRoadUnits must be in (0, 320]`);
        }
        if (!isFiniteNum(maxHops) || !Number.isInteger(maxHops) || maxHops < 1 || maxHops > 4) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: maxHops must be an integer in [1, 4]`);
        }
        if (!isFiniteNum(baseDmg) || baseDmg <= 0 || baseDmg > 150) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: baseDamage must be in (0, 150]`);
        }
        if (!isFiniteNum(baseScale) || baseScale <= 0 || baseScale > 2.5) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: baseDamageScale must be in (0, 2.5]`);
        }
        if (!isFiniteNum(critConv) || critConv <= 0 || critConv > 3) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: critConversionScale must be in (0, 3.0]`);
        }
        if (!isFiniteNum(dmgCap) || dmgCap <= 0 || dmgCap > 260 + 1e-9) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: damageCap must be in (0, 260]`);
        }
        if (isFiniteNum(dmgCap) && isFiniteNum(maxHops) && dmgCap * maxHops > 600 + 1e-9) {
          errors.push(
            `${cardContext}[capacitor_five_hit_strike]: damageCap * maxHops (${(dmgCap * maxHops).toFixed(0)}) must be <= 600`,
          );
        }
        if (!isFiniteNum(shred) || shred < 0 || shred > 0.85) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: armorShred must be in [0, 0.85]`);
        }
        if (!isFiniteNum(stunDur) || stunDur <= 0 || stunDur > 0.8 + 1e-9) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: stunDurationSec must be in (0, 0.8]`);
        }
        const minStunImm = isFiniteNum(stunDur) ? Math.max(1.5, stunDur * 4) : 1.5;
        if (!isFiniteNum(stunImm) || stunImm < minStunImm - 1e-9 || stunImm > 10) {
          errors.push(`${cardContext}[capacitor_five_hit_strike]: stunImmunitySec must be in [max(1.5, 4*stunDurationSec), 10]`);
        }
        const capEligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        for (const t of capEligibleTurrets) {
          if (t.delivery === 'delayed_mortar' || t.delivery === 'breach_scatter') {
            errors.push(`${cardContext}[capacitor_five_hit_strike]: ${t.delivery} turret[${t.id}] must be excluded`);
          }
        }
        // [Commit 6D / R47-2] 60Hz per-turret crit-forfeiture payback guard (mirrors src/sim/cardsExpansion.ts:7520-7572)
        if (
          isFiniteNum(hitsReq) &&
          Number.isInteger(hitsReq) &&
          hitsReq >= 1 &&
          isFiniteNum(cd) &&
          cd > 0 &&
          isFiniteNum(baseDmg) &&
          baseDmg > 0 &&
          isFiniteNum(baseScale) &&
          baseScale > 0 &&
          isFiniteNum(critConv) &&
          critConv > 0 &&
          isFiniteNum(dmgCap) &&
          dmgCap > 0
        ) {
          const cdTicks = Math.max(1, Math.round(cd * 60));
          const calcCapPayback = (
            fireRate: number,
            dmg: number,
            critChance: number,
            critMult: number,
            frMult: number,
          ): number => {
            const clampedCrit = Math.min(1, Math.max(0, critChance));
            const critLossPerHit = dmg * clampedCrit * Math.max(0, critMult - 1);
            if (!(critLossPerHit > 1e-9)) return 1;
            const strikePerHop = Math.min(
              dmgCap,
              (baseDmg + baseScale * dmg) * (1 + clampedCrit * Math.max(0, critMult - 1) * critConv),
            );
            const dt = 1 / 60;
            const period = 1 / (fireRate * frMult);
            let fireCd = 0;
            let capCdTicks = 0;
            let charges = 0;
            let shots = 0;
            let strikes = 0;
            for (let tick = 0; tick < 1800; tick += 1) {
              if (capCdTicks > 0) capCdTicks -= 1;
              if (fireCd > 0) fireCd -= dt;
              let safety = 0;
              while (fireCd <= 1e-9 && safety < 8) {
                shots += 1;
                if (capCdTicks <= 0) {
                  charges += 1;
                  if (charges >= hitsReq) {
                    charges = 0;
                    strikes += 1;
                    capCdTicks = cdTicks;
                  }
                }
                fireCd += period;
                safety += 1;
              }
            }
            if (shots <= 0) return 1;
            return (strikes * strikePerHop) / (shots * critLossPerHit);
          };
          const capTrapTurrets: string[] = [];
          for (const t of capEligibleTurrets) {
            if (
              t.delivery === 'delayed_mortar' ||
              t.delivery === 'breach_scatter' ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.critChance) ||
              t.stats.critChance <= 0 ||
              !isFiniteNum(t.stats.critMultiplier) ||
              t.stats.critMultiplier <= 1 + 1e-9
            ) {
              continue;
            }
            const pT1 = calcCapPayback(
              t.stats.fireRate,
              t.stats.damage,
              t.stats.critChance,
              t.stats.critMultiplier,
              THROTTLE_TIERS[1].fireRateMult,
            );
            const pT2 = calcCapPayback(
              t.stats.fireRate,
              t.stats.damage,
              t.stats.critChance,
              t.stats.critMultiplier,
              THROTTLE_TIERS[2].fireRateMult,
            );
            const worstP = Math.min(pT1, pT2);
            const bestP = Math.max(pT1, pT2);
            if (worstP < 0.25 - 1e-9) {
              errors.push(
                `${cardContext}[capacitor_five_hit_strike]: turret[${t.id}] 60Hz 1-target crit-forfeiture payback (${(worstP * 100).toFixed(1)}%) falls below 25% hard trap floor (add to excludedTurrets)`,
              );
            } else if (worstP < 0.5 - 1e-9) {
              const label =
                bestP > worstP + 1e-4
                  ? `${(bestP * 100).toFixed(1)}%/${(worstP * 100).toFixed(1)}%`
                  : `${(worstP * 100).toFixed(1)}%`;
              capTrapTurrets.push(`${t.id}(${label})`);
            }
          }
          if (capTrapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[capacitor_five_hit_strike]: 60Hz 1-target crit-forfeiture payback falls below 50% on [${capTrapTurrets.join(', ')}]`,
            );
          }
        }
        // Built-in rule downside: standard critical strikes are converted to 0% regular crits.
        return { hasDownside: true };
      }

      case 'slag_mine_stake_deploy': {
        const raw = effect as unknown as Readonly<Record<string, unknown>>;
        const optNum = (key: string): number | undefined =>
          raw[key] === undefined ? undefined : typeof raw[key] === 'number' ? raw[key] : Number.NaN;
        const spawnInt = effect.spawnIntervalSec;
        const activeSpan = effect.activeFireSpanSec;
        const armDelay = effect.armingDelaySec;
        const lifetime = effect.stakeLifetimeSec;
        const maxStakes = effect.maxActiveStakes;
        const proxRad = effect.proximityTriggerRoadUnits;
        const proxDmg = effect.proximityDamage;
        const proxBlast = effect.proximityBlastRoadUnits;
        const proxShred = effect.proximityArmorShred;
        const empDmg = effect.empoweredDamage;
        const empBlast = effect.empoweredBlastRoadUnits;
        const empShred = effect.empoweredArmorShred;
        const empKb = effect.empoweredKnockbackRoadUnits;
        const burnRad = optNum('burnRadiusRoadUnits');
        const burnDur = effect.burnDurationSec;
        const burnDps = effect.burnDps;
        const projSpeed = effect.projectileSpeedMultiplier;
        const mortarFuseAdd = effect.mortarFuseAddSec;
        const optDirect = optNum('directDamageMultiplier');
        const optHeat = optNum('heatPerShotMultiplier');
        if (!isFiniteNum(spawnInt) || spawnInt < 2.5 - 1e-9 || spawnInt > 12) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: spawnIntervalSec must be in [2.5, 12]`);
        }
        if (!isFiniteNum(activeSpan) || activeSpan <= 0 || activeSpan > 10) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: activeFireSpanSec must be in (0, 10]`);
        }
        if (!isFiniteNum(armDelay) || armDelay < 0 || armDelay > 3) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: armingDelaySec must be in [0, 3]`);
        }
        if (!isFiniteNum(lifetime) || lifetime <= 0 || lifetime > 30 || (isFiniteNum(armDelay) && armDelay >= lifetime)) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: stakeLifetimeSec must be in (max(0, armingDelaySec), 30]`);
        }
        if (!isFiniteNum(maxStakes) || !Number.isInteger(maxStakes) || maxStakes < 1 || maxStakes > 6) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: maxActiveStakes must be an integer in [1, 6]`);
        }
        if (!isFiniteNum(proxRad) || proxRad <= 0 || proxRad > 180) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: proximityTriggerRoadUnits must be in (0, 180]`);
        }
        if (!isFiniteNum(proxDmg) || proxDmg <= 0 || proxDmg > 180) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: proximityDamage must be in (0, 180]`);
        }
        if (!isFiniteNum(proxBlast) || proxBlast <= 0 || proxBlast > 240) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: proximityBlastRoadUnits must be in (0, 240]`);
        }
        if (!isFiniteNum(proxShred) || proxShred < 0 || proxShred > 0.85) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: proximityArmorShred must be in [0, 0.85]`);
        }
        if (!isFiniteNum(empDmg) || empDmg <= 0 || empDmg > 220 + 1e-9) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: empoweredDamage must be in (0, 220]`);
        }
        if (!isFiniteNum(empBlast) || empBlast <= 0 || empBlast > 300) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: empoweredBlastRoadUnits must be in (0, 300]`);
        }
        if (!isFiniteNum(empShred) || empShred < 0 || empShred > 0.85) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: empoweredArmorShred must be in [0, 0.85]`);
        }
        if (!isFiniteNum(empKb) || empKb < 0 || empKb > 250) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: empoweredKnockbackRoadUnits must be in [0, 250]`);
        }
        const burnActive = isFiniteNum(burnDur) && burnDur > 0 && isFiniteNum(burnDps) && burnDps > 0;
        if (burnActive) {
          if (burnRad === undefined || !isFiniteNum(burnRad) || burnRad <= 0 || burnRad > 180) {
            errors.push(`${cardContext}[slag_mine_stake_deploy]: burnRadiusRoadUnits must be in (0, 180] when burn is active`);
          }
        } else if (burnRad !== undefined && (!isFiniteNum(burnRad) || burnRad < 0 || burnRad > 180)) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: burnRadiusRoadUnits must be in [0, 180]`);
        }
        if (!isFiniteNum(burnDur) || burnDur < 0 || burnDur > 6) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: burnDurationSec must be in [0, 6]`);
        }
        if (!isFiniteNum(burnDps) || burnDps < 0 || burnDps > 25 + 1e-9) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: burnDps must be in [0, 25]`);
        }
        const validProjSpeed = isFiniteNum(projSpeed) && projSpeed >= 0.5 - 1e-9 && projSpeed <= 0.92 + 1e-9;
        if (!validProjSpeed) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: projectileSpeedMultiplier must be in [0.50, 0.92]`);
        }
        const hasRealTax =
          (validProjSpeed && projSpeed <= 0.9 + 1e-9) ||
          (optDirect !== undefined && isFiniteNum(optDirect) && optDirect <= 0.96 + 1e-9) ||
          (optHeat !== undefined && isFiniteNum(optHeat) && optHeat >= 1.04 - 1e-9);
        if (validProjSpeed && !hasRealTax) {
          errors.push(
            `${cardContext}[slag_mine_stake_deploy]: projectileSpeedMultiplier > 0.90 requires directDamageMultiplier <= 0.96 or heatPerShotMultiplier >= 1.04`,
          );
        }
        if (!isFiniteNum(mortarFuseAdd) || mortarFuseAdd < 0 || mortarFuseAdd > 0.4) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: mortarFuseAddSec must be in [0, 0.40]`);
        }
        if (optDirect !== undefined && (!isFiniteNum(optDirect) || optDirect < 0.8 - 1e-9 || optDirect > 1 + 1e-9)) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: optional directDamageMultiplier must be in [0.80, 1.0]`);
        }
        if (optHeat !== undefined && (!isFiniteNum(optHeat) || optHeat < 1 - 1e-9 || optHeat > 1.25 + 1e-9)) {
          errors.push(`${cardContext}[slag_mine_stake_deploy]: optional heatPerShotMultiplier must be in [1.0, 1.25]`);
        }
        // [Commit 6D / R47-3] Per-turret directDamageMultiplier cycle-tax vs passive proximity stake payback guard
        if (
          optDirect !== undefined &&
          isFiniteNum(optDirect) &&
          optDirect > 0 &&
          optDirect < 1 - 1e-9 &&
          isFiniteNum(spawnInt) &&
          spawnInt > 0 &&
          isFiniteNum(proxDmg) &&
          proxDmg > 0
        ) {
          const stakeTrapTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0 ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.critChance) ||
              !isFiniteNum(t.stats.critMultiplier)
            ) {
              continue;
            }
            const critMultEff =
              1 + Math.min(1, Math.max(0, t.stats.critChance)) * Math.max(0, t.stats.critMultiplier - 1);
            const cycleTax =
              t.stats.damage * t.stats.projectileCount * critMultEff * t.stats.fireRate * spawnInt * (1 - optDirect);
            if (!(cycleTax > 1e-9)) continue;
            const passivePayback = proxDmg / cycleTax;
            if (passivePayback < 0.25 - 1e-9) {
              errors.push(
                `${cardContext}[slag_mine_stake_deploy]: turret[${t.id}] passive proximity payback vs cycle direct-damage tax (${(passivePayback * 100).toFixed(1)}%) falls below 25% hard trap floor (add to excludedTurrets)`,
              );
            } else if (passivePayback < 0.5 - 1e-9) {
              stakeTrapTurrets.push(`${t.id}(${(passivePayback * 100).toFixed(1)}%)`);
            }
          }
          if (stakeTrapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[slag_mine_stake_deploy]: passive proximity stake payback vs cycle direct-damage tax falls below 50% on [${stakeTrapTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: validProjSpeed && hasRealTax };
      }

      // [Commit 5E / Commit 5J R28-D1] Typed Batch 3A (#26/#33/#39/#52/#59) & Batch 3B (#25/#32/#45/#46/#53) validators (compile-time exhaustive)
      case 'cryo_inversion_redline': {
        const minR = effect.lowRedlineMinRatio;
        const maxR = effect.lowRedlineMaxRatio;
        const hotStart = effect.hotFireRatePenaltyStartRatio;
        const hotPen = effect.hotFireRatePenaltyPer10Pct;
        const lockCut = effect.overheatLockReductionRatio;
        const coolMult = effect.passiveCoolMultiplier;
        const validMin = isFiniteNum(minR) && minR >= 0.05 - 1e-9 && minR <= 0.25 + 1e-9;
        if (!validMin) {
          errors.push(`${cardContext}[cryo_inversion_redline]: lowRedlineMinRatio must be in [0.05, 0.25]`);
        }
        const validMax =
          isFiniteNum(maxR) &&
          maxR <= 0.38 + 1e-9 &&
          (!validMin || (maxR >= minR + 0.08 - 1e-9 && maxR - minR <= 0.25 + 1e-9));
        if (!validMax) {
          errors.push(
            `${cardContext}[cryo_inversion_redline]: lowRedlineMaxRatio must be in [lowRedlineMinRatio+0.08, min(0.38, lowRedlineMinRatio+0.25)]`,
          );
        }
        if (
          !isFiniteNum(hotStart) ||
          hotStart > 0.6 + 1e-9 ||
          (validMax ? hotStart < maxR + 0.02 - 1e-9 : hotStart < 0.2)
        ) {
          errors.push(
            `${cardContext}[cryo_inversion_redline]: hotFireRatePenaltyStartRatio must be in [lowRedlineMaxRatio+0.02, 0.60]`,
          );
        }
        const validHotPen = isFiniteNum(hotPen) && hotPen >= 0.04 - 1e-9 && hotPen <= 0.2 + 1e-9;
        if (!validHotPen) {
          errors.push(
            `${cardContext}[cryo_inversion_redline]: hotFireRatePenaltyPer10Pct must be in [0.04, 0.20]`,
          );
        }
        if (!isFiniteNum(lockCut) || lockCut < 0 || lockCut > 0.3 + 1e-9) {
          errors.push(`${cardContext}[cryo_inversion_redline]: overheatLockReductionRatio must be in [0, 0.30]`);
        }
        // [R25-D1] Enforce genuine <= 0.90 cooling tax (matching #07) so low-heat Redline + halved spread + anti-flare buffer cannot pass as a 0.98x stat-stick
        const validCoolTax = isFiniteNum(coolMult) && coolMult >= 0.75 - 1e-9 && coolMult <= 0.9 + 1e-9;
        if (!validCoolTax) {
          errors.push(`${cardContext}[cryo_inversion_redline]: passiveCoolMultiplier must be in [0.75, 0.90]`);
        }
        // [Commit 5T / R36-SYS-1 & R2 P1-2] Explicit fail-closed range guards on cryo cold RoF & armor-shred bonuses + reject mismatched alias duplicates
        const rawCryo = effect as unknown as Readonly<Record<string, unknown>>;
        const optCryoNum = (key: string): number | undefined =>
          rawCryo[key] === undefined ? undefined : typeof rawCryo[key] === 'number' ? rawCryo[key] : Number.NaN;
        const coldFrVal = optCryoNum('coldFireRateMultiplier');
        const aliasFrVal = optCryoNum('cryoRedlineFireRateMultiplier');
        for (const [frKey, frVal] of [
          ['coldFireRateMultiplier', coldFrVal],
          ['cryoRedlineFireRateMultiplier', aliasFrVal],
        ] as const) {
          if (frVal !== undefined && (!isFiniteNum(frVal) || frVal < 1.0 - 1e-9 || frVal > 1.25 + 1e-9)) {
            errors.push(`${cardContext}[cryo_inversion_redline]: ${frKey} must be in [1.0, 1.25]`);
          }
        }
        if (
          coldFrVal !== undefined &&
          aliasFrVal !== undefined &&
          isFiniteNum(coldFrVal) &&
          isFiniteNum(aliasFrVal) &&
          Math.abs(coldFrVal - aliasFrVal) > 1e-9
        ) {
          errors.push(
            `${cardContext}[cryo_inversion_redline]: coldFireRateMultiplier (${coldFrVal}) and cryoRedlineFireRateMultiplier (${aliasFrVal}) must match when both are provided`,
          );
        }
        const cryoShred = optCryoNum('cryoRedlineArmorShredBonus');
        if (cryoShred !== undefined && (!isFiniteNum(cryoShred) || cryoShred < 0 || cryoShred > 0.2 + 1e-9)) {
          errors.push(`${cardContext}[cryo_inversion_redline]: cryoRedlineArmorShredBonus must be in [0, 0.20]`);
        }
        if (!isNonEmptyString(cardPolicy.exclusiveGroup)) {
          errors.push(
            `${cardContext}[cryo_inversion_redline]: draftPolicy.exclusiveGroup must be set to prevent stacking redline overrides`,
          );
        }
        // [Commit 7M / R91-5] Monitor #26 ruleChangeSummary omitting its own <=35% / cross-in lock-cool suppression of heat refunds (src/sim/cardsExpansion.ts:3827-3862)
        const cardObj26 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
        const rc26 = cardObj26?.ruleHook?.ruleChangeSummary;
        if (typeof rc26 === 'string' && !rc26.includes('锁冷') && !rc26.includes('退热')) {
          warnings.push(
            `${cardContext}[cryo_inversion_redline]: ruleChangeSummary omits own <=35% lock-cool refund suppression (rejects entire refund when curHeat-refund<=35%; src/data/cardsExpansion.ts:1702; src/sim/cardsExpansion.ts:3827-3862)`,
          );
        }
        return { hasDownside: validHotPen && validCoolTax };
      }

      case 'terminal_pierce_execution': {
        const initDelta = effect.initialPierceDelta;
        const termDmg = effect.terminalDamageMultiplier;
        const nonTermDmg = effect.nonTerminalDamageMultiplier;
        const termCrit = effect.terminalGuaranteedCrit;
        const killRefund = effect.killPierceRefund;
        const maxRefunds = effect.maxRefundsPerProjectile;
        const validDelta =
          isFiniteNum(initDelta) && Number.isInteger(initDelta) && initDelta >= -2 && initDelta <= -1;
        if (!validDelta) {
          errors.push(
            `${cardContext}[terminal_pierce_execution]: initialPierceDelta must be an integer in [-2, -1]`,
          );
        }
        if (!isFiniteNum(termDmg) || termDmg <= 1 + 1e-9 || termDmg > 1.5 + 1e-9) {
          errors.push(
            `${cardContext}[terminal_pierce_execution]: terminalDamageMultiplier must be in (1.0, 1.50]`,
          );
        }
        if (
          nonTermDmg !== undefined &&
          (!isFiniteNum(nonTermDmg) || nonTermDmg <= 0.85 + 1e-9 || nonTermDmg > 1.08 + 1e-9)
        ) {
          errors.push(
            `${cardContext}[terminal_pierce_execution]: nonTerminalDamageMultiplier must be in (0.85, 1.08] when specified`,
          );
        }
        if (typeof termCrit !== 'boolean') {
          errors.push(`${cardContext}[terminal_pierce_execution]: terminalGuaranteedCrit must be a boolean`);
        }
        if (!isFiniteNum(killRefund) || !Number.isInteger(killRefund) || killRefund < 1 || killRefund > 3) {
          errors.push(`${cardContext}[terminal_pierce_execution]: killPierceRefund must be an integer in [1, 3]`);
        }
        if (!isFiniteNum(maxRefunds) || !Number.isInteger(maxRefunds) || maxRefunds < 1 || maxRefunds > 3) {
          errors.push(
            `${cardContext}[terminal_pierce_execution]: maxRefundsPerProjectile must be an integer in [1, 3]`,
          );
        }
        // [Commit 6G / R53-1] Validate Q10P optional maxStartingPierceLeft in integer [1, 4] (0 would turn Hit #1 into unconditional terminal crit)
        const rawMaxStartPierce = (effect as unknown as Record<string, unknown>).maxStartingPierceLeft;
        let validMaxStartPierce: number | undefined;
        if (rawMaxStartPierce !== undefined) {
          if (
            !isFiniteNum(rawMaxStartPierce) ||
            !Number.isInteger(rawMaxStartPierce) ||
            rawMaxStartPierce < 1 ||
            rawMaxStartPierce > 4
          ) {
            errors.push(
              `${cardContext}[terminal_pierce_execution]: maxStartingPierceLeft must be an integer in [1, 4] when specified`,
            );
          } else {
            validMaxStartPierce = rawMaxStartPierce;
          }
        }
        const effDelta = validDelta ? initDelta : -1;
        const resolveTerminalHitIndex = (pierce: number): number => {
          const uncapped = pierce + effDelta;
          return validMaxStartPierce !== undefined ? Math.min(uncapped, validMaxStartPierce + 1) : uncapped;
        };
        const truncatedRampTurrets: string[] = [];
        for (const t of bundle.turrets) {
          if (!excludedSet.has(t.id) && isFiniteNum(t.stats.pierce)) {
            const effTerminalHit = resolveTerminalHitIndex(t.stats.pierce);
            if (effTerminalHit < 2) {
              errors.push(
                `${cardContext}[terminal_pierce_execution]: turret "${t.id}" (pierce=${t.stats.pierce}) must be in excludedTurrets because effective terminal hit (${effTerminalHit}) < 2 turns shot 1 into an unconditional terminal crit`,
              );
            } else {
              if (
                validMaxStartPierce !== undefined &&
                isFiniteNum(t.stats.pierceDamageRamp) &&
                t.stats.pierceDamageRamp > 0 &&
                effTerminalHit <= Math.floor(t.stats.pierce * 0.5) + 1e-9
              ) {
                truncatedRampTurrets.push(`${t.id}(${t.stats.pierce}->${effTerminalHit} hits)`);
              }
              if (
                isFiniteNum(t.stats.critChance) &&
                isFiniteNum(t.stats.critMultiplier)
              ) {
                // [R27-P1-5 / R31A-2] Non-blocking monitor aligned to post-Q7 src/sim/engine.ts:6841-6842, 8278-8283 (50% non-terminal crit retention)
                const baseCritEv = 1 + t.stats.critChance * Math.max(0, t.stats.critMultiplier - 1);
                const nonTerminalCritEv = 1 + 0.5 * t.stats.critChance * Math.max(0, t.stats.critMultiplier - 1);
                const singleTargetEv = baseCritEv > 0 ? nonTerminalCritEv / baseCritEv : 1;
                if (singleTargetEv < 0.9 - 1e-9) {
                  warnings.push(
                    `${cardContext}[terminal_pierce_execution]: turret[${t.id}] single-target / non-terminal EV (${singleTargetEv.toFixed(3)}x vs baseline crit EV ${baseCritEv.toFixed(3)}x) < 0.90x (negative-EV trap on sparse/Tidebringer tides)`,
                  );
                }
              }
            }
          }
        }
        if (truncatedRampTurrets.length > 0) {
          warnings.push(
            `${cardContext}[terminal_pierce_execution]: maxStartingPierceLeft truncates ramp turret pierce depth by >=50% on [${truncatedRampTurrets.join(', ')}]`,
          );
        }
        // [Commit 7M / R92-5] Monitor #33 ruleChangeSummary omitting #07 coldPierceBonus erasure under maxStartingPierceLeft=2 (src/sim/engine.ts:8673,8753)
        const hasActive07Cp = bundle.cards.some(
          (c) =>
            c !== null &&
            c !== undefined &&
            Array.isArray(c.ruleHook?.effects) &&
            c.ruleHook.effects.some(
              (e) =>
                e !== null &&
                typeof e === 'object' &&
                e.kind === 'cold_bore_burst' &&
                e.coldPierceBonus !== undefined &&
                Number.isInteger(e.coldPierceBonus) &&
                e.coldPierceBonus >= 1,
            ),
        );
        if (hasActive07Cp && validMaxStartPierce !== undefined && validMaxStartPierce <= 2) {
          const cardObj33 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
          const rc33 = cardObj33?.ruleHook?.ruleChangeSummary;
          if (typeof rc33 === 'string' && !rc33.includes('冷膛')) {
            warnings.push(
              `${cardContext}[terminal_pierce_execution]: ruleChangeSummary omits #07 coldPierceBonus erasure under maxStartingPierceLeft=${validMaxStartPierce} across 3/3 shared turrets (src/data/cardsExpansion.ts:1719-1738; src/sim/engine.ts:8673,8753)`,
            );
          }
        }
        // [Commit 6E / R49-CARDS-2 + Commit 6G / R53-1] Reachability monitor respecting maxStartingPierceLeft
        const deepPierceTurrets: string[] = [];
        for (const t of bundle.turrets) {
          if (!excludedSet.has(t.id) && isFiniteNum(t.stats.pierce)) {
            const effPierce = resolveTerminalHitIndex(t.stats.pierce);
            if (effPierce >= 5) {
              deepPierceTurrets.push(`${t.id}(${effPierce}th)`);
            }
          }
        }
        if (deepPierceTurrets.length > 0) {
          warnings.push(
            `${cardContext}[terminal_pierce_execution]: terminal execution requires 5th+ collinear hit on [${deepPierceTurrets.join(', ')}]`,
          );
        }
        // [Commit 6V / R71-2] 3-target collinear zero-refund EV domination (>1.18x) monitor when effTerminalHit <= 3
        if (isFiniteNum(termDmg) && termDmg > 1 && typeof termCrit === 'boolean') {
          const nonTermMult33 = nonTermDmg !== undefined && isFiniteNum(nonTermDmg) ? nonTermDmg : 1;
          const high3tEvTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.pierce) ||
              !isFiniteNum(t.stats.critChance) ||
              !isFiniteNum(t.stats.critMultiplier)
            ) {
              continue;
            }
            const effTerminalHit = resolveTerminalHitIndex(t.stats.pierce);
            if (effTerminalHit < 2 || effTerminalHit > 3) continue;
            const ramp33 = isFiniteNum(t.stats.pierceDamageRamp) && t.stats.pierceDamageRamp > 0 ? t.stats.pierceDamageRamp : 0;
            const critChance33 = Math.min(1, Math.max(0, t.stats.critChance));
            const baseCritEv = 1 + critChance33 * Math.max(0, t.stats.critMultiplier - 1);
            const nonTermCritEv = 1 + 0.5 * critChance33 * Math.max(0, t.stats.critMultiplier - 1);
            const termHitMult = termDmg * (termCrit ? t.stats.critMultiplier : nonTermCritEv);
            let baseSum = 0;
            let modSum = 0;
            for (let k = 0; k < effTerminalHit; k++) {
              const rm = 1 + k * ramp33;
              baseSum += rm * baseCritEv;
              modSum += rm * (k + 1 === effTerminalHit ? termHitMult : nonTermMult33 * nonTermCritEv);
            }
            const ratio3t = baseSum > 1e-9 ? modSum / baseSum : 1;
            if (ratio3t > 1.18 + 1e-9) {
              high3tEvTurrets.push(`${t.id}(${effTerminalHit}t=${ratio3t.toFixed(3)}x)`);
            }
          }
          if (high3tEvTurrets.length > 0) {
            warnings.push(
              `${cardContext}[terminal_pierce_execution]: 3-target zero-refund EV exceeds 1.18x on [${high3tEvTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: validDelta };
      }

      case 'cluster_cinderlets_on_crit': {
        const count = effect.cinderletCount;
        const cd = effect.triggerCooldownSec;
        const scatter = effect.scatterRadiusRoadUnits;
        const blast = effect.blastRadiusRoadUnits;
        const fuse = effect.fuseSec;
        const flatDmg = effect.flatDamage;
        const dmgScale = effect.baseDamageScale;
        const dmgCap = effect.damageCap;
        const shred = effect.armorShred;
        const critCap = effect.maxCritMultiplierCap;
        const maxGlobal = effect.maxGlobalCinderlets;
        if (!isFiniteNum(count) || !Number.isInteger(count) || count < 2 || count > 5) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: cinderletCount must be an integer in [2, 5]`);
        }
        if (!isFiniteNum(cd) || cd < 0.3 - 1e-9 || cd > 2 + 1e-9) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: triggerCooldownSec must be in [0.30, 2.0]`);
        }
        if (!isFiniteNum(scatter) || scatter < 20 - 1e-9 || scatter > 120 + 1e-9) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: scatterRadiusRoadUnits must be in [20, 120]`);
        }
        if (!isFiniteNum(blast) || blast < 20 - 1e-9 || blast > 90 + 1e-9) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: blastRadiusRoadUnits must be in [20, 90]`);
        }
        if (!isFiniteNum(fuse) || fuse < 0.25 - 1e-9 || fuse > 1.5 + 1e-9) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: fuseSec must be in [0.25, 1.50]`);
        }
        const validFlat = isFiniteNum(flatDmg) && flatDmg >= 0 && flatDmg <= 20 + 1e-9;
        if (!validFlat) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: flatDamage must be in [0, 20]`);
        }
        if (!isFiniteNum(dmgScale) || dmgScale < 0.05 - 1e-9 || dmgScale > 0.45 + 1e-9) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: baseDamageScale must be in [0.05, 0.45]`);
        }
        if (!isFiniteNum(dmgCap) || dmgCap < 10 - 1e-9 || dmgCap > 60 + 1e-9 || (validFlat && dmgCap < flatDmg)) {
          errors.push(
            `${cardContext}[cluster_cinderlets_on_crit]: damageCap must be in [max(10, flatDamage), 60]`,
          );
        }
        if (!isFiniteNum(shred) || shred < 0 || shred > 0.5 + 1e-9) {
          errors.push(`${cardContext}[cluster_cinderlets_on_crit]: armorShred must be in [0, 0.50]`);
        }
        const validCritCap = isFiniteNum(critCap) && critCap >= 1.1 - 1e-9 && critCap <= 1.4 + 1e-9;
        if (!validCritCap) {
          errors.push(
            `${cardContext}[cluster_cinderlets_on_crit]: maxCritMultiplierCap must be in [1.10, 1.40]`,
          );
        }
        if (!isFiniteNum(maxGlobal) || !Number.isInteger(maxGlobal) || maxGlobal < 6 || maxGlobal > 24) {
          errors.push(
            `${cardContext}[cluster_cinderlets_on_crit]: maxGlobalCinderlets must be an integer in [6, 24]`,
          );
        }
        // [Commit 6C / R45-2 / R46-3] Per-turret 60Hz stationary crit-cap payback guard across THROTTLE_TIERS[1..3]
        if (
          validCritCap &&
          validFlat &&
          isFiniteNum(count) &&
          Number.isInteger(count) &&
          count >= 1 &&
          isFiniteNum(cd) &&
          cd > 0 &&
          isFiniteNum(dmgScale) &&
          dmgScale > 0 &&
          isFiniteNum(dmgCap) &&
          dmgCap >= flatDmg
        ) {
          const cdTicks = Math.max(1, Math.round(cd * 60));
          const overlapMult = 1 + (count >= 2 ? 0.5 : 0) + (count >= 3 ? 0.25 : 0);
          const calcCinderletPayback = (
            fireRate: number,
            projCount: number,
            dmg: number,
            critChance: number,
            critMult: number,
            frMult: number,
          ): number => {
            const clampedCrit = Math.min(1, Math.max(0, critChance));
            const expectedCritLoss = projCount * clampedCrit * dmg * (critMult - critCap);
            if (!(expectedCritLoss > 1e-9)) return 1;
            const dt = 1 / 60;
            const period = 1 / (fireRate * frMult);
            const shotTicks: number[] = [];
            let fireCd = 0;
            for (let tick = 0; tick < 600; tick += 1) {
              if (fireCd > 0) fireCd -= dt;
              let safety = 0;
              while (fireCd <= 1e-9 && safety < 8) {
                shotTicks.push(tick);
                fireCd += period;
                safety += 1;
              }
            }
            let sampledShots = 0;
            let blockedSum = 0;
            for (let si = 0; si < shotTicks.length; si += 1) {
              const st = shotTicks[si]!;
              if (st + cdTicks >= 600) break;
              sampledShots += 1;
              let blocked = 0;
              for (let sj = si + 1; sj < shotTicks.length; sj += 1) {
                if (shotTicks[sj]! - st < cdTicks) {
                  blocked += 1;
                } else {
                  break;
                }
              }
              blockedSum += blocked;
            }
            const avgBlocked = sampledShots > 0 ? blockedSum / sampledShots : 0;
            const pCritVolley = 1 - Math.pow(1 - clampedCrit, projCount);
            const procPerVolley = pCritVolley / (1 + pCritVolley * avgBlocked);
            const mineDmg = Math.min(dmgCap, flatDmg + dmg * dmgScale);
            const maxOverlapGain = procPerVolley * mineDmg * overlapMult;
            return maxOverlapGain / expectedCritLoss;
          };
          const cinderTrapTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0 ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.critChance) ||
              t.stats.critChance <= 0 ||
              !isFiniteNum(t.stats.critMultiplier) ||
              t.stats.critMultiplier <= critCap + 1e-9
            ) {
              continue;
            }
            const pT1 = calcCinderletPayback(
              t.stats.fireRate,
              t.stats.projectileCount,
              t.stats.damage,
              t.stats.critChance,
              t.stats.critMultiplier,
              THROTTLE_TIERS[1].fireRateMult,
            );
            const pT2 = calcCinderletPayback(
              t.stats.fireRate,
              t.stats.projectileCount,
              t.stats.damage,
              t.stats.critChance,
              t.stats.critMultiplier,
              THROTTLE_TIERS[2].fireRateMult,
            );
            const pT3 = calcCinderletPayback(
              t.stats.fireRate,
              t.stats.projectileCount,
              t.stats.damage,
              t.stats.critChance,
              t.stats.critMultiplier,
              THROTTLE_TIERS[3].fireRateMult,
            );
            const worstPayback = Math.min(pT1, pT2, pT3);
            const bestPayback = Math.max(pT1, pT2, pT3);
            if (worstPayback < 0.65 - 1e-9) {
              errors.push(
                `${cardContext}[cluster_cinderlets_on_crit]: turret[${t.id}] 60Hz max-overlap single-target payback (${(worstPayback * 100).toFixed(1)}%) falls below 65% hard trap floor (add to excludedTurrets)`,
              );
            } else if (worstPayback < 1.0 - 1e-9) {
              const label =
                bestPayback > worstPayback + 1e-4
                  ? `${(bestPayback * 100).toFixed(1)}%/${(worstPayback * 100).toFixed(1)}%`
                  : `${(worstPayback * 100).toFixed(1)}%`;
              cinderTrapTurrets.push(`${t.id}(${label})`);
            }
          }
          if (cinderTrapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[cluster_cinderlets_on_crit]: 60Hz stationary max-overlap single-target payback falls below 100% of crit-cap loss on [${cinderTrapTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: validCritCap };
      }

      case 'trench_baffle_thorns': {
        const meleeMult = effect.meleeDamageTakenMultiplier;
        const rangedMult = effect.rangedDamageTakenMultiplier;
        const radius = effect.spikeRadiusRoadUnits;
        const dmg = effect.spikeDamage;
        const shred = effect.spikeArmorShred;
        const cd = effect.spikeCooldownSec;
        if (!isFiniteNum(meleeMult) || meleeMult < 0.45 - 1e-9 || meleeMult > 0.85 + 1e-9) {
          errors.push(`${cardContext}[trench_baffle_thorns]: meleeDamageTakenMultiplier must be in [0.45, 0.85]`);
        }
        const validRangedTax = isFiniteNum(rangedMult) && rangedMult >= 1.25 - 1e-9 && rangedMult <= 1.85 + 1e-9;
        if (!validRangedTax) {
          errors.push(`${cardContext}[trench_baffle_thorns]: rangedDamageTakenMultiplier must be in [1.25, 1.85]`);
        }
        if (!isFiniteNum(radius) || radius < 50 - 1e-9 || radius > 200 + 1e-9) {
          errors.push(`${cardContext}[trench_baffle_thorns]: spikeRadiusRoadUnits must be in [50, 200]`);
        } else if (radius * ROAD_TO_WORLD_SCALE < WORLD_ROAD_HALF_WIDTH_PX * 0.5 - 1e-9) {
          // [R27-P1-5 / R29-A1] Non-blocking monitor: attacker-centered clamped semicircle (clamp(attackerX, 80, 460), src/sim/cardsExpansion.ts:7668-7671) covers < 50% of 440px highway when radius < 110px
          warnings.push(
            `${cardContext}[trench_baffle_thorns]: attacker-side semicircle radius ${(radius * ROAD_TO_WORLD_SCALE).toFixed(1)}px gives < 50% defense-line coverage across ${WORLD_ROAD_HALF_WIDTH_PX * 2}px highway`,
          );
        }
        if (!isFiniteNum(dmg) || dmg < 8 - 1e-9 || dmg > 80 + 1e-9) {
          errors.push(`${cardContext}[trench_baffle_thorns]: spikeDamage must be in [8, 80]`);
        }
        if (!isFiniteNum(shred) || shred < 0 || shred > 0.8 + 1e-9) {
          errors.push(`${cardContext}[trench_baffle_thorns]: spikeArmorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(cd) || cd < 0.5 - 1e-9 || cd > 3 + 1e-9) {
          errors.push(`${cardContext}[trench_baffle_thorns]: spikeCooldownSec must be in [0.50, 3.0]`);
        }
        return { hasDownside: validRangedTax };
      }

      case 'weld_drone_bay': {
        const drones = effect.droneCount;
        const interval = effect.intervalSec;
        const t0Speed = effect.tier0SpeedMultiplier;
        const activeSpan = effect.activeFireSpanSec;
        const bGrant = effect.barrierGrant;
        const bCap = effect.barrierCap;
        const bPerTide = effect.maxBarrierPerTide;
        const repairAmt = effect.hullRepairAmount;
        const maxRepair = effect.maxHullRepairPerTide;
        const tideRepair = effect.tideRepairMultiplier;
        const critOverride = effect.critChanceOverride;
        if (!isFiniteNum(drones) || !Number.isInteger(drones) || drones < 1 || drones > 4) {
          errors.push(`${cardContext}[weld_drone_bay]: droneCount must be an integer in [1, 4]`);
        }
        if (!isFiniteNum(interval) || interval < 2 - 1e-9 || interval > 10 + 1e-9) {
          errors.push(`${cardContext}[weld_drone_bay]: intervalSec must be in [2.0, 10.0]`);
        }
        if (!isFiniteNum(t0Speed) || t0Speed < 1 - 1e-9 || t0Speed > 2.5 + 1e-9) {
          errors.push(`${cardContext}[weld_drone_bay]: tier0SpeedMultiplier must be in [1.0, 2.5]`);
        }
        if (!isFiniteNum(activeSpan) || activeSpan < 1 - 1e-9 || activeSpan > 6 + 1e-9) {
          errors.push(`${cardContext}[weld_drone_bay]: activeFireSpanSec must be in [1.0, 6.0]`);
        }
        const validBGrant = isFiniteNum(bGrant) && bGrant >= 1 - 1e-9 && bGrant <= 12 + 1e-9;
        if (!validBGrant) {
          errors.push(`${cardContext}[weld_drone_bay]: barrierGrant must be in [1, 12]`);
        }
        if (!isFiniteNum(bCap) || bCap < 12 - 1e-9 || bCap > 36 + 1e-9 || (validBGrant && bCap < bGrant)) {
          errors.push(`${cardContext}[weld_drone_bay]: barrierCap must be in [max(12, barrierGrant), 36]`);
        }
        if (!isFiniteNum(bPerTide) || bPerTide < 8 - 1e-9 || bPerTide > 36 + 1e-9 || (validBGrant && bPerTide < bGrant)) {
          errors.push(`${cardContext}[weld_drone_bay]: maxBarrierPerTide must be in [max(8, barrierGrant), 36]`);
        }
        const validRepairAmt = isFiniteNum(repairAmt) && repairAmt >= 0.5 - 1e-9 && repairAmt <= 6 + 1e-9;
        if (!validRepairAmt) {
          errors.push(`${cardContext}[weld_drone_bay]: hullRepairAmount must be in [0.5, 6.0]`);
        }
        if (
          isFiniteNum(bCap) &&
          isFiniteNum(bPerTide) &&
          validRepairAmt &&
          repairAmt > 0 &&
          bCap > bPerTide + 1e-9
        ) {
          errors.push(
            `${cardContext}[weld_drone_bay]: barrierCap (${bCap}) must be <= maxBarrierPerTide (${bPerTide}) so full-barrier hull repair is reachable within one tide`,
          );
        }
        if (
          !isFiniteNum(maxRepair) ||
          maxRepair < 4 - 1e-9 ||
          maxRepair > 20 + 1e-9 ||
          (validRepairAmt && maxRepair < repairAmt)
        ) {
          errors.push(
            `${cardContext}[weld_drone_bay]: maxHullRepairPerTide must be in [max(4, hullRepairAmount), 20]`,
          );
        }
        const validTideRepair = isFiniteNum(tideRepair) && tideRepair >= 0.3 - 1e-9 && tideRepair <= 0.75 + 1e-9;
        if (!validTideRepair) {
          errors.push(`${cardContext}[weld_drone_bay]: tideRepairMultiplier must be in [0.30, 0.75]`);
        } else {
          // [R25-D6] Enforce <= 2.5pp integer-rounding parity (matching #03 and #14 against src/sim/tide.ts:2331 Math.round)
          for (const t of bundle.turrets) {
            if (excludedSet.has(t.id) || !isFiniteNum(t.hull.tideClearRepair) || t.hull.tideClearRepair <= 0) {
              continue;
            }
            const roundedRepair = Math.round(t.hull.tideClearRepair * tideRepair);
            const effectiveRatio = roundedRepair / t.hull.tideClearRepair;
            if (Math.abs(effectiveRatio - tideRepair) > 0.025 + 1e-9) {
              errors.push(
                `${cardContext}[weld_drone_bay]: tideRepairMultiplier (${tideRepair}) rounds to ${roundedRepair}/${t.hull.tideClearRepair} (${(effectiveRatio * 100).toFixed(1)}%) on turret[${t.id}], drifting > 2.5pp`,
              );
            }
          }
        }
        const validCritZero = isFiniteNum(critOverride) && Math.abs(critOverride) <= 1e-9;
        if (!validCritZero) {
          errors.push(`${cardContext}[weld_drone_bay]: critChanceOverride must be 0 (mandatory zero-crit tradeoff)`);
        }
        return { hasDownside: validCritZero && validTideRepair };
      }

      case 'slag_bleed_heat_band': {
        const validDelay =
          isFiniteNum(effect.ceaseFireDelaySec) &&
          effect.ceaseFireDelaySec >= 0.15 - 1e-9 &&
          effect.ceaseFireDelaySec <= 1.0 + 1e-9;
        if (!validDelay) {
          errors.push(`${cardContext}[slag_bleed_heat_band]: ceaseFireDelaySec must be in [0.15, 1.0]`);
        }
        // [Commit 5U / R38-SYS-1] Require explicit finite firingCoolMultiplier in [0.50, 0.92] (< 1.0) so omitting or setting 1.0/0 cannot pass as a zero-downside stat-stick
        const rawSlagEffect = effect as unknown as Readonly<Record<string, unknown>>;
        const rawFiringCoolVal = rawSlagEffect.firingCoolMultiplier;
        const validFiringCoolTax =
          typeof rawFiringCoolVal === 'number' &&
          isFiniteNum(rawFiringCoolVal) &&
          rawFiringCoolVal >= 0.5 - 1e-9 &&
          rawFiringCoolVal <= 0.92 + 1e-9;
        if (!validFiringCoolTax) {
          errors.push(
            `${cardContext}[slag_bleed_heat_band]: firingCoolMultiplier (${String(rawFiringCoolVal)}) must be a finite number in [0.50, 0.92]`,
          );
        }
        if (
          !isFiniteNum(effect.bandDepthRoadUnits) ||
          effect.bandDepthRoadUnits < 80 - 1e-9 ||
          effect.bandDepthRoadUnits > 320 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_bleed_heat_band]: bandDepthRoadUnits must be in [80, 320]`);
        }
        if (
          !isFiniteNum(effect.dpsPerCoolRate) ||
          effect.dpsPerCoolRate <= 0 ||
          effect.dpsPerCoolRate > 1.5 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_bleed_heat_band]: dpsPerCoolRate must be in (0, 1.50]`);
        }
        if (
          !isFiniteNum(effect.maxBandDps) ||
          effect.maxBandDps < 10 - 1e-9 ||
          effect.maxBandDps > 72 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_bleed_heat_band]: maxBandDps must be in [10, 72]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.5 + 1e-9) {
          errors.push(`${cardContext}[slag_bleed_heat_band]: armorShred must be in [0, 0.50]`);
        }
        if (
          !isFiniteNum(effect.slowSpeedMultiplier) ||
          effect.slowSpeedMultiplier < 0.65 - 1e-9 ||
          effect.slowSpeedMultiplier > 1.0 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_bleed_heat_band]: slowSpeedMultiplier must be in [0.65, 1.0]`);
        }
        if (!isNonEmptyString(cardPolicy.exclusiveGroup)) {
          errors.push(
            `${cardContext}[slag_bleed_heat_band]: draftPolicy.exclusiveGroup must be set to prevent stacking cooling overrides`,
          );
        }
        // [Commit 6W / R73B-1] Standalone Tier-2 burst-vent main-gun duty-cycle domination monitor (>1.02x = strictly more gun uptime + free AoE band)
        {
          const rawVentVal = rawSlagEffect.ventingCoolMultiplier ?? rawSlagEffect.ceasefireCoolMultiplier;
          const ventCoolMult =
            typeof rawVentVal === 'number' && isFiniteNum(rawVentVal) && rawVentVal > 0 ? rawVentVal : 1.45;
          if (validFiringCoolTax && validDelay && typeof rawFiringCoolVal === 'number' && ventCoolMult > 0) {
            const t2 = THROTTLE_TIERS[2];
            const heatSwing = 78;
            const dominatedTurrets: string[] = [];
            for (const t of bundle.turrets) {
              if (
                excludedSet.has(t.id) ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                t.stats.heatPerShot <= 0 ||
                !isFiniteNum(t.stats.coolPerSec) ||
                t.stats.coolPerSec <= 0
              ) {
                continue;
              }
              const t2HeatRate = t.stats.fireRate * t2.fireRateMult * t.stats.heatPerShot * t2.heatPerShotMult;
              const baseNetFire = t2HeatRate - t.stats.coolPerSec;
              const cardNetFire = t2HeatRate - t.stats.coolPerSec * rawFiringCoolVal;
              if (!(baseNetFire > 1e-9) || !(cardNetFire > 1e-9)) continue;
              const baseFireSec = heatSwing / baseNetFire;
              const baseCoolSec = heatSwing / t.stats.coolPerSec;
              const baseDuty = baseFireSec / (baseFireSec + baseCoolSec);
              const cardFireSec = heatSwing / cardNetFire;
              const delayCooled = Math.min(heatSwing, effect.ceaseFireDelaySec * t.stats.coolPerSec * rawFiringCoolVal);
              const remHeat = Math.max(0, heatSwing - delayCooled);
              const cardCoolSec = effect.ceaseFireDelaySec + remHeat / (t.stats.coolPerSec * ventCoolMult);
              const cardDuty = cardFireSec / (cardFireSec + cardCoolSec);
              const dutyRatio = baseDuty > 1e-9 ? cardDuty / baseDuty : 1;
              if (dutyRatio > 1.02 + 1e-9) {
                dominatedTurrets.push(`${t.id}(${dutyRatio.toFixed(3)}x)`);
              }
            }
            if (dominatedTurrets.length > 0) {
              warnings.push(
                `${cardContext}[slag_bleed_heat_band]: burst-vent main-gun duty cycle exceeds 1.02x baseline (free AoE band + higher gun uptime) on [${dominatedTurrets.join(', ')}]`,
              );
            }
          }
        }
        return { hasDownside: validFiringCoolTax };
      }

      case 'choke_bore_sabot': {
        if (
          !isFiniteNum(effect.spreadMultiplier) ||
          effect.spreadMultiplier < 0.05 - 1e-9 ||
          effect.spreadMultiplier > 0.75 + 1e-9
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: spreadMultiplier must be in [0.05, 0.75]`);
        }
        if (
          !isFiniteNum(effect.projectileSpeedMultiplier) ||
          effect.projectileSpeedMultiplier < 1.0 - 1e-9 ||
          effect.projectileSpeedMultiplier > 2.0 + 1e-9
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: projectileSpeedMultiplier must be in [1.0, 2.0]`);
        }
        if (
          !isFiniteNum(effect.pierceBonus) ||
          !Number.isInteger(effect.pierceBonus) ||
          effect.pierceBonus < 1 ||
          effect.pierceBonus > 4
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: pierceBonus must be an integer in [1, 4]`);
        }
        if (
          !isFiniteNum(effect.optimalRangeMinRoadUnits) ||
          effect.optimalRangeMinRoadUnits < 150 - 1e-9 ||
          effect.optimalRangeMinRoadUnits > 650 + 1e-9
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: optimalRangeMinRoadUnits must be in [150, 650]`);
        }
        const validFireRateTax =
          isFiniteNum(effect.fireRateMultiplier) &&
          effect.fireRateMultiplier >= 0.5 - 1e-9 &&
          effect.fireRateMultiplier <= 0.92 + 1e-9;
        if (!validFireRateTax) {
          errors.push(`${cardContext}[choke_bore_sabot]: fireRateMultiplier must be in [0.50, 0.92]`);
        }
        const validHeatTax =
          isFiniteNum(effect.heatPerShotMultiplier) &&
          effect.heatPerShotMultiplier >= 1.05 - 1e-9 &&
          effect.heatPerShotMultiplier <= 1.5 + 1e-9;
        if (!validHeatTax) {
          errors.push(`${cardContext}[choke_bore_sabot]: heatPerShotMultiplier must be in [1.05, 1.50]`);
        }
        // [Commit 5T / R36-SYS-1] Explicit fail-closed range guards on pierce damage ramp & first-pierce heat refund
        const rawSabot = effect as unknown as Readonly<Record<string, unknown>>;
        const optSabotNum = (key: string): number | undefined =>
          rawSabot[key] === undefined ? undefined : typeof rawSabot[key] === 'number' ? rawSabot[key] : Number.NaN;
        const pierceDmgBonus = optSabotNum('pierceDamageBonusPerStack');
        if (
          pierceDmgBonus !== undefined &&
          (!isFiniteNum(pierceDmgBonus) || pierceDmgBonus < 0 || pierceDmgBonus > 0.25 + 1e-9)
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: pierceDamageBonusPerStack must be in [0, 0.25]`);
        }
        const pierceMaxStacks = optSabotNum('pierceDamageMaxStacks');
        if (
          pierceMaxStacks !== undefined &&
          (!isFiniteNum(pierceMaxStacks) ||
            !Number.isInteger(pierceMaxStacks) ||
            pierceMaxStacks < 0 ||
            pierceMaxStacks > 4)
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: pierceDamageMaxStacks must be an integer in [0, 4]`);
        }
        const firstPierceRefund = optSabotNum('firstPierceHeatRefundRatio');
        if (
          firstPierceRefund !== undefined &&
          (!isFiniteNum(firstPierceRefund) || firstPierceRefund < 0 || firstPierceRefund > 0.2 + 1e-9)
        ) {
          errors.push(`${cardContext}[choke_bore_sabot]: firstPierceHeatRefundRatio must be in [0, 0.20]`);
        }
        // [Commit 7L / R90-5 + Commit 7N / R94-4] Monitor undisclosed #787 BA lock-cool & #831 BJ #07 1.65x cap + 28% cold-bore floor (src/sim/cardsExpansion.ts:5083-5105,7046-7065)
        if (firstPierceRefund !== undefined && isFiniteNum(firstPierceRefund) && firstPierceRefund > 0) {
          const cardObj32 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
          const rc32 = cardObj32?.ruleHook?.ruleChangeSummary;
          if (typeof rc32 === 'string' && !rc32.includes('锁冷')) {
            warnings.push(
              `${cardContext}[choke_bore_sabot]: ruleChangeSummary omits #22/#26 lock-cool suppression of first-pierce heat refund (src/data/cardsExpansion.ts:1848; src/sim/cardsExpansion.ts:7015-7065)`,
            );
          }
          if (
            typeof rc32 === 'string' &&
            (!rc32.includes('冷膛') || !(rc32.includes('165%') || rc32.includes('1.65')))
          ) {
            warnings.push(
              `${cardContext}[choke_bore_sabot]: ruleChangeSummary omits #831 BJ #07 1.65x cap & 28% cold-bore floor on pierce-ramp/refund (src/data/cardsExpansion.ts:1848; src/sim/cardsExpansion.ts:5083-5105,7046-7065)`,
            );
          }
        }
        return { hasDownside: validFireRateTax && validHeatTax };
      }

      case 'slag_contagion_spread': {
        if (
          !isFiniteNum(effect.radiusRoadUnits) ||
          effect.radiusRoadUnits < 60 - 1e-9 ||
          effect.radiusRoadUnits > 260 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_contagion_spread]: radiusRoadUnits must be in [60, 260]`);
        }
        // Align upper bounds with live sim hard clamps (src/sim/cardsExpansion.ts:2074, :7942 maxTargets<=3; :2078, :7928 maxChainDepth<=2)
        if (
          !isFiniteNum(effect.maxTargets) ||
          !Number.isInteger(effect.maxTargets) ||
          effect.maxTargets < 1 ||
          effect.maxTargets > 3
        ) {
          errors.push(`${cardContext}[slag_contagion_spread]: maxTargets must be an integer in [1, 3] (live sim clamps at 3)`);
        }
        if (
          !isFiniteNum(effect.blightDamage) ||
          effect.blightDamage < 4 - 1e-9 ||
          effect.blightDamage > 60 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_contagion_spread]: blightDamage must be in [4, 60]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.6 + 1e-9) {
          errors.push(`${cardContext}[slag_contagion_spread]: armorShred must be in [0, 0.60]`);
        }
        if (
          !isFiniteNum(effect.maxBaseDamageCapMult) ||
          effect.maxBaseDamageCapMult < 0.5 - 1e-9 ||
          effect.maxBaseDamageCapMult > 3.0 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_contagion_spread]: maxBaseDamageCapMult must be in [0.50, 3.0]`);
        }
        if (
          !isFiniteNum(effect.maxChainDepth) ||
          !Number.isInteger(effect.maxChainDepth) ||
          effect.maxChainDepth < 1 ||
          effect.maxChainDepth > 2
        ) {
          errors.push(`${cardContext}[slag_contagion_spread]: maxChainDepth must be an integer in [1, 2] (live sim clamps at 2)`);
        }
        if (
          !isFiniteNum(effect.maxTriggersPerTick) ||
          !Number.isInteger(effect.maxTriggersPerTick) ||
          effect.maxTriggersPerTick < 1 ||
          effect.maxTriggersPerTick > 4
        ) {
          errors.push(`${cardContext}[slag_contagion_spread]: maxTriggersPerTick must be an integer in [1, 4]`);
        }
        const validCleanTax =
          isFiniteNum(effect.cleanTargetDamageMultiplier) &&
          effect.cleanTargetDamageMultiplier >= 0.65 - 1e-9 &&
          effect.cleanTargetDamageMultiplier <= 0.95 + 1e-9;
        if (!validCleanTax) {
          errors.push(`${cardContext}[slag_contagion_spread]: cleanTargetDamageMultiplier must be in [0.65, 0.95]`);
        }
        return { hasDownside: validCleanTax };
      }

      case 'shred_resonance_arc': {
        if (
          !isFiniteNum(effect.minTargetHardness) ||
          effect.minTargetHardness < 0.25 - 1e-9 ||
          effect.minTargetHardness > 0.85 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: minTargetHardness must be in [0.25, 0.85]`);
        }
        if (
          !isFiniteNum(effect.shredPerArc) ||
          effect.shredPerArc < 0.1 - 1e-9 ||
          effect.shredPerArc > 0.5 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: shredPerArc must be in [0.10, 0.50]`);
        }
        if (
          !isFiniteNum(effect.maxArcs) ||
          !Number.isInteger(effect.maxArcs) ||
          effect.maxArcs < 1 ||
          effect.maxArcs > 5
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: maxArcs must be an integer in [1, 5]`);
        }
        if (
          !isFiniteNum(effect.arcRadiusRoadUnits) ||
          effect.arcRadiusRoadUnits < 50 - 1e-9 ||
          effect.arcRadiusRoadUnits > 220 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: arcRadiusRoadUnits must be in [50, 220]`);
        }
        if (
          !isFiniteNum(effect.arcDamageRatio) ||
          effect.arcDamageRatio < 0.1 - 1e-9 ||
          effect.arcDamageRatio > 0.65 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: arcDamageRatio must be in [0.10, 0.65]`);
        }
        if (
          !isFiniteNum(effect.maxBaseDamageCapMult) ||
          effect.maxBaseDamageCapMult < 0.5 - 1e-9 ||
          effect.maxBaseDamageCapMult > 2.5 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: maxBaseDamageCapMult must be in [0.50, 2.50]`);
        }
        if (
          !isFiniteNum(effect.cooldownSec) ||
          effect.cooldownSec < 0.08 - 1e-9 ||
          effect.cooldownSec > 2.0 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: cooldownSec must be in [0.08, 2.0]`);
        }
        if (
          !isFiniteNum(effect.shieldMitigationReduction) ||
          effect.shieldMitigationReduction < 0.05 - 1e-9 ||
          effect.shieldMitigationReduction > 0.5 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: shieldMitigationReduction must be in [0.05, 0.50]`);
        }
        if (
          !isFiniteNum(effect.debuffDurationSec) ||
          effect.debuffDurationSec < 0.5 - 1e-9 ||
          effect.debuffDurationSec > 6.0 + 1e-9
        ) {
          errors.push(`${cardContext}[shred_resonance_arc]: debuffDurationSec must be in [0.50, 6.0]`);
        }
        const validSoftTax =
          isFiniteNum(effect.softTargetDamageMultiplier) &&
          effect.softTargetDamageMultiplier >= 0.7 - 1e-9 &&
          effect.softTargetDamageMultiplier <= 0.95 + 1e-9;
        if (!validSoftTax) {
          errors.push(`${cardContext}[shred_resonance_arc]: softTargetDamageMultiplier must be in [0.70, 0.95]`);
        }
        // [R35-SYS-3B / Commit 5U R37-SYS-3 / Commit 5W R40-SYS-3] Per-turret break-even hard-target share guard with exact 60Hz discrete cooldown stepping using live THROTTLE_TIERS SSOT (T2 1.28x & T3 1.55x):
        // multi-pellet (mawbore) or ultra-high-RoF (ashrain) turrets hit discrete cooldownTicks with only 1 pellet/partial shots while paying full softTargetDamageMultiplier penalty.
        if (
          validSoftTax &&
          isFiniteNum(effect.shredPerArc) &&
          effect.shredPerArc > 0 &&
          isFiniteNum(effect.maxArcs) &&
          effect.maxArcs >= 1 &&
          isFiniteNum(effect.arcDamageRatio) &&
          effect.arcDamageRatio > 0 &&
          isFiniteNum(effect.cooldownSec) &&
          effect.cooldownSec > 0
        ) {
          const softLoss = 1 - effect.softTargetDamageMultiplier;
          const cdTicks = Math.max(1, Math.round(effect.cooldownSec * 60));
          const effArcRatio = isFiniteNum(effect.maxBaseDamageCapMult)
            ? Math.min(effect.arcDamageRatio, effect.maxBaseDamageCapMult)
            : effect.arcDamageRatio;
          // [Commit 6C / R44-2] Account for live slag-carapace shieldDamageReduction pass-through on arc damage (mirrors engine.ts shielded hit attenuation)
          const carapaceDef = ashlingMap.get('slag-carapace');
          const slagShieldDr =
            carapaceDef !== undefined &&
            isFiniteNum(carapaceDef.shieldDamageReduction) &&
            carapaceDef.shieldDamageReduction >= 0 &&
            carapaceDef.shieldDamageReduction <= 1
              ? carapaceDef.shieldDamageReduction
              : 0.62;
          const calcDiscrete60HzBreakEven = (
            fireRate: number,
            projectileCount: number,
            arcs: number,
            shieldPassThrough: number,
            frMult: number,
            nativeScatterCloseMult: number,
          ): number => {
            const dt = 1 / 60;
            const period = 1 / (fireRate * frMult);
            let fireCd = 0;
            let arcCdTicks = 0;
            let shots = 0;
            let procs = 0;
            for (let tick = 0; tick < 600; tick += 1) {
              if (arcCdTicks > 0) arcCdTicks -= 1;
              if (fireCd > 0) fireCd -= dt;
              let safety = 0;
              while (fireCd <= 1e-9 && safety < 8) {
                shots += 1;
                if (arcCdTicks <= 0) {
                  procs += 1;
                  arcCdTicks = cdTicks;
                }
                fireCd += period;
                safety += 1;
              }
            }
            const procRate = shots > 0 ? procs / shots : 0;
            const effArcBonus = (arcs * effArcRatio * shieldPassThrough * procRate * nativeScatterCloseMult) / projectileCount;
            return softLoss + effArcBonus > 1e-9 ? softLoss / (softLoss + effArcBonus) : 1;
          };
          const trapTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.armorShred) ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0
            ) {
              continue;
            }
            const arcs = Math.min(effect.maxArcs, Math.floor((t.stats.armorShred + 1e-9) / effect.shredPerArc));
            const shieldPassThrough = 1 - slagShieldDr * (1 - Math.min(1, Math.max(0, t.stats.armorShred)));
            // [Commit 6X / #658 Slice AC Sync] Mirror live src/sim/cardsExpansion.ts:1211-1213,:1353 native scatter optimal-range compensation
            const nativeScatterCloseMult =
              t.delivery === 'breach_scatter' && t.stats.projectileCount > 1
                ? Math.min(2.875, 1 + (Math.round(t.stats.projectileCount) - 1) * 0.46875)
                : 1;
            const beT2 = calcDiscrete60HzBreakEven(
              t.stats.fireRate,
              t.stats.projectileCount,
              arcs,
              shieldPassThrough,
              THROTTLE_TIERS[2].fireRateMult,
              nativeScatterCloseMult,
            );
            const beT3 = calcDiscrete60HzBreakEven(
              t.stats.fireRate,
              t.stats.projectileCount,
              arcs,
              shieldPassThrough,
              THROTTLE_TIERS[3].fireRateMult,
              nativeScatterCloseMult,
            );
            const worstBe = Math.max(beT2, beT3);
            if (worstBe > 0.65 + 1e-9) {
              errors.push(
                `${cardContext}[shred_resonance_arc]: turret[${t.id}] 60Hz discrete break-even hard-target share (${(worstBe * 100).toFixed(1)}%) exceeds 65% hard trap ceiling (add to excludedTurrets)`,
              );
            } else if (worstBe > 0.3 + 1e-9) {
              const pctLabel =
                beT3 > beT2 + 1e-4
                  ? `${(beT2 * 100).toFixed(1)}%/${(beT3 * 100).toFixed(1)}%`
                  : `${(beT2 * 100).toFixed(1)}%`;
              trapTurrets.push(`${t.id}(${pctLabel})`);
            }
          }
          if (trapTurrets.length > 0) {
            warnings.push(
              `${cardContext}[shred_resonance_arc]: 60Hz discrete break-even hard-target share exceeds 30% (vs ~23.5% T5-T20 hard HP) on [${trapTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: validSoftTax };
      }

      case 'emergency_bulkhead_last_stand': {
        const validHpTax =
          isFiniteNum(effect.maxHpMultiplier) &&
          effect.maxHpMultiplier >= 0.65 - 1e-9 &&
          effect.maxHpMultiplier <= 0.92 + 1e-9;
        if (!validHpTax) {
          errors.push(`${cardContext}[emergency_bulkhead_last_stand]: maxHpMultiplier must be in [0.65, 0.92]`);
        }
        if (
          !isFiniteNum(effect.invulnDurationSec) ||
          effect.invulnDurationSec < 0.8 - 1e-9 ||
          effect.invulnDurationSec > 3.5 + 1e-9
        ) {
          errors.push(`${cardContext}[emergency_bulkhead_last_stand]: invulnDurationSec must be in [0.80, 3.50]`);
        }
        if (
          !isFiniteNum(effect.fireRateBoostMultiplier) ||
          effect.fireRateBoostMultiplier < 1.0 - 1e-9 ||
          effect.fireRateBoostMultiplier > 1.8 + 1e-9
        ) {
          errors.push(`${cardContext}[emergency_bulkhead_last_stand]: fireRateBoostMultiplier must be in [1.0, 1.80]`);
        }
        const validCoolTax =
          isFiniteNum(effect.postTriggerCoolMultiplier) &&
          effect.postTriggerCoolMultiplier >= 0.4 - 1e-9 &&
          effect.postTriggerCoolMultiplier <= 0.85 + 1e-9;
        if (!validCoolTax) {
          errors.push(
            `${cardContext}[emergency_bulkhead_last_stand]: postTriggerCoolMultiplier must be in [0.40, 0.85]`,
          );
        }
        if (
          effect.minHullLossRatioOnTrigger !== undefined &&
          (!isFiniteNum(effect.minHullLossRatioOnTrigger) ||
            effect.minHullLossRatioOnTrigger < 0 - 1e-9 ||
            effect.minHullLossRatioOnTrigger > 0.5 + 1e-9)
        ) {
          errors.push(
            `${cardContext}[emergency_bulkhead_last_stand]: minHullLossRatioOnTrigger must be in [0, 0.50] when specified`,
          );
        }
        return { hasDownside: validHpTax && validCoolTax };
      }

      // --- Batch 4B-1 / 4B-2 / 4A-1 Expansion Effects (Commit 6E, 50->60 Unlock) ---
      case 'volatile_ashfall_tide': {
        if (
          !isFiniteNum(effect.everyNthSpawn) ||
          !Number.isInteger(effect.everyNthSpawn) ||
          effect.everyNthSpawn < 3 ||
          effect.everyNthSpawn > 15
        ) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: everyNthSpawn must be an integer in [3, 15]`);
        }
        const validHp = isFiniteNum(effect.hpMultiplier) && effect.hpMultiplier >= 1.1 - 1e-9 && effect.hpMultiplier <= 2.0 + 1e-9;
        if (!validHp) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: hpMultiplier must be in [1.10, 2.0]`);
        }
        const validSpeed =
          isFiniteNum(effect.speedMultiplier) && effect.speedMultiplier >= 1.05 - 1e-9 && effect.speedMultiplier <= 1.5 + 1e-9;
        if (!validSpeed) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: speedMultiplier must be in [1.05, 1.50]`);
        }
        if (
          !isFiniteNum(effect.safeDistanceRoadUnits) ||
          effect.safeDistanceRoadUnits < 80 - 1e-9 ||
          effect.safeDistanceRoadUnits > 260 + 1e-9
        ) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: safeDistanceRoadUnits must be in [80, 260]`);
        }
        if (
          !isFiniteNum(effect.blastRadiusRoadUnits) ||
          effect.blastRadiusRoadUnits < 40 - 1e-9 ||
          effect.blastRadiusRoadUnits > 150 + 1e-9
        ) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: blastRadiusRoadUnits must be in [40, 150]`);
        }
        if (!isFiniteNum(effect.blastDamage) || effect.blastDamage <= 0 || effect.blastDamage > 120 + 1e-9) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: blastDamage must be in (0, 120]`);
        }
        if (!isFiniteNum(effect.blastArmorShred) || effect.blastArmorShred < 0 || effect.blastArmorShred > 0.7 + 1e-9) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: blastArmorShred must be in [0, 0.70]`);
        }
        const validNearDmg =
          isFiniteNum(effect.nearBlastTurretDamage) &&
          effect.nearBlastTurretDamage >= 12 - 1e-9 &&
          effect.nearBlastTurretDamage <= 60 + 1e-9;
        if (!validNearDmg) {
          errors.push(`${cardContext}[volatile_ashfall_tide]: nearBlastTurretDamage must be in [12, 60]`);
        }
        for (const t of bundle.turrets) {
          if (t.delivery === 'breach_scatter' && !excludedSet.has(t.id)) {
            errors.push(
              `${cardContext}[volatile_ashfall_tide]: must exclude close-range breach_scatter turret "${t.id}" (unavoidable self-detonation inside safeDistanceRoadUnits)`,
            );
          }
        }
        // [Commit 7K / R88-4] Monitor ambiguous #41 breach copy ("或触线引爆") obscuring additive contactDamage + nearBlastTurretDamage (src/data/cardsExpansion.ts:312,1944; src/sim/engine.ts:23728-23785)
        const volCardObj = (bundle.expansionCards ?? []).find(
          (c) => c !== null && typeof c === 'object' && c.id === cardId,
        );
        const volSummary =
          typeof volCardObj?.ruleHook?.ruleChangeSummary === 'string'
            ? volCardObj.ruleHook.ruleChangeSummary
            : '';
        if (volSummary.includes('或触线引爆') && !volSummary.includes('叠加') && !volSummary.includes('额外')) {
          warnings.push(
            `${cardContext}[volatile_ashfall_tide]: ruleChangeSummary ("或触线引爆") obscures additive contactDamage + ${effect.nearBlastTurretDamage} blast across two turret hits on breach (src/data/cardsExpansion.ts:312,1944; src/sim/engine.ts:23728-23785)`,
          );
        }
        return { hasDownside: validHp && validSpeed && validNearDmg };
      }

      case 'storm_pylon_surge_tide': {
        const validExtra =
          isFiniteNum(effect.extraSpittersPerTide) &&
          Number.isInteger(effect.extraSpittersPerTide) &&
          effect.extraSpittersPerTide >= 1 &&
          effect.extraSpittersPerTide <= 6;
        if (!validExtra) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: extraSpittersPerTide must be an integer in [1, 6]`);
        }
        if (
          !isFiniteNum(effect.minExtraTide) ||
          !Number.isInteger(effect.minExtraTide) ||
          effect.minExtraTide < 1 ||
          effect.minExtraTide > 10
        ) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: minExtraTide must be an integer in [1, 10]`);
        }
        const validRangeBonus =
          isFiniteNum(effect.spitterRangeBonusRoadUnits) &&
          effect.spitterRangeBonusRoadUnits >= 15 - 1e-9 &&
          effect.spitterRangeBonusRoadUnits <= 120 + 1e-9;
        if (!validRangeBonus) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: spitterRangeBonusRoadUnits must be in [15, 120]`);
        }
        if (
          !isFiniteNum(effect.chainMaxHops) ||
          !Number.isInteger(effect.chainMaxHops) ||
          effect.chainMaxHops < 1 ||
          effect.chainMaxHops > 6
        ) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: chainMaxHops must be an integer in [1, 6]`);
        }
        if (!isFiniteNum(effect.chainDamage) || effect.chainDamage <= 0 || effect.chainDamage > 80 + 1e-9) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: chainDamage must be in (0, 80]`);
        }
        if (!isFiniteNum(effect.chainArmorShred) || effect.chainArmorShred < 0 || effect.chainArmorShred > 0.7 + 1e-9) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: chainArmorShred must be in [0, 0.70]`);
        }
        if (!isFiniteNum(effect.heatVentOnKill) || effect.heatVentOnKill < 0 || effect.heatVentOnKill > 20 + 1e-9) {
          errors.push(`${cardContext}[storm_pylon_surge_tide]: heatVentOnKill must be in [0, 20]`);
        }
        for (const t of bundle.turrets) {
          if (t.delivery === 'breach_scatter' && !excludedSet.has(t.id)) {
            errors.push(
              `${cardContext}[storm_pylon_surge_tide]: must exclude close-range breach_scatter turret "${t.id}" (cannot contest long-range boosted spitters)`,
            );
          }
        }
        // [Commit 7L / R90-5] Monitor undisclosed #799 Core Slice BB shared #02 9.2/s cap & #787 BA #22/#26 lock-cool suppression (src/sim/cardsExpansion.ts:11882-11912)
        if (isFiniteNum(effect.heatVentOnKill) && effect.heatVentOnKill > 0) {
          const cardObj48 = (bundle.expansionCards ?? []).find((c) => c !== null && c !== undefined && c.id === cardId);
          const rc48 = cardObj48?.ruleHook?.ruleChangeSummary;
          if (typeof rc48 === 'string' && (!rc48.includes('锁冷') || !rc48.includes('共享'))) {
            warnings.push(
              `${cardContext}[storm_pylon_surge_tide]: ruleChangeSummary omits shared #02 9.2/s kill-vent budget cap and #22/#26 lock-cool suppression (src/data/cardsExpansion.ts:1963; src/sim/cardsExpansion.ts:11882-11912)`,
            );
          }
        }
        return { hasDownside: validExtra && validRangeBonus };
      }

      case 'thermal_shield_capacitor': {
        const validStart =
          isFiniteNum(effect.tideStartShield) && effect.tideStartShield >= 10 - 1e-9 && effect.tideStartShield <= 45 + 1e-9;
        if (!validStart) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: tideStartShield must be in [10, 45]`);
        }
        if (
          !isFiniteNum(effect.periodicIntervalSec) ||
          effect.periodicIntervalSec < 5.0 - 1e-9 ||
          effect.periodicIntervalSec > 25.0 + 1e-9
        ) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: periodicIntervalSec must be in [5.0, 25.0]`);
        }
        const validGrant =
          isFiniteNum(effect.periodicShieldGrant) &&
          effect.periodicShieldGrant >= 4 - 1e-9 &&
          effect.periodicShieldGrant <= 20 + 1e-9;
        if (!validGrant) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: periodicShieldGrant must be in [4, 20]`);
        }
        const validCap =
          isFiniteNum(effect.shieldCap) &&
          effect.shieldCap >= (validStart ? effect.tideStartShield : 10) - 1e-9 &&
          effect.shieldCap <= 80 + 1e-9;
        if (!validCap) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: shieldCap must be in [tideStartShield, 80]`);
        }
        if (
          !isFiniteNum(effect.lockReductionSecPerShield) ||
          effect.lockReductionSecPerShield <= 0 ||
          effect.lockReductionSecPerShield > 0.08 + 1e-9
        ) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: lockReductionSecPerShield must be in (0, 0.08]`);
        }
        if (
          !isFiniteNum(effect.cancelOverheatThreshold) ||
          (validStart && effect.cancelOverheatThreshold <= effect.tideStartShield + 1e-9) ||
          (validCap && effect.cancelOverheatThreshold > effect.shieldCap + 1e-9)
        ) {
          errors.push(
            `${cardContext}[thermal_shield_capacitor]: cancelOverheatThreshold must be strictly > tideStartShield and <= shieldCap (prevents instant tide-start overheat buyout)`,
          );
        }
        if (
          !isFiniteNum(effect.cancelHeatResetRatio) ||
          effect.cancelHeatResetRatio < 0.35 - 1e-9 ||
          effect.cancelHeatResetRatio > 0.85 + 1e-9
        ) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: cancelHeatResetRatio must be in [0.35, 0.85]`);
        }
        const validCoolTax =
          isFiniteNum(effect.passiveCoolMultiplier) &&
          effect.passiveCoolMultiplier >= 0.55 - 1e-9 &&
          effect.passiveCoolMultiplier <= 0.92 + 1e-9;
        if (!validCoolTax) {
          errors.push(`${cardContext}[thermal_shield_capacitor]: passiveCoolMultiplier must be in [0.55, 0.92]`);
        }
        if (
          effect.maxBarrierRegenPerTide === undefined ||
          !isFiniteNum(effect.maxBarrierRegenPerTide) ||
          !Number.isInteger(effect.maxBarrierRegenPerTide) ||
          effect.maxBarrierRegenPerTide < (validGrant ? effect.periodicShieldGrant : 4) ||
          effect.maxBarrierRegenPerTide > 45
        ) {
          errors.push(
            `${cardContext}[thermal_shield_capacitor]: maxBarrierRegenPerTide must be an explicit integer in [periodicShieldGrant, 45]`,
          );
        }
        if (
          effect.maxOverheatCancelsPerTide === undefined ||
          !isFiniteNum(effect.maxOverheatCancelsPerTide) ||
          !Number.isInteger(effect.maxOverheatCancelsPerTide) ||
          effect.maxOverheatCancelsPerTide < 1 ||
          effect.maxOverheatCancelsPerTide > 3
        ) {
          errors.push(
            `${cardContext}[thermal_shield_capacitor]: maxOverheatCancelsPerTide must be an explicit integer in [1, 3]`,
          );
        } else if (
          effect.maxOverheatCancelsPerTide >= 2 &&
          effect.maxBarrierRegenPerTide !== undefined &&
          isFiniteNum(effect.maxBarrierRegenPerTide) &&
          isFiniteNum(effect.shieldCap) &&
          isFiniteNum(effect.cancelOverheatThreshold) &&
          effect.shieldCap + effect.maxBarrierRegenPerTide <
            effect.maxOverheatCancelsPerTide * effect.cancelOverheatThreshold - 1e-9
        ) {
          // [Commit 6E / R50-7 -> Commit 6H / #481 Sync] Live threshold-only buyout preserves excess barrier (available - threshold);
          // flag when full-cap + full-tide regen still cannot reach maxOverheatCancelsPerTide * cancelOverheatThreshold
          warnings.push(
            `${cardContext}[thermal_shield_capacitor]: maxOverheatCancelsPerTide=${effect.maxOverheatCancelsPerTide} is unreachable under threshold-only spend (shieldCap ${effect.shieldCap} + maxBarrierRegenPerTide ${effect.maxBarrierRegenPerTide} < ${effect.maxOverheatCancelsPerTide} * ${effect.cancelOverheatThreshold})`,
          );
        }
        if (!isNonEmptyString(cardPolicy.exclusiveGroup)) {
          errors.push(
            `${cardContext}[thermal_shield_capacitor]: draftPolicy.exclusiveGroup must be set to prevent stacking overheat-stance overrides`,
          );
        }
        return { hasDownside: validCoolTax };
      }

      case 'thermal_sink_tower_deploy': {
        const validMaxHeat =
          isFiniteNum(effect.maxHeatMultiplier) &&
          effect.maxHeatMultiplier >= 0.7 - 1e-9 &&
          effect.maxHeatMultiplier <= 0.92 + 1e-9;
        if (!validMaxHeat) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: maxHeatMultiplier must be in [0.70, 0.92]`);
        }
        if (
          !isFiniteNum(effect.heatThresholdRatio) ||
          effect.heatThresholdRatio < 0.5 - 1e-9 ||
          effect.heatThresholdRatio > 0.88 + 1e-9
        ) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: heatThresholdRatio must be in [0.50, 0.88]`);
        }
        const validCd = isFiniteNum(effect.cooldownSec) && effect.cooldownSec >= 4.0 - 1e-9 && effect.cooldownSec <= 20.0 + 1e-9;
        if (!validCd) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: cooldownSec must be in [4.0, 20.0]`);
        }
        if (
          !isFiniteNum(effect.deployDistanceRoadUnits) ||
          effect.deployDistanceRoadUnits < 120 - 1e-9 ||
          effect.deployDistanceRoadUnits > 480 + 1e-9 ||
          effect.deployDistanceRoadUnits >= ROAD_LENGTH
        ) {
          errors.push(
            `${cardContext}[thermal_sink_tower_deploy]: deployDistanceRoadUnits must be in [120, min(480, ${ROAD_LENGTH}))`,
          );
        }
        const validLife =
          isFiniteNum(effect.lifetimeSec) && effect.lifetimeSec >= 4.0 - 1e-9 && effect.lifetimeSec <= 20.0 + 1e-9;
        if (!validLife) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: lifetimeSec must be in [4.0, 20.0]`);
        } else if (validCd && effect.lifetimeSec / effect.cooldownSec > 2.0 + 1e-9) {
          errors.push(
            `${cardContext}[thermal_sink_tower_deploy]: lifetimeSec / cooldownSec (${(effect.lifetimeSec / effect.cooldownSec).toFixed(2)}) must be <= 2.0`,
          );
        }
        const validTowers =
          isFiniteNum(effect.maxActiveTowers) &&
          Number.isInteger(effect.maxActiveTowers) &&
          effect.maxActiveTowers >= 1 &&
          effect.maxActiveTowers <= 3;
        if (!validTowers) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: maxActiveTowers must be an integer in [1, 3]`);
        }
        const validBonusCool =
          isFiniteNum(effect.bonusCoolPerSecPerTower) &&
          effect.bonusCoolPerSecPerTower > 0 &&
          effect.bonusCoolPerSecPerTower <= 3.0 + 1e-9;
        if (!validBonusCool) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: bonusCoolPerSecPerTower must be in (0, 3.0]`);
        } else if (validTowers) {
          // Mirror live src/sim/cardsExpansion.ts:10103: first tower 1.0x, each subsequent tower 0.5x
          const peakCool = effect.bonusCoolPerSecPerTower * (1 + 0.5 * (effect.maxActiveTowers - 1));
          if (peakCool > 3.0 + 1e-9) {
            errors.push(
              `${cardContext}[thermal_sink_tower_deploy]: peak diminishing tower cooling (${peakCool.toFixed(2)}/s) must be <= 3.0/s`,
            );
          }
        }
        if (
          !isFiniteNum(effect.auraRadiusRoadUnits) ||
          effect.auraRadiusRoadUnits < 40 - 1e-9 ||
          effect.auraRadiusRoadUnits > 160 + 1e-9
        ) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: auraRadiusRoadUnits must be in [40, 160]`);
        }
        if (!isFiniteNum(effect.auraDps) || effect.auraDps <= 0 || effect.auraDps > 35 + 1e-9) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: auraDps must be in (0, 35]`);
        } else if (validTowers && effect.auraDps * effect.maxActiveTowers > 50 + 1e-9) {
          errors.push(
            `${cardContext}[thermal_sink_tower_deploy]: auraDps * maxActiveTowers (${(effect.auraDps * effect.maxActiveTowers).toFixed(1)}) must be <= 50`,
          );
        }
        if (!isFiniteNum(effect.auraArmorShred) || effect.auraArmorShred < 0 || effect.auraArmorShred > 0.6 + 1e-9) {
          errors.push(`${cardContext}[thermal_sink_tower_deploy]: auraArmorShred must be in [0, 0.60]`);
        }
        return { hasDownside: validMaxHeat };
      }

      case 'gravity_barricade_rig': {
        const validVit =
          isFiniteNum(effect.enemyVitalityMultiplier) &&
          effect.enemyVitalityMultiplier >= 1.03 - 1e-9 &&
          effect.enemyVitalityMultiplier <= 1.35 + 1e-9;
        if (!validVit) {
          errors.push(`${cardContext}[gravity_barricade_rig]: enemyVitalityMultiplier must be in [1.03, 1.35]`);
        }
        if (!isFiniteNum(effect.barricadeHp) || effect.barricadeHp < 40 - 1e-9 || effect.barricadeHp > 180 + 1e-9) {
          errors.push(`${cardContext}[gravity_barricade_rig]: barricadeHp must be in [40, 180]`);
        }
        if (
          !isFiniteNum(effect.barricadeRadiusPx) ||
          effect.barricadeRadiusPx < 10 - 1e-9 ||
          effect.barricadeRadiusPx > 32 + 1e-9
        ) {
          errors.push(`${cardContext}[gravity_barricade_rig]: barricadeRadiusPx must be in [10, 32]`);
        }
        if (
          !isFiniteNum(effect.slowRadiusRoadUnits) ||
          effect.slowRadiusRoadUnits < 60 - 1e-9 ||
          effect.slowRadiusRoadUnits > 200 + 1e-9
        ) {
          errors.push(`${cardContext}[gravity_barricade_rig]: slowRadiusRoadUnits must be in [60, 200]`);
        }
        if (
          !isFiniteNum(effect.slowSpeedMultiplier) ||
          effect.slowSpeedMultiplier < 0.35 - 1e-9 ||
          effect.slowSpeedMultiplier > 0.85 + 1e-9
        ) {
          errors.push(`${cardContext}[gravity_barricade_rig]: slowSpeedMultiplier must be in [0.35, 0.85]`);
        }
        if (
          !isFiniteNum(effect.pullSpeedPxPerSec) ||
          effect.pullSpeedPxPerSec < 20 - 1e-9 ||
          effect.pullSpeedPxPerSec > 120 + 1e-9
        ) {
          errors.push(`${cardContext}[gravity_barricade_rig]: pullSpeedPxPerSec must be in [20, 120]`);
        }
        if (
          !isFiniteNum(effect.blastRadiusRoadUnits) ||
          effect.blastRadiusRoadUnits < 50 - 1e-9 ||
          effect.blastRadiusRoadUnits > 160 + 1e-9
        ) {
          errors.push(`${cardContext}[gravity_barricade_rig]: blastRadiusRoadUnits must be in [50, 160]`);
        }
        if (!isFiniteNum(effect.blastDamage) || effect.blastDamage <= 0 || effect.blastDamage > 220 + 1e-9) {
          errors.push(`${cardContext}[gravity_barricade_rig]: blastDamage must be in (0, 220]`);
        }
        if (!isFiniteNum(effect.blastArmorShred) || effect.blastArmorShred < 0 || effect.blastArmorShred > 0.7 + 1e-9) {
          errors.push(`${cardContext}[gravity_barricade_rig]: blastArmorShred must be in [0, 0.70]`);
        }
        if (!isFiniteNum(effect.rebuildSec) || effect.rebuildSec < 5.0 - 1e-9 || effect.rebuildSec > 25.0 + 1e-9) {
          errors.push(`${cardContext}[gravity_barricade_rig]: rebuildSec must be in [5.0, 25.0]`);
        }
        for (const t of bundle.turrets) {
          if (t.delivery === 'breach_scatter' && !excludedSet.has(t.id)) {
            errors.push(
              `${cardContext}[gravity_barricade_rig]: must exclude close-range breach_scatter turret "${t.id}" (barricade stalls targets at mid-road falloff)`,
            );
          }
        }
        if (!STATUS_SOURCE_EFFECT_KINDS.has('gravity_barricade_rig')) {
          errors.push(
            `${cardContext}[gravity_barricade_rig]: must be registered in STATUS_SOURCE_EFFECT_KINDS (src/data/draft.ts)`,
          );
        }
        if (BURN_SOURCE_EFFECT_KINDS.has('gravity_barricade_rig')) {
          errors.push(
            `${cardContext}[gravity_barricade_rig]: must NOT be in BURN_SOURCE_EFFECT_KINDS`,
          );
        }
        // [Commit 6I / R57-CARDS-1] Downside-adequacy monitor: full-width passive slow + >=100 AoE blast at < +8% enemy vitality
        if (
          validVit &&
          isFiniteNum(effect.slowRadiusRoadUnits) &&
          isFiniteNum(effect.blastDamage) &&
          effect.slowRadiusRoadUnits * 0.75 * 4 >= 440 - 1e-9 &&
          effect.blastDamage >= 100 - 1e-9 &&
          effect.enemyVitalityMultiplier < 1.08 - 1e-9
        ) {
          warnings.push(
            `${cardContext}[gravity_barricade_rig]: downside appears underpriced — 2 barricades cover 100% of highway width with passive slow (${(effect.slowRadiusRoadUnits * 0.75).toFixed(1)}px radius) + ${effect.blastDamage} AoE blast for only +${((effect.enemyVitalityMultiplier - 1) * 100).toFixed(1)}% enemy vitality (< 8%)`,
          );
        }
        return { hasDownside: validVit };
      }

      case 'kiln_draft_bellows_tide': {
        const validInterval =
          isFiniteNum(effect.intervalSec) && effect.intervalSec >= 5.0 - 1e-9 && effect.intervalSec <= 25.0 + 1e-9;
        if (!validInterval) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: intervalSec must be in [5.0, 25.0]`);
        }
        const validDur =
          isFiniteNum(effect.durationSec) && effect.durationSec >= 2.0 - 1e-9 && effect.durationSec <= 10.0 + 1e-9;
        if (!validDur) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: durationSec must be in [2.0, 10.0]`);
        } else if (validInterval && effect.durationSec / (effect.intervalSec + effect.durationSec) > 0.5 + 1e-9) {
          errors.push(
            `${cardContext}[kiln_draft_bellows_tide]: active wind duty (${((effect.durationSec / (effect.intervalSec + effect.durationSec)) * 100).toFixed(1)}%) must be <= 50%`,
          );
        }
        const validHeat =
          isFiniteNum(effect.forcedHeatPerSec) &&
          effect.forcedHeatPerSec >= 3.0 - 1e-9 &&
          effect.forcedHeatPerSec <= 15.0 + 1e-9;
        if (!validHeat) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: forcedHeatPerSec must be in [3.0, 15.0]`);
        }
        const validSpeed =
          isFiniteNum(effect.enemySpeedMultiplier) &&
          effect.enemySpeedMultiplier >= 1.04 - 1e-9 &&
          effect.enemySpeedMultiplier <= 1.3 + 1e-9;
        if (!validSpeed) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: enemySpeedMultiplier must be in [1.04, 1.30]`);
        }
        if (
          !isFiniteNum(effect.burnDurationSec) ||
          effect.burnDurationSec < 1.0 - 1e-9 ||
          effect.burnDurationSec > 5.0 + 1e-9
        ) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: burnDurationSec must be in [1.0, 5.0]`);
        }
        if (!isFiniteNum(effect.burnDps) || effect.burnDps <= 0 || effect.burnDps > 60 + 1e-9) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: burnDps must be in (0, 60]`);
        }
        if (!isFiniteNum(effect.burnArmorShred) || effect.burnArmorShred < 0 || effect.burnArmorShred > 0.7 + 1e-9) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: burnArmorShred must be in [0, 0.70]`);
        }
        if (
          !isFiniteNum(effect.critMultiplierBonus) ||
          effect.critMultiplierBonus <= 0 ||
          effect.critMultiplierBonus > 1.0 + 1e-9
        ) {
          errors.push(`${cardContext}[kiln_draft_bellows_tide]: critMultiplierBonus must be in (0, 1.0]`);
        }
        if (!STATUS_SOURCE_EFFECT_KINDS.has('kiln_draft_bellows_tide')) {
          errors.push(
            `${cardContext}[kiln_draft_bellows_tide]: must be registered in STATUS_SOURCE_EFFECT_KINDS (src/data/draft.ts)`,
          );
        }
        if (BURN_SOURCE_EFFECT_KINDS.has('kiln_draft_bellows_tide')) {
          errors.push(
            `${cardContext}[kiln_draft_bellows_tide]: must NOT be in BURN_SOURCE_EFFECT_KINDS (wind burn does not spawn ground burn zones for #37)`,
          );
        }
        // [Commit 6H / R55-4] Flat wind-burn payload vs single-pellet base/far damage ratio monitor
        if (isFiniteNum(effect.burnDps) && effect.burnDps > 0 && isFiniteNum(effect.burnDurationSec) && effect.burnDurationSec > 0) {
          const totalFlatBurn = effect.burnDps * effect.burnDurationSec;
          const highRatioTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (excludedSet.has(t.id) || !isFiniteNum(t.stats.damage) || t.stats.damage <= 0) continue;
            const farMult = isFiniteNum(t.stats.farRangeDamageMult) && t.stats.farRangeDamageMult > 0 ? t.stats.farRangeDamageMult : 1;
            const minSingleHitDmg = t.stats.damage * Math.min(1, farMult);
            const ratio = totalFlatBurn / minSingleHitDmg;
            if (ratio > 5.0 + 1e-9) {
              highRatioTurrets.push(`${t.id}(${ratio.toFixed(1)}x)`);
            }
          }
          if (highRatioTurrets.length > 0) {
            warnings.push(
              `${cardContext}[kiln_draft_bellows_tide]: flat burn payload (${totalFlatBurn.toFixed(0)} dmg) exceeds 5.0x single-pellet hit damage on [${highRatioTurrets.join(', ')}]`,
            );
          }
        }
        // [Commit 6V / R72-2] Boss-exempt cycle DPS monitor (Boss ignores enemySpeedMultiplier, receiving wind burn + critMult uptime)
        if (
          validInterval &&
          validDur &&
          isFiniteNum(effect.burnDps) &&
          effect.burnDps > 0 &&
          isFiniteNum(effect.burnDurationSec) &&
          effect.burnDurationSec > 0 &&
          isFiniteNum(effect.critMultiplierBonus) &&
          effect.critMultiplierBonus > 0
        ) {
          const cycleSec27 = effect.intervalSec + effect.durationSec;
          const windDuty27 = effect.durationSec / cycleSec27;
          const burnUptime27 = Math.min(1, (effect.durationSec + effect.burnDurationSec) / cycleSec27);
          const bossCycleTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              excludedSet.has(t.id) ||
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0 ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.critChance) ||
              !isFiniteNum(t.stats.critMultiplier)
            ) {
              continue;
            }
            const critChance27 = Math.min(1, Math.max(0, t.stats.critChance));
            const baseCritEv = 1 + critChance27 * Math.max(0, t.stats.critMultiplier - 1);
            const windCritEv = 1 + critChance27 * Math.max(0, Math.min(2.5, t.stats.critMultiplier + effect.critMultiplierBonus) - 1);
            const critGain = baseCritEv > 1e-9 ? windDuty27 * (windCritEv / baseCritEv - 1) : 0;
            const baseDps = t.stats.damage * t.stats.projectileCount * t.stats.fireRate * baseCritEv;
            if (!(baseDps > 1e-9)) continue;
            const bossCycleRatio = 1 + critGain + (burnUptime27 * effect.burnDps) / baseDps;
            if (bossCycleRatio > 1.1 + 1e-9) {
              bossCycleTurrets.push(`${t.id}(${bossCycleRatio.toFixed(3)}x)`);
            }
          }
          if (bossCycleTurrets.length > 0) {
            warnings.push(
              `${cardContext}[kiln_draft_bellows_tide]: Boss-exempt cycle DPS exceeds 1.10x on [${bossCycleTurrets.join(', ')}]`,
            );
          }
        }
        return { hasDownside: validHeat && validSpeed };
      }

      case 'rail_corridor_protocol_tide': {
        const validLeft = isFiniteNum(effect.leftRailX) && effect.leftRailX >= 70 - 1e-9 && effect.leftRailX <= 470 + 1e-9;
        const validRight =
          isFiniteNum(effect.rightRailX) && effect.rightRailX >= 70 - 1e-9 && effect.rightRailX <= 470 + 1e-9;
        if (!validLeft || !validRight || effect.rightRailX - effect.leftRailX < 80 - 1e-9) {
          errors.push(
            `${cardContext}[rail_corridor_protocol_tide]: leftRailX/rightRailX must be in [70, 470] with rightRailX - leftRailX >= 80`,
          );
        }
        const validJitter =
          isFiniteNum(effect.halfJitterPx) && effect.halfJitterPx >= 4 - 1e-9 && effect.halfJitterPx <= 40 + 1e-9;
        if (!validJitter) {
          errors.push(`${cardContext}[rail_corridor_protocol_tide]: halfJitterPx must be in [4, 40]`);
        } else if (validLeft && validRight && effect.rightRailX - effect.leftRailX - 2 * effect.halfJitterPx < 60 - 1e-9) {
          errors.push(
            `${cardContext}[rail_corridor_protocol_tide]: inner rail gap (rightRailX - leftRailX - 2*halfJitterPx) must be >= 60px`,
          );
        }
        const validBand =
          isFiniteNum(effect.mutualYBandRoadUnits) &&
          effect.mutualYBandRoadUnits >= 25 - 1e-9 &&
          effect.mutualYBandRoadUnits <= 120 + 1e-9;
        if (!validBand) {
          errors.push(`${cardContext}[rail_corridor_protocol_tide]: mutualYBandRoadUnits must be in [25, 120]`);
        }
        const validDr =
          isFiniteNum(effect.mutualDamageReduction) &&
          effect.mutualDamageReduction >= 0.08 - 1e-9 &&
          effect.mutualDamageReduction <= 0.35 + 1e-9;
        if (!validDr) {
          errors.push(`${cardContext}[rail_corridor_protocol_tide]: mutualDamageReduction must be in [0.08, 0.35]`);
        }
        // [Commit 6I / R57-CARDS-1 -> Commit 6N R2-P2-5] Downside-adequacy monitor: tight <=30px rails with <18% conditional mutual DR (dynamic #18 width ratio)
        if (
          validJitter &&
          validDr &&
          2 * effect.halfJitterPx <= 30 + 1e-9 &&
          effect.mutualDamageReduction < 0.18 - 1e-9
        ) {
          let choke18WidthMult = 0.56;
          for (const baseCard of bundle.cards) {
            for (const baseEff of baseCard.ruleHook?.effects ?? []) {
              if (
                baseEff !== null &&
                typeof baseEff === 'object' &&
                baseEff.kind === 'corridor_chokepoint_compression' &&
                isFiniteNum(baseEff.spawnWidthMultiplier) &&
                baseEff.spawnWidthMultiplier > 0
              ) {
                choke18WidthMult = baseEff.spawnWidthMultiplier;
                break;
              }
            }
          }
          const choke18ApproxPx = 416 * choke18WidthMult;
          warnings.push(
            `${cardContext}[rail_corridor_protocol_tide]: downside appears underpriced — ${(2 * effect.halfJitterPx).toFixed(0)}px-wide rails (${(choke18ApproxPx / (2 * effect.halfJitterPx)).toFixed(1)}x tighter than #18) with only ${(effect.mutualDamageReduction * 100).toFixed(1)}% conditional non-Tidebringer DR (< 18%)`,
          );
        }
        return { hasDownside: validBand && validDr };
      }

      case 'shatter_breach_charge': {
        if (
          !isFiniteNum(effect.coneLengthRoadUnits) ||
          effect.coneLengthRoadUnits < 80 - 1e-9 ||
          effect.coneLengthRoadUnits > 320 + 1e-9
        ) {
          errors.push(`${cardContext}[shatter_breach_charge]: coneLengthRoadUnits must be in [80, 320]`);
        }
        if (
          !isFiniteNum(effect.coneHalfAngleDeg) ||
          effect.coneHalfAngleDeg < 15 - 1e-9 ||
          effect.coneHalfAngleDeg > 60 + 1e-9
        ) {
          errors.push(`${cardContext}[shatter_breach_charge]: coneHalfAngleDeg must be in [15, 60]`);
        }
        if (
          !isFiniteNum(effect.shieldDamageRatio) ||
          effect.shieldDamageRatio < 0.5 - 1e-9 ||
          effect.shieldDamageRatio > 2.5 + 1e-9
        ) {
          errors.push(`${cardContext}[shatter_breach_charge]: shieldDamageRatio must be in [0.50, 2.50]`);
        }
        if (!isFiniteNum(effect.maxDamageCap) || effect.maxDamageCap < 80 - 1e-9 || effect.maxDamageCap > 480 + 1e-9) {
          errors.push(`${cardContext}[shatter_breach_charge]: maxDamageCap must be in [80, 480]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.8 + 1e-9) {
          errors.push(`${cardContext}[shatter_breach_charge]: armorShred must be in [0, 0.80]`);
        }
        if (!isFiniteNum(effect.knockbackRoadUnits) || effect.knockbackRoadUnits < 0 || effect.knockbackRoadUnits > 80 + 1e-9) {
          errors.push(`${cardContext}[shatter_breach_charge]: knockbackRoadUnits must be in [0, 80]`);
        }
        const validShieldEff =
          isFiniteNum(effect.shieldDamageEfficiencyMultiplier) &&
          effect.shieldDamageEfficiencyMultiplier >= 0.7 - 1e-9 &&
          effect.shieldDamageEfficiencyMultiplier <= 0.96 + 1e-9;
        if (!validShieldEff) {
          errors.push(`${cardContext}[shatter_breach_charge]: shieldDamageEfficiencyMultiplier must be in [0.70, 0.96]`);
        }
        return { hasDownside: validShieldEff };
      }

      case 'twin_beam_filament': {
        const validWindow = isFiniteNum(effect.windowSec) && effect.windowSec >= 0.5 - 1e-9 && effect.windowSec <= 3.0 + 1e-9;
        if (!validWindow) {
          errors.push(`${cardContext}[twin_beam_filament]: windowSec must be in [0.50, 3.0]`);
        }
        const validMinDist =
          isFiniteNum(effect.minDistanceRoadUnits) &&
          effect.minDistanceRoadUnits >= 20 - 1e-9 &&
          effect.minDistanceRoadUnits <= 120 + 1e-9;
        if (!validMinDist) {
          errors.push(`${cardContext}[twin_beam_filament]: minDistanceRoadUnits must be in [20, 120]`);
        }
        if (
          !isFiniteNum(effect.maxDistanceRoadUnits) ||
          (validMinDist && effect.maxDistanceRoadUnits <= effect.minDistanceRoadUnits + 1e-9) ||
          effect.maxDistanceRoadUnits > 360 + 1e-9
        ) {
          errors.push(`${cardContext}[twin_beam_filament]: maxDistanceRoadUnits must be in (minDistanceRoadUnits, 360]`);
        }
        if (!isFiniteNum(effect.durationSec) || effect.durationSec < 0.6 - 1e-9 || effect.durationSec > 4.0 + 1e-9) {
          errors.push(`${cardContext}[twin_beam_filament]: durationSec must be in [0.60, 4.0]`);
        }
        if (
          !isFiniteNum(effect.maxActive) ||
          !Number.isInteger(effect.maxActive) ||
          effect.maxActive < 1 ||
          effect.maxActive > 4
        ) {
          errors.push(`${cardContext}[twin_beam_filament]: maxActive must be an integer in [1, 4]`);
        }
        if (
          !isFiniteNum(effect.pulseIntervalSec) ||
          effect.pulseIntervalSec < 0.2 - 1e-9 ||
          effect.pulseIntervalSec > 1.5 + 1e-9
        ) {
          errors.push(`${cardContext}[twin_beam_filament]: pulseIntervalSec must be in [0.20, 1.50]`);
        }
        if (!isFiniteNum(effect.pulseDamage) || effect.pulseDamage <= 0 || effect.pulseDamage > 40 + 1e-9) {
          errors.push(`${cardContext}[twin_beam_filament]: pulseDamage must be in (0, 40]`);
        }
        if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 0.6 + 1e-9) {
          errors.push(`${cardContext}[twin_beam_filament]: armorShred must be in [0, 0.60]`);
        }
        if (
          !isFiniteNum(effect.slowSpeedMultiplier) ||
          effect.slowSpeedMultiplier < 0.45 - 1e-9 ||
          effect.slowSpeedMultiplier > 0.95 + 1e-9
        ) {
          errors.push(`${cardContext}[twin_beam_filament]: slowSpeedMultiplier must be in [0.45, 0.95]`);
        }
        const validSameSpot =
          isFiniteNum(effect.sameSpotDamageMultiplier) &&
          effect.sameSpotDamageMultiplier >= 0.55 - 1e-9 &&
          effect.sameSpotDamageMultiplier <= 0.9 + 1e-9;
        if (!validSameSpot) {
          errors.push(`${cardContext}[twin_beam_filament]: sameSpotDamageMultiplier must be in [0.55, 0.90]`);
        }
        for (const t of bundle.turrets) {
          if (t.delivery === 'rapid_stream' && !excludedSet.has(t.id)) {
            errors.push(
              `${cardContext}[twin_beam_filament]: must exclude rapid_stream turret "${t.id}" (high-frequency spread auto-triggers filaments without deliberate sweep)`,
            );
          } else if (
            !excludedSet.has(t.id) &&
            validWindow &&
            isFiniteNum(t.stats.fireRate) &&
            t.stats.fireRate > 0
          ) {
            if (1 / t.stats.fireRate > effect.windowSec + 1e-9) {
              errors.push(
                `${cardContext}[twin_beam_filament]: eligible turret "${t.id}" Tier-1 shot period (${(1 / t.stats.fireRate).toFixed(2)}s) exceeds windowSec (${effect.windowSec}s)`,
              );
            } else {
              // [Commit 6G / R53-3] Monitor Tier-0 throttle cadence reachability (e.g. cinderlob 1/(1.16*0.65)=1.33s > 1.20s)
              const tier0Fr = t.stats.fireRate * THROTTLE_TIERS[0].fireRateMult;
              if (tier0Fr > 0 && 1 / tier0Fr > effect.windowSec + 1e-9) {
                warnings.push(
                  `${cardContext}[twin_beam_filament]: eligible turret ${t.id}(${(1 / tier0Fr).toFixed(2)}s) Tier-0 shot period exceeds windowSec (${effect.windowSec}s)`,
                );
              }
            }
          }
        }
        if (!STATUS_SOURCE_EFFECT_KINDS.has('twin_beam_filament')) {
          errors.push(
            `${cardContext}[twin_beam_filament]: must be registered in STATUS_SOURCE_EFFECT_KINDS (src/data/draft.ts)`,
          );
        }
        if (BURN_SOURCE_EFFECT_KINDS.has('twin_beam_filament')) {
          errors.push(
            `${cardContext}[twin_beam_filament]: must NOT be in BURN_SOURCE_EFFECT_KINDS (electric slow filament does not spawn burn zones)`,
          );
        }
        // [Commit 6V / R70-4 -> Commit 6X / #654 Slice AA Sync] 2-target flat DoT DPS domination (>1.25x) monitor
        // (#654 Core Slice AA R5 resolved breach_scatter volley index-0 self-sabotage via aim-center anchoring)
        if (
          isFiniteNum(effect.pulseDamage) &&
          effect.pulseDamage > 0 &&
          isFiniteNum(effect.pulseIntervalSec) &&
          effect.pulseIntervalSec > 0
        ) {
          const twoTargetDotDps = (2 * effect.pulseDamage) / effect.pulseIntervalSec;
          const highDotTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (excludedSet.has(t.id)) continue;
            if (
              !isFiniteNum(t.stats.damage) ||
              t.stats.damage <= 0 ||
              !isFiniteNum(t.stats.projectileCount) ||
              t.stats.projectileCount <= 0 ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0
            ) {
              continue;
            }
            const critEv =
              isFiniteNum(t.stats.critChance) && isFiniteNum(t.stats.critMultiplier)
                ? 1 + Math.min(1, Math.max(0, t.stats.critChance)) * Math.max(0, t.stats.critMultiplier - 1)
                : 1;
            const baseDps = t.stats.damage * t.stats.projectileCount * t.stats.fireRate * critEv;
            const twoTargetRatio = 1 + twoTargetDotDps / baseDps;
            if (twoTargetRatio > 1.25 + 1e-9) {
              highDotTurrets.push(`${t.id}(2t=${twoTargetRatio.toFixed(2)}x)`);
            }
          }
          if (highDotTurrets.length > 0) {
            warnings.push(
              `${cardContext}[twin_beam_filament]: flat DoT monitor — 2-target DPS (${twoTargetDotDps.toFixed(1)} flat DPS) > 1.25x on [${highDotTurrets.join(', ')}]`,
            );
          }
        }
        // [Commit 7B / #705 Core Slice AJ Sync] R76-3 resolved: delayed_mortar now anchors twin-beam filaments on pre-sweep target center (no solo-Boss same-spot bypass)
        // [Commit 7H / Core Slice AS Sync] R81-1 retired: computeTwinBeamSameSpotDamageMultExpansion (cardsExpansion.ts:13352-13507) now reuses committed volley verdict across multi-pierce.
        return { hasDownside: validSameSpot };
      }

      case 'slag_plate_converter': {
        if (
          !isFiniteNum(effect.conversionMultiplier) ||
          effect.conversionMultiplier < 1.1 - 1e-9 ||
          effect.conversionMultiplier > 2.5 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_plate_converter]: conversionMultiplier must be in [1.10, 2.50]`);
        }
        if (
          !isFiniteNum(effect.barrierCapMaxHpRatio) ||
          effect.barrierCapMaxHpRatio < 0.35 - 1e-9 ||
          effect.barrierCapMaxHpRatio > 0.9 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_plate_converter]: barrierCapMaxHpRatio must be in [0.35, 0.90]`);
        }
        if (
          !isFiniteNum(effect.maxBarrierPerTide) ||
          !Number.isInteger(effect.maxBarrierPerTide) ||
          effect.maxBarrierPerTide < 18 ||
          effect.maxBarrierPerTide > 60
        ) {
          errors.push(`${cardContext}[slag_plate_converter]: maxBarrierPerTide must be an integer in [18, 60]`);
        }
        if (
          !isFiniteNum(effect.shieldedCoolMultiplier) ||
          effect.shieldedCoolMultiplier < 1.0 - 1e-9 ||
          effect.shieldedCoolMultiplier > 1.15 + 1e-9
        ) {
          errors.push(`${cardContext}[slag_plate_converter]: shieldedCoolMultiplier must be in [1.0, 1.15]`);
        }
        const validTuningHeal =
          isFiniteNum(effect.tuningHealMultiplier) &&
          effect.tuningHealMultiplier >= 0.2 - 1e-9 &&
          effect.tuningHealMultiplier <= 0.75 + 1e-9;
        if (!validTuningHeal) {
          errors.push(`${cardContext}[slag_plate_converter]: tuningHealMultiplier must be in [0.20, 0.75]`);
        }
        if (!isNonEmptyString(cardPolicy.exclusiveGroup)) {
          errors.push(
            `${cardContext}[slag_plate_converter]: draftPolicy.exclusiveGroup must be set to prevent stacking hull-repair overrides`,
          );
        }
        return { hasDownside: validTuningHeal };
      }

      default: {
        const _exhaustive: never = effect;
        const rawKind =
          typeof _exhaustive === 'object' && _exhaustive !== null
            ? (_exhaustive as { readonly kind?: unknown }).kind
            : undefined;
        errors.push(`${cardContext}: unrecognized expansion effect kind "${String(rawKind)}"`);
        return { hasDownside: false };
      }
    }
  };

  const expansionCardMap = new Map<string, AnyExpansionUpgradeCardDef>();
  const tuningIdSet = new Set<string>((bundle.tunings ?? []).map((t) => t.id));
  if (bundle.expansionCards !== undefined) {
    const seenExpEffectKinds = new Map<string, string>();
    const seenExpFingerprints = new Map<string, string>();
    for (let i = 0; i < bundle.expansionCards.length; i++) {
      const card = bundle.expansionCards[i];
      if (card === undefined) continue;
      const ctx = `expansionCard[${i}:${String(card.id)}]`;
      if (!isNonEmptyString(card.id)) {
        errors.push(`${ctx}: id must be a non-empty string`);
      } else {
        if (expansionCardMap.has(card.id)) {
          errors.push(`${ctx}: duplicate expansion card id "${card.id}"`);
        } else {
          expansionCardMap.set(card.id, card);
        }
        if (cardIds.has(card.id)) {
          errors.push(`${ctx}: id "${card.id}" collides with canonical base card`);
        }
        if (tuningIdSet.has(card.id)) {
          errors.push(`${ctx}: id "${card.id}" collides with field tuning`);
        }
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
      if (!inList(CARD_ARCHETYPES, card.archetype)) {
        errors.push(`${ctx}: invalid archetype "${String(card.archetype)}"`);
      }
      if (!inList(CARD_RARITIES, card.rarity)) {
        errors.push(`${ctx}: invalid rarity "${String(card.rarity)}"`);
      }
      if (!isNonEmptyString(card.oneLiner)) {
        errors.push(`${ctx}: oneLiner must be non-empty`);
      } else {
        checkOriginality(card.oneLiner, `${ctx}.oneLiner`, errors);
        if (card.oneLiner.trim().length > 28) {
          errors.push(`${ctx}: oneLiner length (${card.oneLiner.trim().length}) must be <= 28 chars`);
        }
      }
      if (card.tags.length === 0) {
        errors.push(`${ctx}: tags must be a non-empty array`);
      } else {
        for (const tag of card.tags) {
          if (!isNonEmptyString(tag)) {
            errors.push(`${ctx}: tags must contain non-empty strings`);
          } else {
            checkOriginality(tag, `${ctx}.tags`, errors);
          }
        }
      }

      const policy = card.draftPolicy;
      const excludedSet = new Set<string>();
      if (!isFiniteNum(policy.minTide) || !Number.isInteger(policy.minTide) || policy.minTide < 1 || policy.minTide > MAX_DRAFTABLE_RULE_TIDE) {
        errors.push(`${ctx}: draftPolicy.minTide must be an integer in 1..${MAX_DRAFTABLE_RULE_TIDE}`);
      }
      if (!isFiniteNum(policy.maxStacks) || !Number.isInteger(policy.maxStacks) || policy.maxStacks < 1) {
        errors.push(`${ctx}: draftPolicy.maxStacks must be an integer >= 1`);
      }
      if (!isFiniteNum(policy.powerBudget) || policy.powerBudget < 1 || policy.powerBudget > 10) {
        errors.push(`${ctx}: draftPolicy.powerBudget must be in [1, 10]`);
      }
      if (policy.exclusiveGroup !== undefined) {
        if (!isNonEmptyString(policy.exclusiveGroup)) {
          errors.push(`${ctx}: draftPolicy.exclusiveGroup must be a non-empty string when set`);
        } else {
          checkOriginality(policy.exclusiveGroup, `${ctx}.exclusiveGroup`, errors);
        }
      }
      if (policy.excludedTurrets !== undefined) {
        for (const tid of policy.excludedTurrets) {
          if (!turretIds.has(tid)) {
            errors.push(`${ctx}: excludedTurrets references unknown turret "${String(tid)}"`);
          } else if (excludedSet.has(tid)) {
            errors.push(`${ctx}: excludedTurrets contains duplicate turret "${tid}"`);
          } else {
            excludedSet.add(tid);
          }
        }
      }
      const minEligible = Math.min(2, turretIds.size);
      if (turretIds.size - excludedSet.size < minEligible) {
        errors.push(`${ctx}: eligible turret count (${turretIds.size - excludedSet.size}) must be >= ${minEligible}`);
      }
      if (policy.requiresBurnSource !== undefined && typeof policy.requiresBurnSource !== 'boolean') {
        errors.push(`${ctx}: draftPolicy.requiresBurnSource must be a boolean when specified`);
      } else if (policy.requiresBurnSource === true) {
        const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        const hasNativeBurn = eligibleTurrets.some(
          (t) =>
            isFiniteNum(t.stats.burnDurationSec) &&
            t.stats.burnDurationSec > 0 &&
            isFiniteNum(t.stats.burnDps) &&
            t.stats.burnDps > 0,
        );
        const forwardConflicts = new Set(policy.conflictsWithCardIds ?? []);
        const allBurnCandidates: readonly {
          readonly id: string;
          readonly draftPolicy: UpgradeCardDef['draftPolicy'];
          readonly ruleHook: { readonly effects: readonly unknown[] };
        }[] = [...bundle.cards, ...bundle.expansionCards];
        const hasCardBurn = allBurnCandidates.some(
          (other) =>
            other !== undefined &&
            other.id !== card.id &&
            other.draftPolicy.requiresBurnSource !== true &&
            !(
              policy.exclusiveGroup !== undefined &&
              other.draftPolicy.exclusiveGroup === policy.exclusiveGroup
            ) &&
            !forwardConflicts.has(other.id) &&
            !(other.draftPolicy.conflictsWithCardIds?.includes(card.id) ?? false) &&
            other.ruleHook.effects.some((oe) => {
              if (oe === null || typeof oe !== 'object') return false;
              const oeRec = oe as unknown as Readonly<Record<string, unknown>>;
              const oeKind = oeRec['kind'];
              return (
                typeof oeKind === 'string' &&
                BURN_SOURCE_EFFECT_KINDS.has(oeKind) &&
                isFiniteNum(oeRec['burnDurationSec']) &&
                (oeRec['burnDurationSec'] as number) > 0 &&
                isFiniteNum(oeRec['burnDps']) &&
                (oeRec['burnDps'] as number) > 0
              );
            }) &&
            eligibleTurrets.some((t) => !(other.draftPolicy.excludedTurrets ?? []).includes(t.id)),
        );
        if (!hasNativeBurn && !hasCardBurn) {
          errors.push(
            `${ctx}: draftPolicy.requiresBurnSource=true is unreachable (no eligible native-burn turret or co-draftable burn card)`,
          );
        }
      }
      if (policy.requiresStatusSource !== undefined && typeof policy.requiresStatusSource !== 'boolean') {
        errors.push(`${ctx}: draftPolicy.requiresStatusSource must be a boolean when specified`);
      } else if (policy.requiresStatusSource === true) {
        const eligibleTurrets = bundle.turrets.filter((t) => !excludedSet.has(t.id));
        const hasNativeStatus = eligibleTurrets.some(
          (t) =>
            isFiniteNum(t.stats.burnDurationSec) &&
            t.stats.burnDurationSec > 0 &&
            isFiniteNum(t.stats.burnDps) &&
            t.stats.burnDps > 0,
        );
        const forwardConflicts = new Set(policy.conflictsWithCardIds ?? []);
        const allStatusCandidates: readonly {
          readonly id: string;
          readonly draftPolicy: UpgradeCardDef['draftPolicy'];
          readonly ruleHook: { readonly effects: readonly unknown[] };
        }[] = [...bundle.cards, ...bundle.expansionCards];
        const hasCardStatus = allStatusCandidates.some(
          (other) =>
            other !== undefined &&
            other.id !== card.id &&
            other.draftPolicy.requiresStatusSource !== true &&
            other.draftPolicy.requiresBurnSource !== true &&
            !(
              policy.exclusiveGroup !== undefined &&
              other.draftPolicy.exclusiveGroup === policy.exclusiveGroup
            ) &&
            !forwardConflicts.has(other.id) &&
            !(other.draftPolicy.conflictsWithCardIds?.includes(card.id) ?? false) &&
            other.ruleHook.effects.some((oe) => {
              if (oe === null || typeof oe !== 'object') return false;
              const oeKind = (oe as Readonly<Record<string, unknown>>)['kind'];
              return typeof oeKind === 'string' && STATUS_SOURCE_EFFECT_KINDS.has(oeKind);
            }) &&
            cardProvidesStatusSource(other as unknown as DraftableCardDef) &&
            eligibleTurrets.some((t) => !(other.draftPolicy.excludedTurrets ?? []).includes(t.id)),
        );
        if (!hasNativeStatus && !hasCardStatus) {
          errors.push(
            `${ctx}: draftPolicy.requiresStatusSource=true is unreachable (no eligible native-burn turret or co-draftable status-source card)`,
          );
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
          errors.push(`${ctx}: ruleHook.ruleChangeSummary looks like a trivial stat-stick summary`);
        }
        if (hook.ruleChangeSummary.length > 250) {
          errors.push(`${ctx}: ruleHook.ruleChangeSummary length (${hook.ruleChangeSummary.length}) exceeds 250 chars`);
        } else if (hook.ruleChangeSummary.length > 200) {
          warnings.push(`${ctx}: ruleHook.ruleChangeSummary length (${hook.ruleChangeSummary.length}) > 200 chars (forces compact UI font)`);
        }
      }
      if (!isNonEmptyString(hook.playstyleShift) || hook.playstyleShift.trim().length < 12) {
        errors.push(`${ctx}: ruleHook.playstyleShift must be >= 12 non-whitespace chars`);
      } else {
        checkOriginality(hook.playstyleShift, `${ctx}.playstyleShift`, errors);
      }
      if (!isNonEmptyString(hook.tradeoffSummary) || hook.tradeoffSummary.trim().length < 12) {
        errors.push(`${ctx}: ruleHook.tradeoffSummary must be >= 12 non-whitespace chars`);
      } else {
        checkOriginality(hook.tradeoffSummary, `${ctx}.tradeoffSummary`, errors);
      }

      if (hook.effects.length === 0) {
        errors.push(`${ctx}: ruleHook.effects must be non-empty`);
      } else {
        let anyDownside = false;
        const kinds: string[] = [];
        for (const eff of hook.effects) {
          if (eff === null || typeof eff !== 'object' || !isNonEmptyString((eff as { readonly kind?: unknown }).kind)) {
            errors.push(`${ctx}: expansion effect entry must be a non-null object with a non-empty kind`);
            continue;
          }
          kinds.push(eff.kind);
          if (seenEffectKinds.has(eff.kind)) {
            errors.push(`${ctx}: expansion effect kind "${eff.kind}" collides with base card "${seenEffectKinds.get(eff.kind)}"`);
          }
          const dupExp = seenExpEffectKinds.get(eff.kind);
          if (dupExp !== undefined) {
            errors.push(`${ctx}: duplicate expansion effect kind "${eff.kind}" (already used by "${dupExp}")`);
          } else {
            seenExpEffectKinds.set(eff.kind, card.id);
          }
          const res = validateExpansionCardEffect(eff, ctx, excludedSet, policy, card.id);
          if (res.hasDownside) anyDownside = true;
        }
        if (!anyDownside) {
          errors.push(`${ctx}: expansion card must impose at least one structural downside`);
        }
        const fp = `${hook.targetRule}|${hook.trigger}|${[...kinds].sort().join(',')}`;
        const dupFp = seenExpFingerprints.get(fp);
        if (dupFp !== undefined) {
          errors.push(`${ctx}: duplicate expansion rule fingerprint "${fp}" (already used by "${dupFp}")`);
        } else {
          seenExpFingerprints.set(fp, card.id);
        }
      }
    }
  }

  const allCardById = new Map<
    string,
    { readonly id: string; readonly name: string; readonly draftPolicy: UpgradeCardDef['draftPolicy']; readonly rarity: string }
  >();
  for (const c of bundle.cards) {
    allCardById.set(c.id, c);
  }
  for (const [id, c] of expansionCardMap.entries()) {
    allCardById.set(id, c);
  }

  // Validate conflictsWithCardIds across BOTH core cards and expansion cards (known IDs, no self-ref, no duplicates)
  const conflictPairsByCard = new Map<string, Set<string>>();
  const validateConflictsList = (
    cardCtx: string,
    id: string,
    conflicts: readonly string[] | undefined,
  ): void => {
    if (conflicts === undefined) return;
    if (!Array.isArray(conflicts)) {
      errors.push(`${cardCtx}: draftPolicy.conflictsWithCardIds must be an array`);
      return;
    }
    const seen = new Set<string>();
    for (const cid of conflicts) {
      if (cid === id) {
        errors.push(`${cardCtx}: draftPolicy.conflictsWithCardIds cannot reference itself`);
        continue;
      }
      if (seen.has(cid)) {
        errors.push(`${cardCtx}: duplicate entry "${cid}" in draftPolicy.conflictsWithCardIds`);
        continue;
      }
      seen.add(cid);
      if (!allCardById.has(cid)) {
        errors.push(`${cardCtx}: draftPolicy.conflictsWithCardIds references unknown card "${String(cid)}"`);
        continue;
      }
      if (!conflictPairsByCard.has(id)) conflictPairsByCard.set(id, new Set());
      if (!conflictPairsByCard.has(cid)) conflictPairsByCard.set(cid, new Set());
      conflictPairsByCard.get(id)!.add(cid);
      conflictPairsByCard.get(cid)!.add(id);
    }
  };
  for (let i = 0; i < bundle.cards.length; i++) {
    const coreCard = bundle.cards[i];
    if (coreCard === undefined) continue;
    validateConflictsList(`card[${i}:${coreCard.id}]`, coreCard.id, coreCard.draftPolicy.conflictsWithCardIds);
  }
  for (const [id, expCard] of expansionCardMap.entries()) {
    validateConflictsList(`expansionCard[${id}]`, id, expCard.draftPolicy.conflictsWithCardIds);
  }

  const canCoDraft = (
    a: { readonly id: string; readonly draftPolicy: UpgradeCardDef['draftPolicy'] },
    b: { readonly id: string; readonly draftPolicy: UpgradeCardDef['draftPolicy'] },
  ): boolean => {
    if (a.draftPolicy.exclusiveGroup !== undefined && a.draftPolicy.exclusiveGroup === b.draftPolicy.exclusiveGroup) {
      return false;
    }
    return !(conflictPairsByCard.get(a.id)?.has(b.id) ?? false);
  };

  // [R24-D3] Batch 3A cross-card anti-exploit guards:
  // - #26 cryo_inversion_redline must not co-draft with #22 redline_governor_valve (contradictory redline windows)
  // - #59 weld_drone_bay (critChanceOverride === 0) must conflict with crit-dependent cards (#44, #39, #33, #19)
  const allCardsWithEffects: readonly {
    readonly id: string;
    readonly draftPolicy: UpgradeCardDef['draftPolicy'];
    readonly effects: readonly { readonly kind: string }[];
  }[] = [
    ...bundle.cards.map((c) => ({ id: c.id, draftPolicy: c.draftPolicy, effects: c.ruleHook.effects })),
    ...[...expansionCardMap.values()].map((c) => ({
      id: c.id,
      draftPolicy: c.draftPolicy,
      effects: c.ruleHook.effects as readonly { readonly kind: string }[],
    })),
  ];
  for (const expCard of expansionCardMap.values()) {
    const expEffects = expCard.ruleHook.effects as readonly ({ readonly kind?: unknown } | null | undefined)[];
    const cryoEff = expEffects.find(
      (e) => e !== null && e !== undefined && typeof e === 'object' && e.kind === 'cryo_inversion_redline',
    ) as Record<string, unknown> | undefined;
    if (cryoEff !== undefined) {
      const cryoLockCut = Number(cryoEff['overheatLockReductionRatio']);
      const hasLockCut = isFiniteNum(cryoLockCut) && cryoLockCut > 1e-9;
      for (const other of allCardsWithEffects) {
        if (other.id === expCard.id) continue;
        if (
          other.effects.some(
            (e) =>
              e !== null &&
              e !== undefined &&
              typeof e === 'object' &&
              (e.kind === 'redline_governor_valve' ||
                e.kind === 'cold_bore_burst' ||
                e.kind === 'manual_vent_barrier' ||
                e.kind === 'quench_discharge_cone'),
          ) &&
          canCoDraft(expCard, other)
        ) {
          errors.push(
            `expansionCard[${expCard.id}]: cryo_inversion_redline must not be co-draftable with ${other.id} (share exclusiveGroup or declare conflictsWithCardIds)`,
          );
        }
        // [R25-D1] Lock-cut > 0 on #26 would bypass the 72 AoE DPS overheat-cycle redline on #04/#24 (up to 88 AoE DPS!)
        if (
          hasLockCut &&
          other.effects.some(
            (e) =>
              e !== null &&
              e !== undefined &&
              typeof e === 'object' &&
              (e.kind === 'overheat_blast' || e.kind === 'furnace_overpressure_chamber'),
          ) &&
          canCoDraft(expCard, other)
        ) {
          errors.push(
            `expansionCard[${expCard.id}]: cryo_inversion_redline (overheatLockReductionRatio=${cryoLockCut}) must not be co-draftable with ${other.id} (would breach 72 AoE DPS overheat-cycle redline)`,
          );
        }
      }
      // [R32-SYS-2 / R33-SYS-1 / Commit 5T R2 P1-2] 4-tier sustained Cryo Redline DPS vs baseline Redline monitor + independent #03+#53+#26 >2.50x cap-bypass monitor (canonical live coldFireRateMultiplier first)
      const cryoCoolMult = Number(cryoEff['passiveCoolMultiplier']);
      const rawCryoFrMult = Number(
        cryoEff['coldFireRateMultiplier'] ?? cryoEff['cryoRedlineFireRateMultiplier'],
      );
      const cryoFrMult = isFiniteNum(rawCryoFrMult) && rawCryoFrMult > 0 ? rawCryoFrMult : 1.35;
      if (isFiniteNum(cryoCoolMult) && cryoCoolMult > 0 && cryoFrMult > 1 + 1e-9) {
        const calc4TierFr = (gross: number, cool: number, frScale: number, heatScale: number): number => {
          const t0 = THROTTLE_TIERS[0];
          const t1 = THROTTLE_TIERS[1];
          const t2 = THROTTLE_TIERS[2];
          const t3 = THROTTLE_TIERS[3];
          const pts: ReadonlyArray<readonly [number, number]> = [
            [0, 0],
            [t0.fireRateMult * frScale, gross * t0.fireRateMult * t0.heatPerShotMult * frScale * heatScale],
            [t1.fireRateMult * frScale, gross * t1.fireRateMult * t1.heatPerShotMult * frScale * heatScale],
            [t2.fireRateMult * frScale, gross * t2.fireRateMult * t2.heatPerShotMult * frScale * heatScale],
            [t3.fireRateMult * frScale, gross * t3.fireRateMult * t3.heatPerShotMult * frScale * heatScale],
          ];
          let best = 0;
          for (let a = 0; a < pts.length; a++) {
            const [frA, hA] = pts[a]!;
            if (hA <= cool + 1e-9 && frA > best) best = frA;
            for (let b = a + 1; b < pts.length; b++) {
              const [frB, hB] = pts[b]!;
              if ((hA <= cool && hB >= cool) || (hB <= cool && hA >= cool)) {
                const frac = Math.abs(hB - hA) < 1e-9 ? 0 : (cool - hA) / (hB - hA);
                const frMix = frA + frac * (frB - frA);
                if (frMix > best) best = frMix;
              }
            }
          }
          return best;
        };
        const cryoExcl = new Set<string>(expCard.draftPolicy.excludedTurrets ?? []);
        let worstRatio = 0;
        let worstTurretId = '';
        let breachCount = 0;
        let eligibleCount = 0;
        // [Commit 6V / R72-1] Shielded (0.62 DR) sustained Cryo-Redline DPS factoring cryoRedlineArmorShredBonus
        const rawCryoShred = cryoEff['cryoRedlineArmorShredBonus'];
        const cryoShredBonus = typeof rawCryoShred === 'number' && isFiniteNum(rawCryoShred) && rawCryoShred > 0 ? rawCryoShred : 0;
        let maxShieldDr26 = 0;
        for (const a of bundle.ashlings) {
          if (
            a !== null &&
            a !== undefined &&
            isFiniteNum(a.shield) &&
            a.shield > 0 &&
            isFiniteNum(a.shieldDamageReduction) &&
            a.shieldDamageReduction < 1 &&
            a.shieldDamageReduction > maxShieldDr26
          ) {
            maxShieldDr26 = a.shieldDamageReduction;
          }
        }
        const shieldedCryoBreaches: string[] = [];
        for (const t of bundle.turrets) {
          if (
            cryoExcl.has(t.id) ||
            !isFiniteNum(t.stats.fireRate) ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec) ||
            t.stats.coolPerSec <= 0
          ) {
            continue;
          }
          eligibleCount += 1;
          const gross = t.stats.fireRate * t.stats.heatPerShot;
          const baseRedlineFr = calc4TierFr(gross, t.stats.coolPerSec, 1, 1);
          const cryoRedlineFr = calc4TierFr(gross, t.stats.coolPerSec * cryoCoolMult, cryoFrMult, 1);
          const ratio = baseRedlineFr > 0 ? cryoRedlineFr / baseRedlineFr : 0;
          if (ratio > 1.03 + 1e-9) {
            breachCount += 1;
            if (ratio > worstRatio) {
              worstRatio = ratio;
              worstTurretId = t.id;
            }
          }
          if (maxShieldDr26 > 0 && cryoShredBonus > 0 && isFiniteNum(t.stats.armorShred)) {
            const s = Math.min(1, Math.max(0, t.stats.armorShred));
            const baseArm = 1 - maxShieldDr26 * (1 - s);
            const cryoArm = 1 - maxShieldDr26 * (1 - Math.min(1, s + cryoShredBonus));
            const shieldedRatio = baseArm > 1e-9 ? ratio * (cryoArm / baseArm) : ratio;
            if (shieldedRatio > 1.06 + 1e-9) {
              shieldedCryoBreaches.push(`${t.id}(${shieldedRatio.toFixed(3)}x)`);
            }
          }
        }
        if (shieldedCryoBreaches.length > 0) {
          warnings.push(
            `expansionCard[${expCard.id}][cryo_inversion_redline]: shielded sustained Cryo-Redline DPS (DR=${(maxShieldDr26 * 100).toFixed(0)}%, +${(cryoShredBonus * 100).toFixed(0)}% shred) exceeds 1.06x on ${shieldedCryoBreaches.length}/${eligibleCount} eligible turrets [${shieldedCryoBreaches.join(', ')}]`,
          );
        }
        const overdriveCards = allCardsWithEffects.filter((c) =>
          c.effects.some(
            (e) => e !== null && e !== undefined && typeof e === 'object' && e.kind === 'missing_hp_overdrive',
          ),
        );
        const bulkheadCards = allCardsWithEffects.filter((c) =>
          c.effects.some(
            (e) =>
              e !== null &&
              e !== undefined &&
              typeof e === 'object' &&
              e.kind === 'emergency_bulkhead_last_stand',
          ),
        );
        let hasCoDraftRunawayTriple = false;
        for (const od of overdriveCards) {
          if (!canCoDraft(expCard, od)) continue;
          const odExcl = new Set<string>(od.draftPolicy.excludedTurrets ?? []);
          for (const bh of bulkheadCards) {
            if (!canCoDraft(expCard, bh) || !canCoDraft(od, bh)) continue;
            const bhExcl = new Set<string>(bh.draftPolicy.excludedTurrets ?? []);
            if (bundle.turrets.some((t) => !cryoExcl.has(t.id) && !odExcl.has(t.id) && !bhExcl.has(t.id))) {
              hasCoDraftRunawayTriple = true;
              break;
            }
          }
          if (hasCoDraftRunawayTriple) break;
        }
        const hasDeclarativeCryoFr =
          cryoEff['cryoRedlineFireRateMultiplier'] !== undefined ||
          cryoEff['coldFireRateMultiplier'] !== undefined;
        const isUncappedCryoRoF =
          cryoEff['countsTowardFireRateCap'] !== true &&
          (cryoEff['uncappedFireRate'] === true || !hasDeclarativeCryoFr);
        const uncappedCombined = 2.5 * cryoFrMult;
        // [Commit 5Q] Promoted from [WARN] to hard [ERR] post-Q10D (#165/#169) anti-regression shield
        if (breachCount > 0) {
          const capNote =
            hasCoDraftRunawayTriple && isUncappedCryoRoF && uncappedCombined > 2.5 + 1e-9
              ? `; #03+#53+#26 reaches ${uncappedCombined.toFixed(3)}x > 2.50x cap`
              : '';
          errors.push(
            `expansionCard[${expCard.id}][cryo_inversion_redline]: 4-tier sustained Cryo Redline DPS (${cryoFrMult.toFixed(2)}x RoF) strictly dominates baseline Redline on ${breachCount}/${eligibleCount} eligible turrets (worst turret[${worstTurretId}] ${worstRatio.toFixed(3)}x > 1.03x${capNote})`,
          );
        } else if (hasCoDraftRunawayTriple && isUncappedCryoRoF && uncappedCombined > 2.5 + 1e-9) {
          errors.push(
            `expansionCard[${expCard.id}][cryo_inversion_redline]: uncapped Cryo RoF (${cryoFrMult.toFixed(2)}x) co-drafted with #03+#53 reaches ${uncappedCombined.toFixed(3)}x > 2.50x fire-rate cap`,
          );
        }
        // [Commit 5U / R38-SYS-2] Cross-card #26 cryo_inversion_redline + #21 throttle_gearshift_surge 4-tier sustained Cryo Redline DPS guard
        for (const gearCard of expansionCardMap.values()) {
          if (gearCard.id === expCard.id || !canCoDraft(expCard, gearCard)) continue;
          const gearEff = gearCard.ruleHook.effects.find(
            (e) => e !== null && typeof e === 'object' && e.kind === 'throttle_gearshift_surge',
          );
          if (
            gearEff === undefined ||
            gearEff.kind !== 'throttle_gearshift_surge' ||
            !isFiniteNum(gearEff.triggerCooldownSec) ||
            gearEff.triggerCooldownSec <= 0 ||
            !isFiniteNum(gearEff.windowSec) ||
            !isFiniteNum(gearEff.staleTierThresholdSec) ||
            !isFiniteNum(gearEff.maxShots) ||
            !isFiniteNum(gearEff.surgeHeatMultiplier) ||
            !isFiniteNum(gearEff.staleTierHeatMultiplier)
          ) {
            continue;
          }
          const gearExcl = new Set<string>(gearCard.draftPolicy.excludedTurrets ?? []);
          const staleSpan = Math.max(0, gearEff.triggerCooldownSec - gearEff.staleTierThresholdSec);
          const cryoGearBreaches: string[] = [];
          let worstComboRatio = 0;
          let worstComboTurret = '';
          for (const t of bundle.turrets) {
            if (
              cryoExcl.has(t.id) ||
              gearExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              !isFiniteNum(t.stats.coolPerSec)
            ) {
              continue;
            }
            const effFr = t.stats.fireRate * cryoFrMult;
            const shotsPerCycle = Math.max(1, gearEff.triggerCooldownSec * effFr);
            const surgeShots = Math.min(
              shotsPerCycle,
              gearEff.maxShots,
              Math.floor(gearEff.windowSec * effFr) + 1,
            );
            const staleShots = Math.min(Math.max(0, shotsPerCycle - surgeShots), staleSpan * effFr);
            const normalShots = Math.max(0, shotsPerCycle - surgeShots - staleShots);
            const discHeat =
              (surgeShots * gearEff.surgeHeatMultiplier +
                normalShots +
                staleShots * gearEff.staleTierHeatMultiplier) /
              shotsPerCycle;
            const grossT1 = t.stats.fireRate * t.stats.heatPerShot;
            const baseRedFr = calc4TierFr(grossT1, t.stats.coolPerSec, 1, 1);
            const cryoGearFr = calc4TierFr(grossT1, t.stats.coolPerSec * cryoCoolMult, cryoFrMult, discHeat);
            const ratio = baseRedFr > 1e-9 ? cryoGearFr / baseRedFr : 0;
            if (ratio > 1.03 + 1e-9) {
              cryoGearBreaches.push(`${t.id}(${ratio.toFixed(3)}x)`);
              if (ratio > worstComboRatio) {
                worstComboRatio = ratio;
                worstComboTurret = t.id;
              }
            }
          }
          if (cryoGearBreaches.length > 0) {
            const msg = `cross-card cryo+gearshift: ${expCard.id} + ${gearCard.id} 4-tier sustained Cryo Redline DPS exceeds 1.03x baseline on [${cryoGearBreaches.join(', ')}] (worst ${worstComboTurret} ${worstComboRatio.toFixed(3)}x)`;
            if (worstComboRatio > 1.1 + 1e-9) {
              errors.push(`${msg} (> 1.10x hard ceiling)`);
            } else {
              warnings.push(msg);
            }
          }
        }
        // [Commit 7M / R93-3] Retired pre-BH R43-BAL-1 (#26+#02 over-sustain): #819 Core Slice BH R2 (engine.ts:2749) blocks #02 kill-vent inside #26 Cryo Redline while keeping 0.71x cool tax (guarded as R93-3 #26->#02 anti-synergy trap below).
      }
    }
    // [R25-D2] Live #44 capacitor_five_hit_strike zeroes regular critChance (src/sim/engine.ts:6238-6258, :7650) -> must conflict with on-crit #39 and guaranteed-crit #33
    if (
      expEffects.some(
        (e) => e !== null && e !== undefined && typeof e === 'object' && e.kind === 'capacitor_five_hit_strike',
      )
    ) {
      for (const other of allCardsWithEffects) {
        if (other.id === expCard.id) continue;
        const collidesWithCapZeroCrit = other.effects.some(
          (e) =>
            e !== null &&
            e !== undefined &&
            typeof e === 'object' &&
            (e.kind === 'cluster_cinderlets_on_crit' ||
              (e.kind === 'terminal_pierce_execution' &&
                (e as Record<string, unknown>).terminalGuaranteedCrit === true)),
        );
        if (collidesWithCapZeroCrit && canCoDraft(expCard, other)) {
          errors.push(
            `expansionCard[${expCard.id}]: capacitor_five_hit_strike (zero regular crit) must conflict with ${other.id}`,
          );
        }
      }
    }
    if (expEffects.some((e) => e !== null && e !== undefined && typeof e === 'object' && e.kind === 'weld_drone_bay')) {
      for (const other of allCardsWithEffects) {
        if (other.id === expCard.id) continue;
        const isCritDependent = other.effects.some(
          (e) =>
            e !== null &&
            e !== undefined &&
            typeof e === 'object' &&
            (e.kind === 'capacitor_five_hit_strike' ||
              e.kind === 'cluster_cinderlets_on_crit' ||
              e.kind === 'splitter_frenzy_harvest' ||
              (e.kind === 'terminal_pierce_execution' &&
                (e as Record<string, unknown>).terminalGuaranteedCrit === true)),
        );
        if (isCritDependent && canCoDraft(expCard, other)) {
          errors.push(
            `expansionCard[${expCard.id}]: weld_drone_bay (critChanceOverride=0) must conflict with crit-dependent card ${other.id}`,
          );
        } else if (!isCritDependent && canCoDraft(expCard, other)) {
          // [R27-P1-4] Non-blocking monitor: warn when #59 critChanceOverride=0 silently nullifies secondary crit bonuses (#12/#21)
          const grantsBonusCrit = other.effects.some(
            (e) =>
              e !== null &&
              e !== undefined &&
              typeof e === 'object' &&
              ((e.kind === 'long_range_acceleration' &&
                isFiniteNum((e as Record<string, unknown>).farCritChanceBonus) &&
                Number((e as Record<string, unknown>).farCritChanceBonus) > 0) ||
                (e.kind === 'throttle_gearshift_surge' &&
                  isFiniteNum((e as Record<string, unknown>).bonusCritChance) &&
                  Number((e as Record<string, unknown>).bonusCritChance) > 0) ||
                (e.kind === 'kiln_draft_bellows_tide' &&
                  isFiniteNum((e as Record<string, unknown>).critMultiplierBonus) &&
                  Number((e as Record<string, unknown>).critMultiplierBonus) > 0)),
          );
          if (grantsBonusCrit) {
            warnings.push(
              `expansionCard[${expCard.id}]: weld_drone_bay (critChanceOverride=0) silently nullifies bonus crit from co-draftable ${other.id}`,
            );
          }
          // [Commit 6C / R45-4 + Commit 6E / R49-SYS-5] Non-blocking monitor: warn when #59 weld_drone_bay is co-draftable with overheat-stance cards (#04/#24)
          const isOverheatStance = other.effects.some(
            (e) =>
              e !== null &&
              e !== undefined &&
              typeof e === 'object' &&
              (e.kind === 'overheat_blast' || e.kind === 'furnace_overpressure_chamber'),
          );
          if (isOverheatStance) {
            const expExclSet = new Set<string>(
              Array.isArray(expCard.draftPolicy?.excludedTurrets) ? expCard.draftPolicy.excludedTurrets : [],
            );
            const otherExclSet = new Set<string>(
              Array.isArray(other.draftPolicy?.excludedTurrets) ? other.draftPolicy.excludedTurrets : [],
            );
            let sharedTurret = turretIds.size === 0;
            for (const tid of turretIds) {
              if (!expExclSet.has(tid) && !otherExclSet.has(tid)) {
                sharedTurret = true;
                break;
              }
            }
            if (sharedTurret) {
              warnings.push(
                `cross-card weld+overheat: ${expCard.id} + ${other.id} are co-draftable (#59 currently retains weld-drone barrier across deliberate overheat cycles pending Core Slice K)`,
              );
            }
          }
        }
      }
    }
  }

  // [Commit 5J / R28-D2/D3/D4/D5 / R34-SYS-3B] Cross-card & sustain guards for Batch 3B (#25/#32/#45/#46/#53) using pooled tuning aggregates (anti-split-tuning smuggling)
  const coolingTuning = (bundle.tunings ?? []).find((t) => t.effect.kind === 'cooling_capacity');
  const dmgRiflingMult = 1 + maxBarrelDamageBonus;
  const heavyAshlingPool = new Map<string, { readonly shield: number; readonly armorHardness: number }>();
  for (const a of bundle.ashlings) {
    if (a !== undefined) heavyAshlingPool.set(a.id, a);
  }
  for (const a of bundle.expansionAshlings ?? []) {
    if (a !== undefined) heavyAshlingPool.set(a.id, a);
  }
  for (const expCard of expansionCardMap.values()) {
    const expExcl = new Set<string>(expCard.draftPolicy.excludedTurrets ?? []);
    for (const eff of expCard.ruleHook.effects) {
      if (eff === null || typeof eff !== 'object') continue;
      // [R28-D2 / R31A-4 / R32-SYS-3 / R33-SYS-3 / Commit 6I R57-SYS-4] #25 slag_bleed_heat_band throttles passive cooling while firing (live Q10D 0.85x / ceasefire 1.45x) and scales maxBandDps with barrel_damage
      if (eff.kind === 'slag_bleed_heat_band') {
        if (isFiniteNum(eff.maxBandDps) && dmgRiflingMult > 1 + 1e-9 && eff.maxBandDps * dmgRiflingMult > 72 + 1e-9) {
          errors.push(
            `expansionCard[${expCard.id}][slag_bleed_heat_band]: maxBandDps (${eff.maxBandDps}) x max rifling (${dmgRiflingMult.toFixed(2)}x) = ${(eff.maxBandDps * dmgRiflingMult).toFixed(2)} exceeds 72 DPS ceiling`,
          );
        }
        const slagRec = eff as unknown as Record<string, unknown>;
        const rawFiringCool = slagRec.firingCoolMultiplier;
        const hasExplicitFiringCool = rawFiringCool !== undefined;
        if (hasExplicitFiringCool && (!isFiniteNum(rawFiringCool) || rawFiringCool < 0 || rawFiringCool > 1)) {
          errors.push(
            `expansionCard[${expCard.id}][slag_bleed_heat_band]: firingCoolMultiplier (${String(rawFiringCool)}) must be finite in [0, 1]`,
          );
        }
        for (const coolKey of ['ventingCoolMultiplier', 'ceasefireCoolMultiplier'] as const) {
          const rawVentCool = slagRec[coolKey];
          if (rawVentCool !== undefined && (!isFiniteNum(rawVentCool) || rawVentCool <= 1 || rawVentCool > 2.5)) {
            errors.push(
              `expansionCard[${expCard.id}][slag_bleed_heat_band]: ${coolKey} (${String(rawVentCool)}) must be finite in (1, 2.5]`,
            );
          }
        }
        // [Commit 5U / R38-SYS-1] Reject mismatched ventingCoolMultiplier vs ceasefireCoolMultiplier alias duplicates
        if (
          typeof slagRec.ventingCoolMultiplier === 'number' &&
          typeof slagRec.ceasefireCoolMultiplier === 'number' &&
          isFiniteNum(slagRec.ventingCoolMultiplier) &&
          isFiniteNum(slagRec.ceasefireCoolMultiplier) &&
          Math.abs(slagRec.ventingCoolMultiplier - slagRec.ceasefireCoolMultiplier) > 1e-9
        ) {
          errors.push(
            `expansionCard[${expCard.id}][slag_bleed_heat_band]: ventingCoolMultiplier (${slagRec.ventingCoolMultiplier}) and ceasefireCoolMultiplier (${slagRec.ceasefireCoolMultiplier}) must match when both are provided`,
          );
        }
        const firingCoolMult =
          hasExplicitFiringCool && isFiniteNum(rawFiringCool) && rawFiringCool >= 0 && rawFiringCool <= 1
            ? rawFiringCool
            : 0.85;
        // [Commit 6E / R49-SYS-2 -> Commit 6J / R58-SYS-4] Reachable [70%,90%] burst-pause sustained duty-ratio monitor vs baseline
        const rawVent =
          isFiniteNum(slagRec.ventingCoolMultiplier) && Number(slagRec.ventingCoolMultiplier) > 1
            ? Number(slagRec.ventingCoolMultiplier)
            : isFiniteNum(slagRec.ceasefireCoolMultiplier) && Number(slagRec.ceasefireCoolMultiplier) > 1
              ? Number(slagRec.ceasefireCoolMultiplier)
              : 1.45;
        const ceaseDelaySec =
          isFiniteNum(eff.ceaseFireDelaySec) && eff.ceaseFireDelaySec >= 0 ? eff.ceaseFireDelaySec : 0.15;
        {
          const bpWarnTurrets: string[] = [];
          const bpErrTurrets: string[] = [];
          const redlineSpan = (REDLINE_MAX_RATIO - REDLINE_MIN_RATIO) * HEAT_MAX;
          // [Commit 6J / R58-SYS-4] Evaluate highest physically reachable tier (ti in 3..1) whose shot from 70% Redline does NOT immediately overheat
          const pickReachableRedlineTier = (heatPerShot: number, effMax: number): number => {
            for (const ti of [3, 2, 1] as const) {
              if (REDLINE_MIN_RATIO * effMax + heatPerShot * THROTTLE_TIERS[ti].heatPerShotMult < effMax - 1e-9) {
                return ti;
              }
            }
            return -1;
          };
          for (const t of bundle.turrets) {
            if (
              expExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              t.stats.coolPerSec <= 0
            ) {
              continue;
            }
            const chosenTier = pickReachableRedlineTier(t.stats.heatPerShot, HEAT_MAX);
            if (chosenTier < 0) continue;
            const frTier = t.stats.fireRate * THROTTLE_TIERS[chosenTier]!.fireRateMult;
            const hTier = t.stats.heatPerShot * THROTTLE_TIERS[chosenTier]!.heatPerShotMult;
            const burstShots = Math.max(1, Math.floor(redlineSpan / hTier));
            const totalHeat = burstShots * hTier;
            const baseCycleSec = totalHeat / t.stats.coolPerSec;
            const firingPhaseSec = burstShots / frTier + ceaseDelaySec;
            const remHeat = Math.max(0, totalHeat - firingPhaseSec * t.stats.coolPerSec * firingCoolMult);
            const cardCycleSec = firingPhaseSec + remHeat / (t.stats.coolPerSec * rawVent);
            if (!(cardCycleSec > 0)) continue;
            const dutyRatio = baseCycleSec / cardCycleSec;
            if (dutyRatio > 1.5 + 1e-9) {
              bpErrTurrets.push(`${t.id}(T${chosenTier}:${dutyRatio.toFixed(3)}x)`);
            } else if (dutyRatio > 1.2 + 1e-9) {
              bpWarnTurrets.push(`${t.id}(T${chosenTier}:${dutyRatio.toFixed(3)}x)`);
            }
          }
          if (bpErrTurrets.length > 0) {
            errors.push(
              `expansionCard[${expCard.id}][slag_bleed_heat_band]: reachable [70%,90%] burst-pause sustained duty exceeds 1.50x hard ceiling on [${bpErrTurrets.join(', ')}]`,
            );
          } else if (bpWarnTurrets.length > 0) {
            warnings.push(
              `expansionCard[${expCard.id}][slag_bleed_heat_band]: reachable [70%,90%] burst-pause sustained duty exceeds 1.20x vs baseline on [${bpWarnTurrets.join(', ')}]`,
            );
          }
          // [Commit 6I / R57-SYS-2 -> Commit 6J / R58-SYS-4] Cross-card #25 + #51 / #58 physically reachable [70%,90%] burst-pause duty monitor
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const spEff = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'slag_plate_converter',
            ) as Record<string, unknown> | undefined;
            const skEff = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'thermal_sink_tower_deploy',
            ) as Record<string, unknown> | undefined;
            if (spEff === undefined && skEff === undefined) continue;
            const spCoolMult =
              spEff !== undefined && isFiniteNum(Number(spEff.shieldedCoolMultiplier)) && Number(spEff.shieldedCoolMultiplier) > 0
                ? Number(spEff.shieldedCoolMultiplier)
                : 1;
            const skFlatCool =
              skEff !== undefined && isFiniteNum(Number(skEff.bonusCoolPerSecPerTower)) && Number(skEff.bonusCoolPerSecPerTower) > 0
                ? Number(skEff.bonusCoolPerSecPerTower) *
                  (1 +
                    0.5 *
                      Math.max(
                        0,
                        (isFiniteNum(Number(skEff.maxActiveTowers)) && Number(skEff.maxActiveTowers) >= 1
                          ? Math.floor(Number(skEff.maxActiveTowers))
                          : 1) - 1,
                      ))
                : 0;
            const skMaxHeatMult =
              skEff !== undefined && isFiniteNum(Number(skEff.maxHeatMultiplier)) && Number(skEff.maxHeatMultiplier) > 0
                ? Number(skEff.maxHeatMultiplier)
                : 1;
            if (spCoolMult <= 1 + 1e-9 && skFlatCool <= 0) continue;
            const effMax = HEAT_MAX * skMaxHeatMult;
            const spanEff = redlineSpan * skMaxHeatMult;
            const crossWarn: string[] = [];
            const crossErr: string[] = [];
            for (const t of bundle.turrets) {
              if (
                expExcl.has(t.id) ||
                otherExcl.has(t.id) ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                t.stats.heatPerShot <= 0 ||
                !isFiniteNum(t.stats.coolPerSec) ||
                t.stats.coolPerSec <= 0
              ) {
                continue;
              }
              const chosenTier = pickReachableRedlineTier(t.stats.heatPerShot, effMax);
              if (chosenTier < 0) continue;
              const frTier = t.stats.fireRate * THROTTLE_TIERS[chosenTier]!.fireRateMult;
              const hTier = t.stats.heatPerShot * THROTTLE_TIERS[chosenTier]!.heatPerShotMult;
              const burstShots = Math.max(1, Math.floor(spanEff / hTier));
              const totalHeat = burstShots * hTier;
              const baseCycleSec = totalHeat / t.stats.coolPerSec;
              const firingPhaseSec = burstShots / frTier + ceaseDelaySec;
              const fireCoolRate =
                t.stats.coolPerSec * firingCoolMult * spCoolMult + skFlatCool * Math.min(1, firingCoolMult * spCoolMult);
              const ventCoolRate =
                t.stats.coolPerSec * rawVent * spCoolMult + skFlatCool * Math.min(1, rawVent * spCoolMult);
              const remHeat = Math.max(0, totalHeat - firingPhaseSec * fireCoolRate);
              const cardCycleSec = firingPhaseSec + (ventCoolRate > 0 ? remHeat / ventCoolRate : Number.POSITIVE_INFINITY);
              if (!(cardCycleSec > 0)) continue;
              const dutyRatio = baseCycleSec / cardCycleSec;
              if (dutyRatio > 1.5 + 1e-9) {
                crossErr.push(`${t.id}(T${chosenTier}:${dutyRatio.toFixed(3)}x)`);
              } else if (dutyRatio > 1.2 + 1e-9) {
                crossWarn.push(`${t.id}(T${chosenTier}:${dutyRatio.toFixed(3)}x)`);
              }
            }
            if (crossErr.length > 0) {
              errors.push(
                `cross-card slag-bleed+cooling: ${expCard.id} + ${other.id} reachable [70%,90%] burst-pause sustained duty exceeds 1.50x hard ceiling on [${crossErr.join(', ')}]`,
              );
            } else if (crossWarn.length > 0) {
              warnings.push(
                `cross-card slag-bleed+cooling: ${expCard.id} + ${other.id} reachable [70%,90%] burst-pause sustained duty exceeds 1.20x vs baseline on [${crossWarn.join(', ')}]`,
              );
            }
          }
        }
        // [R31A-4] Post-Q7 mutual exclusion guards against thermal rule overrides (#07 cold_bore_burst, #22 redline_governor_valve, #26 cryo_inversion_redline)
        for (const baseCard of bundle.cards) {
          if (!canCoDraft(expCard, baseCard)) continue;
          if (baseCard.ruleHook.effects.some((e) => e !== null && typeof e === 'object' && e.kind === 'cold_bore_burst')) {
            errors.push(
              `expansionCard[${expCard.id}]: slag_bleed_heat_band (throttled cooling while firing) must be mutually exclusive with ${baseCard.id}`,
            );
          }
        }
        for (const otherExp of expansionCardMap.values()) {
          if (otherExp.id === expCard.id || !canCoDraft(expCard, otherExp)) continue;
          if (
            otherExp.ruleHook.effects.some(
              (e) =>
                e !== null &&
                typeof e === 'object' &&
                (e.kind === 'cryo_inversion_redline' || e.kind === 'redline_governor_valve'),
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}]: slag_bleed_heat_band (throttled cooling while firing) must be mutually exclusive with ${otherExp.id}`,
            );
          }
        }
        const dt = 1 / 60;
        for (const baseCard of bundle.cards) {
          if (!canCoDraft(expCard, baseCard)) continue;
          const obEff = baseCard.ruleHook.effects.find((e) => e !== null && typeof e === 'object' && e.kind === 'overheat_blast');
          if (obEff === undefined || obEff.kind !== 'overheat_blast') continue;
          const baseExcl = new Set<string>(baseCard.draftPolicy.excludedTurrets ?? []);
          for (const t of bundle.turrets) {
            if (expExcl.has(t.id) || baseExcl.has(t.id)) continue;
            if (
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              !isFiniteNum(t.stats.overheatLockSec) ||
              !isFiniteNum(obEff.extraLockSec) ||
              !isFiniteNum(obEff.damage)
            ) {
              continue;
            }
            const sh =
              t.stats.heatPerShot *
              THROTTLE_TIERS[3].heatPerShotMult *
              (isFiniteNum(obEff.heatPerShotMultiplier) ? obEff.heatPerShotMultiplier : 1);
            if (!(sh > 0)) continue;
            const iv = 1 / (t.stats.fireRate * THROTTLE_TIERS[3].fireRateMult);
            const coolPerTick = t.stats.coolPerSec * firingCoolMult * dt;
            let h = HEAT_MAX * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
            let cd = 0;
            let ticks = 0;
            while (h < HEAT_MAX - 1e-9 && ticks < 60 * 60) {
              if (cd > 0) cd -= dt;
              let s = 0;
              while (cd <= 1e-9 && h < HEAT_MAX - 1e-9 && s < 8) {
                h += sh;
                cd += iv;
                s += 1;
              }
              if (h < HEAT_MAX - 1e-9 && coolPerTick > 0) {
                h = Math.max(0, h - coolPerTick);
              }
              ticks += 1;
            }
            const cyc = (ticks + 1) / 60 + t.stats.overheatLockSec + obEff.extraLockSec;
            if (!(cyc > 0)) continue;
            const dps = obEff.damage / cyc;
            if (dps > 72 + 1e-9) {
              errors.push(
                `expansionCard[${expCard.id}]: firing-cool(${firingCoolMult}x) continuous fire with ${baseCard.id} on turret[${t.id}] pushes discrete 60Hz AoE DPS to ${dps.toFixed(2)} > 72 (cycle ${cyc.toFixed(2)}s)`,
              );
            }
          }
        }
        for (const otherExp of expansionCardMap.values()) {
          if (otherExp.id === expCard.id || !canCoDraft(expCard, otherExp)) continue;
          const fEff = otherExp.ruleHook.effects.find((e) => e !== null && typeof e === 'object' && e.kind === 'furnace_overpressure_chamber');
          if (fEff === undefined || fEff.kind !== 'furnace_overpressure_chamber') continue;
          const fExcl = new Set<string>(otherExp.draftPolicy.excludedTurrets ?? []);
          const maxBlast = Math.min(fEff.blastDamageCap, fEff.maxStacks * fEff.blastDamagePerStack);
          if (!isFiniteNum(maxBlast) || maxBlast <= 0) continue;
          for (const t of bundle.turrets) {
            if (expExcl.has(t.id) || fExcl.has(t.id)) continue;
            if (
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              !isFiniteNum(t.stats.overheatLockSec)
            ) {
              continue;
            }
            const sh = t.stats.heatPerShot * THROTTLE_TIERS[3].heatPerShotMult;
            const iv = 1 / (t.stats.fireRate * THROTTLE_TIERS[3].fireRateMult);
            const coolPerTick = t.stats.coolPerSec * firingCoolMult * dt;
            let h = HEAT_MAX * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
            let cd = iv;
            let spent = 0;
            let ticks = 0;
            while (h < HEAT_MAX - 1e-9 && ticks < 60 * 60) {
              if (cd > 0) cd -= dt;
              let s = 0;
              while (cd <= 1e-9 && h < HEAT_MAX - 1e-9 && s < 8) {
                h += sh;
                spent += sh;
                cd += iv;
                s += 1;
              }
              if (h < HEAT_MAX - 1e-9 && coolPerTick > 0) {
                h = Math.max(0, h - coolPerTick);
              }
              ticks += 1;
            }
            const achieved = fEff.heatPerStack > 0 ? Math.min(fEff.maxStacks, Math.floor(spent / fEff.heatPerStack + 1e-9)) : 0;
            const lockScale = achieved >= 5 ? 0.7 : achieved >= 3 ? 0.75 : achieved >= 2 ? 0.8 : 1;
            const cyc = (ticks + 1) / 60 + t.stats.overheatLockSec * lockScale;
            if (!(cyc > 0)) continue;
            const dps = maxBlast / cyc;
            if (dps > 72 + 1e-9 || (dmgRiflingMult > 1 + 1e-9 && dps * dmgRiflingMult > 72 + 1e-9)) {
              errors.push(
                `expansionCard[${expCard.id}]: firing-cool(${firingCoolMult}x) continuous fire with ${otherExp.id} on turret[${t.id}] pushes discrete 60Hz AoE DPS to ${dps.toFixed(2)} (with rifling ${(dps * dmgRiflingMult).toFixed(2)}) > 72`,
              );
            }
          }
        }
      }

      // [Commit 5U / R38-SYS-3 & Commit 5W / R40-SYS-1A] Cross-card #24 furnace_overpressure_chamber + co-draftable heat/cool-tax & conditional overdrive/lock-cut partners 60Hz overheat-cycle AoE DPS guard
      if (eff.kind === 'furnace_overpressure_chamber') {
        // [Commit 6M / R61-3] Monitor co-draftable #24 + #07 cold_bore_burst (25% overheat unlock <= 28% coldThreshold inherits cold dmg/shield/Law-3 burst while >48% nerfs stack ramp)
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          const coldEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'cold_bore_burst',
          ) as Record<string, unknown> | undefined;
          if (coldEff === undefined) continue;
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id));
          const coldThr = Number(coldEff.coldThreshold);
          const hotThr = Number(coldEff.hotThreshold);
          if (
            hasSharedTurret &&
            isFiniteNum(coldThr) &&
            DEFAULT_TURRET_SPEC.overheatUnlockRatio * 100 <= coldThr + 1e-9
          ) {
            warnings.push(
              `cross-card cold-bore+furnace: ${other.id} (cold<=${coldThr}%, hot>${isFiniteNum(hotThr) ? hotThr : 48}%) + ${expCard.id} (25% overheat unlock <= coldThreshold inherits cold burst while hot cliff contradicts stack ramp)`,
            );
          }
        }
        const maxBlast = Math.min(eff.blastDamageCap, eff.maxStacks * eff.blastDamagePerStack);
        if (isFiniteNum(maxBlast) && maxBlast > 0) {
          const dt = 1 / 60;
          interface FurnacePartnerTax {
            readonly id: string;
            readonly label: string;
            readonly excl: ReadonlySet<string>;
            readonly frMult: number;
            readonly heatMult: number;
            readonly coolMult: number;
            readonly maxHeatMult: number;
            readonly lockCutMult: number;
            readonly conditional: boolean;
          }
          const taxPartners: FurnacePartnerTax[] = [];
          for (const partner of allCardsWithEffects) {
            if (partner.id === expCard.id || !canCoDraft(expCard, partner)) continue;
            let frMult = 1;
            let heatMult = 1;
            let coolMult = 1;
            let maxHeatMult = 1;
            let condFrMult = 1;
            let condHeatMult = 1;
            let condCoolMult = 1;
            let condLockCutMult = 1;
            const condTags: string[] = [];
            for (const pe of partner.effects) {
              if (pe === null || typeof pe !== 'object') continue;
              const rec = pe as Record<string, unknown>;
              const k = String(rec.kind ?? '');
              if (
                k === 'vacuum_slipstream_lane' ||
                k === 'scorch_fuel_air_blast' ||
                k === 'overheat_blast' ||
                k === 'casing_bypass_core'
              ) {
                const hm = Number(rec.heatPerShotMultiplier);
                if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
              } else if (k === 'thermal_sink_tower_deploy') {
                // [Commit 6H / R56-5B] Include #58 maxHeatMultiplier (<1) in #24 60Hz overheat-cycle scaling
                const mhm = Number(rec.maxHeatMultiplier);
                if (isFiniteNum(mhm) && mhm > 0 && mhm < 1 - 1e-9) maxHeatMult *= mhm;
              } else if (k === 'pain_shackle_link') {
                const hm = Number(rec.activeHeatMultiplier);
                if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
              } else if (k === 'shoulder_autocannon_pair') {
                const hm = Number(rec.mainTurretHeatMultiplier);
                const fm = Number(rec.mainTurretFireRateMultiplier);
                if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
                if (isFiniteNum(fm) && fm > 0) frMult *= fm;
              } else if (k === 'choke_bore_sabot' || k === 'charge_release_cadence') {
                const hm = Number(rec.heatPerShotMultiplier);
                const fm = Number(rec.fireRateMultiplier);
                if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
                if (isFiniteNum(fm) && fm > 0) frMult *= fm;
              } else if (k === 'missing_hp_overdrive') {
                const frStep = Number(rec.fireRatePer10PctMissing);
                const hStep = Number(rec.heatPerShotPer10PctMissing);
                const beforeFr = condFrMult;
                const beforeH = condHeatMult;
                if (isFiniteNum(frStep) && frStep > 0) condFrMult *= 1 + 5 * frStep;
                if (isFiniteNum(hStep) && hStep > 0) condHeatMult *= 1 + 5 * hStep;
                if (condFrMult > beforeFr + 1e-9 || condHeatMult > beforeH + 1e-9) {
                  if (!condTags.includes('50%HP')) condTags.push('50%HP');
                }
              }
              if (k === 'kill_heat_vent' || k === 'cold_bore_burst') {
                const cm = Number(rec.passiveCoolMultiplier);
                if (isFiniteNum(cm) && cm > 0 && cm < 1 - 1e-9) {
                  coolMult *= cm;
                  condCoolMult *= cm;
                }
                if (k === 'kill_heat_vent') {
                  const lockCutSec = Number(rec.overheatLockCutSec);
                  const lockCut = Number(rec.maxLockCutRatio);
                  if (isFiniteNum(lockCutSec) && lockCutSec > 0 && isFiniteNum(lockCut) && lockCut > 0 && lockCut < 1) {
                    condLockCutMult *= 1 - lockCut;
                    if (!condTags.includes('lockCut')) condTags.push('lockCut');
                  }
                }
              }
              if (k === 'emergency_bulkhead_last_stand') {
                const cm = Number(rec.postTriggerCoolMultiplier);
                if (isFiniteNum(cm) && cm > 0 && cm < 1 - 1e-9) {
                  coolMult *= cm;
                  condCoolMult *= cm;
                }
              }
            }
            const partnerExcl = new Set<string>(partner.draftPolicy.excludedTurrets ?? []);
            if (heatMult > 1 + 1e-9 || coolMult < 1 - 1e-9 || maxHeatMult < 1 - 1e-9) {
              taxPartners.push({
                id: partner.id,
                label: partner.id,
                excl: partnerExcl,
                frMult,
                heatMult,
                coolMult,
                maxHeatMult,
                lockCutMult: 1,
                conditional: false,
              });
            }
            if (condTags.length > 0) {
              taxPartners.push({
                id: partner.id,
                label: `${partner.id}@${condTags.join('+')}`,
                excl: partnerExcl,
                frMult: frMult * condFrMult,
                heatMult: heatMult * condHeatMult,
                coolMult: condCoolMult,
                maxHeatMult,
                lockCutMult: condLockCutMult,
                conditional: true,
              });
            }
          }
          const warnSummary: string[] = [];
          const errSummary: string[] = [];
          const condWarnSummary: string[] = [];
          const condErrSummary: string[] = [];
          for (const t of bundle.turrets) {
            if (
              expExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              !isFiniteNum(t.stats.overheatLockSec)
            ) {
              continue;
            }
            const tWarnPartners: string[] = [];
            const tErrPartners: string[] = [];
            const tCondWarnPartners: string[] = [];
            const tCondErrPartners: string[] = [];
            for (const pt of taxPartners) {
              if (pt.excl.has(t.id)) continue;
              const effMaxHeat = HEAT_MAX * pt.maxHeatMult;
              const sh = t.stats.heatPerShot * pt.heatMult * THROTTLE_TIERS[3].heatPerShotMult;
              const iv = 1 / (t.stats.fireRate * pt.frMult * THROTTLE_TIERS[3].fireRateMult);
              const coolPerTick = t.stats.coolPerSec * pt.coolMult * dt;
              let h = effMaxHeat * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
              let cd = iv;
              let spent = 0;
              let ticks = 0;
              while (h < effMaxHeat - 1e-9 && ticks < 60 * 60) {
                if (cd > 0) cd -= dt;
                let s = 0;
                while (cd <= 1e-9 && h < effMaxHeat - 1e-9 && s < 8) {
                  h += sh;
                  spent += sh;
                  cd += iv;
                  s += 1;
                }
                if (h < effMaxHeat - 1e-9 && coolPerTick > 0) {
                  h = Math.max(0, h - coolPerTick);
                }
                ticks += 1;
              }
              const achieved =
                eff.heatPerStack > 0 ? Math.min(eff.maxStacks, Math.floor(spent / eff.heatPerStack + 1e-9)) : 0;
              const lockScale = (achieved >= 5 ? 0.7 : achieved >= 3 ? 0.75 : achieved >= 2 ? 0.8 : 1) * pt.lockCutMult;
              const cyc = (ticks + 1) / 60 + t.stats.overheatLockSec * lockScale;
              if (!(cyc > 0)) continue;
              const scaledDps = (maxBlast / cyc) * dmgRiflingMult;
              if (pt.conditional) {
                if (scaledDps > 135 + 1e-9) {
                  tCondErrPartners.push(`${pt.label}(${scaledDps.toFixed(2)})`);
                } else if (scaledDps > 72 + 1e-9) {
                  tCondWarnPartners.push(`${pt.label}(${scaledDps.toFixed(2)})`);
                }
              } else {
                if (scaledDps > 80 + 1e-9) {
                  tErrPartners.push(`${pt.label}(${scaledDps.toFixed(2)})`);
                } else if (scaledDps > 72 + 1e-9) {
                  tWarnPartners.push(`${pt.label}(${scaledDps.toFixed(2)})`);
                }
              }
            }
            if (tErrPartners.length > 0) {
              errSummary.push(`turret[${t.id}]+[${tErrPartners.join(', ')}]`);
            }
            if (tWarnPartners.length > 0) {
              warnSummary.push(`turret[${t.id}]+[${tWarnPartners.join(', ')}]`);
            }
            if (tCondErrPartners.length > 0) {
              condErrSummary.push(`turret[${t.id}]+[${tCondErrPartners.join(', ')}]`);
            }
            if (tCondWarnPartners.length > 0) {
              condWarnSummary.push(`turret[${t.id}]+[${tCondWarnPartners.join(', ')}]`);
            }
          }
          if (errSummary.length > 0) {
            errors.push(
              `cross-card furnace overheat-cycle: ${expCard.id} with pooled rifling (${dmgRiflingMult.toFixed(2)}x) + heat/cool-tax partners exceeds 80 AoE DPS ceiling (${errSummary.join('; ')})`,
            );
          }
          if (warnSummary.length > 0) {
            warnings.push(
              `cross-card furnace overheat-cycle: ${expCard.id} with pooled rifling (${dmgRiflingMult.toFixed(2)}x) + heat/cool-tax partners exceeds 72 AoE DPS (${warnSummary.join('; ')})`,
            );
          }
          if (condErrSummary.length > 0) {
            errors.push(
              `cross-card furnace overheat-cycle (conditional overdrive/lock-cut): ${expCard.id} with pooled rifling (${dmgRiflingMult.toFixed(2)}x) exceeds 135 AoE DPS ceiling (${condErrSummary.join('; ')})`,
            );
          }
          if (condWarnSummary.length > 0) {
            warnings.push(
              `cross-card furnace overheat-cycle (conditional overdrive/lock-cut): ${expCard.id} with pooled rifling (${dmgRiflingMult.toFixed(2)}x) exceeds 72 AoE DPS (${condWarnSummary.join('; ')})`,
            );
          }
        }
      }

      // [R31A-4] Post-Q7 mutual exclusion guard: #22 redline_governor_valve (90% forced overheat) <-> #24 furnace_overpressure_chamber
      if (eff.kind === 'redline_governor_valve') {
        for (const otherExp of expansionCardMap.values()) {
          if (otherExp.id === expCard.id || !canCoDraft(expCard, otherExp)) continue;
          if (
            otherExp.ruleHook.effects.some(
              (e) => e !== null && typeof e === 'object' && e.kind === 'furnace_overpressure_chamber',
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}]: redline_governor_valve must be mutually exclusive with ${otherExp.id}`,
            );
          }
        }
      }

      // [R28-D3 / R31A-4 / R32-SYS-1] #32 choke_bore_sabot Tier-1 sustain, cooling-fins <=38s hard cap, live Q10B 14% first-pierce refund monitor, #22 Redline hover & #08 mutex
      if (eff.kind === 'choke_bore_sabot' && isFiniteNum(eff.fireRateMultiplier) && isFiniteNum(eff.heatPerShotMultiplier)) {
        for (const baseCard of bundle.cards) {
          if (!canCoDraft(expCard, baseCard)) continue;
          if (baseCard.ruleHook.effects.some((e) => e !== null && typeof e === 'object' && e.kind === 'charge_release_cadence')) {
            errors.push(
              `expansionCard[${expCard.id}]: choke_bore_sabot must be mutually exclusive with ${baseCard.id} (blocks stacked 0.46x RoF / 2.32x heat / +4 pierce tight shotgun)`,
            );
          }
        }
        const heatRateMult = eff.fireRateMultiplier * eff.heatPerShotMultiplier;
        // [Commit 5T / R36-SYS-1] Fail closed when firstPierceHeatRefundRatio is explicitly present and out-of-range (<0, >=1, or non-finite) instead of silently substituting 0.14
        const rawPierceRefundVal = (eff as unknown as Record<string, unknown>).firstPierceHeatRefundRatio;
        let pierceRefund = 0.14;
        if (rawPierceRefundVal !== undefined) {
          const parsedRefund = typeof rawPierceRefundVal === 'number' ? rawPierceRefundVal : Number.NaN;
          if (!isFiniteNum(parsedRefund) || parsedRefund < 0 || parsedRefund >= 1) {
            errors.push(
              `expansionCard[${expCard.id}][choke_bore_sabot]: firstPierceHeatRefundRatio (${String(rawPierceRefundVal)}) must be a finite number in [0, 1)`,
            );
            pierceRefund = 0;
          } else {
            pierceRefund = parsedRefund;
          }
        }
        const pierceSustainBreaches: string[] = [];
        const hasPooledCooling = maxCoolTuningBonus > 0 || maxCoolHeatCapBonus > 0;
        const coolingLabel = coolingTuning?.id ?? 'cooling_capacity';
        for (const t of bundle.turrets) {
          if (expExcl.has(t.id) || !isFiniteNum(t.stats.fireRate) || !isFiniteNum(t.stats.heatPerShot) || !isFiniteNum(t.stats.coolPerSec)) continue;
          const grossT1 = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor * heatRateMult;
          const net0 = grossT1 - t.stats.coolPerSec;
          const sec0 = net0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / net0;
          if (sec0 > 38 + 1e-9) {
            errors.push(
              `expansionCard[${expCard.id}]: turret[${t.id}] 0-tuning Tier-1 continuous fire overheat=${Number.isFinite(sec0) ? sec0.toFixed(1) + 's' : 'Inf'} (> 38s, heatRateMult=${heatRateMult.toFixed(4)}x)`,
            );
          }
          let reportedCoolingBreach = false;
          if (coolingTuning !== undefined && coolingTuning.effect.kind === 'cooling_capacity') {
            const rawMaxSt = coolingTuning.maxStacks;
            const maxSt = isFiniteNum(rawMaxSt) && rawMaxSt > 0 ? Math.min(50, Math.floor(rawMaxSt)) : 5;
            const heatCapBonus = isFiniteNum(coolingTuning.effect.heatCapacityBonus) ? coolingTuning.effect.heatCapacityBonus : 0;
            let firstOver38: { readonly st: number; readonly sec: number; readonly net: number } | undefined;
            let firstInfinite: { readonly st: number; readonly net: number } | undefined;
            for (let st = 1; st <= maxSt; st += 1) {
              const netSt = grossT1 - t.stats.coolPerSec * (1 + coolingTuning.effect.coolRateBonusRatio * st);
              if (netSt <= 0) {
                firstInfinite = { st, net: netSt };
                break;
              }
              const maxHeatSt = HEAT_MAX + heatCapBonus * st;
              const secSt = maxHeatSt / netSt;
              if (firstOver38 === undefined && secSt > 38 + 1e-9) {
                firstOver38 = { st, sec: secSt, net: netSt };
              }
            }
            if (firstInfinite !== undefined) {
              errors.push(
                `expansionCard[${expCard.id}]: turret[${t.id}] with ${firstInfinite.st}x ${coolingTuning.id} reaches infinite Tier-1 sustain (netHeat=${firstInfinite.net.toFixed(3)}/s <= 0)`,
              );
              reportedCoolingBreach = true;
            } else if (firstOver38 !== undefined) {
              errors.push(
                `expansionCard[${expCard.id}]: turret[${t.id}] with ${firstOver38.st}x ${coolingTuning.id} pushes 0-pierce Tier-1 overheat to ${firstOver38.sec.toFixed(1)}s (> 38s, netHeat=${firstOver38.net.toFixed(3)}/s)`,
              );
              reportedCoolingBreach = true;
            }
          }
          // [R34-SYS-3B] Pooled cooling_capacity backstop: catches split-tuning smuggling across 2+ cooling_capacity entries
          if (!reportedCoolingBreach && hasPooledCooling) {
            const netPooled = grossT1 - t.stats.coolPerSec * (1 + maxCoolTuningBonus);
            const secPooled = netPooled <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netPooled;
            if (netPooled <= 0) {
              errors.push(
                `expansionCard[${expCard.id}]: turret[${t.id}] with pooled ${coolingLabel} reaches infinite Tier-1 sustain (netHeat=${netPooled.toFixed(3)}/s <= 0)`,
              );
            } else if (secPooled > 38 + 1e-9) {
              errors.push(
                `expansionCard[${expCard.id}]: turret[${t.id}] with pooled ${coolingLabel} pushes 0-pierce Tier-1 overheat to ${secPooled.toFixed(1)}s (> 38s, netHeat=${netPooled.toFixed(3)}/s)`,
              );
            }
          }
          // [R32-SYS-1b / Commit 5Q] First-pierce heat refund guard (promoted to hard [ERR] post-Q10D)
          if (pierceRefund > 1e-9) {
            const grossPierce = grossT1 * (1 - pierceRefund);
            const netP0 = grossPierce - t.stats.coolPerSec;
            const secP0 = netP0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / netP0;
            let secPMax = secP0;
            if (hasPooledCooling) {
              const netPMax = grossPierce - t.stats.coolPerSec * (1 + maxCoolTuningBonus);
              secPMax = netPMax <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netPMax;
            }
            if (secP0 > 38 + 1e-9 || secPMax > 38 + 1e-9) {
              pierceSustainBreaches.push(
                `turret[${t.id}] 0-tuning=${Number.isFinite(secP0) ? secP0.toFixed(1) + 's' : 'Inf'} / max-fins=${Number.isFinite(secPMax) ? secPMax.toFixed(1) + 's' : 'Inf'}`,
              );
            }
          }
        }
        const pooledHeatCap = maxCoolHeatCapBonus;
        for (const govCard of expansionCardMap.values()) {
          if (govCard.id === expCard.id || !canCoDraft(expCard, govCard)) continue;
          const govEff = govCard.ruleHook.effects.find((e) => e !== null && typeof e === 'object' && e.kind === 'redline_governor_valve');
          if (govEff === undefined || govEff.kind !== 'redline_governor_valve') continue;
          const govExcl = new Set<string>(govCard.draftPolicy.excludedTurrets ?? []);
          // [R33-SYS-2 / R34-SYS-3B] #22 locks passive cooling rate inside Redline, NOT heat capacity: pooled cooling-fins expands Redline band by +pooledHeatCap
          const bandHeat = (HEAT_MAX + pooledHeatCap) * Math.max(0.01, govEff.forcedOverheatRatio - REDLINE_MIN_RATIO);
          for (const t of bundle.turrets) {
            if (expExcl.has(t.id) || govExcl.has(t.id)) continue;
            if (!isFiniteNum(t.stats.fireRate) || !isFiniteNum(t.stats.heatPerShot) || !isFiniteNum(t.stats.coolPerSec)) continue;
            const grossRed = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor * heatRateMult * govEff.redlineHeatMultiplier;
            const netRed = grossRed - t.stats.coolPerSec;
            const hoverSec = netRed <= 1e-6 ? Number.POSITIVE_INFINITY : bandHeat / netRed;
            if (hoverSec > 38 + 1e-9) {
              errors.push(
                `expansionCard[${expCard.id}]: co-draft with ${govCard.id} on turret[${t.id}] stretches Tier-1 Redline hover to ${Number.isFinite(hoverSec) ? hoverSec.toFixed(1) + 's' : 'Inf'} (> 38s, bandHeat=${bandHeat.toFixed(1)}, netHeat=${netRed.toFixed(3)}/s)`,
              );
            }
            if (pierceRefund > 1e-9) {
              const netRedPierce = grossRed * (1 - pierceRefund) - t.stats.coolPerSec;
              if (netRedPierce <= 1e-6) {
                errors.push(
                  `expansionCard[${expCard.id}]: ${(pierceRefund * 100).toFixed(0)}% first-pierce refund co-drafted with ${govCard.id} on turret[${t.id}] reaches infinite Tier-1 Redline hover (netHeat=${netRedPierce.toFixed(3)}/s <= 0)`,
                );
              } else {
                const hoverSecPierce = bandHeat / netRedPierce;
                if (hoverSecPierce > 38 + 1e-9) {
                  pierceSustainBreaches.push(
                    `turret[${t.id}]+${govCard.id} redline-hover=${hoverSecPierce.toFixed(1)}s`,
                  );
                }
              }
            }
          }
        }
        if (pierceSustainBreaches.length > 0) {
          // [Commit 5Q] Promoted from [WARN] to hard [ERR] post-Q10D (#165/#169) anti-regression shield
          errors.push(
            `expansionCard[${expCard.id}][choke_bore_sabot]: ${(pierceRefund * 100).toFixed(0)}% first-pierce heat refund breaches 38s Tier-1 sustain (${pierceSustainBreaches.join('; ')})`,
          );
        }
        // [Commit 5U / R38-SYS-2] Cross-card #32 choke_bore_sabot + #21 throttle_gearshift_surge Tier-1 sustain guard
        for (const gearCard of expansionCardMap.values()) {
          if (gearCard.id === expCard.id || !canCoDraft(expCard, gearCard)) continue;
          const gearEff = gearCard.ruleHook.effects.find(
            (e) => e !== null && typeof e === 'object' && e.kind === 'throttle_gearshift_surge',
          );
          if (
            gearEff === undefined ||
            gearEff.kind !== 'throttle_gearshift_surge' ||
            !isFiniteNum(gearEff.triggerCooldownSec) ||
            gearEff.triggerCooldownSec <= 0 ||
            !isFiniteNum(gearEff.windowSec) ||
            !isFiniteNum(gearEff.staleTierThresholdSec) ||
            !isFiniteNum(gearEff.maxShots) ||
            !isFiniteNum(gearEff.surgeHeatMultiplier) ||
            !isFiniteNum(gearEff.staleTierHeatMultiplier)
          ) {
            continue;
          }
          const gearExcl = new Set<string>(gearCard.draftPolicy.excludedTurrets ?? []);
          const staleSpan = Math.max(0, gearEff.triggerCooldownSec - gearEff.staleTierThresholdSec);
          const warnTurrets: string[] = [];
          const errTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              expExcl.has(t.id) ||
              gearExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              !isFiniteNum(t.stats.coolPerSec)
            ) {
              continue;
            }
            const effFr = t.stats.fireRate * eff.fireRateMultiplier;
            const shotsPerCycle = Math.max(1, gearEff.triggerCooldownSec * effFr);
            const surgeShots = Math.min(
              shotsPerCycle,
              gearEff.maxShots,
              Math.floor(gearEff.windowSec * effFr) + 1,
            );
            const staleShots = Math.min(Math.max(0, shotsPerCycle - surgeShots), staleSpan * effFr);
            const normalShots = Math.max(0, shotsPerCycle - surgeShots - staleShots);
            const discHeat =
              (surgeShots * gearEff.surgeHeatMultiplier +
                normalShots +
                staleShots * gearEff.staleTierHeatMultiplier) /
              shotsPerCycle;
            const gross0NoPierce = t.stats.fireRate * t.stats.heatPerShot * heatRateMult * discHeat * minGrossHeatFactor;
            const net0NoPierce = gross0NoPierce - t.stats.coolPerSec;
            const sec0NoPierce = net0NoPierce <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / net0NoPierce;
            const grossP = gross0NoPierce * (1 - pierceRefund);
            const netP0 = grossP - t.stats.coolPerSec;
            const secP0 = netP0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / netP0;
            let secPMax = secP0;
            if (hasPooledCooling) {
              const netPMax = grossP - t.stats.coolPerSec * (1 + maxCoolTuningBonus);
              secPMax = netPMax <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netPMax;
            }
            const fmtSec = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
            if (discHeat < 0.7 - 1e-9 || sec0NoPierce > 120 + 1e-9) {
              errTurrets.push(`${t.id}(disc=${discHeat.toFixed(3)}x,0-pierce=${fmtSec(sec0NoPierce)})`);
            } else if (secP0 > 38 + 1e-9 || secPMax > 38 + 1e-9) {
              warnTurrets.push(`${t.id}(0-tun=${fmtSec(secP0)},fins=${fmtSec(secPMax)})`);
            }
          }
          if (errTurrets.length > 0) {
            errors.push(
              `cross-card choke+gearshift: ${expCard.id} + ${gearCard.id} breaches hard Tier-1 sustain ceiling on [${errTurrets.join(', ')}]`,
            );
          }
          if (warnTurrets.length > 0) {
            warnings.push(
              `cross-card choke+gearshift: ${expCard.id} + ${gearCard.id} stretches Tier-1 sustain > 38s on [${warnTurrets.join(', ')}]`,
            );
          }
        }
        // [Commit 5X / R41-T3] Cross-card #32 choke_bore_sabot + #02 kill_heat_vent Tier-1 sustain guard
        for (const kvCard of allCardsWithEffects) {
          if (kvCard.id === expCard.id || !canCoDraft(expCard, kvCard)) continue;
          const kvEff = kvCard.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'kill_heat_vent',
          ) as Record<string, unknown> | undefined;
          if (kvEff === undefined) continue;
          const passiveCoolMult = Number(kvEff.passiveCoolMultiplier);
          const maxRefundPerSec = Number(kvEff.maxHeatRefundPerSec);
          if (!isFiniteNum(passiveCoolMult) || passiveCoolMult < 0 || !isFiniteNum(maxRefundPerSec) || maxRefundPerSec <= 0) {
            continue;
          }
          const kvExcl = new Set<string>(kvCard.draftPolicy.excludedTurrets ?? []);
          const warnTurrets: string[] = [];
          const errTurrets: string[] = [];
          const fmtSec = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
          for (const t of bundle.turrets) {
            if (
              expExcl.has(t.id) ||
              kvExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              !isFiniteNum(t.stats.coolPerSec)
            ) {
              continue;
            }
            const gross1p = t.stats.fireRate * t.stats.heatPerShot * heatRateMult * (1 - pierceRefund) * minGrossHeatFactor;
            const cool0 = t.stats.coolPerSec * passiveCoolMult + maxRefundPerSec;
            const net0 = gross1p - cool0;
            const sec0 = net0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / net0;
            let secMax = sec0;
            if (hasPooledCooling) {
              const coolMax = t.stats.coolPerSec * (1 + maxCoolTuningBonus) * passiveCoolMult + maxRefundPerSec;
              const netMax = gross1p - coolMax;
              secMax = netMax <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netMax;
            }
            if (!Number.isFinite(sec0) || !Number.isFinite(secMax) || sec0 > 120 + 1e-9) {
              errTurrets.push(`${t.id}(0-tun=${fmtSec(sec0)},fins=${fmtSec(secMax)})`);
            } else if (sec0 > 38 + 1e-9 || secMax > 38 + 1e-9) {
              warnTurrets.push(`${t.id}(0-tun=${fmtSec(sec0)},fins=${fmtSec(secMax)})`);
            }
          }
          if (errTurrets.length > 0) {
            errors.push(
              `cross-card choke+kill-vent: ${expCard.id} + ${kvCard.id} breaches hard Tier-1 sustain ceiling (>120s 0-tun or pooled Inf) on [${errTurrets.join(', ')}]`,
            );
          }
          if (warnTurrets.length > 0) {
            warnings.push(
              `cross-card choke+kill-vent: ${expCard.id} + ${kvCard.id} stretches Tier-1 sustain > 38s on [${warnTurrets.join(', ')}]`,
            );
          }
        }
      }

      // [R28-D4 / R30-A6] #45 slag_contagion_spread lacks a declarative status-source prerequisite when cleanTargetDamageMultiplier < 1
      if (eff.kind === 'slag_contagion_spread' && isFiniteNum(eff.cleanTargetDamageMultiplier) && eff.cleanTargetDamageMultiplier < 1 - 1e-9) {
        const hasStatusGate =
          expCard.draftPolicy.requiresStatusSource === true || expCard.draftPolicy.requiresBurnSource === true;
        const nonNativeCount = bundle.turrets.filter(
          (t) =>
            !expExcl.has(t.id) &&
            !(isFiniteNum(t.stats.burnDurationSec) && t.stats.burnDurationSec > 0 && isFiniteNum(t.stats.burnDps) && t.stats.burnDps > 0),
        ).length;
        if (!hasStatusGate && nonNativeCount > 0) {
          errors.push(
            `expansionCard[${expCard.id}]: slag_contagion_spread has no status-source draft prerequisite (${nonNativeCount} eligible turret(s) risk pure ${Math.round((eff.cleanTargetDamageMultiplier - 1) * 100)}% clean-target debuff on cold draft)`,
          );
        }
      }

      // [R28-D4] #46 shred_resonance_arc drafting before earliest shielded/hard (>= minTargetHardness) tide
      if (eff.kind === 'shred_resonance_arc' && isFiniteNum(eff.minTargetHardness) && isFiniteNum(expCard.draftPolicy.minTide)) {
        // [Commit 6N / R63-2] Monitor dead zero-shred T5 offers (shredPerArc >= 0.20 without armor-shred draft gate while eligible turrets start at 0 base shred)
        if (isFiniteNum(eff.shredPerArc) && eff.shredPerArc >= 0.2 - 1e-9) {
          const zeroShredTurrets = bundle.turrets.filter(
            (t) =>
              !expExcl.has(t.id) &&
              (!isFiniteNum(t.stats.armorShred) || t.stats.armorShred < eff.shredPerArc - 1e-9),
          );
          if (zeroShredTurrets.length > 0) {
            warnings.push(
              `expansionCard[${expCard.id}][shred_resonance_arc]: offers at Tide ${expCard.draftPolicy.minTide} with zero-shred prerequisite (shredPerArc=${(eff.shredPerArc * 100).toFixed(0)}%, ${zeroShredTurrets.length}/${bundle.turrets.length} turret(s) start below shredPerArc and risk 0 arcs while paying soft-target tax)`,
            );
          }
        }
        // [Commit 6N / R63-2 + Commit 6T / R68-6] Monitor co-draftable #09 alternating_salvo_polarity (even volleys zero armor shred, engine.ts:7540)
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'alternating_salvo_polarity',
            )
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const sharedTurrets = bundle.turrets
              .filter((t) => !expExcl.has(t.id) && !otherExcl.has(t.id))
              .map((t) => t.id);
            if (sharedTurrets.length > 0) {
              warnings.push(
                `cross-card polarity+shred-resonance: ${other.id} even volleys zero armor shred (engine.ts:7540), silencing ${expCard.id} arcs on 50% of volleys on [${sharedTurrets.join(', ')}]`,
              );
            }
          }
        }
        let earliestHeavyTide = Number.POSITIVE_INFINITY;
        for (const tide of bundle.tides) {
          const rep = bundle.expansionTideReplacements?.[tide.tideNumber];
          const baseCounts = new Map<string, number>();
          for (const g of tide.groups) {
            if (!isFiniteNum(g.count) || g.count <= 0) continue;
            baseCounts.set(g.ashlingId, (baseCounts.get(g.ashlingId) ?? 0) + g.count);
          }
          if (rep?.reduceCounts !== undefined) {
            for (const [aid, cut] of Object.entries(rep.reduceCounts)) {
              if (isFiniteNum(cut) && cut > 0) {
                baseCounts.set(aid, Math.max(0, (baseCounts.get(aid) ?? 0) - cut));
              }
            }
          }
          let hasHeavyGroup = false;
          for (const [aid, cnt] of baseCounts.entries()) {
            if (cnt <= 0) continue;
            const a = heavyAshlingPool.get(aid);
            if (a !== undefined && (a.shield > 0 || a.armorHardness >= eff.minTargetHardness - 1e-9)) {
              hasHeavyGroup = true;
              break;
            }
          }
          const hasHeavyRep =
            rep?.addGroups?.some((g) => {
              if (!isFiniteNum(g.count) || g.count <= 0) return false;
              const a = heavyAshlingPool.get(g.ashlingId);
              return a !== undefined && (a.shield > 0 || a.armorHardness >= eff.minTargetHardness - 1e-9);
            }) ?? false;
          const hasHeavyTb =
            bundle.tidebringers?.some(
              (tb) =>
                tb.tideNumber === tide.tideNumber &&
                tb.phases.some((p) => p.shieldGrantRatio > 0 || p.armorHardness >= eff.minTargetHardness - 1e-9),
            ) ?? false;
          if (hasHeavyGroup || hasHeavyRep || hasHeavyTb) {
            earliestHeavyTide = Math.min(earliestHeavyTide, tide.tideNumber);
          }
        }
        // Live sim passes upcomingTide = state.tide + 1 into canDraftCard (src/sim/upgrades.ts:464, :490, :656; matches #31 at L3962)
        const firstDraftTide = RULE_CARD_DRAFT_TIDES.find((tn) => tn + 1 >= expCard.draftPolicy.minTide);
        if (firstDraftTide !== undefined) {
          const firstPlayedTide = firstDraftTide + 1;
          if (Number.isFinite(earliestHeavyTide) && firstPlayedTide < earliestHeavyTide) {
            errors.push(
              `expansionCard[${expCard.id}]: minTide=${expCard.draftPolicy.minTide} drafts after T${firstDraftTide} into T${firstPlayedTide} with 0 shielded/hard (>=${eff.minTargetHardness.toFixed(2)}) targets (earliest heavy tide is T${earliestHeavyTide})`,
            );
          }
        }
      }

      // [R28-D5] #53 emergency_bulkhead_last_stand per-tide 1-HP lock interactions with #03 & #06
      if (eff.kind === 'emergency_bulkhead_last_stand' && isFiniteNum(eff.fireRateBoostMultiplier)) {
        for (const baseCard of bundle.cards) {
          if (!canCoDraft(expCard, baseCard)) continue;
          const baseExcl = new Set<string>(baseCard.draftPolicy.excludedTurrets ?? []);
          const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !baseExcl.has(t.id));
          if (!hasSharedTurret) continue;
          const adrEff = baseCard.ruleHook.effects.find((e) => e !== null && typeof e === 'object' && e.kind === 'missing_hp_overdrive');
          if (adrEff !== undefined && adrEff.kind === 'missing_hp_overdrive') {
            // [R31A-3] Live runtime hard-caps combined survival fire-rate multiplier at 2.50x (src/sim/cardsExpansion.ts:8060-8075);
            // keep uncapped >= 3.0x hard error as anti-data-inflation ceiling while tracking live 2.50x cap parity.
            const maxT1Mult = (1 + 9.9 * adrEff.fireRatePer10PctMissing) * eff.fireRateBoostMultiplier;
            const cappedT1Mult = Math.min(2.5, maxT1Mult);
            if (maxT1Mult >= 3.0 - 1e-9) {
              errors.push(
                `expansionCard[${expCard.id}]: per-tide 1-HP lock co-drafts with ${baseCard.id} for uncapped ${maxT1Mult.toFixed(2)}x T1 (runtime-capped ${cappedT1Mult.toFixed(2)}x T1 / ${(cappedT1Mult * 1.55).toFixed(2)}x T3) fire rate during ${eff.invulnDurationSec}s invulnerability`,
              );
            }
          }
          const surgeEff = baseCard.ruleHook.effects.find((e) => e !== null && typeof e === 'object' && e.kind === 'tide_rush_wager');
          // [R30-A3] Commit Q6 floors hullLossInTide at >= minHullLossRatioOnTrigger (default 10% maxHp) on lethal bulkhead clamp
          const minTriggerLoss = isFiniteNum(eff.minHullLossRatioOnTrigger) ? eff.minHullLossRatioOnTrigger : 0.1;
          if (
            surgeEff !== undefined &&
            surgeEff.kind === 'tide_rush_wager' &&
            isFiniteNum(surgeEff.cleanClearMaxHullLossRatio) &&
            surgeEff.cleanClearMaxHullLossRatio > 0 &&
            minTriggerLoss <= surgeEff.cleanClearMaxHullLossRatio + 1e-9
          ) {
            warnings.push(
              `expansionCard[${expCard.id}]: lethal 1-HP clamp co-drafts with ${baseCard.id} (clamped hullLossInTide >= 10% maxHp still falls inside cleanClearMaxHullLossRatio=${surgeEff.cleanClearMaxHullLossRatio})`,
            );
          }
        }
      }

      // [Commit 6E / Batch 4 Cross-Card & Sustain Guards] (#34/#40/#51/#54/#58)
      if (eff.kind === 'rail_corridor_protocol_tide') {
        const innerGapPx873 =
          isFiniteNum(eff.rightRailX) && isFiniteNum(eff.leftRailX) && isFiniteNum(eff.halfJitterPx)
            ? eff.rightRailX - eff.leftRailX - 2 * eff.halfJitterPx
            : 0;
        const centerGapPx873 =
          isFiniteNum(eff.rightRailX) && isFiniteNum(eff.leftRailX) ? eff.rightRailX - eff.leftRailX : 0;
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            other.effects.some(
              (e) =>
                e !== null &&
                typeof e === 'object' &&
                (e as Record<string, unknown>).kind === 'corridor_chokepoint_compression',
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}][rail_corridor_protocol_tide]: must conflict with ${other.id} (mutually exclusive corridor geometry)`,
            );
          }
          // [Commit 7K / R87-3] Cross-rail geometry lockout against #47 twin_beam_filament (166px > 165px) and #43 pain_shackle_link (190px > 180px)
          const otherExcl873 = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const shared873 = bundle.turrets
            .filter((t) => !expExcl.has(t.id) && !otherExcl873.has(t.id))
            .map((t) => t.id);
          if (shared873.length > 0 && innerGapPx873 > 0) {
            const filEff873 = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'twin_beam_filament',
            ) as Record<string, unknown> | undefined;
            if (filEff873 !== undefined && isFiniteNum(filEff873.maxDistanceRoadUnits)) {
              const maxSpanPx = filEff873.maxDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
              if (innerGapPx873 > maxSpanPx + 1e-9) {
                warnings.push(
                  `cross-card rail-corridor+cross-lane-max-dist: ${expCard.id} minimum inner rail gap ${innerGapPx873.toFixed(0)}px > ${other.id} max span ${maxSpanPx.toFixed(0)}px (0% cross-rail filaments; single-rail 0.704x DPS on [${shared873.join(', ')}]; src/data/cardsExpansion.ts:2098-2104,2137-2144; src/sim/cardsExpansion.ts:14141)`,
                );
              }
            }
            const shackleEff873 = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'pain_shackle_link',
            ) as Record<string, unknown> | undefined;
            if (shackleEff873 !== undefined && isFiniteNum(shackleEff873.linkMaxDistRoadUnits)) {
              const maxLinkPx = shackleEff873.linkMaxDistRoadUnits * ROAD_TO_WORLD_SCALE;
              if (centerGapPx873 > maxLinkPx + 1e-9) {
                warnings.push(
                  `cross-card rail-corridor+cross-lane-max-dist: ${expCard.id} rail-center gap ${centerGapPx873.toFixed(0)}px > ${other.id} max link ${maxLinkPx.toFixed(0)}px (0% rail-center shackles on [${shared873.join(', ')}]; src/data/cardsExpansion.ts:2098-2104,1527; src/sim/cardsExpansion.ts:6068)`,
                );
              }
            }
          }
        }
      }

      if (eff.kind === 'shatter_breach_charge') {
        // [Commit 6M / R61-1] Monitor #40 near-free solo shield tax (>0.88x with 0% non-shield downside), #40+#07 downside inversion (>1.0x), and #40+#17 secondary cone break cascade
        const eff40ShieldMult = isFiniteNum(eff.shieldDamageEfficiencyMultiplier) ? eff.shieldDamageEfficiencyMultiplier : 1;
        if (eff40ShieldMult > 0.88 + 1e-9) {
          warnings.push(
            `expansionCard[${expCard.id}][shatter_breach_charge]: shieldDamageEfficiencyMultiplier (${eff40ShieldMult.toFixed(2)}x > 0.88x) leaves near-free solo tax (0% non-shield downside)`,
          );
        }
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id));
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'casing_bypass_core',
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}][shatter_breach_charge]: must conflict with ${other.id} (shield-bypass vs shield-shatter conflict)`,
            );
          }
          if (!hasSharedTurret) continue;
          const coldEff40 = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'cold_bore_burst',
          ) as Record<string, unknown> | undefined;
          if (coldEff40 !== undefined) {
            const csm = Number(coldEff40.coldShieldDamageMultiplier);
            if (isFiniteNum(csm) && csm > 1 && eff40ShieldMult * csm > 1 + 1e-9) {
              warnings.push(
                `cross-card shatter-breach+cold-bore: ${expCard.id} (${eff40ShieldMult.toFixed(2)}x) + ${other.id} (${csm.toFixed(2)}x) inverts shield tax to ${(eff40ShieldMult * csm).toFixed(3)}x on shared turrets`,
              );
            }
          }
          // [Commit 6X / R75-1] Monitor #40 (0.94x) + #09 oddShieldDamageMultiplier (>1.0) shield-tax inversion
          const altEff40 = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'alternating_salvo_polarity',
          ) as Record<string, unknown> | undefined;
          if (altEff40 !== undefined) {
            const osm = Number(altEff40.oddShieldDamageMultiplier);
            if (isFiniteNum(osm) && osm > 1 && eff40ShieldMult * osm > 1 + 1e-9) {
              warnings.push(
                `cross-card shatter-breach+polarity-shield: ${expCard.id} (${eff40ShieldMult.toFixed(2)}x) + ${other.id} (${osm.toFixed(2)}x) inverts shield tax to ${(eff40ShieldMult * osm).toFixed(3)}x on shared turrets`,
              );
            }
          }
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'armor_break_salvage_surge',
            )
          ) {
            warnings.push(
              `cross-card shatter-breach+salvage: ${expCard.id} + ${other.id} cascades #17 strip before #40 cone and re-triggers #17 (engine.ts:4463-4472 depth=0) on secondary cone breaks`,
            );
          }
        }
        if (isFiniteNum(expCard.draftPolicy.minTide)) {
          let earliestShieldedTide = Number.POSITIVE_INFINITY;
          for (const tide of bundle.tides) {
            const rep = bundle.expansionTideReplacements?.[tide.tideNumber];
            const baseCounts = new Map<string, number>();
            for (const g of tide.groups) {
              if (!isFiniteNum(g.count) || g.count <= 0) continue;
              baseCounts.set(g.ashlingId, (baseCounts.get(g.ashlingId) ?? 0) + g.count);
            }
            if (rep?.reduceCounts !== undefined) {
              for (const [aid, cut] of Object.entries(rep.reduceCounts)) {
                if (isFiniteNum(cut) && cut > 0) {
                  baseCounts.set(aid, Math.max(0, (baseCounts.get(aid) ?? 0) - cut));
                }
              }
            }
            let hasShielded = false;
            for (const [aid, cnt] of baseCounts.entries()) {
              if (cnt <= 0) continue;
              const a = heavyAshlingPool.get(aid);
              if (a !== undefined && a.shield > 0) {
                hasShielded = true;
                break;
              }
            }
            if (!hasShielded && rep?.addGroups !== undefined) {
              hasShielded = rep.addGroups.some((g) => {
                if (!isFiniteNum(g.count) || g.count <= 0) return false;
                const a = heavyAshlingPool.get(g.ashlingId);
                return a !== undefined && a.shield > 0;
              });
            }
            if (!hasShielded && bundle.tidebringers !== undefined) {
              hasShielded = bundle.tidebringers.some(
                (tb) => tb.tideNumber === tide.tideNumber && tb.phases.some((p) => p.shieldGrantRatio > 0),
              );
            }
            if (hasShielded) {
              earliestShieldedTide = Math.min(earliestShieldedTide, tide.tideNumber);
            }
          }
          const firstDraftTide = RULE_CARD_DRAFT_TIDES.find((tn) => tn + 1 >= expCard.draftPolicy.minTide);
          if (firstDraftTide !== undefined && Number.isFinite(earliestShieldedTide)) {
            const firstPlayedTide = firstDraftTide + 1;
            if (firstPlayedTide < earliestShieldedTide) {
              errors.push(
                `expansionCard[${expCard.id}][shatter_breach_charge]: minTide=${expCard.draftPolicy.minTide} drafts after T${firstDraftTide} into T${firstPlayedTide} with 0 shielded targets (earliest shielded tide is T${earliestShieldedTide})`,
              );
            }
          }
        }
      }

      if (eff.kind === 'slag_plate_converter') {
        const forbiddenPartnerKinds = new Set([
          'manual_vent_barrier',
          'aegis_shield_discharge',
          'kinetic_bulwark_slam',
          'thermal_shield_capacitor',
          'weld_drone_bay',
          'missing_hp_overdrive',
          'cryo_inversion_redline',
        ]);
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && forbiddenPartnerKinds.has(String((e as Record<string, unknown>).kind ?? '')),
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}][slag_plate_converter]: must conflict with ${other.id}`,
            );
          }
        }
        if (isFiniteNum(eff.shieldedCoolMultiplier) && eff.shieldedCoolMultiplier > 1 + 1e-9) {
          const warn51: string[] = [];
          const err51: string[] = [];
          const fmtSec = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
          for (const t of bundle.turrets) {
            if (
              expExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              !isFiniteNum(t.stats.coolPerSec)
            ) {
              continue;
            }
            const gross = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
            const net0 = gross - t.stats.coolPerSec * eff.shieldedCoolMultiplier;
            const sec0 = net0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / net0;
            const netFins = gross - t.stats.coolPerSec * (1 + maxCoolTuningBonus) * eff.shieldedCoolMultiplier;
            const secFins = netFins <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netFins;
            if (!Number.isFinite(sec0)) {
              err51.push(`${t.id}(0-tun=Inf)`);
            } else if (sec0 > 38 + 1e-9 || secFins > 38 + 1e-9) {
              warn51.push(`${t.id}(0-tun=${fmtSec(sec0)},fins=${fmtSec(secFins)})`);
            }
          }
          if (err51.length > 0) {
            errors.push(
              `expansionCard[${expCard.id}][slag_plate_converter]: shieldedCoolMultiplier (${eff.shieldedCoolMultiplier}x) grants infinite 0-tuning Tier-1 sustain on [${err51.join(', ')}]`,
            );
          } else if (warn51.length > 0) {
            warnings.push(
              `expansionCard[${expCard.id}][slag_plate_converter]: shielded Tier-1 sustain exceeds 38s while barrier active on [${warn51.join(', ')}]`,
            );
          }
          // [Commit 6E / R50-3] Cross-card #51 + #58 / #21 infinite Tier-1 sustain & #51 runaway barrier ceiling monitors
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const sinkEff = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'thermal_sink_tower_deploy',
            ) as Record<string, unknown> | undefined;
            if (sinkEff !== undefined) {
              const sinkCool = Number(sinkEff.bonusCoolPerSecPerTower);
              const sinkMaxTowers = Number(sinkEff.maxActiveTowers);
              if (isFiniteNum(sinkCool) && sinkCool > 0) {
                const nTowers =
                  isFiniteNum(sinkMaxTowers) && Number.isInteger(sinkMaxTowers) && sinkMaxTowers >= 1
                    ? sinkMaxTowers
                    : 1;
                const peakSinkCool = sinkCool * (1 + 0.5 * (nTowers - 1));
                const infTurrets: string[] = [];
                for (const t of bundle.turrets) {
                  if (
                    expExcl.has(t.id) ||
                    otherExcl.has(t.id) ||
                    !isFiniteNum(t.stats.fireRate) ||
                    t.stats.fireRate <= 0 ||
                    !isFiniteNum(t.stats.heatPerShot) ||
                    !isFiniteNum(t.stats.coolPerSec)
                  ) {
                    continue;
                  }
                  const gross = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
                  const cool51AndSink = t.stats.coolPerSec * (1 + maxCoolTuningBonus) * eff.shieldedCoolMultiplier + peakSinkCool;
                  if (gross - cool51AndSink <= 1e-6) {
                    infTurrets.push(t.id);
                  }
                }
                if (infTurrets.length > 0) {
                  warnings.push(
                    `cross-card slag-plate+thermal-sink: ${expCard.id} + ${other.id} reaches infinite Tier-1 sustain under pooled cooling on [${infTurrets.join(', ')}]`,
                  );
                }
              }
            }
            const gearEff = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'throttle_gearshift_surge',
            ) as Record<string, unknown> | undefined;
            if (gearEff !== undefined) {
              const infGear: string[] = [];
              const trigCd = Number(gearEff.triggerCooldownSec);
              const winSec = Number(gearEff.windowSec);
              const staleSec = Number(gearEff.staleTierThresholdSec);
              const maxS = Number(gearEff.maxShots);
              const sHeat = Number(gearEff.surgeHeatMultiplier);
              const stHeat = Number(gearEff.staleTierHeatMultiplier);
              if (
                isFiniteNum(trigCd) &&
                trigCd > 0 &&
                isFiniteNum(winSec) &&
                isFiniteNum(staleSec) &&
                isFiniteNum(maxS) &&
                isFiniteNum(sHeat) &&
                isFiniteNum(stHeat)
              ) {
                const staleSpan = Math.max(0, trigCd - staleSec);
                for (const t of bundle.turrets) {
                  if (
                    expExcl.has(t.id) ||
                    otherExcl.has(t.id) ||
                    !isFiniteNum(t.stats.fireRate) ||
                    t.stats.fireRate <= 0 ||
                    !isFiniteNum(t.stats.heatPerShot) ||
                    !isFiniteNum(t.stats.coolPerSec)
                  ) {
                    continue;
                  }
                  const shotsCycle = Math.max(1, trigCd * t.stats.fireRate);
                  const surgeShots = Math.min(shotsCycle, maxS, Math.floor(winSec * t.stats.fireRate) + 1);
                  const staleShots = Math.min(Math.max(0, shotsCycle - surgeShots), staleSpan * t.stats.fireRate);
                  const normShots = Math.max(0, shotsCycle - surgeShots - staleShots);
                  const cycleHeatMult = (surgeShots * sHeat + normShots + staleShots * stHeat) / shotsCycle;
                  const gross = t.stats.fireRate * t.stats.heatPerShot * cycleHeatMult * minGrossHeatFactor;
                  if (gross - t.stats.coolPerSec * eff.shieldedCoolMultiplier <= 1e-6) {
                    infGear.push(t.id);
                  }
                }
                if (infGear.length > 0) {
                  warnings.push(
                    `cross-card slag-plate+gearshift: ${expCard.id} + ${other.id} reaches infinite 0-tuning Tier-1 sustain on [${infGear.join(', ')}]`,
                  );
                }
              }
            }
            // [Commit 6I / R57-SYS-1] Cross-card #51 + #02 kill_heat_vent zero-tuning / pooled Tier-1 sustain monitor
            const kvEff51 = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'kill_heat_vent',
            ) as Record<string, unknown> | undefined;
            if (kvEff51 !== undefined) {
              const kvCoolMult = Number(kvEff51.passiveCoolMultiplier);
              const kvRefundCap = Number(kvEff51.maxHeatRefundPerSec);
              if (isFiniteNum(kvCoolMult) && kvCoolMult > 0 && isFiniteNum(kvRefundCap) && kvRefundCap > 0) {
                const kvWarn51: string[] = [];
                const kvErr51: string[] = [];
                const fmtS = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
                for (const t of bundle.turrets) {
                  if (
                    expExcl.has(t.id) ||
                    otherExcl.has(t.id) ||
                    !isFiniteNum(t.stats.fireRate) ||
                    t.stats.fireRate <= 0 ||
                    !isFiniteNum(t.stats.heatPerShot) ||
                    !isFiniteNum(t.stats.coolPerSec)
                  ) {
                    continue;
                  }
                  const gross = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
                  const cool0 = t.stats.coolPerSec * kvCoolMult * eff.shieldedCoolMultiplier + kvRefundCap;
                  const coolFins = t.stats.coolPerSec * (1 + maxCoolTuningBonus) * kvCoolMult * eff.shieldedCoolMultiplier + kvRefundCap;
                  const net0 = gross - cool0;
                  const netFins = gross - coolFins;
                  const sec0 = net0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / net0;
                  const secFins = netFins <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netFins;
                  if (cool0 - gross > 6 + 1e-9) {
                    kvErr51.push(`${t.id}(surplus=${(cool0 - gross).toFixed(2)}/s)`);
                  } else if (!Number.isFinite(sec0) || sec0 > 38 + 1e-9 || !Number.isFinite(secFins) || secFins > 38 + 1e-9) {
                    kvWarn51.push(`${t.id}(0-tun=${fmtS(sec0)},pooled=${fmtS(secFins)})`);
                  }
                }
                if (kvErr51.length > 0) {
                  errors.push(
                    `cross-card slag-plate+kill-vent: ${expCard.id} + ${other.id} exceeds +6/s 0-tuning Tier-1 cooling surplus on [${kvErr51.join(', ')}]`,
                  );
                } else if (kvWarn51.length > 0) {
                  warnings.push(
                    `cross-card slag-plate+kill-vent: ${expCard.id} + ${other.id} stretches shielded Tier-1 sustain > 38s/Inf on [${kvWarn51.join(', ')}]`,
                  );
                }
              }
            }
          }
        }
        // [Commit 6E R2 / P1-3] Evaluate un-wiped cross-tide barrier cap independently of shieldedCoolMultiplier (including 1.0x)
        const ratioLabel51 = isFiniteNum(eff.barrierCapMaxHpRatio)
          ? `${Math.round(eff.barrierCapMaxHpRatio * 100)}% maxHp`
          : `${String(eff.barrierCapMaxHpRatio)} maxHp`;
        const hasHighPerTide51 = isFiniteNum(eff.maxBarrierPerTide) && eff.maxBarrierPerTide > 36;
        const hasHighRatio51 = isFiniteNum(eff.barrierCapMaxHpRatio) && eff.barrierCapMaxHpRatio > 0.5 + 1e-9;
        if (hasHighPerTide51 || hasHighRatio51) {
          warnings.push(
            `expansionCard[${expCard.id}][slag_plate_converter]: un-wiped cross-tide barrier cap (${ratioLabel51}, maxBarrierPerTide=${String(eff.maxBarrierPerTide)}) exceeds 50% maxHp / 36 per-tide monitor ceiling`,
          );
          // [Commit 6G / R53-2] Monitor co-draftable #51 + #06 clean-clear bypass when barrier cap exceeds 50%/36
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            if (
              other.effects.some(
                (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'tide_rush_wager',
              )
            ) {
              warnings.push(
                `cross-card slag-plate+blood-surge: ${expCard.id} + ${other.id} allows un-wiped ${ratioLabel51} cross-tide barrier to protect clean-clear wager uptime without hullLoss`,
              );
            }
          }
        }
        // [Commit 6I R2 / R57-SYS-2] Monitor co-draftable #51 + #04/#24 un-wiped overheat barrier whenever #51 grants positive barrier AND shares >= 1 eligible turret
        const hasPositiveBarrier51 =
          (isFiniteNum(eff.maxBarrierPerTide) && eff.maxBarrierPerTide > 0) ||
          (isFiniteNum(eff.barrierCapMaxHpRatio) && eff.barrierCapMaxHpRatio > 0);
        if (hasPositiveBarrier51) {
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id));
            if (!hasSharedTurret) continue;
            if (
              other.effects.some(
                (e) =>
                  e !== null &&
                  typeof e === 'object' &&
                  ((e as Record<string, unknown>).kind === 'overheat_blast' ||
                    (e as Record<string, unknown>).kind === 'furnace_overpressure_chamber'),
              )
            ) {
              warnings.push(
                `cross-card slag-plate+overheat: ${expCard.id} + ${other.id} keeps un-wiped ${ratioLabel51} cross-tide barrier intact across intentional overheat cycles (engine only wipes #16/#49/#50)`,
              );
            }
            // [Commit 6K / R59-SYS-4 -> Commit 6L P2-2/3 -> Commit 6M P2-2] Monitor co-draftable #51 + #17 full-HP barrier conversion snowball
            // (engine.ts:3904 converts #17 & tide.ts:2823 converts tide-clear at 100% HP)
            const salvageEff = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'armor_break_salvage_surge',
            ) as Record<string, unknown> | undefined;
            if (salvageEff !== undefined && isFiniteNum(eff.conversionMultiplier) && eff.conversionMultiplier > 0) {
              const rawCap17 = Number(salvageEff.maxHealPerTide);
              const salvageHealCap = isFiniteNum(rawCap17) && rawCap17 > 0 ? rawCap17 : 0;
              if (salvageHealCap > 0) {
                const salvageBarrier = salvageHealCap * eff.conversionMultiplier;
                const tideClearBarrier = 10 * eff.conversionMultiplier;
                const rawTotalBarrier = salvageBarrier + tideClearBarrier;
                const effectivePerTideBarrier =
                  isFiniteNum(eff.maxBarrierPerTide) && eff.maxBarrierPerTide > 0
                    ? Math.min(eff.maxBarrierPerTide, rawTotalBarrier)
                    : rawTotalBarrier;
                const effectiveCombatBarrier = Math.min(effectivePerTideBarrier, salvageBarrier);
                const capRatio51 = isFiniteNum(eff.barrierCapMaxHpRatio) ? eff.barrierCapMaxHpRatio : 0;
                if (effectivePerTideBarrier >= 36 - 1e-9 || (effectiveCombatBarrier >= 18 - 1e-9 && capRatio51 >= 0.5 - 1e-9)) {
                  warnings.push(
                    `cross-card slag-plate+salvage: ${expCard.id} + ${other.id} converts up to +${salvageBarrier.toFixed(1)} combat + +${tideClearBarrier.toFixed(1)} tide-clear = +${effectivePerTideBarrier.toFixed(1)} un-wiped barrier/tide at 100% HP (cap ${ratioLabel51})`,
                  );
                }
              }
            }
            // [Commit 6L / R60-2] Monitor co-draftable #51 + #14 hold-fire field repair barrier conversion snowball
            // (after >=1 hull damage, hp < maxHp persists permanently under #51 -> every tide converts up to +32.4 combat + +12.6 tide-clear = +45.0 un-wiped barrier)
            const fieldRepairEff = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'hold_fire_field_repair',
            ) as Record<string, unknown> | undefined;
            if (fieldRepairEff !== undefined && isFiniteNum(eff.conversionMultiplier) && eff.conversionMultiplier > 0) {
              const rawRepairCap14 = Number(fieldRepairEff.maxRepairPerTide);
              const repairCap14 = isFiniteNum(rawRepairCap14) && rawRepairCap14 > 0 ? rawRepairCap14 : 0;
              const rawTideMult14 = Number(fieldRepairEff.tideRepairMultiplier);
              const tideMult14 = isFiniteNum(rawTideMult14) && rawTideMult14 >= 0 ? rawTideMult14 : 1;
              if (repairCap14 > 0) {
                const fieldRepairBarrier = repairCap14 * eff.conversionMultiplier;
                const tideClearBarrier14 = Math.round(10 * tideMult14) * eff.conversionMultiplier;
                const rawTotalBarrier14 = fieldRepairBarrier + tideClearBarrier14;
                const effectivePerTideBarrier14 =
                  isFiniteNum(eff.maxBarrierPerTide) && eff.maxBarrierPerTide > 0
                    ? Math.min(eff.maxBarrierPerTide, rawTotalBarrier14)
                    : rawTotalBarrier14;
                const effectiveCombatBarrier14 = Math.min(effectivePerTideBarrier14, fieldRepairBarrier);
                const capRatio51 = isFiniteNum(eff.barrierCapMaxHpRatio) ? eff.barrierCapMaxHpRatio : 0;
                if (effectivePerTideBarrier14 >= 36 - 1e-9 || (effectiveCombatBarrier14 >= 18 - 1e-9 && capRatio51 >= 0.5 - 1e-9)) {
                  warnings.push(
                    `cross-card slag-plate+field-repair: ${expCard.id} + ${other.id} converts up to +${fieldRepairBarrier.toFixed(1)} combat + +${tideClearBarrier14.toFixed(1)} tide-clear = +${effectivePerTideBarrier14.toFixed(1)} un-wiped barrier/tide once hp < maxHp (cap ${ratioLabel51})`,
                  );
                }
              }
            }
            // [Commit 6M / R61-2] Monitor co-draftable #51 + #53 emergency_bulkhead_last_stand permanent 1-HP immortality loop
            if (
              other.effects.some(
                (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'emergency_bulkhead_last_stand',
              )
            ) {
              warnings.push(
                `cross-card slag-plate+bulkhead: ${expCard.id} + ${other.id} creates permanent 1-HP immortality loop (per-tide cheat-death + un-wiped cross-tide barrier up to ${ratioLabel51})`,
              );
            }
          }
        }
        // [Commit 6P / R66-1 + Commit 6Q P2-1/P2-3] Monitor #51 slag_plate_converter recommending #14 hold_fire_field_repair in synergyPartnerIds without disclosing hp<maxHp gate (engine.ts:8350) in BOTH summary and hover detailSummary
        const visualMeta51 =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, expCard.id)
            ? bundle.cardVisualMeta[expCard.id]
            : undefined;
        if (
          visualMeta51 !== undefined &&
          visualMeta51 !== null &&
          typeof visualMeta51 === 'object' &&
          !Array.isArray(visualMeta51) &&
          Array.isArray(visualMeta51.synergyPartnerIds)
        ) {
          const summary51 = typeof expCard.ruleHook?.ruleChangeSummary === 'string' ? expCard.ruleHook.ruleChangeSummary : '';
          const detail51 = typeof visualMeta51.detailSummary === 'string' ? visualMeta51.detailSummary : '';
          const hasHpGateToken = (txt: string): boolean =>
            txt.includes('本体受损') || txt.includes('非满血') || txt.includes('受损时');
          const disclosesHpGate =
            hasHpGateToken(summary51) && (detail51.length === 0 || hasHpGateToken(detail51));
          if (!disclosesHpGate) {
            for (const partnerId of visualMeta51.synergyPartnerIds) {
              const partnerCard = allCardsWithEffects.find((c) => c.id === partnerId);
              if (
                partnerCard !== undefined &&
                partnerCard.effects.some(
                  (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'hold_fire_field_repair',
                )
              ) {
                warnings.push(
                  `expansionCard[${expCard.id}][slag_plate_converter]: cardVisualMeta.synergyPartnerIds recommends ${partnerId} without disclosing hp<maxHp gate (engine.ts:8350) — full-HP builds gain 0 weld barrier while losing tide-clear conversion`,
                );
              }
            }
          }
        }
      }

      // [Commit 6E / R50-4 -> Commit 6H / #481 Sync] Cross-card #60 gravity_barricade_rig + #34 rail_corridor_protocol_tide geometric monitor
      // Live src/sim/cardsExpansion.ts:10975 funnels outer wings (<= 160+(rad+10) / >= 380-(rad+10)) directly into barricades;
      // warn only when #34 rails (incl. halfJitterPx) spill inside the inner center chute.
      if (eff.kind === 'gravity_barricade_rig') {
        const rawBarricadeRadius = Number(eff.barricadeRadiusPx);
        const barricadeRadius = isFiniteNum(rawBarricadeRadius) && rawBarricadeRadius > 0 ? rawBarricadeRadius : 18;
        const leftWingEdge = 160 + barricadeRadius + 10;
        const rightWingEdge = 380 - (barricadeRadius + 10);
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          const railEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'rail_corridor_protocol_tide',
          ) as Record<string, unknown> | undefined;
          if (railEff !== undefined) {
            const leftX = Number(railEff.leftRailX);
            const rightX = Number(railEff.rightRailX);
            const rawJitter = Number(railEff.halfJitterPx);
            const halfJitter = isFiniteNum(rawJitter) && rawJitter > 0 ? rawJitter : 0;
            if (isFiniteNum(leftX) && isFiniteNum(rightX) && (leftX + halfJitter > leftWingEdge + 1e-9 || rightX - halfJitter < rightWingEdge - 1e-9)) {
              warnings.push(
                `cross-card gravity-barricade+rail-corridor: ${expCard.id} + ${other.id} places rails inside inner center chute (${leftWingEdge.toFixed(0)}..${rightWingEdge.toFixed(0)}), pulling enemies toward centerX=270 and nullifying barricade chew / #34 mutual-DR`,
              );
            }
          }
        }
      }

      // [Commit 6H / R56-5A -> Commit 6J / R58-SYS-1 -> Commit 6L / R134-5] Solo #58 + #08/#55/#37/slow-cadence partners + maxHeatMultiplier < 1 discrete heat-chunk Redline singularity monitor
      if (eff.kind === 'thermal_sink_tower_deploy' && isFiniteNum(eff.maxHeatMultiplier) && eff.maxHeatMultiplier > 0 && eff.maxHeatMultiplier < 1 - 1e-9) {
        const effMaxHeat = HEAT_MAX * eff.maxHeatMultiplier;
        const redlineMinPct = REDLINE_MIN_RATIO * 100;
        const redlineWidthPct = (REDLINE_MAX_RATIO - REDLINE_MIN_RATIO) * 100;
        // [R134-5] Fold #58's own peak active tower flat cooling (+1.8/s on live 1.2 * (1 + 0.5*(2-1))) into T0 ejection cooling
        const rawTowerCool = isFiniteNum(eff.bonusCoolPerSecPerTower) && eff.bonusCoolPerSecPerTower > 0 ? eff.bonusCoolPerSecPerTower : 0;
        const rawMaxTowers = isFiniteNum(eff.maxActiveTowers) && eff.maxActiveTowers >= 1 ? eff.maxActiveTowers : 1;
        const peakTowerCool58 = rawTowerCool * (1 + 0.5 * (rawMaxTowers - 1));
        const evalRedlineSingularity = (heatMult: number, frMult: number, exclSet: ReadonlySet<string>, coolMult = 1): string[] => {
          const hits: string[] = [];
          for (const t of bundle.turrets) {
            if (exclSet.has(t.id)) continue;
            if (!isFiniteNum(t.stats.fireRate) || t.stats.fireRate <= 0 || !isFiniteNum(t.stats.heatPerShot) || t.stats.heatPerShot <= 0 || !isFiniteNum(t.stats.coolPerSec) || t.stats.coolPerSec <= 0) {
              continue;
            }
            const chargedHeat = t.stats.heatPerShot * heatMult;
            const chargedFr = t.stats.fireRate * frMult;
            const t1SafePct = ((0.96 * effMaxHeat - chargedHeat) / effMaxHeat) * 100;
            const t0ReloadSec = 1 / (chargedFr * THROTTLE_TIERS[0].fireRateMult);
            // Post-#526 Core Slice Q (engine.ts:8195-8196): permanent cool penalty scales both turret cool and #58 flat tower cool
            const effCoolPerSec = (t.stats.coolPerSec + peakTowerCool58) * coolMult;
            const t0NetPct = ((chargedHeat * THROTTLE_TIERS[0].heatPerShotMult - effCoolPerSec * t0ReloadSec) / effMaxHeat) * 100;
            if (t1SafePct < redlineMinPct - 1e-9 && t0NetPct < -redlineWidthPct - 1e-9) {
              hits.push(`${t.id}(T1safe=${t1SafePct.toFixed(1)}%<${redlineMinPct.toFixed(0)}%, T0net=${t0NetPct.toFixed(1)}%<-${redlineWidthPct.toFixed(0)}%)`);
            }
          }
          return hits;
        };
        const soloSingTurrets = evalRedlineSingularity(1, 1, expExcl);
        if (soloSingTurrets.length > 0) {
          warnings.push(
            `expansionCard[${expCard.id}][thermal_sink_tower_deploy]: reduced maxHeat (${effMaxHeat.toFixed(0)}) creates discrete heat-chunk Redline singularity on [${soloSingTurrets.join(', ')}]`,
          );
        }
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const combinedExcl = new Set<string>([...expExcl, ...otherExcl]);
          const chargeEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'charge_release_cadence',
          ) as Record<string, unknown> | undefined;
          if (chargeEff !== undefined) {
            const frMult = Number(chargeEff.fireRateMultiplier);
            const heatMult = Number(chargeEff.heatPerShotMultiplier);
            if (!isFiniteNum(frMult) || frMult <= 0 || !isFiniteNum(heatMult) || heatMult <= 0) continue;
            const revivedTurrets = evalRedlineSingularity(heatMult, frMult, combinedExcl);
            if (revivedTurrets.length > 0) {
              warnings.push(
                `cross-card charge+max-heat: ${other.id} + ${expCard.id} (maxHeat=${effMaxHeat.toFixed(0)}) revives discrete heat-chunk Redline singularity on [${revivedTurrets.join(', ')}]`,
              );
            }
            continue;
          }
          // [Commit 6K / R59-SYS-1] Co-draftable #22 redline_governor_valve + #58 (maxHeatMultiplier < 1):
          // #22 zeroes #58 cooling inside [70%,90%) while #58 compresses forcedOverheat ceiling, collapsing safe Redline band
          const govEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'redline_governor_valve',
          ) as Record<string, unknown> | undefined;
          if (govEff !== undefined) {
            const rawForcedRatio = Number(govEff.forcedOverheatRatio);
            const forcedRatio = isFiniteNum(rawForcedRatio) && rawForcedRatio > REDLINE_MIN_RATIO && rawForcedRatio <= 1 ? rawForcedRatio : REDLINE_MAX_RATIO;
            const rawRedHeatMult = Number(govEff.redlineHeatMultiplier);
            const redHeatMult = isFiniteNum(rawRedHeatMult) && rawRedHeatMult > 0 ? rawRedHeatMult : 1;
            const forcedMaxHeat = forcedRatio * effMaxHeat;
            const redlineMinHeat = REDLINE_MIN_RATIO * effMaxHeat;
            const govTrapTurrets: string[] = [];
            for (const t of bundle.turrets) {
              if (combinedExcl.has(t.id) || !isFiniteNum(t.stats.heatPerShot) || t.stats.heatPerShot <= 0) continue;
              const hT1 = t.stats.heatPerShot * redHeatMult;
              const hT3 = hT1 * THROTTLE_TIERS[3].heatPerShotMult;
              const safeT1Pct = Math.max(0, ((forcedMaxHeat - hT1 - redlineMinHeat) / effMaxHeat) * 100);
              const safeT3Pct = Math.max(0, ((forcedMaxHeat - hT3 - redlineMinHeat) / effMaxHeat) * 100);
              if (safeT3Pct <= 2.5 + 1e-9 || safeT1Pct < 10.0 - 1e-9) {
                govTrapTurrets.push(`${t.id}(T1=${safeT1Pct.toFixed(1)}%,T3=${safeT3Pct.toFixed(1)}%)`);
              }
            }
            if (govTrapTurrets.length > 0) {
              warnings.push(
                `cross-card redline-gov+max-heat: ${other.id} + ${expCard.id} (maxHeat=${effMaxHeat.toFixed(0)}) zeroes sink cooling inside Redline and compresses safe Redline window on [${govTrapTurrets.join(', ')}]`,
              );
            }
            continue;
          }
          // General co-draftable heat-tax or slow-cadence partners (e.g. #55 mainTurretHeatMultiplier=1.08, #37 heatPerShotMultiplier=1.05, or pure fireRateMultiplier < 1)
          let partnerHeatMult = 1;
          let partnerFrMult = 1;
          let partnerCoolMult = 1;
          for (const e of other.effects) {
            if (e === null || typeof e !== 'object') continue;
            const rec = e as Record<string, unknown>;
            const hm = Number(rec.heatPerShotMultiplier);
            if (isFiniteNum(hm) && hm > 1) partnerHeatMult *= hm;
            const mhm = Number(rec.mainTurretHeatMultiplier);
            if (isFiniteNum(mhm) && mhm > 1) partnerHeatMult *= mhm;
            const fm = Number(rec.fireRateMultiplier);
            if (isFiniteNum(fm) && fm > 0) partnerFrMult *= fm;
            const mfm = Number(rec.mainTurretFireRateMultiplier);
            if (isFiniteNum(mfm) && mfm > 0) partnerFrMult *= mfm;
            const pcm = Number(rec.passiveCoolMultiplier);
            if (isFiniteNum(pcm) && pcm > 0 && pcm < 1) partnerCoolMult *= pcm;
            const pcrm = Number(rec.passiveCoolRateMultiplier);
            if (isFiniteNum(pcrm) && pcrm > 0 && pcrm < 1) partnerCoolMult *= pcrm;
            const crm = Number(rec.coolRateMultiplier);
            if (isFiniteNum(crm) && crm > 0 && crm < 1) partnerCoolMult *= crm;
          }
          if (partnerHeatMult > 1 + 1e-9 || partnerFrMult < 1 - 1e-9) {
            const taxSingTurrets = evalRedlineSingularity(partnerHeatMult, partnerFrMult, combinedExcl, partnerCoolMult);
            if (taxSingTurrets.length > 0) {
              warnings.push(
                `cross-card heat-tax+max-heat: ${other.id} + ${expCard.id} (maxHeat=${effMaxHeat.toFixed(0)}) creates discrete heat-chunk Redline singularity on [${taxSingTurrets.join(', ')}]`,
              );
            }
          }
        }
      }

      // [Commit 6N / R63-2 + Commit 6T / R68-6] Monitor co-draftable #31 casing_bypass_core + #09 alternating_salvo_polarity (even volleys skip +25% heavy shred, engine.ts:4280-4287)
      if (eff.kind === 'casing_bypass_core' && isFiniteNum(eff.heavyArmorShredBonus) && eff.heavyArmorShredBonus > 0) {
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'alternating_salvo_polarity',
            )
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const sharedTurrets = bundle.turrets
              .filter((t) => !expExcl.has(t.id) && !otherExcl.has(t.id))
              .map((t) => t.id);
            if (sharedTurrets.length > 0) {
              warnings.push(
                `cross-card polarity+casing-bypass: ${other.id} even volleys zero armor shred (engine.ts:4280-4287), skipping ${expCard.id} +${(eff.heavyArmorShredBonus * 100).toFixed(0)}% heavy shred on 50% of volleys on [${sharedTurrets.join(', ')}]`,
              );
            }
          }
        }
      }

      // [Commit 6H / R55-4] Cross-card #27 kiln_draft_bellows_tide (+critMultiplierBonus) + #39 cluster_cinderlets_on_crit (critMultiplierCap) nullification monitor
      if (eff.kind === 'kiln_draft_bellows_tide' && isFiniteNum(eff.critMultiplierBonus) && eff.critMultiplierBonus > 0) {
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          const cindEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'cluster_cinderlets_on_crit',
          ) as Record<string, unknown> | undefined;
          if (cindEff !== undefined) {
            const cap = Number(cindEff.maxCritMultiplierCap);
            if (isFiniteNum(cap) && cap > 0 && cap <= 1.5 + 1e-9) {
              warnings.push(
                `cross-card kiln-draft+cinderlets: ${expCard.id} (+${eff.critMultiplierBonus.toFixed(2)} critMult) is co-draftable with ${other.id} (maxCritMultiplierCap=${cap.toFixed(2)}x silently swallows kiln-draft crit multiplier bonus)`,
              );
            }
          }
          // [Commit 6M / R62-3] Cross-card #27 kiln_draft_bellows_tide (+critMultiplierBonus) + #33 terminal_pierce_execution (135% guaranteed crit) Redline single-hit nuke (>4.5x)
          const termEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'terminal_pierce_execution',
          ) as Record<string, unknown> | undefined;
          if (termEff !== undefined && termEff.terminalGuaranteedCrit === true) {
            const termDmgMult = Number(termEff.terminalDamageMultiplier);
            const maxStartPierce = Number(termEff.maxStartingPierceLeft);
            if (isFiniteNum(termDmgMult) && termDmgMult > 0) {
              const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
              const spikedTurrets: string[] = [];
              for (const t of bundle.turrets) {
                if (expExcl.has(t.id) || otherExcl.has(t.id)) continue;
                const rampMult =
                  isFiniteNum(t.stats.pierceDamageRamp) && t.stats.pierceDamageRamp > 0 && isFiniteNum(maxStartPierce) && maxStartPierce > 0
                    ? 1 + maxStartPierce * t.stats.pierceDamageRamp
                    : 1;
                const returnMult =
                  t.delivery === 'returning_blade' && isFiniteNum(t.stats.returnDamageMult) && t.stats.returnDamageMult > 1
                    ? t.stats.returnDamageMult
                    : 1;
                const redlineCritMult =
                  termDmgMult * (t.stats.critMultiplier + eff.critMultiplierBonus) * 1.45 * rampMult * returnMult;
                if (redlineCritMult > 4.5 + 1e-9) {
                  spikedTurrets.push(`${t.id}(${redlineCritMult.toFixed(2)}x)`);
                }
              }
              if (spikedTurrets.length > 0) {
                warnings.push(
                  `cross-card kiln-draft+terminal-execution: ${expCard.id} (+${eff.critMultiplierBonus.toFixed(2)} critMult) + ${other.id} (${(termDmgMult * 100).toFixed(0)}% guaranteed crit) spikes Redline single-hit multiplier > 4.5x on [${spikedTurrets.join(', ')}]`,
                );
              }
            }
          }
          // [Commit 6N / R63-5 -> Commit 7H / Core Slice AT@807df57f Sync] Cross-card #27 kiln_draft_bellows_tide + #45 slag_contagion_spread uncapped 3.0s burn contagion (R82-1 burn-zone dedup closed at cardsExpansion.ts:10469-10474)
          if (
            isFiniteNum(eff.burnDps) &&
            isFiniteNum(eff.burnDurationSec) &&
            eff.burnDps * eff.burnDurationSec >= 90 - 1e-9 &&
            eff.burnDurationSec > 2.0 + 1e-9 &&
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'slag_contagion_spread',
            )
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const sharedTurrets = bundle.turrets
              .filter((t) => !expExcl.has(t.id) && !otherExcl.has(t.id))
              .map((t) => t.id);
            if (sharedTurrets.length > 0) {
              warnings.push(
                `cross-card kiln-draft+slag-contagion: ${expCard.id} (${eff.burnDps} DPS x ${eff.burnDurationSec}s direct scorch) + ${other.id} bypasses 2.0s contagion cap on [${sharedTurrets.join(', ')}]`,
              );
            }
            // [Commit 7J / #764 Core Slice AW R2] R84-2 (raw-DPS burn dedup shred downgrade & #45 chimera super-burn) retired:
            // closed by computeDotEffectiveDpsOnAsher & coupled DoT merge at src/sim/cardsExpansion.ts:10410-10541 & src/sim/engine.ts:9710-9768.
          }
          // [Commit 7J / R86-3] Monitor #27 kiln_draft_bellows_tide 9.00s (62.1% off-cycle) forced opener dry spell + post-impact burn inflicting pure -15.0% clean-target #45 tax (src/sim/cardsExpansion.ts:12755-12758,12915-12946)
          const slagEff863 = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'slag_contagion_spread',
          ) as Record<string, unknown> | undefined;
          if (
            slagEff863 !== undefined &&
            isFiniteNum(eff.intervalSec) &&
            eff.intervalSec > 0 &&
            isFiniteNum(eff.durationSec) &&
            eff.durationSec > 0
          ) {
            const otherExcl863 = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const sharedTurrets863 = bundle.turrets
              .filter((t) => !expExcl.has(t.id) && !otherExcl863.has(t.id))
              .map((t) => t.id);
            const offCycleRatio863 = eff.intervalSec / (eff.intervalSec + eff.durationSec);
            const cleanTax863 = isFiniteNum(slagEff863.cleanTargetDamageMultiplier)
              ? slagEff863.cleanTargetDamageMultiplier
              : 1;
            if (sharedTurrets863.length > 0 && offCycleRatio863 > 0.5 + 1e-9 && cleanTax863 < 1 - 1e-9) {
              warnings.push(
                `cross-card kiln-draft+slag-contagion-opener: ${expCard.id} starts every tide with ${eff.intervalSec.toFixed(2)}s wind-off (${(offCycleRatio863 * 100).toFixed(1)}% off-cycle) + post-impact burn, inflicting ${((cleanTax863 - 1) * 100).toFixed(1)}% ${other.id} clean-target tax with 0 contagion on [${sharedTurrets863.join(', ')}] (src/sim/cardsExpansion.ts:12755-12758,12915-12946)`,
              );
            }
          }
        }
      }

      // [Commit 6M / R62-2] Cross-card #49 aegis_shield_discharge + #06 tide_rush_wager T1 shield wager cushion (>36/tide)
      if (eff.kind === 'aegis_shield_discharge') {
        const startShield49 = isFiniteNum(eff.tideStartShield) && eff.tideStartShield > 0 ? eff.tideStartShield : 0;
        const forgeCap49 = isFiniteNum(eff.maxShieldForgedPerTide) && eff.maxShieldForgedPerTide > 0 ? eff.maxShieldForgedPerTide : 0;
        const cap49 = isFiniteNum(eff.minMaxBarrier) && eff.minMaxBarrier > 0 ? eff.minMaxBarrier : 0;
        const perTide49 = startShield49 + forgeCap49;
        if (perTide49 > 36 + 1e-9 || cap49 > 36 + 1e-9) {
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            if (
              other.effects.some(
                (e) => e !== null && typeof e === 'object' && String((e as Record<string, unknown>).kind ?? '') === 'tide_rush_wager',
              )
            ) {
              const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
              const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id));
              if (hasSharedTurret) {
                warnings.push(
                  `cross-card aegis-discharge+blood-surge: ${expCard.id} (start ${startShield49.toFixed(0)} + forge ${forgeCap49.toFixed(0)} = ${perTide49.toFixed(0)}/tide, cap ${cap49.toFixed(0)}) cushions breach damage from Tide 1 for free ${other.id} overclock`,
                );
              }
            }
          }
        }
      }

      // [Commit 6M / R62-2] Cross-card #59 weld_drone_bay + #06 tide_rush_wager (un-wiped barrier + 0% crit downside strictly inverted by #06 overclock)
      if (eff.kind === 'weld_drone_bay') {
        const wRec = eff as unknown as Record<string, unknown>;
        const wCap = Number(wRec.barrierCap);
        const wCrit = Number(wRec.critChanceOverride);
        if (isFiniteNum(wCap) && wCap >= 20 - 1e-9 && isFiniteNum(wCrit) && wCrit <= 1e-9) {
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            const wagerEff59 = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'tide_rush_wager',
            ) as Record<string, unknown> | undefined;
            if (wagerEff59 === undefined) continue;
            const wagerDmgBonus = Number(wagerEff59.cleanClearNextTideDamageBonus);
            if (!isFiniteNum(wagerDmgBonus) || wagerDmgBonus <= 0) continue;
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const invertedTurrets: string[] = [];
            for (const t of bundle.turrets) {
              if (expExcl.has(t.id) || otherExcl.has(t.id)) continue;
              const baseCritFactor = 1 + t.stats.critChance * (t.stats.critMultiplier - 1);
              const netMult = (1 + wagerDmgBonus) / baseCritFactor;
              if (netMult > 1 + 1e-9) {
                invertedTurrets.push(`${t.id}(${netMult.toFixed(3)}x)`);
              }
            }
            if (invertedTurrets.length > 0) {
              warnings.push(
                `cross-card weld-drone+blood-surge: ${expCard.id} (un-wiped ${wCap.toFixed(0)} barrier, 0% crit) + ${other.id} (+${(wagerDmgBonus * 100).toFixed(0)}% clean-clear dmg) strictly inverts zero-crit downside on [${invertedTurrets.join(', ')}]`,
              );
            }
          }
        }
      }

      // [Commit 6M / R62-4] Cross-card #47 twin_beam_filament (sameSpot < 1) + #38 resonance_crater_anchor (offAnchor < 1) opposing spatial aim trap
      if (
        eff.kind === 'twin_beam_filament' &&
        isFiniteNum(eff.sameSpotDamageMultiplier) &&
        eff.sameSpotDamageMultiplier < 1 - 1e-9
      ) {
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          const resEff = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'resonance_crater_anchor',
          ) as Record<string, unknown> | undefined;
          if (resEff === undefined) continue;
          const offAnchor = Number(resEff.offAnchorDamageMultiplier);
          if (!isFiniteNum(offAnchor) || offAnchor >= 1 - 1e-9) continue;
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const sharedTurrets = bundle.turrets
            .filter((t) => !expExcl.has(t.id) && !otherExcl.has(t.id))
            .map((t) => t.id);
          if (sharedTurrets.length > 0) {
            warnings.push(
              `cross-card resonance-crater+twin-beam: ${other.id} (off-anchor ${offAnchor.toFixed(2)}x) + ${expCard.id} (same-spot ${eff.sameSpotDamageMultiplier.toFixed(2)}x) impose opposing spatial aim penalties with zero mutual exclusion on [${sharedTurrets.join(', ')}]`,
            );
          }
        }
      }

      if (eff.kind === 'thermal_shield_capacitor') {
        const forbiddenPartnerKinds = new Set([
          'manual_vent_barrier',
          'aegis_shield_discharge',
          'kinetic_bulwark_slam',
          'slag_plate_converter',
          'weld_drone_bay',
          'overheat_blast',
          'furnace_overpressure_chamber',
          'cryo_inversion_redline',
        ]);
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && forbiddenPartnerKinds.has(String((e as Record<string, unknown>).kind ?? '')),
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}][thermal_shield_capacitor]: must conflict with ${other.id}`,
            );
          }
          // [Commit 6J / R58-SYS-2] Warn when co-draftable with #22 redline_governor_valve (thermal-shield overheat buyout cancels 90% forced-overheat downside)
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && String((e as Record<string, unknown>).kind ?? '') === 'redline_governor_valve',
            )
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const sharedTurrets = bundle.turrets
              .filter((t) => !expExcl.has(t.id) && !otherExcl.has(t.id))
              .map((t) => t.id);
            if (sharedTurrets.length > 0) {
              warnings.push(
                `cross-card redline-gov+thermal-shield: ${other.id} + ${expCard.id} allows thermal-shield overheat buyout to bypass #22 90% forced-overheat hard downside on [${sharedTurrets.join(', ')}]`,
              );
            }
          }
          // [Commit 6L / R60-3] Warn when co-draftable with #06 tide_rush_wager (T1 start+regen cross-tide shield absorbs breach dmg for free overclock)
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && String((e as Record<string, unknown>).kind ?? '') === 'tide_rush_wager',
            )
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id));
            const startShield54 = isFiniteNum(eff.tideStartShield) && eff.tideStartShield > 0 ? eff.tideStartShield : 0;
            const regenShield54 =
              eff.maxBarrierRegenPerTide !== undefined && isFiniteNum(eff.maxBarrierRegenPerTide) && eff.maxBarrierRegenPerTide > 0
                ? eff.maxBarrierRegenPerTide
                : 0;
            const shieldCap54 = isFiniteNum(eff.shieldCap) && eff.shieldCap > 0 ? eff.shieldCap : 0;
            const perTideBudget54 = startShield54 + regenShield54;
            if (hasSharedTurret && (shieldCap54 > 36 + 1e-9 || perTideBudget54 > 36 + 1e-9)) {
              warnings.push(
                `cross-card thermal-shield+blood-surge: ${expCard.id} (start ${startShield54.toFixed(0)} + regen ${regenShield54.toFixed(0)} = ${perTideBudget54.toFixed(0)}/tide, cap ${shieldCap54.toFixed(0)}) cushions breach damage from Tide 1 for free ${other.id} overclock`,
              );
            }
          }
          // [Commit 6M / R61-4] Warn when co-draftable with #02 kill_heat_vent (partial buyout writes into shared overheatCycleLockCutUsedSec, engine.ts:2413 vs 2503)
          const kvEff54 = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'kill_heat_vent',
          ) as Record<string, unknown> | undefined;
          if (
            kvEff54 !== undefined &&
            isFiniteNum(eff.cancelOverheatThreshold) &&
            isFiniteNum(eff.lockReductionSecPerShield) &&
            eff.lockReductionSecPerShield > 0
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const rawKvCapRatio = Number(kvEff54.maxLockCutRatio);
            const kvCapRatio = isFiniteNum(rawKvCapRatio) && rawKvCapRatio > 0 ? rawKvCapRatio : 0.5;
            // [Commit 6M / R62-5] After maxOverheatCancelsPerTide free cancels are spent, the 3rd+ overheat falls into
            // partial buyout draining up to full shieldCap (cardsExpansion.ts:10359,10386-10398)
            const maxPartialShield =
              isFiniteNum(eff.shieldCap) && eff.shieldCap > 0 && isFiniteNum(eff.maxOverheatCancelsPerTide)
                ? Math.max(eff.cancelOverheatThreshold - 1, eff.shieldCap)
                : Math.max(0, eff.cancelOverheatThreshold - 1);
            const rawPartialCut = maxPartialShield * eff.lockReductionSecPerShield;
            const hijackedTurrets: string[] = [];
            for (const t of bundle.turrets) {
              if (expExcl.has(t.id) || otherExcl.has(t.id) || !isFiniteNum(t.stats.overheatLockSec) || t.stats.overheatLockSec <= 0) {
                continue;
              }
              const lockSec = t.stats.overheatLockSec;
              const maxPartialCut = Math.min(0.65 * lockSec, rawPartialCut);
              const kvBudgetSec = lockSec * kvCapRatio;
              const hijackShare = kvBudgetSec > 0 ? Math.min(1, maxPartialCut / kvBudgetSec) : 0;
              if (hijackShare >= 0.5 - 1e-9) {
                hijackedTurrets.push(`${t.id}(${(hijackShare * 100).toFixed(0)}%)`);
              }
            }
            if (hijackedTurrets.length > 0) {
              warnings.push(
                `cross-card thermal-shield+kill-vent: ${expCard.id} partial buyout writes into shared overheatCycleLockCutUsedSec (engine.ts:2413 vs 2503), silently hijacking ${other.id} lock-cut budget on [${hijackedTurrets.join(', ')}]`,
              );
            }
          }
        }
        // [Commit 6O / R64-6] Verify live hover detailSummary does not round 3-decimal lockReductionSecPerShield (e.g. 0.035 -> 0.04)
        if (
          isFiniteNum(eff.lockReductionSecPerShield) &&
          eff.lockReductionSecPerShield > 0 &&
          Math.abs(eff.lockReductionSecPerShield * 100 - Math.round(eff.lockReductionSecPerShield * 100)) > 1e-6
        ) {
          const visualMeta54 =
            bundle.cardVisualMeta !== undefined &&
            bundle.cardVisualMeta !== null &&
            typeof bundle.cardVisualMeta === 'object' &&
            !Array.isArray(bundle.cardVisualMeta) &&
            Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, expCard.id)
              ? bundle.cardVisualMeta[expCard.id]
              : undefined;
          if (
            visualMeta54 !== undefined &&
            visualMeta54 !== null &&
            typeof visualMeta54 === 'object' &&
            !Array.isArray(visualMeta54) &&
            typeof visualMeta54.detailSummary === 'string'
          ) {
            const exactStr = String(Number(eff.lockReductionSecPerShield.toFixed(3)));
            if (!visualMeta54.detailSummary.includes(exactStr)) {
              warnings.push(
                `expansionCard[${expCard.id}][thermal_shield_capacitor]: cardVisualMeta.detailSummary rounds lockReductionSecPerShield (${exactStr}) causing hover mismatch`,
              );
            }
          }
        }
      }

      // [Commit 6O / R64-4 + Commit 6P post-Slice-W sync] Cross-card #52 trench_baffle_thorns (pre-barrier ranged amp vs post-barrier melee DR, engine.ts:20497 vs 20556) penalizing shield-centric engines
      if (
        eff.kind === 'trench_baffle_thorns' &&
        isFiniteNum(eff.rangedDamageTakenMultiplier) &&
        eff.rangedDamageTakenMultiplier > 1.25 - 1e-9 &&
        isFiniteNum(eff.meleeDamageTakenMultiplier) &&
        eff.meleeDamageTakenMultiplier < 1 - 1e-9
      ) {
        // [Commit 6Y / R76-5] Include #50 kinetic_bulwark_slam alongside #51/#54/#59 (all suffer +45% pre-barrier ranged drain with 0% melee DR on barrier)
        const shieldEngineKinds = new Set([
          'slag_plate_converter',
          'thermal_shield_capacitor',
          'weld_drone_bay',
          'kinetic_bulwark_slam',
        ]);
        const shieldPartners: string[] = [];
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            !other.effects.some(
              (e) => e !== null && typeof e === 'object' && shieldEngineKinds.has(String((e as Record<string, unknown>).kind ?? '')),
            )
          ) {
            continue;
          }
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          if (bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id))) {
            shieldPartners.push(other.id);
          }
        }
        if (shieldPartners.length > 0) {
          warnings.push(
            `cross-card trench-baffle+barrier: ${expCard.id} (${eff.rangedDamageTakenMultiplier.toFixed(2)}x ranged pre-barrier vs ${eff.meleeDamageTakenMultiplier.toFixed(2)}x melee post-barrier, engine.ts:20497 vs 20556) penalizes shield-centric partners [${shieldPartners.join(', ')}]`,
          );
        }
      }

      if (eff.kind === 'thermal_sink_tower_deploy') {
        const forbiddenPartnerKinds = new Set(['cryo_inversion_redline', 'overheat_blast']);
        for (const other of allCardsWithEffects) {
          if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
          if (
            other.effects.some(
              (e) => e !== null && typeof e === 'object' && forbiddenPartnerKinds.has(String((e as Record<string, unknown>).kind ?? '')),
            )
          ) {
            errors.push(
              `expansionCard[${expCard.id}][thermal_sink_tower_deploy]: must conflict with ${other.id}`,
            );
          }
          // [Commit 6M / R61-3] Monitor co-draftable #58 + #07 cold_bore_burst (deploy>=72% sits inside hot>48% damage cliff while shrinking maxHeat -15%)
          const coldEff58 = other.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'cold_bore_burst',
          ) as Record<string, unknown> | undefined;
          if (
            coldEff58 !== undefined &&
            isFiniteNum(eff.heatThresholdRatio) &&
            isFiniteNum(eff.maxHeatMultiplier) &&
            eff.maxHeatMultiplier < 1 - 1e-9
          ) {
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const hasSharedTurret = bundle.turrets.some((t) => !expExcl.has(t.id) && !otherExcl.has(t.id));
            const hotThr = Number(coldEff58.hotThreshold);
            if (hasSharedTurret && isFiniteNum(hotThr) && eff.heatThresholdRatio * 100 > hotThr + 1e-9) {
              warnings.push(
                `cross-card cold-bore+thermal-sink: ${other.id} (hot>${hotThr}%) + ${expCard.id} (deploy>=${(eff.heatThresholdRatio * 100).toFixed(0)}%, maxHeat=${(HEAT_MAX * eff.maxHeatMultiplier).toFixed(0)}) creates un-triggerable -${((1 - eff.maxHeatMultiplier) * 100).toFixed(0)}% maxHeat dead trap`,
              );
            }
          }
        }
        if (
          isFiniteNum(eff.maxHeatMultiplier) &&
          eff.maxHeatMultiplier > 0 &&
          isFiniteNum(eff.heatThresholdRatio) &&
          isFiniteNum(eff.cooldownSec) &&
          eff.cooldownSec > 0 &&
          isFiniteNum(eff.lifetimeSec) &&
          eff.lifetimeSec > 0 &&
          isFiniteNum(eff.maxActiveTowers) &&
          eff.maxActiveTowers >= 1 &&
          isFiniteNum(eff.bonusCoolPerSecPerTower) &&
          eff.bonusCoolPerSecPerTower > 0
        ) {
          const simSinkOverheatSec = (
            t: TurretDef,
            coolMult: number,
            capAdd: number,
          ): number => {
            const maxH = (HEAT_MAX + capAdd) * eff.maxHeatMultiplier;
            const threshH = maxH * eff.heatThresholdRatio;
            const dt = 1 / 60;
            const iv = 1 / t.stats.fireRate;
            const shotHeat = t.stats.heatPerShot * minGrossHeatFactor;
            let h = 0;
            let cd = 0;
            let towerCd = 0;
            const towers: number[] = [];
            let ticks = 0;
            while (h < maxH - 1e-9 && ticks < 60 * 120) {
              if (cd > 0) cd -= dt;
              if (towerCd > 0) towerCd -= dt;
              for (let i = towers.length - 1; i >= 0; i -= 1) {
                towers[i] = towers[i]! - dt;
                if (towers[i]! <= 0) towers.splice(i, 1);
              }
              if (h >= threshH - 1e-9 && towerCd <= 1e-9) {
                if (towers.length >= eff.maxActiveTowers) towers.shift();
                towers.push(eff.lifetimeSec);
                towerCd = eff.cooldownSec;
              }
              let safety = 0;
              while (cd <= 1e-9 && h < maxH - 1e-9 && safety < 8) {
                h += shotHeat;
                cd += iv;
                safety += 1;
              }
              const bonusCool =
                towers.length > 0
                  ? eff.bonusCoolPerSecPerTower * (1 + 0.5 * (towers.length - 1))
                  : 0;
              if (h < maxH - 1e-9) {
                h = Math.max(0, h - (t.stats.coolPerSec * coolMult + bonusCool) * dt);
              }
              ticks += 1;
            }
            return ticks >= 60 * 120 ? Number.POSITIVE_INFINITY : ticks / 60;
          };
          const err58: string[] = [];
          const warn58: string[] = [];
          const fmtSec = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
          for (const t of bundle.turrets) {
            if (
              expExcl.has(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              !isFiniteNum(t.stats.coolPerSec)
            ) {
              continue;
            }
            const sec0 = simSinkOverheatSec(t, 1, 0);
            const secFins = simSinkOverheatSec(t, 1 + maxCoolTuningBonus, maxCoolHeatCapBonus);
            if (!Number.isFinite(sec0) || sec0 > 38 + 1e-9) {
              err58.push(`${t.id}(0-tun=${fmtSec(sec0)})`);
            } else if (!Number.isFinite(secFins) || secFins > 38 + 1e-9) {
              warn58.push(`${t.id}(0-tun=${fmtSec(sec0)},fins=${fmtSec(secFins)})`);
            }
          }
          if (err58.length > 0) {
            errors.push(
              `expansionCard[${expCard.id}][thermal_sink_tower_deploy]: 0-tuning Tier-1 continuous-fire sustain exceeds 38s on [${err58.join(', ')}]`,
            );
          } else if (warn58.length > 0) {
            warnings.push(
              `expansionCard[${expCard.id}][thermal_sink_tower_deploy]: pooled cooling-fins Tier-1 sustain exceeds 38s on [${warn58.join(', ')}]`,
            );
          }
          // [Commit 6I / R57-SYS-1] Cross-card #58 + #02 kill_heat_vent zero-tuning / pooled Tier-1 sustain monitor
          const peakSinkCool58 = eff.bonusCoolPerSecPerTower * (1 + 0.5 * (eff.maxActiveTowers - 1));
          for (const other of allCardsWithEffects) {
            if (other.id === expCard.id || !canCoDraft(expCard, other)) continue;
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const kvEff58 = other.effects.find(
              (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'kill_heat_vent',
            ) as Record<string, unknown> | undefined;
            if (kvEff58 === undefined) continue;
            const kvCoolMult = Number(kvEff58.passiveCoolMultiplier);
            const kvRefundCap = Number(kvEff58.maxHeatRefundPerSec);
            if (!isFiniteNum(kvCoolMult) || kvCoolMult <= 0 || !isFiniteNum(kvRefundCap) || kvRefundCap <= 0) continue;
            const kvWarn58: string[] = [];
            const kvErr58: string[] = [];
            for (const t of bundle.turrets) {
              if (
                expExcl.has(t.id) ||
                otherExcl.has(t.id) ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                !isFiniteNum(t.stats.coolPerSec)
              ) {
                continue;
              }
              const gross = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
              const effMaxH0 = HEAT_MAX * eff.maxHeatMultiplier;
              const effMaxHFins = (HEAT_MAX + maxCoolHeatCapBonus) * eff.maxHeatMultiplier;
              // [Commit 6K / R59-SYS-2] Post-#526 Core Slice Q live engine (engine.ts:8195-8196) always scales #58 flat cooling by permCoolPenaltyMult
              const scaledCool0 = t.stats.coolPerSec * kvCoolMult + peakSinkCool58 * Math.min(1, kvCoolMult) + kvRefundCap;
              const scaledCoolFins =
                t.stats.coolPerSec * (1 + maxCoolTuningBonus) * kvCoolMult + peakSinkCool58 * Math.min(1, kvCoolMult) + kvRefundCap;
              const worstSurplus = scaledCool0 - gross;
              const secScaled0 = gross - scaledCool0 <= 1e-6 ? Number.POSITIVE_INFINITY : effMaxH0 / (gross - scaledCool0);
              const secScaledFins = gross - scaledCoolFins <= 1e-6 ? Number.POSITIVE_INFINITY : effMaxHFins / (gross - scaledCoolFins);
              if (worstSurplus > 6 + 1e-9) {
                kvErr58.push(`${t.id}(surplus=${worstSurplus.toFixed(2)}/s)`);
              } else if (
                !Number.isFinite(secScaled0) ||
                secScaled0 > 38 + 1e-9 ||
                !Number.isFinite(secScaledFins) ||
                secScaledFins > 38 + 1e-9
              ) {
                kvWarn58.push(
                  `${t.id}(0-tun=${fmtSec(secScaled0)},pooled=${fmtSec(secScaledFins)})`,
                );
              }
            }
            if (kvErr58.length > 0) {
              errors.push(
                `cross-card thermal-sink+kill-vent: ${expCard.id} + ${other.id} exceeds +6/s 0-tuning Tier-1 cooling surplus on [${kvErr58.join(', ')}]`,
              );
            } else if (kvWarn58.length > 0) {
              warnings.push(
                `cross-card thermal-sink+kill-vent: ${expCard.id} + ${other.id} stretches 0-tuning/pooled Tier-1 sustain > 38s/Inf on [${kvWarn58.join(', ')}]`,
              );
            }
          }
        }
      }
    }
  }

  // [R30-A4 / Commit 5N / R34-SYS-3C] Hard cross-system guards: Tier-1 pooled cooling_capacity max-stack overheat time (<= 38s, incl. minGrossHeatFactor) & cross-card barrier stacking (> 36)
  if (maxCoolTuningBonus > 0 || maxCoolHeatCapBonus > 0) {
    const coolMult = 1 + maxCoolTuningBonus;
    const maxHeat = HEAT_MAX + maxCoolHeatCapBonus;
    const coolingIdLabel = coolingTuning?.id ?? 'cooling_capacity';
    for (const t of bundle.turrets) {
      if (!isFiniteNum(t.stats.fireRate) || !isFiniteNum(t.stats.heatPerShot) || !isFiniteNum(t.stats.coolPerSec)) continue;
      const grossT1 = t.stats.fireRate * t.stats.heatPerShot * minGrossHeatFactor;
      const netT1 = grossT1 - t.stats.coolPerSec * coolMult;
      const t1OverheatSec = netT1 <= 1e-6 ? Number.POSITIVE_INFINITY : maxHeat / netT1;
      if (t1OverheatSec > 38 + 1e-9) {
        errors.push(
          `tuning[${coolingIdLabel}]: pooled max-stack cooling_capacity (+${(maxCoolTuningBonus * 100).toFixed(1)}% / +${maxCoolHeatCapBonus}) pushes turret[${t.id}] Tier-1 continuous fire overheat to ${Number.isFinite(t1OverheatSec) ? t1OverheatSec.toFixed(1) + 's' : 'Inf'} (> 38s, risks trivial Tier-1 LMB-hold sustain)`,
        );
      }
    }
  }
  const purgeBaseCard = bundle.cards.find((c) => c.id === 'survival-emergency-purge-shield');
  const aegisExpCard = expansionCardMap.get('survival-aegis-discharge');
  const bulwarkExpCard = expansionCardMap.get('survival-kinetic-bulwark-slam');
  // [R26-D5] Evaluate #16 + #49 and #16 + #50 independently (and 3-way only if all three co-draft) so #49<->#50 mutual exclusion never swallows #16+#50 cap=48 > 36
  if (purgeBaseCard !== undefined) {
    const purgeEff = purgeBaseCard.ruleHook.effects.find((e) => e.kind === 'manual_vent_barrier');
    if (purgeEff !== undefined && purgeEff.kind === 'manual_vent_barrier') {
      const aegisCo = aegisExpCard !== undefined && canCoDraft(purgeBaseCard, aegisExpCard);
      const bulwarkCo = bulwarkExpCard !== undefined && canCoDraft(purgeBaseCard, bulwarkExpCard);
      const aegisEff = aegisCo
        ? aegisExpCard.ruleHook.effects.find((e) => e.kind === 'aegis_shield_discharge')
        : undefined;
      const bulwarkEff = bulwarkCo
        ? bulwarkExpCard.ruleHook.effects.find((e) => e.kind === 'kinetic_bulwark_slam')
        : undefined;
      const threeWayCo =
        aegisCo && bulwarkCo && aegisExpCard !== undefined && bulwarkExpCard !== undefined && canCoDraft(aegisExpCard, bulwarkExpCard);
      const combos: {
        readonly partners: string[];
        readonly cap: number;
        readonly startPlusPurge: number;
        readonly perTideBudget: number;
      }[] = [];
      const purgeMaxGrants =
        isFiniteNum(purgeEff.maxGrantsPerTide) && purgeEff.maxGrantsPerTide > 0 ? purgeEff.maxGrantsPerTide : 1;
      const purgePerTide = purgeEff.barrierGrant * purgeMaxGrants;
      const aegisForgeCap =
        aegisEff?.kind === 'aegis_shield_discharge' &&
        isFiniteNum(aegisEff.maxShieldForgedPerTide) &&
        aegisEff.maxShieldForgedPerTide > 0
          ? aegisEff.maxShieldForgedPerTide
          : 0;
      const bulwarkRebuildCap =
        bulwarkEff?.kind === 'kinetic_bulwark_slam'
          ? isFiniteNum((bulwarkEff as unknown as Record<string, unknown>).maxNearKillShieldPerTide)
            ? Math.max(0, Number((bulwarkEff as unknown as Record<string, unknown>).maxNearKillShieldPerTide))
            : 8
          : 0;
      if (threeWayCo && aegisEff?.kind === 'aegis_shield_discharge' && bulwarkEff?.kind === 'kinetic_bulwark_slam') {
        combos.push({
          partners: [aegisExpCard.id, bulwarkExpCard.id],
          cap: Math.max(purgeEff.maxBarrier, aegisEff.minMaxBarrier, bulwarkEff.minMaxBarrier),
          startPlusPurge: aegisEff.tideStartShield + bulwarkEff.tideStartShield + purgeEff.barrierGrant,
          perTideBudget:
            aegisEff.tideStartShield +
            aegisForgeCap +
            bulwarkEff.tideStartShield +
            bulwarkRebuildCap +
            purgePerTide,
        });
      } else {
        if (aegisCo && aegisExpCard !== undefined && aegisEff?.kind === 'aegis_shield_discharge') {
          combos.push({
            partners: [aegisExpCard.id],
            cap: Math.max(purgeEff.maxBarrier, aegisEff.minMaxBarrier),
            startPlusPurge: aegisEff.tideStartShield + purgeEff.barrierGrant,
            perTideBudget: aegisEff.tideStartShield + aegisForgeCap + purgePerTide,
          });
        }
        if (bulwarkCo && bulwarkExpCard !== undefined && bulwarkEff?.kind === 'kinetic_bulwark_slam') {
          combos.push({
            partners: [bulwarkExpCard.id],
            cap: Math.max(purgeEff.maxBarrier, bulwarkEff.minMaxBarrier),
            startPlusPurge: bulwarkEff.tideStartShield + purgeEff.barrierGrant,
            perTideBudget: bulwarkEff.tideStartShield + bulwarkRebuildCap + purgePerTide,
          });
        }
      }
      for (const combo of combos) {
        const reasons: string[] = [];
        if (combo.cap > 36 + 1e-9) reasons.push(`combined cap=${combo.cap} > 36`);
        if (combo.startPlusPurge > 36 + 1e-9) reasons.push(`tide-start+purge=${combo.startPlusPurge} > 36`);
        if (reasons.length > 0) {
          errors.push(
            `cross-card barrier stacking: ${purgeBaseCard.id} + ${combo.partners.join(' + ')} share no exclusiveGroup/conflict (${reasons.join(', ')})`,
          );
        }
        // [R35-SYS-2] Track full per-tide barrier budget including #49 forge budget & #50 near-kill rebuild
        if (combo.perTideBudget > 36 + 1e-9) {
          warnings.push(
            `cross-card barrier stacking (per-tide budget): ${purgeBaseCard.id} + ${combo.partners.join(' + ')} generates ${combo.perTideBudget} > 36 barrier/tide`,
          );
        }
      }
    }
  }
  // [Commit 5U / R37-SYS-1C + Commit 6E] Unanchored pairwise cross-card barrier stacking guard across all expansion barrier producers (#49/#50/#54/#59)
  {
    interface ExpBarrierProducer {
      readonly card: AnyExpansionUpgradeCardDef;
      readonly cap: number;
      readonly perTide: number;
    }
    const expBarrierProducers: ExpBarrierProducer[] = [];
    for (const ec of expansionCardMap.values()) {
      for (const eff of ec.ruleHook.effects) {
        if (eff === null || typeof eff !== 'object') continue;
        if (eff.kind === 'aegis_shield_discharge') {
          const forgeCap =
            isFiniteNum(eff.maxShieldForgedPerTide) && eff.maxShieldForgedPerTide > 0 ? eff.maxShieldForgedPerTide : 0;
          expBarrierProducers.push({
            card: ec,
            cap: eff.minMaxBarrier,
            perTide: eff.tideStartShield + forgeCap,
          });
        } else if (eff.kind === 'kinetic_bulwark_slam') {
          const rec = eff as unknown as Record<string, unknown>;
          const rebuildCap = isFiniteNum(rec.maxNearKillShieldPerTide)
            ? Math.max(0, Number(rec.maxNearKillShieldPerTide))
            : 8;
          expBarrierProducers.push({
            card: ec,
            cap: eff.minMaxBarrier,
            perTide: eff.tideStartShield + rebuildCap,
          });
        } else if (eff.kind === 'weld_drone_bay') {
          const rec = eff as unknown as Record<string, unknown>;
          const wCap = Number(rec.barrierCap);
          const wPerTide = Number(rec.maxBarrierPerTide);
          if (isFiniteNum(wCap) && isFiniteNum(wPerTide)) {
            expBarrierProducers.push({ card: ec, cap: wCap, perTide: wPerTide });
          }
        } else if (eff.kind === 'thermal_shield_capacitor') {
          const regen =
            eff.maxBarrierRegenPerTide !== undefined && isFiniteNum(eff.maxBarrierRegenPerTide)
              ? eff.maxBarrierRegenPerTide
              : 0;
          if (isFiniteNum(eff.shieldCap) && isFiniteNum(eff.tideStartShield)) {
            expBarrierProducers.push({ card: ec, cap: eff.shieldCap, perTide: eff.tideStartShield + regen });
          }
        }
      }
    }
    for (let i = 0; i < expBarrierProducers.length; i += 1) {
      const a = expBarrierProducers[i]!;
      for (let j = i + 1; j < expBarrierProducers.length; j += 1) {
        const b = expBarrierProducers[j]!;
        if (a.card.id === b.card.id || !canCoDraft(a.card, b.card)) continue;
        // Shared floor cap (Math.max in live src/sim/cardsExpansion.ts), while per-tide barrier budgets add directly
        const combinedCap = Math.max(a.cap, b.cap);
        const combinedPerTide = a.perTide + b.perTide;
        const reasons: string[] = [];
        if (combinedCap > 36 + 1e-9) reasons.push(`combined cap=${combinedCap} > 36`);
        if (combinedPerTide > 36 + 1e-9) reasons.push(`per-tide=${combinedPerTide} > 36`);
        if (reasons.length > 0) {
          errors.push(
            `unanchored cross-card barrier stacking: ${a.card.id} + ${b.card.id} share no exclusiveGroup/conflict (${reasons.join(', ')})`,
          );
        }
      }
    }
  }
  // [Commit 6N / R63-3 + Commit 6O / #569 Core Slice V] Cross-card MAX_DEPLOYABLES SSOT highway-fortification cap monitor
  // Mirrors src/sim/types.ts:439 (MAX_DEPLOYABLES=9) and src/sim/cardsExpansion.ts countHighwayDeployables:
  // permanent turret wall mounts (#55 shoulder_autocannon, #59 weld_drone) are strictly isolated from highway deployables (#56/#57/#58/#60)
  {
    interface DeployableSlotEntry {
      readonly card: AnyExpansionUpgradeCardDef;
      readonly slots: number;
    }
    const deployEntries: DeployableSlotEntry[] = [];
    for (const ec of bundle.expansionCards ?? []) {
      if (
        ec === null ||
        typeof ec !== 'object' ||
        ec.draftPolicy === null ||
        typeof ec.draftPolicy !== 'object' ||
        !Array.isArray(ec.ruleHook?.effects)
      ) {
        continue;
      }
      for (const eff of ec.ruleHook.effects) {
        if (eff === null || typeof eff !== 'object') continue;
        if (eff.kind === 'arc_pylon_beacon_deploy' && isFiniteNum(eff.maxActivePylons) && eff.maxActivePylons > 0) {
          deployEntries.push({ card: ec, slots: eff.maxActivePylons });
        } else if (eff.kind === 'slag_mine_stake_deploy' && isFiniteNum(eff.maxActiveStakes) && eff.maxActiveStakes > 0) {
          deployEntries.push({ card: ec, slots: eff.maxActiveStakes });
        } else if (eff.kind === 'thermal_sink_tower_deploy' && isFiniteNum(eff.maxActiveTowers) && eff.maxActiveTowers > 0) {
          deployEntries.push({ card: ec, slots: eff.maxActiveTowers });
        } else if (eff.kind === 'gravity_barricade_rig') {
          deployEntries.push({ card: ec, slots: 2 });
        }
      }
    }
    if (deployEntries.length >= 2) {
      const crowdedTurrets: string[] = [];
      for (const t of bundle.turrets) {
        const eligibleForT = deployEntries.filter((d) => {
          const excl = d.card.draftPolicy.excludedTurrets ?? [];
          return !excl.includes(t.id);
        });
        // Exact DFS over all mutually co-draftable non-permanent highway deployable subsets (<=16 subsets)
        let maxSlotsForT = 0;
        const picked: DeployableSlotEntry[] = [];
        const searchSubsets = (startIdx: number): void => {
          if (picked.length >= 2) {
            const subsetSlots = picked.reduce((acc, p) => acc + p.slots, 0);
            if (subsetSlots > maxSlotsForT) {
              maxSlotsForT = subsetSlots;
            }
          }
          for (let i = startIdx; i < eligibleForT.length; i += 1) {
            const cand = eligibleForT[i]!;
            if (picked.every((p) => p.card.id !== cand.card.id && canCoDraft(p.card, cand.card))) {
              picked.push(cand);
              searchSubsets(i + 1);
              picked.pop();
            }
          }
        };
        searchSubsets(0);
        if (maxSlotsForT > MAX_DEPLOYABLES) {
          crowdedTurrets.push(`${t.id}(${maxSlotsForT}>${MAX_DEPLOYABLES})`);
        }
      }
      if (crowdedTurrets.length > 0) {
        warnings.push(
          `cross-card deployable-cap: co-draftable highway deployables exceed MAX_DEPLOYABLES=${MAX_DEPLOYABLES} (src/sim/types.ts:439) on [${crowdedTurrets.join(', ')}] (truncates/locks out #57 slag-mine-stake)`,
        );
      }
    }
  }
  // [Commit 6O / R64-2 & R64-5] Cross-card zero-knockback wiping high-knockback payoff (#11/#30 + #50/#04/#09/#08) & #05 0.64x direct tax cutting non-ricochet rawHitDamage triggers (#35/#42/#43/#46/#56)
  {
    const kbPayoffKinds = new Set([
      'kinetic_bulwark_slam',
      'overheat_blast',
      'alternating_salvo_polarity',
      'charge_release_cadence',
      // [Commit 6W / R73B-5 -> Commit 6X / R75-3] Live src/sim/cardsExpansion.ts & engine.ts also multiply blast/cone/stake/empowered knockback by global zero-KB (all 10 live call sites)
      'furnace_overpressure_chamber',
      'resonance_crater_anchor',
      'shatter_breach_charge',
      'slag_mine_stake_deploy',
      'overkill_concussion_blast',
      'aegis_shield_discharge',
    ]);
    const rawHitTriggerKinds = new Set([
      'overkill_concussion_blast',
      'arc_conductor_web',
      'pain_shackle_link',
      'shred_resonance_arc',
      'arc_pylon_beacon_deploy',
    ]);
    const combinedCards: readonly DraftableCardDef[] = [
      ...bundle.cards,
      ...Array.from(expansionCardMap.values()),
    ];
    for (const srcCard of combinedCards) {
      if (
        srcCard === null ||
        typeof srcCard !== 'object' ||
        srcCard.draftPolicy === null ||
        typeof srcCard.draftPolicy !== 'object' ||
        !Array.isArray(srcCard.ruleHook?.effects)
      ) {
        continue;
      }
      const srcExcl = new Set<string>(srcCard.draftPolicy.excludedTurrets ?? []);
      const hasZeroKb = srcCard.ruleHook.effects.some((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          (rec.kind === 'impact_snare_anchor' || rec.kind === 'vacuum_slipstream_lane') &&
          isFiniteNum(rec.knockbackMultiplier) &&
          Number(rec.knockbackMultiplier) <= 1e-9
        );
      });
      if (hasZeroKb) {
        const wipedPartners: string[] = [];
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          if (
            !other.ruleHook.effects.some(
              (e) =>
                e !== null &&
                typeof e === 'object' &&
                kbPayoffKinds.has(String((e as unknown as Record<string, unknown>).kind ?? '')),
            )
          ) {
            continue;
          }
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          if (bundle.turrets.some((t) => !srcExcl.has(t.id) && !otherExcl.has(t.id))) {
            wipedPartners.push(other.id);
          }
        }
        if (wipedPartners.length > 0) {
          warnings.push(
            `cross-card zero-kb+knockback-payoff: ${srcCard.id} (knockbackMultiplier=0) zeroes knockback payoff of co-draftable [${wipedPartners.join(', ')}]`,
          );
        }
      }
      const ricEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'ricochet_on_hit' &&
          isFiniteNum(rec.directDamageMultiplier) &&
          Number(rec.directDamageMultiplier) <= 0.7 + 1e-9
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (ricEff !== undefined) {
        const directMult = Number(ricEff.directDamageMultiplier);
        const taxedTriggers: string[] = [];
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          if (
            !other.ruleHook.effects.some(
              (e) =>
                e !== null &&
                typeof e === 'object' &&
                rawHitTriggerKinds.has(String((e as unknown as Record<string, unknown>).kind ?? '')),
            )
          ) {
            continue;
          }
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          if (bundle.turrets.some((t) => !srcExcl.has(t.id) && !otherExcl.has(t.id))) {
            taxedTriggers.push(other.id);
          }
        }
        if (taxedTriggers.length > 0) {
          warnings.push(
            `cross-card ricochet+raw-hit-trigger: ${srcCard.id} (${directMult.toFixed(2)}x direct proj.damage) silently cuts non-ricochet trigger scaling on co-draftable [${taxedTriggers.join(', ')}]`,
          );
        }
      }
    }
    // [Commit 6P / R66-2, R66-3, R66-5] Cross-card #07+#23 Tier-0 DPS trap, #50 0.35s auto-vent hold-fire collision & opt-in copy, and #19+#39 crit-cap nullification
    const baseT0FireRateMult = THROTTLE_TIERS[0]?.fireRateMult ?? 0.65;
    for (const srcCard of combinedCards) {
      if (
        srcCard === null ||
        typeof srcCard !== 'object' ||
        srcCard.draftPolicy === null ||
        typeof srcCard.draftPolicy !== 'object' ||
        !Array.isArray(srcCard.ruleHook?.effects)
      ) {
        continue;
      }
      const srcExcl = new Set<string>(srcCard.draftPolicy.excludedTurrets ?? []);
      // [R66-2] #23 quench_discharge_cone + #07 cold_bore_burst un-triggerable Tier-0 DPS tax
      const qEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'quench_discharge_cone' &&
          isFiniteNum(rec.minHeatRatio) &&
          isFiniteNum(rec.coolTierFireRateMultiplier) &&
          Number(rec.coolTierFireRateMultiplier) < baseT0FireRateMult - 1e-9
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (qEff !== undefined) {
        const minHeatPct = Number(qEff.minHeatRatio) * 100;
        const t0Mult = Number(qEff.coolTierFireRateMultiplier);
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          const coldEff = other.ruleHook.effects.find(
            (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'cold_bore_burst',
          ) as unknown as Record<string, unknown> | undefined;
          if (coldEff === undefined || !isFiniteNum(coldEff.hotThreshold)) continue;
          const hotThr = Number(coldEff.hotThreshold);
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          if (minHeatPct > hotThr + 1e-9 && bundle.turrets.some((t) => !srcExcl.has(t.id) && !otherExcl.has(t.id))) {
            warnings.push(
              `cross-card cold-bore+quench-discharge: ${other.id} (hot>${hotThr}%) + ${srcCard.id} (minHeat>=${minHeatPct.toFixed(0)}%, T0=${t0Mult.toFixed(2)}x < ${baseT0FireRateMult.toFixed(2)}x) imposes -${((1 - t0Mult / baseT0FireRateMult) * 100).toFixed(1)}% permanent Tier-0 fire-rate tax while un-triggerable in cold window`,
            );
          }
        }
      }
      // [R66-3] #50 kinetic_bulwark_slam unconditional hold-fire auto-vent stealing barrier from #16/#14/#36 + opt-in copy mismatch
      const kbEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'kinetic_bulwark_slam' &&
          isFiniteNum(rec.activeVentHoldSec) &&
          Number(rec.activeVentHoldSec) > 0 &&
          isFiniteNum(rec.activeVentBarrierCost) &&
          Number(rec.activeVentBarrierCost) > 0
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (kbEff !== undefined) {
        const ventHoldSec = Number(kbEff.activeVentHoldSec);
        const ventCost = Number(kbEff.activeVentBarrierCost);
        const collidingHoldPartners: string[] = [];
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          if (!bundle.turrets.some((t) => !srcExcl.has(t.id) && !otherExcl.has(t.id))) continue;
          // [#594 Core Slice X + Commit 6T / R68-6 + #619 Core Slice Z] Post-#619 stepBulwarkActiveVent (cardsExpansion.ts:6278,
          // with curBar<maxBar at :6208 and 21-tick grace reset at :6317-6327) cleanly yields to #16 & #36;
          // #14 hold_fire_field_repair (0.50s > 0.35s) and #25 slag_bleed_heat_band (0.25s band displaced at tick 21) still collide.
          const collides = other.ruleHook.effects.some((e) => {
            if (e === null || typeof e !== 'object') return false;
            const r = e as unknown as Record<string, unknown>;
            if (r.kind === 'hold_fire_field_repair' && isFiniteNum(r.holdDelaySec)) {
              return Number(r.holdDelaySec) > ventHoldSec + 1e-9;
            }
            if (r.kind === 'slag_bleed_heat_band') {
              return true;
            }
            return false;
          });
          if (collides) {
            collidingHoldPartners.push(other.id);
          }
        }
        if (collidingHoldPartners.length > 0) {
          warnings.push(
            `cross-card bulwark-autovent+hold-fire: ${srcCard.id} (${ventHoldSec.toFixed(2)}s partial-yield auto-vent (yields #16/#36 with 21t grace, cardsExpansion.ts:6278)) burns ${ventCost} barrier before/during co-draftable hold-fire partners [${collidingHoldPartners.join(', ')}]`,
          );
        }
        const rawRc50 =
          srcCard.ruleHook !== null && typeof srcCard.ruleHook === 'object'
            ? (srcCard.ruleHook as unknown as Record<string, unknown>).ruleChangeSummary
            : undefined;
        const rc50 = typeof rawRc50 === 'string' ? rawRc50 : '';
        const meta50 =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, srcCard.id)
            ? bundle.cardVisualMeta[srcCard.id]
            : undefined;
        const ds50 =
          meta50 !== undefined &&
          meta50 !== null &&
          typeof meta50 === 'object' &&
          !Array.isArray(meta50) &&
          typeof meta50.detailSummary === 'string'
            ? meta50.detailSummary
            : '';
        if (rc50.includes('可耗') || ds50.includes('可耗')) {
          warnings.push(
            `expansionCard[${srcCard.id}][kinetic_bulwark_slam]: copy implies opt-in ("可耗") for unconditional ${ventHoldSec.toFixed(2)}s hold-fire auto-vent (cardsExpansion.ts:6278)`,
          );
        }
      }
      // [R66-5] #39 cluster_cinderlets_on_crit clamping 100% of #19 splitter_frenzy_harvest critMult ramp to +0.00
      const cindEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'cluster_cinderlets_on_crit' &&
          isFiniteNum(rec.maxCritMultiplierCap) &&
          Number(rec.maxCritMultiplierCap) > 0
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (cindEff !== undefined) {
        const cap = Number(cindEff.maxCritMultiplierCap);
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          const splitEff = other.ruleHook.effects.find((e) => {
            if (e === null || typeof e !== 'object') return false;
            const rec = e as unknown as Record<string, unknown>;
            return (
              rec.kind === 'splitter_frenzy_harvest' &&
              isFiniteNum(rec.critMultPerOffspringKill) &&
              Number(rec.critMultPerOffspringKill) > 0
            );
          }) as unknown as Record<string, unknown> | undefined;
          if (splitEff === undefined) continue;
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const sharedTurrets = bundle.turrets.filter((t) => !srcExcl.has(t.id) && !otherExcl.has(t.id));
          if (
            sharedTurrets.length > 0 &&
            sharedTurrets.every((t) => isFiniteNum(t.stats.critMultiplier) && t.stats.critMultiplier >= cap - 1e-9)
          ) {
            const maxStacks = isFiniteNum(splitEff.maxStacksPerTide) ? Number(splitEff.maxStacksPerTide) : 1;
            if (maxStacks > 0) {
              const maxRampPct = Number(splitEff.critMultPerOffspringKill) * maxStacks * 100;
              warnings.push(
                `cross-card split-harvest+cinderlets: ${other.id} (+${maxRampPct.toFixed(0)}% critMult ramp) is 100% clamped to +0.00 across all ${sharedTurrets.length} shared turrets by co-draftable ${srcCard.id} (maxCritMultiplierCap=${cap.toFixed(2)}x, engine.ts:2118-2120)`,
              );
            }
          }
        }
        // [Commit 6X / R75-2] Co-draftable #33 terminal_pierce_execution x #39 cluster_cinderlets mutual crit-clamp sabotage
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          const termEff = other.ruleHook.effects.find((e) => {
            if (e === null || typeof e !== 'object') return false;
            const rec = e as unknown as Record<string, unknown>;
            return rec.kind === 'terminal_pierce_execution' && rec.terminalGuaranteedCrit === true;
          }) as unknown as Record<string, unknown> | undefined;
          if (termEff === undefined) continue;
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const clampedTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (srcExcl.has(t.id) || otherExcl.has(t.id)) continue;
            if (isFiniteNum(t.stats.critMultiplier) && t.stats.critMultiplier > cap + 1e-9) {
              const cutPct = ((1 - cap / t.stats.critMultiplier) * 100).toFixed(1);
              clampedTurrets.push(`${t.id}(-${cutPct}%)`);
            }
          }
          if (clampedTurrets.length > 0) {
            warnings.push(
              `cross-card terminal-execution+cinderlets: co-draftable ${srcCard.id} (maxCritMultiplierCap=${cap.toFixed(2)}x) clamps ${other.id} guaranteed terminal crits on [${clampedTurrets.join(', ')}] while #33 halves non-terminal crit chance`,
            );
          }
        }
      }
      // [Commit 6Q / R67-2] #37 scorch_fuel_air_blast undisclosed 2.5x non-mortar flat-bonus cap (cardsExpansion.ts:5351)
      const faEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'scorch_fuel_air_blast' &&
          isFiniteNum(rec.flatBonusDamage) &&
          Number(rec.flatBonusDamage) > 0 &&
          isFiniteNum(rec.armingGraceSec) &&
          Number(rec.armingGraceSec) >= 0
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (faEff !== undefined) {
        const flatBonus = Number(faEff.flatBonusDamage);
        const armingGrace = Number(faEff.armingGraceSec);
        const rawRc37 =
          srcCard.ruleHook !== null && typeof srcCard.ruleHook === 'object'
            ? (srcCard.ruleHook as unknown as Record<string, unknown>).ruleChangeSummary
            : undefined;
        const rc37 = typeof rawRc37 === 'string' ? rawRc37 : '';
        const meta37 =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, srcCard.id)
            ? bundle.cardVisualMeta[srcCard.id]
            : undefined;
        const ds37 =
          meta37 !== undefined &&
          meta37 !== null &&
          typeof meta37 === 'object' &&
          !Array.isArray(meta37) &&
          typeof meta37.detailSummary === 'string'
            ? meta37.detailSummary
            : '';
        const capPattern = /余灼\s*2\.5\s*倍|2\.5\s*倍/;
        const disclosed37 = capPattern.test(rc37) && (ds37.length === 0 || capPattern.test(ds37));
        if (!disclosed37) {
          const clampedBurnPartners: string[] = [];
          for (const other of combinedCards) {
            if (
              other === null ||
              typeof other !== 'object' ||
              other.id === srcCard.id ||
              other.draftPolicy === null ||
              typeof other.draftPolicy !== 'object' ||
              !Array.isArray(other.ruleHook?.effects) ||
              !canCoDraft(srcCard, other)
            ) {
              continue;
            }
            const burnEff = other.ruleHook.effects.find((e) => {
              if (e === null || typeof e !== 'object') return false;
              const rec = e as unknown as Record<string, unknown>;
              return (
                BURN_SOURCE_EFFECT_KINDS.has(String(rec.kind ?? '')) &&
                isFiniteNum(rec.burnDps) &&
                Number(rec.burnDps) > 0 &&
                isFiniteNum(rec.burnDurationSec) &&
                Number(rec.burnDurationSec) > armingGrace
              );
            }) as unknown as Record<string, unknown> | undefined;
            if (burnEff === undefined) continue;
            const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
            const hasNonMortarShared = bundle.turrets.some(
              (t) => t.delivery !== 'delayed_mortar' && !srcExcl.has(t.id) && !otherExcl.has(t.id),
            );
            if (!hasNonMortarShared) continue;
            // [cardsExpansion.ts:8732] Proximity slag-mine burn zones run at 0.5x burnDurationSec (1.25s)
            const burnDur =
              burnEff.kind === 'slag_mine_stake_deploy'
                ? Number(burnEff.burnDurationSec) * 0.5
                : Number(burnEff.burnDurationSec);
            const burnDps = Number(burnEff.burnDps);
            const remSec = Math.max(0, burnDur - armingGrace);
            const lifeFrac = burnDur > 0 ? remSec / burnDur : 0;
            const advertisedFlat = flatBonus * lifeFrac;
            const cappedFlat = Math.min(advertisedFlat, burnDps * remSec * 2.5);
            if (advertisedFlat > 0 && cappedFlat < advertisedFlat * 0.85 - 1e-9) {
              clampedBurnPartners.push(other.id);
            }
          }
          if (clampedBurnPartners.length > 0) {
            warnings.push(
              `cross-card fuel-air+burn-source: ${srcCard.id} undisclosed 2.5x non-mortar flat-bonus cap (cardsExpansion.ts:5351) clamps [${clampedBurnPartners.join(', ')}] flat bonus by >=15% across armed lifetime`,
            );
          }
        }
      }
      // [Commit 6Q / R67-3] #48 storm_pylon_surge_tide zero-tax must-pick payback audit (>4.0x added spitter HP)
      const stormEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'storm_pylon_surge_tide' &&
          isFiniteNum(rec.extraSpittersPerTide) &&
          Number(rec.extraSpittersPerTide) > 0 &&
          isFiniteNum(rec.chainDamage) &&
          Number(rec.chainDamage) > 0 &&
          isFiniteNum(rec.chainMaxHops) &&
          Number(rec.chainMaxHops) >= 1
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (stormEff !== undefined) {
        const extraPerTide = Number(stormEff.extraSpittersPerTide);
        const minExtraTide = isFiniteNum(stormEff.minExtraTide) ? Math.max(1, Math.trunc(Number(stormEff.minExtraTide))) : 1;
        const chainDmg = Number(stormEff.chainDamage);
        const maxHops = Math.min(50, Math.max(1, Math.trunc(Number(stormEff.chainMaxHops))));
        const heatVent = isFiniteNum(stormEff.heatVentOnKill) ? Number(stormEff.heatVentOnKill) : 0;
        const perTriggerChainDmg = (chainDmg * (1 - Math.pow(0.9, maxHops))) / 0.1;
        const spitterDef = bundle.ashlings.find((a) => a !== null && typeof a === 'object' && a.id === 'ember-spitter');
        const spitterBaseHp = spitterDef !== undefined && isFiniteNum(spitterDef.hp) ? spitterDef.hp : 30;
        let addedSpitterHp = 0;
        let totalSpitterTriggers = 0;
        for (const tide of bundle.tides) {
          if (tide === null || typeof tide !== 'object' || !isFiniteNum(tide.tideNumber) || tide.tideNumber < minExtraTide) continue;
          const hpScale = isFiniteNum(tide.hpScale) && tide.hpScale > 0 ? tide.hpScale : 1;
          addedSpitterHp += extraPerTide * spitterBaseHp * hpScale;
          totalSpitterTriggers += extraPerTide;
          if (Array.isArray(tide.groups)) {
            for (const g of tide.groups) {
              if (g !== null && typeof g === 'object' && g.ashlingId === 'ember-spitter' && isFiniteNum(g.count) && g.count > 0) {
                totalSpitterTriggers += g.count;
              }
            }
          }
        }
        const totalChainDmg = totalSpitterTriggers * perTriggerChainDmg;
        if (addedSpitterHp > 0 && totalChainDmg / addedSpitterHp > 4.0 + 1e-9) {
          warnings.push(
            `expansionCard[${srcCard.id}][storm_pylon_surge_tide]: net chain-damage payback (${(totalChainDmg / addedSpitterHp).toFixed(2)}x added spitter HP across T${minExtraTide}-T20) + free ${heatVent} heatVentOnKill with 0 offensive/defensive tax creates must-pick domination`,
          );
        }
      }
      // [Commit 6U / R69-5] #41 volatile_ashfall_tide T3-T20 safe-zone blast payback audit (>3.5x 1-tgt warns, >8.0x hard-errors when safeDistance <= 180 leaves >=82% highway safe)
      const volEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'volatile_ashfall_tide' &&
          isFiniteNum(rec.hpMultiplier) &&
          Number(rec.hpMultiplier) > 1 &&
          isFiniteNum(rec.blastDamage) &&
          Number(rec.blastDamage) > 0 &&
          isFiniteNum(rec.safeDistanceRoadUnits)
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (volEff !== undefined) {
        const hpMult = Number(volEff.hpMultiplier);
        const blastDmg = Number(volEff.blastDamage);
        const safeDist = Number(volEff.safeDistanceRoadUnits);
        const minVolTide = isFiniteNum(srcCard.draftPolicy.minTide) ? Math.max(1, Math.trunc(srcCard.draftPolicy.minTide)) : 1;
        if (safeDist >= 0 && safeDist <= 180 + 1e-9) {
          const ashById = new Map<string, number>();
          for (const a of [...bundle.ashlings, ...(bundle.expansionAshlings ?? [])]) {
            if (a !== null && typeof a === 'object' && typeof a.id === 'string' && isFiniteNum(a.hp)) {
              ashById.set(a.id, a.hp);
            }
          }
          let nonMiteCount = 0;
          let scaledHpSum = 0;
          for (const tide of bundle.tides) {
            if (tide === null || typeof tide !== 'object' || !isFiniteNum(tide.tideNumber) || tide.tideNumber < minVolTide) continue;
            const hpScale = isFiniteNum(tide.hpScale) && tide.hpScale > 0 ? tide.hpScale : 1;
            if (!Array.isArray(tide.groups)) continue;
            for (const g of tide.groups) {
              if (g === null || typeof g !== 'object' || g.ashlingId === 'ash-mite' || !isFiniteNum(g.count) || g.count <= 0) continue;
              const baseHp = ashById.get(g.ashlingId);
              if (baseHp === undefined) continue;
              nonMiteCount += g.count;
              scaledHpSum += g.count * baseHp * hpScale;
            }
          }
          if (nonMiteCount > 0 && scaledHpSum > 0) {
            const avgAddedHp = (scaledHpSum / nonMiteCount) * (hpMult - 1);
            if (avgAddedHp > 0) {
              const payback1 = blastDmg / avgAddedHp;
              const payback3 = (blastDmg * 3) / avgAddedHp;
              const safePct = Math.round(((ROAD_LENGTH - safeDist) / ROAD_LENGTH) * 100);
              if (payback1 > 8.0 + 1e-9) {
                errors.push(
                  `expansionCard[${srcCard.id}][volatile_ashfall_tide]: T${minVolTide}-T20 safe-zone blast payback (${payback1.toFixed(2)}x 1-tgt / ${payback3.toFixed(2)}x 3-tgt vs +${avgAddedHp.toFixed(2)} avg added HP, top ${safePct}% highway safe) must be <= 8.00x`,
                );
              } else if (payback1 > 3.5 + 1e-9) {
                warnings.push(
                  `expansionCard[${srcCard.id}][volatile_ashfall_tide]: T${minVolTide}-T20 safe-zone blast payback (${payback1.toFixed(2)}x 1-tgt / ${payback3.toFixed(2)}x 3-tgt vs +${avgAddedHp.toFixed(2)} avg added HP, top ${safePct}% highway safe, 0 offensive tax) risks free AoE domination`,
                );
              }
            }
          }
        }
      }
      // [Commit 6Q / R67-4] #32 choke_bore_sabot standalone 4-target line DPS (>1.55x w/ <1.08x piercing heat/s) & breach_scatter mid-range Boss DPS (>1.35x)
      const cbEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'choke_bore_sabot' &&
          isFiniteNum(rec.fireRateMultiplier) &&
          isFiniteNum(rec.heatPerShotMultiplier) &&
          isFiniteNum(rec.pierceBonus)
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (cbEff !== undefined) {
        const frMult = Number(cbEff.fireRateMultiplier);
        const heatMult = Number(cbEff.heatPerShotMultiplier);
        const pierceBonus = Math.max(0, Math.trunc(Number(cbEff.pierceBonus)));
        const dmgPerStack = isFiniteNum(cbEff.pierceDamageBonusPerStack) ? Math.max(0, Number(cbEff.pierceDamageBonusPerStack)) : 0;
        const maxStacks = isFiniteNum(cbEff.pierceDamageMaxStacks) ? Math.max(0, Math.trunc(Number(cbEff.pierceDamageMaxStacks))) : 0;
        const refundRatio = isFiniteNum(cbEff.firstPierceHeatRefundRatio) ? Math.max(0, Math.min(0.5, Number(cbEff.firstPierceHeatRefundRatio))) : 0;
        const spreadMult = isFiniteNum(cbEff.spreadMultiplier) && Number(cbEff.spreadMultiplier) > 0 ? Number(cbEff.spreadMultiplier) : 1;
        const optRoad = isFiniteNum(cbEff.optimalRangeMinRoadUnits) ? Number(cbEff.optimalRangeMinRoadUnits) : 0;
        const piercingHeatRatio = frMult * heatMult * (1 - refundRatio);
        const flagged32: string[] = [];
        for (const t of bundle.turrets) {
          if (srcExcl.has(t.id) || !isFiniteNum(t.stats.pierce) || t.stats.pierce <= 0) continue;
          const basePierce = Math.max(1, Math.trunc(t.stats.pierce));
          const newPierce = basePierce + pierceBonus;
          const lineTargets = Math.min(4, newPierce);
          let newLinePayload = 0;
          for (let k = 0; k < lineTargets; k += 1) {
            newLinePayload += 1 + Math.min(k, maxStacks) * dmgPerStack;
          }
          const baseLinePayload = Math.min(lineTargets, basePierce);
          const lineDpsMult = frMult * (newLinePayload / baseLinePayload);
          let bossMidMult = 0;
          if (
            t.delivery === 'breach_scatter' &&
            optRoad > 0 &&
            isFiniteNum(t.stats.spreadDeg) &&
            t.stats.spreadDeg > 0 &&
            isFiniteNum(t.stats.optimalRangeMax) &&
            isFiniteNum(t.stats.range) &&
            t.stats.range > t.stats.optimalRangeMax &&
            isFiniteNum(t.stats.farRangeDamageMult)
          ) {
            const optPx = Math.min(t.stats.range, optRoad * 0.75);
            const bossHalfAngleDeg = (Math.atan(44 / Math.max(1, optPx)) * 180) / Math.PI;
            const pellets =
              isFiniteNum(t.stats.projectileCount) && t.stats.projectileCount >= 2
                ? Math.min(64, Math.trunc(t.stats.projectileCount))
                : 1;
            const countPelletHits = (fullSpreadDeg: number): number => {
              if (pellets <= 1) return 1;
              let hits = 0;
              for (let p = 0; p < pellets; p += 1) {
                const ang = -fullSpreadDeg / 2 + (fullSpreadDeg * p) / (pellets - 1);
                if (Math.abs(ang) <= bossHalfAngleDeg + 1e-9) hits += 1;
              }
              return Math.max(1, hits);
            };
            const baseHits = countPelletHits(t.stats.spreadDeg);
            const newHits = countPelletHits(t.stats.spreadDeg * spreadMult);
            const falloffT = Math.max(0, Math.min(1, (optPx - t.stats.optimalRangeMax) / (t.stats.range - t.stats.optimalRangeMax)));
            const baseFalloff = 1 - falloffT * (1 - t.stats.farRangeDamageMult);
            bossMidMult = frMult * (newHits / baseHits) * (1 / Math.max(0.01, baseFalloff));
          }
          if ((lineDpsMult > 1.55 + 1e-9 && piercingHeatRatio < 1.08 - 1e-9) || bossMidMult > 1.35 + 1e-9) {
            flagged32.push(
              `${t.id}(line=${lineDpsMult.toFixed(2)}x${bossMidMult > 1.35 + 1e-9 ? `,midBoss=${bossMidMult.toFixed(2)}x` : ''})`,
            );
          }
        }
        if (flagged32.length > 0) {
          warnings.push(
            `expansionCard[${srcCard.id}][choke_bore_sabot]: standalone line/mid-range domination on [${flagged32.join(', ')}] (piercing gross heat/s=${piercingHeatRatio.toFixed(3)}x)`,
          );
        }
      }
      // [Commit 6T / R68-1] #01 split_projectile max multi-hit volley & 1:1 copy parity hard guards + #01+#33 / #01+#34 cross-card monitors
      const splitPrismEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'split_projectile' &&
          isFiniteNum(rec.countMultiplier) &&
          Number(rec.countMultiplier) >= 2 &&
          isFiniteNum(rec.damageMultiplier) &&
          Number(rec.damageMultiplier) > 0 &&
          isFiniteNum(rec.pierceDelta) &&
          Number(rec.pierceDelta) <= 0
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (splitPrismEff !== undefined) {
        const count = Math.min(24, Math.trunc(Number(splitPrismEff.countMultiplier)));
        const dmgMult = Number(splitPrismEff.damageMultiplier);
        const pierceDelta = Math.trunc(Number(splitPrismEff.pierceDelta));
        for (const t of bundle.turrets) {
          if (srcExcl.has(t.id) || !isFiniteNum(t.stats.pierce) || t.stats.pierce <= 0) continue;
          const effPierce = Math.max(1, Math.trunc(t.stats.pierce) + pierceDelta);
          const maxVolley = effPierce * count * dmgMult;
          if (maxVolley > t.stats.pierce + 1e-9) {
            errors.push(
              `card[${srcCard.id}][split_projectile]: max multi-hit volley (${maxVolley.toFixed(2)} > ${t.stats.pierce}) on turret[${t.id}] exceeds baseline pierce budget`,
            );
          }
        }
        const rawRcSplit =
          srcCard.ruleHook !== null && typeof srcCard.ruleHook === 'object'
            ? (srcCard.ruleHook as unknown as Record<string, unknown>).ruleChangeSummary
            : undefined;
        const expectedPctStr = `${Math.round(dmgMult * 100)}%`;
        const expectedPierceStr = `贯穿层数 ${pierceDelta}`;
        if (typeof rawRcSplit === 'string' && rawRcSplit.length > 0) {
          if (!rawRcSplit.includes(expectedPctStr)) {
            errors.push(
              `card[${srcCard.id}][split_projectile]: ruleChangeSummary copy must reflect ${expectedPctStr} per-beam damageMultiplier`,
            );
          }
          if (pierceDelta < 0 && !rawRcSplit.includes(expectedPierceStr)) {
            errors.push(
              `card[${srcCard.id}][split_projectile]: ruleChangeSummary copy must reflect "${expectedPierceStr}" pierceDelta`,
            );
          }
        }
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const sharedTurrets = bundle.turrets.filter((t) => !srcExcl.has(t.id) && !otherExcl.has(t.id));
          if (sharedTurrets.length === 0) continue;
          const termEff = other.ruleHook.effects.find((e) => {
            if (e === null || typeof e !== 'object') return false;
            const rec = e as unknown as Record<string, unknown>;
            return rec.kind === 'terminal_pierce_execution' && isFiniteNum(rec.maxStartingPierceLeft);
          }) as unknown as Record<string, unknown> | undefined;
          if (termEff !== undefined && pierceDelta < 0) {
            const cap = Math.max(0, Math.trunc(Number(termEff.maxStartingPierceLeft)));
            const termDelta = isFiniteNum(termEff.initialPierceDelta) ? Math.trunc(Number(termEff.initialPierceDelta)) : -1;
            const erased = sharedTurrets.filter((t) => {
              if (!isFiniteNum(t.stats.pierce) || t.stats.pierce < 2) return false;
              const baseLeft = Math.min(Math.max(0, Math.trunc(t.stats.pierce) - 1 + termDelta), cap);
              const splitLeft = Math.min(Math.max(0, Math.max(0, Math.trunc(t.stats.pierce) - 1 + pierceDelta) + termDelta), cap);
              return splitLeft === baseLeft;
            });
            if (erased.length > 0) {
              warnings.push(
                `cross-card split-prism+terminal-execution: co-draftable ${other.id} (maxStartingPierceLeft=${cap}, engine.ts:7938-7953) erases ${srcCard.id} pierceDelta=${pierceDelta} tax on [${erased.map((t) => t.id).join(', ')}]`,
              );
            }
          }
          const hasRailCorridor = other.ruleHook.effects.some(
            (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'rail_corridor_protocol_tide',
          );
          if (hasRailCorridor) {
            warnings.push(
              `cross-card split-prism+rail-corridor: ${other.id} omits corridor_geometry mutex with co-draftable ${srcCard.id} on [${sharedTurrets.map((t) => t.id).join(', ')}]`,
            );
          }
        }
      }
      // [Commit 6T / R68-4 -> Commit 6W / R73B-4] Co-draftable #03 missing_hp_overdrive + high/un-wipeable barrier (#54 thermal_shield_capacitor & #59 weld_drone_bay) overdrive erasure guard
      const overdriveEff = srcCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return rec.kind === 'missing_hp_overdrive' && isFiniteNum(rec.fireRatePer10PctMissing) && Number(rec.fireRatePer10PctMissing) > 0;
      });
      if (overdriveEff !== undefined) {
        for (const other of combinedCards) {
          if (
            other === null ||
            typeof other !== 'object' ||
            other.id === srcCard.id ||
            other.draftPolicy === null ||
            typeof other.draftPolicy !== 'object' ||
            !Array.isArray(other.ruleHook?.effects) ||
            !canCoDraft(srcCard, other)
          ) {
            continue;
          }
          const capBarEff = other.ruleHook.effects.find((e) => {
            if (e === null || typeof e !== 'object') return false;
            const rec = e as unknown as Record<string, unknown>;
            return (
              (rec.kind === 'thermal_shield_capacitor' &&
                isFiniteNum(rec.tideStartShield) &&
                Number(rec.tideStartShield) > 0 &&
                isFiniteNum(rec.shieldCap) &&
                Number(rec.shieldCap) > 0) ||
              (rec.kind === 'weld_drone_bay' && isFiniteNum(rec.barrierCap) && Number(rec.barrierCap) > 0)
            );
          }) as unknown as Record<string, unknown> | undefined;
          if (capBarEff === undefined) continue;
          const isWeld59 = capBarEff.kind === 'weld_drone_bay';
          const floorBar = isWeld59 ? 0 : Number(capBarEff.tideStartShield);
          const capBar = isWeld59 ? Number(capBarEff.barrierCap) : Number(capBarEff.shieldCap);
          const otherExcl = new Set<string>(other.draftPolicy.excludedTurrets ?? []);
          const erasedTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (srcExcl.has(t.id) || otherExcl.has(t.id) || !isFiniteNum(t.hull.maxHp) || t.hull.maxHp <= 0) continue;
            const halfHp = t.hull.maxHp * 0.5;
            const floorErase = Math.min(1, floorBar / halfHp);
            const capErase = Math.min(1, capBar / halfHp);
            if (isWeld59 ? capErase >= 0.4 - 1e-9 : floorErase >= 0.5 - 1e-9 || capErase >= 0.9 - 1e-9) {
              erasedTurrets.push(
                isWeld59
                  ? `${t.id}(unwipedCap=${(capErase * 100).toFixed(1)}%)`
                  : `${t.id}(floor=${(floorErase * 100).toFixed(1)}%,cap=${(capErase * 100).toFixed(1)}%)`,
              );
            }
          }
          if (erasedTurrets.length > 0) {
            warnings.push(
              `cross-card redline-adrenaline+high-barrier: co-draftable ${other.id} erases 50%-HP overdrive on [${erasedTurrets.join(', ')}] (cardsExpansion.ts:10090-10091) while keeping both permanent taxes`,
            );
          }
        }
      }
    }
    // [Commit 6X / R75-1] Cross-card #07 cold_bore_burst + #09 alternating_salvo_polarity uncapped multiplicative shield stacking (engine.ts:4473-4488)
    for (const coldCard of combinedCards) {
      if (
        coldCard === null ||
        typeof coldCard !== 'object' ||
        coldCard.draftPolicy === null ||
        typeof coldCard.draftPolicy !== 'object' ||
        !Array.isArray(coldCard.ruleHook?.effects)
      ) {
        continue;
      }
      const coldEff = coldCard.ruleHook.effects.find((e) => {
        if (e === null || typeof e !== 'object') return false;
        const rec = e as unknown as Record<string, unknown>;
        return (
          rec.kind === 'cold_bore_burst' &&
          isFiniteNum(rec.coldShieldDamageMultiplier) &&
          Number(rec.coldShieldDamageMultiplier) > 1
        );
      }) as unknown as Record<string, unknown> | undefined;
      if (coldEff === undefined) continue;
      const csm = Math.min(1.6, Number(coldEff.coldShieldDamageMultiplier));
      const coldExcl = new Set<string>(coldCard.draftPolicy.excludedTurrets ?? []);
      for (const altCard of combinedCards) {
        if (
          altCard === null ||
          typeof altCard !== 'object' ||
          altCard.id === coldCard.id ||
          altCard.draftPolicy === null ||
          typeof altCard.draftPolicy !== 'object' ||
          !Array.isArray(altCard.ruleHook?.effects) ||
          !canCoDraft(coldCard, altCard)
        ) {
          continue;
        }
        const altEff = altCard.ruleHook.effects.find((e) => {
          if (e === null || typeof e !== 'object') return false;
          const rec = e as unknown as Record<string, unknown>;
          return (
            rec.kind === 'alternating_salvo_polarity' &&
            isFiniteNum(rec.oddShieldDamageMultiplier) &&
            Number(rec.oddShieldDamageMultiplier) > 1
          );
        }) as unknown as Record<string, unknown> | undefined;
        if (altEff === undefined) continue;
        const osm = Math.min(1.6, Number(altEff.oddShieldDamageMultiplier));
        // [Commit 6X / #665 Core Slice AG Sync] Live engine.ts:207,4485-4488 caps coldShieldMult * oddShieldMult at MAX_JOINT_CARD_SHIELD_DAMAGE_MULT (1.70x)
        const combinedShieldMult = Math.min(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, csm * osm);
        const altExcl = new Set<string>(altCard.draftPolicy.excludedTurrets ?? []);
        const sharedTurretDefs = bundle.turrets.filter((t) => !coldExcl.has(t.id) && !altExcl.has(t.id));
        const sharedTurrets = sharedTurretDefs.map((t) => t.id);
        if (combinedShieldMult > 1.75 + 1e-9) {
          if (sharedTurrets.length > 0) {
            warnings.push(
              `cross-card cold-bore+polarity-shield: co-draftable ${coldCard.id} (${csm.toFixed(2)}x) + ${altCard.id} (${osm.toFixed(2)}x) stack to ${combinedShieldMult.toFixed(3)}x effective shield damage (cap=${MAX_JOINT_CARD_SHIELD_DAMAGE_MULT.toFixed(2)}x, engine.ts:4485-4488) on [${sharedTurrets.join(', ')}]`,
            );
          }
        }
        // [Commit 6Y / R76-2] Post-#665 Slice AG (1.70x cap): monitor #07 + #09 2-shot shielded DPS regression via even-shot full shred wipe (engine.ts:7683,11627-11637)
        if (
          sharedTurretDefs.length > 0 &&
          isFiniteNum(coldEff.coldArmorShredBonus) &&
          isFiniteNum(altEff.oddDamageMultiplier) &&
          isFiniteNum(altEff.oddArmorShredBonus) &&
          isFiniteNum(altEff.evenDamageMultiplier) &&
          isFiniteNum(altEff.evenArmorShredMultiplier)
        ) {
          let maxShieldDr0709 = 0;
          for (const a of bundle.ashlings) {
            if (
              a !== null &&
              typeof a === 'object' &&
              isFiniteNum(a.shield) &&
              a.shield > 0 &&
              isFiniteNum(a.shieldDamageReduction) &&
              a.shieldDamageReduction > maxShieldDr0709
            ) {
              maxShieldDr0709 = a.shieldDamageReduction;
            }
          }
          if (maxShieldDr0709 > 0) {
            const coldShred07 = Number(coldEff.coldArmorShredBonus);
            const oddDmg09 = Number(altEff.oddDamageMultiplier);
            const oddShred09 = Number(altEff.oddArmorShredBonus);
            const evenDmg09 = Number(altEff.evenDamageMultiplier);
            const evenShredMult09 = Number(altEff.evenArmorShredMultiplier);
            const regressed0709: string[] = [];
            for (const t of sharedTurretDefs) {
              if (!isFiniteNum(t.stats.armorShred)) continue;
              const sCold = Math.min(1, Math.max(0, t.stats.armorShred + coldShred07));
              const soloColdHit = csm * (1 - maxShieldDr0709 * (1 - sCold));
              if (!(soloColdHit > 1e-9)) continue;
              const jointOdd = oddDmg09 * combinedShieldMult * (1 - maxShieldDr0709 * (1 - Math.min(1, sCold + oddShred09)));
              const jointEven = evenDmg09 * csm * (1 - maxShieldDr0709 * (1 - Math.min(1, sCold * evenShredMult09)));
              const jointRatio = (jointOdd + jointEven) / (2 * soloColdHit);
              if (jointRatio < 0.995 - 1e-9) {
                regressed0709.push(`${t.id}(${jointRatio.toFixed(3)}x)`);
              }
            }
            if (regressed0709.length > 0) {
              warnings.push(
                `cross-card cold-bore+polarity-shield-regression: co-draftable ${coldCard.id} + ${altCard.id} under ${MAX_JOINT_CARD_SHIELD_DAMAGE_MULT.toFixed(2)}x cap regresses 2-shot shielded DPS vs ${coldCard.id} solo via even-shot shred wipe on [${regressed0709.join(', ')}]`,
              );
            }
          }
        }
      }
    }
    // [Commit 7B / #705 Core Slice AJ & #706 Core Slice AM Sync]
    // - R76-4 resolved (#705 AJ): #29 guardrail_bankshot_ricochet preserves cumulative totalPiercedCount across wall bounce, restoring #29 <-> #28/#31 synergy.
    // - R77-1 resolved (#706 AM): #33 isLinearTerminal now runs BEFORE #12 farPierceBonus follow-through, making #12 + #33 a positive synergy.
    // [Commit 7D / #714 Core Slice AP@670c43b2 Sync]
    // - R78-1 resolved (#714 AP): #40 shatter_breach_charge now guards recursion via damageSource==='shatter_breach_cone' (cardsExpansion.ts:12825) instead of shrapnelDepth>=2.
    // - R78-3 tidereel portion resolved (#714 AP): canReturningBladeTriggerTerminal (engine.ts:9700-9718,11081,11369,11579) caps single-blade terminal executions.
    // - R78-4 resolved (#714 AP): syncSlagPlateBarrierCapExpansion (cardsExpansion.ts:2637,2833,12152,13989-14043,14059; upgrades.ts:2470,2854) makes #51 + maxHpMultiplier<1 strictly commutative.

    // [Commit 7B / R78-2] Cross-card #44 capacitor_five_hit_strike wiping #19 split-harvest crit payoff & #21 4-shot<5-hit window mismatch
    for (const capCard of combinedCards) {
      if (
        capCard === null ||
        typeof capCard !== 'object' ||
        capCard.draftPolicy === null ||
        typeof capCard.draftPolicy !== 'object' ||
        !Array.isArray(capCard.ruleHook?.effects)
      ) {
        continue;
      }
      const capEff = capCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'capacitor_five_hit_strike',
      ) as unknown as Record<string, unknown> | undefined;
      if (!capEff) continue;
      const capHitsReq = isFiniteNum(capEff.hitsRequired) ? capEff.hitsRequired : 5;
      const capExcl = new Set<string>(
        Array.isArray(capCard.draftPolicy.excludedTurrets) ? capCard.draftPolicy.excludedTurrets : [],
      );
      for (const other of combinedCards) {
        if (
          other === null ||
          typeof other !== 'object' ||
          other.id === capCard.id ||
          other.draftPolicy === null ||
          typeof other.draftPolicy !== 'object' ||
          !Array.isArray(other.ruleHook?.effects) ||
          !canCoDraft(capCard, other)
        ) {
          continue;
        }
        const otherExcl = new Set<string>(
          Array.isArray(other.draftPolicy.excludedTurrets) ? other.draftPolicy.excludedTurrets : [],
        );
        const sharedTurrets = bundle.turrets
          .filter((t) => !capExcl.has(t.id) && !otherExcl.has(t.id))
          .map((t) => t.id);
        if (sharedTurrets.length === 0) continue;
        if (
          other.ruleHook.effects.some(
            (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'splitter_frenzy_harvest',
          )
        ) {
          warnings.push(
            `cross-card capacitor-strike+split-harvest: ${capCard.id} zero-crit rule wipes ~88%-96% of ${other.id} 12-stack crit payoff while retaining extra-splitter tax on [${sharedTurrets.join(', ')}]`,
          );
        }
        const gsEff = other.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'throttle_gearshift_surge',
        ) as unknown as Record<string, unknown> | undefined;
        if (gsEff && isFiniteNum(gsEff.maxShots) && gsEff.maxShots < capHitsReq) {
          warnings.push(
            `cross-card capacitor-strike+gearshift-window: ${other.id} maxShots=${gsEff.maxShots} expires before ${capCard.id} hitsRequired=${capHitsReq} triggering hit (0% crit conversion on [${sharedTurrets.join(', ')}])`,
          );
        }
      }
    }

    // [Commit 7B / R78-3 -> Commit 7D / #714 AP Sync] Cross-card #33 terminal_pierce_execution + #28 skewer_rupture_ramp dual-regime failure (n=3 1.72x-1.86x stat-crush vs n=6 pierce cap collapse; tidereel double terminal closed in #714 AP)
    for (const termCard of combinedCards) {
      if (
        termCard === null ||
        typeof termCard !== 'object' ||
        termCard.draftPolicy === null ||
        typeof termCard.draftPolicy !== 'object' ||
        !Array.isArray(termCard.ruleHook?.effects)
      ) {
        continue;
      }
      const termEff = termCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'terminal_pierce_execution',
      ) as unknown as Record<string, unknown> | undefined;
      if (
        !termEff ||
        !isFiniteNum(termEff.maxStartingPierceLeft) ||
        termEff.maxStartingPierceLeft > 2 ||
        !isFiniteNum(termEff.terminalDamageMultiplier) ||
        termEff.terminalDamageMultiplier < 1.3 - 1e-9 ||
        termEff.terminalGuaranteedCrit !== true
      ) {
        continue;
      }
      const termExcl = new Set<string>(
        Array.isArray(termCard.draftPolicy.excludedTurrets) ? termCard.draftPolicy.excludedTurrets : [],
      );
      for (const skewCard of combinedCards) {
        if (
          skewCard === null ||
          typeof skewCard !== 'object' ||
          skewCard.id === termCard.id ||
          skewCard.draftPolicy === null ||
          typeof skewCard.draftPolicy !== 'object' ||
          !Array.isArray(skewCard.ruleHook?.effects) ||
          !canCoDraft(termCard, skewCard)
        ) {
          continue;
        }
        const skewEff = skewCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'skewer_rupture_ramp',
        ) as unknown as Record<string, unknown> | undefined;
        if (!skewEff || !isFiniteNum(skewEff.perPierceDamageBonus) || skewEff.perPierceDamageBonus <= 0) continue;
        const skewExcl = new Set<string>(
          Array.isArray(skewCard.draftPolicy.excludedTurrets) ? skewCard.draftPolicy.excludedTurrets : [],
        );
        const sharedTurrets = bundle.turrets
          .filter((t) => !termExcl.has(t.id) && !skewExcl.has(t.id))
          .map((t) => t.id);
        if (sharedTurrets.length > 0) {
          warnings.push(
            `cross-card terminal-execution+skewer-rupture: ${termCard.id} + ${skewCard.id} causes n=3 stat-crush (1.72x-1.86x) while maxStartingPierceLeft=${termEff.maxStartingPierceLeft} collapses n=6 pierce scaling on [${sharedTurrets.join(', ')}]`,
          );
        }
      }
    }

    // [Commit 7F / Core Slice AQ@998ccb5a Sync]
    // - R79-1 resolved (Core Slice AQ): canProjectileTriggerTerminalExecution / recordProjectileTerminalExecution (engine.ts:9701-9719,11933-11941) cap linear #12+#33 to 1 non-kill terminal crit.
    // - R79-4 resolved (Core Slice AQ): engine.ts:22083-22116 removes !attackBlockedByAegis so ready #13 blocks only contact breach while #41 26-dmg blast still lands separately.

    // [Commit 7C / R79-2] Cross-card #60 gravity_barricade_rig + #34 rail_corridor_protocol_tide collapsing both rails <60px and shutting off 12% mutual DR while barricades stay alive
    for (const barCard of combinedCards) {
      if (
        barCard === null ||
        typeof barCard !== 'object' ||
        barCard.draftPolicy === null ||
        typeof barCard.draftPolicy !== 'object' ||
        !Array.isArray(barCard.ruleHook?.effects) ||
        !barCard.ruleHook.effects.some(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'gravity_barricade_rig',
        )
      ) {
        continue;
      }
      const barExcl = new Set<string>(
        Array.isArray(barCard.draftPolicy.excludedTurrets) ? barCard.draftPolicy.excludedTurrets : [],
      );
      for (const railCard of combinedCards) {
        if (
          railCard === null ||
          typeof railCard !== 'object' ||
          railCard.id === barCard.id ||
          railCard.draftPolicy === null ||
          typeof railCard.draftPolicy !== 'object' ||
          !Array.isArray(railCard.ruleHook?.effects) ||
          !canCoDraft(barCard, railCard)
        ) {
          continue;
        }
        const railEff = railCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'rail_corridor_protocol_tide',
        ) as unknown as Record<string, unknown> | undefined;
        if (!railEff || !isFiniteNum(railEff.mutualDamageReduction) || railEff.mutualDamageReduction <= 0) continue;
        const railExcl = new Set<string>(
          Array.isArray(railCard.draftPolicy.excludedTurrets) ? railCard.draftPolicy.excludedTurrets : [],
        );
        const sharedTurrets792 = bundle.turrets
          .filter((t) => !barExcl.has(t.id) && !railExcl.has(t.id))
          .map((t) => t.id);
        if (sharedTurrets792.length > 0) {
          warnings.push(
            `cross-card barricade+rail-corridor-dr-collapse: co-draftable ${barCard.id} pulls living wing enemies past barricades into centerX=270 (dx=31.4px < 60px), shutting off ${railCard.id} ${(railEff.mutualDamageReduction * 100).toFixed(0)}% mutual DR on [${sharedTurrets792.join(', ')}] (cardsExpansion.ts:12055-12068,12650,12786)`,
          );
        }
      }
    }

    // [Commit 7G / #735 Core Slice AR@629d1a25] R80-2 & R80-3 cross-card monitors retired:
    // - R80-2 closed by engine.ts:1056-1061,2508 clearFieldRepairEmpowerAll(cm) inside enterTurretOverheat;
    // - R80-3 closed by cardsExpansion.ts:4459,7399 & engine.ts:4916-4919,4943-4944,9812 passing shrapnelDepth=1 with activeShrapnelDepth guard.

    // [Commit 7D / R80-4] Cross-card active #12 farPierceBonus>=1 + linear multi-pierce amplifiers (#32/#28/#30) far-range queue amplification
    for (const lrCard of combinedCards) {
      if (
        lrCard === null ||
        typeof lrCard !== 'object' ||
        lrCard.draftPolicy === null ||
        typeof lrCard.draftPolicy !== 'object' ||
        !Array.isArray(lrCard.ruleHook?.effects)
      ) {
        continue;
      }
      let farBonus804 = 0;
      for (const e of lrCard.ruleHook.effects) {
        if (e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'long_range_acceleration') {
          const rb = (e as unknown as Record<string, unknown>).farPierceBonus;
          if (typeof rb === 'number' && Number.isFinite(rb) && Math.floor(rb) >= 1) {
            farBonus804 += Math.floor(rb);
          }
        }
      }
      if (farBonus804 < 1) continue;
      const lrExcl804 = new Set<string>(
        Array.isArray(lrCard.draftPolicy.excludedTurrets) ? lrCard.draftPolicy.excludedTurrets : [],
      );
      const ampPartners: string[] = [];
      for (const other of combinedCards) {
        if (
          other === null ||
          typeof other !== 'object' ||
          other.id === lrCard.id ||
          other.draftPolicy === null ||
          typeof other.draftPolicy !== 'object' ||
          !Array.isArray(other.ruleHook?.effects) ||
          !canCoDraft(lrCard, other)
        ) {
          continue;
        }
        const isLinearPierceAmp = other.ruleHook.effects.some((e) => {
          if (e === null || typeof e !== 'object') return false;
          const k = (e as unknown as Record<string, unknown>).kind;
          return k === 'choke_bore_sabot' || k === 'skewer_rupture_ramp' || k === 'vacuum_slipstream_lane';
        });
        if (!isLinearPierceAmp) continue;
        const otherExcl = new Set<string>(
          Array.isArray(other.draftPolicy.excludedTurrets) ? other.draftPolicy.excludedTurrets : [],
        );
        if (
          bundle.turrets.some(
            (t) =>
              t.delivery !== 'delayed_mortar' &&
              t.delivery !== 'returning_blade' &&
              !lrExcl804.has(t.id) &&
              !otherExcl.has(t.id),
          )
        ) {
          ampPartners.push(other.id);
        }
      }
      if (ampPartners.length > 0) {
        warnings.push(
          `cross-card sniper-far-pierce+linear-pierce-amp: ${lrCard.id} farPierceBonus (+${farBonus804}) multiplies linear far-range multi-target DPS with co-draftable [${ampPartners.join(', ')}] (60Hz 5-7 target line: ashrain #32+#12=3.02x, ashlance #28+#12=2.37x / #30+#12=1.93x)`,
        );
      }
    }

    // [Commit 7E / R81-2] Cross-card #28 skewer_rupture_ramp + #30 vacuum_slipstream_lane multiplying +35% outside 2.75x pierce hard cap (engine.ts:9540; cardsExpansion.ts:4852-4854,8901-8982)
    for (const skewCard of combinedCards) {
      if (
        skewCard === null ||
        typeof skewCard !== 'object' ||
        skewCard.draftPolicy === null ||
        typeof skewCard.draftPolicy !== 'object' ||
        !Array.isArray(skewCard.ruleHook?.effects)
      ) {
        continue;
      }
      const skewEff = skewCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'skewer_rupture_ramp',
      ) as unknown as Record<string, unknown> | undefined;
      if (!skewEff || !isFiniteNum(skewEff.totalPierceRampHardCap) || skewEff.totalPierceRampHardCap <= 1) continue;
      const hardCap = skewEff.totalPierceRampHardCap;
      const ruptureBonus = isFiniteNum(skewEff.ruptureIncomingBonus) ? Math.max(0, skewEff.ruptureIncomingBonus) : 0;
      const skewExcl = new Set<string>(
        Array.isArray(skewCard.draftPolicy.excludedTurrets) ? skewCard.draftPolicy.excludedTurrets : [],
      );
      for (const vacCard of combinedCards) {
        if (
          vacCard === null ||
          typeof vacCard !== 'object' ||
          vacCard.id === skewCard.id ||
          vacCard.draftPolicy === null ||
          typeof vacCard.draftPolicy !== 'object' ||
          !Array.isArray(vacCard.ruleHook?.effects) ||
          !canCoDraft(skewCard, vacCard)
        ) {
          continue;
        }
        const vacEff = vacCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'vacuum_slipstream_lane',
        ) as unknown as Record<string, unknown> | undefined;
        if (!vacEff || !isFiniteNum(vacEff.bossInLaneDamageBonus) || vacEff.bossInLaneDamageBonus <= 0) continue;
        const combinedPeak = hardCap * (1 + ruptureBonus) * (1 + vacEff.bossInLaneDamageBonus);
        if (combinedPeak <= 3.5 + 1e-9) continue;
        const vacExcl = new Set<string>(
          Array.isArray(vacCard.draftPolicy.excludedTurrets) ? vacCard.draftPolicy.excludedTurrets : [],
        );
        const sharedTurrets812 = bundle.turrets
          .filter((t) => !skewExcl.has(t.id) && !vacExcl.has(t.id))
          .map((t) => t.id);
        if (sharedTurrets812.length > 0) {
          warnings.push(
            `cross-card skewer-rupture+vacuum-slipstream: ${skewCard.id} (hardCap=${hardCap.toFixed(2)}x, +${(ruptureBonus * 100).toFixed(0)}% rupture) * ${vacCard.id} (+${(vacEff.bossInLaneDamageBonus * 100).toFixed(0)}% in-lane pierce outside cap = ${combinedPeak.toFixed(2)}x, engine.ts:9540) + auto-funneling on [${sharedTurrets812.join(', ')}]`,
          );
        }
      }
    }

    // [Commit 7E / R81-3] Cross-card #46 shred_resonance_arc skipping primary struck target (cardsExpansion.ts:10607) yet unlocking #45 slag_contagion_spread (draft.ts:644)
    for (const shredCard of combinedCards) {
      if (
        shredCard === null ||
        typeof shredCard !== 'object' ||
        shredCard.draftPolicy === null ||
        typeof shredCard.draftPolicy !== 'object' ||
        !Array.isArray(shredCard.ruleHook?.effects)
      ) {
        continue;
      }
      const shredEff = shredCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'shred_resonance_arc',
      ) as unknown as Record<string, unknown> | undefined;
      if (!shredEff) continue;
      const softMult = isFiniteNum(shredEff.softTargetDamageMultiplier) ? shredEff.softTargetDamageMultiplier : 0.88;
      const shredExcl = new Set<string>(
        Array.isArray(shredCard.draftPolicy.excludedTurrets) ? shredCard.draftPolicy.excludedTurrets : [],
      );
      for (const contCard of combinedCards) {
        if (
          contCard === null ||
          typeof contCard !== 'object' ||
          contCard.id === shredCard.id ||
          contCard.draftPolicy === null ||
          typeof contCard.draftPolicy !== 'object' ||
          !Array.isArray(contCard.ruleHook?.effects) ||
          !canCoDraft(shredCard, contCard)
        ) {
          continue;
        }
        const contEff = contCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'slag_contagion_spread',
        ) as unknown as Record<string, unknown> | undefined;
        if (!contEff) continue;
        const cleanMult = isFiniteNum(contEff.cleanTargetDamageMultiplier) ? contEff.cleanTargetDamageMultiplier : 0.85;
        if (!(softMult < 1 && cleanMult < 1)) continue;
        const contExcl = new Set<string>(
          Array.isArray(contCard.draftPolicy.excludedTurrets) ? contCard.draftPolicy.excludedTurrets : [],
        );
        const sharedTurrets813 = bundle.turrets
          .filter((t) => !shredExcl.has(t.id) && !contExcl.has(t.id))
          .map((t) => t.id);
        if (sharedTurrets813.length > 0) {
          warnings.push(
            `cross-card shred-resonance+slag-contagion: ${shredCard.id} skips primary struck target (cardsExpansion.ts:10607) yet unlocks ${contCard.id} (draft.ts:644), compounding ${(softMult * cleanMult).toFixed(3)}x on soft targets & ${((cleanMult - 1) * 100).toFixed(0)}% on lone heavies across [${sharedTurrets813.join(', ')}]`,
          );
        }
      }
    }

    // [Commit 7E / R81-5] Cross-card #51 slag_plate_converter shared maxBarrierPerTide truncating/annihilating end-of-tide repair before beginTide reset (tide.ts:2865; cardsExpansion.ts:12151,14086-14106)
    for (const slagCard of combinedCards) {
      if (
        slagCard === null ||
        typeof slagCard !== 'object' ||
        slagCard.draftPolicy === null ||
        typeof slagCard.draftPolicy !== 'object' ||
        !Array.isArray(slagCard.ruleHook?.effects)
      ) {
        continue;
      }
      const slagEff = slagCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'slag_plate_converter',
      ) as unknown as Record<string, unknown> | undefined;
      if (
        !slagEff ||
        !isFiniteNum(slagEff.conversionMultiplier) ||
        slagEff.conversionMultiplier <= 0 ||
        !isFiniteNum(slagEff.maxBarrierPerTide) ||
        slagEff.maxBarrierPerTide <= 0
      ) {
        continue;
      }
      const slagExcl = new Set<string>(
        Array.isArray(slagCard.draftPolicy.excludedTurrets) ? slagCard.draftPolicy.excludedTurrets : [],
      );
      const healerIds: string[] = [];
      let totalCombatHealCap = 0;
      for (const other of combinedCards) {
        if (
          other === null ||
          typeof other !== 'object' ||
          other.id === slagCard.id ||
          other.draftPolicy === null ||
          typeof other.draftPolicy !== 'object' ||
          !Array.isArray(other.ruleHook?.effects) ||
          !canCoDraft(slagCard, other)
        ) {
          continue;
        }
        const otherExcl = new Set<string>(
          Array.isArray(other.draftPolicy.excludedTurrets) ? other.draftPolicy.excludedTurrets : [],
        );
        if (!bundle.turrets.some((t) => !slagExcl.has(t.id) && !otherExcl.has(t.id))) continue;
        let cardHealCap = 0;
        for (const e of other.ruleHook.effects) {
          if (e === null || typeof e !== 'object') continue;
          const rec = e as unknown as Record<string, unknown>;
          if (rec.kind === 'hold_fire_field_repair' && isFiniteNum(rec.maxRepairPerTide) && rec.maxRepairPerTide > 0) {
            cardHealCap += rec.maxRepairPerTide;
          } else if (rec.kind === 'armor_break_salvage_surge' && isFiniteNum(rec.maxHealPerTide) && rec.maxHealPerTide > 0) {
            cardHealCap += rec.maxHealPerTide;
          }
        }
        if (cardHealCap > 0) {
          healerIds.push(other.id);
          totalCombatHealCap += cardHealCap;
        }
      }
      const maxCombatBar = totalCombatHealCap * slagEff.conversionMultiplier;
      if (healerIds.length > 0 && maxCombatBar >= slagEff.maxBarrierPerTide - 1e-9) {
        warnings.push(
          `cross-card slag-plate+tide-clear-repair-truncation: ${slagCard.id} maxBarrierPerTide=${slagEff.maxBarrierPerTide} is shared with end-of-tide repair before beginTide reset (tide.ts:2865; cardsExpansion.ts:12151,14086-14106); combat heals from [${healerIds.join(', ')}] (up to ${maxCombatBar.toFixed(1)} >= ${slagEff.maxBarrierPerTide}) silently annihilate tide-clear repair (+0 barrier, +0 HP)`,
        );
      }
    }

    // [Commit 7J / #766 Core Slice AX R2] Retired R85-1 (#07+#33 cap bypass, closed at src/sim/engine.ts:8441-8461,8526-8548),
    // R85-4 (#20+#26 Cryo Redline & #02 skip, closed at src/sim/engine.ts:506-507,2840-2936), and R85-5 tri-card shield spike (<=2.25x at src/sim/engine.ts:8092-8123).
    // [Commit 7J / R86-1] Cross-card #07 cold_bore_burst + #54 thermal_shield_capacitor: overheat cancel resets heat to 55% > 48% hot-cliff (-51.0% vs cold shot) while stacking 0.92x * 0.82x = 0.7544x passive cooling (src/data/cardsExpansion.ts:1985-2002; src/sim/cardsExpansion.ts:2725-2740,11967-11992; src/sim/engine.ts:2508-2525)
    for (const cbCard of combinedCards) {
      if (
        cbCard === null ||
        typeof cbCard !== 'object' ||
        cbCard.draftPolicy === null ||
        typeof cbCard.draftPolicy !== 'object' ||
        !Array.isArray(cbCard.ruleHook?.effects)
      ) {
        continue;
      }
      const cbEff = cbCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'cold_bore_burst',
      ) as unknown as Record<string, unknown> | undefined;
      if (!cbEff || !isFiniteNum(cbEff.hotThreshold) || !isFiniteNum(cbEff.passiveCoolMultiplier)) {
        continue;
      }
      const cbHotPct = cbEff.hotThreshold;
      const cbCoolMult = cbEff.passiveCoolMultiplier;
      const cbColdDmg = isFiniteNum(cbEff.coldDamageMultiplier) ? cbEff.coldDamageMultiplier : 1;
      const cbHotDmg = isFiniteNum(cbEff.hotDamageMultiplier) ? cbEff.hotDamageMultiplier : 1;
      const cbExcl = new Set<string>(
        Array.isArray(cbCard.draftPolicy.excludedTurrets) ? cbCard.draftPolicy.excludedTurrets : [],
      );
      for (const tsCard of combinedCards) {
        if (
          tsCard === null ||
          typeof tsCard !== 'object' ||
          tsCard.id === cbCard.id ||
          tsCard.draftPolicy === null ||
          typeof tsCard.draftPolicy !== 'object' ||
          !Array.isArray(tsCard.ruleHook?.effects) ||
          !canCoDraft(cbCard, tsCard)
        ) {
          continue;
        }
        const tsEff = tsCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'thermal_shield_capacitor',
        ) as unknown as Record<string, unknown> | undefined;
        if (!tsEff || !isFiniteNum(tsEff.cancelHeatResetRatio) || !isFiniteNum(tsEff.passiveCoolMultiplier)) {
          continue;
        }
        const resetPct = tsEff.cancelHeatResetRatio * 100;
        const tsCoolMult = tsEff.passiveCoolMultiplier;
        if (!(resetPct > cbHotPct + 1e-9)) continue;
        const tsExcl = new Set<string>(
          Array.isArray(tsCard.draftPolicy.excludedTurrets) ? tsCard.draftPolicy.excludedTurrets : [],
        );
        const shared861 = bundle.turrets
          .filter((t) => !cbExcl.has(t.id) && !tsExcl.has(t.id))
          .map((t) => t.id);
        if (shared861.length > 0) {
          const combinedCool861 = cbCoolMult * tsCoolMult;
          const postCancelVsColdPct = cbColdDmg > 0 ? ((cbHotDmg / cbColdDmg - 1) * 100).toFixed(1) : '0.0';
          warnings.push(
            `cross-card cold-bore+thermal-shield: ${tsCard.id} overheat cancel resets heat to ${resetPct.toFixed(0)}% > ${cbCard.id} hotThreshold ${cbHotPct.toFixed(0)}% (${postCancelVsColdPct}% vs cold shot) while stacking ${combinedCool861.toFixed(4)}x passive cooling on [${shared861.join(', ')}] (src/data/cardsExpansion.ts:1985-2002; src/sim/cardsExpansion.ts:2725-2740,11967-11992; src/sim/engine.ts:2508-2525)`,
          );
        }
      }
    }

    // [Commit 7K -> 7L / R87-2, R87-4, R88-2, R88-3, R89-1, R90-1, R90-2, R90-3]
    // Retired in Commit 7L:
    // - R87-1 (#48+#02) closed by #799 Core Slice BB R2@0789c805 (src/sim/cardsExpansion.ts:11882-11912 shared killHeatRefundBudget);
    // - R88-1 (#07+#49) & R88-4 (#41+#06) closed by #800 Core Slice BC R2@c7ee77a2 (src/sim/engine.ts:8119-8286,3145-3153,23996-24004).
    const validCombinedCards7K = combinedCards.filter(
      (c): c is DraftableCardDef =>
        c !== null &&
        typeof c === 'object' &&
        c.draftPolicy !== null &&
        typeof c.draftPolicy === 'object' &&
        Array.isArray(c.ruleHook?.effects),
    );
    const findEffKind7K = (c: DraftableCardDef, kind: string): Record<string, unknown> | undefined =>
      c.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === kind,
      ) as unknown as Record<string, unknown> | undefined;
    const sharedTurretsForPair7K = (a: DraftableCardDef, b: DraftableCardDef): string[] => {
      const aEx = new Set<string>(Array.isArray(a.draftPolicy.excludedTurrets) ? a.draftPolicy.excludedTurrets : []);
      const bEx = new Set<string>(Array.isArray(b.draftPolicy.excludedTurrets) ? b.draftPolicy.excludedTurrets : []);
      return bundle.turrets.filter((t) => !aEx.has(t.id) && !bEx.has(t.id)).map((t) => t.id);
    };

    for (const a of validCombinedCards7K) {
      // R87-2: #32 choke_bore_sabot + #26 cryo_inversion_redline zero-overheat auto-pick combo
      const chokeEff = findEffKind7K(a, 'choke_bore_sabot');
      if (chokeEff && isFiniteNum(chokeEff.spreadMultiplier) && chokeEff.spreadMultiplier <= 0.35 + 1e-9 && isFiniteNum(chokeEff.pierceBonus) && chokeEff.pierceBonus >= 2) {
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const cryoEff = findEffKind7K(b, 'cryo_inversion_redline');
          const cryoColdFr872 = cryoEff ? (cryoEff.coldFireRateMultiplier ?? cryoEff.cryoRedlineFireRateMultiplier) : undefined;
          if (!cryoEff || !isFiniteNum(cryoEff.lowRedlineMaxRatio) || cryoEff.lowRedlineMaxRatio > 0.4 + 1e-9 || !isFiniteNum(cryoColdFr872) || !(cryoColdFr872 > 1)) continue;
          const shared = sharedTurretsForPair7K(a, b);
          if (shared.length > 0) {
            warnings.push(
              `cross-card choke-bore+cryo-inversion: co-draftable ${a.id} (${chokeEff.spreadMultiplier.toFixed(2)}x spread, +${chokeEff.pierceBonus} pierce) + ${b.id} (10%-35% Cryo Redline +${((cryoColdFr872 - 1) * 100).toFixed(0)}% RoF) erases #32 heat/spread/RoF drawbacks for 1.44x-9.00x shielded DPS on [${shared.join(', ')}] (src/data/cardsExpansion.ts:1700-1717,1842-1860)`,
            );
          }
        }
      }

      // R87-4: #47 twin_beam_filament + #45 slag_contagion_spread clean-target tax regression
      const twinEff = findEffKind7K(a, 'twin_beam_filament');
      if (twinEff && isFiniteNum(twinEff.pulseIntervalSec) && twinEff.pulseIntervalSec <= 0.5 + 1e-9) {
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const slagEff = findEffKind7K(b, 'slag_contagion_spread');
          if (!slagEff || !isFiniteNum(slagEff.cleanTargetDamageMultiplier) || !(slagEff.cleanTargetDamageMultiplier < 1 - 1e-9)) continue;
          const shared = sharedTurretsForPair7K(a, b);
          if (shared.length > 0) {
            warnings.push(
              `cross-card twin-beam+slag-contagion: ${a.id} applies 0 on-hit status (only 0.43s proximity pulse slow), causing ${b.id} ${((slagEff.cleanTargetDamageMultiplier - 1) * 100).toFixed(1)}% clean-target tax to regress 2-target weave (0.98x-0.99x) and collapse solo Boss DPS to 0.69x on [${shared.join(', ')}] (src/sim/cardsExpansion.ts:11049-11050; src/sim/engine.ts:9968-9970)`,
            );
          }
        }
      }

      // R88-2: #26 cryo_inversion_redline + #49 aegis_shield_discharge zero-overheat Cryo-Redline Aegis auto-pick
      const cryoEff882 = findEffKind7K(a, 'cryo_inversion_redline');
      if (cryoEff882 && isFiniteNum(cryoEff882.lowRedlineMaxRatio) && cryoEff882.lowRedlineMaxRatio <= 0.4 + 1e-9) {
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const aegisEff = findEffKind7K(b, 'aegis_shield_discharge');
          if (!aegisEff || !isFiniteNum(aegisEff.empoweredDamageMultiplier) || !(aegisEff.empoweredDamageMultiplier > 1.15)) continue;
          const shared = sharedTurretsForPair7K(a, b);
          if (shared.length > 0) {
            warnings.push(
              `cross-card cryo-inversion+aegis-discharge: co-draftable ${a.id} (10%-35% Cryo Redline) + ${b.id} executes Tier-0 forge & Tier-2/3 discharge with 0 overheat wipe risk (1.35x-1.79x shielded, 1.04x-1.32x unshielded DPS) on [${shared.join(', ')}] (src/data/cardsExpansion.ts:1697-1716; src/sim/cardsExpansion.ts:4250-4335)`,
            );
          }
        }
      }

      // R88-3: #08 charge_release_cadence + #31 casing_bypass_core 0.84x pierced tax + discrete Redline heat-chunk singularity
      const chargeEff883 = findEffKind7K(a, 'charge_release_cadence');
      if (chargeEff883 && isFiniteNum(chargeEff883.heatPerShotMultiplier) && chargeEff883.heatPerShotMultiplier > 1) {
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const casingEff = findEffKind7K(b, 'casing_bypass_core');
          if (
            !casingEff ||
            !isFiniteNum(casingEff.unshieldedDamageMultiplier) ||
            !(casingEff.unshieldedDamageMultiplier < 1 - 1e-9) ||
            !isFiniteNum(casingEff.heatPerShotMultiplier) ||
            !(casingEff.heatPerShotMultiplier > 1 + 1e-9)
          ) {
            continue;
          }
          const combinedHeatMult = chargeEff883.heatPerShotMultiplier * casingEff.heatPerShotMultiplier;
          const sharedIds = sharedTurretsForPair7K(a, b);
          const singularTurrets = bundle.turrets
            .filter((t) => sharedIds.includes(t.id) && isFiniteNum(t.stats.heatPerShot) && t.stats.heatPerShot * combinedHeatMult > 20 + 1e-9)
            .map((t) => `${t.id}(${(t.stats.heatPerShot * combinedHeatMult).toFixed(2)}/shot)`);
          if (sharedIds.length > 0 && singularTurrets.length > 0) {
            warnings.push(
              `cross-card charge+casing-bypass: ${a.id} + ${b.id} taxes pierced unshielded hits (${casingEff.unshieldedDamageMultiplier.toFixed(2)}x) while stacking ${combinedHeatMult.toFixed(4)}x heatPerShot into >20% Redline singularity on [${singularTurrets.join(', ')}] (src/sim/engine.ts:4637-4643,9931-9932)`,
            );
          }
        }
      }

      // R90-1 (post-#819 Core Slice BH R2): even with 1.65x direct joint cap (src/sim/engine.ts:8123-8250),
      // #07 cold_bore_burst + #21 throttle_gearshift_surge 0.65x surge heat + +14% bonusCritChance still beats optimal Redline
      const cbEff901 = findEffKind7K(a, 'cold_bore_burst');
      if (
        cbEff901 &&
        isFiniteNum(cbEff901.coldThreshold) &&
        cbEff901.coldThreshold > 0 &&
        isFiniteNum(cbEff901.coldDamageMultiplier) &&
        cbEff901.coldDamageMultiplier > 1 &&
        isFiniteNum(cbEff901.passiveCoolMultiplier) &&
        cbEff901.passiveCoolMultiplier > 0
      ) {
        const cbThr = cbEff901.coldThreshold;
        const cbDmg = cbEff901.coldDamageMultiplier;
        const cbCool = cbEff901.passiveCoolMultiplier;
        const cbCp =
          isFiniteNum(cbEff901.coldPierceBonus) && Number.isInteger(cbEff901.coldPierceBonus) && cbEff901.coldPierceBonus >= 1
            ? cbEff901.coldPierceBonus
            : 0;
        const t0Tier = THROTTLE_TIERS[0];
        const surgeTiers = [THROTTLE_TIERS[2], THROTTLE_TIERS[3]];
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const sharedIds = sharedTurretsForPair7K(a, b);
          if (sharedIds.length === 0) continue;

          // R90-1: #07 + #21 throttle_gearshift_surge
          const gsEff = findEffKind7K(b, 'throttle_gearshift_surge');
          if (gsEff) {
            const trigCd = Number(gsEff.triggerCooldownSec);
            const winSec = Number(gsEff.windowSec);
            const staleSec = Number(gsEff.staleTierThresholdSec);
            const maxS = Number(gsEff.maxShots);
            const sHeat = Number(gsEff.surgeHeatMultiplier);
            const stHeat = Number(gsEff.staleTierHeatMultiplier);
            const sDmg = Number(gsEff.surgeDamageMultiplier);
            const sCrit = isFiniteNum(gsEff.bonusCritChance) ? gsEff.bonusCritChance : 0;
            if (
              isFiniteNum(trigCd) &&
              trigCd > 0 &&
              isFiniteNum(winSec) &&
              winSec > 0 &&
              isFiniteNum(staleSec) &&
              isFiniteNum(maxS) &&
              maxS >= 1 &&
              isFiniteNum(sHeat) &&
              sHeat < 1 - 1e-9 &&
              isFiniteNum(stHeat) &&
              isFiniteNum(sDmg) &&
              (sDmg > 1 + 1e-9 || sCrit > 1e-9)
            ) {
              const domTurrets901: string[] = [];
              for (const t of bundle.turrets) {
                if (
                  !sharedIds.includes(t.id) ||
                  !isFiniteNum(t.stats.fireRate) ||
                  t.stats.fireRate <= 0 ||
                  !isFiniteNum(t.stats.heatPerShot) ||
                  t.stats.heatPerShot <= 0 ||
                  !isFiniteNum(t.stats.coolPerSec) ||
                  t.stats.coolPerSec <= 0
                ) {
                  continue;
                }
                const baseGross = t.stats.fireRate * t.stats.heatPerShot;
                const optRedFr = calc4TierSustainedFr(baseGross, t.stats.coolPerSec, 1, 1);
                if (!(optRedFr > 1e-9)) continue;
                const baseRedDps = optRedFr * 1.45;
                const cc = isFiniteNum(t.stats.critChance) ? Math.min(1, Math.max(0, t.stats.critChance)) : 0;
                const cm = isFiniteNum(t.stats.critMultiplier) ? Math.max(1, t.stats.critMultiplier) : 1;
                const baseCritEv = 1 + cc * (cm - 1);
                const surgeCritEv = 1 + Math.min(1, cc + sCrit) * (cm - 1);
                const critLift = baseCritEv > 1e-9 ? surgeCritEv / baseCritEv : 1;
                const coldCool = t.stats.coolPerSec * cbCool;
                const effSurgeDmg = Math.min(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, cbDmg * sDmg);
                let bestRatio = 0;
                let bestPeak = 0;
                for (const tier of surgeTiers) {
                  const maxCapDur = Math.min(trigCd, winSec, maxS / (t.stats.fireRate * tier.fireRateMult));
                  const staleDur = Math.max(0, trigCd - staleSec);
                  const surgeGross = baseGross * tier.fireRateMult * tier.heatPerShotMult * sHeat;
                  const t0Gross = baseGross * t0Tier.fireRateMult * t0Tier.heatPerShotMult;
                  const peakBoundDur =
                    surgeGross > coldCool + 1e-9 ? cbThr / (surgeGross - coldCool) : maxCapDur;
                  const cycleBoundDur =
                    surgeGross > t0Gross + 1e-9
                      ? (coldCool * trigCd - t0Gross * (trigCd + staleDur * Math.max(0, stHeat - 1))) /
                        (surgeGross - t0Gross)
                      : maxCapDur;
                  const sDur = Math.min(maxCapDur, peakBoundDur, cycleBoundDur);
                  if (!(sDur > 1e-6)) continue;
                  const t0Dur = Math.max(0, trigCd - sDur);
                  const peakHeat = Math.max(0, (surgeGross - coldCool) * sDur);
                  const cycleAvgDps =
                    (sDur * tier.fireRateMult * effSurgeDmg * critLift + t0Dur * t0Tier.fireRateMult * cbDmg) / trigCd;
                  const ratio = cycleAvgDps / baseRedDps;
                  if (ratio > bestRatio) {
                    bestRatio = ratio;
                    bestPeak = peakHeat;
                  }
                }
                if (bestRatio > 1.03 + 1e-9) {
                  domTurrets901.push(`${t.id}(${bestRatio.toFixed(3)}x,peak=${bestPeak.toFixed(1)}%)`);
                }
              }
              if (domTurrets901.length > 0) {
                warnings.push(
                  `cross-card cold-bore+gearshift-surge: ${a.id} + ${b.id} sustains 0%-overheat Cold-Bore surge cycle beating optimal Redline even under #819 BH ${MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT.toFixed(2)}x cap via 0.65x surge heat & crit lift on [${domTurrets901.join(', ')}] (src/sim/cardsExpansion.ts:4144-4166; src/sim/engine.ts:8123-8250)`,
                );
              }
            }
          }

          // [Commit 7N / #831 Core Slice BJ R2] Retired pre-BJ R91-1 (#07+#02 over-cooling) & R91-2 (#07+#08/#32 uncapped amps);
          // replaced with post-BJ R94-2 anti-synergy trap & 4-target split guards + R94-1 remaining cold-bore floor bypasses (#48/#20/#15/#58).
          // R94-2A: Post-#831 BJ #07 + #02 — resolveColdBoreHeatFloor blocks #02 inside <=28% while 0.88x * 0.71x = 0.6248x passive cool cuts Tier-1 cooling by -29.0% & 4-tier cold-hover DPS by -11.2%..-12.5%
          const kvEff942 = findEffKind7K(b, 'kill_heat_vent');
          if (
            kvEff942 &&
            isFiniteNum(kvEff942.passiveCoolMultiplier) &&
            kvEff942.passiveCoolMultiplier > 0 &&
            kvEff942.passiveCoolMultiplier < 1
          ) {
            const kvCool = kvEff942.passiveCoolMultiplier;
            const coolCutPct = (1 - kvCool) * 100;
            const trapped942Kv: string[] = [];
            for (const t of bundle.turrets) {
              if (
                !sharedIds.includes(t.id) ||
                t.delivery === 'delayed_mortar' ||
                !isFiniteNum(t.stats.fireRate) ||
                t.stats.fireRate <= 0 ||
                !isFiniteNum(t.stats.heatPerShot) ||
                t.stats.heatPerShot <= 0 ||
                !isFiniteNum(t.stats.coolPerSec) ||
                t.stats.coolPerSec <= 0
              ) {
                continue;
              }
              const baseGross = t.stats.fireRate * t.stats.heatPerShot;
              const soloHov = calc4TierSustainedFr(baseGross, t.stats.coolPerSec * cbCool, 1, 1);
              const pairHov = calc4TierSustainedFr(baseGross, t.stats.coolPerSec * cbCool * kvCool, 1, 1);
              if (soloHov > 1e-9) {
                const dpsDropPct = (1 - pairHov / soloHov) * 100;
                if (dpsDropPct >= 10 - 1e-9) {
                  trapped942Kv.push(`${t.id}(-${dpsDropPct.toFixed(1)}%)`);
                }
              }
            }
            if (trapped942Kv.length > 0) {
              warnings.push(
                `cross-card cold-bore+kill-vent-trap: post-#831 BJ resolveColdBoreHeatFloor blocks ${b.id} inside ${a.id} <=${cbThr.toFixed(0)}% band while stacking ${(cbCool * kvCool).toFixed(4)}x passive cool tax (-${coolCutPct.toFixed(1)}% Tier-1 cool), collapsing 4-tier cold-hover DPS on [${trapped942Kv.join(', ')}] (src/sim/engine.ts:2769-2795)`,
              );
            }
          }

          // R94-2B: Post-#831 BJ #07 + #08 — 1.65x joint cap clips 71.6% of #08 +38% damage while paying 100% of 0.72x RoF & 1.42x heat/shot (-20.3%..-29.6% DPS trap)
          const chEff942 = findEffKind7K(b, 'charge_release_cadence');
          if (
            chEff942 &&
            isFiniteNum(chEff942.damageMultiplier) &&
            chEff942.damageMultiplier > 1 &&
            isFiniteNum(chEff942.fireRateMultiplier) &&
            chEff942.fireRateMultiplier > 0 &&
            isFiniteNum(chEff942.heatPerShotMultiplier) &&
            chEff942.heatPerShotMultiplier > 0
          ) {
            const cappedDirect = Math.min(cbDmg * chEff942.damageMultiplier, Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, cbDmg, chEff942.damageMultiplier));
            const trapped942Ch: string[] = [];
            for (const t of bundle.turrets) {
              if (
                !sharedIds.includes(t.id) ||
                t.delivery === 'delayed_mortar' ||
                !isFiniteNum(t.stats.fireRate) ||
                !isFiniteNum(t.stats.heatPerShot) ||
                !isFiniteNum(t.stats.coolPerSec)
              ) {
                continue;
              }
              const baseGross = t.stats.fireRate * t.stats.heatPerShot;
              const coldCool = t.stats.coolPerSec * cbCool;
              const soloHov = calc4TierSustainedFr(baseGross, coldCool, 1, 1) * cbDmg;
              const pairHov =
                calc4TierSustainedFr(
                  baseGross * chEff942.fireRateMultiplier * chEff942.heatPerShotMultiplier,
                  coldCool,
                  1,
                  1,
                ) *
                chEff942.fireRateMultiplier *
                cappedDirect;
              if (soloHov > 1e-9 && pairHov / soloHov < 0.85) {
                trapped942Ch.push(`${t.id}(${((pairHov / soloHov - 1) * 100).toFixed(1)}%)`);
              }
            }
            if (trapped942Ch.length > 0) {
              warnings.push(
                `cross-card cold-bore+charge-cap-trap: post-#831 BJ ${MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT.toFixed(2)}x cap clips ${a.id} + ${b.id} damage while retaining ${chEff942.fireRateMultiplier}x RoF & ${chEff942.heatPerShotMultiplier}x heat tax, regressing 1-target cold-hover DPS on [${trapped942Ch.join(', ')}] (src/sim/engine.ts:8275-8413)`,
              );
            }
          }

          // R94-2C: Post-#831 BJ #07 + #32 — 1-target cold-hover drops -21.9% while 4-target pierce lines still beat both solo parents under 1.65x cap
          const sabEff942 = findEffKind7K(b, 'choke_bore_sabot');
          if (
            sabEff942 &&
            isFiniteNum(sabEff942.fireRateMultiplier) &&
            sabEff942.fireRateMultiplier > 0 &&
            isFiniteNum(sabEff942.heatPerShotMultiplier) &&
            sabEff942.heatPerShotMultiplier > 0
          ) {
            const sabBonus = isFiniteNum(sabEff942.pierceDamageBonusPerStack) ? sabEff942.pierceDamageBonusPerStack : 0.15;
            const sabStacks = isFiniteNum(sabEff942.pierceDamageMaxStacks) ? Math.max(0, Math.trunc(sabEff942.pierceDamageMaxStacks)) : 2;
            const sabPierce = isFiniteNum(sabEff942.pierceBonus) ? Math.max(0, Math.trunc(sabEff942.pierceBonus)) : 0;
            const split942Sab: string[] = [];
            for (const t of bundle.turrets) {
              if (
                !sharedIds.includes(t.id) ||
                t.delivery === 'delayed_mortar' ||
                !isFiniteNum(t.stats.fireRate) ||
                !isFiniteNum(t.stats.heatPerShot) ||
                !isFiniteNum(t.stats.coolPerSec) ||
                !isFiniteNum(t.stats.pierce) ||
                t.stats.pierce < 1
              ) {
                continue;
              }
              const baseGross = t.stats.fireRate * t.stats.heatPerShot;
              const coldCool = t.stats.coolPerSec * cbCool;
              const modGross = baseGross * sabEff942.fireRateMultiplier * sabEff942.heatPerShotMultiplier;
              const solo07Fr = calc4TierSustainedFr(baseGross, coldCool, 1, 1);
              const pairFr = calc4TierSustainedFr(modGross, coldCool, 1, 1) * sabEff942.fireRateMultiplier;
              const pellets = Math.max(1, Math.trunc(t.stats.projectileCount));
              const basePierce = Math.max(1, Math.trunc(t.stats.pierce));
              const solo07Hits = pellets * basePierce + cbCp;
              const outerHits = basePierce + sabPierce;
              const centerHits = basePierce + sabPierce + cbCp;
              const sumCappedPellet = (hits: number): number => {
                let s = 0;
                for (let k = 0; k < hits; k += 1) {
                  const rawChoke = 1 + sabBonus * Math.min(k, sabStacks);
                  s += Math.min(cbDmg * rawChoke, Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, cbDmg, rawChoke));
                }
                return s;
              };
              const pairLineSum = (pellets - 1) * sumCappedPellet(outerHits) + sumCappedPellet(centerHits);
              const solo07LineDps = solo07Fr * cbDmg * solo07Hits;
              const pairLineDps = pairFr * pairLineSum;
              const t1Ratio = solo07Fr > 1e-9 ? pairFr / solo07Fr : 1;
              if (solo07LineDps > 1e-9 && t1Ratio < 0.85 && pairLineDps / solo07LineDps > 1.08) {
                split942Sab.push(`${t.id}(1t=${((t1Ratio - 1) * 100).toFixed(1)}%,line=${(pairLineDps / solo07LineDps).toFixed(2)}x)`);
              }
            }
            if (split942Sab.length > 0) {
              warnings.push(
                `cross-card cold-bore+choke-bore-split: post-#831 BJ ${a.id} + ${b.id} splits into 1-target regression vs multi-target pierce-line domination under ${MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT.toFixed(2)}x cap on [${split942Sab.join(', ')}] (src/sim/cardsExpansion.ts:5083-5105,7046-7065)`,
              );
            }
          }

          // R94-1: Post-#831 BJ remaining cold-bore heat-floor bypasses (#48/#20/#15/#58 omit resolveColdBoreHeatFloor)
          const spEff941 = findEffKind7K(b, 'storm_pylon_surge_tide');
          if (spEff941 && isFiniteNum(spEff941.heatVentOnKill) && spEff941.heatVentOnKill > 0) {
            warnings.push(
              `cross-card cold-bore-floor-bypass: ${b.id} (${spEff941.heatVentOnKill} vent/kill) omits #831 BJ resolveColdBoreHeatFloor (vents inside ${a.id} <=${cbThr.toFixed(0)}% band up to 146%-154% baseline cool & steals untouched #02 9.2/s budget on [${sharedIds.join(', ')}]; src/sim/cardsExpansion.ts:12037-12116)`,
            );
          }
          const mfEff941 = findEffKind7K(b, 'mutual_fragility_pact');
          if (mfEff941 && isFiniteNum(mfEff941.killHeatRefund) && mfEff941.killHeatRefund > 0) {
            warnings.push(
              `cross-card cold-bore-floor-bypass: ${b.id} (${Math.min(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, mfEff941.killHeatRefund).toFixed(2)}/s) omits #831 BJ resolveColdBoreHeatFloor and pulls heat into ${a.id} <=${cbThr.toFixed(0)}% band on [${sharedIds.join(', ')}] (src/sim/engine.ts:2936-3037)`,
            );
          }
          const csEff941 = findEffKind7K(b, 'hit_triggered_counter_salvo');
          if (csEff941 && isFiniteNum(csEff941.heatRefundOnHit) && csEff941.heatRefundOnHit > 0) {
            warnings.push(
              `cross-card cold-bore-floor-bypass: ${b.id} (${csEff941.heatRefundOnHit} vent/hit) omits #831 BJ resolveColdBoreHeatFloor and pulls heat into ${a.id} <=${cbThr.toFixed(0)}% band on [${sharedIds.join(', ')}] (src/sim/engine.ts:23626-23640)`,
            );
          }
          const tsEff941 = findEffKind7K(b, 'thermal_sink_tower_deploy');
          if (tsEff941 && isFiniteNum(tsEff941.bonusCoolPerSecPerTower) && tsEff941.bonusCoolPerSecPerTower > 0) {
            warnings.push(
              `cross-card cold-bore-floor-bypass: ${b.id} (+${tsEff941.bonusCoolPerSecPerTower}/s/tower) omits #831 BJ #07 cold-bore gate and injects extra cooling inside ${a.id} <=${cbThr.toFixed(0)}% band on [${sharedIds.join(', ')}] (src/sim/cardsExpansion.ts:12516-12555)`,
            );
          }

          // R92-1: Live #07 coldPierceBonus>=1 + #12/#28/#30 zero-overheat cold-hover multi-target domination vs solo partner Redline hover
          if (cbCp >= 1) {
            const lrEff921 = findEffKind7K(b, 'long_range_acceleration');
            const skEff921 = findEffKind7K(b, 'skewer_rupture_ramp');
            const vacEff921 = findEffKind7K(b, 'vacuum_slipstream_lane');
            const isPierceLinePartner =
              (lrEff921 && isFiniteNum(lrEff921.farPierceBonus) && lrEff921.farPierceBonus >= 1) ||
              skEff921 !== undefined ||
              vacEff921 !== undefined;
            if (isPierceLinePartner) {
              const partnerHeatMult =
                vacEff921 && isFiniteNum(vacEff921.heatPerShotMultiplier) && vacEff921.heatPerShotMultiplier > 0
                  ? vacEff921.heatPerShotMultiplier
                  : 1;
              const dom921: string[] = [];
              for (const t of bundle.turrets) {
                if (
                  !sharedIds.includes(t.id) ||
                  t.delivery === 'delayed_mortar' ||
                  !isFiniteNum(t.stats.fireRate) ||
                  t.stats.fireRate <= 0 ||
                  !isFiniteNum(t.stats.heatPerShot) ||
                  t.stats.heatPerShot <= 0 ||
                  !isFiniteNum(t.stats.coolPerSec) ||
                  t.stats.coolPerSec <= 0 ||
                  !isFiniteNum(t.stats.pierce) ||
                  t.stats.pierce < 1
                ) {
                  continue;
                }
                const modGross = t.stats.fireRate * t.stats.heatPerShot * partnerHeatMult;
                const soloPartnerRedFr = calc4TierSustainedFr(modGross, t.stats.coolPerSec, 1, 1);
                const coldHovFr = calc4TierSustainedFr(modGross, t.stats.coolPerSec * cbCool, 1, 1);
                if (!(soloPartnerRedFr > 1e-9)) continue;
                const pellets = Math.max(1, Math.trunc(t.stats.projectileCount));
                const basePierce = Math.max(1, Math.trunc(t.stats.pierce));
                const partnerExtra =
                  lrEff921 && isFiniteNum(lrEff921.farPierceBonus) ? Math.max(0, Math.trunc(lrEff921.farPierceBonus)) : 0;
                const soloHits =
                  t.delivery === 'returning_blade'
                    ? 2 * pellets * (basePierce + partnerExtra)
                    : pellets * (basePierce + partnerExtra);
                const pierceLift = (soloHits + cbCp) / soloHits;
                const vsSoloPartnerRatio = (coldHovFr * cbDmg * pierceLift) / (soloPartnerRedFr * 1.45);
                if (vsSoloPartnerRatio > 1.05 + 1e-9) {
                  dom921.push(`${t.id}(vsPartner=${vsSoloPartnerRatio.toFixed(3)}x)`);
                }
              }
              if (dom921.length > 0) {
                warnings.push(
                  `cross-card cold-bore+pierce-line: ${a.id} (coldPierceBonus=+${cbCp}) + ${b.id} zero-overheat cold-hover beats solo partner optimal Redline on multi-target lines [${dom921.join(', ')}] (src/sim/engine.ts:8408,8673-8678,8753-8763)`,
                );
              }
            }
          }
        }
      }

      // [Commit 7M / #819 Core Slice BH R2] Retired R90-2 (#02/deferred/#23 lock-cool bypasses closed at engine.ts:2749,22697-22760 & cardsExpansion.ts:3618)
      // and R90-3 (#51+#14 dual-regime closed via actualHpHealed=0 at engine.ts:9215-9222; #51->#14 hover trap stays active below).

      // R93-1: Post-#819 BH R2 #23 quench_discharge_cone + #22 redline_governor_valve burns 4.80s CD, 0.70s 0.55x RoF & #16 ventBarrierArmed even when ventedHeat===0
      const qEff931 = findEffKind7K(a, 'quench_discharge_cone');
      if (qEff931 && isFiniteNum(qEff931.cooldownSec) && qEff931.cooldownSec > 0) {
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          if (findEffKind7K(b, 'redline_governor_valve') === undefined) continue;
          const shared931 = sharedTurretsForPair7K(a, b);
          if (shared931.length > 0) {
            warnings.push(
              `cross-card quench+redline-governor-lock: ${a.id} burns ${qEff931.cooldownSec}s CD, ${qEff931.recoveryDurationSec}s ${qEff931.coolTierFireRateMultiplier}x recovery tax & strips #16 ventBarrierArmed inside ${b.id} lock-cool window even when ventedHeat===0 on [${shared931.join(', ')}] (src/sim/cardsExpansion.ts:3587-3625)`,
            );
          }
        }
      }

      // R91-4: #58 thermal_sink_tower_deploy + #21 throttle_gearshift_surge infinite Tier-1 sustain & 17.0-unit Redline-skip singularity
      const sinkEff914 = findEffKind7K(a, 'thermal_sink_tower_deploy');
      if (
        sinkEff914 &&
        isFiniteNum(sinkEff914.maxActiveTowers) &&
        sinkEff914.maxActiveTowers >= 1 &&
        isFiniteNum(sinkEff914.bonusCoolPerSecPerTower) &&
        sinkEff914.bonusCoolPerSecPerTower > 0 &&
        isFiniteNum(sinkEff914.maxHeatMultiplier) &&
        sinkEff914.maxHeatMultiplier > 0
      ) {
        const flatCool914 = sinkEff914.bonusCoolPerSecPerTower * (1 + 0.5 * (Math.floor(sinkEff914.maxActiveTowers) - 1));
        const mhMult914 = sinkEff914.maxHeatMultiplier;
        const redBandWidth = (REDLINE_MAX_RATIO - REDLINE_MIN_RATIO) * HEAT_MAX * mhMult914;
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const gsEff914 = findEffKind7K(b, 'throttle_gearshift_surge');
          if (!gsEff914) continue;
          const trigCd = Number(gsEff914.triggerCooldownSec);
          const winSec = Number(gsEff914.windowSec);
          const staleSec = Number(gsEff914.staleTierThresholdSec);
          const maxS = Number(gsEff914.maxShots);
          const sHeat = Number(gsEff914.surgeHeatMultiplier);
          const stHeat = Number(gsEff914.staleTierHeatMultiplier);
          if (
            !isFiniteNum(trigCd) ||
            trigCd <= 0 ||
            !isFiniteNum(winSec) ||
            !isFiniteNum(staleSec) ||
            !isFiniteNum(maxS) ||
            !isFiniteNum(sHeat) ||
            !isFiniteNum(stHeat)
          ) {
            continue;
          }
          const shared914 = sharedTurretsForPair7K(a, b);
          const susTurrets914: string[] = [];
          const skipTurrets914: string[] = [];
          for (const t of bundle.turrets) {
            if (
              !shared914.includes(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              t.stats.coolPerSec <= 0
            ) {
              continue;
            }
            const shotsCycle = Math.max(1, trigCd * t.stats.fireRate);
            const surgeShots = Math.min(shotsCycle, maxS, winSec > 0 ? Math.floor(winSec * t.stats.fireRate) + 1 : 0);
            const staleShots = Math.min(Math.max(0, shotsCycle - surgeShots), Math.max(0, trigCd - staleSec) * t.stats.fireRate);
            const normShots = Math.max(0, shotsCycle - surgeShots - staleShots);
            const cycHeatMult = (surgeShots * sHeat + staleShots * stHeat + normShots) / shotsCycle;
            const baseGross = t.stats.fireRate * t.stats.heatPerShot * cycHeatMult;
            const baseNet = baseGross - (t.stats.coolPerSec + flatCool914);
            const baseSus = baseNet <= 1e-9 ? Number.POSITIVE_INFINITY : (HEAT_MAX * mhMult914) / baseNet;
            const pooledNet = baseGross * minGrossHeatFactor - (t.stats.coolPerSec * (1 + maxCoolTuningBonus) + flatCool914);
            const pooledSus =
              pooledNet <= 1e-9 ? Number.POSITIVE_INFINITY : ((HEAT_MAX + maxCoolHeatCapBonus) * mhMult914) / pooledNet;
            if (!Number.isFinite(baseSus) || baseSus > 38.0 + 1e-9 || !Number.isFinite(pooledSus) || pooledSus > 38.0 + 1e-9) {
              susTurrets914.push(
                `${t.id}(base=${Number.isFinite(baseSus) ? `${baseSus.toFixed(1)}s` : 'Inf'},pooled=${Number.isFinite(pooledSus) ? `${pooledSus.toFixed(1)}s` : 'Inf'})`,
              );
            }
            const staleShotHeat = t.stats.heatPerShot * stHeat;
            if (staleShotHeat > redBandWidth + 1e-9) {
              skipTurrets914.push(`${t.id}(${staleShotHeat.toFixed(2)}>${redBandWidth.toFixed(1)})`);
            }
          }
          if (susTurrets914.length > 0 || skipTurrets914.length > 0) {
            warnings.push(
              `cross-card thermal-sink+gearshift: ${a.id} + ${b.id} breaks Tier-1 sustain [${susTurrets914.join(', ')}] and skips compressed ${redBandWidth.toFixed(1)}-unit Redline band on [${skipTurrets914.join(', ')}] (src/sim/cardsExpansion.ts:2782-2785,4144-4166)`,
            );
          }
        }
      }

      // R89-1 (#807 Core Slice BE R2 synced 0.75/s): #20 mutual_fragility_pact (killHeatRefund > 0) + #21/#51/#58 uncoordinated sustain stacking (>38s Tier-1)
      const mfEff891 = findEffKind7K(a, 'mutual_fragility_pact');
      if (mfEff891 && isFiniteNum(mfEff891.killHeatRefund) && mfEff891.killHeatRefund > 0) {
        const cap891 = Math.min(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, mfEff891.killHeatRefund);
        const stackedPartners891: string[] = [];
        for (const b of validCombinedCards7K) {
          if (b.id === a.id || !canCoDraft(a, b)) continue;
          const sharedIds = sharedTurretsForPair7K(a, b);
          if (sharedIds.length === 0) continue;
          const gearEff891 = findEffKind7K(b, 'throttle_gearshift_surge');
          const slagEff891 = findEffKind7K(b, 'slag_plate_converter');
          const sinkEff891 = findEffKind7K(b, 'thermal_sink_tower_deploy');
          if (!gearEff891 && !slagEff891 && !sinkEff891) continue;
          const exceededTurrets: string[] = [];
          for (const t of bundle.turrets) {
            if (
              !sharedIds.includes(t.id) ||
              !isFiniteNum(t.stats.fireRate) ||
              t.stats.fireRate <= 0 ||
              !isFiniteNum(t.stats.heatPerShot) ||
              t.stats.heatPerShot <= 0 ||
              !isFiniteNum(t.stats.coolPerSec) ||
              t.stats.coolPerSec <= 0
            ) {
              continue;
            }
            let heatMult = 1;
            let coolMult = 1;
            let flatCool = 0;
            let maxHeatMult = 1;
            if (gearEff891) {
              const trigCd = Number(gearEff891.triggerCooldownSec);
              const winSec = Number(gearEff891.windowSec);
              const staleSec = Number(gearEff891.staleTierThresholdSec);
              const maxS = Number(gearEff891.maxShots);
              const sHeat = Number(gearEff891.surgeHeatMultiplier);
              const stHeat = Number(gearEff891.staleTierHeatMultiplier);
              if (
                !isFiniteNum(trigCd) ||
                trigCd <= 0 ||
                !isFiniteNum(winSec) ||
                !isFiniteNum(staleSec) ||
                !isFiniteNum(maxS) ||
                !isFiniteNum(sHeat) ||
                !isFiniteNum(stHeat) ||
                !(sHeat < 1 - 1e-9)
              ) {
                continue;
              }
              const shotsCycle = Math.max(1, trigCd * t.stats.fireRate);
              const surgeShots = Math.min(shotsCycle, maxS, winSec > 0 ? Math.floor(winSec * t.stats.fireRate) + 1 : 0);
              const staleShots = Math.min(Math.max(0, shotsCycle - surgeShots), Math.max(0, trigCd - staleSec) * t.stats.fireRate);
              const normShots = Math.max(0, shotsCycle - surgeShots - staleShots);
              heatMult = (surgeShots * sHeat + staleShots * stHeat + normShots) / shotsCycle;
            } else if (slagEff891) {
              const sCool = Number(slagEff891.shieldedCoolMultiplier);
              if (!isFiniteNum(sCool) || !(sCool > 1 + 1e-9)) continue;
              coolMult = sCool;
            } else if (sinkEff891) {
              const maxT = Number(sinkEff891.maxActiveTowers);
              const coolT = Number(sinkEff891.bonusCoolPerSecPerTower);
              const mhMult = Number(sinkEff891.maxHeatMultiplier);
              if (!isFiniteNum(maxT) || maxT < 1 || !isFiniteNum(coolT) || coolT <= 0 || !isFiniteNum(mhMult) || mhMult <= 0) {
                continue;
              }
              flatCool = coolT * (1 + 0.5 * (Math.floor(maxT) - 1));
              maxHeatMult = mhMult;
            }
            const gross891 = t.stats.fireRate * t.stats.heatPerShot * heatMult * minGrossHeatFactor;
            const cool891 = t.stats.coolPerSec * (1 + maxCoolTuningBonus) * coolMult + flatCool + cap891;
            const maxH891 = (HEAT_MAX + maxCoolHeatCapBonus) * maxHeatMult;
            const sustainSec = gross891 - cool891 <= 1e-9 ? Number.POSITIVE_INFINITY : maxH891 / (gross891 - cool891);
            if (!Number.isFinite(sustainSec) || sustainSec > 38.0 + 1e-9) {
              exceededTurrets.push(`${t.id}=${Number.isFinite(sustainSec) ? `${sustainSec.toFixed(1)}s` : 'Inf'}`);
            }
          }
          if (exceededTurrets.length > 0) {
            stackedPartners891.push(`${b.id}(${exceededTurrets.join(',')})`);
          }
        }
        if (stackedPartners891.length > 0) {
          warnings.push(
            `cross-card mutual-fragility+sustain-stack: ${a.id} (${cap891.toFixed(2)}/s uncoordinated killHeatRefund) stacks with [${stackedPartners891.join(', ')}] to exceed 38s pooled Tier-1 sustain (src/sim/constants.ts:69-71, src/sim/engine.ts:2891-2987)`,
          );
        }
      }
    }

    // [Commit 7G / R83-4] Cross-card #07 cold_bore_burst (hotThreshold) + #16 manual_vent_barrier (minPeakHeat) disjoint heat windows (engine.ts:7798-7799,8457-8468,8638-8653)
    for (const cbCard of combinedCards) {
      if (
        cbCard === null ||
        typeof cbCard !== 'object' ||
        cbCard.draftPolicy === null ||
        typeof cbCard.draftPolicy !== 'object' ||
        !Array.isArray(cbCard.ruleHook?.effects)
      ) {
        continue;
      }
      const cbEff = cbCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'cold_bore_burst',
      ) as unknown as Record<string, unknown> | undefined;
      if (!cbEff || !isFiniteNum(cbEff.hotThreshold)) continue;
      const cbHot = cbEff.hotThreshold;
      const cbExcl = new Set<string>(
        Array.isArray(cbCard.draftPolicy.excludedTurrets) ? cbCard.draftPolicy.excludedTurrets : [],
      );
      for (const mvCard of combinedCards) {
        if (
          mvCard === null ||
          typeof mvCard !== 'object' ||
          mvCard.id === cbCard.id ||
          mvCard.draftPolicy === null ||
          typeof mvCard.draftPolicy !== 'object' ||
          !Array.isArray(mvCard.ruleHook?.effects) ||
          !canCoDraft(cbCard, mvCard)
        ) {
          continue;
        }
        const mvEff = mvCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'manual_vent_barrier',
        ) as unknown as Record<string, unknown> | undefined;
        if (!mvEff || !isFiniteNum(mvEff.minPeakHeat) || cbHot >= mvEff.minPeakHeat - 1e-9) continue;
        const mvExcl = new Set<string>(
          Array.isArray(mvCard.draftPolicy.excludedTurrets) ? mvCard.draftPolicy.excludedTurrets : [],
        );
        const shared834 = bundle.turrets
          .filter((t) => !cbExcl.has(t.id) && !mvExcl.has(t.id))
          .map((t) => t.id);
        if (shared834.length > 0) {
          warnings.push(
            `cross-card cold-bore+manual-vent-barrier: ${cbCard.id} hotThreshold=${cbHot}% < ${mvCard.id} minPeakHeat=${mvEff.minPeakHeat}% creates disjoint heat windows (0 barrier in cold play or -73%..-75% shielded collapse on [${shared834.join(', ')}]; engine.ts:7798-7799,8457-8468,8638-8653)`,
          );
        }
      }
    }

    // [Commit 7G / R83-5] Cross-card #23 quench_discharge_cone recovery lock overlapping #21 throttle_gearshift_surge window (cardsExpansion.ts:956-976,3473-3499)
    for (const qCard of combinedCards) {
      if (
        qCard === null ||
        typeof qCard !== 'object' ||
        qCard.draftPolicy === null ||
        typeof qCard.draftPolicy !== 'object' ||
        !Array.isArray(qCard.ruleHook?.effects)
      ) {
        continue;
      }
      const qEff = qCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'quench_discharge_cone',
      ) as unknown as Record<string, unknown> | undefined;
      if (
        !qEff ||
        !isFiniteNum(qEff.recoveryDurationSec) ||
        !isFiniteNum(qEff.coolTierFireRateMultiplier) ||
        qEff.coolTierFireRateMultiplier >= 0.65 - 1e-9
      ) {
        continue;
      }
      const qRec = qEff.recoveryDurationSec;
      const qFr = qEff.coolTierFireRateMultiplier;
      const qExcl = new Set<string>(
        Array.isArray(qCard.draftPolicy.excludedTurrets) ? qCard.draftPolicy.excludedTurrets : [],
      );
      for (const gCard of combinedCards) {
        if (
          gCard === null ||
          typeof gCard !== 'object' ||
          gCard.id === qCard.id ||
          gCard.draftPolicy === null ||
          typeof gCard.draftPolicy !== 'object' ||
          !Array.isArray(gCard.ruleHook?.effects) ||
          !canCoDraft(qCard, gCard)
        ) {
          continue;
        }
        const gEff = gCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'throttle_gearshift_surge',
        ) as unknown as Record<string, unknown> | undefined;
        if (!gEff || !isFiniteNum(gEff.windowSec) || gEff.windowSec <= 0) continue;
        const overlapPct = (qRec / gEff.windowSec) * 100;
        if (overlapPct < 75 - 1e-9) continue;
        const gExcl = new Set<string>(
          Array.isArray(gCard.draftPolicy.excludedTurrets) ? gCard.draftPolicy.excludedTurrets : [],
        );
        const shared835 = bundle.turrets
          .filter((t) => !qExcl.has(t.id) && !gExcl.has(t.id))
          .map((t) => t.id);
        if (shared835.length > 0) {
          warnings.push(
            `cross-card quench-discharge+gearshift-surge: ${qCard.id} ${qRec.toFixed(2)}s ${qFr.toFixed(2)}x all-tier recovery covers ${overlapPct.toFixed(1)}% of ${gCard.id} ${gEff.windowSec.toFixed(2)}s surge window (-25%..-36% burst or 100% flick-strip on [${shared835.join(', ')}]; cardsExpansion.ts:956-976,3473-3499)`,
          );
        }
      }
    }

    // [Commit 7H / R82-2] Cross-card #53 emergency_bulkhead_last_stand + #03 missing_hp_overdrive: 2.50x RoF cap clips #53 invuln boost while uncapped +79.2% heat/shot x 0.65x cool forces mid-invuln & Tier-0 overheat (src/sim/cardsExpansion.ts:10907,10945-10954,10977-11006)
    for (const blkCard of combinedCards) {
      if (
        blkCard === null ||
        typeof blkCard !== 'object' ||
        blkCard.draftPolicy === null ||
        typeof blkCard.draftPolicy !== 'object' ||
        !Array.isArray(blkCard.ruleHook?.effects)
      ) {
        continue;
      }
      const blkEff = blkCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'emergency_bulkhead_last_stand',
      ) as unknown as Record<string, unknown> | undefined;
      if (
        !blkEff ||
        !isFiniteNum(blkEff.fireRateBoostMultiplier) ||
        !isFiniteNum(blkEff.postTriggerCoolMultiplier) ||
        !isFiniteNum(blkEff.invulnDurationSec)
      ) {
        continue;
      }
      const blkFrBoost = blkEff.fireRateBoostMultiplier;
      const blkCoolMult = blkEff.postTriggerCoolMultiplier;
      const blkInvulnSec = blkEff.invulnDurationSec;
      const blkMaxHpMult = isFiniteNum(blkEff.maxHpMultiplier) && blkEff.maxHpMultiplier > 0 ? blkEff.maxHpMultiplier : 1;
      const blkExcl = new Set<string>(
        Array.isArray(blkCard.draftPolicy.excludedTurrets) ? blkCard.draftPolicy.excludedTurrets : [],
      );
      for (const adrCard of combinedCards) {
        if (
          adrCard === null ||
          typeof adrCard !== 'object' ||
          adrCard.id === blkCard.id ||
          adrCard.draftPolicy === null ||
          typeof adrCard.draftPolicy !== 'object' ||
          !Array.isArray(adrCard.ruleHook?.effects) ||
          !canCoDraft(blkCard, adrCard)
        ) {
          continue;
        }
        const adrEff = adrCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'missing_hp_overdrive',
        ) as unknown as Record<string, unknown> | undefined;
        if (
          !adrEff ||
          !isFiniteNum(adrEff.fireRatePer10PctMissing) ||
          !isFiniteNum(adrEff.heatPerShotPer10PctMissing)
        ) {
          continue;
        }
        const frPer10 = adrEff.fireRatePer10PctMissing;
        const heatPer10 = adrEff.heatPerShotPer10PctMissing;
        const adrExcl = new Set<string>(
          Array.isArray(adrCard.draftPolicy.excludedTurrets) ? adrCard.draftPolicy.excludedTurrets : [],
        );
        const sharedTurrets822 = bundle.turrets.filter((t) => !blkExcl.has(t.id) && !adrExcl.has(t.id));
        const t0Fr822 = THROTTLE_TIERS[0]?.fireRateMult ?? 0.65;
        const t0Heat822 = THROTTLE_TIERS[0]?.heatPerShotMult ?? 0.45;
        const trapped822: string[] = [];
        let anyCapClip822 = false;
        let anyMidInvuln822 = false;
        let anyT0Overheat822 = false;
        for (const t of sharedTurrets822) {
          if (
            !isFiniteNum(t.stats.fireRate) ||
            t.stats.fireRate <= 0 ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec) ||
            t.hull === undefined ||
            t.hull === null ||
            !isFiniteNum(t.hull.maxHp) ||
            t.hull.maxHp <= 1
          ) {
            continue;
          }
          const effMaxHp = Math.max(1, Math.round(t.hull.maxHp * blkMaxHpMult));
          const missingTenPct = ((effMaxHp - 1) / effMaxHp) * 10;
          const fr03 = 1 + missingTenPct * frPer10;
          const rawCombinedFr = fr03 * blkFrBoost;
          const cappedFr = Math.min(2.5, rawCombinedFr);
          const heatMult03 = 1 + missingTenPct * heatPer10;
          const t1Net = t.stats.fireRate * cappedFr * t.stats.heatPerShot * heatMult03 - t.stats.coolPerSec * blkCoolMult;
          const t0Net = t.stats.fireRate * t0Fr822 * cappedFr * t.stats.heatPerShot * t0Heat822 * heatMult03 - t.stats.coolPerSec * blkCoolMult;
          const t1OhSec = t1Net > 0 ? HEAT_MAX / t1Net : Number.POSITIVE_INFINITY;
          const isMidInvuln = t1OhSec < blkInvulnSec - 1e-9;
          const isT0Overheat = t0Net > 1e-9;
          if (isMidInvuln || isT0Overheat) {
            if (rawCombinedFr > 2.5 + 1e-9) anyCapClip822 = true;
            if (isMidInvuln) anyMidInvuln822 = true;
            if (isT0Overheat) anyT0Overheat822 = true;
            trapped822.push(`${t.id}(T1oh=${t1OhSec.toFixed(2)}s,T0net=${t0Net >= 0 ? '+' : ''}${t0Net.toFixed(1)}/s)`);
          }
        }
        if (trapped822.length > 0) {
          const overheatModes822: string[] = [];
          if (anyMidInvuln822) overheatModes822.push('mid-invuln');
          if (anyT0Overheat822) overheatModes822.push('Tier-0');
          const capClause822 = anyCapClip822 ? 'hits 2.50x RoF cap while ' : '';
          warnings.push(
            `cross-card emergency-bulkhead+redline-adrenaline: ${blkCard.id} (1 HP, ${blkCoolMult.toFixed(2)}x cool, ${blkInvulnSec.toFixed(2)}s invuln) + ${adrCard.id} ${capClause822}uncapped heat forces ${overheatModes822.join(' & ')} overheat on ${trapped822.length}/${sharedTurrets822.length} turrets [${trapped822.join(', ')}] (src/sim/cardsExpansion.ts:10907,10945-10954,10977-11006)`,
          );
        }
      }
    }

    // [Commit 7H / R82-3] Cross-card #39 cluster_cinderlets_on_crit + #12 long_range_acceleration (farPierceBonus>=1): 1.28x crit cap regresses multi-pierce sniper DPS on high-crit turrets (cardsExpansion.ts:1054,10039-10072)
    for (const cindCard of combinedCards) {
      if (
        cindCard === null ||
        typeof cindCard !== 'object' ||
        cindCard.draftPolicy === null ||
        typeof cindCard.draftPolicy !== 'object' ||
        !Array.isArray(cindCard.ruleHook?.effects)
      ) {
        continue;
      }
      const cindEff = cindCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'cluster_cinderlets_on_crit',
      ) as unknown as Record<string, unknown> | undefined;
      if (!cindEff || !isFiniteNum(cindEff.maxCritMultiplierCap) || cindEff.maxCritMultiplierCap > 1.35 + 1e-9) {
        continue;
      }
      const critCap823 = cindEff.maxCritMultiplierCap;
      const cindExcl = new Set<string>(
        Array.isArray(cindCard.draftPolicy.excludedTurrets) ? cindCard.draftPolicy.excludedTurrets : [],
      );
      for (const lrCard of combinedCards) {
        if (
          lrCard === null ||
          typeof lrCard !== 'object' ||
          lrCard.id === cindCard.id ||
          lrCard.draftPolicy === null ||
          typeof lrCard.draftPolicy !== 'object' ||
          !Array.isArray(lrCard.ruleHook?.effects) ||
          !canCoDraft(cindCard, lrCard)
        ) {
          continue;
        }
        const lrEff = lrCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'long_range_acceleration',
        ) as unknown as Record<string, unknown> | undefined;
        if (!lrEff || !isFiniteNum(lrEff.farPierceBonus) || Math.floor(lrEff.farPierceBonus) < 1) {
          continue;
        }
        const lrExcl = new Set<string>(
          Array.isArray(lrCard.draftPolicy.excludedTurrets) ? lrCard.draftPolicy.excludedTurrets : [],
        );
        const regTurrets823 = bundle.turrets
          .filter(
            (t) =>
              !cindExcl.has(t.id) &&
              !lrExcl.has(t.id) &&
              isFiniteNum(t.stats.critMultiplier) &&
              t.stats.critMultiplier >= critCap823 + 0.35 - 1e-9,
          )
          .map((t) => `${t.id}(crit=${t.stats.critMultiplier.toFixed(2)}x->${critCap823.toFixed(2)}x)`);
        if (regTurrets823.length > 0) {
          warnings.push(
            `cross-card cluster-cinderlets+sniper-horizon: ${cindCard.id} maxCritMultiplierCap=${critCap823.toFixed(2)}x + 0.40s CD / flat damageCap regresses ${lrCard.id} farPierceBonus=+${Math.floor(lrEff.farPierceBonus)} multi-pierce DPS on [${regTurrets823.join(', ')}] (cardsExpansion.ts:1054,10039-10072)`,
          );
        }
      }
    }

    // [Commit 7H / R82-4] Cross-card #01 split_projectile + #29 guardrail_bankshot_ricochet: outer beam half-angle travel to guardrail exceeds range (0/3 center bounces -> unconditional volley regression; cardsExpansion.ts:4877-4888)
    for (const splitCard of combinedCards) {
      if (
        splitCard === null ||
        typeof splitCard !== 'object' ||
        splitCard.draftPolicy === null ||
        typeof splitCard.draftPolicy !== 'object' ||
        !Array.isArray(splitCard.ruleHook?.effects)
      ) {
        continue;
      }
      const splitEff = splitCard.ruleHook.effects.find(
        (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'split_projectile',
      ) as unknown as Record<string, unknown> | undefined;
      if (!splitEff || !isFiniteNum(splitEff.spreadAddDeg) || splitEff.spreadAddDeg <= 0) {
        continue;
      }
      const halfAngleRad = ((splitEff.spreadAddDeg / 2) * Math.PI) / 180;
      const sinHalf = Math.sin(halfAngleRad);
      if (!(sinHalf > 1e-6)) continue;
      const guardrailDistPx = ((ROAD_RIGHT - ROAD_LEFT) / 2) / sinHalf;
      const splitExcl = new Set<string>(
        Array.isArray(splitCard.draftPolicy.excludedTurrets) ? splitCard.draftPolicy.excludedTurrets : [],
      );
      for (const bankCard of combinedCards) {
        if (
          bankCard === null ||
          typeof bankCard !== 'object' ||
          bankCard.id === splitCard.id ||
          bankCard.draftPolicy === null ||
          typeof bankCard.draftPolicy !== 'object' ||
          !Array.isArray(bankCard.ruleHook?.effects) ||
          !canCoDraft(splitCard, bankCard)
        ) {
          continue;
        }
        const bankEff = bankCard.ruleHook.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'guardrail_bankshot_ricochet',
        ) as unknown as Record<string, unknown> | undefined;
        if (!bankEff || !isFiniteNum(bankEff.unbankedDamageMultiplier) || bankEff.unbankedDamageMultiplier >= 1 - 1e-9) {
          continue;
        }
        const bankExcl = new Set<string>(
          Array.isArray(bankCard.draftPolicy.excludedTurrets) ? bankCard.draftPolicy.excludedTurrets : [],
        );
        const unreachable824 = bundle.turrets
          .filter(
            (t) =>
              !splitExcl.has(t.id) &&
              !bankExcl.has(t.id) &&
              isFiniteNum(t.stats.range) &&
              guardrailDistPx > t.stats.range + 1e-6,
          )
          .map((t) => `${t.id}(range=${t.stats.range}px)`);
        if (unreachable824.length > 0) {
          warnings.push(
            `cross-card trifurcate-prism+guardrail-bankshot: ${splitCard.id} half-angle ${(splitEff.spreadAddDeg / 2).toFixed(2)}deg requires ${guardrailDistPx.toFixed(1)}px to reach guardrails (> range) causing 0/3 center-aim bounces & ${(bankEff.unbankedDamageMultiplier * 100).toFixed(0)}% unbanked tax via ${bankCard.id} on [${unreachable824.join(', ')}] (cardsExpansion.ts:4877-4888)`,
          );
        }
      }
    }

    // [Commit 7H / R82-5] Cross-card #43 pain_shackle_link + #42 arc_conductor_web / #56 arc_pylon_beacon_deploy: zero mutual proc & uncompensated 0.92x tax cuts shackle transfer (cardsExpansion.ts:6149-6151)
    for (const shackleCard of combinedCards) {
      if (
        shackleCard === null ||
        typeof shackleCard !== 'object' ||
        shackleCard.draftPolicy === null ||
        typeof shackleCard.draftPolicy !== 'object' ||
        !Array.isArray(shackleCard.ruleHook?.effects) ||
        !shackleCard.ruleHook.effects.some(
          (e) => e !== null && typeof e === 'object' && (e as unknown as Record<string, unknown>).kind === 'pain_shackle_link',
        )
      ) {
        continue;
      }
      const shackleExcl = new Set<string>(
        Array.isArray(shackleCard.draftPolicy.excludedTurrets) ? shackleCard.draftPolicy.excludedTurrets : [],
      );
      const taxingArcPartners: string[] = [];
      for (const other of combinedCards) {
        if (
          other === null ||
          typeof other !== 'object' ||
          other.id === shackleCard.id ||
          other.draftPolicy === null ||
          typeof other.draftPolicy !== 'object' ||
          !Array.isArray(other.ruleHook?.effects) ||
          !canCoDraft(shackleCard, other)
        ) {
          continue;
        }
        const arcTaxEff = other.ruleHook.effects.find((e) => {
          if (e === null || typeof e !== 'object') return false;
          const rec = e as unknown as Record<string, unknown>;
          return (
            (rec.kind === 'arc_conductor_web' && isFiniteNum(rec.directDamageMultiplier) && rec.directDamageMultiplier < 1 - 1e-9) ||
            (rec.kind === 'arc_pylon_beacon_deploy' &&
              isFiniteNum(rec.mainTurretDirectDamageMultiplier) &&
              rec.mainTurretDirectDamageMultiplier < 1 - 1e-9)
          );
        });
        if (!arcTaxEff) continue;
        const otherExcl = new Set<string>(
          Array.isArray(other.draftPolicy.excludedTurrets) ? other.draftPolicy.excludedTurrets : [],
        );
        if (bundle.turrets.some((t) => !shackleExcl.has(t.id) && !otherExcl.has(t.id))) {
          taxingArcPartners.push(other.id);
        }
      }
      if (taxingArcPartners.length > 0) {
        warnings.push(
          `cross-card pain-shackle+arc-tax: ${shackleCard.id} has zero mutual proc with [${taxingArcPartners.join(', ')}] and handlePainShackleMainHit (cardsExpansion.ts:6149-6151) restores only #43 0.98x tax, leaking uncompensated 0.92x tax (-8.0%/-15.4% transfer cut)`,
        );
      }
    }

    // [Commit 6X / R75-4 -> Commit 7H / R82-2..5 & R83-4..5] Generalized cardVisualMeta.synergyPartnerIds anti-synergy trap recommendation guard
    if (
      bundle.cardVisualMeta !== undefined &&
      bundle.cardVisualMeta !== null &&
      typeof bundle.cardVisualMeta === 'object' &&
      !Array.isArray(bundle.cardVisualMeta)
    ) {
      const antiSynergyKindPairs: ReadonlyArray<readonly [string, string, string]> = [
        ['cold_bore_burst', 'furnace_overpressure_chamber', 'cold <=28% vs overheat stack ramp (T3 onboarding trap)'],
        ['weld_drone_bay', 'trench_baffle_thorns', 'barrier build vs pre-barrier 1.45x ranged / post-barrier 0.72x melee'],
        ['thermal_shield_capacitor', 'trench_baffle_thorns', 'barrier build vs pre-barrier 1.45x ranged / post-barrier 0.72x melee'],
        ['slag_plate_converter', 'trench_baffle_thorns', 'barrier build vs pre-barrier 1.45x ranged / post-barrier 0.72x melee'],
        ['kinetic_bulwark_slam', 'trench_baffle_thorns', 'barrier build vs pre-barrier 1.45x ranged / post-barrier 0.72x melee'],
        ['terminal_pierce_execution', 'cluster_cinderlets_on_crit', 'guaranteed terminal crit clamped to 1.28x while halving non-terminal crit'],
        ['hit_triggered_counter_salvo', 'missing_hp_overdrive', 'fixed fireStaggerSec punishes high-RoF missing-HP overdrive volleys'],
        ['hit_triggered_counter_salvo', 'ricochet_on_hit', '0.64x direct tax cuts isolated single-pellet counter-shots with no bounce target'],
        // [Commit 7G / #735 Core Slice AR@629d1a25] R80-3 #10->#35/#36 entries retired (cardsExpansion.ts:4459,7399 pass shrapnelDepth=1)
        ['capacitor_five_hit_strike', 'splitter_frenzy_harvest', 'zero-crit rule erases 88%-96% of 12-stack crit payoff while paying extra-splitter tax'],
        ['capacitor_five_hit_strike', 'throttle_gearshift_surge', '4-shot gearshift window expires before 5th triggering capacitor hit (0% crit conversion)'],
        ['terminal_pierce_execution', 'skewer_rupture_ramp', 'n=3 stat-crush vs n=6 maxStartingPierceLeft=2 collapse'],
        ['terminal_pierce_execution', 'guardrail_bankshot_ricochet', 'direct-shot 0.72x tax regresses 3-target terminal execution by -28% without bank geometry'],
        ['shred_resonance_arc', 'slag_contagion_spread', 'primary target never debuffed (cardsExpansion.ts:10607), causing 0.748x soft-pack & lone-heavy STK trap'],
        ['cold_bore_burst', 'manual_vent_barrier', 'disjoint heat windows (hotThreshold 48% < minPeakHeat 55%: 0 barrier or -73%..-75% shielded collapse; engine.ts:7798-7799,8457-8468,8638-8653)'],
        ['quench_discharge_cone', 'throttle_gearshift_surge', '0.70s 0.55x all-tier recovery covers 87.5% of 0.80s surge window (-25%..-36% burst or 100% flick-strip; cardsExpansion.ts:956-976,3473-3499)'],
        ['throttle_gearshift_surge', 'quench_discharge_cone', '0.70s 0.55x all-tier recovery covers 87.5% of 0.80s surge window (-25%..-36% burst or 100% flick-strip; cardsExpansion.ts:956-976,3473-3499)'],
        ['emergency_bulkhead_last_stand', 'missing_hp_overdrive', '2.50x RoF cap clips 63% of #53 invuln boost while uncapped +79.2% heat x 0.65x cool forces 0.72s-0.98s mid-invuln & Tier-0 overheat across 5/5 turrets (src/sim/cardsExpansion.ts:10907,10945-10954,10977-11006)'],
        ['cluster_cinderlets_on_crit', 'long_range_acceleration', '1.28x crit cap + 0.40s CD / flat damageCap regresses farPierceBonus=+1 multi-pierce DPS on ridgebreaker/ashlance (src/sim/cardsExpansion.ts:1054,10039-10072)'],
        ['split_projectile', 'guardrail_bankshot_ricochet', '11.50deg outer-beam guardrail travel 1103.5px > 980px range causes 0/3 center-aim bounces & 72%-91% unconditional volley regression (src/sim/cardsExpansion.ts:4877-4888)'],
        ['storm_pylon_surge_tide', 'arc_conductor_web', 'handleStormPylonSurgeOnKill (src/sim/cardsExpansion.ts:11365-11520) never triggers #42 anchors while #42 0.92x tax degrades ashlance T10 spitter 1-shot to 2-shot'],
        ['pain_shackle_link', 'arc_conductor_web', 'zero mutual proc and handlePainShackleMainHit (src/sim/cardsExpansion.ts:6149-6151) leaves #42 0.92x tax uncompensated (-8.0% shackle transfer) while #43 +12% active heat regresses sustained DPS'],
        ['pain_shackle_link', 'arc_pylon_beacon_deploy', 'zero mutual proc and handlePainShackleMainHit (src/sim/cardsExpansion.ts:6149-6151) leaves #56 0.92x tax uncompensated (-8.0% shackle transfer) while #43 +12% active heat regresses sustained DPS'],
        // [Commit 7J / #764 Core Slice AW R2] R84-3 (#53 -> #15) retired: bulkheadSavedHit suppresses fireStaggerSec (src/sim/engine.ts:22538-22571,23143-23151).
        ['ember_detonator_charges', 'aegis_shield_discharge', 'zero linkage (0% empower, 0 shield forged), 0.50s hold detonation expires 0.40s #49 empower window, and T0 taxes stack to 0.76x (src/sim/cardsExpansion.ts:4128-4212,4635-4738)'],
        // [Commit 7J / R86-2] Bidirectional #36 <-> #38 anti-synergy trap (-8.9%..-11.6% Boss DPS across ridgebreaker/ashlance/tidereel; src/data/cardsExpansion.ts:2649-2655,2759)
        ['ember_detonator_charges', 'resonance_crater_anchor', '0.80x direct tax + 0.50x auto-overload / 0.50s hold break degrades #38 single-target Boss DPS by -8.9%..-11.6% across all 3 shared turrets (src/data/cardsExpansion.ts:2649-2655,2759)'],
        // [Commit 7J / R86-3] #27 -> #45 #1 synergyPartnerIds trap: forced 9.00s (62.1% off-cycle) opener dry spell inflicts -15.0% clean-target tax with 0 contagion (src/data/cardsExpansion.ts:2553; src/sim/cardsExpansion.ts:12755-12758,12915-12946)
        ['kiln_draft_bellows_tide', 'slag_contagion_spread', 'forced 9.00s (62.1% off-cycle) opener wind-off + post-impact burn inflicts -15.0% clean-target tax with 0 contagion across the opening wave (src/data/cardsExpansion.ts:2553; src/sim/cardsExpansion.ts:12755-12758,12915-12946)'],
        // [Commit 7K / R87-4] #47 -> #45 #1 synergyPartnerIds trap: 0 on-hit status & fleeting 0.43s pulse slow regresses 2-tgt weave (0.98x-0.99x) & collapses solo Boss to 0.69x (src/data/cardsExpansion.ts:2565-2569; src/sim/cardsExpansion.ts:11049-11050; src/sim/engine.ts:9968-9970)
        ['twin_beam_filament', 'slag_contagion_spread', '0 on-hit status (only 0.43s proximity pulse slow) regresses 2-target weave (0.98x-0.99x) and collapses solo Boss DPS to 0.69x across all 5 shared turrets (src/data/cardsExpansion.ts:2565-2569; src/sim/cardsExpansion.ts:11049-11050; src/sim/engine.ts:9968-9970)'],
        // [Commit 7K / R88-3] #08 -> #31 sole synergyPartnerIds trap: 0.84x pierced unshielded tax sabotages #08 +1 pierce & triggers 24.38/shot mawbore Redline singularity (src/data/cardsExpansion.ts:2342-2350; src/sim/engine.ts:4637-4643,9931-9932)
        ['charge_release_cadence', 'casing_bypass_core', '0.84x pierced unshielded tax sabotages #08 +1 pierce line (-6.0%..-20.4% DPS) and stacks 24.38/shot mawbore Redline singularity (src/data/cardsExpansion.ts:2342-2350; src/sim/engine.ts:4637-4643,9931-9932)'],
        // [Commit 7K / R89-4] #44 -> #42 synergyPartnerIds trap: zero mutual proc & double direct-damage tax (0.920x 2-heavy, 0.8096x soft-target; src/data/cardsExpansion.ts:2506-2510; src/sim/cardsExpansion.ts:11285-11315; src/sim/engine.ts:9977)
        ['shred_resonance_arc', 'arc_conductor_web', 'zero mutual proc and uncompensated 0.92x/0.88x double tax regress 2-heavy DPS to 0.920x (4/6 turrets) and soft targets to 0.8096x (src/data/cardsExpansion.ts:2506-2510; src/sim/cardsExpansion.ts:11285-11315; src/sim/engine.ts:9977)'],
        // [Commit 7L / R90-4] #55 -> #28 (#1 synergyPartnerIds) & #32 -> #31 anti-synergy traps
        ['shoulder_autocannon_pair', 'skewer_rupture_ramp', 'zero mutual proc (pierceLeft=0) and 0.94x RoF / 1.08x heat regress 3-6 target pierce-line efficiency by -2.9%..-5.6% across all 3 shared turrets (src/data/cardsExpansion.ts:2686-2689; src/sim/cardsExpansion.ts:8020)'],
        ['choke_bore_sabot', 'casing_bypass_core', '0.84x pierced unshielded tax inverts #32 2nd-hit ramp to 0.966x (-16.4%..-20.8% pierce-line DPS) and stacks 21.98/26.38 mawbore Redline singularity (src/data/cardsExpansion.ts:2499; src/sim/engine.ts:4691-4737)'],
        // [Commit 7M / R91-3, R91-4, R92-3, R92-4] Bidirectional & single anti-synergy synergyPartnerIds traps
        ['long_range_acceleration', 'shoulder_autocannon_pair', '#55 400u range cap yields 0 DPS in #12 >650u far zone while taxing -6% RoF & -7.41% heat efficiency across all 3 shared turrets (src/data/cardsExpansion.ts:2385,2688; src/sim/cardsExpansion.ts:7952-8025)'],
        ['shoulder_autocannon_pair', 'long_range_acceleration', '#55 400u range cap yields 0 DPS in #12 >650u far zone while taxing -6% RoF & -7.41% heat efficiency across all 3 shared turrets (src/data/cardsExpansion.ts:2385,2688; src/sim/cardsExpansion.ts:7952-8025)'],
        ['skewer_rupture_ramp', 'casing_bypass_core', '#31 forces 0.84x unshielded tax on piercedCount>=1 (+1.06x heat), cutting pierced damage/heat to 0.803x-0.817x (-18.3%..-19.7%; src/data/cardsExpansion.ts:2615,2717; src/sim/engine.ts:4691-4737)'],
        ['casing_bypass_core', 'skewer_rupture_ramp', '#31 forces 0.84x unshielded tax on piercedCount>=1 (+1.06x heat), cutting pierced damage/heat to 0.803x-0.817x (-18.3%..-19.7%; src/data/cardsExpansion.ts:2615,2717; src/sim/engine.ts:4691-4737)'],
        ['thermal_sink_tower_deploy', 'throttle_gearshift_surge', '#58+#21 breaches >38s pooled Tier-1 sustain (4/6 cycle-avg, 2/6 Inf; 6/6 under 0-stale 4-shot gear-cycling) while #21 1.30x stale shot skips #58 17.0-unit Redline band on 4/6 turrets (src/data/cardsExpansion.ts:2540; src/sim/cardsExpansion.ts:2782-2785,4144-4166)'],
        ['storm_pylon_surge_tide', 'kill_heat_vent', 'shared #799 BB 9.2/s kill-vent budget lets #02 deduct 5.8 first, wiping -43.3%..-100% of #48 6.0 vent while taxing -29% passive cooling (src/data/cardsExpansion.ts:2524-2528; src/sim/cardsExpansion.ts:11929-11990)'],
        ['corpse_shrapnel_burst', 'overkill_concussion_blast', '0.75x x 0.90x = 0.675x healthy direct tax cuts #35 overkill cone by -41.7%..-100% while #35 kills halve #10 shrapnel chain depth (src/data/cardsExpansion.ts:2358-2366; src/sim/engine.ts:4310)'],
        ['corpse_shrapnel_burst', 'ember_detonator_charges', '0.75x x 0.80x = 0.600x healthy tax & releaseAsherEmberCharges erases 100% of #36 charges on shrapnel kills while #36 halves #10 chain depth (src/data/cardsExpansion.ts:2358-2366; src/sim/engine.ts:4310)'],
        // [Commit 7M / R93-3] Post-#819 Core Slice BH R2 #22 <-> #02 & #26 -> #02 anti-synergy traps (#02 kill-vent 100% blocked inside Redline while 0.71x passive cool tax stays active: -57%..-87% dwell / -11.8%..-13.1% Cryo RoF)
        ['kill_heat_vent', 'redline_governor_valve', 'post-#819 BH R2 blocks #02 kill-vent inside #22 Redline while keeping 0.71x passive cool tax, collapsing Redline dwell by -57.0%..-87.4% (tidereel 9.53s->1.20s; src/data/cardsExpansion.ts:2297-2301; src/sim/engine.ts:2749,9060)'],
        ['redline_governor_valve', 'kill_heat_vent', 'post-#819 BH R2 blocks #02 kill-vent inside #22 Redline while keeping 0.71x passive cool tax, collapsing Redline dwell by -57.0%..-87.4% (tidereel 9.53s->1.20s; src/data/cardsExpansion.ts:2598-2602; src/sim/engine.ts:2749,9060)'],
        ['cryo_inversion_redline', 'kill_heat_vent', 'post-#819 BH R2 blocks #02 kill-vent inside #26 [0%,40.8%] band while keeping 0.71x passive cool tax, dropping sustained Cryo Redline RoF by -11.8%..-13.1% across 5/5 turrets (src/data/cardsExpansion.ts:2463-2467; src/sim/engine.ts:2749,9060)'],
      ];
      // [Commit 7I / R85-5] Conditional anti-synergy pairs that activate specifically when #14 postHoldEmpower is enabled
      const hasActivePostHoldEmpower = (c: DraftableCardDef): boolean =>
        Array.isArray(c.ruleHook?.effects) &&
        c.ruleHook.effects.some((e) => {
          if (e === null || typeof e !== 'object') return false;
          const rec = e as unknown as Record<string, unknown>;
          return (
            rec.kind === 'hold_fire_field_repair' &&
            isFiniteNum(rec.postHoldEmpowerSec) &&
            rec.postHoldEmpowerSec > 0 &&
            ((isFiniteNum(rec.postHoldDamageMultiplier) && rec.postHoldDamageMultiplier > 1 + 1e-9) ||
              (isFiniteNum(rec.postHoldArmorShredBonus) && rec.postHoldArmorShredBonus > 1e-9))
          );
        });
      const conditionalEmpower14Pairs: ReadonlyArray<readonly [string, string, string]> = [
        ['cold_bore_burst', 'hold_fire_field_repair', 'R83-3 joint cap (src/sim/engine.ts:8123-8250) clips 61.6%-100% of active #14 postHoldEmpower (+7.2% shielded gain despite 1.12s-2.05s hold)'],
        ['hold_fire_field_repair', 'manual_vent_barrier', 'barrier absorbs hits at full HP (src/sim/engine.ts:9175-9250), locking active #14 postHoldEmpower (>=1.5 HP heal gate) at 0% uptime'],
        ['hold_fire_field_repair', 'aegis_shield_discharge', 'forged barrier absorbs hits at full HP (src/sim/engine.ts:9175-9250), locking active #14 postHoldEmpower (>=1.5 HP heal gate) at 0% uptime'],
        ['slag_plate_converter', 'hold_fire_field_repair', 'post-#819 BH R2 #51 barrier conversion leaves actualHpHealed=0, locking active #14 postHoldEmpower permanently at 0% uptime while taxing -30% tide barrier (src/data/cardsExpansion.ts:2573; src/sim/engine.ts:9204-9222)'],
        // [Commit 7M / R92-2] #14 <-> #36 bidirectional timing trap (0.500s #36 detonation vs 0.833s-2.050s reload-gated #14 empower; 0% empower on #36 blasts & 0.976x taxed direct shots)
        ['hold_fire_field_repair', 'ember_detonator_charges', '#36 detonates at 0.500s with 0% #14 empower while reload-gated #14 needs 0.833s-2.050s (1.67x-4.10x longer) and 1.22x*0.80x=0.976x stays below baseline (src/data/cardsExpansion.ts:2395-2405,2643-2656; src/sim/engine.ts:9175-9250)'],
        ['ember_detonator_charges', 'hold_fire_field_repair', '#36 detonates at 0.500s with 0% #14 empower while reload-gated #14 needs 0.833s-2.050s (1.67x-4.10x longer) and 1.22x*0.80x=0.976x stays below baseline (src/data/cardsExpansion.ts:2395-2405,2643-2656; src/sim/engine.ts:9175-9250)'],
      ];
      const cardByIdCombined = new Map<string, DraftableCardDef>();
      for (const c of combinedCards) {
        if (c !== null && typeof c === 'object' && typeof c.id === 'string') {
          cardByIdCombined.set(c.id, c);
        }
      }
      const getCardKinds = (c: DraftableCardDef): Set<string> => {
        const s = new Set<string>();
        if (Array.isArray(c.ruleHook?.effects)) {
          for (const e of c.ruleHook.effects) {
            if (e !== null && typeof e === 'object' && typeof (e as Record<string, unknown>).kind === 'string') {
              s.add((e as Record<string, unknown>).kind as string);
            }
          }
        }
        return s;
      };
      const coreCardIdsForSynergy = new Set<string>();
      for (const c of bundle.cards) {
        if (c !== null && typeof c === 'object' && typeof c.id === 'string') {
          coreCardIdsForSynergy.add(c.id);
        }
      }
      for (const srcCard of combinedCards) {
        if (srcCard === null || typeof srcCard !== 'object' || typeof srcCard.id !== 'string') continue;
        if (!Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, srcCard.id)) continue;
        const meta = bundle.cardVisualMeta[srcCard.id];
        if (meta === undefined || meta === null || typeof meta !== 'object' || Array.isArray(meta)) continue;
        if (!Array.isArray(meta.synergyPartnerIds)) continue;
        const srcKinds = getCardKinds(srcCard);
        for (const partnerId of meta.synergyPartnerIds) {
          if (typeof partnerId !== 'string') continue;
          const partnerCard = cardByIdCombined.get(partnerId);
          if (partnerCard === undefined) continue;
          const partnerKinds = getCardKinds(partnerCard);
          let flaggedTrap = false;
          for (const [kA, kB, reason] of antiSynergyKindPairs) {
            if ((srcKinds.has(kA) && partnerKinds.has(kB)) || (srcKinds.has(kB) && partnerKinds.has(kA))) {
              const srcPrefix = coreCardIdsForSynergy.has(srcCard.id) ? 'card' : 'expansionCard';
              warnings.push(
                `${srcPrefix}[${srcCard.id}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${partnerId} (${reason})`,
              );
              flaggedTrap = true;
              break;
            }
          }
          if (!flaggedTrap && (hasActivePostHoldEmpower(srcCard) || hasActivePostHoldEmpower(partnerCard))) {
            for (const [kA, kB, reason] of conditionalEmpower14Pairs) {
              if ((srcKinds.has(kA) && partnerKinds.has(kB)) || (srcKinds.has(kB) && partnerKinds.has(kA))) {
                const srcPrefix = coreCardIdsForSynergy.has(srcCard.id) ? 'card' : 'expansionCard';
                warnings.push(
                  `${srcPrefix}[${srcCard.id}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${partnerId} (${reason})`,
                );
                break;
              }
            }
          }
        }
      }
    }
  }
  // [R35-SYS-1] Cross-card #21 throttle_gearshift_surge + #22 redline_governor_valve Tier-1 Redline hover guard
  {
    const gearCards: AnyExpansionUpgradeCardDef[] = [];
    const govCards: AnyExpansionUpgradeCardDef[] = [];
    for (const ec of expansionCardMap.values()) {
      if (ec.ruleHook.effects.some((e) => e !== null && typeof e === 'object' && e.kind === 'throttle_gearshift_surge')) {
        gearCards.push(ec);
      }
      if (ec.ruleHook.effects.some((e) => e !== null && typeof e === 'object' && e.kind === 'redline_governor_valve')) {
        govCards.push(ec);
      }
    }
    for (const gearCard of gearCards) {
      const gearEff = gearCard.ruleHook.effects.find((e) => e.kind === 'throttle_gearshift_surge');
      if (gearEff === undefined || gearEff.kind !== 'throttle_gearshift_surge') continue;
      if (
        !isFiniteNum(gearEff.triggerCooldownSec) ||
        gearEff.triggerCooldownSec <= 0 ||
        !isFiniteNum(gearEff.windowSec) ||
        !isFiniteNum(gearEff.staleTierThresholdSec) ||
        !isFiniteNum(gearEff.maxShots) ||
        !isFiniteNum(gearEff.surgeHeatMultiplier) ||
        !isFiniteNum(gearEff.staleTierHeatMultiplier)
      ) {
        continue;
      }
      const gearExcl = new Set<string>(gearCard.draftPolicy.excludedTurrets ?? []);
      const staleSpan = Math.max(0, gearEff.triggerCooldownSec - gearEff.staleTierThresholdSec);
      for (const govCard of govCards) {
        if (!canCoDraft(gearCard, govCard)) continue;
        const govEff = govCard.ruleHook.effects.find((e) => e.kind === 'redline_governor_valve');
        if (
          govEff === undefined ||
          govEff.kind !== 'redline_governor_valve' ||
          !isFiniteNum(govEff.redlineHeatMultiplier) ||
          !isFiniteNum(govEff.forcedOverheatRatio)
        ) {
          continue;
        }
        const bandHeatPooled =
          (HEAT_MAX + maxCoolHeatCapBonus) * Math.max(0.01, govEff.forcedOverheatRatio - REDLINE_MIN_RATIO);
        const surgeRedlineHeatMult = Math.max(
          0.65,
          gearEff.surgeHeatMultiplier * govEff.redlineHeatMultiplier,
        );
        const govExcl = new Set<string>(govCard.draftPolicy.excludedTurrets ?? []);
        const hoverTurrets: string[] = [];
        for (const t of bundle.turrets) {
          if (
            gearExcl.has(t.id) ||
            govExcl.has(t.id) ||
            !isFiniteNum(t.stats.fireRate) ||
            t.stats.fireRate <= 0 ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec)
          ) {
            continue;
          }
          const shotsPerCycle = Math.max(1, gearEff.triggerCooldownSec * t.stats.fireRate);
          const surgeShots = Math.min(
            shotsPerCycle,
            gearEff.maxShots,
            Math.floor(gearEff.windowSec * t.stats.fireRate) + 1,
          );
          const staleShots = Math.min(
            Math.max(0, shotsPerCycle - surgeShots),
            staleSpan * t.stats.fireRate,
          );
          const normalShots = Math.max(0, shotsPerCycle - surgeShots - staleShots);
          const redlineCycleHeat =
            (surgeShots * surgeRedlineHeatMult +
              normalShots * govEff.redlineHeatMultiplier +
              staleShots * govEff.redlineHeatMultiplier * gearEff.staleTierHeatMultiplier) /
            shotsPerCycle;
          const grossRed = t.stats.fireRate * t.stats.heatPerShot * redlineCycleHeat * minGrossHeatFactor;
          const netRed0 = grossRed - t.stats.coolPerSec;
          const hoverSec = netRed0 <= 1e-6 ? Number.POSITIVE_INFINITY : bandHeatPooled / netRed0;
          if (hoverSec > 38 + 1e-9) {
            hoverTurrets.push(`${t.id}(${Number.isFinite(hoverSec) ? `${hoverSec.toFixed(1)}s` : 'Inf'})`);
          }
        }
        if (hoverTurrets.length > 0) {
          warnings.push(
            `cross-card redline hover: ${gearCard.id} + ${govCard.id} sustains Tier-1 Redline > 38s (pooled heat-cap, #22-neutralized cool rate) on [${hoverTurrets.join(', ')}]`,
          );
        }
      }
    }
    // [Commit 5U / R37-SYS-1A] Cross-card #22 redline_governor_valve + #23 quench_discharge_cone 60Hz Tier-1 Redline hover guard
    const quenchCards: AnyExpansionUpgradeCardDef[] = [];
    for (const ec of expansionCardMap.values()) {
      if (ec.ruleHook.effects.some((e) => e !== null && typeof e === 'object' && e.kind === 'quench_discharge_cone')) {
        quenchCards.push(ec);
      }
    }
    for (const govCard of govCards) {
      const govEff = govCard.ruleHook.effects.find((e) => e.kind === 'redline_governor_valve');
      if (
        govEff === undefined ||
        govEff.kind !== 'redline_governor_valve' ||
        !isFiniteNum(govEff.redlineHeatMultiplier) ||
        !isFiniteNum(govEff.forcedOverheatRatio)
      ) {
        continue;
      }
      const govExcl = new Set<string>(govCard.draftPolicy.excludedTurrets ?? []);
      for (const qCard of quenchCards) {
        if (qCard.id === govCard.id || !canCoDraft(govCard, qCard)) continue;
        const qEff = qCard.ruleHook.effects.find((e) => e.kind === 'quench_discharge_cone');
        if (
          qEff === undefined ||
          qEff.kind !== 'quench_discharge_cone' ||
          !isFiniteNum(qEff.minHeatRatio) ||
          !isFiniteNum(qEff.cooldownSec) ||
          qEff.cooldownSec <= 0 ||
          !isFiniteNum(qEff.maxVentHeat) ||
          !isFiniteNum(qEff.minVentHeat) ||
          !isFiniteNum(qEff.recoveryDurationSec) ||
          !isFiniteNum(qEff.coolTierFireRateMultiplier) ||
          qEff.coolTierFireRateMultiplier <= 0
        ) {
          continue;
        }
        const qExcl = new Set<string>(qCard.draftPolicy.excludedTurrets ?? []);
        const hoverTurrets: string[] = [];
        const dt = 1 / 60;
        // [Commit 5X / R41-T4] #22 neutralizes tuningCoolRateBonus inside Redline, NOT pooled maxCoolHeatCapBonus (+10 from 5x cooling-fins)
        const effCap2223 = HEAT_MAX + maxCoolHeatCapBonus;
        const forcedOh = effCap2223 * govEff.forcedOverheatRatio;
        const redlineLo = effCap2223 * REDLINE_MIN_RATIO;
        const triggerHeat = effCap2223 * qEff.minHeatRatio;
        for (const t of bundle.turrets) {
          if (
            govExcl.has(t.id) ||
            qExcl.has(t.id) ||
            !isFiniteNum(t.stats.fireRate) ||
            t.stats.fireRate <= 0 ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec)
          ) {
            continue;
          }
          let heat = redlineLo;
          let fireCd = 0;
          let ventCd = 0;
          let recTimer = 0;
          let ohTick = -1;
          for (let tick = 0; tick < 120 * 60; tick += 1) {
            if (ventCd > 0) ventCd = Math.max(0, ventCd - dt);
            if (recTimer > 0) recTimer = Math.max(0, recTimer - dt);
            if (fireCd > 0) fireCd -= dt;
            const applyQuenchVent = (): void => {
              // Live src/sim/cardsExpansion.ts quench excess-heat anchor is an independent 45% heat-gauge baseline (0.45), distinct from the Redline damage bonus.
              const ventedHeat = Math.min(
                heat,
                Math.min(qEff.maxVentHeat, Math.max(qEff.minVentHeat, Math.max(0, heat - effCap2223 * 0.45) * 0.72)),
              );
              heat = Math.max(0, heat - ventedHeat);
              ventCd = qEff.cooldownSec;
              recTimer = qEff.recoveryDurationSec;
            };
            // [Commit 5U R2 P1-2 / Commit 5V R39-SYS-3] Mirror live trigger threshold (HEAT_MAX * minHeatRatio) & quench formula;
            // fire vent before next shot would breach forcedOh, refresh shot period AFTER recTimer updates, and also check post-shot peak heat before cooling.
            const nextShotHeat =
              heat + t.stats.heatPerShot * (heat >= redlineLo ? govEff.redlineHeatMultiplier : 1) * minGrossHeatFactor;
            if (
              ventCd <= 1e-9 &&
              fireCd <= 1e-9 &&
              heat >= triggerHeat - 1e-9 &&
              nextShotHeat >= forcedOh - 1e-9
            ) {
              applyQuenchVent();
            }
            let safety = 0;
            while (fireCd <= 1e-9 && safety < 8) {
              const curFrMult = recTimer > 0 ? qEff.coolTierFireRateMultiplier : 1;
              const curPeriod = 1 / (t.stats.fireRate * curFrMult);
              const hMult = heat >= redlineLo ? govEff.redlineHeatMultiplier : 1;
              heat += t.stats.heatPerShot * hMult * minGrossHeatFactor;
              fireCd += curPeriod;
              safety += 1;
              if (heat >= forcedOh - 1e-9) {
                ohTick = tick;
                break;
              }
              const nextAfterShot =
                heat + t.stats.heatPerShot * (heat >= redlineLo ? govEff.redlineHeatMultiplier : 1) * minGrossHeatFactor;
              if (ventCd <= 1e-9 && heat >= triggerHeat - 1e-9 && nextAfterShot >= forcedOh - 1e-9) {
                applyQuenchVent();
              }
            }
            if (ohTick >= 0) break;
            heat = Math.max(0, heat - t.stats.coolPerSec * dt);
          }
          const hoverSec = ohTick < 0 ? Number.POSITIVE_INFINITY : ohTick / 60;
          if (hoverSec > 38 + 1e-9) {
            hoverTurrets.push(`${t.id}(${Number.isFinite(hoverSec) ? `${hoverSec.toFixed(1)}s` : 'Inf'})`);
          }
        }
        if (hoverTurrets.length > 0) {
          warnings.push(
            `cross-card redline hover: ${govCard.id} + ${qCard.id} sustains Tier-1 Redline > 38s (60Hz, pooled heat-cap) on [${hoverTurrets.join(', ')}]`,
          );
        }
      }
      // [Commit 7M / R93-3] Retired pre-BH R40-SYS-2 (#22+#02 over-sustain): #819 Core Slice BH R2 (engine.ts:2749) blocks #02 kill-vent inside #22 Redline while keeping 0.71x cool tax (guarded as R93-3 #22<->#02 anti-synergy trap above).
    }
    // [Commit 5X / R41-T3] Cross-card #21 throttle_gearshift_surge + #02 kill_heat_vent Tier-1 sustain guard
    for (const gearCard of gearCards) {
      const gearEff = gearCard.ruleHook.effects.find((e) => e.kind === 'throttle_gearshift_surge');
      if (
        gearEff === undefined ||
        gearEff.kind !== 'throttle_gearshift_surge' ||
        !isFiniteNum(gearEff.triggerCooldownSec) ||
        gearEff.triggerCooldownSec <= 0 ||
        !isFiniteNum(gearEff.windowSec) ||
        !isFiniteNum(gearEff.staleTierThresholdSec) ||
        !isFiniteNum(gearEff.maxShots) ||
        !isFiniteNum(gearEff.surgeHeatMultiplier) ||
        !isFiniteNum(gearEff.staleTierHeatMultiplier)
      ) {
        continue;
      }
      const gearExcl = new Set<string>(gearCard.draftPolicy.excludedTurrets ?? []);
      const staleSpan = Math.max(0, gearEff.triggerCooldownSec - gearEff.staleTierThresholdSec);
      const fmtSec = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(1)}s` : 'Inf');
      for (const kvCard of allCardsWithEffects) {
        if (kvCard.id === gearCard.id || !canCoDraft(gearCard, kvCard)) continue;
        const kvEff = kvCard.effects.find(
          (e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>).kind === 'kill_heat_vent',
        ) as Record<string, unknown> | undefined;
        if (kvEff === undefined) continue;
        const passiveCoolMult = Number(kvEff.passiveCoolMultiplier);
        const maxRefundPerSec = Number(kvEff.maxHeatRefundPerSec);
        if (!isFiniteNum(passiveCoolMult) || passiveCoolMult < 0 || !isFiniteNum(maxRefundPerSec) || maxRefundPerSec <= 0) {
          continue;
        }
        const kvExcl = new Set<string>(kvCard.draftPolicy.excludedTurrets ?? []);
        const warnTurrets: string[] = [];
        const errTurrets: string[] = [];
        for (const t of bundle.turrets) {
          if (
            gearExcl.has(t.id) ||
            kvExcl.has(t.id) ||
            !isFiniteNum(t.stats.fireRate) ||
            t.stats.fireRate <= 0 ||
            !isFiniteNum(t.stats.heatPerShot) ||
            !isFiniteNum(t.stats.coolPerSec)
          ) {
            continue;
          }
          const shotsPerCycle = Math.max(1, gearEff.triggerCooldownSec * t.stats.fireRate);
          const surgeShots = Math.min(
            shotsPerCycle,
            gearEff.maxShots,
            Math.floor(gearEff.windowSec * t.stats.fireRate) + 1,
          );
          const staleShots = Math.min(Math.max(0, shotsPerCycle - surgeShots), staleSpan * t.stats.fireRate);
          const normalShots = Math.max(0, shotsPerCycle - surgeShots - staleShots);
          const discHeat =
            (surgeShots * gearEff.surgeHeatMultiplier +
              normalShots +
              staleShots * gearEff.staleTierHeatMultiplier) /
            shotsPerCycle;
          const gross0 = t.stats.fireRate * t.stats.heatPerShot * discHeat;
          const cool0 = t.stats.coolPerSec * passiveCoolMult + maxRefundPerSec;
          const net0 = gross0 - cool0;
          const sec0 = net0 <= 1e-6 ? Number.POSITIVE_INFINITY : HEAT_MAX / net0;
          const grossMax = gross0 * minGrossHeatFactor;
          const coolMax = t.stats.coolPerSec * (1 + maxCoolTuningBonus) * passiveCoolMult + maxRefundPerSec;
          const netMax = grossMax - coolMax;
          const secMax = netMax <= 1e-6 ? Number.POSITIVE_INFINITY : (HEAT_MAX + maxCoolHeatCapBonus) / netMax;
          if (cool0 - gross0 > 6.0 + 1e-9) {
            errTurrets.push(`${t.id}(surplus=${(cool0 - gross0).toFixed(2)}/s)`);
          } else if (sec0 > 38 + 1e-9 || secMax > 38 + 1e-9) {
            warnTurrets.push(`${t.id}(0-tun=${fmtSec(sec0)},pooled=${fmtSec(secMax)})`);
          }
        }
        if (errTurrets.length > 0) {
          errors.push(
            `cross-card gearshift+kill-vent: ${gearCard.id} + ${kvCard.id} 0-tuning cooling surplus exceeds 6/s safety cap on [${errTurrets.join(', ')}]`,
          );
        }
        if (warnTurrets.length > 0) {
          warnings.push(
            `cross-card gearshift+kill-vent: ${gearCard.id} + ${kvCard.id} stretches Tier-1 sustain > 38s on [${warnTurrets.join(', ')}]`,
          );
        }
      }
    }
  }
  // [Commit 5W / R40-SYS-1B] Cross-card & pooled fire_cadence 60Hz overheat-cycle guard for #04 overheat_blast
  {
    const obFeedBundles: FurnaceFeedBundle[] = [];
    const obGrossFeed = buildFurnaceFeedBundle(furnaceFeedCandidates, tuningTideCount);
    if (obGrossFeed.stacks > 0) obFeedBundles.push(obGrossFeed);
    const obRateFeed = buildFurnaceFeedBundle(furnaceRateCandidates, tuningTideCount);
    if (
      obRateFeed.stacks > 0 &&
      (obGrossFeed.stacks === 0 ||
        Math.abs(obRateFeed.frMult - obGrossFeed.frMult) > 1e-9 ||
        Math.abs(obRateFeed.heatMult - obGrossFeed.heatMult) > 1e-9)
    ) {
      obFeedBundles.push(obRateFeed);
    }
    const dt = 1 / 60;
    for (const obCard of bundle.cards) {
      if (obCard === undefined) continue;
      const obEff = obCard.ruleHook.effects.find((e) => e.kind === 'overheat_blast');
      if (
        obEff === undefined ||
        obEff.kind !== 'overheat_blast' ||
        !isFiniteNum(obEff.damage) ||
        obEff.damage <= 0 ||
        !isFiniteNum(obEff.extraLockSec) ||
        !isFiniteNum(obEff.heatPerShotMultiplier) ||
        obEff.heatPerShotMultiplier <= 0
      ) {
        continue;
      }
      const obExcl = new Set<string>(obCard.draftPolicy.excludedTurrets ?? []);
      interface ObPartnerCase {
        readonly label: string;
        readonly excl: ReadonlySet<string>;
        readonly frMult: number;
        readonly heatMult: number;
        readonly coolMult: number;
        readonly lockCutMult: number;
        readonly dmgMult?: number;
        readonly errCeiling: number;
      }
      const cases: ObPartnerCase[] = [];
      for (const fb of obFeedBundles) {
        cases.push({
          label: `${fb.stacks}x${fb.label}`,
          excl: new Set<string>(),
          frMult: fb.frMult,
          heatMult: fb.heatMult,
          coolMult: 1,
          lockCutMult: 1,
          errCeiling: 85,
        });
      }
      for (const partner of allCardsWithEffects) {
        if (partner.id === obCard.id || !canCoDraft(obCard, partner)) continue;
        let frMult = 1;
        let heatMult = 1;
        let coolMult = 1;
        let dmgMult = 1;
        let condFrMult = 1;
        let condHeatMult = 1;
        let condCoolMult = 1;
        let condLockCutMult = 1;
        const condTags: string[] = [];
        for (const pe of partner.effects) {
          if (pe === null || typeof pe !== 'object') continue;
          const rec = pe as Record<string, unknown>;
          const k = String(rec.kind ?? '');
          if (
            k === 'vacuum_slipstream_lane' ||
            k === 'scorch_fuel_air_blast' ||
            k === 'casing_bypass_core'
          ) {
            const hm = Number(rec.heatPerShotMultiplier);
            if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
          } else if (k === 'pain_shackle_link') {
            const hm = Number(rec.activeHeatMultiplier);
            if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
          } else if (k === 'shoulder_autocannon_pair') {
            const hm = Number(rec.mainTurretHeatMultiplier);
            const fm = Number(rec.mainTurretFireRateMultiplier);
            if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
            if (isFiniteNum(fm) && fm > 0) frMult *= fm;
          } else if (k === 'choke_bore_sabot' || k === 'charge_release_cadence') {
            const hm = Number(rec.heatPerShotMultiplier);
            const fm = Number(rec.fireRateMultiplier);
            if (isFiniteNum(hm) && hm > 1 + 1e-9) heatMult *= hm;
            if (isFiniteNum(fm) && fm > 0) frMult *= fm;
          } else if (k === 'tide_rush_wager') {
            const dmgBonus = Number(rec.cleanClearNextTideDamageBonus);
            if (isFiniteNum(dmgBonus) && dmgBonus > 0) dmgMult *= 1 + dmgBonus;
          } else if (k === 'missing_hp_overdrive') {
            const frStep = Number(rec.fireRatePer10PctMissing);
            const hStep = Number(rec.heatPerShotPer10PctMissing);
            const beforeFr = condFrMult;
            const beforeH = condHeatMult;
            if (isFiniteNum(frStep) && frStep > 0) condFrMult *= 1 + 5 * frStep;
            if (isFiniteNum(hStep) && hStep > 0) condHeatMult *= 1 + 5 * hStep;
            if (condFrMult > beforeFr + 1e-9 || condHeatMult > beforeH + 1e-9) {
              if (!condTags.includes('50%HP')) condTags.push('50%HP');
            }
          }
          if (k === 'kill_heat_vent' || k === 'cold_bore_burst') {
            const cm = Number(rec.passiveCoolMultiplier);
            if (isFiniteNum(cm) && cm > 0 && cm < 1 - 1e-9) {
              coolMult *= cm;
              condCoolMult *= cm;
            }
            if (k === 'kill_heat_vent') {
              const lockCutSec = Number(rec.overheatLockCutSec);
              const lockCut = Number(rec.maxLockCutRatio);
              if (isFiniteNum(lockCutSec) && lockCutSec > 0 && isFiniteNum(lockCut) && lockCut > 0 && lockCut < 1) {
                condLockCutMult *= 1 - lockCut;
                if (!condTags.includes('lockCut')) condTags.push('lockCut');
              }
            }
          }
          if (k === 'emergency_bulkhead_last_stand') {
            const cm = Number(rec.postTriggerCoolMultiplier);
            if (isFiniteNum(cm) && cm > 0 && cm < 1 - 1e-9) {
              coolMult *= cm;
              condCoolMult *= cm;
            }
          }
        }
        const partnerExcl = new Set<string>(partner.draftPolicy.excludedTurrets ?? []);
        if (heatMult > 1 + 1e-9 || coolMult < 1 - 1e-9 || dmgMult > 1 + 1e-9) {
          cases.push({
            label: partner.id,
            excl: partnerExcl,
            frMult,
            heatMult,
            coolMult,
            lockCutMult: 1,
            dmgMult,
            errCeiling: 95,
          });
          if (dmgMult > 1 + 1e-9) {
            for (const fb of obFeedBundles) {
              cases.push({
                label: `${partner.id}+${fb.stacks}x${fb.label}`,
                excl: partnerExcl,
                frMult: frMult * fb.frMult,
                heatMult: heatMult * fb.heatMult,
                coolMult,
                lockCutMult: 1,
                dmgMult,
                errCeiling: 95,
              });
            }
          }
        }
        if (condTags.length > 0) {
          cases.push({
            label: `${partner.id}@${condTags.join('+')}`,
            excl: partnerExcl,
            frMult: frMult * condFrMult,
            heatMult: heatMult * condHeatMult,
            coolMult: condCoolMult,
            lockCutMult: condLockCutMult,
            dmgMult,
            errCeiling: 135,
          });
        }
      }
      const warnParts: string[] = [];
      const errParts: string[] = [];
      for (const t of bundle.turrets) {
        if (
          obExcl.has(t.id) ||
          !isFiniteNum(t.stats.fireRate) ||
          t.stats.fireRate <= 0 ||
          !isFiniteNum(t.stats.heatPerShot) ||
          t.stats.heatPerShot <= 0 ||
          !isFiniteNum(t.stats.coolPerSec) ||
          !isFiniteNum(t.stats.overheatLockSec)
        ) {
          continue;
        }
        const tWarns: string[] = [];
        const tErrs: string[] = [];
        for (const pc of cases) {
          if (pc.excl.has(t.id)) continue;
          const sh = t.stats.heatPerShot * obEff.heatPerShotMultiplier * THROTTLE_TIERS[3].heatPerShotMult * pc.heatMult;
          const iv = 1 / (t.stats.fireRate * THROTTLE_TIERS[3].fireRateMult * pc.frMult);
          const coolPerTick = t.stats.coolPerSec * pc.coolMult * dt;
          let h = HEAT_MAX * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
          let cd = 0;
          let ticks = 0;
          while (h < HEAT_MAX - 1e-9 && ticks < 60 * 60) {
            if (cd > 0) cd -= dt;
            let s = 0;
            while (cd <= 1e-9 && h < HEAT_MAX - 1e-9 && s < 8) {
              h += sh;
              cd += iv;
              s += 1;
            }
            if (h < HEAT_MAX - 1e-9 && coolPerTick > 0) {
              h = Math.max(0, h - coolPerTick);
            }
            ticks += 1;
          }
          const cyc = (ticks + 1) / 60 + (t.stats.overheatLockSec + obEff.extraLockSec) * pc.lockCutMult;
          if (!(cyc > 0)) continue;
          const dps = (obEff.damage * (pc.dmgMult ?? 1)) / cyc;
          if (dps > pc.errCeiling + 1e-9) {
            tErrs.push(`${pc.label}(${dps.toFixed(2)}>${pc.errCeiling})`);
          } else if (dps > 72 + 1e-9) {
            tWarns.push(`${pc.label}(${dps.toFixed(2)})`);
          }
        }
        if (tErrs.length > 0) errParts.push(`turret[${t.id}]+[${tErrs.join(', ')}]`);
        if (tWarns.length > 0) warnParts.push(`turret[${t.id}]+[${tWarns.join(', ')}]`);
      }
      if (errParts.length > 0) {
        errors.push(`cross-card overheat-cycle: ${obCard.id} exceeds safety AoE DPS ceiling (${errParts.join('; ')})`);
      }
      if (warnParts.length > 0) {
        warnings.push(`cross-card overheat-cycle: ${obCard.id} exceeds 72 AoE DPS (${warnParts.join('; ')})`);
      }
    }
  }
  for (const weldCard of expansionCardMap.values()) {
    const weldEff = (weldCard.ruleHook.effects as readonly (Record<string, unknown> | null | undefined)[]).find(
      (e) => e !== null && e !== undefined && typeof e === 'object' && e.kind === 'weld_drone_bay',
    );
    if (weldEff === undefined || weldEff === null) continue;
    const weldCap = Number(weldEff.barrierCap);
    const weldPerTide = Number(weldEff.maxBarrierPerTide);
    if (!isFiniteNum(weldCap) || !isFiniteNum(weldPerTide)) continue;
    interface BarrierPartner {
      readonly card: { readonly id: string; readonly draftPolicy: UpgradeCardDef['draftPolicy'] };
      readonly cap: number;
      readonly perTide: number;
    }
    const candidates: BarrierPartner[] = [];
    if (purgeBaseCard !== undefined && canCoDraft(weldCard, purgeBaseCard)) {
      const purgeEff = purgeBaseCard.ruleHook.effects.find((e) => e.kind === 'manual_vent_barrier');
      if (purgeEff !== undefined && purgeEff.kind === 'manual_vent_barrier') {
        const maxGrants =
          isFiniteNum(purgeEff.maxGrantsPerTide) && purgeEff.maxGrantsPerTide > 0 ? purgeEff.maxGrantsPerTide : 1;
        candidates.push({
          card: purgeBaseCard,
          cap: purgeEff.maxBarrier,
          perTide: purgeEff.barrierGrant * maxGrants,
        });
      }
    }
    if (aegisExpCard !== undefined && canCoDraft(weldCard, aegisExpCard)) {
      const aegisEff = aegisExpCard.ruleHook.effects.find((e) => e.kind === 'aegis_shield_discharge');
      if (aegisEff !== undefined && aegisEff.kind === 'aegis_shield_discharge') {
        const forgedCap =
          isFiniteNum(aegisEff.maxShieldForgedPerTide) && aegisEff.maxShieldForgedPerTide > 0
            ? aegisEff.maxShieldForgedPerTide
            : 0;
        candidates.push({
          card: aegisExpCard,
          cap: aegisEff.minMaxBarrier,
          perTide: aegisEff.tideStartShield + forgedCap,
        });
      }
    }
    if (bulwarkExpCard !== undefined && canCoDraft(weldCard, bulwarkExpCard)) {
      const bulwarkEff = bulwarkExpCard.ruleHook.effects.find((e) => e.kind === 'kinetic_bulwark_slam');
      if (bulwarkEff !== undefined && bulwarkEff.kind === 'kinetic_bulwark_slam') {
        // [R26-D5 / R28-D9] Include live Q3 R2 #50 near-kill rebuild cap (+8 per tide per src/data/cardsExpansion.ts:1362 & src/sim/cardsExpansion.ts:308 BULWARK_MAX_REBUILD_PER_TIDE = 8)
        const rebuildCap =
          isFiniteNum((bulwarkEff as unknown as Record<string, unknown>).maxNearKillShieldPerTide)
            ? Math.max(0, Number((bulwarkEff as unknown as Record<string, unknown>).maxNearKillShieldPerTide))
            : 8;
        candidates.push({
          card: bulwarkExpCard,
          cap: bulwarkEff.minMaxBarrier,
          perTide: bulwarkEff.tideStartShield + rebuildCap,
        });
      }
    }
    // Evaluate only mutually co-draftable partner subsets (e.g. never sum mutually exclusive #49 + #55)
    let bestSubset: { partners: string[]; cap: number; perTide: number; score: number } | undefined;
    const subsetCount = 1 << candidates.length;
    for (let mask = 1; mask < subsetCount; mask++) {
      const chosen: BarrierPartner[] = [];
      for (let bi = 0; bi < candidates.length; bi++) {
        if ((mask & (1 << bi)) !== 0) chosen.push(candidates[bi]!);
      }
      let mutuallyCompatible = true;
      for (let ai = 0; ai < chosen.length && mutuallyCompatible; ai++) {
        for (let bi = ai + 1; bi < chosen.length; bi++) {
          if (!canCoDraft(chosen[ai]!.card, chosen[bi]!.card)) {
            mutuallyCompatible = false;
            break;
          }
        }
      }
      if (!mutuallyCompatible) continue;
      let cap = weldCap;
      let perTide = weldPerTide;
      for (const p of chosen) {
        cap = Math.max(cap, p.cap);
        perTide += p.perTide;
      }
      if (cap > 36 + 1e-9 || perTide > 36 + 1e-9) {
        const score = Math.max(cap, perTide) * 1000 + perTide + cap;
        if (bestSubset === undefined || score > bestSubset.score) {
          bestSubset = {
            partners: chosen.map((p) => p.card.id),
            cap,
            perTide,
            score,
          };
        }
      }
    }
    if (bestSubset !== undefined) {
      const reasons: string[] = [];
      if (bestSubset.cap > 36 + 1e-9) reasons.push(`combined cap=${bestSubset.cap} > 36`);
      if (bestSubset.perTide > 36 + 1e-9) reasons.push(`per-tide barrier=${bestSubset.perTide} > 36`);
      errors.push(
        `cross-card barrier stacking: ${weldCard.id} + ${bestSubset.partners.join(' + ')} share no exclusiveGroup/conflict (${reasons.join(', ')})`,
      );
    }
  }

  // [Commit 5V / R39-SYS-2] Expansion conflict-copy completeness monitor (ruleHook summary + optional hover cardVisualMeta.detailSummary)
  if (expansionCardMap.size > 0) {
    const ruleOmissions: string[] = [];
    const detailOmissions: string[] = [];
    for (const expCard of expansionCardMap.values()) {
      const partnerNames: string[] = [];
      const seenPartners = new Set<string>();
      for (const other of allCardById.values()) {
        if (other.id === expCard.id || seenPartners.has(other.id)) continue;
        const hasConflict =
          (conflictPairsByCard.get(expCard.id)?.has(other.id) ?? false) ||
          (isNonEmptyString(expCard.draftPolicy.exclusiveGroup) &&
            other.draftPolicy.exclusiveGroup === expCard.draftPolicy.exclusiveGroup);
        if (hasConflict && isNonEmptyString(other.name)) {
          seenPartners.add(other.id);
          partnerNames.push(other.name);
        }
      }
      if (partnerNames.length === 0) continue;
      const ruleText = `${expCard.ruleHook.ruleChangeSummary ?? ''} ${expCard.ruleHook.tradeoffSummary ?? ''}`;
      const missingRule = partnerNames.filter((name) => !ruleText.includes(name));
      if (missingRule.length > 0) {
        ruleOmissions.push(`${expCard.id}(missing: ${missingRule.join('/')})`);
      }
      const meta =
        bundle.cardVisualMeta !== undefined &&
        bundle.cardVisualMeta !== null &&
        typeof bundle.cardVisualMeta === 'object' &&
        !Array.isArray(bundle.cardVisualMeta) &&
        Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, expCard.id)
          ? bundle.cardVisualMeta[expCard.id]
          : undefined;
      if (meta !== undefined && meta !== null && typeof meta === 'object' && !Array.isArray(meta) && isNonEmptyString(meta.detailSummary)) {
        const missingDetail = partnerNames.filter((name) => !meta.detailSummary.includes(name));
        if (missingDetail.length > 0) {
          detailOmissions.push(`${expCard.id}(missing: ${missingDetail.join('/')})`);
        }
      }
    }
    if (ruleOmissions.length > 0 || detailOmissions.length > 0) {
      const parts: string[] = [];
      if (ruleOmissions.length > 0) {
        parts.push(`ruleHook summary omissions (${ruleOmissions.length}): [${ruleOmissions.join('; ')}]`);
      }
      if (detailOmissions.length > 0) {
        parts.push(`hover detailSummary omissions (${detailOmissions.length}): [${detailOmissions.join('; ')}]`);
      }
      warnings.push(`expansion conflict-copy omissions: ${parts.join('; ')}`);
    }
  }

  // [Commit 5Y / R42-COPY-1] Core 20 conflict-copy completeness monitor (Core-vs-Core ruleHook + all-pool hover cardVisualMeta.detailSummary)
  {
    const coreCardIds = new Set(bundle.cards.filter((c) => c !== undefined && c !== null).map((c) => c.id));
    const coreRuleOmissions: string[] = [];
    const coreDetailOmissions: string[] = [];
    for (const coreCard of bundle.cards) {
      if (coreCard === undefined || coreCard === null) continue;
      const corePartnerNames: string[] = [];
      const allPartnerNames: string[] = [];
      const seenAll = new Set<string>();
      for (const other of allCardById.values()) {
        if (other.id === coreCard.id || seenAll.has(other.id)) continue;
        const hasConflict =
          (conflictPairsByCard.get(coreCard.id)?.has(other.id) ?? false) ||
          (isNonEmptyString(coreCard.draftPolicy.exclusiveGroup) &&
            other.draftPolicy.exclusiveGroup === coreCard.draftPolicy.exclusiveGroup);
        if (hasConflict && isNonEmptyString(other.name)) {
          seenAll.add(other.id);
          allPartnerNames.push(other.name);
          if (coreCardIds.has(other.id)) {
            corePartnerNames.push(other.name);
          }
        }
      }
      if (corePartnerNames.length > 0) {
        const ruleText = `${coreCard.ruleHook.ruleChangeSummary ?? ''} ${coreCard.ruleHook.tradeoffSummary ?? ''}`;
        const missingCoreRule = corePartnerNames.filter((name) => !ruleText.includes(name));
        if (missingCoreRule.length > 0) {
          coreRuleOmissions.push(`${coreCard.id}(missing: ${missingCoreRule.join('/')})`);
        }
      }
      if (allPartnerNames.length > 0) {
        const meta =
          bundle.cardVisualMeta !== undefined &&
          bundle.cardVisualMeta !== null &&
          typeof bundle.cardVisualMeta === 'object' &&
          !Array.isArray(bundle.cardVisualMeta) &&
          Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, coreCard.id)
            ? bundle.cardVisualMeta[coreCard.id]
            : undefined;
        if (meta !== undefined && meta !== null && typeof meta === 'object' && !Array.isArray(meta) && isNonEmptyString(meta.detailSummary)) {
          const missingDetail = allPartnerNames.filter((name) => !meta.detailSummary.includes(name));
          if (missingDetail.length > 0) {
            coreDetailOmissions.push(`${coreCard.id}(missing: ${missingDetail.join('/')})`);
          }
        }
      }
    }
    if (coreRuleOmissions.length > 0 || coreDetailOmissions.length > 0) {
      const parts: string[] = [];
      if (coreRuleOmissions.length > 0) {
        parts.push(`core ruleHook summary omissions (${coreRuleOmissions.length}): [${coreRuleOmissions.join('; ')}]`);
      }
      if (coreDetailOmissions.length > 0) {
        parts.push(`hover detailSummary omissions (${coreDetailOmissions.length}): [${coreDetailOmissions.join('; ')}]`);
      }
      warnings.push(`core conflict-copy omissions: ${parts.join('; ')}`);
    }
  }

  if (bundle.cardVisualMeta !== undefined) {
    if (bundle.cardVisualMeta === null || typeof bundle.cardVisualMeta !== 'object' || Array.isArray(bundle.cardVisualMeta)) {
      errors.push('cardVisualMeta: must be a non-null object map');
    } else {
      for (const id of allCardById.keys()) {
        if (
          !Object.prototype.hasOwnProperty.call(bundle.cardVisualMeta, id) ||
          bundle.cardVisualMeta[id] === undefined
        ) {
          errors.push(`cardVisualMeta: missing visual meta entry for card "${id}"`);
        }
      }
      for (const [cardId, meta] of Object.entries(bundle.cardVisualMeta)) {
      const cardRef = allCardById.get(cardId);
      if (cardRef === undefined) {
        errors.push(`cardVisualMeta[${cardId}]: orphan entry for unknown card id`);
        continue;
      }
      if (meta === undefined || meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
        errors.push(`cardVisualMeta[${cardId}]: entry must be a non-null object`);
        continue;
      }
      if (!inList(CARD_ARCHETYPES, meta.archetype)) {
        errors.push(`cardVisualMeta[${cardId}]: invalid archetype "${String(meta.archetype)}"`);
      }
      if (!inList(CARD_RARITIES, meta.rarity)) {
        errors.push(`cardVisualMeta[${cardId}]: invalid rarity "${String(meta.rarity)}"`);
      } else if (meta.rarity !== cardRef.rarity) {
        errors.push(`cardVisualMeta[${cardId}]: rarity "${meta.rarity}" out of sync with card rarity "${cardRef.rarity}"`);
      }
      if (!isNonEmptyString(meta.oneLiner)) {
        errors.push(`cardVisualMeta[${cardId}]: oneLiner must be non-empty`);
      } else {
        checkOriginality(meta.oneLiner, `cardVisualMeta[${cardId}].oneLiner`, errors);
      }
      if (!isNonEmptyString(meta.cardSummary)) {
        errors.push(`cardVisualMeta[${cardId}]: cardSummary must be non-empty`);
      } else {
        checkOriginality(meta.cardSummary, `cardVisualMeta[${cardId}].cardSummary`, errors);
      }
      if (!isNonEmptyString(meta.detailSummary)) {
        errors.push(`cardVisualMeta[${cardId}]: detailSummary must be non-empty`);
      } else {
        checkOriginality(meta.detailSummary, `cardVisualMeta[${cardId}].detailSummary`, errors);
        // [Commit 6P / R66-4] Verify critical mechanic disclosure tokens declared in ruleChangeSummary are not omitted from hover detailSummary
        const fullCardForMeta =
          expansionCardMap.get(cardId) ??
          bundle.cards.find((c) => c !== undefined && c !== null && typeof c === 'object' && c.id === cardId);
        const rcSummary = fullCardForMeta?.ruleHook?.ruleChangeSummary;
        if (typeof rcSummary === 'string') {
          const missingMechTokens = (['冷却惩罚', '吃整备', '有效生命'] as const).filter(
            (tok) => rcSummary.includes(tok) && !meta.detailSummary.includes(tok),
          );
          if (missingMechTokens.length > 0) {
            warnings.push(
              `cardVisualMeta[${cardId}]: detailSummary omits ruleChangeSummary mechanic tokens [${missingMechTokens.join(', ')}]`,
            );
          }
        }
        // [Commit 6Q / R67-6 + Commit 6T / R68-6] Verify shared cooldown disclosed in unrendered tradeoffSummary is also disclosed in draft ruleChangeSummary & hover detailSummary
        const trSummary = fullCardForMeta?.ruleHook?.tradeoffSummary;
        const sharedCdPattern = /共享[^\n。]*冷却/;
        if (typeof trSummary === 'string' && sharedCdPattern.test(trSummary)) {
          const inRc = typeof rcSummary === 'string' && sharedCdPattern.test(rcSummary);
          const inDs = sharedCdPattern.test(meta.detailSummary);
          if (!inRc || !inDs) {
            const refSuffix = cardId === 'ballistics-arc-pylon-beacon' ? ' (cardsExpansion.ts:7706-7709)' : '';
            warnings.push(
              `cardVisualMeta[${cardId}]: tradeoffSummary declares shared cooldown omitted from draft/hover copy${refSuffix}`,
            );
          }
        }
      }
      const expCard = expansionCardMap.get(cardId);
      if (expCard !== undefined) {
        if (meta.archetype !== expCard.archetype || meta.oneLiner !== expCard.oneLiner) {
          errors.push(`cardVisualMeta[${cardId}]: archetype/oneLiner out of sync with expansion card definition`);
        }
      }
      const seenPartners = new Set<string>();
      const cardExcl = new Set<string>(cardRef.draftPolicy.excludedTurrets ?? []);
      // [Commit 6Q / R141-5] Guard non-array synergyPartnerIds so malformed metadata returns structured error instead of TypeError
      if (!Array.isArray(meta.synergyPartnerIds)) {
        errors.push(`cardVisualMeta[${cardId}]: synergyPartnerIds must be an array`);
      } else {
        for (const partnerId of meta.synergyPartnerIds) {
          if (typeof partnerId !== 'string' || partnerId.length === 0) {
            errors.push(`cardVisualMeta[${cardId}]: synergyPartnerIds entries must be non-empty strings`);
            continue;
          }
          if (partnerId === cardId) {
            errors.push(`cardVisualMeta[${cardId}]: synergyPartnerIds cannot reference itself`);
            continue;
          }
          if (seenPartners.has(partnerId)) {
            errors.push(`cardVisualMeta[${cardId}]: duplicate synergyPartnerId "${partnerId}"`);
            continue;
          }
          seenPartners.add(partnerId);
          const partnerRef = allCardById.get(partnerId);
          if (partnerRef === undefined) {
            errors.push(`cardVisualMeta[${cardId}]: synergyPartnerId "${partnerId}" does not exist`);
            continue;
          }
          if (
            cardRef.draftPolicy.exclusiveGroup !== undefined &&
            cardRef.draftPolicy.exclusiveGroup === partnerRef.draftPolicy.exclusiveGroup
          ) {
            warnings.push(
              `cardVisualMeta[${cardId}]: synergyPartner "${partnerId}" shares exclusiveGroup "${cardRef.draftPolicy.exclusiveGroup}" and can never be drafted together`,
            );
          }
          if (conflictPairsByCard.get(cardId)?.has(partnerId)) {
            warnings.push(
              `cardVisualMeta[${cardId}]: synergyPartner "${partnerId}" collides with conflictsWithCardIds and can never be drafted together`,
            );
          }
          const partnerExcl = new Set<string>(partnerRef.draftPolicy.excludedTurrets ?? []);
          let sharedTurrets = 0;
          for (const tid of turretIds) {
            if (!cardExcl.has(tid) && !partnerExcl.has(tid)) {
              sharedTurrets += 1;
            }
          }
          if (turretIds.size > 0 && sharedTurrets === 0) {
            warnings.push(
              `cardVisualMeta[${cardId}]: synergyPartner "${partnerId}" shares 0 eligible turrets`,
            );
          }
        }
      }
    }
    }
  }

  // --- 9. Optional Expansion Ashlings, Debut Sync & Tide Replacements (Commit 4B) ---
  const expansionAshlingMap = new Map<string, ExpansionAshlingDef>();
  if (bundle.expansionAshlings !== undefined) {
    for (let i = 0; i < bundle.expansionAshlings.length; i++) {
      const ash = bundle.expansionAshlings[i];
      if (ash === undefined) continue;
      const ctx = `expansionAshling[${i}:${String(ash.id)}]`;
      if (!isNonEmptyString(ash.id)) {
        errors.push(`${ctx}: id must be non-empty`);
      } else {
        if (expansionAshlingMap.has(ash.id)) {
          errors.push(`${ctx}: duplicate expansion ashling id "${ash.id}"`);
        } else {
          expansionAshlingMap.set(ash.id, ash);
        }
        if (ashlingMap.has(ash.id)) {
          errors.push(`${ctx}: id "${ash.id}" collides with canonical base ashling`);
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
      }
      if (!isFiniteNum(ash.hp) || ash.hp <= 0) errors.push(`${ctx}: hp must be > 0`);
      if (!isFiniteNum(ash.shield) || ash.shield < 0) errors.push(`${ctx}: shield must be >= 0`);
      if (!isFiniteNum(ash.shieldDamageReduction) || ash.shieldDamageReduction < 0 || ash.shieldDamageReduction >= 1) {
        errors.push(`${ctx}: shieldDamageReduction must be in [0, 1)`);
      }
      if (!isFiniteNum(ash.speed) || ash.speed <= 0) errors.push(`${ctx}: speed must be > 0`);
      if (!isFiniteNum(ash.contactDamage) || ash.contactDamage <= 0) errors.push(`${ctx}: contactDamage must be > 0`);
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
      if (!isFiniteNum(ash.debutTide) || !Number.isInteger(ash.debutTide) || ash.debutTide < 1 || ash.debutTide > EXPECTED_TIDE_COUNT) {
        errors.push(`${ctx}: debutTide must be an integer in 1..${EXPECTED_TIDE_COUNT}`);
      } else if (ash.debutTide <= 5) {
        warnings.push(`${ctx}: debutTide (${ash.debutTide}) <= 5 intrudes on T1-T5 onboarding`);
      }
      if (!isNonEmptyString(ash.debutTitle)) {
        errors.push(`${ctx}: debutTitle must be non-empty`);
      } else {
        checkOriginality(ash.debutTitle, `${ctx}.debutTitle`, errors);
      }
      if (!isNonEmptyString(ash.debutCue) || ash.debutCue.trim().length > 28) {
        errors.push(`${ctx}: debutCue must be non-empty and <= 28 chars`);
      } else {
        checkOriginality(ash.debutCue, `${ctx}.debutCue`, errors);
      }
      if (!isFiniteNum(ash.debutAccentHex) || !Number.isInteger(ash.debutAccentHex) || ash.debutAccentHex < 0 || ash.debutAccentHex > 0xffffff) {
        errors.push(`${ctx}: debutAccentHex must be a 24-bit integer`);
      }
      if (!isFiniteNum(ash.debutSteadyAccentHex) || !Number.isInteger(ash.debutSteadyAccentHex) || ash.debutSteadyAccentHex < 0 || ash.debutSteadyAccentHex > 0xffffff) {
        errors.push(`${ctx}: debutSteadyAccentHex must be a 24-bit integer`);
      }
      if (ash.turretHeatOnHit !== undefined && (!isFiniteNum(ash.turretHeatOnHit) || ash.turretHeatOnHit <= 0 || ash.turretHeatOnHit > HEAT_MAX * 0.5)) {
        errors.push(`${ctx}: turretHeatOnHit must be in (0, ${HEAT_MAX * 0.5}]`);
      }
      if (ash.unshieldedHardness !== undefined) {
        if (!isFiniteNum(ash.unshieldedHardness) || ash.unshieldedHardness < 0 || ash.unshieldedHardness > 1) {
          errors.push(`${ctx}: unshieldedHardness must be in [0, 1]`);
        } else if (isFiniteNum(ash.shield) && ash.shield > 0 && isFiniteNum(ash.armorHardness) && ash.unshieldedHardness >= ash.armorHardness) {
          errors.push(`${ctx}: unshieldedHardness (${ash.unshieldedHardness}) must be < armorHardness (${ash.armorHardness}) when shielded`);
        }
      }
      if (ash.shieldBlocksPierce === true && (!isFiniteNum(ash.shield) || ash.shield <= 0)) {
        errors.push(`${ctx}: shieldBlocksPierce=true requires shield > 0`);
      }
      if (ash.bulwarkAura !== undefined) {
        if (!isFiniteNum(ash.bulwarkAura.radius) || ash.bulwarkAura.radius <= 0 || ash.bulwarkAura.radius > 300) {
          errors.push(`${ctx}: bulwarkAura.radius must be in (0, 300]`);
        }
        if (!isFiniteNum(ash.bulwarkAura.damageReduction) || ash.bulwarkAura.damageReduction <= 0 || ash.bulwarkAura.damageReduction > 0.75) {
          errors.push(`${ctx}: bulwarkAura.damageReduction must be in (0, 0.75]`);
        }
      }
      if (ash.enrage !== undefined) {
        if (!isFiniteNum(ash.enrage.hpThresholdRatio) || ash.enrage.hpThresholdRatio <= 0 || ash.enrage.hpThresholdRatio >= 1) {
          errors.push(`${ctx}: enrage.hpThresholdRatio must be in (0, 1)`);
        }
        if (!isFiniteNum(ash.enrage.speedMultiplier) || ash.enrage.speedMultiplier <= 1 || ash.enrage.speedMultiplier > 2.5) {
          errors.push(`${ctx}: enrage.speedMultiplier must be in (1, 2.5]`);
        }
      }
      if (ash.visualRadius !== undefined && (!isFiniteNum(ash.visualRadius) || ash.visualRadius < 6 || ash.visualRadius > 48)) {
        errors.push(`${ctx}: visualRadius must be in [6, 48]`);
      }
      // Archetype & selfDestructOnAttack structural parity with base ashlings
      if (ash.archetype === 'armored') {
        if (!isFiniteNum(ash.shield) || ash.shield <= 0 || !isFiniteNum(ash.shieldDamageReduction) || ash.shieldDamageReduction <= 0) {
          errors.push(`${ctx}: armored archetype must have shield > 0 and shieldDamageReduction > 0`);
        }
      }
      if (ash.archetype === 'spitter') {
        if (!isFiniteNum(ash.attackRange) || ash.attackRange <= 0) {
          errors.push(`${ctx}: spitter archetype must have attackRange > 0`);
        }
      }
      if (ash.archetype === 'splitter') {
        if (!isNonEmptyString(ash.splitIntoId)) {
          errors.push(`${ctx}: splitter archetype must define a non-empty splitIntoId`);
        }
        if (!isFiniteNum(ash.splitCount) || !Number.isInteger(ash.splitCount) || ash.splitCount < 2) {
          errors.push(`${ctx}: splitter archetype must define integer splitCount >= 2`);
        }
      }
      if (ash.selfDestructOnAttack !== undefined) {
        if (typeof ash.selfDestructOnAttack !== 'boolean') {
          errors.push(`${ctx}: selfDestructOnAttack must be a boolean when set`);
        } else if (ash.selfDestructOnAttack === true) {
          if (!isFiniteNum(ash.attackRange) || ash.attackRange !== 0) {
            errors.push(`${ctx}: selfDestructOnAttack=true requires melee attackRange === 0`);
          }
          if (isFiniteNum(ash.contactDamage) && ash.contactDamage > 25 + 1e-9) {
            errors.push(`${ctx}: selfDestructOnAttack=true contactDamage (${ash.contactDamage}) must be <= 25`);
          }
          if (ash.turretHeatOnHit !== undefined && isFiniteNum(ash.turretHeatOnHit) && ash.turretHeatOnHit > 25 + 1e-9) {
            errors.push(`${ctx}: selfDestructOnAttack=true turretHeatOnHit (${ash.turretHeatOnHit}) must be <= 25`);
          }
        }
      }

      // Cross-entity 2D worst-case turret reachability & Aegis anti-invincibility on expansion ashlings
      if (isFiniteNum(ash.attackRange) && ash.attackRange > 0) {
        const expRadiusPx = isFiniteNum(ash.visualRadius) ? ash.visualRadius : 12;
        const minReach = computeWorstCase2DReach(ash.attackRange, expRadiusPx);
        for (const turret of bundle.turrets) {
          if (isFiniteNum(turret.stats.range) && turret.stats.range < minReach) {
            errors.push(
              `turret[${turret.id}]: stats.range (${turret.stats.range}) is shorter than 2D worst-case reach ${minReach} for expansionAshling[${ash.id}].attackRange (${ash.attackRange})`,
            );
          }
        }
      }
      if (isFiniteNum(ash.attackCooldownSec) && ash.attackCooldownSec > 0) {
        for (const card of bundle.cards) {
          for (const eff of card.ruleHook.effects) {
            if (eff.kind === 'regenerating_aegis_plate' && isFiniteNum(eff.rechargeSec) && eff.rechargeSec <= ash.attackCooldownSec) {
              errors.push(
                `card[${card.id}][regenerating_aegis_plate]: rechargeSec (${eff.rechargeSec}s) must exceed expansionAshling[${ash.id}].attackCooldownSec (${ash.attackCooldownSec}s)`,
              );
            }
          }
        }
      }
    }
    // Cross-validate expansion splitter references & cycles (against base + expansion ashling pool)
    const combinedSplitMap = new Map<string, string | undefined>();
    for (const [id, a] of ashlingMap) combinedSplitMap.set(id, a.splitIntoId);
    for (const [id, a] of expansionAshlingMap) combinedSplitMap.set(id, a.splitIntoId);
    for (const ash of expansionAshlingMap.values()) {
      if (ash.splitIntoId !== undefined) {
        if (!combinedSplitMap.has(ash.splitIntoId)) {
          errors.push(`expansionAshling[${ash.id}]: splitIntoId "${ash.splitIntoId}" does not reference any known ashling`);
        } else {
          const visited = new Set<string>([ash.id]);
          let curr: string | undefined = ash.splitIntoId;
          while (curr !== undefined) {
            if (visited.has(curr)) {
              errors.push(`expansionAshling[${ash.id}]: splitIntoId forms a cycle through "${curr}"`);
              break;
            }
            visited.add(curr);
            curr = combinedSplitMap.get(curr);
          }
        }
      }
    }
  }

  if (bundle.ashlingDebutByTide !== undefined) {
    for (const ash of expansionAshlingMap.values()) {
      const debut = bundle.ashlingDebutByTide[ash.debutTide];
      if (debut === undefined) {
        errors.push(`ashlingDebutByTide: missing debut entry for expansionAshling[${ash.id}] at tide ${ash.debutTide}`);
      } else if (
        debut.ashlingId !== ash.id ||
        debut.name !== ash.name ||
        debut.debutTide !== ash.debutTide ||
        debut.title !== ash.debutTitle ||
        debut.cue !== ash.debutCue ||
        debut.accentHex !== ash.debutAccentHex ||
        debut.steadyAccentHex !== ash.debutSteadyAccentHex
      ) {
        errors.push(`ashlingDebutByTide[${ash.debutTide}]: fields out of sync with expansionAshling[${ash.id}]`);
      }
    }
    for (const [tideKey, debut] of Object.entries(bundle.ashlingDebutByTide)) {
      if (
        !/^\d+$/.test(tideKey) ||
        !isFiniteNum(debut.debutTide) ||
        !Number.isInteger(debut.debutTide) ||
        debut.debutTide < 1 ||
        debut.debutTide > EXPECTED_TIDE_COUNT ||
        Number(tideKey) !== debut.debutTide
      ) {
        errors.push(`ashlingDebutByTide[${tideKey}]: key must match integer debutTide in 1..${EXPECTED_TIDE_COUNT} (got ${String(debut.debutTide)})`);
      }
      if (bundle.expansionAshlings !== undefined && !expansionAshlingMap.has(debut.ashlingId)) {
        errors.push(`ashlingDebutByTide[${tideKey}]: references unknown expansionAshling "${debut.ashlingId}"`);
      }
      if (isNonEmptyString(debut.name)) checkOriginality(debut.name, `ashlingDebutByTide[${tideKey}].name`, errors);
      if (isNonEmptyString(debut.title)) checkOriginality(debut.title, `ashlingDebutByTide[${tideKey}].title`, errors);
      if (isNonEmptyString(debut.cue)) checkOriginality(debut.cue, `ashlingDebutByTide[${tideKey}].cue`, errors);
    }
  }

  if (bundle.expansionTideReplacements !== undefined) {
    const tideByNumber = new Map<number, TideDef>();
    for (const t of bundle.tides) {
      tideByNumber.set(t.tideNumber, t);
    }
    const allAshlingIds = new Set<string>([...ashlingMap.keys(), ...expansionAshlingMap.keys()]);
    for (const [tideKey, rule] of Object.entries(bundle.expansionTideReplacements)) {
      const ctx = `expansionTideReplacements[${tideKey}]`;
      if (Number(tideKey) !== rule.tideNumber || !Number.isInteger(rule.tideNumber) || rule.tideNumber < 6 || rule.tideNumber > EXPECTED_TIDE_COUNT) {
        errors.push(`${ctx}: tideNumber (${rule.tideNumber}) must match key and be an integer in 6..${EXPECTED_TIDE_COUNT}`);
      }
      const baseTide = tideByNumber.get(rule.tideNumber);
      if (baseTide === undefined) {
        errors.push(`${ctx}: references missing tide ${rule.tideNumber}`);
        continue;
      }
      const nativeCounts = new Map<string, number>();
      const postCounts = new Map<string, number>();
      let totalRemaining = 0;
      for (const g of baseTide.groups) {
        nativeCounts.set(g.ashlingId, (nativeCounts.get(g.ashlingId) ?? 0) + g.count);
        postCounts.set(g.ashlingId, (postCounts.get(g.ashlingId) ?? 0) + g.count);
        totalRemaining += g.count;
      }
      if (rule.reduceCounts !== undefined) {
        for (const [aid, delta] of Object.entries(rule.reduceCounts)) {
          if (!allAshlingIds.has(aid)) {
            errors.push(`${ctx}.reduceCounts: unknown ashlingId "${aid}"`);
          } else if (!isFiniteNum(delta) || !Number.isInteger(delta) || delta < 1) {
            errors.push(`${ctx}.reduceCounts[${aid}]: reduction must be an integer >= 1`);
          } else if (delta > (nativeCounts.get(aid) ?? 0)) {
            errors.push(`${ctx}.reduceCounts[${aid}]: reduction (${delta}) exceeds base tide count (${nativeCounts.get(aid) ?? 0})`);
          } else {
            totalRemaining -= delta;
            postCounts.set(aid, (postCounts.get(aid) ?? 0) - delta);
          }
        }
      }
      const addedIds = new Set<string>();
      for (let gIdx = 0; gIdx < rule.addGroups.length; gIdx++) {
        const g = rule.addGroups[gIdx];
        if (g === undefined) continue;
        if (!allAshlingIds.has(g.ashlingId)) {
          errors.push(`${ctx}.addGroups[${gIdx}]: unknown ashlingId "${g.ashlingId}"`);
        } else {
          addedIds.add(g.ashlingId);
          const expAsh = expansionAshlingMap.get(g.ashlingId);
          if (expAsh !== undefined && isFiniteNum(expAsh.debutTide) && rule.tideNumber < expAsh.debutTide) {
            errors.push(
              `${ctx}.addGroups[${gIdx}]: "${g.ashlingId}" spawns at tide ${rule.tideNumber} before its debutTide (${expAsh.debutTide})`,
            );
          }
        }
        if (!isFiniteNum(g.count) || !Number.isInteger(g.count) || g.count < 1) {
          errors.push(`${ctx}.addGroups[${gIdx}]: count must be an integer >= 1`);
        } else {
          totalRemaining += g.count;
          postCounts.set(g.ashlingId, (postCounts.get(g.ashlingId) ?? 0) + g.count);
        }
        if (!isFiniteNum(g.startDelaySec) || g.startDelaySec < 0) {
          errors.push(`${ctx}.addGroups[${gIdx}]: startDelaySec must be >= 0`);
        }
        if (!isFiniteNum(g.intervalSec) || g.intervalSec < 0 || (g.count > 1 && g.intervalSec <= 0)) {
          errors.push(`${ctx}.addGroups[${gIdx}]: intervalSec must be >= 0 (and > 0 when count > 1)`);
        }
      }
      for (const introId of rule.introducedIds) {
        if (!expansionAshlingMap.has(introId)) {
          errors.push(`${ctx}.introducedIds: unknown expansionAshling "${introId}"`);
        }
        if (!addedIds.has(introId)) {
          errors.push(`${ctx}.introducedIds: "${introId}" is not present in addGroups`);
        }
      }
      if (totalRemaining < 1) {
        errors.push(`${ctx}: post-replacement tide has < 1 total enemies`);
      }
      // Enforce Tide 10 zero-armored redline on post-replacement composition
      if (rule.tideNumber === 10) {
        for (const [aid, cnt] of postCounts) {
          if (cnt <= 0) continue;
          const def = expansionAshlingMap.get(aid) ?? ashlingMap.get(aid);
          if (def !== undefined && (def.archetype === 'armored' || (isFiniteNum(def.shield) && def.shield > 0))) {
            errors.push(
              `${ctx}: Tide 10 zero-armored redline violated by "${aid}" (count=${cnt}, archetype=${def.archetype}, shield=${def.shield})`,
            );
          }
        }
      }
      // Non-blocking warning when expansion replacements inflate non-boss EHP on a Tidebringer tide >20% over base and >1.5x Boss scaled HP
      const tbOnTide = (bundle.tidebringers ?? []).find((tb) => tb.tideNumber === rule.tideNumber);
      if (tbOnTide !== undefined && isFiniteNum(baseTide.hpScale) && isFiniteNum(tbOnTide.baseHp) && tbOnTide.baseHp > 0) {
        const calcMapEhp = (counts: ReadonlyMap<string, number>): number => {
          let sum = 0;
          for (const [aid, cnt] of counts) {
            if (cnt <= 0) continue;
            const def = expansionAshlingMap.get(aid) ?? ashlingMap.get(aid);
            if (def === undefined || !isFiniteNum(def.hp)) continue;
            const dr = isFiniteNum(def.shieldDamageReduction) ? Math.min(0.95, Math.max(0, def.shieldDamageReduction)) : 0;
            const sh = isFiniteNum(def.shield) ? Math.max(0, def.shield) : 0;
            sum += (def.hp + sh / (1 - dr)) * baseTide.hpScale * cnt;
          }
          return sum;
        };
        const baseNonBossEhp = calcMapEhp(nativeCounts);
        const nonBossEhp = calcMapEhp(postCounts);
        const bossScaledHp = tbOnTide.baseHp * baseTide.hpScale;
        if (nonBossEhp > bossScaledHp * 1.5 + 1e-9 && nonBossEhp > baseNonBossEhp * 1.2 + 1e-9) {
          warnings.push(
            `${ctx}: post-replacement non-boss EHP (${Math.round(nonBossEhp)}, +${Math.round(((nonBossEhp / Math.max(1, baseNonBossEhp)) - 1) * 100)}% vs base ${Math.round(baseNonBossEhp)}) exceeds 1.5x Tidebringer[${tbOnTide.id}] scaled HP (${Math.round(bossScaledHp)})`,
          );
        }
      }
    }
    for (const ash of expansionAshlingMap.values()) {
      const rule = bundle.expansionTideReplacements[ash.debutTide];
      const baseTide = tideByNumber.get(ash.debutTide);
      const spawnsInRule = rule?.addGroups.some((g) => g.ashlingId === ash.id && g.count > 0) ?? false;
      const spawnsInBase = baseTide?.groups.some((g) => g.ashlingId === ash.id && g.count > 0) ?? false;
      if (!spawnsInRule && !spawnsInBase) {
        errors.push(`expansionAshling[${ash.id}]: debutTide ${ash.debutTide} does not spawn this ashling in expansionTideReplacements or base tides`);
      }
    }
  }

  if (bundle.tidebringerExpansionSummonOverrides !== undefined) {
    const knownTbIds = new Set<string>((bundle.tidebringers ?? []).map((tb) => tb.id));
    const maxOverrideFlank = WORLD_ROAD_HALF_WIDTH_PX - 40;
    for (const [tbId, phaseMap] of Object.entries(bundle.tidebringerExpansionSummonOverrides)) {
      if (knownTbIds.size > 0 && !knownTbIds.has(tbId)) {
        errors.push(`tidebringerExpansionSummonOverrides[${tbId}]: unknown tidebringer id`);
        continue;
      }
      if (phaseMap === undefined || phaseMap === null) continue;
      for (const [phaseKey, summon] of Object.entries(phaseMap)) {
        const ctx = `tidebringerExpansionSummonOverrides[${tbId}][phase=${phaseKey}]`;
        if (phaseKey !== '1' && phaseKey !== '2' && phaseKey !== '3') {
          errors.push(`${ctx}: phase key must be 1, 2, or 3`);
          continue;
        }
        if (summon === undefined || summon === null) continue;
        if (!ashlingMap.has(summon.ashlingId) && !expansionAshlingMap.has(summon.ashlingId)) {
          errors.push(`${ctx}: unknown ashlingId "${String(summon.ashlingId)}"`);
        }
        if (!isFiniteNum(summon.onEnterCount) || !Number.isInteger(summon.onEnterCount) || summon.onEnterCount < 0) {
          errors.push(`${ctx}: onEnterCount must be an integer >= 0`);
        }
        if (!isFiniteNum(summon.periodicCount) || !Number.isInteger(summon.periodicCount) || summon.periodicCount < 0) {
          errors.push(`${ctx}: periodicCount must be an integer >= 0`);
        }
        if (
          isFiniteNum(summon.onEnterCount) &&
          isFiniteNum(summon.periodicCount) &&
          summon.onEnterCount + summon.periodicCount <= 0
        ) {
          errors.push(`${ctx}: onEnterCount + periodicCount must be > 0`);
        }
        if (
          !isFiniteNum(summon.intervalSec) ||
          (summon.periodicCount > 0 ? summon.intervalSec <= 0 : summon.intervalSec < 0)
        ) {
          errors.push(`${ctx}: intervalSec must be > 0 when periodicCount > 0 (or >= 0 when periodicCount === 0)`);
        }
        if (
          !isFiniteNum(summon.maxTotalSummons) ||
          !Number.isInteger(summon.maxTotalSummons) ||
          summon.maxTotalSummons < 1 ||
          (isFiniteNum(summon.onEnterCount) && summon.maxTotalSummons < summon.onEnterCount)
        ) {
          errors.push(`${ctx}: maxTotalSummons must be an integer >= max(1, onEnterCount)`);
        }
        if (!isFiniteNum(summon.flankOffset) || summon.flankOffset < 0 || summon.flankOffset > maxOverrideFlank) {
          errors.push(`${ctx}: flankOffset (${String(summon.flankOffset)}) must be in [0, ${maxOverrideFlank}]`);
        }
      }
    }
  }

  // --- 9. Commit E0 Shared T10+ Elite Affixes, Variants & Schedule ([R22-A3 / R66-D6 / R24-D2]) ---
  const allAshlingsById = new Map<string, AshlingDef>();
  for (const [id, ash] of ashlingMap.entries()) {
    allAshlingsById.set(id, ash);
  }
  const expAshDebutById = new Map<string, number>();
  for (const [id, ash] of expansionAshlingMap.entries()) {
    allAshlingsById.set(id, ash);
    if (isFiniteNum(ash.debutTide) && Number.isInteger(ash.debutTide)) {
      expAshDebutById.set(id, ash.debutTide);
    }
  }

  const isShieldGrantingAffix = (affix: AshlingEliteAffixDef | undefined): boolean =>
    affix !== undefined &&
    ((isFiniteNum(affix.grantShieldHpRatio) && affix.grantShieldHpRatio > 0) ||
      (isFiniteNum(affix.grantShieldMin) && affix.grantShieldMin > 0) ||
      (isFiniteNum(affix.shieldMultiplier) && affix.shieldMultiplier > 1 + 1e-9));

  const eliteAffixById = new Map<string, AshlingEliteAffixDef>();
  if (bundle.eliteAffixes !== undefined) {
    if (bundle.eliteAffixes.length === 0) {
      errors.push('eliteAffixes: must define at least one elite affix when provided');
    }
    for (let i = 0; i < bundle.eliteAffixes.length; i++) {
      const affix = bundle.eliteAffixes[i];
      if (affix === undefined) continue;
      const ctx = `eliteAffix[${i}:${String(affix.id)}]`;
      if (!inList(ASHLING_ELITE_AFFIX_IDS, affix.id)) {
        errors.push(`${ctx}: invalid elite affix id "${String(affix.id)}"`);
      } else if (eliteAffixById.has(affix.id)) {
        errors.push(`${ctx}: duplicate elite affix id "${affix.id}"`);
      } else {
        eliteAffixById.set(affix.id, affix);
      }
      if (!isNonEmptyString(affix.name)) {
        errors.push(`${ctx}: name must be non-empty`);
      } else {
        checkOriginality(affix.name, `${ctx}.name`, errors);
      }
      if (!isNonEmptyString(affix.cue)) {
        errors.push(`${ctx}: cue must be non-empty`);
      } else {
        checkOriginality(affix.cue, `${ctx}.cue`, errors);
      }
      const isShieldAffix = affix.id === 'bastion' || isShieldGrantingAffix(affix);
      const requiredMinTide = isShieldAffix ? 11 : ASHLING_ELITE_DEBUT_TIDE;
      if (
        !isFiniteNum(affix.minTide) ||
        !Number.isInteger(affix.minTide) ||
        affix.minTide < requiredMinTide ||
        affix.minTide > EXPECTED_TIDE_COUNT
      ) {
        errors.push(
          `${ctx}: minTide (${String(affix.minTide)}) must be an integer in [${requiredMinTide}, ${EXPECTED_TIDE_COUNT}]${isShieldAffix ? ' (T10 zero-armored redline)' : ''}`,
        );
      }
      if (!isFiniteNum(affix.hpMultiplier) || affix.hpMultiplier < 1.0 || affix.hpMultiplier > 2.5) {
        errors.push(`${ctx}: hpMultiplier (${String(affix.hpMultiplier)}) must be in [1.0, 2.5]`);
      }
      if (
        affix.hpFloorAtBaseScale !== undefined &&
        (!isFiniteNum(affix.hpFloorAtBaseScale) || affix.hpFloorAtBaseScale <= 0 || affix.hpFloorAtBaseScale > 200)
      ) {
        errors.push(`${ctx}: hpFloorAtBaseScale (${String(affix.hpFloorAtBaseScale)}) must be in (0, 200]`);
      }
      if (
        affix.rewardFloor !== undefined &&
        (!isFiniteNum(affix.rewardFloor) || !Number.isInteger(affix.rewardFloor) || affix.rewardFloor < 1 || affix.rewardFloor > 100)
      ) {
        errors.push(`${ctx}: rewardFloor (${String(affix.rewardFloor)}) must be an integer in [1, 100]`);
      }
      if (
        affix.speedMultiplier !== undefined &&
        (!isFiniteNum(affix.speedMultiplier) || affix.speedMultiplier < 0.5 || affix.speedMultiplier > 2.0)
      ) {
        errors.push(`${ctx}: speedMultiplier (${String(affix.speedMultiplier)}) must be in [0.5, 2.0]`);
      }
      if (
        affix.kbResistFloor !== undefined &&
        (!isFiniteNum(affix.kbResistFloor) || affix.kbResistFloor < 0 || affix.kbResistFloor > 0.95)
      ) {
        errors.push(`${ctx}: kbResistFloor (${String(affix.kbResistFloor)}) must be in [0, 0.95]`);
      }
      if (
        affix.hardnessBonus !== undefined &&
        (!isFiniteNum(affix.hardnessBonus) || affix.hardnessBonus < 0 || affix.hardnessBonus > Math.min(0.5, ASHLING_ELITE_HARDNESS_CAP))
      ) {
        errors.push(
          `${ctx}: hardnessBonus (${String(affix.hardnessBonus)}) must be in [0, ${Math.min(0.5, ASHLING_ELITE_HARDNESS_CAP)}]`,
        );
      }
      if (
        affix.shieldMultiplier !== undefined &&
        (!isFiniteNum(affix.shieldMultiplier) || affix.shieldMultiplier < 1.0 || affix.shieldMultiplier > 3.0)
      ) {
        errors.push(`${ctx}: shieldMultiplier (${String(affix.shieldMultiplier)}) must be in [1.0, 3.0]`);
      }
      if (
        affix.grantShieldHpRatio !== undefined &&
        (!isFiniteNum(affix.grantShieldHpRatio) || affix.grantShieldHpRatio <= 0 || affix.grantShieldHpRatio > 2.0)
      ) {
        errors.push(`${ctx}: grantShieldHpRatio (${String(affix.grantShieldHpRatio)}) must be in (0, 2.0]`);
      }
      if (
        affix.grantShieldMin !== undefined &&
        (!isFiniteNum(affix.grantShieldMin) || affix.grantShieldMin < 0 || affix.grantShieldMin > 500)
      ) {
        errors.push(`${ctx}: grantShieldMin (${String(affix.grantShieldMin)}) must be in [0, 500]`);
      }
      if (
        affix.shieldDamageReductionFloor !== undefined &&
        (!isFiniteNum(affix.shieldDamageReductionFloor) ||
          affix.shieldDamageReductionFloor < 0 ||
          affix.shieldDamageReductionFloor >= 0.85)
      ) {
        errors.push(
          `${ctx}: shieldDamageReductionFloor (${String(affix.shieldDamageReductionFloor)}) must be in [0, 0.85) (never invincible shield)`,
        );
      }
      if (affix.deathSpawnId !== undefined) {
        const spawnTarget = allAshlingsById.get(affix.deathSpawnId);
        if (spawnTarget === undefined) {
          errors.push(`${ctx}: deathSpawnId references unknown ashling "${affix.deathSpawnId}"`);
        } else if (spawnTarget.archetype === 'splitter' || spawnTarget.splitIntoId !== undefined) {
          errors.push(
            `${ctx}: deathSpawnId "${affix.deathSpawnId}" must not be a splitter (anti-split-cycle)`,
          );
        }
        if (
          !isFiniteNum(affix.deathSpawnCount) ||
          !Number.isInteger(affix.deathSpawnCount) ||
          affix.deathSpawnCount < 1 ||
          affix.deathSpawnCount > 4
        ) {
          errors.push(`${ctx}: deathSpawnCount must be an integer in [1, 4] when deathSpawnId is set`);
        }
      } else if (affix.deathSpawnCount !== undefined) {
        errors.push(`${ctx}: deathSpawnCount requires deathSpawnId`);
      }
      if (
        affix.breachHeatBonus !== undefined &&
        (!isFiniteNum(affix.breachHeatBonus) || affix.breachHeatBonus <= 0 || affix.breachHeatBonus > 40)
      ) {
        errors.push(`${ctx}: breachHeatBonus (${String(affix.breachHeatBonus)}) must be in (0, 40]`);
      }
      // [R28-D9] Validate paired nearDeathHeatBonus & nearDeathMinY against world highway [TOP_ENGAGE_Y=74, DEFENSE_LINE_Y=820]
      if (affix.nearDeathHeatBonus !== undefined) {
        if (!isFiniteNum(affix.nearDeathHeatBonus) || affix.nearDeathHeatBonus <= 0 || affix.nearDeathHeatBonus > 30) {
          errors.push(`${ctx}: nearDeathHeatBonus (${String(affix.nearDeathHeatBonus)}) must be in (0, 30]`);
        }
        if (affix.nearDeathMinY === undefined) {
          errors.push(`${ctx}: nearDeathMinY is required when nearDeathHeatBonus is set`);
        }
      }
      if (affix.nearDeathMinY !== undefined) {
        if (!isFiniteNum(affix.nearDeathMinY) || affix.nearDeathMinY < 74 || affix.nearDeathMinY > 820) {
          errors.push(
            `${ctx}: nearDeathMinY (${String(affix.nearDeathMinY)}) must be in [74, 820] (TOP_ENGAGE_Y..DEFENSE_LINE_Y)`,
          );
        }
        if (affix.nearDeathHeatBonus === undefined) {
          errors.push(`${ctx}: nearDeathHeatBonus is required when nearDeathMinY is set`);
        }
      }
      if (!isFiniteNum(affix.accentHex) || !Number.isInteger(affix.accentHex) || affix.accentHex < 0 || affix.accentHex > 0xffffff) {
        errors.push(`${ctx}: accentHex must be an integer in [0, 0xffffff]`);
      }
      if (
        !isFiniteNum(affix.steadyAccentHex) ||
        !Number.isInteger(affix.steadyAccentHex) ||
        affix.steadyAccentHex < 0 ||
        affix.steadyAccentHex > 0xffffff
      ) {
        errors.push(`${ctx}: steadyAccentHex must be an integer in [0, 0xffffff]`);
      }
      if (
        affix.hpFloorAtBaseScale !== undefined &&
        (!isFiniteNum(affix.hpFloorAtBaseScale) ||
          affix.hpFloorAtBaseScale <= 0 ||
          affix.hpFloorAtBaseScale > 500)
      ) {
        errors.push(
          `${ctx}: hpFloorAtBaseScale (${String(affix.hpFloorAtBaseScale)}) must be in (0, 500]`,
        );
      }
      if (
        affix.sigilAccentHex !== undefined &&
        (!isFiniteNum(affix.sigilAccentHex) ||
          !Number.isInteger(affix.sigilAccentHex) ||
          affix.sigilAccentHex < 0 ||
          affix.sigilAccentHex > 0xffffff)
      ) {
        errors.push(`${ctx}: sigilAccentHex must be an integer in [0, 0xffffff]`);
      }
      if (
        affix.sigilSteadyAccentHex !== undefined &&
        (!isFiniteNum(affix.sigilSteadyAccentHex) ||
          !Number.isInteger(affix.sigilSteadyAccentHex) ||
          affix.sigilSteadyAccentHex < 0 ||
          affix.sigilSteadyAccentHex > 0xffffff)
      ) {
        errors.push(`${ctx}: sigilSteadyAccentHex must be an integer in [0, 0xffffff]`);
      }
    }
  }

  const eliteVariantByPair = new Map<string, AshlingEliteVariantDef>();
  if (bundle.eliteVariants !== undefined) {
    const seenVariantIds = new Set<string>();
    for (let i = 0; i < bundle.eliteVariants.length; i++) {
      const variant = bundle.eliteVariants[i];
      if (variant === undefined) continue;
      const ctx = `eliteVariant[${i}:${String(variant.id)}]`;
      if (!isNonEmptyString(variant.id)) {
        errors.push(`${ctx}: id must be non-empty`);
      } else {
        if (seenVariantIds.has(variant.id)) {
          errors.push(`${ctx}: duplicate elite variant id "${variant.id}"`);
        } else if (allAshlingsById.has(variant.id)) {
          errors.push(`${ctx}: variant id "${variant.id}" collides with base/expansion ashling id`);
        } else {
          seenVariantIds.add(variant.id);
        }
        checkOriginality(variant.id, `${ctx}.id`, errors);
      }
      const baseAsh = allAshlingsById.get(variant.baseAshlingId);
      if (baseAsh === undefined) {
        errors.push(`${ctx}: baseAshlingId references unknown ashling "${String(variant.baseAshlingId)}"`);
      }
      if (!inList(ASHLING_ELITE_AFFIX_IDS, variant.affixId)) {
        errors.push(`${ctx}: invalid affixId "${String(variant.affixId)}"`);
      } else if (eliteAffixById.size > 0 && !eliteAffixById.has(variant.affixId)) {
        errors.push(`${ctx}: affixId "${variant.affixId}" missing from bundle.eliteAffixes`);
      }
      const pairKey = `${variant.baseAshlingId}/${variant.affixId}`;
      const existingPair = eliteVariantByPair.get(pairKey);
      if (existingPair !== undefined) {
        errors.push(
          `${ctx}: duplicate elite variant pair "${pairKey}" (already registered by "${existingPair.id}")`,
        );
      } else {
        eliteVariantByPair.set(pairKey, variant);
      }
      if (!isNonEmptyString(variant.name)) {
        errors.push(`${ctx}: name must be non-empty`);
      } else {
        checkOriginality(variant.name, `${ctx}.name`, errors);
      }
      if (variant.cue !== undefined) {
        if (!isNonEmptyString(variant.cue)) {
          errors.push(`${ctx}: cue must be non-empty when specified`);
        } else {
          checkOriginality(variant.cue, `${ctx}.cue`, errors);
        }
      }
      const affixDef = eliteAffixById.get(variant.affixId);
      const isShieldVariantAffix = variant.affixId === 'bastion' || isShieldGrantingAffix(affixDef);
      const isArmoredBaseAsh =
        baseAsh !== undefined &&
        (baseAsh.archetype === 'armored' || (isFiniteNum(baseAsh.shield) && baseAsh.shield > 0));
      const baseExpDebut = expAshDebutById.get(variant.baseAshlingId) ?? ASHLING_ELITE_DEBUT_TIDE;
      const affixMinTide =
        affixDef !== undefined && isFiniteNum(affixDef.minTide)
          ? affixDef.minTide
          : ASHLING_ELITE_DEBUT_TIDE;
      const minAllowedTide = Math.max(
        affixMinTide,
        isShieldVariantAffix || isArmoredBaseAsh ? 11 : ASHLING_ELITE_DEBUT_TIDE,
        baseExpDebut,
      );
      if (
        !isFiniteNum(variant.debutTide) ||
        !Number.isInteger(variant.debutTide) ||
        variant.debutTide < minAllowedTide ||
        variant.debutTide > EXPECTED_TIDE_COUNT
      ) {
        errors.push(
          `${ctx}: debutTide (${String(variant.debutTide)}) must be an integer in [${minAllowedTide}, ${EXPECTED_TIDE_COUNT}]${(isShieldVariantAffix || isArmoredBaseAsh) && variant.debutTide === 10 ? ' (T10 zero-armored redline)' : ''}`,
        );
      }
      if (variant.affixId === 'scorch-wake' && baseAsh !== undefined && baseAsh.attackRange > 0) {
        errors.push(
          `${ctx}: scorch-wake affix cannot be assigned to ranged ashling "${baseAsh.id}" (attackRange=${baseAsh.attackRange} > 0)`,
        );
      }
    }
  }

  if (bundle.eliteSchedule !== undefined) {
    const scheduledTidesByPair = new Map<string, Set<number>>();
    for (const [tideKey, entries] of Object.entries(bundle.eliteSchedule)) {
      const ctx = `eliteSchedule[${tideKey}]`;
      const tideNum = Number(tideKey);
      if (
        !isFiniteNum(tideNum) ||
        !Number.isInteger(tideNum) ||
        tideNum < ASHLING_ELITE_DEBUT_TIDE ||
        tideNum > EXPECTED_TIDE_COUNT
      ) {
        errors.push(
          `${ctx}: elite schedule tide key must be an integer in [${ASHLING_ELITE_DEBUT_TIDE}, ${EXPECTED_TIDE_COUNT}]`,
        );
        continue;
      }
      if (!Array.isArray(entries)) {
        errors.push(`${ctx}: entries must be an array`);
        continue;
      }
      const resolvedBaseCounts = new Map<string, number>();
      const baseTideForElite = bundle.tides.find((t) => t.tideNumber === tideNum);
      if (baseTideForElite !== undefined) {
        for (const g of baseTideForElite.groups) {
          resolvedBaseCounts.set(g.ashlingId, (resolvedBaseCounts.get(g.ashlingId) ?? 0) + g.count);
        }
        const repRule = bundle.expansionTideReplacements?.[tideNum];
        if (repRule !== undefined) {
          for (const [aid, red] of Object.entries(repRule.reduceCounts ?? {})) {
            if (isFiniteNum(red) && red > 0) {
              resolvedBaseCounts.set(aid, Math.max(0, (resolvedBaseCounts.get(aid) ?? 0) - red));
            }
          }
          for (const g of repRule.addGroups) {
            if (isFiniteNum(g.count) && g.count > 0) {
              resolvedBaseCounts.set(g.ashlingId, (resolvedBaseCounts.get(g.ashlingId) ?? 0) + g.count);
            }
          }
        }
      }
      const replacedCounts = new Map<string, number>();
      for (let ei = 0; ei < entries.length; ei++) {
        const entry = entries[ei];
        if (entry === undefined) continue;
        const ectx = `${ctx}[${ei}:${String(entry.ashlingId)}/${String(entry.affixId)}]`;
        const pairKey = `${entry.ashlingId}/${entry.affixId}`;
        if (!scheduledTidesByPair.has(pairKey)) {
          scheduledTidesByPair.set(pairKey, new Set());
        }
        scheduledTidesByPair.get(pairKey)!.add(tideNum);
        const ashDef = allAshlingsById.get(entry.ashlingId);
        if (ashDef === undefined) {
          errors.push(`${ectx}: unknown ashlingId "${String(entry.ashlingId)}"`);
        } else {
          if (
            tideNum === 10 &&
            (ashDef.archetype === 'armored' || (isFiniteNum(ashDef.shield) && ashDef.shield > 0))
          ) {
            errors.push(
              `${ectx}: Tide 10 zero-armored redline violated by elite ashling "${ashDef.id}" (archetype=${ashDef.archetype}, shield=${ashDef.shield})`,
            );
          }
          const baseExpDebut = expAshDebutById.get(entry.ashlingId);
          if (baseExpDebut !== undefined && tideNum < baseExpDebut) {
            errors.push(
              `${ectx}: scheduled on Tide ${tideNum} < base expansion ashling debutTide ${baseExpDebut}`,
            );
          }
        }
        if (!inList(ASHLING_ELITE_AFFIX_IDS, entry.affixId)) {
          errors.push(`${ectx}: invalid affixId "${String(entry.affixId)}"`);
        } else {
          if (eliteAffixById.size > 0 && !eliteAffixById.has(entry.affixId)) {
            errors.push(`${ectx}: affixId "${entry.affixId}" missing from bundle.eliteAffixes`);
          }
          const affixDef = eliteAffixById.get(entry.affixId);
          const isShieldEntryAffix = entry.affixId === 'bastion' || isShieldGrantingAffix(affixDef);
          if (tideNum === 10 && isShieldEntryAffix) {
            errors.push(
              `${ectx}: shield-granting elite affix "${entry.affixId}" is forbidden on Tide 10 (T10 zero-armored redline)`,
            );
          }
          if (affixDef !== undefined && tideNum < affixDef.minTide) {
            errors.push(`${ectx}: scheduled on Tide ${tideNum} < affix minTide ${affixDef.minTide}`);
          }
          if (entry.affixId === 'scorch-wake' && ashDef !== undefined && ashDef.attackRange > 0) {
            errors.push(
              `${ectx}: scorch-wake elite cannot schedule ranged ashling "${ashDef.id}" (attackRange=${ashDef.attackRange} > 0)`,
            );
          }
          if (bundle.eliteVariants !== undefined) {
            const regVariant = eliteVariantByPair.get(pairKey);
            if (regVariant === undefined) {
              errors.push(
                `${ectx}: unregistered elite pair "${pairKey}" missing from bundle.eliteVariants`,
              );
            } else if (tideNum < regVariant.debutTide) {
              errors.push(
                `${ectx}: scheduled on Tide ${tideNum} < registered variant "${regVariant.id}" debutTide ${regVariant.debutTide}`,
              );
            }
          }
        }
        if (!isFiniteNum(entry.count) || !Number.isInteger(entry.count) || entry.count < 1 || entry.count > 40) {
          errors.push(`${ectx}: count (${String(entry.count)}) must be an integer in [1, 40]`);
        }
        if (!isFiniteNum(entry.startDelaySec) || entry.startDelaySec < 0) {
          errors.push(`${ectx}: startDelaySec (${String(entry.startDelaySec)}) must be >= 0`);
        }
        if (!isFiniteNum(entry.intervalSec) || entry.intervalSec <= 0) {
          errors.push(`${ectx}: intervalSec (${String(entry.intervalSec)}) must be > 0`);
        }
        if (entry.replaceBaseCount !== undefined) {
          if (
            !isFiniteNum(entry.replaceBaseCount) ||
            !Number.isInteger(entry.replaceBaseCount) ||
            entry.replaceBaseCount < 0
          ) {
            errors.push(`${ectx}: replaceBaseCount (${String(entry.replaceBaseCount)}) must be an integer >= 0`);
          } else if (baseTideForElite !== undefined && ashDef !== undefined) {
            const nextReplaced = (replacedCounts.get(entry.ashlingId) ?? 0) + entry.replaceBaseCount;
            replacedCounts.set(entry.ashlingId, nextReplaced);
            const available = resolvedBaseCounts.get(entry.ashlingId) ?? 0;
            if (nextReplaced > available) {
              errors.push(
                `${ectx}: replaceBaseCount cumulative (${nextReplaced}) exceeds available "${entry.ashlingId}" count (${available}) on Tide ${tideNum}`,
              );
            }
          }
        }
      }
    }
    if (bundle.eliteVariants !== undefined) {
      for (const variant of bundle.eliteVariants) {
        if (variant === undefined) continue;
        if (!isFiniteNum(variant.debutTide) || !Number.isInteger(variant.debutTide)) continue;
        const pairKey = `${variant.baseAshlingId}/${variant.affixId}`;
        if (!(scheduledTidesByPair.get(pairKey)?.has(variant.debutTide) ?? false)) {
          errors.push(
            `eliteVariant[${variant.id}]: registered debutTide ${variant.debutTide} has no matching "${pairKey}" entry in bundle.eliteSchedule[${variant.debutTide}]`,
          );
        }
      }
    }
  }

  // [Commit 5Y / R42-BAL-1] Per-tide shield-break heal budget check for armor_break_salvage_surge across live species, replacements, shield-granting elites, and Tidebringers
  const salvagePeakHealByCardId = new Map<string, number>();
  if (Array.isArray(bundle.tides) && bundle.tides.length > 0) {
    const bossByTideNum = new Map<number, TidebringerDef>();
    for (const tb of Array.isArray(bundle.tidebringers) ? bundle.tidebringers : []) {
      if (tb !== undefined && tb !== null && isFiniteNum(tb.tideNumber)) {
        bossByTideNum.set(tb.tideNumber, tb);
      }
    }
    const baseShieldedByTide = new Map<number, number>();
    for (const tide of bundle.tides) {
      if (tide === undefined || tide === null || !isFiniteNum(tide.tideNumber)) continue;
      const counts = new Map<string, number>();
      if (Array.isArray(tide.groups)) {
        for (const g of tide.groups) {
          if (g !== undefined && g !== null && isFiniteNum(g.count) && g.count > 0) {
            counts.set(g.ashlingId, (counts.get(g.ashlingId) ?? 0) + g.count);
          }
        }
      }
      const rep = bundle.expansionTideReplacements?.[tide.tideNumber];
      if (rep !== undefined && rep !== null && typeof rep === 'object') {
        if (rep.reduceCounts !== undefined && rep.reduceCounts !== null && typeof rep.reduceCounts === 'object') {
          for (const [aid, reduceBy] of Object.entries(rep.reduceCounts)) {
            if (isFiniteNum(reduceBy) && reduceBy > 0) {
              counts.set(aid, Math.max(0, (counts.get(aid) ?? 0) - reduceBy));
            }
          }
        }
        if (Array.isArray(rep.addGroups)) {
          for (const ag of rep.addGroups) {
            if (ag !== undefined && ag !== null && isFiniteNum(ag.count) && ag.count > 0) {
              counts.set(ag.ashlingId, (counts.get(ag.ashlingId) ?? 0) + ag.count);
            }
          }
        }
      }
      let shielded = 0;
      for (const [aid, cnt] of counts.entries()) {
        const ash = allAshlingsById.get(aid);
        if (ash !== undefined && isFiniteNum(ash.shield) && ash.shield > 0) {
          shielded += cnt;
        }
      }
      const eliteEntriesRaw = bundle.eliteSchedule?.[tide.tideNumber];
      const eliteEntries = Array.isArray(eliteEntriesRaw) ? eliteEntriesRaw : [];
      const replacedRemainingBySpecies = new Map<string, number>(counts);
      for (const el of eliteEntries) {
        if (el === undefined || el === null || !isFiniteNum(el.count) || el.count <= 0) continue;
        const ash = allAshlingsById.get(el.ashlingId);
        const baseHasShield = ash !== undefined && isFiniteNum(ash.shield) && ash.shield > 0;
        const affixDef = eliteAffixById.get(el.affixId);
        // Live sim (src/sim/ashlings.ts:757-777): shieldMultiplier only scales existing shields; only grantShieldHpRatio > 0 grants shields to unshielded enemies (bastion/fission fallback if eliteAffixes omitted).
        const affixGrantsShieldToUnshielded =
          affixDef !== undefined
            ? isFiniteNum(affixDef.grantShieldHpRatio) && affixDef.grantShieldHpRatio > 0
            : el.affixId === 'bastion' || el.affixId === 'fission';
        const availForSpecies = replacedRemainingBySpecies.get(el.ashlingId) ?? 0;
        const rawReplaced = isFiniteNum(el.replaceBaseCount) && el.replaceBaseCount > 0 ? el.replaceBaseCount : 0;
        const replaced = Math.min(availForSpecies, rawReplaced);
        replacedRemainingBySpecies.set(el.ashlingId, Math.max(0, availForSpecies - replaced));
        if (!baseHasShield && affixGrantsShieldToUnshielded) {
          shielded += el.count;
        } else if (baseHasShield && el.count !== replaced) {
          shielded = Math.max(0, shielded + el.count - replaced);
        }
      }
      const tb = bossByTideNum.get(tide.tideNumber);
      if (tb !== undefined && Array.isArray(tb.phases)) {
        const tbPhases: readonly TidebringerDef['phases'][number][] = tb.phases;
        for (const phase of tbPhases) {
          if (phase === undefined || phase === null) continue;
          if (isFiniteNum(phase.shieldGrantRatio) && phase.shieldGrantRatio > 0) {
            shielded += 1;
          }
          const summonOv = bundle.tidebringerExpansionSummonOverrides?.[tb.id]?.[phase.phaseIndex] ?? phase.summon;
          if (
            summonOv !== undefined &&
            summonOv !== null &&
            isFiniteNum(summonOv.maxTotalSummons) &&
            summonOv.maxTotalSummons > 0
          ) {
            const sumAsh = allAshlingsById.get(summonOv.ashlingId);
            if (sumAsh !== undefined && isFiniteNum(sumAsh.shield) && sumAsh.shield > 0) {
              shielded += summonOv.maxTotalSummons;
            }
          }
        }
      }
      baseShieldedByTide.set(tide.tideNumber, shielded);
    }
    const salvageCards: readonly { readonly id: string; readonly effects: readonly unknown[] }[] = [
      ...bundle.cards
        .filter((c) => c !== undefined && c !== null && Array.isArray(c.ruleHook?.effects))
        .map((c) => ({ id: c.id, effects: c.ruleHook.effects as readonly unknown[] })),
      ...Array.from(expansionCardMap.values())
        .filter((c) => c !== undefined && c !== null && Array.isArray(c.ruleHook?.effects))
        .map((c) => ({ id: c.id, effects: c.ruleHook.effects as readonly unknown[] })),
    ];
    for (const card of salvageCards) {
      for (const rawEff of card.effects) {
        if (rawEff === undefined || rawEff === null || typeof rawEff !== 'object') continue;
        const eff = rawEff as Partial<Extract<CardEffect, { kind: 'armor_break_salvage_surge' }>>;
        if (eff.kind !== 'armor_break_salvage_surge') continue;
        if (!isFiniteNum(eff.hullHealOnBreak) || eff.hullHealOnBreak <= 0) continue;
        const hasExplicitCap = eff.maxHealPerTide !== undefined;
        const validCap =
          hasExplicitCap &&
          isFiniteNum(eff.maxHealPerTide) &&
          Number.isInteger(eff.maxHealPerTide) &&
          eff.maxHealPerTide >= eff.hullHealOnBreak &&
          eff.maxHealPerTide <= 36;
        // Skip duplicate/contradictory monitor warning if maxHealPerTide was supplied with an invalid value (already hard-errored in validateCardEffect).
        if (hasExplicitCap && !validCap) continue;
        let peakUncappedHeal = 0;
        let peakTide = 0;
        for (const [tideNum, baseShielded] of baseShieldedByTide.entries()) {
          const extraArmored =
            isFiniteNum(eff.extraArmoredPerTide) &&
            eff.extraArmoredPerTide > 0 &&
            isFiniteNum(eff.minExtraTide) &&
            tideNum >= eff.minExtraTide
              ? eff.extraArmoredPerTide
              : 0;
          const totalHeal = (baseShielded + extraArmored) * eff.hullHealOnBreak;
          if (totalHeal > peakUncappedHeal) {
            peakUncappedHeal = totalHeal;
            peakTide = tideNum;
          }
        }
        const effectivePeakHeal = validCap
          ? Math.min(peakUncappedHeal, eff.maxHealPerTide as number)
          : peakUncappedHeal;
        // [Commit 6D / 6C-P2-1] Always record evaluated effectivePeakHeal (including 0 on zero-shielded-enemy tide bundles)
        salvagePeakHealByCardId.set(
          card.id,
          Math.max(salvagePeakHealByCardId.get(card.id) ?? 0, effectivePeakHeal),
        );
        if (effectivePeakHeal > 24 + 1e-9) {
          warnings.push(
            `card[${card.id}][armor_break_salvage_surge]: ${validCap ? `capped (${eff.maxHealPerTide})` : 'uncapped'} per-tide shield-break heal reaches +${effectivePeakHeal.toFixed(0)} HP on Tide ${peakTide} (> 24 HP/tide sustain cap; set maxHealPerTide <= 24)`,
          );
        }
      }
    }
  }

  // [Commit 6A / R43-BAL-2 + Commit 6C / R44-1 / R46-5 + Commit 6D / R47-4] Cross-card combat hull-heal & hybrid heal+barrier EHP stacking guards
  {
    interface CombatSustainCard {
      readonly card: { readonly id: string; readonly draftPolicy: UpgradeCardDef['draftPolicy'] };
      readonly healPerTide: number;
      readonly barrierPerTide: number;
      readonly excl: ReadonlySet<string>;
    }
    const combatHealCards: CombatSustainCard[] = [];
    const combatSustainCards: CombatSustainCard[] = [];
    for (const c of allCardsWithEffects) {
      if (c === undefined || c === null || !Array.isArray(c.effects)) continue;
      let healPerTide = 0;
      let barrierPerTide = 0;
      let addedSalvageForCard = false;
      for (const rawEff of c.effects) {
        if (rawEff === undefined || rawEff === null || typeof rawEff !== 'object') continue;
        const rec = rawEff as Record<string, unknown>;
        if (rec.kind === 'hold_fire_field_repair') {
          // [Commit 6E / R49-SYS-1] Fail-closed when maxRepairPerTide is omitted so uncapped #14 cannot slip past combat-heal / hybrid-EHP guards
          if (rec.maxRepairPerTide === undefined) {
            const rps = Number(rec.repairPerSec);
            healPerTide += Math.max(100, isFiniteNum(rps) && rps > 0 ? rps * 20 : 100);
          } else {
            const cap = Number(rec.maxRepairPerTide);
            if (isFiniteNum(cap) && cap > 0) healPerTide += cap;
          }
        } else if (rec.kind === 'weld_drone_bay') {
          const hCap = Number(rec.maxHullRepairPerTide);
          const bCap = Number(rec.maxBarrierPerTide);
          if (isFiniteNum(hCap) && hCap > 0) healPerTide += hCap;
          if (isFiniteNum(bCap) && bCap > 0) barrierPerTide += bCap;
        } else if (rec.kind === 'manual_vent_barrier') {
          const amt = Number(rec.barrierGrant);
          const grants = rec.maxGrantsPerTide === undefined ? 1 : Number(rec.maxGrantsPerTide);
          if (isFiniteNum(amt) && amt > 0 && isFiniteNum(grants) && grants > 0) {
            barrierPerTide += amt * grants;
          }
        } else if (rec.kind === 'aegis_shield_discharge') {
          const start = Number(rec.tideStartShield);
          const forged = rec.maxShieldForgedPerTide === undefined ? 0 : Number(rec.maxShieldForgedPerTide);
          if (isFiniteNum(start) && start > 0) barrierPerTide += start;
          if (isFiniteNum(forged) && forged > 0) barrierPerTide += forged;
        } else if (rec.kind === 'kinetic_bulwark_slam') {
          const start = Number(rec.tideStartShield);
          const rebuild = rec.maxNearKillShieldPerTide === undefined ? 8 : Number(rec.maxNearKillShieldPerTide);
          if (isFiniteNum(start) && start > 0) barrierPerTide += start;
          if (isFiniteNum(rebuild) && rebuild > 0) barrierPerTide += rebuild;
        } else if (rec.kind === 'thermal_shield_capacitor') {
          // [Commit 6E / Batch 4] #54 thermal_shield_capacitor joins hybrid combat-EHP monitor (while #51 slag_plate_converter intentionally does NOT double-count #14/#17 because it intercepts/replaces heals under one maxBarrierPerTide cap)
          const start = Number(rec.tideStartShield);
          const regen = rec.maxBarrierRegenPerTide === undefined ? 0 : Number(rec.maxBarrierRegenPerTide);
          if (isFiniteNum(start) && start > 0) barrierPerTide += start;
          if (isFiniteNum(regen) && regen > 0) barrierPerTide += regen;
        } else if (rec.kind === 'armor_break_salvage_surge' && !addedSalvageForCard) {
          if (salvagePeakHealByCardId.has(c.id)) {
            const computedPeak = salvagePeakHealByCardId.get(c.id)!;
            if (computedPeak > 0) healPerTide += computedPeak;
            addedSalvageForCard = true;
          } else {
            const perBreak = Number(rec.hullHealOnBreak);
            const rawCap = rec.maxHealPerTide === undefined ? undefined : Number(rec.maxHealPerTide);
            if (isFiniteNum(perBreak) && perBreak > 0) {
              if (
                rawCap !== undefined &&
                isFiniteNum(rawCap) &&
                Number.isInteger(rawCap) &&
                rawCap >= perBreak &&
                rawCap <= 36
              ) {
                healPerTide += rawCap;
              } else if (rawCap === undefined) {
                healPerTide += 21 * perBreak;
              }
              addedSalvageForCard = true;
            }
          }
        }
      }
      if (healPerTide > 0 || barrierPerTide > 0) {
        const entry: CombatSustainCard = {
          card: c,
          healPerTide,
          barrierPerTide,
          excl: new Set<string>(
            Array.isArray(c.draftPolicy?.excludedTurrets) ? c.draftPolicy.excludedTurrets : [],
          ),
        };
        combatSustainCards.push(entry);
        if (healPerTide > 0) {
          combatHealCards.push(entry);
        }
      }
    }
    const fmtVal = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));
    for (let i = 0; i < combatHealCards.length; i++) {
      const a = combatHealCards[i]!;
      for (let j = i + 1; j < combatHealCards.length; j++) {
        const b = combatHealCards[j]!;
        if (a.card.id === b.card.id || !canCoDraft(a.card, b.card)) continue;
        if (turretIds.size > 0) {
          let shared = 0;
          for (const tid of turretIds) {
            if (!a.excl.has(tid) && !b.excl.has(tid)) {
              shared += 1;
              break;
            }
          }
          if (shared === 0) continue;
        }
        const combinedHeal = a.healPerTide + b.healPerTide;
        const combinedBarrier = a.barrierPerTide + b.barrierPerTide;
        const combinedEhp = combinedHeal + combinedBarrier;
        if (combinedHeal > 24 + 1e-9) {
          const msg = `cross-card combat hull-heal: ${a.card.id} + ${b.card.id} reaches +${fmtVal(combinedHeal)} HP/tide (> 24 HP/tide sustain cap; combined sustain +${fmtVal(combinedEhp)} combat EHP/tide${combinedBarrier > 0 ? ` incl. +${fmtVal(combinedBarrier)} barrier` : ''})`;
          if (combinedHeal > 36 + 1e-9) {
            errors.push(`${msg} (> 36 HP/tide hard ceiling)`);
          } else {
            warnings.push(msg);
          }
        }
        for (let k = j + 1; k < combatHealCards.length; k++) {
          const c = combatHealCards[k]!;
          if (
            c.card.id === a.card.id ||
            c.card.id === b.card.id ||
            !canCoDraft(a.card, c.card) ||
            !canCoDraft(b.card, c.card)
          ) {
            continue;
          }
          if (turretIds.size > 0) {
            let shared3 = 0;
            for (const tid of turretIds) {
              if (!a.excl.has(tid) && !b.excl.has(tid) && !c.excl.has(tid)) {
                shared3 += 1;
                break;
              }
            }
            if (shared3 === 0) continue;
          }
          const tripleHeal = a.healPerTide + b.healPerTide + c.healPerTide;
          const tripleBarrier = a.barrierPerTide + b.barrierPerTide + c.barrierPerTide;
          const tripleEhp = tripleHeal + tripleBarrier;
          if (tripleHeal > 32 + 1e-9) {
            const msg = `cross-card combat hull-heal (triple): ${a.card.id} + ${b.card.id} + ${c.card.id} reaches +${fmtVal(tripleHeal)} HP/tide (> 32 HP/tide triple sustain cap; combined sustain +${fmtVal(tripleEhp)} combat EHP/tide${tripleBarrier > 0 ? ` incl. +${fmtVal(tripleBarrier)} barrier` : ''})`;
            if (tripleHeal > 48 + 1e-9) {
              errors.push(`${msg} (> 48 HP/tide hard ceiling)`);
            } else {
              warnings.push(msg);
            }
          }
        }
      }
    }
    // [Commit 6D / R47-4] Hybrid combat-EHP monitor across heal (#14/#17/#59) + pure barrier (#16/#49/#50) pairs & triples
    for (let i = 0; i < combatSustainCards.length; i++) {
      const a = combatSustainCards[i]!;
      for (let j = i + 1; j < combatSustainCards.length; j++) {
        const b = combatSustainCards[j]!;
        if (a.card.id === b.card.id || !canCoDraft(a.card, b.card)) continue;
        if (turretIds.size > 0) {
          let shared = 0;
          for (const tid of turretIds) {
            if (!a.excl.has(tid) && !b.excl.has(tid)) {
              shared += 1;
              break;
            }
          }
          if (shared === 0) continue;
        }
        const pairHeal = a.healPerTide + b.healPerTide;
        const pairBarrier = a.barrierPerTide + b.barrierPerTide;
        const pairEhp = pairHeal + pairBarrier;
        const hasPureBarrierCard2 =
          (a.healPerTide === 0 && a.barrierPerTide > 0) || (b.healPerTide === 0 && b.barrierPerTide > 0);
        if (pairHeal > 0 && pairBarrier > 0 && hasPureBarrierCard2 && pairEhp > 60 + 1e-9) {
          const msg = `cross-card combat EHP: ${a.card.id} + ${b.card.id} reaches +${fmtVal(pairEhp)} combat EHP/tide (+${fmtVal(pairHeal)} HP + +${fmtVal(pairBarrier)} barrier > 60 EHP/tide)`;
          if (pairEhp > 110 + 1e-9) {
            errors.push(`${msg} (> 110 EHP/tide hard ceiling)`);
          } else {
            warnings.push(msg);
          }
        }
        for (let k = j + 1; k < combatSustainCards.length; k++) {
          const c = combatSustainCards[k]!;
          if (
            c.card.id === a.card.id ||
            c.card.id === b.card.id ||
            !canCoDraft(a.card, c.card) ||
            !canCoDraft(b.card, c.card)
          ) {
            continue;
          }
          if (turretIds.size > 0) {
            let shared3 = 0;
            for (const tid of turretIds) {
              if (!a.excl.has(tid) && !b.excl.has(tid) && !c.excl.has(tid)) {
                shared3 += 1;
                break;
              }
            }
            if (shared3 === 0) continue;
          }
          const tripleHeal = a.healPerTide + b.healPerTide + c.healPerTide;
          const tripleBarrier = a.barrierPerTide + b.barrierPerTide + c.barrierPerTide;
          const tripleEhp = tripleHeal + tripleBarrier;
          const hasPureBarrierCard3 =
            (a.healPerTide === 0 && a.barrierPerTide > 0) ||
            (b.healPerTide === 0 && b.barrierPerTide > 0) ||
            (c.healPerTide === 0 && c.barrierPerTide > 0);
          if (tripleHeal > 0 && tripleBarrier > 0 && hasPureBarrierCard3 && tripleEhp > 72 + 1e-9) {
            const msg = `cross-card combat EHP (triple): ${a.card.id} + ${b.card.id} + ${c.card.id} reaches +${fmtVal(tripleEhp)} combat EHP/tide (+${fmtVal(tripleHeal)} HP + +${fmtVal(tripleBarrier)} barrier > 72 EHP/tide)`;
            if (tripleEhp > 125 + 1e-9) {
              errors.push(`${msg} (> 125 EHP/tide hard ceiling)`);
            } else {
              warnings.push(msg);
            }
          }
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

export interface StagedExpansionCardsModuleLike {
  readonly EXPANSION_UPGRADE_CARDS: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH3A_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH3B_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH4A_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH4A1_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH4B_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH4B1_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly BATCH4B2_EXPANSION_CARDS?: readonly AnyExpansionUpgradeCardDef[];
  readonly CARD_VISUAL_META_BY_ID: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH3A_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH3B_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH4A_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH4A1_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH4B_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH4B1_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
  readonly BATCH4B2_VISUAL_META_BY_ID?: Readonly<Record<string, CardVisualMeta>>;
}

/**
 * [R27-P1-5 / R28-D1 / Commit 5V R39-SYS-4 / Commit 6E Batch 4]
 * Collects live EXPANSION_UPGRADE_CARDS plus any staged Batch 3A/3B/4A/4A1/4B/4B1/4B2 expansion cards & visual meta
 * deduped by ID (live promoted definitions always take precedence over staged copies).
 */
export function collectStagedExpansionBundle(cardsExp: StagedExpansionCardsModuleLike): {
  readonly expansionCards: readonly AnyExpansionUpgradeCardDef[];
  readonly cardVisualMeta: Readonly<Record<string, CardVisualMeta>>;
} {
  const expCardSeen = new Set(cardsExp.EXPANSION_UPGRADE_CARDS.map((c) => c.id));
  const combinedExpansionCards: AnyExpansionUpgradeCardDef[] = [...cardsExp.EXPANSION_UPGRADE_CARDS];
  for (const c of [
    ...(cardsExp.BATCH3A_EXPANSION_CARDS ?? []),
    ...(cardsExp.BATCH3B_EXPANSION_CARDS ?? []),
    ...(cardsExp.BATCH4A_EXPANSION_CARDS ?? []),
    ...(cardsExp.BATCH4A1_EXPANSION_CARDS ?? []),
    ...(cardsExp.BATCH4B_EXPANSION_CARDS ?? []),
    ...(cardsExp.BATCH4B1_EXPANSION_CARDS ?? []),
    ...(cardsExp.BATCH4B2_EXPANSION_CARDS ?? []),
  ]) {
    if (!expCardSeen.has(c.id)) {
      expCardSeen.add(c.id);
      combinedExpansionCards.push(c);
    }
  }
  const combinedVisualMeta: Readonly<Record<string, CardVisualMeta>> = {
    ...(cardsExp.BATCH4B2_VISUAL_META_BY_ID ?? {}),
    ...(cardsExp.BATCH4B1_VISUAL_META_BY_ID ?? {}),
    ...(cardsExp.BATCH4B_VISUAL_META_BY_ID ?? {}),
    ...(cardsExp.BATCH4A1_VISUAL_META_BY_ID ?? {}),
    ...(cardsExp.BATCH4A_VISUAL_META_BY_ID ?? {}),
    ...(cardsExp.BATCH3B_VISUAL_META_BY_ID ?? {}),
    ...(cardsExp.BATCH3A_VISUAL_META_BY_ID ?? {}),
    ...cardsExp.CARD_VISUAL_META_BY_ID,
  };
  return {
    expansionCards: combinedExpansionCards,
    cardVisualMeta: combinedVisualMeta,
  };
}

async function runCli(): Promise<void> {
  const [data, tidebringersData, cardsExp, ashlingsExp] = await Promise.all([
    import('../../src/data/index.ts'),
    import('../../src/data/tidebringers.ts'),
    import('../../src/data/cardsExpansion.ts'),
    import('../../src/data/ashlingsExpansion.ts'),
  ]);
  const { expansionCards: combinedExpansionCards, cardVisualMeta: combinedVisualMeta } =
    collectStagedExpansionBundle(cardsExp);
  const result = validateGameData({
    turrets: data.TURRETS,
    cards: data.UPGRADE_CARDS,
    ashlings: data.ASHLINGS,
    tides: data.TIDES,
    tunings: data.FIELD_TUNINGS,
    tidebringers: data.TIDEBRINGERS,
    expansionCards: combinedExpansionCards,
    cardVisualMeta: combinedVisualMeta,
    expansionAshlings: ashlingsExp.EXPANSION_ASHLINGS,
    ashlingDebutByTide: ashlingsExp.ASHLING_DEBUT_BY_TIDE,
    expansionTideReplacements: ashlingsExp.EXPANSION_TIDE_REPLACEMENTS,
    tidebringerExpansionSummonOverrides: tidebringersData.TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
    eliteAffixes: ashlingsExp.ASHLING_ELITE_AFFIXES,
    eliteVariants: ashlingsExp.EXPANSION_ELITE_VARIANTS,
    eliteSchedule: ashlingsExp.EXPANSION_ELITE_SCHEDULE,
  });

  console.log(
    `[ashtide:validate] turrets=${data.TURRETS.length} cards=${data.UPGRADE_CARDS.length}+${combinedExpansionCards.length} tunings=${data.FIELD_TUNINGS.length} ashlings=${data.ASHLINGS.length}+${ashlingsExp.EXPANSION_ASHLINGS.length} eliteAffixes=${ashlingsExp.ASHLING_ELITE_AFFIXES.length} eliteVariants=${ashlingsExp.EXPANSION_ELITE_VARIANTS.length} tidebringers=${data.TIDEBRINGERS.length} tides=${data.TIDES.length}`,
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
