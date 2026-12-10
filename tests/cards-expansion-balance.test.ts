import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BATCH3A_CARD_BY_ID,
  BATCH3A_EXPANSION_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH3B_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/index.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  EXPANSION_CARD_BY_ID,
  EXPANSION_IMPLEMENTED_CARDS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getActiveSynergyPartners,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';
import {
  BATCH1_SYNERGY_PRESETS,
  BATCH3_SYNERGY_PRESETS,
  EXPANSION_BOT_FALLBACK_DEFAULTS,
  EXPANSION_SYNERGY_PRESETS,
  chooseDraftCardIndex,
  chooseExpansionBotInput,
  createExpansionBotState,
  evaluateHealthAlerts,
  executeSimRun,
  formatExpansionBalanceMarkdown,
  parseExpansionCliArgs,
  runExpansionBalanceEval,
  runSoloEval,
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
    const minTide = EXPANSION_CARD_BY_ID[cid]?.draftPolicy.minTide ?? 1;
    state.tide = Math.max(5, minTide);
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
  it('reproduces identical fingerprintHash and field-by-field draft metrics for the same seed and covers all 20 Batch 1 + Batch 2A + Batch 2B cards without NaN or out-of-range rates', () => {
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
    expect(draft.cards.length).toBe(EXPANSION_IMPLEMENTED_CARDS.length);
    expect(draft.cards.length).toBe(20);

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

    // Verify excludedTurrets denominator handling dynamically from SSOT: 1 run per turret across 6 turrets
    const expectedEligibleRuns = (cardId: string): number =>
      6 - (EXPANSION_CARD_BY_ID[cardId]?.draftPolicy.excludedTurrets?.length ?? 0);
    const bankshotCard = draft.cards.find((c) => c.cardId === 'ballistics-guardrail-bankshot');
    const skewerCard = draft.cards.find((c) => c.cardId === 'ballistics-skewer-rupture');
    const overkillCard = draft.cards.find((c) => c.cardId === 'ballistics-overkill-concussion');
    const gearshiftCard = draft.cards.find((c) => c.cardId === 'chassis-gearshift-surge');
    const redlineGovCard = draft.cards.find((c) => c.cardId === 'chassis-redline-governor');
    const casingBypassCard = draft.cards.find((c) => c.cardId === 'ballistics-casing-bypass');
    const painShackleCard = draft.cards.find((c) => c.cardId === 'ballistics-pain-shackle');
    const quenchCard = draft.cards.find((c) => c.cardId === 'chassis-quench-discharge');
    expect(bankshotCard?.eligibleRuns).toBe(expectedEligibleRuns('ballistics-guardrail-bankshot'));
    expect(skewerCard?.eligibleRuns).toBe(expectedEligibleRuns('ballistics-skewer-rupture'));
    expect(overkillCard?.eligibleRuns).toBe(expectedEligibleRuns('ballistics-overkill-concussion'));
    expect(gearshiftCard?.eligibleRuns).toBe(expectedEligibleRuns('chassis-gearshift-surge'));
    expect(redlineGovCard?.eligibleRuns).toBe(expectedEligibleRuns('chassis-redline-governor'));
    expect(casingBypassCard?.eligibleRuns).toBe(expectedEligibleRuns('ballistics-casing-bypass'));
    expect(painShackleCard?.eligibleRuns).toBe(expectedEligibleRuns('ballistics-pain-shackle'));
    expect(quenchCard?.eligibleRuns).toBe(expectedEligibleRuns('chassis-quench-discharge'));
    expect(draft.cards.find((c) => c.cardId === 'chassis-furnace-overpressure')?.eligibleRuns).toBe(
      expectedEligibleRuns('chassis-furnace-overpressure'),
    );
    expect(draft.cards.find((c) => c.cardId === 'ballistics-vacuum-slipstream')?.eligibleRuns).toBe(
      expectedEligibleRuns('ballistics-vacuum-slipstream'),
    );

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
  }, 15_000);

  it('runs all 8 official Batch 1 + Batch 2A + Batch 2B synergy presets with positive run counts, active trigger events, and deterministic fingerprintHash', () => {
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
    expect(EXPANSION_SYNERGY_PRESETS.length).toBe(8);
    expect(BATCH1_SYNERGY_PRESETS).toEqual(EXPANSION_SYNERGY_PRESETS);
    expect(synergy.presets.length).toBe(8);
    expect(synergy.presets.map((p) => p.id)).toEqual(
      EXPANSION_SYNERGY_PRESETS.map((p) => p.id),
    );
    expect(synergy.presets.map((p) => p.id)).toEqual(
      expect.arrayContaining([
        'quench-gearshift-aegis',
        'fuel-air-ember-cascade',
        'slag-mine-fuel-air',
        'vacuum-skewer',
      ]),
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
    const govState = makeBotTestState('ashlance', ['chassis-redline-governor']);
    govState.ashers = [makeAsher({ id: 1, x: TURRET_X, y: 400 })];
    govState.turret.heat = 86;
    const govInput = chooseExpansionBotInput(govState, 'ashlance', createExpansionBotState());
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

    // #49 Aegis Discharge: dynamically matches SSOT tideStartShield & minMaxBarrier; tier 2/3 with shield vs Tier 0 safe forging without shield
    const aegisState = makeBotTestState('ashrain', ['survival-aegis-discharge']);
    const aegisEff = EXPANSION_CARD_BY_ID['survival-aegis-discharge']!.ruleHook.effects[0]!;
    expect(aegisEff.kind).toBe('aegis_shield_discharge');
    expect(aegisState.cardMods.ventBarrierHp).toBe(aegisState.expansionMods!.aegisTideStartShield);
    if (aegisEff.kind === 'aegis_shield_discharge') {
      expect(aegisState.cardMods.ventBarrierHp).toBe(aegisEff.tideStartShield);
      expect(aegisState.cardMods.ventBarrierMax).toBe(aegisEff.minMaxBarrier);
    }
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

    // #56 Arc Pylon: dynamically matches SSOT thresholds & periodically shoots ready arc_pylon when enemy is within relay radius
    const pylonState = makeBotTestState('ashrain', ['ballistics-arc-pylon-beacon']);
    const pylonEff = EXPANSION_CARD_BY_ID['ballistics-arc-pylon-beacon']!.ruleHook.effects[0]!;
    expect(pylonEff.kind).toBe('arc_pylon_beacon_deploy');
    if (pylonEff.kind === 'arc_pylon_beacon_deploy') {
      expect(pylonState.expansionMods!.pylonHeatThreshold).toBe(pylonEff.heatSpentThreshold);
      expect(pylonState.expansionMods!.pylonRelayMaxTargets).toBe(pylonEff.relayMaxTargets);
      expect(pylonState.expansionMods!.pylonLifetimeTicks).toBe(
        Math.round(pylonEff.pylonLifetimeSec * TICK_RATE),
      );
    }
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

  it('guards #21 non-oscillation, #36 non-overheat detonation, #36+#16 vent hold, #55 charge-and-cover, and #56 slow-turret cooldown', () => {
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

    // 2) #36 Ember Detonator: never relies on overheat to detonate (clears stale hold timer during overheat),
    // and proactively releases fire (holdFire: false) before crossing overheat when live charges exist
    const overheatEmberState = makeBotTestState('ashrain', ['ballistics-ember-detonator']);
    overheatEmberState.ashers = [
      makeAsher({ id: 11, x: TURRET_X, y: 420, emberChargeCount: 4, emberChargeTicksLeft: 300 }),
    ];
    overheatEmberState.expansionMods!.globalEmberChargeCount = 4;
    overheatEmberState.turret.overheated = true;
    overheatEmberState.turret.heat = 95;
    const emberBot = createExpansionBotState();
    emberBot.emberDetonateHoldTicksLeft = 20;
    chooseExpansionBotInput(overheatEmberState, 'ashrain', emberBot);
    expect(emberBot.emberDetonateHoldTicksLeft).toBe(0);

    // Pre-overheat (not overheated, heat >= 88%) with >= 4 live charges -> voluntarily releases fire to detonate cleanly
    overheatEmberState.turret.overheated = false;
    overheatEmberState.turret.heat = 90;
    const freshEmberBot = createExpansionBotState();
    const preOverheatEmber = chooseExpansionBotInput(overheatEmberState, 'ashrain', freshEmberBot);
    expect(preOverheatEmber.holdFire).toBe(false);
    expect(preOverheatEmber.throttleTier).toBe(0);
    expect(freshEmberBot.emberDetonateHoldTicksLeft).toBeGreaterThan(0);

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
    const rlState = makeBotTestState('ashlance', [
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
      runs: 3,
      maxTides: 12,
      turret: 'cinderlob',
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
  }, 15_000);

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
          expect(ev.arcSource).toBe('conductor');
          sawEntryArc = true;
        }
        if (ev.type === 'arc_chain' && ev.viaPylon && ev.damage > 0) {
          expect(ev.arcSource).toBe('conductor');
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
          expect(ev.arcSource).toBe('pylon');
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

    // 4) Updated fallback defaults for #22/#49/#55/#56 & #22 redlineGovHeatMult ?? 0.88 behavioral guard
    expect(EXPANSION_BOT_FALLBACK_DEFAULTS).toEqual({
      redlineGovHeatMult: 0.88,
      aegisTideStartShield: 14,
      aegisHitsPerShieldRefill: 2,
      aegisShieldRefillAmount: 4,
      aegisEmpoweredWindowSec: 0.4,
      shoulderTurretDamage: 10,
      shoulderHeatPerCharge: 10,
      shoulderRangeRoadUnits: 400,
      pylonHeatThreshold: 125,
      pylonRelayMaxTargets: 3,
    });

    // At heat 85 on ashlance: 85 + 12*0.45*0.76 = 89.104 >= 88.5 -> holdFire: false (vs old 0.60 -> 88.24)
    const govFallbackState = makeBotTestState('ashlance', ['chassis-redline-governor']);
    govFallbackState.ashers = [makeAsher({ id: 55, x: TURRET_X, y: 400 })];
    govFallbackState.turret.heat = 85;
    delete (govFallbackState.expansionMods as { redlineGovHeatMult?: number }).redlineGovHeatMult;
    const govFallbackInput = chooseExpansionBotInput(
      govFallbackState,
      'ashlance',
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
    expect(skewerPresets.length).toBe(3);
    for (const preset of skewerPresets) {
      expect(preset.turrets).not.toContain('mawbore');
      expect(preset.turrets).toContain('ashlance');
      if (
        preset.cardIds.includes('chassis-redline-governor') ||
        preset.cardIds.includes('ballistics-vacuum-slipstream')
      ) {
        expect(preset.turrets).not.toContain('ridgebreaker');
      } else {
        expect(preset.turrets).toContain('ridgebreaker');
      }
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

  it('executes Batch 2A 60Hz tactical bot heuristics, draft scoring, and exact telemetry for #23/#31/#37/#43/#50', () => {
    // 1) #23 Quench Discharge: respects rangePx + a.radius cone reach (255 + 15 = 270px),
    // enters 42-tick quenchRecoveryTicks (0.65x lock) without T0->T3 flicker exploit,
    // preserves #16 ventBarrierArmed when passive cool is imminent, and exits T0 once recovery completes.
    const quenchState = makeBotTestState('ashrain', ['chassis-quench-discharge']);
    quenchState.turret.throttleTier = 2;
    quenchState.turret.heat = 68;
    quenchState.expansionMods!.quenchCooldownTicks = 0;

    // Far enemy outside rangePx + radius (dist = 860 - 500 = 360px > 270px) -> does NOT drop to T0
    quenchState.ashers = [makeAsher({ id: 230, x: TURRET_X, y: 500, vy: 0, radius: 15 })];
    const farQuenchInput = chooseExpansionBotInput(
      quenchState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(farQuenchInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Just outside rangePx + radius (dist = 860 - 580 = 280px > 255 + 15 = 270px) -> does NOT drop to T0
    quenchState.ashers = [makeAsher({ id: 2301, x: TURRET_X, y: 580, vy: 0, radius: 15 })];
    const justOutsideQuenchInput = chooseExpansionBotInput(
      quenchState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(justOutsideQuenchInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Boundary enemy beyond rangePx (255px) yet inside rangePx + radius (dist = 860 - 595 = 265px <= 270px) -> triggers Quench
    quenchState.ashers = [
      makeAsher({ id: 231, x: TURRET_X, y: 595, vy: 0, radius: 15, hp: 300, maxHp: 300 }),
    ];
    const quenchBot = createExpansionBotState();
    const quenchDipInput = chooseExpansionBotInput(quenchState, 'ashrain', quenchBot);
    expect(quenchDipInput.throttleTier).toBe(0);

    const quenchOwned = new Set<string>(['chassis-quench-discharge']);
    const quenchCounts = new Map<string, number>();
    const quenchEvents = stepSimWithCardTelemetry(
      quenchState,
      quenchDipInput,
      quenchOwned,
      quenchCounts,
    );
    const quenchConeEv = quenchEvents.find((e) => e.type === 'quench_cone');
    expect(quenchConeEv).toBeDefined();
    if (quenchConeEv?.type === 'quench_cone') {
      expect(quenchConeEv.hitCount).toBe(1);
    }
    expect(quenchCounts.get('chassis-quench-discharge')).toBe(1);
    expect(quenchState.turret.heat).toBeLessThan(55);
    expect(quenchState.expansionMods!.quenchCooldownTicks).toBeGreaterThan(0);
    expect(quenchState.expansionMods!.quenchRecoveryTicks).toBe(42);

    // While quenchRecoveryTicks > 0 (all tiers locked to 0.65x fire rate), bot stays in Tier 0
    // (0.45x heat) instead of flickering up to Tier 3 (1.9x heat)
    const duringRecoveryInput = chooseExpansionBotInput(quenchState, 'ashrain', quenchBot);
    expect(duringRecoveryInput.throttleTier).toBe(0);

    // Once quenchRecoveryTicks reaches 0, bot immediately shifts back up to Tier >= 2;
    // at 87% heat while on cooldown (recovery finished), holds Tier 1 instead of Tier 0
    quenchState.expansionMods!.quenchRecoveryTicks = 0;
    const postRecoveryInput = chooseExpansionBotInput(quenchState, 'ashrain', quenchBot);
    expect(postRecoveryInput.throttleTier).toBeGreaterThanOrEqual(2);
    quenchState.turret.heat = 87;
    quenchState.turret.throttleTier = 1;
    const cooldownHotInput = chooseExpansionBotInput(
      quenchState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(cooldownHotInput.throttleTier).toBe(1);

    // #23 + #16 co-owned: when #16 passive vent barrier is armed & low-shield (non-urgent),
    // bot cools passively without dropping to Tier 0, preserving ventBarrierArmed instead of firing #23
    const quenchPurgeState = makeBotTestState('ashrain', [
      'chassis-quench-discharge',
      'survival-emergency-purge-shield',
    ]);
    quenchPurgeState.turret.throttleTier = 2;
    quenchPurgeState.turret.heat = 68;
    quenchPurgeState.cardMods.ventBarrierArmed = true;
    quenchPurgeState.cardMods.ventBarrierHp = 10;
    quenchPurgeState.ashers = [makeAsher({ id: 232, x: TURRET_X, y: 650, vy: 0 })];
    const quenchPurgeBot = createExpansionBotState();
    const preserveVentInput = chooseExpansionBotInput(
      quenchPurgeState,
      'ashrain',
      quenchPurgeBot,
    );
    expect(preserveVentInput.holdFire).toBe(false);
    expect(preserveVentInput.throttleTier).toBeGreaterThanOrEqual(1);
    const preserveVentCounts = new Map<string, number>();
    const preserveVentEvents = stepSimWithCardTelemetry(
      quenchPurgeState,
      preserveVentInput,
      new Set(['chassis-quench-discharge', 'survival-emergency-purge-shield']),
      preserveVentCounts,
    );
    expect(preserveVentEvents.some((e) => e.type === 'quench_cone')).toBe(false);
    expect(quenchPurgeState.cardMods.ventBarrierArmed).toBe(true);

    // 2) #31 Casing Bypass: prioritizes shielded elites, engages Tier 2/3 against shielded/armored targets
    // even at 82% heat, lines up pierced shots, and uses exact ev.bypassedShield === true telemetry (0 false positives)
    const bypassState = makeBotTestState('ashrain', ['ballistics-casing-bypass']);
    bypassState.turret.heat = 82;
    bypassState.ashers = [
      makeAsher({ id: 310, archetype: 'crawler', x: TURRET_X - 90, y: 520, vy: 0, shield: 0, maxShield: 0 }),
      makeAsher({
        id: 311,
        archetype: 'armored',
        x: TURRET_X + 90,
        y: 380,
        vy: 0,
        hp: 300,
        maxHp: 300,
        shield: 200,
        maxShield: 200,
      }),
    ];
    const bypassInput = chooseExpansionBotInput(
      bypassState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(bypassInput.aimX).toBe(TURRET_X + 90);
    expect(bypassInput.aimY).toBe(380);
    expect(bypassInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Armored (unshielded) target at 82% heat also engages Tier 2
    bypassState.ashers = [
      makeAsher({
        id: 3110,
        archetype: 'armored',
        x: TURRET_X,
        y: 420,
        vy: 0,
        hp: 300,
        maxHp: 300,
        shield: 0,
        maxShield: 0,
        armor: 24,
      }),
    ];
    const armoredBypassInput = chooseExpansionBotInput(
      bypassState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(armoredBypassInput.throttleTier).toBeGreaterThanOrEqual(2);

    // #31 pierce lineup: lines up a shot through a front crawler into a shielded enemy behind it
    const lineupBypassState = makeBotTestState('ridgebreaker', ['ballistics-casing-bypass']);
    lineupBypassState.ashers = [
      makeAsher({ id: 3111, archetype: 'crawler', x: TURRET_X - 80, y: 500, vy: 0, shield: 0 }),
      makeAsher({ id: 3112, archetype: 'crawler', x: TURRET_X, y: 480, vy: 0, shield: 0 }),
      makeAsher({
        id: 3113,
        archetype: 'armored',
        x: TURRET_X,
        y: 360,
        vy: 0,
        hp: 300,
        maxHp: 300,
        shield: 200,
        maxShield: 200,
      }),
    ];
    const lineupBypassInput = chooseExpansionBotInput(
      lineupBypassState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(lineupBypassInput.aimX).toBe(TURRET_X);
    expect(lineupBypassInput.aimY).toBe(480);
    expect(lineupBypassInput.throttleTier).toBeGreaterThanOrEqual(2);

    // Non-#31 run breaking a small shield (shieldDamage > 0 && hpDamage > 0): 0 false positives (ev.bypassedShield !== true)
    const nonBypassState = makeBotTestState('ridgebreaker', []);
    nonBypassState.ashers = [
      makeAsher({
        id: 3115,
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 20,
        maxShield: 20,
      }),
    ];
    const nonBypassCounts = new Map<string, number>();
    let sawNonBypassShieldBreak = false;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        nonBypassState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 2 },
        new Set(['ballistics-casing-bypass']),
        nonBypassCounts,
      );
      for (const ev of evs) {
        if (ev.type === 'hit' && ev.shieldDamage > 0 && ev.hpDamage > 0) {
          expect(ev.bypassedShield).not.toBe(true);
          sawNonBypassShieldBreak = true;
        }
      }
      if (sawNonBypassShieldBreak) {
        break;
      }
    }
    expect(sawNonBypassShieldBreak).toBe(true);
    expect(nonBypassCounts.get('ballistics-casing-bypass') ?? 0).toBe(0);

    // #31 owned at Tier 1 unpierced breaking a small shield (shieldDamage > 0 && hpDamage > 0):
    // #31 condition inactive -> ev.bypassedShield !== true -> 0 false positives
    const bypassOwned = new Set<string>(['ballistics-casing-bypass']);
    const tier1BreakState = makeBotTestState('ridgebreaker', ['ballistics-casing-bypass']);
    tier1BreakState.ashers = [
      makeAsher({
        id: 3116,
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 20,
        maxShield: 20,
      }),
    ];
    const tier1BreakCounts = new Map<string, number>();
    let sawTier1Break = false;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        tier1BreakState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 1 },
        bypassOwned,
        tier1BreakCounts,
      );
      for (const ev of evs) {
        if (ev.type === 'hit' && ev.shieldDamage > 0 && ev.hpDamage > 0) {
          expect(ev.bypassedShield).not.toBe(true);
          sawTier1Break = true;
        }
      }
      if (sawTier1Break) {
        break;
      }
    }
    expect(sawTier1Break).toBe(true);
    expect(tier1BreakCounts.get('ballistics-casing-bypass') ?? 0).toBe(0);

    // #31 owned at Tier 2 hitting shielded enemy -> emits ev.bypassedShield === true & counts exact 1
    const bypassCounts = new Map<string, number>();
    const bypassHitState = makeBotTestState('ridgebreaker', ['ballistics-casing-bypass']);
    bypassHitState.ashers = [
      makeAsher({
        id: 312,
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 300,
        maxShield: 300,
      }),
    ];
    let sawBypassFlag = false;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        bypassHitState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 2 },
        bypassOwned,
        bypassCounts,
      );
      if (evs.some((e) => e.type === 'hit' && e.bypassedShield === true)) {
        sawBypassFlag = true;
        break;
      }
    }
    expect(sawBypassFlag).toBe(true);
    expect(bypassCounts.get('ballistics-casing-bypass')).toBe(1);

    // #31 owned at Tier 1 with piercedCount >= 1 hitting shielded target behind crawler -> emits ev.bypassedShield === true
    const piercedBypassState = makeBotTestState('ridgebreaker', ['ballistics-casing-bypass']);
    piercedBypassState.ashers = [
      makeAsher({ id: 3120, archetype: 'crawler', x: TURRET_X, y: 520, vy: 0, hp: 400, maxHp: 400, shield: 0 }),
      makeAsher({
        id: 3121,
        archetype: 'armored',
        x: TURRET_X,
        y: 420,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 300,
        maxShield: 300,
      }),
    ];
    const piercedBypassCounts = new Map<string, number>();
    let sawPiercedBypass = false;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        piercedBypassState,
        { aimX: TURRET_X, aimY: 520, holdFire: step === 0, throttleTier: 1 },
        bypassOwned,
        piercedBypassCounts,
      );
      if (evs.some((e) => e.type === 'hit' && e.piercedCount >= 1 && e.bypassedShield === true)) {
        sawPiercedBypass = true;
        break;
      }
    }
    expect(sawPiercedBypass).toBe(true);
    expect(piercedBypassCounts.get('ballistics-casing-bypass')).toBe(1);

    // #31 owned at Tier 2 hitting unshielded target -> 0 bypass counts
    const unshieldedHitState = makeBotTestState('ridgebreaker', ['ballistics-casing-bypass']);
    unshieldedHitState.ashers = [
      makeAsher({ id: 313, x: TURRET_X, y: 440, vy: 0, hp: 400, maxHp: 400, shield: 0, maxShield: 0 }),
    ];
    const unshieldedCounts = new Map<string, number>();
    for (let step = 0; step < 30; step += 1) {
      stepSimWithCardTelemetry(
        unshieldedHitState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 2 },
        bypassOwned,
        unshieldedCounts,
      );
    }
    expect(unshieldedCounts.get('ballistics-casing-bypass') ?? 0).toBe(0);

    // 3) #37 Scorch Fuel-Air: requires burn source (#36 or cinderlob), ignores unarmed BurnZone (age < 15),
    // prioritizes enemy inside armed BurnZone (age >= 15), and counts fuel_air_blast telemetry on detonation
    const fuelAirState = makeBotTestState('ridgebreaker', [
      'ballistics-ember-detonator',
      'ballistics-scorch-fuel-air',
    ]);
    fuelAirState.tick = 100;
    fuelAirState.ashers = [
      makeAsher({ id: 370, x: TURRET_X - 80, y: 540, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 371, x: TURRET_X + 80, y: 380, vy: 0, hp: 300, maxHp: 300 }),
    ];
    // Unarmed burn zone (age = 100 - 95 = 5 < 15) -> bot ignores it and targets closer enemy at y=540
    fuelAirState.burnZones = [
      {
        id: 1,
        x: TURRET_X + 80,
        y: 380,
        radius: 60,
        dps: 14,
        remainingTicks: 120,
        maxTicks: 150,
        createdAtTick: 95,
      },
    ];
    const unarmedFuelInput = chooseExpansionBotInput(
      fuelAirState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(unarmedFuelInput.aimX).toBe(TURRET_X - 80);

    // Armed burn zone (age = 100 - 80 = 20 >= 15) -> bot prioritizes target inside the armed zone
    fuelAirState.burnZones[0]!.createdAtTick = 80;
    const armedFuelInput = chooseExpansionBotInput(
      fuelAirState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(armedFuelInput.aimX).toBe(TURRET_X + 80);
    expect(armedFuelInput.aimY).toBe(380);

    const fuelOwned = new Set<string>(['ballistics-scorch-fuel-air']);
    const fuelCounts = new Map<string, number>();
    for (let step = 0; step < 30; step += 1) {
      stepSimWithCardTelemetry(
        fuelAirState,
        { aimX: TURRET_X + 80, aimY: 380, holdFire: step === 0, throttleTier: 1 },
        fuelOwned,
        fuelCounts,
      );
      if ((fuelCounts.get('ballistics-scorch-fuel-air') ?? 0) > 0) {
        break;
      }
    }
    expect(fuelCounts.get('ballistics-scorch-fuel-air')).toBe(1);

    // 4) #43 Pain Shackle: switches from high-HP/shielded lastShackleTargetId to unlinked squishy within 157px,
    // ignores out-of-range squishy (> 157.5px), focuses squishy partner once shackled, and never double-counts #42
    const shackleState = makeBotTestState('ashrain', ['ballistics-pain-shackle']);
    shackleState.tick = 100;
    const tankAsher = makeAsher({
      id: 430,
      archetype: 'armored',
      x: TURRET_X - 40,
      y: 480,
      vy: 0,
      hp: 400,
      maxHp: 400,
      shield: 200,
      maxShield: 200,
    });
    const nearSquishy = makeAsher({
      id: 431,
      archetype: 'crawler',
      x: TURRET_X + 70,
      y: 440,
      vy: 0,
      hp: 80,
      maxHp: 80,
      shield: 0,
    });
    const farSquishy = makeAsher({
      id: 432,
      archetype: 'crawler',
      x: TURRET_X + 160,
      y: 440,
      vy: 0,
      hp: 80,
      maxHp: 80,
      shield: 0,
    });

    // Out-of-range squishy (dist = hypot(200, -40) = 204px > 157.5px) -> stays on closer tank
    shackleState.ashers = [tankAsher, farSquishy];
    shackleState.expansionMods!.lastShackleTargetId = tankAsher.id;
    shackleState.expansionMods!.lastShackleHitTick = 95;
    const farShackleInput = chooseExpansionBotInput(
      shackleState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(farShackleInput.aimX).toBe(tankAsher.x);

    // In-range unlinked squishy (dist = hypot(110, -40) = 117px <= 157px) -> switches aim to squishy to link them
    shackleState.ashers = [tankAsher, nearSquishy];
    const linkSwitchInput = chooseExpansionBotInput(
      shackleState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(linkSwitchInput.aimX).toBe(nearSquishy.x);
    expect(linkSwitchInput.aimY).toBe(nearSquishy.y);

    // Once tank-to-squishy shackle exists, focuses squishy partner even when tank is closer to defense line
    shackleState.expansionMods!.lastShackleTargetId = 0;
    shackleState.expansionMods!.lastShackleHitTick = -1;
    shackleState.painShackles = [
      { id: 1, aId: tankAsher.id, bId: nearSquishy.id, remainingTicks: 240, maxTicks: 300 },
    ];
    const linkedFocusInput = chooseExpansionBotInput(
      shackleState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(linkedFocusInput.aimX).toBe(nearSquishy.x);
    expect(linkedFocusInput.aimY).toBe(nearSquishy.y);

    // #43 must NOT abandon an active spitter or near-wall threat just to chase a linked pair
    const liveSpitter = makeAsher({
      id: 439,
      archetype: 'spitter',
      x: TURRET_X + 120,
      y: 360,
      vy: 0,
      hp: 70,
      maxHp: 70,
      shield: 0,
    });
    shackleState.ashers = [tankAsher, nearSquishy, liveSpitter];
    const spitterGuardInput = chooseExpansionBotInput(
      shackleState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(spitterGuardInput.aimX).toBe(liveSpitter.x);
    expect(spitterGuardInput.aimY).toBe(liveSpitter.y);

    // Telemetry: #43 + #42 co-owned -> pure shackle arc_chain credits ONLY #43, NEVER #42
    // Uses ashlance (0 spread, eligible for both #42 and #43 since #43 excludes cinderlob & ridgebreaker)
    const dualArcState = makeBotTestState('ashlance', [
      'ballistics-arc-conductor',
      'ballistics-pain-shackle',
    ]);
    dualArcState.ashers = [
      makeAsher({
        id: 433,
        archetype: 'armored',
        x: TURRET_X - 80,
        y: 440,
        vy: 0,
        hp: 600,
        maxHp: 600,
        shield: 300,
        maxShield: 300,
      }),
      makeAsher({
        id: 434,
        archetype: 'crawler',
        x: TURRET_X,
        y: 440,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 0,
      }),
    ];
    dualArcState.painShackles = [
      { id: 7, aId: 433, bId: 434, remainingTicks: 240, maxTicks: 300 },
    ];
    const dualArcOwned = new Set<string>([
      'ballistics-arc-conductor',
      'ballistics-pain-shackle',
    ]);
    const dualArcCounts = new Map<string, number>();
    let sawShackleTransfer = false;
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        dualArcState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 1 },
        dualArcOwned,
        dualArcCounts,
      );
      const shackleEv = evs.find((e) => e.type === 'arc_chain');
      if (shackleEv !== undefined && shackleEv.type === 'arc_chain') {
        expect(shackleEv.arcSource).toBe('shackle');
        sawShackleTransfer = true;
        break;
      }
    }
    expect(sawShackleTransfer).toBe(true);
    expect(dualArcCounts.get('ballistics-pain-shackle')).toBe(1);
    expect(dualArcCounts.get('ballistics-arc-conductor') ?? 0).toBe(0);

    // Same-tick #42 + #43 simultaneous fire on anchored+shackled pair -> credits #42 once and #43 once (0 double-count)
    const sameTickDualState = makeBotTestState('ashlance', [
      'ballistics-arc-conductor',
      'ballistics-pain-shackle',
    ]);
    sameTickDualState.ashers = [
      makeAsher({
        id: 435,
        archetype: 'armored',
        x: TURRET_X - 80,
        y: 440,
        vy: 0,
        hp: 600,
        maxHp: 600,
        shield: 0,
        arcAnchorTicksLeft: 200,
      }),
      makeAsher({
        id: 436,
        archetype: 'crawler',
        x: TURRET_X,
        y: 440,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 0,
        arcAnchorTicksLeft: 200,
      }),
    ];
    sameTickDualState.painShackles = [
      { id: 8, aId: 435, bId: 436, remainingTicks: 240, maxTicks: 300 },
    ];
    const sameTickCounts = new Map<string, number>();
    let arcSources: string[] = [];
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        sameTickDualState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 1 },
        dualArcOwned,
        sameTickCounts,
      );
      const arcsThisTick = evs.filter((e) => e.type === 'arc_chain');
      if (arcsThisTick.length > 0) {
        arcSources = arcsThisTick.map((e) => (e.type === 'arc_chain' ? (e.arcSource ?? '') : ''));
        break;
      }
    }
    expect(arcSources).toEqual(['conductor', 'shackle']);
    expect(sameTickCounts.get('ballistics-arc-conductor')).toBe(1);
    expect(sameTickCounts.get('ballistics-pain-shackle')).toBe(1);

    // #42 + #43 kill-order attribution: when #42 kills the shackled partner first (so #43 never fires),
    // exact ev.arcSource === 'conductor' credits ONLY #42 and NEVER misattributes to #43
    const killOrderArcState = makeBotTestState('ashlance', [
      'ballistics-arc-conductor',
      'ballistics-pain-shackle',
    ]);
    killOrderArcState.ashers = [
      makeAsher({
        id: 437,
        archetype: 'crawler',
        x: TURRET_X - 80,
        y: 440,
        vy: 0,
        hp: 12,
        maxHp: 12,
        shield: 0,
        arcAnchorTicksLeft: 200,
      }),
      makeAsher({
        id: 438,
        archetype: 'crawler',
        x: TURRET_X,
        y: 440,
        vy: 0,
        hp: 400,
        maxHp: 400,
        shield: 0,
        arcAnchorTicksLeft: 200,
      }),
    ];
    killOrderArcState.painShackles = [
      { id: 9, aId: 437, bId: 438, remainingTicks: 240, maxTicks: 300 },
    ];
    const killOrderCounts = new Map<string, number>();
    let killOrderArcSources: string[] = [];
    for (let step = 0; step < 30; step += 1) {
      const evs = stepSimWithCardTelemetry(
        killOrderArcState,
        { aimX: TURRET_X, aimY: 440, holdFire: step === 0, throttleTier: 1 },
        dualArcOwned,
        killOrderCounts,
      );
      const arcsThisTick = evs.filter((e) => e.type === 'arc_chain');
      if (arcsThisTick.length > 0) {
        killOrderArcSources = arcsThisTick.map((e) =>
          e.type === 'arc_chain' ? (e.arcSource ?? '') : '',
        );
        break;
      }
    }
    expect(killOrderArcSources).toEqual(['conductor']);
    expect(killOrderCounts.get('ballistics-arc-conductor')).toBe(1);
    expect(killOrderCounts.get('ballistics-pain-shackle') ?? 0).toBe(0);

    // 5) #50 Kinetic Bulwark Slam: dynamically syncs with SSOT tideStartShield & absorbTriggerThreshold,
    // emits bulwark_slam telemetry on barrier shatter/absorb + synergy draft awareness with #49/#16
    const bulwarkState = makeBotTestState('ashrain', ['survival-kinetic-bulwark-slam']);
    const bulwarkEff = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(bulwarkEff.kind).toBe('kinetic_bulwark_slam');
    const bulwarkStartShield =
      bulwarkEff.kind === 'kinetic_bulwark_slam' ? bulwarkEff.tideStartShield : 18;
    const bulwarkThreshold =
      bulwarkEff.kind === 'kinetic_bulwark_slam' ? bulwarkEff.absorbTriggerThreshold : 16;
    expect(bulwarkState.cardMods.ventBarrierHp).toBe(bulwarkStartShield);
    expect(bulwarkState.expansionMods!.bulwarkAbsorbThreshold).toBe(bulwarkThreshold);
    bulwarkState.cardMods.ventBarrierHp = bulwarkStartShield;
    bulwarkState.ashers = [
      makeAsher({
        id: 500,
        x: TURRET_X,
        y: bulwarkState.world.defenseLineY - 4,
        vy: 60,
        speed: 60,
        hp: 300,
        maxHp: 300,
        contactDamage: Math.max(bulwarkStartShield, bulwarkThreshold) + 2,
        meleeAttackCooldownTicks: 0,
      }),
      // Live target inside 260u semicircle so #50's pre-scan (7e5e8190 F8) triggers a real slam (hitCount >= 1)
      makeAsher({
        id: 501,
        x: TURRET_X + 40,
        y: bulwarkState.world.defenseLineY - 90,
        vy: 30,
        speed: 30,
        hp: 300,
        maxHp: 300,
        contactDamage: 8,
        meleeAttackCooldownTicks: 0,
      }),
    ];
    const bulwarkOwned = new Set<string>(['survival-kinetic-bulwark-slam']);
    const bulwarkCounts = new Map<string, number>();
    let sawBulwarkSlam = false;
    for (let step = 0; step < 20; step += 1) {
      const evs = stepSimWithCardTelemetry(
        bulwarkState,
        { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 0 },
        bulwarkOwned,
        bulwarkCounts,
      );
      if (evs.some((e) => e.type === 'bulwark_slam')) {
        sawBulwarkSlam = true;
        break;
      }
    }
    expect(sawBulwarkSlam).toBe(true);
    expect(bulwarkCounts.get('survival-kinetic-bulwark-slam')).toBe(1);

    // #50 synergy awareness with #16 Emergency Purge Shield in draft selection (#49/#50 now share exclusiveGroup: 'barrier_engine')
    const bulwarkDraftState = makeBotTestState('ashrain', ['survival-emergency-purge-shield']);
    const bulwarkChoices: readonly UpgradeChoiceView[] = [
      {
        id: 'ballistics-ricochet-edge',
        name: '跳弹折刃',
        category: '弹道',
        summary: '命中折射跳弹',
        kind: 'rule_card',
      },
      {
        id: 'survival-kinetic-bulwark-slam',
        name: '破罩反震壁',
        category: '生存',
        summary: '护罩吸伤反震击退',
        kind: 'rule_card',
      },
    ];
    let bulwarkPicks = 0;
    const bulwarkRng = createRng(20261201);
    for (let i = 0; i < 30; i += 1) {
      if (chooseDraftCardIndex(bulwarkChoices, bulwarkDraftState, 'ashrain', bulwarkRng) === 1) {
        bulwarkPicks += 1;
      }
    }
    expect(bulwarkPicks).toBeGreaterThan(20);
  });

  it('enforces #37 zero-#04 synergy & requiresBurnSource eligibility, #31 deferred minTide solo ablation, and deterministic 20-card solo fingerprintHash', () => {
    // 1) #37 Scorch Fuel-Air has zero #04 Overheat Blast synergy bonus while retaining #36 Ember Detonator synergy
    expect(
      getActiveSynergyPartners('ballistics-scorch-fuel-air', ['chassis-overheat-blast']),
    ).toEqual([]);
    expect(
      getActiveSynergyPartners('ballistics-scorch-fuel-air', ['ballistics-ember-detonator']),
    ).toEqual(['ballistics-ember-detonator']);

    const fuelChoices: readonly UpgradeChoiceView[] = [
      {
        id: 'tide-armor-salvage-bounty',
        name: '破甲熔炉',
        category: '潮汐',
        summary: '碎盾剥离周围残盾并修补耐久',
        kind: 'rule_card',
      },
      {
        id: 'ballistics-scorch-fuel-air',
        name: '焦域油气爆',
        category: '弹道附加',
        summary: '命中焦区引爆油气火海',
        kind: 'rule_card',
      },
    ];
    const bareCinder = makeBotTestState('cinderlob', []);
    // dev-sys@7c6787c excluded cinderlob from #04; inject appliedCardIds directly to verify
    // chooseDraftCardIndex grants zero #04 -> #37 synergy bonus without altering sim eligibility.
    const overheatBlastCinder = makeBotTestState('cinderlob', []);
    overheatBlastCinder.appliedUpgrades.push('chassis-overheat-blast');
    const emberCinder = makeBotTestState('cinderlob', ['ballistics-ember-detonator']);
    const emberAshrain = makeBotTestState('ashrain', ['ballistics-ember-detonator']);
    let bareFuelPicks = 0;
    let overheatFuelPicks = 0;
    let emberFuelPicks = 0;
    let ashrainEmberFuelPicks = 0;
    const rngBare = createRng(919191);
    const rngOverheat = createRng(919191);
    const rngEmber = createRng(919191);
    const rngAshrainEmber = createRng(919191);
    for (let i = 0; i < 60; i += 1) {
      if (chooseDraftCardIndex(fuelChoices, bareCinder, 'cinderlob', rngBare) === 1) {
        bareFuelPicks += 1;
      }
      if (chooseDraftCardIndex(fuelChoices, overheatBlastCinder, 'cinderlob', rngOverheat) === 1) {
        overheatFuelPicks += 1;
      }
      if (chooseDraftCardIndex(fuelChoices, emberCinder, 'cinderlob', rngEmber) === 1) {
        emberFuelPicks += 1;
      }
      if (chooseDraftCardIndex(fuelChoices, emberAshrain, 'ashrain', rngAshrainEmber) === 1) {
        ashrainEmberFuelPicks += 1;
      }
    }
    // Identical pick count with #04 vs bare proves zero #04 synergy bonus; #36 gives a selective (non-100%-locked) boost
    expect(bareFuelPicks).toBeLessThan(48);
    expect(overheatFuelPicks).toBe(bareFuelPicks);
    expect(emberFuelPicks).toBeGreaterThan(bareFuelPicks + 5);
    expect(emberFuelPicks).toBeLessThan(60);
    expect(ashrainEmberFuelPicks).toBeLessThan(54);

    // 2) #37 requiresBurnSource eligibility: rejected solo on non-burn turret, accepted on cinderlob
    const nonBurnState = makeBotTestState('ridgebreaker', []);
    nonBurnState.tide = 5;
    expect(applyUpgradeCard(nonBurnState, 'ballistics-scorch-fuel-air')).toBe(false);
    const burnState = makeBotTestState('cinderlob', []);
    burnState.tide = 5;
    expect(applyUpgradeCard(burnState, 'ballistics-scorch-fuel-air')).toBe(true);

    // Solo ablation skips non-burn turrets for #37 (evaluates strictly on cinderlob without throwing)
    const fuelSoloAll = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 4,
      seed: 20261201,
      cardIds: ['ballistics-scorch-fuel-air'],
    }).solo!;
    expect(fuelSoloAll.cards.length).toBe(1);
    expect(fuelSoloAll.cards[0]!.eligibleTurrets).toEqual(['cinderlob']);
    expect(fuelSoloAll.cards[0]!.runs).toBe(1);
    expect(fuelSoloAll.cards[0]!.totalTriggerEvents).toBeGreaterThan(0);

    const fuelSoloNonBurn = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 4,
      seed: 20261201,
      turret: 'ridgebreaker',
      cardIds: ['ballistics-scorch-fuel-air'],
    }).solo!;
    expect(fuelSoloNonBurn.cards[0]!.eligibleTurrets).toEqual([]);
    expect(fuelSoloNonBurn.cards[0]!.runs).toBe(0);
    expect(fuelSoloNonBurn.cards[0]!.soloTideLift).toBe(0);

    // Draft evaluation also respects requiresBurnSource when no burn source is acquired
    const fuelDraftNonBurn = runExpansionBalanceEval({
      mode: 'draft',
      runs: 1,
      maxTides: 2,
      seed: 20261201,
      turret: 'ridgebreaker',
      cardIds: ['ballistics-scorch-fuel-air'],
    }).draft!;
    expect(fuelDraftNonBurn.cards[0]!.eligibleRuns).toBe(0);
    expect(fuelDraftNonBurn.cards[0]!.offerRate).toBe(0);

    // 3) #31 Casing Bypass deferred minTide & excludedTurrets solo ablation (read dynamically from SSOT):
    // zero pre-minTide debuff penalty, activates cleanly upon reaching minTide, and records exact bypassedShield events
    const casingPolicy = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!.draftPolicy;
    const casingMinTide = casingPolicy.minTide;
    expect(casingMinTide).toBeGreaterThanOrEqual(3);

    const preMinTideSolo = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: Math.max(1, casingMinTide - 1),
      seed: 20261201,
      turret: 'ashrain',
      cardIds: ['ballistics-casing-bypass'],
    }).solo!;
    expect(preMinTideSolo.cards[0]!.soloTideLift).toBe(0);
    expect(preMinTideSolo.cards[0]!.totalTriggerEvents).toBe(0);

    const postMinTideSolo = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: Math.max(6, casingMinTide + 1),
      seed: 20261201,
      turret: 'ashrain',
      cardIds: ['ballistics-casing-bypass'],
    }).solo!;
    expect(postMinTideSolo.cards[0]!.totalTriggerEvents).toBeGreaterThan(0);

    for (const excludedTurret of casingPolicy.excludedTurrets ?? []) {
      const excludedCasingSolo = runExpansionBalanceEval({
        mode: 'solo',
        runs: 6,
        maxTides: 2,
        seed: 20261201,
        turret: excludedTurret,
        cardIds: ['ballistics-casing-bypass'],
      }).solo!;
      expect(excludedCasingSolo.cards[0]!.eligibleTurrets).toEqual([]);
      expect(excludedCasingSolo.cards[0]!.runs).toBe(0);
    }

    // 4) Deterministic fingerprintHash across ALL 20 expansion cards in solo mode
    const allSoloA = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 3,
      seed: 20261201,
      turret: 'cinderlob',
    });
    const allSoloB = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 3,
      seed: 20261201,
      turret: 'cinderlob',
    });
    expect(allSoloA.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(allSoloA.fingerprintHash).toBe(allSoloB.fingerprintHash);
    expect(allSoloA).toEqual(allSoloB);
    expect(allSoloA.solo!.cards.length).toBe(20);
    expect(allSoloA.solo!.cards.map((c) => c.cardId)).toEqual(
      EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id),
    );
  });

  it('executes Batch 2B 60Hz tactical bot behaviors, #24/#44 turret affinity/exclusions, and active trigger telemetry for #24/#30/#38/#44/#57', () => {
    // 1) #24 Furnace Overpressure: excludes ashrain, locks Tier 3 when unarmed at low heat & pushes into overheat on eligible ridgebreaker
    const furnaceExclState = makeBotTestState('ashrain', []);
    furnaceExclState.tide = 5;
    expect(applyUpgradeCard(furnaceExclState, 'chassis-furnace-overpressure')).toBe(false);

    const furnaceState = makeBotTestState('ridgebreaker', ['chassis-furnace-overpressure']);
    furnaceState.ashers = [makeAsher({ id: 240, x: TURRET_X, y: 400, vy: 0, hp: 900, maxHp: 900 })];
    furnaceState.turret.heat = 20;
    const furnaceLowInput = chooseExpansionBotInput(furnaceState, 'ridgebreaker', createExpansionBotState());
    expect(furnaceLowInput.throttleTier).toBe(3);
    expect(furnaceLowInput.holdFire).toBe(true);
    furnaceState.turret.heat = 98;
    furnaceState.expansionMods!.furnaceStacks = 4;
    const furnacePushInput = chooseExpansionBotInput(furnaceState, 'ridgebreaker', createExpansionBotState());
    expect(furnacePushInput.throttleTier).toBe(3);
    expect(furnacePushInput.holdFire).toBe(true);

    // 2) #38 Resonance Crater: excludes ashrain; consistently focuses engageable enemy inside active 80-road-unit anchor on eligible ashlance
    expect(applyUpgradeCard(makeBotTestState('ashrain', []), 'ballistics-resonance-crater')).toBe(false);
    const resState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    resState.tick = 100;
    resState.expansionMods!.resonanceAnchorX = TURRET_X + 70;
    resState.expansionMods!.resonanceAnchorY = 380;
    resState.expansionMods!.resonanceAnchorStacks = 2;
    resState.expansionMods!.resonanceAnchorExpireTick = 200;
    resState.ashers = [
      makeAsher({ id: 380, x: TURRET_X - 80, y: 500, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 381, x: TURRET_X + 75, y: 385, vy: 0, hp: 300, maxHp: 300 }),
    ];
    const resInput = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
    expect(resInput.aimX).toBe(TURRET_X + 75);
    expect(resInput.aimY).toBe(385);

    // 3) #57 Slag Mine Stake: flick-shoots armed stake with nearby enemy & records slag_mine_detonate telemetry
    const stakeState = makeBotTestState('ashrain', ['ballistics-slag-mine-stake']);
    stakeState.tick = 100;
    stakeState.ashers = [makeAsher({ id: 570, x: 220, y: 420, vy: 0, hp: 300, maxHp: 300 })];
    stakeState.deployables = [
      { id: 571, kind: 'slag_mine_stake', x: 185, y: 420, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 50, side: 0 },
    ];
    const stakeBot = createExpansionBotState();
    const stakeInput = chooseExpansionBotInput(stakeState, 'ashrain', stakeBot);
    expect(stakeInput.aimX).toBe(185);
    expect(stakeInput.aimY).toBe(420);
    expect(stakeInput.holdFire).toBe(true);
    expect(stakeBot.lastSlagMineShotTick).toBe(100);

    // 4) #44, #38, #57 differentiated turret affinities
    const capPairChoices: readonly UpgradeChoiceView[] = [
      { id: 'ballistics-capacitor-strike', name: '蓄荷五击雷', category: '弹道附加', summary: '五击降落雷', kind: 'rule_card' },
      { id: 'ballistics-gravity-tether', name: '重力迟滞', category: '弹道附加', summary: '命中大幅拖慢灰者推进', kind: 'rule_card' },
    ];
    const ashrainCapState = makeBotTestState('ashrain', []);
    const ridgeCapState = makeBotTestState('ridgebreaker', []);
    let ashrainCapPicks = 0;
    let ridgeCapPicks = 0;
    for (let s = 0; s < 40; s += 1) {
      if (chooseDraftCardIndex(capPairChoices, ashrainCapState, 'ashrain', createRng(4400 + s)) === 0) ashrainCapPicks += 1;
      if (chooseDraftCardIndex(capPairChoices, ridgeCapState, 'ridgebreaker', createRng(4400 + s)) === 0) ridgeCapPicks += 1;
    }
    expect(ashrainCapPicks).toBeGreaterThan(ridgeCapPicks);

    const slagPairChoices: readonly UpgradeChoiceView[] = [
      { id: 'ballistics-slag-mine-stake', name: '震雷地桩', category: '弹道附加', summary: '连射侧埋熔渣地桩', kind: 'rule_card' },
      { id: 'ballistics-gravity-tether', name: '重力迟滞', category: '弹道附加', summary: '命中大幅拖慢灰者推进', kind: 'rule_card' },
    ];
    const ashrainSlagState = makeBotTestState('ashrain', []);
    const mawSlagState = makeBotTestState('mawbore', []);
    let ashrainSlagPicks = 0;
    let mawSlagPicks = 0;
    for (let s = 0; s < 40; s += 1) {
      if (chooseDraftCardIndex(slagPairChoices, ashrainSlagState, 'ashrain', createRng(5700 + s)) === 0) ashrainSlagPicks += 1;
      if (chooseDraftCardIndex(slagPairChoices, mawSlagState, 'mawbore', createRng(5700 + s)) === 0) mawSlagPicks += 1;
    }
    expect(ashrainSlagPicks).toBeGreaterThan(mawSlagPicks);

    // 5) Solo eval verifies active trigger telemetry (> 0) for all 5 Batch 2B cards across eligible turrets
    const b2bSolo = runExpansionBalanceEval({
      mode: 'solo',
      runs: 6,
      maxTides: 5,
      seed: 20261201,
      turret: 'ashlance',
      cardIds: [
        'chassis-furnace-overpressure',
        'ballistics-vacuum-slipstream',
        'ballistics-resonance-crater',
        'ballistics-capacitor-strike',
        'ballistics-slag-mine-stake',
      ],
    }).solo!;
    expect(b2bSolo.cards.length).toBe(5);
    for (const c of b2bSolo.cards) {
      expect(c.runs).toBe(1);
      expect(c.totalTriggerEvents, `${c.cardId} triggers`).toBeGreaterThan(0);
    }
  });

  it('prevents dumb Tier-1 holdFire autopilot from trivially auto-winning T20 with #42+#56+#36 or #37 on cinderlob', () => {
    const runDumbTier1Autopilot = (
      turretId: keyof typeof TURRET_BY_ID,
      cardIds: readonly string[],
      maxTides: number,
      seed: number,
    ): {
      readonly outcome: 'victory' | 'defeat';
      readonly finalTide: number;
      readonly minHp: number;
      readonly maxHp: number;
      readonly finalStateHash: string;
    } => {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
      const state = createSimState(seed, {
        ...opts,
        totalTides: maxTides,
        enableUpgrades: false,
        includeExpansionCards: true,
      });
      for (const cid of cardIds) {
        const minTide = EXPANSION_CARD_BY_ID[cid]?.draftPolicy.minTide ?? 1;
        state.tide = Math.max(5, minTide);
        expect(applyUpgradeCard(state, cid)).toBe(true);
      }
      state.tide = 1;

      let minHp = state.hp;
      const maxTicks = maxTides * 180 * TICK_RATE;
      let ticks = 0;
      while (state.phase !== 'victory' && state.phase !== 'defeat' && ticks < maxTicks) {
        let aimX = TURRET_X;
        let aimY = 420;
        let bestY = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < state.ashers.length; i += 1) {
          const a = state.ashers[i]!;
          if (a.hp > 0 && a.y > bestY) {
            bestY = a.y;
            aimX = a.x;
            aimY = a.y;
          }
        }
        stepSim(state, {
          aimX,
          aimY,
          holdFire: true,
          throttleTier: 1,
        });
        if (state.hp < minHp) {
          minHp = state.hp;
        }
        ticks += 1;
      }

      return {
        outcome: state.phase === 'victory' ? 'victory' : 'defeat',
        finalTide: state.summary?.finalTide ?? state.tide,
        minHp,
        maxHp: state.maxHp,
        finalStateHash: hashSimState(state),
      };
    };

    const cinderComboRunA = runDumbTier1Autopilot(
      'cinderlob',
      ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon', 'ballistics-ember-detonator'],
      20,
      20261201,
    );
    const cinderComboRunB = runDumbTier1Autopilot(
      'cinderlob',
      ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon', 'ballistics-ember-detonator'],
      20,
      20261201,
    );
    expect(cinderComboRunA).toEqual(cinderComboRunB);
    expect(cinderComboRunA.outcome).toBe('defeat');
    expect(cinderComboRunA.finalTide).toBeLessThan(20);
    expect(cinderComboRunA.minHp).toBeLessThan(cinderComboRunA.maxHp);

    const cinderFuelAirT20 = runDumbTier1Autopilot(
      'cinderlob',
      ['ballistics-scorch-fuel-air'],
      20,
      20261201,
    );
    expect(cinderFuelAirT20.outcome).toBe('defeat');
    expect(cinderFuelAirT20.finalTide).toBeLessThan(20);
    expect(cinderFuelAirT20.minHp).toBeLessThan(cinderFuelAirT20.maxHp);

    const cinderFuelAirT9 = runDumbTier1Autopilot(
      'cinderlob',
      ['ballistics-scorch-fuel-air'],
      9,
      20261201,
    );
    expect(cinderFuelAirT9.minHp).toBeLessThan(cinderFuelAirT9.maxHp);

    const ashrainComboT20 = runDumbTier1Autopilot(
      'ashrain',
      ['ballistics-arc-conductor', 'ballistics-arc-pylon-beacon', 'ballistics-ember-detonator'],
      20,
      20261201,
    );
    expect(ashrainComboT20.outcome).toBe('defeat');
    expect(ashrainComboT20.finalTide).toBeLessThan(20);
    expect(ashrainComboT20.minHp).toBeLessThan(ashrainComboT20.maxHp);
  }, 15_000);

  it('validates Batch 3 (#25/#26/#32/#33/#39/#45/#46/#52/#53/#59) draft affinities, BATCH3_SYNERGY_PRESETS, 60Hz bot behaviors, and event telemetry', () => {
    const ALL_WITH_BATCH3 = [
      ...ALL_IMPLEMENTED_UPGRADE_CARDS,
      ...BATCH3A_EXPANSION_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
    ];
    const BATCH3_BY_ID = { ...BATCH3A_CARD_BY_ID, ...BATCH3B_CARD_BY_ID };
    const makeB3State = (
      turretId: keyof typeof TURRET_BY_ID,
      cardIds: readonly string[] = [],
    ): SimState => {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
      const state = createSimState(20261201, {
        ...opts,
        totalTides: 5,
        enableUpgrades: false,
        upgradeCards: ALL_WITH_BATCH3,
      });
      state.ashers = [];
      state.tideState.pendingSpawns = [];
      const savedTide = state.tide;
      for (const cid of cardIds) {
        const minTide = (BATCH3_BY_ID[cid] ?? EXPANSION_CARD_BY_ID[cid])?.draftPolicy.minTide ?? 1;
        state.tide = Math.max(5, minTide);
        expect(applyUpgradeCard(state, cid, ALL_WITH_BATCH3), `${cid} on ${turretId}`).toBe(true);
      }
      state.tide = savedTide;
      return state;
    };

    // 1) BATCH3_SYNERGY_PRESETS: 4 presets, conflict-free, turret-legal, covering all 10 Batch 3 cards
    expect(EXPANSION_SYNERGY_PRESETS.length).toBe(8);
    expect(BATCH3_SYNERGY_PRESETS.length).toBe(4);
    const coveredB3Ids = new Set<string>();
    for (const preset of BATCH3_SYNERGY_PRESETS) {
      expect(preset.cardIds.length).toBeGreaterThanOrEqual(2);
      expect(preset.turrets.length).toBeGreaterThanOrEqual(2);
      for (const cid of preset.cardIds) {
        if (BATCH3_BY_ID[cid] !== undefined) coveredB3Ids.add(cid);
      }
      for (const tid of preset.turrets) {
        const s = makeB3State(tid, preset.cardIds);
        expect(s.appliedUpgrades).toEqual([...preset.cardIds]);
      }
    }
    expect(coveredB3Ids.size).toBe(10);

    // 2) Calibrated chooseDraftCardIndex affinity differentiation across all 10 Batch 3 cards
    const countPicks = (
      cardId: string,
      refId: string,
      state: SimState,
      turretId: keyof typeof TURRET_BY_ID,
      seedBase: number,
    ): number => {
      const choices: readonly UpgradeChoiceView[] = [
        { id: cardId, name: cardId, category: '弹道附加', summary: cardId, kind: 'rule_card' },
        { id: refId, name: refId, category: '生存', summary: refId, kind: 'rule_card' },
      ];
      let picks = 0;
      for (let s = 0; s < 50; s += 1) {
        if (chooseDraftCardIndex(choices, state, turretId, createRng(seedBase + s)) === 0) picks += 1;
      }
      return picks;
    };
    const ref = 'survival-ablative-plates';
    expect(countPicks('chassis-cryo-inversion-core', ref, makeB3State('tidereel'), 'tidereel', 2600)).toBeGreaterThan(
      countPicks('chassis-cryo-inversion-core', ref, makeB3State('ridgebreaker', ['survival-emergency-purge-shield']), 'ridgebreaker', 2600),
    );
    expect(countPicks('chassis-slag-bleed-cooler', ref, makeB3State('ashlance', ['ballistics-ember-detonator']), 'ashlance', 2500)).toBeGreaterThan(
      countPicks('chassis-slag-bleed-cooler', ref, makeB3State('tidereel'), 'tidereel', 2500),
    );
    expect(countPicks('chassis-choke-bore-sabot', ref, makeB3State('mawbore'), 'mawbore', 3200)).toBeGreaterThan(
      countPicks('chassis-choke-bore-sabot', ref, makeB3State('ashrain', ['chassis-shoulder-autocannon']), 'ashrain', 3200),
    );
    expect(countPicks('ballistics-terminal-execution', ref, makeB3State('ridgebreaker', ['ballistics-skewer-rupture']), 'ridgebreaker', 3300)).toBeGreaterThan(
      countPicks('ballistics-terminal-execution', ref, makeB3State('tidereel'), 'tidereel', 3300),
    );
    expect(countPicks('ballistics-cluster-cinderlets', ref, makeB3State('ashrain'), 'ashrain', 3900)).toBeGreaterThan(
      countPicks('ballistics-cluster-cinderlets', ref, makeB3State('ridgebreaker'), 'ridgebreaker', 3900),
    );
    expect(countPicks('ballistics-slag-contagion', ref, makeB3State('cinderlob', ['ballistics-gravity-tether']), 'cinderlob', 4500)).toBeGreaterThan(
      countPicks('ballistics-slag-contagion', ref, makeB3State('ridgebreaker'), 'ridgebreaker', 4500),
    );
    expect(countPicks('ballistics-shred-resonance', ref, makeB3State('ridgebreaker'), 'ridgebreaker', 4600)).toBeGreaterThan(
      countPicks('ballistics-shred-resonance', ref, makeB3State('ashrain'), 'ashrain', 4600),
    );
    expect(countPicks('survival-trench-baffle', 'ballistics-gravity-tether', makeB3State('ridgebreaker'), 'ridgebreaker', 5200)).toBeGreaterThan(
      countPicks('survival-trench-baffle', 'ballistics-gravity-tether', makeB3State('mawbore'), 'mawbore', 5200),
    );
    const lowHpAdren = makeB3State('ashrain', ['survival-redline-adrenaline']);
    lowHpAdren.hp = Math.round(lowHpAdren.maxHp * 0.45);
    expect(countPicks('survival-emergency-bulkhead', 'ballistics-gravity-tether', lowHpAdren, 'ashrain', 5300)).toBeGreaterThan(
      countPicks('survival-emergency-bulkhead', 'ballistics-gravity-tether', makeB3State('tidereel'), 'tidereel', 5300),
    );
    expect(countPicks('survival-weld-drone-bay', 'ballistics-gravity-tether', makeB3State('ashrain'), 'ashrain', 5900)).toBeGreaterThan(
      countPicks('survival-weld-drone-bay', 'ballistics-gravity-tether', makeB3State('ridgebreaker'), 'ridgebreaker', 5900),
    );

    // 3) Real 60Hz chooseExpansionBotInput behavioral assertions for Batch 3 cards
    // #26 Cryo Inversion Core: climbs below 10%, alternates T1/T0 in [10%, 35%] (T1 at 20%, T0 at 32%), cools down > 35%
    const cryoState = makeB3State('ashrain', ['chassis-cryo-inversion-core']);
    cryoState.ashers = [makeAsher({ id: 260, x: TURRET_X, y: 420 })];
    cryoState.turret.heat = 4;
    const cryoCold = chooseExpansionBotInput(cryoState, 'ashrain', createExpansionBotState());
    expect(cryoCold.holdFire).toBe(true);
    expect(cryoCold.throttleTier).toBeGreaterThanOrEqual(1);
    cryoState.turret.heat = 20;
    const cryoMidBand = chooseExpansionBotInput(cryoState, 'ashrain', createExpansionBotState());
    expect(cryoMidBand.holdFire).toBe(true);
    expect(cryoMidBand.throttleTier).toBe(1);
    cryoState.turret.heat = 32;
    const cryoTopBand = chooseExpansionBotInput(cryoState, 'ashrain', createExpansionBotState());
    expect(cryoTopBand.holdFire).toBe(true);
    expect(cryoTopBand.throttleTier).toBe(0);
    cryoState.turret.heat = 44;
    const cryoCool = chooseExpansionBotInput(cryoState, 'ashrain', createExpansionBotState());
    expect(cryoCool.holdFire).toBe(false);
    expect(cryoCool.throttleTier).toBe(0);

    // #25 Slag Bleed Cooler: intentionally ceases fire when hot with packed near-line enemies to deploy heat band
    const bleedState = makeB3State('ashlance', ['chassis-slag-bleed-cooler']);
    bleedState.ashers = [
      makeAsher({ id: 250, x: TURRET_X - 40, y: DEFENSE_LINE_Y - 110, hp: 180, maxHp: 180 }),
      makeAsher({ id: 251, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 120, hp: 180, maxHp: 180 }),
      makeAsher({ id: 252, x: TURRET_X - 15, y: DEFENSE_LINE_Y - 130, hp: 180, maxHp: 180 }),
      makeAsher({ id: 253, x: TURRET_X + 15, y: DEFENSE_LINE_Y - 140, hp: 180, maxHp: 180 }),
    ];
    bleedState.turret.heat = 78;
    const bleedBot = createExpansionBotState();
    const bleedInp = chooseExpansionBotInput(bleedState, 'ashlance', bleedBot);
    expect(bleedInp.holdFire).toBe(false);
    expect(bleedInp.throttleTier).toBe(0);
    expect(bleedBot.slagBleedHoldTicksLeft).toBeGreaterThanOrEqual(17);

    // #32 Choke-Bore Sabot: conservative throttle on mawbore & pierce lineup inside 460u (345px) range
    const chokeState = makeB3State('mawbore', ['chassis-choke-bore-sabot']);
    chokeState.turret.heat = 58;
    chokeState.ashers = [
      makeAsher({ id: 320, x: TURRET_X - 90, y: 550 }),
      makeAsher({ id: 321, x: TURRET_X + 80, y: 520 }),
      makeAsher({ id: 322, x: TURRET_X + 105, y: 440 }),
    ];
    const chokeInp = chooseExpansionBotInput(chokeState, 'mawbore', createExpansionBotState());
    expect(chokeInp.throttleTier).toBeLessThanOrEqual(2);
    expect(chokeInp.aimX).toBeGreaterThan(TURRET_X);

    // #33 Terminal Execution: prefers 3-asher column with killable terminal target
    const termState = makeB3State('tidereel', ['ballistics-terminal-execution']);
    termState.ashers = [
      makeAsher({ id: 330, x: TURRET_X - 100, y: 520, hp: 200, maxHp: 200 }),
      makeAsher({ id: 331, x: TURRET_X + 40, y: 500, hp: 120, maxHp: 120 }),
      makeAsher({ id: 332, x: TURRET_X + 52, y: 400, hp: 120, maxHp: 120 }),
      makeAsher({ id: 333, x: TURRET_X + 64, y: 300, hp: 40, maxHp: 120 }),
    ];
    const termInp = chooseExpansionBotInput(termState, 'tidereel', createExpansionBotState());
    expect(termInp.aimX).toBeGreaterThan(TURRET_X);

    // #39 Cluster Cinderlets: aims into dense 3-asher cluster over slightly closer isolated target
    const clusterState = makeB3State('ashrain', ['ballistics-cluster-cinderlets']);
    clusterState.ashers = [
      makeAsher({ id: 390, x: TURRET_X - 120, y: 500 }),
      makeAsher({ id: 391, x: TURRET_X + 90, y: 440 }),
      makeAsher({ id: 392, x: TURRET_X + 108, y: 430 }),
      makeAsher({ id: 393, x: TURRET_X + 76, y: 452 }),
    ];
    const clusterInp = chooseExpansionBotInput(clusterState, 'ashrain', createExpansionBotState());
    expect(clusterInp.aimX).toBeGreaterThan(TURRET_X);

    // #45 Slag Contagion: prioritizes low-HP status-afflicted carrier near clean neighbors
    const contState = makeB3State('ridgebreaker', ['chassis-quench-discharge', 'ballistics-slag-contagion']);
    contState.ashers = [
      makeAsher({ id: 450, x: TURRET_X - 110, y: 560, hp: 120, maxHp: 120 }),
      makeAsher({ id: 451, x: TURRET_X + 80, y: 410, hp: 24, maxHp: 120, snareTicksLeft: 90 }),
      makeAsher({ id: 452, x: TURRET_X + 120, y: 405, hp: 120, maxHp: 120 }),
      makeAsher({ id: 453, x: TURRET_X + 65, y: 380, hp: 120, maxHp: 120 }),
    ];
    const contInp = chooseExpansionBotInput(contState, 'ridgebreaker', createExpansionBotState());
    expect(contInp.aimX).toBe(TURRET_X + 80);
    expect(contInp.aimY).toBe(410);

    // #46 Shred Resonance: prioritizes shielded/hard target surrounded by neighbors over closer soft enemy
    const shredState = makeB3State('ridgebreaker', ['ballistics-shred-resonance']);
    shredState.ashers = [
      makeAsher({ id: 460, x: TURRET_X - 110, y: 560, hp: 100, maxHp: 100, hardness: 0.1 }),
      makeAsher({ id: 461, x: TURRET_X + 85, y: 420, hp: 160, maxHp: 160, shield: 120, maxShield: 120, hardness: 0.85 }),
      makeAsher({ id: 462, x: TURRET_X + 120, y: 425, hp: 100, maxHp: 100, shield: 0, maxShield: 0, hardness: 0.1 }),
    ];
    const shredInp = chooseExpansionBotInput(shredState, 'ridgebreaker', createExpansionBotState());
    expect(shredInp.aimX).toBe(TURRET_X + 85);
    expect(shredInp.aimY).toBe(420);

    // #52 Trench Baffle: strongly prioritizes backline ranged spitter over non-critical melee threat
    const trenchState = makeB3State('ridgebreaker', ['survival-trench-baffle']);
    trenchState.ashers = [
      makeAsher({ id: 520, x: TURRET_X - 90, y: 690, archetype: 'crawler', hp: 100, maxHp: 100 }),
      makeAsher({ id: 521, x: TURRET_X + 95, y: 240, kind: 'ember-spitter', archetype: 'spitter', stopRange: 660, hp: 30, maxHp: 30 }),
    ];
    const trenchInp = chooseExpansionBotInput(trenchState, 'ridgebreaker', createExpansionBotState());
    expect(trenchInp.aimX).toBe(TURRET_X + 95);
    expect(trenchInp.aimY).toBe(240);

    // #53 Emergency Bulkhead: pushes aggressive throttle (tier 2/3) during active bulkheadInvulnTicksLeft > 0
    const bulkState = makeB3State('ashrain', ['survival-emergency-bulkhead']);
    bulkState.ashers = [makeAsher({ id: 530, x: TURRET_X, y: 460 })];
    bulkState.turret.heat = 74;
    bulkState.expansionMods!.bulkheadInvulnTicksLeft = 90;
    const bulkInp = chooseExpansionBotInput(bulkState, 'ashrain', createExpansionBotState());
    expect(bulkInp.holdFire).toBe(true);
    expect(bulkInp.throttleTier).toBe(3);
    bulkState.turret.heat = 82;
    const bulkHotInp = chooseExpansionBotInput(bulkState, 'ashrain', createExpansionBotState());
    expect(bulkHotInp.holdFire).toBe(true);
    expect(bulkHotInp.throttleTier).toBe(2);

    // #59 Weld Drone Bay: prefers T0 active-fire cadence when barrier/HP needs refill & avoids overheat
    const weldState = makeB3State('ashrain', ['survival-weld-drone-bay']);
    weldState.ashers = [makeAsher({ id: 590, x: TURRET_X, y: 420 })];
    weldState.cardMods.ventBarrierHp = 8;
    weldState.turret.heat = 20;
    const weldCalm = chooseExpansionBotInput(weldState, 'ashrain', createExpansionBotState());
    expect(weldCalm.holdFire).toBe(true);
    expect(weldCalm.throttleTier).toBe(0);
    weldState.turret.heat = 95;
    const weldGuard = chooseExpansionBotInput(weldState, 'ashrain', createExpansionBotState());
    expect(weldGuard.holdFire).toBe(false);
    expect(weldGuard.throttleTier).toBe(0);

    // 4) Telemetry tracking in stepSimWithCardTelemetry for Batch 3 events
    const telCounts = new Map<string, number>();
    const telOwned = new Set<string>([
      'ballistics-slag-contagion',
      'ballistics-shred-resonance',
      'ballistics-cluster-cinderlets',
      'survival-trench-baffle',
      'survival-emergency-bulkhead',
      'survival-weld-drone-bay',
      'chassis-slag-bleed-cooler',
    ]);
    // 4a) slag_contagion + shred_resonance + cinderlet_detonate via live combat shots
    const combatTel = makeB3State('ridgebreaker', [
      'ballistics-shred-resonance',
      'ballistics-slag-contagion',
      'ballistics-cluster-cinderlets',
    ]);
    combatTel.turret.spec = { ...combatTel.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
    combatTel.ashers = [
      makeAsher({ id: 901, x: TURRET_X, y: 440, hp: 30, maxHp: 120, shield: 10, maxShield: 10, hardness: 0.8, snareTicksLeft: 120, vy: 0 }),
      makeAsher({ id: 902, x: TURRET_X + 35, y: 440, hp: 300, maxHp: 300, vy: 0 }),
    ];
    for (let t = 0; t < 65; t += 1) {
      stepSimWithCardTelemetry(combatTel, { aimX: TURRET_X, aimY: 440, holdFire: t === 0, throttleTier: 1 }, telOwned, telCounts);
    }
    expect(telCounts.get('ballistics-slag-contagion') ?? 0).toBeGreaterThan(0);
    expect(telCounts.get('ballistics-shred-resonance') ?? 0).toBeGreaterThan(0);
    expect(telCounts.get('ballistics-cluster-cinderlets') ?? 0).toBeGreaterThan(0);

    // 4b) trench_spike + emergency_bulkhead on lethal melee hit with target inside 160u spike semicircle
    const defTel = makeB3State('ashrain', ['survival-trench-baffle', 'survival-emergency-bulkhead']);
    defTel.hp = 5;
    defTel.ashers = [
      makeAsher({ id: 903, x: TURRET_X, y: DEFENSE_LINE_Y - 1, hp: 200, maxHp: 200, contactDamage: 30, speed: 120, vy: 120 }),
      makeAsher({ id: 905, x: TURRET_X + 35, y: DEFENSE_LINE_Y - 50, hp: 200, maxHp: 200, vy: 0 }),
    ];
    for (let t = 0; t < 10; t += 1) {
      stepSimWithCardTelemetry(defTel, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 0 }, telOwned, telCounts);
    }
    expect(telCounts.get('survival-trench-baffle') ?? 0).toBeGreaterThan(0);
    expect(telCounts.get('survival-emergency-bulkhead') ?? 0).toBe(1);

    // 4c) weld_drone deployable_fire + slag_bleed activation
    const weldTel = makeB3State('ashrain', ['survival-weld-drone-bay', 'chassis-slag-bleed-cooler']);
    weldTel.ashers = [makeAsher({ id: 904, x: TURRET_X, y: 400, hp: 9999, maxHp: 9999, vy: 0 })];
    weldTel.cardMods.ventBarrierHp = 0;
    weldTel.turret.heat = 50;
    weldTel.expansionMods!.weldTimerTicks = 238;
    weldTel.expansionMods!.weldLastFireTick = weldTel.tick;
    for (let t = 0; t < 35; t += 1) {
      stepSimWithCardTelemetry(weldTel, { aimX: TURRET_X, aimY: 400, holdFire: t === 0, throttleTier: 0 }, telOwned, telCounts);
    }
    expect(telCounts.get('survival-weld-drone-bay') ?? 0).toBeGreaterThan(0);
    expect(telCounts.get('chassis-slag-bleed-cooler') ?? 0).toBeGreaterThan(0);
  });

  const ALL_WITH_BATCH3_R2 = [
    ...ALL_IMPLEMENTED_UPGRADE_CARDS,
    ...BATCH3A_EXPANSION_CARDS,
    ...BATCH3B_EXPANSION_CARDS,
  ];
  const BATCH3_BY_ID_R2 = { ...BATCH3A_CARD_BY_ID, ...BATCH3B_CARD_BY_ID };
  const makeB3R2State = (
    turretId: keyof typeof TURRET_BY_ID,
    cardIds: readonly string[] = [],
  ): SimState => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
    const state = createSimState(20261201, {
      ...opts,
      totalTides: 5,
      enableUpgrades: false,
      upgradeCards: ALL_WITH_BATCH3_R2,
    });
    state.ashers = [];
    state.tideState.pendingSpawns = [];
    const savedTide = state.tide;
    for (const cid of cardIds) {
      const minTide = (BATCH3_BY_ID_R2[cid] ?? EXPANSION_CARD_BY_ID[cid])?.draftPolicy.minTide ?? 1;
      state.tide = Math.max(5, minTide);
      expect(applyUpgradeCard(state, cid, ALL_WITH_BATCH3_R2), `${cid} on ${turretId}`).toBe(true);
    }
    state.tide = savedTide;
    return state;
  };

  it('[R2 P1] gates #45 Slag Contagion and #46 Shred Resonance against backline spitters/hexers, near-line threats, and isolated #45 preemption', () => {
    // 1a) #46 Shred Resonance: T10/T20 Boss + backline ember-spitter/scorch-hexer -> aims at spitter, never starved on Boss
    const shredBossSpitterState = makeB3R2State('ridgebreaker', ['ballistics-shred-resonance']);
    shredBossSpitterState.ashers = [
      makeAsher({
        id: 6460,
        isBoss: true,
        archetype: 'armored',
        x: TURRET_X - 60,
        y: 340,
        hp: 2400,
        maxHp: 2400,
        shield: 300,
        maxShield: 300,
        hardness: 0.85,
      }),
      makeAsher({
        id: 6461,
        kind: 'ember-spitter',
        archetype: 'spitter',
        stopRange: 660,
        x: TURRET_X + 100,
        y: 250,
        hp: 30,
        maxHp: 30,
        hardness: 0.1,
      }),
    ];
    const shredSpitterInp = chooseExpansionBotInput(
      shredBossSpitterState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(shredSpitterInp.aimX).toBe(TURRET_X + 100);
    expect(shredSpitterInp.aimY).toBe(250);

    // Also verify scorch-hexer with #46 on T20 Boss
    shredBossSpitterState.ashers[1] = makeAsher({
      id: 6462,
      kind: 'scorch-hexer',
      archetype: 'spitter',
      stopRange: 540,
      x: TURRET_X + 105,
      y: 260,
      hp: 42,
      maxHp: 42,
      hardness: 0.1,
    });
    const shredHexerInp = chooseExpansionBotInput(
      shredBossSpitterState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(shredHexerInp.aimX).toBe(TURRET_X + 105);
    expect(shredHexerInp.aimY).toBe(260);

    // 1b) #45 Slag Contagion: Boss with active status + backline scorch-hexer -> aims at hexer, never starved on Boss
    const contBossSpitterState = makeB3R2State('ridgebreaker', [
      'chassis-quench-discharge',
      'ballistics-slag-contagion',
    ]);
    contBossSpitterState.ashers = [
      makeAsher({
        id: 6450,
        isBoss: true,
        archetype: 'armored',
        x: TURRET_X - 60,
        y: 340,
        hp: 2400,
        maxHp: 2400,
        snareTicksLeft: 120,
      }),
      makeAsher({
        id: 6451,
        kind: 'scorch-hexer',
        archetype: 'spitter',
        stopRange: 540,
        x: TURRET_X + 100,
        y: 260,
        hp: 42,
        maxHp: 42,
      }),
    ];
    const contSpitterInp = chooseExpansionBotInput(
      contBossSpitterState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(contSpitterInp.aimX).toBe(TURRET_X + 100);
    expect(contSpitterInp.aimY).toBe(260);

    // 1c) #45 & #46: imminent near-line threat (y = 620 >= 600) overrides backline contagion/shred targets
    const nearLineShredState = makeB3R2State('ridgebreaker', ['ballistics-shred-resonance']);
    nearLineShredState.ashers = [
      makeAsher({ id: 6463, x: TURRET_X - 90, y: 620, hp: 100, maxHp: 100, hardness: 0.1 }),
      makeAsher({ id: 6464, x: TURRET_X + 90, y: 380, hp: 200, maxHp: 200, shield: 120, maxShield: 120, hardness: 0.85 }),
      makeAsher({ id: 6465, x: TURRET_X + 120, y: 385, hp: 100, maxHp: 100, hardness: 0.1 }),
    ];
    const nearLineShredInp = chooseExpansionBotInput(
      nearLineShredState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(nearLineShredInp.aimX).toBe(TURRET_X - 90);
    expect(nearLineShredInp.aimY).toBe(620);

    const nearLineContState = makeB3R2State('ridgebreaker', [
      'chassis-quench-discharge',
      'ballistics-slag-contagion',
    ]);
    nearLineContState.ashers = [
      makeAsher({ id: 6453, x: TURRET_X - 90, y: 620, hp: 100, maxHp: 100 }),
      makeAsher({ id: 6454, x: TURRET_X + 90, y: 380, hp: 30, maxHp: 120, snareTicksLeft: 90 }),
      makeAsher({ id: 6455, x: TURRET_X + 120, y: 385, hp: 120, maxHp: 120 }),
    ];
    const nearLineContInp = chooseExpansionBotInput(
      nearLineContState,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(nearLineContInp.aimX).toBe(TURRET_X - 90);
    expect(nearLineContInp.aimY).toBe(620);

    // 1d) #45 + #46 co-owned (Preset 2): #46 multi-arc target (nearby > 0) beats isolated #45 target (totalN === 0)
    const preset2State = makeB3R2State('ridgebreaker', [
      'ballistics-shred-resonance',
      'ballistics-slag-contagion',
    ]);
    preset2State.ashers = [
      makeAsher({ id: 6456, x: TURRET_X - 120, y: 440, hp: 80, maxHp: 120, hardness: 0.1, snareTicksLeft: 90 }),
      makeAsher({ id: 6457, x: TURRET_X + 90, y: 400, hp: 200, maxHp: 200, shield: 120, maxShield: 120, hardness: 0.85 }),
      makeAsher({ id: 6458, x: TURRET_X + 125, y: 405, hp: 100, maxHp: 100, hardness: 0.1 }),
    ];
    const preset2Inp = chooseExpansionBotInput(
      preset2State,
      'ridgebreaker',
      createExpansionBotState(),
    );
    expect(preset2Inp.aimX).toBe(TURRET_X + 90);
    expect(preset2Inp.aimY).toBe(400);
  });

  it('[R2 P2] requires full barrier before forcing Tier 0 for #59 Weld Drone Bay hull welding', () => {
    // Exhausted 24/tide barrier grant cap with ventBarrierHp = 20 < 24 and hp < maxHp must NOT force Tier 0
    const weldCapState = makeB3R2State('ashrain', ['survival-weld-drone-bay']);
    weldCapState.ashers = [makeAsher({ id: 6590, x: TURRET_X, y: 420 })];
    weldCapState.hp = Math.round(weldCapState.maxHp * 0.6);
    weldCapState.cardMods.ventBarrierHp = 20;
    weldCapState.expansionMods!.weldBarrierGrantedInTide = 24;
    weldCapState.expansionMods!.weldHullRepairedInTide = 0;
    weldCapState.turret.heat = 20;
    const weldCapInp = chooseExpansionBotInput(
      weldCapState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(weldCapInp.holdFire).toBe(true);
    expect(weldCapInp.throttleTier).toBeGreaterThanOrEqual(1);

    // Positive control: once barrier IS full (24 >= 24) with damaged hull & remaining hull budget, bot DOES use Tier 0
    weldCapState.cardMods.ventBarrierHp = 24;
    const weldFullBarInp = chooseExpansionBotInput(
      weldCapState,
      'ashrain',
      createExpansionBotState(),
    );
    expect(weldFullBarInp.holdFire).toBe(true);
    expect(weldFullBarInp.throttleTier).toBe(0);
  });

  it('[R2 P2] separates #25 Slag Bleed Cooler recoveryTicks from clamped hold duration on slow turrets (cinderlob)', () => {
    const bleedCinderState = makeB3R2State('cinderlob', ['chassis-slag-bleed-cooler']);
    bleedCinderState.ashers = [
      makeAsher({ id: 6250, x: TURRET_X - 40, y: DEFENSE_LINE_Y - 110, hp: 180, maxHp: 180 }),
      makeAsher({ id: 6251, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 120, hp: 180, maxHp: 180 }),
      makeAsher({ id: 6253, x: TURRET_X - 10, y: DEFENSE_LINE_Y - 130, hp: 180, maxHp: 180 }),
      makeAsher({ id: 6254, x: TURRET_X + 10, y: DEFENSE_LINE_Y - 140, hp: 180, maxHp: 180 }),
    ];
    bleedCinderState.turret.heat = 78;
    bleedCinderState.turret.fireCooldown = 0.9;
    const bleedCinderBot = createExpansionBotState();
    const bleedCinderInp = chooseExpansionBotInput(bleedCinderState, 'cinderlob', bleedCinderBot);
    expect(bleedCinderInp.holdFire).toBe(false);
    expect(bleedCinderInp.throttleTier).toBe(0);
    expect(bleedCinderBot.slagBleedHoldTicksLeft).toBeGreaterThanOrEqual(68);
  });

  it('[R2 P2] never stalls #25 Slag Bleed Cooler at 89% heat during a lethal defense-line breach', () => {
    const bleedLethalState = makeB3R2State('cinderlob', ['chassis-slag-bleed-cooler']);
    bleedLethalState.hp = 20;
    bleedLethalState.turret.heat = 89;
    bleedLethalState.ashers = [
      makeAsher({
        id: 6252,
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 15,
        hp: 100,
        maxHp: 100,
        contactDamage: 25,
      }),
    ];
    const bleedLethalInp = chooseExpansionBotInput(
      bleedLethalState,
      'cinderlob',
      createExpansionBotState(),
    );
    expect(bleedLethalInp.holdFire).toBe(true);
  });

  it('[R2 P3] preserves #53+#03 overdrive affinity without self-cancellation and guards #25 cease-fire when #59 weldFireStale is true', () => {
    // 4a) #53 Emergency Bulkhead draft affinity: #03's low tideRepairMultiplier must NOT self-cancel its +0.35 overdrive bonus
    const countBulkheadPicks = (s: SimState): number => {
      const choices: readonly UpgradeChoiceView[] = [
        { id: 'survival-emergency-bulkhead', name: '应急舱壁', category: '生存', summary: '免死锁血', kind: 'rule_card' },
        { id: 'ballistics-gravity-tether', name: '重力迟滞', category: '弹道附加', summary: '减速', kind: 'rule_card' },
      ];
      let picks = 0;
      for (let i = 0; i < 60; i += 1) {
        if (chooseDraftCardIndex(choices, s, 'ashrain', createRng(53000 + i)) === 0) picks += 1;
      }
      return picks;
    };
    const bareBulkState = makeB3R2State('ashrain');
    const adrenModOnlyState = makeB3R2State('ashrain');
    adrenModOnlyState.cardMods.missingHpFireRatePer10Pct = 0.08;
    adrenModOnlyState.cardMods.tideRepairMultiplier = 0.5;
    adrenModOnlyState.cardMods.ventBarrierMax = 0;
    const lowRepairNoAdrenState = makeB3R2State('ashrain');
    lowRepairNoAdrenState.cardMods.missingHpFireRatePer10Pct = 0;
    lowRepairNoAdrenState.cardMods.tideRepairMultiplier = 0.5;
    lowRepairNoAdrenState.cardMods.ventBarrierMax = 0;
    const bareBulkPicks = countBulkheadPicks(bareBulkState);
    expect(countBulkheadPicks(adrenModOnlyState)).toBeGreaterThan(bareBulkPicks);
    expect(countBulkheadPicks(lowRepairNoAdrenState)).toBeLessThan(bareBulkPicks);

    // 4b) #25 + #59: when weldFireStale is true, #25 must NOT start or continue cease-fire (preserve #59's 2.8s active-fire window)
    const bleedWeldState = makeB3R2State('ashrain', [
      'chassis-slag-bleed-cooler',
      'survival-weld-drone-bay',
    ]);
    bleedWeldState.tick = 200;
    bleedWeldState.expansionMods!.weldLastFireTick = 50; // 150 ticks >= 168 - 36 -> weldFireStale === true
    bleedWeldState.turret.heat = 75;
    bleedWeldState.ashers = [
      makeAsher({ id: 6259, x: TURRET_X - 30, y: DEFENSE_LINE_Y - 110, hp: 180, maxHp: 180 }),
      makeAsher({ id: 6260, x: TURRET_X + 30, y: DEFENSE_LINE_Y - 120, hp: 180, maxHp: 180 }),
      makeAsher({ id: 6261, x: TURRET_X, y: DEFENSE_LINE_Y - 130, hp: 180, maxHp: 180 }),
    ];
    const bleedWeldStartBot = createExpansionBotState();
    const bleedWeldStartInp = chooseExpansionBotInput(bleedWeldState, 'ashrain', bleedWeldStartBot);
    expect(bleedWeldStartInp.holdFire).toBe(true);
    expect(bleedWeldStartBot.slagBleedHoldTicksLeft).toBe(0);

    const bleedWeldHoldBot = createExpansionBotState();
    bleedWeldHoldBot.slagBleedHoldTicksLeft = 20;
    const bleedWeldHoldInp = chooseExpansionBotInput(bleedWeldState, 'ashrain', bleedWeldHoldBot);
    expect(bleedWeldHoldInp.holdFire).toBe(true);
    expect(bleedWeldHoldBot.slagBleedHoldTicksLeft).toBe(0);
  });

  it('[R85-D2 · P1] counts #33 Terminal Execution telemetry only on true terminal-pierce hits (excluding base/sniper/ricochet/counter-salvo crits)', () => {
    const owned = new Set<string>(['ballistics-terminal-execution']);
    const countCrits = (s: SimState, steps: number, aimY: number, fireAll: boolean): { readonly crits: number; readonly triggers: number } => {
      const counts = new Map<string, number>();
      let crits = 0;
      for (let t = 0; t < steps; t += 1) {
        for (const ev of stepSimWithCardTelemetry(s, { aimX: TURRET_X, aimY, holdFire: fireAll || t === 0, throttleTier: 0 }, owned, counts)) {
          if (ev.type === 'hit' && ev.isCrit) crits += 1;
        }
      }
      return { crits, triggers: counts.get('ballistics-terminal-execution') ?? 0 };
    };
    const mkCritTurret = (tid: keyof typeof TURRET_BY_ID, cards: readonly string[]) => {
      const st = makeB3R2State(tid, cards);
      st.turret.spec = { ...st.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
      return st;
    };
    // 1) Non-terminal 50% base + #12 sniper-horizon crits -> 0 triggers
    const nonTerm = mkCritTurret('ridgebreaker', ['ballistics-terminal-execution', 'ballistics-sniper-horizon']);
    nonTerm.ashers = [makeAsher({ id: 8501, x: TURRET_X, y: 260, hp: 9999, maxHp: 9999, vy: 0 }), makeAsher({ id: 8502, x: TURRET_X, y: 200, hp: 9999, maxHp: 9999, vy: 0 })];
    const r1 = countCrits(nonTerm, 180, 260, true);
    expect(r1.crits).toBeGreaterThan(0);
    expect(r1.triggers).toBe(0);
    // 2) #15 Counter-Salvo & #05 Ricochet crits -> 0 triggers
    const secCrit = mkCritTurret('ridgebreaker', ['ballistics-terminal-execution', 'survival-reactive-counterbarrage', 'ballistics-ricochet-edge']);
    secCrit.ashers = [
      makeAsher({ id: 8503, x: TURRET_X, y: DEFENSE_LINE_Y - 1, hp: 9999, maxHp: 9999, contactDamage: 5, speed: 120, vy: 120 }),
      makeAsher({ id: 8504, x: TURRET_X + 75, y: 460, hp: 9999, maxHp: 9999, vy: 0 }),
      makeAsher({ id: 8505, x: TURRET_X, y: 460, hp: 9999, maxHp: 9999, vy: 0 }),
    ];
    const r2 = countCrits(secCrit, 120, 460, false);
    expect(r2.crits).toBeGreaterThan(0);
    expect(r2.triggers).toBe(0);
    // 3) True terminal hits (piercedCount=4 kill refund +2 -> piercedCount=6 2nd terminal) -> EXACTLY 2
    const termCol = mkCritTurret('ridgebreaker', ['ballistics-terminal-execution']);
    termCol.ashers = [580, 530, 480, 430, 380, 330, 280].map((y, idx) =>
      makeAsher({ id: 8510 + idx, x: TURRET_X, y, hp: idx === 4 ? 40 : 9999, maxHp: 9999, vy: 0 }),
    );
    expect(countCrits(termCol, 45, 280, false).triggers).toBe(2);
    // 4) #22 Redline Governor (+1 pierce in redline) shifts ashlance terminal depth 4 -> 5
    const govTerm = mkCritTurret('ashlance', ['chassis-redline-governor', 'ballistics-terminal-execution']);
    govTerm.turret.heat = 76;
    govTerm.ashers = [600, 550, 500, 450, 400, 350].map((y, idx) =>
      makeAsher({ id: 8520 + idx, x: TURRET_X, y, hp: 9999, maxHp: 9999, vy: 0 }),
    );
    expect(countCrits(govTerm, 40, 350, false).triggers).toBe(1);
  });

  it('[R85-D3 · P1] gates #45 solo eval to status-source turrets, enforces staged deferred pool, and retries out-of-order prerequisites', () => {
    const slagSolo = runSoloEval({ runsPerTurret: 1, maxTides: 3, baseSeed: 20261201, turretFilter: 'all', cardIds: ['ballistics-slag-contagion'] });
    expect(slagSolo.cards[0]!.eligibleTurrets).toEqual(['cinderlob']);
    expect(slagSolo.cards[0]!.runs).toBe(1);
    const runDef = (tid: keyof typeof TURRET_BY_ID, maxTides: number, startingCardIds: readonly string[]) =>
      executeSimRun({ turretDef: TURRET_BY_ID[tid], seed: 20261201, maxTides, enableUpgrades: false, includeExpansionCards: true, startingCardIds, deferMinTide: true });
    expect(() => runDef('ashlance', 3, ['chassis-slag-bleed-cooler', 'chassis-redline-governor'])).toThrow(/chassis-redline-governor/);
    const outOfOrder = runDef('ridgebreaker', 5, ['ballistics-slag-contagion', 'ballistics-shred-resonance']);
    expect(outOfOrder.finalTide).toBe(5);
    expect(outOfOrder.cardEventCounts.get('ballistics-shred-resonance') ?? 0).toBeGreaterThan(0);
    expect(() => runDef('ridgebreaker', 3, ['ballistics-slag-contagion', 'survival-emergency-bulkhead'])).toThrow(/ballistics-slag-contagion/);
  }, 15_000);

  it('[R85-D4 · P1] bounds #45/#46/#39 target selection to O(N) (<= 32 sample budget) with zero per-call result allocations at N=200', () => {
    const countReads = (state: SimState, tid: keyof typeof TURRET_BY_ID): number => {
      let reads = 0;
      const raw = state.ashers;
      state.ashers = new Proxy(raw, {
        get(t, p, r) {
          if (typeof p === 'string' && p !== 'length' && /^\d+$/.test(p)) reads += 1;
          return Reflect.get(t, p, r);
        },
      });
      chooseExpansionBotInput(state, tid, createExpansionBotState());
      state.ashers = raw;
      return reads;
    };
    const mk200 = (idBase: number, extra: Partial<Asher>) =>
      Array.from({ length: 200 }, (_, i) =>
        makeAsher({ id: idBase + i, x: ROAD_LEFT + 30 + ((i * 23) % Math.max(40, ROAD_RIGHT - ROAD_LEFT - 60)), y: 240 + (i % 20) * 14, ...extra }),
      );
    const cont200 = makeB3R2State('ridgebreaker', ['chassis-quench-discharge', 'ballistics-slag-contagion']);
    cont200.ashers = mk200(8600, { snareTicksLeft: 120 });
    expect(countReads(cont200, 'ridgebreaker')).toBeLessThanOrEqual(10_000);
    const shred200 = makeB3R2State('ridgebreaker', ['ballistics-shred-resonance']);
    shred200.ashers = mk200(8800, { hp: 160, maxHp: 160, hardness: 0.75 });
    expect(countReads(shred200, 'ridgebreaker')).toBeLessThanOrEqual(10_000);
    const clust200 = makeB3R2State('ashrain', ['ballistics-cluster-cinderlets']);
    clust200.ashers = mk200(9000, { hp: 100, maxHp: 100 });
    expect(countReads(clust200, 'ashrain')).toBeLessThanOrEqual(10_000);
    const loneCont = makeB3R2State('ridgebreaker', ['chassis-quench-discharge', 'ballistics-slag-contagion']);
    loneCont.ashers = Array.from({ length: 200 }, (_, i) =>
      makeAsher({ id: 9200 + i, x: i >= 197 ? TURRET_X + 90 + (i - 197) * 12 : TURRET_X - 110, y: i >= 197 ? 360 : 480, hp: i === 199 ? 25 : 120, snareTicksLeft: i === 199 ? 120 : 0 }),
    );
    const loneInp = chooseExpansionBotInput(loneCont, 'ridgebreaker', createExpansionBotState());
    expect(loneInp.aimX).toBe(TURRET_X + 114);
    expect(loneInp.aimY).toBe(360);
    const simSrc = readFileSync(resolve(process.cwd(), 'tools/balance/cards-expansion-sim.ts'), 'utf8');
    expect(simSrc.match(/function findSlagContagionTarget[\s\S]*?\n\}/)![0]).not.toMatch(/return\s*\{\s*target:/);
    expect(simSrc.match(/function findShredResonanceTarget[\s\S]*?\n\}/)![0]).not.toMatch(/return\s*\{\s*target:/);
  });

  it('[R85-D5 · P2] removes dead #25 draft-affinity branch checking mutually conflicting #26', () => {
    const choices: readonly UpgradeChoiceView[] = [
      { id: 'chassis-slag-bleed-cooler', name: '沥渣导热管', category: '底盘', summary: '灼带', kind: 'rule_card' },
      { id: 'survival-ablative-plates', name: '剥蚀护板', category: '生存', summary: '护板', kind: 'rule_card' },
    ];
    const countPicks = (s: SimState): number => {
      let picks = 0;
      for (let i = 0; i < 80; i += 1) if (chooseDraftCardIndex(choices, s, 'ashlance', createRng(85500 + i)) === 0) picks += 1;
      return picks;
    };
    const baseState = makeB3R2State('ashlance');
    const cryoFlagState = makeB3R2State('ashlance');
    cryoFlagState.expansionMods = { ...(cryoFlagState.expansionMods ?? {}), hasCryoInversion: true } as SimState['expansionMods'];
    expect(countPicks(cryoFlagState)).toBe(countPicks(baseState));
  });

  it('[R85-D6 · P2] prevents #25 stop-fire reentry deadlock and aborts on CRITICAL_BREACH_Y multi-breach (with >=90% overheat guard)', () => {
    const s = makeB3R2State('ashlance', ['chassis-slag-bleed-cooler']);
    s.ashers = [
      makeAsher({ id: 8701, x: TURRET_X - 40, y: DEFENSE_LINE_Y - 110, hp: 200, maxHp: 200 }),
      makeAsher({ id: 8702, x: TURRET_X + 40, y: DEFENSE_LINE_Y - 120, hp: 200, maxHp: 200 }),
      makeAsher({ id: 8703, x: TURRET_X - 10, y: DEFENSE_LINE_Y - 130, hp: 200, maxHp: 200 }),
      makeAsher({ id: 8704, x: TURRET_X + 10, y: DEFENSE_LINE_Y - 140, hp: 200, maxHp: 200 }),
    ];
    s.turret.heat = 78;
    const bot = createExpansionBotState();
    expect(chooseExpansionBotInput(s, 'ashlance', bot).holdFire).toBe(false);
    const holdRem = bot.slagBleedHoldTicksLeft;
    expect(holdRem).toBeGreaterThanOrEqual(17);
    for (let t = 0; t < holdRem; t += 1) {
      s.tick += 1; s.turret.heat = 78;
      expect(chooseExpansionBotInput(s, 'ashlance', bot).holdFire).toBe(false);
    }
    let resumedFire = 0;
    for (let t = 0; t < 24; t += 1) {
      s.tick += 1; s.turret.heat = 78;
      if (chooseExpansionBotInput(s, 'ashlance', bot).holdFire) resumedFire += 1;
    }
    expect(resumedFire).toBe(24);
    s.phase = 'intermission'; chooseExpansionBotInput(s, 'ashlance', bot);
    s.phase = 'combat'; s.tick += 1; s.turret.heat = 78;
    expect(chooseExpansionBotInput(s, 'ashlance', bot).holdFire).toBe(false);

    const mb = makeB3R2State('ashlance', ['chassis-slag-bleed-cooler']);
    mb.hp = 100; mb.turret.heat = 58;
    mb.ashers = [
      makeAsher({ id: 8710, x: TURRET_X - 30, y: 745, contactDamage: 12 }),
      makeAsher({ id: 8711, x: TURRET_X, y: 748, contactDamage: 12 }),
      makeAsher({ id: 8712, x: TURRET_X + 30, y: 742, contactDamage: 12 }),
    ];
    const mbBot = createExpansionBotState();
    mbBot.slagBleedHoldTicksLeft = 25;
    expect(chooseExpansionBotInput(mb, 'ashlance', mbBot).holdFire).toBe(true);
    expect(mbBot.slagBleedHoldTicksLeft).toBe(0);
    mb.turret.heat = 95;
    expect(chooseExpansionBotInput(mb, 'ashlance', createExpansionBotState()).holdFire).toBe(false);
  });

  it('[R85-D3 · P1 · R2] throws immediately on unreachable unready status cards and conflicting/duplicate ready deferred cards, and guards post-loop unapplied deferred cards', () => {
    const runDef = (tid: keyof typeof TURRET_BY_ID, maxTides: number, startingCardIds: readonly string[], seed = 20261201) =>
      executeSimRun({
        turretDef: TURRET_BY_ID[tid],
        seed,
        maxTides,
        enableUpgrades: false,
        includeExpansionCards: true,
        startingCardIds,
        deferMinTide: true,
      });

    // 1) Unreachable unready status card (#46 minTide=5 > maxTides=4) MUST NOT silently drop #45
    expect(() =>
      runDef('ridgebreaker', 4, ['ballistics-slag-contagion', 'ballistics-shred-resonance']),
    ).toThrow(/Failed to apply deferred card "ballistics-slag-contagion" on turret "ridgebreaker" at tide [23]/);

    // 2) Conflicting ready deferred card alongside an unrelated unready status card (#46 minTide=5) throws immediately at tide 2->3
    expect(() =>
      runDef('ashlance', 5, ['chassis-slag-bleed-cooler', 'chassis-redline-governor', 'ballistics-shred-resonance']),
    ).toThrow(/Failed to apply deferred card "chassis-redline-governor" on turret "ashlance" at tide 2/);

    // 3) Duplicate ready deferred card (violates maxStacks=1 against ownedSet) alongside an unrelated unready status card throws immediately at tide 2->3
    expect(() =>
      runDef('cinderlob', 5, ['ballistics-slag-contagion', 'ballistics-slag-contagion', 'ballistics-shred-resonance']),
    ).toThrow(/Failed to apply deferred card "ballistics-slag-contagion" on turret "cinderlob" at tide 2/);

    // 4) Duplicate ready deferred card on non-native status turret throws once unblocked & 1st copy enters ownedSet
    expect(() =>
      runDef('ridgebreaker', 5, ['ballistics-slag-contagion', 'ballistics-slag-contagion', 'ballistics-shred-resonance']),
    ).toThrow(/Failed to apply deferred card "ballistics-slag-contagion" on turret "ridgebreaker"/);

    // 5) [R3 P1] Legitimate early defeat at tide 3-4 while #45 waits on reachable #46 (minTide=5 <= maxTides=6) returns defeat cleanly without false throw
    const weakRidgebreaker = {
      ...TURRET_BY_ID.ridgebreaker,
      stats: { ...TURRET_BY_ID.ridgebreaker.stats, damage: TURRET_BY_ID.ridgebreaker.stats.damage * 0.16 },
      hull: { ...TURRET_BY_ID.ridgebreaker.hull, maxHp: 20, tideClearRepair: 0 },
    };
    const earlyDefeat = executeSimRun({
      turretDef: weakRidgebreaker,
      seed: 20261201,
      maxTides: 6,
      enableUpgrades: false,
      includeExpansionCards: true,
      startingCardIds: ['ballistics-slag-contagion', 'ballistics-shred-resonance'],
      deferMinTide: true,
    });
    expect(earlyDefeat.outcome).toBe('defeat');
    expect(earlyDefeat.finalTide).toBe(3);
  }, 15_000);

  it('[R85-D2 · P2 · R2] wall-bounce tick does not pollute same-tick non-terminal crits while next-tick post-bounce terminal crits still count', () => {
    const owned = new Set<string>(['ballistics-terminal-execution', 'ballistics-guardrail-bankshot']);
    const st = makeB3R2State('ridgebreaker', ['ballistics-terminal-execution', 'ballistics-guardrail-bankshot']);
    const counts = new Map<string, number>();

    // Proj A bounces off left guardrail on tick 0 (pre-bounce piercedCount=3, pierceLeft=1 -> post-bounce piercedCount=0, pierceLeft=2)
    // Proj B lands a NON-terminal crit on tick 0 at piercedCount=2 (pierceLeft=2 -> terminal depth is 4, NOT 2)
    st.projectiles = [
      {
        id: 9501,
        weaponId: st.turret.spec.id,
        x: ROAD_LEFT + 3,
        y: 500,
        prevX: ROAD_LEFT + 3,
        prevY: 500,
        vx: -600,
        vy: -300,
        radius: 6,
        damage: 50,
        baseDamage: 50,
        isCrit: false,
        pierceLeft: 1,
        piercedCount: 3,
        bouncesLeft: 0,
        bouncedCount: 0,
        wallBouncesLeft: 1,
        hitIds: [],
        lifeTicks: 120,
      },
      {
        id: 9502,
        weaponId: st.turret.spec.id,
        x: ROAD_RIGHT - 40,
        y: 360,
        prevX: ROAD_RIGHT - 40,
        prevY: 360,
        vx: 0,
        vy: -600,
        radius: 6,
        damage: 50,
        baseDamage: 50,
        isCrit: true,
        pierceLeft: 2,
        piercedCount: 2,
        bouncesLeft: 0,
        bouncedCount: 0,
        wallBouncesLeft: 0,
        hitIds: [],
        lifeTicks: 120,
      },
    ];
    st.ashers = [
      // Target for Proj B's same-tick non-terminal crit
      makeAsher({ id: 9600, x: ROAD_RIGHT - 40, y: 355, hp: 9999, maxHp: 9999, vy: 0 }),
      // 3 targets along Proj A's post-bounce trajectory (+10, -5 per tick from (ROAD_LEFT+0.5, 498.5))
      makeAsher({ id: 9601, x: ROAD_LEFT + 25, y: 486, hp: 9999, maxHp: 9999, vy: 0 }),
      makeAsher({ id: 9602, x: ROAD_LEFT + 55, y: 471, hp: 9999, maxHp: 9999, vy: 0 }),
      makeAsher({ id: 9603, x: ROAD_LEFT + 85, y: 456, hp: 9999, maxHp: 9999, vy: 0 }),
    ];

    // Tick 0: wall bounce + Proj B non-terminal crit happen on same tick -> MUST NOT pollute #33 count
    const ev0 = stepSimWithCardTelemetry(st, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 0 }, owned, counts);
    expect(ev0.some((e) => e.type === 'guardrail_bounce')).toBe(true);
    expect(ev0.some((e) => e.type === 'hit' && e.isCrit && e.piercedCount === 2)).toBe(true);
    expect(counts.get('ballistics-guardrail-bankshot')).toBe(1);
    expect(counts.get('ballistics-terminal-execution') ?? 0).toBe(0);

    // Ticks 1..15: Proj A flies post-bounce through 3 ashers; 3rd hit (piercedCount=2, pierceLeft=0) IS terminal & counts!
    for (let t = 0; t < 15; t += 1) {
      stepSimWithCardTelemetry(st, { aimX: TURRET_X, aimY: 260, holdFire: false, throttleTier: 0 }, owned, counts);
    }
    expect(counts.get('ballistics-terminal-execution')).toBe(1);
  });

  it('[R85-D6 · P2 · R2] decays slagVentCooldownTicks strictly 1/tick on all combat ticks including !hasTarget, #36 hold, and #16 vent hold', () => {
    // 1) !hasTarget early return
    const noTargetState = makeB3R2State('ashlance', ['chassis-slag-bleed-cooler']);
    noTargetState.ashers = [];
    const noTargetBot = createExpansionBotState();
    noTargetBot.slagVentCooldownTicks = 10;
    const inpNoTarget = chooseExpansionBotInput(noTargetState, 'ashlance', noTargetBot);
    expect(inpNoTarget.holdFire).toBe(false);
    expect(noTargetBot.slagVentCooldownTicks).toBe(9);

    // 2) #36 Ember Detonator early-return hold tick
    const emberState = makeB3R2State('ashlance', ['chassis-slag-bleed-cooler', 'ballistics-ember-detonator']);
    emberState.ashers = [makeAsher({ id: 9701, x: TURRET_X, y: 420, hp: 500, maxHp: 500, emberChargeCount: 8 })];
    emberState.expansionMods = { ...(emberState.expansionMods ?? {}), globalEmberChargeCount: 8 } as SimState['expansionMods'];
    const emberBot = createExpansionBotState();
    emberBot.slagVentCooldownTicks = 10;
    const inpEmber = chooseExpansionBotInput(emberState, 'ashlance', emberBot);
    expect(inpEmber.holdFire).toBe(false);
    expect(emberBot.slagVentCooldownTicks).toBe(9);
    // Subsequent tick while emberDetonateHoldTicksLeft > 0 ALSO decays slagVentCooldownTicks
    emberState.tick += 1;
    const inpEmber2 = chooseExpansionBotInput(emberState, 'ashlance', emberBot);
    expect(inpEmber2.holdFire).toBe(false);
    expect(emberBot.slagVentCooldownTicks).toBe(8);

    // 3) #16 Emergency Purge Shield early-return vent hold tick
    const ventState = makeB3R2State('ashlance', ['survival-emergency-purge-shield']);
    ventState.ashers = [makeAsher({ id: 9702, x: TURRET_X, y: 420, hp: 500, maxHp: 500 })];
    ventState.turret.heat = 60;
    ventState.cardMods.ventBarrierArmed = true;
    ventState.cardMods.ventBarrierHp = 0;
    const ventBot = createExpansionBotState();
    ventBot.ventBarrierHoldActive = true;
    ventBot.slagVentCooldownTicks = 10;
    const inpVent = chooseExpansionBotInput(ventState, 'ashlance', ventBot);
    expect(inpVent.holdFire).toBe(false);
    expect(ventBot.slagVentCooldownTicks).toBe(9);
  });

  it('passes static compliance audit on tools/balance/cards-expansion-sim.ts (zero Math.random, Date.now, performance.now, any, enum, namespace, or forbidden lore terms)', () => {
    const filePath = resolve(process.cwd(), 'tools/balance/cards-expansion-sim.ts');
    const source = readFileSync(filePath, 'utf8');

    expect(/\bMath\s*\.\s*random\b/.test(source)).toBe(false);
    expect(/\bDate\s*\.\s*now\b/.test(source)).toBe(false);
    expect(/\bperformance\s*\.\s*now\b/.test(source)).toBe(false);
    expect(/\benum\b/.test(source)).toBe(false);
    expect(/\bnamespace\b/.test(source)).toBe(false);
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
