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
  MAX_DEPLOYABLES,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AnyUpgradeCardDef,
  type Asher,
  type EmergencyBulkheadEvent,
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
    name: `Slice V Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 50;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ashling-grunt',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 120,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? overrides.speed ?? 0,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0.3,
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

function createArenaState(
  seed: number,
  turretId: keyof typeof TURRET_BY_ID = 'ridgebreaker',
  specOverrides: Partial<SimState['turret']['spec']> = {},
): SimState {
  const baseOpts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const state = createSimState(seed, {
    ...baseOpts,
    turretSpec: {
      ...baseOpts.turretSpec,
      ...specOverrides,
    },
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
  // Stationary far-away anchor so tide never auto-clears mid-scenario
  injectAsher(state, { x: ROAD_RIGHT - 20, y: 120, speed: 0, hp: 50_000, maxHp: 50_000 });
  return state;
}

describe('Core Slice V — R63-3 [P1]: deployable wall-mount separation & full 60-card highway slot budget', () => {
  it('V1A: 50-card pool #55(2 wall) + #56(2 pylons) + #57(3 stakes) reaches all 3 active stakes without wall-mount truncation', () => {
    const state = createArenaState(16301, 'ridgebreaker', {
      damage: 10,
      fireRate: 6,
      heatPerShot: 8,
      coolRate: 60,
      pierce: 0,
    });
    expect(applyUpgradeCard(state, 'chassis-shoulder-autocannon', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-arc-pylon-beacon', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-mine-stake', FULL_CARD_POOL)).toBe(true);

    // Pre-place 2 long-lived #56 arc pylons so #56 is at its full cap of 2
    for (let k = 0; k < 2; k += 1) {
      state.deployables.push({
        id: 9100 + k,
        kind: 'arc_pylon',
        x: ROAD_LEFT + 70 + k * 140,
        y: 360,
        radius: 18,
        permanent: false,
        remainingTicks: 3_000,
        maxTicks: 3_000,
        actionCooldownTicks: 90,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      });
    }

    // Fire upward away from stakes/anchor for 3 stake spawn cycles (~700 ticks)
    for (let t = 0; t < 700; t += 1) {
      state.turret.heat = 0;
      state.turret.overheated = false;
      stepSim(state, {
        aimX: ROAD_LEFT + 20,
        aimY: 100,
        holdFire: t % 60 === 0,
        throttleTier: 1,
      });
    }

    const shoulders = state.deployables.filter((d) => d.kind === 'shoulder_autocannon').length;
    const pylons = state.deployables.filter((d) => d.kind === 'arc_pylon').length;
    const stakes = state.deployables.filter((d) => d.kind === 'slag_mine_stake').length;
    expect(shoulders).toBe(2);
    expect(pylons).toBe(2);
    expect(stakes, '#57 must reach full documented cap of 3 stakes alongside #55 + #56').toBe(3);
  });

  it('V1B: 60-card full pool #55+#56+#57+#58+#59+#60 supports all 9 highway fortifications + 4 permanent wall mounts with 0 #57 deadlock', () => {
    const state = createArenaState(16302, 'ridgebreaker', {
      damage: 10,
      fireRate: 6,
      heatPerShot: 8,
      coolRate: 60,
      pierce: 0,
    });
    expect(applyUpgradeCard(state, 'chassis-shoulder-autocannon', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-arc-pylon-beacon', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-mine-stake', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-thermal-sink-tower', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-weld-drone-bay', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-gravity-barricade-rig', FULL_CARD_POOL)).toBe(true);

    // Fill #56(2) and #58(2) alongside the already-deployed #60(2) barricades (= 6 existing highway deployables)
    for (let k = 0; k < 2; k += 1) {
      state.deployables.push({
        id: 9200 + k,
        kind: 'arc_pylon',
        x: ROAD_LEFT + 70 + k * 140,
        y: 340,
        radius: 18,
        permanent: false,
        remainingTicks: 3_000,
        maxTicks: 3_000,
        actionCooldownTicks: 90,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      });
      state.deployables.push({
        id: 9210 + k,
        kind: 'thermal_sink_tower',
        x: ROAD_LEFT + 90 + k * 160,
        y: 280,
        radius: 16,
        permanent: false,
        remainingTicks: 3_000,
        maxTicks: 3_000,
        actionCooldownTicks: 15,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      });
    }

    for (let t = 0; t < 700; t += 1) {
      state.turret.heat = 0;
      state.turret.overheated = false;
      stepSim(state, {
        aimX: ROAD_LEFT + 20,
        aimY: 100,
        holdFire: t % 60 === 0,
        throttleTier: 1,
      });
    }

    const permanentCount = state.deployables.filter((d) => d.permanent).length;
    const highwayCount = state.deployables.filter((d) => !d.permanent).length;
    expect(state.deployables.filter((d) => d.kind === 'shoulder_autocannon').length).toBe(2);
    expect(state.deployables.filter((d) => d.kind === 'weld_drone').length).toBe(2);
    expect(state.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(2);
    expect(state.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(2);
    expect(state.deployables.filter((d) => d.kind === 'arc_pylon').length).toBe(2);
    expect(state.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(3);
    expect(permanentCount).toBe(4);
    expect(highwayCount).toBe(9);
    expect(highwayCount).toBeLessThanOrEqual(MAX_DEPLOYABLES);
  });

  it('V1C: #57 preserves ready cooldown when externally capped at MAX_DEPLOYABLES and #55 never evicts highway deployables', () => {
    const state = createArenaState(16303, 'ridgebreaker', {
      damage: 10,
      fireRate: 6,
      heatPerShot: 0,
      coolRate: 60,
      pierce: 0,
    });
    expect(applyUpgradeCard(state, 'ballistics-slag-mine-stake', FULL_CARD_POOL)).toBe(true);

    // Fill all MAX_DEPLOYABLES highway slots externally
    for (let i = 0; i < MAX_DEPLOYABLES; i += 1) {
      state.deployables.push({
        id: 9300 + i,
        kind: 'arc_pylon',
        x: ROAD_LEFT + 45 + (i % 5) * 70,
        y: 340 + Math.floor(i / 5) * 60,
        radius: 18,
        permanent: false,
        remainingTicks: 2_000,
        maxTicks: 2_000,
        actionCooldownTicks: 90,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      });
    }

    // Drafting #55 (without #58/#60) must NOT evict any of the MAX_DEPLOYABLES highway fortifications
    expect(applyUpgradeCard(state, 'chassis-shoulder-autocannon', FULL_CARD_POOL)).toBe(true);
    expect(state.deployables.filter((d) => d.kind === 'arc_pylon').length).toBe(MAX_DEPLOYABLES);
    expect(state.deployables.filter((d) => d.kind === 'shoulder_autocannon').length).toBe(2);

    // Arm #57 spawn cooldown at 1 tick remaining while highway is completely full
    state.expansionMods!.slagMineLastFireTick = state.tick;
    state.expansionMods!.slagMineSpawnCooldownTicks = 1;
    stepSim(state, { aimX: ROAD_LEFT + 20, aimY: 100, holdFire: true, throttleTier: 1 });
    expect(state.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(0);
    expect(
      state.expansionMods!.slagMineSpawnCooldownTicks,
      'blocked spawn must not burn 3.5s (210-tick) cooldown',
    ).toBe(0);

    // Free 1 highway slot: very next active-fire tick immediately deploys a stake!
    const pylonIdx = state.deployables.findIndex((d) => d.kind === 'arc_pylon');
    state.deployables.splice(pylonIdx, 1);
    stepSim(state, { aimX: ROAD_LEFT + 20, aimY: 100, holdFire: false, throttleTier: 1 });
    expect(state.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(1);
    expect(state.expansionMods!.slagMineSpawnCooldownTicks).toBeGreaterThan(0);
  });
});

describe('Core Slice V — R63-4 [P1]: #41 near-line kill honors #51/#53 bulkhead invuln, #13 Aegis & #49 1.16x damage parity', () => {
  it('V2A: #41 near-line kill (<=150u) under active #51 Emergency Bulkhead invulnerability emits 0 phantom volatile_ashfall_blast(hitTurret=true)', () => {
    const state = createArenaState(16311, 'ridgebreaker', {
      damage: 50,
      fireRate: 10,
      pierce: 0,
      projectileSpeed: 12_000,
      knockback: 0,
      coolRate: 100,
    });
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    state.hp = 1;
    state.expansionMods!.bulkheadInvulnTicksLeft = 60;

    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 50,
      speed: 0,
      hp: 20,
      maxHp: 115,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 50, holdFire: true });
    const blockedHits = events.filter(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.blockedByAegis === true,
    );
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );

    expect(state.hp).toBe(1);
    expect(blockedHits.length).toBe(1);
    expect(
      blasts.length,
      'Bulkhead invulnerability must suppress phantom near-line volatile_ashfall_blast(hitTurret=true)',
    ).toBe(0);
  });

  it('V2B: #41 near-line kill (<=150u) blocked by ready #13 Ablative Plates Aegis emits 0 phantom volatile_ashfall_blast(hitTurret=true)', () => {
    const state = createArenaState(16312, 'ridgebreaker', {
      damage: 50,
      fireRate: 10,
      pierce: 0,
      projectileSpeed: 12_000,
      knockback: 0,
      coolRate: 100,
    });
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_CARD_POOL)).toBe(true);
    expect(state.cardMods.aegisReady).toBe(true);
    state.hp = 100;

    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 50,
      speed: 0,
      hp: 20,
      maxHp: 115,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 50, holdFire: true });
    const blockedHits = events.filter(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.blockedByAegis === true,
    );
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );

    expect(state.hp).toBe(100);
    expect(state.cardMods.aegisReady).toBe(false);
    expect(blockedHits.length).toBe(1);
    expect(
      blasts.length,
      'Aegis-blocked near-line volatile kill must emit 0 phantom volatile_ashfall_blast(hitTurret=true)',
    ).toBe(0);
  });

  it('V2C: #41 near-line kill & breach both report #49 unshielded 1.16x damage accurately, while shielded hit stays 26 and fatal Bulkhead save still emits blast', () => {
    // 1. Unshielded #49 near-line kill: 26 * 1.16 = 30.16
    const nearUnshielded = createArenaState(16313, 'ridgebreaker', {
      damage: 50,
      fireRate: 10,
      pierce: 0,
      projectileSpeed: 12_000,
      knockback: 0,
      coolRate: 100,
    });
    expect(applyUpgradeCard(nearUnshielded, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(nearUnshielded, 'survival-aegis-discharge', FULL_CARD_POOL)).toBe(true);
    nearUnshielded.cardMods.ventBarrierHp = 0;
    nearUnshielded.hp = 100;
    injectAsher(nearUnshielded, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 50,
      speed: 0,
      hp: 20,
      maxHp: 115,
      isVolatileAshfall: true,
    });
    const nearEvs = stepSim(nearUnshielded, {
      aimX: TURRET_X,
      aimY: DEFENSE_LINE_Y - 50,
      holdFire: true,
    });
    const nearBlast = nearEvs.find(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(nearBlast).toBeDefined();
    expect(nearUnshielded.hp).toBeCloseTo(100 - 30.16, 2);
    expect(nearBlast!.damage).toBeCloseTo(30.16, 2);

    // 2. Unshielded #49 breach path (contactDamage=0): symmetric 26 * 1.16 = 30.16
    const breachUnshielded = createArenaState(16314, 'ridgebreaker');
    expect(applyUpgradeCard(breachUnshielded, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(breachUnshielded, 'survival-aegis-discharge', FULL_CARD_POOL)).toBe(
      true,
    );
    breachUnshielded.cardMods.ventBarrierHp = 0;
    breachUnshielded.hp = 100;
    injectAsher(breachUnshielded, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 0.5,
      speed: 120,
      vy: 120,
      contactDamage: 0,
      hp: 115,
      maxHp: 115,
      isVolatileAshfall: true,
    });
    const breachEvs = stepSim(breachUnshielded, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const breachBlast = breachEvs.find(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(breachBlast).toBeDefined();
    expect(breachUnshielded.hp).toBeCloseTo(100 - 30.16, 2);
    expect(breachBlast!.damage).toBeCloseTo(30.16, 2);

    // 3. Shielded #49 near-line kill: barrier absorbs 26 -> no 1.16x tax, blast.damage === 26
    const nearShielded = createArenaState(16315, 'ridgebreaker', {
      damage: 50,
      fireRate: 10,
      pierce: 0,
      projectileSpeed: 12_000,
      knockback: 0,
      coolRate: 100,
    });
    expect(applyUpgradeCard(nearShielded, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(nearShielded, 'survival-aegis-discharge', FULL_CARD_POOL)).toBe(true);
    nearShielded.cardMods.ventBarrierHp = 30;
    nearShielded.hp = 100;
    injectAsher(nearShielded, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 50,
      speed: 0,
      hp: 20,
      maxHp: 115,
      isVolatileAshfall: true,
    });
    const shieldEvs = stepSim(nearShielded, {
      aimX: TURRET_X,
      aimY: DEFENSE_LINE_Y - 50,
      holdFire: true,
    });
    const shieldBlast = shieldEvs.find(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    expect(shieldBlast).toBeDefined();
    expect(shieldBlast!.damage).toBe(26);
    expect(nearShielded.cardMods.ventBarrierHp).toBe(4);
    expect(nearShielded.hp).toBe(100);

    // 4. Control: fatal near-line kill popping #51 Emergency Bulkhead (not yet invulnerable) DOES emit blast
    const bhPop = createArenaState(16316, 'ridgebreaker', {
      damage: 50,
      fireRate: 10,
      pierce: 0,
      projectileSpeed: 12_000,
      knockback: 0,
      coolRate: 100,
    });
    expect(applyUpgradeCard(bhPop, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(bhPop, 'survival-emergency-bulkhead', FULL_CARD_POOL)).toBe(true);
    bhPop.hp = 10;
    injectAsher(bhPop, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      speed: 0,
      hp: 20,
      maxHp: 115,
      isVolatileAshfall: true,
    });
    const bhEvs = stepSim(bhPop, { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true });
    const bhBlasts = bhEvs.filter(
      (e): e is VolatileAshfallBlastEvent =>
        e.type === 'volatile_ashfall_blast' && e.hitTurret === true,
    );
    const bhTriggered = bhEvs.filter(
      (e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead',
    );
    expect(bhPop.hp).toBe(1);
    expect(bhTriggered.length).toBe(1);
    expect(bhBlasts.length).toBe(1);
    expect(bhBlasts[0]!.damage).toBe(26);
  });
});
