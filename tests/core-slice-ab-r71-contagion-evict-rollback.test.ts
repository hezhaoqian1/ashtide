import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  type Asher,
  type SimEvent,
  type SimState,
  type SlagContagionEvent,
  type TideConfig,
} from '../src/sim/index.ts';

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function draftCard(s: SimState, cardId: string): boolean {
  return applyUpgradeCard(s, cardId, FULL_POOL);
}

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `SliceAB第${tide}潮`,
  isBossTide: false,
  intermissionTicks: 0,
  groups: [
    {
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
      count: 0,
      spawnIntervalTicks: 10,
      startDelayTicks: 0,
      laneX: [TURRET_X],
    },
  ],
});

const makeAsher = (overrides: Partial<Asher> & { readonly id: number }): Asher => ({
  kind: 'ash-dragger',
  name: '痂灰蠕者',
  archetype: 'crawler',
  x: TURRET_X,
  y: 520,
  vx: 0,
  vy: 0,
  radius: 14,
  hp: 400,
  maxHp: 400,
  shield: 0,
  maxShield: 0,
  armor: 0,
  hardness: 0,
  speed: 0,
  contactDamage: 10,
  reward: 10,
  isBoss: false,
  formIndex: 0,
  hitFlashMs: 0,
  ...overrides,
});

function makeSim(
  seed: number,
  spec: Partial<typeof DEFAULT_TURRET_SPEC> = {},
  tide = 3,
): SimState {
  const s = createSimState(seed, {
    turretSpec: {
      ...DEFAULT_TURRET_SPEC,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      damage: 100,
      pierce: 0,
      projectileSpeed: 12_000,
      ...spec,
    },
    maxHp: 5000,
    enableUpgrades: false,
    upgradeCards: FULL_POOL,
    tideProvider: emptyTideProvider,
  });
  s.tide = tide;
  s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
  expect(draftCard(s, 'ballistics-ember-detonator')).toBe(true);
  expect(draftCard(s, 'ballistics-slag-contagion')).toBe(true);
  return s;
}

function addFillerCarriers(
  s: SimState,
  totalCharges: number,
  startId: number,
  baseTicks = 260,
): Asher[] {
  const created: Asher[] = [];
  let rem = totalCharges;
  let idx = 0;
  while (rem > 0) {
    const count = Math.min(3, rem);
    const carrier = makeAsher({
      id: startId + idx,
      x: TURRET_X - 200 + (idx % 6) * 28,
      y: 90 + Math.floor(idx / 6) * 24,
      hp: 400,
      maxHp: 400,
      emberChargeCount: count,
      emberChargeTicksLeft: baseTicks + idx * 5,
      emberLastAttachTick: -40 + idx,
    });
    created.push(carrier);
    s.ashers.push(carrier);
    rem -= count;
    idx += 1;
  }
  return created;
}

function sumLivingEmbers(s: SimState): number {
  let total = 0;
  for (const a of s.ashers) {
    if (a.hp > 0) {
      total += Math.max(0, Math.trunc(a.emberChargeCount ?? 0));
    }
  }
  return total;
}

function assertEmberInvariants(s: SimState, label: string): void {
  expect(
    s.ashers.every((a) => a.hp > 0),
    `${label}: state.ashers must contain 0 dead ghosts`,
  ).toBe(true);
  const em = s.expansionMods!;
  const livingSum = sumLivingEmbers(s);
  expect(em.globalEmberChargeCount, `${label}: globalEmberChargeCount === sum(living)`).toBe(livingSum);
  expect(em.globalEmberChargeCount, `${label}: globalEmberChargeCount <= maxGlobal`).toBeLessThanOrEqual(
    em.emberMaxGlobalCharges,
  );
  for (const a of s.ashers) {
    if ((a.emberChargeCount ?? 0) > 0) {
      expect(
        a.emberChargeTicksLeft ?? 0,
        `${label}: carrier ${a.id} must retain positive ticks left`,
      ).toBeGreaterThan(0);
    }
  }
}

function fireOneTick(s: SimState, aimX: number, aimY: number): readonly SimEvent[] {
  s.turret.fireCooldown = 0;
  return stepSim(s, { aimX, aimY, holdFire: true, throttleTier: 1 });
}

describe('Core Slice AB — R71-4 #36+#45 pre-eviction rollback on refresh-only contagion', () => {
  it('Case 1A (exact R71-4 repro): 40/40 global embers + refresh-only 3-stack neighbor preserves oldest ember & invariants without detonation', () => {
    const s = makeSim(710101);
    const oldest = makeAsher({
      id: 1001,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nb = makeAsher({
      id: 1002,
      x: TURRET_X + 45,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 60,
      emberLastAttachTick: -10,
    });
    const clean = makeAsher({
      id: 1003,
      x: TURRET_X,
      y: 720,
      hp: 20,
      maxHp: 100,
    });
    s.ashers.push(oldest, nb, clean);
    addFillerCarriers(s, 36, 1100, 260);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    const evs = fireOneTick(s, clean.x, clean.y);
    const contEvs = evs.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBe(1);
    expect(evs.filter((e) => e.type === 'ember_detonate').length).toBe(0);

    // Blight damage hit nb, timer refreshed, stack capped at maxPerTarget - 1 = 3
    expect(nb.hp).toBeLessThan(400);
    expect(nb.emberChargeCount).toBe(3);
    expect(nb.emberChargeTicksLeft ?? 0).toBeGreaterThanOrEqual(170);

    // Oldest ember is preserved (rolled back cleanly, NOT evaporated to 0)
    expect(oldest.emberChargeCount).toBe(1);
    expect(oldest.emberChargeTicksLeft ?? 0).toBeGreaterThanOrEqual(45);
    expect(s.expansionMods!.globalEmberChargeCount).toBe(40);
    assertEmberInvariants(s, 'Case 1A');
  });

  it('Case 1B: refresh-only contagion at 40/40 does NOT falsely consume per-projectile ember quota (2/2 cap remains available for real attaches)', () => {
    const s = makeSim(710102, { damage: 100, pierce: 4, projectileSpeed: 600 });
    const oldest0 = makeAsher({
      id: 1201,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 120,
      emberLastAttachTick: -120,
    });
    const oldest1 = makeAsher({
      id: 1202,
      x: TURRET_X - 170,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 130,
      emberLastAttachTick: -110,
    });
    const k1 = makeAsher({ id: 1211, x: TURRET_X, y: 760, hp: 20, maxHp: 100 });
    const nb1 = makeAsher({
      id: 1212,
      x: TURRET_X + 50,
      y: 760,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 240,
      emberLastAttachTick: -20,
    });
    const k2 = makeAsher({ id: 1213, x: TURRET_X, y: 560, hp: 20, maxHp: 100 });
    const nb2 = makeAsher({ id: 1214, x: TURRET_X + 50, y: 560, hp: 400, maxHp: 400 });
    const k3 = makeAsher({ id: 1215, x: TURRET_X, y: 360, hp: 20, maxHp: 100 });
    const nb3 = makeAsher({ id: 1216, x: TURRET_X + 50, y: 360, hp: 400, maxHp: 400 });
    const k4 = makeAsher({ id: 1217, x: TURRET_X, y: 160, hp: 20, maxHp: 100 });
    const nb4 = makeAsher({ id: 1218, x: TURRET_X + 50, y: 160, hp: 400, maxHp: 400 });

    s.ashers.push(oldest0, oldest1, k1, nb1, k2, nb2, k3, nb3, k4, nb4);
    addFillerCarriers(s, 35, 1300, 320);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    s.turret.fireCooldown = 0;
    const evs: SimEvent[] = [];
    let checkedAfterK1 = false;
    for (let t = 0; t < 85; t += 1) {
      if (t > 0) s.turret.fireCooldown = 999;
      evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 }));
      if (!checkedAfterK1 && k1.hp <= 0) {
        checkedAfterK1 = true;
        // Immediately after k1 refresh-only contagion, oldest0 MUST still hold its 1 ember
        expect(oldest0.emberChargeCount).toBe(1);
        expect(nb1.emberChargeCount).toBe(3);
        expect(nb1.hp).toBeLessThan(400);
        assertEmberInvariants(s, 'Case 1B post-k1');
      }
    }
    expect(checkedAfterK1).toBe(true);
    // k1 (refresh-only) did NOT consume quota -> k2 & k3 BOTH attach + blight, k4 capped at 2/2
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(3);
    expect(nb1.emberChargeCount).toBe(3);
    expect(nb2.emberChargeCount).toBe(1);
    expect(nb2.hp).toBeLessThan(400);
    expect(nb3.emberChargeCount).toBe(1);
    expect(nb3.hp).toBeLessThan(400);
    expect(nb4.emberChargeCount ?? 0).toBe(0);
    expect(nb4.hp).toBe(400);
    expect(oldest0.emberChargeCount).toBe(0);
    expect(oldest1.emberChargeCount).toBe(0);
    assertEmberInvariants(s, 'Case 1B final');
  });

  it('Case 1C: refresh-only contagion at 40/40 does NOT falsely consume per-volley ember quota (3/3 cap remains available for siblings)', () => {
    const s = makeSim(710103);
    const oldestList: Asher[] = [];
    for (let i = 0; i < 4; i += 1) {
      oldestList.push(
        makeAsher({
          id: 1400 + i,
          x: TURRET_X - 210 + i * 24,
          y: 120,
          hp: 400,
          maxHp: 400,
          emberChargeCount: 1,
          emberChargeTicksLeft: 80 + i * 5,
          emberLastAttachTick: -100 + i,
        }),
      );
    }
    const coords: readonly [number, number][] = [
      [110, 680],
      [270, 680],
      [430, 680],
      [180, 460],
      [360, 460],
    ];
    const neighbors: Asher[] = [];
    s.ashers.push(...oldestList);
    for (let i = 0; i < coords.length; i += 1) {
      const [kx, ky] = coords[i]!;
      const victim = makeAsher({ id: 1420 + i * 2, x: kx, y: ky, hp: 20, maxHp: 100 });
      const nb = makeAsher({
        id: 1421 + i * 2,
        x: kx,
        y: ky - 35,
        hp: 400,
        maxHp: 400,
        ...(i === 0 ? { emberChargeCount: 3, emberChargeTicksLeft: 105, emberLastAttachTick: -10 } : {}),
      });
      neighbors.push(nb);
      s.ashers.push(victim, nb);
      s.projectiles.push({
        id: 9600 + i,
        weaponId: s.turret.spec.id,
        x: kx,
        y: ky + 30,
        prevX: kx,
        prevY: ky + 30,
        vx: 0,
        vy: -2400,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
        volleyId: 77,
        emberVolleyId: 77,
      });
    }
    addFillerCarriers(s, 33, 1500, 260);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(neighbors[0]!.hp).toBeLessThan(400);
    expect(neighbors[0]!.emberChargeCount).toBe(3);

    // k0 did NOT consume volley quota -> k1, k2, k3 ALL transfer 1 ember (3/3); k4 capped at 0
    expect(neighbors[1]!.emberChargeCount).toBe(1);
    expect(neighbors[2]!.emberChargeCount).toBe(1);
    expect(neighbors[3]!.emberChargeCount).toBe(1);
    expect(neighbors[4]!.emberChargeCount ?? 0).toBe(0);
    expect(oldestList[0]!.emberChargeCount).toBe(0);
    expect(oldestList[1]!.emberChargeCount).toBe(0);
    expect(oldestList[2]!.emberChargeCount).toBe(0);
    expect(oldestList[3]!.emberChargeCount).toBe(1);
    assertEmberInvariants(s, 'Case 1C');
  });

  it('Case 1D (red-team guard): refresh-only contagion killing another 3-stack neighbor restores oldest via relative +1 without leaking dead charges', () => {
    const s = makeSim(710104);
    const oldest = makeAsher({
      id: 1601,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nbSurvive = makeAsher({
      id: 1602,
      x: TURRET_X + 35,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 90,
      emberLastAttachTick: -10,
    });
    const nbDie = makeAsher({
      id: 1603,
      x: TURRET_X - 35,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 3,
      emberChargeTicksLeft: 95,
      emberLastAttachTick: -10,
    });
    const clean = makeAsher({ id: 1604, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    s.ashers.push(oldest, nbSurvive, nbDie, clean);
    addFillerCarriers(s, 33, 1700, 260);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    const evs = fireOneTick(s, clean.x, clean.y);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBeGreaterThanOrEqual(1);
    expect(nbDie.hp).toBeLessThanOrEqual(0);
    expect(s.ashers.some((a) => a.id === nbDie.id)).toBe(false);
    expect(oldest.emberChargeCount).toBe(1);
    expect(nbSurvive.emberChargeCount).toBe(3);
    // 40 - 3 (nbDie died) = 37, NOT blindly overwritten back to prevGlobalCount=40
    expect(s.expansionMods!.globalEmberChargeCount).toBe(37);
    assertEmberInvariants(s, 'Case 1D');
  });

  it('Case 1E (under-cap parity): refresh-only contagion below global cap skips #36 fallback detonation and does NOT consume projectile quota', () => {
    const s = makeSim(710105, { damage: 100, pierce: 4, projectileSpeed: 600 });
    const k1 = makeAsher({ id: 1801, x: TURRET_X, y: 760, hp: 20, maxHp: 100 });
    const nb1 = makeAsher({
      id: 1802,
      x: TURRET_X + 45,
      y: 760,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 120,
      emberLastAttachTick: -20,
    });
    const k2 = makeAsher({ id: 1803, x: TURRET_X, y: 560, hp: 20, maxHp: 100 });
    const nb2 = makeAsher({ id: 1804, x: TURRET_X + 45, y: 560, hp: 400, maxHp: 400 });
    const k3 = makeAsher({ id: 1805, x: TURRET_X, y: 360, hp: 20, maxHp: 100 });
    const nb3 = makeAsher({ id: 1806, x: TURRET_X + 45, y: 360, hp: 400, maxHp: 400 });
    s.ashers.push(k1, nb1, k2, nb2, k3, nb3);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 3;

    s.turret.fireCooldown = 0;
    const evs: SimEvent[] = [];
    for (let t = 0; t < 70; t += 1) {
      if (t > 0) s.turret.fireCooldown = 999;
      evs.push(...stepSim(s, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 }));
    }
    expect(evs.filter((e) => e.type === 'ember_detonate').length).toBe(0);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(3);
    expect(nb1.emberChargeCount).toBe(3);
    expect(nb1.hp).toBeLessThan(400);
    expect(nb2.emberChargeCount).toBe(1);
    expect(nb3.emberChargeCount).toBe(1);
    expect(s.expansionMods!.globalEmberChargeCount).toBe(5);
    assertEmberInvariants(s, 'Case 1E');
  });

  it('Case 2: actual ember added at 40/40 keeps oldest evicted, increments neighbor, and consumes projectile/volley quota', () => {
    // 2A: Single shot to neighbor at < 3 charges (2 -> 3)
    const s = makeSim(710201);
    const oldest = makeAsher({
      id: 2001,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nb = makeAsher({
      id: 2002,
      x: TURRET_X + 45,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 2,
      emberChargeTicksLeft: 80,
      emberLastAttachTick: -20,
    });
    const clean = makeAsher({ id: 2003, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    s.ashers.push(oldest, nb, clean);
    addFillerCarriers(s, 37, 2100, 260);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    const evs = fireOneTick(s, clean.x, clean.y);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(oldest.emberChargeCount).toBe(0);
    expect(oldest.emberChargeTicksLeft).toBe(0);
    expect(nb.emberChargeCount).toBe(3);
    expect(nb.hp).toBeLessThan(400);
    expect(s.expansionMods!.globalEmberChargeCount).toBe(40);
    assertEmberInvariants(s, 'Case 2A');

    // 2B: Volley quota IS consumed when k0 actually adds an ember at 40/40 (k0=1/3, k1=2/3, k2=3/3, k3 blocked)
    const sV = makeSim(710202);
    const oldestV: Asher[] = [];
    for (let i = 0; i < 4; i += 1) {
      oldestV.push(
        makeAsher({
          id: 2200 + i,
          x: TURRET_X - 210 + i * 24,
          y: 120,
          hp: 400,
          maxHp: 400,
          emberChargeCount: 1,
          emberChargeTicksLeft: 80 + i * 5,
          emberLastAttachTick: -100 + i,
        }),
      );
    }
    const coordsV: readonly [number, number][] = [
      [110, 680],
      [270, 680],
      [430, 680],
      [270, 460],
    ];
    const nbsV: Asher[] = [];
    sV.ashers.push(...oldestV);
    for (let i = 0; i < coordsV.length; i += 1) {
      const [kx, ky] = coordsV[i]!;
      const victim = makeAsher({ id: 2220 + i * 2, x: kx, y: ky, hp: 20, maxHp: 100 });
      const nbV = makeAsher({ id: 2221 + i * 2, x: kx, y: ky - 35, hp: 400, maxHp: 400 });
      nbsV.push(nbV);
      sV.ashers.push(victim, nbV);
      sV.projectiles.push({
        id: 9700 + i,
        weaponId: sV.turret.spec.id,
        x: kx,
        y: ky + 30,
        prevX: kx,
        prevY: ky + 30,
        vx: 0,
        vy: -2400,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
        volleyId: 88,
        emberVolleyId: 88,
      });
    }
    addFillerCarriers(sV, 36, 2300, 260);
    sV.expansionMods!.emberMaxGlobalCharges = 40;
    sV.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sV)).toBe(40);

    const evsV = stepSim(sV, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(evsV.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nbsV[0]!.emberChargeCount).toBe(1);
    expect(nbsV[1]!.emberChargeCount).toBe(1);
    expect(nbsV[2]!.emberChargeCount).toBe(1);
    expect(nbsV[3]!.emberChargeCount ?? 0).toBe(0);
    expect(oldestV[0]!.emberChargeCount).toBe(0);
    expect(oldestV[1]!.emberChargeCount).toBe(0);
    expect(oldestV[2]!.emberChargeCount).toBe(0);
    expect(oldestV[3]!.emberChargeCount).toBe(1);
    assertEmberInvariants(sV, 'Case 2B');
  });

  it('Case 3: neighbor receives +1 ember AND another ember-carrying neighbor dies from contagion blight -> lazy eviction avoids needless evict & sum(living) === global', () => {
    // 3A: Receiver visited FIRST (39 -> 40), then dying 2-stack carrier dies (40 -> 38 <= 39)
    const sA = makeSim(710301);
    const oldestA = makeAsher({
      id: 3001,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nbReceiveA = makeAsher({
      id: 3002,
      x: TURRET_X + 30,
      y: 720,
      hp: 400,
      maxHp: 400,
    });
    const nbDieA = makeAsher({
      id: 3003,
      x: TURRET_X - 55,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 2,
      emberChargeTicksLeft: 100,
      emberLastAttachTick: -20,
    });
    const cleanA = makeAsher({ id: 3004, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    sA.ashers.push(oldestA, nbReceiveA, nbDieA, cleanA);
    addFillerCarriers(sA, 37, 3100, 260);
    sA.expansionMods!.emberMaxGlobalCharges = 40;
    sA.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sA)).toBe(40);

    const evsA = fireOneTick(sA, cleanA.x, cleanA.y);
    expect(evsA.filter((e) => e.type === 'slag_contagion').length).toBeGreaterThanOrEqual(1);
    expect(oldestA.emberChargeCount).toBe(0);
    expect(nbReceiveA.emberChargeCount).toBe(1);
    expect(nbDieA.hp).toBeLessThanOrEqual(0);
    expect(sA.ashers.some((a) => a.id === nbDieA.id)).toBe(false);
    expect(sA.expansionMods!.globalEmberChargeCount).toBe(38);
    assertEmberInvariants(sA, 'Case 3A');

    // 3B: Reverse visit order — dying 3-stack carrier visited FIRST (40 -> 37 via death release),
    // then receiver visited SECOND takes freed slot (37 -> 38) WITHOUT needlessly evicting oldestB,
    // while still consuming projectile ember quota because nbReceiveB legitimately gained +1 charge.
    const sB = makeSim(710302, { pierce: 1 });
    const oldestB = makeAsher({
      id: 3201,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nbDieB = makeAsher({
      id: 3202,
      x: TURRET_X + 30,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 3,
      emberChargeTicksLeft: 100,
      emberLastAttachTick: -20,
    });
    const nbReceiveB = makeAsher({
      id: 3203,
      x: TURRET_X - 55,
      y: 720,
      hp: 400,
      maxHp: 400,
    });
    const cleanB = makeAsher({ id: 3204, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    sB.ashers.push(oldestB, nbDieB, nbReceiveB, cleanB);
    addFillerCarriers(sB, 36, 3300, 260);
    sB.expansionMods!.emberMaxGlobalCharges = 40;
    sB.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sB)).toBe(40);

    const evsB = fireOneTick(sB, cleanB.x, cleanB.y);
    expect(evsB.filter((e) => e.type === 'slag_contagion').length).toBeGreaterThanOrEqual(1);
    expect(oldestB.emberChargeCount).toBe(1);
    expect(nbReceiveB.emberChargeCount).toBe(1);
    expect(nbDieB.hp).toBeLessThanOrEqual(0);
    expect(sB.ashers.some((a) => a.id === nbDieB.id)).toBe(false);
    // 40 - 3 (nbDieB died) + 1 (nbReceiveB attached into freed slot) = 38; oldestB preserved!
    expect(sB.expansionMods!.globalEmberChargeCount).toBe(38);
    expect(sB.projectiles.length).toBe(1);
    expect(sB.projectiles[0]!.emberPlantsCount).toBe(1);
    assertEmberInvariants(sB, 'Case 3B');
  });

  it('Case 4: oldest itself dies from contagion blight (depth-2) when no new ember was added -> NEVER restore onto dead oldest, 0 leaks', () => {
    // 4A: oldest starts at 1 ember
    const sA = makeSim(710401);
    const cleanA = makeAsher({ id: 4001, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbDieA = makeAsher({
      id: 4002,
      x: TURRET_X + 60,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 3,
      emberChargeTicksLeft: 100,
      emberLastAttachTick: -20,
    });
    // Placed outside depth-1 radius of clean (125 > 96.5), inside depth-2 radius of nbDie (65 <= 96.5)
    const oldestA = makeAsher({
      id: 4003,
      x: TURRET_X + 125,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 1,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    sA.ashers.push(cleanA, nbDieA, oldestA);
    addFillerCarriers(sA, 36, 4100, 260);
    sA.expansionMods!.emberMaxGlobalCharges = 40;
    sA.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sA)).toBe(40);

    const evsA = fireOneTick(sA, cleanA.x, cleanA.y);
    const contA = evsA.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contA.length).toBe(2);
    expect(contA.some((e) => e.chainDepth === 1)).toBe(true);
    expect(contA.some((e) => e.chainDepth === 2)).toBe(true);
    expect(nbDieA.hp).toBeLessThanOrEqual(0);
    expect(oldestA.hp).toBeLessThanOrEqual(0);
    expect(oldestA.emberChargeCount).toBe(0);
    expect(sA.ashers.some((a) => a.id === oldestA.id)).toBe(false);
    expect(sA.ashers.some((a) => a.id === nbDieA.id)).toBe(false);
    expect(sA.expansionMods!.globalEmberChargeCount).toBe(36);
    assertEmberInvariants(sA, 'Case 4A');

    // 4B: oldest starts at 2 embers (1 pre-evicted, 1 released on death -> 0 restored)
    const sB = makeSim(710402);
    const cleanB = makeAsher({ id: 4201, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbDieB = makeAsher({
      id: 4202,
      x: TURRET_X + 60,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 3,
      emberChargeTicksLeft: 100,
      emberLastAttachTick: -20,
    });
    const oldestB = makeAsher({
      id: 4203,
      x: TURRET_X + 125,
      y: 720,
      hp: 5,
      maxHp: 100,
      emberChargeCount: 2,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    sB.ashers.push(cleanB, nbDieB, oldestB);
    addFillerCarriers(sB, 35, 4300, 260);
    sB.expansionMods!.emberMaxGlobalCharges = 40;
    sB.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sB)).toBe(40);

    const evsB = fireOneTick(sB, cleanB.x, cleanB.y);
    expect(evsB.filter((e) => e.type === 'slag_contagion').length).toBe(2);
    expect(oldestB.hp).toBeLessThanOrEqual(0);
    expect(oldestB.emberChargeCount).toBe(0);
    expect(sB.ashers.some((a) => a.id === oldestB.id)).toBe(false);
    expect(sB.expansionMods!.globalEmberChargeCount).toBe(35);
    assertEmberInvariants(sB, 'Case 4B');
  });

  it('Case 5A ([P2-1] 3-stack oldest inside Depth-1 radius): refresh-only does NOT touch emberLastAttachTick or consume projectile/volley quota', () => {
    // 5A-1: Piercing projectile (2/2 cap) — k1's neighbor nb1 IS the global 3-stack oldest carrier!
    const sP = makeSim(710501, { damage: 100, pierce: 4, projectileSpeed: 600 });
    const nb1 = makeAsher({
      id: 5101,
      x: TURRET_X + 35,
      y: 760,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 80,
      emberLastAttachTick: -100,
    });
    const oldest2 = makeAsher({
      id: 5102,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 120,
      emberLastAttachTick: -90,
    });
    const oldest3 = makeAsher({
      id: 5103,
      x: TURRET_X - 170,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 130,
      emberLastAttachTick: -80,
    });
    const k1 = makeAsher({ id: 5111, x: TURRET_X, y: 760, hp: 20, maxHp: 100 });
    const k2 = makeAsher({ id: 5112, x: TURRET_X, y: 560, hp: 20, maxHp: 100 });
    const nb2 = makeAsher({ id: 5113, x: TURRET_X + 35, y: 560, hp: 400, maxHp: 400 });
    const k3 = makeAsher({ id: 5114, x: TURRET_X, y: 360, hp: 20, maxHp: 100 });
    const nb3 = makeAsher({ id: 5115, x: TURRET_X + 35, y: 360, hp: 400, maxHp: 400 });
    const k4 = makeAsher({ id: 5116, x: TURRET_X, y: 160, hp: 20, maxHp: 100 });
    const nb4 = makeAsher({ id: 5117, x: TURRET_X + 35, y: 160, hp: 400, maxHp: 400 });
    sP.ashers.push(nb1, oldest2, oldest3, k1, k2, nb2, k3, nb3, k4, nb4);
    addFillerCarriers(sP, 35, 5200, 320);
    sP.expansionMods!.emberMaxGlobalCharges = 40;
    sP.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sP)).toBe(40);

    sP.turret.fireCooldown = 0;
    const evsP: SimEvent[] = [];
    let checkedPostK1 = false;
    for (let t = 0; t < 85; t += 1) {
      if (t > 0) sP.turret.fireCooldown = 999;
      evsP.push(...stepSim(sP, { aimX: TURRET_X, aimY: 100, holdFire: true, throttleTier: 1 }));
      if (!checkedPostK1 && k1.hp <= 0) {
        checkedPostK1 = true;
        // nb1 stayed 3-stack refresh-only: emberLastAttachTick MUST NOT be overwritten
        expect(nb1.emberChargeCount).toBe(3);
        expect(nb1.emberLastAttachTick).toBe(-100);
        expect(nb1.emberChargeTicksLeft ?? 0).toBeGreaterThanOrEqual(175);
        expect(nb1.hp).toBeLessThan(400);
        expect(oldest2.emberChargeCount).toBe(1);
        assertEmberInvariants(sP, 'Case 5A-1 post-k1');
      }
    }
    expect(checkedPostK1).toBe(true);
    // k1 did NOT consume projectile quota -> k2 & k3 BOTH attach +1 ember (2/2), k4 capped
    expect(evsP.filter((e) => e.type === 'slag_contagion').length).toBe(3);
    expect(evsP.filter((e) => e.type === 'ember_detonate').length).toBe(0);
    expect(nb1.emberChargeCount).toBe(3);
    expect(nb1.emberLastAttachTick).toBe(-100);
    expect(nb2.emberChargeCount).toBe(1);
    expect(nb3.emberChargeCount).toBe(1);
    expect(nb4.emberChargeCount ?? 0).toBe(0);
    expect(nb4.hp).toBe(400);
    expect(oldest2.emberChargeCount).toBe(0);
    expect(oldest3.emberChargeCount).toBe(0);
    assertEmberInvariants(sP, 'Case 5A-1 final');

    // 5A-2: Multi-pellet volley (3/3 cap) — k0's neighbor nb0 IS the global 3-stack oldest carrier!
    const sV = makeSim(710502);
    const oldestV: Asher[] = [];
    for (let i = 0; i < 4; i += 1) {
      oldestV.push(
        makeAsher({
          id: 5300 + i,
          x: TURRET_X - 210 + i * 24,
          y: 120,
          hp: 400,
          maxHp: 400,
          emberChargeCount: 1,
          emberChargeTicksLeft: 95 + i * 5,
          emberLastAttachTick: -90 + i,
        }),
      );
    }
    const coordsV: readonly [number, number][] = [
      [110, 680],
      [270, 680],
      [430, 680],
      [180, 460],
      [360, 460],
    ];
    const nbsV: Asher[] = [];
    sV.ashers.push(...oldestV);
    for (let i = 0; i < coordsV.length; i += 1) {
      const [kx, ky] = coordsV[i]!;
      const victim = makeAsher({ id: 5320 + i * 2, x: kx, y: ky, hp: 20, maxHp: 100 });
      const nb = makeAsher({
        id: 5321 + i * 2,
        x: kx,
        y: ky - 35,
        hp: 400,
        maxHp: 400,
        ...(i === 0 ? { emberChargeCount: 3, emberChargeTicksLeft: 55, emberLastAttachTick: -100 } : {}),
      });
      nbsV.push(nb);
      sV.ashers.push(victim, nb);
      sV.projectiles.push({
        id: 9800 + i,
        weaponId: sV.turret.spec.id,
        x: kx,
        y: ky + 30,
        prevX: kx,
        prevY: ky + 30,
        vx: 0,
        vy: -2400,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
        volleyId: 79,
        emberVolleyId: 79,
      });
    }
    addFillerCarriers(sV, 33, 5400, 260);
    sV.expansionMods!.emberMaxGlobalCharges = 40;
    sV.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(sV)).toBe(40);

    const evsV = stepSim(sV, { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(evsV.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nbsV[0]!.emberChargeCount).toBe(3);
    expect(nbsV[0]!.emberLastAttachTick).toBe(-100);
    expect(nbsV[0]!.hp).toBeLessThan(400);
    // k0 did NOT consume volley quota -> k1, k2, k3 ALL transfer +1 ember (3/3), k4 capped
    expect(nbsV[1]!.emberChargeCount).toBe(1);
    expect(nbsV[2]!.emberChargeCount).toBe(1);
    expect(nbsV[3]!.emberChargeCount).toBe(1);
    expect(nbsV[4]!.emberChargeCount ?? 0).toBe(0);
    expect(oldestV[0]!.emberChargeCount).toBe(0);
    expect(oldestV[1]!.emberChargeCount).toBe(0);
    expect(oldestV[2]!.emberChargeCount).toBe(0);
    expect(oldestV[3]!.emberChargeCount).toBe(1);
    assertEmberInvariants(sV, 'Case 5A-2');
  });

  it('Case 5B ([P2-1] 2 neighbors: 3-stack oldest at dist 30 + clean nb2 at dist 50): nb1 stays 3-stack, nb2 gets +1 by evicting non-nb2 oldest, sum === 40', () => {
    // 5B-1: distant secondOldest (< 180) becomes oldest after nb1 refreshes 50 -> 180
    const s = makeSim(710503);
    const nb1 = makeAsher({
      id: 5501,
      x: TURRET_X + 30,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nb2 = makeAsher({
      id: 5502,
      x: TURRET_X - 50,
      y: 720,
      hp: 400,
      maxHp: 400,
    });
    const secondOldest = makeAsher({
      id: 5503,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 120,
      emberLastAttachTick: -80,
    });
    const clean = makeAsher({ id: 5504, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    s.ashers.push(nb1, nb2, secondOldest, clean);
    addFillerCarriers(s, 36, 5600, 260);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    const evs = fireOneTick(s, clean.x, clean.y);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(evs.filter((e) => e.type === 'ember_detonate').length).toBe(0);
    // nb1 stays 3-stack (refreshed, emberLastAttachTick untouched); nb2 is NOT starved and gets +1 by evicting secondOldest
    expect(nb1.emberChargeCount).toBe(3);
    expect(nb1.emberLastAttachTick).toBe(-100);
    expect(nb1.emberChargeTicksLeft).toBe(180);
    expect(nb1.hp).toBeLessThan(400);
    expect(nb2.emberChargeCount).toBe(1);
    expect(nb2.emberChargeTicksLeft).toBe(180);
    expect(nb2.emberLastAttachTick).toBe(s.tick);
    expect(nb2.hp).toBeLessThan(400);
    expect(secondOldest.emberChargeCount).toBe(0);
    expect(secondOldest.emberChargeTicksLeft).toBe(0);
    expect(s.expansionMods!.globalEmberChargeCount).toBe(40);
    assertEmberInvariants(s, 'Case 5B-1');

    // 5B-2: when all distant fillers have ticksLeft >= 260 (> 180), nb2 is STILL not starved (lazily evicts nb1 3 -> 2, nb2 0 -> 1, sum === 40)
    const s2 = makeSim(710504);
    const nb1b = makeAsher({
      id: 5701,
      x: TURRET_X + 30,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 3,
      emberChargeTicksLeft: 50,
      emberLastAttachTick: -100,
    });
    const nb2b = makeAsher({
      id: 5702,
      x: TURRET_X - 50,
      y: 720,
      hp: 400,
      maxHp: 400,
    });
    const clean2 = makeAsher({ id: 5703, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    s2.ashers.push(nb1b, nb2b, clean2);
    addFillerCarriers(s2, 37, 5800, 260);
    s2.expansionMods!.emberMaxGlobalCharges = 40;
    s2.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s2)).toBe(40);

    const evs2 = fireOneTick(s2, clean2.x, clean2.y);
    expect(evs2.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nb2b.emberChargeCount).toBe(1);
    expect(nb2b.emberLastAttachTick).toBe(s2.tick);
    expect(nb1b.emberChargeCount).toBe(2);
    expect(nb1b.emberChargeTicksLeft).toBe(180);
    expect(nb1b.emberLastAttachTick).toBe(-100);
    expect(s2.expansionMods!.globalEmberChargeCount).toBe(40);
    assertEmberInvariants(s2, 'Case 5B-2');
  });

  it('Case 5C ([P2-1] 1-stack oldest with ticksLeft = 250 > 180 in Depth-1 radius): evicts different carrier (a.id !== nb.id), upgrades 1 -> 2, preserves ticksLeft = 250', () => {
    // 5C-1: 40/40 with another living carrier -> evicts otherOldest, upgrades nb 1 -> 2, preserves ticksLeft = 250
    const s = makeSim(710505);
    const nb = makeAsher({
      id: 5901,
      x: TURRET_X + 30,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 251, // decrements to 250 at start of tick 1 before projectile impact
      emberLastAttachTick: -100,
    });
    const otherOldest = makeAsher({
      id: 5902,
      x: TURRET_X - 200,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 261,
      emberLastAttachTick: -90,
    });
    const clean = makeAsher({ id: 5903, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    s.ashers.push(nb, otherOldest, clean);
    addFillerCarriers(s, 38, 6000, 280);
    s.expansionMods!.emberMaxGlobalCharges = 40;
    s.expansionMods!.globalEmberChargeCount = 40;
    expect(sumLivingEmbers(s)).toBe(40);

    const evs = fireOneTick(s, clean.x, clean.y);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nb.emberChargeCount).toBe(2);
    expect(nb.emberChargeTicksLeft).toBe(250);
    expect(nb.emberLastAttachTick).toBe(s.tick);
    expect(nb.hp).toBeLessThan(400);
    expect(otherOldest.emberChargeCount).toBe(0);
    expect(otherOldest.emberChargeTicksLeft).toBe(0);
    expect(s.expansionMods!.globalEmberChargeCount).toBe(40);
    assertEmberInvariants(s, 'Case 5C-1');

    // 5C-2: Sole carrier at custom maxGlobal = 1 -> cannot self-evict (a.id !== nb.id), preserves 1 stack, ticksLeft = 250, emberLastAttachTick & 0 projectile quota
    const sSole = makeSim(710506, { pierce: 1 });
    const nbSole = makeAsher({
      id: 6101,
      x: TURRET_X + 30,
      y: 720,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 1,
      emberChargeTicksLeft: 251,
      emberLastAttachTick: -100,
    });
    const cleanSole = makeAsher({ id: 6102, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    sSole.ashers.push(nbSole, cleanSole);
    sSole.expansionMods!.emberMaxGlobalCharges = 1;
    sSole.expansionMods!.globalEmberChargeCount = 1;

    const evsSole = fireOneTick(sSole, cleanSole.x, cleanSole.y);
    expect(evsSole.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nbSole.emberChargeCount).toBe(1);
    expect(nbSole.emberChargeTicksLeft).toBe(250);
    expect(nbSole.emberLastAttachTick).toBe(-100);
    expect(nbSole.hp).toBeLessThan(400);
    expect(sSole.expansionMods!.globalEmberChargeCount).toBe(1);
    expect(sSole.projectiles.length).toBe(1);
    expect(sSole.projectiles[0]!.emberPlantsCount ?? 0).toBe(0);
    assertEmberInvariants(sSole, 'Case 5C-2');
  });

  it('Case 5: twin-run determinism holds identically across refresh-only, attach, lethal-carrier, dead-oldest, and in-radius-oldest scenarios', () => {
    const runScenario = (
      mode:
        | 'refresh'
        | 'attach'
        | 'mixed_kill'
        | 'dead_oldest'
        | 'oldest_3stack_in_radius'
        | 'oldest_3stack_plus_clean'
        | 'oldest_1stack_gt180',
    ): { hash: string; evJson: string } => {
      const s = makeSim(710500);
      const clean = makeAsher({ id: 5001, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
      if (mode === 'refresh') {
        const oldest = makeAsher({ id: 5002, x: TURRET_X - 200, y: 120, hp: 400, maxHp: 400, emberChargeCount: 1, emberChargeTicksLeft: 50, emberLastAttachTick: -100 });
        const nb = makeAsher({ id: 5003, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400, emberChargeCount: 3, emberChargeTicksLeft: 60, emberLastAttachTick: -10 });
        s.ashers.push(oldest, nb, clean);
        addFillerCarriers(s, 36, 5100, 260);
      } else if (mode === 'attach') {
        const oldest = makeAsher({ id: 5002, x: TURRET_X - 200, y: 120, hp: 400, maxHp: 400, emberChargeCount: 1, emberChargeTicksLeft: 50, emberLastAttachTick: -100 });
        const nb = makeAsher({ id: 5003, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400, emberChargeCount: 2, emberChargeTicksLeft: 80, emberLastAttachTick: -20 });
        s.ashers.push(oldest, nb, clean);
        addFillerCarriers(s, 37, 5100, 260);
      } else if (mode === 'mixed_kill') {
        const oldest = makeAsher({ id: 5002, x: TURRET_X - 200, y: 120, hp: 400, maxHp: 400, emberChargeCount: 1, emberChargeTicksLeft: 50, emberLastAttachTick: -100 });
        const nbRec = makeAsher({ id: 5003, x: TURRET_X + 30, y: 720, hp: 400, maxHp: 400 });
        const nbDie = makeAsher({ id: 5004, x: TURRET_X - 55, y: 720, hp: 5, maxHp: 100, emberChargeCount: 2, emberChargeTicksLeft: 100, emberLastAttachTick: -20 });
        s.ashers.push(oldest, nbRec, nbDie, clean);
        addFillerCarriers(s, 37, 5100, 260);
      } else if (mode === 'dead_oldest') {
        const nbDie = makeAsher({ id: 5002, x: TURRET_X + 60, y: 720, hp: 5, maxHp: 100, emberChargeCount: 3, emberChargeTicksLeft: 100, emberLastAttachTick: -20 });
        const oldest = makeAsher({ id: 5003, x: TURRET_X + 125, y: 720, hp: 5, maxHp: 100, emberChargeCount: 1, emberChargeTicksLeft: 50, emberLastAttachTick: -100 });
        s.ashers.push(clean, nbDie, oldest);
        addFillerCarriers(s, 36, 5100, 260);
      } else if (mode === 'oldest_3stack_in_radius') {
        const nb = makeAsher({ id: 5002, x: TURRET_X + 30, y: 720, hp: 400, maxHp: 400, emberChargeCount: 3, emberChargeTicksLeft: 50, emberLastAttachTick: -100 });
        s.ashers.push(nb, clean);
        addFillerCarriers(s, 37, 5100, 260);
      } else if (mode === 'oldest_3stack_plus_clean') {
        const nb1 = makeAsher({ id: 5002, x: TURRET_X + 30, y: 720, hp: 400, maxHp: 400, emberChargeCount: 3, emberChargeTicksLeft: 50, emberLastAttachTick: -100 });
        const nb2 = makeAsher({ id: 5003, x: TURRET_X - 50, y: 720, hp: 400, maxHp: 400 });
        const sec = makeAsher({ id: 5004, x: TURRET_X - 200, y: 120, hp: 400, maxHp: 400, emberChargeCount: 1, emberChargeTicksLeft: 120, emberLastAttachTick: -80 });
        s.ashers.push(nb1, nb2, sec, clean);
        addFillerCarriers(s, 36, 5100, 260);
      } else {
        const nb = makeAsher({ id: 5002, x: TURRET_X + 30, y: 720, hp: 400, maxHp: 400, emberChargeCount: 1, emberChargeTicksLeft: 251, emberLastAttachTick: -100 });
        const other = makeAsher({ id: 5003, x: TURRET_X - 200, y: 120, hp: 400, maxHp: 400, emberChargeCount: 1, emberChargeTicksLeft: 261, emberLastAttachTick: -90 });
        s.ashers.push(nb, other, clean);
        addFillerCarriers(s, 38, 5100, 280);
      }
      s.expansionMods!.emberMaxGlobalCharges = 40;
      s.expansionMods!.globalEmberChargeCount = 40;
      const evs = fireOneTick(s, clean.x, clean.y);
      assertEmberInvariants(s, `determinism-${mode}`);
      return { hash: hashSimState(s), evJson: JSON.stringify(evs) };
    };

    for (const mode of [
      'refresh',
      'attach',
      'mixed_kill',
      'dead_oldest',
      'oldest_3stack_in_radius',
      'oldest_3stack_plus_clean',
      'oldest_1stack_gt180',
    ] as const) {
      const r1 = runScenario(mode);
      const r2 = runScenario(mode);
      expect(r1.hash, `${mode}: twin state hash`).toBe(r2.hash);
      expect(r1.evJson, `${mode}: twin event stream`).toBe(r2.evJson);
    }
  });
});
