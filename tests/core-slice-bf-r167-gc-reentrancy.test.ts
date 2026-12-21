import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { ASHLINGS } from '../src/data/enemies.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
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

const FULL_CARD_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);
const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]!).id;
const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
const DEFAULT_TURRET_DEF = TURRET_BY_ID.ridgebreaker ?? Object.values(TURRET_BY_ID)[0]!;
const CINDER_TURRET_DEF = TURRET_BY_ID.cinderlob;
const CINDER_STATS = CINDER_TURRET_DEF.stats;
const KILN_27_CARD = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!;
const CONTAGION_45_CARD = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!;
const KILN_27_EFF = KILN_27_CARD.ruleHook.effects.find(
  (e): e is Extract<(typeof KILN_27_CARD.ruleHook.effects)[number], { readonly kind: 'kiln_draft_bellows_tide' }> =>
    e.kind === 'kiln_draft_bellows_tide',
)!;

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BF Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function buildCombinedScenarioState(
  seed: number,
  opts: {
    movingAsherCount: number;
    stationarySpitterCount: number;
    bossCount: number;
    enableScorchBurn: boolean;
    burnZoneCount: number;
  },
): SimState {
  const adapted = turretDefToCreateSimOptions(
    opts.enableScorchBurn ? CINDER_TURRET_DEF : DEFAULT_TURRET_DEF,
  );
  const state = createSimState(seed, {
    ...adapted,
    maxHp: 1_000_000,
    enableUpgrades: false,
    upgradeCards: FULL_CARD_POOL,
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

  if (opts.enableScorchBurn) {
    expect(applyUpgradeCard(state, CONTAGION_45_CARD.id, FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, KILN_27_CARD.id, FULL_CARD_POOL)).toBe(true);
  }

  const roadW = ROAD_RIGHT - ROAD_LEFT;
  const stopRange = SPITTER_SPEC.stopRange ?? 240;
  const spitterY = state.world.defenseLineY - stopRange;
  const scorchTicks = Math.max(120, Math.round(KILN_27_EFF.burnDurationSec * TICK_RATE) * 10);
  let nextId = 1000;

  for (let b = 0; b < opts.bossCount; b += 1) {
    const def = TIDEBRINGER_DEFS[b % TIDEBRINGER_DEFS.length]!;
    const p1 = def.phases[0]!;
    const bossY =
      opts.stationarySpitterCount > 0 ? spitterY - 42 - (b % 2) * 28 : 220 + (b % 2) * 70;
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
      x: ROAD_LEFT + roadW * ((b + 1) / (opts.bossCount + 1)),
      y: bossY,
      vx: 0,
      vy: p1.speed,
      speed: p1.speed,
      radius: def.bodyRadius,
      hp: Math.max(def.baseHp, 1_000_000),
      maxHp: Math.max(def.baseHp, 1_000_000),
      shield: 0,
      maxShield: 0,
      hardness: p1.armorHardness,
      armor: p1.armorHardness,
      kbResist: p1.knockbackResist,
      contactDamage: def.contactDamage,
      reward: def.reward,
      hitFlashMs: 0,
      ...(opts.enableScorchBurn
        ? {
            scorchBurnTicksLeft: scorchTicks,
            scorchBurnDps: KILN_27_EFF.burnDps,
            scorchBurnArmorShred: KILN_27_EFF.burnArmorShred,
          }
        : {}),
    };
    state.ashers.push(boss);
  }

  for (let s = 0; s < opts.stationarySpitterCount; s += 1) {
    const spitter: Asher = {
      id: nextId++,
      kind: SPITTER_SPEC.id,
      name: SPITTER_SPEC.name,
      archetype: SPITTER_SPEC.archetype,
      isBoss: false,
      formIndex: 0,
      x: ROAD_LEFT + 32 + ((roadW - 64) * (s + 0.5)) / Math.max(1, opts.stationarySpitterCount),
      y: spitterY,
      vx: 0,
      vy: 0,
      speed: SPITTER_SPEC.speed,
      stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
      radius: SPITTER_SPEC.radius,
      hp: Math.max(SPITTER_SPEC.maxHp, 500_000),
      maxHp: Math.max(SPITTER_SPEC.maxHp, 500_000),
      shield: 0,
      maxShield: 0,
      hardness: SPITTER_SPEC.hardness ?? 0,
      armor: SPITTER_SPEC.armor ?? 0,
      kbResist: SPITTER_SPEC.kbResist ?? 0,
      contactDamage: SPITTER_SPEC.contactDamage,
      reward: SPITTER_SPEC.reward,
      hitFlashMs: 0,
      ...(opts.enableScorchBurn
        ? {
            scorchBurnTicksLeft: scorchTicks,
            scorchBurnDps: KILN_27_EFF.burnDps,
            scorchBurnArmorShred: KILN_27_EFF.burnArmorShred,
          }
        : {}),
    };
    state.ashers.push(spitter);
  }

  for (let i = 0; i < opts.movingAsherCount; i += 1) {
    const col = i % 14;
    const row = Math.floor(i / 14);
    const baseY = opts.stationarySpitterCount > 0 ? spitterY - 190 + row * 24 : 110 + row * 26;
    const asher: Asher = {
      id: nextId++,
      kind: DEFAULT_ASHER_SPEC.id,
      name: DEFAULT_ASHER_SPEC.name,
      archetype: DEFAULT_ASHER_SPEC.archetype,
      isBoss: false,
      formIndex: 0,
      x: ROAD_LEFT + 22 + ((roadW - 44) * col) / 13,
      y: baseY,
      vx: 0,
      vy: DEFAULT_ASHER_SPEC.speed,
      speed: DEFAULT_ASHER_SPEC.speed,
      radius: DEFAULT_ASHER_SPEC.radius,
      hp: Math.max(DEFAULT_ASHER_SPEC.maxHp, 500_000),
      maxHp: Math.max(DEFAULT_ASHER_SPEC.maxHp, 500_000),
      shield: 0,
      maxShield: 0,
      hardness: DEFAULT_ASHER_SPEC.hardness ?? 0,
      armor: 15,
      kbResist: DEFAULT_ASHER_SPEC.kbResist ?? 0,
      contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
      reward: DEFAULT_ASHER_SPEC.reward,
      hitFlashMs: 0,
      ...(opts.enableScorchBurn
        ? {
            scorchBurnTicksLeft: scorchTicks,
            scorchBurnDps: KILN_27_EFF.burnDps,
            scorchBurnArmorShred: KILN_27_EFF.burnArmorShred,
          }
        : {}),
    };
    state.ashers.push(asher);
  }

  for (let z = 0; z < opts.burnZoneCount; z += 1) {
    const zCol = z % 4;
    const zRow = Math.floor(z / 4);
    state.burnZones.push({
      id: nextId++,
      x: ROAD_LEFT + roadW * ((zCol + 0.5) / 4),
      y: 170 + zRow * 150,
      radius: 135,
      dps: CINDER_STATS.burnDps * (1 + z * 0.03),
      armorShred: CINDER_STATS.armorShred,
      remainingTicks: 999_999,
      maxTicks: 999_999,
      createdAtTick: state.tick,
    });
  }

  state.nextEntityId = nextId;
  return state;
}

describe('Core Slice BF: R167-1 residual DoT & stationary+Boss GC + R167-4 stepEventsScratch re-entrancy', () => {
  it('BF-1: eliminates hot-tick heap allocations for scorchBurn DoT, 8 active BurnZones, and 140+10+4 stationary-spitter + Boss separation with zero GC wraparound', () => {
    const simEntryPath = resolve(process.cwd(), 'src/sim/index.ts');
    const tidebringersPath = resolve(process.cwd(), 'src/data/tidebringers.ts');
    const enemiesPath = resolve(process.cwd(), 'src/data/enemies.ts');
    const turretsPath = resolve(process.cwd(), 'src/data/turrets.ts');
    const cardsExpPath = resolve(process.cwd(), 'src/data/cardsExpansion.ts');

    const runScenarioBench = (mode: 'scorch' | 'burn' | 'stat') => {
      const childScript = `
      import { pathToFileURL } from 'node:url';
      import { PerformanceObserver, performance } from 'node:perf_hooks';
      const { TIDEBRINGER_BY_ID } = await import(pathToFileURL(${JSON.stringify(tidebringersPath)}).href);
      const { ASHLINGS } = await import(pathToFileURL(${JSON.stringify(enemiesPath)}).href);
      const { TURRET_BY_ID } = await import(pathToFileURL(${JSON.stringify(turretsPath)}).href);
      const {
        ALL_UPGRADE_CARDS,
        BATCH3B_CARD_BY_ID,
        BATCH4A1_CARD_BY_ID,
        BATCH4A1_EXPANSION_CARDS,
        BATCH4B1_EXPANSION_CARDS,
        BATCH4B2_EXPANSION_CARDS,
      } = await import(pathToFileURL(${JSON.stringify(cardsExpPath)}).href);
      const {
        DEFAULT_ASHER_SPEC,
        ROAD_LEFT,
        ROAD_RIGHT,
        TURRET_X,
        applyUpgradeCard,
        createSimState,
        makeDataAsherSpec,
        stepSim,
        turretDefToCreateSimOptions,
      } = await import(pathToFileURL(${JSON.stringify(simEntryPath)}).href);

      const observedGcStarts = [];
      const gcObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          observedGcStarts.push(entry.startTime);
        }
      });
      gcObserver.observe({ entryTypes: ['gc'] });

      const FULL_POOL = [
        ...ALL_UPGRADE_CARDS,
        ...BATCH4A1_EXPANSION_CARDS,
        ...BATCH4B1_EXPANSION_CARDS,
        ...BATCH4B2_EXPANSION_CARDS,
      ];
      const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);
      const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]).id;
      const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
      const CINDER_STATS = TURRET_BY_ID.cinderlob.stats;
      const KILN_CARD = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows'];
      const CONTAGION_CARD = BATCH3B_CARD_BY_ID['ballistics-slag-contagion'];
      const KILN_EFF = KILN_CARD.ruleHook.effects.find((e) => e.kind === 'kiln_draft_bellows_tide');
      const INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false };
      const mode = ${JSON.stringify(mode)};
      const opts =
        mode === 'scorch'
          ? { seedOffset: 11, asherCount: 140, stationaryCount: 0, bossCount: 4, enableScorchBurn: true, burnZoneCount: 0 }
          : mode === 'burn'
            ? { seedOffset: 23, asherCount: 140, stationaryCount: 0, bossCount: 4, enableScorchBurn: false, burnZoneCount: 8 }
            : { seedOffset: 37, asherCount: 140, stationaryCount: 10, bossCount: 4, enableScorchBurn: false, burnZoneCount: 0 };

      const adapted = opts.enableScorchBurn
        ? turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob)
        : {};
      const state = createSimState(61001 + opts.seedOffset, {
        ...adapted,
        maxHp: 1_000_000,
        enableUpgrades: false,
        upgradeCards: FULL_POOL,
        tideProvider: (tide) => ({
          tide,
          name: 'BFBench ' + tide,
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

      if (opts.enableScorchBurn) {
        if (!applyUpgradeCard(state, CONTAGION_CARD.id, FULL_POOL)) {
          throw new Error('Failed to apply slag contagion card');
        }
      }

      const roadW = ROAD_RIGHT - ROAD_LEFT;
      const stopRange = SPITTER_SPEC.stopRange ?? 240;
      const spitterY = state.world.defenseLineY - stopRange;
      let id = 1000;

      for (let b = 0; b < opts.bossCount; b += 1) {
        const def = TIDEBRINGER_DEFS[b % TIDEBRINGER_DEFS.length];
        const p1 = def.phases[0];
        const bossY = opts.stationaryCount > 0 ? spitterY - 40 - (b % 2) * 26 : 220 + (b % 2) * 70;
        const bossSpeed = opts.stationaryCount > 0 ? p1.speed : 0.001;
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
          x: ROAD_LEFT + roadW * ((b + 1) / (opts.bossCount + 1)),
          y: bossY,
          vx: 0,
          vy: bossSpeed,
          speed: bossSpeed,
          radius: def.bodyRadius,
          hp: 10_000_000,
          maxHp: 10_000_000,
          shield: 0,
          maxShield: 0,
          hardness: p1.armorHardness,
          armor: p1.armorHardness,
          kbResist: p1.knockbackResist,
          contactDamage: def.contactDamage,
          reward: def.reward,
          hitFlashMs: 0,
          ...(opts.enableScorchBurn
            ? {
                scorchBurnTicksLeft: 999_999,
                scorchBurnDps: KILN_EFF.burnDps,
                scorchBurnArmorShred: KILN_EFF.burnArmorShred,
              }
            : {}),
        });
      }

      for (let s = 0; s < opts.stationaryCount; s += 1) {
        state.ashers.push({
          id: id++,
          kind: SPITTER_SPEC.id,
          name: SPITTER_SPEC.name,
          archetype: SPITTER_SPEC.archetype,
          isBoss: false,
          formIndex: 0,
          x: ROAD_LEFT + 32 + ((roadW - 64) * (s + 0.5)) / Math.max(1, opts.stationaryCount),
          y: spitterY,
          vx: 0,
          vy: 0,
          speed: SPITTER_SPEC.speed,
          stopRange,
          rangedAttackIntervalTicks: 999_999,
          rangedCooldownTicks: 999_999,
          radius: SPITTER_SPEC.radius,
          hp: 10_000_000,
          maxHp: 10_000_000,
          shield: 0,
          maxShield: 0,
          hardness: SPITTER_SPEC.hardness ?? 0,
          armor: SPITTER_SPEC.armor ?? 0,
          kbResist: SPITTER_SPEC.kbResist ?? 0,
          contactDamage: SPITTER_SPEC.contactDamage,
          reward: SPITTER_SPEC.reward,
          hitFlashMs: 0,
        });
      }

      for (let i = 0; i < opts.asherCount; i += 1) {
        const col = i % 14;
        const row = Math.floor(i / 14);
        const baseY = opts.stationaryCount > 0 ? spitterY - 240 + row * 24 : 110 + row * 26;
        state.ashers.push({
          id: id++,
          kind: DEFAULT_ASHER_SPEC.id,
          name: DEFAULT_ASHER_SPEC.name,
          archetype: DEFAULT_ASHER_SPEC.archetype,
          isBoss: false,
          formIndex: 0,
          x: ROAD_LEFT + 20 + ((roadW - 40) * col) / 13,
          y: baseY,
          vx: 0,
          vy: 12,
          speed: 12,
          radius: DEFAULT_ASHER_SPEC.radius,
          hp: 10_000_000,
          maxHp: 10_000_000,
          shield: 0,
          maxShield: 0,
          hardness: 0,
          armor: 15,
          kbResist: 0,
          contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
          reward: DEFAULT_ASHER_SPEC.reward,
          hitFlashMs: 0,
          ...(opts.enableScorchBurn
            ? {
                scorchBurnTicksLeft: 999_999,
                scorchBurnDps: KILN_EFF.burnDps,
                scorchBurnArmorShred: KILN_EFF.burnArmorShred,
              }
            : {}),
        });
      }

      for (let z = 0; z < opts.burnZoneCount; z += 1) {
        const zCol = z % 4;
        const zRow = Math.floor(z / 4);
        state.burnZones.push({
          id: id++,
          x: ROAD_LEFT + roadW * ((zCol + 0.5) / 4),
          y: 170 + zRow * 150,
          radius: 135,
          dps: CINDER_STATS.burnDps * (1 + z * 0.03),
          armorShred: CINDER_STATS.armorShred,
          remainingTicks: 999_999,
          maxTicks: 999_999,
          createdAtTick: state.tick,
        });
      }
      state.nextEntityId = id;

      const origX = Float64Array.from(state.ashers, (a) => a.x);
      const origY = Float64Array.from(state.ashers, (a) => a.y);
      const origVy = Float64Array.from(state.ashers, (a) => a.vy);
      const resetState = () => {
        const arr = state.ashers;
        for (let i = 0; i < arr.length; i += 1) {
          const a = arr[i];
          a.x = origX[i];
          a.y = origY[i];
          a.vy = origVy[i];
          a.vx = 0;
          a.hp = a.maxHp;
          if (a.isBoss) {
            a.summonCooldownTicks = 999_999;
            a.pressureCooldownTicks = 999_999;
          }
          if (opts.enableScorchBurn) {
            a.scorchBurnTicksLeft = 999_999;
          }
        }
        for (let z = 0; z < state.burnZones.length; z += 1) {
          state.burnZones[z].remainingTicks = 999_999;
        }
      };

      const warmupTicks = 5000;
      const measureTicks = 500;
      for (let t = 0; t < warmupTicks; t += 1) {
        if (t > 0 && t % 60 === 0) resetState();
        stepSim(state, INPUT);
      }
      resetState();

      let totalEvents = 0;
      let maxStatDisp = 0;
      globalThis.gc();
      globalThis.gc();
      const memBefore = process.memoryUsage().heapUsed;
      const winStart = performance.now();
      for (let t = 0; t < measureTicks; t += 1) {
        if (t > 0 && t % 60 === 0) resetState();
        const evs = stepSim(state, INPUT);
        totalEvents += evs.length;
      }
      const winEnd = performance.now();
      const memAfter = process.memoryUsage().heapUsed;

      let damageDealt = 0;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i];
        damageDealt += a.maxHp - a.hp;
        if (!a.isBoss && a.stopRange !== undefined) {
          const dx = Math.abs(a.x - origX[i]);
          if (dx > maxStatDisp) maxStatDisp = dx;
        }
      }

      // Self-check: verify PerformanceObserver catches synthetic Scavenge churn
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
        bytesPerTick: (memAfter - memBefore) / measureTicks,
        eventsPerTick: totalEvents / measureTicks,
        damageDealt,
        maxStatDisp,
        gcInWin: countGcInWindow(winStart, winEnd),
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
      return JSON.parse(jsonLine) as {
        bytesPerTick: number;
        eventsPerTick: number;
        damageDealt: number;
        maxStatDisp: number;
        gcInWin: number;
        scavengeProbeGcCount: number;
      };
    };

    const scorchDot = runScenarioBench('scorch');
    const burnZones = runScenarioBench('burn');
    const statBossSep = runScenarioBench('stat');
    const summary = JSON.stringify({ scorchDot, burnZones, statBossSep });

    // Confirm PerformanceObserver catches synthetic Scavenge churn in each isolated process
    expect(scorchDot.scavengeProbeGcCount, summary).toBeGreaterThan(0);
    expect(burnZones.scavengeProbeGcCount, summary).toBeGreaterThan(0);
    expect(statBossSep.scavengeProbeGcCount, summary).toBeGreaterThan(0);

    // Verify all 3 workloads exercised their hot paths cleanly with zero event noise
    expect(scorchDot.eventsPerTick, summary).toBe(0);
    expect(scorchDot.damageDealt, summary).toBeGreaterThan(0);
    expect(burnZones.eventsPerTick, summary).toBe(0);
    expect(burnZones.damageDealt, summary).toBeGreaterThan(0);
    expect(statBossSep.eventsPerTick, summary).toBe(0);
    expect(statBossSep.maxStatDisp, summary).toBeGreaterThan(0);

    // Zero mid-window GC wraparound and non-negative heap delta
    expect(scorchDot.gcInWin, summary).toBe(0);
    expect(burnZones.gcInWin, summary).toBe(0);
    expect(statBossSep.gcInWin, summary).toBe(0);
    expect(scorchDot.bytesPerTick, summary).toBeGreaterThanOrEqual(0);
    expect(burnZones.bytesPerTick, summary).toBeGreaterThanOrEqual(0);
    expect(statBossSep.bytesPerTick, summary).toBeGreaterThanOrEqual(0);

    // Strict R167-1 allocation ceilings
    expect(scorchDot.bytesPerTick, summary).toBeLessThan(500);
    expect(burnZones.bytesPerTick, summary).toBeLessThan(500);
    expect(statBossSep.bytesPerTick, summary).toBeLessThan(400);
  }, 120_000);

  it('BF-2: re-entrant stepSim inside custom tideProvider preserves both outer and inner events and recovers cleanly from inner throw', () => {
    const makeCombatClearState = (seed: number, tideProvider: TideProvider): SimState => {
      const adapted = turretDefToCreateSimOptions(DEFAULT_TURRET_DEF);
      const state = createSimState(seed, {
        ...adapted,
        maxHp: 1_000_000,
        totalTides: 5,
        enableUpgrades: false,
        tideProvider,
      });
      state.phase = 'combat';
      state.tide = 1;
      state.tideState.intermissionDurationTicks = 0;
      state.tideState.intermissionTicksLeft = 0;
      state.tideState.pendingSpawns = [];
      state.tideState.totalToSpawn = 0;
      state.tideState.spawnedCount = 0;
      state.ashers = [];
      state.projectiles = [];
      state.turret.fireCooldown = 0;
      return state;
    };

    // Case 2A: Re-entrant inner stepSim fires inside outer tideProvider during outer fire + tide transition
    const innerState = makeCombatClearState(167_201, makeEmptyTideProvider());
    // Keep inner in combat with 1 pending distant spawn so inner emits ONLY 'fire'
    innerState.tideState.pendingSpawns = [
      { spawnAtTick: 999_999, spec: DEFAULT_ASHER_SPEC, laneX: TURRET_X },
    ];
    let innerEvents: readonly SimEvent[] = [];
    const outerProvider: TideProvider = (tide: number): TideConfig => {
      if (tide === 2) {
        innerEvents = stepSim(innerState, {
          aimX: TURRET_X - 80,
          aimY: 220,
          holdFire: true,
          throttleTier: 1,
        });
      }
      return {
        tide,
        name: `Outer Tide ${tide}`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [],
      };
    };

    const outerState = makeCombatClearState(167_202, outerProvider);
    const outerEvents = stepSim(outerState, {
      aimX: TURRET_X + 80,
      aimY: 220,
      holdFire: true,
      throttleTier: 1,
    });

    expect(innerEvents.some((e) => e.type === 'fire')).toBe(true);
    expect(innerState.lastEvents).toBe(innerEvents);

    const outerTypes = outerEvents.map((e) => e.type);
    expect(outerTypes).toContain('fire');
    expect(outerTypes).toContain('tide_clear');
    expect(outerTypes).toContain('tide_start');
    expect(outerEvents.filter((e) => e.type === 'fire')).toHaveLength(1);
    expect(outerState.lastEvents).toBe(outerEvents);

    // Subsequent idle tick on a clean state with a distant pending spawn must emit 0 events (no residue in stepEventsScratch)
    const idleCheckA = buildCombinedScenarioState(167_203, {
      movingAsherCount: 1,
      stationarySpitterCount: 0,
      bossCount: 0,
      enableScorchBurn: false,
      burnZoneCount: 0,
    });
    expect(stepSim(idleCheckA, { aimX: TURRET_X, aimY: 220, holdFire: false })).toEqual([]);

    // Case 2B: Inner re-entrant stepSim throws mid-tick (caught inside outer tideProvider)
    // Outer stepEventsScratch MUST stay intact AND stepEventsScratchInUse MUST reset in outer finally
    const innerThrowState = buildCombinedScenarioState(167_204, {
      movingAsherCount: 2,
      stationarySpitterCount: 0,
      bossCount: 0,
      enableScorchBurn: false,
      burnZoneCount: 0,
    });
    Object.defineProperty(innerThrowState.ashers[1]!, 'stopRange', {
      configurable: true,
      enumerable: true,
      get() {
        throw new Error('simulated inner re-entrant fault');
      },
    });
    let caughtInnerError: unknown = null;
    const outerCatchingProvider: TideProvider = (tide: number): TideConfig => {
      if (tide === 2) {
        try {
          stepSim(innerThrowState, {
            aimX: innerThrowState.ashers[0]!.x,
            aimY: innerThrowState.ashers[0]!.y,
            holdFire: true,
            throttleTier: 1,
          });
        } catch (err) {
          caughtInnerError = err;
        }
      }
      return {
        tide,
        name: `Outer Catch ${tide}`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [],
      };
    };
    const outerCatchState = makeCombatClearState(167_205, outerCatchingProvider);
    const outerCatchEvents = stepSim(outerCatchState, {
      aimX: TURRET_X,
      aimY: 220,
      holdFire: true,
      throttleTier: 1,
    });
    expect(caughtInnerError).toBeInstanceOf(Error);
    expect((caughtInnerError as Error).message).toBe('simulated inner re-entrant fault');
    expect(innerThrowState.turret.shotsFired).toBeGreaterThan(0);

    const outerCatchTypes = outerCatchEvents.map((e) => e.type);
    expect(outerCatchTypes).toContain('fire');
    expect(outerCatchTypes).toContain('tide_clear');
    expect(outerCatchTypes).toContain('tide_start');
    expect(outerCatchEvents.filter((e) => e.type === 'fire')).toHaveLength(1);

    // Case 2C: Inner re-entrant throw propagates all the way out of outer stepSim;
    // both scratch buffer and in-use guard MUST recover cleanly for subsequent ticks.
    const outerPropagatingProvider: TideProvider = (tide: number): TideConfig => {
      if (tide === 2) {
        stepSim(innerThrowState, {
          aimX: innerThrowState.ashers[0]!.x,
          aimY: innerThrowState.ashers[0]!.y,
          holdFire: true,
          throttleTier: 1,
        });
      }
      return {
        tide,
        name: `Outer Propagate ${tide}`,
        isBossTide: false,
        intermissionTicks: 0,
        groups: [],
      };
    };
    const outerPropState = makeCombatClearState(167_206, outerPropagatingProvider);
    expect(() =>
      stepSim(outerPropState, {
        aimX: TURRET_X,
        aimY: 220,
        holdFire: true,
        throttleTier: 1,
      }),
    ).toThrow('simulated inner re-entrant fault');

    const idleCheckAfterProp = buildCombinedScenarioState(167_207, {
      movingAsherCount: 1,
      stationarySpitterCount: 0,
      bossCount: 0,
      enableScorchBurn: false,
      burnZoneCount: 0,
    });
    expect(stepSim(idleCheckAfterProp, { aimX: TURRET_X, aimY: 220, holdFire: false })).toEqual([]);
  });

  it('BF-3: WeakRef zero-retention check after active scorchBurn + BurnZones + stationary-spitter + Boss completion and mid-tick throws', () => {
    const simEntryPath = resolve(process.cwd(), 'src/sim/index.ts');
    const tidebringersPath = resolve(process.cwd(), 'src/data/tidebringers.ts');
    const enemiesPath = resolve(process.cwd(), 'src/data/enemies.ts');
    const turretsPath = resolve(process.cwd(), 'src/data/turrets.ts');
    const cardsExpPath = resolve(process.cwd(), 'src/data/cardsExpansion.ts');

    const gcCheckScript = `
      import { pathToFileURL } from 'node:url';
      const { TIDEBRINGER_BY_ID } = await import(pathToFileURL(${JSON.stringify(tidebringersPath)}).href);
      const { ASHLINGS } = await import(pathToFileURL(${JSON.stringify(enemiesPath)}).href);
      const { TURRET_BY_ID } = await import(pathToFileURL(${JSON.stringify(turretsPath)}).href);
      const {
        ALL_UPGRADE_CARDS,
        BATCH3B_CARD_BY_ID,
        BATCH4A1_CARD_BY_ID,
        BATCH4A1_EXPANSION_CARDS,
        BATCH4B1_EXPANSION_CARDS,
        BATCH4B2_EXPANSION_CARDS,
      } = await import(pathToFileURL(${JSON.stringify(cardsExpPath)}).href);
      const {
        DEFAULT_ASHER_SPEC,
        ROAD_LEFT,
        ROAD_RIGHT,
        TURRET_X,
        applyUpgradeCard,
        createSimState,
        makeDataAsherSpec,
        stepSim,
        turretDefToCreateSimOptions,
      } = await import(pathToFileURL(${JSON.stringify(simEntryPath)}).href);

      const FULL_POOL = [
        ...ALL_UPGRADE_CARDS,
        ...BATCH4A1_EXPANSION_CARDS,
        ...BATCH4B1_EXPANSION_CARDS,
        ...BATCH4B2_EXPANSION_CARDS,
      ];
      const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);
      const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]).id;
      const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
      const CINDER_STATS = TURRET_BY_ID.cinderlob.stats;
      const KILN_CARD = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows'];
      const CONTAGION_CARD = BATCH3B_CARD_BY_ID['ballistics-slag-contagion'];
      const KILN_EFF = KILN_CARD.ruleHook.effects.find((e) => e.kind === 'kiln_draft_bellows_tide');
      const INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false };

      function runEphemeralDotBattle() {
        const state = createSimState(167_301, {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob),
          maxHp: 1_000_000,
          enableUpgrades: false,
          upgradeCards: FULL_POOL,
          tideProvider: (tide) => ({
            tide,
            name: 'BFLeak ' + tide,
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
        if (!applyUpgradeCard(state, CONTAGION_CARD.id, FULL_POOL)) {
          throw new Error('Failed to apply slag contagion card in WeakRef test');
        }
        if (!applyUpgradeCard(state, KILN_CARD.id, FULL_POOL)) {
          throw new Error('Failed to apply kiln draft card in WeakRef test');
        }

        const roadW = ROAD_RIGHT - ROAD_LEFT;
        const stopRange = SPITTER_SPEC.stopRange ?? 240;
        const spitterY = state.world.defenseLineY - stopRange;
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
            y: spitterY - 40 - (b % 2) * 20,
            vx: 0,
            vy: p1.speed,
            speed: p1.speed,
            radius: def.bodyRadius,
            hp: 500_000,
            maxHp: 500_000,
            shield: 0,
            maxShield: 0,
            hardness: p1.armorHardness,
            armor: p1.armorHardness,
            kbResist: p1.knockbackResist,
            contactDamage: def.contactDamage,
            reward: def.reward,
            hitFlashMs: 0,
            scorchBurnTicksLeft: 300,
            scorchBurnDps: KILN_EFF.burnDps,
            scorchBurnArmorShred: KILN_EFF.burnArmorShred,
          };
          state.ashers.push(boss);
          refs.push(new WeakRef(boss));
        }

        for (let s = 0; s < 6; s += 1) {
          const sp = {
            id: id++,
            kind: SPITTER_SPEC.id,
            name: SPITTER_SPEC.name,
            archetype: SPITTER_SPEC.archetype,
            isBoss: false,
            formIndex: 0,
            x: ROAD_LEFT + 36 + ((roadW - 72) * (s + 0.5)) / 6,
            y: spitterY,
            vx: 0,
            vy: 0,
            speed: SPITTER_SPEC.speed,
            stopRange,
            rangedAttackIntervalTicks: 999_999,
            rangedCooldownTicks: 999_999,
            radius: SPITTER_SPEC.radius,
            hp: 500_000,
            maxHp: 500_000,
            shield: 0,
            maxShield: 0,
            hardness: 0,
            armor: 10,
            kbResist: 0,
            contactDamage: SPITTER_SPEC.contactDamage,
            reward: SPITTER_SPEC.reward,
            hitFlashMs: 0,
            scorchBurnTicksLeft: 300,
            scorchBurnDps: KILN_EFF.burnDps,
            scorchBurnArmorShred: KILN_EFF.burnArmorShred,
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
            x: ROAD_LEFT + 24 + ((roadW - 48) * (i % 10)) / 9,
            y: 160 + Math.floor(i / 10) * 32,
            vx: 0,
            vy: 15,
            speed: 15,
            radius: DEFAULT_ASHER_SPEC.radius,
            hp: 500_000,
            maxHp: 500_000,
            shield: 0,
            maxShield: 0,
            hardness: 0,
            armor: 10,
            kbResist: 0,
            contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
            reward: DEFAULT_ASHER_SPEC.reward,
            hitFlashMs: 0,
            scorchBurnTicksLeft: 300,
            scorchBurnDps: KILN_EFF.burnDps,
            scorchBurnArmorShred: KILN_EFF.burnArmorShred,
          };
          state.ashers.push(a);
          refs.push(new WeakRef(a));
        }

        for (let z = 0; z < 8; z += 1) {
          state.burnZones.push({
            id: id++,
            x: ROAD_LEFT + roadW * (((z % 4) + 0.5) / 4),
            y: 200 + Math.floor(z / 4) * 180,
            radius: 140,
            dps: CINDER_STATS.burnDps,
            armorShred: CINDER_STATS.armorShred,
            remainingTicks: 300,
            maxTicks: 300,
            createdAtTick: state.tick,
          });
        }

        for (let t = 0; t < 15; t += 1) {
          stepSim(state, INPUT);
        }

        // Force a mid-tick exception inside stepBurnZones (after scorchBurn deferred decay was populated)
        let caughtThrow = false;
        Object.defineProperty(state.burnZones[0], 'dps', {
          configurable: true,
          get() {
            throw new Error('simulated mid-DoT fault');
          },
        });
        try {
          stepSim(state, INPUT);
        } catch {
          caughtThrow = true;
        }
        if (!caughtThrow) {
          throw new Error('Expected mid-DoT fault to propagate');
        }
        return refs;
      }

      const weakRefs = runEphemeralDotBattle();

      const emptyState = createSimState(167_302, {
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

  it('BF-4: preserves bit-identical determinism across DoT + stationary-spitter + Boss runs and mid-battle JSON round-trip', () => {
    const inputForTick = (t: number, offsetX: number): SimInput => ({
      aimX: TURRET_X + offsetX + Math.sin(t * 0.17) * 85,
      aimY: 220 + (t % 5) * 20,
      holdFire: t % 3 === 0,
      throttleTier: 1,
    });

    const opts = {
      movingAsherCount: 70,
      stationarySpitterCount: 10,
      bossCount: 4,
      enableScorchBurn: true,
      burnZoneCount: 8,
    };

    const refA = buildCombinedScenarioState(167_401, opts);
    const refB = buildCombinedScenarioState(167_402, opts);
    const interA = buildCombinedScenarioState(167_401, opts);
    let interB = buildCombinedScenarioState(167_402, opts);

    const refEventsA: SimEvent[][] = [];
    const refEventsB: SimEvent[][] = [];
    for (let t = 0; t < 70; t += 1) {
      refEventsA.push([...stepSim(refA, inputForTick(t, 0))]);
    }
    for (let t = 0; t < 70; t += 1) {
      refEventsB.push([...stepSim(refB, inputForTick(t, 30))]);
    }

    for (let t = 0; t < 70; t += 1) {
      if (t === 35) {
        interB = JSON.parse(JSON.stringify(interB)) as SimState;
      }
      const evA = stepSim(interA, inputForTick(t, 0));
      const evB = stepSim(interB, inputForTick(t, 30));
      expect(evA).toEqual(refEventsA[t]);
      expect(evB).toEqual(refEventsB[t]);
    }

    expect(hashSimState(interA)).toBe(hashSimState(refA));
    expect(hashSimState(interB)).toBe(hashSimState(refB));
  });

  it('BF-5: preserves tick-1 unshielded DoT hardness parity (BF-R1-1) and out-of-bounds preX guardrail clamping (BF-R1-2)', () => {
    // 5A [BF-R1-1]: Unshielded Ashling taking tick-1 BurnZone DoT must update hardness to baseHardness * 0.75
    const unshieldedSpec =
      ASHLINGS.map((e) => makeDataAsherSpec(e.id, 1)).find(
        (sp) => (sp.hardness ?? 0) > 0 && (sp.maxShield ?? 0) === 0,
      ) ?? makeDataAsherSpec(ASHLINGS[0]!.id, 1);
    const sDot = buildCombinedScenarioState(167_501, {
      movingAsherCount: 0,
      stationarySpitterCount: 0,
      bossCount: 0,
      enableScorchBurn: false,
      burnZoneCount: 0,
    });
    const unshieldedHardness = unshieldedSpec.hardness ?? 0;
    expect(unshieldedHardness).toBeGreaterThan(0);
    const dotTarget: Asher = {
      id: 9001,
      kind: unshieldedSpec.id,
      name: unshieldedSpec.name,
      archetype: unshieldedSpec.archetype,
      isBoss: false,
      formIndex: 0,
      x: TURRET_X,
      y: 300,
      vx: 0,
      vy: 0,
      speed: 0,
      radius: unshieldedSpec.radius,
      hp: Math.max(unshieldedSpec.maxHp, 500),
      maxHp: Math.max(unshieldedSpec.maxHp, 500),
      shield: 0,
      maxShield: 0,
      hardness: unshieldedHardness,
      baseHardness: unshieldedHardness,
      armor: unshieldedSpec.armor ?? 0,
      kbResist: unshieldedSpec.kbResist ?? 0,
      contactDamage: unshieldedSpec.contactDamage,
      reward: unshieldedSpec.reward,
      hitFlashMs: 0,
    };
    sDot.ashers.push(dotTarget);
    sDot.burnZones.push({
      id: 9002,
      x: TURRET_X,
      y: 300,
      radius: 80,
      dps: 30,
      armorShred: 0,
      remainingTicks: 60,
      maxTicks: 60,
      createdAtTick: sDot.tick,
    });
    stepSim(sDot, { aimX: TURRET_X, aimY: 220, holdFire: false });
    expect(dotTarget.hardness).toBeCloseTo(unshieldedHardness * 0.75, 6);

    // 5B [BF-R1-2]: Stationary spitter starting beyond roadRight - r (so minX > maxX in clampMoverX)
    // pushed inward by an approaching Boss must clamp strictly inside [ROAD_LEFT + r, ROAD_RIGHT - r]
    const sClamp = buildCombinedScenarioState(167_502, {
      movingAsherCount: 0,
      stationarySpitterCount: 0,
      bossCount: 0,
      enableScorchBurn: false,
      burnZoneCount: 0,
    });
    const stopRange = SPITTER_SPEC.stopRange ?? 240;
    const spitterY = sClamp.world.defenseLineY - stopRange;
    const spitterR = SPITTER_SPEC.radius;
    const roadMaxX = ROAD_RIGHT - spitterR;
    const roadMinX = ROAD_LEFT + spitterR;
    const bossDef = TIDEBRINGER_DEFS[0]!;
    const p1 = bossDef.phases[0]!;

    const oobSpitterRight: Asher = {
      id: 9101,
      kind: SPITTER_SPEC.id,
      name: SPITTER_SPEC.name,
      archetype: SPITTER_SPEC.archetype,
      isBoss: false,
      formIndex: 0,
      x: roadMaxX + 10,
      y: spitterY,
      vx: 0,
      vy: 0,
      speed: SPITTER_SPEC.speed,
      stopRange,
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
      radius: spitterR,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      hardness: SPITTER_SPEC.hardness ?? 0,
      armor: SPITTER_SPEC.armor ?? 0,
      kbResist: SPITTER_SPEC.kbResist ?? 0,
      contactDamage: SPITTER_SPEC.contactDamage,
      reward: SPITTER_SPEC.reward,
      hitFlashMs: 0,
    };
    const rightBoss: Asher = {
      id: 9102,
      kind: bossDef.id,
      name: bossDef.name,
      archetype: 'armored',
      isBoss: true,
      tidebringerId: bossDef.id,
      formIndex: 1,
      entranceComplete: true,
      phase1SummonTriggered: true,
      summonCooldownTicks: 999_999,
      pressureCooldownTicks: 999_999,
      x: roadMaxX + 15,
      y: spitterY - 20,
      vx: 0,
      vy: p1.speed,
      speed: p1.speed,
      radius: bossDef.bodyRadius,
      hp: 1_000_000,
      maxHp: 1_000_000,
      shield: 0,
      maxShield: 0,
      hardness: p1.armorHardness,
      armor: p1.armorHardness,
      kbResist: p1.knockbackResist,
      contactDamage: bossDef.contactDamage,
      reward: bossDef.reward,
      hitFlashMs: 0,
    };
    sClamp.ashers.push(oobSpitterRight, rightBoss);
    stepSim(sClamp, { aimX: TURRET_X, aimY: 220, holdFire: false });
    expect(oobSpitterRight.x).toBeLessThanOrEqual(roadMaxX + 1e-6);
    expect(oobSpitterRight.x).toBeGreaterThanOrEqual(roadMinX - 1e-6);
  });
});
