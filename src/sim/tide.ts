import { ASHLING_BY_ID } from '../data/enemies.ts';
import { TIDEBRINGER_BY_ID, TIDEBRINGER_BY_TIDE } from '../data/tidebringers.ts';
import { TIDES } from '../data/tides.ts';
import type { FieldTuningDef, TidebringerDef, UpgradeCardDef } from '../data/types.ts';
import {
  ARMOR_HARDNESS_SCALE,
  BASE_HIT_FLASH_MS,
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_ENTRANCE_SPEED_MULT,
  BOSS_WARNING_LEAD_TICKS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_INTERMISSION_TICKS,
  DEFAULT_TIDE_CLEAR_REPAIR,
  HIT_FLASH_HARDNESS_FACTOR,
  MIN_MOVING_ASHER_SPEED,
  POST_CLEAR_PAUSE_TICKS,
  ROAD_TO_WORLD_SCALE,
  SHIELD_HARDNESS_BONUS,
  TICK_RATE,
} from './constants.ts';
import { nextRange } from './rng.ts';
import {
  resolveDraftOfferKind,
  rollFieldTuningChoices,
  rollUpgradeChoices,
} from './upgrades.ts';
import type {
  Asher,
  AsherSpec,
  PendingSpawn,
  SimEvent,
  SimState,
  TideConfig,
  TideProvider,
  TideSpawnGroup,
  TideState,
} from './types.ts';

export const HIGHWAY_LANES: readonly number[] = [105, 188, 270, 352, 435];

const BOSS_SPAWN_SHIFT_HALF_WIDTH = 60;

export function isBossEntering(
  asher: Pick<Asher, 'isBoss' | 'entranceComplete' | 'y'>,
): boolean {
  return asher.isBoss && asher.entranceComplete !== true && asher.y < BOSS_ENGAGE_Y;
}

export function isBossCorridorActive(
  state: Pick<SimState, 'tideState' | 'ashers'>,
): boolean {
  if (
    state.tideState.bossWarningTicksLeft > 0 ||
    state.tideState.bossWarningName.length > 0
  ) {
    return true;
  }
  for (let i = 0; i < state.ashers.length; i += 1) {
    const asher = state.ashers[i]!;
    if (asher.hp > 0 && isBossEntering(asher)) {
      return true;
    }
  }
  return false;
}

export const SPRINTER_ASHER_SPEC: AsherSpec = {
  id: 'ash_sprinter',
  name: '疾冲灰者',
  archetype: 'sprinter',
  maxHp: 36,
  maxShield: 0,
  armor: 0,
  speed: 96,
  radius: 14,
  contactDamage: 10,
  reward: 12,
};

export const ARMORED_ASHER_SPEC: AsherSpec = {
  id: 'ash_armored',
  name: '覆甲灰者',
  archetype: 'armored',
  maxHp: 105,
  maxShield: 45,
  armor: 24,
  speed: 44,
  radius: 20,
  contactDamage: 18,
  reward: 20,
};

const WARDEN_NAMES = [
  '裂灰执潮者',
  '焦铁执潮者',
  '蚀骨执潮者',
  '烬渊执潮者',
] as const;

export function getTideHpScale(tideNumber: number): number {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 1, 1, 1_000)));
  for (let i = 0; i < TIDES.length; i += 1) {
    const entry = TIDES[i]!;
    if (entry.tideNumber === tide) {
      return sanitizeFinite(entry.hpScale, 1, 0.1, 100);
    }
  }
  return 1;
}

export function makeTidebringerSpec(def: TidebringerDef, hpScale = 1): AsherSpec {
  const safeScale = sanitizeFinite(hpScale, 1, 0.1, 100);
  const phase1 = def.phases[0];
  const maxHp = Math.max(1, Math.round(def.baseHp * safeScale));
  const maxShield =
    phase1.shieldGrantRatio > 0 ? Math.round(maxHp * phase1.shieldGrantRatio) : 0;
  const radius = Number((def.bodyRadius * ROAD_TO_WORLD_SCALE).toFixed(4));
  const stopRange =
    phase1.stopRange > 0 ? Number((phase1.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4)) : 0;
  const escortAuraRadius =
    phase1.pressure?.kind === 'escort_bulwark'
      ? Number((phase1.pressure.auraRadius * ROAD_TO_WORLD_SCALE).toFixed(4))
      : 0;
  const escortDamageReduction =
    phase1.pressure?.kind === 'escort_bulwark' ? phase1.pressure.escortDamageReduction : 0;

  return {
    id: def.id,
    name: def.name,
    archetype: 'warden',
    maxHp,
    maxShield,
    armor: 0,
    speed: phase1.speed,
    radius,
    contactDamage: def.contactDamage,
    reward: def.reward,
    isBoss: true,
    formIndex: phase1.phaseIndex,
    tidebringerId: def.id,
    hardness: phase1.armorHardness,
    shieldDamageReduction: phase1.shieldDamageReduction,
    kbResist: phase1.knockbackResist,
    stopRange,
    escortAuraRadius,
    escortDamageReduction,
  };
}

export function makeSummonedAsherSpec(ashlingId: string, hpScale = 1): AsherSpec {
  const safeScale = sanitizeFinite(hpScale, 1, 0.1, 100);
  const def = ASHLING_BY_ID[ashlingId];
  if (!def) {
    return {
      ...SPRINTER_ASHER_SPEC,
      id: ashlingId,
      maxHp: Math.max(1, Math.round(24 * safeScale)),
      radius: 12,
      reward: 5,
    };
  }

  const maxHp = Math.max(1, Math.round(def.hp * safeScale));
  const maxShield = def.shield > 0 ? Math.round(def.shield * safeScale) : 0;
  const radius =
    def.id === 'ash-mite'
      ? 12
      : def.archetype === 'sprinter'
        ? 14
        : def.archetype === 'armored'
          ? 20
          : 17;
  const reward = Math.max(4, Math.round(def.threatWeight * 12));

  return {
    id: def.id,
    name: def.name,
    archetype: def.archetype,
    maxHp,
    maxShield,
    armor: 0,
    speed: def.speed,
    radius,
    contactDamage: def.contactDamage,
    reward,
    hardness: def.armorHardness,
    shieldDamageReduction: def.shieldDamageReduction,
    kbResist: def.knockbackResist,
    stopRange:
      def.attackRange > 0 ? Number((def.attackRange * ROAD_TO_WORLD_SCALE).toFixed(4)) : 0,
  };
}

export function makeWardenSpec(tideNumber: number): AsherSpec {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 5, 1, 1_000)));
  const tidebringerDef = TIDEBRINGER_BY_TIDE[tide];
  if (tidebringerDef !== undefined) {
    return makeTidebringerSpec(tidebringerDef, getTideHpScale(tide));
  }

  const formIndex = Math.max(1, Math.min(4, Math.floor(tide / 5)));
  const extraTides = Math.max(0, tide - 5);
  const name = WARDEN_NAMES[formIndex - 1] ?? WARDEN_NAMES[WARDEN_NAMES.length - 1]!;

  return {
    id: `ash_warden_${formIndex}`,
    name,
    archetype: 'warden',
    maxHp: Math.round(420 + (formIndex - 1) * 280 + extraTides * 24),
    maxShield: Math.round(140 + (formIndex - 1) * 110),
    armor: Math.round(28 + (formIndex - 1) * 12),
    speed: Number((32 + (formIndex - 1) * 3.5).toFixed(2)),
    radius: 28,
    contactDamage: 35,
    reward: 65 + (formIndex - 1) * 35,
    isBoss: true,
    formIndex,
  };
}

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
  const clamped = max !== undefined && lowered > max ? max : lowered;
  return clamped === 0 ? 0 : clamped;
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

function scaleAsherSpec(spec: AsherSpec, tide: number): AsherSpec {
  if (tide <= 1) {
    return spec;
  }
  const hpScale = 1 + (tide - 1) * 0.14;
  const shieldScale = 1 + (tide - 1) * 0.12;
  const speedScale = 1 + Math.min(0.42, (tide - 1) * 0.022);

  return {
    ...spec,
    maxHp: Math.round(spec.maxHp * hpScale),
    maxShield: spec.maxShield > 0 ? Math.round(spec.maxShield * shieldScale) : 0,
    speed: Number((spec.speed * speedScale).toFixed(2)),
    reward: spec.reward + Math.floor((tide - 1) * 1.5),
  };
}

function rotateLanes(offset: number): readonly number[] {
  const len = HIGHWAY_LANES.length;
  const start = ((offset % len) + len) % len;
  const lanes: number[] = [];
  for (let i = 0; i < len; i += 1) {
    lanes.push(HIGHWAY_LANES[(start + i) % len]!);
  }
  return lanes;
}

const TIDE_1_LANES: readonly number[] = [
  HIGHWAY_LANES[2]!,
  HIGHWAY_LANES[1]!,
  HIGHWAY_LANES[3]!,
  HIGHWAY_LANES[0]!,
  HIGHWAY_LANES[4]!,
  HIGHWAY_LANES[2]!,
  HIGHWAY_LANES[1]!,
  HIGHWAY_LANES[3]!,
];

export function getDefaultTideConfig(tideNumber: number): TideConfig {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 1, 1, 1_000)));
  const isBossTide = tide % 5 === 0;
  const crawlerSpec = scaleAsherSpec(DEFAULT_ASHER_SPEC, tide);
  const sprinterSpec = scaleAsherSpec(SPRINTER_ASHER_SPEC, tide);
  const armoredSpec = scaleAsherSpec(ARMORED_ASHER_SPEC, tide);

  let groups: TideSpawnGroup[];

  if (tide === 1) {
    groups = [
      {
        spec: DEFAULT_ASHER_SPEC,
        count: 8,
        spawnIntervalTicks: 44,
        startDelayTicks: 16,
        laneX: TIDE_1_LANES,
      },
    ];
  } else if (tide === 2) {
    groups = [
      {
        spec: crawlerSpec,
        count: 7,
        spawnIntervalTicks: 46,
        startDelayTicks: 16,
        laneX: [
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[3]!,
          HIGHWAY_LANES[2]!,
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[4]!,
        ],
      },
      {
        spec: sprinterSpec,
        count: 4,
        spawnIntervalTicks: 64,
        startDelayTicks: 90,
        laneX: [
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[3]!,
        ],
      },
    ];
  } else if (tide === 3) {
    groups = [
      {
        spec: crawlerSpec,
        count: 7,
        spawnIntervalTicks: 46,
        startDelayTicks: 16,
        laneX: [
          HIGHWAY_LANES[2]!,
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[3]!,
        ],
      },
      {
        spec: sprinterSpec,
        count: 5,
        spawnIntervalTicks: 58,
        startDelayTicks: 72,
        laneX: [
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[3]!,
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[2]!,
        ],
      },
      {
        spec: armoredSpec,
        count: 2,
        spawnIntervalTicks: 130,
        startDelayTicks: 110,
        laneX: [HIGHWAY_LANES[1]!, HIGHWAY_LANES[3]!],
      },
    ];
  } else if (tide === 4) {
    groups = [
      {
        spec: crawlerSpec,
        count: 8,
        spawnIntervalTicks: 42,
        startDelayTicks: 16,
        laneX: [
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[2]!,
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[3]!,
        ],
      },
      {
        spec: sprinterSpec,
        count: 6,
        spawnIntervalTicks: 50,
        startDelayTicks: 56,
        laneX: [
          HIGHWAY_LANES[3]!,
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[2]!,
        ],
      },
      {
        spec: armoredSpec,
        count: 3,
        spawnIntervalTicks: 105,
        startDelayTicks: 95,
        laneX: [HIGHWAY_LANES[2]!, HIGHWAY_LANES[0]!, HIGHWAY_LANES[4]!],
      },
    ];
  } else if (isBossTide) {
    const tidebringerDef = TIDEBRINGER_BY_TIDE[tide];
    const wardenDelayTicks =
      tidebringerDef !== undefined
        ? Math.max(0, Math.round(tidebringerDef.spawnDelaySec * TICK_RATE))
        : 90;
    groups = [
      {
        spec: crawlerSpec,
        count: Math.min(14, 5 + Math.floor(tide * 0.6)),
        spawnIntervalTicks: Math.max(28, 46 - tide),
        startDelayTicks: 18,
        laneX: [
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[1]!,
          HIGHWAY_LANES[3]!,
        ],
      },
      {
        spec: sprinterSpec,
        count: Math.min(10, 3 + Math.floor(tide * 0.4)),
        spawnIntervalTicks: Math.max(34, 58 - tide),
        startDelayTicks: 84,
        laneX: [
          HIGHWAY_LANES[4]!,
          HIGHWAY_LANES[0]!,
          HIGHWAY_LANES[3]!,
          HIGHWAY_LANES[1]!,
        ],
      },
      {
        spec: armoredSpec,
        count: Math.min(6, 1 + Math.floor(tide / 5)),
        spawnIntervalTicks: 120,
        startDelayTicks: 120,
        laneX: [HIGHWAY_LANES[1]!, HIGHWAY_LANES[3]!],
      },
      {
        spec: makeWardenSpec(tide),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: wardenDelayTicks,
        laneX: [HIGHWAY_LANES[2]!],
      },
    ];
  } else {
    groups = [
      {
        spec: crawlerSpec,
        count: Math.min(20, Math.round(6 + tide * 0.85)),
        spawnIntervalTicks: Math.max(24, Math.round(46 - (tide - 1) * 1.4)),
        startDelayTicks: 16,
        laneX: rotateLanes(tide),
      },
      {
        spec: sprinterSpec,
        count: Math.min(14, Math.round(3 + tide * 0.65)),
        spawnIntervalTicks: Math.max(28, Math.round(60 - (tide - 2) * 1.6)),
        startDelayTicks: 52,
        laneX: rotateLanes(tide + 2),
      },
      {
        spec: armoredSpec,
        count: Math.min(9, Math.round(1 + (tide - 2) * 0.5)),
        spawnIntervalTicks: Math.max(64, Math.round(115 - (tide - 3) * 3)),
        startDelayTicks: 90,
        laneX: rotateLanes(tide + 4),
      },
    ];
  }

  return {
    tide,
    name: `第 ${tide} 潮`,
    isBossTide,
    intermissionTicks: DEFAULT_INTERMISSION_TICKS,
    groups,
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
      const rawLaneX =
        group.laneX && group.laneX.length > 0
          ? group.laneX[i % group.laneX.length]!
          : null;
      const laneX = rawLaneX !== null && Number.isFinite(rawLaneX) ? rawLaneX : null;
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
    pendingUpgradeAfterClear: false,
    tideTick: 0,
    pendingSpawns,
    bossWarningTicksLeft: 0,
    bossWarningName: '',
    bossWarningEmitted: false,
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
  overrideY?: number,
): Asher {
  const radius = sanitizeFinite(spec.radius, DEFAULT_ASHER_SPEC.radius, 1, 200);
  const baseMaxHp = sanitizeFinite(spec.maxHp, DEFAULT_ASHER_SPEC.maxHp, 1, 1_000_000_000);
  const baseMaxShield = sanitizeFinite(spec.maxShield, 0, 0, 1_000_000_000);
  const hpMult = sanitizeFinite(state.cardMods.enemyHpMultiplier, 1, 0.01, 100);
  const maxHp =
    hpMult === 1 ? baseMaxHp : Math.max(1, Math.round(baseMaxHp * hpMult));
  const maxShield =
    hpMult === 1
      ? baseMaxShield
      : baseMaxShield > 0
        ? Math.round(baseMaxShield * hpMult)
        : 0;
  const armor = sanitizeFinite(spec.armor, 0, 0, 1_000_000);
  const rawSpeed =
    !Number.isFinite(spec.speed) || spec.speed < 0
      ? DEFAULT_ASHER_SPEC.speed
      : spec.speed;
  const baseSpeed = sanitizeFinite(rawSpeed, DEFAULT_ASHER_SPEC.speed, 0, 5_000);
  const speedMult = sanitizeFinite(state.cardMods.enemySpeedMultiplier, 1, 0.01, 100);
  const speed =
    baseSpeed === 0
      ? 0
      : Math.max(
          MIN_MOVING_ASHER_SPEED,
          speedMult === 1 ? baseSpeed : baseSpeed * speedMult,
        );
  const contactDamage = sanitizeFinite(spec.contactDamage, 0, 0, 1_000_000);
  const reward = Math.trunc(sanitizeFinite(spec.reward, 0, 0, 1_000_000));

  const minX = state.world.roadLeft + radius;
  const maxX = state.world.roadRight - radius;
  const x =
    laneX !== null && Number.isFinite(laneX)
      ? clamp(laneX, minX, maxX)
      : nextRange(state, minX, maxX);
  const y = overrideY !== undefined && Number.isFinite(overrideY) ? overrideY : -radius;

  const id = state.nextEntityId;
  state.nextEntityId += 1;

  const isBoss = Boolean(spec.isBoss);
  const entranceComplete = isBoss ? y >= BOSS_ENGAGE_Y : undefined;
  const initialVy =
    isBoss && entranceComplete === false && speed > 0
      ? speed * BOSS_ENTRANCE_SPEED_MULT
      : speed;
  const formIndex = Math.trunc(sanitizeFinite(spec.formIndex ?? 0, 0, 0, 100));
  const hardness =
    spec.hardness !== undefined && Number.isFinite(spec.hardness)
      ? clamp(spec.hardness, 0, 1)
      : computeHardness(armor, maxShield);

  const asher: Asher = {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: initialVy,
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

  if (isBoss) {
    asher.entranceComplete = entranceComplete;
  }

  if (spec.tidebringerId !== undefined) {
    asher.tidebringerId = spec.tidebringerId;
    asher.phaseTransitionTicks = 0;
    asher.stopRange = sanitizeFinite(spec.stopRange ?? 0, 0, 0, 10_000);
    asher.shieldDamageReduction = clamp(
      sanitizeFinite(spec.shieldDamageReduction ?? 0, 0, 0, 0.95),
      0,
      0.95,
    );
    asher.kbResist = clamp(sanitizeFinite(spec.kbResist ?? 0, 0, 0, 1), 0, 1);
    asher.escortAuraRadius = sanitizeFinite(spec.escortAuraRadius ?? 0, 0, 0, 10_000);
    asher.escortDamageReduction = clamp(
      sanitizeFinite(spec.escortDamageReduction ?? 0, 0, 0, 0.75),
      0,
      0.75,
    );

    const def = TIDEBRINGER_BY_ID[spec.tidebringerId];
    const phase1 = def?.phases[0];
    asher.pressureCooldownTicks =
      phase1?.pressure?.kind === 'heat_flare' || phase1?.pressure?.kind === 'lunge_surge'
        ? Math.max(1, Math.round(phase1.pressure.intervalSec * TICK_RATE))
        : 0;
    asher.telegraphKind = null;
    asher.telegraphTicksLeft = 0;
    asher.telegraphTotalTicks = 0;
    asher.surgeTicksLeft = 0;
    asher.summonCooldownTicks =
      phase1?.summon && phase1.summon.periodicCount > 0
        ? Math.max(1, Math.round(phase1.summon.intervalSec * TICK_RATE))
        : 0;
    asher.summonedInPhaseCount = 0;
  } else {
    if (spec.stopRange !== undefined && spec.stopRange > 0) {
      asher.stopRange = sanitizeFinite(spec.stopRange, 0, 0, 10_000);
    }
    if (spec.shieldDamageReduction !== undefined && spec.shieldDamageReduction > 0) {
      asher.shieldDamageReduction = clamp(
        sanitizeFinite(spec.shieldDamageReduction, 0, 0, 0.95),
        0,
        0.95,
      );
    }
    if (spec.kbResist !== undefined && spec.kbResist > 0) {
      asher.kbResist = clamp(sanitizeFinite(spec.kbResist, 0, 0, 1), 0, 1);
    }
    if (spec.escortAuraRadius !== undefined && spec.escortAuraRadius > 0) {
      asher.escortAuraRadius = sanitizeFinite(spec.escortAuraRadius, 0, 0, 10_000);
    }
    if (spec.escortDamageReduction !== undefined && spec.escortDamageReduction > 0) {
      asher.escortDamageReduction = clamp(
        sanitizeFinite(spec.escortDamageReduction, 0, 0, 0.75),
        0,
        0.75,
      );
    }
  }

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
  state.cardMods.pendingDraftChoicesCount = 3;
  state.cardMods.fieldRepairHoldTicks = 0;

  const spawnRateMult = sanitizeFinite(state.cardMods.spawnRateMultiplier, 1, 0.01, 100);
  if (spawnRateMult !== 1 && state.tideState.pendingSpawns.length > 0) {
    const scaled = state.tideState.pendingSpawns.map((entry, index) => ({
      spawnAtTick: Math.max(0, Math.round(entry.spawnAtTick / spawnRateMult)),
      order: index,
      spec: entry.spec,
      laneX: entry.laneX,
    }));
    scaled.sort((a, b) =>
      a.spawnAtTick !== b.spawnAtTick ? a.spawnAtTick - b.spawnAtTick : a.order - b.order,
    );
    state.tideState.pendingSpawns = scaled.map((entry) => ({
      spawnAtTick: entry.spawnAtTick,
      spec: entry.spec,
      laneX: entry.laneX,
    }));
  }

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

function findNextPendingBoss(pendingSpawns: readonly PendingSpawn[]): PendingSpawn | null {
  for (let i = 0; i < pendingSpawns.length; i += 1) {
    const entry = pendingSpawns[i]!;
    if (entry.spec.isBoss) {
      return entry;
    }
  }
  return null;
}

function updateBossWarningState(state: SimState, events: SimEvent[]): void {
  const ts = state.tideState;
  const nextBoss = findNextPendingBoss(ts.pendingSpawns);
  if (nextBoss === null) {
    ts.bossWarningTicksLeft = 0;
    ts.bossWarningName = '';
    ts.bossWarningEmitted = false;
    return;
  }

  const ticksUntil = nextBoss.spawnAtTick - ts.tideTick;
  if (ticksUntil > BOSS_WARNING_LEAD_TICKS) {
    ts.bossWarningTicksLeft = 0;
    ts.bossWarningName = '';
    ts.bossWarningEmitted = false;
    return;
  }

  if (ticksUntil <= 0 && !ts.bossWarningEmitted) {
    ts.bossWarningTicksLeft = 0;
    ts.bossWarningName = '';
    return;
  }

  const clampedTicksLeft = Math.max(0, ticksUntil);
  ts.bossWarningTicksLeft = clampedTicksLeft;
  ts.bossWarningName = nextBoss.spec.name;

  if (!ts.bossWarningEmitted) {
    ts.bossWarningEmitted = true;
    events.push({
      type: 'boss_warning',
      tick: state.tick,
      tide: state.tide,
      name: nextBoss.spec.name,
      leadTicks: clampedTicksLeft,
      corridorCenterX: (state.world.roadLeft + state.world.roadRight) * 0.5,
      corridorHalfWidth: BOSS_CORRIDOR_HALF_WIDTH,
    });
  }
}

export function stepTideSpawner(
  state: SimState,
  events: SimEvent[],
  tideProvider: TideProvider = getDefaultTideConfig,
  cardPoolOverride?: readonly UpgradeCardDef[],
  tuningPoolOverride?: readonly FieldTuningDef[],
): void {
  if (state.phase === 'intermission') {
    state.tideState.intermissionTicksLeft -= 1;
    if (state.tideState.intermissionTicksLeft <= 0) {
      if (state.tideState.pendingUpgradeAfterClear) {
        state.tideState.pendingUpgradeAfterClear = false;
        const draftCount = Math.max(
          1,
          Math.trunc(sanitizeFinite(state.cardMods.pendingDraftChoicesCount, 3, 1, 10)),
        );
        const draftKind = resolveDraftOfferKind(state, cardPoolOverride, tuningPoolOverride);
        const choices =
          draftKind === 'rule_card'
            ? rollUpgradeChoices(state, draftCount, cardPoolOverride)
            : draftKind === 'field_tuning'
              ? rollFieldTuningChoices(state, draftCount, tuningPoolOverride)
              : [];
        if (draftKind !== null && choices.length > 0) {
          state.upgradeChoices = choices;
          state.activeDraftKind = draftKind;
          state.phase = 'upgrade';
          events.push({
            type: 'upgrade_offered',
            tick: state.tick,
            tide: state.tide,
            draftKind,
            choices: choices.map((choice) => ({ ...choice })),
          });
          return;
        }
      }
      beginTide(state, state.tide + 1, events, tideProvider);
    }
    return;
  }

  if (state.phase !== 'combat') {
    return;
  }

  const ts = state.tideState;
  const currentTideTick = ts.tideTick;
  const corridorCenterX = (state.world.roadLeft + state.world.roadRight) * 0.5;
  let corridorActive = isBossCorridorActive(state);
  let bossSpawnedThisTick = false;

  let spawnIndex = 0;
  while (
    spawnIndex < ts.pendingSpawns.length &&
    ts.pendingSpawns[spawnIndex]!.spawnAtTick <= currentTideTick
  ) {
    const entry = ts.pendingSpawns[spawnIndex]!;
    let effectiveLaneX = entry.laneX;
    if (
      !entry.spec.isBoss &&
      corridorActive &&
      effectiveLaneX !== null &&
      Math.abs(effectiveLaneX - corridorCenterX) <= BOSS_SPAWN_SHIFT_HALF_WIDTH
    ) {
      effectiveLaneX =
        ts.spawnedCount % 2 === 0 ? HIGHWAY_LANES[0]! : HIGHWAY_LANES[4]!;
    }
    spawnAsherFromSpec(state, entry.spec, effectiveLaneX, events);
    ts.spawnedCount += 1;
    if (entry.spec.isBoss) {
      bossSpawnedThisTick = true;
      corridorActive = isBossCorridorActive(state);
    }
    spawnIndex += 1;
  }

  ts.tideTick = currentTideTick + 1;

  if (spawnIndex > 0) {
    ts.pendingSpawns.splice(0, spawnIndex);
  }

  if (bossSpawnedThisTick) {
    ts.bossWarningEmitted = false;
  }

  updateBossWarningState(state, events);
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
    } else {
      const clearHeal = sanitizeFinite(state.clearHealAmount, 0, 0, 1_000_000_000);
      const repairMult = sanitizeFinite(state.cardMods.tideRepairMultiplier, 1, 0, 100);
      const totalRepair = Math.round((DEFAULT_TIDE_CLEAR_REPAIR + clearHeal) * repairMult);
      if (totalRepair > 0 && state.hp > 0) {
        state.hp = Math.min(state.maxHp, state.hp + totalRepair);
      }

      const cleanClear = ts.breachedInTide === 0;
      const cm = state.cardMods;
      const hasWager =
        cm.cleanClearDamageBonus > 0 ||
        cm.cleanClearArmorShredBonus > 0 ||
        cm.cleanClearExtraDraftChoices > 0;
      if (hasWager) {
        if (cleanClear) {
          cm.activeTideArmorShredBonus = clamp(cm.cleanClearArmorShredBonus, 0, 1);
          cm.activeTideDamageBonus = cm.cleanClearDamageBonus;
          cm.pendingDraftChoicesCount =
            3 +
            Math.max(0, Math.trunc(sanitizeFinite(cm.cleanClearExtraDraftChoices, 0, 0, 10)));
        } else {
          cm.activeTideArmorShredBonus = 0;
          cm.activeTideDamageBonus = 0;
          cm.pendingDraftChoicesCount = 3;
        }
      }

      const draftCount = Math.max(
        1,
        Math.trunc(sanitizeFinite(cm.pendingDraftChoicesCount, 3, 1, 10)),
      );
      const draftKind = state.enableUpgrades
        ? resolveDraftOfferKind(state, cardPoolOverride, tuningPoolOverride)
        : null;
      if (draftKind !== null) {
        if (ts.intermissionDurationTicks > 0) {
          state.phase = 'intermission';
          ts.intermissionTicksLeft = Math.min(
            POST_CLEAR_PAUSE_TICKS,
            ts.intermissionDurationTicks,
          );
          ts.pendingUpgradeAfterClear = true;
          return;
        }

        const choices =
          draftKind === 'rule_card'
            ? rollUpgradeChoices(state, draftCount, cardPoolOverride)
            : rollFieldTuningChoices(state, draftCount, tuningPoolOverride);
        if (choices.length > 0) {
          state.upgradeChoices = choices;
          state.activeDraftKind = draftKind;
          state.phase = 'upgrade';
          events.push({
            type: 'upgrade_offered',
            tick: state.tick,
            tide: state.tide,
            draftKind,
            choices: choices.map((choice) => ({ ...choice })),
          });
          return;
        }
      }

      if (ts.intermissionDurationTicks > 0) {
        state.phase = 'intermission';
        ts.intermissionTicksLeft = ts.intermissionDurationTicks;
        ts.pendingUpgradeAfterClear = false;
      } else {
        beginTide(state, state.tide + 1, events, tideProvider);
      }
    }
  }
}
