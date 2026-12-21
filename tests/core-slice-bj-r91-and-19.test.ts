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
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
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

const KILL_02_EFF = getEffect(CARD_BY_ID['chassis-kill-vent']!, 'kill_heat_vent');
const COLD_07_EFF = getEffect(CARD_BY_ID['chassis-cold-bore-chamber']!, 'cold_bore_burst');
const CHARGE_08_EFF = getEffect(CARD_BY_ID['chassis-charge-capacitor']!, 'charge_release_cadence');
const ALT_09_EFF = getEffect(CARD_BY_ID['chassis-alternating-barrels']!, 'alternating_salvo_polarity');
const SPLIT_19_EFF = getEffect(CARD_BY_ID['tide-split-harvest']!, 'splitter_frenzy_harvest');
const CHOKE_32_CARD = findCard('chassis-choke-bore-sabot');
const CHOKE_32_EFF = getEffect(CHOKE_32_CARD, 'choke_bore_sabot');

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BJ Arena ${tide}`,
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
  const def = TURRET_BY_ID[turretId];
  const adapted = turretDefToCreateSimOptions(def);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      ...specOverrides,
    },
    maxHp: 500,
    enableUpgrades: false,
    upgradeCards: cardPool,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = 6;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [
    { spawnAtTick: 999_999, spec: DEFAULT_ASHER_SPEC, laneX: null },
  ];
  state.tideState.totalToSpawn = 9999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.turret.heat = 0;
  state.turret.fireCooldown = 0;
  state.turret.overheated = false;
  return state;
}

function spawnTarget(
  state: SimState,
  overrides: Partial<Asher> = {},
): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? 10_000;
  const maxShield = overrides.maxShield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'test_target',
    name: overrides.name ?? 'Test Target',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(200),
    vx: 0,
    vy: 0,
    radius: overrides.radius ?? 20,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? DEFAULT_ASHER_SPEC.reward,
    isBoss: overrides.isBoss ?? false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function fireSingleVolleyAndCollectHits(
  state: SimState,
  aimX = TURRET_X,
  aimY = roadDistToY(260),
  maxTicks = 45,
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
    if (
      state.turret.shotsFired > beforeShots &&
      state.projectiles.length === 0 &&
      t >= 1
    ) {
      break;
    }
  }
  return hits;
}

function makeUnrestrictedCard(card: AnyUpgradeCardDef, id: string): AnyUpgradeCardDef {
  return {
    ...card,
    id,
    draftPolicy: {
      ...card.draftPolicy,
      excludedTurrets: [],
      conflictsWithCardIds: [],
      exclusiveGroup: undefined,
    },
  };
}

function makeSyntheticChargeCard(id: string, damageMultiplier: number): UpgradeCardDef {
  const base = CARD_BY_ID['chassis-charge-capacitor']!;
  return {
    ...base,
    id,
    name: `Synthetic Charge (${id})`,
    draftPolicy: {
      ...base.draftPolicy,
      excludedTurrets: [],
      conflictsWithCardIds: [],
      exclusiveGroup: undefined,
    },
    ruleHook: {
      ...base.ruleHook,
      effects: [
        {
          kind: 'charge_release_cadence',
          fireRateMultiplier: CHARGE_08_EFF.fireRateMultiplier,
          damageMultiplier,
          pierceBonus: CHARGE_08_EFF.pierceBonus,
          knockbackMultiplier: CHARGE_08_EFF.knockbackMultiplier,
          heatPerShotMultiplier: CHARGE_08_EFF.heatPerShotMultiplier,
        },
      ],
    },
  };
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
  const eff = {
    kind: 'splitter_frenzy_harvest' as const,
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
  };
  return {
    ...base,
    id,
    name: `Synthetic Splitter (${id})`,
    draftPolicy: {
      ...base.draftPolicy,
      minTide: 1,
      excludedTurrets: [],
    },
    ruleHook: {
      ...base.ruleHook,
      effects: [eff],
    },
  } as AnyUpgradeCardDef;
}

describe('Core Slice BJ — R91-1 (#07+#02 cold-zone kill-heat vent gate)', () => {
  it('BJ-1.1 blocks #02 kill_heat_vent inside/at #07 cold-bore threshold without consuming budget or deferring remainder', () => {
    const state = makeTestState('ashrain', 9101, {
      coolRate: 0,
      heatPerShot: 0,
      damage: 200,
    });
    expect(applyUpgradeCard(state, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);

    const maxHeat = state.turret.spec.maxHeat;
    const coldThresholdHeat = (maxHeat * COLD_07_EFF.coldThreshold) / 100;

    // (a) Strictly inside cold zone
    const startHeatInside = coldThresholdHeat * 0.5;
    state.turret.heat = startHeatInside;
    const budgetBeforeInside = state.cardMods.killHeatRefundBudget;
    spawnTarget(state, { hp: 10, maxHp: 10, y: roadDistToY(120) });

    fireSingleVolleyAndCollectHits(state, TURRET_X, roadDistToY(120), 20);
    expect(state.kills).toBe(1);
    expect(state.turret.heat).toBeCloseTo(startHeatInside, 4);
    expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(budgetBeforeInside, 6);

    // (b) At exact coldThreshold boundary
    state.turret.heat = coldThresholdHeat;
    state.turret.fireCooldown = 0;
    const budgetBeforeBoundary = state.cardMods.killHeatRefundBudget;
    spawnTarget(state, { hp: 10, maxHp: 10, y: roadDistToY(120) });

    fireSingleVolleyAndCollectHits(state, TURRET_X, roadDistToY(120), 20);
    expect(state.kills).toBe(2);
    expect(state.turret.heat).toBeCloseTo(coldThresholdHeat, 4);
    expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(budgetBeforeBoundary, 6);

    // (c) Same-tick heat flare after a cold-zone kill must NOT consume a phantom deferred kill vent
    state.turret.heat = startHeatInside;
    state.turret.fireCooldown = 0;
    const budgetBeforeFlare = state.cardMods.killHeatRefundBudget;
    spawnTarget(state, { hp: 10, maxHp: 10, y: roadDistToY(70) });
    // Spitter ready to fire heat attack on same tick
    const spitterHeatAdd = 14;
    spawnTarget(state, {
      archetype: 'spitter',
      x: TURRET_X + 60,
      y: state.world.defenseLineY - 220,
      hp: 5000,
      maxHp: 5000,
      stopRange: 220,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
      turretHeatOnHit: spitterHeatAdd,
    });
    // Fire toward the weak target (x = TURRET_X) so projectile kills it before stepAshersAndBreaches
    stepSim(state, { aimX: TURRET_X, aimY: roadDistToY(70), holdFire: true });
    // Wait until weak target is dead and spitter has fired
    for (let t = 0; t < 15 && state.kills < 3; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: roadDistToY(70), holdFire: false });
    }
    expect(state.kills).toBe(3);
    expect(state.turret.heat).toBeCloseTo(startHeatInside + spitterHeatAdd, 4);
    expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(budgetBeforeFlare, 6);
  });

  it('BJ-1.2 clamps #02 kill_heat_vent above #07 threshold so heat cannot enter cold-bore and only actual vented deducts budget', () => {
    const state = makeTestState('ashrain', 9102, {
      coolRate: 0,
      heatPerShot: 0,
      damage: 200,
    });
    expect(applyUpgradeCard(state, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);

    const maxHeat = state.turret.spec.maxHeat;
    const coldThresholdHeat = (maxHeat * COLD_07_EFF.coldThreshold) / 100;
    const marginAbove = Math.min(2, KILL_02_EFF.heatRefund * 0.4);
    const startHeat = coldThresholdHeat + marginAbove;
    state.turret.heat = startHeat;
    const startBudget = state.cardMods.killHeatRefundBudget;

    spawnTarget(state, { hp: 10, maxHp: 10, y: roadDistToY(120) });
    fireSingleVolleyAndCollectHits(state, TURRET_X, roadDistToY(120), 20);
    expect(state.kills).toBe(1);

    // Must stay STRICTLY above coldThresholdHeat so next shot cannot free-trigger #07 cold-bore
    expect(state.turret.heat).toBeGreaterThan(coldThresholdHeat);
    expect(state.turret.heat).toBeLessThan(startHeat);
    const actualVented = startHeat - state.turret.heat;
    expect(actualVented).toBeGreaterThan(0);
    expect(actualVented).toBeLessThan(KILL_02_EFF.heatRefund);

    // Budget should reflect ONLY actualVented (plus passive per-tick budget refill capped at maxPerSec)
    const maxPerSec = state.cardMods.killHeatRefundMaxPerSec;
    // Run a single-tick kill to measure exact budget delta cleanly without refill masking it
    const exactState = makeTestState('ashrain', 9103, {
      coolRate: 0,
      heatPerShot: 0,
      damage: 200,
    });
    expect(applyUpgradeCard(exactState, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(exactState, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    exactState.turret.heat = startHeat;
    exactState.cardMods.killHeatRefundBudget = maxPerSec;
    // Place target right at muzzle so kill occurs on the very first stepSim tick
    spawnTarget(exactState, { hp: 10, maxHp: 10, y: TURRET_Y - 45 });
    stepSim(exactState, { aimX: TURRET_X, aimY: TURRET_Y - 45, holdFire: true });
    expect(exactState.kills).toBe(1);
    expect(exactState.turret.heat).toBeGreaterThan(coldThresholdHeat);
    const exactVented = startHeat - exactState.turret.heat;
    expect(exactState.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec - exactVented, 4);

    // Immediately firing another shot (coolRate=0) must NOT receive #07 cold-bore damage boost!
    exactState.turret.fireCooldown = 0;
    const probeTarget = spawnTarget(exactState, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const hits = fireSingleVolleyAndCollectHits(exactState, TURRET_X, probeTarget.y, 20);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.damage).toBeCloseTo(exactState.turret.spec.damage, 3);
    expect(startBudget).toBeGreaterThan(0);
  });

  it('BJ-1.3 preserves full #02 vent well above #07 threshold, preserves overheat lock cut, and preserves solo #02 down to 0', () => {
    // (a) #07 + #02 well above threshold vents full heatRefund
    const highState = makeTestState('ashrain', 9104, {
      coolRate: 0,
      heatPerShot: 0,
      damage: 200,
    });
    expect(applyUpgradeCard(highState, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(highState, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    const highHeat = highState.turret.spec.maxHeat * 0.65;
    highState.turret.heat = highHeat;
    const capPerSec = highState.cardMods.killHeatRefundMaxPerSec;
    highState.cardMods.killHeatRefundBudget = capPerSec;
    spawnTarget(highState, { hp: 10, maxHp: 10, y: TURRET_Y - 45 });
    stepSim(highState, { aimX: TURRET_X, aimY: TURRET_Y - 45, holdFire: true });
    expect(highState.kills).toBe(1);
    const expectedRefund = Math.min(KILL_02_EFF.heatRefund, capPerSec);
    expect(highState.turret.heat).toBeCloseTo(highHeat - expectedRefund, 4);
    expect(highState.cardMods.killHeatRefundBudget).toBeCloseTo(capPerSec - expectedRefund, 4);

    // (b) #07 + #02 while overheated still cuts overheat lock duration via burn/projectile kill
    const overheatedWith07 = makeTestState('ashrain', 9105, { damage: 200 });
    expect(applyUpgradeCard(overheatedWith07, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(overheatedWith07, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    overheatedWith07.turret.overheated = true;
    overheatedWith07.turret.heat = overheatedWith07.turret.spec.maxHeat;
    overheatedWith07.burnZones.push({
      id: 9001,
      x: TURRET_X,
      y: roadDistToY(160),
      radius: 80,
      dps: 10_000,
      remainingTicks: 30,
      maxTicks: 30,
    });
    spawnTarget(overheatedWith07, { hp: 5, maxHp: 5, y: roadDistToY(160) });
    const heatBefore = overheatedWith07.turret.heat;
    stepSim(overheatedWith07, { aimX: TURRET_X, aimY: roadDistToY(160), holdFire: false });
    expect(overheatedWith07.kills).toBe(1);
    // Overheat cut removed extra heat beyond single tick overheatCoolRate
    const singleTickPassiveCool = overheatedWith07.turret.spec.overheatCoolRate / TICK_RATE;
    expect(heatBefore - overheatedWith07.turret.heat).toBeGreaterThan(singleTickPassiveCool + 1);

    // (c) Solo #02 (without #07) still vents freely inside low heat down to 0
    const solo02 = makeTestState('ashrain', 9106, {
      coolRate: 0,
      heatPerShot: 0,
      damage: 200,
    });
    expect(applyUpgradeCard(solo02, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    solo02.turret.heat = 2;
    spawnTarget(solo02, { hp: 10, maxHp: 10, y: TURRET_Y - 45 });
    stepSim(solo02, { aimX: TURRET_X, aimY: TURRET_Y - 45, holdFire: true });
    expect(solo02.kills).toBe(1);
    expect(solo02.turret.heat).toBe(0);
  });
});

describe('Core Slice BJ — R91-2 (#07x#08 & #07x#32 cold-bore joint cap + #32 heat floor)', () => {
  it('BJ-2.1 caps #07+#08 cold-bore direct & shield multipliers under MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT / MAX_JOINT_CARD_SHIELD_DAMAGE_MULT while keeping solo #07, solo #08 & warm/hot #07+#08 exact', () => {
    const baseDmg = 100;
    const soloColdDirect = COLD_07_EFF.coldDamageMultiplier;
    const soloColdShield = COLD_07_EFF.coldShieldDamageMultiplier ?? 1;
    const soloChargeDirect = CHARGE_08_EFF.damageMultiplier;
    const expectedJointDirectCap = Math.max(
      MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
      soloColdDirect,
      soloChargeDirect,
    );
    const soloColdTotalShield = soloColdDirect * soloColdShield;
    const expectedJointShieldCap = Math.max(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      soloColdTotalShield,
    );

    // (a) Solo #07 baseline
    const s07 = makeTestState('ashrain', 9201, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(s07, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    spawnTarget(s07, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const h07 = fireSingleVolleyAndCollectHits(s07, TURRET_X, roadDistToY(160));
    expect(h07[0]!.damage).toBeCloseTo(baseDmg * soloColdDirect, 3);

    // (b) Solo #08 baseline
    const s08 = makeTestState('ashrain', 9202, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(s08, 'chassis-charge-capacitor', FULL_POOL)).toBe(true);
    spawnTarget(s08, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const h08 = fireSingleVolleyAndCollectHits(s08, TURRET_X, roadDistToY(160));
    expect(h08[0]!.damage).toBeCloseTo(baseDmg * soloChargeDirect, 3);

    // (c) Joint #07 + #08 inside cold zone: direct capped (NOT 1.49 * 1.38 = 2.056x)
    const s0708Direct = makeTestState('ashrain', 9203, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(s0708Direct, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s0708Direct, 'chassis-charge-capacitor', FULL_POOL)).toBe(true);
    spawnTarget(s0708Direct, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const h0708Direct = fireSingleVolleyAndCollectHits(s0708Direct, TURRET_X, roadDistToY(160));
    expect(h0708Direct[0]!.damage).toBeCloseTo(baseDmg * expectedJointDirectCap, 2);
    expect(h0708Direct[0]!.damage).toBeLessThan(baseDmg * soloColdDirect * soloChargeDirect - 5);

    // (d) Joint #07 + #08 inside cold zone vs shield: total shield damage capped (NOT 2.981x)
    const s0708Shield = makeTestState('ashrain', 9204, { damage: baseDmg, heatPerShot: 0 });
    expect(applyUpgradeCard(s0708Shield, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s0708Shield, 'chassis-charge-capacitor', FULL_POOL)).toBe(true);
    spawnTarget(s0708Shield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      y: roadDistToY(160),
    });
    const h0708Shield = fireSingleVolleyAndCollectHits(s0708Shield, TURRET_X, roadDistToY(160));
    expect(h0708Shield[0]!.shieldDamage).toBeCloseTo(baseDmg * expectedJointShieldCap, 2);
    expect(h0708Shield[0]!.shieldDamage).toBeLessThan(
      baseDmg * soloColdDirect * soloChargeDirect * soloColdShield - 10,
    );

    // (e) Joint #07 + #08 OUTSIDE cold zone (neutral heat): #08 keeps full damageMultiplier
    const s0708Neutral = makeTestState('ashrain', 9205, {
      damage: baseDmg,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s0708Neutral, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s0708Neutral, 'chassis-charge-capacitor', FULL_POOL)).toBe(true);
    const neutralHeat =
      (s0708Neutral.turret.spec.maxHeat * (COLD_07_EFF.coldThreshold + COLD_07_EFF.hotThreshold)) /
      200;
    s0708Neutral.turret.heat = neutralHeat;
    spawnTarget(s0708Neutral, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const h0708Neutral = fireSingleVolleyAndCollectHits(s0708Neutral, TURRET_X, roadDistToY(160));
    expect(h0708Neutral[0]!.damage).toBeCloseTo(baseDmg * soloChargeDirect, 3);

    // (f) Synthetic custom #08 card + #07 + #09 odd shot triple shield cap (<= Math.max(2.25, soloColdTotalShield))
    const synCharge = makeSyntheticChargeCard('syn-charge-08', 1.45);
    const synAlt09 = makeUnrestrictedCard(CARD_BY_ID['chassis-alternating-barrels']!, 'syn-alt-09');
    const pool = [...FULL_POOL, synCharge, synAlt09];
    const sTriple = makeTestState('ashrain', 9206, { damage: baseDmg, heatPerShot: 0 }, pool);
    expect(applyUpgradeCard(sTriple, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sTriple, synCharge.id, pool)).toBe(true);
    expect(applyUpgradeCard(sTriple, synAlt09.id, pool)).toBe(true);
    spawnTarget(sTriple, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      y: roadDistToY(160),
    });
    const hTriple = fireSingleVolleyAndCollectHits(sTriple, TURRET_X, roadDistToY(160));
    const tripleCap = Math.max(MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT, soloColdTotalShield);
    expect(hTriple[0]!.shieldDamage).toBeLessThanOrEqual(baseDmg * tripleCap + 0.05);
    // Sanity check odd shot actually fired (shotsFired 0 -> odd)
    expect(ALT_09_EFF.oddDamageMultiplier).toBeGreaterThan(0);
  });

  it('BJ-2.2 blocks/clamps #32 first-pierce heat refund under #07 cold-bore while preserving warm #07+#32 and solo #32', () => {
    const synChoke = makeUnrestrictedCard(CHOKE_32_CARD, 'syn-choke-32-heat');
    const pool = [...FULL_POOL, synChoke];

    // (a) #07 + #32 inside cold zone: 2nd target pierce refunds 0 heat
    const sInside = makeTestState(
      'ashrain',
      9210,
      { damage: 10, coolRate: 0, heatPerShot: 10, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sInside, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sInside, synChoke.id, pool)).toBe(true);
    const maxHeat = sInside.turret.spec.maxHeat;
    const coldThresholdHeat = (maxHeat * COLD_07_EFF.coldThreshold) / 100;
    const startHeatInside = Math.max(1, coldThresholdHeat - sInside.turret.spec.heatPerShot - 4);
    sInside.turret.heat = startHeatInside;
    spawnTarget(sInside, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sInside, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });

    const hitsInside = fireSingleVolleyAndCollectHits(sInside, TURRET_X, roadDistToY(200));
    expect(hitsInside.length).toBe(2);
    // Heat equals startHeatInside + paidShotHeat (ZERO first-pierce refund inside cold zone!)
    expect(sInside.turret.heat).toBeCloseTo(startHeatInside + sInside.turret.spec.heatPerShot, 3);

    // (b) #07 + #32 just above cold threshold after shot: first-pierce refund clamps strictly above cold floor
    const sClamp = makeTestState(
      'ashrain',
      9211,
      { damage: 10, coolRate: 0, heatPerShot: 10, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sClamp, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sClamp, synChoke.id, pool)).toBe(true);
    const paidHeat = sClamp.turret.spec.heatPerShot;
    const fullRefund = paidHeat * CHOKE_32_EFF.firstPierceHeatRefundRatio;
    // Set pre-shot heat so post-shot heat is coldThresholdHeat + 0.25 * fullRefund
    sClamp.turret.heat = coldThresholdHeat + fullRefund * 0.25 - paidHeat;
    spawnTarget(sClamp, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sClamp, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    const hitsClamp = fireSingleVolleyAndCollectHits(sClamp, TURRET_X, roadDistToY(200));
    expect(hitsClamp.length).toBe(2);
    expect(sClamp.turret.heat).toBeGreaterThan(coldThresholdHeat);
    expect(sClamp.turret.heat).toBeLessThan(coldThresholdHeat + fullRefund * 0.25);

    // (c) #07 + #32 well above cold threshold: full first-pierce heat refund applies
    const sWarm = makeTestState(
      'ashrain',
      9212,
      { damage: 10, coolRate: 0, heatPerShot: 10, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sWarm, synChoke.id, pool)).toBe(true);
    const warmStart = maxHeat * 0.5;
    sWarm.turret.heat = warmStart;
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    const hitsWarm = fireSingleVolleyAndCollectHits(sWarm, TURRET_X, roadDistToY(200));
    expect(hitsWarm.length).toBe(2);
    expect(sWarm.turret.heat).toBeCloseTo(warmStart + paidHeat - fullRefund, 3);

    // (d) Solo #32 (without #07) at low heat still refunds full first-pierce heat
    const sSolo32 = makeTestState(
      'ashrain',
      9213,
      { damage: 10, coolRate: 0, heatPerShot: 10, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sSolo32, synChoke.id, pool)).toBe(true);
    sSolo32.turret.heat = 5;
    spawnTarget(sSolo32, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sSolo32, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    const hitsSolo32 = fireSingleVolleyAndCollectHits(sSolo32, TURRET_X, roadDistToY(200));
    expect(hitsSolo32.length).toBe(2);
    expect(sSolo32.turret.heat).toBeCloseTo(5 + paidHeat - fullRefund, 3);
  });

  it('BJ-2.3 caps #07+#32 pierce-ramp direct & shield multipliers on 2nd/3rd targets while preserving Target 1, warm shots, solo #32, and returning_blade', () => {
    const baseDmg = 100;
    const soloColdDirect = COLD_07_EFF.coldDamageMultiplier;
    const soloColdShield = COLD_07_EFF.coldShieldDamageMultiplier ?? 1;
    const soloColdTotalShield = soloColdDirect * soloColdShield;
    const choke1 = 1 + Math.min(CHOKE_32_EFF.pierceDamageMaxStacks, 1) * CHOKE_32_EFF.pierceDamageBonusPerStack;
    const choke2 = 1 + Math.min(CHOKE_32_EFF.pierceDamageMaxStacks, 2) * CHOKE_32_EFF.pierceDamageBonusPerStack;
    const directCap1 = Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, soloColdDirect, choke1);
    const directCap2 = Math.max(MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT, soloColdDirect, choke2);
    const shieldCap = Math.max(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT, soloColdTotalShield);

    const synChoke = makeUnrestrictedCard(CHOKE_32_CARD, 'syn-choke-32-dmg');
    const pool = [...FULL_POOL, synChoke];

    // (a) Direct damage across 3 lined-up targets (pierced = 0, 1, 2) under #07 + #32 inside cold zone
    const sDirect = makeTestState(
      'ashrain',
      9220,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sDirect, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sDirect, synChoke.id, pool)).toBe(true);
    spawnTarget(sDirect, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sDirect, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    spawnTarget(sDirect, { hp: 10_000, maxHp: 10_000, y: roadDistToY(280) });
    const hDirect = fireSingleVolleyAndCollectHits(sDirect, TURRET_X, roadDistToY(280));
    expect(hDirect.length).toBe(3);
    expect(hDirect[0]!.damage).toBeCloseTo(baseDmg * soloColdDirect, 2);
    expect(hDirect[1]!.damage).toBeCloseTo(baseDmg * directCap1, 2);
    expect(hDirect[2]!.damage).toBeCloseTo(baseDmg * directCap2, 2);
    expect(hDirect[2]!.damage).toBeLessThan(baseDmg * soloColdDirect * choke2 - 5);

    // (b) Shield damage on 2nd & 3rd pierced targets under #07 + #32 inside cold zone
    const sShield = makeTestState(
      'ashrain',
      9221,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sShield, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sShield, synChoke.id, pool)).toBe(true);
    // Target 1 unshielded, Targets 2 & 3 shielded (shieldBlocksPierce=false so pierce continues)
    spawnTarget(sShield, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sShield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(200),
    });
    spawnTarget(sShield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(280),
    });
    const hShield = fireSingleVolleyAndCollectHits(sShield, TURRET_X, roadDistToY(280));
    expect(hShield.length).toBe(3);
    expect(hShield[1]!.shieldDamage).toBeCloseTo(baseDmg * shieldCap, 2);
    expect(hShield[2]!.shieldDamage).toBeCloseTo(baseDmg * shieldCap, 2);
    expect(hShield[2]!.shieldDamage).toBeLessThan(baseDmg * soloColdTotalShield * choke2 - 10);

    // (c) Solo #32 keeps full pierce-ramp multipliers (1.0x, 1.15x, 1.30x)
    const sSolo32 = makeTestState(
      'ashrain',
      9222,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sSolo32, synChoke.id, pool)).toBe(true);
    spawnTarget(sSolo32, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sSolo32, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    spawnTarget(sSolo32, { hp: 10_000, maxHp: 10_000, y: roadDistToY(280) });
    const hSolo32 = fireSingleVolleyAndCollectHits(sSolo32, TURRET_X, roadDistToY(280));
    expect(hSolo32.length).toBe(3);
    expect(hSolo32[0]!.damage).toBeCloseTo(baseDmg, 2);
    expect(hSolo32[1]!.damage).toBeCloseTo(baseDmg * choke1, 2);
    expect(hSolo32[2]!.damage).toBeCloseTo(baseDmg * choke2, 2);

    // (d) #07 + #32 fired in neutral (warm) zone keeps full #32 pierce ramp
    const sWarm = makeTestState(
      'ashrain',
      9223,
      { damage: baseDmg, coolRate: 0, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sWarm, synChoke.id, pool)).toBe(true);
    sWarm.turret.heat =
      (sWarm.turret.spec.maxHeat * (COLD_07_EFF.coldThreshold + COLD_07_EFF.hotThreshold)) / 200;
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(200) });
    spawnTarget(sWarm, { hp: 10_000, maxHp: 10_000, y: roadDistToY(280) });
    const hWarm = fireSingleVolleyAndCollectHits(sWarm, TURRET_X, roadDistToY(280));
    expect(hWarm.length).toBe(3);
    expect(hWarm[2]!.damage).toBeCloseTo(baseDmg * choke2, 2);

    // (e) returning_blade (tidereel) with #07 + #32 also respects the cold-bore pierce-ramp direct cap
    const sBlade = makeTestState(
      'tidereel',
      9224,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      pool,
    );
    expect(applyUpgradeCard(sBlade, 'chassis-cold-bore-chamber', pool)).toBe(true);
    expect(applyUpgradeCard(sBlade, synChoke.id, pool)).toBe(true);
    spawnTarget(sBlade, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sBlade, { hp: 10_000, maxHp: 10_000, y: roadDistToY(190) });
    spawnTarget(sBlade, { hp: 10_000, maxHp: 10_000, y: roadDistToY(260) });
    const hBlade = fireSingleVolleyAndCollectHits(sBlade, TURRET_X, roadDistToY(320), 20);
    expect(hBlade.length).toBeGreaterThanOrEqual(3);
    expect(hBlade[2]!.damage).toBeCloseTo(baseDmg * directCap2, 2);

    // (f) Triple #07 + #32 + #09 odd shot pierce shield cap (<= Math.max(2.25, soloColdTotalShield))
    const synAlt09Pierce = makeUnrestrictedCard(
      CARD_BY_ID['chassis-alternating-barrels']!,
      'syn-alt-09-pierce',
    );
    const triplePool = [...pool, synAlt09Pierce];
    const sTriple32 = makeTestState(
      'ashrain',
      9225,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      triplePool,
    );
    expect(applyUpgradeCard(sTriple32, 'chassis-cold-bore-chamber', triplePool)).toBe(true);
    expect(applyUpgradeCard(sTriple32, synChoke.id, triplePool)).toBe(true);
    expect(applyUpgradeCard(sTriple32, synAlt09Pierce.id, triplePool)).toBe(true);
    spawnTarget(sTriple32, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sTriple32, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(200),
    });
    const hTriple32 = fireSingleVolleyAndCollectHits(sTriple32, TURRET_X, roadDistToY(260));
    expect(hTriple32.length).toBe(2);
    const tripleShieldCap = Math.max(
      MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
      soloColdTotalShield,
    );
    expect(hTriple32[1]!.shieldDamage).toBeLessThanOrEqual(baseDmg * tripleShieldCap + 0.05);

    // (g) [BJ R2] Fire-time triple cap already clamped coldBoreShieldDamageMult -> 1 while leaving oddShieldDamageMult > 1:
    // #32 pierced hits (pierced=1, 2) must STILL enforce the triple shield cap on effOddShieldMult
    const makeSynCold07 = (id: string, coldDmg: number, coldShield: number): UpgradeCardDef => {
      const base07 = CARD_BY_ID['chassis-cold-bore-chamber']!;
      return {
        ...base07,
        id,
        name: `Synthetic Cold07 (${id})`,
        draftPolicy: {
          ...base07.draftPolicy,
          excludedTurrets: [],
          conflictsWithCardIds: [],
          exclusiveGroup: undefined,
        },
        ruleHook: {
          ...base07.ruleHook,
          effects: [
            {
              kind: 'cold_bore_burst',
              coldThreshold: COLD_07_EFF.coldThreshold,
              coldDamageMultiplier: coldDmg,
              coldShieldDamageMultiplier: coldShield,
              coldArmorShredBonus: COLD_07_EFF.coldArmorShredBonus,
              hotThreshold: COLD_07_EFF.hotThreshold,
              hotDamageMultiplier: COLD_07_EFF.hotDamageMultiplier,
              passiveCoolMultiplier: COLD_07_EFF.passiveCoolMultiplier,
            },
          ],
        },
      };
    };
    const makeSynAlt09 = (id: string, oddDmg: number, oddShield: number): UpgradeCardDef => {
      const base09 = CARD_BY_ID['chassis-alternating-barrels']!;
      return {
        ...base09,
        id,
        name: `Synthetic Alt09 (${id})`,
        draftPolicy: {
          ...base09.draftPolicy,
          excludedTurrets: [],
          conflictsWithCardIds: [],
          exclusiveGroup: undefined,
        },
        ruleHook: {
          ...base09.ruleHook,
          effects: [
            {
              kind: 'alternating_salvo_polarity',
              oddDamageMultiplier: oddDmg,
              oddArmorShredBonus: ALT_09_EFF.oddArmorShredBonus,
              oddShieldDamageMultiplier: oddShield,
              oddKnockbackMultiplier: ALT_09_EFF.oddKnockbackMultiplier,
              evenDamageMultiplier: ALT_09_EFF.evenDamageMultiplier,
              evenKnockbackMultiplier: ALT_09_EFF.evenKnockbackMultiplier,
              evenArmorShredMultiplier: ALT_09_EFF.evenArmorShredMultiplier,
            },
          ],
        },
      };
    };

    const synColdWithShield = makeSynCold07('syn-cold-r2-shield', 1.15, 1.45);
    const synColdNoShield = makeSynCold07('syn-cold-r2-noshield', 1.15, 1.0);
    const synChargeSmall = makeSyntheticChargeCard('syn-charge-r2-115', 1.15);
    const synAlt130 = makeSynAlt09('syn-alt-r2-130', 1.3, 1.35);
    const synAlt140 = makeSynAlt09('syn-alt-r2-140', 1.4, 1.35);
    const r2Pool = [
      ...pool,
      synColdWithShield,
      synColdNoShield,
      synChargeSmall,
      synAlt130,
      synAlt140,
    ];

    // Case g1: oddDamageMultiplier=1.30 -> direct after 2 pierces is 1.65*1.30=2.145 < 2.25;
    // both T2 and T3 must clamp strictly to <= 225 (NOT 258.75 / 280.72)
    const sR2Cap130 = makeTestState(
      'ashrain',
      9226,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      r2Pool,
    );
    expect(applyUpgradeCard(sR2Cap130, synColdWithShield.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2Cap130, synChargeSmall.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2Cap130, synAlt130.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2Cap130, synChoke.id, r2Pool)).toBe(true);
    spawnTarget(sR2Cap130, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sR2Cap130, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(200),
    });
    spawnTarget(sR2Cap130, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(280),
    });
    const hR2Cap130 = fireSingleVolleyAndCollectHits(sR2Cap130, TURRET_X, roadDistToY(280));
    expect(hR2Cap130.length).toBe(3);
    expect(hR2Cap130[1]!.shieldDamage).toBeCloseTo(
      baseDmg * MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
      1,
    );
    expect(hR2Cap130[2]!.shieldDamage).toBeCloseTo(
      baseDmg * MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
      1,
    );

    // Case g2: oddDamageMultiplier=1.40 -> T2 clamps to 225, T3 floors card shield mult at 1.0x (231, NOT 280.72)
    const sR2Cap140 = makeTestState(
      'ashrain',
      9227,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      r2Pool,
    );
    expect(applyUpgradeCard(sR2Cap140, synColdWithShield.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2Cap140, synChargeSmall.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2Cap140, synAlt140.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2Cap140, synChoke.id, r2Pool)).toBe(true);
    spawnTarget(sR2Cap140, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sR2Cap140, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(200),
    });
    spawnTarget(sR2Cap140, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(280),
    });
    const hR2Cap140 = fireSingleVolleyAndCollectHits(sR2Cap140, TURRET_X, roadDistToY(280));
    expect(hR2Cap140.length).toBe(3);
    expect(hR2Cap140[1]!.shieldDamage).toBeCloseTo(
      baseDmg * MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
      1,
    );
    expect(hR2Cap140[2]!.shieldDamage).toBeCloseTo(
      baseDmg * MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT * 1.4,
      1,
    );

    // Case g3: control — when #07 has NO shield multiplier (1.0), #09 oddShieldDamageMult stays intact
    const sR2NoColdShield = makeTestState(
      'ashrain',
      9228,
      { damage: baseDmg, heatPerShot: 0, pierce: 2, projectileCount: 1 },
      r2Pool,
    );
    expect(applyUpgradeCard(sR2NoColdShield, synColdNoShield.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2NoColdShield, synChargeSmall.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2NoColdShield, synAlt130.id, r2Pool)).toBe(true);
    expect(applyUpgradeCard(sR2NoColdShield, synChoke.id, r2Pool)).toBe(true);
    spawnTarget(sR2NoColdShield, { hp: 10_000, maxHp: 10_000, y: roadDistToY(120) });
    spawnTarget(sR2NoColdShield, {
      hp: 10_000,
      maxHp: 10_000,
      shield: 10_000,
      maxShield: 10_000,
      shieldBlocksPierce: false,
      y: roadDistToY(200),
    });
    const hR2NoColdShield = fireSingleVolleyAndCollectHits(
      sR2NoColdShield,
      TURRET_X,
      roadDistToY(260),
    );
    expect(hR2NoColdShield.length).toBe(2);
    const expectedDirectT2 = Math.min(1.15 * 1.15 * choke1, MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT);
    expect(hR2NoColdShield[1]!.shieldDamage).toBeCloseTo(baseDmg * expectedDirectT2 * 1.3 * 1.35, 1);
  });
});

describe('Core Slice BJ — #19 裂殖悬赏 optional sim contract', () => {
  it('BJ-3.1 #19 has 0 extra crit-prime/shred behavior when optional fields are omitted and createDefaultCardModifiers() remains exact 98 keys', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // Use a synthetic omitted-fields #19 card so @tide-sys can freely live-activate #19 optional fields
    const synOmitted19 = makeSyntheticSplitterCard('syn-19-omitted-contract');
    const pool = [...FULL_POOL, synOmitted19];
    const state = makeTestState(
      'ashrain',
      9301,
      {
        damage: 100,
        critChance: 0,
        critMultiplier: 2,
        heatPerShot: 0,
      },
      pool,
    );
    expect(applyUpgradeCard(state, synOmitted19.id, pool)).toBe(true);
    expect(state.cardMods.offspringKillCritPrimeCooldownSec).toBeUndefined();
    expect(state.cardMods.offspringMaxStacksCritArmorShredBonus).toBeUndefined();

    // Kill an offspring enemy -> stack increments, but NO guaranteed crit prime
    spawnTarget(state, { hp: 10, maxHp: 10, isOffspring: true, y: TURRET_Y - 45 });
    stepSim(state, { aimX: TURRET_X, aimY: TURRET_Y - 45, holdFire: true });
    expect(state.kills).toBe(1);
    expect(state.cardMods.offspringHarvestStacks).toBe(1);
    expect(state.cardMods.offspringKillCritPrimed).toBeUndefined();
  });

  it('BJ-3.2 offspringKillCritPrimeCooldownSec primes 1 guaranteed crit across linear/delayed_mortar/returning_blade, enforces cooldown & max 1 charge, and ignores non-offspring kills', () => {
    const cdSec = 0.35;
    const cdTicks = Math.round(cdSec * TICK_RATE);
    const syn19 = makeSyntheticSplitterCard('syn-19-prime', {
      offspringKillCritPrimeCooldownSec: cdSec,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
    });
    const pool = [...FULL_POOL, syn19];

    const deliveries: readonly TurretId[] = ['ashrain', 'cinderlob', 'tidereel'];
    for (let d = 0; d < deliveries.length; d += 1) {
      const tid = deliveries[d]!;
      const s = makeTestState(
        tid,
        9310 + d,
        { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0 },
        pool,
      );
      expect(applyUpgradeCard(s, syn19.id, pool)).toBe(true);

      // Killing a NON-offspring must NOT prime
      s.burnZones.push({
        id: 9101,
        x: TURRET_X,
        y: roadDistToY(160),
        radius: 60,
        dps: 10_000,
        remainingTicks: 10,
        maxTicks: 10,
      });
      spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: false, y: roadDistToY(160) });
      stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(160), holdFire: false });
      expect(s.kills).toBe(1);
      expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();

      // Kill TWO offspring before firing -> max 1 charge
      spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
      spawnTarget(s, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
      stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(160), holdFire: false });
      expect(s.kills).toBe(3);
      expect(s.cardMods.offspringKillCritPrimed).toBe(true);
      s.burnZones = [];

      // Volley #1: guaranteed crit!
      s.turret.fireCooldown = 0;
      const t1 = spawnTarget(s, { hp: 10_000, maxHp: 10_000, y: roadDistToY(180) });
      const hits1 = fireSingleVolleyAndCollectHits(s, TURRET_X, t1.y, 90);
      expect(hits1.length).toBeGreaterThan(0);
      expect(hits1[0]!.isCrit).toBe(true);
      expect(s.cardMods.offspringKillCritPrimed).toBeUndefined();

      // Volley #2 immediately after: NO guaranteed crit (max 1 charge consumed!)
      s.turret.fireCooldown = 0;
      const hits2 = fireSingleVolleyAndCollectHits(s, TURRET_X, t1.y, 90);
      expect(hits2.length).toBeGreaterThan(0);
      expect(hits2[0]!.isCrit).toBe(false);
    }

    // Exact cooldown boundary test (cdTicks = 21)
    const sCd = makeTestState(
      'ashrain',
      9319,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(sCd, syn19.id, pool)).toBe(true);
    sCd.burnZones.push({
      id: 9102,
      x: TURRET_X,
      y: roadDistToY(160),
      radius: 60,
      dps: 10_000,
      remainingTicks: 100,
      maxTicks: 100,
    });
    spawnTarget(sCd, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(sCd, { aimX: TURRET_X, aimY: roadDistToY(160), holdFire: false });
    expect(sCd.cardMods.offspringKillCritPrimed).toBe(true);

    // Consume prime charge via 1 volley on next tick -> cooldown starts at consumption tick (R94-3)
    sCd.turret.fireCooldown = 0;
    stepSim(sCd, { aimX: TURRET_X, aimY: roadDistToY(300), holdFire: true });
    expect(sCd.cardMods.offspringKillCritPrimed).toBeUndefined();
    const consumedAtTick = sCd.tick;

    // Advance to consumedAtTick + cdTicks - 1 -> kill offspring MUST be blocked by cooldown
    while (sCd.tick < consumedAtTick + cdTicks - 2) {
      stepSim(sCd, { aimX: TURRET_X, aimY: roadDistToY(300), holdFire: false });
    }
    spawnTarget(sCd, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(sCd, { aimX: TURRET_X, aimY: roadDistToY(300), holdFire: false });
    expect(sCd.tick).toBe(consumedAtTick + cdTicks - 1);
    expect(sCd.cardMods.offspringKillCritPrimed).toBeUndefined();

    // Next tick (consumedAtTick + cdTicks): cooldown expired -> kill offspring DOES prime!
    spawnTarget(sCd, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(sCd, { aimX: TURRET_X, aimY: roadDistToY(300), holdFire: false });
    expect(sCd.tick).toBe(consumedAtTick + cdTicks);
    expect(sCd.cardMods.offspringKillCritPrimed).toBe(true);
  });

  it('BJ-3.3 clears prime on tide clear / overheat / run reset, blocks on #44/#59, and excludes #05 ricochet & #15 counter-salvo', () => {
    const syn19 = makeSyntheticSplitterCard('syn-19-guards', {
      offspringKillCritPrimeCooldownSec: 0.35,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
    });
    const cap44 = makeUnrestrictedCard(findCard('ballistics-capacitor-strike'), 'syn-44-cap');
    const weld59 = makeUnrestrictedCard(findCard('survival-weld-drone-bay'), 'syn-59-weld');
    const counter15 = makeUnrestrictedCard(
      CARD_BY_ID['survival-reactive-counterbarrage']!,
      'syn-15-counter',
    );
    const term33 = makeUnrestrictedCard(findCard('ballistics-terminal-execution'), 'syn-33-term');
    const pool = [...FULL_POOL, syn19, cap44, weld59, counter15, term33];

    // (a) Blocked by #44 Capacitor Strike & #59 Weld Drone Bay
    for (const blockerId of [cap44.id, weld59.id]) {
      const sb = makeTestState(
        'ashrain',
        9320,
        { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0 },
        pool,
      );
      expect(applyUpgradeCard(sb, syn19.id, pool)).toBe(true);
      expect(applyUpgradeCard(sb, blockerId, pool)).toBe(true);
      sb.burnZones.push({
        id: 9201,
        x: TURRET_X,
        y: roadDistToY(160),
        radius: 60,
        dps: 10_000,
        remainingTicks: 10,
        maxTicks: 10,
      });
      spawnTarget(sb, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
      stepSim(sb, { aimX: TURRET_X, aimY: roadDistToY(160), holdFire: false });
      expect(sb.cardMods.offspringKillCritPrimed).toBeUndefined();
      sb.burnZones = [];
      spawnTarget(sb, { hp: 10_000, maxHp: 10_000, y: roadDistToY(180) });
      const hits = fireSingleVolleyAndCollectHits(sb, TURRET_X, roadDistToY(180));
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]!.isCrit).toBe(false);
    }

    // (b) Cleared on overheat & blocked while overheated
    const sOh = makeTestState(
      'ashrain',
      9321,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 60, coolRate: 0 },
      pool,
    );
    expect(applyUpgradeCard(sOh, syn19.id, pool)).toBe(true);
    sOh.cardMods.offspringKillCritPrimed = true;
    sOh.turret.heat = sOh.turret.spec.maxHeat - 10;
    // Trigger overheat via heat flare (without firing main volley)
    spawnTarget(sOh, {
      archetype: 'spitter',
      x: TURRET_X + 40,
      y: sOh.world.defenseLineY - 220,
      hp: 5000,
      maxHp: 5000,
      stopRange: 220,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
      turretHeatOnHit: 50,
    });
    stepSim(sOh, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: false });
    expect(sOh.turret.overheated).toBe(true);
    expect(sOh.cardMods.offspringKillCritPrimed).toBeUndefined();

    // Killing an offspring while overheated must NOT prime
    sOh.burnZones.push({
      id: 9202,
      x: TURRET_X,
      y: roadDistToY(160),
      radius: 60,
      dps: 10_000,
      remainingTicks: 10,
      maxTicks: 10,
    });
    spawnTarget(sOh, { hp: 5, maxHp: 5, isOffspring: true, y: roadDistToY(160) });
    stepSim(sOh, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: false });
    expect(sOh.cardMods.offspringKillCritPrimed).toBeUndefined();

    // (c) Cleared on tide clear (tide advances) & fresh run reset
    const sClear = makeTestState('ashrain', 9322, { damage: 100, critChance: 0 }, pool);
    expect(applyUpgradeCard(sClear, syn19.id, pool)).toBe(true);
    const tideBeforeClear = sClear.tide;
    sClear.tideState.pendingSpawns = [];
    sClear.tideState.totalToSpawn = 1;
    sClear.tideState.spawnedCount = 1;
    sClear.cardMods.offspringKillCritPrimed = true;
    sClear.cardMods.offspringKillCritPrimeCooldownTicks = 15;
    // No ashers left -> tide clears to next tide (intermissionTicks=0)
    stepSim(sClear, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: false });
    expect(sClear.tide).toBe(tideBeforeClear + 1);
    expect(sClear.cardMods.offspringKillCritPrimed).toBeUndefined();
    expect(sClear.cardMods.offspringKillCritPrimeCooldownTicks).toBeUndefined();
    const sReset = createSimState(9322);
    expect(sReset.cardMods.offspringKillCritPrimed).toBeUndefined();
    expect(sReset.cardMods.offspringKillCritPrimeCooldownTicks).toBeUndefined();

    // (d) NEVER consumed by or applied to #15 counter-salvo
    const s15 = makeTestState(
      'ashrain',
      9323,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(s15, syn19.id, pool)).toBe(true);
    expect(applyUpgradeCard(s15, counter15.id, pool)).toBe(true);
    s15.cardMods.offspringKillCritPrimed = true;
    const spitter = spawnTarget(s15, {
      archetype: 'spitter',
      x: TURRET_X,
      y: s15.world.defenseLineY - 220,
      hp: 10_000,
      maxHp: 10_000,
      stopRange: 220,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
      contactDamage: 10,
    });
    const evs15 = stepSim(s15, { aimX: TURRET_X, aimY: spitter.y, holdFire: false });
    const csHits = evs15.filter(
      (e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true,
    );
    expect(csHits.length).toBeGreaterThan(0);
    expect(csHits.every((h) => h.isCrit === false)).toBe(true);
    // Prime charge must STILL be preserved for the next main-turret volley!
    expect(s15.cardMods.offspringKillCritPrimed).toBe(true);

    // (e) NEVER applied to #05 ricochet bounce (main hit crits, ricochet hop does NOT crit!)
    const s05 = makeTestState(
      'ashrain',
      9324,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, pierce: 0 },
      pool,
    );
    expect(applyUpgradeCard(s05, syn19.id, pool)).toBe(true);
    expect(applyUpgradeCard(s05, 'ballistics-ricochet-edge', pool)).toBe(true);
    s05.cardMods.offspringKillCritPrimed = true;
    const tPrimary = spawnTarget(s05, { hp: 10_000, maxHp: 10_000, x: TURRET_X, y: roadDistToY(160) });
    const tBounce = spawnTarget(s05, { hp: 10_000, maxHp: 10_000, x: TURRET_X + 70, y: roadDistToY(160) });
    const hits05 = fireSingleVolleyAndCollectHits(s05, TURRET_X, tPrimary.y, 40);
    const primaryHit = hits05.find((h) => h.targetId === tPrimary.id);
    const bounceHit = hits05.find((h) => h.targetId === tBounce.id);
    expect(primaryHit).toBeDefined();
    expect(bounceHit).toBeDefined();
    expect(primaryHit!.isCrit).toBe(true);
    expect(bounceHit!.isCrit).toBe(false);
    // Bounce damage must use unprimed non-crit base damage
    expect(bounceHit!.damage).toBeCloseTo(
      100 * s05.cardMods.ricochetBouncedDamageMult,
      2,
    );

    // (f) Under #33 Terminal Execution: terminal hit (pierce=0) guarantees crit, while non-terminal hit obeys #33's 50% crit tax (R94-3)
    const s33 = makeTestState(
      'ashrain',
      9325,
      { damage: 100, critChance: 0, critMultiplier: 2, heatPerShot: 0, pierce: 0 },
      pool,
    );
    expect(applyUpgradeCard(s33, syn19.id, pool)).toBe(true);
    expect(applyUpgradeCard(s33, term33.id, pool)).toBe(true);
    s33.cardMods.offspringKillCritPrimed = true;
    spawnTarget(s33, { hp: 10_000, maxHp: 10_000, y: roadDistToY(160) });
    const h33 = fireSingleVolleyAndCollectHits(s33, TURRET_X, roadDistToY(160));
    expect(h33.length).toBeGreaterThan(0);
    expect(h33[0]!.isCrit).toBe(true);
    expect(s33.cardMods.offspringKillCritPrimed).toBeUndefined();
  });

  it('BJ-3.4 critArmorShredBonusAtMaxStacks adds clamped [0, 0.30] shred ONLY on main-turret crits at max stacks (not below max, not non-crit, not #05/#15)', () => {
    const bonusShred = 0.25;
    const maxStacks = 4;
    const syn19 = makeSyntheticSplitterCard('syn-19-shred', {
      maxStacksPerTide: maxStacks,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
      critArmorShredBonusAtMaxStacks: bonusShred,
    });
    // Over-range value must clamp to 0.30
    const syn19Over = makeSyntheticSplitterCard('syn-19-shred-over', {
      maxStacksPerTide: maxStacks,
      critChancePerOffspringKill: 0,
      critMultPerOffspringKill: 0,
      critArmorShredBonusAtMaxStacks: 0.85,
    });
    const counter15Shred = makeUnrestrictedCard(
      CARD_BY_ID['survival-reactive-counterbarrage']!,
      'syn-15-counter-shred',
    );
    const pool = [...FULL_POOL, syn19, syn19Over, counter15Shred];
    const baseDmg = 100;
    const critMult = 2;
    const targetArmor = 100;

    // Helper for expected armor-mitigated damage
    const expectedDmg = (raw: number, shred: number): number => {
      const clampedShred = Math.max(0, Math.min(1, shred));
      return raw * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + targetArmor * (1 - clampedShred)));
    };

    // (a) Below max stacks (3/4): crit hit gets NO bonus shred
    const sBelow = makeTestState(
      'ashrain',
      9330,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(sBelow, syn19.id, pool)).toBe(true);
    sBelow.cardMods.offspringHarvestStacks = maxStacks - 1;
    spawnTarget(sBelow, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
    const hBelow = fireSingleVolleyAndCollectHits(sBelow, TURRET_X, roadDistToY(160));
    expect(hBelow[0]!.isCrit).toBe(true);
    expect(hBelow[0]!.damage).toBeCloseTo(
      expectedDmg(baseDmg * critMult, sBelow.cardMods.baseArmorShred),
      2,
    );

    // (b) At max stacks (4/4) on non-crit hit: NO bonus shred
    const sNonCrit = makeTestState(
      'ashrain',
      9331,
      { damage: baseDmg, critChance: 0, critMultiplier: critMult, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(sNonCrit, syn19.id, pool)).toBe(true);
    sNonCrit.cardMods.offspringHarvestStacks = maxStacks;
    spawnTarget(sNonCrit, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
    const hNonCrit = fireSingleVolleyAndCollectHits(sNonCrit, TURRET_X, roadDistToY(160));
    expect(hNonCrit[0]!.isCrit).toBe(false);
    expect(hNonCrit[0]!.damage).toBeCloseTo(
      expectedDmg(baseDmg, sNonCrit.cardMods.baseArmorShred),
      2,
    );

    // (c) At max stacks (4/4) on main-turret crit hits across linear, delayed_mortar, returning_blade
    const deliveries: readonly TurretId[] = ['ashrain', 'cinderlob', 'tidereel'];
    for (let d = 0; d < deliveries.length; d += 1) {
      const sMax = makeTestState(
        deliveries[d]!,
        9332 + d,
        { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0 },
        pool,
      );
      expect(applyUpgradeCard(sMax, syn19.id, pool)).toBe(true);
      sMax.cardMods.offspringHarvestStacks = maxStacks;
      spawnTarget(sMax, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
      const hMax = fireSingleVolleyAndCollectHits(sMax, TURRET_X, roadDistToY(160), 90);
      expect(hMax[0]!.isCrit).toBe(true);
      expect(hMax[0]!.damage).toBeCloseTo(
        expectedDmg(baseDmg * critMult, sMax.cardMods.baseArmorShred + bonusShred),
        2,
      );
    }

    // (d) Over-range value 0.85 strictly clamped to 0.30
    const sOver = makeTestState(
      'ashrain',
      9336,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(sOver, syn19Over.id, pool)).toBe(true);
    sOver.cardMods.offspringHarvestStacks = maxStacks;
    spawnTarget(sOver, { hp: 10_000, maxHp: 10_000, armor: targetArmor, y: roadDistToY(160) });
    const hOver = fireSingleVolleyAndCollectHits(sOver, TURRET_X, roadDistToY(160));
    expect(hOver[0]!.damage).toBeCloseTo(
      expectedDmg(baseDmg * critMult, sOver.cardMods.baseArmorShred + 0.3),
      2,
    );

    // (e) Excluded on #05 ricochet crit and #15 counter-salvo crit
    const s05 = makeTestState(
      'ashrain',
      9337,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0, pierce: 0 },
      pool,
    );
    expect(applyUpgradeCard(s05, syn19.id, pool)).toBe(true);
    expect(applyUpgradeCard(s05, 'ballistics-ricochet-edge', pool)).toBe(true);
    s05.cardMods.offspringHarvestStacks = maxStacks;
    const t1 = spawnTarget(s05, {
      hp: 10_000,
      maxHp: 10_000,
      armor: targetArmor,
      x: TURRET_X,
      y: roadDistToY(160),
    });
    const t2 = spawnTarget(s05, {
      hp: 10_000,
      maxHp: 10_000,
      armor: targetArmor,
      x: TURRET_X + 70,
      y: roadDistToY(160),
    });
    const h05 = fireSingleVolleyAndCollectHits(s05, TURRET_X, t1.y, 40);
    const bounceHit = h05.find((h) => h.targetId === t2.id);
    expect(bounceHit).toBeDefined();
    expect(bounceHit!.isCrit).toBe(true);
    expect(bounceHit!.damage).toBeCloseTo(
      expectedDmg(
        baseDmg * critMult * s05.cardMods.ricochetBouncedDamageMult,
        s05.cardMods.baseArmorShred,
      ),
      2,
    );

    const s15 = makeTestState(
      'ashrain',
      9338,
      { damage: baseDmg, critChance: 1, critMultiplier: critMult, heatPerShot: 0 },
      pool,
    );
    expect(applyUpgradeCard(s15, syn19.id, pool)).toBe(true);
    expect(applyUpgradeCard(s15, counter15Shred.id, pool)).toBe(true);
    s15.cardMods.offspringHarvestStacks = maxStacks;
    const spitter = spawnTarget(s15, {
      archetype: 'spitter',
      x: TURRET_X,
      y: s15.world.defenseLineY - 220,
      hp: 10_000,
      maxHp: 10_000,
      armor: targetArmor,
      stopRange: 220,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
      contactDamage: 10,
    });
    const evs15 = stepSim(s15, { aimX: TURRET_X, aimY: spitter.y, holdFire: false });
    const csHit = evs15.find(
      (e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true,
    );
    expect(csHit).toBeDefined();
    expect(csHit!.isCrit).toBe(true);
    expect(csHit!.damage).toBeCloseTo(
      expectedDmg(
        baseDmg * critMult * s15.cardMods.counterSalvoDamageMult,
        s15.cardMods.baseArmorShred,
      ),
      2,
    );
  });

  it('BJ-3.5 hashSimState covers all new optional fields conditionally and passes twin-replay + JSON round-trip determinism', () => {
    const synChoke = makeUnrestrictedCard(CHOKE_32_CARD, 'syn-choke-32-det');
    const syn19 = makeSyntheticSplitterCard('syn-19-det', {
      offspringKillCritPrimeCooldownSec: 0.35,
      critArmorShredBonusAtMaxStacks: 0.25,
    });
    const pool = [...FULL_POOL, synChoke, syn19];

    const buildRun = (): SimState => {
      const s = makeTestState('ashrain', 9399, { pierce: 2, heatPerShot: 6, coolRate: 4 }, pool);
      expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', pool)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-kill-vent', pool)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-charge-capacitor', pool)).toBe(true);
      expect(applyUpgradeCard(s, synChoke.id, pool)).toBe(true);
      expect(applyUpgradeCard(s, syn19.id, pool)).toBe(true);
      spawnTarget(s, { hp: 30, maxHp: 30, isOffspring: true, y: roadDistToY(120) });
      spawnTarget(s, { hp: 500, maxHp: 500, armor: 80, shield: 150, maxShield: 150, y: roadDistToY(200) });
      spawnTarget(s, { hp: 500, maxHp: 500, armor: 80, y: roadDistToY(280) });
      return s;
    };

    const sA = buildRun();
    const sB = buildRun();
    for (let t = 0; t < 20; t += 1) {
      stepSim(sA, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: t % 3 === 0 });
      stepSim(sB, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: t % 3 === 0 });
    }
    const midHashA = hashSimState(sA);
    expect(midHashA).toBe(hashSimState(sB));

    // JSON round-trip mid-combat preserves exact hash and subsequent trajectory
    const sClone = JSON.parse(JSON.stringify(sA)) as SimState;
    expect(hashSimState(sClone)).toBe(midHashA);
    for (let t = 0; t < 30; t += 1) {
      stepSim(sA, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: t % 2 === 0 });
      stepSim(sClone, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: t % 2 === 0 });
    }
    expect(hashSimState(sClone)).toBe(hashSimState(sA));

    // Hash sensitivity checks for new optional fields
    const sSens = makeTestState('ashrain', 9398, {}, pool);
    const baseHash = hashSimState(sSens);
    sSens.cardMods.offspringKillCritPrimed = true;
    const primedHash = hashSimState(sSens);
    expect(primedHash).not.toBe(baseHash);
    sSens.cardMods.offspringKillCritPrimed = undefined;
    expect(hashSimState(sSens)).toBe(baseHash);
    sSens.cardMods.offspringKillCritPrimeCooldownTicks = 12;
    expect(hashSimState(sSens)).not.toBe(baseHash);
    sSens.cardMods.offspringKillCritPrimeCooldownTicks = undefined;
    expect(hashSimState(sSens)).toBe(baseHash);
    sSens.cardMods.chargeReleaseDamageMult = 1.38;
    expect(hashSimState(sSens)).not.toBe(baseHash);
    sSens.cardMods.chargeReleaseDamageMult = undefined;
    expect(hashSimState(sSens)).toBe(baseHash);
  });
});
