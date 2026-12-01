import type { TurretId } from '../../src/data/types.ts';
import {
  META_CARD_UNLOCKS,
  META_GATED_CARD_IDS,
  META_TURRET_UNLOCKS,
  STARTER_CARD_IDS,
  isValidTurretId,
  resolveUnlockedUpgradeCards,
} from '../../src/meta/catalog.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
} from '../../src/meta/storage.ts';
import type { MetaSaveData } from '../../src/meta/types.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  EXPANSION_IMPLEMENTED_CARDS,
  IMPLEMENTED_UPGRADE_CARDS,
} from '../../src/sim/upgrades.ts';

export const PLAYTEST_TURRET_IDS: readonly TurretId[] = META_TURRET_UNLOCKS.map(
  (entry) => entry.id,
);

export const ALL_META_CARD_IDS: readonly string[] = META_CARD_UNLOCKS.map((entry) => entry.id);

export const LIVE_CARD_POOL_COUNTS = {
  baseCardCount: IMPLEMENTED_UPGRADE_CARDS.length,
  starterBaseCardCount: IMPLEMENTED_UPGRADE_CARDS.filter(
    (card) => !META_GATED_CARD_IDS.has(card.id),
  ).length,
  gatedCardCount: META_GATED_CARD_IDS.size,
  expansionCardCount: EXPANSION_IMPLEMENTED_CARDS.length,
  defaultPoolSize: resolveUnlockedUpgradeCards(
    STARTER_CARD_IDS,
    ALL_IMPLEMENTED_UPGRADE_CARDS,
  ).length,
  fullPoolSize: ALL_IMPLEMENTED_UPGRADE_CARDS.length,
} as const;

export interface BuildPlaytestMetaOptions {
  readonly unlockAllCards?: boolean;
}

export interface SeededMetaStoragePayload {
  readonly primaryKey: string;
  readonly backupKey: string;
  readonly selectedTurretId: TurretId;
  readonly checksum: string;
  readonly serializedEnvelope: string;
}

export function isSupportedPlaytestTurret(value: unknown): value is TurretId {
  return isValidTurretId(value);
}

/**
 * Builds a checksum-verified localStorage meta save v2 envelope that unlocks all 6 turrets,
 * equips `selectedTurretId`, keeps the 16 starter base meta cards by default (all non-gated
 * implemented cards via `MetaProgressionStore.buildSimOptions()` / `resolveUnlockedUpgradeCards()`
 * defaulting to `ALL_IMPLEMENTED_UPGRADE_CARDS`; see `LIVE_CARD_POOL_COUNTS`) or all 20 base meta
 * cards (full live pool) when `options?.unlockAllCards` is true, zeroes all permanent bonus levels
 * for a fair baseline, and marks onboarding completed so tutorial banners never obstruct runs.
 */
export function buildPlaytestMetaStoragePayload(
  selectedTurretId: TurretId,
  options?: BuildPlaytestMetaOptions,
): SeededMetaStoragePayload {
  const base = createDefaultMetaSaveData();
  const unlockedCardIds =
    options?.unlockAllCards === true ? [...ALL_META_CARD_IDS] : [...STARTER_CARD_IDS];
  const data: MetaSaveData = {
    ...base,
    selectedTurretId,
    unlockedTurretIds: [...PLAYTEST_TURRET_IDS],
    unlockedCardIds,
    bonusLevels: {
      hull_reinforce: 0,
      barrel_calibration: 0,
      cooling_manifold: 0,
      ash_salvage: 0,
    },
    onboarding: {
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    },
  };
  const envelope = createMetaSaveEnvelope(data);
  return {
    primaryKey: META_SAVE_KEY,
    backupKey: META_SAVE_BACKUP_KEY,
    selectedTurretId,
    checksum: envelope.checksum,
    serializedEnvelope: JSON.stringify(envelope),
  };
}
