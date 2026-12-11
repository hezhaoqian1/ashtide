import { describe, expect, it } from 'vitest';
import { TURRETS, type FieldTuningDef, type TurretDef, type TurretDelivery, type TurretId } from '../src/data/index.ts';
import {
  META_BONUS_BY_ID,
  META_GATED_CARD_IDS,
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  MetaProgressionStore,
  STARTER_CARD_IDS,
  computeMetaChecksum,
  type MetaBonusId,
  type ResolvedMetaSimOptions,
  type StorageLike,
} from '../src/meta/index.ts';
import {
  ALL_CARD_BY_ID,
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  ALL_UPGRADE_CARDS,
  DEFAULT_TURRET_SPEC,
  EXPANSION_IMPLEMENTED_CARDS,
  EXPANSION_UPGRADE_CARDS,
  FIELD_TUNINGS,
  FIELD_TUNING_BY_ID,
  IMPLEMENTED_UPGRADE_CARDS,
  ROAD_LEFT,
  ROAD_RIGHT,
  UPGRADE_CARDS,
  applyFieldTuning,
  applyUpgradeCard,
  countEligibleFieldTunings,
  countEligibleUpgrades,
  createSimState,
  getActiveSynergyPartners,
  getCardVisualMeta,
  getEffectiveTurretBlastRadius,
  getOwnedTuningCount,
  hashSimState,
  isCardImplemented,
  isValidFieldTuningEntry,
  isValidUpgradeCardEntry,
  registerFieldTunings,
  registerUpgradeCards,
  resolveDraftOfferKind,
  resolveRegisteredCardPool,
  resolveRegisteredTuningPool,
  rollFieldTuningChoices,
  rollUpgradeChoices,
  stepSim,
  turretDefToCreateSimOptions,
  turretDefToSimSpec,
  type Asher,
  type CreateSimOptions,
  type SimInput,
  type SimState,
  type ThrottleTier,
  type TurretSpec,
} from '../src/sim/index.ts';
import type { AnyUpgradeCardDef } from '../src/data/cardsExpansion.ts';
import type { UpgradeCardDef } from '../src/data/types.ts';

interface MemoryStorage extends StorageLike {
  readonly data: Map<string, string>;
  clone(): MemoryStorage;
}

function createMemoryStorage(initialEntries?: Iterable<[string, string]>): MemoryStorage {
  const data = new Map<string, string>(initialEntries);
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, String(value));
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    clone(): MemoryStorage {
      return createMemoryStorage(data.entries());
    },
  };
}

const CANONICAL_TURRET_IDS: readonly TurretId[] = [
  'ashrain',
  'ridgebreaker',
  'mawbore',
  'ashlance',
  'cinderlob',
  'tidereel',
];

const GATED_CARD_LIST: readonly string[] = Array.from(META_GATED_CARD_IDS);

function scriptedInputForState(state: SimState, tick: number): SimInput {
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.36;

  // Deterministically aim at the furthest-downrange living asher (closest to defense line) when present;
  // otherwise sweep across the highway.
  let targetX = roadMid + Math.sin(tick * 0.05) * sweepSpan;
  let targetY = 300 + Math.cos(tick * 0.03) * 110;
  let bestY = -Infinity;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp > 0 && a.y > bestY) {
      bestY = a.y;
      targetX = a.x;
      targetY = a.y;
    }
  }

  // Exercise all 4 throttle tiers & cooling pauses deterministically without long Tier-0 stalls.
  const throttleCycle: readonly ThrottleTier[] = [2, 3, 1, 2, 0];
  const throttleTier: ThrottleTier | undefined =
    tick % 90 === 0 ? throttleCycle[Math.floor(tick / 90) % throttleCycle.length] : undefined;
  const holdFire = tick % 180 < 158;

  if (state.phase === 'upgrade' && state.upgradeChoices.length > 0) {
    return {
      aimX: targetX,
      aimY: targetY,
      holdFire,
      ...(throttleTier !== undefined ? { throttleTier } : {}),
      selectedCardIndex: tick % state.upgradeChoices.length,
    };
  }

  return {
    aimX: targetX,
    aimY: targetY,
    holdFire,
    ...(throttleTier !== undefined ? { throttleTier } : {}),
  };
}

interface ReplayTrace {
  readonly state: SimState;
  readonly hashes: string[];
  readonly fireCount: number;
  readonly hitCount: number;
  readonly killCount: number;
  readonly ruleCardDraftCount: number;
  readonly fieldTuningDraftCount: number;
  readonly offeredRuleCardIds: string[];
}

function runReplayFromOptions(
  seed: number,
  metaOptions: ResolvedMetaSimOptions,
  maxTicks: number,
  extraOptions?: Partial<CreateSimOptions>,
  stopAfterPostDraftTicks?: number,
): ReplayTrace {
  const state = createSimState(seed, { ...metaOptions, ...extraOptions });
  const hashes: string[] = [hashSimState(state)];
  let fireCount = 0;
  let hitCount = 0;
  let killCount = 0;
  let ruleCardDraftCount = 0;
  let fieldTuningDraftCount = 0;
  let postDraftTicks = 0;
  const offeredRuleCardIds: string[] = [];

  for (let t = 0; t < maxTicks; t += 1) {
    if (state.phase === 'upgrade' && state.upgradeChoices.length > 0) {
      if (state.activeDraftKind === 'rule_card') {
        ruleCardDraftCount += 1;
        for (const c of state.upgradeChoices) {
          offeredRuleCardIds.push(c.id);
        }
      } else if (state.activeDraftKind === 'field_tuning') {
        fieldTuningDraftCount += 1;
      }
    }

    const input = scriptedInputForState(state, t);
    const events = stepSim(state, input);
    hashes.push(hashSimState(state));

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      if (ev.type === 'fire') {
        fireCount += 1;
      } else if (ev.type === 'hit') {
        hitCount += 1;
      } else if (ev.type === 'kill') {
        killCount += 1;
      }
    }

    if (state.phase === 'victory' || state.phase === 'defeat') {
      break;
    }
    if (
      stopAfterPostDraftTicks !== undefined &&
      ruleCardDraftCount > 0 &&
      state.phase === 'combat'
    ) {
      postDraftTicks += 1;
      if (postDraftTicks >= stopAfterPostDraftTicks) {
        break;
      }
    }
  }

  return {
    state,
    hashes,
    fireCount,
    hitCount,
    killCount,
    ruleCardDraftCount,
    fieldTuningDraftCount,
    offeredRuleCardIds,
  };
}

function assertTracesBitIdentical(actual: ReplayTrace, expected: ReplayTrace, label: string): void {
  expect(actual.hashes.length, `${label}: trace length mismatch`).toBe(expected.hashes.length);
  for (let i = 0; i < expected.hashes.length; i += 1) {
    if (actual.hashes[i] !== expected.hashes[i]) {
      expect(actual.hashes[i], `${label}: hash diverged at tick ${i}`).toBe(expected.hashes[i]);
    }
  }
  expect(actual.fireCount, `${label}: fireCount`).toBe(expected.fireCount);
  expect(actual.hitCount, `${label}: hitCount`).toBe(expected.hitCount);
  expect(actual.killCount, `${label}: killCount`).toBe(expected.killCount);
  expect(actual.ruleCardDraftCount, `${label}: ruleCardDraftCount`).toBe(
    expected.ruleCardDraftCount,
  );
  expect(actual.offeredRuleCardIds, `${label}: offeredRuleCardIds`).toEqual(
    expected.offeredRuleCardIds,
  );
  expect(actual.state.summary, `${label}: RunSummary`).toEqual(expected.state.summary);
  expect(actual.state.appliedUpgrades, `${label}: appliedUpgrades`).toEqual(
    expected.state.appliedUpgrades,
  );
  expect(actual.state.ownedTuningCounts, `${label}: ownedTuningCounts`).toEqual(
    expected.state.ownedTuningCounts,
  );
  expect(actual.state.kills, `${label}: kills`).toBe(expected.state.kills);
  expect(actual.state.score, `${label}: score`).toBe(expected.state.score);
  expect(actual.state.scrap, `${label}: scrap`).toBe(expected.state.scrap);
  expect(actual.state.hp, `${label}: hp`).toBe(expected.state.hp);
}

function purchaseBonusToLevel(
  store: MetaProgressionStore,
  bonusId: MetaBonusId,
  targetLevel: number,
): void {
  for (let lv = 0; lv < targetLevel; lv += 1) {
    const res = store.purchaseBonus(bonusId);
    expect(res.ok, `purchaseBonus(${bonusId}) step ${lv + 1}`).toBe(true);
  }
}

describe('End-to-End Save -> Boot -> Replay Determinism Suite (R4.1/R4.2)', () => {
  it('1. Save/Reload round-trip across all 6 canonical turrets + mixed/maxed bonuses produces bit-identical tick-by-tick hashes and RunSummary', () => {
    expect(TURRETS.map((t) => t.id).sort()).toEqual([...CANONICAL_TURRET_IDS].sort());

    const bonusConfigs: Readonly<Record<TurretId, Readonly<Record<MetaBonusId, number>>>> = {
      ashrain: { hull_reinforce: 2, barrel_calibration: 1, cooling_manifold: 3, ash_salvage: 1 },
      ridgebreaker: { hull_reinforce: 3, barrel_calibration: 4, cooling_manifold: 2, ash_salvage: 2 },
      mawbore: { hull_reinforce: 1, barrel_calibration: 3, cooling_manifold: 4, ash_salvage: 0 },
      ashlance: { hull_reinforce: 4, barrel_calibration: 2, cooling_manifold: 1, ash_salvage: 3 },
      cinderlob: { hull_reinforce: 2, barrel_calibration: 5, cooling_manifold: 3, ash_salvage: 2 },
      // Maxed all 4 bonuses (5 / 5 / 5 / 4)
      tidereel: {
        hull_reinforce: META_BONUS_BY_ID.hull_reinforce.maxLevel,
        barrel_calibration: META_BONUS_BY_ID.barrel_calibration.maxLevel,
        cooling_manifold: META_BONUS_BY_ID.cooling_manifold.maxLevel,
        ash_salvage: META_BONUS_BY_ID.ash_salvage.maxLevel,
      },
    };

    const cardUnlockCounts: Readonly<Record<TurretId, number>> = {
      ashrain: 0,
      ridgebreaker: 1,
      mawbore: 2,
      ashlance: 3,
      cinderlob: 2,
      tidereel: 4,
    };

    for (let idx = 0; idx < CANONICAL_TURRET_IDS.length; idx += 1) {
      const turretId = CANONICAL_TURRET_IDS[idx]!;
      const storage = createMemoryStorage();
      const writer = new MetaProgressionStore(storage);
      writer.resetForTesting({ ash: 10_000 });

      if (turretId !== 'ashrain') {
        expect(writer.purchaseTurret(turretId).ok).toBe(true);
      }
      expect(writer.selectTurret(turretId).ok).toBe(true);

      const unlockCount = cardUnlockCounts[turretId];
      for (let c = 0; c < unlockCount; c += 1) {
        expect(writer.purchaseCard(GATED_CARD_LIST[c]!).ok).toBe(true);
      }

      const bonuses = bonusConfigs[turretId];
      purchaseBonusToLevel(writer, 'hull_reinforce', bonuses.hull_reinforce);
      purchaseBonusToLevel(writer, 'barrel_calibration', bonuses.barrel_calibration);
      purchaseBonusToLevel(writer, 'cooling_manifold', bonuses.cooling_manifold);
      purchaseBonusToLevel(writer, 'ash_salvage', bonuses.ash_salvage);

      const reloaded = new MetaProgressionStore(storage);
      expect(reloaded.getLoadStatus()).toBe('ok');
      expect(reloaded.getState()).toEqual(writer.getState());

      const optsWriter = writer.buildSimOptions();
      const optsReloaded = reloaded.buildSimOptions();
      expect(optsReloaded).toEqual(optsWriter);

      const seed = 20261001 + idx * 97;
      // 2-tide run: Tide 1 clears -> rule_card draft -> Tide 2 combat -> RunSummary
      const runWriter = runReplayFromOptions(seed, optsWriter, 3200, { totalTides: 2 });
      const runReloaded = runReplayFromOptions(seed, optsReloaded, 3200, { totalTides: 2 });

      assertTracesBitIdentical(runReloaded, runWriter, `turret=${turretId}`);

      // Guard against vacuous no-op runs
      expect(runWriter.fireCount, `${turretId} must fire`).toBeGreaterThan(10);
      expect(runWriter.hitCount, `${turretId} must hit`).toBeGreaterThan(5);
      expect(runWriter.killCount, `${turretId} must kill`).toBeGreaterThan(5);
      expect(runWriter.ruleCardDraftCount, `${turretId} must hit rule_card draft`).toBeGreaterThanOrEqual(1);
      expect(runWriter.state.summary, `${turretId} must produce non-null RunSummary`).not.toBeNull();
    }
  });

  it('2. Unlock-order & extra-metadata invariance: forward vs reverse unlock order + extra ash/stats/onboarding produce identical buildSimOptions() and bit-identical replay hashes', () => {
    const storageForward = createMemoryStorage();
    const storeForward = new MetaProgressionStore(storageForward);
    storeForward.resetForTesting({ ash: 10_000 });

    const unlockTurretsForward: readonly TurretId[] = [
      'ridgebreaker',
      'mawbore',
      'ashlance',
      'cinderlob',
      'tidereel',
    ];
    for (const tid of unlockTurretsForward) {
      expect(storeForward.purchaseTurret(tid).ok).toBe(true);
    }
    const cardsToUnlock = [
      'chassis-cold-bore-chamber',
      'survival-recoil-bulwark',
      'ballistics-shrapnel-deathburst',
    ] as const;
    for (const cid of cardsToUnlock) {
      expect(storeForward.purchaseCard(cid).ok).toBe(true);
    }
    purchaseBonusToLevel(storeForward, 'hull_reinforce', 2);
    purchaseBonusToLevel(storeForward, 'barrel_calibration', 3);
    purchaseBonusToLevel(storeForward, 'cooling_manifold', 1);
    purchaseBonusToLevel(storeForward, 'ash_salvage', 2);
    expect(storeForward.selectTurret('ashlance').ok).toBe(true);

    // Reverse unlock order + extra runs changing ash/totalAshEarned/stats + onboarding completed
    const storageReverse = createMemoryStorage();
    const storeReverse = new MetaProgressionStore(storageReverse);
    storeReverse.resetForTesting({ ash: 12_500 });

    for (const tid of [...unlockTurretsForward].reverse()) {
      expect(storeReverse.purchaseTurret(tid).ok).toBe(true);
    }
    for (const cid of [...cardsToUnlock].reverse()) {
      expect(storeReverse.purchaseCard(cid).ok).toBe(true);
    }
    purchaseBonusToLevel(storeReverse, 'ash_salvage', 2);
    purchaseBonusToLevel(storeReverse, 'cooling_manifold', 1);
    purchaseBonusToLevel(storeReverse, 'barrel_calibration', 3);
    purchaseBonusToLevel(storeReverse, 'hull_reinforce', 2);
    expect(storeReverse.selectTurret('ashlance').ok).toBe(true);

    // Mutate non-combat metadata: extra settled runs & onboarding milestones
    storeReverse.settleRun({ outcome: 'victory', finalTide: 12, kills: 640 });
    storeReverse.settleRun({ outcome: 'defeat', finalTide: 7, kills: 215 });
    storeReverse.markOnboardingProgress({
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Confirm metadata genuinely differs between saves
    const stateA = storeForward.getState();
    const stateB = storeReverse.getState();
    expect(stateA.ash).not.toBe(stateB.ash);
    expect(stateA.stats.runsCompleted).not.toBe(stateB.stats.runsCompleted);
    expect(stateA.onboarding.completed).not.toBe(stateB.onboarding.completed);
    expect(stateA.unlockedTurretIds).not.toEqual(stateB.unlockedTurretIds);
    expect(stateA.unlockedCardIds).not.toEqual(stateB.unlockedCardIds);

    // Reload both from storage and assert identical SimOptions + bit-identical replay
    const reloadedForward = new MetaProgressionStore(storageForward);
    const reloadedReverse = new MetaProgressionStore(storageReverse);

    const optsForward = reloadedForward.buildSimOptions();
    const optsReverse = reloadedReverse.buildSimOptions();
    expect(optsReverse).toEqual(optsForward);

    const runForward = runReplayFromOptions(20262002, optsForward, 2400, { totalTides: 2 }, 180);
    const runReverse = runReplayFromOptions(20262002, optsReverse, 2400, { totalTides: 2 }, 180);
    assertTracesBitIdentical(runReverse, runForward, 'unlock-order-invariance');
    expect(runForward.ruleCardDraftCount).toBeGreaterThanOrEqual(1);
    expect(runForward.killCount).toBeGreaterThan(5);
  });

  it('3. Legacy v0 migration -> replay parity against equivalent native v2 save', () => {
    const storageLegacy = createMemoryStorage();
    const legacyV0Payload = {
      currency: 320,
      lifetimeAsh: 950,
      selectedTurret: 'mawbore',
      unlockedTurrets: ['ashrain', 'mawbore', 'ridgebreaker', 'not_a_real_turret'],
      unlockedCards: [
        '  chassis-cold-bore-chamber  ',
        'survival-recoil-bulwark',
        'chassis-cold-bore-chamber',
        'legacy-unknown-card-99',
        '   ',
        'invalid card id!',
      ],
      bonuses: {
        hull_reinforce: 2,
        barrel_calibration: 3,
        cooling_manifold: 1,
        ash_salvage: 2,
      },
      tutorialCompleted: true,
    };
    storageLegacy.setItem(META_SAVE_KEY, JSON.stringify(legacyV0Payload));

    const migratedStore = new MetaProgressionStore(storageLegacy);
    expect(migratedStore.getLoadStatus()).toBe('migrated');
    expect(migratedStore.getState().selectedTurretId).toBe('mawbore');
    expect(migratedStore.getState().onboarding.completed).toBe(true);

    // Reloading the migrated save must report 'ok'
    const migratedReloaded = new MetaProgressionStore(storageLegacy);
    expect(migratedReloaded.getLoadStatus()).toBe('ok');

    // Equivalent native v2 store
    const storageNative = createMemoryStorage();
    const nativeStore = new MetaProgressionStore(storageNative);
    nativeStore.resetForTesting({ ash: 10_000 });
    expect(nativeStore.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(nativeStore.purchaseTurret('mawbore').ok).toBe(true);
    expect(nativeStore.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(nativeStore.purchaseCard('survival-recoil-bulwark').ok).toBe(true);
    purchaseBonusToLevel(nativeStore, 'hull_reinforce', 2);
    purchaseBonusToLevel(nativeStore, 'barrel_calibration', 3);
    purchaseBonusToLevel(nativeStore, 'cooling_manifold', 1);
    purchaseBonusToLevel(nativeStore, 'ash_salvage', 2);
    expect(nativeStore.selectTurret('mawbore').ok).toBe(true);
    nativeStore.completeOnboarding();

    expect(migratedStore.buildSimOptions()).toEqual(nativeStore.buildSimOptions());
    expect(migratedReloaded.buildSimOptions()).toEqual(nativeStore.buildSimOptions());

    const seed = 20263003;
    const runMigrated = runReplayFromOptions(
      seed,
      migratedStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    const runMigratedReloaded = runReplayFromOptions(
      seed,
      migratedReloaded.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    const runNative = runReplayFromOptions(
      seed,
      nativeStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );

    assertTracesBitIdentical(runMigrated, runNative, 'legacy-v0-vs-native-v2');
    assertTracesBitIdentical(runMigratedReloaded, runNative, 'legacy-v0-reloaded-vs-native-v2');
    expect(runNative.ruleCardDraftCount).toBeGreaterThanOrEqual(1);
    expect(runNative.killCount).toBeGreaterThan(5);
  });

  it('4. Backup failover (recovered_from_backup) -> replay parity vs pre-corruption run', () => {
    const storage = createMemoryStorage();
    const originalStore = new MetaProgressionStore(storage);
    originalStore.resetForTesting({ ash: 10_000 });
    expect(originalStore.purchaseTurret('ridgebreaker').ok).toBe(true);
    expect(originalStore.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(originalStore.purchaseCard('tide-glass-bounty').ok).toBe(true);
    purchaseBonusToLevel(originalStore, 'hull_reinforce', 3);
    purchaseBonusToLevel(originalStore, 'barrel_calibration', 2);
    purchaseBonusToLevel(originalStore, 'cooling_manifold', 2);
    purchaseBonusToLevel(originalStore, 'ash_salvage', 1);
    expect(originalStore.selectTurret('ridgebreaker').ok).toBe(true);

    const seed = 20264004;
    const preCorruptRun = runReplayFromOptions(
      seed,
      originalStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );

    const rawBackupBefore = storage.getItem(META_SAVE_BACKUP_KEY);
    expect(rawBackupBefore).not.toBeNull();

    // Tamper primary key checksum & payload while leaving valid .bak intact
    const primaryParsed = JSON.parse(storage.getItem(META_SAVE_KEY)!) as {
      v: number;
      checksum: string;
      payload: Record<string, unknown>;
    };
    const tamperedPrimary = JSON.stringify({
      ...primaryParsed,
      payload: {
        ...primaryParsed.payload,
        ash: 999_999,
        selectedTurretId: 'ashrain',
      },
      // stale checksum -> tampered!
    });
    storage.setItem(META_SAVE_KEY, tamperedPrimary);

    const recoveredStore = new MetaProgressionStore(storage);
    expect(recoveredStore.getLoadStatus()).toBe('recovered_from_backup');
    expect(recoveredStore.getState()).toEqual(originalStore.getState());

    const recoveredRun = runReplayFromOptions(
      seed,
      recoveredStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    assertTracesBitIdentical(recoveredRun, preCorruptRun, 'recovered-from-backup');

    // Subsequent reload after healing reports 'ok' and stays bit-identical
    const healedStore = new MetaProgressionStore(storage);
    expect(healedStore.getLoadStatus()).toBe('ok');
    const healedRun = runReplayFromOptions(
      seed,
      healedStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    assertTracesBitIdentical(healedRun, preCorruptRun, 'post-heal-ok');
    expect(preCorruptRun.ruleCardDraftCount).toBeGreaterThanOrEqual(1);
    expect(preCorruptRun.killCount).toBeGreaterThan(5);
  });

  it('5. Corrupt-repair (repaired_corrupt) idempotency -> repaired in-memory === reloaded ok === readOnly: true', () => {
    const corruptPayload = {
      schemaVersion: 2,
      ash: 420.8,
      totalAshEarned: 150, // lower than ash -> repaired to >= ash
      selectedTurretId: 'cinderlob',
      unlockedTurretIds: ['ashrain', 'cinderlob', 'bogus_turret'],
      unlockedCardIds: [
        '  ballistics-shrapnel-deathburst ',
        'ballistics-shrapnel-deathburst',
        42,
        null,
        'invalid card with spaces!',
      ],
      bonusLevels: {
        hull_reinforce: 2.9, // float -> truncated to 2
        barrel_calibration: -4, // negative -> fallback 0
        cooling_manifold: 99, // over-cap -> clamped to 5
        ash_salvage: 1.7, // float -> truncated to 1
      },
      stats: {
        runsCompleted: 3,
        victories: 5, // victories > runsCompleted -> repaired
        bestTide: 8,
        totalKills: 120,
      },
      onboarding: {
        completed: 'not-a-bool',
      },
    };
    const brokenPrimary = JSON.stringify({
      v: 2,
      checksum: 'deadbeef',
      payload: corruptPayload,
    });
    const brokenBackup = '{truncated-json-backup';

    const storageWritable = createMemoryStorage([
      [META_SAVE_KEY, brokenPrimary],
      [META_SAVE_BACKUP_KEY, brokenBackup],
    ]);
    const storageReadOnly = storageWritable.clone();

    // 1. readOnly: true repairs in memory without modifying storage
    const readOnlyStore = new MetaProgressionStore(storageReadOnly, { readOnly: true });
    expect(readOnlyStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(storageReadOnly.getItem(META_SAVE_KEY)).toBe(brokenPrimary);
    expect(storageReadOnly.getItem(META_SAVE_BACKUP_KEY)).toBe(brokenBackup);

    // 2. Writable store repairs in memory and persists repaired v2 envelope
    const repairedStore = new MetaProgressionStore(storageWritable);
    expect(repairedStore.getLoadStatus()).toBe('repaired_corrupt');
    expect(repairedStore.getState().selectedTurretId).toBe('cinderlob');
    expect(repairedStore.getState().bonusLevels).toEqual({
      hull_reinforce: 2,
      barrel_calibration: 0,
      cooling_manifold: 5,
      ash_salvage: 1,
    });

    // 3. Reloading persisted repaired save reports 'ok'
    const reloadedStore = new MetaProgressionStore(storageWritable);
    expect(reloadedStore.getLoadStatus()).toBe('ok');
    expect(reloadedStore.getState()).toEqual(repairedStore.getState());
    expect(readOnlyStore.getState()).toEqual(repairedStore.getState());

    const seed = 20265005;
    const runRepaired = runReplayFromOptions(
      seed,
      repairedStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    const runReloaded = runReplayFromOptions(
      seed,
      reloadedStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    const runReadOnly = runReplayFromOptions(
      seed,
      readOnlyStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );

    assertTracesBitIdentical(runReloaded, runRepaired, 'repaired-vs-reloaded-ok');
    assertTracesBitIdentical(runReadOnly, runRepaired, 'repaired-vs-readOnly');
    expect(runRepaired.ruleCardDraftCount).toBeGreaterThanOrEqual(1);
    expect(runRepaired.killCount).toBeGreaterThan(5);
  });

  it('6. Future-schema v: 3 & v: 2-wrapped-schemaVersion: 3 saves preserve raw future save and match native v2 replay hashes', () => {
    // Native v2 reference store
    const storageNative = createMemoryStorage();
    const nativeStore = new MetaProgressionStore(storageNative);
    nativeStore.resetForTesting({ ash: 10_000 });
    expect(nativeStore.purchaseTurret('tidereel').ok).toBe(true);
    expect(nativeStore.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(nativeStore.purchaseCard('tide-glass-bounty').ok).toBe(true);
    purchaseBonusToLevel(nativeStore, 'hull_reinforce', 4);
    purchaseBonusToLevel(nativeStore, 'barrel_calibration', 2);
    purchaseBonusToLevel(nativeStore, 'cooling_manifold', 3);
    purchaseBonusToLevel(nativeStore, 'ash_salvage', 2);
    expect(nativeStore.selectTurret('tidereel').ok).toBe(true);

    const futurePayload = {
      schemaVersion: 3,
      ash: 615,
      totalAshEarned: 2400,
      selectedTurretId: 'tidereel',
      unlockedTurretIds: ['ashrain', 'tidereel', 'future_rail_titan'],
      unlockedCardIds: [
        ...STARTER_CARD_IDS,
        'chassis-cold-bore-chamber',
        'tide-glass-bounty',
        'future-orbital-beam-v3',
        'future-plasma-halo-v3',
      ],
      bonusLevels: {
        hull_reinforce: 4,
        barrel_calibration: 2,
        cooling_manifold: 3,
        ash_salvage: 2,
        future_overclock_core: 3,
      },
      stats: {
        runsCompleted: 9,
        victories: 4,
        bestTide: 18,
        totalKills: 1820,
      },
      onboarding: {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
      futureSeasonMeta: {
        seasonId: 's3-emberfall',
        prestigeRank: 7,
      },
    };
    const futureChecksum = computeMetaChecksum(futurePayload);

    // 6A: Envelope v: 3
    const rawEnvelopeV3 = JSON.stringify({
      v: 3,
      checksum: futureChecksum,
      payload: futurePayload,
    });
    const storageV3 = createMemoryStorage([[META_SAVE_KEY, rawEnvelopeV3]]);
    const storeV3 = new MetaProgressionStore(storageV3);
    expect(storeV3.getLoadStatus()).toBe('ok');
    expect(storageV3.getItem(META_SAVE_KEY)).toBe(rawEnvelopeV3);
    expect(storageV3.getItem(META_SAVE_BACKUP_KEY)).toBe(rawEnvelopeV3);

    // 6B: Envelope v: 2 wrapping schemaVersion: 3 payload
    const rawEnvelopeV2WrappedV3 = JSON.stringify({
      v: 2,
      checksum: futureChecksum,
      payload: futurePayload,
    });
    const storageV2WrappedV3 = createMemoryStorage([[META_SAVE_KEY, rawEnvelopeV2WrappedV3]]);
    const storeV2WrappedV3 = new MetaProgressionStore(storageV2WrappedV3);
    expect(storeV2WrappedV3.getLoadStatus()).toBe('ok');
    expect(storageV2WrappedV3.getItem(META_SAVE_KEY)).toBe(rawEnvelopeV2WrappedV3);
    expect(storageV2WrappedV3.getItem(META_SAVE_BACKUP_KEY)).toBe(rawEnvelopeV2WrappedV3);

    expect(storeV3.buildSimOptions()).toEqual(nativeStore.buildSimOptions());
    expect(storeV2WrappedV3.buildSimOptions()).toEqual(nativeStore.buildSimOptions());

    const seed = 20266006;
    const runNative = runReplayFromOptions(
      seed,
      nativeStore.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    const runV3 = runReplayFromOptions(
      seed,
      storeV3.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );
    const runV2WrappedV3 = runReplayFromOptions(
      seed,
      storeV2WrappedV3.buildSimOptions(),
      2400,
      { totalTides: 2 },
      180,
    );

    assertTracesBitIdentical(runV3, runNative, 'future-v3-vs-native-v2');
    assertTracesBitIdentical(runV2WrappedV3, runNative, 'future-v2-wrapped-v3-vs-native-v2');
    expect(runNative.ruleCardDraftCount).toBeGreaterThanOrEqual(1);
    expect(runNative.killCount).toBeGreaterThan(5);
  });

  it('7. Cross-tab syncFromStorage() -> Tab A, Tab B, and fresh Tab C produce bit-identical replay hashes', () => {
    const sharedStorage = createMemoryStorage();
    const tabA = new MetaProgressionStore(sharedStorage);
    tabA.resetForTesting({ ash: 3_000 });

    const tabB = new MetaProgressionStore(sharedStorage);
    expect(tabB.getLoadStatus()).toBe('ok');

    // Tab B mutates shared storage with turret, card, and bonus purchases
    expect(tabB.purchaseTurret('cinderlob').ok).toBe(true);
    expect(tabB.purchaseCard('survival-recoil-bulwark').ok).toBe(true);
    purchaseBonusToLevel(tabB, 'hull_reinforce', 2);
    purchaseBonusToLevel(tabB, 'barrel_calibration', 2);
    purchaseBonusToLevel(tabB, 'cooling_manifold', 1);
    expect(tabB.selectTurret('cinderlob').ok).toBe(true);

    // Tab A is stale until syncFromStorage()
    expect(tabA.getState().selectedTurretId).toBe('ashrain');
    expect(tabA.syncFromStorage()).toBe(true);
    expect(tabA.getState()).toEqual(tabB.getState());

    // Fresh Tab C boots directly from shared storage
    const tabC = new MetaProgressionStore(sharedStorage);
    expect(tabC.getLoadStatus()).toBe('ok');
    expect(tabC.getState()).toEqual(tabB.getState());

    const seed = 20267007;
    const runA = runReplayFromOptions(seed, tabA.buildSimOptions(), 2400, { totalTides: 2 }, 180);
    const runB = runReplayFromOptions(seed, tabB.buildSimOptions(), 2400, { totalTides: 2 }, 180);
    const runC = runReplayFromOptions(seed, tabC.buildSimOptions(), 2400, { totalTides: 2 }, 180);

    assertTracesBitIdentical(runA, runB, 'tabA-vs-tabB');
    assertTracesBitIdentical(runC, runB, 'tabC-vs-tabB');
    expect(runB.ruleCardDraftCount).toBeGreaterThanOrEqual(1);
    expect(runB.killCount).toBeGreaterThan(5);
  });

  it('8. Mid-run JSON/structuredClone snapshot replay under buildSimOptions() for cinderlob & tidereel (Boss, burnZones, deployables, upgradeChoices) continues bit-identically for 300+ ticks with zero leaked gated cards', () => {
    const unlockedGatedId = 'chassis-cold-bore-chamber';
    const stillLockedGatedIds = GATED_CARD_LIST.filter((id) => id !== unlockedGatedId);
    expect(stillLockedGatedIds.length).toBe(3);

    for (const turretId of ['cinderlob', 'tidereel'] as const) {
      const storage = createMemoryStorage();
      const store = new MetaProgressionStore(storage);
      store.resetForTesting({ ash: 10_000 });
      expect(store.purchaseTurret(turretId).ok).toBe(true);
      expect(store.purchaseCard(unlockedGatedId).ok).toBe(true);
      purchaseBonusToLevel(store, 'hull_reinforce', 3);
      purchaseBonusToLevel(store, 'barrel_calibration', 3);
      purchaseBonusToLevel(store, 'cooling_manifold', 2);
      expect(store.selectTurret(turretId).ok).toBe(true);

      const opts = store.buildSimOptions();
      // 8A. Mid-combat Boss snapshot (startTide: 5 hits Tidebringer Boss + expansionMods.poolCardIds)
      const combatSim = createSimState(turretId === 'cinderlob' ? 20268001 : 20268002, {
        ...opts,
        startTide: 5,
        totalTides: 6,
      });

      // Ensure arc-pylon expansion card is active so firing naturally spawns deployables in combat
      if (!combatSim.appliedUpgrades.includes('ballistics-arc-pylon-beacon')) {
        expect(
          applyUpgradeCard(combatSim, 'ballistics-arc-pylon-beacon', opts.upgradeCards),
        ).toBe(true);
      }

      // Advance Boss combat until Boss is live, deployables are active, and (for cinderlob) burnZones exist
      let snapshotTick = -1;
      for (let t = 0; t < 900; t += 1) {
        const input: SimInput = {
          ...scriptedInputForState(combatSim, t),
          holdFire: true,
          throttleTier: t % 60 === 0 ? 3 : undefined,
        };
        stepSim(combatSim, input);

        const hasBoss = combatSim.ashers.some((a) => a.isBoss === true && a.hp > 0);
        const hasDeployable = combatSim.deployables.length > 0;
        const hasBurnZone = combatSim.burnZones.length > 0;
        if (
          combatSim.phase === 'combat' &&
          hasBoss &&
          hasDeployable &&
          (turretId !== 'cinderlob' || hasBurnZone)
        ) {
          snapshotTick = t;
          break;
        }
      }

      expect(snapshotTick, `${turretId}: must reach rich Boss + deployable state`).toBeGreaterThan(
        0,
      );
      expect(combatSim.ashers.some((a) => a.isBoss === true && a.hp > 0)).toBe(true);
      expect(combatSim.deployables.length).toBeGreaterThan(0);
      if (turretId === 'cinderlob') {
        expect(combatSim.burnZones.length).toBeGreaterThan(0);
      }

      const hashAtSnapshot = hashSimState(combatSim);
      const combatSnapshotSimTick = combatSim.tick;
      const jsonClone = JSON.parse(JSON.stringify(combatSim)) as SimState;
      const structClone = structuredClone(combatSim);

      expect(hashSimState(jsonClone)).toBe(hashAtSnapshot);
      expect(hashSimState(structClone)).toBe(hashAtSnapshot);

      // Step original, JSON clone, and structuredClone identically for 320 ticks (> 300 ticks)
      const CONTINUE_TICKS = 320;
      for (let k = 0; k < CONTINUE_TICKS; k += 1) {
        const t = snapshotTick + 1 + k;
        const input = scriptedInputForState(combatSim, t);
        stepSim(combatSim, input);
        stepSim(jsonClone, input);
        stepSim(structClone, input);
        const expectedHash = hashSimState(combatSim);
        expect(hashSimState(jsonClone), `${turretId} jsonClone tick +${k}`).toBe(expectedHash);
        expect(hashSimState(structClone), `${turretId} structClone tick +${k}`).toBe(expectedHash);
      }
      expect(
        combatSim.tick - combatSnapshotSimTick,
        `${turretId}: 8A must actively advance >= 300 ticks past snapshot`,
      ).toBeGreaterThanOrEqual(300);
      expect(combatSim.phase, `${turretId}: 8A must not stall in victory`).not.toBe('victory');
      expect(combatSim.phase, `${turretId}: 8A must not stall in defeat`).not.toBe('defeat');

      // Verify zero locked META_GATED_CARD_IDS leak on clones across repeated rolls
      for (const clone of [jsonClone, structClone]) {
        const reconstructedIds = new Set(resolveRegisteredCardPool(clone).map((c) => c.id));
        expect(reconstructedIds.size).toBe(opts.upgradeCards.length);
        for (const lockedId of stillLockedGatedIds) {
          expect(reconstructedIds.has(lockedId)).toBe(false);
        }
        const probe = structuredClone(clone);
        probe.tide = 10;
        for (let trial = 0; trial < 20; trial += 1) {
          const choices = rollUpgradeChoices(probe, 3);
          for (const choice of choices) {
            expect(stillLockedGatedIds).not.toContain(choice.id);
          }
        }
      }

      // 8B. Mid-draft upgradeChoices snapshot -> pick card -> continue 320 ticks
      const draftSim = createSimState(turretId === 'cinderlob' ? 20268101 : 20268102, {
        ...opts,
        totalTides: 4,
      });
      let reachedRuleDraft = false;
      let draftTick = 0;
      for (let t = 0; t < 2400; t += 1) {
        if (
          draftSim.phase === 'upgrade' &&
          draftSim.activeDraftKind === 'rule_card' &&
          draftSim.upgradeChoices.length > 0
        ) {
          reachedRuleDraft = true;
          draftTick = t;
          break;
        }
        stepSim(draftSim, scriptedInputForState(draftSim, t));
      }
      expect(reachedRuleDraft, `${turretId}: must reach rule_card upgradeChoices`).toBe(true);
      expect(draftSim.upgradeChoices.length).toBeGreaterThanOrEqual(3);
      for (const choice of draftSim.upgradeChoices) {
        expect(stillLockedGatedIds).not.toContain(choice.id);
      }

      const draftSnapshotSimTick = draftSim.tick;
      const draftJsonClone = JSON.parse(JSON.stringify(draftSim)) as SimState;
      const draftStructClone = structuredClone(draftSim);
      expect(hashSimState(draftJsonClone)).toBe(hashSimState(draftSim));
      expect(hashSimState(draftStructClone)).toBe(hashSimState(draftSim));

      // Pick choice[draftTick % state.upgradeChoices.length] on all three and continue stepping 320 ticks
      for (let k = 0; k < CONTINUE_TICKS; k += 1) {
        const t = draftTick + k;
        const input = scriptedInputForState(draftSim, t);
        stepSim(draftSim, input);
        stepSim(draftJsonClone, input);
        stepSim(draftStructClone, input);
        const expectedHash = hashSimState(draftSim);
        expect(hashSimState(draftJsonClone), `${turretId} draft jsonClone +${k}`).toBe(
          expectedHash,
        );
        expect(hashSimState(draftStructClone), `${turretId} draft structClone +${k}`).toBe(
          expectedHash,
        );
        if (draftJsonClone.phase === 'upgrade' && draftJsonClone.activeDraftKind === 'rule_card') {
          for (const choice of draftJsonClone.upgradeChoices) {
            expect(stillLockedGatedIds).not.toContain(choice.id);
          }
        }
      }
      expect(
        draftSim.tick - draftSnapshotSimTick,
        `${turretId}: 8B must actively advance >= 300 ticks past draft snapshot`,
      ).toBeGreaterThanOrEqual(300);
      expect(draftSim.phase, `${turretId}: 8B must not stall in victory`).not.toBe('victory');
      expect(draftSim.phase, `${turretId}: 8B must not stall in defeat`).not.toBe('defeat');
      expect(
        draftSim.appliedUpgrades.length,
        `${turretId}: 8B must apply at least 1 rule_card upgrade`,
      ).toBeGreaterThanOrEqual(1);
      expect(
        draftSim.tide,
        `${turretId}: 8B must advance to Tide >= 2 after picking draft`,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('9. Interleaved multi-store / multi-turret execution (cinderlob + tidereel) matches sequential execution with zero scratch-buffer cross-contamination', () => {
    const storage1 = createMemoryStorage();
    const store1 = new MetaProgressionStore(storage1);
    store1.resetForTesting({ ash: 10_000 });
    expect(store1.purchaseTurret('cinderlob').ok).toBe(true);
    expect(store1.purchaseCard('chassis-cold-bore-chamber').ok).toBe(true);
    expect(store1.purchaseCard('ballistics-shrapnel-deathburst').ok).toBe(true);
    purchaseBonusToLevel(store1, 'hull_reinforce', 3);
    purchaseBonusToLevel(store1, 'barrel_calibration', 2);
    purchaseBonusToLevel(store1, 'cooling_manifold', 2);
    expect(store1.selectTurret('cinderlob').ok).toBe(true);

    const storage2 = createMemoryStorage();
    const store2 = new MetaProgressionStore(storage2);
    store2.resetForTesting({ ash: 10_000 });
    expect(store2.purchaseTurret('tidereel').ok).toBe(true);
    expect(store2.purchaseCard('survival-recoil-bulwark').ok).toBe(true);
    purchaseBonusToLevel(store2, 'hull_reinforce', 1);
    purchaseBonusToLevel(store2, 'barrel_calibration', 4);
    purchaseBonusToLevel(store2, 'cooling_manifold', 3);
    expect(store2.selectTurret('tidereel').ok).toBe(true);

    const opts1 = store1.buildSimOptions();
    const opts2 = store2.buildSimOptions();
    const TICKS = 540;
    const SEED_1 = 20269001;
    const SEED_2 = 20269002;

    // Sequential baseline (using startTide: 5 so both hit Boss + expansion mechanics & scratch buffers)
    const seq1 = createSimState(SEED_1, { ...opts1, startTide: 5, totalTides: 6 });
    const seq2 = createSimState(SEED_2, { ...opts2, startTide: 5, totalTides: 6 });
    const seqHashes1: string[] = [hashSimState(seq1)];
    const seqHashes2: string[] = [hashSimState(seq2)];
    let fires1 = 0;
    let fires2 = 0;
    let hits1 = 0;
    let hits2 = 0;

    for (let t = 0; t < TICKS; t += 1) {
      const evs = stepSim(seq1, scriptedInputForState(seq1, t));
      seqHashes1.push(hashSimState(seq1));
      for (const ev of evs) {
        if (ev.type === 'fire') fires1 += 1;
        else if (ev.type === 'hit') hits1 += 1;
      }
    }
    for (let t = 0; t < TICKS; t += 1) {
      const evs = stepSim(seq2, scriptedInputForState(seq2, t));
      seqHashes2.push(hashSimState(seq2));
      for (const ev of evs) {
        if (ev.type === 'fire') fires2 += 1;
        else if (ev.type === 'hit') hits2 += 1;
      }
    }

    // Interleaved execution: alternate stepping sim1 and sim2 every single tick
    const int1 = createSimState(SEED_1, { ...opts1, startTide: 5, totalTides: 6 });
    const int2 = createSimState(SEED_2, { ...opts2, startTide: 5, totalTides: 6 });
    expect(hashSimState(int1)).toBe(seqHashes1[0]);
    expect(hashSimState(int2)).toBe(seqHashes2[0]);

    for (let t = 0; t < TICKS; t += 1) {
      stepSim(int1, scriptedInputForState(int1, t));
      stepSim(int2, scriptedInputForState(int2, t));
      expect(hashSimState(int1), `interleaved cinderlob tick ${t + 1}`).toBe(seqHashes1[t + 1]);
      expect(hashSimState(int2), `interleaved tidereel tick ${t + 1}`).toBe(seqHashes2[t + 1]);
    }

    // Non-vacuous guard (cinderlob is a slow-cadence AoE mortar; tidereel is boomerang)
    expect(fires1).toBeGreaterThanOrEqual(5);
    expect(hits1).toBeGreaterThan(5);
    expect(fires2).toBeGreaterThanOrEqual(10);
    expect(hits2).toBeGreaterThan(5);
  });

  it('10. [Finding #1 Regression] Base-only buildSimOptions(IMPLEMENTED_UPGRADE_CARDS) produces distinct tick-0 hashes for locked (16) vs unlocked (20) stores and never leaks 4 META_GATED_CARD_IDS across structuredClone/JSON round-trip', () => {
    // Verify baseline default createSimState(seed) & explicit UPGRADE_CARDS / IMPLEMENTED_UPGRADE_CARDS keep expansionMods undefined & identical hashes
    const SEED = 20261010;
    const defaultSim = createSimState(SEED);
    const explicitUpgradeCardsSim = createSimState(SEED, { upgradeCards: UPGRADE_CARDS });
    const explicitImplBaseSim = createSimState(SEED, {
      upgradeCards: IMPLEMENTED_UPGRADE_CARDS,
    });
    expect(defaultSim.expansionMods).toBeUndefined();
    expect(explicitUpgradeCardsSim.expansionMods).toBeUndefined();
    expect(explicitImplBaseSim.expansionMods).toBeUndefined();
    expect(hashSimState(explicitUpgradeCardsSim)).toBe(hashSimState(defaultSim));
    expect(hashSimState(explicitImplBaseSim)).toBe(hashSimState(defaultSim));

    // Locked fresh store -> 16 starter base cards only
    const lockedStore = new MetaProgressionStore(createMemoryStorage());
    const lockedBaseOpts = lockedStore.buildSimOptions(IMPLEMENTED_UPGRADE_CARDS);
    expect(lockedBaseOpts.upgradeCards.length).toBe(16);
    const expectedLockedIds = lockedBaseOpts.upgradeCards.map((c) => c.id);
    for (const gatedId of META_GATED_CARD_IDS) {
      expect(expectedLockedIds).not.toContain(gatedId);
    }
    for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
      expect(expectedLockedIds).not.toContain(expCard.id);
    }

    // Unlocked store with identical turret/bonuses -> all 20 base cards
    const unlockedStore = new MetaProgressionStore(createMemoryStorage());
    unlockedStore.resetForTesting({ ash: 5_000 });
    for (const gatedId of GATED_CARD_LIST) {
      expect(unlockedStore.purchaseCard(gatedId).ok).toBe(true);
    }
    const unlockedBaseOpts = unlockedStore.buildSimOptions(IMPLEMENTED_UPGRADE_CARDS);
    expect(unlockedBaseOpts.upgradeCards.length).toBe(20);
    expect(unlockedBaseOpts.turretSpec).toEqual(lockedBaseOpts.turretSpec);
    expect(unlockedBaseOpts.maxHp).toBe(lockedBaseOpts.maxHp);

    const lockedSim = createSimState(SEED, lockedBaseOpts);
    const unlockedSim = createSimState(SEED, unlockedBaseOpts);

    // 10A. Locked (16) vs unlocked (20) MUST NOT collide at tick 0!
    expect(hashSimState(lockedSim)).not.toBe(hashSimState(unlockedSim));
    // Unlocked full 20-card base pool matches default UPGRADE_CARDS -> expansionMods remains undefined
    expect(unlockedSim.expansionMods).toBeUndefined();
    // Locked 16-card filtered base pool persists poolCardIds
    expect(lockedSim.expansionMods?.poolCardIds).toEqual(expectedLockedIds);

    // 10B. structuredClone & JSON round-trip preserve exact 16-card locked pool with ZERO leakage of the 4 gated cards
    const structCloned = structuredClone(lockedSim);
    const jsonCloned = JSON.parse(JSON.stringify(lockedSim)) as SimState;

    expect(hashSimState(structCloned)).toBe(hashSimState(lockedSim));
    expect(hashSimState(jsonCloned)).toBe(hashSimState(lockedSim));

    expect(resolveRegisteredCardPool(structCloned).map((c) => c.id)).toEqual(expectedLockedIds);
    expect(resolveRegisteredCardPool(jsonCloned).map((c) => c.id)).toEqual(expectedLockedIds);

    // Exhaustive roll at high tide on clones MUST NOT emit any of the 4 META_GATED_CARD_IDS
    for (const clone of [structuredClone(structCloned), structuredClone(jsonCloned)]) {
      clone.tide = 10;
      const allRolled = rollUpgradeChoices(clone, ALL_IMPLEMENTED_UPGRADE_CARDS.length);
      const rolledIds = new Set(allRolled.map((c) => c.id));
      for (const gatedId of META_GATED_CARD_IDS) {
        expect(rolledIds.has(gatedId), `leaked gated card ${gatedId} after clone`).toBe(false);
      }
      for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
        expect(rolledIds.has(expCard.id), `leaked expansion card ${expCard.id} after clone`).toBe(
          false,
        );
      }
      // Repeat 30 random 3-card drafts as well
      for (let trial = 0; trial < 30; trial += 1) {
        const draft = rollUpgradeChoices(clone, 3);
        for (const choice of draft) {
          expect(META_GATED_CARD_IDS.has(choice.id)).toBe(false);
        }
      }
    }

    // 10C. Full multi-tide replay through Tide-1 rule_card draft -> Tide-2 stays bit-identical across original, structuredClone, and JSON clone
    const replayOrig = createSimState(SEED, { ...lockedBaseOpts, totalTides: 2 });
    const replayStruct = structuredClone(replayOrig);
    const replayJson = JSON.parse(JSON.stringify(replayOrig)) as SimState;
    let sawRuleDraft = false;
    let postDraftTicks = 0;

    for (let t = 0; t < 2400; t += 1) {
      if (replayOrig.phase === 'upgrade' && replayOrig.activeDraftKind === 'rule_card') {
        sawRuleDraft = true;
        for (const c of replayOrig.upgradeChoices) {
          expect(META_GATED_CARD_IDS.has(c.id)).toBe(false);
        }
        for (const c of replayStruct.upgradeChoices) {
          expect(META_GATED_CARD_IDS.has(c.id)).toBe(false);
        }
        for (const c of replayJson.upgradeChoices) {
          expect(META_GATED_CARD_IDS.has(c.id)).toBe(false);
        }
      }

      const input = scriptedInputForState(replayOrig, t);
      stepSim(replayOrig, input);
      stepSim(replayStruct, input);
      stepSim(replayJson, input);

      const expectedHash = hashSimState(replayOrig);
      expect(hashSimState(replayStruct), `base-only structClone tick ${t + 1}`).toBe(expectedHash);
      expect(hashSimState(replayJson), `base-only jsonClone tick ${t + 1}`).toBe(expectedHash);

      if (replayOrig.phase === 'victory' || replayOrig.phase === 'defeat') {
        break;
      }
      if (sawRuleDraft && replayOrig.phase === 'combat') {
        postDraftTicks += 1;
        if (postDraftTicks >= 240) {
          break;
        }
      }
    }
    expect(sawRuleDraft).toBe(true);
  });

  it('11. [P1 Regression] Explicit empty card pool (upgradeCards: [], registerUpgradeCards(state, []), and lockedStore.buildSimOptions(onlyLockedGatedCards)) hashes distinctly, survives structuredClone/JSON round-trip, falls back to field_tuning on Tide 1 clear, and leaks zero gated cards', () => {
    const SEED = 20261111;
    const defaultSim = createSimState(SEED);
    const defaultHash = hashSimState(defaultSim);

    // 11A. createSimState(seed, { upgradeCards: [] })
    const emptyOptsSim = createSimState(SEED, { upgradeCards: [] });
    expect(emptyOptsSim.expansionMods?.emptyCardPool).toBe(true);
    expect(emptyOptsSim.expansionMods?.poolCardIds).toEqual([]);
    expect(hashSimState(emptyOptsSim)).not.toBe(defaultHash);
    expect(resolveRegisteredCardPool(emptyOptsSim)).toEqual([]);
    expect(countEligibleUpgrades(emptyOptsSim)).toBe(0);
    expect(rollUpgradeChoices(emptyOptsSim, 3)).toEqual([]);
    expect(resolveDraftOfferKind(emptyOptsSim)).toBe('field_tuning');

    // 11B. Direct registerUpgradeCards(state, []) matches createSimState(seed, { upgradeCards: [] })
    const directEmptySim = createSimState(SEED);
    registerUpgradeCards(directEmptySim, []);
    expect(directEmptySim.expansionMods?.emptyCardPool).toBe(true);
    expect(directEmptySim.expansionMods?.poolCardIds).toEqual([]);
    expect(hashSimState(directEmptySim)).toBe(hashSimState(emptyOptsSim));
    expect(hashSimState(directEmptySim)).not.toBe(defaultHash);

    // Clones of both preserve explicit empty card pool
    for (const src of [emptyOptsSim, directEmptySim]) {
      const structClone = structuredClone(src);
      const jsonClone = JSON.parse(JSON.stringify(src)) as SimState;
      for (const clone of [structClone, jsonClone]) {
        expect(hashSimState(clone)).toBe(hashSimState(src));
        expect(resolveRegisteredCardPool(clone)).toEqual([]);
        expect(countEligibleUpgrades(clone)).toBe(0);
        expect(resolveDraftOfferKind(clone)).toBe('field_tuning');
        const highTideProbe = structuredClone(clone);
        highTideProbe.tide = 10;
        expect(rollUpgradeChoices(highTideProbe, 3)).toEqual([]);
      }
    }

    // Also handle non-empty array whose entries all lack valid string IDs
    const invalidOnlySim = createSimState(SEED);
    registerUpgradeCards(invalidOnlySim, [
      {} as unknown as (typeof UPGRADE_CARDS)[number],
      null as unknown as (typeof UPGRADE_CARDS)[number],
    ]);
    expect(invalidOnlySim.expansionMods?.emptyCardPool).toBe(true);
    expect(resolveRegisteredCardPool(invalidOnlySim)).toEqual([]);
    expect(resolveRegisteredCardPool(structuredClone(invalidOnlySim))).toEqual([]);

    // 11C. Locked store + onlyLockedGatedCards -> buildSimOptions() produces upgradeCards: []
    const onlyLockedGatedCards = UPGRADE_CARDS.filter((c) => META_GATED_CARD_IDS.has(c.id));
    expect(onlyLockedGatedCards.length).toBe(META_GATED_CARD_IDS.size);

    const lockedStore = new MetaProgressionStore(createMemoryStorage());
    const lockedEmptyOpts = lockedStore.buildSimOptions(onlyLockedGatedCards);
    expect(lockedEmptyOpts.upgradeCards).toEqual([]);

    const orig = createSimState(SEED, { ...lockedEmptyOpts, totalTides: 2 });
    const unlockedBaseline = createSimState(SEED, {
      ...lockedEmptyOpts,
      upgradeCards: UPGRADE_CARDS,
      totalTides: 2,
    });
    expect(hashSimState(orig)).not.toBe(hashSimState(unlockedBaseline));

    const structReplay = structuredClone(orig);
    const jsonReplay = JSON.parse(JSON.stringify(orig)) as SimState;
    expect(hashSimState(structReplay)).toBe(hashSimState(orig));
    expect(hashSimState(jsonReplay)).toBe(hashSimState(orig));
    expect(resolveRegisteredCardPool(structReplay)).toEqual([]);
    expect(resolveRegisteredCardPool(jsonReplay)).toEqual([]);

    // Step through Tide 1 clear -> MUST fall back to field_tuning with zero leaked gated cards & bit-identical hashes
    let sawFieldTuningFallback = false;
    let sawRuleCardDraft = false;
    let postDraftTicks = 0;

    for (let t = 0; t < 2400; t += 1) {
      if (orig.phase === 'upgrade') {
        if (orig.activeDraftKind === 'rule_card') {
          sawRuleCardDraft = true;
        }
        if (orig.activeDraftKind === 'field_tuning') {
          sawFieldTuningFallback = true;
        }
        for (const sim of [orig, structReplay, jsonReplay]) {
          expect(sim.activeDraftKind).toBe('field_tuning');
          expect(sim.upgradeChoices.length).toBeGreaterThan(0);
          for (const choice of sim.upgradeChoices) {
            expect(choice.kind).toBe('field_tuning');
            expect(META_GATED_CARD_IDS.has(choice.id)).toBe(false);
          }
        }
      }

      const input = scriptedInputForState(orig, t);
      stepSim(orig, input);
      stepSim(structReplay, input);
      stepSim(jsonReplay, input);

      const expectedHash = hashSimState(orig);
      expect(hashSimState(structReplay), `empty-pool structReplay tick ${t + 1}`).toBe(
        expectedHash,
      );
      expect(hashSimState(jsonReplay), `empty-pool jsonReplay tick ${t + 1}`).toBe(expectedHash);

      if (orig.phase === 'victory' || orig.phase === 'defeat') {
        break;
      }
      if (sawFieldTuningFallback && orig.phase === 'combat') {
        postDraftTicks += 1;
        if (postDraftTicks >= 240) {
          break;
        }
      }
    }

    expect(sawRuleCardDraft).toBe(false);
    expect(sawFieldTuningFallback).toBe(true);
    expect(orig.appliedUpgrades.length).toBeGreaterThanOrEqual(1);
    for (const appliedId of orig.appliedUpgrades) {
      expect(Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, appliedId)).toBe(false);
      expect(META_GATED_CARD_IDS.has(appliedId)).toBe(false);
    }
    expect(Object.keys(orig.ownedTuningCounts).length).toBeGreaterThanOrEqual(1);
    expect(orig.tide).toBeGreaterThanOrEqual(2);
  });

  it('12. [P2 Regression] Re-registration transitions (filtered->UPGRADE_CARDS, empty->UPGRADE_CARDS, expansion->filtered) and legacy missing/non-array poolCardIds clear cleanly without throwing or corrupting hashes', () => {
    const SEED = 20261212;
    const defaultSim = createSimState(SEED);
    const defaultHash = hashSimState(defaultSim);
    const defaultIds = UPGRADE_CARDS.map((c) => c.id);
    const filteredBase = UPGRADE_CARDS.filter((c) => !META_GATED_CARD_IDS.has(c.id));
    const filteredIds = filteredBase.map((c) => c.id);

    // 12A. filtered base -> UPGRADE_CARDS returns bit-identical hash to fresh createSimState(seed)
    const filteredToDefault = createSimState(SEED, { upgradeCards: filteredBase });
    expect(hashSimState(filteredToDefault)).not.toBe(defaultHash);
    expect(filteredToDefault.expansionMods?.poolCardIds).toEqual(filteredIds);
    registerUpgradeCards(filteredToDefault, UPGRADE_CARDS);
    expect(filteredToDefault.expansionMods?.poolCardIds).toEqual([]);
    expect(filteredToDefault.expansionMods?.emptyCardPool).toBe(false);
    expect(hashSimState(filteredToDefault)).toBe(defaultHash);
    expect(resolveRegisteredCardPool(structuredClone(filteredToDefault)).map((c) => c.id)).toEqual(
      defaultIds,
    );

    // 12B. empty -> UPGRADE_CARDS clears emptyCardPool and returns bit-identical hash to fresh createSimState(seed)
    const emptyToDefault = createSimState(SEED, { upgradeCards: [] });
    expect(emptyToDefault.expansionMods?.emptyCardPool).toBe(true);
    expect(hashSimState(emptyToDefault)).not.toBe(defaultHash);
    registerUpgradeCards(emptyToDefault, UPGRADE_CARDS);
    expect(emptyToDefault.expansionMods?.emptyCardPool).toBe(false);
    expect(emptyToDefault.expansionMods?.poolCardIds).toEqual([]);
    expect(hashSimState(emptyToDefault)).toBe(defaultHash);
    expect(resolveRegisteredCardPool(structuredClone(emptyToDefault)).map((c) => c.id)).toEqual(
      defaultIds,
    );
    expect(
      resolveRegisteredCardPool(JSON.parse(JSON.stringify(emptyToDefault)) as SimState).map(
        (c) => c.id,
      ),
    ).toEqual(defaultIds);

    // 12C. expansion -> filtered base -> UPGRADE_CARDS preserves unrelated active expansionMods fields
    const expToFiltered = createSimState(SEED, { upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS });
    expToFiltered.expansionMods!.consecutiveNoExpansionDrafts = 2;
    registerUpgradeCards(expToFiltered, filteredBase);
    expect(expToFiltered.expansionMods?.poolCardIds).toEqual(filteredIds);
    expect(expToFiltered.expansionMods?.emptyCardPool).toBe(false);
    expect(expToFiltered.expansionMods?.consecutiveNoExpansionDrafts).toBe(2);
    expect(resolveRegisteredCardPool(structuredClone(expToFiltered)).map((c) => c.id)).toEqual(
      filteredIds,
    );

    registerUpgradeCards(expToFiltered, UPGRADE_CARDS);
    expect(expToFiltered.expansionMods).toBeDefined();
    expect(expToFiltered.expansionMods?.poolCardIds).toEqual([]);
    expect(expToFiltered.expansionMods?.emptyCardPool).toBe(false);
    expect(expToFiltered.expansionMods?.consecutiveNoExpansionDrafts).toBe(2);
    expect(resolveRegisteredCardPool(structuredClone(expToFiltered)).map((c) => c.id)).toEqual(
      defaultIds,
    );

    // 12D. Deserialized/legacy expansionMods with missing or non-array poolCardIds does NOT throw TypeError
    const legacyMissing = structuredClone(createSimState(SEED, { upgradeCards: filteredBase }));
    delete (legacyMissing.expansionMods as { poolCardIds?: string[] }).poolCardIds;
    legacyMissing.expansionMods!.emptyCardPool = true;
    expect(() => registerUpgradeCards(legacyMissing, UPGRADE_CARDS)).not.toThrow();
    expect(legacyMissing.expansionMods?.poolCardIds).toEqual([]);
    expect(legacyMissing.expansionMods?.emptyCardPool).toBe(false);
    expect(hashSimState(legacyMissing)).toBe(defaultHash);

    const legacyNull = structuredClone(createSimState(SEED, { upgradeCards: filteredBase }));
    (legacyNull.expansionMods as unknown as { poolCardIds: unknown }).poolCardIds = null;
    legacyNull.expansionMods!.emptyCardPool = true;
    expect(() => registerUpgradeCards(legacyNull, UPGRADE_CARDS)).not.toThrow();
    expect(legacyNull.expansionMods?.poolCardIds).toEqual([]);
    expect(legacyNull.expansionMods?.emptyCardPool).toBe(false);
    expect(hashSimState(legacyNull)).toBe(defaultHash);

    // Also test non-reference-equal default pool against non-array poolCardIds
    const legacyCorruptCopy = structuredClone(
      createSimState(SEED, { upgradeCards: filteredBase }),
    );
    (legacyCorruptCopy.expansionMods as unknown as { poolCardIds: unknown }).poolCardIds =
      'corrupt';
    legacyCorruptCopy.expansionMods!.emptyCardPool = true;
    expect(() => registerUpgradeCards(legacyCorruptCopy, [...UPGRADE_CARDS])).not.toThrow();
    expect(legacyCorruptCopy.expansionMods?.poolCardIds).toEqual([]);
    expect(legacyCorruptCopy.expansionMods?.emptyCardPool).toBe(false);
    expect(hashSimState(legacyCorruptCopy)).toBe(defaultHash);
  });

  it('13. [P2 Regression] Duplicate-ID base pool matches default UPGRADE_CARDS (undefined expansionMods & idempotent clone->re-register), while reordered base pool persists order & distinct hash', () => {
    const SEED = 20261313;
    const defaultSim = createSimState(SEED);
    const defaultHash = hashSimState(defaultSim);
    const defaultIds = UPGRADE_CARDS.map((c) => c.id);

    // 13A. Duplicate-ID base pool [...UPGRADE_CARDS, UPGRADE_CARDS[0]!]
    const dupBasePool = [...UPGRADE_CARDS, UPGRADE_CARDS[0]!];
    const dupSim = createSimState(SEED, { upgradeCards: dupBasePool });
    expect(dupSim.expansionMods).toBeUndefined();
    expect(hashSimState(dupSim)).toBe(defaultHash);
    expect(resolveRegisteredCardPool(dupSim).map((c) => c.id)).toEqual(defaultIds);

    // Idempotent across structuredClone -> re-register
    const dupClone = structuredClone(dupSim);
    expect(dupClone.expansionMods).toBeUndefined();
    expect(hashSimState(dupClone)).toBe(defaultHash);
    registerUpgradeCards(dupClone, dupBasePool);
    expect(dupClone.expansionMods).toBeUndefined();
    expect(hashSimState(dupClone)).toBe(defaultHash);
    expect(resolveRegisteredCardPool(structuredClone(dupClone)).map((c) => c.id)).toEqual(
      defaultIds,
    );

    // 13B. Reordered base pool [...UPGRADE_CARDS].reverse() persists exact order & distinct tick-0 hash
    const reversedBasePool = [...UPGRADE_CARDS].reverse();
    const reversedIds = reversedBasePool.map((c) => c.id);
    const revSim = createSimState(SEED, { upgradeCards: reversedBasePool });
    expect(revSim.expansionMods).toBeDefined();
    expect(revSim.expansionMods?.poolCardIds).toEqual(reversedIds);
    expect(revSim.expansionMods?.emptyCardPool).toBe(false);
    expect(hashSimState(revSim)).not.toBe(defaultHash);

    const revStructClone = structuredClone(revSim);
    const revJsonClone = JSON.parse(JSON.stringify(revSim)) as SimState;
    expect(hashSimState(revStructClone)).toBe(hashSimState(revSim));
    expect(hashSimState(revJsonClone)).toBe(hashSimState(revSim));
    expect(resolveRegisteredCardPool(revStructClone).map((c) => c.id)).toEqual(reversedIds);
    expect(resolveRegisteredCardPool(revJsonClone).map((c) => c.id)).toEqual(reversedIds);
  });

  it('14. [Hardening] Prototype/corrupted poolCardIds entries in deserialized snapshots are safely filtered without throwing or leaking prototype properties', () => {
    const SEED = 20261414;
    const baseWithMods = createSimState(SEED, { upgradeCards: [UPGRADE_CARDS[0]!] });

    // Deserialized clone (not in WeakMap) with prototype keys + non-strings + valid ID
    const mixedCorrupt = structuredClone(baseWithMods);
    (mixedCorrupt.expansionMods as unknown as { poolCardIds: unknown[] }).poolCardIds = [
      '__proto__',
      'toString',
      'constructor',
      'valueOf',
      'hasOwnProperty',
      null,
      undefined,
      42,
      {},
      'non-existent-card-id',
      'ballistics-trifurcate-prism',
      'ballistics-trifurcate-prism',
    ];

    let resolvedMixed: ReturnType<typeof resolveRegisteredCardPool> = [];
    expect(() => {
      resolvedMixed = resolveRegisteredCardPool(mixedCorrupt);
    }).not.toThrow();
    expect(resolvedMixed.map((c) => c.id)).toEqual(['ballistics-trifurcate-prism']);
    expect(resolvedMixed[0]).toBe(ALL_CARD_BY_ID['ballistics-trifurcate-prism']);
    expect(countEligibleUpgrades(mixedCorrupt)).toBe(1);
    expect(rollUpgradeChoices(mixedCorrupt, 3).map((c) => c.id)).toEqual([
      'ballistics-trifurcate-prism',
    ]);

    // Deserialized clone with ONLY prototype/corrupted entries safely resolves to [] without throwing,
    // leaking prototype properties, or leaking locked META_GATED_CARD_IDS via UPGRADE_CARDS fallback
    const allCorrupt = structuredClone(baseWithMods);
    (allCorrupt.expansionMods as unknown as { poolCardIds: unknown[] }).poolCardIds = [
      '__proto__',
      'toString',
      'constructor',
      null,
      42,
    ];
    let resolvedFallback: ReturnType<typeof resolveRegisteredCardPool> = [];
    expect(() => {
      resolvedFallback = resolveRegisteredCardPool(allCorrupt);
    }).not.toThrow();
    expect(resolvedFallback).toEqual([]);
    expect(countEligibleUpgrades(allCorrupt)).toBe(0);
    expect(rollUpgradeChoices(allCorrupt, 3)).toEqual([]);
    expect(resolveDraftOfferKind(allCorrupt)).toBe('field_tuning');
  });

  it('15. [P2-1 Regression] Prototype keys in deserialized appliedUpgrades do not throw TypeError in isCardEligible / countEligibleUpgrades / rollUpgradeChoices / resolveDraftOfferKind', () => {
    const SEED = 20261515;
    const baseSim = createSimState(SEED);
    const cleanClone = structuredClone(baseSim);
    const protoClone = structuredClone(baseSim);
    protoClone.appliedUpgrades.push('toString', 'constructor', 'valueOf', 'hasOwnProperty');

    let eligibleCount = -1;
    expect(() => {
      eligibleCount = countEligibleUpgrades(protoClone);
    }).not.toThrow();
    expect(eligibleCount).toBe(countEligibleUpgrades(cleanClone));
    expect(eligibleCount).toBeGreaterThan(0);

    let rolled: ReturnType<typeof rollUpgradeChoices> = [];
    expect(() => {
      rolled = rollUpgradeChoices(protoClone, 3);
    }).not.toThrow();
    expect(rolled).toEqual(rollUpgradeChoices(cleanClone, 3));
    expect(rolled.length).toBe(3);

    let offerKind: ReturnType<typeof resolveDraftOfferKind> = null;
    expect(() => {
      offerKind = resolveDraftOfferKind(protoClone);
    }).not.toThrow();
    expect(offerKind).toBe(resolveDraftOfferKind(cleanClone));
    expect(offerKind).toBe('rule_card');
  });

  it('16. [P2-2 Regression] Re-registering upgrade cards via registerUpgradeCards stays synced with engine blastRadius & split-projectile firing (no stale shadow WeakMap)', () => {
    const SEED = 20261616;
    const basePrism = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism');
    expect(basePrism).toBeDefined();

    const customSplitCard: UpgradeCardDef = {
      ...basePrism!,
      ruleHook: {
        ...basePrism!.ruleHook,
        effects: basePrism!.ruleHook.effects.map((eff) =>
          eff.kind === 'split_projectile'
            ? { ...eff, blastRadiusMultiplier: 0.4 }
            : eff,
        ),
      },
    };

    const mortarState = createSimState(SEED, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'test-mortar',
        delivery: 'delayed_mortar',
        blastRadius: 100,
        fuseSec: 0.35,
        fireRate: 2.0,
        heatPerShot: 5,
      },
      upgradeCards: [customSplitCard],
    });

    // Re-register canonical UPGRADE_CARDS (where ballistics-trifurcate-prism has blastRadiusMultiplier: 1)
    registerUpgradeCards(mortarState, UPGRADE_CARDS);
    expect(applyUpgradeCard(mortarState, 'ballistics-trifurcate-prism')).toBe(true);

    const clonedMortar = structuredClone(mortarState);

    // Effective blast radius must reflect the re-registered UPGRADE_CARDS (100), not stale customSplitCard (40)
    expect(getEffectiveTurretBlastRadius(mortarState)).toBe(100);
    expect(getEffectiveTurretBlastRadius(mortarState)).toBe(
      getEffectiveTurretBlastRadius(clonedMortar),
    );
    expect(hashSimState(mortarState)).toBe(hashSimState(clonedMortar));

    let fireEventsOrig = 0;
    let fireEventsClone = 0;
    const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
    for (let t = 0; t < 120; t += 1) {
      const input: SimInput = {
        aimX: roadMid,
        aimY: 320,
        holdFire: true,
      };
      const evOrig = stepSim(mortarState, input);
      const evClone = stepSim(clonedMortar, input);
      for (const e of evOrig) {
        if (e.type === 'fire') fireEventsOrig += 1;
      }
      for (const e of evClone) {
        if (e.type === 'fire') fireEventsClone += 1;
      }
      expect(hashSimState(mortarState), `mortar tick ${t + 1} hash mismatch`).toBe(
        hashSimState(clonedMortar),
      );
      expect(mortarState.projectiles.map((p) => p.blastRadius)).toEqual(
        clonedMortar.projectiles.map((p) => p.blastRadius),
      );
    }

    expect(fireEventsOrig).toBeGreaterThan(2);
    expect(fireEventsClone).toBe(fireEventsOrig);
  });

  it('17. [Wave-2 P1-3 Regression] Prototype keys do not leak from CARD_VISUAL_META_BY_ID in getCardVisualMeta, getActiveSynergyPartners, or rollUpgradeChoices', () => {
    expect(getCardVisualMeta('toString')).toBeUndefined();
    expect(getCardVisualMeta('constructor')).toBeUndefined();
    expect(getCardVisualMeta('__proto__')).toBeUndefined();
    expect(getCardVisualMeta('valueOf')).toBeUndefined();
    expect(getCardVisualMeta('chassis-kill-vent')).toBeDefined();

    expect(() => getActiveSynergyPartners('toString', ['chassis-kill-vent'])).not.toThrow();
    expect(getActiveSynergyPartners('toString', ['chassis-kill-vent'])).toEqual([]);
    expect(getActiveSynergyPartners('constructor', ['chassis-kill-vent'])).toEqual([]);
    expect(getActiveSynergyPartners('__proto__', ['chassis-kill-vent'])).toEqual([]);

    const baseExpCard = EXPANSION_IMPLEMENTED_CARDS[0]!;
    const customProtoIdCard = {
      ...baseExpCard,
      id: 'toString',
      rarity: 'rare' as const,
      archetype: 'blast' as const,
      oneLiner: 'x',
      draftPolicy: {
        ...baseExpCard.draftPolicy,
        minTide: 1,
      },
    };

    const sim = createSimState(20261717, { upgradeCards: [customProtoIdCard] });
    const choices = rollUpgradeChoices(sim, 3, [customProtoIdCard]);
    expect(choices).toHaveLength(1);
    expect(choices[0]!.id).toBe('toString');
    expect(choices[0]!.rarity).toBe('rare');
    expect(choices[0]!.archetype).toBe('blast');
    expect(choices[0]!.oneLiner).toBe('x');
  });

  it('18. [Wave-5 P2 & NIT Regression] registerUpgradeCards & createSimState cache a sanitized, deduplicated, caller-isolated snapshot across mixed invalid pools, caller mutation, duplicate IDs, includeExpansionCards merge, and startTide fast-forward', () => {
    const SEED = 20261818;
    const validCard = UPGRADE_CARDS[0]!;
    const defaultIds = UPGRADE_CARDS.map((c) => c.id);

    // 18A. Mixed [null, {}, malformed-id-only, validCard] does not crash live sim or startTide: 2 fast-forward
    const mixedInput = [
      null as unknown as UpgradeCardDef,
      {} as unknown as UpgradeCardDef,
      { id: 'malformed-missing-fields' } as unknown as UpgradeCardDef,
      validCard,
    ];
    const mixedSim = createSimState(SEED, { upgradeCards: mixedInput });
    const mixedClone = structuredClone(mixedSim);
    expect(resolveRegisteredCardPool(mixedSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(resolveRegisteredCardPool(mixedClone).map((c) => c.id)).toEqual([validCard.id]);
    expect(() => countEligibleUpgrades(mixedSim)).not.toThrow();
    expect(countEligibleUpgrades(mixedSim)).toBe(1);
    expect(countEligibleUpgrades(mixedClone)).toBe(1);
    expect(() => rollUpgradeChoices(mixedSim, 3)).not.toThrow();
    expect(rollUpgradeChoices(mixedSim, 3).map((c) => c.id)).toEqual([validCard.id]);
    expect(rollUpgradeChoices(mixedClone, 3).map((c) => c.id)).toEqual([validCard.id]);

    let ffMixedSim!: SimState;
    expect(() => {
      ffMixedSim = createSimState(SEED, {
        startTide: 2,
        totalTides: 3,
        upgradeCards: [
          null as unknown as UpgradeCardDef,
          {} as unknown as UpgradeCardDef,
          validCard,
        ],
      });
    }).not.toThrow();
    expect(ffMixedSim.tide).toBe(2);
    expect(resolveRegisteredCardPool(ffMixedSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(ffMixedSim.appliedUpgrades).toEqual([validCard.id]);

    // 18B. Caller-array mutation after createSimState (push gated cards / truncate to empty) cannot diverge live sim from structuredClone or leak gated cards
    const starterPool = UPGRADE_CARDS.filter((c) => !META_GATED_CARD_IDS.has(c.id));
    const gatedCards = UPGRADE_CARDS.filter((c) => META_GATED_CARD_IDS.has(c.id));
    expect(gatedCards.length).toBe(META_GATED_CARD_IDS.size);
    const expectedStarterIds = starterPool.map((c) => c.id);

    const mutatedPushSim = createSimState(SEED + 1, {
      upgradeCards: starterPool,
      totalTides: 2,
    });
    const mutatedPushClone = structuredClone(mutatedPushSim);
    expect(hashSimState(mutatedPushSim)).toBe(hashSimState(mutatedPushClone));

    // Mutate caller array by pushing locked gated cards AFTER createSimState
    starterPool.push(...gatedCards);
    expect(resolveRegisteredCardPool(mutatedPushSim).map((c) => c.id)).toEqual(expectedStarterIds);
    expect(resolveRegisteredCardPool(mutatedPushClone).map((c) => c.id)).toEqual(
      expectedStarterIds,
    );

    let sawRuleDraft = false;
    let postDraftTicks = 0;
    for (let t = 0; t < 2400; t += 1) {
      if (mutatedPushSim.phase === 'upgrade' && mutatedPushSim.activeDraftKind === 'rule_card') {
        sawRuleDraft = true;
        for (const choice of mutatedPushSim.upgradeChoices) {
          expect(META_GATED_CARD_IDS.has(choice.id)).toBe(false);
        }
        for (const choice of mutatedPushClone.upgradeChoices) {
          expect(META_GATED_CARD_IDS.has(choice.id)).toBe(false);
        }
      }
      const input = scriptedInputForState(mutatedPushSim, t);
      stepSim(mutatedPushSim, input);
      stepSim(mutatedPushClone, input);
      expect(hashSimState(mutatedPushSim), `caller-push replay tick ${t + 1}`).toBe(
        hashSimState(mutatedPushClone),
      );
      if (mutatedPushSim.phase === 'victory' || mutatedPushSim.phase === 'defeat') {
        break;
      }
      if (sawRuleDraft && mutatedPushSim.phase === 'combat') {
        postDraftTicks += 1;
        if (postDraftTicks >= 120) {
          break;
        }
      }
    }
    expect(sawRuleDraft).toBe(true);

    // Also test truncating caller array to length 0 (both subset and default-ID copy)
    const shrinkablePool = [...UPGRADE_CARDS.slice(0, 5)];
    const expectedShrinkIds = shrinkablePool.map((c) => c.id);
    const shrinkSim = createSimState(SEED + 2, { upgradeCards: shrinkablePool });
    const shrinkClone = structuredClone(shrinkSim);
    shrinkablePool.length = 0;
    expect(resolveRegisteredCardPool(shrinkSim).map((c) => c.id)).toEqual(expectedShrinkIds);
    expect(countEligibleUpgrades(shrinkSim)).toBe(countEligibleUpgrades(shrinkClone));
    expect(countEligibleUpgrades(shrinkSim)).toBeGreaterThan(0);

    const baseCopy = [...UPGRADE_CARDS];
    const baseCopySim = createSimState(SEED + 3, { upgradeCards: baseCopy });
    baseCopy.length = 0;
    expect(resolveRegisteredCardPool(baseCopySim).map((c) => c.id)).toEqual(defaultIds);

    // 18C. Duplicate-ID base & custom pools return deduplicated snapshots on both live sim and structuredClone
    const dupBasePool = [...UPGRADE_CARDS, validCard];
    const dupBaseSim = createSimState(SEED + 4, { upgradeCards: dupBasePool });
    const dupBaseClone = structuredClone(dupBaseSim);
    expect(resolveRegisteredCardPool(dupBaseSim)).toHaveLength(UPGRADE_CARDS.length);
    expect(resolveRegisteredCardPool(dupBaseSim).map((c) => c.id)).toEqual(defaultIds);
    expect(resolveRegisteredCardPool(dupBaseClone).map((c) => c.id)).toEqual(defaultIds);

    const dupCustomPool = [UPGRADE_CARDS[0]!, UPGRADE_CARDS[1]!, UPGRADE_CARDS[0]!];
    const dupCustomSim = createSimState(SEED + 5, { upgradeCards: dupCustomPool });
    const dupCustomClone = structuredClone(dupCustomSim);
    expect(resolveRegisteredCardPool(dupCustomSim).map((c) => c.id)).toEqual([
      UPGRADE_CARDS[0]!.id,
      UPGRADE_CARDS[1]!.id,
    ]);
    expect(resolveRegisteredCardPool(dupCustomClone).map((c) => c.id)).toEqual([
      UPGRADE_CARDS[0]!.id,
      UPGRADE_CARDS[1]!.id,
    ]);

    // 18D. Mixed invalid entries with includeExpansionCards: true + startTide: 2 merge cleanly without throwing or blocking real expansion cards
    let mergedSim!: SimState;
    expect(() => {
      mergedSim = createSimState(SEED + 6, {
        includeExpansionCards: true,
        startTide: 2,
        totalTides: 3,
        upgradeCards: [
          null as unknown as UpgradeCardDef,
          {} as unknown as UpgradeCardDef,
          { id: EXPANSION_IMPLEMENTED_CARDS[0]!.id } as unknown as UpgradeCardDef,
          validCard,
          validCard,
        ],
      });
    }).not.toThrow();
    const expectedMergedIds = [validCard.id, ...EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id)];
    const mergedClone = structuredClone(mergedSim);
    expect(resolveRegisteredCardPool(mergedSim).map((c) => c.id)).toEqual(expectedMergedIds);
    expect(resolveRegisteredCardPool(mergedClone).map((c) => c.id)).toEqual(expectedMergedIds);
    expect(() => countEligibleUpgrades(mergedSim)).not.toThrow();
    expect(countEligibleUpgrades(mergedSim)).toBe(countEligibleUpgrades(mergedClone));
  });

  it('19a. [Wave-6 Defect #3] ruleHook.effects containing null does not crash or poison seenIds when merging with includeExpansionCards: true', () => {
    const SEED = 20261901;
    const validCard = UPGRADE_CARDS[0]!;
    const realExpCard = EXPANSION_IMPLEMENTED_CARDS[0]!;

    const nullEffectCard = {
      ...validCard,
      id: 'malformed-null-effect',
      ruleHook: {
        ...validCard.ruleHook,
        effects: [null],
      },
    } as unknown as UpgradeCardDef;

    const mixedNullEffectSim = createSimState(SEED, {
      upgradeCards: [nullEffectCard, validCard],
    });
    expect(() => countEligibleUpgrades(mixedNullEffectSim)).not.toThrow();
    expect(countEligibleUpgrades(mixedNullEffectSim)).toBe(1);
    expect(() => rollUpgradeChoices(mixedNullEffectSim, 3)).not.toThrow();
    expect(rollUpgradeChoices(mixedNullEffectSim, 3).map((c) => c.id)).toEqual([validCard.id]);
    expect(resolveRegisteredCardPool(mixedNullEffectSim).map((c) => c.id)).toEqual([validCard.id]);

    // With includeExpansionCards: true and a malformed entry sharing a real expansion card ID:
    // MUST NOT poison seenIds or block the real expansion card!
    const poisonedExpCard = {
      ...realExpCard,
      ruleHook: {
        ...realExpCard.ruleHook,
        effects: [null],
      },
    } as unknown as UpgradeCardDef;

    const expMergeSim = createSimState(SEED + 1, {
      includeExpansionCards: true,
      upgradeCards: [poisonedExpCard, validCard],
    });
    const expMergePool = resolveRegisteredCardPool(expMergeSim);
    expect(expMergePool.map((c) => c.id)).toEqual([
      validCard.id,
      ...EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id),
    ]);
    const resolvedRealExp = expMergePool.find((c) => c.id === realExpCard.id);
    expect(resolvedRealExp).toBe(realExpCard);
    expect(() => countEligibleUpgrades(expMergeSim)).not.toThrow();
    expect(countEligibleUpgrades(expMergeSim)).toBeGreaterThan(1);
    expect(() => rollUpgradeChoices(expMergeSim, 3)).not.toThrow();
  });

  it('19b. [Wave-6 Defect #3] draftPolicy with non-array excludedTurrets: null and conflictsWithCardIds: null is rejected without crashing', () => {
    const SEED = 20261902;
    const validCard = UPGRADE_CARDS[0]!;

    const nullPolicyArraysCard = {
      ...validCard,
      id: 'malformed-null-policy-arrays',
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        excludedTurrets: null,
        conflictsWithCardIds: null,
      },
    } as unknown as UpgradeCardDef;

    const policySim = createSimState(SEED, {
      upgradeCards: [nullPolicyArraysCard, validCard],
    });
    expect(resolveRegisteredCardPool(policySim).map((c) => c.id)).toEqual([validCard.id]);
    expect(() => countEligibleUpgrades(policySim)).not.toThrow();
    expect(countEligibleUpgrades(policySim)).toBe(1);
    expect(() => rollUpgradeChoices(policySim, 3)).not.toThrow();
    expect(rollUpgradeChoices(policySim, 3).map((c) => c.id)).toEqual([validCard.id]);
  });

  it('19c. [Wave-6 Defect #3] Throwing getters on id / ruleHook / draftPolicy / effects / excludedTurrets / conflictsWithCardIds do not throw uncaught', () => {
    const SEED = 20261903;
    const validCard = UPGRADE_CARDS[0]!;
    const getterHits = {
      id: 0,
      ruleHook: 0,
      draftPolicy: 0,
      effects: 0,
      excludedTurrets: 0,
      conflictsWithCardIds: 0,
    };

    const throwingIdCard = {
      get id() {
        getterHits.id += 1;
        throw new Error('boom:id');
      },
    } as unknown as UpgradeCardDef;
    const throwingRuleHookCard = {
      id: 'x',
      name: 'x',
      category: 'chassis',
      get ruleHook() {
        getterHits.ruleHook += 1;
        throw new Error('boom:ruleHook');
      },
    } as unknown as UpgradeCardDef;
    const throwingDraftPolicyCard = {
      id: 'y',
      name: 'y',
      category: 'chassis',
      ruleHook: { ruleChangeSummary: 'ok', effects: [] },
      get draftPolicy() {
        getterHits.draftPolicy += 1;
        throw new Error('boom:draftPolicy');
      },
    } as unknown as UpgradeCardDef;
    const throwingEffectsCard = {
      id: 'e',
      name: 'e',
      category: 'chassis',
      ruleHook: {
        ruleChangeSummary: 'ok',
        get effects() {
          getterHits.effects += 1;
          throw new Error('boom:effects');
        },
      },
      draftPolicy: { minTide: 1, maxStacks: 1 },
    } as unknown as UpgradeCardDef;
    const throwingExcludedTurretsCard = {
      id: 'z',
      name: 'z',
      category: 'chassis',
      ruleHook: { ruleChangeSummary: 'ok', effects: [] },
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        get excludedTurrets() {
          getterHits.excludedTurrets += 1;
          throw new Error('boom:excludedTurrets');
        },
      },
    } as unknown as UpgradeCardDef;
    const throwingConflictsCard = {
      id: 'c',
      name: 'c',
      category: 'chassis',
      ruleHook: { ruleChangeSummary: 'ok', effects: [] },
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        get conflictsWithCardIds() {
          getterHits.conflictsWithCardIds += 1;
          throw new Error('boom:conflictsWithCardIds');
        },
      },
    } as unknown as UpgradeCardDef;

    let throwingSim!: SimState;
    expect(() => {
      throwingSim = createSimState(SEED, {
        upgradeCards: [
          throwingIdCard,
          throwingRuleHookCard,
          throwingDraftPolicyCard,
          throwingEffectsCard,
          throwingExcludedTurretsCard,
          throwingConflictsCard,
          validCard,
        ],
      });
    }).not.toThrow();
    expect(resolveRegisteredCardPool(throwingSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(countEligibleUpgrades(throwingSim)).toBe(1);
    expect(getterHits.id).toBeGreaterThan(0);
    expect(getterHits.ruleHook).toBeGreaterThan(0);
    expect(getterHits.draftPolicy).toBeGreaterThan(0);
    expect(getterHits.effects).toBeGreaterThan(0);
    expect(getterHits.excludedTurrets).toBeGreaterThan(0);
    expect(getterHits.conflictsWithCardIds).toBeGreaterThan(0);

    let throwingMergeSim!: SimState;
    expect(() => {
      throwingMergeSim = createSimState(SEED + 1, {
        includeExpansionCards: true,
        upgradeCards: [throwingIdCard, throwingRuleHookCard, validCard],
      });
    }).not.toThrow();
    expect(resolveRegisteredCardPool(throwingMergeSim).map((c) => c.id)).toEqual([
      validCard.id,
      ...EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id),
    ]);
  });

  it('19d. [Wave-6 Defect #3] Direct cardPool overrides with null/malformed/throwing entries in countEligibleUpgrades & rollUpgradeChoices safely skip invalid entries', () => {
    const SEED = 20261904;
    const validCard = UPGRADE_CARDS[0]!;
    const realExpCard = EXPANSION_IMPLEMENTED_CARDS[0]!;

    const nullEffectCard = {
      ...validCard,
      id: 'malformed-null-effect',
      ruleHook: {
        ...validCard.ruleHook,
        effects: [null],
      },
    } as unknown as UpgradeCardDef;
    const nullPolicyArraysCard = {
      ...validCard,
      id: 'malformed-null-policy-arrays',
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        excludedTurrets: null,
        conflictsWithCardIds: null,
      },
    } as unknown as UpgradeCardDef;
    const throwingIdCard = {
      get id() {
        throw new Error('boom:id');
      },
    } as unknown as UpgradeCardDef;

    const overrideSim = createSimState(SEED);
    const dirtyOverridePool = [
      null as unknown as UpgradeCardDef,
      throwingIdCard,
      nullEffectCard,
      nullPolicyArraysCard,
      validCard,
    ];
    expect(() => countEligibleUpgrades(overrideSim, dirtyOverridePool)).not.toThrow();
    expect(countEligibleUpgrades(overrideSim, dirtyOverridePool)).toBe(1);
    expect(() => rollUpgradeChoices(overrideSim, 3, dirtyOverridePool)).not.toThrow();
    expect(rollUpgradeChoices(overrideSim, 3, dirtyOverridePool).map((c) => c.id)).toEqual([
      validCard.id,
    ]);

    // Also verify when state.appliedUpgrades is non-empty and override pool includes an expansion card
    // (exercises poolHasExpansionCards & conflict loops over pool)
    overrideSim.appliedUpgrades.push(UPGRADE_CARDS[1]!.id);
    const dirtyExpOverridePool = [
      null as unknown as UpgradeCardDef,
      throwingIdCard,
      validCard,
      realExpCard,
    ];
    expect(() => countEligibleUpgrades(overrideSim, dirtyExpOverridePool)).not.toThrow();
    expect(countEligibleUpgrades(overrideSim, dirtyExpOverridePool)).toBeGreaterThanOrEqual(1);
    expect(() => rollUpgradeChoices(overrideSim, 3, dirtyExpOverridePool)).not.toThrow();

    // Direct cardPool overrides in applyUpgradeCard & getEffectiveTurretBlastRadius also skip invalid entries
    const applyOverrideSim = createSimState(SEED + 1, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'test-mortar',
        delivery: 'delayed_mortar',
        blastRadius: 100,
      },
    });
    expect(() => applyUpgradeCard(applyOverrideSim, validCard.id, dirtyOverridePool)).not.toThrow();
    expect(applyOverrideSim.appliedUpgrades).toEqual([validCard.id]);
    expect(() => getEffectiveTurretBlastRadius(applyOverrideSim, dirtyOverridePool)).not.toThrow();
    expect(getEffectiveTurretBlastRadius(applyOverrideSim, dirtyOverridePool)).toBe(100);
  });

  it('19e. [Wave-6 Defect #4] Valid-shaped unimplemented stub card keeps countEligibleUpgrades === 0 & resolveRegisteredCardPool === [] after structuredClone/JSON with zero META_GATED_CARD_IDS leakage', () => {
    const SEED = 20261905;
    const validCard = UPGRADE_CARDS[0]!;

    const unimplementedStubCard: UpgradeCardDef = {
      ...validCard,
      id: 'future_unimplemented_card',
      ruleHook: {
        ...validCard.ruleHook,
        effects: [],
      },
    };
    const stubSim = createSimState(SEED, {
      upgradeCards: [unimplementedStubCard],
    });
    expect(countEligibleUpgrades(stubSim)).toBe(0);
    expect(rollUpgradeChoices(stubSim, 3)).toEqual([]);
    expect(resolveDraftOfferKind(stubSim)).toBe('field_tuning');

    const stubStructClone = structuredClone(stubSim);
    const stubJsonClone = JSON.parse(JSON.stringify(stubSim)) as SimState;
    for (const clone of [stubStructClone, stubJsonClone]) {
      expect(hashSimState(clone)).toBe(hashSimState(stubSim));
      expect(resolveRegisteredCardPool(clone)).toEqual([]);
      expect(countEligibleUpgrades(clone)).toBe(0);
      expect(resolveDraftOfferKind(clone)).toBe('field_tuning');

      const highTideProbe = structuredClone(clone);
      highTideProbe.tide = 10;
      const rolled = rollUpgradeChoices(highTideProbe, ALL_IMPLEMENTED_UPGRADE_CARDS.length);
      expect(rolled).toEqual([]);
      for (const choice of rolled) {
        expect(META_GATED_CARD_IDS.has(choice.id)).toBe(false);
      }
    }
  });

  it('19f. [Wave-6 Defect #3] Exported isValidUpgradeCardEntry accepts all 20 base + 15 expansion cards and rejects malformed/inherited/sparse/throwing entries', () => {
    expect(UPGRADE_CARDS.length).toBe(20);
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(15);
    for (const card of UPGRADE_CARDS) {
      expect(isValidUpgradeCardEntry(card), `base card ${card.id}`).toBe(true);
    }
    for (const card of EXPANSION_UPGRADE_CARDS) {
      expect(isValidUpgradeCardEntry(card), `expansion card ${card.id}`).toBe(true);
    }

    const sparseEffects = new Array(1);
    const inheritedIdCard = Object.create(UPGRADE_CARDS[0]!);
    const validPrefix = { name: 'a', category: 'chassis' } as const;
    const validHookPrefix = { ruleChangeSummary: 'ok' } as const;
    const invalidGetterHits = {
      id: 0,
      ruleHook: 0,
      kind: 0,
      draftPolicy: 0,
      excludedTurrets: 0,
      conflictsWithCardIds: 0,
    };
    const invalidCases: readonly unknown[] = [
      null,
      undefined,
      42,
      'card',
      {},
      inheritedIdCard,
      { id: 123, ...validPrefix, ruleHook: { ...validHookPrefix, effects: [] }, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: null, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: 'not-array' }, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [null] }, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [{}] }, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [{ kind: 42 }] }, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: sparseEffects }, draftPolicy: {} },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [] }, draftPolicy: null },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [] }, draftPolicy: { excludedTurrets: null } },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [] }, draftPolicy: { excludedTurrets: 'ashrain' } },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [] }, draftPolicy: { conflictsWithCardIds: null } },
      { id: 'a', ...validPrefix, ruleHook: { ...validHookPrefix, effects: [] }, draftPolicy: { conflictsWithCardIds: 'id-1' } },
      {
        get id() {
          invalidGetterHits.id += 1;
          throw new Error('boom');
        },
      },
      {
        id: 'x',
        ...validPrefix,
        get ruleHook() {
          invalidGetterHits.ruleHook += 1;
          throw new Error('boom');
        },
      },
      {
        id: 'x',
        ...validPrefix,
        ruleHook: {
          ...validHookPrefix,
          effects: [
            {
              get kind() {
                invalidGetterHits.kind += 1;
                throw new Error('boom');
              },
            },
          ],
        },
        draftPolicy: {},
      },
      {
        id: 'x',
        ...validPrefix,
        ruleHook: { ...validHookPrefix, effects: [] },
        get draftPolicy() {
          invalidGetterHits.draftPolicy += 1;
          throw new Error('boom');
        },
      },
      {
        id: 'x',
        ...validPrefix,
        ruleHook: { ...validHookPrefix, effects: [] },
        draftPolicy: {
          get excludedTurrets() {
            invalidGetterHits.excludedTurrets += 1;
            throw new Error('boom');
          },
        },
      },
      {
        id: 'x',
        ...validPrefix,
        ruleHook: { ...validHookPrefix, effects: [] },
        draftPolicy: {
          get conflictsWithCardIds() {
            invalidGetterHits.conflictsWithCardIds += 1;
            throw new Error('boom');
          },
        },
      },
    ];

    for (const candidate of invalidCases) {
      expect(() => isValidUpgradeCardEntry(candidate)).not.toThrow();
      expect(isValidUpgradeCardEntry(candidate)).toBe(false);
    }
    expect(invalidGetterHits).toEqual({
      id: 2,
      ruleHook: 2,
      kind: 2,
      draftPolicy: 2,
      excludedTurrets: 2,
      conflictsWithCardIds: 2,
    });

    // isCardImplemented also safely returns false on null-effect & throwing entries
    expect(
      isCardImplemented({
        ...UPGRADE_CARDS[0]!,
        ruleHook: { ...UPGRADE_CARDS[0]!.ruleHook, effects: [null] },
      } as unknown as UpgradeCardDef),
    ).toBe(false);
  });

  it('20a. [Wave-7 Finding 1] Rejects cards with missing/non-string name, invalid/missing category, missing/non-string ruleChangeSummary, or non-string rarity/archetype/oneLiner across full sim & hash pipeline', () => {
    const SEED = 20262001;
    const validCard = UPGRADE_CARDS[0]!;
    const validExpCard = EXPANSION_IMPLEMENTED_CARDS[0]!;

    const omitField = <T extends object>(obj: T, key: string): Record<string, unknown> => {
      const copy: Record<string, unknown> = { ...(obj as Record<string, unknown>) };
      delete copy[key];
      return copy;
    };

    const customValidMinimal = omitField(
      {
        ...validCard,
        id: 'custom-valid-minimal-w7',
        name: '自定义合法卡',
        category: 'ballistics' as const,
        ruleHook: {
          ...validCard.ruleHook,
          ruleChangeSummary: '合法规则摘要',
        },
        draftPolicy: { ...validCard.draftPolicy, minTide: 1, maxStacks: 1 },
      },
      'rarity',
    ) as unknown as UpgradeCardDef;

    const customValidWithOptionals = {
      ...validExpCard,
      id: 'custom-valid-optionals-w7',
      name: '自定义带可选字段卡',
      category: 'tide' as const,
      rarity: 'relic' as const,
      archetype: 'thermal' as const,
      oneLiner: '可选字符串字段合法',
      ruleHook: {
        ...validExpCard.ruleHook,
        ruleChangeSummary: '带可选字段规则摘要',
      },
      draftPolicy: { ...validExpCard.draftPolicy, minTide: 1, maxStacks: 1 },
    } as unknown as UpgradeCardDef;

    expect(isValidUpgradeCardEntry(customValidMinimal)).toBe(true);
    expect(isValidUpgradeCardEntry(customValidWithOptionals)).toBe(true);
    for (const cat of ['chassis', 'ballistics', 'survival', 'tide'] as const) {
      expect(
        isValidUpgradeCardEntry({
          ...validCard,
          id: `custom-valid-cat-${cat}`,
          category: cat,
        }),
      ).toBe(true);
    }

    const dirtyCards: readonly { readonly label: string; readonly card: UpgradeCardDef }[] = [
      {
        label: 'missing name (deleted)',
        card: omitField(
          { ...validCard, id: 'bad-missing-name' },
          'name',
        ) as unknown as UpgradeCardDef,
      },
      {
        label: 'undefined name',
        card: { ...validCard, id: 'bad-undef-name', name: undefined } as unknown as UpgradeCardDef,
      },
      {
        label: 'numeric name',
        card: { ...validCard, id: 'bad-num-name', name: 123 } as unknown as UpgradeCardDef,
      },
      {
        label: 'null name',
        card: { ...validCard, id: 'bad-null-name', name: null } as unknown as UpgradeCardDef,
      },
      {
        label: 'missing category (deleted)',
        card: omitField(
          { ...validCard, id: 'bad-missing-cat' },
          'category',
        ) as unknown as UpgradeCardDef,
      },
      {
        label: 'invalid enum category',
        card: {
          ...validCard,
          id: 'bad-enum-cat',
          category: 'invalid_category',
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'localized display category instead of enum',
        card: {
          ...validCard,
          id: 'bad-display-cat',
          category: '炮体改造',
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'empty string category',
        card: { ...validCard, id: 'bad-empty-cat', category: '' } as unknown as UpgradeCardDef,
      },
      {
        label: 'numeric category',
        card: { ...validCard, id: 'bad-num-cat', category: 1 } as unknown as UpgradeCardDef,
      },
      {
        label: 'missing ruleChangeSummary (deleted)',
        card: {
          ...validCard,
          id: 'bad-missing-summary',
          ruleHook: omitField(validCard.ruleHook, 'ruleChangeSummary'),
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'undefined ruleChangeSummary',
        card: {
          ...validCard,
          id: 'bad-undef-summary',
          ruleHook: { ...validCard.ruleHook, ruleChangeSummary: undefined },
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'numeric ruleChangeSummary',
        card: {
          ...validCard,
          id: 'bad-num-summary',
          ruleHook: { ...validCard.ruleHook, ruleChangeSummary: 404 },
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'null ruleChangeSummary',
        card: {
          ...validCard,
          id: 'bad-null-summary',
          ruleHook: { ...validCard.ruleHook, ruleChangeSummary: null },
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'numeric rarity',
        card: { ...validCard, id: 'bad-num-rarity', rarity: 99 } as unknown as UpgradeCardDef,
      },
      {
        label: 'null rarity',
        card: { ...validCard, id: 'bad-null-rarity', rarity: null } as unknown as UpgradeCardDef,
      },
      {
        label: 'object rarity',
        card: {
          ...validCard,
          id: 'bad-obj-rarity',
          rarity: { length: 5 },
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'numeric archetype',
        card: {
          ...validExpCard,
          id: 'bad-num-archetype',
          archetype: 77,
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'null archetype',
        card: {
          ...validExpCard,
          id: 'bad-null-archetype',
          archetype: null,
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'numeric oneLiner',
        card: {
          ...validExpCard,
          id: 'bad-num-oneliner',
          oneLiner: 88,
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'null oneLiner',
        card: {
          ...validExpCard,
          id: 'bad-null-oneliner',
          oneLiner: null,
        } as unknown as UpgradeCardDef,
      },
      {
        label: 'boolean oneLiner',
        card: {
          ...validExpCard,
          id: 'bad-bool-oneliner',
          oneLiner: true,
        } as unknown as UpgradeCardDef,
      },
    ];

    for (const { label, card } of dirtyCards) {
      expect(() => isValidUpgradeCardEntry(card), `isValidUpgradeCardEntry(${label})`).not.toThrow();
      expect(isValidUpgradeCardEntry(card), `reject ${label}`).toBe(false);
      expect(isCardImplemented(card), `isCardImplemented reject ${label}`).toBe(false);
    }

    const dirtyList = dirtyCards.map((entry) => entry.card);

    // 1. All-dirty pool in createSimState -> empty pool, zero choices, hashSimState never throws
    const allDirtySim = createSimState(SEED, { upgradeCards: dirtyList });
    expect(resolveRegisteredCardPool(allDirtySim)).toEqual([]);
    expect(countEligibleUpgrades(allDirtySim)).toBe(0);
    expect(rollUpgradeChoices(allDirtySim, 3)).toEqual([]);
    expect(() => hashSimState(allDirtySim)).not.toThrow();

    // 2. Mixed dirty + valid custom cards in createSimState -> dirty filtered, valid kept, choices & hashSimState safe
    const mixedSim = createSimState(SEED + 1, {
      upgradeCards: [...dirtyList, customValidMinimal, customValidWithOptionals],
    });
    expect(resolveRegisteredCardPool(mixedSim).map((c) => c.id)).toEqual([
      'custom-valid-minimal-w7',
      'custom-valid-optionals-w7',
    ]);
    expect(countEligibleUpgrades(mixedSim)).toBe(2);
    const rolledMixed = rollUpgradeChoices(mixedSim, 3);
    expect(rolledMixed.map((c) => c.id).sort()).toEqual([
      'custom-valid-minimal-w7',
      'custom-valid-optionals-w7',
    ]);
    for (const choice of rolledMixed) {
      expect(typeof choice.name).toBe('string');
      expect(typeof choice.category).toBe('string');
      expect(typeof choice.summary).toBe('string');
      if (choice.rarity !== undefined) expect(typeof choice.rarity).toBe('string');
      if (choice.archetype !== undefined) expect(typeof choice.archetype).toBe('string');
      if (choice.oneLiner !== undefined) expect(typeof choice.oneLiner).toBe('string');
    }
    mixedSim.upgradeChoices = rolledMixed;
    let mixedHash = '';
    expect(() => {
      mixedHash = hashSimState(mixedSim);
    }).not.toThrow();
    expect(mixedHash).toBe(hashSimState(structuredClone(mixedSim)));
    expect(mixedHash).toBe(hashSimState(JSON.parse(JSON.stringify(mixedSim)) as SimState));

    // 3. registerUpgradeCards with dirty card sharing validCard.id placed BEFORE validCard must not shadow validCard
    const shadowDirtyValid = omitField(validCard, 'name') as unknown as UpgradeCardDef;
    const regSim = createSimState(SEED + 2);
    expect(() =>
      registerUpgradeCards(regSim, [shadowDirtyValid, ...dirtyList, validCard]),
    ).not.toThrow();
    expect(resolveRegisteredCardPool(regSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(resolveRegisteredCardPool(regSim)[0]).toBe(validCard);
    expect(countEligibleUpgrades(regSim)).toBe(1);
    const regChoices = rollUpgradeChoices(regSim, 3);
    expect(regChoices.map((c) => c.id)).toEqual([validCard.id]);
    regSim.upgradeChoices = regChoices;
    expect(() => hashSimState(regSim)).not.toThrow();

    // 4. Direct cardPool override in countEligibleUpgrades & rollUpgradeChoices (including dirty same-id card before valid card)
    const overrideSim = createSimState(SEED + 3);
    const shadowDirtyMinimal = {
      ...customValidMinimal,
      category: 'not-a-category',
    } as unknown as UpgradeCardDef;
    const directOverridePool = [shadowDirtyMinimal, ...dirtyList, customValidMinimal];
    expect(countEligibleUpgrades(overrideSim, directOverridePool)).toBe(1);
    const directChoices = rollUpgradeChoices(overrideSim, 3, directOverridePool);
    expect(directChoices.map((c) => c.id)).toEqual(['custom-valid-minimal-w7']);
    expect(directChoices[0]!.name).toBe('自定义合法卡');
    expect(directChoices[0]!.category).toBe('弹道附加');
    expect(directChoices[0]!.summary).toBe('合法规则摘要');
    overrideSim.upgradeChoices = directChoices;
    expect(() => hashSimState(overrideSim)).not.toThrow();
  });

  it('20b. [Wave-7 Finding 1] Throwing getters on name/category/ruleChangeSummary/rarity/archetype/oneLiner never throw and dirty cards sharing expansion IDs do not poison seenIds during includeExpansionCards merge', () => {
    const SEED = 20262002;
    const validCard = UPGRADE_CARDS[0]!;

    const w7GetterHits = {
      name: 0,
      category: 0,
      ruleChangeSummary: 0,
      rarity: 0,
      archetype: 0,
      oneLiner: 0,
    };

    // Every throwing-getter fixture keeps all OTHER fields valid so each getter is guaranteed to be hit
    const throwingNameCard = Object.defineProperty(
      { ...validCard, id: 'throw-name-w7' },
      'name',
      {
        enumerable: true,
        get() {
          w7GetterHits.name += 1;
          throw new Error('boom:name');
        },
      },
    ) as unknown as UpgradeCardDef;

    const throwingCategoryCard = Object.defineProperty(
      { ...validCard, id: 'throw-category-w7' },
      'category',
      {
        enumerable: true,
        get() {
          w7GetterHits.category += 1;
          throw new Error('boom:category');
        },
      },
    ) as unknown as UpgradeCardDef;

    const throwingRuleChangeSummaryCard = {
      ...validCard,
      id: 'throw-summary-w7',
      ruleHook: Object.defineProperty({ ...validCard.ruleHook }, 'ruleChangeSummary', {
        enumerable: true,
        get() {
          w7GetterHits.ruleChangeSummary += 1;
          throw new Error('boom:ruleChangeSummary');
        },
      }),
    } as unknown as UpgradeCardDef;

    const throwingRarityCard = Object.defineProperty(
      { ...validCard, id: 'throw-rarity-w7' },
      'rarity',
      {
        enumerable: true,
        get() {
          w7GetterHits.rarity += 1;
          throw new Error('boom:rarity');
        },
      },
    ) as unknown as UpgradeCardDef;

    const throwingArchetypeCard = Object.defineProperty(
      { ...validCard, id: 'throw-archetype-w7' },
      'archetype',
      {
        enumerable: true,
        get() {
          w7GetterHits.archetype += 1;
          throw new Error('boom:archetype');
        },
      },
    ) as unknown as UpgradeCardDef;

    const throwingOneLinerCard = Object.defineProperty(
      { ...validCard, id: 'throw-oneliner-w7' },
      'oneLiner',
      {
        enumerable: true,
        get() {
          w7GetterHits.oneLiner += 1;
          throw new Error('boom:oneLiner');
        },
      },
    ) as unknown as UpgradeCardDef;

    const throwingCards: readonly UpgradeCardDef[] = [
      throwingNameCard,
      throwingCategoryCard,
      throwingRuleChangeSummaryCard,
      throwingRarityCard,
      throwingArchetypeCard,
      throwingOneLinerCard,
    ];

    for (const card of throwingCards) {
      expect(() => isValidUpgradeCardEntry(card)).not.toThrow();
      expect(isValidUpgradeCardEntry(card)).toBe(false);
    }
    expect(w7GetterHits).toEqual({
      name: 2,
      category: 2,
      ruleChangeSummary: 2,
      rarity: 2,
      archetype: 2,
      oneLiner: 2,
    });

    // Full pipeline with throwing getters: createSimState, registerUpgradeCards, countEligibleUpgrades, rollUpgradeChoices, hashSimState
    let throwingSim!: SimState;
    expect(() => {
      throwingSim = createSimState(SEED, {
        upgradeCards: [...throwingCards, validCard],
      });
    }).not.toThrow();
    expect(resolveRegisteredCardPool(throwingSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(countEligibleUpgrades(throwingSim)).toBe(1);
    const throwingRolled = rollUpgradeChoices(throwingSim, 3);
    expect(throwingRolled.map((c) => c.id)).toEqual([validCard.id]);
    throwingSim.upgradeChoices = throwingRolled;
    expect(() => hashSimState(throwingSim)).not.toThrow();

    // Re-registering via registerUpgradeCards & direct cardPool override
    expect(() => registerUpgradeCards(throwingSim, [...throwingCards, validCard])).not.toThrow();
    expect(resolveRegisteredCardPool(throwingSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(countEligibleUpgrades(throwingSim, [...throwingCards, validCard])).toBe(1);
    expect(rollUpgradeChoices(throwingSim, 3, [...throwingCards, validCard]).map((c) => c.id)).toEqual(
      [validCard.id],
    );

    // includeExpansionCards: true merge must NOT let dirty/throwing cards sharing real expansion IDs poison seenIds
    expect(EXPANSION_IMPLEMENTED_CARDS.length).toBeGreaterThanOrEqual(6);
    const exp0 = EXPANSION_IMPLEMENTED_CARDS[0]!;
    const exp1 = EXPANSION_IMPLEMENTED_CARDS[1]!;
    const exp2 = EXPANSION_IMPLEMENTED_CARDS[2]!;
    const exp3 = EXPANSION_IMPLEMENTED_CARDS[3]!;
    const exp4 = EXPANSION_IMPLEMENTED_CARDS[4]!;
    const exp5 = EXPANSION_IMPLEMENTED_CARDS[5]!;

    const poisonedExp0MissingName = { ...exp0, name: undefined } as unknown as UpgradeCardDef;
    const poisonedExp1BadCategory = { ...exp1, category: 'bogus' } as unknown as UpgradeCardDef;
    const poisonedExp2BadSummary = {
      ...exp2,
      ruleHook: { ...exp2.ruleHook, ruleChangeSummary: 123 },
    } as unknown as UpgradeCardDef;
    const poisonedExp3BadRarity = { ...exp3, rarity: 42 } as unknown as UpgradeCardDef;
    const poisonedExp4BadOptionals = {
      ...exp4,
      archetype: 99,
      oneLiner: 100,
    } as unknown as UpgradeCardDef;
    const poisonedExp5ThrowingName = Object.defineProperty({ ...exp5 }, 'name', {
      enumerable: true,
      get() {
        throw new Error('boom:exp5-name');
      },
    }) as unknown as UpgradeCardDef;

    const poisonedExpCards = [
      poisonedExp0MissingName,
      poisonedExp1BadCategory,
      poisonedExp2BadSummary,
      poisonedExp3BadRarity,
      poisonedExp4BadOptionals,
      poisonedExp5ThrowingName,
    ];

    let mergedSim!: SimState;
    expect(() => {
      mergedSim = createSimState(SEED + 1, {
        includeExpansionCards: true,
        startTide: 2,
        totalTides: 3,
        upgradeCards: [...poisonedExpCards, validCard],
      });
    }).not.toThrow();

    const expectedMergedIds = [validCard.id, ...EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id)];
    const mergedPool = resolveRegisteredCardPool(mergedSim);
    expect(mergedPool.map((c) => c.id)).toEqual(expectedMergedIds);

    for (const realExp of [exp0, exp1, exp2, exp3, exp4, exp5]) {
      const resolved = mergedPool.find((c) => c.id === realExp.id);
      expect(resolved, `real expansion card ${realExp.id} must not be shadowed`).toBe(realExp);
    }

    const mergedClone = structuredClone(mergedSim);
    expect(resolveRegisteredCardPool(mergedClone).map((c) => c.id)).toEqual(expectedMergedIds);
    expect(countEligibleUpgrades(mergedSim)).toBe(countEligibleUpgrades(mergedClone));
    expect(countEligibleUpgrades(mergedSim)).toBeGreaterThan(1);

    const rolledMerged = rollUpgradeChoices(mergedSim, ALL_IMPLEMENTED_UPGRADE_CARDS.length);
    expect(rolledMerged.length).toBeGreaterThan(1);
    mergedSim.upgradeChoices = rolledMerged;
    mergedClone.upgradeChoices = rollUpgradeChoices(
      mergedClone,
      ALL_IMPLEMENTED_UPGRADE_CARDS.length,
    );
    let mergedHash = '';
    expect(() => {
      mergedHash = hashSimState(mergedSim);
    }).not.toThrow();
    expect(mergedHash).toBe(hashSimState(mergedClone));
  });

  it('Wave-9 Finding 3: enforces exclusiveGroup across subpools/override pools via ALL_CARD_BY_ID fallback while keeping self-stacking, pool overrides, and prototype keys safe', () => {
    const overheatBlast = ALL_CARD_BY_ID['chassis-overheat-blast']!;
    const purgeShield = ALL_CARD_BY_ID['survival-emergency-purge-shield']!;
    const trifurcatePrism = ALL_CARD_BY_ID['ballistics-trifurcate-prism']!;
    const narrowChoke = ALL_CARD_BY_ID['tide-narrow-choke']!;

    expect(overheatBlast.draftPolicy.exclusiveGroup).toBe('overheat_stance');
    expect(purgeShield.draftPolicy.exclusiveGroup).toBe('overheat_stance');
    expect(trifurcatePrism.draftPolicy.exclusiveGroup).toBe('corridor_geometry');
    expect(narrowChoke.draftPolicy.exclusiveGroup).toBe('corridor_geometry');

    // 1. Equip overheat_blast, then query/apply purge_shield using a subpool that EXCLUDES overheat_blast
    const stanceState = createSimState(90301, { totalTides: 6 });
    stanceState.tide = 4; // upcoming = 5
    expect(applyUpgradeCard(stanceState, overheatBlast.id)).toBe(true);

    const purgeOnlyPool: readonly AnyUpgradeCardDef[] = [purgeShield];
    expect(countEligibleUpgrades(stanceState, purgeOnlyPool)).toBe(0);
    expect(rollUpgradeChoices(stanceState, 3, purgeOnlyPool)).toEqual([]);
    expect(applyUpgradeCard(stanceState, purgeShield.id, purgeOnlyPool)).toBe(false);
    expect(stanceState.appliedUpgrades).toEqual([overheatBlast.id]);

    // Switching registered pool to purgeOnlyPool must also block exclusiveGroup partner
    registerUpgradeCards(stanceState, purgeOnlyPool);
    expect(countEligibleUpgrades(stanceState)).toBe(0);
    expect(rollUpgradeChoices(stanceState, 3)).toEqual([]);
    expect(applyUpgradeCard(stanceState, purgeShield.id)).toBe(false);

    // 2. Reverse direction & second canonical exclusiveGroup pair (corridor_geometry)
    const corridorState = createSimState(90302, { totalTides: 6 });
    corridorState.tide = 4;
    expect(applyUpgradeCard(corridorState, narrowChoke.id)).toBe(true);
    const prismOnlyPool: readonly AnyUpgradeCardDef[] = [trifurcatePrism];
    expect(countEligibleUpgrades(corridorState, prismOnlyPool)).toBe(0);
    expect(rollUpgradeChoices(corridorState, 3, prismOnlyPool)).toEqual([]);
    expect(applyUpgradeCard(corridorState, trifurcatePrism.id, prismOnlyPool)).toBe(false);

    // 3. Prototype keys in appliedUpgrades must not throw or poison lookup;
    //    self-stacking override & explicit pool override removing exclusiveGroup still work
    const edgeState = createSimState(90303, { totalTides: 6 });
    edgeState.tide = 4;
    edgeState.appliedUpgrades.push('__proto__', 'constructor', 'toString');
    expect(countEligibleUpgrades(edgeState, [purgeShield])).toBe(1);

    const stackableBlast: AnyUpgradeCardDef = {
      ...overheatBlast,
      draftPolicy: { ...overheatBlast.draftPolicy, maxStacks: 2 },
    };
    expect(applyUpgradeCard(edgeState, stackableBlast.id, [stackableBlast])).toBe(true);
    // Same card can stack to 2 without conflicting with its own exclusiveGroup
    expect(countEligibleUpgrades(edgeState, [stackableBlast])).toBe(1);
    expect(applyUpgradeCard(edgeState, stackableBlast.id, [stackableBlast])).toBe(true);
    // Pool override explicitly dropping exclusiveGroup on the equipped card takes precedence over ALL_CARD_BY_ID
    const ungroupedBlast: AnyUpgradeCardDef = {
      ...overheatBlast,
      draftPolicy: {
        minTide: overheatBlast.draftPolicy.minTide,
        maxStacks: overheatBlast.draftPolicy.maxStacks,
        powerBudget: overheatBlast.draftPolicy.powerBudget,
      },
    };
    expect(countEligibleUpgrades(edgeState, [ungroupedBlast, purgeShield])).toBe(1);

    // 4. Throwing getter on draftPolicy.exclusiveGroup is safely rejected without crashing
    let exclusiveGroupGetterHits = 0;
    const throwingExclusiveGroupCard = {
      ...purgeShield,
      id: 'throw-exclusive-group-w9',
      draftPolicy: Object.defineProperty(
        { ...purgeShield.draftPolicy },
        'exclusiveGroup',
        {
          enumerable: true,
          get() {
            exclusiveGroupGetterHits += 1;
            throw new Error('boom:exclusiveGroup');
          },
        },
      ),
    } as unknown as UpgradeCardDef;
    expect(isValidUpgradeCardEntry(throwingExclusiveGroupCard)).toBe(false);
    expect(countEligibleUpgrades(stanceState, [throwingExclusiveGroupCard, purgeShield])).toBe(0);
    expect(exclusiveGroupGetterHits).toBeGreaterThanOrEqual(2);
  });

  it('Wave-9 Finding 4: hardens field tuning pool against malformed/sparse/throwing-getter entries, prototype-pollution keys, and non-finite state.tide without breaking valid direct injection', () => {
    const rifling = FIELD_TUNING_BY_ID['tuning-barrel-rifling']!;
    const slag = FIELD_TUNING_BY_ID['tuning-slag-coating']!;

    const getterHits = {
      id: 0,
      name: 0,
      summary: 0,
      minTide: 0,
      maxStacks: 0,
      effect: 0,
      effectKind: 0,
      effectParam: 0,
      secondReadEffect: 0,
    };

    const throwingId = Object.defineProperty({ ...rifling }, 'id', {
      enumerable: true,
      get() {
        getterHits.id += 1;
        throw new Error('boom:tuning-id');
      },
    }) as unknown as FieldTuningDef;

    const throwingName = Object.defineProperty({ ...rifling, id: 'throw-name-t' }, 'name', {
      enumerable: true,
      get() {
        getterHits.name += 1;
        throw new Error('boom:tuning-name');
      },
    }) as unknown as FieldTuningDef;

    const throwingSummary = Object.defineProperty(
      { ...rifling, id: 'throw-summary-t' },
      'summary',
      {
        enumerable: true,
        get() {
          getterHits.summary += 1;
          throw new Error('boom:tuning-summary');
        },
      },
    ) as unknown as FieldTuningDef;

    const throwingMinTide = Object.defineProperty(
      { ...rifling, id: 'throw-mintide-t' },
      'minTide',
      {
        enumerable: true,
        get() {
          getterHits.minTide += 1;
          throw new Error('boom:tuning-minTide');
        },
      },
    ) as unknown as FieldTuningDef;

    const throwingMaxStacks = Object.defineProperty(
      { ...rifling, id: 'throw-maxstacks-t' },
      'maxStacks',
      {
        enumerable: true,
        get() {
          getterHits.maxStacks += 1;
          throw new Error('boom:tuning-maxStacks');
        },
      },
    ) as unknown as FieldTuningDef;

    const throwingEffect = Object.defineProperty(
      { ...rifling, id: 'throw-effect-t' },
      'effect',
      {
        enumerable: true,
        get() {
          getterHits.effect += 1;
          throw new Error('boom:tuning-effect');
        },
      },
    ) as unknown as FieldTuningDef;

    const throwingEffectKind = {
      ...rifling,
      id: 'throw-effect-kind-t',
      effect: Object.defineProperty({}, 'kind', {
        enumerable: true,
        get() {
          getterHits.effectKind += 1;
          throw new Error('boom:tuning-effect-kind');
        },
      }),
    } as unknown as FieldTuningDef;

    const throwingEffectParam = {
      ...rifling,
      id: 'throw-effect-param-t',
      effect: Object.defineProperty({ kind: 'barrel_damage' }, 'damageBonusRatio', {
        enumerable: true,
        get() {
          getterHits.effectParam += 1;
          throw new Error('boom:tuning-effect-param');
        },
      }),
    } as unknown as FieldTuningDef;

    // Stateful getter: succeeds on 1st read, throws on 2nd read (verifies single-read snapshotting)
    let secondReadCount = 0;
    const secondReadThrowingTuning = Object.defineProperty(
      { ...rifling, id: 'stateful-single-read-t' },
      'effect',
      {
        enumerable: true,
        get() {
          secondReadCount += 1;
          getterHits.secondReadEffect += 1;
          if (secondReadCount > 1) {
            throw new Error('boom:second-read-effect');
          }
          return rifling.effect;
        },
      },
    ) as unknown as FieldTuningDef;

    const protoKeyTunings: readonly FieldTuningDef[] = [
      { ...rifling, id: '__proto__' },
      { ...rifling, id: 'prototype' },
      { ...rifling, id: 'constructor' },
      { ...rifling, id: 'toString' },
      { ...rifling, id: 'hasOwnProperty' },
      { ...rifling, id: '' },
    ];

    const inheritedIdTuning = Object.create(rifling) as FieldTuningDef;
    const missingEffectTuning = {
      id: 'missing-effect-t',
      name: '坏调校',
      summary: '缺少 effect',
    } as unknown as FieldTuningDef;
    const badEffectKindTuning = {
      ...rifling,
      id: 'bad-kind-t',
      effect: { kind: 'bogus_tuning_kind' },
    } as unknown as FieldTuningDef;
    // Dirty twin sharing rifling.id before the real rifling entry must NOT shadow the valid entry
    const shadowedRiflingDirty = {
      id: rifling.id,
      name: rifling.name,
      summary: rifling.summary,
      effect: null,
    } as unknown as FieldTuningDef;

    // Build sparse + dirty array with real holes
    const dirtyPool = new Array<FieldTuningDef>(4);
    dirtyPool[1] = null as unknown as FieldTuningDef;
    dirtyPool[3] = undefined as unknown as FieldTuningDef;
    dirtyPool.push(
      42 as unknown as FieldTuningDef,
      inheritedIdTuning,
      missingEffectTuning,
      badEffectKindTuning,
      shadowedRiflingDirty,
      ...protoKeyTunings,
      throwingId,
      throwingName,
      throwingSummary,
      throwingMinTide,
      throwingMaxStacks,
      throwingEffect,
      throwingEffectKind,
      throwingEffectParam,
      rifling,
    );

    const state = createSimState(90401, { totalTides: 6 });
    state.tide = 2;

    // 0. Direct isValidFieldTuningEntry checks across all canonical FIELD_TUNINGS and malformed entries
    for (const canonical of FIELD_TUNINGS) {
      expect(isValidFieldTuningEntry(canonical)).toBe(true);
    }
    expect(isValidFieldTuningEntry(null)).toBe(false);
    expect(isValidFieldTuningEntry(undefined)).toBe(false);
    expect(isValidFieldTuningEntry(inheritedIdTuning)).toBe(false);
    expect(isValidFieldTuningEntry(missingEffectTuning)).toBe(false);
    expect(isValidFieldTuningEntry(badEffectKindTuning)).toBe(false);
    for (const protoEntry of protoKeyTunings) {
      expect(isValidFieldTuningEntry(protoEntry)).toBe(false);
    }
    for (const throwingEntry of [
      throwingId,
      throwingName,
      throwingSummary,
      throwingMinTide,
      throwingMaxStacks,
      throwingEffect,
      throwingEffectKind,
      throwingEffectParam,
    ]) {
      expect(() => isValidFieldTuningEntry(throwingEntry)).not.toThrow();
      expect(isValidFieldTuningEntry(throwingEntry)).toBe(false);
    }

    // 1. countEligibleFieldTunings, rollFieldTuningChoices, applyFieldTuning, registerFieldTunings must not throw
    expect(() => countEligibleFieldTunings(state, dirtyPool)).not.toThrow();
    expect(countEligibleFieldTunings(state, dirtyPool)).toBe(1);

    let rolled: ReturnType<typeof rollFieldTuningChoices> = [];
    expect(() => {
      rolled = rollFieldTuningChoices(state, 3, dirtyPool);
    }).not.toThrow();
    expect(rolled.map((c) => c.id)).toEqual([rifling.id]);

    // Non-array tuningPool overrides fail closed without throwing
    const nonArrayPool = {} as unknown as FieldTuningDef[];
    expect(countEligibleFieldTunings(state, nonArrayPool)).toBe(0);
    expect(rollFieldTuningChoices(state, 3, nonArrayPool)).toEqual([]);
    expect(applyFieldTuning(state, rifling.id, nonArrayPool)).toBe(false);

    // registerFieldTunings with dirtyPool and nonArrayPool must sanitize & fail closed without throwing
    const regDirtyState = createSimState(90410, { totalTides: 6 });
    regDirtyState.tide = 2;
    expect(() => registerFieldTunings(regDirtyState, dirtyPool)).not.toThrow();
    expect(countEligibleFieldTunings(regDirtyState)).toBe(1);
    expect(rollFieldTuningChoices(regDirtyState, 3).map((c) => c.id)).toEqual([rifling.id]);
    expect(applyFieldTuning(regDirtyState, rifling.id)).toBe(true);
    expect(getOwnedTuningCount(regDirtyState, rifling.id)).toBe(1);

    expect(() => registerFieldTunings(regDirtyState, nonArrayPool)).not.toThrow();
    expect(countEligibleFieldTunings(regDirtyState)).toBe(0);
    expect(rollFieldTuningChoices(regDirtyState, 3)).toEqual([]);
    expect(applyFieldTuning(regDirtyState, rifling.id)).toBe(false);

    // Throwing array element getter (Object.defineProperty on array index) is caught and skipped cleanly
    let throwingElemHits = 0;
    const throwingElemPool: FieldTuningDef[] = [rifling, rifling];
    Object.defineProperty(throwingElemPool, 0, {
      enumerable: true,
      configurable: true,
      get() {
        throwingElemHits += 1;
        throw new Error('boom:tuning-array-elem-0');
      },
    });
    const elemGetterState = createSimState(90411, { totalTides: 6 });
    elemGetterState.tide = 2;
    expect(() => countEligibleFieldTunings(elemGetterState, throwingElemPool)).not.toThrow();
    expect(countEligibleFieldTunings(elemGetterState, throwingElemPool)).toBe(1);
    expect(rollFieldTuningChoices(elemGetterState, 3, throwingElemPool).map((c) => c.id)).toEqual([
      rifling.id,
    ]);
    expect(applyFieldTuning(elemGetterState, rifling.id, throwingElemPool)).toBe(true);
    expect(() => registerFieldTunings(elemGetterState, throwingElemPool)).not.toThrow();
    expect(countEligibleFieldTunings(elemGetterState)).toBe(1);
    expect(throwingElemHits).toBeGreaterThanOrEqual(4);

    // Every throwing getter fixture must have been genuinely hit (non-vacuous)
    expect(getterHits.id).toBeGreaterThanOrEqual(4);
    expect(getterHits.name).toBeGreaterThanOrEqual(4);
    expect(getterHits.summary).toBeGreaterThanOrEqual(4);
    expect(getterHits.minTide).toBeGreaterThanOrEqual(4);
    expect(getterHits.maxStacks).toBeGreaterThanOrEqual(4);
    expect(getterHits.effect).toBeGreaterThanOrEqual(4);
    expect(getterHits.effectKind).toBeGreaterThanOrEqual(4);
    expect(getterHits.effectParam).toBeGreaterThanOrEqual(4);

    // 2. Prototype-pollution keys must be rejected and never mutate ownedTuningCounts or Object.prototype
    for (const badKey of ['__proto__', 'prototype', 'constructor', 'toString', 'hasOwnProperty', '']) {
      expect(applyFieldTuning(state, badKey, dirtyPool)).toBe(false);
    }
    expect(Object.prototype.hasOwnProperty.call(state.ownedTuningCounts, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(state.ownedTuningCounts, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(state.ownedTuningCounts, 'toString')).toBe(false);
    expect(Object.getPrototypeOf(state.ownedTuningCounts)).toBe(Object.prototype);
    expect(state.appliedUpgrades).toEqual([]);

    // 3. Valid entry behind dirty entries & same-id dirty twin applies cleanly
    expect(applyFieldTuning(state, rifling.id, dirtyPool)).toBe(true);
    expect(getOwnedTuningCount(state, rifling.id)).toBe(1);

    // 4. Single-read snapshotting protects rollFieldTuningChoices & applyFieldTuning against 2nd-read throwing getters
    const statefulPool: readonly FieldTuningDef[] = [secondReadThrowingTuning];
    let rolledStateful: ReturnType<typeof rollFieldTuningChoices> = [];
    expect(() => {
      rolledStateful = rollFieldTuningChoices(state, 3, statefulPool);
    }).not.toThrow();
    expect(rolledStateful.map((c) => c.id)).toEqual(['stateful-single-read-t']);
    expect(getterHits.secondReadEffect).toBe(1);

    secondReadCount = 0;
    expect(() => {
      expect(applyFieldTuning(state, 'stateful-single-read-t', statefulPool)).toBe(true);
    }).not.toThrow();
    expect(secondReadCount).toBe(1);

    secondReadCount = 0;
    expect(() => registerFieldTunings(state, statefulPool)).not.toThrow();
    expect(secondReadCount).toBe(1);
    expect(applyFieldTuning(state, 'stateful-single-read-t')).toBe(true);
    expect(secondReadCount).toBe(1);
    expect(getOwnedTuningCount(state, 'stateful-single-read-t')).toBe(2);

    // 5. Non-finite state.tide fails closed across count, roll, and applyFieldTuning
    const nonFiniteState = createSimState(90402, { totalTides: 6 });
    for (const badTide of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      nonFiniteState.tide = badTide;
      expect(countEligibleFieldTunings(nonFiniteState)).toBe(0);
      expect(rollFieldTuningChoices(nonFiniteState, 3)).toEqual([]);
      expect(applyFieldTuning(nonFiniteState, rifling.id)).toBe(false);
      expect(applyFieldTuning(nonFiniteState, slag.id)).toBe(false);
    }
    expect(nonFiniteState.appliedUpgrades).toEqual([]);
    expect(Object.keys(nonFiniteState.ownedTuningCounts)).toEqual([]);

    // 6. Valid finite tide keeps direct injection contract for applyFieldTuning while draft filtering still honors minTide
    const validLowTideState = createSimState(90403, { totalTides: 6 });
    validLowTideState.tide = 1; // upcoming = 2 < slag.minTide (5)
    expect(rollFieldTuningChoices(validLowTideState, 6).some((c) => c.id === slag.id)).toBe(false);
    expect(applyFieldTuning(validLowTideState, slag.id)).toBe(true);
    expect(getOwnedTuningCount(validLowTideState, slag.id)).toBe(1);
  });

  it('Wave-9 R2 [P1-1]: hardens state.ownedTuningCounts (null/undefined/array/prototype/NaN/throwing-getter) with strict count/roll parity and safe applyFieldTuning initialization', () => {
    const rifling = FIELD_TUNING_BY_ID['tuning-barrel-rifling']!;
    const singlePool: readonly FieldTuningDef[] = [rifling];

    // Prototype keys and non-string tuningId must fail closed in getOwnedTuningCount
    const probeState = createSimState(91100, { totalTides: 6 });
    probeState.tide = 2;
    expect(getOwnedTuningCount(probeState, '__proto__')).toBe(0);
    expect(getOwnedTuningCount(probeState, 'constructor')).toBe(0);
    expect(getOwnedTuningCount(probeState, 'toString')).toBe(0);
    expect(getOwnedTuningCount(probeState, '')).toBe(0);
    expect(getOwnedTuningCount(probeState, 123 as unknown as string)).toBe(0);

    let throwingCountsGetterHits = 0;
    const makeThrowingCounts = (): Record<string, number> =>
      Object.defineProperty({}, rifling.id, {
        enumerable: true,
        configurable: true,
        get() {
          throwingCountsGetterHits += 1;
          throw new Error('boom:ownedTuningCounts-getter');
        },
      }) as Record<string, number>;

    const abnormalCases: readonly { readonly label: string; readonly makeCounts: () => unknown }[] = [
      { label: 'null', makeCounts: () => null },
      { label: 'undefined', makeCounts: () => undefined },
      { label: 'array', makeCounts: () => [] },
      {
        label: 'prototype-inherited',
        makeCounts: () => Object.create({ [rifling.id]: 99 }),
      },
      {
        label: 'NaN-entry',
        makeCounts: () => ({ [rifling.id]: Number.NaN }),
      },
      {
        label: 'negative-entry',
        makeCounts: () => ({ [rifling.id]: -5 }),
      },
      {
        label: 'throwing-getter',
        makeCounts: () => makeThrowingCounts(),
      },
    ];

    for (let idx = 0; idx < abnormalCases.length; idx += 1) {
      const testCase = abnormalCases[idx]!;
      const sim = createSimState(91101 + idx, { totalTides: 6 });
      sim.tide = 2;
      sim.ownedTuningCounts = testCase.makeCounts() as Record<string, number>;

      expect(() => getOwnedTuningCount(sim, rifling.id), testCase.label).not.toThrow();
      expect(getOwnedTuningCount(sim, rifling.id), testCase.label).toBe(0);

      let eligibleCount = -1;
      expect(() => {
        eligibleCount = countEligibleFieldTunings(sim, singlePool);
      }, testCase.label).not.toThrow();
      expect(eligibleCount, testCase.label).toBe(1);

      let rolled: ReturnType<typeof rollFieldTuningChoices> = [];
      expect(() => {
        rolled = rollFieldTuningChoices(sim, 3, singlePool);
      }, testCase.label).not.toThrow();
      expect(rolled.length, `${testCase.label}: count/roll parity`).toBe(eligibleCount);
      expect(rolled.map((c) => c.id), testCase.label).toEqual([rifling.id]);

      let applied = false;
      expect(() => {
        applied = applyFieldTuning(sim, rifling.id, singlePool);
      }, testCase.label).not.toThrow();
      expect(applied, testCase.label).toBe(true);
      expect(getOwnedTuningCount(sim, rifling.id), testCase.label).toBe(1);
    }

    // Throwing getter must have been genuinely hit across getOwnedTuningCount / count / roll / apply
    expect(throwingCountsGetterHits).toBeGreaterThanOrEqual(4);
  });

  it('Wave-9 R2 [P1-2]: rejects NaN/Infinity/negative/invalid-bound minTide, maxStacks, and all 6 effect.kind params, normalizes fractional bounds consistently, and prevents dirty twins from poisoning seen', () => {
    const rifling = FIELD_TUNING_BY_ID['tuning-barrel-rifling']!;
    const servo = FIELD_TUNING_BY_ID['tuning-feed-servo']!;
    const fins = FIELD_TUNING_BY_ID['tuning-cooling-fins']!;
    const patch = FIELD_TUNING_BY_ID['tuning-hull-patch']!;
    const brace = FIELD_TUNING_BY_ID['tuning-bulkhead-brace']!;
    const slag = FIELD_TUNING_BY_ID['tuning-slag-coating']!;

    const badNonNegativeNums = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0.01,
      -1,
    ];

    // 1. Invalid minTide values rejected; fractional >= 1 normalized with Math.trunc and count/roll consistent
    for (const badMinTide of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      0.5,
      -1,
    ]) {
      expect(
        isValidFieldTuningEntry({ ...rifling, id: `bad-mintide-${String(badMinTide)}`, minTide: badMinTide }),
      ).toBe(false);
    }

    const fractionalMinTideTuning: FieldTuningDef = {
      ...rifling,
      id: 'fractional-mintide-2-5',
      minTide: 2.5,
    };
    expect(isValidFieldTuningEntry(fractionalMinTideTuning)).toBe(true);

    const tideState = createSimState(91201, { totalTides: 20 });
    tideState.tide = 0; // upcoming = 1 < trunc(2.5) = 2
    expect(countEligibleFieldTunings(tideState, [fractionalMinTideTuning])).toBe(0);
    expect(rollFieldTuningChoices(tideState, 3, [fractionalMinTideTuning])).toEqual([]);

    tideState.tide = 1; // upcoming = 2 >= trunc(2.5) = 2
    expect(countEligibleFieldTunings(tideState, [fractionalMinTideTuning])).toBe(1);
    expect(rollFieldTuningChoices(tideState, 3, [fractionalMinTideTuning]).map((c) => c.id)).toEqual([
      fractionalMinTideTuning.id,
    ]);

    // High finite minTide (> 1_000) must not be truncated to 1_000 in countEligibleFieldTunings
    const highMinTideTuning: FieldTuningDef = {
      ...rifling,
      id: 'high-mintide-2000',
      minTide: 2000,
    };
    expect(isValidFieldTuningEntry(highMinTideTuning)).toBe(true);
    tideState.tide = 1000; // upcoming = 1001 < 2000
    expect(countEligibleFieldTunings(tideState, [highMinTideTuning])).toBe(0);
    expect(rollFieldTuningChoices(tideState, 3, [highMinTideTuning])).toEqual([]);

    // 2. Invalid maxStacks values rejected; fractional >= 1 normalized with Math.trunc
    for (const badMaxStacks of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      0.5,
      -1,
    ]) {
      expect(
        isValidFieldTuningEntry({
          ...rifling,
          id: `bad-maxstacks-${String(badMaxStacks)}`,
          maxStacks: badMaxStacks,
        }),
      ).toBe(false);
    }

    const fractionalMaxStacksTuning: FieldTuningDef = {
      ...rifling,
      id: 'fractional-maxstacks-2-5',
      maxStacks: 2.5,
    };
    expect(isValidFieldTuningEntry(fractionalMaxStacksTuning)).toBe(true);
    const stackState = createSimState(91202, { totalTides: 6 });
    stackState.tide = 2;
    stackState.ownedTuningCounts[fractionalMaxStacksTuning.id] = 2;
    expect(countEligibleFieldTunings(stackState, [fractionalMaxStacksTuning])).toBe(0);
    expect(rollFieldTuningChoices(stackState, 3, [fractionalMaxStacksTuning])).toEqual([]);
    expect(applyFieldTuning(stackState, fractionalMaxStacksTuning.id, [fractionalMaxStacksTuning])).toBe(
      false,
    );

    // 3. All 6 effect.kind numeric parameters reject NaN / ±Infinity / negative while accepting valid 0
    for (const bad of badNonNegativeNums) {
      expect(
        isValidFieldTuningEntry({
          ...rifling,
          id: 'bad-barrel',
          effect: { kind: 'barrel_damage', damageBonusRatio: bad },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...servo,
          id: 'bad-cadence-rate',
          effect: { kind: 'fire_cadence', fireRateBonusRatio: bad },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...servo,
          id: 'bad-cadence-heat',
          effect: { kind: 'fire_cadence', fireRateBonusRatio: 0.01, heatPerShotMultiplier: bad },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...fins,
          id: 'bad-cool-rate',
          effect: { kind: 'cooling_capacity', coolRateBonusRatio: bad, heatCapacityBonus: 4 },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...fins,
          id: 'bad-cool-cap',
          effect: { kind: 'cooling_capacity', coolRateBonusRatio: 0.01, heatCapacityBonus: bad },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...patch,
          id: 'bad-repair',
          effect: { kind: 'hull_repair', instantRepair: bad },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...brace,
          id: 'bad-plating-hp',
          effect: { kind: 'hull_plating', maxHpBonus: bad, instantRepair: 4 },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...brace,
          id: 'bad-plating-repair',
          effect: { kind: 'hull_plating', maxHpBonus: 8, instantRepair: bad },
        }),
      ).toBe(false);

      expect(
        isValidFieldTuningEntry({
          ...slag,
          id: 'bad-shred',
          effect: { kind: 'armor_penetration', armorShredBonus: bad },
        }),
      ).toBe(false);
    }

    // Valid 0 values across all 6 effect kinds remain accepted
    const zeroValidEntries: readonly FieldTuningDef[] = [
      { ...rifling, id: 'zero-barrel', effect: { kind: 'barrel_damage', damageBonusRatio: 0 } },
      {
        ...servo,
        id: 'zero-cadence',
        effect: { kind: 'fire_cadence', fireRateBonusRatio: 0, heatPerShotMultiplier: 0 },
      },
      {
        ...fins,
        id: 'zero-cooling',
        effect: { kind: 'cooling_capacity', coolRateBonusRatio: 0, heatCapacityBonus: 0 },
      },
      { ...patch, id: 'zero-repair', effect: { kind: 'hull_repair', instantRepair: 0 } },
      {
        ...brace,
        id: 'zero-plating',
        effect: { kind: 'hull_plating', maxHpBonus: 0, instantRepair: 0 },
      },
      { ...slag, id: 'zero-shred', effect: { kind: 'armor_penetration', armorShredBonus: 0 } },
    ];
    for (const zeroEntry of zeroValidEntries) {
      expect(isValidFieldTuningEntry(zeroEntry), zeroEntry.id).toBe(true);
    }

    // 4. Dirty twins (maxStacks: NaN, damageBonusRatio: NaN) placed BEFORE valid rifling must NOT poison seen
    const dirtyMaxStacksTwin: FieldTuningDef = { ...rifling, maxStacks: Number.NaN };
    const dirtyDamageTwin: FieldTuningDef = {
      ...rifling,
      effect: { kind: 'barrel_damage', damageBonusRatio: Number.NaN },
    };
    const shadowedPool: readonly FieldTuningDef[] = [dirtyMaxStacksTwin, dirtyDamageTwin, rifling];

    const twinState = createSimState(91203, { totalTides: 6 });
    twinState.tide = 2;
    expect(countEligibleFieldTunings(twinState, shadowedPool)).toBe(1);
    expect(rollFieldTuningChoices(twinState, 3, shadowedPool).map((c) => c.id)).toEqual([rifling.id]);
    expect(applyFieldTuning(twinState, rifling.id, shadowedPool)).toBe(true);
    const riflingBonus =
      rifling.effect.kind === 'barrel_damage' ? rifling.effect.damageBonusRatio : 0;
    expect(twinState.cardMods.tuningDamageBonus).toBeCloseTo(riflingBonus, 4);
    expect(getOwnedTuningCount(twinState, rifling.id)).toBe(1);

    const regTwinState = createSimState(91204, { totalTides: 6 });
    regTwinState.tide = 2;
    registerFieldTunings(regTwinState, shadowedPool);
    expect(countEligibleFieldTunings(regTwinState)).toBe(1);
    expect(rollFieldTuningChoices(regTwinState, 3).map((c) => c.id)).toEqual([rifling.id]);
    expect(applyFieldTuning(regTwinState, rifling.id)).toBe(true);
    expect(regTwinState.cardMods.tuningDamageBonus).toBeCloseTo(riflingBonus, 4);
  });

  it('Wave-9 R2 [P2-1 / Finding 3]: honors leading same-ID pool override [ungroupedBlast, ...UPGRADE_CARDS] and safely handles non-string appliedUpgrades / exclusiveGroup', () => {
    const overheatBlast = ALL_CARD_BY_ID['chassis-overheat-blast']!;
    const purgeShield = ALL_CARD_BY_ID['survival-emergency-purge-shield']!;

    const ungroupedBlast: AnyUpgradeCardDef = {
      ...overheatBlast,
      draftPolicy: {
        minTide: overheatBlast.draftPolicy.minTide,
        maxStacks: overheatBlast.draftPolicy.maxStacks,
        powerBudget: overheatBlast.draftPolicy.powerBudget,
      },
    };

    // 1. Leading override [ungroupedBlast, ...UPGRADE_CARDS] must win over trailing original overheatBlast
    const overrideState = createSimState(91301, { totalTides: 6 });
    overrideState.tide = 4;
    expect(applyUpgradeCard(overrideState, overheatBlast.id)).toBe(true);

    const leadingOverridePool: readonly AnyUpgradeCardDef[] = [ungroupedBlast, ...UPGRADE_CARDS];
    const compactOverridePool: readonly AnyUpgradeCardDef[] = [
      ungroupedBlast,
      overheatBlast,
      purgeShield,
    ];
    expect(countEligibleUpgrades(overrideState, compactOverridePool)).toBe(1);
    expect(rollUpgradeChoices(overrideState, 3, compactOverridePool).map((c) => c.id)).toEqual([
      purgeShield.id,
    ]);
    expect(
      rollUpgradeChoices(overrideState, UPGRADE_CARDS.length, leadingOverridePool).some(
        (c) => c.id === purgeShield.id,
      ),
    ).toBe(true);
    expect(applyUpgradeCard(overrideState, purgeShield.id, leadingOverridePool)).toBe(true);

    // 2. Non-string entries (null, 42) in state.appliedUpgrades must not throw or poison exclusiveGroup checks
    const nonStringAppliedState = createSimState(91302, { totalTides: 6 });
    nonStringAppliedState.tide = 4;
    nonStringAppliedState.appliedUpgrades.push(
      null as unknown as string,
      42 as unknown as string,
    );
    expect(() => countEligibleUpgrades(nonStringAppliedState, [purgeShield])).not.toThrow();
    expect(countEligibleUpgrades(nonStringAppliedState, [purgeShield])).toBe(1);
    expect(rollUpgradeChoices(nonStringAppliedState, 3, [purgeShield]).map((c) => c.id)).toEqual([
      purgeShield.id,
    ]);
    expect(applyUpgradeCard(nonStringAppliedState, overheatBlast.id)).toBe(true);
    // After equipping overheatBlast alongside non-string appliedUpgrades, purgeShield is still blocked cleanly
    expect(countEligibleUpgrades(nonStringAppliedState, [purgeShield])).toBe(0);
    expect(rollUpgradeChoices(nonStringAppliedState, 3, [purgeShield])).toEqual([]);
    expect(applyUpgradeCard(nonStringAppliedState, purgeShield.id, [purgeShield])).toBe(false);

    // 3. Non-string draftPolicy.exclusiveGroup (123, null) rejected safely without crashing
    const numericGroupCard = {
      ...purgeShield,
      id: 'bad-exclusive-group-num',
      draftPolicy: { ...purgeShield.draftPolicy, exclusiveGroup: 123 },
    } as unknown as UpgradeCardDef;
    const nullGroupCard = {
      ...purgeShield,
      id: 'bad-exclusive-group-null',
      draftPolicy: { ...purgeShield.draftPolicy, exclusiveGroup: null },
    } as unknown as UpgradeCardDef;

    expect(isValidUpgradeCardEntry(numericGroupCard)).toBe(false);
    expect(isValidUpgradeCardEntry(nullGroupCard)).toBe(false);

    const groupCheckState = createSimState(91303, { totalTides: 6 });
    groupCheckState.tide = 4;
    expect(() =>
      countEligibleUpgrades(groupCheckState, [numericGroupCard, nullGroupCard, purgeShield]),
    ).not.toThrow();
    expect(
      countEligibleUpgrades(groupCheckState, [numericGroupCard, nullGroupCard, purgeShield]),
    ).toBe(1);
    expect(
      rollUpgradeChoices(groupCheckState, 3, [numericGroupCard, nullGroupCard, purgeShield]).map(
        (c) => c.id,
      ),
    ).toEqual([purgeShield.id]);
    expect(
      applyUpgradeCard(groupCheckState, numericGroupCard.id, [numericGroupCard, nullGroupCard]),
    ).toBe(false);
    expect(
      applyUpgradeCard(groupCheckState, nullGroupCard.id, [numericGroupCard, nullGroupCard]),
    ).toBe(false);
  });

  it('Wave-9 Finding 5: clamps extreme finite turretAdapter inputs to engine upper bounds (preventing Infinity fallback to defaults) and provides fallback projectileRadius for unknown delivery', () => {
    const extremeBonuses = {
      damageBonusRatio: 1e308,
      coolRateBonusRatio: 1e308,
      maxHpBonus: 1e308,
    };

    for (const def of TURRETS) {
      const opts = turretDefToCreateSimOptions(def, extremeBonuses);
      expect(Number.isFinite(opts.turretSpec.damage)).toBe(true);
      expect(Number.isFinite(opts.turretSpec.coolRate)).toBe(true);
      expect(Number.isFinite(opts.turretSpec.overheatCoolRate)).toBe(true);
      expect(Number.isFinite(opts.turretSpec.burnDps ?? 0)).toBe(true);
      expect(Number.isFinite(opts.maxHp)).toBe(true);
      expect(Number.isFinite(opts.clearHealAmount)).toBe(true);

      expect(opts.turretSpec.damage).toBe(1_000_000_000);
      expect(opts.turretSpec.coolRate).toBe(1_000_000);
      expect(opts.maxHp).toBe(1_000_000_000);
      if (def.stats.burnDps > 0) {
        expect(opts.turretSpec.burnDps).toBe(1_000_000);
      } else {
        expect(opts.turretSpec.burnDps).toBe(0);
      }

      // Passing adapted options into createSimState must preserve capped values (NEVER fall back to defaults 20/26/100/0)
      const sim = createSimState(90501, opts);
      expect(sim.turret.spec.damage).toBe(1_000_000_000);
      expect(sim.turret.spec.coolRate).toBe(1_000_000);
      expect(sim.maxHp).toBe(1_000_000_000);
      if (def.stats.burnDps > 0) {
        expect(sim.turret.spec.burnDps).toBe(1_000_000);
      }
    }

    // Extreme finite TurretDef fields: tiny overheatLockSec (1e-308) and huge finite stats
    const cinder = TURRETS.find((t) => t.id === 'cinderlob')!;
    const extremeDef: TurretDef = {
      ...cinder,
      stats: {
        ...cinder.stats,
        damage: 1e308,
        fireRate: 1e308,
        projectileCount: 1e308,
        projectileSpeed: 1e308,
        pierce: 1e308,
        spreadDeg: 1e308,
        heatSpreadDeg: 1e308,
        heatPerShot: 1e308,
        coolPerSec: 1e308,
        overheatLockSec: 1e-308,
        knockback: 1e308,
        critMultiplier: 1e308,
        range: 1e308,
        optimalRangeMax: 1e308,
        pierceDamageRamp: 1e308,
        fuseSec: 1e308,
        blastRadius: 1e308,
        returnDamageMult: 1e308,
        burnDps: 1e308,
        burnDurationSec: 1e308,
      },
      hull: {
        maxHp: 1e308,
        tideClearRepair: 1e308,
      },
      feel: {
        ...cinder.feel,
        hitstopMs: 1e308,
      },
    };

    const extremeOpts = turretDefToCreateSimOptions(extremeDef, extremeBonuses);
    expect(extremeOpts.turretSpec.overheatCoolRate).toBe(1_000_000);
    expect(extremeOpts.turretSpec.spreadRad).toBe(Math.PI / 2);
    expect(extremeOpts.turretSpec.heatSpreadRad).toBe(Math.PI / 2);
    expect(extremeOpts.turretSpec.damage).toBe(1_000_000_000);
    expect(extremeOpts.turretSpec.coolRate).toBe(1_000_000);
    expect(extremeOpts.turretSpec.burnDps).toBe(1_000_000);
    expect(extremeOpts.turretSpec.fireRate).toBe(1_000);
    expect(extremeOpts.turretSpec.projectileSpeed).toBe(100_000);
    expect(extremeOpts.turretSpec.projectileCount).toBe(64);
    expect(extremeOpts.turretSpec.pierce).toBe(1_000);
    expect(extremeOpts.maxHp).toBe(1_000_000_000);
    expect(extremeOpts.clearHealAmount).toBe(1_000_000_000);

    const extremeSim = createSimState(90502, extremeOpts);
    expect(extremeSim.turret.spec.overheatCoolRate).toBe(1_000_000);
    expect(extremeSim.turret.spec.spreadRad).toBe(Math.PI / 2);
    expect(extremeSim.turret.spec.heatSpreadRad).toBe(Math.PI / 2);
    expect(extremeSim.turret.spec.damage).toBe(1_000_000_000);
    expect(extremeSim.maxHp).toBe(1_000_000_000);
    expect(extremeSim.clearHealAmount).toBe(1_000_000_000);

    // Runtime unknown delivery must fall back to DEFAULT_TURRET_SPEC.projectileRadius (never undefined)
    const unknownDeliveryDef: TurretDef = {
      ...cinder,
      delivery: 'unknown_orbital_beam' as unknown as TurretDelivery,
    };
    const unknownSpec = turretDefToSimSpec(unknownDeliveryDef);
    expect(unknownSpec.projectileRadius).toBe(DEFAULT_TURRET_SPEC.projectileRadius);
    expect(Number.isFinite(unknownSpec.projectileRadius)).toBe(true);

    // Normal turret + normal bonuses preserve exact legacy numeric output
    const normalOpts = turretDefToCreateSimOptions(cinder, {
      damageBonusRatio: 0.15,
      coolRateBonusRatio: 0.12,
      maxHpBonus: 25,
    });
    expect(normalOpts.turretSpec.damage).toBe(Number((cinder.stats.damage * 1.15).toFixed(2)));
    expect(normalOpts.turretSpec.coolRate).toBe(
      Number((cinder.stats.coolPerSec * 1.12).toFixed(2)),
    );
    expect(normalOpts.turretSpec.burnDps).toBe(Number((cinder.stats.burnDps * 1.15).toFixed(2)));
    expect(normalOpts.maxHp).toBe(cinder.hull.maxHp + 25);

    // Zero damage with 1e308 bonus stays 0 (never NaN); sub-minimum positive fireRate/speed clamp to engine floors
    const zeroAndFloorDef: TurretDef = {
      ...cinder,
      stats: {
        ...cinder.stats,
        damage: 0,
        burnDps: 0,
        fireRate: 1e-308,
        projectileSpeed: 1e-308,
      },
    };
    const floorSpec = turretDefToSimSpec(zeroAndFloorDef, extremeBonuses);
    expect(floorSpec.damage).toBe(0);
    expect(floorSpec.burnDps).toBe(0);
    expect(floorSpec.fireRate).toBe(0.01);
    expect(floorSpec.projectileSpeed).toBe(1);
  });

  it('Retro P1-1: isValidUpgradeCardEntry hardens draftPolicy scalar fields and Proxy/sparse/non-string excludedTurrets & conflictsWithCardIds without crashing eligibility/roll pipeline', () => {
    const SEED = 20261101;
    const validCard = UPGRADE_CARDS[0]!;
    const validCard2 = UPGRADE_CARDS[1]!;

    const hits = {
      excludedLen: 0,
      excludedElem0: 0,
      conflictsLen: 0,
      conflictsElem0: 0,
      minTide: 0,
      maxStacks: 0,
      requiresBurnSource: 0,
      exclusiveGroup: 0,
    };

    const throwingExcludedLenProxy = new Proxy(['ashrain'], {
      get(target, prop, receiver) {
        if (prop === 'length') {
          hits.excludedLen += 1;
          throw new Error('boom:excludedTurrets.length');
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const throwingExcludedElem0Proxy = new Proxy(['ashrain'], {
      get(target, prop, receiver) {
        if (prop === '0') {
          hits.excludedElem0 += 1;
          throw new Error('boom:excludedTurrets.0');
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const throwingConflictsLenProxy = new Proxy([validCard.id], {
      get(target, prop, receiver) {
        if (prop === 'length') {
          hits.conflictsLen += 1;
          throw new Error('boom:conflictsWithCardIds.length');
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const throwingConflictsElem0Proxy = new Proxy([validCard.id], {
      get(target, prop, receiver) {
        if (prop === '0') {
          hits.conflictsElem0 += 1;
          throw new Error('boom:conflictsWithCardIds.0');
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const sparseArr = new Array(2);
    sparseArr[1] = 'ashrain';
    const hugeSparseArr: string[] = [];
    hugeSparseArr[50_000] = 'ashrain';

    const throwingExcludedLenCard = {
      ...validCard,
      id: 'p1-1-proxy-excl-len',
      draftPolicy: { minTide: 1, maxStacks: 1, excludedTurrets: throwingExcludedLenProxy },
    } as unknown as AnyUpgradeCardDef;
    const throwingExcludedElem0Card = {
      ...validCard,
      id: 'p1-1-proxy-excl-0',
      draftPolicy: { minTide: 1, maxStacks: 1, excludedTurrets: throwingExcludedElem0Proxy },
    } as unknown as AnyUpgradeCardDef;
    const throwingConflictsLenCard = {
      ...validCard,
      id: 'p1-1-proxy-conf-len',
      draftPolicy: { minTide: 1, maxStacks: 1, conflictsWithCardIds: throwingConflictsLenProxy },
    } as unknown as AnyUpgradeCardDef;
    const throwingConflictsElem0Card = {
      ...validCard,
      id: 'p1-1-proxy-conf-0',
      draftPolicy: { minTide: 1, maxStacks: 1, conflictsWithCardIds: throwingConflictsElem0Proxy },
    } as unknown as AnyUpgradeCardDef;

    const throwingMinTideCard = {
      ...validCard,
      id: 'p1-1-throw-mintide',
      draftPolicy: Object.defineProperty({ maxStacks: 1 }, 'minTide', {
        enumerable: true,
        get() {
          hits.minTide += 1;
          throw new Error('boom:minTide');
        },
      }),
    } as unknown as AnyUpgradeCardDef;
    const throwingMaxStacksCard = {
      ...validCard,
      id: 'p1-1-throw-maxstacks',
      draftPolicy: Object.defineProperty({ minTide: 1 }, 'maxStacks', {
        enumerable: true,
        get() {
          hits.maxStacks += 1;
          throw new Error('boom:maxStacks');
        },
      }),
    } as unknown as AnyUpgradeCardDef;
    const throwingRequiresBurnCard = {
      ...validCard,
      id: 'p1-1-throw-burn',
      draftPolicy: Object.defineProperty({ minTide: 1, maxStacks: 1 }, 'requiresBurnSource', {
        enumerable: true,
        get() {
          hits.requiresBurnSource += 1;
          throw new Error('boom:requiresBurnSource');
        },
      }),
    } as unknown as AnyUpgradeCardDef;
    const throwingExclusiveGroupCard = {
      ...validCard,
      id: 'p1-1-throw-excl-group',
      draftPolicy: Object.defineProperty({ minTide: 1, maxStacks: 1 }, 'exclusiveGroup', {
        enumerable: true,
        get() {
          hits.exclusiveGroup += 1;
          throw new Error('boom:exclusiveGroup');
        },
      }),
    } as unknown as AnyUpgradeCardDef;

    const malformedPolicyCards: readonly AnyUpgradeCardDef[] = [
      throwingExcludedLenCard,
      throwingExcludedElem0Card,
      throwingConflictsLenCard,
      throwingConflictsElem0Card,
      throwingMinTideCard,
      throwingMaxStacksCard,
      throwingRequiresBurnCard,
      throwingExclusiveGroupCard,
      {
        ...validCard,
        id: 'p1-1-sparse-excl',
        draftPolicy: { minTide: 1, maxStacks: 1, excludedTurrets: sparseArr },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-nonstring-excl',
        draftPolicy: { minTide: 1, maxStacks: 1, excludedTurrets: [123, null] },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-huge-sparse-excl',
        draftPolicy: { minTide: 1, maxStacks: 1, excludedTurrets: hugeSparseArr },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-sparse-conf',
        draftPolicy: { minTide: 1, maxStacks: 1, conflictsWithCardIds: sparseArr },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-nonstring-conf',
        draftPolicy: { minTide: 1, maxStacks: 1, conflictsWithCardIds: [42] },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-bad-mintide',
        draftPolicy: { minTide: '1', maxStacks: 1 },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-bad-maxstacks',
        draftPolicy: { minTide: 1, maxStacks: null },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-bad-requires-burn',
        draftPolicy: { minTide: 1, maxStacks: 1, requiresBurnSource: 'true' },
      } as unknown as AnyUpgradeCardDef,
      {
        ...validCard,
        id: 'p1-1-bad-excl-group',
        draftPolicy: { minTide: 1, maxStacks: 1, exclusiveGroup: 99 },
      } as unknown as AnyUpgradeCardDef,
    ];

    for (const bad of malformedPolicyCards) {
      expect(() => isValidUpgradeCardEntry(bad), `no throw for ${bad.id}`).not.toThrow();
      expect(isValidUpgradeCardEntry(bad), `reject ${bad.id}`).toBe(false);
    }

    expect(hits).toEqual({
      excludedLen: 2,
      excludedElem0: 2,
      conflictsLen: 2,
      conflictsElem0: 2,
      minTide: 2,
      maxStacks: 2,
      requiresBurnSource: 2,
      exclusiveGroup: 2,
    });

    // Pipeline resilience: createSimState, countEligibleUpgrades, rollUpgradeChoices, applyUpgradeCard
    const mixedPool: readonly AnyUpgradeCardDef[] = [...malformedPolicyCards, validCard, validCard2];
    const sim = createSimState(SEED, { upgradeCards: mixedPool });
    expect(resolveRegisteredCardPool(sim).map((c) => c.id)).toEqual([validCard.id, validCard2.id]);
    expect(countEligibleUpgrades(sim)).toBe(2);
    expect(rollUpgradeChoices(sim, 3).map((c) => c.id).sort()).toEqual(
      [validCard.id, validCard2.id].sort(),
    );

    // Direct cardPool override with non-empty appliedUpgrades exercises reverse-conflict & eligibility paths
    const directSim = createSimState(SEED + 1);
    directSim.appliedUpgrades.push(validCard2.id);
    expect(() => countEligibleUpgrades(directSim, mixedPool)).not.toThrow();
    expect(countEligibleUpgrades(directSim, mixedPool)).toBe(1);
    expect(() => rollUpgradeChoices(directSim, 3, mixedPool)).not.toThrow();
    expect(rollUpgradeChoices(directSim, 3, mixedPool).map((c) => c.id)).toEqual([validCard.id]);
    expect(applyUpgradeCard(directSim, 'p1-1-proxy-excl-len', mixedPool)).toBe(false);
    expect(applyUpgradeCard(directSim, validCard.id, mixedPool)).toBe(true);
  });

  it('Retro P1-2: hardens sim card/tuning pool entries against null/non-array, throwing element getters, huge sparse arrays, and TOCTOU card.id across full pipeline + hashSimState', () => {
    const SEED = 20261102;
    const validCard = UPGRADE_CARDS[0]!;
    const validTuning = FIELD_TUNINGS[0]!;

    // 1. upgradeCards: null in createSimState & registerUpgradeCards & direct overrides
    let nullPoolSim!: SimState;
    expect(() => {
      nullPoolSim = createSimState(SEED, {
        upgradeCards: null as unknown as AnyUpgradeCardDef[],
      });
    }).not.toThrow();
    expect(resolveRegisteredCardPool(nullPoolSim)).toEqual([]);
    expect(countEligibleUpgrades(nullPoolSim)).toBe(0);
    expect(rollUpgradeChoices(nullPoolSim, 3)).toEqual([]);
    expect(() => hashSimState(nullPoolSim)).not.toThrow();

    let nullMergeSim!: SimState;
    expect(() => {
      nullMergeSim = createSimState(SEED + 1, {
        upgradeCards: null as unknown as AnyUpgradeCardDef[],
        includeExpansionCards: true,
      });
    }).not.toThrow();
    expect(resolveRegisteredCardPool(nullMergeSim).map((c) => c.id)).toEqual(
      EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id),
    );
    expect(() => hashSimState(nullMergeSim)).not.toThrow();

    const regNullSim = createSimState(SEED + 2);
    expect(() =>
      registerUpgradeCards(regNullSim, null as unknown as AnyUpgradeCardDef[]),
    ).not.toThrow();
    expect(resolveRegisteredCardPool(regNullSim)).toEqual([]);
    expect(() => hashSimState(regNullSim)).not.toThrow();

    const directNullSim = createSimState(SEED + 3);
    expect(() =>
      countEligibleUpgrades(directNullSim, null as unknown as AnyUpgradeCardDef[]),
    ).not.toThrow();
    expect(countEligibleUpgrades(directNullSim, null as unknown as AnyUpgradeCardDef[])).toBe(0);
    expect(rollUpgradeChoices(directNullSim, 3, null as unknown as AnyUpgradeCardDef[])).toEqual(
      [],
    );
    expect(
      applyUpgradeCard(directNullSim, validCard.id, null as unknown as AnyUpgradeCardDef[]),
    ).toBe(false);

    // 2. Throwing array element getter in cardPool
    const throwingElemPool: AnyUpgradeCardDef[] = [];
    Object.defineProperty(throwingElemPool, 0, {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom:pool[0]');
      },
    });
    throwingElemPool[1] = validCard;

    let elemSim!: SimState;
    expect(() => {
      elemSim = createSimState(SEED + 4, { upgradeCards: throwingElemPool });
    }).not.toThrow();
    expect(resolveRegisteredCardPool(elemSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(countEligibleUpgrades(elemSim, throwingElemPool)).toBe(1);
    expect(rollUpgradeChoices(elemSim, 3, throwingElemPool).map((c) => c.id)).toEqual([
      validCard.id,
    ]);
    expect(applyUpgradeCard(elemSim, validCard.id, throwingElemPool)).toBe(true);
    expect(() => hashSimState(elemSim)).not.toThrow();

    // 3. Huge sparse card pool & field tuning pool (sparse[200_000_000]) must complete immediately without hanging
    const sparseCardPool: AnyUpgradeCardDef[] = [];
    sparseCardPool[200_000_000] = validCard;
    const sparseTuningPool: FieldTuningDef[] = [];
    sparseTuningPool[200_000_000] = validTuning;

    const sparseSim = createSimState(SEED + 5, {
      upgradeCards: sparseCardPool,
      fieldTunings: sparseTuningPool,
    });
    expect(resolveRegisteredCardPool(sparseSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(countEligibleUpgrades(sparseSim, sparseCardPool)).toBe(1);
    expect(rollUpgradeChoices(sparseSim, 3, sparseCardPool).map((c) => c.id)).toEqual([
      validCard.id,
    ]);
    expect(countEligibleFieldTunings(sparseSim)).toBe(1);
    expect(() => hashSimState(sparseSim)).not.toThrow();

    // 4. TOCTOU card.id (1st read returns valid string, 2nd read returns 999 or throws)
    const makeToctouNumIdCard = (): AnyUpgradeCardDef => {
      let reads = 0;
      const card = { ...validCard };
      Object.defineProperty(card, 'id', {
        enumerable: true,
        configurable: true,
        get() {
          reads += 1;
          return reads === 1 ? 'toctou-num-999' : (999 as unknown as string);
        },
      });
      return card as unknown as AnyUpgradeCardDef;
    };
    const makeToctouThrowIdCard = (): AnyUpgradeCardDef => {
      let reads = 0;
      const card = { ...validCard };
      Object.defineProperty(card, 'id', {
        enumerable: true,
        configurable: true,
        get() {
          reads += 1;
          if (reads === 1) {
            return 'toctou-throw-id';
          }
          throw new Error('boom:toctou-2nd-id');
        },
      });
      return card as unknown as AnyUpgradeCardDef;
    };

    const toctouSim = createSimState(SEED + 6, {
      upgradeCards: [makeToctouNumIdCard(), makeToctouThrowIdCard(), validCard],
    });
    expect(resolveRegisteredCardPool(toctouSim).map((c) => c.id)).toEqual([validCard.id]);
    expect(toctouSim.expansionMods?.poolCardIds).toEqual([validCard.id]);
    expect(() => hashSimState(toctouSim)).not.toThrow();

    const toctouMergeSim = createSimState(SEED + 7, {
      includeExpansionCards: true,
      upgradeCards: [makeToctouNumIdCard(), makeToctouThrowIdCard(), validCard],
    });
    expect(resolveRegisteredCardPool(toctouMergeSim).map((c) => c.id)).toEqual([
      validCard.id,
      ...EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id),
    ]);
    expect(toctouMergeSim.expansionMods?.poolCardIds?.includes(999 as unknown as string)).toBe(
      false,
    );
    expect(() => hashSimState(toctouMergeSim)).not.toThrow();

    const toctouRegSim = createSimState(SEED + 8);
    expect(() =>
      registerUpgradeCards(toctouRegSim, [makeToctouNumIdCard(), makeToctouThrowIdCard()]),
    ).not.toThrow();
    expect(resolveRegisteredCardPool(toctouRegSim)).toEqual([]);
    expect(toctouRegSim.expansionMods?.poolCardIds).toEqual([]);
    expect(() => hashSimState(toctouRegSim)).not.toThrow();

    const toctouOverrideSim = createSimState(SEED + 9);
    expect(() =>
      countEligibleUpgrades(toctouOverrideSim, [
        makeToctouNumIdCard(),
        makeToctouThrowIdCard(),
        validCard,
      ]),
    ).not.toThrow();
    expect(
      countEligibleUpgrades(toctouOverrideSim, [
        makeToctouNumIdCard(),
        makeToctouThrowIdCard(),
        validCard,
      ]),
    ).toBe(1);
    expect(
      rollUpgradeChoices(toctouOverrideSim, 3, [
        makeToctouNumIdCard(),
        makeToctouThrowIdCard(),
        validCard,
      ]).map((c) => c.id),
    ).toEqual([validCard.id]);
    expect(
      applyUpgradeCard(toctouOverrideSim, 'toctou-num-999', [
        makeToctouNumIdCard(),
        makeToctouThrowIdCard(),
        validCard,
      ]),
    ).toBe(false);
    expect(
      applyUpgradeCard(toctouOverrideSim, 'toctou-throw-id', [
        makeToctouNumIdCard(),
        makeToctouThrowIdCard(),
        validCard,
      ]),
    ).toBe(false);
    expect(
      applyUpgradeCard(toctouOverrideSim, validCard.id, [
        makeToctouNumIdCard(),
        makeToctouThrowIdCard(),
        validCard,
      ]),
    ).toBe(true);
    expect(() => hashSimState(toctouOverrideSim)).not.toThrow();
  });

  it('Wave-11 P1-3: sanitizeTurretSpec handles feel: null and missing/empty/non-string id/name safely with fallback defaults and valid hashSimState', () => {
    const SEED = 20261103;

    // 1. feel: null (e.g. JSON-deserialized TurretSpec)
    let nullFeelSim!: SimState;
    expect(() => {
      nullFeelSim = createSimState(SEED, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          feel: null as unknown as TurretSpec['feel'],
        },
      });
    }).not.toThrow();
    expect(nullFeelSim.turret.spec.feel).toBeUndefined();
    expect(nullFeelSim.turret.spec.id).toBe(DEFAULT_TURRET_SPEC.id);
    expect(nullFeelSim.turret.spec.name).toBe(DEFAULT_TURRET_SPEC.name);
    const nullFeelHash = hashSimState(nullFeelSim);
    expect(nullFeelHash).toBe(hashSimState(structuredClone(nullFeelSim)));
    expect(nullFeelHash).toBe(hashSimState(JSON.parse(JSON.stringify(nullFeelSim)) as SimState));

    // 2. Missing / empty / non-string id & name fall back to DEFAULT_TURRET_SPEC defaults
    const badIdentityCases: readonly Partial<Record<'id' | 'name', unknown>>[] = [
      { id: undefined, name: undefined },
      { id: null, name: null },
      { id: '', name: '' },
      { id: 123, name: 456 },
      { id: { bad: true }, name: ['bad'] },
    ];

    for (let i = 0; i < badIdentityCases.length; i += 1) {
      const bad = badIdentityCases[i]!;
      let sim!: SimState;
      expect(() => {
        sim = createSimState(SEED + 10 + i, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            id: bad.id as unknown as string,
            name: bad.name as unknown as string,
            feel: null as unknown as TurretSpec['feel'],
          },
        });
      }).not.toThrow();
      expect(sim.turret.spec.id).toBe(DEFAULT_TURRET_SPEC.id);
      expect(sim.turret.spec.name).toBe(DEFAULT_TURRET_SPEC.name);
      expect(() => hashSimState(sim)).not.toThrow();
    }

    // 3. Valid custom id/name/feel preserved intact
    const validSim = createSimState(SEED + 99, {
      turretSpec: {
        ...DEFAULT_TURRET_SPEC,
        id: 'custom-turret-w11',
        name: '定制炮台',
        feel: { hitstopMs: 32, recoilTier: 'heavy' },
      },
    });
    expect(validSim.turret.spec.id).toBe('custom-turret-w11');
    expect(validSim.turret.spec.name).toBe('定制炮台');
    expect(validSim.turret.spec.feel).toEqual({ hitstopMs: 32, recoilTier: 'heavy' });
    expect(() => hashSimState(validSim)).not.toThrow();
  });

  it('Wave-11 P2-5: createSimState with startTide: 10 reuses resolveRegisteredTuningPool(state) so custom options.fieldTunings entries are read exactly once (zero fast-forward rereads & zero TOCTOU)', () => {
    const SEED = 20261104;
    const baseTunings = FIELD_TUNINGS.slice(0, 3);
    const readCounts = baseTunings.map(() => ({
      id: 0,
      name: 0,
      summary: 0,
      effect: 0,
    }));

    const trackedTunings: FieldTuningDef[] = baseTunings.map((src, idx) => {
      const counts = readCounts[idx]!;
      const tracked: Record<string, unknown> = {
        ...(src.minTide !== undefined ? { minTide: src.minTide } : {}),
        ...(src.maxStacks !== undefined ? { maxStacks: src.maxStacks } : {}),
      };
      Object.defineProperty(tracked, 'id', {
        enumerable: true,
        get() {
          counts.id += 1;
          if (counts.id > 1) {
            throw new Error(`toctou:tuning[${idx}].id reread #${counts.id}`);
          }
          return src.id;
        },
      });
      Object.defineProperty(tracked, 'name', {
        enumerable: true,
        get() {
          counts.name += 1;
          return src.name;
        },
      });
      Object.defineProperty(tracked, 'summary', {
        enumerable: true,
        get() {
          counts.summary += 1;
          return src.summary;
        },
      });
      Object.defineProperty(tracked, 'effect', {
        enumerable: true,
        get() {
          counts.effect += 1;
          if (counts.effect > 1) {
            throw new Error(`toctou:tuning[${idx}].effect reread #${counts.effect}`);
          }
          return src.effect;
        },
      });
      return tracked as unknown as FieldTuningDef;
    });

    const sim = createSimState(SEED, {
      startTide: 10,
      totalTides: 10,
      fieldTunings: trackedTunings,
    });

    expect(sim.tide).toBe(10);
    // Every custom tuning entry property must have been read exactly once during registerFieldTunings (0 rereads during fast-forward!)
    for (let i = 0; i < readCounts.length; i += 1) {
      expect(readCounts[i], `entry[${i}] read counts`).toEqual({
        id: 1,
        name: 1,
        summary: 1,
        effect: 1,
      });
    }

    // resolveRegisteredTuningPool must be exported and return the exact cached sanitized pool
    const registeredPool = resolveRegisteredTuningPool(sim);
    expect(registeredPool.map((t) => t.id)).toEqual(baseTunings.map((t) => t.id));

    // Post-fast-forward draft/apply operations continue using the cached sanitized pool with zero rereads
    expect(countEligibleFieldTunings(sim)).toBeGreaterThan(0);
    const rolled = rollFieldTuningChoices(sim, 3);
    expect(rolled.length).toBeGreaterThan(0);
    for (const choice of rolled) {
      expect(registeredPool.some((t) => t.id === choice.id)).toBe(true);
    }
    expect(applyFieldTuning(sim, rolled[0]!.id)).toBe(true);
    for (let i = 0; i < readCounts.length; i += 1) {
      expect(readCounts[i], `entry[${i}] post-combat read counts`).toEqual({
        id: 1,
        name: 1,
        summary: 1,
        effect: 1,
      });
    }

    // Fast-forward must have applied field tunings exclusively from the custom pool (identical to a clean copy)
    const refSim = createSimState(SEED, {
      startTide: 10,
      totalTides: 10,
      fieldTunings: baseTunings,
    });
    const refRolled = rollFieldTuningChoices(refSim, 3);
    expect(refRolled).toEqual(rolled);
    expect(applyFieldTuning(refSim, refRolled[0]!.id)).toBe(true);
    expect(hashSimState(sim)).toBe(hashSimState(refSim));
  });

  it('Retro-R2 P1-1: readArrayLengthSafe and forEachSafeArrayElement enforce ECMA-262 max array length (0xffffffff) and index (0xfffffffe), rejecting forged length > 0xffffffff and expando key 4294967295', () => {
    const SEED = 20261111;
    const validCard = UPGRADE_CARDS[0]!;

    // 1. Proxy forging length = 0x100000000 (4294967296 > 0xffffffff) with expando key '4294967295'
    const overMaxTarget: AnyUpgradeCardDef[] = [];
    (overMaxTarget as unknown as Record<string, unknown>)['4294967295'] = validCard;
    const forgedOverMaxPool = new Proxy(overMaxTarget, {
      get(target, prop, receiver) {
        if (prop === 'length') {
          return 0x100000000;
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const sim = createSimState(SEED);
    expect(countEligibleUpgrades(sim, forgedOverMaxPool)).toBe(0);
    expect(rollUpgradeChoices(sim, 3, forgedOverMaxPool)).toEqual([]);
    expect(applyUpgradeCard(sim, validCard.id, forgedOverMaxPool)).toBe(false);
    const regOverMaxSim = createSimState(SEED + 1, { upgradeCards: forgedOverMaxPool });
    expect(resolveRegisteredCardPool(regOverMaxSim)).toEqual([]);
    expect(regOverMaxSim.expansionMods?.emptyCardPool).toBe(true);

    // 2. Proxy forging length = Number.MAX_SAFE_INTEGER with expando key '4294967295'
    const safeIntMaxPool = new Proxy(overMaxTarget as unknown as AnyUpgradeCardDef[], {
      get(target, prop, receiver) {
        if (prop === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(countEligibleUpgrades(sim, safeIntMaxPool)).toBe(0);
    expect(rollUpgradeChoices(sim, 3, safeIntMaxPool)).toEqual([]);

    // 3. Valid ECMA-262 max length (0xffffffff) with expando key '4294967295' (must NOT leak) and valid max index '4294967294' (accepted)
    const boundaryTarget: AnyUpgradeCardDef[] = [];
    (boundaryTarget as unknown as Record<string, unknown>)['4294967295'] = UPGRADE_CARDS[1]!;
    const boundaryOnlyExpandoPool = new Proxy(boundaryTarget, {
      get(target, prop, receiver) {
        if (prop === 'length') {
          return 0xffffffff;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(countEligibleUpgrades(sim, boundaryOnlyExpandoPool)).toBe(0);

    const validMaxIdxArr: AnyUpgradeCardDef[] = [];
    validMaxIdxArr[0xfffffffe] = validCard;
    (validMaxIdxArr as unknown as Record<string, unknown>)['4294967295'] = UPGRADE_CARDS[1]!;
    expect(countEligibleUpgrades(sim, validMaxIdxArr)).toBe(1);
    expect(rollUpgradeChoices(sim, 3, validMaxIdxArr).map((c) => c.id)).toEqual([validCard.id]);
  });

  it('Retro-R2 P1-2: forEachSafeArrayElement slow path uses Object.getOwnPropertyNames with bounded raw key scan (zero getOwnPropertyDescriptor trap amplification, constant time under 50k non-index/ownKeys flood, unified non-enumerable index)', () => {
    const SEED = 20261112;
    const validCard = UPGRADE_CARDS[0]!;
    const sim = createSimState(SEED);

    // 1. Sparse array (length > 4096) with 50,000 non-index properties + 1 valid card at high index
    const floodArr: AnyUpgradeCardDef[] = [];
    floodArr[200_000] = validCard;
    const floodRecord = floodArr as unknown as Record<string, unknown>;
    for (let i = 0; i < 50_000; i += 1) {
      floodRecord[`nonIdx_${i}`] = i;
    }
    let realArrGopdCalls = 0;
    const trackedFloodArr = new Proxy(floodArr, {
      getOwnPropertyDescriptor(target, prop) {
        realArrGopdCalls += 1;
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    });
    expect(countEligibleUpgrades(sim, trackedFloodArr)).toBe(1);
    expect(realArrGopdCalls).toBe(0);

    // 2. Hostile Proxy ownKeys flood: 50,000 non-index keys BEFORE a trailing index '49999'
    const proxyBase: AnyUpgradeCardDef[] = [];
    proxyBase.length = 50_000;
    const floodKeys: string[] = ['length'];
    for (let i = 0; i < 50_000; i += 1) {
      floodKeys.push(`k_${i}`);
    }
    floodKeys.push('49999');

    let gopdTrapCalls = 0;
    let trailingIndexGetCalls = 0;
    const hostileOwnKeysProxy = new Proxy(proxyBase, {
      ownKeys() {
        return floodKeys;
      },
      getOwnPropertyDescriptor(target, prop) {
        gopdTrapCalls += 1;
        if (prop === '49999') {
          return { configurable: true, enumerable: true, value: validCard };
        }
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
      get(target, prop, receiver) {
        if (prop === '49999') {
          trailingIndexGetCalls += 1;
          return validCard;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(countEligibleUpgrades(sim, hostileOwnKeysProxy)).toBe(0);
    expect(gopdTrapCalls).toBe(0);
    expect(trailingIndexGetCalls).toBe(0);

    // 3. Non-enumerable array index in sparse slow path (> 4096) matches dense path semantics
    const nonEnumSparse: AnyUpgradeCardDef[] = [];
    nonEnumSparse.length = 10_000;
    Object.defineProperty(nonEnumSparse, 5_000, {
      value: validCard,
      enumerable: false,
      configurable: true,
    });
    expect(countEligibleUpgrades(sim, nonEnumSparse)).toBe(1);
    expect(rollUpgradeChoices(sim, 3, nonEnumSparse).map((c) => c.id)).toEqual([validCard.id]);
  });

  it('Retro-R2 P2-4: upgradeCards: null matches upgradeCards: [] across emptyCardPool, hashSimState, and structuredClone persistence', () => {
    const SEED = 20261113;
    const nullSim = createSimState(SEED, {
      upgradeCards: null as unknown as AnyUpgradeCardDef[],
    });
    const emptySim = createSimState(SEED, {
      upgradeCards: [],
    });

    expect(nullSim.expansionMods?.emptyCardPool).toBe(true);
    expect(emptySim.expansionMods?.emptyCardPool).toBe(true);
    expect(nullSim.expansionMods?.poolCardIds).toEqual([]);
    expect(emptySim.expansionMods?.poolCardIds).toEqual([]);
    expect(hashSimState(nullSim)).toBe(hashSimState(emptySim));

    const clonedNull = structuredClone(nullSim);
    const clonedEmpty = structuredClone(emptySim);
    expect(resolveRegisteredCardPool(clonedNull)).toEqual([]);
    expect(resolveRegisteredCardPool(clonedEmpty)).toEqual([]);
    expect(countEligibleUpgrades(clonedNull)).toBe(0);
    expect(hashSimState(clonedNull)).toBe(hashSimState(clonedEmpty));
    expect(hashSimState(clonedNull)).toBe(hashSimState(nullSim));

    // Direct registerUpgradeCards(state, null) also matches registerUpgradeCards(state, [])
    const regNull = createSimState(SEED + 1);
    const regEmpty = createSimState(SEED + 1);
    registerUpgradeCards(regNull, null as unknown as AnyUpgradeCardDef[]);
    registerUpgradeCards(regEmpty, []);
    expect(regNull.expansionMods?.emptyCardPool).toBe(true);
    expect(hashSimState(regNull)).toBe(hashSimState(regEmpty));
    expect(resolveRegisteredCardPool(structuredClone(regNull))).toEqual([]);
  });

  it('Retro-R2 P2-1: getEffectiveTurretBlastRadius and computeSplitProjectileMods harden against non-array, throwing element, sparse pool, and TOCTOU ruleHook/effects 2nd-read errors', () => {
    const SEED = 20261114;
    const mortarBaseSpec: TurretSpec = {
      ...DEFAULT_TURRET_SPEC,
      id: 'mortar-p2-1',
      name: '迫炮测试',
      delivery: 'delayed_mortar',
      blastRadius: 100,
      fuseSec: 0.5,
    };
    const customSplitCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[0]!,
      id: 'custom-split-p2-1',
      ruleHook: {
        ...UPGRADE_CARDS[0]!.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 2,
            spreadAddDeg: 12,
            damageMultiplier: 0.75,
            pierceDelta: 0,
            blastRadiusMultiplier: 0.7,
          },
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
    };

    const sim = createSimState(SEED, { turretSpec: mortarBaseSpec });
    sim.appliedUpgrades.push(customSplitCard.id);

    // 1. Non-array badPool inputs
    for (const badPool of [null, 123, 'pool', {}]) {
      expect(() =>
        getEffectiveTurretBlastRadius(sim, badPool as unknown as AnyUpgradeCardDef[]),
      ).not.toThrow();
      expect(
        getEffectiveTurretBlastRadius(sim, badPool as unknown as AnyUpgradeCardDef[]),
      ).toBe(100);
    }

    // 2. Throwing element getter at [0] + valid custom split card at [1]
    const throwingPool: AnyUpgradeCardDef[] = [];
    Object.defineProperty(throwingPool, 0, {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom:blastPool[0]');
      },
    });
    throwingPool[1] = customSplitCard;
    expect(() => getEffectiveTurretBlastRadius(sim, throwingPool)).not.toThrow();
    expect(getEffectiveTurretBlastRadius(sim, throwingPool)).toBeCloseTo(70, 6);

    // 3. Huge sparse pool
    const sparsePool: AnyUpgradeCardDef[] = [];
    sparsePool[200_000_000] = customSplitCard;
    expect(() => getEffectiveTurretBlastRadius(sim, sparsePool)).not.toThrow();
    expect(getEffectiveTurretBlastRadius(sim, sparsePool)).toBeCloseTo(70, 6);

    // 4. TOCTOU ruleHook.effects throws or returns null on 2nd / 3rd read (passing isValidUpgradeCardEntry, failing in engine)
    const makeToctouEffectsCard = (
      mode: 'throw' | 'null',
      failOnRead: number,
    ): AnyUpgradeCardDef => {
      let effectsReads = 0;
      const hook: Record<string, unknown> = {
        ...customSplitCard.ruleHook,
      };
      Object.defineProperty(hook, 'effects', {
        enumerable: true,
        configurable: true,
        get() {
          effectsReads += 1;
          if (effectsReads < failOnRead) {
            return customSplitCard.ruleHook.effects;
          }
          if (mode === 'null') {
            return null;
          }
          throw new Error(`boom:toctou-effects-read-${effectsReads}`);
        },
      });
      return {
        ...customSplitCard,
        ruleHook: hook as unknown as UpgradeCardDef['ruleHook'],
      };
    };

    for (const failOnRead of [2, 3]) {
      const expectedRadius = failOnRead === 2 ? 100 : 70;
      expect(
        () => getEffectiveTurretBlastRadius(sim, [makeToctouEffectsCard('throw', failOnRead)]),
        `blastRadius throw on read ${failOnRead}`,
      ).not.toThrow();
      expect(
        getEffectiveTurretBlastRadius(sim, [makeToctouEffectsCard('throw', failOnRead)]),
      ).toBeCloseTo(expectedRadius, 6);
      expect(
        () => getEffectiveTurretBlastRadius(sim, [makeToctouEffectsCard('null', failOnRead)]),
        `blastRadius null on read ${failOnRead}`,
      ).not.toThrow();
      expect(
        getEffectiveTurretBlastRadius(sim, [makeToctouEffectsCard('null', failOnRead)]),
      ).toBeCloseTo(expectedRadius, 6);
    }

    // 5. TOCTOU ruleHook itself throws on 2nd read
    const makeToctouRuleHookCard = (): AnyUpgradeCardDef => {
      let ruleHookReads = 0;
      const card: AnyUpgradeCardDef = { ...customSplitCard };
      Object.defineProperty(card, 'ruleHook', {
        enumerable: true,
        configurable: true,
        get() {
          ruleHookReads += 1;
          if (ruleHookReads === 1) {
            return customSplitCard.ruleHook;
          }
          throw new Error('boom:toctou-ruleHook-2nd-read');
        },
      });
      return card;
    };
    expect(() => getEffectiveTurretBlastRadius(sim, [makeToctouRuleHookCard()])).not.toThrow();
    expect(getEffectiveTurretBlastRadius(sim, [makeToctouRuleHookCard()])).toBe(100);

    // 6. Firing path exercises computeSplitProjectileMods with TOCTOU ruleHook.effects throwing on 2nd & 3rd read
    for (const failOnRead of [2, 3]) {
      const fireSim = createSimState(SEED + failOnRead, { turretSpec: mortarBaseSpec });
      fireSim.appliedUpgrades.push(customSplitCard.id);
      expect(
        () =>
          stepSim(
            fireSim,
            { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
            undefined,
            [makeToctouEffectsCard('throw', failOnRead)],
          ),
        `stepSim computeSplitProjectileMods throw on read ${failOnRead}`,
      ).not.toThrow();
      expect(fireSim.turret.shotsFired).toBeGreaterThan(0);
      expect(() => hashSimState(fireSim)).not.toThrow();
    }
  });

  it('Retro-R2 P2-2: applyUpgradeCard snapshots effect.kind and fields inside try/catch so throwing effect.kind on 3rd+ read never crashes or partially mutates state', () => {
    const SEED = 20261115;
    const baseSplitEffect = {
      kind: 'split_projectile' as const,
      countMultiplier: 2,
      spreadAddDeg: 10,
      damageMultiplier: 0.8,
      pierceDelta: 0,
      blastRadiusMultiplier: 0.9,
    };

    // Sweep failAt = 1..8 (explicitly covering 3rd read AND post-eligibility reads 5..7) on a 2-effect card
    for (let failAt = 1; failAt <= 8; failAt += 1) {
      let kindReads = 0;
      const toctouEffect: Record<string, unknown> = {
        heatRefund: 5,
        overheatLockCutSec: 0.5,
        passiveCoolMultiplier: 0.85,
      };
      Object.defineProperty(toctouEffect, 'kind', {
        enumerable: true,
        configurable: true,
        get() {
          kindReads += 1;
          if (kindReads >= failAt) {
            throw new Error(`boom:effect.kind-read-${kindReads}`);
          }
          return 'kill_heat_vent';
        },
      });
      const twoEffectCard: UpgradeCardDef = {
        ...UPGRADE_CARDS[0]!,
        id: `toctou-kind-card-${failAt}`,
        ruleHook: {
          ...UPGRADE_CARDS[0]!.ruleHook,
          effects: [
            baseSplitEffect,
            toctouEffect as unknown as UpgradeCardDef['ruleHook']['effects'][number],
          ],
        },
        draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
      };

      const sim = createSimState(SEED + failAt);
      const beforeHash = hashSimState(sim);
      const beforeProjCount = sim.turret.spec.projectileCount;

      let applied = false;
      expect(() => {
        applied = applyUpgradeCard(sim, twoEffectCard.id, [twoEffectCard]);
      }, `no throw for failAt=${failAt}`).not.toThrow();

      if (!applied) {
        // Must have ZERO partial mutation (first effect must NOT have altered turret.spec)
        expect(sim.turret.spec.projectileCount, `no partial turret mutation for failAt=${failAt}`).toBe(
          beforeProjCount,
        );
        expect(sim.appliedUpgrades, `no appliedUpgrades push for failAt=${failAt}`).toEqual([]);
        expect(hashSimState(sim), `identical hash on reject for failAt=${failAt}`).toBe(beforeHash);
      } else {
        expect(sim.appliedUpgrades).toEqual([twoEffectCard.id]);
        expect(sim.turret.spec.projectileCount).toBe(beforeProjCount * 2);
      }
    }

    // Also verify throwing numeric field getter on 2nd effect prevents partial mutation of 1st effect
    const throwingFieldEffect: Record<string, unknown> = {
      kind: 'kill_heat_vent',
      overheatLockCutSec: 0.5,
      passiveCoolMultiplier: 0.85,
    };
    Object.defineProperty(throwingFieldEffect, 'heatRefund', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom:heatRefund');
      },
    });
    const throwingFieldCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[0]!,
      id: 'toctou-field-card',
      ruleHook: {
        ...UPGRADE_CARDS[0]!.ruleHook,
        effects: [
          baseSplitEffect,
          throwingFieldEffect as unknown as UpgradeCardDef['ruleHook']['effects'][number],
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
    };
    const fieldSim = createSimState(SEED + 99);
    const fieldBeforeHash = hashSimState(fieldSim);
    expect(() => applyUpgradeCard(fieldSim, throwingFieldCard.id, [throwingFieldCard])).not.toThrow();
    expect(applyUpgradeCard(fieldSim, throwingFieldCard.id, [throwingFieldCard])).toBe(false);
    expect(hashSimState(fieldSim)).toBe(fieldBeforeHash);
  });

  it('Retro-R2 P2-2 + Wave-12 P2-2: isCardEligible caches conflictsWithCardIds on single read and honors leading-override [unconflictedCardA, cardA, cardB] deduplication', () => {
    const SEED = 20261116;
    const cardA = ALL_CARD_BY_ID['ballistics-casing-bypass']!;
    const cardB = ALL_CARD_BY_ID['tide-armor-salvage-bounty']!;

    const unconflictedCardA: AnyUpgradeCardDef = {
      ...cardA,
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        powerBudget: cardA.draftPolicy.powerBudget,
      },
    };

    // 1. Wave-12 P2-2: leading-override pool [unconflictedCardA, cardA, cardB] unlocks cardB even though trailing cardA & ALL_CARD_BY_ID[cardA.id] conflict with cardB
    const simOverride = createSimState(SEED);
    simOverride.tide = 6;
    simOverride.appliedUpgrades.push(cardA.id);
    const overridePool: readonly AnyUpgradeCardDef[] = [unconflictedCardA, cardA, cardB];

    expect(countEligibleUpgrades(simOverride, overridePool)).toBe(1);
    expect(rollUpgradeChoices(simOverride, 3, overridePool).map((c) => c.id)).toEqual([cardB.id]);
    expect(applyUpgradeCard(simOverride, cardB.id, overridePool)).toBe(true);

    // Control: when conflicting cardA leads [cardA, unconflictedCardA, cardB], cardB remains blocked
    const simControl = createSimState(SEED + 1);
    simControl.tide = 6;
    simControl.appliedUpgrades.push(cardA.id);
    const controlPool: readonly AnyUpgradeCardDef[] = [cardA, unconflictedCardA, cardB];
    expect(countEligibleUpgrades(simControl, controlPool)).toBe(0);
    expect(applyUpgradeCard(simControl, cardB.id, controlPool)).toBe(false);

    // Invalid leading entry with cardA.id is ignored, so first VALID entry (cardA) wins and blocks cardB
    const invalidLeadCardA = {
      id: cardA.id,
      name: 123,
    } as unknown as AnyUpgradeCardDef;
    expect(countEligibleUpgrades(simControl, [invalidLeadCardA, cardA, cardB])).toBe(0);

    // 2. P2-2: single-read caching of policy.conflictsWithCardIds (direct conflict)
    const simDirect = createSimState(SEED + 2);
    simDirect.tide = 6;
    simDirect.appliedUpgrades.push(cardA.id);
    let ownConflictReads = 0;
    const toctouDirectPolicy: Record<string, unknown> = {
      minTide: 1,
      maxStacks: 1,
      powerBudget: 5,
    };
    Object.defineProperty(toctouDirectPolicy, 'conflictsWithCardIds', {
      enumerable: true,
      configurable: true,
      get() {
        ownConflictReads += 1;
        // Read #1: isValidUpgradeCardEntry in forEachValidUpgradeCard
        // Read #2: isValidUpgradeCardEntry in isCardImplemented
        // Read #3: isCardEligible ownConflicts single-read
        // Read #4+: returns [] to catch uncached double-read inside isCardEligible!
        return ownConflictReads <= 3 ? [cardA.id] : [];
      },
    });
    const toctouDirectCardB: AnyUpgradeCardDef = {
      ...cardB,
      id: 'toctou-direct-conflict-card-b',
      draftPolicy: toctouDirectPolicy as unknown as AnyUpgradeCardDef['draftPolicy'],
    };
    expect(countEligibleUpgrades(simDirect, [toctouDirectCardB])).toBe(0);
    expect(ownConflictReads).toBe(3);

    // 3. P2-2: single-read caching of otherPolicy.conflictsWithCardIds (reverse conflict)
    const simReverse = createSimState(SEED + 3);
    simReverse.tide = 6;
    const customAppliedId = 'toctou-reverse-conflict-card-a';
    simReverse.appliedUpgrades.push(customAppliedId);
    let otherConflictReads = 0;
    const toctouOtherPolicy: Record<string, unknown> = {
      minTide: 1,
      maxStacks: 1,
      powerBudget: 5,
    };
    Object.defineProperty(toctouOtherPolicy, 'conflictsWithCardIds', {
      enumerable: true,
      configurable: true,
      get() {
        otherConflictReads += 1;
        // Pool order [cleanCardB, toctouOtherCardA]:
        // Read #1: isValidUpgradeCardEntry in isCardEligible's forEachValidUpgradeCard scan
        // Read #2: isCardEligible otherConflicts single-read
        // Read #3+: returns [] to catch uncached double-read inside isCardEligible!
        return otherConflictReads <= 2 ? [cardB.id] : [];
      },
    });
    const toctouOtherCardA: AnyUpgradeCardDef = {
      ...unconflictedCardA,
      id: customAppliedId,
      draftPolicy: toctouOtherPolicy as unknown as AnyUpgradeCardDef['draftPolicy'],
    };
    expect(countEligibleUpgrades(simReverse, [cardB, toctouOtherCardA])).toBe(0);
  });

  it('Retro-R2 P2-3: createSimState rejects null/primitive/array options.turretSpec and sanitizeTurretSpec caches raw.id/raw.name on single read and handles feel: []/string and whitespace identity', () => {
    const SEED = 20261117;
    const defaultSim = createSimState(SEED);
    const defaultHash = hashSimState(defaultSim);

    // 1. options.turretSpec: null, primitives, and Array (even with expando properties) fall back to DEFAULT_TURRET_SPEC
    const arrayWithExpando = Object.assign([], {
      id: 'array-turret-leak',
      name: '数组泄漏炮',
      damage: 999,
    });
    for (const badSpec of [null, 42, 'ashrain', true, arrayWithExpando]) {
      let sim!: SimState;
      expect(() => {
        sim = createSimState(SEED, {
          turretSpec: badSpec as unknown as TurretSpec,
        });
      }).not.toThrow();
      expect(sim.turret.spec).toEqual(DEFAULT_TURRET_SPEC);
      expect(hashSimState(sim)).toBe(defaultHash);
    }

    // 2. feel: [] and feel: 'heavy' sanitize to undefined without throwing
    for (const badFeel of [[], 'heavy']) {
      let sim!: SimState;
      expect(() => {
        sim = createSimState(SEED + 1, {
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            feel: badFeel as unknown as TurretSpec['feel'],
          },
        });
      }).not.toThrow();
      expect(sim.turret.spec.feel).toBeUndefined();
      expect(() => hashSimState(sim)).not.toThrow();
    }

    // 3. Pure whitespace id/name fall back to DEFAULT_TURRET_SPEC defaults
    for (const ws of ['   ', '\t\n ']) {
      const wsSim = createSimState(SEED + 2, {
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          id: ws,
          name: ws,
        },
      });
      expect(wsSim.turret.spec.id).toBe(DEFAULT_TURRET_SPEC.id);
      expect(wsSim.turret.spec.name).toBe(DEFAULT_TURRET_SPEC.name);
      expect(() => hashSimState(wsSim)).not.toThrow();
    }

    // 4. Single-read caching of raw.id and raw.name in sanitizeTurretSpec (2nd read throws)
    let idReads = 0;
    let nameReads = 0;
    const trackedSpec: Record<string, unknown> = { ...DEFAULT_TURRET_SPEC };
    Object.defineProperty(trackedSpec, 'id', {
      enumerable: true,
      configurable: true,
      get() {
        idReads += 1;
        if (idReads > 1) {
          throw new Error(`toctou:turretSpec.id-read-${idReads}`);
        }
        return 'single-read-turret';
      },
    });
    Object.defineProperty(trackedSpec, 'name', {
      enumerable: true,
      configurable: true,
      get() {
        nameReads += 1;
        if (nameReads > 1) {
          throw new Error(`toctou:turretSpec.name-read-${nameReads}`);
        }
        return '单次读取炮';
      },
    });

    let singleReadSim!: SimState;
    expect(() => {
      singleReadSim = createSimState(SEED + 3, {
        turretSpec: trackedSpec as unknown as TurretSpec,
      });
    }).not.toThrow();
    expect(idReads).toBe(1);
    expect(nameReads).toBe(1);
    expect(singleReadSim.turret.spec.id).toBe('single-read-turret');
    expect(singleReadSim.turret.spec.name).toBe('单次读取炮');
  });

  it('Wave-19 P1-1: getEffectiveTurretBlastRadius and computeSplitProjectileMods scan custom pools at most once, preserve canonical/override parity, and clean scratch across nested TOCTOU throws', () => {
    const SEED = 20261119;
    const mortarSpec: TurretSpec = {
      ...DEFAULT_TURRET_SPEC,
      id: 'mortar-wave19-p1-1',
      name: '迫炮热路径测试',
      delivery: 'delayed_mortar',
      fireRate: 1,
      damage: 40,
      knockback: 20,
      blastRadius: 100,
      fuseSec: 0.5,
      critChance: 0,
    };

    const customSplitCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[0]!,
      id: 'custom-split-wave19-p1-1',
      ruleHook: {
        ...UPGRADE_CARDS[0]!.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 2,
            spreadAddDeg: 10,
            damageMultiplier: 0.65,
            pierceDelta: 0,
            blastRadiusMultiplier: 0.72,
          },
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 3, powerBudget: 5 },
    };

    // (a) T20 full loadout (19 appliedUpgrades: 16 field tunings + 2 non-split rule cards + 1 custom split card)
    //     on a 29-card custom cardPoolOverride with element-read counters on every slot.
    const rawPoolCards: readonly AnyUpgradeCardDef[] = [
      ...ALL_UPGRADE_CARDS.slice(0, 28),
      customSplitCard,
    ];
    let poolElementReads = 0;
    const trackedPool: AnyUpgradeCardDef[] = [];
    for (let idx = 0; idx < rawPoolCards.length; idx += 1) {
      const card = rawPoolCards[idx]!;
      Object.defineProperty(trackedPool, idx, {
        enumerable: true,
        configurable: true,
        get() {
          poolElementReads += 1;
          return card;
        },
      });
    }

    const makeT20AppliedUpgrades = (splitIds: readonly string[]): string[] => {
      const ids: string[] = [];
      for (let i = 0; i < 16; i += 1) {
        ids.push(FIELD_TUNINGS[i % FIELD_TUNINGS.length]!.id);
      }
      ids.push('chassis-kill-vent', 'survival-reactive-counterbarrage', ...splitIds);
      return ids;
    };

    const previewSim = createSimState(SEED, { turretSpec: mortarSpec });
    previewSim.appliedUpgrades.push(...makeT20AppliedUpgrades([customSplitCard.id]));
    expect(previewSim.appliedUpgrades.length).toBe(19);

    poolElementReads = 0;
    const previewRadius = getEffectiveTurretBlastRadius(previewSim, trackedPool);
    expect(previewRadius).toBeCloseTo(72, 6);
    expect(poolElementReads).toBeGreaterThan(0);
    expect(poolElementReads).toBeLessThanOrEqual(trackedPool.length);

    const fireSim = createSimState(SEED + 1, { turretSpec: mortarSpec });
    fireSim.appliedUpgrades.push(...makeT20AppliedUpgrades([customSplitCard.id]));
    poolElementReads = 0;
    stepSim(
      fireSim,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      trackedPool,
    );
    expect(fireSim.turret.shotsFired).toBe(1);
    expect(fireSim.projectiles.length).toBeGreaterThan(0);
    expect(fireSim.projectiles[0]!.blastRadius).toBeCloseTo(72, 6);
    expect(fireSim.projectiles[0]!.knockback).toBeCloseTo(20 * 0.65, 6);
    expect(poolElementReads).toBeGreaterThan(0);
    expect(poolElementReads).toBeLessThanOrEqual(trackedPool.length);

    // (b) Canonical pools (UPGRADE_CARDS, registered ALL_UPGRADE_CARDS, reconstructed clone)
    //     match non-canonical shallow copies bit-identically, and custom override of
    //     'ballistics-trifurcate-prism' does NOT fall back to UPGRADE_CARDS when split_projectile is removed.
    const defaultSim = createSimState(SEED + 2, { turretSpec: mortarSpec });
    defaultSim.appliedUpgrades.push(...makeT20AppliedUpgrades(['ballistics-trifurcate-prism']));
    const defaultCopySim = structuredClone(defaultSim);
    const nonCanonicalBaseCopy: readonly AnyUpgradeCardDef[] = [...UPGRADE_CARDS];

    expect(getEffectiveTurretBlastRadius(defaultSim)).toBeCloseTo(
      getEffectiveTurretBlastRadius(defaultCopySim, nonCanonicalBaseCopy),
      10,
    );
    stepSim(defaultSim, { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 });
    stepSim(
      defaultCopySim,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      nonCanonicalBaseCopy,
    );
    expect(defaultSim.projectiles[0]!.knockback).toBeCloseTo(20 * 0.42, 6);
    expect(hashSimState(defaultSim)).toBe(hashSimState(defaultCopySim));

    const regAllSim = createSimState(SEED + 3, { turretSpec: mortarSpec });
    registerUpgradeCards(regAllSim, ALL_UPGRADE_CARDS);
    regAllSim.appliedUpgrades.push(...makeT20AppliedUpgrades(['ballistics-trifurcate-prism']));
    const reconstructedAllSim = structuredClone(regAllSim);
    const nonCanonicalAllCopy: readonly AnyUpgradeCardDef[] = [...ALL_UPGRADE_CARDS];
    const regAllCopySim = structuredClone(regAllSim);

    expect(getEffectiveTurretBlastRadius(regAllSim)).toBeCloseTo(100, 10);
    expect(getEffectiveTurretBlastRadius(reconstructedAllSim)).toBeCloseTo(100, 10);
    stepSim(regAllSim, { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 });
    stepSim(reconstructedAllSim, { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 });
    stepSim(
      regAllCopySim,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      nonCanonicalAllCopy,
    );
    expect(hashSimState(regAllSim)).toBe(hashSimState(reconstructedAllSim));
    expect(hashSimState(regAllSim)).toBe(hashSimState(regAllCopySim));

    // Custom card overriding 'ballistics-trifurcate-prism' and removing split_projectile
    const overrideNoSplit: UpgradeCardDef = {
      ...UPGRADE_CARDS[0]!,
      id: 'ballistics-trifurcate-prism',
      ruleHook: {
        ...UPGRADE_CARDS[1]!.ruleHook,
      },
    };
    const overrideNoSplitPool: readonly AnyUpgradeCardDef[] = [overrideNoSplit];

    const overrideViaArgSim = createSimState(SEED + 4, { turretSpec: mortarSpec });
    overrideViaArgSim.appliedUpgrades.push('ballistics-trifurcate-prism');
    expect(getEffectiveTurretBlastRadius(overrideViaArgSim, overrideNoSplitPool)).toBeCloseTo(
      100,
      10,
    );
    stepSim(
      overrideViaArgSim,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      overrideNoSplitPool,
    );
    expect(overrideViaArgSim.projectiles[0]!.knockback).toBeCloseTo(20, 6);

    const overrideViaRegSim = createSimState(SEED + 4, { turretSpec: mortarSpec });
    registerUpgradeCards(overrideViaRegSim, overrideNoSplitPool);
    overrideViaRegSim.appliedUpgrades.push('ballistics-trifurcate-prism');
    expect(getEffectiveTurretBlastRadius(overrideViaRegSim)).toBeCloseTo(100, 10);
    stepSim(overrideViaRegSim, { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 });
    expect(overrideViaRegSim.projectiles[0]!.knockback).toBeCloseTo(20, 6);

    // Multiple stacked custom split cards preserve exact IEEE-754 multiplication order and twin-run hash
    const customSplitCardB: UpgradeCardDef = {
      ...customSplitCard,
      id: 'custom-split-wave19-p1-1-b',
      ruleHook: {
        ...customSplitCard.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 2,
            spreadAddDeg: 6,
            damageMultiplier: 0.85,
            pierceDelta: 0,
            blastRadiusMultiplier: 0.8,
          },
        ],
      },
    };
    const multiSplitPool: readonly AnyUpgradeCardDef[] = [customSplitCard, customSplitCardB];
    const multiSimA = createSimState(SEED + 5, { turretSpec: mortarSpec });
    multiSimA.appliedUpgrades.push(
      customSplitCard.id,
      customSplitCardB.id,
      customSplitCard.id,
    );
    const multiSimB = structuredClone(multiSimA);
    const expectedBlastMult = ((1 * 0.72) * 0.8) * 0.72;
    const expectedDmgMult = ((1 * 0.65) * 0.85) * 0.65;
    expect(getEffectiveTurretBlastRadius(multiSimA, multiSplitPool)).toBe(
      100 * expectedBlastMult,
    );
    stepSim(
      multiSimA,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      multiSplitPool,
    );
    stepSim(
      multiSimB,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      multiSplitPool,
    );
    expect(multiSimA.projectiles[0]!.blastRadius).toBe(100 * expectedBlastMult);
    expect(multiSimA.projectiles[0]!.knockback).toBe(20 * expectedDmgMult);
    expect(hashSimState(multiSimA)).toBe(hashSimState(multiSimB));

    // (c) Re-entrant nested TOCTOU exception cleans scratch collections with zero cross-call pollution
    const innerSplitCard: UpgradeCardDef = {
      ...customSplitCard,
      id: 'custom-split-wave19-inner',
      ruleHook: {
        ...customSplitCard.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 2,
            spreadAddDeg: 8,
            damageMultiplier: 0.5,
            pierceDelta: 0,
            blastRadiusMultiplier: 0.5,
          },
        ],
      },
    };
    const innerSim = createSimState(SEED + 6, { turretSpec: mortarSpec });
    innerSim.appliedUpgrades.push(innerSplitCard.id);

    let nestedRadiusObserved = -1;
    let outerRuleHookReads = 0;
    const reentrantThrowingCard: AnyUpgradeCardDef = {
      ...customSplitCard,
      id: 'custom-split-wave19-reentrant-throw',
    };
    Object.defineProperty(reentrantThrowingCard, 'ruleHook', {
      enumerable: true,
      configurable: true,
      get() {
        outerRuleHookReads += 1;
        if (outerRuleHookReads === 1) {
          return customSplitCard.ruleHook;
        }
        nestedRadiusObserved = getEffectiveTurretBlastRadius(innerSim, [innerSplitCard]);
        throw new Error('boom:wave19-reentrant-ruleHook');
      },
    });

    const outerSim = createSimState(SEED + 7, { turretSpec: mortarSpec });
    outerSim.appliedUpgrades.push(reentrantThrowingCard.id, customSplitCardB.id);
    const outerRadius = getEffectiveTurretBlastRadius(outerSim, [
      reentrantThrowingCard,
      customSplitCardB,
    ]);
    expect(nestedRadiusObserved).toBeCloseTo(50, 6);
    expect(outerRadius).toBeCloseTo(80, 6);

    // Follow-up calls after throwing/re-entrant call must observe zero leaked scratch entries
    const cleanAfterSim = createSimState(SEED + 8, { turretSpec: mortarSpec });
    cleanAfterSim.appliedUpgrades.push(customSplitCardB.id);
    expect(getEffectiveTurretBlastRadius(cleanAfterSim, [])).toBeCloseTo(100, 6);
    expect(getEffectiveTurretBlastRadius(cleanAfterSim, [customSplitCardB])).toBeCloseTo(80, 6);

    // (e) Wave-19 R1 P1: every canonical card pool (static, empty, registered, reconstructed) MUST be Object.isFrozen
    // so external mutation cannot poison canonicalSplitModsCache or crash getCanonicalSplitModsMap()
    const emptyArrSim = createSimState(SEED + 9, { upgradeCards: [], turretSpec: mortarSpec });
    const emptyNullSim = createSimState(SEED + 10, {
      upgradeCards: null as unknown as AnyUpgradeCardDef[],
      turretSpec: mortarSpec,
    });
    const emptyClonedSim = structuredClone(emptyArrSim);
    const registeredAllSim = createSimState(SEED + 11, {
      upgradeCards: ALL_UPGRADE_CARDS,
      turretSpec: mortarSpec,
    });
    const frozenReconstructedSim = structuredClone(registeredAllSim);

    const emptyPoolA = resolveRegisteredCardPool(emptyArrSim);
    const emptyPoolB = resolveRegisteredCardPool(emptyNullSim);
    const emptyPoolC = resolveRegisteredCardPool(emptyClonedSim);
    const registeredPool = resolveRegisteredCardPool(registeredAllSim);
    const reconstructedPool = resolveRegisteredCardPool(frozenReconstructedSim);

    expect(emptyPoolA).toBe(emptyPoolB);
    expect(emptyPoolA).toBe(emptyPoolC);
    for (const pool of [
      UPGRADE_CARDS,
      ALL_UPGRADE_CARDS,
      IMPLEMENTED_UPGRADE_CARDS,
      ALL_IMPLEMENTED_UPGRADE_CARDS,
      emptyPoolA,
      registeredPool,
      reconstructedPool,
    ]) {
      expect(Object.isFrozen(pool)).toBe(true);
      expect(() => {
        (pool as AnyUpgradeCardDef[]).push(customSplitCard);
      }).toThrow(TypeError);
    }

    // (f) Wave-19 R1 P2: isolated damageMultiplier / blastRadiusMultiplier TOCTOU throws keep preview & fired mortar blastRadius 100% aligned
    const makeIsolatedSplitCard = (
      id: string,
      throwField: 'damageMultiplier' | 'blastRadiusMultiplier',
    ): AnyUpgradeCardDef => {
      const splitEff: Record<string, unknown> = {
        kind: 'split_projectile',
        countMultiplier: 2,
        spreadAddDeg: 10,
        pierceDelta: 0,
      };
      if (throwField === 'damageMultiplier') {
        Object.defineProperty(splitEff, 'damageMultiplier', {
          enumerable: true,
          configurable: true,
          get() {
            throw new Error('boom:damageMultiplier');
          },
        });
        splitEff.blastRadiusMultiplier = 0.5;
      } else {
        splitEff.damageMultiplier = 0.5;
        Object.defineProperty(splitEff, 'blastRadiusMultiplier', {
          enumerable: true,
          configurable: true,
          get() {
            throw new Error('boom:blastRadiusMultiplier');
          },
        });
      }
      return {
        ...customSplitCard,
        id,
        ruleHook: {
          ...customSplitCard.ruleHook,
          effects: [splitEff as unknown as UpgradeCardDef['ruleHook']['effects'][number]],
        },
      };
    };

    const isoMortarSpec: TurretSpec = {
      ...mortarSpec,
      knockback: 40,
    };
    const throwDmgCard = makeIsolatedSplitCard('custom-split-throw-dmg', 'damageMultiplier');
    const previewVsFireSim = createSimState(SEED + 12, { turretSpec: isoMortarSpec });
    previewVsFireSim.appliedUpgrades.push(throwDmgCard.id);
    const throwDmgPreviewRadius = getEffectiveTurretBlastRadius(previewVsFireSim, [throwDmgCard]);
    expect(throwDmgPreviewRadius).toBeCloseTo(50, 6);
    stepSim(
      previewVsFireSim,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      [throwDmgCard],
    );
    expect(previewVsFireSim.projectiles.length).toBeGreaterThan(0);
    expect(previewVsFireSim.projectiles[0]!.blastRadius).toBeCloseTo(throwDmgPreviewRadius, 6);
    expect(previewVsFireSim.projectiles[0]!.knockback).toBeCloseTo(40, 4);

    const throwBlastCard = makeIsolatedSplitCard('custom-split-throw-blast', 'blastRadiusMultiplier');
    const throwBlastSim = createSimState(SEED + 13, { turretSpec: isoMortarSpec });
    throwBlastSim.appliedUpgrades.push(throwBlastCard.id);
    expect(getEffectiveTurretBlastRadius(throwBlastSim, [throwBlastCard])).toBeCloseTo(100, 6);
    stepSim(
      throwBlastSim,
      { aimX: 270, aimY: 400, holdFire: true, throttleTier: 1 },
      undefined,
      [throwBlastCard],
    );
    expect(throwBlastSim.projectiles.length).toBeGreaterThan(0);
    expect(throwBlastSim.projectiles[0]!.blastRadius).toBeCloseTo(100, 6);
    expect(throwBlastSim.projectiles[0]!.knockback).toBeCloseTo(20, 4);
  });

  it('Wave-19 P2-1: applyRangedBarrageDamage forwards cardPoolOverride so Boss ranged_barrage hit_triggered_counter_salvo applies custom split_projectile multipliers', () => {
    const SEED = 20261120;
    const turretSpec: TurretSpec = {
      ...DEFAULT_TURRET_SPEC,
      id: 'turret-wave19-p2-1',
      name: '反击齐射透传测试炮',
      damage: 10,
      knockback: 40,
      range: 1000,
      critChance: 0,
    };

    const customCounterCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[0]!,
      id: 'custom-counter-salvo-wave19-p2-1',
      ruleHook: {
        ...UPGRADE_CARDS[0]!.ruleHook,
        targetRule: 'defense_response',
        trigger: 'on_player_hit',
        effects: [
          {
            kind: 'hit_triggered_counter_salvo',
            counterShots: 1,
            heatRefundOnHit: 0,
            fireStaggerSec: 0,
            counterCooldownSec: 0,
            counterDamageMultiplier: 1,
          },
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
    };

    const customSplitCard: UpgradeCardDef = {
      ...UPGRADE_CARDS[0]!,
      id: 'custom-split-barrage-wave19-p2-1',
      ruleHook: {
        ...UPGRADE_CARDS[0]!.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 2,
            spreadAddDeg: 10,
            damageMultiplier: 4,
            pierceDelta: 0,
            blastRadiusMultiplier: 1,
          },
        ],
      },
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 },
    };

    const customPool: readonly AnyUpgradeCardDef[] = [customCounterCard, customSplitCard];
    const idleInput: SimInput = { aimX: 270, aimY: 200, holdFire: false };

    const makeBarrageScenario = (): { readonly sim: SimState; readonly initialBossY: number } => {
      const sim = createSimState(SEED, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec,
        tideProvider: () => ({
          tide: 1,
          name: 'wave19-p2-1-barrage',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [],
        }),
      });
      const initialBossY = sim.world.defenseLineY - 260;
      const boss: Asher = {
        id: sim.nextEntityId,
        kind: 'tidebringer-veilcaster',
        name: '灰幕铸潮者',
        archetype: 'warden',
        x: 270,
        y: initialBossY,
        vx: 0,
        vy: 0,
        radius: 40,
        hp: 500,
        maxHp: 950,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.5,
        speed: 34,
        contactDamage: 26,
        reward: 95,
        isBoss: true,
        formIndex: 2,
        hitFlashMs: 0,
        entranceComplete: true,
        tidebringerId: 'tidebringer-veilcaster',
        stopRange: 380,
        kbResist: 0.7,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 1,
        telegraphTotalTicks: 57,
        summonedInPhaseCount: 99,
        summonCooldownTicks: 999,
      };
      sim.nextEntityId += 1;
      sim.ashers.push(boss);

      expect(applyUpgradeCard(sim, customCounterCard.id, customPool)).toBe(true);
      expect(applyUpgradeCard(sim, customSplitCard.id, customPool)).toBe(true);
      return { sim, initialBossY };
    };

    // 1. Unregistered sim receiving customPool solely via stepSim(..., cardPoolOverride)
    const overrideRunA = makeBarrageScenario();
    const overrideRunB = makeBarrageScenario();
    const eventsA = stepSim(overrideRunA.sim, idleInput, undefined, customPool);
    stepSim(overrideRunB.sim, idleInput, undefined, customPool);

    // 2. Registered sim using the exact same customPool via registerUpgradeCards
    const registeredRun = makeBarrageScenario();
    registerUpgradeCards(registeredRun.sim, customPool);
    stepSim(registeredRun.sim, idleInput);

    // 3. Control sim with NO customPool override (falls back to default UPGRADE_CARDS, damageMult = 1)
    const noOverrideRun = makeBarrageScenario();
    stepSim(noOverrideRun.sim, idleInput);

    expect(
      eventsA.some(
        (ev) =>
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'ranged_barrage' &&
          ev.phase === 'trigger',
      ),
    ).toBe(true);
    expect(overrideRunA.sim.hp).toBeLessThan(500);

    const bossOverride = overrideRunA.sim.ashers[0]!;
    const bossRegistered = registeredRun.sim.ashers[0]!;
    const bossNoOverride = noOverrideRun.sim.ashers[0]!;

    expect(bossOverride.hp).toBeLessThan(500);

    const pushOverride = overrideRunA.initialBossY - bossOverride.y;
    const pushRegistered = registeredRun.initialBossY - bossRegistered.y;
    const pushNoOverride = noOverrideRun.initialBossY - bossNoOverride.y;

    // Without custom split card: push = 40 * 1 * (1 - 0.7) = 12
    // With custom split card (damageMultiplier = 4): push = 40 * 4 * (1 - 0.7) = 48
    expect(pushNoOverride).toBeCloseTo(12, 4);
    expect(pushRegistered).toBeCloseTo(48, 4);
    expect(pushOverride).toBeCloseTo(pushRegistered, 6);
    expect(pushOverride).toBeGreaterThan(pushNoOverride * 3);
    expect(bossOverride.hp).toBe(bossRegistered.hp);
    expect(overrideRunA.sim.hp).toBe(registeredRun.sim.hp);
    expect(hashSimState(overrideRunA.sim)).toBe(hashSimState(overrideRunB.sim));
  });
});
