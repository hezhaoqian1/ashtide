import type { TurretDef, TurretId, UpgradeCardDef } from '../data/types.ts';
import type { CreateSimOptions, TurretSpec } from '../sim/types.ts';

export const META_SAVE_SCHEMA_VERSION = 1 as const;
export const MAX_SAFE_META_INT = 1_000_000_000;
export const MAX_BEST_TIDE = 1_000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const META_BONUS_IDS = [
  'hull_reinforce',
  'barrel_calibration',
  'cooling_manifold',
  'ash_salvage',
] as const;

export type MetaBonusId = (typeof META_BONUS_IDS)[number];

export type MetaBonusLevels = Readonly<Record<MetaBonusId, number>>;
export type MutableMetaBonusLevels = Record<MetaBonusId, number>;

export type MetaLoadStatus =
  | 'ok'
  | 'fresh'
  | 'migrated'
  | 'recovered_from_backup'
  | 'repaired_corrupt';

export interface MetaLifetimeStats {
  readonly runsCompleted: number;
  readonly victories: number;
  readonly bestTide: number;
  readonly totalKills: number;
}

export interface MetaSaveData {
  readonly schemaVersion: number;
  readonly ash: number;
  readonly totalAshEarned: number;
  readonly selectedTurretId: TurretId;
  readonly unlockedTurretIds: readonly TurretId[];
  readonly unlockedCardIds: readonly string[];
  readonly bonusLevels: MetaBonusLevels;
  readonly stats: MetaLifetimeStats;
}

export interface MetaSaveEnvelope {
  readonly v: number;
  readonly checksum: string;
  readonly payload: MetaSaveData;
}

export interface MetaLoadResult {
  readonly data: MetaSaveData;
  readonly status: MetaLoadStatus;
  readonly sourceVersion?: number;
}

export interface MetaSaveResult {
  readonly ok: boolean;
  readonly error?: string;
}

export interface RunAshSettlement {
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly tideAsh: number;
  readonly killAsh: number;
  readonly victoryBonusAsh: number;
  readonly salvageLevel: number;
  readonly salvageMultiplier: number;
  readonly totalAshEarned: number;
  readonly previousAsh: number;
  readonly newAshBalance: number;
  readonly isNewBestTide: boolean;
  readonly prevBestTide: number;
  readonly newBestTide: number;
}

export interface MetaTurretUnlockDef {
  readonly id: TurretId;
  readonly cost: number;
  readonly starter: boolean;
  readonly order: number;
}

export interface MetaCardUnlockDef {
  readonly id: string;
  readonly cost: number;
  readonly starter: boolean;
  readonly order: number;
}

export interface MetaBonusDef {
  readonly id: MetaBonusId;
  readonly name: string;
  readonly description: string;
  readonly perLevelValue: number;
  readonly unitLabel: string;
  readonly maxLevel: number;
  readonly costs: readonly number[];
}

export interface MetaTurretCatalogEntry {
  readonly id: TurretId;
  readonly name: string;
  readonly subtitle: string;
  readonly personality: string;
  readonly delivery: TurretDef['delivery'];
  readonly cost: number;
  readonly starter: boolean;
  readonly unlocked: boolean;
  readonly selected: boolean;
  readonly canAfford: boolean;
  readonly def: TurretDef;
}

export interface MetaCardCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly category: UpgradeCardDef['category'];
  readonly rarity: UpgradeCardDef['rarity'];
  readonly summary: string;
  readonly cost: number;
  readonly starter: boolean;
  readonly unlocked: boolean;
  readonly canAfford: boolean;
  readonly def: UpgradeCardDef;
}

export interface MetaBonusCatalogEntry {
  readonly id: MetaBonusId;
  readonly name: string;
  readonly description: string;
  readonly unitLabel: string;
  readonly level: number;
  readonly maxLevel: number;
  readonly perLevelValue: number;
  readonly currentTotalValue: number;
  readonly nextCost: number | null;
  readonly isMaxed: boolean;
  readonly canAfford: boolean;
}

export interface MetaCatalogSnapshot {
  readonly ash: number;
  readonly totalAshEarned: number;
  readonly selectedTurretId: TurretId;
  readonly loadStatus: MetaLoadStatus;
  readonly stats: MetaLifetimeStats;
  readonly turrets: readonly MetaTurretCatalogEntry[];
  readonly cards: readonly MetaCardCatalogEntry[];
  readonly bonuses: readonly MetaBonusCatalogEntry[];
}

export type MetaPurchaseFailureReason =
  | 'unknown_item'
  | 'already_unlocked'
  | 'max_level'
  | 'insufficient_ash'
  | 'not_unlocked';

export interface MetaPurchaseResult {
  readonly ok: boolean;
  readonly reason?: MetaPurchaseFailureReason;
  readonly costSpent: number;
  readonly newAshBalance: number;
  readonly state: MetaSaveData;
}

export interface ResolvedMetaSimOptions extends CreateSimOptions {
  readonly turretId: TurretId;
  readonly turretSpec: TurretSpec;
  readonly maxHp: number;
  readonly clearHealAmount: number;
  readonly baseArmorShred: number;
  readonly upgradeCards: readonly UpgradeCardDef[];
  readonly damageBonusRatio: number;
  readonly coolRateBonusRatio: number;
  readonly maxHpBonus: number;
  readonly ashSalvageLevel: number;
}

export type MetaStoreListener = (
  state: MetaSaveData,
  snapshot: MetaCatalogSnapshot,
) => void;
