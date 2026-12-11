import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/index.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  createSimState,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  spawnAsherFromSpec,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';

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
    name: `R58 T${tideNumber} 单测潮`,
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

function findBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live Tidebringer boss in state.ashers');
  }
  return boss;
}

function setupBossPhaseState(
  tideNumber: 5 | 10 | 15 | 20,
  phaseIndex: 1 | 2 | 3,
  seed: number,
  turretDamage = 120,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 2000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: makeSoloBossTide(tideNumber),
  });
  stepSim(state, IDLE_INPUT);
  const boss = findBoss(state);
  boss.x = TURRET_X;
  boss.y = 400;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  const def = TIDEBRINGER_BY_ID[boss.tidebringerId!];
  if (phaseIndex > 1) {
    transitionTidebringerPhase(state, boss, def, def.phases[phaseIndex - 1]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
  }
  state.ashers = [boss];
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  boss.meleeAttackCooldownTicks = 9999;
  boss.shield = 0;
  return { state, boss };
}

describe('Commit #89F — R58 Class-5 Sim P1 Fixes (R58-C5-1 / R58-C5-2)', () => {
  describe('R58-C5-1 [P1]: wall-pinned lunge_surge holds melee during telegraph and fires immediate wall-ram slam on un-interrupted completion', () => {
    const wallLungeCases: ReadonlyArray<{
      readonly label: string;
      readonly tide: 5 | 15 | 20;
      readonly phase: 1 | 3;
      readonly burstDamage: number;
      readonly expectedPushbackPx: number;
      readonly expectedPhaseKbResist: number;
      readonly expectedIntervalTicks: number;
    }> = [
      {
        label: 'T5 Ironspine P3',
        tide: 5,
        phase: 3,
        burstDamage: 60, // threshold = ceil(560 * 0.06) = 34
        expectedPushbackPx: 70 * ROAD_TO_WORLD_SCALE, // 52.5
        expectedPhaseKbResist: 0.75,
        expectedIntervalTicks: Math.round(4.5 * TICK_RATE), // 270
      },
      {
        label: 'T15 Breachfang P1',
        tide: 15,
        phase: 1,
        burstDamage: 200, // threshold = ceil(2100 * 0.06) = 126
        expectedPushbackPx: 105 * ROAD_TO_WORLD_SCALE, // 78.75
        expectedPhaseKbResist: 0.85,
        expectedIntervalTicks: Math.round(5.2 * TICK_RATE), // 312
      },
      {
        label: 'T15 Breachfang P3',
        tide: 15,
        phase: 3,
        burstDamage: 220, // threshold = ceil(2100 * 0.07) = 147
        expectedPushbackPx: 90 * ROAD_TO_WORLD_SCALE, // 67.5
        expectedPhaseKbResist: 0.86,
        expectedIntervalTicks: Math.round(4.4 * TICK_RATE), // 264
      },
      {
        label: 'T20 Ashencrown P3',
        tide: 20,
        phase: 3,
        burstDamage: 450, // threshold = ceil(7200 * 0.045) = 324
        expectedPushbackPx: 85 * ROAD_TO_WORLD_SCALE, // 63.75
        expectedPhaseKbResist: 0.92,
        expectedIntervalTicks: Math.round(6.2 * TICK_RATE), // 372
      },
    ];

    it('holds wall melee during lunge_surge telegraph (0 melee hits while bracing) and executes an immediate wall-ram contact hit with surgeTicksLeft=0 on un-interrupted completion', () => {
      for (let i = 0; i < wallLungeCases.length; i += 1) {
        const c = wallLungeCases[i]!;
        const { state, boss } = setupBossPhaseState(c.tide, c.phase, 58100 + i * 2, 1);
        boss.y = DEFENSE_LINE_Y;
        boss.pressureCooldownTicks = 1;
        boss.meleeAttackCooldownTicks = i % 2 === 0 ? 1 : 0; // Verify both cd=1 and cd=0 edge cases are held!
        const hpStart = state.hp;
        const hullLossStart = state.tideState.hullLossInTide ?? 0;

        // Tick 1: initiate lunge_surge telegraph at defenseLineY -> MUST hold melee!
        const initEvs = stepSim(state, IDLE_INPUT);
        expect(
          initEvs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'lunge_surge' &&
              e.phase === 'telegraph',
          ),
          `${c.label} must emit lunge_surge telegraph at defenseLineY`,
        ).toBe(true);
        expect(
          initEvs.some(
            (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
          ),
          `${c.label} must NOT emit melee turret_hit on lunge_surge telegraph initiate tick`,
        ).toBe(false);
        expect(boss.telegraphKind).toBe('lunge_surge');
        expect(boss.vy).toBe(0);
        expect(state.hp).toBe(hpStart);

        // Channel ticks: every tick while telegraphKind === 'lunge_surge' -> ZERO melee hits!
        const teleTotal = boss.telegraphTotalTicks ?? 60;
        let meleeDuringChannel = 0;
        let triggerEv: BossAbilityEvent | undefined;
        let triggerMeleeHit: TurretHitEvent | undefined;

        for (let t = 0; t < teleTotal + 2 && !triggerEv; t += 1) {
          const evs = stepSim(state, IDLE_INPUT);
          const trig = evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'lunge_surge' &&
              e.phase === 'trigger',
          );
          const melee = evs.find(
            (e): e is TurretHitEvent =>
              e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
          );
          if (trig) {
            triggerEv = trig;
            triggerMeleeHit = melee;
          } else if (melee) {
            meleeDuringChannel += 1;
          }
        }

        expect(
          meleeDuringChannel,
          `${c.label} must deal ZERO melee hits while bracing in wall lunge_surge telegraph`,
        ).toBe(0);
        expect(triggerEv, `${c.label} must emit lunge_surge trigger on completion`).toBeDefined();
        expect(
          triggerMeleeHit,
          `${c.label} un-interrupted wall lunge_surge must fire real wall-ram melee hit on exact trigger tick`,
        ).toBeDefined();
        expect(triggerMeleeHit?.damage).toBe(boss.contactDamage);
        expect(state.hp).toBe(hpStart - boss.contactDamage);
        expect(state.tideState.hullLossInTide).toBe(hullLossStart + boss.contactDamage);
        expect(
          boss.surgeTicksLeft,
          `${c.label} wall-ram slam must NOT leave dead stationary surgeTicksLeft > 0`,
        ).toBe(0);
        expect(boss.vy).toBe(0);
        expect(boss.kbResist).toBeCloseTo(c.expectedPhaseKbResist, 6);
        expect(boss.pressureCooldownTicks).toBe(c.expectedIntervalTicks);
        expect(boss.meleeAttackCooldownTicks).toBe(boss.meleeAttackIntervalTicks);

        // Verify melee resumes normally between lunges once meleeAttackIntervalTicks expires
        let resumedMeleeHit: TurretHitEvent | undefined;
        const interval = boss.meleeAttackIntervalTicks ?? 120;
        for (let t = 0; t < interval + 2 && !resumedMeleeHit; t += 1) {
          const evs = stepSim(state, IDLE_INPUT);
          resumedMeleeHit ??= evs.find(
            (e): e is TurretHitEvent =>
              e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
          );
        }
        expect(
          resumedMeleeHit,
          `${c.label} must resume normal melee hits between wall lunge_surge cycles`,
        ).toBeDefined();
      }
    });

    it('preserves wall chargeInterrupt + pushback with 0 melee hits while interrupted, honors Aegis & breachDamageMultiplier on wall-ram slam, and keeps mid-road lunge_surge 100% bit-identical', () => {
      // A. Interrupt T15 Breachfang P1 & T5 Ironspine P3 at defenseLineY with melee armed -> 0 melee hit + full pushback
      for (const c of [wallLungeCases[0]!, wallLungeCases[1]!]) {
        const { state, boss } = setupBossPhaseState(c.tide, c.phase, 58140 + c.tide, c.burstDamage);
        boss.hp = boss.maxHp;
        boss.y = DEFENSE_LINE_Y;
        boss.pressureCooldownTicks = 1;
        boss.meleeAttackCooldownTicks = 1;
        const hpStart = state.hp;

        const initEvs = stepSim(state, IDLE_INPUT);
        expect(boss.telegraphKind).toBe('lunge_surge');
        expect(initEvs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)).toBe(false);

        let intrEv: BossAbilityEvent | undefined;
        let sawMelee = false;
        for (let t = 0; t < 15 && !intrEv; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          if (evs.some((e) => e.type === 'turret_hit' && e.targetId === boss.id)) {
            sawMelee = true;
          }
          intrEv ??= evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'charge_interrupt' &&
              e.phase === 'trigger',
          );
        }

        expect(intrEv, `${c.label} wall lunge_surge must stay interruptible`).toBeDefined();
        expect(sawMelee, `${c.label} interrupted wall lunge_surge must deal 0 melee hits`).toBe(
          false,
        );
        expect(state.hp).toBe(hpStart);
        expect(boss.telegraphKind).toBeNull();
        expect(boss.surgeTicksLeft).toBe(0);
        expect(DEFENSE_LINE_Y - boss.y).toBeCloseTo(c.expectedPushbackPx, 2);
      }

      // B. Wall-ram slam routes through engine contact hit resolution (respects Aegis plate)
      const { state: aegisState, boss: aegisBoss } = setupBossPhaseState(15, 1, 58160, 1);
      aegisState.cardMods.aegisRechargeSec = 10;
      aegisState.cardMods.aegisReady = true;
      aegisBoss.y = DEFENSE_LINE_Y;
      aegisBoss.pressureCooldownTicks = 1;
      aegisBoss.meleeAttackCooldownTicks = 1;
      const hpBeforeAegis = aegisState.hp;
      stepSim(aegisState, IDLE_INPUT);
      let aegisTrigger = false;
      for (let t = 0; t < 80 && !aegisTrigger; t += 1) {
        const evs = stepSim(aegisState, IDLE_INPUT);
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
          )
        ) {
          aegisTrigger = true;
        }
      }
      expect(aegisTrigger).toBe(true);
      expect(
        aegisState.cardMods.aegisReady,
        'Aegis plate must intercept wall-ram slam contact hit',
      ).toBe(false);
      expect(aegisState.hp, 'Aegis-blocked wall-ram slam must deal 0 hull damage').toBe(
        hpBeforeAegis,
      );
      expect(aegisBoss.surgeTicksLeft).toBe(0);

      // C. Wall-ram slam honors breachDamageMultiplier (1.5x contactDamage), updates hullLossInTide,
      //    and snaps y cleanly even at DEFENSE_LINE_Y - 5e-7 so the slam fires on the exact trigger tick
      const { state: multState, boss: multBoss } = setupBossPhaseState(15, 1, 58165, 1);
      multState.cardMods.breachDamageMultiplier = 1.5;
      multBoss.y = DEFENSE_LINE_Y - 5e-7;
      multBoss.pressureCooldownTicks = 1;
      multBoss.meleeAttackCooldownTicks = 9999; // even if regular melee cd is high, wall-ram slams on trigger!
      const hpBeforeMult = multState.hp;
      stepSim(multState, IDLE_INPUT);
      let multTriggerTick = -1;
      let multRamHit: TurretHitEvent | undefined;
      for (let t = 0; t < 80 && multTriggerTick < 0; t += 1) {
        const evs = stepSim(multState, IDLE_INPUT);
        const trig = evs.find(
          (e) =>
            e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
        );
        if (trig) {
          multTriggerTick = trig.tick;
          multRamHit = evs.find(
            (e): e is TurretHitEvent =>
              e.type === 'turret_hit' && e.targetId === multBoss.id && e.attackKind === 'melee',
          );
        }
      }
      expect(multTriggerTick).toBeGreaterThan(0);
      expect(multRamHit, 'epsilon-wall lunge_surge must fire wall-ram hit on exact trigger tick').toBeDefined();
      expect(multRamHit?.damage).toBe(multBoss.contactDamage * 1.5);
      expect(multState.hp).toBe(hpBeforeMult - multBoss.contactDamage * 1.5);
      expect(multState.tideState.hullLossInTide).toBe(multBoss.contactDamage * 1.5);
      expect(multBoss.y).toBe(DEFENSE_LINE_Y);
      expect(multBoss.surgeTicksLeft).toBe(0);

      // D. Mid-road negative control: T5 P3 at y=400 keeps exact mid-road surgeTicksLeft / surgeKbResist / vy!
      const { state: midState, boss: midBoss } = setupBossPhaseState(5, 3, 58170, 1);
      midBoss.y = 400;
      midBoss.pressureCooldownTicks = 1;
      stepSim(midState, IDLE_INPUT);
      expect(midBoss.telegraphKind).toBe('lunge_surge');
      let midTrigger = false;
      for (let t = 0; t < 70 && !midTrigger; t += 1) {
        const evs = stepSim(midState, IDLE_INPUT);
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
          )
        ) {
          midTrigger = true;
        }
      }
      expect(midTrigger).toBe(true);
      expect(midBoss.surgeTicksLeft).toBe(Math.round(1.1 * TICK_RATE) - 1);
      expect(midBoss.kbResist).toBeCloseTo(0.95, 6);
      expect(midBoss.vy).toBeCloseTo(midBoss.speed * 2.2, 4);
    });
  });

  describe('R58-C5-2 [P1]: generalizes standoff escort-exhaustion advance to ALL non-barrage standoff phases (T5 P2, T15 P2, T20 P1)', () => {
    const heatFlareStandoffCases: ReadonlyArray<{
      readonly label: string;
      readonly tide: 5 | 15 | 20;
      readonly phase: 1 | 2;
      readonly expectedStopRangeRoad: number;
      readonly maxTotalSummons: number;
      readonly nextPhaseStopRangeRoad: number;
    }> = [
      {
        label: 'T5 Ironspine P2',
        tide: 5,
        phase: 2,
        expectedStopRangeRoad: 440,
        maxTotalSummons: 7,
        nextPhaseStopRangeRoad: 0,
      },
      {
        label: 'T15 Breachfang P2',
        tide: 15,
        phase: 2,
        expectedStopRangeRoad: 320,
        maxTotalSummons: 5,
        nextPhaseStopRangeRoad: 0,
      },
      {
        label: 'T20 Ashencrown P1',
        tide: 20,
        phase: 1,
        expectedStopRangeRoad: 400,
        maxTotalSummons: 2,
        nextPhaseStopRangeRoad: 340,
      },
    ];

    it('keeps stopRange while quota remains or any summoned escort lives, then clears stopRange=0 once all escorts die and restores nextPhase.stopRange on transition', () => {
      for (let i = 0; i < heatFlareStandoffCases.length; i += 1) {
        const c = heatFlareStandoffCases[i]!;
        const { state, boss } = setupBossPhaseState(c.tide, c.phase, 58200 + i, 5000);
        const expectedStopWorld = c.expectedStopRangeRoad * ROAD_TO_WORLD_SCALE;
        const stopY = DEFENSE_LINE_Y - expectedStopWorld;
        boss.y = stopY;
        boss.stopRange = expectedStopWorld;
        boss.summonCooldownTicks = 9999;
        boss.pressureCooldownTicks = 9999;
        boss.meleeAttackCooldownTicks = 0;

        // 1. Quota NOT exhausted (maxTotalSummons - 1) & 0 living escorts -> MUST KEEP standoff!
        boss.summonedInPhaseCount = c.maxTotalSummons - 1;
        stepSim(state, IDLE_INPUT);
        expect(
          boss.stopRange,
          `${c.label} must keep stopRange while periodic summon quota remains`,
        ).toBeCloseTo(expectedStopWorld, 4);
        expect(boss.y).toBeCloseTo(stopY, 4);

        // 2. Trigger final summon (quota now reached) while summoned escort lives -> MUST STILL KEEP standoff!
        boss.summonCooldownTicks = 1;
        stepSim(state, IDLE_INPUT);
        expect(boss.summonedInPhaseCount).toBe(c.maxTotalSummons);
        const summonedEscorts = state.ashers.filter(
          (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id,
        );
        expect(
          summonedEscorts.length,
          `${c.label} final periodic summon must spawn >=1 living escort bound to boss.id`,
        ).toBeGreaterThanOrEqual(1);
        expect(
          boss.stopRange,
          `${c.label} must keep stopRange while summoned escort is still alive`,
        ).toBeCloseTo(expectedStopWorld, 4);

        // Also add an unrelated native (non-summoned) asher to prove exhaustion only tracks summonerBossId === boss.id
        const nativeSpec = { ...makeDataAsherSpec('ash-dragger'), speed: 0 };
        const nativeAsher = spawnAsherFromSpec(state, nativeSpec, HIGHWAY_LANES[0]!, [], 300);
        expect(nativeAsher.summonerBossId).toBeUndefined();

        // 3. Eliminate all summoned escorts -> Boss MUST clear stopRange=0, march to defenseLineY, and deal melee damage!
        state.ashers = [boss, nativeAsher];
        const hpStart = state.hp;
        let meleeHit: TurretHitEvent | undefined;
        for (let t = 0; t < 1600 && !meleeHit; t += 1) {
          boss.pressureCooldownTicks = 9999; // isolate advance & melee from heat_flare
          const evs = stepSim(state, IDLE_INPUT);
          meleeHit ??= evs.find(
            (e): e is TurretHitEvent =>
              e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
          );
        }

        expect(boss.stopRange, `${c.label} exhausted standoff must clear stopRange=0`).toBe(0);
        expect(boss.y, `${c.label} exhausted standoff must advance to defenseLineY`).toBe(
          DEFENSE_LINE_Y,
        );
        expect(meleeHit, `${c.label} exhausted standoff must deal melee damage at wall`).toBeDefined();
        expect(meleeHit?.damage).toBe(boss.contactDamage);
        expect(state.hp).toBeLessThan(hpStart);

        // 4. Transitioning to next phase cleanly restores nextPhase.stopRange (and recoils off wall if > 0)
        state.turret.fireCooldown = 0;
        let phaseEv: BossPhaseChangeEvent | undefined;
        for (let t = 0; t < 20 && !phaseEv; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
          phaseEv ??= evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
        }
        expect(phaseEv, `${c.label} must transition cleanly to phase ${c.phase + 1}`).toBeDefined();
        expect(boss.formIndex).toBe(c.phase + 1);
        expect(boss.stopRange).toBeCloseTo(c.nextPhaseStopRangeRoad * ROAD_TO_WORLD_SCALE, 4);
        if (c.nextPhaseStopRangeRoad > 0) {
          expect(
            boss.y,
            `${c.label} transitioning into standoff P${c.phase + 1} must recoil off defenseLineY`,
          ).toBeLessThan(DEFENSE_LINE_Y);
        }
      }
    });

    it('keeps ranged_barrage standoff phases (T10 Veilcaster P2, T20 Ashencrown P2) parked even when all finite escorts are exhausted, and stays deterministic across JSON round-trip', () => {
      for (const barrageCase of [
        { label: 'T10 Veilcaster P2', tide: 10 as const, stopRoad: 380, maxSummons: 3 },
        { label: 'T20 Ashencrown P2', tide: 20 as const, stopRoad: 340, maxSummons: 4 },
      ]) {
        const { state, boss } = setupBossPhaseState(barrageCase.tide, 2, 58250 + barrageCase.tide, 1);
        const expectedStop = barrageCase.stopRoad * ROAD_TO_WORLD_SCALE;
        const stopY = DEFENSE_LINE_Y - expectedStop;
        boss.y = stopY;
        boss.stopRange = expectedStop;
        boss.summonedInPhaseCount = barrageCase.maxSummons;
        state.ashers = [boss];

        for (let t = 0; t < 30; t += 1) {
          boss.pressureCooldownTicks = 9999;
          stepSim(state, IDLE_INPUT);
        }
        expect(
          boss.stopRange,
          `${barrageCase.label} ranged_barrage standoff must NOT clear stopRange`,
        ).toBeCloseTo(expectedStop, 4);
        expect(boss.y).toBeCloseTo(stopY, 4);
      }

      // Twin-run determinism + JSON round-trip check on T15 Breachfang P2 exhaustion advance
      const runTwin = (seed: number): string => {
        const { state, boss } = setupBossPhaseState(15, 2, seed, 1);
        boss.y = DEFENSE_LINE_Y - 320 * ROAD_TO_WORLD_SCALE;
        boss.summonedInPhaseCount = 5;
        state.ashers = [boss];
        for (let t = 0; t < 90; t += 1) {
          stepSim(state, IDLE_INPUT);
        }
        expect(boss.stopRange).toBe(0);
        expect(boss.y).toBeGreaterThan(DEFENSE_LINE_Y - 320 * ROAD_TO_WORLD_SCALE + 20);
        const h = hashSimState(state);
        const rt = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(rt)).toBe(h);
        return h;
      };
      expect(runTwin(58290)).toBe(runTwin(58290));
    });
  });
});
