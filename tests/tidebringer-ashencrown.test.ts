import { describe, expect, it } from 'vitest';
import {
  ASHLINGS,
  FIELD_TUNINGS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGER_BY_TIDE,
  TIDEBRINGERS,
  TIDES,
  TURRET_BY_ID,
  TURRETS,
  UPGRADE_CARDS,
  getTidebringerPresentation,
  type TidebringerDef,
} from '../src/data/index.ts';
import {
  adaptSimEventsToRenderEvents,
  adaptSimStateToRenderSnapshot,
} from '../src/render/simAdapter.ts';
import {
  BARRAGE_CORE_EXPOSED_HARDNESS,
  BARRAGE_CORE_EXPOSED_SHIELD_DR,
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  BOSS_CORRIDOR_HALF_WIDTH,
  DEFAULT_ASHER_SPEC,
  DEFAULT_INTERRUPT_STAGGER_TICKS,
  DEFAULT_TURRET_SPEC,
  FIXED_DT,
  HEAT_FLARE_VENT_BACKWASH_SNARE_MULT,
  HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS,
  HIGHWAY_LANES,
  REDLINE_DAMAGE_BONUS,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyHeatFlareVentBackwashSnare,
  applyUpgradeCard,
  createSimState,
  computeHeatFlareVentCoolAmount,
  getActiveTidebringerRuleOverride,
  getDefaultTideConfig,
  getOrCreateExpansionMods,
  hashSimState,
  isBossEntering,
  isTidebringerBarrageCoreExposed,
  isTurretHeatFlareVentReady,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  notifyTidebringerKilled,
  resolveTidebringerPhaseInterruptThresholdRatio,
  resolveTidebringerPhaseSummon,
  spawnAsherFromSpec,
  spawnTidebringerSummons,
  stepSim,
  stepTidebringerAbilities,
  turretDefToSimSpec,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type BossSpawnEvent,
  type BossWarningEvent,
  type HitEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  chooseBotThrottleTier,
  runBossBenchmark,
  selectBotTarget,
} from '../tools/balance/boss-bench.ts';
import { simulateRun } from '../tools/balance/sim.ts';
import { validateGameData, type GameDataBundle } from '../tools/balance/validate.ts';

function makeAshencrownSoloTide(
  extraGroups: TideConfig['groups'] = [],
  startDelayTicks = 0,
): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? 20 : tide,
    name: '终烬执潮者单测潮',
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(20),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks,
        laneX: [HIGHWAY_LANES[2]!],
      },
      ...extraGroups,
    ],
  });
}

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 60,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    knockback: 0,
    ...overrides,
  };
}

function findBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live Tidebringer boss in state.ashers');
  }
  return boss;
}

function cloneValidBundle(): {
  turrets: typeof TURRETS;
  cards: typeof UPGRADE_CARDS;
  ashlings: typeof ASHLINGS;
  tides: typeof TIDES;
  tunings: typeof FIELD_TUNINGS;
  tidebringers: TidebringerDef[];
} {
  return {
    turrets: TURRETS,
    cards: UPGRADE_CARDS,
    ashlings: ASHLINGS,
    tides: TIDES,
    tunings: FIELD_TUNINGS,
    tidebringers: TIDEBRINGERS.map((tb) => structuredClone(tb)),
  };
}

describe('Tide 20 Tidebringer #4: 终烬执潮者 (tidebringer-ashencrown)', () => {
  it('1. satisfies §4.4 data contract, validate.ts ruleOverride bounds & originality, Tide 20 spawn/warning, and Phase 1 initialization', () => {
    const def = TIDEBRINGER_BY_TIDE[20];
    expect(def).toBeDefined();
    expect(def?.id).toBe('tidebringer-ashencrown');
    expect(TIDEBRINGER_BY_ID['tidebringer-ashencrown']).toBe(def);
    expect(TIDEBRINGERS.length).toBe(4);
    expect(def?.deathTier).toBe('climax');

    const presentation = getTidebringerPresentation(def!);
    expect(presentation).toEqual({
      id: 'tidebringer-ashencrown',
      tideNumber: 20,
      name: '终烬执潮者',
      subtitle: '三律灰冠',
      formNames: ['一律·熄冷压膛', '二律·灰潮沸腾', '三律·红线死斗'],
      phaseThresholds: [0.66, 0.33],
      deathTier: 'climax',
    });

    // 2D anti-soft-lock: every positive stopRange & ranged_barrage range stays inside minimum turret 2D reach
    const minTurretRange = Math.min(...TURRETS.map((t) => t.stats.range));
    for (const p of def!.phases) {
      if (p.stopRange > 0) {
        expect(Math.ceil(Math.hypot(p.stopRange, 180))).toBeLessThanOrEqual(minTurretRange);
      }
      if (p.pressure?.kind === 'ranged_barrage') {
        expect(Math.ceil(Math.hypot(p.pressure.range, 180))).toBeLessThanOrEqual(minTurretRange);
      }
      expect(p.ruleOverride).toBeDefined();
    }

    // Real data bundle passes cleanly
    const validBundle: GameDataBundle = cloneValidBundle();
    const validRes = validateGameData(validBundle);
    expect(validRes.ok).toBe(true);
    expect(validRes.errors).toEqual([]);

    // Negative validation: out-of-bounds ruleOverride parameters & forbidden terms must fail
    const badBounds = cloneValidBundle();
    const ac = badBounds.tidebringers[3]!;
    badBounds.tidebringers[3] = {
      ...ac,
      phases: [
        {
          ...ac.phases[0],
          ruleOverride: {
            kind: 'thermal_suppression',
            label: '僵尸封锁',
            summary: '丧尸散热封锁',
            coolRateMultiplier: 1.25,
          },
        },
        {
          ...ac.phases[1],
          ruleOverride: {
            kind: 'swarm_tempo_surge',
            label: '灰潮沸腾',
            summary: '越界加速与护幕',
            enemySpeedMultiplier: 0.9,
            escortDamageReduction: 0.75,
          },
        },
        {
          ...ac.phases[2],
          ruleOverride: {
            kind: 'redline_brinkmanship',
            label: '红线死斗',
            summary: '越界产热与阈值',
            heatPerShotMultiplier: 1.0,
            heatThresholdRatio: 1.0,
            hotDamageBonusRatio: 2.0,
          },
        },
      ],
    };
    const badRes = validateGameData(badBounds);
    expect(badRes.ok).toBe(false);
    expect(badRes.errors.some((e) => e.includes('coolRateMultiplier'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('enemySpeedMultiplier'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('escortDamageReduction'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('heatPerShotMultiplier'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('heatThresholdRatio'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('hotDamageBonusRatio'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('ruleOverride.label'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('ruleOverride.summary'))).toBe(true);

    // Default Tide 20 config & Warden spec
    const t20 = getDefaultTideConfig(20);
    expect(t20.isBossTide).toBe(true);
    const bossGroup = t20.groups.find((g) => g.spec.isBoss);
    expect(bossGroup?.spec.id).toBe('tidebringer-ashencrown');
    expect(bossGroup?.spec.maxHp).toBe(7200); // 4500 * 1.60 — strictly highest HP Tidebringer (> 2100 Breachfang)
    expect(bossGroup?.spec.maxShield).toBe(288); // round(7200 * 0.04)
    expect(bossGroup?.spec.radius).toBe(51); // round(44 * 0.75 * 1.54) — strictly largest radius (> 49)
    expect(bossGroup?.spec.contactDamage).toBe(15);
    expect(bossGroup?.spec.attackCooldownSec).toBe(2.3);
    expect(bossGroup?.spec.reward).toBe(220);
    expect(bossGroup?.startDelayTicks).toBe(Math.round(1.5 * TICK_RATE)); // 90 ticks

    // Full Tide 20 warning + corridor parting + spawn + entrance ruleOverride gate
    const state = createSimState(20001, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: () => ({ ...getDefaultTideConfig(20), tide: 20, intermissionTicks: 0 }),
    });

    let warningEv: BossWarningEvent | undefined;
    let spawnEv: BossSpawnEvent | undefined;
    let corridorPartingObserved = false;

    for (let t = 0; t < 160; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const w = evs.find((e): e is BossWarningEvent => e.type === 'boss_warning');
      if (w && !warningEv) {
        warningEv = w;
      }
      const s = evs.find((e): e is BossSpawnEvent => e.type === 'boss_spawn');
      if (s && !spawnEv) {
        spawnEv = s;
        break;
      }
      if (warningEv && !spawnEv) {
        const nonBossUpper = state.ashers.filter(
          (a) => !a.isBoss && a.hp > 0 && a.y > 40 && a.y < 300,
        );
        if (
          nonBossUpper.length > 0 &&
          nonBossUpper.some((a) => Math.abs(a.x - TURRET_X) >= BOSS_CORRIDOR_HALF_WIDTH)
        ) {
          corridorPartingObserved = true;
        }
      }
    }

    expect(warningEv).toBeDefined();
    expect(warningEv?.name).toBe('终烬执潮者');
    expect(warningEv?.leadTicks).toBe(89); // spawnAtTick(90) - tideTick(1)
    expect(corridorPartingObserved).toBe(true);

    expect(spawnEv).toBeDefined();
    expect(spawnEv?.name).toBe('终烬执潮者');
    expect(spawnEv?.formIndex).toBe(1);

    const boss = findBoss(state);
    expect(boss.kind).toBe('tidebringer-ashencrown');
    expect(boss.tidebringerId).toBe('tidebringer-ashencrown');
    expect(boss.radius).toBe(51);
    expect(boss.hp).toBe(7200);
    expect(boss.shield).toBe(288);
    expect(boss.pressureCooldownTicks).toBe(Math.max(1, Math.round(8.5 * 0.35 * TICK_RATE)));
    expect(isBossEntering(boss)).toBe(true);
    // Global law MUST remain inactive strictly while Boss is still entering
    expect(getActiveTidebringerRuleOverride(state)).toBeNull();
    const enteringSnap = adaptSimStateToRenderSnapshot(state);
    const enteringBossSnap = enteringSnap.enemies.find((e) => e.isBoss);
    expect(enteringBossSnap?.activeRuleOverride).toBeNull();
    expect(enteringBossSnap?.deathTier).toBe('climax');
  });

  it('2. executes P1 一律·熄冷压膛 (thermal_suppression): emits rule_override(1) once on entrance, slows passive cooling to 0.82x without altering overheat recovery, summons ember-spitter, and fires +8 heat_flare', () => {
    const coolRate = 40;
    const overheatCoolRate = 36;
    const state = createSimState(20002, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({
        damage: 10,
        coolRate,
        overheatCoolRate,
        heatPerShot: 0,
      }),
      tideProvider: makeAshencrownSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    expect(isBossEntering(boss)).toBe(true);
    expect(getActiveTidebringerRuleOverride(state)).toBeNull();
    boss.x = TURRET_X;
    boss.y = 300;

    // Complete entrance -> emits summon(1) AND rule_override(1) ONCE
    const entranceEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.entranceComplete).toBe(true);
    const summonEv = entranceEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'summon' && e.phase === 'trigger',
    );
    const lawEv = entranceEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'rule_override' && e.phase === 'trigger',
    );
    expect(summonEv?.value).toBe(1);
    expect(lawEv?.value).toBe(1);
    expect(
      state.ashers.filter(
        (a) => !a.isBoss && a.kind === 'ember-spitter' && a.summonerBossId === boss.id,
      ).length,
    ).toBe(1);

    const activeLaw = getActiveTidebringerRuleOverride(state);
    expect(activeLaw).toEqual({
      kind: 'thermal_suppression',
      label: '热律封锁',
      summary: '炮台被动散热降至 82%',
      coolRateMultiplier: 0.82,
    });

    // Clear escorts and pause boss pressure so heat measurement is isolated
    state.ashers = [boss];
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Subsequent tick must NOT re-emit rule_override(1)
    state.turret.heat = 60;
    state.turret.overheated = false;
    const normalCoolEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      normalCoolEvs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'rule_override'),
    ).toBe(false);
    // Passive cooling strictly reduced to 0.82x
    expect(state.turret.heat).toBeCloseTo(60 - coolRate * 0.82 * FIXED_DT, 6);

    // Overheat lock recovery MUST remain 100% UNCHANGED (never extends overheat penalty!)
    state.turret.heat = 80;
    state.turret.overheated = true;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.turret.heat).toBeCloseTo(80 - overheatCoolRate * FIXED_DT, 6);

    // Trigger P1 heat_flare (+8 heat) and verify telegraph -> trigger
    state.turret.overheated = false;
    state.turret.heat = 20;
    boss.pressureCooldownTicks = 2;
    let teleEv: BossAbilityEvent | undefined;
    let flareEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 75 && !flareEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      teleEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'telegraph',
      );
      flareEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
    }
    expect(teleEv).toBeDefined();
    expect(flareEv?.value).toBe(8);

    // While overheated, heat_flare must NOT add heat (heat keeps cooling monotonically on the trigger tick)
    state.turret.overheated = true;
    state.turret.heat = 90;
    boss.pressureCooldownTicks = 1;
    let sawOverheatedFlare = false;
    for (let t = 0; t < 65; t += 1) {
      const heatBefore = state.turret.heat;
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
        )
      ) {
        sawOverheatedFlare = true;
        expect(state.turret.heat).toBeLessThan(heatBefore);
        break;
      }
      if (!state.turret.overheated) {
        state.turret.overheated = true;
        state.turret.heat = 90;
      }
    }
    expect(sawOverheatedFlare).toBe(true);
  });

  it('3. executes P2 二律·灰潮沸腾 (swarm_tempo_surge): clamps at 66% (4752 HP), lifts thermal_suppression, speeds non-bosses +15% (Boss unaffected), grants non-stacking 15% DR even with 0 aura emitters, summons ash-warder, and fires 4x3 ranged_barrage', () => {
    const coolRate = 40;
    const state = createSimState(20003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000, coolRate }),
      tideProvider: makeAshencrownSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Massive overkill shot clamps cleanly at ceil(7200 * 0.66) = 4752 and enters Phase 2
    let p2Ev: BossPhaseChangeEvent | undefined;
    let law2Ev: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !p2Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      p2Ev ??= evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
      law2Ev ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'rule_override' && e.phase === 'trigger',
      );
    }
    expect(p2Ev).toBeDefined();
    expect(p2Ev?.fromForm).toBe(1);
    expect(p2Ev?.toForm).toBe(2);
    expect(law2Ev?.value).toBe(2);
    expect(boss.formIndex).toBe(2);
    expect(boss.hp).toBe(Math.ceil(7200 * 0.66)); // 4752
    expect(boss.shield).toBe(Math.round(7200 * 0.1)); // 720
    expect(boss.phaseTransitionTicks).toBe(Math.round(0.55 * TICK_RATE)); // 33
    expect(getActiveTidebringerRuleOverride(state)).toEqual({
      kind: 'swarm_tempo_surge',
      label: '灰潮沸腾',
      summary: '全场灰者移速 +15% 且获 15% 护幕',
      enemySpeedMultiplier: 1.15,
      escortDamageReduction: 0.15,
    });
    const p2Warders = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'ash-warder' && a.summonerBossId === boss.id,
    );
    expect(p2Warders.length).toBe(1);
    expect(p2Warders[0]!.bulwarkAura?.damageReduction).toBeCloseTo(0.32, 6);
    expect(p2Warders[0]!.bulwarkAura?.radius).toBeCloseTo(135 * 0.75, 4);

    // Wait out 33-tick phase stagger, then verify Law 1 thermal_suppression is IMMEDIATELY lifted (1.0x cooling)
    for (let t = 0; t < 35; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(boss.phaseTransitionTicks).toBe(0);
    state.turret.heat = 60;
    state.turret.overheated = false;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(state.turret.heat).toBeCloseTo(60 - coolRate * FIXED_DT, 6);

    // Spawn a test non-boss runner far from boss and verify 1.15x speed (while boss moves at exact 1.0x speed)
    state.ashers = [boss];
    boss.x = 120;
    boss.y = 260;
    boss.vy = boss.speed;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;
    const runner: Asher = {
      id: 9001,
      kind: 'ash-dragger',
      name: '拖行灰者',
      archetype: 'crawler',
      x: 420,
      y: 260,
      vx: 0,
      vy: 60,
      radius: 12,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 60,
      contactDamage: 8,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    state.ashers.push(runner);
    const bossYBefore = boss.y;
    const runnerYBefore = runner.y;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.y - bossYBefore).toBeCloseTo(boss.speed * FIXED_DT, 5); // Boss unaffected by swarm_tempo_surge!
    expect(runner.y - runnerYBefore).toBeCloseTo(60 * 1.15 * FIXED_DT, 5); // Non-boss +15% speed!

    // Verify 15% non-boss DR applies with ZERO aura emitters present
    state.turret.spec = makePrecisionTurret({ damage: 100, coolRate });
    state.turret.fireCooldown = 0;
    let hitNoAura: HitEvent | undefined;
    for (let t = 0; t < 15 && !hitNoAura; t += 1) {
      const evs = stepSim(state, { aimX: runner.x, aimY: runner.y, holdFire: t === 0 });
      hitNoAura = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === runner.id);
    }
    expect(hitNoAura?.hpDamage).toBeCloseTo(85, 4); // 100 * (1 - 0.15)

    // Verify NON-STACKING max(auraDr, lawDr): add a 20% bulwarkAura carrier nearby -> 20% DR (NOT 35% or 32%)
    const auraCarrier: Asher = {
      ...runner,
      id: 9002,
      x: runner.x + 28,
      y: runner.y,
      speed: 0,
      vy: 0,
      bulwarkAura: {
        radius: 150,
        damageReduction: 0.2,
      },
    };
    state.ashers.push(auraCarrier);
    state.turret.fireCooldown = 0;
    let hitWithAura: HitEvent | undefined;
    for (let t = 0; t < 15 && !hitWithAura; t += 1) {
      const evs = stepSim(state, { aimX: runner.x, aimY: runner.y, holdFire: t === 0 });
      hitWithAura = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === runner.id);
    }
    expect(hitWithAura?.hpDamage).toBeCloseTo(80, 4); // max(0.20, 0.15) = 0.20!

    // Verify P2 ranged_barrage fires 4x3 = 12 hull damage
    state.ashers = [boss];
    boss.x = TURRET_X;
    boss.y = 500; // within ranged_barrage range (600 * 0.75 = 450 from 820 -> y >= 370)
    boss.pressureCooldownTicks = 2;
    const hpBeforeBarrage = state.hp;
    let barrageEv: BossAbilityEvent | undefined;
    let turretHitEv: TurretHitEvent | undefined;
    for (let t = 0; t < 100 && !barrageEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      barrageEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'trigger',
      );
      turretHitEv ??= evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    }
    expect(barrageEv?.value).toBe(4); // projectileCount = 4
    expect(turretHitEv?.damage).toBe(12); // 4 * 3 = 12 hull damage
    expect(hpBeforeBarrage - state.hp).toBe(12);
  });

  it('4. executes P3 三律·红线死斗 (redline_brinkmanship): clamps at 33% (2376 HP), lifts swarm_tempo_surge, scales shot heat +18% (incl. throttle upshift), grants +35% dmg at >=50% heat stacking multiplicatively with redline (1.9575x) across direct/burnZone/blade, and clears immediately on Boss death', () => {
    const state = createSimState(20004, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000, heatPerShot: 0 }),
      tideProvider: makeAshencrownSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Push P1 -> P2 -> P3 cleanly
    for (let t = 0; t < 15 && boss.formIndex < 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    for (let t = 0; t < 40; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    state.ashers = [boss];
    boss.shield = 0;
    state.turret.fireCooldown = 0;

    let p3Ev: BossPhaseChangeEvent | undefined;
    let law3Ev: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !p3Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      p3Ev ??= evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
      law3Ev ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'rule_override' && e.phase === 'trigger',
      );
    }
    expect(p3Ev?.fromForm).toBe(2);
    expect(p3Ev?.toForm).toBe(3);
    expect(law3Ev?.value).toBe(3);
    expect(boss.formIndex).toBe(3);
    expect(boss.hp).toBe(Math.ceil(7200 * 0.33)); // 2376
    expect(boss.shield).toBe(Math.round(7200 * 0.12)); // 864
    const p3Skitters = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'flare-skitter' && a.summonerBossId === boss.id,
    );
    expect(p3Skitters.length).toBe(1);
    expect(p3Skitters[0]!.turretHeatOnHit).toBe(10);
    expect(p3Skitters[0]!.selfDestructOnAttack).toBe(true);
    expect(getActiveTidebringerRuleOverride(state)).toEqual({
      kind: 'redline_brinkmanship',
      label: '红线死斗',
      summary: '单发产热 +18%，热量≥50% 伤害 +50%',
      heatPerShotMultiplier: 1.18,
      heatThresholdRatio: 0.5,
      hotDamageBonusRatio: 0.5,
    });

    // Wait out 36-tick P3 stagger
    for (let t = 0; t < 40; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Law 2 swarm_tempo_surge MUST be lifted: non-boss speed returns to 1.0x & DR returns to 0%
    const dummy: Asher = {
      ...DEFAULT_ASHER_SPEC,
      id: 9101,
      kind: 'ash-dragger',
      name: '测标灰者',
      archetype: 'crawler',
      x: 420,
      y: 300,
      vx: 0,
      vy: 60,
      radius: 14,
      hp: 5000,
      maxHp: 5000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 60,
      contactDamage: 1,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    state.ashers.push(dummy);
    const dummyY0 = dummy.y;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(dummy.y - dummyY0).toBeCloseTo(60 * FIXED_DT, 5);

    // Verify Law 3 heatPerShot (+18%) & damage scaling at heat=40 (1.00x), heat=50 (1.35x), heat=75 (1.45*1.35=1.9575x)
    const shootDummyAtHeat = (startHeat: number, damage = 100, heatPerShot = 10): {
      dmg: number;
      heatDelta: number;
    } => {
      state.turret.spec = makePrecisionTurret({ damage, heatPerShot, coolRate: 0, fireRate: 60 });
      state.turret.heat = startHeat;
      state.turret.overheated = false;
      state.turret.fireCooldown = 0;
      state.turret.throttleTier = 1;
      let hitEv: HitEvent | undefined;
      let heatAfterShot = startHeat;
      for (let t = 0; t < 15 && !hitEv; t += 1) {
        const evs = stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: t === 0 });
        if (t === 0) {
          heatAfterShot = state.turret.heat;
        }
        hitEv = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === dummy.id);
      }
      return { dmg: hitEv?.hpDamage ?? 0, heatDelta: heatAfterShot - startHeat };
    };

    const coldShot = shootDummyAtHeat(40);
    expect(coldShot.heatDelta).toBeCloseTo(10 * 1.18, 5); // +18% heatPerShot
    expect(coldShot.dmg).toBeCloseTo(100, 4); // Below 50% threshold -> 1.00x (also confirms Law 2 DR lifted!)

    const warmShot = shootDummyAtHeat(50);
    expect(warmShot.heatDelta).toBeCloseTo(10 * 1.18, 5);
    expect(warmShot.dmg).toBeCloseTo(150, 4); // >=50% heat -> 1.50x

    const redlineShot = shootDummyAtHeat(75);
    expect(redlineShot.heatDelta).toBeCloseTo(10 * 1.18, 5);
    expect(redlineShot.dmg).toBeCloseTo(100 * (1 + REDLINE_DAMAGE_BONUS) * 1.5, 4); // 1.45 * 1.50 = 2.175x!

    // Verify mid-cooldown throttle upshift heat top-up ALSO scales by 1.18x
    state.turret.spec = makePrecisionTurret({ damage: 10, heatPerShot: 10, coolRate: 0, fireRate: 2 });
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;
    state.turret.throttleTier = 0; // Tier 0 heatMult = 0.45
    stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: true, throttleTier: 0 });
    const heatTier0 = state.turret.heat;
    expect(heatTier0).toBeCloseTo(10 * 0.45 * 1.18, 5);
    // Upshift to Tier 3 (heatMult = 1.90) on the very next tick while still on cooldown -> top-up = 10 * (1.90 - 0.45) * 1.18
    stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: false, throttleTier: 3 });
    expect(state.turret.heat).toBeCloseTo(10 * 1.9 * 1.18, 5);

    // Verify cinderlob delayed_mortar direct blast hit AND burnZone DPS both inherit Law 3 +35% damage at >=50% heat
    dummy.speed = 0;
    dummy.vy = 0;
    dummy.x = 420;
    dummy.y = 420;
    const lobSpec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
    state.turret.spec = {
      ...lobSpec,
      spreadRad: 0,
      critChance: 0,
      coolRate: 0,
      heatPerShot: 0,
      knockback: 0,
    };
    state.turret.throttleTier = 1;
    state.turret.heat = 55;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;
    state.burnZones = [];
    let mortarBlastHit: HitEvent | undefined;
    for (let t = 0; t < 45 && (state.burnZones.length === 0 || !mortarBlastHit); t += 1) {
      const evs = stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: t === 0 });
      mortarBlastHit ??= evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === dummy.id);
    }
    expect(mortarBlastHit).toBeDefined();
    expect(mortarBlastHit?.hpDamage).toBeCloseTo(lobSpec.damage * 1.5, 3);
    expect(state.burnZones.length).toBeGreaterThanOrEqual(1);
    expect(state.burnZones[0]!.dps).toBeCloseTo((lobSpec.burnDps ?? 0) * 1.5, 3);
    state.burnZones = [];

    // Verify tidereel returning_blade outbound AND return hits both inherit Law 3 +50% damage at >=50% heat
    const reelSpec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
    state.turret.spec = {
      ...reelSpec,
      spreadRad: 0,
      critChance: 0,
      coolRate: 0,
      heatPerShot: 0,
      knockback: 0,
    };
    state.turret.throttleTier = 1;
    state.turret.heat = 55;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;
    const bladeHits: HitEvent[] = [];
    for (let t = 0; t < 90 && bladeHits.length < 2; t += 1) {
      const evs = stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: t === 0 });
      for (const e of evs) {
        if (e.type === 'hit' && e.targetId === dummy.id) {
          bladeHits.push(e);
        }
      }
    }
    expect(bladeHits.length).toBeGreaterThanOrEqual(2);
    expect(bladeHits[0]!.hpDamage).toBeCloseTo(reelSpec.damage * 1.5, 3);
    expect(bladeHits[1]!.hpDamage).toBeCloseTo(
      reelSpec.damage * 1.5 * (reelSpec.returnDamageMult ?? 1),
      3,
    );
    state.projectiles = [];

    // Verify ricochet bounced hit inherits Law 3 +50% damage at >=50% heat
    const dummy2: Asher = {
      ...dummy,
      id: 9102,
      x: dummy.x - 42,
      y: dummy.y - 24,
      hp: 5000,
      maxHp: 5000,
    };
    state.ashers.push(dummy2);
    const prevRicochetBounces = state.cardMods.ricochetBounces;
    const prevRicochetMult = state.cardMods.ricochetBouncedDamageMult;
    const prevRicochetRange = state.cardMods.ricochetSearchRadius;
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetBouncedDamageMult = 0.7;
    state.cardMods.ricochetSearchRadius = 180;
    state.turret.spec = makePrecisionTurret({ damage: 100, heatPerShot: 0, coolRate: 0, fireRate: 60 });
    state.turret.heat = 55;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;
    let primaryHit: HitEvent | undefined;
    let bounceHit: HitEvent | undefined;
    for (let t = 0; t < 20 && (!primaryHit || !bounceHit); t += 1) {
      const evs = stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: t === 0 });
      primaryHit ??= evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === dummy.id);
      bounceHit ??= evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === dummy2.id);
    }
    expect(primaryHit?.hpDamage).toBeCloseTo(150, 3);
    expect(bounceHit?.hpDamage).toBeCloseTo(150 * 0.7, 3);
    state.cardMods.ricochetBounces = prevRicochetBounces;
    state.cardMods.ricochetBouncedDamageMult = prevRicochetMult;
    state.cardMods.ricochetSearchRadius = prevRicochetRange;
    state.ashers = [boss, dummy];
    state.projectiles = [];

    // Verify turret.overheated === true at heat >= 50% NEVER fires or triggers Law 3 hot damage
    state.turret.spec = makePrecisionTurret({ damage: 100, heatPerShot: 10, coolRate: 0, overheatCoolRate: 10 });
    state.turret.heat = 60;
    state.turret.overheated = true;
    state.turret.fireCooldown = 0;
    let hitWhileOverheated = false;
    for (let t = 0; t < 5; t += 1) {
      const evs = stepSim(state, { aimX: dummy.x, aimY: dummy.y, holdFire: true });
      if (evs.some((e) => e.type === 'hit' || e.type === 'fire')) {
        hitWhileOverheated = true;
      }
    }
    expect(hitWhileOverheated).toBe(false);
    expect(state.turret.overheated).toBe(true);
    state.turret.overheated = false;

    // Verify P3 lunge_surge fires with surgeKbResist = 0.96
    boss.pressureCooldownTicks = 2;
    let surgeEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 90 && !surgeEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      surgeEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
      );
    }
    expect(surgeEv).toBeDefined();
    expect(boss.surgeTicksLeft).toBeGreaterThan(0);
    expect(boss.kbResist).toBeCloseTo(0.96, 6);

    // Kill Boss -> Law 3 MUST clear IMMEDIATELY to null with ZERO residue, AND climax kill banishes surviving non-boss dummy!
    state.turret.spec = makePrecisionTurret({ damage: 15_000, heatPerShot: 10, coolRate: 0 });
    state.turret.fireCooldown = 0;
    state.turret.heat = 55;
    state.turret.throttleTier = 1;
    for (let t = 0; t < 15 && state.ashers.some((a) => a.isBoss); t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(state.ashers.some((a) => a.isBoss)).toBe(false);
    expect(getActiveTidebringerRuleOverride(state)).toBeNull();
    // Climax Kill Banishment cleared the non-boss dummy cleanly on the same kill tick
    expect(state.ashers.length).toBe(0);
    expect(state.phase).toBe('victory');
  });

  it('5. maintains bit-identical Tide 20 determinism (hashSimState), simAdapter activeRuleOverride/deathTier forwarding, and tools/balance/sim.ts 3-law parity', () => {
    const runT20 = (): { hashes: string[]; kills: number; scrap: number; hp: number; phase: string } => {
      const state = createSimState(20261201, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: turretDefToSimSpec(TURRET_BY_ID.ridgebreaker),
        tideProvider: () => ({ ...getDefaultTideConfig(20), tide: 20, intermissionTicks: 0 }),
      });
      const hashes: string[] = [];
      for (let t = 0; t < 600 && state.phase === 'combat'; t += 1) {
        const target = state.ashers.find((a) => a.isBoss && !isBossEntering(a)) ?? state.ashers[0];
        stepSim(state, {
          aimX: target ? target.x : TURRET_X,
          aimY: target ? target.y : 200,
          holdFire: true,
        });
        if (t % 60 === 0) {
          hashes.push(hashSimState(state));
        }
      }
      return {
        hashes,
        kills: state.kills,
        scrap: state.scrap,
        hp: state.hp,
        phase: state.phase,
      };
    };

    const a = runT20();
    const b = runT20();
    expect(a).toEqual(b);

    // simAdapter event & snapshot forwarding across all 3 laws
    const snapState = createSimState(20005, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(snapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(snapState);
    boss.x = TURRET_X;
    boss.y = 300;
    const evs = stepSim(snapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const renderEvs = adaptSimEventsToRenderEvents(evs);
    expect(
      renderEvs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'rule_override'),
    ).toBe(true);
    const p1Snap = adaptSimStateToRenderSnapshot(snapState).enemies.find((e) => e.isBoss);
    expect(p1Snap?.activeRuleOverride?.kind).toBe('thermal_suppression');
    expect(p1Snap?.deathTier).toBe('climax');

    // tools/balance/sim.ts parity: verify Tide 20 Ashencrown runs deterministically and differs when ruleOverride is stripped
    const bundleWithLaws = cloneValidBundle();
    const bundleNoLaws = cloneValidBundle();
    const acNoLaw = bundleNoLaws.tidebringers[3]!;
    bundleNoLaws.tidebringers[3] = {
      ...acNoLaw,
      phases: [
        { ...acNoLaw.phases[0], ruleOverride: undefined },
        { ...acNoLaw.phases[1], ruleOverride: undefined },
        { ...acNoLaw.phases[2], ruleOverride: undefined },
      ],
    };

    const runParity = (bundle: GameDataBundle, seed: number) =>
      simulateRun({
        data: bundle,
        turretId: 'tidereel',
        seed,
        profile: 'ace',
        enableDraft: true,
      });

    // Determinism in sim.ts
    const simA = runParity(bundleWithLaws, 20261201);
    const simB = runParity(bundleWithLaws, 20261201);
    expect(simA.won).toBe(simB.won);
    expect(simA.remainingHp).toBe(simB.remainingHp);
    expect(simA.telemetry.shotsFired).toBe(simB.telemetry.shotsFired);

    // At least one T20-reaching seed shows measurable behavioral divergence when all 3 laws are active vs removed
    let divergenceObserved = false;
    for (let s = 1; s <= 12; s += 1) {
      const rOn = runParity(bundleWithLaws, 20261129 + s);
      const rOff = runParity(bundleNoLaws, 20261129 + s);
      if (
        rOn.tideReached === 20 &&
        (rOn.won !== rOff.won ||
          rOn.remainingHp !== rOff.remainingHp ||
          rOn.telemetry.shotsFired !== rOff.telemetry.shotsFired ||
          rOn.telemetry.overheats !== rOff.telemetry.overheats)
      ) {
        divergenceObserved = true;
        break;
      }
    }
    expect(divergenceObserved).toBe(true);
  });

  it('6. runs deterministic boss-bench.ts Tide 20 Ashencrown encounters and records P2 & P3 transitions', () => {
    const benchA = runBossBenchmark({
      tides: [20],
      runs: 2,
      seed: 20261129,
      mode: 'scaled',
      turret: 'all',
    });
    const benchB = runBossBenchmark({
      tides: [20],
      runs: 2,
      seed: 20261129,
      mode: 'scaled',
      turret: 'all',
    });

    expect(benchA.fingerprintHash).toBe(benchB.fingerprintHash);
    expect(benchA.byTide.length).toBe(1);
    const t20 = benchA.byTide[0]!;
    expect(t20.tideNumber).toBe(20);
    expect(t20.bossId).toBe('tidebringer-ashencrown');
    expect(t20.bossName).toBe('终烬执潮者');
    expect(t20.phase2ReachRate).toBeGreaterThan(0);
    expect(t20.phase3ReachRate).toBeGreaterThan(0);
    expect(t20.bossKillRate).toBeGreaterThan(0);
  }, 30_000);

  it('7. multi-bolt ranged_barrage consumes single-hit Aegis to block exactly 1 bolt (3 of 4 bolts land) and leaves single-bolt or non-Aegis paths untouched', () => {
    const state = createSimState(20007, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    // Push into Phase 2 (ranged_barrage 4x3 = 12 dmg)
    for (let t = 0; t < 15 && boss.formIndex < 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
    boss.y = 500;
    boss.pressureCooldownTicks = 2;

    // Enable ablative-plates Aegis (ready) -> 4-bolt salvo (4x3=12) MUST consume Aegis and block ONLY 1 bolt (3 dmg), dealing 9 dmg!
    state.cardMods.aegisRechargeSec = 8.5;
    state.cardMods.aegisReady = true;
    state.cardMods.aegisCooldownTicks = 0;
    const hpBefore = state.hp;
    let barrageHit: TurretHitEvent | undefined;
    for (let t = 0; t < 100 && !barrageHit; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      barrageHit = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    }
    expect(barrageHit).toBeDefined();
    expect(barrageHit?.damage).toBe(9); // 12 - 3 (1 bolt blocked)
    expect(hpBefore - state.hp).toBe(9);
    expect(state.cardMods.aegisReady).toBe(false);
    expect(state.cardMods.aegisCooldownTicks).toBe(Math.round(8.5 * TICK_RATE));

    // Next barrage while Aegis is recharging deals full 12 dmg
    boss.pressureCooldownTicks = 2;
    const hpBeforeFull = state.hp;
    let fullHit: TurretHitEvent | undefined;
    for (let t = 0; t < 100 && !fullHit; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      fullHit = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    }
    expect(fullHit?.damage).toBe(12);
    expect(hpBeforeFull - state.hp).toBe(12);

    // With breachDamageMultiplier = 1.5 and Aegis ready: total 18, 1 bolt = round2(4.5) = 4.5 -> 13.5 dmg
    state.cardMods.breachDamageMultiplier = 1.5;
    state.cardMods.aegisReady = true;
    state.cardMods.aegisCooldownTicks = 0;
    boss.pressureCooldownTicks = 2;
    const hpBeforeMult = state.hp;
    let multHit: TurretHitEvent | undefined;
    for (let t = 0; t < 100 && !multHit; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      multHit = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    }
    expect(multHit?.damage).toBe(13.5);
    expect(hpBeforeMult - state.hp).toBe(13.5);
  });

  it('8. Tide 20 Climax Kill Banishment cancels pendingSpawns, banishes surviving splitters with 0 splits/0 kill-scrap inflation/0 hull damage (incl. re-entrant corpseShrapnel kill), and leaves non-climax T15 untouched', () => {
    const state = createSimState(20008, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 200,
      turretSpec: makePrecisionTurret({ damage: 25_000 }),
      tideProvider: () => ({ ...getDefaultTideConfig(20), tide: 20, intermissionTicks: 0 }),
    });
    // Step until Ashencrown spawns and completes entrance
    for (let t = 0; t < 400; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const b = state.ashers.find((a) => a.isBoss);
      if (b && !isBossEntering(b)) {
        break;
      }
    }
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    boss.shield = 0;
    boss.formIndex = 3;
    boss.hp = 100;
    boss.phaseTransitionTicks = 0;

    // Seed a fissure-husk splitter (which would normally split into 3 ash-mites on death) + keep pendingSpawns non-empty!
    const husk: Asher = {
      ...DEFAULT_ASHER_SPEC,
      id: 9501,
      kind: 'fissure-husk',
      name: '裂腔母灰',
      archetype: 'splitter',
      x: 120,
      y: 420,
      vx: 0,
      vy: 30,
      radius: 15,
      hp: 80,
      maxHp: 80,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 30,
      contactDamage: 9,
      reward: 8,
      splitIntoId: 'ash-mite',
      splitCount: 3,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    state.ashers.push(husk);
    expect(state.tideState.pendingSpawns.length).toBeGreaterThan(0);

    const hpBeforeKill = state.hp;
    const killsBefore = state.kills;
    const scrapBefore = state.scrap;
    let sawVictoryRunEnd = false;
    for (let t = 0; t < 15 && !sawVictoryRunEnd; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'run_end' && e.outcome === 'victory')) {
        sawVictoryRunEnd = true;
      }
    }
    expect(sawVictoryRunEnd).toBe(true);
    expect(state.phase).toBe('victory');
    expect(state.tideState.pendingSpawns.length).toBe(0);
    expect(state.ashers.length).toBe(0); // Zero surviving escorts and ZERO spawned ash-mite splits!
    expect(state.hp).toBe(hpBeforeKill);
    expect(state.kills).toBe(killsBefore + 1); // Boss kill ONLY, zero kill inflation from banished units
    expect(state.scrap).toBe(scrapBefore + boss.reward); // Boss reward ONLY, zero scrap inflation

    // Re-entrant regression (Commit #18 DiffReviewer #3): killing a fissure-husk whose corpseShrapnel kills
    // Ashencrown inside the recursive call MUST suppress the husk's own split offspring on unwind!
    const shrapState = createSimState(20009, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 200,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    shrapState.cardMods.corpseShrapnelRadius = 200;
    shrapState.cardMods.corpseShrapnelMaxHpRatio = 2.0;
    shrapState.cardMods.corpseShrapnelArmorShred = 1.0;
    stepSim(shrapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const sBoss = findBoss(shrapState);
    sBoss.x = TURRET_X;
    sBoss.y = 320;
    stepSim(shrapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    sBoss.shield = 0;
    sBoss.formIndex = 3;
    sBoss.hp = 50;
    sBoss.phaseTransitionTicks = 0;
    const shrapHusk: Asher = {
      ...husk,
      id: 9502,
      x: TURRET_X + 70,
      y: 350,
      hp: 80,
      maxHp: 80,
    };
    shrapState.ashers = [sBoss, shrapHusk];
    shrapState.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && shrapState.phase === 'combat'; t += 1) {
      stepSim(shrapState, { aimX: shrapHusk.x, aimY: shrapHusk.y, holdFire: t === 0 });
    }
    expect(shrapState.phase).toBe('victory');
    expect(shrapState.ashers.length).toBe(0); // Zero leaked ash-mite splits after unwind!

    // Non-climax Tide 15 Breachfang kill MUST NOT banish surviving non-bosses or clear pendingSpawns
    const t15State = createSimState(20010, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 200,
      turretSpec: makePrecisionTurret({ damage: 25_000 }),
      tideProvider: () => ({ ...getDefaultTideConfig(15), tide: 15, intermissionTicks: 0 }),
    });
    for (let t = 0; t < 500; t += 1) {
      stepSim(t15State, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const b = t15State.ashers.find((a) => a.isBoss);
      if (b && !isBossEntering(b)) {
        break;
      }
    }
    const bf = findBoss(t15State);
    bf.x = TURRET_X;
    bf.y = 320;
    bf.shield = 0;
    bf.formIndex = 3;
    bf.hp = 50;
    bf.phaseTransitionTicks = 0;
    const bystander: Asher = { ...husk, id: 9503, x: 120, y: 400, hp: 500, maxHp: 500 };
    t15State.ashers.push(bystander);
    for (let t = 0; t < 15 && t15State.ashers.some((a) => a.isBoss); t += 1) {
      stepSim(t15State, { aimX: bf.x, aimY: bf.y, holdFire: t === 0 });
    }
    expect(t15State.ashers.some((a) => a.isBoss)).toBe(false);
    expect(t15State.ashers.some((a) => a.id === bystander.id && a.hp > 0)).toBe(true);
    expect(t15State.phase).toBe('combat');
  });

  it('9. [R15-1 · P1 · Class 5] trims Ashencrown P2 static shield sponge, enables 5% ranged_barrage interrupt with 30% shield backfire, and resets threshold cleanly on P3', () => {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const p2 = def.phases[1]!;
    expect(p2.shieldGrantRatio, 'P2 static shield trimmed <= 0.12 (no 1296-shield wall)').toBeLessThanOrEqual(0.12);
    expect(p2.shieldDamageReduction, 'P2 shield DR trimmed <= 0.28').toBeLessThanOrEqual(0.28);
    expect(p2.pressure?.kind).toBe('ranged_barrage');
    if (p2.pressure?.kind === 'ranged_barrage') {
      expect(p2.pressure.telegraphSec, 'P2 barrage telegraph >= 1.2s for cinderlob/mawbore counterplay').toBeGreaterThanOrEqual(1.2);
    }

    // Enter Phase 2 -> verify chargeInterruptThresholdRatio === 0.05 (5% = 360 dmg)
    const state = createSimState(20099, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 200,
      turretSpec: makePrecisionTurret({ damage: 3000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Push into Phase 2
    for (let t = 0; t < 15 && boss.formIndex < 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    expect(boss.shield).toBe(Math.round(7200 * p2.shieldGrantRatio));
    expect(boss.chargeInterruptThresholdRatio, 'Law-2 ranged_barrage stamps 0.03 (3%) interrupt threshold').toBeCloseTo(
      0.03,
      6,
    );

    // Wait out transition stagger and start ranged_barrage telegraph with full P2 shield (720)
    for (let t = 0; t < 40; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    }
    state.ashers = [boss];
    boss.y = 440; // inside ranged_barrage range (600 * 0.75 = 450px from defenseLineY=820 -> y >= 370)
    boss.shield = boss.maxShield;
    boss.pressureCooldownTicks = 1;
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    expect(boss.telegraphKind).toBe('ranged_barrage');

    // Deal ~380 shield damage (>= 5% of 7200 = 360, strictly < old 10% = 720!) -> MUST interrupt barrage AND backfire 30% maxShield!
    const shieldBeforeShot = boss.shield;
    const expectedBackfire = Math.round(boss.maxShield * 0.3);
    state.turret.spec = makePrecisionTurret({ damage: 500 }); // 500 * (1 - 0.24) = 380 shield dmg -> shield 720 - 380 = 340, then -216 backfire = 124!
    state.turret.fireCooldown = 0;
    let interrupted = false;
    for (let t = 0; t < 12 && !interrupted; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        )
      ) {
        interrupted = true;
      }
    }
    expect(interrupted, '380 dmg (>= 5% = 360, < old 10% = 720) interrupts P2 ranged_barrage').toBe(true);
    expect(boss.telegraphKind).toBeNull();
    // [R29-S1] Non-chargeInterrupt Boss interrupts grant consistent 0.45s (27t) default stagger
    expect(boss.chargeInterruptStaggerTicks ?? 0, '[R29-S1] non-Breachfang interrupt grants 27t default stagger').toBe(
      27,
    );
    // Shield lost >= direct hit (~380) + 30% maxShield backfire (~216) = ~596 (leaving <= 130 vs ~340 without backfire!)
    expect(
      shieldBeforeShot - boss.shield,
      'barrage interrupt shatters extra 30% maxShield backfire',
    ).toBeGreaterThanOrEqual(360 + expectedBackfire - 5);

    // Transition into Phase 3 -> chargeInterruptThresholdRatio adopts P3 explicit 0.045 lunge_surge threshold (no P2 0.03 residue!)
    state.turret.spec = makePrecisionTurret({ damage: 4000 });
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && boss.formIndex < 3; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(3);
    expect(
      boss.chargeInterruptThresholdRatio,
      'P3 transition updates chargeInterruptThresholdRatio cleanly to explicit 0.045',
    ).toBeCloseTo(0.045, 6);
  });

  it('10. [R16 C2-1 / C2-2 / C5-1] triggers #17 salvage on barrage backfire shield break (engine + sim.ts parity), emits backfireShieldDamage SSOT, trims P3 shield sponge + boosts Law 3 Redline reward, and makes boss-bench interrupt ranged_barrage', () => {
    // A. [C5-1] Ashencrown P3 shield wall trimmed & Law 3 Redline reward boosted (while keeping baseHp=4500 / maxHp=7200)
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const p3 = def.phases[2]!;
    expect(def.baseHp, 'baseHp stays 4500 (7200 maxHp parity)').toBe(4500);
    expect(p3.shieldGrantRatio, 'P3 static shield trimmed <= 0.14 (eliminates 2016-shield wall)').toBeLessThanOrEqual(
      0.14,
    );
    expect(p3.shieldDamageReduction, 'P3 shield DR trimmed <= 0.25').toBeLessThanOrEqual(0.25);
    expect(p3.armorHardness, 'P3 hardness trimmed <= 0.42').toBeLessThanOrEqual(0.42);
    expect(p3.ruleOverride?.kind).toBe('redline_brinkmanship');
    if (p3.ruleOverride?.kind === 'redline_brinkmanship') {
      expect(p3.ruleOverride.hotDamageBonusRatio, 'Law 3 hot bonus boosted >= 0.50').toBeGreaterThanOrEqual(0.5);
    }

    // B. [C2-1 & C2-2 Engine] Ranged-barrage 30% backfire breaking remaining shield fires #17 salvage heal + nearby strip AND emits backfireShieldDamage
    const state = createSimState(20160, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 200,
      turretSpec: makePrecisionTurret({ damage: 3000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Push into Phase 2
    for (let t = 0; t < 15 && boss.formIndex < 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    expect(boss.chargeInterruptThresholdRatio, 'Law-2 ranged_barrage threshold reachable at 0.03 (216 dmg)').toBeCloseTo(
      0.03,
      6,
    );

    // Wait out transition stagger, equip #17 armor_break_salvage_surge, place shielded escort nearby
    for (let t = 0; t < 40; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    }
    state.ashers = [boss];
    boss.y = 440;
    boss.shield = 250; // Direct hit will deal ~228 shield dmg? No: prime telegraphDamageTaken=190, hit deals 40 shield dmg (250 -> 210 > 0), then 216 backfire shatters 210 -> 0!
    boss.pressureCooldownTicks = 1;
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    expect(boss.telegraphKind).toBe('ranged_barrage');

    // [C5-1 boss-bench] selectBotTarget & chooseBotThrottleTier MUST prioritize interruptible ranged_barrage
    const urgentEscort: Asher = {
      ...DEFAULT_ASHER_SPEC,
      id: 9601,
      kind: 'slag-carapace',
      name: '熔甲重灰',
      archetype: 'armored',
      x: boss.x + 50,
      y: boss.y + 10,
      vx: 0,
      vy: 0,
      radius: 16,
      hp: 200,
      maxHp: 200,
      shield: 100,
      maxShield: 100,
      armor: 0,
      hardness: 0.5,
      speed: 0,
      contactDamage: 5,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    state.ashers.push(urgentEscort);
    expect(selectBotTarget(state)?.id, 'boss-bench selectBotTarget prioritizes interruptible ranged_barrage').toBe(
      boss.id,
    );
    state.turret.heat = state.turret.spec.maxHeat * 0.87; // > 0.85 normal cooldown, < 0.90 interrupt burst threshold
    state.turret.spec = makePrecisionTurret({ damage: 50, heatPerShot: 1 });
    expect(
      chooseBotThrottleTier(state),
      'boss-bench chooseBotThrottleTier stays aggressive (>= 2) during interruptible ranged_barrage',
    ).toBeGreaterThanOrEqual(2);

    // Trigger backfire shield shatter: prime telegraphDamageTaken=190, hit deals ~40 shield dmg (250 -> ~210 > 0), backfire 216 drops shield -> 0
    state.hp = 150;
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.cardMods.salvageHullHealOnBreak = 3;
    state.cardMods.salvagePulseRadius = 215;
    state.cardMods.salvageNearbyShieldStripRatio = 0.62;
    boss.telegraphDamageTaken = 190;
    state.turret.spec = makePrecisionTurret({ damage: 42.5532 }); // 42.5532 * (1 - 0.06 core exposure) = 40 shield dmg -> 250 -> 210 (>0), total 230 >= 216 -> backfire shatters 210 -> 0!
    state.turret.fireCooldown = 0;

    let interruptEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 12 && !interruptEv; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      interruptEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
    }
    expect(interruptEv, 'ranged_barrage interrupted by primed hit').toBeDefined();
    expect(boss.shield, 'backfire shattered remaining 210 shield to 0').toBe(0);
    expect(
      (interruptEv as BossAbilityEvent & { backfireShieldDamage?: number })?.backfireShieldDamage,
      '[C2-2] charge_interrupt event records exact backfireShieldDamage (210)',
    ).toBe(210);
    expect(state.hp, '[C2-1] #17 hull heal (+3 HP) triggers when barrage backfire breaks shield').toBe(153);
    expect(
      urgentEscort.shield,
      '[C2-1] #17 nearby shield strip pulse fires when barrage backfire breaks shield',
    ).toBeCloseTo(38, 1);

    // Render adapter forwards backfireShieldDamage cleanly
    const adapted = adaptSimEventsToRenderEvents([interruptEv!]);
    expect(
      (adapted[0] as { backfireShieldDamage?: number } | undefined)?.backfireShieldDamage,
      'simAdapter forwards backfireShieldDamage on boss_ability',
    ).toBe(210);

    // Control: direct hit breaks small remaining shield (20 -> 0) BEFORE interrupt -> NO backfireShieldDamage, NO double #17 heal!
    boss.shield = 20;
    boss.telegraphKind = 'ranged_barrage';
    boss.telegraphTicksLeft = 40;
    boss.telegraphTotalTicks = 75;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    urgentEscort.shield = 100;
    state.hp = 150;
    state.turret.spec = makePrecisionTurret({ damage: 300 }); // breaks 20 shield + overflows 274 HP >= 216 threshold -> 0 backfire
    state.turret.fireCooldown = 0;
    let directBreakEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 12 && !directBreakEv; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      directBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
    }
    expect(directBreakEv).toBeDefined();
    expect(
      (directBreakEv as BossAbilityEvent & { backfireShieldDamage?: number })?.backfireShieldDamage,
      '[C2-2] zero backfire when direct hit already broke shield before interrupt',
    ).toBeUndefined();
    expect(state.hp, '[C2-1] #17 heals exactly ONCE (+3 HP, no double trigger)').toBe(153);

    // C. [C2-1 tools/balance/sim.ts parity] Backfire shattering Boss shield triggers armorSalvagePulses & hullRepaired
    const salvageCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'armor_break_salvage_surge'),
    )!;
    const parityBundle = cloneValidBundle();
    const baseTide = parityBundle.tides[0]!;
    parityBundle.tides = [
      {
        ...baseTide,
        tideNumber: 1,
        hpScale: 1,
        groups: [],
      },
    ];
    parityBundle.tidebringers = [
      {
        ...def,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000, // 3% Law barrage threshold = 60 dmg; shieldGrantRatio = 0.10 -> 200 shield -> 30% backfire = 60 shield
        phases: [
          {
            ...def.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            speed: 0,
            stopRange: 500,
            shieldGrantRatio: 0.1, // 200 shield: Shot #1 (t=0, pre-telegraph) -> 125; Shot #2 (t=1s, in telegraph) -> 50 (>0) -> 60 backfire shatters 50 -> 0!
            shieldDamageReduction: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 1100,
              intervalSec: 0.5,
              telegraphSec: 2.0,
              projectileCount: 1,
              damagePerHit: 10,
            },
            ruleOverride: def.phases[1]!.ruleOverride,
          },
          { ...def.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.5, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...def.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ],
      },
    ];
    const customTurret = {
      ...TURRET_BY_ID.ridgebreaker,
      stats: {
        ...TURRET_BY_ID.ridgebreaker.stats,
        damage: 75,
        fireRate: 1.0,
        range: 1100,
        critChance: 0,
        heatPerShot: 0,
      },
    };
    parityBundle.turrets = TURRETS.map((t) => (t.id === 'ridgebreaker' ? customTurret : t));
    const simRun = simulateRun({
      data: parityBundle,
      turretId: 'ridgebreaker',
      seed: 20261202,
      profile: 'ace',
      enableDraft: false,
      startingCardIds: [salvageCard.id],
    });
    expect(
      simRun.telemetry.armorSalvagePulses,
      '[C2-1 sim.ts] backfire shattering Boss shield triggers armorSalvagePulses >= 1',
    ).toBeGreaterThanOrEqual(1);
  });

  it('11. [R18-2 sim.ts parity] #17 nearby strip pulse triggering Boss barrage backfire shield shatter awards bounded depth-1 salvage pulse and hull heal', () => {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;
    const salvageCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'armor_break_salvage_surge'),
    )!;
    const salvageEffect = salvageCard.ruleHook.effects.find(
      (e) => e.kind === 'armor_break_salvage_surge',
    )!;
    expect(salvageEffect.kind).toBe('armor_break_salvage_surge');
    const healOnBreak = salvageEffect.kind === 'armor_break_salvage_surge' ? salvageEffect.hullHealOnBreak : 0;
    expect(healOnBreak).toBeGreaterThan(0);

    const bundle = cloneValidBundle();
    const baseTide = bundle.tides[0]!;
    const armoredBase = bundle.ashlings.find((a) => a.id === 'slag-carapace')!;
    const runnerBase = bundle.ashlings.find((a) => a.id === 'cinder-dart')!;
    bundle.ashlings = bundle.ashlings.map((a) => {
      if (a.id === armoredBase.id) {
        return {
          ...a,
          hp: 40,
          shield: 40,
          armorHardness: 0,
          shieldDamageReduction: 0,
          speed: 5,
          contactDamage: 0,
          threatWeight: 100,
        };
      }
      if (a.id === runnerBase.id) {
        return {
          ...a,
          hp: 50,
          shield: 0,
          armorHardness: 0,
          speed: 5000,
          contactDamage: 20,
          attackCooldownSec: 0.4,
          threatWeight: 50,
        };
      }
      return a;
    });
    bundle.tides = [
      {
        ...baseTide,
        tideNumber: 1,
        hpScale: 1,
        groups: [
          // Escort #1 at t=0 (pre-telegraph): 1-shot by Shot #1 -> pulse #1 strips Boss shield 200 -> 92
          { ashlingId: armoredBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
          // Fast hull scratch at t=0.05s: lands 1 hit (-20 HP) at t~0.45s, then 1-shot by Shot #2 at t=1.0s
          { ashlingId: runnerBase.id, count: 1, startDelaySec: 0.05, intervalSec: 1 },
          // Escort #2 at t=1.50s (prioritized via threatWeight:100): 1-shot by Shot #3 at t=2.0s during Boss barrage telegraph
          // -> pulse #2 strips Boss 92 -> 42.32 (stripped 49.68 >= 30 threshold) -> 60 backfire shatters 42.32 -> 0 -> pulse #3!
          { ashlingId: armoredBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
        ],
      },
    ];
    bundle.tidebringers = [
      {
        ...def,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 1000, // 3% Law barrage threshold = 30 dmg; shieldGrantRatio = 0.20 -> 200 shield -> 30% backfire = 60 shield
        phases: [
          {
            ...def.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            speed: 0,
            stopRange: 500,
            shieldGrantRatio: 0.2,
            shieldDamageReduction: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 1100,
              intervalSec: 1.5, // opening lead 0.35 * 1.5 = 0.525s -> telegraph active across t = [0.525s, 3.525s]
              telegraphSec: 3.0,
              projectileCount: 1,
              damagePerHit: 10,
            },
            ruleOverride: def.phases[1]!.ruleOverride,
          },
          { ...def.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.5, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...def.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ],
      },
    ];
    const customTurret = {
      ...TURRET_BY_ID.ridgebreaker,
      stats: {
        ...TURRET_BY_ID.ridgebreaker.stats,
        damage: 100,
        fireRate: 1.0,
        pierce: 1,
        knockback: 0,
        range: 1100,
        critChance: 0,
        heatPerShot: 0,
      },
    };
    bundle.turrets = TURRETS.map((t) => (t.id === 'ridgebreaker' ? customTurret : t));

    const res = simulateRun({
      data: bundle,
      turretId: 'ridgebreaker',
      seed: 20261202,
      profile: 'tactical',
      enableDraft: false,
      startingCardIds: [salvageCard.id],
    });
    expect(res.won).toBe(true);
    expect(res.telemetry.totalKills).toBe(4);
    expect(res.telemetry.shotsFired).toBe(13);
    expect(
      res.telemetry.armorSalvagePulses,
      '[R18-2 sim.ts] escort #1 + escort #2 + Boss backfire shield shatter = 3 salvage pulses',
    ).toBe(3);
    expect(
      res.telemetry.hullRepaired,
      '[R18-2 sim.ts] escort #2 + Boss backfire shatter heal hull twice after runner scratch',
    ).toBeCloseTo(healOnBreak * 2, 5);
  });

  it('12. [Commit #46] T20 P2 summoned ash-warder projects non-stacking 32% Bulwark aura onto nearby grunts without buffing Ashencrown, and T15/T20 preserve Yield-to-SSOT fallback', () => {
    const state = createSimState(20046, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Push into Phase 2 -> summons 1 ash-warder (#9) immediately
    let enteredP2 = false;
    for (let t = 0; t < 15 && !enteredP2; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      enteredP2 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 2);
    }
    expect(enteredP2).toBe(true);
    const warder = state.ashers.find((a) => !a.isBoss && a.kind === 'ash-warder');
    expect(warder).toBeDefined();

    // Wait out Phase 2 transition stagger & verify warder Bulwark upgrades an adjacent grunt's DR from Law 2 15% -> 32% (non-stacking)
    // while leaving Ashencrown itself at 0% Bulwark aura DR!
    boss.phaseTransitionTicks = 0;
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;
    warder!.x = TURRET_X - 95;
    warder!.y = 480;
    warder!.speed = 0;
    warder!.vy = 0;
    const nearbyGrunt: Asher = {
      ...DEFAULT_ASHER_SPEC,
      id: 9461,
      kind: 'ash-dragger',
      name: '近护灰者',
      archetype: 'crawler',
      x: TURRET_X - 45, // 50px from warder (< 101.25px aura radius)
      y: 480,
      radius: 12,
      hp: 1000,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 0,
      vx: 0,
      vy: 0,
      contactDamage: 1,
      reward: 1,
      isBoss: false,
      formIndex: 1,
      hitFlashMs: 0,
      kbResist: 1,
    };
    state.ashers = [boss, warder!, nearbyGrunt];
    state.projectiles = [];
    state.turret.spec = makePrecisionTurret({ damage: 100, heatPerShot: 0 });
    state.turret.fireCooldown = 0;

    // 1. Shoot nearby grunt -> takes round(100 * (1 - 0.32)) = 68 damage (NOT 15% Law 2 and NOT 15%+32%=47%!)
    const hpBeforeGrunt = nearbyGrunt.hp;
    for (let t = 0; t < 45 && nearbyGrunt.hp === hpBeforeGrunt; t += 1) {
      stepSim(state, { aimX: nearbyGrunt.x, aimY: nearbyGrunt.y, holdFire: t === 0 });
    }
    expect(hpBeforeGrunt - nearbyGrunt.hp).toBeCloseTo(68, 1);

    // 2. Shoot Ashencrown parked directly inside warder's aura -> takes full 100 damage (0% Bulwark aura DR on Boss!)
    boss.x = warder!.x + 40;
    boss.y = warder!.y - 65;
    boss.speed = 0;
    boss.vy = 0;
    state.ashers = [boss, warder!];
    state.projectiles = [];
    state.turret.fireCooldown = 0;
    const hpBeforeBoss = boss.hp;
    for (let t = 0; t < 60 && boss.hp === hpBeforeBoss; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(hpBeforeBoss - boss.hp).toBeCloseTo(100, 1);

    // 3. Yield-to-SSOT guard: canonical T15 P2 & T20 P2/P3 resolve to #9/#10, while T20 P1 & T5/T10 and custom overrides stay untouched
    const breach = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    const ashen = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    expect(resolveTidebringerPhaseSummon(breach.id, breach.phases[1])?.ashlingId).toBe('flare-skitter');
    expect(resolveTidebringerPhaseSummon(ashen.id, ashen.phases[0])?.ashlingId).toBe('ember-spitter');
    expect(resolveTidebringerPhaseSummon(ashen.id, ashen.phases[1])?.ashlingId).toBe('ash-warder');
    expect(resolveTidebringerPhaseSummon(ashen.id, ashen.phases[2])?.ashlingId).toBe('flare-skitter');
    // T5 & T10 stay untouched
    expect(resolveTidebringerPhaseSummon('tidebringer-ironspine', TIDEBRINGER_BY_ID['tidebringer-ironspine'].phases[1])?.ashlingId).toBe('ash-mite');
    expect(resolveTidebringerPhaseSummon('tidebringer-veilcaster', TIDEBRINGER_BY_ID['tidebringer-veilcaster'].phases[0])?.ashlingId).toBe('fissure-husk');
    // Custom cloned summon object is preserved untouched
    const customPhase = {
      ...ashen.phases[1],
      summon: { ...ashen.phases[1].summon!, ashlingId: 'ash-dragger' },
    };
    expect(resolveTidebringerPhaseSummon(ashen.id, customPhase)?.ashlingId).toBe('ash-dragger');
  });

  it('13. [R22-1] single-escort Phase 2/3 summons honor alternating flankOffset (clearing Boss prow, Interrupt Arc, molten fangs & firing axis) while wall-hugging Boss flanks to open road and T20 P1 stays bit-identical', () => {
    // 1. T20 P2 ash-warder (onEnter: 1 + periodic: 1) spawns on alternating left/right flanks at boss.y + 6, NOT dead-center on x=270 / y=boss.y+75!
    const state = createSimState(22047, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // T20 P1 entrance ember-spitter stays centered near boss.x (preserves audit-r29-perf 360-tick golden hash)
    const p1Spitter = state.ashers.find((a) => !a.isBoss && a.kind === 'ember-spitter');
    expect(p1Spitter).toBeDefined();
    expect(Math.abs(p1Spitter!.x - boss.x)).toBeLessThan(15);

    state.ashers = [boss];
    boss.shield = 0;
    boss.y = 565;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Enter P2 -> spawns 1st ash-warder on left flank (-82) at y ≈ boss.y + 6 (571), clearing Boss prow & Interrupt Arc (640)!
    let enteredP2 = false;
    for (let t = 0; t < 35 && !enteredP2; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      enteredP2 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 2);
    }
    expect(enteredP2).toBe(true);
    const warder1 = state.ashers.find((a) => !a.isBoss && a.kind === 'ash-warder');
    expect(warder1).toBeDefined();
    expect(Math.abs(warder1!.x - boss.x), '[R22-1] T20 P2 1st ash-warder must flank clear of Boss radius + own radius').toBeGreaterThanOrEqual(
      boss.radius + warder1!.radius - 1,
    );
    expect(warder1!.x, '[R22-1] 1st single-summon alternates left (-flank)').toBeLessThan(boss.x);
    expect(warder1!.y, '[R22-1] flanking ash-warder spawns near boss.y+6, NOT at Interrupt Arc y=boss.y+75').toBeLessThan(boss.y + 25);

    // Trigger 2nd periodic ash-warder -> alternates to RIGHT flank (+82)!
    boss.phaseTransitionTicks = 0;
    boss.summonCooldownTicks = 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const wardersAfter2 = state.ashers.filter((a) => !a.isBoss && a.kind === 'ash-warder');
    expect(wardersAfter2.length).toBe(2);
    const warder2 = wardersAfter2.find((w) => w.id !== warder1!.id)!;
    expect(warder2.x, '[R22-1] 2nd single-summon alternates right (+flank)').toBeGreaterThan(boss.x + boss.radius);
    expect(warder2.y).toBeLessThan(boss.y + 25);

    // 2. Wall-hugging Boss near left guardrail (x = 50 + 51 = 101): even-index summon (-flank would clamp on top of Boss!) automatically flips to OPEN right flank!
    state.ashers = [boss];
    boss.x = state.world.roadLeft + boss.radius;
    boss.y = 565;
    boss.summonedInPhaseCount = 2; // even -> preferred -flank would collide with left wall
    boss.summonCooldownTicks = 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const wallWarder = state.ashers.find((a) => !a.isBoss && a.kind === 'ash-warder');
    expect(wallWarder).toBeDefined();
    expect(wallWarder!.x - boss.x, '[R22-1] wall-hugging Boss single-summon flips to open road side').toBeGreaterThanOrEqual(
      boss.radius + wallWarder!.radius - 1,
    );

    // 3. T20 P3 flare-skitter (onEnter: 1, flank: 80) flanks at boss.y + 6 instead of jumping +66px toward defense line!
    state.ashers = [boss];
    boss.x = TURRET_X;
    boss.y = 565;
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;
    state.projectiles = [];
    state.turret.fireCooldown = 0;
    let enteredP3 = false;
    for (let t = 0; t < 35 && !enteredP3; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      enteredP3 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 3);
    }
    expect(enteredP3).toBe(true);
    const p3Skitter = state.ashers.find((a) => !a.isBoss && a.kind === 'flare-skitter');
    expect(p3Skitter).toBeDefined();
    expect(Math.abs(p3Skitter!.x - boss.x), '[R22-1] T20 P3 flare-skitter flanks clear of Boss prow').toBeGreaterThanOrEqual(
      boss.radius + p3Skitter!.radius - 1,
    );
    expect(p3Skitter!.y, '[R22-1] T20 P3 flare-skitter does not jump +66px forward toward wall').toBeLessThan(boss.y + 25);
  });

  it('14. [R23-2] wall-hugging count=2 summons redirect to open-side staggered flanks (never onto Boss prow/fangs/Interrupt Arc) and T15/T20 P2/P3 escorts clear Boss astral rings & Interrupt Arc', () => {
    // 1. Centered T20 Ashencrown (r=51, midRingR=67, interruptArcR=75): P2 ash-warder (r=20) & P3 flare-skitter (r=11)
    //    must spawn with inner edge (dist - escort.radius) cleanly outside interruptArcR=75!
    const state = createSimState(23048, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    let enteredP2 = false;
    for (let t = 0; t < 35 && !enteredP2; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      enteredP2 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 2);
    }
    expect(enteredP2).toBe(true);
    const p2Warder = state.ashers.find((a) => !a.isBoss && a.kind === 'ash-warder');
    expect(p2Warder).toBeDefined();
    const ashenInterruptArcR = boss.radius + 24; // 75px
    const warderInnerEdge =
      Math.hypot(p2Warder!.x - boss.x, p2Warder!.y - boss.y) - p2Warder!.radius;
    expect(
      warderInnerEdge,
      '[R23-2] T20 P2 ash-warder inner edge must clear Ashencrown Interrupt Arc (75px) & midRingR (67px)',
    ).toBeGreaterThanOrEqual(ashenInterruptArcR + 2);

    // P3 flare-skitter inner edge also clears Ashencrown Interrupt Arc (75px)
    state.ashers = [boss];
    boss.x = TURRET_X;
    boss.y = 320;
    boss.shield = 0;
    boss.phaseTransitionTicks = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;
    state.projectiles = [];
    state.turret.fireCooldown = 0;
    let enteredP3 = false;
    for (let t = 0; t < 35 && !enteredP3; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      enteredP3 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 3);
    }
    expect(enteredP3).toBe(true);
    const p3Skitter = state.ashers.find((a) => !a.isBoss && a.kind === 'flare-skitter');
    expect(p3Skitter).toBeDefined();
    const skitterInnerEdge =
      Math.hypot(p3Skitter!.x - boss.x, p3Skitter!.y - boss.y) - p3Skitter!.radius;
    expect(
      skitterInnerEdge,
      '[R23-2] T20 P3 flare-skitter inner edge must clear Ashencrown Interrupt Arc (75px)',
    ).toBeGreaterThanOrEqual(ashenInterruptArcR + 2);

    // 2. Wall-hugging count=2 Boss: T15 Breachfang P2 (onEnterCount: 2 flare-skitters, r=49, interruptArcR=80)
    //    at left guardrail x = roadLeft + 49 = 99: BOTH escorts must clear Breachfang's Interrupt Arc (80px)
    //    and stay at flank y (< boss.y + 25), NEVER dropping onto left molten fang (forwardY = boss.y + 64)!
    const bfState = createSimState(23049, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: (tide) => ({
        tide,
        name: 'T15 Breachfang Wall-Hug',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(15),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ],
      }),
    });
    stepSim(bfState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const bfBoss = findBoss(bfState);
    bfBoss.x = bfState.world.roadLeft + bfBoss.radius; // 99px (hugging left guardrail)
    bfBoss.y = 300;
    bfBoss.entranceComplete = true;
    bfBoss.phase1SummonTriggered = true;
    bfState.ashers = [bfBoss];
    bfBoss.shield = 0;
    bfBoss.pressureCooldownTicks = 500;
    bfBoss.summonCooldownTicks = 500;

    let bfEnteredP2 = false;
    for (let t = 0; t < 35 && !bfEnteredP2; t += 1) {
      const evs = stepSim(bfState, { aimX: bfBoss.x, aimY: bfBoss.y, holdFire: t === 0 });
      bfEnteredP2 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 2);
    }
    expect(bfEnteredP2).toBe(true);
    const bfSkitters = bfState.ashers.filter((a) => !a.isBoss && a.kind === 'flare-skitter');
    expect(bfSkitters.length).toBe(2);
    const bfInterruptArcR = Math.ceil(bfBoss.radius * 1.48 + 7); // 80px
    for (const sk of bfSkitters) {
      const innerEdge = Math.hypot(sk.x - bfBoss.x, sk.y - bfBoss.y) - sk.radius;
      expect(
        innerEdge,
        '[R23-2] wall-hugging Breachfang P2 count=2 flare-skitter must clear Interrupt Arc (80px) & molten fangs',
      ).toBeGreaterThanOrEqual(bfInterruptArcR + 2);
      expect(
        sk.y,
        '[R23-2] wall-hugging Breachfang P2 count=2 flare-skitter must NOT drop forward onto left fang (boss.y+64)',
      ).toBeLessThan(bfBoss.y + 25);
    }
  });

  it('15. [Commit #66] forwards read-only imminentLawTelegraph in simAdapter without mutating simulation state or hashes', () => {
    const state = createSimState(20660, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 10 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 300;
    boss.entranceComplete = true;
    const hashBefore = hashSimState(state);

    // Full HP (100%): outside 6% threshold window -> imminentLawTelegraph is null
    const fullSnap = adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss);
    expect(fullSnap?.activeRuleOverride?.kind).toBe('thermal_suppression');
    expect(fullSnap?.imminentLawTelegraph).toBeNull();

    // 68% HP (2% above 66% P2 notch): imminentLawTelegraph activates for swarm_tempo_surge
    boss.hp = Math.round(boss.maxHp * 0.68);
    const hashNearP2 = hashSimState(state);
    const nearP2Snap = adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss);
    expect(nearP2Snap?.imminentLawTelegraph?.active).toBe(true);
    expect(nearP2Snap?.imminentLawTelegraph?.imminentLawKind).toBe('swarm_tempo_surge');
    expect(nearP2Snap?.imminentLawTelegraph?.imminentReason).toBe('threshold');
    expect(nearP2Snap?.imminentLawTelegraph?.calloutText).toBe('临近变相 · 灰潮沸腾');
    expect(hashSimState(state)).toBe(hashNearP2);

    // Phase 2 at 35% HP (2% above 33% P3 notch): imminentLawTelegraph activates for redline_brinkmanship
    boss.formIndex = 2;
    boss.hp = Math.round(boss.maxHp * 0.35);
    const nearP3Snap = adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss);
    expect(nearP3Snap?.imminentLawTelegraph?.active).toBe(true);
    expect(nearP3Snap?.imminentLawTelegraph?.imminentLawKind).toBe('redline_brinkmanship');
    expect(nearP3Snap?.imminentLawTelegraph?.calloutText).toBe('临近变相 · 红线死斗');

    // Phase 3 final law: no next threshold -> null
    boss.formIndex = 3;
    boss.hp = Math.round(boss.maxHp * 0.1);
    const p3Snap = adaptSimStateToRenderSnapshot(state).enemies.find((e) => e.isBoss);
    expect(p3Snap?.imminentLawTelegraph).toBeNull();

    // Verify reading fullSnap originally left hashBefore untouched
    expect(typeof hashBefore).toBe('string');
  });

  it('16. [Commit #68] configures T20 P3 explicit lunge_surge chargeInterrupt (4.5%/0.85s/85u), exposes P2 ranged_barrage core (hardness<=0.12, shieldDR<=0.06) with 4-path zero-residue restoration, and preserves twin-run & JSON round-trip determinism', () => {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const p2 = def.phases[1]!;
    const p3 = def.phases[2]!;
    expect(BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO).toBe(0.035);

    // A. T20 P3 explicit chargeInterrupt data contract & live lunge_surge interrupt (324 dmg < 720 old 10% fallback)
    expect(def.baseHp, 'Commit #68 must NEVER nerf Ashencrown baseHp').toBe(4500);
    expect(p3.chargeInterrupt).toEqual({
      damageThresholdRatio: 0.045,
      staggerSec: 0.85,
      pushbackRoadUnits: 85,
    });
    expect(resolveTidebringerPhaseInterruptThresholdRatio(p3)).toBeCloseTo(0.045, 6);
    expect(BARRAGE_CORE_EXPOSED_HARDNESS).toBeCloseTo(0.12, 6);
    expect(BARRAGE_CORE_EXPOSED_SHIELD_DR).toBeCloseTo(0.06, 6);

    const p3State = createSimState(68001, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(p3State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const p3Boss = findBoss(p3State);
    p3Boss.x = TURRET_X;
    p3Boss.y = 380;
    stepSim(p3State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    p3State.ashers = [p3Boss];
    p3Boss.shield = 0;
    p3Boss.pressureCooldownTicks = 500;
    p3Boss.summonCooldownTicks = 500;

    // Advance P1 -> P2 -> P3 cleanly
    for (let t = 0; t < 15 && p3Boss.formIndex < 2; t += 1) {
      stepSim(p3State, { aimX: p3Boss.x, aimY: p3Boss.y, holdFire: t === 0 });
    }
    p3Boss.phaseTransitionTicks = 0;
    p3Boss.shield = 0;
    p3State.ashers = [p3Boss];
    p3State.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && p3Boss.formIndex < 3; t += 1) {
      stepSim(p3State, { aimX: p3Boss.x, aimY: p3Boss.y, holdFire: t === 0 });
    }
    expect(p3Boss.formIndex).toBe(3);
    expect(p3Boss.chargeInterruptThresholdRatio).toBeCloseTo(0.045, 6);
    expect(p3Boss.chargeInterruptPushbackPx).toBeCloseTo(85 * ROAD_TO_WORLD_SCALE, 4);

    // Wait out P3 stagger and enter lunge_surge telegraph at y = 460
    p3Boss.phaseTransitionTicks = 0;
    p3State.ashers = [p3Boss];
    p3Boss.x = TURRET_X;
    p3Boss.y = 460;
    p3Boss.shield = 0;
    p3Boss.pressureCooldownTicks = 1;
    stepSim(p3State, { aimX: p3Boss.x, aimY: p3Boss.y, holdFire: false });
    expect(p3Boss.telegraphKind).toBe('lunge_surge');

    // Deal exactly 330 dmg (>= 4.5% of 7200 = 324, strictly < old 10% = 720) -> interrupts, staggers 51t, pushes back 63.75px!
    const yBeforeInterrupt = p3Boss.y;
    p3State.turret.spec = makePrecisionTurret({ damage: 330 });
    p3State.turret.fireCooldown = 0;
    let p3InterruptEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 10 && !p3InterruptEv; t += 1) {
      const evs = stepSim(p3State, { aimX: p3Boss.x, aimY: p3Boss.y, holdFire: t === 0 });
      p3InterruptEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === p3Boss.id,
      );
    }
    expect(p3InterruptEv, 'T20 P3 lunge_surge interrupts at 330 dmg (>= 4.5% = 324)').toBeDefined();
    expect(p3Boss.telegraphKind).toBeNull();
    expect(p3Boss.surgeTicksLeft ?? 0).toBe(0);
    expect(p3Boss.chargeInterruptStaggerTicks).toBe(Math.round(0.85 * TICK_RATE)); // 51 ticks
    expect(yBeforeInterrupt - p3Boss.y).toBeCloseTo(85 * ROAD_TO_WORLD_SCALE, 4); // 63.75px pushback
    expect(p3Boss.pressureCooldownTicks).toBe(Math.round(6.2 * TICK_RATE));

    // B. T20 P2 ranged_barrage core exposure + 100% restoration across ALL 4 exit paths
    const p2State = createSimState(68002, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 15_000 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(p2State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const p2Boss = findBoss(p2State);
    p2Boss.x = TURRET_X;
    p2Boss.y = 320;
    stepSim(p2State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    p2State.ashers = [p2Boss];
    p2Boss.shield = 0;
    p2Boss.pressureCooldownTicks = 500;
    p2Boss.summonCooldownTicks = 500;
    for (let t = 0; t < 15 && p2Boss.formIndex < 2; t += 1) {
      stepSim(p2State, { aimX: p2Boss.x, aimY: p2Boss.y, holdFire: t === 0 });
    }
    expect(p2Boss.formIndex).toBe(2);
    expect(p2Boss.hardness).toBeCloseTo(p2.armorHardness, 6); // 0.38
    expect(p2Boss.baseHardness).toBeCloseTo(p2.armorHardness, 6);
    expect(p2Boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6); // 0.24

    // Wait out transition stagger & start ranged_barrage telegraph
    p2Boss.phaseTransitionTicks = 0;
    p2State.ashers = [p2Boss];
    p2Boss.x = TURRET_X;
    p2Boss.y = 460;
    p2Boss.shield = p2Boss.maxShield;
    p2Boss.pressureCooldownTicks = 1;
    stepSim(p2State, { aimX: p2Boss.x, aimY: p2Boss.y, holdFire: false });
    expect(p2Boss.telegraphKind).toBe('ranged_barrage');
    expect(p2Boss.hardness, 'P2 barrage telegraph exposes core hardness to <= 0.12').toBeCloseTo(0.12, 6);
    expect(
      p2Boss.shieldDamageReduction,
      'P2 barrage telegraph exposes core shieldDamageReduction to <= 0.06',
    ).toBeCloseTo(0.06, 6);
    expect(p2Boss.baseHardness, 'baseHardness preserves P2 baseline (0.38) during exposure').toBeCloseTo(
      p2.armorHardness,
      6,
    );

    // Live hit during exposure deals 100 * (1 - 0.06) = 94 shield dmg and reports hardness=0.12 (not 0.38!)
    p2State.turret.spec = makePrecisionTurret({ damage: 100 });
    p2State.turret.fireCooldown = 0;
    let exposedHit: HitEvent | undefined;
    for (let t = 0; t < 10 && !exposedHit; t += 1) {
      const evs = stepSim(p2State, { aimX: p2Boss.x, aimY: p2Boss.y, holdFire: t === 0 });
      exposedHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === p2Boss.id);
    }
    expect(exposedHit?.shieldDamage).toBeCloseTo(94, 4);
    expect(exposedHit?.hardness).toBeCloseTo(0.12, 6);

    // Exit Path 1: telegraph completes naturally & fires barrage -> strictly restores 0.38 / 0.24
    let barrageFired = false;
    for (let t = 0; t < 90 && !barrageFired; t += 1) {
      const evs = stepSim(p2State, { aimX: TURRET_X, aimY: 200, holdFire: false });
      barrageFired = evs.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'trigger',
      );
    }
    expect(barrageFired).toBe(true);
    expect(p2Boss.telegraphKind).toBeNull();
    expect(p2Boss.hardness, 'Exit Path 1 (complete) restores hardness to 0.38').toBeCloseTo(p2.armorHardness, 6);
    expect(p2Boss.baseHardness, 'Exit Path 1 (complete) keeps baseHardness at 0.38').toBeCloseTo(p2.armorHardness, 6);
    expect(
      p2Boss.shieldDamageReduction,
      'Exit Path 1 (complete) restores shieldDamageReduction to 0.24',
    ).toBeCloseTo(p2.shieldDamageReduction, 6);

    // Exit Path 2: charge interrupt during ranged_barrage telegraph -> strictly restores 0.38 / 0.24
    p2Boss.shield = p2Boss.maxShield;
    p2Boss.pressureCooldownTicks = 1;
    stepSim(p2State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(p2Boss.telegraphKind).toBe('ranged_barrage');
    expect(p2Boss.hardness).toBeCloseTo(0.12, 6);
    expect(p2Boss.shieldDamageReduction).toBeCloseTo(0.06, 6);

    p2State.turret.spec = makePrecisionTurret({ damage: 260 }); // 260 * 0.94 = 244.4 >= 216 -> interrupts!
    p2State.turret.fireCooldown = 0;
    let p2Interrupted = false;
    for (let t = 0; t < 10 && !p2Interrupted; t += 1) {
      const evs = stepSim(p2State, { aimX: p2Boss.x, aimY: p2Boss.y, holdFire: t === 0 });
      p2Interrupted = evs.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
    }
    expect(p2Interrupted).toBe(true);
    expect(p2Boss.telegraphKind).toBeNull();
    expect(p2Boss.hardness, 'Exit Path 2 (interrupt) restores hardness to 0.38').toBeCloseTo(p2.armorHardness, 6);
    expect(p2Boss.baseHardness, 'Exit Path 2 (interrupt) keeps baseHardness at 0.38').toBeCloseTo(p2.armorHardness, 6);
    expect(
      p2Boss.shieldDamageReduction,
      'Exit Path 2 (interrupt) restores shieldDamageReduction to 0.24',
    ).toBeCloseTo(p2.shieldDamageReduction, 6);

    // Exit Path 3: phase transition P2 -> P3 during shielded ranged_barrage telegraph -> cleanly adopts P3 0.40 / 0.22
    p2Boss.chargeInterruptStaggerTicks = 0;
    p2Boss.shield = p2Boss.maxShield;
    p2Boss.pressureCooldownTicks = 1;
    stepSim(p2State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(p2Boss.telegraphKind).toBe('ranged_barrage');
    expect(p2Boss.hardness).toBeCloseTo(0.12, 6);
    expect(p2Boss.shieldDamageReduction).toBeCloseTo(0.06, 6);

    p2State.turret.spec = makePrecisionTurret({ damage: 5000 });
    p2State.turret.fireCooldown = 0;
    for (let t = 0; t < 10 && p2Boss.formIndex < 3; t += 1) {
      stepSim(p2State, { aimX: p2Boss.x, aimY: p2Boss.y, holdFire: t === 0 });
    }
    expect(p2Boss.formIndex).toBe(3);
    expect(p2Boss.telegraphKind).toBeNull();
    expect(p2Boss.hardness, 'Exit Path 3 (phase transition) sets P3 hardness 0.40').toBeCloseTo(p3.armorHardness, 6);
    expect(p2Boss.baseHardness, 'Exit Path 3 (phase transition) sets P3 baseHardness 0.40').toBeCloseTo(
      p3.armorHardness,
      6,
    );
    expect(
      p2Boss.shieldDamageReduction,
      'Exit Path 3 (phase transition) sets P3 shieldDamageReduction 0.22',
    ).toBeCloseTo(p3.shieldDamageReduction, 6);

    // Exit Path 4: Boss death during ranged_barrage telegraph -> notifyTidebringerKilled strictly restores 0.38 / 0.24
    const deathState = createSimState(68003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(deathState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const deathBoss = findBoss(deathState);
    deathBoss.entranceComplete = true;
    deathBoss.phase1SummonTriggered = true;
    deathBoss.formIndex = 2;
    deathBoss.hardness = p2.armorHardness;
    deathBoss.baseHardness = p2.armorHardness;
    deathBoss.shieldDamageReduction = p2.shieldDamageReduction;
    deathBoss.x = TURRET_X;
    deathBoss.y = 460;
    deathBoss.pressureCooldownTicks = 1;
    stepSim(deathState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(deathBoss.telegraphKind).toBe('ranged_barrage');
    expect(deathBoss.hardness).toBeCloseTo(0.12, 6);
    expect(deathBoss.shieldDamageReduction).toBeCloseTo(0.06, 6);

    deathBoss.hp = 0;
    notifyTidebringerKilled(deathState, deathBoss);
    expect(deathBoss.telegraphKind).toBeNull();
    expect(deathBoss.hardness, 'Exit Path 4 (death) restores hardness to 0.38').toBeCloseTo(p2.armorHardness, 6);
    expect(deathBoss.baseHardness, 'Exit Path 4 (death) restores baseHardness to 0.38').toBeCloseTo(
      p2.armorHardness,
      6,
    );
    expect(
      deathBoss.shieldDamageReduction,
      'Exit Path 4 (death) restores shieldDamageReduction to 0.24',
    ).toBeCloseTo(p2.shieldDamageReduction, 6);

    // Non-Ashencrown guard: Veilcaster T10 P2 ranged_barrage keeps its exact phase hardness/shieldDR untouched
    const veilState = createSimState(68004, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      tideProvider: () => ({
        tide: 10,
        name: 'T10 护盾校验',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(10),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [HIGHWAY_LANES[2]!],
          },
        ],
      }),
    });
    stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const veilBoss = findBoss(veilState);
    const veilP2 = TIDEBRINGER_BY_ID['tidebringer-veilcaster'].phases[1]!;
    veilBoss.entranceComplete = true;
    veilBoss.phase1SummonTriggered = true;
    veilBoss.formIndex = 2;
    veilBoss.hardness = veilP2.armorHardness;
    veilBoss.baseHardness = veilP2.armorHardness;
    veilBoss.shieldDamageReduction = veilP2.shieldDamageReduction;
    veilBoss.x = TURRET_X;
    veilBoss.y = 460;
    veilBoss.pressureCooldownTicks = 1;
    stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(veilBoss.telegraphKind).toBe('ranged_barrage');
    expect(veilBoss.hardness).toBeCloseTo(veilP2.armorHardness, 6);
    expect(veilBoss.shieldDamageReduction).toBeCloseTo(veilP2.shieldDamageReduction, 6);

    // C. Twin-run determinism & mid-exposure JSON round-trip bit-identical hash parity
    const runExposedScenario = (roundTripAtExposure: boolean) => {
      let s = createSimState(68005, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: turretDefToSimSpec(TURRET_BY_ID.ashrain),
        tideProvider: makeAshencrownSoloTide(),
      });
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      let b = findBoss(s);
      b.entranceComplete = true;
      b.phase1SummonTriggered = true;
      b.x = TURRET_X;
      b.y = 460;
      b.hp = Math.ceil(b.maxHp * 0.66) + 5;
      b.shield = 0;
      b.pressureCooldownTicks = 500;
      b.summonCooldownTicks = 500;
      const hashes: string[] = [hashSimState(s)];
      let didRoundTrip = false;
      for (let t = 0; t < 420 && s.phase === 'combat'; t += 1) {
        const curBoss = s.ashers.find((a) => a.isBoss && a.hp > 0);
        if (curBoss && curBoss.formIndex === 2 && curBoss.telegraphKind === null && (curBoss.pressureCooldownTicks ?? 0) > 10) {
          curBoss.pressureCooldownTicks = 5;
        }
        if (curBoss && curBoss.telegraphKind === 'ranged_barrage' && roundTripAtExposure && !didRoundTrip) {
          s = JSON.parse(JSON.stringify(s)) as SimState;
          didRoundTrip = true;
        }
        const tgt = s.ashers.find((a) => a.isBoss && a.hp > 0) ?? s.ashers[0];
        stepSim(s, {
          aimX: tgt?.x ?? TURRET_X,
          aimY: tgt?.y ?? 300,
          holdFire: tgt !== undefined,
          throttleTier: 2,
        });
        hashes.push(hashSimState(s));
      }
      return { hashes, didRoundTrip };
    };

    const twinA = runExposedScenario(false);
    const twinB = runExposedScenario(false);
    const twinRt = runExposedScenario(true);
    expect(twinRt.didRoundTrip, 'round-trip test must observe live P2 ranged_barrage exposure').toBe(true);
    expect(twinA.hashes).toEqual(twinB.hashes);
    expect(twinRt.hashes).toEqual(twinA.hashes);
  });

  it('17. [R52-BUG-2] keeps T20 P1 entrance summon at dx=0 (360-tick golden hash parity) while flanking periodic P1 summons on alternating sides and flipping off guardrails', () => {
    const ashenP1Summon = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[0].summon!;
    expect(ashenP1Summon.flankOffset).toBe(95);

    // 1. Live stepSim T20 P1 encounter:
    //    - Entrance burst (summonedInPhaseCount === 0) stays centered (dx=0) to preserve 360-tick golden hash 01ae6b67.
    //    - Periodic P1 summon (summonedInPhaseCount === 1) honors flankOffset: 95, clearing Boss prow & x=270 firing axis!
    const liveState = createSimState(52002, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 10 }),
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const liveBoss = findBoss(liveState);
    liveBoss.x = TURRET_X;
    liveBoss.y = 325;
    liveBoss.pressureCooldownTicks = 500;

    // Entrance completion -> 1st P1 summon (alreadySummoned === 0) keeps dx = 0
    stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(liveBoss.entranceComplete).toBe(true);
    expect(liveBoss.summonedInPhaseCount).toBe(1);
    const entranceSpitter = liveState.ashers.find(
      (a) => !a.isBoss && a.kind === 'ember-spitter' && a.summonerBossId === liveBoss.id,
    );
    expect(entranceSpitter).toBeDefined();
    expect(
      Math.abs(entranceSpitter!.x - TURRET_X),
      '[R52-BUG-2] P1 entrance summon must stay centered at dx=0 for 360t golden-hash parity',
    ).toBeLessThan(15);

    // Clear field & fire periodic P1 summon (alreadySummoned === 1) at P1 standoff
    liveState.ashers = [liveBoss];
    liveBoss.x = TURRET_X;
    liveBoss.y = 520;
    liveBoss.pressureCooldownTicks = 500;
    liveBoss.summonCooldownTicks = 1;
    stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(liveBoss.summonedInPhaseCount).toBe(2);
    const periodicSpitter = liveState.ashers.find(
      (a) => !a.isBoss && a.kind === 'ember-spitter' && a.summonerBossId === liveBoss.id,
    );
    expect(periodicSpitter).toBeDefined();
    expect(
      periodicSpitter!.x,
      '[R52-BUG-2] periodic P1 summon (index 1) must flank right at boss.x + 95, clearing x=270 firing axis',
    ).toBeCloseTo(TURRET_X + 95, 5);
    expect(
      Math.abs(periodicSpitter!.x - liveBoss.x),
      '[R52-BUG-2] periodic P1 summon must clear Boss prow radius',
    ).toBeGreaterThanOrEqual(liveBoss.radius + periodicSpitter!.radius);
    expect(
      periodicSpitter!.y,
      '[R52-BUG-2] periodic P1 ranged summon must clamp <= stopY (325), never below stopY as a prow meatshield or Boss V-pinch',
    ).toBeLessThanOrEqual(liveState.world.defenseLineY - (periodicSpitter!.stopRange ?? 0) + 1e-6);

    // 2. Direct spawnTidebringerSummons: verify alternating flanks (+95 / -95 / +95) and guardrail flips
    const directHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };
    const extendedP1Summon = { ...ashenP1Summon, maxTotalSummons: 6 };
    const altState = createSimState(52003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      tideProvider: () => ({
        tide: 20,
        name: '空场单测',
        isBossTide: false,
        intermissionTicks: 0,
        groups: [],
      }),
    });
    const altBoss = spawnAsherFromSpec(altState, makeWardenSpec(20), TURRET_X, [], 240);
    altBoss.entranceComplete = true;

    const spawnedXs: number[] = [];
    for (let idx = 0; idx < 4; idx += 1) {
      altState.ashers = [altBoss];
      altBoss.summonedInPhaseCount = idx;
      const spawned = spawnTidebringerSummons(altState, altBoss, extendedP1Summon, 1, [], directHelpers);
      expect(spawned).toBe(1);
      const escort = altState.ashers.find((a) => !a.isBoss)!;
      spawnedXs.push(escort.x);
      if (idx === 0) {
        expect(escort.x).toBe(TURRET_X);
      } else {
        expect(escort.y).toBeCloseTo(altBoss.y + 6, 5);
      }
    }
    expect(spawnedXs).toEqual([TURRET_X, TURRET_X + 95, TURRET_X - 95, TURRET_X + 95]);

    // Left guardrail hug with even periodic index (preferred -95 clamps inside clearance -> flips to open +95)
    altState.ashers = [altBoss];
    altBoss.x = ROAD_LEFT + altBoss.radius;
    altBoss.summonedInPhaseCount = 2;
    spawnTidebringerSummons(altState, altBoss, extendedP1Summon, 1, [], directHelpers);
    const leftWallEscort = altState.ashers.find((a) => !a.isBoss)!;
    expect(
      leftWallEscort.x,
      '[R52-BUG-2] left-guardrail P1 periodic summon flips to open right flank (+95)',
    ).toBeCloseTo(altBoss.x + 95, 5);
    expect(leftWallEscort.y).toBeCloseTo(altBoss.y + 6, 5);

    // Right guardrail hug with odd periodic index (preferred +95 clamps inside clearance -> flips to open -95)
    altState.ashers = [altBoss];
    altBoss.x = ROAD_RIGHT - altBoss.radius;
    altBoss.summonedInPhaseCount = 1;
    spawnTidebringerSummons(altState, altBoss, extendedP1Summon, 1, [], directHelpers);
    const rightWallEscort = altState.ashers.find((a) => !a.isBoss)!;
    expect(
      rightWallEscort.x,
      '[R52-BUG-2] right-guardrail P1 periodic summon flips to open left flank (-95)',
    ).toBeCloseTo(altBoss.x - 95, 5);
    expect(rightWallEscort.y).toBeCloseTo(altBoss.y + 6, 5);
  });

  it('18. [Commit #78C / R38-10] awards disciplined cease-fire vent-deflect on T20 P1 heat_flare (+8 -> 0 & -8 instant vent bypassing 0.82x thermal_suppression), preserves active-fire +8 tax, resyncs inRedlineZone, sanitizes non-finite inputs, and stays deterministic', () => {
    // 1. Pure helper SSOT + NaN / ±Infinity / negative sanitization
    expect(computeHeatFlareVentCoolAmount(16)).toBe(12);
    expect(computeHeatFlareVentCoolAmount(8)).toBe(8);
    expect(computeHeatFlareVentCoolAmount(4)).toBe(8);
    expect(computeHeatFlareVentCoolAmount(0)).toBe(0);
    expect(computeHeatFlareVentCoolAmount(-16)).toBe(0);
    expect(computeHeatFlareVentCoolAmount(Number.NaN)).toBe(0);
    expect(computeHeatFlareVentCoolAmount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeHeatFlareVentCoolAmount(Number.NEGATIVE_INFINITY)).toBe(0);

    const readyBase = {
      overheated: false,
      shotsFired: 1,
      heat: 25,
      recoil: 0,
      fireCooldown: 0,
    };
    expect(isTurretHeatFlareVentReady(readyBase)).toBe(true);
    expect(isTurretHeatFlareVentReady({ ...readyBase, overheated: true })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, shotsFired: 0 })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, shotsFired: -3 })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, shotsFired: Number.NaN })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, shotsFired: Number.POSITIVE_INFINITY })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, heat: 0 })).toBe(true);
    expect(isTurretHeatFlareVentReady({ ...readyBase, heat: -5 })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, heat: Number.NaN })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, heat: Number.POSITIVE_INFINITY })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, recoil: 0.05 })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, recoil: Number.NaN })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, recoil: Number.NEGATIVE_INFINITY })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, fireCooldown: 0.01 })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, fireCooldown: Number.NaN })).toBe(false);
    expect(isTurretHeatFlareVentReady({ ...readyBase, fireCooldown: Number.POSITIVE_INFINITY })).toBe(false);

    // 2. Real stepSim T20 P1 under 0.82x thermal_suppression:
    //    (a) Releasing fire on a warm barrel vent-deflects +8 flare -> 0 spike + full -8 instant vent (NOT 8 * 0.82!)
    //    (b) Holding fire through detonation -> takes full +8 spike with counterplayBreak: false
    const setupAshencrownP1 = (seed: number, coolRate: number, heatPerShot: number) => {
      const s = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({
          damage: 1,
          fireRate: 5,
          heatPerShot,
          coolRate,
          maxHeat: 100,
        }),
        tideProvider: makeAshencrownSoloTide(),
      });
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const b = findBoss(s);
      b.x = TURRET_X;
      b.y = 320;
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(b.entranceComplete).toBe(true);
      expect(getActiveTidebringerRuleOverride(s)?.kind).toBe('thermal_suppression');
      s.ashers = [b];
      b.summonCooldownTicks = 9999;
      return { state: s, boss: b };
    };

    // (2a) End-to-end cease-fire vent-deflect on warm barrel (inRedlineZone 74 -> 66 exits redline cleanly!)
    {
      const { state, boss } = setupAshencrownP1(78101, 10, 18);
      // Fire 4 shots to organically build warm barrel with shotsFired > 0
      for (let t = 0; t < 45 && state.turret.shotsFired < 4; t += 1) {
        stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      }
      expect(state.turret.shotsFired).toBeGreaterThanOrEqual(4);
      // Pin turret to exact redline heat = 74 and give boss 15 ticks left on heat_flare telegraph
      // while player deliberately releases holdFire (cease-fire cooling window > 0.12s + cooldown)
      state.turret.heat = 74;
      state.turret.inRedlineZone = true;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 15;
      boss.telegraphTotalTicks = 54;

      let heatBeforeTrigger = 0;
      let flareEv: BossAbilityEvent | undefined;
      let adaptedFlareEv: ReturnType<typeof adaptSimEventsToRenderEvents>[number] | undefined;
      for (let t = 0; t < 20 && !flareEv; t += 1) {
        heatBeforeTrigger = state.turret.heat;
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
        flareEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
        );
        if (flareEv) {
          const rEvs = adaptSimEventsToRenderEvents(evs, state);
          adaptedFlareEv = rEvs.find(
            (e) => e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
          );
        }
      }

      expect(flareEv).toBeDefined();
      expect(flareEv?.value).toBe(0);
      expect(flareEv?.counterplayBreak).toBe(true);
      expect(adaptedFlareEv?.type === 'boss_ability' ? adaptedFlareEv.value : -1).toBe(0);
      expect(adaptedFlareEv?.type === 'boss_ability' ? adaptedFlareEv.counterplayBreak : false).toBe(true);
      // Exact passive cooling on trigger tick (0.82x thermal_suppression) + full -8.00 vent bypass!
      const expectedPassiveCool = 10 * 0.82 * FIXED_DT;
      expect(state.turret.heat).toBeCloseTo(heatBeforeTrigger - expectedPassiveCool - 8, 5);
      // Dropped from >70% redline down into ~63% -> inRedlineZone resynced to false on the SAME tick!
      expect(state.turret.inRedlineZone).toBe(false);
    }

    // (2b) End-to-end active-firing through T20 P1 heat_flare -> takes full +8 heat spike (counterplayBreak: false)
    {
      const { state, boss } = setupAshencrownP1(78102, 0, 5);
      state.turret.heat = 40;
      state.turret.fireCooldown = 0;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      const rEvs = adaptSimEventsToRenderEvents(evs, state);
      const adaptedEv = rEvs.find(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(flareEv).toBeDefined();
      expect(flareEv?.value).toBe(8);
      expect(flareEv?.counterplayBreak).toBe(false);
      expect(adaptedEv?.type === 'boss_ability' ? adaptedEv.value : -1).toBe(8);
      expect(adaptedEv?.type === 'boss_ability' ? adaptedEv.counterplayBreak : true).toBe(false);
      // 40 + 5 (shot) + 8 (heat_flare) = 53
      expect(state.turret.heat).toBeCloseTo(53, 5);
    }

    // (2c) Resync inRedlineZone when venting drops heat INTO redline (94 -> 86) AND respects #24 Furnace Overpressure suppression
    {
      const { state, boss } = setupAshencrownP1(78103, 0, 0);
      state.turret.shotsFired = 3;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0;
      state.turret.heat = 94;
      state.turret.inRedlineZone = false;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
      expect(state.turret.heat).toBeCloseTo(86, 5);
      expect(state.turret.inRedlineZone).toBe(true);

      // With #24 Furnace Overpressure armed at Tier 3, redline MUST stay suppressed even inside [70%, 90%]
      getOrCreateExpansionMods(state).hasFurnaceOverpressure = true;
      state.turret.throttleTier = 3;
      state.turret.heat = 94;
      state.turret.inRedlineZone = false;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false, throttleTier: 3 });
      expect(state.turret.heat).toBeCloseTo(86, 5);
      expect(state.turret.inRedlineZone).toBe(false);
    }

    // (2d) [Commit #79B / R39-F1] T20 P1 low-heat cease-fire immunity & strict monotonicity under 0.82x thermal_suppression:
    //      coolRate=20 cools 14.76 over 0.9s (54 ticks): heat0=0 -> 0 <= heat0=10 -> 0 <= heat0=25 -> ~2.24
    {
      const runP1CeaseFire = (initialHeat: number) => {
        const { state, boss } = setupAshencrownP1(79150 + initialHeat, 20, 10);
        state.turret.shotsFired = 3;
        state.turret.heat = initialHeat;
        state.turret.recoil = 0;
        state.turret.fireCooldown = 0;
        boss.telegraphKind = 'heat_flare';
        boss.telegraphTicksLeft = 54;
        boss.telegraphTotalTicks = 54;
        let flareEv: BossAbilityEvent | undefined;
        for (let t = 0; t < 60 && !flareEv; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
          flareEv = evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
          );
        }
        return { endHeat: state.turret.heat, flareEv };
      };
      const c0 = runP1CeaseFire(0);
      const c10 = runP1CeaseFire(10);
      const c25 = runP1CeaseFire(25);
      expect(c0.flareEv?.value).toBe(0);
      expect(c0.flareEv?.counterplayBreak).toBe(true);
      expect(c0.endHeat).toBe(0);
      expect(c10.flareEv?.value).toBe(0);
      expect(c10.flareEv?.counterplayBreak).toBe(true);
      expect(c10.endHeat).toBe(0);
      expect(c25.flareEv?.value).toBe(0);
      expect(c25.flareEv?.counterplayBreak).toBe(true);
      expect(c25.endHeat).toBeCloseTo(25 - 20 * 0.82 * (54 * FIXED_DT) - 8, 4);
      expect(c0.endHeat).toBeLessThanOrEqual(c10.endHeat);
      expect(c10.endHeat).toBeLessThanOrEqual(c25.endHeat);
    }

    // 3. Twin-run + JSON round-trip hashSimState determinism across vent-deflect detonation
    const runTwin = (roundTripMid: boolean): string[] => {
      const { state, boss } = setupAshencrownP1(78104, 12, 14);
      let s = state;
      const hashes: string[] = [];
      for (let t = 0; t < 40; t += 1) {
        const shouldFire = t < 18;
        if (t === 18) {
          const b = findBoss(s);
          b.telegraphKind = 'heat_flare';
          b.telegraphTicksLeft = 14;
          b.telegraphTotalTicks = 54;
        }
        if (roundTripMid && t === 25) {
          s = JSON.parse(JSON.stringify(s)) as SimState;
        }
        stepSim(s, { aimX: boss.x, aimY: boss.y, holdFire: shouldFire });
        hashes.push(hashSimState(s));
      }
      return hashes;
    };

    const twinA = runTwin(false);
    const twinB = runTwin(false);
    const twinRt = runTwin(true);
    expect(twinA).toEqual(twinB);
    expect(twinRt).toEqual(twinA);
  });

  it('19. [Commit #79B / R39-F6] eliminates unshielded T20 P2 ranged_barrage hardness tear and awards phase-gated 3.5% maxHp bare-core HP backfire on interrupt', () => {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const p2 = def.phases[1]!;
    const p3 = def.phases[2]!;
    expect(BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO).toBe(0.035);

    const makeAshencrownP2State = (seed: number, damage = 220) => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 2000,
        turretSpec: makePrecisionTurret({ damage }),
        tideProvider: makeAshencrownSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.x = TURRET_X;
      boss.y = 460;
      boss.formIndex = 2;
      boss.phaseTransitionTicks = 0;
      boss.hp = Math.ceil(boss.maxHp * p2.hpThresholdRatio); // 4752
      boss.shield = Math.round(boss.maxHp * p2.shieldGrantRatio); // 720
      boss.maxShield = boss.shield;
      boss.hardness = p2.armorHardness;
      boss.baseHardness = p2.armorHardness;
      boss.shieldDamageReduction = p2.shieldDamageReduction;
      boss.chargeInterruptThresholdRatio = resolveTidebringerPhaseInterruptThresholdRatio(p2); // 0.03 -> 216
      boss.summonCooldownTicks = 9999;
      boss.pressureCooldownTicks = 9999;
      state.ashers = [boss];
      return { state, boss };
    };

    // 1. Unshielded T20 P2 starting ranged_barrage MUST keep phase hardness (0.38) & shieldDR (0.24)
    //    strictly synchronized with isTidebringerBarrageCoreExposed === false (0 hardness tear!).
    {
      const { state, boss } = makeAshencrownP2State(79601, 50);
      boss.shield = 0;
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.telegraphKind).toBe('ranged_barrage');
      expect(isTidebringerBarrageCoreExposed(boss)).toBe(false);
      expect(boss.hardness, 'unshielded barrage start keeps P2 hardness 0.38').toBeCloseTo(p2.armorHardness, 6);
      expect(boss.shieldDamageReduction, 'unshielded barrage start keeps P2 shieldDR 0.24').toBeCloseTo(
        p2.shieldDamageReduction,
        6,
      );
      // Subsequent telegraph tick keeps exact 0.38 / 0.24
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.telegraphKind).toBe('ranged_barrage');
      expect(boss.hardness).toBeCloseTo(p2.armorHardness, 6);
      expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
    }

    // 2. Mid-telegraph sub-threshold shield shatter (e.g. 5-HP sliver broken by 50 dmg < 216 threshold):
    //    immediately restores hardness=0.38 & shieldDR=0.24 on the EXACT same hit tick AND subsequent telegraph ticks!
    {
      const { state, boss } = makeAshencrownP2State(79602, 50);
      boss.shield = 5;
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.telegraphKind).toBe('ranged_barrage');
      expect(isTidebringerBarrageCoreExposed(boss)).toBe(true);
      expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);

      // Fire 1 shot that shatters the 5-HP sliver without reaching interrupt threshold (50 < 216, 5 < 43.2)
      let hitTickObserved = false;
      for (let t = 0; t < 10 && !hitTickObserved; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
          hitTickObserved = true;
          expect(evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt')).toBe(false);
          expect(boss.shield).toBe(0);
          expect(boss.telegraphKind).toBe('ranged_barrage');
          expect(isTidebringerBarrageCoreExposed(boss)).toBe(false);
          expect(boss.hardness, 'same-tick mid-telegraph shield break restores hardness 0.38').toBeCloseTo(
            p2.armorHardness,
            6,
          );
          expect(boss.shieldDamageReduction, 'same-tick mid-telegraph shield break restores shieldDR 0.24').toBeCloseTo(
            p2.shieldDamageReduction,
            6,
          );
        }
      }
      expect(hitTickObserved).toBe(true);
    }

    // 3. Bare-core HP backfire on unshielded T20 P2 ranged_barrage interrupt:
    //    3.5% maxHp = Math.round(7200 * 0.035) = 252 HP deducted, backfireShieldDamage omitted, counterplayBreak: true!
    {
      const { state, boss } = makeAshencrownP2State(79603, 220);
      boss.shield = 0;
      boss.hp = 4000;
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.telegraphKind).toBe('ranged_barrage');

      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      const expectedBackfireHp = Math.round(boss.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO); // 252
      expect(expectedBackfireHp).toBe(252);
      expect(intrEv).toBeDefined();
      expect(intrEv?.backfireShieldDamage, 'bare-core interrupt MUST omit backfireShieldDamage').toBeUndefined();
      expect(intrEv?.counterplayBreak, 'bare-core HP backfire stamps counterplayBreak: true').toBe(true);
      expect(intrEv?.value).toBe(220 + expectedBackfireHp);
      expect(boss.hp).toBeCloseTo(4000 - 220 - expectedBackfireHp, 5);
      expect(boss.chargeInterruptStaggerTicks).toBe(27);
      expect(boss.hardness).toBeCloseTo(p2.armorHardness, 6);
      expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
    }

    // 4. Phase-gate floor protection (P2 -> P3 threshold ceil(7200 * 0.33) = 2376 -> floor = 2377):
    //    MUST clamp bare-core backfire to 2377 and NEVER skip P2->P3 phase transition!
    {
      const { state, boss } = makeAshencrownP2State(79604, 220);
      const p3Threshold = Math.ceil(boss.maxHp * p3.hpThresholdRatio); // 2376
      boss.shield = 0;
      boss.hp = p3Threshold + 264; // 2640 -> after 220 hit = 2420 (> 2376), 252 backfire clamped to 2377 (actual=43)!
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(intrEv).toBeDefined();
      expect(boss.formIndex, 'phase-gate clamp preserves formIndex=2').toBe(2);
      expect(boss.hp, 'bare-core backfire clamps strictly at P3 threshold + 1').toBe(p3Threshold + 1);
      expect(intrEv?.counterplayBreak).toBe(true);
      expect(intrEv?.value).toBe(220 + 43);

      // Already at floor (hp === 2377): direct interrupt deals 0 HP backfire (never heals, never crosses gate)
      boss.telegraphKind = 'ranged_barrage';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      const directEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 0, 220, directEvs)).toBe(true);
      expect(boss.hp).toBe(p3Threshold + 1);
      const floorEv = directEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
      expect(floorEv?.counterplayBreak).toBeUndefined();
      expect(floorEv?.value).toBe(220);
    }

    // 5. Final-form 1-HP floor protection: never creates a 0-HP stall entity bypassing kill pipeline!
    {
      const { state, boss } = makeAshencrownP2State(79605, 220);
      boss.formIndex = 3; // final phase
      boss.shield = 0;
      boss.hp = 100;
      boss.telegraphKind = 'ranged_barrage';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.chargeInterruptThresholdRatio = 0.03;
      const directEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 0, 350, directEvs)).toBe(true);
      expect(boss.hp, 'final-form bare-core backfire clamps strictly at 1 HP').toBe(1);
    }

    // 6. Mutual exclusion & non-Ashencrown guard:
    //    (a) Shielded Ashencrown P2 takes 30% shield backfire (216) and 0 HP backfire
    {
      const { state, boss } = makeAshencrownP2State(79606, 260);
      boss.hp = 4000;
      boss.shield = boss.maxShield; // 720
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(intrEv?.backfireShieldDamage).toBe(216);
      expect(intrEv?.counterplayBreak).toBeUndefined();
      expect(boss.hp, 'shielded barrage interrupt deals 0 bare-core HP backfire').toBe(4000);
    }

    //    (a2) [Commit #81A / R41-F1 · P1] Same-hit shield shatter interrupt (prevShield > 0 -> shield === 0)
    //         MUST NOT claim 252 HP bare-core backfire (no 5.7x low-dmg cliff, no prevShield=220 jump, fail-closed on NaN)
    {
      // Low-shield break cliff: shield=44 shattered by 47 raw dmg while core-exposed (0.06 shieldDR)
      const { state, boss } = makeAshencrownP2State(79611, 47);
      boss.hp = 4000;
      boss.shield = 44;
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.telegraphKind).toBe('ranged_barrage');
      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(intrEv, 'meaningfulShieldBreak still interrupts barrage').toBeDefined();
      expect(boss.shield).toBe(0);
      expect(intrEv?.backfireShieldDamage, 'direct hit zeroed shield (R16 C2-2)').toBeUndefined();
      expect(intrEv?.counterplayBreak, 'shielded same-hit break MUST NOT set bare-core counterplayBreak').toBeUndefined();
      expect(boss.hp, 'no 252 HP bare-core cliff on same-hit 44-shield break').toBeGreaterThan(3990);

      // Direct unit monotonicity check: prevShield=220 (216->4 vs 220->0) has 0 HP cliff, NaN fail-closed, true prevShield=0 still backfires 252 HP
      const directState = makeAshencrownP2State(79612, 100).state;
      const bCliff = makeAshencrownP2State(79612, 100).boss;
      bCliff.hp = 4000;
      bCliff.shield = 0;
      bCliff.telegraphKind = 'ranged_barrage';
      bCliff.telegraphTicksLeft = 40;
      bCliff.telegraphTotalTicks = 75;
      bCliff.telegraphDamageTaken = 0;
      bCliff.telegraphShieldDamageTaken = 0;
      bCliff.chargeInterruptThresholdRatio = 0.03;
      const evCliff: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(directState, bCliff, 220, 220, evCliff)).toBe(true);
      expect(bCliff.hp, 'prevShield=220->0 same-hit break deals 0 bare-core HP backfire').toBe(4000);
      expect((evCliff[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // NaN prevShield & NaN asher.shield fail-closed (no free 252 HP backfire)
      bCliff.hp = 4000;
      bCliff.shield = 0;
      bCliff.telegraphKind = 'ranged_barrage';
      bCliff.telegraphTicksLeft = 40;
      bCliff.telegraphDamageTaken = 0;
      bCliff.telegraphShieldDamageTaken = 0;
      const evNanPrev: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(directState, bCliff, Number.NaN, 250, evNanPrev)).toBe(true);
      expect(bCliff.hp, 'NaN prevShield fails closed -> 0 bare-core HP backfire').toBe(4000);
      expect((evNanPrev[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      bCliff.hp = 4000;
      bCliff.shield = Number.NaN;
      bCliff.telegraphKind = 'ranged_barrage';
      bCliff.telegraphTicksLeft = 40;
      bCliff.telegraphDamageTaken = 0;
      bCliff.telegraphShieldDamageTaken = 0;
      const evNanCur: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(directState, bCliff, 0, 250, evNanCur)).toBe(true);
      expect(bCliff.hp, 'NaN asher.shield fails closed -> 0 bare-core HP backfire').toBe(4000);
      expect((evNanCur[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // Genuine bare-core hit (prevShield=0, shield=0) still awards 252 HP backfire
      bCliff.hp = 4000;
      bCliff.shield = 0;
      bCliff.telegraphKind = 'ranged_barrage';
      bCliff.telegraphTicksLeft = 40;
      bCliff.telegraphDamageTaken = 0;
      bCliff.telegraphShieldDamageTaken = 0;
      const evBare: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(directState, bCliff, 0, 250, evBare)).toBe(true);
      expect(bCliff.hp, 'true bare-core interrupt still inflicts 252 HP overload backfire').toBe(3748);
      expect((evBare[0] as BossAbilityEvent).counterplayBreak).toBe(true);

      // [Commit #81C / @tide-core R75-P2-1] Sub-0.5 fractional bare-core HP dust (hp = minHpFloor + 0.4 = 2377.4)
      // rounds to 0 net backfire HP -> MUST omit counterplayBreak (mirrors backfireShieldDamage R16 C2-2 rounding)
      bCliff.hp = 2377.4; // P2 minHpFloor = ceil(7200 * 0.33) + 1 = 2377 -> actualBackfireHpDamage = 0.4
      bCliff.shield = 0;
      bCliff.telegraphKind = 'ranged_barrage';
      bCliff.telegraphTicksLeft = 40;
      bCliff.telegraphDamageTaken = 0;
      bCliff.telegraphShieldDamageTaken = 0;
      const evSubHalf: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(directState, bCliff, 0, 220, evSubHalf)).toBe(true);
      expect(bCliff.hp).toBe(2377);
      expect((evSubHalf[0] as BossAbilityEvent).value).toBe(220);
      expect(
        (evSubHalf[0] as BossAbilityEvent).counterplayBreak,
        'sub-0.5 rounded-to-0 HP backfire dust MUST omit counterplayBreak (R75-P2-1)',
      ).toBeUndefined();

      // Control: >= 0.5 net backfire (hp = 2377.6 -> 0.6 rounds to 1) keeps counterplayBreak: true
      bCliff.hp = 2377.6;
      bCliff.shield = 0;
      bCliff.telegraphKind = 'ranged_barrage';
      bCliff.telegraphTicksLeft = 40;
      bCliff.telegraphDamageTaken = 0;
      bCliff.telegraphShieldDamageTaken = 0;
      const evAboveHalf: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(directState, bCliff, 0, 220, evAboveHalf)).toBe(true);
      expect(bCliff.hp).toBe(2377);
      expect((evAboveHalf[0] as BossAbilityEvent).value).toBe(221);
      expect((evAboveHalf[0] as BossAbilityEvent).counterplayBreak).toBe(true);
    }

    //    (b) [R63-C5-1] Veilcaster P3 unshielded ALSO receives 3.5% maxHp bare-core overload (40 HP),
    //        while shielded Veilcaster P3 and non-bare-core Bosses (Ironspine P3) receive ZERO bare-core HP backfire.
    {
      const vState = createSimState(79607, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 2000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: () => ({
          tide: 10,
          name: '灰幕裸核对照组',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(10),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
          ],
        }),
      });
      stepSim(vState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const vBoss = findBoss(vState);
      vBoss.entranceComplete = true;
      vBoss.phase1SummonTriggered = true;
      vBoss.formIndex = 3;
      vBoss.x = TURRET_X;
      vBoss.y = 460;
      vBoss.hp = 350;
      vBoss.maxShield = Math.round(vBoss.maxHp * 0.08);
      vBoss.shield = vBoss.maxShield; // Shielded Veilcaster P3 -> 0 bare-core HP backfire (shield backfire only)
      vBoss.telegraphKind = 'ranged_barrage';
      vBoss.telegraphTicksLeft = 40;
      vBoss.telegraphTotalTicks = 51;
      vBoss.telegraphDamageTaken = 0;
      vBoss.chargeInterruptThresholdRatio = 0.04;
      const vShEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(vState, vBoss, vBoss.shield, 100, vShEvs)).toBe(true);
      expect(vBoss.hp, 'shielded Veilcaster P3 takes 0 bare-core HP backfire').toBe(350);
      expect((vShEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // Unshielded Veilcaster P3 -> 40 HP bare-core overload parity (R63-C5-1)
      vBoss.hp = 350;
      vBoss.shield = 0;
      vBoss.telegraphKind = 'ranged_barrage';
      vBoss.telegraphTicksLeft = 40;
      vBoss.telegraphDamageTaken = 0;
      const vBareEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(vState, vBoss, 0, 100, vBareEvs)).toBe(true);
      expect(vBoss.hp, '[R63-C5-1] unshielded Veilcaster P3 receives 40 HP bare-core overload').toBe(310);
      expect((vBareEvs[0] as BossAbilityEvent).counterplayBreak).toBe(true);

      // Actual non-bare-core Boss (Ironspine P3 unshielded) -> 0 bare-core HP backfire
      const iState = createSimState(79609, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 2000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: () => ({
          tide: 5,
          name: '铁脊非裸核对照组',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(5),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
          ],
        }),
      });
      stepSim(iState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const iBoss = findBoss(iState);
      iBoss.entranceComplete = true;
      iBoss.phase1SummonTriggered = true;
      iBoss.formIndex = 3;
      iBoss.x = TURRET_X;
      iBoss.y = 460;
      iBoss.hp = 160;
      iBoss.shield = 0;
      iBoss.telegraphKind = 'ranged_barrage';
      iBoss.telegraphTicksLeft = 40;
      iBoss.telegraphTotalTicks = 51;
      iBoss.telegraphDamageTaken = 0;
      iBoss.chargeInterruptThresholdRatio = 0.04;
      const iEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(iState, iBoss, 0, 100, iEvs)).toBe(true);
      expect(iBoss.hp, 'non-bare-core Boss (Ironspine P3) receives 0 bare-core HP backfire').toBe(160);
      expect((iEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
    }

    // 7. Twin-run + mid-interrupt JSON round-trip determinism
    const runDeterminism = (roundTrip: boolean): string[] => {
      const { state, boss } = makeAshencrownP2State(79608, 220);
      let s = state;
      boss.shield = 0;
      boss.hp = 4000;
      boss.pressureCooldownTicks = 1;
      const hashes: string[] = [];
      for (let t = 0; t < 35; t += 1) {
        if (roundTrip && t === 3) {
          s = JSON.parse(JSON.stringify(s)) as SimState;
        }
        const curBoss = findBoss(s);
        stepSim(s, { aimX: curBoss.x, aimY: curBoss.y, holdFire: t === 5 });
        hashes.push(hashSimState(s));
      }
      return hashes;
    };
    const hA = runDeterminism(false);
    const hB = runDeterminism(false);
    const hRt = runDeterminism(true);
    expect(hA).toEqual(hB);
    expect(hRt).toEqual(hA);
  });

  it('20. [Commit #82A] applies Coolant-Backwash Chill Pulse snare (78t @ 0.58x) to living non-Boss ashers strictly on heat_flare vent-deflect across T20 P1 / T5 P2 / T15 P2, merges non-weakeningly, guards negative paths, decays cleanly, and stays deterministic', () => {
    // 1. Exported SSOT constants
    expect(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS).toBe(78);
    expect(HEAT_FLARE_VENT_BACKWASH_SNARE_MULT).toBe(0.58);

    const makeUnit = (id: number, overrides: Partial<Asher> = {}): Asher => ({
      id,
      kind: 'ash-dragger',
      name: '拖行灰者',
      archetype: 'crawler',
      x: 160 + (id % 5) * 45,
      y: 260,
      vx: 0,
      vy: 60,
      radius: 12,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      kbResist: 0,
      speed: 60,
      contactDamage: 8,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      ...overrides,
    });

    // 2. Pure helper applyHeatFlareVentBackwashSnare: targeting filters, non-weakening merge, & fail-closed sanitization
    {
      const freshMob = makeUnit(1001);
      const strongerLonger = makeUnit(1002, { snareTicksLeft: 120, snareSpeedMult: 0.45 });
      const strongerShorter = makeUnit(1003, { snareTicksLeft: 30, snareSpeedMult: 0.45 });
      const weakerLonger = makeUnit(1004, { snareTicksLeft: 120, snareSpeedMult: 0.75 });
      const weakerShorter = makeUnit(1005, { snareTicksLeft: 30, snareSpeedMult: 0.75 });
      const staleInactive = makeUnit(1006, { snareTicksLeft: 0, snareSpeedMult: 0.2 });
      const nanTicks = makeUnit(1007, { snareTicksLeft: Number.NaN, snareSpeedMult: 0.2 });
      const negTicks = makeUnit(1008, { snareTicksLeft: -15, snareSpeedMult: 0.2 });
      const infTicks = makeUnit(1009, { snareTicksLeft: Number.POSITIVE_INFINITY, snareSpeedMult: 0.2 });
      const nanMult = makeUnit(1010, { snareTicksLeft: 30, snareSpeedMult: Number.NaN });
      const negMult = makeUnit(1011, { snareTicksLeft: 30, snareSpeedMult: -0.5 });
      const zeroMult = makeUnit(1012, { snareTicksLeft: 30, snareSpeedMult: 0 });
      const hugeMult = makeUnit(1013, { snareTicksLeft: 30, snareSpeedMult: 4.2 });
      const negMultLongTicks = makeUnit(1014, { snareTicksLeft: 120, snareSpeedMult: -0.25 });
      const liveBoss = makeUnit(2001, {
        isBoss: true,
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 1,
      });
      const bossFlagOnly = makeUnit(2002, {
        isBoss: true,
        snareTicksLeft: 12,
        snareSpeedMult: 0.9,
      });
      const tidebringerIdOnly = makeUnit(2003, {
        isBoss: false,
        tidebringerId: 'tidebringer-ironspine',
      });
      const deadZeroHp = makeUnit(3001, { hp: 0 });
      const deadNegHp = makeUnit(3002, { hp: -10, snareTicksLeft: 5, snareSpeedMult: 0.8 });
      const deadNanHp = makeUnit(3003, { hp: Number.NaN });
      // [Commit #83 / R42-F2] Engageability gate: offscreen-staged, HUD-occluded boundary, non-finite y/radius, & barely-engageable
      const offscreenStagedUnit = makeUnit(3004, {
        y: -14,
        radius: 12,
        offscreenStaged: true,
      });
      const hudOccludedBoundary = makeUnit(3005, {
        y: TOP_ENGAGE_Y - 12,
        radius: 12,
      });
      const hudOccludedExistingSnare = makeUnit(3006, {
        y: TOP_ENGAGE_Y - 20,
        radius: 12,
        snareTicksLeft: 10,
        snareSpeedMult: 0.85,
      });
      const nonFiniteY = makeUnit(3007, { y: Number.NaN, radius: 12 });
      const nonFiniteRadius = makeUnit(3008, { y: 260, radius: Number.NaN });
      const barelyEngageable = makeUnit(1015, {
        y: TOP_ENGAGE_Y - 11,
        radius: 12,
      });

      const affected = applyHeatFlareVentBackwashSnare([
        freshMob,
        strongerLonger,
        strongerShorter,
        weakerLonger,
        weakerShorter,
        staleInactive,
        nanTicks,
        negTicks,
        infTicks,
        nanMult,
        negMult,
        zeroMult,
        hugeMult,
        negMultLongTicks,
        barelyEngageable,
        liveBoss,
        bossFlagOnly,
        tidebringerIdOnly,
        deadZeroHp,
        deadNegHp,
        deadNanHp,
        offscreenStagedUnit,
        hudOccludedBoundary,
        hudOccludedExistingSnare,
        nonFiniteY,
        nonFiniteRadius,
      ]);

      expect(affected).toBe(15);
      expect(freshMob.snareTicksLeft).toBe(78);
      expect(freshMob.snareSpeedMult).toBe(0.58);
      expect(strongerLonger.snareTicksLeft).toBe(120);
      expect(strongerLonger.snareSpeedMult).toBe(0.45);
      expect(strongerShorter.snareTicksLeft).toBe(78);
      expect(strongerShorter.snareSpeedMult).toBe(0.45);
      expect(weakerLonger.snareTicksLeft).toBe(120);
      expect(weakerLonger.snareSpeedMult).toBe(0.58);
      expect(weakerShorter.snareTicksLeft).toBe(78);
      expect(weakerShorter.snareSpeedMult).toBe(0.58);
      expect(staleInactive.snareTicksLeft).toBe(78);
      expect(staleInactive.snareSpeedMult).toBe(0.58);
      expect(nanTicks.snareTicksLeft).toBe(78);
      expect(nanTicks.snareSpeedMult).toBe(0.58);
      expect(negTicks.snareTicksLeft).toBe(78);
      expect(negTicks.snareSpeedMult).toBe(0.58);
      expect(infTicks.snareTicksLeft).toBe(78);
      expect(infTicks.snareSpeedMult).toBe(0.58);
      expect(nanMult.snareTicksLeft).toBe(78);
      expect(nanMult.snareSpeedMult).toBe(0.58);
      expect(negMult.snareTicksLeft).toBe(78);
      expect(negMult.snareSpeedMult).toBe(0.58);
      expect(zeroMult.snareTicksLeft).toBe(78);
      expect(zeroMult.snareSpeedMult).toBe(0.58);
      expect(hugeMult.snareTicksLeft).toBe(78);
      expect(hugeMult.snareSpeedMult).toBe(0.58);
      expect(negMultLongTicks.snareTicksLeft).toBe(120);
      expect(negMultLongTicks.snareSpeedMult).toBe(0.58);
      expect(barelyEngageable.snareTicksLeft).toBe(78);
      expect(barelyEngageable.snareSpeedMult).toBe(0.58);

      // Bosses, dead ashers, offscreen-staged, HUD-occluded (y + r <= TOP_ENGAGE_Y), & non-finite y/radius MUST remain strictly untouched
      expect(liveBoss.snareTicksLeft).toBeUndefined();
      expect(liveBoss.snareSpeedMult).toBeUndefined();
      expect(bossFlagOnly.snareTicksLeft).toBe(12);
      expect(bossFlagOnly.snareSpeedMult).toBe(0.9);
      expect(tidebringerIdOnly.snareTicksLeft).toBeUndefined();
      expect(tidebringerIdOnly.snareSpeedMult).toBeUndefined();
      expect(deadZeroHp.snareTicksLeft).toBeUndefined();
      expect(deadZeroHp.snareSpeedMult).toBeUndefined();
      expect(deadNegHp.snareTicksLeft).toBe(5);
      expect(deadNegHp.snareSpeedMult).toBe(0.8);
      expect(deadNanHp.snareTicksLeft).toBeUndefined();
      expect(deadNanHp.snareSpeedMult).toBeUndefined();
      expect(offscreenStagedUnit.snareTicksLeft).toBeUndefined();
      expect(offscreenStagedUnit.snareSpeedMult).toBeUndefined();
      expect(hudOccludedBoundary.snareTicksLeft).toBeUndefined();
      expect(hudOccludedBoundary.snareSpeedMult).toBeUndefined();
      expect(hudOccludedExistingSnare.snareTicksLeft).toBe(10);
      expect(hudOccludedExistingSnare.snareSpeedMult).toBe(0.85);
      expect(nonFiniteY.snareTicksLeft).toBeUndefined();
      expect(nonFiniteY.snareSpeedMult).toBeUndefined();
      expect(nonFiniteRadius.snareTicksLeft).toBeUndefined();
      expect(nonFiniteRadius.snareSpeedMult).toBeUndefined();
    }

    const setupHeatFlareBoss = (
      seed: number,
      tideNumber: 5 | 15 | 20,
      formIndex: 1 | 2,
      turretOverrides: Partial<TurretSpec> = {},
    ) => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({
          damage: 1,
          fireRate: 5,
          heatPerShot: 10,
          coolRate: 0,
          maxHeat: 100,
          ...turretOverrides,
        }),
        tideProvider: (tide) => ({
          tide: tide === 1 ? tideNumber : tide,
          name: `回流缓速单测T${tideNumber}`,
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(tideNumber),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
          ],
        }),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.x = TURRET_X;
      boss.y = 320;
      boss.formIndex = formIndex;
      boss.phaseTransitionTicks = 0;
      boss.summonCooldownTicks = 9999;
      boss.pressureCooldownTicks = 9999;
      state.ashers = [boss];
      return { state, boss };
    };

    const noopCallbacks = {
      applyTurretHeatFlare: () => {},
      applyRangedBarrageDamage: () => {},
      summonHelpers: {
        findBestLateralX: (baseX: number) => baseX,
        minClearanceToAshers: () => 999,
      },
    };

    // 3. Direct stepTidebringerAbilities across T20 P1, T5 P2, and T15 P2:
    //    exact snareTicksLeft === 78 & snareSpeedMult === 0.58 on living non-Boss ashers,
    //    Boss & dead ashers untouched, value: 0 & counterplayBreak: true preserved
    for (const cfg of [
      { tide: 20 as const, form: 1 as const, expectedCool: 8 },
      { tide: 5 as const, form: 2 as const, expectedCool: 12 },
      { tide: 15 as const, form: 2 as const, expectedCool: 12 },
    ]) {
      const { state, boss } = setupHeatFlareBoss(82000 + cfg.tide, cfg.tide, cfg.form);
      const mobFresh = makeUnit(4001, { x: 110, y: 260 });
      const mobTether = makeUnit(4002, {
        x: 430,
        y: 260,
        snareTicksLeft: 120,
        snareSpeedMult: 0.45,
      });
      const mobWeak = makeUnit(4003, {
        x: 110,
        y: 360,
        snareTicksLeft: 30,
        snareSpeedMult: 0.75,
      });
      const mobDead = makeUnit(4004, { x: 430, y: 360, hp: 0 });
      state.ashers.push(mobFresh, mobTether, mobWeak, mobDead);

      state.turret.shotsFired = 3;
      state.turret.heat = 40;
      state.turret.overheated = false;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const evs: SimEvent[] = [];
      stepTidebringerAbilities(state, evs, noopCallbacks);

      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(flareEv, `T${cfg.tide} P${cfg.form} heat_flare trigger event`).toBeDefined();
      expect(flareEv?.value).toBe(0);
      expect(flareEv?.counterplayBreak).toBe(true);
      expect(state.turret.heat).toBeCloseTo(40 - cfg.expectedCool, 5);

      expect(mobFresh.snareTicksLeft, `T${cfg.tide} P${cfg.form} fresh snare ticks`).toBe(78);
      expect(mobFresh.snareSpeedMult, `T${cfg.tide} P${cfg.form} fresh snare mult`).toBe(0.58);
      expect(mobTether.snareTicksLeft).toBe(120);
      expect(mobTether.snareSpeedMult).toBe(0.45);
      expect(mobWeak.snareTicksLeft).toBe(78);
      expect(mobWeak.snareSpeedMult).toBe(0.58);
      expect(mobDead.snareTicksLeft).toBeUndefined();
      expect(mobDead.snareSpeedMult).toBeUndefined();
      expect(boss.snareTicksLeft).toBeUndefined();
      expect(boss.snareSpeedMult).toBeUndefined();
    }

    // 4. Negative controls: heatFlareVentDeflected === false MUST apply ZERO snare to any asher
    const negativeCases: ReadonlyArray<{
      readonly label: string;
      readonly holdFire: boolean;
      readonly prepare: (s: SimState) => void;
    }> = [
      {
        label: 'actively firing (holdFire=true)',
        holdFire: true,
        prepare: (s) => {
          s.turret.shotsFired = 3;
          s.turret.heat = 30;
          s.turret.overheated = false;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0;
        },
      },
      {
        label: 'already overheated',
        holdFire: false,
        prepare: (s) => {
          s.turret.shotsFired = 3;
          s.turret.heat = 80;
          s.turret.overheated = true;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0;
        },
      },
      {
        label: 'unfired barrel (shotsFired === 0)',
        holdFire: false,
        prepare: (s) => {
          s.turret.shotsFired = 0;
          s.turret.heat = 30;
          s.turret.overheated = false;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0;
        },
      },
      {
        label: 'exitedOverheatThisTick on exact detonation tick',
        holdFire: false,
        prepare: (s) => {
          // Overheat cools at overheatCoolRate=30/s -> 0.5/tick; at heat=0.2 it exits overheat on this exact tick!
          s.turret.spec = makePrecisionTurret({
            damage: 1,
            coolRate: 0,
            overheatCoolRate: 30,
            heatPerShot: 10,
          });
          s.turret.shotsFired = 3;
          s.turret.heat = 0.2;
          s.turret.overheated = true;
          s.turret.overheatExtraLockTicks = 0;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0;
        },
      },
    ];

    for (let idx = 0; idx < negativeCases.length; idx += 1) {
      const nc = negativeCases[idx]!;
      const { state, boss } = setupHeatFlareBoss(82100 + idx, 20, 1);
      const mob = makeUnit(5001, { x: 110, y: 260 });
      state.ashers.push(mob);
      nc.prepare(state);
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const evs = stepSim(state, { aimX: 430, aimY: 200, holdFire: nc.holdFire });
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(flareEv, `${nc.label}: heat_flare trigger fires`).toBeDefined();
      expect(flareEv?.counterplayBreak, `${nc.label}: must not vent-deflect`).toBe(false);
      expect(mob.snareTicksLeft, `${nc.label}: non-Boss snareTicksLeft must stay untouched`).toBeUndefined();
      expect(mob.snareSpeedMult, `${nc.label}: non-Boss snareSpeedMult must stay untouched`).toBeUndefined();
      expect(boss.snareTicksLeft, `${nc.label}: Boss snareTicksLeft must stay untouched`).toBeUndefined();
    }

    // 5. Real stepSim movement slowdown, kbResist attenuation, exact 78-tick decay to zero residue, & Boss immunity
    {
      const { state, boss } = setupHeatFlareBoss(82200, 20, 1);
      boss.x = 120;
      boss.y = 220;
      const lightMob = makeUnit(6001, { x: 420, y: 200, speed: 60, vy: 60, kbResist: 0 });
      const heavyMob = makeUnit(6002, { x: 320, y: 200, speed: 60, vy: 60, kbResist: 0.5 });
      state.ashers.push(lightMob, heavyMob);

      state.turret.shotsFired = 4;
      state.turret.heat = 40;
      state.turret.overheated = false;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const bossY0 = boss.y;
      const lightY0 = lightMob.y;
      const heavyY0 = heavyMob.y;

      // Tick 1 of 78: vent-deflect fires in stepTidebringerAbilities -> sets 78t@0.58 -> same-tick movement uses 0.58 & decrements to 77
      const trigEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const trigFlare = trigEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(trigFlare?.value).toBe(0);
      expect(trigFlare?.counterplayBreak).toBe(true);
      expect(boss.snareTicksLeft).toBeUndefined();
      expect(boss.y - bossY0).toBeCloseTo(boss.speed * FIXED_DT, 5);
      expect(lightMob.y - lightY0).toBeCloseTo(60 * 0.58 * FIXED_DT, 5);
      // kbResist=0.5 naturally attenuates raw 0.58 -> 1 - (1 - 0.58) * (1 - 0.5 * 0.5) = 0.685
      expect(heavyMob.y - heavyY0).toBeCloseTo(60 * 0.685 * FIXED_DT, 5);
      expect(lightMob.snareTicksLeft).toBe(77);
      expect(lightMob.snareSpeedMult).toBe(0.58);
      expect(heavyMob.snareTicksLeft).toBe(77);
      expect(heavyMob.snareSpeedMult).toBe(0.58);

      // Next 76 ticks (ticks 2..77): still slowed every tick, ending at snareTicksLeft === 1
      for (let t = 0; t < 76; t += 1) {
        const yBefore = lightMob.y;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(lightMob.y - yBefore).toBeCloseTo(60 * 0.58 * FIXED_DT, 5);
      }
      expect(lightMob.snareTicksLeft).toBe(1);
      expect(lightMob.snareSpeedMult).toBe(0.58);

      // Tick 78 (final snared tick): slowed on this tick, then decays cleanly to snareTicksLeft === 0, snareSpeedMult === 1
      const yBeforeTick78 = lightMob.y;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(lightMob.y - yBeforeTick78).toBeCloseTo(60 * 0.58 * FIXED_DT, 5);
      expect(lightMob.snareTicksLeft).toBe(0);
      expect(lightMob.snareSpeedMult).toBe(1);
      expect(heavyMob.snareTicksLeft).toBe(0);
      expect(heavyMob.snareSpeedMult).toBe(1);

      // Tick 79 (post-decay): full 1.0x speed restored with zero state residue
      const yBeforeTick79 = lightMob.y;
      const heavyBeforeTick79 = heavyMob.y;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(lightMob.y - yBeforeTick79).toBeCloseTo(60 * FIXED_DT, 5);
      expect(heavyMob.y - heavyBeforeTick79).toBeCloseTo(60 * FIXED_DT, 5);
      expect(lightMob.snareTicksLeft).toBe(0);
      expect(lightMob.snareSpeedMult).toBe(1);
    }

    // 5b. [Commit #83 / R42-F2] Real stepSim engageability gate: offscreen-staged & HUD-occluded
    //     non-Boss ashers stay untouched and enter at full 1.0x speed, while barely-engageable
    //     (y + radius === TOP_ENGAGE_Y + 1) & mid-road ashers receive 78t @ 0.58x backwash snare
    {
      const { state, boss } = setupHeatFlareBoss(82250, 20, 1);
      boss.x = 270;
      boss.y = 320;
      const offscreenMob = makeUnit(6101, {
        x: 110,
        y: -14,
        radius: 12,
        speed: 60,
        vy: 60,
        kbResist: 0,
        offscreenStaged: true,
      });
      const hudOccludedMob = makeUnit(6102, {
        x: 190,
        y: TOP_ENGAGE_Y - 12,
        radius: 12,
        speed: 60,
        vy: 60,
        kbResist: 0,
      });
      const barelyEngageableMob = makeUnit(6103, {
        x: 350,
        y: TOP_ENGAGE_Y - 11,
        radius: 12,
        speed: 60,
        vy: 60,
        kbResist: 0,
      });
      const engageableMob = makeUnit(6104, {
        x: 430,
        y: 200,
        radius: 12,
        speed: 60,
        vy: 60,
        kbResist: 0,
      });
      state.ashers.push(offscreenMob, hudOccludedMob, barelyEngageableMob, engageableMob);

      state.turret.shotsFired = 4;
      state.turret.heat = 40;
      state.turret.overheated = false;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const offY0 = offscreenMob.y;
      const hudY0 = hudOccludedMob.y;
      const barelyY0 = barelyEngageableMob.y;
      const engY0 = engageableMob.y;

      const trigEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const trigFlare = trigEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(trigFlare?.counterplayBreak).toBe(true);

      // Offscreen-staged & HUD-occluded ashers MUST remain unsnared and advance at full 1.0x entry speed
      expect(offscreenMob.snareTicksLeft).toBeUndefined();
      expect(offscreenMob.snareSpeedMult).toBeUndefined();
      expect(offscreenMob.y - offY0).toBeCloseTo(60 * FIXED_DT, 5);
      expect(hudOccludedMob.snareTicksLeft).toBeUndefined();
      expect(hudOccludedMob.snareSpeedMult).toBeUndefined();
      expect(hudOccludedMob.y - hudY0).toBeCloseTo(60 * FIXED_DT, 5);

      // Barely-engageable (y + radius === TOP_ENGAGE_Y + 1) & mid-road ashers get 78t @ 0.58x (77 left after 1st slowed tick)
      expect(barelyEngageableMob.snareTicksLeft).toBe(77);
      expect(barelyEngageableMob.snareSpeedMult).toBe(0.58);
      expect(barelyEngageableMob.y - barelyY0).toBeCloseTo(60 * 0.58 * FIXED_DT, 5);
      expect(engageableMob.snareTicksLeft).toBe(77);
      expect(engageableMob.snareSpeedMult).toBe(0.58);
      expect(engageableMob.y - engY0).toBeCloseTo(60 * 0.58 * FIXED_DT, 5);

      // Next tick: offscreen & HUD-occluded units continue at 1.0x while snared units stay at 0.58x
      const offY1 = offscreenMob.y;
      const hudY1 = hudOccludedMob.y;
      const engY1 = engageableMob.y;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(offscreenMob.snareTicksLeft).toBeUndefined();
      expect(hudOccludedMob.snareTicksLeft).toBeUndefined();
      expect(offscreenMob.y - offY1).toBeCloseTo(60 * FIXED_DT, 5);
      expect(hudOccludedMob.y - hudY1).toBeCloseTo(60 * FIXED_DT, 5);
      expect(engageableMob.y - engY1).toBeCloseTo(60 * 0.58 * FIXED_DT, 5);
    }

    // 6. Twin-run + mid-snare JSON round-trip bit-identical determinism
    const runBackwashDeterminism = (roundTrip: boolean): string[] => {
      const { state, boss } = setupHeatFlareBoss(82300, 20, 1, { coolRate: 12, heatPerShot: 14 });
      let s = state;
      s.ashers.push(
        makeUnit(7001, { x: 115, y: 200, speed: 55, vy: 55, kbResist: 0 }),
        makeUnit(7002, { x: 425, y: 210, speed: 65, vy: 65, kbResist: 0.4, snareTicksLeft: 100, snareSpeedMult: 0.5 }),
        makeUnit(7003, { x: 165, y: 230, speed: 70, vy: 70, kbResist: 0.2, snareTicksLeft: 20, snareSpeedMult: 0.8 }),
      );
      const hashes: string[] = [];
      for (let t = 0; t < 110; t += 1) {
        const shouldFire = t < 10;
        if (t === 10) {
          const b = findBoss(s);
          b.telegraphKind = 'heat_flare';
          b.telegraphTicksLeft = 14;
          b.telegraphTotalTicks = 54;
        }
        if (roundTrip && t === 40) {
          s = JSON.parse(JSON.stringify(s)) as SimState;
        }
        stepSim(s, { aimX: boss.x, aimY: boss.y, holdFire: shouldFire });
        hashes.push(hashSimState(s));
      }
      return hashes;
    };

    const detA = runBackwashDeterminism(false);
    const detB = runBackwashDeterminism(false);
    const detRt = runBackwashDeterminism(true);
    expect(detA).toEqual(detB);
    expect(detRt).toEqual(detA);
  });

  it('21. [AUD-B2-1 / Q-AUD-5] keeps surgeKnockbackResist across final lunge_surge tick for strong-snare parity (<1e-4px), restores phase.knockbackResist by tick end with zero tick+1 KB leak, and preserves phase-transition kbResist', () => {
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine']!;
    const p3 = ironDef.phases[2]!;
    expect(p3.pressure?.kind).toBe('lunge_surge');
    const pressure = p3.pressure!;
    if (pressure.kind !== 'lunge_surge') {
      throw new Error('Expected T5 Ironspine P3 lunge_surge');
    }
    expect(p3.knockbackResist).toBe(0.75);
    expect(pressure.surgeKnockbackResist).toBe(0.95);

    const surgeTicks = Math.round(pressure.durationSec * TICK_RATE);
    expect(surgeTicks).toBe(66);

    const snareRawMult = 0.35;
    // [Core Slice K / R62-C2-1] Active surge body ticks floor slow multiplier at >= 0.90; final tick restores unfloored phase.knockbackResist
    const expectedSurgeSnareMult = Math.max(
      0.9,
      1 - (1 - snareRawMult) * (1 - 0.5 * pressure.surgeKnockbackResist),
    );
    const expectedPhaseSnareMult = 1 - (1 - snareRawMult) * (1 - 0.5 * p3.knockbackResist);
    const expectedSurgeStepPx = p3.speed * pressure.speedMultiplier * expectedSurgeSnareMult * FIXED_DT;
    const expectedPhaseStepPx = p3.speed * expectedPhaseSnareMult * FIXED_DT;

    // 1. T5 Ironspine P3 full 66-tick strong-snare surge parity + exact end-of-tick kbResist restore
    const state = createSimState(83501, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: turretDefToSimSpec(TURRET_BY_ID.ridgebreaker),
      tideProvider: () => ({
        tide: 5,
        name: '铁脊最终冲刺强减速校验',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [],
      }),
    });
    state.tideState.pendingSpawns = [];
    state.tideState.totalToSpawn = 1;
    state.tideState.spawnedCount = 1;

    const startY = 300;
    const boss = spawnAsherFromSpec(state, makeWardenSpec(5), TURRET_X, [], startY);
    boss.formIndex = 3;
    boss.hp = 168;
    boss.shield = 0;
    boss.maxShield = 78;
    boss.shieldDamageReduction = p3.shieldDamageReduction;
    boss.hardness = p3.armorHardness;
    boss.baseHardness = p3.armorHardness;
    boss.speed = p3.speed;
    boss.kbResist = p3.knockbackResist;
    boss.stopRange = 0;
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.phaseTransitionTicks = 0;
    boss.chargeInterruptStaggerTicks = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 10;
    boss.telegraphTotalTicks = Math.round(pressure.telegraphSec * TICK_RATE);
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    boss.surgeTicksLeft = 0;
    boss.pressureCooldownTicks = 270;
    boss.snareTicksLeft = 200;
    boss.snareSpeedMult = snareRawMult;

    const idleInput = { aimX: TURRET_X, aimY: 100, holdFire: false, throttleTier: 0 as const };
    let triggered = false;
    let surgeTickCount = 0;
    let finalTickDeltaY = 0;

    for (let t = 0; t < 100; t += 1) {
      const yBefore = boss.y;
      const prevSurge = boss.surgeTicksLeft ?? 0;
      const prevTele = boss.telegraphKind;
      const evs = stepSim(state, idleInput);
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'lunge_surge' &&
            e.phase === 'trigger',
        )
      ) {
        triggered = true;
      }
      if (triggered) {
        surgeTickCount += 1;
        const stepDy = boss.y - yBefore;
        if ((boss.surgeTicksLeft ?? 0) > 0) {
          expect(boss.kbResist).toBeCloseTo(pressure.surgeKnockbackResist, 6);
          expect(stepDy).toBeCloseTo(expectedSurgeStepPx, 6);
        } else if (prevSurge > 0 || (prevTele === 'lunge_surge' && boss.telegraphKind === null)) {
          finalTickDeltaY = stepDy;
          break;
        }
      }
    }

    expect(triggered).toBe(true);
    expect(surgeTickCount).toBe(surgeTicks);
    // On main ([R83-D3 / R59-C2-1 R2]), final surge tick restores phase.knockbackResist immediately so movement uses phase snare mult
    const expectedFinalSurgeStepPx = p3.speed * pressure.speedMultiplier * expectedPhaseSnareMult * FIXED_DT;
    expect(
      Math.abs(finalTickDeltaY - expectedFinalSurgeStepPx),
      `final surge tick dy=${finalTickDeltaY.toFixed(6)} vs expected=${expectedFinalSurgeStepPx.toFixed(6)}`,
    ).toBeLessThan(1e-4);
    const expectedTerminusY = startY + (surgeTicks - 1) * expectedSurgeStepPx + expectedFinalSurgeStepPx;
    expect(
      Math.abs(boss.y - expectedTerminusY),
      `total terminus y=${boss.y.toFixed(6)} vs expected=${expectedTerminusY.toFixed(6)}`,
    ).toBeLessThan(1e-4);
    // By the end of tick 66, kbResist MUST already be restored to phase.knockbackResist (0.75)
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.kbResist).toBe(p3.knockbackResist);

    // 2. Tick 67 (immediately following final surge tick): pre-movement knockback & movement both honor 0.75 (ZERO 1-tick resist leak)
    const yBeforeTick67 = boss.y;
    stepSim(state, idleInput);
    expect(boss.kbResist).toBe(p3.knockbackResist);
    expect(Math.abs(boss.y - yBeforeTick67 - expectedPhaseStepPx)).toBeLessThan(1e-4);

    // Verify overheat_blast knockback on the immediate tick AFTER final surge tick uses 0.75 (not 0.95)
    const kbState = createSimState(83502, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'overheat-probe',
        fireRate: 10,
        damage: 1,
        maxHeat: 10,
        heatPerShot: 20,
        coolRate: 0,
      },
      tideProvider: () => ({
        tide: 5,
        name: '冲刺末帧后首帧击退校验',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [],
      }),
    });
    expect(applyUpgradeCard(kbState, 'chassis-overheat-blast')).toBe(true);
    kbState.tideState.pendingSpawns = [];
    kbState.tideState.totalToSpawn = 1;
    kbState.tideState.spawnedCount = 1;
    const kbBoss = spawnAsherFromSpec(kbState, makeWardenSpec(5), HIGHWAY_LANES[0]!, [], 700);
    kbBoss.formIndex = 3;
    kbBoss.hp = 500;
    kbBoss.maxHp = 500;
    kbBoss.shield = 120;
    kbBoss.maxShield = 120;
    kbBoss.speed = p3.speed;
    kbBoss.kbResist = pressure.surgeKnockbackResist;
    kbBoss.entranceComplete = true;
    kbBoss.phase1SummonTriggered = true;
    kbBoss.surgeTicksLeft = 1; // Final surge tick!
    kbBoss.pressureCooldownTicks = 0;
    kbState.turret.heat = 0;
    kbState.turret.overheated = false;
    kbState.turret.fireCooldown = 0;

    // Step final surge tick (tick 66): surge completes, kbResist restored to 0.75 by end of tick
    stepSim(kbState, { aimX: HIGHWAY_LANES[4]!, aimY: 200, holdFire: false });
    expect(kbBoss.surgeTicksLeft).toBe(0);
    expect(kbBoss.kbResist).toBe(p3.knockbackResist);

    // Next tick (tick 67): trigger overheat_blast BEFORE stepAshersAndBreaches -> push MUST honor kbResist=0.75 (46.875px), NOT 0.95 (9.375px)!
    const yBeforePostSurgeBlast = kbBoss.y;
    const blastEvs = stepSim(kbState, { aimX: HIGHWAY_LANES[4]!, aimY: 200, holdFire: true });
    expect(blastEvs.some((e) => e.type === 'overheat_blast')).toBe(true);
    // Expected push = overheatBlastKnockback (250) * 0.75 * (1 - 0.75) = 46.875px upward minus 1 tick normal speed (48 / 60 = 0.8px) = 46.075px
    const expectedNetPushUp =
      kbState.cardMods.overheatBlastKnockback * 0.75 * (1 - p3.knockbackResist) - p3.speed / 60;
    const netPushUp = yBeforePostSurgeBlast - kbBoss.y;
    expect(netPushUp).toBeCloseTo(expectedNetPushUp, 4);

    // 3. Phase transition triggered during the final surge tick (via thorns/counter-salvo on wall slam) MUST NOT clobber next phase kbResist
    const ptState = createSimState(83503, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: () => ({
        tide: 15,
        name: '冲刺末帧转阶段抗性保护校验',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [],
      }),
    });
    ptState.tideState.pendingSpawns = [];
    ptState.tideState.totalToSpawn = 1;
    ptState.tideState.spawnedCount = 1;
    ptState.cardMods.counterSalvoCooldownTicks = 0;
    ptState.cardMods.counterSalvoCooldownSec = 0;
    ptState.cardMods.counterSalvoShots = 1;
    ptState.cardMods.counterSalvoDamageMult = 20;

    const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang']!;
    const bfP1 = bfDef.phases[0]!;
    const bfP2 = bfDef.phases[1]!;
    expect(bfP1.pressure?.kind).toBe('lunge_surge');
    expect(bfP1.knockbackResist).not.toBe(bfP2.knockbackResist);
    const bfBoss = spawnAsherFromSpec(ptState, makeWardenSpec(15), TURRET_X, [], ptState.world.defenseLineY - 0.5);
    bfBoss.formIndex = 1;
    bfBoss.hp = Math.ceil(bfBoss.maxHp * bfP2.hpThresholdRatio) + 1;
    bfBoss.shield = 0;
    bfBoss.speed = bfP1.speed;
    bfBoss.kbResist = bfP1.pressure?.kind === 'lunge_surge' ? bfP1.pressure.surgeKnockbackResist : bfP1.knockbackResist;
    bfBoss.entranceComplete = true;
    bfBoss.phase1SummonTriggered = true;
    bfBoss.surgeTicksLeft = 1; // Final P1 surge tick slams wall -> counter-salvo pushes HP across P2 threshold!
    bfBoss.meleeAttackCooldownTicks = 1;

    const ptEvs = stepSim(ptState, idleInput);
    const phaseEv = ptEvs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
    expect(phaseEv?.fromForm).toBe(1);
    expect(phaseEv?.toForm).toBe(2);
    expect(bfBoss.formIndex).toBe(2);
    expect(bfBoss.kbResist).toBeCloseTo(bfP2.knockbackResist, 6);
  });

  it('22. [AUD-B2-2 / Q-AUD-3] gates applyHeatFlareVentBackwashSnare against offscreenStaged ashers and same-tick newborn split offspring while snaring older offspring', () => {
    const makeUnit = (id: number, overrides: Partial<Asher> = {}): Asher => ({
      id,
      kind: 'fission-mite',
      name: '裂变尘虫',
      archetype: 'crawler',
      x: 160 + (id % 5) * 45,
      y: 300,
      vx: 0,
      vy: 60,
      radius: 12,
      hp: 200,
      maxHp: 200,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      kbResist: 0,
      speed: 60,
      contactDamage: 8,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      snareTicksLeft: 0,
      snareSpeedMult: 1,
      ...overrides,
    });

    // 1. Pure helper direct contract with currentTick
    {
      const T = 500;
      const newbornChild = makeUnit(83101, {
        isOffspring: true,
        offspringSpawnTick: T,
        y: 300,
        radius: 12,
      });
      const futureChild = makeUnit(83102, {
        isOffspring: true,
        offspringSpawnTick: T + 1,
        y: 300,
        radius: 12,
      });
      const stagedMidRoad = makeUnit(83103, {
        offscreenStaged: true,
        y: 300,
        radius: 12,
      });
      const olderOffspring = makeUnit(83104, {
        isOffspring: true,
        offspringSpawnTick: T - 1,
        y: 300,
        radius: 12,
      });

      const affected = applyHeatFlareVentBackwashSnare(
        [newbornChild, futureChild, stagedMidRoad, olderOffspring],
        T,
      );
      expect(affected).toBe(1);
      expect(newbornChild.snareTicksLeft).toBe(0);
      expect(newbornChild.snareSpeedMult).toBe(1);
      expect(futureChild.snareTicksLeft).toBe(0);
      expect(futureChild.snareSpeedMult).toBe(1);
      expect(stagedMidRoad.snareTicksLeft).toBe(0);
      expect(stagedMidRoad.snareSpeedMult).toBe(1);
      expect(olderOffspring.snareTicksLeft).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS);
      expect(olderOffspring.snareSpeedMult).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_MULT);

      // Even without currentTick, offscreenStaged=true at y=300 MUST still be skipped
      const stagedNoTick = makeUnit(83105, { offscreenStaged: true, y: 300, radius: 12 });
      expect(applyHeatFlareVentBackwashSnare([stagedNoTick])).toBe(0);
      expect(stagedNoTick.snareTicksLeft).toBe(0);
    }

    // 2. Real stepSim heat_flare vent-deflect on tick T
    {
      const state = createSimState(83301, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          id: 'vent-probe',
          maxHeat: 100,
          heatPerShot: 10,
          coolRate: 0,
        },
        tideProvider: makeAshencrownSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.x = TURRET_X;
      boss.y = 320;
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.phaseTransitionTicks = 0;
      boss.chargeInterruptStaggerTicks = 0;
      boss.summonCooldownTicks = 9999;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      state.ashers = [boss];

      const triggerTick = state.tick + 1;
      const newborn = makeUnit(83201, {
        x: 130,
        y: 300,
        radius: 12,
        isOffspring: true,
        offspringSpawnTick: triggerTick,
      });
      const staged = makeUnit(83202, {
        x: 200,
        y: 300,
        radius: 12,
        offscreenStaged: true,
      });
      const older = makeUnit(83203, {
        x: 410,
        y: 300,
        radius: 12,
        isOffspring: true,
        offspringSpawnTick: triggerTick - 1,
      });
      state.ashers.push(newborn, staged, older);

      state.turret.shotsFired = 4;
      state.turret.heat = 40;
      state.turret.overheated = false;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0;

      const newbornY0 = newborn.y;
      const stagedY0 = staged.y;
      const olderY0 = older.y;

      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.tick).toBe(triggerTick);
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(flareEv?.counterplayBreak).toBe(true);

      // (a) Newborn split offspring & (b) offscreenStaged asher MUST stay untouched (snareTicksLeft === 0, 1.0x speed)
      expect(newborn.snareTicksLeft).toBe(0);
      expect(newborn.snareSpeedMult).toBe(1);
      expect(newborn.y - newbornY0).toBeCloseTo(60 * FIXED_DT, 5);

      expect(staged.snareTicksLeft).toBe(0);
      expect(staged.snareSpeedMult).toBe(1);
      expect(staged.y - stagedY0).toBeCloseTo(60 * FIXED_DT, 5);

      // (c) Older offspring IS snared (78t -> 77 left after 1st slowed tick @ 0.58x)
      expect(older.snareTicksLeft).toBeGreaterThan(0);
      expect(older.snareTicksLeft).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS - 1);
      expect(older.snareSpeedMult).toBe(HEAT_FLARE_VENT_BACKWASH_SNARE_MULT);
      expect(older.y - olderY0).toBeCloseTo(60 * HEAT_FLARE_VENT_BACKWASH_SNARE_MULT * FIXED_DT, 5);
    }
  });

  it('[R12-AUD-2 & R12-AUD-4] guards NaN hp, +Infinity/NaN Boss timers, and chargeInterrupt NaN radius/y/stagger cleanly', () => {
    const noopCallbacks = {
      applyTurretHeatFlare: () => {},
      applyRangedBarrageDamage: () => {},
      summonHelpers: {
        findBestLateralX: (baseX: number) => baseX,
        minClearanceToAshers: () => 999,
      },
    };

    // 1) [R12-AUD-2] NaN boss.hp must NOT retain Tide 20 Law 1 ruleOverride or execute stepTidebringerAbilities
    const nanHpState = createSimState(84201, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(nanHpState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const nanBoss = findBoss(nanHpState);
    nanBoss.x = TURRET_X;
    nanBoss.y = 320;
    nanBoss.entranceComplete = true;
    nanBoss.phase1SummonTriggered = true;
    nanBoss.formIndex = 1;
    nanBoss.hp = Number.NaN;
    nanBoss.pressureCooldownTicks = 1;
    nanBoss.summonCooldownTicks = 1;
    expect(
      getActiveTidebringerRuleOverride(nanHpState),
      '[R12-AUD-2] Boss with hp=NaN must not keep Tide 20 ruleOverride active',
    ).toBeNull();
    const nanHpEvs: SimEvent[] = [];
    stepTidebringerAbilities(nanHpState, nanHpEvs, noopCallbacks);
    expect(
      nanHpEvs.length,
      '[R12-AUD-2] Boss with hp=NaN must emit 0 ability/summon events in stepTidebringerAbilities',
    ).toBe(0);

    // 2) [R12-AUD-2] +Infinity surgeTicksLeft on Ashencrown P3 must fail closed immediately (0 surge, base kbResist)
    const infSurgeState = createSimState(84202, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(infSurgeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const surgeBoss = findBoss(infSurgeState);
    const p3Def = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!.phases[2]!;
    surgeBoss.x = TURRET_X;
    surgeBoss.y = 320;
    surgeBoss.entranceComplete = true;
    surgeBoss.phase1SummonTriggered = true;
    surgeBoss.formIndex = 3;
    surgeBoss.phaseTransitionTicks = 0;
    surgeBoss.chargeInterruptStaggerTicks = 0;
    surgeBoss.summonCooldownTicks = Number.POSITIVE_INFINITY;
    surgeBoss.surgeTicksLeft = Number.POSITIVE_INFINITY;
    surgeBoss.kbResist = 0.95;
    stepTidebringerAbilities(infSurgeState, [], noopCallbacks);
    expect(
      surgeBoss.surgeTicksLeft,
      '[R12-AUD-2] +Infinity surgeTicksLeft must fail closed to 0 (no permanent lunge_surge)',
    ).toBe(0);
    expect(
      surgeBoss.kbResist,
      '[R12-AUD-2] +Infinity surgeTicksLeft must restore phase base knockbackResist immediately',
    ).toBeCloseTo(p3Def.knockbackResist, 5);
    expect(
      Number.isFinite(surgeBoss.summonCooldownTicks),
      '[R12-AUD-2] +Infinity summonCooldownTicks must sanitize to finite',
    ).toBe(true);

    // 3) [R12-AUD-2] NaN / +Infinity telegraphTicksLeft & pressureCooldownTicks must never freeze permanently
    surgeBoss.formIndex = 1;
    surgeBoss.telegraphKind = 'heat_flare';
    surgeBoss.telegraphTicksLeft = Number.NaN;
    stepTidebringerAbilities(infSurgeState, [], noopCallbacks);
    expect(
      Number.isFinite(surgeBoss.telegraphTicksLeft),
      '[R12-AUD-2] NaN telegraphTicksLeft must clear/trigger instead of freezing telegraph forever',
    ).toBe(true);
    expect(surgeBoss.telegraphKind).toBeNull();

    surgeBoss.telegraphKind = null;
    surgeBoss.pressureCooldownTicks = Number.POSITIVE_INFINITY;
    stepTidebringerAbilities(infSurgeState, [], noopCallbacks);
    expect(
      Number.isFinite(surgeBoss.pressureCooldownTicks),
      '[R12-AUD-2] +Infinity pressureCooldownTicks must sanitize to finite',
    ).toBe(true);

    // 4) [R12-AUD-4] maybeTriggerTidebringerChargeInterrupt guards NaN radius, NaN y, and NaN fallback stagger
    const ciState = createSimState(84203, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(ciState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const ciBoss = findBoss(ciState);
    ciBoss.x = TURRET_X;
    ciBoss.y = 420;
    ciBoss.entranceComplete = true;
    ciBoss.formIndex = 3;
    ciBoss.phaseTransitionTicks = 0;
    ciBoss.chargeInterruptPushbackPx = undefined;
    ciBoss.radius = Number.NaN;
    ciBoss.telegraphKind = 'lunge_surge';
    ciBoss.telegraphTicksLeft = 20;
    ciBoss.telegraphTotalTicks = 40;
    ciBoss.telegraphDamageTaken = 0;
    const triggered1 = maybeTriggerTidebringerChargeInterrupt(ciState, ciBoss, ciBoss.shield, 5000, []);
    expect(triggered1).toBe(true);
    expect(
      Number.isFinite(ciBoss.y) && ciBoss.y < 420,
      '[R12-AUD-4] NaN boss.radius during charge_interrupt must not poison valid finite boss.y',
    ).toBe(true);

    // NaN boss.y self-heals to finite minBossY via getBossEngageY(asher) during pushback (main behavior)
    ciBoss.y = Number.NaN;
    ciBoss.radius = 40;
    ciBoss.telegraphKind = 'lunge_surge';
    ciBoss.telegraphTicksLeft = 20;
    ciBoss.telegraphTotalTicks = 40;
    ciBoss.telegraphDamageTaken = 0;
    let pushbackCalls = 0;
    const triggered2 = maybeTriggerTidebringerChargeInterrupt(ciState, ciBoss, ciBoss.shield, 5000, [], () => {
      pushbackCalls += 1;
    });
    expect(triggered2).toBe(true);
    expect(Number.isFinite(ciBoss.y), '[R12-AUD-4] NaN boss.y self-heals to finite minBossY').toBe(true);
    expect(pushbackCalls).toBe(1);

    // Fallback (no phaseCi) with NaN chargeInterruptStaggerTicks must yield finite DEFAULT_INTERRUPT_STAGGER_TICKS
    ciBoss.tidebringerId = undefined;
    ciBoss.y = 400;
    ciBoss.maxHp = 1000;
    ciBoss.chargeInterruptThresholdRatio = 0.01;
    ciBoss.chargeInterruptStaggerTicks = Number.NaN;
    ciBoss.telegraphKind = 'ranged_barrage';
    ciBoss.telegraphTicksLeft = 20;
    ciBoss.telegraphTotalTicks = 40;
    ciBoss.telegraphDamageTaken = 0;
    const triggered3 = maybeTriggerTidebringerChargeInterrupt(ciState, ciBoss, 0, 200, []);
    expect(triggered3).toBe(true);
    expect(
      ciBoss.chargeInterruptStaggerTicks,
      '[R12-AUD-4] NaN fallback chargeInterruptStaggerTicks must sanitize to DEFAULT_INTERRUPT_STAGGER_TICKS',
    ).toBe(DEFAULT_INTERRUPT_STAGGER_TICKS);

    // Ironspine P1 shield-shatter path with NaN radius must keep valid boss.y finite
    ciBoss.tidebringerId = 'tidebringer-ironspine';
    ciBoss.formIndex = 1;
    ciBoss.y = 420;
    ciBoss.radius = Number.NaN;
    ciBoss.telegraphKind = null;
    ciBoss.telegraphTicksLeft = 0;
    ciBoss.maxShield = 100;
    ciBoss.shield = 0;
    ciBoss.telegraphShieldDamageTaken = 0;
    const triggered4 = maybeTriggerTidebringerChargeInterrupt(ciState, ciBoss, 100, 100, []);
    expect(triggered4).toBe(true);
    expect(
      Number.isFinite(ciBoss.y) && ciBoss.y < 420,
      '[R12-AUD-4] Ironspine P1 shatter with NaN radius must not poison finite boss.y',
    ).toBe(true);
  });

  it('[R14-AUD-4] adaptSimStateToRenderSnapshot keeps telegraphProgress & bossWarningProgress finite when tick counters are NaN', () => {
    const s = createSimState(84301, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: makeAshencrownSoloTide(),
    });
    stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(s);
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTotalTicks = 60;
    boss.telegraphTicksLeft = Number.NaN;
    s.tideState.bossWarningName = '终烬执潮者';
    s.tideState.bossWarningTicksLeft = Number.NaN;

    const snap = adaptSimStateToRenderSnapshot(s);
    expect(
      Number.isFinite(snap.bossWarningProgress) && snap.bossWarningProgress === 0,
      '[R14-AUD-4] NaN bossWarningTicksLeft must produce finite bossWarningProgress=0',
    ).toBe(true);
    const bossSnap = snap.enemies.find((e) => e.isBoss);
    expect(bossSnap).toBeDefined();
    expect(
      Number.isFinite(bossSnap!.telegraphProgress) && bossSnap!.telegraphProgress === 0,
      '[R14-AUD-4] NaN telegraphTicksLeft must produce finite telegraphProgress=0',
    ).toBe(true);

    s.tideState.bossWarningName = '';
    s.tideState.bossWarningTicksLeft = Number.POSITIVE_INFINITY;
    const infWarnSnap = adaptSimStateToRenderSnapshot(s);
    expect(infWarnSnap.bossWarningActive, '[R14-AUD-4] +Infinity bossWarningTicksLeft with empty name must stay inactive').toBe(
      false,
    );
    expect(infWarnSnap.bossWarningProgress).toBe(0);
  });

  it('verifies Ashencrown P3 lunge_surge telegraph (1.25s / 75 ticks, 4.5% interrupt threshold) registers cinderlob mortar interrupt damage inside the window', () => {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const p3 = def.phases[2]!;
    expect(p3.pressure?.kind).toBe('lunge_surge');
    if (p3.pressure?.kind === 'lunge_surge') {
      expect(p3.pressure.telegraphSec).toBe(1.25);
      expect(Math.round(p3.pressure.telegraphSec * TICK_RATE)).toBe(75);
      expect(p3.pressure.intervalSec).toBe(6.2);
      expect(p3.pressure.durationSec).toBe(1.0);
    }
    expect(p3.chargeInterrupt?.damageThresholdRatio).toBe(0.045);

    // Real 60Hz cinderlob (0.50s fuse = 30 ticks, zero crit, zero spread) fighting Ashencrown P3 in Redline + Law 3:
    // Shot 1 fires at tick 0 -> detonates at tick 30 inside the 75-tick telegraph window, registering interrupt damage.
    const cinderDef = TURRET_BY_ID.cinderlob;
    const baseCinderSpec = turretDefToSimSpec(cinderDef);
    const state = createSimState(20261210, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      baseArmorShred: cinderDef.stats.armorShred,
      turretSpec: {
        ...baseCinderSpec,
        critChance: 0,
        spreadRad: 0,
        heatPerShot: 0,
        coolRate: 0,
      },
      tideProvider: makeAshencrownSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 380;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    state.ashers = [boss];
    boss.shield = 0;
    boss.pressureCooldownTicks = 500;
    boss.summonCooldownTicks = 500;

    // Transition P1 -> P2 -> P3 cleanly via precision damage bursts, then restore cinderlob spec
    state.turret.spec = makePrecisionTurret({ damage: 15_000, heatPerShot: 0 });
    for (let t = 0; t < 15 && boss.formIndex < 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    for (let t = 0; t < 40; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    state.ashers = [boss];
    boss.shield = 0;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && boss.formIndex < 3; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(3);
    for (let t = 0; t < 40; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    state.ashers = [boss];
    boss.shield = 0;
    boss.summonCooldownTicks = 500;
    boss.pressureCooldownTicks = 1;

    // Restore cinderlob spec in Redline (heat = 75 -> 1.45 * 1.50 = 2.175x with Law 3)
    state.turret.spec = {
      ...baseCinderSpec,
      critChance: 0,
      spreadRad: 0,
      heatPerShot: 0,
      coolRate: 0,
    };
    state.turret.heat = 75;
    state.turret.overheated = false;
    state.turret.fireCooldown = 0;
    state.burnZones = [];

    // Trigger P3 lunge_surge telegraph (1.25s = 75 ticks per #90B-R62 R2)
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    expect(boss.telegraphKind).toBe('lunge_surge');
    expect(boss.telegraphTotalTicks).toBe(75);

    // Fire cinderlob at Tier 3 during the 75-tick window -> Shot 1 mortar lands at tick 30 and registers interrupt damage
    let sawPeakTelegraphDmg = 0;
    for (let t = 0; t < 75; t += 1) {
      stepSim(state, {
        aimX: boss.x,
        aimY: boss.y,
        holdFire: true,
        throttleTier: 3,
      });
      if ((boss.telegraphDamageTaken ?? 0) > sawPeakTelegraphDmg) {
        sawPeakTelegraphDmg = boss.telegraphDamageTaken ?? 0;
      }
    }
    expect(sawPeakTelegraphDmg).toBeGreaterThan(0);
  });
});
