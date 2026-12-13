import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/index.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  TICK_RATE,
  TURRET_X,
  createSimState,
  hashSimState,
  makeWardenSpec,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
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

function makeSoloBossTide(tideNumber: 5 | 15 | 20): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? tideNumber : tide,
    name: `R59 T${tideNumber} 单测潮`,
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
  tideNumber: 5 | 15 | 20,
  phaseIndex: 1 | 3,
  seed: number,
  turretOverrides: Partial<TurretSpec> = {},
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 2000,
    turretSpec: makePrecisionTurret({ damage: 1, ...turretOverrides }),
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
  boss.meleeAttackCooldownTicks = 0;
  boss.shield = 0;
  return { state, boss };
}

interface LungeBossCase {
  readonly label: string;
  readonly tide: 5 | 15 | 20;
  readonly phase: 1 | 3;
  readonly expectedPhaseKbResist: number;
  readonly expectedSurgeKbResist: number;
  readonly expectedSpeedMultiplier: number;
  readonly expectedDurationTicks: number;
  readonly expectedIntervalTicks: number;
}

const LUNGE_BOSS_CASES: readonly LungeBossCase[] = [
  {
    label: 'T5 Ironspine P3',
    tide: 5,
    phase: 3,
    expectedPhaseKbResist: 0.75,
    expectedSurgeKbResist: 0.95,
    expectedSpeedMultiplier: 2.2,
    expectedDurationTicks: Math.round(1.1 * TICK_RATE), // 66
    expectedIntervalTicks: Math.round(4.5 * TICK_RATE), // 270
  },
  {
    label: 'T15 Breachfang P1',
    tide: 15,
    phase: 1,
    expectedPhaseKbResist: 0.85,
    expectedSurgeKbResist: 0.94,
    expectedSpeedMultiplier: 2.2,
    expectedDurationTicks: Math.round(0.9 * TICK_RATE), // 54
    expectedIntervalTicks: Math.round(5.2 * TICK_RATE), // 312
  },
  {
    label: 'T15 Breachfang P3',
    tide: 15,
    phase: 3,
    expectedPhaseKbResist: 0.86,
    expectedSurgeKbResist: 0.96,
    expectedSpeedMultiplier: 2.25,
    expectedDurationTicks: Math.round(0.9 * TICK_RATE), // 54
    expectedIntervalTicks: Math.round(4.4 * TICK_RATE), // 264
  },
  {
    label: 'T20 Ashencrown P3',
    tide: 20,
    phase: 3,
    expectedPhaseKbResist: 0.92,
    expectedSurgeKbResist: 0.96,
    expectedSpeedMultiplier: 3.0,
    expectedDurationTicks: Math.round(1.0 * TICK_RATE), // 60
    expectedIntervalTicks: Math.round(6.2 * TICK_RATE), // 372
  },
];

describe('Commit #89H R2 — R59-C2-1 [P1]: Same-Tick Mid-Surge Wall Arrival State & Double-Hit Elimination', () => {
  it('(a) mid-surge first arrival (y = defenseLineY - 8, cd = 0) clears surge/kbResist/pressureCd on arrival Tick T itself with EXACTLY ONE turret_hit', () => {
    for (let i = 0; i < LUNGE_BOSS_CASES.length; i += 1) {
      const c = LUNGE_BOSS_CASES[i]!;
      const { state, boss } = setupBossPhaseState(c.tide, c.phase, 59100 + i);
      boss.y = DEFENSE_LINE_Y - 8;
      boss.pressureCooldownTicks = 1;
      boss.meleeAttackCooldownTicks = 0;
      const hpStart = state.hp;
      const fullInterval = boss.meleeAttackIntervalTicks ?? 120;

      let triggerTick = -1;
      let arrivalTick = -1;
      const meleeHits: TurretHitEvent[] = [];

      for (let t = 0; t < 160 && arrivalTick < 0; t += 1) {
        const evs = stepSim(state, IDLE_INPUT);
        const trig = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
        );
        if (trig) {
          triggerTick = trig.tick;
        }
        for (const ev of evs) {
          if (ev.type === 'turret_hit' && ev.targetId === boss.id && ev.attackKind === 'melee') {
            meleeHits.push(ev);
          }
        }
        if (triggerTick > 0 && boss.y >= DEFENSE_LINE_Y) {
          arrivalTick = state.tick;
        }
      }

      // Zero-tick desync: ALL surge state must be clean at the END of arrival Tick T itself!
      expect(triggerTick, `${c.label} must trigger lunge_surge`).toBeGreaterThan(0);
      expect(arrivalTick, `${c.label} must arrive at defenseLineY mid-surge`).toBeGreaterThan(
        triggerTick,
      );
      expect(
        boss.surgeTicksLeft,
        `${c.label} must clear surgeTicksLeft=0 on arrival Tick T itself`,
      ).toBe(0);
      expect(
        boss.kbResist,
        `${c.label} must restore phase.knockbackResist on arrival Tick T itself`,
      ).toBeCloseTo(c.expectedPhaseKbResist, 6);
      expect(
        boss.pressureCooldownTicks,
        `${c.label} must reset pressureCooldownTicks on arrival Tick T itself`,
      ).toBe(c.expectedIntervalTicks);
      expect(boss.y).toBe(DEFENSE_LINE_Y);
      expect(boss.vy).toBe(0);
      expect(
        meleeHits.length,
        `${c.label} must deal exactly 1 contact hit on arrival Tick T`,
      ).toBe(1);
      expect(boss.meleeAttackCooldownTicks).toBe(fullInterval);
      expect(state.hp).toBe(hpStart - boss.contactDamage);

      // Next 10 ticks: ZERO extra melee hits, pressureCooldownTicks counts down cleanly
      for (let t = 0; t < 10; t += 1) {
        const evs = stepSim(state, IDLE_INPUT);
        for (const ev of evs) {
          if (ev.type === 'turret_hit' && ev.targetId === boss.id && ev.attackKind === 'melee') {
            meleeHits.push(ev);
          }
        }
      }
      expect(meleeHits.length, `${c.label} must still have exactly 1 hit over next 10 ticks`).toBe(
        1,
      );
      expect(boss.surgeTicksLeft).toBe(0);
      expect(boss.kbResist).toBeCloseTo(c.expectedPhaseKbResist, 6);
      expect(boss.pressureCooldownTicks).toBe(c.expectedIntervalTicks - 10);
    }
  });

  it('(b) mid-surge pushed-back arrival (y = defenseLineY - 8, cd = 80) fires immediate wall-ram slam on arrival Tick T itself (zero 1-tick stall)', () => {
    for (let i = 0; i < LUNGE_BOSS_CASES.length; i += 1) {
      const c = LUNGE_BOSS_CASES[i]!;
      const { state, boss } = setupBossPhaseState(c.tide, c.phase, 59200 + i);
      boss.y = DEFENSE_LINE_Y - 8;
      boss.surgeTicksLeft = 45;
      boss.kbResist = c.expectedSurgeKbResist;
      boss.pressureCooldownTicks = 0;
      boss.meleeAttackCooldownTicks = 80;
      const hpStart = state.hp;
      const fullInterval = boss.meleeAttackIntervalTicks ?? 120;

      let arrivalTick = -1;
      const meleeHits: TurretHitEvent[] = [];

      for (let t = 0; t < 30 && arrivalTick < 0; t += 1) {
        const evs = stepSim(state, IDLE_INPUT);
        for (const ev of evs) {
          if (ev.type === 'turret_hit' && ev.targetId === boss.id && ev.attackKind === 'melee') {
            meleeHits.push(ev);
          }
        }
        if (boss.y >= DEFENSE_LINE_Y) {
          arrivalTick = state.tick;
        }
      }

      expect(arrivalTick, `${c.label} must reach defenseLineY mid-surge`).toBeGreaterThan(0);
      expect(
        boss.surgeTicksLeft,
        `${c.label} pushed-back arrival must clear surgeTicksLeft=0 on Tick T`,
      ).toBe(0);
      expect(
        boss.kbResist,
        `${c.label} pushed-back arrival must restore phase.knockbackResist on Tick T`,
      ).toBeCloseTo(c.expectedPhaseKbResist, 6);
      expect(
        boss.pressureCooldownTicks,
        `${c.label} pushed-back arrival must reset pressureCooldownTicks on Tick T`,
      ).toBe(c.expectedIntervalTicks);
      expect(boss.y).toBe(DEFENSE_LINE_Y);
      expect(boss.vy).toBe(0);
      expect(
        meleeHits.length,
        `${c.label} pushed-back arrival must fire immediate single wall-ram slam on Tick T`,
      ).toBe(1);
      expect(meleeHits[0]?.damage).toBe(boss.contactDamage);
      expect(state.hp).toBe(hpStart - boss.contactDamage);
      expect(boss.meleeAttackCooldownTicks).toBe(fullInterval);

      // Next 10 ticks: 0 extra hits
      let extraHits = 0;
      for (let t = 0; t < 10; t += 1) {
        const evs = stepSim(state, IDLE_INPUT);
        extraHits += evs.filter(
          (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
        ).length;
      }
      expect(extraHits, `${c.label} must not emit extra hit after wall-ram slam`).toBe(0);
    }
  });

  it('(c) live turret knockback (ashrain kb=6 & ridgebreaker kb=50) on Tick T+1 causes ZERO double-hits and uses restored phase kbResist (not stale 0.95)', () => {
    const turretCases = [
      { label: 'ashrain kb=6', knockback: 6, aegis: false },
      { label: 'ridgebreaker kb=50', knockback: 50, aegis: false },
      { label: 'ridgebreaker kb=50 + Aegis', knockback: 50, aegis: true },
    ] as const;

    for (let i = 0; i < turretCases.length; i += 1) {
      const tc = turretCases[i]!;
      // Place Ironspine P3 at y = 819.0 (1 surge step = 1.76px -> arrives on Tick T)
      const { state, boss } = setupBossPhaseState(5, 3, 59300 + i, {
        knockback: tc.knockback,
        damage: 1,
        fireRate: 60,
        projectileSpeed: 6000,
      });
      boss.y = DEFENSE_LINE_Y - 1.0;
      boss.surgeTicksLeft = 40;
      boss.kbResist = 0.95;
      boss.pressureCooldownTicks = 0;
      boss.meleeAttackCooldownTicks = 0;
      if (tc.aegis) {
        state.cardMods.aegisRechargeSec = 10;
        state.cardMods.aegisReady = true;
      }
      const hpStart = state.hp;

      // Tick T: Boss arrives mid-surge at defenseLineY (idle turret so impact occurs cleanly on T)
      const evsT = stepSim(state, IDLE_INPUT);
      const hitsT = evsT.filter(
        (e): e is TurretHitEvent =>
          e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      );
      expect(boss.y).toBe(DEFENSE_LINE_Y);
      expect(boss.surgeTicksLeft).toBe(0);
      expect(boss.kbResist).toBeCloseTo(0.75, 6);
      if (tc.aegis) {
        // Aegis plate silently absorbs the arrival slam (consumes aegisReady without HP loss)
        expect(state.cardMods.aegisReady).toBe(false);
        expect(state.hp).toBe(hpStart);
      } else {
        expect(hitsT.length, `${tc.label}: 1 hit on arrival Tick T`).toBe(1);
        expect(state.hp).toBe(hpStart - boss.contactDamage);
      }

      // Tick T+1: Fire knockback shot directly at wall-pinned Boss, then let it walk ALL the way back
      // to DEFENSE_LINE_Y (45 ticks < 120 melee CD, covers even 2x ridgebreaker 25px knockback -> 796.6 + 43*0.8 > 820)
      const fireInput = { aimX: boss.x, aimY: boss.y, holdFire: true } as const;
      let kbApplied = false;
      let minBossYAfterShot = DEFENSE_LINE_Y;
      let extraMeleeHits = 0;

      for (let t = 0; t < 45; t += 1) {
        // Fire for 2 ticks so projectile spawns and hits Boss, then release so Boss re-arrives on idle ticks
        const evs = stepSim(state, t < 2 ? fireInput : IDLE_INPUT);
        if (boss.y < minBossYAfterShot) {
          minBossYAfterShot = boss.y;
          kbApplied = true;
        }
        extraMeleeHits += evs.filter(
          (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
        ).length;
      }

      expect(kbApplied, `${tc.label}: turret knockback must push Boss off defenseLineY`).toBe(true);
      expect(
        boss.y,
        `${tc.label}: Boss must re-arrive at defenseLineY within test window to verify post-KB re-contact`,
      ).toBe(DEFENSE_LINE_Y);
      // With restored kbResist=0.75 (0.25 mult), ridgebreaker kb=50 pushes ~12.5px (stale 0.95 would only push 2.5px!)
      if (tc.knockback === 50) {
        expect(
          DEFENSE_LINE_Y - minBossYAfterShot,
          `${tc.label}: Tick T+1 knockback must use restored kbResist=0.75 (>= 8px), not stale 0.95 (~2.5px)`,
        ).toBeGreaterThanOrEqual(8);
      }
      expect(
        extraMeleeHits,
        `${tc.label}: ZERO double-hit when turret knocks Boss off wall right after arrival`,
      ).toBe(0);
      if (tc.aegis) {
        expect(state.hp, `${tc.label}: Aegis must NOT be bypassed by a T+2 double-hit`).toBe(
          hpStart,
        );
      } else {
        expect(state.hp).toBe(hpStart - boss.contactDamage);
      }
    }
  });

  it('(d) #14 Counter-Salvo knockback on arrival Tick T pushes Boss off wall cleanly with ZERO double-hit on re-arrival', () => {
    const { state, boss } = setupBossPhaseState(5, 3, 59400, { knockback: 60, damage: 1 });
    state.cardMods.counterSalvoShots = 3;
    state.cardMods.counterSalvoDamageMult = 1;
    state.cardMods.counterSalvoFireStaggerSec = 0;
    state.cardMods.counterSalvoCooldownSec = 1;
    state.cardMods.counterSalvoCooldownTicks = 0;
    boss.y = DEFENSE_LINE_Y - 1.0;
    boss.surgeTicksLeft = 40;
    boss.kbResist = 0.95;
    boss.pressureCooldownTicks = 0;
    boss.meleeAttackCooldownTicks = 0;
    const hpStart = state.hp;

    // Tick T: arrival slam triggers Counter-Salvo pushback with restored kbResist=0.75
    const evsT = stepSim(state, IDLE_INPUT);
    const hitsT = evsT.filter(
      (e): e is TurretHitEvent =>
        e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
    );
    expect(hitsT.length).toBe(1);
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.kbResist).toBeCloseTo(0.75, 6);

    // Let Counter-Salvo shots connect & push Boss off wall (~45px at restored kbResist=0.75),
    // then walk all the way back to defenseLineY over 70 ticks (< 120 melee CD) -> ZERO double-hit
    let minY = boss.y;
    let extraMeleeHits = 0;
    for (let t = 0; t < 70; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      if (boss.y < minY) {
        minY = boss.y;
      }
      extraMeleeHits += evs.filter(
        (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      ).length;
    }
    expect(minY, 'Counter-Salvo knockback must push Boss cleanly off defenseLineY').toBeLessThan(
      DEFENSE_LINE_Y - 10,
    );
    expect(boss.y).toBe(DEFENSE_LINE_Y);
    expect(extraMeleeHits).toBe(0);
    expect(state.hp).toBe(hpStart - boss.contactDamage);
  });

  it('(e) final-tick surge arrival (surgeTicksLeft=1), near-wall telegraph trigger (y=819), and synthetic wall save-state (cd=9999 vs cd=fullInterval)', () => {
    // 1. Final-tick surge arrival (surgeTicksLeft = 1, cd = 80) must NOT miss wall-ram slam
    {
      const { state, boss } = setupBossPhaseState(15, 3, 59501);
      boss.y = DEFENSE_LINE_Y - 1.0;
      boss.surgeTicksLeft = 1;
      boss.kbResist = 0.96;
      boss.pressureCooldownTicks = 0;
      boss.meleeAttackCooldownTicks = 80;
      const hpStart = state.hp;

      const evs = stepSim(state, IDLE_INPUT);
      const hits = evs.filter(
        (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      );
      expect(boss.y).toBe(DEFENSE_LINE_Y);
      expect(boss.surgeTicksLeft).toBe(0);
      expect(boss.kbResist).toBeCloseTo(0.86, 6);
      expect(boss.pressureCooldownTicks).toBe(Math.round(4.4 * TICK_RATE));
      expect(hits.length).toBe(1);
      expect(state.hp).toBe(hpStart - boss.contactDamage);
    }

    // 2. Near-wall telegraph trigger (y = DEFENSE_LINE_Y - 1.0, telegraphTicksLeft = 1) converts cleanly on Tick T
    {
      const { state, boss } = setupBossPhaseState(5, 3, 59502);
      boss.y = DEFENSE_LINE_Y - 1.0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 60;
      boss.pressureCooldownTicks = 0;
      boss.meleeAttackCooldownTicks = 80;
      const hpStart = state.hp;

      const evs = stepSim(state, IDLE_INPUT);
      const hits = evs.filter(
        (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      );
      expect(boss.y).toBe(DEFENSE_LINE_Y);
      expect(boss.vy).toBe(0);
      expect(boss.surgeTicksLeft).toBe(0);
      expect(boss.kbResist).toBeCloseTo(0.75, 6);
      expect(boss.pressureCooldownTicks).toBe(Math.round(4.5 * TICK_RATE));
      expect(hits.length).toBe(1);
      expect(state.hp).toBe(hpStart - boss.contactDamage);
    }

    // 3. Synthetic already-at-wall save-state with cd = 9999 fires slam; cd = fullInterval does NOT double-hit
    {
      const { state: s1, boss: b1 } = setupBossPhaseState(5, 3, 59503);
      b1.y = DEFENSE_LINE_Y;
      b1.surgeTicksLeft = 20;
      b1.kbResist = 0.95;
      b1.meleeAttackCooldownTicks = 9999;
      const evs1 = stepSim(s1, IDLE_INPUT);
      expect(b1.surgeTicksLeft).toBe(0);
      expect(b1.kbResist).toBeCloseTo(0.75, 6);
      expect(
        evs1.filter((e) => e.type === 'turret_hit' && e.targetId === b1.id && e.attackKind === 'melee')
          .length,
      ).toBe(1);

      const { state: s2, boss: b2 } = setupBossPhaseState(5, 3, 59504);
      const fullInterval = b2.meleeAttackIntervalTicks ?? 120;
      b2.y = DEFENSE_LINE_Y;
      b2.surgeTicksLeft = 20;
      b2.kbResist = 0.95;
      b2.meleeAttackCooldownTicks = fullInterval;
      const evs2 = stepSim(s2, IDLE_INPUT);
      expect(b2.surgeTicksLeft).toBe(0);
      expect(b2.kbResist).toBeCloseTo(0.75, 6);
      expect(
        evs2.filter((e) => e.type === 'turret_hit' && e.targetId === b2.id && e.attackKind === 'melee')
          .length,
      ).toBe(0);
    }
  });

  it('(f) snared mid-surge arrival respects effective snare speed with R62-C2-1 >=0.90 surge floor (no early snap, clean single slam on true snared arrival tick)', () => {
    // Ironspine P3: speed=48, mult=2.2 -> surgeVy=105.6 -> 1.76 px/tick unsnared.
    // With R62-C2-1 BOSS_SURGE_SNARE_FLOOR_MULT=0.90 during active body ticks (nextSurge > 0):
    //   snareSpeedMult=0.25 & kbResist=0.95 -> raw effMult=0.60625 floored to 0.90 -> 1.584 px/tick!
    // Starting at y = DEFENSE_LINE_Y - 1.65:
    //   - Unsnared would reach 820.11 on Tick 1;
    //   - Floored snared reaches 819.934 on Tick 1 (MUST NOT snap early!), then crosses 820 on Tick 2!
    const { state, boss } = setupBossPhaseState(5, 3, 59600);
    boss.y = DEFENSE_LINE_Y - 1.65;
    boss.surgeTicksLeft = 30;
    boss.kbResist = 0.95;
    boss.pressureCooldownTicks = 0;
    boss.meleeAttackCooldownTicks = 80;
    boss.snareTicksLeft = 20;
    boss.snareSpeedMult = 0.25;
    const hpStart = state.hp;

    // Tick 1: floored snared step is 1.584px (< 1.65px) -> must stay mid-surge, no early snap, no hit
    const evs1 = stepSim(state, IDLE_INPUT);
    expect(boss.y).toBeLessThan(DEFENSE_LINE_Y);
    expect(boss.y).toBeCloseTo(DEFENSE_LINE_Y - 1.65 + 1.76 * 0.9, 4);
    expect(boss.surgeTicksLeft).toBe(29);
    expect(boss.kbResist).toBeCloseTo(0.95, 6);
    expect(evs1.filter((e) => e.type === 'turret_hit' && e.targetId === boss.id).length).toBe(0);

    // Tick 2: snared step crosses defenseLineY -> exact same-tick wall-ram slam & clean state reset
    const evs2 = stepSim(state, IDLE_INPUT);
    const hits2 = evs2.filter(
      (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
    );
    expect(boss.y).toBe(DEFENSE_LINE_Y);
    expect(boss.vy).toBe(0);
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.kbResist).toBeCloseTo(0.75, 6);
    expect(boss.pressureCooldownTicks).toBe(Math.round(4.5 * TICK_RATE));
    expect(hits2.length).toBe(1);
    expect(state.hp).toBe(hpStart - boss.contactDamage);

    // Also verify quenchSlow & slagBleedSlow slow timers match engine.ts (no early snap on Tick 1, clean slam on Tick 2)
    for (const slowMode of ['quench', 'slag'] as const) {
      const { state: sSlow, boss: bSlow } = setupBossPhaseState(5, 3, slowMode === 'quench' ? 59601 : 59602);
      bSlow.y = DEFENSE_LINE_Y - 1.65;
      bSlow.surgeTicksLeft = 30;
      bSlow.kbResist = 0.95;
      bSlow.pressureCooldownTicks = 0;
      bSlow.meleeAttackCooldownTicks = 80;
      if (slowMode === 'quench') {
        bSlow.quenchSlowTicksLeft = 20;
        bSlow.quenchSlowSpeedMult = 0.25;
      } else {
        bSlow.slagBleedSlowTicksLeft = 20;
        bSlow.slagBleedSlowSpeedMult = 0.25;
      }
      const evSlow1 = stepSim(sSlow, IDLE_INPUT);
      expect(bSlow.y, `${slowMode}: must not snap early on Tick 1`).toBeLessThan(DEFENSE_LINE_Y);
      expect(bSlow.surgeTicksLeft).toBe(29);
      expect(evSlow1.filter((e) => e.type === 'turret_hit' && e.targetId === bSlow.id).length).toBe(0);

      const evSlow2 = stepSim(sSlow, IDLE_INPUT);
      expect(bSlow.y, `${slowMode}: must arrive cleanly on Tick 2`).toBe(DEFENSE_LINE_Y);
      expect(bSlow.surgeTicksLeft).toBe(0);
      expect(bSlow.kbResist).toBeCloseTo(0.75, 6);
      expect(
        evSlow2.filter((e) => e.type === 'turret_hit' && e.targetId === bSlow.id && e.attackKind === 'melee')
          .length,
      ).toBe(1);
    }
  });

  it('(g) mid-road active surge far from wall (y = 500) is unchanged & twin-run determinism holds', () => {
    for (let i = 0; i < LUNGE_BOSS_CASES.length; i += 1) {
      const c = LUNGE_BOSS_CASES[i]!;
      const { state, boss } = setupBossPhaseState(c.tide, c.phase, 59700 + i);
      boss.y = 500;
      boss.pressureCooldownTicks = 1;
      boss.meleeAttackCooldownTicks = 0;
      const expectedSurgeVy = boss.speed * c.expectedSpeedMultiplier;

      let triggerSeen = false;
      for (let t = 0; t < 90 && !triggerSeen; t += 1) {
        const evs = stepSim(state, IDLE_INPUT);
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
          )
        ) {
          triggerSeen = true;
        }
      }

      expect(triggerSeen).toBe(true);
      expect(boss.surgeTicksLeft).toBe(c.expectedDurationTicks - 1);
      expect(boss.kbResist).toBeCloseTo(c.expectedSurgeKbResist, 6);
      expect(boss.vy).toBeCloseTo(expectedSurgeVy, 4);

      const remaining = c.expectedDurationTicks - 1;
      for (let step = 1; step <= remaining; step += 1) {
        stepSim(state, IDLE_INPUT);
        expect(boss.y).toBeLessThan(DEFENSE_LINE_Y - 100);
        expect(boss.surgeTicksLeft).toBe(remaining - step);
        if (step < remaining) {
          expect(boss.kbResist).toBeCloseTo(c.expectedSurgeKbResist, 6);
        } else {
          expect(boss.kbResist).toBeCloseTo(c.expectedPhaseKbResist, 6);
          expect(boss.pressureCooldownTicks).toBe(c.expectedIntervalTicks);
        }
      }
    }

    const runScenario = (seed: number, initialMeleeCd: number): string => {
      const { state, boss } = setupBossPhaseState(5, 3, seed, { knockback: 50 });
      boss.y = DEFENSE_LINE_Y - 1.0;
      boss.surgeTicksLeft = 40;
      boss.kbResist = 0.95;
      boss.pressureCooldownTicks = 0;
      boss.meleeAttackCooldownTicks = initialMeleeCd;
      for (let t = 0; t < 30; t += 1) {
        stepSim(state, t === 1 ? { aimX: boss.x, aimY: boss.y, holdFire: true } : IDLE_INPUT);
      }
      const h = hashSimState(state);
      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(h);
      return h;
    };

    expect(runScenario(59801, 0)).toBe(runScenario(59801, 0));
    expect(runScenario(59802, 80)).toBe(runScenario(59802, 80));
  });

  it('(h) [Post-Merge P0] final lunge_surge tick wall-arrival prediction uses restored phase.knockbackResist so snared Boss short of wall does NOT falsely teleport & melee-slam', () => {
    const { state, boss } = setupBossPhaseState(5, 3, 59901);
    const p3 = TIDEBRINGER_BY_ID['tidebringer-ironspine'].phases[2]!;
    expect(p3.pressure?.kind).toBe('lunge_surge');
    const pressure = p3.pressure!;
    if (pressure.kind !== 'lunge_surge') {
      throw new Error('Expected lunge_surge');
    }
    const snareSpeedMult = 0.35;
    const surgeVy = p3.speed * pressure.speedMultiplier;
    const phaseStep = (surgeVy * (1 - (1 - snareSpeedMult) * (1 - 0.5 * p3.knockbackResist))) / 60;
    const surgeStep =
      (surgeVy * (1 - (1 - snareSpeedMult) * (1 - 0.5 * pressure.surgeKnockbackResist))) / 60;
    expect(surgeStep - phaseStep).toBeGreaterThan(0.05);

    // Place Boss strictly between (DEFENSE_LINE_Y - surgeStep) and (DEFENSE_LINE_Y - phaseStep):
    // Real movement uses restored phase.kbResist (0.75) -> stays short of wall!
    // Buggy surgeKbResist (0.95) prediction overshoots DEFENSE_LINE_Y, falsely teleporting & slamming!
    const startY = DEFENSE_LINE_Y - (phaseStep + surgeStep) * 0.5;
    boss.y = startY;
    boss.surgeTicksLeft = 1;
    boss.kbResist = pressure.surgeKnockbackResist;
    boss.snareTicksLeft = 60;
    boss.snareSpeedMult = snareSpeedMult;
    boss.pressureCooldownTicks = 0;
    boss.meleeAttackCooldownTicks = 0;
    const hpStart = state.hp;

    const evs = stepSim(state, IDLE_INPUT);
    const meleeHits = evs.filter(
      (e): e is TurretHitEvent =>
        e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
    );
    expect(meleeHits.length, 'final snared surge tick short of wall must NOT falsely trigger melee slam').toBe(0);
    expect(state.hp).toBe(hpStart);
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.kbResist).toBeCloseTo(p3.knockbackResist, 6);
    expect(boss.y).toBeLessThan(DEFENSE_LINE_Y - 0.01);
    expect(boss.y).toBeCloseTo(startY + phaseStep, 5);
  });

  it('(i) [R33 Audit P1-3] computeBossEffectiveSnareMult honors Batch 4 #60 barricadeSlow and #47 filamentSlow so slowed surging Boss short of wall does NOT falsely teleport & melee-slam', () => {
    for (const [idx, kind] of (['barricade', 'filament'] as const).entries()) {
      const { state, boss } = setupBossPhaseState(5, 3, 59911 + idx);
      const p3 = TIDEBRINGER_BY_ID['tidebringer-ironspine'].phases[2]!;
      expect(p3.pressure?.kind).toBe('lunge_surge');
      const pressure = p3.pressure!;
      if (pressure.kind !== 'lunge_surge') {
        throw new Error('Expected lunge_surge');
      }
      const rawSlowMult = 0.35;
      const bossAdjusted = 1 - (1 - rawSlowMult) * 0.5;
      const effSlowMult = Math.max(
        0.9,
        1 - (1 - bossAdjusted) * (1 - 0.5 * pressure.surgeKnockbackResist),
      );
      const surgeVy = p3.speed * pressure.speedMultiplier;
      const unSlowedStep = surgeVy / 60;
      const slowedStep = (surgeVy * effSlowMult) / 60;
      expect(unSlowedStep - slowedStep).toBeGreaterThan(0.05);

      const startY = DEFENSE_LINE_Y - (slowedStep + unSlowedStep) * 0.5;
      boss.y = startY;
      boss.surgeTicksLeft = 5;
      boss.kbResist = pressure.surgeKnockbackResist;
      if (kind === 'barricade') {
        boss.barricadeSlowTicksLeft = 30;
        boss.barricadeSlowSpeedMult = rawSlowMult;
      } else {
        boss.filamentSlowTicksLeft = 30;
        boss.filamentSlowSpeedMult = rawSlowMult;
      }
      boss.pressureCooldownTicks = 0;
      boss.meleeAttackCooldownTicks = 0;
      const hpStart = state.hp;

      const evs = stepSim(state, IDLE_INPUT);
      const meleeHits = evs.filter(
        (e): e is TurretHitEvent =>
          e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      );
      expect(meleeHits.length, `${kind}-slowed surging Boss short of wall must NOT falsely melee-slam`).toBe(0);
      expect(state.hp).toBe(hpStart);
      expect(boss.surgeTicksLeft).toBe(4);
      expect(boss.y).toBeLessThan(DEFENSE_LINE_Y - 0.01);
      expect(boss.y).toBeCloseTo(startY + slowedStep, 5);
    }
  });
});
