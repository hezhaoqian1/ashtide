import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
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
  BATCH4_EXPANSION_CARDS,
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
    expect(draft.cards.length).toBe(30);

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
    expect(EXPANSION_SYNERGY_PRESETS.length).toBe(12);
    expect(BATCH1_SYNERGY_PRESETS).toEqual(EXPANSION_SYNERGY_PRESETS);
    expect(synergy.presets.length).toBe(12);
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
  }, 20_000);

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
      runs: 6,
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
    expect(skewerPresets.length).toBe(4);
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
    // enters 42-tick quenchRecoveryTicks (0.55x lock) without T0->T3 flicker exploit,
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
      expect(quenchConeEv.ventedHeat).toBeCloseTo((68 - 45) * 0.72, 4);
    }
    expect(quenchCounts.get('chassis-quench-discharge')).toBe(1);
    expect(quenchState.turret.heat).toBeLessThan(55);
    expect(quenchState.expansionMods!.quenchCooldownTicks).toBeGreaterThan(0);
    expect(quenchState.expansionMods!.quenchRecoveryTicks).toBe(42);

    // While quenchRecoveryTicks > 0 (all tiers locked to 0.55x fire rate), bot stays in Tier 0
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
    expect(allSoloA.solo!.cards.length).toBe(30);
    expect(allSoloA.solo!.cards.map((c) => c.cardId)).toEqual(
      EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id),
    );
  }, 15_000);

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
    const ALL_WITH_BATCH3 = ALL_IMPLEMENTED_UPGRADE_CARDS;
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

    // 1) BATCH3_SYNERGY_PRESETS: 4 presets, conflict-free, turret-legal, covering all 10 Batch 3 cards (promoted into 12 official presets)
    expect(EXPANSION_SYNERGY_PRESETS.length).toBe(12);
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

  const ALL_WITH_BATCH3_R2 = ALL_IMPLEMENTED_UPGRADE_CARDS;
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
    // 3) True terminal hits (#436 Q10P maxStartingPierceLeft=2: piercedCount=2 kill refund +2 -> piercedCount=4 2nd terminal) -> EXACTLY 2
    const termCol = mkCritTurret('ridgebreaker', ['ballistics-terminal-execution']);
    termCol.ashers = [580, 530, 480, 430, 380, 330, 280].map((y, idx) =>
      makeAsher({ id: 8510 + idx, x: TURRET_X, y, hp: idx === 2 ? 40 : 9999, maxHp: 9999, vy: 0 }),
    );
    expect(countCrits(termCol, 45, 280, false).triggers).toBe(2);
    // 4) #22 Redline Governor (+1 pierce in redline) shifts ashlance Q10P terminal depth 2 -> 3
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

  it('guards #38/#24/#30/#44/#31/#56/#57 aim overrides against y=630 threats, spitters, sprinters, and Boss tether escorts while preserving safe-state targeting', () => {
    const makeNearLine = (id: number): Asher =>
      makeAsher({ id, archetype: 'armored', x: TURRET_X - 70, y: 630, vy: 0, hp: 400, maxHp: 400 });
    const makeSpitter = (id: number): Asher =>
      makeAsher({
        id,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X - 80,
        y: 340,
        vy: 0,
        hp: 80,
        maxHp: 80,
      });
    const makeSprinter = (id: number, kind: 'cinder-dart' | 'flare-skitter' = 'flare-skitter'): Asher =>
      makeAsher({
        id,
        kind,
        archetype: 'sprinter',
        x: TURRET_X - 65,
        y: 520,
        vy: 0,
        hp: 60,
        maxHp: 60,
      });

    // 1) #38 Resonance Crater: focuses anchor when safe; never overrides y=630, spitter, sprinter, or Boss tether/lunge
    const resState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    resState.tick = 100;
    resState.expansionMods!.resonanceAnchorX = TURRET_X + 80;
    resState.expansionMods!.resonanceAnchorY = 380;
    resState.expansionMods!.resonanceAnchorStacks = 2;
    resState.expansionMods!.resonanceAnchorExpireTick = 200;
    const resAnchorTarget = makeAsher({ id: 9001, x: TURRET_X + 80, y: 380, vy: 0, hp: 300, maxHp: 300 });

    resState.ashers = [makeAsher({ id: 9002, x: TURRET_X - 70, y: 500, vy: 0 }), resAnchorTarget];
    const resSafe = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
    expect(resSafe.aimX).toBe(resAnchorTarget.x);
    expect(resSafe.aimY).toBe(resAnchorTarget.y);

    const resNear = makeNearLine(9003);
    resState.ashers = [resNear, resAnchorTarget];
    const resNearInput = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
    expect(resNearInput.aimX).toBe(resNear.x);
    expect(resNearInput.aimY).toBe(resNear.y);

    const resSpitter = makeSpitter(9004);
    resState.ashers = [resSpitter, resAnchorTarget];
    const resSpitterInput = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
    expect(resSpitterInput.aimX).toBe(resSpitter.x);
    expect(resSpitterInput.aimY).toBe(resSpitter.y);

    const resSprinter = makeSprinter(9005, 'flare-skitter');
    resState.ashers = [resSprinter, resAnchorTarget];
    const resSprinterInput = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
    expect(resSprinterInput.aimX).toBe(resSprinter.x);
    expect(resSprinterInput.aimY).toBe(resSprinter.y);

    const resBoss = makeAsher({
      id: 9006,
      isBoss: true,
      activeTetherCount: 1,
      x: TURRET_X,
      y: 300,
      vy: 0,
      hp: 2000,
      maxHp: 2000,
    });
    const resEscort = makeAsher({
      id: 9007,
      summonerBossId: resBoss.id,
      x: TURRET_X - 55,
      y: 430,
      vy: 0,
      hp: 160,
      maxHp: 160,
    });
    resState.ashers = [resBoss, resEscort, resAnchorTarget];
    const resTetherInput = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
    expect(resTetherInput.aimX).toBe(resEscort.x);
    expect(resTetherInput.aimY).toBe(resEscort.y);

    // 2) #24 Furnace Overpressure: focuses dense cluster when safe; never overrides y=630, spitter, or sprinter
    const furnaceState = makeBotTestState('ashlance', ['chassis-furnace-overpressure']);
    furnaceState.expansionMods!.furnaceOverpressureArmed = true;
    const furnaceCluster = [
      makeAsher({ id: 9010, x: TURRET_X + 85, y: 380, vy: 0, hp: 200, maxHp: 200 }),
      makeAsher({ id: 9011, x: TURRET_X + 95, y: 390, vy: 0, hp: 200, maxHp: 200 }),
      makeAsher({ id: 9012, x: TURRET_X + 75, y: 395, vy: 0, hp: 200, maxHp: 200 }),
    ];

    furnaceState.ashers = [makeAsher({ id: 9013, x: TURRET_X - 70, y: 520, vy: 0 }), ...furnaceCluster];
    const furnaceSafe = chooseExpansionBotInput(furnaceState, 'ashlance', createExpansionBotState());
    expect(furnaceSafe.aimX).toBeGreaterThanOrEqual(TURRET_X + 75);
    expect(furnaceSafe.aimY).toBeLessThanOrEqual(395);

    const furnaceNear = makeNearLine(9014);
    furnaceState.ashers = [furnaceNear, ...furnaceCluster];
    const furnaceNearInput = chooseExpansionBotInput(furnaceState, 'ashlance', createExpansionBotState());
    expect(furnaceNearInput.aimX).toBe(furnaceNear.x);
    expect(furnaceNearInput.aimY).toBe(furnaceNear.y);

    const furnaceSpitter = makeSpitter(9015);
    furnaceState.ashers = [furnaceSpitter, ...furnaceCluster];
    const furnaceSpitterInput = chooseExpansionBotInput(furnaceState, 'ashlance', createExpansionBotState());
    expect(furnaceSpitterInput.aimX).toBe(furnaceSpitter.x);
    expect(furnaceSpitterInput.aimY).toBe(furnaceSpitter.y);

    const furnaceSprinter = makeSprinter(9016, 'cinder-dart');
    furnaceState.ashers = [furnaceSprinter, ...furnaceCluster];
    const furnaceSprinterInput = chooseExpansionBotInput(furnaceState, 'ashlance', createExpansionBotState());
    expect(furnaceSprinterInput.aimX).toBe(furnaceSprinter.x);
    expect(furnaceSprinterInput.aimY).toBe(furnaceSprinter.y);

    // 3) #30 Vacuum Slipstream: shoots stacked vacuum lane when safe; yields to y=630 near-line threat
    const vacuumState = makeBotTestState('ashlance', ['ballistics-vacuum-slipstream']);
    vacuumState.tick = 100;
    vacuumState.vacuumLanes = [
      {
        id: 1,
        x0: TURRET_X + 80,
        y0: 460,
        x1: TURRET_X + 80,
        y1: 260,
        halfWidthPx: 36,
        remainingTicks: 90,
        maxTicks: 108,
        createdAtTick: 82,
      },
    ];
    const vacuumCluster = [
      makeAsher({ id: 9020, x: TURRET_X + 80, y: 350, vy: 0 }),
      makeAsher({ id: 9021, x: TURRET_X + 80, y: 385, vy: 0 }),
      makeAsher({ id: 9022, x: TURRET_X + 80, y: 415, vy: 0 }),
    ];

    vacuumState.ashers = [makeAsher({ id: 9023, x: TURRET_X - 70, y: 520, vy: 0 }), ...vacuumCluster];
    const vacuumSafe = chooseExpansionBotInput(vacuumState, 'ashlance', createExpansionBotState());
    expect(vacuumSafe.aimX).toBe(TURRET_X + 80);

    const vacuumNear = makeNearLine(9024);
    vacuumState.ashers = [vacuumNear, ...vacuumCluster];
    const vacuumNearInput = chooseExpansionBotInput(vacuumState, 'ashlance', createExpansionBotState());
    expect(vacuumNearInput.aimX).toBe(vacuumNear.x);
    expect(vacuumNearInput.aimY).toBe(vacuumNear.y);

    // 4) #44 Capacitor Strike: weaves to distinct target when safe; never abandons y=630 near-line threat
    const capState = makeBotTestState('ashlance', ['ballistics-capacitor-strike']);
    capState.expansionMods!.capacitorCooldownTicks = 0;
    const capDistinct = makeAsher({ id: 9030, x: TURRET_X + 80, y: 380, vy: 0 });
    const capSafePrimary = makeAsher({ id: 9031, x: TURRET_X - 70, y: 520, vy: 0 });
    capState.expansionMods!.capacitorLastTargetId = capSafePrimary.id;
    capState.ashers = [capSafePrimary, capDistinct];
    const capSafe = chooseExpansionBotInput(capState, 'ashlance', createExpansionBotState());
    expect(capSafe.aimX).toBe(capDistinct.x);
    expect(capSafe.aimY).toBe(capDistinct.y);

    const capNear = makeNearLine(9032);
    capState.expansionMods!.capacitorLastTargetId = capNear.id;
    capState.ashers = [capNear, capDistinct];
    const capNearInput = chooseExpansionBotInput(capState, 'ashlance', createExpansionBotState());
    expect(capNearInput.aimX).toBe(capNear.x);
    expect(capNearInput.aimY).toBe(capNear.y);

    // 5) #31 Casing Bypass: prioritizes shielded target when safe; never overrides sprinter in 460 <= y < 580
    const bypassGuardState = makeBotTestState('ashlance', ['ballistics-casing-bypass']);
    const shieldedElite = makeAsher({
      id: 9040,
      archetype: 'armored',
      x: TURRET_X + 85,
      y: 380,
      vy: 0,
      hp: 300,
      maxHp: 300,
      shield: 200,
      maxShield: 200,
    });
    bypassGuardState.ashers = [makeAsher({ id: 9041, x: TURRET_X - 70, y: 520, vy: 0 }), shieldedElite];
    const bypassSafe = chooseExpansionBotInput(bypassGuardState, 'ashlance', createExpansionBotState());
    expect(bypassSafe.aimX).toBe(shieldedElite.x);
    expect(bypassSafe.aimY).toBe(shieldedElite.y);

    const bypassSprinter = makeSprinter(9042, 'cinder-dart');
    bypassGuardState.ashers = [bypassSprinter, shieldedElite];
    const bypassSprinterInput = chooseExpansionBotInput(
      bypassGuardState,
      'ashlance',
      createExpansionBotState(),
    );
    expect(bypassSprinterInput.aimX).toBe(bypassSprinter.x);
    expect(bypassSprinterInput.aimY).toBe(bypassSprinter.y);

    // 6) #56 Arc Pylon & #57 Slag Mine Stake: shoot deployables when safe; never override Boss tether escorts, active spitters, active sprinters, or y=630 threats
    const pylonState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    pylonState.tick = 100;
    const pylonNearCrawler = makeAsher({ id: 9050, x: TURRET_X - 60, y: 400, vy: 0 });
    pylonState.deployables = [
      {
        id: 9501,
        kind: 'arc_pylon',
        x: TURRET_X - 95,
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
    pylonState.ashers = [pylonNearCrawler];
    const pylonSafe = chooseExpansionBotInput(pylonState, 'ashlance', createExpansionBotState());
    expect(pylonSafe.aimX).toBe(TURRET_X - 95);
    expect(pylonSafe.aimY).toBe(400);

    const pylonBoss = makeAsher({
      id: 9051,
      isBoss: true,
      activeTetherCount: 1,
      x: TURRET_X,
      y: 300,
      vy: 0,
      hp: 2000,
      maxHp: 2000,
    });
    const pylonEscort = makeAsher({
      id: 9052,
      summonerBossId: pylonBoss.id,
      x: TURRET_X + 75,
      y: 430,
      vy: 0,
    });
    pylonState.ashers = [pylonNearCrawler, pylonBoss, pylonEscort];
    const pylonTetherInput = chooseExpansionBotInput(pylonState, 'ashlance', createExpansionBotState());
    expect(pylonTetherInput.aimX).toBe(pylonEscort.x);
    expect(pylonTetherInput.aimY).toBe(pylonEscort.y);

    const pylonSpitter = makeSpitter(9053);
    pylonState.ashers = [pylonNearCrawler, pylonSpitter];
    const pylonSpitterInput = chooseExpansionBotInput(pylonState, 'ashlance', createExpansionBotState());
    expect(pylonSpitterInput.aimX).toBe(pylonSpitter.x);
    expect(pylonSpitterInput.aimY).toBe(pylonSpitter.y);

    const pylonSprinter = makeSprinter(9054, 'flare-skitter');
    pylonState.ashers = [pylonNearCrawler, pylonSprinter];
    const pylonSprinterInput = chooseExpansionBotInput(pylonState, 'ashlance', createExpansionBotState());
    expect(pylonSprinterInput.aimX).toBe(pylonSprinter.x);
    expect(pylonSprinterInput.aimY).toBe(pylonSprinter.y);

    const stakeState = makeBotTestState('ashlance', ['ballistics-slag-mine-stake']);
    stakeState.tick = 100;
    const stakeNearCrawler = makeAsher({ id: 9060, x: TURRET_X - 60, y: 400, vy: 0 });
    stakeState.deployables = [
      {
        id: 9601,
        kind: 'slag_mine_stake',
        x: TURRET_X - 95,
        y: 400,
        radius: 14,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 1080,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    stakeState.ashers = [stakeNearCrawler];
    const stakeSafe = chooseExpansionBotInput(stakeState, 'ashlance', createExpansionBotState());
    expect(stakeSafe.aimX).toBe(TURRET_X - 95);
    expect(stakeSafe.aimY).toBe(400);

    const stakeNear = makeNearLine(9061);
    stakeState.ashers = [stakeNearCrawler, stakeNear];
    const stakeNearInput = chooseExpansionBotInput(stakeState, 'ashlance', createExpansionBotState());
    expect(stakeNearInput.aimX).toBe(stakeNear.x);
    expect(stakeNearInput.aimY).toBe(stakeNear.y);

    const stakeBoss = makeAsher({
      id: 9062,
      isBoss: true,
      activeTetherCount: 1,
      x: TURRET_X,
      y: 300,
      vy: 0,
      hp: 2000,
      maxHp: 2000,
    });
    const stakeEscort = makeAsher({
      id: 9063,
      summonerBossId: stakeBoss.id,
      x: TURRET_X + 75,
      y: 430,
      vy: 0,
    });
    stakeState.ashers = [stakeNearCrawler, stakeBoss, stakeEscort];
    const stakeTetherInput = chooseExpansionBotInput(stakeState, 'ashlance', createExpansionBotState());
    expect(stakeTetherInput.aimX).toBe(stakeEscort.x);
    expect(stakeTetherInput.aimY).toBe(stakeEscort.y);

    const stakeSpitter = makeSpitter(9064);
    stakeState.ashers = [stakeNearCrawler, stakeSpitter];
    const stakeSpitterInput = chooseExpansionBotInput(stakeState, 'ashlance', createExpansionBotState());
    expect(stakeSpitterInput.aimX).toBe(stakeSpitter.x);
    expect(stakeSpitterInput.aimY).toBe(stakeSpitter.y);

    const stakeSprinter = makeSprinter(9065, 'cinder-dart');
    stakeState.ashers = [stakeNearCrawler, stakeSprinter];
    const stakeSprinterInput = chooseExpansionBotInput(stakeState, 'ashlance', createExpansionBotState());
    expect(stakeSprinterInput.aimX).toBe(stakeSprinter.x);
    expect(stakeSprinterInput.aimY).toBe(stakeSprinter.y);
  });

  it('prioritizes interruptible Boss ranged_barrage/lunge_surge telegraphs over #38/#56/#57 and shielded Boss over #56/#57 deployable aim overrides (Q-AUD-2)', () => {
    const makeBoss = (
      id: number,
      overrides: Partial<Asher> = {},
    ): Asher =>
      makeAsher({
        id,
        kind: 'tidebringer-ashmaw',
        isBoss: true,
        entranceComplete: true,
        x: TURRET_X + 20,
        y: 320,
        vy: 0,
        radius: 28,
        hp: 2000,
        maxHp: 2000,
        shield: 300,
        maxShield: 300,
        telegraphKind: null,
        ...overrides,
      });

    // 1) #38 Resonance Crater: must aim at Boss during ranged_barrage AND lunge_surge telegraphs instead of resonance anchor
    const resState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    resState.tick = 100;
    resState.expansionMods!.resonanceAnchorX = TURRET_X + 95;
    resState.expansionMods!.resonanceAnchorY = 390;
    resState.expansionMods!.resonanceAnchorStacks = 2;
    resState.expansionMods!.resonanceAnchorExpireTick = 200;
    const resAnchorTarget = makeAsher({
      id: 9101,
      x: TURRET_X + 95,
      y: 390,
      vy: 0,
      hp: 300,
      maxHp: 300,
    });

    for (const telegraphKind of ['ranged_barrage', 'lunge_surge'] as const) {
      const boss = makeBoss(telegraphKind === 'ranged_barrage' ? 9102 : 9103, { telegraphKind });
      resState.ashers = [resAnchorTarget, boss];
      const inp = chooseExpansionBotInput(resState, 'ashlance', createExpansionBotState());
      expect(inp.aimX, `#38 vs ${telegraphKind} aimX`).toBe(boss.x);
      expect(inp.aimY, `#38 vs ${telegraphKind} aimY`).toBe(boss.y);
    }

    // 2) #56 Arc Pylon: must aim at Boss during ranged_barrage, lunge_surge, and when Boss is shielded (Priority 5)
    const pylonState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    pylonState.tick = 100;
    const pylonNearCrawler = makeAsher({ id: 9110, x: TURRET_X - 60, y: 400, vy: 0 });
    pylonState.deployables = [
      {
        id: 9511,
        kind: 'arc_pylon',
        x: TURRET_X - 95,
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

    for (const telegraphKind of ['ranged_barrage', 'lunge_surge'] as const) {
      const boss = makeBoss(telegraphKind === 'ranged_barrage' ? 9111 : 9112, { telegraphKind });
      pylonState.ashers = [pylonNearCrawler, boss];
      const bot = createExpansionBotState();
      const initialTick = bot.lastPylonShotTick;
      const inp = chooseExpansionBotInput(pylonState, 'ashlance', bot);
      expect(inp.aimX, `#56 vs ${telegraphKind} aimX`).toBe(boss.x);
      expect(inp.aimY, `#56 vs ${telegraphKind} aimY`).toBe(boss.y);
      expect(bot.lastPylonShotTick).toBe(initialTick);
    }

    // Priority 5 shielded Boss (no telegraph) must also block #56 pylon override
    const shieldedPylonBoss = makeBoss(9113, { telegraphKind: null, shield: 300, maxShield: 300 });
    pylonState.ashers = [pylonNearCrawler, shieldedPylonBoss];
    const shieldedPylonBot = createExpansionBotState();
    const shieldedPylonInitTick = shieldedPylonBot.lastPylonShotTick;
    const shieldedPylonInput = chooseExpansionBotInput(pylonState, 'ashlance', shieldedPylonBot);
    expect(shieldedPylonInput.aimX, '#56 vs shielded Boss aimX').toBe(shieldedPylonBoss.x);
    expect(shieldedPylonInput.aimY, '#56 vs shielded Boss aimY').toBe(shieldedPylonBoss.y);
    expect(shieldedPylonBot.lastPylonShotTick).toBe(shieldedPylonInitTick);

    // 3) #57 Slag Mine Stake: must aim at Boss during ranged_barrage, lunge_surge, and when Boss is shielded (Priority 5)
    const stakeState = makeBotTestState('ashlance', ['ballistics-slag-mine-stake']);
    stakeState.tick = 100;
    const stakeNearCrawler = makeAsher({ id: 9120, x: TURRET_X - 60, y: 400, vy: 0 });
    stakeState.deployables = [
      {
        id: 9611,
        kind: 'slag_mine_stake',
        x: TURRET_X - 95,
        y: 400,
        radius: 14,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 1080,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];

    for (const telegraphKind of ['ranged_barrage', 'lunge_surge'] as const) {
      const boss = makeBoss(telegraphKind === 'ranged_barrage' ? 9121 : 9122, { telegraphKind });
      stakeState.ashers = [stakeNearCrawler, boss];
      const bot = createExpansionBotState();
      const initialTick = bot.lastSlagMineShotTick;
      const inp = chooseExpansionBotInput(stakeState, 'ashlance', bot);
      expect(inp.aimX, `#57 vs ${telegraphKind} aimX`).toBe(boss.x);
      expect(inp.aimY, `#57 vs ${telegraphKind} aimY`).toBe(boss.y);
      expect(bot.lastSlagMineShotTick).toBe(initialTick);
    }

    // Priority 5 shielded Boss (no telegraph) must also block #57 stake override
    const shieldedStakeBoss = makeBoss(9123, { telegraphKind: null, shield: 300, maxShield: 300 });
    stakeState.ashers = [stakeNearCrawler, shieldedStakeBoss];
    const shieldedStakeBot = createExpansionBotState();
    const shieldedStakeInitTick = shieldedStakeBot.lastSlagMineShotTick;
    const shieldedStakeInput = chooseExpansionBotInput(stakeState, 'ashlance', shieldedStakeBot);
    expect(shieldedStakeInput.aimX, '#57 vs shielded Boss aimX').toBe(shieldedStakeBoss.x);
    expect(shieldedStakeInput.aimY, '#57 vs shielded Boss aimY').toBe(shieldedStakeBoss.y);
    expect(shieldedStakeBot.lastSlagMineShotTick).toBe(shieldedStakeInitTick);
  });

  it('invalidates the 5-tick target cache immediately when maxEnemyY crosses 600 or an engageable Boss starts an interruptible telegraph (Q-AUD-6)', () => {
    // 1) Reusing one botState: tick 100 caches #56 pylon in safe state, tick 101 pushes enemy to y=630 -> immediate same-tick switch
    const pylonDangerState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    pylonDangerState.tick = 100;
    const safeCrawler = makeAsher({ id: 9201, x: TURRET_X - 60, y: 400, vy: 0 });
    pylonDangerState.ashers = [safeCrawler];
    pylonDangerState.deployables = [
      {
        id: 9521,
        kind: 'arc_pylon',
        x: TURRET_X - 95,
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
    const pylonDangerBot = createExpansionBotState();
    const pylonTick100 = chooseExpansionBotInput(pylonDangerState, 'ashlance', pylonDangerBot);
    expect(pylonTick100.aimX).toBe(TURRET_X - 95);
    expect(pylonTick100.aimY).toBe(400);
    expect(pylonDangerBot.lastRecalcTick).toBe(100);

    const nearLineEnemy = makeAsher({
      id: 9202,
      archetype: 'armored',
      x: TURRET_X + 70,
      y: 630,
      vy: 0,
      hp: 400,
      maxHp: 400,
    });
    pylonDangerState.tick = 101;
    pylonDangerState.ashers = [safeCrawler, nearLineEnemy];
    const pylonTick101 = chooseExpansionBotInput(pylonDangerState, 'ashlance', pylonDangerBot);
    expect(pylonTick101.aimX, '#56 cache invalidate at y=630 aimX').toBe(nearLineEnemy.x);
    expect(pylonTick101.aimY, '#56 cache invalidate at y=630 aimY').toBe(nearLineEnemy.y);
    expect(pylonDangerBot.lastRecalcTick).toBe(101);

    // 2) Reusing one botState: tick 100 caches #56 pylon with non-telegraphing unshielded Boss,
    // tick 101 Boss starts ranged_barrage telegraph -> immediate same-tick switch to Boss
    const pylonBossState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    pylonBossState.tick = 100;
    const pylonBoss = makeAsher({
      id: 9203,
      kind: 'tidebringer-ashmaw',
      isBoss: true,
      entranceComplete: true,
      x: TURRET_X + 35,
      y: 320,
      vy: 0,
      radius: 28,
      hp: 2000,
      maxHp: 2000,
      shield: 0,
      maxShield: 0,
      telegraphKind: null,
    });
    pylonBossState.ashers = [safeCrawler, pylonBoss];
    pylonBossState.deployables = [...pylonDangerState.deployables];
    const pylonBossBot = createExpansionBotState();
    const pylonBossTick100 = chooseExpansionBotInput(pylonBossState, 'ashlance', pylonBossBot);
    expect(pylonBossTick100.aimX).toBe(TURRET_X - 95);
    expect(pylonBossTick100.aimY).toBe(400);
    expect(pylonBossBot.lastRecalcTick).toBe(100);

    pylonBossState.tick = 101;
    pylonBoss.telegraphKind = 'ranged_barrage';
    const pylonBossTick101 = chooseExpansionBotInput(pylonBossState, 'ashlance', pylonBossBot);
    expect(pylonBossTick101.aimX, '#56 cache invalidate on ranged_barrage aimX').toBe(pylonBoss.x);
    expect(pylonBossTick101.aimY, '#56 cache invalidate on ranged_barrage aimY').toBe(pylonBoss.y);
    expect(pylonBossBot.lastRecalcTick).toBe(101);
    expect(pylonBossBot.cachedHasUrgent).toBe(true);

    // 3) Reusing one botState: tick 100 caches #38 resonance anchor -> tick 101 y=630 threat OR ranged_barrage/lunge_surge invalidates immediately,
    // while tick 101 still-safe preserves the 5-tick cache
    const resCacheState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    resCacheState.expansionMods!.resonanceAnchorX = TURRET_X + 85;
    resCacheState.expansionMods!.resonanceAnchorY = 380;
    resCacheState.expansionMods!.resonanceAnchorStacks = 2;
    resCacheState.expansionMods!.resonanceAnchorExpireTick = 200;
    const anchorTarget = makeAsher({
      id: 9210,
      x: TURRET_X + 85,
      y: 380,
      vy: 0,
      hp: 300,
      maxHp: 300,
    });

    // Safe -> still safe retains 5-tick cache
    const movingCrawler = makeAsher({ id: 9211, x: TURRET_X - 70, y: 500, vy: 0 });
    resCacheState.tick = 100;
    resCacheState.ashers = [movingCrawler, anchorTarget];
    const resSafeBot = createExpansionBotState();
    const resSafe100 = chooseExpansionBotInput(resCacheState, 'ashlance', resSafeBot);
    expect(resSafe100.aimX).toBe(anchorTarget.x);
    expect(resSafe100.aimY).toBe(anchorTarget.y);
    resCacheState.tick = 101;
    movingCrawler.y = 510;
    const resSafe101 = chooseExpansionBotInput(resCacheState, 'ashlance', resSafeBot);
    expect(resSafe101.aimX).toBe(anchorTarget.x);
    expect(resSafeBot.lastRecalcTick).toBe(100);

    // Safe -> y=630 threat immediately invalidates cache on tick 102
    resCacheState.tick = 102;
    movingCrawler.y = 630;
    const resDanger102 = chooseExpansionBotInput(resCacheState, 'ashlance', resSafeBot);
    expect(resDanger102.aimX, '#38 cache invalidate at y=630 aimX').toBe(movingCrawler.x);
    expect(resDanger102.aimY, '#38 cache invalidate at y=630 aimY').toBe(630);
    expect(resSafeBot.lastRecalcTick).toBe(102);

    // Safe -> Boss ranged_barrage and lunge_surge immediately invalidate cache on tick 101
    for (const telegraphKind of ['ranged_barrage', 'lunge_surge'] as const) {
      const cacheBoss = makeAsher({
        id: telegraphKind === 'ranged_barrage' ? 9212 : 9213,
        kind: 'tidebringer-ashmaw',
        isBoss: true,
        entranceComplete: true,
        x: TURRET_X - 40,
        y: 320,
        vy: 0,
        radius: 28,
        hp: 2000,
        maxHp: 2000,
        shield: 0,
        maxShield: 0,
        telegraphKind: null,
      });
      resCacheState.tick = 100;
      resCacheState.ashers = [anchorTarget, cacheBoss];
      const bossCacheBot = createExpansionBotState();
      const tick100 = chooseExpansionBotInput(resCacheState, 'ashlance', bossCacheBot);
      expect(tick100.aimX).toBe(anchorTarget.x);
      expect(tick100.aimY).toBe(anchorTarget.y);
      expect(bossCacheBot.lastRecalcTick).toBe(100);

      resCacheState.tick = 101;
      cacheBoss.telegraphKind = telegraphKind;
      const tick101 = chooseExpansionBotInput(resCacheState, 'ashlance', bossCacheBot);
      expect(tick101.aimX, `#38 cache invalidate on ${telegraphKind} aimX`).toBe(cacheBoss.x);
      expect(tick101.aimY, `#38 cache invalidate on ${telegraphKind} aimY`).toBe(cacheBoss.y);
      expect(bossCacheBot.lastRecalcTick).toBe(101);
    }

    // 4) Safe -> Boss active shield-tether (activeTetherCount > 0) immediately invalidates #38 cache on tick 101
    const tetherBoss = makeAsher({
      id: 9220,
      kind: 'tidebringer-ashmaw',
      isBoss: true,
      entranceComplete: true,
      activeTetherCount: 0,
      x: TURRET_X - 40,
      y: 320,
      vy: 0,
      radius: 28,
      hp: 2000,
      maxHp: 2000,
      shield: 0,
      maxShield: 0,
      telegraphKind: null,
    });
    const tetherEscort = makeAsher({
      id: 9221,
      summonerBossId: tetherBoss.id,
      x: TURRET_X - 95,
      y: 430,
      vy: 0,
    });
    resCacheState.tick = 100;
    resCacheState.ashers = [anchorTarget, tetherBoss];
    const tetherCacheBot = createExpansionBotState();
    const tetherTick100 = chooseExpansionBotInput(resCacheState, 'ashlance', tetherCacheBot);
    expect(tetherTick100.aimX).toBe(anchorTarget.x);
    expect(tetherTick100.aimY).toBe(anchorTarget.y);
    expect(tetherCacheBot.lastRecalcTick).toBe(100);

    resCacheState.tick = 101;
    tetherBoss.activeTetherCount = 1;
    resCacheState.ashers = [anchorTarget, tetherBoss, tetherEscort];
    const tetherTick101 = chooseExpansionBotInput(resCacheState, 'ashlance', tetherCacheBot);
    expect(tetherTick101.aimX, '#38 cache invalidate on activeTetherCount aimX').toBe(tetherEscort.x);
    expect(tetherTick101.aimY, '#38 cache invalidate on activeTetherCount aimY').toBe(tetherEscort.y);
    expect(tetherCacheBot.lastRecalcTick).toBe(101);

    // 5) Post-shot deployable cache invalidation:
    // (a) When fireCooldown === 0, #56 pylon & #57 stake fire on tick 100 (turret.shotsFired increments)
    //     and immediately recalc back to safeCrawler on tick 101, then retain cache on tick 102.
    // (b) When fireCooldown = 2/60 (within canFireAtPylonSoon window), bot holds aim on the deployable
    //     on tick 101 until the shot actually fires (shotsFired increments), then immediately recalcs on tick 102.
    const pylonPostShotState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    pylonPostShotState.tick = 100;
    pylonPostShotState.turret.fireCooldown = 0;
    pylonPostShotState.turret.shotsFired = 10;
    pylonPostShotState.ashers = [safeCrawler];
    pylonPostShotState.deployables = [...pylonDangerState.deployables];
    const pylonPostShotBot = createExpansionBotState();
    const pylonPost100 = chooseExpansionBotInput(pylonPostShotState, 'ashlance', pylonPostShotBot);
    expect(pylonPost100.aimX).toBe(TURRET_X - 95);
    expect(pylonPostShotBot.lastPylonShotTick).toBe(100);
    expect(pylonPostShotBot.lastRecalcTick).toBe(100);
    expect(pylonPostShotBot.deployableAimShotsFired).toBe(10);

    // Shot fires during tick 100 step -> shotsFired increments to 11 -> immediate recalc on tick 101
    pylonPostShotState.tick = 101;
    pylonPostShotState.turret.shotsFired = 11;
    const pylonPost101 = chooseExpansionBotInput(pylonPostShotState, 'ashlance', pylonPostShotBot);
    expect(pylonPost101.aimX, '#56 post-shot next-tick recalc aimX').toBe(safeCrawler.x);
    expect(pylonPost101.aimY, '#56 post-shot next-tick recalc aimY').toBe(safeCrawler.y);
    expect(pylonPostShotBot.lastRecalcTick).toBe(101);
    expect(pylonPostShotBot.deployableAimShotsFired).toBe(-1);

    pylonPostShotState.tick = 102;
    const pylonPost102 = chooseExpansionBotInput(pylonPostShotState, 'ashlance', pylonPostShotBot);
    expect(pylonPost102.aimX).toBe(safeCrawler.x);
    expect(pylonPostShotBot.lastRecalcTick).toBe(101);

    // Mid-cooldown flick (fireCooldown = 2/60): must hold aim on #56 pylon on tick 101 before firing,
    // then immediately snap back to safeCrawler on tick 102 once shotsFired increments
    const pylonMidCdState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    pylonMidCdState.tick = 100;
    pylonMidCdState.turret.fireCooldown = 2 / 60;
    pylonMidCdState.turret.shotsFired = 20;
    pylonMidCdState.ashers = [safeCrawler];
    pylonMidCdState.deployables = [...pylonDangerState.deployables];
    const pylonMidCdBot = createExpansionBotState();
    const pylonMid100 = chooseExpansionBotInput(pylonMidCdState, 'ashlance', pylonMidCdBot);
    expect(pylonMid100.aimX).toBe(TURRET_X - 95);
    expect(pylonMidCdBot.deployableAimShotsFired).toBe(20);

    // Tick 101: cooldown decremented to 1/60, shot has NOT fired yet -> MUST hold aim on pylon
    pylonMidCdState.tick = 101;
    pylonMidCdState.turret.fireCooldown = 1 / 60;
    const pylonMid101 = chooseExpansionBotInput(pylonMidCdState, 'ashlance', pylonMidCdBot);
    expect(pylonMid101.aimX, '#56 mid-cooldown must hold pylon aim until shot fires').toBe(TURRET_X - 95);
    expect(pylonMid101.aimY).toBe(400);
    expect(pylonMidCdBot.lastRecalcTick).toBe(100);

    // Tick 102: shot fired during tick 101 -> shotsFired becomes 21 -> immediately snap back to safeCrawler
    pylonMidCdState.tick = 102;
    pylonMidCdState.turret.shotsFired = 21;
    const pylonMid102 = chooseExpansionBotInput(pylonMidCdState, 'ashlance', pylonMidCdBot);
    expect(pylonMid102.aimX, '#56 mid-cooldown snaps back after shot fires').toBe(safeCrawler.x);
    expect(pylonMid102.aimY).toBe(safeCrawler.y);
    expect(pylonMidCdBot.lastRecalcTick).toBe(102);
    expect(pylonMidCdBot.deployableAimShotsFired).toBe(-1);

    const stakePostShotState = makeBotTestState('ashlance', ['ballistics-slag-mine-stake']);
    stakePostShotState.tick = 100;
    stakePostShotState.turret.fireCooldown = 2 / 60;
    stakePostShotState.turret.shotsFired = 30;
    stakePostShotState.ashers = [safeCrawler];
    stakePostShotState.deployables = [
      {
        id: 9621,
        kind: 'slag_mine_stake',
        x: TURRET_X - 95,
        y: 400,
        radius: 14,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 1080,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const stakePostShotBot = createExpansionBotState();
    const stakePost100 = chooseExpansionBotInput(stakePostShotState, 'ashlance', stakePostShotBot);
    expect(stakePost100.aimX).toBe(TURRET_X - 95);
    expect(stakePostShotBot.lastSlagMineShotTick).toBe(100);
    expect(stakePostShotBot.lastRecalcTick).toBe(100);
    expect(stakePostShotBot.deployableAimShotsFired).toBe(30);

    // Tick 101: shot has not fired yet -> holds aim on stake
    stakePostShotState.tick = 101;
    stakePostShotState.turret.fireCooldown = 1 / 60;
    const stakePost101Hold = chooseExpansionBotInput(stakePostShotState, 'ashlance', stakePostShotBot);
    expect(stakePost101Hold.aimX, '#57 mid-cooldown holds stake aim until shot fires').toBe(TURRET_X - 95);
    expect(stakePostShotBot.lastRecalcTick).toBe(100);

    // Tick 102: shot fired -> shotsFired increments to 31 -> immediately recalcs back to safeCrawler
    stakePostShotState.tick = 102;
    stakePostShotState.turret.shotsFired = 31;
    const stakePost102 = chooseExpansionBotInput(stakePostShotState, 'ashlance', stakePostShotBot);
    expect(stakePost102.aimX, '#57 post-shot recalc aimX').toBe(safeCrawler.x);
    expect(stakePost102.aimY, '#57 post-shot recalc aimY').toBe(safeCrawler.y);
    expect(stakePostShotBot.lastRecalcTick).toBe(102);

    stakePostShotState.tick = 103;
    const stakePost103 = chooseExpansionBotInput(stakePostShotState, 'ashlance', stakePostShotBot);
    expect(stakePost103.aimX).toBe(safeCrawler.x);
    expect(stakePostShotBot.lastRecalcTick).toBe(102);
  });

  it('[AUD-Q1] #55/#22 holdFire:false on deployable recalc tick does not poison 5-tick cache for #57 stake or #56 pylon', () => {
    // 1) #55 + #57: tick 100 hits #55 pause (holdFire:false) while aiming at stake (180,400);
    // tick 101 resumes firing (holdFire:true); tick 102 (shotsFired=11, deployables=[]) MUST snap to crawler (210,400)!
    const stakeState = makeBotTestState('ashlance', [
      'chassis-shoulder-autocannon',
      'ballistics-slag-mine-stake',
    ]);
    const crawler = makeAsher({ id: 9701, x: 210, y: 400, vy: 0 });
    stakeState.tick = 100;
    stakeState.turret.heat = 86;
    stakeState.turret.shotsFired = 10;
    stakeState.turret.fireCooldown = 0;
    stakeState.ashers = [crawler];
    stakeState.deployables = [
      {
        id: 9702,
        kind: 'slag_mine_stake',
        x: 180,
        y: 400,
        radius: 14,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 1080,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const stakeBot = createExpansionBotState();
    const initStakeShotTick = stakeBot.lastSlagMineShotTick;
    const t100 = chooseExpansionBotInput(stakeState, 'ashlance', stakeBot);
    expect(t100.holdFire).toBe(false);
    expect(stakeBot.lastSlagMineShotTick).toBe(initStakeShotTick);

    stakeState.tick = 101;
    stakeState.turret.heat = 70;
    const t101 = chooseExpansionBotInput(stakeState, 'ashlance', stakeBot);
    expect(t101.holdFire).toBe(true);
    expect(t101.aimX).toBe(180);
    expect(t101.aimY).toBe(400);

    stakeState.tick = 102;
    stakeState.turret.shotsFired = 11;
    stakeState.deployables = [];
    const t102 = chooseExpansionBotInput(stakeState, 'ashlance', stakeBot);
    expect(t102.aimX, '#55+#57 tick 102 must snap back to crawler, not stale stake coord').toBe(210);
    expect(t102.aimY).toBe(400);

    // 2) #55 + #56 pylon: tick 100 hits #55 pause (holdFire:false), tick 101 fires at pylon,
    // tick 102 (shotsFired=11, pylon still alive mid-flight with relayCooldownTicks=0) MUST snap to crawler (210,400)!
    const pylonState = makeBotTestState('ashlance', [
      'chassis-shoulder-autocannon',
      'ballistics-arc-pylon-beacon',
    ]);
    pylonState.tick = 100;
    pylonState.turret.heat = 86;
    pylonState.turret.shotsFired = 10;
    pylonState.turret.fireCooldown = 0;
    pylonState.ashers = [crawler];
    pylonState.deployables = [
      {
        id: 9703,
        kind: 'arc_pylon',
        x: 180,
        y: 400,
        radius: 18,
        permanent: false,
        remainingTicks: 400,
        maxTicks: 600,
        actionCooldownTicks: 20,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const pylonBot = createExpansionBotState();
    const initPylonShotTick = pylonBot.lastPylonShotTick;
    const p100 = chooseExpansionBotInput(pylonState, 'ashlance', pylonBot);
    expect(p100.holdFire).toBe(false);
    expect(pylonBot.lastPylonShotTick).toBe(initPylonShotTick);

    pylonState.tick = 101;
    pylonState.turret.heat = 70;
    const p101 = chooseExpansionBotInput(pylonState, 'ashlance', pylonBot);
    expect(p101.holdFire).toBe(true);
    expect(p101.aimX).toBe(180);
    expect(p101.aimY).toBe(400);

    pylonState.tick = 102;
    pylonState.turret.shotsFired = 11;
    const p102 = chooseExpansionBotInput(pylonState, 'ashlance', pylonBot);
    expect(p102.aimX, '#55+#56 tick 102 must snap back to crawler while shot is in flight').toBe(210);
    expect(p102.aimY).toBe(400);

    // 3) #22 overheat guard (holdFire:false via L2165-2168) + #57 stake: same non-poisoned cache guarantee
    const govStakeState = makeBotTestState('ashlance', [
      'chassis-redline-governor',
      'ballistics-slag-mine-stake',
    ]);
    govStakeState.tick = 100;
    govStakeState.turret.heat = 88;
    govStakeState.turret.shotsFired = 10;
    govStakeState.turret.fireCooldown = 0;
    govStakeState.ashers = [crawler];
    govStakeState.deployables = [
      {
        id: 9704,
        kind: 'slag_mine_stake',
        x: 180,
        y: 400,
        radius: 14,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 1080,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const govBot = createExpansionBotState();
    const g100 = chooseExpansionBotInput(govStakeState, 'ashlance', govBot);
    expect(g100.holdFire).toBe(false);

    govStakeState.tick = 101;
    govStakeState.turret.heat = 70;
    const g101 = chooseExpansionBotInput(govStakeState, 'ashlance', govBot);
    expect(g101.holdFire).toBe(true);
    expect(g101.aimX).toBe(180);

    govStakeState.tick = 102;
    govStakeState.turret.shotsFired = 11;
    govStakeState.deployables = [];
    const g102 = chooseExpansionBotInput(govStakeState, 'ashlance', govBot);
    expect(g102.aimX, '#22+#57 tick 102 must snap back to crawler').toBe(210);
    expect(g102.aimY).toBe(400);
  });

  it('[R9-AUD-2] preserves 5-tick target cache when enemy stays in y in [600, 670) or Boss holds shield tethers while still catching rising-edge Boss telegraphs', () => {
    // 1) Enemy in y in [600, 670): must recalc ONLY on ticks 100 and 105 (2/10), never all 10/10 ticks!
    const midBandState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    const midCrawler = makeAsher({ id: 9801, x: TURRET_X - 40, y: 620, vy: 0 });
    midBandState.ashers = [midCrawler];
    const midBot = createExpansionBotState();
    let midRecalcCount = 0;
    for (let tick = 100; tick < 110; tick += 1) {
      midBandState.tick = tick;
      chooseExpansionBotInput(midBandState, 'ashlance', midBot);
      if (midBot.lastRecalcTick === tick) {
        midRecalcCount += 1;
      }
    }
    expect(
      midRecalcCount,
      '[R9-AUD-2] sustained enemy in y=[600,670) must keep 5-tick cache cadence (2 recalcs over 10 ticks, not 10)',
    ).toBe(2);

    // 2) Boss with active shield tether + escort at y=430: must recalc ONLY on ticks 100 and 105 (2/10)
    const tetherState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    const tetheredBoss = makeAsher({
      id: 9802,
      kind: 'tidebringer-ashmaw',
      isBoss: true,
      entranceComplete: true,
      activeTetherCount: 1,
      x: TURRET_X + 30,
      y: 320,
      vy: 0,
      radius: 28,
      hp: 2000,
      maxHp: 2000,
      telegraphKind: null,
    });
    const escort = makeAsher({
      id: 9803,
      summonerBossId: tetheredBoss.id,
      x: TURRET_X - 90,
      y: 430,
      vy: 0,
    });
    tetherState.ashers = [tetheredBoss, escort];
    const tetherBot = createExpansionBotState();
    let tetherRecalcCount = 0;
    for (let tick = 100; tick < 110; tick += 1) {
      tetherState.tick = tick;
      chooseExpansionBotInput(tetherState, 'ashlance', tetherBot);
      if (tetherBot.lastRecalcTick === tick) {
        tetherRecalcCount += 1;
      }
    }
    expect(
      tetherRecalcCount,
      '[R9-AUD-2] sustained Boss activeTetherCount > 0 must keep 5-tick cache cadence (2 recalcs over 10 ticks)',
    ).toBe(2);

    // 3) Rising-edge preservation: enemy stays at y=620 on ticks 100-101 (cache hit on 101),
    //    then Boss begins lunge_surge on tick 102 -> MUST immediately invalidate cache on tick 102 and switch to Boss,
    //    then retain cache on tick 103!
    const edgeState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    const edgeSpitter = makeAsher({ id: 9811, archetype: 'spitter', x: TURRET_X - 80, y: 620, vy: 0 });
    const edgeBoss = makeAsher({
      id: 9812,
      kind: 'tidebringer-ashmaw',
      isBoss: true,
      entranceComplete: true,
      x: TURRET_X + 45,
      y: 340,
      vy: 0,
      radius: 28,
      hp: 2000,
      maxHp: 2000,
      telegraphKind: null,
    });
    edgeState.ashers = [edgeSpitter, edgeBoss];
    const edgeBot = createExpansionBotState();

    edgeState.tick = 100;
    const e100 = chooseExpansionBotInput(edgeState, 'ashlance', edgeBot);
    expect(e100.aimX).toBe(edgeSpitter.x);
    expect(edgeBot.lastRecalcTick).toBe(100);

    edgeState.tick = 101;
    chooseExpansionBotInput(edgeState, 'ashlance', edgeBot);
    expect(edgeBot.lastRecalcTick, 'tick 101 with unchanged y=620 must be a cache hit').toBe(100);

    edgeState.tick = 102;
    edgeBoss.telegraphKind = 'lunge_surge';
    const e102 = chooseExpansionBotInput(edgeState, 'ashlance', edgeBot);
    expect(edgeBot.lastRecalcTick, 'rising-edge lunge_surge while enemy is in [600,670) must immediately invalidate cache').toBe(102);
    expect(e102.aimX).toBe(edgeBoss.x);
    expect(e102.aimY).toBe(edgeBoss.y);

    edgeState.tick = 103;
    chooseExpansionBotInput(edgeState, 'ashlance', edgeBot);
    expect(edgeBot.lastRecalcTick, 'tick 103 with unchanged lunge_surge must stay cached').toBe(102);

    // 4) Bit-8 rising edge (y >= 670 URGENT_NEAR_LINE_Y while bit-1 y >= 600 is already active):
    //    tick 100 caches spitter at y=620 -> tick 101 crawler crosses to y=675 -> immediate recalc & aim switch!
    const urgentState = makeBotTestState('ashlance', ['ballistics-resonance-crater']);
    const urgentSpitter = makeAsher({ id: 9821, archetype: 'spitter', x: TURRET_X - 75, y: 620, vy: 0 });
    const urgentCrawler = makeAsher({ id: 9822, archetype: 'crawler', x: TURRET_X + 75, y: 615, vy: 0 });
    urgentState.ashers = [urgentSpitter, urgentCrawler];
    const urgentBot = createExpansionBotState();

    urgentState.tick = 100;
    const u100 = chooseExpansionBotInput(urgentState, 'ashlance', urgentBot);
    expect(u100.aimX).toBe(urgentSpitter.x);
    expect(urgentBot.lastRecalcTick).toBe(100);

    urgentState.tick = 101;
    urgentCrawler.y = 675;
    const u101 = chooseExpansionBotInput(urgentState, 'ashlance', urgentBot);
    expect(urgentBot.lastRecalcTick, 'bit-8 rising edge (y>=670) must immediately invalidate cache').toBe(101);
    expect(u101.aimX).toBe(urgentCrawler.x);
    expect(u101.aimY).toBe(675);

    // 5) Cache-hit bit clearing (cachedAlertMask &= alertMask):
    //    tick 100 enemy at y=620 (mask=1) -> tick 101 pushed back to y=550 (cache hit clears bit 1 to 0)
    //    -> tick 102 re-enters y=620 -> immediate rising-edge invalidation (not delayed until tick 105)!
    const clearState = makeBotTestState('ashlance', ['ballistics-arc-pylon-beacon']);
    const clearCrawler = makeAsher({ id: 9831, x: TURRET_X - 50, y: 620, vy: 0 });
    clearState.ashers = [clearCrawler];
    const clearBot = createExpansionBotState();

    clearState.tick = 100;
    chooseExpansionBotInput(clearState, 'ashlance', clearBot);
    expect(clearBot.lastRecalcTick).toBe(100);
    expect(clearBot.cachedAlertMask).toBe(1);

    clearState.tick = 101;
    clearCrawler.y = 550;
    chooseExpansionBotInput(clearState, 'ashlance', clearBot);
    expect(clearBot.lastRecalcTick, 'tick 101 retreat to y=550 stays a cache hit').toBe(100);
    expect(clearBot.cachedAlertMask, 'cache-hit tick must clear resolved bit 1 from cachedAlertMask').toBe(0);

    clearState.tick = 102;
    clearCrawler.y = 620;
    chooseExpansionBotInput(clearState, 'ashlance', clearBot);
    expect(clearBot.lastRecalcTick, 'tick 102 re-entry into y=620 must trigger immediate rising-edge recalc').toBe(102);
    expect(clearBot.cachedAlertMask).toBe(1);
  });

  it('[R10-AUD-3 + R10-AUD-4] guards #29 bankshot & delayed_mortar against NaN aim poisoning and mirrors 0.65 heat floor & Tide 20 Law 3 in predictNextShotHeat', () => {
    // 1. [R10-AUD-3] #29 guardrail_bankshot with NaN target.vx / NaN projectileSpeed must never output or cache NaN
    const bankState = makeBotTestState('ridgebreaker', ['ballistics-guardrail-bankshot']);
    bankState.tick = 100;
    bankState.ashers = [makeAsher({ id: 9901, x: 120, y: 400, vx: Number.NaN, vy: 0 })];
    const bankBot = createExpansionBotState();
    const bankIn = chooseExpansionBotInput(bankState, 'ridgebreaker', bankBot);
    expect(Number.isFinite(bankIn.aimX), '[R10-AUD-3] #29 bankshot aimX must be finite for NaN vx').toBe(true);
    expect(Number.isFinite(bankIn.aimY), '[R10-AUD-3] #29 bankshot aimY must be finite for NaN vx').toBe(true);
    expect(Number.isFinite(bankBot.cachedAimX)).toBe(true);
    expect(Number.isFinite(bankBot.cachedAimY)).toBe(true);

    bankState.tick = 110;
    bankState.turret.spec = { ...bankState.turret.spec, projectileSpeed: Number.NaN };
    bankState.ashers = [makeAsher({ id: 9902, x: 120, y: 400, vx: 0, vy: 0 })];
    const bankIn2 = chooseExpansionBotInput(bankState, 'ridgebreaker', bankBot);
    expect(Number.isFinite(bankIn2.aimX), '[R10-AUD-3] #29 bankshot aimX must be finite for NaN projectileSpeed').toBe(true);
    expect(Number.isFinite(bankIn2.aimY), '[R10-AUD-3] #29 bankshot aimY must be finite for NaN projectileSpeed').toBe(true);

    // 2. [R10-AUD-3] delayed_mortar (cinderlob) with NaN/negative fuseSec or NaN velocity must output finite clamped forward aim
    for (const badFuse of [Number.NaN, -1]) {
      const mortarState = makeBotTestState('cinderlob', []);
      mortarState.tick = 100;
      mortarState.turret.spec = { ...mortarState.turret.spec, fuseSec: badFuse };
      mortarState.ashers = [makeAsher({ id: 9903, x: TURRET_X + 20, y: 400, vx: 20, vy: 40 })];
      const mortarBot = createExpansionBotState();
      const mIn = chooseExpansionBotInput(mortarState, 'cinderlob', mortarBot);
      expect(Number.isFinite(mIn.aimX), `mortar aimX finite for fuseSec=${String(badFuse)}`).toBe(true);
      expect(Number.isFinite(mIn.aimY), `mortar aimY finite for fuseSec=${String(badFuse)}`).toBe(true);
      expect(mIn.aimX).toBeCloseTo(TURRET_X + 30, 4);
      expect(mIn.aimY).toBeCloseTo(420, 4);
      expect(Number.isFinite(mortarBot.cachedAimX)).toBe(true);
      expect(Number.isFinite(mortarBot.cachedAimY)).toBe(true);
    }

    const mortarNanVel = makeBotTestState('cinderlob', []);
    mortarNanVel.tick = 100;
    mortarNanVel.ashers = [makeAsher({ id: 9904, x: TURRET_X + 20, y: 400, vx: Number.NaN, vy: Number.POSITIVE_INFINITY })];
    const mortarNanBot = createExpansionBotState();
    const mNanIn = chooseExpansionBotInput(mortarNanVel, 'cinderlob', mortarNanBot);
    expect(Number.isFinite(mNanIn.aimX)).toBe(true);
    expect(Number.isFinite(mNanIn.aimY)).toBe(true);
    expect(mNanIn.aimX).toBeCloseTo(TURRET_X + 20, 4);
    expect(mNanIn.aimY).toBeCloseTo(400, 4);

    // 3. [R10-AUD-4] #21 + #22 heat reduction floor (0.65) in predictNextShotHeat:
    //    ashlance (heatPerShot=12, maxHeat=100) at heat=81.2 with #21 surge active + #22 Redline:
    //    - Real sim shot heat = 12 * max(0.65, 0.65 * 0.88) = 7.80 -> 81.2 + 7.80 = 89.0 >= 88.5 hardLimitHeat -> MUST drop to tier 0!
    //    - Unpatched predicts 12 * 0.572 = 6.864 -> 88.064 < 88.5 -> wrongly fires Tier 1!
    const floorState = makeBotTestState('ashlance', ['chassis-gearshift-surge', 'chassis-redline-governor']);
    floorState.tick = 100;
    floorState.turret.heat = 81.2;
    floorState.turret.throttleTier = 1;
    floorState.expansionMods!.gearshiftSurgeActive = true;
    floorState.expansionMods!.gearshiftSurgeExpireTicks = 30;
    floorState.expansionMods!.gearshiftSurgeWindowTicks = 30;
    floorState.expansionMods!.gearshiftSurgeShotsUsed = 0;
    floorState.expansionMods!.gearshiftCooldownTicks = 60;
    floorState.ashers = [makeAsher({ id: 9910, x: TURRET_X, y: 700, vy: 0 })];
    const floorIn = chooseExpansionBotInput(floorState, 'ashlance', createExpansionBotState());
    expect(
      floorIn.throttleTier,
      '[R10-AUD-4] #21+#22 0.65 heat floor pushes Tier-1 shot (81.2 + 7.80 = 89.0) past 88.5 hardLimitHeat -> must drop to Tier 0',
    ).toBe(0);

    // 4. [R10-AUD-4] Tide 20 Ashencrown P3 Law 3 (1.18x heatPerShot) in predictNextShotHeat:
    //    ridgebreaker (heatPerShot=18, maxHeat=100) at heat=77.0 with urgent enemy at y=700:
    //    - Real Law 3 Tier-1 shot = 18 * 1.18 = 21.24 -> 77.0 + 21.24 = 98.24 >= 96.0 hardLimitHeat -> MUST drop to Tier 0!
    //    - Unpatched predicts 18 -> 95.0 < 96.0 -> wrongly fires Tier 1!
    const law3State = makeBotTestState('ridgebreaker', []);
    law3State.tide = 20;
    law3State.tick = 100;
    law3State.turret.heat = 77.0;
    law3State.turret.throttleTier = 1;
    law3State.ashers = [
      makeAsher({ id: 9911, x: TURRET_X, y: 700, vy: 0 }),
      makeAsher({
        id: 9912,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        isBoss: true,
        formIndex: 3,
        entranceComplete: true,
        x: TURRET_X,
        y: 360,
        radius: 51,
        hp: 3000,
        maxHp: 7200,
      }),
    ];
    const law3In = chooseExpansionBotInput(law3State, 'ridgebreaker', createExpansionBotState());
    expect(
      law3In.throttleTier,
      '[R10-AUD-4] Tide 20 Law 3 1.18x heat pushes ridgebreaker Tier-1 shot (77 + 21.24 = 98.24) past 96.0 -> must drop to Tier 0',
    ).toBe(0);
  });

  it('[R12-AUD-1 & R12-AUD-3] rejects NaN asher/deployable geometry and guards predictNextShotHeat missingPct clamp & NaN overheat bypass', () => {
    // 1. [R12-AUD-1] NaN asher.y must NOT pass isAsherEngageable or hijack closestThreat away from valid targets
    const nanAsherState = makeBotTestState('ridgebreaker', []);
    nanAsherState.tick = 100;
    const validTarget = makeAsher({ id: 9950, x: TURRET_X - 45, y: 500, vy: 0, hp: 200, maxHp: 200 });
    const nanYTarget = makeAsher({ id: 9951, x: TURRET_X + 90, y: Number.NaN, vy: 0, hp: 200, maxHp: 200 });
    const nanHpTarget = makeAsher({ id: 9952, x: TURRET_X + 60, y: 650, vy: 0, hp: Number.NaN, maxHp: 200 });
    nanAsherState.ashers = [nanYTarget, nanHpTarget, validTarget];
    const nanAsherIn = chooseExpansionBotInput(nanAsherState, 'ridgebreaker', createExpansionBotState());
    expect(nanAsherIn.aimX, '[R12-AUD-1] bot must aim at valid target instead of NaN-y/NaN-hp asher').toBeCloseTo(validTarget.x, 4);
    expect(nanAsherIn.aimY, '[R12-AUD-1] bot aimY must target valid enemy').toBeCloseTo(validTarget.y, 4);

    // 2. [R12-AUD-1] Out-of-range / NaN slag_mine_stake & arc_pylon MUST be rejected while valid in-range controls ARE aimed at
    //    Keep inRangeEnemy at y=550 (< PYLON_AIM_DANGER_Y=600) so imminentThreat===false and both finders actually execute!
    const safeEnemy = makeAsher({ id: 9953, x: TURRET_X, y: 550, vy: 0, hp: 200, maxHp: 200 });

    const stakeState = makeBotTestState('ridgebreaker', ['ballistics-slag-mine-stake']);
    stakeState.tick = 100;
    stakeState.turret.spec = { ...stakeState.turret.spec, range: 340 };
    stakeState.ashers = [safeEnemy];
    // Positive control: valid in-range stake at (TURRET_X + 25, 540) IS aimed at
    stakeState.deployables = [
      {
        id: 8800,
        kind: 'slag_mine_stake',
        x: TURRET_X + 25,
        y: 540,
        radius: 14,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const stakeCtrlIn = chooseExpansionBotInput(stakeState, 'ridgebreaker', createExpansionBotState());
    expect(stakeCtrlIn.aimX, '[R12-AUD-1] positive control: valid in-range slag_mine_stake must be aimed at').toBeCloseTo(TURRET_X + 25, 4);
    expect(stakeCtrlIn.aimY).toBeCloseTo(540, 4);

    // Corrupted out-of-range stake (y=490 -> dist ~371 > range 340, dist to enemy 65 <= 86.25) with radius=NaN,
    // plus NaN remainingTicks / NaN actionCooldownTicks MUST all be rejected -> falls back to safeEnemy
    stakeState.deployables = [
      {
        id: 8801,
        kind: 'slag_mine_stake',
        x: TURRET_X + 25,
        y: 490,
        radius: Number.NaN,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
      {
        id: 8811,
        kind: 'slag_mine_stake',
        x: TURRET_X + 25,
        y: 540,
        radius: 14,
        permanent: false,
        remainingTicks: Number.NaN,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
      {
        id: 8812,
        kind: 'slag_mine_stake',
        x: TURRET_X + 25,
        y: 540,
        radius: 14,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: Number.NaN,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const stakeIn = chooseExpansionBotInput(stakeState, 'ridgebreaker', createExpansionBotState());
    expect(stakeIn.aimX, '[R12-AUD-1] NaN-radius/NaN-timer slag_mine_stake must be rejected').toBeCloseTo(safeEnemy.x, 4);
    expect(stakeIn.aimY).toBeCloseTo(safeEnemy.y, 4);

    const pylonState = makeBotTestState('ridgebreaker', ['ballistics-arc-pylon-beacon']);
    pylonState.tick = 100;
    pylonState.turret.spec = { ...pylonState.turret.spec, range: 340 };
    pylonState.ashers = [safeEnemy];
    // Positive control: valid in-range arc_pylon at (TURRET_X + 25, 540) IS aimed at
    pylonState.deployables = [
      {
        id: 8809,
        kind: 'arc_pylon',
        x: TURRET_X + 25,
        y: 540,
        radius: 14,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const pylonCtrlIn = chooseExpansionBotInput(pylonState, 'ridgebreaker', createExpansionBotState());
    expect(pylonCtrlIn.aimX, '[R12-AUD-1] positive control: valid in-range arc_pylon must be aimed at').toBeCloseTo(TURRET_X + 25, 4);
    expect(pylonCtrlIn.aimY).toBeCloseTo(540, 4);

    pylonState.deployables = [
      {
        id: 8802,
        kind: 'arc_pylon',
        x: TURRET_X + 25,
        y: 490,
        radius: Number.NaN,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
      {
        id: 8821,
        kind: 'arc_pylon',
        x: TURRET_X + 25,
        y: 540,
        radius: 14,
        permanent: false,
        remainingTicks: Number.NaN,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
      {
        id: 8822,
        kind: 'arc_pylon',
        x: TURRET_X + 25,
        y: 540,
        radius: 14,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: Number.NaN,
        hp: 0,
        maxHp: 0,
        createdAtTick: 50,
        side: 0,
      },
    ];
    const pylonIn = chooseExpansionBotInput(pylonState, 'ridgebreaker', createExpansionBotState());
    expect(pylonIn.aimX, '[R12-AUD-1] NaN-radius/NaN-timer arc_pylon must be rejected').toBeCloseTo(safeEnemy.x, 4);
    expect(pylonIn.aimY).toBeCloseTo(safeEnemy.y, 4);

    // 3. [R12-AUD-3] predictNextShotHeat clamps missingPct to [0, 10] when state.hp < 0
    //    With heat=50, maxHeat=100, heatPerShot=15, missingHpHeatPer10Pct=0.2:
    //    clamped missingPct=10 -> predicted = 15 * 3 = 45 -> 50 + 45 = 95 < 96 (stays Tier 1!)
    //    unclamped hp=-500 -> missingPct=60 -> predicted = 15 * 13 = 195 -> drops to Tier 0!
    const clampState = makeBotTestState('ridgebreaker', []);
    clampState.tick = 100;
    clampState.maxHp = 100;
    clampState.hp = -500;
    clampState.cardMods.missingHpHeatPer10Pct = 0.2;
    clampState.turret.spec = { ...clampState.turret.spec, maxHeat: 100, heatPerShot: 15 };
    clampState.turret.heat = 50;
    clampState.turret.throttleTier = 1;
    clampState.ashers = [makeAsher({ id: 9954, x: TURRET_X, y: 700, vy: 0 })];
    const clampIn = chooseExpansionBotInput(clampState, 'ridgebreaker', createExpansionBotState());
    expect(
      clampIn.throttleTier,
      '[R12-AUD-3] missingPct must clamp at 10 when state.hp < 0 (50 + 45 = 95 < 96 keeps Tier 1)',
    ).toBe(1);

    // 4. [R12-AUD-3] NaN / out-of-range / overflow expansion multipliers must NEVER bypass #22 overheat guard
    const nanHeatState = makeBotTestState('ashlance', ['chassis-gearshift-surge', 'chassis-redline-governor']);
    nanHeatState.tick = 100;
    nanHeatState.turret.heat = 82;
    nanHeatState.turret.throttleTier = 1;
    nanHeatState.expansionMods!.gearshiftSurgeActive = true;
    nanHeatState.expansionMods!.gearshiftSurgeExpireTicks = 30;
    nanHeatState.expansionMods!.gearshiftSurgeWindowTicks = 30;
    nanHeatState.expansionMods!.gearshiftSurgeShotsUsed = 0;
    nanHeatState.expansionMods!.gearshiftCooldownTicks = 60;
    nanHeatState.expansionMods!.gearshiftSurgeHeatMult = Number.NaN;
    nanHeatState.ashers = [makeAsher({ id: 9955, x: TURRET_X, y: 700, vy: 0 })];
    const nanHeatIn = chooseExpansionBotInput(nanHeatState, 'ashlance', createExpansionBotState());
    expect(
      nanHeatIn.throttleTier,
      '[R12-AUD-3] NaN gearshiftSurgeHeatMult must not bypass #22 overheat guard',
    ).toBe(0);

    // Huge finite staleMult (1e308) * govMult (10) must clamp to SSOT bounds (never overflow to +Inf -> 0.65x discount!)
    const overflowState = makeBotTestState('ashlance', ['chassis-gearshift-surge', 'chassis-redline-governor']);
    overflowState.tick = 100;
    overflowState.turret.heat = 75;
    overflowState.turret.throttleTier = 1;
    overflowState.expansionMods!.sameTierFiringTicks = 200;
    overflowState.expansionMods!.gearshiftCooldownTicks = 60;
    overflowState.expansionMods!.gearshiftStaleHeatMult = 1e308;
    overflowState.expansionMods!.redlineGovHeatMult = 10;
    overflowState.ashers = [makeAsher({ id: 9957, x: TURRET_X, y: 700, vy: 0 })];
    const overflowIn = chooseExpansionBotInput(overflowState, 'ashlance', createExpansionBotState());
    expect(
      overflowIn.holdFire,
      '[R12-AUD-3] huge stale*gov heat multiplier must fail closed (never collapse to 0.65x floor)',
    ).toBe(false);
    expect(overflowIn.throttleTier).toBe(0);

    // shackleActiveHeatMult=0 must clamp to SSOT [1, 10] (never zero out shot heat after the 0.65 floor!)
    const zeroShackleState = makeBotTestState('ashlance', ['ballistics-pain-shackle', 'chassis-redline-governor']);
    zeroShackleState.tick = 100;
    zeroShackleState.turret.heat = 84;
    zeroShackleState.turret.throttleTier = 1;
    zeroShackleState.expansionMods!.shackleActiveHeatMult = 0;
    zeroShackleState.painShackles = [{ id: 1, aId: 9958, bId: 9959, remainingTicks: 60, maxTicks: 60 }];
    zeroShackleState.ashers = [makeAsher({ id: 9958, x: TURRET_X, y: 700, vy: 0 })];
    const zeroShackleIn = chooseExpansionBotInput(zeroShackleState, 'ashlance', createExpansionBotState());
    expect(
      zeroShackleIn.holdFire,
      '[R12-AUD-3] shackleActiveHeatMult=0 must clamp to >=1.0 so #22 overheat guard still triggers',
    ).toBe(false);
    expect(zeroShackleIn.throttleTier).toBe(0);

    const nanCardModState = makeBotTestState('ashlance', ['chassis-redline-governor']);
    nanCardModState.tick = 100;
    nanCardModState.turret.heat = 86;
    nanCardModState.turret.throttleTier = 1;
    nanCardModState.cardMods.missingHpHeatPer10Pct = Number.NaN;
    nanCardModState.ashers = [makeAsher({ id: 9956, x: TURRET_X, y: 700, vy: 0 })];
    const nanCardModIn = chooseExpansionBotInput(nanCardModState, 'ashlance', createExpansionBotState());
    expect(
      nanCardModIn.holdFire,
      '[R12-AUD-3] NaN missingHpHeatPer10Pct at heat=86 under #22 must fail closed (holdFire=false, tier=0)',
    ).toBe(false);
    expect(nanCardModIn.throttleTier).toBe(0);
  });

  it('[R15-AUD-1] #22/#23 NaN redlineGovForcedOverheatRatio / quenchMaxVentHeat / quenchMinVentHeat fall back cleanly instead of paralyzing bot at 0% heat', () => {
    // 1) #22 NaN redlineGovForcedOverheatRatio at 0% heat must NOT paralyze holdFire=false, tier=0
    const govNanZero = makeBotTestState('ashlance', ['chassis-redline-governor']);
    govNanZero.tick = 100;
    govNanZero.turret.heat = 0;
    govNanZero.turret.throttleTier = 2;
    govNanZero.expansionMods!.redlineGovForcedOverheatRatio = Number.NaN;
    govNanZero.ashers = [makeAsher({ id: 9971, x: TURRET_X, y: 400, vy: 0 })];
    const govNanZeroIn = chooseExpansionBotInput(govNanZero, 'ashlance', createExpansionBotState());
    expect(
      govNanZeroIn.holdFire,
      '[R15-AUD-1] #22 NaN redlineGovForcedOverheatRatio at 0% heat must fall back to 0.90 and keep firing',
    ).toBe(true);
    expect(govNanZeroIn.throttleTier).toBeGreaterThan(0);

    // 2) #22 NaN redlineGovForcedOverheatRatio inside Redline must still apply 0.88x heat discount (1670)
    const govNanRedline = makeBotTestState('ashlance', ['chassis-redline-governor']);
    govNanRedline.tick = 100;
    govNanRedline.turret.spec = { ...govNanRedline.turret.spec, maxHeat: 100, heatPerShot: 10 };
    govNanRedline.turret.heat = 79;
    govNanRedline.turret.throttleTier = 1;
    govNanRedline.expansionMods!.redlineGovForcedOverheatRatio = Number.NaN;
    govNanRedline.ashers = [makeAsher({ id: 9972, x: TURRET_X, y: 700, vy: 0 })];
    const govNanRedlineIn = chooseExpansionBotInput(govNanRedline, 'ashlance', createExpansionBotState());
    expect(
      govNanRedlineIn.holdFire && (govNanRedlineIn.throttleTier ?? 0) >= 1,
      '[R15-AUD-1] #22 NaN redlineGovForcedOverheatRatio at heat=79 must preserve 0.88x Redline heat discount (79+8.8 < 88.5)',
    ).toBe(true);

    // 3) #23 + #22 NaN quenchMaxVentHeat / quenchMinVentHeat must fall back cleanly instead of poisoning expectedQuenchVent -> NaN
    const quenchNan = makeBotTestState('ashlance', ['chassis-quench-discharge', 'chassis-redline-governor']);
    quenchNan.tick = 100;
    quenchNan.turret.heat = 75;
    quenchNan.turret.throttleTier = 1;
    quenchNan.expansionMods!.quenchMaxVentHeat = Number.NaN;
    quenchNan.expansionMods!.quenchMinVentHeat = Number.NaN;
    quenchNan.ashers = [
      makeAsher({ id: 9973, x: TURRET_X - 20, y: 740, vy: 0 }),
      makeAsher({ id: 9974, x: TURRET_X, y: 740, vy: 0 }),
      makeAsher({ id: 9975, x: TURRET_X + 20, y: 740, vy: 0 }),
    ];
    const quenchNanIn = chooseExpansionBotInput(quenchNan, 'ashlance', createExpansionBotState());
    expect(
      quenchNanIn.holdFire,
      '[R15-AUD-1] #23 NaN quenchMaxVentHeat/quenchMinVentHeat must fall back cleanly and keep firing on quench',
    ).toBe(true);
  });

  it('[Post-Merge Audit #3b] aligns bot fallback defaults for #23 (340u=255px/12deg/22) and #21 (132t/1.30x) with main SSOT', () => {
    // When quenchRangeRoadUnits/quenchConeHalfAngleDeg are NaN/0, fallback must be 340u (255px) / 12deg (not stale 420u=315px / 20deg):
    // an enemy at y = 550 (dist = 310px, radius=15 -> outside 255+15=270px, inside stale 315+15=330px) MUST NOT trigger Tier-0 quench!
    const qFallback = makeBotTestState('ashrain', ['chassis-quench-discharge']);
    qFallback.turret.throttleTier = 2;
    qFallback.turret.heat = 68;
    qFallback.expansionMods!.quenchCooldownTicks = 0;
    qFallback.expansionMods!.quenchRangeRoadUnits = Number.NaN;
    qFallback.expansionMods!.quenchConeHalfAngleDeg = Number.NaN;
    qFallback.ashers = [makeAsher({ id: 9981, x: TURRET_X, y: 550, vy: 0, radius: 15, hp: 300, maxHp: 300 })];
    const qIn = chooseExpansionBotInput(qFallback, 'ashrain', createExpansionBotState());
    expect(
      qIn.throttleTier,
      '#23 NaN quenchRangeRoadUnits fallback must use 340u (255px), so enemy at dist=310px must NOT trigger Tier-0 quench',
    ).toBeGreaterThanOrEqual(2);
  });

  it('[R33 Audit P1-1 & P1-2] fails closed on Infinity bulkheadInvulnTicksLeft and keeps #23 quench / #16 vent barrier consistent across throttle step-down', () => {
    // 1) P1-1: Infinity bulkheadInvulnTicksLeft must fail closed (false) matching core sim, NOT wipe #25 slagBleedHoldTicksLeft
    const infBulkhead = makeBotTestState('ashlance', [
      'chassis-slag-bleed-cooler',
      'survival-emergency-bulkhead',
    ]);
    infBulkhead.turret.heat = 95;
    infBulkhead.turret.throttleTier = 2;
    infBulkhead.expansionMods!.bulkheadInvulnTicksLeft = Number.POSITIVE_INFINITY;
    infBulkhead.ashers = [makeAsher({ id: 9991, x: TURRET_X, y: 350, vy: 0, hp: 300, maxHp: 300 })];
    const infBot = createExpansionBotState();
    infBot.slagBleedHoldTicksLeft = 10;
    const infIn = chooseExpansionBotInput(infBulkhead, 'ashlance', infBot);
    expect(
      infIn.holdFire,
      'Infinity bulkheadInvulnTicksLeft must fail closed and keep #25 Slag Bleed passive vent hold',
    ).toBe(false);
    expect(
      infBot.slagBleedHoldTicksLeft,
      'Infinity bulkheadInvulnTicksLeft must NOT zero out slagBleedHoldTicksLeft',
    ).toBe(9);

    // 2a) P1-2a: #22 + #23 step-down from Tier 1 -> Tier 0 (quenchReady, threat outside cone) must recompute expectedQuenchVent
    // so post-quench effectiveHeat + T0 shot stays well below hardLimitHeat and does NOT falsely drop holdFire=false
    const qStepDown = makeBotTestState('ashlance', [
      'chassis-quench-discharge',
      'chassis-redline-governor',
    ]);
    qStepDown.turret.throttleTier = 1;
    qStepDown.turret.heat = 83;
    qStepDown.expansionMods!.quenchCooldownTicks = 0;
    // Far enemy outside #23 340u (255px) cone so threatInCone === false, forcing step-down via hardLimitHeat=88.5
    qStepDown.ashers = [makeAsher({ id: 9992, x: TURRET_X, y: 300, vy: 0, hp: 500, maxHp: 500 })];
    const qStepIn = chooseExpansionBotInput(qStepDown, 'ashlance', createExpansionBotState());
    expect(qStepIn.throttleTier, 'step-down enters Tier 0 emergency quench').toBe(0);
    expect(
      qStepIn.holdFire,
      'recomputed post-quench heat (83 - 22 + ~5.5 = 66.5 < 88.5) must NOT falsely drop holdFire=false',
    ).toBe(true);

    // 2b) P1-2b: #16 + #23 with ventBarrierPending && !hasUrgent MUST NOT step down to Tier 0 and disarm #16 ventBarrierArmed
    const qProtect16 = makeBotTestState('mawbore', [
      'survival-emergency-purge-shield',
      'chassis-quench-discharge',
      'chassis-choke-bore-sabot',
    ]);
    qProtect16.turret.throttleTier = 1;
    // Set custom ventBarrierMinPeakHeat=75 (ventArmPct=76%) so heat=74% has quenchReady=true (>=60%) AND ventBarrierPending=true (<76% without early return)
    // With #32 choke-bore (+28% heat/shot, hardLimitRatio=0.90 => hardLimitHeat=90): 74 + 16.2*1.28 = 94.74 >= 90 triggers step-down!
    qProtect16.cardMods.ventBarrierMinPeakHeat = 75;
    qProtect16.turret.heat = 74;
    qProtect16.cardMods.ventBarrierArmed = true;
    qProtect16.cardMods.ventBarrierHp = 0;
    qProtect16.expansionMods!.quenchCooldownTicks = 0;
    qProtect16.ashers = [makeAsher({ id: 9993, x: TURRET_X, y: 260, vy: 0, hp: 500, maxHp: 500 })];
    const qProtIn = chooseExpansionBotInput(qProtect16, 'mawbore', createExpansionBotState());
    expect(
      qProtIn.throttleTier,
      'protecting pending #16 vent barrier MUST NOT drop to Tier 0 and fire accidental #23 Quench',
    ).toBeGreaterThanOrEqual(1);
    expect(
      qProtIn.holdFire,
      'when Tier 1 shot would breach hardLimitHeat under #16 protection, release fire cleanly at Tier >= 1',
    ).toBe(false);
  });

  it('[R37 Audit P1-3] fails closed on Infinity timers/barriers in expansion bot (#54 buyout, #49 empower, #21 surge)', () => {
    // 1) #54 ventBarrierHp = +Infinity during criticalBreach must fail closed (matching core sim consumed=0/cancelled=false), NOT force Tier 3 at 97% heat
    const inf54 = makeBotTestState('ridgebreaker', []);
    inf54.tide = 5;
    expect(
      applyUpgradeCard(inf54, 'survival-thermal-shield-capacitor', [
        ...ALL_IMPLEMENTED_UPGRADE_CARDS,
        ...BATCH4_EXPANSION_CARDS,
      ]),
    ).toBe(true);
    inf54.cardMods.ventBarrierHp = Number.POSITIVE_INFINITY;
    inf54.turret.heat = inf54.turret.spec.maxHeat * 0.97;
    inf54.ashers = [makeAsher({ id: 99981, x: TURRET_X, y: 760, vy: 50, hp: 300, maxHp: 300 })];
    const inf54In = chooseExpansionBotInput(inf54, 'ridgebreaker', createExpansionBotState());
    expect(
      inf54In.throttleTier,
      '#54 +Infinity ventBarrierHp must fail closed (no buyout push into Tier 3 overheat)',
    ).toBeLessThan(3);

    // 2) #49 aegisEmpoweredRemainingTicks = +Infinity with 0 barrier must fail closed (drop to Tier 0 to forge shield, not push Tier 3)
    const inf49 = makeBotTestState('ashlance', ['survival-aegis-discharge']);
    inf49.turret.heat = 40;
    inf49.cardMods.ventBarrierHp = 0;
    inf49.expansionMods!.aegisEmpoweredRemainingTicks = Number.POSITIVE_INFINITY;
    inf49.expansionMods!.aegisEmpoweredShotsLeft = 2;
    inf49.ashers = [makeAsher({ id: 99982, x: TURRET_X, y: 360, vy: 0, hp: 400, maxHp: 400 })];
    const inf49In = chooseExpansionBotInput(inf49, 'ashlance', createExpansionBotState());
    expect(
      inf49In.throttleTier,
      '#49 +Infinity aegisEmpoweredRemainingTicks must fail closed and drop to Tier 0 for shield forging',
    ).toBe(0);

    // 3) #21 gearshiftSurgeExpireTicks = +Infinity with stale heat must NOT falsely apply 0.65x surge discount in bot heat prediction
    const inf21 = makeBotTestState('ashlance', ['chassis-gearshift-surge', 'chassis-redline-governor']);
    inf21.turret.heat = 79;
    inf21.turret.throttleTier = 1;
    inf21.expansionMods!.gearshiftSurgeActive = true;
    inf21.expansionMods!.gearshiftSurgeExpireTicks = Number.POSITIVE_INFINITY;
    inf21.expansionMods!.gearshiftSurgeWindowTicks = Number.POSITIVE_INFINITY;
    inf21.expansionMods!.gearshiftCooldownTicks = 60;
    inf21.expansionMods!.sameTierFiringTicks = 140; // stale 1.30x! At heat=79: 79 + 11.2*1.30 = 93.56 >= 88.5 (must drop from T1 -> T0 or stop!)
    inf21.ashers = [makeAsher({ id: 99983, x: TURRET_X, y: 360, vy: 0, hp: 400, maxHp: 400 })];
    const inf21In = chooseExpansionBotInput(inf21, 'ashlance', createExpansionBotState());
    expect(
      inf21In.throttleTier === 0 || inf21In.holdFire === false,
      '#21 +Infinity surge timers must fail closed so bot accounts for 1.30x stale heat instead of fake 0.65x surge',
    ).toBe(true);
  });

  it('[Post-#350 Bot Fidelity] fixes #25 deep vent window & 45% early resume, #31 ashrain far-armored swap & redline T1/Furnace guard, #57 mawbore lateral stake flick, and #57+#37 ashlance column diversion', () => {
    // 1) #25 Slag Bleed: deliberate vent at heat=95 commits a full post-recovery vent window (>= 60 ticks to amortize
    // fireCooldown + 9t activation delay), then exits early once heatRatio cools to <= 0.45 with reentry cooldown active
    const sbDeep = makeBotTestState('ashlance', ['chassis-slag-bleed-cooler']);
    sbDeep.turret.heat = 95;
    sbDeep.turret.throttleTier = 1;
    sbDeep.turret.fireCooldown = 0;
    sbDeep.ashers = [makeAsher({ id: 99951, x: TURRET_X, y: 400, vy: 0, hp: 500, maxHp: 500 })];
    const sbBot = createExpansionBotState();
    const sbIn = chooseExpansionBotInput(sbDeep, 'ashlance', sbBot);
    expect(sbIn.holdFire, '#25 deliberate vent at heat=95 must pause fire').toBe(false);
    expect(
      sbBot.slagBleedHoldTicksLeft,
      '#25 deliberate vent must commit a deep post-delay vent hold (>= 60 ticks) to amortize cooldown+delay',
    ).toBeGreaterThanOrEqual(60);
    // Once heatRatio drops to <= 0.45, bot must immediately resume fire and clear remaining hold with reentry cooldown
    sbDeep.turret.heat = 45;
    const sbResumeIn = chooseExpansionBotInput(sbDeep, 'ashlance', sbBot);
    expect(sbResumeIn.holdFire, '#25 vent hold must exit early once heatRatio <= 0.45').toBe(true);
    expect(sbBot.slagBleedHoldTicksLeft).toBe(0);
    expect(sbBot.slagVentCooldownTicks).toBeGreaterThan(0);

    // #25 non-finite fireCooldown (NaN / +Infinity) must fail closed to 0 recovery ticks instead of poisoning slagBleedHoldTicksLeft
    for (const badCd of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const sbEarlyBad = makeBotTestState('ashlance', ['chassis-slag-bleed-cooler']);
      sbEarlyBad.turret.heat = 95;
      sbEarlyBad.turret.fireCooldown = badCd;
      sbEarlyBad.ashers = [makeAsher({ id: 999511, x: TURRET_X, y: 400, vy: 0, hp: 500, maxHp: 500 })];
      const sbEarlyBot = createExpansionBotState();
      const sbEarlyIn = chooseExpansionBotInput(sbEarlyBad, 'ashlance', sbEarlyBot);
      expect(sbEarlyIn.holdFire).toBe(false);
      expect(Number.isFinite(sbEarlyBot.slagBleedHoldTicksLeft)).toBe(true);
      expect(sbEarlyBot.slagBleedHoldTicksLeft).toBeGreaterThanOrEqual(60);
      expect(sbEarlyBot.slagBleedHoldTicksLeft).toBeLessThanOrEqual(90);
    }

    // 2) #31 Casing Bypass on ashrain: must NOT abandon close unshielded crawler (y=520) for distant unshielded armored (y=200),
    // and must stay in Tier 1 (100% dmg) instead of paying Tier 2 (-10% tax) at heat=74 on unprotected targets
    const cbAsh = makeBotTestState('ashrain', ['ballistics-casing-bypass']);
    cbAsh.turret.heat = 74;
    cbAsh.turret.throttleTier = 1;
    cbAsh.ashers = [
      makeAsher({ id: 99952, x: TURRET_X - 70, y: 520, vy: 0, hp: 180, maxHp: 180, armor: 0, shield: 0 }),
      makeAsher({ id: 99953, x: TURRET_X + 90, y: 200, vy: 0, hp: 300, maxHp: 300, armor: 60, shield: 0, archetype: 'armored' }),
    ];
    const cbIn = chooseExpansionBotInput(cbAsh, 'ashrain', createExpansionBotState());
    expect(cbIn.aimY, '#31 ashrain must focus closer swarm (y=520) instead of far unshielded armored (y=200)').toBeCloseTo(520, 0);
    expect(cbIn.throttleTier, '#31 unprotected target at heat=74 must use Tier 1 (100% dmg) instead of Tier 2 (-10% tax)').toBe(1);

    // #24 Furnace Overpressure + #31 Casing Bypass against unprotected target at heat=55 (< 66%) must NOT force Tier 3
    // (avoids #24 +3 deg spread & premature low-stack furnaceHeatAccum push AND #31 -10% Tier 2/3 tax)
    const cbFurnace = makeBotTestState('ridgebreaker', ['chassis-furnace-overpressure', 'ballistics-casing-bypass']);
    cbFurnace.turret.heat = 55;
    cbFurnace.turret.throttleTier = 1;
    cbFurnace.ashers = [makeAsher({ id: 999531, x: TURRET_X, y: 380, vy: 0, hp: 300, maxHp: 300, armor: 0, shield: 0 })];
    const cbFurnaceIn = chooseExpansionBotInput(cbFurnace, 'ridgebreaker', createExpansionBotState());
    expect(cbFurnaceIn.holdFire).toBe(true);
    expect(cbFurnaceIn.throttleTier, '#24+#31 unprotected at heat=55 must select Tier 1, never Tier 3').toBe(1);

    // 3) #57 Slag Mine Stake on mawbore: must NOT flick laterally off center threat (y=550) to shoot a 1-enemy off-axis stake
    const stakeMaw = makeBotTestState('mawbore', ['ballistics-slag-mine-stake']);
    stakeMaw.turret.heat = 40;
    stakeMaw.ashers = [
      makeAsher({ id: 99954, x: TURRET_X, y: 550, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99955, x: TURRET_X + 100, y: 360, vy: 0, hp: 200, maxHp: 200 }),
    ];
    stakeMaw.deployables = [
      {
        id: 99959,
        kind: 'slag_mine_stake',
        x: TURRET_X + 95,
        y: 360,
        radius: 12,
        permanent: false,
        remainingTicks: 300,
        maxTicks: 300,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 0,
        side: 0,
      },
    ];
    const stakeIn = chooseExpansionBotInput(stakeMaw, 'mawbore', createExpansionBotState());
    expect(stakeIn.aimX, '#57 mawbore must stay on center front-line threat instead of flicking to 1-enemy off-axis stake').toBeCloseTo(TURRET_X, 0);
    expect(stakeIn.aimY).toBeCloseTo(550, 0);

    // 4) #57 + #37 on ashlance: must NOT abandon a 4-enemy center pierce column for a 1-enemy lateral #57 burn zone,
    // while still firing at a 3-enemy packed armed burn zone
    const lanceCol = makeBotTestState('ashlance', ['ballistics-slag-mine-stake', 'ballistics-scorch-fuel-air']);
    lanceCol.tick = 120;
    lanceCol.turret.heat = 50;
    lanceCol.ashers = [
      makeAsher({ id: 99961, x: TURRET_X, y: 520, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99962, x: TURRET_X, y: 460, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99963, x: TURRET_X, y: 400, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99964, x: TURRET_X, y: 340, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99965, x: TURRET_X + 105, y: 440, vy: 0, hp: 300, maxHp: 300 }),
    ];
    lanceCol.burnZones = [
      { id: 99970, x: TURRET_X + 105, y: 440, radius: 70, dps: 18, armorShred: 0.25, remainingTicks: 120, maxTicks: 150, createdAtTick: 60 },
    ];
    const lanceColIn = chooseExpansionBotInput(lanceCol, 'ashlance', createExpansionBotState());
    expect(lanceColIn.aimX, '#57+#37 ashlance must preserve 4-enemy center pierce column over 1-enemy lateral burn zone').toBeCloseTo(TURRET_X, 0);

    // Packed 3-enemy armed burn zone SHOULD be detonated even on ashlance
    lanceCol.ashers.push(
      makeAsher({ id: 99966, x: TURRET_X + 120, y: 430, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99967, x: TURRET_X + 90, y: 455, vy: 0, hp: 300, maxHp: 300 }),
    );
    const lancePackIn = chooseExpansionBotInput(lanceCol, 'ashlance', createExpansionBotState());
    expect(lancePackIn.aimX, '#57+#37 ashlance must detonate 3-enemy packed armed burn zone').toBeGreaterThan(TURRET_X + 60);
  });

  it('[R41 Audit P1-1/P1-2/P2-4 Bot] guards NaN/Infinity in #37 grace/burnZones, #30 vacuumLanes, #59 weldLastFireTick, and hoists #37 zone blastCount O(Z*N)', () => {
    // 1) [P2-4] #37 NaN fuelAirArmingGraceTicks must fall back to 15t grace and skip unarmed age-0 burn zone (aim at closer main threat instead)
    const faNan = makeBotTestState('ashrain', ['ballistics-slag-mine-stake', 'ballistics-scorch-fuel-air']);
    faNan.tick = 200;
    faNan.expansionMods!.fuelAirArmingGraceTicks = Number.NaN;
    faNan.ashers = [
      makeAsher({ id: 99971, x: TURRET_X - 80, y: 520, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99972, x: TURRET_X + 100, y: 360, vy: 0, hp: 300, maxHp: 300 }),
    ];
    faNan.burnZones = [
      { id: 99973, x: TURRET_X + 100, y: 360, radius: 70, dps: 25, armorShred: 0.25, remainingTicks: 120, maxTicks: 150, createdAtTick: 200 },
    ];
    const faNanIn = chooseExpansionBotInput(faNan, 'ashrain', createExpansionBotState());
    expect(
      faNanIn.aimX,
      '#37 NaN graceTicks must fall back to 15t and skip age-0 unarmed burn zone',
    ).toBeCloseTo(TURRET_X - 80, 0);

    // #37 +Infinity burnZone.remainingTicks must fail closed and NOT dominate with score=+Infinity
    faNan.expansionMods!.fuelAirArmingGraceTicks = 15;
    faNan.burnZones = [
      { id: 99974, x: TURRET_X + 100, y: 360, radius: 70, dps: 25, armorShred: 0.25, remainingTicks: Number.POSITIVE_INFINITY, maxTicks: 150, createdAtTick: 100 },
    ];
    const faInfIn = chooseExpansionBotInput(faNan, 'ashrain', createExpansionBotState());
    expect(
      faInfIn.aimX,
      '#37 +Infinity burnZone.remainingTicks must fail closed and ignore corrupted zone',
    ).toBeCloseTo(TURRET_X - 80, 0);

    // #37 hoisted O(Z*N) blastCount parity on dense wave (100 ashers x 12 overlapping armed zones)
    const faDense = makeBotTestState('ashrain', ['ballistics-slag-mine-stake', 'ballistics-scorch-fuel-air']);
    faDense.tick = 200;
    faDense.ashers = [];
    for (let i = 0; i < 80; i += 1) {
      faDense.ashers.push(
        makeAsher({ id: 99100 + i, x: TURRET_X - 110 + (i % 8) * 6, y: 360 + Math.floor(i / 8) * 6, vy: 0, hp: 300, maxHp: 300 }),
      );
    }
    for (let i = 0; i < 20; i += 1) {
      faDense.ashers.push(
        makeAsher({ id: 99200 + i, x: TURRET_X + 100 + (i % 4) * 5, y: 400 + Math.floor(i / 4) * 5, vy: 0, hp: 300, maxHp: 300 }),
      );
    }
    faDense.burnZones = [];
    for (let z = 0; z < 11; z += 1) {
      faDense.burnZones.push({
        id: 99300 + z, x: TURRET_X + 100, y: 400, radius: 60, dps: 25, armorShred: 0.25, remainingTicks: 100, maxTicks: 150, createdAtTick: 100,
      });
    }
    faDense.burnZones.push({
      id: 99311, x: TURRET_X - 90, y: 390, radius: 60, dps: 25, armorShred: 0.25, remainingTicks: 100, maxTicks: 150, createdAtTick: 100,
    });
    const faDenseIn = chooseExpansionBotInput(faDense, 'ashrain', createExpansionBotState());
    expect(faDenseIn.aimX, 'hoisted O(Z*N) burn-zone scan must select denser 80-enemy cluster zone').toBeLessThan(TURRET_X - 50);

    // 2) [P1-1 Bot] #30 NaN remainingTicks vacuum lane must fail closed and NOT pull aim off closer threat
    // Spread 3 non-Boss in-lane enemies horizontally by 32px (> radius 14 + 10 = 24px ray tolerance) to isolate findVacuumLaneTarget from findSkewerAlignedTarget
    const vacNan = makeBotTestState('ashlance', ['ballistics-vacuum-slipstream']);
    vacNan.ashers = [
      makeAsher({ id: 99975, x: TURRET_X - 90, y: 520, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99976, x: TURRET_X + 68, y: 340, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99977, x: TURRET_X + 100, y: 340, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99978, x: TURRET_X + 132, y: 340, vy: 0, hp: 300, maxHp: 300 }),
    ];
    // Positive control: finite active lane DOES pull aim to the 3-enemy lane cluster
    vacNan.vacuumLanes = [
      { id: 99979, x0: TURRET_X + 100, y0: 250, x1: TURRET_X + 100, y1: 400, halfWidthPx: 40, remainingTicks: 90, maxTicks: 156, createdAtTick: 0 },
    ];
    const vacOkIn = chooseExpansionBotInput(vacNan, 'ashlance', createExpansionBotState());
    expect(vacOkIn.aimX, 'positive control: valid active vacuum lane pulls aim').toBeCloseTo(TURRET_X + 100, 0);
    // Negative control: corrupted NaN remainingTicks lane MUST fail closed back to closer threat (TURRET_X - 90)
    vacNan.vacuumLanes = [
      { id: 99979, x0: TURRET_X + 100, y0: 250, x1: TURRET_X + 100, y1: 400, halfWidthPx: 40, remainingTicks: Number.NaN, maxTicks: 156, createdAtTick: 0 },
    ];
    const vacNanIn = chooseExpansionBotInput(vacNan, 'ashlance', createExpansionBotState());
    expect(vacNanIn.aimX, '#30 NaN lane remainingTicks must fail closed').toBeCloseTo(TURRET_X - 90, 0);

    // 3) [P1-2 Bot] #59 +Infinity weldLastFireTick must be treated as stale (weldFireStale=true) so #25 does NOT hold cease-fire
    const weldInf = makeBotTestState('ashrain', ['chassis-slag-bleed-cooler', 'survival-weld-drone-bay']);
    weldInf.tick = 500;
    weldInf.turret.heat = 78;
    weldInf.ashers = [
      makeAsher({ id: 99980, x: TURRET_X - 30, y: DEFENSE_LINE_Y - 110, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99981, x: TURRET_X + 30, y: DEFENSE_LINE_Y - 120, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99982, x: TURRET_X - 10, y: DEFENSE_LINE_Y - 130, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99983, x: TURRET_X + 10, y: DEFENSE_LINE_Y - 140, vy: 0, hp: 300, maxHp: 300 }),
    ];
    // Positive control: fresh weldLastFireTick=490 allows #25 packed-band cease-fire
    weldInf.expansionMods!.weldLastFireTick = 490;
    const weldFreshBot = createExpansionBotState();
    const weldFreshIn = chooseExpansionBotInput(weldInf, 'ashrain', weldFreshBot);
    expect(weldFreshIn.holdFire, 'positive control: fresh weldLastFireTick allows #25 band vent').toBe(false);
    expect(weldFreshBot.slagBleedHoldTicksLeft).toBeGreaterThan(0);
    // Negative control: +Infinity weldLastFireTick MUST fail closed as stale (weldFireStale=true) and keep firing
    weldInf.expansionMods!.weldLastFireTick = Number.POSITIVE_INFINITY;
    const weldInfBot = createExpansionBotState();
    const weldInfIn = chooseExpansionBotInput(weldInf, 'ashrain', weldInfBot);
    expect(
      weldInfIn.holdFire,
      '#59 +Infinity weldLastFireTick must be treated as stale so bot resumes firing instead of pausing for #25',
    ).toBe(true);
    expect(weldInfBot.slagBleedHoldTicksLeft).toBe(0);
  });

  it('[Post-#460 Bot & Telemetry Precision] gates #59 Tier 0 refill to quiet non-boss tides and hardens #33 Q10P pierce cap & telemetry edge cases', () => {
    // 1) #59 Weld Drone Bay: dense surge (6 enemies at y=420) must NOT starve DPS at Tier 0
    const weldDense = makeBotTestState('ashrain', ['survival-weld-drone-bay']);
    weldDense.cardMods.ventBarrierHp = 0;
    weldDense.turret.heat = 20;
    weldDense.ashers = Array.from({ length: 6 }, (_, i) =>
      makeAsher({ id: 99984 + i, x: TURRET_X - 75 + i * 30, y: 420, vy: 0, hp: 300, maxHp: 300 }),
    );
    const weldDenseIn = chooseExpansionBotInput(weldDense, 'ashrain', createExpansionBotState());
    expect(weldDenseIn.holdFire).toBe(true);
    expect(
      weldDenseIn.throttleTier,
      '#59 dense 6-enemy surge at y=420 must keep combat DPS tier (>= 2) instead of forcing Tier 0',
    ).toBeGreaterThanOrEqual(2);

    // Live Boss encounter (even solo at y=380) must NOT starve Boss DPS at Tier 0
    const weldBoss = makeBotTestState('ashrain', ['survival-weld-drone-bay']);
    weldBoss.cardMods.ventBarrierHp = 0;
    weldBoss.turret.heat = 20;
    weldBoss.ashers = [
      makeAsher({ id: 99990, x: TURRET_X, y: 380, vy: 0, hp: 2000, maxHp: 2000, isBoss: true }),
    ];
    const weldBossIn = chooseExpansionBotInput(weldBoss, 'ashrain', createExpansionBotState());
    expect(weldBossIn.holdFire).toBe(true);
    expect(
      weldBossIn.throttleTier,
      '#59 live Boss encounter must keep combat DPS tier (>= 2) instead of forcing Tier 0',
    ).toBeGreaterThanOrEqual(2);

    // Mid-field contact (even 1 enemy at y=480 >= 460) must NOT force Tier 0
    const weldMid = makeBotTestState('ashrain', ['survival-weld-drone-bay']);
    weldMid.cardMods.ventBarrierHp = 0;
    weldMid.turret.heat = 20;
    weldMid.ashers = [makeAsher({ id: 99991, x: TURRET_X, y: 480, vy: 0, hp: 300, maxHp: 300 })];
    const weldMidIn = chooseExpansionBotInput(weldMid, 'ashrain', createExpansionBotState());
    expect(weldMidIn.holdFire).toBe(true);
    expect(
      weldMidIn.throttleTier,
      '#59 mid-field enemy at y=480 must keep combat DPS tier (>= 2)',
    ).toBeGreaterThanOrEqual(2);

    // Positive control: quiet non-boss tide (2 enemies at y=420 < 460) DOES dip to Tier 0 for 1.5x weld drone speed
    const weldQuiet = makeBotTestState('ashrain', ['survival-weld-drone-bay']);
    weldQuiet.cardMods.ventBarrierHp = 0;
    weldQuiet.turret.heat = 20;
    weldQuiet.ashers = [
      makeAsher({ id: 99992, x: TURRET_X - 20, y: 420, vy: 0, hp: 300, maxHp: 300 }),
      makeAsher({ id: 99993, x: TURRET_X + 20, y: 420, vy: 0, hp: 300, maxHp: 300 }),
    ];
    const weldQuietIn = chooseExpansionBotInput(weldQuiet, 'ashrain', createExpansionBotState());
    expect(weldQuietIn.holdFire).toBe(true);
    expect(
      weldQuietIn.throttleTier,
      'positive control: quiet 2-enemy tide at y=420 uses Tier 0 for 1.5x weld speed',
    ).toBe(0);

    // 2) #33 same-tick fire + terminal-pierce hit telemetry must honor terminalMaxStartingPierceLeft (Q10P cap = 2)
    const owned33 = new Set<string>(['ballistics-terminal-execution']);
    const sameTick33 = makeBotTestState('ridgebreaker', ['ballistics-terminal-execution']);
    sameTick33.turret.spec = { ...sameTick33.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
    sameTick33.ashers = [DEFENSE_LINE_Y - 2, DEFENSE_LINE_Y - 12, DEFENSE_LINE_Y - 22].map((y, idx) =>
      makeAsher({ id: 99994 + idx, x: TURRET_X, y, hp: 9999, maxHp: 9999, vy: 0 }),
    );
    const counts33 = new Map<string, number>();
    const evs33 = stepSimWithCardTelemetry(
      sameTick33,
      { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true, throttleTier: 0 },
      owned33,
      counts33,
    );
    const hitCount33 = evs33.filter((ev) => ev.type === 'hit').length;
    expect(hitCount33, 'setup sanity: all 3 close collinear targets must be pierced on the same tick as fire').toBe(3);
    expect(
      counts33.get('ballistics-terminal-execution') ?? 0,
      '#33 same-tick fire+hit on ridgebreaker (Q10P maxStartingPierceLeft=2) must record exactly 1 terminal trigger',
    ).toBe(1);

    // 3) #33 + #22 Redline Governor (+1 pierce in redline) on same-tick fire+hit -> ashlance (pierce=6, Q10P cap 2 + gov 1 = 3)
    const owned33Gov = new Set<string>(['chassis-redline-governor', 'ballistics-terminal-execution']);
    const sameTickGov = makeBotTestState('ashlance', ['chassis-redline-governor', 'ballistics-terminal-execution']);
    sameTickGov.turret.spec = { ...sameTickGov.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
    sameTickGov.turret.heat = 76;
    sameTickGov.ashers = [DEFENSE_LINE_Y - 2, DEFENSE_LINE_Y - 9, DEFENSE_LINE_Y - 16, DEFENSE_LINE_Y - 23].map((y, idx) =>
      makeAsher({ id: 99997 + idx, x: TURRET_X, y, hp: 9999, maxHp: 9999, vy: 0 }),
    );
    const countsGov = new Map<string, number>();
    const evsGov = stepSimWithCardTelemetry(
      sameTickGov,
      { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true, throttleTier: 0 },
      owned33Gov,
      countsGov,
    );
    const hitCountGov = evsGov.filter((ev) => ev.type === 'hit').length;
    expect(hitCountGov, 'setup sanity: all 4 close collinear targets must be pierced on the same tick as fire').toBe(4);
    expect(
      countsGov.get('ballistics-terminal-execution') ?? 0,
      '#33+#22 same-tick fire+hit on ashlance in redline (cap 2 + gov 1 = 3) must record exactly 1 terminal trigger',
    ).toBe(1);

    // 4) [R45 P1-1] NaN/Infinity terminalKillPierceRefund & terminalMaxRefundsPerProj must fail safe (no dropped k=0 or infinite loop)
    const nanRefund33 = makeBotTestState('ridgebreaker', ['ballistics-terminal-execution']);
    nanRefund33.turret.spec = { ...nanRefund33.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
    nanRefund33.expansionMods!.terminalKillPierceRefund = Number.NaN;
    nanRefund33.expansionMods!.terminalMaxRefundsPerProj = Number.NaN;
    nanRefund33.ashers = [DEFENSE_LINE_Y - 2, DEFENSE_LINE_Y - 12, DEFENSE_LINE_Y - 22].map((y, idx) =>
      makeAsher({ id: 100010 + idx, x: TURRET_X, y, hp: 9999, maxHp: 9999, vy: 0 }),
    );
    const nanCounts33 = new Map<string, number>();
    stepSimWithCardTelemetry(
      nanRefund33,
      { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true, throttleTier: 0 },
      owned33,
      nanCounts33,
    );
    expect(
      nanCounts33.get('ballistics-terminal-execution') ?? 0,
      '[R45 P1-1] NaN terminal refund fields must fall back to defaults and still count k=0 terminal hit',
    ).toBe(1);

    const infRefund33 = makeBotTestState('ridgebreaker', ['ballistics-terminal-execution']);
    infRefund33.turret.spec = { ...infRefund33.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
    infRefund33.expansionMods!.terminalKillPierceRefund = Number.POSITIVE_INFINITY;
    infRefund33.expansionMods!.terminalMaxRefundsPerProj = Number.POSITIVE_INFINITY;
    infRefund33.ashers = [DEFENSE_LINE_Y - 2, DEFENSE_LINE_Y - 12, DEFENSE_LINE_Y - 22].map((y, idx) =>
      makeAsher({ id: 100013 + idx, x: TURRET_X, y, hp: 9999, maxHp: 9999, vy: 0 }),
    );
    const infCounts33 = new Map<string, number>();
    stepSimWithCardTelemetry(
      infRefund33,
      { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true, throttleTier: 0 },
      owned33,
      infCounts33,
    );
    expect(
      infCounts33.get('ballistics-terminal-execution') ?? 0,
      '[R45 P1-1] +Infinity terminalMaxRefundsPerProj must fail safe without looping and still count k=0 terminal hit',
    ).toBe(1);

    // 5) [R45 P1-2] delayed_mortar (cinderlob) with synthetic #33 must NEVER count mortar blast crits as terminal triggers
    const mortar33 = makeBotTestState('cinderlob');
    mortar33.turret.spec = { ...mortar33.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
    Object.assign(mortar33.expansionMods!, {
      hasTerminalExecution: true,
      terminalInitialPierceDelta: -1,
      terminalMaxStartingPierceLeft: 2,
      terminalDamageMult: 1.35,
      terminalKillPierceRefund: 2,
      terminalMaxRefundsPerProj: 2,
    });
    mortar33.ashers = [makeAsher({ id: 100020, x: TURRET_X, y: 520, hp: 9999, maxHp: 9999, vy: 0 })];
    const mortarCounts = new Map<string, number>();
    let mortarCrits = 0;
    for (let t = 0; t < 200; t += 1) {
      for (const ev of stepSimWithCardTelemetry(
        mortar33,
        { aimX: TURRET_X, aimY: 520, holdFire: true, throttleTier: 0 },
        owned33,
        mortarCounts,
      )) {
        if (ev.type === 'hit' && ev.isCrit) mortarCrits += 1;
      }
    }
    expect(mortarCrits, 'setup sanity: delayed_mortar shell must detonate and crit').toBeGreaterThan(0);
    expect(
      mortarCounts.get('ballistics-terminal-execution') ?? 0,
      '[R45 P1-2] delayed_mortar crit must never be counted as #33 terminal hit',
    ).toBe(0);

    // 6) [R45 P2-3] rapid_stream (ashrain, spec.pierce=1) odd vs even shot in redline with #22+#33:
    //    odd shot skips #22 +1 pierce -> pierceLeft=0 (1 hit, terminal at depth 0);
    //    even shot gets #22 +1 pierce -> pierceLeft=1 (2 hits, terminal at depth 1)
    const makeRapid33 = (shotsFired: number): SimState => {
      const s = makeBotTestState('ashrain', ['chassis-redline-governor']);
      s.turret.spec = { ...s.turret.spec, critChance: 1, spreadRad: 0, heatSpreadRad: 0 };
      s.turret.heat = 76;
      s.turret.shotsFired = shotsFired;
      Object.assign(s.expansionMods!, {
        hasTerminalExecution: true,
        terminalInitialPierceDelta: -1,
        terminalMaxStartingPierceLeft: 2,
        terminalDamageMult: 1.35,
        terminalKillPierceRefund: 2,
        terminalMaxRefundsPerProj: 2,
      });
      s.ashers = [DEFENSE_LINE_Y - 2, DEFENSE_LINE_Y - 8].map((y, idx) =>
        makeAsher({ id: 100030 + shotsFired * 10 + idx, x: TURRET_X, y, hp: 9999, maxHp: 9999, vy: 0 }),
      );
      return s;
    };
    const oddRapidCounts = new Map<string, number>();
    const oddRapidEvs = stepSimWithCardTelemetry(
      makeRapid33(1),
      { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true, throttleTier: 0 },
      owned33Gov,
      oddRapidCounts,
    );
    expect(
      oddRapidEvs.filter((ev) => ev.type === 'hit').length,
      'setup sanity: odd rapid_stream shot with pierceLeft=0 hits exactly 1 target on fire tick',
    ).toBe(1);
    expect(
      oddRapidCounts.get('ballistics-terminal-execution') ?? 0,
      '[R45 P2-3] rapid_stream odd shot in redline (#22 skipped) must record terminal hit at depth 0',
    ).toBe(1);

    const evenRapidCounts = new Map<string, number>();
    const evenRapidEvs = stepSimWithCardTelemetry(
      makeRapid33(0),
      { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 40, holdFire: true, throttleTier: 0 },
      owned33Gov,
      evenRapidCounts,
    );
    expect(
      evenRapidEvs.filter((ev) => ev.type === 'hit').length,
      'setup sanity: even rapid_stream shot with pierceLeft=1 pierces both close targets on fire tick',
    ).toBe(2);
    expect(
      evenRapidCounts.get('ballistics-terminal-execution') ?? 0,
      '[R45 P2-3] rapid_stream even shot in redline (#22 +1 pierce) must record terminal hit at depth 1 (not depth 0)',
    ).toBe(1);
  });
});
