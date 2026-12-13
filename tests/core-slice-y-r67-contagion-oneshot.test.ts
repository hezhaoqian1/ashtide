import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type HitEvent,
  type SimEvent,
  type SimState,
  type SlagContagionEvent,
  type TideConfig,
} from '../src/sim/index.ts';
import {
  hasSlagContagionFiredForAsherExpansion,
  onAsherKilledExpansion,
  onMainHitAsherExpansion,
} from '../src/sim/cardsExpansion.ts';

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
  name: `SliceY第${tide}潮`,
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

function initSim(s: SimState, tide: number): SimState {
  s.tide = tide;
  s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
  return s;
}

const makeSim = (
  seed: number,
  spec: Partial<typeof DEFAULT_TURRET_SPEC> = {},
  tide = 5,
  maxHp = 5000,
  baseArmorShred = 0,
): SimState =>
  initSim(
    createSimState(seed, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        spreadRad: 0,
        heatSpreadRad: 0,
        critChance: 0,
        ...spec,
      },
      maxHp,
      baseArmorShred,
      enableUpgrades: false,
      upgradeCards: FULL_POOL,
      tideProvider: emptyTideProvider,
    }),
    tide,
  );

const makeRealTurret = (
  seed: number,
  id: keyof typeof TURRET_BY_ID,
  tide = 5,
): SimState => {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[id]);
  return initSim(
    createSimState(seed, {
      ...opts,
      turretSpec: {
        ...opts.turretSpec!,
        spreadRad: 0,
        heatSpreadRad: 0,
        critChance: 0,
      },
      enableUpgrades: false,
      upgradeCards: FULL_POOL,
      tideProvider: emptyTideProvider,
    }),
    tide,
  );
};

function fireOnce(
  s: SimState,
  aimX: number,
  aimY: number,
  ticks = 40,
  throttleTier: 0 | 1 | 2 | 3 = 1,
): SimEvent[] {
  const evs: SimEvent[] = [];
  s.turret.fireCooldown = 0;
  for (let t = 0; t < ticks; t += 1) {
    evs.push(...stepSim(s, { aimX, aimY, holdFire: t === 0, throttleTier }));
  }
  return evs;
}

function assertNoDeadGhosts(s: SimState, label: string): void {
  expect(
    s.ashers.every((a) => a.hp > 0),
    `${label}: state.ashers must contain 0 dead ghosts`,
  ).toBe(true);
}

describe('Core Slice Y — R67-1 #45 slag contagion one-shot kill ordering parity (all 8 sources)', () => {
  it('1) cinderlob mortar one-shot on clean target preserves -15% tax, creates burn zone, triggers #45, avoids #37 self-detonation, and compacts lethal neighbors', () => {
    const s = makeRealTurret(670101, 'cinderlob', 3);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-scorch-fuel-air')).toBe(true);

    // Mortar blastRadius=67, #45 radius=110*0.75=82.5px.
    // Place neighbor at dx=+84: outside mortar blast (67+14=81 < 84), inside #45 radius (82.5+14=96.5 >= 84).
    const clean = makeAsher({ id: 101, x: TURRET_X, y: 540, hp: 20, maxHp: 100 });
    const neighbor = makeAsher({ id: 102, x: TURRET_X + 84, y: 540, hp: 400, maxHp: 400 });
    const weakNeighbor = makeAsher({ id: 103, x: TURRET_X - 84, y: 540, hp: 5, maxHp: 100 });
    s.ashers.push(clean, neighbor, weakNeighbor);

    const evs = fireOnce(s, clean.x, clean.y, 45);
    const cleanHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 101);
    expect(cleanHit).toBeDefined();
    // Clean target direct tax preserved: 90 * 0.85 = 76.5
    expect(cleanHit!.damage).toBeCloseTo(90 * 0.85, 1);

    // #37 fuel-air must NOT self-detonate the newly created mortar burn zone
    expect(evs.filter((e) => e.type === 'fuel_air_blast').length).toBe(0);
    expect(s.burnZones.length).toBe(1);

    const contEvs = evs.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBe(1);
    expect(contEvs[0]!.chainDepth).toBe(1);
    expect(neighbor.hp).toBeLessThan(400);
    expect(neighbor.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(neighbor.scorchBurnDps ?? 0).toBeGreaterThan(0);
    // weakNeighbor died to blight damage and must be compacted out
    expect(s.ashers.some((a) => a.id === 103)).toBe(false);
    assertNoDeadGhosts(s, 'cinderlob');
  });

  it('2) #23 quench_cone one-shot on clean target triggers #45 contagion with quench slow and compacts lethal neighbors', () => {
    const s = makeSim(670102, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(s, 'chassis-quench-discharge')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);

    s.turret.heat = 80;
    s.turret.throttleTier = 1;
    // Aim cone straight up along TURRET_X (turret y~860). Target at (TURRET_X, 760) is inside cone (dist=100, reach=255).
    // At y=760 (dy=100), cone half-width is 100*tan(24deg)=44.5px; neighbor at x=TURRET_X+75 is outside cone (44.5+14=58.5 < 75) and inside #45 radius (82.5+14=96.5).
    const clean = makeAsher({ id: 201, x: TURRET_X, y: 760, hp: 10, maxHp: 100 });
    const neighbor = makeAsher({ id: 202, x: TURRET_X + 75, y: 760, hp: 400, maxHp: 400 });
    const weakNeighbor = makeAsher({ id: 203, x: TURRET_X - 75, y: 760, hp: 5, maxHp: 100 });
    s.ashers.push(clean, neighbor, weakNeighbor);

    const evs = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
    expect(evs.some((e) => e.type === 'quench_cone')).toBe(true);
    const contEvs = evs.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBe(1);
    expect(neighbor.hp).toBeLessThan(400);
    expect(neighbor.quenchSlowTicksLeft ?? 0).toBeGreaterThan(0);
    expect(s.ashers.some((a) => a.id === 203)).toBe(false);
    assertNoDeadGhosts(s, '#23 quench_cone');
  });

  it('3) #27 kiln_draft_bellows one-shot during active wind preserves -15% tax, triggers #45 burn spread, and stays 0 when wind inactive', () => {
    const s = makeSim(670103, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(s, 'tide-kiln-draft-bellows')).toBe(true);
    expect(draftCard(s, 'ballistics-slag-contagion')).toBe(true);
    s.expansionMods!.kilnDraftActiveTicks = 120;

    const clean = makeAsher({ id: 301, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const neighbor = makeAsher({ id: 302, x: TURRET_X + 55, y: 720, hp: 400, maxHp: 400 });
    s.ashers.push(clean, neighbor);

    const evs = fireOnce(s, clean.x, clean.y, 10);
    const cleanHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 301);
    expect(cleanHit).toBeDefined();
    expect(cleanHit!.damage).toBeCloseTo(85, 1);

    const contEvs = evs.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBe(1);
    expect(neighbor.hp).toBeLessThan(400);
    expect(neighbor.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(neighbor.scorchBurnDps ?? 0).toBeGreaterThan(0);
    assertNoDeadGhosts(s, '#27 active wind');

    // Negative control: wind inactive -> clean kill emits 0 contagion
    const sOff = makeSim(670104, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sOff, 'tide-kiln-draft-bellows')).toBe(true);
    expect(draftCard(sOff, 'ballistics-slag-contagion')).toBe(true);
    sOff.expansionMods!.kilnDraftActiveTicks = 0;
    const cleanOff = makeAsher({ id: 303, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbOff = makeAsher({ id: 304, x: TURRET_X + 55, y: 720, hp: 400, maxHp: 400 });
    sOff.ashers.push(cleanOff, nbOff);
    const evsOff = fireOnce(sOff, cleanOff.x, cleanOff.y, 10);
    expect(evsOff.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(nbOff.hp).toBe(400);
  });

  it('4) #28 skewer_rupture one-shot on 2nd pierced target triggers #45 rupture spread WITHOUT self-buffing the killing blow and preserves -15% clean tax', () => {
    const s = makeSim(670105, { damage: 100, pierce: 2, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(s, 'ballistics-skewer-rupture')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);

    // First target absorbs hit 0 (survives); second target is hit 1 (piercedBeforeHit=1) and dies cleanly.
    const first = makeAsher({ id: 401, x: TURRET_X, y: 740, hp: 500, maxHp: 500 });
    const second = makeAsher({ id: 402, x: TURRET_X, y: 600, hp: 70, maxHp: 100 });
    const neighbor = makeAsher({ id: 403, x: TURRET_X + 55, y: 600, hp: 400, maxHp: 400 });
    s.ashers.push(first, second, neighbor);

    const evs = fireOnce(s, TURRET_X, 500, 15);
    const secondHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 402);
    expect(secondHit).toBeDefined();
    // Exact 100.3 dmg (100 * 1.18 pierce ramp * 0.85 clean tax), NOT 118.35 (would happen if +18% rupture self-buffed!)
    expect(secondHit!.damage).toBeCloseTo(100 * 1.18 * 0.85, 1);

    const contEvs = evs.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.length).toBe(1);
    expect(neighbor.hp).toBeLessThan(400);
    expect(neighbor.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(0);
    expect(neighbor.ruptureBonusRatio ?? 0).toBeGreaterThanOrEqual(0.18);
    assertNoDeadGhosts(s, '#28 skewer_rupture');

    // Negative control: 1st hit (piercedBeforeHit=0) one-shot does NOT trigger #28 rupture contagion
    const sFirst = makeSim(670106, { damage: 100, pierce: 2, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sFirst, 'ballistics-skewer-rupture')).toBe(true);
    expect(applyUpgradeCard(sFirst, 'ballistics-slag-contagion')).toBe(true);
    const onlyFirst = makeAsher({ id: 404, x: TURRET_X, y: 740, hp: 20, maxHp: 100 });
    const nbFirst = makeAsher({ id: 405, x: TURRET_X + 55, y: 740, hp: 400, maxHp: 400 });
    sFirst.ashers.push(onlyFirst, nbFirst);
    const evsFirst = fireOnce(sFirst, TURRET_X, 740, 10);
    expect(evsFirst.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(nbFirst.hp).toBe(400);
  });

  it('5) #36 ember_detonator one-shot on clean target triggers #45 ember spread with zero double-attach, cooldown fallback parity, and per-projectile/volley cap enforcement', () => {
    // 5A: Contagion ready -> spreads ember via #45 and SKIPS single-target transfer (each neighbor gets exactly 1 charge, not 2)
    const s = makeSim(670107, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(s, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const clean = makeAsher({ id: 501, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const n1 = makeAsher({ id: 502, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400 });
    const n2 = makeAsher({ id: 503, x: TURRET_X - 45, y: 720, hp: 400, maxHp: 400 });
    s.ashers.push(clean, n1, n2);

    const evs = fireOnce(s, clean.x, clean.y, 10);
    const cleanHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 501);
    expect(cleanHit).toBeDefined();
    // 100 * 0.80 (#36 direct tax) * 0.85 (#45 clean tax) = 68
    expect(cleanHit!.damage).toBeCloseTo(100 * 0.8 * 0.85, 1);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(n1.emberChargeCount).toBe(1);
    expect(n2.emberChargeCount).toBe(1);
    expect(s.expansionMods!.globalEmberChargeCount).toBe(2);
    expect(n1.hp).toBeLessThan(400);
    expect(n2.hp).toBeLessThan(400);
    assertNoDeadGhosts(s, '#36 contagion ready');

    // 5B: Cooldown active -> #45 blocked, falls back to #36 single-target transfer parity
    const sCd = makeSim(670108, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sCd, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(sCd, 'ballistics-slag-contagion')).toBe(true);
    sCd.expansionMods!.slagContagionCooldownTicksLeft = 10;
    const cleanCd = makeAsher({ id: 511, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nearNb = makeAsher({ id: 512, x: TURRET_X + 35, y: 720, hp: 400, maxHp: 400 });
    const otherNb = makeAsher({ id: 513, x: TURRET_X - 50, y: 720, hp: 400, maxHp: 400 });
    sCd.ashers.push(cleanCd, nearNb, otherNb);
    const evsCd = fireOnce(sCd, cleanCd.x, cleanCd.y, 6);
    expect(evsCd.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(nearNb.emberChargeCount).toBe(1);
    expect(otherNb.emberChargeCount ?? 0).toBe(0);
    expect(nearNb.hp).toBe(400);

    // 5C: Per-projectile cap (<= 2) enforced across 3 pierced kills spaced past #45 15-tick cooldown
    const sCap = makeSim(670109, { damage: 100, pierce: 4, projectileSpeed: 600 }, 3);
    expect(applyUpgradeCard(sCap, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(sCap, 'ballistics-slag-contagion')).toBe(true);
    // At 600 px/s = 10 px/tick, spacing 200px gives 20 ticks between kills (> 15t #45 cooldown)
    const k1 = makeAsher({ id: 521, x: TURRET_X, y: 760, hp: 20, maxHp: 100 });
    const nb1 = makeAsher({ id: 522, x: TURRET_X + 50, y: 760, hp: 400, maxHp: 400 });
    const k2 = makeAsher({ id: 523, x: TURRET_X, y: 560, hp: 20, maxHp: 100 });
    const nb2 = makeAsher({ id: 524, x: TURRET_X + 50, y: 560, hp: 400, maxHp: 400 });
    const k3 = makeAsher({ id: 525, x: TURRET_X, y: 360, hp: 20, maxHp: 100 });
    const nb3 = makeAsher({ id: 526, x: TURRET_X + 50, y: 360, hp: 400, maxHp: 400 });
    sCap.ashers.push(k1, nb1, k2, nb2, k3, nb3);

    sCap.turret.fireCooldown = 0;
    const evsCap: SimEvent[] = [];
    for (let t = 0; t < 70; t += 1) {
      if (t > 0) sCap.turret.fireCooldown = 999;
      evsCap.push(...stepSim(sCap, { aimX: TURRET_X, aimY: 200, holdFire: true }));
    }
    expect(evsCap.filter((e) => e.type === 'slag_contagion').length).toBe(2);
    expect(nb1.emberChargeCount).toBe(1);
    expect(nb2.emberChargeCount).toBe(1);
    expect(nb3.emberChargeCount ?? 0).toBe(0);
    expect(nb3.hp).toBe(400);

    // 5D: Per-volley cap (<= 3) enforced across 4 simultaneous clean kills in a single volley
    const sVolley = makeSim(670110, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sVolley, 'ballistics-ember-detonator')).toBe(true);
    expect(applyUpgradeCard(sVolley, 'ballistics-slag-contagion')).toBe(true);
    const xs = [120, 220, 320, 420];
    const vNeighbors: Asher[] = [];
    for (let i = 0; i < xs.length; i += 1) {
      const cx = xs[i]!;
      const victim = makeAsher({ id: 540 + i * 2, x: cx, y: 600, hp: 20, maxHp: 100 });
      const nb = makeAsher({ id: 541 + i * 2, x: cx, y: 560, hp: 400, maxHp: 400 });
      vNeighbors.push(nb);
      sVolley.ashers.push(victim, nb);
      sVolley.projectiles.push({
        id: 9500 + i,
        weaponId: sVolley.turret.spec.id,
        x: cx,
        y: 630,
        prevX: cx,
        prevY: 630,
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
    const evsVolley = stepSim(sVolley, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(evsVolley.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    const taggedNeighbors = vNeighbors.filter((n) => (n.emberChargeCount ?? 0) > 0);
    // Kill 1 spreads via #45 (uses 1 of 3 volley cap), kills 2 & 3 fallback transfer (2 & 3 of 3), kill 4 capped at 0
    expect(taggedNeighbors.length).toBe(3);
    expect(vNeighbors[3]!.emberChargeCount ?? 0).toBe(0);
  });

  it('6) #42 arc_conductor one-shot on clean target triggers #45 anchor spread with zero double-anchor and cooldown fallback parity', () => {
    // 6A: Contagion ready -> spreads anchor to N1 inside #45 radius, SKIPS single-target transfer to Nfar outside #45 radius
    // #45 radius = 82.5+14 = 96.5px; #42 transfer radius = 90+14 = 104px.
    // N1 at +45px (inside both), Nfar at -100px (outside #45, inside #42 transfer!).
    // If #42 fallback wrongly ran after #45 fired, findArcTransferTarget would pick unanchored Nfar!
    const s = makeSim(670111, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(s, 'ballistics-arc-conductor')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const clean = makeAsher({ id: 601, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const n1 = makeAsher({ id: 602, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400 });
    const nFar = makeAsher({ id: 603, x: TURRET_X - 100, y: 720, hp: 400, maxHp: 400 });
    s.ashers.push(clean, n1, nFar);

    const evs = fireOnce(s, clean.x, clean.y, 10);
    const cleanHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 601);
    expect(cleanHit).toBeDefined();
    // 100 * 0.92 (#42 tax) * 0.85 (#45 clean tax) = 78.2
    expect(cleanHit!.damage).toBeCloseTo(78.2, 1);
    expect(evs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(n1.arcAnchorTicksLeft ?? 0).toBeGreaterThan(0);
    expect(n1.hp).toBeLessThan(400);
    // Proves single-target #42 transfer did NOT also run!
    expect(nFar.arcAnchorTicksLeft ?? 0).toBe(0);
    assertNoDeadGhosts(s, '#42 contagion ready');

    // 6B: Cooldown active -> #45 blocked, falls back to #42 single-target transfer parity
    const sCd = makeSim(670112, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sCd, 'ballistics-arc-conductor')).toBe(true);
    expect(applyUpgradeCard(sCd, 'ballistics-slag-contagion')).toBe(true);
    sCd.expansionMods!.slagContagionCooldownTicksLeft = 10;
    const cleanCd = makeAsher({ id: 611, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbCd = makeAsher({ id: 612, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400 });
    sCd.ashers.push(cleanCd, nbCd);
    const evsCd = fireOnce(sCd, cleanCd.x, cleanCd.y, 6);
    expect(evsCd.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(nbCd.arcAnchorTicksLeft ?? 0).toBeGreaterThan(0);
    expect(nbCd.hp).toBe(400);
  });

  it('7) #46 shred_resonance arc one-shot on clean victim triggers #45 debuff spread without self-buffing the arc hit and compacts lethal neighbors', () => {
    // 7A: Non-self-buff check on shielded arc victim (surviving hit retains un-reduced 0.50 shield DR)
    const sProbe = makeSim(670113, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 5, 5000, 0.65);
    expect(applyUpgradeCard(sProbe, 'ballistics-shred-resonance')).toBe(true);
    expect(applyUpgradeCard(sProbe, 'ballistics-slag-contagion')).toBe(true);
    const hardProbe = makeAsher({
      id: 701,
      x: TURRET_X,
      y: 720,
      hp: 500,
      maxHp: 500,
      baseHardness: 0.6,
      hardness: 0.5,
      snareTicksLeft: 60,
    });
    const shieldProbe = makeAsher({
      id: 702,
      x: TURRET_X + 50,
      y: 720,
      hp: 400,
      maxHp: 400,
      shield: 200,
      maxShield: 200,
      shieldDamageReduction: 0.5,
    });
    sProbe.ashers.push(hardProbe, shieldProbe);
    const probeEvs = fireOnce(sProbe, hardProbe.x, hardProbe.y, 10);
    const arcEv = probeEvs.find((e) => e.type === 'arc_chain');
    expect(arcEv).toBeDefined();
    // Arc damage against 50% shield DR shredded by 0.65 (effDr = 0.5*(1-0.65) = 0.175 -> 0.825x, NOT 0.86875x from premature -25% debuff!)
    const shieldLost = 200 - shieldProbe.shield;
    const arcDamage = arcEv!.type === 'arc_chain' ? arcEv!.damage : 0;
    expect(arcDamage).toBeGreaterThan(0);
    const expectedShieldLoss = arcDamage * (1 - 0.5 * (1 - 0.65));
    expect(shieldLost).toBeCloseTo(expectedShieldLoss, 1);

    // 7B: Lethal arc one-shot on clean victim -> triggers #45 contagion spreading shredResonanceTicksLeft and compacts dead neighbor
    const s = makeSim(670114, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 5, 5000, 0.35);
    // baseArmorShred=0.35 -> floor(0.35/0.25)=1 arc (hits only arcVictim, not nb!)
    expect(applyUpgradeCard(s, 'ballistics-shred-resonance')).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion')).toBe(true);
    const hard = makeAsher({
      id: 711,
      x: TURRET_X - 70,
      y: 720,
      hp: 500,
      maxHp: 500,
      baseHardness: 0.6,
      hardness: 0.5,
    });
    const arcVictim = makeAsher({ id: 712, x: TURRET_X, y: 720, hp: 5, maxHp: 100 });
    const nb = makeAsher({ id: 713, x: TURRET_X + 60, y: 720, hp: 400, maxHp: 400 });
    const weakNb = makeAsher({ id: 714, x: TURRET_X + 50, y: 690, hp: 5, maxHp: 100 });
    s.ashers.push(hard, arcVictim, nb, weakNb);

    const evs = fireOnce(s, hard.x, hard.y, 10);
    expect(evs.filter((e) => e.type === 'arc_chain').length).toBe(1);
    const contEvs = evs.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(contEvs.filter((e) => e.chainDepth === 1).length).toBe(1);
    expect(contEvs.every((e) => e.chainDepth <= 2)).toBe(true);
    expect(nb.hp).toBeLessThan(400);
    expect(nb.shredResonanceTicksLeft ?? 0).toBeGreaterThan(0);
    expect(s.ashers.some((a) => a.id === 714)).toBe(false);
    assertNoDeadGhosts(s, '#46 shred_resonance');
  });

  it('8) #57 slag_mine_stake one-shot on clean target (proximity AND projectile-empowered) triggers post-burn-zone #45 contagion and compacts lethal neighbors', () => {
    // 8A: Proximity detonation
    const sProx = makeSim(670115, { damage: 100, pierce: 0 }, 3);
    expect(applyUpgradeCard(sProx, 'ballistics-slag-mine-stake')).toBe(true);
    expect(applyUpgradeCard(sProx, 'ballistics-slag-contagion')).toBe(true);
    sProx.deployables.push({
      id: 8001,
      kind: 'slag_mine_stake',
      x: TURRET_X,
      y: 620,
      radius: 16,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: 0,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: -1,
      side: 0,
    });
    // Proximity blast = 75*0.75 = 56.25px (+14=70.25); #45 radius = 82.5+14 = 96.5px.
    // Clean victim at dx=+10 triggers proximity (<= 31.5+14); neighbor at dx=+80 is outside blast, inside #45 radius!
    const cleanProx = makeAsher({ id: 801, x: TURRET_X + 10, y: 620, hp: 10, maxHp: 100 });
    const nbProx = makeAsher({ id: 802, x: TURRET_X + 80, y: 620, hp: 400, maxHp: 400 });
    const weakProx = makeAsher({ id: 803, x: TURRET_X + 10, y: 620 - 80, hp: 5, maxHp: 100 });
    sProx.ashers.push(cleanProx, nbProx, weakProx);

    const evsProx = stepSim(sProx, { aimX: TURRET_X, aimY: 100, holdFire: false });
    expect(evsProx.some((e) => e.type === 'slag_mine_detonate')).toBe(true);
    expect(sProx.burnZones.length).toBe(1);
    expect(evsProx.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nbProx.hp).toBeLessThan(400);
    expect(nbProx.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(sProx.ashers.some((a) => a.id === 803)).toBe(false);
    assertNoDeadGhosts(sProx, '#57 proximity');

    // 8B: Projectile-empowered detonation
    const sEmp = makeSim(670116, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(applyUpgradeCard(sEmp, 'ballistics-slag-mine-stake')).toBe(true);
    expect(applyUpgradeCard(sEmp, 'ballistics-slag-contagion')).toBe(true);
    sEmp.deployables.push({
      id: 8002,
      kind: 'slag_mine_stake',
      x: TURRET_X,
      y: 620,
      radius: 16,
      permanent: false,
      remainingTicks: 600,
      maxTicks: 600,
      actionCooldownTicks: 0,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: -1,
      side: 0,
    });
    // Empowered blast = 115*0.75 = 86.25px (+14=100.25); burn radius = 95*0.75 = 71.25px (+14=85.25).
    // Victim at (TURRET_X+50, 620) is inside burn zone (50 <= 85.25) and away from projectile line;
    // neighbor at (TURRET_X+120, 620) is outside empowered blast (120 > 100.25) and within #45 radius of victim (70 <= 96.5)!
    const cleanEmp = makeAsher({ id: 811, x: TURRET_X + 50, y: 620, hp: 20, maxHp: 100 });
    const nbEmp = makeAsher({ id: 812, x: TURRET_X + 120, y: 620, hp: 400, maxHp: 400 });
    const weakEmp = makeAsher({ id: 813, x: TURRET_X + 50, y: 515, hp: 5, maxHp: 100 });
    // weakEmp: dist from stake (0,620) is hypot(50,105)=116.3 > 100.25 (outside blast); dist from victim (50,620) is 105... let's place weakEmp at (TURRET_X+115, 650): dist from stake = hypot(115,30)=118.8 > 100.25, dist from victim = hypot(65,30)=71.6 <= 96.5!
    weakEmp.x = TURRET_X + 115;
    weakEmp.y = 650;
    sEmp.ashers.push(cleanEmp, nbEmp, weakEmp);

    const evsEmp = fireOnce(sEmp, TURRET_X, 620, 10);
    expect(evsEmp.some((e) => e.type === 'slag_mine_detonate' && e.empowered === true)).toBe(true);
    expect(sEmp.burnZones.length).toBe(1);
    const empContEvs = evsEmp.filter((e): e is SlagContagionEvent => e.type === 'slag_contagion');
    expect(empContEvs.filter((e) => e.chainDepth === 1).length).toBe(1);
    expect(empContEvs.every((e) => e.chainDepth <= 2)).toBe(true);
    expect(nbEmp.hp).toBeLessThan(400);
    expect(nbEmp.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(sEmp.ashers.some((a) => a.id === 813)).toBe(false);
    assertNoDeadGhosts(sEmp, '#57 empowered');
  });

  it('9) Negative controls: prior-status target NEVER double-fires #45, and #45 absent leaves all 8 sources unchanged', () => {
    // 9A: Prior-status carrier killed by cinderlob + #27 + #36 + #42 emits strictly 1 slag_contagion (never 2)
    const sDup = makeRealTurret(670117, 'cinderlob', 3);
    expect(draftCard(sDup, 'tide-kiln-draft-bellows')).toBe(true);
    expect(draftCard(sDup, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sDup, 'ballistics-arc-conductor')).toBe(true);
    expect(draftCard(sDup, 'ballistics-slag-contagion')).toBe(true);
    sDup.expansionMods!.kilnDraftActiveTicks = 120;
    sDup.expansionMods!.slagContagionMaxTriggersPerTick = 5;

    const marked = makeAsher({
      id: 901,
      x: TURRET_X,
      y: 540,
      hp: 20,
      maxHp: 100,
      snareTicksLeft: 60,
      snareSpeedMult: 0.7,
    });
    const nb = makeAsher({ id: 902, x: TURRET_X + 84, y: 540, hp: 400, maxHp: 400 });
    sDup.ashers.push(marked, nb);

    const dupEvs = fireOnce(sDup, marked.x, marked.y, 45);
    expect(dupEvs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(nb.snareTicksLeft ?? 0).toBeGreaterThan(0);
    expect(nb.scorchBurnTicksLeft ?? 0).toBe(0);

    // 9B: #45 absent -> zero slag_contagion, full 1.0x clean damage, normal #36/#42 transfer
    const sNo45 = makeSim(670118, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sNo45, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sNo45, 'ballistics-arc-conductor')).toBe(true);
    const cleanNo45 = makeAsher({ id: 911, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbNo45 = makeAsher({ id: 912, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400 });
    sNo45.ashers.push(cleanNo45, nbNo45);

    const evsNo45 = fireOnce(sNo45, cleanNo45.x, cleanNo45.y, 10);
    expect(evsNo45.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    const hitNo45 = evsNo45.find((e): e is HitEvent => e.type === 'hit' && e.targetId === 911);
    // 100 * 0.80 (#36 tax) * 0.92 (#42 tax) = 73.6 (no 0.85x #45 tax!)
    expect(hitNo45!.damage).toBeCloseTo(100 * 0.8 * 0.92, 1);
    expect(nbNo45.emberChargeCount).toBe(1);
    expect(nbNo45.arcAnchorTicksLeft ?? 0).toBeGreaterThan(0);
    expect(nbNo45.hp).toBe(400);

    // 9C: Combined #28 + #27 + #36 + #42 on a single clean pierced one-shot spreads all 4 statuses in 1 contagion proc with zero double-attach
    const sCombo = makeSim(670119, { damage: 100, pierce: 2, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sCombo, 'ballistics-skewer-rupture')).toBe(true);
    expect(draftCard(sCombo, 'tide-kiln-draft-bellows')).toBe(true);
    expect(draftCard(sCombo, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sCombo, 'ballistics-arc-conductor')).toBe(true);
    expect(draftCard(sCombo, 'ballistics-slag-contagion')).toBe(true);
    sCombo.expansionMods!.kilnDraftActiveTicks = 120;
    const comboFirst = makeAsher({ id: 921, x: TURRET_X, y: 740, hp: 500, maxHp: 500 });
    const comboSecond = makeAsher({ id: 922, x: TURRET_X, y: 600, hp: 20, maxHp: 100 });
    const comboNb = makeAsher({ id: 923, x: TURRET_X + 45, y: 600, hp: 400, maxHp: 400 });
    const comboFar = makeAsher({ id: 924, x: TURRET_X - 100, y: 600, hp: 400, maxHp: 400 });
    sCombo.ashers.push(comboFirst, comboSecond, comboNb, comboFar);
    const comboEvs = fireOnce(sCombo, TURRET_X, 500, 10);
    expect(comboEvs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(comboNb.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(0);
    expect(comboNb.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(comboNb.emberChargeCount).toBe(1);
    expect(comboNb.arcAnchorTicksLeft ?? 0).toBeGreaterThan(0);
    expect(comboFar.arcAnchorTicksLeft ?? 0).toBe(0);

    // 9D: #42 lastArcDischargeTick === state.tick guard prevents virtual arc contagion on same tick
    const sArcCd = makeSim(670120, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sArcCd, 'ballistics-arc-conductor')).toBe(true);
    expect(draftCard(sArcCd, 'ballistics-slag-contagion')).toBe(true);
    // stepSim increments state.tick from 0 -> 1 before projectile step; pre-set lastArcDischargeTick = 1
    sArcCd.expansionMods!.lastArcDischargeTick = 1;
    const arcClean = makeAsher({ id: 931, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const arcNb = makeAsher({ id: 932, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400 });
    sArcCd.ashers.push(arcClean, arcNb);
    const arcGuardEvs = stepSim(sArcCd, { aimX: arcClean.x, aimY: arcClean.y, holdFire: true });
    expect(arcGuardEvs.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(arcNb.arcAnchorTicksLeft ?? 0).toBe(0);
    expect(arcNb.hp).toBe(400);
  });

  it('10. [R1 Red-Team R2] #36 global-cap oldest===null / 40/40 eviction parity, WeakMap twin-SimState isolation & appliedPositive guard', () => {
    // 10A: global cap full & oldest === null -> NO phantom #45 contagion, 0 blight damage, 0 cooldown burn
    const sNoEvict = makeSim(670121, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sNoEvict, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sNoEvict, 'ballistics-slag-contagion')).toBe(true);
    sNoEvict.expansionMods!.emberMaxGlobalCharges = 4;
    sNoEvict.expansionMods!.globalEmberChargeCount = 4;
    const cleanNoEvict = makeAsher({ id: 1001, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbNoEvict = makeAsher({ id: 1002, x: TURRET_X + 45, y: 720, hp: 400, maxHp: 400 });
    sNoEvict.ashers.push(cleanNoEvict, nbNoEvict);

    const noEvictEvs = fireOnce(sNoEvict, cleanNoEvict.x, cleanNoEvict.y, 10);
    expect(noEvictEvs.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(nbNoEvict.hp).toBe(400);
    expect(nbNoEvict.emberChargeCount ?? 0).toBe(0);
    expect(sNoEvict.expansionMods!.slagContagionCooldownTicksLeft ?? 0).toBe(0);
    expect(sNoEvict.expansionMods!.globalEmberChargeCount).toBe(4);

    // 10B: Organic 40/40 global cap with live carriers -> 1-shot evicts 1 from oldest & spreads 1 ember to neighbor (exact 2-hit parity)
    const sFullCap = makeSim(670122, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sFullCap, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sFullCap, 'ballistics-slag-contagion')).toBe(true);
    const carriers: Asher[] = [];
    for (let i = 0; i < 20; i += 1) {
      const c = makeAsher({
        id: 1100 + i,
        x: TURRET_X - 180 + (i % 5) * 15,
        y: 120 + Math.floor(i / 5) * 20,
        hp: 400,
        maxHp: 400,
        emberChargeCount: 2,
        emberChargeTicksLeft: 100 + i * 5,
        emberLastAttachTick: -50 + i,
      });
      carriers.push(c);
    }
    sFullCap.expansionMods!.emberMaxGlobalCharges = 40;
    sFullCap.expansionMods!.globalEmberChargeCount = 40;
    const cleanCap = makeAsher({ id: 1201, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbCap1 = makeAsher({ id: 1202, x: TURRET_X + 35, y: 720, hp: 400, maxHp: 400 });
    const nbCap2 = makeAsher({ id: 1203, x: TURRET_X + 60, y: 720, hp: 400, maxHp: 400 });
    sFullCap.ashers.push(...carriers, cleanCap, nbCap1, nbCap2);

    const capEvs = fireOnce(sFullCap, cleanCap.x, cleanCap.y, 10);
    expect(capEvs.filter((e) => e.type === 'slag_contagion').length).toBe(1);
    expect(carriers[0]!.emberChargeCount).toBe(1);
    expect(nbCap1.emberChargeCount).toBe(1);
    expect(nbCap2.emberChargeCount ?? 0).toBe(0);
    expect(nbCap1.hp).toBeLessThan(400);
    expect(nbCap2.hp).toBeLessThan(400);
    expect(sFullCap.expansionMods!.globalEmberChargeCount).toBe(40);

    // 10B-2: When #45 is on cooldown at 40/40 cap, eviction is rolled back losslessly and #36 fallback transfer still works
    const sCapCd = makeSim(670123, { damage: 100, pierce: 0, projectileSpeed: 12_000 }, 3);
    expect(draftCard(sCapCd, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sCapCd, 'ballistics-slag-contagion')).toBe(true);
    const oldestCd = makeAsher({
      id: 1250,
      x: TURRET_X - 180,
      y: 120,
      hp: 400,
      maxHp: 400,
      emberChargeCount: 2,
      emberChargeTicksLeft: 80,
      emberLastAttachTick: -50,
    });
    sCapCd.expansionMods!.emberMaxGlobalCharges = 2;
    sCapCd.expansionMods!.globalEmberChargeCount = 2;
    sCapCd.expansionMods!.slagContagionCooldownTicksLeft = 10;
    const cleanCapCd = makeAsher({ id: 1251, x: TURRET_X, y: 720, hp: 20, maxHp: 100 });
    const nbCapCd = makeAsher({ id: 1252, x: TURRET_X + 35, y: 720, hp: 400, maxHp: 400 });
    sCapCd.ashers.push(oldestCd, cleanCapCd, nbCapCd);

    const capCdEvs = fireOnce(sCapCd, cleanCapCd.x, cleanCapCd.y, 10);
    expect(capCdEvs.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(oldestCd.emberChargeCount).toBe(1);
    expect(nbCapCd.emberChargeCount).toBe(1);
    expect(nbCapCd.hp).toBe(400);
    expect(sCapCd.expansionMods!.globalEmberChargeCount).toBe(2);

    // 10C: Interleaved twin-SimState same-tick tracker isolation (WeakMap prevents clobber & double-fire)
    const sA = makeSim(670124, { damage: 100 }, 3);
    const sB = makeSim(670125, { damage: 100 }, 3);
    expect(draftCard(sA, 'ballistics-gravity-tether')).toBe(true);
    expect(draftCard(sB, 'ballistics-gravity-tether')).toBe(true);
    expect(draftCard(sA, 'ballistics-slag-contagion')).toBe(true);
    expect(draftCard(sB, 'ballistics-slag-contagion')).toBe(true);
    const deadA = makeAsher({ id: 1301, x: TURRET_X, y: 600, hp: 0, maxHp: 100, snareTicksLeft: 60, snareSpeedMult: 0.7 });
    const nbA = makeAsher({ id: 1302, x: TURRET_X + 40, y: 600, hp: 400, maxHp: 400 });
    const deadB = makeAsher({ id: 1311, x: TURRET_X, y: 600, hp: 0, maxHp: 100, snareTicksLeft: 60, snareSpeedMult: 0.7 });
    const nbB = makeAsher({ id: 1312, x: TURRET_X + 40, y: 600, hp: 400, maxHp: 400 });
    sA.ashers.push(deadA, nbA);
    sB.ashers.push(deadB, nbB);
    const noopCallbacks = {
      applyDamage: () => {},
    };
    const evA: SimEvent[] = [];
    const evB: SimEvent[] = [];
    onAsherKilledExpansion(sA, deadA, 0, undefined, -Math.PI / 2, evA, noopCallbacks);
    expect(hasSlagContagionFiredForAsherExpansion(sA, deadA.id)).toBe(true);
    onAsherKilledExpansion(sB, deadB, 0, undefined, -Math.PI / 2, evB, noopCallbacks);
    expect(hasSlagContagionFiredForAsherExpansion(sB, deadB.id)).toBe(true);
    expect(hasSlagContagionFiredForAsherExpansion(sA, deadA.id)).toBe(true);

    // 10D: Uniform appliedPositive guard blocks direct clampedAppliedDamage === 0 calls for #36/#42
    const sZero = makeSim(670126, { damage: 100 }, 3);
    expect(draftCard(sZero, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(sZero, 'ballistics-arc-conductor')).toBe(true);
    expect(draftCard(sZero, 'ballistics-slag-contagion')).toBe(true);
    const deadZero = makeAsher({ id: 1401, x: TURRET_X, y: 600, hp: 0, maxHp: 100 });
    const nbZero = makeAsher({ id: 1402, x: TURRET_X + 40, y: 600, hp: 400, maxHp: 400 });
    sZero.ashers.push(deadZero, nbZero);
    const evZero: SimEvent[] = [];
    onMainHitAsherExpansion(
      sZero,
      deadZero,
      false,
      100,
      0,
      true,
      evZero,
      noopCallbacks,
      0,
      false,
      false,
      false,
      false,
      undefined,
      deadZero.x,
      deadZero.y,
      0,
    );
    expect(evZero.filter((e) => e.type === 'slag_contagion').length).toBe(0);
    expect(nbZero.hp).toBe(400);
  });
});
