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
  META_GATED_CARD_IDS,
  META_TURRET_UNLOCKS,
  META_TURRET_UNLOCK_BY_ID,
  STARTER_TURRET_ID,
  STARTER_TURRET_IDS,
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
  canRetryMirrorOverFutureBackup,
  computeNewMetaPurchaseCatalogCost,
  createDefaultMetaSaveData,
  ensureFutureBackupArchived,
  getBrowserMetaStorage,
  inspectExternalMetaSave,
  isEqualPrecedenceFutureRawPair,
  isFutureBackupAlreadyArchivedOrSuperseded,
  isFutureMetaSaveRaw,
  isStrictlyStaleMetaSnapshot,
  isValidChecksummedEnvelopeRaw,
  loadMetaSaveWithRaw,
  mergeMonotonicMetaSave,
  migrateAndSanitizeMetaSave,
  readMetaSaveFutureBackupRaw,
  readMetaSaveRawPair,
  readMetaSaveRawTriple,
  salvageCorruptedMetaSavePair,
  saveMetaSaveWithRaw,
  writeMetaSaveBackupRaw,
  writeMetaSavePrimaryRaw,
  type CorruptedMetaSaveSalvageResult,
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

const DEFAULT_META_SAVE_BASELINE: MetaSaveData = createDefaultMetaSaveData();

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

/**
 * Returns true strictly for a clean zero-progress account (excluding onboarding flags,
 * because a brand-new player may complete Steps 1-3 on Tide 1 before dying on Tide 2-3).
 */
export function isCleanFreshAccount(state: MetaSaveData): boolean {
  if (
    state.ash !== 0 ||
    state.totalAshEarned !== 0 ||
    state.stats.runsCompleted !== 0 ||
    state.stats.victories !== 0 ||
    state.stats.bestTide !== 0 ||
    state.stats.totalKills !== 0 ||
    state.bonusLevels.hull_reinforce !== 0 ||
    state.bonusLevels.barrel_calibration !== 0 ||
    state.bonusLevels.cooling_manifold !== 0 ||
    state.bonusLevels.ash_salvage !== 0 ||
    state.selectedTurretId !== STARTER_TURRET_ID ||
    !areStringArraysEqual(state.unlockedTurretIds, STARTER_TURRET_IDS)
  ) {
    return false;
  }
  for (let i = 0; i < state.unlockedCardIds.length; i += 1) {
    if (META_GATED_CARD_IDS.has(state.unlockedCardIds[i]!)) {
      return false;
    }
  }
  return true;
}

interface ExternalSyncOutcome {
  readonly synced: boolean;
  readonly saveStatusChanged?: boolean;
  readonly loadStatusChanged?: boolean;
  readonly settlementReconciled?: boolean;
  readonly storageError?: string;
  readonly recoveredFromReadError?: boolean;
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
      readonly firstDefeatSupplyAsh?: number;
      readonly enableFirstDefeatSupply?: boolean;
      readonly firstDefeatSupplySeq?: number;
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

export interface SettleRunOptions {
  /**
   * Opt-in for live gameplay Run-1 early-defeat compensation: guarantees >= 20 Ash
   * strictly once on a clean fresh account (runsCompleted === 0, totalAshEarned === 0,
   * ash === 0, bestTide === 0, and no storage readError).
   */
  readonly enableFirstDefeatSupply?: boolean;
}

export class MetaProgressionStore {
  private readonly storage: StorageLike | null;
  private readonly readOnly: boolean;
  private state: MetaSaveData;
  private lastSyncedState: MetaSaveData;
  private pendingMutations: PendingMetaMutation[] = [];
  private loadStatus: MetaLoadStatus;
  private lastRecoveredLoadStatus: MetaLoadStatus | null = null;
  private lastRecoveredLoadStatusSeq = 0;
  private readError: string | null;
  private bootPrimaryReadFailed: boolean;
  private lastSaveResult: MetaSaveResult;
  private lastSyncedRaw: string | null;
  private lastSyncedBackupRaw: string | null;
  private primaryReadOkAtBoot: boolean;
  private backupReadOkAtBoot: boolean;
  private externalFutureVersion: number | null = null;
  private pendingStorageHeal = false;
  private repairedFromCorruption = false;
  private firstDefeatSupplyStripCount = 0;
  private pendingPrimaryHeal = false;
  private pendingBackupMirrorRaw: string | null = null;
  private pendingFuturePrimaryRestoreRaw: string | null = null;
  private pendingFutureArchiveRaw: string | null = null;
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
      primaryReadFailed,
    } = loadMetaSaveWithRaw(
      this.storage,
      this.readOnly ? { readOnly: true } : undefined,
    );
    this.state = loaded.data;
    this.lastSyncedState = cloneMetaSaveData(loaded.data);
    this.loadStatus = loaded.status;
    this.repairedFromCorruption = loaded.status === 'repaired_corrupt';
    this.readError = loaded.readError ?? null;
    this.bootPrimaryReadFailed = primaryReadFailed === true;
    this.lastSyncedRaw = primaryRaw;
    this.lastSyncedBackupRaw = backupRaw;
    this.primaryReadOkAtBoot = primaryReadOk ?? true;
    this.backupReadOkAtBoot = backupReadOk ?? true;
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
    this.pendingStorageHeal =
      !this.readOnly &&
      this.readError === null &&
      loaded.persistResult !== undefined &&
      !loaded.persistResult.ok &&
      loaded.persistResult.primarySaved !== true &&
      (loaded.status === 'repaired_corrupt' ||
        loaded.sourceVersion === undefined ||
        loaded.sourceVersion <= META_SAVE_SCHEMA_VERSION);
    this.pendingFuturePrimaryRestoreRaw =
      !this.readOnly &&
      this.readError === null &&
      loaded.status === 'recovered_from_backup' &&
      loaded.sourceVersion !== undefined &&
      loaded.sourceVersion > META_SAVE_SCHEMA_VERSION &&
      loaded.persistResult !== undefined &&
      !loaded.persistResult.ok &&
      loaded.persistResult.primarySaved === false &&
      loaded.persistResult.backupSaved === true &&
      backupRaw !== null
        ? backupRaw
        : null;
    this.pendingBackupMirrorRaw =
      !this.readOnly &&
      this.readError === null &&
      loaded.persistResult !== undefined &&
      !loaded.persistResult.ok &&
      loaded.persistResult.primarySaved === true &&
      loaded.persistResult.backupSaved === false &&
      primaryRaw !== null
        ? primaryRaw
        : null;
    this.pendingFutureArchiveRaw = MetaProgressionStore.resolvePendingFutureArchiveRaw(
      this.pendingBackupMirrorRaw,
      backupRaw,
    );
    if (
      loaded.status === 'recovered_from_backup' ||
      loaded.status === 'repaired_corrupt' ||
      loaded.status === 'migrated'
    ) {
      this.lastRecoveredLoadStatus = loaded.status;
      this.lastRecoveredLoadStatusSeq = 1;
    }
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

  public wasRepairedFromCorruption(): boolean {
    return this.repairedFromCorruption;
  }

  public getFirstDefeatSupplyStripCount(): number {
    return this.firstDefeatSupplyStripCount;
  }

  public getLastSaveResult(): MetaSaveResult {
    return { ...this.lastSaveResult };
  }

  public hasExternalFutureVersionConflict(): boolean {
    return this.externalFutureVersion !== null;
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
   * Also bumps `revision` and notifies subscribers whenever `getLastSaveResult().ok`
   * changes (e.g. entering or clearing a `future_version_conflict`).
   */
  public syncFromStorage(): boolean {
    const sync = this.syncExternalStorage();
    this.finishEarlySync(sync);
    return sync.synced;
  }

  private static resolvePendingFutureArchiveRaw(
    targetRaw: string | null,
    backupRaw: string | null,
  ): string | null {
    return targetRaw !== null &&
      backupRaw !== null &&
      !isFutureMetaSaveRaw(targetRaw) &&
      isValidChecksummedEnvelopeRaw(targetRaw) &&
      isFutureMetaSaveRaw(backupRaw) &&
      isValidChecksummedEnvelopeRaw(backupRaw)
      ? backupRaw
      : null;
  }

  private isBackupProtectedFromMirror(targetRaw: string, rawBackup: string | null): boolean {
    if (rawBackup === null) {
      return false;
    }
    if (isFutureMetaSaveRaw(rawBackup)) {
      if (this.storage === null) {
        return true;
      }
      if (isFutureMetaSaveRaw(targetRaw)) {
        if (canRetryMirrorOverFutureBackup(targetRaw, rawBackup)) {
          return false;
        }
        if (
          !isValidChecksummedEnvelopeRaw(targetRaw) ||
          !isValidChecksummedEnvelopeRaw(rawBackup)
        ) {
          return true;
        }
        const futureRead = readMetaSaveFutureBackupRaw(this.storage);
        return (
          !futureRead.ok ||
          !canRetryMirrorOverFutureBackup(targetRaw, rawBackup, futureRead.value)
        );
      }
      if (!isValidChecksummedEnvelopeRaw(targetRaw)) {
        return true;
      }
      const futureRead = readMetaSaveFutureBackupRaw(this.storage);
      return (
        !futureRead.ok ||
        !isFutureBackupAlreadyArchivedOrSuperseded(rawBackup, futureRead.value)
      );
    }
    return isValidChecksummedEnvelopeRaw(rawBackup) && !isValidChecksummedEnvelopeRaw(targetRaw);
  }

  private tryMirrorBackupRaw(
    targetRaw: string,
    rawBackup: string | null,
    commitImmediately: boolean,
  ): boolean {
    if (this.storage === null) {
      return false;
    }

    if (rawBackup === targetRaw) {
      const prevOk = this.lastSaveResult.ok;
      this.lastSyncedBackupRaw = rawBackup;
      this.pendingBackupMirrorRaw = null;
      this.pendingFutureArchiveRaw = null;
      this.lastSaveResult = { ok: true };
      if (commitImmediately && !prevOk) {
        this.commitSyncedStateOnly();
      }
      return true;
    }

    if (this.isBackupProtectedFromMirror(targetRaw, rawBackup)) {
      if (
        rawBackup === null ||
        rawBackup !== this.pendingFutureArchiveRaw ||
        isFutureMetaSaveRaw(targetRaw) ||
        !isValidChecksummedEnvelopeRaw(targetRaw)
      ) {
        return false;
      }
      const archiveResult = ensureFutureBackupArchived(this.storage, rawBackup);
      if (!archiveResult.ok) {
        const nextError =
          archiveResult.error ?? this.lastSaveResult.error ?? 'backup_write_failed';
        if (this.lastSaveResult.error !== nextError) {
          this.lastSaveResult = {
            ok: false,
            error: nextError,
            primarySaved: true,
            backupSaved: false,
          };
        }
        return false;
      }
    }

    const writeResult = writeMetaSaveBackupRaw(this.storage, targetRaw);
    if (writeResult.ok) {
      const prevOk = this.lastSaveResult.ok;
      this.lastSyncedBackupRaw = targetRaw;
      this.pendingBackupMirrorRaw = null;
      this.pendingFutureArchiveRaw = null;
      this.lastSaveResult = { ok: true };
      if (commitImmediately && !prevOk) {
        this.commitSyncedStateOnly();
      }
      return true;
    }

    const prevOk = this.lastSaveResult.ok;
    const nextError = writeResult.error ?? this.lastSaveResult.error ?? 'backup_write_failed';
    if (prevOk || this.lastSaveResult.error !== nextError) {
      this.lastSaveResult = {
        ok: false,
        error: nextError,
        primarySaved: true,
        backupSaved: false,
      };
    }
    if (commitImmediately && prevOk) {
      this.commitSyncedStateOnly();
    }
    return false;
  }

  private tryFollowUpBackupMirror(): boolean {
    const nextTargetRaw = this.pendingBackupMirrorRaw;
    if (
      this.storage === null ||
      this.readOnly ||
      this.readError !== null ||
      (!this.lastSaveResult.ok &&
        (this.lastSaveResult.primarySaved !== true ||
          this.lastSaveResult.backupSaved !== false)) ||
      nextTargetRaw === null ||
      this.externalFutureVersion !== null ||
      this.pendingMutations.length > 0 ||
      this.pendingStorageHeal
    ) {
      return false;
    }

    const latestPair = readMetaSaveRawPair(this.storage);
    if (!latestPair.ok || latestPair.primaryRaw !== nextTargetRaw) {
      return false;
    }

    return this.tryMirrorBackupRaw(nextTargetRaw, latestPair.backupRaw, false);
  }

  private performPrimaryHealWrite(commitImmediately: boolean): {
    readonly healed: boolean;
    readonly statusChanged: boolean;
  } {
    if (this.storage === null) {
      return { healed: false, statusChanged: false };
    }

    const prevLoadStatus = this.loadStatus;
    const prevLastSaveOk = this.lastSaveResult.ok;
    const prevPrimarySaved = this.lastSaveResult.primarySaved;
    const prevBackupSaved = this.lastSaveResult.backupSaved;
    const { result, encoded, backupRaw } = saveMetaSaveWithRaw(this.storage, this.state, {
      knownCurrentRaw: this.lastSyncedRaw,
    });
    this.lastSaveResult = result;
    if (result.ok || result.primarySaved === true) {
      this.loadStatus = 'ok';
      this.lastSyncedRaw = encoded;
      this.lastSyncedBackupRaw = backupRaw;
      this.lastSyncedState = cloneMetaSaveData(this.state);
      this.pendingPrimaryHeal = false;
      this.pendingStorageHeal = false;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.pendingBackupMirrorRaw =
        !result.ok && result.primarySaved === true && result.backupSaved === false ? encoded : null;
      this.pendingFutureArchiveRaw = MetaProgressionStore.resolvePendingFutureArchiveRaw(
        this.pendingBackupMirrorRaw,
        backupRaw,
      );
    }
    const statusChanged =
      prevLoadStatus !== this.loadStatus ||
      prevLastSaveOk !== this.lastSaveResult.ok ||
      (!this.lastSaveResult.ok &&
        (prevPrimarySaved !== this.lastSaveResult.primarySaved ||
          prevBackupSaved !== this.lastSaveResult.backupSaved));
    if (commitImmediately && statusChanged) {
      this.commitSyncedStateOnly();
    }
    return { healed: result.ok, statusChanged };
  }

  private retryPrimaryHeal(): boolean {
    if (this.storage === null) {
      return false;
    }

    const rawPair = readMetaSaveRawPair(this.storage);
    if (!rawPair.ok) {
      return false;
    }

    if (
      rawPair.primaryRaw !== this.lastSyncedRaw ||
      rawPair.backupRaw !== this.lastSyncedBackupRaw
    ) {
      const sync = this.syncExternalStorage();
      let attemptedFlush = false;
      let flushedStatusChanged = false;
      if (
        sync.storageError === undefined &&
        (this.pendingMutations.length > 0 || this.pendingStorageHeal)
      ) {
        attemptedFlush = true;
        flushedStatusChanged = this.flushPendingOrHealedState().saveStatusChanged;
      }
      let healed = false;
      let healStatusChanged = false;
      let attemptedPrimaryHeal = false;
      if (!attemptedFlush && sync.storageError === undefined && this.pendingPrimaryHeal) {
        attemptedPrimaryHeal = true;
        const healOutcome = this.performPrimaryHealWrite(false);
        healed = healOutcome.healed;
        healStatusChanged = healOutcome.statusChanged;
      }
      let followUpMirrored = false;
      let followUpStatusChanged = false;
      if (
        !attemptedFlush &&
        !attemptedPrimaryHeal &&
        !healed &&
        !this.pendingPrimaryHeal &&
        sync.storageError === undefined
      ) {
        const okBeforeFollowUp = this.lastSaveResult.ok;
        followUpMirrored = this.tryFollowUpBackupMirror();
        followUpStatusChanged = okBeforeFollowUp !== this.lastSaveResult.ok;
      }
      if (
        sync.synced ||
        sync.saveStatusChanged === true ||
        sync.loadStatusChanged === true ||
        flushedStatusChanged ||
        healStatusChanged ||
        followUpStatusChanged
      ) {
        this.commitSyncedStateOnly();
      }
      const flushedOk = attemptedFlush && this.lastSaveResult.ok;
      return (
        sync.synced ||
        healed ||
        followUpMirrored ||
        flushedOk ||
        (sync.saveStatusChanged === true && this.lastSaveResult.ok)
      );
    }

    return this.performPrimaryHealWrite(true).healed;
  }

  private tryFollowUpFuturePrimaryRestore(): boolean {
    const targetRaw = this.pendingFuturePrimaryRestoreRaw;
    if (
      this.storage === null ||
      this.readOnly ||
      this.readError !== null ||
      this.externalFutureVersion !== null ||
      this.pendingMutations.length > 0 ||
      this.pendingStorageHeal ||
      this.pendingPrimaryHeal ||
      targetRaw === null ||
      this.lastSaveResult.ok ||
      this.lastSaveResult.primarySaved !== false ||
      this.lastSaveResult.backupSaved !== true
    ) {
      return false;
    }

    const latestPair = readMetaSaveRawPair(this.storage);
    if (!latestPair.ok || latestPair.backupRaw !== targetRaw) {
      return false;
    }
    if (latestPair.primaryRaw === targetRaw) {
      this.lastSyncedRaw = targetRaw;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.lastSaveResult = { ok: true };
      return true;
    }
    if (latestPair.primaryRaw !== this.lastSyncedRaw) {
      return false;
    }

    const writeResult = writeMetaSavePrimaryRaw(this.storage, targetRaw);
    if (writeResult.ok) {
      this.lastSyncedRaw = targetRaw;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.lastSaveResult = { ok: true };
      return true;
    }

    const nextError = writeResult.error ?? this.lastSaveResult.error ?? 'storage_write_failed';
    if (this.lastSaveResult.error !== nextError) {
      this.lastSaveResult = {
        ok: false,
        error: nextError,
        primarySaved: false,
        backupSaved: true,
      };
    }
    return false;
  }

  private retryFuturePrimaryRestore(): boolean {
    const targetRaw = this.pendingFuturePrimaryRestoreRaw;
    if (
      this.storage === null ||
      targetRaw === null ||
      this.lastSaveResult.ok ||
      this.lastSaveResult.primarySaved !== false ||
      this.lastSaveResult.backupSaved !== true
    ) {
      return false;
    }

    const rawPair = readMetaSaveRawPair(this.storage);
    if (!rawPair.ok) {
      return false;
    }

    if (rawPair.primaryRaw === targetRaw && rawPair.backupRaw === targetRaw) {
      this.lastSyncedRaw = targetRaw;
      this.lastSyncedBackupRaw = targetRaw;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.lastSaveResult = { ok: true };
      this.commitSyncedStateOnly();
      return true;
    }

    if (rawPair.primaryRaw !== this.lastSyncedRaw || rawPair.backupRaw !== targetRaw) {
      const sync = this.syncExternalStorage();
      let attemptedFlush = false;
      let flushedStatusChanged = false;
      if (
        sync.storageError === undefined &&
        (this.pendingMutations.length > 0 || this.pendingStorageHeal)
      ) {
        attemptedFlush = true;
        flushedStatusChanged = this.flushPendingOrHealedState().saveStatusChanged;
      }
      let healed = false;
      let healStatusChanged = false;
      let attemptedPrimaryHeal = false;
      if (!attemptedFlush && sync.storageError === undefined && this.pendingPrimaryHeal) {
        attemptedPrimaryHeal = true;
        const healOutcome = this.performPrimaryHealWrite(false);
        healed = healOutcome.healed;
        healStatusChanged = healOutcome.statusChanged;
      }
      let futureRestored = false;
      let futureRestoreStatusChanged = false;
      if (
        !attemptedFlush &&
        !attemptedPrimaryHeal &&
        !healed &&
        !this.pendingPrimaryHeal &&
        sync.storageError === undefined &&
        this.pendingFuturePrimaryRestoreRaw !== null
      ) {
        const okBeforeRestore = this.lastSaveResult.ok;
        futureRestored = this.tryFollowUpFuturePrimaryRestore();
        futureRestoreStatusChanged = okBeforeRestore !== this.lastSaveResult.ok;
      }
      let followUpMirrored = false;
      let followUpStatusChanged = false;
      if (
        !attemptedFlush &&
        !attemptedPrimaryHeal &&
        !healed &&
        !futureRestored &&
        !this.pendingPrimaryHeal &&
        this.pendingFuturePrimaryRestoreRaw === null &&
        sync.storageError === undefined
      ) {
        const okBeforeFollowUp = this.lastSaveResult.ok;
        followUpMirrored = this.tryFollowUpBackupMirror();
        followUpStatusChanged = okBeforeFollowUp !== this.lastSaveResult.ok;
      }
      if (
        sync.synced ||
        sync.saveStatusChanged === true ||
        sync.loadStatusChanged === true ||
        flushedStatusChanged ||
        healStatusChanged ||
        futureRestoreStatusChanged ||
        followUpStatusChanged
      ) {
        this.commitSyncedStateOnly();
      }
      const flushedOk = attemptedFlush && this.lastSaveResult.ok;
      return (
        sync.synced ||
        healed ||
        futureRestored ||
        followUpMirrored ||
        flushedOk ||
        (sync.saveStatusChanged === true && this.lastSaveResult.ok)
      );
    }

    const writeResult = writeMetaSavePrimaryRaw(this.storage, targetRaw);
    if (writeResult.ok) {
      this.lastSyncedRaw = targetRaw;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.lastSaveResult = { ok: true };
      this.commitSyncedStateOnly();
      return true;
    }

    const nextError = writeResult.error ?? this.lastSaveResult.error ?? 'storage_write_failed';
    if (this.lastSaveResult.error !== nextError) {
      this.lastSaveResult = {
        ok: false,
        error: nextError,
        primarySaved: false,
        backupSaved: true,
      };
    }
    return false;
  }

  /**
   * Explicitly retries healing a previously failed `.bak` mirror write
   * (`primarySaved: true, backupSaved: false`) without impacting idle O(1)
   * `syncFromStorage()` polling.
   *
   * Returns `true` when `.bak` is healed (or confirmed mirrored) or when an
   * external primary update changed state/save status; returns `false` otherwise.
   * Never throws and never clobbers an un-archived future-schema `.bak` save.
   */
  public retryBackupMirror(): boolean {
    if (
      this.readOnly ||
      this.storage === null ||
      this.readError !== null ||
      this.externalFutureVersion !== null ||
      this.pendingMutations.length > 0 ||
      this.pendingStorageHeal
    ) {
      return false;
    }

    if (this.pendingPrimaryHeal) {
      return this.retryPrimaryHeal();
    }

    if (this.pendingFuturePrimaryRestoreRaw !== null) {
      return this.retryFuturePrimaryRestore();
    }

    const targetRaw = this.pendingBackupMirrorRaw;
    if (
      targetRaw === null ||
      (!this.lastSaveResult.ok &&
        (this.lastSaveResult.primarySaved !== true ||
          this.lastSaveResult.backupSaved !== false))
    ) {
      return false;
    }

    const rawPair = readMetaSaveRawPair(this.storage);
    if (!rawPair.ok) {
      return false;
    }

    const rawPrimary = rawPair.primaryRaw;
    const rawBackup = rawPair.backupRaw;
    if (rawPrimary !== targetRaw) {
      const sync = this.syncExternalStorage();
      let attemptedFlush = false;
      let flushedStatusChanged = false;
      if (
        sync.storageError === undefined &&
        (this.pendingMutations.length > 0 || this.pendingStorageHeal)
      ) {
        attemptedFlush = true;
        flushedStatusChanged = this.flushPendingOrHealedState().saveStatusChanged;
      }
      let mirrored = false;
      let healStatusChanged = false;
      let attemptedPrimaryHeal = false;
      if (!attemptedFlush && sync.storageError === undefined && this.pendingPrimaryHeal) {
        attemptedPrimaryHeal = true;
        const healOutcome = this.performPrimaryHealWrite(false);
        mirrored = healOutcome.healed;
        healStatusChanged = healOutcome.statusChanged;
      }
      let followUpMirrored = false;
      let followUpStatusChanged = false;
      if (
        !attemptedFlush &&
        !attemptedPrimaryHeal &&
        !mirrored &&
        !this.pendingPrimaryHeal &&
        sync.storageError === undefined
      ) {
        const okBeforeFollowUp = this.lastSaveResult.ok;
        followUpMirrored = this.tryFollowUpBackupMirror();
        followUpStatusChanged = okBeforeFollowUp !== this.lastSaveResult.ok;
      }
      if (
        sync.synced ||
        sync.saveStatusChanged === true ||
        sync.loadStatusChanged === true ||
        flushedStatusChanged ||
        healStatusChanged ||
        followUpStatusChanged
      ) {
        this.commitSyncedStateOnly();
      }
      const flushedOk = attemptedFlush && this.lastSaveResult.ok;
      return (
        sync.synced ||
        mirrored ||
        followUpMirrored ||
        flushedOk ||
        (sync.saveStatusChanged === true && this.lastSaveResult.ok)
      );
    }

    return this.tryMirrorBackupRaw(targetRaw, rawBackup, true);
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
      this.finishEarlySync(sync);
      return this.fail('not_unlocked');
    }
    if (this.state.selectedTurretId === turretId) {
      this.finishEarlySync(sync);
      return {
        ok: true,
        costSpent: 0,
        newAshBalance: this.state.ash,
        state: this.getState(),
      };
    }

    this.state = {
      ...this.state,
      selectedTurretId: turretId,
    };
    this.persistAndNotify(sync.storageError, { kind: 'select_turret', turretId });
    return {
      ok: true,
      costSpent: 0,
      newAshBalance: this.state.ash,
      state: this.getState(),
    };
  }

  public purchaseTurret(turretId: TurretId): MetaPurchaseResult {
    if (!isValidTurretId(turretId)) {
      return this.fail('unknown_item');
    }
    const sync = this.syncExternalStorage();
    const unlockDef = META_TURRET_UNLOCK_BY_ID[turretId];
    if (this.state.unlockedTurretIds.includes(turretId)) {
      this.finishEarlySync(sync);
      return this.fail('already_unlocked');
    }
    if (this.state.ash < unlockDef.cost) {
      this.finishEarlySync(sync);
      return this.fail('insufficient_ash');
    }

    this.state = {
      ...this.state,
      ash: this.state.ash - unlockDef.cost,
      selectedTurretId: turretId,
      unlockedTurretIds: [...this.state.unlockedTurretIds, turretId],
    };
    this.persistAndNotify(sync.storageError, { kind: 'purchase_turret', turretId });
    return {
      ok: true,
      costSpent: unlockDef.cost,
      newAshBalance: this.state.ash,
      state: this.getState(),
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
      this.finishEarlySync(sync);
      return this.fail('already_unlocked');
    }
    if (this.state.ash < unlockDef.cost) {
      this.finishEarlySync(sync);
      return this.fail('insufficient_ash');
    }

    const nextState: MetaSaveData = {
      ...this.state,
      ash: this.state.ash - unlockDef.cost,
      unlockedCardIds: [...this.state.unlockedCardIds, cardId],
    };
    this.state = migrateAndSanitizeMetaSave(nextState);
    this.persistAndNotify(sync.storageError, { kind: 'purchase_card', cardId });
    return {
      ok: true,
      costSpent: unlockDef.cost,
      newAshBalance: this.state.ash,
      state: this.getState(),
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
      this.finishEarlySync(sync);
      return this.fail('max_level');
    }
    if (this.state.ash < nextCost) {
      this.finishEarlySync(sync);
      return this.fail('insufficient_ash');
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
    this.persistAndNotify(sync.storageError, {
      kind: 'purchase_bonus',
      bonusId,
      targetLevel,
    });
    return {
      ok: true,
      costSpent: nextCost,
      newAshBalance: this.state.ash,
      state: this.getState(),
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
      this.finishEarlySync(sync);
      return this.getState();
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
    this.persistAndNotify(sync.storageError, {
      kind: 'onboarding',
      completed,
      aimed,
      shiftedThrottle,
      pickedCard,
    });
    return this.getState();
  }

  public completeOnboarding(): MetaSaveData {
    if (this.state.onboarding.completed) {
      return this.getState();
    }
    return this.markOnboardingProgress({ completed: true });
  }

  public settleRun(
    summary: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>,
    options?: SettleRunOptions,
  ): RunAshSettlement {
    const sync = this.syncExternalStorage();
    const allowFirstDefeatSupply =
      options?.enableFirstDefeatSupply === true &&
      this.readError === null &&
      sync.storageError === undefined &&
      this.externalFutureVersion === null &&
      !this.repairedFromCorruption &&
      this.loadStatus !== 'repaired_corrupt' &&
      isCleanFreshAccount(this.state);
    const settlement = calculateRunAshSettlement(
      summary,
      this.state.bonusLevels.ash_salvage,
      this.state.stats.bestTide,
      this.state.ash,
      allowFirstDefeatSupply ? { enableFirstDefeatSupply: true } : undefined,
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
      this.readError !== null ||
      sync.storageError !== undefined;
    const preserveDeferredFirstDefeatSupply =
      options?.enableFirstDefeatSupply === true &&
      this.externalFutureVersion === null &&
      !this.repairedFromCorruption &&
      this.loadStatus !== 'repaired_corrupt';
    this.persistAndNotify(sync.storageError, {
      kind: 'settle_run',
      ashEarned: settlement.totalAshEarned,
      ...(settlement.firstDefeatSupplyAsh !== undefined && settlement.firstDefeatSupplyAsh > 0
        ? {
            firstDefeatSupplyAsh: settlement.firstDefeatSupplyAsh,
            firstDefeatSupplySeq: seq,
          }
        : {}),
      runs: 1,
      victories: settlement.outcome === 'victory' ? 1 : 0,
      maxBestTide: nextBestTide,
      kills: settlement.kills,
      ...(deferSettlementRecalc
        ? {
            rawSummary: {
              outcome: summary.outcome,
              finalTide: summary.finalTide,
              kills: summary.kills,
            },
            settlementSeq: seq,
            ...(preserveDeferredFirstDefeatSupply ? { enableFirstDefeatSupply: true } : {}),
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
    this.primaryReadOkAtBoot = true;
    this.backupReadOkAtBoot = true;
    this.bootPrimaryReadFailed = false;
    this.externalFutureVersion = null;
    this.pendingStorageHeal = false;
    this.repairedFromCorruption = false;
    this.firstDefeatSupplyStripCount = 0;
    this.pendingPrimaryHeal = false;
    this.pendingBackupMirrorRaw = null;
    this.pendingFuturePrimaryRestoreRaw = null;
    this.pendingFutureArchiveRaw = null;
    this.lastSyncedState = cloneMetaSaveData(this.state);
    this.pendingMutations = [];
    this.loadStatus = 'fresh';
    this.lastRecoveredLoadStatus = null;
    this.lastRecoveredLoadStatusSeq = 0;
    this.lastRunSettlement = null;
    this.lastRunSettlementSeq = 0;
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
          this.loadStatus = 'ok';
          this.lastSyncedRaw = encoded;
          this.lastSyncedBackupRaw = backupRaw;
          this.lastSyncedState = cloneMetaSaveData(this.state);
          this.pendingBackupMirrorRaw =
            !result.ok && result.primarySaved === true && result.backupSaved === false
              ? encoded
              : null;
          this.pendingFutureArchiveRaw = MetaProgressionStore.resolvePendingFutureArchiveRaw(
            this.pendingBackupMirrorRaw,
            backupRaw,
          );
        }
      }
    }
    this.stateRevision += 1;
    this.notify();
    return this.getState();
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
        const mergedSupply = clampMetaInt(
          (entry.firstDefeatSupplyAsh ?? 0) + (op.firstDefeatSupplyAsh ?? 0),
          MAX_SAFE_META_INT,
        );
        const mergedSupplySeq = entry.firstDefeatSupplySeq ?? op.firstDefeatSupplySeq;
        list[i] = {
          kind: 'settle_run',
          ashEarned: clampMetaInt(entry.ashEarned + op.ashEarned, MAX_SAFE_META_INT),
          ...(mergedSupply > 0
            ? {
                firstDefeatSupplyAsh: mergedSupply,
                ...(mergedSupplySeq !== undefined ? { firstDefeatSupplySeq: mergedSupplySeq } : {}),
              }
            : {}),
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
    let selectionMutatedByReplay = false;
    let explicitSelectionDeviatedFromBase = false;
    const isAlreadyUnlockedPurchaseRestorer = (entry: PendingMetaMutation): boolean =>
      entry.kind === 'purchase_turret' && base.unlockedTurretIds.includes(entry.turretId);
    const stripPriorSelectionOps = (): void => {
      for (let j = remaining.length - 1; j >= 0; j -= 1) {
        const entry = remaining[j]!;
        if (entry.kind === 'select_turret' || isAlreadyUnlockedPurchaseRestorer(entry)) {
          remaining.splice(j, 1);
        }
      }
    };
    const hasUnlockingPurchase = (): boolean =>
      remaining.some(
        (entry) =>
          entry.kind === 'purchase_turret' && !base.unlockedTurretIds.includes(entry.turretId),
      );

    for (let i = 0; i < this.pendingMutations.length; i += 1) {
      const op = this.pendingMutations[i]!;
      switch (op.kind) {
        case 'settle_run': {
          let effectiveAshEarned = op.ashEarned;
          let maxBestTide = op.maxBestTide;
          let stripSupply = false;
          let deferredSupplyAsh = 0;
          let strippedSupplyAsh = 0;
          if (op.rawSummary !== undefined) {
            reconciledAnyDeferred = true;
            const allowDeferredSupply =
              op.enableFirstDefeatSupply === true &&
              this.readError === null &&
              !this.repairedFromCorruption &&
              this.loadStatus !== 'repaired_corrupt' &&
              this.externalFutureVersion === null &&
              isCleanFreshAccount(current);
            const recalculated = calculateRunAshSettlement(
              op.rawSummary,
              current.bonusLevels.ash_salvage,
              current.stats.bestTide,
              current.ash,
              allowDeferredSupply ? { enableFirstDefeatSupply: true } : undefined,
            );
            effectiveAshEarned = recalculated.totalAshEarned;
            deferredSupplyAsh =
              recalculated.firstDefeatSupplyAsh !== undefined &&
              recalculated.firstDefeatSupplyAsh > 0
                ? recalculated.firstDefeatSupplyAsh
                : 0;
            maxBestTide = recalculated.newBestTide;
            if (op.settlementSeq !== undefined && op.settlementSeq === this.lastRunSettlementSeq) {
              reconciledSettlement = recalculated;
            }
          } else {
            const supplyAsh = clampMetaInt(op.firstDefeatSupplyAsh ?? 0, op.ashEarned);
            stripSupply =
              supplyAsh > 0 && (this.repairedFromCorruption || !isCleanFreshAccount(current));
            if (stripSupply) {
              this.firstDefeatSupplyStripCount += 1;
              strippedSupplyAsh = supplyAsh;
            }
            effectiveAshEarned = stripSupply
              ? clampMetaInt(op.ashEarned - supplyAsh, MAX_SAFE_META_INT)
              : op.ashEarned;
          }
          const nextAsh = clampMetaInt(current.ash + effectiveAshEarned, MAX_SAFE_META_INT);
          const nextTotalAshEarned = Math.max(
            nextAsh,
            clampMetaInt(current.totalAshEarned + effectiveAshEarned, MAX_SAFE_META_INT),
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
          if (
            stripSupply &&
            op.firstDefeatSupplySeq !== undefined &&
            op.firstDefeatSupplySeq === this.lastRunSettlementSeq &&
            this.lastRunSettlement !== null
          ) {
            const last = this.lastRunSettlement;
            const { firstDefeatSupplyAsh: _strippedSupply, ...restLast } = last;
            reconciledSettlement = {
              ...restLast,
              totalAshEarned: Math.max(0, last.totalAshEarned - strippedSupplyAsh),
              previousAsh: current.ash,
              newAshBalance: nextAsh,
              prevBestTide: current.stats.bestTide,
              newBestTide: nextBestTide,
              isNewBestTide: last.finalTide > current.stats.bestTide,
            };
          }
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
          const replayedOp =
            op.rawSummary !== undefined || stripSupply
              ? {
                  kind: 'settle_run' as const,
                  ashEarned: effectiveAshEarned,
                  ...(deferredSupplyAsh > 0
                    ? {
                        firstDefeatSupplyAsh: deferredSupplyAsh,
                        ...(op.settlementSeq !== undefined
                          ? { firstDefeatSupplySeq: op.settlementSeq }
                          : {}),
                      }
                    : {}),
                  runs: op.runs,
                  victories: op.victories,
                  maxBestTide: op.rawSummary !== undefined ? nextBestTide : op.maxBestTide,
                  kills: op.kills,
                }
              : op;
          this.appendCoalescedSettleRun(remaining, replayedOp);
          break;
        }
        case 'purchase_turret': {
          if (current.unlockedTurretIds.includes(op.turretId)) {
            if (selectionMutatedByReplay && current.selectedTurretId !== op.turretId) {
              current = {
                ...current,
                selectedTurretId: op.turretId,
              };
              stripPriorSelectionOps();
              if (explicitSelectionDeviatedFromBase && base.selectedTurretId !== op.turretId) {
                remaining.push({ kind: 'select_turret', turretId: op.turretId });
              } else {
                explicitSelectionDeviatedFromBase = false;
                if (hasUnlockingPurchase()) {
                  remaining.push(op);
                } else {
                  selectionMutatedByReplay = false;
                }
              }
            }
            break;
          }
          const unlockDef = META_TURRET_UNLOCK_BY_ID[op.turretId];
          if (current.ash < unlockDef.cost) {
            break;
          }
          if (current.selectedTurretId !== op.turretId) {
            selectionMutatedByReplay = true;
          }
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
          if (!current.unlockedTurretIds.includes(op.turretId)) {
            break;
          }
          if (current.selectedTurretId !== op.turretId) {
            current = {
              ...current,
              selectedTurretId: op.turretId,
            };
            selectionMutatedByReplay = true;
          }
          explicitSelectionDeviatedFromBase = op.turretId !== base.selectedTurretId;
          stripPriorSelectionOps();
          if (hasUnlockingPurchase() || explicitSelectionDeviatedFromBase) {
            remaining.push(op);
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
    const prevRepairedFromCorruption = this.repairedFromCorruption;
    const prevPrimarySaved = this.lastSaveResult.primarySaved;
    const prevBackupSaved = this.lastSaveResult.backupSaved;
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
      return {
        synced: false,
        saveStatusChanged: prevLastSaveOk !== this.lastSaveResult.ok,
        storageError: nextError,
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
      };
    }

    if (inspected.status === 'future_version') {
      const isOwnBootLoadedFuturePrimary =
        this.loadStatus === 'ok' &&
        this.lastSyncedRaw !== null &&
        rawPrimary !== null &&
        rawPrimary === this.lastSyncedRaw &&
        (isValidChecksummedEnvelopeRaw(rawPrimary) || !isValidChecksummedEnvelopeRaw(rawBackup));
      if (isOwnBootLoadedFuturePrimary) {
        this.readError = null;
        this.primaryReadOkAtBoot = true;
        this.backupReadOkAtBoot = true;
        this.bootPrimaryReadFailed = false;
        this.externalFutureVersion = null;
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        this.pendingStorageHeal = false;
        this.pendingPrimaryHeal = false;
        this.pendingFuturePrimaryRestoreRaw = null;
        this.pendingFutureArchiveRaw = null;
        if (rawBackup === rawPrimary) {
          this.pendingBackupMirrorRaw = null;
          if (!this.readOnly && this.pendingMutations.length === 0 && !this.lastSaveResult.ok) {
            this.lastSaveResult = { ok: true };
          }
        } else if (!this.readOnly) {
          const canMirror =
            rawBackup === null ||
            canRetryMirrorOverFutureBackup(rawPrimary, rawBackup, rawTriple.futureBackupRaw);
          if (canMirror) {
            this.pendingBackupMirrorRaw = this.pendingMutations.length === 0 ? rawPrimary : null;
            if (this.pendingMutations.length === 0) {
              this.lastSaveResult = {
                ok: false,
                error: 'backup_write_failed',
                primarySaved: true,
                backupSaved: false,
              };
            }
          } else if (
            rawBackup !== null &&
            isFutureMetaSaveRaw(rawBackup) &&
            isValidChecksummedEnvelopeRaw(rawPrimary) &&
            isValidChecksummedEnvelopeRaw(rawBackup) &&
            isEqualPrecedenceFutureRawPair(rawPrimary, rawBackup)
          ) {
            this.pendingBackupMirrorRaw = this.pendingMutations.length === 0 ? rawPrimary : null;
            if (this.pendingMutations.length === 0) {
              this.lastSaveResult = {
                ok: false,
                error: 'future_archive_conflict',
                primarySaved: true,
                backupSaved: false,
              };
            }
          } else {
            this.pendingBackupMirrorRaw = null;
            if (this.pendingMutations.length === 0 && !this.lastSaveResult.ok) {
              this.lastSaveResult = { ok: true };
            }
          }
        } else {
          this.pendingBackupMirrorRaw = null;
        }
        return {
          synced: false,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error ||
            prevPrimarySaved !== this.lastSaveResult.primarySaved,
          recoveredFromReadError: true,
        };
      }
      const isOwnBootFutureBackup =
        !this.bootPrimaryReadFailed &&
        this.loadStatus === 'recovered_from_backup' &&
        this.lastSyncedBackupRaw !== null &&
        rawBackup !== null &&
        rawBackup === this.lastSyncedBackupRaw;
      if (isOwnBootFutureBackup && rawPrimary === this.lastSyncedBackupRaw) {
        this.readError = null;
        this.primaryReadOkAtBoot = true;
        this.backupReadOkAtBoot = true;
        this.bootPrimaryReadFailed = false;
        this.externalFutureVersion = null;
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        this.pendingStorageHeal = false;
        this.pendingPrimaryHeal = false;
        this.pendingBackupMirrorRaw = null;
        this.pendingFuturePrimaryRestoreRaw = null;
        this.pendingFutureArchiveRaw = null;
        if (!this.readOnly && this.pendingMutations.length === 0 && !this.lastSaveResult.ok) {
          this.lastSaveResult = { ok: true };
        }
        return {
          synced: false,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error ||
            prevPrimarySaved !== this.lastSaveResult.primarySaved ||
            prevBackupSaved !== this.lastSaveResult.backupSaved,
          recoveredFromReadError: true,
        };
      }
      const isOwnBootLoadedFutureBackupNeedsRestore =
        isOwnBootFutureBackup &&
        !isValidChecksummedEnvelopeRaw(rawPrimary) &&
        (!isFutureMetaSaveRaw(rawPrimary) ||
          (rawPrimary === this.lastSyncedRaw && isValidChecksummedEnvelopeRaw(rawBackup)));
      if (isOwnBootLoadedFutureBackupNeedsRestore) {
        this.readError = null;
        this.primaryReadOkAtBoot = true;
        this.backupReadOkAtBoot = true;
        this.bootPrimaryReadFailed = false;
        this.externalFutureVersion = null;
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        this.pendingStorageHeal = false;
        this.pendingPrimaryHeal = false;
        this.pendingBackupMirrorRaw = null;
        this.pendingFutureArchiveRaw = null;
        if (!this.readOnly && this.pendingMutations.length === 0) {
          this.pendingFuturePrimaryRestoreRaw = rawBackup;
          this.lastSaveResult = {
            ok: false,
            error: 'storage_write_failed',
            primarySaved: false,
            backupSaved: true,
          };
        } else {
          this.pendingFuturePrimaryRestoreRaw = null;
        }
        return {
          synced: false,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error ||
            prevPrimarySaved !== this.lastSaveResult.primarySaved ||
            prevBackupSaved !== this.lastSaveResult.backupSaved,
          recoveredFromReadError: true,
        };
      }
      this.readError = null;
      this.primaryReadOkAtBoot = true;
      this.backupReadOkAtBoot = true;
      this.bootPrimaryReadFailed = false;
      this.pendingStorageHeal = false;
      this.pendingPrimaryHeal = false;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.lastSyncedRaw = rawPrimary;
      this.lastSyncedBackupRaw = rawBackup;
      this.externalFutureVersion = inspected.version;
      this.stripDeferredFirstDefeatSupplyFromPending();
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

    const sameBootReadableSlots =
      (this.primaryReadOkAtBoot || this.backupReadOkAtBoot) &&
      (!this.primaryReadOkAtBoot || rawPrimary === this.lastSyncedRaw) &&
      (!this.backupReadOkAtBoot || rawBackup === this.lastSyncedBackupRaw);
    this.readError = null;
    this.primaryReadOkAtBoot = true;
    this.backupReadOkAtBoot = true;
    this.bootPrimaryReadFailed = false;
    this.externalFutureVersion = null;
    this.lastSyncedRaw = rawPrimary;
    this.lastSyncedBackupRaw = rawBackup;

    const prevRecoveredLoadStatus = this.lastRecoveredLoadStatus;
    const prevRecoveredLoadStatusSeq = this.lastRecoveredLoadStatusSeq;
    const hadVerifiedBootState =
      this.loadStatus !== 'fresh' && this.loadStatus !== 'repaired_corrupt';
    let externalData: MetaSaveData | null = null;
    let salvagedResult: CorruptedMetaSaveSalvageResult | null = null;
    if (inspected.status === 'ok') {
      this.loadStatus = 'ok';
      externalData = inspected.data;
    } else if (inspected.status === 'migrated' || inspected.status === 'recovered_from_backup') {
      if (this.loadStatus === 'fresh' || this.loadStatus === 'repaired_corrupt') {
        this.loadStatus = inspected.status;
      }
      if (!sameBootReadableSlots || this.lastRecoveredLoadStatus !== inspected.status) {
        this.lastRecoveredLoadStatus = inspected.status;
        this.lastRecoveredLoadStatusSeq += 1;
      }
      externalData = inspected.data;
    } else if (inspected.status === 'corrupted') {
      this.repairedFromCorruption = true;
      if (this.loadStatus === 'fresh') {
        this.loadStatus = 'repaired_corrupt';
      }
      if (!sameBootReadableSlots || this.lastRecoveredLoadStatus !== 'repaired_corrupt') {
        this.lastRecoveredLoadStatus = 'repaired_corrupt';
        this.lastRecoveredLoadStatusSeq += 1;
      }
      const salvaged = salvageCorruptedMetaSavePair(rawPrimary, rawBackup);
      if (salvaged.salvagedAnyField) {
        externalData = salvaged.data;
        salvagedResult = salvaged;
      }
    }

    let stateChanged = false;
    let settlementReconciled = false;
    const recoveredFromBackup = inspected.status === 'recovered_from_backup';
    const mergeRecovered = (extData: MetaSaveData, localRef: MetaSaveData): MetaSaveData => {
      if (salvagedResult !== null) {
        return this.mergeSalvagedSnapshot(salvagedResult, localRef, hadVerifiedBootState);
      }
      return this.mergeExternalSnapshot(recoveredFromBackup, extData, localRef);
    };
    let mergedDiffersFromExternal = false;
    if (externalData !== null) {
      if (this.pendingMutations.length === 0) {
        const merged = mergeRecovered(externalData, this.state);
        mergedDiffersFromExternal = !areMetaSavesEqual(externalData, merged);
        this.lastSyncedState = cloneMetaSaveData(merged);
        stateChanged = !areMetaSavesEqual(this.state, merged);
        if (stateChanged) {
          this.state = merged;
        }
      } else {
        const mergedBaseline = mergeRecovered(externalData, this.lastSyncedState);
        mergedDiffersFromExternal = !areMetaSavesEqual(externalData, mergedBaseline);
        this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
        const stripCountBefore = this.firstDefeatSupplyStripCount;
        const replayed = this.replayPendingMutations(mergedBaseline);
        this.pendingMutations = replayed.remaining;
        if (replayed.reconciledSettlement !== null) {
          this.lastRunSettlement = replayed.reconciledSettlement;
        }
        if (replayed.reconciledAnyDeferred) {
          settlementReconciled = true;
        }
        stateChanged =
          !areMetaSavesEqual(this.state, replayed.state) ||
          this.firstDefeatSupplyStripCount !== stripCountBefore;
        if (stateChanged) {
          this.state = replayed.state;
        }
      }
    } else if (this.pendingMutations.length > 0) {
      const mergedBaseline = cloneMetaSaveData(this.lastSyncedState);
      this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
      const stripCountBefore = this.firstDefeatSupplyStripCount;
      const replayed = this.replayPendingMutations(mergedBaseline);
      this.pendingMutations = replayed.remaining;
      if (replayed.reconciledSettlement !== null) {
        this.lastRunSettlement = replayed.reconciledSettlement;
      }
      if (replayed.reconciledAnyDeferred) {
        settlementReconciled = true;
      }
      stateChanged =
        !areMetaSavesEqual(this.state, replayed.state) ||
        this.firstDefeatSupplyStripCount !== stripCountBefore;
      if (stateChanged) {
        this.state = replayed.state;
      }
    }

    const needsStorageHeal =
      !this.readOnly &&
      (inspected.status === 'migrated' ||
        inspected.status === 'recovered_from_backup' ||
        inspected.status === 'corrupted' ||
        mergedDiffersFromExternal ||
        (inspected.status === 'ok' && rawPrimary !== null && rawPrimary !== rawBackup));
    this.pendingStorageHeal = needsStorageHeal;
    this.pendingPrimaryHeal = false;
    this.pendingBackupMirrorRaw = null;
    this.pendingFuturePrimaryRestoreRaw = null;
    this.pendingFutureArchiveRaw = null;

    if (!this.readOnly && this.pendingMutations.length === 0 && !needsStorageHeal) {
      this.lastSaveResult = { ok: true };
    }

    return {
      synced: stateChanged,
      saveStatusChanged:
        prevLastSaveOk !== this.lastSaveResult.ok ||
        prevLastSaveError !== this.lastSaveResult.error ||
        prevRepairedFromCorruption !== this.repairedFromCorruption,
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
  } {
    if (
      this.readOnly ||
      this.storage === null ||
      this.readError !== null ||
      this.externalFutureVersion !== null ||
      (this.pendingMutations.length === 0 && !this.pendingStorageHeal)
    ) {
      return { saveStatusChanged: false };
    }

    const prevLastSaveOk = this.lastSaveResult.ok;
    const prevLastSaveError = this.lastSaveResult.error;
    const prevPrimarySaved = this.lastSaveResult.primarySaved;
    const prevBackupSaved = this.lastSaveResult.backupSaved;
    const prevLoadStatus = this.loadStatus;
    const { result, encoded, backupRaw } = saveMetaSaveWithRaw(this.storage, this.state, {
      knownCurrentRaw: this.lastSyncedRaw,
    });
    this.lastSaveResult = result;
    if (result.ok || result.primarySaved === true) {
      this.loadStatus = 'ok';
      this.lastSyncedRaw = encoded;
      this.lastSyncedBackupRaw = backupRaw;
      this.lastSyncedState = cloneMetaSaveData(this.state);
      this.pendingMutations = [];
      this.pendingStorageHeal = false;
      this.pendingPrimaryHeal = false;
      this.pendingFuturePrimaryRestoreRaw = null;
      this.pendingBackupMirrorRaw =
        !result.ok && result.primarySaved === true && result.backupSaved === false ? encoded : null;
      this.pendingFutureArchiveRaw = MetaProgressionStore.resolvePendingFutureArchiveRaw(
        this.pendingBackupMirrorRaw,
        backupRaw,
      );
    }
    return {
      saveStatusChanged:
        prevLastSaveOk !== this.lastSaveResult.ok ||
        prevLoadStatus !== this.loadStatus ||
        (!this.lastSaveResult.ok &&
          (prevLastSaveError !== this.lastSaveResult.error ||
            prevPrimarySaved !== this.lastSaveResult.primarySaved ||
            prevBackupSaved !== this.lastSaveResult.backupSaved)),
    };
  }

  private finishEarlySync(sync: ExternalSyncOutcome): void {
    let flushedStatusChanged = false;
    if (
      sync.storageError === undefined &&
      (this.pendingMutations.length > 0 || this.pendingStorageHeal)
    ) {
      flushedStatusChanged = this.flushPendingOrHealedState().saveStatusChanged;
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

  private stripDeferredFirstDefeatSupplyFromPending(): void {
    for (let i = 0; i < this.pendingMutations.length; i += 1) {
      const entry = this.pendingMutations[i]!;
      if (entry.kind === 'settle_run' && entry.enableFirstDefeatSupply === true) {
        const { enableFirstDefeatSupply: _stripped, ...rest } = entry;
        void _stripped;
        this.pendingMutations[i] = rest;
      }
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
      if (this.externalFutureVersion === null) {
        const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
        if (finalized.stateChanged || finalized.settlementReconciled) {
          return {
            synced: finalized.stateChanged,
            settlementReconciled: finalized.settlementReconciled,
          };
        }
      }
      return { synced: false };
    }

    const prevLastSaveOk = this.lastSaveResult.ok;
    const prevLastSaveError = this.lastSaveResult.error;
    const prevPrimarySaved = this.lastSaveResult.primarySaved;
    const prevBackupSaved = this.lastSaveResult.backupSaved;
    const inspected = inspectExternalMetaSave(this.storage, rawPrimary, rawBackup);
    switch (inspected.status) {
      case 'storage_error':
        return { synced: false, storageError: inspected.error };
      case 'empty': {
        this.lastSyncedRaw = null;
        this.lastSyncedBackupRaw = null;
        const wasPendingPrimaryHeal = this.pendingPrimaryHeal;
        const wasPendingFuturePrimaryRestore = this.pendingFuturePrimaryRestoreRaw !== null;
        this.pendingPrimaryHeal = false;
        this.pendingBackupMirrorRaw = null;
        this.pendingFuturePrimaryRestoreRaw = null;
        this.pendingFutureArchiveRaw = null;
        const wasPendingStorageHeal = this.pendingStorageHeal;
        this.pendingStorageHeal = false;
        let clearedFutureConflict = false;
        if (this.externalFutureVersion !== null) {
          this.externalFutureVersion = null;
          clearedFutureConflict =
            this.lastSaveResult.error?.startsWith('future_version_conflict') === true;
        }
        if (
          !this.readOnly &&
          this.pendingMutations.length === 0 &&
          (clearedFutureConflict ||
            ((wasPendingStorageHeal ||
              wasPendingPrimaryHeal ||
              wasPendingFuturePrimaryRestore) &&
              !this.lastSaveResult.ok) ||
            (!this.lastSaveResult.ok &&
              this.lastSaveResult.primarySaved === true &&
              this.lastSaveResult.backupSaved === false))
        ) {
          this.lastSaveResult = { ok: true };
        }
        const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
        return {
          synced: finalized.stateChanged,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error,
          settlementReconciled: finalized.settlementReconciled,
        };
      }
      case 'future_version': {
        const ownFutureRestoreTarget = this.pendingFuturePrimaryRestoreRaw;
        if (
          ownFutureRestoreTarget !== null &&
          rawBackup === ownFutureRestoreTarget &&
          rawPrimary === ownFutureRestoreTarget
        ) {
          this.lastSyncedRaw = rawPrimary;
          this.lastSyncedBackupRaw = rawBackup;
          this.externalFutureVersion = null;
          this.pendingFuturePrimaryRestoreRaw = null;
          if (!this.readOnly && this.pendingMutations.length === 0) {
            this.lastSaveResult = { ok: true };
          }
          return {
            synced: false,
            saveStatusChanged:
              prevLastSaveOk !== this.lastSaveResult.ok ||
              prevLastSaveError !== this.lastSaveResult.error,
          };
        }
        if (
          ownFutureRestoreTarget !== null &&
          rawBackup === ownFutureRestoreTarget &&
          !isValidChecksummedEnvelopeRaw(rawPrimary) &&
          (!isFutureMetaSaveRaw(rawPrimary) || isValidChecksummedEnvelopeRaw(rawBackup))
        ) {
          this.lastSyncedRaw = rawPrimary;
          this.lastSyncedBackupRaw = rawBackup;
          return { synced: false };
        }
        const wasExternalFuture = this.externalFutureVersion !== null;
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        this.externalFutureVersion = inspected.version;
        this.stripDeferredFirstDefeatSupplyFromPending();
        this.pendingStorageHeal = false;
        this.pendingPrimaryHeal = false;
        this.pendingBackupMirrorRaw = null;
        this.pendingFuturePrimaryRestoreRaw = null;
        this.pendingFutureArchiveRaw = null;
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
            (!this.readOnly && !wasExternalFuture),
        };
      }
      case 'corrupted': {
        const prevLoadStatus = this.loadStatus;
        const hadVerifiedState =
          this.loadStatus !== 'fresh' && this.loadStatus !== 'repaired_corrupt';
        this.repairedFromCorruption = true;
        if (this.loadStatus === 'fresh') {
          this.loadStatus = 'repaired_corrupt';
        }
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        const wasPendingPrimaryHeal = this.pendingPrimaryHeal;
        const wasPendingFuturePrimaryRestore = this.pendingFuturePrimaryRestoreRaw !== null;
        this.pendingPrimaryHeal = false;
        this.pendingBackupMirrorRaw = null;
        this.pendingFuturePrimaryRestoreRaw = null;
        this.pendingFutureArchiveRaw = null;
        let clearedFutureConflict = false;
        if (this.externalFutureVersion !== null) {
          this.externalFutureVersion = null;
          clearedFutureConflict =
            this.lastSaveResult.error?.startsWith('future_version_conflict') === true;
        }
        const prevRecoveredLoadStatus = this.lastRecoveredLoadStatus;
        const prevRecoveredLoadStatusSeq = this.lastRecoveredLoadStatusSeq;
        const salvaged = salvageCorruptedMetaSavePair(rawPrimary, rawBackup);
        const hasPendingSupplyMutation = this.pendingMutations.some(
          (op) => op.kind === 'settle_run' && (op.firstDefeatSupplyAsh ?? 0) > 0,
        );
        let stateChanged = false;
        let settlementReconciled = false;
        if (salvaged.salvagedAnyField) {
          if (this.pendingMutations.length === 0) {
            const merged = this.mergeSalvagedSnapshot(salvaged, this.state, hadVerifiedState);
            this.lastSyncedState = cloneMetaSaveData(merged);
            stateChanged = !areMetaSavesEqual(this.state, merged);
            if (stateChanged) {
              this.state = merged;
            }
          } else {
            const mergedBaseline = this.mergeSalvagedSnapshot(
              salvaged,
              this.lastSyncedState,
              hadVerifiedState,
            );
            this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
            const stripCountBefore = this.firstDefeatSupplyStripCount;
            const replayed = this.replayPendingMutations(mergedBaseline);
            this.pendingMutations = replayed.remaining;
            if (replayed.reconciledSettlement !== null) {
              this.lastRunSettlement = replayed.reconciledSettlement;
            }
            if (replayed.reconciledAnyDeferred) {
              settlementReconciled = true;
            }
            stateChanged =
              !areMetaSavesEqual(this.state, replayed.state) ||
              this.firstDefeatSupplyStripCount !== stripCountBefore;
            if (stateChanged) {
              this.state = replayed.state;
            }
          }
          if (stateChanged || !hadVerifiedState) {
            this.lastRecoveredLoadStatus = 'repaired_corrupt';
            this.lastRecoveredLoadStatusSeq += 1;
          }
        } else if (hasPendingSupplyMutation) {
          const mergedBaseline = cloneMetaSaveData(this.lastSyncedState);
          this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
          const stripCountBefore = this.firstDefeatSupplyStripCount;
          const replayed = this.replayPendingMutations(mergedBaseline);
          this.pendingMutations = replayed.remaining;
          if (replayed.reconciledSettlement !== null) {
            this.lastRunSettlement = replayed.reconciledSettlement;
          }
          if (replayed.reconciledAnyDeferred) {
            settlementReconciled = true;
          }
          stateChanged =
            !areMetaSavesEqual(this.state, replayed.state) ||
            this.firstDefeatSupplyStripCount !== stripCountBefore;
          if (stateChanged) {
            this.state = replayed.state;
          }
          if (stateChanged || !hadVerifiedState) {
            this.lastRecoveredLoadStatus = 'repaired_corrupt';
            this.lastRecoveredLoadStatusSeq += 1;
          }
        } else {
          const finalized = this.finalizeDeferredSettlementsAgainstBaseline();
          stateChanged = finalized.stateChanged;
          settlementReconciled = finalized.settlementReconciled;
        }
        if (!this.readOnly) {
          if (salvaged.salvagedAnyField || hasPendingSupplyMutation) {
            // Heal both primary and .bak via finishEarlySync() -> flushPendingOrHealedState().
            // Never mark lastSaveResult ok:true until the heal write actually succeeds.
            this.pendingStorageHeal = true;
          } else {
            if (this.pendingMutations.length === 0 && clearedFutureConflict) {
              // Preserve locked idle future_version_conflict -> unparseable corrupted 0-write
              // clear contract (tests/meta.test.ts:9734-9763) while arming retryPrimaryHeal().
              this.lastSaveResult = { ok: true };
            } else if (
              wasPendingFuturePrimaryRestore &&
              !this.lastSaveResult.ok &&
              this.lastSaveResult.backupSaved === true
            ) {
              this.lastSaveResult = {
                ok: false,
                error: this.lastSaveResult.error ?? 'corrupted_storage',
                primarySaved: false,
                backupSaved: false,
              };
            }
            if (
              this.pendingMutations.length === 0 &&
              !this.pendingStorageHeal &&
              // Preserve locked zero-write syncFromStorage() contracts (tests/meta.test.ts:6872-6879,
              // 9734-9763, 9866-9896) and locked R1 P1 Repro B/C (tests/meta.test.ts:12512-12561,
              // 13079-13103): healthy, cleared-conflict, or already-retrying tabs arm
              // retryPrimaryHeal() via retryBackupMirror() to repair both keys.
              (prevLastSaveOk ||
                clearedFutureConflict ||
                wasPendingPrimaryHeal ||
                wasPendingFuturePrimaryRestore)
            ) {
              this.pendingPrimaryHeal = true;
            }
          }
        }
        return {
          synced: stateChanged,
          saveStatusChanged:
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error ||
            prevPrimarySaved !== this.lastSaveResult.primarySaved ||
            prevBackupSaved !== this.lastSaveResult.backupSaved,
          loadStatusChanged:
            prevLoadStatus !== this.loadStatus ||
            prevRecoveredLoadStatus !== this.lastRecoveredLoadStatus ||
            prevRecoveredLoadStatusSeq !== this.lastRecoveredLoadStatusSeq,
          settlementReconciled,
        };
      }
      case 'ok':
      case 'migrated':
      case 'recovered_from_backup': {
        this.lastSyncedRaw = rawPrimary;
        this.lastSyncedBackupRaw = rawBackup;
        const wasPendingPrimaryHeal = this.pendingPrimaryHeal;
        const wasPendingFuturePrimaryRestore = this.pendingFuturePrimaryRestoreRaw !== null;
        this.pendingPrimaryHeal = false;
        this.pendingFuturePrimaryRestoreRaw = null;
        const externalHealthy =
          inspected.status === 'ok' && rawPrimary !== null && rawPrimary === rawBackup;
        const recoveredFromBackup = inspected.status === 'recovered_from_backup';
        const hadPendingMutations = this.pendingMutations.length > 0;
        const localRef = hadPendingMutations ? this.lastSyncedState : this.state;
        const matchesLocalBaseline = areMetaSavesEqual(inspected.data, localRef);
        const isStaleBackup =
          recoveredFromBackup && isStrictlyStaleMetaSnapshot(inspected.data, localRef);
        const mergedBaseline = this.mergeExternalSnapshot(
          recoveredFromBackup,
          inspected.data,
          localRef,
        );
        const mergedDiffersFromExternal = !areMetaSavesEqual(inspected.data, mergedBaseline);
        let clearedFutureConflict = false;
        if (this.externalFutureVersion !== null) {
          this.externalFutureVersion = null;
          clearedFutureConflict =
            this.lastSaveResult.error?.startsWith('future_version_conflict') === true;
        }
        const hadPendingBackupFailure =
          !this.lastSaveResult.ok &&
          (this.pendingBackupMirrorRaw !== null ||
            (this.lastSaveResult.primarySaved === true &&
              this.lastSaveResult.backupSaved === false));
        const shouldHealDivergentExternal = mergedDiffersFromExternal;
        if (externalHealthy && !shouldHealDivergentExternal) {
          this.pendingStorageHeal = false;
        } else if (
          !this.readOnly &&
          (isStaleBackup ||
            clearedFutureConflict ||
            shouldHealDivergentExternal ||
            (hadPendingBackupFailure && inspected.status === 'migrated'))
        ) {
          this.pendingStorageHeal = true;
        }
        const promoteExternalRecoveryStatus = (): void => {
          if (this.readOnly || this.pendingStorageHeal) {
            return;
          }
          if (externalHealthy && (clearedFutureConflict || !this.lastSaveResult.ok)) {
            this.lastSaveResult = { ok: true };
          } else if (!this.lastSaveResult.ok) {
            if (inspected.status === 'ok' && rawPrimary !== null) {
              if (
                this.lastSaveResult.primarySaved !== true ||
                this.lastSaveResult.backupSaved !== false
              ) {
                this.lastSaveResult = {
                  ok: false,
                  error: this.lastSaveResult.error ?? 'backup_write_failed',
                  primarySaved: true,
                  backupSaved: false,
                };
              }
              this.pendingBackupMirrorRaw = rawPrimary;
            } else if (inspected.status === 'migrated') {
              this.pendingStorageHeal = true;
            }
          }
        };
        if (this.pendingMutations.length === 0) {
          promoteExternalRecoveryStatus();
        }
        this.pendingBackupMirrorRaw =
          inspected.status === 'ok' &&
          !externalHealthy &&
          rawPrimary !== null &&
          !this.readOnly &&
          !this.pendingStorageHeal &&
          (this.pendingMutations.length === 0
            ? this.lastSaveResult.ok ||
              (this.lastSaveResult.primarySaved === true &&
                this.lastSaveResult.backupSaved === false)
            : !this.lastSaveResult.ok &&
              this.lastSaveResult.primarySaved === true &&
              this.lastSaveResult.backupSaved === false)
            ? rawPrimary
            : null;
        if (
          this.pendingBackupMirrorRaw === null ||
          prevLastSaveOk ||
          prevPrimarySaved !== true ||
          rawBackup !== this.pendingFutureArchiveRaw
        ) {
          this.pendingFutureArchiveRaw = null;
        }
        const prevLoadStatus = this.loadStatus;
        const prevRecoveredLoadStatus = this.lastRecoveredLoadStatus;
        const prevRecoveredLoadStatusSeq = this.lastRecoveredLoadStatusSeq;
        if (inspected.status === 'ok') {
          this.loadStatus = 'ok';
        } else {
          const wasFresh = this.loadStatus === 'fresh';
          if (wasFresh) {
            this.loadStatus = inspected.status;
          }
          if (
            inspected.status === 'recovered_from_backup'
              ? !isStaleBackup
              : !matchesLocalBaseline || wasFresh
          ) {
            this.lastRecoveredLoadStatus = inspected.status;
            this.lastRecoveredLoadStatusSeq += 1;
          }
        }
        const loadStatusChanged =
          prevLoadStatus !== this.loadStatus ||
          prevRecoveredLoadStatus !== this.lastRecoveredLoadStatus ||
          prevRecoveredLoadStatusSeq !== this.lastRecoveredLoadStatusSeq;
        if (this.pendingMutations.length === 0) {
          if (
            !this.readOnly &&
            !this.pendingStorageHeal &&
            ((recoveredFromBackup &&
              // Preserve locked R1 P0 Repro A (tests/meta.test.ts:12464-12510): prior write error
              // + corrupt primary (rawPrimary !== null) + strictly newer external .bak keeps ok:false &
              // retryBackupMirror() === false, while healing matching, healthy/fresh, in-flight, or deleted primary.
              (matchesLocalBaseline ||
                prevLastSaveOk ||
                wasPendingPrimaryHeal ||
                wasPendingFuturePrimaryRestore ||
                rawPrimary === null)) ||
              inspected.status === 'migrated')
          ) {
            this.pendingPrimaryHeal = true;
          } else if (
            !this.readOnly &&
            recoveredFromBackup &&
            !this.pendingStorageHeal &&
            !this.lastSaveResult.ok &&
            this.lastSaveResult.primarySaved === true
          ) {
            this.lastSaveResult = {
              ok: false,
              error: this.lastSaveResult.error ?? 'primary_corrupted',
              primarySaved: false,
              backupSaved: false,
            };
          }
          const saveStatusChanged =
            prevLastSaveOk !== this.lastSaveResult.ok ||
            prevLastSaveError !== this.lastSaveResult.error ||
            prevPrimarySaved !== this.lastSaveResult.primarySaved ||
            prevBackupSaved !== this.lastSaveResult.backupSaved;
          this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
          if (areMetaSavesEqual(this.state, mergedBaseline)) {
            return { synced: false, saveStatusChanged, loadStatusChanged };
          }
          this.state = mergedBaseline;
          return { synced: true, saveStatusChanged, loadStatusChanged };
        }
        this.lastSyncedState = cloneMetaSaveData(mergedBaseline);
        const stripCountBefore = this.firstDefeatSupplyStripCount;
        const replayed = this.replayPendingMutations(mergedBaseline);
        this.pendingMutations = replayed.remaining;
        if (replayed.reconciledSettlement !== null) {
          this.lastRunSettlement = replayed.reconciledSettlement;
        }
        const settlementReconciled = replayed.reconciledAnyDeferred;
        if (replayed.remaining.length === 0) {
          promoteExternalRecoveryStatus();
          if (
            !this.readOnly &&
            recoveredFromBackup &&
            !this.pendingStorageHeal &&
            // Preserve locked R15-A-2 Contract #3 (tests/meta.test.ts:16349-16360):
            // corrupt primary (rawPrimary !== null) draining pendingMutations keeps retryBackupMirror() === false.
            rawPrimary === null
          ) {
            this.pendingPrimaryHeal = true;
          }
        }
        const saveStatusChanged =
          prevLastSaveOk !== this.lastSaveResult.ok ||
          prevLastSaveError !== this.lastSaveResult.error ||
          prevPrimarySaved !== this.lastSaveResult.primarySaved ||
          prevBackupSaved !== this.lastSaveResult.backupSaved;
        const supplyStripped = this.firstDefeatSupplyStripCount !== stripCountBefore;
        if (!supplyStripped && areMetaSavesEqual(this.state, replayed.state)) {
          return { synced: false, saveStatusChanged, loadStatusChanged, settlementReconciled };
        }
        this.state = replayed.state;
        return { synced: true, saveStatusChanged, loadStatusChanged, settlementReconciled };
      }
    }
  }

  private mergeSalvagedSnapshot(
    salvaged: CorruptedMetaSaveSalvageResult,
    localRef: MetaSaveData,
    hadVerifiedState: boolean,
  ): MetaSaveData {
    const merged = mergeMonotonicMetaSave(salvaged.data, localRef);
    const includeOnboarding = salvaged.hasExplicitOnboarding;
    const salvagedStrictlyNewer = isStrictlyStaleMetaSnapshot(localRef, salvaged.data, {
      includeOnboarding,
      metaGatedCardsOnly: true,
    });
    const salvagedStrictlyOlder = isStrictlyStaleMetaSnapshot(salvaged.data, localRef, {
      includeOnboarding,
      metaGatedCardsOnly: true,
    });
    const keepLocalAsh =
      !salvaged.hasValidAsh ||
      salvagedStrictlyOlder ||
      (hadVerifiedState && !salvagedStrictlyNewer);
    const keepLocalSelected =
      !salvaged.hasValidSelectedTurret ||
      salvagedStrictlyOlder ||
      (hadVerifiedState && !salvagedStrictlyNewer);
    const nextAsh = keepLocalAsh
      ? localRef.ash
      : merged.ash < localRef.ash
        ? Math.max(
            merged.ash,
            Math.max(0, localRef.ash - computeNewMetaPurchaseCatalogCost(localRef, salvaged.data)),
          )
        : merged.ash;
    const nextTotalAshEarned = Math.max(merged.totalAshEarned, nextAsh);
    const nextSelectedTurretId =
      keepLocalSelected && merged.unlockedTurretIds.includes(localRef.selectedTurretId)
        ? localRef.selectedTurretId
        : merged.selectedTurretId;
    const preserveLocalOnboarding =
      !salvaged.hasExplicitOnboarding &&
      (hadVerifiedState ||
        salvagedStrictlyOlder ||
        isStrictlyStaleMetaSnapshot(DEFAULT_META_SAVE_BASELINE, localRef, {
          includeOnboarding: true,
          metaGatedCardsOnly: true,
        }));
    const nextOnboarding =
      preserveLocalOnboarding &&
      (localRef.onboarding.completed !== merged.onboarding.completed ||
        localRef.onboarding.aimed !== merged.onboarding.aimed ||
        localRef.onboarding.shiftedThrottle !== merged.onboarding.shiftedThrottle ||
        localRef.onboarding.pickedCard !== merged.onboarding.pickedCard)
        ? { ...localRef.onboarding }
        : merged.onboarding;
    if (
      nextAsh === merged.ash &&
      nextTotalAshEarned === merged.totalAshEarned &&
      nextSelectedTurretId === merged.selectedTurretId &&
      nextOnboarding === merged.onboarding
    ) {
      return merged;
    }
    return {
      ...merged,
      ash: nextAsh,
      totalAshEarned: nextTotalAshEarned,
      selectedTurretId: nextSelectedTurretId,
      onboarding: nextOnboarding,
    };
  }

  private mergeExternalSnapshot(
    recoveredFromBackup: boolean,
    externalData: MetaSaveData,
    localRef: MetaSaveData,
  ): MetaSaveData {
    const merged = mergeMonotonicMetaSave(externalData, localRef);
    if (recoveredFromBackup && isStrictlyStaleMetaSnapshot(externalData, localRef)) {
      return {
        ...merged,
        ash: localRef.ash,
        selectedTurretId: merged.unlockedTurretIds.includes(localRef.selectedTurretId)
          ? localRef.selectedTurretId
          : merged.selectedTurretId,
      };
    }
    return merged;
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
    this.pendingFuturePrimaryRestoreRaw = null;
    if (this.readError !== null) {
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
      this.loadStatus = 'ok';
      this.lastSyncedRaw = encoded;
      this.lastSyncedBackupRaw = backupRaw;
      this.lastSyncedState = cloneMetaSaveData(this.state);
      this.pendingMutations = [];
      this.pendingStorageHeal = false;
      this.pendingPrimaryHeal = false;
      this.pendingBackupMirrorRaw =
        !result.ok && result.primarySaved === true && result.backupSaved === false ? encoded : null;
      this.pendingFutureArchiveRaw = MetaProgressionStore.resolvePendingFutureArchiveRaw(
        this.pendingBackupMirrorRaw,
        backupRaw,
      );
    } else if (pendingOp !== undefined) {
      this.recordPendingMutation(pendingOp);
    }
    this.notify();
  }

  private notify(): void {
    if (this.listeners.size === 0) {
      return;
    }
    if (this.isNotifying) {
      this.notifyPending = true;
      return;
    }
    this.isNotifying = true;
    try {
      let guard = 0;
      do {
        this.notifyPending = false;
        guard += 1;
        const stateSnapshot = this.getState();
        const catalogSnapshot = this.getCatalogSnapshot();
        const snapshotListeners = Array.from(this.listeners);
        for (let i = 0; i < snapshotListeners.length; i += 1) {
          try {
            snapshotListeners[i]!(stateSnapshot, catalogSnapshot);
          } catch {
            // Isolate subscriber errors so remaining listeners and run_end cleanup never abort
          }
        }
      } while (this.notifyPending && guard < 16);
    } finally {
      this.isNotifying = false;
      this.notifyPending = false;
    }
  }
}
