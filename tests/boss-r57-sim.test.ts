import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BOSS_WARNING_LEAD_TICKS,
  TIDEBRINGER_BY_ID,
  getTidebringerWarningLeadTicks,
} from '../src/data/index.ts';
import {
  BOSS_FIXED_DT_MS,
  BossPresentationController,
  WARNING_LEAD_TICKS,
  getBossWarningLeadTicks,
  type BossPendingSpawnInput,
} from '../src/render/bossPresentation.ts';
import {
  ASHENCROWN_BUNDLE,
  BREACHFANG_BUNDLE,
  VEILCASTER_BUNDLE,
} from '../src/render/tidebringerRegistry.ts';
import {
  BOSS_WARNING_LEAD_TICKS,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  beginTide,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  makeWardenSpec,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type BossWarningEvent,
  type SimEvent,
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
    name: `R57 T${tideNumber} 单测潮`,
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

describe('Commit #89D — R57 Audit Sim & Presentation Fixes', () => {
  describe('R57-C5-1 [P1]: T10 Veilcaster P1 clears standoff after all 3 tether anchors are exhausted', () => {
    it('keeps stopRange=330 while periodic anchor remains or is alive, then clears stopRange=0 once all 3 anchors fall so Veilcaster marches to defenseLineY and deals melee damage', () => {
      const state = createSimState(57101, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 1000,
        turretSpec: makePrecisionTurret({ damage: 500 }),
        tideProvider: makeSoloBossTide(10),
      });

      stepSim(state, IDLE_INPUT);
      const boss = findBoss(state);
      const expectedP1StopRange = 440 * ROAD_TO_WORLD_SCALE; // 330
      const p1StopY = DEFENSE_LINE_Y - expectedP1StopRange; // 490

      // Complete entrance at stopY -> spawns 2 initial fissure-husk anchors
      boss.x = TURRET_X;
      boss.y = p1StopY;
      stepSim(state, IDLE_INPUT);
      expect(boss.entranceComplete).toBe(true);
      expect(boss.phase1SummonTriggered).toBe(true);
      expect(boss.summonedInPhaseCount).toBe(2);
      expect(boss.activeTetherCount).toBe(2);
      expect(boss.stopRange).toBeCloseTo(expectedP1StopRange, 4);

      // Eliminate the 2 initial anchors while 3rd periodic anchor has NOT yet spawned -> must KEEP standoff!
      state.ashers = [boss];
      stepSim(state, IDLE_INPUT);
      expect(boss.summonedInPhaseCount).toBe(2);
      expect(boss.activeTetherCount).toBe(0);
      expect(boss.stopRange).toBeCloseTo(expectedP1StopRange, 4);
      expect(boss.y).toBeCloseTo(p1StopY, 4);

      // Advance to the 3rd periodic anchor summon -> while 3rd anchor lives, must STILL keep standoff!
      boss.summonCooldownTicks = 1;
      stepSim(state, IDLE_INPUT);
      expect(boss.summonedInPhaseCount).toBe(3);
      expect(boss.activeTetherCount).toBe(1);
      expect(boss.stopRange).toBeCloseTo(expectedP1StopRange, 4);

      // Kill the 3rd (final) anchor cleanly via player shot -> exhausts all 3 anchors (3 >= 3 && activeTetherCount === 0)
      const thirdAnchor = state.ashers.find((a) => !a.isBoss && a.summonerBossId === boss.id)!;
      expect(thirdAnchor).toBeDefined();
      thirdAnchor.x = TURRET_X + 120;
      thirdAnchor.y = 420;
      thirdAnchor.speed = 0;
      thirdAnchor.vy = 0;
      thirdAnchor.shield = 0;
      thirdAnchor.hp = 10;
      thirdAnchor.splitCount = 0;
      thirdAnchor.splitIntoId = undefined;

      for (let t = 0; t < 15 && thirdAnchor.hp > 0; t += 1) {
        stepSim(state, { aimX: thirdAnchor.x, aimY: thirdAnchor.y, holdFire: t === 0 });
      }
      expect(thirdAnchor.hp).toBe(0);
      expect(boss.activeTetherCount).toBe(0);
      expect(boss.summonedInPhaseCount).toBe(3);

      // After the 18-tick tether-break stagger expires, Veilcaster P1 MUST clear stopRange=0 and march onto defenseLineY!
      const hpStart = state.hp;
      let meleeHit: TurretHitEvent | undefined;
      for (let t = 0; t < 1200 && !meleeHit; t += 1) {
        const evs = stepSim(state, IDLE_INPUT);
        meleeHit ??= evs.find(
          (e): e is TurretHitEvent =>
            e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
        );
      }

      expect(boss.stopRange, 'exhausted P1 Veilcaster must clear stopRange to 0').toBe(0);
      expect(boss.y, 'exhausted P1 Veilcaster must march to defenseLineY instead of stalling at y=490').toBe(
        DEFENSE_LINE_Y,
      );
      expect(meleeHit, 'exhausted P1 Veilcaster must threaten the defense line with melee').toBeDefined();
      expect(meleeHit?.damage).toBe(boss.contactDamage);
      expect(state.hp).toBeLessThan(hpStart);

      // Transitioning P1 -> P2 cleanly restores P2 stopRange=380*0.75=285 and recoils off defenseLineY (zero leak!)
      let p2Ev: BossPhaseChangeEvent | undefined;
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 20 && !p2Ev; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
        p2Ev ??= evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
      }
      expect(p2Ev).toBeDefined();
      expect(p2Ev?.toForm).toBe(2);
      expect(boss.formIndex).toBe(2);
      expect(boss.stopRange).toBeCloseTo(380 * ROAD_TO_WORLD_SCALE, 4);
      expect(boss.y).toBeLessThan(DEFENSE_LINE_Y);
    });

    it('remains bit-identically deterministic across twin runs and JSON round-trip when P1 standoff clears', () => {
      const runScenario = (seed: number): string => {
        const state = createSimState(seed, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 1000,
          turretSpec: makePrecisionTurret({ damage: 500 }),
          tideProvider: makeSoloBossTide(10),
        });
        stepSim(state, IDLE_INPUT);
        const boss = findBoss(state);
        boss.x = TURRET_X;
        boss.y = 490;
        stepSim(state, IDLE_INPUT);
        boss.summonedInPhaseCount = 3;
        state.ashers = [boss];
        for (let t = 0; t < 120; t += 1) {
          stepSim(state, IDLE_INPUT);
        }
        expect(boss.stopRange).toBe(0);
        expect(boss.y).toBeGreaterThan(520);
        const h = hashSimState(state);
        const rt = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(rt)).toBe(h);
        return h;
      };

      expect(runScenario(57102)).toBe(runScenario(57102));
    });
  });

  describe('R57-C5-2 [P1]: wall-parked stopRange:0 chargeInterrupt Bosses keep telegraphs & interrupt pushback alive', () => {
    const lungeCases: ReadonlyArray<{
      readonly label: string;
      readonly tide: 5 | 15 | 20;
      readonly phase: 1 | 3;
      readonly burstDamage: number;
      readonly expectedPushbackPx: number;
      readonly expectedStaggerTicks: number;
      readonly expectedPhaseKbResist: number;
    }> = [
      {
        label: 'T5 Ironspine P3',
        tide: 5,
        phase: 3,
        burstDamage: 60, // threshold = ceil(560 * 0.06) = 34
        expectedPushbackPx: 70 * ROAD_TO_WORLD_SCALE, // 52.5
        expectedStaggerTicks: Math.round(0.75 * TICK_RATE), // 45
        expectedPhaseKbResist: 0.75,
      },
      {
        label: 'T15 Breachfang P1',
        tide: 15,
        phase: 1,
        burstDamage: 200, // threshold = ceil(2100 * 0.06) = 126
        expectedPushbackPx: 105 * ROAD_TO_WORLD_SCALE, // 78.75
        expectedStaggerTicks: Math.round(0.9 * TICK_RATE), // 54
        expectedPhaseKbResist: 0.85,
      },
      {
        label: 'T15 Breachfang P3',
        tide: 15,
        phase: 3,
        burstDamage: 220, // threshold = ceil(2100 * 0.07) = 147
        expectedPushbackPx: 90 * ROAD_TO_WORLD_SCALE, // 67.5
        expectedStaggerTicks: Math.round(0.8 * TICK_RATE), // 48
        expectedPhaseKbResist: 0.86,
      },
      {
        label: 'T20 Ashencrown P3',
        tide: 20,
        phase: 3,
        burstDamage: 450, // threshold = ceil(7200 * 0.045) = 324
        expectedPushbackPx: 85 * ROAD_TO_WORLD_SCALE, // 63.75
        expectedStaggerTicks: Math.round(0.85 * TICK_RATE), // 51
        expectedPhaseKbResist: 0.92,
      },
    ];

    it('initiates lunge_surge at defenseLineY, allows chargeInterrupt pushback off the wall, and completes un-interrupted surge cleanly across T5 P3, T15 P1/P3, and T20 P3', () => {
      for (let i = 0; i < lungeCases.length; i += 1) {
        const c = lungeCases[i]!;
        // A. Interrupt at defenseLineY -> shoves Boss upward off the wall!
        const { state, boss } = setupBossPhaseState(c.tide, c.phase, 57200 + i * 2, c.burstDamage);
        // Give enough HP above next phase threshold so burst interrupts without phase-gating
        boss.hp = boss.maxHp;
        boss.y = DEFENSE_LINE_Y;
        boss.pressureCooldownTicks = 1;

        const startEvs = stepSim(state, IDLE_INPUT);
        const teleEv = startEvs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'telegraph',
        );
        expect(teleEv, `${c.label} parked at defenseLineY must start lunge_surge telegraph`).toBeDefined();
        expect(boss.telegraphKind).toBe('lunge_surge');
        expect(boss.vy).toBe(0);

        let intrEv: BossAbilityEvent | undefined;
        for (let t = 0; t < 15 && !intrEv; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          intrEv ??= evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'charge_interrupt' &&
              e.phase === 'trigger',
          );
        }

        expect(intrEv, `${c.label} wall lunge_surge must be interruptible`).toBeDefined();
        expect(boss.telegraphKind).toBeNull();
        expect(
          DEFENSE_LINE_Y - boss.y,
          `${c.label} must be pushed upward ${c.expectedPushbackPx}px off defenseLineY`,
        ).toBeCloseTo(c.expectedPushbackPx, 2);
        expect(boss.chargeInterruptStaggerTicks).toBeGreaterThanOrEqual(c.expectedStaggerTicks - 1);
        expect(boss.chargeInterruptStaggerTicks).toBeLessThanOrEqual(c.expectedStaggerTicks);

        // B. [R58-C5-1] Un-interrupted lunge_surge at defenseLineY holds melee during telegraph,
        //    then completes into a real wall-ram contact slam (surgeTicksLeft=0, phase kbResist, immediate melee hit)
        const { state: uState, boss: uBoss } = setupBossPhaseState(c.tide, c.phase, 57201 + i * 2, 1);
        uBoss.y = DEFENSE_LINE_Y;
        uBoss.pressureCooldownTicks = 1;
        uBoss.meleeAttackCooldownTicks = 1;
        const hpBeforeWallRam = uState.hp;
        const initWallEvs = stepSim(uState, IDLE_INPUT);
        expect(uBoss.telegraphKind).toBe('lunge_surge');
        expect(
          initWallEvs.some(
            (e) => e.type === 'turret_hit' && e.targetId === uBoss.id && e.attackKind === 'melee',
          ),
          `${c.label} must hold melee on wall lunge_surge initiate tick`,
        ).toBe(false);

        const teleTotal = uBoss.telegraphTotalTicks ?? 60;
        let triggerEv: BossAbilityEvent | undefined;
        let wallRamHit: TurretHitEvent | undefined;
        let meleeDuringTele = 0;
        for (let t = 0; t < teleTotal + 5 && !triggerEv; t += 1) {
          const evs = stepSim(uState, IDLE_INPUT);
          const trig = evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
          );
          const melee = evs.find(
            (e): e is TurretHitEvent =>
              e.type === 'turret_hit' && e.targetId === uBoss.id && e.attackKind === 'melee',
          );
          if (trig) {
            triggerEv = trig;
            wallRamHit = melee;
          } else if (melee) {
            meleeDuringTele += 1;
          }
        }
        expect(meleeDuringTele, `${c.label} must deal 0 melee hits while bracing in telegraph`).toBe(0);
        expect(triggerEv, `${c.label} un-interrupted wall lunge_surge must emit trigger`).toBeDefined();
        expect(wallRamHit, `${c.label} un-interrupted wall lunge_surge must deal real wall-ram hit`).toBeDefined();
        expect(wallRamHit?.damage).toBe(uBoss.contactDamage);
        expect(uState.hp).toBe(hpBeforeWallRam - uBoss.contactDamage);
        expect(uBoss.kbResist).toBeCloseTo(c.expectedPhaseKbResist, 4);
        expect(uBoss.surgeTicksLeft).toBe(0);
      }
    });

    it('keeps T10 Veilcaster P3 ranged_barrage telegraph, 4% interrupt + 65u wall pushback, and un-interrupted completion alive at defenseLineY while still withholding out-of-range fire', () => {
      const expectedPushPx = 65 * ROAD_TO_WORLD_SCALE; // 48.75
      const expectedStaggerTicks = Math.round(0.75 * TICK_RATE); // 45

      // A. Parked at defenseLineY: initiates barrage telegraph and allows 4% interrupt + 65u pushback off the wall!
      const { state, boss } = setupBossPhaseState(10, 3, 57250, 60);
      boss.hp = 365;
      boss.y = DEFENSE_LINE_Y;
      boss.pressureCooldownTicks = 1;

      const startEvs = stepSim(state, IDLE_INPUT);
      const teleEv = startEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'telegraph',
      );
      expect(teleEv, 'wall-parked Veilcaster P3 must initiate ranged_barrage telegraph').toBeDefined();
      expect(boss.telegraphKind).toBe('ranged_barrage');

      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 15 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv ??= evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        );
      }
      expect(intrEv, 'wall-parked Veilcaster P3 barrage must be interruptible at 4% threshold').toBeDefined();
      expect(DEFENSE_LINE_Y - boss.y).toBeCloseTo(expectedPushPx, 2);
      expect(boss.chargeInterruptStaggerTicks).toBeGreaterThanOrEqual(expectedStaggerTicks - 1);
      expect(boss.chargeInterruptStaggerTicks).toBeLessThanOrEqual(expectedStaggerTicks);

      // B. Un-interrupted barrage at defenseLineY completes and fires 3x3=9 barrage damage cleanly
      const { state: uState, boss: uBoss } = setupBossPhaseState(10, 3, 57251, 60);
      uBoss.hp = 365;
      uBoss.y = DEFENSE_LINE_Y;
      uBoss.pressureCooldownTicks = 1;
      const hpBefore = uState.hp;

      stepSim(uState, IDLE_INPUT);
      expect(uBoss.telegraphKind).toBe('ranged_barrage');

      let trigEv: BossAbilityEvent | undefined;
      let barrageHit: TurretHitEvent | undefined;
      for (let t = 0; t < 60 && !trigEv; t += 1) {
        uBoss.meleeAttackCooldownTicks = 9999;
        const evs = stepSim(uState, IDLE_INPUT);
        trigEv ??= evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'ranged_barrage' && e.phase === 'trigger',
        );
        barrageHit ??= evs.find(
          (e): e is TurretHitEvent =>
            e.type === 'turret_hit' && e.targetId === uBoss.id && e.attackKind === 'barrage',
        );
      }
      expect(trigEv).toBeDefined();
      expect(barrageHit?.damage).toBe(9);
      expect(uState.hp).toBe(hpBefore - 9);
      expect(uBoss.pressureCooldownTicks).toBe(Math.round(4.2 * TICK_RATE));

      // C. Negative control: out of range (y = 220, dist 600 > 450px) MUST still withhold barrage
      const { state: farState, boss: farBoss } = setupBossPhaseState(10, 3, 57252, 60);
      farBoss.y = 220;
      farBoss.speed = 0;
      farBoss.vy = 0;
      farBoss.pressureCooldownTicks = 1;
      stepSim(farState, IDLE_INPUT);
      expect(farBoss.telegraphKind).toBeNull();
    });

    it('[R2-P2] holds Veilcaster P3 wall melee off during ranged_barrage telegraph & trigger tick (zero same-tick double-dip) while firing melee between barrages and keeping 4% interrupt + 65u pushback alive', () => {
      const { state, boss } = setupBossPhaseState(10, 3, 57260, 60);
      boss.hp = 365;
      boss.y = DEFENSE_LINE_Y;
      boss.pressureCooldownTicks = 1;
      boss.meleeAttackCooldownTicks = 1;

      let meleeHits = 0;
      let barrageHits = 0;
      let barrageTriggers = 0;
      let meleeDuringTelegraph = 0;
      let sameTickDoubleDips = 0;

      // Run ~420 ticks (covers 1st full wall barrage, 4.2s inter-barrage melee window, and 2nd wall barrage initiation)
      for (let t = 0; t < 420; t += 1) {
        const wasTelegraphing = boss.telegraphKind === 'ranged_barrage';
        const evs = stepSim(state, IDLE_INPUT);
        let sawMelee = false;
        let sawBarrage = false;
        let sawBarrageTeleStart = false;
        for (const ev of evs) {
          if (ev.type === 'turret_hit' && ev.targetId === boss.id) {
            if (ev.attackKind === 'melee') {
              sawMelee = true;
              meleeHits += 1;
            } else if (ev.attackKind === 'barrage') {
              sawBarrage = true;
              barrageHits += 1;
            }
          } else if (
            ev.type === 'boss_ability' &&
            ev.targetId === boss.id &&
            ev.abilityKind === 'ranged_barrage'
          ) {
            if (ev.phase === 'telegraph') {
              sawBarrageTeleStart = true;
            } else if (ev.phase === 'trigger') {
              barrageTriggers += 1;
            }
          }
        }
        if (sawMelee && sawBarrage) {
          sameTickDoubleDips += 1;
        }
        if (sawMelee && (wasTelegraphing || sawBarrageTeleStart || boss.telegraphKind === 'ranged_barrage')) {
          meleeDuringTelegraph += 1;
        }
      }

      expect(sameTickDoubleDips, 'must NEVER emit melee + barrage on the same tick').toBe(0);
      expect(meleeDuringTelegraph, 'must NEVER emit melee while wall barrage telegraph is active').toBe(0);
      expect(barrageTriggers, 'wall Veilcaster P3 must still fire ranged_barrage').toBeGreaterThanOrEqual(1);
      expect(barrageHits).toBe(barrageTriggers);
      expect(meleeHits, 'wall Veilcaster P3 must resume melee strikes between barrages').toBeGreaterThanOrEqual(1);

      // Verify repeatable 4% chargeInterrupt + 65u pushback remains alive on the wall barrage cycle
      boss.y = DEFENSE_LINE_Y;
      boss.telegraphKind = null;
      boss.pressureCooldownTicks = 1;
      boss.meleeAttackCooldownTicks = 1;
      const startEvs = stepSim(state, IDLE_INPUT);
      expect(boss.telegraphKind).toBe('ranged_barrage');
      expect(
        startEvs.some(
          (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
        ),
      ).toBe(false);

      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 15 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv ??= evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        );
      }
      expect(intrEv).toBeDefined();
      expect(DEFENSE_LINE_Y - boss.y).toBeCloseTo(65 * ROAD_TO_WORLD_SCALE, 2);
    });
  });

  describe('R57-C1-1 [P2]: spawnRateMultiplier preserves Boss spawnAtTick & bossPresentation honors registry warningLeadTicks', () => {
    it('keeps Boss spawnAtTick and boss_warning leadTicks unchanged under spawnRateMultiplier > 1 while still scaling non-boss spawns across T5, T10, T15, and T20', () => {
      const cases: ReadonlyArray<{
        readonly tide: 5 | 10 | 15 | 20;
        readonly expectedBossTick: number;
        readonly expectedWarningLead: number;
        readonly mult: number;
      }> = [
        { tide: 5, expectedBossTick: 180, expectedWarningLead: BOSS_WARNING_LEAD_TICKS, mult: 2.0 },
        { tide: 10, expectedBossTick: 180, expectedWarningLead: BOSS_WARNING_LEAD_TICKS, mult: 2.5 },
        { tide: 15, expectedBossTick: 180, expectedWarningLead: BOSS_WARNING_LEAD_TICKS, mult: 3.0 },
        { tide: 20, expectedBossTick: 90, expectedWarningLead: 89, mult: 2.0 },
      ];

      for (const c of cases) {
        const baseState = createSimState(57300 + c.tide, {
          totalTides: 20,
          enableUpgrades: false,
          maxHp: 5000,
        });
        beginTide(baseState, c.tide, [], getDefaultTideConfig);
        const baseNonBossTicks = baseState.tideState.pendingSpawns
          .filter((p) => !p.spec.isBoss && p.spawnAtTick > 0)
          .map((p) => p.spawnAtTick);

        const rushState = createSimState(57300 + c.tide, {
          totalTides: 20,
          enableUpgrades: false,
          maxHp: 5000,
        });
        rushState.cardMods.spawnRateMultiplier = c.mult;
        const beginEvs: SimEvent[] = [];
        beginTide(rushState, c.tide, beginEvs, getDefaultTideConfig);

        const bossPending = rushState.tideState.pendingSpawns.find((p) => p.spec.isBoss);
        expect(bossPending, `T${c.tide} Boss pending spawn must exist`).toBeDefined();
        expect(
          bossPending?.spawnAtTick,
          `T${c.tide} Boss spawnAtTick must remain ${c.expectedBossTick} under spawnRateMultiplier=${c.mult}`,
        ).toBe(c.expectedBossTick);

        // Non-boss spawns MUST still be accelerated by spawnRateMultiplier
        const rushNonBossTicks = rushState.tideState.pendingSpawns
          .filter((p) => !p.spec.isBoss && p.spawnAtTick > 0)
          .map((p) => p.spawnAtTick);
        expect(baseNonBossTicks.length).toBeGreaterThan(0);
        expect(rushNonBossTicks[rushNonBossTicks.length - 1]!).toBeLessThan(
          baseNonBossTicks[baseNonBossTicks.length - 1]!,
        );

        // Stepping live sim verifies full un-compressed boss_warning leadTicks!
        let warnEv: BossWarningEvent | undefined;
        for (let t = 0; t <= c.expectedBossTick && !warnEv; t += 1) {
          const evs = stepSim(rushState, IDLE_INPUT);
          warnEv ??= evs.find((e): e is BossWarningEvent => e.type === 'boss_warning');
        }
        expect(warnEv, `T${c.tide} must emit boss_warning under spawnRateMultiplier=${c.mult}`).toBeDefined();
        expect(warnEv?.leadTicks).toBe(c.expectedWarningLead);
      }

      // Real card check: tide-blood-surge (spawnRateMultiplier: 1.08) preserves T20 spawnAtTick=90 (not 83!)
      const cardState = createSimState(57350, {
        totalTides: 20,
        enableUpgrades: false,
        maxHp: 5000,
      });
      expect(applyUpgradeCard(cardState, 'tide-blood-surge')).toBe(true);
      expect(cardState.cardMods.spawnRateMultiplier).toBeGreaterThan(1);
      beginTide(cardState, 20, [], getDefaultTideConfig);
      const t20Boss = cardState.tideState.pendingSpawns.find((p) => p.spec.isBoss);
      expect(t20Boss?.spawnAtTick).toBe(90);
    });

    it('honors SSOT warningLeadTicks in BossPresentationController (T5/T10/T15=120, T20=90, fallback=120)', () => {
      expect(DEFAULT_BOSS_WARNING_LEAD_TICKS).toBe(120);
      expect(ASHENCROWN_BUNDLE.warning.warningLeadTicks).toBe(90);
      expect(BREACHFANG_BUNDLE.warning.warningLeadTicks).toBe(120);
      expect(VEILCASTER_BUNDLE.warning.warningLeadTicks).toBe(120);
      expect(getTidebringerWarningLeadTicks('tidebringer-ironspine')).toBe(120);
      expect(getTidebringerWarningLeadTicks('tidebringer-veilcaster')).toBe(120);
      expect(getTidebringerWarningLeadTicks('tidebringer-breachfang')).toBe(120);
      expect(getTidebringerWarningLeadTicks('tidebringer-ashencrown')).toBe(90);

      // 1. T20 Ashencrown (warningLeadTicks = 90) at custom delayed spawnAtTick = 200:
      //    must stay silent at delta = 91 (tideTick = 109) and start cleanly at progress = 0 at delta = 90 (tideTick = 110)!
      const delayedAshenPending: readonly BossPendingSpawnInput[] = [
        {
          spawnAtTick: 200,
          laneX: 270,
          spec: { isBoss: true, name: '终烬执潮者', tidebringerId: 'tidebringer-ashencrown' },
        },
      ];
      const ctrl20 = new BossPresentationController();
      const tooEarly20 = ctrl20.update(
        { tide: 20, tideTick: 109, pendingSpawns: delayedAshenPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(
        tooEarly20.warning.warningActive,
        'Ashencrown warningLeadTicks=90 must not activate 91 ticks before spawn',
      ).toBe(false);

      const start20 = ctrl20.update(
        { tide: 20, tideTick: 110, pendingSpawns: delayedAshenPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(start20.warning.warningActive).toBe(true);
      expect(start20.warning.ticksUntilSpawn).toBe(90);
      expect(start20.warning.warningProgress).toBeCloseTo(0, 6);

      const mid20 = ctrl20.update(
        { tide: 20, tideTick: 155, pendingSpawns: delayedAshenPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(mid20.warning.warningProgress).toBeCloseTo(0.5, 6);

      // 2. Canonical T20 Ashencrown (spawnAtTick = 90): starts at progress = 0 on tick 0
      const canonicalT20Pending: readonly BossPendingSpawnInput[] = [
        {
          spawnAtTick: 90,
          laneX: 270,
          spec: { isBoss: true, name: '终烬执潮者', tidebringerId: 'tidebringer-ashencrown' },
        },
      ];
      const ctrlCanon20 = new BossPresentationController();
      const tick0 = ctrlCanon20.update(
        { tide: 20, tideTick: 0, pendingSpawns: canonicalT20Pending, activeBoss: null },
        0,
      );
      expect(tick0.warning.warningActive).toBe(true);
      expect(tick0.warning.ticksUntilSpawn).toBe(90);
      expect(tick0.warning.warningProgress).toBeCloseTo(0, 6);

      // 3. T15 Breachfang (SSOT warningLeadTicks = 120) at spawnAtTick = 180:
      //    silent at delta = 121 (tideTick = 59), active at delta = 120 (tideTick = 60) with progress = 0!
      const breachPending: readonly BossPendingSpawnInput[] = [
        {
          spawnAtTick: 180,
          laneX: 270,
          spec: { isBoss: true, name: '蚀壁冲潮者', tidebringerId: 'tidebringer-breachfang' },
        },
      ];
      const ctrl15 = new BossPresentationController();
      const tooEarly15 = ctrl15.update(
        { tide: 15, tideTick: 59, pendingSpawns: breachPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(tooEarly15.warning.warningActive).toBe(false);

      const start15 = ctrl15.update(
        { tide: 15, tideTick: 60, pendingSpawns: breachPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(
        start15.warning.warningActive,
        'Breachfang SSOT warningLeadTicks=120 must activate 120 ticks before spawn',
      ).toBe(true);
      expect(start15.warning.ticksUntilSpawn).toBe(120);
      expect(start15.warning.warningProgress).toBeCloseTo(0, 6);

      const next15 = ctrl15.update(
        { tide: 15, tideTick: 61, pendingSpawns: breachPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(next15.warning.warningProgress).toBeCloseTo(1 / 120, 6);

      // 4. Generic Boss (tidebringerId: undefined) falls back cleanly to WARNING_LEAD_TICKS = 120
      const genericPending: readonly BossPendingSpawnInput[] = [
        {
          spawnAtTick: 200,
          laneX: 270,
          spec: { isBoss: true, name: '焦铁执潮者' },
        },
      ];
      const ctrlGen = new BossPresentationController();
      expect(
        ctrlGen.update(
          { tide: 20, tideTick: 200 - WARNING_LEAD_TICKS - 1, pendingSpawns: genericPending, activeBoss: null },
          BOSS_FIXED_DT_MS,
        ).warning.warningActive,
      ).toBe(false);
      const genStart = ctrlGen.update(
        { tide: 20, tideTick: 200 - WARNING_LEAD_TICKS, pendingSpawns: genericPending, activeBoss: null },
        BOSS_FIXED_DT_MS,
      );
      expect(genStart.warning.warningActive).toBe(true);
      expect(genStart.warning.ticksUntilSpawn).toBe(WARNING_LEAD_TICKS);
      expect(genStart.warning.warningProgress).toBeCloseTo(0, 6);
    });

    it('[R2-P1] safely handles prototype-chain keys and unknown tidebringerId with fallback 120 and zero NaN poisoning', () => {
      const hostileIds = [
        'toString',
        'constructor',
        'valueOf',
        'hasOwnProperty',
        '__proto__',
        'custom-boss',
        '',
        undefined,
      ] as const;

      for (const badId of hostileIds) {
        expect(getTidebringerWarningLeadTicks(badId)).toBe(DEFAULT_BOSS_WARNING_LEAD_TICKS);
        expect(getBossWarningLeadTicks(badId, 20)).toBe(DEFAULT_BOSS_WARNING_LEAD_TICKS);
        expect(getBossWarningLeadTicks(badId, 15)).toBe(DEFAULT_BOSS_WARNING_LEAD_TICKS);

        const ctrl = new BossPresentationController();
        const pending: readonly BossPendingSpawnInput[] = [
          {
            spawnAtTick: 200,
            laneX: 270,
            spec: { isBoss: true, name: '未知执潮者', tidebringerId: badId },
          },
        ];

        // Delta = 121 -> silent
        const early = ctrl.update(
          { tide: 20, tideTick: 79, pendingSpawns: pending, activeBoss: null },
          BOSS_FIXED_DT_MS,
        );
        expect(early.warning.warningActive).toBe(false);
        expect(Array.isArray(early.bar.notches)).toBe(true);
        expect(early.bar.profile).toBeDefined();

        // Delta = 120 -> activates cleanly with finite outputs and zero NaN
        const start = ctrl.update(
          { tide: 20, tideTick: 80, pendingSpawns: pending, activeBoss: null },
          BOSS_FIXED_DT_MS,
        );
        expect(start.warning.warningActive).toBe(true);
        expect(start.warning.ticksUntilSpawn).toBe(120);
        expect(start.warning.warningProgress).toBeCloseTo(0, 6);
        expect(Number.isFinite(start.warning.warningProgress)).toBe(true);
        expect(Number.isFinite(start.warning.warningIntensity)).toBe(true);
        expect(Number.isFinite(start.warning.edgePulseAlpha)).toBe(true);
        expect(Number.isFinite(start.warning.bannerAlpha)).toBe(true);
        expect(Number.isFinite(start.warning.bannerSlideOffsetY)).toBe(true);
        expect(Number.isFinite(start.warning.corridorAlpha)).toBe(true);
        expect(Array.isArray(start.bar.notches)).toBe(true);
        expect(start.bar.profile).toBeDefined();

        // Midpoint delta = 60 -> progress = 0.5
        const mid = ctrl.update(
          { tide: 20, tideTick: 140, pendingSpawns: pending, activeBoss: null },
          BOSS_FIXED_DT_MS,
        );
        expect(mid.warning.warningActive).toBe(true);
        expect(mid.warning.warningProgress).toBeCloseTo(0.5, 6);
        expect(Number.isFinite(mid.warning.warningIntensity)).toBe(true);
        expect(Number.isFinite(mid.warning.corridorAlpha)).toBe(true);
      }
    });

    it('[R2-P1] maintains exact tick-for-tick Sim + Render warning lockstep across T5(120), T10(120), T15(120), canonical T20(90), and delayed T20(spawnAtTick=150 -> tideTick=60/delta=90)', () => {
      const lockstepCases: ReadonlyArray<{
        readonly label: string;
        readonly tide: 5 | 10 | 15 | 20;
        readonly customSpawnAtTick?: number;
        readonly expectedFirstActiveTideTick: number;
        readonly expectedFirstDelta: number;
      }> = [
        { label: 'Canonical T5 (120)', tide: 5, expectedFirstActiveTideTick: 60, expectedFirstDelta: 120 },
        { label: 'Canonical T10 (120)', tide: 10, expectedFirstActiveTideTick: 60, expectedFirstDelta: 120 },
        { label: 'Canonical T15 (120)', tide: 15, expectedFirstActiveTideTick: 60, expectedFirstDelta: 120 },
        { label: 'Canonical T20 (90)', tide: 20, expectedFirstActiveTideTick: 1, expectedFirstDelta: 89 },
        {
          label: 'Delayed T20 (spawnAtTick=150, lead=90)',
          tide: 20,
          customSpawnAtTick: 150,
          expectedFirstActiveTideTick: 60,
          expectedFirstDelta: 90,
        },
      ];

      for (const c of lockstepCases) {
        const state = createSimState(57400 + c.tide + (c.customSpawnAtTick ?? 0), {
          totalTides: 20,
          enableUpgrades: false,
          maxHp: 5000,
          tideProvider:
            c.customSpawnAtTick !== undefined
              ? (tide) => ({
                  tide,
                  name: `Delayed T${c.tide}`,
                  isBossTide: true,
                  intermissionTicks: 0,
                  groups: [
                    {
                      spec: makeWardenSpec(c.tide),
                      count: 1,
                      spawnIntervalTicks: 1,
                      startDelayTicks: c.customSpawnAtTick!,
                      laneX: [HIGHWAY_LANES[2]!],
                    },
                  ],
                })
              : undefined,
        });
        beginTide(
          state,
          c.tide,
          [],
          c.customSpawnAtTick !== undefined
            ? (tide) => ({
                tide,
                name: `Delayed T${c.tide}`,
                isBossTide: true,
                intermissionTicks: 0,
                groups: [
                  {
                    spec: makeWardenSpec(c.tide),
                    count: 1,
                    spawnIntervalTicks: 1,
                    startDelayTicks: c.customSpawnAtTick!,
                    laneX: [HIGHWAY_LANES[2]!],
                  },
                ],
              })
            : getDefaultTideConfig,
        );

        const bossSpawnAt = state.tideState.pendingSpawns.find((p) => p.spec.isBoss)!.spawnAtTick;
        const ctrl = new BossPresentationController();
        let firstSimActiveTick = -1;
        let firstRenderActiveTick = -1;
        let simWarningEvents = 0;
        let renderHornTriggers = 0;
        let firstSimEventLead = -1;

        for (let step = 1; step < bossSpawnAt; step += 1) {
          const evs = stepSim(state, IDLE_INPUT);
          const warnEv = evs.find((e): e is BossWarningEvent => e.type === 'boss_warning');
          if (warnEv) {
            simWarningEvents += 1;
            if (firstSimEventLead < 0) {
              firstSimEventLead = warnEv.leadTicks;
            }
          }

          const pres = ctrl.update(
            {
              tide: state.tide,
              tideTick: state.tideState.tideTick,
              pendingSpawns: state.tideState.pendingSpawns,
              activeBoss: null,
            },
            BOSS_FIXED_DT_MS,
          );
          if (pres.warning.justTriggeredWarningHorn) {
            renderHornTriggers += 1;
          }

          const simActive =
            state.tideState.bossWarningEmitted || state.tideState.bossWarningTicksLeft > 0;
          const renderActive = pres.warning.warningActive;

          // Zero phantom parting / zero desync on EVERY single pre-arrival tick!
          expect(
            renderActive,
            `${c.label} tideTick=${state.tideState.tideTick} simActive=${simActive} must match renderActive=${renderActive}`,
          ).toBe(simActive);

          if (simActive) {
            expect(pres.warning.ticksUntilSpawn).toBe(state.tideState.bossWarningTicksLeft);
            if (firstSimActiveTick < 0) {
              firstSimActiveTick = state.tideState.tideTick;
            }
            if (firstRenderActiveTick < 0) {
              firstRenderActiveTick = state.tideState.tideTick;
            }
          }
        }

        expect(firstSimActiveTick, `${c.label} first sim active tideTick`).toBe(
          c.expectedFirstActiveTideTick,
        );
        expect(firstRenderActiveTick, `${c.label} first render active tideTick`).toBe(
          c.expectedFirstActiveTideTick,
        );
        expect(firstSimEventLead, `${c.label} emitted boss_warning leadTicks`).toBe(
          c.expectedFirstDelta,
        );
        expect(simWarningEvents, `${c.label} single sim boss_warning event`).toBe(1);
        expect(renderHornTriggers, `${c.label} single render horn trigger (0 duplicates)`).toBe(1);
      }
    });

    it('keeps mixed-lead multi-boss tides ([Ashencrown@180, Ironspine@200] and twin @180) in strict Sim+Render lockstep with zero phantom parting or duplicate horn', () => {
      // Staggered mixed-lead: Ashencrown (lead=90) at tick 180 ahead of Ironspine (lead=120) at tick 200
      const staggeredProvider = (tide: number) => ({
        tide,
        name: 'Mixed-Lead Multi-Boss Staggered',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(20),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 180,
            laneX: [HIGHWAY_LANES[2]!],
          },
          {
            spec: makeWardenSpec(5),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 200,
            laneX: [HIGHWAY_LANES[1]!],
          },
        ],
      });

      const state = createSimState(57491, {
        totalTides: 20,
        enableUpgrades: false,
        maxHp: 5000,
        tideProvider: staggeredProvider,
      });
      beginTide(state, 20, [], staggeredProvider);

      const ctrl = new BossPresentationController();
      let renderHornTriggers = 0;

      for (let step = 1; step <= 199; step += 1) {
        stepSim(state, IDLE_INPUT);
        const pres = ctrl.update(
          {
            tide: state.tide,
            tideTick: state.tideState.tideTick,
            pendingSpawns: state.tideState.pendingSpawns,
            activeBoss: null,
          },
          BOSS_FIXED_DT_MS,
        );
        if (pres.warning.justTriggeredWarningHorn) {
          renderHornTriggers += 1;
        }
        const simActive =
          state.tideState.bossWarningEmitted || state.tideState.bossWarningTicksLeft > 0;
        const renderActive = pres.warning.warningActive;

        // Ticks 80..89 must stay silent in BOTH sim & render (no Ironspine@200 hijack before Ashencrown@180)
        expect(
          renderActive,
          `staggered mixed-lead tideTick=${state.tideState.tideTick} simActive=${simActive} must match renderActive=${renderActive}`,
        ).toBe(simActive);
        if (state.tideState.tideTick < 90) {
          expect(renderActive).toBe(false);
        }
      }
      // Exactly 2 horns: Ashencrown@180 (at tick 90) + Ironspine@200 (at tick 180) — never 3!
      expect(renderHornTriggers).toBe(2);

      // Twin simultaneous mixed-lead: [Ashencrown@180, Ironspine@180]
      const twinProvider = (tide: number) => ({
        tide,
        name: 'Mixed-Lead Multi-Boss Twin',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(20),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 180,
            laneX: [HIGHWAY_LANES[2]!],
          },
          {
            spec: makeWardenSpec(5),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 180,
            laneX: [HIGHWAY_LANES[1]!],
          },
        ],
      });

      const twinState = createSimState(57492, {
        totalTides: 20,
        enableUpgrades: false,
        maxHp: 5000,
        tideProvider: twinProvider,
      });
      beginTide(twinState, 20, [], twinProvider);

      const twinCtrl = new BossPresentationController();
      let twinHorns = 0;
      for (let step = 1; step < 180; step += 1) {
        stepSim(twinState, IDLE_INPUT);
        const pres = twinCtrl.update(
          {
            tide: twinState.tide,
            tideTick: twinState.tideState.tideTick,
            pendingSpawns: twinState.tideState.pendingSpawns,
            activeBoss: null,
          },
          BOSS_FIXED_DT_MS,
        );
        if (pres.warning.justTriggeredWarningHorn) {
          twinHorns += 1;
        }
        const simActive =
          twinState.tideState.bossWarningEmitted || twinState.tideState.bossWarningTicksLeft > 0;
        expect(
          pres.warning.warningActive,
          `twin mixed-lead tideTick=${twinState.tideState.tideTick}`,
        ).toBe(simActive);
      }
      expect(twinHorns).toBe(1);
    });
  });
});
