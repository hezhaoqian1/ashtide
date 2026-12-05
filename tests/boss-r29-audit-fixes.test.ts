import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  BARRAGE_INTERRUPT_THRESHOLD_RATIO,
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
  createSimState,
  getBossEngageY,
  getDefaultTideConfig,
  hashSimState,
  makeDataAsherSpec,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  resolveTidebringerPhaseInterruptThresholdRatio,
  spawnAsherFromSpec,
  spawnTidebringerSummons,
  stepSim,
  stepTideSpawner,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';

const TIDE_SRC_PATH = resolve(process.cwd(), 'src/sim/tide.ts');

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
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ironDef.phases[2]!)).toBe(0);
    expect(resolveTidebringerPhaseInterruptThresholdRatio(ashDef.phases[2]!)).toBe(0);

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

    // 3. Veilcaster P3 live barrage interrupt (maxShield=8% > 4%) -> live 30% backfire + 27t stagger!
    transitionTidebringerPhase(stateP2, veilP2Boss, veilDef, veilDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    expect(veilP2Boss.chargeInterruptThresholdRatio).toBeCloseTo(0.04, 6);
    const p3FullShield = veilP2Boss.maxShield; // round(1140 * 0.08) = 91
    veilP2Boss.phaseTransitionTicks = 0;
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
    expect(veilP2Boss.chargeInterruptStaggerTicks).toBe(27);

    // 4. Ironspine P3 & Ashencrown P3 (phaseCi === undefined) also receive 27t default stagger,
    //    while Breachfang P1 (explicit phaseCi) retains 54t stagger!
    const ironBoss = spawnAsherFromSpec(stateP2, makeWardenSpec(5), TURRET_X, [], 420);
    ironBoss.entranceComplete = true;
    transitionTidebringerPhase(stateP2, ironBoss, ironDef, ironDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    ironBoss.phaseTransitionTicks = 0;
    ironBoss.telegraphKind = 'lunge_surge';
    ironBoss.telegraphTicksLeft = 30;
    ironBoss.telegraphTotalTicks = 45;
    expect(
      maybeTriggerTidebringerChargeInterrupt(stateP2, ironBoss, 0, Math.ceil(ironBoss.maxHp * 0.12), []),
    ).toBe(true);
    expect(ironBoss.chargeInterruptStaggerTicks).toBe(27);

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
      maybeTriggerTidebringerChargeInterrupt(stateP2, ashBoss, 0, Math.ceil(ashBoss.maxHp * 0.12), []),
    ).toBe(true);
    expect(ashBoss.chargeInterruptStaggerTicks).toBe(27);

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
    expect(intrBoss.chargeInterruptStaggerTicks).toBe(DEFAULT_INTERRUPT_STAGGER_TICKS);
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
