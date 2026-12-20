import { describe, expect, it } from 'vitest';
import { ASHLINGS } from '../src/data/enemies.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  BOSS_MIN_COLOSSAL_RADIUS,
  DEFAULT_ASHER_SPEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createDefaultCardModifiers,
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

const ROAD_MID_X = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
const SPITTER_ID = (ASHLINGS.find((e) => e.archetype === 'spitter') ?? ASHLINGS[0]!).id;
const SPITTER_SPEC = makeDataAsherSpec(SPITTER_ID, 10);
const TIDEBRINGER_DEFS = Object.values(TIDEBRINGER_BY_ID);

const CEASE_FIRE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 220,
  holdFire: false,
};

function mirrorX(x: number): number {
  return 2 * ROAD_MID_X - x;
}

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BG Arena ${tide}`,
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

function injectCrawler(
  state: SimState,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const speed = overrides.speed ?? DEFAULT_ASHER_SPEC.speed;
  const maxHp = overrides.maxHp ?? 50_000;
  const crawler: Asher = {
    id,
    kind: DEFAULT_ASHER_SPEC.id,
    name: DEFAULT_ASHER_SPEC.name,
    archetype: DEFAULT_ASHER_SPEC.archetype,
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: overrides.vy ?? speed,
    speed,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: DEFAULT_ASHER_SPEC.hardness ?? 0,
    armor: DEFAULT_ASHER_SPEC.armor ?? 0,
    kbResist: DEFAULT_ASHER_SPEC.kbResist ?? 0,
    contactDamage: DEFAULT_ASHER_SPEC.contactDamage,
    reward: DEFAULT_ASHER_SPEC.reward,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(crawler);
  return crawler;
}

function injectBoss(
  state: SimState,
  x: number,
  y: number,
  overrides: Partial<Asher> = {},
): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  if (id >= state.nextEntityId) {
    state.nextEntityId = id + 1;
  }
  const def = TIDEBRINGER_DEFS[0]!;
  const speed = overrides.speed ?? 38;
  const maxHp = overrides.maxHp ?? 200_000;
  const boss: Asher = {
    id,
    kind: overrides.kind ?? 'warden',
    name: overrides.name ?? `Test Boss #${id}`,
    archetype: 'warden',
    isBoss: true,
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
    vy: overrides.vy ?? speed,
    speed,
    radius: overrides.radius ?? Math.max(BOSS_MIN_COLOSSAL_RADIUS, def.bodyRadius),
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    hardness: 0,
    armor: 0,
    kbResist: 0.9,
    contactDamage: 10,
    reward: 50,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(boss);
  return boss;
}

function assertInBoundsAndFinite(state: SimState): { oobCount: number; nanCount: number } {
  const { roadLeft, roadRight, defenseLineY } = state.world;
  let oobCount = 0;
  let nanCount = 0;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp <= 0) continue;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      nanCount += 1;
      continue;
    }
    if (
      a.x < roadLeft + a.radius - 1e-6 ||
      a.x > roadRight - a.radius + 1e-6 ||
      a.y > defenseLineY + 1e-6
    ) {
      oobCount += 1;
    }
  }
  return { oobCount, nanCount };
}

function computeMinPairRatio(ashers: readonly Asher[]): number {
  let minRatio = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    for (let j = i + 1; j < ashers.length; j += 1) {
      const b = ashers[j]!;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const ratio = Math.sqrt(dx * dx + dy * dy) / sumR;
      if (ratio < minRatio) {
        minRatio = ratio;
      }
    }
  }
  return minRatio;
}

function computeMinBossSpitterRatio(state: SimState): {
  minRatio: number;
  detail: string;
} {
  let minRatio = Number.POSITIVE_INFINITY;
  let detail = '';
  for (let i = 0; i < state.ashers.length; i += 1) {
    const boss = state.ashers[i]!;
    if (boss.hp <= 0 || !boss.isBoss) continue;
    for (let j = 0; j < state.ashers.length; j += 1) {
      const s = state.ashers[j]!;
      if (s.hp <= 0 || s.archetype !== 'spitter' || s.vy > 0) continue;
      const sumR = boss.radius + s.radius;
      if (sumR <= 0) continue;
      const dx = s.x - boss.x;
      const dy = s.y - boss.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const ratio = dist / sumR;
      if (ratio < minRatio) {
        minRatio = ratio;
        detail = `tick=${state.tick} boss#${boss.id}(${boss.x.toFixed(2)},${boss.y.toFixed(2)}) vs spitter#${s.id}(${s.x.toFixed(2)},${s.y.toFixed(2)}) dist=${dist.toFixed(2)} sumR=${sumR} ratio=${ratio.toFixed(4)}`;
      }
    }
  }
  return { minRatio, detail };
}

function buildMultiBossSoakState(seed: number): SimState {
  const state = createArenaState(seed, 15);
  const bossR = BOSS_MIN_COLOSSAL_RADIUS;
  const spitterR = SPITTER_SPEC.radius;
  const crawlerR = DEFAULT_ASHER_SPEC.radius;

  // 4 Bosses including tight left-wall (x=104, 10px from wall) and right-wall (x=436, 10px from wall)
  const bossCoords: ReadonlyArray<readonly [number, number]> = [
    [104, 195],
    [215, 225],
    [325, 210],
    [436, 200],
  ];
  for (let b = 0; b < bossCoords.length; b += 1) {
    const [bx, by] = bossCoords[b]!;
    injectBoss(state, bx, by, {
      id: 1000 + b,
      radius: bossR,
      speed: 38,
      vy: 38,
    });
  }

  // 10 stationary spitters staggered across y=325 and y=357 including wall-pinned pairs on both walls
  const spitterCoords: ReadonlyArray<readonly [number, number]> = [
    [64.0, 357.0],
    [82.2, 325.0],
    [140.0, 325.0],
    [195.0, 357.0],
    [250.0, 325.0],
    [290.0, 357.0],
    [345.0, 325.0],
    [400.0, 357.0],
    [457.8, 325.0],
    [476.0, 357.0],
  ];
  for (let s = 0; s < spitterCoords.length; s += 1) {
    const [sx, sy] = spitterCoords[s]!;
    injectSpitter(state, sx, sy, {
      id: 1010 + s,
      radius: spitterR,
    });
  }

  // 75 non-overlapping moving crawlers arranged cleanly across approach rows (including rows
  // right above the spitters at y=250..290 so movers actively enter wall pockets as Bosses descend,
  // while keeping guaranteed initial pairwise dist/sumR >= 0.92 across all 89 entities).
  const cols = 10;
  const minX = ROAD_LEFT + crawlerR + 4;
  const maxX = ROAD_RIGHT - crawlerR - 4;
  const colSpan = (maxX - minX) / (cols - 1);
  const candidateRows = [285, 250, 120, 84, 48, 12, 404, 440, 476, 512];
  let placed = 0;
  for (let r = 0; r < candidateRows.length && placed < 75; r += 1) {
    const rowY = candidateRows[r]!;
    for (let c = 0; c < cols && placed < 75; c += 1) {
      const cx = minX + colSpan * c;
      // Ensure clean >= 0.95 spacing against every existing entity
      let clean = true;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const other = state.ashers[i]!;
        const dx = cx - other.x;
        const dy = rowY - other.y;
        const sumR = crawlerR + other.radius;
        if (Math.sqrt(dx * dx + dy * dy) / sumR < 0.95) {
          clean = false;
          break;
        }
      }
      if (!clean) continue;
      injectCrawler(state, cx, rowY, {
        id: 1030 + placed,
        radius: crawlerR,
        speed: DEFAULT_ASHER_SPEC.speed,
        vy: DEFAULT_ASHER_SPEC.speed,
      });
      placed += 1;
    }
  }
  expect(placed).toBe(75);
  return state;
}

describe('Core Slice BG (R167-7 & R167-8): wall-pocket deadlock & Boss-wall spitter parting', () => {
  it('BG-1a [R167-7]: right-wall 3-entity staggered pocket frees crawler cleanly (y > 420 within 180 ticks, ratio >= 0.75 recovery)', () => {
    const state = createArenaState(16707);
    const upperSpitter = injectSpitter(state, 462.2, 325.0, { id: 1012, radius: 14 });
    const lowerSpitter = injectSpitter(state, 476.0, 357.0, { id: 1013, radius: 14 });
    const crawler = injectCrawler(state, 470.01, 338.57, {
      id: 1073,
      radius: 17,
      speed: 65,
      vy: 65,
    });

    let oobTotal = 0;
    let nanTotal = 0;
    let maxConsecutiveStall = 0;
    let stallStreak = 0;
    let ratioAtTick60 = 0;
    let worstRatioAfterRecovery = Number.POSITIVE_INFINITY;

    for (let t = 1; t <= 180; t += 1) {
      const prevY = crawler.y;
      stepSim(state, CEASE_FIRE_INPUT);
      const { oobCount, nanCount } = assertInBoundsAndFinite(state);
      oobTotal += oobCount;
      nanTotal += nanCount;

      expect(crawler.y).toBeGreaterThanOrEqual(prevY - 1e-9);
      expect(upperSpitter.y).toBeCloseTo(325.0, 9);
      expect(lowerSpitter.y).toBeCloseTo(357.0, 9);

      if (crawler.y - prevY < 0.05) {
        stallStreak += 1;
        if (stallStreak > maxConsecutiveStall) maxConsecutiveStall = stallStreak;
      } else {
        stallStreak = 0;
      }

      const dUpper =
        Math.sqrt(
          (crawler.x - upperSpitter.x) * (crawler.x - upperSpitter.x) +
            (crawler.y - upperSpitter.y) * (crawler.y - upperSpitter.y),
        ) /
        (crawler.radius + upperSpitter.radius);
      const dLower =
        Math.sqrt(
          (crawler.x - lowerSpitter.x) * (crawler.x - lowerSpitter.x) +
            (crawler.y - lowerSpitter.y) * (crawler.y - lowerSpitter.y),
        ) /
        (crawler.radius + lowerSpitter.radius);
      const pairMin = Math.min(dUpper, dLower);
      if (t === 60) {
        ratioAtTick60 = pairMin;
      }
      if (t >= 45) {
        if (pairMin < worstRatioAfterRecovery) {
          worstRatioAfterRecovery = pairMin;
        }
      }
    }

    expect(nanTotal).toBe(0);
    expect(oobTotal).toBe(0);
    expect(
      crawler.y,
      `R167-7 right-wall deadlock: crawler stuck at (${crawler.x.toFixed(2)}, ${crawler.y.toFixed(2)}), upperSpitter.x=${upperSpitter.x.toFixed(2)}, ratio@60=${ratioAtTick60.toFixed(4)}`,
    ).toBeGreaterThan(420);
    expect(maxConsecutiveStall).toBeLessThan(45);
    expect(worstRatioAfterRecovery).toBeGreaterThanOrEqual(0.75);
  });

  it('BG-1b [R167-7]: left-wall mirror symmetry frees crawler cleanly and respects neighboring spitters', () => {
    // 1. Exact mirror of BG-1a around ROAD_MID_X = 270
    const state = createArenaState(16708);
    const upperSpitter = injectSpitter(state, mirrorX(462.2), 325.0, { id: 1012, radius: 14 });
    const lowerSpitter = injectSpitter(state, mirrorX(476.0), 357.0, { id: 1013, radius: 14 });
    const crawler = injectCrawler(state, mirrorX(470.01), 338.57, {
      id: 1073,
      radius: 17,
      speed: 65,
      vy: 65,
    });

    let oobTotal = 0;
    let nanTotal = 0;
    let maxConsecutiveStall = 0;
    let stallStreak = 0;
    let worstRatioAfterRecovery = Number.POSITIVE_INFINITY;

    for (let t = 1; t <= 180; t += 1) {
      const prevY = crawler.y;
      stepSim(state, CEASE_FIRE_INPUT);
      const { oobCount, nanCount } = assertInBoundsAndFinite(state);
      oobTotal += oobCount;
      nanTotal += nanCount;
      expect(crawler.y).toBeGreaterThanOrEqual(prevY - 1e-9);
      expect(upperSpitter.y).toBeCloseTo(325.0, 9);
      expect(lowerSpitter.y).toBeCloseTo(357.0, 9);

      if (crawler.y - prevY < 0.05) {
        stallStreak += 1;
        if (stallStreak > maxConsecutiveStall) maxConsecutiveStall = stallStreak;
      } else {
        stallStreak = 0;
      }
      if (t >= 45) {
        const dUpper =
          Math.sqrt(
            (crawler.x - upperSpitter.x) * (crawler.x - upperSpitter.x) +
              (crawler.y - upperSpitter.y) * (crawler.y - upperSpitter.y),
          ) /
          (crawler.radius + upperSpitter.radius);
        const dLower =
          Math.sqrt(
            (crawler.x - lowerSpitter.x) * (crawler.x - lowerSpitter.x) +
              (crawler.y - lowerSpitter.y) * (crawler.y - lowerSpitter.y),
          ) /
          (crawler.radius + lowerSpitter.radius);
        const pairMin = Math.min(dUpper, dLower);
        if (pairMin < worstRatioAfterRecovery) worstRatioAfterRecovery = pairMin;
      }
    }

    expect(nanTotal).toBe(0);
    expect(oobTotal).toBe(0);
    expect(
      crawler.y,
      `R167-7 left-wall mirror deadlock: crawler stuck at (${crawler.x.toFixed(2)}, ${crawler.y.toFixed(2)}), upperSpitter.x=${upperSpitter.x.toFixed(2)}`,
    ).toBeGreaterThan(420);
    expect(maxConsecutiveStall).toBeLessThan(45);
    expect(worstRatioAfterRecovery).toBeGreaterThanOrEqual(0.75);

    // 2. Stationary neighbor guard: inward spitter next to upperSpitter is not crushed/tunneled
    const neighborState = createArenaState(16709);
    const nUpper = injectSpitter(neighborState, mirrorX(462.2), 325.0, { id: 1012, radius: 14 });
    const nLower = injectSpitter(neighborState, mirrorX(476.0), 357.0, { id: 1013, radius: 14 });
    const nNeighbor = injectSpitter(neighborState, mirrorX(462.2) + 34, 325.0, {
      id: 1014,
      radius: 14,
    });
    const nCrawler = injectCrawler(neighborState, mirrorX(470.01), 338.57, {
      id: 1073,
      radius: 17,
      speed: 65,
      vy: 65,
    });
    let minSpitterPairRatio = Number.POSITIVE_INFINITY;
    for (let t = 1; t <= 180; t += 1) {
      stepSim(neighborState, CEASE_FIRE_INPUT);
      const { oobCount, nanCount } = assertInBoundsAndFinite(neighborState);
      expect(oobCount).toBe(0);
      expect(nanCount).toBe(0);
      const dUN =
        Math.abs(nNeighbor.x - nUpper.x) / (nUpper.radius + nNeighbor.radius);
      if (dUN < minSpitterPairRatio) minSpitterPairRatio = dUN;
    }
    expect(nUpper.x).toBeLessThan(nNeighbor.x);
    expect(minSpitterPairRatio).toBeGreaterThanOrEqual(0.68 - 1e-3);
    expect(nCrawler.y).toBeGreaterThan(420);
    expect(nLower.y).toBeCloseTo(357.0, 9);
  });

  it('BG-1c [BG-R1-1 & BG-R1-2]: clean zero-overlap start & shifted-Y (0.665..0.88 uMin) staggered wall pockets never deadlock on either wall', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly lowerX: number;
      readonly upperX: number;
      readonly crawlerX: number;
      readonly crawlerY: number;
      readonly ticks: number;
    }> = [
      // BG-R1-1 Repro 1: clean zero-overlap start right & left walls
      { label: 'clean-start-right (upper=442)', lowerX: 476.0, upperX: 442.0, crawlerX: 470.0, crawlerY: 280.0, ticks: 260 },
      { label: 'clean-start-left (upper=98)', lowerX: 64.0, upperX: 98.0, crawlerX: 75.0, crawlerY: 280.0, ticks: 260 },
      // BG-R1-1 Repro 2: shifted-Y (dyL=22.0 in [0.665..0.88)*uMin) right & left walls
      { label: 'shifted-y-right (y=335)', lowerX: 476.0, upperX: 462.2, crawlerX: 470.01, crawlerY: 335.0, ticks: 220 },
      { label: 'shifted-y-left (y=335)', lowerX: 64.0, upperX: 77.8, crawlerX: mirrorX(470.01), crawlerY: 335.0, ticks: 220 },
      // BG-R1-2 Repro: diagonal staggered pocket span > 0.705 (needs 0.78 target span) left & right walls
      { label: 'diag-span-left (upper=102)', lowerX: 64.0, upperX: 102.0, crawlerX: 75.0, crawlerY: 280.0, ticks: 260 },
      { label: 'diag-span-right (upper=438)', lowerX: 476.0, upperX: 438.0, crawlerX: 465.0, crawlerY: 280.0, ticks: 260 },
    ];

    for (let ci = 0; ci < cases.length; ci += 1) {
      const c = cases[ci]!;
      const state = createArenaState(16720 + ci);
      const upper = injectSpitter(state, c.upperX, 325.0, { id: 1012, radius: 14 });
      const lower = injectSpitter(state, c.lowerX, 357.0, { id: 1013, radius: 14 });
      const crawler = injectCrawler(state, c.crawlerX, c.crawlerY, {
        id: 1073,
        radius: 17,
        speed: 65,
        vy: 65,
      });
      for (let t = 1; t <= c.ticks; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        const { oobCount, nanCount } = assertInBoundsAndFinite(state);
        expect(oobCount, `${c.label} t=${t} OOB`).toBe(0);
        expect(nanCount, `${c.label} t=${t} NaN`).toBe(0);
      }
      expect(
        crawler.y,
        `${c.label}: crawler deadlocked at (${crawler.x.toFixed(2)}, ${crawler.y.toFixed(2)}), upper.x=${upper.x.toFixed(2)}, lower.x=${lower.x.toFixed(2)}`,
      ).toBeGreaterThan(420);
      expect(lower.y).toBeCloseTo(357.0, 9);
      expect(upper.y).toBeCloseTo(325.0, 9);
    }
  });

  it('BG-2a [R167-8]: right-wall approaching Boss parts wall-side spitter LEFT into interior with dist/sumR >= 0.75 (never 0.451)', () => {
    // Subcase (i): Clean non-overlapping Boss + upper spitter + lower wall-pinned spitter
    {
      const state = createArenaState(16718);
      const boss = injectBoss(state, 436.0, 220.0, {
        id: 1003,
        radius: 44,
        speed: 38,
        vy: 38,
      });
      const upperSpitter = injectSpitter(state, 457.8, 325.0, { id: 1012, radius: 14 });
      const lowerSpitter = injectSpitter(state, 476.0, 357.0, { id: 1013, radius: 14 });

      expect(computeMinPairRatio(state.ashers)).toBeGreaterThanOrEqual(0.92);

      let minBossSpitterRatio = Number.POSITIVE_INFINITY;
      let worstDetail = '';
      let oobTotal = 0;
      let nanTotal = 0;

      for (let t = 1; t <= 260; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        const { oobCount, nanCount } = assertInBoundsAndFinite(state);
        oobTotal += oobCount;
        nanTotal += nanCount;
        expect(upperSpitter.y).toBeCloseTo(325.0, 9);
        expect(lowerSpitter.y).toBeCloseTo(357.0, 9);
        const sample = computeMinBossSpitterRatio(state);
        if (sample.minRatio < minBossSpitterRatio) {
          minBossSpitterRatio = sample.minRatio;
          worstDetail = sample.detail;
        }
      }

      expect(nanTotal).toBe(0);
      expect(oobTotal).toBe(0);
      expect(
        minBossSpitterRatio,
        `R167-8 right-wall Boss-Spitter crush (clean 3-entity): ${worstDetail}`,
      ).toBeGreaterThanOrEqual(0.75);
      expect(upperSpitter.x, 'Upper spitter must part LEFT across Boss front into interior').toBeLessThan(
        boss.x,
      );
    }

    // Subcase (ii): Exact R167-8 crush configuration (Boss + 2 spitters + wall-pocket mover)
    {
      const state = createArenaState(16719);
      const boss = injectBoss(state, 436.0, 220.0, {
        id: 1003,
        radius: 44,
        speed: 38,
        vy: 38,
      });
      const upperSpitter = injectSpitter(state, 457.8, 325.0, { id: 1012, radius: 14 });
      const lowerSpitter = injectSpitter(state, 476.0, 357.0, { id: 1013, radius: 14 });
      const crawler = injectCrawler(state, 470.01, 338.57, {
        id: 1073,
        radius: 17,
        speed: 65,
        vy: 65,
      });

      let minBossSpitterRatio = Number.POSITIVE_INFINITY;
      let worstDetail = '';
      let oobTotal = 0;
      let nanTotal = 0;

      for (let t = 1; t <= 260; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        const { oobCount, nanCount } = assertInBoundsAndFinite(state);
        oobTotal += oobCount;
        nanTotal += nanCount;
        const sample = computeMinBossSpitterRatio(state);
        if (sample.minRatio < minBossSpitterRatio) {
          minBossSpitterRatio = sample.minRatio;
          worstDetail = sample.detail;
        }
      }

      expect(nanTotal).toBe(0);
      expect(oobTotal).toBe(0);
      expect(upperSpitter.x).toBeLessThan(boss.x);
      expect(lowerSpitter.x).toBeLessThan(boss.x);
      expect(crawler.y).toBeGreaterThan(420);
      expect(
        minBossSpitterRatio,
        `R167-8 right-wall Boss-Spitter crush (4-entity repro): ${worstDetail}`,
      ).toBeGreaterThanOrEqual(0.75);
    }
  });

  it('BG-2b [R167-8]: left-wall mirror symmetry parts wall-side spitter RIGHT into interior with dist/sumR >= 0.75', () => {
    // Subcase (i): Clean mirror of BG-2a (i)
    {
      const state = createArenaState(16720);
      const boss = injectBoss(state, mirrorX(436.0), 220.0, {
        id: 1003,
        radius: 44,
        speed: 38,
        vy: 38,
      });
      const upperSpitter = injectSpitter(state, mirrorX(457.8), 325.0, { id: 1012, radius: 14 });
      const lowerSpitter = injectSpitter(state, mirrorX(476.0), 357.0, { id: 1013, radius: 14 });

      expect(computeMinPairRatio(state.ashers)).toBeGreaterThanOrEqual(0.92);

      let minBossSpitterRatio = Number.POSITIVE_INFINITY;
      let worstDetail = '';
      let oobTotal = 0;
      let nanTotal = 0;

      for (let t = 1; t <= 260; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        const { oobCount, nanCount } = assertInBoundsAndFinite(state);
        oobTotal += oobCount;
        nanTotal += nanCount;
        expect(upperSpitter.y).toBeCloseTo(325.0, 9);
        expect(lowerSpitter.y).toBeCloseTo(357.0, 9);
        const sample = computeMinBossSpitterRatio(state);
        if (sample.minRatio < minBossSpitterRatio) {
          minBossSpitterRatio = sample.minRatio;
          worstDetail = sample.detail;
        }
      }

      expect(nanTotal).toBe(0);
      expect(oobTotal).toBe(0);
      expect(
        minBossSpitterRatio,
        `R167-8 left-wall mirror Boss-Spitter crush (clean 3-entity): ${worstDetail}`,
      ).toBeGreaterThanOrEqual(0.75);
      expect(upperSpitter.x, 'Upper spitter must part RIGHT across Boss front into interior').toBeGreaterThan(
        boss.x,
      );
    }

    // Subcase (ii): Left-wall mirror of 4-entity crush repro
    {
      const state = createArenaState(16721);
      const boss = injectBoss(state, mirrorX(436.0), 220.0, {
        id: 1003,
        radius: 44,
        speed: 38,
        vy: 38,
      });
      const upperSpitter = injectSpitter(state, mirrorX(457.8), 325.0, { id: 1012, radius: 14 });
      const lowerSpitter = injectSpitter(state, mirrorX(476.0), 357.0, { id: 1013, radius: 14 });
      const crawler = injectCrawler(state, mirrorX(470.01), 338.57, {
        id: 1073,
        radius: 17,
        speed: 65,
        vy: 65,
      });

      let minBossSpitterRatio = Number.POSITIVE_INFINITY;
      let worstDetail = '';
      let oobTotal = 0;
      let nanTotal = 0;

      for (let t = 1; t <= 260; t += 1) {
        stepSim(state, CEASE_FIRE_INPUT);
        const { oobCount, nanCount } = assertInBoundsAndFinite(state);
        oobTotal += oobCount;
        nanTotal += nanCount;
        const sample = computeMinBossSpitterRatio(state);
        if (sample.minRatio < minBossSpitterRatio) {
          minBossSpitterRatio = sample.minRatio;
          worstDetail = sample.detail;
        }
      }

      expect(nanTotal).toBe(0);
      expect(oobTotal).toBe(0);
      expect(upperSpitter.x).toBeGreaterThan(boss.x);
      expect(lowerSpitter.x).toBeGreaterThan(boss.x);
      expect(crawler.y).toBeGreaterThan(420);
      expect(
        minBossSpitterRatio,
        `R167-8 left-wall mirror Boss-Spitter crush (4-entity repro): ${worstDetail}`,
      ).toBeGreaterThanOrEqual(0.75);
    }
  });

  it('BG-3: Multi-Boss (4 Bosses) + 10 spitters + 75 movers stress soak (300 ticks, both walls) + twin-run & JSON round-trip determinism', () => {
    const stateA = buildMultiBossSoakState(16730);
    const stateB = buildMultiBossSoakState(16730);
    expect(computeMinPairRatio(stateA.ashers)).toBeGreaterThanOrEqual(0.92);

    const lastProgressTick = new Map<number, { y: number; tick: number }>();
    for (let i = 0; i < stateA.ashers.length; i += 1) {
      const a = stateA.ashers[i]!;
      if (!a.isBoss && a.archetype !== 'spitter') {
        lastProgressTick.set(a.id, { y: a.y, tick: 0 });
      }
    }

    let oobTotal = 0;
    let nanTotal = 0;
    let stuckMovers = 0;
    let minBossSpitterRatio = Number.POSITIVE_INFINITY;
    let worstBossDetail = '';
    let restored: SimState | null = null;

    for (let t = 1; t <= 300; t += 1) {
      stepSim(stateA, CEASE_FIRE_INPUT);
      stepSim(stateB, CEASE_FIRE_INPUT);
      if (t === 150) {
        restored = JSON.parse(JSON.stringify(stateA)) as SimState;
      } else if (restored !== null) {
        stepSim(restored, CEASE_FIRE_INPUT);
      }

      const { oobCount, nanCount } = assertInBoundsAndFinite(stateA);
      oobTotal += oobCount;
      nanTotal += nanCount;

      const sample = computeMinBossSpitterRatio(stateA);
      if (sample.minRatio < minBossSpitterRatio) {
        minBossSpitterRatio = sample.minRatio;
        worstBossDetail = sample.detail;
      }

      for (let i = 0; i < stateA.ashers.length; i += 1) {
        const a = stateA.ashers[i]!;
        if (a.hp <= 0 || a.isBoss || a.archetype === 'spitter') continue;
        if (a.y >= stateA.world.defenseLineY - 2) {
          lastProgressTick.delete(a.id);
          continue;
        }
        const rec = lastProgressTick.get(a.id);
        if (rec) {
          if (a.y - rec.y >= 1.0) {
            rec.y = a.y;
            rec.tick = t;
          } else if (t - rec.tick >= 180) {
            stuckMovers += 1;
            lastProgressTick.delete(a.id);
          }
        }
      }
    }

    expect(nanTotal).toBe(0);
    expect(oobTotal).toBe(0);
    expect(stuckMovers).toBe(0);
    expect(
      minBossSpitterRatio,
      `BG-3 multi-Boss stress soak Boss-Spitter crush: ${worstBossDetail}`,
    ).toBeGreaterThanOrEqual(0.65);

    const hashA = hashSimState(stateA);
    const hashB = hashSimState(stateB);
    const hashRestored = hashSimState(restored!);
    expect(hashB).toBe(hashA);
    expect(hashRestored).toBe(hashA);
  });

  it('BG-4: 0-Boss / 1-Boss baseline parity & 98 CardModifiers keys contract', () => {
    const modifiers = createDefaultCardModifiers();
    expect(Object.keys(modifiers)).toHaveLength(98);

    // 0-Boss baseline deterministic twin-run
    const s0a = createSimState(16740, { totalTides: 5, enableUpgrades: false });
    const s0b = createSimState(16740, { totalTides: 5, enableUpgrades: false });
    for (let t = 0; t < 300; t += 1) {
      stepSim(s0a, { aimX: TURRET_X, aimY: 240, holdFire: true });
      stepSim(s0b, { aimX: TURRET_X, aimY: 240, holdFire: true });
      const { oobCount, nanCount } = assertInBoundsAndFinite(s0a);
      expect(oobCount).toBe(0);
      expect(nanCount).toBe(0);
    }
    expect(hashSimState(s0b)).toBe(hashSimState(s0a));

    // 1-Boss mid-road baseline deterministic twin-run (interior Boss with ample wall clearance)
    const run1Boss = (seed: number): string => {
      const st = createArenaState(seed, 5);
      injectBoss(st, ROAD_MID_X, 180, { id: 1001, radius: BOSS_MIN_COLOSSAL_RADIUS, speed: 30, vy: 30 });
      injectSpitter(st, ROAD_MID_X - 24, 340, { id: 1011, radius: 14 });
      injectSpitter(st, ROAD_MID_X + 24, 340, { id: 1012, radius: 14 });
      for (let t = 0; t < 240; t += 1) {
        stepSim(st, CEASE_FIRE_INPUT);
        const { oobCount, nanCount } = assertInBoundsAndFinite(st);
        expect(oobCount).toBe(0);
        expect(nanCount).toBe(0);
      }
      const { minRatio } = computeMinBossSpitterRatio(st);
      expect(minRatio).toBeGreaterThanOrEqual(0.75);
      return hashSimState(st);
    };
    expect(run1Boss(16741)).toBe(run1Boss(16741));
  });
});
