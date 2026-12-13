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
  type TurretHitEvent,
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
    name: `Slice U Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

const IDLE_INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false } as const;

function createArenaState(seed: number, turretId: keyof typeof TURRET_BY_ID = 'ridgebreaker'): SimState {
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!),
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
  // Keep a far-away stationary anchor alive so the tide never clears & heals during breach tests
  injectAsher(state, { x: TURRET_X + 140, y: 120, speed: 0, hp: 500, maxHp: 500 });
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 200;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ashling-grunt',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? DEFENSE_LINE_Y - 1,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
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

describe('Core Slice U — R136-1 [P1]: #41 volatile breach honors #51 Emergency Bulkhead & blocked volResult', () => {
  it('U1A: #51 Emergency Bulkhead saving lethal #41 volatile breach skips follow-up blast (0 spurious blocked turret_hit, 0 phantom volatile_ashfall_blast)', () => {
    const state = createArenaState(13601);
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 5;

    const breacher = injectAsher(state, {
      y: DEFENSE_LINE_Y - 0.5,
      speed: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, IDLE_INPUT);
    const hits = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    const bulkheads = events.filter((e) => e.type === 'emergency_bulkhead');

    expect(state.hp).toBe(1);
    expect(state.expansionMods?.bulkheadInvulnTicksLeft ?? 0).toBeGreaterThan(0);
    expect(bulkheads.length).toBe(1);
    expect(hits.length, 'only the single lethal-saved breach turret_hit (no spurious 2nd blocked hit)').toBe(1);
    expect(hits[0]!.targetId).toBe(breacher.id);
    expect(hits[0]!.damage).toBe(4);
    expect(hits[0]!.blockedByAegis).not.toBe(true);
    expect(blasts.length, 'no phantom volatile_ashfall_blast(hitTurret=true) after Bulkhead save').toBe(0);
  });

  it('U1B: contactDamage=0 #41 volatile breach blocked by ready #13 Aegis emits 0 phantom volatile_ashfall_blast(hitTurret=true)', () => {
    const state = createArenaState(13602);
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.cardMods.aegisReady = true;
    state.cardMods.aegisCooldownTicks = 0;
    state.hp = 100;

    injectAsher(state, {
      y: DEFENSE_LINE_Y - 0.5,
      speed: 200,
      contactDamage: 0,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, IDLE_INPUT);
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );

    expect(state.hp).toBe(100);
    expect(state.cardMods.aegisReady).toBe(false);
    expect(blasts.length, 'Aegis-blocked volatile blast must not emit phantom hitTurret blast').toBe(0);
  });

  it('U1C (control): when contactDamage leaves hp > 0 without triggering Bulkhead, lethal follow-up volatile blast pops Bulkhead and DOES emit volatile_ashfall_blast(hitTurret=true)', () => {
    const state = createArenaState(13603);
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 20;

    injectAsher(state, {
      y: DEFENSE_LINE_Y - 0.5,
      speed: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, IDLE_INPUT);
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    const bulkheads = events.filter((e) => e.type === 'emergency_bulkhead');

    expect(state.hp).toBe(1);
    expect(bulkheads.length).toBe(1);
    expect(blasts.length, 'real volatile blast that popped Bulkhead must emit volatile_ashfall_blast').toBe(1);
  });

  it('U1D (control): #41 volatile breach while already under active Bulkhead invulnerability emits 1 blocked breach hit and 0 volatile blasts', () => {
    const state = createArenaState(13604);
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 1;
    state.expansionMods!.bulkheadInvulnTicksLeft = 60;

    injectAsher(state, {
      y: DEFENSE_LINE_Y - 0.5,
      speed: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, IDLE_INPUT);
    const hits = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );

    expect(state.hp).toBe(1);
    expect(hits.length).toBe(1);
    expect(hits[0]!.blockedByAegis).toBe(true);
    expect(hits[0]!.attackKind).toBe('breach');
    expect(blasts.length).toBe(0);
  });

  it('U1E: two same-tick #41 volatile breachers when #51 Bulkhead saves the 1st emit 0 volatile blasts and cleanly block the 2nd under invulnerability', () => {
    const state = createArenaState(13605);
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 5;

    const first = injectAsher(state, {
      x: TURRET_X - 24,
      y: DEFENSE_LINE_Y - 0.5,
      speed: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });
    const second = injectAsher(state, {
      x: TURRET_X + 24,
      y: DEFENSE_LINE_Y - 0.5,
      speed: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, IDLE_INPUT);
    const hits = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );

    expect(state.hp).toBe(1);
    expect(blasts.length).toBe(0);
    expect(hits.length).toBe(2);
    expect(hits[0]!.targetId).toBe(first.id);
    expect(hits[0]!.damage).toBe(4);
    expect(hits[1]!.targetId).toBe(second.id);
    expect(hits[1]!.blockedByAegis).toBe(true);
    expect(hits[1]!.attackKind).toBe('breach');
  });
});
