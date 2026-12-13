import { EXPANSION_ASHLING_BY_ID } from '../data/ashlingsExpansion.ts';
import { getAnyKnownCardDef } from '../data/cardsExpansion.ts';
import { ASHLING_BY_ID } from '../data/enemies.ts';
import { TIDEBRINGER_BY_ID } from '../data/tidebringers.ts';
import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TidebringerId, TurretId } from '../data/types.ts';
import {
  MAX_SAFE_META_INT,
  type MetaBonusId,
  type MetaLoadStatus,
  type MetaUnlockMilestones,
  type RunAshSettlement,
} from '../meta/types.ts';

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

/** Armory notice shown when local storage holds a newer schema version than this client supports. */
export const ARMORY_FUTURE_VERSION_READONLY_NOTICE =
  '检测到更新版本存档，当前为只读保护 · 请刷新页面';

/** Settlement notice shown when local storage holds a newer schema version than this client supports. */
export const SETTLEMENT_FUTURE_VERSION_NOTICE =
  '⚠ 检测到更新版本存档：当前只读保护，请刷新页面';

/** Maximum logical width (px) for the Run-Start active loadout confirmation subtitle at 13px CJK sizing. */
export const RUN_START_LOADOUT_CUE_MAX_WIDTH_PX = 436;

/** Maximum logical width (px) for each line inside the Settlement "战局复盘" panel. */
export const SETTLEMENT_RECAP_LINE_MAX_WIDTH_PX = 424;

/** Maximum logical width (px) for the Upgrade hover/long-press detail panel title at 12.5px CJK sizing (`UPGRADE_DETAIL_WRAP_W = 444 - 28`). */
export const UPGRADE_DETAIL_TITLE_MAX_WIDTH_PX = 416;

/** Maximum logical width (px) for the centered Upgrade overlay sub-hint at 15px CJK sizing (clears 40px margins on 540px world). */
export const UPGRADE_SUBHINT_MAX_WIDTH_PX = 460;

export type SettlementRecapHeadlineTone = 'boss_close' | 'defeat_cause' | 'loadout';

export interface SettlementFatalCause {
  readonly isSelfBurn?: boolean;
  readonly enemyKind?: string;
  readonly isBoss?: boolean;
  readonly attackKind?: 'breach' | 'melee' | 'spit' | 'barrage';
}

export interface SettlementSurvivingBossSnapshot {
  readonly kind: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield?: number;
  readonly maxShield?: number;
  readonly formIndex?: number;
}

export interface SettlementRunRecapInput {
  readonly outcome: SettlementOutcome;
  readonly turretId?: string;
  readonly appliedCardIds?: readonly string[];
  readonly ownedTuningCounts?: Readonly<Record<string, number>>;
  readonly survivingBoss?: SettlementSurvivingBossSnapshot | null;
  readonly fatalCause?: SettlementFatalCause | null;
  readonly maxWidthPx?: number;
}

export interface SettlementRunRecapView {
  readonly visible: boolean;
  readonly headlineText: string;
  readonly headlineTone: SettlementRecapHeadlineTone;
  readonly buildLineText: string;
}

export type RunStartLoadoutChangeKind =
  | 'unlock_turret'
  | 'equip_turret'
  | 'upgrade_bonus'
  | 'unlock_card';

export interface RunStartLoadoutChange {
  readonly kind: RunStartLoadoutChangeKind;
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
}

export interface FormatRunStartLoadoutCueOptions {
  readonly activeTurretId?: TurretId;
  readonly maxWidthPx?: number;
}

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
  /** True when persistent meta save failed on a non-stress run. */
  readonly saveFailed: boolean;
  /** True when a newer-schema save locks storage read-only on a non-stress run. */
  readonly futureVersionConflict: boolean;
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
  /** Optional "战局复盘" (Run Recap) view beneath the main Settlement card; null in stress mode or when omitted. */
  readonly recap: SettlementRunRecapView | null;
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
  /** When true on a non-stress run, surfaces a storage/private-mode save-failure warning in secondaryHintText. */
  readonly saveFailed?: boolean;
  /** When true on a non-stress run, suppresses unlock/spend prompts and switches hint copy to newer-schema read-only protection. */
  readonly futureVersionConflict?: boolean;
  /** Optional input for building the "战局复盘" (Run Recap) view beneath the Settlement card. */
  readonly recapInput?: SettlementRunRecapInput | null;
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

export interface ArmoryRecommendedBonusView {
  readonly bonusId: MetaBonusId;
  readonly reasonTag: string;
}

export interface ResolveRecommendedArmoryBonusInput {
  readonly isFromEndScreen: boolean;
  readonly saveFailed?: boolean;
  readonly devCardsReadOnly?: boolean;
  readonly affordableBonuses: number;
  readonly lastDefeatCause?: SettlementFatalCause | null;
  readonly lastDefeatHadBoss?: boolean;
  readonly affordableBonusIds?: readonly MetaBonusId[];
}

export interface FormatArmoryBonusSubtextInput {
  readonly isMaxed: boolean;
  readonly level: number;
  readonly nextCost: number | null;
  readonly perLevelText: string;
  readonly currentValueText: string;
  readonly recommendedReasonTag?: string | null;
  readonly maxWidthPx?: number;
}

export interface FormatUpgradeDetailTitleInput {
  readonly cardName: string;
  readonly synergyPartnerNames?: readonly string[];
  readonly sameArchetypeNames?: readonly string[];
  readonly maxWidthPx?: number;
}

export interface ArmoryGuidanceInput {
  readonly affordableTurrets: number;
  readonly affordableCards: number;
  readonly affordableBonuses: number;
  readonly isTouchMode: boolean;
  readonly isFromEndScreen: boolean;
  readonly midRunChanged: boolean;
  readonly activeMidRunProgress: boolean;
  readonly saveFailed: boolean;
  readonly devCardsReadOnly: boolean;
  readonly futureVersionConflict?: boolean;
  /** Optional next cheapest locked/non-maxed Armory item for goal-pulling copy when affordableTotal === 0. */
  readonly nextCheapestUnlock?: { readonly name: string; readonly missingAsh: number } | null;
  /** Whether at least one turret remains locked (defaults to true when omitted). */
  readonly hasLockedTurret?: boolean;
  /** Optional fatal cause from the just-ended defeat run for contextual Armory bonus guidance. */
  readonly lastDefeatCause?: SettlementFatalCause | null;
  /** Optional flag indicating a surviving Boss was present when the run ended in defeat. */
  readonly lastDefeatHadBoss?: boolean;
  /** Optional list of currently affordable permanent bonus IDs for contextual defeat recommendation. */
  readonly affordableBonusIds?: readonly MetaBonusId[];
}

export interface ArmoryHeaderStatusView {
  readonly label: string;
  readonly color: string;
}

export interface ArmoryHeaderStatusOptions {
  readonly saveFailed?: boolean;
  readonly futureVersionConflict?: boolean;
  readonly latchedBootStatus?: MetaLoadStatus | null;
}

export interface ArmoryGuidanceView {
  readonly hasActionableGuidance: boolean;
  readonly affordableTotal: number;
  readonly defaultNotice: string;
  readonly noticeIsHighlighted: boolean;
  readonly turretsHeaderText: string;
  readonly turretsHeaderColor: string;
  readonly cardsHeaderText: string;
  readonly cardsHeaderColor: string;
  readonly bonusesHeaderText: string;
  readonly bonusesHeaderColor: string;
  readonly recommendedBonus?: ArmoryRecommendedBonusView | null;
}

function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

const TRAILING_TRUNCATION_TRIM_RE = /[\s，、；：·/+（《【「([…]+$/;

function estimateCjkTenths(text: string, wideTenths: number, asciiTenths: number): number {
  if (typeof text !== 'string') {
    return 0;
  }
  let tenths = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        tenths += wideTenths;
        i += 1;
        continue;
      }
    }
    tenths += code > 0xff ? wideTenths : asciiTenths;
  }
  return tenths;
}

function fitTextToWidthTenthsGeneric(
  text: string,
  maxWidthTenths: number,
  wideTenths: number,
  asciiTenths: number,
): string {
  if (typeof text !== 'string') {
    return '';
  }
  if (estimateCjkTenths(text, wideTenths, asciiTenths) <= maxWidthTenths) {
    return text;
  }
  const ellipsisTenths = wideTenths; // '…' (U+2026) = 1 wide glyph width
  const contentBudgetTenths = Math.max(0, maxWidthTenths - ellipsisTenths);
  let widthTenths = 0;
  let endIdx = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    let step = 1;
    let charTenths = code > 0xff ? wideTenths : asciiTenths;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        step = 2;
        charTenths = wideTenths;
      }
    }
    if (widthTenths + charTenths > contentBudgetTenths) {
      break;
    }
    widthTenths += charTenths;
    endIdx = i + step;
    if (step === 2) {
      i += 1;
    }
  }
  const trimmed = text.slice(0, endIdx).replace(TRAILING_TRUNCATION_TRIM_RE, '');
  if (trimmed.length > 0) {
    return `${trimmed}…`;
  }
  return maxWidthTenths >= ellipsisTenths ? '…' : '';
}

function estimateCjk11PxTenths(text: string): number {
  return estimateCjkTenths(text, 110, 62);
}

/** Estimates rendered logical width (px) at 11px CJK font sizing (CJK > 0xff = 11px, ASCII/Latin = 6.2px). */
export function estimateCjk11PxWidth(text: string): number {
  return estimateCjk11PxTenths(text) / 10;
}

function estimateCjk12PxTenths(text: string): number {
  return estimateCjkTenths(text, 120, 68);
}

/** Estimates rendered logical width (px) at 12px CJK font sizing (CJK > 0xff = 12px, ASCII/Latin = 6.8px). */
export function estimateCjk12PxWidth(text: string): number {
  return estimateCjk12PxTenths(text) / 10;
}

function fitTextToWidth12PxTenths(text: string, maxWidthTenths: number): string {
  return fitTextToWidthTenthsGeneric(text, maxWidthTenths, 120, 68);
}

function resolveRecapEnemyName(kind: unknown, isBoss: boolean): string {
  if (typeof kind === 'string') {
    if (hasOwn(TIDEBRINGER_BY_ID, kind)) {
      return TIDEBRINGER_BY_ID[kind as TidebringerId].name;
    }
    if (hasOwn(ASHLING_BY_ID, kind)) {
      return ASHLING_BY_ID[kind]!.name;
    }
    if (hasOwn(EXPANSION_ASHLING_BY_ID, kind)) {
      return EXPANSION_ASHLING_BY_ID[kind]!.name;
    }
  }
  return isBoss ? '执潮者' : '灰者';
}

/**
 * Builds the compact 2-line Settlement "战局复盘" (Run Recap) view-model beneath the main
 * Settlement card: surviving Boss remaining HP% / fatal defeat cause / loadout summary on line 1,
 * and deduplicated width-capped rule-card + field-tuning build summary on line 2.
 */
export function buildSettlementRunRecap(input: SettlementRunRecapInput): SettlementRunRecapView {
  const safeMaxWidthPx =
    input.maxWidthPx !== undefined && Number.isFinite(input.maxWidthPx) && input.maxWidthPx > 0
      ? input.maxWidthPx
      : SETTLEMENT_RECAP_LINE_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);
  const turretName = isKnownTurretId(input.turretId) ? TURRET_BY_ID[input.turretId].name : '';

  const orderedCardIds: string[] = [];
  const cardCounts = new Map<string, number>();
  let totalCardCount = 0;
  if (Array.isArray(input.appliedCardIds)) {
    for (let i = 0; i < input.appliedCardIds.length; i += 1) {
      const cardId = input.appliedCardIds[i];
      if (typeof cardId !== 'string' || getAnyKnownCardDef(cardId) === undefined) {
        continue;
      }
      totalCardCount += 1;
      const prev = cardCounts.get(cardId);
      if (prev === undefined) {
        orderedCardIds.push(cardId);
        cardCounts.set(cardId, 1);
      } else {
        cardCounts.set(cardId, prev + 1);
      }
    }
  }

  const cardLabels: string[] = [];
  for (let i = 0; i < orderedCardIds.length; i += 1) {
    const cardId = orderedCardIds[i]!;
    const cardDef = getAnyKnownCardDef(cardId);
    if (cardDef === undefined) {
      continue;
    }
    const name = cardDef.name;
    const count = cardCounts.get(cardId) ?? 1;
    cardLabels.push(count > 1 ? `${name}×${count}` : name);
  }

  let tuningTotal = 0;
  const tuningCounts = input.ownedTuningCounts;
  if (tuningCounts !== undefined && tuningCounts !== null) {
    const keys = Object.keys(tuningCounts);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      tuningTotal += sanitizeFloorNonNegInt(tuningCounts[key]!);
    }
  }

  let headlineTone: SettlementRecapHeadlineTone;
  let headlineText: string;

  const boss = input.survivingBoss;
  const hasSurvivingBoss =
    input.outcome === 'defeat' &&
    boss !== null &&
    boss !== undefined &&
    Number.isFinite(boss.maxHp) &&
    boss.maxHp > 0 &&
    Number.isFinite(boss.hp) &&
    boss.hp > 0;

  if (hasSurvivingBoss) {
    headlineTone = 'boss_close';
    const bossName = resolveRecapEnemyName(boss.kind, true);
    const hpPct = Math.max(1, Math.min(100, Math.round((boss.hp / boss.maxHp) * 100)));
    let formSuffix = '';
    if (
      boss.formIndex !== undefined &&
      Number.isFinite(boss.formIndex) &&
      Math.trunc(boss.formIndex) >= 1
    ) {
      const formNum = Math.trunc(boss.formIndex);
      const formCn =
        formNum === 1 ? '一' : formNum === 2 ? '二' : formNum === 3 ? '三' : String(formNum);
      formSuffix = `（形态${formCn}）`;
    }
    const baseHeadline = `惜败于 ${bossName} · 剩 ${hpPct}% 血${formSuffix}`;
    const hasShield =
      boss.shield !== undefined && Number.isFinite(boss.shield) && boss.shield > 0;
    const withShield = hasShield ? `${baseHeadline} · 含盾` : baseHeadline;
    if (hasShield && estimateCjk12PxTenths(withShield) <= maxWidthTenths) {
      headlineText = withShield;
    } else {
      headlineText = fitTextToWidth12PxTenths(baseHeadline, maxWidthTenths);
    }
  } else if (
    input.outcome === 'defeat' &&
    input.fatalCause !== null &&
    input.fatalCause !== undefined
  ) {
    headlineTone = 'defeat_cause';
    const cause = input.fatalCause;
    if (cause.isSelfBurn === true) {
      headlineText = fitTextToWidth12PxTenths('败因：过热自灼耗尽防线', maxWidthTenths);
    } else {
      const attackerName = resolveRecapEnemyName(cause.enemyKind, cause.isBoss === true);
      let verb: string;
      switch (cause.attackKind) {
        case 'spit':
          verb = '远吐破防';
          break;
        case 'barrage':
          verb = '齐射破防';
          break;
        case 'melee':
          verb = '重击破防';
          break;
        default:
          verb = '突破防线';
          break;
      }
      headlineText = fitTextToWidth12PxTenths(
        `败因：被 ${attackerName} ${verb}`,
        maxWidthTenths,
      );
    }
  } else {
    headlineTone = 'loadout';
    const displayTurret = turretName.length > 0 ? turretName : '灰潮炮台';
    const tuningPart = tuningTotal > 0 ? ` · 整备 ${tuningTotal} 层` : '';
    headlineText = fitTextToWidth12PxTenths(
      `出战：${displayTurret} · 规则卡 ${totalCardCount} 张${tuningPart}`,
      maxWidthTenths,
    );
  }

  const prefix =
    headlineTone !== 'loadout' && turretName.length > 0 ? `构筑（${turretName}）：` : '构筑：';
  let buildLineText: string;
  if (cardLabels.length === 0) {
    buildLineText =
      tuningTotal > 0
        ? fitTextToWidthTenths(`${prefix}野战整备 ${tuningTotal} 层`, maxWidthTenths)
        : fitTextToWidthTenths(
            `${turretName.length > 0 ? `出战：${turretName} · ` : ''}尚无局内规则卡`,
            maxWidthTenths,
          );
  } else {
    const wantTuningSuffix = headlineTone !== 'loadout' && tuningTotal > 0;
    const tuningSuffix = wantTuningSuffix ? ` · 整备×${tuningTotal}` : '';
    const allCards = `${prefix}${cardLabels.join(' · ')}`;
    if (
      wantTuningSuffix &&
      estimateCjk11PxTenths(`${allCards}${tuningSuffix}`) <= maxWidthTenths
    ) {
      buildLineText = `${allCards}${tuningSuffix}`;
    } else if (estimateCjk11PxTenths(allCards) <= maxWidthTenths) {
      buildLineText = allCards;
    } else {
      const packCards = (tailSuffix: string): string | null => {
        let best: string | null = null;
        let body = prefix;
        for (let i = 0; i < cardLabels.length - 1; i += 1) {
          body = i === 0 ? `${body}${cardLabels[i]!}` : `${body} · ${cardLabels[i]!}`;
          const remaining = cardLabels.length - (i + 1);
          const candidate = `${body} +${remaining}${tailSuffix}`;
          if (estimateCjk11PxTenths(candidate) <= maxWidthTenths) {
            best = candidate;
          } else {
            break;
          }
        }
        return best;
      };
      const packedWithTuning = wantTuningSuffix ? packCards(tuningSuffix) : null;
      if (packedWithTuning !== null) {
        buildLineText = packedWithTuning;
      } else {
        const packedPlain = packCards('');
        buildLineText =
          packedPlain !== null
            ? packedPlain
            : fitTextToWidthTenths(`${prefix}${cardLabels[0]!}`, maxWidthTenths);
      }
    }
  }

  return {
    visible: true,
    headlineText,
    headlineTone,
    buildLineText,
  };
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
  } else if (milestones.nextCheapestUnlock != null) {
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
  return fitTextToWidthTenthsGeneric(text, maxWidthTenths, 110, 62);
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
      if (fittedHint.length > 0 && fittedHint !== '…') {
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
  return fittedHint.length > 0 && fittedHint !== '…'
    ? `${prefixWithSep}${fittedHint}`
    : fitTextToWidthTenths(costPrefix, maxWidthTenths);
}

function sanitizeNonNegInt(value: number, fallback = 0): number {
  const candidate = Number.isFinite(value)
    ? value
    : Number.isFinite(fallback)
      ? fallback
      : 0;
  if (candidate <= 0) {
    return 0;
  }
  if (candidate >= MAX_SAFE_META_INT) {
    return MAX_SAFE_META_INT;
  }
  const rounded = Math.round(candidate);
  return rounded <= 0 ? 0 : Math.min(MAX_SAFE_META_INT, rounded);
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
  const firstDefeatSupplyAsh = sanitizeNonNegInt(settlement.firstDefeatSupplyAsh ?? 0);
  const salvageLevel = sanitizeNonNegInt(settlement.salvageLevel);

  const parts: string[] = [`潮次 +${tideAsh}`, `击杀 +${killAsh}`];
  if (victoryBonusAsh > 0) {
    parts.push(`通关 +${victoryBonusAsh}`);
  }
  if (salvageLevel > 0) {
    const roundedProvided =
      Number.isFinite(settlement.salvageMultiplier) && settlement.salvageMultiplier > 0
        ? Number(Math.min(100, settlement.salvageMultiplier).toFixed(2))
        : 0;
    const effectiveMultiplier =
      roundedProvided > 0
        ? roundedProvided
        : Number(Math.min(100, 1 + salvageLevel * 0.1).toFixed(2));
    parts.push(`收集器 ×${effectiveMultiplier.toString()}`);
  }
  if (firstDefeatSupplyAsh > 0) {
    parts.push(`首次探索补给 +${firstDefeatSupplyAsh}`);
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

function sanitizeRollElapsedMs(elapsedMs: number, safeDuration: number): number {
  if (elapsedMs === Number.POSITIVE_INFINITY) {
    return safeDuration;
  }
  return Number.isFinite(elapsedMs) ? Math.min(safeDuration, Math.max(0, elapsedMs)) : 0;
}

function buildSettlementRollDisplay(
  targetTideReached: number,
  targetKills: number,
  targetAshEarned: number,
  previousAshBalance: number,
  targetAshBalance: number,
  elapsedMs: number,
  durationMs: number,
): RunSettlementRollDisplay {
  const safeDuration = Number.isFinite(durationMs)
    ? Math.max(0, durationMs)
    : SETTLEMENT_ROLL_DURATION_MS;
  const safeElapsed = sanitizeRollElapsedMs(elapsedMs, safeDuration);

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
  const normalizedSettlement = settlement ?? null;
  const targetTideReached = sanitizeNonNegInt(tideReached, normalizedSettlement?.finalTide ?? 0);
  const targetKills = sanitizeNonNegInt(kills, normalizedSettlement?.kills ?? 0);
  const targetAshEarned = normalizedSettlement
    ? sanitizeNonNegInt(normalizedSettlement.totalAshEarned)
    : 0;
  const previousAshBalance = normalizedSettlement
    ? sanitizeNonNegInt(normalizedSettlement.previousAsh)
    : 0;
  const targetAshBalance = normalizedSettlement
    ? sanitizeNonNegInt(normalizedSettlement.newAshBalance)
    : 0;

  return buildSettlementRollDisplay(
    targetTideReached,
    targetKills,
    targetAshEarned,
    previousAshBalance,
    targetAshBalance,
    elapsedMs,
    durationMs,
  );
}

/**
 * Builds the canonical `RunSettlementViewState` snapshot used by `AshtideScene`
 * and exposed for downstream visual reskinning (`tide-juice`).
 */
export function buildRunSettlementViewState(
  input: BuildRunSettlementViewInput,
): RunSettlementViewState {
  const settlement = input.settlement ?? null;
  const durationMs =
    input.durationMs !== undefined && Number.isFinite(input.durationMs)
      ? Math.max(0, input.durationMs)
      : SETTLEMENT_ROLL_DURATION_MS;
  const elapsedMs = sanitizeRollElapsedMs(input.elapsedMs, durationMs);

  const targetTideReached = sanitizeNonNegInt(input.tideReached, settlement?.finalTide ?? 0);
  const targetKills = sanitizeNonNegInt(input.kills, settlement?.kills ?? 0);
  const targetAshEarned = settlement !== null ? sanitizeNonNegInt(settlement.totalAshEarned) : 0;
  let previousAshBalance = settlement !== null ? sanitizeNonNegInt(settlement.previousAsh) : 0;
  let targetAshBalance = settlement !== null ? sanitizeNonNegInt(settlement.newAshBalance) : 0;
  let hasExternalLiveSync = false;

  if (!input.isStressMode) {
    if (settlement === null) {
      const fallbackBal = sanitizeNonNegInt(input.fallbackAshBalance ?? 0);
      if (input.liveAshBalance !== undefined && Number.isFinite(input.liveAshBalance)) {
        const liveBal = sanitizeNonNegInt(input.liveAshBalance);
        previousAshBalance = liveBal;
        targetAshBalance = liveBal;
        hasExternalLiveSync = liveBal !== fallbackBal;
      } else if (fallbackBal > 0) {
        previousAshBalance = fallbackBal;
        targetAshBalance = fallbackBal;
      }
    } else if (input.liveAshBalance !== undefined && Number.isFinite(input.liveAshBalance)) {
      const baseTargetBal = targetAshBalance;
      const liveBal = sanitizeNonNegInt(input.liveAshBalance);
      if (liveBal !== baseTargetBal) {
        hasExternalLiveSync = true;
        targetAshBalance = liveBal;
      }
    }
  }

  const roll = buildSettlementRollDisplay(
    targetTideReached,
    targetKills,
    targetAshEarned,
    previousAshBalance,
    targetAshBalance,
    elapsedMs,
    durationMs,
  );

  const ashBreakdownText = input.isStressMode ? '' : formatAshBreakdownText(settlement);
  const newBestBadgeText =
    !input.isStressMode && settlement?.isNewBestTide === true ? '新纪录！' : '';

  const futureVersionConflict = input.futureVersionConflict === true && !input.isStressMode;
  const milestones = input.isStressMode ? null : (input.milestones ?? null);
  const affordableCount = milestones ? sanitizeNonNegInt(milestones.affordableCount) : 0;
  const hasAffordableUnlock = !futureVersionConflict && milestones !== null && affordableCount > 0;

  let unlockTeaserText = '';
  let unlockProgressRatio = 0;
  if (!futureVersionConflict && milestones !== null) {
    const nextTarget = milestones.nextCheapestUnlock ?? null;
    const nextCost = nextTarget !== null ? sanitizeNonNegInt(nextTarget.cost) : 0;
    if (
      nextTarget != null &&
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
    } else if (nextTarget != null) {
      const missingAsh = sanitizeNonNegInt(nextTarget.missingAsh);
      unlockTeaserText = `距「${nextTarget.name}」还差 ${missingAsh} 灰烬`;
      unlockProgressRatio = clampRatio01(nextTarget.progressRatio);
    } else {
      unlockTeaserText = '军械库全部武装已满级';
      unlockProgressRatio = 1;
    }
  }

  const isTouchMode = input.isTouchMode === true;
  const saveFailed = input.saveFailed === true && !input.isStressMode;
  const isClimaxVictory =
    input.isClimaxVictory === true &&
    !input.isStressMode &&
    input.outcome === 'victory' &&
    settlement !== null &&
    settlement.outcome === 'victory';

  const recap =
    !input.isStressMode && input.recapInput !== null && input.recapInput !== undefined
      ? buildSettlementRunRecap(input.recapInput)
      : null;

  return {
    active: input.active,
    isStressMode: input.isStressMode,
    outcome: input.outcome,
    elapsedMs,
    durationMs,
    runDurationMs:
      Number.isFinite(input.runDurationMs) && input.runDurationMs > 0
        ? Math.min(MAX_SAFE_META_INT, input.runDurationMs)
        : 0,
    scrap: sanitizeNonNegInt(input.scrap),
    score: sanitizeNonNegInt(input.score),
    settlement,
    roll,
    isClimaxVictory,
    saveFailed,
    futureVersionConflict,
    titleText: isClimaxVictory
      ? CLIMAX_VICTORY_TITLE_TEXT
      : input.outcome === 'victory'
        ? '二十潮全清'
        : '防线失守',
    climaxSubtitleText: isClimaxVictory ? CLIMAX_VICTORY_SUBTITLE_TEXT : null,
    primaryCtaLabel: input.isStressMode ? '立即重开' : '前往军械库',
    quickRestartCtaLabel: input.isStressMode ? '' : isTouchMode ? '再来一局' : '[R] 再来一局',
    secondaryHintText: futureVersionConflict
      ? isTouchMode
        ? '⚠ 更新版本存档只读保护 · 请刷新页面或轻点继续'
        : '⚠ 更新版本存档只读保护 · 请刷新页面 · [Enter/R] 继续'
      : saveFailed
        ? isTouchMode
          ? '⚠ 存档写入失败 · 仅留当前会话 · 轻点上方继续'
          : '⚠ 存档写入失败 · 仅留当前会话 · [Enter/R] 继续'
        : isTouchMode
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
    recap,
  };
}

function sanitizeFloorNonNegInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= MAX_SAFE_META_INT) {
    return MAX_SAFE_META_INT;
  }
  return Math.floor(value);
}

/**
 * Returns true when a persistence error string represents a newer-schema read-only conflict
 * (`future_version_conflict*`), differentiating it from quota/privacy write failures.
 */
export function isFutureVersionConflictError(error: string | undefined): boolean {
  return typeof error === 'string' && error.startsWith('future_version_conflict');
}

/**
 * Formats a concise player-facing boot banner notice when the meta save was automatically
 * recovered, repaired, or upgraded on startup. Returns `null` for normal `'ok' | 'fresh'` loads.
 */
export function formatBootSaveRecoveryNotice(status: MetaLoadStatus): string | null {
  switch (status) {
    case 'recovered_from_backup':
      return '主存档异常，已从备份自动恢复进度';
    case 'repaired_corrupt':
      return '存档受损，已自动修复并尽力保留进度';
    case 'migrated':
      return '已自动升级旧版存档，原有进度已保留';
    case 'ok':
    case 'fresh':
    default:
      return null;
  }
}

function isBootRecoveryStatus(
  status: MetaLoadStatus | null | undefined,
): status is 'recovered_from_backup' | 'repaired_corrupt' | 'migrated' {
  return (
    status === 'recovered_from_backup' ||
    status === 'repaired_corrupt' ||
    status === 'migrated'
  );
}

/**
 * Formats the Armory header status badge & color with deterministic priority:
 * `futureVersionConflict` > `saveFailed` > `latchedBootStatus` (when live status is `'ok' | 'fresh'`) > live `status`.
 * All returned labels stay <= 6 CJK chars for safe width clearance beside maximum Ash balances.
 */
export function formatArmoryHeaderStatus(
  status: MetaLoadStatus,
  options?: ArmoryHeaderStatusOptions,
): ArmoryHeaderStatusView {
  if (options?.futureVersionConflict === true) {
    return { label: '高版本只读', color: '#fca5a5' };
  }
  if (options?.saveFailed === true) {
    return { label: '保存失败', color: '#fca5a5' };
  }

  const effectiveStatus: MetaLoadStatus =
    (status === 'ok' || status === 'fresh') && isBootRecoveryStatus(options?.latchedBootStatus)
      ? options.latchedBootStatus
      : status;

  switch (effectiveStatus) {
    case 'fresh':
      return { label: '新存档', color: '#fbbf24' };
    case 'migrated':
      return { label: '存档已升级', color: '#93c5fd' };
    case 'recovered_from_backup':
      return { label: '已从备份恢复', color: '#fbbf24' };
    case 'repaired_corrupt':
      return { label: '坏档已修复', color: '#fdba74' };
    case 'ok':
    default:
      return { label: '存档已载入', color: '#fbbf24' };
  }
}

/** Formats the mid-run Armory return-to-combat action hint without PC key leaks on touch devices. */
export function formatArmoryMidRunReturnHint(isTouchMode: boolean): string {
  return isTouchMode ? '轻点返回战斗' : '[Esc] / [H] 返回战斗';
}

/** Formats the Armory turret preview button hint without desktop `点「` phrasing on touch devices. */
export function formatArmoryPreviewActionHint(isTouchMode: boolean): string {
  return isTouchMode ? '轻点「试射当前炮」试射' : '点「试射当前炮」试射';
}

/** Formats the Armory notice shown after equipping a turret during an active mid-run pause. */
export function formatArmoryMidRunEquippedNotice(
  turretName: string,
  isTouchMode: boolean,
): string {
  return `已装配 ${turretName} · 新装备/改装将于下局生效 · ${formatArmoryMidRunReturnHint(isTouchMode)}`;
}

const ARMORY_DEFAULT_TURRETS_HEADER_COLOR = '#93c5fd';
const ARMORY_DEFAULT_CARDS_HEADER_COLOR = '#7cc7e8';
const ARMORY_DEFAULT_BONUSES_HEADER_COLOR = '#8fb88a';
const ARMORY_ACTIONABLE_HEADER_COLOR = '#fbbf24';

const ARMORY_BONUS_DISPLAY_NAMES: Readonly<Record<MetaBonusId, string>> = Object.freeze({
  hull_reinforce: '壁垒补强',
  barrel_calibration: '膛线定标',
  cooling_manifold: '散热歧管',
  ash_salvage: '灰烬收集器',
});

function hasAffordableBonusId(
  ids: readonly MetaBonusId[],
  target: MetaBonusId,
): boolean {
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (typeof id === 'string' && hasOwn(ARMORY_BONUS_DISPLAY_NAMES, id) && id === target) {
      return true;
    }
  }
  return false;
}

/**
 * Maps the just-ended defeat cause / surviving Boss into the single most actionable
 * affordable permanent Armory bonus, with graceful 20-Ash fallbacks and strict suppression
 * outside post-defeat spendable states.
 */
export function resolveRecommendedArmoryBonus(
  input: ResolveRecommendedArmoryBonusInput,
): ArmoryRecommendedBonusView | null {
  if (
    !input ||
    input.isFromEndScreen !== true ||
    input.saveFailed === true ||
    input.devCardsReadOnly === true ||
    sanitizeFloorNonNegInt(input.affordableBonuses) <= 0 ||
    !Array.isArray(input.affordableBonusIds) ||
    input.affordableBonusIds.length === 0
  ) {
    return null;
  }

  const rawCause = input.lastDefeatCause;
  const hasCauseObj = typeof rawCause === 'object' && rawCause !== null && !Array.isArray(rawCause);
  const hadBoss = input.lastDefeatHadBoss === true;
  if (!hasCauseObj && !hadBoss) {
    return null;
  }

  const isSelfBurn =
    hasCauseObj &&
    hasOwn(rawCause, 'isSelfBurn') &&
    rawCause.isSelfBurn === true;
  const attackKind =
    hasCauseObj && hasOwn(rawCause, 'attackKind') && typeof rawCause.attackKind === 'string'
      ? rawCause.attackKind
      : undefined;
  const ids = input.affordableBonusIds;

  if (isSelfBurn) {
    if (hasAffordableBonusId(ids, 'cooling_manifold')) {
      return { bonusId: 'cooling_manifold', reasonTag: '防过热' };
    }
    if (hasAffordableBonusId(ids, 'hull_reinforce')) {
      return { bonusId: 'hull_reinforce', reasonTag: '稳防线' };
    }
    return null;
  }

  if (hadBoss || attackKind === 'spit' || attackKind === 'barrage') {
    if (hasAffordableBonusId(ids, 'barrel_calibration')) {
      return { bonusId: 'barrel_calibration', reasonTag: hadBoss ? '破首领' : '克远吐' };
    }
    if (hasAffordableBonusId(ids, 'hull_reinforce')) {
      return { bonusId: 'hull_reinforce', reasonTag: '稳防线' };
    }
    return null;
  }

  if (hasCauseObj) {
    if (hasAffordableBonusId(ids, 'hull_reinforce')) {
      return { bonusId: 'hull_reinforce', reasonTag: '稳防线' };
    }
    if (hasAffordableBonusId(ids, 'barrel_calibration')) {
      return { bonusId: 'barrel_calibration', reasonTag: '提输出' };
    }
  }
  return null;
}

/**
 * Formats an Armory permanent-bonus tile subtext within `maxWidthPx` (default `214px` at 11px CJK).
 * Prepends a compact `★推荐(理由)` tag when actively recommended and width permits, falling back
 * cleanly to standard level/cost copy whenever maxed, unrecommended, or constrained.
 */
export function formatArmoryBonusSubtext(input: FormatArmoryBonusSubtextInput): string {
  const perLevelText = typeof input.perLevelText === 'string' ? input.perLevelText : '';
  const currentValueText = typeof input.currentValueText === 'string' ? input.currentValueText : '';
  if (input.isMaxed || input.nextCost === null || !Number.isFinite(input.nextCost)) {
    return `已满级（累计 ${currentValueText}）`;
  }
  const safeCost = sanitizeNonNegInt(input.nextCost);
  const hasLevels = sanitizeFloorNonNegInt(input.level) > 0;
  const standard = hasLevels
    ? `当前 ${currentValueText} · 下级 ${safeCost} 灰`
    : `${perLevelText} · 升级 ${safeCost} 灰烬`;

  const rawTag = input.recommendedReasonTag;
  if (typeof rawTag !== 'string') {
    return standard;
  }
  const tag = rawTag.trim();
  if (tag.length === 0) {
    return standard;
  }

  const safeMaxWidthPx =
    input.maxWidthPx !== undefined && Number.isFinite(input.maxWidthPx) && input.maxWidthPx > 0
      ? input.maxWidthPx
      : ARMORY_CARD_TILE_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);

  const trimmedPerLevel = perLevelText.trim();
  if (trimmedPerLevel.length > 0) {
    const fullCandidate = `★推荐(${tag}) · ${trimmedPerLevel} · ${safeCost}灰`;
    if (estimateCjk11PxTenths(fullCandidate) <= maxWidthTenths) {
      return fullCandidate;
    }
    const compactPerLevel = trimmedPerLevel.replace(/\/级$/, '').replace(/\s+/g, '');
    if (compactPerLevel.length > 0) {
      const compactCandidate = `★推荐(${tag}) · ${compactPerLevel} · ${safeCost}灰`;
      if (estimateCjk11PxTenths(compactCandidate) <= maxWidthTenths) {
        return compactCandidate;
      }
    }
  }
  const minimalCandidate = `★推荐(${tag}) · ${safeCost}灰`;
  if (estimateCjk11PxTenths(minimalCandidate) <= maxWidthTenths) {
    return minimalCandidate;
  }
  return standard;
}

function collectDistinctNonEmptyStrings(source: readonly string[] | undefined): string[] {
  if (!Array.isArray(source) || source.length === 0) {
    return [];
  }
  const out: string[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const raw = source[i];
    if (typeof raw !== 'string') {
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Formats the Upgrade hover/long-press detail panel title (`精确数值 · <卡名>`) and,
 * when owned build-link partners exist and width permits (`<= 416px` at 12.5px CJK),
 * appends exact partner card names (`· 协同：...` or T3 onboarding `· 同系：...`).
 */
export function formatUpgradeDetailTitle(input: FormatUpgradeDetailTitleInput): string {
  const safeName = typeof input?.cardName === 'string' ? input.cardName.trim() : '';
  const base = safeName.length > 0 ? `精确数值 · ${safeName}` : '精确数值';
  if (!input) {
    return base;
  }

  const synergyNames = collectDistinctNonEmptyStrings(input.synergyPartnerNames);
  const badge = synergyNames.length > 0 ? '协同' : '同系';
  const partnerNames =
    synergyNames.length > 0 ? synergyNames : collectDistinctNonEmptyStrings(input.sameArchetypeNames);
  if (partnerNames.length === 0) {
    return base;
  }

  const safeMaxWidthPx =
    input.maxWidthPx !== undefined && Number.isFinite(input.maxWidthPx) && input.maxWidthPx > 0
      ? input.maxWidthPx
      : UPGRADE_DETAIL_TITLE_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);

  if (partnerNames.length === 2) {
    const pairCandidate = `${base} · ${badge}：${partnerNames[0]!} / ${partnerNames[1]!}`;
    if (estimateCjkTenths(pairCandidate, 125, 71) <= maxWidthTenths) {
      return pairCandidate;
    }
  }
  if (partnerNames.length >= 2) {
    const compactMulti = `${base} · ${badge}：${partnerNames[0]!} +${partnerNames.length - 1}`;
    if (estimateCjkTenths(compactMulti, 125, 71) <= maxWidthTenths) {
      return compactMulti;
    }
  }
  const singleCandidate = `${base} · ${badge}：${partnerNames[0]!}`;
  if (estimateCjkTenths(singleCandidate, 125, 71) <= maxWidthTenths) {
    return singleCandidate;
  }
  return base;
}

export interface FormatUpgradeSubHintInput {
  readonly isTouchMode: boolean;
  readonly isFieldTuning: boolean;
  readonly keyHintList: string;
  readonly isOnboardingT3BuildLink?: boolean;
  readonly hasDirectSynergy?: boolean;
  readonly hasSameArchetype?: boolean;
  readonly ownedCardName?: string;
  readonly maxWidthPx?: number;
}

export interface UpgradeSubHintView {
  readonly text: string;
  readonly highlighted: boolean;
}

/**
 * Formats the Upgrade overlay sub-hint (`15px` CJK, default `<= 460px` centered inside 540px world).
 * During Tide-3 onboarding build-synergy drafts (`appliedUpgrades.length === 1`), highlights the
 * connection to the player's Tide-1 card immediately (even before hover / on touch where hover does
 * not exist), with strict 3-tier width fallback and zero PC keybind leakage in touch mode.
 */
export function formatUpgradeSubHint(input: FormatUpgradeSubHintInput): UpgradeSubHintView {
  const isTouchMode = input?.isTouchMode === true;
  const isFieldTuning = input?.isFieldTuning === true;
  const rawKeyHint = typeof input?.keyHintList === 'string' ? input.keyHintList.trim() : '';
  const safeKeyHint = rawKeyHint.length > 0 ? rawKeyHint : '1/2/3';
  const baselineText = isTouchMode
    ? isFieldTuning
      ? '轻点一张卡片挑选野战整备'
      : '轻点选卡 · 长按卡片查看精确数值'
    : isFieldTuning
      ? `点击卡片或按数字键 ${safeKeyHint} 挑选一项野战整备`
      : `点击或按 ${safeKeyHint} 选卡 · 悬停查看精确数值`;

  const hasDirectSynergy = input?.hasDirectSynergy === true;
  const hasSameArchetype = input?.hasSameArchetype === true;
  if (
    isFieldTuning ||
    input?.isOnboardingT3BuildLink !== true ||
    (!hasDirectSynergy && !hasSameArchetype)
  ) {
    return { text: baselineText, highlighted: false };
  }

  const safeOwnedName = typeof input.ownedCardName === 'string' ? input.ownedCardName.trim() : '';
  if (safeOwnedName.length === 0) {
    return { text: baselineText, highlighted: false };
  }

  const safeMaxWidthPx =
    input.maxWidthPx !== undefined && Number.isFinite(input.maxWidthPx) && input.maxWidthPx > 0
      ? input.maxWidthPx
      : UPGRADE_SUBHINT_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);
  const badge = hasDirectSynergy ? '协同' : '同系';
  const relation = hasDirectSynergy ? '联动' : '同流派';

  const tier1 = isTouchMode
    ? `亮标「${badge}」与「${safeOwnedName}」${relation} · 轻点选 / 长按看详情`
    : `亮标「${badge}」与「${safeOwnedName}」${relation} · 按 ${safeKeyHint} 选卡`;
  if (estimateCjkTenths(tier1, 150, 85) <= maxWidthTenths) {
    return { text: tier1, highlighted: true };
  }

  const tier2 = isTouchMode
    ? `亮标卡与「${safeOwnedName}」${relation} · 轻点选卡`
    : `亮标卡与「${safeOwnedName}」${relation} · 按 ${safeKeyHint} 选卡`;
  if (estimateCjkTenths(tier2, 150, 85) <= maxWidthTenths) {
    return { text: tier2, highlighted: true };
  }

  const tier3 = isTouchMode
    ? `亮标卡与首卡${relation} · 轻点选卡`
    : `亮标卡与首卡${relation} · 按 ${safeKeyHint} 选卡`;
  if (estimateCjkTenths(tier3, 150, 85) <= maxWidthTenths) {
    return { text: tier3, highlighted: true };
  }

  return { text: baselineText, highlighted: false };
}

/**
 * Pure presentation view-model for Armory top guidance copy and section header highlights.
 * Guides first-unlock players directly toward affordable gold tiles (especially Run-1 Lv.1 bonuses
 * tucked below 10 locked turrets/cards on 390x844 portrait screens) while preserving calm default
 * headers when Ash cannot afford anything or when spending is suppressed.
 */
export function computeArmoryGuidanceView(input: ArmoryGuidanceInput): ArmoryGuidanceView {
  const isFutureReadOnly = input.futureVersionConflict === true;
  const canSpend = !input.devCardsReadOnly && !isFutureReadOnly;
  const effTurrets = canSpend ? sanitizeFloorNonNegInt(input.affordableTurrets) : 0;
  const effCards = canSpend ? sanitizeFloorNonNegInt(input.affordableCards) : 0;
  const effBonuses = canSpend ? sanitizeFloorNonNegInt(input.affordableBonuses) : 0;
  const affordableTotal = effTurrets + effCards + effBonuses;

  const defaultTurretsHeaderText = input.isTouchMode
    ? '炮型装配 / 解锁（轻点切换或解锁）'
    : '炮型装配 / 解锁（数字键 1-6 或点击）';
  const defaultCardsHeaderText = '进阶规则卡（解锁后加入局内三选一卡池）';
  const defaultBonusesHeaderText = '永久改装（等级上限封顶）';

  const effectiveMidRunChanged = !input.isFromEndScreen && input.midRunChanged;
  const includeRecommendationField =
    input.lastDefeatCause !== undefined ||
    input.lastDefeatHadBoss !== undefined ||
    input.affordableBonusIds !== undefined;

  if (isFutureReadOnly || input.saveFailed || effectiveMidRunChanged || affordableTotal === 0) {
    let defaultNotice = isFutureReadOnly
      ? ARMORY_FUTURE_VERSION_READONLY_NOTICE
      : input.saveFailed
        ? '存档写入失败（可能处于无痕模式或空间不足）'
        : input.isTouchMode
          ? effectiveMidRunChanged
            ? '新装备/改装将于下局生效 · 轻点返回战斗'
            : '轻点炮型装配或试射 · 轻点解锁规则卡与改装'
          : input.isFromEndScreen
            ? '1-6/点击装炮 · 点击解锁规则卡与改装 · [Enter / Space / H] 出击'
            : effectiveMidRunChanged
              ? '新装备/改装将于下局生效 · [Esc] / [H] 返回战斗'
              : input.activeMidRunProgress
                ? '点击或按 1-6 装配炮型 · [Esc] / [H] 返回战斗'
                : '1-6/点击装炮 · [Enter / Space] 出击 · [Esc] / [H] 返回';

    if (
      !isFutureReadOnly &&
      affordableTotal === 0 &&
      !input.saveFailed &&
      !effectiveMidRunChanged &&
      !input.devCardsReadOnly &&
      input.nextCheapestUnlock !== null &&
      input.nextCheapestUnlock !== undefined &&
      typeof input.nextCheapestUnlock.name === 'string'
    ) {
      const trimmedName = input.nextCheapestUnlock.name.trim();
      const missingAsh = sanitizeFloorNonNegInt(input.nextCheapestUnlock.missingAsh);
      if (trimmedName.length > 0 && missingAsh >= 1) {
        const baseMilestoneNotice = `距「${trimmedName}」还差 ${missingAsh} 灰烬`;
        const hasLockedTurret = input.hasLockedTurret !== false;
        const previewSuffix = hasLockedTurret
          ? input.isTouchMode
            ? '轻点未解锁炮型试射'
            : '点击未解锁炮型试射'
          : input.isTouchMode
            ? '轻点「试射当前炮」试射'
            : '点「试射当前炮」试射';
        const fullCandidate = `${baseMilestoneNotice} · ${previewSuffix}`;
        if (estimateCjk12PxWidth(fullCandidate) <= ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX) {
          defaultNotice = fullCandidate;
        } else if (
          estimateCjk12PxWidth(baseMilestoneNotice) <= ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX
        ) {
          defaultNotice = baseMilestoneNotice;
        }
      }
    }

    return {
      hasActionableGuidance: false,
      affordableTotal,
      defaultNotice,
      noticeIsHighlighted: false,
      turretsHeaderText: defaultTurretsHeaderText,
      turretsHeaderColor: ARMORY_DEFAULT_TURRETS_HEADER_COLOR,
      cardsHeaderText: defaultCardsHeaderText,
      cardsHeaderColor: ARMORY_DEFAULT_CARDS_HEADER_COLOR,
      bonusesHeaderText: defaultBonusesHeaderText,
      bonusesHeaderColor: ARMORY_DEFAULT_BONUSES_HEADER_COLOR,
      ...(includeRecommendationField ? { recommendedBonus: null } : {}),
    };
  }

  const recommendedBonus = resolveRecommendedArmoryBonus({
    isFromEndScreen: input.isFromEndScreen,
    saveFailed: input.saveFailed,
    devCardsReadOnly: input.devCardsReadOnly,
    affordableBonuses: effBonuses,
    lastDefeatCause: input.lastDefeatCause,
    lastDefeatHadBoss: input.lastDefeatHadBoss,
    affordableBonusIds: input.affordableBonusIds,
  });

  let defaultNotice: string;
  if (effTurrets === 0 && effCards === 0 && effBonuses > 0) {
    defaultNotice = input.isTouchMode
      ? `▼ 下方永久改装可解锁 ${effBonuses} 项 · 轻点金框强化`
      : input.isFromEndScreen
        ? `▼ 下方永久改装可解锁 ${effBonuses} 项 · [Enter / Space / H] 出击`
        : `▼ 下方永久改装可解锁 ${effBonuses} 项 · [Esc] / [H] 返回`;
    if (recommendedBonus !== null) {
      const recBonusName = ARMORY_BONUS_DISPLAY_NAMES[recommendedBonus.bonusId];
      const recNoticeCandidate = input.isTouchMode
        ? `▼ ${recommendedBonus.reasonTag}推荐「${recBonusName}」· 轻点下方金框`
        : `▼ ${recommendedBonus.reasonTag}推荐「${recBonusName}」· 点击金框强化 · [Enter] 出击`;
      if (estimateCjk12PxWidth(recNoticeCandidate) <= ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX) {
        defaultNotice = recNoticeCandidate;
      }
    }
  } else if (effTurrets === 0 && effCards > 0) {
    defaultNotice = input.isTouchMode
      ? effBonuses > 0
        ? `▼ 下方规则卡 ${effCards} 项 · 改装 ${effBonuses} 项可解锁 · 轻点金框`
        : `▼ 下方规则卡可解锁 ${effCards} 项 · 轻点金框解锁`
      : input.isFromEndScreen
        ? `▼ 规则卡/改装可解锁 ${affordableTotal} 项 · [Enter / Space / H] 出击`
        : `▼ 规则卡/改装可解锁 ${affordableTotal} 项 · [Esc] / [H] 返回`;
  } else {
    defaultNotice = input.isTouchMode
      ? `★ 可解锁 ${affordableTotal} 项新武装（含 ${effTurrets} 门新炮）· 轻点金框`
      : input.isFromEndScreen
        ? `★ 可解锁 ${affordableTotal} 项新武装 · [Enter / Space / H] 出击`
        : `★ 可解锁 ${affordableTotal} 项新武装 · [Esc] / [H] 返回`;
  }

  const turretsHeaderText =
    effTurrets > 0
      ? input.isTouchMode
        ? `★ 炮型装配 · 可解锁 ${effTurrets} 门`
        : `★ 炮型装配（1-6 · 可解锁 ${effTurrets} 门）`
      : defaultTurretsHeaderText;
  const turretsHeaderColor =
    effTurrets > 0 ? ARMORY_ACTIONABLE_HEADER_COLOR : ARMORY_DEFAULT_TURRETS_HEADER_COLOR;

  const cardsHeaderText =
    effCards > 0
      ? `★ 进阶规则卡 · 可解锁 ${effCards} 项（入局内卡池）`
      : defaultCardsHeaderText;
  const cardsHeaderColor =
    effCards > 0 ? ARMORY_ACTIONABLE_HEADER_COLOR : ARMORY_DEFAULT_CARDS_HEADER_COLOR;

  const bonusesHeaderText =
    effBonuses > 0
      ? input.isTouchMode
        ? `▼ 永久改装 · 可解锁 ${effBonuses} 项（轻点金框）`
        : `▼ 永久改装 · 可解锁 ${effBonuses} 项（点击金框）`
      : defaultBonusesHeaderText;
  const bonusesHeaderColor =
    effBonuses > 0 ? ARMORY_ACTIONABLE_HEADER_COLOR : ARMORY_DEFAULT_BONUSES_HEADER_COLOR;

  return {
    hasActionableGuidance: true,
    affordableTotal,
    defaultNotice,
    noticeIsHighlighted: true,
    turretsHeaderText,
    turretsHeaderColor,
    cardsHeaderText,
    cardsHeaderColor,
    bonusesHeaderText,
    bonusesHeaderColor,
    ...(includeRecommendationField ? { recommendedBonus } : {}),
  };
}

function estimateCjk13PxTenths(text: string): number {
  return estimateCjkTenths(text, 130, 74);
}

/** Estimates rendered logical width (px) at 13px CJK font sizing (CJK > 0xff = 13px, ASCII = 7.4px). */
export function estimateCjk13PxWidth(text: string): number {
  return estimateCjk13PxTenths(text) / 10;
}

function fitTextToWidth13PxTenths(text: string, maxWidthTenths: number): string {
  return fitTextToWidthTenthsGeneric(text, maxWidthTenths, 130, 74);
}

function getRunStartLoadoutPriority(
  item: RunStartLoadoutChange,
  activeTurretId: TurretId | undefined,
): number {
  switch (item.kind) {
    case 'unlock_turret':
      return activeTurretId === undefined || item.id === activeTurretId ? 0 : 4;
    case 'equip_turret':
      return 1;
    case 'upgrade_bonus':
      return 2;
    case 'unlock_card':
      return 3;
  }
}

/**
 * Formats a concise, single-line Run-Start banner subtitle confirming newly unlocked or equipped
 * Armory items that are now live in this run (e.g. `新武装生效 · 壁垒补强 Lv.1（+6 耐久）`).
 * Returns `''` when no valid changes are pending.
 */
export function formatRunStartLoadoutCue(
  changes: readonly RunStartLoadoutChange[],
  options?: FormatRunStartLoadoutCueOptions,
): string {
  if (!Array.isArray(changes) || changes.length === 0) {
    return '';
  }
  const activeTurretId = options?.activeTurretId;
  const safeMaxWidthPx =
    options?.maxWidthPx !== undefined &&
    Number.isFinite(options.maxWidthPx) &&
    options.maxWidthPx > 0
      ? options.maxWidthPx
      : RUN_START_LOADOUT_CUE_MAX_WIDTH_PX;
  const maxWidthTenths = toMaxWidthTenths(safeMaxWidthPx);

  const deduped: RunStartLoadoutChange[] = [];
  const keyToIndex = new Map<string, number>();
  for (let i = 0; i < changes.length; i += 1) {
    const raw = changes[i];
    if (!raw || typeof raw.id !== 'string' || typeof raw.label !== 'string') {
      continue;
    }
    const id = raw.id.trim();
    const label = raw.label.trim();
    const shortLabel =
      typeof raw.shortLabel === 'string' && raw.shortLabel.trim().length > 0
        ? raw.shortLabel.trim()
        : label;
    if (id.length === 0 || label.length === 0) {
      continue;
    }
    if (raw.kind === 'equip_turret' && activeTurretId !== undefined && id !== activeTurretId) {
      continue;
    }
    const entry: RunStartLoadoutChange = { kind: raw.kind, id, label, shortLabel };
    const key = `${raw.kind}:${id}`;
    const existingIdx = keyToIndex.get(key);
    if (existingIdx !== undefined) {
      deduped[existingIdx] = entry;
    } else {
      keyToIndex.set(key, deduped.length);
      deduped.push(entry);
    }
  }

  // Avoid double-counting a turret that was both unlocked and selected in the same Armory visit
  const unlockedTurretIds = new Set<string>();
  for (let i = 0; i < deduped.length; i += 1) {
    if (deduped[i]!.kind === 'unlock_turret') {
      unlockedTurretIds.add(deduped[i]!.id);
    }
  }
  const filtered = deduped.filter(
    (item) => !(item.kind === 'equip_turret' && unlockedTurretIds.has(item.id)),
  );
  if (filtered.length === 0) {
    return '';
  }

  // Partition active changes from newly-unlocked turrets that are NOT currently equipped so
  // multi-item "新武装生效" banners never falsely claim an unequipped turret is active.
  const activeItems =
    activeTurretId !== undefined
      ? filtered.filter((item) => !(item.kind === 'unlock_turret' && item.id !== activeTurretId))
      : filtered;
  const displayItems = activeItems.length > 0 ? activeItems : filtered;

  const ordered = displayItems
    .map((item, idx) => ({ item, idx, prio: getRunStartLoadoutPriority(item, activeTurretId) }))
    .sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.idx - b.idx))
    .map((x) => x.item);

  const first = ordered[0]!;
  if (ordered.length === 1) {
    let singleText: string;
    switch (first.kind) {
      case 'unlock_turret':
        singleText =
          activeTurretId !== undefined && first.id !== activeTurretId
            ? `已解锁新炮 · ${first.label}`
            : `新炮型出战 · ${first.label}`;
        break;
      case 'equip_turret':
        singleText = `换装出战 · ${first.label}`;
        break;
      case 'upgrade_bonus':
        singleText = `新武装生效 · ${first.label}`;
        break;
      case 'unlock_card':
        singleText = `新规则卡入池 · ${first.label}`;
        break;
    }
    return fitTextToWidth13PxTenths(singleText, maxWidthTenths);
  }

  const allInactiveUnlockedTurrets =
    activeTurretId !== undefined &&
    ordered.every((item) => item.kind === 'unlock_turret' && item.id !== activeTurretId);
  const multiPrefix = allInactiveUnlockedTurrets ? '已解锁新炮' : '新武装生效';

  if (ordered.length === 2) {
    const second = ordered[1]!;
    const pairCandidate = `${multiPrefix} · ${first.shortLabel} + ${second.shortLabel}`;
    if (estimateCjk13PxTenths(pairCandidate) <= maxWidthTenths) {
      return pairCandidate;
    }
  }

  return fitTextToWidth13PxTenths(`${multiPrefix} · ${first.shortLabel} 等 ${ordered.length} 项`, maxWidthTenths);
}

export type ShowcaseActionKind = 'launch' | 'equip_and_launch' | 'unlock' | 'locked_insufficient';
export type ShowcaseActionLaunchTone = 'amber' | 'emerald' | 'muted' | 'danger';

export interface ShowcaseActionStateInput {
  readonly mode: 'unlock' | 'preview';
  readonly unlocked: boolean;
  readonly equipped: boolean;
  readonly ash: number;
  readonly cost: number;
  readonly activeMidRunProgress: boolean;
  readonly restartArmed: boolean;
  readonly readOnly?: boolean;
  /** When true, local storage holds a newer schema version so unlocking/equipping is blocked in read-only mode. */
  readonly futureVersionConflict?: boolean;
  /** When true, switches Showcase subtitle hint copy to mobile touch-swipe discoverability wording. */
  readonly isTouchMode?: boolean;
}

export interface ShowcaseActionState {
  readonly actionKind: ShowcaseActionKind;
  readonly badgeText: string;
  readonly badgeColor: string;
  readonly launchLabel: string;
  readonly launchTone: ShowcaseActionLaunchTone;
  readonly launchTextColor: string;
  readonly hintText: string;
  readonly hintColor: string;
}

/**
 * Pure deterministic presentation & action contract for the live 6-Turret Showcase modal.
 * Covers equipped launch, unlocked equip-and-launch, in-place affordable unlock, and locked try-before-you-buy preview.
 */
export function computeShowcaseActionState(input: ShowcaseActionStateInput): ShowcaseActionState {
  const ash = sanitizeFloorNonNegInt(input.ash);
  const cost = sanitizeFloorNonNegInt(input.cost);
  const unlocked = input.unlocked === true;
  const equipped = unlocked && input.equipped === true;
  const readOnly = input.readOnly === true;
  const futureVersionConflict = input.futureVersionConflict === true;
  const isTouchMode = input.isTouchMode === true;
  const activeMidRunProgress = input.activeMidRunProgress === true;
  const restartArmed = activeMidRunProgress && input.restartArmed === true;
  const canUnlockNow = !unlocked && !readOnly && !futureVersionConflict && ash >= cost;
  const missingAsh = Math.max(1, cost - ash);

  let badgeText: string;
  let badgeColor: string;
  if (futureVersionConflict && !equipped) {
    badgeText = '高版本只读 · 仅试射';
    badgeColor = '#fca5a5';
  } else if (unlocked && input.mode === 'unlock') {
    badgeText = '新炮解锁 · 实弹试射';
    badgeColor = '#fde047';
  } else if (unlocked) {
    badgeText = '实弹靶场预览';
    badgeColor = '#7dd3fc';
  } else if (readOnly) {
    badgeText = '未解锁试射 · 只读测试模式';
    badgeColor = '#cbd5e1';
  } else if (canUnlockNow) {
    badgeText = `未解锁试射 · 可解锁 (-${cost} 灰烬)`;
    badgeColor = '#fde047';
  } else {
    badgeText = `未解锁试射 · 还差 ${missingAsh} 灰烬`;
    badgeColor = '#cbd5e1';
  }

  let actionKind: ShowcaseActionKind;
  let launchLabel: string;
  let launchTone: ShowcaseActionLaunchTone;
  let launchTextColor: string;
  if (equipped) {
    actionKind = 'launch';
    launchLabel = activeMidRunProgress ? (restartArmed ? '确认重开' : '放弃重开') : '立即出击';
    launchTone = restartArmed ? 'danger' : 'amber';
    launchTextColor = '#0b0e14';
  } else if (futureVersionConflict) {
    actionKind = 'locked_insufficient';
    launchLabel = '高版本只读';
    launchTone = 'muted';
    launchTextColor = '#cbd5e1';
  } else if (unlocked) {
    actionKind = 'equip_and_launch';
    launchLabel = activeMidRunProgress ? (restartArmed ? '确认重开' : '装配并重开') : '装配并出击';
    launchTone = restartArmed ? 'danger' : 'amber';
    launchTextColor = '#0b0e14';
  } else if (readOnly) {
    actionKind = 'locked_insufficient';
    launchLabel = '测试模式只读';
    launchTone = 'muted';
    launchTextColor = '#cbd5e1';
  } else if (canUnlockNow) {
    actionKind = 'unlock';
    launchLabel = `解锁并试射 (-${cost})`;
    launchTone = 'emerald';
    launchTextColor = '#052e16';
  } else {
    actionKind = 'locked_insufficient';
    launchLabel = `还差 ${missingAsh} 灰烬`;
    launchTone = 'muted';
    launchTextColor = '#cbd5e1';
  }

  let hintText: string;
  let hintColor: string;
  if (futureVersionConflict && !equipped) {
    hintText = ARMORY_FUTURE_VERSION_READONLY_NOTICE;
    hintColor = '#fca5a5';
  } else if (unlocked) {
    hintText = isTouchMode
      ? '拖动靶道试射 · 下方左右滑切 6 门炮'
      : '拖动靶道试射 · 左右切炮可试射全部 6 门炮';
    hintColor = '#cbd5e1';
  } else if (readOnly) {
    hintText = isTouchMode
      ? '测试模式只读 · 下方左右滑试射 6 门炮'
      : '测试卡池模式不可消耗灰烬 · 仅限实弹试射';
    hintColor = '#cbd5e1';
  } else if (actionKind === 'unlock') {
    hintText = isTouchMode
      ? '灰烬充足！轻点左下角立即解锁并装配'
      : '灰烬充足！点左下角立即解锁并装配此炮';
    hintColor = '#6ee7b7';
  } else {
    hintText = isTouchMode
      ? '拖动靶道试射 · 下方左右滑逛全部 6 门炮'
      : '拖动靶道抢先试射 · 攒够灰烬即可解锁出战';
    hintColor = '#cbd5e1';
  }

  return {
    actionKind,
    badgeText,
    badgeColor,
    launchLabel,
    launchTone,
    launchTextColor,
    hintText,
    hintColor,
  };
}
