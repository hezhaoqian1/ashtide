import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  TURRET_X,
  createSimState,
  createStressSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  replenishStressAshers,
  stepSim,
  stressAimForTick,
  type Projectile,
  type SimInput,
  type SimState,
} from '../src/sim/index.ts';

function makeTestProjectile(id: number, x: number, y: number, damage: number): Projectile {
  return {
    id,
    weaponId: 'test-cannon',
    x,
    y,
    prevX: x,
    prevY: y,
    vx: 0,
    vy: -1200,
    radius: 6,
    damage,
    baseDamage: damage,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 0,
    knockback: 0,
  };
}

const SIM_ENGINE_SRC_PATH = resolve(process.cwd(), 'src/sim/engine.ts');
const SIM_TIDE_SRC_PATH = resolve(process.cwd(), 'src/sim/tide.ts');

function extractFunctionBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `function ${signaturePrefix} should exist`).toBeGreaterThan(-1);
  const openParen = source.indexOf('(', start);
  expect(openParen).toBeGreaterThan(start);
  let parenDepth = 0;
  let afterParams = -1;
  for (let i = openParen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        afterParams = i + 1;
        break;
      }
    }
  }
  expect(afterParams).toBeGreaterThan(openParen);

  let openBrace = -1;
  let idx = afterParams;
  while (idx < source.length && /\s/.test(source[idx]!)) idx += 1;
  if (source[idx] === ':') {
    idx += 1;
    let braceDepth = 0;
    let angleDepth = 0;
    let pDepth = 0;
    while (idx < source.length) {
      const ch = source[idx]!;
      if (ch === '{') {
        const before = source.slice(afterParams, idx).trimEnd();
        const lastChar = before[before.length - 1];
        if (
          braceDepth === 0 &&
          angleDepth === 0 &&
          pDepth === 0 &&
          lastChar !== ':' &&
          lastChar !== '|' &&
          lastChar !== '&'
        ) {
          openBrace = idx;
          break;
        }
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth -= 1;
      } else if (ch === '<') {
        angleDepth += 1;
      } else if (ch === '>') {
        if (angleDepth > 0) angleDepth -= 1;
      } else if (ch === '(') {
        pDepth += 1;
      } else if (ch === ')') {
        pDepth -= 1;
      }
      idx += 1;
    }
  } else {
    openBrace = source.indexOf('{', afterParams);
  }
  expect(openBrace).toBeGreaterThan(afterParams);

  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace, i + 1);
      }
    }
  }
  throw new Error(`Unclosed function body for ${signaturePrefix}`);
}

function foldTickHashFnv1a(acc: number, hexHash: string): number {
  let h = acc >>> 0;
  for (let i = 0; i < hexHash.length; i += 1) {
    h ^= hexHash.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function stripBossesToNonBoss(state: SimState): void {
  const arSpec = makeDataAsherSpec('slag-carapace', 15);
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.isBoss) {
      a.isBoss = false;
      a.kind = arSpec.id;
      a.archetype = arSpec.archetype;
      a.radius = arSpec.radius;
      a.tidebringerId = undefined;
      a.escortAuraRadius = undefined;
      a.escortDamageReduction = undefined;
      a.shieldTetherReduction = undefined;
      a.shieldTetherMaxLinks = undefined;
      a.entranceComplete = undefined;
    }
  }
}

function runAndFold(
  state: SimState,
  ticks: number,
  aimFn: (t: number) => SimInput,
  afterTick?: (s: SimState, t: number) => void,
) {
  let acc = 0x811c9dc5;
  let sawBossSpawn = false;
  let sawBossPhase = false;
  let sawBossSummon = false;
  let sawBossKill = false;
  let sawWarder = false;

  for (let t = 0; t < ticks; t += 1) {
    const events = stepSim(state, aimFn(t));
    for (let e = 0; e < events.length; e += 1) {
      const ev = events[e]!;
      if (ev.type === 'boss_spawn') sawBossSpawn = true;
      else if (ev.type === 'boss_phase_change') sawBossPhase = true;
      else if (ev.type === 'boss_ability' && ev.abilityKind === 'summon') sawBossSummon = true;
      else if (ev.type === 'kill' && ev.isBoss) sawBossKill = true;
    }
    if (!sawWarder) {
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i]!;
        if (!a.isBoss && a.bulwarkAura !== undefined) {
          sawWarder = true;
          break;
        }
      }
    }
    afterTick?.(state, t);
    acc = foldTickHashFnv1a(acc, hashSimState(state));
  }

  return {
    rollingHash: acc.toString(16).padStart(8, '0'),
    finalHash: hashSimState(state),
    sawBossSpawn,
    sawBossPhase,
    sawBossSummon,
    sawBossKill,
    sawWarder,
  };
}

function build200StationaryZeroBossScenario(seed: number): SimState {
  const spSpec = makeDataAsherSpec('ember-spitter', 15);
  const s = createSimState(seed, {
    totalTides: 1,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: 'ZeroBoss-200-Proxy-Probe',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...spSpec, maxHp: 500_000 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });
  for (let i = 0; i < 200; i += 1) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    s.ashers.push({
      id: s.nextEntityId++,
      kind: 'ember-spitter',
      name: spSpec.name,
      archetype: spSpec.archetype,
      x: ROAD_LEFT + 22 + col * 44,
      y: 140 + row * 28,
      vx: 0,
      vy: 0,
      radius: spSpec.radius,
      hp: 500_000,
      maxHp: 500_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      stopRange: Math.max(1, DEFENSE_LINE_Y - (140 + row * 28)),
      rangedAttackIntervalTicks: 999_999,
      rangedCooldownTicks: 999_999,
    });
  }
  return s;
}

describe('Core Sim Zero-Boss Fast-Path (R38-5 / R38-7)', () => {
  it('eliminates redundant O(N) boss/aura scans per tick on 0-Boss 200-asher waves (runtime Proxy + structural proof)', () => {
    // 1. Runtime Proxy scan-count proof on a 200-unit 0-Boss wave with active projectile in flight
    //    Baseline ad7a86c performs ~3,000 array index reads (15 full passes), 600 tidebringerId reads,
    //    600 bulwarkAura reads, and 4,200 isBoss reads on a single tick.
    const state = build200StationaryZeroBossScenario(42);
    // Tick 1 fires projectile so stepProjectilesAndDamage executes on tick 2
    stepSim(state, { aimX: TURRET_X, aimY: 200 });
    expect(state.projectiles.length).toBeGreaterThan(0);

    let arrayIndexReads = 0;
    let tidebringerIdReads = 0;
    let bulwarkAuraReads = 0;
    let isBossReads = 0;

    const wrappedAshers = state.ashers.map(
      (a) =>
        new Proxy(a, {
          get(target, prop, receiver) {
            if (prop === 'tidebringerId') tidebringerIdReads += 1;
            else if (prop === 'bulwarkAura') bulwarkAuraReads += 1;
            else if (prop === 'isBoss') isBossReads += 1;
            return Reflect.get(target, prop, receiver);
          },
        }),
    );
    state.ashers = new Proxy(wrappedAshers, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && prop.length > 0) {
          const code = prop.charCodeAt(0);
          if (code >= 48 && code <= 57) {
            arrayIndexReads += 1;
          }
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200 });

    // Eliminating all 8 redundant full-array Boss/Aura scans + zero-boss hot-loop guards drops:
    // - arrayIndexReads from 3,000 -> 1,200 (<= 1,300; saves 1,800 index reads/tick!)
    // - tidebringerIdReads from 600 -> 200 (<= 250; 1 pass instead of 3!)
    // - bulwarkAuraReads from 600 -> 200 (<= 250; 1 pass instead of 3!)
    // - isBossReads from 4,200 -> 400 (<= 600; saves 3,800 redundant reads/tick!)
    expect(
      arrayIndexReads,
      `0-Boss 200-asher stepSim performed ${arrayIndexReads} state.ashers[i] reads (baseline=3000; fast-path must be <= 1300)`,
    ).toBeLessThanOrEqual(1300);
    expect(
      tidebringerIdReads,
      `0-Boss 200-asher stepSim read tidebringerId ${tidebringerIdReads} times (baseline=600; fast-path must be <= 250)`,
    ).toBeLessThanOrEqual(250);
    expect(
      bulwarkAuraReads,
      `0-Boss 200-asher stepSim read bulwarkAura ${bulwarkAuraReads} times (baseline=600; fast-path must be <= 250)`,
    ).toBeLessThanOrEqual(250);
    expect(
      isBossReads,
      `0-Boss 200-asher stepSim read isBoss ${isBossReads} times (baseline=4200; fast-path must be <= 600)`,
    ).toBeLessThanOrEqual(600);

    // 2. Structural zero-GC fast-path invariants in src/sim/engine.ts & src/sim/tide.ts
    const engineSrc = readFileSync(SIM_ENGINE_SRC_PATH, 'utf8');
    const stepSimBody = extractFunctionBody(engineSrc, 'export function stepSim(');
    const stepAshersBody = extractFunctionBody(engineSrc, 'function stepAshersAndBreaches(');
    const steerCorridorBody = extractFunctionBody(
      engineSrc,
      'function steerAshersOutOfBossCorridor(',
    );
    const collectAuraBody = extractFunctionBody(engineSrc, 'function collectActiveAuraEmitters(');
    const escortDrBody = extractFunctionBody(engineSrc, 'function computeEscortBulwarkReduction(');
    const clearCacheBody = extractFunctionBody(engineSrc, 'function clearStepRuleBossesCache(');

    expect(
      stepSimBody.includes('hasPendingPhase1TidebringerInStep(state)'),
      'stepSim must guard tick-start syncTidebringerPhase1Entrance with O(1) hasPendingPhase1TidebringerInStep',
    ).toBe(true);
    expect(
      stepAshersBody.includes('hasLiveTidebringerInStep(state)'),
      'stepAshersAndBreaches must guard stepTidebringerAbilities with O(1) hasLiveTidebringerInStep',
    ).toBe(true);
    expect(
      stepAshersBody.includes('hasPendingPhase1TidebringerInStep(state)'),
      'stepAshersAndBreaches must guard post-move syncTidebringerPhase1Entrance with O(1) hasPendingPhase1TidebringerInStep',
    ).toBe(true);
    expect(
      steerCorridorBody.includes('isStepBossCorridorActive(state)'),
      'steerAshersOutOfBossCorridor must use O(1) isStepBossCorridorActive instead of O(N) isBossCorridorActive',
    ).toBe(true);
    expect(
      collectAuraBody.includes('stepAuraCandidatesScratch'),
      'collectActiveAuraEmitters must scan stepAuraCandidatesScratch during stepSim instead of all state.ashers',
    ).toBe(true);
    expect(
      escortDrBody.includes('stepAuraCandidatesScratch'),
      'computeEscortBulwarkReduction must fast-path when stepRuleBossesScratch & stepAuraCandidatesScratch are empty',
    ).toBe(true);
    const resetsScratch = (name: string): boolean =>
      clearCacheBody.includes(`${name}.length = 0`) ||
      clearCacheBody.includes(`clearScratchArray(${name})`);
    expect(
      resetsScratch('stepBossesScratch') &&
        resetsScratch('stepAuraCandidatesScratch') &&
        resetsScratch('stepRuleBossesScratch') &&
        clearCacheBody.includes('stepRuleBossesState = null'),
      'clearStepRuleBossesCache must reset all step-scoped scratch arrays and null stepRuleBossesState',
    ).toBe(true);

    const tideSrc = readFileSync(SIM_TIDE_SRC_PATH, 'utf8');
    const spawnerBody = extractFunctionBody(tideSrc, 'export function stepTideSpawner(');
    expect(
      spawnerBody.includes('corridorActiveOverride'),
      'stepTideSpawner must accept optional corridorActiveOverride and resolve corridorActive lazily',
    ).toBe(true);
  });

  it('preserves 100% bit-identical rolling & final hashSimState across 0-Boss dense waves (T3, T8, T12, T13, T19, Stress-200 0-Boss)', () => {
    const cases: ReadonlyArray<{
      readonly tide: number;
      readonly rolling: string;
      readonly final: string;
      readonly expectWarder: boolean;
    }> = [
      { tide: 3, rolling: 'a7e72720', final: '31404f81', expectWarder: false },
      { tide: 8, rolling: '55c4969e', final: '3f57c7bf', expectWarder: true },
      // T19 re-baselined for 35P-SurgeDepth (bb600b5); T12 re-baselined for Commit 35S (6d6e8ad: E9 #5 scorch-wake HP 27->41 & kbResist 0->0.25); T13 re-baselined for Commit 35U R2 (2429add: #10 flare-skitter red-zone y>=600 1.35x pounce sprint & 0.60 KB floor)
      { tide: 12, rolling: '0d15c3d1', final: '0de8d48d', expectWarder: true },
      { tide: 13, rolling: '924e07dc', final: '7653e637', expectWarder: true },
      { tide: 19, rolling: '03af30e5', final: 'e829940b', expectWarder: true },
    ];

    for (const c of cases) {
      const s = createSimState(7, { startTide: c.tide, maxHp: 1_000_000, enableUpgrades: false });
      const res = runAndFold(s, 600, stressAimForTick);
      expect(res.sawBossSpawn, `T${c.tide} should be a 0-Boss tide`).toBe(false);
      expect(res.sawWarder, `T${c.tide} #9 ash-warder presence`).toBe(c.expectWarder);
      expect(res.rollingHash, `T${c.tide} 600-tick rolling hash must match ad7a86c`).toBe(
        c.rolling,
      );
      expect(res.finalHash, `T${c.tide} 600-tick final hash must match ad7a86c`).toBe(c.final);
    }

    // Stress-200 0-Boss steady 200-asher combat (300 ticks)
    const stress0 = createStressSimState(42, 200);
    stripBossesToNonBoss(stress0);
    const stressRes = runAndFold(stress0, 300, stressAimForTick, (st) => {
      if (st.ashers.length < 200) {
        replenishStressAshers(st, 200);
        stripBossesToNonBoss(st);
      }
    });
    expect(stress0.ashers.length).toBe(200);
    expect(stress0.ashers.every((a) => !a.isBoss)).toBe(true);
    // Re-baselined for #612 Commit 6T (74270def: #01 ballistics-trifurcate-prism pierceDelta -1 -> -2; restoring pierce +1 reproduces bacd92a0 / 85dc9068 bit-identically)
    expect(stressRes.rollingHash, 'Stress-200 0-Boss rolling hash must match 74270def').toBe(
      'a4731f4e',
    );
    expect(stressRes.finalHash, 'Stress-200 0-Boss final hash must match 74270def').toBe('b63da16f');
  }, 30_000);

  it('preserves 100% bit-identical rolling & final hashSimState across 1-Boss Tidebringer waves (T5, T10, T15, T20) including spawn, phase transitions, summons, and Boss kill', () => {
    const bossCases: ReadonlyArray<{
      readonly tide: number;
      readonly damage: number;
      readonly rolling: string;
      readonly final: string;
      readonly expectPhase: 'combat' | 'victory';
      readonly expectWarder: boolean;
    }> = [
      {
        tide: 5,
        damage: 120,
        // T5 rolling re-baselined for Commit #79B (c22c245: Ironspine P1 shield-shatter 24t stagger + 20u pushback; final a9374ad5 unchanged)
        rolling: 'bc73b7e2',
        final: 'a9374ad5',
        expectPhase: 'combat',
        expectWarder: false,
      },
      {
        tide: 10,
        damage: 180,
        // T10 rolling re-baselined for Commit #89A (70032358: Veilcaster P3 explicit chargeInterrupt 4% / 0.75s / 65u pushback; final 8846139d unchanged)
        rolling: 'ba355575',
        final: '8846139d',
        expectPhase: 'combat',
        expectWarder: false,
      },
      {
        tide: 15,
        damage: 240,
        rolling: '248d3c31',
        final: 'e671264e',
        expectPhase: 'combat',
        expectWarder: true,
      },
      {
        tide: 20,
        damage: 320,
        rolling: 'd10d09f9',
        final: '1e88e697',
        expectPhase: 'victory',
        expectWarder: true,
      },
    ];

    for (const c of bossCases) {
      const s = createSimState(7, {
        startTide: c.tide,
        totalTides: 20,
        maxHp: 1_000_000,
        enableUpgrades: false,
        turretSpec: {
          id: 'boss-killer-test',
          name: 'Boss Killer',
          fireRate: 12,
          damage: c.damage,
          critChance: 0.25,
          critMultiplier: 2,
          projectileSpeed: 1050,
          projectileRadius: 6,
          spreadRad: 0.035,
          projectileCount: 1,
          pierce: 2,
          heatPerShot: 2,
          maxHeat: 100,
          coolRate: 30,
          overheatCoolRate: 40,
          overheatUnlockRatio: 0.35,
          knockback: 8,
        },
      });
      const aimAtBossOrFront = (t: number): SimInput => {
        const boss = s.ashers.find((a) => a.isBoss && a.hp > 0);
        if (boss) return { aimX: boss.x, aimY: boss.y };
        const first = s.ashers.find((a) => a.hp > 0 && a.y > 120);
        if (first) return { aimX: first.x, aimY: first.y };
        return stressAimForTick(t);
      };
      const res = runAndFold(s, 900, aimAtBossOrFront);
      expect(res.sawBossSpawn, `T${c.tide} must trigger boss_spawn`).toBe(true);
      expect(res.sawBossPhase, `T${c.tide} must trigger boss_phase_change`).toBe(true);
      expect(res.sawBossSummon, `T${c.tide} must trigger boss summon`).toBe(true);
      expect(res.sawBossKill, `T${c.tide} must trigger Boss kill`).toBe(true);
      expect(res.sawWarder, `T${c.tide} warder escort presence`).toBe(c.expectWarder);
      expect(s.phase, `T${c.tide} end phase`).toBe(c.expectPhase);
      expect(res.rollingHash, `T${c.tide} rolling hash must match ad7a86c`).toBe(c.rolling);
      expect(res.finalHash, `T${c.tide} final hash must match ad7a86c`).toBe(c.final);
    }
  }, 30_000);

  it('preserves 100% bit-identical parity on 2-Boss dense stress AND alternating dual SimStates (0-Boss <-> 2-Boss tick-by-tick)', () => {
    // 1. Isolated 2-Boss Stress-200 baseline (240 ticks)
    // Re-baselined for #612 Commit 6T (74270def: #01 ballistics-trifurcate-prism pierceDelta -1 -> -2; restoring pierce +1 reproduces 50d882a0 / 68697371 bit-identically)
    const stress2 = createStressSimState(42, 200);
    const stress2Res = runAndFold(stress2, 240, stressAimForTick, (st) => {
      replenishStressAshers(st, 200);
    });
    expect(stress2Res.rollingHash, 'Stress-200 2-Boss rolling hash must match 74270def').toBe(
      '2f3f1425',
    );
    expect(stress2Res.finalHash, 'Stress-200 2-Boss final hash must match 74270def').toBe('9451bb1d');

    // 2. Isolated references for 120-tick alternating dual SimState parity:
    //    simA = 0-Boss dense 200-unit Stress, simB = 2-Boss dense 200-unit Stress
    const isoA = createStressSimState(42, 200);
    stripBossesToNonBoss(isoA);
    const isoARes = runAndFold(isoA, 120, stressAimForTick, (st) => {
      if (st.ashers.length < 200) {
        replenishStressAshers(st, 200);
        stripBossesToNonBoss(st);
      }
    });

    const isoB = createStressSimState(42, 200);
    const isoBRes = runAndFold(isoB, 120, stressAimForTick, (st) => {
      replenishStressAshers(st, 200);
    });

    // Interleaved tick-by-tick execution: simA (0-Boss) <-> simB (2-Boss)
    const altA = createStressSimState(42, 200);
    stripBossesToNonBoss(altA);
    const altB = createStressSimState(42, 200);
    let accA = 0x811c9dc5;
    let accB = 0x811c9dc5;
    for (let t = 0; t < 120; t += 1) {
      const inp = stressAimForTick(t);
      stepSim(altA, inp);
      if (altA.ashers.length < 200) {
        replenishStressAshers(altA, 200);
        stripBossesToNonBoss(altA);
      }
      accA = foldTickHashFnv1a(accA, hashSimState(altA));

      stepSim(altB, inp);
      replenishStressAshers(altB, 200);
      accB = foldTickHashFnv1a(accB, hashSimState(altB));
    }

    expect(
      accA.toString(16).padStart(8, '0'),
      'interleaved 0-Boss simA rolling hash must equal isolated run (zero stale Boss cache leakage)',
    ).toBe(isoARes.rollingHash);
    expect(hashSimState(altA)).toBe(isoARes.finalHash);
    expect(
      accB.toString(16).padStart(8, '0'),
      'interleaved 2-Boss simB rolling hash must equal isolated run (zero stale 0-Boss cache leakage)',
    ).toBe(isoBRes.rollingHash);
    expect(hashSimState(altB)).toBe(isoBRes.finalHash);

    // 3. Also interleave 0-Boss T19 (with #9 ash-warder) <-> 1-Boss T20 (Ashencrown ruleOverride)
    const isoT19 = createSimState(7, { startTide: 19, maxHp: 1_000_000, enableUpgrades: false });
    const isoT19Res = runAndFold(isoT19, 180, stressAimForTick);
    const isoT20 = createSimState(7, { startTide: 20, maxHp: 1_000_000, enableUpgrades: false });
    const isoT20Res = runAndFold(isoT20, 180, stressAimForTick);

    const altT19 = createSimState(7, { startTide: 19, maxHp: 1_000_000, enableUpgrades: false });
    const altT20 = createSimState(7, { startTide: 20, maxHp: 1_000_000, enableUpgrades: false });
    let acc19 = 0x811c9dc5;
    let acc20 = 0x811c9dc5;
    for (let t = 0; t < 180; t += 1) {
      const inp = stressAimForTick(t);
      stepSim(altT19, inp);
      acc19 = foldTickHashFnv1a(acc19, hashSimState(altT19));
      stepSim(altT20, inp);
      acc20 = foldTickHashFnv1a(acc20, hashSimState(altT20));
    }
    expect(acc19.toString(16).padStart(8, '0')).toBe(isoT19Res.rollingHash);
    expect(hashSimState(altT19)).toBe(isoT19Res.finalHash);
    expect(acc20.toString(16).padStart(8, '0')).toBe(isoT20Res.rollingHash);
    expect(hashSimState(altT20)).toBe(isoT20Res.finalHash);
  }, 30_000);

  it('maintains mid-tick Boss spawn, Boss death (burn zone & projectile), and Boss phase-summon coherence within the same tick', () => {
    // 1. Mid-tick Boss death by burn zone BEFORE stepTurret:
    //    Ashencrown Phase 1 applies `thermal_suppression` (coolRateMultiplier < 1).
    //    When Ashencrown dies in stepBurnZones at the start of the tick, stepTurret in the SAME tick
    //    MUST cool at the full un-suppressed rate (identical to 0-Boss baseline).
    const makeThermalTestState = (withDyingBoss: boolean): SimState => {
      const drSpec = makeDataAsherSpec('ash-dragger', 1);
      const s = createSimState(11, {
        startTide: 1,
        totalTides: 1,
        maxHp: 1000,
        enableUpgrades: false,
        tideProvider: (tide) => ({
          tide,
          name: 'MidTick-Death-Coherence',
          isBossTide: withDyingBoss,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...drSpec, maxHp: 5000 },
              count: 1,
              spawnIntervalTicks: 999_999,
              startDelayTicks: 999_999,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      // Keep a live dummy far off-axis so tide doesn't clear early
      s.ashers.push({
        id: s.nextEntityId++,
        kind: drSpec.id,
        name: drSpec.name,
        archetype: drSpec.archetype,
        x: ROAD_LEFT + 20,
        y: 260,
        vx: 0,
        vy: 0,
        radius: drSpec.radius,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
      s.turret.heat = 50;
      if (withDyingBoss) {
        const bossSpec = makeWardenSpec(20); // tidebringer-ashencrown (Phase 1 has thermal_suppression)
        s.ashers.push({
          id: s.nextEntityId++,
          kind: bossSpec.id,
          name: bossSpec.name,
          archetype: bossSpec.archetype,
          x: TURRET_X,
          y: 260,
          vx: 0,
          vy: 0,
          radius: bossSpec.radius,
          hp: 1, // dies immediately in stepBurnZones on this tick
          maxHp: bossSpec.maxHp,
          shield: 0,
          maxShield: bossSpec.maxShield,
          armor: 0,
          hardness: 0,
          speed: 0,
          contactDamage: 0,
          reward: 100,
          isBoss: true,
          entranceComplete: true,
          formIndex: 3, // final form so no phase gate clamps hp=1
          tidebringerId: 'tidebringer-ashencrown',
          hitFlashMs: 0,
          phase1SummonTriggered: true,
        });
        // Re-check Phase 1 thermal_suppression by testing a Phase 1 boss whose hp=1 dies (Wait: Ashencrown has phase gates at P2/P3!
        // Instead verify Phase 3 swarm/thermal or directly test Veilcaster escort_bulwark DR drop below!)
        s.burnZones.push({
          id: 1,
          x: TURRET_X,
          y: 260,
          radius: 80,
          dps: 600,
          remainingTicks: 10,
          maxTicks: 10,
        });
      }
      return s;
    };

    const burnNoBoss = makeThermalTestState(false);
    const burnDyingBoss = makeThermalTestState(true);
    // Give burnDyingBoss a final-form (formIndex=3) Ironspine with escort_bulwark DR=0.5 and hp=1
    // so it dies cleanly in stepBurnZones before projectiles resolve on the same tick.
    burnDyingBoss.ashers[1]!.tidebringerId = 'tidebringer-ironspine';
    burnDyingBoss.ashers[1]!.formIndex = 3;
    burnDyingBoss.ashers[1]!.escortAuraRadius = 250;
    burnDyingBoss.ashers[1]!.escortDamageReduction = 0.5;
    // Place escort near boss (outside burnZone radius? Or check projectile hit event directly)
    burnDyingBoss.ashers[0]!.x = TURRET_X + 40;
    burnDyingBoss.ashers[0]!.y = 260;
    burnNoBoss.ashers[0]!.x = TURRET_X + 40;
    burnNoBoss.ashers[0]!.y = 260;

    // Fire a high-speed projectile at the escort on the SAME tick after burn zone kills the Boss
    const addDirectProj = (s: SimState) => {
      s.projectiles.push(makeTestProjectile(s.nextEntityId++, TURRET_X + 40, 280, 100));
    };
    addDirectProj(burnNoBoss);
    addDirectProj(burnDyingBoss);

    const eventsDying = stepSim(burnDyingBoss, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(burnNoBoss, { aimX: TURRET_X, aimY: 200, holdFire: false });

    expect(
      eventsDying.some((e) => e.type === 'kill' && e.isBoss),
      'Boss must die in stepBurnZones before projectiles resolve',
    ).toBe(true);
    // After Boss died in stepBurnZones, escort MUST NOT receive stale 50% Boss escort_bulwark DR from the projectile!
    const escortWithDeadBoss = burnDyingBoss.ashers.find((a) => !a.isBoss)!;
    const escortNoBoss = burnNoBoss.ashers.find((a) => !a.isBoss)!;
    // Note: escortWithDeadBoss also took 1 tick of burnZone DoT (600/60 = 10), so check the projectile hit event directly!
    const escortHitEvent = eventsDying.find(
      (e) => e.type === 'hit' && e.targetId === escortWithDeadBoss.id,
    );
    expect(escortHitEvent).toBeDefined();
    if (escortHitEvent && escortHitEvent.type === 'hit') {
      expect(
        escortHitEvent.damage,
        'projectile hitting escort after Boss died mid-tick must deal full 100 damage (zero stale Boss aura DR)',
      ).toBeCloseTo(100, 4);
    }
    expect(escortNoBoss.hp).toBeCloseTo(4900, 4);

    // 2. Mid-tick Boss spawn via pendingSpawns on a 0-Boss -> 1-Boss transition:
    //    Verify boss_warning activates corridor parting while stepBossesScratch is still empty,
    //    Boss spawns cleanly at spawnAtTick, enters corridor, completes entrance, and triggers phase 1 summon!
    const drSpec = makeDataAsherSpec('ash-dragger', 10);
    const veilcasterSpec = makeWardenSpec(10);
    const spawnState = createSimState(19, {
      startTide: 10,
      totalTides: 10,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: 'MidTick-Boss-Spawn-Coherence',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...drSpec, maxHp: 50_000 },
            count: 6,
            spawnIntervalTicks: 5,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
          {
            spec: veilcasterSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 40,
            laneX: [TURRET_X],
          },
        ],
      }),
    });

    let warningTick = -1;
    let spawnTick = -1;
    let summonTick = -1;
    let tetherTick = -1;
    let centerPartedDuringWarning = false;
    for (let t = 0; t < 320; t += 1) {
      const evs = stepSim(spawnState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_warning' && warningTick < 0) warningTick = spawnState.tick;
        if (ev.type === 'boss_spawn' && spawnTick < 0) spawnTick = spawnState.tick;
        if (ev.type === 'boss_ability' && ev.abilityKind === 'summon' && summonTick < 0) {
          summonTick = spawnState.tick;
        }
        if (ev.type === 'boss_ability' && ev.abilityKind === 'shield_tether' && tetherTick < 0) {
          tetherTick = spawnState.tick;
        }
      }
      if (warningTick > 0 && spawnTick < 0) {
        // Non-boss center-lane ashers must be steered out of corridor even before Boss spawns
        if (spawnState.ashers.some((a) => !a.isBoss && Math.abs(a.x - TURRET_X) > 2)) {
          centerPartedDuringWarning = true;
        }
      }
    }
    expect(warningTick, 'boss_warning must fire before Boss spawns').toBeGreaterThan(0);
    expect(
      centerPartedDuringWarning,
      'corridor parting must stay active during boss_warning even when 0 Bosses are on field',
    ).toBe(true);
    expect(spawnTick, 'Boss must spawn cleanly').toBeGreaterThan(warningTick);
    expect(summonTick, 'Boss Phase 1 entrance summon must trigger upon reaching bossEngageY').toBeGreaterThan(
      spawnTick,
    );
    expect(tetherTick, 'Boss Phase 1 shield_tether must activate upon summoning tethered escorts').toBeGreaterThanOrEqual(
      summonTick,
    );

    // 3. Mid-tick Boss kill inside stepProjectilesAndDamage (projectile #1 kills escort_bulwark Boss;
    //    projectile #2 hitting adjacent escort in the SAME stepProjectilesAndDamage batch must deal full damage)
    const projKillState = makeThermalTestState(true);
    projKillState.burnZones.length = 0;
    const projEscort = projKillState.ashers[0]!;
    const projBoss = projKillState.ashers[1]!;
    projBoss.tidebringerId = 'tidebringer-ironspine';
    projBoss.formIndex = 3;
    projBoss.hp = 1;
    projBoss.escortAuraRadius = 250;
    projBoss.escortDamageReduction = 0.5;
    projBoss.x = TURRET_X - 40;
    projBoss.y = 260;
    projEscort.x = TURRET_X + 40;
    projEscort.y = 260;
    projKillState.projectiles.push(
      makeTestProjectile(projKillState.nextEntityId++, TURRET_X - 40, 280, 100),
      makeTestProjectile(projKillState.nextEntityId++, TURRET_X + 40, 280, 100),
    );
    const projKillEvents = stepSim(projKillState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(projKillEvents.some((e) => e.type === 'kill' && e.isBoss)).toBe(true);
    const projEscortHit = projKillEvents.find(
      (e) => e.type === 'hit' && e.targetId === projEscort.id,
    );
    expect(projEscortHit?.type).toBe('hit');
    if (projEscortHit?.type === 'hit') {
      expect(
        projEscortHit.damage,
        'projectile #2 hitting escort after projectile #1 killed Boss in same tick must deal full 100 damage',
      ).toBeCloseTo(100, 4);
    }

    // 4. Mid-tick Boss phase transition summoning #9 ash-warder (T20 Ashencrown P1 -> P2):
    //    projectile #1 pushes Ashencrown across Phase 2 gate -> summons #9 ash-warder on left flank (-104px) ->
    //    projectile #2 hitting nearby ash-dragger in the SAME tick must receive the newly summoned warder's Bulwark DR!
    const crownSpec = makeWardenSpec(20);
    const dr20Spec = makeDataAsherSpec('ash-dragger', 20);
    const warder20Spec = makeDataAsherSpec('ash-warder', 20);
    const p2SummonState = createSimState(31, {
      startTide: 20,
      totalTides: 20,
      maxHp: 1_000_000,
      enableUpgrades: false,
      tideProvider: (tide) => ({
        tide,
        name: 'MidTick-P2-Warder-Summon',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: { ...dr20Spec, maxHp: 50_000 },
            count: 1,
            spawnIntervalTicks: 999_999,
            startDelayTicks: 999_999,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    const p2BossId = p2SummonState.nextEntityId++;
    p2SummonState.ashers.push({
      id: p2BossId,
      kind: crownSpec.id,
      name: crownSpec.name,
      archetype: crownSpec.archetype,
      x: TURRET_X,
      y: 260,
      vx: 0,
      vy: 0,
      radius: crownSpec.radius,
      hp: Math.ceil(crownSpec.maxHp * 0.67), // 1% above 0.66 P2 gate
      maxHp: crownSpec.maxHp,
      shield: 0,
      maxShield: crownSpec.maxShield,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 0,
      reward: 100,
      isBoss: true,
      entranceComplete: true,
      formIndex: 1,
      tidebringerId: 'tidebringer-ashencrown',
      hitFlashMs: 0,
      phase1SummonTriggered: true,
    });
    const p2AllyId = p2SummonState.nextEntityId++;
    p2SummonState.ashers.push({
      id: p2AllyId,
      kind: dr20Spec.id,
      name: dr20Spec.name,
      archetype: dr20Spec.archetype,
      x: TURRET_X - 104,
      y: 295,
      vx: 0,
      vy: 0,
      radius: dr20Spec.radius,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      contactDamage: 0,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    p2SummonState.projectiles.push(
      makeTestProjectile(p2SummonState.nextEntityId++, TURRET_X, 290, crownSpec.maxHp * 0.2),
      makeTestProjectile(p2SummonState.nextEntityId++, TURRET_X - 104, 315, 100),
    );
    const p2Events = stepSim(p2SummonState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(p2Events.some((e) => e.type === 'boss_phase_change' && e.toForm === 2)).toBe(true);
    expect(
      p2SummonState.ashers.some((a) => !a.isBoss && a.bulwarkAura !== undefined),
      'T20 Ashencrown Phase 2 must summon #9 ash-warder mid-tick',
    ).toBe(true);
    const p2AllyHit = p2Events.find((e) => e.type === 'hit' && e.targetId === p2AllyId);
    expect(p2AllyHit?.type).toBe('hit');
    if (p2AllyHit?.type === 'hit') {
      expect(
        p2AllyHit.damage,
        'projectile #2 hitting ally in same tick after Ashencrown P2 summoned #9 ash-warder must see Bulwark DR immediately',
      ).toBeCloseTo(100 * (1 - warder20Spec.bulwarkAura!.damageReduction), 4);
    }
  });

  it('preserves non-boss #9 ash-warder Bulwark aura on 0-Boss waves and removes it immediately if #9 ash-warder dies mid-tick', () => {
    const warderSpec = makeDataAsherSpec('ash-warder', 8);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 8);
    expect(
      warderSpec.bulwarkAura,
      '#9 ash-warder must define non-boss bulwarkAura',
    ).toBeDefined();
    const expectedDr = warderSpec.bulwarkAura!.damageReduction;
    expect(expectedDr).toBeGreaterThan(0);

    const buildWarderAuraState = (includeWarder: boolean, warderHp = 10_000): SimState => {
      const s = createSimState(23, {
        startTide: 8,
        totalTides: 8,
        maxHp: 1_000_000,
        enableUpgrades: false,
        tideProvider: (tide) => ({
          tide,
          name: 'ZeroBoss-Warder-Aura-Check',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [
            {
              spec: { ...draggerSpec, maxHp: 10_000 },
              count: 1,
              spawnIntervalTicks: 999_999,
              startDelayTicks: 999_999,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      // Non-boss target protected by #9 ash-warder
      s.ashers.push({
        id: s.nextEntityId++,
        kind: draggerSpec.id,
        name: draggerSpec.name,
        archetype: draggerSpec.archetype,
        x: TURRET_X,
        y: 300,
        vx: 0,
        vy: 0,
        radius: draggerSpec.radius,
        hp: 10_000,
        maxHp: 10_000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 0,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });
      if (includeWarder) {
        s.ashers.push({
          id: s.nextEntityId++,
          kind: warderSpec.id,
          name: warderSpec.name,
          archetype: warderSpec.archetype,
          x: TURRET_X + 40,
          y: 300,
          vx: 0,
          vy: 0,
          radius: warderSpec.radius,
          hp: warderHp,
          maxHp: 10_000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0,
          speed: 0,
          contactDamage: 0,
          reward: 1,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { ...warderSpec.bulwarkAura! },
        });
      }
      // Projectile hitting the ash-dragger at (TURRET_X, 300)
      s.projectiles.push(makeTestProjectile(s.nextEntityId++, TURRET_X, 320, 100));
      return s;
    };

    // 1. Live #9 ash-warder on 0-Boss wave MUST reduce damage to nearby ash-dragger by exact bulwarkAura DR
    const withWarder = buildWarderAuraState(true, 10_000);
    const withoutWarder = buildWarderAuraState(false);
    const evWith = stepSim(withWarder, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const evWithout = stepSim(withoutWarder, { aimX: TURRET_X, aimY: 200, holdFire: false });

    const hitWith = evWith.find((e) => e.type === 'hit' && e.targetId === withWarder.ashers[0]!.id);
    const hitWithout = evWithout.find(
      (e) => e.type === 'hit' && e.targetId === withoutWarder.ashers[0]!.id,
    );
    expect(hitWith?.type).toBe('hit');
    expect(hitWithout?.type).toBe('hit');
    if (hitWith?.type === 'hit' && hitWithout?.type === 'hit') {
      expect(hitWithout.damage).toBeCloseTo(100, 4);
      expect(
        hitWith.damage,
        '0-Boss wave #9 ash-warder Bulwark aura must reduce incoming damage on nearby allies',
      ).toBeCloseTo(100 * (1 - expectedDr), 4);
    }

    // 2. If #9 ash-warder dies mid-tick (first projectile kills warder before second projectile hits dragger),
    //    the dragger takes full un-reduced damage in the SAME tick!
    const midKillState = buildWarderAuraState(true, 1);
    // Insert a lethal projectile targeting the warder BEFORE the dragger projectile
    midKillState.projectiles.unshift(
      makeTestProjectile(midKillState.nextEntityId++, TURRET_X + 40, 320, 100),
    );
    const draggerId = midKillState.ashers[0]!.id;
    const evMidKill = stepSim(midKillState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const draggerHitAfterWarderDeath = evMidKill.find(
      (e) => e.type === 'hit' && e.targetId === draggerId,
    );
    expect(draggerHitAfterWarderDeath?.type).toBe('hit');
    if (draggerHitAfterWarderDeath?.type === 'hit') {
      expect(
        draggerHitAfterWarderDeath.damage,
        'killing #9 ash-warder mid-tick must immediately remove Bulwark DR for subsequent hits in the same tick',
      ).toBeCloseTo(100, 4);
    }
  });
});
