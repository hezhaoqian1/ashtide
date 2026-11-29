import type { AsherSpec, TurretSpec, WorldBounds } from './types.ts';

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
export const TOP_ENGAGE_Y = 74;
export const BOSS_ENGAGE_Y = 148;
export const BOSS_ENTRANCE_SPEED_MULT = 1.9;
export const BOSS_WARNING_LEAD_TICKS = 120;
export const BOSS_CORRIDOR_HALF_WIDTH = 95;
export const BOSS_COLOSSAL_RADIUS_SCALE = 1.54;
export const BOSS_MIN_COLOSSAL_RADIUS = 44;
export const MIN_MOVING_ASHER_SPEED = 4;

export const BASE_HIT_FLASH_MS = 80;
export const HIT_FLASH_HARDNESS_FACTOR = 0.55;
export const ARMOR_MITIGATION_SCALE = 50;
export const ARMOR_HARDNESS_SCALE = 25;
export const SHIELD_HARDNESS_BONUS = 0.65;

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
  coolRate: 34,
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
