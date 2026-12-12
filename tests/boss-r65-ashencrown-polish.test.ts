import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  DEFAULT_TURRET_SPEC,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  createSimState,
  hashSimState,
  makeWardenSpec,
  stepSim,
  stepTidebringerAbilities,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type KillEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO,
  ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO,
  ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO,
  ASHENCROWN_P2_SWARM_SURGE_COUNT,
  ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS,
  ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO,
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  maybeTriggerTidebringerChargeInterrupt,
  notifySummonedEscortKilled,
  notifyTidebringerKilled,
} from '../src/sim/tidebringer.ts';
import { BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO } from '../src/sim/tide.ts';

const IDLE_INPUT = { aimX: TURRET_X, aimY: 200, holdFire: false } as const;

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

function makeSoloBossTide(tideNumber: 5 | 10 | 15 | 20): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? tideNumber : tide,
    name: `R65 T${tideNumber} Solo`,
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
  });
}

function setupAshencrownPhase(
  phaseIndex: 1 | 2 | 3,
  seed: number,
  turretDamage = 100,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 20,
    enableUpgrades: false,
    maxHp: 5000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: makeSoloBossTide(20),
  });
  stepSim(state, IDLE_INPUT);
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live T20 Ashencrown boss');
  }
  boss.x = TURRET_X;
  boss.y = 400;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;

  if (phaseIndex > 1) {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    transitionTidebringerPhase(state, boss, def, def.phases[phaseIndex - 1]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
  }
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.pressureCooldownTicks = 999_999;
  boss.meleeAttackCooldownTicks = 999_999;
  return { state, boss };
}

function setupAshencrownP2(seed: number, turretDamage = 100): { state: SimState; boss: Asher } {
  return setupAshencrownPhase(2, seed, turretDamage);
}

function makeEscortKillEvent(tick: number, targetId: number, kind = 'ash-warder'): KillEvent {
  return {
    type: 'kill',
    tick,
    targetId,
    kind,
    x: TURRET_X,
    y: 360,
    radius: 16,
    angle: 0,
    reward: 10,
    isBoss: false,
    overkillDamage: 0,
    isCrit: false,
    isSplit: false,
  };
}

function parkAllNonBossEscorts(state: SimState): void {
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (!a.isBoss && a.hp > 0) {
      a.speed = 0;
      a.vy = 0;
      if (a.y > 460) {
        a.y = 320;
      }
    }
  }
}

describe('[Commit #89L3 / R65-#4] T20 Ashencrown P2 4th ash-warder Final Twin fissure-husk Swarm Surge', () => {
  it('triggers twin fissure-husk Law-2 swarm surges 1.0s (60t) after ALL 4 ash-warder deployments (including the 4th), fires ONCE without looping, preserves try/finally safety, and is deterministic', () => {
    const runFullP2SummonLifecycle = (seed: number): string => {
      const { state, boss } = setupAshencrownP2(seed);
      const fullIntervalTicks = Math.round(11.5 * TICK_RATE); // 690 ticks

      const countWarders = () =>
        state.ashers.filter(
          (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'ash-warder',
        ).length;
      const countHusks = () =>
        state.ashers.filter(
          (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'fissure-husk',
        ).length;

      // On P2 enter: 1st ash-warder already deployed, 0 fissure-husks yet
      expect(boss.formIndex).toBe(2);
      expect(boss.summonedInPhaseCount).toBe(1);
      expect(boss.summonCooldownTicks).toBe(fullIntervalTicks);
      expect(countWarders()).toBe(1);
      expect(countHusks()).toBe(0);

      // Cycles 1, 2, 3: each starts with ash-warder #1/#2/#3, surges 2 husks at +60t, deploys next warder at +690t
      for (let cycle = 1; cycle <= 3; cycle += 1) {
        // Advance 59 ticks: surge must not fire early
        for (let t = 0; t < ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS - 1; t += 1) {
          parkAllNonBossEscorts(state);
          stepSim(state, IDLE_INPUT);
        }
        expect(countHusks(), `cycle ${cycle} before tick 60`).toBe((cycle - 1) * ASHENCROWN_P2_SWARM_SURGE_COUNT);

        // Tick 60: twin fissure-husk surge fires
        parkAllNonBossEscorts(state);
        stepSim(state, IDLE_INPUT);
        expect(countHusks(), `cycle ${cycle} at tick 60`).toBe(cycle * ASHENCROWN_P2_SWARM_SURGE_COUNT);
        expect(boss.summonedInPhaseCount, `cycle ${cycle} preserves summonedInPhaseCount`).toBe(cycle);

        // Advance remaining ticks of the 690-tick cycle to deploy ash-warder #(cycle + 1)
        const remainingInCycle = fullIntervalTicks - ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS;
        for (let t = 0; t < remainingInCycle; t += 1) {
          parkAllNonBossEscorts(state);
          stepSim(state, IDLE_INPUT);
        }
        expect(countWarders(), `after cycle ${cycle} deploy warder #${cycle + 1}`).toBe(cycle + 1);
        expect(boss.summonedInPhaseCount, `summonedInPhaseCount after warder #${cycle + 1}`).toBe(
          cycle + 1,
        );
        expect(countHusks(), `no extra husk before 1.0s delay after warder #${cycle + 1}`).toBe(
          cycle * ASHENCROWN_P2_SWARM_SURGE_COUNT,
        );
      }

      // Immediately after 4th ash-warder deploys (summonedInPhaseCount === 4):
      // summonCooldownTicks MUST be primed to ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS (60), NOT 0!
      expect(boss.summonedInPhaseCount).toBe(4);
      expect(boss.summonCooldownTicks).toBe(ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS);
      expect(countWarders()).toBe(4);
      expect(countHusks()).toBe(6);

      // Advance 59 ticks: 4th surge must NOT fire early
      for (let t = 0; t < ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS - 1; t += 1) {
        parkAllNonBossEscorts(state);
        stepSim(state, IDLE_INPUT);
      }
      expect(boss.summonCooldownTicks).toBe(1);
      expect(countHusks(), '4th surge must not fire at tick 59').toBe(6);

      // Tick 60 (1.0s after 4th ash-warder): 4th twin fissure-husk surge fires ONCE!
      parkAllNonBossEscorts(state);
      stepSim(state, IDLE_INPUT);
      expect(boss.summonCooldownTicks).toBe(0);
      expect(boss.summonedInPhaseCount).toBe(4);
      expect(countWarders()).toBe(4);
      expect(countHusks(), '4th ash-warder MUST receive its 1.0s-later twin fissure-husk surge').toBe(8);

      // Verify all 8 surged fissure-husks are Law-2 eligible (bulwarkAura === undefined)
      const allHusks = state.ashers.filter(
        (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'fissure-husk',
      );
      expect(allHusks).toHaveLength(8);
      for (const husk of allHusks) {
        expect(husk.bulwarkAura).toBeUndefined();
      }

      // Advance 1,500 additional ticks (> 2 full summon cycles): MUST NEVER loop or spawn extra units!
      for (let t = 0; t < 1500; t += 1) {
        parkAllNonBossEscorts(state);
        stepSim(state, IDLE_INPUT);
      }
      expect(boss.summonedInPhaseCount).toBe(4);
      expect(boss.summonCooldownTicks).toBe(0);
      expect(countWarders(), 'no 5th warder after cap').toBe(4);
      expect(countHusks(), '4th surge fires ONCE and never loops').toBe(8);

      const finalHash = hashSimState(state);
      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(finalHash);
      return finalHash;
    };

    const hashA = runFullP2SummonLifecycle(65001);
    const hashB = runFullP2SummonLifecycle(65001);
    expect(hashA).toBe(hashB);

    // try/finally guard: if summonHelpers throws on the 4th final surge tick, summonedInPhaseCount stays 4 & cooldown stays 0
    const { state: errState, boss: errBoss } = setupAshencrownP2(65002);
    errBoss.summonedInPhaseCount = 4;
    errBoss.summonCooldownTicks = 1;
    expect(() =>
      stepTidebringerAbilities(errState, [], {
        applyTurretHeatFlare: vi.fn(),
        applyRangedBarrageDamage: vi.fn(),
        summonHelpers: {
          findBestLateralX: () => {
            throw new Error('simulated 4th surge placement error');
          },
          minClearanceToAshers: () => 50,
        },
      }),
    ).toThrow('simulated 4th surge placement error');
    expect(errBoss.summonedInPhaseCount).toBe(4);
    expect(errBoss.summonCooldownTicks).toBe(0);
  });

  it('cleanly cancels a pending 4th-warder P2 surge on P2->P3 phase transition and on Boss death (zero fissure-husk leak into P3)', () => {
    // A. Live P2->P3 transition mid-countdown cancels the pending 4th P2 fissure-husk surge
    {
      const { state, boss } = setupAshencrownP2(65101, 2000);
      // Clear entry warder so turret has a clean line to boss
      state.ashers = [boss];
      boss.summonedInPhaseCount = 3;
      boss.summonCooldownTicks = 1;
      boss.hp = Math.ceil(boss.maxHp * 0.33) + 400;
      boss.shield = 0;

      // Deploy 4th ash-warder -> arms 60-tick countdown
      stepSim(state, IDLE_INPUT);
      expect(boss.summonedInPhaseCount).toBe(4);
      expect(boss.summonCooldownTicks).toBe(ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS);

      // Tick halfway through the 1.0s countdown (25 ticks -> 35 ticks remaining)
      for (let t = 0; t < 25; t += 1) {
        parkAllNonBossEscorts(state);
        stepSim(state, IDLE_INPUT);
      }
      expect(boss.summonCooldownTicks).toBe(ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS - 25);
      expect(state.ashers.filter((a) => !a.isBoss && a.kind === 'fissure-husk')).toHaveLength(0);

      // Push Ashencrown into Phase 3 via live turret fire
      let sawP3 = false;
      for (let t = 0; t < 20 && !sawP3; t += 1) {
        parkAllNonBossEscorts(state);
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        if (
          evs.some(
            (e): e is BossPhaseChangeEvent =>
              e.type === 'boss_phase_change' && e.targetId === boss.id && e.toForm === 3,
          )
        ) {
          sawP3 = true;
        }
      }
      expect(sawP3).toBe(true);
      expect(boss.formIndex).toBe(3);
      // P3 resets summonCooldownTicks to P3's 8.5s flare-skitter cadence (510 ticks)
      expect(boss.summonCooldownTicks).toBe(Math.round(8.5 * TICK_RATE));
      expect(boss.summonedInPhaseCount).toBe(1); // P3 onEnter flare-skitter

      // Wait out P3 transition stagger + 120 ticks (well past the old 35-tick P2 countdown)
      boss.pressureCooldownTicks = 999_999;
      for (let t = 0; t < 160; t += 1) {
        parkAllNonBossEscorts(state);
        stepSim(state, IDLE_INPUT);
      }
      expect(
        state.ashers.filter((a) => !a.isBoss && a.kind === 'fissure-husk'),
        'zero P2 fissure-husk may leak into P3 after phase transition',
      ).toHaveLength(0);
    }

    // B. Boss death mid-countdown cancels pending P2 surge cleanly
    {
      const { state, boss } = setupAshencrownP2(65102);
      state.ashers = [boss];
      boss.summonedInPhaseCount = 4;
      boss.summonCooldownTicks = 15;
      boss.hp = 0;
      notifyTidebringerKilled(state, boss);
      expect(boss.summonCooldownTicks).toBe(0);

      const evs: SimEvent[] = [];
      for (let t = 0; t < 60; t += 1) {
        stepTidebringerAbilities(state, evs, {
          applyTurretHeatFlare: vi.fn(),
          applyRangedBarrageDamage: vi.fn(),
          summonHelpers: {
            findBestLateralX: (baseX) => baseX,
            minClearanceToAshers: () => 50,
          },
        });
      }
      expect(state.ashers.filter((a) => !a.isBoss && a.kind === 'fissure-husk')).toHaveLength(0);
      expect(evs).toHaveLength(0);
    }
  });

  it('preserves T1..T20 golden-hash parity, T5/T10/T15 cap-termination zero-drift, and zero-boss fast-path determinism', () => {
    // 1. Canonical T1 (7fba545d) & T20 (01ae6b67) golden hashes remain 100% bit-identical
    const s1 = createSimState(20260401);
    for (let t = 0; t < 300; t += 1) {
      stepSim(s1, { aimX: 270, aimY: 260, holdFire: true });
    }
    expect(hashSimState(s1)).toBe('7fba545d');

    const s20 = createSimState(7, {
      startTide: 20,
      maxHp: 1_000_000,
      enableUpgrades: false,
    });
    for (let t = 0; t < 360; t += 1) {
      stepSim(s20, { aimX: TURRET_X, aimY: 200 });
    }
    expect(hashSimState(s20)).toBe('01ae6b67');

    // 2. Non-Ashencrown Bosses (T5 Ironspine P2, T10 Veilcaster P2, T15 Breachfang P2) still reset summonCooldownTicks=0 at cap
    for (const tideNum of [5, 10, 15] as const) {
      const state = createSimState(65200 + tideNum, {
        totalTides: tideNum,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret(),
        tideProvider: makeSoloBossTide(tideNum),
      });
      stepSim(state, IDLE_INPUT);
      const boss = state.ashers.find((a) => a.isBoss)!;
      boss.x = TURRET_X;
      boss.y = 400;
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      const def = TIDEBRINGER_BY_ID[boss.tidebringerId!];
      transitionTidebringerPhase(state, boss, def, def.phases[1]!, [], {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      });
      boss.phaseTransitionTicks = 0;
      boss.pressureCooldownTicks = 999_999;
      boss.meleeAttackCooldownTicks = 999_999;
      const cap =
        tideNum === 15 ? 5 : (def.phases[1]!.summon?.maxTotalSummons ?? 0);
      boss.summonedInPhaseCount = cap - 1;
      boss.summonCooldownTicks = 1;

      stepSim(state, IDLE_INPUT);
      expect(boss.summonedInPhaseCount, `T${tideNum} P2 reached cap`).toBe(cap);
      expect(boss.summonCooldownTicks, `T${tideNum} P2 resets summonCooldownTicks=0 at cap`).toBe(0);
    }

    // 3. Zero-boss non-Boss tide (T4) twin-run fast-path parity with zero Boss events
    const runZeroBossT4 = () => {
      const st = createSimState(65304, { startTide: 4, maxHp: 1000, enableUpgrades: false });
      let bossEventCount = 0;
      for (let t = 0; t < 240; t += 1) {
        const evs = stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: true });
        for (const ev of evs) {
          if (ev.type === 'boss_spawn' || ev.type === 'boss_ability' || ev.type === 'boss_phase_change') {
            bossEventCount += 1;
          }
        }
      }
      expect(bossEventCount).toBe(0);
      return hashSimState(st);
    };
    expect(runZeroBossT4()).toBe(runZeroBossT4());
  });
});

describe('[FiveClassAudit_R66 Finding #2] Ashencrown Furnace & Escort-Kill Backlash Sim Feedback (hitFlashMs & heat_flare backfireShieldDamage)', () => {
  it('populates hitFlashMs >= 100 and heat_flare backfireShieldDamage (while preserving value=0) on Ashencrown P1 vent-deflect backfire, omitting backfireShieldDamage when shield=0 or already at floor', () => {
    // 1. Shielded P1 vent-deflect: drains 288 shield + 288 HP -> hitFlashMs >= 100, backfireShieldDamage === 288, value === 0
    const { state, boss } = setupAshencrownPhase(1, 66201);
    boss.hp = 7200;
    boss.shield = 288;
    boss.hitFlashMs = 0;
    boss.stopRange = 400 * ROAD_TO_WORLD_SCALE;
    state.turret.shotsFired = 3;
    state.turret.heat = 40;
    state.turret.recoil = 0;
    state.turret.fireCooldown = 0;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;

    const evs: SimEvent[] = [];
    stepTidebringerAbilities(state, evs, {
      applyTurretHeatFlare: vi.fn(),
      applyRangedBarrageDamage: vi.fn(),
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    const flareEv = evs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(flareEv).toBeDefined();
    expect(flareEv?.value).toBe(0);
    expect(flareEv?.counterplayBreak).toBe(true);
    expect(flareEv?.backfireShieldDamage).toBe(288);
    expect(boss.shield).toBe(0);
    expect(boss.hp).toBe(7200 - (Math.round(7200 * ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO) - 288));
    expect(boss.hitFlashMs).toBeGreaterThanOrEqual(100);

    // 2. Unshielded P1 vent-deflect (HP drain only): hitFlashMs >= 100, backfireShieldDamage omitted, value === 0
    boss.hp = 6000;
    boss.shield = 0;
    boss.hitFlashMs = 0;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;
    const evsHpOnly: SimEvent[] = [];
    stepTidebringerAbilities(state, evsHpOnly, {
      applyTurretHeatFlare: vi.fn(),
      applyRangedBarrageDamage: vi.fn(),
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    const flareHpOnly = evsHpOnly.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(flareHpOnly?.value).toBe(0);
    expect(flareHpOnly?.counterplayBreak).toBe(true);
    expect(flareHpOnly?.backfireShieldDamage).toBeUndefined();
    expect(boss.hitFlashMs).toBeGreaterThanOrEqual(100);

    // 3. Floor-clamped with 0 shield (0 actual drain): hitFlashMs stays 0, backfireShieldDamage omitted
    const p2Floor = Math.ceil(7200 * 0.66) + 1;
    boss.hp = p2Floor;
    boss.shield = 0;
    boss.hitFlashMs = 0;
    boss.telegraphKind = 'heat_flare';
    boss.telegraphTicksLeft = 1;
    boss.telegraphTotalTicks = 54;
    const evsFloor: SimEvent[] = [];
    stepTidebringerAbilities(state, evsFloor, {
      applyTurretHeatFlare: vi.fn(),
      applyRangedBarrageDamage: vi.fn(),
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    const flareFloor = evsFloor.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(flareFloor?.backfireShieldDamage).toBeUndefined();
    expect(boss.hitFlashMs).toBe(0);
  });

  it('sets boss.hitFlashMs >= 90 on Ashencrown P2/P3 player-killed escort backlash (12%/5%/7%) without extra events or floor-clamped false flash', () => {
    // P2 ash-warder commander kill (12% = 864 -> 720 shield + 144 HP)
    const { state: s2, boss: b2 } = setupAshencrownPhase(2, 66202);
    b2.hp = 4752;
    b2.shield = 720;
    b2.hitFlashMs = 0;
    const warderId = s2.nextEntityId++;
    const evWarder: SimEvent[] = [makeEscortKillEvent(s2.tick, warderId, 'ash-warder')];
    notifySummonedEscortKilled(
      s2,
      { id: warderId, kind: 'ash-warder', isBoss: false, summonerBossId: b2.id },
      evWarder,
    );
    expect(b2.shield).toBe(0);
    expect(b2.hp).toBe(4752 - (Math.round(7200 * ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO) - 720));
    expect(b2.hitFlashMs).toBeGreaterThanOrEqual(90);
    expect(evWarder).toHaveLength(1);

    // P2 fissure-husk swarm kill (5% = 360 HP)
    b2.hitFlashMs = 0;
    const hpBeforeHusk = b2.hp;
    const huskId = s2.nextEntityId++;
    const evHusk: SimEvent[] = [makeEscortKillEvent(s2.tick, huskId, 'fissure-husk')];
    notifySummonedEscortKilled(
      s2,
      { id: huskId, kind: 'fissure-husk', isBoss: false, summonerBossId: b2.id },
      evHusk,
    );
    expect(b2.hp).toBe(hpBeforeHusk - Math.round(7200 * ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO));
    expect(b2.hitFlashMs).toBeGreaterThanOrEqual(90);
    expect(evHusk).toHaveLength(1);

    // P2 floor-clamped with 0 shield (0 actual drain -> no false hitFlashMs)
    const p3Floor = Math.ceil(7200 * 0.33) + 1;
    b2.hp = p3Floor;
    b2.shield = 0;
    b2.hitFlashMs = 0;
    const noDrainId = s2.nextEntityId++;
    notifySummonedEscortKilled(
      s2,
      { id: noDrainId, kind: 'ash-warder', isBoss: false, summonerBossId: b2.id },
      [makeEscortKillEvent(s2.tick, noDrainId, 'ash-warder')],
    );
    expect(b2.hitFlashMs).toBe(0);

    // P3 flare-skitter kill (7% = 504 HP)
    const { state: s3, boss: b3 } = setupAshencrownPhase(3, 66203);
    b3.hp = 2376;
    b3.shield = 0;
    b3.hitFlashMs = 0;
    const skitterId = s3.nextEntityId++;
    const evSkitter: SimEvent[] = [makeEscortKillEvent(s3.tick, skitterId, 'flare-skitter')];
    notifySummonedEscortKilled(
      s3,
      { id: skitterId, kind: 'flare-skitter', isBoss: false, summonerBossId: b3.id },
      evSkitter,
    );
    expect(b3.hp).toBe(2376 - Math.round(7200 * ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO));
    expect(b3.hitFlashMs).toBeGreaterThanOrEqual(90);
    expect(evSkitter).toHaveLength(1);
  });
});

function setupVeilcasterPhase(
  phaseIndex: 2 | 3,
  seed: number,
  turretDamage = 100,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 10,
    enableUpgrades: false,
    maxHp: 5000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: makeSoloBossTide(10),
  });
  stepSim(state, IDLE_INPUT);
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live T10 Veilcaster boss');
  }
  boss.x = TURRET_X;
  boss.y = 400;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;

  const def = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  transitionTidebringerPhase(state, boss, def, def.phases[phaseIndex - 1]!, [], {
    findBestLateralX: (baseX) => baseX,
    minClearanceToAshers: () => 50,
  });
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.pressureCooldownTicks = 999_999;
  boss.meleeAttackCooldownTicks = 999_999;
  return { state, boss };
}

describe('[FiveClassAudit_R66 Finding #3] Continuous Proportional Charge-Interrupt Shield->HP Backfire Spillover (Zero Sliver / Dead-Zone Cliffs)', () => {
  it('eliminates 1-HP shield sliver & shield-break dead-zone cliffs across {0, 1, 5, 80, 300, 864} on T20 Ashencrown P3 lunge_surge with minHpFloor clamping and onBossShieldBroken parity', () => {
    const targetShield = Math.round(864 * ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO); // 518
    expect(targetShield).toBe(518);

    // 1. Sliver & partial-shield sweep (asher.shield = s remaining when interrupt trips)
    const sliverExpected: readonly {
      shield: number;
      expectedShieldBackfire: number;
      expectedHpBackfire: number;
      expectShieldBreakCb: boolean;
    }[] = [
      { shield: 0, expectedShieldBackfire: 0, expectedHpBackfire: 1008, expectShieldBreakCb: false },
      { shield: 1, expectedShieldBackfire: 1, expectedHpBackfire: 1006, expectShieldBreakCb: true },
      { shield: 5, expectedShieldBackfire: 5, expectedHpBackfire: 998, expectShieldBreakCb: true },
      { shield: 80, expectedShieldBackfire: 80, expectedHpBackfire: 852, expectShieldBreakCb: true },
      { shield: 300, expectedShieldBackfire: 300, expectedHpBackfire: 424, expectShieldBreakCb: true },
      { shield: 864, expectedShieldBackfire: 518, expectedHpBackfire: 0, expectShieldBreakCb: false },
    ];

    for (const tc of sliverExpected) {
      const { state, boss } = setupAshencrownPhase(3, 66300 + tc.shield);
      boss.hp = 2000;
      boss.maxShield = 864;
      boss.shield = tc.shield;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;

      const onShieldBreak = vi.fn();
      const evs: SimEvent[] = [];
      expect(
        maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          tc.shield,
          350,
          evs,
          undefined,
          onShieldBreak,
        ),
        `P3 sliver shield=${tc.shield} interrupts`,
      ).toBe(true);

      const intrEv = evs[0] as BossAbilityEvent;
      const actualShieldDrain = tc.shield - boss.shield;
      const actualHpDrain = 2000 - boss.hp;
      const totalBackfire = actualShieldDrain + actualHpDrain;

      expect(actualShieldDrain, `P3 shield=${tc.shield} shield drain`).toBe(tc.expectedShieldBackfire);
      expect(actualHpDrain, `P3 shield=${tc.shield} HP spillover`).toBe(tc.expectedHpBackfire);
      expect(totalBackfire, `P3 shield=${tc.shield} continuous non-zero total backfire`).toBeGreaterThanOrEqual(
        targetShield,
      );
      if (tc.expectedShieldBackfire > 0) {
        expect(intrEv.backfireShieldDamage).toBe(tc.expectedShieldBackfire);
      } else {
        expect(intrEv.backfireShieldDamage).toBeUndefined();
      }
      if (tc.expectedHpBackfire > 0) {
        expect(intrEv.counterplayBreak, `P3 shield=${tc.shield} sets counterplayBreak:true`).toBe(true);
      } else {
        expect(intrEv.counterplayBreak, `P3 shield=${tc.shield} omits counterplayBreak`).toBeUndefined();
      }
      expect(onShieldBreak).toHaveBeenCalledTimes(tc.expectShieldBreakCb ? 1 : 0);
    }

    // 2. Shield-break dead-zone sweep (prevShield = s shattered to 0 by triggering hit at full threshold 350 >= 324):
    //    Continuous in S_0 ∈ [0, maxShield] using accumulatedShieldDmg + actualBackfireShieldDamage (0 cliff at minMeaningfulShield!)
    const breakDeadZoneCases: readonly { prevShield: number; expectedHpBackfire: number }[] = [
      { prevShield: 0, expectedHpBackfire: 1008 },
      { prevShield: 1, expectedHpBackfire: 1006 }, // continuous: (518 - 1) / 518 * 1008 = 1006
      { prevShield: 5, expectedHpBackfire: 998 }, // continuous: (518 - 5) / 518 * 1008 = 998
      { prevShield: 80, expectedHpBackfire: 852 }, // continuous: (518 - 80) / 518 * 1008 = 852
      { prevShield: 300, expectedHpBackfire: 424 }, // continuous: (518 - 300) / 518 * 1008 = 424
      { prevShield: 864, expectedHpBackfire: 0 }, // >= targetShieldBackfire (518) -> 0 HP spillover
    ];

    for (const tc of breakDeadZoneCases) {
      const { state, boss } = setupAshencrownPhase(3, 66400 + tc.prevShield);
      boss.hp = 2000;
      boss.maxShield = 864;
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;

      const evs: SimEvent[] = [];
      expect(
        maybeTriggerTidebringerChargeInterrupt(state, boss, tc.prevShield, 350, evs),
        `P3 break prevShield=${tc.prevShield} interrupts`,
      ).toBe(true);
      const intrEv = evs[0] as BossAbilityEvent;
      expect(2000 - boss.hp, `P3 break prevShield=${tc.prevShield} HP spillover`).toBe(
        tc.expectedHpBackfire,
      );
      expect(intrEv.backfireShieldDamage).toBeUndefined();
      if (tc.expectedHpBackfire > 0) {
        expect(intrEv.counterplayBreak).toBe(true);
      } else {
        expect(intrEv.counterplayBreak).toBeUndefined();
      }
    }

    // 3. minHpFloor clamping on sliver spillover (P3 floor = 1 HP, never executes Boss directly)
    {
      const { state, boss } = setupAshencrownPhase(3, 66499);
      boss.hp = 250;
      boss.maxShield = 864;
      boss.shield = 1;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      const onShieldBreak = vi.fn();
      const evs: SimEvent[] = [];
      expect(
        maybeTriggerTidebringerChargeInterrupt(state, boss, 1, 350, evs, undefined, onShieldBreak),
      ).toBe(true);
      expect(boss.shield).toBe(0);
      expect(boss.hp).toBe(1);
      expect(onShieldBreak).toHaveBeenCalledTimes(1);
      const intrEv = evs[0] as BossAbilityEvent;
      expect(intrEv.backfireShieldDamage).toBe(1);
      expect(intrEv.counterplayBreak).toBe(true);
      expect(intrEv.value).toBe(350 + 249);
    }

    // 4. R41-F1 anti-exploit preserved: low-damage poke (< damageThreshold 324) breaking 80 shield does NOT grant bare-core HP spillover
    {
      const { state, boss } = setupAshencrownPhase(3, 66500);
      boss.hp = 2000;
      boss.maxShield = 864;
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      const evs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 80, 80, evs)).toBe(true);
      expect(boss.hp).toBe(2000);
      expect((evs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
    }
  });

  it('eliminates 1-HP shield sliver & shield-break dead-zone cliffs across {0, 1, 20, 180} on T10 Veilcaster P2/P3 and T20 Ashencrown P2 ranged_barrage with phase-gate minHpFloor clamping', () => {
    // 1. T10 Veilcaster P2 (maxHp=1140, maxShield=114, targetShield=34, bareCore=40, P3 floor=366) & P3 (maxShield=91, targetShield=27, floor=1)
    for (const phaseIdx of [2, 3] as const) {
      const maxShield = phaseIdx === 2 ? 114 : 91;
      const targetShield = Math.round(maxShield * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO);
      const startHp = phaseIdx === 2 ? 640 : 350;

      for (const s of [0, 1, 20, 180] as const) {
        // A. Sliver remaining after triggering hit
        const { state, boss } = setupVeilcasterPhase(phaseIdx, 66600 + phaseIdx * 100 + s);
        boss.hp = startHp;
        boss.maxShield = maxShield;
        boss.shield = s;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 57;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;

        const onShieldBreak = vi.fn();
        const evs: SimEvent[] = [];
        expect(
          maybeTriggerTidebringerChargeInterrupt(state, boss, s, 60, evs, undefined, onShieldBreak),
        ).toBe(true);

        const expectedShieldDrain = s > 0 ? Math.min(s, targetShield) : 0;
        const expectedShieldBreak = s > 0 && s <= targetShield;
        const leftoverFrac =
          s <= targetShield
            ? Math.max(0, Math.min(1, 1 - expectedShieldDrain / targetShield))
            : 0;
        const expectedHpDrain =
          s <= targetShield
            ? Math.round(boss.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * leftoverFrac)
            : 0;

        expect(s - boss.shield, `Veil P${phaseIdx} sliver s=${s} shield drain`).toBe(
          expectedShieldDrain,
        );
        expect(startHp - boss.hp, `Veil P${phaseIdx} sliver s=${s} HP spillover`).toBe(
          expectedHpDrain,
        );
        expect(
          expectedShieldDrain + expectedHpDrain,
          `Veil P${phaseIdx} sliver s=${s} continuous non-zero total backfire`,
        ).toBeGreaterThanOrEqual(targetShield);
        expect(onShieldBreak).toHaveBeenCalledTimes(expectedShieldBreak ? 1 : 0);

        // B. Same-hit shield shatter at full threshold (prevShield=s, shield=0, dmg=60 >= 46)
        const { state: sBrk, boss: bBrk } = setupVeilcasterPhase(
          phaseIdx,
          66700 + phaseIdx * 100 + s,
        );
        bBrk.hp = startHp;
        bBrk.maxShield = maxShield;
        bBrk.shield = 0;
        bBrk.telegraphKind = 'ranged_barrage';
        bBrk.telegraphTicksLeft = 40;
        bBrk.telegraphTotalTicks = 57;
        bBrk.telegraphDamageTaken = 0;
        bBrk.telegraphShieldDamageTaken = 0;

        const brkEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(sBrk, bBrk, s, 60, brkEvs)).toBe(true);
        const usedShield = Math.min(s, targetShield);
        const brkLeftover = Math.max(0, Math.min(1, 1 - usedShield / targetShield));
        const expectedBrkHp = Math.round(
          bBrk.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * brkLeftover,
        );
        expect(startHp - bBrk.hp, `Veil P${phaseIdx} break prevShield=${s} HP spillover`).toBe(
          expectedBrkHp,
        );
      }
    }

    // 2. Phase-gate minHpFloor clamp on Veilcaster P2 sliver spillover (P3 threshold=365 -> floor=366)
    {
      const { state, boss } = setupVeilcasterPhase(2, 66801);
      const p3Floor = Math.ceil(boss.maxHp * 0.32) + 1; // 366
      boss.hp = p3Floor + 12;
      boss.maxShield = 114;
      boss.shield = 1;
      boss.telegraphKind = 'ranged_barrage';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 57;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      const onShieldBreak = vi.fn();
      const evs: SimEvent[] = [];
      expect(
        maybeTriggerTidebringerChargeInterrupt(state, boss, 1, 60, evs, undefined, onShieldBreak),
      ).toBe(true);
      expect(boss.shield).toBe(0);
      expect(boss.hp).toBe(p3Floor);
      expect(onShieldBreak).toHaveBeenCalledTimes(1);
      const intrEv = evs[0] as BossAbilityEvent;
      expect(intrEv.backfireShieldDamage).toBe(1);
      expect(intrEv.counterplayBreak).toBe(true);
    }

    // 3. T20 Ashencrown P2 ranged_barrage sliver spillover (shield=1 -> 1 shield + 251 HP = 252, phase-gated at 2377)
    {
      const { state, boss } = setupAshencrownPhase(2, 66802);
      boss.hp = 4000;
      boss.maxShield = 720;
      boss.shield = 1;
      boss.telegraphKind = 'ranged_barrage';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 90;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      const onShieldBreak = vi.fn();
      const evs: SimEvent[] = [];
      expect(
        maybeTriggerTidebringerChargeInterrupt(state, boss, 1, 220, evs, undefined, onShieldBreak),
      ).toBe(true);
      expect(boss.shield).toBe(0);
      expect(boss.hp).toBe(4000 - Math.round(7200 * 0.035 * (215 / 216))); // 4000 - 251 = 3749
      expect(onShieldBreak).toHaveBeenCalledTimes(1);
      expect((evs[0] as BossAbilityEvent).backfireShieldDamage).toBe(1);
      expect((evs[0] as BossAbilityEvent).counterplayBreak).toBe(true);
    }

    // 4. [DiffReview_89L3_R66Sim R1 P1] Monotonicity across realistic prevShield=S_0 & live stepSim:
    //    d = S_0 - 1 (leaving 1-HP shield sliver) vs d = S_0 (+1 dmg breaking shield) MUST NOT exhibit
    //    a -1006 / -247 / -39 HP cliff or full-shield bare-core leak, and multi-hit matches single-hit.
    {
      // 4A. T20 Ashencrown P3 lunge_surge (S_0 = 520 & S_0 = 864): d = S_0 - 1 vs d = S_0 both yield 0 bare-core HP leak
      for (const s0 of [520, 864] as const) {
        const runLiveLungeShot = (shotDmg: number): { hpAfter: number; shieldAfter: number } => {
          const { state, boss } = setupAshencrownPhase(3, 66900 + s0 + shotDmg);
          boss.hp = 2000;
          boss.maxShield = 864;
          boss.shield = s0;
          boss.shieldDamageReduction = 0;
          boss.armor = 0;
          boss.hardness = 0;
          boss.telegraphKind = 'lunge_surge';
          boss.telegraphTicksLeft = 40;
          boss.telegraphTotalTicks = 75;
          boss.telegraphDamageTaken = 0;
          boss.telegraphShieldDamageTaken = 0;
          state.turret.spec = makePrecisionTurret({ damage: shotDmg, fireRate: 1 });
          state.turret.fireCooldown = 0;
          let interrupted = false;
          for (let t = 0; t < 10 && !interrupted; t += 1) {
            const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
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
          expect(interrupted, `T20 P3 live stepSim S_0=${s0} dmg=${shotDmg} interrupts`).toBe(true);
          return { hpAfter: boss.hp, shieldAfter: boss.shield };
        };

        const nearBreak = runLiveLungeShot(s0 - 1);
        const exactBreak = runLiveLungeShot(s0);
        expect(nearBreak.shieldAfter).toBe(0);
        expect(exactBreak.shieldAfter).toBe(0);
        // Zero bare-core HP leak on full-shield Boss & strictly monotonic (exactBreak.hpAfter <= nearBreak.hpAfter)
        expect(nearBreak.hpAfter, `T20 P3 S_0=${s0} d=S_0-1 must not leak bare-core HP`).toBe(2000);
        expect(exactBreak.hpAfter, `T20 P3 S_0=${s0} d=S_0 must not leak bare-core HP`).toBe(2000);
      }

      // 4B. T20 Ashencrown P3 partial shield S_0 = 325: multi-hit (320 + 5) equals single-hit (325)
      {
        const { state: sMulti, boss: bMulti } = setupAshencrownPhase(3, 66951);
        bMulti.hp = 2000;
        bMulti.maxShield = 864;
        bMulti.shield = 5;
        bMulti.telegraphKind = 'lunge_surge';
        bMulti.telegraphTicksLeft = 40;
        bMulti.telegraphTotalTicks = 75;
        bMulti.telegraphDamageTaken = 320;
        bMulti.telegraphShieldDamageTaken = 320;
        const multiEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(sMulti, bMulti, 5, 5, multiEvs)).toBe(true);

        const { state: sSingle, boss: bSingle } = setupAshencrownPhase(3, 66952);
        bSingle.hp = 2000;
        bSingle.maxShield = 864;
        bSingle.shield = 0;
        bSingle.telegraphKind = 'lunge_surge';
        bSingle.telegraphTicksLeft = 40;
        bSingle.telegraphTotalTicks = 75;
        bSingle.telegraphDamageTaken = 0;
        bSingle.telegraphShieldDamageTaken = 0;
        const singleEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(sSingle, bSingle, 325, 325, singleEvs)).toBe(
          true,
        );
        expect(bMulti.hp, 'multi-hit (320+5) HP spillover === single-hit (325)').toBe(bSingle.hp);
        expect(2000 - bSingle.hp).toBe(Math.round(7200 * 0.14 * ((518 - 325) / 518)));
      }

      // 4C. T20 Ashencrown P2 ranged_barrage (S_0 = 220 >= target 216): d=216 (4 shield left) vs d=220 (0 left) -> 0 cliff
      for (const [label, shieldLeft, dmg] of [
        ['d=216 leaving 4 shield', 4, 216],
        ['d=220 breaking shield', 0, 220],
      ] as const) {
        const { state, boss } = setupAshencrownPhase(2, 66960 + dmg);
        boss.hp = 4000;
        boss.maxShield = 720;
        boss.shield = shieldLeft;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 90;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 220, dmg, evs)).toBe(true);
        expect(boss.shield).toBe(0);
        expect(boss.hp, `T20 P2 S_0=220 ${label}: 0 bare-core leak`).toBe(4000);
      }

      // 4D. T10 Veilcaster P2 ranged_barrage (S_0 = 50 >= target 34): d=49 (1 shield left) vs d=50 (0 left) -> 0 cliff
      for (const [label, shieldLeft, dmg] of [
        ['d=49 leaving 1 shield', 1, 49],
        ['d=50 breaking shield', 0, 50],
      ] as const) {
        const { state, boss } = setupVeilcasterPhase(2, 66970 + dmg);
        boss.hp = 640;
        boss.maxShield = 114;
        boss.shield = shieldLeft;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 57;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 50, dmg, evs)).toBe(true);
        expect(boss.shield).toBe(0);
        expect(boss.hp, `Veil P2 S_0=50 ${label}: 0 bare-core leak`).toBe(640);
      }
    }

    // Sanity check ratio constants
    expect(ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO).toBe(0.14);
  });
});
