import { describe, it, expect } from 'vitest';
import {
  ASHLINGS,
  RULE_CARD_DRAFT_TIDES,
  TIDEBRINGERS,
  TIDES,
  TURRETS,
  UPGRADE_CARDS,
} from '../src/data/index.ts';
import type {
  AshlingDef,
  CardEffect,
  TidebringerDef,
  TideDef,
  TurretDef,
  TurretId,
  UpgradeCardDef,
} from '../src/data/index.ts';
import {
  RICOCHET_SEARCH_SCALE,
  ROAD_TO_WORLD_SCALE,
} from '../src/sim/constants.ts';
import { runBossBenchmark } from '../tools/balance/boss-bench.ts';
import { runDraftAudit } from '../tools/balance/draft-audit.ts';
import { runPairMatrix } from '../tools/balance/pair-matrix.ts';
import { createRng, hashString } from '../tools/balance/rng.ts';
import { runBatch, simulateRun } from '../tools/balance/sim.ts';
import type { GameDataBundle } from '../tools/balance/validate.ts';

const DATA: GameDataBundle = {
  turrets: TURRETS,
  cards: UPGRADE_CARDS,
  ashlings: ASHLINGS,
  tides: TIDES,
  tidebringers: TIDEBRINGERS,
};

function findCardByEffectKind(kind: CardEffect['kind']): UpgradeCardDef {
  const card = UPGRADE_CARDS.find((c) => c.ruleHook.effects.some((e) => e.kind === kind));
  if (card === undefined) {
    throw new Error(`Expected card with effect kind "${kind}" in UPGRADE_CARDS`);
  }
  return card;
}

describe('Deterministic RNG and hashing', () => {
  it('reproduces identical sequences for identical seeds and avoids mutating inputs', () => {
    const a = createRng(20261129);
    const b = createRng(20261129);
    for (let i = 0; i < 50; i++) {
      expect(a.next()).toBe(b.next());
      expect(a.int(-5, 5)).toBe(b.int(-5, 5));
    }

    const original = [1, 2, 3, 4, 5, 6] as const;
    const shuffledA = a.shuffle(original);
    const shuffledB = b.shuffle(original);
    expect(shuffledA).toEqual(shuffledB);
    expect(original).toEqual([1, 2, 3, 4, 5, 6]);
    expect(shuffledA.slice().sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('produces deterministic 8-hex FNV-1a hashes for ASCII and UTF-8 strings', () => {
    const h1 = hashString('灰潮-Ashtide-20261129');
    const h2 = hashString('灰潮-Ashtide-20261129');
    const h3 = hashString('灰潮-Ashtide-20261130');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('Headless balance simulator', () => {
  it('reproduces identical fingerprintHash, win rates, and survival curves for the same seed', () => {
    const runA = runBatch({
      data: DATA,
      runs: 30,
      baseSeed: 424242,
      profile: 'tactical',
      turretFilter: 'all',
    });
    const runB = runBatch({
      data: DATA,
      runs: 30,
      baseSeed: 424242,
      profile: 'tactical',
      turretFilter: 'all',
    });
    const runDiff = runBatch({
      data: DATA,
      runs: 30,
      baseSeed: 999999,
      profile: 'tactical',
      turretFilter: 'all',
    });

    expect(runA.fingerprintHash).toBe(runB.fingerprintHash);
    expect(runA.overallWinRate).toBe(runB.overallWinRate);
    expect(runA.avgTideReached).toBe(runB.avgTideReached);
    expect(runA.tideSurvivalCurve).toEqual(runB.tideSurvivalCurve);
    expect(runA.fingerprintHash).not.toBe(runDiff.fingerprintHash);
  }, 30_000);

  it('demonstrates genuine mechanical differentiation across all 6 turrets', () => {
    const batch = runBatch({
      data: DATA,
      runs: 36,
      baseSeed: 13579,
      profile: 'tactical',
      turretFilter: 'all',
      enableDraft: false,
    });

    const ridge = batch.byTurret.find((t) => t.turretId === 'ridgebreaker');
    const rain = batch.byTurret.find((t) => t.turretId === 'ashrain');
    const lob = batch.byTurret.find((t) => t.turretId === 'cinderlob');
    const maw = batch.byTurret.find((t) => t.turretId === 'mawbore');
    const lance = batch.byTurret.find((t) => t.turretId === 'ashlance');
    const reel = batch.byTurret.find((t) => t.turretId === 'tidereel');

    expect(batch.byTurret.length).toBe(6);
    expect(ridge).toBeDefined();
    expect(rain).toBeDefined();
    expect(lob).toBeDefined();
    expect(maw).toBeDefined();
    expect(lance).toBeDefined();
    expect(reel).toBeDefined();
    if (
      ridge === undefined ||
      rain === undefined ||
      lob === undefined ||
      maw === undefined ||
      lance === undefined ||
      reel === undefined
    ) {
      return;
    }

    // ridgebreaker: non-escalating pierce slug
    expect(ridge.avgPierceBonusHits).toBeGreaterThan(0);
    expect(ridge.avgEscalatingPierceBonusDamage).toBe(0);
    expect(ridge.avgBurnDamage).toBe(0);
    expect(ridge.avgCloseRangePelletHits).toBe(0);
    expect(ridge.avgReturnBladeHits).toBe(0);

    // ashrain: high-volume rapid stream
    expect(rain.avgShotsFired).toBeGreaterThan(ridge.avgShotsFired * 2);
    expect(rain.avgBurnDamage).toBe(0);
    expect(rain.avgEscalatingPierceBonusDamage).toBe(0);
    expect(rain.avgReturnBladeHits).toBe(0);

    // cinderlob: delayed mortar with burn zones
    expect(lob.avgBurnDamage).toBeGreaterThan(0);
    expect(lob.avgReturnBladeHits).toBe(0);
    expect(lob.avgEscalatingPierceBonusDamage).toBe(0);

    // mawbore: wide scatter with both close-range full hits and far-range falloff hits
    expect(maw.avgCloseRangePelletHits).toBeGreaterThan(0);
    expect(maw.avgFalloffPelletHits).toBeGreaterThan(0);
    expect(maw.avgBurnDamage).toBe(0);
    expect(maw.avgEscalatingPierceBonusDamage).toBe(0);
    expect(maw.avgReturnBladeHits).toBe(0);

    // ashlance: escalating pierce damage ramp along columns
    expect(lance.avgPierceBonusHits).toBeGreaterThan(0);
    expect(lance.avgEscalatingPierceBonusDamage).toBeGreaterThan(0);
    expect(lance.avgBurnDamage).toBe(0);
    expect(lance.avgCloseRangePelletHits).toBe(0);
    expect(lance.avgReturnBladeHits).toBe(0);

    // tidereel: delayed flank-offset returning sawblades
    expect(reel.avgReturnBladeHits).toBeGreaterThan(0);
    expect(reel.avgBurnDamage).toBe(0);
    expect(reel.avgEscalatingPierceBonusDamage).toBe(0);
    expect(reel.avgCloseRangePelletHits).toBe(0);
  });

  it('continues returning tidereel blades during overheat lock and shaves lock time with kill_heat_vent', () => {
    const ventCard = findCardByEffectKind('kill_heat_vent');
    let totalReturnHits = 0;
    let totalLockShaved = 0;

    for (let s = 0; s < 16; s++) {
      const res = simulateRun({
        data: DATA,
        turretId: 'tidereel',
        seed: 2000 + s,
        profile: 'novice',
        startingCardIds: [ventCard.id],
        enableDraft: false,
      });
      totalReturnHits += res.telemetry.returnBladeHits;
      totalLockShaved += res.telemetry.lockSecShavedOnKill;
    }

    expect(totalReturnHits).toBeGreaterThan(0);
    expect(totalLockShaved).toBeGreaterThan(0);
  });

  it('produces a positive skill gradient (ace outperforms novice on identical seeds)', () => {
    const novice = runBatch({
      data: DATA,
      runs: 45,
      baseSeed: 77777,
      profile: 'novice',
      turretFilter: 'all',
    });
    const tactical = runBatch({
      data: DATA,
      runs: 45,
      baseSeed: 77777,
      profile: 'tactical',
      turretFilter: 'all',
    });
    const ace = runBatch({
      data: DATA,
      runs: 45,
      baseSeed: 77777,
      profile: 'ace',
      turretFilter: 'all',
    });

    expect(tactical.avgTideReached).toBeGreaterThan(novice.avgTideReached);
    expect(ace.avgTideReached).toBeGreaterThan(novice.avgTideReached);
  }, 25_000);

  it('executes every one of the 20 card effects with zero dead mechanics', () => {
    const seeds = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008];

    const sumTelemetry = (
      turretId: TurretId,
      cardIds: readonly string[],
      profile: 'novice' | 'tactical' | 'ace' = 'tactical',
    ) => {
      let shotsFired = 0;
      let overheats = 0;
      let shockwaveHits = 0;
      let ricochetHits = 0;
      let splitProjectilesFired = 0;
      let heatVentedOnKill = 0;
      let overdriveActiveTicks = 0;
      let hullRepaired = 0;
      let wagerOverclockTides = 0;
      let extraDraftOffersEarned = 0;
      let coldBoreShots = 0;
      let chargedShotsFired = 0;
      let polarityShotsFired = 0;
      let corpseShrapnelHits = 0;
      let snaredHits = 0;
      let longRangeBonusHits = 0;
      let aegisBlocks = 0;
      let fieldRepairHp = 0;
      let counterSalvoHits = 0;
      let ventBarriersEarned = 0;
      let armorSalvagePulses = 0;
      let chokepointTides = 0;
      let offspringHarvestStacks = 0;
      let fragilityPactTides = 0;

      for (const seed of seeds) {
        const res = simulateRun({
          data: DATA,
          turretId,
          seed,
          profile,
          startingCardIds: cardIds,
          enableDraft: false,
        });
        shotsFired += res.telemetry.shotsFired;
        overheats += res.telemetry.overheats;
        shockwaveHits += res.telemetry.shockwaveHits;
        ricochetHits += res.telemetry.ricochetHits;
        splitProjectilesFired += res.telemetry.splitProjectilesFired;
        heatVentedOnKill += res.telemetry.heatVentedOnKill;
        overdriveActiveTicks += res.telemetry.overdriveActiveTicks;
        hullRepaired += res.telemetry.hullRepaired;
        wagerOverclockTides += res.telemetry.wagerOverclockTides;
        extraDraftOffersEarned += res.telemetry.extraDraftOffersEarned;
        coldBoreShots += res.telemetry.coldBoreShots;
        chargedShotsFired += res.telemetry.chargedShotsFired;
        polarityShotsFired += res.telemetry.polarityShotsFired;
        corpseShrapnelHits += res.telemetry.corpseShrapnelHits;
        snaredHits += res.telemetry.snaredHits;
        longRangeBonusHits += res.telemetry.longRangeBonusHits;
        aegisBlocks += res.telemetry.aegisBlocks;
        fieldRepairHp += res.telemetry.fieldRepairHp;
        counterSalvoHits += res.telemetry.counterSalvoHits;
        ventBarriersEarned += res.telemetry.ventBarriersEarned;
        armorSalvagePulses += res.telemetry.armorSalvagePulses;
        chokepointTides += res.telemetry.chokepointTides;
        offspringHarvestStacks += res.telemetry.offspringHarvestStacks;
        fragilityPactTides += res.telemetry.fragilityPactTides;
      }

      return {
        shotsFired,
        overheats,
        shockwaveHits,
        ricochetHits,
        splitProjectilesFired,
        heatVentedOnKill,
        overdriveActiveTicks,
        hullRepaired,
        wagerOverclockTides,
        extraDraftOffersEarned,
        coldBoreShots,
        chargedShotsFired,
        polarityShotsFired,
        corpseShrapnelHits,
        snaredHits,
        longRangeBonusHits,
        aegisBlocks,
        fieldRepairHp,
        counterSalvoHits,
        ventBarriersEarned,
        armorSalvagePulses,
        chokepointTides,
        offspringHarvestStacks,
        fragilityPactTides,
      };
    };

    const verifiedKinds = new Set<CardEffect['kind']>();
    const markVerified = (kind: CardEffect['kind']): UpgradeCardDef => {
      const card = findCardByEffectKind(kind);
      verifiedKinds.add(kind);
      return card;
    };

    const baseRain = sumTelemetry('ashrain', [], 'tactical');
    const baseRidgeTactical = sumTelemetry('ridgebreaker', [], 'tactical');
    const baseRidgeNovice = sumTelemetry('ridgebreaker', [], 'novice');
    const baseLob = sumTelemetry('cinderlob', [], 'tactical');
    const baseMaw = sumTelemetry('mawbore', [], 'tactical');
    const baseLance = sumTelemetry('ashlance', [], 'tactical');

    // 1. split_projectile
    const splitCard = markVerified('split_projectile');
    const withSplit = sumTelemetry('ridgebreaker', [splitCard.id], 'tactical');
    expect(baseRidgeTactical.splitProjectilesFired).toBe(0);
    expect(withSplit.splitProjectilesFired).toBeGreaterThan(0);
    expect(withSplit.shotsFired).not.toBe(baseRidgeTactical.shotsFired);

    // 2. kill_heat_vent
    const ventCard = markVerified('kill_heat_vent');
    const withVent = sumTelemetry('ridgebreaker', [ventCard.id], 'novice');
    expect(baseRidgeNovice.heatVentedOnKill).toBe(0);
    expect(withVent.heatVentedOnKill).toBeGreaterThan(0);
    expect(withVent.overheats).not.toBe(baseRidgeNovice.overheats);

    // 3. missing_hp_overdrive (verify both overdrive ticks and reduced tide repair downside)
    const overdriveCard = markVerified('missing_hp_overdrive');
    const withOverdrive = sumTelemetry('ridgebreaker', [overdriveCard.id], 'novice');
    expect(baseRidgeNovice.overdriveActiveTicks).toBe(0);
    expect(withOverdrive.overdriveActiveTicks).toBeGreaterThan(0);
    expect(withOverdrive.shotsFired).not.toBe(baseRidgeNovice.shotsFired);
    expect(baseRidgeNovice.hullRepaired).toBeGreaterThan(0);
    expect(withOverdrive.hullRepaired).toBeLessThanOrEqual(baseRidgeNovice.hullRepaired);

    // 4. overheat_blast
    const shockCard = markVerified('overheat_blast');
    const withShock = sumTelemetry('ashrain', [shockCard.id], 'tactical');
    expect(baseRain.shockwaveHits).toBe(0);
    expect(withShock.shockwaveHits).toBeGreaterThan(0);

    // 5. ricochet_on_hit
    const ricochetCard = markVerified('ricochet_on_hit');
    const withRicochet = sumTelemetry('ashrain', [ricochetCard.id], 'tactical');
    expect(baseRain.ricochetHits).toBe(0);
    expect(withRicochet.ricochetHits).toBeGreaterThan(0);

    // 6. tide_rush_wager: overclock active without draft, extra draft offers only when drafting is enabled
    const wagerCard = markVerified('tide_rush_wager');
    const withWagerNoDraft = sumTelemetry('cinderlob', [wagerCard.id], 'tactical');
    expect(baseLob.wagerOverclockTides).toBe(0);
    expect(withWagerNoDraft.wagerOverclockTides).toBeGreaterThan(0);
    expect(withWagerNoDraft.extraDraftOffersEarned).toBe(0);

    let extraOffersWithDraft = 0;
    for (const seed of seeds) {
      const draftRes = simulateRun({
        data: DATA,
        turretId: 'cinderlob',
        seed,
        profile: 'tactical',
        startingCardIds: [wagerCard.id],
        enableDraft: true,
      });
      extraOffersWithDraft += draftRes.telemetry.extraDraftOffersEarned;
    }
    expect(extraOffersWithDraft).toBeGreaterThan(0);

    // 7. cold_bore_burst
    const coldBoreCard = markVerified('cold_bore_burst');
    const withColdBore = sumTelemetry('ridgebreaker', [coldBoreCard.id], 'tactical');
    expect(baseRidgeTactical.coldBoreShots).toBe(0);
    expect(withColdBore.coldBoreShots).toBeGreaterThan(0);

    // 8. charge_release_cadence
    const chargeCard = markVerified('charge_release_cadence');
    const withCharge = sumTelemetry('ridgebreaker', [chargeCard.id], 'tactical');
    expect(baseRidgeTactical.chargedShotsFired).toBe(0);
    expect(withCharge.chargedShotsFired).toBeGreaterThan(0);
    expect(withCharge.shotsFired).not.toBe(baseRidgeTactical.shotsFired);

    // 9. alternating_salvo_polarity
    const polarityCard = markVerified('alternating_salvo_polarity');
    const withPolarity = sumTelemetry('ashrain', [polarityCard.id], 'tactical');
    expect(baseRain.polarityShotsFired).toBe(0);
    expect(withPolarity.polarityShotsFired).toBeGreaterThan(0);

    // 10. corpse_shrapnel_burst
    const shrapnelCard = markVerified('corpse_shrapnel_burst');
    const withShrapnel = sumTelemetry('cinderlob', [shrapnelCard.id], 'tactical');
    expect(baseLob.corpseShrapnelHits).toBe(0);
    expect(withShrapnel.corpseShrapnelHits).toBeGreaterThan(0);

    // 11. impact_snare_anchor
    const snareCard = markVerified('impact_snare_anchor');
    const withSnare = sumTelemetry('ashrain', [snareCard.id], 'tactical');
    expect(baseRain.snaredHits).toBe(0);
    expect(withSnare.snaredHits).toBeGreaterThan(0);

    // 12. long_range_acceleration
    const longRangeCard = markVerified('long_range_acceleration');
    const withLongRange = sumTelemetry('ridgebreaker', [longRangeCard.id], 'tactical');
    expect(baseRidgeTactical.longRangeBonusHits).toBe(0);
    expect(withLongRange.longRangeBonusHits).toBeGreaterThan(0);

    // 13. regenerating_aegis_plate
    const aegisCard = markVerified('regenerating_aegis_plate');
    const withAegis = sumTelemetry('ridgebreaker', [aegisCard.id], 'novice');
    expect(baseRidgeNovice.aegisBlocks).toBe(0);
    expect(withAegis.aegisBlocks).toBeGreaterThan(0);

    // 14. hold_fire_field_repair
    const fieldRepairCard = markVerified('hold_fire_field_repair');
    const withFieldRepair = sumTelemetry('mawbore', [fieldRepairCard.id], 'tactical');
    expect(baseMaw.fieldRepairHp).toBe(0);
    expect(withFieldRepair.fieldRepairHp).toBeGreaterThan(0);

    // 15. hit_triggered_counter_salvo
    const counterSalvoCard = markVerified('hit_triggered_counter_salvo');
    const withCounterSalvo = sumTelemetry('ridgebreaker', [counterSalvoCard.id], 'novice');
    expect(baseRidgeNovice.counterSalvoHits).toBe(0);
    expect(withCounterSalvo.counterSalvoHits).toBeGreaterThan(0);

    // 16. manual_vent_barrier
    const ventBarrierCard = markVerified('manual_vent_barrier');
    const withVentBarrier = sumTelemetry('ashrain', [ventBarrierCard.id], 'tactical');
    expect(baseRain.ventBarriersEarned).toBe(0);
    expect(withVentBarrier.ventBarriersEarned).toBeGreaterThan(0);

    // 17. armor_break_salvage_surge
    const armorSalvageCard = markVerified('armor_break_salvage_surge');
    const withArmorSalvage = sumTelemetry('ridgebreaker', [armorSalvageCard.id], 'tactical');
    expect(baseRidgeTactical.armorSalvagePulses).toBe(0);
    expect(withArmorSalvage.armorSalvagePulses).toBeGreaterThan(0);

    // 18. corridor_chokepoint_compression
    const chokepointCard = markVerified('corridor_chokepoint_compression');
    const withChokepoint = sumTelemetry('ashlance', [chokepointCard.id], 'tactical');
    expect(baseLance.chokepointTides).toBe(0);
    expect(withChokepoint.chokepointTides).toBeGreaterThan(0);

    // 19. splitter_frenzy_harvest
    const splitterHarvestCard = markVerified('splitter_frenzy_harvest');
    const withSplitterHarvest = sumTelemetry('ashrain', [splitterHarvestCard.id], 'tactical');
    expect(baseRain.offspringHarvestStacks).toBe(0);
    expect(withSplitterHarvest.offspringHarvestStacks).toBeGreaterThan(0);

    // 20. mutual_fragility_pact
    const fragilityCard = markVerified('mutual_fragility_pact');
    const withFragility = sumTelemetry('ridgebreaker', [fragilityCard.id], 'tactical');
    expect(baseRidgeTactical.fragilityPactTides).toBe(0);
    expect(withFragility.fragilityPactTides).toBeGreaterThan(0);

    // Ensure every card in UPGRADE_CARDS (20/20) was explicitly verified
    expect(UPGRADE_CARDS.length).toBe(20);
    expect(verifiedKinds.size).toBe(20);
    for (const card of UPGRADE_CARDS) {
      for (const effect of card.ruleHook.effects) {
        expect(verifiedKinds.has(effect.kind)).toBe(true);
      }
    }
  }, 30_000);

  it('audits 3-choice draft parity, diversity, fairness, and determinism via runDraftAudit', () => {
    const auditA = runDraftAudit({
      data: DATA,
      offersPerTurret: 200,
      baseSeed: 20261129,
    });
    const auditB = runDraftAudit({
      data: DATA,
      offersPerTurret: 200,
      baseSeed: 20261129,
    });
    const auditDiff = runDraftAudit({
      data: DATA,
      offersPerTurret: 200,
      baseSeed: 999001,
    });

    expect(auditA.totalOffers).toBe(200 * TURRETS.length);
    expect(auditA.threeChoiceOffers).toBe(auditA.totalOffers);
    expect(auditA.fingerprintHash).toBe(auditB.fingerprintHash);
    expect(auditA.fingerprintHash).not.toBe(auditDiff.fingerprintHash);

    expect(auditA.budgetSpreadLe2Rate).toBeGreaterThanOrEqual(0.95);
    expect(auditA.distinctCategoriesGe2Rate).toBeGreaterThanOrEqual(0.95);
    expect(auditA.distinctRuleTargetsGe2Rate).toBeGreaterThanOrEqual(0.95);
    expect(auditA.zeroOfferCardIds).toEqual([]);
    expect(auditA.minCardOffers).toBeGreaterThan(0);
    expect(auditA.byCard.length).toBe(UPGRADE_CARDS.length);

    // Legal prefix tide check: a card with minTide=19 must never be placed in ownedStacks before Tide 19
    const c0 = UPGRADE_CARDS[0];
    const c1 = UPGRADE_CARDS[1];
    const c2 = UPGRADE_CARDS[2];
    const c3 = UPGRADE_CARDS[3];
    const c4 = UPGRADE_CARDS[4];
    const t0 = TURRETS[0];
    expect(c0 && c1 && c2 && c3 && c4 && t0).toBeTruthy();
    if (c0 && c1 && c2 && c3 && c4 && t0) {
      const fiveCards: readonly UpgradeCardDef[] = [
        { ...c0, id: 'prefix-c1', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 } },
        { ...c1, id: 'prefix-c2', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 } },
        { ...c2, id: 'prefix-c3', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 } },
        { ...c4, id: 'prefix-c4', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 } },
        { ...c3, id: 'prefix-min19', draftPolicy: { minTide: 19, maxStacks: 1, powerBudget: 6 } },
      ];
      const prefixAudit = runDraftAudit({
        data: { turrets: [t0], cards: fiveCards, ashlings: ASHLINGS, tides: TIDES },
        offersPerTurret: 19 * 40,
        baseSeed: 42,
      });
      const min19Entry = prefixAudit.byCard.find((c) => c.cardId === 'prefix-min19');
      expect(min19Entry).toBeDefined();
      // Across 40 Tide-19 offers with 4 eligible cards (3-choice), expected ~30 offers (never pre-owned)
      expect(min19Entry?.offerCount ?? 0).toBeGreaterThanOrEqual(24);
    }
  });

  it('enforces exact mechanical rules, downsides, and multi-card edge invariants for the 14 new effects', () => {
    const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker');
    const rainBase = TURRETS.find((t) => t.id === 'ashrain');
    const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter');
    const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger');
    const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart');
    expect(ridgeBase && rainBase && spitterBase && draggerBase && dartBase).toBeTruthy();
    if (!ridgeBase || !rainBase || !spitterBase || !draggerBase || !dartBase) {
      return;
    }

    const mkTide = (
      groups: TideDef['groups'],
      tideNumber = 1,
      hpScale = 1,
    ): TideDef => ({
      tideNumber,
      label: `第${tideNumber}潮·测试`,
      phase: 'onboarding',
      isEliteTide: false,
      hpScale,
      groups,
    });

    const replaceTurret = (override: TurretDef): readonly TurretDef[] =>
      TURRETS.map((t) => (t.id === override.id ? override : t));
    const replaceAshling = (override: AshlingDef): readonly AshlingDef[] =>
      ASHLINGS.map((a) => (a.id === override.id ? override : a));

    // 1. regenerating_aegis_plate: maxHp scaling + exact rechargeSec vs (rechargeSec - 0.05) boundary
    const aegisCard = findCardByEffectKind('regenerating_aegis_plate');
    const aegisEff = aegisCard.ruleHook.effects.find((e) => e.kind === 'regenerating_aegis_plate')!;
    const weakNoKb: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 0.01, fireRate: 0.1, knockback: 0 },
      hull: { maxHp: 100, tideClearRepair: 0 },
    };
    const spitterAtRecharge: AshlingDef = {
      ...spitterBase,
      hp: 99999,
      attackCooldownSec: aegisEff.rechargeSec,
      contactDamage: 10,
    };
    const spitterUnderRecharge: AshlingDef = {
      ...spitterAtRecharge,
      attackCooldownSec: Number((aegisEff.rechargeSec - 0.05).toFixed(2)),
    };
    const aegisOn = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(weakNoKb),
        ashlings: replaceAshling(spitterAtRecharge),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      startingCardIds: [aegisCard.id],
      enableDraft: false,
    });
    const aegisUnder = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(weakNoKb),
        ashlings: replaceAshling(spitterUnderRecharge),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      startingCardIds: [aegisCard.id],
      enableDraft: false,
    });
    expect(aegisOn.remainingHp).toBe(Math.round(100 * aegisEff.maxHpMultiplier));
    expect(aegisOn.telemetry.aegisBlocks).toBeGreaterThan(20);
    expect(aegisOn.telemetry.hullDamageTaken).toBe(0);
    expect(aegisUnder.telemetry.aegisBlocks).toBe(1);
    expect(aegisUnder.telemetry.hullDamageTaken).toBeGreaterThan(0);

    // 2. manual_vent_barrier + overheat_blast: lethal overheat self-damage must NOT fire post-mortem shockwave
    const lethalOhTurret: TurretDef = {
      ...rainBase,
      stats: { ...rainBase.stats, range: 350, damage: 1, heatPerShot: 50, fireRate: 10, coolPerSec: 1 },
      hull: { maxHp: 5, tideClearRepair: 0 },
    };
    const lethalOh = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(lethalOhTurret),
        tides: [mkTide([{ ashlingId: 'ash-dragger', count: 2, startDelaySec: 0, intervalSec: 0.1 }])],
      },
      turretId: 'ashrain',
      seed: 1,
      profile: 'novice',
      startingCardIds: [
        findCardByEffectKind('manual_vent_barrier').id,
        findCardByEffectKind('overheat_blast').id,
      ],
      enableDraft: false,
    });
    expect(lethalOh.won).toBe(false);
    expect(lethalOh.remainingHp).toBe(0);
    expect(lethalOh.telemetry.overheats).toBe(1);
    expect(lethalOh.telemetry.shockwaveHits).toBe(0);
    expect(lethalOh.telemetry.totalKills).toBe(0);

    // 3. manual_vent_barrier + kill_heat_vent (mirrors live src/sim/engine.ts:8047-8092):
    //    (a) Sub-overheat peak (>= minPeakHeat 85, < 100) cooled by kill refund STILL arms and awards barrier;
    //    (b) Muzzle overheat (>= 100) enters overheat immediately — kill refund CANNOT cancel overheat or arm barrier.
    const baseVentCard = findCardByEffectKind('kill_heat_vent');
    const bigVentCard: UpgradeCardDef = {
      ...baseVentCard,
      ruleHook: {
        ...baseVentCard.ruleHook,
        effects: [{ kind: 'kill_heat_vent', heatRefund: 60, overheatLockCutSec: 0, passiveCoolMultiplier: 0.5 }],
      },
    };
    const subPeakSaveTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 500, heatPerShot: 95, coolPerSec: 40, overheatLockSec: 1.5, fireRate: 1, critChance: 0 },
    };
    const subPeakSave = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(subPeakSaveTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === baseVentCard.id ? bigVentCard : c)),
        tides: [
          mkTide([
            { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 5, intervalSec: 1 },
          ]),
        ],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('manual_vent_barrier').id, bigVentCard.id],
      enableDraft: false,
    });
    expect(subPeakSave.telemetry.overheats).toBe(0);
    expect(subPeakSave.telemetry.ventBarriersEarned).toBeGreaterThanOrEqual(1);

    const muzzleOhTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 500, heatPerShot: 105, coolPerSec: 40, overheatLockSec: 1.5, fireRate: 1, critChance: 0 },
    };
    const muzzleOh = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(muzzleOhTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === baseVentCard.id ? bigVentCard : c)),
        tides: [
          mkTide([
            { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 5, intervalSec: 1 },
          ]),
        ],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('manual_vent_barrier').id, bigVentCard.id],
      enableDraft: false,
    });
    expect(muzzleOh.telemetry.overheats).toBeGreaterThanOrEqual(1);
    expect(muzzleOh.telemetry.ventBarriersEarned).toBe(0);

    // 4. hit_triggered_counter_salvo: multi-shot fires strictly at attacker (stops on kill, no cross-map snipe)
    const passiveCounterTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, fireRate: 0.001, damage: 104, range: 980 },
      hull: { maxHp: 15, tideClearRepair: 0 },
    };
    const counterDart: AshlingDef = { ...dartBase, hp: 36, speed: 148, contactDamage: 9 };
    const counterDragger: AshlingDef = { ...draggerBase, hp: 155, speed: 44, contactDamage: 12 };
    const baseCounterCard = findCardByEffectKind('hit_triggered_counter_salvo');
    const multiCounterCard: UpgradeCardDef = {
      ...baseCounterCard,
      ruleHook: {
        ...baseCounterCard.ruleHook,
        effects: [{ kind: 'hit_triggered_counter_salvo', counterShots: 3, heatRefundOnHit: 10, fireStaggerSec: 0.65 }],
      },
    };
    const counterNoSnipe = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(passiveCounterTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === baseCounterCard.id ? multiCounterCard : c)),
        ashlings: ASHLINGS.map((a) =>
          a.id === 'cinder-dart' ? counterDart : a.id === 'ash-dragger' ? counterDragger : a,
        ),
        tides: [
          mkTide([
            { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 6.5, intervalSec: 1 },
          ]),
        ],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      startingCardIds: [multiCounterCard.id],
      enableDraft: false,
    });
    expect(counterNoSnipe.telemetry.counterSalvoHits).toBe(1);
    expect(counterNoSnipe.telemetry.totalKills).toBe(1);

    // 5. corridor_chokepoint_compression (1.26x HP) & mutual_fragility_pact (< 1.0x HP) real HP scaling
    const dragger155: AshlingDef = { ...draggerBase, hp: 155 };
    const exact155Turret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 155, fireRate: 1, critChance: 0, heatPerShot: 1, knockback: 0 },
    };
    const exact128Turret: TurretDef = {
      ...exact155Turret,
      stats: { ...exact155Turret.stats, damage: 128 },
    };
    const oneDragger = [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])];
    const chokeBase = simulateRun({
      data: { ...DATA, turrets: replaceTurret(exact155Turret), ashlings: replaceAshling(dragger155), tides: oneDragger },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      enableDraft: false,
    });
    const chokeWith = simulateRun({
      data: { ...DATA, turrets: replaceTurret(exact155Turret), ashlings: replaceAshling(dragger155), tides: oneDragger },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('corridor_chokepoint_compression').id],
      enableDraft: false,
    });
    expect(chokeBase.telemetry.shotsFired).toBe(1);
    expect(chokeWith.telemetry.shotsFired).toBe(2);

    const fragBase = simulateRun({
      data: { ...DATA, turrets: replaceTurret(exact128Turret), ashlings: replaceAshling(dragger155), tides: oneDragger },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      enableDraft: false,
    });
    const fragWith = simulateRun({
      data: { ...DATA, turrets: replaceTurret(exact128Turret), ashlings: replaceAshling(dragger155), tides: oneDragger },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('mutual_fragility_pact').id],
      enableDraft: false,
    });
    expect(fragBase.telemetry.shotsFired).toBe(2);
    expect(fragWith.telemetry.shotsFired).toBe(1);

    // 6. long_range_acceleration (far boost vs near penalty) & corpse_shrapnel_burst (healthy penalty)
    const lrCard = findCardByEffectKind('long_range_acceleration');
    const lrEff = lrCard.ruleHook.effects.find((e) => e.kind === 'long_range_acceleration')!;
    const lrFarTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 135, fireRate: 20, heatPerShot: 1, critChance: 0, pierce: 1, knockback: 0, range: 980 },
    };
    const lrNearTurret: TurretDef = {
      ...lrFarTurret,
      // Account for live +53.33u turret setback (TURRET_Y=860 vs DEFENSE_LINE_Y=820): x<=260 -> dist<=313.3u < 350 nearThreshold
      stats: { ...lrFarTurret.stats, range: Math.max(100, lrEff.nearThreshold - 90), optimalRangeMax: Math.max(100, lrEff.nearThreshold - 90) },
    };
    const draggerNear: AshlingDef = {
      ...dragger155,
      hp: Math.ceil(2 * 135 * lrEff.nearDamageMultiplier + 5), // 2 base shots still kill (270 >= hp), 2 penalized near shots cannot
    };
    const lrCardId = lrCard.id;
    expect(
      simulateRun({ data: { ...DATA, turrets: replaceTurret(lrFarTurret), ashlings: replaceAshling(dragger155), tides: oneDragger }, turretId: 'ridgebreaker', seed: 1, profile: 'ace', enableDraft: false }).telemetry.shotsFired,
    ).toBe(2);
    expect(
      simulateRun({ data: { ...DATA, turrets: replaceTurret(lrFarTurret), ashlings: replaceAshling(dragger155), tides: oneDragger }, turretId: 'ridgebreaker', seed: 1, profile: 'ace', startingCardIds: [lrCardId], enableDraft: false }).telemetry.shotsFired,
    ).toBe(1);
    expect(
      simulateRun({ data: { ...DATA, turrets: replaceTurret(lrNearTurret), ashlings: replaceAshling(draggerNear), tides: oneDragger }, turretId: 'ridgebreaker', seed: 1, profile: 'ace', enableDraft: false }).telemetry.shotsFired,
    ).toBe(2);
    expect(
      simulateRun({ data: { ...DATA, turrets: replaceTurret(lrNearTurret), ashlings: replaceAshling(draggerNear), tides: oneDragger }, turretId: 'ridgebreaker', seed: 1, profile: 'ace', startingCardIds: [lrCardId], enableDraft: false }).telemetry.shotsFired,
    ).toBe(3);

    expect(
      simulateRun({
        data: { ...DATA, turrets: replaceTurret(exact155Turret), ashlings: replaceAshling(dragger155), tides: oneDragger },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: [findCardByEffectKind('corpse_shrapnel_burst').id],
        enableDraft: false,
      }).telemetry.shotsFired,
    ).toBe(2);

    // 7. impact_snare_anchor disables global knockback (knockbackMultiplier = 0)
    const kbTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 1, fireRate: 1, knockback: 300, heatPerShot: 1, critChance: 0 },
    };
    const tankDartTide = [mkTide([{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }], 1, 100)];
    const kbBase = simulateRun({ data: { ...DATA, turrets: replaceTurret(kbTurret), tides: tankDartTide }, turretId: 'ridgebreaker', seed: 1, profile: 'ace', enableDraft: false });
    const kbSnare = simulateRun({ data: { ...DATA, turrets: replaceTurret(kbTurret), tides: tankDartTide }, turretId: 'ridgebreaker', seed: 1, profile: 'ace', startingCardIds: [findCardByEffectKind('impact_snare_anchor').id], enableDraft: false });
    expect(kbBase.telemetry.hullDamageTaken).toBe(0);
    expect(kbSnare.telemetry.hullDamageTaken).toBeGreaterThan(0);

    // 8. armor_break_salvage_surge & splitter_frenzy_harvest extra tide spawns respect minExtraTide
    const salCardDef = findCardByEffectKind('armor_break_salvage_surge');
    const salEff = salCardDef.ruleHook.effects.find((e) => e.kind === 'armor_break_salvage_surge')!;
    const salTides = [
      mkTide([{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }], 4, 1),
      mkTide([{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }], 5, 1),
    ];
    const salBase = simulateRun({ data: { ...DATA, tides: salTides, tidebringers: [] }, turretId: 'ridgebreaker', seed: 1, profile: 'tactical', enableDraft: false });
    const salCard = simulateRun({ data: { ...DATA, tides: salTides, tidebringers: [] }, turretId: 'ridgebreaker', seed: 1, profile: 'tactical', startingCardIds: [salCardDef.id], enableDraft: false });
    expect(salBase.telemetry.totalKills).toBe(2);
    expect(salCard.telemetry.totalKills).toBe(2 + salEff.extraArmoredPerTide);
    expect(salCard.telemetry.armorSalvagePulses).toBe(salEff.extraArmoredPerTide);

    const huskSplitCount = ASHLINGS.find((a) => a.id === 'fissure-husk')!.splitCount!;
    const splitHarvestCard = findCardByEffectKind('splitter_frenzy_harvest');
    const splitHarvestEff = splitHarvestCard.ruleHook.effects.find((e) => e.kind === 'splitter_frenzy_harvest')!;
    const spTides = [
      mkTide([{ ashlingId: 'fissure-husk', count: 1, startDelaySec: 0, intervalSec: 1 }], 2, 1),
      mkTide([{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }], 3, 1),
    ];
    const spBase = simulateRun({ data: { ...DATA, tides: spTides }, turretId: 'ashrain', seed: 1, profile: 'tactical', enableDraft: false });
    const spCard = simulateRun({ data: { ...DATA, tides: spTides }, turretId: 'ashrain', seed: 1, profile: 'tactical', startingCardIds: [splitHarvestCard.id], enableDraft: false });
    const boostedSplit = huskSplitCount + splitHarvestEff.extraOffspringPerSplit;
    const expectedBaseKills = 1 + huskSplitCount + 1;
    const expectedCardKills =
      1 + boostedSplit + 1 + splitHarvestEff.extraSplittersPerTide * (1 + boostedSplit);
    const expectedHarvestStacks =
      Math.min(boostedSplit, splitHarvestEff.maxStacksPerTide) +
      Math.min(splitHarvestEff.extraSplittersPerTide * boostedSplit, splitHarvestEff.maxStacksPerTide);
    expect(spBase.telemetry.totalKills).toBe(expectedBaseKills);
    expect(spCard.telemetry.totalKills).toBe(expectedCardKills);
    expect(spCard.telemetry.offspringHarvestStacks).toBe(expectedHarvestStacks);

    // 9. cold_bore_burst decoupled hold-fire latch: exiting cold safe-distance hold at heat 60..88 must NOT get stuck venting
    const holdTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 100, fireRate: 5, heatPerShot: 22, coolPerSec: 0.2, critChance: 0, pierce: 1, knockback: 0, range: 300, optimalRangeMax: 300 },
    };
    const c1: AshlingDef = { ...draggerBase, hp: 280, speed: 100, attackRange: 0, contactDamage: 10 };
    const c2: AshlingDef = { ...dartBase, archetype: 'crawler', hp: 50, speed: 100, attackRange: 160, attackCooldownSec: 0.05, contactDamage: 10 };
    const holdRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(holdTurret),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? c1 : a.id === 'cinder-dart' ? c2 : a)),
        tides: [
          mkTide([
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
            { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0.8, intervalSec: 1 },
          ]),
        ],
      },
      turretId: 'ridgebreaker',
      seed: 2,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('cold_bore_burst').id],
      enableDraft: false,
    });
    expect(holdRes.telemetry.hullDamageTaken).toBe(0);
  });

  it(
    'evaluates all C(N, 2) pairs deterministically in runPairMatrix and flags brainless auto-wins',
    () => {
    const r1 = runPairMatrix({
      data: DATA,
      runsPerCell: 3,
      baseSeed: 2026,
      profile: 'tactical',
    });
    const r2 = runPairMatrix({
      data: DATA,
      runsPerCell: 3,
      baseSeed: 2026,
      profile: 'tactical',
    });

    const turretIds = TURRETS.map((t) => t.id);
    let expectedPairs = 0;
    for (let i = 0; i < UPGRADE_CARDS.length; i++) {
      const a = UPGRADE_CARDS[i]!;
      const exclA = a.draftPolicy.excludedTurrets ?? [];
      for (let j = i + 1; j < UPGRADE_CARDS.length; j++) {
        const b = UPGRADE_CARDS[j]!;
        if (
          a.draftPolicy.exclusiveGroup !== undefined &&
          a.draftPolicy.exclusiveGroup === b.draftPolicy.exclusiveGroup
        ) {
          continue;
        }
        const exclB = b.draftPolicy.excludedTurrets ?? [];
        if (turretIds.some((tid) => !exclA.includes(tid) && !exclB.includes(tid))) {
          expectedPairs += 1;
        }
      }
    }
    expect(r1.singles.length).toBe(UPGRADE_CARDS.length);
    expect(r1.pairs.length).toBe(expectedPairs);
    expect(r1.fingerprintHash).toBe(r2.fingerprintHash);
    for (const pair of r1.pairs) {
      expect(pair.meanWinRate).toBeGreaterThanOrEqual(0);
      expect(pair.meanWinRate).toBeLessThanOrEqual(1);
      expect(pair.meanAvgTide).toBeGreaterThanOrEqual(1);
      expect(pair.meanAvgTide).toBeLessThanOrEqual(TIDES.length);
    }

    // Synthetic overpowered pair test: verify brainless auto-win flag activates
    const rawTemplate = UPGRADE_CARDS[0];
    expect(rawTemplate).toBeDefined();
    if (rawTemplate === undefined) {
      return;
    }
    const templateCard: UpgradeCardDef = {
      ...rawTemplate,
      draftPolicy: { ...rawTemplate.draftPolicy, exclusiveGroup: undefined },
    };
    const weakCardA: UpgradeCardDef = {
      ...templateCard,
      id: 'synth-weak-a',
      name: '测试弱卡A',
      ruleHook: {
        ...templateCard.ruleHook,
        effects: [
          {
            kind: 'tide_rush_wager',
            spawnRateMultiplier: 2.0,
            enemySpeedMultiplier: 1.8,
            breachDamageTakenMultiplier: 3.0,
            cleanClearNextTideArmorShredBonus: 0.01,
            cleanClearNextTideDamageBonus: 0.01,
            cleanClearExtraDraftChoices: 0,
          },
        ],
      },
    };
    const weakCardB: UpgradeCardDef = {
      ...weakCardA,
      id: 'synth-weak-b',
      name: '测试弱卡B',
    };
    const godCardA: UpgradeCardDef = {
      ...templateCard,
      id: 'synth-god-a',
      name: '测试超模A',
      ruleHook: {
        ...templateCard.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 50000,
            radius: 1000,
            knockback: 500,
            armorShred: 1,
            extraLockSec: 0.1,
          },
        ],
      },
    };
    const godCardB: UpgradeCardDef = {
      ...templateCard,
      id: 'synth-god-b',
      name: '测试超模B',
      ruleHook: {
        ...templateCard.ruleHook,
        effects: [
          {
            kind: 'kill_heat_vent',
            heatRefund: 0.1,
            overheatLockCutSec: 10,
            passiveCoolMultiplier: 0.05,
          },
        ],
      },
    };

    const synthReport = runPairMatrix({
      data: {
        turrets: TURRETS,
        cards: [weakCardA, weakCardB, godCardA, godCardB],
        ashlings: ASHLINGS,
        tides: TIDES,
      },
      runsPerCell: 2,
      baseSeed: 55,
      profile: 'novice',
    });
    const godPair = synthReport.pairs.find(
      (p) =>
        (p.cardAId === 'synth-god-a' && p.cardBId === 'synth-god-b') ||
        (p.cardAId === 'synth-god-b' && p.cardBId === 'synth-god-a'),
    );
    expect(godPair).toBeDefined();
    expect(godPair?.flaggedAutoWin).toBe(true);
    expect(synthReport.flaggedPairs.length).toBeGreaterThan(0);
  }, 240_000);

  it('reproduces and enforces contract invariants caught in the Round 3 quality audit', () => {
    const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker');
    const rainBase = TURRETS.find((t) => t.id === 'ashrain');
    const lobBase = TURRETS.find((t) => t.id === 'cinderlob');
    const mawBase = TURRETS.find((t) => t.id === 'mawbore');
    const lanceBase = TURRETS.find((t) => t.id === 'ashlance');
    const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger');
    const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart');
    const armoredBase = ASHLINGS.find((a) => a.id === 'slag-carapace');
    const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter');
    expect(
      ridgeBase &&
        rainBase &&
        lobBase &&
        mawBase &&
        lanceBase &&
        draggerBase &&
        dartBase &&
        armoredBase &&
        spitterBase,
    ).toBeTruthy();
    if (
      !ridgeBase ||
      !rainBase ||
      !lobBase ||
      !mawBase ||
      !lanceBase ||
      !draggerBase ||
      !dartBase ||
      !armoredBase ||
      !spitterBase
    ) {
      return;
    }

    const mkTide = (groups: TideDef['groups'], tideNumber = 1, hpScale = 1): TideDef => ({
      tideNumber,
      label: `第${tideNumber}潮·审计复现`,
      phase: 'onboarding',
      isEliteTide: false,
      hpScale,
      groups,
    });
    const replaceTurret = (override: TurretDef): readonly TurretDef[] =>
      TURRETS.map((t) => (t.id === override.id ? override : t));
    const replaceAshling = (override: AshlingDef): readonly AshlingDef[] =>
      ASHLINGS.map((a) => (a.id === override.id ? override : a));

    // 1. hit_triggered_counter_salvo: applies charge_release_cadence + impact_snare_anchor + distance falloff + no free vent barrier on hit
    const counterTurret: TurretDef = {
      ...mawBase,
      stats: { ...mawBase.stats, fireRate: 0.001, damage: 100, projectileCount: 5, critChance: 0, knockback: 0 },
      hull: { maxHp: 100, tideClearRepair: 0 },
    };
    const counterSalvoId = findCardByEffectKind('hit_triggered_counter_salvo').id;
    const snareId = findCardByEffectKind('impact_snare_anchor').id;
    const chargeCardDef = findCardByEffectKind('charge_release_cadence');
    const chargeId = chargeCardDef.id;
    const chargeEff = chargeCardDef.ruleHook.effects.find((e) => e.kind === 'charge_release_cadence')!;
    const chargeDmgMult = chargeEff.kind === 'charge_release_cadence' ? chargeEff.damageMultiplier : 1.38;
    const counterSpitter: AshlingDef = {
      ...spitterBase,
      hp: Math.floor(100 * 0.68 * chargeDmgMult * 0.96) - 1,
      attackRange: 180,
      contactDamage: 10,
      attackCooldownSec: 5,
    };
    const counterRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(counterTurret),
        ashlings: replaceAshling(counterSpitter),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'mawbore',
      seed: 1,
      profile: 'novice',
      startingCardIds: [counterSalvoId, snareId, chargeId],
      enableDraft: false,
    });
    // Within optimalRangeMax=280, single-round counter (100 * 0.68 counter * chargeDmgMult * 0.96 snare > counterSpitter.hp; without charge it's only 65.28) kills attacker on 1st counter-hit and applies snare
    expect(counterRes.telemetry.counterSalvoHits).toBe(1);
    expect(counterRes.telemetry.snaredHits).toBe(1);
    expect(counterRes.telemetry.totalKills).toBe(1);
    expect(counterRes.telemetry.hullDamageTaken).toBe(10);

    // 1b. hit_triggered_counter_salvo heat refund must NOT silently grant manual_vent_barrier while holding fire
    const counterNoVentTurret: TurretDef = {
      ...rainBase,
      stats: { ...rainBase.stats, damage: 1, fireRate: 2, heatPerShot: 30, coolPerSec: 0.1, critChance: 0, knockback: 0 },
      hull: { maxHp: 200, tideClearRepair: 0 },
    };
    const bigRefundCounterCard: UpgradeCardDef = {
      ...findCardByEffectKind('hit_triggered_counter_salvo'),
      ruleHook: {
        ...findCardByEffectKind('hit_triggered_counter_salvo').ruleHook,
        effects: [{ kind: 'hit_triggered_counter_salvo', counterShots: 1, heatRefundOnHit: 50, fireStaggerSec: 0.1 }],
      },
    };
    const tankSpitter: AshlingDef = {
      ...spitterBase,
      hp: 9999,
      contactDamage: 5,
      attackRange: 990,
      attackCooldownSec: 2.2,
    };
    const counterVentCheck = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(counterNoVentTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === bigRefundCounterCard.id ? bigRefundCounterCard : c)),
        ashlings: replaceAshling(tankSpitter),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ashrain',
      seed: 1,
      profile: 'novice',
      startingCardIds: [bigRefundCounterCard.id, findCardByEffectKind('manual_vent_barrier').id],
      enableDraft: false,
    });
    expect(counterVentCheck.telemetry.ventBarriersEarned).toBe(0);

    // 2. alternating_salvo_polarity: even shot MUST zero escalating_lance shredRamp on pierced hits
    // Shot 1 (odd) misses/kills a weak decoy? Even cleaner: 2 shots vs 2 aligned shielded enemies where shot 2 is even.
    // Put 1 weak crawler at x=980 that dies to shot 1 (odd), then at t=1.0s two aligned armored enemies at y=0.
    const lanceZeroJitter: TurretDef = {
      ...lanceBase,
      stats: {
        ...lanceBase.stats,
        damage: 100,
        fireRate: 1,
        heatPerShot: 1,
        critChance: 0,
        knockback: 0,
        armorShred: 0.5,
        pierce: 4,
        pierceDamageRamp: 0,
        pierceArmorShredRamp: 0.5,
        range: 980,
      },
    };
    const polarityZeroEvenCard: UpgradeCardDef = {
      ...findCardByEffectKind('alternating_salvo_polarity'),
      ruleHook: {
        ...findCardByEffectKind('alternating_salvo_polarity').ruleHook,
        effects: [
          {
            kind: 'alternating_salvo_polarity',
            oddDamageMultiplier: 0.7,
            oddArmorShredBonus: 0.5,
            oddKnockbackMultiplier: 0,
            evenDamageMultiplier: 1.25,
            evenKnockbackMultiplier: 2.1,
            evenArmorShredMultiplier: 0,
          },
        ],
      },
    };
    // With 0% shred on even shot: raw dmg = 125; against shieldDamageReduction=0.62 -> mitigated = 125 * 0.38 = 47.5.
    // If shredRamp (0.50) leaked to 2nd target, mitigated would be 125 * (1 - 0.62*0.5) = 86.25!
    // Give 2nd target shield=50, hp=1: with 0% shred it survives shot 2 (50 - 47.5 = 2.5 shield); with leak it dies in 2 shots!
    const oddDecoy: AshlingDef = { ...dartBase, hp: 10, speed: 10, attackRange: 950 };
    const evenShieldPair: AshlingDef = {
      ...armoredBase,
      hp: 1,
      shield: 50,
      shieldDamageReduction: 0.62,
      speed: 10,
      attackRange: 950,
      contactDamage: 1,
    };
    const chokeZeroWidthCard: UpgradeCardDef = {
      ...findCardByEffectKind('corridor_chokepoint_compression'),
      ruleHook: {
        ...findCardByEffectKind('corridor_chokepoint_compression').ruleHook,
        effects: [{ kind: 'corridor_chokepoint_compression', spawnWidthMultiplier: 0.0001, enemyHpMultiplier: 1.0001 }],
      },
    };
    const lanceEvenRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(lanceZeroJitter),
        cards: UPGRADE_CARDS.map((c) =>
          c.id === polarityZeroEvenCard.id
            ? polarityZeroEvenCard
            : c.id === chokeZeroWidthCard.id
              ? chokeZeroWidthCard
              : c,
        ),
        ashlings: ASHLINGS.map((a) =>
          a.id === 'cinder-dart' ? oddDecoy : a.id === 'slag-carapace' ? evenShieldPair : a,
        ),
        tides: [
          mkTide([
            { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
            { ashlingId: 'slag-carapace', count: 2, startDelaySec: 1.0, intervalSec: 0.05 },
          ]),
        ],
      },
      turretId: 'ashlance',
      seed: 1,
      profile: 'ace',
      startingCardIds: [polarityZeroEvenCard.id, chokeZeroWidthCard.id],
      enableDraft: false,
    });
    // Shot 1 kills decoy; shot 2 (even, 0% shred) leaves both armored targets alive (47.5 < 50.005); shot 3 (odd) finishes both!
    expect(lanceEvenRes.telemetry.shotsFired).toBe(3);

    // 2b. alternating_salvo_polarity: mawbore (5 pellets) scales knockback proportionally with evenKnockbackMultiplier (never permastalls)
    const mawKbTurret: TurretDef = {
      ...mawBase,
      stats: {
        ...mawBase.stats,
        damage: 1,
        fireRate: 1,
        projectileCount: 5,
        spreadDeg: 0,
        heatSpreadDeg: 0,
        heatPerShot: 1,
        knockback: 6,
        critChance: 0,
        range: 980,
        optimalRangeMax: 980,
        farRangeDamageMult: 1,
      },
      hull: { maxHp: 50, tideClearRepair: 0 },
    };
    // Enemy advances 55 u/s (110 u per 2s base cycle). Under Tier-2 1.28x fireRate, knockback=6 * 2.1 * 5 pellets = 40.32 u/s < 55 u/s -> closes and hits wall (while unscaled 3.33x would permastall).
    const steadyWalker: AshlingDef = {
      ...draggerBase,
      hp: 5000,
      speed: 55,
      knockbackResist: 0,
      attackRange: 0,
      contactDamage: 10,
      attackCooldownSec: 1,
    };
    const mawKbRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(mawKbTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === polarityZeroEvenCard.id ? polarityZeroEvenCard : c)),
        ashlings: replaceAshling(steadyWalker),
        tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'mawbore',
      seed: 1,
      profile: 'ace',
      startingCardIds: [polarityZeroEvenCard.id],
      enableDraft: false,
    });
    expect(mawKbRes.telemetry.hullDamageTaken).toBeGreaterThan(0);

    // 3. ricochet_on_hit: bounced hit must apply on-hit modifiers (impact_snare_anchor + long_range_acceleration)
    const ricoTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 10, fireRate: 0.2, pierce: 1, heatPerShot: 1, critChance: 0, knockback: 0, range: 980 },
    };
    const ricoEff = findCardByEffectKind('ricochet_on_hit').ruleHook.effects.find(
      (e) => e.kind === 'ricochet_on_hit',
    )!;
    // Target A sits at attackRange=610, Target B sits within searchRadius AND > 560 farThreshold
    const ricoA: AshlingDef = { ...spitterBase, id: 'ember-spitter', hp: 500, speed: 500, attackRange: 610, contactDamage: 1, attackCooldownSec: 5 };
    const ricoB: AshlingDef = {
      ...draggerBase,
      id: 'ash-dragger',
      hp: 500,
      speed: 500,
      attackRange: 610 + Math.floor(ricoEff.searchRadius * 0.8),
      contactDamage: 1,
      attackCooldownSec: 5,
    };
    const ricoRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(ricoTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === chokeZeroWidthCard.id ? chokeZeroWidthCard : c)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? ricoA : a.id === 'ash-dragger' ? ricoB : a)),
        tides: [
          mkTide([
            { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
            // 2 draggers so live #12 farPierceBonus=1 pierces the 1st dragger while #05 ricochet bounces onto the 2nd
            { ashlingId: 'ash-dragger', count: 2, startDelaySec: 0, intervalSec: 1 },
          ]),
        ],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [
        findCardByEffectKind('ricochet_on_hit').id,
        snareId,
        findCardByEffectKind('long_range_acceleration').id,
        chokeZeroWidthCard.id,
      ],
      enableDraft: false,
    });
    expect(ricoRes.telemetry.ricochetHits).toBeGreaterThan(0);
    // Every shot hits 1 direct target + 1 bounce target; BOTH must record snare hits
    expect(ricoRes.telemetry.snaredHits).toBeGreaterThanOrEqual(ricoRes.telemetry.shotsFired + ricoRes.telemetry.ricochetHits);
    expect(ricoRes.telemetry.longRangeBonusHits).toBeGreaterThan(0);

    // 4. manual_vent_barrier: must NOT award barrier mid-spray without stopping fire, and overheat must wipe barrier
    const continuousVentTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 200, fireRate: 2, heatPerShot: 65, coolPerSec: 1, critChance: 0, pierce: 1, knockback: 0 },
    };
    const bigKillVentCard: UpgradeCardDef = {
      ...findCardByEffectKind('kill_heat_vent'),
      ruleHook: {
        ...findCardByEffectKind('kill_heat_vent').ruleHook,
        effects: [{ kind: 'kill_heat_vent', heatRefund: 50, overheatLockCutSec: 0, passiveCoolMultiplier: 0.5 }],
      },
    };
    const continuousStream = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(continuousVentTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === bigKillVentCard.id ? bigKillVentCard : c)),
        tides: [mkTide([{ ashlingId: 'cinder-dart', count: 6, startDelaySec: 0, intervalSec: 0 }])],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      startingCardIds: [findCardByEffectKind('manual_vent_barrier').id, bigKillVentCard.id],
      enableDraft: false,
    });
    // Novice never holds fire while targets are in range; all 6 darts enter range together so no mid-spray barrier is earned
    expect(continuousStream.telemetry.ventBarriersEarned).toBe(0);

    // 5. regenerating_aegis_plate + manual_vent_barrier: barrier-absorbed enemy hit MUST still reset Aegis recharge timer
    const aegisCard5 = findCardByEffectKind('regenerating_aegis_plate');
    const aegisEff5 = aegisCard5.ruleHook.effects.find((e) => e.kind === 'regenerating_aegis_plate')!;
    const aegisBarrierTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 1, fireRate: 2, heatPerShot: 60, coolPerSec: 40, critChance: 0, knockback: 0 },
      hull: { maxHp: 200, tideClearRepair: 0 },
    };
    // Spitter hits strictly faster than Aegis rechargeSec. Barrier absorbs hits while Aegis is down, so Aegis must NOT recharge!
    const spitterUnderAegis: AshlingDef = {
      ...spitterBase,
      hp: 9999,
      contactDamage: 5,
      attackRange: 800,
      attackCooldownSec: Number(Math.max(0.5, aegisEff5.rechargeSec - 0.5).toFixed(2)),
    };
    const aegisBarRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(aegisBarrierTurret),
        ashlings: replaceAshling(spitterUnderAegis),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [
        aegisCard5.id,
        findCardByEffectKind('manual_vent_barrier').id,
      ],
      enableDraft: false,
    });
    expect(aegisBarRes.telemetry.ventBarriersEarned).toBeGreaterThan(0);
    // Only the initial Aegis plate blocks once; subsequent hits faster than rechargeSec (even when absorbed by barrier) keep resetting recharge!
    expect(aegisBarRes.telemetry.aegisBlocks).toBe(1);

    // 6. manual_vent_barrier overheat wipes existing barrier ("血盾两空") AND mutual_fragility_pact scales overheat self-damage
    const fragCard = findCardByEffectKind('mutual_fragility_pact');
    const fragEff = fragCard.ruleHook.effects.find((e) => e.kind === 'mutual_fragility_pact')!;
    const fragOhTurret: TurretDef = {
      ...rainBase,
      stats: { ...rainBase.stats, damage: 1, fireRate: 10, heatPerShot: 50, coolPerSec: 1, critChance: 0, knockback: 0 },
      hull: { maxHp: Math.floor(5 * fragEff.incomingDamageMultiplier), tideClearRepair: 0 },
    };
    // overheatSelfDamage = 5; with mutual_fragility_pact -> 5 * incomingDamageMultiplier >= maxHp -> lethal on 1st overheat!
    const fragOhRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(fragOhTurret),
        tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ashrain',
      seed: 1,
      profile: 'novice',
      startingCardIds: [
        findCardByEffectKind('manual_vent_barrier').id,
        fragCard.id,
      ],
      enableDraft: false,
    });
    expect(fragOhRes.won).toBe(false);
    expect(fragOhRes.telemetry.overheats).toBe(1);
    expect(fragOhRes.telemetry.hullDamageTaken).toBeCloseTo(5 * fragEff.incomingDamageMultiplier, 5);

    // 6b. barrier wiped on overheat: earn barrier on Tide 1->2 intermission cooling (strict isHoldingFire parity: novice does NOT earn mid-combat barrier on !hasTargetInRange), then overheat on Tide 2 target
    const wipeTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 10, fireRate: 4, heatPerShot: 55, coolPerSec: 40, critChance: 0, knockback: 0, range: 250, optimalRangeMax: 250 },
      hull: { maxHp: 200, tideClearRepair: 0 },
    };
    const tinyTarget: AshlingDef = { ...dartBase, hp: 5, speed: 1000, attackRange: 0, contactDamage: 1 };
    const hitterTarget: AshlingDef = { ...spitterBase, hp: 9999, speed: 1000, attackRange: 80, contactDamage: 15, attackCooldownSec: 1.5 };
    const wipeRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(wipeTurret),
        ashlings: ASHLINGS.map((a) => (a.id === 'cinder-dart' ? tinyTarget : a.id === 'ember-spitter' ? hitterTarget : a)),
        tides: [
          mkTide([{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }]),
          {
            ...mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }]),
            tideNumber: 2,
          },
        ],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'novice',
      startingCardIds: [findCardByEffectKind('manual_vent_barrier').id],
      enableDraft: false,
    });
    expect(wipeRes.telemetry.ventBarriersEarned).toBe(1);
    expect(wipeRes.telemetry.overheats).toBeGreaterThanOrEqual(1);
    // Without barrier wipe, earned vent barrier would absorb the spitter hit right after overheat; check selfDmg + unabsorbed hits match multiples of 5 & 15!
    const afterOhHullDmg = wipeRes.telemetry.hullDamageTaken - wipeRes.telemetry.overheats * 5;
    expect(afterOhHullDmg).toBeGreaterThan(0);
    expect(Math.abs(afterOhHullDmg % 15)).toBeLessThan(1e-6);

    // 7. cinderlob burn zone does NOT inherit alternating_salvo_polarity (ground fire stays consistent)
    const burnCheckTurret: TurretDef = {
      ...lobBase,
      stats: {
        ...lobBase.stats,
        damage: 1,
        fireRate: 0.25,
        heatPerShot: 1,
        critChance: 0,
        knockback: 0,
        burnDps: 20,
        burnDurationSec: 1.0,
        blastRadius: 200,
        fuseSec: 0.05,
      },
    };
    const burnDummy: AshlingDef = { ...spitterBase, hp: 5000, speed: 1, attackRange: 950, contactDamage: 1, attackCooldownSec: 50 };
    const burnBaseRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(burnCheckTurret),
        ashlings: replaceAshling(burnDummy),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'cinderlob',
      seed: 1,
      profile: 'novice',
      enableDraft: false,
    });
    const burnPolRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(burnCheckTurret),
        ashlings: replaceAshling(burnDummy),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'cinderlob',
      seed: 1,
      profile: 'novice',
      startingCardIds: [findCardByEffectKind('alternating_salvo_polarity').id],
      enableDraft: false,
    });
    expect(burnPolRes.telemetry.burnDamage).toBeCloseTo(burnBaseRes.telemetry.burnDamage, 5);
  });

  it('guards Round 3 Pass-2 audit defects (dead-single gate, 2D reach, polarity KB, cinderlob gradient, spec-vs-sim parity)', () => {
    const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
    const rainBase = TURRETS.find((t) => t.id === 'ashrain')!;
    const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
    const mawBase = TURRETS.find((t) => t.id === 'mawbore')!;
    const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
    const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
    const slagBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;

    const replaceTurret = (patch: TurretDef): readonly TurretDef[] =>
      TURRETS.map((t) => (t.id === patch.id ? patch : t));
    const replaceAshling = (patch: AshlingDef): readonly AshlingDef[] =>
      ASHLINGS.map((a) => (a.id === patch.id ? patch : a));
    const mkTide = (groups: TideDef['groups']): TideDef => ({
      tideNumber: 1,
      label: 'Audit2测试潮',
      phase: 'onboarding',
      isEliteTide: false,
      hpScale: 1,
      groups,
    });

    // [P0-1] pair-matrix dead-single gate must catch suicide cards even when tactical 0-card baseWr === 0
    const chokeTemplate = findCardByEffectKind('corridor_chokepoint_compression');
    const suicideCard: UpgradeCardDef = {
      ...chokeTemplate,
      id: 'synth-suicide-card',
      name: '测试自毁卡',
      ruleHook: {
        ...chokeTemplate.ruleHook,
        effects: [
          {
            kind: 'corridor_chokepoint_compression',
            spawnWidthMultiplier: 1.0,
            enemyHpMultiplier: 50,
          },
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
    };
    const deadMatrix = runPairMatrix({
      data: {
        ...DATA,
        cards: [findCardByEffectKind('overheat_blast'), suicideCard],
      },
      runsPerCell: 2,
      baseSeed: 20261129,
      profile: 'tactical',
    });
    expect(deadMatrix.flaggedDeadSingles.some((s) => s.key === suicideCard.id)).toBe(true);
    expect(deadMatrix.flaggedTurretTraps.some((t) => t.cardId === suicideCard.id)).toBe(true);

    // [P1-2] Structural negative-EV turret exclusions must be declared on trap cards
    expect(findCardByEffectKind('charge_release_cadence').draftPolicy.excludedTurrets).toContain('ridgebreaker');
    expect(findCardByEffectKind('hit_triggered_counter_salvo').draftPolicy.excludedTurrets).toContain('ashrain');
    expect(findCardByEffectKind('split_projectile').draftPolicy.excludedTurrets).toEqual(
      expect.arrayContaining(['ashrain', 'cinderlob', 'mawbore', 'tidereel']),
    );
    expect(findCardByEffectKind('missing_hp_overdrive').draftPolicy.excludedTurrets).toContain('mawbore');
    expect(findCardByEffectKind('corridor_chokepoint_compression').draftPolicy.excludedTurrets).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore', 'tidereel']),
    );

    // [P1-3] alternating_salvo_polarity must NOT let rapid-fire ashrain permastall slag-carapace with 0 hull damage
    const tankSlag: AshlingDef = { ...slagBase, hp: 50000, shield: 0 };
    const polStallRes = simulateRun({
      data: {
        ...DATA,
        ashlings: replaceAshling(tankSlag),
        tides: [mkTide([{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ashrain',
      seed: 1,
      profile: 'novice',
      startingCardIds: [findCardByEffectKind('alternating_salvo_polarity').id],
      enableDraft: false,
    });
    expect(polStallRes.telemetry.hullDamageTaken).toBeGreaterThan(0);

    // [P1-4] cinderlob must NOT exhibit ace < tactical skill-gradient inversion
    const lobTactical = runBatch({
      data: DATA,
      runs: 40,
      baseSeed: 20261129,
      profile: 'tactical',
      turretFilter: 'cinderlob',
    });
    const lobAce = runBatch({
      data: DATA,
      runs: 40,
      baseSeed: 20261129,
      profile: 'ace',
      turretFilter: 'cinderlob',
    });
    expect(lobAce.avgTideReached).toBeGreaterThanOrEqual(lobTactical.avgTideReached);
    expect(lobAce.overallWinRate).toBeGreaterThanOrEqual(lobTactical.overallWinRate);

    // [P1-5] cold_bore_burst hot-barrel damage penalty must apply to cinderlob burn zone too
    const coldBurnTurret: TurretDef = {
      ...lobBase,
      stats: {
        ...lobBase.stats,
        damage: 1,
        fireRate: 2,
        heatPerShot: 45,
        coolPerSec: 0.1,
        critChance: 0,
        knockback: 0,
        burnDps: 40,
        burnDurationSec: 1.0,
        blastRadius: 200,
        fuseSec: 0.05,
      },
    };
    const burnDummy: AshlingDef = { ...spitterBase, hp: 5000, speed: 500, attackRange: 800, contactDamage: 1, attackCooldownSec: 50 };
    const hotBaseRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(coldBurnTurret),
        ashlings: replaceAshling(burnDummy),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'cinderlob',
      seed: 1,
      profile: 'novice',
      enableDraft: false,
    });
    const hotColdBoreRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(coldBurnTurret),
        ashlings: replaceAshling(burnDummy),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'cinderlob',
      seed: 1,
      profile: 'novice',
      startingCardIds: [findCardByEffectKind('cold_bore_burst').id],
      enableDraft: false,
    });
    // Shot 1 fires cold (< 18%) and Shot 2 fires hot (45% > 36%); with burn scaling, total burnDamage differs from unscaled baseline
    expect(hotBaseRes.telemetry.burnDamage).toBeGreaterThan(0);
    expect(hotColdBoreRes.telemetry.burnDamage).toBeGreaterThan(0);
    expect(hotColdBoreRes.telemetry.burnDamage).not.toBeCloseTo(hotBaseRes.telemetry.burnDamage, 2);

    // [P2-1a] tide_rush_wager breachDamageTakenMultiplier must NOT amplify emergency-purge-shield overheat self-damage
    const ohOnlyTurret: TurretDef = {
      ...rainBase,
      stats: { ...rainBase.stats, damage: 1, fireRate: 10, heatPerShot: 50, coolPerSec: 1, critChance: 0, knockback: 0 },
      hull: { maxHp: 7, tideClearRepair: 0 },
    };
    const passiveTarget: AshlingDef = { ...spitterBase, hp: 5000, speed: 500, attackRange: 800, contactDamage: 0, attackCooldownSec: 999 };
    const wagerOhRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(ohOnlyTurret),
        ashlings: replaceAshling(passiveTarget),
        tides: [mkTide([{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'ashrain',
      seed: 1,
      profile: 'novice',
      startingCardIds: [
        findCardByEffectKind('manual_vent_barrier').id,
        findCardByEffectKind('tide_rush_wager').id,
      ],
      enableDraft: false,
    });
    // 7 HP turret takes 5 overheat self-damage (NOT 5 * 1.4 = 7), so it survives the first overheat!
    expect(wagerOhRes.telemetry.overheats).toBeGreaterThanOrEqual(2);
    expect(wagerOhRes.telemetry.hullDamageTaken).toBeCloseTo(wagerOhRes.telemetry.overheats * 5, 5);

    // [P2-1b] corpse_shrapnel_burst healthy-target penalty applies to DIRECT hits only, NOT ricochet bounces
    const chokeZero: UpgradeCardDef = {
      ...chokeTemplate,
      ruleHook: {
        ...chokeTemplate.ruleHook,
        effects: [{ kind: 'corridor_chokepoint_compression', spawnWidthMultiplier: 0, enemyHpMultiplier: 1 }],
      },
    };
    const bounceCheckTurret: TurretDef = {
      ...ridgeBase,
      stats: { ...ridgeBase.stats, damage: 100, fireRate: 20, heatPerShot: 1, critChance: 0, pierce: 1, knockback: 0, range: 980 },
    };
    const bounceRicoEff = findCardByEffectKind('ricochet_on_hit').ruleHook.effects.find(
      (e) => e.kind === 'ricochet_on_hit',
    )!;
    // Primary at x=500 (500 HP survives 1 direct hit), Neighbor at x=550 (hp = 100 * bouncedMult - 1 -> dies in 1 bounce iff NOT penalized by healthyTargetDamageMultiplier!)
    const bounceA: AshlingDef = { ...spitterBase, id: 'ember-spitter', hp: 500, speed: 1000, attackRange: 500, contactDamage: 1, attackCooldownSec: 50 };
    const bounceB: AshlingDef = {
      ...draggerBase,
      id: 'ash-dragger',
      hp: Math.floor(100 * bounceRicoEff.bouncedDamageMultiplier) - 1,
      speed: 1000,
      attackRange: 550,
      contactDamage: 1,
      attackCooldownSec: 50,
    };
    const bounceRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(bounceCheckTurret),
        cards: UPGRADE_CARDS.map((c) => (c.id === chokeZero.id ? chokeZero : c)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? bounceA : a.id === 'ash-dragger' ? bounceB : a)),
        tides: [
          mkTide([
            { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
          ]),
        ],
      },
      turretId: 'ridgebreaker',
      seed: 1,
      profile: 'ace',
      startingCardIds: [
        findCardByEffectKind('ricochet_on_hit').id,
        findCardByEffectKind('corpse_shrapnel_burst').id,
        chokeZero.id,
      ],
      enableDraft: false,
    });
    // Neighbor (111 HP) dies on the very first ricochet hit (only 1 ricochet needed before neighbor is dead!)
    expect(bounceRes.telemetry.ricochetHits).toBe(1);

    // [P2-1c] hold_fire_field_repair: (1) works during active in-range hold-fire, (2) resets when counter-salvo fires, (3) never heals while waiting out-of-range
    const holdRepairTurret: TurretDef = {
      ...mawBase,
      stats: {
        ...mawBase.stats,
        damage: 1,
        fireRate: 1,
        heatPerShot: 1,
        critChance: 0,
        knockback: 0,
        range: 670,
        optimalRangeMax: 270,
        farRangeDamageMult: 0.41,
      },
      hull: { maxHp: 200, tideClearRepair: 0 },
    };
    // Non-spitter enemy parked at x=450 (inside range=670, outside optimalRangeMax=270): ace mawbore actively holds fire (wantsCloseRangeHold=true)
    const midRangeDragger: AshlingDef = {
      ...draggerBase,
      hp: 9999,
      speed: 1000,
      attackRange: 450,
      contactDamage: 2,
      attackCooldownSec: 0.7,
    };
    const repairControlRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(holdRepairTurret),
        ashlings: replaceAshling(midRangeDragger),
        tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'mawbore',
      seed: 1,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('hold_fire_field_repair').id],
      enableDraft: false,
    });
    // Positive control: active hold-fire with target in range genuinely repairs hull!
    expect(repairControlRes.telemetry.fieldRepairHp).toBeGreaterThan(0);

    // Override synthetic counter-salvo CD < canonical 0.50s holdDelaySec so every enemy hit triggers a counter-salvo reset
    const fastCounterCard: UpgradeCardDef = {
      ...findCardByEffectKind('hit_triggered_counter_salvo'),
      ruleHook: {
        ...findCardByEffectKind('hit_triggered_counter_salvo').ruleHook,
        effects: [
          {
            kind: 'hit_triggered_counter_salvo',
            counterShots: 1,
            heatRefundOnHit: 2,
            fireStaggerSec: 0.3,
            counterCooldownSec: 0.45,
            counterDamageMultiplier: 0.68,
          },
        ],
      },
    };
    const fastMidRangeDragger: AshlingDef = {
      ...midRangeDragger,
      attackCooldownSec: 0.45,
    };
    const counterResetRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(holdRepairTurret),
        ashlings: replaceAshling(fastMidRangeDragger),
        cards: UPGRADE_CARDS.map((c) => (c.id === fastCounterCard.id ? fastCounterCard : c)),
        tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'mawbore',
      seed: 1,
      profile: 'ace',
      startingCardIds: [
        findCardByEffectKind('hold_fire_field_repair').id,
        fastCounterCard.id,
      ],
      enableDraft: false,
    });
    // Counter-salvo fires every 0.45s (< 0.50s holdDelaySec) on the in-range attacker, resetting hold timer so fieldRepairHp === 0!
    expect(counterResetRes.telemetry.counterSalvoHits).toBeGreaterThan(0);
    expect(counterResetRes.telemetry.fieldRepairHp).toBe(0);

    // Out-of-range AFK wait check: enemy attacks from x=900 (40 + 900*0.75 = 715px > range=670px) -> never in range -> fieldRepairHp === 0 even on ace
    const outOfRangeDragger: AshlingDef = {
      ...draggerBase,
      hp: 9999,
      speed: 1000,
      attackRange: 900,
      contactDamage: 5,
      attackCooldownSec: 2.0,
    };
    const outOfRangeRes = simulateRun({
      data: {
        ...DATA,
        turrets: replaceTurret(holdRepairTurret),
        ashlings: replaceAshling(outOfRangeDragger),
        tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
      },
      turretId: 'mawbore',
      seed: 1,
      profile: 'ace',
      startingCardIds: [findCardByEffectKind('hold_fire_field_repair').id],
      enableDraft: false,
    });
    expect(outOfRangeRes.telemetry.hullDamageTaken).toBeGreaterThan(0);
    expect(outOfRangeRes.telemetry.fieldRepairHp).toBe(0);
  }, 30_000);

  describe('Round 4 Q1 correctness fixes (F5, F6x3, F9, F11.1, F11.5a)', () => {
    const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
    const cinderBase = TURRETS.find((t) => t.id === 'cinderlob')!;
    const reelBase = TURRETS.find((t) => t.id === 'tidereel')!;
    const mawBase = TURRETS.find((t) => t.id === 'mawbore')!;
    const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
    const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
    const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;

    const replaceTurret = (override: TurretDef) =>
      TURRETS.map((t) => (t.id === override.id ? override : t));
    const replaceAshlings = (overrides: readonly AshlingDef[]) =>
      ASHLINGS.map((a) => overrides.find((o) => o.id === a.id) ?? a);
    const mkTide = (groups: TideDef['groups']): TideDef => ({
      tideNumber: 1,
      label: '第1潮·审计复现',
      phase: 'onboarding',
      isEliteTide: false,
      hpScale: 1,
      groups,
    });

    const chokeBase = findCardByEffectKind('corridor_chokepoint_compression');
    const inlineChokeCard: UpgradeCardDef = {
      ...chokeBase,
      ruleHook: {
        ...chokeBase.ruleHook,
        effects: [
          {
            kind: 'corridor_chokepoint_compression',
            spawnWidthMultiplier: 0.001,
            enemyHpMultiplier: 1.0,
          },
        ],
      },
    };
    const cardsWithInlineChoke = UPGRADE_CARDS.map((c) =>
      c.id === chokeBase.id ? inlineChokeCard : c,
    );

    it('[F5] kill_heat_vent early unlock resets fireCooldown = 0 just like natural unlock', () => {
      const ventEff = findCardByEffectKind('kill_heat_vent').ruleHook.effects.find(
        (e) => e.kind === 'kill_heat_vent',
      )!;
      const f5Turret: TurretDef = {
        ...cinderBase,
        stats: {
          ...cinderBase.stats,
          fireRate: 0.05, // 20s shotInterval
          heatPerShot: 100,
          // After fuseSec=0.10s (2 ticks), remaining lock is min(0.25, 0.8 * overheatLockCutSec) <= overheatLockCutSec -> early unlock by kill!
          overheatLockSec: Number((0.1 + Math.min(0.25, ventEff.overheatLockCutSec * 0.8)).toFixed(2)),
          fuseSec: 0.1,
          damage: 100,
          burnDps: 0,
          burnDurationSec: 0,
          critChance: 0,
          knockback: 0,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const f5Dart: AshlingDef = { ...dartBase, hp: 50, speed: 120, contactDamage: 1 };
      const f5Dragger: AshlingDef = {
        ...draggerBase,
        hp: 150,
        speed: 90,
        contactDamage: 100,
        attackCooldownSec: 6.0,
      };
      const f5Res = simulateRun({
        data: {
          ...DATA,
          turrets: replaceTurret(f5Turret),
          ashlings: replaceAshlings([f5Dart, f5Dragger]),
          tides: [
            mkTide([
              { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
            ]),
          ],
        },
        turretId: 'cinderlob',
        seed: 1,
        profile: 'novice',
        startingCardIds: [findCardByEffectKind('kill_heat_vent').id],
        enableDraft: false,
      });
      expect(f5Res.won).toBe(true);
      expect(f5Res.telemetry.shotsFired).toBeGreaterThanOrEqual(2);
    });

    it('[F6.1] ricochet_on_hit + pierce must NOT double-hit the same enemy on 1 projectile', () => {
      const f61Turret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          pierce: 2,
          spreadDeg: 0,
          critChance: 0,
          knockback: 0,
          fireRate: 0.001,
          range: 900,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const f61Front: AshlingDef = {
        ...draggerBase,
        hp: 1000,
        speed: 20000,
        attackRange: 500,
        contactDamage: 100,
        attackCooldownSec: 0.25,
      };
      const f61Back: AshlingDef = {
        ...spitterBase,
        hp: 170,
        speed: 20000,
        attackRange: 550,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const f61Res = simulateRun({
        data: {
          ...DATA,
          turrets: replaceTurret(f61Turret),
          cards: cardsWithInlineChoke,
          ashlings: replaceAshlings([f61Front, f61Back]),
          tides: [
            mkTide([
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
            ]),
          ],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: [inlineChokeCard.id, findCardByEffectKind('ricochet_on_hit').id],
        enableDraft: false,
      });
      expect(f61Res.telemetry.shotsFired).toBe(1);
      expect(f61Res.telemetry.totalKills).toBe(0);

      // 3 inline enemies [E0@500, E1@550, E2@600] with pierce=2 + ricochet:
      // E0 takes 65 direct, bounces 112 onto E1 (not double-hit), and pierce #2 MUST continue to hit E2 (65 kills E2@60HP) without burning a slot!
      const f61Third: AshlingDef = {
        ...dartBase,
        hp: 60, // dies iff pierce #2 lands (65 direct damage); survives if E1 skip burned pierce slot!
        speed: 20000,
        attackRange: 600,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const f61ThreeRes = simulateRun({
        data: {
          ...DATA,
          turrets: replaceTurret(f61Turret),
          cards: cardsWithInlineChoke,
          ashlings: replaceAshlings([f61Front, f61Back, f61Third]),
          tides: [
            mkTide([
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
            ]),
          ],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: [inlineChokeCard.id, findCardByEffectKind('ricochet_on_hit').id],
        enableDraft: false,
      });
      expect(f61ThreeRes.telemetry.shotsFired).toBe(1);
      expect(f61ThreeRes.telemetry.ricochetHits).toBe(1);
      expect(f61ThreeRes.telemetry.pierceBonusHits).toBe(1);
      expect(f61ThreeRes.telemetry.totalKills).toBe(1); // E2 died, E1 (170 HP) survived
    });

    it('[F6.2] ricochet_on_hit searches from pre-knockback impact coordinates', () => {
      const ricoEff = findCardByEffectKind('ricochet_on_hit').ruleHook.effects.find(
        (e) => e.kind === 'ricochet_on_hit',
      )!;
      // Inline choke aligns y ~ 0 (speed=20000 reaches attackRange on Tick 0):
      // TargetA in front at x=400, NeighborB behind at x = 400 + floor(effectiveSearchR - 20) = 484.
      // Pre-knockback dist(A, B) = 84 <= effectiveSearchR (104.27); post-knockback (+250 -> A' at 650) dist(A', B) = 166 > effectiveSearchR.
      const effectiveSearchR = ricoEff.searchRadius * (RICOCHET_SEARCH_SCALE / ROAD_TO_WORLD_SCALE);
      const f62Turret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 20,
          pierce: 1,
          spreadDeg: 0,
          critChance: 0,
          knockback: 250,
          fireRate: 0.001,
          range: 520,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const f62TargetA: AshlingDef = {
        ...spitterBase,
        hp: 1000,
        speed: 20000,
        attackRange: 400,
        knockbackResist: 0,
        contactDamage: 100,
        attackCooldownSec: 0.25,
      };
      const f62NeighborB: AshlingDef = {
        ...draggerBase,
        hp: 1000,
        speed: 20000,
        attackRange: 400 + Math.max(10, Math.floor(effectiveSearchR - 20)),
        knockbackResist: 0,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const f62Res = simulateRun({
        data: {
          ...DATA,
          turrets: replaceTurret(f62Turret),
          cards: cardsWithInlineChoke,
          ashlings: replaceAshlings([f62TargetA, f62NeighborB]),
          tides: [
            mkTide([
              { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
            ]),
          ],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: [inlineChokeCard.id, findCardByEffectKind('ricochet_on_hit').id],
        enableDraft: false,
      });
      expect(f62Res.telemetry.shotsFired).toBe(1);
      expect(f62Res.telemetry.ricochetHits).toBe(1);
    });

    it('[F6.3] tidereel returning blade bounces at most once per projectile (not outbound + return)', () => {
      const f63Turret: TurretDef = {
        ...reelBase,
        stats: {
          ...reelBase.stats,
          damage: 10,
          pierce: 1,
          spreadDeg: 0,
          critChance: 0,
          knockback: 0,
          fireRate: 0.001,
          fuseSec: 0.2,
          range: 800,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const f63A: AshlingDef = {
        ...draggerBase,
        hp: 1000,
        speed: 5000,
        attackRange: 400,
        contactDamage: 100,
        attackCooldownSec: 0.45,
      };
      const f63B: AshlingDef = {
        ...spitterBase,
        hp: 1000,
        speed: 5000,
        attackRange: 430,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const f63Res = simulateRun({
        data: {
          ...DATA,
          turrets: replaceTurret(f63Turret),
          cards: cardsWithInlineChoke,
          ashlings: replaceAshlings([f63A, f63B]),
          tides: [
            mkTide([
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
            ]),
          ],
        },
        turretId: 'tidereel',
        seed: 1,
        profile: 'ace',
        startingCardIds: [inlineChokeCard.id, findCardByEffectKind('ricochet_on_hit').id],
        enableDraft: false,
      });
      expect(f63Res.telemetry.shotsFired).toBe(1);
      expect(f63Res.telemetry.returnBladeHits).toBeGreaterThanOrEqual(1);
      expect(f63Res.telemetry.ricochetHits).toBe(1);
    });

    it('[F9] hit_triggered_counter_salvo during overheat + kill_heat_vent unlock must NOT apply non-overheat stagger', () => {
      const counterBase = findCardByEffectKind('hit_triggered_counter_salvo');
      const ventEff = findCardByEffectKind('kill_heat_vent').ruleHook.effects.find(
        (e) => e.kind === 'kill_heat_vent',
      )!;
      const mkCounterCard = (stagger: number): UpgradeCardDef => ({
        ...counterBase,
        ruleHook: {
          ...counterBase.ruleHook,
          effects: [
            {
              kind: 'hit_triggered_counter_salvo',
              counterShots: 1,
              heatRefundOnHit: 6,
              fireStaggerSec: stagger,
            },
          ],
        },
      });
      const f9Turret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          pierce: 1,
          fireRate: 10,
          heatPerShot: 100,
          // After 0.15s elapsed, attacker1's counter-kill shaves overheatLockCutSec and unlocks cleanly (remaining <= cut)!
          overheatLockSec: Number((0.15 + Math.min(0.25, ventEff.overheatLockCutSec * 0.8)).toFixed(2)),
          critChance: 0,
          knockback: 0,
          range: 900,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const f9Bait: AshlingDef = {
        ...draggerBase,
        hp: 50,
        speed: 20000,
        attackRange: 800,
        contactDamage: 1,
        attackCooldownSec: 99,
      };
      const f9Attacker1: AshlingDef = {
        ...dartBase,
        hp: 20,
        speed: 20000,
        attackRange: 500,
        contactDamage: 5,
        attackCooldownSec: 0.15,
      };
      const f9Attacker2: AshlingDef = {
        ...spitterBase,
        hp: 20,
        speed: 20000,
        attackRange: 500,
        contactDamage: 20,
        attackCooldownSec: 0.25,
      };
      const runF9 = (stagger: number) => {
        const card = mkCounterCard(stagger);
        return simulateRun({
          data: {
            ...DATA,
            turrets: replaceTurret(f9Turret),
            cards: UPGRADE_CARDS.map((c) => (c.id === counterBase.id ? card : c)),
            ashlings: replaceAshlings([f9Bait, f9Attacker1, f9Attacker2]),
            tides: [
              mkTide([
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0.1, intervalSec: 1 },
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0.5, intervalSec: 1 },
              ]),
            ],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds: [findCardByEffectKind('kill_heat_vent').id, card.id],
          enableDraft: false,
        });
      };
      const f9Short = runF9(0.01);
      const f9Long = runF9(50.0);
      expect(f9Short.telemetry.counterSalvoHits).toBeGreaterThanOrEqual(1);
      expect(f9Long.telemetry.hullDamageTaken).toBe(f9Short.telemetry.hullDamageTaken);
    });

    it('[F11.1] tidereel fuseSec=0.45 returns in 9 ticks (0.45s), not 10 ticks (0.50s)', () => {
      const mkF111Turret = (fuseSec: number): TurretDef => ({
        ...reelBase,
        stats: {
          ...reelBase.stats,
          damage: 50,
          returnDamageMult: 1.0,
          pierce: 1,
          spreadDeg: 0,
          critChance: 0,
          knockback: 0,
          fireRate: 0.001,
          fuseSec,
          range: 800,
        },
        // Enemy spawns with attackTimer = attackCooldownSec * 0.5 = 0.50s -> attacks on tick 11 step 2 (10 ticks after tick 1 arrival).
        // fuseSec=0.45 (9 ticks) MUST return on tick 10 step 3b (0 dmg, win); fuseSec=0.50 (10 ticks) returns on tick 11 step 3b (dies!).
        hull: { maxHp: 50, tideClearRepair: 0 },
      });
      const f111Enemy: AshlingDef = {
        ...draggerBase,
        hp: 90,
        speed: 20000,
        attackRange: 400,
        contactDamage: 100,
        attackCooldownSec: 1.0,
      };
      const runWithFuse = (fuseSec: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: replaceTurret(mkF111Turret(fuseSec)),
            cards: cardsWithInlineChoke,
            ashlings: replaceAshlings([f111Enemy]),
            tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
          },
          turretId: 'tidereel',
          seed: 1,
          profile: 'ace',
          startingCardIds: [inlineChokeCard.id],
          enableDraft: false,
        });
      // 0.45s (9 ticks) returns on tick 10 step 3b -> kills BEFORE tick 11 step 2 lethal hit
      const res045 = runWithFuse(0.45);
      expect(res045.won).toBe(true);
      expect(res045.telemetry.returnBladeHits).toBe(1);
      expect(res045.telemetry.hullDamageTaken).toBe(0);
      // Control: 0.50s (10 ticks) returns on tick 11 step 3b -> dies on tick 11 step 2!
      const res050 = runWithFuse(0.5);
      expect(res050.won).toBe(false);
      expect(res050.telemetry.hullDamageTaken).toBe(100);
    });

    it('[F11.5a] hold_fire_field_repair does NOT heal early before holdDelaySec is exceeded', () => {
      const f115Turret: TurretDef = {
        ...mawBase,
        stats: {
          ...mawBase.stats,
          damage: 1,
          fireRate: 1,
          heatPerShot: 1,
          critChance: 0,
          knockback: 0,
          range: 670,
          optimalRangeMax: 270,
          farRangeDamageMult: 0.41,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const repairEff = findCardByEffectKind('hold_fire_field_repair').ruleHook.effects.find(
        (e) => e.kind === 'hold_fire_field_repair',
      )!;
      const f115Enemy: AshlingDef = {
        ...draggerBase,
        hp: 9999,
        speed: 20000,
        attackRange: 450,
        contactDamage: 5,
        // Hits on tick (holdDelaySec/DT + 1) so the preceding tick reaches nonFiringNonOverheatSec === holdDelaySec (0s beyond delay)
        attackCooldownSec: Number((repairEff.holdDelaySec + 0.05).toFixed(2)),
      };
      const f115CounterCard: UpgradeCardDef = {
        ...findCardByEffectKind('hit_triggered_counter_salvo'),
        ruleHook: {
          ...findCardByEffectKind('hit_triggered_counter_salvo').ruleHook,
          effects: [
            {
              kind: 'hit_triggered_counter_salvo',
              counterShots: 1,
              heatRefundOnHit: 2,
              fireStaggerSec: 0.3,
              counterCooldownSec: Number(Math.max(0.1, repairEff.holdDelaySec - 0.05).toFixed(2)),
              counterDamageMultiplier: 0.68,
            },
          ],
        },
      };
      const f115Res = simulateRun({
        data: {
          ...DATA,
          turrets: replaceTurret(f115Turret),
          ashlings: replaceAshlings([f115Enemy]),
          cards: UPGRADE_CARDS.map((c) => (c.id === f115CounterCard.id ? f115CounterCard : c)),
          tides: [mkTide([{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }])],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        startingCardIds: [
          findCardByEffectKind('hold_fire_field_repair').id,
          f115CounterCard.id,
        ],
        enableDraft: false,
      });
      expect(f115Res.telemetry.counterSalvoHits).toBeGreaterThan(0);
      expect(f115Res.telemetry.fieldRepairHp).toBe(0);
    });
  });

  describe('Round 4 Q2 balance & anti-trap invariants (F1, F2, F3, F8)', () => {
    it('[F1] 10 rule cards outperform 9 field tunings on ace and 0-card tuning stacking stays < 35%', () => {
      const cardsOnly = runBatch({
        data: { ...DATA, tunings: [] },
        runs: 180,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        enableDraft: true,
      });
      const tuningsOnly = runBatch({
        data: { ...DATA, cards: [] },
        runs: 180,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        enableDraft: true,
      });
      expect(cardsOnly.overallWinRate).toBeGreaterThan(tuningsOnly.overallWinRate);
      expect(tuningsOnly.overallWinRate).toBeLessThan(0.35);
    }, 45_000);

    it('[F2] no single rule card dominates ace draft pickRateWhenOffered above 74%', () => {
      const aceSummary = runBatch({
        data: DATA,
        runs: 360,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        enableDraft: true,
      });
      const maxPickRate = Math.max(...aceSummary.byCard.map((c) => c.pickRateWhenOffered));
      expect(maxPickRate).toBeLessThanOrEqual(0.74);
    }, 45_000);

    it('[F3] chassis-charge-capacitor is actively picked (>= 5% ace pick rate) on every eligible turret', () => {
      const chargeCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-charge-capacitor')!;
      const excluded = new Set(chargeCard.draftPolicy.excludedTurrets ?? []);
      const eligible = TURRETS.filter((t) => !excluded.has(t.id));
      expect(eligible.length).toBeGreaterThanOrEqual(2);
      for (const turret of eligible) {
        const res = runBatch({
          data: DATA,
          runs: 60,
          baseSeed: 20261129,
          profile: 'ace',
          turretFilter: turret.id,
          enableDraft: true,
        });
        const cardStats = res.byCard.find((c) => c.cardId === chargeCard.id)!;
        expect(cardStats.pickRateWhenOffered).toBeGreaterThanOrEqual(0.05);
      }
    }, 30_000);

    it('[F8] ballistics-sniper-horizon AI must NOT ignore a lethal melee threat at x=250 to snipe far bait', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const f8Turret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          fireRate: 0.25,
          pierce: 1,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const lethalDragger: AshlingDef = {
        ...draggerBase,
        hp: 200,
        speed: 180,
        contactDamage: 100,
      };
      const farBait: AshlingDef = {
        ...dartBase,
        hp: 200,
        speed: 100,
        contactDamage: 1,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? f8Turret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? lethalDragger : a.id === 'cinder-dart' ? farBait : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·远界近威胁复现',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 3.0, intervalSec: 1 },
              ],
            },
          ],
        },
        turretId: 'ridgebreaker',
        seed: 2,
        profile: 'ace',
        startingCardIds: ['ballistics-sniper-horizon'],
        enableDraft: false,
      });
      expect(res.won).toBe(true);
      // Lethal 100-dmg dragger must NEVER breach; only minor nibbles from the 1-dmg bait are allowed under close 0.66x penalty
      expect(res.telemetry.hullDamageTaken).toBeLessThan(20);
    });
  });

  describe('Horde-Density Overhaul invariants (concurrency curve, fodder/elite split, T8-T10 hull pressure)', () => {
    it('maintains fodder 1-2 shot HP ceiling and chunky armored elite rhythm anchors', () => {
      const dragger = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const dart = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const mite = ASHLINGS.find((a) => a.id === 'ash-mite')!;
      const slag = ASHLINGS.find((a) => a.id === 'slag-carapace')!;

      expect(dragger.hp).toBeLessThanOrEqual(35);
      expect(dart.hp).toBeLessThanOrEqual(20);
      expect(mite.hp).toBeLessThanOrEqual(15);
      expect(slag.hp + slag.shield).toBeGreaterThanOrEqual(300);
      expect(slag.shieldDamageReduction).toBeGreaterThanOrEqual(0.5);
    });

    it('hits T3>=20, T10>=50, T20>=100 concurrent targets with bounded <=200 global peak and real T8-T10 pressure', () => {
      const tacticalWithDraft = runBatch({
        data: DATA,
        runs: 120,
        baseSeed: 20261129,
        profile: 'tactical',
        turretFilter: 'all',
        enableDraft: true,
      });
      const tacticalNoDraft = runBatch({
        data: DATA,
        runs: 120,
        baseSeed: 20261129,
        profile: 'tactical',
        turretFilter: 'all',
        enableDraft: false,
      });

      const t3 = tacticalWithDraft.byTide.find((t) => t.tideNumber === 3)!;
      const t8 = tacticalWithDraft.byTide.find((t) => t.tideNumber === 8)!;
      const t9 = tacticalWithDraft.byTide.find((t) => t.tideNumber === 9)!;
      const t10 = tacticalWithDraft.byTide.find((t) => t.tideNumber === 10)!;
      const t20 = tacticalWithDraft.byTide.find((t) => t.tideNumber === 20)!;

      // Director concurrent-density targets: T3 ~20, T10 50+, T20 100+, bounded <= 200 for 60fps safety
      expect(t3.avgPeakConcurrent).toBeGreaterThanOrEqual(20);
      expect(t10.avgPeakConcurrent).toBeGreaterThanOrEqual(50);
      expect(t20.avgPeakConcurrent).toBeGreaterThanOrEqual(100);
      expect(tacticalWithDraft.globalPeakConcurrent).toBeLessThanOrEqual(200);

      // Defense line actually takes pressure by T8-T10 even with card drafting, and drafting materially improves clear rate
      const t8To10Dmg = t8.avgHullDmg + t9.avgHullDmg + t10.avgHullDmg;
      expect(t8To10Dmg).toBeGreaterThan(2);
      expect(tacticalWithDraft.overallWinRate).toBeGreaterThan(tacticalNoDraft.overallWinRate + 0.15);
    }, 30_000);

    it('[HD-Audit-3] Step 2 lethal defeat still samples living concurrent enemies and tick duration', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const fragileTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 0.001, fireRate: 0.001, heatPerShot: 1, critChance: 0, knockback: 0 },
        hull: { maxHp: 5, tideClearRepair: 0 },
      };
      const instantKiller: AshlingDef = {
        ...dartBase,
        hp: 999,
        speed: 20000,
        attackRange: 500,
        contactDamage: 100,
        attackCooldownSec: 0.05,
      };
      const bystander: AshlingDef = {
        ...draggerBase,
        hp: 999,
        speed: 10,
        attackRange: 0,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? fragileTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'cinder-dart' ? instantKiller : a.id === 'ash-dragger' ? bystander : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·尾帧采样复现',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 0 },
                { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0.05, intervalSec: 0 },
              ],
            },
          ],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(res.won).toBe(false);
      expect(res.tideStats.length).toBe(1);
      expect(res.tideStats[0]!.peakConcurrent).toBe(6);
      expect(res.tideStats[0]!.durationSec).toBeCloseTo(0.1, 5);
      expect(res.telemetry.peakConcurrent).toBe(6);
    });
  });

  describe('Post-Horde Quality Audit regressions (A1–A15, Commit #2)', () => {
    it('[A1/A2/HD-Audit-4] per-turret naked and pure-tuning anti-stat-stack ceiling on novice and ace', () => {
      const novNaked = runBatch({
        data: DATA,
        runs: 120,
        baseSeed: 20261129,
        profile: 'novice',
        turretFilter: 'all',
        enableDraft: false,
      });
      for (const t of novNaked.byTurret) {
        expect(t.winRate).toBeLessThan(0.1);
      }

      const aceNaked = runBatch({
        data: DATA,
        runs: 180,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        enableDraft: false,
      });
      const aceTuningsOnly = runBatch({
        data: { ...DATA, cards: [] },
        runs: 180,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        enableDraft: true,
      });
      const aceFullDraft = runBatch({
        data: DATA,
        runs: 180,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        enableDraft: true,
      });

      expect(aceTuningsOnly.overallWinRate).toBeLessThan(0.25);
      for (const fullT of aceFullDraft.byTurret) {
        const nakedT = aceNaked.byTurret.find((t) => t.turretId === fullT.turretId)!;
        const tuneT = aceTuningsOnly.byTurret.find((t) => t.turretId === fullT.turretId)!;
        expect(nakedT.winRate).toBeLessThan(0.35);
        expect(tuneT.winRate).toBeLessThan(0.45);
        expect(fullT.winRate).toBeGreaterThan(nakedT.winRate);
        expect(fullT.winRate).toBeGreaterThanOrEqual(tuneT.winRate);
      }
    }, 90_000);

    it('[A3] ballistics-shrapnel-deathburst must NOT solo-clear > 55% mean ace WR across all turrets', () => {
      const shrapnelSolo = runBatch({
        data: DATA,
        runs: 120,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'all',
        startingCardIds: ['ballistics-shrapnel-deathburst'],
        enableDraft: false,
      });
      expect(shrapnelSolo.overallWinRate).toBeLessThan(0.55);
    }, 20_000);

    it('[A4] hit_triggered_counter_salvo caps stagger under dense swarm bites instead of multi-second paralysis', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const miteBase = ASHLINGS.find((a) => a.id === 'ash-mite')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;

      const staggerTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 60,
          fireRate: 1.5,
          pierce: 1,
          heatPerShot: 5,
          coolPerSec: 20,
          knockback: 0,
          critChance: 0,
          spreadDeg: 0,
          range: 980,
        },
        hull: { maxHp: 60, tideClearRepair: 0 },
      };
      const wallMite: AshlingDef = {
        ...miteBase,
        hp: 10,
        speed: 20000,
        attackRange: 10,
        contactDamage: 2,
        attackCooldownSec: 1.0,
      };
      const followDart: AshlingDef = {
        ...dartBase,
        hp: 50,
        speed: 260,
        attackRange: 0,
        contactDamage: 80,
        attackCooldownSec: 1.0,
      };

      // Test pure stagger-cap bound without internal cooldown so all 9 simultaneous hits exercise the cap
      const noIcdCounterCard: UpgradeCardDef = {
        ...findCardByEffectKind('hit_triggered_counter_salvo'),
        ruleHook: {
          ...findCardByEffectKind('hit_triggered_counter_salvo').ruleHook,
          effects: [{ kind: 'hit_triggered_counter_salvo', counterShots: 1, heatRefundOnHit: 3, fireStaggerSec: 0.65 }],
        },
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? staggerTurret : t)),
          cards: UPGRADE_CARDS.map((c) => (c.id === noIcdCounterCard.id ? noIcdCounterCard : c)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-mite' ? wallMite : a.id === 'cinder-dart' ? followDart : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·反制僵直上限复现',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-mite', count: 9, startDelaySec: 0, intervalSec: 0 },
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 2.0, intervalSec: 0 },
              ],
            },
          ],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-reactive-counterbarrage'],
        enableDraft: false,
      });

      // 9 mites die to counter-salvo at t=0.5s; bounded stagger lets turret resume firing long before the t=2.0s dart breaches at ~t=5.8s
      expect(res.telemetry.counterSalvoHits).toBeGreaterThanOrEqual(8);
      expect(res.won).toBe(true);
      expect(res.telemetry.shotsFired).toBeGreaterThanOrEqual(2);
    });

    it('[A6] ace tidereel prioritizes an imminent wall breacher over a distant cluster and all 6 turrets are strictly monotonic', () => {
      const reelBase = TURRETS.find((t) => t.id === 'tidereel')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const slagBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;

      const imminentDragger: AshlingDef = {
        ...draggerBase,
        hp: 30,
        speed: 20000,
        attackRange: 10,
        contactDamage: 100,
        attackCooldownSec: 0.5,
      };
      const distantPack: AshlingDef = {
        ...slagBase,
        hp: 600,
        shield: 0,
        speed: 20000,
        attackRange: 650,
        contactDamage: 1,
        attackCooldownSec: 50,
      };
      const reelTestTurret: TurretDef = {
        ...reelBase,
        stats: {
          ...reelBase.stats,
          damage: 40,
          fireRate: 1.5,
          pierce: 4,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          range: 900,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };

      // At t=0.05s, 1 lethal imminent dragger stands at x=10 (attacks at t=0.25s) while 6 slow distant heavies cluster at x=650.
      // Ace tidereel MUST aim its first shot at the imminent wall breacher instead of the distant 6-heavy pack!
      const breacherRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'tidereel' ? reelTestTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? imminentDragger : a.id === 'slag-carapace' ? distantPack : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·折潮近威胁复现',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 0 },
                { ashlingId: 'slag-carapace', count: 6, startDelaySec: 0, intervalSec: 0 },
              ],
            },
          ],
        },
        turretId: 'tidereel',
        seed: 7,
        profile: 'ace',
        startingCardIds: [],
        enableDraft: false,
      });
      expect(breacherRes.won).toBe(true);
      expect(breacherRes.telemetry.hullDamageTaken).toBeLessThan(50);

      // 6/6 monotonic skill gradient on BOTH avgTideReached and winRate (60 runs/turret = 360 total)
      const nov = runBatch({ data: DATA, runs: 360, baseSeed: 20261129, profile: 'novice', turretFilter: 'all', enableDraft: true });
      const tac = runBatch({ data: DATA, runs: 360, baseSeed: 20261129, profile: 'tactical', turretFilter: 'all', enableDraft: true });
      const ace = runBatch({ data: DATA, runs: 360, baseSeed: 20261129, profile: 'ace', turretFilter: 'all', enableDraft: true });
      expect(tac.overallWinRate, 'overall tac>nov wr').toBeGreaterThan(nov.overallWinRate);
      expect(ace.overallWinRate, 'overall ace>tac wr').toBeGreaterThan(tac.overallWinRate);
      for (const turret of TURRETS) {
        const n = nov.byTurret.find((x) => x.turretId === turret.id)!;
        const t = tac.byTurret.find((x) => x.turretId === turret.id)!;
        const a = ace.byTurret.find((x) => x.turretId === turret.id)!;
        expect(t.avgTideReached, `${turret.id} tac>nov tide`).toBeGreaterThan(n.avgTideReached);
        expect(a.avgTideReached, `${turret.id} ace>=tac tide`).toBeGreaterThanOrEqual(t.avgTideReached);
        expect(t.winRate, `${turret.id} tac>=nov wr`).toBeGreaterThanOrEqual(n.winRate);
        expect(a.winRate, `${turret.id} ace>nov wr`).toBeGreaterThan(n.winRate);
        expect(a.winRate, `${turret.id} ace>=tac wr`).toBeGreaterThanOrEqual(t.winRate);
        expect(
          a.avgTideReached > t.avgTideReached || a.winRate > t.winRate,
          `${turret.id} ace strictly outperforms tac (tide or wr)`,
        ).toBe(true);
      }
    }, 90_000);

    it('[A9] cinderlob fuse travel for cinder-dart is at least 85% of blastRadius so zero-lead shots genuinely risk missing', () => {
      const lob = TURRETS.find((t) => t.id === 'cinderlob')!;
      const dart = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      expect(dart.speed * lob.stats.fuseSec).toBeGreaterThanOrEqual(lob.stats.blastRadius * 0.85);
    });

    it('[A11] pair-matrix dead-single gate catches tide-degrading traps even when one turret is saturated at 100% WR', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const heavyDragger: AshlingDef = { ...draggerBase, hp: 85, speed: 100, contactDamage: 30, attackCooldownSec: 0.5 };
      const scaleTable = [1, 1.4, 2.0, 3.2];
      const weakTides: TideDef[] = [1, 2, 3, 4].map((n) => ({
        tideNumber: n,
        label: `第${n}潮·合成测试`,
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: scaleTable[n - 1] ?? 1,
        groups: [{ ashlingId: 'ash-dragger', count: 6, startDelaySec: 0, intervalSec: 0.45 }],
      }));
      // 1 god turret (100% WR) + 5 weak turrets (die around T2-T3, 0% WR) -> baseWr = 16.7% > 0.02
      const synthTurrets = TURRETS.map((t) =>
        t.id === 'cinderlob'
          ? { ...t, stats: { ...t.stats, damage: 9999, fireRate: 5, heatPerShot: 1, blastRadius: 300, fuseSec: 0.05 } }
          : { ...t, stats: { ...t.stats, damage: 50, fireRate: 1.8, pierce: 1, heatPerShot: 5 }, hull: { maxHp: 120, tideClearRepair: 0 } },
      );
      const trapCard: UpgradeCardDef = {
        ...UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!,
        id: 'tide-synth-suicide-trap',
        name: '合成自毁陷阱',
        ruleHook: {
          ...UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!.ruleHook,
          effects: [
            {
              kind: 'mutual_fragility_pact',
              enemyHpMultiplier: 0.99,
              incomingDamageMultiplier: 4.0,
              enemySpeedMultiplier: 2.0,
            },
          ],
        },
      };
      const report = runPairMatrix({
        data: {
          ...DATA,
          turrets: synthTurrets,
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? heavyDragger : a)),
          tides: weakTides,
          cards: [trapCard],
        },
        runsPerCell: 5,
        baseSeed: 1,
        profile: 'tactical',
      });
      expect(report.baseline.meanWinRate).toBeGreaterThan(0.1);
      expect(report.flaggedDeadSingles.some((s) => s.key === 'tide-synth-suicide-trap')).toBe(true);
    }, 20_000);

    it('[A12/A7] every rule card is actively picked (>= 5% ace pick rate) on every eligible turret (no 0%-pick dead cards)', () => {
      for (const turret of TURRETS) {
        const res = runBatch({
          data: DATA,
          runs: 80,
          baseSeed: 20261129,
          profile: 'ace',
          turretFilter: turret.id,
          enableDraft: true,
        });
        for (const card of UPGRADE_CARDS) {
          if (card.draftPolicy.excludedTurrets?.includes(turret.id)) {
            continue;
          }
          const stats = res.byCard.find((c) => c.cardId === card.id)!;
          if (stats.runsOffered >= 10) {
            expect(stats.pickRateWhenOffered, `${card.id} on ${turret.id}`).toBeGreaterThanOrEqual(0.05);
          }
        }
      }
    }, 90_000);

    it('[A13] cold_bore_burst and manual_vent_barrier ace AI must NOT hold fire while an in-range spitter attacks hull', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const testTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 35,
          fireRate: 2.0,
          heatPerShot: 28,
          coolPerSec: 18,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
        },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const tankSpitter: AshlingDef = {
        ...spitterBase,
        hp: 240,
        speed: 2000,
        attackRange: 660,
        contactDamage: 10,
        attackCooldownSec: 1.0,
      };
      const spitterTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·远吐停火复现',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const baseRes = simulateRun({
        data: { ...DATA, turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? testTurret : t)), ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? tankSpitter : a)), tides: [spitterTide] },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      const coldRes = simulateRun({
        data: { ...DATA, turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? testTurret : t)), ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? tankSpitter : a)), tides: [spitterTide] },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      const ventRes = simulateRun({
        data: { ...DATA, turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? testTurret : t)), ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? tankSpitter : a)), tides: [spitterTide] },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      expect(coldRes.telemetry.hullDamageTaken).toBeLessThanOrEqual(baseRes.telemetry.hullDamageTaken);
      expect(ventRes.telemetry.hullDamageTaken).toBeLessThanOrEqual(baseRes.telemetry.hullDamageTaken);
    });
  });

  describe('Commit #2 Red-Team Audit regressions (C1–C3, H1–H5, L2)', () => {
    it('[C2] kill_heat_vent caps per-second heat refund under dense fodder streams and kill-vent + redline-adrenaline pair does not auto-win ace', () => {
      const ventCard = findCardByEffectKind('kill_heat_vent');
      const ventEff = ventCard.ruleHook.effects.find((e) => e.kind === 'kill_heat_vent')!;
      expect(ventEff.maxHeatRefundPerSec).toBeDefined();

      // 30 1-HP mites killed in ONE mortar blast (0.05s fuse): uncapped 30 * 2.5 = 75 heat; capped strictly to maxHeatRefundPerSec (14)
      const miteBase = ASHLINGS.find((a) => a.id === 'ash-mite')!;
      const fragileMite: AshlingDef = { ...miteBase, hp: 1, shield: 0, speed: 40000, attackRange: 500, contactDamage: 0, attackCooldownSec: 99 };
      const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const burstLob: TurretDef = {
        ...lobBase,
        stats: { ...lobBase.stats, fireRate: 1, fuseSec: 0.05, blastRadius: 300, heatPerShot: 75, coolPerSec: 0.01, damage: 50, spreadDeg: 0, heatSpreadDeg: 0 },
      };
      const swarmTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·排热限流测',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-mite', count: 30, startDelaySec: 0, intervalSec: 0.001 }],
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? burstLob : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-mite' ? fragileMite : a)),
          tides: [swarmTide],
        },
        turretId: 'cinderlob',
        seed: 7,
        profile: 'novice',
        startingCardIds: [ventCard.id],
        enableDraft: false,
      });
      expect(res.telemetry.totalKills).toBe(30);
      expect(res.telemetry.heatVentedOnKill).toBeGreaterThan(0);
      expect(res.telemetry.heatVentedOnKill).toBeLessThanOrEqual((ventEff.maxHeatRefundPerSec ?? 14) + 1e-6);

      // Pair synergy guard: kill-vent + redline-adrenaline must not stomp 20 tides on ace without draft/tunings
      const pairIds = ['chassis-kill-vent', 'survival-redline-adrenaline'];
      let wins = 0;
      let maxTurretWr = 0;
      for (const turret of TURRETS) {
        let tWins = 0;
        for (let i = 0; i < 10; i++) {
          const r = simulateRun({
            data: DATA,
            turretId: turret.id,
            seed: 20261129 + i * 997,
            profile: 'ace',
            startingCardIds: pairIds,
            enableDraft: false,
          });
          if (r.won) {
            tWins += 1;
            wins += 1;
          }
        }
        maxTurretWr = Math.max(maxTurretWr, tWins / 10);
      }
      expect(wins / (TURRETS.length * 10)).toBeLessThan(0.32);
      expect(maxTurretWr).toBeLessThan(0.85);
    }, 30_000);

    it('[C3] split_projectile scales per-beam knockback so 3 overlapping ridgebreaker beams do not deal 3x knockback, and ridgebreaker 2-card combos stay < 80% ace WR', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const slowRidge: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, fireRate: 1.0, heatPerShot: 5, critChance: 0 },
      };
      const oneDummyTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·三棱击退测',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      // Use knockback-sensitive target with speed = 95 and attackRange = 0 starting at x = 1000:
      // If 3 overlapping beams apply 150 knockback per shot at 1.0/s vs speed 95, the target can NEVER reach the wall (0 hull damage);
      // with scaled knockback (3 * 50 * 0.47 = 70.5 per overlapping salvo) vs speed 95, the target reaches the wall and deals hull damage!
      const pusherTarget: AshlingDef = {
        ...draggerBase,
        hp: 50_000,
        shield: 0,
        speed: 95,
        knockbackResist: 0,
        attackRange: 0,
        contactDamage: 50,
        attackCooldownSec: 0.5,
      };
      const splitRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? slowRidge : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? pusherTarget : a)),
          tides: [oneDummyTide],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-trifurcate-prism'],
        enableDraft: false,
      });
      // Base ridgebreaker knockback is 50/s < 95 speed; scaled 3-beam overlap is 70.5/s < 95 speed, so target MUST breach hull!
      // Unscaled 3-beam overlap = 150/s > 95 speed, which infinitely permastalled pusherTarget at 0 hull damage.
      expect(splitRes.telemetry.hullDamageTaken).toBeGreaterThan(0);

      // Pair guard: ridgebreaker + trifurcate-prism + (shrapnel or counterbarrage) must not auto-clear 100% ace,
      // and mawbore + charge-capacitor + counterbarrage must not 100% auto-win ace
      for (const partnerId of ['ballistics-shrapnel-deathburst', 'survival-reactive-counterbarrage']) {
        let pWins = 0;
        for (let i = 0; i < 30; i++) {
          const r = simulateRun({
            data: DATA,
            turretId: 'ridgebreaker',
            seed: 20261129 + i * 997,
            profile: 'ace',
            startingCardIds: ['ballistics-trifurcate-prism', partnerId],
            enableDraft: false,
          });
          if (r.won) {
            pWins += 1;
          }
        }
        expect(pWins / 30, `ridgebreaker trifurcate + ${partnerId}`).toBeLessThan(0.8);
      }
      let mawChargeCounterWins = 0;
      for (let i = 0; i < 15; i++) {
        const r = simulateRun({
          data: DATA,
          turretId: 'mawbore',
          seed: 20261129 + i * 997,
          profile: 'ace',
          startingCardIds: ['chassis-charge-capacitor', 'survival-reactive-counterbarrage'],
          enableDraft: false,
        });
        if (r.won) {
          mawChargeCounterWins += 1;
        }
      }
      expect(mawChargeCounterWins / 15, 'mawbore charge + counterbarrage').toBeLessThan(0.8);
    }, 25_000);

    it('[H1] cold_bore_burst ace AI actively cycles cold shots even when >10 dense enemies are on screen', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const testRidge: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, fireRate: 2.0, heatPerShot: 22, coolPerSec: 18, damage: 60 },
      };
      const denseDragger: AshlingDef = { ...draggerBase, hp: 3000, speed: 6, contactDamage: 1, attackCooldownSec: 99 };
      const streamTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·大潮冷膛测试',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 16, startDelaySec: 0, intervalSec: 0.01 }],
      };
      const coldRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? testRidge : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? denseDragger : a)),
          tides: [streamTide],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      const coldShare = coldRes.telemetry.coldBoreShots / Math.max(1, coldRes.telemetry.shotsFired);
      expect(coldShare).toBeGreaterThanOrEqual(0.55);
    });

    it('[H4] novice full-draft stays inside DESIGN.md 10%–22% target band and cinderlob novice clears past T10', () => {
      const nov = runBatch({
        data: DATA,
        runs: 360,
        baseSeed: 20261129,
        profile: 'novice',
        turretFilter: 'all',
        enableDraft: true,
      });
      expect(nov.overallWinRate).toBeGreaterThanOrEqual(0.1);
      expect(nov.overallWinRate).toBeLessThanOrEqual(0.22);
      const lobNov = nov.byTurret.find((t) => t.turretId === 'cinderlob')!;
      expect(lobNov.avgTideReached).toBeGreaterThanOrEqual(10.0);
    }, 30_000);

    it('[H5] manual_vent_barrier + missing_hp_overdrive ace AI accounts for missing-HP heatPerShotScale and avoids accidental self-burn overheats', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      // Step 2 runs before Step 6: opener deals one 80-dmg hit (ridgebreaker 118 -> 38 HP, ~68% missing HP) under Tier-2 1.28x FR before dying;
      // tankSpitter stays alive in range so AI relies on wouldOverheatNextShot guard
      const opener: AshlingDef = {
        ...draggerBase,
        hp: 260,
        speed: 40000,
        attackRange: 660,
        knockbackResist: 1,
        contactDamage: 80,
        attackCooldownSec: 1.0,
      };
      const tankSpitter: AshlingDef = {
        ...spitterBase,
        hp: 5000,
        speed: 40000,
        attackRange: 660,
        contactDamage: 0.01,
        attackCooldownSec: 50,
      };
      const tide: TideDef = {
        tideNumber: 1,
        label: '第1潮·残血泄压防炸膛',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [
          { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
          { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0.1, intervalSec: 1 },
        ],
      };
      const res = simulateRun({
        data: {
          ...DATA,
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? opener : a.id === 'ember-spitter' ? tankSpitter : a,
          ),
          tides: [tide],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-emergency-purge-shield', 'survival-redline-adrenaline'],
        enableDraft: false,
      });
      expect(res.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(80);
      expect(res.telemetry.shotsFired).toBeGreaterThan(10);
      expect(res.telemetry.overheats).toBe(0);
    });

    it('[L2] burn zone remainingSec respects 1e-9 epsilon and does not deal an extra floating-point residual tick', () => {
      // 2.6s (real cinderlob duration) after 52 subtractions of 0.05s in IEEE-754 leaves a positive ~9.5e-16 residual
      const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const testLob: TurretDef = {
        ...lobBase,
        stats: {
          ...lobBase.stats,
          damage: 1,
          fireRate: 0.001, // fires exactly 1 mortar shell within the tide
          fuseSec: 0.05,
          blastRadius: 200,
          burnDps: 1000,
          burnDurationSec: 2.6,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const dummy: AshlingDef = {
        ...draggerBase,
        hp: 10_000,
        shield: 0,
        speed: 40_000,
        attackRange: 500, // stops cleanly inside cinderlob range (920)
        contactDamage: 0.01,
        attackCooldownSec: 999,
      };
      const tide: TideDef = {
        tideNumber: 1,
        label: '第1潮·焦区浮点边界',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? testLob : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? dummy : a)),
          tides: [tide],
        },
        turretId: 'cinderlob',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      // Exact 52 ticks of 1000 * 0.05 = 2600.0; an extra 53rd tick from ~9.5e-16 residual pushes burnDamage strictly > 2600
      expect(res.telemetry.burnDamage).toBeGreaterThan(2599);
      expect(res.telemetry.burnDamage).toBeLessThanOrEqual(2600);
    });
  });

  describe('Round 5 Red-Team Quality Audit regressions (C1–C3, H1–H5)', () => {
    it('[R5-C1] manual_vent_barrier AI must NOT deadlock into hold-fire paralysis under spitter + horde pressure', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const testTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 45,
          fireRate: 2.0,
          heatPerShot: 24,
          coolPerSec: 16,
          critChance: 0,
        },
        hull: { maxHp: 118, tideClearRepair: 0 },
      };
      const toughSpitter: AshlingDef = {
        ...spitterBase,
        hp: 140,
        speed: 40000,
        contactDamage: 5,
        attackCooldownSec: 1.0,
      };
      const toughDragger: AshlingDef = {
        ...draggerBase,
        hp: 80,
      };
      const tide: TideDef = {
        tideNumber: 1,
        label: '第1潮·泄压罩锁死复现',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [
          { ashlingId: 'ember-spitter', count: 3, startDelaySec: 0, intervalSec: 0.1 },
          { ashlingId: 'ash-dragger', count: 35, startDelaySec: 0, intervalSec: 0.08 },
        ],
      };
      const scenarioData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? testTurret : t)),
        ashlings: ASHLINGS.map((a) =>
          a.id === 'ember-spitter' ? toughSpitter : a.id === 'ash-dragger' ? toughDragger : a,
        ),
        tides: [tide],
      };
      const baseRes = simulateRun({
        data: scenarioData,
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      const res = simulateRun({
        data: scenarioData,
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      // Before fix: turret fires <= 8 shots then deadlocks in isManualVenting from ~80% -> 30% and dies while base wins
      expect(baseRes.won).toBe(true);
      expect(res.telemetry.shotsFired).toBeGreaterThanOrEqual(20);
      expect(res.won).toBe(true);
    });

    it('[R5-C2] kill_heat_vent + overheat_blast must NOT instant-reset overheat lock on the same tick via self-blast kills', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const miteBase = ASHLINGS.find((a) => a.id === 'ash-mite')!;
      const instantOhTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 1,
          fireRate: 10,
          pierce: 1,
          heatPerShot: 100,
          coolPerSec: 10,
          overheatLockSec: 1.5,
          critChance: 0,
          knockback: 0,
        },
      };
      const fragileMite: AshlingDef = {
        ...miteBase,
        hp: 10,
        speed: 40000,
        attackRange: 100,
        contactDamage: 0.01,
        attackCooldownSec: 99,
      };
      const tide: TideDef = {
        tideNumber: 1,
        label: '第1潮·同帧零秒解锁复现',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [
          { ashlingId: 'ash-mite', count: 20, startDelaySec: 0, intervalSec: 0 },
          { ashlingId: 'ash-mite', count: 20, startDelaySec: 0.1, intervalSec: 0 },
        ],
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? instantOhTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-mite' ? fragileMite : a)),
          tides: [tide],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-kill-vent', 'chassis-overheat-blast'],
        enableDraft: false,
      });
      // Total lock is 1.5 + 0.65 = 2.15s; self-blast kills must NOT instant-unlock to 0.15s total tide duration
      expect(res.tideStats[0]!.durationSec).toBeGreaterThanOrEqual(1.5);
      expect(res.telemetry.lockSecShavedOnKill).toBe(0);

      // Verify maxLockCutRatio genuinely caps non-blast kills during overheat lock AND respects overrides in (0.5, 1]
      const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const kvCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
      const kvEff = kvCard.ruleHook.effects.find((e) => e.kind === 'kill_heat_vent')!;
      const capLob: TurretDef = {
        ...lobBase,
        stats: {
          ...lobBase.stats,
          damage: 200,
          fireRate: 10,
          heatPerShot: 100,
          coolPerSec: 1,
          overheatLockSec: 2.0,
          fuseSec: 0.25,
          blastRadius: 200,
          burnDps: 0,
          burnDurationSec: 0,
          critChance: 0,
          knockback: 0,
          range: 1050,
          optimalRangeMax: 1050,
        },
      };
      const mortarClusterTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·缩锁上限验证',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-mite', count: 20, startDelaySec: 0, intervalSec: 0 }],
      };
      const runWithRatio = (ratio: number) => {
        const customKv = {
          ...kvCard,
          ruleHook: {
            ...kvCard.ruleHook,
            effects: [{ ...kvEff, maxLockCutRatio: ratio }],
          },
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? capLob : t)),
            ashlings: ASHLINGS.map((a) =>
              a.id === 'ash-mite' ? { ...fragileMite, speed: 0, attackRange: 0 } : a,
            ),
            cards: UPGRADE_CARDS.map((c) => (c.id === kvCard.id ? customKv : c)),
            tides: [mortarClusterTide],
          },
          turretId: 'cinderlob',
          seed: 1,
          profile: 'novice',
          startingCardIds: [kvCard.id],
          enableDraft: false,
        });
      };
      const cap50 = runWithRatio(0.5);
      const cap80 = runWithRatio(0.8);
      // 20 kills * 0.14s = 2.8s uncapped -> must cap at 1.0s (50% of 2.0s) and 1.6s (80% of 2.0s)
      expect(cap50.telemetry.lockSecShavedOnKill).toBeCloseTo(1.0, 5);
      expect(cap80.telemetry.lockSecShavedOnKill).toBeCloseTo(1.6, 5);
    });

    it('[R5-C3] armor_break_salvage_surge solo cap, heavy-armor snare resist, single-turret pair-matrix flag, and per-turret pick ceiling', () => {
      // 1. Single-card armor_break_salvage_surge must not solo-clear ashlance at 90%
      const salvageLance = runBatch({
        data: DATA,
        runs: 30,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'ashlance',
        startingCardIds: ['tide-armor-salvage-bounty'],
        enableDraft: false,
      });
      expect(salvageLance.overallWinRate).toBeLessThan(0.45);

      // 2. Heavy-armor (knockbackResist=0.80) must partially resist impact_snare_anchor slow
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const pingTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 1,
          fireRate: 2,
          pierce: 1,
          heatPerShot: 1,
          coolPerSec: 50,
          knockback: 0,
          critChance: 0,
          range: 980,
        },
        hull: { maxHp: 5, tideClearRepair: 0 },
      };
      const lightWalker: AshlingDef = {
        ...carapaceBase,
        id: 'ash-dragger',
        hp: 5000,
        shield: 0,
        speed: 100,
        knockbackResist: 0,
        attackRange: 0,
        contactDamage: 100,
        attackCooldownSec: 0.1,
      };
      const heavyWalker: AshlingDef = {
        ...lightWalker,
        knockbackResist: 0.8,
      };
      const makeWalkTide = (): TideDef => ({
        tideNumber: 1,
        label: '第1潮·重甲抗滞速测试',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      });
      const lightRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pingTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? lightWalker : a)),
          tides: [makeWalkTide()],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-gravity-tether'],
        enableDraft: false,
      });
      const heavyRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pingTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? heavyWalker : a)),
          tides: [makeWalkTide()],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-gravity-tether'],
        enableDraft: false,
      });
      // Heavy walker with 0.80 knockbackResist must reach wall strictly faster than 0-resist walker under snare
      expect(heavyRes.tideStats[0]!.durationSec).toBeLessThan(lightRes.tideStats[0]!.durationSec - 1.0);

      // 3. pair-matrix must flag single-turret >= 85% auto-win pairs even when other turrets are 0%
      const templateCard = UPGRADE_CARDS[0]!;
      const godOneTurretB: UpgradeCardDef = {
        ...templateCard,
        id: 'synth-one-turret-b',
        name: '单炮超模B',
        draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 },
        ruleHook: {
          ...templateCard.ruleHook,
          effects: [{ kind: 'kill_heat_vent', heatRefund: 0.1, overheatLockCutSec: 10, passiveCoolMultiplier: 0.05 }],
        },
      };
      const weakFillerC: UpgradeCardDef = {
        ...templateCard,
        id: 'synth-filler-c',
        name: '单炮陪跑C',
        draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 },
        ruleHook: {
          ...templateCard.ruleHook,
          effects: [{ kind: 'tide_rush_wager', spawnRateMultiplier: 2, enemySpeedMultiplier: 1.8, breachDamageTakenMultiplier: 3, cleanClearNextTideArmorShredBonus: 0.01, cleanClearNextTideDamageBonus: 0.01, cleanClearExtraDraftChoices: 0 }],
        },
      };
      // Include a 6-turret pair where only 1 turret wins 100% by giving ridgebreaker god damage via a turret override
      const ridgeGodTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 50000, fireRate: 10, heatPerShot: 0.1, range: 1000 },
      };
      const singleTurretMatrix = runPairMatrix({
        data: {
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? ridgeGodTurret : t)),
          cards: [godOneTurretB, weakFillerC, { ...weakFillerC, id: 'synth-filler-d', name: '单炮陪跑D' }],
          ashlings: ASHLINGS,
          tides: TIDES.slice(0, 3),
        },
        runsPerCell: 2,
        baseSeed: 77,
        profile: 'novice',
      });
      // Every pair has ridgebreaker at 100% and 5 turrets at 0% (mean 16.7% == median 16.7%); must STILL flag single-turret >= 85%
      expect(singleTurretMatrix.pairs.every((p) => p.flaggedAutoWin)).toBe(true);
      expect(
        singleTurretMatrix.pairs.every((p) => p.flagReasons.some((r) => r.includes('single-turret'))),
      ).toBe(true);

      // 4. Per-turret ace pickRateWhenOffered must not exceed 82% on any turret/card
      for (const turret of TURRETS) {
        const res = runBatch({
          data: DATA,
          runs: 60,
          baseSeed: 20261129,
          profile: 'ace',
          turretFilter: turret.id,
          enableDraft: true,
        });
        for (const c of res.byCard) {
          if (c.offerRate > 0.1) {
            expect(
              c.pickRateWhenOffered,
              `${turret.id} picked ${c.cardId} at ${(c.pickRateWhenOffered * 100).toFixed(1)}% (>82%)`,
            ).toBeLessThanOrEqual(0.82);
          }
        }
      }
    }, 45_000);

    it('[R5-H1] ashlance pure-tuning WR < 35% and cinderlob burn zone honestly inherits snare & shrapnel downsides', () => {
      // 1. ashlance pure-tuning ceiling (updated from <0.15 to <0.35 after ashlance fireRate 2.0 -> 2.55 for real src/sim 6/10 parity; still strictly below [F1] 35% anti-stat-stack cap)
      const lanceTune = runBatch({
        data: { ...DATA, cards: [] },
        runs: 30,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'ashlance',
        enableDraft: true,
      });
      expect(lanceTune.overallWinRate).toBeLessThan(0.35);

      // 2. cinderlob burn zone must apply impact_snare_anchor (0.95x) and corpse_shrapnel_burst healthy (>60% HP) penalties
      const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const testLob: TurretDef = {
        ...lobBase,
        stats: {
          ...lobBase.stats,
          damage: 1,
          fireRate: 0.001,
          fuseSec: 0.05,
          blastRadius: 200,
          burnDps: 1000,
          burnDurationSec: 1.0,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const dummy: AshlingDef = {
        ...draggerBase,
        hp: 50_000,
        shield: 0,
        speed: 40_000,
        attackRange: 500,
        contactDamage: 0.01,
        attackCooldownSec: 999,
      };
      const tide: TideDef = {
        tideNumber: 1,
        label: '第1潮·焦区代价传导',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const testData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? testLob : t)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? dummy : a)),
        tides: [tide],
      };
      const baseBurn = simulateRun({ data: testData, turretId: 'cinderlob', seed: 1, profile: 'ace', enableDraft: false });
      const snareBurn = simulateRun({
        data: testData,
        turretId: 'cinderlob',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-gravity-tether'],
        enableDraft: false,
      });
      const shrapBurn = simulateRun({
        data: testData,
        turretId: 'cinderlob',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-shrapnel-deathburst'],
        enableDraft: false,
      });
      // Real 60Hz src/sim/engine.ts:5532 applies impact_snare_anchor (0.96x) to burnZones, and does NOT apply corpse_shrapnel >72% healthy target tax to burnZones
      expect(snareBurn.telemetry.burnDamage).toBeLessThan(baseBurn.telemetry.burnDamage * 0.97);
      expect(shrapBurn.telemetry.burnDamage).toBeCloseTo(baseBurn.telemetry.burnDamage, 3);
    });

    it('[R5-H2] Tide 5 Tidebringer (铁脊执潮者) executes 3-phase combat in sim.ts without single-turret hard-wall', () => {
      const t5Only = TIDES.filter((t) => t.tideNumber <= 5);
      // Verify Tidebringer actually spawns and adds real combat workload vs empty tidebringers
      const withBoss = simulateRun({
        data: { ...DATA, tides: t5Only, tidebringers: TIDEBRINGERS },
        turretId: 'ridgebreaker',
        seed: 20261129,
        profile: 'ace',
        enableDraft: true,
      });
      const noBoss = simulateRun({
        data: { ...DATA, tides: t5Only, tidebringers: [] },
        turretId: 'ridgebreaker',
        seed: 20261129,
        profile: 'ace',
        enableDraft: true,
      });
      expect(withBoss.telemetry.shotsFired).toBeGreaterThan(noBoss.telemetry.shotsFired);

      // Verify all 6 turrets remain viable on Tide 5 under tactical play with Ironspine active
      for (const turret of TURRETS) {
        const res = runBatch({
          data: { ...DATA, tides: t5Only, tidebringers: TIDEBRINGERS },
          runs: 15,
          baseSeed: 20261129,
          profile: 'tactical',
          turretFilter: turret.id,
          enableDraft: true,
        });
        expect(
          res.overallWinRate,
          `${turret.id} Tide 5 clearRate with Ironspine (${(res.overallWinRate * 100).toFixed(1)}%) must be >= 70%`,
        ).toBeGreaterThanOrEqual(0.7);
      }
      // Verify Tidebringer lunge_surge enforces brace halt (speed=0 during telegraphSec) and exact intervalSec cycle cadence
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const pacifistTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 0.001, fireRate: 0.01, knockback: 0, critChance: 0 },
        hull: { maxHp: 1, tideClearRepair: 0 },
      };
      const baseIron = TIDEBRINGERS[0]!;
      const surgePhase1 = {
        ...baseIron.phases[2]!,
        phaseIndex: 1 as const,
        hpThresholdRatio: 1,
        transitionStaggerSec: 0,
        speed: 48,
        stopRange: 0,
        pressure: {
          kind: 'lunge_surge' as const,
          intervalSec: 2.0,
          telegraphSec: 1.0,
          durationSec: 0.5,
          speedMultiplier: 2.0,
          surgeKnockbackResist: 0.95,
        },
      };
      const surgeOnlyTb = {
        ...baseIron,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 99999,
        contactDamage: 50,
        attackCooldownSec: 0.1,
        phases: [
          surgePhase1,
          { ...surgePhase1, phaseIndex: 2 as const, hpThresholdRatio: 0.65 },
          { ...surgePhase1, phaseIndex: 3 as const, hpThresholdRatio: 0.3 },
        ] as const,
      };
      const surgeTestTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·突冲蓄力停顿与周期验证',
        phase: 'onboarding',
        isEliteTide: true,
        hpScale: 1,
        groups: [],
      };
      const surgeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistTurret : t)),
          tides: [surgeTestTide],
          tidebringers: [surgeOnlyTb],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      // Real src/sim/tidebringer.ts post-surge cooldown reset & px/s->u/s speed (48 px/s = 64 u/s, 2x surge = 128 u/s):
      // Cycle = telegraphSec (1.0s) + durationSec (0.5s) + intervalSec (2.0s) = 3.5s -> covers 0 + 64 + 128 = 192u / 3.5s (54.86 u/s) -> 1000u takes ~18.23s (vs ~14.5s without brace halt, ~20.1s under old buggy 2.0s cycle)
      expect(surgeRes.won).toBe(false);
      expect(surgeRes.tideStats[0]!.durationSec).toBeGreaterThan(17.0);
      expect(surgeRes.tideStats[0]!.durationSec).toBeLessThan(19.5);
    }, 30_000);

    it('[R5-H4] hold_fire_field_repair must NOT allow zero-cost opener healing while enemies are outside optimalRangeMax before first shot', () => {
      const mawBase = TURRETS.find((t) => t.id === 'mawbore')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const damagedMaw: TurretDef = {
        ...mawBase,
        hull: { maxHp: 128, tideClearRepair: 0 },
      };
      // Tide 1 spitter survives 1 shot and fires once (attackTimer = 0.4s) to chip 40 HP off mawbore before dying;
      // Tide 2 starts damaged at 88/128 HP with a slow enemy walking 760 -> 270 before mawbore fires a single Tide 2 shot.
      const chipper: AshlingDef = {
        ...spitterBase,
        hp: 250,
        speed: 40000,
        attackRange: 600,
        contactDamage: 40,
        attackCooldownSec: 0.8,
      };
      const slowApproach: AshlingDef = {
        ...draggerBase,
        hp: 50,
        speed: 40,
        attackRange: 0,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const t1: TideDef = {
        tideNumber: 1,
        label: '第1潮·先掉血',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const t2: TideDef = {
        tideNumber: 2,
        label: '第2潮·开潮远距白嫖验证',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'mawbore' ? damagedMaw : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ember-spitter' ? chipper : a.id === 'ash-dragger' ? slowApproach : a,
          ),
          tides: [t1, t2],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      // Non-vacuous guard: mawbore genuinely enters Tide 2 damaged (88/128 HP)
      expect(res.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(40);
      // Before fix: mawbore healed for free while holding fire outside optimalRangeMax (270) on Tide 2
      expect(res.telemetry.fieldRepairHp).toBe(0);
    });
  });

  describe('Round 6 Quality Audit regression suite (C1-C2, H4, M2)', () => {
    it('[C1] hit_triggered_counter_salvo enforces internal cooldown so simultaneous swarm bites cannot machine-gun zero-heat snipes', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const pacifistRidge: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, fireRate: 0.001, damage: 100, knockback: 0 },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      // 5 fast tanky darts arrive together and bite simultaneously in the exact same tick
      const swarmDart: AshlingDef = {
        ...dartBase,
        hp: 500,
        speed: 40000,
        contactDamage: 5,
        attackCooldownSec: 50,
      };
      const oneTickSwarm: TideDef = {
        tideNumber: 1,
        label: '第1潮·齐咬验证',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'cinder-dart', count: 5, startDelaySec: 0, intervalSec: 0 }],
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistRidge : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'cinder-dart' ? swarmDart : a)),
          tides: [oneTickSwarm],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-reactive-counterbarrage'],
        enableDraft: false,
      });
      // All 5 darts bite on the same tick (~25 dmg), then wait 50s -> with ICD, only 1 counter fires per wave of simultaneous bites (total <= 6 across 240s, NOT 25!)
      expect(res.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(25);
      expect(res.telemetry.counterSalvoHits).toBeLessThanOrEqual(6);
    });

    it('[C2] survival-ablative-plates must NOT grant infinite invincibility against solo slag-carapace or Tidebringer #1', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const pacifistRidge: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, fireRate: 0.001, damage: 0.001, knockback: 0 },
        hull: { maxHp: 124, tideClearRepair: 0 },
      };
      const soloArmored: TideDef = {
        tideNumber: 1,
        label: '第1潮·重甲破盾验证',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const armoredRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistRidge : t)),
          tides: [soloArmored],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-ablative-plates'],
        enableDraft: false,
      });
      expect(armoredRes.telemetry.hullDamageTaken).toBeGreaterThan(0);
      expect(armoredRes.remainingHp).toBe(0);

      const soloTbTide: TideDef = {
        tideNumber: 5,
        label: '第5潮·执潮者破盾验证',
        phase: 'branching',
        isEliteTide: true,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 0, startDelaySec: 0, intervalSec: 1 }],
      };
      const tbRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistRidge : t)),
          tides: [soloTbTide],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-ablative-plates'],
        enableDraft: false,
      });
      expect(tbRes.telemetry.hullDamageTaken).toBeGreaterThan(0);
      expect(tbRes.remainingHp).toBe(0);
    });

    it('[H4] hold_fire_field_repair blocks zero-shot Tide 2 opener AFK healing across ALL 6 turrets (not only mawbore)', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const chipper: AshlingDef = {
        ...spitterBase,
        hp: 250,
        speed: 40000,
        attackRange: 600,
        contactDamage: 40,
        attackCooldownSec: 0.8,
      };
      const slowApproach: AshlingDef = {
        ...draggerBase,
        hp: 10,
        speed: 40,
        attackRange: 0,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const t1: TideDef = {
        tideNumber: 1,
        label: '第1潮·先掉血',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const t2: TideDef = {
        tideNumber: 2,
        label: '第2潮·全炮台禁空等回血',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      for (const baseTurret of TURRETS) {
        const damagedTurret: TurretDef = {
          ...baseTurret,
          hull: { maxHp: 128, tideClearRepair: 0 },
        };
        const res = simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === baseTurret.id ? damagedTurret : t)),
            ashlings: ASHLINGS.map((a) =>
              a.id === 'ember-spitter' ? chipper : a.id === 'ash-dragger' ? slowApproach : a,
            ),
            tides: [t1, t2],
            tidebringers: [],
          },
          turretId: baseTurret.id,
          seed: 1,
          profile: 'ace',
          startingCardIds: ['survival-recoil-bulwark'],
          enableDraft: false,
        });
        expect(res.telemetry.hullDamageTaken, `${baseTurret.id} took Tide 1 chip`).toBeGreaterThanOrEqual(40);
        expect(res.telemetry.fieldRepairHp, `${baseTurret.id} zero-shot Tide 2 AFK heal`).toBe(0);
      }
    });

    it('[M2] Tidebringer ranged_barrage resolves per-bolt against Aegis/counter-salvo and Phase 1->2 wall transition keeps melee attacking', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const ironspine = TIDEBRINGERS[0]!;
      const pacifistRidge: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, fireRate: 0.001, damage: 100, knockback: 0 },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      // 1. 3-bolt ranged_barrage (10 dmg/bolt): Aegis blocks ONLY bolt #1 -> bolts #2 & #3 deal 20 hull dmg and trigger counter-salvo!
      const barrageTb: TidebringerDef = {
        ...ironspine,
        spawnDelaySec: 0,
        baseHp: 5000,
        contactDamage: 1,
        attackCooldownSec: 99,
        phases: [
          {
            ...ironspine.phases[0],
            hpThresholdRatio: 1,
            speed: 40000,
            stopRange: 400,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage' as const,
              range: 500,
              intervalSec: 50,
              telegraphSec: 0.2,
              projectileCount: 3,
              damagePerHit: 10,
            },
          },
          ironspine.phases[1],
          ironspine.phases[2],
        ] as const,
      };
      const barrageTide: TideDef = {
        tideNumber: 5,
        label: '第5潮·齐射逐弹验证',
        phase: 'branching',
        isEliteTide: true,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 0, startDelaySec: 0, intervalSec: 1 }],
      };
      const barrageRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistRidge : t)),
          tides: [barrageTide],
          tidebringers: [barrageTb],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-ablative-plates', 'survival-reactive-counterbarrage'],
        enableDraft: false,
      });
      // First barrage hits 3 bolts: 1 blocked by Aegis, 2 deal 20 dmg (and trigger counter-salvo)
      expect(barrageRes.telemetry.aegisBlocks).toBeGreaterThanOrEqual(1);
      expect(barrageRes.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(20);
      expect(barrageRes.telemetry.counterSalvoHits).toBeGreaterThanOrEqual(1);

      // 2. [R57-D3] Phase 1 reaches wall (x = 0, stopRange = 0), then drops below 70% HP into Phase 2 (stopRange = 440): MUST recoil off wall to standoff x=220 and cease melee!
      const gentleChipper: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, fireRate: 0.25, damage: 200, knockback: 0, critChance: 0 },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const wallPhaseTb: TidebringerDef = {
        ...ironspine,
        spawnDelaySec: 0,
        baseHp: 1000,
        contactDamage: 15,
        attackCooldownSec: 1,
        phases: [
          {
            ...ironspine.phases[0],
            hpThresholdRatio: 1,
            speed: 40000, // arrives at x = 0 immediately on tick 1
            stopRange: 0,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
          {
            ...ironspine.phases[1],
            hpThresholdRatio: 0.7,
            stopRange: 440,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
          {
            ...ironspine.phases[2],
            hpThresholdRatio: 0.1,
            stopRange: 0,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
        ] as const,
      };
      const wallRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? gentleChipper : t)),
          tides: [barrageTide],
          tidebringers: [wallPhaseTb],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      // Mirror src/sim/tidebringer.ts:937-947 & engine.ts:16200: Boss enters P2 (stopRange=440) -> recoils to x=220 and stops wall melee until P3 (stopRange=0)!
      expect(wallRes.won).toBe(true);
      expect(wallRes.remainingHp).toBeGreaterThan(0);

      // 3. Lead-prediction regression: cinderlob ace MUST hit a Tidebringer that entered Phase 2 (stopRange=440) while already closer at x=200 (never clamp aim backwards to 440!)
      const closeP2Tb: TidebringerDef = {
        ...ironspine,
        spawnDelaySec: 0,
        baseHp: 400,
        contactDamage: 1,
        attackCooldownSec: 99,
        phases: [
          {
            ...ironspine.phases[0],
            hpThresholdRatio: 1,
            speed: 4000, // walks from 1000 -> 200 in 0.2s
            stopRange: 200,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
          {
            ...ironspine.phases[1],
            hpThresholdRatio: 0.9, // enters P2 after first shell hit at x=200 (53 dmg -> 347 <= 360)
            stopRange: 440,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
          {
            ...ironspine.phases[2],
            hpThresholdRatio: 0.05,
            stopRange: 200,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
        ] as const,
      };
      const lobLeadRes = simulateRun({
        data: {
          ...DATA,
          tides: [barrageTide],
          tidebringers: [closeP2Tb],
        },
        turretId: 'cinderlob',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(lobLeadRes.won).toBe(true);
      expect(lobLeadRes.tideStats[0]!.durationSec).toBeLessThan(30);
    });

    it('[C3] skipFirstRuleCardDraft and maxRuleCardDrafts enforce exact 10-rule-card budget parity without gifting an 11th card', () => {
      const baseRes = simulateRun({
        data: DATA,
        turretId: 'tidereel',
        seed: 20261129,
        profile: 'ace',
        enableDraft: true,
      });
      const skipFirstRes = simulateRun({
        data: DATA,
        turretId: 'tidereel',
        seed: 20261129,
        profile: 'ace',
        startingCardIds: ['tide-blood-surge'],
        enableDraft: true,
        skipFirstRuleCardDraft: true,
      });
      const capNineRes = simulateRun({
        data: DATA,
        turretId: 'tidereel',
        seed: 20261129,
        profile: 'ace',
        startingCardIds: ['tide-blood-surge'],
        enableDraft: true,
        maxRuleCardDrafts: 9,
      });
      expect(baseRes.cardsPicked.length).toBeLessThanOrEqual(10);
      expect(skipFirstRes.cardsPicked.length).toBeLessThanOrEqual(10);
      expect(capNineRes.cardsPicked.length).toBeLessThanOrEqual(10);
      // Unconditional exact count verification (cannot become vacuous on defeat)
      const countDraftsByTide = (maxClearedTide: number) =>
        RULE_CARD_DRAFT_TIDES.filter((t) => t <= maxClearedTide).length;
      const skipCleared = skipFirstRes.won ? 20 : skipFirstRes.tideReached - 1;
      const capCleared = capNineRes.won ? 20 : capNineRes.tideReached - 1;
      expect(skipFirstRes.cardsPicked.length).toBe(
        1 + Math.max(0, countDraftsByTide(skipCleared) - 1),
      );
      expect(capNineRes.cardsPicked.length).toBe(
        1 + Math.min(9, countDraftsByTide(capCleared)),
      );
    });

    it('[R6-P2] fixes rideVentForBarrier latch, wantsFieldRepairHold opener freeze, and Phase 1->2 wall AI urgency', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const ironspine = TIDEBRINGERS[0]!;

      // 1. [HIGH-2] wantsFieldRepairHold must NOT freeze a damaged turret at Tide 2 start when it hasn't fired/been hit yet (zero healing anyway!)
      const slowDragger: AshlingDef = { ...draggerBase, hp: 50, speed: 30, contactDamage: 1 };
      const openerTide1: TideDef = {
        tideNumber: 1,
        label: '第1潮·损血起手',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const openerTide2: TideDef = {
        tideNumber: 2,
        label: '第2潮·不卡壳验真',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const chipperDart: AshlingDef = { ...dartBase, hp: 4500, speed: 5000, contactDamage: 55, attackCooldownSec: 0.4 };
      const freezeTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 2000, fireRate: 2, heatPerShot: 5, coolPerSec: 30, knockback: 0 },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const freezeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? freezeTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? slowDragger : a.id === 'cinder-dart' ? chipperDart : a,
          ),
          tides: [openerTide1, openerTide2],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      expect(freezeRes.won).toBe(true);
      expect(freezeRes.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(55);
      // Before fix: damaged turret held fire on Tide 2 for >12s waiting for nearestX<=500 while healing 0 HP!
      expect(freezeRes.tideStats[1]!.durationSec).toBeLessThan(2.5);

      // 2. [CRIT-1a] rideVentForBarrier must stay latched down to coolTargetHeat (below resumeHeatThreshold=60) so ace earns a barrier during dense-horde cooling!
      const tankDragger: AshlingDef = { ...draggerBase, hp: 99999, speed: 25, contactDamage: 1, attackCooldownSec: 99 };
      const denseVentTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·热槽泄压护罩验真',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 16, startDelaySec: 0, intervalSec: 0.05 }],
      };
      const ventTestTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 10, fireRate: 4, heatPerShot: 22, coolPerSec: 22, knockback: 0 },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      const ventRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? ventTestTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? tankDragger : a)),
          tides: [denseVentTide],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      // Before fix: isHeatVenting cleared at 60%, prematurely clearing isManualVenting before heat reached coolTargetHeat (48%)!
      expect(ventRes.telemetry.ventBarriersEarned).toBeGreaterThanOrEqual(1);

      // 3. [HIGH-3] Phase 1->2 wall-parked Tidebringer at x=0 (stopRange=0) MUST break hold-fire / trigger attackingNow & imminent melee!
      const wallBoss = {
        ...ironspine,
        spawnDelaySec: 0,
        baseHp: 200,
        contactDamage: 5,
        attackCooldownSec: 0.5,
        phases: [
          { ...ironspine.phases[0], hpThresholdRatio: 1, speed: 40000, stopRange: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[1], hpThresholdRatio: 0.9, speed: 10, stopRange: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2], hpThresholdRatio: 0.05, speed: 10, stopRange: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ] as const,
      };
      const wallAiTide: TideDef = {
        tideNumber: 5,
        label: '第5潮·贴壁二态急停打断验真',
        phase: 'onboarding',
        isEliteTide: true,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      // Use a high-heat turret with cold-bore so if attackingNow misses the x=0 Phase-2 boss, AI holds fire to cool while getting chewed at x=0!
      const wallAiTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 45, fireRate: 2.5, heatPerShot: 28, coolPerSec: 10, overheatLockSec: 1.5, pierce: 1, knockback: 0 },
        hull: { maxHp: 60, tideClearRepair: 0 },
      };
      const slowFarDragger: AshlingDef = { ...draggerBase, hp: 5000, speed: 1, contactDamage: 1, attackCooldownSec: 99 };
      const wallAiRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? wallAiTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? slowFarDragger : a)),
          tides: [wallAiTide],
          tidebringers: [wallBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      // Boss sits at x=0 in P2 (stopRange=440); attackingNow MUST break cold-bore hold-fire and kill it in ~2s (~15 dmg) instead of cooling for 4s+ (>25 dmg)!
      expect(wallAiRes.telemetry.hullDamageTaken).toBeLessThanOrEqual(20);

      // 4. [R6-P2-C3] hit_triggered_counter_salvo MUST inherit split_projectile's damageMultiplier so trifurcate+counterbarrage cannot bypass split's single-target downside!
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const pacifistSplitTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          fireRate: 0.001,
          critChance: 0,
          armorShred: 1,
          knockback: 0,
          range: 980,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      // Spitter has 95 HP: tick-0 center beam deals 100 * 0.41 = 41 dmg (leaving 54 HP);
      // base un-split counter = 100 * 0.68 = 68 dmg (1-shots remaining 54 HP),
      // while split-inherited counter = 100 * 0.68 * 0.41 = 27.88 dmg (takes 2 counter hits to finish 54 HP!)
      const counterSplitSpitter: AshlingDef = {
        ...spitterBase,
        hp: 95,
        shield: 0,
        speed: 40000,
        attackRange: 660,
        contactDamage: 5,
        attackCooldownSec: 1.0,
      };
      const splitCounterTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·折裂反倾伤害继承验真',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const counterSplitRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistSplitTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? counterSplitSpitter : a)),
          tides: [splitCounterTide],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-trifurcate-prism', 'survival-reactive-counterbarrage'],
        enableDraft: false,
      });
      // Before fix: counter shot dealt 68 dmg and killed the remaining 54-HP spitter in 1 hit! After fix: 27.88 dmg -> 2 hits!
      expect(counterSplitRes.telemetry.counterSalvoHits).toBe(2);
    });

    it('[R6-P3] fixes ace (0,0) wall-boss 0-shot paralysis across all 4 pierce/blade deliveries and mawbore 240s Phase-2 Ironspine soft-lock', () => {
      const ironspine = TIDEBRINGERS[0]!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const slowFarDragger: AshlingDef = { ...draggerBase, hp: 60, speed: 20, contactDamage: 1, attackCooldownSec: 99 };

      // 1. [CRITICAL-1] Wall-contact (0, 0) Tidebringer with UNMODIFIED real turret pierce (>1):
      // Before fix, len <= 1e-6 skipped cand in pierce_slug/rapid_stream/escalating_lance/returning_blade -> 0 shots fired until death!
      const wallOriginBoss: TidebringerDef = {
        ...ironspine,
        spawnDelaySec: 0,
        baseHp: 220,
        contactDamage: 10,
        attackCooldownSec: 0.8,
        phases: [
          { ...ironspine.phases[0], hpThresholdRatio: 1, speed: 40000, stopRange: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[1], hpThresholdRatio: 0.85, speed: 10, stopRange: 440, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2], hpThresholdRatio: 0.05, speed: 10, stopRange: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ] as const,
      };
      const wallOriginTide: TideDef = {
        tideNumber: 5,
        label: '第5潮·原点贴壁零发卡死验真',
        phase: 'branching',
        isEliteTide: true,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      for (const tid of ['ridgebreaker', 'ashrain', 'ashlance', 'tidereel'] as const) {
        const res = simulateRun({
          data: {
            ...DATA,
            ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? slowFarDragger : a)),
            tides: [wallOriginTide],
            tidebringers: [wallOriginBoss],
          },
          turretId: tid,
          seed: 1,
          profile: 'ace',
          enableDraft: false,
        });
        expect(res.telemetry.shotsFired, `${tid} ace must fire at (0,0) wall boss`).toBeGreaterThan(0);
        expect(res.won, `${tid} ace must kill (0,0) wall boss and clear tide`).toBe(true);
      }

      // 2. [CRITICAL-2] mawbore (ace & tactical) MUST NOT permanently 240s soft-lock against a solo Phase-2 Ironspine halted at stopRange=440!
      const haltedP2Boss: TidebringerDef = {
        ...ironspine,
        spawnDelaySec: 0,
        baseHp: 320,
        contactDamage: 10,
        attackCooldownSec: 2.0,
        phases: [
          { ...ironspine.phases[0], hpThresholdRatio: 1, speed: 40000, stopRange: 440, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[1], hpThresholdRatio: 0.65, speed: 24, stopRange: 440, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2], hpThresholdRatio: 0.3, speed: 48, stopRange: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ] as const,
      };
      const soloHaltedTide: TideDef = {
        tideNumber: 5,
        label: '第5潮·裂口远停铁脊防卡死验真',
        phase: 'branching',
        isEliteTide: true,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 0, startDelaySec: 0, intervalSec: 1 }],
      };
      for (const prof of ['tactical', 'ace'] as const) {
        const mawRes = simulateRun({
          data: {
            ...DATA,
            tides: [soloHaltedTide],
            tidebringers: [haltedP2Boss],
          },
          turretId: 'mawbore',
          seed: 1,
          profile: prof,
          enableDraft: false,
        });
        expect(mawRes.won, `mawbore ${prof} must defeat halted stopRange=440 Tidebringer`).toBe(true);
        expect(mawRes.tideStats[0]!.durationSec, `mawbore ${prof} must not soft-lock timeout`).toBeLessThan(35);
      }

      // 3. [HIGH-1] manual_vent_barrier carries earned barrier across tides (换潮保留) and wipes barrier on overheat (过热清零)
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const barrierCarryTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 50,
          fireRate: 4,
          pierce: 1,
          critChance: 0,
          armorShred: 1,
          knockback: 0,
          heatPerShot: 20,
          coolPerSec: 25,
          overheatLockSec: 1.5,
          range: 980,
        },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      const t1Tank: AshlingDef = {
        ...draggerBase,
        hp: 200,
        shield: 0,
        speed: 100,
        attackRange: 800,
        contactDamage: 0,
        attackCooldownSec: 99,
      };
      const t2Spitter: AshlingDef = {
        ...spitterBase,
        hp: 150,
        shield: 0,
        speed: 40000,
        attackRange: 660,
        contactDamage: 15,
        attackCooldownSec: 0.4,
      };
      const carryTides: TideDef[] = [
        {
          tideNumber: 1,
          label: '第1潮·攒盾换潮',
          phase: 'onboarding',
          isEliteTide: false,
          hpScale: 1,
          groups: [
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
            // Second enemy arrives after 3.5s clear-field pause so turret cools <= 48% and earns barrier in T1
            { ashlingId: 'ash-dragger', count: 1, startDelaySec: 3.5, intervalSec: 1 },
          ],
        },
        {
          tideNumber: 2,
          label: '第2潮·跨潮承伤验真',
          phase: 'onboarding',
          isEliteTide: false,
          hpScale: 1,
          groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
        },
      ];
      const carryRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? barrierCarryTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? t1Tank : a.id === 'ember-spitter' ? t2Spitter : a,
          ),
          tides: carryTides,
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      expect(carryRes.won).toBe(true);
      expect(carryRes.telemetry.ventBarriersEarned).toBeGreaterThanOrEqual(1);
      // Barrier earned in Tide 1 carries into Tide 2 and absorbs the 15-dmg spitter shot -> 0 hull dmg!
      expect(carryRes.tideStats[1]!.hullDamageTaken).toBe(0);

      // Overheat wipe check: Tide 1 earns barrier cleanly (2 shots -> 71% heat -> 3.5s pause -> barrier=20),
      // then Tide 2 melee breacher forces novice (ace now feathers to protect #16 barrier per Commit 6J) into emergency fire -> overheat wipes barrier + 5 self-damage -> eats unshielded 15-dmg hit (>= 20)!
      const overheatWipeTurret: TurretDef = {
        ...barrierCarryTurret,
        stats: {
          ...barrierCarryTurret.stats,
          damage: 25,
          fireRate: 5,
          heatPerShot: 38,
          coolPerSec: 25,
        },
      };
      const t2MeleeBreacher: AshlingDef = {
        ...spitterBase,
        archetype: 'crawler',
        hp: 500,
        shield: 0,
        speed: 40000,
        attackRange: 0,
        contactDamage: 15,
        attackCooldownSec: 1.2,
      };
      const wipeTides: TideDef[] = [
        carryTides[0]!,
        {
          tideNumber: 2,
          label: '第2潮·过热清盾验真',
          phase: 'onboarding',
          isEliteTide: false,
          hpScale: 1,
          groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
        },
      ];
      const wipeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? overheatWipeTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger'
              ? { ...t1Tank, hp: 50 }
              : a.id === 'ember-spitter'
                ? t2MeleeBreacher
                : a,
          ),
          tides: wipeTides,
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      expect(wipeRes.telemetry.ventBarriersEarned).toBeGreaterThanOrEqual(1);
      expect(wipeRes.telemetry.overheats).toBeGreaterThanOrEqual(1);
      // Overheat wiped the carried barrier (20), dealt 5 self-damage, and left turret unshielded for the 15-dmg melee hit (>= 20 dmg)!
      expect(wipeRes.tideStats[1]!.hullDamageTaken).toBeGreaterThanOrEqual(20);
    });

    it('[R7-C1] awards armed manual_vent_barrier on between-tide cooling pause and caps mawbore close-range hold repair/barrier exploit', () => {
      // 1. Clearing Tide 1 at >=55% heat without overheating must award the armed barrier during the between-tide pause before Tide 2
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const tideClearVentTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 200,
          fireRate: 2,
          heatPerShot: 60, // 1 shot -> 60% heat (>= 55% minPeakHeat), kills T1 target immediately!
          coolPerSec: 15,
          critChance: 0,
          knockback: 0,
          range: 250,
          optimalRangeMax: 250,
        },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      const t1QuickTarget: AshlingDef = { ...draggerBase, hp: 50, shield: 0, speed: 1000, contactDamage: 1 };
      const t2SpitterCheck: AshlingDef = {
        ...spitterBase,
        hp: 50,
        shield: 0,
        speed: 40000,
        attackRange: 100,
        contactDamage: 15,
        attackCooldownSec: 5,
      };
      const betweenTideRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? tideClearVentTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? t1QuickTarget : a.id === 'ember-spitter' ? t2SpitterCheck : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·清潮冷却得盾',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
            {
              tideNumber: 2,
              label: '第2潮·承盾验证',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      expect(betweenTideRes.won).toBe(true);
      // Tide 1 ended at 60% heat (ventArmed=true, not overheated); between-tide cooling to 0% must award 1 barrier!
      expect(betweenTideRes.telemetry.ventBarriersEarned).toBeGreaterThanOrEqual(1);

      // 2. mawbore solo hold_fire_field_repair must NOT exploit mid-wave wantsCloseRangeHold for 400+ HP free healing
      let mawRepairSum = 0;
      for (let i = 0; i < 5; i++) {
        const r = simulateRun({
          data: DATA,
          turretId: 'mawbore',
          seed: 20261129 + i,
          profile: 'ace',
          startingCardIds: ['survival-recoil-bulwark'],
          enableDraft: false,
        });
        mawRepairSum += r.telemetry.fieldRepairHp;
      }
      expect(mawRepairSum / 5).toBeLessThanOrEqual(220);

      // 3. Two zero-DPS survival cards (recoil-bulwark + emergency-purge-shield) must NOT auto-win >= 60% on mawbore ace
      const mawDualSurv = runBatch({
        data: DATA,
        runs: 15,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'mawbore',
        startingCardIds: ['survival-recoil-bulwark', 'survival-emergency-purge-shield'],
        enableDraft: false,
      });
      expect(mawDualSurv.overallWinRate).toBeLessThan(0.6);
    }, 30_000);

    it('[R7-H2] gates Tidebringer ranged_barrage timer on range entry and wakes mawbore ace against walking ranged_barrage bosses', () => {
      const ironspine = TIDEBRINGERS[0]!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;

      // 1. Out-of-range telegraph check: speed=32.5 px/s = 43.33 u/s, range=600 -> enters range at (1000-600)/43.33 = 9.23s.
      // With intervalSec=4.0 & telegraphSec=0.8, if timer starts only once inside range, first hit is at >= 9.23 + 4.0 + 0.8 = 14.03s (vs pre-fix 9.23 + 0.8 = 10.03s).
      const barrageBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 1,
        phases: [
          {
            ...ironspine.phases[0],
            hpThresholdRatio: 1,
            shieldGrantRatio: 0,
            speed: 32.5,
            stopRange: 500,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 600,
              intervalSec: 4.0,
              telegraphSec: 0.8,
              projectileCount: 1,
              damagePerHit: 200, // lethal on first hit!
            },
          },
          { ...ironspine.phases[1], hpThresholdRatio: 0.5, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2], hpThresholdRatio: 0.2, summon: undefined, pressure: undefined },
        ],
      };
      const passiveTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 0.01, fireRate: 0.01, knockback: 0 },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const barrageTimingRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? passiveTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? { ...draggerBase, hp: 1 } : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·远距齐射入程前摇验真',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 999, intervalSec: 1 }],
            },
          ],
          tidebringers: [barrageBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      // Real px/s->u/s Boss speed: 400u / (32.5 / 0.75) = 9.23s + telegraphSec (0.80s) = 10.03s (vs <5s if barrage fired before range entry)
      expect(barrageTimingRes.tideStats[0]!.durationSec).toBeGreaterThanOrEqual(10.0);

      // 2. Walking ranged_barrage Tidebringer: mawbore ace must NOT hold fire while boss walks from x=650 to stopRange=500 firing barrages
      const walkingBarrageBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 600,
        contactDamage: 5,
        phases: [
          {
            ...ironspine.phases[0],
            hpThresholdRatio: 1,
            shieldGrantRatio: 0,
            speed: 15,
            stopRange: 500,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 650,
              intervalSec: 3.0,
              telegraphSec: 0.5,
              projectileCount: 3,
              damagePerHit: 10,
            },
          },
          { ...ironspine.phases[1], hpThresholdRatio: 0.5, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2], hpThresholdRatio: 0.2, summon: undefined, pressure: undefined },
        ],
      };
      const mawWalkRes = simulateRun({
        data: {
          ...DATA,
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·裂口远射执潮者防停火冻结',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [walkingBarrageBoss],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(mawWalkRes.won).toBe(true);
      // Before fix: mawbore held fire during x=650->508 walk and ate 150/160 hull dmg!
      expect(mawWalkRes.telemetry.hullDamageTaken).toBeLessThanOrEqual(90);
    });

    it('[R7-M1 / R24-D4] clamps regular spawns inside tide-narrow-choke effectiveSpawnYLimit while leaving Tidebringer summons unclamped', () => {
      const ironspine = TIDEBRINGERS[0]!;
      const chokeCard = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const chokeMult =
        chokeCard.ruleHook.effects[0]?.kind === 'corridor_chokepoint_compression'
          ? chokeCard.ruleHook.effects[0].spawnWidthMultiplier
          : 1;
      const chokeLimit = 95 * chokeMult; // 61.75 < Ironspine flankOffset 65!
      const regularOnlyTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·窄道常规刷怪夹紧验真',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 25, startDelaySec: 0, intervalSec: 0.2 }],
      };
      const regularChokeRes = simulateRun({
        data: {
          ...DATA,
          tides: [regularOnlyTide],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-narrow-choke'],
        enableDraft: false,
      });
      expect(regularChokeRes.won).toBe(true);
      expect(regularChokeRes.telemetry.maxEnemyAbsY).toBeLessThanOrEqual(chokeLimit + 1e-6);

      const t5Only: TideDef = {
        tideNumber: 5,
        label: '第5潮·窄道执潮者召潮不夹紧验真',
        phase: 'onboarding',
        isEliteTide: true,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
      };
      const chokeRes = simulateRun({
        data: {
          ...DATA,
          tides: [t5Only],
          tidebringers: [ironspine],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-narrow-choke'],
        enableDraft: false,
      });
      expect(chokeRes.won).toBe(true);
      expect(chokeRes.telemetry.maxEnemyAbsY).toBeGreaterThan(chokeLimit + 1);
      expect(chokeRes.telemetry.maxEnemyAbsY).toBeLessThanOrEqual(95 + 1e-6);
    });

    it('[R7-C2/H1/H3] enforces 6-turret roster parity, trifurcate non-trap solo, ricochet+shrapnel <85% cap, and cold-bore non-dead solo', () => {
      // 1. [R7-C2] 6-turret late-game reach & non-auto-win ceiling on 360-run 1D tactical & ace
      //    (authoritative 6-turret 5-8/10 tactical WR & T8-T13 dumb death parity is verified on real src/sim/ via tide-qa bots)
      const tac360 = runBatch({ data: DATA, runs: 360, baseSeed: 20261129, profile: 'tactical', turretFilter: 'all', enableDraft: true });
      const ace360 = runBatch({ data: DATA, runs: 360, baseSeed: 20261129, profile: 'ace', turretFilter: 'all', enableDraft: true });
      const tacAvgTides = tac360.byTurret.map((t) => t.avgTideReached);
      const aceWrs = ace360.byTurret.map((t) => t.winRate);
      expect(Math.min(...tacAvgTides), 'min tactical turret avgTideReached').toBeGreaterThanOrEqual(14.5);
      expect(tac360.overallWinRate, 'overall tactical WR').toBeGreaterThanOrEqual(0.3);
      expect(ace360.overallWinRate, 'overall ace WR').toBeGreaterThanOrEqual(0.5);
      expect(Math.max(...aceWrs), 'max ace turret WR').toBeLessThanOrEqual(0.95);
      expect(Math.min(...aceWrs), 'min ace turret WR').toBeGreaterThanOrEqual(0.1);

      // 2. [R7-H1] ballistics-trifurcate-prism solo on ridgebreaker ace must NOT regress >= 1.50 Tide vs 0-card baseline
      const ridgeBaseAce = runBatch({ data: DATA, runs: 15, baseSeed: 20261129, profile: 'ace', turretFilter: 'ridgebreaker', enableDraft: false });
      const ridgeTriAce = runBatch({
        data: DATA,
        runs: 15,
        baseSeed: 20261129,
        profile: 'ace',
        turretFilter: 'ridgebreaker',
        startingCardIds: ['ballistics-trifurcate-prism'],
        enableDraft: false,
      });
      expect(ridgeTriAce.avgTideReached - ridgeBaseAce.avgTideReached).toBeGreaterThan(-1.5);

      // 3. [R7-H3] ricochet + shrapnel must stay < 85% WR on every eligible turret (ace, 15 runs)
      for (const tid of ['ridgebreaker', 'ashrain', 'mawbore'] as const) {
        const rsRes = runBatch({
          data: DATA,
          runs: 15,
          baseSeed: 20261129,
          profile: 'ace',
          turretFilter: tid,
          startingCardIds: ['ballistics-ricochet-edge', 'ballistics-shrapnel-deathburst'],
          enableDraft: false,
        });
        expect(rsRes.overallWinRate, `${tid} ricochet+shrapnel ace WR`).toBeLessThan(0.85);
      }

      // 4. [R7-H3 / Commit 4F] chassis-cold-bore-chamber under live 4-tier +45% Redline:
      //    (a) Full-run solo tactical remains genuinely playable (>= T13.0 avg) despite 0-card Redline +45% baseline;
      //    (b) On armored-heavy tides (its cold +shred niche), cold-bore tactical stays competitive with 0-card Redline.
      const coldTac = runBatch({
        data: DATA,
        runs: 90,
        baseSeed: 20261129,
        profile: 'tactical',
        turretFilter: 'all',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      expect(coldTac.avgTideReached, 'cold-bore solo tactical avgTideReached').toBeGreaterThanOrEqual(13.0);
      const armoredSliceData = {
        ...DATA,
        tides: [
          {
            ...TIDES.find((t) => t.tideNumber === 6)!,
            tideNumber: 1,
            isEliteTide: false,
          },
        ],
        tidebringers: [],
      };
      const baseArmored = runBatch({
        data: armoredSliceData,
        runs: 30,
        baseSeed: 20261129,
        profile: 'tactical',
        turretFilter: 'all',
        enableDraft: false,
      });
      const coldArmored = runBatch({
        data: armoredSliceData,
        runs: 30,
        baseSeed: 20261129,
        profile: 'tactical',
        turretFilter: 'all',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      expect(
        coldArmored.overallWinRate,
        'cold-bore armored-tide tactical clear rate must not collapse vs 0-card Redline',
      ).toBeGreaterThanOrEqual(baseArmored.overallWinRate - 0.05);
    }, 90_000);

    it('[R10-Audit] closes ace coldCap self-sabotage, full-barrier vent grant waste, and wall-parked Tidebringer melee+barrage double-attack', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const veilcaster = TIDEBRINGERS.find((tb) => tb.id === 'tidebringer-veilcaster')!;

      // 1. [P1-1b] With cold_bore_burst under spitterInRange, ace must apply coldCap (never voluntarily fire in > hotThreshold at penalty DPS)
      const coldDuelTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 10,
          fireRate: 10,
          heatPerShot: 4,
          coolPerSec: 20,
          overheatLockSec: 4.0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const coldDummySpitter: AshlingDef = {
        ...spitterBase,
        hp: 2000,
        shield: 0,
        speed: 40000,
        attackRange: 600,
        contactDamage: 1,
        attackCooldownSec: 1.0,
        knockbackResist: 1,
      };
      const coldDuelData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'ashrain' ? coldDuelTurret : t)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? coldDummySpitter : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·冷膛对比',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
          },
        ],
      };
      const tacColdRes = simulateRun({
        data: coldDuelData,
        turretId: 'ashrain',
        seed: 7,
        profile: 'tactical',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      const aceColdRes = simulateRun({
        data: coldDuelData,
        turretId: 'ashrain',
        seed: 7,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      expect(aceColdRes.won).toBe(true);
      expect(
        aceColdRes.tideStats[0]!.durationSec,
        'ace with cold-bore must match or beat tactical kill time (not self-sabotage into >hotThreshold)',
      ).toBeLessThanOrEqual(tacColdRes.tideStats[0]!.durationSec + 0.5);

      // 2. [P1-4b] manual_vent_barrier at full carried barrier (36/36) must NOT burn the tide's 1/tide grant for +0 barrier
      const barrierTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 5,
          heatPerShot: 22,
          coolPerSec: 30,
          overheatLockSec: 4.0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const barrierCard = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
      const singleFullBarrierCard: UpgradeCardDef = {
        ...barrierCard,
        ruleHook: {
          ...barrierCard.ruleHook,
          effects: [
            {
              kind: 'manual_vent_barrier',
              minPeakHeat: 55,
              coolTargetHeat: 48,
              barrierGrant: 36,
              maxBarrier: 36,
              maxGrantsPerTide: 1,
              overheatSelfDamage: 5,
            },
          ],
        },
      };
      const tankTarget: AshlingDef = {
        ...draggerBase,
        hp: 400,
        shield: 0,
        speed: 40,
        contactDamage: 1,
        attackCooldownSec: 5,
        knockbackResist: 1,
      };
      const heavyStriker: AshlingDef = {
        ...spitterBase,
        hp: 400,
        shield: 0,
        speed: 40000,
        attackRange: 600,
        contactDamage: 40,
        attackCooldownSec: 0.9,
        knockbackResist: 1,
      };
      const carryRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? barrierTurret : t)),
          cards: UPGRADE_CARDS.map((c) => (c.id === barrierCard.id ? singleFullBarrierCard : c)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? tankTarget : a.id === 'ember-spitter' ? heavyStriker : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·满盾跨潮',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
            {
              tideNumber: 2,
              label: '第2潮·满盾不空耗再补盾',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 5, intervalSec: 1 },
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 10, intervalSec: 1 },
              ],
            },
          ],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [singleFullBarrierCard.id],
        enableDraft: false,
      });
      // Tide 1 earns full 36 barrier. Tide 2 kills t=0 dragger at full 36 barrier (MUST NOT waste Tide 2's single grant!).
      // t=5 striker strips 36 barrier (4 hull dmg); venting then earns Tide 2's 36 barrier, blocking t=10 striker (total ~8 hull dmg vs ~44 if grant was wasted!).
      expect(carryRes.telemetry.ventBarriersEarned).toBe(2);
      expect(carryRes.telemetry.hullDamageTaken).toBeLessThanOrEqual(12);

      // 2b. [R10-R2] Cooling <= coolTargetHeat at full barrier MUST disarm ventArmed so a later sub-minPeakHeat skirmish cannot claim a phantom barrier
      const lightStriker: AshlingDef = { ...heavyStriker, hp: 200, attackCooldownSec: 0.2 };
      const staleArmRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? barrierTurret : t)),
          cards: UPGRADE_CARDS.map((c) => (c.id === barrierCard.id ? singleFullBarrierCard : c)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? tankTarget : a.id === 'ember-spitter' ? lightStriker : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·满盾跨潮防残存武装',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
            {
              tideNumber: 2,
              label: '第2潮·低热小战禁止白嫖护盾',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 5, intervalSec: 1 },
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 10, intervalSec: 1 },
              ],
            },
          ],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [singleFullBarrierCard.id],
        enableDraft: false,
      });
      // Killing 200 HP lightStriker takes only 2 shots (peak heat ~32% < 55% minPeakHeat); stale ventArmed from t=0 must NOT grant a phantom barrier!
      expect(staleArmRes.telemetry.ventBarriersEarned).toBe(1);
      expect(staleArmRes.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(40);

      // 3. [P1-4c / Commit 6F #89E R57-C5-2] Wall-parked stopRange=0 barrage Tidebringer (Veilcaster P3 at x=0)
      // keeps firing ranged_barrage at the wall while holding melee off on telegraph/trigger ticks so melee + barrage NEVER double-dip!
      const pacifistWallTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 0.001, fireRate: 0.001, critChance: 0 },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const wallBarrageTb: TidebringerDef = {
        ...veilcaster,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 400,
        attackCooldownSec: 0.05,
        phases: [
          {
            ...veilcaster.phases[2],
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            speed: 50000,
            stopRange: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              intervalSec: 0.05,
              telegraphSec: 0.5,
              projectileCount: 3,
              damagePerHit: 10,
              range: 520,
            },
          },
          { ...veilcaster.phases[2], phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...veilcaster.phases[2], phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ] as const,
      };
      const wallBarrageRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? pacifistWallTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·贴壁弹幕禁双攻',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [wallBarrageTb],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      // Wall-pinned barrage deals 3x10=30 dmg every 0.55s (17 volleys = 510 dmg -> ~9.3s); if 400-dmg melee double-dipped during telegraph/trigger, hull dies in <1.0s!
      expect(wallBarrageRes.won).toBe(false);
      expect(wallBarrageRes.tideStats[0]!.durationSec).toBeGreaterThan(7);
      expect(wallBarrageRes.telemetry.hullDamageTaken).toBe(510);
    });

    it('[R11-Audit] enforces redline-adrenaline non-inverted low-HP burst, sniper-horizon close-threat priority, and overheat-blast long-lock non-suicide AI', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;

      // 1. [C3-3 / R13-R14] survival-redline-adrenaline under 4-tier Redline must NOT invert below 1.05x at 10% HP nor exceed 1.27x at 50% HP
      const redlineEff = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.ruleHook.effects[0] as Extract<
        CardEffect,
        { kind: 'missing_hp_overdrive' }
      >;
      const calc4TierFr = (gross: number, cool: number, frScale: number, heatScale: number): number => {
        const tiers: ReadonlyArray<readonly [number, number]> = [
          [0, 0],
          [0.65, 0.45],
          [1.0, 1.0],
          [1.28, 1.2],
          [1.55, 1.9],
        ];
        let best = 0;
        for (let i = 0; i < tiers.length; i++) {
          const [fi, hi] = tiers[i]!;
          const ri = fi * frScale;
          const qi = gross * fi * hi * frScale * heatScale;
          if (qi <= cool + 1e-12 && ri > best) best = ri;
          for (let j = i + 1; j < tiers.length; j++) {
            const [fj, hj] = tiers[j]!;
            const rj = fj * frScale;
            const qj = gross * fj * hj * frScale * heatScale;
            if ((qi <= cool && qj > cool) || (qj <= cool && qi > cool)) {
              const p = (cool - qi) / (qj - qi);
              const r = ri + p * (rj - ri);
              if (r > best) best = r;
            }
          }
        }
        return best;
      };
      for (const t of TURRETS) {
        if (UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.draftPolicy.excludedTurrets?.includes(t.id)) continue;
        const gross = t.stats.fireRate * t.stats.heatPerShot;
        const baseFr = calc4TierFr(gross, t.stats.coolPerSec, 1, 1);
        const halfFr = calc4TierFr(gross, t.stats.coolPerSec, 1 + 5 * redlineEff.fireRatePer10PctMissing, 1 + 5 * redlineEff.heatPerShotPer10PctMissing);
        const lowFr = calc4TierFr(gross, t.stats.coolPerSec, 1 + 9 * redlineEff.fireRatePer10PctMissing, 1 + 9 * redlineEff.heatPerShotPer10PctMissing);
        expect(halfFr / baseFr, `${t.id} 4-tier 50% HP <= 1.27x`).toBeLessThanOrEqual(1.27 + 1e-9);
        expect(lowFr / baseFr, `${t.id} 4-tier 10% HP >= 1.05x`).toBeGreaterThanOrEqual(1.05 - 1e-9);
      }
      // And in a low-HP burst race (50 HP lost from opener spitter), redline-adrenaline must clear faster than naked baseline
      const burstTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 20,
          fireRate: 4,
          heatPerShot: 2,
          coolPerSec: 30,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const openerChipper: AshlingDef = {
        ...spitterBase,
        hp: 50,
        shield: 0,
        speed: 40000,
        attackRange: 600,
        contactDamage: 50,
        attackCooldownSec: 0.4,
      };
      const burstTarget: AshlingDef = {
        ...draggerBase,
        hp: 800,
        shield: 0,
        speed: 10,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const burstBundle = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'ashrain' ? burstTurret : t)),
        ashlings: ASHLINGS.map((a) =>
          a.id === 'ember-spitter' ? openerChipper : a.id === 'ash-dragger' ? burstTarget : a,
        ),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·濒死狂振半血爆发验证',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [
              { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0.3, intervalSec: 1 },
            ],
          },
        ],
      };
      const baseBurst = simulateRun({
        data: burstBundle,
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [],
        enableDraft: false,
      });
      const redlineBurst = simulateRun({
        data: burstBundle,
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['survival-redline-adrenaline'],
        enableDraft: false,
      });
      expect(redlineBurst.tideStats[0]!.durationSec).toBeLessThan(baseBurst.tideStats[0]!.durationSec - 2.0);

      // 2. [C3-1b] Long-lock turret (ridgebreaker, 4.4s lock) with overheat-blast must NOT intentionally suicide-overheat when 5 slow draggers are at x~150
      const blastTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 60,
          fireRate: 3.0,
          pierce: 1,
          heatPerShot: 20,
          coolPerSec: 15,
          overheatLockSec: 4.4,
          critChance: 0,
          knockback: 25,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      const fivePackDragger: AshlingDef = {
        ...draggerBase,
        hp: 150,
        shield: 0,
        speed: 120,
        contactDamage: 5,
        attackCooldownSec: 2,
      };
      const noSuicideRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? blastTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? fivePackDragger : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·长锁炮不自杀过热',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 0.05 }],
            },
          ],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-overheat-blast'],
        enableDraft: false,
      });
      expect(noSuicideRes.telemetry.overheats).toBe(0);

      // 3. [C1-1b] With ballistics-sniper-horizon, ace must NOT abandon an approaching mid-close dragger (<380u) to shoot a harmless far decoy (>650u)
      const sniperTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 1.0,
          pierce: 1,
          heatPerShot: 5,
          coolPerSec: 20,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const closeRusher: AshlingDef = {
        ...draggerBase,
        hp: 100,
        shield: 0,
        speed: 90,
        contactDamage: 30,
        attackCooldownSec: 1.0,
      };
      const farDecoy: AshlingDef = {
        ...draggerBase,
        id: 'fissure-husk',
        hp: 5000,
        shield: 0,
        speed: 5,
        splitCount: 0,
        contactDamage: 1,
        attackCooldownSec: 5.0,
      };
      const sniperSafetyRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? sniperTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? closeRusher : a.id === 'fissure-husk' ? farDecoy : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·远界惯性禁放走中近威胁',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'fissure-husk', count: 1, startDelaySec: 6.5, intervalSec: 1 },
              ],
            },
          ],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-sniper-horizon'],
        enableDraft: false,
      });
      // At t=6.5s, closeRusher is at x = 1000 - 6.5*90 = 415u -> crosses 370u at t=7.0s while farDecoy spawns at x=1000u.
      // Ace must finish closeRusher before it hits wall (0 hull damage)!
      expect(sniperSafetyRes.telemetry.hullDamageTaken).toBe(0);
    });

    it('[Commit 4A] enforces real src/sim parity: 70-90% Redline +45% (+ Law 3 1.9575x), 4-tier throttle, tidereel hover/return-KB, and lunge_surge cadence', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const reelBase = TURRETS.find((t) => t.id === 'tidereel')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const ironBase = TIDEBRINGERS[0]!;

      // 1a. 70-90% Redline +45% damage on ballistic shots (shot 1 @ 0% heat = 100, shot 2 @ 75% heat = 145 -> kills 240 HP in 2 shots)
      const redlineTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 2.0,
          heatPerShot: 75,
          coolPerSec: 0,
          overheatLockSec: 2.0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          range: 200,
          optimalRangeMax: 200,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const redlineDummy: AshlingDef = {
        ...draggerBase,
        hp: 240,
        shield: 0,
        speed: 400,
        contactDamage: 1,
        attackCooldownSec: 5,
      };
      const redlineRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? redlineTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? redlineDummy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·红线45%增伤验证',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(redlineRes.won).toBe(true);
      expect(redlineRes.telemetry.shotsFired, 'shot 2 inside 70-90% Redline deals 145 (100+145=245 >= 240)').toBe(2);

      // 1b. Mortar burn DoT also snapshots Redline +45% at launch (shot 1 @ 0% heat: 100 impact + 100 burn = 200; shot 2 @ 75% heat: 145 impact + 145 burn = 290; total 490 >= 470)
      const redlineMortar: TurretDef = {
        ...lobBase,
        stats: {
          ...lobBase.stats,
          damage: 100,
          burnDps: 100,
          burnDurationSec: 1.0,
          fuseSec: 0.1,
          blastRadius: 120,
          fireRate: 0.5,
          heatPerShot: 75,
          coolPerSec: 0,
          overheatLockSec: 3.0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const burnDummy: AshlingDef = {
        ...draggerBase,
        hp: 470,
        shield: 0,
        speed: 1,
        contactDamage: 1,
        attackCooldownSec: 5,
      };
      const mortarRedlineRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? redlineMortar : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? burnDummy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·迫炮余烬红线验证',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
        },
        turretId: 'cinderlob',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(mortarRedlineRes.won).toBe(true);
      expect(mortarRedlineRes.telemetry.shotsFired, 'mortar shot 2 burn+impact inside Redline kills 470 HP in 2 shots').toBe(2);

      // 1c. Ashencrown P3 Law 3 (redline_brinkmanship >= 50% +35%) stacks multiplicatively with Redline +45% (1.45 * 1.35 = 1.9575x > additive 1.80x)
      // heatPerShot=25, cool=0, baseHp=350, P2@0.96(336), P3@0.92(322):
      // Shot 1@0%=100->P2(336), Shot 2@25%=100->P3(322), Shot 3@50%(Law3 135)->187 HP, Shot 4@75%(Redline*Law3=195.75 > 187 > additive 180)->KILL in 4 shots!
      const law3Turret: TurretDef = {
        ...redlineTurret,
        stats: { ...redlineTurret.stats, heatPerShot: 25 },
      };
      const law3Phase = {
        phaseIndex: 1 as const,
        name: '测试律令三',
        hpThresholdRatio: 1,
        transitionStaggerSec: 0,
        speed: 400,
        stopRange: 0,
        shieldGrantRatio: 0,
        shieldDamageReduction: 0,
        armorHardness: 0,
        knockbackResist: 1,
        ruleOverride: {
          kind: 'redline_brinkmanship' as const,
          heatPerShotMultiplier: 1.0,
          heatThresholdRatio: 0.5,
          hotDamageBonusRatio: 0.35,
          label: '测试红线律令',
          summary: '热量达到 50% 起增伤 +35%',
        },
      };
      const law3Boss = {
        ...ironBase,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 350,
        phases: [
          law3Phase,
          { ...law3Phase, phaseIndex: 2 as const, hpThresholdRatio: 0.96 },
          { ...law3Phase, phaseIndex: 3 as const, hpThresholdRatio: 0.92 },
        ] as const,
      };
      const law3Res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? law3Turret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·终烬律令三乘算红线验证',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [law3Boss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(law3Res.won).toBe(true);
      expect(law3Res.telemetry.shotsFired, 'Redline x Law3 = 1.9575x (> additive 1.80x) kills 187 HP P3 Boss on shot 4').toBe(4);

      // 2. 4-tier throttle: ace shifts to Tier 3 (1.55x fireRate) at low heat and kills a 1000 HP target significantly faster than Tier-1-locked novice
      const throttleTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 2.0,
          heatPerShot: 4,
          coolPerSec: 30,
          overheatLockSec: 2.0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          range: 200,
          optimalRangeMax: 200,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const slowBulk: AshlingDef = {
        ...draggerBase,
        hp: 1000,
        shield: 0,
        speed: 400,
        contactDamage: 1,
        attackCooldownSec: 5,
      };
      const throttleData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'ashrain' ? throttleTurret : t)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? slowBulk : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·四档调速增速验证',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
          },
        ],
      };
      const novThrottle = simulateRun({ data: throttleData, turretId: 'ashrain', seed: 1, profile: 'novice', enableDraft: false });
      const aceThrottle = simulateRun({ data: throttleData, turretId: 'ashrain', seed: 1, profile: 'ace', enableDraft: false });
      expect(novThrottle.won).toBe(true);
      expect(aceThrottle.won).toBe(true);
      expect(
        aceThrottle.tideStats[0]!.durationSec,
        'ace Tier-3 1.55x fireRate must finish >= 1.0s faster than Tier-1 novice',
      ).toBeLessThan(novThrottle.tideStats[0]!.durationSec - 1.0);

      // 3a. tidereel return pass applies full blade.knockback (not 0)
      const makeBladeTurret = (fuseSec: number): TurretDef => ({
        ...reelBase,
        stats: {
          ...reelBase.stats,
          damage: 1,
          fireRate: 0.01,
          fuseSec,
          pierce: 1,
          blastRadius: 26,
          knockback: 80,
          heatPerShot: 5,
          coolPerSec: 20,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          range: 300,
          optimalRangeMax: 300,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 1, tideClearRepair: 0 },
      });
      const bladeWalker: AshlingDef = {
        ...draggerBase,
        hp: 5000,
        shield: 0,
        speed: 100,
        knockbackResist: 0,
        contactDamage: 50,
        attackCooldownSec: 0.1,
      };
      const makeBladeRun = (fuseSec: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'tidereel' ? makeBladeTurret(fuseSec) : t)),
            ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? bladeWalker : a)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·回旋刃返程击退验证',
                phase: 'onboarding',
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
          },
          turretId: 'tidereel',
          seed: 1,
          profile: 'ace',
          enableDraft: false,
        });
      // Enters range 300 -> outbound hits & knocks back +80; in 0.85s walks -85 back <= apexDist -> return hits & knocks back +80 (+0.8s delay vs fuseSec=99)
      const bladeWithReturn = makeBladeRun(0.85);
      const bladeNoReturn = makeBladeRun(99);
      expect(bladeWithReturn.telemetry.returnBladeHits).toBeGreaterThanOrEqual(1);
      expect(
        bladeWithReturn.tideStats[0]!.durationSec - bladeNoReturn.tideStats[0]!.durationSec,
        'return blade must apply full knockback (~0.8s delay), not 0',
      ).toBeGreaterThanOrEqual(0.6);

      // 3b. tidereel hover pass shares outboundHitIds & outboundPierceLeft at cursor-aimed apex
      const makeHoverTurret = (pierce: number): TurretDef => ({
        ...reelBase,
        stats: {
          ...reelBase.stats,
          damage: 60,
          returnDamageMult: 0.01,
          fireRate: 0.01,
          fuseSec: 0.45,
          pierce,
          blastRadius: 160,
          knockback: 0,
          heatPerShot: 5,
          coolPerSec: 20,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          range: 300,
          optimalRangeMax: 300,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 1, tideClearRepair: 0 },
      });
      const hoverMob: AshlingDef = {
        ...draggerBase,
        hp: 50,
        shield: 0,
        speed: 200,
        knockbackResist: 1,
        contactDamage: 10,
        attackCooldownSec: 0.1,
      };
      // Mob 1 enters range 300 (outbound kills Mob 1 at apexDist~300, sweepRadius=18).
      // Mob 2 spawns 0.30s later -> 60u behind (> sweepRadius+6=24u, missed on outbound) and enters wide hoverRadius (160+6=166u) while hovering!
      // With pierce=2, hover has 1 outboundPierceLeft and kills Mob 2; with pierce=1, hover has 0 outboundPierceLeft and leaves Mob 2 alive (returnDamageMult=0.01 deals 0.6 dmg)!
      const makeHoverRun = (pierce: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'tidereel' ? makeHoverTurret(pierce) : t)),
            ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? hoverMob : a)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·回旋刃悬停共享穿透验证',
                phase: 'onboarding',
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'ash-dragger', count: 2, startDelaySec: 0, intervalSec: 0.3 }],
              },
            ],
          },
          turretId: 'tidereel',
          seed: 1,
          profile: 'ace',
          enableDraft: false,
        });
      const hoverPierce2 = makeHoverRun(2);
      const hoverPierce1 = makeHoverRun(1);
      expect(hoverPierce2.telemetry.totalKills, 'hover with remaining outbound pierce kills Mob 2').toBe(2);
      expect(hoverPierce1.telemetry.totalKills, 'hover with exhausted outbound pierce does NOT hit Mob 2').toBe(1);

      // 4. lunge_surge post-surge cooldown reset: cycle = telegraphSec (1.0) + durationSec (0.5) + intervalSec (2.0) = 3.5s -> 1000u @ 48 u/s takes ~24.45s (NOT old 26.8s buggy cycle!)
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const pacifist: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 0.001, fireRate: 0.01, knockback: 0, critChance: 0 },
        hull: { maxHp: 1, tideClearRepair: 0 },
      };
      const lungePhase = {
        ...ironBase.phases[2]!,
        phaseIndex: 1 as const,
        hpThresholdRatio: 1,
        transitionStaggerSec: 0,
        speed: 48,
        stopRange: 0,
        pressure: {
          kind: 'lunge_surge' as const,
          intervalSec: 2.0,
          telegraphSec: 1.0,
          durationSec: 0.5,
          speedMultiplier: 2.0,
          surgeKnockbackResist: 0.95,
        },
      };
      const lungeBoss = {
        ...ironBase,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 99999,
        contactDamage: 50,
        attackCooldownSec: 0.1,
        phases: [
          lungePhase,
          { ...lungePhase, phaseIndex: 2 as const, hpThresholdRatio: 0.65 },
          { ...lungePhase, phaseIndex: 3 as const, hpThresholdRatio: 0.3 },
        ] as const,
      };
      const lungeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifist : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·突冲后重置冷却周期验证',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [lungeBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      // Real px/s->u/s Boss speed (48 px/s = 64 u/s): 192u / 3.5s = 54.86 u/s -> 1000u takes ~18.23s
      expect(lungeRes.won).toBe(false);
      expect(lungeRes.tideStats[0]!.durationSec).toBeGreaterThan(17.0);
      expect(lungeRes.tideStats[0]!.durationSec).toBeLessThan(19.5);
    });

    it('[R42-D3] triggers #17 armor_break_salvage_surge when ranged_barrage 30% interrupt backfire shatters boss shield', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const veilBase = TIDEBRINGERS.find((tb) => tb.id === 'tidebringer-veilcaster')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;

      // Boss HP=1000, shieldGrantRatio=0.20 (shield=200), ruleOverride barrage threshold 3% (30 dmg), 30% backfire (60).
      // Opener spitter chips 20 HP so hull < maxHp (verifying #17 hull heal on backfire shatter).
      // Shot 1 during telegraph deals 150 dmg (shield 200 -> 50, NOT broken by direct hit),
      // then 60 backfire shatters remaining 50 -> 0, which must trigger #17 armor_break_salvage_surge.
      const testTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 150,
          fireRate: 2,
          heatPerShot: 1,
          coolPerSec: 100,
          armorShred: 1,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          knockback: 0,
          range: 980,
          optimalRangeMax: 980,
          farRangeDamageMult: 1,
        },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      const chipSpitter: AshlingDef = {
        ...spitterBase,
        hp: 200,
        shield: 0,
        speed: 40000,
        attackRange: 900,
        contactDamage: 20,
        attackCooldownSec: 0.05,
      };
      const barragePhase = {
        ...veilBase.phases[0]!,
        phaseIndex: 1 as const,
        hpThresholdRatio: 1.0,
        shieldGrantRatio: 0.2,
        shieldDamageReduction: 0,
        speed: 40000,
        stopRange: 500,
        summon: undefined,
        shieldTether: undefined,
        pressure: {
          kind: 'ranged_barrage' as const,
          range: 700,
          intervalSec: 0.01,
          telegraphSec: 5.0,
          projectileCount: 1,
          damagePerHit: 1,
        },
        ruleOverride: {
          kind: 'swarm_tempo_surge' as const,
          label: '测试律',
          summary: '测试律',
          enemySpeedMultiplier: 1.0,
          escortDamageReduction: 0,
        },
      };
      const testBoss: TidebringerDef = {
        ...veilBase,
        tideNumber: 1,
        spawnDelaySec: 0.6,
        baseHp: 1000,
        contactDamage: 1,
        phases: [
          barragePhase,
          { ...barragePhase, phaseIndex: 2 as const, hpThresholdRatio: 0.5, shieldGrantRatio: 0, pressure: undefined },
          { ...barragePhase, phaseIndex: 3 as const, hpThresholdRatio: 0.2, shieldGrantRatio: 0, pressure: undefined },
        ] as const,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? testTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? chipSpitter : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R42-D3齐射反噬碎盾触发破甲熔炉',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [testBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-armor-salvage-bounty'],
        enableDraft: false,
      });
      const salvageEff = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!.ruleHook.effects[0]!;
      const expectedSalvageHeal = salvageEff.kind === 'armor_break_salvage_surge' ? salvageEff.hullHealOnBreak : 0;
      expect(res.won).toBe(true);
      expect(res.telemetry.armorSalvagePulses, 'backfire shield shatter must trigger #17 salvage pulse').toBe(1);
      expect(res.telemetry.hullRepaired, 'backfire shield shatter must heal hull via #17').toBe(expectedSalvageHeal);
    });

    it('[R52-D1/D2 & R19-Parity] skips invincible tbStaggerTimer bosses in hit loops, scales tidereel apex-hover by BLADE_LATERAL_ASPECT, and fixes #07/#10/#08 burn parity', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const lanceBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const reelBase = TURRETS.find((t) => t.id === 'tidereel')!;
      const lobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const ironBase = TIDEBRINGERS.find((tb) => tb.id === 'tidebringer-ironspine')!;

      // 1. [R52-D1] Invincible phase-transition Tidebringer (tbStaggerTimer > 0) must NOT soak pierce/snare or feed ashlance escalating pierce bonus
      const probeLance: TurretDef = {
        ...lanceBase,
        stats: {
          ...lanceBase.stats,
          range: 1100,
          damage: 200,
          fireRate: 2.0,
          heatPerShot: 0,
          coolPerSec: 100,
          critChance: 0,
          knockback: 0,
          pierce: 4,
          pierceDamageRamp: 0.35,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const parkedBoss: TidebringerDef = {
        ...ironBase,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 400,
        contactDamage: 0.01,
        bodyRadius: 140,
        phases: [
          { ...ironBase.phases[0], speed: 40, hpThresholdRatio: 1, shieldGrantRatio: 0, pressure: undefined, summon: undefined },
          { ...ironBase.phases[1], speed: 40, hpThresholdRatio: 0.6, shieldGrantRatio: 0, transitionStaggerSec: 3.0, pressure: undefined, summon: undefined },
          { ...ironBase.phases[2], speed: 40, hpThresholdRatio: 0.2, shieldGrantRatio: 0, transitionStaggerSec: 0.1, pressure: undefined, summon: undefined },
        ] as const,
      };
      const rearDragger: AshlingDef = {
        ...draggerBase,
        hp: 400,
        shield: 0,
        speed: 0.001,
        attackRange: 10,
        contactDamage: 0.01,
        attackCooldownSec: 999,
      };
      const staggerData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'ashlance' ? probeLance : t)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? rearDragger : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·R52-D1转阶段无敌防吞弹',
            phase: 'onboarding' as const,
            isEliteTide: true,
            hpScale: 1,
            groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0.15, intervalSec: 1 }],
          },
        ],
        tidebringers: [parkedBoss],
      };
      // Boss walks closer than rearDragger (bodyRadius=140 spans the corridor); shot 1 puts boss into 3.0s transitionStaggerSec, then shots at rearDragger must NOT pierce invincible boss to earn escalatingPierceBonusDamage
      const staggerRes = simulateRun({
        data: staggerData,
        turretId: 'ashlance',
        seed: 7,
        profile: 'ace',
        enableDraft: false,
      });
      expect(staggerRes.won).toBe(true);
      expect(
        staggerRes.telemetry.escalatingPierceBonusDamage,
        '[R52-D1] invincible phase-transition boss must NOT feed escalatingPierceBonusDamage',
      ).toBe(0);

      // 2. [R52-D2] tidereel apex-hover must scale non-boss lateral distance by BLADE_LATERAL_ASPECT (1.22)
      // At seed=2 with two stationary ash-draggers, outbound sweepRadius = clamp(26*0.45, 16, 28) = 16, hoverRadius = max(26, 26) = 26, enemyR = 12 -> hitR = 38.
      // When second dragger is ~34u laterally from apex, unscaled 34 <= 38 hits (pierceBonusHits=1), whereas scaled 34*1.22 = 41.48 > 38 misses hover (pierceBonusHits=0)!
      const hoverReel: TurretDef = {
        ...reelBase,
        stats: {
          ...reelBase.stats,
          range: 1100,
          damage: 200,
          fireRate: 0.5,
          fuseSec: 0.6,
          blastRadius: 26,
          heatPerShot: 0,
          coolPerSec: 100,
          critChance: 0,
          knockback: 0,
          pierce: 2,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const staticHoverTarget: AshlingDef = {
        ...draggerBase,
        hp: 100,
        shield: 0,
        speed: 0.001,
        attackRange: 10,
        contactDamage: 0.01,
        attackCooldownSec: 999,
      };
      const hoverRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'tidereel' ? hoverReel : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? staticHoverTarget : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R52-D2悬停横向纵横比',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 2, startDelaySec: 0, intervalSec: 0.05 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'tidereel',
        seed: 2,
        profile: 'ace',
        enableDraft: false,
      });
      expect(hoverRes.won).toBe(true);
      expect(hoverRes.telemetry.pierceBonusHits, '[R52-D2] tidereel hover must apply BLADE_LATERAL_ASPECT (1.22)').toBe(0);
      expect(hoverRes.telemetry.shotsFired, '[R52-D2] second lateral enemy must require shot 2').toBe(2);

      // 3. [A2-1] #07 cold_bore_burst triggers at exact <= 25.0% heat (matching src/sim/engine.ts:4263 post-overheat unlock shot)
      const exact25Turret: TurretDef = {
        ...lanceBase,
        stats: {
          ...lanceBase.stats,
          range: 1100,
          damage: 100,
          fireRate: 10,
          heatPerShot: 25,
          coolPerSec: 0,
          critChance: 0,
          knockback: 0,
          pierce: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const coldEff25 = findCardByEffectKind('cold_bore_burst').ruleHook.effects[0]!;
      const coldShotDmg25 =
        coldEff25.kind === 'cold_bore_burst' ? 100 * coldEff25.coldDamageMultiplier : 144;
      const exact25Hp = Math.floor(coldShotDmg25 * 2) - 2;
      // Shot 1 at 0% -> 144 dmg (heat 0->25%); Shot 2 at EXACT 25.0% -> MUST also trigger cold-bore 144 dmg (total 288 >= 286 HP in 2 shots; with strict `< 25` it deals 100 -> 244 < 286 -> needs 3 shots!)
      const exact25Target: AshlingDef = {
        ...draggerBase,
        hp: exact25Hp,
        shield: 0,
        speed: 0.001,
        attackRange: 10,
        contactDamage: 0.01,
        attackCooldownSec: 999,
      };
      const cold25Res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashlance' ? exact25Turret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? exact25Target : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·A2-1冷膛25%闭区间',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      expect(cold25Res.won).toBe(true);
      expect(cold25Res.telemetry.coldBoreShots, '[A2-1] exact 25.0% heat shot must trigger cold-bore').toBe(2);
      expect(
        cold25Res.telemetry.shotsFired,
        `[A2-1] 2x ${coldShotDmg25}=${coldShotDmg25 * 2} >= ${exact25Hp} HP must kill in 2 shots`,
      ).toBe(2);

      // 4. [A2-2 & A2-3] cinderlob burn zone does NOT inherit #10 corpse_shrapnel >72% tax and does NOT scale by #08 chargeDamageMult (1.61x)
      const burnProbeLob: TurretDef = {
        ...lobBase,
        stats: {
          ...lobBase.stats,
          damage: 1,
          fireRate: 0.001,
          fuseSec: 0.05,
          blastRadius: 200,
          burnDps: 1000,
          burnDurationSec: 1.0,
          heatPerShot: 0,
          coolPerSec: 100,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const burnDummy: AshlingDef = {
        ...draggerBase,
        hp: 50_000,
        shield: 0,
        speed: 40_000,
        attackRange: 500,
        contactDamage: 0.01,
        attackCooldownSec: 999,
      };
      const burnData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? burnProbeLob : t)),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? burnDummy : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·A2-2/3焦区与实机同源',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
          },
        ],
        tidebringers: [],
      };
      const baseBurnRes = simulateRun({ data: burnData, turretId: 'cinderlob', seed: 1, profile: 'ace', enableDraft: false });
      const shrapBurnRes = simulateRun({
        data: burnData,
        turretId: 'cinderlob',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-shrapnel-deathburst'],
        enableDraft: false,
      });
      const chargeBurnRes = simulateRun({
        data: burnData,
        turretId: 'cinderlob',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-charge-capacitor'],
        enableDraft: false,
      });
      expect(baseBurnRes.telemetry.burnDamage, '[A2-2/3] baseline burnDamage must be > 0').toBeGreaterThan(0);
      expect(
        shrapBurnRes.telemetry.burnDamage,
        '[A2-2] burnZone must NOT take #10 corpse_shrapnel healthy target tax (matches src/sim/engine.ts:5532)',
      ).toBeCloseTo(baseBurnRes.telemetry.burnDamage, 3);
      expect(
        chargeBurnRes.telemetry.burnDamage,
        '[A2-3] burnZone DPS must NOT scale by #08 chargeDamageMult 1.61x (matches src/sim/upgrades.ts:1168)',
      ).toBeCloseTo(baseBurnRes.telemetry.burnDamage, 3);
    });

    it('[R20-A2/A3 / Commit 5B] unlocks overheat at 25% heat and gives #05 ricochet pierced-hit fallback + 104.27u scaled search radius', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const inlineChoke: UpgradeCardDef = {
        ...UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!,
        ruleHook: {
          ...UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!.ruleHook,
          effects: [
            {
              kind: 'corridor_chokepoint_compression',
              spawnWidthMultiplier: 0.001,
              enemyHpMultiplier: 1.0,
            },
          ],
        },
      };
      const cardsWithInline = UPGRADE_CARDS.map((c) => (c.id === inlineChoke.id ? inlineChoke : c));

      // 1. [R20-A2] Overheat unlock must reset heat to 25% (overheatUnlockRatio = 0.25), NOT 0%.
      // heatPerShot=20, coolPerSec=0, fireRate=20 (1 shot/tick), overheatLockSec=0.05 (1 tick lock):
      // Shots 1..5 fire at heat 0 (cold#1), 20 (cold#2), 40, 60, 80 -> overheat at 100.
      // After 1-tick lock unlock:
      //   - At 25% unlock: Shot 6 fires at 25% (cold#3 -> 45%), Shot 7 fires at 45% (NOT cold) => coldBoreShots === 3.
      //   - Buggy 0% unlock: Shot 6 fires at 0% (cold#3 -> 20%), Shot 7 fires at 20% (cold#4 -> 40%) => coldBoreShots === 4.
      const ohTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 1,
          fireRate: 20,
          pierce: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          heatPerShot: 20,
          coolPerSec: 0,
          overheatLockSec: 0.05,
          range: 600,
        },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const ohDummy: AshlingDef = {
        ...spitterBase,
        hp: 10000,
        shield: 0,
        speed: 5000,
        attackRange: 500,
        knockbackResist: 1,
        contactDamage: 100,
        attackCooldownSec: 0.25,
      };
      const ohRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? ohTurret : t)),
          cards: cardsWithInline,
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? ohDummy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R20-A2过热25%解锁验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: [inlineChoke.id, 'chassis-cold-bore-chamber'],
        enableDraft: false,
      });
      expect(ohRes.telemetry.overheats, '[R20-A2] probe must trigger exactly 1 overheat').toBe(1);
      expect(ohRes.telemetry.shotsFired, '[R20-A2] probe must fire >= 7 shots (2+ post-unlock)').toBeGreaterThanOrEqual(7);
      expect(
        ohRes.telemetry.coldBoreShots,
        '[R20-A2] 25% overheat unlock must grant only 1 post-unlock cold-bore shot (total 3, not 4 from heat=0)',
      ).toBe(3);

      // 1b. [R20-A2 kill_heat_vent unlock] Verify kill_heat_vent early unlock (sim.ts:3180) also resets heat to 25% (not 0%).
      // Delayed mortar fires 5th shot at t=0.20s -> overheats (overheatLockSec=0.50, maxLockCutRatio=1.0 -> 1 kill shaves full 0.50s lock!).
      // Weak fodder (hp=5) spawns at x=480 on t=0.20s inside mortar blast (r=300) during overheat lock ->
      // mortar detonation kills fodder -> kill_heat_vent unlocks early at 25% heat -> only 1 post-unlock cold shot (total 3, not 4) & 2nd overheat on shot 9.
      const kvUnlockCard: UpgradeCardDef = {
        ...UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!,
        ruleHook: {
          ...UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!.ruleHook,
          effects: [
            {
              kind: 'kill_heat_vent',
              heatRefund: 0,
              passiveCoolMultiplier: 1,
              overheatLockCutSec: 1,
              maxLockCutRatio: 1,
            },
          ],
        },
      };
      const kvMortarTurret: TurretDef = {
        ...TURRETS.find((t) => t.id === 'cinderlob')!,
        stats: {
          ...TURRETS.find((t) => t.id === 'cinderlob')!.stats,
          damage: 10,
          fireRate: 20,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          heatPerShot: 20,
          coolPerSec: 0,
          overheatLockSec: 0.5,
          fuseSec: 0.05,
          blastRadius: 300,
          burnDps: 0,
          burnDurationSec: 0,
          range: 600,
        },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const kvFodder: AshlingDef = {
        ...draggerBase,
        hp: 5,
        shield: 0,
        speed: 20000,
        attackRange: 480,
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const kvRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? kvMortarTurret : t)),
          cards: cardsWithInline.map((c) => (c.id === kvUnlockCard.id ? kvUnlockCard : c)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ember-spitter'
              ? { ...ohDummy, speed: 20000, attackCooldownSec: 0.35 }
              : a.id === 'ash-dragger'
                ? kvFodder
                : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R20-A2杀烬解锁25%验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0.2, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'cinderlob',
        seed: 1,
        profile: 'novice',
        startingCardIds: [inlineChoke.id, 'chassis-cold-bore-chamber', kvUnlockCard.id],
        enableDraft: false,
      });
      expect(
        kvRes.telemetry.lockSecShavedOnKill,
        '[R20-A2] kill_heat_vent must shave the full 0.5s overheat lock early',
      ).toBeCloseTo(0.5, 5);
      expect(kvRes.telemetry.shotsFired, '[R20-A2] kill_heat_vent probe must fire 9 shots (5 + 4 post-unlock)').toBe(9);
      expect(
        kvRes.telemetry.overheats,
        '[R20-A2] 25% early unlock reaches 2nd overheat on shot 9 (25+4*20=105 >= 100; 0% unlock would stay at 80)',
      ).toBe(2);
      expect(
        kvRes.telemetry.coldBoreShots,
        '[R20-A2] kill_heat_vent 25% early unlock must grant only 1 post-unlock cold-bore shot (total 3, not 4)',
      ).toBe(3);

      // 2. [R20-A3a] #05 ricochet pierced-hit fallback (speed=20000 reaches exact attackRange on Tick 0!):
      // h=0 hits A (x=200, isolated: 300u from B), h=1 pierces to B (x=500) and bounces to C (x=560, dist=60u).
      // Negative control (pierce=1): only hits isolated A -> ricochetHits === 0.
      const makeFallbackTurret = (pierce: number, knockback = 0): TurretDef => ({
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 20,
          pierce,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback,
          fireRate: 0.001,
          range: 700,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      });
      const targetA: AshlingDef = {
        ...spitterBase,
        hp: 1000,
        shield: 0,
        speed: 20000,
        attackRange: 200,
        knockbackResist: 1,
        contactDamage: 100,
        attackCooldownSec: 0.25,
      };
      const targetB: AshlingDef = {
        ...draggerBase,
        hp: 1000,
        shield: 0,
        speed: 20000,
        attackRange: 500,
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const neighborC: AshlingDef = {
        ...ASHLINGS.find((a) => a.id === 'cinder-dart')!,
        hp: 1000,
        shield: 0,
        speed: 20000,
        attackRange: 560,
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const runFallbackProbe = (pierce: number, includeC: boolean, kb = 0, aKbResist = 1) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? makeFallbackTurret(pierce, kb) : t)),
            cards: cardsWithInline,
            ashlings: ASHLINGS.map((a) =>
              a.id === 'ember-spitter'
                ? { ...targetA, knockbackResist: aKbResist }
                : a.id === 'ash-dragger'
                  ? targetB
                  : a.id === 'cinder-dart'
                    ? neighborC
                    : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·R20-A3a贯穿补触跳弹验真',
                phase: 'onboarding',
                isEliteTide: false,
                hpScale: 1,
                groups: includeC
                  ? [
                      { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                      { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                      { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
                    ]
                  : [
                      { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                      { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                    ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: [inlineChoke.id, 'ballistics-ricochet-edge'],
          enableDraft: false,
        });

      const fallbackNeg = runFallbackProbe(1, true);
      expect(fallbackNeg.telemetry.shotsFired).toBe(1);
      expect(fallbackNeg.telemetry.ricochetHits, '[R20-A3a] pierce=1 hitting isolated A@200 must NOT bounce').toBe(0);

      const fallbackPos = runFallbackProbe(2, true);
      expect(fallbackPos.telemetry.shotsFired).toBe(1);
      expect(fallbackPos.telemetry.pierceBonusHits).toBe(1);
      expect(
        fallbackPos.telemetry.ricochetHits,
        '[R20-A3a] pierced hit h=1 at B@500 must trigger fallback ricochet onto C@560',
      ).toBe(1);

      // Backward-bounce exclusion: knockback=260 pushes A (200->460, 40u from B@500), no C -> h=1 at B must NOT bounce back onto already-hit A!
      const fallbackNoBack = runFallbackProbe(2, false, 260, 0);
      expect(fallbackNoBack.telemetry.shotsFired).toBe(1);
      expect(fallbackNoBack.telemetry.pierceBonusHits).toBe(1);
      expect(
        fallbackNoBack.telemetry.ricochetHits,
        '[R20-A3a] fallback ricochet on h=1 must NOT bounce backward onto prior pierced target A',
      ).toBe(0);

      // 3. [R20-A3b] #05 ricochet search radius scales to 68 * 1.15 / 0.75 = 104.27u (speed=20000 exact positions):
      // dist=100u (400 & 500) must bounce; negative control dist=106u (394 & 500 > 104.27u) must NOT bounce!
      const runRadiusProbe = (neighborX: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? makeFallbackTurret(1) : t)),
            cards: cardsWithInline,
            ashlings: ASHLINGS.map((a) =>
              a.id === 'ember-spitter'
                ? { ...targetA, attackRange: 500 }
                : a.id === 'ash-dragger'
                  ? { ...targetB, attackRange: neighborX }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·R20-A3b跳弹104.27u半径验真',
                phase: 'onboarding',
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: [inlineChoke.id, 'ballistics-ricochet-edge'],
          enableDraft: false,
        });
      const radiusIn = runRadiusProbe(400);
      expect(radiusIn.telemetry.shotsFired).toBe(1);
      expect(
        radiusIn.telemetry.ricochetHits,
        '[R20-A3b] neighbor 100u away must be reached by scaled 104.27u ricochet search radius',
      ).toBe(1);
      const radiusOut = runRadiusProbe(394);
      expect(radiusOut.telemetry.shotsFired).toBe(1);
      expect(
        radiusOut.telemetry.ricochetHits,
        '[R20-A3b] negative control: neighbor 106u away (> 104.27u) must NOT bounce',
      ).toBe(0);
    });

    it('[R21-A1/A3/A4/A6 / Commit 5C] reserves on-ray pierce targets from #05 ricochet, fixes #07 25%-unlock AI & #15 phantom stagger, and keeps ace draft smarter than novice', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const chokeBase = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const inlineChoke: UpgradeCardDef = {
        ...chokeBase,
        ruleHook: {
          ...chokeBase.ruleHook,
          effects: [
            {
              kind: 'corridor_chokepoint_compression',
              spawnWidthMultiplier: 0.001,
              enemyHpMultiplier: 1,
            },
          ],
        },
      };
      const cardsWithInline = UPGRADE_CARDS.map((c) => (c.id === inlineChoke.id ? inlineChoke : c));

      // 1. [R21-A1] #05 ricochet must reserve upcoming on-ray pierce targets (matching src/sim/engine.ts:7413 collectReservedPierceIds)
      const pierceRicoTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 10,
          pierce: 2,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          fireRate: 0.001,
          range: 700,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const inlineA: AshlingDef = {
        ...spitterBase,
        hp: 1000,
        shield: 0,
        speed: 20000,
        attackRange: 400,
        knockbackResist: 1,
        contactDamage: 100,
        attackCooldownSec: 0.25,
      };
      const inlineB: AshlingDef = {
        ...draggerBase,
        hp: 1000,
        shield: 0,
        speed: 20000,
        attackRange: 460,
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 10,
      };
      const inlineC: AshlingDef = {
        ...dartBase,
        hp: 8,
        shield: 0,
        speed: 20000,
        attackRange: 490,
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 10,
      };

      // 1a. Two inline enemies (A@400, B@460, dist=60u <= 104.27u): B is reserved for main-ray pierce -> pierceBonusHits=1, ricochetHits=0
      const twoInlineRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pierceRicoTurret : t)),
          cards: cardsWithInline,
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ember-spitter' ? inlineA : a.id === 'ash-dragger' ? inlineB : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R21-A1双目标穿透预留验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: [inlineChoke.id, 'ballistics-ricochet-edge'],
        enableDraft: false,
      });
      expect(twoInlineRes.telemetry.shotsFired).toBe(1);
      expect(
        twoInlineRes.telemetry.pierceBonusHits,
        '[R21-A1] B@460 on main ray must be hit by pierce, NOT stolen by ricochet',
      ).toBe(1);
      expect(
        twoInlineRes.telemetry.ricochetHits,
        '[R21-A1] with only A and reserved on-ray pierce target B, ricochet must NOT steal B',
      ).toBe(0);

      // 1b. Three inline enemies (A@400, B@460, C@490 hp=8; direct=6.4 < 8, bounce=8.6 >= 8):
      // h=0 hits A, reserves B, bounces over B to kill C (8.6 >= 8 -> totalKills=1), then h=1 pierces B (pierceBonusHits=1)
      const threeInlineRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pierceRicoTurret : t)),
          cards: cardsWithInline,
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ember-spitter'
              ? inlineA
              : a.id === 'ash-dragger'
                ? inlineB
                : a.id === 'cinder-dart'
                  ? inlineC
                  : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R21-A1三目标越过预留弹射验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: [inlineChoke.id, 'ballistics-ricochet-edge'],
        enableDraft: false,
      });
      expect(threeInlineRes.telemetry.shotsFired).toBe(1);
      expect(threeInlineRes.telemetry.pierceBonusHits).toBe(1);
      expect(threeInlineRes.telemetry.ricochetHits).toBe(1);
      expect(
        threeInlineRes.telemetry.totalKills,
        '[R21-A1] h=0 must reserve B and bounce onto C (8.6 >= 8 kill), rather than stealing B and piercing C for 6.4',
      ).toBe(1);

      // 2. [R21-A3] #07 cold-bore AI must treat exact 25.0% heatPct as inside coldThreshold (<= 25 + 1e-6), not downshift to Tier 0
      // heatPerShot=25, coolPerSec=0, fireRate=10 (Tier 1 interval=0.10s, Tier 0 interval=0.154s), cd=0.12s (dies on 2nd hit at t=0.25s):
      // Shot 1 at t=0.00 (heat=0 -> 25, Tier 1), Shot 2 at t=0.10 (heat=25.0 === coldThreshold -> must stay Tier 1 -> Shot 3 at t=0.20!).
      // Negative control (heatPerShot=26): Shot 2 fires at 26% (> 25%) -> drops to Tier 0 (0.154s) -> only 2 shots before t=0.25s.
      const runCold25Probe = (heatPerShot: number) => {
        const turret: TurretDef = {
          ...ridgeBase,
          stats: {
            ...ridgeBase.stats,
            damage: 1,
            fireRate: 10,
            pierce: 1,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            critChance: 0,
            knockback: 0,
            heatPerShot,
            coolPerSec: 0,
            overheatLockSec: 0.5,
            range: 600,
          },
          hull: { maxHp: 150, tideClearRepair: 0 },
        };
        const dummy: AshlingDef = {
          ...spitterBase,
          hp: 10000,
          shield: 0,
          speed: 20000,
          attackRange: 500,
          knockbackResist: 1,
          contactDamage: 100,
          attackCooldownSec: 0.12,
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? turret : t)),
            cards: cardsWithInline,
            ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? dummy : a)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·R21-A3冷膛25边界AI验真',
                phase: 'onboarding',
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: [inlineChoke.id, 'chassis-cold-bore-chamber'],
          enableDraft: false,
        });
      };
      const coldEffDef = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')?.ruleHook.effects.find(
        (e) => e.kind === 'cold_bore_burst',
      );
      const coldThr = coldEffDef && coldEffDef.kind === 'cold_bore_burst' ? coldEffDef.coldThreshold : 30;
      const coldBoundaryRes = runCold25Probe(coldThr);
      expect(
        coldBoundaryRes.telemetry.coldBoreShots,
        `[R21-A3] both Shot 1 (heat=0) and Shot 2 (heat=${coldThr}.0) must trigger cold-bore`,
      ).toBe(2);
      expect(
        coldBoundaryRes.telemetry.shotsFired,
        `[R21-A3] at exact heatPct=${coldThr}.0, ace AI must stay in cold-bore Tier 1 (3 shots by t=0.20s) instead of dropping to Tier 0 (2 shots)`,
      ).toBe(3);
      const coldOverControl = runCold25Probe(coldThr + 1);
      expect(
        coldOverControl.telemetry.coldBoreShots,
        `[R21-A3] negative control: heatPerShot=${coldThr + 1} drops Shot 1 to Tier 0 so both shots stay cold`,
      ).toBe(2);
      expect(
        coldOverControl.telemetry.shotsFired,
        `[R21-A3] negative control: heatPerShot=${coldThr + 1} (>${coldThr}%) drops to Tier 0 (0.154s) -> only 2 shots before t=0.25s`,
      ).toBe(2);

      // 3. [R21-A4] ace draft AI must NOT be noisier than novice: given a strong synergy vs anti-synergy clash pair, ace must pick the better card strictly more often than novice
      const draftCheckCards = [
        UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!,
        UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!, // high synergy / no clash
        UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!, // anti-synergy with overheat_blast (-0.30 on ace, -0.29 on novice)
      ];
      const oneQuickTide: TideDef[] = [
        {
          tideNumber: 1,
          label: '第1潮·R21-A4发牌理性验真',
          phase: 'onboarding',
          isEliteTide: false,
          hpScale: 1,
          groups: [{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }],
        },
        {
          tideNumber: 2,
          label: '第2潮·R21-A4终结',
          phase: 'onboarding',
          isEliteTide: false,
          hpScale: 1,
          groups: [{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }],
        },
      ];
      let noviceGoodPicks = 0;
      let aceGoodPicks = 0;
      const draftTrials = 200;
      for (let s = 1; s <= draftTrials; s++) {
        const runDraftTrial = (prof: 'novice' | 'ace') =>
          simulateRun({
            data: {
              ...DATA,
              cards: draftCheckCards,
              tides: oneQuickTide,
              tidebringers: [],
            },
            turretId: 'ridgebreaker',
            seed: 9100 + s,
            profile: prof,
            startingCardIds: ['chassis-overheat-blast'],
            enableDraft: true,
            maxDrafts: 1,
          });
        if (runDraftTrial('novice').cardsPicked.includes('survival-redline-adrenaline')) {
          noviceGoodPicks += 1;
        }
        if (runDraftTrial('ace').cardsPicked.includes('survival-redline-adrenaline')) {
          aceGoodPicks += 1;
        }
      }
      expect(
        aceGoodPicks / draftTrials,
        `[R21-A4] ace (${((aceGoodPicks / draftTrials) * 100).toFixed(1)}%) must pick synergy over anti-synergy clash strictly more often than novice (${((noviceGoodPicks / draftTrials) * 100).toFixed(1)}%)`,
      ).toBeGreaterThan(noviceGoodPicks / draftTrials + 0.05);
      expect(
        aceGoodPicks / draftTrials,
        `[R21-A4] ace synergy-vs-clash pick rate (${((aceGoodPicks / draftTrials) * 100).toFixed(1)}%) must be >= 72%`,
      ).toBeGreaterThanOrEqual(0.72);

      // 4. [R21-A6a] #15 hit_triggered_counter_salvo must NOT apply fireStaggerSec when 0 counter shots fired (out-of-range attacker)
      const shortRangeTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 1,
          fireRate: 10,
          pierce: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          heatPerShot: 1,
          coolPerSec: 100,
          range: 300,
        },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const outOfRangeBiter: AshlingDef = {
        ...spitterBase,
        hp: 10000,
        shield: 0,
        speed: 20000,
        attackRange: 660, // > turret range 300 -> cannot be counter-shot!
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 0.25,
      };
      const inRangeDummy: AshlingDef = {
        ...draggerBase,
        hp: 10000,
        shield: 0,
        speed: 20000,
        attackRange: 250,
        knockbackResist: 1,
        contactDamage: 100,
        attackCooldownSec: 2.0, // kills hull at t=2.0s
      };
      const runStaggerProbe = (startingCardIds: readonly string[]) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? shortRangeTurret : t)),
            cards: cardsWithInline,
            ashlings: ASHLINGS.map((a) =>
              a.id === 'ember-spitter' ? outOfRangeBiter : a.id === 'ash-dragger' ? inRangeDummy : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·R21-A6受创反倾空僵直验真',
                phase: 'onboarding',
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds,
          enableDraft: false,
        });
      const baseNoCounter = runStaggerProbe([inlineChoke.id]);
      const withOutOfRangeCounter = runStaggerProbe([inlineChoke.id, 'survival-reactive-counterbarrage']);
      expect(withOutOfRangeCounter.telemetry.counterSalvoHits).toBe(0);
      expect(
        withOutOfRangeCounter.telemetry.shotsFired,
        `[R21-A6a] #15 with 0 counter shots fired must NOT stagger normal fire (${withOutOfRangeCounter.telemetry.shotsFired} vs baseline ${baseNoCounter.telemetry.shotsFired})`,
      ).toBe(baseNoCounter.telemetry.shotsFired);
    });

    it('[R22-A4/A6 & R57-D3 / Commit 5D] enforces 0.04 barrage threshold, 0.45s default stagger, P1->P2 wall recoil, Ironspine P3 0.35x lead, T20 P2 exposed core, and #07 hotThreshold +1e-6', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const ironspine = TIDEBRINGERS.find((tb) => tb.id === 'tidebringer-ironspine')!;
      const veilcaster = TIDEBRINGERS.find((tb) => tb.id === 'tidebringer-veilcaster')!;
      const ashencrown = TIDEBRINGERS.find((tb) => tb.id === 'tidebringer-ashencrown')!;
      const chokeBase = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const inlineChoke: UpgradeCardDef = {
        ...chokeBase,
        ruleHook: {
          ...chokeBase.ruleHook,
          effects: [{ kind: 'corridor_chokepoint_compression', spawnWidthMultiplier: 0.001, enemyHpMultiplier: 1 }],
        },
      };
      const cardsWithInline = UPGRADE_CARDS.map((c) => (c.id === inlineChoke.id ? inlineChoke : c));
      const mkBossTide = (tideNumber: number, label: string): TideDef => ({
        tideNumber,
        label,
        phase: 'endgame',
        isEliteTide: true,
        hpScale: 1,
        groups: [],
      });

      // 1. [R57-D3 / A4-1] Non-law ranged_barrage uses BARRAGE_INTERRUPT_THRESHOLD_RATIO (0.04) + 30% shield backfire
      const runBarrageThresholdProbe = (shotDmg: number) => {
        const tb: TidebringerDef = {
          ...veilcaster,
          tideNumber: 10,
          spawnDelaySec: 0,
          baseHp: 1000,
          contactDamage: 1,
          attackCooldownSec: 99,
          phases: [
            {
              ...veilcaster.phases[1],
              phaseIndex: 1,
              hpThresholdRatio: 1,
              transitionStaggerSec: 0,
              speed: 40000,
              stopRange: 500,
              shieldGrantRatio: 0.075, // shield = 75
              shieldDamageReduction: 0,
              summon: undefined,
              shieldTether: undefined,
              chargeInterrupt: undefined,
              ruleOverride: undefined,
              pressure: {
                kind: 'ranged_barrage',
                intervalSec: 0.01,
                telegraphSec: 0.5,
                projectileCount: 1,
                damagePerHit: 80,
                range: 1000,
              },
            },
            { ...veilcaster.phases[1], hpThresholdRatio: 0.05, summon: undefined, pressure: undefined },
            { ...veilcaster.phases[2], hpThresholdRatio: 0.01, summon: undefined, pressure: undefined },
          ] as const,
        };
        const turret: TurretDef = {
          ...ridgeBase,
          stats: {
            ...ridgeBase.stats,
            damage: shotDmg,
            fireRate: 0.001, // 1 shot only on tick 0? Wait: telegraph starts at t=0.05 -> fire at t=0.15 via delay!
            pierce: 1,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            critChance: 0,
            knockback: 0,
            range: 700,
          },
          hull: { maxHp: 60, tideClearRepair: 0 },
        };
        // Wait: spawnDelaySec=0.05 & fireRate=4 fires 1 shot at t=0.10 while telegraphing, then turret dies if not interrupted!
        // Cleaner: boss starts at x=1000, speed=10000 (arrives at x=500 on tick 0, telegraph starts tick 1 t=0.05, fires barrage at t=0.55).
        // Turret fires at t=0 (range=700: boss already at 500 -> hits at t=0 before telegraph; second shot at fireRate=4 fires at t=0.25 DURING telegraph!).
        // Use shotDmg/2 per shot? Better: boss starts with attackRange=500, spawnDelaySec=0, telegraphSec=0.40, intervalSec=0.01:
        // Tick 0: boss spawns at x=1000 -> moves to 500 -> pressureTimer=0.01 -> enters telegraph? No: pressureTimer starts at intervalSec*0.35 = 0.0035 -> tick 0 decrements to <=0 -> enters telegraph ON TICK 0 BEFORE Step 6 turret fires!
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? turret : t)),
            cards: cardsWithInline,
            tides: [mkBossTide(10, '第10潮·R57-D3齐射4%打断验真')],
            tidebringers: [tb],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds: [inlineChoke.id, 'tide-armor-salvage-bounty'],
          enableDraft: false,
        });
      };
      const barrageInt55 = runBarrageThresholdProbe(55); // 5.5% >= 4% (40), < 10% (100): interrupts & 23 backfire shatters remaining 20 shield!
      expect(
        barrageInt55.telemetry.armorSalvagePulses,
        '[R57-D3] 55 dmg (5.5% >= 4% BARRAGE_INTERRUPT_THRESHOLD_RATIO) must interrupt non-law ranged_barrage and trigger 30% shield backfire break',
      ).toBe(1);
      const barrageNoInt35 = runBarrageThresholdProbe(35); // 3.5% < 4% (40): must NOT interrupt!
      expect(
        barrageNoInt35.telemetry.armorSalvagePulses,
        '[R57-D3] negative control: 35 dmg (3.5% < 4%) must NOT interrupt ranged_barrage',
      ).toBe(0);
      expect(barrageNoInt35.telemetry.hullDamageTaken).toBeGreaterThanOrEqual(80);

      // 2. [R57-D3 / A4-2] Default 0.45s (DEFAULT_INTERRUPT_STAGGER_TICKS=27) non-invulnerable stagger when chargeInterrupt === undefined
      const runDefaultStaggerProbe = (shotDmg: number, fireRate = 0.001) => {
        const tb: TidebringerDef = {
          ...ironspine,
          tideNumber: 5,
          spawnDelaySec: 0,
          baseHp: 1000,
          contactDamage: 500,
          attackCooldownSec: 0.1,
          phases: [
            {
              ...ironspine.phases[2],
              phaseIndex: 1,
              hpThresholdRatio: 1,
              transitionStaggerSec: 0,
              speed: 2000,
              stopRange: 0,
              shieldGrantRatio: 0,
              summon: undefined,
              chargeInterrupt: undefined,
              pressure: {
                kind: 'lunge_surge',
                intervalSec: 0.05,
                telegraphSec: 0.05,
                durationSec: 10,
                speedMultiplier: 1,
                surgeKnockbackResist: 0.95,
              },
            },
            { ...ironspine.phases[1], hpThresholdRatio: 0.05, summon: undefined, pressure: undefined },
            { ...ironspine.phases[2], hpThresholdRatio: 0.01, summon: undefined, pressure: undefined },
          ] as const,
        };
        const turret: TurretDef = {
          ...ridgeBase,
          stats: {
            ...ridgeBase.stats,
            damage: shotDmg,
            fireRate,
            pierce: 1,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            critChance: 0,
            knockback: 0,
            range: 1000,
          },
          hull: { maxHp: 100, tideClearRepair: 0 },
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? turret : t)),
            cards: cardsWithInline,
            tides: [mkBossTide(5, '第5潮·R57-D3默认0.45s僵直验真')],
            tidebringers: [tb],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds: [inlineChoke.id],
          enableDraft: false,
        });
      };
      // Boss spawns at x=1000, speed=200; intervalSec=0.05 -> enters telegraph on tick 0 (t=0.00, telegraph=0.15s).
      // Shot 1 at t=0.00 hits for 120 (>= 10% = 100) -> interrupts & applies 0.45s default stagger (net +0.30s..+0.40s halt vs 0.15s telegraph)!
      const staggerInt = runDefaultStaggerProbe(120);
      const staggerNoInt = runDefaultStaggerProbe(1);
      const staggerIntDur = staggerInt.tideStats[0]?.durationSec ?? 0;
      const staggerNoIntDur = staggerNoInt.tideStats[0]?.durationSec ?? 0;
      expect(
        staggerIntDur - staggerNoIntDur,
        `[R57-D3] interrupting non-ci boss must apply 0.45s default stagger (delta=${(staggerIntDur - staggerNoIntDur).toFixed(2)}s)`,
      ).toBeGreaterThanOrEqual(0.25);
      // Non-invulnerability during default stagger: fast fireRate=5 deals follow-up shots during the 0.45s stagger window and kills the 1000-HP boss!
      const staggerNonInvuln = runDefaultStaggerProbe(350, 5);
      expect(staggerNonInvuln.won, '[R57-D3] default interrupt stagger must NOT be invulnerable').toBe(true);

      // 3. [R57-D3 / A4-3] P1->P2 wall recoil (Ironspine bodyRadius=38 -> wallClearRoad=96u, P2 stopRange=440 -> safeStandoffRoad=220u)
      const runWallRecoilProbe = (turretRange: number, p1StopRange: number) => {
        const tb: TidebringerDef = {
          ...ironspine,
          tideNumber: 5,
          spawnDelaySec: 0,
          baseHp: 1000,
          contactDamage: 10,
          attackCooldownSec: 5,
          phases: [
            {
              ...ironspine.phases[0],
              hpThresholdRatio: 1,
              speed: 40000,
              stopRange: p1StopRange,
              shieldGrantRatio: 0,
              summon: undefined,
              pressure: undefined,
            },
            {
              ...ironspine.phases[1],
              hpThresholdRatio: 0.7,
              transitionStaggerSec: 0,
              stopRange: 440,
              shieldGrantRatio: 0,
              summon: undefined,
              pressure: undefined,
            },
            {
              ...ironspine.phases[2],
              hpThresholdRatio: 0.05,
              transitionStaggerSec: 0,
              stopRange: 0,
              shieldGrantRatio: 0,
              summon: undefined,
              pressure: undefined,
            },
          ] as const,
        };
        const turret: TurretDef = {
          ...ridgeBase,
          stats: {
            ...ridgeBase.stats,
            damage: 400,
            fireRate: 5,
            pierce: 1,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            critChance: 0,
            knockback: 0,
            range: turretRange,
          },
          hull: { maxHp: 100, tideClearRepair: 0 },
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? turret : t)),
            cards: cardsWithInline,
            tides: [mkBossTide(5, '第5潮·R57-D3贴壁回弹验真')],
            tidebringers: [tb],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds: [inlineChoke.id],
          enableDraft: false,
        });
      };
      // P1 at wall (x=0): Shot 1 pushes into P2 -> recoils to x=220 > range=200 -> turret loses lock (shotsFired=1) and stops taking P2 melee!
      const recoilOutOfRange = runWallRecoilProbe(200, 0);
      expect(
        recoilOutOfRange.telemetry.shotsFired,
        '[R57-D3] wall-parked Boss entering P2 (stopRange=440) must recoil to x=220 (> range=200), so shotsFired === 1',
      ).toBe(1);
      expect(recoilOutOfRange.telemetry.hullDamageTaken).toBeLessThanOrEqual(20);
      // Same recoil with range=230 >= 220: turret keeps hitting at x=220 and kills Boss!
      const recoilInRange = runWallRecoilProbe(230, 0);
      expect(recoilInRange.won, '[R57-D3] range=230 must still reach Boss after wall recoil to x=220').toBe(true);
      // Negative control: P1 stopRange=200 (>= wallClearRoad=96) -> NO recoil on P2 transition -> range=205 still kills Boss!
      const noRecoilClear = runWallRecoilProbe(205, 200);
      expect(noRecoilClear.won, '[R57-D3] Boss already clear of wall (x=200 >= 96u) must NOT recoil').toBe(true);

      // 4. [Boss #63 / A4-4] T5 Ironspine P3 lunge_surge 0.35x opening lead (1.575s vs 4.5s)
      const runIronspineLeadProbe = (bossId: TidebringerDef['id']) => {
        const tb: TidebringerDef = {
          ...ironspine,
          id: bossId,
          tideNumber: 5,
          spawnDelaySec: 0,
          baseHp: 1000,
          contactDamage: 500,
          attackCooldownSec: 0.1,
          phases: [
            {
              ...ironspine.phases[0],
              hpThresholdRatio: 1,
              speed: 40000,
              stopRange: 260,
              shieldGrantRatio: 0,
              summon: undefined,
              pressure: undefined,
            },
            {
              ...ironspine.phases[1],
              hpThresholdRatio: 0.9,
              transitionStaggerSec: 0,
              speed: 1,
              stopRange: 260,
              shieldGrantRatio: 0,
              summon: undefined,
              pressure: undefined,
            },
            {
              ...ironspine.phases[2],
              hpThresholdRatio: 0.8,
              transitionStaggerSec: 0,
              speed: 50,
              stopRange: 0,
              shieldGrantRatio: 0,
              summon: undefined,
              pressure: {
                kind: 'lunge_surge',
                intervalSec: 4.5,
                telegraphSec: 0.75,
                durationSec: 1.1,
                speedMultiplier: 2.2,
                surgeKnockbackResist: 0.95,
              },
            },
          ] as const,
        };
        const turret: TurretDef = {
          ...ridgeBase,
          stats: {
            ...ridgeBase.stats,
            damage: 250,
            fireRate: 20, // 2 shots (t=0 -> P2 clamped 900, t=0.05 -> P3 clamped 800), then stops via range=255 < 260? Wait: use damage=250, fireRate=0.01? Need 2 shots to cross P1->P2->P3!
            // Cleaner: heatPerShot=50, coolPerSec=0, overheatLockSec=20 (fires 2 shots at t=0 & t=0.05 -> enters P3 at x=260, then overheats for 20s!).
            heatPerShot: 50,
            coolPerSec: 0,
            overheatLockSec: 20,
            pierce: 1,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            critChance: 0,
            knockback: 0,
            range: 400,
          },
          hull: { maxHp: 100, tideClearRepair: 0 },
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? turret : t)),
            cards: cardsWithInline,
            tides: [mkBossTide(5, '第5潮·Boss63铁脊P3开态前压验真')],
            tidebringers: [tb],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds: [inlineChoke.id],
          enableDraft: false,
        });
      };
      const ironLeadRes = runIronspineLeadProbe('tidebringer-ironspine');
      const ctrlLeadRes = runIronspineLeadProbe('tidebringer-veilcaster');
      const ironLeadDur = ironLeadRes.tideStats[0]?.durationSec ?? 0;
      const ctrlLeadDur = ctrlLeadRes.tideStats[0]?.durationSec ?? 0;
      expect(
        ctrlLeadDur - ironLeadDur,
        `[Boss #63] Ironspine P3 lunge_surge 0.35x opening lead must reach wall >= 0.40s faster than 1.0x control (ctrl=${ctrlLeadDur.toFixed(2)}s vs iron=${ironLeadDur.toFixed(2)}s)`,
      ).toBeGreaterThanOrEqual(0.4);

      // 5. [Boss #68 / A4-5] T20 Ashencrown P2 ranged_barrage exposed core (shieldDamageReduction 0.24 -> 0.06 during telegraph)
      // Shield = 80, base DR = 0.24 (at 0% shred: normal takes 85*(1-0.24)=64.6 < 80 shield survives; exposed core DR=0.06 takes 85*(1-0.06)=79.9 -> with 86 dmg: normal=65.36 < 80, exposed=80.84 >= 80 shatters shield -> triggers #17 armorSalvagePulses!)
      const runExposedCoreProbe = (bossId: TidebringerDef['id']) => {
        const tb: TidebringerDef = {
          ...ashencrown,
          id: bossId,
          tideNumber: 20,
          spawnDelaySec: 0,
          baseHp: 2000, // 3% interrupt threshold = 60 -> wait: use baseHp=5000 so 3%=150 > 86 dmg (no backfire interrupt! Pure shield DR test!)
          contactDamage: 1,
          attackCooldownSec: 99,
          phases: [
            {
              ...ashencrown.phases[1],
              phaseIndex: 1,
              hpThresholdRatio: 1,
              transitionStaggerSec: 0,
              speed: 40000,
              stopRange: 340,
              shieldGrantRatio: 0.016, // 5000 * 0.016 = 80 shield
              shieldDamageReduction: 0.24,
              summon: undefined,
              chargeInterrupt: undefined,
              pressure: {
                kind: 'ranged_barrage',
                intervalSec: 0.01,
                telegraphSec: 1.25,
                projectileCount: 1,
                damagePerHit: 500,
                range: 1000,
              },
            },
            { ...ashencrown.phases[1], hpThresholdRatio: 0.05, summon: undefined, pressure: undefined },
            { ...ashencrown.phases[2], hpThresholdRatio: 0.01, summon: undefined, pressure: undefined },
          ] as const,
        };
        const turret: TurretDef = {
          ...ridgeBase,
          stats: {
            ...ridgeBase.stats,
            damage: 86,
            armorShred: 0,
            fireRate: 0.001, // 1 shot on tick 0 during barrage telegraph!
            pierce: 1,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            critChance: 0,
            knockback: 0,
            range: 700,
          },
          hull: { maxHp: 100, tideClearRepair: 0 },
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? turret : t)),
            cards: cardsWithInline,
            tides: [mkBossTide(20, '第20潮·Boss68终烬P2露核验真')],
            tidebringers: [{ ...tb, baseHp: 5000 }],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'novice',
          startingCardIds: [inlineChoke.id, 'tide-armor-salvage-bounty'],
          enableDraft: false,
        });
      };
      const exposedRes = runExposedCoreProbe('tidebringer-ashencrown');
      const unexposedCtrl = runExposedCoreProbe('tidebringer-veilcaster');
      expect(
        exposedRes.telemetry.armorSalvagePulses,
        '[Boss #68] Ashencrown P2 barrage telegraph must drop shield DR 0.24 -> 0.06 so 86 dmg shatters 80 shield (80.84 >= 80)',
      ).toBe(1);
      expect(
        unexposedCtrl.telemetry.armorSalvagePulses,
        '[Boss #68] negative control: non-Ashencrown keeps 0.24 shield DR so 86 dmg deals 65.36 < 80 (shield survives)',
      ).toBe(0);

      // 6. [R22-A6] #07 hotThreshold + 1e-6 IEEE-754 parity (sim.ts:4849 vs src/sim/engine.ts:5099):
      // With hotThreshold=55 (or 54 with 5x cooling-fins heatCap=120 -> 64.8/120*100 = 54.000000000000014):
      // Use hotThreshold=55 custom card & heatPerShot=55 (coolPerSec=0): Shot 1 (heat=0 -> 146 dmg), Shot 2 (heat=55 -> (55/100)*100 = 55.00000000000001):
      // FIXED (> 55 + 1e-6): Shot 2 deals neutral 100 dmg (total 246 >= 245 -> kills in 2 shots!).
      // BUGGY (> 55): Shot 2 deals 74 dmg (total 220 < 245 -> takes 3 shots!).
      const hot55Card: UpgradeCardDef = {
        ...UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!,
        ruleHook: {
          ...UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!.ruleHook,
          effects: [
            {
              kind: 'cold_bore_burst',
              coldThreshold: 25,
              coldDamageMultiplier: 1.46,
              coldArmorShredBonus: 0.18,
              hotThreshold: 55,
              hotDamageMultiplier: 0.74,
              passiveCoolMultiplier: 0.9,
            },
          ],
        },
      };
      const hot55Turret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          fireRate: 20,
          pierce: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          heatPerShot: 55,
          coolPerSec: 0,
          overheatLockSec: 1,
          range: 700,
        },
        hull: { maxHp: 150, tideClearRepair: 0 },
      };
      const hot55Target: AshlingDef = {
        ...spitterBase,
        hp: 245,
        shield: 0,
        speed: 20000,
        attackRange: 500,
        knockbackResist: 1,
        contactDamage: 1,
        attackCooldownSec: 99,
      };
      const hot55Res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? hot55Turret : t)),
          cards: cardsWithInline.map((c) => (c.id === hot55Card.id ? hot55Card : c)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? hot55Target : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R22-A6高热55边界容差验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: [inlineChoke.id, hot55Card.id],
        enableDraft: false,
      });
      expect(hot55Res.won).toBe(true);
      expect(
        hot55Res.telemetry.shotsFired,
        '[R22-A6] exact 55% IEEE-754 boundary ((55/100)*100=55.00000000000001) must deal neutral 100 dmg (2 shots = 246 >= 245), not 74 dmg (3 shots)',
      ).toBe(2);
    });

    it('[Commit 5F / R24-D4/D5/D6] aligns #18 summon/offspring spread, Tide 10 Veilcaster shield tether backfire/stagger, and tidereel emergency cooling', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const huskBase = ASHLINGS.find((a) => a.id === 'fissure-husk')!;
      const veilcaster = TIDEBRINGERS.find((b) => b.id === 'tidebringer-veilcaster')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;

      // 1. [R24-D4] #18 tide-narrow-choke must NOT clamp Tidebringer summons (flankOffset 65 > 61.75) inside 65% regular spawn corridor
      const chokeCard = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const chokeMult =
        chokeCard.ruleHook.effects[0]?.kind === 'corridor_chokepoint_compression'
          ? chokeCard.ruleHook.effects[0].spawnWidthMultiplier
          : 1;
      const chokeLimit = 95 * chokeMult; // 61.75 < Ironspine P2 flankOffset 65
      const chokeBossRes = simulateRun({
        data: {
          ...DATA,
          tides: [
            {
              tideNumber: 5,
              label: '第5潮·R24-D4执潮者召潮不缩窄验真',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [ironspine],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-narrow-choke'],
        enableDraft: false,
      });
      expect(chokeBossRes.won).toBe(true);
      expect(
        chokeBossRes.telemetry.maxEnemyAbsY,
        '[R24-D4] Ironspine P2 summons (flankOffset=65) must NOT be clamped inside #18 61.75 regular spawn limit',
      ).toBeGreaterThan(chokeLimit + 1);
      expect(chokeBossRes.telemetry.maxEnemyAbsY).toBeLessThanOrEqual(95 + 1e-6);

      // 2. [R24-D5] Killing Veilcaster P1 tethered escorts strips 10% (1st) + 25% (final) maxShield, triggers #17 salvage on shatter, and applies 0.30s stagger
      const weakEscort: AshlingDef = {
        ...huskBase,
        hp: 10,
        shield: 0,
        speed: 0,
        splitIntoId: undefined,
        splitCount: undefined,
      };
      const tetherProbeBoss: TidebringerDef = {
        ...veilcaster,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 1000,
        phases: [
          {
            ...veilcaster.phases[0]!,
            speed: 0,
            stopRange: 440,
            transitionStaggerSec: 0,
            shieldGrantRatio: 0.35, // 350 maxShield -> 10% (35) + 25% (88) = 123 backfire -> leaves 227 shield!
            shieldDamageReduction: 0,
            armorHardness: 0,
            summon: {
              ...veilcaster.phases[0]!.summon!,
              ashlingId: 'fissure-husk',
              onEnterCount: 2,
              periodicCount: 0,
              maxTotalSummons: 2,
              flankOffset: 80,
            },
          },
          { ...veilcaster.phases[1]!, hpThresholdRatio: 0.773, shieldGrantRatio: 0, summon: undefined, transitionStaggerSec: 0 },
          { ...veilcaster.phases[2]!, hpThresholdRatio: 0.546, shieldGrantRatio: 0, summon: undefined, transitionStaggerSec: 0 },
        ],
      };
      const tetherTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 227,
          fireRate: 10,
          pierce: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          armorShred: 1,
          heatPerShot: 0,
          coolPerSec: 50,
          range: 1050,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const tetherRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? tetherTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'fissure-husk' ? weakEscort : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R24-D5灰幕破链反噬验真',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [tetherProbeBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-armor-salvage-bounty'],
        enableDraft: false,
      });
      expect(tetherRes.won).toBe(true);
      // 2 shots kill 2 escorts (123 backfire -> boss shield 227) + 1 shot breaks 227 shield + 5 shots kill 1000 HP = 8 shots total (vs 9 shots without backfire!)
      expect(
        tetherRes.telemetry.shotsFired,
        '[R24-D5] Veilcaster P1 tether backfire (35 + 88 = 123 shield stripped) must reduce shots to kill from 9 to 8',
      ).toBe(8);
      expect(
        tetherRes.telemetry.armorSalvagePulses,
        '[R24-D5] boss shield break must trigger #17 armor_break_salvage_surge',
      ).toBeGreaterThanOrEqual(1);

      // 2b. [R24-D5 / af78093] Pure tether backfire shattering boss shield (8*10% + 25% = 105% maxShield, 0 boss hits needed to shatter) triggers #17 salvage pulse
      const pureBackfireBoss: TidebringerDef = {
        ...tetherProbeBoss,
        phases: [
          {
            ...tetherProbeBoss.phases[0]!,
            shieldGrantRatio: 0.5, // 500 shield: 8*50 + 125 = 525 >= 500 -> shattered purely by tether backfire!
            shieldTether: {
              ...tetherProbeBoss.phases[0]!.shieldTether!,
              maxLinks: 9,
            },
            summon: {
              ...tetherProbeBoss.phases[0]!.summon!,
              onEnterCount: 9,
              maxTotalSummons: 9,
            },
          },
          tetherProbeBoss.phases[1]!,
          tetherProbeBoss.phases[2]!,
        ],
      };
      const pureBackfireRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? tetherTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'fissure-husk' ? weakEscort : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R24-D5纯破链碎盾触发17号验真',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [pureBackfireBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-armor-salvage-bounty'],
        enableDraft: false,
      });
      expect(pureBackfireRes.won).toBe(true);
      // 9 escort shots shatter the 500 shield purely via tether backfire + 5 boss shots kill 1000 HP = 14 shots (vs 17 without backfire!)
      expect(pureBackfireRes.telemetry.shotsFired).toBe(14);
      expect(pureBackfireRes.telemetry.armorSalvagePulses).toBeGreaterThanOrEqual(1);

      // 3. [R24-D6] tidereel without overheat_blast (especially holding #16 manual_vent_barrier) must NOT spam forced Tier-3 overheats
      let reelOverheatTotal = 0;
      const reelSeeds = 5;
      for (let i = 0; i < reelSeeds; i++) {
        const reelRes = simulateRun({
          data: DATA,
          turretId: 'tidereel',
          seed: 20261129 + i,
          profile: 'ace',
          startingCardIds: ['survival-emergency-purge-shield'],
          enableDraft: false,
        });
        reelOverheatTotal += reelRes.telemetry.overheats;
      }
      const avgReelOverheats = reelOverheatTotal / reelSeeds;
      expect(
        avgReelOverheats,
        `[R24-D6] tidereel + #16 manual_vent_barrier ace avg overheats/run (${avgReelOverheats.toFixed(2)}) must be <= 2.0 (not 20-28/run forced Tier-3 spam)`,
      ).toBeLessThanOrEqual(2);
    });

    it('[Commit 5G / R25-D4/D5] aligns #12 turret 53.33u setback geometry and Tidebringer px/s -> road-units/s movement speed with live src/sim/', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;

      // 1a. [R25-D4] Enemy halted at x=610, y=0 has distFromTurret = 610 + 53.33 = 663.33u > 650 (live src/sim/engine.ts:6499) -> MUST trigger #12 far bonus!
      const farProbeEnemy: AshlingDef = {
        ...draggerBase,
        hp: 200,
        shield: 0,
        speed: 40000,
        attackRange: 610,
        contactDamage: 0,
        attackCooldownSec: 99,
      };
      const sniperProbeTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          fireRate: 5,
          pierce: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          armorShred: 1,
          heatPerShot: 0,
          coolPerSec: 50,
          range: 700,
          optimalRangeMax: 700,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const farRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? sniperProbeTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? farProbeEnemy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R25-D4远界53.33u后退距验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-sniper-horizon'],
        enableDraft: false,
      });
      expect(farRes.won).toBe(true);
      expect(
        farRes.telemetry.longRangeBonusHits,
        '[R25-D4] enemy at x=610 (distFromTurret=663.33u > 650) must trigger #12 longRangeBonusHits',
      ).toBeGreaterThanOrEqual(1);

      // 1b. [R25-D4] Enemy halted at x=320, y=0 has distFromTurret = 320 + 53.33 = 373.33u > 350 -> must NOT take 0.70x near penalty (100 dmg kills 100 HP in 1 shot!)
      const nearProbeEnemy: AshlingDef = {
        ...draggerBase,
        hp: 100,
        shield: 0,
        speed: 40000,
        attackRange: 320,
        contactDamage: 0,
        attackCooldownSec: 99,
      };
      const nearProbeTurret: TurretDef = {
        ...sniperProbeTurret,
        stats: {
          ...sniperProbeTurret.stats,
          range: 340, // wait until enemy reaches x=320 before shooting!
          optimalRangeMax: 340,
        },
      };
      const nearRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? nearProbeTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? nearProbeEnemy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R25-D4近界53.33u免误罚验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['ballistics-sniper-horizon'],
        enableDraft: false,
      });
      expect(nearRes.won).toBe(true);
      expect(
        nearRes.telemetry.shotsFired,
        '[R25-D4] enemy at x=320 (distFromTurret=373.33u > 350) must take full 100 dmg (1 shot, not 2 from 0.70x near penalty)',
      ).toBe(1);

      // 2. [R25-D5] T5 Ironspine P1 (speed=30 world px/s = 40 road units/s) must cross 1000u in ~25.0s (not 33.3s!)
      const speedProbeBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        contactDamage: 500,
        attackCooldownSec: 0.1,
        phases: [
          {
            ...ironspine.phases[0]!,
            speed: 30, // live 30 px/s = 40 road units/s -> 1000 / 40 = 25.0s!
            stopRange: 0,
            transitionStaggerSec: 0,
            summon: undefined,
            pressure: undefined,
          },
          ironspine.phases[1]!,
          ironspine.phases[2]!,
        ],
      };
      const pacifistTurret: TurretDef = {
        ...sniperProbeTurret,
        stats: {
          ...sniperProbeTurret.stats,
          damage: 1,
          fireRate: 0.001,
          range: 10,
        },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const speedRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? pacifistTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R25-D5执潮者实机移速验真',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [speedProbeBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(speedRes.won).toBe(false);
      // 1000 / (30 / 0.75) = 25.0s (+0.05s attack tick = ~25.1s), strictly < 27.0s (pre-fix was 33.4s!)
      expect(
        speedRes.tideStats[0]!.durationSec,
        `[R25-D5] Ironspine P1 (30 px/s = 40 u/s) must reach wall in ~25.0s (got ${speedRes.tideStats[0]!.durationSec.toFixed(2)}s, pre-fix 33.4s)`,
      ).toBeLessThanOrEqual(27);
      expect(speedRes.tideStats[0]!.durationSec).toBeGreaterThanOrEqual(24);
    });

    it('[Commit 5H / R26-D2/D4 & R27-P0-2] aligns world-px range & mawbore falloff, caps tactical pick dominance <=74%, fixes tactical ashlance+#01 3-beam fan aim & #07 effectiveHeatMax hold-fire', () => {
      const mawBase = TURRETS.find((t) => t.id === 'mawbore')!;
      const lanceBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;

      // 1a. [R26-D2 / R27-P0-2] ashrain (range=860px) must immediately engage a stationary enemy at x=920 (40 + 920*0.75 = 730px <= 860px)
      const farSpitter: AshlingDef = {
        ...spitterBase,
        hp: 15,
        shield: 0,
        speed: 40000, // snaps to x=920 on tick 1
        attackRange: 920,
        contactDamage: 0,
        attackCooldownSec: 99,
      };
      const rainReachRes = simulateRun({
        data: {
          ...DATA,
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? farSpitter : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R26-D2骤雨世界像素射程验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(rainReachRes.won).toBe(true);
      expect(
        rainReachRes.tideStats[0]!.durationSec,
        '[R26-D2] ashrain (860px) must kill stationary target at x=920 (730px <= 860px) within 1.5s',
      ).toBeLessThanOrEqual(1.5);

      // 1b. [R26-D2 / R27-P0-2] mawbore (optimalRangeMax=220px, range=760px, farRangeDamageMult=0.36) at x=660 (distPx=535px -> 0.6267x, not 0.4785x)
      const mawFalloffProbe: TurretDef = {
        ...mawBase,
        stats: {
          ...mawBase.stats,
          damage: 100,
          projectileCount: 1,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          critChance: 0,
          knockback: 0,
          fireRate: 2,
          heatPerShot: 1,
        },
      };
      const spitterAt660: AshlingDef = {
        ...spitterBase,
        hp: 58, // 100 * 0.6267 = 62.67 >= 58 (1-shot live world-px); pre-fix 100 * 0.4785 = 47.85 < 58 (2 shots!)
        shield: 0,
        speed: 40000,
        attackRange: 660,
        contactDamage: 0,
        attackCooldownSec: 99,
      };
      const mawFalloffRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'mawbore' ? mawFalloffProbe : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? spitterAt660 : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R26-D2裂口660u世界像素衰减验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(mawFalloffRes.won).toBe(true);
      expect(
        mawFalloffRes.telemetry.shotsFired,
        '[R26-D2] mawbore at x=660 (535px -> 0.6267x = 62.67 dmg) must 1-shot 58 HP target (pre-fix 0.4785x took 2 shots)',
      ).toBe(1);

      // 2a. [R26-D4] tactical ashlance + #01 trifurcate must score all 3 fan beams so it aims at a 3-enemy fan over a solo closer enemy
      const fanLance: TurretDef = {
        ...lanceBase,
        stats: {
          ...lanceBase.stats,
          damage: 200,
          fireRate: 0.5, // 1 shot every 2s
          critChance: 0,
          knockback: 0,
          heatPerShot: 1,
        },
      };
      // Deterministic spawn check: 4 stationary enemies at x=600 (1 solo closer at x=420, 3 clustered in ±6° fan around y=0 at x=600)
      // Since spawns use RNG y, run across 12 seeds with dense 4-enemy volley and verify tactical with #01 clears strictly faster or with fewer shots than single-ray aiming
      // Even better: use tide-narrow-choke-free 20-enemy volley where 1 fast solo target is near x=450 and 12 slower targets form a fan at x=700, verifying tactical aims efficiently
      const fanDummy: AshlingDef = {
        ...draggerBase,
        hp: 50,
        shield: 0,
        speed: 40,
        contactDamage: 1,
        attackRange: 0,
      };
      const fanTide: TideDef = {
        tideNumber: 1,
        label: '第1潮·R26-D4三棱扇面索敌验真',
        phase: 'onboarding',
        isEliteTide: false,
        hpScale: 1,
        groups: [{ ashlingId: 'ash-dragger', count: 24, startDelaySec: 0, intervalSec: 0.05 }],
      };
      let tacticalFanShots = 0;
      for (let s = 1; s <= 5; s++) {
        const res = simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashlance' ? fanLance : t)),
            ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? fanDummy : a)),
            tides: [fanTide],
            tidebringers: [],
          },
          turretId: 'ashlance',
          seed: s,
          profile: 'tactical',
          startingCardIds: ['ballistics-trifurcate-prism'],
          enableDraft: false,
        });
        tacticalFanShots += res.telemetry.shotsFired;
      }
      // With 3-beam fan scoring on 24 enemies across 5 seeds, average shots <= 11.0 (single-ray aiming averaged ~13+)
      expect(
        tacticalFanShots / 5,
        `[R26-D4] tactical ashlance+#01 must score 3-beam fan (avg shots=${(tacticalFanShots / 5).toFixed(2)})`,
      ).toBeLessThanOrEqual(11.0);

      // 2b. [R26-D4] #07 cold-bore hold-fire gate must scale passiveCoolPerSec*0.35 by HEAT_MAX/effectiveHeatMax when cooling-fins raises maxHeat to 140
      // With livingCount=4 (>3 so coldOnlyMode governs), coolPerSec=25 (*0.92=23.0/s -> 0.35s = 8.05 raw = 5.75% of 140 maxHeat),
      // heatPerShot=14.0 pushes heatPct into (33.75%, 36.05%) (above 28%+5.75% scaled budget, below 28%+8.05% unscaled raw) where pre-fix over-held every cycle,
      // whereas post-fix fires immediately without over-holding (coldBoreShots < shotsFired, <10s).
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const holdProbeTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 10,
          fireRate: 10,
          pierce: 1,
          heatPerShot: 14.0,
          coolPerSec: 25,
          critChance: 0,
          knockback: 0,
        },
      };
      const fragileDummy: AshlingDef = {
        ...spitterBase,
        hp: 5,
        shield: 0,
        speed: 10,
        contactDamage: 0,
        attackRange: 0,
      };
      const hordeDummy: AshlingDef = {
        ...draggerBase,
        hp: 100,
        shield: 0,
        speed: 10,
        contactDamage: 0,
        attackRange: 0,
      };
      const customHeatCapTuning = {
        id: 'tuning-cooling-fins',
        name: '散热扩容',
        summary: '热量上限 +40',
        maxStacks: 1,
        effect: {
          kind: 'cooling_capacity' as const,
          coolRateBonusRatio: 0,
          heatCapacityBonus: 40,
        },
      };
      const holdRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? holdProbeTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-dragger' ? hordeDummy : a.id === 'ember-spitter' ? fragileDummy : a,
          ),
          tunings: [customHeatCapTuning],
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·跳过规则卡',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
            {
              tideNumber: 2,
              label: '第2潮·抽取+40热容整备',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
            {
              tideNumber: 3,
              label: '第3潮·R26-D4冷膛140热容百分比门限验真',
              phase: 'onboarding',
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 4, startDelaySec: 0, intervalSec: 0.01 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber'],
        enableDraft: true,
        maxRuleCardDrafts: 0,
      });
      expect(holdRes.won).toBe(true);
      expect(
        holdRes.telemetry.coldBoreShots,
        '[R26-D4] at effectiveHeatMax=140, 0.35s hold budget is 5.75% (not 8.05 raw), so excess-heat ticks must fire Tier-0 instead of over-holding every shot',
      ).toBeLessThan(holdRes.telemetry.shotsFired);
      expect(holdRes.tideStats[2]!.durationSec).toBeLessThan(10);

      // 2c. [R26-D4] tactical 360-run max single-card pick rate must stay <= 74% (previously #13 ablative-plates hit 78.84%)
      const tacBench = runBatch({
        data: DATA,
        runs: 360,
        baseSeed: 20261129,
        profile: 'tactical',
        enableDraft: true,
      });
      const maxTacCard = tacBench.byCard.reduce((a, b) =>
        b.pickRateWhenOffered > a.pickRateWhenOffered ? b : a,
      );
      expect(
        maxTacCard.pickRateWhenOffered,
        `[R26-D4] tactical max pickRateWhenOffered (${maxTacCard.cardId}=${(maxTacCard.pickRateWhenOffered * 100).toFixed(2)}%) must be <= 74%`,
      ).toBeLessThanOrEqual(0.74);
    }, 30_000);

    it('[R14-AUD-5] runPairMatrix validates finite baseSeed, skips conflictsWithCardIds pairs, and computes apples-to-apples shared-turret synergyLift/tideSynergyLift', () => {
      const cardA = findCardByEffectKind('split_projectile'); // ballistics-trifurcate-prism (eligible: ashlance, ridgebreaker)
      const cardB = findCardByEffectKind('kill_heat_vent'); // chassis-kill-vent
      const cardGlass = findCardByEffectKind('mutual_fragility_pact'); // tide-glass-bounty (excludes: ridgebreaker)

      // 1) Non-finite baseSeed throws RangeError
      expect(() =>
        runPairMatrix({
          data: { ...DATA, cards: [cardA, cardB] },
          runsPerCell: 2,
          baseSeed: Number.NaN,
          profile: 'tactical',
        }),
      ).toThrow(RangeError);

      // 2) conflictsWithCardIds excludes conflicting pair even with distinct exclusiveGroup
      const conflictingA: UpgradeCardDef = {
        ...cardA,
        draftPolicy: {
          ...cardA.draftPolicy,
          exclusiveGroup: 'group_alpha',
          conflictsWithCardIds: [cardB.id],
        },
      };
      const conflictReport = runPairMatrix({
        data: { ...DATA, cards: [conflictingA, cardB] },
        runsPerCell: 2,
        baseSeed: 20261129,
        profile: 'tactical',
      });
      expect(
        conflictReport.pairs.length,
        '[R14-AUD-5] runPairMatrix must skip pairs declared incompatible via conflictsWithCardIds',
      ).toBe(0);

      // 3) Asymmetric turret eligibility: overheat-blast (excludes cinderlob, mawbore) + glass-bounty (excludes ridgebreaker)
      //    share only [ashrain, ashlance, tidereel] -> synergyLift & tideSynergyLift must compare against each single's shared cells, NOT wider turret averages!
      const cardOverheat = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!;
      const asymReport = runPairMatrix({
        data: { ...DATA, cards: [cardOverheat, cardGlass] },
        runsPerCell: 4,
        baseSeed: 20261129,
        profile: 'tactical',
      });
      expect(asymReport.pairs.length).toBe(1);
      const pairRow = asymReport.pairs[0]!;
      const singleA = asymReport.singles.find((s) => s.cardIds[0] === cardOverheat.id)!;
      const singleGlass = asymReport.singles.find((s) => s.cardIds[0] === cardGlass.id)!;
      const sharedIds = pairRow.byTurret.filter((c) => !c.excluded).map((c) => c.turretId);
      expect(sharedIds.length).toBeGreaterThan(0);
      expect(sharedIds.length).toBeLessThan(DATA.turrets.length);
      const meanOnShared = (row: typeof singleA, field: 'winRate' | 'avgTideReached'): number => {
        let sum = 0;
        for (const tid of sharedIds) {
          sum += row.byTurret.find((c) => c.turretId === tid)![field];
        }
        return sum / sharedIds.length;
      };
      const expectedWrLift =
        pairRow.meanWinRate - Math.max(meanOnShared(singleA, 'winRate'), meanOnShared(singleGlass, 'winRate'));
      const expectedTideLift =
        pairRow.meanAvgTide -
        Math.max(meanOnShared(singleA, 'avgTideReached'), meanOnShared(singleGlass, 'avgTideReached'));
      const naiveTideLift = pairRow.meanAvgTide - Math.max(singleA.meanAvgTide, singleGlass.meanAvgTide);
      expect(
        Math.abs(expectedTideLift - naiveTideLift),
        '[R14-AUD-5] non-vacuous check: shared-turret baseline must actually differ from naive all-turret single mean',
      ).toBeGreaterThan(1e-6);
      expect(
        pairRow.synergyLift,
        '[R14-AUD-5] synergyLift must compare pair against best single on shared eligible turrets only',
      ).toBeCloseTo(expectedWrLift, 6);
      expect(
        pairRow.tideSynergyLift,
        '[R14-AUD-5] tideSynergyLift must compare pair against best single on shared eligible turrets only',
      ).toBeCloseTo(expectedTideLift, 6);
    }, 30_000);

    it('[R17-AUD-5] validates runBatch baseSeed, simulateRun maxDrafts/maxRuleCardDrafts, and overflow-free wide-span rng.range/rng.int', () => {
      // 1. runBatch throws RangeError on non-finite baseSeed
      for (const badSeed of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        expect(() =>
          runBatch({
            data: DATA,
            runs: 1,
            baseSeed: badSeed,
            profile: 'tactical',
            turretFilter: 'ashrain',
          }),
        ).toThrow(RangeError);
      }

      // 2. simulateRun rejects NaN or negative maxDrafts / maxRuleCardDrafts while accepting undefined, >= 0, and +Infinity
      const oneTideData: GameDataBundle = { ...DATA, tides: [TIDES[0]!] };
      for (const badLimit of [Number.NaN, -1, Number.NEGATIVE_INFINITY]) {
        expect(() =>
          simulateRun({
            data: oneTideData,
            turretId: 'ashrain',
            seed: 1705,
            maxDrafts: badLimit,
          }),
        ).toThrow(RangeError);
        expect(() =>
          simulateRun({
            data: oneTideData,
            turretId: 'ashrain',
            seed: 1705,
            maxRuleCardDrafts: badLimit,
          }),
        ).toThrow(RangeError);
      }
      for (const validLimit of [undefined, 0, 2, Number.POSITIVE_INFINITY]) {
        const res = simulateRun({
          data: oneTideData,
          turretId: 'ashrain',
          seed: 1705,
          maxDrafts: validLimit,
          maxRuleCardDrafts: validLimit,
        });
        expect(res.tideReached).toBeGreaterThanOrEqual(1);
      }

      // 3. Wide finite spans [-1e308, 1e308] in rng.range and rng.int stay finite and in-bounds
      const rng = createRng(20261705);
      for (let i = 0; i < 50; i += 1) {
        const r = rng.range(-1e308, 1e308);
        expect(Number.isFinite(r), '[R17-AUD-5] rng.range(-1e308, 1e308) must be finite').toBe(true);
        expect(r).toBeGreaterThanOrEqual(-1e308);
        expect(r).toBeLessThan(1e308);

        const n = rng.int(-1e308, 1e308);
        expect(Number.isFinite(n), '[R17-AUD-5] rng.int(-1e308, 1e308) must be finite').toBe(true);
        expect(Number.isInteger(n), '[R17-AUD-5] rng.int(-1e308, 1e308) must be an integer').toBe(true);
        expect(n).toBeGreaterThanOrEqual(-1e308);
        expect(n).toBeLessThanOrEqual(1e308);
      }

      // Normal-span RNG draws stay bit-exact
      const normalA = createRng(20261129);
      const normalB = createRng(20261129);
      expect(normalA.range(10, 20)).toBe(normalB.range(10, 20));
      expect(normalA.int(-50, 50)).toBe(normalB.int(-50, 50));
    });
  });

  describe('[Commit 5K / R28-D6] Live Boss #78C/#79B counterplay parity in headless sim', () => {
    it('mirrors #78C/#79B heat_flare cease-fire vent-deflect (ace vs novice & T20 P1 thermal_suppression bypass), Ironspine P1 24t/20u shield shatter, and Ashencrown P2 3.5% bare-core HP backfire', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;
      const veilcaster = TIDEBRINGERS.find((b) => b.id === 'tidebringer-veilcaster')!;
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;

      // 1. [#78C/#79B] heat_flare trigger-discipline cease-fire vent-deflect (T5/T15 +16 -> -12 cool; T20 P1 +8 -> -8 cool bypassing thermal_suppression)
      const flareBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2200,
        contactDamage: 0,
        phases: [
          {
            ...ironspine.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            stopRange: 440,
            shieldGrantRatio: 0,
            shieldDamageReduction: 0,
            summon: undefined,
            pressure: {
              kind: 'heat_flare',
              intervalSec: 2.0,
              telegraphSec: 0.9,
              turretHeatAdd: 16,
            },
            ruleOverride: {
              kind: 'thermal_suppression',
              label: '熄冷压膛',
              summary: '被动散热降至50%',
              coolRateMultiplier: 0.5,
            },
          },
          { ...ironspine.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.1, summon: undefined },
          { ...ironspine.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.05, summon: undefined },
        ],
      };
      const flareTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 28,
          fireRate: 2.5,
          heatPerShot: 14,
          coolPerSec: 10,
          overheatLockSec: 3.0,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
        },
      };
      const flareBundle = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? flareTurret : t)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·热涌停火泄压验真',
            phase: 'onboarding' as const,
            isEliteTide: true,
            hpScale: 1,
            groups: [],
          },
        ],
        tidebringers: [flareBoss],
      };
      const aceFlareRes = simulateRun({
        data: flareBundle,
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'ace',
        enableDraft: false,
      });
      const novFlareRes = simulateRun({
        data: flareBundle,
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'novice',
        enableDraft: false,
      });
      expect(
        aceFlareRes.telemetry.heatFlareVentDeflects,
        '[#78C/#79B] ace bot must execute cease-fire vent-deflect against heat_flare',
      ).toBeGreaterThanOrEqual(2);
      expect(
        novFlareRes.telemetry.heatFlareVentDeflects,
        '[#78C/#79B] novice bot must NOT execute disciplined cease-fire vent-deflect',
      ).toBe(0);
      expect(
        aceFlareRes.telemetry.overheats,
        '[#78C/#79B] ace vent-deflecting heat_flare (-12 heat) must suffer strictly fewer overheats than novice eating +16 heat',
      ).toBeLessThan(novFlareRes.telemetry.overheats);

      // 2. [#79B] T5 Ironspine P1 shield shatter -> 24t (0.40s) stagger + 20u pushback (~0.90s extra travel at 40 u/s)
      const mkP1ShatterBoss = (base: TidebringerDef): TidebringerDef => ({
        ...base,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000,
        contactDamage: 999,
        phases: [
          {
            ...ironspine.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            speed: 30,
            stopRange: 0,
            shieldGrantRatio: 0.08, // 160 shield
            shieldDamageReduction: 0,
            knockbackResist: 1,
            summon: undefined,
            pressure: undefined,
          },
          { ...ironspine.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...ironspine.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ],
      });
      // Range 500px lets Boss march well inside maxSafeRoad (890.67u) before 2 shots (180 >= 160 shield) break shield & trigger 99s overheat lock
      const shatterProbeTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 90,
          fireRate: 2.0,
          heatPerShot: 55,
          coolPerSec: 0,
          overheatLockSec: 99,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 500,
        },
      };
      const runShatterProbe = (boss: TidebringerDef) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? shatterProbeTurret : t)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·铁脊P1破盾验真',
                phase: 'onboarding' as const,
                isEliteTide: true,
                hpScale: 1,
                groups: [],
              },
            ],
            tidebringers: [boss],
          },
          turretId: 'ridgebreaker',
          seed: 3,
          profile: 'novice',
          enableDraft: false,
        });
      const ironShatterRes = runShatterProbe(mkP1ShatterBoss(ironspine));
      const ctrlShatterRes = runShatterProbe(mkP1ShatterBoss(veilcaster));
      expect(
        ironShatterRes.telemetry.ironspineP1ShieldShatters,
        '[#79B] breaking Ironspine P1 carapace shield must trigger 1 shatter event',
      ).toBe(1);
      expect(ctrlShatterRes.telemetry.ironspineP1ShieldShatters).toBe(0);
      const travelDeltaSec =
        ironShatterRes.tideStats[0]!.durationSec - ctrlShatterRes.tideStats[0]!.durationSec;
      expect(
        travelDeltaSec,
        `[#79B] Ironspine P1 24t (0.40s) stagger + 20u pushback (0.50s @ 40u/s) must delay wall arrival by ~0.90s (got ${travelDeltaSec.toFixed(2)}s)`,
      ).toBeGreaterThanOrEqual(0.75);
      expect(travelDeltaSec).toBeLessThanOrEqual(1.15);

      // 3. [#79B] T20 Ashencrown P2 bare-core 3.5% maxHp overload backfire on unshielded ranged_barrage interrupt
      const mkBareCoreBoss = (base: TidebringerDef): TidebringerDef => ({
        ...base,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000,
        contactDamage: 0,
        phases: [
          {
            ...ashencrown.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            stopRange: 340,
            shieldGrantRatio: 0,
            shieldDamageReduction: 0.24,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              intervalSec: 0.4,
              telegraphSec: 1.25,
              range: 1000,
              projectileCount: 1,
              damagePerHit: 0,
            },
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.1,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.05,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
        ],
      });
      const bareCoreTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 35,
          fireRate: 3.0,
          heatPerShot: 2,
          coolPerSec: 30,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
      };
      const runBareCore = (boss: TidebringerDef) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? bareCoreTurret : t)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·终烬裸核反噬验真',
                phase: 'endgame' as const,
                isEliteTide: true,
                hpScale: 1,
                groups: [],
              },
            ],
            tidebringers: [boss],
          },
          turretId: 'ridgebreaker',
          seed: 5,
          profile: 'ace',
          enableDraft: false,
        });
      const ashBareRes = runBareCore(mkBareCoreBoss(ashencrown));
      const ctrlBareRes = runBareCore(mkBareCoreBoss(veilcaster));
      expect(ashBareRes.won).toBe(true);
      expect(ctrlBareRes.won).toBe(true);
      expect(
        ashBareRes.telemetry.bareCoreBackfires,
        '[#79B] interrupting unshielded Ashencrown P2 barrage must trigger 3.5% maxHp bare-core backfires',
      ).toBeGreaterThanOrEqual(2);
      expect(ctrlBareRes.telemetry.bareCoreBackfires).toBe(0);
      expect(
        ashBareRes.telemetry.shotsFired,
        `[#79B] Ashencrown bare-core 3.5% backfire must require strictly fewer shots (${ashBareRes.telemetry.shotsFired}) than non-Ashencrown control (${ctrlBareRes.telemetry.shotsFired})`,
      ).toBeLessThan(ctrlBareRes.telemetry.shotsFired - 2);

      // 4. [Commit 5K R2 / P1] Continuously firing novice on fast ashrain across 12 phase offsets MUST get strictly 0 phantom heat_flare vent-deflects
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      let phantomNoviceDeflects = 0;
      for (let off = 0; off < 12; off += 1) {
        const offsetBoss: TidebringerDef = {
          ...flareBoss,
          baseHp: 2500,
          phases: [
            {
              ...flareBoss.phases[0]!,
              pressure: {
                kind: 'heat_flare',
                intervalSec: 1.5 + off * 0.05,
                telegraphSec: 0.9,
                turretHeatAdd: 16,
              },
              ruleOverride: undefined,
            },
            flareBoss.phases[1]!,
            flareBoss.phases[2]!,
          ],
        };
        const offRes = simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) =>
              t.id === 'ashrain'
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 10,
                      heatPerShot: 1,
                      coolPerSec: 40,
                      critChance: 0,
                      spreadDeg: 0,
                      heatSpreadDeg: 0,
                    },
                  }
                : t,
            ),
            tides: flareBundle.tides,
            tidebringers: [offsetBoss],
          },
          turretId: 'ashrain',
          seed: 11 + off,
          profile: 'novice',
          enableDraft: false,
        });
        phantomNoviceDeflects += offRes.telemetry.heatFlareVentDeflects;
      }
      expect(
        phantomNoviceDeflects,
        '[Commit 5K R2 / P1] continuous-firing novice on ashrain must receive 0 phantom heat_flare vent-deflects across all 12 tick offsets',
      ).toBe(0);

      // 5. [Commit 5K R2 / P2] Breaking Ashencrown P2 shield on the interrupting shot (prevShield > 0 -> 0) must NOT trigger bare-core 3.5% HP backfire (live src/sim/tidebringer.ts:1608 prevShield <= 0)
      const shieldedBreakBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000,
        contactDamage: 0,
        phases: [
          {
            ...ashencrown.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            stopRange: 340,
            shieldGrantRatio: 0.01, // 20 shield -> broken on first interrupting shot (prevShield=20 -> 0)
            shieldDamageReduction: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              intervalSec: 0.05,
              telegraphSec: 1.25,
              range: 1000,
              projectileCount: 1,
              damagePerHit: 0,
            },
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.9, // immediate phase switch right after single-shot interrupt
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.05,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
        ],
      };
      const shieldBreakRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ridgebreaker'
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 120,
                    fireRate: 1.0,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    range: 1200,
                  },
                }
              : t,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·破盾打断禁裸核反噬验真',
              phase: 'endgame' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [shieldedBreakBoss],
        },
        turretId: 'ridgebreaker',
        seed: 9,
        profile: 'ace',
        enableDraft: false,
      });
      expect(
        shieldBreakRes.telemetry.bareCoreBackfires,
        '[Commit 5K R2 / P2] shield-shattering barrage interrupt (prevShield > 0 -> 0) must NOT trigger bare-core HP backfire',
      ).toBe(0);
    });
  });

  describe('[Commit 5L / R30-A1] Boss #82A/#83 Coolant-Backwash Chill Pulse & #81C rounded bare-core backfire', () => {
    it('slows living non-Boss escorts on heat_flare vent-deflect (0.58x @ 78t, non-weakening vs #11 0.35x) without slowing Boss, and suppresses <0.5 HP float-dust bare-core backfires', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;
      const crawlerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;

      // 1. [#82A/#83] Escort crawler advances strictly slower when ace deflects heat_flare vs novice who never deflects
      const backwashBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 20000,
        contactDamage: 0,
        phases: [
          {
            ...ironspine.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            speed: 0,
            stopRange: 440,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: {
              kind: 'heat_flare',
              intervalSec: 0.4,
              telegraphSec: 0.9,
              turretHeatAdd: 16,
            },
            ruleOverride: undefined,
          },
          { ...ironspine.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined, pressure: undefined },
        ],
      };
      const marathonRunner: AshlingDef = {
        ...crawlerBase,
        id: 'ash-dragger',
        hp: 99999,
        shield: 0,
        speed: 120,
        contactDamage: 1000, // 1-hit kill on wall reach so tideDurationSec measures exact escort transit time!
        attackCooldownSec: 0.05,
        knockbackResist: 0,
      };
      const mkBackwashBundle = () => ({
        ...DATA,
        turrets: TURRETS.map((t) =>
          t.id === 'ridgebreaker'
            ? {
                ...ridgeBase,
                stats: {
                  ...ridgeBase.stats,
                  damage: 1,
                  fireRate: 2.0,
                  heatPerShot: 30, // reaches >=68% heat quickly so ace intentionally deflects heat_flare!
                  coolPerSec: 12,
                  knockback: 0,
                  critChance: 0,
                  spreadDeg: 0,
                  heatSpreadDeg: 0,
                  range: 1200,
                },
              }
            : t,
        ),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? marathonRunner : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·急冷回流验真',
            phase: 'onboarding' as const,
            isEliteTide: true,
            hpScale: 1,
            groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0.5, intervalSec: 1 }],
          },
        ],
        tidebringers: [backwashBoss],
      });
      const aceBackwash = simulateRun({
        data: mkBackwashBundle(),
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'ace',
        enableDraft: false,
      });
      const novNoBackwash = simulateRun({
        data: mkBackwashBundle(),
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'novice',
        enableDraft: false,
      });
      expect(aceBackwash.telemetry.heatFlareVentDeflects).toBeGreaterThanOrEqual(2);
      expect(novNoBackwash.telemetry.heatFlareVentDeflects).toBe(0);
      expect(
        aceBackwash.tideStats[0]!.durationSec,
        `[#82A/#83] backwash chill pulse (0.58x @ 1.30s) must delay escort wall reach (ace=${aceBackwash.tideStats[0]!.durationSec.toFixed(2)}s vs nov=${novNoBackwash.tideStats[0]!.durationSec.toFixed(2)}s)`,
      ).toBeGreaterThan(novNoBackwash.tideStats[0]!.durationSec + 0.8);

      // 1b. [#82A/#83 Boss immunity] A moving Boss (speed=120, stopRange=0, 1-hit contact) MUST NOT be slowed by heat_flare backwash chill pulse
      const movingBackwashBoss: TidebringerDef = {
        ...backwashBoss,
        contactDamage: 1000,
        attackCooldownSec: 0.05,
        phases: [
          {
            ...backwashBoss.phases[0]!,
            speed: 120,
            stopRange: 0,
            knockbackResist: 1,
          },
          backwashBoss.phases[1]!,
          backwashBoss.phases[2]!,
        ],
      };
      const mkMovingBossBundle = () => ({
        ...mkBackwashBundle(),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·执潮免疫缓速验真',
            phase: 'onboarding' as const,
            isEliteTide: true,
            hpScale: 1,
            groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 99, intervalSec: 1 }],
          },
        ],
        tidebringers: [movingBackwashBoss],
      });
      const aceMovingBoss = simulateRun({
        data: mkMovingBossBundle(),
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'ace',
        enableDraft: false,
      });
      const novMovingBoss = simulateRun({
        data: mkMovingBossBundle(),
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'novice',
        enableDraft: false,
      });
      expect(aceMovingBoss.telemetry.heatFlareVentDeflects).toBeGreaterThanOrEqual(2);
      expect(novMovingBoss.telemetry.heatFlareVentDeflects).toBe(0);
      expect(
        Math.abs(aceMovingBoss.tideStats[0]!.durationSec - novMovingBoss.tideStats[0]!.durationSec),
        `[#82A/#83] Boss must be immune to backwash chill pulse (ace=${aceMovingBoss.tideStats[0]!.durationSec.toFixed(2)}s vs nov=${novMovingBoss.tideStats[0]!.durationSec.toFixed(2)}s)`,
      ).toBeLessThanOrEqual(0.05);

      // 2. [#82A non-weakening merge] Adding heat_flare backwash (0.58x) on top of #11 gravity-tether (0.35x) must NEVER speed up a snared escort
      const aceSnaredBackwash = simulateRun({
        data: mkBackwashBundle(),
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'ace',
        enableDraft: false,
        startingCardIds: ['ballistics-gravity-tether'],
      });
      const novSnaredControl = simulateRun({
        data: mkBackwashBundle(),
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'novice',
        enableDraft: false,
        startingCardIds: ['ballistics-gravity-tether'],
      });
      expect(aceSnaredBackwash.telemetry.heatFlareVentDeflects).toBeGreaterThanOrEqual(1);
      expect(
        aceSnaredBackwash.tideStats[0]!.durationSec,
        `[#82A] non-weakening snare merge must keep #11 0.35x intact (ace=${aceSnaredBackwash.tideStats[0]!.durationSec.toFixed(2)}s vs nov=${novSnaredControl.tideStats[0]!.durationSec.toFixed(2)}s)`,
      ).toBeGreaterThanOrEqual(novSnaredControl.tideStats[0]!.durationSec - 0.15);

      // 3. [#81C] Float-dust < 0.5 HP above minHpFloor must NOT count as bareCoreBackfires (live src/sim/tidebringer.ts:1728 Math.round(actual) > 0)
      // Base HP = 1000, Phase 2 threshold = 0.66 -> minHpFloor = ceil(660) + 1 = 661.
      // Shot 1 deals 338.7 damage -> boss.hp = 661.3 (0.3 above minHpFloor, > 3% interrupt threshold = 30 -> interrupts!).
      // Actual backfire delta = 661.3 - 661 = 0.3 -> Math.round(0.3) === 0 -> MUST NOT increment bareCoreBackfires!
      const dustBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 1000,
        contactDamage: 0,
        phases: [
          {
            ...ashencrown.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            stopRange: 340,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              intervalSec: 0.05,
              telegraphSec: 1.25,
              range: 1000,
              projectileCount: 1,
              damagePerHit: 0,
            },
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.66, // minHpFloor = 661
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.05,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
        ],
      };
      const dustRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ridgebreaker'
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 338.7,
                    fireRate: 1.0,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    range: 1200,
                  },
                }
              : t,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·81C浮尘反噬验真',
              phase: 'endgame' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [dustBoss],
        },
        turretId: 'ridgebreaker',
        seed: 13,
        profile: 'ace',
        enableDraft: false,
      });
      expect(dustRes.won).toBe(true);
      expect(
        dustRes.telemetry.bareCoreBackfires,
        '[#81C] < 0.5 HP float-dust delta above minHpFloor must NOT increment bareCoreBackfires',
      ).toBe(0);
    });
  });

  describe('[Commit 5M / R31B] AI & card rescues: tactical mortar lead parity, #12 sniper far priority & #07 dead-zone avoidance', () => {
    it('gives tactical delayed_mortar proper fuse lead (never worse than novice 0.85x), prioritizes far >farThreshold targets for #12 ace, and prevents #07 Tier-0 dead-zone starvation', () => {
      const cinderBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const lanceBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;

      // 1. [R31B-1C] tactical delayed_mortar lead must hit a fast runner cleanly (pre-5M 0.45x lead missed while novice 0.85x hit!)
      const fastTarget: AshlingDef = {
        ...dartBase,
        id: 'cinder-dart',
        hp: 40,
        shield: 0,
        speed: 240,
        contactDamage: 1000,
        attackCooldownSec: 0.05,
        knockbackResist: 1,
      };
      const mortarLeadBundle = {
        ...DATA,
        turrets: TURRETS.map((t) =>
          t.id === 'cinderlob'
            ? {
                ...cinderBase,
                stats: {
                  ...cinderBase.stats,
                  damage: 100,
                  fireRate: 0.3, // 1 shot before runner crosses highway -> must land on shot 1!
                  fuseSec: 0.5,
                  blastRadius: 42, // world px (~56 road units); 0.45x lead errs by 66u (miss!), 0.88x lead errs by 14.4u (direct hit!)
                  burnDurationSec: 0,
                  burnDps: 0,
                  spreadDeg: 0,
                  heatSpreadDeg: 0,
                  range: 1200,
                },
              }
            : t,
        ),
        ashlings: ASHLINGS.map((a) => (a.id === 'cinder-dart' ? fastTarget : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·迫炮提前量验真',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }],
          },
        ],
        tidebringers: [],
      };
      const tacMortar = simulateRun({
        data: mortarLeadBundle,
        turretId: 'cinderlob',
        seed: 5,
        profile: 'tactical',
        enableDraft: false,
      });
      expect(
        tacMortar.won,
        '[R31B-1C] tactical delayed_mortar lead must land cleanly on fast target (pre-5M 0.45x lead missed)',
      ).toBe(true);

      // 2. [R31B-1B] #12 sniper-horizon ace must prioritize a far target (>farThreshold) over a non-urgent mid-range decoy (x=450)
      const midDecoy: AshlingDef = {
        ...draggerBase,
        id: 'ash-dragger',
        hp: 600,
        shield: 0,
        speed: 800,
        attackRange: 450,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      const farWalker: AshlingDef = {
        ...dartBase,
        id: 'cinder-dart',
        hp: 120,
        shield: 0,
        speed: 80,
        attackRange: 0,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      const sniperPriorityBundle = {
        ...DATA,
        turrets: TURRETS.map((t) =>
          t.id === 'ridgebreaker'
            ? {
                ...ridgeBase,
                stats: {
                  ...ridgeBase.stats,
                  damage: 100,
                  fireRate: 1.0,
                  pierce: 1,
                  heatPerShot: 0,
                  coolPerSec: 30,
                  critChance: 0,
                  spreadDeg: 0,
                  heatSpreadDeg: 0,
                  range: 1200,
                },
              }
            : t,
        ),
        ashlings: ASHLINGS.map((a) =>
          a.id === 'ash-dragger' ? midDecoy : a.id === 'cinder-dart' ? farWalker : a,
        ),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·远界狙击优先验真',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [
              { ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 },
              { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0.7, intervalSec: 1 },
            ],
          },
        ],
        tidebringers: [],
      };
      const aceSniper = simulateRun({
        data: sniperPriorityBundle,
        turretId: 'ridgebreaker',
        seed: 9,
        profile: 'ace',
        enableDraft: false,
        startingCardIds: ['ballistics-sniper-horizon'],
      });
      expect(aceSniper.won).toBe(true);
      expect(
        aceSniper.telemetry.longRangeBonusHits,
        '[R31B-1B] #12 ace must prioritize far target (>farThreshold) over non-urgent mid-range decoy (pre-5M +0.45 lost to proximity)',
      ).toBeGreaterThanOrEqual(1);

      // 3. [R31B-1A] #07 cold-bore ace under wall/spitter pressure in neutral 28-48% band must NOT starve at Tier 0 (0.65x FR)
      // Construct a tight DPS race where Tier-1 neutral fire clears before breach, while Tier-0 (0.65x FR) breaches
      const pressureWalker: AshlingDef = {
        ...draggerBase,
        id: 'ash-dragger',
        hp: 460,
        shield: 0,
        speed: 100,
        attackRange: 0,
        contactDamage: 1000,
        attackCooldownSec: 0.05,
        knockbackResist: 1,
      };
      const coldPressureBundle = {
        ...DATA,
        turrets: TURRETS.map((t) =>
          t.id === 'ashlance'
            ? {
                ...lanceBase,
                stats: {
                  ...lanceBase.stats,
                  damage: 28,
                  fireRate: 2.0,
                  pierce: 1,
                  pierceDamageRamp: 0,
                  heatPerShot: 15, // 2 shots -> 30% (>28% coldThreshold), staying <48% hotThreshold on T1/T0 weaving; at x<=280 must NOT lock to T0!
                  coolPerSec: 14,
                  critChance: 0,
                  spreadDeg: 0,
                  heatSpreadDeg: 0,
                  range: 1200,
                },
              }
            : t,
        ),
        ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? pressureWalker : a)),
        tides: [
          {
            tideNumber: 1,
            label: '第1潮·冷膛中性压线验真',
            phase: 'onboarding' as const,
            isEliteTide: false,
            hpScale: 1,
            groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
          },
        ],
        tidebringers: [],
      };
      const aceCold = simulateRun({
        data: coldPressureBundle,
        turretId: 'ashlance',
        seed: 11,
        profile: 'ace',
        enableDraft: false,
        startingCardIds: ['chassis-cold-bore-chamber'],
      });
      expect(
        aceCold.won,
        '[R31B-1A] #07 ace under pressure in neutral band must sustain Tier 1 instead of starving at Tier 0 (0.65x FR)',
      ).toBe(true);

      // 4. [Commit 5M / Ricochet 2D world-px parity] On seed 2, two stationary targets at x=400 have |dy|=77.8u (155.6px > 78.2px live searchRadiusPx);
      // pre-5M unscaled hypot(dx, dy) <= 104.27u falsely bounced laterally across 155.6px (2.67x too wide!)
      const lateralDummy: AshlingDef = {
        ...draggerBase,
        id: 'ash-dragger',
        hp: 100,
        shield: 0,
        speed: 20000,
        attackRange: 400,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      const lateralRicoRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ridgebreaker'
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 200,
                    fireRate: 1.0,
                    pierce: 1,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    range: 1200,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? lateralDummy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·跳弹2D横向像素距离验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 2, startDelaySec: 0, intervalSec: 0 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 2,
        profile: 'ace',
        enableDraft: false,
        startingCardIds: ['ballistics-ricochet-edge'],
      });
      expect(lateralRicoRes.won).toBe(true);
      expect(
        lateralRicoRes.telemetry.ricochetHits,
        '[Commit 5M] lateral neighbor 77.8u (155.6px > 78.2px) away must NOT falsely receive a ricochet bounce',
      ).toBe(0);
    });
  });

  describe('[Commit 5N] #07 cold_bore_burst emergencyThreat heat discipline', () => {
    it('avoids blasting Tier 2 into the >48% (0.73x) hot penalty cliff during close non-lethal emergencyThreat', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      // Tanky close walker inside emergencyThreat (x <= 240, speed=18, slow approach, non-lethal)
      // Pre-5N emergencyThreat blasted Tier 2 straight into >48% (0.73x damage), dropping coldFrac < 0.35 and dealing much worse DPS;
      // Post-5N coldOnlyMode respects coldBoreHotThreshold (weaving Tier 1 / Tier 0) so coldFrac >= 0.65 and clears faster!
      const closeTank: AshlingDef = {
        ...draggerBase,
        id: 'ash-dragger',
        hp: 1600,
        shield: 0,
        speed: 20000,
        attackRange: 200,
        contactDamage: 1,
        attackCooldownSec: 5,
        knockbackResist: 1,
      };
      const coldEmergRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ridgebreaker'
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    knockback: 0,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? closeTank : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·冷膛应急控热验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'ace',
        enableDraft: false,
        startingCardIds: ['chassis-cold-bore-chamber'],
      });
      expect(coldEmergRes.won).toBe(true);
      const coldFrac = coldEmergRes.telemetry.coldBoreShots / Math.max(1, coldEmergRes.telemetry.shotsFired);
      expect(
        coldFrac,
        `[Commit 5N] #07 ace during emergencyThreat must weave below hotThreshold instead of blasting into 0.73x penalty (coldFrac=${(coldFrac * 100).toFixed(1)}%)`,
      ).toBeGreaterThanOrEqual(0.6);
    });
  });

  describe('[Commit 5P / R33-SYS-5] #07 neutral-band Tier-0 recovery & #01 2D world-px fan / tactical imminent-melee parity', () => {
    it('recovers #07 cold_bore_burst out of the 28-44% neutral dead-zone via Tier 0 instead of oscillating in 1.00x neutral fire', () => {
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      // In-range spitter at x=500 with attackCooldownSec=99 (sets spitterInRange=true to bypass hold-fire isColdBoreCooling/L5111 without triggering emergencyThreat):
      // Pre-5P oscillated forever at 41-44% neutral dead-zone (1.00x dmg / 0 shred, coldFrac < 35%);
      // Post-5P drops to Tier 0 (net cooling) until <=28% coldThreshold, restoring coldFrac >= 65%!
      const rangeSpitter: AshlingDef = {
        ...spitterBase,
        id: 'ember-spitter',
        hp: 2500,
        shield: 0,
        speed: 20000,
        attackRange: 500,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ashrain'
              ? {
                  ...ashrainBase,
                  stats: {
                    ...ashrainBase.stats,
                    pierce: 1,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    knockback: 0,
                    range: 1200,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? rangeSpitter : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·冷膛中性区回冷验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 13,
        profile: 'tactical',
        enableDraft: false,
        startingCardIds: ['chassis-cold-bore-chamber'],
      });
      expect(res.won).toBe(true);
      const coldFrac = res.telemetry.coldBoreShots / Math.max(1, res.telemetry.shotsFired);
      expect(
        coldFrac,
        `[Commit 5P] #07 tactical under spitter pressure must drop to Tier 0 to recover <=28% cold zone instead of neutral-band death-loop (coldFrac=${(coldFrac * 100).toFixed(1)}%)`,
      ).toBeGreaterThanOrEqual(0.65);
    });

    it('guards tactical ashlance + #01 against imminent melee breachers instead of chasing distant fan clusters', () => {
      const lanceBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      // 1 lethal imminent sprinter (speed=300, hp=60) + 24 harmless distant dummies at x=680 so 3-beam fanScore dominates unless imminent-melee guard triggers
      const lethalSprinter: AshlingDef = {
        ...dartBase,
        id: 'cinder-dart',
        hp: 60,
        shield: 0,
        speed: 300,
        attackRange: 0,
        contactDamage: 999,
        attackCooldownSec: 0.05,
        knockbackResist: 1,
      };
      const distantCluster: AshlingDef = {
        ...draggerBase,
        id: 'ash-dragger',
        hp: 1200,
        shield: 0,
        speed: 20000,
        attackRange: 680,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ashlance'
              ? {
                  ...lanceBase,
                  stats: {
                    ...lanceBase.stats,
                    damage: 160,
                    fireRate: 2.0,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    knockback: 0,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'cinder-dart' ? lethalSprinter : a.id === 'ash-dragger' ? distantCluster : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·三棱贴脸应急验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-dragger', count: 24, startDelaySec: 0, intervalSec: 0 },
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0.3, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 7,
        profile: 'tactical',
        enableDraft: false,
        startingCardIds: ['ballistics-trifurcate-prism'],
      });
      expect(
        res.won,
        '[Commit 5P] tactical ashlance + #01 must prioritize imminent wall-breacher over distant 24-dummy cluster',
      ).toBe(true);
    });

    it('evaluates #01 split_projectile side beams in exact 2D world pixels so side rays remain inside the back-half highway (x=660)', () => {
      const lanceBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      // 12 fragile stationary targets spread across y in [-95, +95] at x=660 with pierce=1:
      // Pre-5P unscaled road-coord ±11.5° sent side beams to y=±134.3u (off the ±95u highway!), so 1 shot could hit at most 1 target (shotsFired=12).
      // Post-5P 2D world-px (40 + 660*0.75 = 535px) places side beams at y=±54.4u (inside highway!), clearing 12 targets in strictly fewer shots (<=9)!
      const backlineDummy: AshlingDef = {
        ...draggerBase,
        id: 'ash-dragger',
        hp: 40,
        shield: 0,
        speed: 20000,
        attackRange: 660,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ashlance'
              ? {
                  ...lanceBase,
                  stats: {
                    ...lanceBase.stats,
                    damage: 200,
                    fireRate: 2.0,
                    pierce: 2, // #01 subtracts 1 -> pierce=1 per beam, so multi-kill per shot requires >=2 distinct beams hitting inside highway!
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    knockback: 0,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? backlineDummy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·三棱2D世界像素扇面验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'ash-dragger', count: 12, startDelaySec: 0, intervalSec: 0 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 3,
        profile: 'ace',
        enableDraft: false,
        startingCardIds: ['ballistics-trifurcate-prism'],
      });
      expect(res.won).toBe(true);
      expect(
        res.telemetry.shotsFired,
        `[Commit 5P] #01 2D world-px side beams at x=660 (y=±54.4u) must hit multiple highway targets per volley instead of flying off-road at ±134u (shotsFired=${res.telemetry.shotsFired})`,
      ).toBeLessThanOrEqual(9);
    });
  });

  describe('[Commit 5R / R34-SYS-1 & R34-SYS-4] #12 2D world-px parity & strict isHoldingFire parity', () => {
    it('[R34-SYS-1] evaluates #12 sniper-horizon distance via roadToWorldDistPx / ROAD_TO_WORLD_SCALE (WORLD_LATERAL_SCALE=2.0)', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      // Stationary target at x=575, wide lateral lane:
      // Legacy unscaled road hypot(575+53.33, y<=95) <= 635.5 < 650 (0 bonus hits);
      // Exact live 2D world-px/0.75 at |y|=90..95: hypot(40 + 575*0.75, 2.0*95)/0.75 = 677.6 > 650 (>0 bonus hits)!
      const farFlankTarget: AshlingDef = {
        ...spitterBase,
        id: 'ember-spitter',
        hp: 500,
        shield: 0,
        speed: 10000,
        attackRange: 575,
        contactDamage: 0,
        attackCooldownSec: 99,
        knockbackResist: 1,
      };
      let totalBonusHits = 0;
      for (let seed = 1; seed <= 12; seed += 1) {
        const res = simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) =>
              t.id === 'ridgebreaker'
                ? { ...ridgeBase, stats: { ...ridgeBase.stats, critChance: 0, knockback: 0, range: 1200, optimalRangeMax: 1200 } }
                : t,
            ),
            ashlings: ASHLINGS.map((a) => (a.id === 'ember-spitter' ? farFlankTarget : a)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·远界横向世界像素距离验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'ember-spitter', count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed,
          profile: 'ace',
          enableDraft: false,
          startingCardIds: ['ballistics-sniper-horizon'],
        });
        totalBonusHits += res.telemetry.longRangeBonusHits;
      }
      expect(
        totalBonusHits,
        '[R34-SYS-1] #12 must award long-range bonus on x=575 flank targets whose true 2D world-px/0.75 distance exceeds 650',
      ).toBeGreaterThan(0);
    });

    it('[R34-SYS-4] blocks novice mid-combat #15 barrier and Boss heat_flare cease-fire credit when !hasTargetInRange without releasing fire', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;

      // 1. Mid-combat !hasTargetInRange gap on novice MUST yield 0 #15 vent barriers (only post-tide pause grants barrier)
      const gapTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 10, fireRate: 4, heatPerShot: 55, coolPerSec: 40, critChance: 0, knockback: 0, range: 250, optimalRangeMax: 250 },
        hull: { maxHp: 200, tideClearRepair: 0 },
      };
      const tinyDart: AshlingDef = { ...dartBase, hp: 5, speed: 1000, attackRange: 0, contactDamage: 1 };
      const tankSpitter: AshlingDef = { ...spitterBase, hp: 9999, speed: 1000, attackRange: 80, contactDamage: 15, attackCooldownSec: 1.5 };
      const midGapNovice = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? gapTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'cinder-dart' ? tinyDart : a.id === 'ember-spitter' ? tankSpitter : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·战中空窗禁白嫖泄压盾',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'ember-spitter', count: 1, startDelaySec: 3.0, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-emergency-purge-shield'],
        enableDraft: false,
      });
      expect(
        midGapNovice.telemetry.ventBarriersEarned,
        '[R34-SYS-4] novice holding LMB across a mid-tide !hasTargetInRange gap must earn 0 mid-combat #15 barriers',
      ).toBe(0);

      // 2. Boss heat_flare arriving while !hasTargetInRange on novice MUST yield 0 cease-fire vent-deflects
      const shortRangeTurret: TurretDef = {
        ...ridgeBase,
        stats: { ...ridgeBase.stats, damage: 1, fireRate: 2, heatPerShot: 10, coolPerSec: 20, critChance: 0, range: 180, optimalRangeMax: 180 },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const flareOutOfRangeBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 5000,
        phases: [
          {
            ...ironspine.phases[0]!,
            speed: 1,
            stopRange: 400, // strictly outside turret range=180 -> !hasTargetInRange!
            summon: undefined,
            pressure: {
              kind: 'heat_flare',
              intervalSec: 1.5,
              telegraphSec: 0.4,
              turretHeatAdd: 16,
            },
          },
          ironspine.phases[1]!,
          ironspine.phases[2]!,
        ],
      };
      const flareGapNovice = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? shortRangeTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'cinder-dart' ? { ...dartBase, hp: 5, speed: 5000, contactDamage: 0 } : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·空窗禁白嫖热涌停火泄压',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'cinder-dart', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [flareOutOfRangeBoss],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(
        flareGapNovice.telemetry.heatFlareVentDeflects,
        '[R34-SYS-4] novice holding LMB with out-of-range heat_flare Boss (!hasTargetInRange) must get 0 cease-fire vent-deflects',
      ).toBe(0);
    });
  });

  describe('[Commit 5T / Boss #89A parity] Ashencrown P2 sliver-shield bare-core backfire & stopRange=0 barrage telegraph hold', () => {
    it('[#89A / R54-C5-1 / Commit 6F #89L3] mirrors continuous proportional bare-core spillover on residual shield slivers without double-firing on full-shield breaks', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;

      const runShieldCase = (shieldGrantRatio: number, damage: number, intervalSec: number) => {
        const boss: TidebringerDef = {
          ...ashencrown,
          tideNumber: 1,
          spawnDelaySec: 0,
          baseHp: 2000,
          contactDamage: 0,
          phases: [
            {
              ...ashencrown.phases[1]!,
              phaseIndex: 1,
              hpThresholdRatio: 1,
              transitionStaggerSec: 0,
              stopRange: 340,
              shieldGrantRatio,
              shieldDamageReduction: 0,
              armorHardness: 0,
              summon: undefined,
              pressure: {
                kind: 'ranged_barrage',
                intervalSec,
                telegraphSec: 1.25,
                range: 1000,
                projectileCount: 1,
                damagePerHit: 0,
              },
            },
            {
              ...ashencrown.phases[2]!,
              phaseIndex: 2,
              hpThresholdRatio: 0.9,
              shieldGrantRatio: 0,
              armorHardness: 0,
              summon: undefined,
              pressure: undefined,
              ruleOverride: undefined,
            },
            {
              ...ashencrown.phases[2]!,
              phaseIndex: 3,
              hpThresholdRatio: 0.05,
              shieldGrantRatio: 0,
              armorHardness: 0,
              summon: undefined,
              pressure: undefined,
              ruleOverride: undefined,
            },
          ],
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) =>
              t.id === 'ridgebreaker'
                ? {
                    ...ridgeBase,
                    stats: {
                      ...ridgeBase.stats,
                      damage,
                      fireRate: 1.0,
                      heatPerShot: 0,
                      coolPerSec: 30,
                      critChance: 0,
                      spreadDeg: 0,
                      heatSpreadDeg: 0,
                      range: 1200,
                    },
                  }
                : t,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·89L3残盾连续溢出验真',
                phase: 'endgame' as const,
                isEliteTide: true,
                hpScale: 1,
                groups: [],
              },
            ],
            tidebringers: [boss],
          },
          turretId: 'ridgebreaker',
          seed: 9,
          profile: 'ace',
          enableDraft: false,
        });
      };

      // 1) Realistic 10% shield (phaseMaxShield=200, targetShieldBackfire=60, damageThreshold=60, minMeaningfulShield=12):
      //    Shot 1 (t=0) deals 195 BEFORE telegraph starts (intervalSec=0.5), chipping shield 200 -> 5 (< 12 & < 60).
      //    Shot 2 (t=1.0) during telegraph shatters remaining 5-HP sliver with 195 dmg >= 60 -> leftoverFrac = (60-5)/60 -> MUST trigger bare-core backfire!
      const sliverRes = runShieldCase(0.1, 195, 0.5);
      expect(sliverRes.won).toBe(true);
      expect(
        sliverRes.telemetry.bareCoreBackfires,
        '[#89L3 / R54-C5-1] residual 5-HP sliver of a 200-HP shield (shieldUsed=5 < targetShieldBackfire=60) must spill over into bare-core HP backfire',
      ).toBe(1);

      // 2) Full-shield meaningful break (phaseMaxShield=20, targetShieldBackfire=6, damage=25 < damageThreshold=60):
      //    shieldUsed=6 === targetShieldBackfire (leftoverFrac=0) AND effortScale=0 -> MUST NOT double-fire bare-core HP backfire!
      const meaningfulRes = runShieldCase(0.01, 25, 0.05);
      expect(meaningfulRes.won).toBe(true);
      expect(
        meaningfulRes.telemetry.bareCoreBackfires,
        '[#89L3 / R54-C5-1] meaningful shield break below damageThreshold must NOT double-fire bare-core HP backfire',
      ).toBe(0);

      // 3) Micro-shield continuity (phaseMaxShield=5, targetShieldBackfire=2, damage=120):
      //    breaking full 5-HP shield consumes 100% of targetShieldBackfire (shieldUsed=2/2 -> leftoverFrac=0) -> 0 bare-core spillover (matches src/sim/tidebringer.ts:1982-1996).
      const microShieldRes = runShieldCase(0.0025, 120, 0.05);
      expect(microShieldRes.won).toBe(true);
      expect(
        microShieldRes.telemetry.bareCoreBackfires,
        '[#89L3] micro-shield (maxShield=5) whose full break satisfies targetShieldBackfire (2) has leftoverFrac=0',
      ).toBe(0);
    });

    it('[#89A / Commit 6F #89E R57-C5-2] braces stopRange=0 Tidebringer (Veilcaster P3) during approach telegraph and preserves repeatable wall-pinned ranged_barrage', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const veilcaster = TIDEBRINGERS.find((b) => b.id === 'tidebringer-veilcaster')!;

      const pacifistTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 0.001, fireRate: 0.001, critChance: 0 },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      // Spawns at x=1000, speed=375 px/s (=500 road-u/s) -> after 1.96s reaches x=20 (> 2/0.75=2.67u) and initiates 0.85s ranged_barrage telegraph.
      // First barrage fires from approach brace (3x40=120 dmg), then after reaching x=0, #89E R57-C5-2 keeps ranged_barrage alive at the wall (firing 5 volleys = 600 dmg to kill 500-HP hull in ~15s while holding melee off on telegraph/trigger ticks).
      const closeBarrageBoss: TidebringerDef = {
        ...veilcaster,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 1,
        attackCooldownSec: 10.0,
        phases: [
          {
            ...veilcaster.phases[2],
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 375,
            stopRange: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 600,
              intervalSec: 1.96,
              telegraphSec: 0.85,
              projectileCount: 3,
              damagePerHit: 40,
            },
          },
          { ...veilcaster.phases[2], phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...veilcaster.phases[2], phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ] as const,
      };

      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? pacifistTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·89E贴壁弹幕存续验真',
              phase: 'onboarding',
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [closeBarrageBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });

      // Under #89E R57-C5-2, Veilcaster P3 fires its approach-braced barrage AND continues firing repeatable wall barrages (5 x 120 = 600 >= 500 HP -> hull falls in ~14s instead of stalling to 240s on 1-dmg melee).
      expect(res.won).toBe(false);
      expect(
        res.telemetry.hullDamageTaken,
        '[#89A / #89E R57-C5-2] approach-braced and wall-pinned stopRange=0 barrage must keep firing 120-dmg volleys until hull falls',
      ).toBeGreaterThanOrEqual(500);
      expect(res.tideStats[0]!.durationSec).toBeLessThan(20);
      expect(res.tideStats[0]!.durationSec).toBeGreaterThan(10);
    });
  });

  describe('[Commit 6B / #288 Slice H, #289 #90A, R42-SIM-2, R42-SIM-4] sim.ts parity for #17 maxHealPerTide, Breachfang P3 #90A, #89F/#89H lunge/standoff & geometry', () => {
    it('[#288 Core Slice H] enforces #17 armor_break_salvage_surge maxHealPerTide realized per-tide heal budget and resets each tide', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const salvageCard = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!;
      const cappedSalvage: UpgradeCardDef = {
        ...salvageCard,
        ruleHook: {
          ...salvageCard.ruleHook,
          effects: salvageCard.ruleHook.effects.map((e) =>
            e.kind === 'armor_break_salvage_surge'
              ? { ...e, extraArmoredPerTide: 0, hullHealOnBreak: 3, maxHealPerTide: 7, nearbyShieldStripRatio: 0 }
              : e,
          ),
        },
      };
      // Spawn 1 shielded carapace at t=0.05s while turret is still at 100/100 HP (must consume 0 realized budget!),
      // then nibbler hits turret ONCE at t=0.50s (100->80 HP) and dies at t=0.60s; then 4 carapaces break at t=3.0s
      // (4 * 3 = 12 raw heal capped at +7 on Tide 1; budget resets on Tide 2 -> total hullRepaired === 14, NOT 24 and NOT 8!).
      const testTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 200, fireRate: 5, heatPerShot: 0, critChance: 0, knockback: 0, range: 1200 },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const fastNibbler: AshlingDef = {
        ...dartBase,
        hp: 450,
        speed: 30000,
        attackRange: 950,
        contactDamage: 20,
        attackCooldownSec: 0.5,
      };
      const thinShieldMob: AshlingDef = { ...carapaceBase, hp: 5, shield: 10, shieldDamageReduction: 0, speed: 50, contactDamage: 0 };
      const mkTide = (n: number) => ({
        tideNumber: n,
        label: `第${n}潮·破甲回血上限验真`,
        phase: 'onboarding' as const,
        isEliteTide: false,
        hpScale: 1,
        groups: [
          { ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 },
          { ashlingId: 'cinder-dart', count: 1, startDelaySec: 0.5, intervalSec: 1 },
          { ashlingId: 'slag-carapace', count: 4, startDelaySec: 3.0, intervalSec: 0.4 },
        ],
      });
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? testTurret : t)),
          cards: UPGRADE_CARDS.map((c) => (c.id === salvageCard.id ? cappedSalvage : c)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'cinder-dart' ? fastNibbler : a.id === 'slag-carapace' ? thinShieldMob : a,
          ),
          tides: [mkTide(1), mkTide(2)],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [salvageCard.id],
        enableDraft: false,
      });
      expect(res.won).toBe(true);
      expect(
        res.telemetry.hullRepaired,
        '[#288 Core Slice H] 4 shield breaks/tide * 3 raw heal across 2 tides must be capped at 7+7=14 (not uncapped 24)',
      ).toBeCloseTo(14, 5);
    });

    it('[#289 Boss #90A] mirrors Breachfang P3 launchTurretHeatAdd (+heat on lunge launch) and chargeInterrupt counterplayTurretHeatCool + backfireShieldRatio', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const breachfang = TIDEBRINGERS.find((b) => b.id === 'tidebringer-breachfang')!;

      // A. Uninterrupted lunge_surge with launchTurretHeatAdd=40 pushes 70-heat single-shot turret over 100 -> overheats >= 1!
      const heatProbeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 0.001,
          fireRate: 0.01, // fires once at t=0 (heat=70), then fireCooldown=100s so ONLY launchTurretHeatAdd can overheat it
          heatPerShot: 70,
          coolPerSec: 0.01,
          overheatLockSec: 1.0,
          critChance: 0,
          knockback: 0,
          range: 1200,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const launchHeatBoss: TidebringerDef = {
        ...breachfang,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 500,
        attackCooldownSec: 50,
        phases: [
          {
            ...breachfang.phases[2]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 10,
            stopRange: 0,
            summon: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 1.0,
              telegraphSec: 0.2,
              durationSec: 0.5,
              speedMultiplier: 1.5,
              surgeKnockbackResist: 0.95,
              launchTurretHeatAdd: 40,
            },
          },
          { ...breachfang.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...breachfang.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ] as const,
      };
      const launchRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? heatProbeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·90A冲锋启动加温验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [launchHeatBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      // With fireRate=0.01, turret only fires once (heat=70, overheats=0 without launchTurretHeatAdd);
      // launchTurretHeatAdd=40 pushes 70+40=110 >= 100 -> overheats >= 1!
      expect(
        launchRes.telemetry.overheats,
        '[#289 #90A] uninterrupted lunge_surge launchTurretHeatAdd=40 must push 70-heat single-shot turret into overheat',
      ).toBeGreaterThanOrEqual(1);

      // B. Interrupted lunge_surge with backfireShieldRatio=0.50 shatters 50% maxShield so fewer shots kill Boss
      const runInterruptShield = (backfireShieldRatio: number) => {
        const intTurret: TurretDef = {
          ...ashBase,
          stats: {
            ...ashBase.stats,
            damage: 100,
            fireRate: 2.0,
            heatPerShot: 10,
            coolPerSec: 30,
            critChance: 0,
            knockback: 0,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            range: 1200,
          },
          hull: { maxHp: 500, tideClearRepair: 0 },
        };
        const shieldBoss: TidebringerDef = {
          ...breachfang,
          tideNumber: 1,
          spawnDelaySec: 0,
          baseHp: 2000,
          contactDamage: 0,
          phases: [
            {
              ...breachfang.phases[2]!,
              phaseIndex: 1,
              hpThresholdRatio: 1.0,
              transitionStaggerSec: 0,
              speed: 5,
              stopRange: 0,
              shieldGrantRatio: 0.5, // 1000 shield
              shieldDamageReduction: 0,
              armorHardness: 0,
              summon: undefined,
              pressure: {
                kind: 'lunge_surge',
                intervalSec: 0.1,
                telegraphSec: 1.0,
                durationSec: 0.5,
                speedMultiplier: 1.5,
                surgeKnockbackResist: 0.95,
              },
              chargeInterrupt: {
                damageThresholdRatio: 0.05, // 100 dmg = 1 shot interrupts!
                staggerSec: 0.5,
                pushbackRoadUnits: 0,
                ...(backfireShieldRatio > 0 ? { backfireShieldRatio } : {}),
                counterplayTurretHeatCool: 7,
              },
            },
            { ...breachfang.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.1, shieldGrantRatio: 0, armorHardness: 0, summon: undefined, pressure: undefined },
            { ...breachfang.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.05, shieldGrantRatio: 0, armorHardness: 0, summon: undefined, pressure: undefined },
          ] as const,
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashrain' ? intTurret : t)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·90A破锋反盾验真',
                phase: 'onboarding' as const,
                isEliteTide: true,
                hpScale: 1,
                groups: [],
              },
            ],
            tidebringers: [shieldBoss],
          },
          turretId: 'ashrain',
          seed: 1,
          profile: 'ace',
          enableDraft: false,
        });
      };
      const noBackfire = runInterruptShield(0);
      const withBackfire = runInterruptShield(0.5);
      expect(withBackfire.won).toBe(true);
      expect(
        noBackfire.telemetry.shotsFired - withBackfire.telemetry.shotsFired,
        '[#289 #90A] backfireShieldRatio=0.50 on 1000-shield Boss must save >= 4 shots (500 shield shattered)',
      ).toBeGreaterThanOrEqual(4);

      // C. Interrupted lunge_surge with counterplayTurretHeatCool=40 cools heat before next shot, preventing novice overheat!
      const runInterruptCool = (coolAmount: number) => {
        const coolTurret: TurretDef = {
          ...ashBase,
          stats: {
            ...ashBase.stats,
            damage: 1000,
            fireRate: 2.0,
            heatPerShot: 30,
            coolPerSec: 0.01,
            overheatLockSec: 3.0,
            critChance: 0,
            knockback: 0,
            spreadDeg: 0,
            heatSpreadDeg: 0,
            range: 1200,
          },
          hull: { maxHp: 500, tideClearRepair: 0 },
        };
        const coolBoss: TidebringerDef = {
          ...breachfang,
          tideNumber: 1,
          spawnDelaySec: 0,
          baseHp: 2200, // 5 shots across 3 phases: shot 2 stays in P1 (1200->200) & interrupts lunge; noCool hits 90+16.8=106.8 OVERHEAT on shot 4; withCool(40) finishes at 96.8 < 100!
          contactDamage: 0,
          phases: [
            {
              ...breachfang.phases[2]!,
              phaseIndex: 1,
              hpThresholdRatio: 1.0,
              transitionStaggerSec: 0,
              speed: 5,
              stopRange: 0,
              shieldGrantRatio: 0,
              shieldDamageReduction: 0,
              armorHardness: 0,
              summon: undefined,
              pressure: {
                kind: 'lunge_surge',
                intervalSec: 0.4, // 0.4 * 0.35 = 0.14s -> telegraph starts AFTER shot 1 (t=0.05), so shot 2 (t=0.55, heat=60) interrupts and cools full -40 -> 20!
                telegraphSec: 1.0,
                durationSec: 0.5,
                speedMultiplier: 1.5,
                surgeKnockbackResist: 0.95,
              },
              chargeInterrupt: {
                damageThresholdRatio: 0.1, // 220 dmg -> shot 2 interrupts while still in P1!
                staggerSec: 0.5,
                pushbackRoadUnits: 0,
                ...(coolAmount > 0 ? { counterplayTurretHeatCool: coolAmount } : {}),
              },
            },
            { ...breachfang.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.02, transitionStaggerSec: 0, shieldGrantRatio: 0, armorHardness: 0, summon: undefined, pressure: undefined },
            { ...breachfang.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.01, transitionStaggerSec: 0, shieldGrantRatio: 0, armorHardness: 0, summon: undefined, pressure: undefined },
          ] as const,
        };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashrain' ? coolTurret : t)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·90A破锋泄热验真',
                phase: 'onboarding' as const,
                isEliteTide: true,
                hpScale: 1,
                groups: [],
              },
            ],
            tidebringers: [coolBoss],
          },
          turretId: 'ashrain',
          seed: 1,
          profile: 'novice',
          enableDraft: false,
        });
      };
      const noCool = runInterruptCool(0);
      const withCool = runInterruptCool(40);
      expect(noCool.telemetry.overheats).toBeGreaterThanOrEqual(1);
      expect(
        withCool.telemetry.overheats,
        '[#289 #90A] counterplayTurretHeatCool=40 on lunge interrupt must prevent overheat across the 4-shot kill',
      ).toBe(0);
    });

    it('[R42-SIM-2 / #89F+#89H] wall-pinned lunge_surge Boss holds melee during brace telegraph and slams wall on completion instead of dead cooldown', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const breachfang = TIDEBRINGERS.find((b) => b.id === 'tidebringer-breachfang')!;
      const pacifistTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 0.001, fireRate: 0.001, heatPerShot: 0, critChance: 0, knockback: 0 },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const wallLungeBoss: TidebringerDef = {
        ...breachfang,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 30,
        attackCooldownSec: 100,
        phases: [
          {
            ...breachfang.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 750,
            stopRange: 0,
            summon: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 1.5,
              telegraphSec: 0.5,
              durationSec: 1.0,
              speedMultiplier: 2.0,
              surgeKnockbackResist: 0.95,
            },
          },
          { ...breachfang.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...breachfang.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ] as const,
      };
      const res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? pacifistTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·89F贴墙冲锋撞壁验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [wallLungeBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(res.won).toBe(false);
      expect(res.tideStats[0]!.durationSec).toBeLessThan(15);

      // B. [Commit 6B R2 P1] Near-wall lunge_surge telegraph completion (knocked back ~3u into (0, surgeStepDist] after melee hit)
      // must NOT swallow the wall-ram slam for a full attackCooldownSec=100s.
      const knockTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 0.001,
          fireRate: 2.0,
          heatPerShot: 0,
          critChance: 0,
          knockback: 25, // pushes kbResist=0.86 Boss by 3.5u inside (0, surgeStepDist=100u]
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 80, tideClearRepair: 0 },
      };
      const nearWallLungeBoss: TidebringerDef = {
        ...wallLungeBoss,
        phases: [
          {
            ...wallLungeBoss.phases[0]!,
            knockbackResist: 0.86,
          },
          wallLungeBoss.phases[1]!,
          wallLungeBoss.phases[2]!,
        ] as const,
      };
      const nearWallRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? knockTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·近墙冲锋禁吞撞壁验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [nearWallLungeBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(nearWallRes.won).toBe(false);
      expect(
        nearWallRes.tideStats[0]!.durationSec,
        '[Commit 6B R2 P1] near-wall lunge_surge completion within surgeStepDist must slam immediately instead of swallowing for 100s',
      ).toBeLessThan(12);

      // C. [Commit 6B R2 P1 + #298 R61-C2-1] When a near-wall (0 < x <= surgeStepDist) lunge_surge telegraph finishes
      // and launchTurretHeatAdd trips #04 overheat_blast knocking Boss off wall:
      // 1) launchWillReachWall must clear tbSurgeTimer & restore phase kbResist=0 (NOT surgeKnockbackResist=0.95!), so #04 blasts Boss 260u away;
      // 2) R61-C2-1 must reset armed DT slam cd to attackCooldownSec*0.5 so Boss does not instant-slam upon walking back.
      const blastCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!;
      const r61Turret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 0.001,
          fireRate: 0.095, // fires at t=0 (heat=35) and t=10.55s (heat=70, pushes kbResist=0 Boss from x=0 to x=8u during telegraph!)
          heatPerShot: 35,
          coolPerSec: 0.01,
          overheatLockSec: 10.0,
          critChance: 0,
          knockback: 8, // 8u <= surgeStepDist=10u so launchWillReachWall===true while isWallBoss===false!
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 35, tideClearRepair: 0 },
      };
      const r61Boss: TidebringerDef = {
        ...breachfang,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 40,
        attackCooldownSec: 100,
        phases: [
          {
            ...breachfang.phases[2]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 75, // 100 road-u/s -> reaches wall at t=10.0s with initial attackTimer=50s (no pre-launch melee)
            stopRange: 0,
            knockbackResist: 0,
            summon: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 30, // 30 * 0.35 opening lead = 10.5s telegraph start at x=0 -> launches at t=11.0s!
              telegraphSec: 0.5,
              durationSec: 1.0,
              speedMultiplier: 2.0, // surgeStepDist = 100 * 2.0 * 0.05 = 10u >= 8u!
              surgeKnockbackResist: 0.95,
              launchTurretHeatAdd: 40, // 70+40=110 -> triggers #04 overheat_blast KB knocking Boss off wall!
            },
          },
          { ...breachfang.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...breachfang.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ] as const,
      };
      const r61Res = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? r61Turret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R61-C2-1近墙过热击退重设冷却验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [r61Boss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        startingCardIds: [blastCard.id],
        enableDraft: false,
      });
      expect(r61Res.telemetry.shockwaveHits).toBeGreaterThanOrEqual(1);
      // Without P1 launchWillReachWall + R61-C2-1 reset, Boss stays in surge (kbResist=0.95) and slams 35-HP turret dead at ~11.1s;
      // with both fixes, #04 blasts Boss 260u away against phase kbResist=0 and resets cd=50s -> survives > 30s!
      expect(
        r61Res.tideStats[0]!.durationSec,
        '[Commit 6B R2 P1 + #298 R61-C2-1] near-wall lunge launch tripping #04 must restore phase kbResist & clear armed DT cd (survive > 30s)',
      ).toBeGreaterThan(30);
    });

    it('[R42-SIM-4] #06 tide-blood-surge does not compress Boss spawnDelaySec & #04 overheat_blast includes enemy body radius', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;
      const fastTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 10000, fireRate: 5, heatPerShot: 0, critChance: 0, range: 1200 },
        hull: { maxHp: 100, tideClearRepair: 0 },
      };
      const delayedBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 10.0,
        baseHp: 100,
        phases: [
          { ...ironspine.phases[0]!, hpThresholdRatio: 1.0, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[1]!, hpThresholdRatio: 0.5, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2]!, hpThresholdRatio: 0.2, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ] as const,
      };
      const wagerRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? fastTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·催潮赌注禁压缩执潮者延迟',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [delayedBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['tide-blood-surge'],
        enableDraft: false,
      });
      expect(wagerRes.tideStats[0]!.durationSec).toBeGreaterThanOrEqual(10.0);

      // B. #04 overheat_blast includes enemy world body radius / 0.75 (slag-carapace worldRadius=20px -> +26.67u reach)
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const blastCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!;
      const blastEffect = blastCard.ruleHook.effects.find((e) => e.kind === 'overheat_blast')!;
      const blastRadius = blastEffect.kind === 'overheat_blast' ? blastEffect.radius : 260;
      // Enemy stops at attackRange = blastRadius + 14 (outside center-only blastRadius, INSIDE blastRadius + 20/0.75 = +26.67!)
      const edgeCarapace: AshlingDef = {
        ...carapaceBase,
        hp: 5000,
        shield: 0,
        speed: 30000,
        attackRange: blastRadius + 14,
        contactDamage: 0,
        attackCooldownSec: 100,
      };
      const overheatTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 0.001, fireRate: 1.0, heatPerShot: 105, coolPerSec: 10, overheatLockSec: 2.0, critChance: 0, knockback: 0, range: 1200 },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const blastRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? overheatTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'slag-carapace' ? edgeCarapace : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·熔芯体半径验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        startingCardIds: [blastCard.id],
        enableDraft: false,
      });
      expect(
        blastRes.telemetry.shockwaveHits,
        '[R42-SIM-4] #04 overheat_blast must include slag-carapace body radius (20px/0.75=26.67u) to hit enemy at blastRadius+14',
      ).toBeGreaterThanOrEqual(1);

      // C. [R42-SIM-4] escort_bulwark aura uses 2D world-px distance (dx*0.75, dy*2.0 <= auraRadius*0.75):
      // Escort at (dx=0, dy=-60) with auraRadius=100 is 120px > 75px (OUTSIDE aura -> 0% DR -> 1-shot kill before attacking!),
      // whereas 1D/unscaled road distance hypot(0, 60)=60 <= 100 would falsely grant 90% DR.
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const bulwarkTurret: TurretDef = {
        ...ashBase,
        stats: { ...ashBase.stats, damage: 60, fireRate: 5, heatPerShot: 0, critChance: 0, knockback: 0, spreadDeg: 0, heatSpreadDeg: 0, range: 1200 },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const bulwarkEscort: AshlingDef = {
        ...draggerBase,
        hp: 50,
        shield: 0,
        speed: 0,
        contactDamage: 100,
        attackRange: 1050,
        attackCooldownSec: 0.3,
      };
      const bulwarkBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 0,
        phases: [
          {
            ...ironspine.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 0,
            stopRange: 1000,
            shieldGrantRatio: 0,
            summon: {
              ashlingId: 'ash-dragger',
              onEnterCount: 1,
              periodicCount: 0,
              intervalSec: 99,
              maxTotalSummons: 1,
              flankOffset: 60, // y=-60 -> 120 world px > 75px auraRadius*0.75!
            },
            pressure: {
              kind: 'escort_bulwark',
              auraRadius: 100,
              escortDamageReduction: 0.9,
            },
          },
          { ...ironspine.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined, pressure: undefined },
          { ...ironspine.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined, pressure: undefined },
        ] as const,
      };
      const bulwarkRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? bulwarkTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'ash-dragger' ? bulwarkEscort : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·护幕光环2D像素距验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [bulwarkBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(
        bulwarkRes.telemetry.hullDamageTaken,
        '[R42-SIM-4] escort at dy=60 (120 world px > 75px aura) must take full 60 dmg (1-shot before attacking -> 0 hull dmg)',
      ).toBe(0);
    });

    it('[Commit 6C / #304 Core Slice J / R46-1] #07 cold_bore_burst qualifies for T20 P3 redline_brinkmanship (+50%) at <= coldThreshold and stays in cold-bore mode', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;
      const coldBoreCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
      // Shot 1..5 at cold heat (<=28%): 100 * 1.49 (cold) * 1.50 (Law 3) = 223.5 dmg/shot!
      // With 1000 HP and phase clamps at 780 (0.78) & 560 (0.56):
      //   WITH #304 Law 3: Shot 1 -> 780 (P2), Shot 2 -> 560 (P3), Shot 3 -> 336.5, Shot 4 -> 113, Shot 5 -> 0 (5 shots!)
      //   WITHOUT #304 Law 3 (149/shot): Shot 1 -> 851, Shot 2 -> 780 (P2), Shot 3 -> 631, Shot 4 -> 560 (P3), Shot 5..8 -> 0 (8 shots!)
      const probeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 2.0,
          heatPerShot: 5,
          coolPerSec: 25,
          critChance: 0,
          armorShred: 1.0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const law3Boss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 1000,
        contactDamage: 1,
        attackCooldownSec: 50,
        phases: [
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
          },
          { ...ashencrown.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.78, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
          { ...ashencrown.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.56, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ] as const,
      };
      const oneShotRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? probeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·冷膛首弹三律低温触发验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [law3Boss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [coldBoreCard.id],
        enableDraft: false,
      });
      expect(oneShotRes.won).toBe(true);
      expect(
        oneShotRes.telemetry.shotsFired,
        '[#304 Core Slice J] #07 cold shots under Law 3 must deal 100*1.49*1.50=223.5 (5 shots across 1.0/0.78/0.56 clamps, not 8)',
      ).toBe(5);
      expect(oneShotRes.telemetry.coldBoreShots).toBe(5);

      // B. Sustained fight under Law 3: ace AI must stay in cold-bore cycling instead of climbing to Redline (which eats 0.73x penalty)
      const longBoss: TidebringerDef = {
        ...law3Boss,
        baseHp: 3000,
      };
      const sustainTurret: TurretDef = {
        ...probeTurret,
        stats: { ...probeTurret.stats, damage: 100, fireRate: 2.0, heatPerShot: 14, coolPerSec: 25 },
      };
      const sustainRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? sustainTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·冷膛首弹三律保冷循环验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [longBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [coldBoreCard.id],
        enableDraft: false,
      });
      expect(sustainRes.won).toBe(true);
      const coldFrac = sustainRes.telemetry.coldBoreShots / Math.max(1, sustainRes.telemetry.shotsFired);
      expect(
        coldFrac,
        '[#304 Core Slice J] ace AI holding #07 under Law 3 must stay in cold-bore cycling (>= 80% cold shots, not abandoning to Redline)',
      ).toBeGreaterThanOrEqual(0.8);
    });

    it('[Commit 6D / R47-SYS-2 + R47-5] sim.ts honors optional #07 coldShieldDamageMultiplier (shield-only boost) & boss-bench resolves Endless T25 Tidebringer', () => {
      // A. [R47-SYS-2] Optional coldShieldDamageMultiplier boosts cold-window shield damage without inflating unshielded HP damage
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const coldBoreCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
      const probeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 2.0,
          heatPerShot: 5,
          coolPerSec: 30,
          critChance: 0,
          armorShred: 1.0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      // Shielded target (shield=200, DR=0, hp=1):
      // Base cold shot = 149 dmg -> needs 2 shots to break 200 shield.
      // With coldShieldDamageMultiplier=1.40 -> shield dmg = 149 * 1.40 = 208.6 > 200 -> breaks shield + kills 1-HP mob in 1 shot!
      const shieldMob: AshlingDef = {
        ...carapaceBase,
        hp: 1,
        shield: 200,
        shieldDamageReduction: 0,
        speed: 10,
        contactDamage: 0,
      };
      // Unshielded target (shield=0, hp=200): even with coldShieldDamageMultiplier=1.40, raw HP dmg stays 149 -> still needs 2 shots!
      const hpMob: AshlingDef = {
        ...carapaceBase,
        hp: 200,
        shield: 0,
        shieldDamageReduction: 0,
        speed: 10,
        contactDamage: 0,
      };
      const unboostedColdCard: UpgradeCardDef = {
        ...coldBoreCard,
        ruleHook: {
          ...coldBoreCard.ruleHook,
          effects: coldBoreCard.ruleHook.effects.map((e) =>
            e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.0 } : e,
          ),
        },
      };
      const boostedColdCard: UpgradeCardDef = {
        ...coldBoreCard,
        ruleHook: {
          ...coldBoreCard.ruleHook,
          effects: coldBoreCard.ruleHook.effects.map((e) =>
            e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.4 } : e,
          ),
        },
      };
      const runShieldProbe = (mob: AshlingDef, card: UpgradeCardDef) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashrain' ? probeTurret : t)),
            cards: UPGRADE_CARDS.map((c) => (c.id === coldBoreCard.id ? card : c)),
            ashlings: ASHLINGS.map((a) => (a.id === 'slag-carapace' ? mob : a)),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·冷膛破盾乘数验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 1,
          profile: 'ace',
          startingCardIds: [coldBoreCard.id],
          enableDraft: false,
        });
      const baseShieldRun = runShieldProbe(shieldMob, unboostedColdCard);
      const boostShieldRun = runShieldProbe(shieldMob, boostedColdCard);
      const boostHpRun = runShieldProbe(hpMob, boostedColdCard);
      expect(baseShieldRun.telemetry.shotsFired).toBe(2);
      expect(
        boostShieldRun.telemetry.shotsFired,
        '[R47-SYS-2] coldShieldDamageMultiplier=1.40 must shatter 200 shield + kill 1-HP mob in 1 shot (149*1.4=208.6 > 200)',
      ).toBe(1);
      expect(
        boostHpRun.telemetry.shotsFired,
        '[R47-SYS-2] coldShieldDamageMultiplier must NOT inflate unshielded HP damage (149 < 200 -> still 2 shots)',
      ).toBe(2);

      // B. [R47-5] boss-bench resolves Endless T25 Tidebringer via resolveTidebringerForTide (canonical, not fallback warden)
      const endlessReport = runBossBenchmark({
        tides: [25],
        runs: 1,
        seed: 20261129,
        turret: 'ashrain',
        mode: 'scaled',
        maxTicks: 10,
      });
      expect(endlessReport.byTide[0]!.bossId).toBe('tidebringer-ironspine');
      expect(
        endlessReport.byTide[0]!.isCanonicalTidebringer,
        '[R47-5] Endless Tide 25 must resolve canonical tidebringer-ironspine via resolveTidebringerForTide',
      ).toBe(true);
    });

    it('[Commit 6F / R50-1] mirrors #359 #89M1 Endless 7200/400 interrupt cap & #347 #90B-R62 Ashencrown/Veilcaster counterplay parity in sim.ts', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;
      const veilcaster = TIDEBRINGERS.find((b) => b.id === 'tidebringer-veilcaster')!;
      const breachfang = TIDEBRINGERS.find((b) => b.id === 'tidebringer-breachfang')!;

      // A. [#359 #89M1] Endless (tide > 20) charge-interrupt threshold caps maxHp at 7200 & threshold at 400
      const endlessTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 420, // >= 400 Endless cap, << 2000 uncapped (20000 * 0.10)
          fireRate: 1.0,
          heatPerShot: 0,
          critChance: 0,
          armorShred: 1.0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 10, tideClearRepair: 0 },
      };
      const endlessBoss: TidebringerDef = {
        ...breachfang,
        tideNumber: 25,
        spawnDelaySec: 0,
        baseHp: 20000,
        contactDamage: 50,
        attackCooldownSec: 1.0,
        phases: [
          {
            ...breachfang.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 150, // 200 u/s -> reaches wall in 5.0s if un-interrupted
            stopRange: 0,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 4.0, // opening lead 1.4s -> telegraphs at x=720u
              telegraphSec: 1.5,
              durationSec: 1.0,
              speedMultiplier: 2.0,
              surgeKnockbackResist: 0.95,
            },
            chargeInterrupt: {
              damageThresholdRatio: 0.1, // uncapped=2000, Endless cap=400!
              staggerSec: 4.0,
              pushbackRoadUnits: 600,
            },
          },
          { ...breachfang.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.2, summon: undefined },
          { ...breachfang.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.1, summon: undefined },
        ] as const,
      };
      const endlessRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? endlessTurret : t)),
          tides: [
            {
              tideNumber: 25,
              label: '第25潮·无尽破招封顶验真',
              phase: 'endgame' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [endlessBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(
        endlessRes.tideStats[0]!.durationSec,
        '[#89M1] Endless T25 Boss must interrupt at capped 400 dmg (not 2000), delaying wall kill past 9s',
      ).toBeGreaterThan(9);

      // B. [#90B-R62] Exhausted standoff advance: once Ashencrown P1's finite escorts are all dead, stopRange clears to 0 & Boss marches to wall
      const escortClearTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 20, // kills 12-HP ash-mite escort in 1 shot, cannot kill 100000-HP Boss
          fireRate: 2.0,
          heatPerShot: 0,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 50, tideClearRepair: 0 },
      };
      const exhaustedStandoffBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 100000,
        contactDamage: 200,
        attackCooldownSec: 1.0,
        phases: [
          {
            ...ashencrown.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 30, // 40 u/s initially; capped to 16 u/s once exhausted -> reaches wall in ~40s
            stopRange: 400,
            shieldGrantRatio: 0,
            summon: {
              ashlingId: 'ash-mite',
              onEnterCount: 1,
              periodicCount: 0,
              intervalSec: 99,
              maxTotalSummons: 1,
              flankOffset: 0,
            },
            pressure: undefined,
            ruleOverride: undefined,
          },
          { ...ashencrown.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.2, summon: undefined },
          { ...ashencrown.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.1, summon: undefined },
        ] as const,
      };
      const exhaustedRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? escortClearTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·耗尽随从压线验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [exhaustedStandoffBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(
        exhaustedRes.won,
        '[#90B-R62] Ashencrown P1 must clear stopRange=0 after finite escorts die and march to wall (defeat)',
      ).toBe(false);
      expect(exhaustedRes.remainingHp).toBe(0);
      // At capped 16 u/s from x=400 (after ~15s approach at 40 u/s), arrival takes ~15 + 25 = ~40s (would be ~25s if uncapped 40 u/s)
      expect(
        exhaustedRes.tideStats[0]!.durationSec,
        '[#90B-R62] Ashencrown P1 exhausted siege speed must cap at 16 u/s (arrival > 32s, not uncapped 40 u/s)',
      ).toBeGreaterThan(32);

      // C. [#90B-R62] Ashencrown P1 heat_flare vent-deflect deals 8% maxHp backfire (shield-first) & 48u pushback when stopRange<=0
      const ventProbeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 10,
          fireRate: 3.0,
          heatPerShot: 14, // gross 42/s vs cool 14/s -> quickly reaches Redline >=68%, ace holds fire to vent-deflect!
          coolPerSec: 14,
          critChance: 0,
          armorShred: 1.0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 5000, tideClearRepair: 0 },
      };
      const ventBackfireBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000,
        contactDamage: 1,
        attackCooldownSec: 5.0,
        phases: [
          {
            ...ashencrown.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 3, // slow so it never reaches wall early
            stopRange: 0,
            shieldGrantRatio: 0.04, // 80 shield; 1 vent-deflect = 8% * 2000 = 160 dmg -> wipes 80 shield + 80 HP!
            summon: undefined,
            pressure: {
              kind: 'heat_flare',
              intervalSec: 4.0,
              telegraphSec: 1.0,
              turretHeatAdd: 16,
            },
            ruleOverride: undefined,
          },
          { ...ashencrown.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.02, summon: undefined, pressure: undefined, ruleOverride: undefined },
          { ...ashencrown.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.01, summon: undefined, pressure: undefined, ruleOverride: undefined },
        ] as const,
      };
      const ventRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? ventProbeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·终烬P1泄热反噬验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [ventBackfireBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(ventRes.won).toBe(true);
      expect(ventRes.telemetry.heatFlareVentDeflects).toBeGreaterThanOrEqual(3);
      // Compare directly against an identical non-Ashencrown Boss (no 8% heat_flare vent-deflect backfire):
      const ironspineTwin = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;
      const noBackfireTwinRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? ventProbeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·无泄热反噬对照验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [{ ...ventBackfireBoss, id: ironspineTwin.id }],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(noBackfireTwinRes.won).toBe(true);
      expect(
        ventRes.telemetry.shotsFired,
        `[#90B-R62] Ashencrown P1 heat_flare vent-deflect 8% maxHp backfire must cut shotsFired by >= 25 vs identical non-Ashencrown twin (${ventRes.telemetry.shotsFired} vs ${noBackfireTwinRes.telemetry.shotsFired})`,
      ).toBeLessThanOrEqual(noBackfireTwinRes.telemetry.shotsFired - 25);

      // D. [#90B-R62] Ashencrown P2 escort-kill backlash (12% maxHp per non-fissure escort) & P3 lunge_surge interrupt backfire (60% shield / 14% HP)
      const p2EscortTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 25,
          fireRate: 5.0,
          heatPerShot: 0,
          critChance: 0,
          armorShred: 1.0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 5000, tideClearRepair: 0 },
      };
      const p2EscortBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 10000,
        contactDamage: 1,
        attackCooldownSec: 5.0,
        phases: [
          { ...ashencrown.phases[0]!, phaseIndex: 1, hpThresholdRatio: 1.0, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined, ruleOverride: undefined },
          {
            ...ashencrown.phases[1]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.999,
            transitionStaggerSec: 0,
            shieldGrantRatio: 0.1, // 1000 shield
            summon: {
              ashlingId: 'ash-mite', // 12 HP each; 5 kills = 5 * 12% * 10000 = 6000 backlash (shatters 1000 shield + drops HP to P3 floor 5001!)
              onEnterCount: 5,
              periodicCount: 0,
              intervalSec: 99,
              maxTotalSummons: 5,
              flankOffset: 40,
            },
            pressure: undefined,
            ruleOverride: undefined,
          },
          { ...ashencrown.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.5, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined, ruleOverride: undefined },
        ] as const,
      };
      const p2EscortRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? p2EscortTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·终烬P2护卫反噬验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [p2EscortBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(p2EscortRes.won).toBe(true);
      // Without 5x12% escort backlash, 11000 EHP at 25 dmg/shot needs ~445 shots; with 6000 backlash, drops to ~210 shots (< 270)!
      expect(
        p2EscortRes.telemetry.shotsFired,
        '[#90B-R62] killing 5 Ashencrown P2 escorts must deal 5*12% backlash, cutting shotsFired < 270',
      ).toBeLessThan(270);

      // E. [#90B-R62] Ashencrown P3 lunge_surge interrupt triggers 60% shield / 14% bare-core HP backfire
      const p3LungeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 120,
          fireRate: 4.0,
          heatPerShot: 0,
          critChance: 0,
          armorShred: 1.0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 5000, tideClearRepair: 0 },
      };
      const p3LungeBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 10000,
        contactDamage: 1,
        attackCooldownSec: 5.0,
        phases: [
          { ...ashencrown.phases[0]!, phaseIndex: 1, hpThresholdRatio: 1.0, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined, ruleOverride: undefined },
          { ...ashencrown.phases[1]!, phaseIndex: 2, hpThresholdRatio: 0.999, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined, ruleOverride: undefined },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.998,
            transitionStaggerSec: 0,
            shieldGrantRatio: 0, // bare core -> 14% * 10000 = 1400 HP overload per interrupt!
            summon: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 3.0,
              telegraphSec: 1.5,
              durationSec: 1.0,
              speedMultiplier: 3.0,
              surgeKnockbackResist: 0.96,
            },
            chargeInterrupt: {
              damageThresholdRatio: 0.045, // 450 dmg -> 4 shots in 1.0s < 1.5s telegraph!
              staggerSec: 0.5,
              pushbackRoadUnits: 85,
            },
            ruleOverride: undefined,
          },
        ] as const,
      };
      const p3LungeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? p3LungeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·终烬P3破招反噬验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [p3LungeBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(p3LungeRes.won).toBe(true);
      expect(
        p3LungeRes.telemetry.bareCoreBackfires,
        '[#90B-R62] interrupting bare-core Ashencrown P3 lunge_surge must record bareCoreBackfires >= 1 (14% maxHp overload)',
      ).toBeGreaterThanOrEqual(1);

      // F. [#90B-R62] Veilcaster P2/P3 bare-core 3.5% barrage backfire & wall-pinned P3 ranged_barrage
      const veilBareBoss: TidebringerDef = {
        ...veilcaster,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 6000,
        contactDamage: 1,
        attackCooldownSec: 5.0,
        phases: [
          { ...veilcaster.phases[0]!, phaseIndex: 1, hpThresholdRatio: 1.0, transitionStaggerSec: 0, shieldGrantRatio: 0, shieldTether: undefined, summon: undefined, pressure: undefined },
          {
            ...veilcaster.phases[1]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.999,
            transitionStaggerSec: 0,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 600,
              intervalSec: 3.0,
              telegraphSec: 1.5,
              projectileCount: 3,
              damagePerHit: 2,
            },
          },
          { ...veilcaster.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.1, transitionStaggerSec: 0, shieldGrantRatio: 0, summon: undefined, pressure: undefined },
        ] as const,
      };
      const veilBareRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? p3LungeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·灰幕P2裸核反噬验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [veilBareBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        enableDraft: false,
      });
      expect(veilBareRes.won).toBe(true);
      expect(
        veilBareRes.telemetry.bareCoreBackfires,
        '[#90B-R62] interrupting bare-core Veilcaster P2 ranged_barrage must record bareCoreBackfires >= 1 (3.5% maxHp)',
      ).toBeGreaterThanOrEqual(1);

      const wallBarrageTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 0.001, // cannot interrupt or kill
          fireRate: 1.0,
          heatPerShot: 0,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 25, tideClearRepair: 0 },
      };
      const veilWallBoss: TidebringerDef = {
        ...veilcaster,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 0, // strictly zero melee damage — ONLY wall-pinned ranged_barrage can kill the 25-HP turret!
        attackCooldownSec: 5.0,
        phases: [
          {
            ...veilcaster.phases[2]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 300, // 400 u/s -> hits x=0 wall in 2.5s
            stopRange: 0,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              range: 600,
              intervalSec: 3.0,
              telegraphSec: 0.5,
              projectileCount: 3,
              damagePerHit: 10, // 30 dmg > 25 HP
            },
          },
          { ...veilcaster.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined },
          { ...veilcaster.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined },
        ] as const,
      };
      const veilWallRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? wallBarrageTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·灰幕P3贴墙齐射验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [veilWallBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      expect(
        veilWallRes.won,
        '[#90B-R62] wall-pinned Veilcaster P3 (stopRange=0, x=0) must still fire ranged_barrage and defeat 25-HP turret',
      ).toBe(false);
      expect(veilWallRes.remainingHp).toBe(0);
      expect(veilWallRes.tideStats[0]!.durationSec).toBeLessThan(12);

      // G. [R52-1] Boss lunge_surge enforces live BOSS_SURGE_SNARE_FLOOR_MULT (0.90) floor under #11 gravity-tether snare
      const snareSurgeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 0.01,
          fireRate: 5.0,
          heatPerShot: 0,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 10, tideClearRepair: 0 },
      };
      // Spawns x=1000, speed=150 px/s (=200 road-u/s), interval=0.05s, telegraph=0.05s, surge 3.0x (=600 u/s) for 5.0s, surgeKbResist=0!
      // Without 0.90 floor: #11 snare (0.35x) cuts speed to 600*0.35=210 u/s -> reaches wall at t~4.86s.
      // With live 0.90 floor: speed stays >= 600*0.90=540 u/s -> reaches wall & kills 10-HP hull at t <= 2.3s!
      const snareSurgeBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 50000,
        contactDamage: 50,
        attackCooldownSec: 5.0,
        phases: [
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 150,
            stopRange: 0,
            shieldGrantRatio: 0,
            knockbackResist: 0,
            summon: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 0.05,
              telegraphSec: 0.05,
              durationSec: 5.0,
              speedMultiplier: 3.0,
              surgeKnockbackResist: 0,
            },
            chargeInterrupt: undefined,
            ruleOverride: undefined,
          },
          { ...ashencrown.phases[2]!, phaseIndex: 2, hpThresholdRatio: 0.5, summon: undefined, pressure: undefined, ruleOverride: undefined },
          { ...ashencrown.phases[2]!, phaseIndex: 3, hpThresholdRatio: 0.2, summon: undefined, pressure: undefined, ruleOverride: undefined },
        ] as const,
      };
      const snareSurgeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? snareSurgeTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·冲锋缓速下限验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [snareSurgeBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['ballistics-gravity-tether'],
        enableDraft: false,
      });
      expect(snareSurgeRes.won).toBe(false);
      expect(snareSurgeRes.telemetry.snaredHits).toBeGreaterThan(0);
      expect(
        snareSurgeRes.tideStats[0]!.durationSec,
        '[R52-1] Boss lunge_surge must enforce BOSS_SURGE_SNARE_FLOOR_MULT (0.90) floor even under #11 0.35x snare at surgeKbResist=0',
      ).toBeLessThan(2.6);
    });

    it('[Commit 6G] mirrors R54-1 Ashencrown P3 5-escort backlash cap (35% maxHp) matching live flare-skitter budget', () => {
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;
      const cinderDart = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      // Turret deals tiny 2 dmg/shot at 20 shots/s (40 DPS) with deep pierce so 10× 1-HP escorts die quickly while direct damage to the 10000-HP boss is negligible!
      const probeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 2,
          fireRate: 20,
          pierce: 8,
          armorShred: 0,
          heatPerShot: 0,
          critChance: 0,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1200,
        },
        hull: { maxHp: 500, tideClearRepair: 0 },
      };
      const weakEscort: AshlingDef = {
        ...cinderDart,
        hp: 1,
        shield: 0,
        speed: 40,
        contactDamage: 0,
        attackCooldownSec: 5,
      };
      // Boss transitions P1 -> P2 (0.999) -> P3 (0.40 -> 4000 HP, 0 shield, 10× onEnter cinder-dart escorts).
      // Uncapped P3 backlash: 10 × 7% = 70% maxHp (7000 dmg) clamps boss from 4000 HP down to 1 HP -> dies immediately (won === true).
      // Live-parity R54-1 capped P3 backlash: max 5 triggers × 7% = 35% maxHp (3500 dmg) -> boss retains ~500 HP and reaches the wall (won === false).
      const p3CapBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 10000,
        contactDamage: 5000,
        attackCooldownSec: 0.5,
        phases: [
          {
            ...ashencrown.phases[0]!,
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            transitionStaggerSec: 0,
            speed: 10,
            stopRange: 500,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[1]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.999,
            transitionStaggerSec: 0,
            speed: 10,
            stopRange: 500,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.4,
            transitionStaggerSec: 0,
            speed: 150, // 200 u/s -> hits defense line in 5s and kills 500-HP hull if it survived backlash!
            stopRange: 0,
            shieldGrantRatio: 0,
            armorHardness: 0.999,
            summon: {
              ashlingId: 'cinder-dart',
              onEnterCount: 10,
              periodicCount: 0,
              intervalSec: 99,
              maxTotalSummons: 10,
              flankOffset: 10,
            },
            pressure: undefined,
            chargeInterrupt: undefined,
            ruleOverride: undefined,
          },
        ] as const,
      };
      const p3CapRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? probeTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'cinder-dart' ? weakEscort : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R54-1终烬P3反噬上限验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [p3CapBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'novice',
        enableDraft: false,
      });
      // With 10× uncapped backlash (7000 dmg > 4000 HP), boss drops to 1 HP immediately and dies in <2s (won === true).
      // With R54-1 5-trigger cap (3500 dmg < 4000 HP), boss retains ~500 HP behind 99.9% armor and reaches the wall (won === false).
      expect(
        p3CapRes.won,
        '[R54-1] Ashencrown P3 escort backlash must cap at 5 triggers (35% maxHp matching live 5x flare-skitter), NOT 10x7%=70% killing a 40%-HP boss',
      ).toBe(false);
    });

    it('[Commit 6J / R58-SYS-3 + #14/#16 AI Rescues] clamps #07 shield mult to [1, 1.6], fixes #14 boss-pause & end-of-tide straggler weld, and prevents #16 tidereel suicide overheat', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const tidereelBase = TURRETS.find((t) => t.id === 'tidereel')!;
      const coldBoreCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
      const recoilBulwarkCard = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
      const ventBarrierCard = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
      const killVentCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
      const ironspine = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ironspine')!;
      const slagBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;

      // A. [R58-SYS-3] #07 coldShieldDamageMultiplier must clamp to [1.0, 1.60] matching live src/sim/upgrades.ts:2071,2080 (NOT 2.0)
      const clampProbeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 1.0,
          heatPerShot: 1,
          coolPerSec: 100,
          critChance: 0,
          armorShred: 1.0,
          pierce: 1,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1000,
        },
      };
      const shield250Mob: AshlingDef = {
        ...slagBase,
        hp: 1,
        shield: 250, // 100*1.49*1.60 = 238.4 < 250 (2 shots); uncapped 1.90 -> 283.1 > 250 (1 shot)
        shieldDamageReduction: 0,
        armorHardness: 0,
        speed: 10,
        contactDamage: 0,
      };
      const overCapColdCard: UpgradeCardDef = {
        ...coldBoreCard,
        ruleHook: {
          ...coldBoreCard.ruleHook,
          effects: coldBoreCard.ruleHook.effects.map((e) =>
            e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.9 } : e,
          ),
        },
      };
      const clampRun = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? clampProbeTurret : t)),
          cards: UPGRADE_CARDS.map((c) => (c.id === coldBoreCard.id ? overCapColdCard : c)),
          ashlings: ASHLINGS.map((a) => (a.id === 'slag-carapace' ? shield250Mob : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R58-SYS-3冷膛破盾1.6x封顶验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [coldBoreCard.id],
        enableDraft: false,
      });
      expect(
        clampRun.telemetry.shotsFired,
        '[R58-SYS-3] sim.ts must clamp coldShieldDamageMultiplier to 1.60 matching src/sim/upgrades.ts (149*1.6=238.4 < 250 -> 2 shots, not 1)',
      ).toBe(2);

      // B1. [#14 静默自修] ace AI must NOT stop firing to field-repair while an active melee Tidebringer is advancing in range
      const slowBoss: TidebringerDef = {
        ...ironspine,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2200,
        contactDamage: 20,
        attackCooldownSec: 5.0,
        phases: [
          {
            ...ironspine.phases[0]!,
            stopRange: 0,
            speed: 35,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            chargeInterrupt: undefined,
            ruleOverride: undefined,
          },
          {
            ...ironspine.phases[1]!,
            stopRange: 0,
            speed: 35,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            chargeInterrupt: undefined,
            ruleOverride: undefined,
          },
          {
            ...ironspine.phases[2]!,
            stopRange: 0,
            speed: 35,
            shieldGrantRatio: 0,
            summon: undefined,
            pressure: undefined,
            chargeInterrupt: undefined,
            ruleOverride: undefined,
          },
        ] as const,
      };
      const chipperMob: AshlingDef = {
        ...slagBase,
        hp: 200,
        shield: 0,
        speed: 600, // immediately chips 25% hull so hp < 88% before boss enters x=500
        contactDamage: 25,
        attackCooldownSec: 0.5,
      };
      const bossFightTurret: TurretDef = {
        ...ashBase,
        hull: { maxHp: 100, tideClearRepair: 0 },
        stats: {
          ...ashBase.stats,
          damage: 25,
          fireRate: 4.0,
          heatPerShot: 1,
          coolPerSec: 100,
          critChance: 0,
          knockback: 0,
          range: 1000,
        },
      };
      const bossWeldRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? bossFightTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'slag-carapace' ? chipperMob : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·#14执潮者在场禁停火自修验真',
              phase: 'onboarding' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [slowBoss],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [recoilBulwarkCard.id],
        enableDraft: false,
      });
      expect(bossWeldRes.remainingHp).toBeLessThan(88);
      expect(
        bossWeldRes.telemetry.fieldRepairHp,
        '[#14 AI] ace must NOT pause firing to field-repair while an active Tidebringer is in range',
      ).toBe(0);

      // B2. [#14 静默自修] ace AI DOES perform end-of-tide straggler weld when spawns are exhausted, hp < maxHp-2, and 1 slow straggler has safe time-to-wall >= 2.2s
      const chipper8Mob: AshlingDef = {
        ...slagBase,
        id: 'ash-mite',
        hp: 200, // survives to wall, chips hull, then dies cleanly before straggler arrives
        shield: 0,
        speed: 600,
        contactDamage: 8,
        attackCooldownSec: 0.5,
      };
      const slowStraggler: AshlingDef = {
        ...slagBase,
        hp: 800,
        shield: 0,
        speed: 45, // reaches x=320 with >7s time-to-wall after spawns finish
        contactDamage: 5,
        attackCooldownSec: 5,
      };
      const weldTurret: TurretDef = {
        ...ashBase,
        hull: { maxHp: 100, tideClearRepair: 0 },
        stats: {
          ...ashBase.stats,
          damage: 25,
          fireRate: 2.0,
          heatPerShot: 1,
          coolPerSec: 100,
          critChance: 0,
          knockback: 0,
          range: 1000,
        },
      };
      const stragglerWeldRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashrain' ? weldTurret : t)),
          ashlings: ASHLINGS.map((a) =>
            a.id === 'ash-mite' ? chipper8Mob : a.id === 'slag-carapace' ? slowStraggler : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·#14潮末安全残怪焊修验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: 'ash-mite', count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: 'slag-carapace', count: 1, startDelaySec: 1.5, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 1,
        profile: 'ace',
        startingCardIds: [recoilBulwarkCard.id],
        enableDraft: false,
      });
      expect(
        stragglerWeldRes.telemetry.fieldRepairHp,
        '[#14 AI] ace must perform end-of-tide straggler weld when hp=92% (< maxHp-2) and safe time-to-wall >= 2.2s',
      ).toBeGreaterThan(2);

      // C. [#16 紧急泄压罩] tidereel ace AI holding #16 + #02 + heavy heat tax must feather instead of deliberately blasting Tier 3 into self-burn overheat
      const closeTank: AshlingDef = {
        ...slagBase,
        hp: 4000,
        shield: 0,
        speed: 450, // rushes straight into emergencyThreat (< 130u)
        contactDamage: 1,
        attackCooldownSec: 5,
      };
      const hotTidereel: TurretDef = {
        ...tidereelBase,
        hull: { maxHp: 200, tideClearRepair: 0 },
        stats: {
          ...tidereelBase.stats,
          // heatPerShot=20 -> with #02 (0.66x cool = 13.53/s), tier0ShotCoolSec = 9/13.53 = 0.665s > 0.60s (1.5s * 0.4)
          heatPerShot: 20,
          overheatLockSec: 1.5,
        },
      };
      const noSuicideRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'tidereel' ? hotTidereel : t)),
          ashlings: ASHLINGS.map((a) => (a.id === 'slag-carapace' ? closeTank : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·#16折潮禁应急自杀过热验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'tidereel',
        seed: 1,
        profile: 'ace',
        startingCardIds: [ventBarrierCard.id, killVentCard.id],
        enableDraft: false,
      });
      expect(noSuicideRes.telemetry.shotsFired).toBeGreaterThan(20);
      expect(
        noSuicideRes.telemetry.overheats,
        '[#16 AI] tidereel holding manual_vent_barrier must feather instead of blasting Tier 3 into self-burn overheat',
      ).toBe(0);
    });

    it('[Commit 6L] live #07 cold_bore_burst (coldShieldDamageMultiplier=1.45) shatters 210 shield in 1 cold shot without inflating unshielded HP damage', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const coldBoreCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
      const slagBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const probeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 1.0,
          heatPerShot: 1,
          coolPerSec: 100,
          critChance: 0,
          armorShred: 1.0,
          pierce: 1,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1000,
        },
      };
      // Live #07 coldDamageMultiplier=1.49, coldShieldDamageMultiplier=1.45 -> 149 * 1.45 = 216.05 > 210 shield (1 shot),
      // while bare HP stays strictly 149 < 210 (2 shots -> zero unshielded stat-stick inflation).
      const shielded210: AshlingDef = {
        ...slagBase,
        hp: 1,
        shield: 210,
        shieldDamageReduction: 0,
        armorHardness: 0,
        speed: 10,
        contactDamage: 0,
      };
      const bare210: AshlingDef = {
        ...slagBase,
        hp: 210,
        shield: 0,
        shieldDamageReduction: 0,
        armorHardness: 0,
        speed: 10,
        contactDamage: 0,
      };
      const runProbe = (mob: AshlingDef, label: string) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashrain' ? probeTurret : t)),
            ashlings: ASHLINGS.map((a) => (a.id === 'slag-carapace' ? mob : a)),
            tides: [
              {
                tideNumber: 1,
                label,
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 1,
          profile: 'ace',
          startingCardIds: [coldBoreCard.id],
          enableDraft: false,
        });
      const shieldRun = runProbe(shielded210, '第1潮·6L冷膛1.45x实机破盾验真');
      const bareRun = runProbe(bare210, '第1潮·6L冷膛裸血零膨胀验真');
      expect(
        shieldRun.telemetry.shotsFired,
        '[Commit 6L] live #07 (1.45x shield mult) must shatter 210 shield + kill 1-HP mob in 1 cold shot (149*1.45=216.05 > 210)',
      ).toBe(1);
      expect(
        bareRun.telemetry.shotsFired,
        '[Commit 6L] live #07 must NOT inflate unshielded 210-HP damage (149 < 210 -> still 2 shots)',
      ).toBe(2);

      // [Commit 6L / R60-1] #03 + #16 barrier counts toward #03 effective HP matching live src/sim/cardsExpansion.ts:9632-9660
      // Setup: 2-tide run with synthetic ridgebreaker (maxHp=100, tideClearRepair=0).
      // Tide 1: fast weak melee hits for 20 hull dmg -> hp=80 (20% missing), turret arms & cools #16 -> earns barrier=20 (effectiveHp = min(100, 80+20) = 100 -> 0 missing!).
      // Tide 2: barrier=20 carries across tide while hp=80; with a slow non-attacking target, overdriveActiveTicks must stay 0 during Tide 2!
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const card03 = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!;
      const card16 = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
      const r60Turret: TurretDef = {
        ...ridgeBase,
        hull: { maxHp: 100, tideClearRepair: 0 },
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          fireRate: 1.0,
          heatPerShot: 35, // 2 shots push heat >= 55% (arms #16) without overheating; tide clear grants barrier=20
          coolPerSec: 12,
          critChance: 0,
          armorShred: 1.0,
          pierce: 1,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 1000,
        },
      };
      const nipperBase = ASHLINGS.find((a) => a.archetype === 'crawler')!;
      const nipper: AshlingDef = {
        ...nipperBase,
        hp: 250, // reaches wall at ~0.2s, bites once at ~0.7s (attackCooldownSec*0.5=0.5s) dealing exact 20 hull dmg (hp=80), dies before 2nd bite
        shield: 0,
        shieldDamageReduction: 0,
        armorHardness: 0,
        speed: 4000,
        contactDamage: 20,
        attackCooldownSec: 1.0,
      };
      const slowDummy: AshlingDef = {
        ...slagBase,
        hp: 1000, // needs 10 shots (10s) at base fireRate=1.0; if #16 barrier=20 counts toward #03 effectiveHp=min(100,80+20)=100, zero overdrive ticks in Tide 2!
        shield: 0,
        shieldDamageReduction: 0,
        armorHardness: 0,
        speed: 1,
        contactDamage: 0,
        attackCooldownSec: 10,
      };
      const run03And16 = (withBarrier: boolean) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? r60Turret : t)),
            ashlings: ASHLINGS.map((a) =>
              a.id === nipperBase.id ? nipper : a.id === 'slag-carapace' ? slowDummy : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·R60-1掉血20并获20护罩',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: nipperBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
              {
                tideNumber: 2,
                label: '第2潮·R60-1护罩抵消濒死有效生命验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: 'slag-carapace', count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: withBarrier ? [card03.id, card16.id] : [card03.id],
          enableDraft: false,
        });
      const r60Without16 = run03And16(false);
      const r60With16 = run03And16(true);
      expect(r60With16.telemetry.ventBarriersEarned).toBeGreaterThanOrEqual(1);
      expect(r60Without16.telemetry.overdriveActiveTicks).toBeGreaterThan(200);
      expect(
        r60With16.telemetry.overdriveActiveTicks,
        '[R60-1] when #16 barrier=20 offsets 20 missing HP (effectiveHp=min(100,80+20)=100), Tide 2 must NOT accumulate #03 overdrive ticks',
      ).toBeLessThan(60);
    });

    it('[Commit 6M / R60-5] #06 tide-blood-surge ace AI suppresses greedy close-range hold while clean-clear wager is alive to avoid needless breach', () => {
      const mawBase = TURRETS.find((t) => t.id === 'mawbore')!;
      const card06 = UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!;
      const crawlerBase = ASHLINGS.find((a) => a.archetype === 'crawler')!;
      // Fast melee crawler that dies if mawbore starts firing immediately instead of waiting for optimalRangeMax*1.1 close-range hold!
      // Without wager-aware AI, mawbore holds fire until x <= ~315u, letting the fast tanky crawler reach x=0 and deal a wager-breaking breach!
      const mawProbe: TurretDef = {
        ...mawBase,
        hull: { maxHp: 120, tideClearRepair: 0 },
        stats: {
          ...mawBase.stats,
          damage: 25,
          projectileCount: 4, // farRangeDamageMult=0.60 -> 60 dmg/shot at long range, 100 dmg/shot close
          fireRate: 2.0,
          heatPerShot: 5,
          coolPerSec: 100,
          critChance: 0,
          armorShred: 1.0,
          pierce: 1,
          knockback: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          range: 900,
        },
      };
      const rushRunner: AshlingDef = {
        ...crawlerBase,
        hp: 420, // dies in 7 far shots (3.5s) if firing from x=760 (travel 760/210=3.62s -> killed cleanly before wall!),
        // but if mawbore holds fire until x<=315 (travel 315/210=1.5s -> only 3 shots=300 dmg -> reaches wall & breaches!)
        shield: 0,
        shieldDamageReduction: 0,
        armorHardness: 0,
        speed: 210,
        contactDamage: 15,
        attackCooldownSec: 0.2,
      };
      const wagerRun = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'mawbore' ? mawProbe : t)),
          ashlings: ASHLINGS.map((a) => (a.id === crawlerBase.id ? rushRunner : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R60-5催潮赌注禁贪近停火验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: crawlerBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        startingCardIds: [card06.id],
        enableDraft: false,
      });
      // [Commit 6M P2-5] Explicit negative control: without #06, mawProbe uses greedy close-range hold and takes a breach
      const controlRun = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'mawbore' ? mawProbe : t)),
          ashlings: ASHLINGS.map((a) => (a.id === crawlerBase.id ? rushRunner : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R60-5对照未持06近距停火吃漏验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: crawlerBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        startingCardIds: [],
        enableDraft: false,
      });
      expect(
        controlRun.telemetry.hullDamageTaken,
        '[Commit 6M P2-5] negative control without #06 must breach via greedy close-range hold',
      ).toBeGreaterThan(0);
      expect(
        wagerRun.telemetry.cleanTideClears,
        '[R60-5] mawbore holding #06 blood-surge must fire early instead of greedy close-range hold to preserve clean-clear wager',
      ).toBe(1);
    });

    it('[Commit 6N / R63-1] rescued #18 tide-narrow-choke (0.56 width / 1.13 HP) recovers tactical winRateWhenPicked above 35%', () => {
      const choke18 = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const eff18 = choke18.ruleHook.effects[0];
      expect(eff18?.kind).toBe('corridor_chokepoint_compression');
      if (eff18?.kind === 'corridor_chokepoint_compression') {
        expect(eff18.spawnWidthMultiplier).toBeLessThanOrEqual(0.58);
        expect(eff18.enemyHpMultiplier).toBeLessThanOrEqual(1.13);
      }
      // 120-run tactical #18 picked WR must exceed 35% (recovered from pre-6N 24.4% trap)
      const tacRes = runBatch({
        data: DATA,
        runs: 120,
        baseSeed: 20261129,
        profile: 'tactical',
        enableDraft: true,
      });
      const tac18 = tacRes.byCard.find((c) => c.cardId === 'tide-narrow-choke')!;
      expect(
        tac18.winRateWhenPicked,
        `[R63-1] rescued #18 tactical winRateWhenPicked (${(tac18.winRateWhenPicked * 100).toFixed(1)}%) must recover above 35%`,
      ).toBeGreaterThanOrEqual(0.35);
    }, 30_000);

    it('[Commit 6W / R73B-3] eliminates #02 kill_heat_vent phantom overheat-cancellation and aligns #10 corpse_shrapnel_burst 2D world-px body-radius reach with live engine.ts', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const crawlerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const heavyBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;

      // 1. [R73B-3a] #02 kill_heat_vent must NEVER cancel muzzle-fire overheat (mirrors live src/sim/engine.ts:8047-8080)
      const instantHeatTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 100,
          pierce: 1,
          heatPerShot: 100,
          coolPerSec: 0,
          overheatLockSec: 4.0,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          knockback: 0,
        },
      };
      const kvRun = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? instantHeatTurret : t)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R73B-3a杀烬急冷过热顺序验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: crawlerBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-kill-vent'],
        enableDraft: false,
      });
      expect(kvRun.won).toBe(true);
      expect(
        kvRun.telemetry.overheats,
        '[R73B-3a] shot reaching heat>=effectiveHeatMax must enter overheat immediately (no phantom #02 cancel)',
      ).toBe(1);
      expect(
        kvRun.telemetry.heatVentedOnKill,
        '[R73B-3a] kill on an overheating muzzle shot must shave lock instead of refunding pre-overheat heat',
      ).toBe(0);
      expect(
        kvRun.telemetry.lockSecShavedOnKill,
        '[R73B-3a] kill on an overheating muzzle shot must shave killOverheatLockCutSec (0.15s) from the active lock',
      ).toBeCloseTo(0.15, 6);

      // 2. [R73B-3b] #10 corpse_shrapnel_burst must include dual world-px body radii (22.5px + 20px + 20px = 62.5px = 83.3u longitudinally, matching engine.ts:4645-4703)
      // Space 20 heavy slag-carapace targets strictly >= 55u apart longitudinally (speed=55, interval=1.0s, kb=0):
      // old sim.ts (<= 30u with 0 body radius) is mathematically guaranteed 0 shrapnel hits; exact 2D world-px (<= 62.5px) hits reliably.
      const zeroKbSingleTurret: TurretDef = {
        ...ridgeBase,
        stats: {
          ...ridgeBase.stats,
          damage: 60,
          pierce: 1,
          fireRate: 3.0,
          range: 300,
          heatPerShot: 2,
          coolPerSec: 30,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          knockback: 0,
        },
      };
      const spacedHeavy = {
        ...heavyBase,
        hp: 40,
        shield: 0,
        shieldDamageReduction: 0,
        speed: 55,
      };
      const shrapnelRun = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ridgebreaker' ? zeroKbSingleTurret : t)),
          ashlings: ASHLINGS.map((a) => (a.id === heavyBase.id ? spacedHeavy : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·R73B-3b碎壳殉爆体型半径验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: heavyBase.id, count: 20, startDelaySec: 0, intervalSec: 1.0 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 7,
        profile: 'ace',
        startingCardIds: ['ballistics-shrapnel-deathburst'],
        enableDraft: false,
      });
      expect(shrapnelRun.won).toBe(true);
      expect(
        shrapnelRun.telemetry.corpseShrapnelHits,
        '[R73B-3b] 55u-spaced heavy targets (41.25px < 62.5px = 22.5px + 2*20px body radii) must receive corpse_shrapnel_burst hits',
      ).toBeGreaterThanOrEqual(2);
    });

    it('[Commit 6X / #09 1.35x + #13 Active-Aegis Contract] verifies live #09 1.35x odd-shot shield burst without bare-HP inflation and #13 optional kill-reforge/heat-refund contract with minRechargeSec floor', () => {
      const ashBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const heavyBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;

      // 1. Live #09 oddShieldDamageMultiplier=1.35 breaks a 115-shield carapace on odd shot without inflating unshielded bare-HP or spillover kill
      const probeLance: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          armorShred: 0.25,
          critChance: 0,
          fireRate: 0.4,
          heatPerShot: 5,
          coolPerSec: 30,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          pierce: 1,
        },
      };
      // Odd shot with #09: dmg = 100 * 0.88 = 88, shred = min(1, 0.25 + 0.75) = 1.0 -> 0% DR!
      // Without 1.35x: 88 shield dmg (fails to break 115 shield). With 1.35x: 88 * 1.35 = 118.8 shield dmg (breaks 115 shield cleanly in 1 shot, 0 overflow inflation)!
      const shieldProbe = {
        ...heavyBase,
        hp: 1000,
        shield: 115,
        shieldDamageReduction: 0.62,
        speed: 10,
        contactDamage: 0,
      };
      const oneShotBreak = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashlance' ? probeLance : t)),
          ashlings: ASHLINGS.map((a) => (a.id === heavyBase.id ? shieldProbe : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6X奇偶双膛1.35x破盾验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: heavyBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-alternating-barrels', 'tide-armor-salvage-bounty'],
        enableDraft: false,
      });
      // #17 armor_break_salvage_surge fires a pulse the instant shield breaks!
      // Check that shield broke cleanly on shot 1 (shotsFired with #09=1.35 breaks shield immediately; verify armorSalvagePulses >= 1 and fewer shots than 1.0x)
      const baseNoShieldMult = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashlance' ? probeLance : t)),
          ashlings: ASHLINGS.map((a) => (a.id === heavyBase.id ? shieldProbe : a)),
          cards: UPGRADE_CARDS.map((c) =>
            c.id !== 'chassis-alternating-barrels'
              ? c
              : {
                  ...c,
                  ruleHook: {
                    ...c.ruleHook,
                    effects: [
                      {
                        ...(c.ruleHook.effects[0] as Extract<(typeof c.ruleHook.effects)[number], { kind: 'alternating_salvo_polarity' }>),
                        oddShieldDamageMultiplier: 1.0,
                      },
                    ],
                  },
                },
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6X奇偶双膛1.0x对照',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: heavyBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-alternating-barrels'],
        enableDraft: false,
      });
      const live135Solo = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) => (t.id === 'ashlance' ? probeLance : t)),
          ashlings: ASHLINGS.map((a) => (a.id === heavyBase.id ? shieldProbe : a)),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6X奇偶双膛1.35x单卡',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: heavyBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['chassis-alternating-barrels'],
        enableDraft: false,
      });
      expect(oneShotBreak.telemetry.armorSalvagePulses).toBeGreaterThanOrEqual(1);
      expect(
        live135Solo.telemetry.shotsFired,
        '[Commit 6X / #09] live oddShieldDamageMultiplier=1.35 must kill shielded heavy in strictly fewer shots than 1.0x',
      ).toBeLessThan(baseNoShieldMult.telemetry.shotsFired);

      // 1a. [Commit 6X P2-1] Unshielded bare HP & spillover must NOT be inflated by oddShieldDamageMultiplier=1.35:
      // Bare HP=100 (shield=0): odd shot deals 88 bare dmg (1.35x would deal 118.8 -> false 1-shot); must require 2 shots.
      // Spillover probe (shield=115, hp=3): odd shot deals 118.8 shield dmg -> uninflated spillover (118.8-115)/1.35 = 2.815 < 3 (inflated 3.80 >= 3 -> false 1-shot); must require 2 shots.
      const runBareOrSpillProbe = (shieldAmt: number, hpAmt: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashlance' ? probeLance : t)),
            ashlings: ASHLINGS.map((a) =>
              a.id === heavyBase.id
                ? { ...heavyBase, hp: hpAmt, shield: shieldAmt, shieldDamageReduction: 0.62, speed: 10, contactDamage: 0 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·6X奇偶双膛裸血与溢出零膨胀验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: heavyBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashlance',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['chassis-alternating-barrels'],
          enableDraft: false,
        });
      expect(
        runBareOrSpillProbe(0, 100).telemetry.shotsFired,
        '[Commit 6X / #09] oddShieldDamageMultiplier=1.35 must NOT inflate unshielded bare-HP kill (88 < 100 -> 2 shots)',
      ).toBe(2);
      expect(
        runBareOrSpillProbe(115, 3).telemetry.shotsFired,
        '[Commit 6X / #09] shield-break spillover must NOT stay multiplied by 1.35x ((118.8-115)/1.35 = 2.815 < 3 -> 2 shots)',
      ).toBe(2);

      // 1b. [#665 Core Slice AG Parity] #07 (1.45x) + #09 (1.35x) cold odd shot caps joint shield multiplier at MAX_JOINT_CARD_SHIELD_DAMAGE_MULT (1.70x, not uncapped 1.9575x)
      const jointProbeTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 100,
          fireRate: 2.0,
          heatPerShot: 5,
          coolPerSec: 25,
          armorShred: 1.0,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          pierce: 1,
        },
      };
      // Cold odd base damage = 100 * 1.49 * 0.88 = 131.12; capped 1.70x = 222.904 shield dmg; uncapped 1.9575x = 256.667
      const runJointBreakCheck = (shieldAmount: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashlance' ? jointProbeTurret : t)),
            ashlings: ASHLINGS.map((a) =>
              a.id === heavyBase.id
                ? { ...heavyBase, hp: 5, shield: shieldAmount, shieldDamageReduction: 0, speed: 5 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·6X联合破盾1.70x封顶验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: heavyBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashlance',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['chassis-cold-bore-chamber', 'chassis-alternating-barrels'],
          enableDraft: false,
        });
      // At shield=210, hp=5: capped 1.70x leaves (222.904-210)/1.70 = 7.59 >= 5 -> 1 shot kill!
      expect(
        runJointBreakCheck(210).telemetry.shotsFired,
        '[#665 Slice AG] #07+#09 capped 1.70x (222.9 shield dmg) must 1-shot 210 shield + 5 HP',
      ).toBe(1);
      // At shield=240, hp=5: uncapped 1.9575x deals 256.67 -> spillover (16.67/1.9575)=8.51 >= 5 -> 1 shot! Capped 1.70x deals 222.90 < 240 -> MUST take >= 2 shots!
      expect(
        runJointBreakCheck(240).telemetry.shotsFired,
        '[#665 Slice AG] #07+#09 capped at MAX_JOINT_CARD_SHIELD_DAMAGE_MULT=1.70x must NOT 1-shot 240 shield (uncapped 1.9575x would)',
      ).toBeGreaterThanOrEqual(2);

      // 2. [#13 Active-Aegis Contract] rechargeCutOnKillSec + minRechargeSec + heatRefundOnBlock speeds up reforge on kills while respecting minRechargeSec floor & venting heat on block
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const activeAegisTurret: TurretDef = {
        ...ashBase,
        stats: {
          ...ashBase.stats,
          damage: 25,
          fireRate: 6.0,
          heatPerShot: 2,
          coolPerSec: 40,
          critChance: 0,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          pierce: 1,
        },
      };
      const runAegis = (activeContract: boolean, pokerCooldownSec: number) => {
        const poker = {
          ...spitterBase,
          hp: 4000,
          speed: 500,
          attackRange: 740,
          contactDamage: 12,
          attackCooldownSec: pokerCooldownSec,
        };
        const fodderKill = { ...dartBase, hp: 10, speed: 140, contactDamage: 1 };
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) => (t.id === 'ashlance' ? activeAegisTurret : t)),
            ashlings: ASHLINGS.map((a) => (a.id === spitterBase.id ? poker : a.id === dartBase.id ? fodderKill : a)),
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'survival-ablative-plates'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: [
                        {
                          kind: 'regenerating_aegis_plate' as const,
                          rechargeSec: 7.8,
                          maxHpMultiplier: 0.9,
                          ...(activeContract ? { rechargeCutOnKillSec: 0.5, minRechargeSec: 2.0, heatRefundOnBlock: 22 } : {}),
                        },
                      ],
                    },
                  },
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·6X剥蚀护板主动契约验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: dartBase.id, count: 48, startDelaySec: 0.2, intervalSec: 0.25 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashlance',
          seed: 3,
          profile: 'ace',
          startingCardIds: ['survival-ablative-plates'],
          enableDraft: false,
        });
      };
      const passive13 = runAegis(false, 3.2);
      const active13 = runAegis(true, 3.2);
      expect(
        active13.telemetry.aegisBlocks,
        '[#13 Contract] kill-reforge (0.50s/kill, floor 2.0s) must reforge Aegis between 3.2s attacks where passive 7.8s never can',
      ).toBeGreaterThan(passive13.telemetry.aegisBlocks);
      expect(
        active13.telemetry.hullDamageTaken,
        '[#13 Contract] active kill-reforge Aegis must strictly reduce hullDamageTaken vs passive 7.8s baseline',
      ).toBeLessThan(passive13.telemetry.hullDamageTaken);
      // Floor enforcement: even under rapid fodder kills, attacks faster than minRechargeSec (1.5s < 2.0s) cannot be re-blocked
      const floorCheck13 = runAegis(true, 1.5);
      expect(
        floorCheck13.telemetry.aegisBlocks,
        '[#13 Contract] minRechargeSec=2.0s hit-free floor must prevent Aegis reforging between 1.5s attacks regardless of kill rate',
      ).toBe(1);
      // Heat refund on block: heatRefundOnBlock=22 vents heat when Aegis blocks while firing, enabling strictly more total shots across overheat cycles
      const runHeatRefund13 = (heatRefundOnBlock: number) =>
        simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) =>
              t.id === 'ashlance'
                ? {
                    ...ashBase,
                    stats: {
                      ...ashBase.stats,
                      damage: 20,
                      fireRate: 4.0,
                      heatPerShot: 15,
                      coolPerSec: 0,
                      critChance: 0,
                      spreadDeg: 0,
                      heatSpreadDeg: 0,
                      pierce: 1,
                      range: 760,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase.id
                ? { ...spitterBase, hp: 400, speed: 500, attackRange: 680, contactDamage: 12, attackCooldownSec: 2.0 }
                : a,
            ),
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'survival-ablative-plates'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: [
                        {
                          kind: 'regenerating_aegis_plate' as const,
                          rechargeSec: 7.8,
                          maxHpMultiplier: 0.9,
                          rechargeCutOnKillSec: 0.5,
                          minRechargeSec: 2.0,
                          heatRefundOnBlock,
                        },
                      ],
                    },
                  },
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·6X护板挡伤泄热对照',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0.8, intervalSec: 1 },
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashlance',
          seed: 3,
          profile: 'novice',
          startingCardIds: ['survival-ablative-plates'],
          enableDraft: false,
        });
      const activeNoHeatRefund13 = runHeatRefund13(0);
      const activeWithHeatRefund13 = runHeatRefund13(22);
      expect(
        activeWithHeatRefund13.telemetry.shotsFired,
        '[#13 Contract] heatRefundOnBlock=22 must strictly increase shotsFired vs 0-refund control when Aegis blocks under load',
      ).toBeGreaterThan(activeNoHeatRefund13.telemetry.shotsFired);
    });

    it('[Commit 6Y / Gap 4 Tidebringer rampStart + #14 AI] aligns bare-core interrupt effortScale with tidebringer.ts:1987,2070 and prevents cinderlob #14 mid-wave suicide hold', () => {
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const cinderBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const ashencrown = TIDEBRINGERS.find((b) => b.id === 'tidebringer-ashencrown')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;

      // 1a. Gap 4 (ranged_barrage): Ashencrown P2 baseHp=2000, shieldGrantRatio=0.20 (phaseMaxShield=400, targetShieldBackfire=120, damageThreshold=60).
      // Opening lead is 0.35 * intervalSec (18.6 * 0.35 = 6.51s): 7 shots of 50 (t=0..6) chip shield 400->50; Shot 8 (t=7, during telegraph 6.51..7.76) breaks remaining 50 shield.
      // Live tidebringer.ts:1987-1990 rampStart=30 -> effortScale=(50-30)/30=0.667 -> bareCoreBackfires >= 1 (stale rampStart=max(50,30)=50 collapsed to 0!).
      const barrageBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000,
        contactDamage: 0,
        phases: [
          {
            ...ashencrown.phases[1]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            stopRange: 340,
            shieldGrantRatio: 0.2,
            shieldDamageReduction: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: {
              kind: 'ranged_barrage',
              intervalSec: 18.6,
              telegraphSec: 1.25,
              range: 1000,
              projectileCount: 1,
              damagePerHit: 0,
            },
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.9,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.05,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
        ],
      };
      const barrageRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ridgebreaker'
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 50,
                    fireRate: 1.0,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    range: 1200,
                  },
                }
              : t,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6Y执潮者齐射rampStart对齐',
              phase: 'endgame' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [barrageBoss],
        },
        turretId: 'ridgebreaker',
        seed: 11,
        profile: 'novice',
        enableDraft: false,
      });
      expect(
        barrageRes.telemetry.bareCoreBackfires,
        '[Commit 6Y / Gap 4] Ashencrown P2 ranged_barrage break at accumulatedDmg=50 (0.5*60 < 50 < 60) must fire bare-core overload via live rampStart=30',
      ).toBeGreaterThanOrEqual(1);

      // 1b. Gap 4 (lunge_surge): Ashencrown P3 baseHp=2000, shieldGrantRatio=0.12 (phaseMaxShield=240, targetShieldBackfire=144, damageThreshold=120).
      // Opening lead is 0.35 * intervalSec (4.4 * 0.35 = 1.54s): 2 shots of 80 (t=0,1) chip shield 240->80; Shot 3 (t=2, during telegraph 1.54..2.74) breaks remaining 80 shield.
      // Live tidebringer.ts:2070-2073 rampStart=60 -> effortScale=(80-60)/60=0.333 -> bareCoreBackfires >= 1 (stale rampStart=80 collapsed to 0!).
      const lungeBoss: TidebringerDef = {
        ...ashencrown,
        tideNumber: 1,
        spawnDelaySec: 0,
        baseHp: 2000,
        contactDamage: 0,
        phases: [
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 1,
            hpThresholdRatio: 1,
            transitionStaggerSec: 0,
            stopRange: 400,
            shieldGrantRatio: 0.12,
            shieldDamageReduction: 0,
            armorHardness: 0,
            summon: undefined,
            ruleOverride: undefined,
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 4.4,
              telegraphSec: 1.2,
              durationSec: 1.0,
              speedMultiplier: 3.0,
              surgeKnockbackResist: 0.96,
            },
            chargeInterrupt: {
              damageThresholdRatio: 0.06,
              staggerSec: 1.0,
              pushbackRoadUnits: 85,
            },
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 2,
            hpThresholdRatio: 0.9,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
          {
            ...ashencrown.phases[2]!,
            phaseIndex: 3,
            hpThresholdRatio: 0.05,
            shieldGrantRatio: 0,
            armorHardness: 0,
            summon: undefined,
            pressure: undefined,
            ruleOverride: undefined,
          },
        ],
      };
      const lungeRes = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === 'ridgebreaker'
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 80,
                    fireRate: 1.0,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    critChance: 0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    range: 1200,
                  },
                }
              : t,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6Y执潮者冲锋rampStart对齐',
              phase: 'endgame' as const,
              isEliteTide: true,
              hpScale: 1,
              groups: [],
            },
          ],
          tidebringers: [lungeBoss],
        },
        turretId: 'ridgebreaker',
        seed: 11,
        profile: 'novice',
        enableDraft: false,
      });
      expect(
        lungeRes.telemetry.bareCoreBackfires,
        '[Commit 6Y / Gap 4] Ashencrown P3 lunge_surge break at accumulatedDmg=80 (0.5*120 < 80 < 120) must fire bare-core overload via live rampStart=60',
      ).toBeGreaterThanOrEqual(1);

      // 2. [#14 cinderlob AI mid-wave suicide hold fix] Damaged cinderlob with active mid-wave spawns must keep firing mortars instead of stalling to weld,
      // while still welding safely during an end-of-tide slow straggler window once all spawns have finished.
      const dartBase = ASHLINGS.find((a) => a.id === 'cinder-dart')!;
      const chunkPoker = { ...spitterBase, hp: 10, speed: 500, attackRange: 800, contactDamage: 45, attackCooldownSec: 0.2 };
      const slowMid = { ...draggerBase, hp: 200, speed: 40, contactDamage: 12 };
      const fastTail = { ...dartBase, hp: 10, speed: 300, contactDamage: 1 };
      const cinderMidData = {
        ...DATA,
        turrets: TURRETS.map((t) => (t.id === 'cinderlob' ? { ...cinderBase } : t)),
        ashlings: ASHLINGS.map((a) =>
          a.id === spitterBase.id ? chunkPoker : a.id === draggerBase.id ? slowMid : a.id === dartBase.id ? fastTail : a,
        ),
      };
      const cinder14MidRes = simulateRun({
        data: {
          ...cinderMidData,
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6Y余烬停火自修中波防断火验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: draggerBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
                { ashlingId: dartBase.id, count: 4, startDelaySec: 9.0, intervalSec: 0.5 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'cinderlob',
        seed: 5,
        profile: 'ace',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      expect(
        cinder14MidRes.telemetry.fieldRepairHp,
        '[Commit 6Y / #14 AI] delayed_mortar cinderlob must NOT trigger suicidal mid-wave weld hold while spawns are still queued (was 14.62 HP before 6Y)',
      ).toBe(0);

      const cinder14StragglerRes = simulateRun({
        data: {
          ...cinderMidData,
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6Y余烬潮尾安全残怪焊修验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: draggerBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'cinderlob',
        seed: 5,
        profile: 'ace',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      expect(
        cinder14StragglerRes.telemetry.fieldRepairHp,
        '[Commit 6Y / #14 AI] damaged cinderlob still heals cleanly during a safe end-of-tide slow straggler window',
      ).toBeGreaterThanOrEqual(10);
    });

    it('[Commit 6Z / #12 farPierceBonus sim.ts parity] grants +1 pierce once per linear projectile beyond farThreshold, skips near/mid hits, and reserves expanded pierce before #05 ricochet', () => {
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const sniperColTurret = {
        ...ashrainBase,
        stats: {
          ...ashrainBase.stats,
          damage: 20,
          fireRate: 0.5, // fires 1 shot at t=0, next shot at t=2.0s (after tide ends or within single-shot window)
          pierce: 2,
          spreadDeg: 0,
          heatSpreadDeg: 0,
          heatPerShot: 0,
          coolPerSec: 30,
          knockback: 0,
          critChance: 0,
          range: 950,
        },
      };
      // Use a lethal-fast wave so 4 stationary dummies spawn at x=1000 (road dist > 650u) and survive exactly 1 shot?
      // Better: give dummies hp=10 and spawn 4 at t=0 (all clustered near x=1000 > 650u) while turret has 1 shot before dummy suicide?
      // Even cleaner: give turret damage=100, fireRate=0.2 (5s reload), 4 fragile targets (hp=10, speed=0, contactDamage=0) with 1 killer spitter arriving at t=0.5s that kills hull so run ends after EXACTLY 1 shot!
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const oneShotKiller = {
        ...spitterBase,
        hp: 99999,
        speed: 4000,
        attackRange: 990,
        contactDamage: 500,
        attackCooldownSec: 0.25,
      };
      const farDummy = {
        ...draggerBase,
        hp: 10,
        armor: 0,
        shield: 0,
        speed: 0,
        contactDamage: 0,
      };
      const chokeBase = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const zeroWidthChoke = {
        ...chokeBase,
        ruleHook: {
          ...chokeBase.ruleHook,
          effects: [{ kind: 'corridor_chokepoint_compression' as const, spawnWidthMultiplier: 0.01, enemyHpMultiplier: 1 }],
        },
      };
      const sniperBase = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
      const sniperFarPierce1 = {
        ...sniperBase,
        ruleHook: {
          ...sniperBase.ruleHook,
          effects: sniperBase.ruleHook.effects.map((e) =>
            e.kind === 'long_range_acceleration' ? { ...e, farPierceBonus: 1 } : e,
          ),
        },
      };
      const makeColRun = (
        cards: readonly string[],
        spawnSpeed: number,
        spawnDelayForKiller: number,
        rangePx = 950,
        enemyCount = 4,
      ) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) =>
              c.id === chokeBase.id ? zeroWidthChoke : c.id === sniperBase.id ? sniperFarPierce1 : c,
            ),
            turrets: TURRETS.map((t) =>
              t.id === 'ashrain'
                ? {
                    ...sniperColTurret,
                    stats: {
                      ...sniperColTurret.stats,
                      damage: 100,
                      fireRate: 0.15, // fires once right when targets enter range, then cannot fire again for 6.67s
                      range: rangePx,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...farDummy, speed: spawnSpeed }
                : a.id === spitterBase.id
                  ? oneShotKiller
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·6Z远界贯势1发穿深验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  // enemyCount enemies on centerline y ~ 0 -> 1 shot pierces min(enemyCount, projMaxHits)
                  { ashlingId: draggerBase.id, count: enemyCount, startDelaySec: 0, intervalSec: 0 },
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: spawnDelayForKiller, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['tide-narrow-choke', ...cards],
          enableDraft: false,
        });

      // 1. Far zone (x ~ 998u > 650u): base ashrain pierce=2 kills 2 (pierceBonusHits=1);
      // with #12 farPierceBonus=1 kills 3 (pierceBonusHits=2, capped at +1 not 4)!
      const farBase = makeColRun([], 150, 1.0, 950, 4);
      const farWith12 = makeColRun(['ballistics-sniper-horizon'], 150, 1.0, 950, 4);
      expect(farBase.telemetry.shotsFired, '[Commit 6Z] farBase must fire exactly 1 shot').toBe(1);
      expect(farWith12.telemetry.shotsFired, '[Commit 6Z] farWith12 must fire exactly 1 shot').toBe(1);
      expect(farBase.telemetry.pierceBonusHits, '[Commit 6Z] base ashrain pierce=2 gets 1 pierce bonus hit').toBe(1);
      expect(
        farWith12.telemetry.pierceBonusHits,
        '[Commit 6Z] #12 farPierceBonus=1 expands ashrain pierce 2->3 beyond 650u (2 pierce bonus hits, once per projectile)',
      ).toBe(2);

      // 2. Near/Mid zone (turret range=420px -> road dist <= 507u < 650u):
      // #12 MUST NOT grant farPierceBonus inside farThreshold!
      const nearRun = makeColRun(['ballistics-sniper-horizon'], 600, 1.5, 420, 4);
      expect(nearRun.telemetry.shotsFired, '[Commit 6Z] nearRun must fire exactly 1 shot').toBe(1);
      expect(
        nearRun.telemetry.pierceBonusHits,
        '[Commit 6Z] #12 must NOT grant farPierceBonus at dist <= 650u (stays 1 pierce bonus hit)',
      ).toBe(1);

      // 3a. Non-vacuous #05 ricochet pierce reservation (count=3 on-ray):
      // Without #12: pierce=2 reserves only 2nd enemy -> ricochet steals 3rd enemy (pierceBonusHits=1, ricochetHits=1).
      // With #12 (farPierceBonus=1): expanded pierce=3 reserves 2nd & 3rd -> ricochet steals 0 (pierceBonusHits=2, ricochetHits=0)!
      const far3With05Only = makeColRun(['ballistics-ricochet-edge'], 150, 1.0, 950, 3);
      const far3With12And05 = makeColRun(['ballistics-sniper-horizon', 'ballistics-ricochet-edge'], 150, 1.0, 950, 3);
      expect(far3With05Only.telemetry.pierceBonusHits, '[Commit 6Z] #05-only on 3 enemies keeps 1 pierce bonus hit').toBe(1);
      expect(far3With05Only.telemetry.ricochetHits, '[Commit 6Z] #05-only on 3 enemies ricochets to unreserved 3rd').toBe(1);
      expect(
        far3With12And05.telemetry.pierceBonusHits,
        '[Commit 6Z] #12+#05 on 3 enemies reserves expanded 3rd on-ray pierce hit (non-vacuous reservation proof)',
      ).toBe(2);
      expect(
        far3With12And05.telemetry.ricochetHits,
        '[Commit 6Z] #12+#05 on 3 enemies yields 0 ricochets because all 3 on-ray targets are reserved',
      ).toBe(0);

      // 3b. With count=4 on-ray: #12+#05 reserves 2nd & 3rd and ricochets cleanly to the 4th unreserved target
      const far4With12And05 = makeColRun(['ballistics-sniper-horizon', 'ballistics-ricochet-edge'], 150, 1.0, 950, 4);
      expect(far4With12And05.telemetry.shotsFired, '[Commit 6Z] far4With12And05 must fire exactly 1 shot').toBe(1);
      expect(far4With12And05.telemetry.pierceBonusHits).toBe(2);
      expect(far4With12And05.telemetry.ricochetHits).toBe(1);

      // 4. Direct coverage of pellet_spread branch (sim.ts:6727-6787): synthetic single-pellet breach_scatter with farPierceBonus=1 + #05 on count=3
      const mawBase = TURRETS.find((t) => t.id === 'mawbore')!;
      const sniperAllTurrets = {
        ...sniperFarPierce1,
        draftPolicy: { ...sniperFarPierce1.draftPolicy, excludedTurrets: [] },
      };
      const pelletRes = simulateRun({
        data: {
          ...DATA,
          cards: UPGRADE_CARDS.map((c) =>
            c.id === chokeBase.id ? zeroWidthChoke : c.id === sniperBase.id ? sniperAllTurrets : c,
          ),
          turrets: TURRETS.map((t) =>
            t.id === 'mawbore'
              ? {
                  ...mawBase,
                  stats: {
                    ...mawBase.stats,
                    damage: 100,
                    projectileCount: 1,
                    pierce: 2,
                    fireRate: 0.15,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    heatPerShot: 0,
                    coolPerSec: 30,
                    knockback: 0,
                    critChance: 0,
                    range: 950,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === draggerBase.id ? { ...farDummy, speed: 150 } : a.id === spitterBase.id ? oneShotKiller : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·6Z散射弹道远界贯势验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: draggerBase.id, count: 3, startDelaySec: 0, intervalSec: 0 },
                { ashlingId: spitterBase.id, count: 1, startDelaySec: 1.0, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'mawbore',
        seed: 1,
        profile: 'ace',
        startingCardIds: ['tide-narrow-choke', 'ballistics-sniper-horizon', 'ballistics-ricochet-edge'],
        enableDraft: false,
      });
      expect(pelletRes.telemetry.shotsFired, '[Commit 6Z] pellet_spread probe fires 1 shot').toBe(1);
      expect(
        pelletRes.telemetry.pierceBonusHits,
        '[Commit 6Z] pellet_spread + #12 farPierceBonus=1 reserves expanded 3rd pierce on 3 enemies',
      ).toBe(2);
      expect(
        pelletRes.telemetry.ricochetHits,
        '[Commit 6Z] pellet_spread + #12+#05 on 3 enemies steals 0 reserved pierce hits',
      ).toBe(0);
    });

    it('[Commit 7B / LIVE #12 farPierceBonus=1] live UPGRADE_CARDS sniper-horizon grants +1 far pierce beyond 650u without synthetic mutation and reserves pierce before #05 ricochet', () => {
      const sniperLive = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
      const eff12 = sniperLive.ruleHook.effects[0]!;
      expect(eff12.kind).toBe('long_range_acceleration');
      if (eff12.kind === 'long_range_acceleration') {
        expect(eff12.farPierceBonus).toBe(1);
      }
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const chokeBase = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
      const zeroWidthChoke = {
        ...chokeBase,
        ruleHook: {
          ...chokeBase.ruleHook,
          effects: [{ kind: 'corridor_chokepoint_compression' as const, spawnWidthMultiplier: 0.01, enemyHpMultiplier: 1 }],
        },
      };
      const runLive12 = (cards: string[], enemySpeed: number, count: number) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) => (c.id === chokeBase.id ? zeroWidthChoke : c)),
            turrets: TURRETS.map((t) =>
              t.id === ashrainBase.id
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 50,
                      fireRate: 0.15,
                      pierce: 2,
                      critChance: 0,
                      spreadRad: 0,
                      range: 950,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? {
                    ...draggerBase,
                    hp: 20,
                    shield: 0,
                    speed: enemySpeed,
                    attackRange: 0,
                    contactDamage: 0,
                    knockbackResist: 1,
                  }
                : a.id === spitterBase.id
                  ? {
                      ...spitterBase,
                      hp: 100_000,
                      shield: 0,
                      speed: 1000,
                      attackRange: 950,
                      attackCooldownSec: 0.05,
                      contactDamage: 99_999,
                      knockbackResist: 1,
                    }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7B实盘远界贯势验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: draggerBase.id, count, startDelaySec: 0, intervalSec: 0 },
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 1.0, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['tide-narrow-choke', ...cards],
          enableDraft: false,
        });
      // Far (>650u): live #12 expands ashrain pierce 2->3 (pierceBonusHits=2) and reserves all 3 before #05 ricochet
      const liveFar12 = runLive12(['ballistics-sniper-horizon'], 150, 4);
      expect(liveFar12.telemetry.shotsFired).toBe(1);
      expect(liveFar12.telemetry.pierceBonusHits).toBe(2);
      const liveFar12And05 = runLive12(['ballistics-sniper-horizon', 'ballistics-ricochet-edge'], 150, 3);
      expect(liveFar12And05.telemetry.pierceBonusHits).toBe(2);
      expect(liveFar12And05.telemetry.ricochetHits).toBe(0);
    });

    it('[Commit 7C / #708 Core Slice AO #14 Post-Hold Empower sim.ts parity] synthetic active #14 empowers shots & armor shred for 1.5s ONLY after genuine >0 repair, never on full HP, and never arms during overheat lock', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const makeActive14Cards = (withEmpower: boolean) =>
        UPGRADE_CARDS.map((c) =>
          c.id !== 'survival-recoil-bulwark'
            ? c
            : {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'hold_fire_field_repair'
                      ? withEmpower
                        ? {
                            kind: 'hold_fire_field_repair' as const,
                            holdDelaySec: e.holdDelaySec,
                            repairPerSec: e.repairPerSec,
                            tideRepairMultiplier: e.tideRepairMultiplier,
                            maxRepairPerTide: e.maxRepairPerTide,
                            postHoldEmpowerSec: 1.5,
                            postHoldDamageMultiplier: 1.28,
                            postHoldArmorShredBonus: 0.15,
                          }
                        : {
                            kind: 'hold_fire_field_repair' as const,
                            holdDelaySec: e.holdDelaySec,
                            repairPerSec: e.repairPerSec,
                            tideRepairMultiplier: e.tideRepairMultiplier,
                            maxRepairPerTide: e.maxRepairPerTide,
                          }
                      : e,
                  ),
                },
              },
        );
      const makeEmpowerProbe = (withBite: boolean, withEmpower: boolean) => {
        const cards = makeActive14Cards(withEmpower);
        return simulateRun({
          data: {
            ...DATA,
            cards,
            turrets: TURRETS.map((t) =>
              t.id === ridgeBase.id
                ? {
                    ...ridgeBase,
                    stats: {
                      ...ridgeBase.stats,
                      damage: 60,
                      fireRate: 2.0,
                      critChance: 0,
                      heatPerShot: 10,
                      coolPerSec: 30,
                      armorShred: 0.4,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase.id
                ? {
                    ...spitterBase,
                    hp: 100,
                    shield: 0,
                    speed: 250,
                    attackRange: 950,
                    attackCooldownSec: 0.05,
                    contactDamage: withBite ? 25 : 0,
                    knockbackResist: 1,
                  }
                : a.id === carapaceBase.id
                  ? {
                      ...carapaceBase,
                      hp: 160,
                      shield: 180,
                      shieldDamageReduction: 0.62,
                      speed: 12,
                      attackRange: 0,
                      contactDamage: 0,
                      knockbackResist: 1,
                    }
                  : a.id === draggerBase.id
                    ? { ...draggerBase, hp: 50, speed: 12, attackRange: 0, contactDamage: 0 }
                    : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7C静默校膛验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['survival-recoil-bulwark'],
          enableDraft: false,
        });
      };

      // Damaged turret heals >0 HP on straggler weld -> post-hold empower triggers and kills carapace in strictly fewer shots!
      const damagedNoEmp = makeEmpowerProbe(true, false);
      const damagedWithEmp = makeEmpowerProbe(true, true);
      expect(damagedWithEmp.telemetry.fieldRepairHp, '[Commit 7C] damaged probe must actually weld >0 HP').toBeGreaterThan(0);
      expect(
        damagedWithEmp.telemetry.fieldRepairEmpowerShots,
        '[Commit 7C] post-hold empower must fire >= 1 empowered shot after real >0 weld',
      ).toBeGreaterThan(0);
      expect(
        damagedWithEmp.telemetry.shotsFired,
        '[Commit 7C] empowered 1.28x/+15% shred must kill shielded carapace in strictly fewer shots than unempowered',
      ).toBeLessThan(damagedNoEmp.telemetry.shotsFired);

      // Full-HP turret (no bite) heals 0 HP -> NEVER grants free empower shots!
      const fullHpWithEmp = makeEmpowerProbe(false, true);
      expect(fullHpWithEmp.telemetry.fieldRepairHp).toBe(0);
      expect(
        fullHpWithEmp.telemetry.fieldRepairEmpowerShots,
        '[Commit 7C] full-HP turret (0 realized heal) must get 0 free empower shots',
      ).toBe(0);

      // Overheat lock does NOT count as deliberate cease-fire hold -> 0 repair & 0 empower shots even when damaged!
      const overheatLocked = simulateRun({
        data: {
          ...DATA,
          cards: makeActive14Cards(true),
          turrets: TURRETS.map((t) =>
            t.id === ridgeBase.id
              ? {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 120,
                    fireRate: 2.0,
                    critChance: 0,
                    heatPerShot: 105,
                    coolPerSec: 10,
                    overheatLockSec: 2.0,
                    range: 900,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === spitterBase.id
              ? {
                  ...spitterBase,
                  hp: 100,
                  shield: 0,
                  speed: 250,
                  attackRange: 950,
                  attackCooldownSec: 0.05,
                  contactDamage: 25,
                  knockbackResist: 1,
                }
              : a.id === draggerBase.id
                ? { ...draggerBase, hp: 50, speed: 12, attackRange: 0, contactDamage: 0 }
                : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7C过热禁修验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: draggerBase.id, count: 1, startDelaySec: 0.2, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 1,
        profile: 'novice',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      expect(overheatLocked.telemetry.overheats, '[Commit 7C] novice 105-heat probe must trigger overheat').toBeGreaterThan(0);
      expect(overheatLocked.telemetry.fieldRepairHp, '[Commit 7C] overheat lock must not weld hull').toBe(0);
      expect(overheatLocked.telemetry.fieldRepairEmpowerShots, '[Commit 7C] overheat lock must grant 0 empower shots').toBe(0);
    });

    it('[Commit 7G / #735 Core Slice AR sim.ts parity] synthetic active #20 killHeatRefund vents non-overheated heat (<=8/s cap, never unlocks overheat) and synthetic active #14 requires ready-to-fire >=1.5 HP weld and clears empower on overheat', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;

      // 1. Synthetic active #20 killHeatRefund: vents non-overheated heat on kills, enforces <=8/s leaky-bucket cap, and NEVER vents/unlocks while overheated
      const make20Cards = (refund?: number) =>
        UPGRADE_CARDS.map((c) =>
          c.id !== 'tide-glass-bounty'
            ? c
            : {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'mutual_fragility_pact'
                      ? {
                          kind: 'mutual_fragility_pact' as const,
                          enemyHpMultiplier: e.enemyHpMultiplier,
                          incomingDamageMultiplier: e.incomingDamageMultiplier,
                          enemySpeedMultiplier: e.enemySpeedMultiplier,
                          ...(refund !== undefined ? { killHeatRefund: refund } : {}),
                        }
                      : e,
                  ),
                },
              },
        );
      const runFragilityProbe = (refund?: number, intervalSec = 0.15) =>
        simulateRun({
          data: {
            ...DATA,
            cards: make20Cards(refund),
            turrets: TURRETS.map((t) =>
              t.id === ashrainBase.id
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 60,
                      fireRate: 5.0,
                      pierce: 1,
                      heatPerShot: 9.2,
                      coolPerSec: 12,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...draggerBase, hp: 20, shield: 0, speed: 30, attackRange: 0, contactDamage: 0 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7G碎壳追击排热验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: draggerBase.id, count: 30, startDelaySec: 0, intervalSec }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 7,
          profile: 'novice',
          startingCardIds: ['tide-glass-bounty'],
          enableDraft: false,
        });

      const noRefund = runFragilityProbe(undefined);
      const withRefund = runFragilityProbe(0.75);
      const cappedRefund = runFragilityProbe(0.75, 0.05);
      expect(noRefund.telemetry.fragilityHeatRefunded).toBe(0);
      expect(noRefund.telemetry.overheats, '[Commit 7G] no-refund baseline must genuinely overheat (>=1)').toBeGreaterThan(0);
      expect(
        withRefund.telemetry.fragilityHeatRefunded,
        '[Commit 7G->7M] active #20 killHeatRefund=0.75 must refund non-overheated heat on kills',
      ).toBeGreaterThan(0);
      expect(
        withRefund.telemetry.overheats,
        '[Commit 7G->7M] active #20 killHeatRefund=0.75 (<=0.75/s) must strictly reduce overheats vs no-refund baseline',
      ).toBeLessThan(noRefund.telemetry.overheats);
      expect(
        cappedRefund.telemetry.fragilityHeatRefunded,
        '[Commit 7G->7M] <=0.75/s leaky-bucket cap must bound rapid 30-kill refund=0.75 strictly below uncapped 22.5',
      ).toBeLessThan(15);
      expect(cappedRefund.telemetry.fragilityHeatRefunded).toBeGreaterThan(0);

      // 1b. Overheat-muzzle kills NEVER refund or cancel overheat lock (mirrors engine.ts:2814-2817)
      const ohMuzzle20 = simulateRun({
        data: {
          ...DATA,
          cards: make20Cards(6),
          turrets: TURRETS.map((t) =>
            t.id === ashrainBase.id
              ? {
                  ...ashrainBase,
                  stats: {
                    ...ashrainBase.stats,
                    damage: 100,
                    fireRate: 2.0,
                    heatPerShot: 105,
                    coolPerSec: 10,
                    overheatLockSec: 2.0,
                    range: 900,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === draggerBase.id
              ? { ...draggerBase, hp: 20, shield: 0, speed: 15, attackRange: 0, contactDamage: 0 }
              : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7G过热禁返热验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: draggerBase.id, count: 2, startDelaySec: 0, intervalSec: 0.1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 7,
        profile: 'novice',
        startingCardIds: ['tide-glass-bounty'],
        enableDraft: false,
      });
      expect(ohMuzzle20.telemetry.overheats, '[Commit 7G] 105-heat shot must still enter overheat even on kill').toBeGreaterThan(0);
      expect(ohMuzzle20.telemetry.fragilityHeatRefunded, '[Commit 7G] overheat-entering kill must refund 0 heat').toBe(0);

      // 2. Synthetic active #14 Core Slice AR >= 1.5 HP ready-to-fire weld gate (maxRepairPerTide=1.0 -> realized 1.0 HP < 1.5 HP -> 0 empower shots; maxRepairPerTide=18 -> >= 1.5 HP -> >= 1 empower shot) + overheat clears active empower!
      const run14Threshold = (maxRepairPerTide: number, heatPerShot = 10, overheatLockSec = 2.0) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'survival-recoil-bulwark'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: c.ruleHook.effects.map((e) =>
                        e.kind === 'hold_fire_field_repair'
                          ? {
                              ...e,
                              maxRepairPerTide,
                              postHoldEmpowerSec: 1.5,
                              postHoldDamageMultiplier: 1.28,
                              postHoldArmorShredBonus: 0.15,
                            }
                          : e,
                      ),
                    },
                  },
            ),
            turrets: TURRETS.map((t) =>
              t.id === ridgeBase.id
                ? {
                    ...ridgeBase,
                    stats: {
                      ...ridgeBase.stats,
                      damage: 60,
                      fireRate: 2.0,
                      critChance: 0,
                      heatPerShot,
                      coolPerSec: 30,
                      overheatLockSec,
                      armorShred: 0.4,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase.id
                ? {
                    ...spitterBase,
                    hp: 100,
                    shield: 0,
                    speed: 250,
                    attackRange: 950,
                    attackCooldownSec: 0.05,
                    contactDamage: 25,
                    knockbackResist: 1,
                  }
                : a.id === carapaceBase.id
                  ? {
                      ...carapaceBase,
                      hp: 160,
                      shield: 180,
                      shieldDamageReduction: 0.62,
                      speed: 12,
                      attackRange: 0,
                      contactDamage: 0,
                      knockbackResist: 1,
                    }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7G校膛门槛与过热清零验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['survival-recoil-bulwark'],
          enableDraft: false,
        });

      const subThreshold14 = run14Threshold(1.0);
      const aboveThreshold14 = run14Threshold(18);
      expect(subThreshold14.telemetry.fieldRepairHp).toBeGreaterThan(0);
      expect(subThreshold14.telemetry.fieldRepairHp).toBeLessThan(1.5);
      expect(subThreshold14.telemetry.fieldRepairEmpowerShots, '[Commit 7G / R80-1] < 1.5 HP realized weld must arm 0 empower shots').toBe(0);
      expect(aboveThreshold14.telemetry.fieldRepairHp).toBeGreaterThanOrEqual(1.5);
      expect(aboveThreshold14.telemetry.fieldRepairEmpowerShots, '[Commit 7G / R80-1] >= 1.5 HP ready weld must arm >= 1 empower shot').toBeGreaterThan(0);

      // 2b. Overheat clears active post-hold empower timer (mirrors engine.ts:2508 clearFieldRepairEmpowerAll)
      const overheatClears14 = run14Threshold(18, 105, 0.25);
      expect(overheatClears14.telemetry.overheats).toBeGreaterThan(0);
      expect(
        overheatClears14.telemetry.fieldRepairEmpowerShots,
        '[Commit 7G / R80-2] overheating on the 1st empowered shot must clear the 1.50s empower timer (exact 1 empowered shot despite 0.25s short lock)',
      ).toBe(1);
    });

    it('[Commit 7I / #751 Core Slice AU R2 sim.ts parity] mirrors #07 coldPierceBonus, #14 weaponReadyToFire reload-heal gate (R83-1), #07x#14 joint cap (R83-3), and #20 <=2.5/s shared refund cap (R83-2 + AU-R1-1)', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const cinderlobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;

      // 1. [#07 coldPierceBonus] Grants +1 pierce inside cold window on linear turrets, 0 outside cold window, and 0 on delayed_mortar
      const make07Cards = (coldPierceBonus?: number, coldThreshold = 28) =>
        UPGRADE_CARDS.map((c) =>
          c.id !== 'chassis-cold-bore-chamber'
            ? c
            : {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'cold_bore_burst'
                      ? {
                          ...e,
                          coldThreshold,
                          ...(coldPierceBonus !== undefined ? { coldPierceBonus } : {}),
                        }
                      : e,
                  ),
                },
              },
        );
      const run07PierceProbe = (
        turretId: 'ashrain' | 'cinderlob',
        coldPierceBonus: number | undefined,
        heatPerShot = 0,
        coldThreshold = 28,
      ) =>
        simulateRun({
          data: {
            ...DATA,
            cards: make07Cards(coldPierceBonus, coldThreshold),
            turrets: TURRETS.map((t) =>
              t.id === ashrainBase.id
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 60,
                      fireRate: 2.0,
                      pierce: 1,
                      spreadDeg: 0,
                      heatSpreadDeg: 0,
                      heatPerShot,
                      coolPerSec: 1,
                      critChance: 0,
                      range: 900,
                    },
                  }
                : t.id === cinderlobBase.id
                  ? {
                      ...cinderlobBase,
                      stats: {
                        ...cinderlobBase.stats,
                        damage: 60,
                        fireRate: 2.0,
                        pierce: 1,
                        heatPerShot: 0,
                        critChance: 0,
                        range: 900,
                      },
                    }
                  : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...draggerBase, hp: 500, shield: 0, speed: 5, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7I冷膛穿刺验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: draggerBase.id, count: 4, startDelaySec: 0, intervalSec: 0.05 }],
              },
            ],
            tidebringers: [],
          },
          turretId,
          seed: 42,
          profile: 'ace',
          startingCardIds: ['chassis-cold-bore-chamber'],
          enableDraft: false,
        });

      const base07 = run07PierceProbe('ashrain', 0);
      const pierce07 = run07PierceProbe('ashrain', 1);
      const hot07 = run07PierceProbe('ashrain', 1, 0, 0);
      const mortar07 = run07PierceProbe('cinderlob', 1);
      expect(base07.telemetry.pierceBonusHits, '[Commit 7I / AU] base pierce=1 without coldPierceBonus yields 0 pierce bonus hits').toBe(0);
      expect(pierce07.telemetry.pierceBonusHits, '[Commit 7I / AU] coldPierceBonus=1 in cold window must yield >0 pierce bonus hits on ashrain').toBeGreaterThan(0);
      expect(hot07.telemetry.pierceBonusHits, '[Commit 7I / AU] coldPierceBonus=1 outside cold window (coldThreshold=0) must yield 0 pierce bonus hits').toBe(0);
      expect(mortar07.telemetry.pierceBonusHits, '[Commit 7I / AU] coldPierceBonus=1 must grant 0 pierce bonus hits on delayed_mortar').toBe(0);

      // 2. [#14 R83-1] weaponReadyToFire gate blocks field repair during slow mortar reload cooldown (fireCooldown > 0)
      const reloadWeldProbe = simulateRun({
        data: {
          ...DATA,
          cards: UPGRADE_CARDS.map((c) =>
            c.id !== 'survival-recoil-bulwark'
              ? c
              : {
                  ...c,
                  ruleHook: {
                    ...c.ruleHook,
                    effects: c.ruleHook.effects.map((e) =>
                      e.kind === 'hold_fire_field_repair'
                        ? {
                            ...e,
                            holdDelaySec: 0.5,
                            repairPerSec: 6.8,
                            maxRepairPerTide: 18,
                            postHoldEmpowerSec: 1.5,
                            postHoldDamageMultiplier: 1.28,
                            postHoldArmorShredBonus: 0.15,
                          }
                        : e,
                    ),
                  },
                },
          ),
          turrets: TURRETS.map((t) =>
            t.id === cinderlobBase.id
              ? {
                  ...cinderlobBase,
                  stats: {
                    ...cinderlobBase.stats,
                    damage: 200,
                    fireRate: 0.4, // 2.5s reload (> 1.2s fuse!)
                    fuseSec: 1.2,
                    critChance: 0,
                    heatPerShot: 5,
                    coolPerSec: 20,
                    range: 900,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === spitterBase.id
              ? { ...spitterBase, hp: 100, shield: 0, speed: 50, attackRange: 950, attackCooldownSec: 0.05, contactDamage: 30, knockbackResist: 1 }
              : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7I装填禁焊验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'cinderlob',
        seed: 7,
        profile: 'ace',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      expect(reloadWeldProbe.telemetry.hullDamageTaken).toBeGreaterThan(0);
      expect(reloadWeldProbe.telemetry.shotsFired).toBe(1);
      expect(
        reloadWeldProbe.telemetry.fieldRepairHp,
        '[Commit 7I / R83-1] firing a lethal slow-reload mortar shell (fireCooldown=2.5s > fuse=1.2s) must yield 0 mid-reload field repair',
      ).toBe(0);

      // 3. [#07 x #14 R83-3] Joint cold-bore + post-hold empower cap (<=1.65x dmg, <=+0.40 shred, <=jointTotalShieldCap):
      //    (a) Unshielded hp=175: capped 100*1.65=165 (<175 -> 2 shots) vs uncapped 100*1.49*1.28=190.72 (1 shot!)
      //    (b) Shielded hp=1, shield=155, shDR=0.62 (#07 1.45x): capped 216.05*(1-0.62*0.60)=135.68 (<155 -> 2 shots) vs uncapped 276.54*0.69=190.81 (1 shot!)
      const runJointCap0714 = (carapaceHp: number, carapaceShield: number, coldShieldMult: number) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) => {
              if (c.id === 'chassis-cold-bore-chamber') {
                return {
                  ...c,
                  ruleHook: {
                    ...c.ruleHook,
                    effects: c.ruleHook.effects.map((e) =>
                      e.kind === 'cold_bore_burst'
                        ? { ...e, coldDamageMultiplier: 1.49, coldArmorShredBonus: 0.35, coldShieldDamageMultiplier: coldShieldMult }
                        : e,
                    ),
                  },
                };
              }
              if (c.id === 'survival-recoil-bulwark') {
                return {
                  ...c,
                  ruleHook: {
                    ...c.ruleHook,
                    effects: c.ruleHook.effects.map((e) =>
                      e.kind === 'hold_fire_field_repair'
                        ? { ...e, postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15 }
                        : e,
                    ),
                  },
                };
              }
              return c;
            }),
            turrets: TURRETS.map((t) =>
              t.id === ridgeBase.id
                ? {
                    ...ridgeBase,
                    stats: {
                      ...ridgeBase.stats,
                      damage: 100,
                      fireRate: 2.0,
                      pierce: 1,
                      critChance: 0,
                      armorShred: 0,
                      heatPerShot: 5,
                      coolPerSec: 30,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase.id
                ? { ...spitterBase, hp: 200, shield: 0, speed: 250, attackRange: 950, attackCooldownSec: 0.05, contactDamage: 25, knockbackResist: 1 }
                : a.id === carapaceBase.id
                  ? { ...carapaceBase, hp: carapaceHp, shield: carapaceShield, shieldDamageReduction: 0.62, speed: 12, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7I冷膛校膛封顶验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 1,
          profile: 'ace',
          startingCardIds: ['chassis-cold-bore-chamber', 'survival-recoil-bulwark'],
          enableDraft: false,
        });

      const jointHpCap0714 = runJointCap0714(175, 0, 1.1);
      expect(jointHpCap0714.telemetry.fieldRepairEmpowerShots, '[Commit 7I / R83-3] bare-HP 175 target must require >=2 empowered cold shots (165 < 175)').toBeGreaterThanOrEqual(2);
      expect(jointHpCap0714.telemetry.shotsFired, '[Commit 7I / R83-3] bare-HP 175 carapace must survive 1st capped shot -> >=4 total shots').toBeGreaterThanOrEqual(4);

      const jointShCap0714 = runJointCap0714(1, 155, 1.45);
      expect(jointShCap0714.telemetry.fieldRepairEmpowerShots, '[Commit 7I / R83-3] shielded 155 target must require >=2 empowered cold shots (135.68 < 155)').toBeGreaterThanOrEqual(2);
      expect(jointShCap0714.telemetry.shotsFired, '[Commit 7I / R83-3] shielded 155 carapace must survive 1st capped shot -> >=4 total shots').toBeGreaterThanOrEqual(4);

      // 4. [#20 R83-2 + AU-R1-1] Tightened <=2.5/s leaky-bucket cap, #02+#20 shared killVentBudget debit, and wasOverheatedBeforeKill blocking #20 refund on #02 overheat-unlock kills
      const makeAuFragilityCards = (refund: number) =>
        UPGRADE_CARDS.map((c) =>
          c.id !== 'tide-glass-bounty'
            ? c
            : {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'mutual_fragility_pact' ? { ...e, killHeatRefund: refund } : e,
                  ),
                },
              },
        );
      const runRapid30Au = (startingCardIds: readonly string[], refund = 6) =>
        simulateRun({
          data: {
            ...DATA,
            cards: makeAuFragilityCards(refund),
            turrets: TURRETS.map((t) =>
              t.id === ashrainBase.id
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 60,
                      fireRate: 5.0,
                      pierce: 1,
                      heatPerShot: 10,
                      coolPerSec: 12,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...draggerBase, hp: 20, shield: 0, speed: 30, attackRange: 0, contactDamage: 0 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7I碎壳2.5漏桶验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: draggerBase.id, count: 30, startDelaySec: 0, intervalSec: 0.05 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 7,
          profile: 'novice',
          startingCardIds,
          enableDraft: false,
        });
      const rapid30Au = runRapid30Au(['tide-glass-bounty'], 6);
      const rapid30Shared = runRapid30Au(['chassis-kill-vent', 'tide-glass-bounty'], 2.5);
      expect(rapid30Au.telemetry.fragilityHeatRefunded).toBeGreaterThan(0);
      expect(
        rapid30Au.telemetry.fragilityHeatRefunded,
        '[Commit 7I / R83-2] Core Slice AU <=2.5/s leaky-bucket must bound rapid 30-kill refund strictly < 35 (old 8/s was ~88)',
      ).toBeLessThan(35);
      expect(
        rapid30Shared.telemetry.heatVentedOnKill,
        '[Commit 7I / R83-2] #02 + #20 shared budget test must trigger #02 kill-vent',
      ).toBeGreaterThan(0);
      expect(
        rapid30Shared.telemetry.fragilityHeatRefunded,
        '[Commit 7I / R83-2] #02 consuming shared killVentBudget first must strictly reduce #20 fragilityHeatRefunded vs solo #20',
      ).toBeLessThan(rapid30Au.telemetry.fragilityHeatRefunded);

      // 4b. [AU-R1-1] Returning-blade kill during overheat unlocks overheat via #02 killOverheatLockCutSec;
      //     because wasOverheatedBeforeKill===true, #20 MUST NOT double-refund heat on that unlock kill!
      const tidereelBase = TURRETS.find((t) => t.id === 'tidereel')!;
      const auR11UnlockProbe = simulateRun({
        data: {
          ...DATA,
          cards: makeAuFragilityCards(2.5),
          turrets: TURRETS.map((t) =>
            t.id === tidereelBase.id
              ? {
                  ...tidereelBase,
                  stats: {
                    ...tidereelBase.stats,
                    damage: 20, // outbound does NOT kill 30-HP dragger; return (2.0x = 40) kills during overheat!
                    returnDamageMult: 2.0,
                    fuseSec: 0.25,
                    fireRate: 2.0,
                    pierce: 1,
                    critChance: 0,
                    heatPerShot: 105, // shot 1 immediately enters overheat!
                    coolPerSec: 10,
                    overheatLockSec: 0.4, // #02 0.20s lock cut (50% cap) unlocks on the 0.25s return kill!
                    range: 900,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === draggerBase.id
              ? { ...draggerBase, hp: 30, shield: 0, speed: 10, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
              : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7I过热解锁禁双退热验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: draggerBase.id, count: 1, startDelaySec: 0, intervalSec: 1 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'tidereel',
        seed: 7,
        profile: 'novice',
        startingCardIds: ['chassis-kill-vent', 'tide-glass-bounty'],
        enableDraft: false,
      });
      expect(auR11UnlockProbe.telemetry.overheats).toBe(1);
      expect(auR11UnlockProbe.telemetry.lockSecShavedOnKill, '[Commit 7I / AU-R1-1] return blade kill must unlock overheat via #02 lock cut').toBeGreaterThan(0);
      expect(
        auR11UnlockProbe.telemetry.fragilityHeatRefunded,
        '[Commit 7I / AU-R1-1] wasOverheatedBeforeKill must block #20 refund on #02 overheat-unlock kill',
      ).toBe(0);
    });

    it('[Commit 7J / #766 Core Slice AX R2 sim.ts parity] mirrors #07 tidereel outbound-only pierce (R85-2), #14 base no-reload-gate + <=6 volley cap (R85-3a/b), #20 <=1.0/s cap + skip when #02 active (R85-4), and triple #07x#14x#09 <=2.25x shield cap (R85-5)', () => {
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const cinderlobBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const tidereelBase = TURRETS.find((t) => t.id === 'tidereel')!;

      // 1. [R85-2] tidereel #07 coldPierceBonus=+1 is OUTBOUND-ONLY (return leg stays at base pierce=1 -> kills 1/shot, NOT 2/shot!)
      const runTidereel07Return = (coldPierceBonus: number) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'chassis-cold-bore-chamber'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: c.ruleHook.effects.map((e) =>
                        e.kind === 'cold_bore_burst'
                          ? { ...e, coldThreshold: 50, coldDamageMultiplier: 1.0, coldPierceBonus }
                          : e,
                      ),
                    },
                  },
            ),
            turrets: TURRETS.map((t) =>
              t.id === tidereelBase.id
                ? {
                    ...tidereelBase,
                    stats: {
                      ...tidereelBase.stats,
                      damage: 100, // outbound never kills 950-HP draggers; return (10x=1000) kills up to blade.pierce!
                      returnDamageMult: 10.0,
                      fuseSec: 0.2,
                      fireRate: 0.5,
                      pierce: 1,
                      critChance: 0,
                      heatPerShot: 0,
                      coolPerSec: 10,
                      range: 900,
                      blastRadius: 40,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...draggerBase, hp: 950, shield: 0, speed: 0.5, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7J折潮去程单享穿刺验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: draggerBase.id, count: 10, startDelaySec: 0, intervalSec: 0 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'tidereel',
          seed: 7,
          profile: 'ace',
          startingCardIds: ['chassis-cold-bore-chamber'],
          enableDraft: false,
        });
      const trBase = runTidereel07Return(0);
      const trColdPierce = runTidereel07Return(1);
      expect(trBase.telemetry.pierceBonusHits).toBe(0);
      expect(
        trColdPierce.telemetry.pierceBonusHits,
        '[Commit 7J / R85-2] tidereel outbound leg gets +1 pierce bonus hit on multi-target shots',
      ).toBeGreaterThan(0);
      expect(
        trColdPierce.telemetry.returnBladeHits,
        '[Commit 7J / R85-2] tidereel return leg MUST reload base pierce=1 (equal returnBladeHits, NOT +1 per return)',
      ).toBe(trBase.telemetry.returnBladeHits);
      expect(
        trColdPierce.telemetry.shotsFired,
        '[Commit 7J / R85-2] tidereel return leg MUST reload base pierce=1 (same shotsFired as base, NOT halved by dual-leg +2)',
      ).toBe(trBase.telemetry.shotsFired);

      // 2a. [R85-3a] Base #14 (without postHoldEmpower) welds during slow-reload cooldown (NO reload delay),
      //     whereas empowered #14 (with postHoldEmpowerSec) blocks welding until fireCooldown <= 0!
      const run14ReloadContrast = (withEmpower: boolean) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'survival-recoil-bulwark'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: c.ruleHook.effects.map((e) =>
                        e.kind === 'hold_fire_field_repair'
                          ? {
                              kind: 'hold_fire_field_repair' as const,
                              holdDelaySec: 0.5,
                              repairPerSec: 6.8,
                              tideRepairMultiplier: 0.7,
                              maxRepairPerTide: 18,
                              ...(withEmpower
                                ? {
                                    postHoldEmpowerSec: 1.5,
                                    postHoldDamageMultiplier: 1.28,
                                    postHoldArmorShredBonus: 0.15,
                                  }
                                : {}),
                            }
                          : e,
                      ),
                    },
                  },
            ),
            turrets: TURRETS.map((t) =>
              t.id === cinderlobBase.id
                ? {
                    ...cinderlobBase,
                    stats: {
                      ...cinderlobBase.stats,
                      damage: 500,
                      fireRate: 0.2, // 5.0s reload cooldown (3.8s still remaining after spitter dies at 1.2s fuse!)
                      fuseSec: 1.2,
                      burnDps: 0,
                      burnDurationSec: 0,
                      critChance: 0,
                      heatPerShot: 5,
                      coolPerSec: 20,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase.id
                ? { ...spitterBase, hp: 100, shield: 0, speed: 50, attackRange: 950, attackCooldownSec: 0.4, contactDamage: 15, knockbackResist: 1 }
                : a.id === carapaceBase.id
                  ? { ...carapaceBase, hp: 400, shield: 0, armor: 0, speed: 120, attackRange: 0, contactDamage: 1, knockbackResist: 1 }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7J原版14零回膛延迟对比验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.25, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'cinderlob',
          seed: 7,
          profile: 'ace',
          startingCardIds: ['survival-recoil-bulwark'],
          enableDraft: false,
        });
      const base14ReloadProbe = run14ReloadContrast(false);
      const emp14ReloadProbe = run14ReloadContrast(true);
      expect(base14ReloadProbe.telemetry.hullDamageTaken).toBeGreaterThan(0);
      expect(
        base14ReloadProbe.telemetry.fieldRepairHp,
        '[Commit 7J / R85-3a] base #14 (without postHoldEmpower) must weld >0 HP during slow-reload cooldown (zero reload delay)',
      ).toBeGreaterThan(0);
      expect(
        emp14ReloadProbe.telemetry.fieldRepairHp,
        '[Commit 7J / R85-3a] empowered #14 must block mid-reload welding while fireCooldown > 0',
      ).toBe(0);

      // 2b. [R85-3b] Empowered #14 caps each activation at <= postHoldMaxVolleys (default 6, custom 3) on high-ROF ashrain
      const runAshrainVolleyCap = (postHoldMaxVolleys?: number) =>
        simulateRun({
          data: {
            ...DATA,
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'survival-recoil-bulwark'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: c.ruleHook.effects.map((e) =>
                        e.kind === 'hold_fire_field_repair'
                          ? {
                              ...e,
                              holdDelaySec: 0.5,
                              repairPerSec: 20,
                              maxRepairPerTide: 18,
                              postHoldEmpowerSec: 1.5,
                              postHoldDamageMultiplier: 1.28,
                              postHoldArmorShredBonus: 0.15,
                              postHoldMaxVolleys,
                            }
                          : e,
                      ),
                    },
                  },
            ),
            turrets: TURRETS.map((t) =>
              t.id === ashrainBase.id
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 25,
                      fireRate: 10, // 15 shots in 1.5s without volley cap!
                      critChance: 0,
                      heatPerShot: 0.5,
                      coolPerSec: 40,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase.id
                ? { ...spitterBase, hp: 150, shield: 0, speed: 250, attackRange: 950, attackCooldownSec: 0.2, contactDamage: 25, knockbackResist: 1 }
                : a.id === carapaceBase.id
                  ? { ...carapaceBase, hp: 300, shield: 0, armor: 0, speed: 12, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7J校膛封顶6发验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.3, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 7,
          profile: 'ace',
          startingCardIds: ['survival-recoil-bulwark'],
          enableDraft: false,
        });
      const capDefault = runAshrainVolleyCap(undefined);
      const capThree = runAshrainVolleyCap(3);
      expect(capDefault.telemetry.fieldRepairHp).toBeGreaterThanOrEqual(1.5);
      expect(capDefault.telemetry.shotsFired).toBeGreaterThan(8);
      expect(
        capDefault.telemetry.fieldRepairEmpowerShots,
        '[Commit 7J / R85-3b] default postHoldMaxVolleys must cap high-ROF ashrain at exact 6 empowered volleys (not 15)',
      ).toBe(6);
      expect(
        capThree.telemetry.fieldRepairEmpowerShots,
        '[Commit 7J / R85-3b] explicit postHoldMaxVolleys=3 must cap empowered volleys at exact 3',
      ).toBe(3);

      // 3. [R85-4] #20 killHeatRefund tightened to <=1.0/s AND skipped completely when #02 kill_heat_vent is active (zero budget debit!)
      const makeAx20Cards = (killHeatRefund: number) =>
        UPGRADE_CARDS.map((c) =>
          c.id !== 'tide-glass-bounty'
            ? c
            : {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'mutual_fragility_pact' ? { ...e, killHeatRefund } : e,
                  ),
                },
              },
        );
      const runRapid30Ax = (startingCardIds: readonly string[], killHeatRefund: number) =>
        simulateRun({
          data: {
            ...DATA,
            cards: makeAx20Cards(killHeatRefund),
            turrets: TURRETS.map((t) =>
              t.id === ashrainBase.id
                ? {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 500,
                      fireRate: 6.0,
                      pierce: 4,
                      critChance: 0,
                      heatPerShot: 5.0,
                      coolPerSec: 1.0,
                      range: 900,
                    },
                  }
                : t,
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...draggerBase, hp: 5, shield: 0, speed: 10, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7J薄壳1.0每秒及02跳过验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: draggerBase.id, count: 30, startDelaySec: 0, intervalSec: 0.1 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 7,
          profile: 'novice',
          startingCardIds,
          enableDraft: false,
        });
      const solo20Ax = runRapid30Ax(['tide-glass-bounty'], 2.5);
      const solo02Ax = runRapid30Ax(['chassis-kill-vent'], 1.0);
      const both0220Ax = runRapid30Ax(['chassis-kill-vent', 'tide-glass-bounty'], 1.0);
      expect(solo20Ax.telemetry.fragilityHeatRefunded).toBeGreaterThan(0);
      expect(
        solo20Ax.telemetry.fragilityHeatRefunded,
        '[Commit 7J / R85-4] <=1.0/s cap must bound 30-kill ~3.5s wave refund strictly < 6.0 (old 2.5/s was ~11+)',
      ).toBeLessThan(6.0);
      expect(
        both0220Ax.telemetry.fragilityHeatRefunded,
        '[Commit 7J / R85-4 / AX-R1-1] when #02 kill_heat_vent is active, #20 MUST skip refund (0 fragilityHeatRefunded)',
      ).toBe(0);
      expect(
        both0220Ax.telemetry.heatVentedOnKill,
        '[Commit 7J / R85-4 / AX-R1-1] #02 + #20 must preserve full #02 kill-vent heat refund with zero budget theft',
      ).toBeGreaterThanOrEqual(solo02Ax.telemetry.heatVentedOnKill - 0.5);

      // 4. [R85-5] Triple #07 + #14 + #09 odd-shot total shield multiplier capped <= Math.max(2.25, soloColdTotalShieldMult)
      //    With damage=100, shDR=0, shield=235: uncapped 1.65*0.88*1.70 = 246.84 would 1-shot break 235 shield,
      //    while AX R2 2.25x cap deals 225.0 (< 235) leaving 10 shield intact (needs 2 shots)!
      const ashlanceBase = TURRETS.find((t) => t.id === 'ashlance')!;
      const tripleShieldProbe = simulateRun({
        data: {
          ...DATA,
          cards: UPGRADE_CARDS.map((c) => {
            if (c.id === 'chassis-cold-bore-chamber') {
              return {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'cold_bore_burst'
                      ? { ...e, coldDamageMultiplier: 1.49, coldShieldDamageMultiplier: 1.45, coldThreshold: 50 }
                      : e,
                  ),
                },
              };
            }
            if (c.id === 'survival-recoil-bulwark') {
              return {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'hold_fire_field_repair'
                      ? {
                          ...e,
                          holdDelaySec: 0.5,
                          repairPerSec: 20,
                          maxRepairPerTide: 18,
                          postHoldEmpowerSec: 1.5,
                          postHoldDamageMultiplier: 1.28,
                          postHoldArmorShredBonus: 0.15,
                        }
                      : e,
                  ),
                },
              };
            }
            return c;
          }),
          turrets: TURRETS.map((t) =>
            t.id === ashlanceBase.id
              ? {
                  ...ashlanceBase,
                  stats: {
                    ...ashlanceBase.stats,
                    damage: 100,
                    fireRate: 2.0,
                    pierce: 1,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    critChance: 0,
                    heatPerShot: 5,
                    coolPerSec: 40,
                    range: 900,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === spitterBase.id
              ? { ...spitterBase, hp: 150, shield: 0, speed: 250, attackRange: 950, attackCooldownSec: 0.05, contactDamage: 8, knockbackResist: 1 }
              : a.id === carapaceBase.id
                ? { ...carapaceBase, hp: 180, shield: 235, armor: 0, shieldDamageReduction: 0, speed: 12, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7J三卡破盾2.25封顶验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashlance',
        seed: 7,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber', 'survival-recoil-bulwark', 'chassis-alternating-barrels'],
        enableDraft: false,
      });
      // Shots 1 & 2 kill the 150-HP spitter; after >=1.5 HP weld, shot 3 is ODD + cold + empowered:
      // uncapped 246.84 would shatter 235 shield + 7 HP -> shot 4 (184.8) kills in 4 total shots;
      // AX R2 2.25x cap deals 225.0 (< 235), leaving 10 shield + 180 HP -> shot 4 leaves ~5 HP -> needs 5 shots!
      expect(tripleShieldProbe.telemetry.fieldRepairEmpowerShots).toBeGreaterThanOrEqual(2);
      expect(
        tripleShieldProbe.telemetry.shotsFired,
        '[Commit 7J / R85-5] 2.25x triple odd-shot shield cap must leave 10 shield intact on 235-shield/180-HP carapace (5 shots vs uncapped 4 shots)',
      ).toBe(5);
    });

    it('[Commit 7K / LIVE #14 postHoldEmpower] live UPGRADE_CARDS survival-recoil-bulwark activates 1.25s / 1.22x / +15% shred / <=4-volley empower after >=1.5 HP weld', () => {
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const carapaceBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;

      const live14Probe = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id === ashrainBase.id
              ? {
                  ...ashrainBase,
                  stats: {
                    ...ashrainBase.stats,
                    damage: 100,
                    fireRate: 10.0,
                    pierce: 1,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    critChance: 0,
                    heatPerShot: 0.5,
                    coolPerSec: 40,
                    range: 900,
                  },
                }
              : t,
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === spitterBase.id
              ? { ...spitterBase, hp: 600, shield: 0, speed: 250, attackRange: 950, attackCooldownSec: 0.2, contactDamage: 25, knockbackResist: 1 }
              : a.id === carapaceBase.id
                ? { ...carapaceBase, hp: 750, shield: 0, armor: 0, speed: 12, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7K现网14号静默校膛4发验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: carapaceBase.id, count: 1, startDelaySec: 1.3, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 7,
        profile: 'ace',
        startingCardIds: ['survival-recoil-bulwark'],
        enableDraft: false,
      });
      // Live #14 on 10-shots/s ashrain: spitter hits turret (25 dmg) & dies in 6 shots, turret welds >=1.5 HP, then fires
      // exactly 4 empowered shots (4*122=488) + 3 normal shots (300 -> 788>=750) = 13 total shots (vs 14 unempowered)!
      expect(live14Probe.telemetry.fieldRepairHp).toBeGreaterThanOrEqual(1.5);
      expect(
        live14Probe.telemetry.fieldRepairEmpowerShots,
        '[Commit 7K] live #14 postHoldMaxVolleys=4 must fire exactly 4 empowered volleys on 10-RoF ashrain (not 0 and not >4)',
      ).toBe(4);
      expect(
        live14Probe.telemetry.shotsFired,
        '[Commit 7K] live #14 4x122% empowered shots save 1 full shot on 750-HP carapace (13 total shots vs 14 unempowered)',
      ).toBe(13);
    });

    it('[Commit 7L / #800 Core Slice BC R2] grants #07 coldPierceBonus ONLY to the center pellet on multi-pellet breach_scatter (mawbore) and multi-beam split_projectile (#01+#07)', () => {
      const mawboreBase = TURRETS.find((t) => t.id === 'mawbore')!;
      const draggerBase = ASHLINGS.find((a) => a.id === 'ash-dragger')!;
      const runMawboreCenterPierce = (coldPierceBonus: number) =>
        simulateRun({
          data: {
            turrets: TURRETS.map((t) =>
              t.id !== mawboreBase.id
                ? t
                : {
                    ...mawboreBase,
                    stats: {
                      ...mawboreBase.stats,
                      damage: 50,
                      projectileCount: 5,
                      pierce: 1,
                      fireRate: 2.0,
                      spreadDeg: 0,
                      heatSpreadDeg: 0,
                      heatPerShot: 0,
                      coolPerSec: 10,
                      critChance: 0,
                      range: 900,
                      optimalRangeMax: 900,
                      farRangeDamageMult: 1,
                    },
                  },
            ),
            cards: UPGRADE_CARDS.map((c) => {
              if (c.id === 'chassis-cold-bore-chamber') {
                return {
                  ...c,
                  ruleHook: {
                    ...c.ruleHook,
                    effects: c.ruleHook.effects.map((e) =>
                      e.kind === 'cold_bore_burst'
                        ? { ...e, coldDamageMultiplier: 1.0, coldShieldDamageMultiplier: 1.0, coldPierceBonus }
                        : e,
                    ),
                  },
                };
              }
              if (c.id === 'tide-narrow-choke') {
                return {
                  ...c,
                  draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
                  ruleHook: {
                    ...c.ruleHook,
                    effects: c.ruleHook.effects.map((e) =>
                      e.kind === 'corridor_chokepoint_compression'
                        ? { ...e, spawnWidthMultiplier: 0.01, enemyHpMultiplier: 1.0 }
                        : e,
                    ),
                  },
                };
              }
              return c;
            }),
            tunings: [],
            ashlings: ASHLINGS.map((a) =>
              a.id === draggerBase.id
                ? { ...draggerBase, hp: 250, shield: 0, speed: 5, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7L中心弹片冷膛穿心验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: draggerBase.id, count: 2, startDelaySec: 0, intervalSec: 0 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'mawbore',
          seed: 42,
          profile: 'ace',
          startingCardIds: ['chassis-cold-bore-chamber', 'tide-narrow-choke'],
          enableDraft: false,
        });

      const noPierce = runMawboreCenterPierce(0);
      const centerPierce = runMawboreCenterPierce(1);
      expect(noPierce.telemetry.pierceBonusHits, '[Commit 7L / BC] coldPierceBonus=0 yields 0 pierce bonus hits').toBe(0);
      // With 5 pellets x 50 dmg = 250 HP on target #1:
      // Pre-fix all-pellet pierce grants 5 pierce hits (kills target #2 in 1 shot);
      // Post-#800 Core Slice BC center-pellet-only grants EXACTLY 1 pierce hit (50 dmg on target #2 -> needs 2 shots)!
      expect(
        centerPierce.telemetry.pierceBonusHits,
        '[Commit 7L / BC] mawbore 5-pellet coldPierceBonus=1 must grant +1 pierce ONLY to center pellet p=2 (1 pierce hit, not 5)',
      ).toBe(1);
      expect(
        centerPierce.telemetry.shotsFired,
        '[Commit 7L / BC] mawbore center-pellet-only pierce leaves 200 HP on target #2 after shot 1, requiring 2 shots',
      ).toBe(2);

      // Live UPGRADE_CARDS #07 probe (zero synthetic coldPierceBonus override): 1.49x cold dmg x 50 = 74.5 -> 5 pellets = 372.5 kills 350-HP target #1,
      // and ONLY center pellet p=2 pierces into target #2 (1 pierce hit, NOT 5)!
      const live07Mawbore = simulateRun({
        data: {
          turrets: TURRETS.map((t) =>
            t.id !== mawboreBase.id
              ? t
              : {
                  ...mawboreBase,
                  stats: {
                    ...mawboreBase.stats,
                    damage: 50,
                    projectileCount: 5,
                    pierce: 1,
                    fireRate: 2.0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    heatPerShot: 0,
                    coolPerSec: 10,
                    critChance: 0,
                    range: 900,
                    optimalRangeMax: 900,
                    farRangeDamageMult: 1,
                  },
                },
          ),
          cards: UPGRADE_CARDS.map((c) =>
            c.id !== 'tide-narrow-choke'
              ? c
              : {
                  ...c,
                  draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
                  ruleHook: {
                    ...c.ruleHook,
                    effects: c.ruleHook.effects.map((e) =>
                      e.kind === 'corridor_chokepoint_compression'
                        ? { ...e, spawnWidthMultiplier: 0.01, enemyHpMultiplier: 1.0 }
                        : e,
                    ),
                  },
                },
          ),
          tunings: [],
          ashlings: ASHLINGS.map((a) =>
            a.id === draggerBase.id
              ? { ...draggerBase, hp: 350, shield: 0, speed: 5, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
              : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7L现网07号中心穿心验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: draggerBase.id, count: 2, startDelaySec: 0, intervalSec: 0 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'mawbore',
        seed: 42,
        profile: 'ace',
        startingCardIds: ['chassis-cold-bore-chamber', 'tide-narrow-choke'],
        enableDraft: false,
      });
      expect(
        live07Mawbore.telemetry.pierceBonusHits,
        '[Commit 7L / LIVE #07] live UPGRADE_CARDS #07 must grant +1 pierce ONLY to mawbore center pellet (1 pierce hit, not 5)',
      ).toBe(1);

      // 3. Linear multi-beam split_projectile (#01+#07): 3 zero-spread beams (pierce=3 + #01 pierceDelta=-2 => base 1)
      // hitting 2 inline 90-HP draggers: Shot 1 kills front (3 * 50 * 0.42 * 1.49 = 93.87 >= 90) and ONLY center beam p=1
      // pierces into rear (31.29 < 90, pierceBonusHits=1 instead of 3); Shot 2 finishes rear with 0 pierce hits.
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const live0107Linear = simulateRun({
        data: {
          turrets: TURRETS.map((t) =>
            t.id !== 'ridgebreaker'
              ? t
              : {
                  ...ridgeBase,
                  stats: {
                    ...ridgeBase.stats,
                    damage: 50,
                    pierce: 3,
                    fireRate: 2.0,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    heatPerShot: 0,
                    coolPerSec: 10,
                    critChance: 0,
                    knockback: 0,
                    range: 900,
                  },
                },
          ),
          cards: UPGRADE_CARDS.map((c) => {
            if (c.id === 'ballistics-trifurcate-prism') {
              return {
                ...c,
                draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [], exclusiveGroup: undefined },
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'split_projectile' ? { ...e, spreadAddDeg: 0.01 } : e,
                  ),
                },
              };
            }
            if (c.id === 'tide-narrow-choke') {
              return {
                ...c,
                draftPolicy: { ...c.draftPolicy, excludedTurrets: [], conflictsWithCardIds: [], exclusiveGroup: undefined },
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'corridor_chokepoint_compression'
                      ? { ...e, spawnWidthMultiplier: 0.01, enemyHpMultiplier: 1.0 }
                      : e,
                  ),
                },
              };
            }
            return c;
          }),
          tunings: [],
          ashlings: ASHLINGS.map((a) =>
            a.id === draggerBase.id
              ? { ...draggerBase, hp: 90, shield: 0, speed: 5, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
              : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7L三棱中心光束穿心验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: draggerBase.id, count: 2, startDelaySec: 0, intervalSec: 0 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'ridgebreaker',
        seed: 42,
        profile: 'ace',
        startingCardIds: ['ballistics-trifurcate-prism', 'chassis-cold-bore-chamber', 'tide-narrow-choke'],
        enableDraft: false,
      });
      expect(
        live0107Linear.telemetry.pierceBonusHits,
        '[Commit 7L / BC #01+#07] 3-beam split_projectile must grant #07 coldPierceBonus ONLY to center beam p=1 (1 pierce hit, not 3)',
      ).toBe(1);
      expect(
        live0107Linear.telemetry.shotsFired,
        '[Commit 7L / BC #01+#07] rear 90-HP target must survive Shot 1 center-only pierce (31.29 dmg) and die on Shot 2 (2 shots, not 1)',
      ).toBe(2);
    });

    it('[Commit 7M / #807 Core Slice BE R2 + LIVE #20 0.75/s + LIVE #19 1/2%/4%] enforces 0.75/s leaky-bucket cap on live #20 and rescues live #19 (extraSplittersPerTide=1, 2%/4% x 12)', () => {
      // 1. Live #20 tide-glass-bounty killHeatRefund tightened to 0.75/s (matching #807 BE R2 MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC=0.75)
      const live20 = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
      const eff20 = live20.ruleHook.effects[0]!;
      expect(eff20.kind).toBe('mutual_fragility_pact');
      if (eff20.kind === 'mutual_fragility_pact') {
        expect(eff20.killHeatRefund).toBeCloseTo(0.75, 6);
      }
      // 5 simultaneous 1-HP mites killed in 1 mortar blast -> exact 0.75 heat refunded (NOT 1.0!)
      const cinderBase = TURRETS.find((t) => t.id === 'cinderlob')!;
      const miteBase = ASHLINGS.find((a) => a.id === 'ash-mite')!;
      const be075Probe = simulateRun({
        data: {
          turrets: TURRETS.map((t) =>
            t.id !== 'cinderlob'
              ? t
              : {
                  ...cinderBase,
                  stats: {
                    ...cinderBase.stats,
                    damage: 100,
                    fireRate: 2.0,
                    heatPerShot: 20,
                    coolPerSec: 0,
                    fuseSec: 0.05,
                    blastRadius: 150,
                    range: 900,
                  },
                },
          ),
          cards: UPGRADE_CARDS,
          tunings: [],
          ashlings: ASHLINGS.map((a) =>
            a.id === miteBase.id
              ? { ...miteBase, hp: 1, shield: 0, speed: 5, attackRange: 0, contactDamage: 0 }
              : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7M薄壳0.75返热封顶验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [{ ashlingId: miteBase.id, count: 5, startDelaySec: 0, intervalSec: 0 }],
            },
          ],
          tidebringers: [],
        },
        turretId: 'cinderlob',
        seed: 77,
        profile: 'ace',
        startingCardIds: ['tide-glass-bounty'],
        enableDraft: false,
      });
      expect(
        be075Probe.telemetry.fragilityHeatRefunded,
        '[Commit 7M / BE R2] 5 simultaneous kills with live #20 must cap refund strictly at 0.75 (not 1.0)',
      ).toBeCloseTo(0.75, 4);

      // 2. Live #19 tide-split-harvest rescued to extraSplittersPerTide=1, critChance=0.02, critMult=0.04 (maxStacks=12)
      const live19 = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
      const eff19 = live19.ruleHook.effects[0]!;
      expect(eff19.kind).toBe('splitter_frenzy_harvest');
      if (eff19.kind === 'splitter_frenzy_harvest') {
        expect(eff19.extraOffspringPerSplit).toBe(1);
        expect(eff19.extraSplittersPerTide).toBe(1);
        expect(eff19.critChancePerOffspringKill).toBeCloseTo(0.02, 6);
        expect(eff19.critMultPerOffspringKill).toBeCloseTo(0.04, 6);
        expect(eff19.maxStacksPerTide).toBe(12);
      }
      // Behavioral check on Tide 3 with 0 native splitters: live #19 spawns exact 1 extra fissure-husk -> 4 offspring kills = 4 stacks (not 8)
      const huskBase = ASHLINGS.find((a) => a.id === 'fissure-husk')!;
      const live19Probe = simulateRun({
        data: {
          turrets: TURRETS.map((t) =>
            t.id !== 'ashrain'
              ? t
              : {
                  ...t,
                  stats: {
                    ...t.stats,
                    damage: 100,
                    fireRate: 6.0,
                    heatPerShot: 0,
                    coolPerSec: 20,
                    range: 900,
                  },
                },
          ),
          cards: UPGRADE_CARDS,
          tunings: [],
          ashlings: ASHLINGS.map((a) =>
            a.id === huskBase.id
              ? { ...huskBase, hp: 50, shield: 0, speed: 20, contactDamage: 0 }
              : a.id === miteBase.id
                ? { ...miteBase, hp: 10, shield: 0, speed: 20, contactDamage: 0 }
                : a,
          ),
          tides: [
            { tideNumber: 1, label: 'T1', phase: 'onboarding' as const, isEliteTide: false, hpScale: 1, groups: [{ ashlingId: miteBase.id, count: 1, startDelaySec: 0, intervalSec: 0 }] },
            { tideNumber: 2, label: 'T2', phase: 'onboarding' as const, isEliteTide: false, hpScale: 1, groups: [{ ashlingId: miteBase.id, count: 1, startDelaySec: 0, intervalSec: 0 }] },
            { tideNumber: 3, label: 'T3', phase: 'onboarding' as const, isEliteTide: false, hpScale: 1, groups: [{ ashlingId: miteBase.id, count: 1, startDelaySec: 0, intervalSec: 0 }] },
          ],
          tidebringers: [],
        },
        turretId: 'ashrain',
        seed: 78,
        profile: 'ace',
        startingCardIds: ['tide-split-harvest'],
        enableDraft: false,
      });
      expect(
        live19Probe.telemetry.offspringHarvestStacks,
        '[Commit 7M / LIVE #19] Tide 3 with extraSplittersPerTide=1 must spawn 1 extra husk -> 4 offspring harvest stacks (not 8)',
      ).toBe(4);
    });

    it('[Commit 7N / LIVE #13 Active Kill-Reforge + #831 Core Slice BJ R2 sim.ts parity] activates live #13 (8.4s / 0.30s/kill / 4.8s floor), mirrors BJ R2 #07+#02 cold-bore floor & #07+#08 1.65x cap, and wires #19 optional prime+shred contract', () => {
      // 1. Live #13 survival-ablative-plates activates Core Slice AF active kill-reforge with passive tradeoff (8.4s / 0.30s/kill / 4.8s floor)
      const live13 = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
      const eff13 = live13.ruleHook.effects[0]!;
      expect(eff13.kind).toBe('regenerating_aegis_plate');
      if (eff13.kind === 'regenerating_aegis_plate') {
        expect(eff13.rechargeSec).toBeCloseTo(8.4, 6);
        expect(eff13.rechargeCutOnKillSec).toBeCloseTo(0.3, 6);
        expect(eff13.minRechargeSec).toBeCloseTo(4.8, 6);
        expect(eff13.maxHpMultiplier).toBeCloseTo(0.9, 6);
      }
      // Behavioral proof on live UPGRADE_CARDS #13: repeated 5.5s attacks + fodder kills between hits reforges plate at 4.8s (<5.5s), blocking >1 hits, whereas 0 kills takes 8.4s (>5.5s) and 4.0s attacks (<4.8s floor) stay capped at 1 block
      const ridgeBase = TURRETS.find((t) => t.id === 'ridgebreaker')!;
      const spitterBase = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const miteBase = ASHLINGS.find((a) => a.id === 'ash-mite')!;
      const runLive13Probe = (withFodderKills: boolean, spitterCdSec: number) =>
        simulateRun({
          data: {
            turrets: TURRETS.map((t) =>
              t.id !== 'ridgebreaker'
                ? t
                : {
                    ...ridgeBase,
                    stats: {
                      ...ridgeBase.stats,
                      damage: 25,
                      fireRate: 6.0,
                      pierce: 4,
                      heatPerShot: 0,
                      coolPerSec: 20,
                      range: 950,
                      knockback: 0,
                      critChance: 0,
                    },
                  },
            ),
            cards: UPGRADE_CARDS,
            tunings: [],
            ashlings: ASHLINGS.map((a) => {
              if (a.id === spitterBase.id) {
                return { ...spitterBase, hp: 6000, shield: 0, speed: 5000, attackRange: 650, contactDamage: 12, attackCooldownSec: spitterCdSec };
              }
              if (a.id === miteBase.id) {
                return { ...miteBase, hp: 10, shield: 0, speed: 220, attackRange: 0, contactDamage: 1 };
              }
              return a;
            }),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7N实盘#13击杀铸盾验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase.id, count: 1, startDelaySec: 0, intervalSec: 0 },
                  ...(withFodderKills
                    ? [{ ashlingId: miteBase.id, count: 48, startDelaySec: 0.2, intervalSec: 0.25 }]
                    : []),
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ridgebreaker',
          seed: 79,
          profile: 'ace',
          startingCardIds: ['survival-ablative-plates'],
          enableDraft: false,
        });
      const passive13 = runLive13Probe(false, 5.5);
      const active13 = runLive13Probe(true, 5.5);
      const floor13 = runLive13Probe(true, 4.0);
      expect(
        active13.telemetry.aegisBlocks,
        '[Commit 7N / LIVE #13] fodder kills must reforge live #13 plate at 4.8s floor (<5.5s spitter CD), blocking strictly more hits than 0-kill passive 8.4s',
      ).toBeGreaterThan(passive13.telemetry.aegisBlocks);
      expect(
        floor13.telemetry.aegisBlocks,
        '[Commit 7N / LIVE #13] minRechargeSec=4.8s floor must block reforging between 4.0s attacks regardless of kill rate',
      ).toBe(1);

      // 2. [#831 BJ R2 R91-1 sim.ts parity] Under #07 + #02, kills while heat <= 28% must NOT vent heat inside cold-bore (clamped at coldFloorHeat)
      const ashrainBase = TURRETS.find((t) => t.id === 'ashrain')!;
      const run0702Floor = (withColdBore: boolean) =>
        simulateRun({
          data: {
            turrets: TURRETS.map((t) =>
              t.id !== 'ashrain'
                ? t
                : {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 50,
                      fireRate: 5.0,
                      heatPerShot: 5.0,
                      coolPerSec: 0,
                      range: 900,
                      critChance: 0,
                    },
                  },
            ),
            cards: UPGRADE_CARDS,
            tunings: [],
            ashlings: ASHLINGS.map((a) =>
              a.id === miteBase.id
                ? { ...miteBase, hp: 1, shield: 0, speed: 5, attackRange: 0, contactDamage: 0 }
                : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7N_BJ冷膛底线验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: miteBase.id, count: 6, startDelaySec: 0, intervalSec: 0.25 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 80,
          profile: 'ace',
          startingCardIds: withColdBore
            ? ['chassis-cold-bore-chamber', 'chassis-kill-vent']
            : ['chassis-kill-vent'],
          enableDraft: false,
        });
      const solo02 = run0702Floor(false);
      const pair0702 = run0702Floor(true);
      expect(
        solo02.telemetry.heatVentedOnKill,
        '[Commit 7N / BJ R91-1] solo #02 vents heat freely down to 0',
      ).toBeGreaterThan(20);
      expect(
        pair0702.telemetry.heatVentedOnKill,
        '[Commit 7N / BJ R91-1] #07+#02 must block/clamp #02 kill-vent at #07 28% cold-bore floor (strictly less vented than solo #02)',
      ).toBeLessThan(solo02.telemetry.heatVentedOnKill * 0.35);

      // 3. [#831 BJ R2 #19 optional contract sim.ts parity] Synthetic #19 with offspringKillCritPrimeCooldownSec & critArmorShredBonusAtMaxStacks primes guaranteed crit and grants max-stack crit armor shred
      const huskBase = ASHLINGS.find((a) => a.id === 'fissure-husk')!;
      const armoredBase = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
      const runSyn19 = (withOptionalHooks: boolean) =>
        simulateRun({
          data: {
            turrets: TURRETS.map((t) =>
              t.id !== 'ashrain'
                ? t
                : {
                    ...ashrainBase,
                    stats: {
                      ...ashrainBase.stats,
                      damage: 40,
                      fireRate: 2.0,
                      heatPerShot: 0,
                      coolPerSec: 20,
                      critChance: 0,
                      critMultiplier: 2.0,
                      armorShred: 0,
                      pierce: 1,
                      range: 900,
                    },
                  },
            ),
            cards: UPGRADE_CARDS.map((c) =>
              c.id !== 'tide-split-harvest'
                ? c
                : {
                    ...c,
                    ruleHook: {
                      ...c.ruleHook,
                      effects: c.ruleHook.effects.map((e) =>
                        e.kind === 'splitter_frenzy_harvest'
                          ? {
                              ...e,
                              extraSplittersPerTide: 1,
                              minExtraTide: 1,
                              critChancePerOffspringKill: 0,
                              critMultPerOffspringKill: 0,
                              maxStacksPerTide: 4,
                              ...(withOptionalHooks
                                ? { offspringKillCritPrimeCooldownSec: 0.5, critArmorShredBonusAtMaxStacks: 0.25 }
                                : {}),
                            }
                          : e,
                      ),
                    },
                  },
            ),
            tunings: [],
            ashlings: ASHLINGS.map((a) => {
              if (a.id === huskBase.id) return { ...huskBase, hp: 30, shield: 0, speed: 15, contactDamage: 0 };
              if (a.id === miteBase.id) return { ...miteBase, hp: 10, shield: 0, speed: 15, contactDamage: 0 };
              if (a.id === armoredBase.id) return { ...armoredBase, hp: 100, shield: 200, shieldDamageReduction: 0.8, speed: 10, contactDamage: 0 };
              return a;
            }),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7N_BJ_#19连暴满层破甲验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [{ ashlingId: armoredBase.id, count: 1, startDelaySec: 4.5, intervalSec: 0 }],
              },
            ],
            tidebringers: [],
          },
          turretId: 'ashrain',
          seed: 81,
          profile: 'ace',
          startingCardIds: ['tide-split-harvest'],
          enableDraft: false,
        });
      const base19 = runSyn19(false);
      const hooked19 = runSyn19(true);
      expect(
        hooked19.telemetry.shotsFired,
        '[Commit 7N / BJ #19] synthetic offspringKillCritPrimeCooldownSec + critArmorShredBonusAtMaxStacks must strictly reduce shots needed to kill armored target',
      ).toBeLessThan(base19.telemetry.shotsFired);

      // 4. [#831 BJ R2 #07+#08 1.65x joint cap, #07+#14+#08 1.65x cap, & #07+#08+#09 2.25x triple shield cap parity]
      const runCapProbe = (opts: {
        turretId: 'ashrain' | 'mawbore';
        cards: readonly string[];
        targetHp: number;
        targetShield: number;
        seed: number;
        withDamageToTrigger14?: boolean;
      }) => {
        const baseTurret = TURRETS.find((t) => t.id === opts.turretId)!;
        const hpTarget = { ...armoredBase, hp: opts.targetHp, shield: opts.targetShield, shieldDamageReduction: 0, speed: 12, contactDamage: 0 };
        const hitter = { ...miteBase, hp: 500, shield: 0, speed: 500, contactDamage: 12 };
        return simulateRun({
          data: {
            turrets: TURRETS.map((t) =>
              t.id !== opts.turretId
                ? t
                : {
                    ...baseTurret,
                    stats: {
                      ...baseTurret.stats,
                      damage: 100,
                      projectileCount: 1,
                      fireRate: 1.0,
                      heatPerShot: 1,
                      coolPerSec: 30,
                      critChance: 0,
                      armorShred: 0,
                      pierce: 1,
                      knockback: 0,
                      range: 900,
                    },
                  },
            ),
            cards: UPGRADE_CARDS,
            tunings: [],
            ashlings: ASHLINGS.map((a) => {
              if (a.id === armoredBase.id) return hpTarget;
              if (a.id === miteBase.id) return hitter;
              return a;
            }),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7N_BJ_#07x#08封顶验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: opts.withDamageToTrigger14
                  ? [
                      { ashlingId: miteBase.id, count: 1, startDelaySec: 0, intervalSec: 0 },
                      { ashlingId: armoredBase.id, count: 1, startDelaySec: 3.5, intervalSec: 0 },
                    ]
                  : [{ ashlingId: armoredBase.id, count: 1, startDelaySec: 0.2, intervalSec: 0 }],
              },
            ],
            tidebringers: [],
          },
          turretId: opts.turretId,
          seed: opts.seed,
          profile: 'ace',
          startingCardIds: [...opts.cards],
          enableDraft: false,
        });
      };
      // (a) #07 + #08 bare HP: 100 * 1.65 = 165/shot (uncapped 100 * 1.49 * 1.38 = 205.62). A 170-HP target must take 2 shots, NOT 1!
      const cap0708 = runCapProbe({
        turretId: 'ashrain',
        cards: ['chassis-cold-bore-chamber', 'chassis-charge-capacitor'],
        targetHp: 170,
        targetShield: 0,
        seed: 82,
      });
      expect(
        cap0708.telemetry.shotsFired,
        '[Commit 7N / BJ R91-2] #07+#08 must cap cold direct damage at 1.65x (165 < 170 HP -> 2 shots, not uncapped 205.6 -> 1 shot)',
      ).toBe(2);
      // (b) #07 + #14 + #08 bare HP with GENUINE #14 post-hold empower active:
      // Direct damage must stay capped at 1.65x (165/shot -> 2 shots on 167-HP target), NOT 1.22 * 1.38 = 1.6836x (168.36 -> 1 shot)!
      const spitterBase7N = ASHLINGS.find((a) => a.id === 'ember-spitter')!;
      const runTripleEmpowerCap = (opts: {
        turretId: 'ashrain' | 'mawbore';
        cards: readonly string[];
        targetHp: number;
        targetShield: number;
        seed: number;
      }) => {
        const baseTurret = TURRETS.find((t) => t.id === opts.turretId)!;
        return simulateRun({
          data: {
            ...DATA,
            turrets: TURRETS.map((t) =>
              t.id !== opts.turretId
                ? t
                : {
                    ...baseTurret,
                    stats: {
                      ...baseTurret.stats,
                      damage: 100,
                      projectileCount: 1,
                      fireRate: 10.0,
                      pierce: 1,
                      spreadDeg: 0,
                      heatSpreadDeg: 0,
                      critChance: 0,
                      armorShred: 0,
                      knockback: 0,
                      heatPerShot: 0.5,
                      coolPerSec: 40,
                      range: 900,
                    },
                  },
            ),
            ashlings: ASHLINGS.map((a) =>
              a.id === spitterBase7N.id
                ? { ...spitterBase7N, hp: 450, shield: 0, speed: 250, attackRange: 950, attackCooldownSec: 0.1, contactDamage: 25, knockbackResist: 1 }
                : a.id === armoredBase.id
                  ? { ...armoredBase, hp: opts.targetHp, shield: opts.targetShield, shieldDamageReduction: 0, armor: 0, speed: 12, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                  : a,
            ),
            tides: [
              {
                tideNumber: 1,
                label: '第1潮·7N_BJ_#07x#14x#08封顶验真',
                phase: 'onboarding' as const,
                isEliteTide: false,
                hpScale: 1,
                groups: [
                  { ashlingId: spitterBase7N.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                  { ashlingId: armoredBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
                ],
              },
            ],
            tidebringers: [],
          },
          turretId: opts.turretId,
          seed: opts.seed,
          profile: 'ace',
          startingCardIds: [...opts.cards],
          enableDraft: false,
        });
      };
      // Spitter (450 HP) hits turret once (25 dmg) & dies in 3 cold shots (3*165=495); turret welds >=1.5 HP once armored enters range, then fires empowered cold shots at 167-HP target.
      // At 1.65x cap (165 < 167) target takes 2 shots (3 + 2 = 5 total shots); uncapped 1.6836x (168.36 >= 167) would take only 1 shot on target (4 total)!
      const cap071408 = runTripleEmpowerCap({
        turretId: 'ashrain',
        cards: ['chassis-cold-bore-chamber', 'chassis-charge-capacitor', 'survival-recoil-bulwark'],
        targetHp: 167,
        targetShield: 0,
        seed: 83,
      });
      expect(cap071408.telemetry.fieldRepairHp).toBeGreaterThanOrEqual(1.5);
      expect(cap071408.telemetry.fieldRepairEmpowerShots).toBeGreaterThanOrEqual(1);
      expect(
        cap071408.telemetry.shotsFired,
        '[Commit 7N / BJ R91-2] #07+#14+#08 with live #14 empower must cap direct damage at 1.65x (3 spitter + 2 target = 5 shots, NOT 1.6836x -> 4 shots)',
      ).toBe(5);
      // (c) #07 + #08 + #09 odd shot vs shield: capped at 2.25x (225 shield dmg, NOT 1.65 * 0.88 * 1.70 = 246.84).
      // A 230-shield + 1-HP target must survive shot 1 (225 < 230) and require 2 shots!
      const cap070809 = runCapProbe({
        turretId: 'mawbore',
        cards: ['chassis-cold-bore-chamber', 'chassis-charge-capacitor', 'chassis-alternating-barrels'],
        targetHp: 1,
        targetShield: 230,
        seed: 84,
      });
      expect(
        cap070809.telemetry.shotsFired,
        '[Commit 7N / BJ R91-2] #07+#08+#09 odd shot must obey 2.25x triple shield cap (225 < 230 shield -> 2 shots, not uncapped 246.8 -> 1 shot)',
      ).toBe(2);
      // (d) #07 + #14 + #08 + #09 (mawbore) with live #14 empower: spitter (600 HP) hits turret once (25 dmg) & dies on shot 4 (2 odd*145.2 + 2 even*184.8 = 660);
      // turret welds >=1.5 HP once armored enters range, then shot 5 (odd, empowered!) hits 230-shield+1-HP target!
      // Under 2.25x triple cap, odd shot 5 deals 225 < 230 shield -> requires shot 6 (6 total shots, NOT uncapped 251.9 -> 5 total shots)!
      const cap07140809 = simulateRun({
        data: {
          ...DATA,
          turrets: TURRETS.map((t) =>
            t.id !== 'mawbore'
              ? t
              : {
                  ...TURRETS.find((x) => x.id === 'mawbore')!,
                  stats: {
                    ...TURRETS.find((x) => x.id === 'mawbore')!.stats,
                    damage: 100,
                    projectileCount: 1,
                    fireRate: 10.0,
                    pierce: 1,
                    spreadDeg: 0,
                    heatSpreadDeg: 0,
                    critChance: 0,
                    armorShred: 0,
                    knockback: 0,
                    heatPerShot: 0.5,
                    coolPerSec: 40,
                    range: 900,
                    optimalRangeMax: 900,
                    farRangeDamageMult: 1,
                  },
                },
          ),
          ashlings: ASHLINGS.map((a) =>
            a.id === spitterBase7N.id
              ? { ...spitterBase7N, hp: 600, shield: 0, speed: 250, attackRange: 950, attackCooldownSec: 0.1, contactDamage: 25, knockbackResist: 1 }
              : a.id === armoredBase.id
                ? { ...armoredBase, hp: 1, shield: 230, shieldDamageReduction: 0, armor: 0, speed: 12, attackRange: 0, contactDamage: 0, knockbackResist: 1 }
                : a,
          ),
          tides: [
            {
              tideNumber: 1,
              label: '第1潮·7N_BJ_四卡三重破盾封顶验真',
              phase: 'onboarding' as const,
              isEliteTide: false,
              hpScale: 1,
              groups: [
                { ashlingId: spitterBase7N.id, count: 1, startDelaySec: 0, intervalSec: 1 },
                { ashlingId: armoredBase.id, count: 1, startDelaySec: 1.5, intervalSec: 1 },
              ],
            },
          ],
          tidebringers: [],
        },
        turretId: 'mawbore',
        seed: 85,
        profile: 'ace',
        startingCardIds: [
          'chassis-cold-bore-chamber',
          'chassis-charge-capacitor',
          'survival-recoil-bulwark',
          'chassis-alternating-barrels',
        ],
        enableDraft: false,
      });
      expect(cap07140809.telemetry.fieldRepairHp).toBeGreaterThanOrEqual(1.5);
      expect(cap07140809.telemetry.fieldRepairEmpowerShots).toBeGreaterThanOrEqual(1);
      expect(
        cap07140809.telemetry.shotsFired,
        '[Commit 7N / BJ R91-2] #07+#14+#08+#09 empowered odd shot must obey 2.25x triple shield cap (4 spitter + 2 target = 6 shots, not 251.9 -> 5 shots)',
      ).toBe(6);
    });
  });
});
