import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  BOSS_CORRIDOR_HALF_WIDTH,
  DEFAULT_TURRET_SPEC,
  HIGHWAY_LANES,
  applyUpgradeCard,
  createSimState,
  makeDataAsherSpec,
  spawnAsherFromSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
} from '../src/sim/index.ts';

function makeTestAsher(overrides: Partial<Asher> & { id: number }): Asher {
  return {
    kind: 'ash-crawler',
    name: '灰行者',
    archetype: 'crawler',
    x: 270,
    y: 300,
    vx: 0,
    vy: 0,
    radius: 12,
    hp: 500,
    maxHp: 500,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 15,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('R22 Read-Only 5-Class Audit Fixes (RED -> GREEN)', () => {
  it('[R22-2.1] corridor_chokepoint_compression yields to active Boss corridor on explicit lanes and preserves full flank width for random spawns', () => {
    const state = createSimState(77, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      enableUpgrades: false,
    });
    expect(applyUpgradeCard(state, 'tide-narrow-choke', UPGRADE_CARDS)).toBe(true);
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;
    state.tideState.bossWarningTicksLeft = 120;
    state.tideState.bossWarningName = '铁脊';

    const centerX = (state.world.roadLeft + state.world.roadRight) * 0.5;
    const slag = makeDataAsherSpec('slag-carapace', 1);
    const minCorridorClearance = BOSS_CORRIDOR_HALF_WIDTH + slag.radius;

    // Explicit shifted outer lane (HIGHWAY_LANES[0] = 105, HIGHWAY_LANES[4] = 435) must NOT be compressed into Boss corridor
    const leftShifted = spawnAsherFromSpec(state, slag, HIGHWAY_LANES[0]!, []);
    const rightShifted = spawnAsherFromSpec(state, slag, HIGHWAY_LANES[4]!, []);
    expect(Math.abs(leftShifted.x - centerX)).toBeGreaterThanOrEqual(minCorridorClearance);
    expect(Math.abs(rightShifted.x - centerX)).toBeGreaterThanOrEqual(minCorridorClearance);

    // Random flank spawns during active Boss corridor must use full flank width (not 15px slivers)
    state.ashers.length = 0;
    const spawned: Asher[] = [];
    for (let i = 0; i < 6; i += 1) {
      spawned.push(spawnAsherFromSpec(state, slag, null, []));
    }
    let minPairRatio = Number.POSITIVE_INFINITY;
    for (let i = 0; i < spawned.length; i += 1) {
      expect(Math.abs(spawned[i]!.x - centerX)).toBeGreaterThanOrEqual(minCorridorClearance - 1e-6);
      for (let j = i + 1; j < spawned.length; j += 1) {
        const d = Math.hypot(spawned[i]!.x - spawned[j]!.x, spawned[i]!.y - spawned[j]!.y);
        const ratio = d / (spawned[i]!.radius + spawned[j]!.radius);
        if (ratio < minPairRatio) minPairRatio = ratio;
      }
    }
    // Previously collapsed to 0.100 inside 15px flank slivers; full flanks stay well separated (>= 0.45)
    expect(minPairRatio).toBeGreaterThanOrEqual(0.45);
  });

  it('[R22-2.2] long_range_acceleration delivers exact additive +14% far-range crit chance (reaching 100% crit at 0.86 baseCritChance)', () => {
    const state = createSimState(999, {
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        critChance: 0.86,
        critMultiplier: 2.0,
        damage: 10,
        spreadRad: 0,
        heatSpreadRad: 0,
        projectileSpeed: 2400,
        fireRate: 30,
        heatPerShot: 0,
        pierce: 0,
      },
    });
    expect(applyUpgradeCard(state, 'ballistics-sniper-horizon', UPGRADE_CARDS)).toBe(true);
    state.ashers.length = 0;
    state.tideState.pendingSpawns.length = 0;
    // Target at y = 200 -> dist = 660 world px = 880 road units (> 560 threshold)
    state.ashers.push(
      makeTestAsher({
        id: 1,
        x: 270,
        y: 200,
        hp: 100_000,
        maxHp: 100_000,
      }),
    );

    const hits: Array<{ isCrit: boolean }> = [];
    for (let t = 0; t < 160 && hits.length < 50; t += 1) {
      const evs = stepSim(state, { aimX: 270, aimY: 200, holdFire: true });
      for (const ev of evs) {
        if (ev.type === 'hit' && ev.targetId === 1) {
          hits.push({ isCrit: ev.isCrit });
        }
      }
    }
    expect(hits.length).toBeGreaterThanOrEqual(50);
    // 0.86 base + 0.14 far-range additive bonus = 1.00 (100% crits, NOT 87.96%!)
    expect(hits.every((h) => h.isCrit)).toBe(true);
  });

  it('[R22-5.1] separateMovingAshers prevents permanent arching deadlock behind halted ember-spitter gaps', () => {
    const state = createSimState(1, { enableUpgrades: false });
    state.tideState.pendingSpawns.length = 0;
    state.ashers = [
      makeTestAsher({
        id: 1,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 300.2,
        y: 325,
        vy: 0,
        speed: 49,
        stopRange: 495,
        radius: 14,
        rangedCooldownTicks: 99999,
      }),
      makeTestAsher({
        id: 2,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 330.5,
        y: 325,
        vy: 0,
        speed: 49,
        stopRange: 495,
        radius: 14,
        rangedCooldownTicks: 99999,
      }),
      makeTestAsher({
        id: 3,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 388.1,
        y: 325,
        vy: 0,
        speed: 49,
        stopRange: 495,
        radius: 14,
        rangedCooldownTicks: 99999,
      }),
      makeTestAsher({
        id: 4,
        kind: 'fissure-husk',
        archetype: 'splitter',
        x: 358.8,
        y: 296.0,
        vy: 35.2,
        speed: 35.2,
        radius: 15,
      }),
      makeTestAsher({
        id: 5,
        kind: 'fissure-husk',
        archetype: 'splitter',
        x: 371.0,
        y: 311.4,
        vy: 35.2,
        speed: 35.2,
        radius: 15,
      }),
      makeTestAsher({
        id: 6,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 339.5,
        y: 282.0,
        vy: 49.0,
        speed: 49.0,
        stopRange: 495,
        radius: 14,
        rangedCooldownTicks: 99999,
      }),
    ];

    for (let t = 0; t < 300; t += 1) {
      stepSim(state, { aimX: 270, aimY: 200, holdFire: false });
    }
    const leadMover = state.ashers.find((a) => a.id === 5);
    const trailMover = state.ashers.find((a) => a.id === 4);
    // Previously stayed permanently frozen at y = 311.400 and y = 296.000!
    expect(leadMover).toBeDefined();
    expect(trailMover).toBeDefined();
    expect(leadMover!.y).toBeGreaterThan(335);
    expect(trailMover!.y).toBeGreaterThan(325);
  });
});
