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
  stepSim,
  turretDefToCreateSimOptions,
  type AnyUpgradeCardDef,
  type Asher,
  type SimState,
  type TideConfig,
  type TideProvider,
  type VolatileAshfallBlastEvent,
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
    name: `Slice W Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

const IDLE_INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false } as const;

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 200;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ashling-grunt',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? DEFENSE_LINE_Y - 0.5,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? overrides.speed ?? 120,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0.3,
    speed: overrides.speed ?? 120,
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
  // Stationary anchor so tide never clears mid-scenario
  injectAsher(state, { x: ROAD_RIGHT - 20, y: 120, speed: 0, vy: 0, hp: 50_000, maxHp: 50_000 });
  return state;
}

describe('Core Slice W — R64-3 [P1]: #41 volatile breach single-breach count & #49 partial-barrier parity', () => {
  it('W1A: single #41 volatile breacher (contactDamage > 0, no barrier) increments breachedInTide by 1 (not 2)', () => {
    const state = createArenaState(16401);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 100;
    state.tideState.breachedInTide = 0;

    injectAsher(state, { contactDamage: 10, isVolatileAshfall: true });
    const events = stepSim(state, IDLE_INPUT);

    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(blasts.length).toBe(1);
    expect(state.hp).toBe(64); // 100 - 10 - 26
    expect(
      state.tideState.breachedInTide,
      'single volatile breacher must increment breachedInTide by exactly 1',
    ).toBe(1);
  });

  it('W1B: single #41 volatile breacher with contactDamage=0 & #49 unshielded still increments breachedInTide by 1 (not 2) while reporting 30.16 blast', () => {
    const state = createArenaState(16402);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-aegis-discharge', FULL_CARD_POOL)).toBe(true);
    state.cardMods.ventBarrierHp = 0;
    state.hp = 100;
    state.tideState.breachedInTide = 0;

    injectAsher(state, { contactDamage: 0, isVolatileAshfall: true });
    const events = stepSim(state, IDLE_INPUT);

    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(blasts.length).toBe(1);
    expect(blasts[0]!.damage).toBeCloseTo(30.16, 2);
    expect(state.hp).toBeCloseTo(100 - 30.16, 2);
    expect(
      state.tideState.breachedInTide,
      'contactDamage=0 volatile breacher must increment breachedInTide by exactly 1',
    ).toBe(1);
  });

  it('W1C: #49 active with barrier >= contactDamage (10 barrier vs 10 contact + 26 volatile) does NOT apply 1.16x unshielded tax to follow-up volatile blast and counts 1 breach', () => {
    const state = createArenaState(16403);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-aegis-discharge', FULL_CARD_POOL)).toBe(true);
    state.cardMods.ventBarrierHp = 10;
    state.hp = 100;
    state.tideState.breachedInTide = 0;

    injectAsher(state, { contactDamage: 10, isVolatileAshfall: true });
    const events = stepSim(state, IDLE_INPUT);

    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(blasts.length).toBe(1);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(
      blasts[0]!.damage,
      'shielded breach start must not double-tax follow-up volatile blast with #49 1.16x',
    ).toBe(26);
    expect(state.hp).toBeCloseTo(74, 2); // 10 absorbed by barrier + 26 un-taxed volatile
    expect(
      state.tideState.breachedInTide,
      'volatile blast overflowing onto hull after barrier-absorbed contact must count 1 breach',
    ).toBe(1);
  });

  it('W1D: #49 active with partial barrier < contactDamage (3 barrier vs 5 contact + 26 volatile) deals 2 + 26 = 28 hull damage (no 1.16x) and counts 1 breach', () => {
    const state = createArenaState(16404);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-aegis-discharge', FULL_CARD_POOL)).toBe(true);
    state.cardMods.ventBarrierHp = 3;
    state.hp = 100;
    state.tideState.breachedInTide = 0;

    injectAsher(state, { contactDamage: 5, isVolatileAshfall: true });
    const events = stepSim(state, IDLE_INPUT);

    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(blasts.length).toBe(1);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(blasts[0]!.damage).toBe(26);
    expect(state.hp).toBeCloseTo(72, 2); // (5 - 3) + 26 = 28
    expect(state.tideState.breachedInTide).toBe(1);
  });

  it('W1E (control): full barrier absorbing both contact (10) and volatile (26) keeps breachedInTide=0; two distinct volatile breachers increment breachedInTide by 2', () => {
    // 1. Full barrier preserves cleanClear (breachedInTide === 0)
    const shielded = createArenaState(16405);
    expect(applyUpgradeCard(shielded, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    shielded.cardMods.ventBarrierMax = 60;
    shielded.cardMods.ventBarrierHp = 50;
    shielded.hp = 100;
    shielded.tideState.breachedInTide = 0;
    injectAsher(shielded, { contactDamage: 10, isVolatileAshfall: true });
    stepSim(shielded, IDLE_INPUT);
    expect(shielded.cardMods.ventBarrierHp).toBe(14);
    expect(shielded.hp).toBe(100);
    expect(shielded.tideState.breachedInTide).toBe(0);

    // 2. Two distinct same-tick volatile breachers -> breachedInTide === 2 (not 4!)
    const dual = createArenaState(16406);
    expect(applyUpgradeCard(dual, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    dual.maxHp = 200;
    dual.hp = 200;
    dual.tideState.breachedInTide = 0;
    injectAsher(dual, { x: TURRET_X - 24, contactDamage: 10, isVolatileAshfall: true });
    injectAsher(dual, { x: TURRET_X + 24, contactDamage: 10, isVolatileAshfall: true });
    stepSim(dual, IDLE_INPUT);
    expect(dual.hp).toBe(200 - 2 * (10 + 26));
    expect(dual.tideState.breachedInTide).toBe(2);
  });
});
