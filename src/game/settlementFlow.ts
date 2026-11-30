import type { MetaUnlockMilestones, RunAshSettlement } from '../meta/types.ts';

/** Default duration (ms) for end-of-run numeric rolling animation. */
export const SETTLEMENT_ROLL_DURATION_MS = 900;

export type SettlementOutcome = 'victory' | 'defeat';

/**
 * Pure rolling-counter snapshot computed from run settlement + elapsed time.
 * Framework-free so `tide-juice` can reskin or replace the Settlement screen
 * without duplicating roll curves, clamping, or economy math.
 */
export interface RunSettlementRollDisplay {
  /** Monotonic normalized linear progress in [0, 1]. */
  readonly linearProgress: number;
  /** Monotonic quadratic ease-out progress in [0, 1]. */
  readonly easedProgress: number;
  /** True once elapsedMs >= durationMs and all counters match exact targets. */
  readonly complete: boolean;
  /** Current displayed tide reached (rolls 0 -> targetTideReached). */
  readonly tideReached: number;
  /** Current displayed kill count (rolls 0 -> targetKills). */
  readonly kills: number;
  /** Current displayed Ash earned this run (rolls 0 -> targetAshEarned). */
  readonly ashEarned: number;
  /** Current displayed total Ash balance (rolls previousAshBalance -> targetAshBalance). */
  readonly ashBalance: number;
  /** Final exact targets. */
  readonly targetTideReached: number;
  readonly targetKills: number;
  readonly targetAshEarned: number;
  readonly previousAshBalance: number;
  readonly targetAshBalance: number;
}

/**
 * Complete read-only presentation contract for the end-of-run Settlement screen.
 * Exposed by `AshtideScene.getRunSettlementViewState()` for `tide-juice` reskinning.
 */
export interface RunSettlementViewState {
  /** True while the Settlement screen is actively shown (end phase & Armory closed). */
  readonly active: boolean;
  readonly isStressMode: boolean;
  readonly outcome: SettlementOutcome;
  readonly elapsedMs: number;
  readonly durationMs: number;
  readonly runDurationMs: number;
  readonly scrap: number;
  readonly score: number;
  readonly settlement: RunAshSettlement | null;
  readonly roll: RunSettlementRollDisplay;
  readonly titleText: string;
  readonly primaryCtaLabel: string;
  readonly secondaryHintText: string;
  readonly ashBreakdownText: string;
  readonly newBestBadgeText: string;
  readonly hasAffordableUnlock: boolean;
  readonly unlockTeaserText: string;
  readonly unlockProgressRatio: number;
}

export interface BuildRunSettlementViewInput {
  readonly active: boolean;
  readonly isStressMode: boolean;
  readonly outcome: SettlementOutcome;
  readonly tideReached: number;
  readonly kills: number;
  readonly scrap: number;
  readonly score: number;
  readonly runDurationMs: number;
  readonly settlement: RunAshSettlement | null;
  readonly milestones?: MetaUnlockMilestones | null;
  readonly fallbackAshBalance?: number;
  readonly elapsedMs: number;
  readonly durationMs?: number;
}

function sanitizeNonNegInt(value: number, fallback = 0): number {
  if (!Number.isFinite(value)) {
    return Math.max(0, Math.round(Number.isFinite(fallback) ? fallback : 0));
  }
  return Math.max(0, Math.round(value));
}

function clampRatio01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

/**
 * Formats a concise, deterministic Ash settlement breakdown line for the Settlement overlay.
 * Returns `''` when `settlement` is `null`.
 */
export function formatAshBreakdownText(settlement: RunAshSettlement | null): string {
  if (settlement === null || settlement === undefined) {
    return '';
  }
  const tideAsh = sanitizeNonNegInt(settlement.tideAsh);
  const killAsh = sanitizeNonNegInt(settlement.killAsh);
  const victoryBonusAsh = sanitizeNonNegInt(settlement.victoryBonusAsh);
  const salvageLevel = sanitizeNonNegInt(settlement.salvageLevel);

  const parts: string[] = [`潮次 +${tideAsh}`, `击杀 +${killAsh}`];
  if (victoryBonusAsh > 0) {
    parts.push(`通关 +${victoryBonusAsh}`);
  }
  if (salvageLevel > 0) {
    const rawMultiplier =
      Number.isFinite(settlement.salvageMultiplier) && settlement.salvageMultiplier > 0
        ? settlement.salvageMultiplier
        : 1 + salvageLevel * 0.1;
    const multiplierText = Number(rawMultiplier.toFixed(2)).toString();
    parts.push(`收集器 ×${multiplierText}`);
  }
  return parts.join(' · ');
}

function interpolateCounter(start: number, target: number, easedProgress: number, complete: boolean): number {
  if (complete || start === target) {
    return target;
  }
  const delta = target - start;
  const raw = start + delta * easedProgress;
  return delta >= 0 ? Math.min(target, Math.floor(raw)) : Math.max(target, Math.ceil(raw));
}

/**
 * Computes deterministic, monotonic rolling-counter values for the Settlement overlay.
 *
 * - `t = 0ms`: starts at `0` for tide/kills/ashEarned and `previousAsh` for ashBalance.
 * - `0 < t < durationMs`: quadratic ease-out (`1 - (1 - p)^2`) with floor stepping so
 *   counters stay strictly monotonic and visibly mid-roll without premature snap or overshoot.
 * - `t >= durationMs`: `complete = true` and every counter equals its exact final target.
 */
export function computeSettlementRollDisplay(
  settlement: RunAshSettlement | null,
  tideReached: number,
  kills: number,
  elapsedMs: number,
  durationMs: number = SETTLEMENT_ROLL_DURATION_MS,
): RunSettlementRollDisplay {
  const targetTideReached = sanitizeNonNegInt(tideReached, settlement?.finalTide ?? 0);
  const targetKills = sanitizeNonNegInt(kills, settlement?.kills ?? 0);
  const targetAshEarned = settlement ? sanitizeNonNegInt(settlement.totalAshEarned) : 0;
  const previousAshBalance = settlement ? sanitizeNonNegInt(settlement.previousAsh) : 0;
  const targetAshBalance = settlement ? sanitizeNonNegInt(settlement.newAshBalance) : 0;

  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : SETTLEMENT_ROLL_DURATION_MS;
  const safeElapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;

  const linearProgress =
    safeDuration <= 0 ? 1 : Math.min(1, safeElapsed / safeDuration);
  const complete = safeDuration <= 0 || safeElapsed >= safeDuration;
  const inv = 1 - linearProgress;
  const easedProgress = complete ? 1 : 1 - inv * inv;

  return {
    linearProgress,
    easedProgress,
    complete,
    tideReached: interpolateCounter(0, targetTideReached, easedProgress, complete),
    kills: interpolateCounter(0, targetKills, easedProgress, complete),
    ashEarned: interpolateCounter(0, targetAshEarned, easedProgress, complete),
    ashBalance: interpolateCounter(previousAshBalance, targetAshBalance, easedProgress, complete),
    targetTideReached,
    targetKills,
    targetAshEarned,
    previousAshBalance,
    targetAshBalance,
  };
}

/**
 * Builds the canonical `RunSettlementViewState` snapshot used by `AshtideScene`
 * and exposed for downstream visual reskinning (`tide-juice`).
 */
export function buildRunSettlementViewState(
  input: BuildRunSettlementViewInput,
): RunSettlementViewState {
  const durationMs =
    input.durationMs !== undefined && Number.isFinite(input.durationMs)
      ? Math.max(0, input.durationMs)
      : SETTLEMENT_ROLL_DURATION_MS;
  const elapsedMs = Number.isFinite(input.elapsedMs)
    ? Math.min(durationMs, Math.max(0, input.elapsedMs))
    : 0;
  const rawRoll = computeSettlementRollDisplay(
    input.settlement,
    input.tideReached,
    input.kills,
    elapsedMs,
    durationMs,
  );
  const fallbackBal = sanitizeNonNegInt(input.fallbackAshBalance ?? 0);
  const roll: RunSettlementRollDisplay =
    input.settlement === null && !input.isStressMode && fallbackBal > 0
      ? {
          ...rawRoll,
          ashBalance: fallbackBal,
          previousAshBalance: fallbackBal,
          targetAshBalance: fallbackBal,
        }
      : rawRoll;

  const ashBreakdownText = input.isStressMode
    ? ''
    : formatAshBreakdownText(input.settlement);
  const newBestBadgeText =
    !input.isStressMode && input.settlement?.isNewBestTide === true ? '新纪录！' : '';

  const milestones = input.isStressMode ? null : (input.milestones ?? null);
  const affordableCount = milestones ? sanitizeNonNegInt(milestones.affordableCount) : 0;
  const hasAffordableUnlock = milestones !== null && affordableCount > 0;

  let unlockTeaserText = '';
  let unlockProgressRatio = 0;
  if (milestones !== null) {
    if (hasAffordableUnlock) {
      let firstTurretName = '';
      const turretNames = milestones.affordableTurretNames;
      if (Array.isArray(turretNames)) {
        for (let i = 0; i < turretNames.length; i += 1) {
          const candidate = turretNames[i];
          if (typeof candidate === 'string' && candidate.trim().length > 0) {
            firstTurretName = candidate.trim();
            break;
          }
        }
      }

      if (firstTurretName.length > 0) {
        unlockTeaserText =
          affordableCount > 1
            ? `可解锁新炮「${firstTurretName}」等 ${affordableCount} 项`
            : `可解锁新炮「${firstTurretName}」`;
      } else {
        unlockTeaserText = `军械库有 ${affordableCount} 项新武装可解锁！`;
      }
      unlockProgressRatio = 1;
    } else if (milestones.nextCheapestUnlock !== null) {
      const missingAsh = sanitizeNonNegInt(milestones.nextCheapestUnlock.missingAsh);
      unlockTeaserText = `距「${milestones.nextCheapestUnlock.name}」还差 ${missingAsh} 灰烬`;
      unlockProgressRatio = clampRatio01(milestones.nextCheapestUnlock.progressRatio);
    } else {
      unlockTeaserText = '军械库全部武装已满级';
      unlockProgressRatio = 1;
    }
  }

  return {
    active: input.active,
    isStressMode: input.isStressMode,
    outcome: input.outcome,
    elapsedMs,
    durationMs,
    runDurationMs: Number.isFinite(input.runDurationMs) ? Math.max(0, input.runDurationMs) : 0,
    scrap: sanitizeNonNegInt(input.scrap),
    score: sanitizeNonNegInt(input.score),
    settlement: input.settlement,
    roll,
    titleText: input.outcome === 'victory' ? '二十潮全清' : '防线失守',
    primaryCtaLabel: input.isStressMode ? '立即重开' : '前往军械库',
    secondaryHintText: input.isStressMode
      ? '点击画布或按 R 立即重开'
      : '点击 / Enter / Space 进军械库 · [H] 军械库 · [R] 重开',
    ashBreakdownText,
    newBestBadgeText,
    hasAffordableUnlock,
    unlockTeaserText,
    unlockProgressRatio,
  };
}
