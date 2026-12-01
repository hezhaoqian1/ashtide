import type { TurretId } from '../../src/data/types.ts';
import {
  META_CARD_UNLOCKS,
  META_TURRET_UNLOCKS,
  STARTER_CARD_IDS,
  isValidTurretId,
} from '../../src/meta/catalog.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
} from '../../src/meta/storage.ts';
import type { MetaSaveData } from '../../src/meta/types.ts';

export const PLAYTEST_TURRET_IDS: readonly TurretId[] = META_TURRET_UNLOCKS.map(
  (entry) => entry.id,
);

export const ALL_META_CARD_IDS: readonly string[] = META_CARD_UNLOCKS.map((entry) => entry.id);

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
 * equips `selectedTurretId`, keeps the 16 starter base meta cards by default (26/30 live pool via
 * `MetaProgressionStore.buildSimOptions()` / `resolveUnlockedUpgradeCards()` defaulting to
 * `ALL_IMPLEMENTED_UPGRADE_CARDS`) or all 20 base meta cards (30/30 live pool) when
 * `options?.unlockAllCards` is true, zeroes all permanent bonus levels for a fair baseline, and
 * marks onboarding completed so tutorial banners never obstruct runs.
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
