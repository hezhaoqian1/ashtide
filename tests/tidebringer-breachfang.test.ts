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
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_WARNING_LEAD_TICKS,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  isBossEntering,
  makeWardenSpec,
  stepSim,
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
import { runBossBenchmark } from '../tools/balance/boss-bench.ts';
import { simulateRun } from '../tools/balance/sim.ts';
import { validateGameData, type GameDataBundle } from '../tools/balance/validate.ts';

function makeBreachfangSoloTide(
  extraGroups: TideConfig['groups'] = [],
  startDelayTicks = 0,
): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? 15 : tide,
    name: '蚀壁冲潮者单测潮',
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(15),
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

describe('Tide 15 Tidebringer #3: 蚀壁冲潮者 (tidebringer-breachfang)', () => {
  it('1. satisfies §4.3 data contract, validate.ts bounds, Tide 15 spawn/warning, and Phase 1 initialization', () => {
    const def = TIDEBRINGER_BY_TIDE[15];
    expect(def).toBeDefined();
    expect(def?.id).toBe('tidebringer-breachfang');
    expect(TIDEBRINGER_BY_ID['tidebringer-breachfang']).toBe(def);
    expect(TIDEBRINGERS.length).toBe(4);

    const presentation = getTidebringerPresentation(def!);
    expect(presentation).toEqual({
      id: 'tidebringer-breachfang',
      tideNumber: 15,
      name: '蚀壁冲潮者',
      subtitle: '熔牙破线',
      formNames: ['锋牙突进', '炽喉裂锋', '终段碾壁'],
      phaseThresholds: [0.65, 0.3],
      deathTier: 'standard',
    });

    // Validation passes cleanly on real bundle and rejects out-of-bounds chargeInterrupt
    const validBundle: GameDataBundle = cloneValidBundle();
    const validRes = validateGameData(validBundle);
    expect(validRes.ok).toBe(true);
    expect(validRes.errors).toEqual([]);

    const badBounds = cloneValidBundle();
    const bf = badBounds.tidebringers[2]!;
    badBounds.tidebringers[2] = {
      ...bf,
      phases: [
        {
          ...bf.phases[0],
          chargeInterrupt: {
            damageThresholdRatio: 0.4,
            staggerSec: 6.5,
            pushbackRoadUnits: 350,
          },
        },
        bf.phases[1],
        bf.phases[2],
      ],
    };
    const badRes = validateGameData(badBounds);
    expect(badRes.ok).toBe(false);
    expect(badRes.errors.some((e) => e.includes('damageThresholdRatio'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('staggerSec'))).toBe(true);
    expect(badRes.errors.some((e) => e.includes('pushbackRoadUnits'))).toBe(true);

    // Default Tide 15 config & Warden spec
    const t15 = getDefaultTideConfig(15);
    expect(t15.isBossTide).toBe(true);
    const bossGroup = t15.groups.find((g) => g.spec.isBoss);
    expect(bossGroup?.spec.id).toBe('tidebringer-breachfang');
    expect(bossGroup?.spec.maxHp).toBe(2100); // 1500 * 1.40
    expect(bossGroup?.spec.maxShield).toBe(294); // round(2100 * 0.14)
    expect(bossGroup?.spec.radius).toBe(49); // round(42 * 0.75 * 1.54) = 49
    expect(bossGroup?.spec.contactDamage).toBe(24);
    expect(bossGroup?.spec.attackCooldownSec).toBe(2.0);
    expect(bossGroup?.spec.reward).toBe(130);
    expect(bossGroup?.startDelayTicks).toBe(Math.round(3 * TICK_RATE));

    // Full Tide 15 warning + corridor parting + spawn + entrance invulnerability
    const state = createSimState(15001, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: () => ({ ...getDefaultTideConfig(15), tide: 15, intermissionTicks: 0 }),
    });

    let warningEv: BossWarningEvent | undefined;
    let spawnEv: BossSpawnEvent | undefined;
    let corridorPartingObserved = false;

    for (let t = 0; t < 200; t += 1) {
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
    expect(warningEv?.name).toBe('蚀壁冲潮者');
    expect(warningEv?.leadTicks).toBe(BOSS_WARNING_LEAD_TICKS);
    expect(corridorPartingObserved).toBe(true);

    expect(spawnEv).toBeDefined();
    expect(spawnEv?.name).toBe('蚀壁冲潮者');
    expect(spawnEv?.formIndex).toBe(1);

    const boss = findBoss(state);
    expect(boss.kind).toBe('tidebringer-breachfang');
    expect(boss.tidebringerId).toBe('tidebringer-breachfang');
    expect(boss.radius).toBe(49);
    expect(boss.hp).toBe(2100);
    expect(boss.shield).toBe(294);
    expect(boss.chargeInterruptThresholdRatio).toBeCloseTo(0.06, 6);
    expect(boss.chargeInterruptPushbackPx).toBeCloseTo(105 * ROAD_TO_WORLD_SCALE, 4);
    expect(boss.chargeInterruptStaggerTicks).toBe(0);
    expect(boss.pressureCooldownTicks).toBe(Math.max(1, Math.round(5.2 * 0.35 * TICK_RATE)));
    expect(isBossEntering(boss)).toBe(true);
  });

  it('2. executes P1 锋牙突进: summons 2 cinder-darts, interrupts lunge_surge at 6% (126 dmg) OR shield shatter, applies resist-ignoring 78.75px pushback clamped >= 157, and enters 54-tick VULNERABLE stagger', () => {
    const state = createSimState(15002, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 125 }),
      tideProvider: makeBreachfangSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;

    // Complete entrance -> spawns 2 cinder-dart escorts ONCE
    const entranceEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.entranceComplete).toBe(true);
    expect(boss.phase1SummonTriggered).toBe(true);
    const summonEv = entranceEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'summon' && e.phase === 'trigger',
    );
    expect(summonEv?.value).toBe(2);
    const p1Escorts = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'cinder-dart' && a.summonerBossId === boss.id,
    );
    expect(p1Escorts.length).toBe(2);
    expect(boss.summonedInPhaseCount).toBe(2);

    // Clear escorts for clean line of sight and let Phase 1 enter lunge_surge telegraph naturally
    state.ashers = [boss];
    boss.shield = 0; // Test exact damage threshold (42) first
    boss.pressureCooldownTicks = 2;
    boss.summonCooldownTicks = 200;

    let teleEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 10 && !teleEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      teleEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'lunge_surge' &&
          e.phase === 'telegraph',
      );
    }
    expect(teleEv).toBeDefined();
    expect(boss.telegraphKind).toBe('lunge_surge');
    expect(boss.telegraphTicksLeft).toBe(Math.round(1.15 * TICK_RATE)); // 69 ticks
    expect(boss.telegraphTotalTicks).toBe(69);
    expect(boss.vy).toBe(0);

    // Hit 1: 125 dmg (< 126 threshold = ceil(2100 * 0.06)) -> accumulates telegraphDamageTaken without interrupting
    let hit1Ev: HitEvent | undefined;
    let interruptedOn125 = false;
    for (let t = 0; t < 15 && !hit1Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      hit1Ev = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
      if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt')) {
        interruptedOn125 = true;
      }
    }
    expect(hit1Ev?.hpDamage).toBeCloseTo(125, 6);
    expect(interruptedOn125).toBe(false);
    expect(boss.telegraphKind).toBe('lunge_surge');
    expect(boss.telegraphDamageTaken).toBeCloseTo(125, 6);

    // Verify simAdapter forwards telegraphDamageTaken & chargeInterruptThresholdRatio mid-telegraph
    const midTeleSnap = adaptSimStateToRenderSnapshot(state);
    const midTeleBoss = midTeleSnap.enemies.find((e) => e.isBoss);
    expect(midTeleBoss?.telegraphDamageTaken).toBeCloseTo(125, 6);
    expect(midTeleBoss?.chargeInterruptThresholdRatio).toBeCloseTo(0.06, 6);
    expect(midTeleBoss?.chargeInterruptStaggerTicks).toBe(0);

    // Hit 2: +1 dmg -> total 126 >= 126 threshold! Even with kbResist = 0.99, must push back full 78.75px!
    state.turret.spec = makePrecisionTurret({ damage: 1 });
    state.turret.fireCooldown = 0;
    boss.kbResist = 0.99;
    const yBeforeInterrupt = boss.y;
    let interruptEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !interruptEv; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      interruptEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
    }
    expect(interruptEv).toBeDefined();
    expect(interruptEv?.value).toBe(126);
    expect(boss.telegraphKind).toBeNull();
    expect(boss.telegraphTicksLeft).toBe(0);
    expect(boss.telegraphTotalTicks).toBe(0);
    expect(boss.telegraphDamageTaken).toBe(0);
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.vy).toBe(0);
    expect(boss.vx).toBe(0);
    expect(boss.chargeInterruptStaggerTicks).toBe(54); // 0.90s * 60
    expect(boss.y).toBeCloseTo(yBeforeInterrupt - 78.75, 4); // Ignores kbResist 0.99!
    expect(boss.pressureCooldownTicks).toBe(Math.round(5.2 * TICK_RATE)); // 312 ticks
    expect(boss.kbResist).toBe(0.85); // Restored to Phase 1 knockbackResist

    // simAdapter forwards active chargeInterruptStaggerTicks
    const stagSnap = adaptSimStateToRenderSnapshot(state);
    expect(stagSnap.enemies.find((e) => e.isBoss)?.chargeInterruptStaggerTicks).toBe(54);

    // During 54-tick stagger:
    //  a) Frozen movement, paused pressure/summon cooldowns
    //  b) Skips melee wall slam even if parked at defenseLineY
    //  c) REMAINS FULLY VULNERABLE to player damage!
    const pausedPressureCd = boss.pressureCooldownTicks;
    const pausedSummonCd = boss.summonCooldownTicks;
    const staggerY = boss.y;

    // Step 10 ticks idle -> movement frozen, cooldowns paused, stagger counts down 54 -> 44
    for (let t = 0; t < 10; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.y).toBeCloseTo(staggerY, 6);
      expect(boss.vy).toBe(0);
      expect(boss.pressureCooldownTicks).toBe(pausedPressureCd);
      expect(boss.summonCooldownTicks).toBe(pausedSummonCd);
    }
    expect(boss.chargeInterruptStaggerTicks).toBe(44);

    // Fire 20-dmg shot DURING stagger -> MUST land full 20 HP damage (NOT invulnerable!)
    state.turret.spec = makePrecisionTurret({ damage: 20 });
    state.turret.fireCooldown = 0;
    const hpBeforeStaggerHit = boss.hp;
    let staggerHitEv: HitEvent | undefined;
    for (let t = 0; t < 10 && !staggerHitEv; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      staggerHitEv = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(staggerHitEv).toBeDefined();
    expect(staggerHitEv?.hpDamage).toBeCloseTo(20, 6);
    expect(boss.hp).toBeCloseTo(hpBeforeStaggerHit - 20, 6);
    expect(boss.chargeInterruptStaggerTicks).toBeGreaterThan(0);

    // Park staggered Boss at defenseLineY with melee cooldown 0 -> MUST skip melee wall slam while staggered!
    boss.y = DEFENSE_LINE_Y;
    boss.meleeAttackCooldownTicks = 0;
    const hullBeforeWallStagger = state.hp;
    const remainingStagger = boss.chargeInterruptStaggerTicks!;
    for (let t = 0; t < remainingStagger - 1; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(evs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)).toBe(false);
    }
    expect(state.hp).toBe(hullBeforeWallStagger);
    expect(boss.chargeInterruptStaggerTicks).toBe(1);

    // Next tick ends stagger -> Boss resumes melee slam at defenseLineY!
    const postStaggerEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.chargeInterruptStaggerTicks).toBe(0);
    expect(
      postStaggerEvs.some(
        (e): e is TurretHitEvent =>
          e.type === 'turret_hit' && e.targetId === boss.id && e.damage === 24,
      ),
    ).toBe(true);

    // Test Meaningful Shield Shatter (26 >= max(10, 126*0.2)=25.2, total 30 << 126 threshold) + Top-Bar/Entrance Y clamp (y=180 -> clamped strictly to max(148, 108+49)=157)
    boss.y = 180;
    boss.shield = 26;
    boss.shieldDamageReduction = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 51;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    state.turret.spec = makePrecisionTurret({ damage: 30 }); // 30 << 126 threshold, shatters meaningful 26 shield
    state.turret.fireCooldown = 0;

    let shieldIntr: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !shieldIntr; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      shieldIntr = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }
    const minBossY = Math.max(BOSS_ENGAGE_Y, 108 + boss.radius); // 157
    expect(minBossY).toBe(157);
    expect(shieldIntr).toBeDefined();
    expect(boss.shield).toBe(0);
    expect(boss.y).toBe(minBossY);
    expect(boss.y - boss.radius).toBe(108);
    expect(isBossEntering(boss)).toBe(false);
    expect(boss.chargeInterruptStaggerTicks).toBe(54);

    // Test Multi-Pellet Same-Tick Knockback Preservation:
    // Pellet 1 queues normal knockback with originalY=400, Pellet 3 triggers charge_interrupt (-78.75px).
    // Final boss.y MUST stay <= 400 - 78.75 (never overwritten back to ~395 by knockback flush!).
    boss.chargeInterruptStaggerTicks = 0;
    boss.y = 400;
    boss.shield = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 69;
    boss.telegraphDamageTaken = 0;
    state.turret.spec = makePrecisionTurret({
      damage: 50,
      projectileCount: 5,
      spreadRad: 0,
      knockback: 30,
    });
    state.turret.fireCooldown = 0;
    let pelletIntr = false;
    for (let t = 0; t < 15 && !pelletIntr; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt')) {
        pelletIntr = true;
      }
    }
    expect(pelletIntr).toBe(true);
    expect(boss.y).toBeLessThanOrEqual(400 - 78.75 + 1e-6);
  });

  it('3. executes P2 炽喉裂锋: clamps at 65% (1365 HP), clears interrupt stagger, halts at stopRange=320 (y=580), grants 5% shield (hardness=0.42), summons flare-skitters, and fires +16 active-fire heat_flare / -12 cease-fire vent-deflect (guarded while overheated)', () => {
    const state = createSimState(15003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeBreachfangSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 350;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

    // Place boss mid-chargeInterruptStaggerTicks so we verify Phase 2 clears it cleanly!
    state.ashers = [boss];
    boss.chargeInterruptStaggerTicks = 30;

    let phase2Ev: BossPhaseChangeEvent | undefined;
    for (let t = 0; t < 15 && !phase2Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      phase2Ev = evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
    }

    expect(phase2Ev).toBeDefined();
    expect(phase2Ev?.fromForm).toBe(1);
    expect(phase2Ev?.toForm).toBe(2);
    expect(phase2Ev?.phaseName).toBe('炽喉裂锋');
    expect(phase2Ev?.shieldGranted).toBe(105); // round(2100 * 0.05)
    expect(boss.hp).toBe(1365); // ceil(2100 * 0.65)
    expect(boss.shield).toBe(105);
    expect(boss.maxShield).toBe(105);
    expect(boss.hardness).toBeCloseTo(0.42, 6);
    expect(boss.kbResist).toBeCloseTo(0.7, 6);
    expect(boss.stopRange).toBeCloseTo(320 * ROAD_TO_WORLD_SCALE, 4); // 240 -> stopY = 580
    expect(boss.phaseTransitionTicks).toBe(Math.round(0.45 * TICK_RATE)); // 27
    expect(boss.chargeInterruptStaggerTicks).toBe(0);
    expect(boss.chargeInterruptThresholdRatio).toBe(0);
    expect(boss.chargeInterruptPushbackPx).toBe(0);

    // Verify 2 entry flare-skitter (#10) escorts summoned with full self-destruct + heat-on-hit traits
    const skitters = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'flare-skitter' && a.summonerBossId === boss.id,
    );
    expect(skitters.length).toBe(2);
    for (const sk of skitters) {
      expect(sk.turretHeatOnHit).toBe(10);
      expect(sk.selfDestructOnAttack).toBe(true);
    }
    expect(boss.summonedInPhaseCount).toBe(2);

    // Remove escorts and march Boss into stopY = 820 - 240 = 580 while observing active-fire heat_flare (+16)
    state.ashers = [boss];
    boss.y = 560;
    boss.phaseTransitionTicks = 0;
    boss.pressureCooldownTicks = 5;
    state.turret.heat = 20;
    state.turret.overheated = false;

    let flareTeleTick = -1;
    let flareTrigTick = -1;
    let flareVal = 0;
    let flareCounterplayBreak: boolean | undefined;
    for (let t = 0; t < 100 && flareTrigTick < 0; t += 1) {
      // Actively fire harmlessly off-axis on the detonation tick so recoil/cooldown remain active (non-deflected +16)
      const fireOnDetonate = boss.telegraphKind === 'heat_flare' && boss.telegraphTicksLeft === 1;
      const evs = stepSim(state, {
        aimX: fireOnDetonate ? 50 : TURRET_X,
        aimY: fireOnDetonate ? DEFENSE_LINE_Y : 200,
        holdFire: fireOnDetonate,
      });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'heat_flare') {
          if (ev.phase === 'telegraph' && flareTeleTick < 0) {
            flareTeleTick = ev.tick;
          } else if (ev.phase === 'trigger' && flareTrigTick < 0) {
            flareTrigTick = ev.tick;
            flareVal = ev.value;
            flareCounterplayBreak = ev.counterplayBreak;
          }
        }
      }
    }

    expect(boss.y).toBeCloseTo(DEFENSE_LINE_Y - 320 * ROAD_TO_WORLD_SCALE, 4); // 580
    expect(boss.vy).toBe(0);
    expect(flareTeleTick).toBeGreaterThan(0);
    expect(flareTrigTick - flareTeleTick).toBe(Math.round(0.9 * TICK_RATE)); // 54 ticks
    expect(flareVal).toBe(16);
    expect(flareCounterplayBreak).toBe(false);
    expect(state.turret.heat).toBeCloseTo(36, 5); // 20 + 16

    // Disciplined cease-fire vent-deflect: holding fire OFF (recoil=0, fireCooldown=0) on warm barrel (heat=36)
    // nullifies +16 heat_flare (value=0, counterplayBreak=true) and vents -12 heat -> 24!
    state.projectiles = [];
    boss.pressureCooldownTicks = 1;
    let ventFlareEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 80 && !ventFlareEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      ventFlareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
    }
    expect(ventFlareEv).toBeDefined();
    expect(ventFlareEv?.value).toBe(0);
    expect(ventFlareEv?.counterplayBreak).toBe(true);
    expect(state.turret.heat).toBeCloseTo(24, 5); // 36 - 12

    // Overheated guard: heat_flare must NOT add heat while turret is already overheated
    state.turret.overheated = true;
    state.turret.heat = 60;
    boss.pressureCooldownTicks = 1;
    let secondFlareTriggered = false;
    for (let t = 0; t < 80 && !secondFlareTriggered; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'heat_flare' &&
            e.phase === 'trigger',
        )
      ) {
        secondFlareTriggered = true;
      }
    }
    expect(secondFlareTriggered).toBe(true);
    expect(state.turret.heat).toBeLessThanOrEqual(60);
  });

  it('4. executes P3 终段碾壁: clamps at 30% (630 HP), grants 8% shield (168), summons 2 cinder-darts, and raises chargeInterrupt to 7% (147 dmg, 0.80s stagger, 67.5px pushback) on 4.4s lunge_surge', () => {
    const state = createSimState(15004, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeBreachfangSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 400;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

    // P1 -> P2
    state.ashers = [boss];
    for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;

    // P2 -> P3
    let phase3Ev: BossPhaseChangeEvent | undefined;
    for (let t = 0; t < 15 && !phase3Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      phase3Ev = evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
    }

    expect(phase3Ev).toBeDefined();
    expect(phase3Ev?.fromForm).toBe(2);
    expect(phase3Ev?.toForm).toBe(3);
    expect(phase3Ev?.phaseName).toBe('终段碾壁');
    expect(phase3Ev?.shieldGranted).toBe(168); // round(2100 * 0.08)
    expect(boss.hp).toBe(630); // ceil(2100 * 0.30)
    expect(boss.shield).toBe(168);
    expect(boss.shieldDamageReduction).toBeCloseTo(0.3, 6);
    expect(boss.hardness).toBeCloseTo(0.68, 6);
    expect(boss.kbResist).toBeCloseTo(0.86, 6);
    expect(boss.stopRange).toBe(0);
    expect(boss.speed).toBe(36);
    expect(boss.phaseTransitionTicks).toBe(Math.round(0.5 * TICK_RATE)); // 30
    expect(boss.chargeInterruptThresholdRatio).toBeCloseTo(0.07, 6);
    expect(boss.chargeInterruptPushbackPx).toBeCloseTo(90 * ROAD_TO_WORLD_SCALE, 4); // 67.5px

    const p3Darts = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'cinder-dart' && a.summonerBossId === boss.id,
    );
    expect(p3Darts.length).toBe(2);

    // Clear escorts & shield, start P3 lunge_surge telegraph (1.05s = 63 ticks)
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
    boss.shield = 0;
    boss.y = 450;
    boss.pressureCooldownTicks = 2;

    for (let t = 0; t < 5 && boss.telegraphKind !== 'lunge_surge'; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(boss.telegraphKind).toBe('lunge_surge');
    expect(boss.telegraphTotalTicks).toBe(Math.round(1.05 * TICK_RATE)); // 63 ticks

    // 146 dmg (< 147 = ceil(2100 * 0.07)) MUST NOT interrupt
    state.turret.spec = makePrecisionTurret({ damage: 146 });
    state.turret.fireCooldown = 0;
    let interruptedAt146 = false;
    for (let t = 0; t < 10 && (boss.telegraphDamageTaken ?? 0) < 146; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt')) {
        interruptedAt146 = true;
      }
    }
    expect(interruptedAt146).toBe(false);
    expect(boss.telegraphKind).toBe('lunge_surge');
    expect(boss.telegraphDamageTaken).toBeCloseTo(146, 6);

    // +1 dmg -> 147 >= 147 triggers P3 charge_interrupt (48-tick stagger, 67.5px pushback, 264-tick cooldown)!
    state.turret.spec = makePrecisionTurret({ damage: 1 });
    state.turret.fireCooldown = 0;
    const yBeforeP3Intr = boss.y;
    let p3IntrEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 10 && !p3IntrEv; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      p3IntrEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }
    expect(p3IntrEv).toBeDefined();
    expect(p3IntrEv?.value).toBe(147);
    expect(boss.chargeInterruptStaggerTicks).toBe(Math.round(0.8 * TICK_RATE)); // 48 ticks
    expect(boss.y).toBeCloseTo(yBeforeP3Intr - 67.5, 4);
    expect(boss.pressureCooldownTicks).toBe(Math.round(4.4 * TICK_RATE)); // 264 ticks
    expect(boss.kbResist).toBeCloseTo(0.86, 6);
  });

  it('5. maintains bit-identical determinism across full Tide 15 run, hash sensitivity & JSON round-trip for all 3 new Asher fields, and simAdapter forwarding', () => {
    function runTide15Battle(seed: number): {
      readonly hashes: string[];
      readonly phasesSeen: number[];
      readonly abilitiesSeen: string[];
      readonly sawInterruptSnap: boolean;
    } {
      const ashrainDef = TURRET_BY_ID.ashrain;
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 3000,
        baseArmorShred: ashrainDef.stats.armorShred,
        turretSpec: turretDefToSimSpec(ashrainDef),
        tideProvider: () => ({ ...getDefaultTideConfig(15), tide: 15, intermissionTicks: 0 }),
      });

      const hashes: string[] = [hashSimState(state)];
      const phasesSeen: number[] = [];
      const abilitiesSeen: string[] = [];
      let sawInterruptSnap = false;

      for (let t = 0; t < 3600 && state.phase === 'combat'; t += 1) {
        const engageable = state.ashers
          .filter(
            (a) =>
              a.hp > 0 &&
              a.y + a.radius > 74 &&
              !isBossEntering(a) &&
              (a.phaseTransitionTicks ?? 0) <= 0,
          )
          .sort((a, b) => {
            const aCharging = a.isBoss && a.telegraphKind === 'lunge_surge' ? 0 : 1;
            const bCharging = b.isBoss && b.telegraphKind === 'lunge_surge' ? 0 : 1;
            if (aCharging !== bCharging) return aCharging - bCharging;
            return b.y - a.y || a.id - b.id;
          });
        const target = engageable[0];
        const heatRatio =
          state.turret.spec.maxHeat > 0 ? state.turret.heat / state.turret.spec.maxHeat : 0;
        const throttleTier = heatRatio >= 0.88 ? 0 : heatRatio < 0.72 ? 3 : 2;
        const evs: readonly SimEvent[] = stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 250,
          holdFire: target !== undefined,
          throttleTier,
        });
        hashes.push(hashSimState(state));

        const rSnap = adaptSimStateToRenderSnapshot(state);
        const rEvs = adaptSimEventsToRenderEvents(evs, state);
        const rBoss = rSnap.enemies.find((e) => e.isBoss);
        if (
          rBoss !== undefined &&
          (rBoss.chargeInterruptStaggerTicks ?? 0) > 0 &&
          (rBoss.chargeInterruptThresholdRatio ?? 0) > 0
        ) {
          sawInterruptSnap = true;
        }
        for (const rev of rEvs) {
          if (rev.type === 'boss_phase_change') {
            phasesSeen.push(rev.toForm);
          } else if (rev.type === 'boss_ability') {
            abilitiesSeen.push(`${rev.abilityKind}:${rev.phase}`);
          }
        }
      }

      const cloned = structuredClone(state);
      const jsonRoundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(cloned)).toBe(hashSimState(state));
      expect(hashSimState(jsonRoundTripped)).toBe(hashSimState(state));

      return { hashes, phasesSeen, abilitiesSeen, sawInterruptSnap };
    }

    const runA = runTide15Battle(20261130);
    const runB = runTide15Battle(20261130);
    expect(runA.hashes).toEqual(runB.hashes);
    expect(runA.phasesSeen).toEqual([2, 3]);
    expect(runA.abilitiesSeen).toContain('summon:trigger');
    expect(runA.abilitiesSeen).toContain('charge_interrupt:trigger');
    expect(runA.sawInterruptSnap).toBe(true);

    // Explicit hash sensitivity & JSON round-trip check for ALL 3 new Asher fields
    const probe = createSimState(15005, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeBreachfangSoloTide(),
    });
    stepSim(probe, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const baseHash = hashSimState(probe);
    expect(hashSimState(JSON.parse(JSON.stringify(probe)) as SimState)).toBe(baseHash);

    const mRatio = structuredClone(probe);
    findBoss(mRatio).chargeInterruptThresholdRatio = 0.09;
    expect(hashSimState(mRatio)).not.toBe(baseHash);

    const mStagger = structuredClone(probe);
    findBoss(mStagger).chargeInterruptStaggerTicks = 12;
    expect(hashSimState(mStagger)).not.toBe(baseHash);

    const mPush = structuredClone(probe);
    findBoss(mPush).chargeInterruptPushbackPx = 42.5;
    expect(hashSimState(mPush)).not.toBe(baseHash);

    // pendingSpawns[i].spec.chargeInterruptThresholdRatio hash sensitivity
    const pendingProbe = createSimState(15006, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeBreachfangSoloTide([], 60),
    });
    const basePendingHash = hashSimState(pendingProbe);
    const mutPending = structuredClone(pendingProbe);
    const bossPending = mutPending.tideState.pendingSpawns.find((p) => p.spec.isBoss)!;
    mutPending.tideState.pendingSpawns[0] = {
      ...bossPending,
      spec: { ...bossPending.spec, chargeInterruptThresholdRatio: 0.12 },
    };
    expect(hashSimState(mutPending)).not.toBe(basePendingHash);
  });

  it('7. re-bins spatial grid mid-tick after charge_interrupt (-78.75px) and prevents multi-shot counterSalvo knockback from overwriting interrupt pushback', () => {
    // 7A. Spatial grid mid-tick re-binning:
    // Boss (r=49) starts at (270, 390) in grid row 8.
    // Proj 0 hits Boss at y=390 and triggers P1 charge_interrupt -> Boss moves to y=311.25 (row 6).
    // Proj 1 in the SAME tick sweeps (270, 320) -> (270, 290) (max cell row 7 < 8) and MUST hit Boss!
    const gridState = createSimState(15007, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 130 }),
      tideProvider: makeBreachfangSoloTide(),
    });
    stepSim(gridState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const gBoss = findBoss(gridState);
    gBoss.x = TURRET_X;
    gBoss.y = 390;
    gBoss.entranceComplete = true;
    gBoss.phase1SummonTriggered = true;
    gBoss.shield = 0;
    gBoss.hardness = 0;
    gBoss.telegraphKind = 'lunge_surge';
    gBoss.telegraphTicksLeft = 30;
    gBoss.telegraphTotalTicks = 69;
    gBoss.telegraphDamageTaken = 0;
    gBoss.vy = 0;
    gridState.ashers = [gBoss];

    const projAId = gridState.nextEntityId++;
    const projBId = gridState.nextEntityId++;
    gridState.projectiles.push(
      {
        id: projAId,
        weaponId: 'test',
        x: TURRET_X,
        y: 410,
        prevX: TURRET_X,
        prevY: 410,
        vx: 0,
        vy: -1800, // sweeps 410 -> 380, hits Boss at 390 and triggers charge_interrupt -> 311.25
        radius: 5,
        damage: 130,
        baseDamage: 130,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 120,
        knockback: 0,
        delivery: 'pierce_slug',
      },
      {
        id: projBId,
        weaponId: 'test',
        x: TURRET_X,
        y: 320,
        prevX: TURRET_X,
        prevY: 320,
        vx: 0,
        vy: -1800, // sweeps 320 -> 290 (cMaxY = row 7 < old row 8), hits re-binned Boss at 311.25!
        radius: 5,
        damage: 25,
        baseDamage: 25,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 120,
        knockback: 0,
        delivery: 'pierce_slug',
      },
    );

    const hpBeforeGrid = gBoss.hp;
    const gridEvs = stepSim(gridState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      gridEvs.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      ),
    ).toBe(true);
    const bossHits = gridEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === gBoss.id);
    expect(bossHits.length).toBe(2);
    expect(gBoss.y).toBeCloseTo(390 - 78.75, 4);
    expect(gBoss.hp).toBeCloseTo(hpBeforeGrid - 155, 5);

    // 7B. Multi-shot counterSalvo with weapon knockback > 0:
    // Shot 1 queues counterSalvoKbScratch with originalY=400 (non-interrupting);
    // Shot 2 triggers charge_interrupt pushing Boss to 321.25.
    // applySafeKnockbackBatch MUST preserve boss.y <= 400 - 78.75 (zero forward teleport!).
    const salvoState = createSimState(15008, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 70, knockback: 40 }),
      tideProvider: makeBreachfangSoloTide(),
    });
    stepSim(salvoState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const sBoss = findBoss(salvoState);
    sBoss.x = TURRET_X;
    sBoss.y = 400;
    sBoss.entranceComplete = true;
    sBoss.phase1SummonTriggered = true;
    sBoss.shield = 0;
    sBoss.hardness = 0;
    sBoss.kbResist = 0.5;
    sBoss.telegraphKind = 'lunge_surge';
    sBoss.telegraphTicksLeft = 30;
    sBoss.telegraphTotalTicks = 69;
    sBoss.telegraphDamageTaken = 0;
    sBoss.vy = 0;

    // Trigger counterSalvo via a breaching grunt at defenseLineY (Boss is sole remaining enemy in range for salvo shots)
    salvoState.cardMods.counterSalvoShots = 3;
    salvoState.cardMods.counterSalvoDamageMult = 1;
    salvoState.cardMods.counterSalvoCooldownSec = 0;
    salvoState.cardMods.counterSalvoCooldownTicks = 0;
    const breacherId = salvoState.nextEntityId++;
    salvoState.ashers = [
      sBoss,
      {
        id: breacherId,
        kind: 'ash-dragger',
        name: '痂灰蠕者',
        archetype: 'crawler',
        x: TURRET_X + 80,
        y: DEFENSE_LINE_Y - 0.1,
        vx: 0,
        vy: 60,
        speed: 60,
        radius: 14,
        hp: 30,
        maxHp: 30,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        contactDamage: 10,
        reward: 0,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    ];

    const salvoEvs = stepSim(salvoState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      salvoEvs.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(sBoss.y).toBeLessThanOrEqual(400 - 78.75 + 1e-6);
  });

  it('6. runs deterministic boss-bench.ts Tide 15 Breachfang encounters and records chargeInterruptCount >= 1', () => {
    const reportA = runBossBenchmark({
      tides: [15],
      runs: 1,
      seed: 20261129,
      turret: 'all',
      mode: 'scaled',
    });
    const reportB = runBossBenchmark({
      tides: [15],
      runs: 1,
      seed: 20261129,
      turret: 'all',
      mode: 'scaled',
    });

    expect(reportA.fingerprintHash).toBe(reportB.fingerprintHash);
    expect(reportA.registeredTidebringers).toContain('T15:tidebringer-breachfang');
    const tide15 = reportA.byTide[0]!;
    expect(tide15.tideNumber).toBe(15);
    expect(tide15.bossId).toBe('tidebringer-breachfang');
    expect(tide15.isCanonicalTidebringer).toBe(true);
    expect(tide15.runs).toBe(Object.keys(TURRET_BY_ID).length);

    const totalInterrupts = reportA.runs.reduce((sum, r) => sum + r.chargeInterruptCount, 0);
    expect(totalInterrupts).toBeGreaterThanOrEqual(1);
    expect(tide15.avgChargeInterruptCount).toBeGreaterThan(0);

    // Balance sim parity: simulateRun executes Breachfang Tide 15 deterministically with chargeInterrupt active
    const simData = {
      turrets: TURRETS,
      cards: UPGRADE_CARDS,
      ashlings: ASHLINGS,
      tides: TIDES,
      tunings: FIELD_TUNINGS,
      tidebringers: TIDEBRINGERS,
    };
    const simRunA = simulateRun({
      data: simData,
      turretId: 'ashrain',
      seed: 20261129,
      profile: 'tactical',
    });
    const simRunB = simulateRun({
      data: simData,
      turretId: 'ashrain',
      seed: 20261129,
      profile: 'tactical',
    });
    expect(simRunA).toEqual(simRunB);
    expect(simRunA.tideReached).toBeGreaterThanOrEqual(15);
    expect(simRunA.telemetry.peakConcurrent).toBeLessThanOrEqual(200);
  });
});
