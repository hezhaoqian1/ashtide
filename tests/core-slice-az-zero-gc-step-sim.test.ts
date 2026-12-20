import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASHLINGS } from '../src/data/enemies.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
} from '../src/sim/index.ts';

const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);
const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]!).id;
const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
const DEFAULT_TURRET_DEF = TURRET_BY_ID.ridgebreaker ?? Object.values(TURRET_BY_ID)[0]!;

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice AZ Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function buildScenarioState(
  seed: number,
  movingAsherCount: number,
  bossCount: number,
  stationarySpitterCount = 0,
): SimState {
  const adapted = turretDefToCreateSimOptions(DEFAULT_TURRET_DEF);
  const state = createSimState(seed, {
    ...adapted,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = 10;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 9999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];

  const roadW = ROAD_RIGHT - ROAD_LEFT;
  let nextId = 1000;

  for (let b = 0; b < bossCount; b += 1) {
    const def = TIDEBRINGER_DEFS[b % TIDEBRINGER_DEFS.length]!;
    const p1 = def.phases[0]!;
    const maxHp = def.baseHp;
    const boss: Asher = {
      id: nextId++,
      kind: def.id,
      name: def.name,
      archetype: 'armored',
      isBoss: true,
      tidebringerId: def.id,
      formIndex: 1,
      entranceComplete: true,
      phase1SummonTriggered: true,
      summonCooldownTicks: 999_999,
      pressureCooldownTicks: 999_999,
      x: ROAD_LEFT + roadW * ((b + 1) / (bossCount + 1)),
      y: 220 + (b % 2) * 70,
      vx: 0,
      vy: p1.speed,
      speed: p1.speed,
      radius: def.bodyRadius,
      hp: maxHp,
      maxHp,
      shield: 0,
      maxShield: 0,
      hardness: p1.armorHardness,
      armor: p1.armorHardness,
      kbResist: p1.knockbackResist,
      contactDamage: def.contactDamage,
      reward: def.reward,
      hitFlashMs: 0,
    };
    state.ashers.push(boss);
  }

  const stopRange = SPITTER_SPEC.stopRange ?? 240;
  for (let s = 0; s < stationarySpitterCount; s += 1) {
    const spitter: Asher = {
      id: nextId++,
      kind: SPITTER_SPEC.id,
      name: SPITTER_SPEC.name,
      archetype: SPITTER_SPEC.archetype,
      isBoss: false,
      formIndex: 0,
      x: ROAD_LEFT + 32 + ((roadW - 64) * (s + 0.5)) / Math.max(1, stationarySpitterCount),
      y: state.world.defenseLineY - stopRange,
      vx: 0,
      vy: 0,
      speed: SPITTER_SPEC.speed,
      stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
      radius: SPITTER_SPEC.radius,
      hp: SPITTER_SPEC.maxHp,
      maxHp: SPITTER_SPEC.maxHp,
      shield: 0,
      maxShield: 0,
      hardness: SPITTER_SPEC.hardness ?? 0,
      armor: SPITTER_SPEC.armor ?? 0,
      kbResist: SPITTER_SPEC.kbResist ?? 0,
      contactDamage: SPITTER_SPEC.contactDamage,
      reward: SPITTER_SPEC.reward,
      hitFlashMs: 0,
    };
    state.ashers.push(spitter);
  }

  for (let i = 0; i < movingAsherCount; i += 1) {
    const col = i % 15;
    const row = Math.floor(i / 15);
    const asher: Asher = {
      id: nextId++,
      kind: DEFAULT_ASHER_SPEC.id,
      name: DEFAULT_ASHER_SPEC.name,
      archetype: DEFAULT_ASHER_SPEC.archetype,
      isBoss: false,
      formIndex: 0,
      x: ROAD_LEFT + 20 + ((roadW - 40) * col) / 14,
      y: 80 + row * 22,
      vx: 0,
      vy: DEFAULT_ASHER_SPEC.speed,
      speed: DEFAULT_ASHER_SPEC.speed,
      radius: DEFAULT_ASHER_SPEC.radius,
      hp: DEFAULT_ASHER_SPEC.maxHp,
      maxHp: DEFAULT_ASHER_SPEC.maxHp,
      shield: 0,
      maxShield: 0,
      hardness: DEFAULT_ASHER_SPEC.hardness ?? 0,
      armor: DEFAULT_ASHER_SPEC.armor ?? 0,
      kbResist: DEFAULT_ASHER_SPEC.kbResist ?? 0,
      contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
      reward: DEFAULT_ASHER_SPEC.reward,
      hitFlashMs: 0,
    };
    state.ashers.push(asher);
  }

  state.nextEntityId = nextId;
  return state;
}

describe('Core Slice AZ: zero-GC hot-tick stepSim & scratch isolation', () => {
  it('keeps steady-state per-tick heap allocation near zero for 0-ashers, 4-boss, and 150-ashers + 4-boss', () => {
    const simEntryPath = resolve(process.cwd(), 'src/sim/index.ts');
    const tidebringersPath = resolve(process.cwd(), 'src/data/tidebringers.ts');
    const enemiesPath = resolve(process.cwd(), 'src/data/enemies.ts');

    const childScript = `
      import { pathToFileURL } from 'node:url';
      import { PerformanceObserver, performance } from 'node:perf_hooks';
      const { TIDEBRINGER_BY_ID } = await import(pathToFileURL(${JSON.stringify(tidebringersPath)}).href);
      const { ASHLINGS } = await import(pathToFileURL(${JSON.stringify(enemiesPath)}).href);
      const {
        DEFAULT_ASHER_SPEC,
        ROAD_LEFT,
        ROAD_RIGHT,
        TURRET_X,
        createSimState,
        makeDataAsherSpec,
        stepSim,
      } = await import(pathToFileURL(${JSON.stringify(simEntryPath)}).href);

      const observedGcStarts = [];
      const gcObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          observedGcStarts.push(entry.startTime);
        }
      });
      gcObserver.observe({ entryTypes: ['gc'] });

      const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);
      const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]).id;
      const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
      const INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false };

      function makeState(asherCount, bossCount, stationaryCount) {
        const state = createSimState(51001 + asherCount * 13 + bossCount * 7 + stationaryCount, {
          maxHp: 1_000_000,
          enableUpgrades: false,
          tideProvider: (tide) => ({
            tide,
            name: 'AZBench ' + tide,
            isBossTide: false,
            intermissionTicks: 0,
            groups: [],
          }),
        });
        state.phase = 'combat';
        state.tide = 10;
        state.tideState.intermissionTicksLeft = 0;
        state.tideState.pendingSpawns = [];
        state.tideState.totalToSpawn = 9999;
        state.tideState.spawnedCount = 0;
        state.ashers = [];
        state.projectiles = [];
        state.burnZones = [];
        state.deployables = [];

        const roadW = ROAD_RIGHT - ROAD_LEFT;
        let id = 1000;
        for (let b = 0; b < bossCount; b += 1) {
          const def = TIDEBRINGER_DEFS[b % TIDEBRINGER_DEFS.length];
          const p1 = def.phases[0];
          state.ashers.push({
            id: id++,
            kind: def.id,
            name: def.name,
            archetype: 'armored',
            isBoss: true,
            tidebringerId: def.id,
            formIndex: 1,
            entranceComplete: true,
            phase1SummonTriggered: true,
            summonCooldownTicks: 999_999,
            pressureCooldownTicks: 999_999,
            x: ROAD_LEFT + roadW * ((b + 1) / (bossCount + 1)),
            y: 220 + (b % 2) * 70,
            vx: 0,
            vy: 0.001,
            speed: 0.001,
            radius: def.bodyRadius,
            hp: def.baseHp,
            maxHp: def.baseHp,
            shield: 0,
            maxShield: 0,
            hardness: p1.armorHardness,
            armor: p1.armorHardness,
            kbResist: p1.knockbackResist,
            contactDamage: def.contactDamage,
            reward: def.reward,
            hitFlashMs: 0,
          });
        }
        const stopRange = SPITTER_SPEC.stopRange ?? 240;
        for (let s = 0; s < stationaryCount; s += 1) {
          state.ashers.push({
            id: id++,
            kind: SPITTER_SPEC.id,
            name: SPITTER_SPEC.name,
            archetype: SPITTER_SPEC.archetype,
            isBoss: false,
            formIndex: 0,
            x: ROAD_LEFT + 32 + ((roadW - 64) * (s + 0.5)) / Math.max(1, stationaryCount),
            y: state.world.defenseLineY - stopRange,
            vx: 0,
            vy: 0,
            speed: SPITTER_SPEC.speed,
            stopRange,
            rangedAttackIntervalTicks: 999_999,
            rangedCooldownTicks: 999_999,
            radius: SPITTER_SPEC.radius,
            hp: SPITTER_SPEC.maxHp,
            maxHp: SPITTER_SPEC.maxHp,
            shield: 0,
            maxShield: 0,
            hardness: SPITTER_SPEC.hardness,
            armor: SPITTER_SPEC.armor,
            kbResist: SPITTER_SPEC.kbResist,
            contactDamage: SPITTER_SPEC.contactDamage,
            reward: SPITTER_SPEC.reward,
            hitFlashMs: 0,
          });
        }
        for (let i = 0; i < asherCount; i += 1) {
          const col = i % 15;
          const row = Math.floor(i / 15);
          state.ashers.push({
            id: id++,
            kind: DEFAULT_ASHER_SPEC.id,
            name: DEFAULT_ASHER_SPEC.name,
            archetype: DEFAULT_ASHER_SPEC.archetype,
            isBoss: false,
            formIndex: 0,
            x: ROAD_LEFT + 20 + ((roadW - 40) * col) / 14,
            y: 80 + row * 22,
            vx: 0,
            vy: 12,
            speed: 12,
            radius: DEFAULT_ASHER_SPEC.radius,
            hp: DEFAULT_ASHER_SPEC.maxHp,
            maxHp: DEFAULT_ASHER_SPEC.maxHp,
            shield: 0,
            maxShield: 0,
            hardness: 0,
            armor: 0,
            kbResist: 0,
            contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
            reward: DEFAULT_ASHER_SPEC.reward,
            hitFlashMs: 0,
          });
        }
        state.nextEntityId = id;
        return state;
      }

      function measureScenario(asherCount, bossCount, stationaryCount, warmupTicks, measureTicks) {
        const state = makeState(asherCount, bossCount, stationaryCount);
        const origX = Float64Array.from(state.ashers, (a) => a.x);
        const origY = Float64Array.from(state.ashers, (a) => a.y);
        const origVy = Float64Array.from(state.ashers, (a) => a.vy);
        const resetCoords = () => {
          const arr = state.ashers;
          for (let i = 0; i < arr.length; i += 1) {
            const a = arr[i];
            a.x = origX[i];
            a.y = origY[i];
            a.vy = origVy[i];
            a.vx = 0;
            if (a.isBoss) {
              a.summonCooldownTicks = 999_999;
              a.pressureCooldownTicks = 999_999;
            }
          }
        };

        for (let t = 0; t < warmupTicks; t += 1) {
          if (t > 0 && t % 60 === 0) resetCoords();
          stepSim(state, INPUT);
        }

        let totalEvents = 0;
        globalThis.gc();
        globalThis.gc();
        const memBefore = process.memoryUsage().heapUsed;
        const winStart = performance.now();
        for (let t = 0; t < measureTicks; t += 1) {
          if (t > 0 && t % 60 === 0) resetCoords();
          const evs = stepSim(state, INPUT);
          totalEvents += evs.length;
        }
        const winEnd = performance.now();
        const memAfter = process.memoryUsage().heapUsed;
        return {
          bytesPerTick: (memAfter - memBefore) / measureTicks,
          eventsPerTick: totalEvents / measureTicks,
          winStart,
          winEnd,
        };
      }

      const zeroAshers = measureScenario(0, 0, 0, 6000, 2000);
      const fourBoss = measureScenario(0, 4, 0, 6000, 2000);
      const crowdWithBosses = measureScenario(150, 4, 0, 6000, 500);

      // [R115-3] Self-check: verify PerformanceObserver catches mid-window Scavenge wraparound
      globalThis.gc();
      globalThis.gc();
      const probeRing = new Array(64);
      const probeStart = performance.now();
      let sink = 0;
      for (let t = 0; t < 2000; t += 1) {
        for (let k = 0; k < 1200; k += 1) {
          const obj = { a: t, b: k, c: t + k, d: t - k, e: t * 2, f: k * 3 };
          probeRing[k & 63] = obj;
          sink += obj.c;
        }
      }
      const probeEnd = performance.now();

      await new Promise((r) => setTimeout(r, 30));
      for (const entry of gcObserver.takeRecords()) {
        observedGcStarts.push(entry.startTime);
      }
      gcObserver.disconnect();

      const countGcInWindow = (start, end) =>
        observedGcStarts.filter((ts) => ts >= start && ts <= end).length;

      console.log(JSON.stringify({
        zeroAshers: {
          bytesPerTick: zeroAshers.bytesPerTick,
          eventsPerTick: zeroAshers.eventsPerTick,
          gcInWin: countGcInWindow(zeroAshers.winStart, zeroAshers.winEnd),
        },
        fourBoss: {
          bytesPerTick: fourBoss.bytesPerTick,
          eventsPerTick: fourBoss.eventsPerTick,
          gcInWin: countGcInWindow(fourBoss.winStart, fourBoss.winEnd),
        },
        crowdWithBosses: {
          bytesPerTick: crowdWithBosses.bytesPerTick,
          eventsPerTick: crowdWithBosses.eventsPerTick,
          gcInWin: countGcInWindow(crowdWithBosses.winStart, crowdWithBosses.winEnd),
        },
        scavengeProbeGcCount: countGcInWindow(probeStart, probeEnd),
        sink,
      }));
    `;

    const child = spawnSync(
      process.execPath,
      [
        '--expose-gc',
        '--min-semi-space-size=64',
        '--max-semi-space-size=128',
        '--input-type=module',
        '-e',
        childScript,
      ],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(child.status, String(child.stderr ?? '')).toBe(0);
    const jsonLine = String(child.stdout ?? '')
      .trim()
      .split(/\r?\n/)
      .pop()!;
    const result = JSON.parse(jsonLine) as {
      zeroAshers: { bytesPerTick: number; eventsPerTick: number; gcInWin: number };
      fourBoss: { bytesPerTick: number; eventsPerTick: number; gcInWin: number };
      crowdWithBosses: { bytesPerTick: number; eventsPerTick: number; gcInWin: number };
      scavengeProbeGcCount: number;
    };

    expect(result.zeroAshers.eventsPerTick).toBe(0);
    expect(result.fourBoss.eventsPerTick).toBe(0);
    expect(result.crowdWithBosses.eventsPerTick).toBe(0);

    // [R115-3] Close V8 Scavenge wraparound blindspot: confirm GC observer fires on synthetic
    // churn and require zero GC events + non-negative heap delta inside every stepSim window
    expect(result.scavengeProbeGcCount).toBeGreaterThan(0);
    expect(result.zeroAshers.gcInWin).toBe(0);
    expect(result.fourBoss.gcInWin).toBe(0);
    expect(result.crowdWithBosses.gcInWin).toBe(0);
    expect(result.zeroAshers.bytesPerTick).toBeGreaterThanOrEqual(0);
    expect(result.fourBoss.bytesPerTick).toBeGreaterThanOrEqual(0);
    expect(result.crowdWithBosses.bytesPerTick).toBeGreaterThanOrEqual(0);

    // Generous ceilings against V8 noise while guaranteeing dramatic drop from base
    // (base 8c79ea74: 0-ashers ~33 B/t, 4-boss ~912 B/t, 150-ashers + 4-boss ~4,916 B/t)
    expect(result.zeroAshers.bytesPerTick).toBeLessThan(20);
    expect(result.fourBoss.bytesPerTick).toBeLessThan(150);
    expect(result.crowdWithBosses.bytesPerTick).toBeLessThan(300);
  }, 60_000);

  it('preserves bit-for-bit determinism across interleaved SimStates and mid-battle JSON round-trip', () => {
    const inputForTick = (t: number, offsetX: number): SimInput => ({
      aimX: TURRET_X + offsetX + Math.sin(t * 0.15) * 90,
      aimY: 200 + (t % 5) * 24,
      holdFire: t % 3 === 0,
    });

    const refA = buildScenarioState(77101, 140, 4, 10);
    const refB = buildScenarioState(88202, 140, 4, 10);
    const interA = buildScenarioState(77101, 140, 4, 10);
    let interB = buildScenarioState(88202, 140, 4, 10);

    const refEventsA: SimEvent[][] = [];
    const refEventsB: SimEvent[][] = [];
    for (let t = 0; t < 80; t += 1) {
      refEventsA.push([...stepSim(refA, inputForTick(t, 0))]);
    }
    for (let t = 0; t < 80; t += 1) {
      refEventsB.push([...stepSim(refB, inputForTick(t, 35))]);
    }

    for (let t = 0; t < 80; t += 1) {
      if (t === 40) {
        interB = JSON.parse(JSON.stringify(interB)) as SimState;
      }
      const evA = stepSim(interA, inputForTick(t, 0));
      const evB = stepSim(interB, inputForTick(t, 35));
      expect(evA).toEqual(refEventsA[t]);
      expect(evB).toEqual(refEventsB[t]);
    }

    expect(hashSimState(interA)).toBe(hashSimState(refA));
    expect(hashSimState(interB)).toBe(hashSimState(refB));
  });

  it('retains zero stale Asher references in module scratch arrays after stepSim completes or throws', () => {
    const simEntryPath = resolve(process.cwd(), 'src/sim/index.ts');
    const tidebringersPath = resolve(process.cwd(), 'src/data/tidebringers.ts');
    const enemiesPath = resolve(process.cwd(), 'src/data/enemies.ts');

    const gcCheckScript = `
      import { pathToFileURL } from 'node:url';
      const { TIDEBRINGER_BY_ID } = await import(pathToFileURL(${JSON.stringify(tidebringersPath)}).href);
      const { ASHLINGS } = await import(pathToFileURL(${JSON.stringify(enemiesPath)}).href);
      const {
        DEFAULT_ASHER_SPEC,
        ROAD_LEFT,
        ROAD_RIGHT,
        TURRET_X,
        createSimState,
        makeDataAsherSpec,
        stepSim,
      } = await import(pathToFileURL(${JSON.stringify(simEntryPath)}).href);

      const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);
      const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]).id;
      const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
      const INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false };

      function runEphemeralBattle() {
        const state = createSimState(99301, {
          maxHp: 1_000_000,
          enableUpgrades: false,
          tideProvider: (tide) => ({
            tide,
            name: 'AZLeakCheck ' + tide,
            isBossTide: false,
            intermissionTicks: 0,
            groups: [],
          }),
        });
        state.phase = 'combat';
        state.tide = 10;
        state.tideState.intermissionTicksLeft = 0;
        state.tideState.pendingSpawns = [];
        state.tideState.totalToSpawn = 9999;
        state.ashers = [];
        const roadW = ROAD_RIGHT - ROAD_LEFT;
        let id = 1000;
        const refs = [];
        for (let b = 0; b < 4; b += 1) {
          const def = TIDEBRINGER_DEFS[b % TIDEBRINGER_DEFS.length];
          const p1 = def.phases[0];
          const boss = {
            id: id++,
            kind: def.id,
            name: def.name,
            archetype: 'armored',
            isBoss: true,
            tidebringerId: def.id,
            formIndex: 1,
            entranceComplete: true,
            phase1SummonTriggered: true,
            summonCooldownTicks: 999_999,
            pressureCooldownTicks: 999_999,
            x: ROAD_LEFT + roadW * ((b + 1) / 5),
            y: 220 + (b % 2) * 70,
            vx: 0,
            vy: p1.speed,
            speed: p1.speed,
            radius: def.bodyRadius,
            hp: def.baseHp,
            maxHp: def.baseHp,
            shield: 0,
            maxShield: 0,
            hardness: p1.armorHardness,
            armor: p1.armorHardness,
            kbResist: p1.knockbackResist,
            contactDamage: def.contactDamage,
            reward: def.reward,
            hitFlashMs: 0,
          };
          state.ashers.push(boss);
          refs.push(new WeakRef(boss));
        }
        const stopRange = SPITTER_SPEC.stopRange ?? 240;
        for (let s = 0; s < 6; s += 1) {
          const sp = {
            id: id++,
            kind: SPITTER_SPEC.id,
            name: SPITTER_SPEC.name,
            archetype: SPITTER_SPEC.archetype,
            isBoss: false,
            formIndex: 0,
            x: ROAD_LEFT + 40 + ((roadW - 80) * s) / 5,
            y: state.world.defenseLineY - stopRange,
            vx: 0,
            vy: 0,
            speed: SPITTER_SPEC.speed,
            stopRange,
            rangedAttackIntervalTicks: 999_999,
            rangedCooldownTicks: 999_999,
            radius: SPITTER_SPEC.radius,
            hp: SPITTER_SPEC.maxHp,
            maxHp: SPITTER_SPEC.maxHp,
            shield: 0,
            maxShield: 0,
            hardness: 0,
            armor: 0,
            kbResist: 0,
            contactDamage: SPITTER_SPEC.contactDamage,
            reward: SPITTER_SPEC.reward,
            hitFlashMs: 0,
          };
          state.ashers.push(sp);
          refs.push(new WeakRef(sp));
        }
        for (let i = 0; i < 40; i += 1) {
          const a = {
            id: id++,
            kind: DEFAULT_ASHER_SPEC.id,
            name: DEFAULT_ASHER_SPEC.name,
            archetype: DEFAULT_ASHER_SPEC.archetype,
            isBoss: false,
            formIndex: 0,
            x: ROAD_LEFT + 30 + ((roadW - 60) * (i % 10)) / 9,
            y: 100 + Math.floor(i / 10) * 28,
            vx: 0,
            vy: 15,
            speed: 15,
            radius: DEFAULT_ASHER_SPEC.radius,
            hp: DEFAULT_ASHER_SPEC.maxHp,
            maxHp: DEFAULT_ASHER_SPEC.maxHp,
            shield: 0,
            maxShield: 0,
            hardness: 0,
            armor: 0,
            kbResist: 0,
            contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
            reward: DEFAULT_ASHER_SPEC.reward,
            hitFlashMs: 0,
          };
          state.ashers.push(a);
          refs.push(new WeakRef(a));
        }
        for (let t = 0; t < 15; t += 1) {
          stepSim(state, INPUT);
        }
        // Also force an exception mid-stepSim (after populating stepRuleBossesScratch & movingScratch)
        // to verify try/finally releases every scratch array reference cleanly.
        let caughtThrow = false;
        Object.defineProperty(state.world, 'roadLeft', {
          configurable: true,
          get() {
            throw new Error('simulated mid-step separation fault');
          },
        });
        try {
          stepSim(state, INPUT);
        } catch {
          caughtThrow = true;
        }
        if (!caughtThrow) {
          throw new Error('Expected mid-step fault to propagate');
        }
        return refs;
      }

      const weakRefs = runEphemeralBattle();

      // Run a completely independent empty state to verify no cross-state contamination
      const emptyState = createSimState(99302, {
        maxHp: 1000,
        enableUpgrades: false,
        tideProvider: (tide) => ({
          tide,
          name: 'Empty ' + tide,
          isBossTide: false,
          intermissionTicks: 0,
          groups: [],
        }),
      });
      emptyState.phase = 'combat';
      emptyState.tideState.pendingSpawns = [];
      emptyState.ashers = [];
      stepSim(emptyState, INPUT);

      await new Promise((r) => setTimeout(r, 20));
      globalThis.gc();
      globalThis.gc();
      await new Promise((r) => setTimeout(r, 20));
      globalThis.gc();

      let surviving = 0;
      for (const wr of weakRefs) {
        if (wr.deref() !== undefined) surviving += 1;
      }
      console.log(JSON.stringify({ total: weakRefs.length, surviving }));
    `;

    const child = spawnSync(
      process.execPath,
      ['--expose-gc', '--input-type=module', '-e', gcCheckScript],
      { encoding: 'utf8', timeout: 30_000 },
    );
    expect(child.status, String(child.stderr ?? '')).toBe(0);
    const parsed = JSON.parse(String(child.stdout ?? '').trim().split(/\r?\n/).pop()!) as {
      total: number;
      surviving: number;
    };
    expect(parsed.total).toBe(50);
    expect(parsed.surviving).toBe(0);
  }, 30_000);

  it('R2 hardening: preserves raw stepSim return arrays across subsequent ticks, clears stepEventsScratch after mid-tick throw, and self-heals negative turret recoil', () => {
    // 1. Negative recoil self-heals to 0 in a single idle tick (AZ-R1-3 parity)
    const recoilState = buildScenarioState(99400, 0, 0);
    recoilState.turret.recoil = -5;
    stepSim(recoilState, {
      aimX: TURRET_X,
      aimY: 220,
      holdFire: false,
      throttleTier: 1,
    });
    expect(recoilState.turret.recoil).toBe(0);

    // 2. Subsequent zero-event & non-empty ticks MUST NOT mutate or clear previously returned rawEv1
    const state = buildScenarioState(99401, 1, 0);
    const target = state.ashers[0]!;
    const rawEv1 = stepSim(state, {
      aimX: target.x,
      aimY: target.y,
      holdFire: true,
      throttleTier: 1,
    });
    expect(rawEv1.length).toBeGreaterThan(0);
    const ev1Snapshot = JSON.stringify(rawEv1);

    const rawEv2 = stepSim(state, {
      aimX: target.x,
      aimY: target.y,
      holdFire: false,
      throttleTier: 1,
    });
    const rawEv3 = stepSim(state, {
      aimX: target.x,
      aimY: target.y,
      holdFire: true,
      throttleTier: 1,
    });
    expect(JSON.stringify(rawEv1)).toBe(ev1Snapshot);
    expect(rawEv1).not.toBe(rawEv2);
    expect(rawEv1).not.toBe(rawEv3);

    // 3. Mid-tick throw after emitting a shot event MUST clear stepEventsScratch so next idle tick returns 0 events
    const faultState = buildScenarioState(99402, 2, 0);
    const throwingFaultAsher = faultState.ashers[1]!;
    Object.defineProperty(throwingFaultAsher, 'stopRange', {
      get() {
        throw new Error('simulated mid-step event-leak fault');
      },
      enumerable: true,
      configurable: true,
    });
    expect(() =>
      stepSim(faultState, {
        aimX: faultState.ashers[0]!.x,
        aimY: faultState.ashers[0]!.y,
        holdFire: true,
        throttleTier: 1,
      }),
    ).toThrow('simulated mid-step event-leak fault');
    // Confirm the turret actually fired (pushing a 'shot' event into stepEventsScratch) before the throw
    expect(faultState.turret.shotsFired).toBeGreaterThan(0);

    const cleanIdleState = buildScenarioState(99403, 1, 0);
    const nextEvents = stepSim(cleanIdleState, {
      aimX: TURRET_X,
      aimY: 220,
      holdFire: false,
      throttleTier: 1,
    });
    expect(nextEvents).toEqual([]);
  });
});
