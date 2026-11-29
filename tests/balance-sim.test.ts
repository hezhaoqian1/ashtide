import { describe, it, expect } from 'vitest';
import { ASHLINGS, TIDES, TURRETS, UPGRADE_CARDS } from '../src/data/index.ts';
import type { CardEffect, TurretId, UpgradeCardDef } from '../src/data/index.ts';
import { runPairMatrix } from '../tools/balance/pair-matrix.ts';
import { createRng, hashString } from '../tools/balance/rng.ts';
import { runBatch, simulateRun } from '../tools/balance/sim.ts';
import type { GameDataBundle } from '../tools/balance/validate.ts';

const DATA: GameDataBundle = {
  turrets: TURRETS,
  cards: UPGRADE_CARDS,
  ashlings: ASHLINGS,
  tides: TIDES,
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
  });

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
  });

  it('executes every one of the 6 card effects with zero dead mechanics', () => {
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
      };
    };

    const baseRain = sumTelemetry('ashrain', [], 'tactical');
    const baseRidgeNovice = sumTelemetry('ridgebreaker', [], 'novice');
    const baseLob = sumTelemetry('cinderlob', [], 'tactical');

    // 1. split_projectile
    const splitCard = findCardByEffectKind('split_projectile');
    const withSplit = sumTelemetry('ashrain', [splitCard.id], 'tactical');
    expect(baseRain.splitProjectilesFired).toBe(0);
    expect(withSplit.splitProjectilesFired).toBeGreaterThan(0);
    expect(withSplit.shotsFired).not.toBe(baseRain.shotsFired);

    // 2. kill_heat_vent
    const ventCard = findCardByEffectKind('kill_heat_vent');
    const withVent = sumTelemetry('ridgebreaker', [ventCard.id], 'novice');
    expect(baseRidgeNovice.heatVentedOnKill).toBe(0);
    expect(withVent.heatVentedOnKill).toBeGreaterThan(0);
    expect(withVent.overheats).not.toBe(baseRidgeNovice.overheats);

    // 3. missing_hp_overdrive (verify both overdrive ticks and reduced tide repair downside)
    const overdriveCard = findCardByEffectKind('missing_hp_overdrive');
    const withOverdrive = sumTelemetry('ridgebreaker', [overdriveCard.id], 'novice');
    expect(baseRidgeNovice.overdriveActiveTicks).toBe(0);
    expect(withOverdrive.overdriveActiveTicks).toBeGreaterThan(0);
    expect(withOverdrive.shotsFired).not.toBe(baseRidgeNovice.shotsFired);
    expect(baseRidgeNovice.hullRepaired).toBeGreaterThan(0);
    expect(withOverdrive.hullRepaired).toBeLessThanOrEqual(baseRidgeNovice.hullRepaired);

    // 4. overheat_blast
    const shockCard = findCardByEffectKind('overheat_blast');
    const withShock = sumTelemetry('ashrain', [shockCard.id], 'tactical');
    expect(baseRain.shockwaveHits).toBe(0);
    expect(withShock.shockwaveHits).toBeGreaterThan(0);

    // 5. ricochet_on_hit
    const ricochetCard = findCardByEffectKind('ricochet_on_hit');
    const withRicochet = sumTelemetry('ashrain', [ricochetCard.id], 'tactical');
    expect(baseRain.ricochetHits).toBe(0);
    expect(withRicochet.ricochetHits).toBeGreaterThan(0);

    // 6. tide_rush_wager: overclock active without draft, extra draft offers only when drafting is enabled
    const wagerCard = findCardByEffectKind('tide_rush_wager');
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
  });

  it('evaluates all C(N, 2) pairs deterministically in runPairMatrix and flags brainless auto-wins', () => {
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

    const expectedPairs = (UPGRADE_CARDS.length * (UPGRADE_CARDS.length - 1)) / 2;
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
    const templateCard = UPGRADE_CARDS[0];
    expect(templateCard).toBeDefined();
    if (templateCard === undefined) {
      return;
    }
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
  });
});
