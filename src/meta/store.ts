import { ALL_CARD_BY_ID } from '../data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TurretId } from '../data/types.ts';
import { turretDefToCreateSimOptions } from '../sim/turretAdapter.ts';
import type { AnyUpgradeCardDef, RunSummary } from '../sim/types.ts';
import { ALL_IMPLEMENTED_UPGRADE_CARDS } from '../sim/upgrades.ts';
import {
  META_BONUSES,
  META_BONUS_BY_ID,
  META_CARD_UNLOCKS,
  META_CARD_UNLOCK_BY_ID,
  META_TURRET_UNLOCKS,
  META_TURRET_UNLOCK_BY_ID,
  STARTER_TURRET_ID,
  calculateRunAshSettlement,
  computeMetaMilestones,
  getMetaBonusNextCost,
  isValidTurretId,
  resolveUnlockedUpgradeCards,
} from './catalog.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_FUTURE_BACKUP_KEY,
  META_SAVE_KEY,
  createDefaultMetaSaveData,
  getBrowserMetaStorage,
  inspectExternalMetaSave,
  loadMetaSaveWithRaw,
  mergeMonotonicMetaSave,
  migrateAndSanitizeMetaSave,
  mirrorMetaSaveSlotRaw,
  readMetaSaveRawPair,
  readMetaSaveRawTriple,
  salvageCorruptedMetaSavePair,
  saveMetaSaveWithRaw,
  type CorruptedMetaSaveSalvageResult,
  type PendingFutureSlotHeal,
} from './storage.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
  META_SAVE_SCHEMA_VERSION,
  type MetaBonusCatalogEntry,
  type MetaBonusId,
  type MetaCardCatalogEntry,
  type MetaCatalogSnapshot,
  type MetaLoadStatus,
  type MetaOnboardingState,
  type MetaPurchaseFailureReason,
  type MetaPurchaseResult,
  type MetaSaveData,
  type MetaSaveResult,
  type MetaStoreListener,
  type MetaTurretCatalogEntry,
  type ResolvedMetaSimOptions,
  type RunAshSettlement,
  type StorageLike,
} from './types.ts';

function cloneMetaSaveData(data: MetaSaveData): MetaSaveData {
  return {
    schemaVersion: data.schemaVersion,
    ash: data.ash,
    totalAshEarned: data.totalAshEarned,
    selectedTurretId: data.selectedTurretId,
    unlockedTurretIds: [...data.unlockedTurretIds],
    unlockedCardIds: [...data.unlockedCardIds],
    bonusLevels: { ...data.bonusLevels },
    stats: { ...data.stats },
    onboarding: { ...data.onboarding },
  };
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function areMetaSavesEqual(a: MetaSaveData, b: MetaSaveData): boolean {
  return (
    a.schemaVersion === b.schemaVersion &&
    a.ash === b.ash &&
    a.totalAshEarned === b.totalAshEarned &&
    a.selectedTurretId === b.selectedTurretId &&
    a.bonusLevels.hull_reinforce === b.bonusLevels.hull_reinforce &&
    a.bonusLevels.barrel_calibration === b.bonusLevels.barrel_calibration &&
    a.bonusLevels.cooling_manifold === b.bonusLevels.cooling_manifold &&
    a.bonusLevels.ash_salvage === b.bonusLevels.ash_salvage &&
    a.stats.runsCompleted === b.stats.runsCompleted &&
    a.stats.victories === b.stats.victories &&
    a.stats.bestTide === b.stats.bestTide &&
    a.stats.totalKills === b.stats.totalKills &&
    a.onboarding.completed === b.onboarding.completed &&
    a.onboarding.aimed === b.onboarding.aimed &&
    a.onboarding.shiftedThrottle === b.onboarding.shiftedThrottle &&
    a.onboarding.pickedCard === b.onboarding.pickedCard &&
    areStringArraysEqual(a.unlockedTurretIds, b.unlockedTurretIds) &&
    areStringArraysEqual(a.unlockedCardIds, b.unlockedCardIds)
  );
}

function round4(value: number): number {
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

function clampMetaInt(value: number, max = MAX_SAFE_META_INT): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const truncated = Math.trunc(value);
  return truncated > max ? max : truncated;
}

interface ExternalSyncOutcome {
  readonly synced: boolean;
  readonly saveStatusChanged?: boolean;
  readonly loadStatusChanged?: boolean;
  readonly settlementReconciled?: boolean;
  readonly storageError?: string;
  readonly recoveredFromReadError?: boolean;
  readonly blindToExternalProgress?: boolean;
}

type PendingMetaMutation =
  | { readonly kind: 'select_turret'; readonly turretId: TurretId }
  | { readonly kind: 'purchase_turret'; readonly turretId: TurretId }
  | { readonly kind: 'purchase_card'; readonly cardId: string }
  | { readonly kind: 'purchase_bonus'; readonly bonusId: MetaBonusId; readonly targetLevel: number }
  | {
      readonly kind: 'onboarding';
      readonly completed: boolean;
      readonly aimed: boolean;
      readonly shiftedThrottle: boolean;
      readonly pickedCard: boolean;
    }
  | {
      readonly kind: 'settle_run';
      readonly ashEarned: number;
      readonly runs: number;
      readonly victories: number;
      readonly maxBestTide: number;
      readonly kills: number;
      readonly rawSummary?: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>;
      readonly settlementSeq?: number;
    };

export interface MetaProgressionStoreOptions {
  readonly readOnly?: boolean;
}

const MAX_NOTIFY_PASSES = 32;

export class MetaProgressionStore {
  private readonly storage: StorageLike | null;
  private readonly readOnly: boolean;
  private state: MetaSaveData;
  private lastSyncedState: MetaSaveData;
  private pendingMutations: PendingMetaMutation[] = [];
  private loadStatus: MetaLoadStatus;
  private lastRecoveredLoadStatus: MetaLoadStatus | null = null;
  private lastRecoveredLoadStatusSeq = 0;
  private hasVerifiedBaseline: boolean;
  private readError: string | null;
  private primaryReadOkAtBoot: boolean;
  private primaryUnverifiedAtBoot: boolean;
  private primaryEnvelopeVerifiedAtBoot: boolean;
  private backupReadOkAtBoot: boolean;
  private lastSaveResult: MetaSaveResult;
  private lastSyncedRaw: string | null;
  private lastSyncedBackupRaw: string | null;
  private primaryRawMatchesState: boolean;
  private staleBackupRaw: string | null = null;
  private bootAcceptedFuturePair: {
    readonly primaryRaw: string | null;
    readonly backupRaw: string | null;
    readonly pendingSlotHeal: PendingFutureSlotHeal | null;
  } | null = null;
  private pendingFutureSlotMirror: PendingFutureSlotHeal | null = null;
  private externalFutureVersion: number | null = null;
  private pendingStorageHeal = false;
  private backupMirrorHealOnly = false;
  private settlementSeq = 0;
  private lastRunSettlement: RunAshSettlement | null = null;
  private lastRunSettlementSeq = 0;
  private stateRevision = 0;
  private readonly listeners = new Set<MetaStoreListener>();
  private isNotifying = false;
  private notifyPending = false;

  public constructor(storage?: StorageLike | null, options?: MetaProgressionStoreOptions) {
    this.storage = storage === undefined ? getBrowserMetaStorage() : storage;
    this.readOnly = options?.readOnly === true;
    const {
      loadResult: loaded,
      primaryRaw,
      backupRaw,
      primaryReadOk,
      backupReadOk,
      primaryEnvelopeVerified,
      pendingFutureSlotHeal,
    } = loadMetaSaveWithRaw(this.storage, this.readOnly ? { readOnly: true } : undefined);
    this.state = loaded.data;
    this.lastSyncedState = cloneMetaSaveData(loaded.data);
    this.loadStatus = loaded.status;
    if (
      loaded.status === 'recovered_from_backup' ||
      loaded.status === 'repaired_corrupt' ||
      loaded.status === 'migrated'
    ) {
      this.lastRecoveredLoadStatus = loaded.status;
      this.lastRecoveredLoadStatusSeq = 1;
    }
    this.hasVerifiedBaseline =
      loaded.status === 'ok' ||
      loaded.status === 'migrated' ||
      loaded.status === 'recovered_from_backup';
    this.readError = loaded.readError ?? null;
    this.primaryReadOkAtBoot = primaryReadOk;
    this.primaryUnverifiedAtBoot =
      !primaryReadOk || (!backupReadOk && !primaryEnvelopeVerified);
    this.primaryEnvelopeVerifiedAtBoot = primaryEnvelopeVerified;
    this.backupReadOkAtBoot = backupReadOk;
    this.lastSyncedRaw = primaryRaw;
    this.lastSyncedBackupRaw = backupRaw;
    if (this.readOnly) {
      this.lastSaveResult = { ok: true };
    } else if (loaded.readError !== undefined) {
      this.lastSaveResult =
        loaded.persistResult !== undefined && !loaded.persistResult.ok
          ? loaded.persistResult
          : {
              ok: false,
              error: loaded.readError,
              primarySaved: false,
              backupSaved: false,
            };
    } else if (loaded.persistResult !== undefined) {
      this.lastSaveResult = loaded.persistResult;
    } else if (this.storage === null) {
      this.lastSaveResult = {
        ok: false,
        error: 'no_storage',
        primarySaved: false,
        backupSaved: false,
      };
    } else {
      this.lastSaveResult = { ok: true };
    }
    this.bootAcceptedFuturePair =
      this.readError !== null &&
      loaded.sourceVersion !== undefined &&
      loaded.sourceVersion > META_SAVE_SCHEMA_VERSION &&
      primaryReadOk &&
      backupReadOk &&
      (loaded.status === 'ok' || loaded.status === 'recovered_from_backup') &&
      (primaryRaw !== null || backupRaw !== null)
        ? {
            primaryRaw,
            backupRaw,
            pendingSlotHeal: !this.readOnly ? (pendingFutureSlotHeal ?? null) : null,
          }
        : null;
    this.pendingFutureSlotMirror =
      !this.readOnly &&
      this.readError === null &&
      pendingFutureSlotHeal !== undefined &&
      pendingFutureSlotHeal.target === 'backup'
        ? pendingFutureSlotHeal
        : null;
    this.pendingStorageHeal =
      !this.readOnly &&
      this.readError === null &&
      loaded.persistResult !== undefined &&
      !loaded.persistResult.ok &&
      (loaded.status === 'repaired_corrupt' ||
        loaded.sourceVersion === undefined ||
        loaded.sourceVersion <= META_SAVE_SCHEMA_VERSION);
    this.staleBackupRaw =
      (loaded.status === 'ok' || loaded.status === 'migrated') &&
      backupRaw !== null &&
      backupRaw !== primaryRaw &&
      (loaded.sourceVersion === undefined || loaded.sourceVersion <= META_SAVE_SCHEMA_VERSION)
        ? backupRaw
        : null;
    this.primaryRawMatchesState =
      !this.readOnly &&
      this.readError === null &&
      (loaded.sourceVersion === undefined || loaded.sourceVersion <= META_SAVE_SCHEMA_VERSION) &&
      (loaded.status === 'ok' ||
        (loaded.persistResult !== undefined &&
          (loaded.persistResult.ok || loaded.persistResult.primarySaved === true)));
  }

  public isReadOnly(): boolean {
    return this.readOnly;
  }

  public get revision(): number {
    return this.stateRevision;
  }

  public getRevision(): number {
    return this.stateRevision;
  }

  public getState(): MetaSaveData {
    return cloneMetaSaveData(this.state);
  }

  public getLoadStatus(): MetaLoadStatus {
    return this.loadStatus;
  }

  public getLastRecoveredLoadStatus(): MetaLoadStatus | null {
    return this.lastRecoveredLoadStatus;
  }

  public getLastRecoveredLoadStatusSeq(): number {
    return this.lastRecoveredLoadStatusSeq;
  }

  public getLastSaveResult(): MetaSaveResult {
    return { ...this.lastSaveResult };
  }

  public hasExternalFutureVersionConflict(): boolean {
    return !this.readOnly && this.externalFutureVersion !== null;
  }

  public getLastRunSettlement(): RunAshSettlement | null {
    return this.lastRunSettlement !== null ? { ...this.lastRunSettlement } : null;
  }

  public hasPendingRunSettlementReconciliation(): boolean {
    for (let i = 0; i < this.pendingMutations.length; i += 1) {
      const entry = this.pendingMutations[i]!;
      if (entry.kind === 'settle_run' && entry.rawSummary !== undefined) {
        return true;
      }
    }
    return false;
  }

  /**
   * Synchronizes external tab writes from storage into memory without clobbering
   * future-schema saves or throwing on restricted storage.
   *
   * Returns `true` when external storage updated this store's state (bumping `revision`
   * and notifying subscribers), or `false` on the O(1) steady-state no-op fast path
   * or when storage is unchanged, empty, corrupted, future-schema, or unreadable.
   * Also bumps `revision` and notifies subscribers whenever `getLastSaveResult().ok`,
   * `hasExternalFutureVersionConflict()`, `hasPendingRunSettlementReconciliation()`,
   * `getLoadStatus()`, `getLastRecoveredLoadStatus()`, or `getLastRecoveredLoadStatusSeq()` changes (e.g. entering or clearing
   * a `future_version_conflict`, finalizing a deferred run settlement, transitioning
   * `fresh` -> `repaired_corrupt` upon `readError` recovery, or recording an external
   * `recovered_from_backup` status).
   */
  public syncFromStorage(): boolean {
    const sync = this.syncExternalStorage();
    this.finishEarlySync(sync);
    return sync.synced;
  }

  public getCatalogSnapshot(): MetaCatalogSnapshot {
    const unlockedTurrets = new Set<TurretId>(this.state.unlockedTurretIds);
    const unlockedCards = new Set<string>(this.state.unlockedCardIds);
    const ash = this.state.ash;

    const turrets: MetaTurretCatalogEntry[] = META_TURRET_UNLOCKS.map((entry) => {
      const def = TURRET_BY_ID[entry.id];
      const unlocked = unlockedTurrets.has(entry.id);
      return {
        id: entry.id,
        name: def.name,
        subtitle: def.subtitle,
        personality: def.personality,
        delivery: def.delivery,
        cost: entry.cost,
        starter: entry.starter,
        unlocked,
        selected: this.state.selectedTurretId === entry.id,
        canAfford: !unlocked && ash >= entry.cost,
        def,
      };
    });

    const cards: MetaCardCatalogEntry[] = [];
    for (let i = 0; i < META_CARD_UNLOCKS.length; i += 1) {
      const entry = META_CARD_UNLOCKS[i]!;
      const def = ALL_CARD_BY_ID[entry.id];
      if (!def) {
        continue;
      }
      const unlocked = unlockedCards.has(entry.id);
      cards.push({
        id: entry.id,
        name: def.name,
        category: def.category,
        rarity: def.rarity,
        summary: def.ruleHook.ruleChangeSummary,
        cost: entry.cost,
        starter: entry.starter,
        unlocked,
        canAfford: !unlocked && ash >= entry.cost,
        def,
      });
    }

    const bonuses: MetaBonusCatalogEntry[] = META_BONUSES.map((def) => {
      const level = this.state.bonusLevels[def.id];
      const nextCost = getMetaBonusNextCost(def.id, level);
      const isMaxed = nextCost === null;
      return {
        id: def.id,
        name: def.name,
        description: def.description,
        unitLabel: def.unitLabel,
        level,
        maxLevel: def.maxLevel,
        perLevelValue: def.perLevelValue,
        currentTotalValue: round4(level * def.perLevelValue),
        nextCost,
        isMaxed,
        canAfford: nextCost !== null && ash >= nextCost,
      };
    });

    return {
      ash: this.state.ash,
      totalAshEarned: this.state.totalAshEarned,
      selectedTurretId: this.state.selectedTurretId,
      loadStatus: this.loadStatus,
      stats: { ...this.state.stats },
      onboarding: { ...this.state.onboarding },
      milestones: computeMetaMilestones(this.state),
      turrets,
      cards,
      bonuses,
    };
  }

  public selectTurret(turretId: TurretId): MetaPurchaseResult {
    if (!isValidTurretId(turretId)) {
      return this.fail('unknown_item');
    }
    const sync = this.syncExternalStorage();
    if (!this.state.unlockedTurretIds.includes(turretId)) {
      const failure = this.fail('not_unlocked');
      this.finishEarlySync(sync);
      return failure;
    }
    if (this.state.selectedTurretId === turretId) {
      const committedAsh = this.state.ash;
      const committedState = this.getState();
      this.finishEarlySync(sync);
      return {
        ok: true,
        costSpent: 0,
        newAshBalance: committedAsh,
        state: committedState,
      };
    }

    this.state = {
      ...this.state,
      selectedTurretId: turretId,
    };
    const committedAsh = this.state.ash;
    const committedState = this.getState();
    this.persistAndNotify(sync.storageError, { kind: 'select_turret', turretId });
    return {
      ok: true,
      costSpent: 0,
      newAshBalance: committedAsh,
      state: committedState,
    };
  }

  public purchaseTurret(turretId: TurretId): MetaPurchaseResult {
    if (!isValidTurretId(turretId)) {
      return this.fail('unknown_item');
    }
    const sync = this.syncExternalStorage();
    const unlockDef = META_TURRET_UNLOCK_BY_ID[turretId];
    if (this.state.unlockedTurretIds.includes(turretId)) {
      const failure = this.fail('already_unlocked');
      this.finishEarlySync(sync);
      return failure;
    }
    if (this.state.ash < unlockDef.cost) {
      const failure = this.fail('insufficient_ash');
      this.finishEarlySync(sync);
      return failure;
    }

    this.state = {
      ...this.state,
      ash: this.state.ash - unlockDef.cost,
      selectedTurretId: turretId,
      unlockedTurretIds: [...this.state.unlockedTurretIds, turretId],
    };
    const committedAsh = this.state.ash;
    const committedState = this.getState();
    this.persistAndNotify(sync.storageError, { kind: 'purchase_turret', turretId });
    return {
      ok: true,
      costSpent: unlockDef.cost,
      newAshBalance: committedAsh,
      state: committedState,
    };
  }

  public purchaseCard(cardId: string): MetaPurchaseResult {
    const unlockDef = Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, cardId)
      ? META_CARD_UNLOCK_BY_ID[cardId]
      : undefined;
    if (!unlockDef) {
      return this.fail('unknown_item');
    }
    const sync = this.syncExternalStorage();
    if (this.state.unlockedCardIds.includes(cardId)) {
      const failure = this.fail('already_unlocked');
      this.finishEarlySync(sync);
      return failure;
    }
    if (this.state.ash < unlockDef.cost) {
      const failure = this.fail('insufficient_ash');
      this.finishEarlySync(sync);
      return failure;
    }

    const nextState: MetaSaveData = {
      ...this.state,
      ash: this.state.ash - unlockDef.cost,
      unlockedCardIds: [...this.state.unlockedCardIds, cardId],
    };
    this.state = migrateAndSanitizeMetaSave(nextState);
    const committedAsh = this.state.ash;
    const committedState = this.getState();
    this.persistAndNotify(sync.storageError, { kind: 'purchase_card', cardId });
    return {
      ok: true,
      costSpent: unlockDef.cost,
      newAshBalance: committedAsh,
      state: committedState,
    };
  }

  public purchaseBonus(bonusId: MetaBonusId): MetaPurchaseResult {
    const def = Object.prototype.hasOwnProperty.call(META_BONUS_BY_ID, bonusId)
      ? META_BONUS_BY_ID[bonusId]
      : undefined;
    if (!def) {
      return this.fail('unknown_item');
    }
    const sync = this.syncExternalStorage();
    const currentLevel = this.state.bonusLevels[bonusId];
    const nextCost = getMetaBonusNextCost(bonusId, currentLevel);
    if (nextCost === null) {
      const failure = this.fail('max_level');
      this.finishEarlySync(sync);
      return failure;
    }
    if (this.state.ash < nextCost) {
      const failure = this.fail('insufficient_ash');
      this.finishEarlySync(sync);
      return failure;
    }

    const targetLevel = currentLevel + 1;
    this.state = {
      ...this.state,
      ash: this.state.ash - nextCost,
      bonusLevels: {
        ...this.state.bonusLevels,
        [bonusId]: targetLevel,
      },
    };
    const committedAsh = this.state.ash;
    const committedState = this.getState();
    this.persistAndNotify(sync.storageError, {
      kind: 'purchase_bonus',
      bonusId,
      targetLevel,
    });
    return {
      ok: true,
      costSpent: nextCost,
      newAshBalance: committedAsh,
      state: committedState,
    };
  }

  public markOnboardingProgress(patch: Partial<MetaOnboardingState>): MetaSaveData {
    if (patch === null || typeof patch !== 'object') {
      return this.getState();
    }
    const hasPositivePatch =
      patch.aimed === true ||
      patch.shiftedThrottle === true ||
      patch.pickedCard === true ||
      patch.completed === true;
    if (!hasPositivePatch) {
      return this.getState();
    }

    const sync = this.syncExternalStorage();
    const prev = this.state.onboarding;
    const rawAimed = prev.aimed || patch.aimed === true;
    const rawShiftedThrottle = prev.shiftedThrottle || patch.shiftedThrottle === true;
    const rawPickedCard = prev.pickedCard || patch.pickedCard === true;
    const completed =
      prev.completed ||
      patch.completed === true ||
      (rawAimed && rawShiftedThrottle && rawPickedCard);
    const aimed = completed || rawAimed;
    const shiftedThrottle = completed || rawShiftedThrottle;
    const pickedCard = completed || rawPickedCard;

    if (
      aimed === prev.aimed &&
      shiftedThrottle === prev.shiftedThrottle &&
      pickedCard === prev.pickedCard &&
      completed === prev.completed
    ) {
      const committedState = this.getState();
      this.finishEarlySync(sync);
      return committedState;
    }

    this.state = {
      ...this.state,
      onboarding: {
        completed,
        aimed,
        shiftedThrottle,
        pickedCard,
      },
    };
    const committedState = this.getState();
    this.persistAndNotify(sync.storageError, {
      kind: 'onboarding',
      completed,
      aimed,
      shiftedThrottle,
      pickedCard,
    });
    return committedState;
  }

  public completeOnboarding(): MetaSaveData {
    return this.markOnboardingProgress({ completed: true });
  }

  public settleRun(
    summary: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>,
  ): RunAshSettlement {
    const sync = this.syncExternalStorage();
    const settlement = calculateRunAshSettlement(
      summary,
      this.state.bonusLevels.ash_salvage,
      this.state.stats.bestTide,
      this.state.ash,
    );

    const nextAsh = clampMetaInt(settlement.newAshBalance, MAX_SAFE_META_INT);
    const nextTotalAshEarned = Math.max(
      nextAsh,
      clampMetaInt(this.state.totalAshEarned + settlement.totalAshEarned, MAX_SAFE_META_INT),
    );
    const nextVictories = clampMetaInt(
      this.state.stats.victories + (settlement.outcome === 'victory' ? 1 : 0),
      MAX_SAFE_META_INT,
    );
    const nextRunsCompleted = Math.max(
      nextVictories,
      clampMetaInt(this.state.stats.runsCompleted + 1, MAX_SAFE_META_INT),
    );
    const nextBestTide = clampMetaInt(settlement.newBestTide, MAX_BEST_TIDE);
    const nextTotalKills = clampMetaInt(
      this.state.stats.totalKills + settlement.kills,
      MAX_SAFE_META_INT,
    );

    this.state = {
      ...this.state,
      ash: nextAsh,
      totalAshEarned: nextTotalAshEarned,
      stats: {
        runsCompleted: nextRunsCompleted,
        victories: nextVictories,
        bestTide: nextBestTide,
        totalKills: nextTotalKills,
      },
    };
    this.settlementSeq += 1;
    const seq = this.settlementSeq;
    this.lastRunSettlement = { ...settlement };
    this.lastRunSettlementSeq = seq;
    const deferSettlementRecalc =
      this.externalFutureVersion !== null ||
      (this.readError !== null
        ? this.primaryUnverifiedAtBoot || sync.blindToExternalProgress === true
        : sync.storageError !== undefined);
    this.persistAndNotify(sync.storageError, {
      kind: 'settle_run',
      ashEarned: settlement.totalAshEarned,
      runs: 1,
      victories: settlement.outcome === 'victory' ? 1 : 0,
      maxBestTide: nextBestTide,
      kills: settlement.kills,
      ...(deferSettlementRecalc
        ? {
            rawSummary: {
              outcome: settlement.outcome,
              finalTide: settlement.finalTide,
              kills: settlement.kills,
            },
            settlementSeq: seq,
          }
        : {}),
    });
    return this.lastRunSettlement !== null && this.lastRunSettlementSeq === seq
      ? { ...this.lastRunSettlement }
      : settlement;
  }

  public buildSimOptions(
    allCards: readonly AnyUpgradeCardDef[] = ALL_IMPLEMENTED_UPGRADE_CARDS,
  ): ResolvedMetaSimOptions {
    const turretId: TurretId = isValidTurretId(this.state.selectedTurretId)
      ? this.state.selectedTurretId
      : STARTER_TURRET_ID;
    const def = TURRET_BY_ID[turretId];

    const maxHpBonus =
      this.state.bonusLevels.hull_reinforce * META_BONUS_BY_ID.hull_reinforce.perLevelValue;
    const damageBonusRatio = round4(
      this.state.bonusLevels.barrel_calibration *
        META_BONUS_BY_ID.barrel_calibration.perLevelValue,
    );
    const coolRateBonusRatio = round4(
      this.state.bonusLevels.cooling_manifold *
        META_BONUS_BY_ID.cooling_manifold.perLevelValue,
    );
    const ashSalvageLevel = this.state.bonusLevels.ash_salvage;

    const adapted = turretDefToCreateSimOptions(def, {
      damageBonusRatio,
      coolRateBonusRatio,
      maxHpBonus,
    });
    const upgradeCards = resolveUnlockedUpgradeCards(this.state.unlockedCardIds, allCards);

    return {
      turretId,
      turretSpec: adapted.turretSpec,
      maxHp: adapted.maxHp,
      clearHealAmount: adapted.clearHealAmount,
      baseArmorShred: adapted.baseArmorShred,
      upgradeCards,
      damageBonusRatio,
      coolRateBonusRatio,
      maxHpBonus,
      ashSalvageLevel,
    };
  }

  public subscribe(listener: MetaStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public resetForTesting(overrides?: Partial<MetaSaveData>): MetaSaveData {
    if (!this.readOnly && this.storage !== null) {
      try {
        this.storage.removeItem(META_SAVE_KEY);
      } catch {
        // Ignore storage teardown errors in restricted environments
      }
      try {
        this.storage.removeItem(META_SAVE_BACKUP_KEY);
      } catch {
        // Ignore storage teardown errors in restricted environments
      }
      try {
        this.storage.removeItem(META_SAVE_FUTURE_BACKUP_KEY);
      } catch {
        // Ignore storage teardown errors in restricted environments
      }
    }

    const base = createDefaultMetaSaveData();
    const overrideOnboarding =
      overrides?.onboarding !== null &&
      typeof overrides?.onboarding === 'object' &&
      !Array.isArray(overrides.onboarding)
        ? { ...base.onboarding, ...overrides.onboarding }
        : base.onboarding;
    this.state = overrides
      ? migrateAndSanitizeMetaSave({
          ...base,
          ...overrides,
          onboarding: overrideOnboarding,
        })
      : base;
    this.readError = null;
    this.primaryReadOkAtBoot = false;
    this.primaryUnverifiedAtBoot = false;
    this.primaryEnvelopeVerifiedAtBoot = false;
    this.backupReadOkAtBoot = false;
    this.bootAcceptedFuturePair = null;
    this.pendingFutureSlotMirror = null;
    this.externalFutureVersion = null;
    this.pendingStorageHeal = false;
    this.backupMirrorHealOnly = false;
    this.staleBackupRaw = null;
    this.lastRunSettlement = null;
    this.lastRunSettlementSeq = 0;
    this.lastSyncedState = cloneMetaSaveData(this.state);
    this.pendingMutations = [];
    this.loadStatus = 'fresh';
    this.lastRecoveredLoadStatus = null;
    this.lastRecoveredLoadStatusSeq = 0;
    this.hasVerifiedBaseline = false;
    this.primaryRawMatchesState = false;
    if (this.readOnly) {
      this.lastSaveResult = { ok: true };
    } else {
      this.lastSyncedRaw = null;
      this.lastSyncedBackupRaw = null;
      this.lastSaveResult =
        this.storage === null
          ? { ok: false, error: 'no_storage', primarySaved: false, backupSaved: false }
          : { ok: true };
      if (overrides !== undefined) {
        const { result, encoded, backupRaw } = saveMetaSaveWithRaw(this.storage, this.state);
        this.lastSaveResult = result;
        if (result.ok || result.primarySaved === true) {
          this.primaryRawMatchesState = true;
          this.loadStatus = 'ok';
          this.hasVerifiedBaseline = true;
          this.lastSyncedRaw = encoded;
          this.lastSyncedBackupRaw = backupRaw;
          this.staleBackupRaw =
            !result.ok && result.backupSaved === false && backupRaw !== null && backupRaw !== encoded
              ? backupRaw
              : null;
          this.lastSyncedState = cloneMetaSaveData(this.state);
          this.pendingStorageHeal = !result.ok;
          this.backupMirrorHealOnly = !result.ok;
        }
      }
    }
    const committedState = this.getState();
    this.stateRevision += 1;
    this.notify();
    return committedState;
  }

  private appendCoalescedSettleRun(
    list: PendingMetaMutation[],
    op: Extract<PendingMetaMutation, { kind: 'settle_run' }>,
  ): void {
    if (op.rawSummary !== undefined) {
      list.push(op);
      return;
    }
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const entry = list[i]!;
      if (entry.kind === 'settle_run') {
        if (entry.rawSummary !== undefined) {
          break;
        }
        list[i] = {
          kind: 'settle_run',
          ashEarned: clampMetaInt(entry.ashEarned + op.ashEarned, MAX_SAFE_META_INT),
          runs: clampMetaInt(entry.runs + op.runs, MAX_SAFE_META_INT),
          victories: clampMetaInt(entry.victories + op.victories, MAX_SAFE_META_INT),
          maxBestTide: Math.max(entry.maxBestTide, op.maxBestTide),
          kills: clampMetaInt(entry.kills + op.kills, MAX_SAFE_META_INT),
        };
        return;
      }
      if (entry.kind === 'select_turret' || entry.kind === 'onboarding') {
        continue;
      }
      // Stop at any Ash-spending purchase_* barrier to preserve exact earn-before/after-purchase order
      break;
    }
    list.push(op);
  }

  private recordPendingMutation(op: PendingMetaMutation): void {
    if (this.readOnly || this.storage === null) {
      return;
    }
    if (op.kind === 'settle_run') {
      this.appendCoalescedSettleRun(this.pendingMutations, op);
      return;
    }
    if (op.kind === 'onboarding') {
      for (let i = 0; i < this.pendingMutations.length; i += 1) {
        const existing = this.pendingMutations[i]!;
        if (existing.kind === 'onboarding') {
          const completed = existing.completed || op.completed;
          this.pendingMutations[i] = {
            kind: 'onboarding',
            completed,
            aimed: completed || existing.aimed || op.aimed,
            shiftedThrottle: completed || existing.shiftedThrottle || op.shiftedThrottle,
            pickedCard: completed || existing.pickedCard || op.pickedCard,
          };
          return;
        }
      }
      this.pendingMutations.push(op);
      return;
    }
    if (op.kind === 'select_turret') {
      for (let i = this.pendingMutations.length - 1; i >= 0; i -= 1) {
        if (this.pendingMutations[i]!.kind === 'select_turret') {
          this.pendingMutations.splice(i, 1);
        }
      }
      this.pendingMutations.push(op);
      return;
    }
    if (op.kind === 'purchase_turret') {
      if (
        this.pendingMutations.some(
          (entry) => entry.kind === 'purchase_turret' && entry.turretId === op.turretId,
        )
      ) {
        return;
      }
      this.pendingMutations.push(op);
      return;
    }
    if (op.kind === 'purchase_card') {
      if (
        this.pendingMutations.some(
          (entry) => entry.kind === 'purchase_card' && entry.cardId === op.cardId,
        )
      ) {
        return;
      }
      this.pendingMutations.push(op);
      return;
    }
    if (
      this.pendingMutations.some(
        (entry) =>
          entry.kind === 'purchase_bonus' &&
          entry.bonusId === op.bonusId &&
          entry.targetLevel === op.targetLevel,
      )
    ) {
      return;
    }
    this.pendingMutations.push(op);
  }

  private replayPendingMutations(base: MetaSaveData): {
    readonly state: MetaSaveData;
    readonly remaining: PendingMetaMutation[];
    readonly reconciledSettlement: RunAshSettlement | null;
    readonly reconciledAnyDeferred: boolean;
  } {
    let current = cloneMetaSaveData(base);
    const remaining: PendingMetaMutation[] = [];
    let reconciledSettlement: RunAshSettlement | null = null;
    let reconciledAnyDeferred = false;

    const prunePriorSelectTurret = (): void => {
      for (let j = remaining.length - 1; j >= 0; j -= 1) {
        if (remaining[j]!.kind === 'select_turret') {
          remaining.splice(j, 1);
        }
      }
    };

    const getEffectiveSelectedTurret = (): TurretId => {
      for (let j = remaining.length - 1; j >= 0; j -= 1) {
        const entry = remaining[j]!;
        if (entry.kind === 'select_turret' || entry.kind === 'purchase_turret') {
          return entry.turretId;
        }
      }
      return base.selectedTurretId;
    };

    for (let i = 0; i < this.pendingMutations.length; i += 1) {
      const op = this.pendingMutations[i]!;
      switch (op.kind) {
        case 'settle_run': {
          let ashEarned = op.ashEarned;
          let maxBestTide = op.maxBestTide;
          if (op.rawSummary !== undefined) {
            reconciledAnyDeferred = true;
            const recalculated = calculateRunAshSettlement(
              op.rawSummary,
              current.bonusLevels.ash_salvage,
              current.stats.bestTide,
              current.ash,
            );
            ashEarned = recalculated.totalAshEarned;
            maxBestTide = recalculated.newBestTide;
            if (op.settlementSeq !== undefined && op.settlementSeq === this.lastRunSettlementSeq) {
              reconciledSettlement = recalculated;
            }
          }
          const nextAsh = clampMetaInt(current.ash + ashEarned, MAX_SAFE_META_INT);
          const nextTotalAshEarned = Math.max(
            nextAsh,
            clampMetaInt(current.totalAshEarned + ashEarned, MAX_SAFE_META_INT),
          );
          const nextVictories = clampMetaInt(
            current.stats.victories + op.victories,
            MAX_SAFE_META_INT,
          );
          const nextRunsCompleted = Math.max(
            nextVictories,
            clampMetaInt(current.stats.runsCompleted + op.runs, MAX_SAFE_META_INT),
          );
          const nextBestTide = Math.max(
            current.stats.bestTide,
            clampMetaInt(maxBestTide, MAX_BEST_TIDE),
          );
          const nextTotalKills = clampMetaInt(
            current.stats.totalKills + op.kills,
            MAX_SAFE_META_INT,
          );
          current = {
            ...current,
            ash: nextAsh,
            totalAshEarned: nextTotalAshEarned,
            stats: {
              runsCompleted: nextRunsCompleted,
              victories: nextVictories,
              bestTide: nextBestTide,
              totalKills: nextTotalKills,
            },
          };
          this.appendCoalescedSettleRun(
            remaining,
            op.rawSummary !== undefined
              ? {
                  kind: 'settle_run',
                  ashEarned,
                  runs: op.runs,
                  victories: op.victories,
                  maxBestTide,
                  kills: op.kills,
                }
              : op,
          );
          break;
        }
        case 'purchase_turret': {
          if (current.unlockedTurretIds.includes(op.turretId)) {
            prunePriorSelectTurret();
            if (current.selectedTurretId !== op.turretId) {
              current = {
                ...current,
                selectedTurretId: op.turretId,
              };
            }
            if (getEffectiveSelectedTurret() !== op.turretId) {
              remaining.push({ kind: 'select_turret', turretId: op.turretId });
            }
            break;
          }
          const unlockDef = META_TURRET_UNLOCK_BY_ID[op.turretId];
          if (current.ash < unlockDef.cost) {
            break;
          }
          prunePriorSelectTurret();
          current = {
            ...current,
            ash: current.ash - unlockDef.cost,
            selectedTurretId: op.turretId,
            unlockedTurretIds: [...current.unlockedTurretIds, op.turretId],
          };
          remaining.push(op);
          break;
        }
        case 'purchase_card': {
          if (current.unlockedCardIds.includes(op.cardId)) {
            break;
          }
          const unlockDef = Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, op.cardId)
            ? META_CARD_UNLOCK_BY_ID[op.cardId]
            : undefined;
          if (!unlockDef || current.ash < unlockDef.cost) {
            break;
          }
          current = migrateAndSanitizeMetaSave({
            ...current,
            ash: current.ash - unlockDef.cost,
            unlockedCardIds: [...current.unlockedCardIds, op.cardId],
          });
          remaining.push(op);
          break;
        }
        case 'purchase_bonus': {
          const curLvl = current.bonusLevels[op.bonusId];
          if (curLvl >= op.targetLevel || curLvl !== op.targetLevel - 1) {
            break;
          }
          const nextCost = getMetaBonusNextCost(op.bonusId, curLvl);
          if (nextCost === null || current.ash < nextCost) {
            break;
          }
          current = {
            ...current,
            ash: current.ash - nextCost,
            bonusLevels: {
              ...current.bonusLevels,
              [op.bonusId]: op.targetLevel,
            },
          };
          remaining.push(op);
          break;
        }
        case 'onboarding': {
          const prev = current.onboarding;
          const rawAimed = prev.aimed || op.aimed;
          const rawShiftedThrottle = prev.shiftedThrottle || op.shiftedThrottle;
          const rawPickedCard = prev.pickedCard || op.pickedCard;
          const completed =
            prev.completed ||
            op.completed ||
            (rawAimed && rawShiftedThrottle && rawPickedCard);
          const aimed = completed || rawAimed;
          const shiftedThrottle = completed || rawShiftedThrottle;
          const pickedCard = completed || rawPickedCard;
          if (
            aimed !== prev.aimed ||
            shiftedThrottle !== prev.shiftedThrottle ||
            pickedCard !== prev.pickedCard ||
            completed !== prev.completed
          ) {
            current = {
              ...current,
              onboarding: {
                completed,
                aimed,
                shiftedThrottle,
                pickedCard,
              },
            };
            remaining.push({
              kind: 'onboarding',
              completed,
              aimed,
              shiftedThrottle,
              pickedCard,
            });
          }
          break;
        }
        case 'select_turret': {
          if (current.unlockedTurretIds.includes(op.turretId)) {
            prunePriorSelectTurret();
            if (current.selectedTurretId !== op.turretId) {
              current = {
                ...current,
                selectedTurretId: op.turretId,
              };
            }
            if (getEffectiveSelectedTurret() !== op.turretId) {
              remaining.push(op);
            }
          }
          break;
        }
      }
    }

    return { state: current, remaining, reconciledSettlement, reconciledAnyDeferred };
  }

  private recoverFromReadError(): ExternalSyncOutcome {
    if (this.storage === null || this.readError === null) {
      return { synced: false };
    }

    const prevLastSaveOk = this.lastSaveResult.ok;
    const prevLastSaveError = this.lastSaveResult.error;
    const prevLoadStatus = this.loadStatus;
    const prevRecoveredLoadStatus = this.lastRecoveredLoadStatus;
    const prevRecoveredLoadStatusSeq = this.lastRecoveredLoadStatusSeq;
    const rawTriple = readMetaSaveRawTriple(this.storage, !this.readOnly);
    if (!rawTriple.ok) {
      const nextError = rawTriple.error ?? this.readError;
      this.readError = nextError;
      if (!this.readOnly) {
        this.lastSaveResult = {
          ok: false,
          error: nextError,
          primarySaved: false,
          backupSaved: false,
        };
      }
      const backupBlindMatters = !this.primaryEnvelopeVerifiedAtBoot;
      const backupChanged =
        !this.primaryEnvelopeVerifiedAtBoot &&
        rawTriple.backupReadOk &&
        rawTriple.backupRaw !== this.lastSyncedBackupRaw;
      const blindToExternalProgress =
        !rawTriple.primaryReadOk ||
        rawTriple.primaryRaw !== this.lastSyncedRaw ||
        (backupBlindMatters && !rawTriple.backupReadOk) ||
        backupChanged;
      return {
        synced: false,
        saveStatusChanged: prevLastSaveOk !== this.lastSaveResult.ok,
        storageError: nextError,
        blindToExternalProgress,
      };
    }

    const rawPrimary = rawTriple.primaryRaw;
    const rawBackup = rawTriple.backupRaw;
    const inspected = inspectExternalMetaSave(this.storage, rawPrimary, rawBackup);
    if (inspected.status === 'storage_error') {
      this.readError = inspected.error;
      if (!this.readOnly) {
        this.lastSaveResult = {
          ok: false,
          error: inspected.error,
          primarySaved: false,
          backupSaved: false,
        };
      }
      return {
        synced: false,
        saveStatusChanged: prevLastSaveOk !== this.lastSaveResult.ok,
        storageError: inspected.error,
        blindToExternalProgress: true,
      };
    }

    if (inspected.status === 'future_version') {
      const bootFuture = this.bootAcceptedFuturePair;
      this.readError = null;
      this.primaryReadOkAtBoot = false;
      this.primaryUnverifiedAtBoot = false;
      this.primaryEnvelopeVerifiedAtBoot = false;
      this.backupReadOkAtBoot = false;
      this.bootAcceptedFuturePair = null;
      this.pendingStorageHeal = false;
      this.backupMirrorHealOnly = false;
      this.staleBackupRaw = null;
      this.primaryRawMatchesState = false;
      this.lastSyncedRaw = rawPrimary;
      this.lastSyncedBackupRaw = rawBackup;

      const matchesBootPairExact =
        bootFuture !== null &&
        rawPrimary === bootFuture.primaryRaw &&
        rawBackup === bootFuture.backupRaw;
      const matchesBootHealedByExternal =
        bootFuture !== null &&
        bootFuture.pendingSlotHeal !== null &&
        rawPrimary === bootFuture.pendingSlotHeal.raw &&
        rawBackup === bootFuture.pendingSlotHeal.raw;
      if (matchesBootPairExact || matchesBootHealedByExternal) {
        this.externalFutureVersion = null;
        const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
        if (matchesBootHealedByExternal) {
          this.pendingFutureSlotMirror = null;
          if (bootFuture.pendingSlotHeal!.target === 'primary') {
            this.loadStatus = 'ok';
          }
          if (!this.readOnly && this.pendingMutations.length === 0) {
            this.lastSaveResult = { ok: true };
          }
        } else if (!this.readOnly && bootFuture.pendingSlotHeal !== null) {
          this.pendingFutureSlotMirror = bootFuture.pendingSlotHeal;
        } else {
          this.pendingFutureSlotMirror = null;
          if (!this.readOnly && this.pendingMutations.length === 0) {
            this.lastSaveResult = { ok: true };
          }
        }
        return {
          synced: finalized.stateChanged,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error,
          loadStatusChanged: prevLoadStatus !== this.loadStatus,
          settlementReconciled: finalized.settlementReconciled,
          recoveredFromReadError: true,
        };
      }

      this.pendingFutureSlotMirror = null;
      this.externalFutureVersion = inspected.version;
      if (!this.readOnly) {
        this.lastSaveResult = {
          ok: false,
          error: `future_version_conflict: schema v${inspected.version} > v${META_SAVE_SCHEMA_VERSION}`,
          primarySaved: false,
          backupSaved: false,
        };
      }
      return {
        synced: false,
        saveStatusChanged:
          prevLastSaveOk !== this.lastSaveResult.ok ||
          prevLastSaveError !== this.lastSaveResult.error,
        recoveredFromReadError: true,
      };
    }

    const isOwnStaleBackup =
      inspected.status === 'recovered_from_backup' &&
      rawBackup !== null &&
      rawBackup === this.staleBackupRaw;
    const prevPrimaryReadOkAtBoot = this.primaryReadOkAtBoot;
    const prevBackupReadOkAtBoot = this.backupReadOkAtBoot;
    this.readError = null;
    this.primaryReadOkAtBoot = false;
    this.primaryUnverifiedAtBoot = false;
    this.primaryEnvelopeVerifiedAtBoot = false;
    this.backupReadOkAtBoot = false;
    this.bootAcceptedFuturePair = null;
    this.pendingFutureSlotMirror = null;
    this.externalFutureVersion = null;
    if (isOwnStaleBackup) {
      this.staleBackupRaw = rawBackup;
    } else {
      this.staleBackupRaw =
        (inspected.status === 'ok' || inspected.status === 'migrated') &&
        rawBackup !== null &&
        rawBackup !== rawPrimary &&
        inspected.sourceVersion <= META_SAVE_SCHEMA_VERSION
          ? rawBackup
          : null;
    }
    const prevLastSyncedRaw = this.lastSyncedRaw;
    const prevLastSyncedBackupRaw = this.lastSyncedBackupRaw;
    const primaryMatchesBoot = !prevPrimaryReadOkAtBoot || rawPrimary === prevLastSyncedRaw;
    const backupMatchesBoot = !prevBackupReadOkAtBoot || rawBackup === prevLastSyncedBackupRaw;
    const sameBootReadableSlots =
      (prevPrimaryReadOkAtBoot || prevBackupReadOkAtBoot) &&
      primaryMatchesBoot &&
      backupMatchesBoot;
    this.lastSyncedRaw = rawPrimary;
    this.lastSyncedBackupRaw = rawBackup;

    const mergeSalvagedCorruptWithBaseline = (
      baseline: MetaSaveData,
      salvaged: CorruptedMetaSaveSalvageResult,
    ): MetaSaveData => {
      if (this.hasVerifiedBaseline) {
        // Never allow an unchecksummed/corrupted disk save to zero Ash or revert
        // selectedTurretId on top of an already-verified baseline; still monotonically
        // union salvaged unlocks, bonuses, stats, totalAshEarned, and onboarding.
        return mergeMonotonicMetaSave(baseline, salvaged.data);
      }
      const merged = mergeMonotonicMetaSave(salvaged.data, baseline);
      const nextAsh = salvaged.hasValidAsh ? merged.ash : baseline.ash;
      const nextTotalAshEarned = Math.max(merged.totalAshEarned, nextAsh);
      const nextSelectedTurretId = salvaged.hasValidSelectedTurret
        ? merged.selectedTurretId
        : merged.unlockedTurretIds.includes(baseline.selectedTurretId)
          ? baseline.selectedTurretId
          : merged.selectedTurretId;
      if (
        nextAsh === merged.ash &&
        nextTotalAshEarned === merged.totalAshEarned &&
        nextSelectedTurretId === merged.selectedTurretId
      ) {
        return merged;
      }
      return {
        ...merged,
        ash: nextAsh,
        totalAshEarned: nextTotalAshEarned,
        selectedTurretId: nextSelectedTurretId,
      };
    };

    let externalData: MetaSaveData | null = null;
    let salvagedFromCorrupt: CorruptedMetaSaveSalvageResult | null = null;
    if (inspected.status === 'ok') {
      this.loadStatus = 'ok';
      this.hasVerifiedBaseline = true;
      externalData = inspected.data;
    } else if (inspected.status === 'migrated' || inspected.status === 'recovered_from_backup') {
      if (this.loadStatus === 'fresh' || this.loadStatus === 'repaired_corrupt') {
        this.loadStatus = inspected.status;
      }
      if (!isOwnStaleBackup) {
        const alreadyRecordedSameBootRecovery =
          sameBootReadableSlots &&
          this.lastRecoveredLoadStatusSeq > 0 &&
          this.lastRecoveredLoadStatus === inspected.status;
        this.lastRecoveredLoadStatus = inspected.status;
        if (!alreadyRecordedSameBootRecovery) {
          this.lastRecoveredLoadStatusSeq += 1;
        }
      }
      this.hasVerifiedBaseline = true;
      externalData = inspected.data;
    } else if (inspected.status === 'corrupted') {
      if (this.loadStatus === 'fresh') {
        this.loadStatus = 'repaired_corrupt';
      }
      const salvaged = salvageCorruptedMetaSavePair(rawPrimary, rawBackup);
      if (salvaged.salvagedAnyField) {
        externalData = salvaged.data;
        salvagedFromCorrupt = salvaged;
      }
      const salvagedChangesBaseline =
        salvaged.salvagedAnyField &&
        !areMetaSavesEqual(
          mergeSalvagedCorruptWithBaseline(this.lastSyncedState, salvaged),
          this.lastSyncedState,
        );
      const alreadyRecordedSameBootRecovery =
        sameBootReadableSlots &&
        this.lastRecoveredLoadStatusSeq > 0 &&
        this.lastRecoveredLoadStatus === 'repaired_corrupt' &&
        !salvagedChangesBaseline;
      this.lastRecoveredLoadStatus = 'repaired_corrupt';
      if (!alreadyRecordedSameBootRecovery) {
        this.lastRecoveredLoadStatusSeq += 1;
      }
    }

    const mergeRecoveredWithBaseline = (baseline: MetaSaveData): MetaSaveData => {
      if (salvagedFromCorrupt === null) {
        return isOwnStaleBackup
          ? mergeMonotonicMetaSave(baseline, externalData!)
          : mergeMonotonicMetaSave(externalData!, baseline);
      }
      return mergeSalvagedCorruptWithBaseline(baseline, salvagedFromCorrupt);
    };

    let stateChanged = false;
    let settlementReconciled = false;
    if (externalData !== null) {
      if (this.pendingMutations.length === 0) {
        const merged = mergeRecoveredWithBaseline(this.state);
        this.lastSyncedState = cloneMetaSaveData(merged);
        stateChanged = !areMetaSavesEqual(this.state, merged);
        if (stateChanged) {
          this.state = merged;
        }
      } else {
        const mergedBaseline = mergeRecoveredWithBaseline(this.lastSyncedState);
        this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
        const replayed = this.replayPendingMutations(mergedBaseline);
        this.pendingMutations = replayed.remaining;
        if (replayed.reconciledSettlement !== null) {
          this.lastRunSettlement = replayed.reconciledSettlement;
        }
        if (replayed.reconciledAnyDeferred) {
          settlementReconciled = true;
        }
        stateChanged = !areMetaSavesEqual(this.state, replayed.state);
        if (stateChanged) {
          this.state = replayed.state;
        }
      }
    } else if (this.pendingMutations.length > 0) {
      const mergedBaseline = cloneMetaSaveData(this.lastSyncedState);
      this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
      const replayed = this.replayPendingMutations(mergedBaseline);
      this.pendingMutations = replayed.remaining;
      if (replayed.reconciledSettlement !== null) {
        this.lastRunSettlement = replayed.reconciledSettlement;
      }
      if (replayed.reconciledAnyDeferred) {
        settlementReconciled = true;
      }
      stateChanged = !areMetaSavesEqual(this.state, replayed.state);
      if (stateChanged) {
        this.state = replayed.state;
      }
    }

    this.primaryRawMatchesState =
      !this.readOnly &&
      inspected.status === 'ok' &&
      this.pendingMutations.length === 0 &&
      areMetaSavesEqual(inspected.data, this.state);

    const needsStorageHeal =
      !this.readOnly &&
      (inspected.status === 'migrated' ||
        inspected.status === 'recovered_from_backup' ||
        inspected.status === 'corrupted' ||
        (inspected.status === 'ok' && rawPrimary !== null && rawPrimary !== rawBackup));
    this.pendingStorageHeal = needsStorageHeal;
    this.backupMirrorHealOnly = false;

    if (!this.readOnly && this.pendingMutations.length === 0 && !needsStorageHeal) {
      this.lastSaveResult = { ok: true };
    }

    return {
      synced: stateChanged,
      saveStatusChanged:
        prevLastSaveOk !== this.lastSaveResult.ok ||
        prevLastSaveError !== this.lastSaveResult.error,
      loadStatusChanged:
        prevLoadStatus !== this.loadStatus ||
        prevRecoveredLoadStatus !== this.lastRecoveredLoadStatus ||
        prevRecoveredLoadStatusSeq !== this.lastRecoveredLoadStatusSeq,
      settlementReconciled,
      recoveredFromReadError: true,
    };
  }

  private flushPendingOrHealedState(): {
    readonly saveStatusChanged: boolean;
    readonly loadStatusChanged: boolean;
  } {
    if (
      this.readOnly ||
      this.storage === null ||
      this.readError !== null ||
      this.externalFutureVersion !== null ||
      (this.pendingMutations.length === 0 &&
        !this.pendingStorageHeal &&
        this.pendingFutureSlotMirror === null)
    ) {
      return { saveStatusChanged: false, loadStatusChanged: false };
    }

    const prevLastSaveOk = this.lastSaveResult.ok;
    const prevLastSaveError = this.lastSaveResult.error;
    const prevPrimarySaved = this.lastSaveResult.primarySaved;
    const prevBackupSaved = this.lastSaveResult.backupSaved;
    const prevLoadStatus = this.loadStatus;

    if (this.pendingMutations.length === 0 && this.pendingFutureSlotMirror !== null) {
      const { target, raw: mirroredRaw } = this.pendingFutureSlotMirror;
      const result = mirrorMetaSaveSlotRaw(this.storage, target, mirroredRaw);
      this.lastSaveResult = result;
      this.primaryRawMatchesState = false;
      if (result.ok) {
        this.pendingFutureSlotMirror = null;
        if (target === 'primary') {
          this.lastSyncedRaw = mirroredRaw;
          this.loadStatus = 'ok';
        } else {
          this.lastSyncedBackupRaw = mirroredRaw;
        }
      }
      return {
        saveStatusChanged:
          prevLastSaveOk !== this.lastSaveResult.ok ||
          prevLastSaveError !== this.lastSaveResult.error ||
          prevPrimarySaved !== this.lastSaveResult.primarySaved ||
          prevBackupSaved !== this.lastSaveResult.backupSaved,
        loadStatusChanged: prevLoadStatus !== this.loadStatus,
      };
    }

    if (
      this.pendingMutations.length === 0 &&
      this.backupMirrorHealOnly &&
      this.primaryRawMatchesState &&
      this.lastSyncedRaw !== null
    ) {
      const mirroredRaw = this.lastSyncedRaw;
      const result = mirrorMetaSaveSlotRaw(this.storage, 'backup', mirroredRaw);
      this.lastSaveResult = result;
      if (result.ok) {
        this.lastSyncedBackupRaw = mirroredRaw;
        this.staleBackupRaw = null;
        this.pendingStorageHeal = false;
        this.backupMirrorHealOnly = false;
      }
      return {
        saveStatusChanged:
          prevLastSaveOk !== this.lastSaveResult.ok ||
          prevLastSaveError !== this.lastSaveResult.error ||
          prevPrimarySaved !== this.lastSaveResult.primarySaved ||
          prevBackupSaved !== this.lastSaveResult.backupSaved,
        loadStatusChanged: false,
      };
    }

    const canReusePrimary =
      this.pendingMutations.length === 0 &&
      this.lastSaveResult.primarySaved === true &&
      this.primaryRawMatchesState;
    const { result, encoded, backupRaw } = saveMetaSaveWithRaw(this.storage, this.state, {
      knownCurrentRaw: this.lastSyncedRaw,
      skipPrimaryIfUnchanged: canReusePrimary,
      existingPrimaryMatchesData: canReusePrimary,
    });
    this.lastSaveResult = result;
    if (result.ok || result.primarySaved === true) {
      this.primaryRawMatchesState = true;
      if (result.ok || prevPrimarySaved !== true) {
        this.loadStatus = 'ok';
      }
      const skipRedundantBaselineClone =
        !result.ok &&
        result.primarySaved === true &&
        this.pendingMutations.length === 0 &&
        this.lastSyncedRaw === encoded;
      this.hasVerifiedBaseline = true;
      this.lastSyncedRaw = encoded;
      this.lastSyncedBackupRaw = backupRaw;
      this.staleBackupRaw =
        !result.ok && result.backupSaved === false && backupRaw !== null && backupRaw !== encoded
          ? backupRaw
          : null;
      if (!skipRedundantBaselineClone) {
        this.lastSyncedState = cloneMetaSaveData(this.state);
      }
      if (this.pendingMutations.length > 0) {
        this.pendingMutations = [];
      }
      this.pendingFutureSlotMirror = null;
      if (result.ok) {
        this.pendingStorageHeal = false;
        this.backupMirrorHealOnly = false;
      }
    } else {
      this.primaryRawMatchesState = false;
      this.backupMirrorHealOnly = false;
    }
    return {
      saveStatusChanged:
        prevLastSaveOk !== this.lastSaveResult.ok ||
        prevLastSaveError !== this.lastSaveResult.error ||
        prevPrimarySaved !== this.lastSaveResult.primarySaved ||
        prevBackupSaved !== this.lastSaveResult.backupSaved,
      loadStatusChanged: prevLoadStatus !== this.loadStatus,
    };
  }

  private finishEarlySync(sync: ExternalSyncOutcome): void {
    let flushedStatusChanged = false;
    if (
      sync.storageError === undefined &&
      (this.pendingMutations.length > 0 ||
        this.pendingStorageHeal ||
        this.pendingFutureSlotMirror !== null)
    ) {
      const flushed = this.flushPendingOrHealedState();
      flushedStatusChanged = flushed.saveStatusChanged || flushed.loadStatusChanged;
    }
    if (
      sync.synced ||
      sync.saveStatusChanged === true ||
      sync.loadStatusChanged === true ||
      sync.settlementReconciled === true ||
      flushedStatusChanged
    ) {
      this.commitSyncedStateOnly();
    }
  }

  private finalizeDeferredSettlementsAgainstBaseline(): {
    readonly stateChanged: boolean;
    readonly settlementReconciled: boolean;
  } {
    if (this.pendingMutations.length === 0) {
      return { stateChanged: false, settlementReconciled: false };
    }
    let hasDeferred = false;
    for (let i = 0; i < this.pendingMutations.length; i += 1) {
      const entry = this.pendingMutations[i]!;
      if (entry.kind === 'settle_run' && entry.rawSummary !== undefined) {
        hasDeferred = true;
        break;
      }
    }
    if (!hasDeferred) {
      return { stateChanged: false, settlementReconciled: false };
    }
    const replayed = this.replayPendingMutations(this.lastSyncedState);
    this.pendingMutations = replayed.remaining;
    const stateChanged = !areMetaSavesEqual(this.state, replayed.state);
    if (stateChanged) {
      this.state = replayed.state;
    }
    if (replayed.reconciledSettlement !== null) {
      this.lastRunSettlement = replayed.reconciledSettlement;
    }
    return { stateChanged, settlementReconciled: replayed.reconciledAnyDeferred };
  }

  private syncExternalStorage(): ExternalSyncOutcome {
    if (this.storage === null) {
      return { synced: false };
    }
    if (this.readError !== null) {
      return this.recoverFromReadError();
    }

    const rawPair = readMetaSaveRawPair(this.storage);
    if (!rawPair.ok) {
      return {
        synced: false,
        storageError: rawPair.error ?? 'storage_read_failed',
      };
    }

    const rawPrimary = rawPair.primaryRaw;
    const rawBackup = rawPair.backupRaw;
    if (rawPrimary === this.lastSyncedRaw && rawBackup === this.lastSyncedBackupRaw) {
      if (this.externalFutureVersion !== null) {
        if (
          !this.readOnly &&
          (this.lastSaveResult.ok ||
            this.lastSaveResult.error?.startsWith('future_version_conflict') !== true)
        ) {
          this.lastSaveResult = {
            ok: false,
            error: `future_version_conflict: schema v${this.externalFutureVersion} > v${META_SAVE_SCHEMA_VERSION}`,
            primarySaved: false,
            backupSaved: false,
          };
          return { synced: false, saveStatusChanged: true };
        }
        return { synced: false };
      }
      const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
      return finalized.stateChanged || finalized.settlementReconciled
        ? { synced: finalized.stateChanged, settlementReconciled: finalized.settlementReconciled }
        : { synced: false };
    }

    const prevLastSaveOk = this.lastSaveResult.ok;
    const prevLastSaveError = this.lastSaveResult.error;
    const inspected = inspectExternalMetaSave(this.storage, rawPrimary, rawBackup);
    switch (inspected.status) {
      case 'storage_error':
        return { synced: false, storageError: inspected.error };
      case 'empty': {
        this.lastSyncedRaw = null;
        this.lastSyncedBackupRaw = null;
        this.staleBackupRaw = null;
        this.primaryRawMatchesState = false;
        const hadPendingFutureMirror = this.pendingFutureSlotMirror !== null;
        this.pendingFutureSlotMirror = null;
        const wasPendingStorageHeal = this.pendingStorageHeal;
        this.pendingStorageHeal = false;
        this.backupMirrorHealOnly = false;
        let clearedFutureConflict = false;
        if (this.externalFutureVersion !== null) {
          this.externalFutureVersion = null;
          clearedFutureConflict = !this.lastSaveResult.ok;
        }
        const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
        if (
          !this.readOnly &&
          this.pendingMutations.length === 0 &&
          (clearedFutureConflict ||
            hadPendingFutureMirror ||
            (wasPendingStorageHeal && !this.lastSaveResult.ok) ||
            (!this.lastSaveResult.ok &&
              ((this.lastSaveResult.primarySaved === true &&
                this.lastSaveResult.backupSaved === false) ||
                (this.lastSaveResult.primarySaved === false &&
                  this.lastSaveResult.backupSaved === true))))
        ) {
          this.lastSaveResult = { ok: true };
        }
        return {
          synced: finalized.stateChanged,
          saveStatusChanged:
            clearedFutureConflict ||
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error,
          settlementReconciled: finalized.settlementReconciled,
        };
      }
      case 'future_version': {
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        this.staleBackupRaw = null;
        this.primaryRawMatchesState = false;
        if (
          this.pendingFutureSlotMirror !== null &&
          rawPrimary === this.pendingFutureSlotMirror.raw &&
          rawBackup === this.pendingFutureSlotMirror.raw
        ) {
          const healedTarget = this.pendingFutureSlotMirror.target;
          this.pendingFutureSlotMirror = null;
          const prevLoadStatus = this.loadStatus;
          if (healedTarget === 'primary') {
            this.loadStatus = 'ok';
          }
          const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
          if (!this.readOnly && this.pendingMutations.length === 0) {
            this.lastSaveResult = { ok: true };
          }
          return {
            synced: finalized.stateChanged,
            saveStatusChanged:
              prevLastSaveOk !== this.lastSaveResult.ok ||
              prevLastSaveError !== this.lastSaveResult.error,
            loadStatusChanged: prevLoadStatus !== this.loadStatus,
            settlementReconciled: finalized.settlementReconciled,
          };
        }
        this.pendingFutureSlotMirror = null;
        this.externalFutureVersion = inspected.version;
        this.pendingStorageHeal = false;
        this.backupMirrorHealOnly = false;
        if (!this.readOnly) {
          this.lastSaveResult = {
            ok: false,
            error: `future_version_conflict: schema v${inspected.version} > v${META_SAVE_SCHEMA_VERSION}`,
            primarySaved: false,
            backupSaved: false,
          };
        }
        return {
          synced: false,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            (!this.readOnly &&
              prevLastSaveError?.startsWith('future_version_conflict') !== true),
        };
      }
      case 'corrupted': {
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        const hadPendingFutureMirror = this.pendingFutureSlotMirror !== null;
        const preserveUnpersistedHeal =
          this.pendingStorageHeal &&
          !this.lastSaveResult.ok &&
          this.lastSaveResult.primarySaved === false &&
          this.lastSaveResult.backupSaved === false;
        this.pendingFutureSlotMirror = null;
        this.pendingStorageHeal = preserveUnpersistedHeal;
        this.backupMirrorHealOnly = false;
        this.primaryRawMatchesState = false;
        if (rawBackup !== this.staleBackupRaw) {
          this.staleBackupRaw = null;
        }
        let clearedFutureConflict = false;
        if (this.externalFutureVersion !== null) {
          this.externalFutureVersion = null;
          clearedFutureConflict = !this.lastSaveResult.ok;
        }
        const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
        if (
          !this.readOnly &&
          this.pendingMutations.length === 0 &&
          (clearedFutureConflict ||
            hadPendingFutureMirror ||
            (!this.lastSaveResult.ok &&
              ((this.lastSaveResult.primarySaved === true &&
                this.lastSaveResult.backupSaved === false) ||
                (this.lastSaveResult.primarySaved === false &&
                  this.lastSaveResult.backupSaved === true))))
        ) {
          this.lastSaveResult = { ok: true };
        }
        return {
          synced: finalized.stateChanged,
          saveStatusChanged:
            clearedFutureConflict ||
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error,
          settlementReconciled: finalized.settlementReconciled,
        };
      }
      case 'ok':
      case 'migrated':
      case 'recovered_from_backup': {
        const hadPendingFutureMirror = this.pendingFutureSlotMirror !== null;
        this.pendingFutureSlotMirror = null;
        const isOwnStaleBackup =
          inspected.status === 'recovered_from_backup' &&
          rawBackup !== null &&
          rawBackup === this.staleBackupRaw;
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        const externalHealthy =
          inspected.status === 'ok' && rawPrimary !== null && rawPrimary === rawBackup;
        this.backupMirrorHealOnly = false;
        if (isOwnStaleBackup) {
          this.staleBackupRaw = rawBackup;
          this.pendingStorageHeal = !this.readOnly;
        } else {
          this.staleBackupRaw =
            (inspected.status === 'ok' || inspected.status === 'migrated') &&
            rawBackup !== null &&
            rawBackup !== rawPrimary &&
            inspected.sourceVersion <= META_SAVE_SCHEMA_VERSION
              ? rawBackup
              : null;
          if (externalHealthy) {
            this.pendingStorageHeal = false;
          }
        }
        let clearedFutureConflict = false;
        if (this.externalFutureVersion !== null) {
          this.externalFutureVersion = null;
          clearedFutureConflict = !this.lastSaveResult.ok;
        }
        if (
          !this.readOnly &&
          this.pendingMutations.length === 0 &&
          !this.pendingStorageHeal &&
          (clearedFutureConflict ||
            hadPendingFutureMirror ||
            (externalHealthy && !this.lastSaveResult.ok))
        ) {
          this.lastSaveResult = { ok: true };
        }
        const prevLoadStatus = this.loadStatus;
        const prevRecoveredLoadStatus = this.lastRecoveredLoadStatus;
        const prevRecoveredLoadStatusSeq = this.lastRecoveredLoadStatusSeq;
        if (inspected.status === 'ok') {
          this.loadStatus = 'ok';
        } else {
          if (this.loadStatus === 'fresh') {
            this.loadStatus = inspected.status;
          }
          if (!isOwnStaleBackup) {
            this.lastRecoveredLoadStatus = inspected.status;
            this.lastRecoveredLoadStatusSeq += 1;
          }
        }
        this.hasVerifiedBaseline = true;
        const loadStatusChanged =
          prevLoadStatus !== this.loadStatus ||
          prevRecoveredLoadStatus !== this.lastRecoveredLoadStatus ||
          prevRecoveredLoadStatusSeq !== this.lastRecoveredLoadStatusSeq;
        if (this.pendingMutations.length === 0) {
          const saveStatusChanged =
            clearedFutureConflict ||
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error;
          const merged = isOwnStaleBackup
            ? mergeMonotonicMetaSave(this.state, inspected.data)
            : mergeMonotonicMetaSave(inspected.data, this.state);
          this.lastSyncedState = cloneMetaSaveData(merged);
          const stateChanged = !areMetaSavesEqual(this.state, merged);
          if (stateChanged) {
            this.state = merged;
          }
          this.primaryRawMatchesState =
            !this.readOnly &&
            inspected.status === 'ok' &&
            areMetaSavesEqual(inspected.data, this.state);
          return { synced: stateChanged, saveStatusChanged, loadStatusChanged };
        }
        const base = isOwnStaleBackup
          ? mergeMonotonicMetaSave(this.lastSyncedState, inspected.data)
          : mergeMonotonicMetaSave(inspected.data, this.lastSyncedState);
        this.lastSyncedState = cloneMetaSaveData(base);
        const replayed = this.replayPendingMutations(base);
        this.pendingMutations = replayed.remaining;
        let settlementReconciled = false;
        if (replayed.reconciledSettlement !== null) {
          this.lastRunSettlement = replayed.reconciledSettlement;
        }
        if (replayed.reconciledAnyDeferred) {
          settlementReconciled = true;
        }
        if (
          !this.readOnly &&
          replayed.remaining.length === 0 &&
          !this.pendingStorageHeal &&
          (clearedFutureConflict ||
            hadPendingFutureMirror ||
            (externalHealthy && !this.lastSaveResult.ok))
        ) {
          this.lastSaveResult = { ok: true };
        }
        const saveStatusChanged =
          clearedFutureConflict ||
          prevLastSaveOk !== this.lastSaveResult.ok ||
          prevLastSaveError !== this.lastSaveResult.error;
        const stateChanged = !areMetaSavesEqual(this.state, replayed.state);
        if (stateChanged) {
          this.state = replayed.state;
        }
        this.primaryRawMatchesState =
          !this.readOnly &&
          inspected.status === 'ok' &&
          this.pendingMutations.length === 0 &&
          areMetaSavesEqual(inspected.data, this.state);
        return { synced: stateChanged, saveStatusChanged, loadStatusChanged, settlementReconciled };
      }
    }
  }

  private commitSyncedStateOnly(): void {
    this.stateRevision += 1;
    this.notify();
  }

  private fail(reason: MetaPurchaseFailureReason): MetaPurchaseResult {
    return {
      ok: false,
      reason,
      costSpent: 0,
      newAshBalance: this.state.ash,
      state: this.getState(),
    };
  }

  private persistAndNotify(preSyncError?: string, pendingOp?: PendingMetaMutation): void {
    this.stateRevision += 1;
    if (this.readOnly) {
      this.lastSaveResult = { ok: true };
      this.notify();
      return;
    }
    if (this.readError !== null) {
      this.primaryRawMatchesState = false;
      this.backupMirrorHealOnly = false;
      if (pendingOp !== undefined) {
        this.recordPendingMutation(pendingOp);
      }
      this.lastSaveResult = {
        ok: false,
        error: this.readError,
        primarySaved: false,
        backupSaved: false,
      };
      this.notify();
      return;
    }
    if (preSyncError !== undefined) {
      this.primaryRawMatchesState = false;
      this.backupMirrorHealOnly = false;
      if (pendingOp !== undefined) {
        this.recordPendingMutation(pendingOp);
      }
      this.lastSaveResult = {
        ok: false,
        error: preSyncError,
        primarySaved: false,
        backupSaved: false,
      };
      this.notify();
      return;
    }
    if (this.externalFutureVersion !== null) {
      this.primaryRawMatchesState = false;
      this.backupMirrorHealOnly = false;
      if (pendingOp !== undefined) {
        this.recordPendingMutation(pendingOp);
      }
      this.lastSaveResult = {
        ok: false,
        error: `future_version_conflict: schema v${this.externalFutureVersion} > v${META_SAVE_SCHEMA_VERSION}`,
        primarySaved: false,
        backupSaved: false,
      };
      this.notify();
      return;
    }
    const { result, encoded, backupRaw } = saveMetaSaveWithRaw(this.storage, this.state, {
      knownCurrentRaw: this.lastSyncedRaw,
    });
    this.lastSaveResult = result;
    if (result.ok || result.primarySaved === true) {
      this.primaryRawMatchesState = true;
      this.loadStatus = 'ok';
      this.hasVerifiedBaseline = true;
      this.lastSyncedRaw = encoded;
      this.lastSyncedBackupRaw = backupRaw;
      this.staleBackupRaw =
        !result.ok && result.backupSaved === false && backupRaw !== null && backupRaw !== encoded
          ? backupRaw
          : null;
      this.lastSyncedState = cloneMetaSaveData(this.state);
      this.pendingMutations = [];
      this.pendingFutureSlotMirror = null;
      this.pendingStorageHeal = !result.ok;
      this.backupMirrorHealOnly = !result.ok;
    } else {
      this.primaryRawMatchesState = false;
      this.backupMirrorHealOnly = false;
      if (pendingOp !== undefined) {
        this.recordPendingMutation(pendingOp);
      }
    }
    this.notify();
  }

  private notify(): void {
    if (this.isNotifying) {
      this.notifyPending = true;
      return;
    }
    if (this.listeners.size === 0) {
      return;
    }
    this.isNotifying = true;
    try {
      let passes = 0;
      let lastBreakIdx = -1;
      let lastSnapshotListeners: MetaStoreListener[] = [];
      let seenBreakers: Set<MetaStoreListener> | null = null;
      let repeatedBreakers: Set<MetaStoreListener> | null = null;
      do {
        this.notifyPending = false;
        passes += 1;
        const passRevision = this.stateRevision;
        const stateSnapshot = this.getState();
        const catalogSnapshot = this.getCatalogSnapshot();
        const snapshotListeners = Array.from(this.listeners);
        lastSnapshotListeners = snapshotListeners;
        lastBreakIdx = -1;
        for (let i = 0; i < snapshotListeners.length; i += 1) {
          const listener = snapshotListeners[i]!;
          if (!this.listeners.has(listener)) {
            continue;
          }
          try {
            listener(stateSnapshot, catalogSnapshot);
          } catch {
            // Isolate subscriber errors so remaining listeners and run_end cleanup never abort
          }
          if (this.notifyPending || this.stateRevision !== passRevision) {
            this.notifyPending = true;
            lastBreakIdx = i;
            if (seenBreakers === null) {
              seenBreakers = new Set<MetaStoreListener>();
              seenBreakers.add(listener);
            } else if (seenBreakers.has(listener)) {
              if (repeatedBreakers === null) {
                repeatedBreakers = new Set<MetaStoreListener>();
              }
              repeatedBreakers.add(listener);
            } else {
              seenBreakers.add(listener);
            }
            break;
          }
        }
      } while (this.notifyPending && this.listeners.size > 0 && passes < MAX_NOTIFY_PASSES);

      if (
        this.notifyPending &&
        passes >= MAX_NOTIFY_PASSES &&
        this.listeners.size > 0 &&
        (lastBreakIdx < 0 || lastSnapshotListeners.length > 1)
      ) {
        let stateSnapshot: MetaSaveData | null = null;
        let catalogSnapshot: MetaCatalogSnapshot | null = null;
        let terminalRevision = -1;
        const deliverTerminal = (index: number): void => {
          const listener = lastSnapshotListeners[index]!;
          if (
            !this.listeners.has(listener) ||
            (repeatedBreakers !== null && repeatedBreakers.has(listener))
          ) {
            return;
          }
          if (
            stateSnapshot === null ||
            catalogSnapshot === null ||
            this.stateRevision !== terminalRevision
          ) {
            stateSnapshot = this.getState();
            catalogSnapshot = this.getCatalogSnapshot();
            terminalRevision = this.stateRevision;
          }
          try {
            listener(stateSnapshot, catalogSnapshot);
          } catch {
            // Isolate subscriber errors during terminal starvation-guard notification
          }
        };
        for (let j = lastBreakIdx + 1; j < lastSnapshotListeners.length; j += 1) {
          deliverTerminal(j);
        }
        if (lastBreakIdx > 0) {
          for (let j = 0; j < lastBreakIdx; j += 1) {
            deliverTerminal(j);
          }
        }
      }
    } finally {
      this.isNotifying = false;
      this.notifyPending = false;
    }
  }
}
