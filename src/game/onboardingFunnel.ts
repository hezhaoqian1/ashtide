/**
 * Pure, deterministic session-layer funnel tracker for Ashtide's first-session
 * onboarding telemetry (R5-A).
 *
 * Session clock contract:
 * - Every `elapsedMs` passed to tracker methods or `FunnelRunEndInfo.elapsedMs`
 *   is a monotonic session-elapsed timestamp (ms) that never resets across
 *   `onNewRun()` and continues advancing through settlement and Armory screens.
 * - All recorded timestamps (`first*Ms`, `earlyTides[*].enteredMs/clearedMs`,
 *   `firstDefeatElapsedMs`) share this single session timeline so cross-run
 *   deltas such as `firstPurchaseAfterDefeatMs` remain directly comparable.
 *
 * Isolation guarantees:
 * - Zero engine, browser, DOM, or storage dependencies.
 * - Zero implicit clocks or randomness; callers pass explicit `elapsedMs`.
 * - Strictly zero object, array, or closure allocations across all `record*()`
 *   and `on*()` hot-path methods (fixed 3-slot early-tide storage + 3-bit danger
 *   cue mask). Only on-demand `getSnapshot()` materializes a detached readonly view.
 */

export type EarlyTideNumber = 1 | 2 | 3;
export type FunnelRunOutcome = 'victory' | 'defeat';
export type FirstDefeatCause = 'overheat_lockout' | 'spitter_chip' | 'boss' | 'swarm_breach';
export type ArmoryPurchaseKind = 'turret' | 'card' | 'bonus';

export const EARLY_DANGER_CUE_BIT_CINDER_DART = 1;
export const EARLY_DANGER_CUE_BIT_EMBER_SPITTER = 2;
export const EARLY_DANGER_CUE_BIT_FISSURE_HUSK = 4;

export interface OnboardingFunnelOptions {
  readonly isFreshProfile: boolean;
  readonly disabled?: boolean;
}

export interface EarlyTideFunnelRecord {
  readonly tide: EarlyTideNumber;
  readonly enteredMs: number | null;
  readonly clearedMs: number | null;
  readonly durationMs: number | null;
  readonly hullDamageTaken: number;
  readonly overheats: number;
}

export interface FunnelRunEndInfo {
  readonly outcome: FunnelRunOutcome;
  readonly finalTide: number;
  /**
   * Monotonic session-elapsed timestamp (ms) at run end — never resets across
   * `onNewRun()` and continues advancing through settlement and Armory screens.
   */
  readonly elapsedMs: number;
  readonly overheatedAtDeath: boolean;
  readonly killedBySpitter?: boolean;
  readonly isBossTide?: boolean;
  readonly ashEarned: number;
  readonly firstDefeatSupplyAsh?: number;
}

export interface OnboardingFunnelSnapshot {
  readonly enabled: boolean;
  readonly isFreshProfile: boolean;
  readonly runIndex: number;

  // Opening & core interaction milestones (session-level, first-locked, monotonic session elapsed ms)
  readonly firstAimMoveMs: number | null;
  readonly firstHitMs: number | null;
  readonly firstKillMs: number | null;
  readonly firstThrottleShiftMs: number | null;
  readonly firstDownshiftMs: number | null;
  readonly firstOverheatMs: number | null;
  readonly overheatCount: number;

  // R1-B thermal rescue loop
  readonly thermalRescueShownCount: number;
  readonly thermalRescueResolvedCount: number;
  readonly firstThermalRescueShownMs: number | null;
  readonly firstThermalRescueResolvedMs: number | null;

  // Current-run pacing & counters (reset on onNewRun())
  readonly currentRunHighestTide: number;
  readonly currentRunOverheatCount: number;
  readonly currentRunThermalRescueShownCount: number;
  readonly currentRunThermalRescueResolvedCount: number;
  readonly currentRunOutcome: FunnelRunOutcome | null;
  readonly earlyTides: readonly [
    EarlyTideFunnelRecord,
    EarlyTideFunnelRecord,
    EarlyTideFunnelRecord,
  ];

  // R2-A first rule-card draft funnel
  readonly firstDraftOfferedMs: number | null;
  readonly firstDraftPickedMs: number | null;
  readonly firstDraftDecisionMs: number | null;
  readonly firstDraftPickedCardId: string | null;
  readonly firstDraftCardCount: number;

  // R3-A early-tide danger micro-cues
  readonly earlyDangerCuesShownCount: number;
  readonly earlyDangerCuesUniqueCount: number;
  readonly earlyDangerCuesMask: number;
  readonly firstEarlyDangerCueMs: number | null;

  // R4-A first defeat & Armory conversion funnel
  readonly firstDefeatTide: number | null;
  /**
   * Monotonic session-elapsed timestamp (ms) of the first defeat on the shared
   * session timeline (never resets across `onNewRun()` and continues advancing
   * through settlement and Armory screens).
   */
  readonly firstDefeatElapsedMs: number | null;
  readonly firstDefeatOverheated: boolean;
  readonly firstDefeatCause: FirstDefeatCause | null;
  readonly firstDefeatAshEarned: number | null;
  readonly firstDefeatSupplyGranted: boolean;
  readonly firstArmoryOpenMs: number | null;
  readonly firstPurchaseMs: number | null;
  readonly firstPurchaseItemKind: ArmoryPurchaseKind | null;
  readonly firstPurchaseItemId: string | null;
  readonly firstPurchaseCost: number | null;
  readonly firstPurchaseAfterDefeatMs: number | null;
}

interface MutableEarlyTideSlot {
  readonly tide: EarlyTideNumber;
  enteredMs: number | null;
  clearedMs: number | null;
  durationMs: number | null;
  hullDamageTaken: number;
  overheats: number;
}

function sanitizeNonNegNumber(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

function sanitizeNonNegInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function sanitizeTideNumber(value: number): number {
  if (!Number.isFinite(value) || value < 1) {
    return 0;
  }
  return Math.trunc(value);
}

function countValidCardIds(cardIds: readonly string[]): number {
  if (!Array.isArray(cardIds)) {
    return 0;
  }
  let count = 0;
  for (let i = 0; i < cardIds.length; i += 1) {
    const id = cardIds[i];
    if (typeof id === 'string' && id.trim().length > 0) {
      count += 1;
    }
  }
  return count;
}

function resolveEarlyDangerCueBit(ashlingId: string): number {
  switch (ashlingId) {
    case 'cinder-dart':
      return EARLY_DANGER_CUE_BIT_CINDER_DART;
    case 'ember-spitter':
      return EARLY_DANGER_CUE_BIT_EMBER_SPITTER;
    case 'fissure-husk':
      return EARLY_DANGER_CUE_BIT_FISSURE_HUSK;
    default:
      return 0;
  }
}

function classifyFirstDefeatCause(info: FunnelRunEndInfo): FirstDefeatCause {
  if (info.overheatedAtDeath === true) {
    return 'overheat_lockout';
  }
  if (info.isBossTide === true) {
    return 'boss';
  }
  if (info.killedBySpitter === true) {
    return 'spitter_chip';
  }
  return 'swarm_breach';
}

function isArmoryPurchaseKind(kind: unknown): kind is ArmoryPurchaseKind {
  return kind === 'turret' || kind === 'card' || kind === 'bonus';
}

function createEarlyTideSlot(tide: EarlyTideNumber): MutableEarlyTideSlot {
  return {
    tide,
    enteredMs: null,
    clearedMs: null,
    durationMs: null,
    hullDamageTaken: 0,
    overheats: 0,
  };
}

function resetEarlyTideSlot(slot: MutableEarlyTideSlot): void {
  slot.enteredMs = null;
  slot.clearedMs = null;
  slot.durationMs = null;
  slot.hullDamageTaken = 0;
  slot.overheats = 0;
}

export class OnboardingFunnelTracker {
  private readonly enabled: boolean;
  private readonly isFreshProfile: boolean;
  private runIndex = 1;

  // Session-level first-occurrence milestones
  private firstAimMoveMs: number | null = null;
  private firstHitMs: number | null = null;
  private firstKillMs: number | null = null;
  private firstThrottleShiftMs: number | null = null;
  private firstDownshiftMs: number | null = null;
  private firstOverheatMs: number | null = null;
  private overheatCount = 0;

  // R1-B thermal rescue loop
  private thermalRescueShownCount = 0;
  private thermalRescueResolvedCount = 0;
  private firstThermalRescueShownMs: number | null = null;
  private firstThermalRescueResolvedMs: number | null = null;

  // Current-run state & pre-allocated T1-T3 slots
  private currentRunHighestTide = 0;
  private currentRunOverheatCount = 0;
  private currentRunThermalRescueShownCount = 0;
  private currentRunThermalRescueResolvedCount = 0;
  private currentRunOutcome: FunnelRunOutcome | null = null;
  private readonly earlyTideSlots: readonly [
    MutableEarlyTideSlot,
    MutableEarlyTideSlot,
    MutableEarlyTideSlot,
  ];

  // R2-A first rule-card draft funnel
  private activeDraftOfferedMs: number | null = null;
  private activeDraftTide: number | null = null;
  private firstDraftOfferedMs: number | null = null;
  private firstDraftPickedMs: number | null = null;
  private firstDraftDecisionMs: number | null = null;
  private firstDraftPickedCardId: string | null = null;
  private firstDraftCardCount = 0;

  // R3-A early-tide danger micro-cues
  private earlyDangerCuesShownCount = 0;
  private earlyDangerCuesUniqueCount = 0;
  private earlyDangerCuesMask = 0;
  private firstEarlyDangerCueMs: number | null = null;

  // R4-A first defeat & Armory conversion funnel
  private firstDefeatTide: number | null = null;
  private firstDefeatElapsedMs: number | null = null;
  private firstDefeatOverheated = false;
  private firstDefeatCause: FirstDefeatCause | null = null;
  private firstDefeatAshEarned: number | null = null;
  private firstDefeatSupplyGranted = false;
  private firstArmoryOpenMs: number | null = null;
  private firstPurchaseMs: number | null = null;
  private firstPurchaseItemKind: ArmoryPurchaseKind | null = null;
  private firstPurchaseItemId: string | null = null;
  private firstPurchaseCost: number | null = null;
  private firstPurchaseAfterDefeatMs: number | null = null;

  constructor(options: OnboardingFunnelOptions) {
    this.enabled = options.disabled !== true;
    this.isFreshProfile = options.isFreshProfile === true;
    this.earlyTideSlots = [
      createEarlyTideSlot(1),
      createEarlyTideSlot(2),
      createEarlyTideSlot(3),
    ];
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Starts a new run within the same session: increments `runIndex` and resets
   * per-run T1-T3 pacing slots, current-run counters, `currentRunOutcome`, and
   * any pending `activeDraftOfferedMs`, while preserving all session-level
   * first-occurrence milestones (aim, draft, defeat, Armory purchase, etc.).
   *
   * Session clock contract: `onNewRun()` does NOT reset the session clock;
   * callers keep passing monotonic session-elapsed `elapsedMs` that continues
   * advancing through settlement and Armory screens.
   */
  onNewRun(): void {
    if (!this.enabled) {
      return;
    }
    this.runIndex += 1;
    this.currentRunHighestTide = 0;
    this.currentRunOverheatCount = 0;
    this.currentRunThermalRescueShownCount = 0;
    this.currentRunThermalRescueResolvedCount = 0;
    this.currentRunOutcome = null;
    this.activeDraftOfferedMs = null;
    this.activeDraftTide = null;
    resetEarlyTideSlot(this.earlyTideSlots[0]);
    resetEarlyTideSlot(this.earlyTideSlots[1]);
    resetEarlyTideSlot(this.earlyTideSlots[2]);
  }

  /**
   * Locks `firstAimMoveMs` on first aim movement.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordAimMove(elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null || this.firstAimMoveMs !== null) {
      return;
    }
    this.firstAimMoveMs = sanitizeNonNegNumber(elapsedMs);
  }

  /**
   * Locks `firstHitMs` on first projectile hit.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordHit(elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null || this.firstHitMs !== null) {
      return;
    }
    this.firstHitMs = sanitizeNonNegNumber(elapsedMs);
  }

  /**
   * Locks `firstKillMs` on first ashling elimination.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordKill(elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null || this.firstKillMs !== null) {
      return;
    }
    this.firstKillMs = sanitizeNonNegNumber(elapsedMs);
  }

  /**
   * Records a throttle gear change, locking `firstThrottleShiftMs` and (when
   * `isDownshift` is true) `firstDownshiftMs`.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordThrottleShift(elapsedMs: number, isDownshift = false): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    if (this.firstThrottleShiftMs === null) {
      this.firstThrottleShiftMs = sanitizeNonNegNumber(elapsedMs);
    }
    if (isDownshift === true && this.firstDownshiftMs === null) {
      this.firstDownshiftMs = sanitizeNonNegNumber(elapsedMs);
    }
  }

  /**
   * Records a throttle downshift (convenience alias for `recordThrottleShift(elapsedMs, true)`).
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordDownshift(elapsedMs: number): void {
    this.recordThrottleShift(elapsedMs, true);
  }

  /**
   * Records an overheat lockout event and increments session & current-run counters.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordOverheat(elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    if (this.firstOverheatMs === null) {
      this.firstOverheatMs = sanitizeNonNegNumber(elapsedMs);
    }
    this.overheatCount += 1;
    this.currentRunOverheatCount += 1;
  }

  /**
   * Records display of an R1-B thermal rescue prompt.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordThermalRescueShown(elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    if (this.firstThermalRescueShownMs === null) {
      this.firstThermalRescueShownMs = sanitizeNonNegNumber(elapsedMs);
    }
    this.thermalRescueShownCount += 1;
    this.currentRunThermalRescueShownCount += 1;
  }

  /**
   * Records resolution of an R1-B thermal rescue prompt.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  recordThermalRescueResolved(elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    if (this.currentRunThermalRescueResolvedCount >= this.currentRunThermalRescueShownCount) {
      return;
    }
    if (this.firstThermalRescueResolvedMs === null) {
      this.firstThermalRescueResolvedMs = sanitizeNonNegNumber(elapsedMs);
    }
    this.thermalRescueResolvedCount += 1;
    this.currentRunThermalRescueResolvedCount += 1;
  }

  /**
   * Records entry into `tide` for the current run and populates T1-T3 slot entry timing.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onTideStart(tide: number, elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    const safeTide = sanitizeTideNumber(tide);
    if (safeTide <= 0) {
      return;
    }
    this.activeDraftOfferedMs = null;
    this.activeDraftTide = null;
    if (safeTide > this.currentRunHighestTide) {
      this.currentRunHighestTide = safeTide;
    }
    if (safeTide > 3) {
      return;
    }
    const slot = this.earlyTideSlots[safeTide - 1];
    if (slot !== undefined && slot.enteredMs === null && slot.clearedMs === null) {
      slot.enteredMs = sanitizeNonNegNumber(elapsedMs);
    }
  }

  /**
   * Records completion of `tide` for the current run and populates T1-T3 pacing stats.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onTideClear(
    tide: number,
    elapsedMs: number,
    hullDamageTaken: number,
    overheatsInTide: number,
  ): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    const safeTide = sanitizeTideNumber(tide);
    if (safeTide <= 0) {
      return;
    }
    if (safeTide > this.currentRunHighestTide) {
      this.currentRunHighestTide = safeTide;
    }
    if (safeTide > 3) {
      return;
    }
    const slot = this.earlyTideSlots[safeTide - 1];
    if (slot === undefined || slot.clearedMs !== null) {
      return;
    }
    const safeMs = sanitizeNonNegNumber(elapsedMs);
    slot.clearedMs = safeMs;
    slot.durationMs = slot.enteredMs !== null ? Math.max(0, safeMs - slot.enteredMs) : null;
    slot.hullDamageTaken = sanitizeNonNegNumber(hullDamageTaken);
    slot.overheats = sanitizeNonNegInt(overheatsInTide);
  }

  /**
   * Records an R2-A rule-card draft offer. Tracks the active offer timestamp for
   * same-run pick latency and locks `firstDraftOfferedMs` / `firstDraftCardCount`
   * only when no prior draft offer or orphan pick has been recorded.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onRuleCardDraftOffered(tide: number, elapsedMs: number, cardIds: readonly string[]): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    const safeTide = sanitizeTideNumber(tide);
    if (safeTide <= 0) {
      return;
    }
    if (safeTide > this.currentRunHighestTide) {
      this.currentRunHighestTide = safeTide;
    }
    const safeMs = sanitizeNonNegNumber(elapsedMs);
    if (this.activeDraftOfferedMs === null || this.activeDraftTide !== safeTide) {
      this.activeDraftOfferedMs = safeMs;
      this.activeDraftTide = safeTide;
    }
    if (this.firstDraftOfferedMs !== null || this.firstDraftPickedMs !== null) {
      return;
    }
    this.firstDraftOfferedMs = safeMs;
    this.firstDraftCardCount = countValidCardIds(cardIds);
  }

  /**
   * Records an R2-A rule-card pick, clearing `activeDraftOfferedMs` and pairing
   * the first pick's decision latency against the active same-run offer only.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onRuleCardPicked(tide: number, elapsedMs: number, cardId: string): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    const safeTide = sanitizeTideNumber(tide);
    if (safeTide <= 0) {
      return;
    }
    if (safeTide > this.currentRunHighestTide) {
      this.currentRunHighestTide = safeTide;
    }
    const offeredMs = this.activeDraftOfferedMs;
    const offeredTide = this.activeDraftTide;
    this.activeDraftOfferedMs = null;
    this.activeDraftTide = null;
    if (this.firstDraftPickedMs !== null) {
      return;
    }
    const safeMs = sanitizeNonNegNumber(elapsedMs);
    this.firstDraftPickedMs = safeMs;
    this.firstDraftDecisionMs =
      offeredMs !== null && offeredTide === safeTide ? Math.max(0, safeMs - offeredMs) : null;
    const trimmedId = typeof cardId === 'string' ? cardId.trim() : '';
    this.firstDraftPickedCardId = trimmedId.length > 0 ? trimmedId : null;
  }

  /**
   * Records an R3-A early-tide danger micro-cue for recognized early-threat ashlings.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onEarlyDangerCueShown(ashlingId: string, tide: number, elapsedMs: number): void {
    if (!this.enabled || this.currentRunOutcome !== null) {
      return;
    }
    const bit = resolveEarlyDangerCueBit(ashlingId);
    if (bit === 0) {
      return;
    }
    const safeTide = sanitizeTideNumber(tide);
    if (safeTide > this.currentRunHighestTide) {
      this.currentRunHighestTide = safeTide;
    }
    if (this.firstEarlyDangerCueMs === null) {
      this.firstEarlyDangerCueMs = sanitizeNonNegNumber(elapsedMs);
    }
    this.earlyDangerCuesShownCount += 1;
    if ((this.earlyDangerCuesMask & bit) === 0) {
      this.earlyDangerCuesMask |= bit;
      this.earlyDangerCuesUniqueCount += 1;
    }
  }

  /**
   * Records the terminal outcome of the current run (idempotent within a run
   * once a valid `'victory'` or `'defeat'` outcome has been recorded) and locks
   * session-level first-defeat telemetry on the first defeat.
   *
   * `info.elapsedMs` must follow the monotonic session-elapsed clock contract
   * (never resets across `onNewRun()`, continues advancing through settlement
   * and Armory screens), and `firstDefeatElapsedMs` stores that session-timeline
   * moment.
   */
  onRunEnd(info: FunnelRunEndInfo): void {
    if (!this.enabled || !info) {
      return;
    }
    if (info.outcome !== 'victory' && info.outcome !== 'defeat') {
      return;
    }
    if (this.currentRunOutcome !== null) {
      return;
    }
    const safeTide = sanitizeTideNumber(info.finalTide);
    if (safeTide > this.currentRunHighestTide) {
      this.currentRunHighestTide = safeTide;
    }
    this.currentRunOutcome = info.outcome;

    if (info.outcome !== 'defeat' || this.firstDefeatElapsedMs !== null) {
      return;
    }
    this.firstDefeatTide = safeTide;
    this.firstDefeatElapsedMs = sanitizeNonNegNumber(info.elapsedMs);
    this.firstDefeatOverheated = info.overheatedAtDeath === true;
    this.firstDefeatCause = classifyFirstDefeatCause(info);
    this.firstDefeatAshEarned = sanitizeNonNegInt(info.ashEarned);
    const supplyAsh =
      info.firstDefeatSupplyAsh !== undefined
        ? sanitizeNonNegInt(info.firstDefeatSupplyAsh)
        : 0;
    this.firstDefeatSupplyGranted = supplyAsh > 0;
  }

  /**
   * Reconciles first-defeat supply telemetry when cross-tab meta sync strips an
   * optimistically recorded `firstDefeatSupplyAsh` payout. Idempotent once
   * `firstDefeatSupplyGranted` is false.
   */
  reconcileStrippedFirstDefeatSupply(strippedSupplyAsh: number): void {
    if (!this.enabled || this.firstDefeatElapsedMs === null || !this.firstDefeatSupplyGranted) {
      return;
    }
    const stripped = sanitizeNonNegInt(strippedSupplyAsh);
    if (stripped <= 0) {
      return;
    }
    this.firstDefeatSupplyGranted = false;
    if (this.firstDefeatAshEarned !== null) {
      this.firstDefeatAshEarned = Math.max(0, this.firstDefeatAshEarned - stripped);
    }
  }

  /**
   * Locks `firstArmoryOpenMs` the first time the Armory screen opens in this session.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onArmoryOpened(elapsedMs: number): void {
    if (!this.enabled || this.firstArmoryOpenMs !== null) {
      return;
    }
    this.firstArmoryOpenMs = sanitizeNonNegNumber(elapsedMs);
  }

  /**
   * Locks session-level first Armory purchase telemetry when `itemKind` is valid;
   * invalid `itemKind` calls are ignored so they cannot consume the first-purchase lock.
   * @param elapsedMs Monotonic session-elapsed ms (never resets on `onNewRun()`, advances across settlement and Armory screens).
   */
  onArmoryPurchase(
    elapsedMs: number,
    itemKind: ArmoryPurchaseKind,
    itemId: string,
    cost: number,
  ): void {
    if (!this.enabled || this.firstPurchaseMs !== null) {
      return;
    }
    if (!isArmoryPurchaseKind(itemKind)) {
      return;
    }
    const safeMs = sanitizeNonNegNumber(elapsedMs);
    this.firstPurchaseMs = safeMs;
    this.firstPurchaseItemKind = itemKind;
    const trimmedId = typeof itemId === 'string' ? itemId.trim() : '';
    this.firstPurchaseItemId = trimmedId.length > 0 ? trimmedId : null;
    this.firstPurchaseCost = sanitizeNonNegInt(cost);
    this.firstPurchaseAfterDefeatMs =
      this.firstDefeatElapsedMs !== null ? Math.max(0, safeMs - this.firstDefeatElapsedMs) : null;
  }

  getSnapshot(): OnboardingFunnelSnapshot {
    const s0 = this.earlyTideSlots[0];
    const s1 = this.earlyTideSlots[1];
    const s2 = this.earlyTideSlots[2];

    return {
      enabled: this.enabled,
      isFreshProfile: this.isFreshProfile,
      runIndex: this.runIndex,

      firstAimMoveMs: this.firstAimMoveMs,
      firstHitMs: this.firstHitMs,
      firstKillMs: this.firstKillMs,
      firstThrottleShiftMs: this.firstThrottleShiftMs,
      firstDownshiftMs: this.firstDownshiftMs,
      firstOverheatMs: this.firstOverheatMs,
      overheatCount: this.overheatCount,

      thermalRescueShownCount: this.thermalRescueShownCount,
      thermalRescueResolvedCount: this.thermalRescueResolvedCount,
      firstThermalRescueShownMs: this.firstThermalRescueShownMs,
      firstThermalRescueResolvedMs: this.firstThermalRescueResolvedMs,

      currentRunHighestTide: this.currentRunHighestTide,
      currentRunOverheatCount: this.currentRunOverheatCount,
      currentRunThermalRescueShownCount: this.currentRunThermalRescueShownCount,
      currentRunThermalRescueResolvedCount: this.currentRunThermalRescueResolvedCount,
      currentRunOutcome: this.currentRunOutcome,
      earlyTides: [
        {
          tide: 1,
          enteredMs: s0.enteredMs,
          clearedMs: s0.clearedMs,
          durationMs: s0.durationMs,
          hullDamageTaken: s0.hullDamageTaken,
          overheats: s0.overheats,
        },
        {
          tide: 2,
          enteredMs: s1.enteredMs,
          clearedMs: s1.clearedMs,
          durationMs: s1.durationMs,
          hullDamageTaken: s1.hullDamageTaken,
          overheats: s1.overheats,
        },
        {
          tide: 3,
          enteredMs: s2.enteredMs,
          clearedMs: s2.clearedMs,
          durationMs: s2.durationMs,
          hullDamageTaken: s2.hullDamageTaken,
          overheats: s2.overheats,
        },
      ],

      firstDraftOfferedMs: this.firstDraftOfferedMs,
      firstDraftPickedMs: this.firstDraftPickedMs,
      firstDraftDecisionMs: this.firstDraftDecisionMs,
      firstDraftPickedCardId: this.firstDraftPickedCardId,
      firstDraftCardCount: this.firstDraftCardCount,

      earlyDangerCuesShownCount: this.earlyDangerCuesShownCount,
      earlyDangerCuesUniqueCount: this.earlyDangerCuesUniqueCount,
      earlyDangerCuesMask: this.earlyDangerCuesMask,
      firstEarlyDangerCueMs: this.firstEarlyDangerCueMs,

      firstDefeatTide: this.firstDefeatTide,
      firstDefeatElapsedMs: this.firstDefeatElapsedMs,
      firstDefeatOverheated: this.firstDefeatOverheated,
      firstDefeatCause: this.firstDefeatCause,
      firstDefeatAshEarned: this.firstDefeatAshEarned,
      firstDefeatSupplyGranted: this.firstDefeatSupplyGranted,
      firstArmoryOpenMs: this.firstArmoryOpenMs,
      firstPurchaseMs: this.firstPurchaseMs,
      firstPurchaseItemKind: this.firstPurchaseItemKind,
      firstPurchaseItemId: this.firstPurchaseItemId,
      firstPurchaseCost: this.firstPurchaseCost,
      firstPurchaseAfterDefeatMs: this.firstPurchaseAfterDefeatMs,
    };
  }
}
