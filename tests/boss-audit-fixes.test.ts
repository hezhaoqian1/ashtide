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
    const wardenSpec = makeWardenSpec(15);
    expect(wardenSpec.isBoss).toBe(true);
    expect(wardenSpec.tidebringerId).toBeUndefined();
    expect(wardenSpec.attackCooldownSec).toBe(2.0);

    const state = createSimState(402, {
      maxHp: 500,
      enableUpgrades: false,
      tideProvider: makeSingleGroupProvider(wardenSpec, 15, true, TURRET_X),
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
});
