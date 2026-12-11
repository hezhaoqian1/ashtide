import { describe, expect, it } from 'vitest';
import {
  ASHLINGS,
  FIELD_TUNINGS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGERS,
  TIDES,
  TURRETS,
  UPGRADE_CARDS,
  type TidebringerDef,
} from '../src/data/index.ts';
import {
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  createSimState,
  hashSimState,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  resolveTidebringerPhaseInterruptThresholdRatio,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type HitEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';
import { validateGameData, type GameDataBundle } from '../tools/balance/validate.ts';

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

function makeSoloBossTide(tideNumber: 10 | 20): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? tideNumber : tide,
    name: tideNumber === 20 ? 'R54 终烬单测潮' : 'R54 灰幕单测潮',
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

function makeAshencrownP2State(
  seed: number,
  turretDamage: number,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 2000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: makeSoloBossTide(20),
  });
  stepSim(state, IDLE_INPUT);
  const boss = findBoss(state);
  boss.x = TURRET_X;
  boss.y = 480;
  boss.entranceComplete = true;
  const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
  transitionTidebringerPhase(state, boss, def, def.phases[1]!, [], {
    findBestLateralX: (baseX) => baseX,
    minClearanceToAshers: () => 50,
  });
  state.ashers = [boss];
  boss.phaseTransitionTicks = 0;
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  boss.hp = 4000;
  return { state, boss };
}

function makeVeilcasterP3State(
  seed: number,
  turretDamage = 100,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 1000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: makeSoloBossTide(10),
  });
  stepSim(state, IDLE_INPUT);
  const boss = findBoss(state);
  boss.x = TURRET_X;
  boss.y = 480;
  boss.entranceComplete = true;
  const def = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  transitionTidebringerPhase(state, boss, def, def.phases[2]!, [], {
    findBestLateralX: (baseX) => baseX,
    minClearanceToAshers: () => 50,
  });
  state.ashers = [boss];
  boss.phaseTransitionTicks = 0;
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  boss.meleeAttackCooldownTicks = 9999;
  boss.hp = 365;
  return { state, boss };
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

describe('Commit #89A — R54 Cat-5 Boss Sim Fixes (R54-C5-1 & R54-C5-2)', () => {
  describe('R54-C5-1 [P1]: T20 Ashencrown P2 ranged_barrage residual-shield dead zone', () => {
    it('awards 3.5% (252 HP) bare-core overload backfire & counterplayBreak:true in live stepSim when full-threshold burst breaks a residual shield sliver (< minMeaningfulShield)', () => {
      const { state, boss } = makeAshencrownP2State(54001, 260);
      // maxHp = 7200, threshold = 216 (3%), minMeaningfulShield = max(10, 216 * 0.2) = 43.2
      // Residual shield sliver 20 < 43.2: player pays full damageThreshold (>= 216) to interrupt!
      boss.hp = 4000;
      boss.shield = 20;
      boss.pressureCooldownTicks = 1;

      stepSim(state, IDLE_INPUT);
      expect(boss.telegraphKind).toBe('ranged_barrage');

      let hitEv: HitEvent | undefined;
      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        hitEv ??= evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
        intrEv ??= evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        );
      }

      const expectedBackfireHp = Math.round(
        boss.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
      ); // 252
      expect(expectedBackfireHp).toBe(252);
      expect(hitEv).toBeDefined();
      expect(intrEv).toBeDefined();
      expect(boss.shield).toBe(0);
      expect(
        intrEv?.backfireShieldDamage,
        'residual sliver broken by direct hit has 0 shield backfire',
      ).toBeUndefined();
      expect(
        intrEv?.counterplayBreak,
        'residual-shield full-threshold interrupt must stamp bare-core counterplayBreak: true',
      ).toBe(true);
      expect(boss.hp).toBeCloseTo(4000 - (hitEv?.hpDamage ?? 0) - expectedBackfireHp, 4);
      expect(intrEv?.value).toBe(Math.round((hitEv?.damage ?? 0) + expectedBackfireHp));
    });

    it('closes the entire 0 < prevShield < minMeaningfulShield dead zone (single & multi-hit) while preserving meaningfulShieldBreak exclusion, NaN fail-closed, phase-gate floor, and non-Ashencrown guard', () => {
      // 1) Sweep residual slivers (1, 20, 43 < 43.2) -> ALL award 252 HP bare-core backfire
      for (const sliver of [0, 1, 20, 43]) {
        const { state, boss } = makeAshencrownP2State(54010 + sliver, 100);
        boss.hp = 4000;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, sliver, 220, evs)).toBe(true);
        const intrEv = evs[0] as BossAbilityEvent;
        expect(boss.hp, `prevShield=${sliver} must inflict 252 HP bare-core backfire`).toBe(
          4000 - 252,
        );
        expect(intrEv.counterplayBreak, `prevShield=${sliver} stamps counterplayBreak:true`).toBe(
          true,
        );
        expect(intrEv.value).toBe(220 + 252);
      }

      // 2) Multi-hit residual sliver (20 -> 10 on hit 1, 10 -> 0 on hit 2 reaching 220 total dmg, 20 < 43.2 shield dmg)
      {
        const { state, boss } = makeAshencrownP2State(54060, 100);
        boss.hp = 4000;
        boss.shield = 10;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs1: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 20, 10, evs1)).toBe(false);
        boss.shield = 0;
        const evs2: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 10, 210, evs2)).toBe(true);
        expect(boss.hp, 'multi-hit residual sliver (total shield=20 < 43.2) awards 252 HP').toBe(
          4000 - 252,
        );
        expect((evs2[0] as BossAbilityEvent).counterplayBreak).toBe(true);
      }

      // 3) Negative control: meaningfulShieldBreak (prevShield=44 >= 43.2, or prevShield=220, or multi-hit 100->20->0)
      //    MUST NOT double-dip bare-core HP backfire
      {
        const { state, boss } = makeAshencrownP2State(54061, 100);
        boss.hp = 4000;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs44: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 44, 44, evs44)).toBe(true);
        expect(boss.hp, 'meaningfulShieldBreak (44 >= 43.2) must NOT deal bare-core HP').toBe(4000);
        expect((evs44[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

        // Multi-hit meaningful shield: 100 -> 20 (80 shield dmg), then 20 -> 0 with 200 total dmg (100 >= 43.2)
        boss.hp = 4000;
        boss.shield = 20;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 100, 80, [])).toBe(false);
        boss.shield = 0;
        const evsMultiMeaningful: SimEvent[] = [];
        expect(
          maybeTriggerTidebringerChargeInterrupt(state, boss, 20, 200, evsMultiMeaningful),
        ).toBe(true);
        expect(
          boss.hp,
          'multi-hit meaningfulShieldBreak (100 >= 43.2) must NOT double-dip bare-core HP',
        ).toBe(4000);
        expect((evsMultiMeaningful[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
      }

      // 4) Fail-closed NaN / non-finite prevShield & asher.shield guards preserved
      {
        const { state, boss } = makeAshencrownP2State(54062, 100);
        boss.hp = 4000;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evNan: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, Number.NaN, 250, evNan)).toBe(
          true,
        );
        expect(boss.hp).toBe(4000);
        expect((evNan[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
      }

      // 5) Phase-gate floor (P2 -> P3 threshold 2376 -> floor 2377) still respected on residual-shield backfire
      {
        const { state, boss } = makeAshencrownP2State(54063, 100);
        const p3Threshold = Math.ceil(
          boss.maxHp * TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[2]!.hpThresholdRatio,
        ); // 2376
        boss.hp = p3Threshold + 51; // 2427 -> clamped to 2377 (actual=50)
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evFloor: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 20, 220, evFloor)).toBe(true);
        expect(boss.hp).toBe(p3Threshold + 1);
        expect((evFloor[0] as BossAbilityEvent).counterplayBreak).toBe(true);
        expect((evFloor[0] as BossAbilityEvent).value).toBe(220 + 50);
      }

      // 6) Non-Ashencrown (Veilcaster P3 with residual shield sliver 5 < 10) NEVER gets Ashencrown bare-core HP backfire
      {
        const { state, boss } = makeVeilcasterP3State(54064, 100);
        boss.hp = 365;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 35;
        boss.telegraphTotalTicks = 51;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evVeil: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 5, 60, evVeil)).toBe(true);
        expect(boss.hp, 'non-Ashencrown boss never takes bare-core HP backfire').toBe(365);
        expect((evVeil[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
      }
    });
  });

  describe('R54-C5-2 [P1]: T10 Veilcaster P3 near-wall ranged_barrage self-abort & explicit chargeInterrupt', () => {
    it('completes and fires every started ranged_barrage telegraph across the entire 2..29px near-defenseLineY approach band with 0 silent aborts and 0 melee double-dip', () => {
      const startOffsetsFromWall = [28, 15, 5, 2.1];
      const expectedTeleTicks = Math.round(0.85 * TICK_RATE); // 51

      for (const offset of startOffsetsFromWall) {
        const { state, boss } = makeVeilcasterP3State(54100 + Math.round(offset * 10), 100);
        boss.y = DEFENSE_LINE_Y - offset;
        boss.pressureCooldownTicks = 1;
        boss.meleeAttackCooldownTicks = 1; // armed so any illegal wall arrival mid-telegraph would double-dip melee!

        const hpStart = state.hp;
        const startEvs = stepSim(state, IDLE_INPUT);
        const teleEv = startEvs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'ranged_barrage' &&
            e.phase === 'telegraph',
        );
        expect(teleEv, `offset=${offset}px must initiate ranged_barrage telegraph`).toBeDefined();
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(boss.telegraphTicksLeft).toBe(expectedTeleTicks);

        let triggerEv: BossAbilityEvent | undefined;
        let barrageHitEv: TurretHitEvent | undefined;
        let meleeHitDuringTelegraph = false;

        for (let t = 0; t < expectedTeleTicks; t += 1) {
          const evs = stepSim(state, IDLE_INPUT);
          for (const ev of evs) {
            if (
              ev.type === 'boss_ability' &&
              ev.abilityKind === 'ranged_barrage' &&
              ev.phase === 'trigger'
            ) {
              triggerEv = ev;
            } else if (ev.type === 'turret_hit' && ev.targetId === boss.id) {
              if (ev.attackKind === 'barrage') {
                barrageHitEv = ev;
              } else if (ev.attackKind === 'melee') {
                meleeHitDuringTelegraph = true;
              }
            }
          }
          if (t < expectedTeleTicks - 1) {
            expect(
              boss.y,
              `offset=${offset}px tick=${t}: must brace before defenseLineY - 2 during telegraph`,
            ).toBeLessThan(DEFENSE_LINE_Y - 2);
          }
        }

        expect(
          meleeHitDuringTelegraph,
          `offset=${offset}px must not double-dip melee during barrage telegraph`,
        ).toBe(false);
        expect(
          triggerEv,
          `offset=${offset}px must emit ranged_barrage:trigger (never silently self-abort)`,
        ).toBeDefined();
        expect(triggerEv?.value).toBe(3);
        expect(barrageHitEv, `offset=${offset}px must deliver 3x3=9 barrage turret_hit`).toBeDefined();
        expect(barrageHitEv?.damage).toBe(9);
        expect(state.hp).toBe(hpStart - 9);
        expect(boss.telegraphKind).toBeNull();

        // After firing, Veilcaster P3 resumes advancing onto defenseLineY cleanly
        for (let t = 0; t < 20 && boss.y < DEFENSE_LINE_Y; t += 1) {
          stepSim(state, IDLE_INPUT);
        }
        expect(boss.y, `offset=${offset}px resumes advance to defenseLineY after barrage`).toBe(
          DEFENSE_LINE_Y,
        );
      }
    });

    it('declares explicit chargeInterrupt { damageThresholdRatio: 0.04, staggerSec: 0.75, pushbackRoadUnits: 65 } on Veilcaster P3 and passes validateGameData while rejecting non-interruptible pressures', () => {
      const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
      const p3 = veilDef.phases[2]!;
      expect(p3.chargeInterrupt).toEqual({
        damageThresholdRatio: 0.04,
        staggerSec: 0.75,
        pushbackRoadUnits: 65,
      });
      expect(resolveTidebringerPhaseInterruptThresholdRatio(p3)).toBeCloseTo(0.04, 6);

      // Full canonical bundle validates with 0 errors
      const validRes = validateGameData(cloneValidBundle() as GameDataBundle);
      expect(validRes.ok).toBe(true);
      expect(validRes.errors).toEqual([]);

      // Negative control: chargeInterrupt on escort_bulwark (Veilcaster P1) and heat_flare (Ironspine P2) MUST still be rejected
      const badEscortBundle = cloneValidBundle();
      badEscortBundle.tidebringers[1] = {
        ...badEscortBundle.tidebringers[1]!,
        phases: [
          {
            ...badEscortBundle.tidebringers[1]!.phases[0]!,
            chargeInterrupt: { damageThresholdRatio: 0.04, staggerSec: 0.75, pushbackRoadUnits: 65 },
          },
          badEscortBundle.tidebringers[1]!.phases[1]!,
          badEscortBundle.tidebringers[1]!.phases[2]!,
        ],
      };
      const badEscortRes = validateGameData(badEscortBundle as GameDataBundle);
      expect(badEscortRes.ok).toBe(false);
      expect(badEscortRes.errors.some((e) => e.includes('chargeInterrupt'))).toBe(true);

      const badHeatBundle = cloneValidBundle();
      badHeatBundle.tidebringers[0] = {
        ...badHeatBundle.tidebringers[0]!,
        phases: [
          badHeatBundle.tidebringers[0]!.phases[0]!,
          {
            ...badHeatBundle.tidebringers[0]!.phases[1]!,
            chargeInterrupt: { damageThresholdRatio: 0.04, staggerSec: 0.75, pushbackRoadUnits: 65 },
          },
          badHeatBundle.tidebringers[0]!.phases[2]!,
        ],
      };
      const badHeatRes = validateGameData(badHeatBundle as GameDataBundle);
      expect(badHeatRes.ok).toBe(false);
      expect(badHeatRes.errors.some((e) => e.includes('chargeInterrupt'))).toBe(true);
    });

    it('shoves Veilcaster P3 back 65 road units (48.75px) and staggers 0.75s (45 ticks) when interrupting its P3 barrage both unshielded and shielded, with bit-identical determinism', () => {
      const expectedPushPx = 65 * ROAD_TO_WORLD_SCALE; // 48.75
      const expectedStaggerTicks = Math.round(0.75 * TICK_RATE); // 45

      const runUnshieldedInterrupt = (seed: number) => {
        const { state, boss } = makeVeilcasterP3State(seed, 60);
        // Thin 8% shield already broken -> bare P3 pressing near defenseLineY!
        boss.shield = 0;
        boss.y = DEFENSE_LINE_Y - 12; // 808
        boss.pressureCooldownTicks = 1;
        stepSim(state, IDLE_INPUT);
        expect(boss.telegraphKind).toBe('ranged_barrage');

        const yBeforeInterrupt = boss.y;
        const hpBefore = state.hp;
        let intrEv: BossAbilityEvent | undefined;
        for (let t = 0; t < 15 && !intrEv; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          intrEv = evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'charge_interrupt' &&
              e.phase === 'trigger',
          );
        }

        expect(intrEv).toBeDefined();
        expect(state.hp, 'interrupted P3 barrage deals 0 hull damage').toBe(hpBefore);
        expect(boss.telegraphKind).toBeNull();
        // On interrupt tick, boss is shoved back 48.75px and staggered 45t (engine decrements stagger by 1 at end of tick or holds vy=0)
        expect(yBeforeInterrupt - boss.y).toBeCloseTo(expectedPushPx, 2);
        expect(boss.chargeInterruptStaggerTicks).toBeGreaterThanOrEqual(expectedStaggerTicks - 1);
        expect(boss.chargeInterruptStaggerTicks).toBeLessThanOrEqual(expectedStaggerTicks);

        // Confirm boss stays halted during stagger window and JSON round-trip preserves exact hash
        const yAfterPush = boss.y;
        stepSim(state, IDLE_INPUT);
        expect(boss.y).toBeCloseTo(yAfterPush, 5);
        const hash = hashSimState(state);
        const roundTrip = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(roundTrip)).toBe(hash);
        return hash;
      };

      const hashA = runUnshieldedInterrupt(54201);
      const hashB = runUnshieldedInterrupt(54201);
      expect(hashA).toBe(hashB);

      // Shielded Veilcaster P3 barrage interrupt: 64 raw dmg * (1 - 0.25 shieldDR) = 48 >= 46 threshold ->
      // grants 30% shield backfire + 45t stagger + 48.75px pushback!
      const { state: shState, boss: shBoss } = makeVeilcasterP3State(54202, 64);
      const fullShield = shBoss.maxShield; // round(1140 * 0.08) = 91
      shBoss.shield = fullShield;
      shBoss.y = DEFENSE_LINE_Y - 10;
      shBoss.pressureCooldownTicks = 1;
      stepSim(shState, IDLE_INPUT);
      expect(shBoss.telegraphKind).toBe('ranged_barrage');

      const yBeforeSh = shBoss.y;
      let shIntrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 15 && !shIntrEv; t += 1) {
        const evs = stepSim(shState, { aimX: shBoss.x, aimY: shBoss.y, holdFire: t === 0 });
        shIntrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        );
      }
      const expectedBackfireShield = Math.round(fullShield * 0.3); // 27
      expect(shIntrEv).toBeDefined();
      expect(shIntrEv?.backfireShieldDamage).toBe(expectedBackfireShield);
      expect(shBoss.shield).toBe(fullShield - 48 - expectedBackfireShield);
      expect(yBeforeSh - shBoss.y).toBeCloseTo(expectedPushPx, 2);
      expect(shBoss.chargeInterruptStaggerTicks).toBeGreaterThanOrEqual(expectedStaggerTicks - 1);
      expect(shBoss.chargeInterruptStaggerTicks).toBeLessThanOrEqual(expectedStaggerTicks);
    });
  });
});
