import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TurretId } from '../data/types.ts';
import type { MetaUnlockMilestones, RunAshSettlement } from '../meta/types.ts';

/** Default duration (ms) for end-of-run numeric rolling animation. */
export const SETTLEMENT_ROLL_DURATION_MS = 900;

/**
 * Compact T20 Climax Victory headline (4 CJK chars, ~142px at 34px bold + 6px stroke),
 * centered at x=270 so its right edge (~341px) clears `SETTLEMENT_NEW_BEST_BADGE` (x=374) by >= 30px.
 */
export const CLIMAX_VICTORY_TITLE_TEXT = '终烬崩落';

/** Full dramatic subtitle displayed beneath the T20 Climax Victory headline inside the 412px panel width. */
export const CLIMAX_VICTORY_SUBTITLE_TEXT = '三律灰冠已覆灭 · 二十潮全清';

/** Maximum logical width (px) for an Armory card tile subtext line at 11px CJK sizing. */
export const ARMORY_CARD_TILE_MAX_WIDTH_PX = 214;

/** Maximum logical width (px) for a single-line Armory post-purchase notice at 12px CJK sizing. */
export const ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX = 448;

/**
 * Concise, full-meaning Chinese effect tags for the 4 canonical unlockable Armory rule cards
 * (`META_CARD_UNLOCKS` where `!starter`), avoiding mid-sentence truncation on 390x844 portrait screens.
 */
export const ARMORY_CARD_CONCISE_TAGS: Readonly<Record<string, string>> = Object.freeze({
  'chassis-cold-bore-chamber': '冷枪首弹增伤',
  'survival-recoil-bulwark': '停火缓慢修墙',
  'ballistics-shrapnel-deathburst': '击杀溅射爆炸',
  'tide-glass-bounty': '脆皮高回报',
});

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
  /** True only when T20 climax victory flag is enabled on a valid non-stress victory settlement. */
  readonly isClimaxVictory: boolean;
  readonly titleText: string;
  /** Dramatic climax tagline when `isClimaxVictory` is true; `null` otherwise. */
  readonly climaxSubtitleText: string | null;
  readonly primaryCtaLabel: string;
  readonly quickRestartCtaLabel: string;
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
  /** Live wallet Ash balance from MetaProgressionStore so cross-tab storage sync keeps Settlement total Ash synchronized with milestone progress. */
  readonly liveAshBalance?: number;
  readonly elapsedMs: number;
  readonly durationMs?: number;
  /** When true, switches Settlement secondary hint copy to touch-first wording without PC key hints. */
  readonly isTouchMode?: boolean;
  /** When true on a valid non-stress victory settlement, enables T20 Climax Victory presentation. */
  readonly isClimaxVictory?: boolean;
}

export type RunSettlementViewInput = BuildRunSettlementViewInput;

export interface ArmoryCardTileSubtextInput {
  readonly id: string;
  readonly cost: number;
  readonly unlocked: boolean;
  readonly summary: string;
  readonly excludedTurrets?: readonly TurretId[];
  readonly selectedTurretId?: TurretId;
  readonly maxWidthPx?: number;
}

export interface ArmoryPostPurchaseNoticeOptions {
  readonly isMidRun?: boolean;
  readonly isTouchMode?: boolean;
  readonly maxWidthPx?: number;
}

function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function estimateCjk11PxTenths(text: string): number {
  if (typeof text !== 'string') {
    return 0;
  }
  let tenths = 0;
  for (let i = 0; i < text.length; i += 1) {
    tenths += text.charCodeAt(i) > 0xff ? 110 : 62;
  }
  return tenths;
}

/** Estimates rendered logical width (px) at 11px CJK font sizing (CJK > 0xff = 11px, ASCII/Latin = 6.2px). */
export function estimateCjk11PxWidth(text: string): number {
  return estimateCjk11PxTenths(text) / 10;
}

function estimateCjk12PxTenths(text: string): number {
  if (typeof text !== 'string') {
    return 0;
  }
  let tenths = 0;
  for (let i = 0; i < text.length; i += 1) {
    tenths += text.charCodeAt(i) > 0xff ? 120 : 68;
  }
  return tenths;
}

/** Estimates rendered logical width (px) at 12px CJK font sizing (CJK > 0xff = 12px, ASCII/Latin = 6.8px). */
export function estimateCjk12PxWidth(text: string): number {
  return estimateCjk12PxTenths(text) / 10;
}

/**
 * Appends a concise post-settlement Armory purchase next-step nudge ("还可解锁 N 项" or "出击" prompt)
 * strictly when the combined line fits comfortably within `maxWidthPx` (default `448px` at 12px CJK width).
 * Returns `baseText` untouched during mid-run Armory, missing milestones, maxed Armory, or width overflow.
 */
export function formatArmoryPostPurchaseNotice(
  baseText: string,
  milestones: MetaUnlockMilestones | null | undefined,
  options?: ArmoryPostPurchaseNoticeOptions,
): string {
  if (typeof baseText !== 'string') {
    return '';
  }
  const trimmedBase = baseText.trimEnd();
  if (
    trimmedBase.length === 0 ||
    options?.isMidRun === true ||
    milestones === null ||
    milestones === undefined
  ) {
    return baseText;
  }
  const safeMaxWidthPx =
    options?.maxWidthPx !== undefined &&
    Number.isFinite(options.maxWidthPx) &&
    options.maxWidthPx > 0
      ? options.maxWidthPx
      : ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);

  const affordableCount = sanitizeNonNegInt(milestones.affordableCount);
  let suffix = '';
  if (affordableCount > 0) {
    suffix = ` · 还可解锁 ${affordableCount} 项`;
  } else if (milestones.nextCheapestUnlock !== null) {
    suffix = options?.isTouchMode === true ? ' · 轻点「出击」开战' : ' · 点「出击」开战';
  } else {
    return baseText;
  }

  const candidate = `${trimmedBase}${suffix}`;
  return estimateCjk12PxTenths(candidate) <= maxWidthTenths ? candidate : baseText;
}

function toMaxWidthTenths(safeMaxWidthPx: number): number {
  if (safeMaxWidthPx >= Number.MAX_SAFE_INTEGER / 10) {
    return Number.MAX_SAFE_INTEGER;
  }
  let tenths = Math.floor(safeMaxWidthPx * 10);
  while (tenths > 0 && tenths / 10 > safeMaxWidthPx) {
    tenths -= 1;
  }
  return Math.max(0, tenths);
}

function isKnownTurretId(id: unknown): id is TurretId {
  return typeof id === 'string' && hasOwn(TURRET_BY_ID, id);
}

function resolveExcludedTurretNames(excludedTurrets?: readonly TurretId[]): string[] {
  if (!Array.isArray(excludedTurrets) || excludedTurrets.length === 0) {
    return [];
  }
  const names: string[] = [];
  for (let i = 0; i < excludedTurrets.length; i += 1) {
    const turretId = excludedTurrets[i];
    if (isKnownTurretId(turretId)) {
      const name = TURRET_BY_ID[turretId].name;
      if (!names.includes(name)) {
        names.push(name);
      }
    }
  }
  return names;
}

/** Formats a deduplicated turret-exclusion badge such as `不适断脊` or `不适断脊/裂口`. */
export function formatArmoryCardExclusionTag(excludedTurrets?: readonly TurretId[]): string {
  const names = resolveExcludedTurretNames(excludedTurrets);
  return names.length > 0 ? `不适${names.join('/')}` : '';
}

function fitTextToWidthTenths(text: string, maxWidthTenths: number): string {
  if (estimateCjk11PxTenths(text) <= maxWidthTenths) {
    return text;
  }
  const ellipsisTenths = 110; // '…' (U+2026) = 11.0px
  const contentBudgetTenths = Math.max(0, maxWidthTenths - ellipsisTenths);
  let widthTenths = 0;
  let endIdx = 0;
  for (let i = 0; i < text.length; i += 1) {
    const charTenths = text.charCodeAt(i) > 0xff ? 110 : 62;
    if (widthTenths + charTenths > contentBudgetTenths) {
      break;
    }
    widthTenths += charTenths;
    endIdx = i + 1;
  }
  const trimmed = text.slice(0, endIdx).replace(/[\s，、；：·/]+$/, '');
  if (trimmed.length > 0) {
    return `${trimmed}…`;
  }
  return maxWidthTenths >= ellipsisTenths ? '…' : '';
}

function extractFallbackCardClause(summary: string): string {
  if (typeof summary !== 'string') {
    return '';
  }
  const cleaned = summary.replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  if (cleaned.length === 0) {
    return '';
  }
  const clauses = cleaned.split(/[；。]/);
  for (let i = 0; i < clauses.length; i += 1) {
    const candidate = clauses[i]!
      .trim()
      .replace(/^[\s，、；：·/]+/, '')
      .replace(/[\s，、；：·/]+$/, '');
    if (candidate.length > 0) {
      return candidate;
    }
  }
  return '';
}

/**
 * Formats crisp, non-overflowing Armory card tile subtext strictly within `maxWidthPx`
 * (default `214px` at 11px CJK width) for both locked and unlocked rule cards.
 */
export function formatArmoryCardTileSubtext(input: ArmoryCardTileSubtextInput): string {
  const safeMaxWidthPx =
    input.maxWidthPx !== undefined && Number.isFinite(input.maxWidthPx) && input.maxWidthPx > 0
      ? input.maxWidthPx
      : ARMORY_CARD_TILE_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);
  const excludedNames = resolveExcludedTurretNames(input.excludedTurrets);
  const exclusionTag = excludedNames.length > 0 ? `不适${excludedNames.join('/')}` : '';
  const isExcludedForSelected =
    exclusionTag.length > 0 &&
    isKnownTurretId(input.selectedTurretId) &&
    Array.isArray(input.excludedTurrets) &&
    input.excludedTurrets.includes(input.selectedTurretId);

  if (input.unlocked) {
    if (exclusionTag.length > 0) {
      if (isExcludedForSelected) {
        return fitTextToWidthTenths('已入池（当前炮型不抽取）', maxWidthTenths);
      }
      return fitTextToWidthTenths(`已入池 · ${exclusionTag}`, maxWidthTenths);
    }
    return fitTextToWidthTenths('已入池 · 局内可抽取', maxWidthTenths);
  }

  const cost = sanitizeNonNegInt(input.cost);
  const costPrefix = `${cost}灰`;
  const conciseTag =
    typeof input.id === 'string' && hasOwn(ARMORY_CARD_CONCISE_TAGS, input.id)
      ? ARMORY_CARD_CONCISE_TAGS[input.id]!
      : '';

  if (exclusionTag.length > 0) {
    const baseWithExcl = `${costPrefix} · ${exclusionTag}`;
    if (excludedNames.length >= 3) {
      return fitTextToWidthTenths(baseWithExcl, maxWidthTenths);
    }
    if (conciseTag.length > 0) {
      const candidate = `${baseWithExcl} · ${conciseTag}`;
      if (estimateCjk11PxTenths(candidate) <= maxWidthTenths) {
        return candidate;
      }
      return fitTextToWidthTenths(baseWithExcl, maxWidthTenths);
    }
    const fallbackClause = extractFallbackCardClause(input.summary);
    const prefixWithSep = `${baseWithExcl} · `;
    const remainingTenths = maxWidthTenths - estimateCjk11PxTenths(prefixWithSep);
    if (fallbackClause.length > 0 && remainingTenths >= 440) {
      const fittedHint = fitTextToWidthTenths(fallbackClause, remainingTenths);
      if (fittedHint.length > 0) {
        return `${prefixWithSep}${fittedHint}`;
      }
    }
    return fitTextToWidthTenths(baseWithExcl, maxWidthTenths);
  }

  if (conciseTag.length > 0) {
    return fitTextToWidthTenths(`${costPrefix} · ${conciseTag}`, maxWidthTenths);
  }

  const fallbackClause = extractFallbackCardClause(input.summary);
  if (fallbackClause.length === 0) {
    return fitTextToWidthTenths(costPrefix, maxWidthTenths);
  }
  const prefixWithSep = `${costPrefix} · `;
  const remainingTenths = maxWidthTenths - estimateCjk11PxTenths(prefixWithSep);
  if (remainingTenths < 220) {
    return fitTextToWidthTenths(costPrefix, maxWidthTenths);
  }
  const fittedHint = fitTextToWidthTenths(fallbackClause, remainingTenths);
  return fittedHint.length > 0
    ? `${prefixWithSep}${fittedHint}`
    : fitTextToWidthTenths(costPrefix, maxWidthTenths);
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
  let roll: RunSettlementRollDisplay = rawRoll;
  let hasExternalLiveSync = false;
  if (input.settlement === null && !input.isStressMode && fallbackBal > 0) {
    roll = {
      ...rawRoll,
      ashBalance: fallbackBal,
      previousAshBalance: fallbackBal,
      targetAshBalance: fallbackBal,
    };
  } else if (
    !input.isStressMode &&
    input.settlement !== null &&
    input.liveAshBalance !== undefined &&
    Number.isFinite(input.liveAshBalance)
  ) {
    const liveBal = sanitizeNonNegInt(input.liveAshBalance, rawRoll.targetAshBalance);
    if (liveBal !== rawRoll.targetAshBalance) {
      hasExternalLiveSync = true;
      roll = rawRoll.complete
        ? {
            ...rawRoll,
            ashBalance: liveBal,
            targetAshBalance: liveBal,
          }
        : {
            ...rawRoll,
            ashBalance: interpolateCounter(
              rawRoll.previousAshBalance,
              liveBal,
              rawRoll.easedProgress,
              false,
            ),
            targetAshBalance: liveBal,
          };
    }
  }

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
    const nextTarget = milestones.nextCheapestUnlock;
    const nextCost = nextTarget !== null ? sanitizeNonNegInt(nextTarget.cost) : 0;
    if (
      nextTarget !== null &&
      nextCost > 0 &&
      !roll.complete &&
      !hasExternalLiveSync &&
      roll.ashBalance < roll.targetAshBalance &&
      roll.ashBalance < nextCost
    ) {
      const rollingMissingAsh = Math.max(1, nextCost - roll.ashBalance);
      unlockTeaserText = `距「${nextTarget.name}」还差 ${rollingMissingAsh} 灰烬`;
      unlockProgressRatio = clampRatio01(roll.ashBalance / nextCost);
    } else if (hasAffordableUnlock) {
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
    } else if (nextTarget !== null) {
      const missingAsh = sanitizeNonNegInt(nextTarget.missingAsh);
      unlockTeaserText = `距「${nextTarget.name}」还差 ${missingAsh} 灰烬`;
      unlockProgressRatio = clampRatio01(nextTarget.progressRatio);
    } else {
      unlockTeaserText = '军械库全部武装已满级';
      unlockProgressRatio = 1;
    }
  }

  const isTouchMode = input.isTouchMode === true;
  const isClimaxVictory =
    input.isClimaxVictory === true &&
    !input.isStressMode &&
    input.outcome === 'victory' &&
    input.settlement !== null &&
    input.settlement !== undefined &&
    input.settlement.outcome === 'victory';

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
    isClimaxVictory,
    titleText: isClimaxVictory
      ? CLIMAX_VICTORY_TITLE_TEXT
      : input.outcome === 'victory'
        ? '二十潮全清'
        : '防线失守',
    climaxSubtitleText: isClimaxVictory ? CLIMAX_VICTORY_SUBTITLE_TEXT : null,
    primaryCtaLabel: input.isStressMode ? '立即重开' : '前往军械库',
    quickRestartCtaLabel: input.isStressMode ? '' : isTouchMode ? '再来一局' : '[R] 再来一局',
    secondaryHintText: isTouchMode
      ? input.isStressMode
        ? '轻点屏幕任意处重新开局'
        : '轻点上方「前往军械库」或「再来一局」'
      : input.isStressMode
        ? '点击画布或按 R 立即重开'
        : '点击 / Enter / Space 进军械库 · [H] 军械库 · [R] 重开',
    ashBreakdownText,
    newBestBadgeText,
    hasAffordableUnlock,
    unlockTeaserText,
    unlockProgressRatio,
  };
}
