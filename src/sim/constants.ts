import type {
  Asher,
  AsherSpec,
  ThrottleTier,
  ThrottleTierSpec,
  TurretSpec,
  WorldBounds,
} from './types.ts';

export const TICK_RATE = 60;
export const FIXED_DT = 1 / TICK_RATE;
export const FIXED_DT_MS = 1000 / TICK_RATE;

export const WORLD_WIDTH = 540;
export const WORLD_HEIGHT = 960;
export const ROAD_LEFT = 50;
export const ROAD_RIGHT = 490;
export const DEFENSE_LINE_Y = 820;

export const DEFAULT_WORLD_BOUNDS: WorldBounds = {
  width: WORLD_WIDTH,
  height: WORLD_HEIGHT,
  roadLeft: ROAD_LEFT,
  roadRight: ROAD_RIGHT,
  defenseLineY: DEFENSE_LINE_Y,
};

export const TURRET_X = 270;
export const TURRET_Y = 860;
export const TURRET_MUZZLE_LENGTH = 34;

export const MIN_AIM_ANGLE = -Math.PI + 0.16;
export const MAX_AIM_ANGLE = -0.16;
export const DEFAULT_AIM_ANGLE = -Math.PI / 2;
export const AIM_Y_MIN_OFFSET = 16;

export const DEFAULT_MAX_TIDES = 20;
export const DEFAULT_MAX_HP = 100;
export const DEFAULT_INTERMISSION_TICKS = 150;
export const POST_CLEAR_PAUSE_TICKS = 36;
export const DEFAULT_TIDE_CLEAR_REPAIR = 10;
export const ROAD_TO_WORLD_SCALE = 0.75;
export const RICOCHET_SEARCH_SCALE = 1.15;
export const INTERMISSION_COOL_MULTIPLIER = 1.6;
export const PROJECTILE_DESPAWN_MARGIN = 64;
export const BLADE_MAX_FLANK_ARC = 24;
export const TOP_ENGAGE_Y = 74;
export const BOSS_ENGAGE_Y = 148;
export const BOSS_ENTRANCE_SPEED_MULT = 1.9;
export const MIN_BOSS_ENTRANCE_SPEED = 42;
export const BOSS_WARNING_LEAD_TICKS = 120;
export const BOSS_CORRIDOR_HALF_WIDTH = 95;
export const BOSS_COLOSSAL_RADIUS_SCALE = 1.54;
export const BOSS_MIN_COLOSSAL_RADIUS = 44;
export const MIN_MOVING_ASHER_SPEED = 4;
export const ASHER_SEPARATION_RATIO = 0.98;

export const BASE_HIT_FLASH_MS = 80;
export const HIT_FLASH_HARDNESS_FACTOR = 0.55;
export const ARMOR_MITIGATION_SCALE = 50;
export const ARMOR_HARDNESS_SCALE = 25;
export const SHIELD_HARDNESS_BONUS = 0.65;

export const DEFAULT_THROTTLE_TIER: ThrottleTier = 1;
export const REDLINE_MIN_RATIO = 0.7;
export const REDLINE_MAX_RATIO = 0.9;
export const REDLINE_DAMAGE_BONUS = 0.45;
export const MIN_OVERHEAT_COOL_RATE = 0.01;
/** Single source of truth for #20 mutual_fragility_pact leaky-bucket heat refund cap & per-kill clamp (heat/sec). */
export const MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC = 0.75;
export const MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX = MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC;

/**
 * Provisional 4-tier Net-Heat throttle table (continuous passive cooling while firing).
 * Designed so Tier 0 (省热) has net heat/s <= 0 across all turrets for infinite fire,
 * while Tier 3 (超频) climbs to redline/overheat in ~1.6–2.5s.
 * Overrideable via getThrottleTierSpec(tier, customTable) once tide-sys posts per-turret tables.
 */
export const THROTTLE_TIERS: readonly [
  ThrottleTierSpec,
  ThrottleTierSpec,
  ThrottleTierSpec,
  ThrottleTierSpec,
] = [
  {
    tier: 0,
    id: 'cool',
    label: '省热',
    fireRateMult: 0.65,
    heatPerShotMult: 0.45,
  },
  {
    tier: 1,
    id: 'standard',
    label: '标准',
    fireRateMult: 1.0,
    heatPerShotMult: 1.0,
  },
  {
    tier: 2,
    id: 'rapid',
    label: '急射',
    fireRateMult: 1.28,
    heatPerShotMult: 1.2,
  },
  {
    tier: 3,
    id: 'overclock',
    label: '超频',
    fireRateMult: 1.55,
    heatPerShotMult: 1.9,
  },
] as const;

export function clampThrottleTier(tier: number): ThrottleTier {
  if (!Number.isFinite(tier)) {
    return DEFAULT_THROTTLE_TIER;
  }
  const truncated = Math.trunc(tier);
  if (truncated <= 0) {
    return 0;
  }
  if (truncated === 1) {
    return 1;
  }
  if (truncated === 2) {
    return 2;
  }
  return 3;
}

export function getThrottleTierSpec(
  tier: ThrottleTier,
  table: readonly ThrottleTierSpec[] = THROTTLE_TIERS,
): ThrottleTierSpec {
  const clamped = clampThrottleTier(tier);
  return table[clamped] ?? THROTTLE_TIERS[clamped];
}

export function isInRedlineZone(
  heat: number,
  maxHeat: number,
  overheated: boolean,
  minRatio = REDLINE_MIN_RATIO,
  maxRatio = REDLINE_MAX_RATIO,
): boolean {
  if (overheated || !Number.isFinite(maxHeat) || maxHeat <= 0 || !Number.isFinite(heat)) {
    return false;
  }
  const ratio = heat / maxHeat;
  return ratio >= minRatio - 1e-9 && ratio <= maxRatio + 1e-9;
}

export function computeNetHeatPerSec(
  spec: Pick<TurretSpec, 'fireRate' | 'heatPerShot' | 'coolRate'>,
  tier: ThrottleTier,
  table: readonly ThrottleTierSpec[] = THROTTLE_TIERS,
): number {
  const tierSpec = getThrottleTierSpec(tier, table);
  const grossHeatPerSec =
    Math.max(0, spec.fireRate) *
    tierSpec.fireRateMult *
    Math.max(0, spec.heatPerShot) *
    tierSpec.heatPerShotMult;
  return grossHeatPerSec - Math.max(0, spec.coolRate);
}

export const DEFAULT_TURRET_SPEC: TurretSpec = {
  id: 'autocannon',
  name: '连发机炮',
  fireRate: 7.5,
  damage: 24,
  critChance: 0.18,
  critMultiplier: 2.0,
  projectileSpeed: 940,
  projectileRadius: 5,
  spreadRad: 0.035,
  projectileCount: 1,
  pierce: 0,
  maxHeat: 100,
  heatPerShot: 2.8,
  coolRate: 16,
  overheatCoolRate: 46,
  overheatUnlockRatio: 0.25,
};

export const DEFAULT_ASHER_SPEC: AsherSpec = {
  id: 'ash_crawler',
  name: '蠕行灰者',
  archetype: 'crawler',
  maxHp: 60,
  maxShield: 0,
  armor: 0,
  speed: 58,
  radius: 17,
  contactDamage: 12,
  reward: 10,
};

const pendingBossArrivalIdsScratch: number[] = [];
let pendingBossArrivalCount = 0;

export function isBossPendingPhase1ArrivalSync(
  asher: { readonly isBoss: boolean; readonly id?: number },
): boolean {
  if (!asher.isBoss || pendingBossArrivalCount === 0 || asher.id === undefined) {
    return false;
  }
  for (let i = 0; i < pendingBossArrivalCount; i += 1) {
    if (pendingBossArrivalIdsScratch[i] === asher.id) {
      return true;
    }
  }
  return false;
}

export function recordPendingBossArrivalId(id: number): void {
  for (let i = 0; i < pendingBossArrivalCount; i += 1) {
    if (pendingBossArrivalIdsScratch[i] === id) {
      return;
    }
  }
  pendingBossArrivalIdsScratch[pendingBossArrivalCount] = id;
  pendingBossArrivalCount += 1;
}

export function hasPendingBossArrivalIds(): boolean {
  return pendingBossArrivalCount > 0;
}

export function clearPendingBossArrivalIds(): void {
  pendingBossArrivalCount = 0;
}

export const FLARE_SKITTER_POUNCE_MIN_Y = 600;
export const FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR = 0.6;
export const FLARE_SKITTER_POUNCE_BASE_SPEED_MULT = 1.05;
export const FLARE_SKITTER_POUNCE_SPEED_MULT = 1.35;

/**
 * Pure stateless predicate for `#10 flare-skitter` (and E3 `flare-skitter-surge`) red-zone pounce:
 * active strictly for non-Boss self-destruct units once `y >= FLARE_SKITTER_POUNCE_MIN_Y` (600).
 */
export function isFlareSkitterPounceActive(
  asher: Pick<Asher, 'isBoss' | 'selfDestructOnAttack' | 'y'>,
): boolean {
  return (
    !asher.isBoss &&
    asher.selfDestructOnAttack === true &&
    Number.isFinite(asher.y) &&
    asher.y >= FLARE_SKITTER_POUNCE_MIN_Y
  );
}

/**
 * Resolves effective knockback & soft-control resist including `#10 flare-skitter` red-zone `0.60` floor.
 * Lives in leaf `constants.ts` (and re-exported by `engine.ts`) so `engine.ts` and `cardsExpansion.ts`
 * share one SSOT without circular ESM initialization.
 */
export function resolveEffectiveKnockbackResist(
  asher: Pick<Asher, 'kbResist' | 'isBoss' | 'selfDestructOnAttack' | 'y'>,
): number {
  const raw = asher.kbResist ?? 0;
  const baseResist = Number.isFinite(raw) ? (raw < 0 ? 0 : raw > 1 ? 1 : raw) : 0;
  return isFlareSkitterPounceActive(asher)
    ? Math.max(baseResist, FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR)
    : baseResist;
}

/**
 * Progressive red-zone fuse-ignition sprint multiplier for `#10 flare-skitter` (and E3 surge):
 * `1.00×` while `y < 600`, then accelerates smoothly from `1.05×` at `y = 600` to `1.35×` peak at `defenseLineY`.
 * Lives in leaf `constants.ts` (and re-exported by `engine.ts`) so `engine.ts` and `cardsExpansion.ts`
 * share one SSOT without circular ESM initialization.
 */
export function computeFlareSkitterPounceSpeedMult(
  asher: Pick<Asher, 'isBoss' | 'selfDestructOnAttack' | 'y'>,
  defenseLineY: number,
): number {
  if (!isFlareSkitterPounceActive(asher)) {
    return 1;
  }
  const safeLineY = Number.isFinite(defenseLineY) ? defenseLineY : DEFAULT_WORLD_BOUNDS.defenseLineY;
  const span = Math.max(1, safeLineY - FLARE_SKITTER_POUNCE_MIN_Y);
  const rawProgress = (asher.y - FLARE_SKITTER_POUNCE_MIN_Y) / span;
  const progress = rawProgress < 0 ? 0 : rawProgress > 1 ? 1 : rawProgress;
  return (
    FLARE_SKITTER_POUNCE_BASE_SPEED_MULT +
    (FLARE_SKITTER_POUNCE_SPEED_MULT - FLARE_SKITTER_POUNCE_BASE_SPEED_MULT) * progress
  );
}

/**
 * Minimum effective movement speed multiplier retained by a Tidebringer Boss while executing an
 * active `lunge_surge` (`surgeTicksLeft > 0`), preventing soft slows (snare/quench/slag-bleed)
 * from stalling a completed surge telegraph. Shared SSOT in leaf `constants.ts` for `engine.ts`
 * and `tidebringer.ts`.
 */
export const BOSS_SURGE_SNARE_FLOOR_MULT = 0.9;

export const MAX_JOINT_CARD_SHIELD_DAMAGE_MULT = 1.7;
export const MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT = 1.65;
export const MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS = 0.4;
export const MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT = 2.25;
export const MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS = 0.3;
export const MIN_COLD_BORE_GEARSHIFT_HEAT_MULT = 0.85;

/**
 * Computes the exclusive heat floor (in raw heat units) strictly above `#07 cold_bore_burst`'s
 * cold-bore threshold (`shotHeatPct <= coldThreshold + 1e-6`), preserved across `round4` rounding
 * so `#02 kill_heat_vent` and `#32 choke_bore_sabot` heat refunds can never pull turret heat
 * from above the threshold down into the `#07` cold-bore band. Returns `0` when `#07` is inactive.
 * Lives in leaf `constants.ts` so `engine.ts` and `cardsExpansion.ts` share one SSOT.
 */
export function resolveColdBoreHeatFloor(
  coldBoreColdThreshold: number,
  maxHeat: number,
): number {
  if (
    !Number.isFinite(coldBoreColdThreshold) ||
    !(coldBoreColdThreshold > 0) ||
    !Number.isFinite(maxHeat) ||
    !(maxHeat > 0)
  ) {
    return 0;
  }
  const clampedThreshold = coldBoreColdThreshold > 100 ? 100 : coldBoreColdThreshold;
  const rawThresholdHeat = (maxHeat * clampedThreshold) / 100;
  const eps = Math.max(1e-4, (maxHeat * 2e-6) / 100);
  const floorHeat = rawThresholdHeat + eps;
  return floorHeat > maxHeat ? maxHeat : floorHeat;
}

export function isBossLungeSurging(
  asher: Pick<Asher, 'isBoss' | 'surgeTicksLeft'>,
): boolean {
  const ticks = asher.surgeTicksLeft;
  return asher.isBoss === true && ticks !== undefined && Number.isFinite(ticks) && ticks > 0;
}

/**
 * Pop-clears a reusable scratch array while preserving V8's PACKED_ELEMENTS backing capacity
 * across ticks and immediately releasing every element reference (zero GC retention).
 */
export function clearScratchArray<T>(arr: T[]): void {
  while (arr.length > 0) {
    arr.pop();
  }
}
