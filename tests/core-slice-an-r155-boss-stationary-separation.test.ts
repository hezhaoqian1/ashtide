import { describe, expect, it } from 'vitest';
import {
  BOSS_MIN_COLOSSAL_RADIUS,
  TOP_ENGAGE_Y,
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
      const approachingBoss = injectBoss(state, {
        x: midX,
        y: defenseLineY - 120,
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
      expect(stats.minRatio, `2-stationary V-pocket: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.85);
      expect(
        approachingBoss.y,
        `2-stationary V-pocket: approaching Boss deadlocked at (${approachingBoss.x.toFixed(2)}, ${approachingBoss.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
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

  it('Case 5 [AN-R1-1]: post-sepPass Call 2 does not freeze flanking Boss and moving-Boss Y-brake prevents superposition across all 5 multi-Boss corridor scenarios', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 5a. Right-wall 3-Boss convergence: S=(355,820), A=(370,720), B=(446,660)
    {
      const state = createBossArenaState(15521);
      const defenseLineY = state.world.defenseLineY;
      const maxRoadX = state.world.roadRight - bossR;
      injectBoss(state, { x: 355, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: 370,
        y: defenseLineY - 100,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const bossB = injectBoss(state, {
        x: maxRoadX,
        y: defenseLineY - 160,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 540; t += 1) {
        const prevAx = bossA.x;
        const prevBx = bossB.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(bossA.x - prevAx), Math.abs(bossB.x - prevBx));
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(maxTickDx).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(stats.minRatio, `Right-wall 3-Boss: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(bossA.y, 'Right-wall 3-Boss: A froze instead of reaching defenseLineY').toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
      expect(bossB.y, 'Right-wall 3-Boss: B failed to reach defenseLineY').toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
    }

    // 5b. Left-wall mirror 3-Boss convergence: S=(185,820), A=(170,720), B=(94,660)
    {
      const state = createBossArenaState(15522);
      const defenseLineY = state.world.defenseLineY;
      const minRoadX = state.world.roadLeft + bossR;
      injectBoss(state, { x: 185, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: 170,
        y: defenseLineY - 100,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const bossB = injectBoss(state, {
        x: minRoadX,
        y: defenseLineY - 160,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 540; t += 1) {
        const prevAx = bossA.x;
        const prevBx = bossB.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(bossA.x - prevAx), Math.abs(bossB.x - prevBx));
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(maxTickDx).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(stats.minRatio, `Left-wall 3-Boss: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(bossA.y, 'Left-wall 3-Boss: A froze instead of reaching defenseLineY').toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
      expect(bossB.y, 'Left-wall 3-Boss: B failed to reach defenseLineY').toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
    }

    // 5c. Equal-speed tighter stagger: S=(335/345/355,820), A=(sX+15,720), B=(446,680)
    for (const sX of [335, 345, 355] as const) {
      const state = createBossArenaState(15523 + sX);
      const defenseLineY = state.world.defenseLineY;
      const maxRoadX = state.world.roadRight - bossR;
      injectBoss(state, { x: sX, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: sX + 15,
        y: defenseLineY - 100,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const bossB = injectBoss(state, {
        x: maxRoadX,
        y: defenseLineY - 140,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 540; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount, `tighter stagger sX=${sX}`).toBe(0);
      expect(stats.oobCount, `tighter stagger sX=${sX}`).toBe(0);
      expect(
        stats.minRatio,
        `Equal-speed tighter stagger sX=${sX}: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(bossA.y, `tighter stagger sX=${sX}: A froze`).toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
      expect(bossB.y, `tighter stagger sX=${sX}: B stuck`).toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
    }

    // 5d. Snared overtake: S=(345,820), A=(432,780, snare 0.25x), B=(446,680)
    {
      const state = createBossArenaState(15527);
      const defenseLineY = state.world.defenseLineY;
      const maxRoadX = state.world.roadRight - bossR;
      injectBoss(state, { x: 345, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: 432,
        y: defenseLineY - 40,
        vy: 28,
        speed: 28,
        radius: bossR,
        snareTicksLeft: 600,
        snareSpeedMult: 0.25,
      });
      const bossB = injectBoss(state, {
        x: maxRoadX,
        y: defenseLineY - 140,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 660; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `Snared overtake: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(bossA.y, 'Snared overtake: A failed to reach defenseLineY').toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
      expect(bossB.y, 'Snared overtake: B failed to reach defenseLineY').toBeGreaterThanOrEqual(
        defenseLineY - 1e-6,
      );
    }

    // 5e. Mid-road 4-Boss convergence: S=(270,820), A=(285,720), B=(360,660), C=(446,660)
    {
      const state = createBossArenaState(15528);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const defenseLineY = state.world.defenseLineY;
      const maxRoadX = state.world.roadRight - bossR;
      injectBoss(state, { x: midX, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: midX + 15,
        y: defenseLineY - 100,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const bossB = injectBoss(state, {
        x: 360,
        y: defenseLineY - 160,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const bossC = injectBoss(state, {
        x: maxRoadX,
        y: defenseLineY - 160,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 660; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `Mid-road 4-Boss: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(bossA.y, 'Mid-road 4-Boss: A stuck').toBeGreaterThanOrEqual(defenseLineY - 1e-6);
      expect(bossB.y, 'Mid-road 4-Boss: B stuck').toBeGreaterThanOrEqual(defenseLineY - 1e-6);
      expect(bossC.y, 'Mid-road 4-Boss: C stuck').toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 6 [AN-R1-2]: engageFloorY guard never un-engages an engageable Boss back above TOP_ENGAGE_Y across all 3 braking paths', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const engageThresholdY = TOP_ENGAGE_Y - bossR;
    // Both sub-margin crossing (post-move y in (threshold, threshold+0.5)) and exact +0.5 boundary
    const startOffsets = [-0.2, 0.5 - 28 / 60] as const;

    for (const offset of startOffsets) {
      const startY = engageThresholdY + offset;

      // Path 1: 1 stationary Boss
      {
        const state = createBossArenaState(15531);
        const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
        injectBoss(state, {
          x: midX,
          y: engageThresholdY + 85,
          vy: 0,
          speed: 28,
          radius: bossR,
          phaseTransitionTicks: 60,
        });
        const bossA = injectBoss(state, {
          x: midX,
          y: startY,
          vy: 28,
          speed: 28,
          radius: bossR,
        });
        for (let t = 0; t < 10; t += 1) {
          stepSim(state, CEASE_FIRE_INPUT);
          expect(
            bossA.y + bossA.radius,
            `Path 1 (1 stat Boss, offset=${offset.toFixed(4)}) un-engaged at tick=${state.tick}`,
          ).toBeGreaterThan(TOP_ENGAGE_Y);
        }
      }

      // Path 2: 2 stationary Bosses (multi-Boss cluster + final verify brake)
      {
        const state = createBossArenaState(15532);
        const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
        injectBoss(state, {
          x: midX - 40,
          y: engageThresholdY + 75,
          vy: 0,
          speed: 28,
          radius: bossR,
          phaseTransitionTicks: 60,
        });
        injectBoss(state, {
          x: midX + 40,
          y: engageThresholdY + 75,
          vy: 0,
          speed: 28,
          radius: bossR,
          phaseTransitionTicks: 60,
        });
        const bossA = injectBoss(state, {
          x: midX,
          y: startY,
          vy: 28,
          speed: 28,
          radius: bossR,
        });
        for (let t = 0; t < 10; t += 1) {
          stepSim(state, CEASE_FIRE_INPUT);
          expect(
            bossA.y + bossA.radius,
            `Path 2 (2 stat Bosses, offset=${offset.toFixed(4)}) un-engaged at tick=${state.tick}`,
          ).toBeGreaterThan(TOP_ENGAGE_Y);
        }
      }

      // Path 3a: 2 moving Bosses + 1 stationary Boss (Call 2 stationary brake)
      {
        const state = createBossArenaState(15533);
        const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
        injectBoss(state, {
          x: midX,
          y: engageThresholdY + 85,
          vy: 0,
          speed: 28,
          radius: bossR,
          phaseTransitionTicks: 60,
        });
        const bossA = injectBoss(state, {
          x: midX,
          y: startY,
          vy: 28,
          speed: 28,
          radius: bossR,
        });
        injectBoss(state, {
          x: midX + 76,
          y: engageThresholdY + 5,
          vy: 28,
          speed: 28,
          radius: bossR,
        });
        for (let t = 0; t < 10; t += 1) {
          stepSim(state, CEASE_FIRE_INPUT);
          expect(
            bossA.y + bossA.radius,
            `Path 3a (Call 2 stat brake, offset=${offset.toFixed(4)}) un-engaged at tick=${state.tick}`,
          ).toBeGreaterThan(TOP_ENGAGE_Y);
        }
      }

      // Path 3b: 2 moving Bosses + 1 stationary Boss (moving-Boss vs moving-Boss Y-brake)
      {
        const state = createBossArenaState(15534);
        const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
        injectBoss(state, {
          x: midX,
          y: engageThresholdY + 165,
          vy: 0,
          speed: 28,
          radius: bossR,
          phaseTransitionTicks: 60,
        });
        injectBoss(state, {
          x: midX,
          y: engageThresholdY + 83,
          vy: 28,
          speed: 28,
          radius: bossR,
        });
        const bossB = injectBoss(state, {
          x: midX,
          y: startY,
          vy: 28,
          speed: 28,
          radius: bossR,
        });
        for (let t = 0; t < 10; t += 1) {
          stepSim(state, CEASE_FIRE_INPUT);
          expect(
            bossB.y + bossB.radius,
            `Path 3b (moving-vs-moving brake, offset=${offset.toFixed(4)}) un-engaged at tick=${state.tick}`,
          ).toBeGreaterThan(TOP_ENGAGE_Y);
        }
      }
    }
  });

  it('Case 7 [AN-R1-3]: approaching Boss bypasses connected 2-Boss V-pockets without deadlock across natural, left-wall, and ranged layouts', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 7a. Natural Case 1 end-state: S1=(270,820), S2=(356.24,820), A=(275..350, 680)
    for (const startX of [275, 313, 350] as const) {
      const state = createBossArenaState(15540 + startX);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const defenseLineY = state.world.defenseLineY;
      const minDist = bossR * 2 * EXPECTED_SEPARATION_RATIO;
      injectBoss(state, { x: midX, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, {
        x: midX + minDist,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      const bossA = injectBoss(state, {
        x: startX,
        y: defenseLineY - 140,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 460; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount, `Natural V-pocket startX=${startX}`).toBe(0);
      expect(stats.oobCount, `Natural V-pocket startX=${startX}`).toBe(0);
      expect(
        stats.minRatio,
        `Natural V-pocket startX=${startX}: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        bossA.y,
        `Natural V-pocket startX=${startX}: A deadlocked at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 7b. Asymmetric left-wall V-pocket: S1=(130,820), S2=(220,820), A=(130,680)
    {
      const state = createBossArenaState(15545);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: 130, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossS2 = injectBoss(state, {
        x: 220,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      const bossA = injectBoss(state, {
        x: 130,
        y: defenseLineY - 140,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 460; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `Left-wall V-pocket: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(bossA.x, 'Left-wall V-pocket: A must clear to open right flank').toBeGreaterThan(
        bossS2.x,
      );
      expect(
        bossA.y,
        `Left-wall V-pocket: A deadlocked at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 7c. Mid-road ranged V-pocket: S1=(221.6,600), S2=(318.4,600), A=(270,480)
    {
      const state = createBossArenaState(15546);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const defenseLineY = state.world.defenseLineY;
      const stopRange = 220;
      const rangedY = defenseLineY - stopRange;
      const halfSpan = bossR * 1.1;
      injectBoss(state, {
        x: midX - halfSpan,
        y: rangedY,
        vy: 0,
        speed: 28,
        stopRange,
        radius: bossR,
      });
      injectBoss(state, {
        x: midX + halfSpan,
        y: rangedY,
        vy: 0,
        speed: 28,
        stopRange,
        radius: bossR,
      });
      const bossA = injectBoss(state, {
        x: midX,
        y: rangedY - 120,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 820; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(
        stats.minRatio,
        `Mid-road ranged V-pocket: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        bossA.y,
        `Mid-road ranged V-pocket: A deadlocked at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 8 [AN-R2-1]: priority-aware direct-overlap clamp & equal-Y moving brake prevent crushes in head-on corridors, equal-Y flanks, and narrow #18 road', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 8a. Normal 440px head-on corridors: S1/S2 force equal-Y A & C inward toward center gap
    for (const [s1x, s2x] of [
      [180, 360],
      [175, 365],
      [170, 370],
    ] as const) {
      const state = createBossArenaState(15550 + s1x);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: s1x, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, { x: s2x, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, { x: s1x, y: 650, vy: 28, speed: 28, radius: bossR });
      const bossC = injectBoss(state, { x: s2x, y: 650, vy: 28, speed: 28, radius: bossR });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 540; t += 1) {
        const prevAx = bossA.x;
        const prevCx = bossC.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(bossA.x - prevAx), Math.abs(bossC.x - prevCx));
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount, `head-on (${s1x},${s2x})`).toBe(0);
      expect(stats.oobCount, `head-on (${s1x},${s2x})`).toBe(0);
      expect(maxTickDx, `head-on (${s1x},${s2x}) maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `head-on (${s1x},${s2x}) overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        Math.max(bossA.y, bossC.y),
        `head-on (${s1x},${s2x}): at least one boss must clear center corridor to defenseLineY`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 8b. Normal 440px Case 5c equal-Y: S=(345,820), A=(355,660), B=(446,660) & S=(335,820), A=(350,660), B=(446,660)
    for (const [sX, aX] of [
      [345, 355],
      [335, 350],
    ] as const) {
      const state = createBossArenaState(15560 + sX);
      const defenseLineY = state.world.defenseLineY;
      const maxRoadX = state.world.roadRight - bossR;
      injectBoss(state, { x: sX, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, { x: aX, y: 660, vy: 28, speed: 28, radius: bossR });
      const bossB = injectBoss(state, { x: maxRoadX, y: 660, vy: 28, speed: 28, radius: bossR });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 540; t += 1) {
        const prevAx = bossA.x;
        const prevBx = bossB.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(bossA.x - prevAx), Math.abs(bossB.x - prevBx));
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount, `equal-Y sX=${sX}`).toBe(0);
      expect(stats.oobCount, `equal-Y sX=${sX}`).toBe(0);
      expect(maxTickDx, `equal-Y sX=${sX} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `equal-Y sX=${sX} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(bossA.y, `equal-Y sX=${sX}: A stuck`).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
      expect(bossB.y, `equal-Y sX=${sX}: B stuck`).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 8c. Narrow #18 road (0.56x = 246.4px, roadLeft=146.8, roadRight=393.2): S=(240,820), A=(205,660), B=(335,660)
    {
      const state = createBossArenaState(15568);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const narrowHalfWidth = (state.world.roadRight - state.world.roadLeft) * 0.56 * 0.5;
      state.world = {
        ...state.world,
        roadLeft: midX - narrowHalfWidth,
        roadRight: midX + narrowHalfWidth,
      };
      const defenseLineY = state.world.defenseLineY;

      injectBoss(state, { x: 240, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, { x: 205, y: 660, vy: 28, speed: 28, radius: bossR });
      const bossB = injectBoss(state, { x: 335, y: 660, vy: 28, speed: 28, radius: bossR });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 540; t += 1) {
        const prevAx = bossA.x;
        const prevBx = bossB.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(bossA.x - prevAx), Math.abs(bossB.x - prevBx));
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount, 'narrow #18').toBe(0);
      expect(stats.oobCount, 'narrow #18').toBe(0);
      expect(maxTickDx, 'narrow #18 maxTickDx').toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `narrow #18 overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        Math.max(bossA.y, bossB.y),
        'narrow #18: front flanking boss must reach defenseLineY',
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 9 [AN-R2-2]: lateral clamping against stationary Bosses with ay >= sy prevents walking through staggered clusters & single stationary Boss', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 9a. S1=(130,820,vy=0), S2=(220,650,vy=28,stopRange=100), A=(130,660,vy=28)
    {
      const state = createBossArenaState(15571);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: 130, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, { x: 220, y: 650, vy: 28, speed: 28, stopRange: 100, radius: bossR });
      injectBoss(state, { x: 130, y: 660, vy: 28, speed: 28, radius: bossR });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 420; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(
        stats.minRatio,
        `Case 9a staggered moving->stop cluster: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.90);
    }

    // 9b. S1=(130,820,vy=0), S2=(220,730,vy=0,stopRange=90), A=(130,730,vy=28) + right-wall mirror
    for (const mirrored of [false, true] as const) {
      const state = createBossArenaState(mirrored ? 15573 : 15572);
      const defenseLineY = state.world.defenseLineY;
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const mapX = (x: number): number => (mirrored ? 2 * midX - x : x);
      injectBoss(state, { x: mapX(130), y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, { x: mapX(220), y: 730, vy: 0, speed: 28, stopRange: 90, radius: bossR });
      injectBoss(state, { x: mapX(130), y: 730, vy: 28, speed: 28, radius: bossR });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 420; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      const label = mirrored ? 'Case 9b right-wall mirror' : 'Case 9b left-wall staggered';
      expect(stats.nanCount, label).toBe(0);
      expect(stats.oobCount, label).toBe(0);
      expect(stats.minRatio, `${label}: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.90);
    }

    // 9c. Mixed-radii S1=(314,675,r=51,stopRange=145), S2=(213,820,r=46), S3=(410,820,r=44), M=(434,691,r=51,vy=28)
    {
      const state = createBossArenaState(15574);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: 314, y: 675, vy: 0, speed: 28, stopRange: 145, radius: bossR + 7 });
      injectBoss(state, { x: 213, y: defenseLineY, vy: 0, speed: 28, radius: bossR + 2 });
      injectBoss(state, { x: 410, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, { x: 434, y: 691, vy: 28, speed: 28, radius: bossR + 7 });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 420; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(
        stats.minRatio,
        `Case 9c mixed-radii staggered cluster: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.90);
    }

    // 9d. Single stationary S1=(130,700,vy=0,phaseTransitionTicks=200), A=(94,740,vy=28): never worsen initial ratio
    {
      const state = createBossArenaState(15575);
      const minRoadX = state.world.roadLeft + bossR;
      const bossS1 = injectBoss(state, {
        x: 130,
        y: 700,
        vy: 0,
        speed: 28,
        radius: bossR,
        phaseTransitionTicks: 200,
      });
      const bossA = injectBoss(state, {
        x: minRoadX,
        y: 740,
        vy: 28,
        speed: 28,
        radius: bossR,
      });
      const initialRatio =
        Math.hypot(bossA.x - bossS1.x, bossA.y - bossS1.y) / (bossA.radius + bossS1.radius);

      const stats = createEmptyBossStats();
      for (let t = 0; t < 260; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(
        stats.minRatio,
        `Case 9d single stationary ay>=sy worsened initial ratio ${initialRatio.toFixed(4)}: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(initialRatio - 1e-6);
      expect(bossA.y, 'Case 9d: A should continue past S1 to defenseLineY').toBeGreaterThanOrEqual(
        state.world.defenseLineY - 1e-6,
      );
    }
  });

  it('Case 10 [AN-R2-3]: outer-flank circular arc targeting eliminates sawtooth X-jitter oscillation in 6-Boss mixed-radii cluster layout', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const state = createBossArenaState(15580);
    const defenseLineY = state.world.defenseLineY;

    injectBoss(state, { x: 183.8, y: defenseLineY, vy: 0, speed: 28, radius: bossR + 5 });
    injectBoss(state, { x: 303.1, y: defenseLineY, vy: 0, speed: 28, radius: bossR + 2 });
    injectBoss(state, { x: 233.7, y: 553.3, vy: 0, speed: 28, stopRange: 267, radius: bossR });
    const movers = [
      injectBoss(state, { x: 426.6, y: 538.6, vy: 28, speed: 28, radius: bossR + 5 }),
      injectBoss(state, { x: 136.0, y: 695.8, vy: 28, speed: 28, radius: bossR + 2 }),
      injectBoss(state, { x: 293.9, y: 681.5, vy: 28, speed: 28, radius: bossR }),
    ];

    const stats = createEmptyBossStats();
    const prevX = movers.map((m) => m.x);
    const prevDir = movers.map(() => 0);
    const flips = movers.map(() => 0);
    let maxTickDx = 0;

    for (let t = 0; t < 400; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
      sampleBossSeparation(state, stats);
      for (let k = 0; k < movers.length; k += 1) {
        const m = movers[k]!;
        const dx = m.x - prevX[k]!;
        prevX[k] = m.x;
        const absDx = Math.abs(dx);
        if (absDx > maxTickDx) {
          maxTickDx = absDx;
        }
        if (absDx > 1e-4) {
          const dir = dx > 0 ? 1 : -1;
          if (prevDir[k]! !== 0 && prevDir[k]! !== dir) {
            flips[k] = flips[k]! + 1;
          }
          prevDir[k] = dir;
        }
      }
    }

    const maxFlips = Math.max(...flips);
    expect(stats.nanCount).toBe(0);
    expect(stats.oobCount).toBe(0);
    expect(maxTickDx).toBeLessThanOrEqual(4.0 + 1e-6);
    expect(
      stats.minRatio,
      `6-Boss sawtooth cluster overlap violated: ${stats.worstDetail}`,
    ).toBeGreaterThanOrEqual(0.85);
    expect(
      maxFlips,
      `6-Boss sawtooth X-jitter flips=${JSON.stringify(flips)} exceeded <= 6`,
    ).toBeLessThanOrEqual(6);
  });

  it('Case 11 [AN-R3-1]: transitive lateral chain-pin check prevents multi-Boss deadlocks against wall-backed Boss chains and ranged stationary Bosses', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 11a. Repro 1: 3 moving Bosses A, B, C backed by road wall + variants (S1=245..265, C.x=410..446)
    const wallChainCases: ReadonlyArray<{
      label: string;
      seed: number;
      s1x: number;
      ax: number;
      bx: number;
      cx: number;
    }> = [
      { label: 'exact R3 repro 1', seed: 15590, s1x: 265, ax: 270, bx: 358, cx: 446 },
      { label: 'S1=245 C=446', seed: 15591, s1x: 245, ax: 270, bx: 358, cx: 446 },
      { label: 'S1=255 C=430', seed: 15592, s1x: 255, ax: 260, bx: 344, cx: 430 },
      { label: 'S1=265 C=410 spaced', seed: 15593, s1x: 265, ax: 234, bx: 322, cx: 410 },
      { label: 'S1=265 C=410 tight', seed: 15594, s1x: 265, ax: 270, bx: 358, cx: 410 },
      { label: 'left-wall mirror', seed: 15595, s1x: 275, ax: 270, bx: 182, cx: 94 },
    ];

    for (const tc of wallChainCases) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: tc.s1x, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, { x: tc.ax, y: 600, vy: 28, speed: 28, radius: bossR });
      const bossB = injectBoss(state, { x: tc.bx, y: 595, vy: 28, speed: 28, radius: bossR });
      const bossC = injectBoss(state, { x: tc.cx, y: 590, vy: 28, speed: 28, radius: bossR });

      const initStats = createEmptyBossStats();
      sampleBossSeparation(state, initStats);
      const expectedMinRatio = initStats.minRatio >= 0.70 ? 0.70 : initStats.minRatio - 1e-6;

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 900; t += 1) {
        const prevAx = bossA.x;
        const prevBx = bossB.x;
        const prevCx = bossC.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(
          maxTickDx,
          Math.abs(bossA.x - prevAx),
          Math.abs(bossB.x - prevBx),
          Math.abs(bossC.x - prevCx),
        );
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(expectedMinRatio);
      expect(
        bossA.y,
        `${tc.label}: A deadlocked at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
      expect(
        bossB.y,
        `${tc.label}: B deadlocked at (${bossB.x.toFixed(2)}, ${bossB.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
      expect(
        bossC.y,
        `${tc.label}: C deadlocked at (${bossC.x.toFixed(2)}, ${bossC.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 11b. Repro 2: B backed by a ranged stationary Boss S2 on the road rail
    const rangedBackCases: ReadonlyArray<{
      label: string;
      seed: number;
      s1x: number;
      s2x: number;
      s2y: number;
      s2StopRange: number;
      ax: number;
      bx: number;
      by: number;
    }> = [
      {
        label: 'exact R3 repro 2 (S2 y=750)',
        seed: 15596,
        s1x: 250,
        s2x: 446,
        s2y: 750,
        s2StopRange: 70,
        ax: 260,
        bx: 350,
        by: 600,
      },
      {
        label: 'ranged-backed variant (S2 y=760)',
        seed: 15597,
        s1x: 260,
        s2x: 446,
        s2y: 760,
        s2StopRange: 60,
        ax: 270,
        bx: 360,
        by: 595,
      },
      {
        label: 'ranged-backed left-wall mirror',
        seed: 15598,
        s1x: 290,
        s2x: 94,
        s2y: 750,
        s2StopRange: 70,
        ax: 280,
        bx: 190,
        by: 600,
      },
    ];

    for (const tc of rangedBackCases) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: tc.s1x, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, {
        x: tc.s2x,
        y: tc.s2y,
        vy: 0,
        speed: 28,
        stopRange: tc.s2StopRange,
        radius: bossR,
      });
      const bossA = injectBoss(state, { x: tc.ax, y: 600, vy: 28, speed: 28, radius: bossR });
      const bossB = injectBoss(state, { x: tc.bx, y: tc.by, vy: 28, speed: 28, radius: bossR });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 900; t += 1) {
        const prevAx = bossA.x;
        const prevBx = bossB.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(bossA.x - prevAx), Math.abs(bossB.x - prevBx));
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.70);
      expect(
        bossA.y,
        `${tc.label}: A deadlocked at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
      expect(
        bossB.y,
        `${tc.label}: B deadlocked at (${bossB.x.toFixed(2)}, ${bossB.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 12 [AN-R3-2]: single stationary Boss narrow-band dead zone never freezes wall-trapped or dead-center approaching Bosses', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;

    // 12a. Repro 1: Wall-trapped approaching Boss in narrow-band upper-Y window + right-wall mirror
    // Note: starting at y=750 above S=(157.3,820) has a geometric non-retreating ceiling of 70/88 = 0.7955;
    // early lookahead achieves ~0.7750 (and >= 0.85 from above sy - minDist).
    for (const tc of [
      { label: 'left-wall narrow band', seed: 15601, sx: 157.3, ax: 94, ay: 750, speed: 36, minFloor: 0.75 },
      { label: 'right-wall mirror', seed: 15602, sx: 382.7, ax: 446, ay: 750, speed: 36, minFloor: 0.75 },
      { label: 'upper approach left-wall', seed: 15603, sx: 157.3, ax: 94, ay: 710, speed: 36, minFloor: 0.85 },
    ] as const) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: tc.sx, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: tc.ax,
        y: tc.ay,
        vy: tc.speed,
        speed: tc.speed,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      for (let t = 0; t < 480; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(tc.minFloor);
      expect(
        bossA.y,
        `${tc.label}: A froze at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // 12b. Repro 2: Dead-center / near-center above a stationary Boss in the -0.66*sSumR band
    // Note: y=767.2 starts already overlapped at initR = 52.8/88 = 0.6000; must never worsen initR and must flank to 820.
    for (const tc of [
      { label: 'dead-center mid-road', seed: 15604, sx: 270, ax: 269.9995, ay: 767.2, speed: 28 },
      { label: 'near-center left-wall', seed: 15605, sx: 120, ax: 119, ay: 767.2, speed: 28 },
      { label: 'dead-center upper approach', seed: 15606, sx: 270, ax: 269.9995, ay: 720, speed: 28 },
    ] as const) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      const bossS = injectBoss(state, { x: tc.sx, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const bossA = injectBoss(state, {
        x: tc.ax,
        y: tc.ay,
        vy: tc.speed,
        speed: tc.speed,
        radius: bossR,
      });
      const initialRatio =
        Math.hypot(bossA.x - bossS.x, bossA.y - bossS.y) / (bossA.radius + bossS.radius);
      const expectedFloor = initialRatio >= 0.85 ? 0.85 : initialRatio - 1e-6;

      const stats = createEmptyBossStats();
      for (let t = 0; t < 480; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(expectedFloor);
      expect(
        bossA.y,
        `${tc.label}: A froze at (${bossA.x.toFixed(2)}, ${bossA.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 13 [AN-R4-1]: full-lane clearance for chain-pinned & lookahead trailing moving Bosses closes mixed-speed tangent-lock deadlocks', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const mixedSpeedCases: ReadonlyArray<{
      label: string;
      seed: number;
      stationary: ReadonlyArray<{ x: number; y?: number; stopRange?: number }>;
      moving: ReadonlyArray<{ name: string; x: number; y: number; speed: number }>;
      ticks?: number;
      minReachedCount?: number;
    }> = [
      {
        label: 'minimal 1-stat (28 vs 22)',
        seed: 15611,
        stationary: [{ x: 335 }],
        moving: [
          { name: 'A', x: 340, y: 600, speed: 28 },
          { name: 'B', x: 446, y: 595, speed: 22 },
        ],
      },
      {
        label: 'minimal 1-stat (32 vs 26)',
        seed: 15612,
        stationary: [{ x: 335.2 }],
        moving: [
          { name: 'A', x: 340, y: 565, speed: 32 },
          { name: 'B', x: 428, y: 570, speed: 26 },
        ],
      },
      {
        label: 'exact R3 Repro 2 mixed-speed (32 vs 26)',
        seed: 15613,
        stationary: [{ x: 250 }, { x: 446, y: 750, stopRange: 70 }],
        moving: [
          { name: 'A', x: 260, y: 600, speed: 32 },
          { name: 'B', x: 350, y: 600, speed: 26 },
        ],
      },
      {
        label: 'exact R3 Repro 2 mixed-speed left mirror (32 vs 26)',
        seed: 15614,
        stationary: [{ x: 290 }, { x: 94, y: 750, stopRange: 70 }],
        moving: [
          { name: 'A', x: 280, y: 600, speed: 32 },
          { name: 'B', x: 190, y: 600, speed: 26 },
        ],
      },
      {
        label: 'Fuzz Trial 4 (32 vs 26)',
        seed: 15615,
        stationary: [{ x: 335.2 }, { x: 194.9 }],
        moving: [
          { name: 'A', x: 278.3, y: 564.9, speed: 32 },
          { name: 'B', x: 428, y: 570, speed: 26 },
        ],
      },
      {
        label: 'Fuzz Trial 13 (27/38/32)',
        seed: 15616,
        stationary: [{ x: 133.1 }, { x: 229.9 }],
        moving: [
          { name: 'm0', x: 219.2, y: 588.7, speed: 27 },
          { name: 'm1', x: 112.3, y: 546.4, speed: 38 },
          { name: 'm2', x: 307, y: 602.2, speed: 32 },
        ],
        minReachedCount: 2,
      },
      {
        label: 'Fuzz Trial 24 (32/35/38)',
        seed: 15617,
        stationary: [{ x: 132.8 }, { x: 282.2 }],
        moving: [
          { name: 'A', x: 242.2, y: 577.4, speed: 32 },
          { name: 'B', x: 387.4, y: 563.9, speed: 35 },
          { name: 'C', x: 130.7, y: 573.8, speed: 38 },
        ],
        minReachedCount: 1,
      },
      {
        label: 'Fuzz Trial 71 doorway arch-stone (32/23/33)',
        seed: 15618,
        stationary: [{ x: 357.6 }, { x: 127.1 }],
        moving: [
          { name: 'm0', x: 260.5, y: 632.8, speed: 32 },
          { name: 'm1', x: 404.7, y: 521.0, speed: 23 },
          { name: 'm2', x: 141.3, y: 635.0, speed: 33 },
        ],
        minReachedCount: 2,
      },
      {
        label: 'Fuzz Trial 229 tight 2-Boss gap (32/23/30)',
        seed: 15619,
        stationary: [{ x: 373.3 }],
        moving: [
          { name: 'm0', x: 117.44, y: 610.04, speed: 32 },
          { name: 'm1', x: 200.9, y: 577.3, speed: 23 },
          { name: 'm2', x: 444.36, y: 540.04, speed: 30 },
        ],
        minReachedCount: 2,
      },
    ];

    const minDist = bossR * 2 * EXPECTED_SEPARATION_RATIO;
    for (const tc of mixedSpeedCases) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      const minRoadX = state.world.roadLeft + bossR;
      const maxRoadX = state.world.roadRight - bossR;
      for (const s of tc.stationary) {
        injectBoss(state, {
          x: s.x,
          y: s.y ?? defenseLineY,
          vy: 0,
          speed: 28,
          stopRange: s.stopRange,
          radius: bossR,
        });
      }
      const movers = tc.moving.map((m) => ({
        name: m.name,
        boss: injectBoss(state, {
          x: m.x,
          y: m.y,
          vy: m.speed,
          speed: m.speed,
          radius: bossR,
        }),
      }));

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      const ticks = tc.ticks ?? 1500;
      for (let t = 0; t < ticks; t += 1) {
        const prevXs = movers.map((m) => m.boss.x);
        stepSim(state, CEASE_FIRE_INPUT);
        for (let k = 0; k < movers.length; k += 1) {
          const dx = Math.abs(movers[k]!.boss.x - prevXs[k]!);
          if (dx > maxTickDx) {
            maxTickDx = dx;
          }
        }
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);

      if (tc.minReachedCount === undefined) {
        for (const m of movers) {
          expect(
            m.boss.y,
            `${tc.label}: ${m.name} deadlocked at (${m.boss.x.toFixed(2)}, ${m.boss.y.toFixed(2)})`,
          ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
        }
      } else {
        const reached = movers.filter((m) => m.boss.y >= defenseLineY - 1e-6);
        expect(
          reached.length,
          `${tc.label}: expected >= ${tc.minReachedCount} movers at defenseLineY, got ${reached.length} (${movers.map((m) => `${m.name}=(${m.boss.x.toFixed(1)},${m.boss.y.toFixed(1)})`).join(', ')})`,
        ).toBeGreaterThanOrEqual(tc.minReachedCount);

        const atLine = state.ashers
          .filter((a) => a.hp > 0 && a.isBoss && a.y >= defenseLineY - 1e-6)
          .map((a) => a.x)
          .sort((a, b) => a - b);
        expect(atLine[0]! - minRoadX, `${tc.label}: left open lane left unused`).toBeLessThan(
          minDist - 1e-3,
        );
        expect(
          maxRoadX - atLine[atLine.length - 1]!,
          `${tc.label}: right open lane left unused`,
        ).toBeLessThan(minDist - 1e-3);
        for (let k = 0; k + 1 < atLine.length; k += 1) {
          expect(
            atLine[k + 1]! - atLine[k]!,
            `${tc.label}: middle open lane between ${atLine[k]!.toFixed(1)} and ${atLine[k + 1]!.toFixed(1)} left unused`,
          ).toBeLessThan(2 * minDist - 1e-3);
        }
      }
    }
  });

  it('Case 14 [AN-R5-1/2/3] — [AN-R5-1]: chain-pinned moving Bosses retain circular clamp when dy >= 0.45 * oMinDist (no <0.65 crush or open-lane deadlock)', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const minDist = bossR * 2 * EXPECTED_SEPARATION_RATIO;

    const r51Cases: ReadonlyArray<{
      label: string;
      seed: number;
      stationaryX: ReadonlyArray<number>;
      moving: ReadonlyArray<{ name: string; x: number; y: number; speed: number }>;
      requireOpenLaneFilled: boolean;
      ticks: number;
    }> = [
      {
        label: 'Repro A (crush 0.5947)',
        seed: 100001,
        stationaryX: [182, 320, 446],
        moving: [
          { name: '#4', x: 255, y: 730, speed: 40 },
          { name: '#5', x: 170, y: 690, speed: 24 },
          { name: '#6', x: 94, y: 640, speed: 20 },
        ],
        requireOpenLaneFilled: true,
        ticks: 1500,
      },
      {
        label: 'Repro B (right open-lane deadlock, seed 100026)',
        seed: 100026,
        stationaryX: [357.66, 131.37, 255.82],
        moving: [
          { name: '#4', x: 180.67, y: 651.18, speed: 53.2 },
          { name: '#5', x: 351.03, y: 628.58, speed: 39.7 },
          { name: '#6', x: 441.5, y: 617.8, speed: 20.6 },
          { name: '#7', x: 270.45, y: 669.57, speed: 32.2 },
        ],
        requireOpenLaneFilled: true,
        ticks: 1800,
      },
      {
        label: 'Repro C (left mirror deadlock, seed 100104)',
        seed: 100104,
        stationaryX: [182.64, 388.1, 282.35],
        moving: [
          { name: '#4', x: 134.44, y: 606.49, speed: 24.2 },
          { name: '#5', x: 245.54, y: 649.02, speed: 33.4 },
          { name: '#6', x: 383.54, y: 703.07, speed: 24.2 },
          { name: '#7', x: 327.81, y: 602.78, speed: 22.2 },
        ],
        requireOpenLaneFilled: true,
        ticks: 1800,
      },
    ];

    for (const tc of r51Cases) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      const minRoadX = state.world.roadLeft + bossR;
      const maxRoadX = state.world.roadRight - bossR;

      for (const sx of tc.stationaryX) {
        injectBoss(state, {
          x: sx,
          y: defenseLineY,
          vy: 0,
          speed: 28,
          radius: bossR,
        });
      }
      const movers = tc.moving.map((m) => ({
        name: m.name,
        boss: injectBoss(state, {
          x: m.x,
          y: m.y,
          vy: m.speed,
          speed: m.speed,
          radius: bossR,
        }),
      }));

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < tc.ticks; t += 1) {
        const prevXs = movers.map((m) => m.boss.x);
        stepSim(state, CEASE_FIRE_INPUT);
        for (let k = 0; k < movers.length; k += 1) {
          const dx = Math.abs(movers[k]!.boss.x - prevXs[k]!);
          if (dx > maxTickDx) {
            maxTickDx = dx;
          }
        }
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);

      if (tc.requireOpenLaneFilled) {
        const atLine = state.ashers
          .filter((a) => a.hp > 0 && a.isBoss && a.y >= defenseLineY - 1e-6)
          .map((a) => a.x)
          .sort((a, b) => a - b);
        expect(
          atLine[0]! - minRoadX,
          `${tc.label}: left open lane left unused (atLine=${atLine.map((x) => x.toFixed(1)).join(',')}, movers=${movers.map((m) => `${m.name}=(${m.boss.x.toFixed(1)},${m.boss.y.toFixed(1)})`).join(', ')})`,
        ).toBeLessThan(minDist - 1e-3);
        expect(
          maxRoadX - atLine[atLine.length - 1]!,
          `${tc.label}: right open lane left unused (atLine=${atLine.map((x) => x.toFixed(1)).join(',')}, movers=${movers.map((m) => `${m.name}=(${m.boss.x.toFixed(1)},${m.boss.y.toFixed(1)})`).join(', ')})`,
        ).toBeLessThan(minDist - 1e-3);
        for (let k = 0; k + 1 < atLine.length; k += 1) {
          expect(
            atLine[k + 1]! - atLine[k]!,
            `${tc.label}: middle open lane between ${atLine[k]!.toFixed(1)} and ${atLine[k + 1]!.toFixed(1)} left unused`,
          ).toBeLessThan(2 * minDist - 1e-3);
        }
      }
    }
  });

  it('Case 14 [AN-R5-1/2/3] — [AN-R5-2]: already-passed non-overlapping ranged stationary Boss behind a moving melee Boss is excluded from cluster BFS', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const cases: ReadonlyArray<{
      label: string;
      seed: number;
      s1x: number;
      m1x: number;
      m2x: number;
    }> = [
      { label: 'right lane ranged halt behind melee', seed: 15621, s1x: 310, m1x: 444, m2x: 395 },
      { label: 'left mirror ranged halt behind melee', seed: 15622, s1x: 230, m1x: 96, m2x: 145 },
    ];

    for (const tc of cases) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: tc.s1x, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      const m1 = injectBoss(state, { x: tc.m1x, y: 660, vy: 28, speed: 28, radius: bossR });
      const m2 = injectBoss(state, {
        x: tc.m2x,
        y: 580,
        vy: 28,
        speed: 28,
        stopRange: 110,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 1200; t += 1) {
        const prev1 = m1.x;
        const prev2 = m2.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(m1.x - prev1), Math.abs(m2.x - prev2));
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        m2.y,
        `${tc.label}: M2 should halt at ranged stop line 710`,
      ).toBeCloseTo(defenseLineY - 110, 4);
      expect(
        m1.y,
        `${tc.label}: M1 froze at (${m1.x.toFixed(2)}, ${m1.y.toFixed(2)}) instead of reaching defenseLineY`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  it('Case 14 [AN-R5-1/2/3] — [AN-R5-3]: staggered multi-Boss cluster lookahead requires a genuine ahead member and yields to active overlap resolution', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const cases: ReadonlyArray<{
      label: string;
      seed: number;
      s1x: number;
      s2x: number;
      s3x: number;
      mx: number;
    }> = [
      {
        label: 'staggered cluster ping-pong repro',
        seed: 15631,
        s1x: 300,
        s2x: 170,
        s3x: 100,
        mx: 252,
      },
      {
        label: 'staggered cluster ping-pong right mirror',
        seed: 15632,
        s1x: 240,
        s2x: 370,
        s3x: 440,
        mx: 288,
      },
    ];

    for (const tc of cases) {
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, {
        x: tc.s1x,
        y: 690,
        vy: 0,
        speed: 28,
        stopRange: 130,
        radius: bossR,
      });
      injectBoss(state, {
        x: tc.s2x,
        y: defenseLineY,
        vy: 0,
        speed: 28,
        radius: bossR,
      });
      injectBoss(state, {
        x: tc.s3x,
        y: 750,
        vy: 0,
        speed: 28,
        stopRange: 70,
        radius: bossR,
      });
      const mover = injectBoss(state, {
        x: tc.mx,
        y: 560,
        vy: 28,
        speed: 28,
        radius: bossR,
      });

      const stats = createEmptyBossStats();
      let maxTickDx = 0;
      for (let t = 0; t < 1200; t += 1) {
        const prevX = mover.x;
        stepSim(state, CEASE_FIRE_INPUT);
        maxTickDx = Math.max(maxTickDx, Math.abs(mover.x - prevX));
        sampleBossSeparation(state, stats);
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);
      expect(
        mover.y,
        `${tc.label}: M froze at (${mover.x.toFixed(2)}, ${mover.y.toFixed(2)}) instead of reaching defenseLineY`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // Connected 3-Boss staggered U-pocket (S1 at y=710 linked to S2/S3): mover must steer early over S1 crown
    {
      const state = createBossArenaState(15633);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: 300, y: 710, vy: 0, speed: 28, stopRange: 110, radius: bossR });
      injectBoss(state, { x: 170, y: defenseLineY, vy: 0, speed: 28, radius: bossR });
      injectBoss(state, { x: 100, y: 750, vy: 0, speed: 28, stopRange: 70, radius: bossR });
      const mover = injectBoss(state, { x: 170, y: 540, vy: 28, speed: 28, radius: bossR });
      const stats = createEmptyBossStats();
      for (let t = 0; t < 1200; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `connected staggered U-pocket: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(
        mover.y,
        `connected staggered U-pocket: M froze at (${mover.x.toFixed(2)}, ${mover.y.toFixed(2)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }

    // Staggered ranged+melee cluster (R4 seed 500085): keeping behind-equator linked member with
    // circular effHalfW prevents infinite BFS membership-toggle ping-pong (flips30 <= 6).
    {
      const state = createBossArenaState(500085);
      const defenseLineY = state.world.defenseLineY;
      injectBoss(state, { x: 241.58, y: defenseLineY, vy: 0, speed: 28, radius: 38 });
      injectBoss(state, { x: 366.93, y: 727, vy: 0, speed: 28, stopRange: 93, radius: 44 });
      const m3 = injectBoss(state, { x: 358.46, y: 495.98, vy: 48, speed: 48, radius: 44 });
      const m4 = injectBoss(state, { x: 283.29, y: 570.34, vy: 23.1, speed: 23.1, radius: 44 });
      const stats = createEmptyBossStats();
      const pairMovers = [m3, m4];
      const flipWin: number[][] = [[], []];
      const lastDir: number[] = [0, 0];
      let maxFlips30 = 0;
      for (let t = 0; t < 1200; t += 1) {
        const prevXs = [m3.x, m4.x];
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
        for (let k = 0; k < 2; k += 1) {
          const dx = pairMovers[k]!.x - prevXs[k]!;
          let flipped = 0;
          if (Math.abs(dx) > 0.05) {
            const dir = dx > 0 ? 1 : -1;
            if (lastDir[k]! !== 0 && dir !== lastDir[k]!) {
              flipped = 1;
            }
            lastDir[k] = dir;
          }
          const win = flipWin[k]!;
          win.push(flipped);
          if (win.length > 30) {
            win.shift();
          }
          const sum = win.reduce((acc, v) => acc + v, 0);
          if (sum > maxFlips30) {
            maxFlips30 = sum;
          }
        }
      }
      expect(stats.nanCount).toBe(0);
      expect(stats.oobCount).toBe(0);
      expect(stats.minRatio, `staggered R4-500085: ${stats.worstDetail}`).toBeGreaterThanOrEqual(0.65);
      expect(maxFlips30, `staggered R4-500085 ping-pong flips30=${maxFlips30}`).toBeLessThanOrEqual(6);
      expect(
        Math.max(m3.y, m4.y),
        `staggered R4-500085: open left lane left unused (m3=${m3.y.toFixed(1)}, m4=${m4.y.toFixed(1)})`,
      ).toBeGreaterThanOrEqual(defenseLineY - 1e-6);
    }
  });

  const r6Cases: ReadonlyArray<{
    label: string;
    seed: number;
    stationaryX: ReadonlyArray<number>;
    moving: ReadonlyArray<{ name: string; x: number; y: number; speed: number }>;
    ticks: number;
    checkFlips30?: boolean;
  }> = [
    {
      label: 'Case 15 [AN-R6-1/2] — Repro A [AN-R6-1] (seed 77875, crown-braked staircase r=44)',
      seed: 77875,
      stationaryX: [182, 320, 446],
      moving: [
        { name: '#4', x: 255, y: 733, speed: 45 },
        { name: '#5', x: 170, y: 675, speed: 20 },
        { name: '#6', x: 94, y: 630, speed: 18 },
      ],
      ticks: 1800,
    },
    {
      label: 'Case 15 [AN-R6-1/2] — Repro B [AN-R6-1] (seed 100139, unbraked outer flank r=44)',
      seed: 100139,
      stationaryX: [388.42],
      moving: [
        { name: '#2', x: 443.76, y: 613.95, speed: 48.9 },
        { name: '#3', x: 261.52, y: 596.69, speed: 29.2 },
        { name: '#4', x: 193.95, y: 661.55, speed: 35.3 },
        { name: '#5', x: 385.95, y: 703.3, speed: 31.8 },
      ],
      ticks: 1800,
    },
    {
      label: 'Case 15 [AN-R6-1/2] — Repro C [AN-R6-2] (seed 500151, pure melee higher-priority pin & sawtooth)',
      seed: 500151,
      stationaryX: [145.31, 261.54],
      moving: [
        { name: '#3', x: 444.65, y: 693.16, speed: 26.3 },
        { name: '#4', x: 230.71, y: 676.62, speed: 18.4 },
        { name: '#5', x: 321.81, y: 596.5, speed: 46.5 },
        { name: '#6', x: 102.38, y: 665.58, speed: 37.6 },
      ],
      ticks: 1800,
      checkFlips30: true,
    },
    {
      label: 'Case 16 [AN-R7-1] — Repro D (seed 500093, pure melee Call-2 sepPass rebound > 0.75px pace anchor)',
      seed: 500093,
      stationaryX: [437.92, 172.1],
      moving: [
        { name: '#3', x: 225.94, y: 691.15, speed: 44.2 },
        { name: '#4', x: 137.05, y: 677.95, speed: 46.7 },
        { name: '#5', x: 329.39, y: 592.69, speed: 44.1 },
        { name: '#6', x: 434.89, y: 599.07, speed: 17.0 },
      ],
      ticks: 2400,
      checkFlips30: true,
    },
  ];

  for (const tc of r6Cases) {
    it(tc.label, () => {
      const bossR = BOSS_MIN_COLOSSAL_RADIUS;
      const minDist = bossR * 2 * EXPECTED_SEPARATION_RATIO;
      const state = createBossArenaState(tc.seed);
      const defenseLineY = state.world.defenseLineY;
      const minRoadX = state.world.roadLeft + bossR;
      const maxRoadX = state.world.roadRight - bossR;

      for (const sx of tc.stationaryX) {
        injectBoss(state, {
          x: sx,
          y: defenseLineY,
          vy: 0,
          speed: 28,
          radius: bossR,
        });
      }
      const movers = tc.moving.map((m) => ({
        name: m.name,
        boss: injectBoss(state, {
          x: m.x,
          y: m.y,
          vy: m.speed,
          speed: m.speed,
          radius: bossR,
        }),
      }));

      const stats = createEmptyBossStats();
      const flipWin: number[][] = movers.map(() => []);
      const lastDir: number[] = movers.map(() => 0);
      let maxTickDx = 0;
      let maxFlips30 = 0;

      for (let t = 0; t < tc.ticks; t += 1) {
        const prevXs = movers.map((m) => m.boss.x);
        stepSim(state, CEASE_FIRE_INPUT);
        sampleBossSeparation(state, stats);
        for (let k = 0; k < movers.length; k += 1) {
          const dx = movers[k]!.boss.x - prevXs[k]!;
          const absDx = Math.abs(dx);
          if (absDx > maxTickDx) {
            maxTickDx = absDx;
          }
          let flipped = 0;
          if (absDx > 0.05) {
            const dir = dx > 0 ? 1 : -1;
            if (lastDir[k]! !== 0 && dir !== lastDir[k]!) {
              flipped = 1;
            }
            lastDir[k] = dir;
          }
          const win = flipWin[k]!;
          win.push(flipped);
          if (win.length > 30) {
            win.shift();
          }
          let sum = 0;
          for (let wi = 0; wi < win.length; wi += 1) {
            sum += win[wi]!;
          }
          if (sum > maxFlips30) {
            maxFlips30 = sum;
          }
        }
      }

      expect(stats.nanCount, tc.label).toBe(0);
      expect(stats.oobCount, tc.label).toBe(0);
      expect(maxTickDx, `${tc.label} maxTickDx`).toBeLessThanOrEqual(4.0 + 1e-6);
      expect(
        stats.minRatio,
        `${tc.label} overlap violated: ${stats.worstDetail}`,
      ).toBeGreaterThanOrEqual(0.65);

      if (tc.checkFlips30) {
        expect(
          maxFlips30,
          `${tc.label}: sawtooth limit cycle flips30=${maxFlips30} exceeded <= 6`,
        ).toBeLessThanOrEqual(6);
      }

      const atLine = state.ashers
        .filter((a) => a.hp > 0 && a.isBoss && a.y >= defenseLineY - 1e-6)
        .map((a) => a.x)
        .sort((a, b) => a - b);
      const moversSummary = movers
        .map((m) => `${m.name}=(${m.boss.x.toFixed(1)},${m.boss.y.toFixed(1)})`)
        .join(', ');
      expect(
        atLine[0]! - minRoadX,
        `${tc.label}: left open lane left unused (atLine=${atLine.map((x) => x.toFixed(1)).join(',')}, movers=${moversSummary})`,
      ).toBeLessThan(minDist - 1e-3);
      expect(
        maxRoadX - atLine[atLine.length - 1]!,
        `${tc.label}: right open lane left unused (atLine=${atLine.map((x) => x.toFixed(1)).join(',')}, movers=${moversSummary})`,
      ).toBeLessThan(minDist - 1e-3);
      for (let k = 0; k + 1 < atLine.length; k += 1) {
        expect(
          atLine[k + 1]! - atLine[k]!,
          `${tc.label}: middle open lane between ${atLine[k]!.toFixed(1)} and ${atLine[k + 1]!.toFixed(1)} left unused (atLine=${atLine.map((x) => x.toFixed(1)).join(',')}, movers=${moversSummary})`,
        ).toBeLessThan(2 * minDist - 1e-3);
      }
    });
  }
});
