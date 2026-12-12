import { describe, expect, it } from 'vitest';
import {
  BOSS_SURGE_SNARE_FLOOR_MULT,
  DEFAULT_TURRET_SPEC,
  DEFAULT_WORLD_BOUNDS,
  DEFENSE_LINE_Y,
  FIXED_DT,
} from '../src/sim/constants.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { createSimState, stepSim } from '../src/sim/engine.ts';
import {
  computeEffectiveMissingTenPctForAdrenaline,
  computeSurvivalFireRateMultExpansion,
} from '../src/sim/cardsExpansion.ts';
import { applyUpgradeCard } from '../src/sim/upgrades.ts';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import type { Asher, SimState, TideProvider } from '../src/sim/types.ts';

const ROAD_LEFT = DEFAULT_WORLD_BOUNDS.roadLeft;
const ROAD_RIGHT = DEFAULT_WORLD_BOUNDS.roadRight;
const TURRET_X = (ROAD_LEFT + ROAD_RIGHT) * 0.5;

const EMPTY_TIDE_PROVIDER: TideProvider = (tide) => ({
  tide,
  name: `T${tide}`,
  isBossTide: false,
  intermissionTicks: 60,
  groups: [],
});

function keepCombatOpen(state: SimState): void {
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.tideState.killedInTide = 0;
  state.tideState.breachedInTide = 0;
}

function makeBossAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 5001,
    kind: 'slag-hulk',
    name: '测试首领',
    archetype: 'armored',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 60,
    speed: 60,
    radius: 36,
    hp: 50_000,
    maxHp: 50_000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.4,
    kbResist: 0.5,
    contactDamage: 20,
    reward: 0,
    isBoss: true,
    formIndex: 1,
    entranceComplete: true,
    hitFlashMs: 0,
    meleeAttackCooldownTicks: 120,
    meleeAttackIntervalTicks: 120,
    surgeTicksLeft: 60,
    ...overrides,
  };
}

describe('Core Slice K: @tide-boss R62-C2-1 (Boss surge momentum) & @tide-sys R45-3 (#03+#16 barrier vitality)', () => {
  it('[R62-C2-1A] surging Boss ignores regular projectile knockback while preserving non-surging Boss, non-Boss, and #04 overheat_blast hard CC knockback', () => {
    const buildState = (seed: number, bossOverrides: Partial<Asher>, turretOverrides = {}) => {
      const s = createSimState(seed, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 10,
          fireRate: 30,
          projectileSpeed: 2400,
          projectileRadius: 10,
          spreadRad: 0,
          heatSpreadRad: 0,
          critChance: 0,
          knockback: 45,
          heatPerShot: 0,
          coolRate: 40,
          ...turretOverrides,
        },
        maxHp: 1000,
        enableUpgrades: false,
        tideProvider: EMPTY_TIDE_PROVIDER,
      });
      keepCombatOpen(s);
      const asher = makeBossAsher(bossOverrides);
      s.ashers.push(asher);
      return { s, asher };
    };

    // 1) Surging Boss under heavy regular projectile knockback advances cleanly (not pushed back)
    const surging = buildState(6201, { y: 360, vy: 60, speed: 60, surgeTicksLeft: 60 });
    let surgingHits = 0;
    for (let t = 0; t < 30; t += 1) {
      const evs = stepSim(surging.s, { aimX: TURRET_X, aimY: surging.asher.y, holdFire: true, throttleTier: 1 });
      for (const e of evs) if (e.type === 'hit') surgingHits += 1;
    }
    expect(surgingHits).toBeGreaterThanOrEqual(8);
    expect(surging.asher.y).toBeGreaterThanOrEqual(360 + 30 * 60 * FIXED_DT - 0.5);

    // 2) Identical non-surging Boss (surgeTicksLeft = 0) IS pushed back by regular projectile knockback
    const nonSurging = buildState(6201, { y: 360, vy: 60, speed: 60, surgeTicksLeft: 0 });
    for (let t = 0; t < 30; t += 1) {
      stepSim(nonSurging.s, { aimX: TURRET_X, aimY: nonSurging.asher.y, holdFire: true, throttleTier: 1 });
    }
    expect(nonSurging.asher.y).toBeLessThan(surging.asher.y - 30);

    // 3) Fail-closed: non-Boss with surgeTicksLeft > 0 still receives regular projectile knockback
    const nonBoss = buildState(6202, {
      isBoss: false,
      radius: 18,
      y: 360,
      vy: 60,
      speed: 60,
      kbResist: 0.5,
      surgeTicksLeft: 60,
    });
    for (let t = 0; t < 30; t += 1) {
      stepSim(nonBoss.s, { aimX: TURRET_X, aimY: nonBoss.asher.y, holdFire: true, throttleTier: 1 });
    }
    expect(nonBoss.asher.y).toBeLessThan(360);

    // 4) Hard CC (#04 overheat_blast) STILL knocks back a surging Boss near defenseLineY
    const hardCc = buildState(
      6203,
      { y: 740, vy: 30, speed: 30, kbResist: 0.5, surgeTicksLeft: 60 },
      { heatPerShot: 110, coolRate: 0, overheatCoolRate: 0, knockback: 0 },
    );
    expect(applyUpgradeCard(hardCc.s, 'chassis-overheat-blast', UPGRADE_CARDS)).toBe(true);
    const yBeforeBlast = hardCc.asher.y;
    const evs = stepSim(hardCc.s, { aimX: TURRET_X, aimY: hardCc.asher.y, holdFire: true, throttleTier: 1 });
    expect(evs.some((e) => e.type === 'overheat_blast')).toBe(true);
    expect(hardCc.asher.y).toBeLessThan(yBeforeBlast - 10);
  });

  it('[R62-C2-1B] surging Boss retains >= 0.90 effective snare multiplier under snare/quench/slag slows while non-surging & non-finite surgeTicksLeft take normal slow', () => {
    const runOneTick = (overrides: Partial<Asher>): number => {
      const s = createSimState(6210, {
        turretSpec: { ...DEFAULT_TURRET_SPEC, heatPerShot: 0 },
        maxHp: 1000,
        enableUpgrades: false,
        tideProvider: EMPTY_TIDE_PROVIDER,
      });
      keepCombatOpen(s);
      const boss = makeBossAsher({
        y: 300,
        vy: 60,
        speed: 60,
        kbResist: 0.5,
        hardness: 0.4,
        snareTicksLeft: 60,
        snareSpeedMult: 0.35,
        quenchSlowTicksLeft: 60,
        quenchSlowSpeedMult: 0.4,
        slagBleedSlowTicksLeft: 60,
        slagBleedSlowSpeedMult: 0.5,
        ...overrides,
      });
      s.ashers.push(boss);
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 1 });
      return boss.y - 300;
    };

    const surgingDelta = runOneTick({ surgeTicksLeft: 60 });
    const nonSurgingDelta = runOneTick({ surgeTicksLeft: 0 });
    const nanSurgeDelta = runOneTick({ surgeTicksLeft: Number.NaN });
    const infSurgeDelta = runOneTick({ surgeTicksLeft: Number.POSITIVE_INFINITY });
    const nonBossDelta = runOneTick({ isBoss: false, radius: 18, surgeTicksLeft: 60 });

    // Normal slowed delta for kbResist=0.5, snareSpeedMult=0.35: 60 * (1 - 0.65 * 0.75) * FIXED_DT = 0.5125px
    expect(nonSurgingDelta).toBeCloseTo(60 * 0.5125 * FIXED_DT, 4);
    expect(nanSurgeDelta).toBeCloseTo(nonSurgingDelta, 4);
    expect(infSurgeDelta).toBeCloseTo(nonSurgingDelta, 4);
    expect(nonBossDelta).toBeCloseTo(nonSurgingDelta, 4);

    // Surging Boss floors snare multiplier at >= 0.90 -> 60 * 0.90 * FIXED_DT = 0.90px
    expect(surgingDelta).toBeCloseTo(60 * 0.9 * FIXED_DT, 4);
    expect(surgingDelta).toBeGreaterThan(nonSurgingDelta * 1.7);
  });

  it('[R45-3] #03 survival-redline-adrenaline + #16 survival-emergency-purge-shield counts active ventBarrierHp toward effective vitality symmetrically for fire rate AND missing-HP heat surcharge', () => {
    const makePairState = (seed: number, cards: readonly string[], barrierHp: number): SimState => {
      const s = createSimState(seed, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 20,
          fireRate: 5,
          heatPerShot: 10,
          coolRate: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          critChance: 0,
        },
        maxHp: 100,
        enableUpgrades: false,
        includeExpansionCards: true,
        tideProvider: EMPTY_TIDE_PROVIDER,
      });
      keepCombatOpen(s);
      s.tide = 5;
      for (const cid of cards) {
        expect(applyUpgradeCard(s, cid, ALL_UPGRADE_CARDS)).toBe(true);
      }
      s.hp = 20;
      s.cardMods.ventBarrierHp = barrierHp;
      return s;
    };

    // #03 + #16 with 20/100 HP + 36 barrier => effectiveHp = 56 => effectiveMissingTenPct = 4.4 (matches #03 + #49)
    const s16WithBarrier = makePairState(
      4531,
      ['survival-redline-adrenaline', 'survival-emergency-purge-shield'],
      36,
    );
    const s49WithBarrier = makePairState(
      4531,
      ['survival-redline-adrenaline', 'survival-aegis-discharge'],
      36,
    );
    const s16EmptyBarrier = makePairState(
      4531,
      ['survival-redline-adrenaline', 'survival-emergency-purge-shield'],
      0,
    );
    const s03Solo = makePairState(4531, ['survival-redline-adrenaline'], 0);

    expect(computeEffectiveMissingTenPctForAdrenaline(s16WithBarrier, 8.0)).toBeCloseTo(4.4, 5);
    expect(computeEffectiveMissingTenPctForAdrenaline(s16WithBarrier, 8.0)).toBeCloseTo(
      computeEffectiveMissingTenPctForAdrenaline(s49WithBarrier, 8.0),
      5,
    );
    expect(computeEffectiveMissingTenPctForAdrenaline(s16EmptyBarrier, 8.0)).toBeCloseTo(8.0, 5);
    expect(computeEffectiveMissingTenPctForAdrenaline(s03Solo, 8.0)).toBeCloseTo(8.0, 5);

    const fr16Bar = computeSurvivalFireRateMultExpansion(s16WithBarrier, 8.0);
    const fr49Bar = computeSurvivalFireRateMultExpansion(s49WithBarrier, 8.0);
    const fr16Empty = computeSurvivalFireRateMultExpansion(s16EmptyBarrier, 8.0);
    expect(fr16Bar).toBeCloseTo(fr49Bar, 5);
    expect(fr16Bar).toBeLessThan(fr16Empty);

    // Live stepSim shot verification: BOTH fireCooldown AND heat surcharge match #03+#49 symmetry
    const midX = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
    stepSim(s16WithBarrier, { aimX: midX, aimY: 300, holdFire: true, throttleTier: 1 });
    stepSim(s49WithBarrier, { aimX: midX, aimY: 300, holdFire: true, throttleTier: 1 });
    stepSim(s16EmptyBarrier, { aimX: midX, aimY: 300, holdFire: true, throttleTier: 1 });

    // Cooldown with barrier is longer (lower overdrive fire rate) and heat added is smaller (lower heat surcharge)
    expect(s16WithBarrier.turret.fireCooldown).toBeCloseTo(s49WithBarrier.turret.fireCooldown, 5);
    expect(s16WithBarrier.turret.heat).toBeCloseTo(s49WithBarrier.turret.heat, 5);
    expect(s16WithBarrier.turret.fireCooldown).toBeGreaterThan(s16EmptyBarrier.turret.fireCooldown);
    expect(s16WithBarrier.turret.heat).toBeLessThan(s16EmptyBarrier.turret.heat);
  });

  it('[R62-C2-1 R2] live Tidebringer lunge_surge wall-arrival prediction matches engine.ts 1:1 on both floored body ticks (>=0.90) and unfloored final tick', () => {
    const p3 = TIDEBRINGER_BY_ID['tidebringer-ironspine'].phases[2]!;
    const pressure = p3.pressure!;
    if (pressure.kind !== 'lunge_surge') {
      throw new Error('Expected lunge_surge');
    }
    const surgeVy = p3.speed * pressure.speedMultiplier;
    const bodyStep = surgeVy * BOSS_SURGE_SNARE_FLOOR_MULT * FIXED_DT;
    const rawUnflooredBodyStep =
      surgeVy * (1 - (1 - 0.25) * (1 - 0.5 * pressure.surgeKnockbackResist)) * FIXED_DT;
    expect(bodyStep).toBeGreaterThan(rawUnflooredBodyStep + 0.4);

    // 1. Body tick (surgeTicksLeft=10 -> nextSurge=9 > 0) placed strictly between rawUnflooredBodyStep and bodyStep:
    //    MUST detect same-tick wall arrival cleanly because real movement is floored at BOSS_SURGE_SNARE_FLOOR_MULT (0.90)
    const sBody = createSimState(622101, {
      turretSpec: DEFAULT_TURRET_SPEC,
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: EMPTY_TIDE_PROVIDER,
    });
    keepCombatOpen(sBody);
    sBody.tide = 5;
    const bBody = makeBossAsher({
      id: 6221,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 3,
      speed: p3.speed,
      vy: surgeVy,
      y: DEFENSE_LINE_Y - (rawUnflooredBodyStep + bodyStep) * 0.5,
      hp: 200,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      kbResist: pressure.surgeKnockbackResist,
      surgeTicksLeft: 10,
      snareTicksLeft: 30,
      snareSpeedMult: 0.25,
      pressureCooldownTicks: 0,
      meleeAttackCooldownTicks: 80,
      contactDamage: 25,
    });
    sBody.ashers.push(bBody);
    const evBody = stepSim(sBody, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
    expect(bBody.y).toBe(DEFENSE_LINE_Y);
    expect(bBody.surgeTicksLeft).toBe(0);
    expect(bBody.kbResist).toBeCloseTo(p3.knockbackResist, 6);
    expect(evBody.filter((e) => e.type === 'turret_hit' && e.attackKind === 'melee').length).toBe(1);

    // 2. Final tick (surgeTicksLeft=1 -> nextSurge=0): unfloored restored phase.knockbackResist stays short of wall
    const finalPhaseStep =
      surgeVy * (1 - (1 - 0.25) * (1 - 0.5 * p3.knockbackResist)) * FIXED_DT;
    expect(bodyStep).toBeGreaterThan(finalPhaseStep + 0.4);
    const sFinal = createSimState(622102, {
      turretSpec: DEFAULT_TURRET_SPEC,
      maxHp: 200,
      enableUpgrades: false,
      tideProvider: EMPTY_TIDE_PROVIDER,
    });
    keepCombatOpen(sFinal);
    sFinal.tide = 5;
    const startFinalY = DEFENSE_LINE_Y - (finalPhaseStep + bodyStep) * 0.5;
    const bFinal = makeBossAsher({
      id: 6222,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 3,
      speed: p3.speed,
      vy: surgeVy,
      y: startFinalY,
      hp: 200,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      kbResist: pressure.surgeKnockbackResist,
      surgeTicksLeft: 1,
      snareTicksLeft: 30,
      snareSpeedMult: 0.25,
      pressureCooldownTicks: 0,
      meleeAttackCooldownTicks: 0,
      contactDamage: 25,
    });
    sFinal.ashers.push(bFinal);
    const evFinal = stepSim(sFinal, { aimX: TURRET_X, aimY: 200, holdFire: false, throttleTier: 0 });
    expect(bFinal.surgeTicksLeft).toBe(0);
    expect(bFinal.kbResist).toBeCloseTo(p3.knockbackResist, 6);
    expect(bFinal.y).toBeLessThan(DEFENSE_LINE_Y - 0.01);
    expect(bFinal.y).toBeCloseTo(startFinalY + finalPhaseStep, 5);
    expect(evFinal.filter((e) => e.type === 'turret_hit' && e.attackKind === 'melee').length).toBe(0);
  });
});
