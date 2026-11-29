import type { FieldTuningDef, UpgradeCardDef } from '../data/types.ts';
import {
  ARMOR_HARDNESS_SCALE,
  BASE_HIT_FLASH_MS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_INTERMISSION_TICKS,
  DEFAULT_TIDE_CLEAR_REPAIR,
  HIT_FLASH_HARDNESS_FACTOR,
  MIN_MOVING_ASHER_SPEED,
  POST_CLEAR_PAUSE_TICKS,
  SHIELD_HARDNESS_BONUS,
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

export function makeWardenSpec(tideNumber: number): AsherSpec {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 5, 1, 1_000)));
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
        startDelayTicks: 90,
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
  state.cardMods.pendingDraftChoicesCount = 3;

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
