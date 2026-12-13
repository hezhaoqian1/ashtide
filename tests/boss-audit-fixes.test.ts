import { describe, expect, it } from 'vitest';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import {
  ASHLINGS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGERS,
  TIDES,
  TURRETS,
  TURRET_BY_ID,
  UPGRADE_CARDS,
} from '../src/data/index.ts';
import type {
  AshlingDef,
  TideDef,
  TidebringerDef,
  TidebringerPhaseDef,
  TurretDef,
} from '../src/data/types.ts';
import {
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_ENTRANCE_SPEED_MULT,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  MIN_BOSS_ENTRANCE_SPEED,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyUpgradeCard,
  computeShieldTetherReduction,
  countLiveShieldTethers,
  createDefaultExpansionCardModifiers,
  createSimState,
  getActiveTidebringerRuleOverride,
  getBossEngageY,
  hashSimState,
  hasTidebringerRuleOverride,
  isAsherEngageable,
  isBossEntering,
  makeDataAsherSpec,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  spawnAsherFromSpec,
  spawnTidebringerSummons,
  stepSim,
  transitionTidebringerPhase,
  turretDefToSimSpec,
} from '../src/sim/index.ts';
import type {
  Asher,
  AsherSpec,
  BossAbilityEvent,
  HitEvent,
  SimEvent,
  SimInput,
  SimState,
  TideConfig,
  TideProvider,
} from '../src/sim/types.ts';
import { simulateRun } from '../tools/balance/sim.ts';

const IDLE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 200,
  holdFire: false,
};

function makeSingleGroupProvider(
  spec: AsherSpec,
  tideNumber = 1,
  isBossTide = Boolean(spec.isBoss),
  laneX: number = TURRET_X,
): TideProvider {
  return (tide: number): TideConfig => ({
    tide: tide === 1 ? tideNumber : tide,
    name: `测试第 ${tide} 潮`,
    isBossTide,
    intermissionTicks: 60,
    groups: [
      {
        spec,
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [laneX],
      },
    ],
  });
}

function makeEmptyHoldProvider(): TideProvider {
  const sentinel: AsherSpec = {
    ...DEFAULT_ASHER_SPEC,
    id: 'sentinel_hold',
    maxHp: 999_999,
    speed: 0,
  };
  return (tide: number): TideConfig => ({
    tide,
    name: `滞留第 ${tide} 潮`,
    isBossTide: true,
    intermissionTicks: 60,
    groups: [
      {
        spec: sentinel,
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 999_999,
        laneX: [TURRET_X],
      },
    ],
  });
}

describe('Boss Quality Audit Fixes (5-Class Sim)', () => {
  it('[P0-1] Boss reaching defenseLineY persists and swings on melee cooldown instead of self-destructing', () => {
    const bossSpec = makeWardenSpec(5);
    expect(bossSpec.isBoss).toBe(true);
    expect(bossSpec.attackCooldownSec).toBeGreaterThan(0);

    const state = createSimState(401, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeSingleGroupProvider(bossSpec, 5, true, TURRET_X),
    });

    stepSim(state, IDLE_INPUT);
    const boss = state.ashers.find((a) => a.isBoss);
    expect(boss).toBeDefined();
    if (!boss) {
      throw new Error('Expected boss to spawn');
    }

    const expectedInterval = Math.max(
      1,
      Math.round((bossSpec.attackCooldownSec ?? 2.0) * TICK_RATE),
    );
    expect(boss.meleeAttackIntervalTicks).toBe(expectedInterval);
    expect(boss.meleeAttackCooldownTicks).toBe(0);

    // Position engaged Boss right at defenseLineY
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.y = DEFENSE_LINE_Y - 0.1;
    const hpBeforeContact = state.hp;
    const bossHpBeforeContact = boss.hp;

    // First contact tick: immediate melee strike, Boss stays alive and clamped at defenseLineY
    const contactEvents = stepSim(state, IDLE_INPUT);
    expect(boss.hp).toBe(bossHpBeforeContact);
    expect(state.ashers.some((a) => a.id === boss.id)).toBe(true);
    expect(boss.y).toBe(DEFENSE_LINE_Y);
    expect(boss.vy).toBe(0);
    expect(state.phase).toBe('combat');
    expect(state.hp).toBe(hpBeforeContact - boss.contactDamage);
    expect(state.tideState.breachedInTide).toBe(1);
    expect(state.tideState.hullLossInTide).toBe(boss.contactDamage);
    expect(
      contactEvents.some((e) => e.type === 'turret_hit' && e.targetId === boss.id),
    ).toBe(true);
    expect(boss.meleeAttackCooldownTicks).toBe(expectedInterval);

    // Hash sensitivity & JSON round-trip equality for melee cooldown fields
    const baselineHash = hashSimState(state);
    const cloned = JSON.parse(JSON.stringify(state)) as SimState;
    expect(hashSimState(cloned)).toBe(baselineHash);

    const origCd = boss.meleeAttackCooldownTicks;
    boss.meleeAttackCooldownTicks = (origCd ?? 0) + 1;
    expect(hashSimState(state)).not.toBe(baselineHash);
    boss.meleeAttackCooldownTicks = origCd;

    const origInt = boss.meleeAttackIntervalTicks;
    boss.meleeAttackIntervalTicks = (origInt ?? 0) + 1;
    expect(hashSimState(state)).not.toBe(baselineHash);
    boss.meleeAttackIntervalTicks = origInt;
    expect(hashSimState(state)).toBe(baselineHash);

    // Cooldown ticks: exact expectedInterval period (expectedInterval - 1 quiet ticks, then strike on tick expectedInterval)
    for (let t = 0; t < expectedInterval - 1; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      const meleeHit = evs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id);
      expect(meleeHit).toBe(false);
    }
    expect(boss.meleeAttackCooldownTicks).toBe(1);
    expect(state.hp).toBe(hpBeforeContact - boss.contactDamage);

    // Exact tick expectedInterval: second melee strike lands
    const secondStrikeEvents = stepSim(state, IDLE_INPUT);
    expect(
      secondStrikeEvents.some((e) => e.type === 'turret_hit' && e.targetId === boss.id),
    ).toBe(true);
    expect(state.hp).toBe(hpBeforeContact - 2 * boss.contactDamage);
    expect(boss.hp).toBe(bossHpBeforeContact);
    expect(boss.meleeAttackCooldownTicks).toBe(expectedInterval);

    // Phase-transition stagger at defenseLineY keeps Boss clamped without striking until stagger finishes
    // (phaseTransitionTicks decrements at tick start before stepAshersAndBreaches: 3 -> 2 -> 1 staggered, 1 -> 0 resumes)
    boss.phaseTransitionTicks = 3;
    boss.meleeAttackCooldownTicks = 0;
    const hpBeforeStagger = state.hp;
    for (let t = 0; t < 2; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      expect(boss.y).toBe(DEFENSE_LINE_Y);
      expect(boss.vy).toBe(0);
      expect(boss.phaseTransitionTicks).toBe(2 - t);
      expect(evs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)).toBe(false);
    }
    expect(state.hp).toBe(hpBeforeStagger);
    const postStaggerEvents = stepSim(state, IDLE_INPUT);
    expect(boss.phaseTransitionTicks).toBe(0);
    expect(postStaggerEvents.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)).toBe(
      true,
    );
    expect(state.hp).toBe(hpBeforeStagger - boss.contactDamage);

    // AFK until defeat: player cannot win by tanking 1 hit
    for (let t = 0; t < 2000 && state.phase === 'combat'; t += 1) {
      stepSim(state, IDLE_INPUT);
    }
    expect(state.phase).toBe('defeat');
    expect(state.hp).toBe(0);
  });

  it('[P0-1b] Knockback off wall smoothly ticks Boss melee cooldown without instant double-hit and fallback Warden resumes march', () => {
    const wardenSpec = makeWardenSpec(24);
    expect(wardenSpec.isBoss).toBe(true);
    expect(wardenSpec.tidebringerId).toBeUndefined();
    expect(wardenSpec.attackCooldownSec).toBe(2.0);

    const state = createSimState(402, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeSingleGroupProvider(wardenSpec, 24, true, TURRET_X),
    });

    stepSim(state, IDLE_INPUT);
    const warden = state.ashers.find((a) => a.isBoss)!;
    warden.entranceComplete = true;
    warden.y = DEFENSE_LINE_Y;

    // Strike once at wall
    stepSim(state, IDLE_INPUT);
    expect(state.hp).toBe(500 - warden.contactDamage);
    expect(warden.meleeAttackCooldownTicks).toBe(120);

    // Simulate knockback off wall
    warden.y = DEFENSE_LINE_Y - 40;
    for (let i = 0; i < 5; i += 1) {
      stepSim(state, IDLE_INPUT);
    }
    expect(warden.meleeAttackCooldownTicks).toBe(115);
    expect(warden.vy).toBeGreaterThan(0);
    expect(warden.y).toBeGreaterThan(DEFENSE_LINE_Y - 40);
    expect(state.hp).toBe(500 - warden.contactDamage);
  });

  it('[P1-1] Knockback clamps engaged Bosses to max(BOSS_ENGAGE_Y, 108 + radius) so they never clip behind top HP bar', () => {
    const knockbackTurret = {
      ...DEFAULT_TURRET_SPEC,
      damage: 10,
      critChance: 0,
      fireRate: 20,
      projectileSpeed: 2400,
      spreadRad: 0,
      knockback: 260,
      maxHeat: 1000,
      heatPerShot: 0,
    };

    const testCases = [
      { label: 'Ironspine (r=44)', spec: makeWardenSpec(5), startY: 185 },
      { label: 'Veilcaster (r=46)', spec: makeWardenSpec(10), startY: 185 },
      {
        label: 'Boss at exact BOSS_ENGAGE_Y does not get pushed forward or above',
        spec: { ...makeWardenSpec(5), speed: 0 },
        startY: BOSS_ENGAGE_Y,
      },
    ];

    for (const tc of testCases) {
      const state = createSimState(403, {
        turretSpec: knockbackTurret,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const events: SimEvent[] = [];
      const boss = spawnAsherFromSpec(state, tc.spec, TURRET_X, events, tc.startY);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.kbResist = 0;

      const minAllowedY = Math.max(BOSS_ENGAGE_Y, 108 + boss.radius);
      const expectedFloor = Math.min(tc.startY, minAllowedY);

      let hitLanded = false;
      for (let t = 0; t < 30; t += 1) {
        const evs = stepSim(state, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: true,
        });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
          hitLanded = true;
          expect(boss.y).toBeGreaterThanOrEqual(expectedFloor);
          if (tc.startY === BOSS_ENGAGE_Y) {
            // Never pushed forward past originalY nor pushed above BOSS_ENGAGE_Y
            expect(boss.y).toBe(BOSS_ENGAGE_Y);
          } else {
            expect(boss.y - boss.radius).toBeGreaterThanOrEqual(108);
          }
          break;
        }
      }
      expect(hitLanded).toBe(true);
    }
  });

  it('[P1-3] Boss entrance uses MIN_BOSS_ENTRANCE_SPEED floor (no speed=0 soft-lock) and ignores snare', () => {
    expect(MIN_BOSS_ENTRANCE_SPEED).toBe(42);

    // 1) speed === 0 Boss must still enter and reach BOSS_ENGAGE_Y
    const zeroSpeedSpec: AsherSpec = {
      ...makeWardenSpec(5),
      speed: 0,
    };
    const stateZero = createSimState(404, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const zeroBoss = spawnAsherFromSpec(stateZero, zeroSpeedSpec, TURRET_X, []);
    expect(zeroBoss.entranceComplete).toBe(false);
    expect(zeroBoss.vy).toBeGreaterThanOrEqual(MIN_BOSS_ENTRANCE_SPEED);

    for (let t = 0; t < 400 && !zeroBoss.entranceComplete; t += 1) {
      stepSim(stateZero, IDLE_INPUT);
    }
    expect(zeroBoss.entranceComplete).toBe(true);
    expect(zeroBoss.y).toBe(getBossEngageY(zeroBoss));
    expect(zeroBoss.y - zeroBoss.radius).toBeGreaterThanOrEqual(108);

    // 2) Snare must not slow down invulnerable Boss entrance
    const normalSpec = makeWardenSpec(5);
    const stateClean = createSimState(405, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const stateSnared = createSimState(405, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const cleanBoss = spawnAsherFromSpec(stateClean, normalSpec, TURRET_X, []);
    const snaredBoss = spawnAsherFromSpec(stateSnared, normalSpec, TURRET_X, []);
    snaredBoss.snareTicksLeft = 300;
    snaredBoss.snareSpeedMult = 0.05;

    const expectedEntranceVy = Math.max(42, normalSpec.speed * BOSS_ENTRANCE_SPEED_MULT);
    const startY = snaredBoss.y;
    for (let t = 0; t < 20; t += 1) {
      stepSim(stateClean, IDLE_INPUT);
      stepSim(stateSnared, IDLE_INPUT);
    }
    expect(snaredBoss.y).toBeCloseTo(cleanBoss.y, 6);
    expect(snaredBoss.y).toBeCloseTo(startY + expectedEntranceVy * FIXED_DT * 20, 6);
  });

  it('[P1-8] spawnTidebringerSummons avoids overlapping Boss even in dense crowd fallback', () => {
    const state = createSimState(406, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const bossSpec = makeWardenSpec(10); // Veilcaster r=46
    const boss = spawnAsherFromSpec(state, bossSpec, TURRET_X, [], 300);
    boss.entranceComplete = true;

    // Pack blockers at every Boss-clear grid slot on the 4 legacy candidate rows
    // so every Boss-clear slot on the legacy rows has margin <= -26 while clipping
    // the Boss rim at (217.5, 306) has margin ~-3.16 (dist=52.84 < (46+10)*0.95=53.2).
    const blockerSpec: AsherSpec = {
      ...DEFAULT_ASHER_SPEC,
      id: 'crowd_blocker',
      radius: 10,
      speed: 0,
    };
    const bossForwardY = boss.y + boss.radius + 10 + 4;
    const bossRearY = boss.y - boss.radius - 10 - 4;
    const packedRows = [bossRearY, boss.y - 12, boss.y + 6, bossForwardY];
    const minX = ROAD_LEFT + 10;
    const maxX = ROAD_RIGHT - 10;
    for (const rowY of packedRows) {
      for (let step = 0; step <= 8; step += 1) {
        const cx = minX + ((maxX - minX) * step) / 8;
        if (Math.hypot(cx - boss.x, rowY - boss.y) >= (boss.radius + 10) * 0.95) {
          const b = spawnAsherFromSpec(state, blockerSpec, cx, [], rowY);
          b.radius = 16;
        }
      }
    }

    const events: SimEvent[] = [];
    // Force fallback coarse scan by returning null from findBestLateralX
    const spawnedCount = spawnTidebringerSummons(
      state,
      boss,
      {
        ashlingId: 'ash-mite',
        onEnterCount: 3,
        periodicCount: 0,
        intervalSec: 10,
        maxTotalSummons: 6,
        flankOffset: 65,
      },
      3,
      events,
      {
        findBestLateralX: () => null,
        minClearanceToAshers: (cx, cy, radius, others) => {
          let minC = Number.POSITIVE_INFINITY;
          for (let i = 0; i < others.length; i += 1) {
            const o = others[i]!;
            const c = Math.hypot(cx - o.x, cy - o.y) - (radius + o.radius);
            if (c < minC) {
              minC = c;
            }
          }
          return minC;
        },
      },
    );

    expect(spawnedCount).toBe(3);
    const summoned = state.ashers.filter((a) => !a.isBoss && a.kind === 'ash-mite');
    expect(summoned.length).toBe(3);
    expect(summoned.filter((a) => a.summonerBossId === boss.id).length).toBe(2);
    for (const escort of summoned) {
      const dist = Math.hypot(escort.x - boss.x, escort.y - boss.y);
      expect(dist).toBeGreaterThanOrEqual((boss.radius + escort.radius) * 0.95 - 1e-6);
    }
  });

  it('[P1-10] computeShieldTetherReduction runs in O(1) via activeTetherCount without scanning state.ashers', () => {
    let arrayAccessed = false;
    const trapAshers = new Proxy([] as Asher[], {
      get(target, prop, receiver) {
        arrayAccessed = true;
        return Reflect.get(target, prop, receiver);
      },
    });

    const bossBase = {
      id: 99,
      isBoss: true,
      entranceComplete: true,
      y: 260,
      phaseTransitionTicks: 0,
      shieldTetherReduction: 0.45,
      shieldTetherMaxLinks: 2,
    };

    // activeTetherCount > 0: O(1) return without touching state.ashers
    arrayAccessed = false;
    expect(
      computeShieldTetherReduction(
        { ashers: trapAshers },
        { ...bossBase, activeTetherCount: 2 },
      ),
    ).toBe(0.45);
    expect(arrayAccessed).toBe(false);

    // activeTetherCount === 0: O(1) return 0 without touching state.ashers
    arrayAccessed = false;
    expect(
      computeShieldTetherReduction(
        { ashers: trapAshers },
        { ...bossBase, activeTetherCount: 0 },
      ),
    ).toBe(0);
    expect(arrayAccessed).toBe(false);

    // activeTetherCount === undefined: falls back to scanning state.ashers
    const fallbackState = createSimState(407, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const escort = spawnAsherFromSpec(
      fallbackState,
      makeDataAsherSpec('ash-mite'),
      TURRET_X,
      [],
      260,
    );
    escort.summonerBossId = bossBase.id;
    expect(computeShieldTetherReduction(fallbackState, bossBase)).toBe(0.45);
  });

  it('[P2-1] Stationary ember-spitters inside y < 520 part out of Boss entrance corridor while speed=0 dummies stay put', () => {
    const state = createSimState(408, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    // Activate Boss corridor warning
    state.tideState.bossWarningTicksLeft = 100;
    state.tideState.bossWarningName = '铁脊潮主';

    const spitterSpec = makeDataAsherSpec('ember-spitter');
    const spitterStopY = Math.min(440, DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 200));
    const spitter = spawnAsherFromSpec(state, spitterSpec, TURRET_X, [], spitterStopY);
    spitter.vy = 0;
    // Guarantee spitter is halted at stopY < 520
    spitter.stopRange = DEFENSE_LINE_Y - spitterStopY;

    const dummySpec: AsherSpec = {
      ...DEFAULT_ASHER_SPEC,
      id: 'static_dummy',
      speed: 0,
      stopRange: 0,
    };
    const dummy = spawnAsherFromSpec(state, dummySpec, TURRET_X, [], 380);
    dummy.vy = 0;

    for (let t = 0; t < 70; t += 1) {
      state.tideState.bossWarningTicksLeft = 100;
      state.tideState.bossWarningName = '铁脊潮主';
      stepSim(state, IDLE_INPUT);
    }

    const expectedClearance = BOSS_CORRIDOR_HALF_WIDTH + spitter.radius;
    expect(Math.abs(spitter.x - TURRET_X)).toBeGreaterThanOrEqual(expectedClearance - 1e-3);
    expect(dummy.x).toBe(TURRET_X);
  });

  it('[P2-2] Phase transition clears summonerBossId on surviving previous-phase escorts and updates activeTetherCount', () => {
    const veilcasterSpec = makeWardenSpec(10);
    const state = createSimState(409, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 800,
        critChance: 0,
        fireRate: 30,
        projectileSpeed: 2800,
        spreadRad: 0,
        maxHeat: 10000,
        heatPerShot: 0,
      },
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, veilcasterSpec, TURRET_X, [], BOSS_ENGAGE_Y);
    boss.entranceComplete = true;

    // Step 1 tick idle to trigger Phase 1 entrance summons
    stepSim(state, IDLE_INPUT);
    const phase1Escorts = state.ashers.filter(
      (a) => !a.isBoss && a.summonerBossId === boss.id,
    );
    expect(phase1Escorts.length).toBeGreaterThan(0);

    // Move Phase 1 escorts safely to the far side so bullets aimed at Boss won't hit them
    for (let i = 0; i < phase1Escorts.length; i += 1) {
      phase1Escorts[i]!.x = ROAD_LEFT + 20 + i * 24;
      phase1Escorts[i]!.y = 200;
      phase1Escorts[i]!.speed = 0;
      phase1Escorts[i]!.vy = 0;
    }

    // Fire directly at Boss until Phase 1 -> Phase 2 transition fires
    let transitioned = false;
    for (let t = 0; t < 180; t += 1) {
      const evs = stepSim(state, {
        aimX: boss.x,
        aimY: boss.y,
        holdFire: true,
      });
      if (evs.some((e) => e.type === 'boss_phase_change' && e.targetId === boss.id)) {
        transitioned = true;
        break;
      }
    }
    expect(transitioned).toBe(true);
    expect(boss.formIndex).toBe(2);

    // All surviving Phase 1 escorts MUST have summonerBossId cleared
    for (const oldEscort of phase1Escorts) {
      expect(oldEscort.hp).toBeGreaterThan(0);
      expect(oldEscort.summonerBossId).toBeUndefined();
    }

    // Any newly linked escorts in Phase 2 must exclude Phase 1 escorts
    const phase1IdSet = new Set(phase1Escorts.map((e) => e.id));
    const phase2Escorts = state.ashers.filter(
      (a) => !a.isBoss && a.summonerBossId === boss.id,
    );
    for (const p2 of phase2Escorts) {
      expect(phase1IdSet.has(p2.id)).toBe(false);
    }
    // Veilcaster Phase 2 has no shieldTether: activeTetherCount & shieldTetherReduction must be 0
    expect(boss.shieldTetherReduction).toBe(0);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);

    // Also verify maxLinks <= 0 parity guard on O(1) computeShieldTetherReduction
    const syntheticTetherBoss = {
      ...boss,
      phaseTransitionTicks: 0,
      shieldTetherReduction: 0.45,
      shieldTetherMaxLinks: 0,
      activeTetherCount: 2,
    };
    expect(computeShieldTetherReduction(state, syntheticTetherBoss)).toBe(0);

    // Unconditionally verify transitioning into a shieldTether-enabled phase ignores surviving prior-phase escorts
    const veilcasterDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const tetheredNextPhase: TidebringerPhaseDef = {
      ...veilcasterDef.phases[1]!,
      phaseIndex: 3,
      transitionStaggerSec: 0,
      shieldTether: { bossDamageReduction: 0.45, maxLinks: 2 },
      summon: {
        ashlingId: 'ash-mite',
        onEnterCount: 2,
        periodicCount: 0,
        intervalSec: 0,
        maxTotalSummons: 2,
        flankOffset: 65,
      },
    };
    const priorEscortsSnapshot = state.ashers.filter((a) => !a.isBoss && a.hp > 0);
    const priorIdSet = new Set(priorEscortsSnapshot.map((a) => a.id));
    const dummyHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };
    transitionTidebringerPhase(state, boss, veilcasterDef, tetheredNextPhase, [], dummyHelpers);

    for (const prior of priorEscortsSnapshot) {
      expect(prior.hp).toBeGreaterThan(0);
      expect(prior.summonerBossId).toBeUndefined();
    }
    const newPhaseEscorts = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id,
    );
    expect(newPhaseEscorts.length).toBe(2);
    for (const esc of newPhaseEscorts) {
      expect(priorIdSet.has(esc.id)).toBe(false);
    }
    expect(boss.activeTetherCount).toBe(2);
    expect(computeShieldTetherReduction(state, boss)).toBe(0.45);

    // Kill ONLY the 2 new-phase escorts while prior-phase escorts survive -> tether drops to 0
    boss.x = ROAD_RIGHT - boss.radius - 2;
    boss.y = 220;
    for (const prior of priorEscortsSnapshot) {
      prior.x = ROAD_LEFT + 20;
      prior.y = 200;
      prior.speed = 0;
      prior.vy = 0;
    }
    for (const esc of newPhaseEscorts) {
      esc.x = TURRET_X;
      esc.y = 420;
      esc.hp = 1;
      esc.shield = 0;
      esc.speed = 0;
      esc.vy = 0;
    }
    for (let t = 0; t < 40 && newPhaseEscorts.some((e) => e.hp > 0); t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 420, holdFire: true });
    }
    expect(newPhaseEscorts.every((e) => e.hp <= 0)).toBe(true);
    expect(priorEscortsSnapshot.every((e) => e.hp > 0)).toBe(true);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);
  });

  it('[P2-4] ranged_barrage cancels cleanly without damage or trigger event when Boss is knocked outside rangeWorld at telegraph end', () => {
    const veilcasterSpec = makeWardenSpec(10);
    const state = createSimState(410, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, veilcasterSpec, TURRET_X, [], BOSS_ENGAGE_Y);
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;

    // Find the Veilcaster phase that uses ranged_barrage (Phase 1, 2, or 3)
    let telegraphStarted = false;
    for (let form = 1; form <= 3 && !telegraphStarted; form += 1) {
      boss.formIndex = form;
      boss.telegraphKind = null;
      boss.telegraphTicksLeft = 0;
      boss.telegraphTotalTicks = 0;
      boss.y = DEFENSE_LINE_Y - 120;
      boss.pressureCooldownTicks = 1;
      stepSim(state, IDLE_INPUT);
      if (boss.telegraphKind === 'ranged_barrage') {
        telegraphStarted = true;
      }
    }
    expect(telegraphStarted).toBe(true);
    const telegraphTotalTicks = boss.telegraphTotalTicks ?? 0;
    expect(telegraphTotalTicks).toBeGreaterThan(0);

    // Advance telegraph down to 1 tick remaining while still in range
    while ((boss.telegraphTicksLeft ?? 0) > 1) {
      stepSim(state, IDLE_INPUT);
    }
    expect(boss.telegraphKind).toBe('ranged_barrage');
    expect(boss.telegraphTicksLeft).toBe(1);

    // Knock Boss far out of rangeWorld right before telegraph completes
    boss.y = BOSS_ENGAGE_Y;
    const hpBefore = state.hp;
    const breachedBefore = state.tideState.breachedInTide;

    const finalEvents = stepSim(state, IDLE_INPUT);

    expect(state.hp).toBe(hpBefore);
    expect(state.tideState.breachedInTide).toBe(breachedBefore);
    expect(
      finalEvents.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'ranged_barrage' &&
          e.phase === 'trigger',
      ),
    ).toBe(false);
    expect(
      finalEvents.some((e) => e.type === 'turret_hit' && e.targetId === boss.id),
    ).toBe(false);
    expect(boss.telegraphKind).toBeNull();
    expect(boss.telegraphTicksLeft).toBe(0);
    expect(boss.telegraphTotalTicks).toBe(0);
    expect(boss.pressureCooldownTicks).toBe(telegraphTotalTicks);
  });

  it('[Commit #6 P1-Class5] applyTurretHeatFlare does not add heat or extend overheat lockout while turret is already overheated', () => {
    const ironspineSpec = makeWardenSpec(5);
    const state = createSimState(601, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 9999,
        critChance: 0,
        spreadRad: 0,
        projectileSpeed: 6000,
        maxHeat: 100,
        coolRate: 20,
        overheatCoolRate: 20,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, ironspineSpec, TURRET_X, [], 490);
    boss.entranceComplete = true;
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    transitionTidebringerPhase(state, boss, ironDef, ironDef.phases[1]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;

    // 1) While turret is already overheated, heat_flare trigger must NOT add heat or extend lockout
    state.turret.overheated = true;
    state.turret.heat = 50;
    state.turret.overheatExtraLockTicks = 0;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;

    const overheatEvents = stepSim(state, IDLE_INPUT);
    expect(
      overheatEvents.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'heat_flare' &&
          e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(state.turret.overheated).toBe(true);
    // Turret cooled normally for 1 tick without +14 flare heat being stacked onto active overheat
    expect(state.turret.heat).toBeLessThan(50);
    expect(state.turret.heat).toBeCloseTo(50 - 20 * FIXED_DT, 4);

    // 2) Non-overheated turret still receives +14 flare heat and enters overheat at maxHeat
    state.turret.overheated = false;
    state.turret.heat = 90;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;

    const normalEvents = stepSim(state, IDLE_INPUT);
    expect(normalEvents.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
    expect(state.turret.overheated).toBe(true);
  });

  it('[Commit #6 P2-Class1] wall-camping Boss hit by tiny knockback beside an adjacent grunt does not teleport 44-46px backward', () => {
    const cases = [
      { label: 'Ironspine (r=44)', spec: makeWardenSpec(5) },
      { label: 'Veilcaster (r=46)', spec: makeWardenSpec(10) },
    ];

    for (const tc of cases) {
      const state = createSimState(602, {
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 10,
          critChance: 0,
          fireRate: 20,
          projectileSpeed: 6000,
          spreadRad: 0,
          knockback: 15,
          maxHeat: 1000,
          heatPerShot: 0,
        },
        tideProvider: makeEmptyHoldProvider(),
      });

      const boss = spawnAsherFromSpec(state, tc.spec, TURRET_X, [], DEFENSE_LINE_Y);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.speed = 0;
      boss.vy = 0;
      boss.kbResist = 0.9; // Net knockback push = 15 * 0.1 = 1.5px
      boss.meleeAttackCooldownTicks = 999;

      // Place an adjacent grunt inside Boss overlap radius at (TURRET_X, DEFENSE_LINE_Y - 1.5)
      // so resolveKnockbackPlacement enters its overlap-resolution path with grunt in settled[].
      const gruntSpec: AsherSpec = {
        ...DEFAULT_ASHER_SPEC,
        id: 'wall_blocker_grunt',
        radius: 12,
        speed: 0,
        maxHp: 500,
      };
      const grunt = spawnAsherFromSpec(
        state,
        gruntSpec,
        TURRET_X + 32,
        [],
        DEFENSE_LINE_Y - 24,
      );
      grunt.vy = 0;

      // Aim at Boss's left shoulder so the projectile hits Boss ONLY (leaving grunt in settled[])
      let hitLanded = false;
      for (let t = 0; t < 20; t += 1) {
        const evs = stepSim(state, {
          aimX: boss.x - 24,
          aimY: boss.y,
          holdFire: t === 0,
        });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
          hitLanded = true;
          break;
        }
      }

      expect(hitLanded, tc.label).toBe(true);
      // Boss must NOT teleport 44-46px backward to defenseLineY - radius (776 / 774) on a 1.5px push
      expect(boss.y, `${tc.label} teleported off wall to y=${boss.y}`).toBeGreaterThanOrEqual(
        DEFENSE_LINE_Y - 8,
      );
      expect(boss.y, tc.label).toBeLessThanOrEqual(DEFENSE_LINE_Y);
    }
  });

  it('[Commit #6 P2-Class3 / Commit #89D R57-C5-2] Ironspine Phase 3 parked at defenseLineY keeps lunge_surge telegraphs alive for chargeInterrupt wall pushback and still triggers cleanly off-wall', () => {
    const ironspineSpec = makeWardenSpec(5);
    const state = createSimState(603, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, ironspineSpec, TURRET_X, [], DEFENSE_LINE_Y);
    boss.entranceComplete = true;
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    transitionTidebringerPhase(state, boss, ironDef, ironDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    boss.phaseTransitionTicks = 0;
    boss.y = DEFENSE_LINE_Y;
    boss.pressureCooldownTicks = 1;
    boss.meleeAttackCooldownTicks = 999;

    const parkedSurgeEvents: SimEvent[] = [];
    for (let t = 0; t < 120; t += 1) {
      boss.meleeAttackCooldownTicks = 999;
      const evs = stepSim(state, IDLE_INPUT);
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'lunge_surge') {
          parkedSurgeEvents.push(ev);
        }
      }
    }

    // [R57-C5-2] Wall-pinned lunge_surge Bosses still telegraph & complete surge cleanly so players can
    // charge_interrupt and push them 70u upward off the defense line instead of losing counterplay forever.
    expect(
      parkedSurgeEvents.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'telegraph',
      ),
    ).toBe(true);
    expect(
      parkedSurgeEvents.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(boss.y).toBe(DEFENSE_LINE_Y);

    // Once knocked back off defenseLineY with cooldown ready, Ironspine also initiates lunge_surge cleanly
    boss.y = DEFENSE_LINE_Y - 40;
    boss.telegraphKind = null;
    boss.surgeTicksLeft = 0;
    boss.pressureCooldownTicks = 1;
    let resumedTelegraph = false;
    for (let t = 0; t < 5; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'lunge_surge' &&
            e.phase === 'telegraph',
        )
      ) {
        resumedTelegraph = true;
        break;
      }
    }
    expect(resumedTelegraph).toBe(true);
    expect(boss.telegraphKind).toBe('lunge_surge');
  });

  it('[Commit #6 Live-16784 Class5] Veilcaster Phase 2 & 3 open ranged_barrage with 0.35x interval lead while keeping full interval for subsequent barrages', () => {
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const p2 = veilDef.phases[1]!;
    const p3 = veilDef.phases[2]!;
    expect(p2.pressure?.kind).toBe('ranged_barrage');
    expect(p3.pressure?.kind).toBe('ranged_barrage');
    if (p2.pressure?.kind !== 'ranged_barrage' || p3.pressure?.kind !== 'ranged_barrage') {
      throw new Error('Expected ranged_barrage on Veilcaster P2 and P3');
    }

    const expectedP2Lead = Math.max(1, Math.round(p2.pressure.intervalSec * 0.35 * TICK_RATE));
    const expectedP3Lead = Math.max(1, Math.round(p3.pressure.intervalSec * 0.35 * TICK_RATE));
    const expectedP3Full = Math.max(1, Math.round(p3.pressure.intervalSec * TICK_RATE));

    const state = createSimState(604, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const boss = spawnAsherFromSpec(state, makeWardenSpec(10), TURRET_X, [], 500);
    boss.entranceComplete = true;
    const dummyHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };

    // Phase 2 opening lead (~1.82s = 109 ticks instead of 312 ticks)
    transitionTidebringerPhase(state, boss, veilDef, p2, [], dummyHelpers);
    expect(boss.pressureCooldownTicks).toBe(expectedP2Lead);

    // Phase 3 opening lead (~1.68s = 101 ticks), followed by full 4.8s (288 ticks) cadence
    transitionTidebringerPhase(state, boss, veilDef, p3, [], dummyHelpers);
    expect(boss.pressureCooldownTicks).toBe(expectedP3Lead);

    state.ashers = [boss];
    boss.y = 500;
    boss.speed = 0;
    boss.vy = 0;

    const staggerTicks = Math.round(p3.transitionStaggerSec * TICK_RATE);
    const startTick = state.tick;
    const teleTicks: number[] = [];
    const triggerTicks: number[] = [];

    for (let t = 0; t < 600 && triggerTicks.length < 2; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'ranged_barrage') {
          if (ev.phase === 'telegraph') {
            teleTicks.push(ev.tick);
          } else if (ev.phase === 'trigger') {
            triggerTicks.push(ev.tick);
          }
        }
      }
    }

    expect(teleTicks.length).toBe(2);
    expect(triggerTicks.length).toBe(2);
    // phaseTransitionTicks decrements at tick start before stepTidebringerAbilities,
    // so stagger suppresses (staggerTicks - 1) ticks and the first telegraph fires after +expectedP3Lead ticks
    expect(teleTicks[0]! - startTick).toBe(staggerTicks - 1 + expectedP3Lead);
    // Subsequent barrage uses full intervalSec (288 ticks)
    expect(teleTicks[1]! - triggerTicks[0]!).toBe(expectedP3Full);
  });

  it('[Commit #6 Balance Parity Class5] tools/balance/sim.ts honors stagger invulnerability, heat_flare post-trigger interval, ranged_barrage 0.35x lead & out-of-range telegraph cancel', () => {
    const baseData = {
      turrets: TURRETS,
      cards: UPGRADE_CARDS,
      ashlings: ASHLINGS,
      tides: TIDES,
      tidebringers: TIDEBRINGERS,
    };
    const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
    const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
    const ironBase = TIDEBRINGERS[0]!;
    const veilBase = TIDEBRINGERS[1]!;

    const emptyBossTide: TideDef = {
      tideNumber: 1,
      label: '第1潮·首领一致测试',
      phase: 'onboarding',
      isEliteTide: true,
      hpScale: 1,
      groups: [],
    };

    // 5a) tbStaggerTimer invulnerability prevents killing boss during transitionStaggerSec
    const staggerTurret: TurretDef = {
      ...ridgeBase,
      stats: {
        ...ridgeBase.stats,
        damage: 200,
        fireRate: 4,
        heatPerShot: 0,
        critChance: 0,
        knockback: 0,
        range: 1100,
      },
    };
    const staggerPhase1: TidebringerPhaseDef = {
      ...ironBase.phases[0],
      transitionStaggerSec: 4.0,
      speed: 0,
      stopRange: 500,
      shieldGrantRatio: 0,
      pressure: undefined,
    };
    const staggerBoss: TidebringerDef = {
      ...ironBase,
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 50,
      contactDamage: 0,
      phases: [
        staggerPhase1,
        { ...staggerPhase1, phaseIndex: 2, hpThresholdRatio: 0.65, transitionStaggerSec: 0 },
        { ...staggerPhase1, phaseIndex: 3, hpThresholdRatio: 0.3, transitionStaggerSec: 0 },
      ],
    };
    const staggerRes = simulateRun({
      data: {
        ...baseData,
        turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? staggerTurret : t)),
        tides: [emptyBossTide],
        tidebringers: [staggerBoss],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      enableDraft: false,
    });
    expect(staggerRes.won).toBe(true);
    expect(staggerRes.tideStats[0]!.durationSec).toBeGreaterThanOrEqual(4.0);

    // 5b) heat_flare post-trigger intervalSec cadence (2.0s lead + 1.0s tele -> trigger at 3.0s;
    // next trigger is 2.0s + 1.0s later at 6.0s, NOT 5.0s, so a 5.5s killer sees exactly 1 overheat)
    const flareTurret: TurretDef = {
      ...ridgeBase,
      stats: {
        ...ridgeBase.stats,
        damage: 0.001,
        fireRate: 0.001,
        heatPerShot: 0,
        coolPerSec: 1,
        overheatLockSec: 0.5,
        knockback: 0,
        critChance: 0,
      },
      hull: { maxHp: 100, tideClearRepair: 0 },
    };
    const timedKiller: AshlingDef = {
      ...draggerBase,
      hp: 9999,
      speed: 40_000,
      attackRange: 900,
      contactDamage: 500,
      attackCooldownSec: 0.1,
    };
    const flarePhase1: TidebringerPhaseDef = {
      ...ironBase.phases[1],
      phaseIndex: 1,
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 0,
      stopRange: 500,
      shieldGrantRatio: 0,
      summon: undefined,
      pressure: {
        kind: 'heat_flare',
        intervalSec: 2.0,
        telegraphSec: 1.0,
        turretHeatAdd: 100,
      },
    };
    const flareBoss: TidebringerDef = {
      ...ironBase,
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 99999,
      contactDamage: 0,
      phases: [
        flarePhase1,
        { ...flarePhase1, phaseIndex: 2, hpThresholdRatio: 0.65 },
        { ...flarePhase1, phaseIndex: 3, hpThresholdRatio: 0.3 },
      ],
    };
    const flareTide: TideDef = {
      ...emptyBossTide,
      groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 5.5, intervalSec: 1 }],
    };
    const flareRes = simulateRun({
      data: {
        ...baseData,
        turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? flareTurret : t)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? timedKiller : a)),
        tides: [flareTide],
        tidebringers: [flareBoss],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      enableDraft: false,
    });
    expect(flareRes.won).toBe(false);
    expect(flareRes.telemetry.overheats).toBe(1);

    // 5c-i) ranged_barrage opens at 0.35 * intervalSec upon phase transition
    const leadTurret: TurretDef = {
      ...ridgeBase,
      stats: {
        ...ridgeBase.stats,
        damage: 10,
        fireRate: 0.001, // fires once at t=0.05s to push Boss into P2, then stays idle
        heatPerShot: 0,
        critChance: 0,
        knockback: 0,
        spreadDeg: 0,
        heatSpreadDeg: 0,
        range: 1100,
      },
      hull: { maxHp: 100, tideClearRepair: 0 },
    };
    const leadP1: TidebringerPhaseDef = {
      ...veilBase.phases[0],
      transitionStaggerSec: 0,
      speed: 0,
      stopRange: 300,
      shieldGrantRatio: 0,
      summon: undefined,
      shieldTether: undefined,
      pressure: undefined,
    };
    const leadP2: TidebringerPhaseDef = {
      ...veilBase.phases[1],
      hpThresholdRatio: 0.95,
      transitionStaggerSec: 0,
      speed: 0,
      stopRange: 300,
      shieldGrantRatio: 0,
      summon: undefined,
      pressure: {
        kind: 'ranged_barrage',
        range: 1050,
        intervalSec: 10.0,
        telegraphSec: 0.5,
        projectileCount: 1,
        damagePerHit: 500,
      },
    };
    const leadBoss: TidebringerDef = {
      ...veilBase,
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 100,
      contactDamage: 0,
      phases: [leadP1, leadP2, { ...leadP2, phaseIndex: 3, hpThresholdRatio: 0.3 }],
    };
    const leadRes = simulateRun({
      data: {
        ...baseData,
        turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? leadTurret : t)),
        tides: [emptyBossTide],
        tidebringers: [leadBoss],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      enableDraft: false,
    });
    expect(leadRes.won).toBe(false);
    // 0.35 * 10.0s lead + 0.5s telegraph = ~4.05s (old full 10.0s lead took ~10.55s)
    expect(leadRes.tideStats[0]!.durationSec).toBeLessThanOrEqual(4.5);

    // 5c-ii) ranged_barrage cancels with telegraphSec retry if Boss is knocked outside range before telegraph ends
    const kbTurret: TurretDef = {
      ...ridgeBase,
      stats: {
        ...ridgeBase.stats,
        damage: 1,
        fireRate: 0.8, // fires at t=0.05s, 1.30s (mid-telegraph!), 2.55s (kills boss)
        heatPerShot: 0,
        critChance: 0,
        knockback: 200,
        spreadDeg: 0,
        heatSpreadDeg: 0,
        range: 1100,
      },
      hull: { maxHp: 100, tideClearRepair: 0 },
    };
    const cancelPhase1: TidebringerPhaseDef = {
      ...veilBase.phases[1],
      phaseIndex: 1,
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 100,
      stopRange: 0,
      shieldGrantRatio: 0,
      knockbackResist: 0,
      summon: undefined,
      pressure: {
        kind: 'ranged_barrage',
        range: 920,
        intervalSec: 0.5,
        telegraphSec: 1.0,
        projectileCount: 1,
        damagePerHit: 500,
      },
    };
    const cancelBoss: TidebringerDef = {
      ...veilBase,
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 3,
      contactDamage: 0,
      phases: [
        cancelPhase1,
        { ...cancelPhase1, phaseIndex: 2, hpThresholdRatio: 0.2 },
        { ...cancelPhase1, phaseIndex: 3, hpThresholdRatio: 0.1 },
      ],
    };
    const cancelRes = simulateRun({
      data: {
        ...baseData,
        turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? kbTurret : t)),
        tides: [emptyBossTide],
        tidebringers: [cancelBoss],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      enableDraft: false,
    });
    expect(cancelRes.won).toBe(true);
    expect(cancelRes.telemetry.hullDamageTaken).toBe(0);
  });

  it('[Commit #6 R23-5] off-screen untargetable escorts above TOP_ENGAGE_Y do not sustain Veilcaster shield_tether DR', () => {
    const state = createSimState(605, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 100,
        critChance: 0,
        fireRate: 20,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, makeWardenSpec(10), TURRET_X, [], 260);
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.shield = 0;
    boss.hardness = 0;
    boss.speed = 0;
    boss.vy = 0;
    boss.summonCooldownTicks = 9999;

    // Place a linked fissure-husk escort completely off-screen above TOP_ENGAGE_Y (y + r = 65 <= 74)
    const huskSpec = makeDataAsherSpec('fissure-husk');
    const escort = spawnAsherFromSpec(
      state,
      { ...huskSpec, radius: 15, speed: 0 },
      TURRET_X + 90,
      [],
      50,
    );
    escort.summonerBossId = boss.id;
    expect(escort.y + escort.radius).toBeLessThanOrEqual(TOP_ENGAGE_Y);

    // Off-screen escort MUST NOT count toward shield tether links or grant -45% DR
    expect(countLiveShieldTethers(state, boss)).toBe(0);
    stepSim(state, IDLE_INPUT);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);

    // Confirm real projectile deals full unreduced 100 damage while escort is untargetable off-screen
    const hpBeforeOffscreenHit = boss.hp;
    let offscreenHit = false;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
        offscreenHit = true;
        break;
      }
    }
    expect(offscreenHit).toBe(true);
    expect(hpBeforeOffscreenHit - boss.hp).toBe(100);

    // Once the escort crosses TOP_ENGAGE_Y into targetable playfield, tether activates cleanly
    escort.y = TOP_ENGAGE_Y - escort.radius + 2;
    expect(escort.y + escort.radius).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(countLiveShieldTethers(state, boss)).toBe(1);
    stepSim(state, IDLE_INPUT);
    expect(boss.activeTetherCount).toBe(1);
    expect(computeShieldTetherReduction(state, boss)).toBe(0.45);
  });

  it('[R3 P1-1] standoff Phase 2 Boss parked at defenseLineY skips melee, phase transition resets meleeAttackCooldownTicks to 0.5x interval, and near-wall ash-mites spawn >= 72px from wall', () => {
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const state = createSimState(701, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, makeWardenSpec(5), TURRET_X, [], DEFENSE_LINE_Y);
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.meleeAttackCooldownTicks = 0;

    const fullMeleeInterval = boss.meleeAttackIntervalTicks ?? 120;
    const expectedHalfCooldown = Math.max(1, Math.round(fullMeleeInterval * 0.5));

    // Phase 1 -> Phase 2 (standoff stopRange > 0) while parked at defenseLineY
    const p2Events: SimEvent[] = [];
    transitionTidebringerPhase(state, boss, ironDef, ironDef.phases[1]!, p2Events, {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });

    // 1) Stale 0 meleeAttackCooldownTicks must be reset to 0.5x interval on phase transition
    expect(boss.meleeAttackCooldownTicks).toBe(expectedHalfCooldown);
    expect(boss.stopRange).toBeGreaterThan(0);

    // 2) Near-wall Phase 2 ash-mite flank summons must leave >= 72px (>= 1.0s reaction time) from defenseLineY
    const p2Mites = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(p2Mites.length).toBe(3);
    for (const mite of p2Mites) {
      expect(mite.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - Math.max(mite.radius + 8, 72));
      expect((DEFENSE_LINE_Y - mite.y) / mite.speed).toBeGreaterThanOrEqual(1.0);
      expect(Math.hypot(mite.x - boss.x, mite.y - boss.y)).toBeGreaterThanOrEqual(
        (boss.radius + mite.radius) * 0.95 - 1e-6,
      );
    }

    // 3) Remove mites and run 180 ticks past stagger in standoff Phase 2 while parked at defenseLineY:
    // Boss MUST NOT melee-slam during standoff stopRange > 0
    state.ashers = [boss];
    boss.summonCooldownTicks = 9999;
    const hpBeforeStandoff = state.hp;
    let standoffMeleeHits = 0;
    for (let t = 0; t < 180; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      for (const ev of evs) {
        if (ev.type === 'turret_hit' && ev.targetId === boss.id) {
          standoffMeleeHits += 1;
        }
      }
    }
    expect(boss.phaseTransitionTicks).toBe(0);
    expect(standoffMeleeHits).toBe(0);
    expect(state.hp).toBe(hpBeforeStandoff);

    // 4) Transition into Phase 3 (stopRange === 0) at defenseLineY: melee cooldown resets to 0.5x (no instant tick-1 slam)
    // [R29-S2] Phase 2 standoff transition recoiled Boss off wall; reposition at defenseLineY to test P3 wall-melee cooldown
    boss.y = DEFENSE_LINE_Y;
    boss.meleeAttackCooldownTicks = 0;
    transitionTidebringerPhase(state, boss, ironDef, ironDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    expect(boss.stopRange).toBe(0);
    expect(boss.meleeAttackCooldownTicks).toBe(expectedHalfCooldown);
    boss.phaseTransitionTicks = 0;

    // First (expectedHalfCooldown - 1) ticks must NOT strike; exact tick expectedHalfCooldown strikes
    const hpBeforeP3 = state.hp;
    for (let t = 0; t < expectedHalfCooldown - 1; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      expect(evs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)).toBe(false);
    }
    expect(state.hp).toBe(hpBeforeP3);
    const strikeEvs = stepSim(state, IDLE_INPUT);
    expect(strikeEvs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)).toBe(true);
    expect(state.hp).toBe(hpBeforeP3 - boss.contactDamage);
  });

  it('[R3 P2-1] spawnTidebringerSummons clamps minY >= 108 + radius + 2 so rear-row escorts never hide beneath Top Boss HP Bar', () => {
    const cases = [
      { label: 'Ironspine ash-mite (r=10)', bossTide: 5, ashlingId: 'ash-mite' },
      { label: 'Veilcaster fissure-husk (r=15)', bossTide: 10, ashlingId: 'fissure-husk' },
    ];

    for (const tc of cases) {
      const state = createSimState(702, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const boss = spawnAsherFromSpec(state, makeWardenSpec(tc.bossTide), TURRET_X, [], BOSS_ENGAGE_Y);
      boss.entranceComplete = true;

      // Pack forward and center-band rows so the summon MUST fall back to the rear row above boss.y
      const blockerSpec: AsherSpec = {
        ...DEFAULT_ASHER_SPEC,
        id: 'top_row_blocker',
        radius: 22,
        speed: 0,
      };
      for (const rowY of [boss.y + 6, boss.y + boss.radius + 19, boss.y + boss.radius + 39, boss.y + boss.radius + 71]) {
        for (let bx = ROAD_LEFT + 22; bx <= ROAD_RIGHT - 22; bx += 36) {
          if (Math.hypot(bx - boss.x, rowY - boss.y) >= (boss.radius + 22) * 0.95) {
            spawnAsherFromSpec(state, blockerSpec, bx, [], rowY);
          }
        }
      }

      const spawned = spawnTidebringerSummons(
        state,
        boss,
        {
          ashlingId: tc.ashlingId,
          onEnterCount: 2,
          periodicCount: 0,
          intervalSec: 10,
          maxTotalSummons: 4,
          flankOffset: 0,
        },
        2,
        [],
        {
          // Force rear-row placement (second candidate row)
          findBestLateralX: (baseX, candY) => (candY < boss.y - 12 ? baseX : null),
          minClearanceToAshers: () => 50,
        },
      );
      expect(spawned, tc.label).toBe(2);
      const escorts = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
      expect(escorts.length, tc.label).toBe(2);
      for (const esc of escorts) {
        expect(esc.y, tc.label).toBeGreaterThanOrEqual(Math.max(TOP_ENGAGE_Y, 108) + esc.radius + 2);
        expect(esc.y - esc.radius, tc.label).toBeGreaterThanOrEqual(110);
      }
    }
  });

  it('[R3 P1-2 / Commit #89D R57-C5-2] populates TurretHitEvent.attackKind on breach/spit/melee/barrage and keeps Phase 3 ranged_barrage telegraph & completion alive at defenseLineY', () => {
    const state = createSimState(703, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });

    // 1) Standard non-boss breach -> attackKind: 'breach'
    const crawler = spawnAsherFromSpec(
      state,
      makeDataAsherSpec('ash-dragger'),
      TURRET_X - 80,
      [],
      DEFENSE_LINE_Y - 0.1,
    );
    const breachEvs = stepSim(state, IDLE_INPUT);
    const breachHit = breachEvs.find((e) => e.type === 'turret_hit' && e.targetId === crawler.id);
    expect(breachHit?.type).toBe('turret_hit');
    if (breachHit?.type === 'turret_hit') {
      expect(breachHit.attackKind).toBe('breach');
    }

    // 2) Ranged spitter attack -> attackKind: 'spit'
    const spitterSpec = makeDataAsherSpec('ember-spitter');
    const spitterStopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 200);
    const spitter = spawnAsherFromSpec(state, spitterSpec, TURRET_X + 80, [], spitterStopY);
    spitter.rangedCooldownTicks = 1;
    const spitEvs = stepSim(state, IDLE_INPUT);
    const spitHit = spitEvs.find((e) => e.type === 'turret_hit' && e.targetId === spitter.id);
    expect(spitHit?.type).toBe('turret_hit');
    if (spitHit?.type === 'turret_hit') {
      expect(spitHit.attackKind).toBe('spit');
    }
    state.ashers = [];

    // 3) Veilcaster Phase 3: ranged_barrage mid-road -> attackKind: 'barrage'
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const boss = spawnAsherFromSpec(state, makeWardenSpec(10), TURRET_X, [], 500);
    boss.entranceComplete = true;
    transitionTidebringerPhase(state, boss, veilDef, veilDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
    boss.y = 500;
    boss.telegraphKind = 'ranged_barrage';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 51;
    const barrageEvs = stepSim(state, IDLE_INPUT);
    const barrageHit = barrageEvs.find((e) => e.type === 'turret_hit' && e.targetId === boss.id);
    expect(barrageHit?.type).toBe('turret_hit');
    if (barrageHit?.type === 'turret_hit') {
      expect(barrageHit.attackKind).toBe('barrage');
    }

    // 4) [R57-C5-2] Veilcaster Phase 3 parked at defenseLineY:
    //    melee fires with attackKind: 'melee' between barrages, while wall ranged_barrage pauses melee
    //    during telegraph/trigger (no double-dip) and keeps 4% chargeInterrupt + 65u wall pushback alive
    boss.y = DEFENSE_LINE_Y;
    boss.telegraphKind = null;
    boss.telegraphTicksLeft = 0;
    boss.pressureCooldownTicks = 999;
    boss.meleeAttackCooldownTicks = 1;

    const meleeEvs = stepSim(state, IDLE_INPUT);
    const meleeHit = meleeEvs.find((e) => e.type === 'turret_hit' && e.targetId === boss.id);
    expect(meleeHit?.type).toBe('turret_hit');
    if (meleeHit?.type === 'turret_hit') {
      expect(meleeHit.attackKind).toBe('melee');
    }

    boss.pressureCooldownTicks = 1;
    boss.meleeAttackCooldownTicks = 1;
    const barrageStartEvs = stepSim(state, IDLE_INPUT);
    expect(boss.telegraphKind).toBe('ranged_barrage');
    expect(
      barrageStartEvs.some(
        (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      ),
    ).toBe(false);

    let parkedBarrageTriggers = 0;
    for (let t = 0; t < 120; t += 1) {
      boss.meleeAttackCooldownTicks = 999;
      const evs = stepSim(state, IDLE_INPUT);
      for (const ev of evs) {
        if (
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'ranged_barrage' &&
          ev.phase === 'trigger'
        ) {
          parkedBarrageTriggers += 1;
        }
      }
    }
    expect(parkedBarrageTriggers).toBeGreaterThanOrEqual(1);

    // 5) Once knocked back off defenseLineY with cooldown ready, Veilcaster cleanly initiates ranged_barrage
    boss.y = DEFENSE_LINE_Y - 40;
    boss.telegraphKind = null;
    boss.pressureCooldownTicks = 1;
    let resumedBarrage = false;
    for (let t = 0; t < 5; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'ranged_barrage' &&
            e.phase === 'telegraph',
        )
      ) {
        resumedBarrage = true;
        break;
      }
    }
    expect(resumedBarrage).toBe(true);

    // 6) [R57-C5-2] In-flight ranged_barrage telegraph at defenseLineY completes and fires 'barrage' instead of silently aborting
    boss.telegraphKind = 'ranged_barrage';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 51;
    boss.y = DEFENSE_LINE_Y;
    boss.meleeAttackCooldownTicks = 999;
    const hpBeforeArrival = state.hp;
    const arrivalEvs = stepSim(state, IDLE_INPUT);
    expect(state.hp).toBe(hpBeforeArrival - 9);
    expect(
      arrivalEvs.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'ranged_barrage' &&
          e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(
      arrivalEvs.some((e) => e.type === 'turret_hit' && e.attackKind === 'barrage'),
    ).toBe(true);
    expect(boss.telegraphKind).toBeNull();
  });

  it('[R3 P1-5] summon & split placement uses spatial grid (no O(N^2) distant-unit scans), stays overlap-free, deterministic, and safe alongside same-tick knockback', () => {
    const buildCrowdState = (seed: number) => {
      const state = createSimState(seed, {
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 200,
          critChance: 0,
          fireRate: 60,
          projectileSpeed: 6000,
          spreadRad: 0,
          knockback: 35,
          maxHeat: 1000,
          heatPerShot: 0,
        },
        tideProvider: makeEmptyHoldProvider(),
      });

      // Spawn 140 distant moving units near y=160..390 (well away from y=650 / y=560)
      const distantSpec: AsherSpec = {
        ...DEFAULT_ASHER_SPEC,
        id: 'distant_crowd',
        radius: 10,
        speed: 10,
        maxHp: 500,
      };
      const localBlockerSpec: AsherSpec = {
        ...distantSpec,
        id: 'local_blocker',
        speed: 0,
      };
      const distantAshers: Asher[] = [];
      for (let i = 0; i < 140; i += 1) {
        const col = i % 14;
        const row = Math.floor(i / 14);
        const x = ROAD_LEFT + 18 + col * 30;
        const y = 160 + row * 24;
        const u = spawnAsherFromSpec(state, distantSpec, x, [], y);
        distantAshers.push(u);
      }

      // Pack local blockers around y=580 so split lateral placement evaluates multiple candidates
      const broodX = TURRET_X - 80;
      const bossX = TURRET_X + 80;
      for (let b = 0; b < 10; b += 1) {
        const bx = ROAD_LEFT + 28 + b * 40;
        if (Math.abs(bx - broodX) > 22) {
          const blk = spawnAsherFromSpec(state, localBlockerSpec, bx, [], 580);
          blk.vy = 0;
        }
      }

      // Place a splitter right in the local crowd at (broodX, 580) with low HP
      const broodSpec: AsherSpec = {
        ...makeDataAsherSpec('fissure-husk'),
        maxHp: 20,
        maxShield: 0,
        speed: 0,
      };
      const brood = spawnAsherFromSpec(state, broodSpec, broodX, [], 580);
      brood.vy = 0;

      // Place blockers directly adjacent to brood's split target offsets so lateral search scans candidates
      for (const offset of [-24, 24]) {
        const adj = spawnAsherFromSpec(state, localBlockerSpec, broodX + offset, [], 580);
        adj.vy = 0;
      }

      // Place Ironspine ahead of the blocker row at (bossX, 660) one shot away from Phase 2 summon, with flank blockers
      const boss = spawnAsherFromSpec(state, makeWardenSpec(5), bossX, [], 660);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.shield = 0;
      boss.speed = 0;
      boss.vy = 0;
      boss.hp = Math.ceil(boss.maxHp * 0.65) + 10;
      for (const fdx of [-65, 65]) {
        const flankBlk = spawnAsherFromSpec(state, localBlockerSpec, bossX + fdx, [], 666);
        flankBlk.vy = 0;
      }

      return { state, distantAshers, brood, boss };
    };

    const run1 = buildCrowdState(704);
    const run2 = buildCrowdState(704);

    // Instrument x-coordinate reads on a distant unit at y=160 to verify O(1)-local grid queries
    const probe = run1.distantAshers[0]!;
    let probeXReads = 0;
    let probeXVal = probe.x;
    Object.defineProperty(probe, 'x', {
      configurable: true,
      enumerable: true,
      get() {
        probeXReads += 1;
        return probeXVal;
      },
      set(v: number) {
        probeXVal = v;
      },
    });

    // Measure baseline idle-tick reads of distant probe.x (movement + separation only)
    probeXReads = 0;
    stepSim(run1.state, IDLE_INPUT);
    stepSim(run2.state, IDLE_INPUT);
    const baselineReads = probeXReads;

    // Tick 1: Kill fissure-husk splitter at y=650 (triggers spawnSplitOffspring)
    let splitKilled = false;
    for (let t = 0; t < 10 && !splitKilled; t += 1) {
      probeXReads = 0;
      const evs1 = stepSim(run1.state, { aimX: run1.brood.x, aimY: run1.brood.y, holdFire: t === 0 });
      stepSim(run2.state, { aimX: run2.brood.x, aimY: run2.brood.y, holdFire: t === 0 });
      if (evs1.some((e) => e.type === 'kill' && e.targetId === run1.brood.id)) {
        splitKilled = true;
        // Spatial grid adds at most O(1) reads (projectile grid + placement grid build), NOT O(candidates * rows) (+70+)
        expect(probeXReads - baselineReads).toBeLessThanOrEqual(3);
      }
    }
    expect(splitKilled).toBe(true);
    const splitChildren = run1.state.ashers.filter((a) => a.kind === 'ash-mite');
    expect(splitChildren.length).toBeGreaterThanOrEqual(2);

    // Tick 2: Push Ironspine into Phase 2 at y=560 (triggers spawnTidebringerSummons)
    let bossTransitioned = false;
    for (let t = 0; t < 10 && !bossTransitioned; t += 1) {
      probeXReads = 0;
      const evs1 = stepSim(run1.state, { aimX: run1.boss.x, aimY: run1.boss.y, holdFire: t === 0 });
      stepSim(run2.state, { aimX: run2.boss.x, aimY: run2.boss.y, holdFire: t === 0 });
      if (evs1.some((e) => e.type === 'boss_phase_change' && e.targetId === run1.boss.id)) {
        bossTransitioned = true;
        expect(probeXReads - baselineReads).toBeLessThanOrEqual(3);
      }
    }
    expect(bossTransitioned).toBe(true);
    expect(hashSimState(run1.state)).toBe(hashSimState(run2.state));

    // Verify all summoned escorts are overlap-free with Boss and inside road bounds
    const summonedEscorts = run1.state.ashers.filter(
      (a) => !a.isBoss && a.summonerBossId === run1.boss.id,
    );
    expect(summonedEscorts.length).toBe(3);
    for (const esc of summonedEscorts) {
      expect(esc.x).toBeGreaterThanOrEqual(ROAD_LEFT + esc.radius - 1e-6);
      expect(esc.x).toBeLessThanOrEqual(ROAD_RIGHT - esc.radius + 1e-6);
      expect(Math.hypot(esc.x - run1.boss.x, esc.y - run1.boss.y)).toBeGreaterThanOrEqual(
        (run1.boss.radius + esc.radius) * 0.95 - 1e-6,
      );
    }

    // Verify simultaneous splitter death + neighbor knockback on the same tick via mortar blast never collides grid state
    const kbState = createSimState(705, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        delivery: 'delayed_mortar',
        damage: 80,
        critChance: 0,
        fireRate: 10,
        fuseSec: 0.05,
        blastRadius: 120,
        knockback: 40,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    const kbBrood = spawnAsherFromSpec(
      kbState,
      { ...makeDataAsherSpec('fissure-husk'), maxHp: 20, maxShield: 0, speed: 0 },
      TURRET_X,
      [],
      580,
    );
    kbBrood.vy = 0;
    const kbNeighbor = spawnAsherFromSpec(
      kbState,
      { ...DEFAULT_ASHER_SPEC, id: 'kb_neighbor', maxHp: 500, radius: 14, speed: 0 },
      TURRET_X + 36,
      [],
      580,
    );
    kbNeighbor.vy = 0;

    let mortarDetonated = false;
    for (let t = 0; t < 15 && !mortarDetonated; t += 1) {
      const evs = stepSim(kbState, { aimX: TURRET_X, aimY: 580, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'mortar_detonate')) {
        mortarDetonated = true;
      }
    }
    expect(mortarDetonated).toBe(true);
    expect(kbNeighbor.y).toBeLessThan(580);
    const kbChildren = kbState.ashers.filter((a) => a.kind === 'ash-mite');
    expect(kbChildren.length).toBeGreaterThanOrEqual(2);
    for (const child of kbChildren) {
      expect(Math.hypot(child.x - kbNeighbor.x, child.y - kbNeighbor.y)).toBeGreaterThanOrEqual(
        (child.radius + kbNeighbor.radius) * 0.9 - 1e-6,
      );
    }
  });

  it('[R3 P1-8] burst damage (>= 10% maxHp) or shield shatter during ranged_barrage / lunge_surge telegraph triggers charge_interrupt with full cooldown reset and guards phase/kill/heat_flare', () => {
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const p2Veil = veilDef.phases[1]!;
    const p3Iron = ironDef.phases[2]!;
    if (p2Veil.pressure?.kind !== 'ranged_barrage' || p3Iron.pressure?.kind !== 'lunge_surge') {
      throw new Error('Unexpected tidebringer pressure setup');
    }

    // 1) Multi-hit >= 10% maxHp damage interrupts Veilcaster ranged_barrage
    const state1 = createSimState(706, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 30,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    const vBoss = spawnAsherFromSpec(state1, makeWardenSpec(10), TURRET_X, [], 450);
    vBoss.entranceComplete = true;
    transitionTidebringerPhase(state1, vBoss, veilDef, p2Veil, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state1.ashers = [vBoss];
    vBoss.phaseTransitionTicks = 0;
    vBoss.shield = 0;
    vBoss.armor = 0;
    vBoss.hp = Math.round(vBoss.maxHp * 0.55); // safely between P2 (0.65) and P3 (0.32)
    vBoss.telegraphKind = 'ranged_barrage';
    vBoss.telegraphTicksLeft = 40;
    vBoss.telegraphTotalTicks = 57;

    // [R29-S1] Veilcaster P2 ranged_barrage uses BARRAGE_INTERRUPT_THRESHOLD_RATIO (0.04)
    const thresholdRatio =
      (vBoss.chargeInterruptThresholdRatio ?? 0) > 0 ? vBoss.chargeInterruptThresholdRatio! : 0.1;
    const thresholdDmg = Math.max(1, Math.round(vBoss.maxHp * thresholdRatio));
    const halfPlusShot = Math.ceil(thresholdDmg * 0.6);
    expect(halfPlusShot).toBeLessThan(thresholdDmg);
    expect(halfPlusShot * 2).toBeGreaterThanOrEqual(thresholdDmg);
    state1.turret.spec = { ...state1.turret.spec, damage: halfPlusShot };

    // Hit 1 (< 10% maxHp): accumulates telegraphDamageTaken without interrupting
    let hit1Done = false;
    for (let t = 0; t < 15 && !hit1Done; t += 1) {
      const evs = stepSim(state1, { aimX: vBoss.x, aimY: vBoss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'hit' && e.targetId === vBoss.id)) {
        hit1Done = true;
        expect(
          evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt'),
        ).toBe(false);
      }
    }
    expect(hit1Done).toBe(true);
    expect(vBoss.telegraphKind).toBe('ranged_barrage');
    expect(vBoss.telegraphDamageTaken).toBeCloseTo(halfPlusShot, 6);

    // Hash sensitivity & JSON round-trip for telegraphDamageTaken
    const hashBefore = hashSimState(state1);
    const cloned = JSON.parse(JSON.stringify(state1)) as SimState;
    expect(hashSimState(cloned)).toBe(hashBefore);
    vBoss.telegraphDamageTaken = halfPlusShot + 1;
    expect(hashSimState(state1)).not.toBe(hashBefore);
    vBoss.telegraphDamageTaken = halfPlusShot;
    expect(hashSimState(state1)).toBe(hashBefore);

    // Hit 2 (+halfPlusShot -> >= thresholdDmg): triggers charge_interrupt!
    const expectedVeilFullCd = Math.max(1, Math.round(p2Veil.pressure.intervalSec * TICK_RATE));
    let interrupted = false;
    let interruptVal = 0;
    let yAtInterruptTickStart = vBoss.y;
    for (let t = 0; t < 15 && !interrupted; t += 1) {
      yAtInterruptTickStart = vBoss.y;
      const evs = stepSim(state1, { aimX: vBoss.x, aimY: vBoss.y, holdFire: t === 0 });
      const intr = evs.find(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === vBoss.id,
      );
      if (intr && intr.type === 'boss_ability') {
        interrupted = true;
        interruptVal = intr.value;
      }
    }
    expect(interrupted).toBe(true);
    // [Commit #89K / R60-C5-1] Unshielded stationary Veilcaster P2 barrage interrupt also inflicts
    // 3.5% maxHp bare-core overload backfire (+40 HP on T10 maxHp=1140).
    const expectedVeilP2BareCoreBackfire = Math.round(vBoss.maxHp * 0.035);
    expect(interruptVal).toBe(halfPlusShot * 2 + expectedVeilP2BareCoreBackfire);
    expect(vBoss.telegraphKind).toBeNull();
    expect(vBoss.telegraphTicksLeft).toBe(0);
    expect(vBoss.telegraphTotalTicks).toBe(0);
    expect(vBoss.telegraphDamageTaken).toBe(0);
    expect(vBoss.pressureCooldownTicks).toBe(expectedVeilFullCd);
    expect(vBoss.vy).toBe(0);
    expect(vBoss.y).toBe(yAtInterruptTickStart);
    expect(vBoss.phaseTransitionTicks).toBe(0);

    // Advance 60 ticks idle: no ranged_barrage triggers or hull damage
    const hpBeforeWait = state1.hp;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(state1, IDLE_INPUT);
      expect(
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'ranged_barrage' &&
            e.phase === 'trigger',
        ),
      ).toBe(false);
    }
    expect(state1.hp).toBe(hpBeforeWait);

    // 2) Shield shatter (< 10% maxHp dmg) interrupts Ironspine Phase 3 lunge_surge
    const state2 = createSimState(707, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 25,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    const iBoss = spawnAsherFromSpec(state2, makeWardenSpec(5), TURRET_X, [], 450);
    iBoss.entranceComplete = true;
    transitionTidebringerPhase(state2, iBoss, ironDef, p3Iron, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state2.ashers = [iBoss];
    iBoss.phaseTransitionTicks = 0;
    iBoss.armor = 0;
    iBoss.shieldDamageReduction = 0;
    iBoss.shield = 15; // < 25 dmg, total dmg 25 << 10% of 560 (= 56)
    iBoss.hp = Math.round(iBoss.maxHp * 0.25);
    iBoss.telegraphKind = 'lunge_surge';
    iBoss.telegraphTicksLeft = 30;
    iBoss.telegraphTotalTicks = 45;

    const expectedIronFullCd = Math.max(1, Math.round(p3Iron.pressure.intervalSec * TICK_RATE));
    let shieldInterrupted = false;
    for (let t = 0; t < 15 && !shieldInterrupted; t += 1) {
      const evs = stepSim(state2, { aimX: iBoss.x, aimY: iBoss.y, holdFire: t === 0 });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === iBoss.id,
        )
      ) {
        shieldInterrupted = true;
      }
    }
    expect(shieldInterrupted).toBe(true);
    expect(iBoss.shield).toBe(0);
    expect(iBoss.telegraphKind).toBeNull();
    expect(iBoss.pressureCooldownTicks).toBe(expectedIronFullCd);
    expect(iBoss.vy).toBe(0);

    // 3) Negative guard A: heat_flare telegraph is NOT interrupted by >= 10% damage
    const state3 = createSimState(708, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 80,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    const hfBoss = spawnAsherFromSpec(state3, makeWardenSpec(5), TURRET_X, [], 450);
    hfBoss.entranceComplete = true;
    transitionTidebringerPhase(state3, hfBoss, ironDef, ironDef.phases[1]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state3.ashers = [hfBoss];
    hfBoss.phaseTransitionTicks = 0;
    hfBoss.armor = 0;
    hfBoss.hp = Math.round(hfBoss.maxHp * 0.55);
    hfBoss.telegraphKind = 'heat_flare';
    hfBoss.telegraphTicksLeft = 40;
    hfBoss.telegraphTotalTicks = 54;

    let hfHit = false;
    for (let t = 0; t < 15 && !hfHit; t += 1) {
      const evs = stepSim(state3, { aimX: hfBoss.x, aimY: hfBoss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'hit' && e.targetId === hfBoss.id)) {
        hfHit = true;
        expect(
          evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt'),
        ).toBe(false);
      }
    }
    expect(hfHit).toBe(true);
    expect(hfBoss.telegraphKind).toBe('heat_flare');

    // 4) Negative guard B: phase-transition hit during ranged_barrage emits boss_phase_change, NOT charge_interrupt
    const state4 = createSimState(709, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 120,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    const ptBoss = spawnAsherFromSpec(state4, makeWardenSpec(10), TURRET_X, [], 450);
    ptBoss.entranceComplete = true;
    transitionTidebringerPhase(state4, ptBoss, veilDef, p2Veil, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state4.ashers = [ptBoss];
    ptBoss.phaseTransitionTicks = 0;
    ptBoss.shield = 0;
    ptBoss.armor = 0;
    ptBoss.hp = Math.ceil(ptBoss.maxHp * 0.32) + 5;
    ptBoss.telegraphKind = 'ranged_barrage';
    ptBoss.telegraphTicksLeft = 40;
    ptBoss.telegraphTotalTicks = 57;

    let ptFired = false;
    for (let t = 0; t < 15 && !ptFired; t += 1) {
      const evs = stepSim(state4, { aimX: ptBoss.x, aimY: ptBoss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'boss_phase_change' && e.targetId === ptBoss.id)) {
        ptFired = true;
        expect(
          evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt'),
        ).toBe(false);
      }
    }
    expect(ptFired).toBe(true);
    expect(ptBoss.formIndex).toBe(3);

    // 5) Negative guard C: lethal killing hit during lunge_surge emits kill, NOT charge_interrupt
    const state5 = createSimState(710, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 200,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    const killBoss = spawnAsherFromSpec(state5, makeWardenSpec(5), TURRET_X, [], 450);
    killBoss.entranceComplete = true;
    transitionTidebringerPhase(state5, killBoss, ironDef, p3Iron, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    state5.ashers = [killBoss];
    killBoss.phaseTransitionTicks = 0;
    killBoss.shield = 0;
    killBoss.armor = 0;
    killBoss.hp = 50;
    killBoss.telegraphKind = 'lunge_surge';
    killBoss.telegraphTicksLeft = 30;
    killBoss.telegraphTotalTicks = 45;

    let killed = false;
    for (let t = 0; t < 15 && !killed; t += 1) {
      const evs = stepSim(state5, { aimX: killBoss.x, aimY: killBoss.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'kill' && e.targetId === killBoss.id)) {
        killed = true;
        expect(
          evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt'),
        ).toBe(false);
      }
    }
    expect(killed).toBe(true);

    // 6) Partial telegraph damage zeroes cleanly when a telegraph completes without interrupting
    vBoss.telegraphKind = 'ranged_barrage';
    vBoss.telegraphTicksLeft = 1;
    vBoss.telegraphTotalTicks = 57;
    vBoss.telegraphDamageTaken = 30;
    stepSim(state1, IDLE_INPUT);
    expect(vBoss.telegraphKind).toBeNull();
    expect(vBoss.telegraphDamageTaken).toBe(0);

    // 7) Exported maybeTriggerTidebringerChargeInterrupt rejects non-finite damage / shield inputs cleanly
    vBoss.telegraphKind = 'ranged_barrage';
    vBoss.telegraphTicksLeft = 20;
    vBoss.telegraphTotalTicks = 57;
    vBoss.telegraphDamageTaken = 12;
    const guardEvs: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(state1, vBoss, 0, Number.NaN, guardEvs)).toBe(false);
    expect(
      maybeTriggerTidebringerChargeInterrupt(state1, vBoss, 0, Number.POSITIVE_INFINITY, guardEvs),
    ).toBe(false);
    expect(maybeTriggerTidebringerChargeInterrupt(state1, vBoss, Number.NaN, 1, guardEvs)).toBe(
      false,
    );
    expect(vBoss.telegraphKind).toBe('ranged_barrage');
    expect(vBoss.telegraphDamageTaken).toBe(13);
    expect(guardEvs.length).toBe(0);
  });

  it('[Commit 12 P0-1 | Class 3] charge_interrupt pushback preserves exact Boss landing and immediately clears overlapping spitters/draggers across all 51 stagger ticks + rebuilds spatial grid', () => {
    // Case A: Stationary ember-spitters directly under Boss pushback landing (y = 325)
    const runSpitterCase = (seed: number): SimState => {
      const state = createSimState(seed, {
        maxHp: 2000,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 130,
          critChance: 0,
          fireRate: 60,
          projectileSpeed: 6000,
          spreadRad: 0,
          knockback: 0,
          maxHeat: 1000,
          heatPerShot: 0,
        },
        tideProvider: makeEmptyHoldProvider(),
      });

      const boss = spawnAsherFromSpec(state, makeWardenSpec(15), TURRET_X, [], 325 + 78.75);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.shield = 0;
      boss.hardness = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 30;
      boss.telegraphTotalTicks = 69;
      boss.telegraphDamageTaken = 0;
      boss.vy = 0;

      // Two stationary ember-spitters parked at stopY = 325 directly in Boss landing zone
      const spitterSpec = makeDataAsherSpec('ember-spitter');
      const spitterStopRange = DEFENSE_LINE_Y - 325;
      const spitterCenter = spawnAsherFromSpec(
        state,
        { ...spitterSpec, stopRange: spitterStopRange, maxHp: 500 },
        TURRET_X,
        [],
        325,
      );
      spitterCenter.vy = 0;
      const spitterFlank = spawnAsherFromSpec(
        state,
        { ...spitterSpec, stopRange: spitterStopRange, maxHp: 500 },
        TURRET_X + 34,
        [],
        325,
      );
      spitterFlank.vy = 0;

      // Proj 0 triggers interrupt on Boss; Proj 1 sweeps right through the OLD spitter position (TURRET_X, 325)
      // on the SAME tick -> after rebuildSpatialGrid(), Proj 1 must hit Boss (now at y=325), NEVER the shifted spitter!
      const projIntrId = state.nextEntityId++;
      const projAfterId = state.nextEntityId++;
      state.projectiles.push(
        {
          id: projIntrId,
          weaponId: 'test',
          x: TURRET_X,
          y: 410,
          prevX: TURRET_X,
          prevY: 410,
          vx: 0,
          vy: -1800, // sweeps 410 -> 380, hits Boss at 403.75 -> charge_interrupt to y=325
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
          id: projAfterId,
          weaponId: 'test',
          x: TURRET_X,
          y: 340,
          prevX: TURRET_X,
          prevY: 340,
          vx: 0,
          vy: -1800, // sweeps 340 -> 310 (old spitter spot): must hit re-binned Boss, NOT shifted spitterCenter!
          radius: 5,
          damage: 10,
          baseDamage: 10,
          isCrit: false,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 120,
          knockback: 0,
          delivery: 'pierce_slug',
        },
      );

      const intrEvs = stepSim(state, IDLE_INPUT);
      expect(
        intrEvs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id,
        ),
      ).toBe(true);
      // Same-tick Proj 1 hit Boss at its re-binned y=325 cell and did NOT phantom-hit shifted spitterCenter
      expect(
        intrEvs.filter((e) => e.type === 'hit' && e.targetId === boss.id).length,
      ).toBe(2);
      expect(
        intrEvs.some((e) => e.type === 'hit' && e.targetId === spitterCenter.id),
      ).toBe(false);
      // Exact Boss pushback landing preserved
      expect(boss.y).toBeCloseTo(325, 4);
      expect(boss.chargeInterruptStaggerTicks).toBe(54);

      // Stationary spitters keep their exact stopY = 325 when lateral room exists
      expect(spitterCenter.y).toBeCloseTo(325, 4);
      expect(spitterFlank.y).toBeCloseTo(325, 4);

      const assertClearance = (): void => {
        for (const other of state.ashers) {
          if (other.isBoss || other.hp <= 0) continue;
          expect(other.x).toBeGreaterThanOrEqual(ROAD_LEFT + other.radius - 1e-6);
          expect(other.x).toBeLessThanOrEqual(ROAD_RIGHT - other.radius + 1e-6);
          expect(other.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + other.radius - 1e-6);
          expect(other.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - other.radius + 1e-6);
          const dist = Math.hypot(other.x - boss.x, other.y - boss.y);
          expect(dist).toBeGreaterThanOrEqual((boss.radius + other.radius) * 0.85 - 1e-6);
        }
      };

      // Clear immediately on the interrupt tick
      assertClearance();

      // Clear across ALL 54 stagger ticks
      for (let t = 0; t < 54; t += 1) {
        stepSim(state, IDLE_INPUT);
        assertClearance();
      }
      return state;
    };

    const runA = runSpitterCase(1201);
    const runB = runSpitterCase(1201);
    expect(hashSimState(runA)).toBe(hashSimState(runB));

    // Case B: Saturated horizontal row + moving rear ash-dragger -> vertical fallback + spatial grid rebuild
    const crowdedState = createSimState(1202, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const cBoss = spawnAsherFromSpec(crowdedState, makeWardenSpec(15), TURRET_X, [], 325 + 78.75);
    cBoss.entranceComplete = true;
    cBoss.phase1SummonTriggered = true;
    cBoss.shield = 0;
    cBoss.hardness = 0;
    cBoss.telegraphKind = 'lunge_surge';
    cBoss.telegraphTicksLeft = 30;
    cBoss.telegraphTotalTicks = 69;
    cBoss.telegraphDamageTaken = 0;
    cBoss.vy = 0;

    // Pack stationary blockers across the entire row y = 325 so lateral room at y = 325 is saturated
    const spitterSpec = makeDataAsherSpec('ember-spitter');
    const wallStopRange = DEFENSE_LINE_Y - 325;
    for (let x = ROAD_LEFT + 16; x <= ROAD_RIGHT - 16; x += 28) {
      const s = spawnAsherFromSpec(
        crowdedState,
        { ...spitterSpec, stopRange: wallStopRange, maxHp: 500 },
        x,
        [],
        325,
      );
      s.vy = 0;
    }
    const rearDragger = spawnAsherFromSpec(
      crowdedState,
      makeDataAsherSpec('ash-dragger'),
      TURRET_X,
      [],
      320,
    );

    // Proj 0 triggers interrupt; Proj 1 checks that spatial grid reflects shifted units (no stale cell hit)
    const p0Id = crowdedState.nextEntityId++;
    crowdedState.projectiles.push({
      id: p0Id,
      weaponId: 'test',
      x: TURRET_X,
      y: 410,
      prevX: TURRET_X,
      prevY: 410,
      vx: 0,
      vy: -1800,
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
    });

    stepSim(crowdedState, IDLE_INPUT);
    expect(cBoss.y).toBeCloseTo(325, 4);
    expect(rearDragger.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + rearDragger.radius - 1e-6);
    expect(rearDragger.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - rearDragger.radius + 1e-6);

    for (let t = 0; t < 54; t += 1) {
      // [R32-1] Interrupt tick (t=0) clears every overlapped unit >= 0.85*sumR while keeping ember-spitters <= stopY (325);
      // on subsequent stagger ticks, upward-displaced spitters re-march toward the saturated y=325 row around the Boss
      // and must maintain >= 0.75*sumR separation (strictly above the 0.65*sumR mover-vs-stationary floor).
      const minClearRatio = t === 0 ? 0.85 : 0.75;
      for (const other of crowdedState.ashers) {
        if (other.isBoss || other.hp <= 0) continue;
        if (t === 0 && other.kind === 'ember-spitter') {
          expect(other.y).toBeLessThanOrEqual(325 + 1e-6);
        }
        const dist = Math.hypot(other.x - cBoss.x, other.y - cBoss.y);
        expect(dist).toBeGreaterThanOrEqual((cBoss.radius + other.radius) * minClearRatio - 1e-6);
      }
      stepSim(crowdedState, IDLE_INPUT);
    }

    // Case C: Packed spitter row at y=325 with center melee unit + same-tick knockback > 0 BEFORE Boss charge_interrupt.
    // Downward-cleared melee unit (y > 325, <= belowMaxY) must NOT be snapped back inside the Boss by applySafeKnockbackBatch,
    // while flanking ember-spitters at stopY=325 stay <= stopY ([R32-1]).
    const kbState = createSimState(1213, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const kbBoss = spawnAsherFromSpec(kbState, makeWardenSpec(15), TURRET_X, [], 325 + 78.75);
    kbBoss.entranceComplete = true;
    kbBoss.phase1SummonTriggered = true;
    kbBoss.shield = 0;
    kbBoss.hardness = 0;
    kbBoss.telegraphKind = 'lunge_surge';
    kbBoss.telegraphTicksLeft = 30;
    kbBoss.telegraphTotalTicks = 69;
    kbBoss.telegraphDamageTaken = 0;
    kbBoss.vy = 0;

    let centerUnitId = -1;
    for (let x = ROAD_LEFT + 16; x <= ROAD_RIGHT - 16; x += 28) {
      if (Math.abs(x - TURRET_X) <= 14) {
        const meleeCenter = spawnAsherFromSpec(
          kbState,
          { ...makeDataAsherSpec('ash-dragger'), maxHp: 500, speed: 0 },
          TURRET_X,
          [],
          325,
        );
        meleeCenter.vy = 0;
        centerUnitId = meleeCenter.id;
      } else {
        const sp = spawnAsherFromSpec(
          kbState,
          { ...spitterSpec, stopRange: wallStopRange, maxHp: 500 },
          x,
          [],
          325,
        );
        sp.vy = 0;
      }
    }
    expect(centerUnitId).toBeGreaterThan(0);

    // Proj A hits center melee unit FIRST with knockback=4 (queuing originalY=325);
    // Proj B hits Boss SECOND triggering charge_interrupt onto y=325 -> center melee unit cleared downward to rawBelowY (<= belowMaxY).
    const kbProjAId = kbState.nextEntityId++;
    kbState.projectiles.push({
      id: kbProjAId,
      weaponId: 'test',
      delivery: 'pierce_slug',
      x: TURRET_X,
      y: 342,
      prevX: TURRET_X,
      prevY: 342,
      vx: 0,
      vy: -1200, // sweeps 342 -> 322, hits center unit only (Boss top edge is 396.25 - 49 = 347.25)
      radius: 4,
      damage: 10,
      baseDamage: 10,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 4,
    });
    const kbProjBId = kbState.nextEntityId++;
    kbState.projectiles.push({
      id: kbProjBId,
      weaponId: 'test',
      delivery: 'pierce_slug',
      x: TURRET_X,
      y: 410,
      prevX: TURRET_X,
      prevY: 410,
      vx: 0,
      vy: -1800,
      radius: 5,
      damage: 130,
      baseDamage: 130,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 0,
    });

    stepSim(kbState, IDLE_INPUT);
    expect(kbBoss.y).toBeCloseTo(325, 4);
    expect(kbBoss.chargeInterruptStaggerTicks).toBe(54);
    const centerCleared = kbState.ashers.find((a) => a.id === centerUnitId);
    expect(centerCleared).toBeDefined();
    expect(centerCleared!.y).toBeGreaterThan(360); // stayed downward-cleared after applySafeKnockbackBatch
    for (let t = 0; t < 54; t += 1) {
      const minClearRatio = t === 0 ? 0.85 : 0.75;
      for (const other of kbState.ashers) {
        if (other.isBoss || other.hp <= 0) continue;
        if (t === 0 && other.kind === 'ember-spitter') {
          expect(other.y).toBeLessThanOrEqual(325 + 1e-6);
        }
        const dist = Math.hypot(other.x - kbBoss.x, other.y - kbBoss.y);
        expect(dist).toBeGreaterThanOrEqual((kbBoss.radius + other.radius) * minClearRatio - 1e-6);
      }
      stepSim(kbState, IDLE_INPUT);
    }
  });

  it('[Commit 12 P0-2a / Commit #63 | Class 5] Breachfang P1/P2/P3 and Ironspine P3 lunge_surge use 0.35x opening lead while post-trigger resets stay 1.0x and Ironspine P2 stays locked', () => {
    const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const state = createSimState(1203, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const dummyHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };

    // Breachfang P1 spawn: 0.35x of 5.2s = 109 ticks
    const bf = spawnAsherFromSpec(state, makeWardenSpec(15), TURRET_X, [], 300);
    bf.entranceComplete = true;
    bf.phase1SummonTriggered = true;
    expect(bf.pressureCooldownTicks).toBe(Math.max(1, Math.round(5.2 * 0.35 * TICK_RATE)));

    // Breachfang P2 transition: 0.35x of 5.0s = 105 ticks
    transitionTidebringerPhase(state, bf, bfDef, bfDef.phases[1]!, [], dummyHelpers);
    state.ashers = [bf];
    bf.phaseTransitionTicks = 0;
    expect(bf.pressureCooldownTicks).toBe(Math.max(1, Math.round(5.0 * 0.35 * TICK_RATE)));

    // After P2 heat_flare triggers, cooldown resets to FULL 1.0x (300 ticks)
    let p2FlareFired = false;
    for (let t = 0; t < 200 && !p2FlareFired; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
        )
      ) {
        p2FlareFired = true;
      }
    }
    expect(p2FlareFired).toBe(true);
    expect(bf.pressureCooldownTicks).toBe(Math.round(5.0 * TICK_RATE));

    // Breachfang P3 transition: 0.35x of 4.4s = 92 ticks
    transitionTidebringerPhase(state, bf, bfDef, bfDef.phases[2]!, [], dummyHelpers);
    state.ashers = [bf];
    bf.phaseTransitionTicks = 0;
    expect(bf.pressureCooldownTicks).toBe(Math.max(1, Math.round(4.4 * 0.35 * TICK_RATE)));

    // After P3 lunge_surge interrupts, cooldown resets to FULL 1.0x (264 ticks)
    bf.telegraphKind = 'lunge_surge';
    bf.telegraphTicksLeft = 30;
    bf.telegraphTotalTicks = 63;
    bf.shield = 0;
    const intrEvs: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(state, bf, 0, 150, intrEvs)).toBe(true);
    expect(bf.pressureCooldownTicks).toBe(Math.round(4.4 * TICK_RATE));

    // Ironspine P2 heat_flare MUST remain full 1.0x (330 ticks), while Commit #63 enables 0.35x opening lead on P3 lunge_surge (95 ticks)
    const iron = spawnAsherFromSpec(state, makeWardenSpec(5), TURRET_X, [], 300);
    transitionTidebringerPhase(state, iron, ironDef, ironDef.phases[1]!, [], dummyHelpers);
    expect(iron.pressureCooldownTicks).toBe(Math.round(5.5 * TICK_RATE));
    transitionTidebringerPhase(state, iron, ironDef, ironDef.phases[2]!, [], dummyHelpers);
    expect(iron.pressureCooldownTicks).toBe(Math.max(1, Math.round(4.5 * 0.35 * TICK_RATE)));
  });

  it('[Commit 12 P1-4 | Class 5] Breachfang widened P1(1.15s)/P3(1.05s) telegraphs and 7% (147 dmg) P3 threshold let T15-scaled cinderlob 1-shot interrupt P3 and tidereel break P1', () => {
    const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    expect(bfDef.phases[0].pressure?.kind).toBe('lunge_surge');
    if (bfDef.phases[0].pressure?.kind === 'lunge_surge') {
      expect(bfDef.phases[0].pressure.telegraphSec).toBe(1.15);
    }
    expect(bfDef.phases[2].pressure?.kind).toBe('lunge_surge');
    if (bfDef.phases[2].pressure?.kind === 'lunge_surge') {
      expect(bfDef.phases[2].pressure.telegraphSec).toBe(1.05);
    }
    expect(bfDef.phases[2].chargeInterrupt?.damageThresholdRatio).toBe(0.07);

    // T15-scaled cinderlob (0.50s fuse, 3x upgraded direct mortar damage, zero crit) breaks Breachfang P3 in 1 shot!
    const cinderDef = TURRET_BY_ID.cinderlob;
    const baseCinderSpec = turretDefToSimSpec(cinderDef);
    const cinderSpec = {
      ...baseCinderSpec,
      damage: baseCinderSpec.damage * 3,
      critChance: 0,
      spreadRad: 0,
    };
    const cinderState = createSimState(1204, {
      maxHp: 2000,
      enableUpgrades: false,
      baseArmorShred: cinderDef.stats.armorShred,
      turretSpec: cinderSpec,
      tideProvider: makeEmptyHoldProvider(),
    });
    const p3Boss = spawnAsherFromSpec(cinderState, makeWardenSpec(15), TURRET_X, [], 420);
    p3Boss.entranceComplete = true;
    transitionTidebringerPhase(cinderState, p3Boss, bfDef, bfDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    cinderState.ashers = [p3Boss];
    p3Boss.phaseTransitionTicks = 0;
    p3Boss.shield = 0;
    p3Boss.pressureCooldownTicks = 1;

    // Wait 1 tick for P3 lunge_surge telegraph to begin (63 ticks)
    stepSim(cinderState, IDLE_INPUT);
    expect(p3Boss.telegraphKind).toBe('lunge_surge');
    expect(p3Boss.telegraphTotalTicks).toBe(63);

    // Fire 1 cinderlob mortar shot at telegraph start -> detonates after 30 ticks (0.50s) and interrupts!
    let cinderInterrupted = false;
    for (let t = 0; t < 63 && !cinderInterrupted; t += 1) {
      const evs = stepSim(cinderState, {
        aimX: p3Boss.x,
        aimY: p3Boss.y,
        holdFire: t === 0,
      });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === p3Boss.id,
        )
      ) {
        cinderInterrupted = true;
      }
    }
    expect(cinderInterrupted).toBe(true);
    expect(p3Boss.surgeTicksLeft).toBe(0);

    // T15-scaled tidereel (returning_blade, 0.45s hover, 3x upgraded damage, zero crit) breaks Breachfang P1 within the 69-tick telegraph!
    const reelDef = TURRET_BY_ID.tidereel;
    const baseReelSpec = turretDefToSimSpec(reelDef);
    const reelSpec = {
      ...baseReelSpec,
      damage: baseReelSpec.damage * 3,
      critChance: 0,
      spreadRad: 0,
    };
    const reelState = createSimState(1213, {
      maxHp: 2000,
      enableUpgrades: false,
      baseArmorShred: reelDef.stats.armorShred,
      turretSpec: reelSpec,
      tideProvider: makeEmptyHoldProvider(),
    });
    const p1Boss = spawnAsherFromSpec(reelState, makeWardenSpec(15), TURRET_X, [], 420);
    p1Boss.entranceComplete = true;
    p1Boss.phase1SummonTriggered = true;
    p1Boss.shield = 0;
    p1Boss.pressureCooldownTicks = 1;
    stepSim(reelState, IDLE_INPUT);
    expect(p1Boss.telegraphKind).toBe('lunge_surge');
    expect(p1Boss.telegraphTotalTicks).toBe(69);

    let reelInterrupted = false;
    for (let t = 0; t < 69 && !reelInterrupted; t += 1) {
      const evs = stepSim(reelState, {
        aimX: p1Boss.x,
        aimY: p1Boss.y,
        holdFire: true,
      });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === p1Boss.id,
        )
      ) {
        reelInterrupted = true;
      }
    }
    expect(reelInterrupted).toBe(true);
    expect(p1Boss.surgeTicksLeft).toBe(0);
  });

  it('[Commit 12 P1-2 | Class 2] re-validates blastTargetsScratch and swept candidates after mid-tick charge_interrupt displacement', () => {
    // 1) delayed_mortar blastTargetsScratch: earlier grunt kill triggers corpse shrapnel -> interrupts & pushes Boss OUT of blast
    const mortarState = createSimState(1205, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    mortarState.cardMods.corpseShrapnelRadius = 150;
    mortarState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
    mortarState.cardMods.corpseShrapnelArmorShred = 1.0;

    // Low-ID fragile grunt processed FIRST in blastTargetsScratch (sorted by id)
    const grunt = spawnAsherFromSpec(
      mortarState,
      { ...DEFAULT_ASHER_SPEC, id: 'shrapnel_bait', maxHp: 130, radius: 14, speed: 0 },
      TURRET_X,
      [],
      400,
    );
    grunt.hp = 1;
    grunt.vy = 0;

    // Higher-ID Breachfang originally inside blast (dist = 70 <= 55 + 49 = 104), pushed to y=251.25 (dist = 148.75 > 104)
    const mBoss = spawnAsherFromSpec(mortarState, makeWardenSpec(15), TURRET_X, [], 330);
    mBoss.entranceComplete = true;
    mBoss.phase1SummonTriggered = true;
    mBoss.shield = 0;
    mBoss.hardness = 0;
    mBoss.telegraphKind = 'lunge_surge';
    mBoss.telegraphTicksLeft = 30;
    mBoss.telegraphTotalTicks = 69;
    mBoss.telegraphDamageTaken = 0;
    mBoss.vy = 0;

    const mortarId = mortarState.nextEntityId++;
    mortarState.projectiles.push({
      id: mortarId,
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: TURRET_X,
      y: 400,
      prevX: TURRET_X,
      prevY: 400,
      originX: TURRET_X,
      originY: 820,
      targetX: TURRET_X,
      targetY: 400,
      vx: 0,
      vy: 0,
      radius: 8,
      blastRadius: 55,
      fuseTicks: 1,
      fuseRemainingTicks: 1,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
      knockback: 0,
    });

    const mBossHpBefore = mBoss.hp;
    const mortarEvs = stepSim(mortarState, IDLE_INPUT);
    expect(
      mortarEvs.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === mBoss.id,
      ),
    ).toBe(true);
    expect(mBoss.y).toBeCloseTo(330 - 78.75, 4);
    // Boss MUST receive ONLY the 130-dmg corpse shrapnel hit, NOT the stale 20-dmg mortar blast hit!
    const mBossHits = mortarEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === mBoss.id);
    expect(mBossHits.length).toBe(1);
    expect(mBoss.hp).toBeCloseTo(mBossHpBefore - 130, 5);

    // 2) Ballistic piercing candidates loop: grunt kill triggers corpse shrapnel -> displaces Boss OUT of segment
    const ballState = createSimState(1206, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    ballState.cardMods.corpseShrapnelRadius = 150;
    ballState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
    ballState.cardMods.corpseShrapnelArmorShred = 1.0;

    const bGrunt = spawnAsherFromSpec(
      ballState,
      { ...DEFAULT_ASHER_SPEC, id: 'pierce_bait', maxHp: 130, radius: 12, speed: 0 },
      TURRET_X,
      [],
      415,
    );
    bGrunt.hp = 1;
    bGrunt.vy = 0;

    const bBoss = spawnAsherFromSpec(ballState, makeWardenSpec(15), TURRET_X, [], 390);
    bBoss.entranceComplete = true;
    bBoss.phase1SummonTriggered = true;
    bBoss.shield = 0;
    bBoss.hardness = 0;
    bBoss.telegraphKind = 'lunge_surge';
    bBoss.telegraphTicksLeft = 30;
    bBoss.telegraphTotalTicks = 69;
    bBoss.telegraphDamageTaken = 0;
    bBoss.vy = 0;

    const pBallId = ballState.nextEntityId++;
    ballState.projectiles.push({
      id: pBallId,
      weaponId: 'ridgebreaker',
      delivery: 'pierce_slug',
      x: TURRET_X,
      y: 430,
      prevX: TURRET_X,
      prevY: 430,
      vx: 0,
      vy: -3000, // sweeps 430 -> 380; Boss at 390 is in segment, displaced to 311.25 (380 - 311.25 = 68.75 > 5+49 = 54, OUT!)
      radius: 5,
      damage: 25,
      baseDamage: 25,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 0,
    });

    const bBossHpBefore = bBoss.hp;
    const ballEvs = stepSim(ballState, IDLE_INPUT);
    expect(bBoss.y).toBeCloseTo(390 - 78.75, 4);
    const bBossHits = ballEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === bBoss.id);
    expect(bBossHits.length).toBe(1);
    expect(bBoss.hp).toBeCloseTo(bBossHpBefore - 130, 5);
    // Projectile pierced ONLY the bait grunt (pierceLeft: 2 -> 1), NOT the displaced Boss
    expect(ballState.projectiles.length).toBe(1);
    expect(ballState.projectiles[0]!.pierceLeft).toBe(1);
    expect(ballState.projectiles[0]!.hitIds).not.toContain(bBoss.id);

    // 3) Ballistic piercing candidates loop: long segment STILL intersects displaced Boss -> uses LIVE hitY!
    const liveState = createSimState(1207, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    liveState.cardMods.corpseShrapnelRadius = 150;
    liveState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
    liveState.cardMods.corpseShrapnelArmorShred = 1.0;

    const lGrunt = spawnAsherFromSpec(
      liveState,
      { ...DEFAULT_ASHER_SPEC, id: 'live_bait', maxHp: 130, radius: 12, speed: 0 },
      TURRET_X,
      [],
      415,
    );
    lGrunt.hp = 1;
    lGrunt.vy = 0;

    const lBoss = spawnAsherFromSpec(liveState, makeWardenSpec(15), TURRET_X, [], 390);
    lBoss.entranceComplete = true;
    lBoss.phase1SummonTriggered = true;
    lBoss.shield = 0;
    lBoss.hardness = 0;
    lBoss.telegraphKind = 'lunge_surge';
    lBoss.telegraphTicksLeft = 30;
    lBoss.telegraphTotalTicks = 69;
    lBoss.telegraphDamageTaken = 0;
    lBoss.vy = 0;

    const pLiveId = liveState.nextEntityId++;
    liveState.projectiles.push({
      id: pLiveId,
      weaponId: 'ridgebreaker',
      delivery: 'pierce_slug',
      x: TURRET_X,
      y: 430,
      prevX: TURRET_X,
      prevY: 430,
      vx: 0,
      vy: -9000, // sweeps 430 -> 280; STILL intersects Boss at new y=311.25 (entry at y = 311.25 + 54 = 365.25)
      radius: 5,
      damage: 25,
      baseDamage: 25,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 0,
    });

    const liveEvs = stepSim(liveState, IDLE_INPUT);
    const liveBossHits = liveEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === lBoss.id);
    expect(liveBossHits.length).toBe(2);
    // Second hit is the piercing projectile hitting the LIVE displaced Boss at hitY = 311.25 + 54 = 365.25 (not stale 430!)
    expect(liveBossHits[1]!.y).toBeCloseTo(311.25 + 5 + lBoss.radius, 3);

    // 4) returning_blade outbound & return candidates loops skip Boss displaced out of sweep
    for (const bladePhase of ['outbound', 'return'] as const) {
      const bladeState = createSimState(bladePhase === 'outbound' ? 1208 : 1209, {
        maxHp: 2000,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      bladeState.cardMods.corpseShrapnelRadius = 150;
      bladeState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
      bladeState.cardMods.corpseShrapnelArmorShred = 1.0;

      const baitY = bladePhase === 'outbound' ? 415 : 410;
      const bossY = bladePhase === 'outbound' ? 390 : 420;
      const bait = spawnAsherFromSpec(
        bladeState,
        { ...DEFAULT_ASHER_SPEC, id: 'blade_bait', maxHp: 130, radius: 12, speed: 0 },
        TURRET_X,
        [],
        baitY,
      );
      bait.hp = 1;
      bait.vy = 0;

      const blBoss = spawnAsherFromSpec(bladeState, makeWardenSpec(15), TURRET_X, [], bossY);
      blBoss.entranceComplete = true;
      blBoss.phase1SummonTriggered = true;
      blBoss.shield = 0;
      blBoss.hardness = 0;
      blBoss.telegraphKind = 'lunge_surge';
      blBoss.telegraphTicksLeft = 30;
      blBoss.telegraphTotalTicks = 69;
      blBoss.telegraphDamageTaken = 0;
      blBoss.vy = 0;

      const bladeId = bladeState.nextEntityId++;
      if (bladePhase === 'outbound') {
        bladeState.projectiles.push({
          id: bladeId,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          bladePhase: 'outbound',
          x: TURRET_X,
          y: 430,
          prevX: TURRET_X,
          prevY: 430,
          targetX: TURRET_X,
          targetY: 380,
          vx: 0,
          vy: -3000, // sweeps 430 -> 380; Boss at 390 pushed to 311.25 (OUT of 380 - 54 = 326!)
          radius: 5,
          blastRadius: 0,
          damage: 25,
          baseDamage: 25,
          isCrit: false,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 1,
          knockback: 0,
        });
      } else {
        bladeState.projectiles.push({
          id: bladeId,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          bladePhase: 'return',
          x: TURRET_X,
          y: 405,
          prevX: TURRET_X,
          prevY: 405,
          returnStartX: TURRET_X,
          returnStartY: 405,
          returnProgress: 0,
          returnTotalTicks: 10,
          returnFlankSign: 1,
          vx: 0,
          vy: 2970, // returns 405 -> 450.5; Boss at 420 pushed to 341.25 (405 - 341.25 = 63.75 > 5+49 = 54)
          radius: 5,
          blastRadius: 0,
          damage: 25,
          baseDamage: 25,
          isCrit: false,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 1,
          knockback: 0,
        });
      }

      const blHpBefore = blBoss.hp;
      const blEvs = stepSim(bladeState, IDLE_INPUT);
      const blHits = blEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === blBoss.id);
      expect(blHits.length).toBe(1);
      expect(blBoss.hp).toBeCloseTo(blHpBefore - 130, 5);
    }

    // 5) returning_blade hover skips Boss displaced out of hover radius by earlier hover target's shrapnel
    const hoverState = createSimState(1214, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    hoverState.cardMods.corpseShrapnelRadius = 150;
    hoverState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
    hoverState.cardMods.corpseShrapnelArmorShred = 1.0;

    const hoverBait = spawnAsherFromSpec(
      hoverState,
      { ...DEFAULT_ASHER_SPEC, id: 'hover_bait', maxHp: 130, radius: 12, speed: 0 },
      TURRET_X,
      [],
      415,
    );
    hoverBait.hp = 1;
    hoverBait.vy = 0;

    const hoverBoss = spawnAsherFromSpec(hoverState, makeWardenSpec(15), TURRET_X, [], 420);
    hoverBoss.entranceComplete = true;
    hoverBoss.phase1SummonTriggered = true;
    hoverBoss.shield = 0;
    hoverBoss.hardness = 0;
    hoverBoss.telegraphKind = 'lunge_surge';
    hoverBoss.telegraphTicksLeft = 30;
    hoverBoss.telegraphTotalTicks = 69;
    hoverBoss.telegraphDamageTaken = 0;
    hoverBoss.vy = 0;

    const hoverBladeId = hoverState.nextEntityId++;
    hoverState.projectiles.push({
      id: hoverBladeId,
      weaponId: 'tidereel',
      delivery: 'returning_blade',
      bladePhase: 'hover',
      x: TURRET_X,
      y: 420,
      prevX: TURRET_X,
      prevY: 420,
      vx: 0,
      vy: 0,
      radius: 15, // Boss pushed from 420 -> 341.25 (dist 78.75 > 15 + 49 = 64)
      blastRadius: 0,
      damage: 25,
      baseDamage: 25,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      hoverTicksLeft: 10,
      knockback: 0,
    });
    const hoverHpBefore = hoverBoss.hp;
    const hoverEvs = stepSim(hoverState, IDLE_INPUT);
    const hoverBossHits = hoverEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === hoverBoss.id);
    expect(hoverBossHits.length).toBe(1); // shrapnel ONLY; hover skips displaced Boss
    expect(hoverBoss.hp).toBeCloseTo(hoverHpBefore - 130, 5);

    // 6) triggerOverheatBlast skips target displaced outside worldRadius by prior target's charge_interrupt
    const ohState = createSimState(1215, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        maxHeat: 100,
        heatPerShot: 20,
        damage: 0,
      },
    });
    ohState.cardMods.overheatBlastDamage = 50;
    // worldRadius = 460 * 0.75 = 345 -> DEFENSE_LINE_Y(820) - 345 = 475;
    // ohBait at 480 (820 - 480 = 340 <= 345 + 12) & ohBoss at 440 (820 - 440 = 380 <= 345 + 49 = 394) are BOTH inside initially;
    // after shrapnel charge_interrupt pushes ohBoss to 361.25, 820 - 361.25 = 458.75 > 394 -> skipped!
    ohState.cardMods.overheatBlastRadius = 460;
    ohState.cardMods.overheatBlastKnockback = 0;
    ohState.cardMods.corpseShrapnelRadius = 180;
    ohState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
    ohState.cardMods.corpseShrapnelArmorShred = 1.0;
    ohState.turret.heat = 95;

    const ohBait = spawnAsherFromSpec(
      ohState,
      { ...DEFAULT_ASHER_SPEC, id: 'oh_bait', maxHp: 130, radius: 12, speed: 0 },
      TURRET_X,
      [],
      480,
    );
    ohBait.hp = 1;
    ohBait.vy = 0;

    const ohBoss = spawnAsherFromSpec(ohState, makeWardenSpec(15), TURRET_X, [], 440);
    ohBoss.entranceComplete = true;
    ohBoss.phase1SummonTriggered = true;
    ohBoss.shield = 0;
    ohBoss.hardness = 0;
    ohBoss.telegraphKind = 'lunge_surge';
    ohBoss.telegraphTicksLeft = 30;
    ohBoss.telegraphTotalTicks = 69;
    ohBoss.telegraphDamageTaken = 0;
    ohBoss.vy = 0;

    const ohHpBefore = ohBoss.hp;
    const ohEvs = stepSim(ohState, { holdFire: true, aimX: ROAD_LEFT + 5, aimY: 200 });
    expect(ohEvs.some((e) => e.type === 'overheat_blast')).toBe(true);
    expect(ohBoss.y).toBeCloseTo(440 - 78.75, 4);
    const ohBossHits = ohEvs.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === ohBoss.id);
    expect(ohBossHits.length).toBe(1); // shrapnel ONLY; overheatBlast skips Boss pushed out of blast radius
    expect(ohBoss.hp).toBeCloseTo(ohHpBefore - 130, 5);

    // 7) corpseShrapnel skips bystander displaced outside hitReach by prior blastTargets[0] charge_interrupt + [P0-1]
    const csState = createSimState(1216, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    // Corpse at (270, 450, r=12); shrapnelRadius = 140 * 0.75 = 105 => spitter hitReach = 105 + 12 + 14 = 131.
    // Spitter starts at (270, 325) (initial dist 125 <= 131 -> collected in blastTargets);
    // Boss (lower ID) pushed to (270, 325) shifts spitter laterally >= 63px -> post-shift dist >= 139.98 > 131 -> skipped!
    csState.cardMods.corpseShrapnelRadius = 140;
    csState.cardMods.corpseShrapnelMaxHpRatio = 0.8;
    csState.cardMods.corpseShrapnelArmorShred = 1.0;

    const csBoss = spawnAsherFromSpec(csState, makeWardenSpec(15), TURRET_X, [], 325 + 78.75);
    csBoss.entranceComplete = true;
    csBoss.phase1SummonTriggered = true;
    csBoss.shield = 0;
    csBoss.hardness = 0;
    csBoss.telegraphKind = 'lunge_surge';
    csBoss.telegraphTicksLeft = 30;
    csBoss.telegraphTotalTicks = 69;
    csBoss.telegraphDamageTaken = 0;
    csBoss.vy = 0;

    const csSpitter = spawnAsherFromSpec(
      csState,
      { ...makeDataAsherSpec('ember-spitter'), stopRange: DEFENSE_LINE_Y - 325, maxHp: 500 },
      TURRET_X,
      [],
      325,
    );
    csSpitter.vy = 0;

    const csCorpse = spawnAsherFromSpec(
      csState,
      { ...DEFAULT_ASHER_SPEC, id: 'cs_corpse', maxHp: 170, radius: 12, speed: 0 },
      TURRET_X,
      [],
      450,
    );
    csCorpse.hp = 1;
    csCorpse.vy = 0;

    const csSpitterReach = 140 * 0.75 + csCorpse.radius + csSpitter.radius;
    expect(Math.hypot(csSpitter.x - csCorpse.x, csSpitter.y - csCorpse.y)).toBeLessThanOrEqual(csSpitterReach);

    const csProjId = csState.nextEntityId++;
    csState.projectiles.push({
      id: csProjId,
      weaponId: 'test',
      delivery: 'pierce_slug',
      x: TURRET_X,
      y: 466,
      prevX: TURRET_X,
      prevY: 466,
      vx: 0,
      vy: -600, // sweeps 466 -> 456, hits ONLY csCorpse (bottom 462; Boss bottom is 445.25)
      radius: 2,
      damage: 5,
      baseDamage: 5,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 0,
    });

    const csSpitterHpBefore = csSpitter.hp;
    const csEvs = stepSim(csState, IDLE_INPUT);
    expect(csBoss.y).toBeCloseTo(325, 4);
    expect(Math.hypot(csSpitter.x - csCorpse.x, csSpitter.y - csCorpse.y)).toBeGreaterThan(csSpitterReach);
    expect(csSpitter.hp).toBe(csSpitterHpBefore);
    expect(csEvs.some((e) => e.type === 'hit' && e.targetId === csSpitter.id)).toBe(false);

    // 8) Swept candidates re-sort: pierceLeft=1 kills bait (k=0) -> shrapnel pushes Boss (k=1) BEHIND unitA (k=2)
    // Projectile MUST hit closer unitA next (consuming its last pierce) and NEVER tunnel through unitA to hit farther Boss
    const sortState = createSimState(1217, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    sortState.cardMods.corpseShrapnelRadius = 160;
    sortState.cardMods.corpseShrapnelMaxHpRatio = 1.0;
    sortState.cardMods.corpseShrapnelArmorShred = 1.0;

    const sortBait = spawnAsherFromSpec(
      sortState,
      { ...DEFAULT_ASHER_SPEC, id: 'sort_bait', maxHp: 130, radius: 12, speed: 0 },
      TURRET_X,
      [],
      475,
    );
    sortBait.hp = 1;
    sortBait.vy = 0;

    // Boss at y=405 (front edge 454, ahead of unitA front edge 410);
    // after shrapnel interrupt, Boss lands at y=326.25 (front edge 375.25 < 410, dist 71.75 > 61 so unitA stays at 398)
    const sortBoss = spawnAsherFromSpec(sortState, makeWardenSpec(15), TURRET_X, [], 405);
    sortBoss.entranceComplete = true;
    sortBoss.phase1SummonTriggered = true;
    sortBoss.shield = 0;
    sortBoss.hardness = 0;
    sortBoss.telegraphKind = 'lunge_surge';
    sortBoss.telegraphTicksLeft = 30;
    sortBoss.telegraphTotalTicks = 69;
    sortBoss.telegraphDamageTaken = 0;
    sortBoss.vy = 0;

    const sortUnitA = spawnAsherFromSpec(
      sortState,
      { ...DEFAULT_ASHER_SPEC, id: 'sort_unit_a', maxHp: 500, radius: 12, speed: 0 },
      TURRET_X,
      [],
      398,
    );
    sortUnitA.vy = 0;

    const sortProjId = sortState.nextEntityId++;
    sortState.projectiles.push({
      id: sortProjId,
      weaponId: 'ridgebreaker',
      delivery: 'pierce_slug',
      x: TURRET_X,
      y: 495,
      prevX: TURRET_X,
      prevY: 495,
      vx: 0,
      vy: -12000, // sweeps 495 -> 295 (intersects bait, Boss, and unitA both before and after pushback)
      radius: 5,
      damage: 25,
      baseDamage: 25,
      isCrit: false,
      pierceLeft: 1, // hits bait (pierce 1->0), then MUST hit closer unitA and stop
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 0,
    });

    const sortBossHpBefore = sortBoss.hp;
    const sortUnitAHpBefore = sortUnitA.hp;
    const sortEvs = stepSim(sortState, IDLE_INPUT);
    expect(sortBoss.y).toBeCloseTo(405 - 78.75, 4);
    expect(sortUnitA.y).toBeCloseTo(398, 4);
    expect(sortUnitA.hp).toBeCloseTo(sortUnitAHpBefore - 155, 5);
    expect(sortBoss.hp).toBeCloseTo(sortBossHpBefore - 130, 5);
    expect(sortEvs.filter((e) => e.type === 'hit' && e.targetId === sortBoss.id).length).toBe(1);
    expect(sortEvs.filter((e) => e.type === 'hit' && e.targetId === sortUnitA.id).length).toBe(2);
  });

  it('[Commit 12 P1-5 | Class 4] minClearanceToGridBounded uses O(1) bounded outer ring instead of O(N) full-array scan when minMargin >= 0 at 200 entities', () => {
    const state = createSimState(1210, {
      maxHp: 2000,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 10,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0.2,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });

    // Spawn 180 distant ashers at y = 140..220 (far from the knockback zone at y = 580)
    const distantSpec: AsherSpec = {
      ...DEFAULT_ASHER_SPEC,
      id: 'distant_crowd',
      radius: 10,
      speed: 0,
      maxHp: 500,
    };
    let probeReads = 0;
    const farProbe = spawnAsherFromSpec(state, distantSpec, ROAD_LEFT + 20, [], 140);
    farProbe.vy = 0;
    let probeXVal = farProbe.x;
    Object.defineProperty(farProbe, 'x', {
      configurable: true,
      enumerable: true,
      get() {
        probeReads += 1;
        return probeXVal;
      },
      set(v: number) {
        probeXVal = v;
      },
    });
    for (let i = 0; i < 179; i += 1) {
      const col = i % 15;
      const row = Math.floor(i / 15);
      const d = spawnAsherFromSpec(
        state,
        distantSpec,
        ROAD_LEFT + 44 + col * 26,
        [],
        140 + row * 12,
      );
      d.vy = 0;
    }

    // Target asher (r=14, maxLatShift = 44.8) at (270, 580), knocked back by 0.15px.
    // boundedMinX = 225.2, boundedMaxX = 314.8, xSpan = 89.6 -> fallback xi=2 tests cx = 225.2 + 89.6/3 = 255.066666...
    // Pack blockers along y = 580 so findBestLateralXGrid rejects every gap (leaving a 0.008px gap centered at cx = 255.066666...
    // which is < 2 * KNOCKBACK_EDGE_EPS = 0.02px), forcing minClearanceToGridBounded at cx to see minMargin = +0.004 >= 0!
    const target = spawnAsherFromSpec(
      state,
      { ...DEFAULT_ASHER_SPEC, id: 'kb_target', radius: 14, speed: 0, maxHp: 500 },
      TURRET_X,
      [],
      580,
    );
    target.vy = 0;
    const blockerR = 14;
    const minDist = (target.radius + blockerR) * 0.96; // 26.88
    const gapCenter = 270 - 44.8 + (89.6 * 1) / 3; // 255.06666666666666
    const blockerXs = [
      gapCenter - minDist - 0.004,
      gapCenter + minDist + 0.004,
      gapCenter - minDist * 2.2,
      gapCenter + minDist * 2.2,
      gapCenter + minDist * 3.4,
    ];
    for (const bx of blockerXs) {
      const b = spawnAsherFromSpec(
        state,
        { ...DEFAULT_ASHER_SPEC, id: 'kb_wall', radius: blockerR, speed: 0, maxHp: 500 },
        bx,
        [],
        580,
      );
      b.vy = 0;
    }

    // Baseline idle tick reads of farProbe.x
    probeReads = 0;
    stepSim(state, IDLE_INPUT);
    const baselineReads = probeReads;

    // Knockback tick: inject a projectile directly below target so it hits & runs resolveKnockbackPlacement -> minClearanceToGridBounded (minMargin >= 0) on this exact tick!
    const kbProjId = state.nextEntityId++;
    state.projectiles.push({
      id: kbProjId,
      weaponId: 'test',
      delivery: 'pierce_slug',
      x: target.x,
      y: target.y + 20,
      prevX: target.x,
      prevY: target.y + 20,
      vx: 0,
      vy: -2400, // sweeps +20 -> -20 across target at y=580
      radius: 4,
      damage: 10,
      baseDamage: 10,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
      knockback: 0.2,
    });
    probeReads = 0;
    const evs = stepSim(state, IDLE_INPUT);
    expect(evs.some((e) => e.type === 'hit' && e.targetId === target.id)).toBe(true);
    // O(1) bounded outer ring: farProbe at y=140 must ONLY be touched by grid build (<= +2 extra reads), NEVER by O(N) scan!
    expect(probeReads - baselineReads).toBeLessThanOrEqual(3);
  });

  it('[Commit 12 P2-1 | Class 3] Veilcaster P1 spawnTidebringerSummons caps live tethered escorts at shieldTetherMaxLinks (never 3 tethered anchors)', () => {
    const state = createSimState(1211, {
      maxHp: 2000,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 200,
        pierce: 8,
        critChance: 0,
        fireRate: 60,
        projectileSpeed: 6000,
        spreadRad: 0,
        knockback: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });

    const boss = spawnAsherFromSpec(state, makeWardenSpec(10), TURRET_X, [], 260);
    boss.entranceComplete = true;
    boss.speed = 0;
    boss.vy = 0;

    // Step 1 tick -> Phase 1 onEnterCount spawns 2 tethered fissure-husks
    stepSim(state, IDLE_INPUT);
    const initialTethered = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id,
    );
    expect(initialTethered.length).toBe(2);
    expect(boss.activeTetherCount).toBe(2);

    // Park both initial tethered husks safely so they stay alive through the 11s periodic summon
    for (let i = 0; i < initialTethered.length; i += 1) {
      initialTethered[i]!.x = i === 0 ? ROAD_LEFT + 30 : ROAD_RIGHT - 30;
      initialTethered[i]!.y = 260;
      initialTethered[i]!.speed = 0;
      initialTethered[i]!.vy = 0;
    }

    // Trigger periodic summon (3rd fissure-husk) while BOTH initial tethered husks are still alive
    boss.summonCooldownTicks = 1;
    const summonEvs = stepSim(state, IDLE_INPUT);
    expect(
      summonEvs.some(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'summon' && e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(boss.summonedInPhaseCount).toBe(3);

    const allHusks = state.ashers.filter((a) => !a.isBoss && a.hp > 0 && a.kind === 'fissure-husk');
    expect(allHusks.length).toBe(3);

    // Strictly capped at maxLinks = 2 tethered escorts!
    const liveTethered = allHusks.filter((a) => a.summonerBossId === boss.id);
    expect(liveTethered.length).toBe(2);
    const untetheredThird = allHusks.find((a) => a.summonerBossId === undefined);
    expect(untetheredThird).toBeDefined();

    // Park untethered 3rd husk safely off to the side, then kill ONLY the 2 tethered husks -> DR drops cleanly to 0!
    untetheredThird!.x = ROAD_LEFT + 30;
    untetheredThird!.y = 180;
    untetheredThird!.speed = 0;
    untetheredThird!.vy = 0;

    let tetherBroken = false;
    for (const anchor of liveTethered) {
      anchor.x = TURRET_X;
      anchor.y = 460;
      anchor.hp = 1;
      anchor.shield = 0;
      anchor.speed = 0;
      anchor.vy = 0;
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 15 && anchor.hp > 0; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 460, holdFire: t === 0 });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'shield_tether' &&
              e.phase === 'trigger' &&
              e.targetId === boss.id,
          )
        ) {
          tetherBroken = true;
        }
      }
      expect(anchor.hp).toBeLessThanOrEqual(0);
    }
    expect(untetheredThird!.hp).toBeGreaterThan(0);
    expect(tetherBroken).toBe(true);
    expect(boss.activeTetherCount).toBe(0);
    expect(countLiveShieldTethers(state, boss)).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);

    // Also verify: if 1 of the initial 2 tethered husks dies BEFORE periodic summon, the 3rd husk DOES re-tether up to maxLinks=2
    const state2 = createSimState(1212, {
      maxHp: 2000,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const boss2 = spawnAsherFromSpec(state2, makeWardenSpec(10), TURRET_X, [], 260);
    boss2.entranceComplete = true;
    boss2.speed = 0;
    boss2.vy = 0;
    stepSim(state2, IDLE_INPUT);
    const init2 = state2.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss2.id);
    expect(init2.length).toBe(2);
    // Remove 1 tethered escort before periodic summon
    init2[0]!.hp = 0;
    state2.ashers = state2.ashers.filter((a) => a.hp > 0);
    boss2.summonCooldownTicks = 1;
    stepSim(state2, IDLE_INPUT);
    const live2 = state2.ashers.filter((a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss2.id);
    expect(live2.length).toBe(2);
    expect(boss2.activeTetherCount).toBe(2);
  });

  it('[Commit #17 Sim-Crush] collapsing halted-spitter vise preserves equator mover clearance (>=0.55 sumR) across sepPass>=1, handles vertically staggered spitters, and stays deterministic', () => {
    const runCollapsingVise = (seed: number) => {
      const state = createSimState(seed, {
        maxHp: 5000,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const spitterSpec = makeDataAsherSpec('ember-spitter');
      const draggerSpec = makeDataAsherSpec('ash-dragger');
      const stopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 495);

      // Four halted spitters pinned toward the right wall + a 5th arriving spitter collapsing the gap
      // around a dragger already deep in the equator throat (repro of Tide 20 seed=2 tick=957..1499 vise).
      const sLeft = spawnAsherFromSpec(state, spitterSpec, 372.4, [], stopY);
      const sRight = spawnAsherFromSpec(state, spitterSpec, 406.9, [], stopY);
      const sOuter = spawnAsherFromSpec(state, spitterSpec, 434.9, [], stopY);
      const sWall = spawnAsherFromSpec(state, spitterSpec, ROAD_RIGHT - spitterSpec.radius, [], stopY);
      const sArriving = spawnAsherFromSpec(state, spitterSpec, 455.5, [], stopY - 0.5);
      for (const s of [sLeft, sRight, sOuter, sWall]) {
        s.vy = 0;
        s.rangedCooldownTicks = 9999;
      }
      sArriving.rangedCooldownTicks = 9999;

      // Equator-throat dragger + trailing spitter right above it (exercises bilateral pin = 2 protection)
      const dragger = spawnAsherFromSpec(state, draggerSpec, 389.6, [], stopY - 1.2);
      const trailer = spawnAsherFromSpec(state, spitterSpec, 389.6, [], stopY - 21.5);
      trailer.rangedCooldownTicks = 9999;

      // Unrelated 2-carapace pair on the opposite side of the road (r=20, sumR=40, minDist=39.2,
      // 0.72*minDist=28.224, spaced 23px -> 0.575 >= 0.55) so after sepPass=0 (push <= 3.51px ->
      // dx <= 26.51 < 28.224) hadDeepOverlap stays true and mathematically forces sepPass >= 1
      // while dragger is inside the collapsing vise.
      const carapaceSpec = makeDataAsherSpec('slag-carapace');
      const sepTriggers = [140, 163].map((x) =>
        spawnAsherFromSpec(state, carapaceSpec, x, [], 420),
      );
      const trackedMovers = [dragger, trailer, sArriving, ...sepTriggers];

      let minPairRatio = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let maxFwdMult = 0;
      for (let t = 0; t < 120; t += 1) {
        const prevPos = trackedMovers.map((m) => ({
          x: m.x,
          y: m.y,
          baseStep: Math.max(m.vy, m.speed) / TICK_RATE,
        }));
        stepSim(state, IDLE_INPUT);
        for (let mi = 0; mi < trackedMovers.length; mi += 1) {
          const m = trackedMovers[mi]!;
          const prev = prevPos[mi]!;
          expect(m.y, `tick=${t} mover ${m.id} moved backward`).toBeGreaterThanOrEqual(prev.y - 1e-9);
          const dx = Math.abs(m.x - prev.x);
          if (dx > maxLatDx) {
            maxLatDx = dx;
          }
          if (prev.baseStep > 1e-6) {
            const mult = (m.y - prev.y) / prev.baseStep;
            if (mult > maxFwdMult) {
              maxFwdMult = mult;
            }
          }
        }
        const live = state.ashers;
        for (let i = 0; i < live.length; i += 1) {
          const a = live[i]!;
          if (a.hp <= 0 || a.y < 10) continue;
          for (let j = i + 1; j < live.length; j += 1) {
            const b = live[j]!;
            if (b.hp <= 0 || b.y < 10) continue;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minPairRatio) {
              minPairRatio = ratio;
            }
          }
        }
      }
      return {
        minPairRatio,
        maxLatDx,
        maxFwdMult,
        finalDraggerY: dragger.y,
        stopY,
        hash: hashSimState(state),
      };
    };

    const runA = runCollapsingVise(1701);
    const runB = runCollapsingVise(1701);
    expect(runA.minPairRatio).toBeGreaterThanOrEqual(0.55);
    expect(runA.maxLatDx).toBeLessThanOrEqual(4.0 + 1e-6);
    expect(runA.maxFwdMult).toBeLessThan(2.5);
    // Dragger must exit cleanly below the halted spitter line (not deadlock at stopY - 1.2 for 540 ticks)
    expect(runA.finalDraggerY).toBeGreaterThan(runA.stopY + 35);
    expect(runA.hash).toBe(runB.hash);

    // Vertically staggered spitters (e.g. left spitter knocked back 23px above right spitter):
    // verifies BOTH exiting mover (a.y > clusterMaxY 2D clearance-edge math) AND approaching mover
    // (individual Y check prevents false inCollapsingVise trigger).
    const runStaggeredSpitters = (seed: number, moverX: number, moverYOffset: number) => {
      const state = createSimState(seed, {
        maxHp: 5000,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const spitterSpec = makeDataAsherSpec('ember-spitter');
      const draggerSpec = makeDataAsherSpec('ash-dragger');
      const stopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 495);

      const u0 = spawnAsherFromSpec(state, spitterSpec, 370, [], stopY - 23);
      const u1 = spawnAsherFromSpec(state, spitterSpec, 386, [], stopY);
      u0.vy = 0;
      u0.speed = 0; // pin u0 at knocked-back staggered Y so geometry stays staggered
      u0.rangedCooldownTicks = 9999;
      u1.vy = 0;
      u1.speed = 0;
      u1.rangedCooldownTicks = 9999;

      const mover = spawnAsherFromSpec(state, draggerSpec, moverX, [], stopY + moverYOffset);
      let minPairRatio = Number.POSITIVE_INFINITY;
      let maxLatDx = 0;
      let maxFwdMult = 0;
      for (let t = 0; t < 120; t += 1) {
        const prevX = mover.x;
        const prevY = mover.y;
        const baseStep = Math.max(mover.vy, mover.speed) / TICK_RATE;
        stepSim(state, IDLE_INPUT);
        expect(mover.y, `stagger tick=${t} moved backward`).toBeGreaterThanOrEqual(prevY - 1e-9);
        const dx = Math.abs(mover.x - prevX);
        if (dx > maxLatDx) {
          maxLatDx = dx;
        }
        if (baseStep > 1e-6) {
          const mult = (mover.y - prevY) / baseStep;
          if (mult > maxFwdMult) {
            maxFwdMult = mult;
          }
        }
        const live = state.ashers;
        for (let i = 0; i < live.length; i += 1) {
          const a = live[i]!;
          for (let j = i + 1; j < live.length; j += 1) {
            const b = live[j]!;
            const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
            if (ratio < minPairRatio) {
              minPairRatio = ratio;
            }
          }
        }
      }
      return { minPairRatio, maxLatDx, maxFwdMult, finalY: mover.y, stopY, hash: hashSimState(state) };
    };

    // Case 2a: Exiting mover below clusterMaxY beside u1=(386, stopY) and u0=(370, stopY-23)
    const stagExitA = runStaggeredSpitters(1702, 374, 1);
    const stagExitB = runStaggeredSpitters(1702, 374, 1);
    expect(stagExitA.minPairRatio).toBeGreaterThanOrEqual(0.55);
    expect(stagExitA.maxLatDx).toBeLessThanOrEqual(4.0 + 1e-6);
    expect(stagExitA.maxFwdMult).toBeLessThan(2.5);
    expect(stagExitA.finalY).toBeGreaterThan(stagExitA.stopY + 35);
    expect(stagExitA.hash).toBe(stagExitB.hash);

    // Case 2b: Approaching mover at (379, stopY-17) between staggered u0 & u1 must NOT falsely enter vise
    const stagApproachA = runStaggeredSpitters(1703, 379, -17);
    const stagApproachB = runStaggeredSpitters(1703, 379, -17);
    expect(stagApproachA.minPairRatio).toBeGreaterThanOrEqual(0.55);
    expect(stagApproachA.maxLatDx).toBeLessThanOrEqual(4.0 + 1e-6);
    expect(stagApproachA.maxFwdMult).toBeLessThan(2.5);
    expect(stagApproachA.finalY).toBeGreaterThan(stagApproachA.stopY + 20);
    expect(stagApproachA.hash).toBe(stagApproachB.hash);
  });

  it('[Red-Team A2] Closes 1-HP shield-sliver free charge_interrupt loophole (Breachfang & Ironspine) and mirrors charge_interrupt + multi-bolt Aegis parity in tools/balance/sim.ts', () => {
    const makeBurstTurret = (damage: number) => ({
      ...DEFAULT_TURRET_SPEC,
      damage,
      critChance: 0,
      fireRate: 60,
      projectileSpeed: 6000,
      spreadRad: 0,
      knockback: 0,
      maxHeat: 1000,
      heatPerShot: 0,
    });

    // 1. Breachfang P1 (maxHp=2100, ci=0.06 -> damageThreshold=126, minMeaningfulShield=max(10, 25.2)=25.2)
    const runBreachfangShieldCase = (prevShield: number, shotDamage: number) => {
      const state = createSimState(2201, {
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: makeBurstTurret(shotDamage),
        tideProvider: makeEmptyHoldProvider(),
      });
      const boss = spawnAsherFromSpec(state, makeWardenSpec(15), TURRET_X, [], 420);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.armor = 0;
      boss.shieldDamageReduction = 0;
      boss.shield = prevShield;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 69;
      boss.telegraphDamageTaken = 0;

      let interrupted = false;
      let hitLanded = false;
      for (let t = 0; t < 15 && !hitLanded; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
          hitLanded = true;
        }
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
      return { boss, hitLanded, interrupted };
    };

    // 1a. 1-HP shield sliver MUST NOT trigger charge_interrupt
    const bfSliver = runBreachfangShieldCase(1, 10);
    expect(bfSliver.boss.maxHp).toBe(2100);
    expect(bfSliver.hitLanded).toBe(true);
    expect(bfSliver.boss.shield).toBe(0);
    expect(bfSliver.interrupted).toBe(false);
    expect(bfSliver.boss.telegraphKind).toBe('lunge_surge');
    expect(bfSliver.boss.chargeInterruptStaggerTicks ?? 0).toBe(0);

    // 1b. Sub-threshold shield (25 < 25.2) MUST NOT trigger charge_interrupt
    const bfBelowFloor = runBreachfangShieldCase(25, 30);
    expect(bfBelowFloor.hitLanded).toBe(true);
    expect(bfBelowFloor.boss.shield).toBe(0);
    expect(bfBelowFloor.interrupted).toBe(false);
    expect(bfBelowFloor.boss.telegraphKind).toBe('lunge_surge');

    // 1c. Meaningful shield break (26 >= 25.2) DOES trigger charge_interrupt even with total dmg 30 < 126
    const bfMeaningful = runBreachfangShieldCase(26, 30);
    expect(bfMeaningful.hitLanded).toBe(true);
    expect(bfMeaningful.boss.shield).toBe(0);
    expect(bfMeaningful.interrupted).toBe(true);
    expect(bfMeaningful.boss.telegraphKind).toBeNull();
    expect(bfMeaningful.boss.telegraphShieldDamageTaken).toBe(0);
    expect(bfMeaningful.boss.chargeInterruptStaggerTicks).toBe(54);

    // 1d. 1-HP shield sliver + heavy 100-dmg Ridgebreaker shot (accumulatedShieldDmg=1 < 25.2, totalDmg=100 < 126) MUST NOT interrupt
    const bfHeavySliver = runBreachfangShieldCase(1, 100);
    expect(bfHeavySliver.hitLanded).toBe(true);
    expect(bfHeavySliver.boss.shield).toBe(0);
    expect(bfHeavySliver.boss.telegraphShieldDamageTaken).toBeCloseTo(1, 6);
    expect(bfHeavySliver.boss.telegraphDamageTaken).toBeCloseTo(100, 6);
    expect(bfHeavySliver.interrupted).toBe(false);
    expect(bfHeavySliver.boss.telegraphKind).toBe('lunge_surge');

    // 1e. Multi-hit rapid-fire shield strip (Ashrain 6x18 dmg stripping 100-HP shield -> final prevShield=10 < 25.2,
    //     totalDmg=108 < 126, cumulative telegraphShieldDamageTaken=100 >= 25.2) MUST interrupt + hash sensitivity!
    {
      const state = createSimState(2203, {
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: { ...makeBurstTurret(18), fireRate: 20 },
        tideProvider: makeEmptyHoldProvider(),
      });
      const boss = spawnAsherFromSpec(state, makeWardenSpec(15), TURRET_X, [], 420);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.armor = 0;
      boss.shieldDamageReduction = 0;
      boss.shield = 100;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 69;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;

      let hits = 0;
      let interrupted = false;
      let midHashChecked = false;
      for (let t = 0; t < 35 && !interrupted; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        for (const e of evs) {
          if (e.type === 'hit' && e.targetId === boss.id) {
            hits += 1;
          }
          if (
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger' &&
            e.targetId === boss.id
          ) {
            interrupted = true;
          }
        }
        if (hits === 5 && !midHashChecked) {
          midHashChecked = true;
          expect(boss.shield).toBeCloseTo(10, 6);
          expect(boss.telegraphShieldDamageTaken).toBeCloseTo(90, 6);
          expect(interrupted).toBe(false);
          const hBefore = hashSimState(state);
          boss.telegraphShieldDamageTaken = 91;
          expect(hashSimState(state)).not.toBe(hBefore);
          boss.telegraphShieldDamageTaken = 90;
          expect(hashSimState(state)).toBe(hBefore);
        }
      }
      expect(midHashChecked).toBe(true);
      expect(hits).toBe(6);
      expect(boss.shield).toBe(0);
      expect(interrupted).toBe(true);
      expect(boss.telegraphKind).toBeNull();
      expect(boss.telegraphDamageTaken).toBe(0);
      expect(boss.telegraphShieldDamageTaken).toBe(0);
      expect(boss.chargeInterruptStaggerTicks).toBe(54);
    }

    // 2. Ironspine P3 (maxHp=560, fallback 0.10 -> damageThreshold=56, minMeaningfulShield=max(10, 11.2)=11.2)
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const p3Iron = ironDef.phases[2];
    const runIronspineShieldCase = (prevShield: number, shotDamage: number) => {
      const state = createSimState(2202, {
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: makeBurstTurret(shotDamage),
        tideProvider: makeEmptyHoldProvider(),
      });
      const boss = spawnAsherFromSpec(state, makeWardenSpec(5), TURRET_X, [], 420);
      boss.entranceComplete = true;
      transitionTidebringerPhase(state, boss, ironDef, p3Iron, [], {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      });
      state.ashers = [boss];
      boss.phaseTransitionTicks = 0;
      boss.armor = 0;
      boss.shieldDamageReduction = 0;
      boss.shield = prevShield;
      boss.hp = Math.round(boss.maxHp * 0.25);
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 30;
      boss.telegraphTotalTicks = 45;
      boss.telegraphDamageTaken = 0;

      let interrupted = false;
      let hitLanded = false;
      for (let t = 0; t < 15 && !hitLanded; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
          hitLanded = true;
        }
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
      return { boss, hitLanded, interrupted };
    };

    // 2a. 1-HP shield sliver on Ironspine MUST NOT trigger charge_interrupt
    const ironSliver = runIronspineShieldCase(1, 10);
    expect(ironSliver.boss.maxHp).toBe(560);
    expect(ironSliver.hitLanded).toBe(true);
    expect(ironSliver.boss.shield).toBe(0);
    expect(ironSliver.interrupted).toBe(false);
    expect(ironSliver.boss.telegraphKind).toBe('lunge_surge');

    // 2b. Meaningful shield break (12 >= 10) on Ironspine P3 DOES trigger charge_interrupt (Commit #74B explicit 0.75s = 45t stagger)
    const ironMeaningful = runIronspineShieldCase(12, 15);
    expect(ironMeaningful.hitLanded).toBe(true);
    expect(ironMeaningful.boss.shield).toBe(0);
    expect(ironMeaningful.interrupted).toBe(true);
    expect(ironMeaningful.boss.telegraphKind).toBeNull();
    expect(ironMeaningful.boss.chargeInterruptStaggerTicks ?? 0).toBe(Math.round(0.75 * TICK_RATE));

    // 2c. Synthetic non-phaseCi Boss fallback still grants 27t default stagger on meaningful shield shatter
    const synthFallbackState = createSimState(7402, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const synthBoss = spawnAsherFromSpec(synthFallbackState, makeWardenSpec(5), TURRET_X, [], 450);
    synthBoss.entranceComplete = true;
    synthBoss.tidebringerId = undefined;
    synthBoss.chargeInterruptThresholdRatio = 0.1;
    synthBoss.chargeInterruptPushbackPx = 0;
    synthBoss.shield = 0;
    synthBoss.telegraphKind = 'lunge_surge';
    synthBoss.telegraphTicksLeft = 30;
    synthBoss.telegraphTotalTicks = 45;
    expect(maybeTriggerTidebringerChargeInterrupt(synthFallbackState, synthBoss, 15, 15, [])).toBe(
      true,
    );
    expect(synthBoss.chargeInterruptStaggerTicks ?? 0).toBe(27);

    // 3. tools/balance/sim.ts parity:
    //    (a) 0.10 fallback charge_interrupt on ranged_barrage without explicit chargeInterrupt
    //    (b) 1-HP shield-sliver break does NOT free-interrupt in sim.ts
    //    (c) Multi-bolt ranged_barrage consumes Aegis for 1 bolt and aggregates remaining bolts into 1 hit (1 counter-salvo)
    const baseTurret = TURRET_BY_ID['ridgebreaker'];
    const baseTide1 = TIDES[0]!;
    const aegisCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'regenerating_aegis_plate'),
    )!;
    const counterCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'hit_triggered_counter_salvo'),
    )!;

    const makeParityBoss = (opts: {
      baseHp: number;
      shieldGrantRatio: number;
      damagePerHit: number;
      projectileCount: number;
      intervalSec: number;
      telegraphSec: number;
      withExplicitCi: boolean;
    }): TidebringerDef => {
      const p1: TidebringerPhaseDef = {
        phaseIndex: 1,
        name: '校准相位一',
        hpThresholdRatio: 1,
        transitionStaggerSec: 0,
        speed: 0,
        stopRange: 700,
        shieldGrantRatio: opts.shieldGrantRatio,
        shieldDamageReduction: 0,
        armorHardness: 0,
        knockbackResist: 1,
        pressure: {
          kind: 'ranged_barrage',
          range: 1100,
          intervalSec: opts.intervalSec,
          telegraphSec: opts.telegraphSec,
          projectileCount: opts.projectileCount,
          damagePerHit: opts.damagePerHit,
        },
        ...(opts.withExplicitCi
          ? {
              chargeInterrupt: {
                damageThresholdRatio: 0.06,
                staggerSec: 0.9,
                pushbackRoadUnits: 0,
              },
            }
          : {}),
      };
      return {
        ...TIDEBRINGER_BY_ID['tidebringer-veilcaster'],
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: opts.baseHp,
        phases: [
          p1,
          { ...p1, phaseIndex: 2, hpThresholdRatio: 0.02 },
          { ...p1, phaseIndex: 3, hpThresholdRatio: 0.01 },
        ],
      };
    };

    const singleTide: TideDef = {
      ...baseTide1,
      tideNumber: 1,
      hpScale: 1,
      groups: [],
    };

    // 3a. Fallback 0.10 charge_interrupt in sim.ts (no explicit chargeInterrupt):
    // Boss maxHp=400 (10% threshold=40), barrage telegraph=1.0s, turret deals 60/shot at 2/s -> interrupts every telegraph, 0 hull dmg!
    const fallbackBoss = makeParityBoss({
      baseHp: 400,
      shieldGrantRatio: 0,
      damagePerHit: 10,
      projectileCount: 3,
      intervalSec: 2.0,
      telegraphSec: 1.0,
      withExplicitCi: false,
    });
    const fallbackTurret: TurretDef = {
      ...baseTurret,
      stats: {
        ...baseTurret.stats,
        damage: 60,
        fireRate: 2.0,
        range: 1100,
        heatPerShot: 0,
        critChance: 0,
      },
    };
    const fallbackRes = simulateRun({
      data: {
        turrets: [fallbackTurret],
        cards: UPGRADE_CARDS,
        ashlings: ASHLINGS,
        tides: [singleTide],
        tidebringers: [fallbackBoss],
      },
      turretId: fallbackTurret.id,
      seed: 2210,
      profile: 'tactical',
      enableDraft: false,
    });
    expect(fallbackRes.won).toBe(true);
    expect(fallbackRes.telemetry.hullDamageTaken).toBe(0);

    // 3b. 1-HP shield sliver in sim.ts (maxHp=2000, ci=0.06 -> threshold=120, minMeaningfulShield=24):
    // Boss starts with 1-HP shield (ratio 0.0005), slow 10-dmg turret shatters 1-HP sliver during 0.8s telegraph -> MUST NOT free-interrupt!
    const sliverBoss = makeParityBoss({
      baseHp: 2000,
      shieldGrantRatio: 0.0005, // 1 HP shield
      damagePerHit: 35,
      projectileCount: 3,
      intervalSec: 1.2,
      telegraphSec: 0.8,
      withExplicitCi: true,
    });
    const chipTurret: TurretDef = {
      ...baseTurret,
      stats: {
        ...baseTurret.stats,
        damage: 10,
        fireRate: 2.0,
        range: 1100,
        heatPerShot: 0,
        critChance: 0,
      },
    };
    const sliverRes = simulateRun({
      data: {
        turrets: [chipTurret],
        cards: UPGRADE_CARDS,
        ashlings: ASHLINGS,
        tides: [singleTide],
        tidebringers: [sliverBoss],
      },
      turretId: chipTurret.id,
      seed: 2211,
      profile: 'tactical',
      enableDraft: false,
    });
    // Without the A2 sliver fix, shattering the 1-HP shield free-interrupted the first barrage;
    // with the fix, the 3x35=105 barrage fires on schedule and drains the 100 HP hull in 1 salvo.
    expect(sliverRes.won).toBe(false);
    expect(sliverRes.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(100);

    // 3c. Multi-bolt ranged_barrage Aegis + single-breach counter-salvo parity in sim.ts:
    // Boss fires 4-bolt barrage (damagePerHit=25 => 100 raw); with Aegis ready, 1 bolt is blocked (aegisBlocks=1),
    // remaining (4-1)*25 = 75 HP lands in ONE aggregated breach (leaving 25 HP and firing 1 counter-salvo hit).
    // Salvo 2 (Aegis down) lands 4*25 = 100 HP aggregated in ONE lethal breach (0 extra counter-salvos).
    const zeroCdCounterCard = {
      ...counterCard,
      ruleHook: {
        ...counterCard.ruleHook,
        effects: counterCard.ruleHook.effects.map((e) =>
          e.kind === 'hit_triggered_counter_salvo'
            ? { ...e, counterCooldownSec: 0, counterShots: 1 }
            : e,
        ),
      },
    };
    const longAegisCard = {
      ...aegisCard,
      ruleHook: {
        ...aegisCard.ruleHook,
        effects: aegisCard.ruleHook.effects.map((e) =>
          e.kind === 'regenerating_aegis_plate' ? { ...e, rechargeSec: 999 } : e,
        ),
      },
    };
    const barrageBoss = makeParityBoss({
      baseHp: 50000,
      shieldGrantRatio: 0,
      damagePerHit: 25,
      projectileCount: 4,
      intervalSec: 0.5,
      telegraphSec: 0.2,
      withExplicitCi: false,
    });
    const passiveTurret: TurretDef = {
      ...baseTurret,
      stats: {
        ...baseTurret.stats,
        damage: 0.01,
        fireRate: 0.05,
        range: 1100,
        heatPerShot: 0,
        critChance: 0,
      },
    };
    const aegisRes = simulateRun({
      data: {
        turrets: [passiveTurret],
        cards: [longAegisCard, zeroCdCounterCard],
        ashlings: ASHLINGS,
        tides: [singleTide],
        tidebringers: [barrageBoss],
      },
      turretId: passiveTurret.id,
      seed: 2212,
      profile: 'tactical',
      startingCardIds: [longAegisCard.id, zeroCdCounterCard.id],
      enableDraft: false,
    });
    expect(aegisRes.won).toBe(false);
    expect(aegisRes.telemetry.aegisBlocks).toBe(1);
    // Old per-bolt loop fired 3 counter-salvos on Salvo 1 (25+25+25) and only 100 total hullDmg!
    expect(aegisRes.telemetry.counterSalvoHits).toBe(1);
    expect(aegisRes.telemetry.hullDamageTaken).toBe(175);

    // 3d. Multi-hit rapid-fire shield strip in tools/balance/sim.ts:
    // Boss maxHp=2100 (ci=0.06 -> threshold=126, minMeaningfulShield=25.2) starts with 100-HP shield.
    // 18-dmg 8/s turret strips shield across multiple shots during 0.70s telegraph (final prevShield=10 < 25.2,
    // telegraph dmg 90 < 126, cumulative tbTelegraphShieldDamage=82 >= 25.2) -> MUST interrupt barrage!
    const multiHitBaseBoss = makeParityBoss({
      baseHp: 2100,
      shieldGrantRatio: 100 / 2100,
      damagePerHit: 35,
      projectileCount: 3,
      intervalSec: 0.05,
      telegraphSec: 0.7,
      withExplicitCi: true,
    });
    const p1MultiHit: TidebringerPhaseDef = {
      ...multiHitBaseBoss.phases[0],
      chargeInterrupt: multiHitBaseBoss.phases[0].chargeInterrupt
        ? { ...multiHitBaseBoss.phases[0].chargeInterrupt, staggerSec: 25 }
        : undefined,
    };
    const multiHitBoss: TidebringerDef = {
      ...multiHitBaseBoss,
      phases: [
        p1MultiHit,
        { ...multiHitBaseBoss.phases[1], pressure: undefined },
        { ...multiHitBaseBoss.phases[2], pressure: undefined },
      ],
    };
    const ashrainParityTurret: TurretDef = {
      ...baseTurret,
      stats: {
        ...baseTurret.stats,
        damage: 18,
        fireRate: 8.0,
        range: 1100,
        heatPerShot: 0,
        critChance: 0,
        armorShred: 0,
      },
    };
    const multiHitRes = simulateRun({
      data: {
        turrets: [ashrainParityTurret],
        cards: UPGRADE_CARDS,
        ashlings: ASHLINGS,
        tides: [singleTide],
        tidebringers: [multiHitBoss],
      },
      turretId: ashrainParityTurret.id,
      seed: 2213,
      profile: 'tactical',
      enableDraft: false,
    });
    expect(multiHitRes.won).toBe(true);
    expect(multiHitRes.telemetry.hullDamageTaken).toBe(0);
  });

  it('[Red-Team A5] Clears Ashencrown Live Law Badge (y=109..129) for rear-fallback summons and knockback/charge_interrupt floors while keeping non-law Bosses unchanged', () => {
    // 1. Rear-fallback spawnTidebringerSummons: Ashencrown P1 (thermal_suppression) clamps ember-spitter >= 146 (132+14+2=148)
    const ashSummonState = createSimState(2205, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const ashBoss = spawnAsherFromSpec(ashSummonState, makeWardenSpec(20), TURRET_X, [], BOSS_ENGAGE_Y);
    ashBoss.entranceComplete = true;
    expect(hasTidebringerRuleOverride(ashBoss)).toBe(true);
    expect(getActiveTidebringerRuleOverride(ashSummonState)?.kind).toBe('thermal_suppression');

    const ashSpawned = spawnTidebringerSummons(
      ashSummonState,
      ashBoss,
      {
        ashlingId: 'ember-spitter',
        onEnterCount: 2,
        periodicCount: 0,
        intervalSec: 15,
        maxTotalSummons: 2,
        flankOffset: 0,
      },
      2,
      [],
      {
        // Force rear-fallback candidate row above boss.y (clamped at minY)
        findBestLateralX: (baseX, candY) => (candY <= ashBoss.y ? baseX : null),
        minClearanceToAshers: () => 50,
      },
    );
    expect(ashSpawned).toBe(2);
    const ashEscorts = ashSummonState.ashers.filter((a) => !a.isBoss && a.summonerBossId === ashBoss.id);
    expect(ashEscorts.length).toBe(2);
    for (const esc of ashEscorts) {
      expect(esc.y).toBeGreaterThanOrEqual(154);
      expect(esc.y).toBeGreaterThanOrEqual(Math.max(TOP_ENGAGE_Y, 140) + esc.radius + 2);
      expect(esc.y - esc.radius).toBeGreaterThan(141); // Completely clear of Law Badge y=109..129 (+12px margin)
    }

    // Non-law Boss (Veilcaster P2 ember-spitter) uses Commit #89K [R60-C3-1] 118+r+2=134 floor (+12px below y=108 bar)
    // [R29-S3] Position Boss at y=198 (134 + 46 + 14 + 4) so rawRearY === 134 without penetrating Boss hitbox
    const veilSummonState = createSimState(2206, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const veilBoss = spawnAsherFromSpec(veilSummonState, makeWardenSpec(10), TURRET_X, [], 198);
    veilBoss.entranceComplete = true;
    expect(hasTidebringerRuleOverride(veilBoss)).toBe(false);
    const veilSpawned = spawnTidebringerSummons(
      veilSummonState,
      veilBoss,
      {
        ashlingId: 'ember-spitter',
        onEnterCount: 1,
        periodicCount: 0,
        intervalSec: 10,
        maxTotalSummons: 1,
        flankOffset: 0,
      },
      1,
      [],
      {
        findBestLateralX: (baseX, candY) => (candY < veilBoss.y - 12 ? baseX : null),
        minClearanceToAshers: () => 50,
      },
    );
    expect(veilSpawned).toBe(1);
    const veilEscort = veilSummonState.ashers.find((a) => !a.isBoss && a.summonerBossId === veilBoss.id)!;
    expect(veilEscort.y).toBe(Math.max(TOP_ENGAGE_Y, 118) + veilEscort.radius + 2);

    // 2. Knockback floor (src/sim/engine.ts): engaged Ashencrown at y=185 clamps >= max(BOSS_ENGAGE_Y, 130 + radius),
    //    already-higher Ashencrown at y=155 is never pushed forward, and non-law Breachfang keeps 108 + radius = 157.
    const kbTurret = {
      ...DEFAULT_TURRET_SPEC,
      damage: 10,
      critChance: 0,
      fireRate: 20,
      projectileSpeed: 2400,
      spreadRad: 0,
      knockback: 260,
      maxHeat: 1000,
      heatPerShot: 0,
    };
    const runKbFloor = (tideNumber: number, startY: number) => {
      const state = createSimState(2207, {
        turretSpec: kbTurret,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const spec = { ...makeWardenSpec(tideNumber), speed: 0 };
      const boss = spawnAsherFromSpec(state, spec, TURRET_X, [], startY);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.kbResist = 0;

      let hitLanded = false;
      for (let t = 0; t < 30 && !hitLanded; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
          hitLanded = true;
        }
      }
      return { boss, hitLanded };
    };

    const ashKb = runKbFloor(20, 185);
    const ashMinY = Math.max(BOSS_ENGAGE_Y, 130 + ashKb.boss.radius);
    expect(ashKb.hitLanded).toBe(true);
    expect(ashKb.boss.y).toBe(ashMinY);
    expect(ashKb.boss.y - ashKb.boss.radius).toBeGreaterThan(129);

    const ashHighKb = runKbFloor(20, 155);
    expect(ashHighKb.hitLanded).toBe(true);
    expect(ashHighKb.boss.y).toBe(155); // Preserves Math.min(baseY, minBossY) — never pushed forward

    const bfKb = runKbFloor(15, 185);
    const bfMinY = Math.max(BOSS_ENGAGE_Y, 108 + bfKb.boss.radius);
    expect(bfKb.hitLanded).toBe(true);
    expect(bfKb.boss.y).toBe(bfMinY);
    expect(bfKb.boss.y - bfKb.boss.radius).toBe(108);

    // 3. charge_interrupt pushback floor (src/sim/tidebringer.ts): engaged Ashencrown at y=185 clamps >= max(BOSS_ENGAGE_Y, 130 + radius),
    //    already-higher Ashencrown at y=155 is never pushed forward, and Breachfang keeps 108 + radius = 157.
    const runInterruptFloor = (tideNumber: number, startY: number, pushPx: number) => {
      const state = createSimState(2208, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const boss = spawnAsherFromSpec(state, makeWardenSpec(tideNumber), TURRET_X, [], startY);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 30;
      boss.telegraphTotalTicks = 60;
      boss.telegraphDamageTaken = 0;
      boss.chargeInterruptPushbackPx = pushPx;

      const evs: SimEvent[] = [];
      const triggered = maybeTriggerTidebringerChargeInterrupt(
        state,
        boss,
        boss.shield,
        boss.maxHp,
        evs,
      );
      return { boss, triggered };
    };

    const ashIntr = runInterruptFloor(20, 185, 90);
    expect(ashIntr.triggered).toBe(true);
    expect(ashIntr.boss.y).toBe(Math.max(BOSS_ENGAGE_Y, 130 + ashIntr.boss.radius));
    expect(ashIntr.boss.y - ashIntr.boss.radius).toBeGreaterThan(129);

    const ashHighIntr = runInterruptFloor(20, 155, 90);
    expect(ashHighIntr.triggered).toBe(true);
    expect(ashHighIntr.boss.y).toBe(155); // Never pushed forward past baseY

    const bfIntr = runInterruptFloor(15, 185, 90);
    expect(bfIntr.triggered).toBe(true);
    expect(bfIntr.boss.y).toBe(Math.max(BOSS_ENGAGE_Y, 108 + bfIntr.boss.radius));
    expect(bfIntr.boss.y - bfIntr.boss.radius).toBe(108);
  });

  it('[R8 C5-1] Post-climax burn-zone kill & same-tick scorch-hexer counter-salvo kill finalize clean victory without #16 self-burn defeat or #36 ember charge leaks', () => {
    // 1. Burn-zone kills Tide 20 Ashencrown while turret is 1 shot from #16 lethal overheat self-burn
    const burnState = createSimState(8501, {
      totalTides: 1,
      maxHp: 500,
      enableUpgrades: false,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 10,
        fireRate: 20,
        maxHeat: 100,
        heatPerShot: 15,
        coolRate: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    burnState.hp = 5;
    burnState.turret.heat = 95;
    burnState.turret.fireCooldown = 0;
    burnState.cardMods.hasManualVentBarrier = true;
    burnState.cardMods.ventBarrierOverheatSelfDamage = 20;
    burnState.expansionMods = {
      ...createDefaultExpansionCardModifiers(),
      hasEmberDetonator: true,
      globalEmberChargeCount: 3,
    };

    const burnBoss = spawnAsherFromSpec(burnState, makeWardenSpec(20), TURRET_X, [], 220);
    burnBoss.entranceComplete = true;
    burnBoss.phase1SummonTriggered = true;
    burnBoss.formIndex = 3;
    burnBoss.hp = 5;
    burnBoss.shield = 0;

    const burnEscort = spawnAsherFromSpec(burnState, makeDataAsherSpec('ember-spitter', 1), TURRET_X + 70, [], 280);
    burnEscort.emberChargeCount = 3;
    burnEscort.emberChargeTicksLeft = 180;
    burnEscort.arcAnchorTicksLeft = 180;

    burnState.burnZones.push({
      id: 9001,
      x: burnBoss.x,
      y: burnBoss.y,
      radius: 80,
      dps: 600,
      remainingTicks: 30,
      maxTicks: 30,
      armorShred: 0,
    });

    const burnEvs = stepSim(burnState, { aimX: TURRET_X, aimY: 220, holdFire: true });
    expect(burnState.phase).toBe('victory');
    expect(burnState.hp).toBe(5);
    expect(burnState.summary?.outcome).toBe('victory');
    expect(burnEscort.emberChargeCount).toBe(0);
    expect(burnEscort.arcAnchorTicksLeft).toBe(0);
    expect(burnState.expansionMods!.globalEmberChargeCount).toBe(0);
    expect(burnEvs.some((e) => e.type === 'overheat')).toBe(false);
    expect(burnEvs.some((e) => e.type === 'turret_hit')).toBe(false);
    expect(burnEvs.some((e) => e.type === 'run_end' && e.outcome === 'victory')).toBe(true);

    // 2. Banishment cleanup in applyDamageToAsher releases #36 globalEmberChargeCount & arcAnchorTicksLeft
    //    even when combat stays open (e.g. second boss present so onLeaveCombatExpansion does not mask leaks)
    const leakState = createSimState(8502, {
      totalTides: 2,
      maxHp: 500,
      enableUpgrades: false,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 500,
        fireRate: 20,
        projectileSpeed: 2400,
        spreadRad: 0,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    leakState.expansionMods = {
      ...createDefaultExpansionCardModifiers(),
      hasEmberDetonator: true,
      globalEmberChargeCount: 4,
    };

    const climaxBoss = spawnAsherFromSpec(leakState, makeWardenSpec(20), TURRET_X, [], 240);
    climaxBoss.entranceComplete = true;
    climaxBoss.phase1SummonTriggered = true;
    climaxBoss.formIndex = 3;
    climaxBoss.hp = 10;
    climaxBoss.shield = 0;
    climaxBoss.speed = 0;

    // Second boss keeps combat active after banishment so globalEmberChargeCount is NOT reset by onLeaveCombatExpansion
    const holdBoss = spawnAsherFromSpec(leakState, makeWardenSpec(5), TURRET_X + 120, [], 260);
    holdBoss.entranceComplete = true;
    holdBoss.phase1SummonTriggered = true;
    holdBoss.speed = 0;

    const taggedEscort = spawnAsherFromSpec(leakState, makeDataAsherSpec('cinder-dart', 1), TURRET_X - 110, [], 300);
    taggedEscort.emberChargeCount = 4;
    taggedEscort.emberChargeTicksLeft = 240;
    taggedEscort.arcAnchorTicksLeft = 240;
    taggedEscort.speed = 0;

    for (let t = 0; t < 20 && climaxBoss.hp > 0; t += 1) {
      stepSim(leakState, { aimX: climaxBoss.x, aimY: climaxBoss.y, holdFire: true });
    }
    expect(climaxBoss.hp).toBeLessThanOrEqual(0);
    expect(leakState.phase).toBe('combat');
    expect(taggedEscort.hp).toBe(0);
    expect(taggedEscort.emberChargeCount).toBe(0);
    expect(taggedEscort.arcAnchorTicksLeft).toBe(0);
    expect(leakState.expansionMods!.globalEmberChargeCount).toBe(0);

    // 3. Same-tick scorch-hexer spit + counter-salvo Ashencrown kill must NOT flush stale pendingHeatOnHit into #16 defeat or spurious overheat
    const salvoState = createSimState(8503, {
      totalTides: 1,
      maxHp: 500,
      enableUpgrades: false,
      includeExpansionCards: true,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 400,
        fireRate: 2,
        maxHeat: 100,
        heatPerShot: 0,
        coolRate: 0,
        range: 980,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    salvoState.hp = 12;
    salvoState.turret.heat = 95;
    salvoState.cardMods.hasManualVentBarrier = true;
    salvoState.cardMods.ventBarrierOverheatSelfDamage = 20;
    salvoState.cardMods.counterSalvoShots = 1;
    salvoState.cardMods.counterSalvoCooldownSec = 0;
    salvoState.cardMods.ricochetBounces = 1;
    salvoState.cardMods.ricochetSearchRadius = 400;

    const hexer = spawnAsherFromSpec(salvoState, makeDataAsherSpec('scorch-hexer', 1), TURRET_X, [], 415);
    hexer.y = salvoState.world.defenseLineY - (hexer.stopRange ?? 0);
    hexer.vy = 0;
    hexer.rangedCooldownTicks = 1;
    hexer.hp = 1000; // survives shot 1 while ricochet kills Ashencrown, then gets banished

    const salvoBoss = spawnAsherFromSpec(salvoState, makeWardenSpec(20), TURRET_X + 40, [], hexer.y - 30);
    salvoBoss.entranceComplete = true;
    salvoBoss.phase1SummonTriggered = true;
    salvoBoss.formIndex = 3;
    salvoBoss.hp = 10;
    salvoBoss.shield = 0;
    salvoBoss.speed = 0;

    const salvoEvs = stepSim(salvoState, IDLE_INPUT);
    expect(salvoState.phase).toBe('victory');
    expect(salvoState.hp).toBeGreaterThan(0);
    expect(salvoState.turret.overheated).toBe(false);
    expect(salvoEvs.some((e) => e.type === 'overheat')).toBe(false);
    expect(salvoEvs.some((e) => e.type === 'run_end' && e.outcome === 'victory')).toBe(true);
  });

  it('[R8 C1-1] resolveChargeInterruptPushbackClearance keeps displaced escorts clear of Top Boss HP Bar (108) and Ashencrown Law Badge (132)', () => {
    const runPushbackEscortCase = (tideNumber: number, bossStartY: number) => {
      const state = createSimState(8101 + tideNumber, {
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: tideNumber === 20 ? 900 : 250,
          critChance: 0,
          fireRate: 20,
          projectileSpeed: 2400,
          spreadRad: 0,
          knockback: 0,
          maxHeat: 1000,
          heatPerShot: 0,
        },
        tideProvider: makeEmptyHoldProvider(),
      });
      const bossSpec = { ...makeWardenSpec(tideNumber), speed: 0 };
      const boss = spawnAsherFromSpec(state, bossSpec, TURRET_X, [], bossStartY);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      if (tideNumber === 20) {
        boss.formIndex = 3;
      }
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 60;
      boss.telegraphDamageTaken = 0;
      boss.chargeInterruptPushbackPx = 120;

      // Place escort right above post-pushback boss center so preferBelow === false (evaluates aboveY first)
      const postBossY = Math.max(
        BOSS_ENGAGE_Y,
        (hasTidebringerRuleOverride(boss) ? 130 : 108) + boss.radius,
      );
      const escort = spawnAsherFromSpec(
        state,
        { ...makeDataAsherSpec('cinder-dart', 1), speed: 0 },
        TURRET_X,
        [],
        postBossY - 12,
      );
      escort.vy = 0;

      // Pack flankers along baseY so lateral slots at baseY are blocked and clearance MUST move vertically to aboveY
      const flankXs = [72, 100, 128, 156, 184, 212, 328, 356, 384, 412, 440, 468];
      for (const fx of flankXs) {
        const blocker = spawnAsherFromSpec(
          state,
          { ...makeDataAsherSpec('slag-carapace', 1), speed: 0 },
          fx,
          [],
          escort.y,
        );
        blocker.vy = 0;
      }

      let interrupted = false;
      for (let t = 0; t < 25 && !interrupted; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'charge_interrupt' &&
              e.phase === 'trigger',
          )
        ) {
          interrupted = true;
        }
      }
      return { boss, escort, interrupted };
    };

    const ashRes = runPushbackEscortCase(20, 215);
    expect(ashRes.interrupted).toBe(true);
    const ashMinY = Math.max(TOP_ENGAGE_Y, 132) + ashRes.escort.radius + 2;
    expect(ashRes.escort.y).toBeGreaterThanOrEqual(ashMinY);
    expect(ashRes.escort.y - ashRes.escort.radius).toBeGreaterThan(129);

    const bfRes = runPushbackEscortCase(15, 200);
    expect(bfRes.interrupted).toBe(true);
    const bfMinY = Math.max(TOP_ENGAGE_Y, 108) + bfRes.escort.radius + 2;
    expect(bfRes.escort.y).toBeGreaterThanOrEqual(bfMinY);
    expect(bfRes.escort.y - bfRes.escort.radius).toBeGreaterThan(108);
  });

  it('[R8 C1-2] Law-Boss (Ashencrown) completes entrance at y=181 (130+radius) clear of Law Badge while non-law Bosses remain bit-identical at BOSS_ENGAGE_Y (148)', () => {
    // 1. Ashencrown stays in entrance state past BOSS_ENGAGE_Y (148) until y=181 (130+51)
    const ashState = createSimState(8120, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeSingleGroupProvider(makeWardenSpec(20), 20, true, TURRET_X),
    });
    stepSim(ashState, IDLE_INPUT);
    const ashBoss = ashState.ashers.find((a) => a.isBoss)!;
    expect(ashBoss.radius).toBe(51);
    const expectedAshEngageY = Math.max(BOSS_ENGAGE_Y, 130 + ashBoss.radius); // 181
    expect(expectedAshEngageY).toBe(181);
    expect(getBossEngageY(ashBoss)).toBe(181);

    let sawPast148StillEntering = false;
    let arrivalY = -1;
    for (let t = 0; t < 300; t += 1) {
      const wasEntering = isBossEntering(ashBoss);
      stepSim(ashState, IDLE_INPUT);
      if (ashBoss.y >= BOSS_ENGAGE_Y && ashBoss.y < expectedAshEngageY - 1e-6) {
        expect(isBossEntering(ashBoss)).toBe(true);
        expect(ashBoss.entranceComplete).toBe(false);
        expect(getActiveTidebringerRuleOverride(ashState)).toBeNull();
        sawPast148StillEntering = true;
      }
      if (wasEntering && !isBossEntering(ashBoss)) {
        arrivalY = ashBoss.y;
        break;
      }
    }
    expect(sawPast148StillEntering).toBe(true);
    expect(arrivalY).toBe(expectedAshEngageY);
    expect(ashBoss.entranceComplete).toBe(true);
    expect(ashBoss.y - ashBoss.radius).toBe(130); // Upper hull strictly clears Law Badge y=109..129
    expect(getActiveTidebringerRuleOverride(ashState)?.kind).toBe('thermal_suppression');

    // 2. [R20-2] Non-law Bosses (Ironspine r=44 / Veilcaster r=46 / Breachfang r=49) complete entrance at max(BOSS_ENGAGE_Y, 108+radius) = 152/154/157
    //    so upper hull clears opaque Top Boss HP Bar (y=66..108) before invulnerability lifts and combat begins
    for (const tideNumber of [5, 10, 15] as const) {
      const st = createSimState(8120 + tideNumber, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeSingleGroupProvider(makeWardenSpec(tideNumber), tideNumber, true, TURRET_X),
      });
      stepSim(st, IDLE_INPUT);
      const b = st.ashers.find((a) => a.isBoss)!;
      const expectedNonLawEngageY = Math.max(BOSS_ENGAGE_Y, 108 + b.radius);
      expect(getBossEngageY(b)).toBe(expectedNonLawEngageY);
      let nonLawArrival = -1;
      for (let t = 0; t < 300; t += 1) {
        const wasEntering = isBossEntering(b);
        stepSim(st, IDLE_INPUT);
        if (wasEntering && !isBossEntering(b)) {
          nonLawArrival = b.y;
          break;
        }
      }
      expect(nonLawArrival).toBe(expectedNonLawEngageY);
      expect(b.y - b.radius).toBeGreaterThanOrEqual(108);
    }
  });

  it('[R8 C5-3] Armor-break salvage pulse (salvageNearbyShieldStripRatio) feeds Boss telegraphShieldDamageTaken & triggers charge_interrupt in both engine.ts and balance sim.ts', () => {
    // 1. Engine: partial strip accumulates telegraphShieldDamageTaken; shattering strip fires charge_interrupt
    const simState = createSimState(8530, {
      maxHp: 500,
      enableUpgrades: false,
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 25,
        critChance: 0,
        fireRate: 20,
        projectileSpeed: 2400,
        spreadRad: 0,
        knockback: 0,
        pierce: 1,
        maxHeat: 1000,
        heatPerShot: 0,
      },
      tideProvider: makeEmptyHoldProvider(),
    });
    simState.cardMods.salvagePulseRadius = 180;
    simState.cardMods.salvageNearbyShieldStripRatio = 0.25;

    const boss = spawnAsherFromSpec(simState, { ...makeWardenSpec(15), speed: 0 }, TURRET_X - 75, [], 260);
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.shield = 40;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 45;
    boss.telegraphTotalTicks = 60;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;

    // Armored escort within salvagePulseRadius of Boss; turret shoots escort only (different X)
    const escort1 = spawnAsherFromSpec(
      simState,
      { ...makeDataAsherSpec('slag-carapace', 1), speed: 0 },
      TURRET_X + 10,
      [],
      280,
    );
    escort1.shield = 1;
    escort1.hp = 1000;

    for (let t = 0; t < 20 && escort1.shield > 0; t += 1) {
      stepSim(simState, { aimX: escort1.x, aimY: escort1.y, holdFire: true });
    }
    expect(escort1.shield).toBe(0);
    expect(boss.shield).toBeCloseTo(30, 5);
    expect(boss.telegraphShieldDamageTaken).toBeCloseTo(10, 5);
    expect(boss.telegraphDamageTaken).toBeCloseTo(10, 5);

    // Second salvage pulse with stripRatio=1.0 shatters remaining 30 shield (total 40 >= minMeaningfulShield) -> triggers charge_interrupt
    simState.cardMods.salvageNearbyShieldStripRatio = 1.0;
    const escort2 = spawnAsherFromSpec(
      simState,
      { ...makeDataAsherSpec('slag-carapace', 1), speed: 0 },
      TURRET_X + 10,
      [],
      290,
    );
    escort2.shield = 1;
    escort2.hp = 1000;

    let interruptedBySalvage = false;
    for (let t = 0; t < 20 && !interruptedBySalvage; t += 1) {
      const evs = stepSim(simState, { aimX: escort2.x, aimY: escort2.y, holdFire: true });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.targetId === boss.id &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        )
      ) {
        interruptedBySalvage = true;
      }
    }
    expect(interruptedBySalvage).toBe(true);
    expect(boss.shield).toBe(0);
    expect(boss.telegraphKind).toBeNull();

    // 2. tools/balance/sim.ts parity: breaking nearby escort's shield strips Boss shield to 0 and triggers charge_interrupt
    const baseSalvageCard = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!;
    const salvageCard = {
      ...baseSalvageCard,
      ruleHook: {
        ...baseSalvageCard.ruleHook,
        effects: [
          {
            kind: 'armor_break_salvage_surge' as const,
            extraArmoredPerTide: 0,
            minExtraTide: 99,
            hullHealOnBreak: 0,
            pulseRadius: 300,
            nearbyShieldStripRatio: 1.0,
          },
        ],
      },
    };
    const escortDef: AshlingDef = {
      id: 'c53-escort',
      name: '测试盾卫',
      archetype: 'sprinter',
      hp: 5,
      shield: 5,
      shieldDamageReduction: 0,
      armorHardness: 0,
      speed: 450,
      contactDamage: 0,
      attackRange: 250,
      attackCooldownSec: 99,
      knockbackResist: 1,
      threatWeight: 40,
    };
    const salvageP1: TidebringerPhaseDef = {
      phaseIndex: 1,
      name: '盾断检验',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 450,
      stopRange: 450,
      shieldGrantRatio: 0.25, // 60 shield (>= minMeaningfulShield 10)
      shieldDamageReduction: 0.92, // direct shots deal ~2 dmg (cannot interrupt during 0.9s telegraph)
      armorHardness: 0.4,
      knockbackResist: 1,
      pressure: {
        kind: 'ranged_barrage',
        range: 600,
        intervalSec: 8.0, // opening lead 0.35x = 2.8s; post-interrupt reset = 8.0s
        telegraphSec: 0.9,
        projectileCount: 4,
        damagePerHit: 25,
      },
    };
    const salvageBoss: TidebringerDef = {
      ...TIDEBRINGER_BY_ID['tidebringer-breachfang'],
      id: 'tidebringer-breachfang',
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 240,
      contactDamage: 0,
      phases: [
        salvageP1,
        { ...salvageP1, phaseIndex: 2, hpThresholdRatio: 0.02, shieldGrantRatio: 0, pressure: undefined },
        { ...salvageP1, phaseIndex: 3, hpThresholdRatio: 0.01, shieldGrantRatio: 0, pressure: undefined },
      ],
    };
    const salvageTurret: TurretDef = {
      ...TURRET_BY_ID['ridgebreaker'],
      stats: {
        ...TURRET_BY_ID['ridgebreaker'].stats,
        damage: 25, // 25*0.08=2/shot vs shield; 25*2.5=62.5 DPS once shield stripped -> kills 240hp in <4s < 8s reset
        fireRate: 2.5,
        pierce: 1,
        heatPerShot: 0,
        range: 900,
        critChance: 0,
      },
      hull: { maxHp: 500, tideClearRepair: 0 },
    };
    const salvageTide: TideDef = {
      ...TIDES[0]!,
      tideNumber: 1,
      label: 'C5-3 破甲打断',
      hpScale: 1,
      groups: [
        {
          ashlingId: escortDef.id,
          count: 1,
          startDelaySec: 2.0, // reaches x~405 at t=3.1s right during Boss's 2.8s..3.7s telegraph
          intervalSec: 1,
        },
      ],
    };
    const simRes = simulateRun({
      data: {
        turrets: [salvageTurret],
        cards: [salvageCard],
        ashlings: [escortDef, ...ASHLINGS],
        tides: [salvageTide],
        tidebringers: [salvageBoss],
      },
      turretId: salvageTurret.id,
      seed: 8531,
      profile: 'novice',
      startingCardIds: [salvageCard.id],
      enableDraft: false,
    });
    expect(simRes.won).toBe(true);
    expect(simRes.telemetry.armorSalvagePulses).toBeGreaterThanOrEqual(1);
    expect(simRes.telemetry.hullDamageTaken).toBe(0);
  });

  it('[R8 C5-4] tools/balance/sim.ts parity: AI prioritizes & emergency-fires on fallback-interruptible telegraphs (no chargeInterrupt) and wall-parked Boss never double-dips ranged_barrage + melee', () => {
    // 1. Fallback-interruptible ranged_barrage (chargeInterrupt === undefined):
    //    Ace AI must swap off a closer non-urgent meat-shield decoy onto the telegraphing Boss to interrupt!
    const decoyDef: AshlingDef = {
      id: 'c54-decoy',
      name: '木桩靶',
      archetype: 'armored',
      hp: 8000,
      shield: 0,
      shieldDamageReduction: 0,
      armorHardness: 0,
      speed: 240,
      contactDamage: 0,
      attackRange: 250,
      attackCooldownSec: 99,
      knockbackResist: 1,
      threatWeight: 10,
    };
    const fallbackP1: TidebringerPhaseDef = {
      phaseIndex: 1,
      name: '回退打断测试',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 240,
      stopRange: 440,
      shieldGrantRatio: 0,
      shieldDamageReduction: 0,
      armorHardness: 0,
      knockbackResist: 1,
      pressure: {
        kind: 'ranged_barrage',
        range: 600,
        intervalSec: 2.0,
        telegraphSec: 1.0,
        projectileCount: 4,
        damagePerHit: 25,
      },
    };
    const fallbackBoss: TidebringerDef = {
      ...TIDEBRINGER_BY_ID['tidebringer-veilcaster'],
      id: 'tidebringer-veilcaster',
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 2000,
      contactDamage: 0,
      phases: [
        fallbackP1,
        { ...fallbackP1, phaseIndex: 2, hpThresholdRatio: 0.02, pressure: undefined },
        { ...fallbackP1, phaseIndex: 3, hpThresholdRatio: 0.01, pressure: undefined },
      ],
    };
    const priorityTurret: TurretDef = {
      ...TURRET_BY_ID['ridgebreaker'],
      stats: {
        ...TURRET_BY_ID['ridgebreaker'].stats,
        damage: 140, // 2 shots (280 >= 200 = 10% fallback threshold) during 1.0s telegraph
        fireRate: 2.5,
        pierce: 1,
        heatPerShot: 0,
        range: 900,
        critChance: 0,
      },
      hull: { maxHp: 500, tideClearRepair: 0 },
    };
    const priorityTide: TideDef = {
      ...TIDES[0]!,
      tideNumber: 1,
      label: 'C5-4 优先打断',
      hpScale: 1,
      groups: [
        {
          ashlingId: decoyDef.id,
          count: 1,
          startDelaySec: 0,
          intervalSec: 1,
        },
      ],
    };
    const priorityRes = simulateRun({
      data: {
        turrets: [priorityTurret],
        cards: UPGRADE_CARDS,
        ashlings: [decoyDef, ...ASHLINGS],
        tides: [priorityTide],
        tidebringers: [fallbackBoss],
      },
      turretId: priorityTurret.id,
      seed: 8541,
      profile: 'ace',
      enableDraft: false,
    });
    expect(priorityRes.won).toBe(true);
    expect(priorityRes.telemetry.hullDamageTaken).toBe(0);

    // 2. Fallback-interruptible emergency fire: under high heat venting, Ace AI must break hold-fire
    //    to interrupt a fallback-interruptible ranged_barrage telegraph (chargeInterrupt === undefined)
    const ventTurret: TurretDef = {
      ...TURRET_BY_ID['ridgebreaker'],
      stats: {
        ...TURRET_BY_ID['ridgebreaker'].stats,
        damage: 130, // 2 shots = 260 >= 200 fallback threshold
        fireRate: 4.0,
        pierce: 1,
        heatPerShot: 14, // hits vent threshold (~68-86) right before telegraph, forcing hold-fire unless bossChargeInterruptInRange overrides!
        coolPerSec: 12,
        overheatLockSec: 2.0,
        range: 900,
        critChance: 0,
        heatSpreadDeg: 4.5, // enables ace conserveSpreadHeat (highHeat=68, resume=46 -> long ~1.8s vent hold!)
      },
      hull: { maxHp: 500, tideClearRepair: 0 },
    };
    const soloFallbackTide: TideDef = {
      ...TIDES[0]!,
      tideNumber: 1,
      label: 'C5-4 紧急打断',
      hpScale: 1,
      groups: [],
    };
    const emergencyRes = simulateRun({
      data: {
        turrets: [ventTurret],
        cards: UPGRADE_CARDS,
        ashlings: ASHLINGS,
        tides: [soloFallbackTide],
        tidebringers: [fallbackBoss],
      },
      turretId: ventTurret.id,
      seed: 8542,
      profile: 'ace',
      enableDraft: false,
    });
    expect(emergencyRes.won).toBe(true);
    expect(emergencyRes.telemetry.hullDamageTaken).toBe(0);

    // 3. Wall-parked ranged_barrage guard (e.x > 2 / 0.75):
    //    Wall-parked Veilcaster P3 stops firing ranged_barrage and deals melee only (no barrage + melee double-dip).
    const wallParkP1: TidebringerPhaseDef = {
      phaseIndex: 1,
      name: '贴墙停射检验',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 1500, // reaches wall x=0 in 0.60s before first barrage cooldown (1.5s)
      stopRange: 0,
      shieldGrantRatio: 0,
      shieldDamageReduction: 0,
      armorHardness: 0,
      knockbackResist: 1,
      pressure: {
        kind: 'ranged_barrage',
        range: 600,
        intervalSec: 1.5,
        telegraphSec: 0.1,
        projectileCount: 4,
        damagePerHit: 50, // 200 dmg if it fired while parked
      },
    };
    const wallParkBoss: TidebringerDef = {
      ...TIDEBRINGER_BY_ID['tidebringer-veilcaster'],
      id: 'tidebringer-veilcaster',
      tideNumber: 1,
      spawnDelaySec: 0,
      baseHp: 200,
      contactDamage: 5,
      attackCooldownSec: 2.0,
      phases: [
        wallParkP1,
        { ...wallParkP1, phaseIndex: 2, hpThresholdRatio: 0.02 },
        { ...wallParkP1, phaseIndex: 3, hpThresholdRatio: 0.01 },
      ],
    };
    const slowKillTurret: TurretDef = {
      ...TURRET_BY_ID['ridgebreaker'],
      stats: {
        ...TURRET_BY_ID['ridgebreaker'].stats,
        damage: 20, // kills 200hp boss in ~5s (2-3 melee swings = 10-15 dmg, NEVER 200+ barrage dmg!)
        fireRate: 2.0,
        pierce: 1,
        heatPerShot: 0,
        range: 900,
        critChance: 0,
      },
      hull: { maxHp: 500, tideClearRepair: 0 },
    };
    const wallParkRes = simulateRun({
      data: {
        turrets: [slowKillTurret],
        cards: UPGRADE_CARDS,
        ashlings: ASHLINGS,
        tides: [soloFallbackTide],
        tidebringers: [wallParkBoss],
      },
      turretId: slowKillTurret.id,
      seed: 8543,
      profile: 'tactical',
      enableDraft: false,
    });
    expect(wallParkRes.won).toBe(true);
    expect(wallParkRes.telemetry.hullDamageTaken).toBeLessThan(50);
  });

  it('[R20-2] cardsExpansion.isAsherInvulnerable matches getBossEngageY(boss) across T5/T10/T15/T20 (no direct projectile or secondary expansion card leaks above opaque Top Boss HP Bar)', () => {
    for (const { tideNumber, expectedEngageY } of [
      { tideNumber: 5, expectedEngageY: 152 },
      { tideNumber: 10, expectedEngageY: 154 },
      { tideNumber: 15, expectedEngageY: 157 },
      { tideNumber: 20, expectedEngageY: 181 },
    ]) {
      const st = createSimState(9200 + tideNumber, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeSingleGroupProvider(makeWardenSpec(tideNumber), tideNumber, true, TURRET_X),
      });
      // Equip real expansion cards (secondary arc pylon pulse + ember/arc/rupture marks)
      expect(applyUpgradeCard(st, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(st, 'ballistics-arc-conductor', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(st, 'ballistics-skewer-rupture', ALL_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(st, 'ballistics-arc-pylon-beacon', ALL_UPGRADE_CARDS)).toBe(true);

      stepSim(st, IDLE_INPUT);
      const b = st.ashers.find((a) => a.isBoss)!;
      expect(getBossEngageY(b)).toBe(expectedEngageY);

      // 1. At y = expectedEngageY - 1 (even past legacy BOSS_ENGAGE_Y=148!), Boss hull still overlaps HUD bar
      //    and must remain 100% invulnerable to BOTH direct projectiles traversing its collision circle AND
      //    secondary expansion damage paths (arc_pylon pulse + ember/arc/rupture marks).
      b.entranceComplete = false;
      b.y = expectedEngageY - 1;
      b.phaseTransitionTicks = 0;
      b.emberChargeCount = 0;
      b.arcAnchorTicksLeft = 0;
      b.ruptureMarkTicksLeft = 0;
      expect(isBossEntering(b)).toBe(true);
      expect(isAsherEngageable(b, st.tick)).toBe(false);

      const hpBefore = b.hp;
      const shBefore = b.shield;

      // Place a primed arc_pylon right next to Boss so stepDeployablesExpansion runs collectNearestAshersInRadius -> isAsherEngageable
      st.deployables = [
        {
          id: st.nextEntityId++,
          kind: 'arc_pylon',
          x: b.x,
          y: b.y + 12,
          radius: 14,
          createdAtTick: st.tick - 1,
          remainingTicks: 300,
          maxTicks: 300,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 100,
          maxHp: 100,
          permanent: false,
          side: 0,
        },
      ];
      // Inject a high-speed direct main-turret projectile that completely traverses Boss's collision circle in 1 tick
      const startProjY = b.y + b.radius + 10;
      const traverseDist = b.radius * 2 + 24;
      const preProjId = st.nextEntityId++;
      st.projectiles = [
        {
          id: preProjId,
          weaponId: 'test_direct',
          x: b.x,
          y: startProjY,
          prevX: b.x,
          prevY: startProjY,
          vx: 0,
          vy: -traverseDist * TICK_RATE,
          radius: 4,
          damage: 120,
          baseDamage: 120,
          isCrit: false,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0.5,
          hitIds: [],
          lifeTicks: 0,
          originX: b.x,
          originY: startProjY,
          traveledDist: 0,
          maxRange: 900,
          knockback: 0,
        },
      ];

      const preEvents = stepSim(st, IDLE_INPUT);
      // Unconditional assertions (no `if` guard!): Boss took ZERO HP/shield loss, ZERO hit/arc_chain events, ZERO mark leaks
      expect(b.hp, `T${tideNumber}: entering Boss HP unchanged at expectedEngageY - 1`).toBe(hpBefore);
      expect(b.shield, `T${tideNumber}: entering Boss shield unchanged at expectedEngageY - 1`).toBe(shBefore);
      expect(b.emberChargeCount ?? 0, `T${tideNumber}: no ember mark leak while entering`).toBe(0);
      expect(b.arcAnchorTicksLeft ?? 0, `T${tideNumber}: no arc anchor leak while entering`).toBe(0);
      expect(b.ruptureMarkTicksLeft ?? 0, `T${tideNumber}: no rupture mark leak while entering`).toBe(0);
      expect(
        preEvents.some((ev) => ev.type === 'hit' && ev.targetId === b.id),
        `T${tideNumber}: no direct or secondary hit event while entering`,
      ).toBe(false);
      expect(
        preEvents.some((ev) => ev.type === 'arc_chain'),
        `T${tideNumber}: arc_pylon must not arc onto entering Boss`,
      ).toBe(false);
      // Confirm the injected direct shot genuinely traversed past the Boss's top edge (not missed short!)
      const preProjAfter = st.projectiles.find((p) => p.id === preProjId);
      expect(preProjAfter, `T${tideNumber}: injected direct shot remains live after traversing entering Boss`).toBeDefined();
      expect(preProjAfter!.y).toBeLessThan(expectedEngageY - 1 - b.radius);

      // 2. Crossing expectedEngageY immediately engages Boss (even before entranceComplete flips): BOTH direct shot & secondary arc_pylon deal real damage and apply marks
      b.y = expectedEngageY;
      b.entranceComplete = false;
      b.phaseTransitionTicks = 0;
      expect(isBossEntering(b)).toBe(false);
      expect(isAsherEngageable(b, st.tick)).toBe(true);
      expect(b.y - b.radius).toBeGreaterThanOrEqual(tideNumber === 20 ? 130 : 108);

      st.deployables = [
        {
          id: st.nextEntityId++,
          kind: 'arc_pylon',
          x: b.x,
          y: b.y + 12,
          radius: 14,
          createdAtTick: st.tick - 1,
          remainingTicks: 300,
          maxTicks: 300,
          actionCooldownTicks: 0,
          relayCooldownTicks: 0,
          hp: 100,
          maxHp: 100,
          permanent: false,
          side: 0,
        },
      ];
      const postStartProjY = b.y + b.radius + 10;
      st.projectiles = [
        {
          id: st.nextEntityId++,
          weaponId: 'test_direct',
          x: b.x,
          y: postStartProjY,
          prevX: b.x,
          prevY: postStartProjY,
          vx: 0,
          vy: -traverseDist * TICK_RATE,
          radius: 4,
          damage: 120,
          baseDamage: 120,
          isCrit: false,
          pierceLeft: 2,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          armorShredBonus: 0.5,
          hitIds: [],
          lifeTicks: 0,
          originX: b.x,
          originY: postStartProjY,
          traveledDist: 0,
          maxRange: 900,
          knockback: 0,
        },
      ];

      const postEvents = stepSim(st, IDLE_INPUT);
      expect(b.entranceComplete, `T${tideNumber}: stepSim auto-flips entranceComplete once Boss reaches expectedEngageY`).toBe(true);
      expect(
        b.hp + b.shield,
        `T${tideNumber}: engaged Boss at expectedEngageY takes real direct + secondary damage`,
      ).toBeLessThan(hpBefore + shBefore);
      expect(
        postEvents.some((ev) => ev.type === 'arc_chain'),
        `T${tideNumber}: arc_pylon fires real secondary arc_chain damage once Boss engages`,
      ).toBe(true);
      expect(
        postEvents.some((ev) => ev.type === 'hit' && ev.targetId === b.id),
        `T${tideNumber}: engaged Boss records hit events`,
      ).toBe(true);
      expect(
        (b.emberChargeCount ?? 0) + (b.arcAnchorTicksLeft ?? 0) + (b.ruptureMarkTicksLeft ?? 0),
        `T${tideNumber}: engaged Boss receives expansion marks on hit`,
      ).toBeGreaterThan(0);
    }
  });

  it('[P2-3] maybeTriggerTidebringerChargeInterrupt uses getBossEngageY and never produces NaN/Infinity y when Boss radius or y is non-finite', () => {
    const st = createSimState(9255, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeSingleGroupProvider(makeWardenSpec(15), 15, true, TURRET_X),
    });
    stepSim(st, IDLE_INPUT);
    const boss = st.ashers.find((a) => a.isBoss)!;
    boss.entranceComplete = true;
    boss.y = 220;
    boss.radius = Number.NaN;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 45;
    boss.telegraphDamageTaken = 0;
    boss.chargeInterruptThresholdRatio = 0.05;
    boss.chargeInterruptPushbackPx = 95;

    const evs: SimEvent[] = [];
    const triggered = maybeTriggerTidebringerChargeInterrupt(st, boss, 0, boss.maxHp * 0.2, evs);
    expect(triggered).toBe(true);
    expect(Number.isFinite(boss.y)).toBe(true);
    expect(boss.y).toBeGreaterThanOrEqual(BOSS_ENGAGE_Y);
    expect(boss.y).toBeLessThan(220);

    // Non-finite boss.y (NaN and +Infinity) must sanitize to minBossY instead of leaking NaN/Infinity
    for (const badY of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const st2 = createSimState(9256, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeSingleGroupProvider(makeWardenSpec(15), 15, true, TURRET_X),
      });
      stepSim(st2, IDLE_INPUT);
      const b2 = st2.ashers.find((a) => a.isBoss)!;
      b2.entranceComplete = true;
      b2.y = badY;
      b2.telegraphKind = 'lunge_surge';
      b2.telegraphTicksLeft = 30;
      b2.telegraphTotalTicks = 45;
      b2.telegraphDamageTaken = 0;
      b2.chargeInterruptThresholdRatio = 0.05;
      b2.chargeInterruptPushbackPx = 95;

      const evs2: SimEvent[] = [];
      const triggered2 = maybeTriggerTidebringerChargeInterrupt(st2, b2, 0, b2.maxHp * 0.2, evs2);
      expect(triggered2).toBe(true);
      expect(Number.isFinite(b2.y)).toBe(true);
      expect(b2.y).toBe(getBossEngageY(b2));
      const interruptEv = evs2.find((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt');
      expect(interruptEv).toBeDefined();
      if (interruptEv !== undefined && interruptEv.type === 'boss_ability') {
        expect(Number.isFinite(interruptEv.y)).toBe(true);
        expect(interruptEv.y).toBe(getBossEngageY(b2));
      }
    }
  });

  it('[Audit P1-2a] tidebringer.ts charge_interrupt pushback floor delegates to getBossEngageY and sanitizes NaN/±Infinity/negative/huge boss.radius', () => {
    const abnormalRadii = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      999,
    ];
    for (const tideNumber of [5, 20]) {
      for (const badRadius of abnormalRadii) {
        const intrState = createSimState(9300 + tideNumber, {
          maxHp: 500,
          enableUpgrades: false,
          tideProvider: makeEmptyHoldProvider(),
        });
        const startY = badRadius === 999 ? 360 : 185;
        const intrBoss = spawnAsherFromSpec(
          intrState,
          makeWardenSpec(tideNumber),
          TURRET_X,
          [],
          startY,
        );
        intrBoss.entranceComplete = true;
        intrBoss.phase1SummonTriggered = true;
        intrBoss.telegraphKind = 'lunge_surge';
        intrBoss.telegraphTicksLeft = 30;
        intrBoss.telegraphTotalTicks = 60;
        intrBoss.telegraphDamageTaken = 0;
        intrBoss.chargeInterruptPushbackPx = 90;
        intrBoss.radius = badRadius;

        const expectedFloor = getBossEngageY(intrBoss);
        const intrEvs: SimEvent[] = [];
        const triggered = maybeTriggerTidebringerChargeInterrupt(
          intrState,
          intrBoss,
          intrBoss.shield,
          intrBoss.maxHp,
          intrEvs,
        );
        expect(triggered).toBe(true);
        expect(Number.isFinite(intrBoss.y)).toBe(true);
        expect(intrBoss.y).toBe(expectedFloor);
        if (badRadius === 999) {
          expect(intrBoss.y).toBe((tideNumber === 20 ? 130 : 108) + 200);
        } else {
          expect(intrBoss.y).toBe(BOSS_ENGAGE_Y);
        }
      }
    }
  });

  it('[Audit P1-2b] engine.ts applySafeKnockbackBatch / resolveKnockbackPlacement / spatial grid sanitize NaN/±Infinity/negative/huge radius on both Boss and non-Boss', () => {
    const directKbRadii = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -50,
      999,
    ];
    for (const tideNumber of [5, 20]) {
      for (const badRadius of directKbRadii) {
        const kbState = createSimState(9350 + tideNumber, {
          maxHp: 500,
          enableUpgrades: false,
          tideProvider: makeEmptyHoldProvider(),
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            damage: 10,
            critChance: 0,
            knockback: 260,
            range: 0,
          },
        });
        kbState.cardMods.counterSalvoShots = 1;
        kbState.cardMods.counterSalvoDamageMult = 1;
        const startY = badRadius === 999 ? 360 : 185;
        const kbBoss = spawnAsherFromSpec(
          kbState,
          { ...makeWardenSpec(tideNumber), speed: 0 },
          TURRET_X,
          [],
          startY,
        );
        kbBoss.entranceComplete = true;
        kbBoss.phase1SummonTriggered = true;
        kbBoss.kbResist = 0;
        kbBoss.radius = badRadius;

        // Spawn a single fodder breacher on the defense line to trigger counter-salvo knockback onto kbBoss
        const breacher = spawnAsherFromSpec(
          kbState,
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 60, contactDamage: 1 },
          TURRET_X,
          [],
          DEFENSE_LINE_Y - 0.1,
        );
        expect(breacher.hp).toBeGreaterThan(0);

        const expectedFloor = getBossEngageY(kbBoss);
        const kbEvs = stepSim(kbState, IDLE_INPUT);
        expect(kbEvs.some((e) => e.type === 'hit' && e.targetId === kbBoss.id)).toBe(true);
        expect(Number.isFinite(kbBoss.y)).toBe(true);
        expect(Number.isFinite(kbBoss.x)).toBe(true);
        expect(kbBoss.y).toBe(expectedFloor);
        if (badRadius === 999) {
          expect(kbBoss.y).toBe((tideNumber === 20 ? 130 : 108) + 200);
        } else {
          expect(kbBoss.y).toBe(BOSS_ENGAGE_Y);
        }
      }
    }

    // Non-Boss abnormal radii (NaN / +Infinity / -50 / 999) through applySafeKnockbackBatch + resolveKnockbackPlacement + spatial grid
    for (const badRadius of directKbRadii) {
      const nonBossState = createSimState(9390, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 10,
          critChance: 0,
          knockback: 260,
          range: 0,
        },
      });
      nonBossState.cardMods.counterSalvoShots = 1;
      nonBossState.cardMods.counterSalvoDamageMult = 1;
      const startY = badRadius === 999 ? 360 : 185;
      const victim = spawnAsherFromSpec(
        nonBossState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 0 },
        TURRET_X,
        [],
        startY,
      );
      victim.radius = badRadius;
      // Add a settled bystander at the landing row to exercise buildKnockbackSpatialGrid + resolveKnockbackPlacement
      const settled = spawnAsherFromSpec(
        nonBossState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 1 },
        TURRET_X,
        [],
        badRadius === 999 ? TOP_ENGAGE_Y + 200 : TOP_ENGAGE_Y,
      );
      expect(settled.hp).toBeGreaterThan(0);

      spawnAsherFromSpec(
        nonBossState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 60, contactDamage: 1 },
        TURRET_X,
        [],
        DEFENSE_LINE_Y - 0.1,
      );

      const evs = stepSim(nonBossState, IDLE_INPUT);
      expect(evs.some((e) => e.type === 'hit' && e.targetId === victim.id)).toBe(true);
      expect(Number.isFinite(victim.x)).toBe(true);
      expect(Number.isFinite(victim.y)).toBe(true);
      const expectedMinY = TOP_ENGAGE_Y + (badRadius === 999 ? 200 : 0);
      expect(victim.y).toBeGreaterThanOrEqual(expectedMinY);
      expect(victim.y).toBeLessThanOrEqual(startY);
    }

    // [Audit R3 P1-1 / P1-2] Settled unit with -Infinity / +Infinity / NaN / -50 radius in the SAME
    // knockback grid row (y=200 vs healthy y=240 -> targetY=222, both row 5) must behave as sanitized
    // radius=0 and NEVER block or corrupt neighbor knockback placement (no exemptions).
    for (const settledBadRadius of [
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      Number.NaN,
      -50,
    ]) {
      const gridState = createSimState(9395, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 10,
          critChance: 0,
          knockback: 18,
          range: 0,
        },
      });
      gridState.cardMods.counterSalvoShots = 1;
      gridState.cardMods.counterSalvoDamageMult = 1;
      const badSettled = spawnAsherFromSpec(
        gridState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 1 },
        TURRET_X,
        [],
        200,
      );
      badSettled.radius = settledBadRadius;
      const healthyTarget = spawnAsherFromSpec(
        gridState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 0 },
        TURRET_X,
        [],
        240,
      );
      spawnAsherFromSpec(
        gridState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 60, contactDamage: 1 },
        TURRET_X,
        [],
        DEFENSE_LINE_Y - 0.1,
      );

      const evs = stepSim(gridState, IDLE_INPUT);
      expect(evs.some((e) => e.type === 'hit' && e.targetId === healthyTarget.id)).toBe(true);
      expect(Number.isFinite(healthyTarget.x)).toBe(true);
      expect(Number.isFinite(healthyTarget.y)).toBe(true);
      expect(healthyTarget.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + healthyTarget.radius);
      expect(healthyTarget.y).toBeLessThan(240);
      expect(healthyTarget.y).toBeCloseTo(222, 3);
    }

    // [Merge Audit P1 #3] resolveKnockbackPlacement hasMidRow / maxY fallback must use safeRadius (not raw NaN):
    // when a NaN-radius unit is knocked back toward a blocked startY while a settled unit sits at (TURRET_X, originalY),
    // maxY overlap check must NOT pass NaN and falsely land directly core-stacked on the settled unit.
    const nanMaxYState = createSimState(9399, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        damage: 10,
        critChance: 0,
        knockback: 4,
        range: 0,
      },
    });
    nanMaxYState.cardMods.counterSalvoShots = 1;
    nanMaxYState.cardMods.counterSalvoDamageMult = 1;
    // Settled unit at (TURRET_X + 14, 500, r=18) overlaps BOTH startY=495.8 (dist=14.62 < 17.28)
    // and maxY=499.8 (dist=14.00 < 17.28) with sanitized radius=0, forcing maxY fallback -> Step 3 clearance (495.8).
    const stackedBlocker = spawnAsherFromSpec(
      nanMaxYState,
      { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 1, radius: 18 },
      TURRET_X + 14,
      [],
      500,
    );
    const nanVictim = spawnAsherFromSpec(
      nanMaxYState,
      { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 0, radius: 14 },
      TURRET_X,
      [],
      499.8,
    );
    nanVictim.radius = Number.NaN;
    // Breacher at defense line triggers counterSalvo knockback on closest target (nanVictim: dist=364.2 < stackedBlocker: 364.269)
    spawnAsherFromSpec(
      nanMaxYState,
      { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 60, contactDamage: 1 },
      TURRET_X,
      [],
      DEFENSE_LINE_Y - 0.1,
    );
    const nanMaxYEvs = stepSim(nanMaxYState, IDLE_INPUT);
    expect(nanMaxYEvs.some((e) => e.type === 'hit' && e.targetId === nanVictim.id)).toBe(true);
    expect(Number.isFinite(nanVictim.x)).toBe(true);
    expect(Number.isFinite(nanVictim.y)).toBe(true);
    // With sanitized radius=0 vs stackedBlocker r=18 at (TURRET_X+14, 500), minDist = 18 * 0.96 = 17.28px > 14.001px;
    // maxY fallback must detect overlap at (TURRET_X, 499.8) and shift nanVictim upward to best clearance (y=495.8)
    expect(
      nanVictim.y,
      'Merge Audit P1 #3: NaN-radius maxY fallback must detect overlap and shift upward instead of bypassing with NaN',
    ).toBeLessThan(498);
    expect(Math.hypot(nanVictim.x - stackedBlocker.x, nanVictim.y - stackedBlocker.y)).toBeGreaterThan(14.4);

    // [Audit R3 P1-1 / P1-2] Settled unit with radius=999 clamps to 200 across grid queries,
    // so a healthy target at y=460 pushed to targetY=420 (dy=220 > (14+200)*0.96=205.44, while
    // still querying row 5 containing badSettled at y=200) is NOT falsely blocked by raw 999.
    {
      const clampedState = createSimState(9396, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 10,
          critChance: 0,
          knockback: 40,
          range: 0,
        },
      });
      clampedState.cardMods.counterSalvoShots = 1;
      clampedState.cardMods.counterSalvoDamageMult = 1;
      const giantSettled = spawnAsherFromSpec(
        clampedState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 1 },
        TURRET_X,
        [],
        200,
      );
      giantSettled.radius = 999;
      const healthyTarget = spawnAsherFromSpec(
        clampedState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 500, speed: 0, kbResist: 0 },
        TURRET_X,
        [],
        460,
      );
      spawnAsherFromSpec(
        clampedState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 60, contactDamage: 1 },
        TURRET_X,
        [],
        DEFENSE_LINE_Y - 0.1,
      );

      const evs = stepSim(clampedState, IDLE_INPUT);
      expect(evs.some((e) => e.type === 'hit' && e.targetId === healthyTarget.id)).toBe(true);
      expect(Number.isFinite(healthyTarget.x)).toBe(true);
      expect(Number.isFinite(healthyTarget.y)).toBe(true);
      expect(healthyTarget.y).toBeCloseTo(420, 3);
    }

    // [Audit R3 P1-1] Boss charge_interrupt pushback clearance with live escorts must stay finite
    // and valid even if Boss or escort radius is corrupted (+Infinity / NaN / -50).
    for (const [bossBadRadius, escortBadRadius] of [
      [Number.POSITIVE_INFINITY, 14],
      [Number.NaN, 14],
      [44, Number.POSITIVE_INFINITY],
      [44, Number.NaN],
    ] as const) {
      const ciState = createSimState(9397, {
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 180,
          critChance: 0,
          knockback: 0,
          range: 0,
        },
      });
      const boss = spawnAsherFromSpec(
        ciState,
        { ...makeWardenSpec(5), maxHp: 1000, speed: 0 },
        TURRET_X,
        [],
        320,
      );
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.shield = 0;
      boss.hardness = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 30;
      boss.telegraphTotalTicks = 60;
      boss.telegraphDamageTaken = 0;
      boss.chargeInterruptPushbackPx = 20;
      boss.radius = bossBadRadius;
      const escort = spawnAsherFromSpec(
        ciState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 300, speed: 0, kbResist: 1 },
        TURRET_X,
        [],
        304,
      );
      escort.radius = escortBadRadius;
      ciState.cardMods.counterSalvoShots = 1;
      ciState.cardMods.counterSalvoDamageMult = 1;
      spawnAsherFromSpec(
        ciState,
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 60, contactDamage: 1 },
        TURRET_X,
        [],
        DEFENSE_LINE_Y - 0.1,
      );

      const ciEvs = stepSim(ciState, IDLE_INPUT);
      expect(
        ciEvs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt'),
      ).toBe(true);
      expect(Number.isFinite(boss.x)).toBe(true);
      expect(Number.isFinite(boss.y)).toBe(true);
      expect(Number.isFinite(escort.x)).toBe(true);
      expect(Number.isFinite(escort.y)).toBe(true);
      expect(escort.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
      expect(escort.y).toBeLessThanOrEqual(DEFENSE_LINE_Y);
    }
  });
});
