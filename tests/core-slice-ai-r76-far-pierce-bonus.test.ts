import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

function makeEmptyTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `Slice AI Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function roadDistToY(distRoad: number): number {
  return TURRET_Y - distRoad * ROAD_TO_WORLD_SCALE;
}

function makeLongRangeCard(
  id: string,
  overrides: {
    farThreshold?: number;
    farDamageMultiplier?: number;
    farCritChanceBonus?: number;
    nearThreshold?: number;
    nearDamageMultiplier?: number;
    farPierceBonus?: number;
    maxStacks?: number;
    minTide?: number;
  } = {},
): UpgradeCardDef {
  return {
    id,
    name: `Long Range Far Pierce Test (${id})`,
    category: 'ballistics',
    rarity: 'common',
    tags: ['long_range_intercept', 'crit_scaling', 'close_penalty'],
    ruleHook: {
      targetRule: 'damage_scaling_condition',
      trigger: 'on_hit',
      ruleChangeSummary: 'Synthetic long_range_acceleration card for Core Slice AI verification.',
      playstyleShift: 'Far hits beyond farThreshold grant optional once-per-projectile bonus pierce.',
      tradeoffSummary: 'Close-range hits take reduced damage.',
      effects: [
        {
          kind: 'long_range_acceleration',
          farThreshold: overrides.farThreshold ?? 650,
          farDamageMultiplier: overrides.farDamageMultiplier ?? 1.16,
          farCritChanceBonus: overrides.farCritChanceBonus ?? 0.14,
          nearThreshold: overrides.nearThreshold ?? 300,
          nearDamageMultiplier: overrides.nearDamageMultiplier ?? 0.76,
          ...(overrides.farPierceBonus !== undefined
            ? { farPierceBonus: overrides.farPierceBonus }
            : {}),
        },
      ],
    },
    draftPolicy: {
      minTide: overrides.minTide ?? 1,
      maxStacks: overrides.maxStacks ?? 3,
      powerBudget: 1,
    },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ashrain',
  extraCards: readonly UpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const adapted = turretDefToCreateSimOptions(turretDef);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      ...specOverrides,
    },
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: extraCards.length > 0 ? [...UPGRADE_CARDS, ...extraCards] : UPGRADE_CARDS,
  });
  state.phase = 'combat';
  state.tide = 5;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 2_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? 'FarPierceTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? roadDistToY(700),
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
    ...(overrides.shieldBlocksPierce !== undefined
      ? { shieldBlocksPierce: overrides.shieldBlocksPierce }
      : {}),
    ...(overrides.rangedCooldownTicks !== undefined
      ? { rangedCooldownTicks: overrides.rangedCooldownTicks }
      : {}),
    ...(overrides.rangedAttackIntervalTicks !== undefined
      ? { rangedAttackIntervalTicks: overrides.rangedAttackIntervalTicks }
      : {}),
    ...(overrides.stopRange !== undefined ? { stopRange: overrides.stopRange } : {}),
  };
  state.ashers.push(asher);
  return asher;
}

function fireSingleVolleyAndDrain(
  state: SimState,
  aimX = TURRET_X,
  aimY = 90,
  maxTicks = 100,
): SimEvent[] {
  const events: SimEvent[] = [];
  state.turret.fireCooldown = 0;
  events.push(...stepSim(state, { aimX, aimY, holdFire: true }));
  for (let t = 0; t < maxTicks; t += 1) {
    if (state.projectiles.length === 0) {
      break;
    }
    events.push(...stepSim(state, { aimX, aimY, holdFire: false }));
  }
  return events;
}

function countDamagedAshers(ashers: readonly Asher[]): number {
  let count = 0;
  for (const a of ashers) {
    if (a.hp < a.maxHp || a.shield < a.maxShield) {
      count += 1;
    }
  }
  return count;
}

function getFullCardPool(extra: readonly UpgradeCardDef[] = []): AnyUpgradeCardDef[] {
  return [
    ...ALL_UPGRADE_CARDS,
    ...BATCH4B1_EXPANSION_CARDS,
    ...BATCH4B2_EXPANSION_CARDS,
    ...extra,
  ];
}

describe('Core Slice AI — #12 long_range_acceleration optional farPierceBonus contract', () => {
  it('grants +1 pierce once per shot beyond farThreshold across ashrain (2->3), ashlance (6->7), ridgebreaker (6->7), and 0-pierce linear shots (0->1)', () => {
    const farPierce1 = makeLongRangeCard('test-lr-pierce-1', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      nearThreshold: 300,
      nearDamageMultiplier: 0.76,
      farPierceBonus: 1,
    });
    const farPierce0 = makeLongRangeCard('test-lr-pierce-0', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      nearThreshold: 300,
      nearDamageMultiplier: 0.76,
      farPierceBonus: 0,
    });

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly turretId: TurretId;
      readonly specOverrides?: Partial<TurretSpec>;
      readonly baseHits: number;
      readonly boostedHits: number;
      readonly enemyDistsRoad: readonly number[];
    }> = [
      {
        label: 'ashrain (2 -> 3)',
        turretId: 'ashrain',
        baseHits: 2,
        boostedHits: 3,
        enemyDistsRoad: [680, 730, 780, 830, 880],
      },
      {
        label: 'ashlance (6 -> 7)',
        turretId: 'ashlance',
        baseHits: 6,
        boostedHits: 7,
        enemyDistsRoad: [670, 710, 750, 790, 830, 870, 910, 950],
      },
      {
        label: 'ridgebreaker (6 -> 7)',
        turretId: 'ridgebreaker',
        baseHits: 6,
        boostedHits: 7,
        enemyDistsRoad: [670, 710, 750, 790, 830, 870, 910, 950],
      },
      {
        label: '0-pierce linear shot (1 -> 2, i.e. pierce 0 -> 1)',
        turretId: 'ashrain',
        specOverrides: { pierce: 0 },
        baseHits: 1,
        boostedHits: 2,
        enemyDistsRoad: [680, 740, 800, 860],
      },
    ];

    for (const tc of cases) {
      const sBase = createArenaState(9801, tc.turretId, [farPierce0], tc.specOverrides);
      const sBoost = createArenaState(9801, tc.turretId, [farPierce1], tc.specOverrides);
      expect(applyUpgradeCard(sBase, farPierce0.id, getFullCardPool([farPierce0]))).toBe(true);
      expect(applyUpgradeCard(sBoost, farPierce1.id, getFullCardPool([farPierce1]))).toBe(true);
      expect(sBase.cardMods.longRangeFarPierceBonus).toBeUndefined();
      expect(sBoost.cardMods.longRangeFarPierceBonus).toBe(1);

      const baseTargets = tc.enemyDistsRoad.map((d) =>
        injectAsher(sBase, { x: TURRET_X, y: roadDistToY(d), hp: 5_000, maxHp: 5_000 }),
      );
      const boostTargets = tc.enemyDistsRoad.map((d) =>
        injectAsher(sBoost, { x: TURRET_X, y: roadDistToY(d), hp: 5_000, maxHp: 5_000 }),
      );

      fireSingleVolleyAndDrain(sBase);
      fireSingleVolleyAndDrain(sBoost);

      expect(countDamagedAshers(baseTargets), `${tc.label} baseline`).toBe(tc.baseHits);
      expect(countDamagedAshers(boostTargets), `${tc.label} boosted`).toBe(tc.boostedHits);
      // Last enemy beyond boosted pierce limit must remain completely untouched
      expect(boostTargets[tc.boostedHits]!.hp).toBe(5_000);

      // For ashlance, verify 7th pierced enemy also receives natural escalating pierceDamageRamp
      if (tc.turretId === 'ashlance') {
        const dmgHit1 = 5_000 - boostTargets[0]!.hp;
        const dmgHit7 = 5_000 - boostTargets[6]!.hp;
        expect(dmgHit7).toBeGreaterThan(dmgHit1 * 2);
      }
    }

    // Also verify farPierceBonus: 2 grants +2 pierce once (0-pierce shot hits 3 enemies, 4th untouched)
    const farPierce2 = makeLongRangeCard('test-lr-pierce-2', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      farPierceBonus: 2,
    });
    const sTwo = createArenaState(9802, 'ashrain', [farPierce2], { pierce: 0 });
    expect(applyUpgradeCard(sTwo, farPierce2.id, getFullCardPool([farPierce2]))).toBe(true);
    expect(sTwo.cardMods.longRangeFarPierceBonus).toBe(2);
    const twoTargets = [680, 730, 780, 830].map((d) =>
      injectAsher(sTwo, { x: TURRET_X, y: roadDistToY(d), hp: 5_000, maxHp: 5_000 }),
    );
    fireSingleVolleyAndDrain(sTwo);
    expect(countDamagedAshers(twoTargets)).toBe(3);
    expect(twoTargets[3]!.hp).toBe(5_000);
  });

  it('does NOT grant pierce at or inside farThreshold (distRoad <= 650) and grants once when later crossing > 650', () => {
    const farPierce1 = makeLongRangeCard('test-lr-boundary', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      farPierceBonus: 1,
    });
    const pool = getFullCardPool([farPierce1]);

    // 1. Inside farThreshold (distRoad = 400 and 500 <= 650): 0-pierce shot hits ONLY 1 enemy
    const sInside = createArenaState(9810, 'ashrain', [farPierce1], { pierce: 0 });
    expect(applyUpgradeCard(sInside, farPierce1.id, pool)).toBe(true);
    const in1 = injectAsher(sInside, { x: TURRET_X, y: roadDistToY(400), hp: 5_000 });
    const in2 = injectAsher(sInside, { x: TURRET_X, y: roadDistToY(500), hp: 5_000 });
    fireSingleVolleyAndDrain(sInside);
    expect(in1.hp).toBeLessThan(5_000);
    expect(in2.hp).toBe(5_000);

    // 2. Exact boundary distRoad === 650: strict > 650 required, so 0-pierce shot hits ONLY 1 enemy
    const sExact = createArenaState(9811, 'ashrain', [farPierce1], { pierce: 0 });
    expect(applyUpgradeCard(sExact, farPierce1.id, pool)).toBe(true);
    const ex1 = injectAsher(sExact, { x: TURRET_X, y: roadDistToY(650), hp: 5_000 });
    const ex2 = injectAsher(sExact, { x: TURRET_X, y: roadDistToY(720), hp: 5_000 });
    fireSingleVolleyAndDrain(sExact);
    expect(ex1.hp).toBeLessThan(5_000);
    expect(ex2.hp).toBe(5_000);

    // 3. Strictly beyond boundary (distRoad = 651 > 650): 0-pierce shot grants +1 and pierces to 2nd enemy
    const sJustOver = createArenaState(9812, 'ashrain', [farPierce1], { pierce: 0 });
    expect(applyUpgradeCard(sJustOver, farPierce1.id, pool)).toBe(true);
    const ov1 = injectAsher(sJustOver, { x: TURRET_X, y: roadDistToY(651), hp: 5_000 });
    const ov2 = injectAsher(sJustOver, { x: TURRET_X, y: roadDistToY(720), hp: 5_000 });
    const ov3 = injectAsher(sJustOver, { x: TURRET_X, y: roadDistToY(790), hp: 5_000 });
    fireSingleVolleyAndDrain(sJustOver);
    expect(ov1.hp).toBeLessThan(5_000);
    expect(ov2.hp).toBeLessThan(5_000);
    expect(ov3.hp).toBe(5_000);

    // 4. Hit #1 inside <= 650 (no grant), pierce with base pierce=1 to Hit #2 > 650 -> grants +1 on Hit #2 -> hits Hit #3 (and stops before Hit #4)
    const sCross = createArenaState(9813, 'ashrain', [farPierce1], { pierce: 1 });
    expect(applyUpgradeCard(sCross, farPierce1.id, pool)).toBe(true);
    const c1 = injectAsher(sCross, { x: TURRET_X, y: roadDistToY(500), hp: 5_000 });
    const c2 = injectAsher(sCross, { x: TURRET_X, y: roadDistToY(680), hp: 5_000 });
    const c3 = injectAsher(sCross, { x: TURRET_X, y: roadDistToY(750), hp: 5_000 });
    const c4 = injectAsher(sCross, { x: TURRET_X, y: roadDistToY(820), hp: 5_000 });
    fireSingleVolleyAndDrain(sCross);
    expect(c1.hp).toBeLessThan(5_000);
    expect(c2.hp).toBeLessThan(5_000);
    expect(c3.hp).toBeLessThan(5_000);
    expect(c4.hp).toBe(5_000);
  });

  it('grants AT MOST ONCE per projectile (farPierceGranted = true), including across multi-hit single-tick sweeps', () => {
    const farPierce1 = makeLongRangeCard('test-lr-once', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      farPierceBonus: 1,
    });
    const pool = getFullCardPool([farPierce1]);

    // Slow projectile so we can inspect in-flight proj.farPierceGranted right after Hit #1
    const sInFlight = createArenaState(9820, 'ashrain', [farPierce1], {
      pierce: 1, // base 2 hits -> boosted 3 hits
      projectileSpeed: 900,
    });
    expect(applyUpgradeCard(sInFlight, farPierce1.id, pool)).toBe(true);
    const t1 = injectAsher(sInFlight, { x: TURRET_X, y: roadDistToY(680), hp: 5_000 });
    const t2 = injectAsher(sInFlight, { x: TURRET_X, y: roadDistToY(760), hp: 5_000 });
    const t3 = injectAsher(sInFlight, { x: TURRET_X, y: roadDistToY(840), hp: 5_000 });
    const t4 = injectAsher(sInFlight, { x: TURRET_X, y: roadDistToY(920), hp: 5_000 });

    sInFlight.turret.fireCooldown = 0;
    stepSim(sInFlight, { aimX: TURRET_X, aimY: 90, holdFire: true });
    // Before reaching Hit #1, farPierceGranted must remain undefined
    expect(sInFlight.projectiles.length).toBe(1);
    expect(sInFlight.projectiles[0]!.farPierceGranted).toBeUndefined();
    expect('farPierceGranted' in sInFlight.projectiles[0]!).toBe(false);

    // Advance until Hit #1 occurs
    let sawGrantedAfterHit1 = false;
    for (let tick = 0; tick < 80; tick += 1) {
      stepSim(sInFlight, { aimX: TURRET_X, aimY: 90, holdFire: false });
      if (t1.hp < 5_000 && t2.hp === 5_000) {
        expect(sInFlight.projectiles.length).toBe(1);
        expect(sInFlight.projectiles[0]!.farPierceGranted).toBe(true);
        // Base pierceLeft was 1 -> granted +1 (=2) -> decremented by 1 on Hit #1 => 1 remaining
        expect(sInFlight.projectiles[0]!.pierceLeft).toBe(1);
        sawGrantedAfterHit1 = true;
        break;
      }
    }
    expect(sawGrantedAfterHit1).toBe(true);

    // Drain rest of flight -> must hit t2 and t3, NEVER t4 (not +3!)
    for (let tick = 0; tick < 80 && sInFlight.projectiles.length > 0; tick += 1) {
      stepSim(sInFlight, { aimX: TURRET_X, aimY: 90, holdFire: false });
    }
    expect(t1.hp).toBeLessThan(5_000);
    expect(t2.hp).toBeLessThan(5_000);
    expect(t3.hp).toBeLessThan(5_000);
    expect(t4.hp).toBe(5_000);

    // Same-tick swept multi-hit (huge speed traversing 5 tightly packed enemies > 650u in 1 tick)
    const sSweep = createArenaState(9821, 'ashrain', [farPierce1], {
      pierce: 0,
      projectileSpeed: 50_000,
    });
    expect(applyUpgradeCard(sSweep, farPierce1.id, pool)).toBe(true);
    const sweepTargets = [670, 695, 720, 745, 770].map((d) =>
      injectAsher(sSweep, { x: TURRET_X, y: roadDistToY(d), hp: 5_000 }),
    );
    fireSingleVolleyAndDrain(sSweep);
    expect(countDamagedAshers(sweepTargets)).toBe(2);
    expect(sweepTargets[2]!.hp).toBe(5_000);
    expect(sweepTargets[3]!.hp).toBe(5_000);
    expect(sweepTargets[4]!.hp).toBe(5_000);
  });

  it('does NOT grant phantom pierce when blocked by an active tower shield (shield > 0 && shieldBlocksPierce === true)', () => {
    const farPierce2 = makeLongRangeCard('test-lr-tower-shield', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      farPierceBonus: 2,
    });
    const pool = getFullCardPool([farPierce2]);

    // 1. Tower shield holds after hit -> stops shot, enemy behind untouched
    const sBlockedHold = createArenaState(9830, 'ashlance', [farPierce2], {
      damage: 40,
      pierce: 5,
    });
    expect(applyUpgradeCard(sBlockedHold, farPierce2.id, pool)).toBe(true);
    const wallHold = injectAsher(sBlockedHold, {
      x: TURRET_X,
      y: roadDistToY(700),
      hp: 5_000,
      shield: 500,
      maxShield: 500,
      shieldBlocksPierce: true,
    });
    const behindHold = injectAsher(sBlockedHold, {
      x: TURRET_X,
      y: roadDistToY(770),
      hp: 5_000,
    });
    fireSingleVolleyAndDrain(sBlockedHold);
    expect(wallHold.shield).toBeLessThan(500);
    expect(behindHold.hp).toBe(5_000);

    // 2. Tower shield breaks ON THIS HIT (shieldBeforeHit > 0 -> shield === 0 after hit):
    // still stops shot (no phantom pierce through breaking tower shield!)
    const sBlockedBreak = createArenaState(9831, 'ridgebreaker', [farPierce2], {
      damage: 300,
      pierce: 0,
    });
    expect(applyUpgradeCard(sBlockedBreak, farPierce2.id, pool)).toBe(true);
    const wallBreak = injectAsher(sBlockedBreak, {
      x: TURRET_X,
      y: roadDistToY(700),
      hp: 5_000,
      shield: 20,
      maxShield: 20,
      shieldBlocksPierce: true,
    });
    const behindBreak = injectAsher(sBlockedBreak, {
      x: TURRET_X,
      y: roadDistToY(770),
      hp: 5_000,
    });
    fireSingleVolleyAndDrain(sBlockedBreak);
    expect(wallBreak.shield).toBe(0);
    expect(behindBreak.hp).toBe(5_000);

    // 3. Control: normal non-pierce-blocking shield (shieldBlocksPierce omitted/false) DOES grant farPierceBonus
    const sNormalShield = createArenaState(9832, 'ashrain', [farPierce2], {
      damage: 40,
      pierce: 0,
    });
    expect(applyUpgradeCard(sNormalShield, farPierce2.id, pool)).toBe(true);
    const normalShielded = injectAsher(sNormalShield, {
      x: TURRET_X,
      y: roadDistToY(700),
      hp: 5_000,
      shield: 500,
      maxShield: 500,
    });
    const behindNormal = injectAsher(sNormalShield, {
      x: TURRET_X,
      y: roadDistToY(770),
      hp: 5_000,
    });
    fireSingleVolleyAndDrain(sNormalShield);
    expect(normalShielded.shield).toBeLessThan(500);
    expect(behindNormal.hp).toBeLessThan(5_000);

    // 4. Control: already-broken tower shield (shield === 0, shieldBlocksPierce === true) DOES grant farPierceBonus
    const sAlreadyBroken = createArenaState(9833, 'ashrain', [farPierce2], {
      damage: 40,
      pierce: 0,
    });
    expect(applyUpgradeCard(sAlreadyBroken, farPierce2.id, pool)).toBe(true);
    const brokenWall = injectAsher(sAlreadyBroken, {
      x: TURRET_X,
      y: roadDistToY(700),
      hp: 5_000,
      shield: 0,
      maxShield: 200,
      shieldBlocksPierce: true,
    });
    const behindBroken = injectAsher(sAlreadyBroken, {
      x: TURRET_X,
      y: roadDistToY(770),
      hp: 5_000,
    });
    fireSingleVolleyAndDrain(sAlreadyBroken);
    expect(brokenWall.hp).toBeLessThan(5_000);
    expect(behindBroken.hp).toBeLessThan(5_000);
  });

  it('aligns farPierceBonus with #33 Terminal Execution (R77-1): evaluates #33 terminal hit first and grants farPierceBonus once on a far terminal hit without swallowing terminal crit or inflating starting pierce cap', () => {
    const farPierce1 = makeLongRangeCard('test-lr-with-33', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      nearThreshold: 300,
      nearDamageMultiplier: 0.76,
      farPierceBonus: 1,
    });
    const pool = getFullCardPool([farPierce1]);

    // 1. ridgebreaker with spec.pierce = 1: #33 applies initialPierceDelta = -1 -> starting pierceLeft === 0!
    // Combined with #12(farPierceBonus=1): hit 1 > 650u evaluates isLinearTerminal FIRST (gets #33 terminal crit!),
    // THEN grants +1 far pierce once (farPierceGranted = true) to pierce into e2 (normal far follow-through, R79-1 single non-kill terminal budget), stopping before e3.
    const sFar = createArenaState(9840, 'ridgebreaker', [], {
      damage: 100,
      pierce: 1,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sFar.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sFar, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sFar, farPierce1.id, pool)).toBe(true);

    const e1 = injectAsher(sFar, { x: TURRET_X, y: roadDistToY(680), hp: 5_000 });
    const e2 = injectAsher(sFar, { x: TURRET_X, y: roadDistToY(750), hp: 5_000 });
    const e3 = injectAsher(sFar, { x: TURRET_X, y: roadDistToY(820), hp: 5_000 });

    const evsFar = fireSingleVolleyAndDrain(sFar);
    const hitsFar = evsFar.filter(
      (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit',
    );
    expect(hitsFar.length).toBe(2);

    // Hit 1 on e1: isLinearTerminal evaluated FIRST => #33 terminal guaranteed crit (100 * 1.16 * 1.35 * 2.0 = 313.2)!
    const hit1 = hitsFar.find((h) => h.targetId === e1.id)!;
    expect(hit1).toBeDefined();
    expect(hit1.isCrit).toBe(true);
    expect(hit1.damage).toBeCloseTo(313.2, 3);

    // Hit 2 on e2: farPierceBonus pierced e1 -> e2 with normal far follow-through damage (R79-1: no 2nd free non-kill #33 terminal crit!)
    const hit2 = hitsFar.find((h) => h.targetId === e2.id)!;
    expect(hit2).toBeDefined();
    expect(hit2.isCrit).toBe(false);
    expect(hit2.damage).toBeCloseTo(116, 3);

    // e3 remains untouched
    expect(e3.hp).toBe(5_000);

    // 2. 3-target long-range column (680/740/800 + 860) with pierce=6 (#33 caps starting pierceLeft=2):
    // Hits 1-2 do NOT inflate pierceLeft 2->3; Hit 3 strictly triggers #33 terminal crit and grants +1 into Hit 4!
    const sCol = createArenaState(9842, 'ridgebreaker', [], {
      damage: 100,
      pierce: 6,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sCol.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sCol, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sCol, farPierce1.id, pool)).toBe(true);
    const colTargets = [680, 740, 800, 860, 920].map((d) =>
      injectAsher(sCol, { x: TURRET_X, y: roadDistToY(d), hp: 5_000 }),
    );
    const colHits = fireSingleVolleyAndDrain(sCol).filter(
      (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit',
    );
    expect(colHits.length).toBe(4);
    expect(colHits.map((h) => h.isCrit)).toEqual([false, false, true, false]);
    expect(colTargets[4]!.hp).toBe(5_000);

    // 3. Control inside farThreshold (distRoad = 450 <= 650): no far pierce granted -> Hit 1 IS immediately #33 terminal crit and stops!
    const sMid = createArenaState(9841, 'ridgebreaker', [], {
      damage: 100,
      pierce: 1,
      critChance: 0,
      critMultiplier: 2.0,
      pierceDamageRamp: 0,
    });
    sMid.cardMods.baseArmorShred = 0;
    expect(applyUpgradeCard(sMid, 'ballistics-terminal-execution', pool)).toBe(true);
    expect(applyUpgradeCard(sMid, farPierce1.id, pool)).toBe(true);

    const m1 = injectAsher(sMid, { x: TURRET_X, y: roadDistToY(450), hp: 5_000 });
    const m2 = injectAsher(sMid, { x: TURRET_X, y: roadDistToY(520), hp: 5_000 });
    const evsMid = fireSingleVolleyAndDrain(sMid);
    const hitsMid = evsMid.filter(
      (e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit',
    );
    expect(hitsMid.length).toBe(1);
    expect(hitsMid[0]!.targetId).toBe(m1.id);
    expect(hitsMid[0]!.isCrit).toBe(true);
    expect(m2.hp).toBe(5_000);
  });

  it('isolates non-main / non-linear shots: ricochet children, deployables (#55), counter_salvo (#15), delayed_mortar, returning_blade, and #28 wall-bank cap', () => {
    const farPierce2 = makeLongRangeCard('test-lr-iso', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      farPierceBonus: 2,
    });
    const pool = getFullCardPool([farPierce2]);

    // 1. Ricochet child / bounced projectile (bouncedCount >= 1 / isRicochetShot: true) MUST NOT gain farPierceBonus
    const sRico = createArenaState(9850, 'ashrain', [farPierce2], { pierce: 0 });
    expect(applyUpgradeCard(sRico, farPierce2.id, pool)).toBe(true);
    const rTarget1 = injectAsher(sRico, { x: TURRET_X, y: roadDistToY(700), hp: 5_000 });
    const rTarget2 = injectAsher(sRico, { x: TURRET_X, y: roadDistToY(760), hp: 5_000 });
    sRico.projectiles.push({
      id: sRico.nextEntityId++,
      weaponId: 'ashrain',
      x: TURRET_X,
      y: roadDistToY(660),
      prevX: TURRET_X,
      prevY: roadDistToY(650),
      vx: 0,
      vy: -900,
      radius: 4,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 1,
      isRicochetShot: true,
      hitIds: [],
      lifeTicks: 0,
    });
    for (let t = 0; t < 40 && sRico.projectiles.length > 0; t += 1) {
      stepSim(sRico, { aimX: TURRET_X, aimY: 90, holdFire: false });
    }
    expect(rTarget1.hp).toBeLessThan(5_000);
    expect(rTarget2.hp).toBe(5_000);

    // 1b. Live #05 ricochet child spawned on hit + collectReservedPierceIds integration:
    // 0-pierce main shot hits eA (>650) -> gains +1 far pierce -> pierces straight to eB,
    // AND spawns ricochet child aimed at flank eC (NOT eB), and child does NOT pierce through eC into eD behind eC!
    const sLiveRico = createArenaState(9851, 'ashrain', [farPierce2], { pierce: 0 });
    expect(applyUpgradeCard(sLiveRico, 'ballistics-ricochet-edge', pool)).toBe(true);
    expect(applyUpgradeCard(sLiveRico, farPierce2.id, pool)).toBe(true);
    const eA = injectAsher(sLiveRico, { x: TURRET_X, y: roadDistToY(680), hp: 5_000 });
    const eB = injectAsher(sLiveRico, { x: TURRET_X, y: roadDistToY(720), hp: 5_000 });
    const eC = injectAsher(sLiveRico, { x: TURRET_X + 55, y: roadDistToY(680), hp: 5_000 });
    const eD = injectAsher(sLiveRico, { x: TURRET_X + 100, y: roadDistToY(680), hp: 5_000 });
    fireSingleVolleyAndDrain(sLiveRico);
    expect(eA.hp).toBeLessThan(5_000);
    expect(eB.hp).toBeLessThan(5_000); // parent gained farPierceBonus & pierced eA -> eB
    expect(eC.hp).toBeLessThan(5_000); // ricochet child reserved eB and hopped to flank eC
    expect(eD.hp).toBe(5_000); // ricochet child did NOT gain farPierceBonus to pierce eC -> eD

    // 2. #55 Deployable shot (isDeployableShot: true) MUST NOT gain farPierceBonus
    const sDep = createArenaState(9852, 'ashrain', [farPierce2], { pierce: 0 });
    expect(applyUpgradeCard(sDep, 'chassis-shoulder-autocannon', pool)).toBe(true);
    expect(applyUpgradeCard(sDep, farPierce2.id, pool)).toBe(true);
    const d1 = injectAsher(sDep, { x: TURRET_X, y: roadDistToY(700), hp: 5_000 });
    const d2 = injectAsher(sDep, { x: TURRET_X, y: roadDistToY(760), hp: 5_000 });
    sDep.projectiles.push({
      id: sDep.nextEntityId++,
      weaponId: 'shoulder_autocannon',
      x: TURRET_X,
      y: roadDistToY(660),
      prevX: TURRET_X,
      prevY: roadDistToY(650),
      vx: 0,
      vy: -900,
      radius: 4,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      isDeployableShot: true,
      hitIds: [],
      lifeTicks: 0,
    });
    for (let t = 0; t < 40 && sDep.projectiles.length > 0; t += 1) {
      stepSim(sDep, { aimX: TURRET_X, aimY: 90, holdFire: false });
    }
    expect(d1.hp).toBeLessThan(5_000);
    expect(d2.hp).toBe(5_000);

    // 3. #15 Counter Salvo (hitscan): hull damage triggers counter shot at far attacker > 650u,
    // MUST NOT pierce through attacker into a second enemy lined up directly behind it
    const sCounter = createArenaState(9853, 'ridgebreaker', [farPierce2], {
      range: 980,
      pierce: 6,
    });
    expect(applyUpgradeCard(sCounter, 'survival-reactive-counterbarrage', pool)).toBe(true);
    expect(applyUpgradeCard(sCounter, farPierce2.id, pool)).toBe(true);
    const spitter = injectAsher(sCounter, {
      x: TURRET_X,
      y: roadDistToY(700),
      hp: 5_000,
      contactDamage: 12,
      stopRange: 750,
      rangedCooldownTicks: 1,
      rangedAttackIntervalTicks: 120,
    });
    const behindSpitter = injectAsher(sCounter, {
      x: TURRET_X,
      y: roadDistToY(760),
      hp: 5_000,
    });
    const hpBefore = sCounter.hp;
    stepSim(sCounter, { aimX: TURRET_X, aimY: 90, holdFire: false });
    expect(sCounter.hp).toBeLessThan(hpBefore);
    expect(spitter.hp).toBeLessThan(5_000);
    expect(behindSpitter.hp).toBe(5_000);

    // 4. delayed_mortar (cinderlob): mortar shell detonating > 650u never receives farPierceGranted
    const sMortar = createArenaState(9854, 'cinderlob', [farPierce2]);
    expect(applyUpgradeCard(sMortar, farPierce2.id, pool)).toBe(true);
    injectAsher(sMortar, { x: TURRET_X, y: roadDistToY(700), hp: 5_000 });
    sMortar.turret.fireCooldown = 0;
    stepSim(sMortar, { aimX: TURRET_X, aimY: roadDistToY(700), holdFire: true });
    expect(sMortar.projectiles.length).toBe(1);
    expect(sMortar.projectiles[0]!.delivery).toBe('delayed_mortar');
    for (let t = 0; t < 60 && sMortar.projectiles.length > 0; t += 1) {
      expect(sMortar.projectiles[0]!.farPierceGranted).toBeUndefined();
      stepSim(sMortar, { aimX: TURRET_X, aimY: roadDistToY(700), holdFire: false });
    }

    // 5. returning_blade (tidereel): outbound blade hitting enemies > 650u MUST NOT gain farPierceBonus
    const sBladeBase = createArenaState(9855, 'tidereel', [], { pierce: 1 });
    const sBladeBoost = createArenaState(9855, 'tidereel', [farPierce2], { pierce: 1 });
    expect(applyUpgradeCard(sBladeBoost, farPierce2.id, pool)).toBe(true);
    const bladeDists = [680, 720, 760, 800, 840];
    const bTargetsBase = bladeDists.map((d) =>
      injectAsher(sBladeBase, { x: TURRET_X, y: roadDistToY(d), hp: 5_000 }),
    );
    const bTargetsBoost = bladeDists.map((d) =>
      injectAsher(sBladeBoost, { x: TURRET_X, y: roadDistToY(d), hp: 5_000 }),
    );
    sBladeBase.turret.fireCooldown = 0;
    sBladeBoost.turret.fireCooldown = 0;
    stepSim(sBladeBase, { aimX: TURRET_X, aimY: roadDistToY(880), holdFire: true });
    stepSim(sBladeBoost, { aimX: TURRET_X, aimY: roadDistToY(880), holdFire: true });
    for (let t = 0; t < 140; t += 1) {
      for (const p of sBladeBoost.projectiles) {
        expect(p.farPierceGranted).toBeUndefined();
      }
      if (sBladeBase.projectiles.length === 0 && sBladeBoost.projectiles.length === 0) break;
      stepSim(sBladeBase, { aimX: TURRET_X, aimY: roadDistToY(880), holdFire: false });
      stepSim(sBladeBoost, { aimX: TURRET_X, aimY: roadDistToY(880), holdFire: false });
    }
    expect(countDamagedAshers(bTargetsBoost)).toBe(countDamagedAshers(bTargetsBase));

    // 6. #28 Guardrail wall-bounce (ridgebreaker): once farPierceGranted is true, wall bounce
    // does NOT reset or re-grant it; and an ungranted wall-banked main shot (bouncedCount === 0)
    // still grants farPierceBonus at most once beyond farThreshold.
    const sBank = createArenaState(9856, 'ridgebreaker', [], { pierce: 1 });
    expect(applyUpgradeCard(sBank, 'ballistics-guardrail-bankshot', pool)).toBe(true);
    expect(applyUpgradeCard(sBank, farPierce2.id, pool)).toBe(true);
    const bankTargets = [680, 720, 760, 800, 840].map((d) =>
      injectAsher(sBank, { x: TURRET_X, y: roadDistToY(d), hp: 5_000 }),
    );
    sBank.projectiles.push({
      id: sBank.nextEntityId++,
      weaponId: 'ridgebreaker',
      x: TURRET_X,
      y: roadDistToY(660),
      prevX: TURRET_X,
      prevY: roadDistToY(650),
      vx: 0,
      vy: -900,
      radius: 4,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 1, // base 2 hits; already marked farPierceGranted=true with hasWallBounced=true -> must hit ONLY 2, never 4!
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      wallBouncesLeft: 0,
      hasWallBounced: true,
      farPierceGranted: true,
      hitIds: [],
      lifeTicks: 0,
    });
    for (let t = 0; t < 40 && sBank.projectiles.length > 0; t += 1) {
      stepSim(sBank, { aimX: TURRET_X, aimY: 90, holdFire: false });
    }
    expect(countDamagedAshers(bankTargets)).toBe(2);

    // 6b. Live #28 wall bounce preserves farPierceGranted === true across commitGuardrailBounce
    const sLiveBank = createArenaState(9857, 'ridgebreaker', [], { pierce: 1, range: 1_400 });
    expect(applyUpgradeCard(sLiveBank, 'ballistics-guardrail-bankshot', pool)).toBe(true);
    expect(applyUpgradeCard(sLiveBank, farPierce2.id, pool)).toBe(true);
    // Fire rightwards at angle toward right rail (x = 490) past y = 350 (> 650u road dist):
    // Aim at (490, 350) -> dx = +220, dy = -510. Place first enemy along pre-wall segment at (420, 512) -> wait:
    // distRoad of (460, 360) = hypot(190, -500) / 0.75 = 713.2 > 650!
    // Pre-wall ray from (270, 860) toward (490, 310): t = 0.85 -> (457, 392.5), distRoad = hypot(187, -467.5)/0.75 = 671.3 > 650!
    const preWallEnemy = injectAsher(sLiveBank, {
      x: 457,
      y: 392.5,
      hp: 5_000,
      radius: 18,
    });
    sLiveBank.turret.fireCooldown = 0;
    stepSim(sLiveBank, { aimX: 490, aimY: 310, holdFire: true });
    let sawBouncedAndGranted = false;
    for (let t = 0; t < 60 && sLiveBank.projectiles.length > 0; t += 1) {
      stepSim(sLiveBank, { aimX: 490, aimY: 310, holdFire: false });
      const p = sLiveBank.projectiles[0];
      if (p && p.hasWallBounced === true) {
        expect(preWallEnemy.hp).toBeLessThan(5_000);
        expect(p.farPierceGranted).toBe(true);
        // Started pierceLeft=1 -> granted +2 (=3) on preWallEnemy -> decremented to 2 -> preserved after wall bounce!
        expect(p.pierceLeft).toBe(2);
        sawBouncedAndGranted = true;
        break;
      }
    }
    expect(sawBouncedAndGranted).toBe(true);
  });

  it('sanitizes, floors, clamps [0, 2], stacks additively capped at 2, updates alreadyActive, and fails closed on non-finite/negative values', () => {
    const invalidValues: readonly number[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      -99,
      0,
      0.9,
      0.9999,
    ];
    for (let idx = 0; idx < invalidValues.length; idx += 1) {
      const val = invalidValues[idx]!;
      const card = makeLongRangeCard(`test-lr-invalid-${idx}`, { farPierceBonus: val });
      const s = createArenaState(9860 + idx, 'ashrain', [card]);
      expect(applyUpgradeCard(s, card.id, getFullCardPool([card]))).toBe(true);
      expect(s.cardMods.longRangeFarPierceBonus).toBeUndefined();
      expect('longRangeFarPierceBonus' in s.cardMods).toBe(false);
      expect(Object.keys(s.cardMods).length).toBe(98);
    }

    // Floor & clamp mapping: 1.7 -> 1, 2.9 -> 2, 5 -> 2
    const c17 = makeLongRangeCard('test-lr-1-7', { farPierceBonus: 1.7 });
    const s17 = createArenaState(9870, 'ashrain', [c17]);
    expect(applyUpgradeCard(s17, c17.id, getFullCardPool([c17]))).toBe(true);
    expect(s17.cardMods.longRangeFarPierceBonus).toBe(1);

    const c5 = makeLongRangeCard('test-lr-5', { farPierceBonus: 5 });
    const s5 = createArenaState(9871, 'ashrain', [c5]);
    expect(applyUpgradeCard(s5, c5.id, getFullCardPool([c5]))).toBe(true);
    expect(s5.cardMods.longRangeFarPierceBonus).toBe(2);

    // Additive stacking capped at 2: 1 + 1 -> 2, 2 + 1 -> 2, 1 + 0 -> 1, 1 + NaN -> 1
    const cStackA = makeLongRangeCard('test-lr-stack-a', { farPierceBonus: 1, maxStacks: 3 });
    const cStackB = makeLongRangeCard('test-lr-stack-b', { farPierceBonus: 1, maxStacks: 3 });
    const cStackZero = makeLongRangeCard('test-lr-stack-zero', { farPierceBonus: 0, maxStacks: 3 });
    const cStackNaN = makeLongRangeCard('test-lr-stack-nan', {
      farPierceBonus: Number.NaN,
      maxStacks: 3,
    });
    const stackPool = getFullCardPool([cStackA, cStackB, cStackZero, cStackNaN]);

    const sStack = createArenaState(9872, 'ashrain', [cStackA, cStackB, cStackZero, cStackNaN]);
    expect(applyUpgradeCard(sStack, cStackA.id, stackPool)).toBe(true);
    expect(sStack.cardMods.longRangeFarPierceBonus).toBe(1);
    expect(applyUpgradeCard(sStack, cStackZero.id, stackPool)).toBe(true);
    expect(sStack.cardMods.longRangeFarPierceBonus).toBe(1);
    expect(applyUpgradeCard(sStack, cStackNaN.id, stackPool)).toBe(true);
    expect(sStack.cardMods.longRangeFarPierceBonus).toBe(1);
    expect(applyUpgradeCard(sStack, cStackB.id, stackPool)).toBe(true);
    expect(sStack.cardMods.longRangeFarPierceBonus).toBe(2);
    expect(applyUpgradeCard(sStack, cStackA.id, stackPool)).toBe(true);
    expect(sStack.cardMods.longRangeFarPierceBonus).toBe(2);

    // alreadyActive includes (cm.longRangeFarPierceBonus ?? 0) > 0 even when damage/crit/near are neutral
    const cPierceOnly = makeLongRangeCard('test-lr-pierce-only', {
      farThreshold: 500,
      farDamageMultiplier: 1,
      farCritChanceBonus: 0,
      nearThreshold: 0,
      nearDamageMultiplier: 1,
      farPierceBonus: 1,
    });
    const cLater = makeLongRangeCard('test-lr-later', {
      farThreshold: 700,
      farDamageMultiplier: 1.1,
      farCritChanceBonus: 0.05,
      nearThreshold: 250,
      nearDamageMultiplier: 0.8,
      farPierceBonus: 1,
    });
    const activePool = getFullCardPool([cPierceOnly, cLater]);
    const sActive = createArenaState(9873, 'ashrain', [cPierceOnly, cLater]);
    // Directly seed only longRangeFarPierceBonus > 0 with farThreshold = 0 to prove alreadyActive branch fires
    sActive.cardMods.longRangeFarPierceBonus = 1;
    sActive.cardMods.longRangeFarThreshold = 0;
    sActive.cardMods.longRangeNearThreshold = 0;
    expect(applyUpgradeCard(sActive, cLater.id, activePool)).toBe(true);
    // Because alreadyActive was true via longRangeFarPierceBonus > 0, Math.min(prevFar=0, nextFar=700) === 0
    expect(sActive.cardMods.longRangeFarThreshold).toBe(0);
    expect(sActive.cardMods.longRangeFarPierceBonus).toBe(2);

    // Direct runtime corruption sanitization (NaN, Infinity, -5 => 0 pierce; 99 => clamped to 2)
    for (const badRuntime of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
      const sBad = createArenaState(9874, 'ashrain', [], { pierce: 0 });
      sBad.cardMods.longRangeFarThreshold = 650;
      sBad.cardMods.longRangeFarPierceBonus = badRuntime;
      const b1 = injectAsher(sBad, { x: TURRET_X, y: roadDistToY(700), hp: 5_000 });
      const b2 = injectAsher(sBad, { x: TURRET_X, y: roadDistToY(760), hp: 5_000 });
      fireSingleVolleyAndDrain(sBad);
      expect(b1.hp).toBeLessThan(5_000);
      expect(b2.hp).toBe(5_000);
    }

    const sOver = createArenaState(9875, 'ashrain', [], { pierce: 0 });
    sOver.cardMods.longRangeFarThreshold = 650;
    sOver.cardMods.longRangeFarPierceBonus = 99;
    const overTargets = [680, 730, 780, 830].map((d) =>
      injectAsher(sOver, { x: TURRET_X, y: roadDistToY(d), hp: 5_000 }),
    );
    fireSingleVolleyAndDrain(sOver);
    expect(countDamagedAshers(overTargets)).toBe(3); // clamped to +2 max (0 -> 2 -> 3 targets)
    expect(overTargets[3]!.hp).toBe(5_000);
  });

  it('preserves 98 base cardMods keys, sDef vs sZero bit-identical hashes, conditional hash sensitivity, and mid-flight JSON round-trip determinism', () => {
    // 1. Base cardMods key count === 98 & omitted optional key
    const baseState = createSimState(9880);
    expect(Object.keys(baseState.cardMods).length).toBe(98);
    expect('longRangeFarPierceBonus' in baseState.cardMods).toBe(false);

    // 2. Synthetic sDef (farPierceBonus omitted) vs sZero (farPierceBonus: 0) bit-identical hashes
    //    (100% decoupled from live UPGRADE_CARDS #12 so @tide-sys can enable farPierceBonus: 1 freely)
    const cDef = makeLongRangeCard('test-lr-parity', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0.14,
      nearThreshold: 300,
      nearDamageMultiplier: 0.76,
    });
    const cZero = makeLongRangeCard('test-lr-parity', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0.14,
      nearThreshold: 300,
      nearDamageMultiplier: 0.76,
      farPierceBonus: 0,
    });
    const sDef = createArenaState(9881, 'ashrain');
    const sZero = createArenaState(9881, 'ashrain');
    expect(applyUpgradeCard(sDef, cDef.id, getFullCardPool([cDef]))).toBe(true);
    expect(applyUpgradeCard(sZero, cZero.id, getFullCardPool([cZero]))).toBe(true);
    expect(Object.keys(sDef.cardMods).length).toBe(98);
    expect(Object.keys(sZero.cardMods).length).toBe(98);
    expect(hashSimState(sZero)).toBe(hashSimState(sDef));

    for (const s of [sDef, sZero]) {
      injectAsher(s, { x: TURRET_X, y: roadDistToY(700), hp: 5_000 });
      injectAsher(s, { x: TURRET_X, y: roadDistToY(760), hp: 5_000 });
      injectAsher(s, { x: TURRET_X, y: roadDistToY(820), hp: 5_000 });
    }
    for (let t = 0; t < 40; t += 1) {
      const inp: SimInput = { aimX: TURRET_X, aimY: 90, holdFire: t === 0 };
      stepSim(sDef, inp);
      stepSim(sZero, inp);
      expect(hashSimState(sZero)).toBe(hashSimState(sDef));
    }

    // 3. Conditional hash invariance (0 / -1 / NaN / false === undefined) and sensitivity (1 vs 2, farPierceGranted true)
    const probe = createArenaState(9882, 'ashrain');
    const hBase = hashSimState(probe);
    probe.cardMods.longRangeFarPierceBonus = 0;
    expect(hashSimState(probe)).toBe(hBase);
    probe.cardMods.longRangeFarPierceBonus = -1;
    expect(hashSimState(probe)).toBe(hBase);
    probe.cardMods.longRangeFarPierceBonus = Number.NaN;
    expect(hashSimState(probe)).toBe(hBase);

    probe.cardMods.longRangeFarPierceBonus = 1;
    const hBonus1 = hashSimState(probe);
    expect(hBonus1).not.toBe(hBase);
    probe.cardMods.longRangeFarPierceBonus = 2;
    const hBonus2 = hashSimState(probe);
    expect(hBonus2).not.toBe(hBase);
    expect(hBonus2).not.toBe(hBonus1);

    // Projectile farPierceGranted conditional hash sensitivity
    const dummyProj: Projectile = {
      id: 7777,
      weaponId: 'ashrain',
      x: TURRET_X,
      y: 300,
      prevX: TURRET_X,
      prevY: 320,
      vx: 0,
      vy: -900,
      radius: 4,
      damage: 18,
      baseDamage: 18,
      isCrit: false,
      pierceLeft: 1,
      piercedCount: 1,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [101],
      lifeTicks: 5,
    };
    probe.projectiles.push(dummyProj);
    const hProjUndef = hashSimState(probe);
    dummyProj.farPierceGranted = false;
    expect(hashSimState(probe)).toBe(hProjUndef);
    dummyProj.farPierceGranted = true;
    const hProjGranted = hashSimState(probe);
    expect(hProjGranted).not.toBe(hProjUndef);

    // 4. Mid-flight JSON round-trip determinism right AFTER farPierceBonus is granted
    const cRt = makeLongRangeCard('test-lr-roundtrip', {
      farThreshold: 650,
      farDamageMultiplier: 1.16,
      farCritChanceBonus: 0,
      farPierceBonus: 1,
    });
    const rtPool = getFullCardPool([cRt]);
    const sLive = createArenaState(9883, 'ashrain', [cRt], {
      pierce: 0, // base 1 hit -> boosted 2 hits
      projectileSpeed: 750,
    });
    expect(applyUpgradeCard(sLive, cRt.id, rtPool)).toBe(true);
    const rt1 = injectAsher(sLive, { x: TURRET_X, y: roadDistToY(680), hp: 5_000 });
    const rt2 = injectAsher(sLive, { x: TURRET_X, y: roadDistToY(780), hp: 5_000 });
    const rt3 = injectAsher(sLive, { x: TURRET_X, y: roadDistToY(880), hp: 5_000 });

    sLive.turret.fireCooldown = 0;
    stepSim(sLive, { aimX: TURRET_X, aimY: 90, holdFire: true });

    let pausedMidFlight = false;
    for (let t = 0; t < 80; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: 90, holdFire: false });
      if (rt1.hp < 5_000 && rt2.hp === 5_000) {
        expect(sLive.projectiles.length).toBe(1);
        expect(sLive.projectiles[0]!.farPierceGranted).toBe(true);
        expect(sLive.projectiles[0]!.pierceLeft).toBe(0);
        pausedMidFlight = true;
        break;
      }
    }
    expect(pausedMidFlight).toBe(true);

    // JSON round-trip mid-flight while farPierceGranted === true is in flight
    const sRestored = JSON.parse(JSON.stringify(sLive)) as SimState;
    expect(sRestored.projectiles[0]!.farPierceGranted).toBe(true);
    expect(hashSimState(sRestored)).toBe(hashSimState(sLive));

    for (let t = 0; t < 60; t += 1) {
      stepSim(sLive, { aimX: TURRET_X, aimY: 90, holdFire: false });
      stepSim(sRestored, { aimX: TURRET_X, aimY: 90, holdFire: false });
      expect(hashSimState(sRestored)).toBe(hashSimState(sLive));
    }
    // Both hit rt1 and rt2, neither hits rt3 (proving restored projectile preserved farPierceGranted === true and did NOT re-grant on rt2!)
    expect(rt1.hp).toBeLessThan(5_000);
    expect(rt2.hp).toBeLessThan(5_000);
    expect(rt3.hp).toBe(5_000);
    expect(sRestored.ashers.map((a) => a.hp)).toEqual(sLive.ashers.map((a) => a.hp));
  });
});
