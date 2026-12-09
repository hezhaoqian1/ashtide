import { describe, expect, it } from 'vitest';
import { TURRETS } from '../src/data/turrets.ts';
import {
  MAX_SAFE_META_INT,
  type MetaLoadStatus,
  type MetaUnlockMilestones,
  type RunAshSettlement,
} from '../src/meta/types.ts';
import {
  ARMORY_FUTURE_VERSION_READONLY_NOTICE,
  ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
  SETTLEMENT_FUTURE_VERSION_NOTICE,
  SETTLEMENT_ROLL_DURATION_MS,
  buildRunSettlementViewState,
  computeArmoryGuidanceView,
  computeSettlementRollDisplay,
  estimateCjk12PxWidth,
  formatArmoryCardTileSubtext,
  formatArmoryHeaderStatus,
  formatArmoryMidRunEquippedNotice,
  formatArmoryMidRunReturnHint,
  formatArmoryPreviewActionHint,
  formatAshBreakdownText,
  formatBootSaveRecoveryNotice,
  isFutureVersionConflictError,
  type ArmoryGuidanceInput,
  type ArmoryHeaderStatusView,
} from '../src/game/settlementFlow.ts';

describe('U1a Settlement & Armory UX Polish Pure Helpers (src/game/settlementFlow.ts)', () => {
  describe('Future-version conflict detection & read-only constants', () => {
    it('detects canonical future_version_conflict error strings and rejects unrelated or mid-string values', () => {
      expect(isFutureVersionConflictError('future_version_conflict: schema v3 > v2')).toBe(true);
      expect(isFutureVersionConflictError('future_version_conflict: schema v99 > v2')).toBe(true);
      expect(isFutureVersionConflictError('future_version_conflict')).toBe(true);

      expect(isFutureVersionConflictError(undefined)).toBe(false);
      expect(isFutureVersionConflictError('')).toBe(false);
      expect(isFutureVersionConflictError('QuotaExceededError')).toBe(false);
      expect(isFutureVersionConflictError('SecurityError')).toBe(false);
      expect(isFutureVersionConflictError('wrapped: future_version_conflict: schema v3 > v2')).toBe(false);
      expect(isFutureVersionConflictError(' future_version_conflict')).toBe(false);
      expect(isFutureVersionConflictError(null as unknown as string | undefined)).toBe(false);
      expect(isFutureVersionConflictError(123 as unknown as string | undefined)).toBe(false);
    });

    it('exports exact player-facing future-version notices that fit safely without PC key leaks', () => {
      expect(ARMORY_FUTURE_VERSION_READONLY_NOTICE).toBe(
        '检测到更新版本存档，当前为只读保护 · 请刷新页面',
      );
      expect(SETTLEMENT_FUTURE_VERSION_NOTICE).toBe(
        '⚠ 检测到更新版本存档：当前只读保护，请刷新页面',
      );
      expect(estimateCjk12PxWidth(ARMORY_FUTURE_VERSION_READONLY_NOTICE)).toBeLessThanOrEqual(410);
      expect(ARMORY_FUTURE_VERSION_READONLY_NOTICE).not.toMatch(/\[Esc\]|\[H\]|\[R\]|\[Enter|点「/);
      expect(SETTLEMENT_FUTURE_VERSION_NOTICE).not.toMatch(/\[Esc\]|\[H\]|\[R\]|\[Enter|点「/);
    });
  });

  describe('computeArmoryGuidanceView futureVersionConflict suppression', () => {
    const baseInput: ArmoryGuidanceInput = {
      affordableTurrets: 2,
      affordableCards: 3,
      affordableBonuses: 4,
      isTouchMode: false,
      isFromEndScreen: true,
      midRunChanged: false,
      activeMidRunProgress: false,
      saveFailed: false,
      devCardsReadOnly: false,
    };

    it('suppresses spending & overrides saveFailed with read-only notice across desktop and touch modes', () => {
      const variants: readonly ArmoryGuidanceInput[] = [
        { ...baseInput, futureVersionConflict: true, saveFailed: true, isTouchMode: false },
        { ...baseInput, futureVersionConflict: true, saveFailed: false, isTouchMode: false },
        { ...baseInput, futureVersionConflict: true, saveFailed: true, isTouchMode: true },
        { ...baseInput, futureVersionConflict: true, saveFailed: false, isTouchMode: true },
        {
          ...baseInput,
          futureVersionConflict: true,
          saveFailed: true,
          midRunChanged: true,
          isFromEndScreen: false,
          activeMidRunProgress: true,
          devCardsReadOnly: true,
        },
      ];

      for (const variant of variants) {
        const view = computeArmoryGuidanceView(variant);
        expect(view.hasActionableGuidance).toBe(false);
        expect(view.affordableTotal).toBe(0);
        expect(view.noticeIsHighlighted).toBe(false);
        expect(view.defaultNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
        expect(view.defaultNotice).not.toContain('无痕模式');
        expect(view.turretsHeaderColor).toBe('#93c5fd');
        expect(view.cardsHeaderColor).toBe('#7cc7e8');
        expect(view.bonusesHeaderColor).toBe('#8fb88a');
        expect(view.turretsHeaderText).toBe(
          variant.isTouchMode
            ? '炮型装配 / 解锁（轻点切换或解锁）'
            : '炮型装配 / 解锁（数字键 1-6 或点击）',
        );
        expect(view.cardsHeaderText).toBe('进阶规则卡（解锁后加入局内三选一卡池）');
        expect(view.bonusesHeaderText).toBe('永久改装（等级上限封顶）');
      }
    });

    it('preserves 100% existing guidance & saveFailed behavior when futureVersionConflict is omitted or false', () => {
      const omitted = computeArmoryGuidanceView(baseInput);
      const explicitFalse = computeArmoryGuidanceView({
        ...baseInput,
        futureVersionConflict: false,
      });

      expect(omitted).toEqual(explicitFalse);
      expect(omitted.hasActionableGuidance).toBe(true);
      expect(omitted.affordableTotal).toBe(9);
      expect(omitted.noticeIsHighlighted).toBe(true);
      expect(omitted.turretsHeaderColor).toBe('#fbbf24');

      const saveFailedOnly = computeArmoryGuidanceView({
        ...baseInput,
        saveFailed: true,
        futureVersionConflict: false,
      });
      expect(saveFailedOnly.hasActionableGuidance).toBe(false);
      expect(saveFailedOnly.defaultNotice).toBe('存档写入失败（可能处于无痕模式或空间不足）');
      expect(saveFailedOnly.affordableTotal).toBe(9);
    });
  });

  describe('Boot save recovery banner & Armory header status formatter', () => {
    it('formats boot save recovery notices for all MetaLoadStatus values and unknown runtime strings', () => {
      expect(formatBootSaveRecoveryNotice('recovered_from_backup')).toBe(
        '主存档异常，已从备份自动恢复进度',
      );
      expect(formatBootSaveRecoveryNotice('repaired_corrupt')).toBe(
        '存档受损，已自动修复并尽力保留进度',
      );
      expect(formatBootSaveRecoveryNotice('migrated')).toBe(
        '已自动升级旧版存档，原有进度已保留',
      );
      expect(formatBootSaveRecoveryNotice('ok')).toBeNull();
      expect(formatBootSaveRecoveryNotice('fresh')).toBeNull();
      expect(formatBootSaveRecoveryNotice('unknown_status' as MetaLoadStatus)).toBeNull();
      expect(formatBootSaveRecoveryNotice('' as MetaLoadStatus)).toBeNull();
    });

    it('enforces priority: futureVersionConflict > saveFailed > latchedBootStatus > live status', () => {
      // Priority 1: futureVersionConflict beats everything
      expect(
        formatArmoryHeaderStatus('repaired_corrupt', {
          futureVersionConflict: true,
          saveFailed: true,
          latchedBootStatus: 'recovered_from_backup',
        }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '高版本只读', color: '#fca5a5' });

      // Priority 2: saveFailed beats latchedBootStatus and live status
      expect(
        formatArmoryHeaderStatus('recovered_from_backup', {
          futureVersionConflict: false,
          saveFailed: true,
          latchedBootStatus: 'repaired_corrupt',
        }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '保存失败', color: '#fca5a5' });

      // Priority 3: latchedBootStatus keeps recovery/repair/migrated visible when live status is ok or fresh
      expect(
        formatArmoryHeaderStatus('ok', { latchedBootStatus: 'recovered_from_backup' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '已从备份恢复', color: '#fbbf24' });
      expect(
        formatArmoryHeaderStatus('ok', { latchedBootStatus: 'repaired_corrupt' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '坏档已修复', color: '#fdba74' });
      expect(
        formatArmoryHeaderStatus('ok', { latchedBootStatus: 'migrated' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '存档已升级', color: '#93c5fd' });
      expect(
        formatArmoryHeaderStatus('fresh', { latchedBootStatus: 'repaired_corrupt' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '坏档已修复', color: '#fdba74' });
      expect(
        formatArmoryHeaderStatus('fresh', { latchedBootStatus: 'recovered_from_backup' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '已从备份恢复', color: '#fbbf24' });
      expect(
        formatArmoryHeaderStatus('fresh', { latchedBootStatus: 'migrated' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '存档已升级', color: '#93c5fd' });

      // Non-recovery latchedBootStatus does not override live fresh/ok
      expect(
        formatArmoryHeaderStatus('fresh', { latchedBootStatus: 'ok' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '新存档', color: '#fbbf24' });
      expect(
        formatArmoryHeaderStatus('fresh', { latchedBootStatus: null }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '新存档', color: '#fbbf24' });

      // Priority 4: live non-ok/non-fresh status takes precedence over stale latchedBootStatus
      expect(
        formatArmoryHeaderStatus('repaired_corrupt', { latchedBootStatus: 'migrated' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '坏档已修复', color: '#fdba74' });
      expect(
        formatArmoryHeaderStatus('recovered_from_backup', { latchedBootStatus: 'repaired_corrupt' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '已从备份恢复', color: '#fbbf24' });
      expect(
        formatArmoryHeaderStatus('migrated', { latchedBootStatus: 'recovered_from_backup' }),
      ).toEqual<ArmoryHeaderStatusView>({ label: '存档已升级', color: '#93c5fd' });
    });

    it('maps all 5 MetaLoadStatus values (plus defensive fallback) with width-safe <= 6 CJK char labels', () => {
      const directCases: ReadonlyArray<readonly [MetaLoadStatus, ArmoryHeaderStatusView]> = [
        ['fresh', { label: '新存档', color: '#fbbf24' }],
        ['migrated', { label: '存档已升级', color: '#93c5fd' }],
        ['recovered_from_backup', { label: '已从备份恢复', color: '#fbbf24' }],
        ['repaired_corrupt', { label: '坏档已修复', color: '#fdba74' }],
        ['ok', { label: '存档已载入', color: '#fbbf24' }],
      ];

      for (const [status, expected] of directCases) {
        const res = formatArmoryHeaderStatus(status);
        expect(res).toEqual(expected);
        expect(res.label.length).toBeLessThanOrEqual(6);
      }

      // Defensive fallback for unknown runtime string
      expect(formatArmoryHeaderStatus('corrupt_unknown' as MetaLoadStatus)).toEqual({
        label: '存档已载入',
        color: '#fbbf24',
      });

      // Verify all possible labels (including error overrides) fit <= 6 chars alongside max Ash display
      const allLabels = [
        ...directCases.map(([, v]) => v.label),
        formatArmoryHeaderStatus('ok', { futureVersionConflict: true }).label,
        formatArmoryHeaderStatus('ok', { saveFailed: true }).label,
      ];
      for (const label of allLabels) {
        expect(label.length).toBeLessThanOrEqual(6);
        expect(estimateCjk12PxWidth(`灰烬 1,000,000,000 · ${label}`)).toBeLessThanOrEqual(240);
      }
    });
  });

  describe('Touch-aware Armory action copy helpers', () => {
    it('eliminates [Esc], [H], and bare 点「 leaks in touch mode while matching desktop copy exactly', () => {
      const touchReturn = formatArmoryMidRunReturnHint(true);
      const desktopReturn = formatArmoryMidRunReturnHint(false);
      expect(touchReturn).toBe('轻点返回战斗');
      expect(touchReturn).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);
      expect(desktopReturn).toBe('[Esc] / [H] 返回战斗');

      const touchPreview = formatArmoryPreviewActionHint(true);
      const desktopPreview = formatArmoryPreviewActionHint(false);
      expect(touchPreview).toBe('轻点「试射当前炮」试射');
      expect(touchPreview).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);
      expect(desktopPreview).toBe('点「试射当前炮」试射');

      const touchEquipped = formatArmoryMidRunEquippedNotice('断脊', true);
      const desktopEquipped = formatArmoryMidRunEquippedNotice('断脊', false);
      expect(touchEquipped).toBe('已装配 断脊 · 新装备/改装将于下局生效 · 轻点返回战斗');
      expect(touchEquipped).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);
      expect(desktopEquipped).toBe('已装配 断脊 · 新装备/改装将于下局生效 · [Esc] / [H] 返回战斗');
    });

    it('keeps equipped notice width-safe for every canonical turret on both touch and desktop', () => {
      for (const turret of TURRETS) {
        for (const isTouchMode of [false, true]) {
          const notice = formatArmoryMidRunEquippedNotice(turret.name, isTouchMode);
          expect(estimateCjk12PxWidth(notice), notice).toBeLessThanOrEqual(
            ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
          );
          if (isTouchMode) {
            expect(notice).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);
          }
        }
      }
    });
  });

  describe('Numeric bound hardening ([0, MAX_SAFE_META_INT], NaN/Infinity/-0 sanitization)', () => {
    it('caps extreme finite 1e25 values at MAX_SAFE_META_INT in buildRunSettlementViewState & roll helpers', () => {
      const extremeSettlement: RunAshSettlement = {
        outcome: 'victory',
        finalTide: 1e25,
        kills: 1e25,
        tideAsh: 1e25,
        killAsh: 1e25,
        victoryBonusAsh: 1e25,
        salvageLevel: 1e25,
        salvageMultiplier: 1.5,
        totalAshEarned: 1e25,
        previousAsh: 1e25,
        newAshBalance: 1e25,
        isNewBestTide: true,
        prevBestTide: 10,
        newBestTide: 20,
      };
      const extremeMilestones: MetaUnlockMilestones = {
        affordableCount: 1e25,
        newlyAffordableCount: 1e25,
        affordableTurretNames: [],
        nextLockedTurret: null,
        nextCheapestUnlock: {
          kind: 'bonus',
          id: 'hull_reinforce',
          name: '防线加固',
          cost: 1e25,
          missingAsh: 1e25,
          progressRatio: 0.5,
        },
        unlockedTurretCount: 1,
        totalTurretCount: 6,
        unlockedCardCount: 0,
        totalUnlockableCardCount: 4,
        bonusLevelsEarned: 0,
        bonusLevelsTotal: 16,
      };

      const view = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'victory',
        tideReached: 1e25,
        kills: 1e25,
        scrap: 1e25,
        score: 1e25,
        runDurationMs: 120_000,
        settlement: extremeSettlement,
        milestones: extremeMilestones,
        fallbackAshBalance: 1e25,
        liveAshBalance: 1e25,
        elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      });

      expect(view.scrap).toBe(MAX_SAFE_META_INT);
      expect(view.score).toBe(MAX_SAFE_META_INT);
      expect(view.roll.tideReached).toBe(MAX_SAFE_META_INT);
      expect(view.roll.kills).toBe(MAX_SAFE_META_INT);
      expect(view.roll.ashEarned).toBe(MAX_SAFE_META_INT);
      expect(view.roll.ashBalance).toBe(MAX_SAFE_META_INT);
      expect(view.roll.previousAshBalance).toBe(MAX_SAFE_META_INT);
      expect(view.roll.targetAshBalance).toBe(MAX_SAFE_META_INT);
      expect(view.unlockTeaserText).toBe(`军械库有 ${MAX_SAFE_META_INT} 项新武装可解锁！`);

      const breakdown = formatAshBreakdownText(extremeSettlement);
      expect(breakdown).toContain(`潮次 +${MAX_SAFE_META_INT}`);
      expect(breakdown).toContain(`击杀 +${MAX_SAFE_META_INT}`);
      expect(breakdown).toContain(`通关 +${MAX_SAFE_META_INT}`);

      const subtext = formatArmoryCardTileSubtext({
        id: 'unknown-card',
        cost: 1e25,
        unlocked: false,
        summary: '测试',
      });
      expect(subtext).toContain(`${MAX_SAFE_META_INT}灰`);
    });

    it('sanitizes NaN, ±Infinity, -0, and negative values to +0 while preserving normal rounding in buildRunSettlementViewState', () => {
      const badValues = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, -42];
      for (const bad of badValues) {
        const badSettlement: RunAshSettlement = {
          outcome: 'defeat',
          finalTide: bad,
          kills: bad,
          tideAsh: bad,
          killAsh: bad,
          victoryBonusAsh: bad,
          salvageLevel: bad,
          salvageMultiplier: bad,
          totalAshEarned: bad,
          previousAsh: bad,
          newAshBalance: bad,
          isNewBestTide: false,
          prevBestTide: 0,
          newBestTide: 0,
        };
        const view = buildRunSettlementViewState({
          active: true,
          isStressMode: false,
          outcome: 'defeat',
          tideReached: bad,
          kills: bad,
          scrap: bad,
          score: bad,
          runDurationMs: bad,
          settlement: badSettlement,
          fallbackAshBalance: bad,
          liveAshBalance: bad,
          elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
        });

        expect(Object.is(view.scrap, 0)).toBe(true);
        expect(Object.is(view.score, 0)).toBe(true);
        expect(Object.is(view.runDurationMs, 0)).toBe(true);
        expect(Object.is(view.roll.tideReached, 0)).toBe(true);
        expect(Object.is(view.roll.kills, 0)).toBe(true);
        expect(Object.is(view.roll.ashEarned, 0)).toBe(true);
        expect(Object.is(view.roll.ashBalance, 0)).toBe(true);
        expect(Object.is(view.roll.previousAshBalance, 0)).toBe(true);
        expect(Object.is(view.roll.targetAshBalance, 0)).toBe(true);
      }

      // Normal rounding preserved
      const normalRoll = computeSettlementRollDisplay(null, 3.6, 12.4, SETTLEMENT_ROLL_DURATION_MS);
      expect(normalRoll.targetTideReached).toBe(4);
      expect(normalRoll.targetKills).toBe(12);
    });

    it('clamps extreme finite 1e25, NaN, ±Infinity, and -0 cleanly in computeArmoryGuidanceView', () => {
      const base: ArmoryGuidanceInput = {
        affordableTurrets: 0,
        affordableCards: 0,
        affordableBonuses: 0,
        isTouchMode: true,
        isFromEndScreen: true,
        midRunChanged: false,
        activeMidRunProgress: false,
        saveFailed: false,
        devCardsReadOnly: false,
      };

      const extreme = computeArmoryGuidanceView({
        ...base,
        affordableTurrets: 1e25,
        affordableCards: 1e25,
        affordableBonuses: 1e25,
      });
      expect(extreme.hasActionableGuidance).toBe(true);
      expect(extreme.affordableTotal).toBe(MAX_SAFE_META_INT);
      expect(extreme.turretsHeaderText).toBe(`★ 炮型装配 · 可解锁 ${MAX_SAFE_META_INT} 门`);
      expect(extreme.cardsHeaderText).toBe(`★ 进阶规则卡 · 可解锁 ${MAX_SAFE_META_INT} 项（入局内卡池）`);
      expect(extreme.bonusesHeaderText).toBe(`▼ 永久改装 · 可解锁 ${MAX_SAFE_META_INT} 项（轻点金框）`);

      const singleExtreme = computeArmoryGuidanceView({
        ...base,
        affordableBonuses: 1e25,
      });
      expect(singleExtreme.affordableTotal).toBe(MAX_SAFE_META_INT);
      expect(singleExtreme.defaultNotice).toContain(`${MAX_SAFE_META_INT}`);

      const invalid = computeArmoryGuidanceView({
        ...base,
        affordableTurrets: Number.NaN,
        affordableCards: Number.POSITIVE_INFINITY,
        affordableBonuses: -0,
      });
      expect(invalid.hasActionableGuidance).toBe(false);
      expect(Object.is(invalid.affordableTotal, 0)).toBe(true);

      const negInf = computeArmoryGuidanceView({
        ...base,
        affordableTurrets: Number.NEGATIVE_INFINITY,
        affordableCards: -5,
        affordableBonuses: -0.9,
      });
      expect(negInf.hasActionableGuidance).toBe(false);
      expect(Object.is(negInf.affordableTotal, 0)).toBe(true);

      // Normal flooring preserved
      const floored = computeArmoryGuidanceView({
        ...base,
        affordableTurrets: 0.9,
        affordableCards: 1.9,
        affordableBonuses: 2.7,
      });
      expect(floored.affordableTotal).toBe(3);
      expect(floored.cardsHeaderText).toContain('1 项');
      expect(floored.bonusesHeaderText).toContain('2 项');
    });
  });
});
