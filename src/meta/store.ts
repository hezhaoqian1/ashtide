import { CARD_BY_ID } from '../data/cards.ts';
import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../data/types.ts';
import { turretDefToCreateSimOptions } from '../sim/turretAdapter.ts';
import type { RunSummary } from '../sim/types.ts';
import { IMPLEMENTED_UPGRADE_CARDS } from '../sim/upgrades.ts';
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
  loadMetaSave,
  migrateAndSanitizeMetaSave,
  saveMetaSave,
} from './storage.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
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

export class MetaProgressionStore {
  private readonly storage: StorageLike | null;
  private state: MetaSaveData;
  private loadStatus: MetaLoadStatus;
  private readError: string | null;
  private lastSaveResult: MetaSaveResult;
  private readonly listeners = new Set<MetaStoreListener>();

  public constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? getBrowserMetaStorage() : storage;
    const loaded = loadMetaSave(this.storage);
    this.state = loaded.data;
    this.loadStatus = loaded.status;
    this.readError = loaded.readError ?? null;
    if (loaded.readError !== undefined) {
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
  }

  public getState(): MetaSaveData {
    return cloneMetaSaveData(this.state);
  }

  public getLoadStatus(): MetaLoadStatus {
    return this.loadStatus;
  }

  public getLastSaveResult(): MetaSaveResult {
    return { ...this.lastSaveResult };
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
      const def = CARD_BY_ID[entry.id];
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
    if (!this.state.unlockedTurretIds.includes(turretId)) {
      return this.fail('not_unlocked');
    }
    if (this.state.selectedTurretId === turretId) {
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
    this.persistAndNotify();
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
    const unlockDef = META_TURRET_UNLOCK_BY_ID[turretId];
    if (this.state.unlockedTurretIds.includes(turretId)) {
      return this.fail('already_unlocked');
    }
    if (this.state.ash < unlockDef.cost) {
      return this.fail('insufficient_ash');
    }

    this.state = {
      ...this.state,
      ash: this.state.ash - unlockDef.cost,
      selectedTurretId: turretId,
      unlockedTurretIds: [...this.state.unlockedTurretIds, turretId],
    };
    this.persistAndNotify();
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
    if (this.state.unlockedCardIds.includes(cardId)) {
      return this.fail('already_unlocked');
    }
    if (this.state.ash < unlockDef.cost) {
      return this.fail('insufficient_ash');
    }

    const nextState: MetaSaveData = {
      ...this.state,
      ash: this.state.ash - unlockDef.cost,
      unlockedCardIds: [...this.state.unlockedCardIds, cardId],
    };
    this.state = migrateAndSanitizeMetaSave(nextState);
    this.persistAndNotify();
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
    const currentLevel = this.state.bonusLevels[bonusId];
    const nextCost = getMetaBonusNextCost(bonusId, currentLevel);
    if (nextCost === null) {
      return this.fail('max_level');
    }
    if (this.state.ash < nextCost) {
      return this.fail('insufficient_ash');
    }

    this.state = {
      ...this.state,
      ash: this.state.ash - nextCost,
      bonusLevels: {
        ...this.state.bonusLevels,
        [bonusId]: currentLevel + 1,
      },
    };
    this.persistAndNotify();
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
    this.persistAndNotify();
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
  ): RunAshSettlement {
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
    this.persistAndNotify();
    return settlement;
  }

  public buildSimOptions(
    allCards: readonly UpgradeCardDef[] = IMPLEMENTED_UPGRADE_CARDS,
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
    if (this.storage !== null) {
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
    this.loadStatus = 'fresh';
    this.lastSaveResult =
      this.storage === null
        ? { ok: false, error: 'no_storage', primarySaved: false, backupSaved: false }
        : { ok: true };
    if (overrides !== undefined) {
      const result = saveMetaSave(this.storage, this.state);
      this.lastSaveResult = result;
      if (result.ok || result.primarySaved === true) {
        this.loadStatus = 'ok';
      }
    }
    this.notify();
    return this.getState();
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

  private persistAndNotify(): void {
    if (this.readError !== null) {
      this.lastSaveResult = {
        ok: false,
        error: this.readError,
        primarySaved: false,
        backupSaved: false,
      };
      this.notify();
      return;
    }
    const result = saveMetaSave(this.storage, this.state);
    this.lastSaveResult = result;
    if (result.ok || result.primarySaved === true) {
      this.loadStatus = 'ok';
    }
    this.notify();
  }

  private notify(): void {
    if (this.listeners.size === 0) {
      return;
    }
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
  }
}
