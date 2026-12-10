import { describe, expect, it } from 'vitest';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  createSimState,
  hashSimState,
  stepSim,
  type SimInput,
  type SimState,
} from '../src/sim/index.ts';
import { nextRange } from '../src/sim/rng.ts';

function scriptedInputForTick(tick: number): SimInput {
  // Periodic sweeping aim across the highway plus deliberate cooling pauses
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.42;
  const aimX = roadMid + Math.sin(tick * 0.045) * sweepSpan;
  const aimY = 260 + Math.cos(tick * 0.025) * 140;
  // Pause fire for 45 ticks every 240 ticks to exercise cooling rhythm
  const holdFire = tick % 240 < 195;
  return { aimX, aimY, holdFire };
}

interface RunResult {
  readonly state: SimState;
  readonly hashes: string[];
  readonly fireCount: number;
  readonly hitCount: number;
  readonly killCount: number;
}

function runScriptedSimulation(seed: number, totalTicks: number): RunResult {
  const state = createSimState(seed);
  const hashes: string[] = [hashSimState(state)];
  let fireCount = 0;
  let hitCount = 0;
  let killCount = 0;

  for (let t = 0; t < totalTicks; t += 1) {
    const baseInput = scriptedInputForTick(t);
    const input: SimInput =
      state.phase === 'upgrade' && state.upgradeChoices.length > 0
        ? { ...baseInput, selectedCardIndex: t % state.upgradeChoices.length }
        : baseInput;
    const events = stepSim(state, input);
    hashes.push(hashSimState(state));
    for (const ev of events) {
      if (ev.type === 'fire') {
        fireCount += 1;
      } else if (ev.type === 'hit') {
        hitCount += 1;
      } else if (ev.type === 'kill') {
        killCount += 1;
      }
    }
  }

  return { state, hashes, fireCount, hitCount, killCount };
}

describe('simulation determinism and state hashing', () => {
  it('produces byte-identical tick-by-tick hashes for identical seed and scripted inputs over 1800 ticks', () => {
    const TICKS = 1800;
    const runA = runScriptedSimulation(20260401, TICKS);
    const runB = runScriptedSimulation(20260401, TICKS);

    expect(runA.hashes.length).toBe(TICKS + 1);
    expect(runB.hashes.length).toBe(TICKS + 1);

    for (let i = 0; i <= TICKS; i += 1) {
      expect(runA.hashes[i]).toBe(runB.hashes[i]);
    }

    expect(runA.hashes[0]).toMatch(/^[0-9a-f]{8}$/);
    expect(runA.fireCount).toBe(runB.fireCount);
    expect(runA.hitCount).toBe(runB.hitCount);
    expect(runA.killCount).toBe(runB.killCount);

    // Guard against vacuous no-op simulation
    expect(runA.fireCount).toBeGreaterThan(20);
    expect(runA.hitCount).toBeGreaterThan(5);
    expect(runA.killCount).toBeGreaterThan(0);
    expect(runA.state.kills).toBe(runA.killCount);
    expect(runA.state.scrap).toBeGreaterThan(0);
    expect(runA.state.score).toBeGreaterThan(0);
    expect(runA.state.elapsedMs).toBe(30000);
  });

  it('diverges cleanly when given a different seed', () => {
    const TICKS = 1800;
    const runA = runScriptedSimulation(20260401, TICKS);
    const runC = runScriptedSimulation(20260402, TICKS);

    expect(runA.hashes[0]).not.toBe(runC.hashes[0]);
    expect(runA.hashes[TICKS]).not.toBe(runC.hashes[TICKS]);
  });

  it('normalizes -0 and +0 identically in hashSimState and keeps SimState JSON-serializable', () => {
    const statePos = createSimState(77);
    const stateNeg = createSimState(77);
    statePos.turret.heat = 0;
    stateNeg.turret.heat = -0;

    expect(Object.is(stateNeg.turret.heat, -0)).toBe(true);
    expect(hashSimState(statePos)).toBe(hashSimState(stateNeg));

    const roundTripped = JSON.parse(JSON.stringify(statePos)) as SimState;
    expect(hashSimState(roundTripped)).toBe(hashSimState(statePos));
  });

  it('distinguishes null vs numeric laneX in pendingSpawns and supports structuredClone with tideProviderOverride', () => {
    const customProvider = (tide: number) => ({
      tide,
      name: `克隆测试第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: {
            id: 'ash_crawler',
            name: '蠕行灰者',
            archetype: 'crawler' as const,
            maxHp: 20 + tide * 5,
            maxShield: 0,
            armor: 0,
            speed: 58,
            radius: 17,
            contactDamage: 12,
            reward: 10,
          },
          count: 1,
          spawnIntervalTicks: 10,
          startDelayTicks: 0,
          laneX: [270],
        },
      ],
    });

    const a = createSimState(88, { tideProvider: customProvider });
    const b = structuredClone(a);
    b.tideState.pendingSpawns = [
      {
        spawnAtTick: a.tideState.pendingSpawns[0]!.spawnAtTick,
        spec: a.tideState.pendingSpawns[0]!.spec,
        laneX: null,
      },
    ];
    const c = structuredClone(b);
    c.tideState.pendingSpawns = [
      {
        spawnAtTick: b.tideState.pendingSpawns[0]!.spawnAtTick,
        spec: b.tideState.pendingSpawns[0]!.spec,
        laneX: -1,
      },
    ];

    expect(hashSimState(b)).not.toBe(hashSimState(c));

    // Pending spawn combat fields (reward / contactDamage / radius / archetype) must affect hash
    const d = structuredClone(a);
    d.tideState.pendingSpawns = [
      {
        spawnAtTick: a.tideState.pendingSpawns[0]!.spawnAtTick,
        spec: { ...a.tideState.pendingSpawns[0]!.spec, reward: 999 },
        laneX: a.tideState.pendingSpawns[0]!.laneX,
      },
    ];
    expect(hashSimState(a)).not.toBe(hashSimState(d));

    // Continue stepping structuredClone identically when passing tideProviderOverride
    const orig = createSimState(99, { totalTides: 2, tideProvider: customProvider });
    const cloned = structuredClone(orig);
    for (let t = 0; t < 120; t += 1) {
      const input = scriptedInputForTick(t);
      stepSim(orig, input);
      stepSim(cloned, input, customProvider);
      expect(hashSimState(cloned)).toBe(hashSimState(orig));
    }
  });

  it('[R12-AUD-5] nextRange guards NaN/Infinity without mutating rngState and avoids Infinity overflow on huge [-1e308, 1e308] spans', () => {
    const nanMinCarrier = { rngState: 0x12345678 };
    const nanMinVal = nextRange(nanMinCarrier, Number.NaN, 10);
    expect(Number.isFinite(nanMinVal), '[R12-AUD-5] nextRange(NaN, 10) must return finite fallback').toBe(true);
    expect(nanMinCarrier.rngState, '[R12-AUD-5] nextRange(NaN, 10) must not mutate rngState').toBe(0x12345678);

    const nanMaxCarrier = { rngState: 0x12345678 };
    const nanMaxVal = nextRange(nanMaxCarrier, 5, Number.NaN);
    expect(nanMaxVal, '[R12-AUD-5] nextRange(5, NaN) must return finite min fallback').toBe(5);
    expect(nanMaxCarrier.rngState, '[R12-AUD-5] nextRange(5, NaN) must not mutate rngState').toBe(0x12345678);

    const infCarrier = { rngState: 0x12345678 };
    const infVal = nextRange(infCarrier, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
    expect(Number.isFinite(infVal), '[R12-AUD-5] nextRange(-Inf, +Inf) must return finite fallback').toBe(true);
    expect(infCarrier.rngState, '[R12-AUD-5] nextRange(-Inf, +Inf) must not mutate rngState').toBe(0x12345678);

    const hugeCarrier = { rngState: 0x87654321 };
    const hugeVal = nextRange(hugeCarrier, -1e308, 1e308);
    expect(Number.isFinite(hugeVal), '[R12-AUD-5] nextRange(-1e308, 1e308) must stay finite (no max-min Infinity overflow)').toBe(true);
    expect(hugeVal).toBeGreaterThanOrEqual(-1e308);
    expect(hugeVal).toBeLessThanOrEqual(1e308);
  });
});
