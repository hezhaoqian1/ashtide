import type { TurretId } from '../../src/data/types.ts';
import { META_TURRET_UNLOCKS, STARTER_CARD_IDS, isValidTurretId } from '../../src/meta/catalog.ts';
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
 * equips `selectedTurretId`, keeps starter cards only, zeroes all permanent bonus levels
 * for a fair baseline, and marks onboarding completed so tutorial banners never obstruct runs.
 */
export function buildPlaytestMetaStoragePayload(
  selectedTurretId: TurretId,
): SeededMetaStoragePayload {
  const base = createDefaultMetaSaveData();
  const data: MetaSaveData = {
    ...base,
    selectedTurretId,
    unlockedTurretIds: [...PLAYTEST_TURRET_IDS],
    unlockedCardIds: [...STARTER_CARD_IDS],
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
