import { describe, expect, it } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS,
  BOSS_MIN_COLOSSAL_RADIUS,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  HEAT_FLARE_CEASE_FIRE_TICKS,
  IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  clampBossPushbackYAgainstBosses,
  createDefaultCardModifiers,
  createSimState,
  getBossEngageY,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

type HitEvent = Extract<SimEvent, { type: 'hit' }>;
type ArcChainEvent = Extract<SimEvent, { type: 'arc_chain' }>;
type BossAbilityEvent = Extract<SimEvent, { type: 'boss_ability' }>;
type BossPhaseEvent = Extract<SimEvent, { type: 'boss_phase_change' }>;

const EXPECTED_SEPARATION_RATIO = 0.98;
const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 240, holdFire: false };

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function findCard(id: string): AnyUpgradeCardDef {
  const card = FULL_POOL.find((c) => c.id === id);
  if (card === undefined) {
    throw new Error(`Missing card ${id}`);
  }
  return card;
}

function getEffect<K extends string>(
  card: AnyUpgradeCardDef,
  kind: K,
): Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }> {
  const eff = card.ruleHook.effects.find((e) => e.kind === kind);
  if (eff === undefined) {
    throw new Error(`Missing effect ${kind} on card ${card.id}`);
  }
  return eff as Extract<AnyUpgradeCardDef['ruleHook']['effects'][number], { readonly kind: K }>;
}

const KILL_VENT_02_EFF = getEffect(CARD_BY_ID['chassis-kill-vent']!, 'kill_heat_vent');
const CRYO_26_EFF = getEffect(findCard('chassis-cryo-inversion-core'), 'cryo_inversion_redline');
const VOLATILE_41_EFF = getEffect(findCard('tide-volatile-ashfall'), 'volatile_ashfall_tide');
const STORM_48_EFF = getEffect(findCard('tide-storm-pylon-surge'), 'storm_pylon_surge_tide');

const IRONSPINE_DEF = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
const BREACHFANG_DEF = TIDEBRINGER_BY_ID['tidebringer-breachfang']!;
const ASHENCROWN_DEF = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice BB Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function createArenaState(
  seed: number,
  turretId: TurretId,
  extraCards: readonly UpgradeCardDef[] = [],
  specOverrides: Partial<TurretSpec> = {},
  tide = 5,
  maxHp = 1_000_000,
  totalTides = 20,
): SimState {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const pool = extraCards.length > 0 ? [...FULL_POOL, ...extraCards] : FULL_POOL;
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      optimalRangeMax: 2_000,
      farRangeDamageMult: 1,
      ...specOverrides,
    },
    maxHp,
    totalTides,
    enableUpgrades: false,
    upgradeCards: pool,
    tideProvider: makeEmptyTideProvider(),
  });
  state.phase = 'combat';
  state.tide = tide;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [
    {
      spawnAtTick: 1_000_000,
      spec: DEFAULT_ASHER_SPEC,
      laneX: TURRET_X,
    },
  ];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.deployables = [];
  state.cinderlets = [];
  state.filaments = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 20_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const speed = overrides.speed ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? DEFAULT_ASHER_SPEC.id,
    name: overrides.name ?? `SliceBBTarget #${id}`,
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 480,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? speed,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed,
    contactDamage: overrides.contactDamage ?? 16,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function injectBoss(state: SimState, overrides: Partial<Asher> = {}): Asher {
  return injectAsher(state, {
    kind: overrides.kind ?? 'warden',
    archetype: overrides.archetype ?? 'warden',
    radius: overrides.radius ?? BOSS_MIN_COLOSSAL_RADIUS,
    isBoss: true,
    formIndex: overrides.formIndex ?? 1,
    entranceComplete: overrides.entranceComplete ?? true,
    kbResist: overrides.kbResist ?? 0.85,
    meleeAttackIntervalTicks: overrides.meleeAttackIntervalTicks ?? 120,
    meleeAttackCooldownTicks: overrides.meleeAttackCooldownTicks ?? 120,
    pressureCooldownTicks: overrides.pressureCooldownTicks ?? 600,
    summonCooldownTicks: overrides.summonCooldownTicks ?? 600,
    ...overrides,
  });
}

describe('Core Slice BB — R165-1 [P1]: Flush #41 -> #15 counter-salvo knockback across phases 1–4 & clean scratch in finally', () => {
  const safeDistPx = VOLATILE_41_EFF.safeDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
  const nearVolatileY = DEFENSE_LINE_Y - Math.max(24, safeDistPx * 0.5);
  const expectedCounterKb = TURRET_BY_ID.ridgebreaker.stats.knockback;

  it('1A) applies full #15 counter-salvo knockback when #41 volatile_ashfall triggers during Phase 1 (burn), Phase 2 (turret overheat_blast), Phase 3 (deployable mine), and Phase 4 (projectile)', () => {
    // Phase 1: stepBurnZones kills near-turret volatile ashfall
    {
      const state = createArenaState(
        165_101,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, knockback: expectedCounterKb },
        5,
      );
      expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      const volatile = injectAsher(state, {
        x: TURRET_X,
        y: nearVolatileY,
        hp: 1,
        maxHp: 100,
        isVolatileAshfall: true,
      });
      const soakStartY = 460;
      const soak = injectAsher(state, {
        x: TURRET_X,
        y: soakStartY,
        hp: 50_000,
        maxHp: 50_000,
        kbResist: 0,
      });
      state.burnZones.push({
        id: state.nextEntityId++,
        x: volatile.x,
        y: volatile.y,
        radius: 30,
        dps: 300,
        armorShred: 0,
        remainingTicks: 10,
        maxTicks: 10,
        createdAtTick: state.tick,
      });

      const events = stepSim(state, IDLE_INPUT);
      expect(volatile.hp).toBeLessThanOrEqual(0);
      expect(events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true)).toBe(
        true,
      );
      expect(soakStartY - soak.y, 'Phase 1 burn #41->#15 knockback must not be wiped').toBeCloseTo(
        expectedCounterKb,
        3,
      );
    }

    // Phase 2: stepTurret (#08 overheat_blast) kills near-turret volatile ashfall
    {
      const state = createArenaState(
        165_102,
        'ridgebreaker',
        [],
        {
          coolRate: 0,
          heatPerShot: 50,
          damage: 1,
          projectileSpeed: 900,
          pierce: 0,
          knockback: expectedCounterKb,
        },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-overheat-blast', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      state.turret.heat = state.turret.spec.maxHeat - 10;

      const volatile = injectAsher(state, {
        x: TURRET_X - 80,
        y: nearVolatileY,
        hp: 1,
        maxHp: 100,
        isVolatileAshfall: true,
      });
      const soakStartY = 420;
      const soak = injectAsher(state, {
        x: TURRET_X + 120,
        y: soakStartY,
        hp: 50_000,
        maxHp: 50_000,
        kbResist: 0,
      });

      const events = stepSim(state, { aimX: TURRET_X - 180, aimY: 200, holdFire: true, throttleTier: 1 });
      expect(volatile.hp).toBeLessThanOrEqual(0);
      expect(events.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
      expect(events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true)).toBe(
        true,
      );
      expect(
        soakStartY - soak.y,
        'Phase 2 stepTurret overheat_blast #41->#15 knockback must not be wiped',
      ).toBeCloseTo(expectedCounterKb, 3);
    }

    // Phase 3: stepDeployablesExpansion (slag_mine_stake proximity blast) kills near-turret volatile ashfall
    {
      const state = createArenaState(
        165_103,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, knockback: expectedCounterKb },
        5,
      );
      expect(applyUpgradeCard(state, 'ballistics-slag-mine-stake', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      const volatile = injectAsher(state, {
        x: TURRET_X,
        y: nearVolatileY,
        hp: 1,
        maxHp: 100,
        isVolatileAshfall: true,
      });
      const soakStartY = 420;
      const soak = injectAsher(state, {
        x: TURRET_X + 90,
        y: soakStartY,
        hp: 50_000,
        maxHp: 50_000,
        kbResist: 0,
      });
      state.deployables!.push({
        id: state.nextEntityId++,
        kind: 'slag_mine_stake',
        x: volatile.x,
        y: volatile.y,
        radius: 14,
        permanent: false,
        remainingTicks: 120,
        maxTicks: 120,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: state.tick - 1,
        side: 0,
      });

      const events = stepSim(state, IDLE_INPUT);
      expect(volatile.hp).toBeLessThanOrEqual(0);
      expect(events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true)).toBe(
        true,
      );
      expect(
        soakStartY - soak.y,
        'Phase 3 stepDeployablesExpansion #41->#15 knockback must not be wiped',
      ).toBeCloseTo(expectedCounterKb, 3);
    }

    // Phase 4: stepProjectilesAndDamage kills near-turret volatile ashfall
    {
      const state = createArenaState(
        165_104,
        'ridgebreaker',
        [],
        {
          coolRate: 0,
          heatPerShot: 0,
          damage: 120,
          pierce: 0,
          knockback: expectedCounterKb,
          projectileSpeed: 12_000,
        },
        5,
      );
      expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      const volatile = injectAsher(state, {
        x: TURRET_X,
        y: nearVolatileY,
        hp: 30,
        maxHp: 100,
        isVolatileAshfall: true,
      });
      const soakStartY = 440;
      const soak = injectAsher(state, {
        x: TURRET_X + 90,
        y: soakStartY,
        hp: 50_000,
        maxHp: 50_000,
        kbResist: 0,
      });

      const events = stepSim(state, {
        aimX: volatile.x,
        aimY: volatile.y,
        holdFire: true,
        throttleTier: 1,
      });
      expect(volatile.hp).toBeLessThanOrEqual(0);
      expect(events.some((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true)).toBe(
        true,
      );
      expect(
        soakStartY - soak.y,
        'Phase 4 stepProjectilesAndDamage #41->#15 knockback must not be wiped',
      ).toBeCloseTo(expectedCounterKb, 3);
    }
  });

  it('1B) cleans counterSalvoKbScratch on early defeat so stale Ashers never leak across runs and melee-breach #15 stays exact', () => {
    // Run 1: two near-turret volatile ashfalls die in Phase 1 burn; first triggers #15 queuing knockback on soak1
    // (placed closest to defense line so #15 hits soak1 rather than v2), then v2 deals fatal hull damage -> defeat!
    const nearDmg = VOLATILE_41_EFF.nearBlastTurretDamage;
    const run1 = createArenaState(
      165_105,
      'ridgebreaker',
      [],
      { coolRate: 0, heatPerShot: 0, knockback: expectedCounterKb },
      5,
      nearDmg + 5,
    );
    expect(applyUpgradeCard(run1, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(run1, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    const v1 = injectAsher(run1, {
      x: TURRET_X - 110,
      y: nearVolatileY,
      hp: 1,
      maxHp: 100,
      isVolatileAshfall: true,
    });
    const v2 = injectAsher(run1, {
      x: TURRET_X + 110,
      y: nearVolatileY,
      hp: 1,
      maxHp: 100,
      isVolatileAshfall: true,
    });
    const soak1 = injectAsher(run1, {
      x: TURRET_X,
      y: nearVolatileY + 18,
      hp: 50_000,
      maxHp: 50_000,
      kbResist: 0,
    });
    run1.burnZones.push(
      {
        id: run1.nextEntityId++,
        x: v1.x,
        y: v1.y,
        radius: 24,
        dps: 300,
        armorShred: 0,
        remainingTicks: 10,
        maxTicks: 10,
        createdAtTick: run1.tick,
      },
      {
        id: run1.nextEntityId++,
        x: v2.x,
        y: v2.y,
        radius: 24,
        dps: 300,
        armorShred: 0,
        remainingTicks: 10,
        maxTicks: 10,
        createdAtTick: run1.tick,
      },
    );
    stepSim(run1, IDLE_INPUT);
    expect(v1.hp).toBeLessThanOrEqual(0);
    expect(v2.hp).toBeLessThanOrEqual(0);
    expect(run1.phase).toBe('defeat');
    const soak1YAfterDefeat = soak1.y;

    // Run 2: fresh simulation triggers Phase 4 #41->#15 knockback on soak2; soak1 from Run 1 MUST NOT move!
    const run2 = createArenaState(
      165_106,
      'ridgebreaker',
      [],
      {
        coolRate: 0,
        heatPerShot: 0,
        damage: 120,
        pierce: 0,
        knockback: expectedCounterKb,
        projectileSpeed: 12_000,
      },
      5,
    );
    expect(applyUpgradeCard(run2, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(run2, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    injectAsher(run2, {
      x: TURRET_X,
      y: nearVolatileY,
      hp: 30,
      maxHp: 100,
      isVolatileAshfall: true,
    });
    const soak2StartY = 460;
    const soak2 = injectAsher(run2, {
      x: TURRET_X + 90,
      y: soak2StartY,
      hp: 50_000,
      maxHp: 50_000,
      kbResist: 0,
    });
    stepSim(run2, { aimX: TURRET_X, aimY: nearVolatileY, holdFire: true, throttleTier: 1 });
    expect(soak1.y).toBe(soak1YAfterDefeat);
    expect(soak2StartY - soak2.y).toBeCloseTo(expectedCounterKb, 3);

    // Regression guard: classic melee-breach #15 inside stepAshersAndBreaches still pushes cleanly
    const meleeRun = createArenaState(
      165_107,
      'ridgebreaker',
      [],
      { coolRate: 0, heatPerShot: 0, knockback: expectedCounterKb },
      5,
    );
    expect(applyUpgradeCard(meleeRun, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
    injectAsher(meleeRun, {
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 0.5,
      hp: 500,
      maxHp: 500,
      speed: 60,
      vy: 60,
      contactDamage: 20,
      kbResist: 1,
    });
    const meleeSoakStartY = 460;
    const meleeSoak = injectAsher(meleeRun, {
      x: TURRET_X,
      y: meleeSoakStartY,
      hp: 50_000,
      maxHp: 50_000,
      kbResist: 0,
    });
    stepSim(meleeRun, IDLE_INPUT);
    expect(meleeSoakStartY - meleeSoak.y).toBeCloseTo(expectedCounterKb, 3);
  });
});

describe('Core Slice BB — R165-2 [P1]: Prevent Boss-on-Boss stacking across all 4 upward recoil & pushback sites', () => {
  it('2A) Site 1 (transitionTidebringerPhase): P1->P2 standoff recoil stops cleanly below an upper Boss instead of stacking at ratio = 0.000, while single-Boss hits exact safeStandoffY', () => {
    const ironP2 = IRONSPINE_DEF.phases[1]!;
    const p2StopRangePx = Number((ironP2.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4));
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const expectedMinDist = (bossR + bossR) * EXPECTED_SEPARATION_RATIO;

    const runTransition = (withUpperBoss: boolean) => {
      const state = createArenaState(
        165_201,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 600, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      const bossA = injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 10,
        radius: bossR,
        hp: Math.ceil(1000 * ironP2.hpThresholdRatio) + 20,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 1,
      });
      const safeStandoffY = Math.max(
        getBossEngageY(bossA),
        DEFENSE_LINE_Y - Math.max(bossR + 28, p2StopRangePx * 0.5),
      );
      const bossB = withUpperBoss
        ? injectBoss(state, {
            tidebringerId: IRONSPINE_DEF.id,
            x: TURRET_X,
            y: safeStandoffY,
            radius: bossR,
            hp: 10_000,
            maxHp: 10_000,
            speed: 0,
            vy: 0,
            stopRange: p2StopRangePx,
            formIndex: 2,
          })
        : null;
      const events = stepSim(state, {
        aimX: bossA.x,
        aimY: bossA.y,
        holdFire: true,
        throttleTier: 1,
      });
      return { bossA, bossB, safeStandoffY, events };
    };

    // Single-Boss baseline reaches exact safeStandoffY
    const solo = runTransition(false);
    expect(
      solo.events.some((e): e is BossPhaseEvent => e.type === 'boss_phase_change' && e.toForm === 2),
    ).toBe(true);
    expect(solo.bossA.y).toBeCloseTo(solo.safeStandoffY, 4);

    // Dual-Boss: Boss A MUST stop cleanly below Boss B (>= 0.98 * sumR), NEVER ratio = 0.000!
    const dual = runTransition(true);
    expect(
      dual.events.some((e): e is BossPhaseEvent => e.type === 'boss_phase_change' && e.toForm === 2),
    ).toBe(true);
    const dist = Math.hypot(dual.bossA.x - dual.bossB!.x, dual.bossA.y - dual.bossB!.y);
    expect(dist / (bossR + bossR)).toBeGreaterThanOrEqual(EXPECTED_SEPARATION_RATIO - 1e-4);
    expect(dual.bossA.y).toBeCloseTo(dual.bossB!.y + expectedMinDist, 3);
  });

  it('2B) Site 2 (Ironspine P1 shield shatter pushback): stops cleanly below upper Boss without overlapping, while single-Boss pushes back full distance', () => {
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const expectedMinDist = (bossR + bossR) * EXPECTED_SEPARATION_RATIO;
    const pushPx = IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS * ROAD_TO_WORLD_SCALE;

    const runShatter = (withUpperBoss: boolean) => {
      const state = createArenaState(
        165_202,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 800, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      const upperY = 500;
      const startY = upperY + expectedMinDist + 4; // validly separated by +4px before 15px pushback
      const bossB = withUpperBoss
        ? injectBoss(state, {
            tidebringerId: IRONSPINE_DEF.id,
            x: TURRET_X,
            y: upperY,
            radius: bossR,
            hp: 10_000,
            maxHp: 10_000,
            speed: 0,
            vy: 0,
            formIndex: 2,
          })
        : null;
      const bossA = injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X,
        y: startY,
        radius: bossR,
        hp: 10_000,
        maxHp: 10_000,
        shield: 120,
        maxShield: 200,
        shieldDamageReduction: 0,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 1,
      });
      const events = stepSim(state, {
        aimX: bossA.x,
        aimY: bossA.y,
        holdFire: true,
        throttleTier: 1,
      });
      return { bossA, bossB, startY, events };
    };

    const solo = runShatter(false);
    expect(
      solo.events.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(solo.bossA.y).toBeCloseTo(solo.startY - pushPx, 3);

    const dual = runShatter(true);
    expect(
      dual.events.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      ),
    ).toBe(true);
    const dist = Math.hypot(dual.bossA.x - dual.bossB!.x, dual.bossA.y - dual.bossB!.y);
    expect(dist / (bossR + bossR)).toBeGreaterThanOrEqual(EXPECTED_SEPARATION_RATIO - 1e-4);
    expect(dual.bossA.y).toBeCloseTo(dual.bossB!.y + expectedMinDist, 3);
  });

  it('2C) Site 3 (charge interrupt pushback): prevents Breachfang lunge interrupt from stacking onto upper Boss while single-Boss pushes back full pushbackRoadUnits', () => {
    const breachP1 = BREACHFANG_DEF.phases[0]!;
    const pushPx = Number((breachP1.chargeInterrupt!.pushbackRoadUnits * ROAD_TO_WORLD_SCALE).toFixed(4));
    const bossR = 38;
    const expectedMinDist = (bossR + bossR) * EXPECTED_SEPARATION_RATIO;
    expect(pushPx).toBeGreaterThan(expectedMinDist); // Validly separated at dist === pushPx -> raw push lands at ratio = 0.000!

    const runInterrupt = (withUpperBoss: boolean) => {
      const state = createArenaState(
        165_203,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 250, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        15,
      );
      const upperY = 500;
      const startY = upperY + pushPx; // validly separated (> expectedMinDist), raw pushback lands directly on upperY!
      const bossB = withUpperBoss
        ? injectBoss(state, {
            tidebringerId: BREACHFANG_DEF.id,
            x: TURRET_X,
            y: upperY,
            radius: bossR,
            hp: 10_000,
            maxHp: 10_000,
            speed: 0,
            vy: 0,
            formIndex: 2,
          })
        : null;
      const bossA = injectBoss(state, {
        tidebringerId: BREACHFANG_DEF.id,
        x: TURRET_X,
        y: startY,
        radius: bossR,
        hp: 2000,
        maxHp: 2000,
        shield: 0,
        maxShield: 0,
        speed: 0,
        vy: 0,
        formIndex: 1,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 40,
        telegraphTotalTicks: 69,
        chargeInterruptPushbackPx: pushPx,
        chargeInterruptThresholdRatio: breachP1.chargeInterrupt!.damageThresholdRatio,
      });
      const events = stepSim(state, {
        aimX: bossA.x,
        aimY: bossA.y,
        holdFire: true,
        throttleTier: 1,
      });
      return { bossA, bossB, startY, events };
    };

    const solo = runInterrupt(false);
    expect(
      solo.events.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(solo.bossA.y).toBeCloseTo(solo.startY - pushPx, 3);

    const dual = runInterrupt(true);
    expect(
      dual.events.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      ),
    ).toBe(true);
    const dist = Math.hypot(dual.bossA.x - dual.bossB!.x, dual.bossA.y - dual.bossB!.y);
    expect(dist / (bossR + bossR)).toBeGreaterThanOrEqual(EXPECTED_SEPARATION_RATIO - 1e-4);
    expect(dual.bossA.y).toBeCloseTo(dual.bossB!.y + expectedMinDist, 3);
  });

  it('2D) Site 4 (Ashencrown heat-flare vent pushback): stops cleanly below upper Boss while single-Boss pushes back full 48u', () => {
    const bossR = ASHENCROWN_DEF.bodyRadius;
    const expectedMinDist = (bossR + bossR) * EXPECTED_SEPARATION_RATIO;
    const pushPx = ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS * ROAD_TO_WORLD_SCALE;

    const runHeatFlareVent = (withUpperBoss: boolean) => {
      const state = createArenaState(
        165_204,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0 },
        20,
      );
      state.turret.heat = 40;
      state.turret.shotsFired = 1;
      state.turret.ceaseFireTicks = HEAT_FLARE_CEASE_FIRE_TICKS;

      const upperY = 500;
      const startY = upperY + expectedMinDist + 4; // validly separated by +4px before 36px vent pushback
      const bossB = withUpperBoss
        ? injectBoss(state, {
            tidebringerId: ASHENCROWN_DEF.id,
            x: TURRET_X,
            y: upperY,
            radius: bossR,
            hp: 10_000,
            maxHp: 10_000,
            speed: 0,
            vy: 0,
            stopRange: 0,
            formIndex: 2,
          })
        : null;
      const bossA = injectBoss(state, {
        tidebringerId: ASHENCROWN_DEF.id,
        x: TURRET_X,
        y: startY,
        radius: bossR,
        hp: 10_000,
        maxHp: 10_000,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 1,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 1,
        telegraphTotalTicks: 54,
      });
      const events = stepSim(state, IDLE_INPUT);
      return { bossA, bossB, startY, events };
    };

    const solo = runHeatFlareVent(false);
    expect(
      solo.events.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'heat_flare' &&
          e.phase === 'trigger' &&
          e.counterplayBreak === true,
      ),
    ).toBe(true);
    expect(solo.bossA.y).toBeCloseTo(solo.startY - pushPx, 3);

    const dual = runHeatFlareVent(true);
    expect(
      dual.events.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'heat_flare' &&
          e.phase === 'trigger' &&
          e.counterplayBreak === true,
      ),
    ).toBe(true);
    const dist = Math.hypot(dual.bossA.x - dual.bossB!.x, dual.bossA.y - dual.bossB!.y);
    expect(dist / (bossR + bossR)).toBeGreaterThanOrEqual(EXPECTED_SEPARATION_RATIO - 1e-4);
    expect(dual.bossA.y).toBeCloseTo(dual.bossB!.y + expectedMinDist, 3);
  });

  it('2E) Lateral chord geometry, lower-Boss non-interference, and 3-Boss order-invariance during recoil', () => {
    const ironP2 = IRONSPINE_DEF.phases[1]!;
    const p2StopRangePx = Number((ironP2.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4));
    const bossR = BOSS_MIN_COLOSSAL_RADIUS;
    const minDist = (bossR + bossR) * EXPECTED_SEPARATION_RATIO;

    // 1. Lateral offset (|dx| = 40 < minDist): clamps to circular chord o.y + sqrt(minDist^2 - dx^2)
    {
      const dx = 40;
      const state = createArenaState(
        165_205,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 600, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      const bossA = injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 10,
        radius: bossR,
        hp: Math.ceil(1000 * ironP2.hpThresholdRatio) + 20,
        maxHp: 1000,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 1,
      });
      const safeStandoffY = Math.max(
        getBossEngageY(bossA),
        DEFENSE_LINE_Y - Math.max(bossR + 28, p2StopRangePx * 0.5),
      );
      const bossB = injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X + dx,
        y: safeStandoffY,
        radius: bossR,
        hp: 10_000,
        maxHp: 10_000,
        speed: 0,
        vy: 0,
        stopRange: p2StopRangePx,
        formIndex: 2,
      });
      stepSim(state, { aimX: bossA.x, aimY: bossA.y, holdFire: true, throttleTier: 1 });
      const expectedY = bossB.y + Math.sqrt(minDist * minDist - dx * dx);
      expect(bossA.y).toBeCloseTo(expectedY, 3);
      expect(Math.hypot(bossA.x - bossB.x, bossA.y - bossB.y)).toBeCloseTo(minDist, 3);
    }

    // 2. Boss B completely cleared laterally (|dx| >= minDist) OR strictly below prevY -> zero interference
    {
      const state = createArenaState(
        165_206,
        'ridgebreaker',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 600, pierce: 2, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      const bossA = injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 25,
        radius: bossR,
        hp: Math.ceil(1000 * ironP2.hpThresholdRatio) + 20,
        maxHp: 1000,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 1,
      });
      const safeStandoffY = Math.max(
        getBossEngageY(bossA),
        DEFENSE_LINE_Y - Math.max(bossR + 28, p2StopRangePx * 0.5),
      );
      // Lateral clear boss at standoff + lower boss strictly below prevY (pierce=2 passes through to bossA)
      injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X + minDist + 12,
        y: safeStandoffY,
        radius: bossR,
        hp: 10_000,
        maxHp: 10_000,
        speed: 0,
        vy: 0,
        stopRange: p2StopRangePx,
        formIndex: 2,
      });
      injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 2,
        radius: bossR,
        hp: 10_000,
        maxHp: 10_000,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 2,
      });
      stepSim(state, { aimX: bossA.x, aimY: bossA.y, holdFire: true, throttleTier: 1 });
      expect(bossA.y).toBeCloseTo(safeStandoffY, 3);
    }

    // 2b. [BB-R1-1] Same-row (o.y === prevY) or sub-micron-lower Boss (prevY < o.y <= prevY + 1e-6)
    //     MUST NOT cancel upward recoil, since moving upward strictly increases distance from every o.y >= prevY
    {
      const state = createArenaState(165_208, 'ridgebreaker', [], {}, 5);
      const bossA = injectBoss(state, { x: 220, y: DEFENSE_LINE_Y, radius: bossR });
      const bossSameRow = injectBoss(state, {
        x: 220 + minDist - 2,
        y: DEFENSE_LINE_Y,
        radius: bossR,
      });
      const bossSubMicronLower = injectBoss(state, {
        x: 220,
        y: DEFENSE_LINE_Y + 5e-7,
        radius: bossR,
      });
      expect(
        clampBossPushbackYAgainstBosses([bossA, bossSameRow], bossA, 655, DEFENSE_LINE_Y),
      ).toBe(655);
      expect(
        clampBossPushbackYAgainstBosses([bossA, bossSubMicronLower], bossA, 655, DEFENSE_LINE_Y),
      ).toBe(655);
    }

    // 3. 3-Boss order-invariance & NaN-safety in clampBossPushbackYAgainstBosses
    {
      const state = createArenaState(165_207, 'ridgebreaker', [], {}, 5);
      const bossA = injectBoss(state, { x: TURRET_X, y: 810, radius: bossR });
      const bossB = injectBoss(state, { x: TURRET_X, y: 500, radius: bossR });
      const bossC = injectBoss(state, { x: TURRET_X, y: 500 + minDist, radius: bossR });
      const yOrder1 = clampBossPushbackYAgainstBosses([bossA, bossB, bossC], bossA, 500, 810);
      const yOrder2 = clampBossPushbackYAgainstBosses([bossC, bossA, bossB], bossA, 500, 810);
      expect(yOrder1).toBeCloseTo(500 + 2 * minDist, 4);
      expect(yOrder2).toBe(yOrder1);

      // Corrupted NaN obstacle is safely ignored
      const corrupt = injectBoss(state, { x: Number.NaN, y: 600, radius: bossR });
      const yWithCorrupt = clampBossPushbackYAgainstBosses([bossA, corrupt], bossA, 500, 810);
      expect(yWithCorrupt).toBe(500);
    }
  });
});

describe('Core Slice BB — @tide-sys R87-1 [P1]: #48 + #02 shared killHeatRefundBudget', () => {
  const vent02 = KILL_VENT_02_EFF.heatRefund;
  const maxPerSec02 = KILL_VENT_02_EFF.maxHeatRefundPerSec!;
  const vent48 = STORM_48_EFF.heatVentOnKill;

  it('3A) caps #48 kill heat vent to remaining #02 killHeatRefundBudget and consumes it, while keeping storm chain 100% intact', () => {
    const state = createArenaState(
      165_301,
      'ashlance',
      [],
      { coolRate: 0, heatPerShot: 0, damage: 120, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
      5,
    );
    expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
    expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02, 4);

    // Kill 1: full budget (9.2) -> #02 vents 5.8, #48 vents remaining min(6.0, 3.4) = 3.4 -> total 9.2, budget = 0!
    state.turret.heat = 50;
    const spitter1 = injectAsher(state, {
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X,
      y: 620,
      hp: 30,
      maxHp: 30,
    });
    const soak = injectAsher(state, {
      x: TURRET_X + 80,
      y: 480,
      hp: 50_000,
      maxHp: 50_000,
    });
    const evs1 = stepSim(state, { aimX: spitter1.x, aimY: spitter1.y, holdFire: true, throttleTier: 1 });
    expect(spitter1.hp).toBeLessThanOrEqual(0);
    expect(
      evs1.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon')
        .length,
    ).toBe(1);
    expect(soak.hp).toBeLessThan(50_000);
    const expectedTotalKill1 = Math.min(maxPerSec02, vent02 + vent48);
    expect(50 - state.turret.heat).toBeCloseTo(expectedTotalKill1, 3);
    expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(0, 4);

    // Wait exactly #48 cooldown (27t = 0.45s), then kill spitter 2:
    // budget refilled to 9.2 * 27/60 = 4.14 (< 5.8), so #02 takes all 4.14 and #48 vents 0 while storm chain STILL fires!
    const cdTicks = state.expansionMods!.stormPylonCooldownTicks!;
    expect(cdTicks).toBeGreaterThan(0);
    for (let t = 0; t < cdTicks; t += 1) {
      stepSim(state, IDLE_INPUT);
    }
    const heatBeforeKill2 = 50;
    state.turret.heat = heatBeforeKill2;
    const budgetBeforeKill2 = state.cardMods.killHeatRefundBudget;
    const spitter2 = injectAsher(state, {
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X,
      y: 620,
      hp: 30,
      maxHp: 30,
    });
    const soakHpBeforeKill2 = soak.hp;
    const evs2 = stepSim(state, { aimX: spitter2.x, aimY: spitter2.y, holdFire: true, throttleTier: 1 });
    expect(spitter2.hp).toBeLessThanOrEqual(0);
    expect(
      evs2.filter((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon')
        .length,
    ).toBe(1);
    expect(soak.hp).toBeLessThan(soakHpBeforeKill2);
    // Budget refills 1 tick in stepTurret before kill, so total vented <= budgetBeforeKill2 + maxPerSec02 / TICK_RATE
    const maxAllowedVent2 = Math.min(maxPerSec02, budgetBeforeKill2 + maxPerSec02 / TICK_RATE);
    expect(heatBeforeKill2 - state.turret.heat).toBeCloseTo(maxAllowedVent2, 3);
    expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(0, 4);
  });

  it('3B) restores Tier-2 overheat parity for tidereel and ashrain under #02 + #48 with rapid spitter kills every 0.45s (never flips to NEVER overheat)', () => {
    const measureOverheatSec = (turretId: TurretId, withStorm48: boolean): number | null => {
      const state = createArenaState(165_302, turretId, [], {}, 5);
      expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      if (withStorm48) {
        expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      }
      // Keep a live soak far above the spitter kill lane so storm chains always have a target
      injectAsher(state, { x: TURRET_X + 120, y: 260, hp: 1_000_000, maxHp: 1_000_000 });

      const maxTicks = 25 * TICK_RATE;
      for (let t = 0; t < maxTicks; t += 1) {
        // Inject a fresh fragile spitter every 27 ticks (0.45s = #48 cooldown) right in turret fire line
        if (t % 27 === 0) {
          injectAsher(state, {
            kind: 'ember-spitter',
            archetype: 'spitter',
            x: TURRET_X,
            y: 660,
            hp: 1,
            maxHp: 30,
          });
        }
        const evs = stepSim(state, {
          aimX: TURRET_X,
          aimY: 660,
          holdFire: true,
          throttleTier: 2,
        });
        if (evs.some((e) => e.type === 'overheat' && e.entered)) {
          return (t + 1) / TICK_RATE;
        }
      }
      return null;
    };

    for (const turretId of ['tidereel', 'ashrain'] as const) {
      const solo02Sec = measureOverheatSec(turretId, false);
      const pair02And48Sec = measureOverheatSec(turretId, true);
      expect(solo02Sec, `${turretId} solo #02 must overheat`).not.toBeNull();
      expect(
        pair02And48Sec,
        `${turretId} #02 + #48 must NOT flip to NEVER overheat under shared budget`,
      ).not.toBeNull();
      expect(
        pair02And48Sec!,
        `${turretId} #02 + #48 overheat time must stay near solo #02 (ratio=${(pair02And48Sec! / solo02Sec!).toFixed(2)}x)`,
      ).toBeLessThanOrEqual(solo02Sec! * 1.25);
    }
  });

  it('3C) preserves solo #48 unchanged, handles synthetic unlimited #02, protects budget under #26 Cryo Redline block, and fails closed on NaN budget', () => {
    // 1. Solo #48 (no #02): full 6.0 heat vent unchanged
    {
      const solo48 = createArenaState(
        165_303,
        'ashlance',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 120, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      expect(applyUpgradeCard(solo48, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      solo48.turret.heat = 50;
      const spitter = injectAsher(solo48, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 620,
        hp: 30,
        maxHp: 30,
      });
      injectAsher(solo48, { x: TURRET_X + 80, y: 480, hp: 50_000, maxHp: 50_000 });
      stepSim(solo48, { aimX: spitter.x, aimY: spitter.y, holdFire: true, throttleTier: 1 });
      expect(50 - solo48.turret.heat).toBeCloseTo(vent48, 4);
    }

    // 2. Synthetic #02 with killHeatRefund > 0 and maxHeatRefundPerSec = 0 -> #48 skips duplicate vent, storm chain intact
    {
      const base02 = CARD_BY_ID['chassis-kill-vent']!;
      const uncapped02: UpgradeCardDef = {
        ...base02,
        id: 'bb-synth-uncapped-02',
        name: 'Synthetic Uncapped Kill Vent',
        ruleHook: {
          ...base02.ruleHook,
          effects: [
            {
              kind: 'kill_heat_vent',
              heatRefund: 4.0,
              overheatLockCutSec: 0,
              passiveCoolMultiplier: 1,
            },
          ],
        },
      };
      const pool = [...FULL_POOL, uncapped02];
      const state = createArenaState(
        165_304,
        'ashlance',
        [uncapped02],
        { coolRate: 0, heatPerShot: 0, damage: 120, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      expect(applyUpgradeCard(state, uncapped02.id, pool)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', pool)).toBe(true);
      state.turret.heat = 50;
      const spitter = injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 620,
        hp: 30,
        maxHp: 30,
      });
      injectAsher(state, { x: TURRET_X + 80, y: 480, hp: 50_000, maxHp: 50_000 });
      const evs = stepSim(state, { aimX: spitter.x, aimY: spitter.y, holdFire: true, throttleTier: 1 });
      expect(
        evs.some((e): e is ArcChainEvent => e.type === 'arc_chain' && e.arcSource === 'storm_pylon'),
      ).toBe(true);
      expect(50 - state.turret.heat).toBeCloseTo(4.0, 4);
    }

    // 3. #02 + #48 + #26 Cryo Inversion: when #48 cooling is blocked by Cryo Redline, killHeatRefundBudget is NOT wasted!
    {
      const state = createArenaState(
        165_305,
        'ashlance',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 120, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'chassis-cryo-inversion-core', FULL_POOL)).toBe(true);
      const cryoFloor = state.turret.spec.maxHeat * CRYO_26_EFF.lowRedlineMaxRatio;
      // [R93-4] Start just above cryoFloor + vent02 so #02 vents 5.8 leaving heat at cryoFloor + 1.0,
      // and #48 smoothly clamps to > cryoFloor (deducting ONLY actual vented ~1.0, preserving remaining budget)!
      const startHeat = cryoFloor + vent02 + 1.0;
      state.turret.heat = startHeat;
      state.cardMods.killHeatRefundBudget = maxPerSec02;
      const spitter = injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 620,
        hp: 30,
        maxHp: 30,
      });
      injectAsher(state, { x: TURRET_X + 80, y: 480, hp: 50_000, maxHp: 50_000 });
      stepSim(state, { aimX: spitter.x, aimY: spitter.y, holdFire: true, throttleTier: 1 });
      expect(state.turret.heat).toBeGreaterThan(cryoFloor);
      expect(state.turret.heat).toBeLessThan(cryoFloor + 0.01);
      const totalVented = startHeat - state.turret.heat;
      expect(totalVented).toBeGreaterThan(vent02 + 0.9);
      expect(totalVented).toBeLessThan(maxPerSec02);
      expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02 - totalVented, 3);

      // Inside Cryo Redline (<= cryoFloor): both #02 and #48 vent 0 and preserve 100% of budget!
      state.turret.heat = cryoFloor - 5;
      state.turret.fireCooldown = 0;
      state.expansionMods!.stormPylonCooldownTicks = 0;
      state.cardMods.killHeatRefundBudget = maxPerSec02;
      const spitter2 = injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 620,
        hp: 30,
        maxHp: 30,
      });
      stepSim(state, { aimX: spitter2.x, aimY: spitter2.y, holdFire: true, throttleTier: 1 });
      expect(state.turret.heat).toBeCloseTo(cryoFloor - 5, 4);
      expect(state.cardMods.killHeatRefundBudget).toBeCloseTo(maxPerSec02, 4);
    }

    // 4. Corrupted NaN killHeatRefundBudget fails closed (0 extra #48 heat vent, finite heat)
    {
      const state = createArenaState(
        165_306,
        'ashlance',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 120, pierce: 0, knockback: 0, projectileSpeed: 20_000 },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      state.turret.heat = 50;
      state.cardMods.killHeatRefundBudget = Number.NaN;
      const spitter = injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 620,
        hp: 30,
        maxHp: 30,
      });
      injectAsher(state, { x: TURRET_X + 80, y: 480, hp: 50_000, maxHp: 50_000 });
      stepSim(state, { aimX: spitter.x, aimY: spitter.y, holdFire: true, throttleTier: 1 });
      expect(Number.isFinite(state.turret.heat)).toBe(true);
      expect(Number.isFinite(state.cardMods.killHeatRefundBudget)).toBe(true);
      // Only 1 tick of refilled budget (9.2 / 60) is available for #02; #48 must NOT vent 6.0!
      expect(50 - state.turret.heat).toBeCloseTo(maxPerSec02 / TICK_RATE, 3);
    }
  });
});

describe('Core Slice BB — Contract invariants & JSON round-trip determinism', () => {
  it('preserves exact 98 CardModifiers keys and bit-identical JSON round-trip determinism across R165-1, R165-2, and R87-1', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    const runScenario = (doRoundTrip: boolean): string => {
      const state = createArenaState(
        165_901,
        'ashlance',
        [],
        { coolRate: 0, heatPerShot: 0, damage: 120, pierce: 2, knockback: 0, projectileSpeed: 18_000 },
        5,
      );
      expect(applyUpgradeCard(state, 'chassis-kill-vent', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_POOL)).toBe(true);
      state.turret.heat = 55;

      const ironP2 = IRONSPINE_DEF.phases[1]!;
      const p2StopRangePx = Number((ironP2.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4));
      const bossR = BOSS_MIN_COLOSSAL_RADIUS;
      const safeDistPx = VOLATILE_41_EFF.safeDistanceRoadUnits * ROAD_TO_WORLD_SCALE;
      injectAsher(state, {
        x: TURRET_X,
        y: DEFENSE_LINE_Y - Math.max(24, safeDistPx * 0.5),
        hp: 30,
        maxHp: 100,
        isVolatileAshfall: true,
      });
      injectAsher(state, {
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: 620,
        hp: 30,
        maxHp: 30,
      });
      const bossA = injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X + 70,
        y: DEFENSE_LINE_Y - 10,
        radius: bossR,
        hp: Math.ceil(1000 * ironP2.hpThresholdRatio) + 20,
        maxHp: 1000,
        speed: 0,
        vy: 0,
        stopRange: 0,
        formIndex: 1,
      });
      const safeStandoffY = Math.max(
        getBossEngageY(bossA),
        DEFENSE_LINE_Y - Math.max(bossR + 28, p2StopRangePx * 0.5),
      );
      injectBoss(state, {
        tidebringerId: IRONSPINE_DEF.id,
        x: TURRET_X + 70,
        y: safeStandoffY,
        radius: bossR,
        hp: 10_000,
        maxHp: 10_000,
        speed: 0,
        vy: 0,
        stopRange: p2StopRangePx,
        formIndex: 2,
      });

      let cur = state;
      for (let t = 0; t < 35; t += 1) {
        if (doRoundTrip && t === 5) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        const aimX = t < 2 ? TURRET_X : TURRET_X + 70;
        const aimY = t < 2 ? 620 : DEFENSE_LINE_Y - 10;
        stepSim(cur, { aimX, aimY, holdFire: t === 0 || t === 6, throttleTier: 1 });
      }
      return hashSimState(cur);
    };

    expect(runScenario(true)).toBe(runScenario(false));
  });
});
