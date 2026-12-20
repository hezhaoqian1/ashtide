import { describe, expect, it } from 'vitest';
import {
  BOSS_MIN_COLOSSAL_RADIUS,
  TURRET_X,
  createDefaultCardModifiers,
  createSimState,
  createStressSimState,
  hashSimState,
  stepSim,
  type Asher,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
} from '../src/sim/index.ts';

const EXPECTED_SEPARATION_RATIO = 0.98;
const CEASE_FIRE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 220,
  holdFire: false,
};

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice AN Boss Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createBossArenaState(seed: number): SimState {
  const state = createSimState(seed, {
    totalTides: 10,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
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
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectBoss(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 20_000;
  const speed = overrides.speed ?? 28;
  const radius = overrides.radius ?? BOSS_MIN_COLOSSAL_RADIUS;
  const boss: Asher = {
    id,
    kind: overrides.kind ?? 'warden',
    name: overrides.name ?? `Test Warden #${id}`,
    archetype: 'warden',
    x: overrides.x ?? (state.world.roadLeft + state.world.roadRight) * 0.5,
    y: overrides.y ?? state.world.defenseLineY - 120,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? speed,
    radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 50,
    isBoss: true,
    formIndex: overrides.formIndex ?? 1,
    hitFlashMs: 0,
    entranceComplete: overrides.entranceComplete ?? true,
    meleeAttackIntervalTicks: overrides.meleeAttackIntervalTicks ?? 120,
    meleeAttackCooldownTicks: overrides.meleeAttackCooldownTicks ?? 120,
    ...overrides,
  };
  state.ashers.push(boss);
  return boss;
}

interface BossSeparationStats {
  minRatio: number;
  minDist: number;
  worstTick: number;
  worstDetail: string;
  oobCount: number;
  nanCount: number;
  overlapBelow55Frames: number;
}

function createEmptyBossStats(): BossSeparationStats {
  return {
    minRatio: Number.POSITIVE_INFINITY,
    minDist: Number.POSITIVE_INFINITY,
    worstTick: -1,
    worstDetail: '',
    oobCount: 0,
    nanCount: 0,
    overlapBelow55Frames: 0,
  };
}

function sampleBossSeparation(state: SimState, stats: BossSeparationStats): void {
  const { roadLeft, roadRight, defenseLineY } = state.world;
  const bosses: Asher[] = [];
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp <= 0 || !a.isBoss) {
      continue;
    }
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      stats.nanCount += 1;
      continue;
    }
    if (
      a.x < roadLeft + a.radius - 1e-6 ||
      a.x > roadRight - a.radius + 1e-6 ||
      a.y > defenseLineY + 1e-6
    ) {
      stats.oobCount += 1;
    }
    bosses.push(a);
  }

  let frameBelow55 = false;
  for (let i = 0; i < bosses.length; i += 1) {
    const a = bosses[i]!;
    for (let j = i + 1; j < bosses.length; j += 1) {
      const b = bosses[j]!;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) {
        continue;
      }
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const ratio = dist / sumR;
      if (ratio < 0.55) {
        frameBelow55 = true;
      }
      if (ratio < stats.minRatio) {
        stats.minRatio = ratio;
        stats.minDist = dist;
        stats.worstTick = state.tick;
        stats.worstDetail =
          `tick=${state.tick} #${a.id}(${a.x.toFixed(2)},${a.y.toFixed(2)},vy=${a.vy.toFixed(1)}) ` +
          `vs #${b.id}(${b.x.toFixed(2)},${b.y.toFixed(2)},vy=${b.vy.toFixed(1)}) ` +
          `dist=${dist.toFixed(3)} sumR=${sumR.toFixed(1)} ratio=${ratio.toFixed(4)}`;
      }
    }
  }
  if (frameBelow55) {
    stats.overlapBelow55Frames += 1;
  }
}

describe('Core Slice AN (R155-1): Moving-Boss vs Stationary-Boss separation & traffic braking', () => {
  it('Case 1: prevents 2-Boss defense-line superposition and flanks cleanly in-bounds', () => {
    const state = createBossArenaState(15501);
    const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
    const defenseLineY = state.world.defenseLineY;

    const boss1 = injectBoss(state, {
      x: midX,
      y: defenseLineY,
      vy: 0,
      speed: 28,
    });
    const boss2 = injectBoss(state, {
      x: midX,
      y: defenseLineY - 110,
      vy: 28,
      speed: 28,
    });

    const stats = createEmptyBossStats();
    for (let t = 0; t < 260; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
    }

    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(
      stats.minRatio,
      `Defense-line 2-Boss overlap violated: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(EXPECTED_SEPARATION_RATIO * 0.9);
    // Boss #2 must actually flank laterally and arrive beside Boss #1 at the defense line
    expect(Math.abs(boss2.x - boss1.x)).toBeGreaterThanOrEqual(
      (boss1.radius + boss2.radius) * EXPECTED_SEPARATION_RATIO * 0.9,
    );
    expect(boss2.y).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
  });

  it('Case 1b: wall-adjacent stationary Boss forces approaching Boss to flank toward the open road side', () => {
    const state = createBossArenaState(15502);
    const defenseLineY = state.world.defenseLineY;
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const minRoadX = state.world.roadLeft + bossR;

    // Stationary Boss #1 leaves only 36px on the left (< 86.24px needed), plenty of room on the right
    const boss1 = injectBoss(state, {
      x: minRoadX + 36,
      y: defenseLineY,
      vy: 0,
      speed: 28,
      radius: bossR,
    });
    // Approaching Boss #2 starts slightly left of Boss #1's center
    const boss2 = injectBoss(state, {
      x: boss1.x - 6,
      y: defenseLineY - 130,
      vy: 28,
      speed: 28,
      radius: bossR,
    });

    const stats = createEmptyBossStats();
    for (let t = 0; t < 360; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
    }

    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(
      stats.minRatio,
      `Wall-adjacent 2-Boss overlap violated: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(0.75);
    // Boss #2 must cross to the open right flank and reach the defense line
    expect(boss2.x).toBeGreaterThan(boss1.x);
    expect(boss2.y).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
  });

  it('Case 1c: handles right-wall mirror, committed narrow-wall pass, 3-Boss convergence, 2-stationary pocket, and ranged stationary Boss', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 1. Right-wall mirror: stationary Boss near right rail, approaching Boss starts slightly right of center
    {
      const state = createBossArenaState(15511);
      const defenseLineY = state.world.defenseLineY;
      const maxRoadX = state.world.roadRight - bossR;
      const boss1 = injectBoss(state, {
        x: maxRoadX - 36,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      const boss2 = injectBoss(state, {
        x: boss1.x + 6,
        y: defenseLineY - 130,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const stats = createEmptyBossStats();
      for (let t = 0; t < 360; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `Right-wall mirror: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.75);
      expect(boss2.x).toBeLessThan(boss1.x);
      expect(boss2.y).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 2. Committed narrow-wall pass (leftGap = 76 >= 0.72 * sumR, Boss #2 starts already inside shoulder)
    {
      const state = createBossArenaState(15512);
      const defenseLineY = state.world.defenseLineY;
      const minRoadX = state.world.roadLeft + bossR;
      injectBoss(state, {
        x: minRoadX + 76,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      const boss2 = injectBoss(state, {
        x: minRoadX,
        y: defenseLineY - 50,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const stats = createEmptyBossStats();
      for (let t = 0; t < 160; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `Committed narrow-wall pass: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.72);
      expect(boss2.y).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 3. 3-Boss convergence (1 stationary + 2 moving approaching from behind)
    {
      const state = createBossArenaState(15513);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, {
        x: midX,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      injectBoss(state, {
        x: midX - 2,
        y: defenseLineY - 100,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      injectBoss(state, {
        x: midX + 2,
        y: defenseLineY - 195,
        vy: 34,
        speed: 34,
        radius: bossR,
      });
      const stats = createEmptyBossStats();
      for (let t = 0; t < 420; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `3-Boss convergence: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.70);
    }

    // 4. 2 stationary Bosses forming a V-pocket + 3rd approaching centered between them
    {
      const state = createBossArenaState(15514);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const defenseLineY = state.world.defenseLineY;
      const halfSpan = bossR * 1.1;
      injectBoss(state, {
        x: midX - halfSpan,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      injectBoss(state, {
        x: midX + halfSpan,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      injectBoss(state, {
        x: midX,
        y: defenseLineY - 120,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const stats = createEmptyBossStats();
      for (let t = 0; t < 300; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `2-stationary V-pocket: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.85);
    }

    // 5. Mid-road ranged stationary Boss (stopRange > 0) bypassed cleanly by approaching melee Boss
    {
      const state = createBossArenaState(15515);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const defenseLineY = state.world.defenseLineY;
      const stopRange = 220;
      injectBoss(state, {
        x: midX,
        y: defenseLineY - stopRange,
        vy: 0,
        speed: 28,
        stopRange,
        radius: bossR,
      });
      const meleeBoss = injectBoss(state, {
        x: midX,
        y: defenseLineY - stopRange - 105,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const stats = createEmptyBossStats();
      for (let t = 0; t < 760; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `Ranged stationary Boss bypass: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.85);
      expect(meleeBoss.y).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 2: approaching Boss flanks cleanly around a mid-road paused Boss (phaseTransitionTicks & stagger) and keeps advancing', () => {
    for (const pauseKind of ['phaseTransitionTicks', 'chargeInterruptStaggerTicks'] as const) {
      const state = createBossArenaState(pauseKind === 'phaseTransitionTicks' ? 15503 : 15504);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const startY1 = 400;

      const boss1 = injectBoss(state, {
        x: midX,
        y: startY1,
        vy: 0,
        speed: 28,
        [pauseKind]: 180,
      });
      const boss2 = injectBoss(state, {
        x: midX,
        y: startY1 - 90,
        vy: 28,
        speed: 28,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 240; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, pauseKind).toBe(0);
      expect(stats.oobCount, pauseKind).toBe(0);
      expect(
        stats.minRatio,
        `Mid-road ${pauseKind} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.70);
      // Boss #2 must have bypassed Boss #1 and advanced past Boss #1's starting line
      expect(boss2.y, `${pauseKind}: Boss #2 should advance past paused Boss #1`).toBeGreaterThan(
        startY1 + boss2.radius * 0.25,
      );
      // Boss #1 should also remain in-bounds
      expect(boss1.x).toBeGreaterThanOrEqual(state.world.roadLeft + boss1.radius - 1e-6);
      expect(boss1.x).toBeLessThanOrEqual(state.world.roadRight - boss1.radius + 1e-6);
    }
  });

  it('Case 3: real Stress-150 (seed 7 & seed 16807, holdFire=false, 1800 ticks) keeps all Boss-Boss pairs >= 0.55 ratio', () => {
    for (const seed of [7, 16807] as const) {
      const state = createStressSimState(seed, 150);
      const initialBosses = state.ashers.filter((a) => a.isBoss && a.hp > 0);
      expect(initialBosses.length, `seed=${seed} must start with >= 2 Wardens`).toBeGreaterThanOrEqual(2);

      const stats = createEmptyBossStats();
      let sawStationaryAndMovingBossTogether = false;
      for (let t = 0; t < 1800; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
        let movingBosses = 0;
        let stationaryBosses = 0;
        for (let i = 0; i < state.ashers.length; i += 1) {
          const a = state.ashers[i]!;
          if (a.hp > 0 && a.isBoss) {
            if (a.vy > 0) movingBosses += 1;
            else stationaryBosses += 1;
          }
        }
        if (movingBosses > 0 && stationaryBosses > 0) {
          sawStationaryAndMovingBossTogether = true;
        }
      }

      expect(
        sawStationaryAndMovingBossTogether,
        `seed=${seed} must exercise moving-Boss vs stationary-Boss coexistence`,
      ).toBe(true);
      expect(stats.nanCount, `seed=${seed}`).toBe(0);
      expect(stats.oobCount, `seed=${seed}`).toBe(0);
      expect(
        stats.overlapBelow55Frames,
        `seed=${seed} logged ${stats.overlapBelow55Frames} frames < 0.55 (${stats.worstDetail})`,
      ).toBe(0);
      expect(
        stats.minRatio,
        `seed=${seed} Boss-Boss superposition violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.55);
    }
  });

  it('Case 4: preserves 0-Boss / 1-Boss determinism, 98 CardModifiers contract, and multi-Boss twin-run & mid-battle JSON round-trip determinism', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // 4a. Twin-run + mid-battle JSON round-trip determinism on 2-Boss defense-line & pause scenarios
    const runTwoBossReplay = (roundTripAtTick: number | null): string[] => {
      let state = createBossArenaState(15599);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      injectBoss(state, {
        x: midX,
        y: state.world.defenseLineY,
        vy: 0,
        speed: 28,
      });
      injectBoss(state, {
        x: midX,
        y: state.world.defenseLineY - 110,
        vy: 28,
        speed: 28,
      });
      injectBoss(state, {
        x: midX - 24,
        y: 420,
        vy: 0,
        speed: 28,
        phaseTransitionTicks: 120,
      });
      injectBoss(state, {
        x: midX - 24,
        y: 330,
        vy: 28,
        speed: 28,
      });

      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 260; t += 1) {
        if (roundTripAtTick !== null && t === roundTripAtTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        stepSim(state, CEASE_FIRE_INPUT);
        hashes.push(hashSimState(state));
      }
      return hashes;
    };

    const twinA = runTwoBossReplay(null);
    const twinB = runTwoBossReplay(null);
    const roundTripped = runTwoBossReplay(95);
    expect(twinA).toEqual(twinB);
    expect(roundTripped).toEqual(twinA);

    // 4b. Multi-Boss Stress-150 twin-run + mid-battle JSON round-trip determinism
    const runStressReplay = (roundTripAtTick: number | null): string => {
      let state = createStressSimState(7, 150);
      for (let t = 0; t < 1200; t += 1) {
        if (roundTripAtTick !== null && t === roundTripAtTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        stepSim(state, CEASE_FIRE_INPUT);
      }
      return hashSimState(state);
    };

    const stressA = runStressReplay(null);
    const stressB = runStressReplay(null);
    const stressRT = runStressReplay(600);
    expect(stressA).toBe(stressB);
    expect(stressRT).toBe(stressA);

    // 4c. 1-Boss single-Warden arena twin-run & JSON round-trip determinism (gate stays inactive)
    const runSingleBossReplay = (roundTripAtTick: number | null): string => {
      let state = createBossArenaState(15577);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      injectBoss(state, {
        x: midX,
        y: state.world.defenseLineY - 90,
        vy: 28,
        speed: 28,
      });
      for (let t = 0; t < 240; t += 1) {
        if (roundTripAtTick !== null && t === roundTripAtTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        stepSim(state, CEASE_FIRE_INPUT);
      }
      return hashSimState(state);
    };

    const singleA = runSingleBossReplay(null);
    const singleB = runSingleBossReplay(null);
    const singleRT = runSingleBossReplay(120);
    expect(singleA).toBe(singleB);
    expect(singleRT).toBe(singleA);
  });
});
