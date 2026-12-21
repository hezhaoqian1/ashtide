import { describe, expect, it } from 'vitest';
import { ASHLINGS } from '../src/data/enemies.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { makeWardenSpec } from '../src/sim/tide.ts';
import {
  ASHER_SEPARATION_RATIO,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  stepSim,
  type Asher,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
} from '../src/sim/index.ts';

const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]!).id;
const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
const DRAGGER_SPEC = makeDataAsherSpec('ash-dragger', 10);
const ALL_NON_BOSS_MOVER_SPECS = ASHLINGS.filter((e) => e.archetype !== 'spitter').map((e) =>
  makeDataAsherSpec(e.id, 10),
);
const IRONSPINE_DEF = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
const LIVE_BOSS_TIDES = [5, 10, 15, 20] as const;
const LIVE_BOSS_SPECS = LIVE_BOSS_TIDES.map((tide) => ({
  tide,
  spec: makeWardenSpec(tide),
}));

const CEASE_FIRE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 220,
  holdFire: false,
};

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BN Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(seed: number, tide = 10): SimState {
  const state = createSimState(seed, {
    totalTides: 20,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = tide;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 9999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  state.nextEntityId = 1000;
  return state;
}

function injectSpitter(
  state: SimState,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const stopRange = state.world.defenseLineY - y;
  const maxHp = overrides.maxHp ?? 50_000;
  const spitter: Asher = {
    id,
    kind: SPITTER_SPEC.id,
    name: SPITTER_SPEC.name,
    archetype: 'spitter',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    speed: SPITTER_SPEC.speed,
    stopRange,
    rangedAttackIntervalTicks: 999_999,
    rangedCooldownTicks: 999_999,
    radius: overrides.radius ?? SPITTER_SPEC.radius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: SPITTER_SPEC.hardness ?? 0,
    armor: SPITTER_SPEC.armor ?? 0,
    kbResist: SPITTER_SPEC.kbResist ?? 0,
    contactDamage: SPITTER_SPEC.contactDamage,
    reward: SPITTER_SPEC.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(spitter);
  return spitter;
}

function injectMoverFromSpec(
  state: SimState,
  spec: ReturnType<typeof makeDataAsherSpec>,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const speed = overrides.speed ?? spec.speed;
  const maxHp = overrides.maxHp ?? 50_000;
  const mover: Asher = {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: overrides.vy ?? speed,
    speed,
    radius: overrides.radius ?? spec.radius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: spec.hardness ?? 0,
    armor: spec.armor ?? 0,
    kbResist: spec.kbResist ?? 0,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(mover);
  return mover;
}

function injectBossFromWardenSpec(
  state: SimState,
  tide: number,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const spec = makeWardenSpec(tide);
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const maxHp = overrides.maxHp ?? 200_000;
  const boss: Asher = {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    isBoss: true,
    tidebringerId: spec.tidebringerId,
    formIndex: 1,
    entranceComplete: true,
    phase1SummonTriggered: true,
    summonCooldownTicks: 999_999,
    pressureCooldownTicks: 999_999,
    meleeAttackIntervalTicks: 999_999,
    meleeAttackCooldownTicks: 999_999,
    x,
    y,
    vx: 0,
    vy: overrides.vy ?? 0,
    speed: overrides.speed ?? 0,
    stopRange: overrides.stopRange,
    radius: overrides.radius ?? spec.radius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: spec.hardness ?? 0,
    armor: spec.armor ?? 0,
    kbResist: spec.kbResist ?? 0,
    contactDamage: spec.contactDamage,
    reward: spec.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(boss);
  return boss;
}

function injectStationaryIronspine(
  state: SimState,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const maxHp = overrides.maxHp ?? 200_000;
  const boss: Asher = {
    id,
    kind: IRONSPINE_DEF.id,
    name: IRONSPINE_DEF.name,
    archetype: 'armored',
    isBoss: true,
    tidebringerId: IRONSPINE_DEF.id,
    formIndex: 1,
    entranceComplete: true,
    phase1SummonTriggered: true,
    summonCooldownTicks: 999_999,
    pressureCooldownTicks: 999_999,
    meleeAttackIntervalTicks: 999_999,
    meleeAttackCooldownTicks: 999_999,
    x,
    y,
    vx: 0,
    vy: 0,
    speed: 0,
    radius: overrides.radius ?? IRONSPINE_DEF.bodyRadius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: IRONSPINE_DEF.phases[0]!.armorHardness,
    armor: IRONSPINE_DEF.phases[0]!.armorHardness,
    kbResist: IRONSPINE_DEF.phases[0]!.knockbackResist,
    contactDamage: IRONSPINE_DEF.contactDamage,
    reward: IRONSPINE_DEF.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(boss);
  return boss;
}

function checkBoundsAndMinRatio(state: SimState): {
  oob: number;
  nan: number;
  minRatio: number;
} {
  const { roadLeft, roadRight, defenseLineY } = state.world;
  let oob = 0;
  let nan = 0;
  let minRatio = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp <= 0) continue;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      nan += 1;
      continue;
    }
    if (
      a.x < roadLeft + a.radius - 1e-6 ||
      a.x > roadRight - a.radius + 1e-6 ||
      a.y > defenseLineY + 1e-6
    ) {
      oob += 1;
    }
    for (let j = i + 1; j < state.ashers.length; j += 1) {
      const b = state.ashers[j]!;
      if (b.hp <= 0) continue;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const r = Math.sqrt(dx * dx + dy * dy) / sumR;
      if (r < minRatio) minRatio = r;
    }
  }
  return { oob, nan, minRatio };
}

describe('Core Slice BN — R171-1 [P1]: staggered 2-spitter near-wall cluster deadlock across all 5 mover archetypes', () => {
  it('R171-1a: exact audit repro across all 5 non-boss mover archetypes on both right and left walls never freezes and clears y > 380', () => {
    expect(ALL_NON_BOSS_MOVER_SPECS.length).toBe(5);
    const wR = SPITTER_SPEC.radius;
    const failures: string[] = [];

    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const spec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const ar = spec.radius;
      const uMin = (ar + wR) * ASHER_SEPARATION_RATIO;
      const wallGap = 0.8 * (ar + wR);
      const span = 0.66 * (2 * ar + 2 * wR);

      for (const side of [1, -1] as const) {
        const wX = side > 0 ? ROAD_RIGHT - ar - wallGap : ROAD_LEFT + ar + wallGap;
        const pX = wX - side * span;
        const mX = wX + side * 2;
        const mY = 307 - 0.6 * uMin;

        const state = createArenaState(17110 + si * 2 + (side > 0 ? 0 : 1));
        const w = injectSpitter(state, wX, 325, { id: 1010 });
        const p = injectSpitter(state, pX, 307, { id: 1011 });
        const m = injectMoverFromSpec(state, spec, mX, mY, { id: 1020 });

        let minRatio = Number.POSITIVE_INFINITY;
        let oobTotal = 0;
        let nanTotal = 0;
        let stuckTicks = 0;

        for (let t = 1; t <= 600; t += 1) {
          const prevX = m.x;
          const prevY = m.y;
          stepSim(state, CEASE_FIRE_INPUT);
          const snap = checkBoundsAndMinRatio(state);
          oobTotal += snap.oob;
          nanTotal += snap.nan;
          if (snap.minRatio < minRatio) minRatio = snap.minRatio;
          expect(m.y, `${spec.id} side=${side} t=${t} backward Y`).toBeGreaterThanOrEqual(
            prevY - 1e-9,
          );
          expect(w.y).toBeCloseTo(325, 9);
          expect(p.y).toBeCloseTo(307, 9);
          if (Math.abs(m.x - prevX) < 1e-4 && Math.abs(m.y - prevY) < 1e-4 && m.y < 380) {
            stuckTicks += 1;
          }
        }

        if (nanTotal > 0 || oobTotal > 0 || m.y <= 380 || minRatio < 0.65) {
          failures.push(
            `${spec.id} side=${side}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) stuck=${stuckTicks}/600 minRatio=${minRatio.toFixed(4)} oob=${oobTotal} nan=${nanTotal} Wx=${w.x.toFixed(2)} Px=${p.x.toFixed(2)}`,
          );
        }
      }
    }

    expect(failures, `R171-1a failures:\n${failures.join('\n')}`).toEqual([]);
  });

  it('R171-1b: natural top-of-road (y=150) descent across all 5 mover archetypes and both walls clears staggered 2-spitter cluster cleanly', () => {
    const wR = SPITTER_SPEC.radius;
    const failures: string[] = [];

    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const spec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const ar = spec.radius;
      const wallGap = 0.8 * (ar + wR);
      const span = 0.66 * (2 * ar + 2 * wR);

      for (const side of [1, -1] as const) {
        const wX = side > 0 ? ROAD_RIGHT - ar - wallGap : ROAD_LEFT + ar + wallGap;
        const pX = wX - side * span;
        const startXs = [wX + side * 2, wX, wX - side * span * 0.35] as const;

        for (let xi = 0; xi < startXs.length; xi += 1) {
          const mX = startXs[xi]!;
          const state = createArenaState(171200 + si * 10 + (side > 0 ? 0 : 5) + xi);
          const w = injectSpitter(state, wX, 325, { id: 1010 });
          const p = injectSpitter(state, pX, 307, { id: 1011 });
          const m = injectMoverFromSpec(state, spec, mX, 150, { id: 1020 });

          let minRatio = Number.POSITIVE_INFINITY;
          let oobTotal = 0;
          let nanTotal = 0;
          let earlySpitterShift = false;

          for (let t = 1; t <= 900; t += 1) {
            const prevY = m.y;
            stepSim(state, CEASE_FIRE_INPUT);
            const snap = checkBoundsAndMinRatio(state);
            oobTotal += snap.oob;
            nanTotal += snap.nan;
            if (snap.minRatio < minRatio) minRatio = snap.minRatio;
            if (m.y < prevY - 1e-9) {
              failures.push(`${spec.id} side=${side} xi=${xi} t=${t}: backward Y`);
              break;
            }
            if (m.y < 210 && (Math.abs(w.x - wX) > 1e-6 || Math.abs(p.x - pX) > 1e-6)) {
              earlySpitterShift = true;
            }
            if (m.y > 380) break;
          }

          if (earlySpitterShift || nanTotal > 0 || oobTotal > 0 || m.y <= 380 || minRatio < 0.65) {
            failures.push(
              `${spec.id} side=${side} xi=${xi}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) minRatio=${minRatio.toFixed(4)} earlyShift=${earlySpitterShift} oob=${oobTotal} nan=${nanTotal} Wx=${w.x.toFixed(2)} Px=${p.x.toFixed(2)}`,
            );
          }
        }
      }
    }

    expect(failures, `R171-1b failures:\n${failures.join('\n')}`).toEqual([]);
  });

  it('R171-1c: adversarial sweep across all 5 mover archetypes × both walls × staggered 2-spitter geometries has 0 deadlocks and minRatio >= 0.65', () => {
    const wR = SPITTER_SPEC.radius;
    const wallGapRatios = [0.74, 0.8, 0.88, 0.95] as const;
    const spanRatios = [0.6, 0.66, 0.69] as const;
    const yStaggers = [12, 18, 24] as const;
    const failures: string[] = [];
    let totalCases = 0;

    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const spec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const ar = spec.radius;
      const uMin = (ar + wR) * ASHER_SEPARATION_RATIO;

      for (const side of [1, -1] as const) {
        for (const wgR of wallGapRatios) {
          const wX =
            side > 0
              ? ROAD_RIGHT - ar - wgR * (ar + wR)
              : ROAD_LEFT + ar + wgR * (ar + wR);
          for (const spR of spanRatios) {
            const pX = wX - side * spR * (2 * ar + 2 * wR);
            for (const yStag of yStaggers) {
              totalCases += 1;
              const pY = 325 - yStag;
              const mX = wX + side * 2;
              const mY = pY - 0.6 * uMin;
              const state = createArenaState(1713000 + totalCases);
              const w = injectSpitter(state, wX, 325, { id: 1010 });
              const p = injectSpitter(state, pX, pY, { id: 1011 });
              const m = injectMoverFromSpec(state, spec, mX, mY, { id: 1020 });

              let minRatio = Number.POSITIVE_INFINITY;
              let oobTotal = 0;
              let nanTotal = 0;
              for (let t = 1; t <= 650; t += 1) {
                stepSim(state, CEASE_FIRE_INPUT);
                const snap = checkBoundsAndMinRatio(state);
                oobTotal += snap.oob;
                nanTotal += snap.nan;
                if (snap.minRatio < minRatio) minRatio = snap.minRatio;
                if (m.y > 380) break;
              }
              if (nanTotal > 0 || oobTotal > 0 || m.y <= 380 || minRatio < 0.65) {
                failures.push(
                  `${spec.id} side=${side} wg=${wgR} sp=${spR} dy=${yStag}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) minRatio=${minRatio.toFixed(4)} oob=${oobTotal} nan=${nanTotal} Wx=${w.x.toFixed(2)} Px=${p.x.toFixed(2)}`,
                );
              }
            }
          }
        }
      }
    }

    expect(totalCases).toBe(360);
    expect(failures, `R171-1c sweep failures (${failures.length}/${totalCases}):\n${failures.slice(0, 15).join('\n')}`).toEqual([]);
  });
});

describe('Core Slice BN — R171-2 [P1]: immovable wall blocker (stunned spitter / stationary Boss) skips inward spitter parting', () => {
  it('R171-2a: exact audit repro for stunned spitter & stationary Ironspine on both right and left walls parts P, never moves wallW, and clears cleanly', () => {
    const ar = DRAGGER_SPEC.radius;
    const pR = SPITTER_SPEC.radius;
    const blockers: ReadonlyArray<{
      readonly label: 'stunned-spitter' | 'stationary-boss';
      readonly wR: number;
    }> = [
      { label: 'stunned-spitter', wR: SPITTER_SPEC.radius },
      { label: 'stationary-boss', wR: IRONSPINE_DEF.bodyRadius },
    ];
    const failures: string[] = [];

    for (let bi = 0; bi < blockers.length; bi += 1) {
      const blocker = blockers[bi]!;
      const wR = blocker.wR;
      const uMinW = (ar + wR) * ASHER_SEPARATION_RATIO;
      const wallGap = 0.55 * (ar + wR);

      for (const side of [1, -1] as const) {
        const wX = side > 0 ? ROAD_RIGHT - ar - wallGap : ROAD_LEFT + ar + wallGap;
        const mX = wX + side * 4;
        const mY = 325 - 0.55 * uMinW;
        const pX = mX - side * 0.9 * (ar + pR);
        const pY = mY - 10;

        const state = createArenaState(17140 + bi * 2 + (side > 0 ? 0 : 1));
        const wallW =
          blocker.label === 'stunned-spitter'
            ? injectSpitter(state, wX, 325, { id: 1010, stunTicksLeft: 600 })
            : injectStationaryIronspine(state, wX, 325, { id: 1010 });
        const p = injectSpitter(state, pX, pY, { id: 1011 });
        const m = injectMoverFromSpec(state, DRAGGER_SPEC, mX, mY, { id: 1020 });

        let oobTotal = 0;
        let nanTotal = 0;
        let wallMoved = false;
        let minRatioAllTicks = Number.POSITIVE_INFINITY;
        let minRatioAfterRecovery = Number.POSITIVE_INFINITY;
        let stuckTicks = 0;

        for (let t = 1; t <= 300; t += 1) {
          const prevX = m.x;
          const prevY = m.y;
          stepSim(state, CEASE_FIRE_INPUT);
          const snap = checkBoundsAndMinRatio(state);
          oobTotal += snap.oob;
          nanTotal += snap.nan;
          if (Math.abs(wallW.x - wX) > 1e-9 || Math.abs(wallW.y - 325) > 1e-9) {
            wallMoved = true;
          }
          expect(m.y, `${blocker.label} side=${side} t=${t} backward Y`).toBeGreaterThanOrEqual(
            prevY - 1e-9,
          );
          expect(p.y).toBeCloseTo(pY, 9);
          if (snap.minRatio < minRatioAllTicks) {
            minRatioAllTicks = snap.minRatio;
          }
          if (t >= 90 && snap.minRatio < minRatioAfterRecovery) {
            minRatioAfterRecovery = snap.minRatio;
          }
          if (
            Math.abs(m.x - prevX) < 1e-4 &&
            Math.abs(m.y - prevY) < 1e-4 &&
            m.y < 325 + wR + ar
          ) {
            stuckTicks += 1;
          }
        }

        const pInwardShift = (p.x - pX) * -side;
        const clearTargetY = 325 + wR + ar;
        if (
          wallMoved ||
          nanTotal > 0 ||
          oobTotal > 0 ||
          pInwardShift <= 1 ||
          m.y <= clearTargetY ||
          minRatioAllTicks < 0.53 ||
          minRatioAfterRecovery < 0.65
        ) {
          failures.push(
            `${blocker.label} side=${side}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) targetY>${clearTargetY} stuck=${stuckTicks}/300 pShift=${pInwardShift.toFixed(2)} wallMoved=${wallMoved} allTicksMin=${minRatioAllTicks.toFixed(4)} postRecMinRatio=${minRatioAfterRecovery.toFixed(4)} oob=${oobTotal} nan=${nanTotal}`,
          );
        }
      }
    }

    expect(failures, `R171-2a failures:\n${failures.join('\n')}`).toEqual([]);
  });

  it('R171-2b: adversarial sweep across all 5 non-boss mover archetypes × both walls × stunned spitter & stationary Boss (injected & natural y=150 descent)', () => {
    const pR = SPITTER_SPEC.radius;
    const blockers: ReadonlyArray<{
      readonly label: 'stunned-spitter' | 'stationary-boss';
      readonly wR: number;
    }> = [
      { label: 'stunned-spitter', wR: SPITTER_SPEC.radius },
      { label: 'stationary-boss', wR: IRONSPINE_DEF.bodyRadius },
    ];
    const failures: string[] = [];
    let totalCases = 0;

    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const spec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const ar = spec.radius;

      for (let bi = 0; bi < blockers.length; bi += 1) {
        const blocker = blockers[bi]!;
        const wR = blocker.wR;
        const uMinW = (ar + wR) * ASHER_SEPARATION_RATIO;
        const wallGap = 0.55 * (ar + wR);

        for (const side of [1, -1] as const) {
          const wX = side > 0 ? ROAD_RIGHT - ar - wallGap : ROAD_LEFT + ar + wallGap;
          // Ensure wallW itself is in-bounds for all archetypes (e.g., if ar < wR, clamp wX inside road)
          const clampedWX =
            side > 0
              ? Math.min(wX, ROAD_RIGHT - wR - 0.5)
              : Math.max(wX, ROAD_LEFT + wR + 0.5);
          const mPocketX = Math.max(
            ROAD_LEFT + ar + 0.5,
            Math.min(ROAD_RIGHT - ar - 0.5, clampedWX + side * 4),
          );
          const mPocketY = 325 - 0.55 * uMinW;
          const pX = mPocketX - side * 0.9 * (ar + pR);
          const pY = mPocketY - 10;

          for (const mode of ['injected', 'natural-descent'] as const) {
            totalCases += 1;
            const state = createArenaState(171500 + totalCases);
            const wallW =
              blocker.label === 'stunned-spitter'
                ? injectSpitter(state, clampedWX, 325, { id: 1010, stunTicksLeft: 1200 })
                : injectStationaryIronspine(state, clampedWX, 325, { id: 1010 });
            const p = injectSpitter(state, pX, pY, { id: 1011 });
            const m = injectMoverFromSpec(
              state,
              spec,
              mPocketX,
              mode === 'injected' ? mPocketY : 150,
              { id: 1020 },
            );

            let oobTotal = 0;
            let nanTotal = 0;
            let wallMoved = false;
            let minRatio = Number.POSITIVE_INFINITY;
            let minRatioAfterRecovery = Number.POSITIVE_INFINITY;
            const maxTicks = mode === 'injected' ? 650 : 1000;
            const clearTargetY = 325 + wR + ar;

            for (let t = 1; t <= maxTicks; t += 1) {
              stepSim(state, CEASE_FIRE_INPUT);
              const snap = checkBoundsAndMinRatio(state);
              oobTotal += snap.oob;
              nanTotal += snap.nan;
              if (Math.abs(wallW.x - clampedWX) > 1e-9 || Math.abs(wallW.y - 325) > 1e-9) {
                wallMoved = true;
              }
              if (snap.minRatio < minRatio) minRatio = snap.minRatio;
              if (t >= 120 && snap.minRatio < minRatioAfterRecovery) {
                minRatioAfterRecovery = snap.minRatio;
              }
              if (m.y > clearTargetY) break;
            }

            const ratioFail =
              mode === 'natural-descent' ? minRatio < 0.65 : minRatioAfterRecovery < 0.65;
            if (wallMoved || nanTotal > 0 || oobTotal > 0 || m.y <= clearTargetY || ratioFail) {
              failures.push(
                `${spec.id} ${blocker.label} side=${side} ${mode}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) targetY>${clearTargetY} wallMoved=${wallMoved} minRatio=${minRatio.toFixed(4)} postRec=${minRatioAfterRecovery.toFixed(4)} Px=${p.x.toFixed(2)} oob=${oobTotal} nan=${nanTotal}`,
              );
            }
          }
        }
      }
    }

    expect(totalCases).toBe(40);
    expect(failures, `R171-2b sweep failures (${failures.length}/${totalCases}):\n${failures.join('\n')}`).toEqual([]);
  });

  it('R171-2c: combined R171-1 + R171-2 staggered cluster (immovable stunned wallW + separable P) clears across all 5 mover archetypes × both walls', () => {
    const wR = SPITTER_SPEC.radius;
    const failures: string[] = [];
    let totalCases = 0;

    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const spec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const ar = spec.radius;
      const uMin = (ar + wR) * ASHER_SEPARATION_RATIO;

      for (const side of [1, -1] as const) {
        for (const wgR of [0.55, 0.8, 0.92] as const) {
          totalCases += 1;
          const wX =
            side > 0
              ? ROAD_RIGHT - ar - wgR * (ar + wR)
              : ROAD_LEFT + ar + wgR * (ar + wR);
          const pX = wX - side * 0.66 * (2 * ar + 2 * wR);
          const state = createArenaState(171600 + totalCases);
          const wallW = injectSpitter(state, wX, 325, { id: 1010, stunTicksLeft: 1200 });
          const p = injectSpitter(state, pX, 307, { id: 1011 });
          const m = injectMoverFromSpec(state, spec, wX + side * 2, 307 - 0.6 * uMin, { id: 1020 });

          let oobTotal = 0;
          let nanTotal = 0;
          let wallMoved = false;
          let minRatio = Number.POSITIVE_INFINITY;
          for (let t = 1; t <= 650; t += 1) {
            stepSim(state, CEASE_FIRE_INPUT);
            const snap = checkBoundsAndMinRatio(state);
            oobTotal += snap.oob;
            nanTotal += snap.nan;
            if (Math.abs(wallW.x - wX) > 1e-9 || Math.abs(wallW.y - 325) > 1e-9) {
              wallMoved = true;
            }
            if (snap.minRatio < minRatio) minRatio = snap.minRatio;
            if (m.y > 380) break;
          }
          if (wallMoved || nanTotal > 0 || oobTotal > 0 || m.y <= 380 || minRatio < 0.65) {
            failures.push(
              `${spec.id} side=${side} wg=${wgR}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) minRatio=${minRatio.toFixed(4)} wallMoved=${wallMoved} Px=${p.x.toFixed(2)} oob=${oobTotal} nan=${nanTotal}`,
            );
          }
        }
      }
    }

    expect(totalCases).toBe(30);
    expect(failures, `R171-2c combo failures:\n${failures.join('\n')}`).toEqual([]);
  });

  it('R171 determinism: bit-identical state hashes across twin-run & mid-battle JSON round-trip for both R171-1 and R171-2 scenarios', () => {
    const runR171_1 = (roundTripTick: number | null): string => {
      const ar = DRAGGER_SPEC.radius;
      const wR = SPITTER_SPEC.radius;
      const uMin = (ar + wR) * ASHER_SEPARATION_RATIO;
      const wX = ROAD_RIGHT - ar - 0.8 * (ar + wR);
      const pX = wX - 0.66 * (2 * ar + 2 * wR);
      let state = createArenaState(17191);
      injectSpitter(state, wX, 325, { id: 1010 });
      injectSpitter(state, pX, 307, { id: 1011 });
      injectMoverFromSpec(state, DRAGGER_SPEC, wX + 2, 307 - 0.6 * uMin, { id: 1020 });
      for (let t = 1; t <= 300; t += 1) {
        if (roundTripTick !== null && t === roundTripTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        stepSim(state, CEASE_FIRE_INPUT);
      }
      return hashSimState(state);
    };

    const runR171_2 = (roundTripTick: number | null): string => {
      const ar = DRAGGER_SPEC.radius;
      const pR = SPITTER_SPEC.radius;
      const wR = IRONSPINE_DEF.bodyRadius;
      const uMinW = (ar + wR) * ASHER_SEPARATION_RATIO;
      const wX = ROAD_RIGHT - ar - 0.55 * (ar + wR);
      const mX = wX + 4;
      const mY = 325 - 0.55 * uMinW;
      let state = createArenaState(17192);
      injectStationaryIronspine(state, wX, 325, { id: 1010 });
      injectSpitter(state, mX - 0.9 * (ar + pR), mY - 10, { id: 1011 });
      injectMoverFromSpec(state, DRAGGER_SPEC, mX, mY, { id: 1020 });
      for (let t = 1; t <= 300; t += 1) {
        if (roundTripTick !== null && t === roundTripTick) {
          state = JSON.parse(JSON.stringify(state)) as SimState;
        }
        stepSim(state, CEASE_FIRE_INPUT);
      }
      return hashSimState(state);
    };

    const h1 = runR171_1(null);
    expect(runR171_1(null)).toBe(h1);
    expect(runR171_1(150)).toBe(h1);

    const h2 = runR171_2(null);
    expect(runR171_2(null)).toBe(h2);
    expect(runR171_2(150)).toBe(h2);
  });

  it('R171-2d [BN-R1 P1]: live colossal Boss-halt (T5/T10/T15/T20) at wallGap=0.68 never drags legal movers below 0.65 and clears cleanly across all 5 movers × both walls', () => {
    const failures: string[] = [];
    let totalCases = 0;

    for (let bi = 0; bi < LIVE_BOSS_SPECS.length; bi += 1) {
      const { tide, spec: bSpec } = LIVE_BOSS_SPECS[bi]!;
      const bR = bSpec.radius;

      for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
        const mSpec = ALL_NON_BOSS_MOVER_SPECS[si]!;
        const ar = mSpec.radius;
        const sumR = ar + bR;
        const wallGap = 0.68 * sumR;

        for (const side of [1, -1] as const) {
          totalCases += 1;
          const bX = side > 0 ? ROAD_RIGHT - ar - wallGap : ROAD_LEFT + ar + wallGap;
          const wallX = side > 0 ? ROAD_RIGHT - ar : ROAD_LEFT + ar;
          const stopY = 380;
          const bTravelTicks = Math.ceil((stopY - 340) / (bSpec.speed / 60));
          const mStartY =
            stopY - 0.52 * sumR * ASHER_SEPARATION_RATIO - bTravelTicks * (mSpec.speed / 60);
          const state = createArenaState(171700 + totalCases, tide);
          const boss = injectBossFromWardenSpec(state, tide, bX, 340, {
            id: 1010,
            speed: bSpec.speed,
            vy: bSpec.speed,
            stopRange: state.world.defenseLineY - stopY,
          });
          injectSpitter(state, bX - side * (bR + 22), stopY, { id: 1011 });
          const m = injectMoverFromSpec(state, mSpec, wallX, mStartY, { id: 1020 });

          const initSnap = checkBoundsAndMinRatio(state);
          expect(initSnap.minRatio).toBeGreaterThanOrEqual(0.65);

          let minRatioAllTicks = initSnap.minRatio;
          let oobTotal = 0;
          let nanTotal = 0;
          const clearY = stopY + bR + ar;
          for (let t = 1; t <= 400; t += 1) {
            stepSim(state, CEASE_FIRE_INPUT);
            const snap = checkBoundsAndMinRatio(state);
            oobTotal += snap.oob;
            nanTotal += snap.nan;
            if (snap.minRatio < minRatioAllTicks) minRatioAllTicks = snap.minRatio;
            if (m.y > clearY) break;
          }

          if (
            nanTotal > 0 ||
            oobTotal > 0 ||
            minRatioAllTicks < 0.65 ||
            m.y <= clearY
          ) {
            failures.push(
              `T${tide}(r=${bR}) ${mSpec.id} side=${side}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) bossY=${boss.y.toFixed(2)} targetY>${clearY} minRatioAllTicks=${minRatioAllTicks.toFixed(4)} oob=${oobTotal} nan=${nanTotal}`,
            );
          }
        }
      }
    }

    expect(totalCases).toBe(40);
    expect(failures, `R171-2d live Boss-halt failures (${failures.length}/${totalCases}):\n${failures.slice(0, 15).join('\n')}`).toEqual([]);
  });

  it('R171-2e [BN-R1 P1]: legal-start movers across all 5 archetypes × 4 immovable blockers × wg=0.68 & 0.55 never drop below 0.65 on any tick (and wg=0.68 clears cleanly)', () => {
    const blockers: ReadonlyArray<{
      readonly label: string;
      readonly kind: 'stunned-spitter' | 'boss';
      readonly tide: number;
      readonly radius: number;
    }> = [
      { label: 'stunned-spitter', kind: 'stunned-spitter', tide: 10, radius: SPITTER_SPEC.radius },
      { label: 'T5-ironspine', kind: 'boss', tide: 5, radius: makeWardenSpec(5).radius },
      { label: 'T10-veilcaster', kind: 'boss', tide: 10, radius: makeWardenSpec(10).radius },
      { label: 'T20-ashencrown', kind: 'boss', tide: 20, radius: makeWardenSpec(20).radius },
    ];
    const failures: string[] = [];
    let totalCases = 0;

    for (let si = 0; si < ALL_NON_BOSS_MOVER_SPECS.length; si += 1) {
      const mSpec = ALL_NON_BOSS_MOVER_SPECS[si]!;
      const ar = mSpec.radius;

      for (let bi = 0; bi < blockers.length; bi += 1) {
        const blocker = blockers[bi]!;
        const wR = blocker.radius;
        const sumR = ar + wR;
        const uMinW = sumR * ASHER_SEPARATION_RATIO;

        for (const wgR of [0.68, 0.55] as const) {
          for (const side of [1, -1] as const) {
            totalCases += 1;
            const rawWX =
              side > 0 ? ROAD_RIGHT - ar - wgR * sumR : ROAD_LEFT + ar + wgR * sumR;
            const wX =
              side > 0
                ? Math.min(rawWX, ROAD_RIGHT - wR - 0.5)
                : Math.max(rawWX, ROAD_LEFT + wR + 0.5);
            const wallX = side > 0 ? ROAD_RIGHT - ar : ROAD_LEFT + ar;
            const state = createArenaState(171800 + totalCases, blocker.tide);
            if (blocker.kind === 'stunned-spitter') {
              injectSpitter(state, wX, 325, { id: 1010, stunTicksLeft: 600 });
            } else {
              injectBossFromWardenSpec(state, blocker.tide, wX, 325, { id: 1010 });
            }
            injectSpitter(state, wX - side * (wR + 18), 325, { id: 1011 });
            const m = injectMoverFromSpec(state, mSpec, wallX, 325 - 0.49 * uMinW, {
              id: 1020,
            });

            const initSnap = checkBoundsAndMinRatio(state);
            expect(initSnap.minRatio).toBeGreaterThanOrEqual(0.65);

            let minRatioAllTicks = initSnap.minRatio;
            let oobTotal = 0;
            let nanTotal = 0;
            const clearY = 325 + wR + ar;
            for (let t = 1; t <= 300; t += 1) {
              stepSim(state, CEASE_FIRE_INPUT);
              const snap = checkBoundsAndMinRatio(state);
              oobTotal += snap.oob;
              nanTotal += snap.nan;
              if (snap.minRatio < minRatioAllTicks) minRatioAllTicks = snap.minRatio;
              if (wgR >= 0.655 && m.y > clearY) break;
            }

            const actualWallGapRatio = Math.abs(wallX - wX) / sumR;
            const mustClear = actualWallGapRatio >= 0.655;
            if (
              nanTotal > 0 ||
              oobTotal > 0 ||
              minRatioAllTicks < 0.65 ||
              (mustClear && m.y <= clearY)
            ) {
              failures.push(
                `${mSpec.id} ${blocker.label} wg=${wgR}(actual=${actualWallGapRatio.toFixed(3)}) side=${side}: final=(${m.x.toFixed(2)},${m.y.toFixed(2)}) minRatioAllTicks=${minRatioAllTicks.toFixed(4)} mustClear=${mustClear} targetY>${clearY} oob=${oobTotal} nan=${nanTotal}`,
              );
            }
          }
        }
      }
    }

    expect(totalCases).toBe(80);
    expect(failures, `R171-2e legal-start failures (${failures.length}/${totalCases}):\n${failures.slice(0, 15).join('\n')}`).toEqual([]);
  });

  it('R171-1d [BN-R1 P2]: usedExtWallHit mirrors maxLinkDy from precomputeStationaryClusters (zero spurious early parting on unclustered Boss + spitter)', () => {
    const miteSpec = makeDataAsherSpec('ash-mite', 20);
    const bossSpec = makeWardenSpec(20);
    const ar = miteSpec.radius;
    const wR = bossSpec.radius;
    const pR = SPITTER_SPEC.radius;
    const pUMin = (ar + pR) * ASHER_SEPARATION_RATIO;
    const wUMin = (ar + wR) * ASHER_SEPARATION_RATIO;
    const maxLinkDy = Math.min(pUMin, wUMin) + Math.min(pR, wR);
    const wpDy = Math.ceil(maxLinkDy + 7);
    const stepY = miteSpec.speed / 60;

    for (const side of [1, -1] as const) {
      const bX = side > 0 ? ROAD_RIGHT - wR - 1 : ROAD_LEFT + wR + 1;
      const pX = bX - side * 48;
      const bY = 360;
      const pY = bY - wpDy;
      // Place mover so post-move ay is in (pY - 0.665*pUMin, bY - wUMin) => enters usedExtWallHit
      const targetAy = bY - wUMin - 0.4;
      const mY = targetAy - stepY;
      const state = createArenaState(171950 + (side > 0 ? 0 : 1), 20);
      injectBossFromWardenSpec(state, 20, bX, bY, { id: 1010 });
      const p = injectSpitter(state, pX, pY, { id: 1011 });
      injectMoverFromSpec(state, miteSpec, pX + side * (pUMin * 0.5), mY, { id: 1020 });

      stepSim(state, CEASE_FIRE_INPUT);
      expect(
        p.x,
        `side=${side} wpDy=${wpDy} > maxLinkDy=${maxLinkDy.toFixed(2)} must NOT trigger early parting`,
      ).toBeCloseTo(pX, 9);
    }
  });
});
