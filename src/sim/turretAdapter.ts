import { HEAT_MAX, type TurretDef, type TurretDelivery } from '../data/types.ts';
import { DEFAULT_TIDE_CLEAR_REPAIR, DEFAULT_TURRET_SPEC } from './constants.ts';
import type { CreateSimOptions, TurretSpec } from './types.ts';

export interface TurretSpecBonuses {
  readonly damageBonusRatio?: number;
  readonly coolRateBonusRatio?: number;
}

export interface TurretAdapterBonuses extends TurretSpecBonuses {
  readonly maxHpBonus?: number;
}

export interface AdaptedTurretSimOptions
  extends Pick<CreateSimOptions, 'turretSpec' | 'maxHp' | 'clearHealAmount' | 'baseArmorShred'> {
  readonly turretSpec: TurretSpec;
  readonly maxHp: number;
  readonly clearHealAmount: number;
  readonly baseArmorShred: number;
}

const MAX_ADAPTED_STAT = 1_000_000;

function round2(value: number, fallback = 0): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  const clamped = Math.min(MAX_ADAPTED_STAT, Math.max(-MAX_ADAPTED_STAT, value));
  const rounded = Number(clamped.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

function sanitizeNonNegativeFinite(value: number | undefined, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return value === 0 ? 0 : value;
}

function resolveProjectileRadius(delivery: TurretDelivery): number {
  switch (delivery) {
    case 'pierce_slug':
      return 6;
    case 'rapid_stream':
      return DEFAULT_TURRET_SPEC.projectileRadius;
    case 'delayed_mortar':
      return 7;
    case 'breach_scatter':
      return 4.5;
    case 'escalating_lance':
      return 4.5;
    case 'returning_blade':
      return 7.5;
  }
}

/**
 * Converts a canonical `tide-sys` `TurretDef` into a deterministic `src/sim` `TurretSpec`,
 * preserving all data-layer semantics:
 * - `pierce`: `def.stats.pierce` is total hits including the initial impact (1 = no extra pierce),
 *   so `TurretSpec.pierce = Math.max(0, Math.trunc(def.stats.pierce) - 1)`.
 * - `spreadRad`: half-angle in radians `(def.stats.spreadDeg * Math.PI) / 180 / 2`.
 * - `coolRate`: scaled by `1 + coolRateBonusRatio` and rounded to 2 decimals.
 * - `overheatCoolRate`: derived so cooling from `HEAT_MAX` to `overheatUnlockRatio * HEAT_MAX`
 *   matches `def.stats.overheatLockSec`.
 * - `damage`: scaled by `1 + damageBonusRatio` and rounded to 2 decimals.
 */
export function turretDefToSimSpec(
  def: TurretDef,
  bonuses?: TurretSpecBonuses,
): TurretSpec {
  const damageBonus = sanitizeNonNegativeFinite(bonuses?.damageBonusRatio, 0);
  const coolBonus = sanitizeNonNegativeFinite(bonuses?.coolRateBonusRatio, 0);
  const unlockRatio = DEFAULT_TURRET_SPEC.overheatUnlockRatio;

  const baseDamage = sanitizeNonNegativeFinite(def.stats.damage, DEFAULT_TURRET_SPEC.damage);
  const baseFireRate = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.fireRate, DEFAULT_TURRET_SPEC.fireRate),
  );
  const baseCool = sanitizeNonNegativeFinite(def.stats.coolPerSec, DEFAULT_TURRET_SPEC.coolRate);
  const baseHeatPerShot = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.heatPerShot, DEFAULT_TURRET_SPEC.heatPerShot),
  );
  const baseSpeed = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.projectileSpeed, DEFAULT_TURRET_SPEC.projectileSpeed),
  );
  const baseSpreadDeg = Math.min(360, sanitizeNonNegativeFinite(def.stats.spreadDeg, 0));
  const baseHeatSpreadDeg = Math.min(360, sanitizeNonNegativeFinite(def.stats.heatSpreadDeg, 0));
  const basePierce = Number.isFinite(def.stats.pierce)
    ? Math.min(1_001, Math.trunc(def.stats.pierce))
    : 1;
  const baseCount = Number.isFinite(def.stats.projectileCount)
    ? Math.min(64, Math.max(1, Math.trunc(def.stats.projectileCount)))
    : 1;
  const lockSec = sanitizeNonNegativeFinite(def.stats.overheatLockSec, 0);
  const overheatCoolRate =
    lockSec > 0
      ? round2((HEAT_MAX * (1 - unlockRatio)) / lockSec, MAX_ADAPTED_STAT)
      : DEFAULT_TURRET_SPEC.overheatCoolRate;

  const critChance = Math.min(1, sanitizeNonNegativeFinite(def.stats.critChance, 0));
  const critMultiplier = Math.min(
    MAX_ADAPTED_STAT,
    Math.max(
      1,
      sanitizeNonNegativeFinite(def.stats.critMultiplier, DEFAULT_TURRET_SPEC.critMultiplier),
    ),
  );

  const knockback = Math.min(MAX_ADAPTED_STAT, sanitizeNonNegativeFinite(def.stats.knockback, 0));
  const range = Math.min(MAX_ADAPTED_STAT, sanitizeNonNegativeFinite(def.stats.range, 0));
  const optimalRangeMax = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.optimalRangeMax, range),
  );
  const farRangeDamageMult = Math.min(
    1,
    sanitizeNonNegativeFinite(def.stats.farRangeDamageMult, 1),
  );
  const pierceDamageRamp = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.pierceDamageRamp, 0),
  );
  const pierceArmorShredRamp = Math.min(
    1,
    sanitizeNonNegativeFinite(def.stats.pierceArmorShredRamp, 0),
  );
  const fuseSec = Math.min(MAX_ADAPTED_STAT, sanitizeNonNegativeFinite(def.stats.fuseSec, 0));
  const blastRadius = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.blastRadius, 0),
  );
  const returnDamageMult = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.returnDamageMult, 0),
  );
  const baseBurnDps = sanitizeNonNegativeFinite(def.stats.burnDps, 0);
  const burnDurationSec = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.burnDurationSec, 0),
  );
  const hitstopMs = Math.min(MAX_ADAPTED_STAT, sanitizeNonNegativeFinite(def.feel.hitstopMs, 40));

  return {
    id: def.id,
    name: def.name,
    fireRate: baseFireRate > 0 ? baseFireRate : DEFAULT_TURRET_SPEC.fireRate,
    damage: round2(baseDamage * (1 + damageBonus), MAX_ADAPTED_STAT),
    critChance,
    critMultiplier,
    projectileSpeed: baseSpeed > 0 ? baseSpeed : DEFAULT_TURRET_SPEC.projectileSpeed,
    projectileRadius: resolveProjectileRadius(def.delivery),
    spreadRad: (baseSpreadDeg * Math.PI) / 180 / 2,
    projectileCount: baseCount,
    pierce: Math.max(0, basePierce - 1),
    maxHeat: HEAT_MAX,
    heatPerShot: baseHeatPerShot,
    coolRate: round2(baseCool * (1 + coolBonus), MAX_ADAPTED_STAT),
    overheatCoolRate,
    overheatUnlockRatio: unlockRatio,
    delivery: def.delivery,
    knockback,
    heatSpreadRad: (baseHeatSpreadDeg * Math.PI) / 180 / 2,
    range,
    optimalRangeMax,
    farRangeDamageMult,
    pierceDamageRamp,
    pierceArmorShredRamp,
    fuseSec,
    blastRadius,
    returnDamageMult,
    burnDps: baseBurnDps > 0 ? round2(baseBurnDps * (1 + damageBonus), MAX_ADAPTED_STAT) : 0,
    burnDurationSec,
    feel: {
      hitstopMs,
      recoilTier: def.feel.recoilTier,
    },
  };
}

/**
 * Builds the turret-derived subset of `CreateSimOptions` (`turretSpec`, `maxHp`, `clearHealAmount`,
 * `baseArmorShred`) from a `TurretDef` and optional meta bonuses.
 * Note: `src/sim` adds `state.clearHealAmount` on top of `DEFAULT_TIDE_CLEAR_REPAIR` (10),
 * so `clearHealAmount = Math.max(0, def.hull.tideClearRepair - DEFAULT_TIDE_CLEAR_REPAIR)`.
 */
export function turretDefToCreateSimOptions(
  def: TurretDef,
  bonuses?: TurretAdapterBonuses,
): AdaptedTurretSimOptions {
  const maxHpBonus = sanitizeNonNegativeFinite(bonuses?.maxHpBonus, 0);
  const baseMaxHp = sanitizeNonNegativeFinite(def.hull.maxHp, 100);
  const baseClearRepair = sanitizeNonNegativeFinite(
    def.hull.tideClearRepair,
    DEFAULT_TIDE_CLEAR_REPAIR,
  );
  const baseArmorShred = Math.min(1, sanitizeNonNegativeFinite(def.stats.armorShred, 0));

  return {
    turretSpec: turretDefToSimSpec(def, bonuses),
    maxHp: Math.min(
      MAX_ADAPTED_STAT,
      Math.max(1, Math.round(Math.min(MAX_ADAPTED_STAT, baseMaxHp) + Math.min(MAX_ADAPTED_STAT, maxHpBonus))),
    ),
    clearHealAmount: Math.min(
      MAX_ADAPTED_STAT,
      Math.max(0, Math.round(Math.min(MAX_ADAPTED_STAT + DEFAULT_TIDE_CLEAR_REPAIR, baseClearRepair) - DEFAULT_TIDE_CLEAR_REPAIR)),
    ),
    baseArmorShred,
  };
}
