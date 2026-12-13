import { describe, expect, it } from 'vitest';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  BOSS_SURGE_SNARE_FLOOR_MULT,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFAULT_WORLD_BOUNDS,
} from '../src/sim/constants.ts';
import { createSimState, stepSim } from '../src/sim/engine.ts';
import { getDefaultTideConfig } from '../src/sim/tide.ts';
import { applyUpgradeCard } from '../src/sim/upgrades.ts';
import type { Asher, AsherSpec, SimState, TideProvider } from '../src/sim/types.ts';

const ROAD_LEFT = DEFAULT_WORLD_BOUNDS.roadLeft;
const ROAD_RIGHT = DEFAULT_WORLD_BOUNDS.roadRight;
const TURRET_X = (ROAD_LEFT + ROAD_RIGHT) * 0.5;

const EMPTY_TIDE_PROVIDER: TideProvider = (tide) => ({
  tide,
  name: `T${tide}`,
  isBossTide: false,
  intermissionTicks: 60,
  groups: [],
});

function makeAshencrownBoss(id: number, overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;
  return {
    ...DEFAULT_ASHER_SPEC,
    id,
    kind: 'slag-hulk',
    name: def.name,
    archetype: 'armored',
    x: TURRET_X,
    y: 480,
    vx: 0,
    vy: 20,
    speed: 20,
    radius: 42,
    hp: 50,
    maxHp: 50_000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.3,
    kbResist: 0.5,
    contactDamage: 20,
    reward: def.reward,
    isBoss: true,
    tidebringerId: 'tidebringer-ashencrown',
    formIndex: 3,
    entranceComplete: true,
    phaseTransitionTicks: 0,
    hitFlashMs: 0,
    meleeAttackCooldownTicks: 120,
    meleeAttackIntervalTicks: 120,
    ...overrides,
  };
}

function makePendingBossSpec(): AsherSpec {
  const def = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
  return {
    ...DEFAULT_ASHER_SPEC,
    name: def.name,
    isBoss: true,
    tidebringerId: 'tidebringer-ironspine',
    radius: 42,
    maxHp: 10_000,
    reward: def.reward,
  };
}

function makeEscort(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    ...DEFAULT_ASHER_SPEC,
    id,
    kind: 'ash-runner',
    name: '测试灰者',
    x: ROAD_LEFT + 70,
    y: 360,
    vx: 0,
    vy: 20,
    speed: 20,
    radius: 14,
    hp: 400,
    maxHp: 400,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    kbResist: 0,
    contactDamage: 5,
    reward: 2,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makePrecisionTurret(overrides: Partial<SimState['turret']['spec']> = {}) {
  return {
    ...DEFAULT_TURRET_SPEC,
    damage: 25_000,
    fireRate: 20,
    range: 900,
    projectileSpeed: 2400,
    projectileRadius: 10,
    spreadRad: 0,
    heatSpreadRad: 0,
    critChance: 0,
    knockback: 0,
    heatPerShot: 0,
    coolRate: 40,
    ...overrides,
  };
}

describe('Core Slice L: Endless T40+ Climax Banishment Guard (P0) & #55 Shoulder Surge Snare Floor (R122-1 P1)', () => {
  it('[P0-1] Endless T40 (totalTides > tide) killing Ashencrown MUST NOT clear pending secondary Boss spawns or banish living escorts', () => {
    const state = createSimState(30601, {
      totalTides: 999,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret(),
      tideProvider: EMPTY_TIDE_PROVIDER,
    });
    state.tide = 40;
    state.tideState.tide = 40;
    state.tideState.isBossTide = true;
    state.tideState.totalToSpawn = 4;
    state.tideState.spawnedCount = 2;
    state.tideState.pendingSpawns = [
      { spawnAtTick: state.tick + 180, spec: makePendingBossSpec(), laneX: TURRET_X },
      { spawnAtTick: state.tick + 240, spec: { ...DEFAULT_ASHER_SPEC }, laneX: ROAD_LEFT + 90 },
    ];
    const boss = makeAshencrownBoss(9101, { y: 600 });
    const escort = makeEscort(9102);
    state.ashers = [boss, escort];
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    boss.formIndex = 3;
    boss.shield = 0;
    boss.hp = 50;
    boss.phaseTransitionTicks = 0;
    state.ashers = [boss, escort];
    state.turret.fireCooldown = 0;

    for (let t = 0; t < 20 && state.ashers.some((a) => a.id === boss.id); t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
    }

    expect(state.ashers.some((a) => a.id === boss.id)).toBe(false);
    expect(state.phase).toBe('combat');
    expect(state.tideState.pendingSpawns.length).toBe(2);
    expect(state.tideState.pendingSpawns[0]?.spec.isBoss).toBe(true);
    expect(state.ashers.some((a) => a.id === escort.id && a.hp > 0)).toBe(true);
  });

  it('[P0-2] Final tide (tide === totalTides) with dual Bosses (living or pending) suppresses banishment on first kill and banishes cleanly on last Ashencrown kill', () => {
    // Case A: Another pending Boss still in pendingSpawns on final tide
    const statePending = createSimState(30602, {
      totalTides: 40,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret(),
      tideProvider: EMPTY_TIDE_PROVIDER,
    });
    statePending.tide = 40;
    statePending.tideState.tide = 40;
    statePending.tideState.isBossTide = true;
    statePending.tideState.totalToSpawn = 3;
    statePending.tideState.spawnedCount = 2;
    statePending.tideState.pendingSpawns = [
      { spawnAtTick: statePending.tick + 300, spec: makePendingBossSpec(), laneX: TURRET_X },
    ];
    const bossA = makeAshencrownBoss(9201, { y: 600 });
    const escortA = makeEscort(9202);
    statePending.ashers = [bossA, escortA];
    stepSim(statePending, { aimX: bossA.x, aimY: bossA.y, holdFire: false });
    bossA.formIndex = 3;
    bossA.shield = 0;
    bossA.hp = 50;
    bossA.phaseTransitionTicks = 0;
    statePending.ashers = [bossA, escortA];
    statePending.turret.fireCooldown = 0;

    for (let t = 0; t < 20 && statePending.ashers.some((a) => a.id === bossA.id); t += 1) {
      stepSim(statePending, { aimX: bossA.x, aimY: bossA.y, holdFire: true });
    }
    expect(statePending.ashers.some((a) => a.id === bossA.id)).toBe(false);
    expect(statePending.phase).toBe('combat');
    expect(statePending.tideState.pendingSpawns.length).toBe(1);
    expect(statePending.ashers.some((a) => a.id === escortA.id && a.hp > 0)).toBe(true);

    // Case B: Another living Boss on field -> first Ashencrown kill does NOT banish escorts; second (last) Ashencrown kill DOES banish
    const stateDual = createSimState(30603, {
      totalTides: 40,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret(),
      tideProvider: EMPTY_TIDE_PROVIDER,
    });
    stateDual.tide = 40;
    stateDual.tideState.tide = 40;
    stateDual.tideState.isBossTide = true;
    stateDual.tideState.totalToSpawn = 4;
    stateDual.tideState.spawnedCount = 3;
    stateDual.tideState.pendingSpawns = [
      { spawnAtTick: stateDual.tick + 300, spec: { ...DEFAULT_ASHER_SPEC }, laneX: ROAD_LEFT + 90 },
    ];
    const bossB1 = makeAshencrownBoss(9301, { x: TURRET_X - 90, y: 600 });
    const bossB2 = makeAshencrownBoss(9302, { x: TURRET_X + 90, y: 600 });
    const escortB = makeEscort(9303, { x: ROAD_LEFT + 40, y: 360 });
    stateDual.ashers = [bossB1, bossB2, escortB];
    stepSim(stateDual, { aimX: bossB1.x, aimY: bossB1.y, holdFire: false });
    for (const b of [bossB1, bossB2]) {
      b.formIndex = 3;
      b.shield = 0;
      b.hp = 50;
      b.phaseTransitionTicks = 0;
    }
    stateDual.ashers = [bossB1, bossB2, escortB];
    stateDual.turret.fireCooldown = 0;

    for (let t = 0; t < 20 && stateDual.ashers.some((a) => a.id === bossB1.id); t += 1) {
      stepSim(stateDual, { aimX: bossB1.x, aimY: bossB1.y, holdFire: true });
    }
    expect(stateDual.ashers.some((a) => a.id === bossB1.id)).toBe(false);
    expect(stateDual.phase).toBe('combat');
    expect(stateDual.tideState.pendingSpawns.length).toBe(1);
    expect(stateDual.ashers.some((a) => a.id === escortB.id && a.hp > 0)).toBe(true);

    // Now kill the final remaining Ashencrown (bossB2) -> clean climax banishment & victory!
    stateDual.turret.fireCooldown = 0;
    for (let t = 0; t < 20 && stateDual.phase === 'combat'; t += 1) {
      stepSim(stateDual, { aimX: bossB2.x, aimY: bossB2.y, holdFire: true });
    }
    expect(stateDual.phase).toBe('victory');
    expect(stateDual.tideState.pendingSpawns.length).toBe(0);
    expect(stateDual.ashers.length).toBe(0);
  });

  it('[P0-3] Campaign Tide 20 (tide === 20, totalTides === 20) solo Ashencrown preserves 100% bit-identical climax banishment', () => {
    const state = createSimState(30604, {
      totalTides: 20,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret(),
      tideProvider: () => ({ ...getDefaultTideConfig(20), tide: 20, intermissionTicks: 0 }),
    });
    state.tide = 20;
    state.tideState.tide = 20;
    state.tideState.isBossTide = true;
    state.tideState.pendingSpawns = [
      { spawnAtTick: state.tick + 120, spec: { ...DEFAULT_ASHER_SPEC }, laneX: ROAD_LEFT + 80 },
    ];
    const boss = makeAshencrownBoss(9401, { y: 600 });
    const escort = makeEscort(9402);
    state.ashers = [boss, escort];
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    boss.formIndex = 3;
    boss.shield = 0;
    boss.hp = 50;
    boss.phaseTransitionTicks = 0;
    state.ashers = [boss, escort];
    state.turret.fireCooldown = 0;

    for (let t = 0; t < 20 && state.phase === 'combat'; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
    }
    expect(state.phase).toBe('victory');
    expect(state.tideState.pendingSpawns.length).toBe(0);
    expect(state.ashers.length).toBe(0);
  });

  it('[R122-1 P1] #55 shoulder autocannon lead applies BOSS_SURGE_SNARE_FLOOR_MULT (0.90) on surging Boss while leaving non-surging Boss and non-Boss unfloored', () => {
    const measureShoulderLead = (targetOverrides: Partial<Asher>): { targetY: number; aimY: number } => {
      const state = createSimState(30605, {
        totalTides: 20,
        enableUpgrades: false,
        upgradeCards: ALL_UPGRADE_CARDS,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ damage: 1, fireRate: 0.1 }),
        tideProvider: EMPTY_TIDE_PROVIDER,
      });
      state.tideState.pendingSpawns = [];
      state.tideState.totalToSpawn = 999;
      expect(applyUpgradeCard(state, 'chassis-shoulder-autocannon')).toBe(true);
      // Place target well within #55 300px range from turret (270, 860) without tidebringerId so vy is preserved
      const target = makeAshencrownBoss(9501, {
        tidebringerId: undefined,
        x: TURRET_X + 90,
        y: 660,
        vx: 0,
        vy: 240,
        speed: 240,
        hp: 50_000,
        kbResist: 0.94,
        snareTicksLeft: 60,
        snareSpeedMult: 0.35,
        surgeTicksLeft: 40,
        ...targetOverrides,
      });
      state.ashers = [target];
      // Step once without main turret fire so only #55 shoulder deployables fire
      for (let t = 0; t < 60; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const depFire = evs.find((e) => e.type === 'deployable_fire');
        if (depFire && depFire.type === 'deployable_fire') {
          return { targetY: target.y, aimY: depFire.targetY };
        }
      }
      throw new Error('Expected #55 shoulder autocannon deployable_fire event');
    };

    // Surging Boss under heavy snare (0.35, kbResist 0.94 -> unfloored mult 0.6555, floored mult 0.90)
    const surging = measureShoulderLead({ isBoss: true, surgeTicksLeft: 40 });
    // Reference: exact same surging Boss with NO snare at 0.90x vy (should match 0.90 floored lead!)
    const surgingRef90 = measureShoulderLead({
      isBoss: true,
      surgeTicksLeft: 40,
      snareTicksLeft: 0,
      snareSpeedMult: 1,
      vy: 240 * BOSS_SURGE_SNARE_FLOOR_MULT,
      speed: 240 * BOSS_SURGE_SNARE_FLOOR_MULT,
    });
    // Non-surging Boss under identical snare -> stays unfloored (~0.6555)
    const nonSurging = measureShoulderLead({ isBoss: true, surgeTicksLeft: 0 });
    // Non-Boss with surgeTicksLeft > 0 -> fail-closed, stays identical to non-Boss with surgeTicksLeft = 0
    const nonBossSurging = measureShoulderLead({
      isBoss: false,
      tidebringerId: undefined,
      radius: 18,
      surgeTicksLeft: 40,
    });
    const nonBossIdle = measureShoulderLead({
      isBoss: false,
      tidebringerId: undefined,
      radius: 18,
      surgeTicksLeft: 0,
    });

    expect(surging.aimY).toBeCloseTo(surgingRef90.aimY, 1);
    expect(surging.aimY - nonSurging.aimY).toBeGreaterThan(8);
    expect(nonBossSurging.aimY).toBeCloseTo(nonBossIdle.aimY, 3);
  });
});
