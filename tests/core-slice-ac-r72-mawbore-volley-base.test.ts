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
    applyFieldTuning(synMaw, 'tuning-heavy-barrels');
    const tuningMult = 1 + synMaw.cardMods.tuningDamageBonus;
    synMaw.ashers.push(makeAsher({ id: 3, x: TURRET_X, y: TURRET_Y - 140, hp: 9999, maxHp: 9999 }));
    stepAndCollect(synMaw, 20, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 140, holdFire: t === 0 }));
    expect(synMaw.cinderlets?.length).toBe(3);
    expect(synMaw.cinderlets![0]!.damage).toBeCloseTo(17.0 * tuningMult, 2);
  });

  it('#46 shred-resonance: mawbore scales arcs from 5x56=280 volley base -> 89.60/arc (64% volley), honors falloff/cap/#08/Boss gate/0.15s CD', () => {
    // 1. Close range: 2 arcs (0.50 / 0.20), each 280 * 0.32 = 89.60 (NOT 17.92!)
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
      expect(a.damage).toBeCloseTo(89.6, 2);
    }

    // 2. Far range (660px): respects mawbore distance falloff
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
    const expectedFarArc = Math.round(280 * mawboreFalloffAtDist(660) * 0.32 * 100) / 100;
    expect(farArcs[0]!.damage).toBeCloseTo(expectedFarArc, 1);

    // 3. Cap guard: activeTideDamageBonus = 2.0 (3.0x direct -> 268.8 > 182 cap) caps at 0.65 * 280 * tuningMult = 182.00 (NOT 0.65 * 56 = 36.40!)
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
    expect(capArcs[0]!.damage).toBeCloseTo(280 * 0.65, 2); // 182.00

    // 3b. #08 charge-capacitor: scales linearly with #08 damageMultiplier (1.38x -> 123.65) while keeping uninflated cap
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
    expect(chgArcs[0]!.damage).toBeCloseTo(Math.round(56 * 1.38 * 5 * 0.32 * 100) / 100, 2); // 123.65

    // 4. Boss phase-gate clamp: 5 HP above Ironspine P1->P2 gate (655 -> 650) MUST NOT fabricate 5 * 5 = 25!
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

  it('#42 arc-conductor: mawbore scales chain from 5x56=280 volley base -> 140.00/hop (50% volley), strips crit, honors 2.0x cap, falloff & Boss gate', () => {
    // 1. Close range: own 0.92x tax undone + 5x volley restoration -> 280 * 0.50 = 140.00 (NOT 28.00!)
    const closeMaw = makeTurretSim(72321, 'mawbore', {}, 5);
    expect(draftCard(closeMaw, 'ballistics-arc-conductor')).toBe(true);
    closeMaw.ashers.push(
      makeAsher({ id: 50, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 51, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const evs = stepAndCollect(closeMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }));
    const arcs = evs.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor');
    expect(arcs.length).toBe(1); // 0.20s CD blocks pellets 2..5
    expect(arcs[0]!.damage).toBeCloseTo(140.0, 2);

    // 2. Guaranteed crit still yields exact pre-crit 140.00
    const critMaw = makeTurretSim(72322, 'mawbore', { critChance: 1.0 }, 5);
    expect(draftCard(critMaw, 'ballistics-arc-conductor')).toBe(true);
    critMaw.ashers.push(
      makeAsher({ id: 52, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 53, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const critArc = stepAndCollect(critMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(critArc.damage).toBeCloseTo(140.0, 2);

    // 3. Cap guard (2.0x volley base = 560 -> 560 * 0.50 = 280.00, NOT 56.00!)
    const capMaw = makeTurretSim(72323, 'mawbore', {}, 5);
    expect(draftCard(capMaw, 'ballistics-arc-conductor')).toBe(true);
    capMaw.cardMods.tuningDamageBonus = 3.0; // 4x direct -> exceeds 2.0x volley cap
    capMaw.ashers.push(
      makeAsher({ id: 54, x: TURRET_X, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
      makeAsher({ id: 55, x: TURRET_X + 55, y: TURRET_Y - 150, arcAnchorTicksLeft: 250 }),
    );
    const capArc = stepAndCollect(capMaw, 25, (t) => ({ aimX: TURRET_X, aimY: TURRET_Y - 150, holdFire: t === 0 }))
      .find((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'conductor')!;
    expect(capArc.damage).toBeCloseTo(280.0, 2);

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

  it('#56 arc-pylon-beacon: mawbore restores 0.75x volley base (210 * 0.35 = 73.50) with falloff & preserves #56->#42 0.50/0.35 ratio', () => {
    // 1. Solo #56 close range (<= 220px): 56 * (5 * 0.75) * 0.35 = 210 * 0.35 = 73.50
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
    expect(soloArc.damage).toBeCloseTo(73.5, 2);

    // 2. Solo #56 far range (660px): respects mawbore distance falloff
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
    expect(farArc.damage).toBeCloseTo(73.5 * mawboreFalloffAtDist(660), 1);

    // 3. #56 + #42 combo: #56 undoes only its own 0.92x tax (retains #42's 0.92x -> 210 * 0.92 = 193.2),
    // preserving exact #42/#56 = 0.50/0.35 ratio (96.60 / 67.62)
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
    expect(pylonArc.damage).toBeCloseTo(210 * 0.92 * 0.35, 2);
    expect(chained42.damage).toBeCloseTo(210 * 0.92 * 0.5, 2);
    expect(chained42.damage / pylonArc.damage).toBeCloseTo(0.5 / 0.35, 4);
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
