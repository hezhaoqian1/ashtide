import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AnyUpgradeCardDef,
  type Asher,
  type BulwarkSlamEvent,
  type EmberDetonateEvent,
  type HitEvent,
  type QuenchConeEvent,
  type SimEvent,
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

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice Z Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

const CEASE_FIRE_INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false } as const;
const RESUME_FIRE_INPUT = { aimX: ROAD_RIGHT - 20, aimY: 120, holdFire: true } as const;

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 500;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ashling-grunt',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? DEFENSE_LINE_Y - 80,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? overrides.speed ?? 0,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function createArenaState(seed: number): SimState {
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker!),
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: FULL_CARD_POOL,
  });
  state.phase = 'combat';
  state.tide = 6;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  // Stationary out-of-range anchor so tide never clears mid-scenario
  injectAsher(state, { x: ROAD_RIGHT - 20, y: 120, speed: 0, vy: 0, hp: 50_000, maxHp: 50_000 });
  return state;
}

function findBulwarkSlams(events: readonly SimEvent[]): BulwarkSlamEvent[] {
  return events.filter((e): e is BulwarkSlamEvent => e.type === 'bulwark_slam');
}

function findEmberDetonations(events: readonly SimEvent[]): EmberDetonateEvent[] {
  return events.filter((e): e is EmberDetonateEvent => e.type === 'ember_detonate');
}

function findQuenchCones(events: readonly SimEvent[]): QuenchConeEvent[] {
  return events.filter((e): e is QuenchConeEvent => e.type === 'quench_cone');
}

describe('Core Slice Z — R69-1 [P1] #50 smart yield + 21-tick grace window & R67-6 [P2] #23 quench_cone tuningDamageBonus', () => {
  it('Z1A: #50+#16 at curBar=18, grant=20, maxBar=36 yields through tick 32, tick 33 grants +18->36 with 0 instant slam (21-tick grace); releasing keeps 36, holding slams cleanly 20 ticks later', () => {
    const buildScenario = (seed: number): { state: SimState; target: Asher } => {
      const state = createArenaState(seed);
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
      // ridgebreaker coolRate=20.5/s (0.34167/tick): heat 59 crosses <= 48 on exact tick 33 (tick 32 = 48.07, tick 33 = 47.725)
      state.turret.heat = 59;
      state.cardMods.ventBarrierArmed = true;
      state.cardMods.ventBarrierGrantsInTide = 0;
      state.cardMods.ventBarrierHp = 18;
      expect(state.cardMods.ventBarrierGrant).toBe(20);
      expect(state.cardMods.ventBarrierMax).toBe(36);
      const target = injectAsher(state, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 80,
        hp: 500,
        maxHp: 500,
      });
      return { state, target };
    };

    // Branch 1: release cease-fire during 21-tick grace window -> keep 100% of 36/36 shield
    const releaseRun = buildScenario(16901);
    for (let t = 1; t <= 32; t += 1) {
      const evs = stepSim(releaseRun.state, CEASE_FIRE_INPUT);
      expect(
        findBulwarkSlams(evs).length,
        `#50 must yield to armed #16 at curBar=18 on tick ${t}`,
      ).toBe(0);
      expect(releaseRun.state.cardMods.ventBarrierHp).toBe(18);
      expect(releaseRun.state.cardMods.ventBarrierArmed).toBe(true);
      expect(releaseRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    }

    const tick33Release = stepSim(releaseRun.state, CEASE_FIRE_INPUT);
    expect(releaseRun.state.turret.heat).toBeLessThanOrEqual(48 + 1e-9);
    expect(releaseRun.state.cardMods.ventBarrierArmed).toBe(false);
    expect(releaseRun.state.cardMods.ventBarrierGrantsInTide).toBe(1);
    expect(releaseRun.state.cardMods.ventBarrierHp).toBe(36);
    expect(findBulwarkSlams(tick33Release).length, '0 instant slams on tick 33 grant').toBe(0);
    expect(releaseRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(1);

    // Stay in grace window for 10 ticks, then resume firing -> keeps full 36/36 barrier
    for (let t = 34; t <= 43; t += 1) {
      const evs = stepSim(releaseRun.state, CEASE_FIRE_INPUT);
      expect(findBulwarkSlams(evs).length).toBe(0);
      expect(releaseRun.state.cardMods.ventBarrierHp).toBe(36);
    }
    const resumeEvs = stepSim(releaseRun.state, RESUME_FIRE_INPUT);
    expect(findBulwarkSlams(resumeEvs).length).toBe(0);
    expect(releaseRun.state.cardMods.ventBarrierHp).toBe(36);
    expect(releaseRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);

    // Branch 2: continue holding cease-fire past tick 33 -> slams cleanly 20 ticks later on tick 53 (36 -> 26)
    const holdRun = buildScenario(16901);
    const startY = holdRun.target.y;
    for (let t = 1; t <= 52; t += 1) {
      const evs = stepSim(holdRun.state, CEASE_FIRE_INPUT);
      expect(
        findBulwarkSlams(evs).length,
        `no slam during yield (1..32) or 20-tick grace (33..52) on tick ${t}`,
      ).toBe(0);
      if (t < 33) {
        expect(holdRun.state.cardMods.ventBarrierHp).toBe(18);
        expect(holdRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);
      } else {
        expect(holdRun.state.cardMods.ventBarrierHp).toBe(36);
        expect(holdRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(t - 32);
      }
    }

    const tick53Events = stepSim(holdRun.state, CEASE_FIRE_INPUT);
    const slams = findBulwarkSlams(tick53Events);
    expect(slams.length).toBe(1);
    expect(slams[0]!.hitCount).toBe(1);
    expect(holdRun.state.cardMods.ventBarrierHp).toBe(26); // 36 - 10
    expect(holdRun.target.hp).toBeLessThan(500);
    expect(holdRun.target.y).toBeLessThan(startY);
    expect(holdRun.state.expansionMods!.bulwarkCooldownTicks).toBe(168);
    expect(holdRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);
  });

  it('Z1B: #50+#16 at curBar=14, grant=20, maxBar=36 grants +20->34 on tick 33 with 0 instant burn; releasing keeps 34, holding slams cleanly 20 ticks later (34->24)', () => {
    const buildScenario = (seed: number): SimState => {
      const state = createArenaState(seed);
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
      state.turret.heat = 59;
      state.cardMods.ventBarrierArmed = true;
      state.cardMods.ventBarrierGrantsInTide = 0;
      state.cardMods.ventBarrierHp = 14;
      injectAsher(state, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });
      return state;
    };

    // Release branch: keep 34/36 shield
    const rel = buildScenario(16902);
    for (let t = 1; t <= 32; t += 1) {
      expect(findBulwarkSlams(stepSim(rel, CEASE_FIRE_INPUT)).length).toBe(0);
      expect(rel.cardMods.ventBarrierHp).toBe(14);
      expect(rel.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    }
    const relTick33 = stepSim(rel, CEASE_FIRE_INPUT);
    expect(findBulwarkSlams(relTick33).length).toBe(0);
    expect(rel.cardMods.ventBarrierHp).toBe(34);
    expect(rel.cardMods.ventBarrierArmed).toBe(false);
    expect(rel.expansionMods!.bulwarkActiveVentTicks).toBe(1);

    // Release on last grace tick (tick 52 has 20/21, resume on tick 53 keeps 34)
    for (let t = 34; t <= 52; t += 1) {
      expect(findBulwarkSlams(stepSim(rel, CEASE_FIRE_INPUT)).length).toBe(0);
      expect(rel.cardMods.ventBarrierHp).toBe(34);
    }
    expect(findBulwarkSlams(stepSim(rel, RESUME_FIRE_INPUT)).length).toBe(0);
    expect(rel.cardMods.ventBarrierHp).toBe(34);
    expect(rel.expansionMods!.bulwarkActiveVentTicks).toBe(0);

    // Hold branch: slams on exact tick 53 (34 -> 24)
    const hold = buildScenario(16902);
    for (let t = 1; t <= 52; t += 1) {
      expect(findBulwarkSlams(stepSim(hold, CEASE_FIRE_INPUT)).length).toBe(0);
    }
    expect(hold.cardMods.ventBarrierHp).toBe(34);
    const tick53 = stepSim(hold, CEASE_FIRE_INPUT);
    expect(findBulwarkSlams(tick53).length).toBe(1);
    expect(hold.cardMods.ventBarrierHp).toBe(24);
    expect(hold.expansionMods!.bulwarkActiveVentTicks).toBe(0);
  });

  it('Z1C: #50+#16 at curBar=36 === maxBar does NOT yield -> slams at exact tick 21 (36->26), then #16 refills back to 36', () => {
    const state = createArenaState(16903);
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    state.turret.heat = 59;
    state.cardMods.ventBarrierArmed = true;
    state.cardMods.ventBarrierGrantsInTide = 0;
    state.cardMods.ventBarrierHp = 36;
    injectAsher(state, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    for (let t = 1; t <= 20; t += 1) {
      expect(findBulwarkSlams(stepSim(state, CEASE_FIRE_INPUT)).length).toBe(0);
      expect(state.expansionMods!.bulwarkActiveVentTicks).toBe(t);
    }
    const tick21 = stepSim(state, CEASE_FIRE_INPUT);
    expect(findBulwarkSlams(tick21).length).toBe(1);
    expect(state.cardMods.ventBarrierHp).toBe(26);
    expect(state.cardMods.ventBarrierArmed).toBe(true);

    for (let t = 22; t <= 33; t += 1) {
      stepSim(state, CEASE_FIRE_INPUT);
    }
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    expect(state.cardMods.ventBarrierGrantsInTide).toBe(1);
    expect(state.cardMods.ventBarrierHp).toBe(36);
  });

  it('Z1D: #50+#36 live ember detonation on tick 30 gives 21-tick grace window for tough survivor (0 instant burn on tick 30) and saves all barrier on fragile wipe', () => {
    // Part 1: tough survivor inside 120px — release keeps 10 barrier; holding slams cleanly on tick 50 (10 -> 0)
    const buildSurvivor = (seed: number): { state: SimState; tough: Asher } => {
      const state = createArenaState(seed);
      expect(applyUpgradeCard(state, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
      state.cardMods.ventBarrierHp = 10;
      const tough = injectAsher(state, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 80,
        hp: 500,
        maxHp: 500,
        emberChargeCount: 3,
        emberChargeTicksLeft: 360,
      });
      state.expansionMods!.globalEmberChargeCount = 3;
      return { state, tough };
    };

    const releaseRun = buildSurvivor(16904);
    for (let t = 1; t <= 29; t += 1) {
      const evs = stepSim(releaseRun.state, CEASE_FIRE_INPUT);
      expect(findEmberDetonations(evs).length).toBe(0);
      expect(findBulwarkSlams(evs).length).toBe(0);
      expect(releaseRun.state.cardMods.ventBarrierHp).toBe(10);
      expect(releaseRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    }

    const tick30Rel = stepSim(releaseRun.state, CEASE_FIRE_INPUT);
    expect(findEmberDetonations(tick30Rel).length).toBe(1);
    expect(findBulwarkSlams(tick30Rel).length, '0 instant slam on tick 30 detonation').toBe(0);
    expect(releaseRun.state.cardMods.ventBarrierHp).toBe(10);
    expect(releaseRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(1);

    // Releasing cease-fire during grace window preserves full 10 barrier
    for (let t = 31; t <= 49; t += 1) {
      expect(findBulwarkSlams(stepSim(releaseRun.state, CEASE_FIRE_INPUT)).length).toBe(0);
      expect(releaseRun.state.cardMods.ventBarrierHp).toBe(10);
    }
    expect(findBulwarkSlams(stepSim(releaseRun.state, RESUME_FIRE_INPUT)).length).toBe(0);
    expect(releaseRun.state.cardMods.ventBarrierHp).toBe(10);
    expect(releaseRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);

    // Continuing to hold cease-fire slams cleanly on tick 50 (30 + 20)
    const holdRun = buildSurvivor(16904);
    const toughStartY = holdRun.tough.y;
    for (let t = 1; t <= 49; t += 1) {
      const evs = stepSim(holdRun.state, CEASE_FIRE_INPUT);
      expect(findBulwarkSlams(evs).length).toBe(0);
      if (t === 30) {
        expect(findEmberDetonations(evs).length).toBe(1);
      }
      expect(holdRun.state.cardMods.ventBarrierHp).toBe(10);
    }
    const tick50 = stepSim(holdRun.state, CEASE_FIRE_INPUT);
    expect(findBulwarkSlams(tick50).length).toBe(1);
    expect(holdRun.state.cardMods.ventBarrierHp).toBe(0);
    expect(holdRun.tough.y).toBeLessThan(toughStartY);
    expect(holdRun.state.expansionMods!.bulwarkCooldownTicks).toBe(168);
    expect(holdRun.state.expansionMods!.bulwarkActiveVentTicks).toBe(0);

    // Part 2: fragile-only wipe saves all 10 barrier (+2 close-defense rebuild = 12) even if holding past tick 55
    const fragileSim = createArenaState(16905);
    expect(applyUpgradeCard(fragileSim, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(fragileSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    fragileSim.cardMods.ventBarrierHp = 10;
    const fragile = injectAsher(fragileSim, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      hp: 20,
      maxHp: 20,
      emberChargeCount: 3,
      emberChargeTicksLeft: 360,
    });
    fragileSim.expansionMods!.globalEmberChargeCount = 3;

    let detTick = -1;
    let totalSlams = 0;
    for (let t = 1; t <= 55; t += 1) {
      const evs = stepSim(fragileSim, CEASE_FIRE_INPUT);
      if (findEmberDetonations(evs).length > 0) detTick = t;
      totalSlams += findBulwarkSlams(evs).length;
    }
    expect(detTick).toBe(30);
    expect(fragile.hp).toBeLessThanOrEqual(0);
    expect(totalSlams).toBe(0);
    expect(fragileSim.cardMods.ventBarrierHp).toBe(12); // 10 saved + 2 close-defense rebuild
  });

  it('Z1E: X1H zero-cool, #27 kiln-draft net-heating, and solo #50 still slam at exact tick 21 with deterministic hashes', () => {
    // 1. Zero passive coolRate -> slams at exact tick 21
    const zeroCool = createArenaState(16906);
    zeroCool.turret.spec = { ...zeroCool.turret.spec, coolRate: 0 };
    expect(applyUpgradeCard(zeroCool, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(zeroCool, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    zeroCool.turret.heat = 60;
    zeroCool.cardMods.ventBarrierArmed = true;
    zeroCool.cardMods.ventBarrierGrantsInTide = 0;
    zeroCool.cardMods.ventBarrierHp = 18;
    injectAsher(zeroCool, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    let zeroCoolSlamTick = -1;
    for (let t = 1; t <= 30; t += 1) {
      if (findBulwarkSlams(stepSim(zeroCool, CEASE_FIRE_INPUT)).length > 0) {
        zeroCoolSlamTick = t;
        break;
      }
    }
    expect(zeroCoolSlamTick).toBe(21);
    expect(zeroCool.cardMods.ventBarrierHp).toBe(8);

    // 2. #27 kiln-draft net-heating -> slams at exact tick 21 (never livelocks into overheat)
    const kiln = createArenaState(16907);
    expect(applyUpgradeCard(kiln, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(kiln, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(kiln, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    kiln.turret.spec = { ...kiln.turret.spec, coolRate: 10 };
    kiln.expansionMods!.kilnDraftForcedHeatPerSec = 14;
    kiln.expansionMods!.kilnDraftActiveTicks = 300;
    kiln.turret.heat = 65;
    kiln.cardMods.ventBarrierArmed = true;
    kiln.cardMods.ventBarrierGrantsInTide = 0;
    kiln.cardMods.ventBarrierHp = 18;
    injectAsher(kiln, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    let kilnSlamTick = -1;
    for (let t = 1; t <= 30; t += 1) {
      if (findBulwarkSlams(stepSim(kiln, CEASE_FIRE_INPUT)).length > 0) {
        kilnSlamTick = t;
        break;
      }
    }
    expect(kilnSlamTick).toBe(21);
    expect(kiln.turret.overheated).toBe(false);

    // 3. Solo #50 -> slams at exact tick 21, bit-identical determinism across twin runs
    const runSolo = (): { slamTick: number; hashes: string[] } => {
      const sim = createArenaState(16908);
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
      sim.cardMods.ventBarrierHp = 18;
      injectAsher(sim, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });
      let slamTick = -1;
      const hashes: string[] = [];
      for (let t = 1; t <= 25; t += 1) {
        if (findBulwarkSlams(stepSim(sim, CEASE_FIRE_INPUT)).length > 0) {
          slamTick = t;
        }
        hashes.push(hashSimState(sim));
      }
      expect(sim.cardMods.ventBarrierHp).toBe(8);
      return { slamTick, hashes };
    };
    const soloA = runSolo();
    const soloB = runSolo();
    expect(soloA.slamTick).toBe(21);
    expect(soloB.slamTick).toBe(21);
    expect(soloA.hashes).toEqual(soloB.hashes);
  });

  it('Z2A: #23 quench_cone scales with tuningDamageBonus (0 vs 0.25 -> exact 1.25x) and clamps NaN / Infinity / negative safely to 1.0x', () => {
    const runQuench = (
      tuningBonus: number,
    ): { damageDealt: number; remainingHp: number; ventedHeat: number; hash: string } => {
      const sim = createArenaState(16920);
      expect(applyUpgradeCard(sim, 'chassis-quench-discharge', FULL_CARD_POOL)).toBe(true);
      sim.turret.heat = 80;
      sim.turret.throttleTier = 1;
      sim.cardMods.tuningDamageBonus = tuningBonus;

      const target = injectAsher(sim, {
        x: TURRET_X,
        y: 740,
        hp: 1000,
        maxHp: 1000,
        armor: 0,
        shield: 0,
      });
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
      const cones = findQuenchCones(evs);
      expect(cones.length).toBe(1);
      expect(cones[0]!.hitCount).toBe(1);
      const hitEv = evs.find(
        (e): e is HitEvent => e.type === 'hit' && e.targetId === target.id,
      );
      expect(hitEv).toBeDefined();
      return {
        damageDealt: 1000 - target.hp,
        remainingHp: target.hp,
        ventedHeat: cones[0]!.ventedHeat,
        hash: hashSimState(sim),
      };
    };

    const base = runQuench(0);
    const boosted = runQuench(0.25);
    const boostedTwin = runQuench(0.25);
    const nanRun = runQuench(Number.NaN);
    const infRun = runQuench(Number.POSITIVE_INFINITY);
    const negRun = runQuench(-0.5);

    expect(base.damageDealt).toBeGreaterThan(0);
    expect(boosted.ventedHeat).toBe(base.ventedHeat);
    expect(boosted.damageDealt).toBeCloseTo(base.damageDealt * 1.25, 9);
    expect(boosted.hash).toBe(boostedTwin.hash);

    // Invalid / negative tuningDamageBonus clamps safely to exact 1.0x
    expect(nanRun.damageDealt).toBe(base.damageDealt);
    expect(nanRun.remainingHp).toBe(base.remainingHp);
    expect(infRun.damageDealt).toBe(base.damageDealt);
    expect(infRun.remainingHp).toBe(base.remainingHp);
    expect(negRun.damageDealt).toBe(base.damageDealt);
    expect(negRun.remainingHp).toBe(base.remainingHp);
  });
});
