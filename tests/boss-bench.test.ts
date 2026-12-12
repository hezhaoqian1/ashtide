import { describe, expect, it } from 'vitest';
import { BATCH3B_EXPANSION_CARDS } from '../src/data/cardsExpansion.ts';
import {
  CARD_BY_ID,
  FIELD_TUNING_BY_ID,
  TIDEBRINGER_BY_TIDE,
  TURRET_BY_ID,
  TURRETS,
} from '../src/data/index.ts';
import {
  BOSS_ENGAGE_Y,
  DEFAULT_ASHER_SPEC,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getActiveTidebringerRuleOverride,
  getThrottleTierSpec,
  stepSim,
  turretDefToSimSpec,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import {
  MILESTONE_BOSS_TIDES,
  chooseBotInput,
  chooseBotThrottleTier,
  formatBossBenchmarkMarkdown,
  getFieldTuningLoadoutForTide,
  getRuleCardLoadoutForTide,
  parseBossBenchCliArgs,
  runBossBenchmark,
  runSingleBossEncounter,
  selectBotTarget,
  shouldBotHoldFire,
} from '../tools/balance/boss-bench.ts';

function makeManualState(turretId: keyof typeof TURRET_BY_ID = 'ashrain'): SimState {
  const def = TURRET_BY_ID[turretId];
  const state = createSimState(777, {
    turretSpec: turretDefToSimSpec(def),
    maxHp: def.hull.maxHp,
    baseArmorShred: def.stats.armorShred,
    totalTides: 1,
    enableUpgrades: false,
  });
  state.ashers = [];
  state.tideState.pendingSpawns = [];
  return state;
}

function makeAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: DEFAULT_ASHER_SPEC.id,
    name: DEFAULT_ASHER_SPEC.name,
    archetype: 'crawler',
    x: TURRET_X,
    y: 400,
    vx: 0,
    vy: 50,
    radius: 14,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 50,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('boss-bench: progression loadouts', () => {
  it('returns exact milestone field tuning counts in scaled mode and empty in raw mode', () => {
    expect(MILESTONE_BOSS_TIDES).toEqual([5, 10, 15, 20]);

    for (const tide of MILESTONE_BOSS_TIDES) {
      expect(getFieldTuningLoadoutForTide(tide, 'raw')).toEqual([]);
    }

    const t5 = getFieldTuningLoadoutForTide(5, 'scaled');
    const t10 = getFieldTuningLoadoutForTide(10, 'scaled');
    const t15 = getFieldTuningLoadoutForTide(15, 'scaled');
    const t20 = getFieldTuningLoadoutForTide(20, 'scaled');

    expect(t5.length).toBe(2);
    expect(t10.length).toBe(4);
    expect(t15.length).toBe(6);
    expect(t20.length).toBe(9);

    for (const [tide, loadout] of [
      [5, t5],
      [10, t10],
      [15, t15],
      [20, t20],
    ] as const) {
      const counts = new Map<string, number>();
      for (const id of loadout) {
        const def = FIELD_TUNING_BY_ID[id];
        expect(def).toBeDefined();
        expect(tide).toBeGreaterThanOrEqual(def?.minTide ?? 1);
        const next = (counts.get(id) ?? 0) + 1;
        counts.set(id, next);
        if (def?.maxStacks !== undefined) {
          expect(next).toBeLessThanOrEqual(def.maxStacks);
        }
      }
    }
  });
});

describe('boss-bench: tactical aiming and throttle bot', () => {
  it('enforces exact aim priority: (1) lunge_surge boss > (2) tether escorts > (3) near-wall / spitters > (4) boss / closest', () => {
    const state = makeManualState('ashrain');

    const boss = makeAsher({
      id: 1,
      kind: 'tidebringer-veilcaster',
      name: '灰幕铸潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 46,
      hp: 500,
      maxHp: 648,
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
      activeTetherCount: 1,
      telegraphKind: 'lunge_surge',
    });
    const tetherEscort = makeAsher({
      id: 2,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: TURRET_X - 80,
      y: 380,
      summonerBossId: boss.id,
    });
    const nearWall = makeAsher({
      id: 3,
      kind: 'cinder-dart',
      archetype: 'sprinter',
      x: TURRET_X + 60,
      y: 720,
    });
    const spitter = makeAsher({
      id: 4,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X - 110,
      y: 325,
      stopRange: 495,
    });
    const regular = makeAsher({
      id: 5,
      kind: 'ash-dragger',
      archetype: 'crawler',
      x: TURRET_X + 20,
      y: 550,
    });

    state.ashers = [regular, spitter, nearWall, tetherEscort, boss];

    // (1) Boss telegraphing lunge_surge takes highest priority
    expect(selectBotTarget(state)?.id).toBe(boss.id);

    // (2) Without lunge_surge telegraph, active shield tether escort takes priority over near-wall/spitter
    boss.telegraphKind = null;
    expect(selectBotTarget(state)?.id).toBe(tetherEscort.id);

    // (3a) Once tether is snapped, urgent near-wall (y > 680) takes priority
    boss.activeTetherCount = 0;
    expect(selectBotTarget(state)?.id).toBe(nearWall.id);

    // (3b) Without near-wall threats, ranged spitter takes priority over boss
    nearWall.hp = 0;
    expect(selectBotTarget(state)?.id).toBe(spitter.id);

    // (4a) Without near-wall or spitters, focus the engageable boss
    spitter.hp = 0;
    expect(selectBotTarget(state)?.id).toBe(boss.id);

    // (4b) If boss is staggered or still entering, fall back to closest engageable threat
    boss.phaseTransitionTicks = 15;
    expect(selectBotTarget(state)?.id).toBe(regular.id);

    boss.phaseTransitionTicks = 0;
    boss.entranceComplete = false;
    boss.y = BOSS_ENGAGE_Y - 20;
    expect(selectBotTarget(state)?.id).toBe(regular.id);

    // No engageable enemies -> idle holdFire: false and throttleTier: 0 (no phantom upgrade heat)
    state.turret.heat = 10;
    state.ashers = [
      makeAsher({ id: 9, y: TOP_ENGAGE_Y - 30, radius: 12 }),
    ];
    const idleInput = chooseBotInput(state);
    expect(idleInput.holdFire).toBe(false);
    expect(idleInput.aimX).toBe(TURRET_X);
    expect(idleInput.throttleTier).toBe(0);
  });

  it('matches engine range reach exactly (no phantom muzzle bonus on mawbore) and selects tether escorts transitively regardless of array order', () => {
    // Mawbore range = 760 world px (TURRET_Y = 860 -> min reachable center = 860 - (760 + 4.5 + 14) = 81.5)
    const mawState = makeManualState('mawbore');
    const specRange = mawState.turret.spec.range!;
    const outOfReachY = mawState.turret.y - (specRange + 25); // inside old +34px muzzle over-reach, outside real range
    const outOfReach = makeAsher({ id: 30, x: TURRET_X, y: outOfReachY, radius: 14 });
    expect(outOfReach.y + outOfReach.radius).toBeGreaterThan(TOP_ENGAGE_Y);
    mawState.ashers = [outOfReach];
    expect(selectBotTarget(mawState)).toBeNull();
    expect(chooseBotInput(mawState).holdFire).toBe(false);

    const inReach = makeAsher({ id: 31, x: TURRET_X, y: mawState.turret.y - (specRange - 10), radius: 14 });
    mawState.ashers = [outOfReach, inReach];
    expect(selectBotTarget(mawState)?.id).toBe(inReach.id);

    // Transitivity & permutation invariance for tethered escorts (A y=400 dur=100, B y=370 dur=50, C y=340 dur=20)
    const tState = makeManualState('ashrain');
    const boss = makeAsher({
      id: 100,
      kind: 'tidebringer-veilcaster',
      isBoss: true,
      entranceComplete: true,
      activeTetherCount: 3,
      y: 320,
      radius: 46,
    });
    const escA = makeAsher({ id: 101, y: 400, hp: 100, shield: 0, summonerBossId: boss.id });
    const escB = makeAsher({ id: 102, y: 370, hp: 50, shield: 0, summonerBossId: boss.id });
    const escC = makeAsher({ id: 103, y: 340, hp: 20, shield: 0, summonerBossId: boss.id });
    const perms = [
      [boss, escA, escB, escC],
      [boss, escA, escC, escB],
      [boss, escB, escA, escC],
      [boss, escB, escC, escA],
      [boss, escC, escA, escB],
      [boss, escC, escB, escA],
    ];
    const pickedIds = new Set<number>();
    for (const order of perms) {
      tState.ashers = order;
      const picked = selectBotTarget(tState);
      expect(picked).not.toBeNull();
      pickedIds.add(picked!.id);
    }
    expect(pickedIds.size).toBe(1);
    expect([...pickedIds][0]).toBe(escA.id);
  });

  it('leads moving targets for delayed_mortar (cinderlob) clamped inside road bounds', () => {
    const state = makeManualState('cinderlob');
    const runner = makeAsher({
      id: 11,
      x: TURRET_X + 10,
      y: 500,
      vx: 0,
      vy: 100,
    });
    state.ashers = [runner];

    const input = chooseBotInput(state);
    expect(input.holdFire).toBe(true);
    expect(input.aimX).toBeCloseTo(runner.x, 5);
    expect(input.aimY).toBeCloseTo(500 + 100 * (state.turret.spec.fuseSec ?? 0.5), 5);
  });

  it('surfs the 70%-90% Redline zone and drops to tier 0 on heat_flare telegraph above 65% heat', () => {
    const state = makeManualState('ashrain');
    state.turret.spec = { ...state.turret.spec, maxHeat: 100 };

    state.turret.heat = 40;
    expect(chooseBotThrottleTier(state)).toBe(3);

    state.turret.heat = 71;
    expect(chooseBotThrottleTier(state)).toBe(3);

    state.turret.heat = 74;
    expect(chooseBotThrottleTier(state)).toBe(2);

    state.turret.heat = 80;
    expect(chooseBotThrottleTier(state)).toBe(1);

    state.turret.heat = 85;
    expect(chooseBotThrottleTier(state)).toBe(0);

    // Boss telegraphing heat_flare -> preemptive tier 0 when heatRatio > 0.65
    state.ashers = [
      makeAsher({
        id: 20,
        isBoss: true,
        entranceComplete: true,
        y: 450,
        telegraphKind: 'heat_flare',
      }),
    ];
    state.turret.heat = 65;
    expect(chooseBotThrottleTier(state)).toBe(3);
    state.turret.heat = 66;
    expect(chooseBotThrottleTier(state)).toBe(0);
  });

  it('steps down heavy heat-per-shot weapons before single-shot overheat', () => {
    const state = makeManualState('cinderlob');
    state.turret.spec = { ...state.turret.spec, maxHeat: 100, heatPerShot: 22.5 };
    // At heat=65, tier 3 (+42.75) would exceed 100; guard should step down to tier 2 (+27 -> 92)
    state.turret.heat = 65;
    expect(chooseBotThrottleTier(state)).toBe(2);
    // At heat=80, even tier 1 (+22.5) would overheat; guard steps down to tier 0 (+10.125 -> 90.125)
    state.turret.heat = 80;
    expect(chooseBotThrottleTier(state)).toBe(0);
  });

  it('[R18-1] prioritizes universal 10% fallback interrupts (Veilcaster ranged_barrage & Ironspine/Ashencrown P3 lunge_surge) in aim and throttle', () => {
    const state = makeManualState('ashrain');
    state.turret.spec = { ...state.turret.spec, maxHeat: 100, heatPerShot: 1 };

    const nearWall = makeAsher({
      id: 41,
      kind: 'cinder-dart',
      archetype: 'sprinter',
      x: TURRET_X + 40,
      y: 720,
    });
    const veilcaster = makeAsher({
      id: 42,
      kind: 'tidebringer-veilcaster',
      name: '灰幕铸潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 360,
      radius: 46,
      hp: 600,
      maxHp: 648,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      activeTetherCount: 0,
      telegraphKind: 'ranged_barrage',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0,
    });

    state.ashers = [nearWall, veilcaster];
    expect(selectBotTarget(state)?.id).toBe(veilcaster.id);

    // At 87% heat (> 85% normal cooldown threshold, < 90% interrupt burst ceiling), bot stays aggressive (>= 2)
    state.turret.heat = 87;
    expect(chooseBotThrottleTier(state)).toBeGreaterThanOrEqual(2);

    // T5 Ironspine P3 / T20 Ashencrown P3 lunge_surge (universal 10% fallback, chargeInterruptThresholdRatio === 0)
    const ironspineP3 = makeAsher({
      id: 43,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 44,
      hp: 150,
      maxHp: 560,
      isBoss: true,
      formIndex: 3,
      entranceComplete: true,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0,
    });
    state.ashers = [nearWall, ironspineP3];
    expect(selectBotTarget(state)?.id).toBe(ironspineP3.id);
    expect(chooseBotThrottleTier(state)).toBeGreaterThanOrEqual(2);

    const ashencrownP3 = makeAsher({
      id: 44,
      kind: 'tidebringer-ashencrown',
      name: '终烬执潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 51,
      hp: 2000,
      maxHp: 7200,
      isBoss: true,
      formIndex: 3,
      entranceComplete: true,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0,
    });
    state.ashers = [nearWall, ashencrownP3];
    expect(selectBotTarget(state)?.id).toBe(ashencrownP3.id);
    expect(chooseBotThrottleTier(state)).toBeGreaterThanOrEqual(2);
  });
});

describe('boss-bench: real engine encounters, determinism, and formatting', () => {
  it('runs deterministic Tide 5 Ironspine encounters with reproducible fingerprint and filter-independent seeds', () => {
    const reportA = runBossBenchmark({
      tides: [5],
      runs: 2,
      seed: 20261129,
      turret: 'all',
      mode: 'scaled',
    });
    const reportB = runBossBenchmark({
      tides: [5],
      runs: 2,
      seed: 20261129,
      turret: 'all',
      mode: 'scaled',
    });
    const reportDiffSeed = runBossBenchmark({
      tides: [5],
      runs: 2,
      seed: 123456,
      turret: 'all',
      mode: 'scaled',
    });
    const reportSingleTurret = runBossBenchmark({
      tides: [5],
      runs: 2,
      seed: 20261129,
      turret: 'ashrain',
      mode: 'scaled',
    });

    expect(reportA.fingerprintHash).toBe(reportB.fingerprintHash);
    expect(reportA.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(reportA.fingerprintHash).not.toBe(reportDiffSeed.fingerprintHash);
    expect(reportA.totalEncounters).toBe(TURRETS.length * 2);
    expect(reportA.byTide.length).toBe(1);
    expect(reportA.byTideAndTurret.length).toBe(TURRETS.length);

    const tide5 = reportA.byTide[0]!;
    expect(tide5.tideNumber).toBe(5);
    expect(tide5.bossId).toBe(TIDEBRINGER_BY_TIDE[5]?.id);
    expect(tide5.isCanonicalTidebringer).toBe(true);
    expect(tide5.tuningLoadout.length).toBe(2);
    expect(tide5.phase2ReachRate).toBe(1);
    expect(tide5.phase3ReachRate).toBe(1);
    expect(tide5.avgBossTtkSec).not.toBeNull();
    expect(tide5.avgBossTtkSec!).toBeGreaterThan(0);
    expect(tide5.avgTetherBreakSec).toBeNull();
    expect(tide5.avgBarrageCount).toBe(0);
    expect(tide5.maxPeakConcurrentAshers).toBeGreaterThan(10);

    // Filter-independent seed verification: ashrain rows must be identical
    const fullAshrainRuns = reportA.runs.filter((r) => r.turretId === 'ashrain');
    expect(reportSingleTurret.runs).toEqual(fullAshrainRuns);

    // Markdown output structure verification
    const md = formatBossBenchmarkMarkdown(reportA, 42);
    expect(md).toContain('## Ashtide Headless Tidebringer Benchmark');
    expect(md).toContain('### Per-Tide Aggregate');
    expect(md).toContain('### Tide × Turret Breakdown');
    expect(md).toContain('`tidebringer-ironspine`');
    expect(md).toContain('barrel-rifling');
    expect(md).toContain('42ms');
    expect(md).toContain('—');
  }, 15_000);

  it('tracks Tide 10 Veilcaster shield tether breaks, ranged barrages, and scaled vs raw tunings', () => {
    const tideReelReport = runBossBenchmark({
      tides: [10],
      runs: 1,
      seed: 20261129,
      turret: 'tidereel',
      mode: 'scaled',
    });
    const tideReelRun = tideReelReport.runs[0]!;
    expect(tideReelReport.byTide[0]!.bossId).toBe('tidebringer-veilcaster');
    expect(tideReelRun.appliedTunings.length).toBe(4);
    expect(tideReelRun.reachedPhase2).toBe(true);
    expect(tideReelRun.tetherBreakSec).not.toBeNull();
    expect(tideReelRun.tetherBreakSec!).toBeGreaterThan(0);
    // With T9-T20 escort roster + R23-1 bot throttle, tidereel may interrupt Veilcaster barrages cleanly
    expect(tideReelRun.barrageCount + tideReelRun.chargeInterruptCount).toBeGreaterThanOrEqual(1);
    expect(tideReelRun.hullDamageTaken).toBe(tideReelRun.startingMaxHp - tideReelRun.remainingHp);

    const ashlanceT10Report = runBossBenchmark({
      tides: [10],
      runs: 1,
      seed: 20261129,
      turret: 'ashlance',
      mode: 'scaled',
    });
    // [R29-S1] With Veilcaster 4% ranged_barrage interrupt threshold, ashlance can interrupt barrages cleanly
    expect(
      ashlanceT10Report.runs[0]!.barrageCount + ashlanceT10Report.runs[0]!.chargeInterruptCount,
    ).toBeGreaterThanOrEqual(1);

    const mawScaled = runBossBenchmark({
      tides: [10],
      runs: 1,
      seed: 20261129,
      turret: 'mawbore',
      mode: 'scaled',
    });
    const mawRaw = runBossBenchmark({
      tides: [10],
      runs: 1,
      seed: 20261129,
      turret: 'mawbore',
      mode: 'raw',
    });
    expect(mawScaled.runs[0]!.bossKilled).toBe(true);
    expect(mawScaled.runs[0]!.tideCleared).toBe(true);
    expect(mawScaled.runs[0]!.bossTtkSec).not.toBeNull();
    expect(mawRaw.runs[0]!.appliedTunings).toEqual([]);
    expect(mawScaled.runs[0]!.appliedTunings.length).toBe(4);
    // Paired experiment: raw & scaled share exact encounter seed
    expect(mawScaled.runs[0]!.runSeed).toBe(mawRaw.runs[0]!.runSeed);
  });

  it('applies hull_plating tuning on Tide 15 scaled mode and computes hullDamageTaken from post-tuning maxHp', () => {
    const report = runBossBenchmark({
      tides: [15],
      runs: 1,
      seed: 20261129,
      turret: 'mawbore',
      mode: 'scaled',
      maxTicks: 180,
    });
    const run = report.runs[0]!;
    expect(run.appliedTunings.length).toBe(6);
    expect(run.appliedTunings).toContain('tuning-bulkhead-brace');
    const braceEffect = FIELD_TUNING_BY_ID['tuning-bulkhead-brace']!.effect;
    const expectedHullPlatingBonus =
      braceEffect.kind === 'hull_plating' ? braceEffect.maxHpBonus : 0;
    const braceCount = run.appliedTunings.filter((id) => id === 'tuning-bulkhead-brace').length;
    expect(braceCount).toBeGreaterThanOrEqual(1);
    expect(run.startingMaxHp).toBe(
      TURRET_BY_ID.mawbore.hull.maxHp + expectedHullPlatingBonus * braceCount,
    );
    expect(run.timedOut).toBe(true);
    expect(run.durationSec).toBeCloseTo(180 / TICK_RATE, 6);
    expect(run.bossKilled).toBe(false);
    expect(run.tideCleared).toBe(false);
    expect(run.bossTtkSec).toBeNull();
  });

  it('handles non-boss tides and deduplicates tide lists cleanly without NaN', () => {
    const report = runBossBenchmark({
      tides: [1, 1],
      runs: 1,
      seed: 20261129,
      turret: 'ashrain',
      mode: 'scaled',
    });
    expect(report.tides).toEqual([1]);
    expect(report.byTide[0]!.bossId).toBe('none');
    expect(report.byTide[0]!.isCanonicalTidebringer).toBe(false);
    expect(report.runs[0]!.bossKilled).toBe(false);
    expect(report.runs[0]!.bossTtkSec).toBeNull();
    expect(report.runs[0]!.tideCleared).toBe(true);
    expect(Number.isNaN(report.byTide[0]!.avgHullDamageTaken)).toBe(false);
    const md = formatBossBenchmarkMarkdown(report);
    expect(md).toContain('(`none`)');
    expect(md).not.toContain('(`none`*)');
    expect(md).not.toContain('fallback warden');
  });
});

describe('boss-bench: CLI argument parsing and option validation', () => {
  it('parses valid CLI flags cleanly', () => {
    expect(
      parseBossBenchCliArgs([
        '--tide=5,10',
        '--runs=6',
        '--seed=20261129',
        '--turret=ashrain',
        '--mode=raw',
        '--max-ticks=3600',
      ]),
    ).toEqual({
      tides: [5, 10],
      runs: 6,
      seed: 20261129,
      turret: 'ashrain',
      mode: 'raw',
      maxTicks: 3600,
    });

    expect(parseBossBenchCliArgs(['--tide=all', '--turret=all', '--mode=scaled'])).toEqual({
      tides: MILESTONE_BOSS_TIDES,
      turret: 'all',
      mode: 'scaled',
    });
  });

  it('rejects invalid CLI flags and out-of-range options', () => {
    expect(() => parseBossBenchCliArgs(['--tide=0'])).toThrow();
    expect(() => parseBossBenchCliArgs(['--tide=abc'])).toThrow();
    expect(() => parseBossBenchCliArgs(['--tide='])).toThrow();
    expect(() => parseBossBenchCliArgs(['--runs=0'])).toThrow();
    expect(() => parseBossBenchCliArgs(['--seed=NaN'])).toThrow();
    expect(() => parseBossBenchCliArgs(['--turret=unknown'])).toThrow();
    expect(() => parseBossBenchCliArgs(['--mode=turbo'])).toThrow();
    expect(() => parseBossBenchCliArgs(['--unknown=1'])).toThrow();

    expect(() => runBossBenchmark({ tides: [] })).toThrow(RangeError);
    expect(() => runBossBenchmark({ tides: [0] })).toThrow(RangeError);
    expect(() => runBossBenchmark({ runs: 0 })).toThrow(RangeError);
    expect(() => runBossBenchmark({ seed: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => runBossBenchmark({ maxTicks: 0 })).toThrow(RangeError);

    // Direct runSingleBossEncounter parameter validation & -0 seed normalization
    expect(() => runSingleBossEncounter(0, TURRET_BY_ID.ashrain, 0, 1, 'scaled')).toThrow(RangeError);
    expect(() => runSingleBossEncounter(Number.NaN, TURRET_BY_ID.ashrain, 0, 1, 'scaled')).toThrow(RangeError);
    expect(() => runSingleBossEncounter(5, TURRET_BY_ID.ashrain, -1, 1, 'scaled')).toThrow(RangeError);
    expect(() => runSingleBossEncounter(5, TURRET_BY_ID.ashrain, 0, Number.NaN, 'scaled')).toThrow(RangeError);
    expect(() =>
      runSingleBossEncounter(5, TURRET_BY_ID.ashrain, 0, 1, 'turbo' as 'scaled'),
    ).toThrow(RangeError);
    expect(() => runSingleBossEncounter(5, TURRET_BY_ID.ashrain, 0, 1, 'scaled', 0)).toThrow(RangeError);

    const negZeroParsed = parseBossBenchCliArgs(['--seed=-0']);
    expect(Object.is(negZeroParsed.seed, 0)).toBe(true);
    const negZeroReport = runBossBenchmark({ tides: [1], runs: 1, seed: -0, turret: 'ashrain', maxTicks: 10 });
    expect(Object.is(negZeroReport.baseSeed, 0)).toBe(true);

    // Non-finite tideNumber guard on getFieldTuningLoadoutForTide (prevents unbounded loop)
    expect(getFieldTuningLoadoutForTide(Number.POSITIVE_INFINITY, 'scaled')).toEqual([]);
    expect(getFieldTuningLoadoutForTide(Number.NEGATIVE_INFINITY, 'scaled')).toEqual([]);
    expect(getFieldTuningLoadoutForTide(Number.NaN, 'scaled')).toEqual([]);

    // Tide 20 scaled rule-card loadout preserves T5/T10/T15/raw untouched and respects turret exclusions
    expect(getRuleCardLoadoutForTide(5, 'scaled', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(10, 'scaled', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(15, 'scaled', 'ridgebreaker')).toEqual([]);
    expect(getRuleCardLoadoutForTide(19, 'scaled', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(-20, 'scaled', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(20, 'raw', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(Number.NaN, 'scaled', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(Number.POSITIVE_INFINITY, 'scaled', 'ashrain')).toEqual([]);
    expect(getRuleCardLoadoutForTide(Number.NEGATIVE_INFINITY, 'scaled', 'ashrain')).toEqual([]);
    for (const turret of TURRETS) {
      const cards = getRuleCardLoadoutForTide(20, 'scaled', turret.id);
      expect(cards.length).toBe(8);
      const seenGroups = new Set<string>();
      for (const cardId of cards) {
        const card = CARD_BY_ID[cardId];
        expect(card).toBeDefined();
        expect(card!.draftPolicy.excludedTurrets?.includes(turret.id)).not.toBe(true);
        if (card!.draftPolicy.exclusiveGroup !== undefined) {
          expect(seenGroups.has(card!.draftPolicy.exclusiveGroup)).toBe(false);
          seenGroups.add(card!.draftPolicy.exclusiveGroup);
        }
      }
    }

    // Tide 20 scaled vs raw metrics & Markdown reporting fidelity
    const t20Scaled = runBossBenchmark({
      tides: [20],
      runs: 1,
      seed: 20261129,
      turret: 'ashrain',
      mode: 'scaled',
      maxTicks: 10,
    });
    const t20Raw = runBossBenchmark({
      tides: [20],
      runs: 1,
      seed: 20261129,
      turret: 'ashrain',
      mode: 'raw',
      maxTicks: 10,
    });
    expect(t20Scaled.runs[0]!.appliedRuleCards.length).toBe(8);
    expect(t20Scaled.runs[0]!.appliedRuleCards).toContain('survival-ablative-plates');
    const braceHp =
      FIELD_TUNING_BY_ID['tuning-bulkhead-brace']!.effect.kind === 'hull_plating'
        ? FIELD_TUNING_BY_ID['tuning-bulkhead-brace']!.effect.maxHpBonus
        : 0;
    const expectedAegisHp = Math.max(1, Math.round((TURRET_BY_ID.ashrain.hull.maxHp + braceHp) * 0.9));
    expect(t20Scaled.runs[0]!.startingMaxHp).toBe(expectedAegisHp);
    expect(t20Raw.runs[0]!.appliedRuleCards).toEqual([]);
    expect(t20Raw.runs[0]!.startingMaxHp).toBe(TURRET_BY_ID.ashrain.hull.maxHp);
    const t20Md = formatBossBenchmarkMarkdown(t20Scaled);
    expect(t20Md).toContain('**Rule Card Loadouts** (`applyUpgradeCard`): T20=+8 rule cards/turret');
    const t20RawMd = formatBossBenchmarkMarkdown(t20Raw);
    expect(t20RawMd).not.toContain('Rule Card Loadouts');
  });

  it('[R22-2] boss-bench bot prioritizes imminent #10 flare-skitter & #9 ash-warder Bulwark emitters and reserves thermal headroom against breaching heat threats', () => {
    const state = makeManualState('ashrain');
    const boss = makeAsher({
      id: 10,
      kind: 'tidebringer-ashencrown',
      name: '终烬执潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 520,
      radius: 51,
      hp: 4000,
      maxHp: 7200,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
    });
    const warder = makeAsher({
      id: 11,
      kind: 'ash-warder',
      name: '灰幕护卫',
      archetype: 'armored',
      x: TURRET_X - 82,
      y: 540,
      radius: 20,
      hp: 115,
      maxHp: 115,
      shield: 77,
      maxShield: 77,
      bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
    });
    const skitter = makeAsher({
      id: 12,
      kind: 'flare-skitter',
      name: '燃爆疾虫',
      archetype: 'sprinter',
      x: TURRET_X + 80,
      y: 540, // < URGENT_NEAR_WALL_Y (680), but >= 520 imminent self-destruct bomber!
      radius: 11,
      hp: 42,
      maxHp: 42,
      turretHeatOnHit: 10,
      selfDestructOnAttack: true,
    });
    const regularSpitter = makeAsher({
      id: 13,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X - 120,
      y: 325,
      stopRange: 495,
    });
    const scorchHexer = makeAsher({
      id: 14,
      kind: 'scorch-hexer',
      archetype: 'spitter',
      x: TURRET_X + 120,
      y: 325,
      stopRange: 405,
      turretHeatOnHit: 9,
    });

    // 1. Imminent #10 flare-skitter at y=540 beats warder, spitters & non-telegraphing Boss
    state.ashers = [boss, warder, skitter, regularSpitter, scorchHexer];
    expect(selectBotTarget(state)?.id).toBe(skitter.id);

    // 2. Without imminent skitter, active spitters beat warder (#8 scorch-hexer first), and #9 ash-warder beats non-telegraphing Boss
    state.ashers = [boss, warder, regularSpitter, scorchHexer];
    expect(selectBotTarget(state)?.id).toBe(scorchHexer.id);
    state.ashers = [boss, warder];
    expect(selectBotTarget(state)?.id).toBe(warder.id);

    // 3. Active Boss interrupt telegraph still overrides both warder & mid-road skitter
    boss.telegraphKind = 'ranged_barrage';
    state.ashers = [boss, warder, skitter];
    expect(selectBotTarget(state)?.id).toBe(boss.id);
    boss.telegraphKind = null;

    // 4. Thermal spitter (#8 scorch-hexer) beats regular ember-spitter at equal Y
    state.ashers = [boss, regularSpitter, scorchHexer];
    expect(selectBotTarget(state)?.id).toBe(scorchHexer.id);

    // 5. Throttle thermal reserve: when an imminent flare-skitter (+10 heat) is at y=600 and heat is 83/100,
    //    drop preemptively to tier 0 instead of firing into overheat lockout
    const closeSkitter = { ...skitter, y: 600 };
    state.ashers = [boss, closeSkitter];
    state.turret.heat = state.turret.spec.maxHeat * 0.83;
    expect(chooseBotThrottleTier(state)).toBe(0);
  });

  it('[R23-1] accounts for T20 Law 3 redline_brinkmanship heatPerShotMultiplier, missing-HP adrenaline heat scaling, and active Boss heat_flare turretHeatAdd so single shots never slam into overheat', () => {
    // 1. T20 P3 Ashencrown Law 3 (1.18x heatPerShotMultiplier): ridgebreaker (heatPerShot=18) at heat=75
    //    Tier 2 adds 18 * 1.15 * 1.18 = 24.426 -> 99.43 (>= 97 ceiling / overheat risk); bot must step down so nextHeat < 97
    const rbState = makeManualState('ridgebreaker');
    const ashenP3 = makeAsher({
      id: 2301,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      name: '终烬执潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 360,
      radius: 51,
      hp: 2000,
      maxHp: 7200,
      isBoss: true,
      formIndex: 3,
      entranceComplete: true,
    });
    rbState.ashers = [ashenP3];
    rbState.turret.heat = 75;
    const rbTier = chooseBotThrottleTier(rbState);
    const rbActualNextHeat =
      75 + rbState.turret.spec.heatPerShot * getThrottleTierSpec(rbTier).heatPerShotMult * 1.18;
    expect(rbActualNextHeat, '[R23-1] ridgebreaker Law 3 shot must stay below 97 heat ceiling').toBeLessThan(97);

    // 2. Missing-HP adrenaline heat scaling (missingHpHeatPer10Pct): ashlance at 50% HP (+50% heatPerShot) & heat=74
    const alState = makeManualState('ashlance');
    alState.hp = alState.maxHp * 0.5;
    alState.cardMods.missingHpHeatPer10Pct = 0.06; // 5 * 0.06 = +30% heatPerShot
    alState.ashers = [ashenP3];
    alState.turret.heat = 74;
    const alTier = chooseBotThrottleTier(alState);
    const alActualNextHeat =
      74 +
      alState.turret.spec.heatPerShot *
        getThrottleTierSpec(alTier).heatPerShotMult *
        1.18 *
        (1 + 5 * 0.06);
    expect(alActualNextHeat, '[R23-1] ashlance Law 3 + missing-HP shot must not overheat').toBeLessThan(
      alState.turret.spec.maxHeat,
    );

    // 3. T15 Breachfang P2 heat_flare (+16 turretHeatAdd) at heat=64 (below old 0.65 cutoff):
    //    ridgebreaker firing tier 2/3 (+20.7..24.3) + 16 flare = 100+ OH! Must reserve flare heat & stay < 100.
    const flareState = makeManualState('ridgebreaker');
    const breachP2 = makeAsher({
      id: 2302,
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      name: '蚀壁冲潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 49,
      hp: 1500,
      maxHp: 3520,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 1,
    });
    flareState.ashers = [breachP2];
    flareState.turret.heat = 64;
    const flareTier = chooseBotThrottleTier(flareState);
    const heatAfterShotAndFlare =
      64 + flareState.turret.spec.heatPerShot * getThrottleTierSpec(flareTier).heatPerShotMult + 16;
    expect(
      heatAfterShotAndFlare,
      '[R23-1] shot + active Breachfang P2 heat_flare (+16) must stay strictly below maxHeat',
    ).toBeLessThan(flareState.turret.spec.maxHeat);
  });

  it('[R24-2] boss-bench selectBotTarget prioritizes enraged #12 kiln-ram (y>=540) and approaching #11 cinder-brood (y>=460/560) before non-telegraphing Boss while keeping Boss interrupt telegraphs #1', () => {
    const state = makeManualState('ashlance');
    const boss = makeAsher({
      id: 2400,
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      name: '蚀壁冲潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 360,
      radius: 49,
      hp: 2000,
      maxHp: 3520,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      telegraphKind: null,
    });
    const enragedRam = makeAsher({
      id: 2401,
      kind: 'kiln-ram',
      archetype: 'armored',
      x: TURRET_X - 70,
      y: 560,
      hp: 100,
      maxHp: 220,
      enraged: true,
    });
    const brood = makeAsher({
      id: 2402,
      kind: 'cinder-brood',
      archetype: 'splitter',
      x: TURRET_X + 70,
      y: 500,
      hp: 140,
      maxHp: 140,
      shield: 50,
      maxShield: 50,
      splitIntoId: 'cinder-dart',
      splitCount: 2,
    });
    const spitter = makeAsher({
      id: 2403,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: TURRET_X + 120,
      y: 325,
      stopRange: 495,
    });

    // 1. Enraged #12 kiln-ram at y=560 enters urgent intercept tier (beats spitter, brood, and non-telegraphing Boss)
    state.ashers = [boss, spitter, brood, enragedRam];
    expect(selectBotTarget(state)?.id, '[R24-2] enraged #12 kiln-ram at y=560 intercepted urgently').toBe(
      enragedRam.id,
    );

    // 2. Without enraged ram or spitter, approaching #11 cinder-brood at y=500 beats non-telegraphing Boss so its 2x darts split away from wall
    state.ashers = [boss, brood];
    expect(selectBotTarget(state)?.id, '[R24-2] approaching #11 cinder-brood at y=500 intercepted before Boss').toBe(
      brood.id,
    );

    // 3. Close #11 cinder-brood at y=580 enters urgent intercept tier even ahead of backline spitter
    const closeBrood = { ...brood, y: 580 };
    state.ashers = [boss, spitter, closeBrood];
    expect(selectBotTarget(state)?.id, '[R24-2] close #11 cinder-brood at y=580 preempts backline spitter').toBe(
      closeBrood.id,
    );

    // 4. Boss interrupt telegraph (lunge_surge / ranged_barrage) still holds Priority (1) above enraged ram & brood
    boss.telegraphKind = 'lunge_surge';
    state.ashers = [boss, enragedRam, closeBrood];
    expect(selectBotTarget(state)?.id, '[R24-2] Boss interrupt telegraph remains Priority #1').toBe(boss.id);
  });

  it('[R26-S2] chooseBotInput releases holdFire (false) at Tier 0 to prevent self-overheat under T20 Law 1 (0.82x cooling), Law 3 (1.18x heat), and preemptive heat_flare', () => {
    // 1. T20 Law 1 (thermal_suppression, 0.82x cooling) at 96% maxHeat where even Tier 0 shot pushes over maxHeat
    const law1State = makeManualState('cinderlob');
    const ashenP1 = makeAsher({
      id: 2601,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      name: '终烬执潮者',
      archetype: 'warden',
      x: TURRET_X,
      y: 380,
      radius: 51,
      hp: 4500,
      maxHp: 4500,
      isBoss: true,
      formIndex: 1,
      entranceComplete: true,
    });
    law1State.ashers = [ashenP1];
    expect(getActiveTidebringerRuleOverride(law1State)?.kind).toBe('thermal_suppression');
    law1State.turret.heat = law1State.turret.spec.maxHeat * 0.96;
    law1State.turret.fireCooldown = 0;

    expect(chooseBotThrottleTier(law1State)).toBe(0);
    const law1Input = chooseBotInput(law1State);
    expect(
      law1Input.holdFire,
      '[R26-S2] at 96% maxHeat under T20 Law 1 where Tier 0 shot overheats, holdFire MUST be false',
    ).toBe(false);

    // Stepping with chooseBotInput must cool cleanly without entering overheat lockout
    const startHeat = law1State.turret.heat;
    for (let t = 0; t < 10; t += 1) {
      stepSim(law1State, chooseBotInput(law1State));
      expect(law1State.turret.overheated, '[R26-S2] bot must never self-overheat during Law 1 cooling').toBe(false);
    }
    expect(law1State.turret.heat).toBeLessThan(startHeat);

    // 2. Under Law 1 + missing-HP adrenaline where Tier 0 continuous fire exceeds 0.82x passive cooling,
    //    cooling down from >= 85% must release holdFire so heat drops instead of climbing to 100%
    const adState = makeManualState('ashrain');
    expect(applyUpgradeCard(adState, 'survival-redline-adrenaline')).toBe(true);
    adState.hp = adState.maxHp * 0.4; // 60% missing HP -> +78% fireRate & +48% heatPerShot
    adState.ashers = [{ ...ashenP1 }];
    adState.turret.heat = adState.turret.spec.maxHeat * 0.88;
    expect(chooseBotThrottleTier(adState)).toBe(0);
    expect(
      chooseBotInput(adState).holdFire,
      '[R26-S2] Law 1 + adrenaline where Tier 0 net heat > 0 must release holdFire at >= 85% heat',
    ).toBe(false);

    // 3. T20 Law 3 (redline_brinkmanship, 1.18x heatPerShot) at 94% maxHeat on ridgebreaker
    const law3State = makeManualState('ridgebreaker');
    const ashenP3 = { ...ashenP1, id: 2602, formIndex: 3 as const, hp: 1400 };
    law3State.ashers = [ashenP3];
    expect(getActiveTidebringerRuleOverride(law3State)?.kind).toBe('redline_brinkmanship');
    law3State.turret.heat = law3State.turret.spec.maxHeat * 0.94;
    expect(chooseBotThrottleTier(law3State)).toBe(0);
    expect(
      chooseBotInput(law3State).holdFire,
      '[R26-S2] Law 3 1.18x shot heat exceeding safe ceiling at Tier 0 must release holdFire',
    ).toBe(false);

    // 4. Preemptive heat_flare cooling when heatRatio > 0.65
    const flareState = makeManualState('ashrain');
    flareState.ashers = [{ ...ashenP1, id: 2603, telegraphKind: 'heat_flare', telegraphTicksLeft: 30 }];
    flareState.turret.heat = flareState.turret.spec.maxHeat * 0.72;
    expect(chooseBotThrottleTier(flareState)).toBe(0);
    expect(
      chooseBotInput(flareState).holdFire,
      '[R26-S2] preemptive Boss heat_flare at > 65% heat must release holdFire to shed heat rapidly',
    ).toBe(false);
  });

  it('[R26-S3] chooseBotInput releases holdFire to cash in Manual Vent Barrier (+20 shield) when survival-emergency-purge-shield is armed with no urgent threat or boss interrupt', () => {
    const state = makeManualState('ashrain');
    expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);

    const midRoadEnemy = makeAsher({
      id: 2610,
      kind: 'slag-carapace',
      archetype: 'armored',
      x: TURRET_X,
      y: 360,
      vy: 0,
      speed: 0,
      hp: 800,
      maxHp: 800,
    });
    state.ashers = [midRoadEnemy];
    state.turret.heat = state.turret.spec.maxHeat * 0.62;
    state.cardMods.ventBarrierArmed = true;
    state.cardMods.ventBarrierHp = 0;
    state.cardMods.ventBarrierGrantsInTide = 0;

    // With engageable mid-road enemy (no urgent threat / no Boss interrupt), bot must pause fire to vent
    expect(selectBotTarget(state)?.id).toBe(midRoadEnemy.id);
    expect(
      chooseBotInput(state).holdFire,
      '[R26-S3] armed Manual Vent Barrier with low barrier HP and no urgent threat must release holdFire',
    ).toBe(false);

    // Stepping with chooseBotInput must cleanly trigger +20 barrier grant instead of 0 grants
    for (let t = 0; t < 120 && state.cardMods.ventBarrierArmed; t += 1) {
      stepSim(state, chooseBotInput(state));
    }
    expect(state.cardMods.ventBarrierArmed, '[R26-S3] ventBarrierArmed clears after manual vent').toBe(false);
    expect(state.cardMods.ventBarrierGrantsInTide, '[R26-S3] Manual Vent Barrier grants >= 1').toBeGreaterThanOrEqual(1);
    expect(state.cardMods.ventBarrierHp, '[R26-S3] Manual Vent Barrier awards >= 20 barrier HP').toBeGreaterThanOrEqual(20);
    expect(state.turret.overheated).toBe(false);

    // Once barrier is granted, bot immediately resumes firing
    expect(chooseBotInput(state).holdFire, '[R26-S3] bot resumes firing once vent barrier is cashed in').toBe(true);

    // Safety guard: urgent near-wall threat (y > 680) or Boss interrupt telegraph must override manual vent pause
    const urgentState = makeManualState('ashrain');
    expect(applyUpgradeCard(urgentState, 'survival-emergency-purge-shield')).toBe(true);
    urgentState.turret.heat = urgentState.turret.spec.maxHeat * 0.62;
    urgentState.cardMods.ventBarrierArmed = true;
    urgentState.cardMods.ventBarrierHp = 0;
    urgentState.ashers = [makeAsher({ id: 2611, y: 700, hp: 100 })];
    expect(
      chooseBotInput(urgentState).holdFire,
      '[R26-S3] urgent near-wall threat (y > 680) must keep firing instead of pausing to vent',
    ).toBe(true);

    urgentState.ashers = [
      makeAsher({
        id: 2612,
        isBoss: true,
        entranceComplete: true,
        y: 380,
        hp: 1000,
        maxHp: 1000,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
      }),
    ];
    expect(
      chooseBotInput(urgentState).holdFire,
      '[R26-S3] active Boss lunge_surge interrupt telegraph must keep firing instead of pausing to vent',
    ).toBe(true);
  });

  it('[Commit #68] tailors T20 8-card loadouts per turret, weights ashlance collinear pierce aiming, and gates Priority 1 telegraph override on interruptible Boss phases', () => {
    // 1. Per-turret T20 rule-card loadouts: zero self-sabotage & all 6 turrets receive 8 valid cards
    const ashrainCards = getRuleCardLoadoutForTide(20, 'scaled', 'ashrain');
    expect(ashrainCards.length).toBe(8);
    expect(ashrainCards).toContain('chassis-charge-capacitor');
    expect(ashrainCards).toContain('survival-ablative-plates');
    expect(ashrainCards).not.toContain('ballistics-ricochet-edge');

    const ashlanceCards = getRuleCardLoadoutForTide(20, 'scaled', 'ashlance');
    expect(ashlanceCards.length).toBe(8);
    expect(ashlanceCards).toContain('ballistics-gravity-tether');
    expect(ashlanceCards).not.toContain('ballistics-trifurcate-prism');

    const tidereelCards = getRuleCardLoadoutForTide(20, 'scaled', 'tidereel');
    expect(tidereelCards.length).toBe(8);
    expect(tidereelCards).toContain('ballistics-gravity-tether');

    // 2. ashlance pierce collinearity weighting: prefers a 3-target aligned column over an isolated closer enemy
    const lanceState = makeManualState('ashlance');
    const isolated = makeAsher({
      id: 6801,
      kind: 'ash-dragger',
      x: TURRET_X - 150,
      y: 620,
      radius: 12,
    });
    const colFront = makeAsher({
      id: 6802,
      kind: 'ash-dragger',
      x: TURRET_X + 60,
      y: 590,
      radius: 12,
    });
    const colMid = makeAsher({
      id: 6803,
      kind: 'ash-dragger',
      x: TURRET_X + 80,
      y: 500,
      radius: 12,
    });
    const colBack = makeAsher({
      id: 6804,
      kind: 'ash-dragger',
      x: TURRET_X + 100,
      y: 410,
      radius: 12,
    });
    lanceState.ashers = [isolated, colFront, colMid, colBack];
    const pickedLance = selectBotTarget(lanceState);
    expect(
      [colFront.id, colMid.id, colBack.id],
      '[Commit #68] ashlance selects a target on the 3-deep collinear pierce ray over isolated enemy',
    ).toContain(pickedLance?.id);

    // 3. selectBotTarget Priority 1 interrupt gate:
    //    - Non-interruptible heat_flare telegraph (Ironspine P2) does NOT preempt an urgent near-wall threat
    //    - Explicit chargeInterrupt Ironspine P3 (Commit #74B, 0.06) & Ashencrown P3 (0.045) DO preempt to Priority 1
    const gateState = makeManualState('ashrain');
    const nearWall = makeAsher({
      id: 6810,
      kind: 'cinder-dart',
      archetype: 'sprinter',
      x: TURRET_X + 50,
      y: 720,
    });
    const ironP2Flare = makeAsher({
      id: 6813,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 44,
      hp: 300,
      maxHp: 560,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0,
    });
    gateState.ashers = [nearWall, ironP2Flare];
    expect(
      selectBotTarget(gateState)?.id,
      '[Commit #68] non-interruptible Ironspine P2 heat_flare does NOT preempt urgent near-wall threat',
    ).toBe(nearWall.id);

    const ironP3 = makeAsher({
      id: 6811,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 44,
      hp: 150,
      maxHp: 560,
      isBoss: true,
      formIndex: 3,
      entranceComplete: true,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0.06,
    });
    gateState.ashers = [nearWall, ironP3];
    expect(
      selectBotTarget(gateState)?.id,
      '[Commit #74B] explicit chargeInterrupt Ironspine P3 lunge_surge DOES preempt to Priority 1',
    ).toBe(ironP3.id);

    const ashenP3 = makeAsher({
      id: 6812,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      archetype: 'warden',
      x: TURRET_X,
      y: 420,
      radius: 51,
      hp: 2000,
      maxHp: 7200,
      isBoss: true,
      formIndex: 3,
      entranceComplete: true,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0.045,
    });
    gateState.ashers = [nearWall, ashenP3];
    expect(
      selectBotTarget(gateState)?.id,
      '[Commit #68] explicit chargeInterrupt Ashencrown P3 lunge_surge DOES preempt to Priority 1',
    ).toBe(ashenP3.id);
  });

  it('[R7-AUD-4] guards mortar lead clamp against non-finite target velocity and evaluates thermal state once per chooseBotInput tick', () => {
    // 1. Delayed mortar target with NaN / Infinity velocity (or NaN fuseSec) must never output NaN aimX/aimY
    const mortarState = makeManualState('cinderlob');
    mortarState.ashers = [
      makeAsher({
        id: 7401,
        x: TURRET_X + 40,
        y: 440,
        vx: Number.NaN,
        vy: Number.POSITIVE_INFINITY,
        hp: 200,
        maxHp: 200,
      }),
    ];
    const input1 = chooseBotInput(mortarState);
    expect(Number.isFinite(input1.aimX), 'aimX must be finite for NaN target.vx').toBe(true);
    expect(Number.isFinite(input1.aimY), 'aimY must be finite for Infinity target.vy').toBe(true);
    expect(input1.aimX).toBeCloseTo(TURRET_X + 40, 4);
    expect(input1.aimY).toBeCloseTo(440, 4);

    mortarState.ashers[0]!.vx = Number.NEGATIVE_INFINITY;
    mortarState.ashers[0]!.vy = Number.NaN;
    const input2 = chooseBotInput(mortarState);
    expect(Number.isFinite(input2.aimX), 'aimX must be finite for -Infinity target.vx').toBe(true);
    expect(Number.isFinite(input2.aimY), 'aimY must be finite for NaN target.vy').toBe(true);
    expect(input2.aimX).toBeCloseTo(TURRET_X + 40, 4);
    expect(input2.aimY).toBeCloseTo(440, 4);

    // [R9-AUD-3] Also exercise NaN/negative fuseSec fallback (0.5s), finite-velocity overflow (1e308 -> Infinity),
    // and non-finite target.x/target.y fallback to TURRET_X / IDLE_AIM_Y
    for (const badFuse of [Number.NaN, -1]) {
      const fuseState = makeManualState('cinderlob');
      fuseState.turret.spec = { ...fuseState.turret.spec, fuseSec: badFuse };
      fuseState.ashers = [
        makeAsher({
          id: 7403,
          x: TURRET_X + 20,
          y: 400,
          vx: 20,
          vy: 40,
          hp: 200,
          maxHp: 200,
        }),
      ];
      const fuseInput = chooseBotInput(fuseState);
      expect(Number.isFinite(fuseInput.aimX), `fuseSec=${String(badFuse)} aimX must be finite`).toBe(true);
      expect(Number.isFinite(fuseInput.aimY), `fuseSec=${String(badFuse)} aimY must be finite`).toBe(true);
      // Fallback fuseSec = 0.5s -> leadX = x + 10, leadY = y + 20
      expect(fuseInput.aimX).toBeCloseTo(TURRET_X + 30, 4);
      expect(fuseInput.aimY).toBeCloseTo(420, 4);
    }

    const overflowState = makeManualState('cinderlob');
    overflowState.turret.spec = { ...overflowState.turret.spec, fuseSec: 2 };
    overflowState.ashers = [
      makeAsher({
        id: 7404,
        x: TURRET_X + 25,
        y: 410,
        vx: 1e308,
        vy: 1e308,
        hp: 200,
        maxHp: 200,
      }),
    ];
    const overflowInput = chooseBotInput(overflowState);
    expect(Number.isFinite(overflowInput.aimX), 'overflowing leadX must remain finite').toBe(true);
    expect(Number.isFinite(overflowInput.aimY), 'overflowing leadY must remain finite').toBe(true);
    expect(overflowInput.aimX).toBeCloseTo(TURRET_X + 25, 4);
    expect(overflowInput.aimY).toBeCloseTo(410, 4);

    const nanCoordState = makeManualState('cinderlob');
    nanCoordState.turret.spec = { ...nanCoordState.turret.spec, range: 0, fuseSec: 0 };
    nanCoordState.ashers = [
      makeAsher({
        id: 7405,
        x: Number.NaN,
        y: Number.POSITIVE_INFINITY,
        vx: 0,
        vy: 0,
        hp: 200,
        maxHp: 200,
      }),
    ];
    expect(selectBotTarget(nanCoordState)?.id, 'nanCoordState must actually select target 7405 (not fall back to target===null idle branch)').toBe(7405);
    const nanCoordInput = chooseBotInput(nanCoordState);
    expect(nanCoordInput.holdFire, 'nanCoordState must engage target 7405 with holdFire=true').toBe(true);
    expect(Number.isFinite(nanCoordInput.aimX), 'NaN target.x must fall back to finite TURRET_X').toBe(true);
    expect(Number.isFinite(nanCoordInput.aimY), 'Infinity target.y must fall back to finite IDLE_AIM_Y').toBe(true);
    expect(nanCoordInput.aimX).toBeCloseTo(TURRET_X, 4);
    expect(nanCoordInput.aimY).toBeCloseTo(250, 4);

    // 2. chooseBotInput must evaluate thermal state ONCE per tick (not twice via throttle + holdFire)
    const scanState = makeManualState('ashrain');
    scanState.ashers = [makeAsher({ id: 7402, x: TURRET_X, y: 420, hp: 300, maxHp: 300 })];
    scanState.turret.heat = scanState.turret.spec.maxHeat * 0.75;
    let coolRateReads = 0;
    const baseCoolBonus = scanState.cardMods.tuningCoolRateBonus;
    Object.defineProperty(scanState.cardMods, 'tuningCoolRateBonus', {
      configurable: true,
      enumerable: true,
      get() {
        coolRateReads += 1;
        return baseCoolBonus;
      },
    });
    const scanInput = chooseBotInput(scanState);
    // evaluateBotThermalState reads tuningCoolRateBonus twice (Number.isFinite + clamp) -> 2 reads for 1 scan vs 4 reads for 2 scans
    expect(coolRateReads, 'chooseBotInput should perform a single evaluateBotThermalState scan per tick').toBeLessThanOrEqual(2);
    expect(scanInput.throttleTier).toBe(chooseBotThrottleTier(scanState));

    // 3. Deterministic benchmark output remains stable across identical seeds
    const detA = runBossBenchmark({ tides: [5], runs: 1, seed: 20261129, turret: 'ashrain', mode: 'scaled', maxTicks: 120 });
    const detB = runBossBenchmark({ tides: [5], runs: 1, seed: 20261129, turret: 'ashrain', mode: 'scaled', maxTicks: 120 });
    expect(detA.fingerprintHash).toBe(detB.fingerprintHash);
  });

  it('[R7-P2] aligns boss-bench evaluateBotThermalState tier0FireRate with computeSurvivalFireRateMult (#53 bulkhead boost & 2.5x survival cap)', () => {
    // 1. Active #53 Emergency Bulkhead invuln fire-rate boost (1.6x) pushes tier0GrossHeatPerSec above effectiveCoolRate
    //    at >= 85% heat, so shouldBotHoldFire(state, 0) MUST release fire instead of assuming tier 0 net-cools.
    const bhState = makeManualState('ashrain');
    bhState.turret.spec = {
      ...bhState.turret.spec,
      fireRate: 5,
      heatPerShot: 10,
      coolRate: 18,
    };
    // Tier 0: fireRateMult=0.65, heatPerShotMult=0.45 -> base tier0GrossHeatPerSec = 5*0.65*10*0.45 = 14.625 (< 18)
    // With #53 bulkhead 1.6x boost -> 14.625 * 1.6 = 23.4 (>= 18) -> must release fire!
    bhState.tide = 5;
    bhState.turret.heat = bhState.turret.spec.maxHeat * 0.88;
    expect(applyUpgradeCard(bhState, 'survival-emergency-bulkhead', BATCH3B_EXPANSION_CARDS)).toBe(true);
    bhState.expansionMods!.bulkheadInvulnTicksLeft = 60;
    bhState.expansionMods!.bulkheadFireRateBoostMult = 1.6;
    expect(
      shouldBotHoldFire(bhState, 0),
      '[R7-P2] active #53 bulkhead 1.6x fire-rate boost pushes tier0 heat above coolRate -> bot must release fire',
    ).toBe(false);

    // 2. Survival fire-rate cap (2.5x SSOT): extreme missingHpFireRatePer10Pct=0.35 at 10% HP (missingTenPct=9 -> uncapped 4.15x vs capped 2.5x)
    //    With base tier0GrossHeatPerSec = 5*0.65*7*0.45 = 10.2375 and coolRate = 30:
    //    - capped 2.5x -> 25.59 < 30 (net-cools -> shouldBotHoldFire MUST stay true)
    //    - uncapped 4.15x -> 42.49 >= 30 (wrongly releases fire!)
    const capState = makeManualState('ashrain');
    capState.turret.spec = {
      ...capState.turret.spec,
      fireRate: 5,
      heatPerShot: 7,
      coolRate: 30,
    };
    capState.hp = capState.maxHp * 0.1;
    capState.cardMods.missingHpFireRatePer10Pct = 0.35;
    capState.turret.heat = capState.turret.spec.maxHeat * 0.88;
    expect(
      shouldBotHoldFire(capState, 0),
      '[R7-P2] survival fire-rate 2.5x cap keeps tier0GrossHeatPerSec (~25.59) below coolRate (30) -> bot keeps firing',
    ).toBe(true);
  });

  it('[Player-Feel Commit A] equips tide-split-harvest in cinderlob T20 8-card loadout and drops self-nerfing chassis-alternating-barrels', () => {
    const cinderCards = getRuleCardLoadoutForTide(20, 'scaled', 'cinderlob');
    expect(cinderCards.length).toBe(8);
    expect(
      cinderCards,
      'cinderlob T20 loadout promotes tide-split-harvest into the active 8-card set',
    ).toContain('tide-split-harvest');
    expect(
      cinderCards,
      'cinderlob T20 loadout excludes self-nerfing chassis-alternating-barrels (even-shot 0x shred with gravity-tether 0x KB)',
    ).not.toContain('chassis-alternating-barrels');
    expect(cinderCards[3]).toBe('tide-split-harvest');
  });

  it('[R17-AUD-3] fails closed in isAsherEngageable on non-finite/negative entity fields and ignores +Infinity turretHeatOnHit in evaluateBotThermalState', () => {
    // 1. Corrupted non-finite hp/x/y/radius or negative radius or overflowing distance must NOT be engageable
    const corruptedCases: readonly (Partial<Asher> & { readonly id: number })[] = [
      { id: 17301, hp: Number.NaN, x: TURRET_X, y: 400, radius: 17 },
      { id: 17302, hp: Number.POSITIVE_INFINITY, x: TURRET_X, y: 400, radius: 17 },
      { id: 17303, hp: 100, x: Number.NaN, y: 400, radius: 17 },
      { id: 17304, hp: 100, x: TURRET_X, y: Number.POSITIVE_INFINITY, radius: 17 },
      { id: 17305, hp: 100, x: TURRET_X, y: 400, radius: Number.NaN },
      { id: 17306, hp: 100, x: TURRET_X, y: 400, radius: -5 },
      { id: 17307, hp: 100, x: 1e308, y: 1e308, radius: 17 },
    ];
    for (const patch of corruptedCases) {
      const state = makeManualState('ashrain');
      state.turret.spec = { ...state.turret.spec, range: 900 };
      state.ashers = [makeAsher(patch)];
      expect(
        selectBotTarget(state),
        `[R17-AUD-3] corrupted asher id=${patch.id} must fail closed as non-engageable`,
      ).toBeNull();
    }

    // Valid target alongside corrupted non-finite target must be picked cleanly
    const mixedState = makeManualState('ashrain');
    mixedState.turret.spec = { ...mixedState.turret.spec, range: 0 };
    const badAsher = makeAsher({ id: 17308, hp: Number.NaN, x: TURRET_X, y: 700, radius: Number.NaN });
    const goodAsher = makeAsher({ id: 17309, hp: 120, x: TURRET_X, y: 420, radius: 17 });
    mixedState.ashers = [badAsher, goodAsher];
    expect(selectBotTarget(mixedState)?.id).toBe(goodAsher.id);

    // 2. +Infinity turretHeatOnHit on approaching skitter must NOT collapse safeHeatCeiling to 0 at heat=20
    const thermalState = makeManualState('ashrain');
    const bossFlare = makeAsher({
      id: 17310,
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      archetype: 'warden',
      x: TURRET_X,
      y: 360,
      radius: 49,
      hp: 1500,
      maxHp: 3520,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 30,
    });
    const infSkitter = makeAsher({
      id: 17311,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      x: TURRET_X + 40,
      y: 600,
      radius: 14,
      hp: 80,
      maxHp: 80,
      selfDestructOnAttack: true,
      turretHeatOnHit: Number.POSITIVE_INFINITY,
    });
    thermalState.ashers = [bossFlare, infSkitter];
    thermalState.turret.heat = 20;
    expect(
      shouldBotHoldFire(thermalState, 0),
      '[R17-AUD-3] +Infinity turretHeatOnHit must not collapse safeHeatCeiling to 0 at heat=20',
    ).toBe(true);
    expect(
      chooseBotThrottleTier(thermalState),
      '[R17-AUD-3] +Infinity turretHeatOnHit must not force Tier 0 at heat=20',
    ).toBeGreaterThan(0);

    // Finite huge turretHeatOnHit is capped cleanly to maxHeat (remains finite)
    const capSkitterState = makeManualState('ashrain');
    capSkitterState.ashers = [{ ...infSkitter, id: 17312, turretHeatOnHit: 1e308 }];
    capSkitterState.turret.heat = 20;
    const capInput = chooseBotInput(capSkitterState);
    expect(Number.isFinite(capInput.aimX)).toBe(true);
    expect(Number.isFinite(capInput.aimY)).toBe(true);

    // 3. [d42e07fd-GAP-1] Under unlimited range (undefined or 0), corrupted x=NaN/y=+Inf asher must NEVER hijack
    //    targeting over a valid finite-coordinate near-wall enemy (while preserving [R7-AUD-4] solo fallback).
    for (const unlimitedRange of [undefined, 0] as const) {
      const hijackState = makeManualState('ashrain');
      hijackState.turret.spec = { ...hijackState.turret.spec, range: unlimitedRange };
      const badCoordAsher = makeAsher({
        id: 20999,
        hp: 100,
        x: Number.NaN,
        y: Number.POSITIVE_INFINITY,
        radius: 17,
      });
      const goodNearWall = makeAsher({
        id: 20100,
        hp: 100,
        x: TURRET_X,
        y: 690,
        radius: 17,
      });
      hijackState.ashers = [badCoordAsher, goodNearWall];
      expect(
        selectBotTarget(hijackState)?.id,
        `[d42e07fd-GAP-1] range=${String(unlimitedRange)} must select valid finite enemy 20100 over corrupted 20999`,
      ).toBe(20100);
    }

    // 4. [Commit 26 RedTeam P1] Prototype tidebringerId ('toString') must not throw on heat_flare or lunge_surge,
    //    and non-finite boss coordinates must NOT arm bossTelegraphingChargeInterrupt.
    const protoBossHeat = makeAsher({
      id: 26001,
      kind: 'tidebringer-breachfang',
      tidebringerId: 'toString' as unknown as Asher['tidebringerId'],
      archetype: 'warden',
      x: TURRET_X,
      y: 360,
      radius: 49,
      hp: 1500,
      maxHp: 3520,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 30,
    });
    const protoHeatState = makeManualState('ashrain');
    protoHeatState.ashers = [protoBossHeat];
    expect(() => chooseBotInput(protoHeatState)).not.toThrow();
    expect(selectBotTarget(protoHeatState)?.id).toBe(26001);

    const protoBossLunge = makeAsher({
      ...protoBossHeat,
      id: 26002,
      telegraphKind: 'lunge_surge',
      chargeInterruptThresholdRatio: undefined,
    });
    const protoLungeState = makeManualState('ashrain');
    protoLungeState.ashers = [protoBossLunge];
    expect(() => chooseBotInput(protoLungeState)).not.toThrow();
    expect(selectBotTarget(protoLungeState)?.id).toBe(26002);

    // Non-finite boss coordinates with lunge_surge must NOT set bossTelegraphingChargeInterrupt = true:
    // with skitter reserving 12 heat (safeHeatCeiling = 85), at heat=87 corrupted NaN/Inf boss holds fire off (false),
    // whereas a valid finite-coord lunge_surge boss drops imminentHeatReserve and keeps firing (true).
    const reserveSkitter = makeAsher({
      id: 26003,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      x: TURRET_X + 40,
      y: 600,
      radius: 14,
      hp: 80,
      maxHp: 80,
      selfDestructOnAttack: true,
      turretHeatOnHit: 12,
    });
    const validLungeBoss = makeAsher({
      id: 26004,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      x: TURRET_X,
      y: 360,
      radius: 49,
      hp: 1500,
      maxHp: 3520,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      chargeInterruptThresholdRatio: 0.12,
    });
    const finiteBossState = makeManualState('ashrain');
    finiteBossState.ashers = [validLungeBoss, reserveSkitter];
    finiteBossState.turret.heat = 87;
    expect(
      shouldBotHoldFire(finiteBossState, 0),
      '[Commit 26] finite-coord lunge_surge boss arms charge-interrupt override at heat=87',
    ).toBe(true);

    for (const badPatch of [{ x: Number.NaN }, { y: Number.POSITIVE_INFINITY }] as const) {
      const nanBossState = makeManualState('ashrain');
      nanBossState.ashers = [{ ...validLungeBoss, id: 26005, ...badPatch }, reserveSkitter];
      nanBossState.turret.heat = 87;
      expect(
        shouldBotHoldFire(nanBossState, 0),
        `[Commit 26] non-finite boss coords (${JSON.stringify(badPatch)}) must NOT arm charge-interrupt override`,
      ).toBe(false);
    }
  });
});
