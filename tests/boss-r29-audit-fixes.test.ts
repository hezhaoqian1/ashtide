import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDef } from '../src/data/types.ts';
import { SCORCH_HEXER_TELEGRAPH_TICKS } from '../src/sim/ashlings.ts';
import {
  BARRAGE_INTERRUPT_THRESHOLD_RATIO,
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  DEFAULT_ASHER_SPEC,
  DEFAULT_INTERRUPT_STAGGER_TICKS,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  LAW_BARRAGE_INTERRUPT_THRESHOLD_RATIO,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  computeShieldTetherReduction,
  computeSpawnSlotMinRatio,
  createSimState,
  getBossEngageY,
  getDefaultTideConfig,
  hasTidebringerRuleOverride,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  resolveTidebringerPhaseGate,
  resolveTidebringerPhaseInterruptThresholdRatio,
  spawnAsherFromSpec,
  spawnTidebringerSummons,
  stepSim,
  stepTideSpawner,
  stepTidebringerAbilities,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type BossSpawnEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import { runSingleBossEncounter } from '../tools/balance/boss-bench.ts';

const TIDE_SRC_PATH = resolve(process.cwd(), 'src/sim/tide.ts');
const TIDEBRINGER_SRC_PATH = resolve(process.cwd(), 'src/sim/tidebringer.ts');

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 60,
    heatPerShot: 0,
    maxHeat: 1000,
    coolRate: 0,
    knockback: 0,
    ...overrides,
  };
}

function makeEmptyHoldProvider(): () => TideConfig {
  return () => ({
    tide: 1,
    name: '空场单测潮',
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeBossSoloTide(tideNumber: 5 | 10 | 15 | 20): () => TideConfig {
  return () => ({
    tide: tideNumber,
    name: `T${tideNumber} Boss单测`,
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
    throw new Error('Expected live Boss in state.ashers');
  }
  return boss;
}

describe('R29-Sim Audit Fixes (Commit #60)', () => {
  it('[R29-S1] resolves 0.04 barrage interrupt threshold for Veilcaster P2/P3, triggers live 30% shield backfire, and grants 27-tick default stagger', () => {
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    const ashDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];

    // 1. Exported constants & resolveTidebringerPhaseInterruptThresholdRatio SSOT
    expect(
      BARRAGE_INTERRUPT_THRESHOLD_RATIO,
      'BARRAGE_INTERRUPT_THRESHOLD_RATIO must be exported as 0.04',
    ).toBe(0.04);
    expect(
      DEFAULT_INTERRUPT_STAGGER_TICKS,
      'DEFAULT_INTERRUPT_STAGGER_TICKS must be exported as 27 (0.45s @ 60Hz)',
    ).toBe(27);

    expect(resolveTidebringerPhaseInterruptThresholdRatio(veilDef.phases[1]!)).toBeCloseTo(0.04, 6);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(veilDef.phases[2]!)).toBeCloseTo(0.04, 6);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ashDef.phases[1]!)).toBeCloseTo(
      LAW_BARRAGE_INTERRUPT_THRESHOLD_RATIO,
      6,
    );
    expect(resolveTidebringerPhaseInterruptThresholdRatio(bfDef.phases[0]!)).toBeCloseTo(0.06, 6);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(bfDef.phases[2]!)).toBeCloseTo(0.07, 6);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ironDef.phases[1]!)).toBe(0);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ironDef.phases[2]!)).toBeCloseTo(0.06, 6);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ashDef.phases[2]!)).toBeCloseTo(0.045, 6);

    // 2. Veilcaster P2 live barrage interrupt at 4.4% maxHp damage -> genuine 30% shield backfire + 27t stagger!
    const stateP2 = createSimState(2901, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      tideProvider: makeEmptyHoldProvider(),
    });
    const veilP2Boss = spawnAsherFromSpec(stateP2, makeWardenSpec(10), TURRET_X, [], 460);
    veilP2Boss.entranceComplete = true;
    transitionTidebringerPhase(stateP2, veilP2Boss, veilDef, veilDef.phases[1]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    expect(veilP2Boss.chargeInterruptThresholdRatio).toBeCloseTo(0.04, 6);
    // maxHp = 1140, maxShield = round(1140 * 0.10) = 114, 4% threshold = round(1140 * 0.04) = 46
    const p2FullShield = veilP2Boss.maxShield;
    expect(p2FullShield).toBeGreaterThan(Math.round(veilP2Boss.maxHp * 0.04));
    veilP2Boss.phaseTransitionTicks = 0;
    veilP2Boss.telegraphKind = 'ranged_barrage';
    veilP2Boss.telegraphTicksLeft = 40;
    veilP2Boss.telegraphTotalTicks = 57;
    veilP2Boss.telegraphDamageTaken = 0;
    veilP2Boss.telegraphShieldDamageTaken = 0;

    // Simulate 50 shield damage (strictly > 4% threshold 46, strictly < 10% old threshold 114 -> shield survives hit at 64!)
    const hitDmgP2 = 50;
    veilP2Boss.shield = p2FullShield - hitDmgP2;
    const p2Evs: SimEvent[] = [];
    const p2Interrupted = maybeTriggerTidebringerChargeInterrupt(
      stateP2,
      veilP2Boss,
      p2FullShield,
      hitDmgP2,
      p2Evs,
    );
    expect(p2Interrupted, 'Veilcaster P2 barrage interrupts at 50 dmg (>= 4% threshold)').toBe(true);
    const expectedP2Backfire = Math.round(p2FullShield * 0.3);
    expect(veilP2Boss.shield, '30% maxShield backfire shatters live remaining P2 shield').toBe(
      p2FullShield - hitDmgP2 - expectedP2Backfire,
    );
    const p2IntrEv = p2Evs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(p2IntrEv?.backfireShieldDamage).toBe(expectedP2Backfire);
    expect(veilP2Boss.chargeInterruptStaggerTicks).toBe(27);

    // 3. Veilcaster P3 live barrage interrupt (maxShield=8% > 4%, Commit #89A explicit chargeInterrupt: 0.04 / 0.75s / 65u)
    //    -> live 30% backfire + 45t stagger + 48.75px pushback!
    transitionTidebringerPhase(stateP2, veilP2Boss, veilDef, veilDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    expect(veilP2Boss.chargeInterruptThresholdRatio).toBeCloseTo(0.04, 6);
    const p3FullShield = veilP2Boss.maxShield; // round(1140 * 0.08) = 91
    veilP2Boss.phaseTransitionTicks = 0;
    veilP2Boss.y = 460;
    veilP2Boss.telegraphKind = 'ranged_barrage';
    veilP2Boss.telegraphTicksLeft = 35;
    veilP2Boss.telegraphTotalTicks = 51;
    veilP2Boss.telegraphDamageTaken = 0;
    veilP2Boss.telegraphShieldDamageTaken = 0;
    const hitDmgP3 = 48;
    veilP2Boss.shield = p3FullShield - hitDmgP3;
    const p3Evs: SimEvent[] = [];
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP2, veilP2Boss, p3FullShield, hitDmgP3, p3Evs),
    ).toBe(true);
    const expectedP3Backfire = Math.round(p3FullShield * 0.3);
    expect(veilP2Boss.shield).toBe(p3FullShield - hitDmgP3 - expectedP3Backfire);
    expect(veilP2Boss.chargeInterruptStaggerTicks).toBe(Math.round(0.75 * TICK_RATE));
    expect(460 - veilP2Boss.y).toBeCloseTo(65 * ROAD_TO_WORLD_SCALE, 4);

    // 4. Synthetic non-phaseCi lunge_surge boss receives 27t default stagger,
    //    while T5 Ironspine P3 (Commit #74B 0.75s), Ashencrown P3 (Commit #68 0.85s) & Breachfang P1 (0.90s) receive their configured staggers!
    const synthFallbackBoss = spawnAsherFromSpec(stateP2, makeWardenSpec(5), TURRET_X, [], 420);
    synthFallbackBoss.entranceComplete = true;
    synthFallbackBoss.tidebringerId = undefined;
    synthFallbackBoss.phaseTransitionTicks = 0;
    synthFallbackBoss.telegraphKind = 'lunge_surge';
    synthFallbackBoss.telegraphTicksLeft = 30;
    synthFallbackBoss.telegraphTotalTicks = 45;
    expect(
      maybeTriggerTidebringerChargeInterrupt(
        stateP2,
        synthFallbackBoss,
        0,
        Math.ceil(synthFallbackBoss.maxHp * 0.12),
        [],
      ),
    ).toBe(true);
    expect(synthFallbackBoss.chargeInterruptStaggerTicks).toBe(27);

    const ironBoss = spawnAsherFromSpec(stateP2, makeWardenSpec(5), TURRET_X, [], 420);
    ironBoss.entranceComplete = true;
    transitionTidebringerPhase(stateP2, ironBoss, ironDef, ironDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    ironBoss.phaseTransitionTicks = 0;
    ironBoss.telegraphKind = 'lunge_surge';
    ironBoss.telegraphTicksLeft = 30;
    ironBoss.telegraphTotalTicks = 60;
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP2, ironBoss, 0, Math.ceil(ironBoss.maxHp * 0.06), []),
    ).toBe(true);
    expect(ironBoss.chargeInterruptStaggerTicks).toBe(Math.round(0.75 * TICK_RATE));

    const ashBoss = spawnAsherFromSpec(stateP2, makeWardenSpec(20), TURRET_X, [], 420);
    ashBoss.entranceComplete = true;
    transitionTidebringerPhase(stateP2, ashBoss, ashDef, ashDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    ashBoss.phaseTransitionTicks = 0;
    ashBoss.telegraphKind = 'lunge_surge';
    ashBoss.telegraphTicksLeft = 30;
    ashBoss.telegraphTotalTicks = 60;
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP2, ashBoss, 0, Math.ceil(ashBoss.maxHp * 0.05), []),
    ).toBe(true);
    expect(ashBoss.chargeInterruptStaggerTicks).toBe(Math.round(0.85 * TICK_RATE));

    const bfBoss = spawnAsherFromSpec(stateP2, makeWardenSpec(15), TURRET_X, [], 420);
    bfBoss.entranceComplete = true;
    bfBoss.telegraphKind = 'lunge_surge';
    bfBoss.telegraphTicksLeft = 40;
    bfBoss.telegraphTotalTicks = 69;
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP2, bfBoss, 0, Math.ceil(bfBoss.maxHp * 0.1), []),
    ).toBe(true);
    expect(bfBoss.chargeInterruptStaggerTicks).toBe(Math.round(0.9 * TICK_RATE));
  });

  it('[R29-S2] recoils wall-parked Ironspine & Breachfang off defenseLineY on P1->P2 standoff transition and clears colliding escorts', () => {
    for (const cfg of [
      { tide: 5 as const, label: 'Ironspine', stopRangeRoad: 440 },
      { tide: 15 as const, label: 'Breachfang', stopRangeRoad: 320 },
    ]) {
      const state = createSimState(2902 + cfg.tide, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 2000,
        turretSpec: makePrecisionTurret({ damage: 9999 }),
        tideProvider: makeBossSoloTide(cfg.tide),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      boss.x = TURRET_X;
      boss.y = DEFENSE_LINE_Y; // Parked directly on wall (y=820) overlapping turret muzzle!
      boss.shield = 0;

      const p2StopRangeWorld = cfg.stopRangeRoad * ROAD_TO_WORLD_SCALE;
      const expectedSafeStandoffY = Math.max(
        getBossEngageY(boss),
        DEFENSE_LINE_Y - Math.max(boss.radius + 28, p2StopRangeWorld * 0.5),
      );

      // Place an existing dragger right at the Boss recoil landing coordinate to verify clearance!
      const blocker = spawnAsherFromSpec(
        state,
        makeDataAsherSpec('ash-dragger'),
        TURRET_X,
        [],
        expectedSafeStandoffY,
      );
      blocker.speed = 0;
      blocker.vy = 0;

      for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
        stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      }
      expect(boss.formIndex, `${cfg.label} entered Phase 2`).toBe(2);
      expect(boss.y, `${cfg.label} recoiled off defenseLineY to safeStandoffY`).toBeCloseTo(
        expectedSafeStandoffY,
        5,
      );
      expect(
        boss.y + boss.radius,
        `${cfg.label} bottom edge cleanly clears defense wall & turret muzzle`,
      ).toBeLessThan(DEFENSE_LINE_Y);

      // Verify zero overlap between recoiled Boss and BOTH pre-existing blocker and newly summoned P2 escorts
      const liveNonBosses = state.ashers.filter((a) => !a.isBoss && a.hp > 0);
      expect(liveNonBosses.length).toBeGreaterThanOrEqual(2);
      for (const other of liveNonBosses) {
        const dist = Math.hypot(other.x - boss.x, other.y - boss.y);
        expect(
          dist,
          `${cfg.label} recoil clearance vs ${other.kind}(id=${other.id})`,
        ).toBeGreaterThanOrEqual((boss.radius + other.radius) * 0.95 - 1e-6);
      }
    }

    // Negative guard: Boss already above safeStandoffY (y=320) stays put at y=320
    const highState = createSimState(2920, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeBossSoloTide(5),
    });
    stepSim(highState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const highBoss = findBoss(highState);
    highBoss.entranceComplete = true;
    highBoss.x = TURRET_X;
    highBoss.y = 320;
    highBoss.shield = 0;
    let yBeforeTransitionTick = highBoss.y;
    for (let t = 0; t < 15 && highBoss.formIndex === 1; t += 1) {
      yBeforeTransitionTick = highBoss.y;
      stepSim(highState, { aimX: highBoss.x, aimY: highBoss.y, holdFire: t === 0 });
    }
    expect(highBoss.formIndex).toBe(2);
    expect(highBoss.y).toBeCloseTo(yBeforeTransitionTick, 4);
  });

  it('[R29-S3] redirects count>=3 summons onto open flanks without dx=0 prow dump and excludes unsafe clamped rear rows', () => {
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const ironP2Summon = ironDef.phases[1]!.summon!;

    // 1. Centered Ironspine P2 (x=270, count=3, flankOffset=65) preserves symmetric [-65, 0, +65] parity
    const centerState = createSimState(2931, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const centerBoss = spawnAsherFromSpec(centerState, makeWardenSpec(5), TURRET_X, [], 340);
    centerBoss.entranceComplete = true;
    const centerCount = spawnTidebringerSummons(
      centerState,
      centerBoss,
      ironP2Summon,
      3,
      [],
      {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    );
    expect(centerCount).toBe(3);
    const centerMites = centerState.ashers.filter((a) => !a.isBoss && a.kind === 'ash-mite');
    expect(centerMites.map((m) => m.x).sort((a, b) => a - b)).toEqual([
      TURRET_X - 65,
      TURRET_X,
      TURRET_X + 65,
    ]);

    // 2. Left-guardrail-hugging Ironspine (x = ROAD_LEFT + r = 94): all 3 redirect onto open right flank (+65, +93, +121)
    const leftState = createSimState(2932, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const leftBoss = spawnAsherFromSpec(
      leftState,
      makeWardenSpec(5),
      ROAD_LEFT + 44,
      [],
      340,
    );
    leftBoss.entranceComplete = true;
    spawnTidebringerSummons(leftState, leftBoss, ironP2Summon, 3, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    const leftMites = leftState.ashers.filter((a) => !a.isBoss && a.kind === 'ash-mite');
    expect(leftMites.map((m) => m.x).sort((a, b) => a - b)).toEqual([
      leftBoss.x + 65,
      leftBoss.x + 93,
      leftBoss.x + 121,
    ]);

    // 3. Right-guardrail-hugging Ironspine (x = ROAD_RIGHT - r = 446): all 3 redirect onto open left flank (-65, -93, -121)
    const rightState = createSimState(2933, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const rightBoss = spawnAsherFromSpec(
      rightState,
      makeWardenSpec(5),
      ROAD_RIGHT - 44,
      [],
      340,
    );
    rightBoss.entranceComplete = true;
    spawnTidebringerSummons(rightState, rightBoss, ironP2Summon, 3, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    const rightMites = rightState.ashers.filter((a) => !a.isBoss && a.kind === 'ash-mite');
    expect(rightMites.map((m) => m.x).sort((a, b) => a - b)).toEqual([
      rightBoss.x - 121,
      rightBoss.x - 93,
      rightBoss.x - 65,
    ]);

    // 4. Safe Rear-Row Clamping: Boss at engage line (y = BOSS_ENGAGE_Y = 148, Veilcaster r=46, ember-spitter r=14, minY=124):
    //    rawRearY = 148 - 46 - 14 - 4 = 84 < minY (124), so clamped rearY=124 MUST NOT be offered in candidate rows,
    //    and clean lateral fallback rows boss.y + 18 (166) and boss.y + 34 (182) MUST be offered!
    const topState = createSimState(2934, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const topBoss = spawnAsherFromSpec(topState, makeWardenSpec(10), TURRET_X, [], BOSS_ENGAGE_Y);
    topBoss.entranceComplete = true;
    const probedRows: number[] = [];
    spawnTidebringerSummons(
      topState,
      topBoss,
      {
        ashlingId: 'ember-spitter',
        onEnterCount: 1,
        periodicCount: 0,
        intervalSec: 10,
        maxTotalSummons: 1,
        flankOffset: 84,
      },
      1,
      [],
      {
        findBestLateralX: (_baseX, candY) => {
          probedRows.push(candY);
          return null; // Inspect every candidate row
        },
        minClearanceToAshers: () => 50,
      },
    );
    const expectedMinY = Math.max(TOP_ENGAGE_Y, 108) + 14 + 2; // 124
    expect(
      probedRows.includes(expectedMinY),
      'unsafe clamped rearY=124 (penetrating Boss at y=148 r=46) must NOT be pushed to candidate rows',
    ).toBe(false);
    expect(probedRows).toContain(BOSS_ENGAGE_Y + 18);
    expect(probedRows).toContain(BOSS_ENGAGE_Y + 34);

    // 5. Parity guard: T20 Ashencrown P1 count=1 (formIndex=1, maxTetherLinks=0) stays dx=0 untouched
    const ashState = createSimState(2935, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const ashBoss = spawnAsherFromSpec(ashState, makeWardenSpec(20), TURRET_X, [], 260);
    ashBoss.entranceComplete = true;
    const ashP1Summon = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[0].summon!;
    spawnTidebringerSummons(ashState, ashBoss, ashP1Summon, 1, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    const ashEscort = ashState.ashers.find((a) => !a.isBoss)!;
    expect(ashEscort.x).toBe(TURRET_X);
  });

  it('[R29-S5] syncs baseHardness on phase transition and emits shield_tether break event when active tethers drop to 0', () => {
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
    const dummyHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };

    // 1. Ironspine P1 (0.90) -> P2 (0.45) -> P3 (0.78) keeps baseHardness in lockstep with hardness
    const ironState = createSimState(2951, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const ironBoss = spawnAsherFromSpec(ironState, makeWardenSpec(5), TURRET_X, [], 340);
    ironBoss.entranceComplete = true;
    expect(ironBoss.hardness).toBeCloseTo(0.9, 6);
    expect(ironBoss.baseHardness).toBeCloseTo(0.9, 6);

    transitionTidebringerPhase(ironState, ironBoss, ironDef, ironDef.phases[1]!, [], dummyHelpers);
    expect(ironBoss.hardness).toBeCloseTo(0.45, 6);
    expect(ironBoss.baseHardness, 'P2 transition must sync baseHardness to 0.45').toBeCloseTo(
      0.45,
      6,
    );

    transitionTidebringerPhase(ironState, ironBoss, ironDef, ironDef.phases[2]!, [], dummyHelpers);
    expect(ironBoss.hardness).toBeCloseTo(0.78, 6);
    expect(ironBoss.baseHardness, 'P3 transition must sync baseHardness to 0.78').toBeCloseTo(
      0.78,
      6,
    );

    // 2. Veilcaster P1 (with 2 live tethered escorts) -> P2 emits boss_ability(shield_tether, trigger, 0) & syncs baseHardness=0.50
    const veilState = createSimState(2952, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeBossSoloTide(10),
    });
    stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const veilBoss = findBoss(veilState);
    veilBoss.x = TURRET_X;
    veilBoss.y = 320;
    stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(veilBoss.activeTetherCount).toBe(2);

    let tetherBreakEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && veilBoss.formIndex === 1; t += 1) {
      const evs = stepSim(veilState, { aimX: veilBoss.x, aimY: veilBoss.y, holdFire: t === 0 });
      const tb = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.targetId === veilBoss.id,
      );
      if (tb) {
        tetherBreakEv = tb;
      }
    }
    expect(veilBoss.formIndex).toBe(2);
    expect(veilBoss.activeTetherCount).toBe(0);
    expect(veilBoss.baseHardness).toBeCloseTo(0.5, 6);
    expect(
      tetherBreakEv,
      'Veilcaster P1->P2 with active tethers MUST emit shield_tether:trigger(value=0)',
    ).toBeDefined();
    expect(tetherBreakEv?.value).toBe(0);

    // 3. Negative guard: transitioning when activeTetherCount is already 0 emits NO duplicate shield_tether event
    const noDupEvs: SimEvent[] = [];
    transitionTidebringerPhase(
      veilState,
      veilBoss,
      veilDef,
      veilDef.phases[2]!,
      noDupEvs,
      dummyHelpers,
    );
    expect(
      noDupEvs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
    ).toBe(false);
  });

  it('[R29-S4] eliminates per-spawn array allocations in tide.ts and short-circuits deep-road ashers before Math.hypot', () => {
    // 1. Source-level Zero-GC audit on src/sim/tide.ts: no inline candidates/offsets array literals inside spawnAsherFromSpec
    const tideSrc = readFileSync(TIDE_SRC_PATH, 'utf8');
    const spawnFnStart = tideSrc.indexOf('export function spawnAsherFromSpec(');
    const spawnFnEnd = tideSrc.indexOf('export function ', spawnFnStart + 1);
    expect(spawnFnStart).toBeGreaterThan(-1);
    const spawnFnBody = tideSrc.slice(spawnFnStart, spawnFnEnd > spawnFnStart ? spawnFnEnd : undefined);

    expect(
      spawnFnBody.includes('const candidates: number[] = []'),
      'candidates scratch array must be hoisted out of spawnAsherFromSpec',
    ).toBe(false);
    expect(
      spawnFnBody.includes('const offsets = ['),
      'offsets lookup tables must be hoisted to module-level constants',
    ).toBe(false);

    // 2. Runtime performance & correctness with 240 deep-road ashers + 4 entry-band ashers
    const state = createSimState(2941, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const fillerSpec = { ...DEFAULT_ASHER_SPEC, radius: 12, speed: 40 };
    // Populate 240 ashers deep on the road (y = 200..760) well below the entry band
    for (let i = 0; i < 240; i += 1) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      spawnAsherFromSpec(state, fillerSpec, ROAD_LEFT + 20 + col * 42, [], 200 + row * 23);
    }
    // Add 4 entry-band ashers right at y = -12
    for (let i = 0; i < 4; i += 1) {
      spawnAsherFromSpec(state, fillerSpec, ROAD_LEFT + 30 + i * 110, [], -12);
    }
    expect(state.ashers.length).toBe(244);

    // Spy on Math.hypot during 20 free-lane spawns (laneX = null):
    // With entry-band pre-filter + bbox short-circuit, deep-road 240 ashers NEVER reach Math.hypot!
    const hypotSpy = vi.spyOn(Math, 'hypot');
    try {
      for (let s = 0; s < 20; s += 1) {
        const spawned = spawnAsherFromSpec(state, fillerSpec, null, []);
        expect(spawned.x).toBeGreaterThanOrEqual(ROAD_LEFT + fillerSpec.radius);
        expect(spawned.x).toBeLessThanOrEqual(ROAD_RIGHT - fillerSpec.radius);
      }
      // Even with 4..24 entry-band ashers, Math.hypot calls stay tiny compared to scanning 244 ashers * 8..24 slots
      expect(hypotSpy.mock.calls.length).toBeLessThan(1200);
    } finally {
      hypotSpy.mockRestore();
    }

    // 3. Entry-line backpressure gate parity via stepTideSpawner (open vs fully packed entry line, with & without corridor)
    const clearState = createSimState(2942, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    // 240 deep ashers -> entry line is completely clear so free-lane spawn succeeds immediately
    for (let i = 0; i < 240; i += 1) {
      spawnAsherFromSpec(
        clearState,
        fillerSpec,
        ROAD_LEFT + 20 + (i % 10) * 42,
        [],
        240 + Math.floor(i / 10) * 20,
      );
    }
    clearState.tideState.pendingSpawns = [
      { spawnAtTick: 0, spec: fillerSpec, laneX: null },
    ];
    stepTideSpawner(clearState, [], makeEmptyHoldProvider());
    expect(clearState.tideState.pendingSpawns.length).toBe(0);

    // Pack all 16 entry slots at y = -12 -> free-lane spawn MUST defer cleanly (normal & Boss-corridor)
    const minX = ROAD_LEFT + 12;
    const maxX = ROAD_RIGHT - 12;
    for (let slot = 0; slot < 16; slot += 1) {
      const sx = minX + ((maxX - minX) * slot) / 15;
      spawnAsherFromSpec(clearState, fillerSpec, sx, [], -12);
    }
    clearState.tideState.pendingSpawns = [
      { spawnAtTick: clearState.tideState.tideTick, spec: fillerSpec, laneX: null },
    ];
    stepTideSpawner(clearState, [], makeEmptyHoldProvider());
    expect(clearState.tideState.pendingSpawns.length).toBe(1);

    clearState.tideState.bossWarningTicksLeft = 60;
    clearState.tideState.bossWarningName = '铁脊执潮者';
    stepTideSpawner(clearState, [], makeEmptyHoldProvider());
    expect(clearState.tideState.pendingSpawns.length).toBe(1);
  });

  it('maintains bit-identical twin-run determinism & JSON round-trip parity across all 5 R29-Sim fixes', () => {
    const runBattle = (tideNumber: 5 | 10 | 15, seed: number) => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 55,
          fireRate: 10,
          pierce: 2,
          heatPerShot: 1.0,
          coolRate: 28,
        },
        tideProvider: () => ({ ...getDefaultTideConfig(tideNumber), tide: tideNumber, intermissionTicks: 0 }),
      });

      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 900 && state.phase === 'combat'; t += 1) {
        const target = state.ashers
          .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y)
          .sort((a, b) => (a.isBoss !== b.isBoss ? (a.isBoss ? -1 : 1) : b.y - a.y || a.id - b.id))[0];
        stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 260,
          holdFire: target !== undefined,
        });
        hashes.push(hashSimState(state));
      }
      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(state));
      return hashes;
    };

    for (const [tideNum, seed] of [
      [5, 29050],
      [10, 29100],
      [15, 29150],
    ] as const) {
      const runA = runBattle(tideNum, seed);
      const runB = runBattle(tideNum, seed);
      expect(runA, `Tide ${tideNum} twin-run hashes`).toEqual(runB);
    }
  });
});

describe('Commit #63: T5 Ironspine P3 lunge_surge Opening Lead', () => {
  it('opens Ironspine P3 lunge_surge with 0.35x lead (95 ticks / 1.575s), preserves P2 heat_flare 1.0x interval, telegraphs within 2.2s, and stays deterministic', () => {
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const p2 = ironDef.phases[1]!;
    const p3 = ironDef.phases[2]!;
    expect(p2.pressure?.kind).toBe('heat_flare');
    expect(p3.pressure?.kind).toBe('lunge_surge');
    if (p2.pressure?.kind !== 'heat_flare' || p3.pressure?.kind !== 'lunge_surge') {
      throw new Error('Expected Ironspine P2 heat_flare and P3 lunge_surge');
    }

    const expectedP2Full = Math.round(p2.pressure.intervalSec * TICK_RATE); // 330 ticks (5.5s)
    const expectedP3Lead = Math.max(1, Math.round(p3.pressure.intervalSec * 0.35 * TICK_RATE)); // 95 ticks (1.575s)
    const expectedP3Full = Math.round(p3.pressure.intervalSec * TICK_RATE); // 270 ticks (4.5s)
    expect(expectedP2Full).toBe(330);
    expect(expectedP3Lead).toBe(95);
    expect(expectedP3Full).toBe(270);

    const dummyHelpers = {
      findBestLateralX: (baseX: number) => baseX,
      minClearanceToAshers: () => 50,
    };

    // 1. Direct phase transitions: P2 heat_flare stays 1.0x (330 ticks), P3 lunge_surge uses 0.35x opening lead (95 ticks)
    const state = createSimState(6301, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: makeEmptyHoldProvider(),
    });
    const boss = spawnAsherFromSpec(state, makeWardenSpec(5), TURRET_X, [], 260);
    boss.entranceComplete = true;

    transitionTidebringerPhase(state, boss, ironDef, p2, [], dummyHelpers);
    expect(boss.pressureCooldownTicks, 'Ironspine P2 heat_flare MUST remain full 1.0x (330 ticks)').toBe(
      expectedP2Full,
    );

    transitionTidebringerPhase(state, boss, ironDef, p3, [], dummyHelpers);
    expect(
      boss.pressureCooldownTicks,
      'Ironspine P3 lunge_surge MUST open with 0.35x lead (95 ticks / 1.575s instead of 270 ticks)',
    ).toBe(expectedP3Lead);
    expect(boss.phaseTransitionTicks).toBe(Math.round(p3.transitionStaggerSec * TICK_RATE)); // 30 ticks

    // 2. Stepping from P3 entry executes first lunge_surge telegraph within ~2.2s (stagger 29 + lead 95 = 124 ticks = 2.07s)
    state.ashers = [boss];
    boss.y = 220;
    const p3EntryTick = state.tick;
    let firstTeleTick = -1;
    let firstTriggerTick = -1;
    const maxStepTicks = Math.ceil(3.2 * TICK_RATE);

    for (let t = 0; t < maxStepTicks; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'lunge_surge') {
          if (ev.phase === 'telegraph' && firstTeleTick < 0) {
            firstTeleTick = ev.tick;
          } else if (ev.phase === 'trigger' && firstTriggerTick < 0) {
            firstTriggerTick = ev.tick;
          }
        }
      }
      if (firstTriggerTick > 0 && (boss.surgeTicksLeft ?? 0) === 0) {
        break;
      }
    }

    const staggerTicks = Math.round(p3.transitionStaggerSec * TICK_RATE);
    expect(firstTeleTick, 'Ironspine P3 must telegraph lunge_surge early').toBeGreaterThan(0);
    expect(firstTeleTick - p3EntryTick).toBe(staggerTicks - 1 + expectedP3Lead);
    expect((firstTeleTick - p3EntryTick) / TICK_RATE).toBeLessThanOrEqual(2.2);
    expect(firstTriggerTick - firstTeleTick).toBe(Math.round(p3.pressure.telegraphSec * TICK_RATE));

    // Step through remaining surge duration -> post-surge cooldown resets to FULL 1.0x (270 ticks)
    for (let t = 0; t < 80 && (boss.surgeTicksLeft ?? 0) > 0; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.pressureCooldownTicks, 'Post-surge cooldown must reset to full 1.0x (270 ticks)').toBe(
      expectedP3Full,
    );

    // 3. Early P3 telegraph teaches interrupt -> 27-tick stagger + full 270-tick cooldown reset
    const intrState = createSimState(6302, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 120 }),
      tideProvider: makeEmptyHoldProvider(),
    });
    const intrBoss = spawnAsherFromSpec(intrState, makeWardenSpec(5), TURRET_X, [], 220);
    intrBoss.entranceComplete = true;
    transitionTidebringerPhase(intrState, intrBoss, ironDef, p3, [], dummyHelpers);
    intrState.ashers = [intrBoss];

    let sawEarlyTelegraph = false;
    let sawInterrupt = false;
    for (let t = 0; t < Math.ceil(2.5 * TICK_RATE) && !sawInterrupt; t += 1) {
      const evs = stepSim(intrState, {
        aimX: intrBoss.x,
        aimY: intrBoss.y,
        holdFire: sawEarlyTelegraph,
      });
      for (const ev of evs) {
        if (
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'lunge_surge' &&
          ev.phase === 'telegraph'
        ) {
          sawEarlyTelegraph = true;
        } else if (
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'charge_interrupt' &&
          ev.phase === 'trigger'
        ) {
          sawInterrupt = true;
        }
      }
    }
    expect(sawEarlyTelegraph).toBe(true);
    expect(sawInterrupt).toBe(true);
    expect(intrBoss.chargeInterruptStaggerTicks).toBe(Math.round(0.75 * TICK_RATE));
    expect(intrBoss.pressureCooldownTicks).toBe(expectedP3Full);

    // 4. Twin-run determinism + JSON round-trip parity across Tide 5 Ironspine P3 lunge_surge battle
    const runTwin = () => {
      const s = createSimState(6303, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 60, fireRate: 6 }),
        tideProvider: makeBossSoloTide(5),
      });
      const hashes: string[] = [hashSimState(s)];
      let sawP3LungeTelegraph = false;
      for (let t = 0; t < 480 && s.phase === 'combat'; t += 1) {
        const b = s.ashers.find((a) => a.isBoss);
        const holdFire = b !== undefined && b.formIndex < 3;
        const evs = stepSim(s, {
          aimX: b?.x ?? TURRET_X,
          aimY: b?.y ?? 260,
          holdFire,
        });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'lunge_surge' &&
              e.phase === 'telegraph',
          )
        ) {
          sawP3LungeTelegraph = true;
        }
        hashes.push(hashSimState(s));
      }
      const roundTripped = JSON.parse(JSON.stringify(s)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(s));
      return { hashes, sawP3LungeTelegraph };
    };

    const twinA = runTwin();
    const twinB = runTwin();
    expect(twinA.sawP3LungeTelegraph).toBe(true);
    expect(twinA.hashes).toEqual(twinB.hashes);
  });
});

describe('R31-Sim Audit Fixes (Commit #64)', () => {
  it('[R31-S1] pre-filters deep ashers once in resolveForcedTimeoutSpawnPos, reuses corridorActive in stepTideSpawner, and eliminates per-tick countLiveShieldTethers O(N) scans', () => {
    // 1. resolveForcedTimeoutSpawnPos entry-band pre-filter + single-pass topMostEdgeY + cutoffRatio
    const forcedState = createSimState(3101, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const fillerSpec = { ...DEFAULT_ASHER_SPEC, radius: 12, speed: 40 };

    // Populate 180 deep-road ashers (y = 240..760, well deeper than -r + (r + other.r) * 1.15 = 15.6)
    for (let i = 0; i < 180; i += 1) {
      spawnAsherFromSpec(
        forcedState,
        fillerSpec,
        ROAD_LEFT + 20 + (i % 10) * 42,
        [],
        240 + Math.floor(i / 10) * 28,
      );
    }
    // Pack entry rows 0..2 completely (y = -12, -36, -60) so resolveForcedTimeoutSpawnPos must probe multiple rows
    const minX = ROAD_LEFT + 12;
    const maxX = ROAD_RIGHT - 12;
    for (let row = 0; row < 3; row += 1) {
      const rowY = -12 - row * 24;
      for (let slot = 0; slot < 24; slot += 1) {
        const sx = minX + ((maxX - minX) * slot) / 23;
        spawnAsherFromSpec(forcedState, fillerSpec, sx, [], rowY);
      }
    }

    // Instrument one deep-road asher's `hp` getter: single pre-filter pass reads it AT MOST ONCE
    // (old code scanned all 180 deep ashers on every slot * row -> 72+ reads!).
    const deepProbe = forcedState.ashers[90]!;
    let deepHpReads = 0;
    const origDeepHp = deepProbe.hp;
    Object.defineProperty(deepProbe, 'hp', {
      configurable: true,
      enumerable: true,
      get() {
        deepHpReads += 1;
        return origDeepHp;
      },
    });
    const forcedSpawned = spawnAsherFromSpec(
      forcedState,
      fillerSpec,
      null,
      [],
      undefined,
      true,
      true,
      false,
    );
    expect(forcedSpawned.y).toBeLessThanOrEqual(-12 - 3 * 24);
    expect(forcedSpawned.offscreenStaged).toBe(true);
    expect(
      deepHpReads,
      `resolveForcedTimeoutSpawnPos must pre-filter deep-road ashers once (got ${deepHpReads} reads)`,
    ).toBe(1);

    // Cutoff early-exit check: pack 6 overlapping ashers right on row-0 slot-0 so cutoffRatio breaks immediately
    const cutoffState = createSimState(3102, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    for (let k = 0; k < 6; k += 1) {
      spawnAsherFromSpec(cutoffState, fillerSpec, ROAD_LEFT + 12, [], -12);
    }
    // Also pack remaining 23 slots of row 0 with 4 overlapping ashers each so row 0 is completely jammed
    for (let slot = 1; slot < 24; slot += 1) {
      const sx = minX + ((maxX - minX) * slot) / 23;
      for (let k = 0; k < 4; k += 1) {
        spawnAsherFromSpec(cutoffState, fillerSpec, sx, [], -12);
      }
    }
    const hypotSpy = vi.spyOn(Math, 'hypot');
    try {
      const staged = spawnAsherFromSpec(cutoffState, fillerSpec, null, [], undefined, true, true);
      expect(staged.y).toBe(-36);
      // With cutoffRatio early-break, each jammed slot exits on its 1st overlapping neighbor (~24-48 hypot calls,
      // vs 24 * 6..12 = 200+ without cutoffRatio!).
      expect(
        hypotSpy.mock.calls.length,
        `computeSpawnSlotMinRatio cutoffRatio must short-circuit jammed slots (got ${hypotSpy.mock.calls.length} hypot calls)`,
      ).toBeLessThan(80);
    } finally {
      hypotSpy.mockRestore();
    }

    // 2. stepTideSpawner passes precomputed corridorActive into spawnAsherFromSpec (no redundant isBossCorridorActive scans)
    const spawnerState = createSimState(3103, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    for (let i = 0; i < 120; i += 1) {
      spawnAsherFromSpec(
        spawnerState,
        fillerSpec,
        ROAD_LEFT + 20 + (i % 10) * 42,
        [],
        240 + Math.floor(i / 10) * 28,
      );
    }
    spawnerState.tideState.pendingSpawns = Array.from({ length: 8 }, () => ({
      spawnAtTick: 0,
      spec: fillerSpec,
      laneX: null,
    }));
    let warningTicksReads = 0;
    let warningTicksVal = spawnerState.tideState.bossWarningTicksLeft;
    Object.defineProperty(spawnerState.tideState, 'bossWarningTicksLeft', {
      configurable: true,
      enumerable: true,
      get() {
        warningTicksReads += 1;
        return warningTicksVal;
      },
      set(v: number) {
        warningTicksVal = v;
      },
    });
    stepTideSpawner(spawnerState, [], makeEmptyHoldProvider());
    expect(spawnerState.tideState.pendingSpawns.length).toBe(0);
    expect(
      warningTicksReads,
      `stepTideSpawner spawning 8 non-Boss units must call isBossCorridorActive ONCE, not 9x (got ${warningTicksReads})`,
    ).toBe(1);

    // Verify Boss mid-tick spawn STILL refreshes corridorActive for subsequent same-tick non-Boss spawns
    const midBossState = createSimState(3104, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    midBossState.tideState.pendingSpawns = [
      { spawnAtTick: 0, spec: makeWardenSpec(5), laneX: HIGHWAY_LANES[2]! },
      { spawnAtTick: 0, spec: fillerSpec, laneX: null },
    ];
    stepTideSpawner(midBossState, [], makeEmptyHoldProvider());
    const spawnedFollowup = midBossState.ashers.find((a) => !a.isBoss)!;
    expect(Math.abs(spawnedFollowup.x - TURRET_X)).toBeGreaterThanOrEqual(
      BOSS_CORRIDOR_HALF_WIDTH + fillerSpec.radius - 1e-6,
    );

    // 3. stepTidebringerAbilities avoids extra O(N) countLiveShieldTethers scans per tick
    const tbSrc = readFileSync(TIDEBRINGER_SRC_PATH, 'utf8');
    const stepFnStart = tbSrc.indexOf('export function stepTidebringerAbilities(');
    expect(stepFnStart).toBeGreaterThan(-1);
    const stepFnBody = tbSrc.slice(stepFnStart);
    expect(
      stepFnBody.includes('countLiveShieldTethers('),
      'stepTidebringerAbilities must NOT run an extra per-tick O(N) countLiveShieldTethers scan',
    ).toBe(false);

    const tetherPerfState = createSimState(3105, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const veilBoss = spawnAsherFromSpec(tetherPerfState, makeWardenSpec(10), TURRET_X, [], 260);
    veilBoss.entranceComplete = true;
    veilBoss.phase1SummonTriggered = true;
    veilBoss.activeTetherCount = 0;
    veilBoss.summonCooldownTicks = 9999;
    for (let i = 0; i < 120; i += 1) {
      spawnAsherFromSpec(
        tetherPerfState,
        fillerSpec,
        ROAD_LEFT + 20 + (i % 10) * 42,
        [],
        240 + Math.floor(i / 10) * 28,
      );
    }
    const probeNonBoss = tetherPerfState.ashers[60]!;
    let nonBossHpReads = 0;
    const origProbeHp = probeNonBoss.hp;
    Object.defineProperty(probeNonBoss, 'hp', {
      configurable: true,
      enumerable: true,
      get() {
        nonBossHpReads += 1;
        return origProbeHp;
      },
    });
    stepTidebringerAbilities(tetherPerfState, [], {
      applyTurretHeatFlare: () => {},
      applyRangedBarrageDamage: () => {},
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    expect(
      nonBossHpReads,
      `stepTidebringerAbilities must scan state.ashers at most once per tick (got ${nonBossHpReads} reads)`,
    ).toBe(1);
  });

  it('[R31-S2] prevents clearOverlappedAshersAfterBossRecoil from clamping downward rows onto defenseLineY or pushing ranged units past stopY', () => {
    const dummyHelpers = {
      findBestLateralX: () => null, // Force vertical row candidate fallback so every candidate row is audited
      minClearanceToAshers: (x: number, y: number, r: number, others: readonly Asher[]) => {
        let minM = Number.POSITIVE_INFINITY;
        for (const o of others) {
          const m = Math.hypot(x - o.x, y - o.y) - (r + o.radius);
          if (m < minM) minM = m;
        }
        return minM;
      },
    };

    // 1. Near-wall melee safety: Boss recoils to y=740 (r=48) overlapping melee dragger (r=12) at (270, 748)
    //    rawBelowY = 740 + 48 + 12 + 4 = 804 > belowMaxY (820 - 56 = 764) -> MUST NOT push to 804 or defenseLineY - r (808)!
    const meleeState = createSimState(3121, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    const customNearWallPhase = {
      ...bfDef.phases[1]!,
      stopRange: Math.round((160 / ROAD_TO_WORLD_SCALE) * 100) / 100, // stopRangeWorld=160 -> safeStandoffY = 820 - 80 = 740
    };
    const meleeBoss = spawnAsherFromSpec(meleeState, makeWardenSpec(15), TURRET_X, [], DEFENSE_LINE_Y);
    meleeBoss.entranceComplete = true;
    const meleeDragger = spawnAsherFromSpec(
      meleeState,
      makeDataAsherSpec('ash-dragger'),
      TURRET_X,
      [],
      748,
    );
    // Block baseY=748 laterally across the whole road so dragger MUST pick an above/below row
    for (let sx = ROAD_LEFT + 14; sx <= ROAD_RIGHT - 14; sx += 26) {
      if (Math.abs(sx - TURRET_X) > 30) {
        spawnAsherFromSpec(meleeState, makeDataAsherSpec('ash-dragger'), sx, [], 748);
      }
    }
    const probedMeleeRows: number[] = [];
    transitionTidebringerPhase(meleeState, meleeBoss, bfDef, customNearWallPhase, [], {
      findBestLateralX: (_baseX, candY) => {
        probedMeleeRows.push(candY);
        return null;
      },
      minClearanceToAshers: dummyHelpers.minClearanceToAshers,
    });
    const meleeBelowMaxY = DEFENSE_LINE_Y - Math.max(meleeDragger.radius + 24, 56); // 764
    expect(meleeBoss.y).toBeCloseTo(740, 1);
    expect(
      probedMeleeRows.every((ry) => ry <= meleeBelowMaxY + 1e-6),
      `near-wall recoil must never offer downward rows > belowMaxY=${meleeBelowMaxY} (got ${probedMeleeRows.join(', ')})`,
    ).toBe(true);
    expect(meleeDragger.y).toBeLessThanOrEqual(meleeBelowMaxY);
    expect(Math.hypot(meleeDragger.x - meleeBoss.x, meleeDragger.y - meleeBoss.y)).toBeGreaterThanOrEqual(
      (meleeBoss.radius + meleeDragger.radius) * 0.95 - 1e-6,
    );

    // 2. ember-spitter ABOVE recoiled Boss (other.y < boss.y) must relocate UPWARD (rawAboveY), never pushed past Boss or stopY
    const spitterState = createSimState(3122, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const ironBoss = spawnAsherFromSpec(spitterState, makeWardenSpec(5), TURRET_X, [], DEFENSE_LINE_Y);
    ironBoss.entranceComplete = true;
    // Ironspine P2 safeStandoffY = 820 - 440*0.75*0.5 = 655
    const spitter = spawnAsherFromSpec(
      spitterState,
      makeDataAsherSpec('ember-spitter'),
      TURRET_X,
      [],
      640, // strictly above recoiled Boss y=655, already past its stopY=325
    );
    const spitterProbedRows: number[] = [];
    transitionTidebringerPhase(spitterState, ironBoss, ironDef, ironDef.phases[1]!, [], {
      findBestLateralX: (baseX, candY, r) => {
        if (r === spitter.radius) {
          spitterProbedRows.push(candY);
        }
        // Only accept clear rows (above or below Boss), rejecting baseY=640
        return Math.abs(candY - 640) > 1 ? baseX : null;
      },
      minClearanceToAshers: dummyHelpers.minClearanceToAshers,
    });
    expect(ironBoss.y).toBeCloseTo(655, 1);
    expect(
      spitter.y,
      'ember-spitter above Boss must relocate cleanly UPWARD (not pushed forward past Boss/stopY)',
    ).toBeLessThan(640);
    expect(
      spitterProbedRows.every((ry) => ry <= 640 + 1e-6),
      `ember-spitter must NEVER be offered a downward row past max(other.y, stopY)=640 (got ${spitterProbedRows.join(', ')})`,
    ).toBe(true);

    // 3. ember-spitter AND scorch-hexer (isHeatRanged) sitting AT their stopY must never be pushed past stopY
    //    or clamped back inside Boss hitbox
    const hexerState = createSimState(3123, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const hexerSpec = makeDataAsherSpec('scorch-hexer');
    const hexerStopY = DEFENSE_LINE_Y - (hexerSpec.stopRange ?? 405);
    const recoilAtStopPhase = {
      ...ironDef.phases[1]!,
      // safeStandoffY = DEFENSE_LINE_Y - stopRangeWorld * 0.5 => pick stopRange so safeStandoffY === hexerStopY + 5
      stopRange: ((DEFENSE_LINE_Y - (hexerStopY + 5)) * 2) / ROAD_TO_WORLD_SCALE,
    };
    const hexerBoss = spawnAsherFromSpec(hexerState, makeWardenSpec(5), TURRET_X, [], DEFENSE_LINE_Y);
    hexerBoss.entranceComplete = true;
    const hexer = spawnAsherFromSpec(hexerState, hexerSpec, TURRET_X, [], hexerStopY);
    const hexerProbedRows: number[] = [];
    transitionTidebringerPhase(hexerState, hexerBoss, ironDef, recoilAtStopPhase, [], {
      findBestLateralX: (baseX, candY, r) => {
        if (r === hexer.radius) {
          hexerProbedRows.push(candY);
        }
        return Math.abs(candY - hexerStopY) > 1 ? baseX : null;
      },
      minClearanceToAshers: dummyHelpers.minClearanceToAshers,
    });
    expect(
      hexerProbedRows.filter((ry) => Math.abs(ry - hexerStopY) <= 1e-6).length,
      'clamped belowY must NOT duplicate stopY inside Boss hitbox',
    ).toBe(1);
    expect(hexer.y, 'scorch-hexer must relocate cleanly upward above stopY').toBeLessThan(hexerStopY);
    expect(Math.hypot(hexer.x - hexerBoss.x, hexer.y - hexerBoss.y)).toBeGreaterThanOrEqual(
      (hexerBoss.radius + hexer.radius) * 0.95 - 1e-6,
    );
  });

  it('[R31-S3] emits shield_tether link/unlink events with full parity and ignores same-tick phase-unlink in boss-bench tetherBreakSec', () => {
    // 1. Veilcaster P1 entrance summon (0->2) emits shield_tether(value:2); killing both anchors emits value:0;
    //    periodic summon #3 (0->1) emits shield_tether(value:1); 1->2 does NOT emit duplicate link event.
    const state = createSimState(3131, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: makeBossSoloTide(10),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    boss.speed = 0;
    boss.vy = 0;

    // Entrance completion -> spawns 2 fissure-husk anchors (0 -> 2)
    const enterEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const enterLinkEv = enterEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.targetId === boss.id,
    );
    expect(enterLinkEv, 'Veilcaster P1 entrance summon (0->2) must emit shield_tether(value:2)').toBeDefined();
    expect(enterLinkEv?.value).toBe(2);
    expect(boss.activeTetherCount).toBe(2);

    // Kill both initial anchors on separate lanes so split offspring never block line of sight (2 -> 1 -> 0)
    const initialAnchors = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(initialAnchors.length).toBe(2);
    for (let idx = 0; idx < initialAnchors.length; idx += 1) {
      const anchor = initialAnchors[idx]!;
      anchor.x = idx === 0 ? TURRET_X - 100 : TURRET_X + 100;
      anchor.y = 420;
      anchor.shield = 0;
      anchor.hp = 10;
      anchor.speed = 0;
      anchor.vy = 0;
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 15 && anchor.hp > 0; t += 1) {
        stepSim(state, { aimX: anchor.x, aimY: anchor.y, holdFire: t === 0 });
      }
      expect(anchor.hp).toBeLessThanOrEqual(0);
    }
    expect(boss.activeTetherCount).toBe(0);

    // Trigger periodic summon #3 -> 0 -> 1 MUST emit shield_tether(value:1)
    // Clear Commit #70A tether-break stagger (18t) before exercising 1-tick periodic summon #3
    boss.chargeInterruptStaggerTicks = 0;
    boss.summonCooldownTicks = 1;
    const relinkEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const relinkEv = relinkEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.targetId === boss.id,
    );
    expect(relinkEv, 'Periodic summon #3 re-linking (0->1) must emit shield_tether(value:1)').toBeDefined();
    expect(relinkEv?.value).toBe(1);
    expect(boss.activeTetherCount).toBe(1);

    // 2. Displacing the last tethered escort above TOP_ENGAGE_Y without killing it MUST emit shield_tether(value:0)
    const anchor3 = state.ashers.find((a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id)!;
    expect(anchor3).toBeDefined();
    anchor3.speed = 0;
    anchor3.vy = 0;
    anchor3.y = TOP_ENGAGE_Y - anchor3.radius - 10; // offscreen above TOP_ENGAGE_Y
    const offscreenBreakEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const offscreenBreakEv = offscreenBreakEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.targetId === boss.id,
    );
    expect(
      offscreenBreakEv,
      'Dropping activeTetherCount 1->0 via TOP_ENGAGE_Y displacement must emit shield_tether(value:0)',
    ).toBeDefined();
    expect(offscreenBreakEv?.value).toBe(0);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);

    // Next tick with activeTetherCount still 0 emits NO duplicate event
    const quietEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(quietEvs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether')).toBe(false);

    // Negative guard: 1 -> 2 summon does NOT emit duplicate shield_tether link event
    const state12 = createSimState(3132, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const boss12 = spawnAsherFromSpec(state12, makeWardenSpec(10), TURRET_X, [], 260);
    boss12.entranceComplete = true;
    boss12.phase1SummonTriggered = true;
    const p1Summon = TIDEBRINGER_BY_ID['tidebringer-veilcaster'].phases[0].summon!;
    const evsFirst: SimEvent[] = [];
    spawnTidebringerSummons(state12, boss12, p1Summon, 1, evsFirst, {
      findBestLateralX: (bx) => bx,
      minClearanceToAshers: () => 50,
    });
    expect(
      evsFirst.some(
        (e) =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 1,
      ),
    ).toBe(true);
    const evsSecond: SimEvent[] = [];
    spawnTidebringerSummons(state12, boss12, p1Summon, 1, evsSecond, {
      findBestLateralX: (bx) => bx,
      minClearanceToAshers: () => 50,
    });
    expect(boss12.activeTetherCount).toBe(2);
    expect(
      evsSecond.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
      '1 -> 2 tether addition must NOT emit duplicate shield_tether trigger',
    ).toBe(false);

    // 3. boss-bench.ts: brute-force P1->P2 phase-unlink on the same tick as boss_phase_change
    //    must NOT be recorded as a real player tetherBreakSec!
    const bruteForceTurret: TurretDef = {
      ...TURRET_BY_ID.mawbore,
      stats: {
        ...TURRET_BY_ID.mawbore.stats,
        damage: 2500,
        fireRate: 6,
        projectileCount: 5,
        spreadDeg: 28,
        heatSpreadDeg: 0,
        projectileSpeed: 2400,
        pierce: 1,
        heatPerShot: 0,
        range: 1000,
        optimalRangeMax: 1000,
      },
      hull: {
        maxHp: 5000,
        tideClearRepair: 0,
      },
    };
    const bruteRun = runSingleBossEncounter(10, bruteForceTurret, 0, 3133, 'raw', 600);
    expect(bruteRun.reachedPhase2, 'brute-force spread turret must push Veilcaster into P2').toBe(true);
    expect(
      bruteRun.tetherBreakSec,
      'same-tick boss_phase_change shield_tether(0) unlink must NOT be counted as real tetherBreakSec',
    ).toBeNull();
  });

  it('[R31-S4] defaults omitted or zero formIndex to >= 1 for Tidebringer specs while keeping non-Tidebringer formIndex=0 and twin-run determinism', () => {
    const state = createSimState(3141, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });

    // 1. Omitted formIndex on T20 Ashencrown spec defaults cleanly to 1
    const baseAshSpec = makeWardenSpec(20);
    const { formIndex: _omitted, ...specWithoutForm } = baseAshSpec;
    const evsOmitted: SimEvent[] = [];
    const bossOmitted = spawnAsherFromSpec(state, specWithoutForm, TURRET_X, evsOmitted);
    expect(bossOmitted.formIndex, 'Tidebringer spec omitting formIndex must default to 1').toBe(1);
    expect(
      hasTidebringerRuleOverride(bossOmitted),
      'T20 Ashencrown with omitted formIndex must resolve Phase 1 ruleOverride',
    ).toBe(true);
    expect(getBossEngageY(bossOmitted)).toBe(Math.max(BOSS_ENGAGE_Y, 130 + bossOmitted.radius));
    expect(
      resolveTidebringerPhaseGate(bossOmitted, bossOmitted.hp, 1),
      'T20 Ashencrown with omitted formIndex must resolve Phase 2 gate cleanly',
    ).not.toBeNull();
    const spawnEv = evsOmitted.find((e): e is BossSpawnEvent => e.type === 'boss_spawn');
    expect(spawnEv?.formIndex).toBe(1);

    // 2. Explicit formIndex=0 or NaN on Tidebringer spec clamps safely to 1; valid formIndex=2 is preserved
    const bossZero = spawnAsherFromSpec(state, { ...baseAshSpec, formIndex: 0 }, TURRET_X, []);
    expect(bossZero.formIndex).toBe(1);
    const bossNan = spawnAsherFromSpec(state, { ...baseAshSpec, formIndex: Number.NaN }, TURRET_X, []);
    expect(bossNan.formIndex).toBe(1);
    const bossForm2 = spawnAsherFromSpec(state, { ...baseAshSpec, formIndex: 2 }, TURRET_X, []);
    expect(bossForm2.formIndex).toBe(2);

    // 3. Regression guard: non-Tidebringer spec omitting formIndex still gets formIndex=0
    const grunt = spawnAsherFromSpec(state, makeDataAsherSpec('ash-dragger'), TURRET_X, []);
    expect(grunt.formIndex).toBe(0);

    // 4. Twin-run determinism + JSON round-trip hash parity across Tide 10 & Tide 15
    const runTwinBattle = (tideNumber: 10 | 15, seed: number) => {
      const s = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 58,
          fireRate: 10,
          pierce: 2,
          heatPerShot: 1.0,
          coolRate: 28,
        },
        tideProvider: () => ({ ...getDefaultTideConfig(tideNumber), tide: tideNumber, intermissionTicks: 0 }),
      });
      const hashes: string[] = [hashSimState(s)];
      for (let t = 0; t < 720 && s.phase === 'combat'; t += 1) {
        const target = s.ashers
          .filter((a) => a.hp > 0 && a.y + a.radius > TOP_ENGAGE_Y)
          .sort((a, b) => (a.isBoss !== b.isBoss ? (a.isBoss ? -1 : 1) : b.y - a.y || a.id - b.id))[0];
        stepSim(s, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 260,
          holdFire: target !== undefined,
        });
        hashes.push(hashSimState(s));
      }
      const roundTripped = JSON.parse(JSON.stringify(s)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(s));
      return hashes;
    };

    expect(runTwinBattle(10, 31410)).toEqual(runTwinBattle(10, 31410));
    expect(runTwinBattle(15, 31415)).toEqual(runTwinBattle(15, 31415));
  });

  it('[R32-2] refreshes activeTetherCount and clears stale tether reduction during chargeInterruptStaggerTicks when escorts breach without kill callback', () => {
    const state = createSimState(3202, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const veilBoss = spawnAsherFromSpec(state, makeWardenSpec(10), TURRET_X, [], 260);
    veilBoss.entranceComplete = true;
    veilBoss.phase1SummonTriggered = true;
    veilBoss.summonCooldownTicks = 9999;

    // Spawn a linked escort, verify active tether + non-zero reduction
    const escort = spawnAsherFromSpec(state, makeDataAsherSpec('ash-dragger'), ROAD_LEFT + 60, [], 280);
    escort.summonerBossId = veilBoss.id;
    veilBoss.activeTetherCount = 1;
    expect(veilBoss.shieldTetherReduction ?? 0).toBeGreaterThan(0);
    expect(computeShieldTetherReduction(state, veilBoss)).toBeGreaterThan(0);

    // Boss enters charge-interrupt stagger punish window; escort breaches wall and is removed without notifySummonedEscortKilled
    veilBoss.chargeInterruptStaggerTicks = DEFAULT_INTERRUPT_STAGGER_TICKS;
    state.ashers = state.ashers.filter((a) => a.id !== escort.id);

    const events: SimEvent[] = [];
    stepTidebringerAbilities(state, events, {
      applyTurretHeatFlare: () => {},
      applyRangedBarrageDamage: () => {},
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });

    expect(
      veilBoss.activeTetherCount,
      'Staggered Boss must sync activeTetherCount to 0 immediately when last linked escort disappears',
    ).toBe(0);
    expect(
      computeShieldTetherReduction(state, veilBoss),
      'Staggered Boss must NOT retain stale shield tether reduction after last linked escort vanishes',
    ).toBe(0);
    const tetherEvs = events.filter(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.targetId === veilBoss.id,
    );
    expect(tetherEvs.length).toBe(1);
    expect(tetherEvs[0]!.value).toBe(0);
    // Boss stays halted during stagger
    expect(veilBoss.vx).toBe(0);
    expect(veilBoss.vy).toBe(0);

    // Regression guard: during invulnerable phaseTransitionTicks, tether sync does not fire spuriously
    const phaseBoss = spawnAsherFromSpec(state, makeWardenSpec(10), TURRET_X, [], 260);
    phaseBoss.entranceComplete = true;
    phaseBoss.phase1SummonTriggered = true;
    phaseBoss.phaseTransitionTicks = 30;
    phaseBoss.activeTetherCount = 1;
    const phaseEvents: SimEvent[] = [];
    stepTidebringerAbilities(state, phaseEvents, {
      applyTurretHeatFlare: () => {},
      applyRangedBarrageDamage: () => {},
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    expect(computeShieldTetherReduction(state, phaseBoss)).toBe(0);
    expect(
      phaseEvents.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.targetId === phaseBoss.id,
      ),
    ).toBe(false);
  });

  it('[R60-D4] clamps isHeatRanged reentry cooldown >= 39 ticks after Boss P1->P2 recoil displacement to prevent same-tick 0-telegraph snipe', () => {
    expect(SCORCH_HEXER_TELEGRAPH_TICKS).toBe(39);

    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const hexerSpec = makeDataAsherSpec('scorch-hexer');
    const hexerStopY = DEFENSE_LINE_Y - hexerSpec.stopRange!;

    // 1. Direct Boss recoil lateral displacement (~61px) along stopY:
    //    #8 scorch-hexer with rangedCooldownTicks = 1 MUST be clamped to >= 39 ticks.
    const lateralState = createSimState(60041, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const lateralBoss = spawnAsherFromSpec(
      lateralState,
      makeWardenSpec(5),
      TURRET_X,
      [],
      DEFENSE_LINE_Y,
    );
    lateralBoss.entranceComplete = true;
    const recoilAtStopPhase = {
      ...ironDef.phases[1]!,
      stopRange: ((DEFENSE_LINE_Y - hexerStopY) * 2) / ROAD_TO_WORLD_SCALE,
    };
    const displacedHexer = spawnAsherFromSpec(
      lateralState,
      hexerSpec,
      TURRET_X,
      [],
      hexerStopY,
    );
    displacedHexer.rangedCooldownTicks = 1;

    // Also place a longer-cooldown scorch-hexer (120t > 39t), an untouched scorch-hexer (far flank),
    // and a non-heat ember-spitter (turretHeatOnHit=0) to verify exact parity guards.
    const longCdHexer = spawnAsherFromSpec(
      lateralState,
      hexerSpec,
      TURRET_X + 6,
      [],
      hexerStopY,
    );
    longCdHexer.rangedCooldownTicks = 120;

    const untouchedHexer = spawnAsherFromSpec(
      lateralState,
      hexerSpec,
      ROAD_LEFT + 30,
      [],
      hexerStopY,
    );
    untouchedHexer.rangedCooldownTicks = 1;

    const spitterSpec = makeDataAsherSpec('ember-spitter');
    const nonHeatSpitter = spawnAsherFromSpec(
      lateralState,
      spitterSpec,
      TURRET_X - 6,
      [],
      hexerStopY,
    );
    nonHeatSpitter.rangedCooldownTicks = 1;

    transitionTidebringerPhase(lateralState, lateralBoss, ironDef, recoilAtStopPhase, [], {
      findBestLateralX: (baseX, candY, r, asherId) => {
        if (Math.abs(candY - hexerStopY) <= 1e-6) {
          if (asherId === displacedHexer.id) {
            return baseX + 61;
          }
          if (asherId === longCdHexer.id) {
            return baseX + 95;
          }
          if (asherId === nonHeatSpitter.id) {
            return baseX - 64;
          }
        }
        return baseX + r;
      },
      minClearanceToAshers: () => 50,
    });

    expect(lateralBoss.y).toBeCloseTo(hexerStopY, 4);
    expect(Math.abs(displacedHexer.x - TURRET_X)).toBeCloseTo(61, 4);
    expect(displacedHexer.y).toBeCloseTo(hexerStopY, 4);
    expect(
      displacedHexer.rangedCooldownTicks,
      'laterally displaced #8 scorch-hexer must clamp rangedCooldownTicks >= 39 ticks',
    ).toBe(SCORCH_HEXER_TELEGRAPH_TICKS);
    expect(
      longCdHexer.rangedCooldownTicks,
      'already-longer cooldown (120t > 39t) must never be shortened by reentry clamp',
    ).toBe(120);
    expect(
      untouchedHexer.rangedCooldownTicks,
      'non-overlapped scorch-hexer outside Boss recoil clearance stays untouched',
    ).toBe(1);
    expect(
      nonHeatSpitter.rangedCooldownTicks,
      'non-heat ember-spitter must remain unaffected by isHeatRanged reentry clamp',
    ).toBe(1);

    // 2. End-to-end live stepSim Boss P1->P2 recoil:
    //    Wall-parked Breachfang crosses P1->P2 and recoils onto #8 scorch-hexer sitting at its firing line
    //    with rangedCooldownTicks = 1. Hexer is laterally displaced (~62px) and MUST NOT fire on the recoil
    //    tick (or during the full 39-tick telegraph duration), keeping turret heat at 0 and hull HP intact!
    const liveState = createSimState(60042, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 2000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeBossSoloTide(15),
    });
    stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const liveBoss = findBoss(liveState);
    liveBoss.entranceComplete = true;
    liveBoss.phase1SummonTriggered = true;
    liveBoss.x = TURRET_X;
    liveBoss.y = DEFENSE_LINE_Y;
    liveBoss.shield = 0;

    const bfP2StopRangeWorld =
      TIDEBRINGER_BY_ID['tidebringer-breachfang'].phases[1]!.stopRange * ROAD_TO_WORLD_SCALE;
    const bfSafeStandoffY = Math.max(
      getBossEngageY(liveBoss),
      DEFENSE_LINE_Y - Math.max(liveBoss.radius + 28, bfP2StopRangeWorld * 0.5),
    );
    const liveHexer = spawnAsherFromSpec(
      liveState,
      {
        ...hexerSpec,
        stopRange: DEFENSE_LINE_Y - bfSafeStandoffY,
      },
      TURRET_X,
      [],
      bfSafeStandoffY,
    );
    liveHexer.rangedCooldownTicks = 1;

    const hpBefore = liveState.hp;
    const heatBefore = liveState.turret.heat;
    let transitioned = false;
    let recoilTickEvents: readonly SimEvent[] = [];
    for (let t = 0; t < 15 && !transitioned; t += 1) {
      const evs = stepSim(liveState, { aimX: liveBoss.x, aimY: liveBoss.y, holdFire: t === 0 });
      if (liveBoss.formIndex === 2) {
        transitioned = true;
        recoilTickEvents = evs;
      } else {
        // Keep hexer primed at 1 tick right until the Boss P1->P2 recoil tick fires
        liveHexer.rangedCooldownTicks = 1;
      }
    }

    expect(transitioned, 'Breachfang must transition P1->P2 and recoil').toBe(true);
    expect(Math.hypot(liveHexer.x - TURRET_X, liveHexer.y - bfSafeStandoffY)).toBeGreaterThanOrEqual(
      (liveBoss.radius + liveHexer.radius) * 0.95 - 1e-6,
    );
    expect(
      recoilTickEvents.some(
        (e) => e.type === 'turret_hit' && e.attackKind === 'spit' && e.targetId === liveHexer.id,
      ),
      'displaced #8 scorch-hexer MUST NOT 0-telegraph snipe on the recoil tick',
    ).toBe(false);
    expect(liveState.hp).toBe(hpBefore);
    expect(liveState.turret.heat).toBe(heatBefore);
    // Clamped to 39 ticks during recoil, then ticked down once during the same frame's attack step -> 38 ticks left
    expect(liveHexer.rangedCooldownTicks).toBeGreaterThanOrEqual(SCORCH_HEXER_TELEGRAPH_TICKS - 1);

    // Next 37 ticks must remain silent (full telegraph phase), then spit fires cleanly on tick 38
    for (let t = 0; t < SCORCH_HEXER_TELEGRAPH_TICKS - 2; t += 1) {
      const evs = stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(
        evs.some(
          (e) => e.type === 'turret_hit' && e.attackKind === 'spit' && e.targetId === liveHexer.id,
        ),
        `#8 scorch-hexer must stay inside telegraph on post-recoil tick ${t + 1}`,
      ).toBe(false);
    }
    const fireEvs = stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      fireEvs.some(
        (e) => e.type === 'turret_hit' && e.attackKind === 'spit' && e.targetId === liveHexer.id,
      ),
      '#8 scorch-hexer fires cleanly once full 39-tick telegraph finishes',
    ).toBe(true);

    // 3. Upward recoil push behind stopY (placedY < stopY - 1e-6) also clamps cooldown >= 39 ticks
    const upwardState = createSimState(60043, {
      enableUpgrades: false,
      tideProvider: makeEmptyHoldProvider(),
    });
    const upwardBoss = spawnAsherFromSpec(
      upwardState,
      makeWardenSpec(5),
      TURRET_X,
      [],
      DEFENSE_LINE_Y,
    );
    upwardBoss.entranceComplete = true;
    const upwardHexer = spawnAsherFromSpec(
      upwardState,
      hexerSpec,
      TURRET_X,
      [],
      hexerStopY,
    );
    upwardHexer.rangedCooldownTicks = 1;
    transitionTidebringerPhase(upwardState, upwardBoss, ironDef, recoilAtStopPhase, [], {
      findBestLateralX: (baseX, candY) => (Math.abs(candY - hexerStopY) > 1 ? baseX : null),
      minClearanceToAshers: () => 50,
    });
    expect(upwardHexer.y).toBeLessThan(hexerStopY - 1e-6);
    expect(upwardHexer.rangedCooldownTicks).toBe(SCORCH_HEXER_TELEGRAPH_TICKS);
  });

  it('[R33-5] computes exact spawn slot minRatio via squared distance with zero Math.hypot calls, <=1 Math.sqrt per call, and exact cutoff early-out parity', () => {
    const makeNeighbor = (id: number, x: number, y: number, radius: number): Asher => ({
      ...DEFAULT_ASHER_SPEC,
      id,
      kind: 'ash-dragger',
      name: '拖行灰者',
      archetype: 'crawler',
      x,
      y,
      vx: 0,
      vy: 40,
      radius,
      hp: 100,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 40,
      contactDamage: 5,
      reward: 3,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });

    const hypotSpy = vi.spyOn(Math, 'hypot');
    const sqrtSpy = vi.spyOn(Math, 'sqrt');
    try {
      // 1. Empty array -> Infinity with 0 Math.hypot and 0 Math.sqrt calls
      expect(computeSpawnSlotMinRatio([], 200, -12, 12)).toBe(Number.POSITIVE_INFINITY);
      expect(hypotSpy).not.toHaveBeenCalled();
      expect(sqrtSpy).not.toHaveBeenCalled();

      // 2. Multiple close neighbors of varying radii -> exact parity with Math.hypot(dx, dy) / sumR and 1 Math.sqrt call
      const candX = 200;
      const candY = -12;
      const radius = 12;
      const closeNeighbors: Asher[] = [
        makeNeighbor(1, 222, -12, 12), // dx=22, dy=0, sumR=24 -> 22/24 = 0.916666...
        makeNeighbor(2, 200, 3, 18), // dx=0, dy=15, sumR=30 -> 15/30 = 0.5
        makeNeighbor(3, 191, -4, 14), // dx=9, dy=-8, sumR=26 -> hypot(9,8)/26 = 12.0415945788/26 = 0.4631382530
        makeNeighbor(4, 210, -2, 10), // dx=-10, dy=-10, sumR=22 -> hypot(10,10)/22 = 0.6428243465
      ];
      const expectedClose = Math.sqrt(9 * 9 + 8 * 8) / 26;
      sqrtSpy.mockClear();
      const gotClose = computeSpawnSlotMinRatio(closeNeighbors, candX, candY, radius);
      expect(gotClose).toBeCloseTo(expectedClose, 12);
      expect(hypotSpy).not.toHaveBeenCalled();
      expect(sqrtSpy.mock.calls.length).toBe(1);

      // 3. Exact overlap (dx=0, dy=0) -> 0
      sqrtSpy.mockClear();
      expect(computeSpawnSlotMinRatio([makeNeighbor(5, candX, candY, 15)], candX, candY, radius)).toBe(0);
      expect(hypotSpy).not.toHaveBeenCalled();
      expect(sqrtSpy.mock.calls.length).toBe(1);

      // 4. AABB boundary at exact 1.05 * sumR (sumR=20 -> 21 exact in binary64) -> skipped (Infinity, 0 sqrt),
      //    while 1.04 * sumR is included
      const sumR = 20;
      sqrtSpy.mockClear();
      expect(
        computeSpawnSlotMinRatio(
          [
            makeNeighbor(6, candX, candY + sumR * 1.05, 10),
            makeNeighbor(7, candX - sumR * 1.05, candY, 10),
          ],
          candX,
          candY,
          10,
        ),
      ).toBe(Number.POSITIVE_INFINITY);
      expect(sqrtSpy).not.toHaveBeenCalled();

      // sumR <= 0 guard -> safely skipped
      expect(computeSpawnSlotMinRatio([makeNeighbor(9, candX, candY, 0)], candX, candY, 0)).toBe(
        Number.POSITIVE_INFINITY,
      );
      expect(sqrtSpy).not.toHaveBeenCalled();

      // Diagonal inside AABB (1.04 * sumR on both axes) -> included (~1.47078)
      const diagDelta = sumR * 1.04;
      const expectedDiag = Math.sqrt(diagDelta * diagDelta * 2) / sumR;
      expect(
        computeSpawnSlotMinRatio([makeNeighbor(10, candX + diagDelta, candY - diagDelta, 10)], candX, candY, 10),
      ).toBeCloseTo(expectedDiag, 12);

      // 5. Cutoff early-out semantics (negative, 0, positive) verified via sentinel getter on trailing neighbor
      const makeTrackedList = (firstRatio: number, secondRatio: number, thirdRatio: number) => {
        let thirdReadCount = 0;
        const a0 = makeNeighbor(11, candX + firstRatio * 24, candY, 12);
        const a1 = makeNeighbor(12, candX + secondRatio * 24, candY, 12);
        const a2 = makeNeighbor(13, candX + thirdRatio * 24, candY, 12);
        const origY = a2.y;
        Object.defineProperty(a2, 'y', {
          configurable: true,
          enumerable: true,
          get() {
            thirdReadCount += 1;
            return origY;
          },
        });
        return { list: [a0, a1, a2], getThirdReads: () => thirdReadCount };
      };

      // Negative cutoff (-0.5) must NEVER early-out prematurely (even on 0 overlap)
      const negCase = makeTrackedList(0.4, 0, 0.2);
      expect(computeSpawnSlotMinRatio(negCase.list, candX, candY, 12, -0.5)).toBe(0);
      expect(negCase.getThirdReads()).toBe(1);

      // Zero cutoff (0): does NOT early-out on positive ratio (0.3), scans to find 0.1
      const zeroNoBreak = makeTrackedList(0.3, 0.2, 0.1);
      expect(computeSpawnSlotMinRatio(zeroNoBreak.list, candX, candY, 12, 0)).toBeCloseTo(0.1, 12);
      expect(zeroNoBreak.getThirdReads()).toBe(1);

      // Zero cutoff (0): DOES early-out immediately on exact 0 overlap without reading entry 2
      const zeroBreak = makeTrackedList(0.3, 0, 0.05);
      expect(computeSpawnSlotMinRatio(zeroBreak.list, candX, candY, 12, 0)).toBe(0);
      expect(zeroBreak.getThirdReads()).toBe(0);

      // Positive cutoff (0.6): entry 0 (0.9) continues, entry 1 (0.5 <= 0.6) breaks immediately before entry 2 (0.1)
      const posBreak = makeTrackedList(0.9, 0.5, 0.1);
      sqrtSpy.mockClear();
      expect(computeSpawnSlotMinRatio(posBreak.list, candX, candY, 12, 0.6)).toBeCloseTo(0.5, 12);
      expect(posBreak.getThirdReads()).toBe(0);
      expect(sqrtSpy.mock.calls.length).toBe(1);

      // 6. 20 close neighbors with no early-out -> 0 Math.hypot calls and strictly 1 Math.sqrt call
      const dense20 = Array.from({ length: 20 }, (_, i) =>
        makeNeighbor(100 + i, candX + (i + 1) * 0.9, candY + (i % 3) * 0.5, 12),
      );
      sqrtSpy.mockClear();
      const denseMin = computeSpawnSlotMinRatio(dense20, candX, candY, 12);
      expect(denseMin).toBeCloseTo(0.9 / 24, 12);
      expect(hypotSpy).not.toHaveBeenCalled();
      expect(sqrtSpy.mock.calls.length).toBe(1);
    } finally {
      hypotSpy.mockRestore();
      sqrtSpy.mockRestore();
    }
  });

  it('[Commit #74B / R35-C5-1 & R35-C2-3] grants T5 Ironspine P3 explicit chargeInterrupt (1.0s telegraph, 6% dmg, 0.75s stagger, 70u pushback) and aligns fallback lunge_surge threshold ratio to 0.1', () => {
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    const p3 = ironDef.phases[2]!;
    expect(p3.pressure?.kind).toBe('lunge_surge');
    if (p3.pressure?.kind === 'lunge_surge') {
      expect(p3.pressure.telegraphSec).toBe(1.0);
    }
    expect(p3.chargeInterrupt).toEqual({
      damageThresholdRatio: 0.06,
      staggerSec: 0.75,
      pushbackRoadUnits: 70,
    });
    expect(resolveTidebringerPhaseInterruptThresholdRatio(p3)).toBeCloseTo(0.06, 6);

    // [R35-C2-3] Any synthetic lunge_surge phase without explicit chargeInterrupt exports 0.1 matching runtime fallback
    expect(
      resolveTidebringerPhaseInterruptThresholdRatio({
        chargeInterrupt: undefined,
        ruleOverride: undefined,
        pressure: {
          kind: 'lunge_surge',
          intervalSec: 4.5,
          telegraphSec: 0.9,
          durationSec: 1.0,
          speedMultiplier: 2.0,
          surgeKnockbackResist: 0.9,
        },
      }),
    ).toBeCloseTo(0.1, 6);
    // Non-interruptible phases (heat_flare / escort_bulwark) stay 0
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ironDef.phases[0]!)).toBe(0);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ironDef.phases[1]!)).toBe(0);

    // Live T5 Ironspine P3 interrupt: 6% of 560 = 34 dmg triggers 45t (0.75s) stagger + 70u (52.5px) pushback
    const state = createSimState(7451, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      tideProvider: makeEmptyHoldProvider(),
    });
    const boss = spawnAsherFromSpec(state, makeWardenSpec(5), TURRET_X, [], 420);
    boss.entranceComplete = true;
    transitionTidebringerPhase(state, boss, ironDef, p3, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    expect(boss.chargeInterruptThresholdRatio).toBeCloseTo(0.06, 6);
    expect(boss.chargeInterruptPushbackPx).toBeCloseTo(70 * ROAD_TO_WORLD_SCALE, 6);

    boss.phaseTransitionTicks = 0;
    boss.shield = 0;
    boss.y = 420;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 40;
    boss.telegraphTotalTicks = 60;
    boss.telegraphDamageTaken = 0;

    const evs: SimEvent[] = [];
    // 33 dmg < ceil(560 * 0.06) = 34 -> does NOT interrupt yet
    expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 0, 33, evs)).toBe(false);
    // +1 dmg (= 34 total) -> interrupts with 45t stagger & 52.5px pushback!
    expect(maybeTriggerTidebringerChargeInterrupt(state, boss, 0, 1, evs)).toBe(true);
    expect(boss.chargeInterruptStaggerTicks).toBe(Math.round(0.75 * TICK_RATE));
    expect(boss.y).toBeCloseTo(420 - 70 * ROAD_TO_WORLD_SCALE, 4);
  });
});
