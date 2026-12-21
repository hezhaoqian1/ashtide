import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  getThermalSinkBonusCoolRateExpansion,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function findCard(id: string): AnyUpgradeCardDef {
  const card = FULL_POOL.find((c) => c.id === id);
  if (card === undefined) {
    throw new Error(`Missing card ${id}`);
  }
  return card;
}

function getEffect<K extends string>(
  card: AnyUpgradeCardDef,
  kind: K,
): Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }> {
  const eff = card.ruleHook.effects.find((e) => e.kind === kind);
  if (eff === undefined) {
    throw new Error(`Missing effect ${kind} on card ${card.id}`);
  }
  return eff as Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }>;
}

function makeUnrestrictedCard(card: AnyUpgradeCardDef, id: string): AnyUpgradeCardDef {
  return {
    ...card,
    id,
    draftPolicy: {
      ...card.draftPolicy,
      minTide: 1,
      excludedTurrets: [],
      conflictsWithCardIds: [],
      exclusiveGroup: undefined,
    },
  };
}

const COLD_07_EFF = getEffect(CARD_BY_ID['chassis-cold-bore-chamber']!, 'cold_bore_burst');
const KILL_02_EFF = getEffect(CARD_BY_ID['chassis-kill-vent']!, 'kill_heat_vent');
const SNIPER_12_EFF = getEffect(
  CARD_BY_ID['ballistics-sniper-horizon']!,
  'long_range_acceleration',
);
const AEGIS_13_CARD = CARD_BY_ID['survival-ablative-plates']!;
const AEGIS_13_EFF = getEffect(AEGIS_13_CARD, 'regenerating_aegis_plate');
const REPAIR_14_EFF = getEffect(
  CARD_BY_ID['survival-recoil-bulwark']!,
  'hold_fire_field_repair',
);
const COUNTER_15_EFF = getEffect(
  CARD_BY_ID['survival-reactive-counterbarrage']!,
  'hit_triggered_counter_salvo',
);
const SPLIT_19_EFF = getEffect(CARD_BY_ID['tide-split-harvest']!, 'splitter_frenzy_harvest');
const GLASS_20_EFF = getEffect(CARD_BY_ID['tide-glass-bounty']!, 'mutual_fragility_pact');
const QUENCH_23_EFF = getEffect(findCard('chassis-quench-discharge'), 'quench_discharge_cone');
const SKEWER_28_CARD = findCard('ballistics-skewer-rupture');
const SKEWER_28_EFF = getEffect(SKEWER_28_CARD, 'skewer_rupture_ramp');
const VACUUM_30_CARD = findCard('ballistics-vacuum-slipstream');
const VACUUM_30_EFF = getEffect(VACUUM_30_CARD, 'vacuum_slipstream_lane');
const CHOKE_32_CARD = findCard('chassis-choke-bore-sabot');
const STORM_48_EFF = getEffect(findCard('tide-storm-pylon-surge'), 'storm_pylon_surge_tide');
const THERMAL_58_EFF = getEffect(
  findCard('chassis-thermal-sink-tower'),
  'thermal_sink_tower_deploy',
);

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BM Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoadUnits: number): number {
  return TURRET_Y - distRoadUnits * ROAD_TO_WORLD_SCALE;
}

function makeTestState(
  turretId: TurretId,
  seed: number,
  specOverrides: Partial<TurretSpec> = {},
  cardPool: readonly AnyUpgradeCardDef[] = FULL_POOL,
): SimState {
  const def = TURRET_BY_ID[turretId]!;
  const adapted = turretDefToCreateSimOptions(def);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      optimalRangeMax: 2_000,
      farRangeDamageMult: 1,
      ...specOverrides,
    },
    maxHp: 1_000,
    enableUpgrades: false,
    upgradeCards: cardPool,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = 6;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [
    { spawnAtTick: 999_999, spec: DEFAULT_ASHER_SPEC, laneX: TURRET_X },
  ];
  state.tideState.totalToSpawn = 9999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.vacuumLanes = [];
  state.turret.heat = 0;
  state.turret.fireCooldown = 0;
  state.turret.overheated = false;
  return state;
}

function spawnTarget(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 10_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'test_target',
    name: overrides.name ?? `BM Target #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(200),
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? speed,
    radius: overrides.radius ?? 20,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    shieldDamageReduction: overrides.shieldDamageReduction ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed,
    contactDamage: overrides.contactDamage ?? 12,
    reward: overrides.reward ?? DEFAULT_ASHER_SPEC.reward,
    isBoss: overrides.isBoss ?? false,
    formIndex: 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function fireSingleVolleyAndCollectHits(
  state: SimState,
  aimX = TURRET_X,
  aimY = roadDistToY(260),
  maxTicks = 80,
): HitEvent[] {
  const hits: HitEvent[] = [];
  const beforeShots = state.turret.shotsFired;
  for (let t = 0; t < maxTicks; t += 1) {
    const holdFire = state.turret.shotsFired === beforeShots;
    const evs = stepSim(state, { aimX, aimY, holdFire });
    for (let i = 0; i < evs.length; i += 1) {
      const ev = evs[i]!;
      if (ev.type === 'hit') {
        hits.push(ev);
      }
    }
    if (state.turret.shotsFired > beforeShots && state.projectiles.length === 0 && t >= 1) {
      break;
    }
  }
  return hits;
}

function makeSyntheticSplitterCard(
  id: string,
  opts: {
    offspringKillCritPrimeCooldownSec?: number;
    critArmorShredBonusAtMaxStacks?: number;
    maxStacksPerTide?: number;
    critChancePerOffspringKill?: number;
    critMultPerOffspringKill?: number;
  } = {},
): AnyUpgradeCardDef {
  const base = CARD_BY_ID['tide-split-harvest']!;
  return {
    ...base,
    id,
    name: `Synthetic Splitter (${id})`,
    draftPolicy: {
      ...base.draftPolicy,
      minTide: 1,
      excludedTurrets: [],
      conflictsWithCardIds: [],
      exclusiveGroup: undefined,
    },
    ruleHook: {
      ...base.ruleHook,
      effects: [
        {
          kind: 'splitter_frenzy_harvest',
          extraOffspringPerSplit: SPLIT_19_EFF.extraOffspringPerSplit,
          extraSplittersPerTide: SPLIT_19_EFF.extraSplittersPerTide,
          minExtraTide: SPLIT_19_EFF.minExtraTide,
          critChancePerOffspringKill:
            opts.critChancePerOffspringKill ?? SPLIT_19_EFF.critChancePerOffspringKill,
          critMultPerOffspringKill:
            opts.critMultPerOffspringKill ?? SPLIT_19_EFF.critMultPerOffspringKill,
          maxStacksPerTide: opts.maxStacksPerTide ?? SPLIT_19_EFF.maxStacksPerTide,
          ...(opts.offspringKillCritPrimeCooldownSec !== undefined
            ? { offspringKillCritPrimeCooldownSec: opts.offspringKillCritPrimeCooldownSec }
            : {}),
          ...(opts.critArmorShredBonusAtMaxStacks !== undefined
            ? { critArmorShredBonusAtMaxStacks: opts.critArmorShredBonusAtMaxStacks }
            : {}),
        },
      ],
    },
  } as AnyUpgradeCardDef;
}

function makeSyntheticAegisBlockRefundCard(id: string, heatRefundOnBlock: number): AnyUpgradeCardDef {
  return {
    ...AEGIS_13_CARD,
    id,
    name: `Synthetic Aegis Refund (${id})`,
    draftPolicy: {
      ...AEGIS_13_CARD.draftPolicy,
      minTide: 1,
      excludedTurrets: [],
      conflictsWithCardIds: [],
      exclusiveGroup: undefined,
    },
    ruleHook: {
      ...AEGIS_13_CARD.ruleHook,
      effects: [
        {
          ...AEGIS_13_EFF,
          heatRefundOnBlock,
        },
      ],
    },
  };
}

describe('Core Slice BM — R94-1 [P1]: Cold-bore heat floor on #48/#20/#15/#13/#23 & zero #58 cooling in cold-bore', () => {
  it('BM-1.1 gates #48 Storm Pylon heatVentOnKill by cold-bore floor, eliminates 31%->25% breach & #07+#02+#48 budget theft', () => {
    // (a) #07 + #48 at 31% (above 28% coldThreshold): spitter kill clamps strictly above 28%, NOT 25%/19%
    const sClamp = makeTestState('ashlance', 94101, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sClamp, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sClamp, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    const coldFloorPct = COLD_07_EFF.coldThreshold;
    const startAbove = coldFloorPct + 3; // 31%
    sClamp.turret.heat = startAbove;
    spawnTarget(sClamp, { archetype: 'spitter', hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sClamp, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sClamp.kills).toBe(1);
    expect(sClamp.turret.heat).toBeGreaterThan(coldFloorPct);
    expect(sClamp.turret.heat).toBeLessThan(startAbove);

    // Second spitter kill after cooldown while sitting on floor: vents 0 heat
    sClamp.expansionMods!.stormPylonCooldownTicks = 0;
    const heatAtFloor = sClamp.turret.heat;
    sClamp.turret.fireCooldown = 0;
    spawnTarget(sClamp, { archetype: 'spitter', hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sClamp, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sClamp.kills).toBe(2);
    expect(sClamp.turret.heat).toBeCloseTo(heatAtFloor, 4);

    // (b) #07 + #02 + #48 inside cold-bore (20%): vents 0 heat AND preserves #02 killHeatRefundBudget untouched!
    const sBudget = makeTestState('ashlance', 94102, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sBudget, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBudget, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBudget, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    const maxPerSec02 = sBudget.cardMods.killHeatRefundMaxPerSec;
    sBudget.cardMods.killHeatRefundBudget = maxPerSec02;
    const insideHeat = coldFloorPct * 0.7;
    sBudget.turret.heat = insideHeat;
    spawnTarget(sBudget, { archetype: 'spitter', hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sBudget, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sBudget.kills).toBe(1);
    expect(sBudget.turret.heat).toBeCloseTo(insideHeat, 4);
    expect(sBudget.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02, 4);

    // (c) #07 + #02 + #48 just above cold-bore (coldFloorPct + 1.0): deducts ONLY realized vented from budget, no upward nudge
    const sPartial = makeTestState('ashlance', 94103, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sPartial, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sPartial, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sPartial, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    sPartial.cardMods.killHeatRefundBudget = maxPerSec02;
    const partialStart = coldFloorPct + 1.0;
    sPartial.turret.heat = partialStart;
    spawnTarget(sPartial, { archetype: 'spitter', hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sPartial, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sPartial.kills).toBe(1);
    expect(sPartial.turret.heat).toBeGreaterThan(coldFloorPct);
    const realized = partialStart - sPartial.turret.heat;
    expect(realized).toBeGreaterThan(0.9);
    expect(realized).toBeLessThan(1.0);
    expect(sPartial.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - realized, 3);

    // (d) Control: well above cold-bore (60%) & solo #48 still vent full heatVentOnKill
    const sWarm = makeTestState('ashlance', 94104, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sWarm, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    sWarm.turret.heat = 60;
    spawnTarget(sWarm, { archetype: 'spitter', hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sWarm, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sWarm.turret.heat).toBeCloseTo(60 - STORM_48_EFF.heatVentOnKill, 3);

    const sSolo = makeTestState('ashlance', 94105, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sSolo, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    sSolo.turret.heat = 20;
    spawnTarget(sSolo, { archetype: 'spitter', hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sSolo, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sSolo.turret.heat).toBeCloseTo(20 - STORM_48_EFF.heatVentOnKill, 3);
    expect(KILL_02_EFF.heatRefund).toBeGreaterThan(0);
  });

  it('BM-1.2 gates #20 mutual_fragility_pact killHeatRefund by cold-bore floor and deducts only realized vented budget', () => {
    const coldFloorPct = COLD_07_EFF.coldThreshold;
    const refund20 = Math.min(
      GLASS_20_EFF.killHeatRefund ?? MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
      MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
    );

    // (a) Inside cold-bore (20%): vents 0 heat, budgetUsed stays 0
    const sIn = makeTestState('ashrain', 94110, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sIn, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sIn, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    sIn.turret.heat = 20;
    spawnTarget(sIn, { hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sIn, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sIn.kills).toBe(1);
    expect(sIn.turret.heat).toBeCloseTo(20, 4);
    expect(sIn.cardMods.mutualFragilityHeatRefundBudgetUsed ?? 0).toBeCloseTo(0, 5);

    // (b) Just above cold-bore (coldThreshold + 0.4 * refund20): clamps strictly above coldThreshold & deducts only realized
    const sClamp = makeTestState('ashrain', 94111, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sClamp, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sClamp, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    const startClamp = coldFloorPct + refund20 * 0.4;
    sClamp.turret.heat = startClamp;
    spawnTarget(sClamp, { hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sClamp, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sClamp.kills).toBe(1);
    expect(sClamp.turret.heat).toBeGreaterThan(coldFloorPct);
    expect(sClamp.turret.heat).toBeLessThan(startClamp);
    const vented = startClamp - sClamp.turret.heat;
    expect(sClamp.cardMods.mutualFragilityHeatRefundBudgetUsed ?? 0).toBeCloseTo(vented, 4);

    // (c) Control: well above cold-bore (60%) & solo #20 at low heat (5) keep full refund
    const sWarm = makeTestState('ashrain', 94112, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sWarm, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    sWarm.turret.heat = 60;
    spawnTarget(sWarm, { hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sWarm, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sWarm.turret.heat).toBeCloseTo(60 - refund20, 4);

    const sSolo = makeTestState('ashrain', 94113, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 400,
      projectileSpeed: 20_000,
    });
    expect(applyUpgradeCard(sSolo, 'tide-glass-bounty', FULL_POOL)).toBe(true);
    sSolo.turret.heat = 5;
    spawnTarget(sSolo, { hp: 10, maxHp: 10, y: roadDistToY(100) });
    stepSim(sSolo, { aimX: TURRET_X, aimY: roadDistToY(100), holdFire: true });
    expect(sSolo.turret.heat).toBeCloseTo(5 - refund20, 4);
  });

  it('BM-1.3 gates #15 counter-salvo heat refund (immediate & same-tick deferred flare) by cold-bore floor', () => {
    const coldFloorPct = COLD_07_EFF.coldThreshold;
    const refund15 = COUNTER_15_EFF.heatRefundOnHit;

    // (a) Inside cold-bore (20%) with non-flaring breacher -> 0 heat refund
    const sIn = makeTestState('ashlance', 94120, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 10,
    });
    expect(applyUpgradeCard(sIn, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sIn, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    sIn.turret.heat = 20;
    spawnTarget(sIn, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 12,
    });
    stepSim(sIn, IDLE_INPUT);
    expect(sIn.turret.heat).toBeCloseTo(20, 4);

    // (b) Just above cold-bore (coldThreshold + 1.0) -> clamps strictly above coldThreshold
    const sClamp = makeTestState('ashlance', 94121, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 10,
    });
    expect(applyUpgradeCard(sClamp, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sClamp, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    const startAbove = coldFloorPct + Math.min(1, refund15 * 0.4);
    sClamp.turret.heat = startAbove;
    spawnTarget(sClamp, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 12,
    });
    stepSim(sClamp, IDLE_INPUT);
    expect(sClamp.turret.heat).toBeGreaterThan(coldFloorPct);
    expect(sClamp.turret.heat).toBeLessThan(startAbove);

    // (c) Same-tick small flare staying inside cold-bore (10 + 12 = 22 <= 28): deferred #15 refund blocked (ends at 22, NOT 19!)
    const sSmallFlare = makeTestState('ashlance', 94122, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 10,
    });
    expect(applyUpgradeCard(sSmallFlare, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sSmallFlare, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    sSmallFlare.turret.heat = 10;
    spawnTarget(sSmallFlare, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 12,
      turretHeatOnHit: 12,
    });
    stepSim(sSmallFlare, IDLE_INPUT);
    expect(sSmallFlare.turret.heat).toBeCloseTo(22, 4);

    // (d) Same-tick crossing flare (20 + 10 = 30 > 28): deferred #15 clamps strictly above 28% (NOT 27!)
    const sCrossFlare = makeTestState('ashlance', 94123, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 10,
    });
    expect(applyUpgradeCard(sCrossFlare, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sCrossFlare, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    sCrossFlare.turret.heat = 20;
    spawnTarget(sCrossFlare, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 12,
      turretHeatOnHit: coldFloorPct - 20 + Math.min(1.5, refund15 * 0.5),
    });
    stepSim(sCrossFlare, IDLE_INPUT);
    expect(sCrossFlare.turret.heat).toBeGreaterThan(coldFloorPct);

    // (e) Control: well above cold-bore (60%) & solo #15 at low heat (10) refund full heatRefundOnHit
    const sWarm = makeTestState('ashlance', 94124, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 10,
    });
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sWarm, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    sWarm.turret.heat = 60;
    spawnTarget(sWarm, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 12,
    });
    stepSim(sWarm, IDLE_INPUT);
    expect(sWarm.turret.heat).toBeCloseTo(60 - refund15, 4);

    const sSolo = makeTestState('ashlance', 94125, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 10,
    });
    expect(applyUpgradeCard(sSolo, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    sSolo.turret.heat = 10;
    spawnTarget(sSolo, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 12,
    });
    stepSim(sSolo, IDLE_INPUT);
    expect(sSolo.turret.heat).toBeCloseTo(10 - refund15, 4);
  });

  it('BM-1.4 gates #13 optional aegisHeatRefundOnBlock by cold-bore floor while preserving warm & solo #13', () => {
    const coldFloorPct = COLD_07_EFF.coldThreshold;
    const synAegis = makeSyntheticAegisBlockRefundCard('syn-bm-aegis-13', 10);
    const pool = [...FULL_POOL, synAegis];

    const runAegisBlock = (with07: boolean, startHeat: number): SimState => {
      const s = makeTestState('ashlance', 94130, { maxHeat: 100, coolRate: 0, heatPerShot: 0 }, pool);
      expect(applyUpgradeCard(s, synAegis.id, pool)).toBe(true);
      if (with07) {
        expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', pool)).toBe(true);
      }
      s.turret.heat = startHeat;
      spawnTarget(s, {
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 220,
        hp: 500,
        maxHp: 500,
        stopRange: 220,
        rangedCooldownTicks: 1,
        rangedAttackIntervalTicks: 120,
        contactDamage: 12,
      });
      stepSim(s, IDLE_INPUT);
      expect(s.cardMods.aegisReady).toBe(false);
      return s;
    };

    // Inside cold-bore (20%): 0 refund
    expect(runAegisBlock(true, 20).turret.heat).toBeCloseTo(20, 4);
    // Just above cold-bore (coldThreshold + 2): clamps strictly above coldThreshold
    const sClamp = runAegisBlock(true, coldFloorPct + 2);
    expect(sClamp.turret.heat).toBeGreaterThan(coldFloorPct);
    expect(sClamp.turret.heat).toBeLessThan(coldFloorPct + 2);
    // Warm (60%) & solo (15): full 10 refund
    expect(runAegisBlock(true, 60).turret.heat).toBeCloseTo(50, 4);
    expect(runAegisBlock(false, 15).turret.heat).toBeCloseTo(5, 4);
  });

  it('BM-1.5 gates #23 Quench Discharge by cold-bore floor (clamps above floor, skips inside floor, no upward round4 nudge)', () => {
    const coldFloorPct = COLD_07_EFF.coldThreshold;

    // (a) Crossing from above cold-bore (curHeat=35, synthetic quenchMinHeatRatio=0.30, maxVent>=10 -> raw 35-10=25 < 28):
    //     clamps strictly above coldThreshold!
    const sClamp = makeTestState('ashlance', 94140, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 40,
    });
    expect(applyUpgradeCard(sClamp, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sClamp, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
    sClamp.expansionMods!.quenchMinHeatRatio = 0.3;
    sClamp.turret.throttleTier = 2;
    sClamp.turret.heat = coldFloorPct + 5; // 33 -> raw vent >= 10 would breach 23 < 28!
    stepSim(sClamp, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    expect(sClamp.turret.heat).toBeGreaterThan(coldFloorPct);
    expect(sClamp.turret.heat).toBeLessThan(coldFloorPct + 5);

    // (b) Forced inside cold-bore (curHeat=20, synthetic quenchMinHeatRatio=0.15): skips #23 cleanly (0 CD, 0 recovery, barrier intact)
    const sSkip = makeTestState('ashlance', 94141, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 40,
    });
    expect(applyUpgradeCard(sSkip, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sSkip, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
    sSkip.expansionMods!.quenchMinHeatRatio = 0.15;
    sSkip.turret.throttleTier = 2;
    sSkip.turret.heat = 20;
    sSkip.cardMods.ventBarrierArmed = true;
    const evsSkip = stepSim(sSkip, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    expect(evsSkip.filter((e) => e.type === 'quench_cone').length).toBe(0);
    expect(sSkip.turret.heat).toBeCloseTo(20, 4);
    expect(sSkip.expansionMods!.quenchCooldownTicks).toBe(0);
    expect(sSkip.expansionMods!.quenchRecoveryTicks).toBe(0);
    expect(sSkip.cardMods.ventBarrierArmed).toBe(true);
    expect(QUENCH_23_EFF.minVentHeat).toBeGreaterThan(0);
  });

  it('BM-1.6 zeroes #58 Thermal Sink extra cooling inside #07 cold-bore while preserving #58 above cold-bore and solo #58', () => {
    const coldFloorPct = COLD_07_EFF.coldThreshold;
    const makeSinkState = (with07: boolean, seed: number): SimState => {
      const s = makeTestState('ashlance', seed, {
        maxHeat: 100,
        coolRate: 10,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower', FULL_POOL)).toBe(true);
      if (with07) {
        expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
      }
      s.deployables = [
        {
          id: 9401,
          kind: 'thermal_sink_tower',
          x: TURRET_X,
          y: roadDistToY(200),
          radius: 95 * ROAD_TO_WORLD_SCALE,
          permanent: false,
          remainingTicks: 300,
          maxTicks: 300,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: 0,
          side: 0,
        },
      ];
      return s;
    };

    // (a) Inside cold-bore (20% and exact 28%): #58 returns 0 extra cooling
    const sCold = makeSinkState(true, 94150);
    const maxH = sCold.turret.spec.maxHeat;
    sCold.turret.heat = (maxH * coldFloorPct) / 100 * 0.7;
    expect(getThermalSinkBonusCoolRateExpansion(sCold)).toBe(0);
    const heatBefore = sCold.turret.heat;
    stepSim(sCold, IDLE_INPUT);
    const cooledPerSec = (heatBefore - sCold.turret.heat) * TICK_RATE;
    expect(cooledPerSec).toBeCloseTo(sCold.turret.spec.coolRate, 3);

    // At exact coldThreshold boundary (28%): still 0 extra cooling
    sCold.turret.heat = (maxH * coldFloorPct) / 100;
    expect(getThermalSinkBonusCoolRateExpansion(sCold)).toBe(0);

    // (b) Above cold-bore (55%): #58 works normally!
    sCold.turret.heat = maxH * 0.55;
    expect(getThermalSinkBonusCoolRateExpansion(sCold)).toBeCloseTo(
      THERMAL_58_EFF.bonusCoolPerSecPerTower,
      4,
    );
    const warmBefore = sCold.turret.heat;
    stepSim(sCold, IDLE_INPUT);
    const warmCooledPerSec = (warmBefore - sCold.turret.heat) * TICK_RATE;
    expect(warmCooledPerSec).toBeGreaterThan(sCold.turret.spec.coolRate + 0.5);

    // (c) Solo #58 (no #07) at 20%: full extra cooling!
    const sSolo = makeSinkState(false, 94151);
    sSolo.turret.heat = sSolo.turret.spec.maxHeat * 0.2;
    expect(getThermalSinkBonusCoolRateExpansion(sSolo)).toBeCloseTo(
      THERMAL_58_EFF.bonusCoolPerSecPerTower,
      4,
    );
  });
});

describe('Core Slice BM — R94-3 [P1]: #19 裂殖悬赏 optional sim contract defects', () => {
  it('BM-2.1 starts prime cooldown ONLY on consumption (eliminates zero-interval back-to-back guaranteed crits after holding fire)', () => {
    const cdSec = 1.0;
    const cdTicks = Math.round(cdSec * TICK_RATE);
    const syn19 = makeSyntheticSplitterCard('syn-bm-19-cd', {
      offspringKillCritPrimeCooldownSec: cdSec,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
    });
    const pool = [...FULL_POOL, syn19];

    const s = makeTestState(
      'ashrain',
      94201,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(s, syn19.id, pool)).toBe(true);
    s.burnZones.push({
      id: 9421,
      x: TURRET_X,
      y: roadDistToY(160),
      radius: 60,
      dps: 10_000,
      remainingTicks: 400,
      maxTicks: 400,
    });

    // Kill offspring #1 at tick T -> primes charge; hold fire for 1.5x cdSec!
    spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(s, IDLE_INPUT);
    expect(s.cardMods.offspringKillCritPrimed).toBe(true);
    for (let i = 0; i < Math.round(cdTicks * 1.5); i += 1) {
      stepSim(s, IDLE_INPUT);
    }
    expect(s.cardMods.offspringKillCritPrimed).toBe(true);

    // Fire volley #1 -> consumes prime (guaranteed crit) and starts cooldown NOW
    s.turret.fireCooldown = 0;
    const probe = spawnTarget(s, { hp: 10_000, maxHp: 10_000, y: roadDistToY(240) });
    const evFire = stepSim(s, { aimX: TURRET_X, aimY: probe.y, holdFire: true });
    expect(evFire.length).toBeGreaterThanOrEqual(0);
    const consumedAtTick = s.tick;
    expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();
    expect(s.cardMods.offspringKillCritPrimeCooldownTicks).toBe(cdTicks);

    // Immediately kill offspring #2 on the very next tick -> MUST be blocked by consumption cooldown!
    spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(s, IDLE_INPUT);
    expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();

    // Advance to consumedAtTick + cdTicks - 1 -> still blocked!
    while (s.tick < consumedAtTick + cdTicks - 2) {
      stepSim(s, IDLE_INPUT);
    }
    spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(s, IDLE_INPUT);
    expect(s.tick).toBe(consumedAtTick + cdTicks - 1);
    expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();

    // Exact consumedAtTick + cdTicks -> cooldown expired, offspring kill DOES re-prime!
    spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(s, IDLE_INPUT);
    expect(s.tick).toBe(consumedAtTick + cdTicks);
    expect(s.cardMods.offspringKillCritPrimed).toBe(true);
  });

  it('BM-2.2 preserves #19 prime when center pellet scores a natural crit, consuming only on non-natural crit', () => {
    const syn19 = makeSyntheticSplitterCard('syn-bm-19-natcrit', {
      offspringKillCritPrimeCooldownSec: 1.0,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
    });
    const pool = [...FULL_POOL, syn19];

    const s = makeTestState(
      'ashrain',
      94202,
      { damage: 100, critChance: 1, critMultiplier: 2, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(s, syn19.id, pool)).toBe(true);
    s.cardMods.offspringKillCritPrimed = true;

    const t = spawnTarget(s, { hp: 10_000, maxHp: 10_000, y: roadDistToY(180) });
    const h1 = fireSingleVolleyAndCollectHits(s, TURRET_X, t.y, 40);
    expect(h1.length).toBe(1);
    expect(h1[0]!.isCrit).toBe(true);
    // Natural crit MUST NOT waste the prime or start its cooldown!
    expect(s.cardMods.offspringKillCritPrimed).toBe(true);
    expect(s.cardMods.offspringKillCritPrimeCooldownTicks).toBeUndefined();

    // Switch critChance to 0 -> next shot fails natural crit, so prime IS consumed and guarantees crit!
    s.turret.spec = { ...s.turret.spec, critChance: 0 };
    s.turret.fireCooldown = 0;
    const h2 = fireSingleVolleyAndCollectHits(s, TURRET_X, t.y, 40);
    expect(h2.length).toBe(1);
    expect(h2[0]!.isCrit).toBe(true);
    expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();
    expect(s.cardMods.offspringKillCritPrimeCooldownTicks).toBeGreaterThan(0);
  });

  it('BM-2.3 restricts #19 primed crit to center-pellet only & single-hit cap across mawbore/split, tidereel, cinderlob, and ashlance', () => {
    const syn19 = makeSyntheticSplitterCard('syn-bm-19-cap', {
      offspringKillCritPrimeCooldownSec: 1.0,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
    });
    const pool = [...FULL_POOL, syn19];

    // (a) Multi-pellet mawbore (5 pellets, spreadRad=0 so all 5 hit target): ONLY center pellet crits (1 of 5)!
    const sMaw = makeTestState(
      'mawbore',
      94210,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, spreadRad: 0 },
      pool,
    );
    expect(applyUpgradeCard(sMaw, syn19.id, pool)).toBe(true);
    sMaw.cardMods.offspringKillCritPrimed = true;
    const tMaw = spawnTarget(sMaw, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const hMaw = fireSingleVolleyAndCollectHits(sMaw, TURRET_X, tMaw.y, 40);
    expect(hMaw.length).toBe(sMaw.turret.spec.projectileCount);
    expect(hMaw.filter((h) => h.isCrit).length).toBe(1);

    // (b) ashlance + #01 split_projectile (3 beams): ONLY center beam crits (1 of 3)!
    const sSplit = makeTestState(
      'ashlance',
      94211,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, spreadRad: 0 },
      pool,
    );
    expect(applyUpgradeCard(sSplit, 'ballistics-trifurcate-prism', pool)).toBe(true);
    expect(applyUpgradeCard(sSplit, syn19.id, pool)).toBe(true);
    sSplit.turret.spec = { ...sSplit.turret.spec, spreadRad: 0 };
    sSplit.cardMods.offspringKillCritPrimed = true;
    const tSplit = spawnTarget(sSplit, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const hSplit = fireSingleVolleyAndCollectHits(sSplit, TURRET_X, tSplit.y, 40);
    expect(hSplit.length).toBe(3);
    expect(hSplit.filter((h) => h.isCrit).length).toBe(1);

    // (c) tidereel (returning_blade): 3 lined-up targets outbound + hover + return -> EXACTLY 1 primed crit!
    const sBlade = makeTestState(
      'tidereel',
      94212,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, pierce: 2 },
      pool,
    );
    expect(applyUpgradeCard(sBlade, syn19.id, pool)).toBe(true);
    sBlade.cardMods.offspringKillCritPrimed = true;
    spawnTarget(sBlade, { hp: 10_000, maxHp: 10_000, y: roadDistToY(140) });
    spawnTarget(sBlade, { hp: 10_000, maxHp: 10_000, y: roadDistToY(210) });
    spawnTarget(sBlade, { hp: 10_000, maxHp: 10_000, y: roadDistToY(280) });
    const hBlade = fireSingleVolleyAndCollectHits(sBlade, TURRET_X, roadDistToY(280), 120);
    expect(hBlade.length).toBeGreaterThanOrEqual(4); // outbound + return multi-hit
    expect(hBlade[0]!.isCrit).toBe(true);
    expect(hBlade.filter((h) => h.isCrit).length).toBe(1);

    // (d) cinderlob (delayed_mortar): 5 clustered targets in blast radius -> ONLY closest primary target crits!
    const sMortar = makeTestState(
      'cinderlob',
      94213,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(sMortar, syn19.id, pool)).toBe(true);
    sMortar.cardMods.offspringKillCritPrimed = true;
    const aimY = roadDistToY(240);
    const closest = spawnTarget(sMortar, { hp: 10_000, maxHp: 10_000, x: TURRET_X + 4, y: aimY });
    spawnTarget(sMortar, { hp: 10_000, maxHp: 10_000, x: TURRET_X + 25, y: aimY });
    spawnTarget(sMortar, { hp: 10_000, maxHp: 10_000, x: TURRET_X - 25, y: aimY });
    spawnTarget(sMortar, { hp: 10_000, maxHp: 10_000, x: TURRET_X, y: aimY - 25 });
    spawnTarget(sMortar, { hp: 10_000, maxHp: 10_000, x: TURRET_X, y: aimY + 25 });
    const hMortar = fireSingleVolleyAndCollectHits(sMortar, TURRET_X, aimY, 90);
    expect(hMortar.length).toBe(5);
    const critMortarHits = hMortar.filter((h) => h.isCrit);
    expect(critMortarHits.length).toBe(1);
    expect(critMortarHits[0]!.targetId).toBe(closest.id);
    expect(critMortarHits[0]!.damage).toBeCloseTo(200, 2);
    const nonCritMortarHits = hMortar.filter((h) => !h.isCrit);
    expect(nonCritMortarHits.length).toBe(4);
    for (const nh of nonCritMortarHits) {
      expect(nh.damage).toBeCloseTo(100, 2);
    }

    // (e) ashlance (linear piercing 4 lined-up targets): ONLY target #1 crits!
    const sLance = makeTestState(
      'ashlance',
      94214,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, pierce: 3 },
      pool,
    );
    expect(applyUpgradeCard(sLance, syn19.id, pool)).toBe(true);
    sLance.cardMods.offspringKillCritPrimed = true;
    spawnTarget(sLance, { hp: 10_000, maxHp: 10_000, y: roadDistToY(140) });
    spawnTarget(sLance, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    spawnTarget(sLance, { hp: 10_000, maxHp: 10_000, y: roadDistToY(260) });
    spawnTarget(sLance, { hp: 10_000, maxHp: 10_000, y: roadDistToY(320) });
    const hLance = fireSingleVolleyAndCollectHits(sLance, TURRET_X, roadDistToY(320), 60);
    expect(hLance.length).toBe(4);
    expect(hLance[0]!.isCrit).toBe(true);
    expect(hLance.filter((h) => h.isCrit).length).toBe(1);
  });

  it('BM-2.4 enforces #33 Terminal Execution 50% non-terminal crit tax on #19 primed shots', () => {
    const syn19 = makeSyntheticSplitterCard('syn-bm-19-term33', {
      offspringKillCritPrimeCooldownSec: 1.0,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
    });
    const pool = [...FULL_POOL, syn19];

    let nonTerminalCrits = 0;
    const trials = 100;
    for (let trial = 0; trial < trials; trial += 1) {
      const s = makeTestState(
        'ashlance',
        94220 + trial,
        { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, pierce: 3 },
        pool,
      );
      expect(applyUpgradeCard(s, syn19.id, pool)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-terminal-execution', pool)).toBe(true);
      s.cardMods.offspringKillCritPrimed = true;
      // Single target on hit 0 with pierceLeft = 2 (NON-TERMINAL!)
      spawnTarget(s, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
      const hits = fireSingleVolleyAndCollectHits(s, TURRET_X, roadDistToY(160), 40);
      expect(hits.length).toBe(1);
      if (hits[0]!.isCrit) {
        nonTerminalCrits += 1;
      }
      expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();
    }
    // Under #33's 50% non-terminal crit halving, ~50 of 100 trials crit (NEVER 100/100 bypass!)
    expect(nonTerminalCrits).toBeGreaterThanOrEqual(30);
    expect(nonTerminalCrits).toBeLessThanOrEqual(70);
  });

  it('BM-2.5 clamps #19 max-stack crit armor shred alongside #07/#14 to MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS (0.40)', () => {
    const bonusShred19 = 0.25;
    const maxStacks = 4;
    const syn19 = makeSyntheticSplitterCard('syn-bm-19-shred-cap', {
      maxStacksPerTide: maxStacks,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
      critArmorShredBonusAtMaxStacks: bonusShred19,
    });
    const pool = [...FULL_POOL, syn19];
    const baseDmg = 100;
    const critMult = 2;
    const targetArmor = 100;

    const expectedMitigated = (raw: number, totalShred: number): number => {
      const clamped = Math.max(0, Math.min(1, totalShred));
      return raw * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + targetArmor * (1 - clamped)));
    };

    // (a) #19 (0.25) + #07 cold-bore (0.35): combined card shred clamped to 0.40 (NOT 0.60!)
    const s0719 = makeTestState(
      'ashrain',
      94230,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(s0719, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(s0719, syn19.id, pool)).toBe(true);
    s0719.cardMods.offspringHarvestStacks = maxStacks;
    spawnTarget(s0719, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
    const h0719 = fireSingleVolleyAndCollectHits(s0719, TURRET_X, roadDistToY(160), 40);
    const cardCap0719 = Math.max(
      MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
      COLD_07_EFF.coldArmorShredBonus,
      bonusShred19,
    );
    expect(h0719[0]!.damage).toBeCloseTo(
      expectedMitigated(
        baseDmg * critMult * COLD_07_EFF.coldDamageMultiplier,
        s0719.cardMods.baseArmorShred + cardCap0719,
      ),
      2,
    );

    // (b) #19 (0.25) + #07 (0.35) + #14 post-hold (0.15) on ashlance: total shred stays baseArmorShred + 0.40 (NOT 1.00!)
    const sTriple = makeTestState(
      'ashlance',
      94231,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(sTriple, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sTriple, 'survival-recoil-bulwark', pool)).toBe(true);
    expect(applyUpgradeCard(sTriple, syn19.id, pool)).toBe(true);
    sTriple.cardMods.offspringHarvestStacks = maxStacks;
    sTriple.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 60;
    sTriple.cardMods.fieldRepairPostHoldVolleysLeft = 4;
    spawnTarget(sTriple, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
    const hTriple = fireSingleVolleyAndCollectHits(sTriple, TURRET_X, roadDistToY(160), 40);
    const jointDmgMult = Math.max(
      MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
      COLD_07_EFF.coldDamageMultiplier,
      REPAIR_14_EFF.postHoldDamageMultiplier ?? 1,
    );
    const expectedTriple = expectedMitigated(
      baseDmg * critMult * jointDmgMult,
      sTriple.cardMods.baseArmorShred + MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
    );
    const uncapped100Shred = expectedMitigated(baseDmg * critMult * jointDmgMult, 1.0);
    expect(hTriple[0]!.damage).toBeCloseTo(expectedTriple, 2);
    expect(hTriple[0]!.damage).toBeLessThan(uncapped100Shred - 20);

    // (c) Warm-zone #19 + #07 (outside cold-bore) preserves full #19 critArmorShredBonus (0.25)
    const sWarm = makeTestState(
      'ashrain',
      94232,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0, coolRate: 0 },
      pool,
    );
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sWarm, syn19.id, pool)).toBe(true);
    sWarm.cardMods.offspringHarvestStacks = maxStacks;
    sWarm.turret.heat =
      (sWarm.turret.spec.maxHeat * (COLD_07_EFF.coldThreshold + COLD_07_EFF.hotThreshold)) / 200;
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
    const hWarm = fireSingleVolleyAndCollectHits(sWarm, TURRET_X, roadDistToY(160), 40);
    expect(hWarm[0]!.damage).toBeCloseTo(
      expectedMitigated(baseDmg * critMult, sWarm.cardMods.baseArmorShred + bonusShred19),
      2,
    );
  });
});

describe('Core Slice BM — R92-1 [P1]: #07 cold-bore joint direct/shield/pierce caps for #12, #28, #30', () => {
  const soloColdDirect = COLD_07_EFF.coldDamageMultiplier;
  const soloColdShield = COLD_07_EFF.coldShieldDamageMultiplier ?? 1;
  const soloColdTotalShield = soloColdDirect * soloColdShield;
  const jointShieldCap = Math.max(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, soloColdTotalShield);
  const tripleShieldCap = Math.max(MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT, soloColdTotalShield);

  it('BM-3.1 caps #07 x #12 far-range direct, shield & pierce stacking while keeping solo #07, solo #12 & warm/mid/near exact', () => {
    const baseDmg = 100;
    const farMult12 = SNIPER_12_EFF.farDamageMultiplier;
    const farDist = SNIPER_12_EFF.farThreshold + 80;
    const expectedDirectCap12 = Math.max(
      MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
      soloColdDirect,
      farMult12,
    );

    // (a) Far-range direct damage capped at 1.65x (NOT 1.49 * 1.16 = 1.7284x)
    const sDirect = makeTestState('ashrain', 94301, {
      damage: baseDmg,
      heatPerShot: 0,
      range: 1_200,
    });
    expect(applyUpgradeCard(sDirect, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sDirect, 'ballistics-sniper-horizon', FULL_POOL)).toBe(true);
    spawnTarget(sDirect, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist) });
    const hDirect = fireSingleVolleyAndCollectHits(sDirect, TURRET_X, roadDistToY(farDist), 60);
    expect(hDirect.length).toBe(1);
    expect(hDirect[0]!.damage).toBeCloseTo(baseDmg * expectedDirectCap12, 2);
    expect(hDirect[0]!.damage).toBeLessThan(baseDmg * soloColdDirect * farMult12 - 2);

    // (b) Far-range shield damage capped at jointShieldCap (2.1605x, NOT 2.5062x!)
    const sShield = makeTestState('ashrain', 94302, {
      damage: baseDmg,
      heatPerShot: 0,
      range: 1_200,
    });
    expect(applyUpgradeCard(sShield, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sShield, 'ballistics-sniper-horizon', FULL_POOL)).toBe(true);
    spawnTarget(sShield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      y: roadDistToY(farDist),
    });
    const hShield = fireSingleVolleyAndCollectHits(sShield, TURRET_X, roadDistToY(farDist), 60);
    expect(hShield.length).toBe(1);
    expect(hShield[0]!.shieldDamage).toBeCloseTo(baseDmg * jointShieldCap, 2);
    expect(hShield[0]!.shieldDamage).toBeLessThan(
      baseDmg * soloColdTotalShield * farMult12 - 10,
    );

    // (c) Pierce cap: #07 (+1 coldPierceBonus) + #12 (+1 farPierceBonus) on cold-bore center pellet does NOT stack to +2!
    const sPierce = makeTestState('ashrain', 94303, {
      damage: 10,
      heatPerShot: 0,
      pierce: 0,
      range: 1_400,
    });
    expect(applyUpgradeCard(sPierce, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sPierce, 'ballistics-sniper-horizon', FULL_POOL)).toBe(true);
    spawnTarget(sPierce, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist) });
    spawnTarget(sPierce, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist + 70) });
    spawnTarget(sPierce, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist + 140) });
    const hPierce = fireSingleVolleyAndCollectHits(
      sPierce,
      TURRET_X,
      roadDistToY(farDist + 140),
      80,
    );
    // Base pierce 0 + ceiling 1 bonus pierce = 2 total hits (NOT 3!)
    expect(hPierce.length).toBe(2);

    // (d) Warm-zone #07 + #12 preserves full #12 farDamageMultiplier (1.16x) AND +1 farPierceBonus!
    const sWarm = makeTestState('ashrain', 94304, {
      damage: baseDmg,
      coolRate: 0,
      heatPerShot: 0,
      pierce: 0,
      range: 1_400,
    });
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sWarm, 'ballistics-sniper-horizon', FULL_POOL)).toBe(true);
    sWarm.turret.heat =
      (sWarm.turret.spec.maxHeat * (COLD_07_EFF.coldThreshold + COLD_07_EFF.hotThreshold)) / 200;
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist) });
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist + 70) });
    const hWarm = fireSingleVolleyAndCollectHits(sWarm, TURRET_X, roadDistToY(farDist + 70), 80);
    expect(hWarm.length).toBe(2);
    expect(hWarm[0]!.damage).toBeCloseTo(baseDmg * farMult12, 2);

    // (e) Solo #12 & Solo #07 unchanged
    const sSolo12 = makeTestState('ashrain', 94305, {
      damage: baseDmg,
      heatPerShot: 0,
      pierce: 0,
      range: 1_400,
    });
    expect(applyUpgradeCard(sSolo12, 'ballistics-sniper-horizon', FULL_POOL)).toBe(true);
    spawnTarget(sSolo12, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist) });
    spawnTarget(sSolo12, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist + 70) });
    const hSolo12 = fireSingleVolleyAndCollectHits(
      sSolo12,
      TURRET_X,
      roadDistToY(farDist + 70),
      80,
    );
    expect(hSolo12.length).toBe(2);
    expect(hSolo12[0]!.damage).toBeCloseTo(baseDmg * farMult12, 2);

    // (f) Triple #07 + #12 + #09 odd far-range shield capped <= tripleShieldCap (2.25x)
    const synAlt09 = makeUnrestrictedCard(
      CARD_BY_ID['chassis-alternating-barrels']!,
      'syn-bm-alt-09-12',
    );
    const pool09 = [...FULL_POOL, synAlt09];
    const sTriple = makeTestState(
      'ashrain',
      94306,
      { damage: baseDmg, heatPerShot: 0, range: 1_200 },
      pool09,
    );
    expect(applyUpgradeCard(sTriple, 'chassis-cold-bore-chamber', pool09)).toBe(true);
    expect(applyUpgradeCard(sTriple, 'ballistics-sniper-horizon', pool09)).toBe(true);
    expect(applyUpgradeCard(sTriple, synAlt09.id, pool09)).toBe(true);
    spawnTarget(sTriple, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      y: roadDistToY(farDist),
    });
    const hTriple = fireSingleVolleyAndCollectHits(sTriple, TURRET_X, roadDistToY(farDist), 60);
    expect(hTriple[0]!.shieldDamage).toBeLessThanOrEqual(baseDmg * tripleShieldCap + 0.05);
  });

  it('BM-3.2 caps #07 x #28 skewer_rupture_ramp direct & shield multipliers while preserving Target 1, solo #28, warm shots & ashlance native ramp', () => {
    const baseDmg = 100;
    const perPierce28 = SKEWER_28_EFF.perPierceDamageBonus;
    const firstMult28 = SKEWER_28_EFF.firstHitDamageMultiplier;

    // (a) ridgebreaker (no native pierce ramp): 5 lined-up targets (pierced = 0, 1, 2, 3, 4)
    const sDirect = makeTestState('ridgebreaker', 94310, {
      damage: baseDmg,
      heatPerShot: 0,
      pierce: 4,
      range: 1_400,
    });
    expect(applyUpgradeCard(sDirect, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sDirect, 'ballistics-skewer-rupture', FULL_POOL)).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      spawnTarget(sDirect, { hp: 10_000, maxHp: 10_000, y: roadDistToY(140 + i * 70) });
    }
    const hDirect = fireSingleVolleyAndCollectHits(sDirect, TURRET_X, roadDistToY(450), 80);
    expect(hDirect.length).toBe(5);
    expect(hDirect[0]!.damage).toBeCloseTo(baseDmg * soloColdDirect * firstMult28, 2);
    for (let n = 1; n <= 4; n += 1) {
      const solo28 = 1 + n * perPierce28;
      const expectedCap = Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, soloColdDirect, solo28);
      expect(hDirect[n]!.damage).toBeCloseTo(baseDmg * expectedCap, 2);
      expect(hDirect[n]!.damage).toBeLessThan(baseDmg * soloColdDirect * solo28 - 5);
    }

    // (b) Shield damage on pierced targets under #07 + #28 capped at jointShieldCap (2.1605x, NOT 2.55x..3.72x!)
    const sShield = makeTestState('ridgebreaker', 94311, {
      damage: baseDmg,
      heatPerShot: 0,
      pierce: 3,
      range: 1_400,
    });
    expect(applyUpgradeCard(sShield, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sShield, 'ballistics-skewer-rupture', FULL_POOL)).toBe(true);
    spawnTarget(sShield, { hp: 10_000, maxHp: 10_000, y: roadDistToY(140) });
    spawnTarget(sShield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(210),
    });
    spawnTarget(sShield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(280),
    });
    const hShield = fireSingleVolleyAndCollectHits(sShield, TURRET_X, roadDistToY(320), 80);
    expect(hShield.length).toBe(3);
    expect(hShield[1]!.shieldDamage).toBeCloseTo(baseDmg * jointShieldCap, 2);
    expect(hShield[2]!.shieldDamage).toBeCloseTo(baseDmg * jointShieldCap, 2);

    // (c) Solo #28 & warm-zone #07 + #28 unchanged!
    const sSolo28 = makeTestState('ridgebreaker', 94312, {
      damage: baseDmg,
      heatPerShot: 0,
      pierce: 2,
    });
    expect(applyUpgradeCard(sSolo28, 'ballistics-skewer-rupture', FULL_POOL)).toBe(true);
    spawnTarget(sSolo28, { hp: 10_000, maxHp: 10_000, y: roadDistToY(140) });
    spawnTarget(sSolo28, { hp: 10_000, maxHp: 10_000, y: roadDistToY(210) });
    spawnTarget(sSolo28, { hp: 10_000, maxHp: 10_000, y: roadDistToY(280) });
    const hSolo28 = fireSingleVolleyAndCollectHits(sSolo28, TURRET_X, roadDistToY(320), 80);
    expect(hSolo28[0]!.damage).toBeCloseTo(baseDmg * firstMult28, 2);
    expect(hSolo28[1]!.damage).toBeCloseTo(baseDmg * (1 + perPierce28), 2);
    expect(hSolo28[2]!.damage).toBeCloseTo(baseDmg * (1 + 2 * perPierce28), 2);
  });

  it('BM-3.3 caps #07 x #30 vacuum_slipstream_lane direct & shield multipliers (and stacked #07+#12+#28+#30+#32) while preserving solo #30 & warm shots', () => {
    const baseDmg = 100;
    const vacMult30 = 1 + VACUUM_30_EFF.bossInLaneDamageBonus;
    const expectedDirectCap30 = Math.max(
      MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
      soloColdDirect,
      vacMult30,
    );

    const injectLane = (s: SimState, yStart: number, yEnd: number) => {
      s.vacuumLanes = [
        {
          id: 9431,
          x0: TURRET_X,
          y0: yStart,
          x1: TURRET_X,
          y1: yEnd,
          halfWidthPx: 60,
          remainingTicks: 120,
          maxTicks: 120,
          createdAtTick: s.tick,
        },
      ];
    };

    // (a) Boss in vacuum lane under #07 + #30: direct capped at 1.65x (NOT 1.49 * 1.35 = 2.0115x!)
    const sBoss = makeTestState('ashlance', 94320, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(sBoss, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBoss, 'ballistics-vacuum-slipstream', FULL_POOL)).toBe(true);
    injectLane(sBoss, roadDistToY(120), roadDistToY(320));
    spawnTarget(sBoss, { isBoss: true, hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    const hBoss = fireSingleVolleyAndCollectHits(sBoss, TURRET_X, roadDistToY(200), 60);
    expect(hBoss[0]!.damage).toBeCloseTo(baseDmg * expectedDirectCap30, 2);
    expect(hBoss[0]!.damage).toBeLessThan(baseDmg * soloColdDirect * vacMult30 - 10);

    // (b) Shielded Boss in vacuum lane under #07 + #30: shield capped at jointShieldCap (2.1605x, NOT 2.9167x!)
    const sBossShield = makeTestState('ashlance', 94321, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(sBossShield, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBossShield, 'ballistics-vacuum-slipstream', FULL_POOL)).toBe(true);
    injectLane(sBossShield, roadDistToY(120), roadDistToY(320));
    spawnTarget(sBossShield, {
      isBoss: true,
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      y: roadDistToY(200),
    });
    const hBossShield = fireSingleVolleyAndCollectHits(
      sBossShield,
      TURRET_X,
      roadDistToY(200),
      60,
    );
    expect(hBossShield[0]!.shieldDamage).toBeCloseTo(baseDmg * jointShieldCap, 2);
    expect(hBossShield[0]!.shieldDamage).toBeLessThan(
      baseDmg * soloColdTotalShield * vacMult30 - 20,
    );

    // (c) Solo #30 & warm #07 + #30 preserve full 1.35x in-lane bonus
    const sSolo30 = makeTestState('ashlance', 94322, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(sSolo30, 'ballistics-vacuum-slipstream', FULL_POOL)).toBe(true);
    injectLane(sSolo30, roadDistToY(120), roadDistToY(320));
    spawnTarget(sSolo30, { isBoss: true, hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    const hSolo30 = fireSingleVolleyAndCollectHits(sSolo30, TURRET_X, roadDistToY(200), 60);
    expect(hSolo30[0]!.damage).toBeCloseTo(baseDmg * vacMult30, 2);

    // (d) Stacked #07 + #12 + #28 + #30 + #32 in far vacuum lane on pierced target stays capped at 1.65x direct & 2.1605x shield!
    const synChoke = makeUnrestrictedCard(CHOKE_32_CARD, 'syn-bm-choke-32-stack');
    const synVac = makeUnrestrictedCard(VACUUM_30_CARD, 'syn-bm-vac-30-stack');
    const synSkew = makeUnrestrictedCard(SKEWER_28_CARD, 'syn-bm-skew-28-stack');
    const stackPool = [...FULL_POOL, synChoke, synVac, synSkew];
    const farDist = SNIPER_12_EFF.farThreshold + 80;
    const sStack = makeTestState(
      'ridgebreaker',
      94323,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, range: 1_400 },
      stackPool,
    );
    expect(applyUpgradeCard(sStack, 'chassis-cold-bore-chamber', stackPool)).toBe(true);
    expect(applyUpgradeCard(sStack, 'ballistics-sniper-horizon', stackPool)).toBe(true);
    expect(applyUpgradeCard(sStack, synSkew.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sStack, synVac.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sStack, synChoke.id, stackPool)).toBe(true);
    injectLane(sStack, roadDistToY(farDist - 40), roadDistToY(farDist + 140));
    spawnTarget(sStack, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist) });
    spawnTarget(sStack, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(farDist + 80),
    });
    const hStack = fireSingleVolleyAndCollectHits(
      sStack,
      TURRET_X,
      roadDistToY(farDist + 80),
      80,
    );
    expect(hStack.length).toBe(2);
    expect(hStack[1]!.shieldDamage).toBeCloseTo(baseDmg * jointShieldCap, 2);
  });

  it('BM-3.4 preserves exact 98 CardModifiers keys and twin-replay + JSON round-trip determinism', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const syn19 = makeSyntheticSplitterCard('syn-bm-det-19', {
      offspringKillCritPrimeCooldownSec: 0.4,
      critArmorShredBonusAtMaxStacks: 0.25,
    });
    const synVac = makeUnrestrictedCard(VACUUM_30_CARD, 'syn-bm-det-vac');
    const synSkew = makeUnrestrictedCard(SKEWER_28_CARD, 'syn-bm-det-skew');
    const detPool = [...FULL_POOL, syn19, synVac, synSkew];

    const buildState = (): SimState => {
      const s = makeTestState(
        'ashlance',
        94399,
        { damage: 80, heatPerShot: 5, coolRate: 8, pierce: 3, range: 1_400 },
        detPool,
      );
      expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', detPool)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-sniper-horizon', detPool)).toBe(true);
      expect(applyUpgradeCard(s, synSkew.id, detPool)).toBe(true);
      expect(applyUpgradeCard(s, synVac.id, detPool)).toBe(true);
      expect(applyUpgradeCard(s, 'tide-storm-pylon-surge', detPool)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower', detPool)).toBe(true);
      expect(applyUpgradeCard(s, syn19.id, detPool)).toBe(true);
      s.turret.heat = 26;
      spawnTarget(s, { archetype: 'spitter', isOffspring: true, hp: 30, maxHp: 30, y: roadDistToY(720) });
      spawnTarget(s, {
        hp: 800,
        maxHp: 800,
        armor: 60,
        shield: 200,
        maxShield: 200,
        shieldBlocksPierce: false,
        y: roadDistToY(780),
      });
      spawnTarget(s, { hp: 800, maxHp: 800, armor: 60, y: roadDistToY(840) });
      return s;
    };

    const sA = buildState();
    const sB = buildState();
    for (let t = 0; t < 25; t += 1) {
      stepSim(sA, { aimX: TURRET_X, aimY: roadDistToY(800), holdFire: t % 4 === 0 });
      stepSim(sB, { aimX: TURRET_X, aimY: roadDistToY(800), holdFire: t % 4 === 0 });
    }
    const midHash = hashSimState(sA);
    expect(midHash).toBe(hashSimState(sB));

    const sClone = JSON.parse(JSON.stringify(sA)) as SimState;
    expect(hashSimState(sClone)).toBe(midHash);
    for (let t = 0; t < 25; t += 1) {
      stepSim(sA, { aimX: TURRET_X, aimY: roadDistToY(800), holdFire: t % 3 === 0 });
      stepSim(sClone, { aimX: TURRET_X, aimY: roadDistToY(800), holdFire: t % 3 === 0 });
    }
    expect(hashSimState(sClone)).toBe(hashSimState(sA));
  });
});

describe('Core Slice BM R2 — Red-Team R1 regression closures (P1 #1/#2 & P2 #3/#4)', () => {
  it('BM-R2.1 [P1 #1]: #07+#12 pierce cap tracks realized cold pierce (preserves #07+#33+#12 terminal far-pierce & prevents +3 over-stack on farPierceBonus=2)', () => {
    const farDist = SNIPER_12_EFF.farThreshold + 80;
    // (a) #07 + #33 + #12 on ridgebreaker: #33 caps starting pierce at 2 so realizedColdPierce=0 -> #12 terminal far-pierce still fires!
    const sTerm = makeTestState('ridgebreaker', 94401, {
      damage: 40,
      heatPerShot: 0,
      coolRate: 0,
      spreadRad: 0,
      critChance: 0,
      range: 1_500,
    });
    expect(applyUpgradeCard(sTerm, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sTerm, 'ballistics-terminal-execution', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sTerm, 'ballistics-sniper-horizon', FULL_POOL)).toBe(true);
    sTerm.turret.heat = 0;
    const t1 = spawnTarget(sTerm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(360) });
    const t2 = spawnTarget(sTerm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(440) });
    const t3 = spawnTarget(sTerm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist) });
    const t4 = spawnTarget(sTerm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist + 70) });
    const hTerm = fireSingleVolleyAndCollectHits(sTerm, TURRET_X, t4.y, 120);
    expect(hTerm.length).toBe(4);
    expect(t1.hp).toBeLessThan(10_000);
    expect(t2.hp).toBeLessThan(10_000);
    expect(t3.hp).toBeLessThan(10_000);
    expect(t4.hp).toBeLessThan(10_000);

    // (b) ashrain (pierce=0, no #33) + #07 (+1) + synthetic #12 (farPierceBonus=2):
    // realizedColdPierce=1 < 2 -> far-zone adds ONLY delta (2 - 1 = +1), capping total bonus pierce at max(1,2)=+2 (3 hits, not 4!)
    const baseSniper12 = CARD_BY_ID['ballistics-sniper-horizon']!;
    const synSniper2: AnyUpgradeCardDef = {
      ...baseSniper12,
      id: 'syn-bm-r2-sniper-p2',
      ruleHook: {
        ...baseSniper12.ruleHook,
        effects: baseSniper12.ruleHook.effects.map((e) =>
          e.kind === 'long_range_acceleration' ? { ...e, farPierceBonus: 2 } : e,
        ),
      },
    };
    const poolP2 = [...FULL_POOL, synSniper2];
    const sOver = makeTestState(
      'ashrain',
      94402,
      { damage: 40, heatPerShot: 0, coolRate: 0, spreadRad: 0, critChance: 0, pierce: 0, range: 1_500 },
      poolP2,
    );
    expect(applyUpgradeCard(sOver, 'chassis-cold-bore-chamber', poolP2)).toBe(true);
    expect(applyUpgradeCard(sOver, synSniper2.id, poolP2)).toBe(true);
    sOver.turret.heat = 0;
    for (let k = 0; k < 4; k += 1) {
      spawnTarget(sOver, { hp: 10_000, maxHp: 10_000, y: roadDistToY(farDist + k * 70) });
    }
    const hOver = fireSingleVolleyAndCollectHits(
      sOver,
      TURRET_X,
      roadDistToY(farDist + 210),
      120,
    );
    expect(hOver.length).toBe(3);
  });

  it('BM-R2.2 [P1 #2]: standalone #14+#19 and warm #07+#14+#49+#19 preserve full warm shred while cold #07+#14+#49+#19 caps at 0.40', () => {
    const syn19 = makeSyntheticSplitterCard('syn-bm-r2-shred-19', {
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
      critArmorShredBonusAtMaxStacks: 0.3,
    });
    const aegis49 = findCard('survival-aegis-discharge');
    const aegis49Eff = getEffect(aegis49, 'aegis_shield_discharge');
    const pool = [...FULL_POOL, syn19];
    const baseDmg = 100;
    const critMult = 1.6;
    const armor = 100;
    const expectedMit = (raw: number, shred: number): number => {
      const effArmor = armor * (1 - Math.min(1, Math.max(0, shred)));
      return raw / (1 + effArmor / ARMOR_MITIGATION_SCALE);
    };
    const repairShred = REPAIR_14_EFF.postHoldArmorShredBonus ?? 0;
    const repairDmg = REPAIR_14_EFF.postHoldDamageMultiplier ?? 1;
    const shieldShred = aegis49Eff.empoweredArmorShredBonus;
    const shieldDmg = aegis49Eff.empoweredDamageMultiplier;

    // (a) Standalone #14 + #19 (NO #07): full shred baseArmorShred + repairShred + 0.30 (not clamped to 0.40!)
    const s1419 = makeTestState(
      'ashrain',
      94411,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0, coolRate: 0, spreadRad: 0 },
      pool,
    );
    expect(applyUpgradeCard(s1419, 'survival-recoil-bulwark', pool)).toBe(true);
    expect(applyUpgradeCard(s1419, syn19.id, pool)).toBe(true);
    s1419.cardMods.offspringHarvestStacks = s1419.cardMods.offspringMaxStacksPerTide;
    s1419.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 60;
    s1419.cardMods.fieldRepairPostHoldVolleysLeft = 4;
    const targetA = spawnTarget(s1419, { hp: 10_000, maxHp: 10_000, armor, y: roadDistToY(240) });
    const h1419 = fireSingleVolleyAndCollectHits(s1419, TURRET_X, targetA.y, 40);
    expect(h1419.length).toBe(1);
    expect(h1419[0]!.damage).toBeCloseTo(
      expectedMit(baseDmg * critMult * repairDmg, s1419.cardMods.baseArmorShred + repairShred + 0.3),
      2,
    );

    // (b) Warm #07 (heat=38%) + #14 + #49 + #19: warm zone preserves full shred (baseArmorShred + repairShred + shieldShred + 0.30)
    const sWarm = makeTestState(
      'ashrain',
      94413,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0, coolRate: 0, spreadRad: 0 },
      pool,
    );
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sWarm, 'survival-recoil-bulwark', pool)).toBe(true);
    expect(applyUpgradeCard(sWarm, aegis49.id, pool)).toBe(true);
    expect(applyUpgradeCard(sWarm, syn19.id, pool)).toBe(true);
    sWarm.turret.heat = (sWarm.turret.spec.maxHeat * (COLD_07_EFF.coldThreshold + 10)) / 100;
    sWarm.cardMods.offspringHarvestStacks = sWarm.cardMods.offspringMaxStacksPerTide;
    sWarm.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 60;
    sWarm.cardMods.fieldRepairPostHoldVolleysLeft = 4;
    sWarm.cardMods.ventBarrierHp = Math.max(sWarm.cardMods.ventBarrierHp, aegis49Eff.shieldCostPerTrigger * 2);
    sWarm.turret.throttleTier = 2;
    const targetW = spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, armor, y: roadDistToY(240) });
    const hWarm = fireSingleVolleyAndCollectHits(sWarm, TURRET_X, targetW.y, 40);
    expect(hWarm.length).toBe(1);
    expect(hWarm[0]!.damage).toBeCloseTo(
      expectedMit(
        baseDmg * critMult * repairDmg * shieldDmg,
        sWarm.cardMods.baseArmorShred + repairShred + shieldShred + 0.3,
      ),
      2,
    );

    // (c) Cold #07 + #14 + #49 + #19: combined card shred capped at MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS (0.40)
    const sCold = makeTestState(
      'ashrain',
      94412,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0, coolRate: 0, spreadRad: 0 },
      pool,
    );
    expect(applyUpgradeCard(sCold, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sCold, 'survival-recoil-bulwark', pool)).toBe(true);
    expect(applyUpgradeCard(sCold, aegis49.id, pool)).toBe(true);
    expect(applyUpgradeCard(sCold, syn19.id, pool)).toBe(true);
    sCold.turret.heat = 0;
    sCold.cardMods.offspringHarvestStacks = sCold.cardMods.offspringMaxStacksPerTide;
    sCold.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 60;
    sCold.cardMods.fieldRepairPostHoldVolleysLeft = 4;
    sCold.cardMods.ventBarrierHp = Math.max(sCold.cardMods.ventBarrierHp, aegis49Eff.shieldCostPerTrigger * 2);
    sCold.turret.throttleTier = 2;
    const targetB = spawnTarget(sCold, { hp: 10_000, maxHp: 10_000, armor, y: roadDistToY(240) });
    const hCold = fireSingleVolleyAndCollectHits(sCold, TURRET_X, targetB.y, 40);
    expect(hCold.length).toBe(1);
    const expectedColdDirect = Math.min(
      COLD_07_EFF.coldDamageMultiplier * repairDmg * shieldDmg,
      Math.max(
        MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
        COLD_07_EFF.coldDamageMultiplier,
        repairDmg,
        shieldDmg,
      ),
    );
    const expectedColdCardShred = Math.max(
      MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
      COLD_07_EFF.coldArmorShredBonus,
      repairShred,
      shieldShred,
    );
    expect(hCold[0]!.damage).toBeCloseTo(
      expectedMit(
        baseDmg * critMult * expectedColdDirect,
        sCold.cardMods.baseArmorShred + expectedColdCardShred,
      ),
      2,
    );
  });

  it('BM-R2.3 [P2 #3]: #58 Thermal Sink extra cooling never pulls turret heat across #07 coldThreshold into cold-bore on the crossing tick', () => {
    const s = makeTestState('ashrain', 94421, {
      maxHeat: 100,
      coolRate: 10,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower', FULL_POOL)).toBe(true);
    // Inject 2 active #58 thermal sink towers directly
    for (let i = 0; i < 2; i += 1) {
      s.deployables.push({
        id: 9500 + i,
        kind: 'thermal_sink_tower',
        x: TURRET_X + (i === 0 ? -40 : 40),
        y: roadDistToY(180),
        radius: 95 * ROAD_TO_WORLD_SCALE,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      });
    }
    const coldHeat = (s.turret.spec.maxHeat * COLD_07_EFF.coldThreshold) / 100;
    s.turret.heat = coldHeat + 0.15;
    expect(getThermalSinkBonusCoolRateExpansion(s)).toBeGreaterThan(0);
    stepSim(s, IDLE_INPUT);
    // Base passive cool (8.8/60 = 0.14667) leaves coldHeat + 0.00333 > coldHeat; #58 must clamp at coldFloor (> coldHeat), NOT cross <= coldHeat!
    expect(s.turret.heat).toBeGreaterThan(coldHeat);

    // Zero base coolRate: #58 alone starting at coldHeat + 0.01 must NOT cross <= coldHeat
    const sZero = makeTestState('ashrain', 94422, {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sZero, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sZero, 'chassis-thermal-sink-tower', FULL_POOL)).toBe(true);
    sZero.deployables.push({
      id: 9510,
      kind: 'thermal_sink_tower',
      x: TURRET_X,
      y: roadDistToY(180),
      radius: 95 * ROAD_TO_WORLD_SCALE,
      permanent: false,
      remainingTicks: 300,
      maxTicks: 300,
      actionCooldownTicks: 0,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: 0,
      side: 0,
    });
    const coldHeatZero = (sZero.turret.spec.maxHeat * COLD_07_EFF.coldThreshold) / 100;
    sZero.turret.heat = coldHeatZero + 0.01;
    stepSim(sZero, IDLE_INPUT);
    expect(sZero.turret.heat).toBeGreaterThan(coldHeatZero);
    expect(sZero.turret.heat).toBeLessThan(coldHeatZero + 0.01);
  });

  it('BM-R2.4 [P2 #4]: #19 primed cinderlob mortar transfers primed crit cleanly when an earlier blast target death-proc kills the closest target', () => {
    const syn19 = makeSyntheticSplitterCard('syn-bm-r2-mortar-19', {
      offspringKillCritPrimeCooldownSec: 0.5,
    });
    const pool = [...FULL_POOL, syn19];
    const s = makeTestState(
      'cinderlob',
      94431,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, coolRate: 0, spreadRad: 0, blastRadius: 80 },
      pool,
    );
    expect(applyUpgradeCard(s, syn19.id, pool)).toBe(true);
    expect(applyUpgradeCard(s, 'tide-storm-pylon-surge', pool)).toBe(true);
    s.cardMods.offspringKillCritPrimed = true;
    const aimY = roadDistToY(240);
    // id order: aFar (spitter, hp=10 -> dies first & triggers #48 chain killing aClose), aClose (closest, hp=5), aThird (hp=10000)
    spawnTarget(s, { archetype: 'spitter', hp: 10, maxHp: 10, x: TURRET_X + 25, y: aimY });
    spawnTarget(s, { hp: 5, maxHp: 5, x: TURRET_X + 2, y: aimY });
    spawnTarget(s, { hp: 10_000, maxHp: 10_000, x: TURRET_X - 25, y: aimY });
    const hits = fireSingleVolleyAndCollectHits(s, TURRET_X, aimY, 80);
    const mortarDirectCrits = hits.filter((h) => h.isCrit);
    expect(mortarDirectCrits.length).toBe(1);
  });
});
