import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/index.ts';
import {
  DEFAULT_ASHER_SPEC,
  EXPANSION_IMPLEMENTED_CARDS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';
import {
  BATCH1_SYNERGY_PRESETS,
  EXPANSION_BOT_FALLBACK_DEFAULTS,
  chooseDraftCardIndex,
  chooseExpansionBotInput,
  createExpansionBotState,
  evaluateHealthAlerts,
  formatExpansionBalanceMarkdown,
  parseExpansionCliArgs,
  runExpansionBalanceEval,
  stepSimWithCardTelemetry,
  type DraftEvalReport,
  type SoloEvalReport,
} from '../tools/balance/cards-expansion-sim.ts';
import { createRng } from '../tools/balance/rng.ts';

function makeBotTestState(
  turretId: keyof typeof TURRET_BY_ID = 'ridgebreaker',
  cardIds: readonly string[] = [],
): SimState {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const state = createSimState(20261201, {
    ...opts,
    totalTides: 5,
    enableUpgrades: false,
    includeExpansionCards: true,
  });
  state.ashers = [];
  state.tideState.pendingSpawns = [];
  const savedTide = state.tide;
  for (const cid of cardIds) {
    state.tide = 3;
    expect(applyUpgradeCard(state, cid)).toBe(true);
  }
  state.tide = savedTide;
  return state;
}

function makeAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: DEFAULT_ASHER_SPEC.id,
    name: DEFAULT_ASHER_SPEC.name,
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 40,
    radius: 15,
    hp: 120,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 40,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('cards-expansion-sim: determinism, draft & synergy evaluation', () => {
  it('reproduces identical fingerprintHash and field-by-field draft metrics for the same seed and covers all 10 Batch 1 cards without NaN or out-of-range rates', () => {
    const runA = runExpansionBalanceEval({
      mode: 'draft',
      runs: 6,
      maxTides: 5,
      seed: 20261201,
    });
    const runB = runExpansionBalanceEval({
      mode: 'draft',
      runs: 6,
      maxTides: 5,
      seed: 20261201,
    });
    const runDiffSeed = runExpansionBalanceEval({
      mode: 'draft',
      runs: 6,
      maxTides: 5,
      seed: 20261202,
    });

    expect(runA.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(runA.fingerprintHash).toBe(runB.fingerprintHash);
    expect(runA).toEqual(runB);
    expect(runA.fingerprintHash).not.toBe(runDiffSeed.fingerprintHash);

    expect(runA.draft).not.toBeNull();
    expect(runA.solo).toBeNull();
    expect(runA.synergy).toBeNull();

    const draft = runA.draft!;
    expect(draft.runs).toBe(6);
    expect(draft.maxTides).toBe(5);
    expect(draft.byTurret.length).toBe(6);
    expect(Number.isFinite(draft.overallWinRate)).toBe(true);
    expect(draft.overallWinRate).toBeGreaterThanOrEqual(0);
    expect(draft.overallWinRate).toBeLessThanOrEqual(1);
    expect(Number.isFinite(draft.avgTideReached)).toBe(true);
    expect(draft.avgTideReached).toBeGreaterThanOrEqual(1);
    expect(draft.avgTideReached).toBeLessThanOrEqual(5);

    const expectedIds = EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id);
    expect(draft.cards.map((c) => c.cardId)).toEqual(expectedIds);
    expect(draft.cards.length).toBe(10);

    for (const card of draft.cards) {
      expect(Number.isFinite(card.eligibleRuns)).toBe(true);
      expect(Number.isFinite(card.runsOffered)).toBe(true);
      expect(Number.isFinite(card.timesOffered)).toBe(true);
      expect(Number.isFinite(card.runsPicked)).toBe(true);
      expect(card.eligibleRuns).toBeGreaterThanOrEqual(0);
      expect(card.eligibleRuns).toBeLessThanOrEqual(draft.runs);
      expect(card.runsOffered).toBeGreaterThanOrEqual(0);
      expect(card.runsOffered).toBeLessThanOrEqual(card.eligibleRuns);
      expect(card.timesOffered).toBeGreaterThanOrEqual(card.runsOffered);
      expect(card.runsPicked).toBeGreaterThanOrEqual(0);
      expect(card.runsPicked).toBeLessThanOrEqual(card.runsOffered);

      const expectedOfferRate =
        card.eligibleRuns > 0 ? Number((card.runsOffered / card.eligibleRuns).toFixed(4)) : 0;
      const expectedPickRate =
        card.timesOffered > 0 ? Number((card.runsPicked / card.timesOffered).toFixed(4)) : 0;
      expect(card.offerRate).toBe(expectedOfferRate);
      expect(card.pickRateWhenOffered).toBe(expectedPickRate);

      for (const rate of [
        card.offerRate,
        card.pickRateWhenOffered,
        card.winRateWhenPicked,
        card.winRateWhenNotPicked,
      ]) {
        expect(Number.isFinite(rate)).toBe(true);
        expect(rate).toBeGreaterThanOrEqual(0);
        expect(rate).toBeLessThanOrEqual(1);
      }

      expect(Number.isFinite(card.winRateLift)).toBe(true);
      expect(card.winRateLift).toBeGreaterThanOrEqual(-1);
      expect(card.winRateLift).toBeLessThanOrEqual(1);
      expect(Number.isFinite(card.avgTideWhenPicked)).toBe(true);
      expect(card.avgTideWhenPicked).toBeGreaterThanOrEqual(0);
      expect(card.avgTideWhenPicked).toBeLessThanOrEqual(5);
      expect(Number.isFinite(card.triggerEventsPerRun)).toBe(true);
      expect(card.triggerEventsPerRun).toBeGreaterThanOrEqual(0);
      expect(card.totalTriggerEvents).toBeGreaterThanOrEqual(0);
    }

    // Verify excludedTurrets denominator handling: 1 run per turret across 6 turrets
    const bankshotCard = draft.cards.find((c) => c.cardId === 'ballistics-guardrail-bankshot');
    const skewerCard = draft.cards.find((c) => c.cardId === 'ballistics-skewer-rupture');
    const overkillCard = draft.cards.find((c) => c.cardId === 'ballistics-overkill-concussion');
    const gearshiftCard = draft.cards.find((c) => c.cardId === 'chassis-gearshift-surge');
    expect(bankshotCard?.eligibleRuns).toBe(3);
    expect(skewerCard?.eligibleRuns).toBe(3);
    expect(overkillCard?.eligibleRuns).toBe(4);
    expect(gearshiftCard?.eligibleRuns).toBe(6);

    // Verify excluded turret filter yields 0 eligibleRuns without NaN
    const excludedOnlyDraft = runExpansionBalanceEval({
      mode: 'draft',
      runs: 1,
      maxTides: 2,
      seed: 20261201,
      turret: 'cinderlob',
      cardIds: ['ballistics-guardrail-bankshot'],
    });
    const cinderBankshot = excludedOnlyDraft.draft!.cards[0]!;
    expect(cinderBankshot.eligibleRuns).toBe(0);
    expect(cinderBankshot.offerRate).toBe(0);
    expect(cinderBankshot.pickRateWhenOffered).toBe(0);
    expect(cinderBankshot.winRateWhenNotPicked).toBe(0);
    expect(cinderBankshot.winRateLift).toBe(0);

    const md = formatExpansionBalanceMarkdown(runA);
    expect(md).toContain(runA.fingerprintHash);
    expect(md).toContain('出现次');
    expect(md).toContain('适用局');
    for (const id of expectedIds) {
      expect(md).toContain(id);
    }
  });

  it('runs all 4 official Batch 1 synergy presets with positive run counts, active trigger events, and deterministic fingerprintHash', () => {
    const synA = runExpansionBalanceEval({
      mode: 'synergy',
      runs: 6,
      maxTides: 3,
      seed: 20261201,
    });
    const synB = runExpansionBalanceEval({
      mode: 'synergy',
      runs: 6,
      maxTides: 3,
      seed: 20261201,
    });

    expect(synA.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(synA.fingerprintHash).toBe(synB.fingerprintHash);
    expect(synA).toEqual(synB);
    expect(synA.synergy).not.toBeNull();

    const synergy = synA.synergy!;
    expect(synergy.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(synergy.presets.length).toBe(4);
    expect(synergy.presets.map((p) => p.id)).toEqual(
      BATCH1_SYNERGY_PRESETS.map((p) => p.id),
    );

    for (const preset of synergy.presets) {
      expect(preset.runs).toBeGreaterThan(0);
      expect(preset.totalSynergyEvents).toBeGreaterThan(0);
      expect(preset.avgSynergyEventsPerRun).toBeGreaterThan(0);
      expect(Number.isFinite(preset.baselineAvgTide)).toBe(true);
      expect(Number.isFinite(preset.synergyAvgTide)).toBe(true);
      expect(Number.isFinite(preset.tideLift)).toBe(true);
      expect(preset.baselineWinRate).toBeGreaterThanOrEqual(0);
      expect(preset.baselineWinRate).toBeLessThanOrEqual(1);
      expect(preset.synergyWinRate).toBeGreaterThanOrEqual(0);
      expect(preset.synergyWinRate).toBeLessThanOrEqual(1);
      expect(preset.winRateLift).toBeGreaterThanOrEqual(-1);
      expect(preset.winRateLift).toBeLessThanOrEqual(1);
    }
  });

  it('runs deterministic solo ablation, validates DEAD_CARD/AUTO_PICK alert thresholds, and parses CLI args safely', () => {
    const soloA = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 3,
      seed: 20261201,
      turret: 'ridgebreaker',
      cardIds: [
        'chassis-gearshift-surge',
        'ballistics-guardrail-bankshot',
        'ballistics-overkill-concussion',
      ],
    });
    const soloB = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 3,
      seed: 20261201,
      turret: 'ridgebreaker',
      cardIds: [
        'chassis-gearshift-surge',
        'ballistics-guardrail-bankshot',
        'ballistics-overkill-concussion',
      ],
    });

    expect(soloA.fingerprintHash).toBe(soloB.fingerprintHash);
    expect(soloA).toEqual(soloB);
    expect(soloA.solo).not.toBeNull();
    expect(soloA.solo!.cards.length).toBe(3);
    for (const c of soloA.solo!.cards) {
      expect(c.runs).toBe(1);
      expect(c.triggerEventsPerRun).toBeGreaterThan(0);
      expect(Number.isFinite(c.soloTideLift)).toBe(true);
      expect(Number.isFinite(c.soloWinLift)).toBe(true);
      expect(c.baselineWinRate).toBeGreaterThanOrEqual(0);
      expect(c.baselineWinRate).toBeLessThanOrEqual(1);
      expect(c.cardWinRate).toBeGreaterThanOrEqual(0);
      expect(c.cardWinRate).toBeLessThanOrEqual(1);
    }

    // Synthetic boundary verification for DEAD_CARD and AUTO_PICK alerts (keyed on timesOffered)
    const mockDraft: DraftEvalReport = {
      runs: 20,
      maxTides: 20,
      baseSeed: 1,
      overallWinRate: 0.5,
      avgTideReached: 15,
      byTurret: [],
      runSummaries: [],
      fingerprintHash: '00000001',
      cards: [
        {
          cardId: 'chassis-gearshift-surge',
          name: '换档脉涌',
          archetype: 'thermal',
          rarity: 'rare',
          eligibleRuns: 20,
          runsOffered: 8,
          timesOffered: 10,
          runsPicked: 1,
          offerRate: 0.4,
          pickRateWhenOffered: 0.1,
          winRateWhenPicked: 0.5,
          winRateWhenNotPicked: 0.5,
          winRateLift: 0,
          avgTideWhenPicked: 14,
          triggerEventsPerRun: 12,
          totalTriggerEvents: 12,
        },
        {
          cardId: 'chassis-redline-governor',
          name: '红线稳压阀',
          archetype: 'thermal',
          rarity: 'relic',
          eligibleRuns: 20,
          runsOffered: 9,
          timesOffered: 10,
          runsPicked: 8,
          offerRate: 0.45,
          pickRateWhenOffered: 0.8,
          winRateWhenPicked: 0.7,
          winRateWhenNotPicked: 0.4,
          winRateLift: 0.3,
          avgTideWhenPicked: 17,
          triggerEventsPerRun: 40,
          totalTriggerEvents: 320,
        },
        {
          // Below min timesOffered (< 3): must NOT trigger DEAD_CARD or AUTO_PICK from draft rate
          cardId: 'ballistics-skewer-rupture',
          name: '贯脊裂隙',
          archetype: 'pierce',
          rarity: 'rare',
          eligibleRuns: 17,
          runsOffered: 2,
          timesOffered: 2,
          runsPicked: 0,
          offerRate: 0.1176,
          pickRateWhenOffered: 0,
          winRateWhenPicked: 0,
          winRateWhenNotPicked: 0.5,
          winRateLift: 0,
          avgTideWhenPicked: 0,
          triggerEventsPerRun: 0,
          totalTriggerEvents: 0,
        },
        {
          // Offered in only 2 runs but 3 total times (re-offered within a run) -> DOES trigger DEAD_CARD
          cardId: 'ballistics-overkill-concussion',
          name: '溢伤震爆',
          archetype: 'blast',
          rarity: 'rare',
          eligibleRuns: 20,
          runsOffered: 2,
          timesOffered: 3,
          runsPicked: 0,
          offerRate: 0.1,
          pickRateWhenOffered: 0,
          winRateWhenPicked: 0,
          winRateWhenNotPicked: 0.5,
          winRateLift: 0,
          avgTideWhenPicked: 0,
          triggerEventsPerRun: 0,
          totalTriggerEvents: 0,
        },
      ],
    };

    const mockSolo: SoloEvalReport = {
      runsPerTurret: 2,
      maxTides: 20,
      baseSeed: 1,
      fingerprintHash: '00000002',
      cards: [
        {
          cardId: 'ballistics-arc-conductor',
          name: '导弧磁锚',
          archetype: 'chain',
          rarity: 'rare',
          eligibleTurrets: ['ashrain'],
          runs: 2,
          baselineAvgTide: 12,
          cardAvgTide: 10.5,
          soloTideLift: -1.5,
          baselineWinRate: 0.4,
          cardWinRate: 0.3,
          soloWinLift: -0.1,
          triggerEventsPerRun: 25,
          totalTriggerEvents: 50,
        },
        {
          cardId: 'chassis-shoulder-autocannon',
          name: '路肩自律哨炮',
          archetype: 'summon',
          rarity: 'rare',
          eligibleTurrets: ['ashrain'],
          runs: 2,
          baselineAvgTide: 12,
          cardAvgTide: 15,
          soloTideLift: 3,
          baselineWinRate: 0.3,
          cardWinRate: 0.7,
          soloWinLift: 0.4,
          triggerEventsPerRun: 120,
          totalTriggerEvents: 240,
        },
      ],
    };

    const alerts = evaluateHealthAlerts(mockDraft, mockSolo);
    expect(alerts).toContainEqual(
      expect.objectContaining({ kind: 'DEAD_CARD', cardId: 'chassis-gearshift-surge' }),
    );
    expect(alerts).toContainEqual(
      expect.objectContaining({ kind: 'AUTO_PICK', cardId: 'chassis-redline-governor' }),
    );
    expect(alerts).toContainEqual(
      expect.objectContaining({ kind: 'DEAD_CARD', cardId: 'ballistics-arc-conductor' }),
    );
    expect(alerts).toContainEqual(
      expect.objectContaining({ kind: 'AUTO_PICK', cardId: 'chassis-shoulder-autocannon' }),
    );
    expect(alerts).toContainEqual(
      expect.objectContaining({ kind: 'DEAD_CARD', cardId: 'ballistics-overkill-concussion' }),
    );
    expect(alerts.some((a) => a.cardId === 'ballistics-skewer-rupture')).toBe(false);

    // CLI argument parsing
    expect(
      parseExpansionCliArgs([
        '--mode=draft',
        '--runs=12',
        '--maxTides=8',
        '--seed=99',
        '--turret=ashrain',
        '--json',
      ]),
    ).toEqual({
      mode: 'draft',
      runs: 12,
      maxTides: 8,
      seed: 99,
      turret: 'ashrain',
      json: true,
    });
    expect(() => parseExpansionCliArgs(['--mode=invalid'])).toThrow();
    expect(() => parseExpansionCliArgs(['--runs=0'])).toThrow();
    expect(() => parseExpansionCliArgs(['--maxTides=0'])).toThrow();
    expect(() => parseExpansionCliArgs(['--turret=unknown'])).toThrow();
    expect(() => parseExpansionCliArgs(['--unknown-flag'])).toThrow();
  });

  it('executes card-specific 60Hz tactical bot behaviors and synergy-aware draft scoring', () => {
    // #22 Redline Governor: avoids crossing 90% overheat threshold when near 86%
    const govState = makeBotTestState('ridgebreaker', ['chassis-redline-governor']);
    govState.ashers = [makeAsher({ id: 1, x: TURRET_X, y: 400 })];
    govState.turret.heat = 86;
    const govInput = chooseExpansionBotInput(govState, 'ridgebreaker', createExpansionBotState());
    expect(govInput.throttleTier).toBe(0);
    expect(govInput.holdFire).toBe(false);

    // #21 Gearshift Surge: actively shifts throttleTier when surge cooldown is ready
    const shiftState = makeBotTestState('ashrain', ['chassis-gearshift-surge']);
    shiftState.ashers = [makeAsher({ id: 2, x: TURRET_X, y: 420 })];
    shiftState.turret.heat = 74;
    shiftState.turret.throttleTier = 2;
    shiftState.expansionMods!.gearshiftCooldownTicks = 0;
    const shiftInput = chooseExpansionBotInput(shiftState, 'ashrain', createExpansionBotState());
    expect(shiftInput.throttleTier).not.toBe(2);

    // #36 Ember Detonator: holds fire when >= 8 global ember charges accumulate
    const emberState = makeBotTestState('ashrain', ['ballistics-ember-detonator']);
    emberState.ashers = [makeAsher({ id: 3, x: TURRET_X, y: 420, emberChargeCount: 8 })];
    emberState.expansionMods!.globalEmberChargeCount = 8;
    const emberInput = chooseExpansionBotInput(emberState, 'ashrain', createExpansionBotState());
    expect(emberInput.holdFire).toBe(false);
    expect(emberInput.throttleTier).toBe(0);

    // #49 Aegis Discharge: tideStartShield=24, minMaxBarrier=48; tier 2/3 with shield vs Tier 0 safe forging without shield
    const aegisState = makeBotTestState('ashrain', ['survival-aegis-discharge']);
    expect(aegisState.cardMods.ventBarrierHp).toBe(aegisState.expansionMods!.aegisTideStartShield);
    expect(aegisState.cardMods.ventBarrierHp).toBe(24);
    expect(aegisState.cardMods.ventBarrierMax).toBe(48);
    aegisState.ashers = [makeAsher({ id: 4, x: TURRET_X, y: 420 })];
    aegisState.turret.heat = 50;
    aegisState.cardMods.ventBarrierHp = 36;
    const shieldedInput = chooseExpansionBotInput(aegisState, 'ashrain', createExpansionBotState());
    expect(shieldedInput.throttleTier).toBeGreaterThanOrEqual(2);
    aegisState.cardMods.ventBarrierHp = 0;
    const unshieldedInput = chooseExpansionBotInput(
      aegisState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(unshieldedInput.throttleTier).toBe(0);

    // #29 Guardrail Bankshot: aims at left/right guardrail wall for flank targets
    const bankState = makeBotTestState('ridgebreaker', ['ballistics-guardrail-bankshot']);
    bankState.ashers = [makeAsher({ id: 5, x: 110, y: 450 })];
    const bankInput = chooseExpansionBotInput(bankState, 'ridgebreaker', createExpansionBotState());
    expect(bankInput.aimX === ROAD_LEFT || bankInput.aimX === ROAD_RIGHT).toBe(true);

    // #56 Arc Pylon: heatSpentPerPylon=125, relayMaxTargets=3, lifetime=10s (600 ticks); periodically shoots ready arc_pylon when enemy is within relay radius
    const pylonState = makeBotTestState('ashrain', ['ballistics-arc-pylon-beacon']);
    expect(pylonState.expansionMods!.pylonHeatThreshold).toBe(125);
    expect(pylonState.expansionMods!.pylonRelayMaxTargets).toBe(3);
    expect(pylonState.expansionMods!.pylonLifetimeTicks).toBe(600);
    pylonState.ashers = [makeAsher({ id: 6, x: 240, y: 400 })];
    pylonState.deployables = [
      {
        id: 99,
        kind: 'arc_pylon',
        x: 200,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 20,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    pylonState.tick = 60;
    const pylonBot = createExpansionBotState();
    const pylonInput = chooseExpansionBotInput(pylonState, 'ashrain', pylonBot);
    expect(pylonInput.aimX).toBe(200);
    expect(pylonInput.aimY).toBe(400);
    expect(pylonInput.holdFire).toBe(true);
    expect(pylonBot.lastPylonShotTick).toBe(60);

    // Empty enemies -> idle holdFire: false
    const emptyState = makeBotTestState('ashrain', []);
    const idleInput = chooseExpansionBotInput(emptyState, 'ashrain', createExpansionBotState());
    expect(idleInput.holdFire).toBe(false);
    expect(idleInput.throttleTier).toBe(0);

    // Synergy-aware draft selection favors active synergy partner
    const draftState = makeBotTestState('ashrain', ['ballistics-arc-conductor']);
    const choices: readonly UpgradeChoiceView[] = [
      {
        id: 'chassis-cold-bore-chamber',
        name: '冷膛首弹',
        category: '炮体改造',
        summary: '冷膛增伤',
        kind: 'rule_card',
      },
      {
        id: 'ballistics-arc-pylon-beacon',
        name: '公路导电塔',
        category: '弹道附加',
        summary: '导电塔折射电弧',
        kind: 'rule_card',
      },
    ];
    let pylonPicks = 0;
    const rng = createRng(20261201);
    for (let i = 0; i < 30; i += 1) {
      if (chooseDraftCardIndex(choices, draftState, 'ashrain', rng) === 1) {
        pylonPicks += 1;
      }
    }
    expect(pylonPicks).toBeGreaterThan(20);

    // #55 Shoulder Autocannon draft affinity (heat-normalized heatPerCharge = 10) favors high heat-output turrets (mawbore) over lower heat-output turrets (cinderlob)
    const shoulderChoices: readonly UpgradeChoiceView[] = [
      {
        id: 'chassis-shoulder-autocannon',
        name: '路肩自律哨炮',
        category: '炮体改造',
        summary: '1-3档产热蓄弹、停火/0档掩护',
        kind: 'rule_card',
      },
      {
        id: 'survival-ablative-plates',
        name: '再生烧蚀护板',
        category: '生存',
        summary: '格挡单次攻击',
        kind: 'rule_card',
      },
    ];
    const highHeatDraftState = makeBotTestState('ashlance', []);
    const cinderDraftState = makeBotTestState('cinderlob', []);
    let highHeatShoulderPicks = 0;
    let cinderShoulderPicks = 0;
    const affinityRngA = createRng(77777);
    const affinityRngB = createRng(77777);
    for (let i = 0; i < 60; i += 1) {
      if (chooseDraftCardIndex(shoulderChoices, highHeatDraftState, 'ashlance', affinityRngA) === 0) {
        highHeatShoulderPicks += 1;
      }
      if (chooseDraftCardIndex(shoulderChoices, cinderDraftState, 'cinderlob', affinityRngB) === 0) {
        cinderShoulderPicks += 1;
      }
    }
    expect(highHeatShoulderPicks).toBeGreaterThan(cinderShoulderPicks);
  });

  it('guards #21 non-oscillation, #36 overheat detonation, #36+#16 vent hold, #55 charge-and-cover, and #56 slow-turret cooldown', () => {
    // 1) #21 Gearshift Surge: NO tier flip/oscillation when gearshiftCooldownTicks > 0 && sameTierFiringTicks >= 132
    const noOscState = makeBotTestState('ashrain', ['chassis-gearshift-surge']);
    noOscState.ashers = [makeAsher({ id: 10, x: TURRET_X, y: 420 })];
    noOscState.turret.heat = 45;
    noOscState.turret.throttleTier = 3;
    noOscState.expansionMods!.gearshiftCooldownTicks = 60;
    noOscState.expansionMods!.sameTierFiringTicks = 136;
    const noOscBot = createExpansionBotState();
    for (let step = 0; step < 8; step += 1) {
      noOscState.tick = 100 + step;
      noOscState.turret.heat = 45;
      noOscState.expansionMods!.gearshiftCooldownTicks = 60 - step;
      noOscState.expansionMods!.sameTierFiringTicks = 136 + step;
      const inp = chooseExpansionBotInput(noOscState, 'ashrain', noOscBot);
      expect(inp.throttleTier).toBe(3);
      expect(inp.holdFire).toBe(true);
    }

    // 2) #36 Ember Detonator: outputs holdFire: false during overheat when live charges exist and preserves hold timer
    const overheatEmberState = makeBotTestState('ashrain', ['ballistics-ember-detonator']);
    overheatEmberState.ashers = [
      makeAsher({ id: 11, x: TURRET_X, y: 420, emberChargeCount: 4, emberChargeTicksLeft: 300 }),
    ];
    overheatEmberState.expansionMods!.globalEmberChargeCount = 4;
    overheatEmberState.turret.overheated = true;
    overheatEmberState.turret.heat = 95;
    const emberBot = createExpansionBotState();
    emberBot.emberDetonateHoldTicksLeft = 20;
    const ohEmberInput = chooseExpansionBotInput(overheatEmberState, 'ashrain', emberBot);
    expect(ohEmberInput.holdFire).toBe(false);
    expect(ohEmberInput.throttleTier).toBe(0);
    expect(emberBot.emberDetonateHoldTicksLeft).toBe(19);

    // Even without prior emberDetonateHoldTicksLeft, overheat + liveCharges > 0 still outputs holdFire: false
    const freshEmberBot = createExpansionBotState();
    const ohEmberFresh = chooseExpansionBotInput(overheatEmberState, 'ashrain', freshEmberBot);
    expect(ohEmberFresh.holdFire).toBe(false);
    expect(ohEmberFresh.throttleTier).toBe(0);

    // 3) #36 + #16 synergyVentReady: guards against full shield and sets ventBarrierHoldActive until grant completes
    const synVentState = makeBotTestState('ashrain', [
      'ballistics-ember-detonator',
      'survival-emergency-purge-shield',
    ]);
    synVentState.ashers = [makeAsher({ id: 12, x: TURRET_X, y: 420, emberChargeCount: 4 })];
    synVentState.expansionMods!.globalEmberChargeCount = 4;
    synVentState.turret.heat = synVentState.cardMods.ventBarrierMinPeakHeat + 4;
    synVentState.cardMods.ventBarrierArmed = true;
    synVentState.cardMods.ventBarrierHp = synVentState.cardMods.ventBarrierMax;
    const fullShieldBot = createExpansionBotState();
    const fullShieldInput = chooseExpansionBotInput(synVentState, 'ashrain', fullShieldBot);
    expect(fullShieldInput.holdFire).toBe(true);
    expect(fullShieldBot.ventBarrierHoldActive).toBe(false);

    synVentState.cardMods.ventBarrierHp = 10;
    const lowShieldBot = createExpansionBotState();
    const lowShieldInput = chooseExpansionBotInput(synVentState, 'ashrain', lowShieldBot);
    expect(lowShieldInput.holdFire).toBe(false);
    expect(lowShieldInput.throttleTier).toBe(0);
    expect(lowShieldBot.ventBarrierHoldActive).toBe(true);
    // After ember hold timer expires while heat is still above vent target, #16 hold continues
    lowShieldBot.emberDetonateHoldTicksLeft = 0;
    synVentState.expansionMods!.globalEmberChargeCount = 0;
    synVentState.turret.heat = synVentState.cardMods.ventBarrierCoolTargetHeat + 5;
    const continueVentInput = chooseExpansionBotInput(synVentState, 'ashrain', lowShieldBot);
    expect(continueVentInput.holdFire).toBe(false);
    expect(lowShieldBot.ventBarrierHoldActive).toBe(true);

    // 4) #55 Shoulder Autocannon: charge-and-cover pause (>= 2 charges) vs resume (< 2 charges)
    const shoulderState = makeBotTestState('ashrain', ['chassis-shoulder-autocannon']);
    shoulderState.ashers = [makeAsher({ id: 13, x: TURRET_X, y: 420 })];
    shoulderState.turret.heat = 88;
    shoulderState.expansionMods!.shoulderAmmoCharges = 4;
    const shoulderBot = createExpansionBotState();
    const pauseInput = chooseExpansionBotInput(shoulderState, 'ashrain', shoulderBot);
    expect(pauseInput.holdFire).toBe(false);
    expect(pauseInput.throttleTier).toBe(0);
    expect(shoulderBot.shoulderPauseTicks).toBeGreaterThan(0);

    // While paused and charges remain >= 2 above resume heat, stay paused
    shoulderState.turret.heat = 78;
    shoulderState.expansionMods!.shoulderAmmoCharges = 2;
    const stillPausedInput = chooseExpansionBotInput(shoulderState, 'ashrain', shoulderBot);
    expect(stillPausedInput.holdFire).toBe(false);

    // Once charges drop below 2, abort cover pause and resume main fire immediately
    shoulderState.expansionMods!.shoulderAmmoCharges = 1;
    const resumeInput = chooseExpansionBotInput(shoulderState, 'ashrain', shoulderBot);
    expect(resumeInput.holdFire).toBe(true);
    expect(shoulderBot.shoulderPauseTicks).toBe(0);

    // Starting at high heat with < 2 charges does not enter cover pause
    shoulderState.turret.heat = 88;
    shoulderState.expansionMods!.shoulderAmmoCharges = 1;
    const noPauseInput = chooseExpansionBotInput(shoulderState, 'ashrain', createExpansionBotState());
    expect(noPauseInput.holdFire).toBe(true);

    // 5) #56 Arc Pylon: slow turret on cooldown does NOT aim at pylon or burn lastPylonShotTick
    const slowPylonState = makeBotTestState('cinderlob', ['ballistics-arc-pylon-beacon']);
    slowPylonState.ashers = [makeAsher({ id: 14, x: 260, y: 400, vx: 0, vy: 0 })];
    slowPylonState.deployables = [
      {
        id: 101,
        kind: 'arc_pylon',
        x: 190,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 20,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    slowPylonState.tick = 100;
    slowPylonState.turret.fireCooldown = 0.5;
    const slowPylonBot = createExpansionBotState();
    const initialLastPylonTick = slowPylonBot.lastPylonShotTick;
    const onCooldownInput = chooseExpansionBotInput(slowPylonState, 'cinderlob', slowPylonBot);
    expect(onCooldownInput.aimX).not.toBe(190);
    expect(slowPylonBot.lastPylonShotTick).toBe(initialLastPylonTick);

    // Also if holdFire is overridden to false (e.g., #36 pause), lastPylonShotTick is NOT committed
    const overrideState = makeBotTestState('ashrain', [
      'ballistics-arc-pylon-beacon',
      'ballistics-ember-detonator',
    ]);
    overrideState.ashers = [makeAsher({ id: 15, x: 240, y: 400, emberChargeCount: 8 })];
    overrideState.expansionMods!.globalEmberChargeCount = 8;
    overrideState.deployables = [
      {
        id: 102,
        kind: 'arc_pylon',
        x: 200,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 20,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    overrideState.tick = 120;
    const overrideBot = createExpansionBotState();
    const overrideInitialTick = overrideBot.lastPylonShotTick;
    const overrideInput = chooseExpansionBotInput(overrideState, 'ashrain', overrideBot);
    expect(overrideInput.holdFire).toBe(false);
    expect(overrideBot.lastPylonShotTick).toBe(overrideInitialTick);
  });

  it('records #16 zero-event cooling telemetry, #21/#22 edge-case events, and timesOffered-based pickRateWhenOffered', () => {
    // 1) #16 Emergency Purge Shield: barrier grant on a quiet cooling tick emitting 0 SimEvents is still counted
    const purgeState = makeBotTestState('ashrain', ['survival-emergency-purge-shield']);
    purgeState.ashers = [makeAsher({ id: 19, x: TURRET_X, y: 300, vy: 10 })];
    purgeState.turret.throttleTier = 0;
    purgeState.cardMods.ventBarrierArmed = true;
    purgeState.cardMods.ventBarrierHp = 0;
    purgeState.turret.heat = purgeState.cardMods.ventBarrierCoolTargetHeat + 0.1;
    const purgeOwned = new Set<string>(['survival-emergency-purge-shield']);
    const purgeCounts = new Map<string, number>();

    const purgeEvents = stepSimWithCardTelemetry(
      purgeState,
      { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 0 },
      purgeOwned,
      purgeCounts,
    );
    expect(purgeEvents.length).toBe(0);
    expect(purgeState.cardMods.ventBarrierArmed).toBe(false);
    expect(purgeState.cardMods.ventBarrierHp).toBeGreaterThan(0);
    expect(purgeCounts.get('survival-emergency-purge-shield')).toBe(1);

    // 1b) #16 + #49 intermission -> beginTide transition must NOT miscount #49 tideStartShield as a #16 vent grant
    const transitionState = makeBotTestState('ashrain', [
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
    ]);
    transitionState.phase = 'intermission';
    transitionState.tide = 1;
    transitionState.tideState.intermissionTicksLeft = 1;
    transitionState.tideState.pendingUpgradeAfterClear = false;
    transitionState.ashers = [];
    transitionState.tideState.pendingSpawns = [];
    transitionState.cardMods.ventBarrierArmed = true;
    transitionState.cardMods.ventBarrierHp = 10;
    const transitionOwned = new Set<string>([
      'survival-emergency-purge-shield',
      'survival-aegis-discharge',
    ]);
    const transitionCounts = new Map<string, number>();

    const transitionEvents = stepSimWithCardTelemetry(
      transitionState,
      { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 0 },
      transitionOwned,
      transitionCounts,
    );
    expect(transitionEvents.some((e) => e.type === 'tide_start')).toBe(true);
    expect(transitionState.phase).toBe('combat');
    expect(transitionState.tide).toBe(2);
    expect(transitionState.cardMods.ventBarrierArmed).toBe(false);
    expect(transitionState.cardMods.ventBarrierHp).toBeGreaterThanOrEqual(
      transitionState.expansionMods!.aegisTideStartShield,
    );
    expect(transitionCounts.get('survival-emergency-purge-shield') ?? 0).toBe(0);

    // 2) #21 Gearshift Surge: detects surge activation when cooldown transitions 1 -> 0 -> triggerCooldown on the same tick
    const gsState = makeBotTestState('ashrain', ['chassis-gearshift-surge']);
    gsState.turret.throttleTier = 1;
    gsState.expansionMods!.gearshiftCooldownTicks = 1;
    const gsOwned = new Set<string>(['chassis-gearshift-surge']);
    const gsCounts = new Map<string, number>();
    stepSimWithCardTelemetry(
      gsState,
      { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 2 },
      gsOwned,
      gsCounts,
    );
    expect(gsState.expansionMods!.gearshiftCooldownTicks).toBeGreaterThan(1);
    expect(gsCounts.get('chassis-gearshift-surge')).toBe(1);

    // 3) #22 Redline Governor: genuine sub-redline heat (< 70%, even during #21 surge) does NOT
    // force inRedline or increment #22 telemetry, while genuine pre-shot redline (>= 70%) does
    const rlState = makeBotTestState('ridgebreaker', [
      'chassis-redline-governor',
      'chassis-gearshift-surge',
    ]);
    rlState.ashers = [makeAsher({ id: 20, x: TURRET_X, y: 400 })];
    rlState.turret.heat = 50;
    rlState.turret.throttleTier = 1;
    rlState.expansionMods!.gearshiftCooldownTicks = 0;
    const rlOwned = new Set<string>(['chassis-redline-governor', 'chassis-gearshift-surge']);
    const rlCounts = new Map<string, number>();
    // Shift 1 -> 2 activates #21 surge (0.55x positive heat, never forces redline) at 50% heat (< 70%)
    const subRedlineEvents = stepSimWithCardTelemetry(
      rlState,
      { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 },
      rlOwned,
      rlCounts,
    );
    expect(subRedlineEvents.some((e) => e.type === 'fire')).toBe(true);
    expect(subRedlineEvents.some((e) => e.type === 'fire' && e.inRedline)).toBe(false);
    expect(rlState.turret.heat).toBeGreaterThan(50);
    expect(rlCounts.get('chassis-gearshift-surge')).toBe(1);
    expect(rlCounts.get('chassis-redline-governor') ?? 0).toBe(0);

    // Genuine pre-shot redline (72% >= 70%) increments #22 telemetry
    rlState.turret.heat = 72;
    rlState.turret.fireCooldown = 0;
    rlState.expansionMods!.gearshiftSurgeActive = false;
    const redlineEvents = stepSimWithCardTelemetry(
      rlState,
      { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 },
      rlOwned,
      rlCounts,
    );
    expect(redlineEvents.some((e) => e.type === 'fire' && e.inRedline)).toBe(true);
    expect(rlCounts.get('chassis-redline-governor')).toBe(1);

    // 4) Multi-tide draft: cards re-offered in the same run have timesOffered > runsOffered
    // and pickRateWhenOffered divides by timesOffered (never inflated by runsOffered deduplication)
    const multiTideDraft = runExpansionBalanceEval({
      mode: 'draft',
      runs: 6,
      maxTides: 10,
      seed: 20261201,
    }).draft!;
    let sawReoffer = false;
    for (const c of multiTideDraft.cards) {
      expect(c.timesOffered).toBeGreaterThanOrEqual(c.runsOffered);
      const expectedPickRate =
        c.timesOffered > 0 ? Number((c.runsPicked / c.timesOffered).toFixed(4)) : 0;
      expect(c.pickRateWhenOffered).toBe(expectedPickRate);
      if (c.timesOffered > c.runsOffered) {
        sawReoffer = true;
      }
    }
    expect(sawReoffer).toBe(true);
  });

  it('enforces #49 close-enemy no-T0-lock guard, #56 close-threat & mawbore pylon guard, #42/#56 rebound attribution, and #22/#55 calibration', () => {
    // 1) #49 Aegis Discharge emergency defense guard: NEVER drop to Tier 0 to forge shield when maxEnemyY >= 540
    const aegisCloseState = makeBotTestState('ashrain', ['survival-aegis-discharge']);
    aegisCloseState.cardMods.ventBarrierHp = 0;

    // Boundary y = 540 at mid heat -> holds high DPS tier (>= 2), does NOT lock into Tier 0
    aegisCloseState.ashers = [makeAsher({ id: 30, x: TURRET_X, y: 540 })];
    aegisCloseState.turret.heat = 50;
    const closeMidInput = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(closeMidInput.holdFire).toBe(true);
    expect(closeMidInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Close enemy at y = 620, heat 74 -> Tier 2; heat 82 -> Tier 1 (still never Tier 0 forge lock)
    aegisCloseState.ashers = [makeAsher({ id: 31, x: TURRET_X, y: 620 })];
    aegisCloseState.turret.heat = 74;
    const closeHot2Input = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(closeHot2Input.throttleTier).toBe(2);
    aegisCloseState.turret.heat = 82;
    const closeHot1Input = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(closeHot1Input.throttleTier).toBe(1);

    // Secondary close crawler at y = 560 while primary target is a far spitter at y = 300 -> still refuses Tier 0 lock
    aegisCloseState.ashers = [
      makeAsher({ id: 32, archetype: 'spitter', x: TURRET_X, y: 300 }),
      makeAsher({ id: 33, archetype: 'crawler', x: TURRET_X - 70, y: 560 }),
    ];
    aegisCloseState.turret.heat = 50;
    const mixedCloseInput = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(mixedCloseInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Safe distance (y = 480 < 540) with 0 shield -> safely dips to Tier 0 to forge shield
    aegisCloseState.ashers = [makeAsher({ id: 34, x: TURRET_X, y: 480 })];
    aegisCloseState.turret.heat = 50;
    const safeForgeInput = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(safeForgeInput.throttleTier).toBe(0);

    // Safe distance (y = 480 < 540) with 0 shield & 0 discharge cooldown BUT active 0.40s empower span -> holds Tier >= 2 to finish paid shots
    aegisCloseState.cardMods.ventBarrierHp = 0;
    aegisCloseState.expansionMods!.aegisDischargeCooldownTicks = 0;
    aegisCloseState.expansionMods!.aegisEmpoweredRemainingTicks = 12;
    aegisCloseState.expansionMods!.aegisEmpoweredShotsLeft = 2;
    const midSpanInput = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(midSpanInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Once empowered shots are depleted (shotsLeft === 0), even if dischargeCooldownTicks > 0 & shield = 10 < forgeFloorShield, immediately drops to Tier 0 to forge
    aegisCloseState.cardMods.ventBarrierHp = 10;
    aegisCloseState.expansionMods!.aegisDischargeCooldownTicks = 10;
    aegisCloseState.expansionMods!.aegisEmpoweredRemainingTicks = 6;
    aegisCloseState.expansionMods!.aegisEmpoweredShotsLeft = 0;
    const spanDoneInput = chooseExpansionBotInput(
      aegisCloseState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(spanDoneInput.throttleTier).toBe(0);
    aegisCloseState.expansionMods!.aegisDischargeCooldownTicks = 0;
    aegisCloseState.expansionMods!.aegisEmpoweredRemainingTicks = 0;

    // 2) #56 Arc Pylon aim guard: never aim away from imminent defense-line threats (maxEnemyY >= 600)
    const pylonGuardState = makeBotTestState('ashrain', ['ballistics-arc-pylon-beacon']);
    pylonGuardState.ashers = [
      makeAsher({ id: 40, x: 340, y: 620 }),
      makeAsher({ id: 41, x: 210, y: 400 }),
    ];
    pylonGuardState.deployables = [
      {
        id: 201,
        kind: 'arc_pylon',
        x: 170,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 60,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    pylonGuardState.tick = 100;
    const pylonGuardBot = createExpansionBotState();
    const initialGuardTick = pylonGuardBot.lastPylonShotTick;
    const ashrainGuardInput = chooseExpansionBotInput(pylonGuardState, 'ashrain', pylonGuardBot);
    expect(ashrainGuardInput.aimX).not.toBe(170);
    expect(pylonGuardBot.lastPylonShotTick).toBe(initialGuardTick);

    // Even when primary target is a far spitter (y = 300), a crawler at y = 610 still blocks pylon distraction
    pylonGuardState.ashers = [
      makeAsher({ id: 42, archetype: 'spitter', x: 340, y: 300 }),
      makeAsher({ id: 43, archetype: 'crawler', x: 320, y: 610 }),
      makeAsher({ id: 44, x: 200, y: 400 }),
    ];
    const spitterGuardBot = createExpansionBotState();
    const spitterGuardInput = chooseExpansionBotInput(pylonGuardState, 'ashrain', spitterGuardBot);
    expect(spitterGuardInput.aimX).not.toBe(170);

    // Mawbore close-threat guard (maxEnemyY >= 600) & isolated off-angle pylon guard
    const mawborePylonState = makeBotTestState('mawbore', ['ballistics-arc-pylon-beacon']);
    mawborePylonState.ashers = [
      makeAsher({ id: 45, x: 320, y: 610 }),
      makeAsher({ id: 46, x: 165, y: 370 }),
    ];
    mawborePylonState.deployables = [
      {
        id: 202,
        kind: 'arc_pylon',
        x: 160,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 60,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    mawborePylonState.tick = 100;
    const mawboreCloseInput = chooseExpansionBotInput(
      mawborePylonState,
      'mawbore',
      createExpansionBotState(),
    );
    expect(mawboreCloseInput.aimX).not.toBe(160);

    // Mawbore isolated off-angle pylon (enemy 110px sideways from pylon, NOT near/behind in shotgun cone)
    mawborePylonState.ashers = [
      makeAsher({ id: 47, x: 350, y: 500 }),
      makeAsher({ id: 48, x: 230, y: 380 }),
    ];
    mawborePylonState.deployables[0]!.x = 120;
    mawborePylonState.deployables[0]!.y = 380;
    const mawboreIsolatedInput = chooseExpansionBotInput(
      mawborePylonState,
      'mawbore',
      createExpansionBotState(),
    );
    expect(mawboreIsolatedInput.aimX).not.toBe(120);

    // Mawbore DOES shoot through pylon when enemies are directly behind it and defense line is safe
    mawborePylonState.ashers = [makeAsher({ id: 49, x: 220, y: 420 })];
    mawborePylonState.deployables[0]!.x = 230;
    mawborePylonState.deployables[0]!.y = 460;
    const mawboreLineupBot = createExpansionBotState();
    const mawboreLineupInput = chooseExpansionBotInput(
      mawborePylonState,
      'mawbore',
      mawboreLineupBot,
    );
    expect(mawboreLineupInput.aimX).toBe(230);
    expect(mawboreLineupInput.aimY).toBe(460);
    expect(mawboreLineupInput.holdFire).toBe(true);
    expect(mawboreLineupBot.lastPylonShotTick).toBe(100);

    // 3) #42 vs #56 telemetry attribution: #42 pylon-rebound arc must credit #42 and NOT miscredit #56
    const reboundState = makeBotTestState('ridgebreaker', [
      'ballistics-arc-conductor',
      'ballistics-arc-pylon-beacon',
    ]);
    reboundState.ashers = [
      makeAsher({ id: 50, x: TURRET_X, y: 420, vy: 0, hp: 500, maxHp: 500, arcAnchorTicksLeft: 200 }),
      makeAsher({ id: 51, x: 130, y: 420, vy: 0, hp: 500, maxHp: 500 }),
    ];
    reboundState.deployables = [
      {
        id: 203,
        kind: 'arc_pylon',
        x: 190,
        y: 420,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 120,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    reboundState.expansionMods!.pylonHeatAccumulator = 0;
    const arcBothOwned = new Set<string>([
      'ballistics-arc-conductor',
      'ballistics-arc-pylon-beacon',
    ]);
    const reboundCounts = new Map<string, number>();
    let sawEntryArc = false;
    let sawReboundArc = false;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        reboundState,
        { aimX: TURRET_X, aimY: 420, holdFire: step === 0, throttleTier: 1 },
        arcBothOwned,
        reboundCounts,
      );
      for (const ev of evs) {
        if (ev.type === 'arc_chain' && ev.viaPylon && ev.damage === 0) {
          sawEntryArc = true;
        }
        if (ev.type === 'arc_chain' && ev.viaPylon && ev.damage > 0) {
          sawReboundArc = true;
        }
      }
      if (sawReboundArc) {
        break;
      }
    }
    expect(sawEntryArc).toBe(true);
    expect(sawReboundArc).toBe(true);
    expect(reboundCounts.get('ballistics-arc-conductor')).toBe(1);
    expect(reboundCounts.get('ballistics-arc-pylon-beacon') ?? 0).toBe(0);

    // Direct #56 pylon relay (unanchored targets) credits ONLY #56 (never #42)
    const relayState = makeBotTestState('ridgebreaker', [
      'ballistics-arc-conductor',
      'ballistics-arc-pylon-beacon',
    ]);
    relayState.ashers = [
      makeAsher({ id: 52, x: 210, y: 420, vy: 0, hp: 500, maxHp: 500 }),
      makeAsher({ id: 53, x: 330, y: 420, vy: 0, hp: 500, maxHp: 500 }),
    ];
    relayState.deployables = [
      {
        id: 204,
        kind: 'arc_pylon',
        x: TURRET_X,
        y: 420,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 120,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      },
    ];
    relayState.expansionMods!.pylonHeatAccumulator = 0;
    const relayCounts = new Map<string, number>();
    let relayArcs = 0;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        relayState,
        { aimX: TURRET_X, aimY: 420, holdFire: step === 0, throttleTier: 1 },
        arcBothOwned,
        relayCounts,
      );
      for (const ev of evs) {
        if (ev.type === 'arc_chain' && ev.viaPylon && ev.damage > 0) {
          relayArcs += 1;
        }
      }
      if (relayArcs > 0) {
        break;
      }
    }
    expect(relayArcs).toBe(2);
    expect(relayCounts.get('ballistics-arc-pylon-beacon')).toBe(2);
    expect(relayCounts.get('ballistics-arc-conductor') ?? 0).toBe(0);

    // 4) Updated fallback defaults for #22/#49/#55/#56 & #22 redlineGovHeatMult ?? 0.76 behavioral guard
    expect(EXPANSION_BOT_FALLBACK_DEFAULTS).toEqual({
      redlineGovHeatMult: 0.76,
      aegisTideStartShield: 24,
      aegisHitsPerShieldRefill: 2,
      aegisShieldRefillAmount: 4,
      aegisEmpoweredWindowSec: 0.4,
      shoulderTurretDamage: 10,
      shoulderHeatPerCharge: 10,
      shoulderRangeRoadUnits: 360,
      pylonHeatThreshold: 125,
      pylonRelayMaxTargets: 3,
    });

    // At heat 83 on ridgebreaker: 83 + 18*0.45*0.76 = 89.156 >= 88.5 -> holdFire: false (vs old 0.60 -> 87.86)
    const govFallbackState = makeBotTestState('ridgebreaker', ['chassis-redline-governor']);
    govFallbackState.ashers = [makeAsher({ id: 55, x: TURRET_X, y: 400 })];
    govFallbackState.turret.heat = 83;
    delete (govFallbackState.expansionMods as { redlineGovHeatMult?: number }).redlineGovHeatMult;
    const govFallbackInput = chooseExpansionBotInput(
      govFallbackState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(govFallbackInput.throttleTier).toBe(0);
    expect(govFallbackInput.holdFire).toBe(false);

    // 5) #55 summon archetype draft affinity calibration (+1.4 -> +0.6 for heatPerSec >= 23.5):
    // on ridgebreaker (pierce turret, heatPerSec >= 23.5), pierce #28 should outpick summon #55 instead of #55 dominating
    const calibrateState = makeBotTestState('ridgebreaker', []);
    const calibrateChoices: readonly UpgradeChoiceView[] = [
      {
        id: 'chassis-shoulder-autocannon',
        name: '路肩自律哨炮',
        category: '炮体改造',
        summary: '1-3档产热蓄弹、停火/0档掩护',
        kind: 'rule_card',
      },
      {
        id: 'ballistics-skewer-rupture',
        name: '贯脊裂隙',
        category: '弹道附加',
        summary: '贯穿递增伤害并挂易伤',
        kind: 'rule_card',
      },
    ];
    let shoulderPicks = 0;
    let skewerPicks = 0;
    const calRng = createRng(20261201);
    for (let i = 0; i < 60; i += 1) {
      if (chooseDraftCardIndex(calibrateChoices, calibrateState, 'ridgebreaker', calRng) === 0) {
        shoulderPicks += 1;
      } else {
        skewerPicks += 1;
      }
    }
    expect(skewerPicks).toBeGreaterThan(shoulderPicks + 8);

    // 6) @tide-sys [12:48]: #28 presets exclude mawbore, #55 avoids overheat lockout, tuning-hull-patch scoring, and #16 dynamic ventBarrierMinPeakHeat
    const skewerPresets = BATCH1_SYNERGY_PRESETS.filter((p) =>
      p.cardIds.includes('ballistics-skewer-rupture'),
    );
    expect(skewerPresets.length).toBe(2);
    for (const preset of skewerPresets) {
      expect(preset.turrets).not.toContain('mawbore');
      expect(preset.turrets).toEqual(expect.arrayContaining(['ashlance', 'ridgebreaker']));
    }

    // #55 Shoulder Autocannon: clears stale shoulderPauseTicks when overheated and avoids crossing overheat lock
    const ohShoulderState = makeBotTestState('ridgebreaker', ['chassis-shoulder-autocannon']);
    ohShoulderState.ashers = [makeAsher({ id: 60, x: TURRET_X, y: 420 })];
    ohShoulderState.turret.overheated = true;
    ohShoulderState.turret.heat = 95;
    const ohShoulderBot = createExpansionBotState();
    ohShoulderBot.shoulderPauseTicks = 12;
    chooseExpansionBotInput(ohShoulderState, 'ridgebreaker', ohShoulderBot);
    expect(ohShoulderBot.shoulderPauseTicks).toBe(0);

    ohShoulderState.turret.overheated = false;
    ohShoulderState.turret.heat = 95;
    ohShoulderState.expansionMods!.shoulderAmmoCharges = 1;
    const preOverheatShoulderInput = chooseExpansionBotInput(
      ohShoulderState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(preOverheatShoulderInput.holdFire).toBe(false);
    expect(preOverheatShoulderInput.throttleTier).toBe(0);

    // Field tuning 'tuning-hull-patch' (not typo 'tuning-field-patch') strongly wins at low HP
    const lowHpTuningState = makeBotTestState('ashrain', []);
    lowHpTuningState.hp = Math.round(lowHpTuningState.maxHp * 0.4);
    lowHpTuningState.activeDraftKind = 'field_tuning';
    const tuningChoices: readonly UpgradeChoiceView[] = [
      {
        id: 'tuning-hull-patch',
        name: '战损抢修',
        category: '野战整备',
        summary: '回复炮体耐久',
        kind: 'field_tuning',
      },
      {
        id: 'tuning-barrel-rifling',
        name: '膛线校准',
        category: '野战整备',
        summary: '提升伤害',
        kind: 'field_tuning',
      },
    ];
    let hullPatchPicks = 0;
    const tuningRng = createRng(20261201);
    for (let i = 0; i < 40; i += 1) {
      if (chooseDraftCardIndex(tuningChoices, lowHpTuningState, 'ashrain', tuningRng) === 0) {
        hullPatchPicks += 1;
      }
    }
    expect(hullPatchPicks).toBe(40);

    // #16 dynamic ventBarrierMinPeakHeat (55% on main): does NOT vent prematurely at 50%, DOES vent at 58%
    const dynVentState = makeBotTestState('ashrain', ['survival-emergency-purge-shield']);
    dynVentState.ashers = [makeAsher({ id: 61, x: TURRET_X, y: 420 })];
    dynVentState.cardMods.ventBarrierMinPeakHeat = 55;
    dynVentState.cardMods.ventBarrierArmed = true;
    dynVentState.cardMods.ventBarrierHp = 0;
    dynVentState.turret.heat = 50;
    const prematureVentInput = chooseExpansionBotInput(
      dynVentState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(prematureVentInput.holdFire).toBe(true);

    dynVentState.turret.heat = 58;
    const armedVentBot = createExpansionBotState();
    const armedVentInput = chooseExpansionBotInput(dynVentState, 'ashrain', armedVentBot);
    expect(armedVentInput.holdFire).toBe(false);
    expect(armedVentInput.throttleTier).toBe(0);
    expect(armedVentBot.ventBarrierHoldActive).toBe(true);

    // #36 + #16 synergyVentReady also respects dynamic ventBarrierMinPeakHeat = 55%
    const dynSynVentState = makeBotTestState('ashrain', [
      'ballistics-ember-detonator',
      'survival-emergency-purge-shield',
    ]);
    dynSynVentState.ashers = [makeAsher({ id: 62, x: TURRET_X, y: 420, emberChargeCount: 4 })];
    dynSynVentState.expansionMods!.globalEmberChargeCount = 4;
    dynSynVentState.cardMods.ventBarrierMinPeakHeat = 55;
    dynSynVentState.cardMods.ventBarrierArmed = true;
    dynSynVentState.cardMods.ventBarrierHp = 10;
    dynSynVentState.turret.heat = 50;
    const dynSynPremature = chooseExpansionBotInput(
      dynSynVentState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(dynSynPremature.holdFire).toBe(true);

    dynSynVentState.turret.heat = 58;
    const dynSynReady = chooseExpansionBotInput(
      dynSynVentState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(dynSynReady.holdFire).toBe(false);
    expect(dynSynReady.throttleTier).toBe(0);
  });

  it('passes static compliance audit on tools/balance/cards-expansion-sim.ts (zero Math.random, Date.now, performance.now, any, enum, or forbidden lore terms)', () => {
    const filePath = resolve(process.cwd(), 'tools/balance/cards-expansion-sim.ts');
    const source = readFileSync(filePath, 'utf8');

    expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
    expect(/\bDate\s*\.\s*now\b/.test(source)).toBe(false);
    expect(/\bperformance\s*\.\s*now\b/.test(source)).toBe(false);
    expect(/\benum\b/.test(source)).toBe(false);
    expect(/:\s*any\b|\bas\s+any\b|<any>|\bany\b/.test(source)).toBe(false);
    expect(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸|丧尸|波次/i.test(source)).toBe(false);

    // Every relative import must include explicit .ts extension for Node 26 erasable syntax
    const relativeImports = [...source.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)].map(
      (m) => m[1]!,
    );
    expect(relativeImports.length).toBeGreaterThan(0);
    for (const specifier of relativeImports) {
      expect(specifier.endsWith('.ts')).toBe(true);
    }
  });
});
