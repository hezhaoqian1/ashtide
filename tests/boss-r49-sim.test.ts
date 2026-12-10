import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/index.ts';
import {
  BARRAGE_CORE_EXPOSED_HARDNESS,
  BARRAGE_CORE_EXPOSED_SHIELD_DR,
  BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  DEFAULT_TURRET_SPEC,
  HIGHWAY_LANES,
  TURRET_X,
  createSimState,
  hashSimState,
  isTidebringerBarrageCoreExposed,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  notifyTidebringerKilled,
  resolveTidebringerPhaseInterruptThresholdRatio,
  stepSim,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 10,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    damage: 100,
    ...overrides,
  };
}

function makeSoloBossTide(tideNumber: 10 | 20): (tide: number) => TideConfig {
  return () => ({
    tide: tideNumber,
    name: tideNumber === 20 ? 'R49终烬校验潮' : 'R49灰幕校验潮',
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
  if (boss === undefined) {
    throw new Error('Expected boss asher in state');
  }
  return boss;
}

function setupAshencrownP2(
  seed: number,
  options: {
    readonly shield: number;
    readonly hardness: number;
    readonly damage?: number;
  },
): { state: SimState; boss: Asher } {
  const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 5000,
    turretSpec: makePrecisionTurret({ damage: options.damage ?? 100 }),
    tideProvider: makeSoloBossTide(20),
  });
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = findBoss(state);
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  boss.formIndex = 2;
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.x = TURRET_X;
  boss.y = 460;
  boss.hp = Math.round(boss.maxHp * 0.55);
  boss.maxShield = Math.round(boss.maxHp * p2.shieldGrantRatio);
  boss.shield = options.shield;
  boss.hardness = options.hardness;
  boss.baseHardness = p2.armorHardness;
  boss.shieldDamageReduction = p2.shieldDamageReduction;
  boss.chargeInterruptThresholdRatio = resolveTidebringerPhaseInterruptThresholdRatio(p2);
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  state.ashers = [boss];
  return { state, boss };
}

function setupVeilcasterBarragePhase(
  seed: number,
  formIndex: 2 | 3,
  shield: number,
): { state: SimState; boss: Asher; backfireShield: number; interruptThreshold: number } {
  const def = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  const phase = def.phases[formIndex - 1]!;
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 5000,
    turretSpec: makePrecisionTurret({ damage: 100 }),
    tideProvider: makeSoloBossTide(10),
  });
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = findBoss(state);
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  boss.formIndex = formIndex;
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.x = TURRET_X;
  boss.y = 460;
  boss.hp = Math.round(boss.maxHp * (formIndex === 2 ? 0.5 : 0.2));
  boss.maxShield = Math.round(boss.maxHp * phase.shieldGrantRatio);
  boss.shield = shield;
  boss.hardness = phase.armorHardness;
  boss.baseHardness = phase.armorHardness;
  boss.shieldDamageReduction = phase.shieldDamageReduction;
  boss.chargeInterruptThresholdRatio = resolveTidebringerPhaseInterruptThresholdRatio(phase);
  boss.telegraphKind = 'ranged_barrage';
  boss.telegraphTicksLeft = 40;
  boss.telegraphTotalTicks = 60;
  boss.telegraphDamageTaken = 0;
  boss.telegraphShieldDamageTaken = 0;
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  state.ashers = [boss];

  const backfireShield = Math.round(boss.maxShield * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO);
  const interruptThreshold = Math.max(
    1,
    Math.ceil(boss.maxHp * resolveTidebringerPhaseInterruptThresholdRatio(phase) - 1e-9),
  );
  return { state, boss, backfireShield, interruptThreshold };
}

describe('R49-Slim SIM P1 Fixes (C2-1 barrage core exposure shred preservation & C5-1 barrage interrupt shield-broken hook)', () => {
  describe('[R49-C2-1 · P1] T20 Ashencrown P2 ranged_barrage core exposure preserves player armor shred', () => {
    it('keeps shredded hardness (0.05) across every tick, fire, interrupt, and death when shield = 0', () => {
      const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;

      // 1A. Full telegraph cycle through natural barrage fire with shield = 0 and shredded hardness = 0.05
      {
        const { state, boss } = setupAshencrownP2(49101, { shield: 0, hardness: 0.05 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(isTidebringerBarrageCoreExposed(boss)).toBe(false);
        expect(boss.hardness, 'unshielded barrage start must keep shredded hardness 0.05').toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);

        let barrageFired = false;
        for (let t = 0; t < 100 && !barrageFired; t += 1) {
          const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          expect(
            boss.hardness,
            `tick ${t}: unshielded barrage must NEVER wipe shredded hardness 0.05`,
          ).toBeCloseTo(0.05, 6);
          expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
          barrageFired = evs.some(
            (e) => e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'trigger',
          );
        }
        expect(barrageFired).toBe(true);
        expect(boss.telegraphKind).toBeNull();
        expect(boss.hardness, 'post-fire unshielded barrage must preserve shredded hardness 0.05').toBeCloseTo(
          0.05,
          6,
        );
      }

      // 1B. Charge-interrupt while shield = 0 and shredded hardness = 0.05
      {
        const { state, boss } = setupAshencrownP2(49102, { shield: 0, hardness: 0.05, damage: 260 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(boss.hardness).toBeCloseTo(0.05, 6);

        const intrEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 0, 260, intrEvs)).toBe(true);
        expect(boss.telegraphKind).toBeNull();
        expect(boss.hardness, 'post-interrupt unshielded barrage must preserve shredded hardness 0.05').toBeCloseTo(
          0.05,
          6,
        );
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
      }

      // 1C. Death during unshielded ranged_barrage telegraph & shredded hardness = 0.12 edge case
      {
        const { state, boss } = setupAshencrownP2(49103, { shield: 0, hardness: BARRAGE_CORE_EXPOSED_HARDNESS });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(boss.hardness, 'unshielded barrage shredded to exact 0.12 must NOT reset to 0.38').toBeCloseTo(
          BARRAGE_CORE_EXPOSED_HARDNESS,
          6,
        );
        boss.hp = 0;
        notifyTidebringerKilled(state, boss);
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);
      }
    });

    it('never raises shredded hardness (0.05 -> 0.12) when shield > 0 and preserves 0.05 across fire, interrupt, and shield-break', () => {
      const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;

      // 2A. Shield > 0, shredded hardness = 0.05 -> stays 0.05 through entire telegraph + natural fire
      {
        const { state, boss } = setupAshencrownP2(49111, { shield: 720, hardness: 0.05 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(isTidebringerBarrageCoreExposed(boss)).toBe(true);
        expect(boss.hardness, 'core exposure must NEVER raise shredded hardness 0.05 -> 0.12').toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);

        let barrageFired = false;
        for (let t = 0; t < 100 && !barrageFired; t += 1) {
          const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          expect(boss.hardness).toBeCloseTo(0.05, 6);
          barrageFired = evs.some(
            (e) => e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'trigger',
          );
        }
        expect(barrageFired).toBe(true);
        expect(boss.hardness, 'post-fire exit must keep shredded hardness 0.05 (not 0.38)').toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction, 'post-fire exit must restore shieldDR 0.24').toBeCloseTo(
          p2.shieldDamageReduction,
          6,
        );
      }

      // 2B. Shield > 0, shredded hardness = 0.05 -> charge-interrupt restores shieldDR 0.24 while keeping hardness 0.05
      {
        const { state, boss } = setupAshencrownP2(49112, { shield: 720, hardness: 0.05 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);

        const intrEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 720, 300, intrEvs)).toBe(true);
        expect(boss.hardness).toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
      }

      // 2C. Shield = 5, shredded hardness = 0.05 -> mid-telegraph sub-threshold shield break restores shieldDR 0.24 & keeps hardness 0.05
      {
        const { state, boss } = setupAshencrownP2(49113, { shield: 5, hardness: 0.05, damage: 50 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);

        let hitObserved = false;
        for (let t = 0; t < 10 && !hitObserved; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
            hitObserved = true;
            expect(boss.shield).toBe(0);
            expect(boss.telegraphKind).toBe('ranged_barrage');
            expect(boss.hardness, 'mid-telegraph shield break must keep shredded hardness 0.05').toBeCloseTo(0.05, 6);
            expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
          }
        }
        expect(hitObserved).toBe(true);
        // Subsequent unshielded telegraph ticks continue preserving 0.05
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(0.05, 6);
      }

      // 2D. Shield > 0, shredded to exact BARRAGE_CORE_EXPOSED_HARDNESS (0.12) -> exits still at 0.12 (not 0.38!)
      {
        const { state, boss } = setupAshencrownP2(49114, {
          shield: 720,
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
        });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);

        const intrEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 720, 300, intrEvs)).toBe(true);
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
      }
    });

    it('exposes unshredded 0.38 -> 0.12 while shield > 0, preserves mid-telegraph shred (-0.08 -> 0.30) across exit/interrupt/shield-break, and clears delta on phase transition', () => {
      const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;
      const p3 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[2]!;

      // 3A. Unshredded 0.38 -> 0.12 -> mid-telegraph shred -0.08 (0.04) -> natural fire restores exact 0.30 & shieldDR 0.24
      {
        const { state, boss } = setupAshencrownP2(49121, { shield: 720, hardness: p2.armorHardness });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);

        // Apply -0.08 armor shred mid-telegraph
        boss.hardness = Number((boss.hardness - 0.08).toFixed(6)); // 0.04
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness, 'mid-telegraph tick must preserve newly shredded 0.04').toBeCloseTo(0.04, 6);

        let barrageFired = false;
        for (let t = 0; t < 100 && !barrageFired; t += 1) {
          const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          barrageFired = evs.some(
            (e) => e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'trigger',
          );
        }
        expect(barrageFired).toBe(true);
        expect(boss.hardness, 'natural exit must restore 0.04 + 0.26 = 0.30').toBeCloseTo(0.3, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
      }

      // 3B. Unshredded 0.38 -> 0.12 -> mid-telegraph shred -0.08 -> charge interrupt restores exact 0.30
      {
        const { state, boss } = setupAshencrownP2(49122, { shield: 720, hardness: p2.armorHardness });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);

        boss.hardness = Number((boss.hardness - 0.08).toFixed(6)); // 0.04
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(0.04, 6);

        const intrEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 720, 300, intrEvs)).toBe(true);
        expect(boss.hardness, 'interrupt exit must restore 0.04 + 0.26 = 0.30').toBeCloseTo(0.3, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
      }

      // 3C. Unshredded 0.38 -> 0.12 -> mid-telegraph shred -0.08 -> sub-threshold shield-break restores exact 0.30
      {
        const { state, boss } = setupAshencrownP2(49123, { shield: 5, hardness: p2.armorHardness, damage: 50 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);

        boss.hardness = Number((boss.hardness - 0.08).toFixed(6)); // 0.04
        let hitObserved = false;
        for (let t = 0; t < 10 && !hitObserved; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          if (evs.some((e) => e.type === 'hit' && e.targetId === boss.id)) {
            hitObserved = true;
            expect(boss.shield).toBe(0);
            expect(boss.hardness, 'mid-telegraph shield-break must restore 0.04 + 0.26 = 0.30').toBeCloseTo(0.3, 6);
            expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
          }
        }
        expect(hitObserved).toBe(true);
      }

      // 3D. Combined pre-telegraph shred (0.38 -> 0.20) + mid-telegraph shred (-0.05 -> 0.07) restores exact 0.15
      {
        const { state, boss } = setupAshencrownP2(49124, { shield: 720, hardness: 0.2 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);

        boss.hardness = Number((boss.hardness - 0.05).toFixed(6)); // 0.07
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(0.07, 6);

        const intrEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 720, 300, intrEvs)).toBe(true);
        expect(boss.hardness, 'combined pre+mid shred must restore 0.07 + 0.08 = 0.15').toBeCloseTo(0.15, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);
      }

      // 3E. Unshredded 0.38 with zero mid-telegraph shred still restores exact 0.38 & 0.24
      {
        const { state, boss } = setupAshencrownP2(49125, { shield: 720, hardness: p2.armorHardness });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);
        const intrEvs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 720, 300, intrEvs)).toBe(true);
        expect(boss.hardness).toBe(p2.armorHardness);
        expect(boss.shieldDamageReduction).toBe(p2.shieldDamageReduction);
      }

      // 3F. Phase transition P2 -> P3 during active core exposure cleanly clears exposure deltas & adopts P3 stats
      {
        const { state, boss } = setupAshencrownP2(49126, {
          shield: 100,
          hardness: p2.armorHardness,
          damage: 5000,
        });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(boss.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);

        for (let t = 0; t < 10 && boss.formIndex < 3; t += 1) {
          stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        }
        expect(boss.formIndex).toBe(3);
        expect(boss.hardness).toBe(p3.armorHardness);
        expect(boss.shieldDamageReduction).toBe(p3.shieldDamageReduction);
        expect(boss.barrageCoreExposureHardnessDelta).toBeUndefined();
        expect(boss.barrageCoreExposureShieldDrDelta).toBeUndefined();
      }
    });
  });

  describe('[R49-C5-1 · P1] ranged_barrage charge_interrupt backfire invokes onBossShieldBroken cleanly', () => {
    it('invokes onBossShieldBroken exactly once AFTER charge_interrupt for T10 Veilcaster P2 & P3 and T20 Ashencrown P2 when 30% backfire breaks remaining shield', () => {
      // 4A. T10 Veilcaster P2 & P3
      for (const formIndex of [2, 3] as const) {
        const { state, boss, backfireShield, interruptThreshold } = setupVeilcasterBarragePhase(
          49200 + formIndex,
          formIndex,
          backfireShieldSeed(formIndex),
        );
        // Set exact remaining shield equal to backfireShield (guaranteed break to 0)
        boss.shield = backfireShield;
        const events: SimEvent[] = [];
        let calls = 0;
        let snapshotInCallback: {
          shield: number;
          telegraphKind: Asher['telegraphKind'];
          staggerTicks: number;
          interruptEventAlreadyEmitted: boolean;
          emittedBackfireShieldDamage: number | undefined;
          sameState: boolean;
          sameBoss: boolean;
          sameEvents: boolean;
        } | null = null;

        const interrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          backfireShield + 40,
          interruptThreshold,
          events,
          undefined,
          (cbState, cbBoss, cbEvents) => {
            calls += 1;
            const intrEv = cbEvents.find(
              (e): e is BossAbilityEvent =>
                e.type === 'boss_ability' &&
                e.abilityKind === 'charge_interrupt' &&
                e.phase === 'trigger' &&
                e.targetId === cbBoss.id,
            );
            snapshotInCallback = {
              shield: cbBoss.shield,
              telegraphKind: cbBoss.telegraphKind,
              staggerTicks: cbBoss.chargeInterruptStaggerTicks ?? 0,
              interruptEventAlreadyEmitted: intrEv !== undefined,
              emittedBackfireShieldDamage: intrEv?.backfireShieldDamage,
              sameState: cbState === state,
              sameBoss: cbBoss === boss,
              sameEvents: cbEvents === events,
            };
          },
        );

        expect(interrupted, `Veilcaster P${formIndex} should interrupt`).toBe(true);
        expect(calls, `Veilcaster P${formIndex} must invoke onBossShieldBroken exactly once`).toBe(1);
        expect(snapshotInCallback).not.toBeNull();
        expect(snapshotInCallback!.shield).toBe(0);
        expect(snapshotInCallback!.telegraphKind).toBeNull();
        expect(snapshotInCallback!.staggerTicks).toBeGreaterThan(0);
        expect(snapshotInCallback!.interruptEventAlreadyEmitted).toBe(true);
        expect(snapshotInCallback!.emittedBackfireShieldDamage).toBe(backfireShield);
        expect(snapshotInCallback!.sameState).toBe(true);
        expect(snapshotInCallback!.sameBoss).toBe(true);
        expect(snapshotInCallback!.sameEvents).toBe(true);
      }

      // 4B. T20 Ashencrown P2 (with shredded hardness 0.05 preserved inside callback + shieldDR restored + pushback ordered before onBossShieldBroken!)
      {
        const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;
        const { state, boss } = setupAshencrownP2(49210, { shield: 150, hardness: 0.05 });
        const backfireShield = Math.round(boss.maxShield * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO); // 216
        expect(backfireShield).toBeGreaterThan(150);

        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.telegraphKind).toBe('ranged_barrage');
        expect(boss.hardness).toBeCloseTo(0.05, 6);
        expect(boss.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);

        boss.chargeInterruptPushbackPx = 45;
        const yBefore = boss.y;
        const callOrder: string[] = [];
        const events: SimEvent[] = [];
        let calls = 0;
        let seenHardness = -1;
        let seenShieldDr = -1;
        let seenY = -1;
        let seenInterruptEv: BossAbilityEvent | undefined;
        const interrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          250,
          260,
          events,
          () => {
            callOrder.push('onPushback');
          },
          (_cbState, cbBoss, cbEvents) => {
            calls += 1;
            callOrder.push('onBossShieldBroken');
            seenHardness = cbBoss.hardness;
            seenShieldDr = cbBoss.shieldDamageReduction ?? -1;
            seenY = cbBoss.y;
            seenInterruptEv = cbEvents.find(
              (e): e is BossAbilityEvent =>
                e.type === 'boss_ability' &&
                e.abilityKind === 'charge_interrupt' &&
                e.phase === 'trigger' &&
                e.targetId === cbBoss.id,
            );
          },
        );

        expect(interrupted).toBe(true);
        expect(boss.shield).toBe(0);
        expect(calls).toBe(1);
        expect(callOrder).toEqual(['onPushback', 'onBossShieldBroken']);
        expect(seenY).toBeLessThan(yBefore);
        expect(seenInterruptEv).toBeDefined();
        expect(seenInterruptEv?.backfireShieldDamage).toBe(150);
        expect(seenHardness).toBeCloseTo(0.05, 6);
        expect(seenShieldDr).toBeCloseTo(p2.shieldDamageReduction, 6);
      }
    });

    it('does NOT invoke onBossShieldBroken when shield survives backfire, was already 0, or telegraph is lunge_surge', () => {
      // 5A. Shield survives backfire (shield = backfireShield + 1)
      {
        const { state, boss, backfireShield, interruptThreshold } = setupVeilcasterBarragePhase(49221, 2, 1);
        boss.shield = backfireShield + 1;
        let calls = 0;
        const events: SimEvent[] = [];
        const interrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          backfireShield + 50,
          interruptThreshold,
          events,
          undefined,
          () => {
            calls += 1;
          },
        );
        expect(interrupted).toBe(true);
        expect(boss.shield).toBe(1);
        expect(calls, 'surviving shield must NOT invoke onBossShieldBroken').toBe(0);
      }

      // 5B. Shield was already 0 before backfire (direct hit already broke shield -> prevents double-fire)
      {
        const { state, boss, interruptThreshold } = setupVeilcasterBarragePhase(49222, 2, 0);
        let calls = 0;
        const events: SimEvent[] = [];
        const interrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          120,
          interruptThreshold,
          events,
          undefined,
          () => {
            calls += 1;
          },
        );
        expect(interrupted).toBe(true);
        expect(boss.shield).toBe(0);
        expect(calls, 'shield already broken by direct hit must NOT double-invoke onBossShieldBroken').toBe(0);
      }

      // 5C. T20 Ashencrown bare-core unshielded interrupt (shield = 0, prevShield = 0 -> HP backfire only)
      {
        const { state, boss } = setupAshencrownP2(49223, { shield: 0, hardness: 0.38 });
        boss.pressureCooldownTicks = 1;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        let calls = 0;
        const events: SimEvent[] = [];
        const interrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          0,
          260,
          events,
          undefined,
          () => {
            calls += 1;
          },
        );
        expect(interrupted).toBe(true);
        expect(calls, 'bare-core unshielded interrupt must NOT invoke onBossShieldBroken').toBe(0);
      }

      // 5D. lunge_surge interrupt (no shield backfire)
      {
        const { state, boss } = setupAshencrownP2(49224, { shield: 50, hardness: 0.4 });
        boss.formIndex = 3;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 30;
        boss.telegraphTotalTicks = 45;
        let calls = 0;
        const events: SimEvent[] = [];
        const interrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          boss,
          50,
          400,
          events,
          undefined,
          () => {
            calls += 1;
          },
        );
        expect(interrupted).toBe(true);
        expect(boss.shield).toBe(50);
        expect(calls, 'lunge_surge interrupt must NOT invoke onBossShieldBroken').toBe(0);
      }
    });
  });

  describe('Determinism & state hash sensitivity', () => {
    it('produces bit-identical tick-by-tick hashSimState across twin runs & mid-exposure JSON round-trip, and detects delta mutation', () => {
      const runScenario = (roundTripMidExposure: boolean) => {
        const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;
        let { state } = setupAshencrownP2(49301, { shield: 720, hardness: p2.armorHardness });
        findBoss(state).pressureCooldownTicks = 1;
        const hashes: string[] = [hashSimState(state)];
        let didRoundTrip = false;

        for (let t = 0; t < 110; t += 1) {
          const curBoss = findBoss(state);
          if (t === 10 && curBoss.telegraphKind === 'ranged_barrage') {
            // Mid-telegraph armor shred -0.08
            curBoss.hardness = Number((curBoss.hardness - 0.08).toFixed(6));
            if (roundTripMidExposure) {
              state = JSON.parse(JSON.stringify(state)) as SimState;
              didRoundTrip = true;
            }
          }
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          hashes.push(hashSimState(state));
        }
        return { state, hashes, didRoundTrip };
      };

      const twinA = runScenario(false);
      const twinB = runScenario(false);
      const twinRt = runScenario(true);

      expect(twinRt.didRoundTrip).toBe(true);
      expect(twinA.hashes).toEqual(twinB.hashes);
      expect(twinRt.hashes).toEqual(twinA.hashes);
      expect(findBoss(twinA.state).hardness).toBeCloseTo(0.3, 6);
      expect(findBoss(twinRt.state).hardness).toBeCloseTo(0.3, 6);

      // Hash sensitivity check: mutating barrageCoreExposureHardnessDelta / ShieldDrDelta changes hashSimState
      const { state: sensState, boss: sensBoss } = setupAshencrownP2(49302, {
        shield: 720,
        hardness: 0.38,
      });
      sensBoss.pressureCooldownTicks = 1;
      stepSim(sensState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const baseHash = hashSimState(sensState);
      const origHDelta = sensBoss.barrageCoreExposureHardnessDelta;
      expect(origHDelta).toBeCloseTo(0.26, 6);
      sensBoss.barrageCoreExposureHardnessDelta = 0.14;
      expect(hashSimState(sensState)).not.toBe(baseHash);
      sensBoss.barrageCoreExposureHardnessDelta = origHDelta;
      expect(hashSimState(sensState)).toBe(baseHash);

      const origDrDelta = sensBoss.barrageCoreExposureShieldDrDelta;
      expect(origDrDelta).toBeCloseTo(0.18, 6);
      sensBoss.barrageCoreExposureShieldDrDelta = 0.09;
      expect(hashSimState(sensState)).not.toBe(baseHash);
      sensBoss.barrageCoreExposureShieldDrDelta = origDrDelta;
      expect(hashSimState(sensState)).toBe(baseHash);
    });
  });
});

function backfireShieldSeed(formIndex: 2 | 3): number {
  return formIndex === 2 ? 100 : 80;
}
