import {
  BOSS_MIN_COLOSSAL_RADIUS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
} from './constants.ts';
import { createSimState } from './engine.ts';
import { nextRange } from './rng.ts';
import {
  ARMORED_ASHER_SPEC,
  SPRINTER_ASHER_SPEC,
  makeWardenSpec,
  spawnAsherFromSpec,
} from './tide.ts';
import type { AsherSpec, SimEvent, SimInput, SimState, TideConfig } from './types.ts';
import { applyUpgradeCard } from './upgrades.ts';

export const DEFAULT_STRESS_ASHER_COUNT = 200;
const MAX_STRESS_WARDENS = 2;

const STRESS_CRAWLER_SPEC: AsherSpec = {
  ...DEFAULT_ASHER_SPEC,
  maxHp: 240,
  speed: 52,
  radius: 17,
};

const STRESS_SPRINTER_SPEC: AsherSpec = {
  ...SPRINTER_ASHER_SPEC,
  maxHp: 130,
  speed: 82,
  radius: 14,
};

const STRESS_ARMORED_SPEC: AsherSpec = {
  ...ARMORED_ASHER_SPEC,
  maxHp: 220,
  maxShield: 90,
  armor: 28,
  speed: 40,
  radius: 20,
};

const STRESS_WARDEN_SPEC: AsherSpec = {
  ...makeWardenSpec(10),
  tidebringerId: undefined,
  escortAuraRadius: 0,
  escortDamageReduction: 0,
  stopRange: 0,
  maxHp: 900,
  maxShield: 240,
  armor: 30,
  speed: 28,
  radius: BOSS_MIN_COLOSSAL_RADIUS,
  isBoss: true,
  formIndex: 1,
};

function createEndlessStressTide(tide: number): TideConfig {
  return {
    tide,
    name: `压测第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        spec: STRESS_CRAWLER_SPEC,
        count: 1,
        spawnIntervalTicks: 1_000_000,
        startDelayTicks: 1_000_000,
        laneX: [270],
      },
    ],
  };
}

function countLiveWardens(state: SimState): number {
  let count = 0;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i];
    if (a && a.hp > 0 && (a.isBoss || a.archetype === 'warden')) {
      count += 1;
    }
  }
  return count;
}

function pickStressAsherSpec(slotIndex: number, liveWardens: number): AsherSpec {
  if (liveWardens < MAX_STRESS_WARDENS && slotIndex % 95 === 47) {
    return STRESS_WARDEN_SPEC;
  }
  const bucket = slotIndex % 20;
  if (bucket < 9) {
    return STRESS_CRAWLER_SPEC;
  }
  if (bucket < 15) {
    return STRESS_SPRINTER_SPEC;
  }
  return STRESS_ARMORED_SPEC;
}

export function createStressSimState(
  seed: number,
  targetAsherCount = DEFAULT_STRESS_ASHER_COUNT,
): SimState {
  const safeCount = Math.max(1, Math.min(500, Math.trunc(Number.isFinite(targetAsherCount) ? targetAsherCount : DEFAULT_STRESS_ASHER_COUNT)));

  const state = createSimState(seed, {
    totalTides: 99,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: createEndlessStressTide,
    turretSpec: {
      ...DEFAULT_TURRET_SPEC,
      fireRate: 24,
      damage: 54,
      critChance: 0.28,
      critMultiplier: 2.0,
      projectileSpeed: 600,
      projectileRadius: 5,
      spreadRad: 0.34,
      projectileCount: 2,
      pierce: 4,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 60,
    },
  });

  // Apply real rule-changing ballistic upgrades (trifurcate -> 6 projectiles/volley, ricochet -> bouncing bolts)
  applyUpgradeCard(state, 'ballistics-trifurcate-prism');
  applyUpgradeCard(state, 'ballistics-ricochet-edge');
  state.cardMods.ricochetBounces = 2;

  // Populate initial mixed horde evenly across the visible engageable highway
  const minY = TOP_ENGAGE_Y + 24;
  const maxY = DEFENSE_LINE_Y - 76;
  const cols = 10;
  const rows = Math.max(1, Math.ceil(safeCount / cols));
  const roadInnerLeft = ROAD_LEFT + 24;
  const roadInnerRight = ROAD_RIGHT - 24;
  const colSpan = (roadInnerRight - roadInnerLeft) / Math.max(1, cols - 1);
  const rowSpan = (maxY - minY) / Math.max(1, rows - 1);

  let liveWardens = 0;
  const initSpawnEvents: SimEvent[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const spec = pickStressAsherSpec(i, liveWardens);
    if (spec.isBoss) {
      liveWardens += 1;
    }
    const row = Math.floor(i / cols);
    const col = i % cols;
    const staggerX = (row % 2) * (colSpan * 0.35);
    const jitterX = nextRange(state, -8, 8);
    const jitterY = nextRange(state, -6, 6);
    const minX = state.world.roadLeft + spec.radius;
    const maxX = state.world.roadRight - spec.radius;
    const rawX = roadInnerLeft + col * colSpan + staggerX + jitterX;
    const laneX = rawX < minX ? minX : rawX > maxX ? maxX : rawX;
    const asher = spawnAsherFromSpec(state, spec, laneX, initSpawnEvents);
    const rawY = minY + row * rowSpan + jitterY;
    asher.y = rawY < minY ? minY : rawY > maxY ? maxY : rawY;
    if (asher.isBoss) {
      asher.entranceComplete = true;
      asher.vy = asher.speed;
    }
  }

  state.tideState.totalToSpawn = safeCount;
  state.tideState.spawnedCount = safeCount;
  return state;
}

export function replenishStressAshers(
  state: SimState,
  targetAsherCount = DEFAULT_STRESS_ASHER_COUNT,
): number {
  const safeCount = Math.max(1, Math.min(500, Math.trunc(Number.isFinite(targetAsherCount) ? targetAsherCount : DEFAULT_STRESS_ASHER_COUNT)));

  if (state.hp < state.maxHp) {
    state.hp = state.maxHp;
  }
  if (state.phase !== 'combat') {
    state.phase = 'combat';
  }

  const deficit = safeCount - state.ashers.length;
  if (deficit <= 0) {
    return 0;
  }

  let liveWardens = countLiveWardens(state);
  const silentEvents: SimEvent[] = [];
  const spawnTopY = TOP_ENGAGE_Y + 18;

  for (let i = 0; i < deficit; i += 1) {
    const slotIndex = state.nextEntityId + i;
    const spec = pickStressAsherSpec(slotIndex, liveWardens);
    if (spec.isBoss) {
      liveWardens += 1;
    }
    const minX = state.world.roadLeft + spec.radius;
    const maxX = state.world.roadRight - spec.radius;
    const laneX = nextRange(state, minX, maxX);
    const asher = spawnAsherFromSpec(state, spec, laneX, silentEvents);
    asher.y = spawnTopY + nextRange(state, 0, 64);
    if (asher.isBoss) {
      asher.entranceComplete = true;
      asher.vy = asher.speed;
    }
  }

  return deficit;
}

export function stressAimForTick(tick: number): SimInput {
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.44;
  return {
    aimX: roadMid + Math.sin(tick * 0.045) * sweepSpan,
    aimY: 260 + Math.cos(tick * 0.023) * 140,
    holdFire: true,
  };
}
