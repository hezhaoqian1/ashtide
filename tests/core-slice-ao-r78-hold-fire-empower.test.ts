import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  beginTide,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AO Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoad: number): number {
  return TURRET_Y - distRoad * ROAD_TO_WORLD_SCALE;
}

function getFullCardPool(extra: readonly UpgradeCardDef[] = []): AnyUpgradeCardDef[] {
  return [
    ...ALL_UPGRADE_CARDS,
    ...BATCH4A1_EXPANSION_CARDS,
    ...BATCH4B1_EXPANSION_CARDS,
    ...BATCH4B2_EXPANSION_CARDS,
    ...extra,
  ];
}

function makeFieldRepairCard(
  id: string,
  overrides: {
    holdDelaySec?: number;
    repairPerSec?: number;
    tideRepairMultiplier?: number;
    maxRepairPerTide?: number;
    postHoldEmpowerSec?: number;
    postHoldDamageMultiplier?: number;
    postHoldArmorShredBonus?: number;
    maxStacks?: number;
    minTide?: number;
  } = {},
): UpgradeCardDef {
  const effect: CardEffect = {
    kind: 'hold_fire_field_repair',
    holdDelaySec: overrides.holdDelaySec ?? 0.5,
    repairPerSec: overrides.repairPerSec ?? 6.8,
    tideRepairMultiplier: overrides.tideRepairMultiplier ?? 0.7,
    maxRepairPerTide: overrides.maxRepairPerTide ?? 18,
    ...(overrides.postHoldEmpowerSec !== undefined
      ? { postHoldEmpowerSec: overrides.postHoldEmpowerSec }
      : {}),
    ...(overrides.postHoldDamageMultiplier !== undefined
      ? { postHoldDamageMultiplier: overrides.postHoldDamageMultiplier }
      : {}),
    ...(overrides.postHoldArmorShredBonus !== undefined
      ? { postHoldArmorShredBonus: overrides.postHoldArmorShredBonus }
      : {}),
  };
  return {
    id,
    name: `Field Repair Empower Test (${id})`,
    category: 'survival',
    rarity: 'common',
    tags: ['hold_fire_repair', 'combat_pacing', 'no_tide_heal'],
    ruleHook: {
      targetRule: 'defense_response',
      trigger: 'passive_threshold',
      ruleChangeSummary: 'Synthetic hold_fire_field_repair card for Core Slice AO verification.',
      playstyleShift:
        'Genuine hold-fire field repair arms a short post-hold damage and armor-shred empower window.',
      tradeoffSummary: 'Reduced between-tide repair and strict real-heal trigger gate.',
      effects: [effect],
    },
    draftPolicy: {
      minTide: overrides.minTide ?? 1,
      maxStacks: overrides.maxStacks ?? 2,
      powerBudget: 5,
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashrain',
  extraCards: readonly UpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
  opts: { maxHp?: number; hp?: number; tide?: number; baseArmorShred?: number } = {},
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const adapted = turretDefToCreateSimOptions(turretDef);
  const pool = extraCards.length > 0 ? [...UPGRADE_CARDS, ...extraCards] : UPGRADE_CARDS;
  const maxHp = opts.maxHp ?? 100;
  const state = createSimState(seed, {
    ...adapted,
    ...(opts.baseArmorShred !== undefined ? { baseArmorShred: opts.baseArmorShred } : {}),
    maxHp,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: pool,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      ...specOverrides,
    },
  });
  state.phase = 'combat';
  state.tide = opts.tide ?? 5;
  state.hp = opts.hp ?? maxHp;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 1_000_000,
      spec: DEFAULT_ASHER_SPEC,
      laneX: TURRET_X,
    },
  ];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.tideState.hasFiredInTide = true;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 2_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'SliceAOTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(400),
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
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

function holdFireForTicks(state: SimState, ticks: number, aimX = TURRET_X, aimY = 300): void {
  for (let t = 0; t < ticks; t += 1) {
    stepSim(state, { aimX, aimY, holdFire: false });
  }
}

function fireSingleVolleyAndDrain(
  state: SimState,
  aimX = TURRET_X,
  aimY = roadDistToY(400),
  maxTicks = 180,
): void {
  state.turret.fireCooldown = 0;
  stepSim(state, { aimX, aimY, holdFire: true });
  for (let t = 0; t < maxTicks; t += 1) {
    if (state.projectiles.length === 0) {
      break;
    }
    stepSim(state, { aimX, aimY, holdFire: false });
  }
}

describe('Core Slice AO — #14 hold_fire_field_repair optional post-hold empower contract', () => {
  it('arms on genuine hold-fire repair (>0 HP healed), grants 90 ticks (1.50s) immediately on resume-fire, and empowers first + subsequent shots by 1.28x damage and +0.15 armor shred across linear, delayed_mortar (including post-window landing), and returning_blade deliveries', () => {
    const empowerCard = makeFieldRepairCard('test-fr-empower-std', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldArmorShredBonus: 0.15,
    });
    const baseCard = makeFieldRepairCard('test-fr-base-only', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
    });
    const pool = getFullCardPool([empowerCard, baseCard]);

    // 1. Linear turrets (ashrain, ridgebreaker, ashlance, mawbore): verify 1.28x damage + +0.15 shred on armored targets
    const linearTurrets: readonly TurretId[] = ['ashrain', 'ridgebreaker', 'ashlance', 'mawbore'];
    for (const turretId of linearTurrets) {
      const sBase = createArenaState(
        9901,
        turretId,
        [baseCard],
        {
          damage: 100,
          projectileCount: 1,
          projectileSpeed: 40_000,
          heatPerShot: 0,
          coolRate: 0,
          pierce: 0,
        },
        { maxHp: 100, hp: 70, baseArmorShred: 0 },
      );
      const sEmp = createArenaState(
        9901,
        turretId,
        [empowerCard],
        {
          damage: 100,
          projectileCount: 1,
          projectileSpeed: 40_000,
          heatPerShot: 0,
          coolRate: 0,
          pierce: 0,
        },
        { maxHp: 100, hp: 70, baseArmorShred: 0 },
      );
      expect(applyUpgradeCard(sBase, baseCard.id, pool)).toBe(true);
      expect(applyUpgradeCard(sEmp, empowerCard.id, pool)).toBe(true);
      expect(sBase.cardMods.fieldRepairPostHoldEmpowerSec).toBeUndefined();
      expect(sBase.cardMods.fieldRepairPostHoldDamageMult).toBeUndefined();
      expect(sBase.cardMods.fieldRepairPostHoldArmorShredBonus).toBeUndefined();
      expect(sEmp.cardMods.fieldRepairPostHoldEmpowerSec).toBeCloseTo(1.5, 6);
      expect(sEmp.cardMods.fieldRepairPostHoldDamageMult).toBeCloseTo(1.28, 6);
      expect(sEmp.cardMods.fieldRepairPostHoldArmorShredBonus).toBeCloseTo(0.15, 6);

      // Armor=50 (ARMOR_MITIGATION_SCALE=50) at road dist 200 (150px, within mawbore's 220px optimalRangeMax):
      // base takes 100 * 50/(50+50) = 50;
      // empowered takes 100 * 1.28 * 50/(50 + 50*(1-0.15)) = 128 * 50 / 92.5 = 69.189189...
      const tBase = injectAsher(sBase, {
        x: TURRET_X,
        y: roadDistToY(200),
        hp: 2_000,
        maxHp: 2_000,
        armor: 50,
        hardness: 0.5,
      });
      const tEmp = injectAsher(sEmp, {
        x: TURRET_X,
        y: roadDistToY(200),
        hp: 2_000,
        maxHp: 2_000,
        armor: 50,
        hardness: 0.5,
      });

      // Hold 30 ticks (0.50s delay exact -> 0 HP healed yet) -> NOT armed yet
      holdFireForTicks(sBase, 30);
      holdFireForTicks(sEmp, 30);
      expect(sEmp.hp).toBe(70);
      expect(sEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

      // Hold 14 more ticks (ticks 31..44 -> >= 1.5 HP genuine ready-to-fire repair) -> arms flag!
      holdFireForTicks(sBase, 14);
      holdFireForTicks(sEmp, 14);
      expect(sEmp.hp).toBeGreaterThanOrEqual(71.5);
      expect(sBase.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
      expect(sEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
      expect(sEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();

      // Resume fire: VERY FIRST volley activates 90-tick window and immediately benefits!
      sBase.turret.fireCooldown = 0;
      sEmp.turret.fireCooldown = 0;
      stepSim(sBase, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: true });
      stepSim(sEmp, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: true });

      expect(sEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
      expect(sEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(90);

      // Drain projectiles if any remain
      for (let k = 0; k < 20 && (sBase.projectiles.length > 0 || sEmp.projectiles.length > 0); k += 1) {
        stepSim(sBase, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: false });
        stepSim(sEmp, { aimX: TURRET_X, aimY: roadDistToY(200), holdFire: false });
      }

      const dmgBase = 2_000 - tBase.hp;
      const dmgEmp = 2_000 - tEmp.hp;
      // Armor=50: base = 100 * 50/(50+50) = 50; emp = 100 * 1.28 * 50/(50 + 50*(1-0.15)) = 128 * 50 / 92.5
      const expectedEmpDmg = (100 * 1.28 * 50) / (50 + 50 * (1 - 0.15));
      expect(dmgBase).toBeCloseTo(50, 2);
      expect(dmgEmp).toBeCloseTo(expectedEmpDmg, 2);
      expect(dmgEmp / dmgBase).toBeCloseTo(expectedEmpDmg / 50, 3);
    }

    // 2. delayed_mortar (cinderlob): mortar fired during final tick of empower window STILL lands
    //    empowered (1.28x dmg + 0.15 armor shred) AFTER the 90-tick window expires mid-flight!
    const sMortarBase = createArenaState(
      9902,
      'cinderlob',
      [baseCard],
      { damage: 100, fuseSec: 0.6, burnDps: 0, burnDurationSec: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    const sMortarEmp = createArenaState(
      9902,
      'cinderlob',
      [empowerCard],
      { damage: 100, fuseSec: 0.6, burnDps: 0, burnDurationSec: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sMortarBase, baseCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sMortarEmp, empowerCard.id, pool)).toBe(true);

    const mTargetBase = injectAsher(sMortarBase, {
      x: TURRET_X,
      y: roadDistToY(360),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    const mTargetEmp = injectAsher(sMortarEmp, {
      x: TURRET_X,
      y: roadDistToY(360),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });

    // Hold 45 ticks to trigger >= 1.5 HP repair -> arm empower
    holdFireForTicks(sMortarBase, 45);
    holdFireForTicks(sMortarEmp, 45);
    expect(sMortarEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

    // Fire mortar at distant dummy point first to start window, wait 89 ticks so only 1 tick left,
    // then fire second mortar at real target with fuse=0.6s (36 ticks > 1 tick remaining!)
    sMortarBase.turret.fireCooldown = 0;
    sMortarEmp.turret.fireCooldown = 0;
    stepSim(sMortarBase, { aimX: TURRET_X + 120, aimY: roadDistToY(150), holdFire: true });
    stepSim(sMortarEmp, { aimX: TURRET_X + 120, aimY: roadDistToY(150), holdFire: true });
    expect(sMortarEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(90);

    // Advance 89 ticks (keep fireCooldown high so we don't fire, or holdFire=false without triggering repair by capping hp=maxHp)
    sMortarBase.hp = sMortarBase.maxHp;
    sMortarEmp.hp = sMortarEmp.maxHp;
    for (let t = 0; t < 89; t += 1) {
      stepSim(sMortarBase, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: false });
      stepSim(sMortarEmp, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: false });
    }
    expect(sMortarEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(1);
    expect(sMortarEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // Tick 90 of window: window ticksLeft decrements 1 -> 0 at start of tick? Wait: check whether shot on tick 89 (when ticksLeft===1 before decrement or after):
    // Let's test firing while ticksLeft === 1 at tick start (so stepSim ticks it or fires during final active tick):
    // Actually let's fire when ticksLeft === 2 -> after tick start decrement ticksLeft === 1 > 0 -> mortar fires empowered,
    // then next tick ticksLeft becomes 0 while mortar is still in flight for 35 more ticks!
    // Re-test cleanly with a fresh mortar pair firing at 2 ticks left -> 1 tick left on fire tick -> 0 during flight.
    const sM2Base = createArenaState(
      9903,
      'cinderlob',
      [baseCard],
      { damage: 100, fuseSec: 0.6, burnDps: 0, burnDurationSec: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    const sM2Emp = createArenaState(
      9903,
      'cinderlob',
      [empowerCard],
      { damage: 100, fuseSec: 0.6, burnDps: 0, burnDurationSec: 0, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sM2Base, baseCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sM2Emp, empowerCard.id, pool)).toBe(true);
    const m2Base = injectAsher(sM2Base, {
      x: TURRET_X,
      y: roadDistToY(360),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    const m2Emp = injectAsher(sM2Emp, {
      x: TURRET_X,
      y: roadDistToY(360),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    holdFireForTicks(sM2Base, 45);
    holdFireForTicks(sM2Emp, 45);
    // Start empower window on off-target shot
    sM2Base.turret.fireCooldown = 0;
    sM2Emp.turret.fireCooldown = 0;
    stepSim(sM2Base, { aimX: TURRET_X + 120, aimY: roadDistToY(150), holdFire: true });
    stepSim(sM2Emp, { aimX: TURRET_X + 120, aimY: roadDistToY(150), holdFire: true });
    expect(sM2Emp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(90);
    sM2Base.hp = sM2Base.maxHp;
    sM2Emp.hp = sM2Emp.maxHp;
    // Wait 88 ticks -> 2 ticks left
    holdFireForTicks(sM2Base, 88);
    holdFireForTicks(sM2Emp, 88);
    expect(sM2Emp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(2);

    // Fire mortar at real target -> ticksLeft decrements 2 -> 1 -> fires empowered!
    sM2Base.turret.fireCooldown = 0;
    sM2Emp.turret.fireCooldown = 0;
    stepSim(sM2Base, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: true });
    stepSim(sM2Emp, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: true });
    expect(sM2Emp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(1);
    expect(sM2Emp.projectiles.length).toBe(1);

    // Next tick window expires to undefined while mortar still has > 30 ticks of fuse!
    stepSim(sM2Base, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: false });
    stepSim(sM2Emp, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: false });
    expect(sM2Emp.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(sM2Emp.projectiles.length).toBe(1);

    // Drain mortar to detonation after window expiry
    for (let t = 0; t < 50 && (sM2Base.projectiles.length > 0 || sM2Emp.projectiles.length > 0); t += 1) {
      stepSim(sM2Base, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: false });
      stepSim(sM2Emp, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: false });
    }
    const m2DmgBase = 2_000 - m2Base.hp;
    const m2DmgEmp = 2_000 - m2Emp.hp;
    const expectedMortarEmpDmg = (100 * 1.28 * 50) / (50 + 50 * (1 - 0.15));
    expect(m2DmgBase).toBeCloseTo(50, 2);
    expect(m2DmgEmp).toBeCloseTo(expectedMortarEmpDmg, 2);
    // Avoid unused variable warning
    expect(mTargetBase.hp).toBe(2_000);
    expect(mTargetEmp.hp).toBe(2_000);

    // 3. returning_blade (tidereel): outbound + return pass both carry 1.28x dmg + 0.15 armor shred
    const sBladeBase = createArenaState(
      9904,
      'tidereel',
      [baseCard],
      { damage: 100, heatPerShot: 0, coolRate: 0, pierce: 5, returnDamageMult: 1.34 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    const sBladeEmp = createArenaState(
      9904,
      'tidereel',
      [empowerCard],
      { damage: 100, heatPerShot: 0, coolRate: 0, pierce: 5, returnDamageMult: 1.34 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sBladeBase, baseCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sBladeEmp, empowerCard.id, pool)).toBe(true);
    const bTargetBase = injectAsher(sBladeBase, {
      x: TURRET_X,
      y: roadDistToY(350),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    const bTargetEmp = injectAsher(sBladeEmp, {
      x: TURRET_X,
      y: roadDistToY(350),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    holdFireForTicks(sBladeBase, 45);
    holdFireForTicks(sBladeEmp, 45);
    expect(sBladeEmp.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    fireSingleVolleyAndDrain(sBladeBase, TURRET_X, roadDistToY(520), 220);
    fireSingleVolleyAndDrain(sBladeEmp, TURRET_X, roadDistToY(520), 220);
    const bDmgBase = 2_000 - bTargetBase.hp;
    const bDmgEmp = 2_000 - bTargetEmp.hp;
    const expectedRatio = (1.28 * (50 + 50)) / (50 + 50 * (1 - 0.15));
    expect(bDmgBase).toBeGreaterThan(0);
    expect(bDmgEmp / bDmgBase).toBeCloseTo(expectedRatio, 3);
  });

  it('enforces strict anti-macro gates: full-HP idle, exhausted maxRepairPerTide, unengaged tide, overheated idle, short hold (<holdDelaySec), and #51 slag_plate_converter barrier conversion [R90-3] NEVER arm or grant empower', () => {
    const empowerCard = makeFieldRepairCard('test-fr-antimacro', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldArmorShredBonus: 0.15,
    });
    const pool = getFullCardPool([empowerCard]);

    // 1. Full-HP idle anti-macro guard
    const sFull = createArenaState(
      9911,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 100, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sFull, empowerCard.id, pool)).toBe(true);
    const fullTarget = injectAsher(sFull, {
      x: TURRET_X,
      y: roadDistToY(320),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    holdFireForTicks(sFull, 60); // 1.0s hold at full HP
    expect(sFull.cardMods.fieldRepairHoldTicks).toBe(60);
    expect(sFull.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    fireSingleVolleyAndDrain(sFull, TURRET_X, roadDistToY(320));
    expect(sFull.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(2_000 - fullTarget.hp).toBeCloseTo(50, 2); // 1.00x dmg, 0 bonus shred!

    // 2. maxRepairPerTide cap guard: once budget is exhausted, subsequent holds heal 0 and grant 0 empower
    const sCap = createArenaState(
      9912,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 50, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sCap, empowerCard.id, pool)).toBe(true);
    sCap.cardMods.fieldRepairUsedInTide = 18; // cap already reached!
    const capTarget = injectAsher(sCap, {
      x: TURRET_X,
      y: roadDistToY(320),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    holdFireForTicks(sCap, 60);
    expect(sCap.hp).toBe(50); // 0 healed
    expect(sCap.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    fireSingleVolleyAndDrain(sCap, TURRET_X, roadDistToY(320));
    expect(sCap.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(2_000 - capTarget.hp).toBeCloseTo(50, 2);

    // 3. Hold shorter than holdDelaySec (29 ticks < 30 ticks) heals 0 -> no empower
    const sShort = createArenaState(
      9913,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sShort, empowerCard.id, pool)).toBe(true);
    const shortTarget = injectAsher(sShort, {
      x: TURRET_X,
      y: roadDistToY(320),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    holdFireForTicks(sShort, 29);
    expect(sShort.hp).toBe(70);
    expect(sShort.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    fireSingleVolleyAndDrain(sShort, TURRET_X, roadDistToY(320));
    expect(sShort.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(2_000 - shortTarget.hp).toBeCloseTo(50, 2);

    // 4. Overheated forced idle NEVER heals and NEVER arms empower
    const sOv = createArenaState(
      9914,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, overheatCoolRate: 1 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sOv, empowerCard.id, pool)).toBe(true);
    injectAsher(sOv, { x: TURRET_X, y: roadDistToY(320), hp: 2_000, maxHp: 2_000 });
    sOv.turret.heat = 100;
    sOv.turret.overheated = true;
    holdFireForTicks(sOv, 45);
    expect(sOv.hp).toBe(70);
    expect(sOv.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // 5. Armed flag persists through overheat unlock? No: overheat during repair clears hold state;
    //    pressing holdFire=true while overheated (unable to fire) must NOT consume armed flag early
    //    if somehow armed, and entering overheat clears fieldRepairRepairedDuringCurrentHold.
    const sOvClear = createArenaState(
      9915,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sOvClear, empowerCard.id, pool)).toBe(true);
    injectAsher(sOvClear, { x: TURRET_X, y: roadDistToY(320), hp: 2_000, maxHp: 2_000 });
    holdFireForTicks(sOvClear, 45);
    expect(sOvClear.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    // If fireCooldown > 0 when player presses holdFire=true, turret doesn't fire yet -> empower window starts on actual volley!
    sOvClear.turret.fireCooldown = 5 / TICK_RATE;
    stepSim(sOvClear, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    expect(sOvClear.turret.shotsFired).toBe(0);
    // Armed flag must survive the cooldown ticks until the actual shot fires (not wasted before a shot leaves the barrel!)
    expect(sOvClear.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    expect(sOvClear.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    for (let t = 0; t < 6; t += 1) {
      stepSim(sOvClear, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    }
    expect(sOvClear.turret.shotsFired).toBeGreaterThanOrEqual(1);
    expect(sOvClear.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sOvClear.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeGreaterThan(0);

    // 6. [R90-3] #51 slag_plate_converter converts field repair into barrier (actual hull HP restored === 0)
    //    -> barrier forging stays intact while #14 post-hold empower NEVER arms!
    const sSlag = createArenaState(
      9916,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sSlag, empowerCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(sSlag, 'survival-slag-plate-converter', pool)).toBe(true);
    injectAsher(sSlag, { x: TURRET_X, y: roadDistToY(320), hp: 2_000, maxHp: 2_000 });
    const barBefore = sSlag.cardMods.ventBarrierHp;
    holdFireForTicks(sSlag, 45);
    expect(sSlag.cardMods.ventBarrierHp).toBeGreaterThan(barBefore);
    expect(sSlag.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // 7. Unengaged tide (hasFiredInTide=false && breachedInTide=0) NEVER heals and NEVER arms empower
    const sUnengaged = createArenaState(
      9917,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sUnengaged, empowerCard.id, pool)).toBe(true);
    sUnengaged.tideState.hasFiredInTide = false;
    sUnengaged.tideState.breachedInTide = 0;
    injectAsher(sUnengaged, { x: TURRET_X, y: roadDistToY(320), hp: 2_000, maxHp: 2_000 });
    holdFireForTicks(sUnengaged, 60);
    expect(sUnengaged.hp).toBe(70);
    expect(sUnengaged.cardMods.fieldRepairHoldTicks).toBe(0);
    expect(sUnengaged.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // 8. Entering overheat while armed clears fieldRepairRepairedDuringCurrentHold (cannot smuggle armed state across overheat)
    const sOvWipe = createArenaState(
      9918,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 100, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sOvWipe, empowerCard.id, pool)).toBe(true);
    injectAsher(sOvWipe, { x: TURRET_X, y: roadDistToY(320), hp: 2_000, maxHp: 2_000 });
    holdFireForTicks(sOvWipe, 45);
    expect(sOvWipe.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    // Fire shot that triggers overheat -> consumes armed for that volley and does not leave armed=true
    sOvWipe.turret.heat = 95;
    sOvWipe.turret.fireCooldown = 0;
    stepSim(sOvWipe, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    expect(sOvWipe.turret.overheated).toBe(true);
    expect(sOvWipe.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    // 9. [Core Slice AR / R157-3] When #15 counter salvo interrupts a hold-fire pause and resets
    //    fieldRepairHoldTicks=0, it ALSO clears fieldRepairRepairedDuringCurrentHold (no banking armed empower
    //    across interrupted holds), and counter salvo itself still does NOT empower or start the main window!
    const sCounterArmed = createArenaState(
      9919,
      'ridgebreaker',
      [empowerCard],
      { damage: 100, range: 980, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(sCounterArmed, 'survival-reactive-counterbarrage', pool)).toBe(true);
    expect(applyUpgradeCard(sCounterArmed, empowerCard.id, pool)).toBe(true);
    const spitter = injectAsher(sCounterArmed, {
      x: TURRET_X,
      y: roadDistToY(400),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
      contactDamage: 10,
      stopRange: 500,
      rangedCooldownTicks: 46, // bites on tick 46, right after genuine >=1.5 HP repair armed on tick 44!
      rangedAttackIntervalTicks: 120,
    });
    holdFireForTicks(sCounterArmed, 45);
    expect(sCounterArmed.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    const hpBeforeBite = sCounterArmed.hp;
    stepSim(sCounterArmed, { aimX: TURRET_X, aimY: roadDistToY(400), holdFire: false });
    expect(sCounterArmed.hp).toBeLessThan(hpBeforeBite);
    expect(spitter.hp).toBeLessThan(2_000); // counter shot landed!
    // Counter shot breaks the hold-fire pause -> clears armed flag and must NOT start main empower window!
    expect(sCounterArmed.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sCounterArmed.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
  });

  it('expires cleanly after exactly 90 ticks, resets both armed flag and active timer on tide clear / beginTide, and does NOT leak to #55 deployable shots or #15 counter salvo', () => {
    const empowerCard = makeFieldRepairCard('test-fr-lifecycle', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldArmorShredBonus: 0.15,
    });
    const pool = getFullCardPool([empowerCard]);

    // 1. Exact 90-tick countdown and post-expiry return to 1.00x / +0 shred
    const s = createArenaState(
      9921,
      'ashrain',
      [empowerCard],
      { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70, baseArmorShred: 0 },
    );
    expect(applyUpgradeCard(s, empowerCard.id, pool)).toBe(true);
    const target = injectAsher(s, {
      x: TURRET_X,
      y: roadDistToY(320),
      hp: 5_000,
      maxHp: 5_000,
      armor: 50,
      hardness: 0.5,
    });
    holdFireForTicks(s, 45);
    expect(s.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

    // Tick 0: fire first shot -> ticksLeft === 90, deals 128 * 50 / 92.5
    const expectedEmpDmg = (100 * 1.28 * 50) / (50 + 50 * (1 - 0.15));
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(90);
    expect(5_000 - target.hp).toBeCloseTo(expectedEmpDmg, 2);

    // Set hp=maxHp so holding fire during countdown cannot re-arm repair
    s.hp = s.maxHp;
    // Advance 89 ticks -> ticksLeft decrements 90 -> 1
    holdFireForTicks(s, 89);
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(1);

    // On tick 90: ticksLeft decrements 1 -> 0 (undefined) BEFORE firing -> shot is unempowered (50 dmg)!
    const hpBeforeExpired = target.hp;
    s.turret.fireCooldown = 0;
    stepSim(s, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    expect(s.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(hpBeforeExpired - target.hp).toBeCloseTo(50, 2);

    // 2. Tide clear / beginTide resets both fieldRepairRepairedDuringCurrentHold and fieldRepairPostHoldEmpowerTicksLeft
    const sTide = createArenaState(9922, 'ashrain', [empowerCard], {}, { maxHp: 100, hp: 70 });
    expect(applyUpgradeCard(sTide, empowerCard.id, pool)).toBe(true);
    sTide.cardMods.fieldRepairRepairedDuringCurrentHold = true;
    sTide.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 45;
    beginTide(sTide, 6, [], makeEmptyTideProvider());
    expect(sTide.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sTide.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();

    // Natural tide clear via killing the last asher also clears active empower state
    const sClear = createArenaState(
      9923,
      'ashrain',
      [empowerCard],
      { damage: 200, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sClear, empowerCard.id, pool)).toBe(true);
    sClear.tideState.pendingSpawns = [];
    injectAsher(sClear, { x: TURRET_X, y: roadDistToY(320), hp: 50, maxHp: 50 });
    holdFireForTicks(sClear, 45);
    expect(sClear.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    sClear.turret.fireCooldown = 0;
    stepSim(sClear, { aimX: TURRET_X, aimY: roadDistToY(320), holdFire: true });
    // Tide 5 cleared -> transitioned to tide 6 (intermissionTicks=0)
    expect(sClear.tide).toBe(6);
    expect(sClear.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();
    expect(sClear.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();

    // 3. Non-leak isolation: #55 shoulder_autocannon deployable shots are NOT empowered
    const sDepBase = createArenaState(9924, 'ashrain', [], { heatPerShot: 0, coolRate: 0 });
    const sDepEmp = createArenaState(9924, 'ashrain', [empowerCard], { heatPerShot: 0, coolRate: 0 });
    expect(applyUpgradeCard(sDepBase, 'chassis-shoulder-autocannon', pool)).toBe(true);
    expect(applyUpgradeCard(sDepEmp, 'chassis-shoulder-autocannon', pool)).toBe(true);
    expect(applyUpgradeCard(sDepEmp, empowerCard.id, pool)).toBe(true);
    sDepEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 60;
    sDepBase.expansionMods!.shoulderAmmoCharges = 4;
    sDepEmp.expansionMods!.shoulderAmmoCharges = 4;
    for (const d of sDepBase.deployables!) d.actionCooldownTicks = 0;
    for (const d of sDepEmp.deployables!) d.actionCooldownTicks = 0;
    const depTargetBase = injectAsher(sDepBase, {
      x: TURRET_X,
      y: roadDistToY(250),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    const depTargetEmp = injectAsher(sDepEmp, {
      x: TURRET_X,
      y: roadDistToY(250),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
    });
    for (let t = 0; t < 40; t += 1) {
      stepSim(sDepBase, { aimX: TURRET_X, aimY: roadDistToY(250), holdFire: false });
      stepSim(sDepEmp, { aimX: TURRET_X, aimY: roadDistToY(250), holdFire: false });
    }
    expect(depTargetBase.hp).toBeLessThan(2_000);
    expect(depTargetEmp.hp).toBeCloseTo(depTargetBase.hp, 6);

    // 4. Non-leak isolation: #15 hit_triggered_counter_salvo is NOT empowered AND does NOT consume the armed flag
    const sCounterBase = createArenaState(
      9925,
      'ridgebreaker',
      [],
      { damage: 100, range: 980, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 80 },
    );
    const sCounterEmp = createArenaState(
      9925,
      'ridgebreaker',
      [empowerCard],
      { damage: 100, range: 980, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 80 },
    );
    expect(applyUpgradeCard(sCounterBase, 'survival-reactive-counterbarrage', pool)).toBe(true);
    expect(applyUpgradeCard(sCounterEmp, 'survival-reactive-counterbarrage', pool)).toBe(true);
    expect(applyUpgradeCard(sCounterEmp, empowerCard.id, pool)).toBe(true);
    sCounterEmp.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 60;
    const spitterBase = injectAsher(sCounterBase, {
      x: TURRET_X,
      y: roadDistToY(400),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
      contactDamage: 10,
      stopRange: 500,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
    });
    const spitterEmp = injectAsher(sCounterEmp, {
      x: TURRET_X,
      y: roadDistToY(400),
      hp: 2_000,
      maxHp: 2_000,
      armor: 50,
      hardness: 0.5,
      contactDamage: 10,
      stopRange: 500,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
    });
    stepSim(sCounterBase, { aimX: TURRET_X, aimY: roadDistToY(400), holdFire: false });
    stepSim(sCounterEmp, { aimX: TURRET_X, aimY: roadDistToY(400), holdFire: false });
    expect(spitterBase.hp).toBeLessThan(2_000);
    expect(spitterEmp.hp).toBeCloseTo(spitterBase.hp, 6);
  });

  it('sanitizes and clamps optional fields ([0, 2.0], [1.0, 1.35], [0, 0.25]), handles stacking and NaN/Inf/negative fail-closed guards', () => {
    // 1. Out-of-bounds clamping
    const overCard = makeFieldRepairCard('test-fr-over', {
      postHoldEmpowerSec: 9.5,
      postHoldDamageMultiplier: 3.0,
      postHoldArmorShredBonus: 0.9,
    });
    const sOver = createArenaState(9931, 'ashrain', [overCard]);
    expect(applyUpgradeCard(sOver, overCard.id, getFullCardPool([overCard]))).toBe(true);
    expect(sOver.cardMods.fieldRepairPostHoldEmpowerSec).toBeCloseTo(2.0, 6);
    expect(sOver.cardMods.fieldRepairPostHoldDamageMult).toBeCloseTo(1.35, 6);
    expect(sOver.cardMods.fieldRepairPostHoldArmorShredBonus).toBeCloseTo(0.25, 6);

    // 2. NaN / +-Inf / negative / disabled defaults leave optional fields undefined
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2, 0]) {
      const c = makeFieldRepairCard(`test-fr-bad-${String(bad)}`, {
        postHoldEmpowerSec: bad,
        postHoldDamageMultiplier: bad === 0 ? 1.0 : bad,
        postHoldArmorShredBonus: bad,
      });
      const s = createArenaState(9932, 'ashrain', [c]);
      expect(applyUpgradeCard(s, c.id, getFullCardPool([c]))).toBe(true);
      expect(s.cardMods.fieldRepairPostHoldEmpowerSec).toBeUndefined();
      expect(s.cardMods.fieldRepairPostHoldDamageMult).toBeUndefined();
      expect(s.cardMods.fieldRepairPostHoldArmorShredBonus).toBeUndefined();
    }

    // 3. Stacking combines within hard caps ([0, 2.0], [1.0, 1.35], [0, 0.25]) and is pick-order commutative
    const cA = makeFieldRepairCard('test-fr-stack-a', {
      postHoldEmpowerSec: 1.2,
      postHoldDamageMultiplier: 1.2,
      postHoldArmorShredBonus: 0.12,
      maxStacks: 2,
    });
    const cB = makeFieldRepairCard('test-fr-stack-b', {
      postHoldEmpowerSec: 1.1,
      postHoldDamageMultiplier: 1.2,
      postHoldArmorShredBonus: 0.18,
      maxStacks: 2,
    });
    const stackPool = getFullCardPool([cA, cB]);
    const sAB = createArenaState(9933, 'ashrain', [cA, cB]);
    const sBA = createArenaState(9933, 'ashrain', [cA, cB]);
    expect(applyUpgradeCard(sAB, cA.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sAB, cB.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sBA, cB.id, stackPool)).toBe(true);
    expect(applyUpgradeCard(sBA, cA.id, stackPool)).toBe(true);
    expect(sAB.cardMods.fieldRepairPostHoldEmpowerSec).toBeCloseTo(2.0, 6);
    expect(sAB.cardMods.fieldRepairPostHoldDamageMult).toBeCloseTo(1.35, 6);
    expect(sAB.cardMods.fieldRepairPostHoldArmorShredBonus).toBeCloseTo(0.25, 6);
    expect(sBA.cardMods.fieldRepairPostHoldEmpowerSec).toBeCloseTo(2.0, 6);
    expect(sBA.cardMods.fieldRepairPostHoldDamageMult).toBeCloseTo(1.35, 6);
    expect(sBA.cardMods.fieldRepairPostHoldArmorShredBonus).toBeCloseTo(0.25, 6);

    // 4. Runtime state corruption fails closed with zero NaN propagation
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50, 999]) {
      const sCorrupt = createArenaState(
        9934,
        'ashrain',
        [],
        { damage: 100, projectileCount: 1, projectileSpeed: 40_000, heatPerShot: 0, coolRate: 0 },
        { maxHp: 100, hp: 70, baseArmorShred: 0 },
      );
      sCorrupt.cardMods.fieldRepairHoldDelaySec = 0.5;
      sCorrupt.cardMods.fieldRepairPerSec = 6.8;
      sCorrupt.cardMods.fieldRepairPostHoldEmpowerSec = bad;
      sCorrupt.cardMods.fieldRepairPostHoldDamageMult = bad;
      sCorrupt.cardMods.fieldRepairPostHoldArmorShredBonus = bad;
      sCorrupt.cardMods.fieldRepairPostHoldEmpowerTicksLeft = bad;
      const target = injectAsher(sCorrupt, {
        x: TURRET_X,
        y: roadDistToY(320),
        hp: 2_000,
        maxHp: 2_000,
        armor: 50,
        hardness: 0.5,
      });
      fireSingleVolleyAndDrain(sCorrupt, TURRET_X, roadDistToY(320));
      expect(Number.isFinite(target.hp)).toBe(true);
      if (bad === 999) {
        // Clamped to 1.35x and +0.25 shred -> 100 * 1.35 * 50 / (50 + 50 * 0.75) = 135 * 50 / 87.5
        const expectedClamped = (100 * 1.35 * 50) / (50 + 50 * (1 - 0.25));
        expect(2_000 - target.hp).toBeCloseTo(expectedClamped, 2);
      } else {
        // NaN/+-Inf/-50 fail closed -> 1.00x and +0 shred -> 50 dmg, timer cleared!
        expect(2_000 - target.hp).toBeCloseTo(50, 2);
        expect(sCorrupt.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
      }
    }
  });

  it('preserves 98 base CardModifiers keys, bit-identical sDef vs sZero hash parity (decoupled from live cards.ts), conditional hash sensitivity, and mid-empower / mid-flight JSON round-trip determinism', () => {
    // 1. 98-key invariance
    const baseState = createSimState(9940);
    expect(Object.keys(baseState.cardMods).length).toBe(98);

    // 2. Synthetic omitted vs explicit default (0 / 1 / 0) -> bit-identical hash at apply and across 60 ticks
    const cDef = makeFieldRepairCard('synthetic-fr-parity', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
      maxStacks: 1,
    });
    const cZero = makeFieldRepairCard('synthetic-fr-parity', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
      postHoldEmpowerSec: 0,
      postHoldDamageMultiplier: 1,
      postHoldArmorShredBonus: 0,
      maxStacks: 1,
    });
    const sDef = createArenaState(9941, 'ashrain', [cDef], {}, { maxHp: 100, hp: 70 });
    const sZero = createArenaState(9941, 'ashrain', [cZero], {}, { maxHp: 100, hp: 70 });
    expect(applyUpgradeCard(sDef, cDef.id, [...UPGRADE_CARDS, cDef])).toBe(true);
    expect(applyUpgradeCard(sZero, cZero.id, [...UPGRADE_CARDS, cZero])).toBe(true);
    expect(hashSimState(sZero)).toBe(hashSimState(sDef));

    injectAsher(sDef, { x: TURRET_X, y: roadDistToY(350), hp: 2_000, maxHp: 2_000 });
    injectAsher(sZero, { x: TURRET_X, y: roadDistToY(350), hp: 2_000, maxHp: 2_000 });
    for (let t = 0; t < 60; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: roadDistToY(350), holdFire: t >= 40 };
      stepSim(sDef, inp);
      stepSim(sZero, inp);
      expect(hashSimState(sZero)).toBe(hashSimState(sDef));
    }

    // 3. Conditional hash sensitivity for all 5 fields (and default values === undefined invariance)
    const baseHash = hashSimState(sDef);
    sDef.cardMods.fieldRepairPostHoldEmpowerSec = 0;
    sDef.cardMods.fieldRepairPostHoldDamageMult = 1;
    sDef.cardMods.fieldRepairPostHoldArmorShredBonus = 0;
    sDef.cardMods.fieldRepairRepairedDuringCurrentHold = false;
    sDef.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 0;
    expect(hashSimState(sDef)).toBe(baseHash);

    const probe = createArenaState(9942, 'ashrain');
    const h0 = hashSimState(probe);
    probe.cardMods.fieldRepairPostHoldEmpowerSec = 1.5;
    const hSec = hashSimState(probe);
    expect(hSec).not.toBe(h0);
    probe.cardMods.fieldRepairPostHoldDamageMult = 1.28;
    const hDmg = hashSimState(probe);
    expect(hDmg).not.toBe(hSec);
    probe.cardMods.fieldRepairPostHoldArmorShredBonus = 0.15;
    const hShred = hashSimState(probe);
    expect(hShred).not.toBe(hDmg);
    probe.cardMods.fieldRepairRepairedDuringCurrentHold = true;
    const hArmed = hashSimState(probe);
    expect(hArmed).not.toBe(hShred);
    probe.cardMods.fieldRepairPostHoldEmpowerTicksLeft = 90;
    const hTicks = hashSimState(probe);
    expect(hTicks).not.toBe(hArmed);

    // 4. Mid-empower & mid-flight mortar JSON round-trip determinism
    const empowerCard = makeFieldRepairCard('test-fr-roundtrip', {
      holdDelaySec: 0.5,
      repairPerSec: 6.8,
      tideRepairMultiplier: 0.7,
      maxRepairPerTide: 18,
      postHoldEmpowerSec: 1.5,
      postHoldDamageMultiplier: 1.28,
      postHoldArmorShredBonus: 0.15,
    });
    const poolRt = getFullCardPool([empowerCard]);
    const sLive = createArenaState(
      9943,
      'cinderlob',
      [empowerCard],
      { damage: 100, fuseSec: 0.6, heatPerShot: 0, coolRate: 0 },
      { maxHp: 100, hp: 70 },
    );
    expect(applyUpgradeCard(sLive, empowerCard.id, poolRt)).toBe(true);
    injectAsher(sLive, {
      x: TURRET_X,
      y: roadDistToY(360),
      hp: 2_000,
      maxHp: 2_000,
      armor: 0.5,
      hardness: 0.5,
    });
    holdFireForTicks(sLive, 45);
    expect(sLive.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);
    sLive.turret.fireCooldown = 0;
    stepSim(sLive, { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: true });
    expect(sLive.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBe(90);
    expect(sLive.projectiles.length).toBe(1);

    // Serialize & restore mid-flight and mid-empower
    const sRestored = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(hashSimState(sRestored)).toBe(hashSimState(sLive));

    for (let t = 0; t < 110; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: roadDistToY(360), holdFire: t === 50 };
      stepSim(sLive, inp);
      stepSim(sRestored, inp);
      expect(hashSimState(sRestored)).toBe(hashSimState(sLive));
    }
    expect(sLive.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
    expect(sRestored.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeUndefined();
  });
});
