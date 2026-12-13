import {
  HEAT_MAX,
  RECOIL_TIERS,
  TURRET_DELIVERIES,
  type RecoilTier,
  type TurretDef,
  type TurretDelivery,
} from '../data/types.ts';
import {
  DEFAULT_TIDE_CLEAR_REPAIR,
  DEFAULT_TURRET_SPEC,
  MIN_OVERHEAT_COOL_RATE,
} from './constants.ts';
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
const MIN_FIRE_RATE = 0.01;
const MAX_FIRE_RATE = 1_000;
const MAX_DAMAGE = MAX_ADAPTED_STAT;
const MAX_CRIT_MULTIPLIER = 100;
const MIN_PROJECTILE_SPEED = 1;
const MAX_PROJECTILE_SPEED = 100_000;
const MAX_SPREAD_DEG = 180;
const MAX_SPREAD_RAD = Math.PI / 2;
const MAX_PROJECTILE_COUNT = 64;
const MAX_PIERCE = 1_000;
const MAX_HEAT_PER_SHOT = MAX_ADAPTED_STAT;
const MAX_COOL_RATE = MAX_ADAPTED_STAT;
const MAX_OVERHEAT_COOL_RATE = MAX_ADAPTED_STAT;
const MIN_POSITIVE_STAT = 0.01;
const DEFAULT_TURRET_DELIVERY: TurretDelivery = DEFAULT_TURRET_SPEC.delivery ?? 'rapid_stream';
const DEFAULT_RECOIL_TIER: RecoilTier = DEFAULT_TURRET_SPEC.feel?.recoilTier ?? 'medium';
const MAX_KNOCKBACK = 10_000;
const MAX_RANGE = 100_000;
const MAX_PIERCE_DAMAGE_RAMP = 100;
const MAX_FUSE_SEC = 60;
const MAX_BLAST_RADIUS = 10_000;
const MAX_RETURN_DAMAGE_MULT = 100;
const MAX_BURN_DPS = MAX_ADAPTED_STAT;
const MAX_BURN_DURATION_SEC = 120;
const MAX_HITSTOP_MS = 1_000;
const MAX_HULL_HP = MAX_ADAPTED_STAT;
const MAX_CLEAR_HEAL_AMOUNT = MAX_ADAPTED_STAT;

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

function scaleAndRound2(
  base: number,
  bonusRatio: number,
  max: number,
  minPositive = 0,
): number {
  if (base <= 0) {
    return 0;
  }
  if (base >= max) {
    return max;
  }
  const scaled = base * (1 + bonusRatio);
  if (!Number.isFinite(scaled) || scaled >= max) {
    return max;
  }
  return Math.min(max, Math.max(minPositive, round2(scaled)));
}

function sanitizeTurretDelivery(value: unknown): TurretDelivery {
  for (let i = 0; i < TURRET_DELIVERIES.length; i += 1) {
    if (TURRET_DELIVERIES[i] === value) {
      return TURRET_DELIVERIES[i]!;
    }
  }
  return DEFAULT_TURRET_DELIVERY;
}

function sanitizeRecoilTier(value: unknown): RecoilTier {
  for (let i = 0; i < RECOIL_TIERS.length; i += 1) {
    if (RECOIL_TIERS[i] === value) {
      return RECOIL_TIERS[i]!;
    }
  }
  return DEFAULT_RECOIL_TIER;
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
    default: {
      const _exhaustive: never = delivery;
      void _exhaustive;
      return DEFAULT_TURRET_SPEC.projectileRadius;
    }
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
    MAX_HEAT_PER_SHOT,
    sanitizeNonNegativeFinite(def.stats.heatPerShot, DEFAULT_TURRET_SPEC.heatPerShot),
  );
  const baseSpeed = Math.min(
    MAX_ADAPTED_STAT,
    sanitizeNonNegativeFinite(def.stats.projectileSpeed, DEFAULT_TURRET_SPEC.projectileSpeed),
  );
  const baseSpreadDeg = Math.min(MAX_SPREAD_DEG, sanitizeNonNegativeFinite(def.stats.spreadDeg, 0));
  const baseHeatSpreadDeg = Math.min(
    MAX_SPREAD_DEG,
    sanitizeNonNegativeFinite(def.stats.heatSpreadDeg, 0),
  );
  const basePierce = Number.isFinite(def.stats.pierce) ? Math.trunc(def.stats.pierce) : 1;
  const baseCount = Number.isFinite(def.stats.projectileCount)
    ? Math.min(MAX_PROJECTILE_COUNT, Math.max(1, Math.trunc(def.stats.projectileCount)))
    : 1;
  const lockSec = sanitizeNonNegativeFinite(def.stats.overheatLockSec, 0);
  let overheatCoolRate = DEFAULT_TURRET_SPEC.overheatCoolRate;
  if (lockSec > 0) {
    const rawRate = (HEAT_MAX * (1 - unlockRatio)) / lockSec;
    overheatCoolRate =
      !Number.isFinite(rawRate) || rawRate >= MAX_OVERHEAT_COOL_RATE
        ? MAX_OVERHEAT_COOL_RATE
        : Math.max(MIN_OVERHEAT_COOL_RATE, Math.min(MAX_OVERHEAT_COOL_RATE, round2(rawRate)));
  }

  const critChance = Math.min(1, sanitizeNonNegativeFinite(def.stats.critChance, 0));
  const critMultiplier = Math.min(
    MAX_CRIT_MULTIPLIER,
    Math.max(
      1,
      sanitizeNonNegativeFinite(def.stats.critMultiplier, DEFAULT_TURRET_SPEC.critMultiplier),
    ),
  );

  const knockback = Math.min(MAX_KNOCKBACK, sanitizeNonNegativeFinite(def.stats.knockback, 0));
  const range = Math.min(MAX_RANGE, sanitizeNonNegativeFinite(def.stats.range, 0));
  const optimalRangeMax = Math.min(
    MAX_RANGE,
    sanitizeNonNegativeFinite(def.stats.optimalRangeMax, range),
  );
  const farRangeDamageMult = Math.min(
    1,
    sanitizeNonNegativeFinite(def.stats.farRangeDamageMult, 1),
  );
  const pierceDamageRamp = Math.min(
    MAX_PIERCE_DAMAGE_RAMP,
    sanitizeNonNegativeFinite(def.stats.pierceDamageRamp, 0),
  );
  const pierceArmorShredRamp = Math.min(
    1,
    sanitizeNonNegativeFinite(def.stats.pierceArmorShredRamp, 0),
  );
  const fuseSec = Math.min(MAX_FUSE_SEC, sanitizeNonNegativeFinite(def.stats.fuseSec, 0));
  const blastRadius = Math.min(
    MAX_BLAST_RADIUS,
    sanitizeNonNegativeFinite(def.stats.blastRadius, 0),
  );
  const returnDamageMult = Math.min(
    MAX_RETURN_DAMAGE_MULT,
    sanitizeNonNegativeFinite(def.stats.returnDamageMult, 0),
  );
  const baseBurnDps = sanitizeNonNegativeFinite(def.stats.burnDps, 0);
  const burnDurationSec = Math.min(
    MAX_BURN_DURATION_SEC,
    sanitizeNonNegativeFinite(def.stats.burnDurationSec, 0),
  );
  const rawFeel =
    def.feel !== null && typeof def.feel === 'object' && !Array.isArray(def.feel)
      ? def.feel
      : undefined;
  const hitstopMs = Math.min(MAX_HITSTOP_MS, sanitizeNonNegativeFinite(rawFeel?.hitstopMs, 40));
  const delivery = sanitizeTurretDelivery(def.delivery);
  const recoilTier = sanitizeRecoilTier(rawFeel?.recoilTier);

  return {
    id: def.id,
    name: def.name,
    fireRate:
      baseFireRate > 0
        ? Math.min(MAX_FIRE_RATE, Math.max(MIN_FIRE_RATE, baseFireRate))
        : DEFAULT_TURRET_SPEC.fireRate,
    damage: scaleAndRound2(baseDamage, damageBonus, MAX_DAMAGE, MIN_POSITIVE_STAT),
    critChance,
    critMultiplier,
    projectileSpeed:
      baseSpeed > 0
        ? Math.min(MAX_PROJECTILE_SPEED, Math.max(MIN_PROJECTILE_SPEED, baseSpeed))
        : DEFAULT_TURRET_SPEC.projectileSpeed,
    projectileRadius: resolveProjectileRadius(delivery),
    spreadRad: Math.min(MAX_SPREAD_RAD, (baseSpreadDeg * Math.PI) / 180 / 2),
    projectileCount: baseCount,
    pierce: Math.min(MAX_PIERCE, Math.max(0, basePierce - 1)),
    maxHeat: HEAT_MAX,
    heatPerShot: baseHeatPerShot,
    coolRate: scaleAndRound2(baseCool, coolBonus, MAX_COOL_RATE, MIN_POSITIVE_STAT),
    overheatCoolRate,
    overheatUnlockRatio: unlockRatio,
    delivery,
    knockback,
    heatSpreadRad: Math.min(MAX_SPREAD_RAD, (baseHeatSpreadDeg * Math.PI) / 180 / 2),
    range,
    optimalRangeMax,
    farRangeDamageMult,
    pierceDamageRamp,
    pierceArmorShredRamp,
    fuseSec,
    blastRadius,
    returnDamageMult,
    burnDps:
      baseBurnDps > 0
        ? scaleAndRound2(baseBurnDps, damageBonus, MAX_BURN_DPS, MIN_POSITIVE_STAT)
        : 0,
    burnDurationSec,
    feel: {
      hitstopMs,
      recoilTier,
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
  const maxHpBonus = Math.min(MAX_HULL_HP, sanitizeNonNegativeFinite(bonuses?.maxHpBonus, 0));
  const baseMaxHp = Math.min(MAX_HULL_HP, sanitizeNonNegativeFinite(def.hull.maxHp, 100));
  const baseClearRepair = Math.min(
    MAX_CLEAR_HEAL_AMOUNT + DEFAULT_TIDE_CLEAR_REPAIR,
    sanitizeNonNegativeFinite(def.hull.tideClearRepair, DEFAULT_TIDE_CLEAR_REPAIR),
  );
  const baseArmorShred = Math.min(1, sanitizeNonNegativeFinite(def.stats.armorShred, 0));

  return {
    turretSpec: turretDefToSimSpec(def, bonuses),
    maxHp: Math.min(
      MAX_HULL_HP,
      Math.max(1, Math.round(Math.min(MAX_HULL_HP, baseMaxHp) + Math.min(MAX_HULL_HP, maxHpBonus))),
    ),
    clearHealAmount: Math.min(
      MAX_CLEAR_HEAL_AMOUNT,
      Math.max(
        0,
        Math.round(
          Math.min(MAX_CLEAR_HEAL_AMOUNT + DEFAULT_TIDE_CLEAR_REPAIR, baseClearRepair) -
            DEFAULT_TIDE_CLEAR_REPAIR,
        ),
      ),
    ),
    baseArmorShred,
  };
}
