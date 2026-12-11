import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EARLY_DANGER_CUE_BIT_CINDER_DART,
  EARLY_DANGER_CUE_BIT_EMBER_SPITTER,
  EARLY_DANGER_CUE_BIT_FISSURE_HUSK,
  OnboardingFunnelTracker,
  type ArmoryPurchaseKind,
  type FirstDefeatCause,
  type FunnelRunOutcome,
  type OnboardingFunnelSnapshot,
} from '../src/game/onboardingFunnel.ts';

function assertAllSnapshotNumbersValid(snapshot: OnboardingFunnelSnapshot): void {
  const visit = (value: unknown, path: string): void => {
    if (typeof value === 'number') {
      expect(Number.isFinite(value), `${path} must be finite`).toBe(true);
      expect(value, `${path} must be >= 0`).toBeGreaterThanOrEqual(0);
      expect(Object.is(value, -0), `${path} must not be -0`).toBe(false);
      return;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        visit(value[i], `${path}[${i}]`);
      }
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, nested] of Object.entries(value)) {
        visit(nested, `${path}.${key}`);
      }
    }
  };
  visit(snapshot, 'snapshot');
}

describe('OnboardingFunnelTracker (R5-A)', () => {
  it('tracks a complete fresh-player journey through T1-T3, first draft, thermal rescue, first defeat, and Armory conversion', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    expect(tracker.isEnabled()).toBe(true);

    const initial = tracker.getSnapshot();
    expect(initial).toEqual({
      enabled: true,
      isFreshProfile: true,
      runIndex: 1,
      firstAimMoveMs: null,
      firstHitMs: null,
      firstKillMs: null,
      firstThrottleShiftMs: null,
      firstDownshiftMs: null,
      firstOverheatMs: null,
      overheatCount: 0,
      thermalRescueShownCount: 0,
      thermalRescueResolvedCount: 0,
      firstThermalRescueShownMs: null,
      firstThermalRescueResolvedMs: null,
      currentRunHighestTide: 0,
      currentRunOverheatCount: 0,
      currentRunThermalRescueShownCount: 0,
      currentRunThermalRescueResolvedCount: 0,
      currentRunOutcome: null,
      earlyTides: [
        {
          tide: 1,
          enteredMs: null,
          clearedMs: null,
          durationMs: null,
          hullDamageTaken: 0,
          overheats: 0,
        },
        {
          tide: 2,
          enteredMs: null,
          clearedMs: null,
          durationMs: null,
          hullDamageTaken: 0,
          overheats: 0,
        },
        {
          tide: 3,
          enteredMs: null,
          clearedMs: null,
          durationMs: null,
          hullDamageTaken: 0,
          overheats: 0,
        },
      ],
      firstDraftOfferedMs: null,
      firstDraftPickedMs: null,
      firstDraftDecisionMs: null,
      firstDraftPickedCardId: null,
      firstDraftCardCount: 0,
      earlyDangerCuesShownCount: 0,
      earlyDangerCuesUniqueCount: 0,
      earlyDangerCuesMask: 0,
      firstEarlyDangerCueMs: null,
      firstDefeatTide: null,
      firstDefeatElapsedMs: null,
      firstDefeatOverheated: false,
      firstDefeatCause: null,
      firstDefeatAshEarned: null,
      firstDefeatSupplyGranted: false,
      firstArmoryOpenMs: null,
      firstPurchaseMs: null,
      firstPurchaseItemKind: null,
      firstPurchaseItemId: null,
      firstPurchaseCost: null,
      firstPurchaseAfterDefeatMs: null,
    });

    // Tide 1: aim -> hit -> kill -> upshift -> cinder-dart danger cue -> clear
    tracker.onTideStart(1, 500);
    tracker.recordAimMove(1200);
    tracker.recordHit(1950);
    tracker.recordKill(2800);
    tracker.recordThrottleShift(4100, false);
    tracker.onEarlyDangerCueShown('cinder-dart', 1, 6400);
    tracker.onTideClear(1, 18500, 0, 0);

    // R2-A first rule-card draft after Tide 1
    tracker.onRuleCardDraftOffered(1, 18800, [
      'ballistics-ricochet-edge',
      'chassis-heat-sink',
      'survival-bastion-plate',
    ]);
    tracker.onRuleCardPicked(1, 22150, 'chassis-heat-sink');

    // Tide 2: overheat -> R1-B thermal rescue shown -> downshift + resolved -> clear
    tracker.onTideStart(2, 22400);
    tracker.recordOverheat(31000);
    tracker.recordThermalRescueShown(31050);
    tracker.recordDownshift(32600);
    tracker.recordThermalRescueResolved(32600);
    tracker.onTideClear(2, 43400, 14, 1);

    // Tide 3: ember-spitter & fissure-husk danger cues + repeated cinder-dart dedup -> clear
    tracker.onTideStart(3, 44000);
    tracker.onEarlyDangerCueShown('ember-spitter', 3, 49000);
    tracker.onEarlyDangerCueShown('fissure-husk', 3, 53500);
    tracker.onEarlyDangerCueShown('cinder-dart', 3, 56000);
    tracker.onTideClear(3, 69500, 26, 0);

    // Tide 4: beyond T1-T3 -> earlyTides stays strictly 3 slots, then first defeat
    tracker.onTideStart(4, 70000);
    tracker.recordOverheat(81200);
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 4,
      elapsedMs: 82000,
      overheatedAtDeath: true,
      killedBySpitter: true,
      isBossTide: false,
      ashEarned: 28,
      firstDefeatSupplyAsh: 15,
    });

    // R4-A Armory open & first purchase after defeat
    tracker.onArmoryOpened(85400);
    tracker.onArmoryPurchase(89750, 'bonus', 'hull-reinforce', 15);

    const snap = tracker.getSnapshot();
    assertAllSnapshotNumbersValid(snap);

    expect(snap.enabled).toBe(true);
    expect(snap.isFreshProfile).toBe(true);
    expect(snap.runIndex).toBe(1);

    expect(snap.firstAimMoveMs).toBe(1200);
    expect(snap.firstHitMs).toBe(1950);
    expect(snap.firstKillMs).toBe(2800);
    expect(snap.firstThrottleShiftMs).toBe(4100);
    expect(snap.firstDownshiftMs).toBe(32600);
    expect(snap.firstOverheatMs).toBe(31000);
    expect(snap.overheatCount).toBe(2);
    expect(snap.currentRunOverheatCount).toBe(2);

    expect(snap.thermalRescueShownCount).toBe(1);
    expect(snap.thermalRescueResolvedCount).toBe(1);
    expect(snap.currentRunThermalRescueShownCount).toBe(1);
    expect(snap.currentRunThermalRescueResolvedCount).toBe(1);
    expect(snap.firstThermalRescueShownMs).toBe(31050);
    expect(snap.firstThermalRescueResolvedMs).toBe(32600);

    expect(snap.currentRunHighestTide).toBe(4);
    expect(snap.currentRunOutcome).toBe('defeat');
    expect(snap.earlyTides).toEqual([
      {
        tide: 1,
        enteredMs: 500,
        clearedMs: 18500,
        durationMs: 18000,
        hullDamageTaken: 0,
        overheats: 0,
      },
      {
        tide: 2,
        enteredMs: 22400,
        clearedMs: 43400,
        durationMs: 21000,
        hullDamageTaken: 14,
        overheats: 1,
      },
      {
        tide: 3,
        enteredMs: 44000,
        clearedMs: 69500,
        durationMs: 25500,
        hullDamageTaken: 26,
        overheats: 0,
      },
    ]);

    expect(snap.firstDraftOfferedMs).toBe(18800);
    expect(snap.firstDraftPickedMs).toBe(22150);
    expect(snap.firstDraftDecisionMs).toBe(3350);
    expect(snap.firstDraftPickedCardId).toBe('chassis-heat-sink');
    expect(snap.firstDraftCardCount).toBe(3);

    expect(snap.earlyDangerCuesShownCount).toBe(4);
    expect(snap.earlyDangerCuesUniqueCount).toBe(3);
    expect(snap.earlyDangerCuesMask).toBe(
      EARLY_DANGER_CUE_BIT_CINDER_DART |
        EARLY_DANGER_CUE_BIT_EMBER_SPITTER |
        EARLY_DANGER_CUE_BIT_FISSURE_HUSK,
    );
    expect(snap.firstEarlyDangerCueMs).toBe(6400);

    expect(snap.firstDefeatTide).toBe(4);
    expect(snap.firstDefeatElapsedMs).toBe(82000);
    expect(snap.firstDefeatOverheated).toBe(true);
    expect(snap.firstDefeatCause).toBe('overheat_lockout');
    expect(snap.firstDefeatAshEarned).toBe(28);
    expect(snap.firstDefeatSupplyGranted).toBe(true);

    expect(snap.firstArmoryOpenMs).toBe(85400);
    expect(snap.firstPurchaseMs).toBe(89750);
    expect(snap.firstPurchaseItemKind).toBe('bonus');
    expect(snap.firstPurchaseItemId).toBe('hull-reinforce');
    expect(snap.firstPurchaseCost).toBe(15);
    expect(snap.firstPurchaseAfterDefeatMs).toBe(7750);

    // Earlier snapshot remains detached and JSON-serializable even after further mutations
    expect(initial.runIndex).toBe(1);
    expect(initial.firstAimMoveMs).toBeNull();
    expect(initial.earlyTides[0].enteredMs).toBeNull();
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
  });

  it('classifies first defeat cause strictly in priority order: overheat_lockout > boss > spitter_chip > swarm_breach', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly overheatedAtDeath: boolean;
      readonly isBossTide?: boolean;
      readonly killedBySpitter?: boolean;
      readonly expected: FirstDefeatCause;
    }> = [
      {
        label: 'all flags true -> overheat_lockout',
        overheatedAtDeath: true,
        isBossTide: true,
        killedBySpitter: true,
        expected: 'overheat_lockout',
      },
      {
        label: 'overheat + boss -> overheat_lockout',
        overheatedAtDeath: true,
        isBossTide: true,
        killedBySpitter: false,
        expected: 'overheat_lockout',
      },
      {
        label: 'overheat + spitter -> overheat_lockout',
        overheatedAtDeath: true,
        isBossTide: false,
        killedBySpitter: true,
        expected: 'overheat_lockout',
      },
      {
        label: 'overheat only -> overheat_lockout',
        overheatedAtDeath: true,
        expected: 'overheat_lockout',
      },
      {
        label: 'boss + spitter (no overheat) -> boss',
        overheatedAtDeath: false,
        isBossTide: true,
        killedBySpitter: true,
        expected: 'boss',
      },
      {
        label: 'boss only -> boss',
        overheatedAtDeath: false,
        isBossTide: true,
        killedBySpitter: false,
        expected: 'boss',
      },
      {
        label: 'spitter only -> spitter_chip',
        overheatedAtDeath: false,
        isBossTide: false,
        killedBySpitter: true,
        expected: 'spitter_chip',
      },
      {
        label: 'all false -> swarm_breach',
        overheatedAtDeath: false,
        isBossTide: false,
        killedBySpitter: false,
        expected: 'swarm_breach',
      },
      {
        label: 'optional flags omitted -> swarm_breach',
        overheatedAtDeath: false,
        expected: 'swarm_breach',
      },
    ];

    for (const testCase of cases) {
      const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });
      tracker.onRunEnd({
        outcome: 'defeat',
        finalTide: 5,
        elapsedMs: 60000,
        overheatedAtDeath: testCase.overheatedAtDeath,
        isBossTide: testCase.isBossTide,
        killedBySpitter: testCase.killedBySpitter,
        ashEarned: 20,
      });
      const snap = tracker.getSnapshot();
      expect(snap.firstDefeatCause, testCase.label).toBe(testCase.expected);
      expect(snap.firstDefeatOverheated, testCase.label).toBe(testCase.overheatedAtDeath);
    }
  });

  it('does not record first defeat on victory, and still locks first defeat if a later run ends in defeat', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    tracker.onRunEnd({
      outcome: 'victory',
      finalTide: 20,
      elapsedMs: 420000,
      overheatedAtDeath: false,
      isBossTide: true,
      ashEarned: 180,
      firstDefeatSupplyAsh: 0,
    });

    const afterVictory = tracker.getSnapshot();
    expect(afterVictory.currentRunOutcome).toBe('victory');
    expect(afterVictory.currentRunHighestTide).toBe(20);
    expect(afterVictory.firstDefeatTide).toBeNull();
    expect(afterVictory.firstDefeatElapsedMs).toBeNull();
    expect(afterVictory.firstDefeatCause).toBeNull();
    expect(afterVictory.firstDefeatAshEarned).toBeNull();
    expect(afterVictory.firstDefeatOverheated).toBe(false);
    expect(afterVictory.firstDefeatSupplyGranted).toBe(false);

    tracker.onNewRun();
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 6,
      elapsedMs: 510000,
      overheatedAtDeath: false,
      killedBySpitter: true,
      ashEarned: 40,
    });

    const afterDefeat = tracker.getSnapshot();
    expect(afterDefeat.runIndex).toBe(2);
    expect(afterDefeat.currentRunOutcome).toBe('defeat');
    expect(afterDefeat.firstDefeatTide).toBe(6);
    expect(afterDefeat.firstDefeatElapsedMs).toBe(510000);
    expect(afterDefeat.firstDefeatCause).toBe('spitter_chip');
    expect(afterDefeat.firstDefeatAshEarned).toBe(40);
    expect(afterDefeat.firstDefeatSupplyGranted).toBe(false);
  });

  it('locks all first* milestones permanently across repeated events and onNewRun() while resetting per-run tide/counter state', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });

    // Run 1: trigger every milestone once (downshift as first throttle shift locks both)
    tracker.onTideStart(1, 100);
    tracker.recordAimMove(400);
    tracker.recordHit(900);
    tracker.recordKill(1400);
    tracker.recordDownshift(2200);
    tracker.recordOverheat(5000);
    tracker.recordThermalRescueShown(5100);
    tracker.recordThermalRescueResolved(6000);
    tracker.onEarlyDangerCueShown('cinder-dart', 1, 7000);
    tracker.onTideClear(1, 15100, 8, 1);
    tracker.onRuleCardDraftOffered(1, 15300, ['c1', 'c2', 'c3']);
    tracker.onRuleCardPicked(1, 17800, 'c2');
    tracker.onTideStart(2, 18000);

    // Repeat every in-run event later in Run 1 (while Run 1 is active) -> must NOT overwrite locked first* fields
    tracker.recordAimMove(24000);
    tracker.recordHit(24000);
    tracker.recordKill(24000);
    tracker.recordThrottleShift(24000, true);
    tracker.recordDownshift(24000);
    tracker.recordOverheat(24000);
    tracker.recordThermalRescueShown(24000);
    tracker.recordThermalRescueResolved(24000);
    tracker.onRuleCardDraftOffered(2, 24000, ['x1']);
    tracker.onRuleCardPicked(2, 24000, 'x1');

    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 2,
      elapsedMs: 26000,
      overheatedAtDeath: false,
      killedBySpitter: true,
      ashEarned: 19,
      firstDefeatSupplyAsh: 15,
    });
    tracker.onArmoryOpened(28000);
    tracker.onArmoryPurchase(30500, 'bonus', 'hull-reinforce', 15);

    // Repeat post-run events after Run 1 ends -> must NOT overwrite locked firstDefeat*/Armory fields
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 9,
      elapsedMs: 99999,
      overheatedAtDeath: true,
      isBossTide: true,
      ashEarned: 999,
      firstDefeatSupplyAsh: 0,
    });
    tracker.onArmoryOpened(99999);
    tracker.onArmoryPurchase(99999, 'turret', 'rail-lancer', 90);

    const endOfRun1 = tracker.getSnapshot();
    expect(endOfRun1.firstThrottleShiftMs).toBe(2200);
    expect(endOfRun1.firstDownshiftMs).toBe(2200);
    expect(endOfRun1.overheatCount).toBe(2);
    expect(endOfRun1.currentRunOverheatCount).toBe(2);
    expect(endOfRun1.currentRunHighestTide).toBe(2);
    expect(endOfRun1.currentRunOutcome).toBe('defeat');
    expect(endOfRun1.firstDefeatTide).toBe(2);
    expect(endOfRun1.firstDefeatElapsedMs).toBe(26000);
    expect(endOfRun1.firstDefeatCause).toBe('spitter_chip');
    expect(endOfRun1.firstDefeatOverheated).toBe(false);
    expect(endOfRun1.firstDefeatAshEarned).toBe(19);
    expect(endOfRun1.firstDefeatSupplyGranted).toBe(true);

    // Start Run 2: runIndex increments, per-run tide slots & currentRun counters reset
    tracker.onNewRun();
    const startOfRun2 = tracker.getSnapshot();
    expect(startOfRun2.runIndex).toBe(2);
    expect(startOfRun2.currentRunHighestTide).toBe(0);
    expect(startOfRun2.currentRunOverheatCount).toBe(0);
    expect(startOfRun2.currentRunThermalRescueShownCount).toBe(0);
    expect(startOfRun2.currentRunThermalRescueResolvedCount).toBe(0);
    expect(startOfRun2.currentRunOutcome).toBeNull();
    expect(startOfRun2.earlyTides).toEqual([
      { tide: 1, enteredMs: null, clearedMs: null, durationMs: null, hullDamageTaken: 0, overheats: 0 },
      { tide: 2, enteredMs: null, clearedMs: null, durationMs: null, hullDamageTaken: 0, overheats: 0 },
      { tide: 3, enteredMs: null, clearedMs: null, durationMs: null, hullDamageTaken: 0, overheats: 0 },
    ]);

    // End of Run 1 snapshot must remain untouched after Run 2 reset
    expect(endOfRun1.earlyTides[0].durationMs).toBe(15000);
    expect(endOfRun1.runIndex).toBe(1);

    // Record Run 2 gameplay and verify Run 1 first* milestones stay intact while session totals advance
    tracker.onTideStart(1, 35000);
    tracker.recordAimMove(35500);
    tracker.recordOverheat(41000);
    tracker.onEarlyDangerCueShown('ember-spitter', 3, 52000);
    tracker.onTideClear(1, 49000, 3, 1);
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 3,
      elapsedMs: 60000,
      overheatedAtDeath: true,
      ashEarned: 35,
      firstDefeatSupplyAsh: 0,
    });
    tracker.onArmoryPurchase(64000, 'card', 'ballistics-shrapnel-deathburst', 40);

    const run2 = tracker.getSnapshot();
    expect(run2.runIndex).toBe(2);
    expect(run2.currentRunHighestTide).toBe(3);
    expect(run2.currentRunOverheatCount).toBe(1);
    expect(run2.overheatCount).toBe(3);
    expect(run2.earlyTides[0]).toEqual({
      tide: 1,
      enteredMs: 35000,
      clearedMs: 49000,
      durationMs: 14000,
      hullDamageTaken: 3,
      overheats: 1,
    });

    // All first* milestones still locked to Run 1 values
    expect(run2.firstAimMoveMs).toBe(400);
    expect(run2.firstHitMs).toBe(900);
    expect(run2.firstKillMs).toBe(1400);
    expect(run2.firstThrottleShiftMs).toBe(2200);
    expect(run2.firstDownshiftMs).toBe(2200);
    expect(run2.firstOverheatMs).toBe(5000);
    expect(run2.firstThermalRescueShownMs).toBe(5100);
    expect(run2.firstThermalRescueResolvedMs).toBe(6000);
    expect(run2.firstDraftOfferedMs).toBe(15300);
    expect(run2.firstDraftPickedMs).toBe(17800);
    expect(run2.firstDraftDecisionMs).toBe(2500);
    expect(run2.firstDraftPickedCardId).toBe('c2');
    expect(run2.firstDraftCardCount).toBe(3);
    expect(run2.firstEarlyDangerCueMs).toBe(7000);
    expect(run2.earlyDangerCuesShownCount).toBe(2);
    expect(run2.earlyDangerCuesUniqueCount).toBe(2);
    expect(run2.earlyDangerCuesMask).toBe(
      EARLY_DANGER_CUE_BIT_CINDER_DART | EARLY_DANGER_CUE_BIT_EMBER_SPITTER,
    );
    expect(run2.firstDefeatTide).toBe(2);
    expect(run2.firstDefeatElapsedMs).toBe(26000);
    expect(run2.firstDefeatOverheated).toBe(false);
    expect(run2.firstDefeatCause).toBe('spitter_chip');
    expect(run2.firstDefeatAshEarned).toBe(19);
    expect(run2.firstDefeatSupplyGranted).toBe(true);
    expect(run2.firstArmoryOpenMs).toBe(28000);
    expect(run2.firstPurchaseMs).toBe(30500);
    expect(run2.firstPurchaseItemKind).toBe('bonus');
    expect(run2.firstPurchaseItemId).toBe('hull-reinforce');
    expect(run2.firstPurchaseCost).toBe(15);
    expect(run2.firstPurchaseAfterDefeatMs).toBe(4500);
  });

  it('tracks Armory purchase timing accurately both before defeat (null delta) and across runs after first defeat', () => {
    // Case 1: Returning profile purchases mid-run BEFORE any defeat
    const preDefeat = new OnboardingFunnelTracker({ isFreshProfile: false });
    preDefeat.onArmoryOpened(4000);
    preDefeat.onArmoryPurchase(7200, 'turret', 'gatling-twin', 60);
    preDefeat.onRunEnd({
      outcome: 'defeat',
      finalTide: 3,
      elapsedMs: 35000,
      overheatedAtDeath: false,
      ashEarned: 22,
    });
    const preSnap = preDefeat.getSnapshot();
    expect(preSnap.isFreshProfile).toBe(false);
    expect(preSnap.firstPurchaseMs).toBe(7200);
    expect(preSnap.firstPurchaseItemKind).toBe('turret');
    expect(preSnap.firstPurchaseItemId).toBe('gatling-twin');
    expect(preSnap.firstPurchaseCost).toBe(60);
    expect(preSnap.firstPurchaseAfterDefeatMs).toBeNull();

    // Case 2: Fresh player dies in Run 1, skips purchase, then makes first purchase after Run 2
    const crossRun = new OnboardingFunnelTracker({ isFreshProfile: true });
    crossRun.onRunEnd({
      outcome: 'defeat',
      finalTide: 2,
      elapsedMs: 40000,
      overheatedAtDeath: false,
      ashEarned: 15,
      firstDefeatSupplyAsh: 15,
    });
    crossRun.onNewRun();
    crossRun.onArmoryOpened(92000);
    crossRun.onArmoryPurchase(95500, 'card', 'tide-glass-bounty', 30);
    const crossSnap = crossRun.getSnapshot();
    expect(crossSnap.runIndex).toBe(2);
    expect(crossSnap.firstDefeatElapsedMs).toBe(40000);
    expect(crossSnap.firstPurchaseMs).toBe(95500);
    expect(crossSnap.firstPurchaseAfterDefeatMs).toBe(55500);
  });

  it('short-circuits every recording and lifecycle method when disabled === true', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true, disabled: true });
    expect(tracker.isEnabled()).toBe(false);

    tracker.recordAimMove(100);
    tracker.recordHit(200);
    tracker.recordKill(300);
    tracker.recordThrottleShift(400, true);
    tracker.recordDownshift(500);
    tracker.recordOverheat(600);
    tracker.recordThermalRescueShown(700);
    tracker.recordThermalRescueResolved(800);
    tracker.onTideStart(1, 0);
    tracker.onTideClear(1, 10000, 12, 2);
    tracker.onRuleCardDraftOffered(1, 10500, ['c1', 'c2', 'c3']);
    tracker.onRuleCardPicked(1, 12000, 'c1');
    tracker.onEarlyDangerCueShown('cinder-dart', 1, 3000);
    tracker.onEarlyDangerCueShown('ember-spitter', 3, 25000);
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 3,
      elapsedMs: 30000,
      overheatedAtDeath: true,
      ashEarned: 25,
      firstDefeatSupplyAsh: 15,
    });
    tracker.onArmoryOpened(32000);
    tracker.onArmoryPurchase(34000, 'bonus', 'hull-reinforce', 15);
    tracker.onNewRun();

    const snap = tracker.getSnapshot();
    expect(snap.enabled).toBe(false);
    expect(snap.isFreshProfile).toBe(true);
    expect(snap.runIndex).toBe(1);
    expect(snap.firstAimMoveMs).toBeNull();
    expect(snap.firstHitMs).toBeNull();
    expect(snap.firstKillMs).toBeNull();
    expect(snap.firstThrottleShiftMs).toBeNull();
    expect(snap.firstDownshiftMs).toBeNull();
    expect(snap.firstOverheatMs).toBeNull();
    expect(snap.overheatCount).toBe(0);
    expect(snap.thermalRescueShownCount).toBe(0);
    expect(snap.thermalRescueResolvedCount).toBe(0);
    expect(snap.firstThermalRescueShownMs).toBeNull();
    expect(snap.firstThermalRescueResolvedMs).toBeNull();
    expect(snap.currentRunHighestTide).toBe(0);
    expect(snap.currentRunOverheatCount).toBe(0);
    expect(snap.currentRunThermalRescueShownCount).toBe(0);
    expect(snap.currentRunThermalRescueResolvedCount).toBe(0);
    expect(snap.currentRunOutcome).toBeNull();
    expect(snap.earlyTides).toEqual([
      { tide: 1, enteredMs: null, clearedMs: null, durationMs: null, hullDamageTaken: 0, overheats: 0 },
      { tide: 2, enteredMs: null, clearedMs: null, durationMs: null, hullDamageTaken: 0, overheats: 0 },
      { tide: 3, enteredMs: null, clearedMs: null, durationMs: null, hullDamageTaken: 0, overheats: 0 },
    ]);
    expect(snap.firstDraftOfferedMs).toBeNull();
    expect(snap.firstDraftPickedMs).toBeNull();
    expect(snap.firstDraftDecisionMs).toBeNull();
    expect(snap.firstDraftPickedCardId).toBeNull();
    expect(snap.firstDraftCardCount).toBe(0);
    expect(snap.earlyDangerCuesShownCount).toBe(0);
    expect(snap.earlyDangerCuesUniqueCount).toBe(0);
    expect(snap.earlyDangerCuesMask).toBe(0);
    expect(snap.firstEarlyDangerCueMs).toBeNull();
    expect(snap.firstDefeatTide).toBeNull();
    expect(snap.firstDefeatElapsedMs).toBeNull();
    expect(snap.firstDefeatOverheated).toBe(false);
    expect(snap.firstDefeatCause).toBeNull();
    expect(snap.firstDefeatAshEarned).toBeNull();
    expect(snap.firstDefeatSupplyGranted).toBe(false);
    expect(snap.firstArmoryOpenMs).toBeNull();
    expect(snap.firstPurchaseMs).toBeNull();
    expect(snap.firstPurchaseItemKind).toBeNull();
    expect(snap.firstPurchaseItemId).toBeNull();
    expect(snap.firstPurchaseCost).toBeNull();
    expect(snap.firstPurchaseAfterDefeatMs).toBeNull();
  });

  it('sanitizes NaN, Infinity, -Infinity, negative values, -0, out-of-order timestamps, and out-of-range tides cleanly', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });

    // Non-finite and negative timestamps & -0
    tracker.recordAimMove(Number.NaN);
    tracker.recordHit(Number.POSITIVE_INFINITY);
    tracker.recordKill(Number.NEGATIVE_INFINITY);
    tracker.recordThrottleShift(-450, false);
    tracker.recordDownshift(-0);
    tracker.recordOverheat(Number.NaN);
    tracker.recordThermalRescueShown(-12);
    tracker.recordThermalRescueResolved(Number.POSITIVE_INFINITY);

    // Out-of-range tides for T1-T3 slots
    tracker.onTideStart(0, 100);
    tracker.onTideStart(-3, 100);
    tracker.onTideStart(Number.NaN, 100);
    tracker.onTideStart(Number.POSITIVE_INFINITY, 100);
    tracker.onTideStart(4, 50000);
    tracker.onTideClear(0, 200, 10, 1);
    tracker.onTideClear(-1, 200, 10, 1);
    tracker.onTideClear(Number.NaN, 200, 10, 1);
    tracker.onTideClear(5, 65000, 20, 2);

    // Tide 1: out-of-order timestamps (cleared < entered) + non-finite damage/overheats + duplicate idempotency
    tracker.onTideStart(1, 5000);
    tracker.onTideStart(1, 9000); // duplicate start ignored
    tracker.onTideClear(1, 3000, Number.NaN, -4);
    tracker.onTideClear(1, 12000, 99, 9); // duplicate clear ignored

    // Tide 2: clear without prior start -> durationMs stays null; late start must not corrupt enteredMs
    tracker.onTideClear(2, 14000, Number.POSITIVE_INFINITY, Number.NaN);
    tracker.onTideStart(2, 15000);

    // Tide 3: negative damage + fractional overheat count
    tracker.onTideStart(3, -100);
    tracker.onTideClear(3, 4500, -25, 2.9);

    // Out-of-order draft timestamps: picked < offered -> firstDraftDecisionMs === 0
    tracker.onRuleCardDraftOffered(1, 15000, []);
    tracker.onRuleCardPicked(1, 11000, '');

    // Unknown danger cue IDs ignored without affecting counters or currentRunHighestTide
    tracker.onEarlyDangerCueShown('', 99, 1000);
    tracker.onEarlyDangerCueShown('slag-aegis', 99, 2000);
    tracker.onEarlyDangerCueShown('ember-spitter', Number.NaN, -50);

    // Malformed defeat payload + out-of-order purchase timestamp (purchase < defeat -> 0)
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: Number.NaN,
      elapsedMs: 20000,
      overheatedAtDeath: false,
      ashEarned: Number.NEGATIVE_INFINITY,
      firstDefeatSupplyAsh: Number.POSITIVE_INFINITY,
    });
    tracker.onArmoryOpened(Number.NaN);
    tracker.onArmoryPurchase(12000, 'bonus', '', -30);

    const snap = tracker.getSnapshot();
    assertAllSnapshotNumbersValid(snap);

    expect(snap.firstAimMoveMs).toBe(0);
    expect(snap.firstHitMs).toBe(0);
    expect(snap.firstKillMs).toBe(0);
    expect(snap.firstThrottleShiftMs).toBe(0);
    expect(snap.firstDownshiftMs).toBe(0);
    expect(snap.firstOverheatMs).toBe(0);
    expect(snap.firstThermalRescueShownMs).toBe(0);
    expect(snap.firstThermalRescueResolvedMs).toBe(0);

    // Highest valid tide reached (unknown danger cue at tide 99 did NOT pollute this)
    expect(snap.currentRunHighestTide).toBe(5);
    expect(snap.earlyTides).toHaveLength(3);
    expect(snap.earlyTides[0]).toEqual({
      tide: 1,
      enteredMs: 5000,
      clearedMs: 3000,
      durationMs: 0,
      hullDamageTaken: 0,
      overheats: 0,
    });
    expect(snap.earlyTides[1]).toEqual({
      tide: 2,
      enteredMs: null,
      clearedMs: 14000,
      durationMs: null,
      hullDamageTaken: 0,
      overheats: 0,
    });
    expect(snap.earlyTides[2]).toEqual({
      tide: 3,
      enteredMs: 0,
      clearedMs: 4500,
      durationMs: 4500,
      hullDamageTaken: 0,
      overheats: 2,
    });

    expect(snap.firstDraftOfferedMs).toBe(15000);
    expect(snap.firstDraftPickedMs).toBe(11000);
    expect(snap.firstDraftDecisionMs).toBe(0);
    expect(snap.firstDraftPickedCardId).toBeNull();
    expect(snap.firstDraftCardCount).toBe(0);

    expect(snap.earlyDangerCuesShownCount).toBe(1);
    expect(snap.earlyDangerCuesUniqueCount).toBe(1);
    expect(snap.earlyDangerCuesMask).toBe(EARLY_DANGER_CUE_BIT_EMBER_SPITTER);
    expect(snap.firstEarlyDangerCueMs).toBe(0);

    expect(snap.firstDefeatTide).toBe(0);
    expect(snap.firstDefeatElapsedMs).toBe(20000);
    expect(snap.firstDefeatAshEarned).toBe(0);
    expect(snap.firstDefeatSupplyGranted).toBe(false);
    expect(snap.firstArmoryOpenMs).toBe(0);
    expect(snap.firstPurchaseMs).toBe(12000);
    expect(snap.firstPurchaseItemId).toBeNull();
    expect(snap.firstPurchaseCost).toBe(0);
    expect(snap.firstPurchaseAfterDefeatMs).toBe(0);

    // Picked without prior offer -> firstDraftDecisionMs stays null
    const orphanPick = new OnboardingFunnelTracker({ isFreshProfile: true });
    orphanPick.onRuleCardPicked(1, 9000, 'card-orphan');
    const orphanSnap = orphanPick.getSnapshot();
    expect(orphanSnap.firstDraftOfferedMs).toBeNull();
    expect(orphanSnap.firstDraftPickedMs).toBe(9000);
    expect(orphanSnap.firstDraftDecisionMs).toBeNull();
    expect(orphanSnap.firstDraftPickedCardId).toBe('card-orphan');
  });

  it('enforces same-run onRunEnd() idempotency (victory-then-defeat & larger finalTide) and ignores invalid outcomes', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    tracker.onTideStart(1, 500);

    // Invalid outcomes are ignored and must NOT lock the run or mutate tide/defeat state
    tracker.onRunEnd({
      outcome: 'abandoned' as unknown as FunnelRunOutcome,
      finalTide: 15,
      elapsedMs: 12000,
      overheatedAtDeath: true,
      ashEarned: 80,
      firstDefeatSupplyAsh: 15,
    });
    tracker.onRunEnd({
      outcome: '' as unknown as FunnelRunOutcome,
      finalTide: 18,
      elapsedMs: 14000,
      overheatedAtDeath: true,
      ashEarned: 90,
      firstDefeatSupplyAsh: 15,
    });

    const afterInvalid = tracker.getSnapshot();
    expect(afterInvalid.currentRunHighestTide).toBe(1);
    expect(afterInvalid.currentRunOutcome).toBeNull();
    expect(afterInvalid.firstDefeatTide).toBeNull();
    expect(afterInvalid.firstDefeatElapsedMs).toBeNull();
    expect(afterInvalid.firstDefeatOverheated).toBe(false);
    expect(afterInvalid.firstDefeatCause).toBeNull();
    expect(afterInvalid.firstDefeatAshEarned).toBeNull();
    expect(afterInvalid.firstDefeatSupplyGranted).toBe(false);

    // Valid victory locks Run 1 outcome and highest tide
    tracker.onRunEnd({
      outcome: 'victory',
      finalTide: 12,
      elapsedMs: 240000,
      overheatedAtDeath: false,
      isBossTide: true,
      ashEarned: 120,
    });

    // Duplicate same-run defeat with a larger finalTide must be completely ignored
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 20,
      elapsedMs: 245000,
      overheatedAtDeath: true,
      isBossTide: true,
      ashEarned: 999,
      firstDefeatSupplyAsh: 15,
    });

    const afterDuplicateDefeat = tracker.getSnapshot();
    expect(afterDuplicateDefeat.currentRunHighestTide).toBe(12);
    expect(afterDuplicateDefeat.currentRunOutcome).toBe('victory');
    expect(afterDuplicateDefeat.firstDefeatTide).toBeNull();
    expect(afterDuplicateDefeat.firstDefeatElapsedMs).toBeNull();
    expect(afterDuplicateDefeat.firstDefeatOverheated).toBe(false);
    expect(afterDuplicateDefeat.firstDefeatCause).toBeNull();
    expect(afterDuplicateDefeat.firstDefeatAshEarned).toBeNull();
    expect(afterDuplicateDefeat.firstDefeatSupplyGranted).toBe(false);

    // Run 2: legitimate first defeat still records, then duplicate same-run victory/defeat is ignored
    tracker.onNewRun();
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 5,
      elapsedMs: 310000,
      overheatedAtDeath: false,
      killedBySpitter: true,
      ashEarned: 32,
      firstDefeatSupplyAsh: 15,
    });
    tracker.onRunEnd({
      outcome: 'victory',
      finalTide: 19,
      elapsedMs: 320000,
      overheatedAtDeath: true,
      isBossTide: true,
      ashEarned: 400,
      firstDefeatSupplyAsh: 0,
    });
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 21,
      elapsedMs: 325000,
      overheatedAtDeath: true,
      isBossTide: true,
      ashEarned: 500,
      firstDefeatSupplyAsh: 0,
    });

    const afterRun2Duplicates = tracker.getSnapshot();
    expect(afterRun2Duplicates.runIndex).toBe(2);
    expect(afterRun2Duplicates.currentRunHighestTide).toBe(5);
    expect(afterRun2Duplicates.currentRunOutcome).toBe('defeat');
    expect(afterRun2Duplicates.firstDefeatTide).toBe(5);
    expect(afterRun2Duplicates.firstDefeatElapsedMs).toBe(310000);
    expect(afterRun2Duplicates.firstDefeatOverheated).toBe(false);
    expect(afterRun2Duplicates.firstDefeatCause).toBe('spitter_chip');
    expect(afterRun2Duplicates.firstDefeatAshEarned).toBe(32);
    expect(afterRun2Duplicates.firstDefeatSupplyGranted).toBe(true);
  });

  it('pairs first rule-card decision latency within the same run, prevents orphan offer inversion, and counts only valid cardIds', () => {
    // Case 1: Run 1 draft offered without pick -> onNewRun() -> Run 2 draft offered and picked
    const crossRunDraft = new OnboardingFunnelTracker({ isFreshProfile: true });
    crossRunDraft.onRuleCardDraftOffered(1, 15000, ['c1', 'c2', 'c3']);
    crossRunDraft.onNewRun();
    crossRunDraft.onRuleCardDraftOffered(1, 60000, ['c4', 'c5']);
    crossRunDraft.onRuleCardPicked(1, 62400, 'c5');

    const crossRunSnap = crossRunDraft.getSnapshot();
    expect(crossRunSnap.firstDraftOfferedMs).toBe(15000);
    expect(crossRunSnap.firstDraftCardCount).toBe(3);
    expect(crossRunSnap.firstDraftPickedMs).toBe(62400);
    expect(crossRunSnap.firstDraftDecisionMs).toBe(2400);
    expect(crossRunSnap.firstDraftPickedCardId).toBe('c5');

    // Case 2: Run 1 draft offered without pick -> onNewRun() -> Run 2 orphan pick (no Run 2 offer)
    const crossRunOrphan = new OnboardingFunnelTracker({ isFreshProfile: true });
    crossRunOrphan.onRuleCardDraftOffered(1, 15000, ['c1', 'c2']);
    crossRunOrphan.onNewRun();
    crossRunOrphan.onRuleCardPicked(1, 55000, 'c2');

    const crossRunOrphanSnap = crossRunOrphan.getSnapshot();
    expect(crossRunOrphanSnap.firstDraftOfferedMs).toBe(15000);
    expect(crossRunOrphanSnap.firstDraftPickedMs).toBe(55000);
    expect(crossRunOrphanSnap.firstDraftDecisionMs).toBeNull();
    expect(crossRunOrphanSnap.firstDraftPickedCardId).toBe('c2');

    // Case 3: Orphan pick first -> later draft offer must NOT backfill firstDraftOfferedMs/CardCount
    const orphanPickThenOffer = new OnboardingFunnelTracker({ isFreshProfile: true });
    orphanPickThenOffer.onRuleCardPicked(1, 9000, 'card-orphan');
    orphanPickThenOffer.onRuleCardDraftOffered(2, 25000, ['x1', 'x2', 'x3']);

    const orphanSnap = orphanPickThenOffer.getSnapshot();
    expect(orphanSnap.firstDraftOfferedMs).toBeNull();
    expect(orphanSnap.firstDraftCardCount).toBe(0);
    expect(orphanSnap.firstDraftPickedMs).toBe(9000);
    expect(orphanSnap.firstDraftDecisionMs).toBeNull();
    expect(orphanSnap.firstDraftPickedCardId).toBe('card-orphan');

    // Case 4: cardIds containing empty strings and non-string entries
    const mixedCardIds = new OnboardingFunnelTracker({ isFreshProfile: true });
    mixedCardIds.onRuleCardDraftOffered(1, 10000, [
      'valid-a',
      '',
      null as unknown as string,
      undefined as unknown as string,
      42 as unknown as string,
      'valid-b',
    ]);
    expect(mixedCardIds.getSnapshot().firstDraftCardCount).toBe(2);

    // Case 5: non-array cardIds payloads
    const nonArrayNull = new OnboardingFunnelTracker({ isFreshProfile: true });
    nonArrayNull.onRuleCardDraftOffered(1, 10000, null as unknown as readonly string[]);
    expect(nonArrayNull.getSnapshot().firstDraftCardCount).toBe(0);

    const nonArrayObject = new OnboardingFunnelTracker({ isFreshProfile: true });
    nonArrayObject.onRuleCardDraftOffered(1, 10000, {
      length: 3,
      0: 'fake-card',
    } as unknown as readonly string[]);
    expect(nonArrayObject.getSnapshot().firstDraftCardCount).toBe(0);
  });

  it('ignores invalid Armory purchase itemKind without locking out the first valid purchase', () => {
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 3,
      elapsedMs: 30000,
      overheatedAtDeath: false,
      ashEarned: 20,
      firstDefeatSupplyAsh: 15,
    });

    tracker.onArmoryPurchase(32000, 'invalid-kind' as unknown as ArmoryPurchaseKind, 'ghost-1', 20);
    tracker.onArmoryPurchase(32500, '' as unknown as ArmoryPurchaseKind, 'ghost-2', 10);
    tracker.onArmoryPurchase(33000, undefined as unknown as ArmoryPurchaseKind, 'ghost-3', 10);

    const beforeValid = tracker.getSnapshot();
    expect(beforeValid.firstPurchaseMs).toBeNull();
    expect(beforeValid.firstPurchaseItemKind).toBeNull();
    expect(beforeValid.firstPurchaseItemId).toBeNull();
    expect(beforeValid.firstPurchaseCost).toBeNull();
    expect(beforeValid.firstPurchaseAfterDefeatMs).toBeNull();

    tracker.onArmoryPurchase(36500, 'turret', 'gatling-twin', 45);

    const afterValid = tracker.getSnapshot();
    expect(afterValid.firstPurchaseMs).toBe(36500);
    expect(afterValid.firstPurchaseItemKind).toBe('turret');
    expect(afterValid.firstPurchaseItemId).toBe('gatling-twin');
    expect(afterValid.firstPurchaseCost).toBe(45);
    expect(afterValid.firstPurchaseAfterDefeatMs).toBe(6500);
  });

  it('sanitizes fractional finalTide consistently between currentRunHighestTide and firstDefeatTide', () => {
    const fractionalAboveOne = new OnboardingFunnelTracker({ isFreshProfile: true });
    fractionalAboveOne.onRunEnd({
      outcome: 'defeat',
      finalTide: 3.9,
      elapsedMs: 42000,
      overheatedAtDeath: false,
      ashEarned: 18.7,
    });
    const snapAboveOne = fractionalAboveOne.getSnapshot();
    assertAllSnapshotNumbersValid(snapAboveOne);
    expect(snapAboveOne.currentRunHighestTide).toBe(3);
    expect(snapAboveOne.firstDefeatTide).toBe(3);
    expect(snapAboveOne.firstDefeatAshEarned).toBe(18);

    const fractionalBelowOne = new OnboardingFunnelTracker({ isFreshProfile: true });
    fractionalBelowOne.onRunEnd({
      outcome: 'defeat',
      finalTide: 0.8,
      elapsedMs: 12000,
      overheatedAtDeath: false,
      ashEarned: 5,
    });
    const snapBelowOne = fractionalBelowOne.getSnapshot();
    assertAllSnapshotNumbersValid(snapBelowOne);
    expect(snapBelowOne.currentRunHighestTide).toBe(0);
    expect(snapBelowOne.firstDefeatTide).toBe(0);
  });

  it('Audit P1-4: ignores late in-run combat events after onRunEnd() while allowing Armory conversion & onNewRun(), and trims/normalizes whitespace-only IDs', () => {
    // 1. Late combat events after onRunEnd() must be completely ignored
    const tracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    tracker.onTideStart(1, 500);
    tracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 1,
      elapsedMs: 5000,
      overheatedAtDeath: false,
      ashEarned: 15,
      firstDefeatSupplyAsh: 15,
    });

    tracker.recordAimMove(5100);
    tracker.recordHit(5200);
    tracker.recordKill(5300);
    tracker.recordThrottleShift(5400, false);
    tracker.recordDownshift(5500);
    tracker.recordOverheat(5600);
    tracker.recordThermalRescueShown(5700);
    tracker.recordThermalRescueResolved(5800);
    tracker.onTideStart(2, 5900);
    tracker.onTideClear(1, 6000, 14, 2);
    tracker.onRuleCardDraftOffered(2, 6100, ['c1', 'c2', 'c3']);
    tracker.onRuleCardPicked(2, 6200, 'c1');
    tracker.onEarlyDangerCueShown('cinder-dart', 1, 6300);

    const afterLateEvents = tracker.getSnapshot();
    expect(afterLateEvents.currentRunOutcome).toBe('defeat');
    expect(afterLateEvents.currentRunHighestTide).toBe(1);
    expect(afterLateEvents.firstAimMoveMs).toBeNull();
    expect(afterLateEvents.firstHitMs).toBeNull();
    expect(afterLateEvents.firstKillMs).toBeNull();
    expect(afterLateEvents.firstThrottleShiftMs).toBeNull();
    expect(afterLateEvents.firstDownshiftMs).toBeNull();
    expect(afterLateEvents.firstOverheatMs).toBeNull();
    expect(afterLateEvents.overheatCount).toBe(0);
    expect(afterLateEvents.currentRunOverheatCount).toBe(0);
    expect(afterLateEvents.thermalRescueShownCount).toBe(0);
    expect(afterLateEvents.currentRunThermalRescueShownCount).toBe(0);
    expect(afterLateEvents.thermalRescueResolvedCount).toBe(0);
    expect(afterLateEvents.currentRunThermalRescueResolvedCount).toBe(0);
    expect(afterLateEvents.earlyTides[0].clearedMs).toBeNull();
    expect(afterLateEvents.earlyTides[1].enteredMs).toBeNull();
    expect(afterLateEvents.firstDraftOfferedMs).toBeNull();
    expect(afterLateEvents.firstDraftPickedMs).toBeNull();
    expect(afterLateEvents.earlyDangerCuesShownCount).toBe(0);

    // 2. Post-run Armory conversion MUST still work after onRunEnd()
    tracker.onArmoryOpened(7000);
    tracker.onArmoryPurchase(8500, 'bonus', '  hull-reinforce  ', 15);
    const afterArmory = tracker.getSnapshot();
    expect(afterArmory.firstArmoryOpenMs).toBe(7000);
    expect(afterArmory.firstPurchaseMs).toBe(8500);
    expect(afterArmory.firstPurchaseItemKind).toBe('bonus');
    expect(afterArmory.firstPurchaseItemId).toBe('hull-reinforce');
    expect(afterArmory.firstPurchaseCost).toBe(15);
    expect(afterArmory.firstPurchaseAfterDefeatMs).toBe(3500);

    // 3. onNewRun() clears currentRunOutcome and re-enables combat telemetry cleanly
    tracker.onNewRun();
    tracker.onTideStart(1, 10000);
    tracker.recordAimMove(10500);
    tracker.recordOverheat(12000);
    const run2Snap = tracker.getSnapshot();
    expect(run2Snap.runIndex).toBe(2);
    expect(run2Snap.currentRunOutcome).toBeNull();
    expect(run2Snap.firstAimMoveMs).toBe(10500);
    expect(run2Snap.firstOverheatMs).toBe(12000);
    expect(run2Snap.overheatCount).toBe(1);
    expect(run2Snap.currentRunOverheatCount).toBe(1);

    // 4. Whitespace-only IDs are ignored in countValidCardIds and normalized to null in picked/purchase IDs
    const wsTracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    wsTracker.onRuleCardDraftOffered(1, 1000, ['   ', '\t\n', 'valid-a', '  valid-b  ', '']);
    wsTracker.onRuleCardPicked(1, 2200, '   \t ');
    wsTracker.onArmoryPurchase(5000, 'bonus', '   \n ', 15);
    const wsSnap = wsTracker.getSnapshot();
    expect(wsSnap.firstDraftCardCount).toBe(2);
    expect(wsSnap.firstDraftPickedCardId).toBeNull();
    expect(wsSnap.firstPurchaseMs).toBe(5000);
    expect(wsSnap.firstPurchaseItemId).toBeNull();

    const trimmedPickTracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    trimmedPickTracker.onRuleCardDraftOffered(1, 1000, ['  chassis-heat-sink  ']);
    trimmedPickTracker.onRuleCardPicked(1, 1800, '  chassis-heat-sink  ');
    expect(trimmedPickTracker.getSnapshot().firstDraftCardCount).toBe(1);
    expect(trimmedPickTracker.getSnapshot().firstDraftPickedCardId).toBe('chassis-heat-sink');
  });

  it('[Audit 9f3b8fc7 P1-3a & db13d24d P1-5/P2-6] reconciles stripped first-defeat supply, ignores duplicate same-run draft offers for decision latency, and caps rescue resolutions at shown count', () => {
    // 1. [9f3b8fc7 P1-3a] reconcileStrippedFirstDefeatSupply rolls back firstDefeatSupplyGranted & firstDefeatAshEarned idempotently
    const supplyTracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    supplyTracker.onTideStart(1, 0);
    supplyTracker.onRunEnd({
      outcome: 'defeat',
      finalTide: 1,
      elapsedMs: 12000,
      overheatedAtDeath: false,
      killedBySpitter: false,
      ashEarned: 20,
      firstDefeatSupplyAsh: 16,
    });
    expect(supplyTracker.getSnapshot().firstDefeatSupplyGranted).toBe(true);
    expect(supplyTracker.getSnapshot().firstDefeatAshEarned).toBe(20);

    // Invalid/zero strip is a no-op
    supplyTracker.reconcileStrippedFirstDefeatSupply(0);
    supplyTracker.reconcileStrippedFirstDefeatSupply(Number.NaN);
    expect(supplyTracker.getSnapshot().firstDefeatSupplyGranted).toBe(true);
    expect(supplyTracker.getSnapshot().firstDefeatAshEarned).toBe(20);

    // Real strip flips flag & subtracts stripped supply; duplicate strip is idempotent
    supplyTracker.reconcileStrippedFirstDefeatSupply(16);
    expect(supplyTracker.getSnapshot().firstDefeatSupplyGranted).toBe(false);
    expect(supplyTracker.getSnapshot().firstDefeatAshEarned).toBe(4);
    supplyTracker.reconcileStrippedFirstDefeatSupply(16);
    expect(supplyTracker.getSnapshot().firstDefeatAshEarned).toBe(4);

    // 2. [db13d24d P1-5] Duplicate same-run onRuleCardDraftOffered must NOT overwrite activeDraftOfferedMs
    const dupOfferTracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    dupOfferTracker.onTideStart(1, 0);
    dupOfferTracker.onRuleCardDraftOffered(1, 18800, ['c1', 'c2', 'c3']);
    dupOfferTracker.onRuleCardDraftOffered(1, 21000, ['c1', 'c2', 'c3']);
    dupOfferTracker.onRuleCardPicked(1, 22150, 'c2');
    const dupSnap = dupOfferTracker.getSnapshot();
    expect(dupSnap.firstDraftOfferedMs).toBe(18800);
    expect(dupSnap.firstDraftPickedMs).toBe(22150);
    expect(dupSnap.firstDraftDecisionMs).toBe(3350);

    // 3. [db13d24d P2-6] recordThermalRescueResolved never exceeds currentRunThermalRescueShownCount
    const rescueTracker = new OnboardingFunnelTracker({ isFreshProfile: true });
    rescueTracker.onTideStart(2, 5000);
    rescueTracker.recordThermalRescueResolved(6000); // orphan without shown -> ignored
    expect(rescueTracker.getSnapshot().thermalRescueResolvedCount).toBe(0);
    expect(rescueTracker.getSnapshot().firstThermalRescueResolvedMs).toBeNull();

    rescueTracker.recordThermalRescueShown(7000);
    rescueTracker.recordThermalRescueResolved(8200);
    rescueTracker.recordThermalRescueResolved(9000); // duplicate -> ignored
    const rSnap = rescueTracker.getSnapshot();
    expect(rSnap.thermalRescueShownCount).toBe(1);
    expect(rSnap.thermalRescueResolvedCount).toBe(1);
    expect(rSnap.currentRunThermalRescueResolvedCount).toBe(1);
    expect(rSnap.firstThermalRescueResolvedMs).toBe(8200);
  });

  it('[Audit 0b6aa45f Finding 5] resets stale activeDraftOfferedMs on valid onTideStart across skipped drafts and ignores tide <= 0 / NaN in onRuleCardDraftOffered', () => {
    // 1. Skipped Tide 1 draft -> valid onTideStart(2) clears stale activeDraftOfferedMs -> Tide 2 draft pick measures Tide 2 decision latency
    const skippedDraft = new OnboardingFunnelTracker({ isFreshProfile: true });
    skippedDraft.onTideStart(1, 0);
    skippedDraft.onRuleCardDraftOffered(1, 15000, ['c1', 'c2', 'c3']);
    // Invalid tide start (0 / NaN) must NOT disturb an active draft offer
    skippedDraft.onTideStart(0, 16000);
    skippedDraft.onTideStart(Number.NaN, 16500);
    // Valid Tide 2 start clears stale Tide 1 offer timestamp
    skippedDraft.onTideStart(2, 20000);
    skippedDraft.onRuleCardDraftOffered(2, 35000, ['c4', 'c5']);
    skippedDraft.onRuleCardPicked(2, 37200, 'c5');
    const skippedSnap = skippedDraft.getSnapshot();
    expect(skippedSnap.firstDraftOfferedMs).toBe(15000);
    expect(skippedSnap.firstDraftCardCount).toBe(3);
    expect(skippedSnap.firstDraftPickedMs).toBe(37200);
    expect(skippedSnap.firstDraftDecisionMs).toBe(2200);
    expect(skippedSnap.firstDraftPickedCardId).toBe('c5');

    // 2. Skipped Tide 1 draft -> valid onTideStart(2) -> orphan pick on Tide 2 (no Tide 2 offer) leaves decisionMs null
    const skippedThenOrphan = new OnboardingFunnelTracker({ isFreshProfile: true });
    skippedThenOrphan.onTideStart(1, 0);
    skippedThenOrphan.onRuleCardDraftOffered(1, 15000, ['c1', 'c2']);
    skippedThenOrphan.onTideStart(2, 20000);
    skippedThenOrphan.onRuleCardPicked(2, 38000, 'c2');
    const skippedOrphanSnap = skippedThenOrphan.getSnapshot();
    expect(skippedOrphanSnap.firstDraftOfferedMs).toBe(15000);
    expect(skippedOrphanSnap.firstDraftPickedMs).toBe(38000);
    expect(skippedOrphanSnap.firstDraftDecisionMs).toBeNull();

    // 3. Invalid tide (0 / negative / NaN / fractional < 1) in BOTH onRuleCardDraftOffered and onRuleCardPicked is ignored
    const badTideOffer = new OnboardingFunnelTracker({ isFreshProfile: true });
    badTideOffer.onRuleCardDraftOffered(0, 5000, ['bad-0']);
    badTideOffer.onRuleCardPicked(0, 5200, 'bad-0');
    badTideOffer.onRuleCardDraftOffered(-2, 5500, ['bad-neg']);
    badTideOffer.onRuleCardPicked(-1, 5700, 'bad-neg');
    badTideOffer.onRuleCardDraftOffered(Number.NaN, 6000, ['bad-nan']);
    badTideOffer.onRuleCardPicked(Number.NaN, 6200, 'bad-nan');
    badTideOffer.onRuleCardDraftOffered(0.9, 6500, ['bad-frac']);
    badTideOffer.onRuleCardPicked(0.9, 6700, 'bad-frac');
    const beforeValidOffer = badTideOffer.getSnapshot();
    expect(beforeValidOffer.firstDraftOfferedMs).toBeNull();
    expect(beforeValidOffer.firstDraftPickedMs).toBeNull();
    expect(beforeValidOffer.firstDraftCardCount).toBe(0);

    // Subsequent valid Tide 1 offer is NOT cleared by an invalid-tide pick and measures accurate decision latency
    badTideOffer.onRuleCardDraftOffered(1, 12000, ['ok-1', 'ok-2']);
    badTideOffer.onRuleCardPicked(0, 12500, 'bad-interrupt');
    badTideOffer.onRuleCardPicked(Number.NaN, 12800, 'bad-interrupt-nan');
    badTideOffer.onRuleCardPicked(1, 14500, 'ok-2');
    const afterValidOffer = badTideOffer.getSnapshot();
    expect(afterValidOffer.firstDraftOfferedMs).toBe(12000);
    expect(afterValidOffer.firstDraftCardCount).toBe(2);
    expect(afterValidOffer.firstDraftPickedMs).toBe(14500);
    expect(afterValidOffer.firstDraftDecisionMs).toBe(2500);
    expect(afterValidOffer.firstDraftPickedCardId).toBe('ok-2');
  });

  it('[Audit c8aff527 #3] isolates active draft decision latency across tides even without intervening onTideStart', () => {
    // 1. offer(1) -> offer(3) -> pick(3) without intervening onTideStart:
    //    firstDraftOfferedMs stays locked to Tide 1, while firstDraftDecisionMs uses Tide 3's offer.
    const crossTideOffer = new OnboardingFunnelTracker({ isFreshProfile: true });
    crossTideOffer.onRuleCardDraftOffered(1, 15000, ['c1', 'c2', 'c3']);
    crossTideOffer.onRuleCardDraftOffered(3, 45000, ['c4', 'c5']);
    // Same-tide duplicate offer on Tide 3 (including fractional tide truncating to 3) keeps Tide 3's first offer ms
    crossTideOffer.onRuleCardDraftOffered(3.8, 46400, ['c4', 'c5']);
    crossTideOffer.onRuleCardPicked(3, 47200, 'c5');
    const crossTideOfferSnap = crossTideOffer.getSnapshot();
    expect(crossTideOfferSnap.firstDraftOfferedMs).toBe(15000);
    expect(crossTideOfferSnap.firstDraftCardCount).toBe(3);
    expect(crossTideOfferSnap.firstDraftPickedMs).toBe(47200);
    expect(crossTideOfferSnap.firstDraftDecisionMs).toBe(2200);
    expect(crossTideOfferSnap.firstDraftPickedCardId).toBe('c5');

    // 2. offer(1) -> pick(3) without intervening onTideStart or Tide 3 offer:
    //    orphan pick on Tide 3 never pairs against skipped Tide 1 offer (decisionMs === null).
    const crossTideOrphan = new OnboardingFunnelTracker({ isFreshProfile: true });
    crossTideOrphan.onRuleCardDraftOffered(1, 15000, ['c1', 'c2']);
    crossTideOrphan.onRuleCardPicked(3, 48000, 'c2');
    const crossTideOrphanSnap = crossTideOrphan.getSnapshot();
    expect(crossTideOrphanSnap.firstDraftOfferedMs).toBe(15000);
    expect(crossTideOrphanSnap.firstDraftCardCount).toBe(2);
    expect(crossTideOrphanSnap.firstDraftPickedMs).toBe(48000);
    expect(crossTideOrphanSnap.firstDraftDecisionMs).toBeNull();
    expect(crossTideOrphanSnap.firstDraftPickedCardId).toBe('c2');
  });

  it('maintains strict source isolation (no Phaser, DOM, storage, implicit clocks, randomness, or forbidden terms)', () => {
    const sourcePath = resolve(process.cwd(), 'src', 'game', 'onboardingFunnel.ts');
    const source = readFileSync(sourcePath, 'utf8');

    const forbiddenPatterns: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
      { label: 'phaser', regex: /\bphaser\b/i },
      { label: 'window', regex: /\bwindow\b/ },
      { label: 'document', regex: /\bdocument\b/ },
      { label: 'globalThis', regex: /\bglobalThis\b/ },
      { label: 'localStorage', regex: /\blocalStorage\b/ },
      { label: 'sessionStorage', regex: /\bsessionStorage\b/ },
      { label: 'Canvas API', regex: /\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/ },
      { label: 'Math.random', regex: /\bMath\s*\.\s*random\b/ },
      { label: 'Date.now', regex: /\bDate\s*\.\s*now\b/ },
      { label: 'performance.now', regex: /\bperformance\s*\.\s*now\b/ },
      {
        label: 'forbidden wave/zombie terminology',
        regex: /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i,
      },
      {
        label: 'forbidden camelCase wave terminology',
        regex: /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      },
      {
        label: 'any / ts-ignore / ts-expect-error / eslint-disable',
        regex:
          /:\s*any\b|\bas\s+any\b|\bany\s*\[\s*\]|<\s*any\s*>|@ts-ignore|@ts-expect-error|eslint-disable/,
      },
    ];

    for (const pattern of forbiddenPatterns) {
      expect(pattern.regex.test(source), `matched forbidden ${pattern.label}`).toBe(false);
    }
  });
});
