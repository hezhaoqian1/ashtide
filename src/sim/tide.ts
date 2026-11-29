import {
  ARMOR_HARDNESS_SCALE,
  BASE_HIT_FLASH_MS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_INTERMISSION_TICKS,
  HIT_FLASH_HARDNESS_FACTOR,
  SHIELD_HARDNESS_BONUS,
} from './constants.ts';
import { nextRange } from './rng.ts';
import type {
  Asher,
  AsherSpec,
  PendingSpawn,
  SimEvent,
  SimState,
  TideConfig,
  TideProvider,
  TideState,
} from './types.ts';

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

export function sanitizeFinite(
  value: number,
  fallback: number,
  min: number,
  max?: number,
): number {
  const safe = Number.isFinite(value) ? value : fallback;
  const lowered = safe < min ? min : safe;
  if (max !== undefined && lowered > max) {
    return max;
  }
  return lowered;
}

export function computeHardness(armor: number, shield: number): number {
  const safeArmor = sanitizeFinite(armor, 0, 0, 1_000_000);
  const safeShield = sanitizeFinite(shield, 0, 0, 1_000_000_000);
  const armorHardness =
    safeArmor > 0 ? safeArmor / (safeArmor + ARMOR_HARDNESS_SCALE) : 0;
  const shieldHardness = safeShield > 0 ? SHIELD_HARDNESS_BONUS : 0;
  return clamp(1 - (1 - armorHardness) * (1 - shieldHardness), 0, 1);
}

export function computeHitFlashMs(hardness: number): number {
  const clamped = sanitizeFinite(hardness, 0, 0, 1);
  return Math.round(BASE_HIT_FLASH_MS * (1 - clamped * HIT_FLASH_HARDNESS_FACTOR));
}

export function getDefaultTideConfig(tideNumber: number): TideConfig {
  const tide = Math.max(1, Math.trunc(tideNumber));
  const count = Math.round(7 + tide * 2.5);
  const spawnIntervalTicks = Math.max(24, Math.round(68 - (tide - 1) * 2.2));
  const hpScale = 1 + (tide - 1) * 0.14;
  const speedScale = 1 + Math.min(0.45, (tide - 1) * 0.025);

  const spec: AsherSpec =
    tide === 1
      ? DEFAULT_ASHER_SPEC
      : {
          ...DEFAULT_ASHER_SPEC,
          maxHp: Math.round(DEFAULT_ASHER_SPEC.maxHp * hpScale),
          speed: Number((DEFAULT_ASHER_SPEC.speed * speedScale).toFixed(2)),
          reward: DEFAULT_ASHER_SPEC.reward + Math.floor((tide - 1) * 1.5),
        };

  return {
    tide,
    name: `第 ${tide} 潮`,
    isBossTide: tide % 5 === 0,
    intermissionTicks: DEFAULT_INTERMISSION_TICKS,
    groups: [
      {
        spec,
        count,
        spawnIntervalTicks,
        startDelayTicks: 16,
      },
    ],
  };
}

export function buildTideState(config: TideConfig): TideState {
  const indexed: Array<{
    readonly spawnAtTick: number;
    readonly order: number;
    readonly spec: AsherSpec;
    readonly laneX: number | null;
  }> = [];

  let order = 0;
  for (let g = 0; g < config.groups.length; g += 1) {
    const group = config.groups[g]!;
    const delay = Math.trunc(sanitizeFinite(group.startDelayTicks ?? 0, 0, 0, 1_000_000));
    const interval = Math.trunc(sanitizeFinite(group.spawnIntervalTicks, 1, 1, 1_000_000));
    const count = Math.trunc(sanitizeFinite(group.count, 0, 0, 10_000));
    for (let i = 0; i < count; i += 1) {
      const laneX =
        group.laneX && group.laneX.length > 0
          ? group.laneX[i % group.laneX.length]!
          : null;
      indexed.push({
        spawnAtTick: delay + i * interval,
        order,
        spec: group.spec,
        laneX,
      });
      order += 1;
    }
  }

  indexed.sort((a, b) =>
    a.spawnAtTick !== b.spawnAtTick
      ? a.spawnAtTick - b.spawnAtTick
      : a.order - b.order,
  );

  const pendingSpawns: PendingSpawn[] = indexed.map((entry) => ({
    spawnAtTick: entry.spawnAtTick,
    spec: entry.spec,
    laneX: entry.laneX,
  }));

  return {
    tide: config.tide,
    name: config.name,
    isBossTide: config.isBossTide,
    totalToSpawn: pendingSpawns.length,
    spawnedCount: 0,
    killedInTide: 0,
    breachedInTide: 0,
    intermissionTicksLeft: 0,
    intermissionDurationTicks: Math.trunc(
      sanitizeFinite(config.intermissionTicks, 0, 0, 1_000_000),
    ),
    tideTick: 0,
    pendingSpawns,
  };
}

export function updateTideProgress(state: SimState): void {
  const ts = state.tideState;
  if (ts.totalToSpawn <= 0) {
    state.tideProgress = 1;
    return;
  }
  const resolved = ts.killedInTide + ts.breachedInTide;
  state.tideProgress = clamp(resolved / ts.totalToSpawn, 0, 1);
}

export function spawnAsherFromSpec(
  state: SimState,
  spec: AsherSpec,
  laneX: number | null,
  events: SimEvent[],
): Asher {
  const radius = sanitizeFinite(spec.radius, DEFAULT_ASHER_SPEC.radius, 1, 200);
  const maxHp = sanitizeFinite(spec.maxHp, DEFAULT_ASHER_SPEC.maxHp, 1, 1_000_000_000);
  const maxShield = sanitizeFinite(spec.maxShield, 0, 0, 1_000_000_000);
  const armor = sanitizeFinite(spec.armor, 0, 0, 1_000_000);
  const speed = sanitizeFinite(spec.speed, DEFAULT_ASHER_SPEC.speed, 0, 5_000);
  const contactDamage = sanitizeFinite(spec.contactDamage, 0, 0, 1_000_000);
  const reward = Math.trunc(sanitizeFinite(spec.reward, 0, 0, 1_000_000));

  const minX = state.world.roadLeft + radius;
  const maxX = state.world.roadRight - radius;
  const x =
    laneX !== null && Number.isFinite(laneX)
      ? clamp(laneX, minX, maxX)
      : nextRange(state, minX, maxX);
  const y = -radius;

  const id = state.nextEntityId;
  state.nextEntityId += 1;

  const isBoss = Boolean(spec.isBoss);
  const formIndex = Math.trunc(sanitizeFinite(spec.formIndex ?? 0, 0, 0, 100));
  const hardness = computeHardness(armor, maxShield);

  const asher: Asher = {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: speed,
    radius,
    hp: maxHp,
    maxHp,
    shield: maxShield,
    maxShield,
    armor,
    hardness,
    speed,
    contactDamage,
    reward,
    isBoss,
    formIndex,
    hitFlashMs: 0,
  };

  state.ashers.push(asher);

  if (isBoss) {
    events.push({
      type: 'boss_spawn',
      tick: state.tick,
      bossId: asher.id,
      name: asher.name,
      formIndex: asher.formIndex,
      x: asher.x,
      y: asher.y,
    });
  }

  return asher;
}

export function beginTide(
  state: SimState,
  tideNumber: number,
  events: SimEvent[],
  tideProvider: TideProvider = getDefaultTideConfig,
): void {
  const config = tideProvider(tideNumber);
  state.tide = config.tide;
  state.tideState = buildTideState(config);
  state.tideProgress = state.tideState.totalToSpawn === 0 ? 1 : 0;
  state.phase = 'combat';

  events.push({
    type: 'tide_start',
    tick: state.tick,
    tide: state.tide,
    totalTides: state.totalTides,
    isBossTide: state.tideState.isBossTide,
  });
}

export function stepTideSpawner(
  state: SimState,
  events: SimEvent[],
  tideProvider: TideProvider = getDefaultTideConfig,
): void {
  if (state.phase === 'intermission') {
    state.tideState.intermissionTicksLeft -= 1;
    if (state.tideState.intermissionTicksLeft <= 0) {
      beginTide(state, state.tide + 1, events, tideProvider);
    }
    return;
  }

  if (state.phase !== 'combat') {
    return;
  }

  const ts = state.tideState;
  const currentTideTick = ts.tideTick;

  let spawnIndex = 0;
  while (
    spawnIndex < ts.pendingSpawns.length &&
    ts.pendingSpawns[spawnIndex]!.spawnAtTick <= currentTideTick
  ) {
    const entry = ts.pendingSpawns[spawnIndex]!;
    spawnAsherFromSpec(state, entry.spec, entry.laneX, events);
    ts.spawnedCount += 1;
    spawnIndex += 1;
  }

  ts.tideTick = currentTideTick + 1;

  if (spawnIndex > 0) {
    ts.pendingSpawns.splice(0, spawnIndex);
  }

  updateTideProgress(state);

  if (ts.pendingSpawns.length === 0 && state.ashers.length === 0) {
    state.tideProgress = 1;
    events.push({
      type: 'tide_clear',
      tick: state.tick,
      tide: state.tide,
    });

    if (state.tide >= state.totalTides) {
      state.phase = 'victory';
      state.summary = {
        outcome: 'victory',
        finalTide: state.tide,
        kills: state.kills,
        score: state.score,
        scrap: state.scrap,
        elapsedMs: state.elapsedMs,
      };
      events.push({
        type: 'run_end',
        tick: state.tick,
        outcome: 'victory',
        finalTide: state.tide,
        kills: state.kills,
        score: state.score,
      });
    } else if (ts.intermissionDurationTicks > 0) {
      state.phase = 'intermission';
      ts.intermissionTicksLeft = ts.intermissionDurationTicks;
    } else {
      beginTide(state, state.tide + 1, events, tideProvider);
    }
  }
}
