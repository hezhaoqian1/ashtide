import { describe, expect, it } from 'vitest';
import {
  BATCH4_EXPANSION_CARDS,
  BATCH4_SYNERGY_PRESETS,
  runSoloEval,
  runSynergyEval,
} from '../tools/balance/cards-expansion-sim.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { CARD_BY_ID } from '../src/data/cards.ts';
import {
  BATCH4A1_CARD_BY_ID,
  BATCH4B1_CARD_BY_ID,
  BATCH4B2_CARD_BY_ID,
  EXPANSION_CARD_BY_ID,
} from '../src/data/cardsExpansion.ts';

describe('Batch 4 60Hz tactical bot & benchmark (#27/#34/#40/#41/#47/#48/#51/#54/#58/#60)', () => {
  it('covers all 10 Batch 4 cards across conflict-free, turret-eligible BATCH4_SYNERGY_PRESETS', () => {
    expect(BATCH4_EXPANSION_CARDS.length).toBe(10);
    const allKnown = {
      ...CARD_BY_ID,
      ...EXPANSION_CARD_BY_ID,
      ...BATCH4A1_CARD_BY_ID,
      ...BATCH4B1_CARD_BY_ID,
      ...BATCH4B2_CARD_BY_ID,
    };
    const covered = new Set<string>();
    for (const preset of BATCH4_SYNERGY_PRESETS) {
      expect(preset.cardIds.length).toBeGreaterThanOrEqual(2);
      expect(preset.turrets.length).toBeGreaterThanOrEqual(2);
      for (const cid of preset.cardIds) {
        covered.add(cid);
        const card = allKnown[cid];
        expect(card, `preset ${preset.id} card ${cid} exists`).toBeDefined();
        const ex = card!.draftPolicy.excludedTurrets ?? [];
        for (const tid of preset.turrets) {
          expect(TURRET_BY_ID[tid]).toBeDefined();
          expect(ex.includes(tid), `preset ${preset.id}: ${cid} must not exclude ${tid}`).toBe(false);
        }
      }
      // Verify pairwise conflict-free within each preset
      for (let i = 0; i < preset.cardIds.length; i += 1) {
        const a = allKnown[preset.cardIds[i]!]!;
        for (let j = i + 1; j < preset.cardIds.length; j += 1) {
          const b = allKnown[preset.cardIds[j]!]!;
          expect(a.draftPolicy.conflictsWithCardIds?.includes(b.id) ?? false).toBe(false);
          expect(b.draftPolicy.conflictsWithCardIds?.includes(a.id) ?? false).toBe(false);
          if (a.draftPolicy.exclusiveGroup !== undefined && b.draftPolicy.exclusiveGroup !== undefined) {
            expect(a.draftPolicy.exclusiveGroup).not.toBe(b.draftPolicy.exclusiveGroup);
          }
        }
      }
    }
    for (const card of BATCH4_EXPANSION_CARDS) {
      expect(covered.has(card.id), `Batch 4 card ${card.id} covered in BATCH4_SYNERGY_PRESETS`).toBe(true);
    }
  });

  it('produces deterministic solo ablation telemetry for all 10 Batch 4 cards with zero NaN and live combat triggers', () => {
    const ids = BATCH4_EXPANSION_CARDS.map((c) => c.id);
    const run1 = runSoloEval({
      runsPerTurret: 1,
      maxTides: 8,
      baseSeed: 20261241,
      turretFilter: 'ridgebreaker',
      cardIds: ids,
    });
    const run2 = runSoloEval({
      runsPerTurret: 1,
      maxTides: 8,
      baseSeed: 20261241,
      turretFilter: 'ridgebreaker',
      cardIds: ids,
    });
    expect(run1.fingerprintHash).toBe(run2.fingerprintHash);
    expect(run1.cards.length).toBe(10);
    for (const c of run1.cards) {
      expect(Number.isFinite(c.baselineAvgTide)).toBe(true);
      expect(Number.isFinite(c.cardAvgTide)).toBe(true);
      expect(Number.isFinite(c.soloTideLift)).toBe(true);
      expect(Number.isFinite(c.triggerEventsPerRun)).toBe(true);
      expect(c.runs).toBeGreaterThanOrEqual(1);
      expect(c.totalTriggerEvents, `${c.cardId} must trigger in 60Hz T1..T8 combat`).toBeGreaterThan(0);
    }
  }, 30_000);

  it('produces deterministic Batch 4 synergy preset reports with zero NaN and active telemetry', () => {
    const syn1 = runSynergyEval({
      runsPerTurret: 1,
      maxTides: 6,
      baseSeed: 20261242,
      presets: BATCH4_SYNERGY_PRESETS,
    });
    const syn2 = runSynergyEval({
      runsPerTurret: 1,
      maxTides: 6,
      baseSeed: 20261242,
      presets: BATCH4_SYNERGY_PRESETS,
    });
    expect(syn1.fingerprintHash).toBe(syn2.fingerprintHash);
    expect(syn1.presets.length).toBe(BATCH4_SYNERGY_PRESETS.length);
    for (const p of syn1.presets) {
      expect(Number.isFinite(p.baselineAvgTide)).toBe(true);
      expect(Number.isFinite(p.synergyAvgTide)).toBe(true);
      expect(Number.isFinite(p.tideLift)).toBe(true);
      expect(p.avgSynergyEventsPerRun, `preset ${p.id} emits combat triggers`).toBeGreaterThan(0);
    }
  }, 30_000);
});
