import type { TurretDef, TurretId } from '../data/types.ts';
import type { AnyUpgradeCardDef, CreateSimOptions, TurretSpec } from '../sim/types.ts';

export const META_SAVE_SCHEMA_VERSION = 2 as const;
export const MAX_SAFE_META_INT = 1_000_000_000;
export const MAX_BEST_TIDE = 1_000;
export const MAX_UNLOCKED_CARDS = 256;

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

export interface MetaOnboardingState {
  readonly completed: boolean;
  readonly aimed: boolean;
  readonly shiftedThrottle: boolean;
  readonly pickedCard: boolean;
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
  readonly onboarding: MetaOnboardingState;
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
  readonly readError?: string;
  readonly persistResult?: MetaSaveResult;
}

export interface MetaSaveResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly primarySaved?: boolean;
  readonly backupSaved?: boolean;
}

export interface RunAshSettlement {
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly tideAsh: number;
  readonly killAsh: number;
  readonly victoryBonusAsh: number;
  /** One-time Run-1 early-defeat top-up ensuring >= 20 Ash so a first Armory upgrade is immediately affordable. */
  readonly firstDefeatSupplyAsh?: number;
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
  readonly category: AnyUpgradeCardDef['category'];
  readonly rarity: AnyUpgradeCardDef['rarity'];
  readonly summary: string;
  readonly cost: number;
  readonly starter: boolean;
  readonly unlocked: boolean;
  readonly canAfford: boolean;
  readonly def: AnyUpgradeCardDef;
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

export interface MetaMilestoneTarget {
  readonly kind: 'turret' | 'card' | 'bonus';
  readonly id: string;
  readonly name: string;
  readonly subtitle?: string;
  readonly cost: number;
  readonly missingAsh: number;
  readonly progressRatio: number;
}

export interface MetaUnlockMilestones {
  readonly affordableCount: number;
  readonly newlyAffordableCount: number;
  readonly affordableTurretNames: readonly string[];
  readonly nextLockedTurret: MetaMilestoneTarget | null;
  readonly nextCheapestUnlock: MetaMilestoneTarget | null;
  readonly unlockedTurretCount: number;
  readonly totalTurretCount: number;
  readonly unlockedCardCount: number;
  readonly totalUnlockableCardCount: number;
  readonly bonusLevelsEarned: number;
  readonly bonusLevelsTotal: number;
}

export interface MetaCatalogSnapshot {
  readonly ash: number;
  readonly totalAshEarned: number;
  readonly selectedTurretId: TurretId;
  readonly loadStatus: MetaLoadStatus;
  readonly stats: MetaLifetimeStats;
  readonly onboarding: MetaOnboardingState;
  readonly milestones: MetaUnlockMilestones;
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
  readonly upgradeCards: readonly AnyUpgradeCardDef[];
  readonly damageBonusRatio: number;
  readonly coolRateBonusRatio: number;
  readonly maxHpBonus: number;
  readonly ashSalvageLevel: number;
}

export type MetaStoreListener = (
  state: MetaSaveData,
  snapshot: MetaCatalogSnapshot,
) => void;
