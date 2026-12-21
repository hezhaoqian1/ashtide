import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  REDLINE_MIN_RATIO,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  getThrottleTierSpec,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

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

const KILL_VENT_02_EFF = getEffect(CARD_BY_ID['chassis-kill-vent']!, 'kill_heat_vent');
const COLD_07_EFF = getEffect(CARD_BY_ID['chassis-cold-bore-chamber']!, 'cold_bore_burst');
const COUNTER_15_EFF = getEffect(
  CARD_BY_ID['survival-reactive-counterbarrage']!,
  'hit_triggered_counter_salvo',
);
const GEARSHIFT_21_EFF = getEffect(
  findCard('chassis-gearshift-surge'),
  'throttle_gearshift_surge',
);
const QUENCH_23_EFF = getEffect(findCard('chassis-quench-discharge'), 'quench_discharge_cone');
const CRYO_26_EFF = getEffect(
  BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!,
  'cryo_inversion_redline',
);
const STORM_48_EFF = getEffect(findCard('tide-storm-pylon-surge'), 'storm_pylon_surge_tide');

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

function roadDistToY(distRoadUnits: number): number {
  return TURRET_Y - distRoadUnits * ROAD_TO_WORLD_SCALE;
}

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BL Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  specOverrides: Partial<TurretSpec> = {},
  pool: readonly AnyUpgradeCardDef[] = FULL_POOL,
): SimState {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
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
    upgradeCards: pool,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = 6;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [
    { spawnAtTick: 1_000_000, spec: DEFAULT_ASHER_SPEC, laneX: TURRET_X },
  ];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.cinderlets = [];
  state.filaments = [];
  state.turret.heat = 0;
  state.turret.fireCooldown = 0;
  state.turret.overheated = false;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 5_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? `SliceBLTarget #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(240),
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? speed,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    shieldDamageReduction: overrides.shieldDamageReduction ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed,
    contactDamage: overrides.contactDamage ?? 16,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function armGearshiftSurge(state: SimState, originTier: 0 | 1 | 2 | 3 | 4 = 0): void {
  const em = state.expansionMods!;
  em.gearshiftSurgeActive = true;
  em.gearshiftSurgeOriginTier = originTier;
  em.gearshiftSurgeWindowTicks = 48;
  em.gearshiftSurgeExpireTicks = 48;
  em.gearshiftSurgeShotsUsed = 0;
}

describe('Core Slice BL — R93-1 [P1]: #23 Quench skips cleanly when #22/#26 locks cooling to 0', () => {
  it('BL-1.1 skips #23 trigger completely inside #22 Redline (0 CD, 0 recovery fire-rate tax, #16 ventBarrierArmed intact, 0 cone) across ashrain/ashlance/tidereel', () => {
    for (const tid of ['ashrain', 'ashlance', 'tidereel'] as const) {
      const s = createArenaState(93101, tid, {
        maxHeat: 100,
        coolRate: 0,
        heatPerShot: 0,
        damage: 40,
      });
      expect(applyUpgradeCard(s, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      s.turret.throttleTier = 2;
      s.turret.heat = 75; // inside #22 Redline (>= 70%)
      s.cardMods.ventBarrierArmed = true;

      const target = injectAsher(s, { x: TURRET_X, y: 700, hp: 500, maxHp: 500 });
      const evs = stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
      const quenchEvs = evs.filter((e) => e.type === 'quench_cone');

      expect(quenchEvs.length, `${tid} #22+#23 locked must emit 0 quench_cone`).toBe(0);
      expect(s.turret.heat, `${tid} heat unchanged`).toBeCloseTo(75, 4);
      expect(s.expansionMods!.quenchCooldownTicks, `${tid} must NOT consume CD`).toBe(0);
      expect(s.expansionMods!.quenchRecoveryTicks, `${tid} must NOT impose recovery tax`).toBe(0);
      expect(s.cardMods.ventBarrierArmed, `${tid} must NOT disarm #16 ventBarrierArmed`).toBe(true);
      expect(target.hp, `${tid} target untouched`).toBe(500);
    }

    // Below Redline (65% >= 60% quench min, < 70% #22 Redline) -> triggers normally!
    const sBelow = createArenaState(93102, 'ashlance', {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 40,
    });
    expect(applyUpgradeCard(sBelow, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sBelow, 'chassis-redline-governor', FULL_POOL)).toBe(true);
    sBelow.turret.throttleTier = 2;
    sBelow.turret.heat = 65;
    sBelow.cardMods.ventBarrierArmed = true;
    injectAsher(sBelow, { x: TURRET_X, y: 700, hp: 500, maxHp: 500 });
    const evBelow = stepSim(sBelow, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    const qBelow = evBelow.filter((e) => e.type === 'quench_cone');
    expect(qBelow.length).toBe(1);
    expect(sBelow.turret.heat).toBeLessThan(65);
    expect(sBelow.expansionMods!.quenchCooldownTicks).toBeGreaterThan(0);
    expect(sBelow.cardMods.ventBarrierArmed).toBe(false);
    expect(QUENCH_23_EFF.minHeatRatio).toBeGreaterThan(0);
  });

  it('BL-1.2 skips #23 completely when forced inside #26 Cryo Redline (0 CD, 0 recovery, #16 barrier intact)', () => {
    const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;
    const s = createArenaState(93103, 'ashlance', {
      maxHeat: 100,
      coolRate: 0,
      heatPerShot: 0,
      damage: 40,
    });
    expect(applyUpgradeCard(s, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
    s.expansionMods!.hasCryoInversion = true;
    s.turret.redlineMinRatio = CRYO_26_EFF.lowRedlineMinRatio;
    s.turret.redlineMaxRatio = CRYO_26_EFF.lowRedlineMaxRatio;
    s.expansionMods!.quenchMinHeatRatio = 0.2;
    s.turret.throttleTier = 2;
    s.turret.heat = cryoMaxPct - 5;
    s.cardMods.ventBarrierArmed = true;

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    expect(evs.filter((e) => e.type === 'quench_cone').length).toBe(0);
    expect(s.turret.heat).toBeCloseTo(cryoMaxPct - 5, 4);
    expect(s.expansionMods!.quenchCooldownTicks).toBe(0);
    expect(s.expansionMods!.quenchRecoveryTicks).toBe(0);
    expect(s.cardMods.ventBarrierArmed).toBe(true);
  });
});

describe('Core Slice BL — R93-2 [P1]: #07 x #21 cold-bore crit clamp & >= 0.85x heat floor', () => {
  it('BL-2.1 suppresses #21 bonusCritChance and raises #21 cold-zone heatMult floor to >= 0.85 while preserving solo #21 & warm/hot #07+#21', () => {
    const tier2BaseHeat = 10 * getThrottleTierSpec(2).heatPerShotMult;
    const expectedColdHeatMult = Math.max(GEARSHIFT_21_EFF.surgeHeatMultiplier, 0.85);

    // (a) Cold-bore #07 + #21: heatPerShot >= 0.85x (NOT 0.65x) AND 0 crits across 60 trials with base critChance=0!
    let coldCrits = 0;
    for (let trial = 0; trial < 60; trial += 1) {
      const s = createArenaState(93200 + trial, 'ashlance', {
        damage: 100,
        projectileCount: 1,
        projectileSpeed: 40_000,
        pierce: 0,
        heatPerShot: 10,
        coolRate: 0,
        critChance: 0,
      });
      expect(applyUpgradeCard(s, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
      s.turret.throttleTier = 2;
      s.turret.heat = 0;
      armGearshiftSurge(s, 0);
      const t = injectAsher(s, { hp: 5_000, maxHp: 5_000 });
      stepSim(s, { aimX: TURRET_X, aimY: t.y, holdFire: true, throttleTier: 2 });
      if (trial === 0) {
        expect(s.turret.heat).toBeCloseTo(tier2BaseHeat * expectedColdHeatMult, 4);
        expect(s.turret.heat).toBeGreaterThan(tier2BaseHeat * GEARSHIFT_21_EFF.surgeHeatMultiplier + 1);
      }
      const dmg = 5_000 - t.hp;
      if (dmg > 100 * MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT + 1) {
        coldCrits += 1;
      }
    }
    expect(coldCrits, '#07+#21 in cold-bore must suppress #21 bonusCritChance to 0').toBe(0);

    // (b) Origin-flick-stripped #21 (originTier=4) inside cold-bore STILL obeys >= 0.85x heat floor
    const sFlick = createArenaState(93280, 'ashlance', {
      damage: 100,
      heatPerShot: 10,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sFlick, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sFlick, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
    sFlick.turret.throttleTier = 2;
    sFlick.turret.heat = 0;
    armGearshiftSurge(sFlick, 4);
    stepSim(sFlick, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 2 });
    expect(sFlick.turret.heat).toBeCloseTo(tier2BaseHeat * expectedColdHeatMult, 4);

    // (c) Solo #21 & Warm/Hot #07+#21 keep full surgeHeatMultiplier (0.65x) & full +14% bonusCritChance!
    const sSolo21 = createArenaState(93281, 'ashlance', {
      damage: 100,
      heatPerShot: 10,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sSolo21, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
    sSolo21.turret.throttleTier = 2;
    sSolo21.turret.heat = 0;
    armGearshiftSurge(sSolo21, 0);
    stepSim(sSolo21, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 2 });
    expect(sSolo21.turret.heat).toBeCloseTo(tier2BaseHeat * GEARSHIFT_21_EFF.surgeHeatMultiplier, 4);

    let warmCrits = 0;
    const warmStartHeat = (COLD_07_EFF.coldThreshold + COLD_07_EFF.hotThreshold) * 0.5;
    for (let trial = 0; trial < 80; trial += 1) {
      const sWarm = createArenaState(93300 + trial, 'ashlance', {
        damage: 100,
        projectileCount: 1,
        projectileSpeed: 40_000,
        pierce: 0,
        heatPerShot: 10,
        coolRate: 0,
        critChance: 0,
      });
      expect(applyUpgradeCard(sWarm, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(sWarm, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
      sWarm.turret.throttleTier = 2;
      sWarm.turret.heat = warmStartHeat;
      armGearshiftSurge(sWarm, 0);
      const t = injectAsher(sWarm, { hp: 5_000, maxHp: 5_000 });
      const evs = stepSim(sWarm, { aimX: TURRET_X, aimY: t.y, holdFire: true, throttleTier: 2 });
      if (trial === 0) {
        expect(sWarm.turret.heat - warmStartHeat).toBeCloseTo(
          tier2BaseHeat * GEARSHIFT_21_EFF.surgeHeatMultiplier,
          4,
        );
      }
      if (evs.some((e) => e.type === 'hit' && e.isCrit)) {
        warmCrits += 1;
      }
    }
    expect(warmCrits, 'warm-zone #07+#21 must preserve #21 bonusCritChance').toBeGreaterThan(0);
  });
});

describe('Core Slice BL — R93-4 [P2]: #26 Cryo smooth floor clamp + same-tick flare preHeat + untriggered scratch preservation', () => {
  const cryoMaxPct = CRYO_26_EFF.lowRedlineMaxRatio * 100;
  const maxPerSec02 = KILL_VENT_02_EFF.maxHeatRefundPerSec!;
  const vent02 = KILL_VENT_02_EFF.heatRefund;

  it('BL-3.1 #02/#48/#15 smoothly clamp to cryoFloor (35% + eps) in (35%, 41%] instead of dropping entire refund to 0, deducting only actual vented budget', () => {
    // (a) #02 at heat = 37 (in (35%, 40.8%]): smoothly clamps to > 35.0, < 37.0, and deducts only actual vented from budget!
    const s02 = createArenaState(93401, 'ashlance', {
      damage: 300,
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s02, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s02, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    const startHeat02 = cryoMaxPct + 2.0;
    s02.turret.heat = startHeat02;
    s02.cardMods.killHeatRefundBudget = maxPerSec02;
    const v02 = injectAsher(s02, { x: TURRET_X, y: 620, hp: 20, maxHp: 20 });
    stepSim(s02, { aimX: v02.x, aimY: v02.y, holdFire: true, throttleTier: 1 });
    expect(v02.hp).toBeLessThanOrEqual(0);
    expect(s02.turret.heat).toBeGreaterThan(cryoMaxPct);
    expect(s02.turret.heat).toBeLessThan(cryoMaxPct + 0.01);
    const actualVented02 = startHeat02 - s02.turret.heat;
    expect(actualVented02).toBeGreaterThan(1.9);
    expect(actualVented02).toBeLessThan(vent02);
    expect(s02.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - actualVented02, 3);

    // (b) #48 Storm Pylon killing spitter at heat = 37: smoothly clamps to > 35.0, < 35.01!
    const s48 = createArenaState(93402, 'ashlance', {
      damage: 300,
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s48, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s48, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    s48.turret.heat = cryoMaxPct + 2.0;
    const spitter = injectAsher(s48, {
      archetype: 'spitter',
      x: TURRET_X,
      y: 620,
      hp: 20,
      maxHp: 20,
    });
    stepSim(s48, { aimX: spitter.x, aimY: spitter.y, holdFire: true, throttleTier: 1 });
    expect(spitter.hp).toBeLessThanOrEqual(0);
    expect(s48.turret.heat).toBeGreaterThan(cryoMaxPct);
    expect(s48.turret.heat).toBeLessThan(cryoMaxPct + 0.01);
    expect(STORM_48_EFF.heatVentOnKill).toBeGreaterThan(2);

    // (c) #15 Counter Salvo at heat = 36.5: smoothly clamps to > 35.0, < 35.01!
    const s15 = createArenaState(93403, 'ashlance', {
      damage: 10,
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s15, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s15, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    s15.turret.heat = cryoMaxPct + 1.5;
    injectAsher(s15, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 10,
    });
    stepSim(s15, IDLE_INPUT);
    expect(s15.turret.heat).toBeGreaterThan(cryoMaxPct);
    expect(s15.turret.heat).toBeLessThan(cryoMaxPct + 0.01);
  });

  it('BL-3.2 #26 + same-tick +16 heat flare at curHeat=37 applies FULL deferred #02+#15 cooling (ending at 37+16-vent02-counter15, NOT discarding netHeat)', () => {
    const s = createArenaState(93410, 'ashlance', {
      damage: 300,
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    const startHeat = cryoMaxPct + 2.0; // 37
    const flareAmt = 16;
    s.turret.heat = startHeat;
    s.cardMods.killHeatRefundBudget = maxPerSec02;

    // Breacher 1 triggers #15 counter-shot which kills fragile target -> queues remainder beyond cryoFloor
    injectAsher(s, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 15,
    });
    injectAsher(s, { x: TURRET_X, y: DEFENSE_LINE_Y - 12, hp: 10, maxHp: 10 });
    // Breacher 2 delivers +16 heat flare on the same tick
    injectAsher(s, {
      x: TURRET_X + 120,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 20_000,
      maxHp: 20_000,
      speed: 60,
      vy: 60,
      contactDamage: 15,
      turretHeatOnHit: flareAmt,
    });

    stepSim(s, IDLE_INPUT);
    const expectedFinal = startHeat + flareAmt - COUNTER_15_EFF.heatRefundOnHit - vent02;
    expect(s.turret.heat).toBeCloseTo(expectedFinal, 3);
    expect(s.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - vent02, 3);
  });

  it('BL-3.3 pendingUntriggeredHeatRefundScratch is NOT prematurely zeroed when an earlier small flare is blocked by #26', () => {
    const s = createArenaState(93411, 'ashlance', {
      damage: 100,
      range: 10, // forces untriggered #15 path (no target in range for counter-shot)
      pierce: 0,
      projectileSpeed: 20_000,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
    s.turret.heat = 0;

    // Breacher 1 hits at heat=0 with no target -> queues pendingUntriggeredHeatRefundScratch
    injectAsher(s, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 15,
    });
    // Breacher 2 delivers +45 heat flare -> pushes 0 -> 45 (> 35), MUST consume untriggered #15 refund!
    injectAsher(s, {
      x: TURRET_X + 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 200,
      maxHp: 200,
      speed: 60,
      vy: 60,
      contactDamage: 15,
      turretHeatOnHit: 45,
    });

    stepSim(s, IDLE_INPUT);
    expect(s.turret.heat).toBeCloseTo(45 - COUNTER_15_EFF.heatRefundOnHit, 3);
    expect(s.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);
  });
});

describe('Core Slice BL — R170-6 [P2]: Single heat-flaring attack crossing #22 Redline cannot vent #15/#02/#48/#20 pre-flare', () => {
  const redlineMinPct = REDLINE_MIN_RATIO * 100;
  const maxPerSec02 = KILL_VENT_02_EFF.maxHeatRefundPerSec!;

  it('BL-4.1 single breacher or spitter attack pushing heat 65 + 15 = 80 >= 70 blocks #15 & #02 pre-flare refunds without wasting budget, while baseline (no #22) and non-crossing (40+15=55<70) keep full refunds', () => {
    const startHeat = redlineMinPct - 5; // 65
    const flareAmt = 15; // 65 + 15 = 80 >= 70

    // (a) Single heat-flaring breacher with #22 + #15 -> heat MUST end at 80 (NOT 77!)
    const runSingleBreach = (withGov: boolean, h0: number) => {
      const s = createArenaState(93501, 'ashlance', {
        damage: 100,
        coolRate: 0,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      if (withGov) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      }
      s.turret.heat = h0;
      injectAsher(s, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        hp: 200,
        maxHp: 200,
        speed: 60,
        vy: 60,
        contactDamage: 15,
        turretHeatOnHit: flareAmt,
      });
      injectAsher(s, { x: TURRET_X, y: 460, hp: 10_000, maxHp: 10_000 });
      stepSim(s, IDLE_INPUT);
      return s;
    };

    const sBreachNoGov = runSingleBreach(false, startHeat);
    expect(sBreachNoGov.turret.heat).toBeCloseTo(
      startHeat + flareAmt - COUNTER_15_EFF.heatRefundOnHit,
      3,
    );

    const sBreachGov = runSingleBreach(true, startHeat);
    expect(sBreachGov.turret.heat).toBeCloseTo(startHeat + flareAmt, 3);
    expect(sBreachGov.turret.inRedlineZone).toBe(true);

    // Non-crossing control with #22 (40 + 15 = 55 < 70): vents normally!
    const sBreachLow = runSingleBreach(true, 40);
    expect(sBreachLow.turret.heat).toBeCloseTo(40 + flareAmt - COUNTER_15_EFF.heatRefundOnHit, 3);

    // (b) Scorch-Hexer spitter killed by #15 counter-shot (#15 + #02) at 65 + 15 = 80:
    //     MUST block BOTH #15 and #02, land at 80 (in Redline), and preserve killHeatRefundBudget!
    const runSpitterKill = (withGov: boolean) => {
      const s = createArenaState(93502, 'ashlance', {
        damage: 500,
        coolRate: 0,
        heatPerShot: 0,
        projectileSpeed: 20_000,
      });
      expect(applyUpgradeCard(s, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      if (withGov) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      }
      s.turret.heat = startHeat;
      s.cardMods.killHeatRefundBudget = maxPerSec02;
      injectAsher(s, {
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 220,
        hp: 20,
        maxHp: 20,
        stopRange: 220,
        rangedCooldownTicks: 1,
        rangedAttackIntervalTicks: 120,
        contactDamage: 10,
        turretHeatOnHit: flareAmt,
      });
      stepSim(s, IDLE_INPUT);
      return s;
    };

    const sSpitNoGov = runSpitterKill(false);
    expect(sSpitNoGov.kills).toBe(1);
    expect(sSpitNoGov.turret.heat).toBeCloseTo(
      startHeat + flareAmt - COUNTER_15_EFF.heatRefundOnHit - KILL_VENT_02_EFF.heatRefund,
      3,
    );

    const sSpitGov = runSpitterKill(true);
    expect(sSpitGov.kills).toBe(1);
    expect(sSpitGov.turret.heat).toBeCloseTo(startHeat + flareAmt, 3);
    expect(sSpitGov.turret.inRedlineZone).toBe(true);
    expect(sSpitGov.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02, 4);

    // (c) Scorch-Hexer spitter killed by #15 counter-shot with #48 Storm Pylon + #22 at 65 + 15 = 80:
    //     #48 heatVentOnKill MUST also be blocked so turret lands at 80 (NOT 74)!
    const runStormSpitter = (withGov: boolean) => {
      const s = createArenaState(93503, 'ashlance', {
        damage: 500,
        coolRate: 0,
        heatPerShot: 0,
        projectileSpeed: 20_000,
      });
      expect(applyUpgradeCard(s, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      if (withGov) {
        expect(applyUpgradeCard(s, 'chassis-redline-governor', FULL_POOL)).toBe(true);
      }
      s.turret.heat = startHeat;
      injectAsher(s, {
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 220,
        hp: 20,
        maxHp: 20,
        stopRange: 220,
        rangedCooldownTicks: 1,
        rangedAttackIntervalTicks: 120,
        contactDamage: 10,
        turretHeatOnHit: flareAmt,
      });
      stepSim(s, IDLE_INPUT);
      return s;
    };
    const sStormNoGov = runStormSpitter(false);
    expect(sStormNoGov.turret.heat).toBeCloseTo(
      startHeat + flareAmt - COUNTER_15_EFF.heatRefundOnHit - STORM_48_EFF.heatVentOnKill,
      3,
    );
    const sStormGov = runStormSpitter(true);
    expect(sStormGov.turret.heat).toBeCloseTo(startHeat + flareAmt, 3);
    expect(sStormGov.turret.inRedlineZone).toBe(true);

    // (d) [BL R2 #1] #13 Aegis Plate blocking a heat-flaring attack MUST still apply its block heat refund
    //     (aegisHeatRefundOnBlock) when curHeat=65 < 70 because Aegis nullified the incoming +15 flare!
    const base13 = CARD_BY_ID['survival-ablative-plates']!;
    const synAegis13: AnyUpgradeCardDef = {
      ...base13,
      id: 'syn-bl-r2-aegis-13',
      name: 'Synthetic Aegis Block Refund',
      ruleHook: {
        ...base13.ruleHook,
        effects: [
          {
            ...getEffect(base13, 'regenerating_aegis_plate'),
            heatRefundOnBlock: 10,
          },
        ],
      },
    };
    const poolAegis = [...FULL_POOL, synAegis13];
    const sAegis = createArenaState(93504, 'ashlance', { coolRate: 0, heatPerShot: 0 }, poolAegis);
    expect(applyUpgradeCard(sAegis, synAegis13.id, poolAegis)).toBe(true);
    expect(applyUpgradeCard(sAegis, 'chassis-redline-governor', poolAegis)).toBe(true);
    sAegis.turret.heat = startHeat; // 65 (< 70 Redline)
    injectAsher(sAegis, {
      archetype: 'spitter',
      kind: 'scorch-hexer',
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 220,
      hp: 500,
      maxHp: 500,
      stopRange: 220,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
      contactDamage: 12,
      turretHeatOnHit: flareAmt, // +15 blocked by Aegis!
    });
    stepSim(sAegis, IDLE_INPUT);
    expect(sAegis.cardMods.aegisReady).toBe(false);
    expect(sAegis.turret.heat, '#13 Aegis block refund must NOT be blocked by the flare Aegis itself nullified').toBeCloseTo(
      startHeat - 10,
      3,
    );

    // (e) [BL R2 #4 & #5] Mid-cooldown Tier 0 -> Tier 3 upshift under #07+#21 in cold-bore obeys >= 0.85x floor,
    //     and synthetic #21 with surgeHeatMultiplier=0.50 yields exact 0.85x (NOT 1.105x over-compensation)!
    const sUpshift = createArenaState(93505, 'ashlance', {
      damage: 100,
      heatPerShot: 10,
      fireRate: 1,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sUpshift, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sUpshift, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
    sUpshift.turret.throttleTier = 0;
    sUpshift.turret.heat = 0;
    stepSim(sUpshift, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 0 });
    const heatAfterT0 = sUpshift.turret.heat;
    stepSim(sUpshift, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: false, throttleTier: 3 });
    const upshiftDelta = sUpshift.turret.heat - heatAfterT0;
    const rawT0ToT3Delta =
      10 * (getThrottleTierSpec(3).heatPerShotMult - getThrottleTierSpec(0).heatPerShotMult);
    expect(upshiftDelta).toBeGreaterThanOrEqual(rawT0ToT3Delta * 0.85 - 0.15);

    const sSynth50 = createArenaState(93506, 'ashlance', {
      damage: 100,
      heatPerShot: 10,
      coolRate: 0,
    });
    expect(applyUpgradeCard(sSynth50, 'chassis-cold-bore-chamber', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(sSynth50, 'chassis-gearshift-surge', FULL_POOL)).toBe(true);
    sSynth50.expansionMods!.gearshiftSurgeHeatMult = 0.5;
    sSynth50.turret.throttleTier = 2;
    sSynth50.turret.heat = 0;
    armGearshiftSurge(sSynth50, 0);
    stepSim(sSynth50, { aimX: TURRET_X, aimY: roadDistToY(240), holdFire: true, throttleTier: 2 });
    const t2Heat = 10 * getThrottleTierSpec(2).heatPerShotMult;
    expect(sSynth50.turret.heat).toBeCloseTo(t2Heat * 0.85, 4);

    // (f) [BL R2 #7] #23 at maxHeat=85 barely above cryoFloor (29.75018) never nudges heat upward via round4
    const sNoBump = createArenaState(93507, 'ashlance', {
      maxHeat: 85,
      coolRate: 0,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(sNoBump, 'chassis-quench-discharge', FULL_POOL)).toBe(true);
    sNoBump.expansionMods!.hasCryoInversion = true;
    sNoBump.turret.redlineMinRatio = CRYO_26_EFF.lowRedlineMinRatio;
    sNoBump.turret.redlineMaxRatio = CRYO_26_EFF.lowRedlineMaxRatio;
    sNoBump.expansionMods!.quenchMinHeatRatio = 0.2;
    sNoBump.turret.throttleTier = 2;
    sNoBump.turret.heat = 29.75018;
    stepSim(sNoBump, { aimX: TURRET_X, aimY: 500, holdFire: false, throttleTier: 0 });
    expect(sNoBump.turret.heat).toBeLessThanOrEqual(29.75018);
    expect(sNoBump.turret.heat).toBeGreaterThan(85 * CRYO_26_EFF.lowRedlineMaxRatio);
  });

  it('BL-4.2 preserves exact 98 CardModifiers keys & twin-run determinism across #22/#23/#26/#07+#21', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const runTwin = () => {
      const s = createArenaState(93600, 'ashlance', { damage: 120, heatPerShot: 8, coolRate: 6 });
      applyUpgradeCard(s, 'chassis-cold-bore-chamber', FULL_POOL);
      applyUpgradeCard(s, 'chassis-gearshift-surge', FULL_POOL);
      applyUpgradeCard(s, 'chassis-kill-vent', FULL_POOL);
      injectAsher(s, { x: TURRET_X, y: roadDistToY(200), hp: 400, maxHp: 400 });
      const hashes: string[] = [];
      for (let t = 0; t < 40; t += 1) {
        stepSim(s, {
          aimX: TURRET_X,
          aimY: roadDistToY(200),
          holdFire: t % 5 !== 0,
          throttleTier: t % 10 < 5 ? 2 : 0,
        });
        hashes.push(hashSimState(s));
      }
      return hashes;
    };

    expect(runTwin()).toEqual(runTwin());
  });
});
