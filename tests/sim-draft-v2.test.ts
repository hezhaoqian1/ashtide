import { describe, expect, it } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  ALL_CARD_BY_ID,
  ALL_UPGRADE_CARDS,
  BATCH3A_EXPANSION_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH3B_EXPANSION_CARDS,
  EXPANSION_CARD_BY_ID,
  type AnyUpgradeCardDef,
  type ExpansionUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import {
  STATUS_SOURCE_CARD_IDS,
  canDraftCard,
  filterEligibleCards,
  generateDraftOffer,
  hasBuildBurnSource,
  hasBuildStatusSource,
} from '../src/data/draft.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_ASHER_SPEC,
  TURRET_X,
  applyUpgradeCard,
  countEligibleUpgrades,
  createSimState,
  hashSimState,
  recordOfferedRuleCards,
  resolveRegisteredCardPool,
  rollUpgradeChoices,
  stepSim,
  turretDefToCreateSimOptions,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';
import { registerUpgradeCards } from '../src/sim/upgrades.ts';

function makeQuickTideProvider(): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `测试第 ${tide} 潮`,
    isBossTide: tide % 5 === 0,
    intermissionTicks: 0,
    groups: [
      {
        spec: {
          ...DEFAULT_ASHER_SPEC,
          maxHp: 20,
          speed: 90,
          reward: 10,
        },
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      },
    ],
  });
}

function createTurretSim(
  seed: number,
  turretId: TurretId,
  options?: {
    readonly tide?: number;
    readonly upgradeCards?: readonly AnyUpgradeCardDef[];
    readonly includeExpansionCards?: boolean;
    readonly totalTides?: number;
    readonly tideProvider?: (tide: number) => TideConfig;
  },
): SimState {
  const turretOpts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const state = createSimState(seed, {
    ...turretOpts,
    totalTides: options?.totalTides ?? 20,
    enableUpgrades: true,
    upgradeCards: options?.upgradeCards,
    includeExpansionCards: options?.includeExpansionCards,
    tideProvider: options?.tideProvider,
  });
  if (options?.tide !== undefined) {
    state.tide = options.tide;
  }
  return state;
}

describe('Core Sim Draft Engine v2 wiring (src/sim/upgrades.ts -> src/data/draft.ts)', () => {
  it('1. excludes requiresBurnSource cards (#37 & synthetic #41) on non-burn ashrain until #36/#57 is owned, and unlocks natively on cinderlob', () => {
    const fuelAir = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const syntheticBurn41: ExpansionUpgradeCardDef = {
      ...fuelAir,
      id: 'ballistics-synthetic-burn-41',
      name: '合成余烬引爆41',
      draftPolicy: {
        ...fuelAir.draftPolicy,
        minTide: 3,
        requiresBurnSource: true,
      },
    };
    const poolWithBurn41: readonly AnyUpgradeCardDef[] = [
      ...ALL_IMPLEMENTED_UPGRADE_CARDS,
      syntheticBurn41,
    ];

    // A. Non-burn turret ashrain without #36/#57: never eligible, never offered across 60 seeds
    const ashrainNoBurn = createTurretSim(4101, 'ashrain', {
      tide: 5,
      upgradeCards: poolWithBurn41,
    });
    const fullProbe = rollUpgradeChoices(ashrainNoBurn, poolWithBurn41.length);
    expect(fullProbe.some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(false);
    expect(fullProbe.some((c) => c.id === syntheticBurn41.id)).toBe(false);
    expect(applyUpgradeCard(ashrainNoBurn, 'ballistics-scorch-fuel-air')).toBe(false);
    expect(applyUpgradeCard(ashrainNoBurn, syntheticBurn41.id)).toBe(false);

    for (let seed = 4110; seed < 4170; seed += 1) {
      const s = createTurretSim(seed, 'ashrain', {
        tide: 5,
        upgradeCards: poolWithBurn41,
      });
      const choices = rollUpgradeChoices(s, 3);
      expect(choices).toHaveLength(3);
      expect(choices.some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(false);
      expect(choices.some((c) => c.id === syntheticBurn41.id)).toBe(false);
    }

    // B. Owning #36 (ember-detonator) immediately unlocks both #37 and synthetic #41 on ashrain
    const ashrainWith36 = createTurretSim(4102, 'ashrain', {
      tide: 5,
      upgradeCards: poolWithBurn41,
    });
    expect(applyUpgradeCard(ashrainWith36, 'ballistics-ember-detonator')).toBe(true);
    const probe36 = rollUpgradeChoices(ashrainWith36, poolWithBurn41.length);
    expect(probe36.some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(true);
    expect(probe36.some((c) => c.id === syntheticBurn41.id)).toBe(true);

    // C. Owning #57 (slag-mine-stake) immediately unlocks both #37 and synthetic #41 on ashrain
    const ashrainWith57 = createTurretSim(4103, 'ashrain', {
      tide: 5,
      upgradeCards: poolWithBurn41,
    });
    expect(applyUpgradeCard(ashrainWith57, 'ballistics-slag-mine-stake')).toBe(true);
    const probe57 = rollUpgradeChoices(ashrainWith57, poolWithBurn41.length);
    expect(probe57.some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(true);
    expect(probe57.some((c) => c.id === syntheticBurn41.id)).toBe(true);

    // D. Native-burn turret cinderlob unlocks both #37 and synthetic #41 without #36/#57
    const cinderNative = createTurretSim(4104, 'cinderlob', {
      tide: 5,
      upgradeCards: poolWithBurn41,
    });
    const probeCinder = rollUpgradeChoices(cinderNative, poolWithBurn41.length);
    expect(probeCinder.some((c) => c.id === 'ballistics-scorch-fuel-air')).toBe(true);
    expect(probeCinder.some((c) => c.id === syntheticBurn41.id)).toBe(true);
  });

  it('2. enforces bidirectional conflictsWithCardIds both vs owned cards AND within the same 3-card offer, plus exclusiveGroup conflicts', () => {
    const salvage17 = CARD_BY_ID['tide-armor-salvage-bounty']!;
    const bypass31 = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']!;
    const neutralA = CARD_BY_ID['chassis-kill-vent']!;
    const neutralB = CARD_BY_ID['ballistics-ricochet-edge']!;
    const neutralC = CARD_BY_ID['survival-ablative-plates']!;

    // A. Owned card conflict (forward #31 -> #17 and reverse #17 -> #31)
    const own17 = createTurretSim(4201, 'ridgebreaker', {
      tide: 6,
      upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
    });
    expect(applyUpgradeCard(own17, salvage17.id)).toBe(true);
    expect(rollUpgradeChoices(own17, 40).some((c) => c.id === bypass31.id)).toBe(false);
    expect(applyUpgradeCard(own17, bypass31.id)).toBe(false);

    const own31 = createTurretSim(4202, 'ridgebreaker', {
      tide: 6,
      upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
    });
    expect(applyUpgradeCard(own31, bypass31.id)).toBe(true);
    expect(rollUpgradeChoices(own31, 40).some((c) => c.id === salvage17.id)).toBe(false);
    expect(applyUpgradeCard(own31, salvage17.id)).toBe(false);

    // B. Intra-offer conflict on a tight 5-card pool containing #17 and #31 (over 80 seeds, NEVER both in same offer)
    const tightConflictPool: readonly AnyUpgradeCardDef[] = [
      salvage17,
      bypass31,
      neutralA,
      neutralB,
      neutralC,
    ];
    let saw17 = 0;
    let saw31 = 0;
    for (let seed = 4210; seed < 4290; seed += 1) {
      const s = createTurretSim(seed, 'ridgebreaker', {
        tide: 6,
        upgradeCards: tightConflictPool,
      });
      const choices = rollUpgradeChoices(s, 3);
      expect(choices).toHaveLength(3);
      const ids = new Set(choices.map((c) => c.id));
      if (ids.has(salvage17.id)) saw17 += 1;
      if (ids.has(bypass31.id)) saw31 += 1;
      expect(
        ids.has(salvage17.id) && ids.has(bypass31.id),
        `seed=${seed}: #17 and #31 must never appear together in the same 3-card offer`,
      ).toBe(false);
    }
    expect(saw17).toBeGreaterThan(0);
    expect(saw31).toBeGreaterThan(0);

    // C. Synthetic asymmetric bidirectional conflictsWithCardIds (only synth-a declares conflict with synth-b)
    const synthA: UpgradeCardDef = {
      ...neutralA,
      id: 'synth-conflict-a',
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6, conflictsWithCardIds: ['synth-conflict-b'] },
    };
    const synthB: UpgradeCardDef = {
      ...neutralB,
      id: 'synth-conflict-b',
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 },
    };
    const synthPool: readonly AnyUpgradeCardDef[] = [
      synthA,
      synthB,
      neutralC,
      CARD_BY_ID['tide-blood-surge']!,
      CARD_BY_ID['chassis-cold-bore-chamber']!,
    ];
    for (let seed = 4300; seed < 4360; seed += 1) {
      const s = createTurretSim(seed, 'ridgebreaker', { tide: 4, upgradeCards: synthPool });
      const choices = rollUpgradeChoices(s, 3);
      const ids = new Set(choices.map((c) => c.id));
      expect(ids.has('synth-conflict-a') && ids.has('synth-conflict-b')).toBe(false);
    }
    // Owning synth-b blocks synth-a and vice versa
    const ownSynthB = createTurretSim(4361, 'ridgebreaker', { tide: 4, upgradeCards: synthPool });
    expect(applyUpgradeCard(ownSynthB, 'synth-conflict-b')).toBe(true);
    expect(rollUpgradeChoices(ownSynthB, 10).some((c) => c.id === 'synth-conflict-a')).toBe(false);

    // D. exclusiveGroup conflicts (overheat_stance: #04 blocks #16 & #24; corridor_geometry: #01 blocks #18)
    const own04 = createTurretSim(4370, 'ridgebreaker', {
      tide: 6,
      upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
    });
    expect(applyUpgradeCard(own04, 'chassis-overheat-blast')).toBe(true);
    const after04Ids = new Set(rollUpgradeChoices(own04, 40).map((c) => c.id));
    expect(after04Ids.has('survival-emergency-purge-shield')).toBe(false);
    expect(after04Ids.has('chassis-furnace-overpressure')).toBe(false);

    const own01 = createTurretSim(4371, 'ridgebreaker', {
      tide: 6,
      upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
    });
    expect(applyUpgradeCard(own01, 'ballistics-trifurcate-prism')).toBe(true);
    const after01Ids = new Set(rollUpgradeChoices(own01, 40).map((c) => c.id));
    expect(after01Ids.has('tide-narrow-choke')).toBe(false);
  });

  it('3. tracks recentOfferedCardIds deterministically on SimState, avoids back-to-back repeats, falls back on tiny pools, and hashes only when non-empty', () => {
    // A. Baseline hash parity when recentOfferedCardIds is undefined vs empty []
    const baseA = createSimState(4401);
    const baseB = createSimState(4401);
    expect(baseA.recentOfferedCardIds).toBeUndefined();
    const hashUndefined = hashSimState(baseA);
    baseB.recentOfferedCardIds = [];
    expect(hashSimState(baseB)).toBe(hashUndefined);

    // Setting non-empty recentOfferedCardIds changes hashSimState deterministically
    baseB.recentOfferedCardIds = ['chassis-kill-vent', 'ballistics-ricochet-edge', 'tide-blood-surge'];
    expect(hashSimState(baseB)).not.toBe(hashUndefined);

    // B. Soft anti-repeat on BOTH 40-card pool AND 20-card base pool
    for (const pool of [ALL_IMPLEMENTED_UPGRADE_CARDS, UPGRADE_CARDS] as const) {
      const isBaseOnly = pool === UPGRADE_CARDS;
      for (let seed = 4410; seed < 4425; seed += 1) {
        const s = createTurretSim(seed, 'ridgebreaker', {
          tide: 5,
          upgradeCards: pool,
        });
        const first = rollUpgradeChoices(s, 3);
        expect(first).toHaveLength(3);
        recordOfferedRuleCards(s, first, pool);
        expect(s.recentOfferedCardIds).toEqual(first.map((c) => c.id));
        if (isBaseOnly) {
          expect(s.expansionMods).toBeUndefined();
        }

        const second = rollUpgradeChoices(s, 3);
        expect(second).toHaveLength(3);
        const firstSet = new Set(first.map((c) => c.id));
        for (const choice of second) {
          expect(
            firstSet.has(choice.id),
            `poolSize=${pool.length}, seed=${seed}: second offer must avoid repeating recent card ${choice.id}`,
          ).toBe(false);
        }
      }
    }

    // C. Tiny custom 3-card pool fallback: all 3 cards in recentOfferedCardIds still returns all 3 safely
    const tinyPool: readonly AnyUpgradeCardDef[] = [
      CARD_BY_ID['chassis-kill-vent']!,
      CARD_BY_ID['ballistics-ricochet-edge']!,
      CARD_BY_ID['survival-ablative-plates']!,
    ];
    const tinyState = createTurretSim(4450, 'ridgebreaker', {
      tide: 4,
      upgradeCards: tinyPool,
    });
    const tinyFirst = rollUpgradeChoices(tinyState, 3);
    expect(tinyFirst).toHaveLength(3);
    recordOfferedRuleCards(tinyState, tinyFirst, tinyPool);
    expect(tinyState.recentOfferedCardIds).toHaveLength(3);

    const tinySecond = rollUpgradeChoices(tinyState, 3);
    expect(tinySecond).toHaveLength(3);
    expect(new Set(tinySecond.map((c) => c.id))).toEqual(new Set(tinyPool.map((c) => c.id)));
  });

  it('4. upholds Draft Engine v2 budgetSpread <= 2 and proportional category/target diversity across 40-card and 20-card pools', () => {
    const turrets: readonly TurretId[] = [
      'ridgebreaker',
      'ashrain',
      'mawbore',
      'ashlance',
      'cinderlob',
      'tidereel',
    ];
    const tides = [1, 3, 5, 7, 10, 14];

    // 40-card pool across all 6 turrets & 6 tides x 4 seeds = 144 offers
    for (const turretId of turrets) {
      for (const tide of tides) {
        for (let k = 0; k < 4; k += 1) {
          const s = createTurretSim(4500 + tide * 17 + k, turretId, {
            tide,
            upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
          });
          const choices = rollUpgradeChoices(s, 3);
          expect(choices).toHaveLength(3);
          const defs = choices.map((c) => ALL_CARD_BY_ID[c.id]!);
          const budgets = defs.map((d) => d.draftPolicy.powerBudget);
          const spread = Math.max(...budgets) - Math.min(...budgets);
          const cats = new Set(defs.map((d) => d.category));
          const targets = new Set(defs.map((d) => d.ruleHook.targetRule));
          expect(spread, `40-card ${turretId} T${tide}: budgetSpread must be <= 2`).toBeLessThanOrEqual(2);
          expect(cats.size, `40-card ${turretId} T${tide}: distinctCategories >= 2`).toBeGreaterThanOrEqual(2);
          expect(targets.size, `40-card ${turretId} T${tide}: distinctRuleTargets >= 2`).toBeGreaterThanOrEqual(2);
          const ids = new Set(choices.map((c) => c.id));
          expect(ids.has('tide-armor-salvage-bounty') && ids.has('ballistics-casing-bypass')).toBe(false);
          if (turretId !== 'cinderlob') {
            expect(ids.has('ballistics-scorch-fuel-air')).toBe(false);
          }
        }
      }
    }

    // 20-card base pool across all 6 turrets & 6 tides
    for (const turretId of turrets) {
      for (const tide of tides) {
        const s = createTurretSim(4600 + tide * 13, turretId, {
          tide,
          upgradeCards: UPGRADE_CARDS,
        });
        expect(countEligibleUpgrades(s)).toBeGreaterThanOrEqual(3);
        const choices = rollUpgradeChoices(s, 3);
        expect(choices).toHaveLength(3);
        const defs = choices.map((c) => CARD_BY_ID[c.id]!);
        const budgets = defs.map((d) => d.draftPolicy.powerBudget);
        const spread = Math.max(...budgets) - Math.min(...budgets);
        const cats = new Set(defs.map((d) => d.category));
        const targets = new Set(defs.map((d) => d.ruleHook.targetRule));
        expect(spread, `20-card ${turretId} T${tide}: budgetSpread must be <= 2`).toBeLessThanOrEqual(2);
        expect(cats.size, `20-card ${turretId} T${tide}: distinctCategories >= 2`).toBeGreaterThanOrEqual(2);
        expect(targets.size, `20-card ${turretId} T${tide}: distinctRuleTargets >= 2`).toBeGreaterThanOrEqual(2);
        expect(s.expansionMods).toBeUndefined();
      }
    }
  });

  it('5. maintains twin-run determinism and JSON round-trip parity across full multi-tide 40-card and 20-card drafts', () => {
    const provider = makeQuickTideProvider();

    const runMultiTide = (
      seed: number,
      includeExpansion: boolean,
      jsonRoundTripAtTide?: number,
    ): {
      readonly state: SimState;
      readonly hashes: string[];
      readonly ruleCardOffers: string[][];
    } => {
      let state = createTurretSim(seed, 'ashrain', {
        totalTides: 20,
        upgradeCards: includeExpansion ? ALL_IMPLEMENTED_UPGRADE_CARDS : UPGRADE_CARDS,
        tideProvider: provider,
      });
      const hashes: string[] = [hashSimState(state)];
      const ruleCardOffers: string[][] = [];
      let roundTripped = false;

      for (let step = 0; step < 600 && state.phase !== 'victory' && state.phase !== 'defeat'; step += 1) {
        if (state.phase === 'combat') {
          // Clear tide instantaneously to exercise every draft cadence cleanly
          state.tideState.pendingSpawns.length = 0;
          state.ashers.length = 0;
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false }, provider);
        } else if (state.phase === 'upgrade') {
          if (state.activeDraftKind === 'rule_card') {
            ruleCardOffers.push(state.upgradeChoices.map((c) => c.id));
            expect(state.recentOfferedCardIds).toEqual(state.upgradeChoices.map((c) => c.id));
          }
          if (jsonRoundTripAtTide !== undefined && !roundTripped && state.tide === jsonRoundTripAtTide) {
            const beforeHash = hashSimState(state);
            state = JSON.parse(JSON.stringify(state)) as SimState;
            expect(hashSimState(state)).toBe(beforeHash);
            roundTripped = true;
          }
          const pickIdx = step % state.upgradeChoices.length;
          stepSim(
            state,
            { aimX: TURRET_X, aimY: 200, holdFire: false, selectedCardIndex: pickIdx },
            provider,
          );
        } else {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false }, provider);
        }
        hashes.push(hashSimState(state));
      }

      return { state, hashes, ruleCardOffers };
    };

    // 40-card twin-run + mid-run JSON round-trip at Tide 5
    const expA = runMultiTide(4701, true);
    const expB = runMultiTide(4701, true);
    const expRoundTrip = runMultiTide(4701, true, 5);
    expect(expA.state.phase).toBe('victory');
    expect(expA.ruleCardOffers.length).toBe(10);
    expect(expA.hashes).toEqual(expB.hashes);
    expect(expA.ruleCardOffers).toEqual(expB.ruleCardOffers);
    expect(expA.hashes).toEqual(expRoundTrip.hashes);
    expect(expA.ruleCardOffers).toEqual(expRoundTrip.ruleCardOffers);

    // Verify no consecutive rule-card offer repeats a card from the previous offer on 40-card pool
    for (let i = 1; i < expA.ruleCardOffers.length; i += 1) {
      const prev = new Set(expA.ruleCardOffers[i - 1]!);
      for (const id of expA.ruleCardOffers[i]!) {
        expect(prev.has(id), `40-card draft #${i + 1} must not repeat ${id} from draft #${i}`).toBe(false);
      }
    }

    // 20-card base pool twin-run + mid-run JSON round-trip + expansionMods remains undefined
    const baseA = runMultiTide(4702, false);
    const baseB = runMultiTide(4702, false);
    const baseRoundTrip = runMultiTide(4702, false, 5);
    expect(baseA.state.phase).toBe('victory');
    expect(baseA.ruleCardOffers.length).toBe(10);
    expect(baseA.state.expansionMods).toBeUndefined();
    expect(baseA.hashes).toEqual(baseB.hashes);
    expect(baseA.ruleCardOffers).toEqual(baseB.ruleCardOffers);
    expect(baseA.hashes).toEqual(baseRoundTrip.hashes);
  });

  it('6. [P1-1] keeps hashSimState and rollUpgradeChoices 100% identical when recentOfferedCardIds is undefined vs [] with non-empty expansionMods.lastOfferedRuleCardIds', () => {
    for (let seed = 4800; seed < 4825; seed += 1) {
      const sUndefined = createTurretSim(seed, 'ridgebreaker', {
        tide: 5,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      const sEmpty = createTurretSim(seed, 'ridgebreaker', {
        tide: 5,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });

      const firstUndefined = rollUpgradeChoices(sUndefined, 3);
      const firstEmpty = rollUpgradeChoices(sEmpty, 3);
      expect(firstUndefined).toEqual(firstEmpty);

      recordOfferedRuleCards(sUndefined, firstUndefined, ALL_IMPLEMENTED_UPGRADE_CARDS);
      recordOfferedRuleCards(sEmpty, firstEmpty, ALL_IMPLEMENTED_UPGRADE_CARDS);

      // Simulate legacy/cleared recentOfferedCardIds while em.lastOfferedRuleCardIds remains populated
      sUndefined.recentOfferedCardIds = undefined;
      sEmpty.recentOfferedCardIds = [];

      expect(sUndefined.expansionMods?.lastOfferedRuleCardIds).toHaveLength(3);
      expect(sEmpty.expansionMods?.lastOfferedRuleCardIds).toEqual(
        sUndefined.expansionMods?.lastOfferedRuleCardIds,
      );

      // Identical pre-roll hash MUST produce identical rollUpgradeChoices output & post-roll hash
      expect(hashSimState(sEmpty)).toBe(hashSimState(sUndefined));

      const nextUndefined = rollUpgradeChoices(sUndefined, 3);
      const nextEmpty = rollUpgradeChoices(sEmpty, 3);
      expect(nextEmpty, `seed=${seed}: [] vs undefined diverged on rollUpgradeChoices`).toEqual(
        nextUndefined,
      );
      expect(hashSimState(sEmpty), `seed=${seed}: post-roll hash diverged`).toBe(
        hashSimState(sUndefined),
      );

      // Both must still honor the fallback anti-repeat list from em.lastOfferedRuleCardIds
      const firstSet = new Set(firstUndefined.map((c) => c.id));
      for (const choice of nextEmpty) {
        expect(firstSet.has(choice.id), `seed=${seed}: fallback anti-repeat missed ${choice.id}`).toBe(
          false,
        );
      }
    }
  });

  it('7. [P1-1][P1-2] safely handles malformed recentOfferedCardIds in both hashSimState and rollUpgradeChoices without throwing', () => {
    const malformedInputs: readonly unknown[] = [
      null,
      { length: 1, size: 1 },
      [{ length: 3 }],
      [['a']],
      ['', undefined, null, 'chassis-kill-vent'],
    ];

    for (let i = 0; i < malformedInputs.length; i += 1) {
      const malformed = malformedInputs[i];
      const s = createTurretSim(4850 + i, 'ridgebreaker', {
        tide: 5,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      (s as { recentOfferedCardIds?: unknown }).recentOfferedCardIds = malformed;

      let hash = '';
      expect(() => {
        hash = hashSimState(s);
      }).not.toThrow();
      expect(hash).toMatch(/^[0-9a-f]{8}$/);

      let choices: ReturnType<typeof rollUpgradeChoices> = [];
      expect(() => {
        choices = rollUpgradeChoices(s, 3);
      }).not.toThrow();
      expect(choices).toHaveLength(3);
    }

    // Non-array malformed recentOfferedCardIds (null / array-like object) must also match undefined parity
    for (const nonArray of [null, { length: 1, size: 1 }] as const) {
      const ref = createTurretSim(4870, 'ridgebreaker', {
        tide: 5,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      const mut = createTurretSim(4870, 'ridgebreaker', {
        tide: 5,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      (mut as { recentOfferedCardIds?: unknown }).recentOfferedCardIds = nonArray;
      expect(hashSimState(mut)).toBe(hashSimState(ref));
      expect(rollUpgradeChoices(mut, 3)).toEqual(rollUpgradeChoices(ref, 3));
    }
  });

  it('8. [P2] guards prototype lookup and non-string entries in state.appliedUpgrades across countEligibleUpgrades and rollUpgradeChoices', () => {
    for (const pool of [ALL_IMPLEMENTED_UPGRADE_CARDS, UPGRADE_CARDS] as const) {
      const s = createTurretSim(4901, 'ridgebreaker', {
        tide: 5,
        upgradeCards: pool,
      });
      s.appliedUpgrades.push('toString', 'constructor', 'valueOf', undefined as unknown as string);

      let eligibleCount = 0;
      expect(() => {
        eligibleCount = countEligibleUpgrades(s);
      }).not.toThrow();
      expect(eligibleCount).toBeGreaterThanOrEqual(3);

      let choices: ReturnType<typeof rollUpgradeChoices> = [];
      expect(() => {
        choices = rollUpgradeChoices(s, 3);
      }).not.toThrow();
      expect(choices).toHaveLength(3);

      expect(() => hashSimState(s)).not.toThrow();
    }
  });

  it('9. [P0-3] distributes dry-streak pity expansion card fairly across all 3 offer slots (0, 1, 2) rather than pinning to slot 0', () => {
    // A. Controlled single-expansion pool: pity guarantees the 1 expansion card appears every roll,
    //    so its exact slot index isolates slot-swap fairness cleanly.
    const singleExp = EXPANSION_CARD_BY_ID['ballistics-ember-detonator']!;
    const matchingBase: readonly AnyUpgradeCardDef[] = [
      CARD_BY_ID['chassis-kill-vent']!,
      CARD_BY_ID['ballistics-ricochet-edge']!,
      CARD_BY_ID['survival-redline-adrenaline']!,
      CARD_BY_ID['tide-blood-surge']!,
      CARD_BY_ID['chassis-cold-bore-chamber']!,
      CARD_BY_ID['tide-split-harvest']!,
    ];
    const controlledPool: readonly AnyUpgradeCardDef[] = [singleExp, ...matchingBase];

    const slotCounts: [number, number, number] = [0, 0, 0];
    const totalSeeds = 90;
    for (let seed = 4950; seed < 4950 + totalSeeds; seed += 1) {
      const s = createTurretSim(seed, 'ridgebreaker', {
        tide: 5,
        upgradeCards: controlledPool,
      });
      // Simulate 1 prior draft with zero expansion cards offered so dry-streak pity fires
      recordOfferedRuleCards(
        s,
        [
          {
            id: 'chassis-kill-vent',
            name: '击杀泄压',
            category: '炮体改造',
            summary: '',
            kind: 'rule_card',
          },
        ],
        controlledPool,
      );
      expect(s.expansionMods?.consecutiveNoExpansionDrafts).toBe(1);

      const choices = rollUpgradeChoices(s, 3);
      expect(choices).toHaveLength(3);
      const expSlot = choices.findIndex((c) => c.id === singleExp.id);
      expect(expSlot, `seed=${seed}: dry-streak pity must include expansion card`).toBeGreaterThanOrEqual(
        0,
      );
      slotCounts[expSlot as 0 | 1 | 2] += 1;
    }

    expect(slotCounts[0] + slotCounts[1] + slotCounts[2]).toBe(totalSeeds);
    expect(slotCounts[0], `slot 0 hits=${slotCounts[0]}`).toBeGreaterThanOrEqual(15);
    expect(slotCounts[1], `slot 1 hits=${slotCounts[1]}`).toBeGreaterThanOrEqual(15);
    expect(slotCounts[2], `slot 2 hits=${slotCounts[2]}`).toBeGreaterThanOrEqual(15);

    // B. Full 40-card pool with dry-streak pity: expansion cards appear across all 3 slots and slot 0 is not 100% expansion
    const fullSlotHits: [number, number, number] = [0, 0, 0];
    let slot0NonExpansion = 0;
    for (let seed = 5050; seed < 5110; seed += 1) {
      const s = createTurretSim(seed, 'ridgebreaker', {
        tide: 5,
        upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
      });
      recordOfferedRuleCards(
        s,
        [
          {
            id: 'chassis-kill-vent',
            name: '击杀泄压',
            category: '炮体改造',
            summary: '',
            kind: 'rule_card',
          },
        ],
        ALL_IMPLEMENTED_UPGRADE_CARDS,
      );
      const choices = rollUpgradeChoices(s, 3);
      expect(choices).toHaveLength(3);
      let hasAnyExp = false;
      for (let slot = 0; slot < 3; slot += 1) {
        const isExp = Object.prototype.hasOwnProperty.call(EXPANSION_CARD_BY_ID, choices[slot]!.id);
        if (isExp) {
          hasAnyExp = true;
          fullSlotHits[slot as 0 | 1 | 2] += 1;
        } else if (slot === 0) {
          slot0NonExpansion += 1;
        }
      }
      expect(hasAnyExp, `seed=${seed}: 40-card dry-streak pity must offer at least one expansion card`).toBe(
        true,
      );
    }
    expect(fullSlotHits[0]).toBeGreaterThan(0);
    expect(fullSlotHits[1]).toBeGreaterThan(0);
    expect(fullSlotHits[2]).toBeGreaterThan(0);
    expect(slot0NonExpansion).toBeGreaterThan(0);
  });

  it('10. enforces SSOT requiresStatusSource (#45 & synthetic cards) via draft.ts and sim upgrades across all 6 status families', () => {
    const contagion = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!;
    expect(contagion.draftPolicy.requiresStatusSource).toBe(true);
    const syntheticStatusCard: ExpansionUpgradeCardDef = {
      ...contagion,
      id: 'ballistics-synthetic-status-99',
      name: '合成异常扩音卡',
      draftPolicy: { ...contagion.draftPolicy, minTide: 3, requiresStatusSource: true },
    };
    const poolWithStatus: readonly AnyUpgradeCardDef[] = [
      ...ALL_IMPLEMENTED_UPGRADE_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
      syntheticStatusCard,
    ];

    // A. Pure draft.ts layer: blocked on non-status turret without status cards, unlocked by explicit override, native cinderlob, or any 6-family status card
    expect(hasBuildStatusSource('ridgebreaker', new Map(), poolWithStatus)).toBe(false);
    expect(canDraftCard(contagion, poolWithStatus, 'ridgebreaker', 5, new Map())).toBe(false);
    expect(canDraftCard(syntheticStatusCard, poolWithStatus, 'ridgebreaker', 5, new Map())).toBe(false);
    expect(
      canDraftCard(contagion, poolWithStatus, 'ridgebreaker', 5, new Map(), undefined, { hasStatusSource: true }),
    ).toBe(true);
    expect(
      canDraftCard(contagion, poolWithStatus, 'cinderlob', 5, new Map(), undefined, { hasStatusSource: false }),
    ).toBe(false);
    expect(canDraftCard(contagion, poolWithStatus, 'cinderlob', 5, new Map())).toBe(true);
    // Explicit { hasBurnSource: false } suppresses burn-only sources (cinderlob / #57) while preserving non-burn status sources (#11)
    expect(
      canDraftCard(contagion, poolWithStatus, 'cinderlob', 5, new Map(), undefined, { hasBurnSource: false }),
    ).toBe(false);
    expect(
      canDraftCard(
        contagion,
        poolWithStatus,
        'ridgebreaker',
        5,
        new Map([['ballistics-slag-mine-stake', 1]]),
        undefined,
        { hasBurnSource: false },
      ),
    ).toBe(false);
    expect(
      canDraftCard(
        contagion,
        poolWithStatus,
        'cinderlob',
        5,
        new Map([['ballistics-gravity-tether', 1]]),
        undefined,
        { hasBurnSource: false },
      ),
    ).toBe(true);

    for (const statusCardId of STATUS_SOURCE_CARD_IDS) {
      const owned = new Map<string, number>([[statusCardId, 1]]);
      expect(
        hasBuildStatusSource('ridgebreaker', owned, poolWithStatus),
        `status source ${statusCardId} must satisfy hasBuildStatusSource`,
      ).toBe(true);
      expect(
        filterEligibleCards([contagion, syntheticStatusCard], 'ridgebreaker', 5, owned, undefined, {
          allCards: poolWithStatus,
        }).map((c) => c.id),
      ).toEqual([contagion.id, syntheticStatusCard.id]);
    }

    // generateDraftOffer honors both inferred & explicit hasStatusSource
    const blockedOffer = generateDraftOffer({
      cards: [contagion, syntheticStatusCard],
      turretId: 'ashrain',
      tideNumber: 5,
      ownedStacks: new Map(),
      offerCount: 2,
      rng: { next: () => 0.1 },
      allCards: poolWithStatus,
    });
    expect(blockedOffer.choices).toEqual([]);
    const overriddenOffer = generateDraftOffer({
      cards: [contagion, syntheticStatusCard],
      turretId: 'ashrain',
      tideNumber: 5,
      ownedStacks: new Map(),
      offerCount: 2,
      rng: { next: () => 0.1 },
      hasStatusSource: true,
      allCards: poolWithStatus,
    });
    expect(overriddenOffer.choices.map((c) => c.id).sort()).toEqual([contagion.id, syntheticStatusCard.id].sort());

    // B. Sim upgrades layer: never offered on non-status ashrain across 40 seeds, immediately unlocked once any status card is owned or on cinderlob
    const ashrainCold = createTurretSim(5201, 'ashrain', { tide: 5, upgradeCards: poolWithStatus });
    const fullColdProbe = rollUpgradeChoices(ashrainCold, poolWithStatus.length);
    expect(fullColdProbe.some((c) => c.id === contagion.id)).toBe(false);
    expect(fullColdProbe.some((c) => c.id === syntheticStatusCard.id)).toBe(false);
    expect(countEligibleUpgrades(ashrainCold, [contagion, syntheticStatusCard])).toBe(0);

    for (let seed = 5210; seed < 5250; seed += 1) {
      const s = createTurretSim(seed, 'ashrain', { tide: 5, upgradeCards: poolWithStatus });
      const choices = rollUpgradeChoices(s, 3);
      expect(choices.some((c) => c.id === contagion.id || c.id === syntheticStatusCard.id)).toBe(false);
    }

    const ashrainWithArc = createTurretSim(5260, 'ashrain', { tide: 5, upgradeCards: poolWithStatus });
    expect(applyUpgradeCard(ashrainWithArc, 'ballistics-arc-conductor')).toBe(true);
    expect(countEligibleUpgrades(ashrainWithArc, [contagion, syntheticStatusCard])).toBe(2);
    const unlockedProbe = rollUpgradeChoices(ashrainWithArc, poolWithStatus.length);
    expect(unlockedProbe.some((c) => c.id === contagion.id)).toBe(true);
    expect(unlockedProbe.some((c) => c.id === syntheticStatusCard.id)).toBe(true);

    const cinderNative = createTurretSim(5261, 'cinderlob', { tide: 5, upgradeCards: poolWithStatus });
    expect(countEligibleUpgrades(cinderNative, [contagion, syntheticStatusCard])).toBe(2);
  });

  it('11. [AUD-Q2] preserves 1:1 parity with hasBuildStatusSource on subset catalog [contagion] without allCards across all STATUS_SOURCE_CARD_IDS while honoring { hasBurnSource: false }', () => {
    const contagion = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!;
    const subsetCatalog: readonly AnyUpgradeCardDef[] = [contagion];

    for (const statusCardId of STATUS_SOURCE_CARD_IDS) {
      const owned = new Map<string, number>([[statusCardId, 1]]);
      expect(
        hasBuildStatusSource('ridgebreaker', owned, subsetCatalog),
        `hasBuildStatusSource must recognize ${statusCardId} on subset catalog [contagion]`,
      ).toBe(true);
      expect(
        canDraftCard(contagion, subsetCatalog, 'ridgebreaker', 5, owned),
        `canDraftCard must allow #45 when owning ${statusCardId} on subset catalog [contagion] without allCards`,
      ).toBe(true);
      expect(
        filterEligibleCards(subsetCatalog, 'ridgebreaker', 5, owned).map((c) => c.id),
        `filterEligibleCards must include #45 when owning ${statusCardId} on subset catalog [contagion] without allCards`,
      ).toEqual([contagion.id]);
    }

    // Explicit { hasBurnSource: false } must STILL suppress burn-only #57 & cinderlob while allowing non-burn #11
    expect(
      canDraftCard(
        contagion,
        subsetCatalog,
        'ridgebreaker',
        5,
        new Map([['ballistics-slag-mine-stake', 1]]),
        undefined,
        { hasBurnSource: false },
      ),
    ).toBe(false);
    expect(
      canDraftCard(contagion, subsetCatalog, 'cinderlob', 5, new Map(), undefined, {
        hasBurnSource: false,
      }),
    ).toBe(false);
    expect(
      filterEligibleCards(
        subsetCatalog,
        'ridgebreaker',
        5,
        new Map([['ballistics-slag-mine-stake', 1]]),
        undefined,
        { hasBurnSource: false },
      ),
    ).toEqual([]);
    expect(
      canDraftCard(
        contagion,
        subsetCatalog,
        'ridgebreaker',
        5,
        new Map([['ballistics-gravity-tether', 1]]),
        undefined,
        { hasBurnSource: false },
      ),
    ).toBe(true);
  });

  it('12. [B7-AUD-2] recognizes canonical burn-source cards (#36/#57) in hasBuildBurnSource when catalog is omitted or subset while honoring catalog overrides', () => {
    const fuelAir = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']!;
    const contagion = BATCH3B_CARD_BY_ID['ballistics-slag-contagion']!;
    const subsetWithoutSources: readonly AnyUpgradeCardDef[] = [fuelAir, contagion];

    for (const burnCardId of ['ballistics-ember-detonator', 'ballistics-slag-mine-stake'] as const) {
      const owned = new Map<string, number>([[burnCardId, 1]]);
      expect(
        hasBuildBurnSource('ridgebreaker', owned),
        `hasBuildBurnSource must recognize ${burnCardId} when catalog is omitted`,
      ).toBe(true);
      expect(
        hasBuildBurnSource('ridgebreaker', owned, subsetWithoutSources),
        `hasBuildBurnSource must recognize ${burnCardId} on subset catalog excluding ${burnCardId}`,
      ).toBe(true);
      expect(
        canDraftCard(fuelAir, subsetWithoutSources, 'ridgebreaker', 5, owned),
        `canDraftCard must unlock #37 requiresBurnSource when owning ${burnCardId} on subset catalog`,
      ).toBe(true);
      expect(
        canDraftCard(contagion, subsetWithoutSources, 'ridgebreaker', 5, owned),
        `canDraftCard must consistently unlock #45 requiresStatusSource when owning ${burnCardId} on subset catalog`,
      ).toBe(true);
    }

    // Catalog override: if catalog explicitly contains #57 with burn effects stripped, do NOT fall back to canonical ID
    const stake = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']!;
    const strippedStake: ExpansionUpgradeCardDef = {
      ...stake,
      ruleHook: {
        ...stake.ruleHook,
        effects: [],
      },
    };
    const ownedStake = new Map<string, number>([['ballistics-slag-mine-stake', 1]]);
    expect(
      hasBuildBurnSource('ridgebreaker', ownedStake, [strippedStake, fuelAir]),
      'explicit catalog card without burn effect must override canonical ID fallback',
    ).toBe(false);
    expect(
      canDraftCard(fuelAir, [strippedStake, fuelAir], 'ridgebreaker', 5, ownedStake),
    ).toBe(false);

    // Explicit { hasBurnSource: false } still overrides canonical #57 fallback for both #37 and #45
    expect(
      canDraftCard(fuelAir, subsetWithoutSources, 'ridgebreaker', 5, ownedStake, undefined, {
        hasBurnSource: false,
      }),
    ).toBe(false);
    expect(
      canDraftCard(contagion, subsetWithoutSources, 'ridgebreaker', 5, ownedStake, undefined, {
        hasBurnSource: false,
      }),
    ).toBe(false);
  });

  it('13. [R10-AUD-1] preserves Batch 3A/3B 50-card pool across structuredClone, enforces reverse conflicts on subset/default pools, and classifies Batch 3A/3B as expansion cards for dry-streak pity', () => {
    const full50: readonly AnyUpgradeCardDef[] = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH3A_EXPANSION_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
    ];
    expect(full50.length).toBe(50);

    // 1) Post-structuredClone pool reconstruction must keep all 50 cards (not truncate to 40)
    const s50 = createTurretSim(5301, 'ridgebreaker', { tide: 5, upgradeCards: full50 });
    const cloned50 = structuredClone(s50);
    expect(
      resolveRegisteredCardPool(cloned50).length,
      '[R10-AUD-1] structuredClone of 50-card sim must reconstruct all 50 cards including Batch 3A/3B',
    ).toBe(50);
    expect(
      applyUpgradeCard(cloned50, 'chassis-cryo-inversion-core'),
      '[R10-AUD-1] cloned 50-card sim must still apply Batch 3A card from reconstructed pool',
    ).toBe(true);

    // 2) Reverse bidirectional conflict enforcement when owning Batch 3A/3B cards against base UPGRADE_CARDS pool
    const cryoSim = createTurretSim(5302, 'ridgebreaker', { tide: 5, upgradeCards: UPGRADE_CARDS });
    expect(applyUpgradeCard(cryoSim, 'chassis-cryo-inversion-core', BATCH3A_EXPANSION_CARDS)).toBe(true);
    expect(
      applyUpgradeCard(cryoSim, 'chassis-overheat-blast', UPGRADE_CARDS),
      '[R10-AUD-1] owning #26 chassis-cryo-inversion-core must block conflicting base #04 chassis-overheat-blast even against UPGRADE_CARDS',
    ).toBe(false);

    const droneSim = createTurretSim(5303, 'ridgebreaker', { tide: 5, upgradeCards: UPGRADE_CARDS });
    expect(applyUpgradeCard(droneSim, 'survival-weld-drone-bay', BATCH3A_EXPANSION_CARDS)).toBe(true);
    expect(
      applyUpgradeCard(droneSim, 'tide-split-harvest', UPGRADE_CARDS),
      '[R10-AUD-1] owning #59 survival-weld-drone-bay must block conflicting base #19 tide-split-harvest even against UPGRADE_CARDS',
    ).toBe(false);

    const bleedSim = createTurretSim(5304, 'ridgebreaker', { tide: 5, upgradeCards: UPGRADE_CARDS });
    expect(applyUpgradeCard(bleedSim, 'chassis-slag-bleed-cooler', BATCH3B_EXPANSION_CARDS)).toBe(true);
    expect(
      applyUpgradeCard(bleedSim, 'chassis-overheat-blast', UPGRADE_CARDS),
      '[R10-AUD-1] owning #25 chassis-slag-bleed-cooler must block conflicting base #04 chassis-overheat-blast even against UPGRADE_CARDS',
    ).toBe(false);

    // 3) Batch 3A/3B cards must count as expansion cards for poolCardIds persistence & dry-streak pity
    const basePlus3B: readonly AnyUpgradeCardDef[] = [...UPGRADE_CARDS, ...BATCH3B_EXPANSION_CARDS];
    const s3b = createTurretSim(5305, 'ridgebreaker', { tide: 5, upgradeCards: basePlus3B });
    expect(
      resolveRegisteredCardPool(structuredClone(s3b)).length,
      '[R10-AUD-1] Base+Batch3B pool must persist poolCardIds and survive structuredClone with 25 cards',
    ).toBe(25);

    const sPity = createTurretSim(5306, 'ridgebreaker', { tide: 5, upgradeCards: full50 });
    recordOfferedRuleCards(
      sPity,
      [
        { id: 'chassis-kill-vent', name: '击杀泄压', category: '炮体改造', summary: '', kind: 'rule_card' },
        { id: 'ballistics-ricochet-edge', name: '弹跳棱边', category: '弹道附加', summary: '', kind: 'rule_card' },
        { id: 'ballistics-shred-resonance', name: '破甲谐振', category: '弹道附加', summary: '', kind: 'rule_card' },
      ],
      full50,
    );
    expect(
      sPity.expansionMods?.consecutiveNoExpansionDrafts,
      '[R10-AUD-1] offering a Batch 3B card must reset consecutiveNoExpansionDrafts to 0',
    ).toBe(0);
  });

  it('14. [R12-AUD-6] clears stale expansionMods.poolCardIds when re-registering base UPGRADE_CARDS so structuredClone never resurrects old expansion pools', () => {
    const s = createTurretSim(5401, 'ridgebreaker', { tide: 5, upgradeCards: ALL_UPGRADE_CARDS });
    expect(s.expansionMods?.poolCardIds?.length).toBe(ALL_UPGRADE_CARDS.length);

    registerUpgradeCards(s, UPGRADE_CARDS);
    expect(
      s.expansionMods?.poolCardIds,
      '[R12-AUD-6] re-registering base UPGRADE_CARDS must clear stale poolCardIds',
    ).toEqual([]);

    const cloned = structuredClone(s);
    expect(
      resolveRegisteredCardPool(cloned).length,
      '[R12-AUD-6] cloned state after switching back to base pool must resolve 20 base cards (not 40)',
    ).toBe(UPGRADE_CARDS.length);
  });
});
