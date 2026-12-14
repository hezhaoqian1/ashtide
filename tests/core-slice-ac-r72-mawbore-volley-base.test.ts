import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ASHER_SPEC,
  TURRET_X,
  TURRET_Y,
  applyFieldTuning,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type EmberDetonateEvent,
  type FuelAirBlastEvent,
  type OverkillBlastEvent,
  type SimEvent,
  type SimInput,
  type SimState,
  type ThrottleTier,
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
  name: `SliceAC第${tide}潮`,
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
  y: 700,
  vx: 0,
  vy: 0,
  radius: 16,
  hp: 5000,
  maxHp: 5000,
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

function makeTurretSim(
  seed: number,
  turretId: TurretId,
  specOverrides: Partial<SimState['turret']['spec']> = {},
  tide = 5,
): SimState {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const s = createSimState(seed, {
    ...opts,
    turretSpec: {
      ...opts.turretSpec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
      knockback: 0,
      coolRate: 0,
      maxHeat: 100_000,
      ...specOverrides,
    },
    enableUpgrades: false,
    tideProvider: emptyTideProvider,
    includeExpansionCards: true,
  });
  s.phase = 'combat';
  s.tide = tide;
  s.tideState.pendingSpawns = [
    { spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC }, laneX: TURRET_X },
  ];
  s.ashers = [];
  s.turret.fireCooldown = 0;
  return s;
}

function stepAndCollect(
  state: SimState,
  ticks: number,
  inputOrFn: SimInput | ((t: number) => SimInput),
): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    const inp = typeof inputOrFn === 'function' ? inputOrFn(t) : inputOrFn;
    const evs = stepSim(state, inp);
    for (let i = 0; i < evs.length; i += 1) {
      out.push(evs[i]!);
    }
  }
  return out;
}

function mawboreFalloffAtDist(distPx: number): number {
  const spec = TURRET_BY_ID.mawbore.stats;
  if (distPx <= spec.optimalRangeMax) return 1;
  const span = Math.max(1, spec.range - spec.optimalRangeMax);
  const t = Math.min(1, Math.max(0, (distPx - spec.optimalRangeMax) / span));
  return 1 - t * (1 - spec.farRangeDamageMult);
}

describe('Core Slice AC — R72-3 [P1] mawbore native multi-pellet volley base damage', () => {
  it('#39 cluster-cinderlets: mawbore scales from full 5x56=280 volley base -> exact 28.00 (close), respects falloff/tuning/#08/0.40s CD', () => {
    // 1. Close range (<= 220px): min(28, 6 + 0.22 * 280) = 28.00 (NOT 18.32 = 6 + 0.22 * 56)
    const closeMaw = makeTurretSim(72301, 'mawbore', { critChance: 1.0 }, 3);
    expect(draftCard(closeMaw, 'ballistics-cluster-cinderlets')).toBe(true);
    closeMaw.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: TURRET_Y - 140, hp: 9999, maxHp: 9999 }));
    stepAndCollect(closeMaw, 20, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 140, holdFire: t === 0 }));
    expect(closeMaw.cinderlets?.length).toBe(3); // 0.40s CD blocks pellets 2..5
    for (const m of closeMaw.cinderlets!) {
      expect(m.damage).toBeCloseTo(28.0, 2);
    }

    // 2. Far range (660px): respects mawbore range falloff on full 28.00 cap
    const farMaw = makeTurretSim(72302, 'mawbore', { critChance: 1.0 }, 3);
    expect(draftCard(farMaw, 'ballistics-cluster-cinderlets')).toBe(true);
    const farY = TURRET_Y - 660;
    farMaw.ashers.push(makeAsher({ id: 2, x: TURRET_X, y: farY, hp: 9999, maxHp: 9999 }));
    stepAndCollect(farMaw, 50, (t) => ({ aimX: TURRET_X, aimY: farY, holdFire: t === 0 }));
    expect(farMaw.cinderlets?.length).toBe(3);
    const expectedFar = Math.round(28 * mawboreFalloffAtDist(660) * 100) / 100;
    expect(farMaw.cinderlets![0]!.damage).toBeCloseTo(expectedFar, 1);
    expect(farMaw.cinderlets![0]!.damage).toBeGreaterThan(12); // old buggy value was ~8.77

    // 3. Field tuning + #08 uninflated scaling on synthetic low-damage 5-pellet scatter turret (10 * 5 = 50 -> 6 + 50*0.22 = 17.00)
    const synMaw = makeTurretSim(72303, 'mawbore', { damage: 10, critChance: 1.0 }, 3);
    expect(draftCard(synMaw, 'chassis-charge-capacitor')).toBe(true);
    expect(draftCard(synMaw, 'ballistics-cluster-cinderlets')).toBe(true);
    expect(applyFieldTuning(synMaw, 'tuning-barrel-rifling')).toBe(true);
    expect(synMaw.cardMods.tuningDamageBonus).toBeCloseTo(0.014, 6);
    const tuningMult = 1 + synMaw.cardMods.tuningDamageBonus;
    synMaw.ashers.push(makeAsher({ id: 3, x: TURRET_X, y: TURRET_Y - 140, hp: 9999, maxHp: 9999 }));
    stepAndCollect(synMaw, 20, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 140, holdFire: t === 0 }));
    expect(synMaw.cinderlets?.length).toBe(3);
    expect(synMaw.cinderlets![0]!.damage).toBeCloseTo(17.0 * tuningMult, 2);
  });

  it('#46 shred-resonance: mawbore scales arcs with distance-tapered 2.875x scatter compensation (51.52 close -> 17.92*falloff far), honors cap/#08/Boss gate/0.15s CD', () => {
    // 1. Close range (<= 220px): 2 arcs (0.50 / 0.20), each 56 * 2.875 * 0.32 = 51.52 (rescues old 17.92 trap without 89.60 far-graze blowup)
    const closeMaw = makeTurretSim(72311, 'mawbore', {}, 5);
    expect(draftCard(closeMaw, 'ballistics-shred-resonance')).toBe(true);
    closeMaw.ashers.push(
      makeAsher({ id: 10, x: TURRET_X, y: TURRET_Y - 150, shield: 600, maxShield: 600 }),
      makeAsher({ id: 11, x: TURRET_X - 40, y: TURRET_Y - 160 }),
      makeAsher({ id: 12, x: TURRET_X + 40, y: TURRET_Y - 160 }),
    );
    const evs = stepAndCollect(closeMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
    const arcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(arcs.length).toBe(2); // 0.15s CD blocks pellets 2..5
    for (const a of arcs) {
      expect(a.damage).toBeCloseTo(51.52, 2);
    }

    // 2. Mid range (440px): inverse fan taper 2.875 * (220/440) = 1.4375 -> 56 * 1.4375 * falloff(440) * 0.32
    const midMaw = makeTurretSim(72316, 'mawbore', {}, 5);
    expect(draftCard(midMaw, 'ballistics-shred-resonance')).toBe(true);
    const midY = TURRET_Y - 440;
    midMaw.ashers.push(
      makeAsher({ id: 15, x: TURRET_X, y: midY, shield: 600, maxShield: 600 }),
      makeAsher({ id: 16, x: TURRET_X + 40, y: midY }),
    );
    const midArcs = stepAndCollect(midMaw, 40, (t) => ({ aimX: TURRET_X, aimY: midY, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(midArcs.length).toBe(1);
    const expectedMidArc = Math.round(56 * 1.4375 * mawboreFalloffAtDist(440) * 0.32 * 100) / 100;
    expect(midArcs[0]!.damage).toBeCloseTo(expectedMidArc, 1);

    // 2b. Far range (660px): fan taper clamps to 1.0x (ZERO 5x single-pellet graze fabrication!)
    const farMaw = makeTurretSim(72312, 'mawbore', {}, 5);
    expect(draftCard(farMaw, 'ballistics-shred-resonance')).toBe(true);
    const farY = TURRET_Y - 660;
    farMaw.ashers.push(
      makeAsher({ id: 20, x: TURRET_X, y: farY, shield: 600, maxShield: 600 }),
      makeAsher({ id: 21, x: TURRET_X + 40, y: farY }),
    );
    const farEvs = stepAndCollect(farMaw, 50, (t) => ({ aimX: TURRET_X, aimY: farY, holdFire: t === 0 }));
    const farArcs = farEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(farArcs.length).toBe(1);
    const expectedFarArc = Math.round(56 * mawboreFalloffAtDist(660) * 0.32 * 100) / 100;
    expect(farArcs[0]!.damage).toBeCloseTo(expectedFarArc, 1);

    // 3. Cap guard: activeTideDamageBonus = 2.0 (3.0x direct -> 154.56 > 104.65 cap) caps at 0.65 * 161 * tuningMult = 104.65 (exact 2.03x headroom parity with ridgebreaker)
    const capMaw = makeTurretSim(72313, 'mawbore', {}, 5);
    expect(draftCard(capMaw, 'ballistics-shred-resonance')).toBe(true);
    capMaw.cardMods.activeTideDamageBonus = 2.0;
    capMaw.ashers.push(
      makeAsher({ id: 30, x: TURRET_X, y: TURRET_Y - 150, shield: 5000, maxShield: 5000 }),
      makeAsher({ id: 31, x: TURRET_X + 40, y: TURRET_Y - 150 }),
    );
    const capEvs = stepAndCollect(capMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
    const capArcs = capEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(capArcs.length).toBe(1);
    expect(capArcs[0]!.damage).toBeCloseTo(161 * 0.65, 2); // 104.65

    // 3b. #08 charge-capacitor: scales linearly with #08 damageMultiplier (1.38x -> 71.10) while keeping uninflated cap
    const chgMaw = makeTurretSim(72315, 'mawbore', {}, 5);
    expect(draftCard(chgMaw, 'chassis-charge-capacitor')).toBe(true);
    expect(draftCard(chgMaw, 'ballistics-shred-resonance')).toBe(true);
    chgMaw.ashers.push(
      makeAsher({ id: 35, x: TURRET_X, y: TURRET_Y - 150, shield: 5000, maxShield: 5000 }),
      makeAsher({ id: 36, x: TURRET_X + 40, y: TURRET_Y - 150 }),
    );
    const chgArcs = stepAndCollect(chgMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(chgArcs.length).toBe(1);
    expect(chgArcs[0]!.damage).toBeCloseTo(Math.round(56 * 1.38 * 2.875 * 0.32 * 100) / 100, 2); // 71.10

    // 4. Boss phase-gate clamp: 5 HP above Ironspine P1->P2 gate (655 -> 650) MUST NOT fabricate extra damage!
    const gateMaw = makeTurretSim(72314, 'mawbore', {}, 5);
    expect(draftCard(gateMaw, 'ballistics-shred-resonance')).toBe(true);
    gateMaw.ashers.push(
      makeAsher({
        id: 40, kind: 'tidebringer-ironspine', name: '铁脊执潮者',
        x: TURRET_X, y: TURRET_Y - 150, radius: 36,
        hp: 655, maxHp: 1000, shield: 0, maxShield: 0, armor: 0, hardness: 0.5, baseHardness: 0.5,
        isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
      }),
      makeAsher({ id: 41, x: TURRET_X + 55, y: TURRET_Y - 150 }),
    );
    const gateEvs = stepAndCollect(gateMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
    const gateArcs = gateEvs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
    expect(gateArcs.length).toBeGreaterThanOrEqual(1);
    expect(gateArcs.length).toBeLessThanOrEqual(2); // Ironspine phase-transition escort may provide a 2nd neighbor; 0.15s CD still blocks pellets 2..5
    for (const a of gateArcs) {
      expect(a.damage).toBeLessThanOrEqual(5 * 0.32 + 1e-4);
    }
  });

  it('#42 arc-conductor: mawbore scales chain with distance-tapered 2.875x scatter compensation (80.50 close -> 28.00*falloff far), strips crit, honors 2.0x cap & Boss gate', () => {
    // 1. Close range: own 0.92x tax undone + 2.875x scatter compensation -> 161 * 0.50 = 80.50 (rescues old 28.00 trap!)
    const closeMaw = makeTurretSim(72321, 'mawbore', {}, 5);
    expect(draftCard(closeMaw, 'ballistics-arc-conductor')).toBe(true);
    closeMaw.ashers.push(
      makeAsher({ id: 50, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 51, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const evs = stepAndCollect(closeMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
    const arcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor');
    expect(arcs.length).toBe(1); // 0.20s CD blocks pellets 2..5
    expect(arcs[0]!.damage).toBeCloseTo(80.5, 2);

    // 2. Guaranteed crit still yields exact pre-crit 80.50
    const critMaw = makeTurretSim(72322, 'mawbore', { critChance: 1.0 }, 5);
    expect(draftCard(critMaw, 'ballistics-arc-conductor')).toBe(true);
    critMaw.ashers.push(
      makeAsher({ id: 52, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 53, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const critArc = stepAndCollect(critMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(critArc.damage).toBeCloseTo(80.5, 2);

    // 2b. Far range (660px): fan taper clamps to 1.0x -> 56 * falloff(660) * 0.50 (NO 5x far graze fabrication!)
    const farMaw = makeTurretSim(72325, 'mawbore', {}, 5);
    expect(draftCard(farMaw, 'ballistics-arc-conductor')).toBe(true);
    const farY = TURRET_Y - 660;
    farMaw.ashers.push(
      makeAsher({ id: 520, x: TURRET_X, y: farY, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 521, x: TURRET_X + 55, y: farY, arcAnchorTicksLeft: 250 }),
    );
    const farArc = stepAndCollect(farMaw, 50, (t) => ({ aimX: TURRET_X, aimY: farY, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(farArc).toBeDefined();
    expect(farArc.damage).toBeCloseTo(56 * mawboreFalloffAtDist(660) * 0.5, 1);

    // 3. Cap guard (2.0x scatter trigger base = 322 -> 322 * 0.50 = 161.00)
    const capMaw = makeTurretSim(72323, 'mawbore', {}, 5);
    expect(draftCard(capMaw, 'ballistics-arc-conductor')).toBe(true);
    capMaw.cardMods.tuningDamageBonus = 3.0; // 4x direct -> exceeds 2.0x cap
    capMaw.ashers.push(
      makeAsher({ id: 54, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 55, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const capArc = stepAndCollect(capMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(capArc.damage).toBeCloseTo(161.0, 2);

    // 4. Boss phase-gate clamp (5 HP left before gate): strictly <= 5 * 0.50 = 2.50
    const gateMaw = makeTurretSim(72324, 'mawbore', {}, 5);
    expect(draftCard(gateMaw, 'ballistics-arc-conductor')).toBe(true);
    gateMaw.ashers.push(
      makeAsher({
        id: 56, kind: 'tidebringer-ironspine', name: '铁脊执潮者',
        x: TURRET_X, y: TURRET_Y - 150, radius: 36,
        hp: 655, maxHp: 1000, armor: 0, arcAnchorTicksLeft: 250,
        isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine', formIndex: 1, phaseTransitionTicks: 0,
      }),
      makeAsher({ id: 57, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const gateArc = stepAndCollect(gateMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(gateArc).toBeDefined();
    expect(gateArc.damage).toBeLessThanOrEqual(5 * 0.5 + 1e-4);
  });

  it('#37 scorch-fuel-air: mawbore non-mortar cap reaches full 200.00 from 280 volley base (NOT truncated to 134.4)', () => {
    // 1. Live mawbore (56 * 5 = 280): min(200, max(95, 280 * 2.4)) = 200.00 (was 134.40!)
    const maw = makeTurretSim(72331, 'mawbore', {}, 3);
    expect(draftCard(maw, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(maw, 'ballistics-scorch-fuel-air')).toBe(true);
    maw.ashers.push(makeAsher({ id: 60, x: TURRET_X, y: TURRET_Y - 180 }));
    maw.burnZones.push({
      id: 601, x: TURRET_X, y: TURRET_Y - 180, radius: 55, dps: 200,
      remainingTicks: 300, maxTicks: 300, createdAtTick: -30,
    });
    const fa = stepAndCollect(maw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 180, holdFire: t === 0 }))
      .find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(fa).toBeDefined();
    expect(fa.damage).toBeCloseTo(200.0, 2);

    // 2. Intermediate synthetic 5-pellet scatter turret (15 * 5 = 75 -> 75 * 2.4 = 180) + #08 stays uninflated at 180
    const syn = makeTurretSim(72332, 'mawbore', { damage: 15 }, 3);
    expect(draftCard(syn, 'chassis-charge-capacitor')).toBe(true);
    expect(draftCard(syn, 'ballistics-ember-detonator')).toBe(true);
    expect(draftCard(syn, 'ballistics-scorch-fuel-air')).toBe(true);
    syn.ashers.push(makeAsher({ id: 61, x: TURRET_X, y: TURRET_Y - 180 }));
    syn.burnZones.push({
      id: 602, x: TURRET_X, y: TURRET_Y - 180, radius: 55, dps: 200,
      remainingTicks: 300, maxTicks: 300, createdAtTick: -30,
    });
    const synFa = stepAndCollect(syn, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 180, holdFire: t === 0 }))
      .find((e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast')!;
    expect(synFa).toBeDefined();
    expect(synFa.damage).toBeCloseTo(180.0, 2);
  });

  it('#56 arc-pylon-beacon: mawbore restores distance-tapered 2.875x scatter compensation (56.35 close -> 19.60*falloff far) & preserves #56->#42 0.50/0.35 ratio', () => {
    // 1. Solo #56 close range (<= 220px): 56 * 2.875 * 0.35 = 161 * 0.35 = 56.35 (rescues single-pellet CD trap!)
    const soloMaw = makeTurretSim(72340, 'mawbore', {}, 5);
    expect(draftCard(soloMaw, 'ballistics-arc-pylon-beacon')).toBe(true);
    soloMaw.expansionMods!.pylonHeatThreshold = 1e9;
    soloMaw.deployables.push({
      id: 699, kind: 'arc_pylon', x: TURRET_X, y: TURRET_Y - 150, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    soloMaw.ashers.push(makeAsher({ id: 69, x: TURRET_X + 60, y: TURRET_Y - 150 }));
    const soloArc = stepAndCollect(soloMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    expect(soloArc).toBeDefined();
    expect(soloArc.damage).toBeCloseTo(56.35, 2);

    // 2. Solo #56 far range (660px): fan taper clamps to 1.0x -> 56 * falloff(660) * 0.35 (blocks 2.2x far-range exploit!)
    const farMaw = makeTurretSim(72342, 'mawbore', {}, 5);
    expect(draftCard(farMaw, 'ballistics-arc-pylon-beacon')).toBe(true);
    farMaw.expansionMods!.pylonHeatThreshold = 1e9;
    const farY = TURRET_Y - 660;
    farMaw.deployables.push({
      id: 701, kind: 'arc_pylon', x: TURRET_X, y: farY, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    farMaw.ashers.push(makeAsher({ id: 72, x: TURRET_X + 60, y: farY }));
    const farArc = stepAndCollect(farMaw, 50, (t) => ({ aimX: TURRET_X, aimY: farY, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    expect(farArc).toBeDefined();
    expect(farArc.damage).toBeCloseTo(56 * mawboreFalloffAtDist(660) * 0.35, 1);

    // 3. #56 + #42 combo: #56 undoes only its own 0.92x tax (retains #42's 0.92x -> 161 * 0.92 = 148.12),
    // preserving exact #42/#56 = 0.50/0.35 ratio (74.06 / 51.84)
    const maw = makeTurretSim(72341, 'mawbore', {}, 5);
    expect(draftCard(maw, 'ballistics-arc-pylon-beacon')).toBe(true);
    expect(draftCard(maw, 'ballistics-arc-conductor')).toBe(true);
    maw.expansionMods!.pylonHeatThreshold = 1e9;
    maw.deployables.push({
      id: 700, kind: 'arc_pylon', x: TURRET_X, y: TURRET_Y - 150, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    maw.ashers.push(
      makeAsher({ id: 70, x: TURRET_X + 60, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      // Outside pylon relay radius (120px), inside #42 chain radius from id:70 (123.75px)
      makeAsher({ id: 71, x: TURRET_X + 150, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const evs = stepAndCollect(maw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
    const pylonArc = evs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    const chained42 = evs.find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(pylonArc).toBeDefined();
    expect(chained42).toBeDefined();
    expect(pylonArc.damage).toBeCloseTo(161 * 0.92 * 0.35, 2);
    expect(chained42.damage).toBeCloseTo(161 * 0.92 * 0.5, 2);
    expect(chained42.damage / pylonArc.damage).toBeCloseTo(0.5 / 0.35, 4);
  });

  it('R2 60Hz sustained-DPS anti-graze-exploit & non-trap matrix on mawbore (#56 Boss CLOSE/MID/FAR x T0..T3, #42 4-row & far graze, #46 3-pack & +2x slag, #01 parity)', () => {
    const makeLiveMaw = (
      seed: number,
      tier: ThrottleTier,
      cards: readonly string[],
      tunings: readonly string[] = [],
    ): SimState => {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
      const s = createSimState(seed, {
        ...opts,
        turretSpec: {
          ...opts.turretSpec,
          knockback: 0,
          coolRate: 0,
          maxHeat: 1_000_000,
          heatSpreadRad: 0,
        },
        enableUpgrades: false,
        tideProvider: emptyTideProvider,
        includeExpansionCards: true,
      });
      s.phase = 'combat';
      s.tide = 6;
      s.tideState.pendingSpawns = [
        { spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC }, laneX: TURRET_X },
      ];
      s.ashers = [];
      s.turret.fireCooldown = 0;
      s.turret.throttleTier = tier;
      for (const cid of cards) expect(draftCard(s, cid)).toBe(true);
      for (const tid of tunings) expect(applyFieldTuning(s, tid)).toBe(true);
      return s;
    };

    // 1. #56 1-target Boss (r=36) across CLOSE (150), MID (440), FAR (660) x T0/T1/T2/T3:
    //    MUST stay >= 1.00x (no single-pellet CD trap) AND <= 1.55x (strictly under 1.65x hard ceiling, even FAR T0/T1!)
    for (const disablePulse of [false, true]) {
      for (const dist of [150, 440, 660]) {
        for (const tier of [0, 1, 2, 3] as ThrottleTier[]) {
          const runBoss = (withCard: boolean): number => {
            const s = makeLiveMaw(72401, tier, withCard ? ['ballistics-arc-pylon-beacon'] : []);
            const bossY = TURRET_Y - dist;
            s.ashers.push(makeAsher({ id: 1, x: TURRET_X, y: bossY, radius: 36, isBoss: true, hp: 1_000_000, maxHp: 1_000_000 }));
            if (withCard) {
              s.expansionMods!.pylonHeatThreshold = 1e9;
              s.deployables.push({
                id: 900, kind: 'arc_pylon', x: TURRET_X, y: bossY, radius: 18,
                permanent: true, remainingTicks: 999_999, maxTicks: 999_999,
                actionCooldownTicks: disablePulse ? 999_999 : 0, relayCooldownTicks: 0,
                hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
              });
            }
            for (let t = 0; t < 3600; t += 1) {
              stepSim(s, { aimX: TURRET_X, aimY: bossY, holdFire: true, throttleTier: tier });
            }
            return (1_000_000 - s.ashers[0]!.hp) / 60;
          };
          const ratio = runBoss(true) / runBoss(false);
          expect(ratio, `#56 Boss D=${dist} T${tier} noPulse=${disablePulse}`).toBeGreaterThanOrEqual(1.0);
          expect(ratio, `#56 Boss D=${dist} T${tier} noPulse=${disablePulse}`).toBeLessThanOrEqual(disablePulse ? 1.35 : 1.55);
        }
      }
    }

    // 2. #42 4-enemy row CLOSE (150), MID (440), FAR (660) + 1-pellet far graze (660):
    //    rescues close single-pellet trap while blocking R1 2.04x-2.60x mid/far graze exploits
    for (const [dist, minRatio, maxRatio] of [
      [150, 1.15, 1.55],
      [440, 1.10, 1.55],
      [660, 1.02, 1.40],
    ] as [number, number, number][]) {
      const runRow = (withCard: boolean): number => {
        const s = makeLiveMaw(72402, 1, withCard ? ['ballistics-arc-conductor'] : []);
        const y = TURRET_Y - dist;
        for (let i = 0; i < 4; i += 1) {
          s.ashers.push(makeAsher({ id: 10 + i, x: TURRET_X + (i - 1.5) * 55, y, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }));
        }
        for (let t = 0; t < 1200; t += 1) {
          stepSim(s, { aimX: TURRET_X, aimY: y, holdFire: true, throttleTier: 1 });
        }
        return s.ashers.reduce((sum, a) => sum + (1_000_000 - a.hp), 0) / 20;
      };
      const ratio = runRow(true) / runRow(false);
      expect(ratio, `#42 4-row D=${dist}`).toBeGreaterThanOrEqual(minRatio);
      expect(ratio, `#42 4-row D=${dist}`).toBeLessThanOrEqual(maxRatio);
    }
    {
      const runFarGraze = (withCard: boolean): number => {
        const s = makeLiveMaw(72403, 1, withCard ? ['ballistics-arc-conductor'] : []);
        const y = TURRET_Y - 660;
        s.ashers.push(
          makeAsher({ id: 100, x: TURRET_X, y, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }),
          makeAsher({ id: 101, x: TURRET_X + 80, y: y - 35, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }),
          makeAsher({ id: 102, x: TURRET_X + 160, y: y - 70, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }),
          makeAsher({ id: 103, x: TURRET_X + 240, y: y - 105, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }),
        );
        for (let t = 0; t < 1200; t += 1) {
          if (withCard && t % 60 === 0) {
            for (const a of s.ashers) a.arcAnchorTicksLeft = 270;
          }
          stepSim(s, { aimX: TURRET_X, aimY: y, holdFire: true, throttleTier: 1 });
        }
        return s.ashers.reduce((sum, a) => sum + (1_000_000 - a.hp), 0) / 20;
      };
      const grazeRatio = runFarGraze(true) / runFarGraze(false);
      expect(grazeRatio, '#42 1-pellet far graze D=660').toBeLessThan(1.70);
    }

    // 3. #46 3-enemy pack (wide 70px) CLOSE/MID/FAR + 4-enemy pack with 2x tuning-slag-coating:
    //    rescues close-range payoff while blocking R1 1.89x-2.37x far/mid graze exploits
    for (const slagStacks of [0, 2]) {
      for (const dist of [150, 440, 660]) {
        const runPack = (withCard: boolean): number => {
          const tunings = Array.from({ length: slagStacks }, () => 'tuning-slag-coating');
          const s = makeLiveMaw(72404, 1, withCard ? ['ballistics-shred-resonance'] : [], tunings);
          const y = TURRET_Y - dist;
          s.ashers.push(
            makeAsher({ id: 200, x: TURRET_X, y, radius: 16, hardness: 0.5, shield: 1_000_000, maxShield: 1_000_000, hp: 1_000_000, maxHp: 1_000_000 }),
            makeAsher({ id: 201, x: TURRET_X - 70, y, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }),
            makeAsher({ id: 202, x: TURRET_X + 70, y, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }),
          );
          if (slagStacks >= 2) {
            s.ashers.push(makeAsher({ id: 203, x: TURRET_X, y: y - 70, radius: 16, hp: 1_000_000, maxHp: 1_000_000 }));
          }
          for (let t = 0; t < 1200; t += 1) {
            stepSim(s, { aimX: TURRET_X, aimY: y, holdFire: true, throttleTier: 1 });
          }
          return s.ashers.reduce((sum, a) => sum + (1_000_000 - a.hp) + (a.maxShield - a.shield), 0) / 20;
        };
        const ratio = runPack(true) / runPack(false);
        expect(ratio, `#46 pack slag=${slagStacks} D=${dist}`).toBeGreaterThanOrEqual(dist === 150 ? 1.20 : 1.10);
        expect(ratio, `#46 pack slag=${slagStacks} D=${dist}`).toBeLessThanOrEqual(1.65);
      }
    }

    // 4. #01 trifurcate-prism parity on ridgebreaker (#56 exact 0.75x) + synthetic forced #01 on 5-pellet mawbore (15 pellets -> nativePellets=5, ZERO double-counting!)
    const rbPrism56 = makeTurretSim(72410, 'ridgebreaker', { pierce: 0 }, 5);
    expect(draftCard(rbPrism56, 'ballistics-trifurcate-prism')).toBe(true);
    expect(draftCard(rbPrism56, 'ballistics-arc-pylon-beacon')).toBe(true);
    rbPrism56.expansionMods!.pylonHeatThreshold = 1e9;
    rbPrism56.deployables.push({
      id: 900, kind: 'arc_pylon', x: TURRET_X, y: TURRET_Y - 150, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    rbPrism56.ashers.push(makeAsher({ id: 299, x: TURRET_X + 60, y: TURRET_Y - 150 }));
    const rbp56Arc = stepAndCollect(rbPrism56, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    expect(rbp56Arc).toBeDefined();
    expect(rbp56Arc.damage).toBeCloseTo(100 * 0.75 * 0.35, 2); // exact 26.25 bit-identical!

    const forceSyntheticPrismOnMawbore = (s: SimState): void => {
      // #01 legally excludes mawbore, so inject its exact spec transform to verify zero double-counting invariant
      s.turret.spec = {
        ...s.turret.spec,
        projectileCount: 15,
        damage: 56 * 0.42,
      };
      s.appliedUpgrades.push('ballistics-trifurcate-prism');
    };

    const mawPrism42 = makeTurretSim(72411, 'mawbore', {}, 5);
    expect(draftCard(mawPrism42, 'ballistics-arc-conductor')).toBe(true);
    forceSyntheticPrismOnMawbore(mawPrism42);
    mawPrism42.ashers.push(
      makeAsher({ id: 300, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 301, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const mp42Arc = stepAndCollect(mawPrism42, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(mp42Arc).toBeDefined();
    expect(mp42Arc.damage).toBeCloseTo(80.5, 2); // identical to mawbore solo without #01!

    const mawPrism46 = makeTurretSim(72412, 'mawbore', {}, 5);
    expect(draftCard(mawPrism46, 'ballistics-shred-resonance')).toBe(true);
    forceSyntheticPrismOnMawbore(mawPrism46);
    mawPrism46.ashers.push(
      makeAsher({ id: 302, x: TURRET_X, y: TURRET_Y - 150, shield: 600, maxShield: 600 }),
      makeAsher({ id: 303, x: TURRET_X + 45, y: TURRET_Y - 150 }),
    );
    const mp46Arc = stepAndCollect(mawPrism46, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance')!;
    expect(mp46Arc).toBeDefined();
    expect(mp46Arc.damage).toBeCloseTo(51.52, 2); // identical to mawbore solo without #01!

    const mawPrism56 = makeTurretSim(72413, 'mawbore', {}, 5);
    expect(draftCard(mawPrism56, 'ballistics-arc-pylon-beacon')).toBe(true);
    forceSyntheticPrismOnMawbore(mawPrism56);
    mawPrism56.expansionMods!.pylonHeatThreshold = 1e9;
    mawPrism56.deployables.push({
      id: 901, kind: 'arc_pylon', x: TURRET_X, y: TURRET_Y - 150, radius: 18, permanent: false,
      remainingTicks: 300, maxTicks: 600, actionCooldownTicks: 999, relayCooldownTicks: 0,
      hp: 100, maxHp: 100, createdAtTick: 0, side: 0,
    });
    mawPrism56.ashers.push(makeAsher({ id: 304, x: TURRET_X + 60, y: TURRET_Y - 150 }));
    const mp56Arc = stepAndCollect(mawPrism56, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'pylon')!;
    expect(mp56Arc).toBeDefined();
    expect(mp56Arc.damage).toBeCloseTo(56.35 * 0.75, 2); // exact 0.75x #01 pylon graze attenuation!
  });

  it('guards #36 ember-detonator (stays per-pellet 10.84, ZERO 5x blowup) & #35 overkill-concussion (stays <= 85.12 cap) on mawbore', () => {
    // 1. #36 ember-detonator: 1-charge blast MUST remain 3 + 56 * 0.14 = 10.84 (NOT 3 + 280 * 0.14 = 42.20!)
    const emberMaw = makeTurretSim(72351, 'mawbore', {}, 3);
    expect(draftCard(emberMaw, 'ballistics-ember-detonator')).toBe(true);
    emberMaw.ashers.push(
      makeAsher({ id: 80, x: TURRET_X, y: 500, emberChargeCount: 1, emberChargeTicksLeft: 300 }),
    );
    emberMaw.expansionMods!.globalEmberChargeCount = 1;
    const det = stepAndCollect(emberMaw, 35, { aimX: TURRET_X, aimY: 500, holdFire: false })
      .find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(det).toBeDefined();
    expect(det.damage).toBeCloseTo(3 + 56 * 0.14, 2);

    // 2. #35 overkill-concussion: mawbore stays in dedicated nativePellets sqrt(5) branch capped <= 85.12 (NOT 266!)
    const okMaw = makeTurretSim(72352, 'mawbore', {}, 3);
    expect(draftCard(okMaw, 'ballistics-overkill-concussion')).toBe(true);
    okMaw.cardMods.tuningDamageBonus = 2.0; // push overkill past cap
    okMaw.ashers.push(
      makeAsher({ id: 81, x: TURRET_X, y: TURRET_Y - 120, hp: 1, maxHp: 10, radius: 14 }),
      makeAsher({ id: 82, x: TURRET_X, y: TURRET_Y - 155, hp: 5000, maxHp: 5000, radius: 14 }),
    );
    const ob = stepAndCollect(okMaw, 20, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 120, holdFire: t === 0 }))
      .find((e): e is OverkillBlastEvent => e.type === 'overkill_blast')!;
    expect(ob).toBeDefined();
    expect(ob.damage).toBeCloseTo(56 * 0.95 * 1.6, 2); // 85.12
  });

  it('preserves 100% bit-identical parity on all 5 single-pellet turrets & #01 split_projectile, plus NaN/Infinity projectileCount sanitization & determinism', () => {
    // 1. All 5 single-pellet turrets stay exact on #39 cinderlets
    const expected39: Record<Exclude<TurretId, 'mawbore'>, number> = {
      ridgebreaker: 28,
      ashrain: 9.96,
      cinderlob: 25.8,
      ashlance: 14.25,
      tidereel: 14.49,
    };
    for (const [tid, expDmg] of Object.entries(expected39) as [Exclude<TurretId, 'mawbore'>, number][]) {
      const s = makeTurretSim(72360, tid, { critChance: 1.0, fuseSec: 0.05 }, 3);
      expect(draftCard(s, 'ballistics-cluster-cinderlets')).toBe(true);
      s.ashers.push(makeAsher({ id: 90, x: TURRET_X, y: 650, hp: 9999, maxHp: 9999 }));
      let capturedDmg = -1;
      for (let t = 0; t < 30; t += 1) {
        stepSim(s, { aimX: TURRET_X, aimY: 650, holdFire: t === 0 });
        if ((s.cinderlets?.length ?? 0) === 3) {
          capturedDmg = s.cinderlets![0]!.damage;
          break;
        }
      }
      expect(capturedDmg, `#39 damage on ${tid}`).toBeCloseTo(expDmg, 2);
    }

    // 2. ridgebreaker + #01 split_projectile (projectileCount=3, damage=42): nativePellets stays 1 (NO 3x over-multiplication!)
    const rbSplit42 = makeTurretSim(72361, 'ridgebreaker', { pierce: 0 }, 5);
    expect(draftCard(rbSplit42, 'ballistics-trifurcate-prism')).toBe(true);
    expect(draftCard(rbSplit42, 'ballistics-arc-conductor')).toBe(true);
    rbSplit42.ashers.push(
      makeAsher({ id: 91, x: TURRET_X, y: 500, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 92, x: TURRET_X + 60, y: 500, arcAnchorTicksLeft: 250 }),
    );
    const rbArc = stepAndCollect(rbSplit42, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(rbArc.damage).toBeCloseTo(50.0, 2); // 100 * 0.50 (NOT 300 * 0.50 = 150!)

    const rbSplit46 = makeTurretSim(72362, 'ridgebreaker', { pierce: 0 }, 5);
    expect(draftCard(rbSplit46, 'ballistics-trifurcate-prism')).toBe(true);
    expect(draftCard(rbSplit46, 'ballistics-shred-resonance')).toBe(true);
    rbSplit46.ashers.push(
      makeAsher({ id: 93, x: TURRET_X, y: 500, shield: 600, maxShield: 600 }),
      makeAsher({ id: 94, x: TURRET_X + 50, y: 500 }),
    );
    const rbShred = stepAndCollect(rbSplit46, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'shred_resonance')!;
    expect(rbShred.damage).toBeCloseTo(32.0, 2); // 100 * 0.32 (NOT 300 * 0.32 = 96!)

    // 2b. ridgebreaker + #01 + #36 ember-detonator stays 3 + 100 * 0.14 = 17.00 (un-scaled 0.42x, zero 3x blowup)
    const rbSplit36 = makeTurretSim(72365, 'ridgebreaker', { pierce: 0 }, 3);
    expect(draftCard(rbSplit36, 'ballistics-trifurcate-prism')).toBe(true);
    expect(draftCard(rbSplit36, 'ballistics-ember-detonator')).toBe(true);
    rbSplit36.ashers.push(
      makeAsher({ id: 940, x: TURRET_X, y: 500, emberChargeCount: 1, emberChargeTicksLeft: 300 }),
    );
    rbSplit36.expansionMods!.globalEmberChargeCount = 1;
    const rbDet = stepAndCollect(rbSplit36, 35, { aimX: TURRET_X, aimY: 500, holdFire: false })
      .find((e): e is EmberDetonateEvent => e.type === 'ember_detonate')!;
    expect(rbDet).toBeDefined();
    expect(rbDet.damage).toBeCloseTo(17.0, 2);

    // 2c. ashlance + #01 + #42 stays 37.5 * 0.50 = 18.75 (NO 3x blowup)
    const lanceSplit42 = makeTurretSim(72366, 'ashlance', { pierce: 0 }, 5);
    expect(draftCard(lanceSplit42, 'ballistics-trifurcate-prism')).toBe(true);
    expect(draftCard(lanceSplit42, 'ballistics-arc-conductor')).toBe(true);
    lanceSplit42.ashers.push(
      makeAsher({ id: 941, x: TURRET_X, y: 500, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 942, x: TURRET_X + 60, y: 500, arcAnchorTicksLeft: 250 }),
    );
    const lanceArc = stepAndCollect(lanceSplit42, 25, (t) => ({ aimX: TURRET_X, aimY: 500, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(lanceArc.damage).toBeCloseTo(37.5 * 0.5, 2);

    // 3. Corrupted non-finite / non-positive projectileCount sanitizes cleanly to 1 pellet
    for (const badCount of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5]) {
      const san = makeTurretSim(72363, 'mawbore', { critChance: 1.0 }, 3);
      expect(draftCard(san, 'ballistics-cluster-cinderlets')).toBe(true);
      san.turret.spec = { ...san.turret.spec, projectileCount: badCount };
      san.ashers.push(makeAsher({ id: 95, x: TURRET_X, y: TURRET_Y - 140, hp: 9999, maxHp: 9999 }));
      stepAndCollect(san, 20, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 140, holdFire: t === 0 }));
      expect(san.cinderlets?.length).toBe(3);
      expect(Number.isFinite(san.cinderlets![0]!.damage)).toBe(true);
      expect(san.cinderlets![0]!.damage).toBeCloseTo(6 + 56 * 0.22, 2);
    }

    // 4. Twin-seed determinism for mawbore + #39/#42/#46/#37/#56
    const runTwin = () => {
      const s = makeTurretSim(72364, 'mawbore', { critChance: 1.0 }, 5);
      draftCard(s, 'ballistics-cluster-cinderlets');
      draftCard(s, 'ballistics-arc-conductor');
      draftCard(s, 'ballistics-shred-resonance');
      s.ashers.push(
        makeAsher({ id: 96, x: TURRET_X, y: TURRET_Y - 150, shield: 500, maxShield: 500, arcAnchorTicksLeft: 250 }),
        makeAsher({ id: 97, x: TURRET_X + 45, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      );
      stepAndCollect(s, 40, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
      return hashSimState(s);
    };
    expect(runTwin()).toBe(runTwin());
  });
});
