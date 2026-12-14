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
    name: `Slice X Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

const IDLE_INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false } as const;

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

describe('Core Slice X — R66-3 [P1]: #50 bulwark active-vent zero-GC yield to #16 manual vent barrier & #36 ember detonator', () => {
  it('X1A: #50+#16 armed waiting to cool past 48% yields past tick 21 (holding active-vent timer at 0), gives 21-tick grace after #16 payout, then slams if still holding', () => {
    const state = createArenaState(16601);
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);

    // ridgebreaker coolRate = 20.5/s (0.34167/tick): 60 -> <= 48 takes 36 ticks (> 21)
    state.turret.heat = 60;
    state.cardMods.ventBarrierArmed = true;
    state.cardMods.ventBarrierGrantsInTide = 0;
    state.cardMods.ventBarrierHp = 10;

    const target = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      hp: 500,
      maxHp: 500,
    });
    const startY = target.y;

    for (let t = 1; t <= 35; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      expect(
        findBulwarkSlams(evs).length,
        `#50 must yield to armed #16 on cease-fire tick ${t} (heat=${state.turret.heat.toFixed(2)})`,
      ).toBe(0);
      expect(state.cardMods.ventBarrierHp).toBe(10);
      expect(state.cardMods.ventBarrierArmed).toBe(true);
      expect(state.cardMods.ventBarrierGrantsInTide).toBe(0);
      expect(
        state.expansionMods!.bulwarkActiveVentTicks,
        `bulwarkActiveVentTicks must stay reset at 0 while yielding on tick ${t}`,
      ).toBe(0);
    }

    // Tick 36: heat crosses <= 48% (47.7), #16 grants +20 (10 -> 30) and clears ventBarrierArmed,
    // then #50 starts a fresh 21-tick grace window (bulwarkActiveVentTicks: 0 -> 1, 0 instant burn).
    const tick36Events = stepSim(state, IDLE_INPUT);
    expect(state.turret.heat).toBeLessThanOrEqual(48 + 1e-9);
    expect(state.cardMods.ventBarrierArmed).toBe(false);
    expect(state.cardMods.ventBarrierGrantsInTide).toBe(1);
    expect(findBulwarkSlams(tick36Events).length).toBe(0);
    expect(state.cardMods.ventBarrierHp).toBe(30);
    expect(state.expansionMods!.bulwarkActiveVentTicks).toBe(1);

    for (let t = 37; t <= 55; t += 1) {
      expect(findBulwarkSlams(stepSim(state, IDLE_INPUT)).length).toBe(0);
      expect(state.cardMods.ventBarrierHp).toBe(30);
      expect(state.expansionMods!.bulwarkActiveVentTicks).toBe(t - 35);
    }

    // Tick 56 (36 + 20): continuing to hold cease-fire completes the 21-tick charge and fires bulwark_slam (30 -> 20).
    const tick56Events = stepSim(state, IDLE_INPUT);
    const slams = findBulwarkSlams(tick56Events);
    expect(slams.length).toBe(1);
    expect(slams[0]!.hitCount).toBe(1);
    expect(state.cardMods.ventBarrierHp).toBe(20); // 10 + 20 (#16) - 10 (#50)
    expect(target.hp).toBeLessThan(500);
    expect(target.y).toBeLessThan(startY);
    expect(state.expansionMods!.bulwarkCooldownTicks).toBe(168);
    expect(state.expansionMods!.bulwarkActiveVentTicks).toBe(0);
  });

  it('X1B: #50+#16 fires on exact tick 21 when #16 is unarmed, tide grant cap is exhausted, or barrier is already at max cap', () => {
    // 1. #16 unarmed -> fires at exact tick 21
    const unarmed = createArenaState(16602);
    expect(applyUpgradeCard(unarmed, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(unarmed, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    unarmed.turret.heat = 60;
    unarmed.cardMods.ventBarrierArmed = false;
    unarmed.cardMods.ventBarrierGrantsInTide = 0;
    unarmed.cardMods.ventBarrierHp = 10;
    injectAsher(unarmed, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    for (let t = 1; t <= 20; t += 1) {
      expect(findBulwarkSlams(stepSim(unarmed, IDLE_INPUT)).length).toBe(0);
    }
    expect(findBulwarkSlams(stepSim(unarmed, IDLE_INPUT)).length).toBe(1);
    expect(unarmed.cardMods.ventBarrierHp).toBe(0);

    // 2. #16 armed, but per-tide grant cap already reached (1/1) -> fires at exact tick 21
    const cappedGrants = createArenaState(16603);
    expect(applyUpgradeCard(cappedGrants, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(
      true,
    );
    expect(applyUpgradeCard(cappedGrants, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(
      true,
    );
    cappedGrants.turret.heat = 60;
    cappedGrants.cardMods.ventBarrierArmed = true;
    cappedGrants.cardMods.ventBarrierGrantsInTide = 1;
    cappedGrants.cardMods.ventBarrierHp = 10;
    injectAsher(cappedGrants, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    for (let t = 1; t <= 20; t += 1) {
      expect(findBulwarkSlams(stepSim(cappedGrants, IDLE_INPUT)).length).toBe(0);
    }
    expect(findBulwarkSlams(stepSim(cappedGrants, IDLE_INPUT)).length).toBe(1);
    expect(cappedGrants.cardMods.ventBarrierHp).toBe(0);

    // 3. #16 armed, but barrier is already full (36/36) -> #16 cannot grant yet, so #50 fires at tick 21 (36 -> 26),
    // and then #16 tops barrier back up to 36 when heat crosses 48% on tick 36!
    const fullBarrier = createArenaState(16604);
    expect(applyUpgradeCard(fullBarrier, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(
      true,
    );
    expect(applyUpgradeCard(fullBarrier, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(
      true,
    );
    fullBarrier.turret.heat = 60;
    fullBarrier.cardMods.ventBarrierArmed = true;
    fullBarrier.cardMods.ventBarrierGrantsInTide = 0;
    fullBarrier.cardMods.ventBarrierHp = 36;
    injectAsher(fullBarrier, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    for (let t = 1; t <= 20; t += 1) {
      expect(findBulwarkSlams(stepSim(fullBarrier, IDLE_INPUT)).length).toBe(0);
    }
    expect(findBulwarkSlams(stepSim(fullBarrier, IDLE_INPUT)).length).toBe(1);
    expect(fullBarrier.cardMods.ventBarrierHp).toBe(26);
    expect(fullBarrier.cardMods.ventBarrierArmed).toBe(true);
    for (let t = 22; t <= 36; t += 1) {
      stepSim(fullBarrier, IDLE_INPUT);
    }
    expect(fullBarrier.cardMods.ventBarrierArmed).toBe(false);
    expect(fullBarrier.cardMods.ventBarrierGrantsInTide).toBe(1);
    expect(fullBarrier.cardMods.ventBarrierHp).toBe(36);
  });

  it('X1C: #50+#36 with live ember charges yields until tick 30 detonation (saving 10 barrier on lethal blast, or giving 21-tick grace before slamming tough survivors)', () => {
    // Part 1: lethal #36 detonation clears the semicircle -> #50 saves 10 barrier with 0 waste
    const lethalSim = createArenaState(16605);
    expect(applyUpgradeCard(lethalSim, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(lethalSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    lethalSim.cardMods.ventBarrierHp = 10;

    const fragile = injectAsher(lethalSim, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      hp: 20,
      maxHp: 20,
      emberChargeCount: 3,
      emberChargeTicksLeft: 360,
    });
    lethalSim.expansionMods!.globalEmberChargeCount = 3;

    for (let t = 1; t <= 29; t += 1) {
      const evs = stepSim(lethalSim, IDLE_INPUT);
      expect(findEmberDetonations(evs).length).toBe(0);
      expect(
        findBulwarkSlams(evs).length,
        `#50 must yield to live #36 countdown on tick ${t}`,
      ).toBe(0);
      expect(lethalSim.cardMods.ventBarrierHp).toBe(10);
      expect(lethalSim.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    }

    const lethalTick30 = stepSim(lethalSim, IDLE_INPUT);
    expect(findEmberDetonations(lethalTick30).length).toBe(1);
    expect(fragile.hp).toBeLessThanOrEqual(0);
    expect(lethalSim.ashers.some((a) => a.id === fragile.id)).toBe(false);
    expect(
      findBulwarkSlams(lethalTick30).length,
      '#50 must not waste barrier after #36 clears all semicircle targets',
    ).toBe(0);
    // 10 barrier saved (not spent on slam) + 2 close-defense non-slam kill rebuild from #36 kill!
    expect(lethalSim.cardMods.ventBarrierHp).toBe(12);
    expect(lethalSim.expansionMods!.bulwarkRebuiltInTide).toBe(2);
    expect(lethalSim.expansionMods!.bulwarkCooldownTicks).toBe(0);

    // Part 2: tough survivor remains after #36 detonation -> 21-tick grace window (0 instant burn on tick 30), then slams on tick 50
    const survivorSim = createArenaState(16606);
    expect(applyUpgradeCard(survivorSim, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(survivorSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(
      true,
    );
    survivorSim.cardMods.ventBarrierHp = 10;

    const tough = injectAsher(survivorSim, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      hp: 500,
      maxHp: 500,
      emberChargeCount: 3,
      emberChargeTicksLeft: 360,
    });
    const toughStartY = tough.y;
    survivorSim.expansionMods!.globalEmberChargeCount = 3;

    for (let t = 1; t <= 29; t += 1) {
      const evs = stepSim(survivorSim, IDLE_INPUT);
      expect(findEmberDetonations(evs).length).toBe(0);
      expect(findBulwarkSlams(evs).length).toBe(0);
      expect(survivorSim.cardMods.ventBarrierHp).toBe(10);
      expect(survivorSim.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    }

    const survivorTick30 = stepSim(survivorSim, IDLE_INPUT);
    expect(findEmberDetonations(survivorTick30).length).toBe(1);
    expect(findBulwarkSlams(survivorTick30).length).toBe(0);
    expect(survivorSim.cardMods.ventBarrierHp).toBe(10);
    expect(survivorSim.expansionMods!.bulwarkActiveVentTicks).toBe(1);

    for (let t = 31; t <= 49; t += 1) {
      expect(findBulwarkSlams(stepSim(survivorSim, IDLE_INPUT)).length).toBe(0);
      expect(survivorSim.cardMods.ventBarrierHp).toBe(10);
      expect(survivorSim.expansionMods!.bulwarkActiveVentTicks).toBe(t - 29);
    }

    const survivorTick50 = stepSim(survivorSim, IDLE_INPUT);
    expect(findBulwarkSlams(survivorTick50).length).toBe(1);
    expect(survivorSim.cardMods.ventBarrierHp).toBe(0);
    expect(tough.hp).toBeLessThan(450); // both #36 detonation and #50 slam dealt damage
    expect(tough.y).toBeLessThan(toughStartY); // knocked back by #50
    expect(survivorSim.expansionMods!.bulwarkCooldownTicks).toBe(168);
    expect(survivorSim.expansionMods!.bulwarkActiveVentTicks).toBe(0);
  });

  it('X1D: #50+#36 never stalls on 0 live embers, dirty globalEmberChargeCount, or mid-countdown ember expiry', () => {
    // 1. Clean 0 embers -> fires on exact tick 21
    const zeroEmber = createArenaState(16607);
    expect(applyUpgradeCard(zeroEmber, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(zeroEmber, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    zeroEmber.cardMods.ventBarrierHp = 10;
    zeroEmber.expansionMods!.globalEmberChargeCount = 0;
    injectAsher(zeroEmber, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    for (let t = 1; t <= 20; t += 1) {
      expect(findBulwarkSlams(stepSim(zeroEmber, IDLE_INPUT)).length).toBe(0);
    }
    expect(findBulwarkSlams(stepSim(zeroEmber, IDLE_INPUT)).length).toBe(1);
    expect(zeroEmber.cardMods.ventBarrierHp).toBe(0);

    // 2. Dirty positive globalEmberChargeCount=5 with 0 valid live carriers (includes dead & non-finite carrier) -> fires at exact tick 21
    const dirtyPositive = createArenaState(16608);
    expect(applyUpgradeCard(dirtyPositive, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(
      true,
    );
    expect(applyUpgradeCard(dirtyPositive, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(
      true,
    );
    dirtyPositive.cardMods.ventBarrierHp = 10;
    dirtyPositive.expansionMods!.globalEmberChargeCount = 5;
    injectAsher(dirtyPositive, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      hp: 500,
      maxHp: 500,
      emberChargeCount: 0,
    });
    injectAsher(dirtyPositive, {
      x: TURRET_X + 40,
      y: DEFENSE_LINE_Y - 90,
      hp: 0,
      maxHp: 200,
      emberChargeCount: 3,
      emberChargeTicksLeft: 300,
    });
    injectAsher(dirtyPositive, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 90,
      hp: 300,
      maxHp: 300,
      emberChargeCount: Number.POSITIVE_INFINITY,
      emberChargeTicksLeft: 300,
    });

    for (let t = 1; t <= 20; t += 1) {
      expect(findBulwarkSlams(stepSim(dirtyPositive, IDLE_INPUT)).length).toBe(0);
    }
    expect(
      findBulwarkSlams(stepSim(dirtyPositive, IDLE_INPUT)).length,
      'dirty globalEmberChargeCount with zero valid live carriers must not stall #50',
    ).toBe(1);
    expect(dirtyPositive.cardMods.ventBarrierHp).toBe(0);

    // 3. Live ember expires on tick 24 before tick 30 -> #50 yields ticks 1..23 (timer at 0), then charges cleanly 21 ticks and fires on tick 44 (never stalls)
    const expiring = createArenaState(16609);
    expect(applyUpgradeCard(expiring, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(expiring, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    expiring.cardMods.ventBarrierHp = 10;
    injectAsher(expiring, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 80,
      hp: 500,
      maxHp: 500,
      emberChargeCount: 2,
      emberChargeTicksLeft: 24,
    });
    expiring.expansionMods!.globalEmberChargeCount = 2;

    for (let t = 1; t <= 23; t += 1) {
      expect(findBulwarkSlams(stepSim(expiring, IDLE_INPUT)).length).toBe(0);
      expect(expiring.expansionMods!.bulwarkActiveVentTicks).toBe(0);
    }
    const tick24Events = stepSim(expiring, IDLE_INPUT);
    expect(findEmberDetonations(tick24Events).length).toBe(0);
    expect(findBulwarkSlams(tick24Events).length).toBe(0);
    expect(expiring.expansionMods!.bulwarkActiveVentTicks).toBe(1);

    for (let t = 25; t <= 43; t += 1) {
      expect(findBulwarkSlams(stepSim(expiring, IDLE_INPUT)).length).toBe(0);
      expect(expiring.expansionMods!.bulwarkActiveVentTicks).toBe(t - 23);
    }
    const tick44Events = stepSim(expiring, IDLE_INPUT);
    expect(findBulwarkSlams(tick44Events).length).toBe(1);
    expect(expiring.cardMods.ventBarrierHp).toBe(0);
  });

  it('X1E (control & determinism): standalone #50 still fires on exact tick 21 and hashSimState is bit-identical across runs', () => {
    const runStandalone = (): { slamTick: number; hashes: string[] } => {
      const sim = createArenaState(16610);
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
      sim.cardMods.ventBarrierHp = 10;
      injectAsher(sim, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

      let slamTick = -1;
      const hashes: string[] = [];
      for (let t = 1; t <= 30; t += 1) {
        const evs = stepSim(sim, IDLE_INPUT);
        if (findBulwarkSlams(evs).length > 0) {
          expect(slamTick).toBe(-1);
          slamTick = t;
        }
        hashes.push(hashSimState(sim));
      }
      expect(sim.cardMods.ventBarrierHp).toBe(0);
      return { slamTick, hashes };
    };

    const a = runStandalone();
    const b = runStandalone();
    expect(a.slamTick).toBe(21);
    expect(b.slamTick).toBe(21);
    expect(a.hashes).toEqual(b.hashes);
  });

  it('X1F: triple-card #50+#16+#36 yields across both #36 (tick 30) and #16 (tick 36), grants 21-tick grace, then slams at tick 56 with deterministic hashSimState', () => {
    const runTriple = (): { detTick: number; grantTick: number; slamTick: number; hashes: string[] } => {
      const sim = createArenaState(16611);
      expect(applyUpgradeCard(sim, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sim, 'ballistics-ember-detonator', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(sim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);

      sim.turret.heat = 60;
      sim.cardMods.ventBarrierArmed = true;
      sim.cardMods.ventBarrierGrantsInTide = 0;
      sim.cardMods.ventBarrierHp = 10;
      injectAsher(sim, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 80,
        hp: 500,
        maxHp: 500,
        emberChargeCount: 3,
        emberChargeTicksLeft: 360,
      });
      sim.expansionMods!.globalEmberChargeCount = 3;

      let detTick = -1;
      let grantTick = -1;
      let slamTick = -1;
      const hashes: string[] = [];
      for (let t = 1; t <= 60; t += 1) {
        const prevGrants = sim.cardMods.ventBarrierGrantsInTide ?? 0;
        const evs = stepSim(sim, IDLE_INPUT);
        if (findEmberDetonations(evs).length > 0) {
          detTick = t;
        }
        if ((sim.cardMods.ventBarrierGrantsInTide ?? 0) > prevGrants) {
          grantTick = t;
        }
        if (findBulwarkSlams(evs).length > 0) {
          slamTick = t;
        }
        hashes.push(hashSimState(sim));
      }
      expect(sim.cardMods.ventBarrierHp).toBe(20); // 10 + 20 (#16) - 10 (#50)
      return { detTick, grantTick, slamTick, hashes };
    };

    const first = runTriple();
    const second = runTriple();
    expect(first.detTick).toBe(30);
    expect(first.grantTick).toBe(36);
    expect(first.slamTick).toBe(56);
    expect(first.hashes).toEqual(second.hashes);
  });

  it('X1G (R69-1 upgraded contract): #50+#16 yields for any non-full barrier curBar < maxBar (giving 21-tick grace after grant), while full barrier curBar === maxBar fires at tick 21', () => {
    // Partial headroom case: curBar=30 < maxBar=36 -> yields through tick 35, #16 tops 30->36 on tick 36 with 0 instant burn,
    // and continuing to hold slams cleanly 20 ticks later on tick 56 (36 -> 26).
    const partialHeadroomSim = createArenaState(16612);
    expect(
      applyUpgradeCard(partialHeadroomSim, 'survival-emergency-purge-shield', FULL_CARD_POOL),
    ).toBe(true);
    expect(
      applyUpgradeCard(partialHeadroomSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL),
    ).toBe(true);
    partialHeadroomSim.turret.heat = 60;
    partialHeadroomSim.cardMods.ventBarrierArmed = true;
    partialHeadroomSim.cardMods.ventBarrierGrantsInTide = 0;
    partialHeadroomSim.cardMods.ventBarrierHp = 30;
    injectAsher(partialHeadroomSim, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    let slamTick = -1;
    let grantTick = -1;
    let barrierAtGrant = -1;
    for (let t = 1; t <= 60; t += 1) {
      const prevGrants = partialHeadroomSim.cardMods.ventBarrierGrantsInTide ?? 0;
      const evs = stepSim(partialHeadroomSim, IDLE_INPUT);
      if (findBulwarkSlams(evs).length > 0) slamTick = t;
      if ((partialHeadroomSim.cardMods.ventBarrierGrantsInTide ?? 0) > prevGrants) {
        grantTick = t;
        barrierAtGrant = partialHeadroomSim.cardMods.ventBarrierHp;
      }
    }
    expect(grantTick).toBe(36);
    expect(barrierAtGrant).toBe(36);
    expect(slamTick, 'must yield during cooling and give 21-tick grace after #16 grant').toBe(56);
    expect(partialHeadroomSim.cardMods.ventBarrierHp).toBe(26);

    // Exact non-overflow boundary: curBar=16, grant=20, maxBar=36 -> yields through tick 35, grants 16->36 on tick 36, slams on tick 56 (36->26)
    const exactFitSim = createArenaState(16613);
    expect(applyUpgradeCard(exactFitSim, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(
      true,
    );
    expect(applyUpgradeCard(exactFitSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(
      true,
    );
    exactFitSim.turret.heat = 60;
    exactFitSim.cardMods.ventBarrierArmed = true;
    exactFitSim.cardMods.ventBarrierGrantsInTide = 0;
    exactFitSim.cardMods.ventBarrierHp = 16;
    injectAsher(exactFitSim, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    let exactSlamTick = -1;
    let exactGrantTick = -1;
    let exactBarrierAtGrant = -1;
    for (let t = 1; t <= 60; t += 1) {
      const prevGrants = exactFitSim.cardMods.ventBarrierGrantsInTide ?? 0;
      const evs = stepSim(exactFitSim, IDLE_INPUT);
      if (findBulwarkSlams(evs).length > 0) exactSlamTick = t;
      if ((exactFitSim.cardMods.ventBarrierGrantsInTide ?? 0) > prevGrants) {
        exactGrantTick = t;
        exactBarrierAtGrant = exactFitSim.cardMods.ventBarrierHp;
      }
    }
    expect(exactGrantTick).toBe(36);
    expect(exactBarrierAtGrant).toBe(36);
    expect(exactSlamTick).toBe(56);
    expect(exactFitSim.cardMods.ventBarrierHp).toBe(26);
  });

  it('X1H (Red-Team R1): #50+#16 never livelocks under zero passive cooling or #27 kiln-draft net-0 / net-heating wind', () => {
    // 1. Zero passive coolRate -> heat does not descend -> must fire on exact tick 21
    const zeroCoolSim = createArenaState(16614);
    zeroCoolSim.turret.spec = { ...zeroCoolSim.turret.spec, coolRate: 0 };
    expect(applyUpgradeCard(zeroCoolSim, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(
      true,
    );
    expect(applyUpgradeCard(zeroCoolSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(
      true,
    );
    zeroCoolSim.turret.heat = 60;
    zeroCoolSim.cardMods.ventBarrierArmed = true;
    zeroCoolSim.cardMods.ventBarrierGrantsInTide = 0;
    zeroCoolSim.cardMods.ventBarrierHp = 10;
    injectAsher(zeroCoolSim, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    let zeroCoolSlamTick = -1;
    for (let t = 1; t <= 30; t += 1) {
      if (findBulwarkSlams(stepSim(zeroCoolSim, IDLE_INPUT)).length > 0) {
        zeroCoolSlamTick = t;
        break;
      }
    }
    expect(zeroCoolSlamTick).toBe(21);
    expect(zeroCoolSim.cardMods.ventBarrierHp).toBe(0);

    // 2. #27 kiln-draft active wind with forcedHeatPerSec >= coolRate (net-heating) -> must fire on tick 21, never stall into overheat!
    const kilnSim = createArenaState(16615);
    expect(applyUpgradeCard(kilnSim, 'survival-emergency-purge-shield', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(kilnSim, 'survival-kinetic-bulwark-slam', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(kilnSim, 'tide-kiln-draft-bellows', FULL_CARD_POOL)).toBe(true);
    kilnSim.turret.spec = { ...kilnSim.turret.spec, coolRate: 10 };
    kilnSim.expansionMods!.kilnDraftForcedHeatPerSec = 14;
    kilnSim.expansionMods!.kilnDraftActiveTicks = 300;
    kilnSim.turret.heat = 65;
    kilnSim.cardMods.ventBarrierArmed = true;
    kilnSim.cardMods.ventBarrierGrantsInTide = 0;
    kilnSim.cardMods.ventBarrierHp = 10;
    injectAsher(kilnSim, { x: TURRET_X, y: DEFENSE_LINE_Y - 80, hp: 500, maxHp: 500 });

    let kilnSlamTick = -1;
    for (let t = 1; t <= 30; t += 1) {
      if (findBulwarkSlams(stepSim(kilnSim, IDLE_INPUT)).length > 0) {
        kilnSlamTick = t;
        break;
      }
    }
    expect(kilnSlamTick).toBe(21);
    expect(kilnSim.turret.overheated).toBe(false);
  });
});
