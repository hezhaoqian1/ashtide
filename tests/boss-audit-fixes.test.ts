import { describe, expect, it } from 'vitest';
import {
  ASHLINGS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGERS,
  TIDES,
  TURRETS,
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
  computeShieldTetherReduction,
  countLiveShieldTethers,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  spawnAsherFromSpec,
  spawnTidebringerSummons,
  stepSim,
  transitionTidebringerPhase,
} from '../src/sim/index.ts';
import type {
  Asher,
  AsherSpec,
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
    const wardenSpec = makeWardenSpec(25);
    expect(wardenSpec.isBoss).toBe(true);
    expect(wardenSpec.tidebringerId).toBeUndefined();
    expect(wardenSpec.attackCooldownSec).toBe(2.0);

    const state = createSimState(402, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeSingleGroupProvider(wardenSpec, 25, true, TURRET_X),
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
    expect(zeroBoss.y).toBe(BOSS_ENGAGE_Y);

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
    const summoned = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(summoned.length).toBe(3);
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

  it('[Commit #6 P2-Class3] Ironspine Phase 3 parked at defenseLineY suppresses zero-distance lunge_surge and resumes once knocked back', () => {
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

    expect(parkedSurgeEvents.length).toBe(0);
    expect(boss.telegraphKind).toBeNull();
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.y).toBe(DEFENSE_LINE_Y);

    // Once knocked back off defenseLineY, Ironspine immediately initiates lunge_surge again
    boss.y = DEFENSE_LINE_Y - 40;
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

  it('[R3 P1-2] populates TurretHitEvent.attackKind on breach/spit/melee/barrage and suppresses Phase 3 point-blank ranged_barrage stacking at defenseLineY', () => {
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

    // 4) Veilcaster Phase 3 parked at defenseLineY: melee fires with attackKind: 'melee', ranged_barrage is suppressed
    boss.y = DEFENSE_LINE_Y;
    boss.telegraphKind = null;
    boss.telegraphTicksLeft = 0;
    boss.pressureCooldownTicks = 1;
    boss.meleeAttackCooldownTicks = 1;

    const meleeEvs = stepSim(state, IDLE_INPUT);
    const meleeHit = meleeEvs.find((e) => e.type === 'turret_hit' && e.targetId === boss.id);
    expect(meleeHit?.type).toBe('turret_hit');
    if (meleeHit?.type === 'turret_hit') {
      expect(meleeHit.attackKind).toBe('melee');
    }

    let parkedBarrageEvents = 0;
    for (let t = 0; t < 120; t += 1) {
      boss.meleeAttackCooldownTicks = 999;
      const evs = stepSim(state, IDLE_INPUT);
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'ranged_barrage') {
          parkedBarrageEvents += 1;
        }
      }
    }
    expect(parkedBarrageEvents).toBe(0);
    expect(boss.telegraphKind).toBeNull();

    // 5) Once knocked back off defenseLineY, Veilcaster cleanly resumes ranged_barrage
    boss.y = DEFENSE_LINE_Y - 40;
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

    // 6) In-flight ranged_barrage telegraph that walks onto defenseLineY before completion cancels without firing 'barrage'
    boss.telegraphKind = 'ranged_barrage';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 51;
    boss.y = DEFENSE_LINE_Y;
    boss.meleeAttackCooldownTicks = 999;
    const hpBeforeArrivalCancel = state.hp;
    const arrivalEvs = stepSim(state, IDLE_INPUT);
    expect(state.hp).toBe(hpBeforeArrivalCancel);
    expect(
      arrivalEvs.some(
        (e) =>
          (e.type === 'boss_ability' &&
            e.abilityKind === 'ranged_barrage' &&
            e.phase === 'trigger') ||
          (e.type === 'turret_hit' && e.attackKind === 'barrage'),
      ),
    ).toBe(false);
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

    const thresholdDmg = Math.max(1, Math.round(vBoss.maxHp * 0.1));
    expect(thresholdDmg).toBeGreaterThan(30);
    expect(thresholdDmg).toBeLessThanOrEqual(60);

    // Hit 1 (30 dmg < 10% maxHp): accumulates telegraphDamageTaken without interrupting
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
    expect(vBoss.telegraphDamageTaken).toBeCloseTo(30, 6);

    // Hash sensitivity & JSON round-trip for telegraphDamageTaken
    const hashBefore = hashSimState(state1);
    const cloned = JSON.parse(JSON.stringify(state1)) as SimState;
    expect(hashSimState(cloned)).toBe(hashBefore);
    vBoss.telegraphDamageTaken = 31;
    expect(hashSimState(state1)).not.toBe(hashBefore);
    vBoss.telegraphDamageTaken = 30;
    expect(hashSimState(state1)).toBe(hashBefore);

    // Hit 2 (+30 dmg -> 60 >= thresholdDmg): triggers charge_interrupt!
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
    expect(interruptVal).toBe(60);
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
});
