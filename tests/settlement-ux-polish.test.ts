import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRETS } from '../src/data/turrets.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_FUTURE_BACKUP_KEY,
  META_SAVE_KEY,
  calculateRunAshSettlement,
  computeMetaChecksum,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  loadMetaSave,
  MetaProgressionStore,
  migrateAndSanitizeMetaSave,
  saveMetaSave,
  type MetaBonusCatalogEntry,
  type MetaCardCatalogEntry,
  type StorageLike,
} from '../src/meta/index.ts';
import {
  MAX_SAFE_META_INT,
  type MetaLoadStatus,
  type MetaUnlockMilestones,
  type RunAshSettlement,
} from '../src/meta/types.ts';
import {
  ARMORY_PREVIEW_BTN,
  ARMORY_SHOWCASE_COLORS,
  SHOWCASE_ROSTER_STRIP_RECT,
} from '../src/game/armoryShowcaseRenderer.ts';
import { SHOWCASE_CLOSE_BTN, SHOWCASE_LAUNCH_BTN } from '../src/game/turretShowcase.ts';
import { COMBAT_A11Y_TOAST_Y } from '../src/game/onboardingTouchRenderer.ts';
import {
  ARMORY_FUTURE_VERSION_READONLY_NOTICE,
  ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
  SETTLEMENT_FUTURE_VERSION_NOTICE,
  SETTLEMENT_ROLL_DURATION_MS,
  buildRunSettlementViewState,
  computeArmoryGuidanceView,
  computeSettlementRollDisplay,
  computeShowcaseActionState,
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
import type { SimEvent, createSimState } from '../src/sim/index.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

// Lightweight headless Phaser mock matching tests/settlement-armory-flow.test.ts
const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();

    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }

    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }

    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }

    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 80;
    public height = 18;
    public fontSizePx = 14;
    public lineSpacing = 0;
    public readonly context: { measureText: (s: string) => { width: number } };
    public readonly style: {
      color: string;
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: {
        color?: string;
        fontSize?: string;
        lineSpacing?: number;
        wordWrap?: {
          readonly width?: number;
          readonly callback?: (text: string, textObj: unknown) => string;
        };
      },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = {
        color: style?.color ?? '#ffffff',
        wordWrap: style?.wordWrap,
      };
      if (style?.fontSize) {
        const parsed = Number.parseFloat(style.fontSize);
        if (Number.isFinite(parsed)) {
          this.fontSizePx = parsed;
        }
      }
      if (typeof style?.lineSpacing === 'number') {
        this.lineSpacing = style.lineSpacing;
      }
      this.context = {
        measureText: (s: string) => {
          let w = 0;
          for (let i = 0; i < s.length; i += 1) {
            const code = s.charCodeAt(i);
            w +=
              code > 0xff
                ? this.fontSizePx
                : code === 32
                  ? this.fontSizePx * 0.34
                  : this.fontSizePx * 0.6;
          }
          return { width: w };
        },
      };
    }

    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(size: number | string): this {
      const parsed = typeof size === 'number' ? size : Number.parseFloat(size);
      if (Number.isFinite(parsed)) {
        this.fontSizePx = parsed;
      }
      return this;
    }
    public setLineSpacing(v: number): this {
      this.lineSpacing = v;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(next?: { color?: string }): this {
      if (next?.color) {
        this.style.color = next.color;
      }
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = Object.assign(new Emitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public readonly cameras = {
      main: {
        width: 540,
        height: 960,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        centerOn: () => {},
        setScroll: () => {},
      },
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      image: () => new StubImage(),
      text: (
        x: number,
        y: number,
        text: string,
        style?: {
          color?: string;
          fontSize?: string;
          lineSpacing?: number;
          wordWrap?: {
            readonly width?: number;
            readonly callback?: (text: string, textObj: unknown) => string;
          };
        },
      ) => new StubText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number): StubKey => {
          const k = new StubKey();
          this.keysByCode.set(code, k);
          return k;
        },
        resetKeys: () => {},
      },
    });
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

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
      // scaled to actual armoryHeaderAsh 14px bold font against the 275px right-header slot budget
      const allLabels = [
        ...directCases.map(([, v]) => v.label),
        formatArmoryHeaderStatus('ok', { futureVersionConflict: true }).label,
        formatArmoryHeaderStatus('ok', { saveFailed: true }).label,
      ];
      for (const label of allLabels) {
        expect(label.length).toBeLessThanOrEqual(6);
        expect(
          estimateCjk12PxWidth(`灰烬 1,000,000,000 · ${label}`) * (14 / 12) * 1.06,
        ).toBeLessThanOrEqual(275);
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
      // Each per-category count caps at MAX_SAFE_META_INT (1_000_000_000), so affordableTotal === effTurrets + effCards + effBonuses === 3_000_000_000
      expect(extreme.affordableTotal).toBe(MAX_SAFE_META_INT * 3);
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

type U1bSceneAccess = InstanceType<typeof MockSceneBase> & {
  sim: ReturnType<typeof createSimState>;
  metaStoreRevision: number;
  latchedBootSaveStatus: MetaLoadStatus | null;
  bootRecoveryStatusAcknowledged: boolean;
  armoryOpen: boolean;
  armoryNotice: string;
  armoryMidRunRestartArmed: boolean;
  a11yToastMs: number;
  pointerDownLeft: boolean;
  settlementRollMs: number;
  hasSettledCurrentRun: boolean;
  lastRunSettlement: RunAshSettlement | null;
  lastRunSettlementNeedsReconcile: boolean;
  endCooldownMs: number;
  bannerTimerMs: number;
  frameShakeActive: boolean;
  pendingFrameShakeMag: number;
  pendingFrameShakeSuppressed: boolean;
  pendingFrameShakeFromBossDeath: boolean;
  freshHpTrailIdsScratch: Set<number>;
  aliveIdScratch: Set<number>;
  aliveProjIdScratchValid: boolean;
  sameTickFireRayCount: number;
  hasPreStepLaw3Hot: boolean;
  preStepLaw3HotBeforeTick: boolean;
  handledTurretHitAudioEventsScratch: SimEvent[];
  handledHitAudioEventsScratch: SimEvent[];
  hitBatchView: unknown[];
  killBatchView: unknown[];
  preStepProjectiles: Array<{ preHitIdsRef: readonly number[] | null }>;
  preStepProjById: Map<number, { preHitIdsRef: readonly number[] | null }>;
  preStepProjectileCount: number;
  climaxVictoryTriggeredThisRun: boolean;
  climaxVictoryOutro: {
    isHoldingSettlement: () => boolean;
  };
  bannerLabel: { text: string; visible: boolean };
  touchTracker: {
    onPointerDown: (ev: { pointerId: number; x: number; y: number; wasTouch: boolean; nowMs?: number }) => unknown;
    onPointerUp: (pointerId: number, nowMs?: number) => unknown;
    exitTouchModeOnMouse: (nowMs: number, minQuietMs?: number) => boolean;
    isTouchModeActive: () => boolean;
  };
  onboardingFlow: {
    recordHit: (kills?: number) => unknown;
  };
  turretShowcase: {
    isOpen: () => boolean;
  };
  a11yToastLabel: {
    text: string;
    visible: boolean;
    y: number;
    alpha: number;
    setVisible: (v: boolean) => unknown;
  };
  armoryHeaderAsh: { text: string; visible: boolean; style: { color: string } };
  armoryNoticeLabel: { text: string; visible: boolean; style: { color: string } };
  armoryProgressLabel: { text: string; visible: boolean; style: { color: string } };
  armoryTurretSlots: Array<{
    titleText: { text: string; visible: boolean; style: { color: string } };
    subText: { text: string; visible: boolean; style: { color: string } };
  }>;
  settlementBreakdownLabel: { text: string; visible: boolean; style: { color: string } };
  settlementNewBestLabel: { text: string; visible: boolean; style: { color: string } };
  settlementMilestoneLabel: { text: string; visible: boolean; style: { color: string } };
  overlayHint: { text: string; visible: boolean; style: { color: string } };
  overlayGfx: {
    fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => unknown;
  };
  showcaseHintLabel: { text: string; visible: boolean; style: { color: string } };
  recordOnboardingAim: (aimX: number, aimY: number) => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  settleRunOnce: (summary: { outcome: 'victory' | 'defeat'; finalTide: number; kills: number }) => RunAshSettlement | null;
  openArmory: (inputLockMs?: number) => void;
  closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
  closeArmoryAndLaunch: (fromPointerClick?: boolean) => void;
  requestArmoryLaunch: (fromPointerClick?: boolean) => void;
  handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
  handleArmoryCardAction: (entry: MetaCardCatalogEntry, slotIndex: number) => void;
  handleArmoryBonusAction: (entry: MetaBonusCatalogEntry, slotIndex: number) => void;
  handleArmoryClick: (px: number, py: number, isTouch?: boolean) => void;
  getArmoryTurretSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
  getArmoryCardSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
  getArmoryBonusSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
  renderOverlays: () => void;
};

describe('U1b Scene UX Integration (src/game/AshtideScene.ts)', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;
  let winListeners: Map<string, Set<(...args: unknown[]) => void>>;
  let docListeners: Map<string, Set<(...args: unknown[]) => void>>;
  let mockDoc: {
    hidden: boolean;
    addEventListener: (event: string, fn: (...args: unknown[]) => void) => void;
    removeEventListener: (event: string, fn: (...args: unknown[]) => void) => void;
  };
  let mockWin: {
    location: { search: string };
    localStorage: StorageLike;
    addEventListener: (event: string, fn: (...args: unknown[]) => void) => void;
    removeEventListener: (event: string, fn: (...args: unknown[]) => void) => void;
  };

  function makeV99Raw(ash: number): string {
    const payload = {
      ...migrateAndSanitizeMetaSave({ ash, unlockedTurretIds: ['ashrain'] }),
      schemaVersion: 99,
      futureRelics: ['tide-prism'],
    };
    return JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  }

  function makeV1Raw(ash: number): string {
    const payload = {
      schemaVersion: 1,
      ash,
      totalAshEarned: ash,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
      unlockedCardIds: [],
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
      stats: {
        runsCompleted: 1,
        victories: 0,
        bestTide: 3,
        totalKills: 40,
      },
    };
    return JSON.stringify({
      v: 1,
      checksum: computeMetaChecksum(payload),
      payload,
    });
  }

  beforeEach(() => {
    winListeners = new Map();
    docListeners = new Map();
    const memStorage = createMemoryStorage();
    mockWin = {
      location: { search: '' },
      localStorage: memStorage,
      addEventListener: (event, fn) => {
        let set = winListeners.get(event);
        if (!set) {
          set = new Set();
          winListeners.set(event, set);
        }
        set.add(fn);
      },
      removeEventListener: (event, fn) => {
        winListeners.get(event)?.delete(fn);
      },
    };
    mockDoc = {
      hidden: false,
      addEventListener: (event, fn) => {
        let set = docListeners.get(event);
        if (!set) {
          set = new Set();
          docListeners.set(event, set);
        }
        set.add(fn);
      },
      removeEventListener: (event, fn) => {
        docListeners.get(event)?.delete(fn);
      },
    };
    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
  });

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = origDocument;
    }
  });

  it('1. Latches boot recovered_from_backup / repaired_corrupt / migrated across frame-1 writes & Settlement, fires non-blocking boot toast, and clears only after Armory close', () => {
    // 1a. recovered_from_backup (corrupt primary + valid .bak)
    {
      const storage = createMemoryStorage();
      const validBackup = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 140,
            totalAshEarned: 140,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ashrain',
            onboarding: {
              completed: false,
              aimed: false,
              shiftedThrottle: false,
              pickedCard: false,
            },
          }),
        ),
      );
      storage.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      storage.setItem(META_SAVE_BACKUP_KEY, validBackup);
      mockWin.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;

      // Boot recovery toast fired immediately on a11yToastLabel (non-blocking, combat toast Y)
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('recovered_from_backup'));
      expect(s.a11yToastLabel.y).toBe(COMBAT_A11Y_TOAST_Y);
      expect(s.a11yToastMs).toBeGreaterThan(0);

      // Frame-1 onboarding aim + first hit write overwrites live store.getLoadStatus() -> 'ok'
      s.onboardingFlow.recordHit();
      s.recordOnboardingAim(200, 300);
      s.recordOnboardingAim(340, 260);
      expect(scene.getMetaStore().getState().onboarding.aimed).toBe(true);
      expect(scene.getMetaStore().getLoadStatus()).toBe('ok');

      // Also settle Run 1 -> live loadStatus remains 'ok'
      s.sim.kills = 35;
      s.sim.tide = 4;
      s.settleRunOnce({ outcome: 'defeat', finalTide: 4, kills: 35 });
      expect(scene.getMetaStore().getLoadStatus()).toBe('ok');

      // Open Armory mid-run first: latched recovery status MUST still surface in header!
      s.sim.phase = 'combat';
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

      // Arming mid-run restart (first requestArmoryLaunch keeps Armory open) MUST NOT clear latch prematurely
      s.requestArmoryLaunch(true);
      expect(s.armoryOpen).toBe(true);
      expect(s.armoryMidRunRestartArmed).toBe(true);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');

      // Closing Armory acknowledges & clears latch; re-opening shows live '存档已载入'
      s.closeArmoryResumeRun(true);
      expect(s.armoryOpen).toBe(false);
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

      s.events.emit('shutdown');
    }

    // 1b. repaired_corrupt (tampered/corrupt primary + corrupt backup)
    {
      const storage = createMemoryStorage();
      const tampered = JSON.stringify({
        v: 2,
        checksum: 'deadbeef',
        payload: migrateAndSanitizeMetaSave({
          ash: 220,
          totalAshEarned: 220,
          onboarding: {
            completed: false,
            aimed: false,
            shiftedThrottle: false,
            pickedCard: false,
          },
        }),
      });
      storage.setItem(META_SAVE_KEY, tampered);
      storage.setItem(META_SAVE_BACKUP_KEY, '{broken_bak');
      mockWin.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;

      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('repaired_corrupt'));
      // Write turns live loadStatus -> 'ok'
      scene.getMetaStore().markOnboardingProgress({ aimed: true });
      expect(scene.getMetaStore().getLoadStatus()).toBe('ok');

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('坏档已修复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fdba74');

      // Closing via closeArmoryAndLaunch acknowledges latch
      s.closeArmoryAndLaunch(false);
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('坏档已修复');

      s.events.emit('shutdown');
    }

    // 1c. migrated (v1 envelope -> v2 migration)
    {
      const storage = createMemoryStorage();
      storage.setItem(META_SAVE_KEY, makeV1Raw(95));
      mockWin.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;

      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('migrated'));
      // Any write (e.g., settleRun) turns live loadStatus -> 'ok' while latch keeps Armory badge visible
      scene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 3, kills: 20 });
      expect(scene.getMetaStore().getLoadStatus()).toBe('ok');

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已升级');
      expect(s.armoryHeaderAsh.style.color).toBe('#93c5fd');

      s.closeArmoryResumeRun(false);
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('存档已升级');

      s.events.emit('shutdown');
    }

    // 1d. Normal 'fresh' / 'ok' and read-only stress mode emit ZERO boot recovery toast
    {
      mockWin.localStorage = createMemoryStorage();
      const freshScene = new AshtideScene();
      freshScene.create();
      const sf = freshScene as unknown as U1bSceneAccess;
      expect(sf.a11yToastLabel.visible).toBe(false);
      expect(sf.a11yToastMs).toBe(0);
      sf.events.emit('shutdown');

      const okStorage = createMemoryStorage();
      saveMetaSave(okStorage, { ...createDefaultMetaSaveData(), ash: 50, totalAshEarned: 50 });
      mockWin.localStorage = okStorage;
      const okScene = new AshtideScene();
      okScene.create();
      const so = okScene as unknown as U1bSceneAccess;
      expect(so.a11yToastLabel.visible).toBe(false);
      expect(so.a11yToastMs).toBe(0);
      so.events.emit('shutdown');

      const stressStorage = createMemoryStorage();
      stressStorage.setItem(META_SAVE_KEY, '{corrupt');
      stressStorage.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify(createMetaSaveEnvelope(createDefaultMetaSaveData())),
      );
      mockWin.localStorage = stressStorage;
      mockWin.location.search = '?stress=50';
      const stressScene = new AshtideScene();
      stressScene.create();
      const ss = stressScene as unknown as U1bSceneAccess;
      expect(ss.a11yToastLabel.visible).toBe(false);
      expect(ss.a11yToastMs).toBe(0);
      ss.events.emit('shutdown');
      mockWin.location.search = '';
    }
  });

  it('2. Differentiates cross-tab future_version_conflict in Settlement & Armory and blocks phantom Ash spend on locked turrets/cards/bonuses', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });

    let blockWritesWithQuota = false;
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWritesWithQuota) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // First verify Settlement cache transitions cleanly from QuotaExceeded saveFailed -> futureVersionConflict
    blockWritesWithQuota = true;
    s.sim.phase = 'defeat';
    s.sim.tide = 6;
    s.sim.kills = 80;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 6,
      kills: 80,
      scrap: 120,
      score: 900,
      elapsedMs: 45_000,
    };
    s.settleRunOnce({ outcome: 'defeat', finalTide: 6, kills: 80 });
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.renderOverlays();
    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementBreakdownLabel.text).toBe('⚠ 存档写入失败：本局灰烬仅留当前会话');
    expect(s.settlementBreakdownLabel.style.color).toBe('#fca5a5');

    // Now Tab B upgrades schema to v99 while Quota is resolved
    blockWritesWithQuota = false;
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);

    // Settlement MUST invalidate cache and switch to SETTLEMENT_FUTURE_VERSION_NOTICE!
    s.renderOverlays();
    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementBreakdownLabel.text).toBe(SETTLEMENT_FUTURE_VERSION_NOTICE);
    expect(s.settlementBreakdownLabel.style.color).toBe('#fca5a5');
    expect(s.settlementBreakdownLabel.text).not.toContain('存档写入失败');

    // Open Armory -> Header shows 高版本只读, guidance shows ARMORY_FUTURE_VERSION_READONLY_NOTICE (NOT 无痕模式)
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('高版本只读');
    expect(s.armoryHeaderAsh.style.color).toBe('#fca5a5');
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).not.toContain('无痕模式');
    expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');
    expect(s.armoryProgressLabel.text).not.toContain('可解锁');

    // Snapshot store state before attempting locked purchases (Ash >= 400 so every item is nominally affordable!)
    const stateBefore = scene.getMetaStore().getState();
    expect(stateBefore.ash).toBeGreaterThanOrEqual(400);

    // Locked turret purchase (index 2 = mawbore, cost 120) -> BLOCKED, 0 Ash spent, 0 state mutation, 0 Showcase open
    s.handleArmoryTurretAction(2, true);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.turretShowcase.isOpen()).toBe(false);

    // Locked card purchase -> BLOCKED, 0 Ash spent, 0 state mutation
    const lockedCard = scene
      .getMetaStore()
      .getCatalogSnapshot()
      .cards.find((c) => !c.starter && !c.unlocked)!;
    expect(lockedCard).toBeDefined();
    s.handleArmoryCardAction(lockedCard, 0);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // Bonus upgrade purchase -> BLOCKED, 0 Ash spent, 0 state mutation
    const hullBonus = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
    expect(hullBonus.canAfford).toBe(true);
    s.handleArmoryBonusAction(hullBonus, 0);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // [U1b R2a P1-1] Unlocked non-selected turret (index 1 = ridgebreaker) -> BLOCKED under future_version_conflict!
    // Must NOT mutate selectedTurretId or queue select_turret in pendingMutations!
    s.handleArmoryTurretAction(1, true);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // Already-selected turret info + preview Showcase remain cleanly usable without generic 未能写入存档 copy
    s.handleArmoryTurretAction(0, true);
    expect(s.armoryNotice).not.toContain('未能写入存档');
    expect(s.armoryNotice).toContain('高版本只读');
    s.handleArmoryClick(
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      false,
    );
    expect(s.turretShowcase.isOpen()).toBe(true);
    s.renderOverlays();
    expect(s.showcaseHintLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // Backing v99 save remains untouched verbatim
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

    // When v99 clears back to valid v2, stale 高版本只读 notice clears & header recovers cleanly
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.armoryNotice).toBe('');

    // Direct handleArmoryBonusAction call right after a fresh v99 write (WITHOUT explicit prior syncFromStorage) STILL blocks!
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    const stateBeforeDirect = scene.getMetaStore().getState();
    const freshHullBonus = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
    s.handleArmoryBonusAction(freshHullBonus, 0);
    expect(scene.getMetaStore().getState()).toEqual(stateBeforeDirect);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);

    // [U1b R2a P1-1 resurrection check] Directly exercise selectTurret under active v99 conflict:
    // because selectTurret is blocked under v99 (0 pendingMutations), clearing backing storage +
    // firing pagehide MUST NOT resurrect Tab A's save back onto disk!
    s.handleArmoryTurretAction(1, true);
    expect(scene.getMetaStore().getState()).toEqual(stateBeforeDirect);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(backing.getItem(META_SAVE_KEY)).toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    // [U1b R2a P1-2] Transitioning from open Armory QuotaExceededError ('未能写入存档') -> v99 clears stale notice immediately
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    scene.getMetaStore().syncFromStorage();
    s.openArmory();
    blockWritesWithQuota = true;
    const bonusForQuota = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
    s.handleArmoryBonusAction(bonusForQuota, 0);
    s.renderOverlays();
    expect(s.armoryNotice).toContain('未能写入存档');
    expect(s.armoryNoticeLabel.text).toContain('未能写入存档');

    // Tab B now writes v99 while Armory is ALREADY open -> stale 未能写入存档 notice clears & read-only guidance surfaces!
    blockWritesWithQuota = false;
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(s.armoryNotice).toBe('');
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).not.toContain('未能写入存档');

    // [U1b NIT-1] Top-of-method store.syncFromStorage() in handleArmoryCardAction & handleArmoryBonusAction:
    // even already-unlocked cards / maxed bonuses detect a fresh v99 write without explicit prior syncFromStorage!
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      unlockedCardIds: [lockedCard.id],
      bonusLevels: { ...base.bonusLevels, hull_reinforce: 5 },
    });
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    const unlockedCardEntry = scene
      .getMetaStore()
      .getCatalogSnapshot()
      .cards.find((c) => c.id === lockedCard.id)!;
    const maxedBonusEntry = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
    expect(unlockedCardEntry.unlocked).toBe(true);
    expect(maxedBonusEntry.isMaxed).toBe(true);

    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    s.handleArmoryCardAction(unlockedCardEntry, 0);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);
    expect(s.armoryNotice).toContain('高版本只读');

    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      unlockedCardIds: [lockedCard.id],
      bonusLevels: { ...base.bonusLevels, hull_reinforce: 5 },
    });
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);

    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    s.handleArmoryBonusAction(maxedBonusEntry, 0);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);
    expect(s.armoryNotice).toContain('高版本只读');

    s.events.emit('shutdown');
  });

  it('3. Eliminates touch-mode [Esc], [H], and bare 点「 leaks in Armory turret action notices while keeping desktop copy identical', () => {
    const storage = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(storage, {
      ...base,
      ash: 300,
      totalAshEarned: 300,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    mockWin.localStorage = storage;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Enter active mid-run combat and activate touch mode
    s.sim.phase = 'combat';
    s.sim.kills = 12;
    s.touchTracker.onPointerDown({ pointerId: 1, x: 260, y: 400, wasTouch: true, nowMs: 1_000 });
    s.touchTracker.onPointerUp(1, 1_050);
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.openArmory();

    // Tap already-selected turret (ashrain) in touch mode -> '轻点「试射当前炮」试射', zero bare 点「 / [Esc] / [H]
    s.handleArmoryTurretAction(0, true);
    expect(s.armoryNotice).toContain(formatArmoryPreviewActionHint(true));
    expect(s.armoryNotice).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);

    // Tap unlocked ridgebreaker mid-run in touch mode -> '轻点返回战斗', zero [Esc] / [H] / bare 点「
    s.handleArmoryTurretAction(1, true);
    expect(s.armoryNotice).toBe(formatArmoryMidRunEquippedNotice('断脊', true));
    expect(s.armoryNotice).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);

    // Post-settlement non-pointer turret purchase in touch mode -> positive unlock+preview hints, zero bare 点「
    s.sim.phase = 'defeat';
    s.handleArmoryTurretAction(2, false); // mawbore (cost 120 -> 180 Ash left, affordableCount > 0)
    expect(s.armoryNotice).toContain('已解锁并装配');
    expect(s.armoryNotice).toContain(formatArmoryPreviewActionHint(true));
    expect(s.armoryNotice).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);

    // Switch back to desktop mode -> exact desktop strings preserved
    s.sim.phase = 'combat';
    s.sim.kills = 12;
    expect(s.touchTracker.exitTouchModeOnMouse(20_000)).toBe(true);
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    s.openArmory();

    // Already-selected turret (mawbore, index 2) in desktop mode -> '点「试射当前炮」试射'
    s.handleArmoryTurretAction(2, false);
    expect(s.armoryNotice).toContain(formatArmoryPreviewActionHint(false));
    expect(s.armoryNotice).not.toContain('轻点「试射当前炮」试射');

    // Mid-run equip unlocked ridgebreaker in desktop mode -> '[Esc] / [H] 返回战斗'
    s.handleArmoryTurretAction(1, false);
    expect(s.armoryNotice).toBe(formatArmoryMidRunEquippedNotice('断脊', false));

    s.events.emit('shutdown');

    // Exact-cost post-settlement touch purchases (0 Ash left, affordableCount === 0) -> ' · 轻点「出击」开战'
    {
      const exactBonusStorage = createMemoryStorage();
      saveMetaSave(exactBonusStorage, {
        ...base,
        ash: 20, // exact cost of hull_reinforce Lv.1 -> leaves 0 Ash (affordableCount === 0)
        totalAshEarned: 20,
      });
      mockWin.localStorage = exactBonusStorage;

      const exactBonusScene = new AshtideScene();
      exactBonusScene.create();
      const sb = exactBonusScene as unknown as U1bSceneAccess;
      sb.sim.phase = 'defeat';
      sb.touchTracker.onPointerDown({ pointerId: 2, x: 260, y: 400, wasTouch: true, nowMs: 1_000 });
      sb.touchTracker.onPointerUp(2, 1_050);
      expect(sb.touchTracker.isTouchModeActive()).toBe(true);
      sb.openArmory();

      const hullEntry = exactBonusScene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
      expect(hullEntry.nextCost).toBe(20);
      sb.handleArmoryBonusAction(hullEntry, 0);
      expect(exactBonusScene.getMetaStore().getState().ash).toBe(0);
      expect(sb.armoryNotice).toContain('已强化');
      expect(sb.armoryNotice).toContain(' · 轻点「出击」开战');
      expect(sb.armoryNotice).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);
      sb.events.emit('shutdown');
    }

    {
      const exactTurretStorage = createMemoryStorage();
      saveMetaSave(exactTurretStorage, {
        ...base,
        ash: 120, // exact cost of mawbore -> leaves 0 Ash (affordableCount === 0)
        totalAshEarned: 120,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      mockWin.localStorage = exactTurretStorage;

      const exactTurretScene = new AshtideScene();
      exactTurretScene.create();
      const st = exactTurretScene as unknown as U1bSceneAccess;
      st.sim.phase = 'defeat';
      st.touchTracker.onPointerDown({ pointerId: 3, x: 260, y: 400, wasTouch: true, nowMs: 1_000 });
      st.touchTracker.onPointerUp(3, 1_050);
      expect(st.touchTracker.isTouchModeActive()).toBe(true);
      st.openArmory();

      st.handleArmoryTurretAction(2, true); // mawbore (cost 120, touch tap)
      expect(exactTurretScene.getMetaStore().getState().ash).toBe(0);
      expect(st.armoryNotice).toContain('已解锁并装配');
      expect(st.armoryNotice).toContain(' · 轻点「出击」开战');
      expect(st.armoryNotice).not.toMatch(/\[Esc\]|\[H\]|(?<!轻)点「/);
      st.events.emit('shutdown');
    }
  });

  it('4. Flushes queued mutations on visibilitychange(hidden) and pagehide after transient QuotaExceededError and removes pagehide listener on shutdown', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 200,
      totalAshEarned: 200,
    });

    let blockWrites = true;
    let setItemCalls = 0;
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        setItemCalls += 1;
        if (blockWrites) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Listener registered on window
    expect(winListeners.get('pagehide')?.size ?? 0).toBe(1);
    expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(1);

    // 4a. Queue a mutation under QuotaExceededError -> recover quota -> visibilitychange(hidden) flushes cleanly!
    const hullRes = scene.getMetaStore().purchaseBonus('hull_reinforce'); // -20 -> 180 in RAM
    expect(hullRes.ok).toBe(true);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(loadMetaSave(backing).data.bonusLevels.hull_reinforce).toBe(0);
    expect(loadMetaSave(backing).data.ash).toBe(200);

    blockWrites = false;
    s.pointerDownLeft = true;
    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(loadMetaSave(backing).data.bonusLevels.hull_reinforce).toBe(1);
    expect(loadMetaSave(backing).data.ash).toBe(180);

    // 4b. Queue another mutation under QuotaExceededError -> recover quota -> pagehide flushes cleanly!
    blockWrites = true;
    const barrelRes = scene.getMetaStore().purchaseBonus('barrel_calibration');
    expect(barrelRes.ok).toBe(true);
    expect(barrelRes.costSpent).toBeGreaterThan(0);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(loadMetaSave(backing).data.bonusLevels.barrel_calibration).toBe(0);
    expect(loadMetaSave(backing).data.ash).toBe(180);

    blockWrites = false;
    s.pointerDownLeft = true;
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(loadMetaSave(backing).data.bonusLevels.barrel_calibration).toBe(1);
    expect(loadMetaSave(backing).data.ash).toBe(180 - barrelRes.costSpent);

    // 4c. Healthy state (isMetaSaveFailed() === false): pagehide resets held inputs with ZERO disk writes & 0 revision bumps
    const revHealthy = s.metaStoreRevision;
    const writesBeforeHealthyHide = setItemCalls;
    s.pointerDownLeft = true;
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(s.metaStoreRevision).toBe(revHealthy);
    expect(setItemCalls).toBe(writesBeforeHealthyHide);

    // 4d. Shutdown cleans up pagehide & visibilitychange listeners with zero leaks
    s.events.emit('shutdown');
    expect(winListeners.get('pagehide')?.size ?? 0).toBe(0);
    expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
  });

  it('5. Fires delayed readError boot recovery toast & Armory badge exactly once via getLastRecoveredLoadStatus(), never re-latches after Armory close, and clears pre-create resetForTesting() latch', () => {
    // 5a. Boot under transient SecurityError while disk has corrupt primary + valid .bak
    {
      const backing = createMemoryStorage();
      const validBackup = JSON.stringify(
        createMetaSaveEnvelope(
          migrateAndSanitizeMetaSave({
            ash: 140,
            totalAshEarned: 140,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ashrain',
          }),
        ),
      );
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, validBackup);

      let blockReadsWithSecurityError = true;
      mockWin.localStorage = {
        getItem: (k) => {
          if (blockReadsWithSecurityError) {
            throw new DOMException('Blocked by sandbox', 'SecurityError');
          }
          return backing.getItem(k);
        },
        setItem: (k, v) => {
          if (blockReadsWithSecurityError) {
            throw new DOMException('Blocked by sandbox', 'SecurityError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;

      // Under initial SecurityError: no recovery toast yet
      expect(s.a11yToastLabel.visible).toBe(false);
      expect(s.a11yToastMs).toBe(0);
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

      // Clear SecurityError -> syncFromStorage() recovers from .bak and heals disk -> live loadStatus becomes 'ok'!
      blockReadsWithSecurityError = false;
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLoadStatus()).toBe('ok');
      expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(scene.getMetaStore().getState().ash).toBe(140);

      // Recovery toast fired immediately via sticky getLastRecoveredLoadStatus()
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toContain('已从备份自动恢复进度');
      expect(s.a11yToastMs).toBeGreaterThan(0);

      // Armory header displays latched '已从备份恢复' until Armory closes
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

      // Subsequent syncFromStorage() while toast already dismissed MUST NOT double-toast
      s.a11yToastMs = 0;
      s.a11yToastLabel.setVisible(false);
      saveMetaSave(backing, {
        ...migrateAndSanitizeMetaSave(scene.getMetaStore().getState()),
        ash: 165,
        totalAshEarned: 165,
      });
      scene.getMetaStore().syncFromStorage();
      expect(s.a11yToastLabel.visible).toBe(false);
      expect(s.a11yToastMs).toBe(0);

      // Closing Armory acknowledges & clears latch permanently for this scene
      s.closeArmoryResumeRun(true);

      // Another syncFromStorage() with external change (triggering store.subscribe) MUST NOT re-latch or double-toast!
      saveMetaSave(backing, {
        ...migrateAndSanitizeMetaSave(scene.getMetaStore().getState()),
        ash: 210,
        totalAshEarned: 210,
      });
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getState().ash).toBe(210);
      expect(s.a11yToastLabel.visible).toBe(false);
      expect(s.a11yToastMs).toBe(0);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

      s.events.emit('shutdown');
    }

    // 5b. [U1b NIT-2] Pre-create() getMetaStore() + resetForTesting({ ash: 50 }) clears stale latchedBootSaveStatus
    {
      const storage = createMemoryStorage();
      storage.setItem(META_SAVE_KEY, '{corrupt_primary');
      storage.setItem(
        META_SAVE_BACKUP_KEY,
        JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 90, totalAshEarned: 90 }))),
      );
      mockWin.localStorage = storage;

      const scene = new AshtideScene();
      const store = scene.getMetaStore();
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');

      store.resetForTesting({ ash: 50, totalAshEarned: 50 });
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLoadStatus()).toBe('ok');

      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.a11yToastLabel.visible).toBe(false);
      expect(s.a11yToastMs).toBe(0);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

      s.events.emit('shutdown');
    }
  });

  it('6. Isolates throwing syncFromStorage inside pagehide / visibilitychange and survives SSR/Node undefined window & document', () => {
    // 6a. Throwing syncFromStorage during pagehide / visibilitychange(hidden & visible) must never throw
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, { ...createDefaultMetaSaveData(), ash: 100, totalAshEarned: 100 });
      let blockWrites = true;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;

      // Put store into saveFailed state so pagehide & hidden visibilitychange attempt last-chance flush
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

      const syncSpy = vi
        .spyOn(scene.getMetaStore(), 'syncFromStorage')
        .mockImplementation(() => {
          throw new Error('unexpected storage failure during unload');
        });

      s.pointerDownLeft = true;
      for (const fn of winListeners.get('pagehide') ?? []) {
        expect(() => fn()).not.toThrow();
      }
      expect(s.pointerDownLeft).toBe(false);
      expect(syncSpy).toHaveBeenCalledTimes(1);

      s.pointerDownLeft = true;
      mockDoc.hidden = true;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        expect(() => fn()).not.toThrow();
      }
      expect(s.pointerDownLeft).toBe(false);
      expect(syncSpy).toHaveBeenCalledTimes(2);

      mockDoc.hidden = false;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        expect(() => fn()).not.toThrow();
      }
      expect(syncSpy).toHaveBeenCalledTimes(3);

      blockWrites = false;
      syncSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // 6b. SSR/Node environment with window & document undefined must construct, create, and shutdown cleanly
    {
      delete (globalThis as Record<string, unknown>).window;
      delete (globalThis as Record<string, unknown>).document;

      const ssrScene = new AshtideScene();
      expect(() => ssrScene.create()).not.toThrow();
      const s = ssrScene as unknown as U1bSceneAccess;
      expect(() => s.events.emit('shutdown')).not.toThrow();
    }
  });

  it('7. Makes 0 calls to hasPendingRunSettlementReconciliation() across 60 steady post-roll Settlement frames under persistent SecurityError', () => {
    const backing = createMemoryStorage();
    saveMetaSave(backing, {
      ...createDefaultMetaSaveData(),
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 2,
      },
    });

    let blockReads = true;
    mockWin.localStorage = {
      getItem: (k) => {
        if (blockReads) {
          throw new DOMException('Blocked by sandbox', 'SecurityError');
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => {
        if (blockReads) {
          throw new DOMException('Blocked by sandbox', 'SecurityError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Trigger defeat + run_end under persistent SecurityError -> pending reconciliation queued
    s.sim.phase = 'defeat';
    s.sim.tide = 4;
    s.sim.kills = 45;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 4,
      kills: 45,
      scrap: 90,
      score: 750,
      elapsedMs: 32_000,
    };
    s.consumeSimEvents([
      { type: 'run_end', tick: 420, outcome: 'defeat', finalTide: 4, kills: 45, score: 750 },
    ]);
    expect(scene.getMetaStore().hasPendingRunSettlementReconciliation()).toBe(true);

    // Advance past SETTLEMENT_ROLL_DURATION_MS so Settlement enters steady post-roll state
    let t = 1_000;
    while (s.settlementRollMs < SETTLEMENT_ROLL_DURATION_MS) {
      t += 50;
      scene.update(t, 50);
    }
    // One extra frame so steady post-roll cache is warmed
    t += 16.67;
    scene.update(t, 16.67);

    const reconcileSpy = vi.spyOn(
      scene.getMetaStore(),
      'hasPendingRunSettlementReconciliation',
    );
    for (let f = 0; f < 60; f += 1) {
      t += 16.67;
      scene.update(t, 16.67);
    }
    expect(reconcileSpy).toHaveBeenCalledTimes(0);

    // Sanity check: clearing SecurityError & syncing still reconciles Settlement cleanly
    reconcileSpy.mockRestore();
    blockReads = false;
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().hasPendingRunSettlementReconciliation()).toBe(false);
    expect(scene.getRunSettlementViewState()?.roll.ashBalance).toBeGreaterThan(200);

    s.events.emit('shutdown');
  });

  it('8. Blocks visibilitychange(hidden) and pagehide unload flushes under active future_version_conflict even when pendingMutations is non-empty (zero save resurrection)', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Tab B upgrades disk to v99 -> Tab A enters future_version_conflict
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);

    // Queue pendingMutations under active future_version_conflict via settleRunOnce + markOnboardingProgress
    s.sim.phase = 'defeat';
    s.sim.tide = 5;
    s.sim.kills = 40;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 5,
      kills: 40,
      scrap: 80,
      score: 650,
      elapsedMs: 30_000,
    };
    const settlement = s.settleRunOnce({ outcome: 'defeat', finalTide: 5, kills: 40 });
    expect(settlement).not.toBeNull();
    scene.getMetaStore().markOnboardingProgress({ aimed: true });
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

    // User/Tab B clears both keys WITHOUT any intermediate v2 flush
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);

    // visibilitychange(hidden) MUST reset held inputs WITHOUT resurrecting cleared storage
    s.pointerDownLeft = true;
    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(backing.getItem(META_SAVE_KEY)).toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    // pagehide MUST also reset held inputs WITHOUT resurrecting cleared storage
    s.pointerDownLeft = true;
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(backing.getItem(META_SAVE_KEY)).toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    // Returning to foreground tab (visibilitychange with hidden=false) STILL calls syncFromStorage()
    const syncSpy = vi.spyOn(scene.getMetaStore(), 'syncFromStorage');
    mockDoc.hidden = false;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    expect(syncSpy).toHaveBeenCalledTimes(1);
    syncSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('9. Mutes unlocked non-selected turret slot copy & color under future_version_conflict on desktop & touch while keeping normal and devCardsReadOnly copy unchanged', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Trigger v99 future_version_conflict
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);

    // Desktop under v99: selected slot 0 stays active green; unlocked non-selected slot 1 is muted read-only
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryTurretSlots[0]!.subText.text).toBe('已装配出战');
    expect(s.armoryTurretSlots[0]!.subText.style.color).toBe('#4ade80');
    expect(s.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 高版本只读');
    expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#94a3b8');

    // Touch under v99: slot 1 STILL shows muted read-only copy
    s.touchTracker.onPointerDown({ pointerId: 1, x: 260, y: 400, wasTouch: true, nowMs: 1_000 });
    s.touchTracker.onPointerUp(1, 1_050);
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.renderOverlays();
    expect(s.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 高版本只读');
    expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#94a3b8');

    // Clear v99 back to valid v2 -> slot 1 restores active blue copy for both touch & desktop
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);

    s.renderOverlays();
    expect(s.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 轻点装配');
    expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#93c5fd');

    expect(s.touchTracker.exitTouchModeOnMouse(20_000)).toBe(true);
    s.renderOverlays();
    expect(s.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 点击装配');
    expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#93c5fd');

    s.events.emit('shutdown');

    // devCardsReadOnly (?cards=all) keeps unlocked non-selected turrets active blue since equipping stays allowed
    mockWin.location.search = '?cards=all';
    const devScene = new AshtideScene();
    devScene.create();
    const sd = devScene as unknown as U1bSceneAccess;
    sd.openArmory();
    sd.renderOverlays();
    expect(sd.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 点击装配');
    expect(sd.armoryTurretSlots[1]!.subText.style.color).toBe('#93c5fd');
    sd.touchTracker.onPointerDown({ pointerId: 2, x: 260, y: 400, wasTouch: true, nowMs: 1_000 });
    sd.touchTracker.onPointerUp(2, 1_050);
    sd.renderOverlays();
    expect(sd.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 轻点装配');
    expect(sd.armoryTurretSlots[1]!.subText.style.color).toBe('#93c5fd');
    sd.events.emit('shutdown');
    mockWin.location.search = '';
  });

  it('10. Preserves latchedBootSaveStatus when Armory closes while header is occluded by future_version_conflict or saveFailed, and acknowledges it once visible', () => {
    // 10a. Occluded by cross-tab v99 future_version_conflict
    {
      const backing = createMemoryStorage();
      const recoveredData = migrateAndSanitizeMetaSave({
        ash: 140,
        totalAshEarned: 140,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Cross-tab v99 conflict occludes Armory header with '高版本只读'
      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      scene.getMetaStore().syncFromStorage();
      expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(
        true,
      );

      // Open & close via closeArmoryResumeRun while occluded -> latch MUST be preserved
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('高版本只读');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Open & close via closeArmoryAndLaunch while still occluded -> latch MUST STILL be preserved
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('高版本只读');
      s.closeArmoryAndLaunch(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Clear v99 back to valid v2 -> re-opening Armory surfaces '已从备份恢复', and closing now acknowledges it!
      saveMetaSave(backing, recoveredData);
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
      s.events.emit('shutdown');
    }

    // 10b. Occluded by saveFailed (QuotaExceededError)
    {
      const backing = createMemoryStorage();
      const recoveredData = migrateAndSanitizeMetaSave({
        ash: 140,
        totalAshEarned: 140,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

      // Trigger QuotaExceededError so header is occluded by '保存失败'
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
      expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(
        false,
      );

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('保存失败');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('保存失败');
      s.closeArmoryAndLaunch(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Recover writes -> Armory shows '已从备份恢复', and closeArmoryAndLaunch acknowledges it!
      blockWrites = false;
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

      s.closeArmoryAndLaunch(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
      s.events.emit('shutdown');
    }
  });

  it('11. Preserves occluded boot recovery badge on ARMORY_RESUME_BTN click when pre-close syncFromStorage() heals v99 conflict', () => {
    const ARMORY_RESUME_CENTER = { x: 30 + 70, y: 788 + 24 };
    const backing = createMemoryStorage();
    const recoveredData = migrateAndSanitizeMetaSave({
      ash: 140,
      totalAshEarned: 140,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Trigger v99 future_version_conflict so Armory header renders '高版本只读'
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(
      true,
    );

    s.sim.phase = 'combat';
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('高版本只读');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

    // Restore valid v2 on disk WITHOUT syncing or rendering another frame, then click ARMORY_RESUME_BTN
    saveMetaSave(backing, recoveredData);
    s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Re-open Armory & render -> player finally sees '已从备份恢复'; clicking ARMORY_RESUME_BTN now acknowledges it
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
    expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

    s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);

    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('存档已载入');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
    s.events.emit('shutdown');
  });

  it('12. Preserves occluded boot recovery badge on ARMORY_MIDRUN_LAUNCH_BTN & ARMORY_LAUNCH_BTN click when pre-close syncFromStorage() clears QuotaExceededError', () => {
    const ARMORY_LAUNCH_CENTER = { x: 90 + 180, y: 788 + 24 };
    const ARMORY_MIDRUN_LAUNCH_CENTER = { x: 190 + 160, y: 788 + 24 };
    const backing = createMemoryStorage();
    const recoveredData = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));

    let blockWrites = false;
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // First verify ARMORY_MIDRUN_LAUNCH_BTN while occluded by QuotaExceededError
    blockWrites = true;
    scene.getMetaStore().purchaseBonus('hull_reinforce');
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

    s.sim.phase = 'combat';
    s.sim.tide = 1;
    s.sim.kills = 0;
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('保存失败');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

    // Clear quota WITHOUT syncing or rendering another frame, then click ARMORY_MIDRUN_LAUNCH_BTN
    blockWrites = false;
    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Now verify post-settlement ARMORY_LAUNCH_BTN (sim.phase === 'defeat') under the same occluded-then-healed flow
    blockWrites = true;
    scene.getMetaStore().purchaseBonus('barrel_calibration');
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

    s.sim.phase = 'defeat';
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('保存失败');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

    blockWrites = false;
    s.handleArmoryClick(ARMORY_LAUNCH_CENTER.x, ARMORY_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Re-open Armory & render unoccluded -> header shows '已从备份恢复'; clicking ARMORY_LAUNCH_BTN now acknowledges it
    s.sim.phase = 'defeat';
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
    expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

    s.handleArmoryClick(ARMORY_LAUNCH_CENTER.x, ARMORY_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);

    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('存档已载入');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
    s.events.emit('shutdown');
  });

  it('13. Preserves unseen boot recovery badge when launching from TurretShowcase (SHOWCASE_LAUNCH_BTN & Enter) after storage heals while header is hidden', () => {
    const ARMORY_PREVIEW_CENTER = {
      x: ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      y: ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    };
    const SHOWCASE_LAUNCH_CENTER = {
      x: SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
      y: SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
    };
    const backing = createMemoryStorage();
    const recoveredData = migrateAndSanitizeMetaSave({
      ash: 140,
      totalAshEarned: 140,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    const v99Raw = makeV99Raw(999);

    // Subcase (i): storage heals on disk WITHOUT prior sync while Showcase is open -> SHOWCASE_LAUNCH_BTN click
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    s.sim.phase = 'defeat';
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('高版本只读');

    s.handleArmoryClick(ARMORY_PREVIEW_CENTER.x, ARMORY_PREVIEW_CENTER.y, false);
    expect(s.turretShowcase.isOpen()).toBe(true);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.visible).toBe(false);

    saveMetaSave(backing, recoveredData);
    s.handleArmoryClick(SHOWCASE_LAUNCH_CENTER.x, SHOWCASE_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.turretShowcase.isOpen()).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Subcase (ii): storage heals AND syncFromStorage() runs while Showcase is still open -> SHOWCASE_LAUNCH_BTN click
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    s.sim.phase = 'defeat';
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('高版本只读');

    s.handleArmoryClick(ARMORY_PREVIEW_CENTER.x, ARMORY_PREVIEW_CENTER.y, false);
    expect(s.turretShowcase.isOpen()).toBe(true);
    s.renderOverlays();

    saveMetaSave(backing, recoveredData);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.visible).toBe(false);

    s.handleArmoryClick(SHOWCASE_LAUNCH_CENTER.x, SHOWCASE_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.turretShowcase.isOpen()).toBe(false);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Subcase (iii): storage heals & syncs while Showcase is open -> keyboard [Enter] launch MUST also preserve latch
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    s.sim.phase = 'defeat';
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('高版本只读');

    s.handleArmoryClick(ARMORY_PREVIEW_CENTER.x, ARMORY_PREVIEW_CENTER.y, false);
    expect(s.turretShowcase.isOpen()).toBe(true);
    s.renderOverlays();

    saveMetaSave(backing, recoveredData);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.turretShowcase.isOpen()).toBe(false);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Finally: open Armory unoccluded & render ('已从备份恢复' IS seen) -> open Showcase -> launch NOW acknowledges!
    s.sim.phase = 'defeat';
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
    expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

    s.handleArmoryClick(ARMORY_PREVIEW_CENTER.x, ARMORY_PREVIEW_CENTER.y, false);
    expect(s.turretShowcase.isOpen()).toBe(true);
    s.renderOverlays();

    s.handleArmoryClick(SHOWCASE_LAUNCH_CENTER.x, SHOWCASE_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);

    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('存档已载入');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
    s.events.emit('shutdown');
  });

  it('14. [P2-1] Does not acknowledge a newly latched recovered_from_backup triggered by handleArmoryClick syncFromStorage() from a healthy open Armory', () => {
    const ARMORY_RESUME_CENTER = { x: 30 + 70, y: 788 + 24 };
    const ARMORY_LAUNCH_CENTER = { x: 90 + 180, y: 788 + 24 };

    // 14a. Healthy open Armory -> primary corrupted on disk with valid .bak -> click ARMORY_RESUME_BTN
    {
      const backing = createMemoryStorage();
      const healthyData = migrateAndSanitizeMetaSave({
        ash: 140,
        totalAshEarned: 140,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      saveMetaSave(backing, healthyData);
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      s.sim.phase = 'combat';
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

      // Primary becomes corrupted on disk while valid .bak remains intact
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_mid_session');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(healthyData)));

      // Click ARMORY_RESUME_BTN: pre-close syncFromStorage() recovers & newly latches 'recovered_from_backup';
      // because '已从备份恢复' was NEVER rendered in this Armory session, closing MUST preserve the latch!
      s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Re-opening Armory renders '已从备份恢复', and closing afterward NOW acknowledges it
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');

      s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);
      s.events.emit('shutdown');
    }

    // 14b. Same P2-1 scenario closing via post-settlement ARMORY_LAUNCH_BTN
    {
      const backing = createMemoryStorage();
      const healthyData = migrateAndSanitizeMetaSave({
        ash: 180,
        totalAshEarned: 180,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      saveMetaSave(backing, healthyData);
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.latchedBootSaveStatus).toBeNull();

      s.sim.phase = 'defeat';
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');

      backing.setItem(META_SAVE_KEY, '{corrupt_primary_mid_session');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(healthyData)));

      s.handleArmoryClick(ARMORY_LAUNCH_CENTER.x, ARMORY_LAUNCH_CENTER.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      s.sim.phase = 'defeat';
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      s.handleArmoryClick(ARMORY_LAUNCH_CENTER.x, ARMORY_LAUNCH_CENTER.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);
      s.events.emit('shutdown');
    }
  });

  it('15. [P2-2] Preserves boot recovery badge when occluded open Armory heals & syncs before next renderOverlays() across [H], [Esc], [Enter], and click close paths', () => {
    const ARMORY_RESUME_CENTER = { x: 30 + 70, y: 788 + 24 };
    const ARMORY_LAUNCH_CENTER = { x: 90 + 180, y: 788 + 24 };
    const v99Raw = makeV99Raw(999);
    const recoveredData = migrateAndSanitizeMetaSave({
      ash: 140,
      totalAshEarned: 140,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });

    // 15a. Occluded by v99 -> heals & syncFromStorage() runs BEFORE next renderOverlays() -> [H], [Esc], [Enter], ARMORY_RESUME_BTN, ARMORY_LAUNCH_BTN
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

      const closeActions: ReadonlyArray<{
        readonly label: string;
        readonly phase: 'combat' | 'defeat';
        readonly trigger: () => void;
      }> = [
        {
          label: '[H]',
          phase: 'combat',
          trigger: () => s.keysByCode.get(72)?.emit('down', {}, { repeat: false }),
        },
        {
          label: '[Esc]',
          phase: 'combat',
          trigger: () => s.keysByCode.get(27)?.emit('down', {}, { repeat: false }),
        },
        {
          label: '[Enter]',
          phase: 'defeat',
          trigger: () => s.keysByCode.get(13)?.emit('down', {}, { repeat: false }),
        },
        {
          label: 'ARMORY_RESUME_BTN',
          phase: 'combat',
          trigger: () => s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false),
        },
        {
          label: 'ARMORY_LAUNCH_BTN',
          phase: 'defeat',
          trigger: () => s.handleArmoryClick(ARMORY_LAUNCH_CENTER.x, ARMORY_LAUNCH_CENTER.y, false),
        },
      ];

      for (const action of closeActions) {
        backing.setItem(META_SAVE_KEY, v99Raw);
        backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
        scene.getMetaStore().syncFromStorage();
        expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(
          true,
        );

        s.sim.phase = action.phase;
        s.openArmory(0);
        s.renderOverlays();
        expect(s.turretShowcase.isOpen()).toBe(false);
        expect(s.armoryHeaderAsh.text, action.label).toContain('高版本只读');

        // Heal & syncFromStorage() BEFORE any next renderOverlays()
        saveMetaSave(backing, recoveredData);
        scene.getMetaStore().syncFromStorage();
        expect(scene.getMetaStore().getLastSaveResult().ok, action.label).toBe(true);

        action.trigger();
        expect(s.armoryOpen, action.label).toBe(false);
        expect(s.latchedBootSaveStatus, action.label).toBe('recovered_from_backup');
        expect(s.bootRecoveryStatusAcknowledged, action.label).toBe(false);
      }

      // Now render an unoccluded frame ('已从备份恢复') -> closing via [Esc] acknowledges it
      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);
      s.events.emit('shutdown');
    }

    // 15b. Occluded by QuotaExceededError ('保存失败') -> heals & syncFromStorage() before next renderOverlays() -> [H] preserves latch
    {
      const backing = createMemoryStorage();
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('保存失败');

      blockWrites = false;
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);

      s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      s.events.emit('shutdown');
    }
  });

  it('16. [NIT-1] Preserves occluded boot recovery badge across 2-click armed mid-run ARMORY_MIDRUN_LAUNCH_BTN flow (tide=2, kills=5)', () => {
    const ARMORY_MIDRUN_LAUNCH_CENTER = { x: 190 + 160, y: 788 + 24 };
    const backing = createMemoryStorage();
    const recoveredData = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));

    let blockWrites = false;
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) {
          throw new DOMException('Quota full', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

    // Subcase A: click 1 arms under QuotaExceededError -> quota clears WITHOUT next render -> click 2 launches & preserves latch
    blockWrites = true;
    scene.getMetaStore().purchaseBonus('hull_reinforce');
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

    s.sim.phase = 'combat';
    s.sim.tide = 2;
    s.sim.kills = 5;
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('保存失败');

    // Click 1 arms confirmation without closing Armory
    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('保存失败');

    // Quota heals before Click 2 WITHOUT another render frame
    blockWrites = false;
    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Subcase B: quota heals before Click 1 (arms & syncs) -> Click 2 WITHOUT intermediate render still preserves latch
    blockWrites = true;
    scene.getMetaStore().purchaseBonus('barrel_calibration');
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

    s.sim.phase = 'combat';
    s.sim.tide = 2;
    s.sim.kills = 5;
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('保存失败');

    blockWrites = false;
    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);

    // Click 2 WITHOUT rendering an unoccluded frame in between -> MUST preserve latch
    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
    expect(s.bootRecoveryStatusAcknowledged).toBe(false);

    // Subcase C: once an unoccluded frame renders ('已从备份恢复'), 2-click armed launch acknowledges it cleanly
    s.sim.phase = 'combat';
    s.sim.tide = 2;
    s.sim.kills = 5;
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');

    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

    s.handleArmoryClick(ARMORY_MIDRUN_LAUNCH_CENTER.x, ARMORY_MIDRUN_LAUNCH_CENTER.y, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);
    s.events.emit('shutdown');
  });

  it('17a. [Wave6-Scene-FutureWire] Blocks visibilitychange(hidden) and pagehide save resurrection when active v99 conflict is masked by transient getItem SecurityError', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });

    let throwReadError = false;
    mockWin.localStorage = {
      getItem: (k) => {
        if (throwReadError) {
          throw new DOMException('Blocked', 'SecurityError');
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => backing.setItem(k, v),
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Tab B upgrades disk to v99 -> Tab A enters external future-version conflict
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);
    expect(isFutureVersionConflictError(scene.getMetaStore().getLastSaveResult().error)).toBe(true);

    // Transient getItem SecurityError during settleRunOnce masks lastSaveResult.error while conflict remains active
    throwReadError = true;
    s.sim.phase = 'defeat';
    s.sim.tide = 5;
    s.sim.kills = 40;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 5,
      kills: 40,
      scrap: 80,
      score: 650,
      elapsedMs: 30_000,
    };
    const settlement = s.settleRunOnce({ outcome: 'defeat', finalTide: 5, kills: 40 });
    expect(settlement).not.toBeNull();
    expect(scene.getMetaStore().getLastSaveResult()).toEqual({
      ok: false,
      error: 'SecurityError: Blocked',
      primarySaved: false,
      backupSaved: false,
    });
    expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);

    // getItem recovers & user/Tab B clears both storage keys WITHOUT intermediate v2 sync
    throwReadError = false;
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);

    // visibilitychange(hidden = true) MUST reset held inputs WITHOUT resurrecting cleared storage
    s.pointerDownLeft = true;
    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(backing.getItem(META_SAVE_KEY)).toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    // pagehide MUST ALSO reset held inputs WITHOUT resurrecting cleared storage
    s.pointerDownLeft = true;
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(backing.getItem(META_SAVE_KEY)).toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    s.events.emit('shutdown');
  });

  it('17b. [Wave6-Scene-FutureWire] Keeps Armory read-only rendering & spend/equip guards active while v99 conflict is masked by getItem SecurityError', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });

    let throwReadError = false;
    mockWin.localStorage = {
      getItem: (k) => {
        if (throwReadError) {
          throw new DOMException('Blocked', 'SecurityError');
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => backing.setItem(k, v),
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Tab B upgrades disk to v99 -> Tab A enters external future-version conflict
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);

    // Mask lastSaveResult.error with getItem SecurityError during settleRunOnce
    throwReadError = true;
    s.sim.phase = 'defeat';
    s.sim.tide = 5;
    s.sim.kills = 40;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 5,
      kills: 40,
      scrap: 80,
      score: 650,
      elapsedMs: 30_000,
    };
    const settlement = s.settleRunOnce({ outcome: 'defeat', finalTide: 5, kills: 40 });
    expect(settlement).not.toBeNull();
    expect(scene.getMetaStore().getLastSaveResult()).toEqual({
      ok: false,
      error: 'SecurityError: Blocked',
      primarySaved: false,
      backupSaved: false,
    });
    expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);

    // Settlement & Armory MUST still render future-version read-only UI (NOT '保存失败')
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.renderOverlays();
    expect(s.settlementBreakdownLabel.text).toBe(SETTLEMENT_FUTURE_VERSION_NOTICE);
    expect(s.settlementBreakdownLabel.text).not.toContain('存档写入失败');

    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('高版本只读');
    expect(s.armoryHeaderAsh.text).not.toContain('保存失败');
    expect(s.armoryHeaderAsh.style.color).toBe('#fca5a5');
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');
    expect(s.armoryTurretSlots[0]!.subText.text).toBe('已装配出战');
    expect(s.armoryTurretSlots[1]!.subText.text).toBe('已解锁 · 高版本只读');
    expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#94a3b8');

    const stateBefore = scene.getMetaStore().getState();
    expect(stateBefore.ash).toBeGreaterThanOrEqual(400);
    expect(stateBefore.selectedTurretId).toBe('ashrain');
    const centerOf = (rect: { x: number; y: number; w: number; h: number }) => ({
      x: rect.x + rect.w * 0.5,
      y: rect.y + rect.h * 0.5,
    });

    // 1) Clicking locked bonus (slot 0: hull_reinforce) -> BLOCKED, 0 Ash deduction / 0 state mutation
    const bonusCenter = centerOf(s.getArmoryBonusSlotRect(0));
    s.armoryNotice = '';
    s.handleArmoryClick(bonusCenter.x, bonusCenter.y, false);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 2) Clicking locked card (slot 0) -> BLOCKED, 0 Ash deduction / 0 state mutation
    const cardCenter = centerOf(s.getArmoryCardSlotRect(0));
    s.armoryNotice = '';
    s.handleArmoryClick(cardCenter.x, cardCenter.y, false);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // 3) Clicking locked turret (slot 2: mawbore) -> BLOCKED, 0 Ash deduction / 0 state mutation / 0 Showcase open
    const lockedTurretCenter = centerOf(s.getArmoryTurretSlotRect(2));
    s.armoryNotice = '';
    s.handleArmoryClick(lockedTurretCenter.x, lockedTurretCenter.y, false);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.turretShowcase.isOpen()).toBe(false);

    // 4) Clicking unlocked non-selected turret (slot 1: ridgebreaker) -> BLOCKED, 0 equip / 0 state mutation
    const unlockedTurretCenter = centerOf(s.getArmoryTurretSlotRect(1));
    s.armoryNotice = '';
    s.handleArmoryClick(unlockedTurretCenter.x, unlockedTurretCenter.y, false);
    s.renderOverlays();
    expect(scene.getMetaStore().getState()).toEqual(stateBefore);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(s.armoryNoticeLabel.text).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // Verify backing v99 save remained untouched and conflict stayed masked throughout
    expect(scene.getMetaStore().getLastSaveResult().error).toBe('SecurityError: Blocked');
    expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

    s.events.emit('shutdown');
  });

  it('18. [Wave9-F2] Re-fires recovery Toast and Armory badge on repeat mid-session corruption/backup recovery after prior acknowledgement, and avoids prematurely acknowledging a new recovery while Armory is open', () => {
    type Wave9SceneAccess = U1bSceneAccess & {
      bootRecoveryBadgeVisibleInArmorySession: boolean;
    };
    const ARMORY_RESUME_CENTER = { x: 30 + 70, y: 788 + 24 };

    // 18a. Boot recovery (seq 1) -> Toast + Armory badge -> acknowledge -> repeat same-type mid-session
    //      recovery (seq 2) -> Toast + Armory badge again -> acknowledge -> cross-type migrated (seq 3) -> Toast + badge
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 140,
        totalAshEarned: 140,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_boot');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave9SceneAccess;

      // Seq 1: initial boot recovery toast + latched Armory badge
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toContain('已从备份自动恢复进度');
      expect(s.a11yToastMs).toBeGreaterThan(0);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Open Armory -> see badge -> close Armory to acknowledge seq 1
      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.closeArmoryResumeRun(false);
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      // Dismiss first toast; healthy external sync MUST NOT re-toast or re-latch
      s.a11yToastMs = 0;
      s.a11yToastLabel.setVisible(false);
      const healthyUpdated = migrateAndSanitizeMetaSave({
        ...bootData,
        ash: 180,
        totalAshEarned: 180,
      });
      saveMetaSave(backing, healthyUpdated);
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(s.a11yToastLabel.visible).toBe(false);
      expect(s.a11yToastMs).toBe(0);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      // Seq 2: mid-session primary corruption again with identical-data valid .bak (same status 'recovered_from_backup')
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_mid_session_2');
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(2);

      // MUST re-fire Toast and re-latch Armory badge (no lifelong boolean lockout)
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toContain('已从备份自动恢复进度');
      expect(s.a11yToastMs).toBeGreaterThan(0);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Re-open Armory -> header AGAIN shows '已从备份恢复' -> close acknowledges seq 2
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.armoryHeaderAsh.style.color).toBe('#fbbf24');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
      s.closeArmoryResumeRun(false);

      // Seq 3: cross-type legacy v1 migration mid-session also fires migration Toast & badge
      s.a11yToastMs = 0;
      s.a11yToastLabel.setVisible(false);
      backing.setItem(
        META_SAVE_KEY,
        JSON.stringify({ ash: 220, totalAshEarned: 220, selectedTurretId: 'ashrain' }),
      );
      backing.removeItem(META_SAVE_BACKUP_KEY);
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('migrated');
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(3);
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toContain('升级旧版存档');
      expect(s.latchedBootSaveStatus).toBe('migrated');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('存档已升级');
      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      s.events.emit('shutdown');
    }

    // 18b. If recovery #2 triggers right inside handleArmoryClick's pre-close syncFromStorage()
    //      while Armory was already showing recovery #1, bootRecoveryBadgeVisibleInArmorySession
    //      MUST reset to false so seq 2 is NOT acknowledged before its badge is rendered!
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 150,
        totalAshEarned: 150,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_1');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave9SceneAccess;
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);

      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Dismiss seq 1 toast, then corrupt primary again while Armory is still open
      s.a11yToastMs = 0;
      s.a11yToastLabel.setVisible(false);
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_2_while_armory_open');

      // Clicking ARMORY_RESUME_BTN runs syncFromStorage() -> latches seq 2 & resets badge visible flag
      s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(2);
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Re-open Armory -> render seq 2 badge -> close now acknowledges seq 2
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.handleArmoryClick(ARMORY_RESUME_CENTER.x, ARMORY_RESUME_CENTER.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);

      s.events.emit('shutdown');
    }
  });

  it('19. [Wave9-F2] Resets bootRecoveryBadgeVisibleInArmorySession when Armory header becomes occluded mid-session (saveFailed / future_version_conflict) and preserves unacknowledged badge until re-rendered visible', () => {
    type Wave9SceneAccess = U1bSceneAccess & {
      bootRecoveryBadgeVisibleInArmorySession: boolean;
      overlayGfx: unknown;
      renderArmoryOverlay: (g: unknown) => void;
    };
    const ARMORY_PREVIEW_CENTER = {
      x: ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      y: ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    };
    const SHOWCASE_CLOSE_CENTER = {
      x: SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      y: SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    };

    // 19a. Mid-session QuotaExceededError ('保存失败') occlusion inside same Armory session resets flag
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave9SceneAccess;

      // Early in this Armory session, recovery badge IS rendered visible
      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Later in the SAME Armory session, save fails -> header redraws as '保存失败'
      // bootRecoveryBadgeVisibleInArmorySession MUST reset to false!
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('保存失败');
      expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Quota heals & syncFromStorage() clears saveFailed BEFORE another renderOverlays()
      // Closing Armory via [Esc] MUST NOT falsely acknowledge because last rendered frame was occluded!
      blockWrites = false;
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Next Armory open renders unoccluded '已从备份恢复' -> closing now acknowledges cleanly
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);
      s.events.emit('shutdown');
    }

    // 19b. Mid-session v99 future_version_conflict ('高版本只读') occlusion inside same Armory session resets flag
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 160,
        totalAshEarned: 160,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_json');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave9SceneAccess;

      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Cross-tab v99 conflict arrives in same Armory session and redraws header as '高版本只读'
      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      scene.getMetaStore().syncFromStorage();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('高版本只读');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Conflict clears & syncs before next renderOverlays() -> closing via [H] preserves latch
      saveMetaSave(backing, bootData);
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Re-open, render unoccluded, open Showcase -> close Showcase -> re-render Armory -> close Armory acknowledges
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.handleArmoryClick(ARMORY_PREVIEW_CENTER.x, ARMORY_PREVIEW_CENTER.y, false);
      expect(s.turretShowcase.isOpen()).toBe(true);
      // Direct renderArmoryOverlay while TurretShowcase is open resets visibility flag to false
      s.renderArmoryOverlay(s.overlayGfx);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Closing Showcase invalidates cache -> next renderOverlays() restores visibility flag & closing acknowledges
      s.handleArmoryClick(SHOWCASE_CLOSE_CENTER.x, SHOWCASE_CLOSE_CENTER.y, false);
      expect(s.turretShowcase.isOpen()).toBe(false);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);
      s.events.emit('shutdown');
    }
  });

  it('20a. [Wave9-F2-R2 P1] Prevents duplicate Toast or Armory badge visibility reset on unchanged-disk future.bak readError recovery', () => {
    type Wave9SceneAccess = U1bSceneAccess & {
      bootRecoveryBadgeVisibleInArmorySession: boolean;
    };

    const backing = createMemoryStorage();
    const bootData = migrateAndSanitizeMetaSave({
      ash: 145,
      totalAshEarned: 145,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_future_err');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));

    let blockFutureRead = true;
    mockWin.localStorage = {
      getItem: (k) => {
        if (blockFutureRead && k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Blocked future.bak read', 'SecurityError');
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => backing.setItem(k, v),
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave9SceneAccess;

    // Toast #1 fired at boot (seq=1)
    expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
    expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('recovered_from_backup'));
    expect(s.a11yToastMs).toBeGreaterThan(0);

    // Dismiss Toast #1, open Armory, and verify unchanged-disk recoverFromReadError() neither
    // re-toasts nor falsely resets bootRecoveryBadgeVisibleInArmorySession
    s.a11yToastMs = 0;
    s.a11yToastLabel.setVisible(false);
    s.sim.phase = 'combat';
    s.openArmory(0);
    s.bootRecoveryBadgeVisibleInArmorySession = true;

    blockFutureRead = false;
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
    expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(s.a11yToastMs).toBe(0);
    expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

    // Rendering the open Armory now shows unoccluded '已从备份恢复' and keeps flag true across steady sync
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
    expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

    // Closing Armory acknowledges seq=1; a genuine later primary corruption bumps seq=2 & re-toasts
    s.closeArmoryResumeRun(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);

    backing.setItem(META_SAVE_KEY, '{corrupt_primary_genuine_second');
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(2);
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('recovered_from_backup'));
    s.events.emit('shutdown');
  });

  it('20b. [Wave9-F2-R2 P2-1] Refreshes pre-create latchedBootSaveStatus when resetForTesting() switches to v1 migrated with same seq=1', () => {
    type Wave9SceneAccess = U1bSceneAccess & {
      bootRecoveryBadgeVisibleInArmorySession: boolean;
    };

    const backing = createMemoryStorage();
    const bootData = migrateAndSanitizeMetaSave({
      ash: 130,
      totalAshEarned: 130,
      selectedTurretId: 'ashrain',
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_pre_create');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    const s = scene as unknown as Wave9SceneAccess;
    const store = scene.getMetaStore();
    expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
    expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
    expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

    // Reset store before scene.create() and sync a v1 legacy save (same seq=1, different status 'migrated')
    store.resetForTesting();
    expect(store.getLastRecoveredLoadStatus()).toBeNull();
    expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

    backing.setItem(META_SAVE_KEY, makeV1Raw(175));
    backing.removeItem(META_SAVE_BACKUP_KEY);
    expect(store.syncFromStorage()).toBe(true);
    expect(store.getLastRecoveredLoadStatus()).toBe('migrated');
    expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

    // create() MUST refresh latchedBootSaveStatus -> 'migrated' and surface migration Toast & badge
    scene.create();
    expect(s.latchedBootSaveStatus).toBe('migrated');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('migrated'));

    s.sim.phase = 'combat';
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('存档已升级');
    expect(s.armoryHeaderAsh.text).not.toContain('已从备份恢复');

    s.closeArmoryResumeRun(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);
    s.events.emit('shutdown');
  });

  it('21. [Wave13 P1-1] Syncs storage and enforces pre-sync occlusion guard on Armory keyboard close/launch ([H], [Esc], [Enter], [Space])', () => {
    type Wave13SceneAccess = U1bSceneAccess & {
      bootRecoveryBadgeVisibleInArmorySession: boolean;
      lastAcknowledgedRecoverySeq: number;
      armoryInputLockMs: number;
    };

    // 21a. [Esc] mid-run resume with pre-sync saveFailed occlusion + external heal & ash update:
    //      MUST sync external state & clear saveFailed WITHOUT acknowledging occluded recovery badge
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_esc_occluded');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave13SceneAccess;

      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Save fails mid-session without intervening renderOverlays -> badge flag still true, saveFailed true
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Quota heals & Tab B writes updated healthy save (ash: 420)
      blockWrites = false;
      saveMetaSave(backing, { ...bootData, ash: 420, totalAshEarned: 420 });

      // Press [Esc] -> MUST sync Tab B ash=420 (reconciled with pending -20 bonus -> 400) & clear saveFailed,
      // yet NOT falsely acknowledge recovery badge
      s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getState().ash).toBe(400);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      s.events.emit('shutdown');
    }

    // 21b. [H] mid-run resume with pre-sync future_version_conflict occlusion + external heal,
    //      plus mid-session seq 2 corruption & Showcase-open guard (no redundant sync when closing Showcase only)
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 180,
        totalAshEarned: 180,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_h_occluded');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave13SceneAccess;

      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Cross-tab v99 conflict arrives without re-rendering Armory
      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Tab B restores healthy v2 save (ash: 480)
      saveMetaSave(backing, { ...bootData, ash: 480, totalAshEarned: 480 });

      // Press [H] -> MUST sync ash=480 & clear conflict, yet NOT acknowledge recovery badge
      s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getState().ash).toBe(480);
      expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // Re-open Armory -> render unoccluded seq 1 -> corrupt primary on disk (seq 2) while open -> press [H]
      // MUST sync seq 2, fire recovery Toast, and preserve unacknowledged seq 2 latch!
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      s.a11yToastMs = 0;
      s.a11yToastLabel.setVisible(false);
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_h_seq2');

      s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(2);
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);

      // When TurretShowcase is open, both [Esc] and [H] only close Showcase without extra syncFromStorage() side effects
      s.openArmory(0);
      const previewCenter = {
        x: ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        y: ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      };
      for (const closeKeyCode of [27, 72] as const) {
        s.armoryInputLockMs = 0;
        s.handleArmoryClick(previewCenter.x, previewCenter.y, false);
        expect(s.turretShowcase.isOpen()).toBe(true);
        s.armoryInputLockMs = 0;
        const syncSpy = vi.spyOn(scene.getMetaStore(), 'syncFromStorage');
        s.keysByCode.get(closeKeyCode)?.emit('down', {}, { repeat: false });
        expect(s.turretShowcase.isOpen()).toBe(false);
        expect(s.armoryOpen).toBe(true);
        expect(syncSpy).not.toHaveBeenCalled();
        syncSpy.mockRestore();
      }

      s.events.emit('shutdown');
    }

    // 21c. [Enter] mid-run arming + Wave13 R1 P2-1 non-closing occlusion reset (immediate 2nd [Enter] & real-frame Showcase two-click launch)
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 160,
        totalAshEarned: 160,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_enter_seq1');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave13SceneAccess;

      // 1) Mid-run active progress: 1st [Enter] arms restart confirm, syncs Tab B update (ash: 510 -> 495),
      //    heals saveFailed, AND clears bootRecoveryBadgeVisibleInArmorySession so a 2nd [Enter] before
      //    re-rendering the main Armory panel cannot falsely acknowledge seq 1.
      s.sim.phase = 'combat';
      s.sim.tide = 2;
      s.sim.kills = 8;
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

      blockWrites = false;
      saveMetaSave(backing, { ...bootData, ash: 510, totalAshEarned: 510 });
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(true);
      expect(s.armoryMidRunRestartArmed).toBe(true);
      expect(scene.getMetaStore().getState().ash).toBe(490);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Immediate 2nd [Enter] without re-rendering Armory main panel MUST preserve latchedBootSaveStatus
      s.armoryInputLockMs = 0;
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);

      // 2) Real 60fps frame-loop Showcase path: mid-run open Armory -> render 1 frame -> Preview Showcase
      //    -> external v99 conflict synced -> disk heals v2 -> 1st SHOWCASE_LAUNCH_BTN click arms confirm
      //    & clears v99 -> scene.update() drains 180ms lock while Showcase remains open -> 2nd click MUST NOT acknowledge
      s.sim.phase = 'combat';
      s.sim.tide = 2;
      s.sim.kills = 8;
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      expect(s.turretShowcase.isOpen()).toBe(true);
      const healthyV2Raw = backing.getItem(META_SAVE_KEY)!;
      const v99Payload = { ...scene.getMetaStore().getState(), ash: 999, totalAshEarned: 999 };
      const v99Raw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      scene.getMetaStore().syncFromStorage();
      expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);

      // Disk heals back to healthy v2 while Showcase is still open
      backing.setItem(META_SAVE_KEY, healthyV2Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, healthyV2Raw);
      const launchCenter = {
        x: SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
        y: SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
      };
      s.handleArmoryClick(launchCenter.x, launchCenter.y, false);
      expect(s.armoryOpen).toBe(true);
      expect(s.turretShowcase.isOpen()).toBe(true);
      expect(s.armoryMidRunRestartArmed).toBe(true);
      expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(false);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Advance real update() frames to drain the 180ms input lock while Showcase renders (never rendering main Armory header)
      for (let f = 1; f <= 15; f += 1) {
        scene.update(f * 16, 16);
      }
      expect(s.armoryInputLockMs).toBe(0);
      expect(s.turretShowcase.isOpen()).toBe(true);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // 2nd SHOWCASE_LAUNCH_BTN click launches new run WITHOUT falsely acknowledging seq 1
      s.handleArmoryClick(launchCenter.x, launchCenter.y, false);
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);

      // Finally, re-opening Armory and rendering an unoccluded main panel frame DOES allow clean acknowledgement
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBeNull();
      expect(s.bootRecoveryStatusAcknowledged).toBe(true);
      expect(s.lastAcknowledgedRecoverySeq).toBe(1);

      s.events.emit('shutdown');
    }

    // 21d. Post-settlement [Enter] & [Space] in Armory (handleConfirmKeyDown):
    //      1) Pre-sync saveFailed occlusion healed externally -> [Enter] launches, syncs, & preserves recovery latch
    //      2) Mid-session seq 2 / seq 3 primary corruption while Armory open -> [Enter] & [Space] sync BEFORE
    //         closeArmoryAndLaunch so lastAcknowledgedRecoverySeq stays 0 (exact handleArmoryClick parity)
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 160,
        totalAshEarned: 160,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_enter_seq1');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave13SceneAccess;

      // 1) Pre-sync saveFailed occlusion healed externally before [Enter] launch from settlement
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
      blockWrites = false;
      saveMetaSave(backing, { ...bootData, ash: 320, totalAshEarned: 320 });

      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getState().ash).toBe(300);
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);

      // 2) Settlement Armory launch via [Enter]: seq 2 primary corruption while Armory open
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);
      s.a11yToastMs = 0;
      s.a11yToastLabel.setVisible(false);
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_enter_seq2');

      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(2);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      expect(s.a11yToastLabel.visible).toBe(true);

      // 3) Settlement Armory launch via [Space]: same pre-launch sync & occlusion parity (seq 3)
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_space_seq3');

      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(3);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      s.events.emit('shutdown');
    }

    // 21e. [Wave13 R2 P2-1] PC turret keys [1]-[6] & background window.storage sync while Armory/Showcase is open
    //      MUST route through occlusion reset so curing saveFailed/v99 cannot leave bootRecoveryBadgeVisibleInArmorySession=true
    {
      const backing = createMemoryStorage();
      const bootData = migrateAndSanitizeMetaSave({
        ash: 200,
        totalAshEarned: 200,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary_r2_p21_seq1');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(bootData)));

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave13SceneAccess;

      // Path A: Armory rendered unoccluded -> saveFailed occlusion -> disk heals -> press [1] (code 49)
      //         MUST clear bootRecoveryBadgeVisibleInArmorySession so immediate [Esc] does NOT acknowledge seq 1
      s.sim.phase = 'combat';
      s.sim.tide = 2;
      s.sim.kills = 4;
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

      blockWrites = false;
      saveMetaSave(backing, { ...bootData, ash: 320, totalAshEarned: 320 });
      s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Immediate [Esc] before re-render MUST preserve latchedBootSaveStatus
      s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);

      // Path B: Armory open -> render 1 frame -> Preview Showcase -> window 'storage' syncs v99 then heals v2
      //         -> clicking SHOWCASE_LAUNCH_BTN MUST NOT falsely acknowledge seq 1
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      expect(s.turretShowcase.isOpen()).toBe(true);

      const healthyV2Raw = backing.getItem(META_SAVE_KEY)!;
      const v99Payload = { ...scene.getMetaStore().getState(), ash: 888, totalAshEarned: 888 };
      const v99Raw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      expect(winListeners.get('storage')?.size ?? 0).toBe(1);
      for (const fn of winListeners.get('storage') ?? []) {
        fn({ key: META_SAVE_KEY });
      }
      expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);

      backing.setItem(META_SAVE_KEY, healthyV2Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, healthyV2Raw);
      for (const fn of winListeners.get('storage') ?? []) {
        fn({ key: META_SAVE_KEY });
      }
      expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(false);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      s.armoryInputLockMs = 0;
      s.handleArmoryClick(
        SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
        SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
        false,
      );
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(0);

      s.events.emit('shutdown');
    }
  });

  it('22. [Wave13 P2-1] Re-reads live catalog entries after syncFromStorage() in handleArmoryCardAction and handleArmoryBonusAction', () => {
    // 22a. handleArmoryCardAction uses liveEntry after syncFromStorage()
    {
      const backing = createMemoryStorage();
      const base = createDefaultMetaSaveData();
      saveMetaSave(backing, { ...base, ash: 100, totalAshEarned: 100 });

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      const store = scene.getMetaStore();
      const unlockableCard = store.getCatalogSnapshot().cards.find((c) => !c.starter)!;
      expect(unlockableCard).toBeDefined();

      // Case 1 (Real pending-mutation rollback): Tab A optimistically buys card offline (QuotaExceededError),
      // capturing staleUnlockedEntry.unlocked=true; Tab B spends all ash on disk; quota heals -> handleArmoryCardAction
      // syncs & rolls back card to locked (ash=0), so it MUST see live unlocked=false & report insufficient ash!
      s.openArmory(0);
      blockWrites = true;
      expect(store.purchaseCard(unlockableCard.id).ok).toBe(true);
      const staleUnlockedEntry = store
        .getCatalogSnapshot()
        .cards.find((c) => c.id === unlockableCard.id)!;
      expect(staleUnlockedEntry.unlocked).toBe(true);

      blockWrites = false;
      saveMetaSave(backing, {
        ...base,
        ash: 0,
        totalAshEarned: 100,
        unlockedCardIds: [],
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 2 },
      });
      s.handleArmoryCardAction(staleUnlockedEntry, 0);
      expect(store.getState().unlockedCardIds).not.toContain(unlockableCard.id);
      expect(s.armoryNotice).toContain(`灰烬不足（还差 ${unlockableCard.cost} / 需 ${unlockableCard.cost}）`);
      expect(s.armoryNotice).not.toContain('已入池');

      // Case 2: Live card is locked with 300 Ash while stale snapshot claims unlocked=true -> MUST purchase!
      saveMetaSave(backing, {
        ...base,
        ash: 300,
        totalAshEarned: 400,
        unlockedCardIds: [],
      });
      s.handleArmoryCardAction(staleUnlockedEntry, 0);
      expect(store.getState().unlockedCardIds).toContain(unlockableCard.id);
      expect(store.getState().ash).toBe(300 - unlockableCard.cost);
      expect(s.armoryNotice).toContain(`已解锁规则卡「${unlockableCard.name}」`);

      // Case 3 (Real cross-tab unlock): Stale entry says unlocked=false, Tab B unlocked a 2nd card on disk ->
      // MUST take liveEntry.unlocked branch directly WITHOUT calling store.purchaseCard() and surface already-unlocked notice!
      const secondCard = store
        .getCatalogSnapshot()
        .cards.find((c) => !c.starter && c.id !== unlockableCard.id)!;
      expect(secondCard.unlocked).toBe(false);
      saveMetaSave(backing, {
        ...store.getState(),
        unlockedCardIds: [...store.getState().unlockedCardIds, secondCard.id],
      });
      const purchaseCardSpy = vi.spyOn(store, 'purchaseCard');
      s.handleArmoryCardAction(secondCard, 1);
      expect(purchaseCardSpy).not.toHaveBeenCalled();
      expect(s.armoryNotice).toBe(`${secondCard.name} 已解锁并加入抽卡池`);
      // Clicking again with live unlocked=true snapshot shows the pool summary copy
      const liveSecondCard = store
        .getCatalogSnapshot()
        .cards.find((c) => c.id === secondCard.id)!;
      expect(liveSecondCard.unlocked).toBe(true);
      s.handleArmoryCardAction(liveSecondCard, 1);
      expect(purchaseCardSpy).not.toHaveBeenCalled();
      expect(s.armoryNotice).toContain(`「${secondCard.name}」已入池`);
      purchaseCardSpy.mockRestore();

      // Case 4: Stale entry carries outdated cost=999 while live card is locked and player has 0 Ash
      const thirdCard = store
        .getCatalogSnapshot()
        .cards.find((c) => !c.starter && !c.unlocked)!;
      expect(thirdCard).toBeDefined();
      store.resetForTesting({ ...base, ash: 0, totalAshEarned: 0, unlockedCardIds: [] });
      const staleWrongCostEntry: MetaCardCatalogEntry = {
        ...thirdCard,
        unlocked: false,
        cost: 999,
      };
      s.handleArmoryCardAction(staleWrongCostEntry, 2);
      expect(s.armoryNotice).toContain(`灰烬不足（还差 ${thirdCard.cost} / 需 ${thirdCard.cost}）`);
      expect(s.armoryNotice).not.toContain('999');

      s.events.emit('shutdown');
    }

    // 22b. handleArmoryBonusAction uses liveEntry after syncFromStorage()
    {
      const backing = createMemoryStorage();
      const base = createDefaultMetaSaveData();
      saveMetaSave(backing, {
        ...base,
        ash: 300,
        totalAshEarned: 300,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 4 },
      });

      let blockWrites = false;
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('Quota full', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      const store = scene.getMetaStore();
      const lv4Cost = store
        .getCatalogSnapshot()
        .bonuses.find((b) => b.id === 'hull_reinforce')!.nextCost!;
      expect(lv4Cost).toBe(260);

      // Case 1 (Real pending-mutation rollback of max level): Tab A optimistically maxes hull_reinforce (Lv.4 -> Lv.5)
      // offline (QuotaExceededError), capturing staleMaxedBonus (isMaxed=true, nextCost=null).
      // Tab B spends all ash on disk -> quota heals -> handleArmoryBonusAction syncs & rolls back to Lv.4:
      // MUST report insufficient ash for live Lv.4 -> Lv.5 cost instead of stale '已达最高等级'!
      s.openArmory(0);
      blockWrites = true;
      expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
      const staleMaxedBonus = store
        .getCatalogSnapshot()
        .bonuses.find((b) => b.id === 'hull_reinforce')!;
      expect(staleMaxedBonus.isMaxed).toBe(true);
      expect(staleMaxedBonus.nextCost).toBeNull();

      blockWrites = false;
      saveMetaSave(backing, {
        ...base,
        ash: 0,
        totalAshEarned: 300,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 4, cooling_manifold: 2 },
      });
      s.handleArmoryBonusAction(staleMaxedBonus, 0);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(4);
      expect(s.armoryNotice).toBe(`灰烬不足（还差 ${lv4Cost} / 需 ${lv4Cost}）：升级 ${staleMaxedBonus.name}`);

      // Case 2: Stale entry says isMaxed=true while live bonus is Lv.4 with sufficient Ash -> MUST upgrade to Lv.5!
      saveMetaSave(backing, {
        ...base,
        ash: 300,
        totalAshEarned: 600,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 4 },
      });
      s.handleArmoryBonusAction(staleMaxedBonus, 0);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(5);
      expect(store.getState().ash).toBe(300 - lv4Cost);
      expect(s.armoryNotice).toContain(`已强化 ${staleMaxedBonus.name} 至 Lv.5`);

      // Case 3 (Real cross-tab max): Stale entry says barrel_calibration is Lv.0 (isMaxed=false),
      // while Tab B already maxed barrel_calibration to Lv.5 on disk ->
      // MUST take liveEntry.isMaxed branch directly WITHOUT calling store.purchaseBonus()!
      const staleBarrelBonus = store
        .getCatalogSnapshot()
        .bonuses.find((b) => b.id === 'barrel_calibration')!;
      expect(staleBarrelBonus.isMaxed).toBe(false);
      saveMetaSave(backing, {
        ...store.getState(),
        bonusLevels: { ...store.getState().bonusLevels, barrel_calibration: 5 },
      });
      const purchaseBonusSpy = vi.spyOn(store, 'purchaseBonus');
      s.handleArmoryBonusAction(staleBarrelBonus, 1);
      expect(purchaseBonusSpy).not.toHaveBeenCalled();
      expect(s.armoryNotice).toBe(`${staleBarrelBonus.name} 已达最高等级`);
      purchaseBonusSpy.mockRestore();

      s.events.emit('shutdown');
    }

    // 22c. ?cards=all read-only mode still refreshes liveEntry when cross-tab syncFromStorage() bumps revision
    {
      const prevSearch = mockWin.location.search;
      mockWin.location.search = '?cards=all';
      try {
        const backing = createMemoryStorage();
        const base = createDefaultMetaSaveData();
        saveMetaSave(backing, { ...base, ash: 100, totalAshEarned: 100, unlockedCardIds: [] });
        mockWin.localStorage = backing;

        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as U1bSceneAccess;
        const store = scene.getMetaStore();
        const targetCard = store.getCatalogSnapshot().cards.find((c) => !c.starter && !c.unlocked)!;
        expect(targetCard).toBeDefined();

        // Open Armory while targetCard is locked, then Tab B unlocks targetCard on disk;
        // calling handleArmoryCardAction with stale locked entry in ?cards=all MUST detect
        // the revision bump from syncFromStorage() and show unlocked notice instead of dev read-only notice
        s.openArmory(0);
        saveMetaSave(backing, {
          ...base,
          ash: 100,
          totalAshEarned: 100,
          unlockedCardIds: [targetCard.id],
        });
        s.handleArmoryCardAction(targetCard, 0);
        expect(s.armoryNotice).toBe(`${targetCard.name} 已解锁并加入抽卡池`);
        s.events.emit('shutdown');
      } finally {
        mockWin.location.search = prevSearch;
      }
    }
  });

  it('23a. [Wave19 P1-2] Reentrant subscriber syncFromStorage() during settleRunOnce() immediately updates scene lastRunSettlement without fake new-best lock-in', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 100,
      totalAshEarned: 100,
      stats: {
        runsCompleted: 5,
        victories: 1,
        bestTide: 12,
        totalKills: 300,
      },
    });

    let blockReads = true;
    mockWin.localStorage = {
      getItem: (k) => {
        if (blockReads) {
          throw new DOMException('Boot read blocked', 'SecurityError');
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => backing.setItem(k, v),
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    const store = scene.getMetaStore();
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getState().stats.bestTide).toBe(0);

    let syncedInSubscriber = false;
    store.subscribe(() => {
      if (!syncedInSubscriber) {
        syncedInSubscriber = true;
        blockReads = false;
        store.syncFromStorage();
      }
    });

    const summary = { outcome: 'defeat' as const, finalTide: 4, kills: 30 };
    const expectedReconciled = calculateRunAshSettlement(summary, 0, 12, 100);
    s.sim.phase = 'defeat';
    s.sim.tide = 4;
    s.sim.kills = 30;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 4,
      kills: 30,
      scrap: 60,
      score: 520,
      elapsedMs: 25_000,
    };
    const returned = s.settleRunOnce(summary);

    expect(syncedInSubscriber).toBe(true);
    expect(store.hasPendingRunSettlementReconciliation()).toBe(false);
    expect(s.lastRunSettlementNeedsReconcile).toBe(false);
    expect(returned).toEqual(expectedReconciled);
    expect(s.lastRunSettlement).toEqual(expectedReconciled);
    expect(s.lastRunSettlement?.isNewBestTide).toBe(false);
    expect(s.lastRunSettlement?.previousAsh).toBe(100);
    expect(s.lastRunSettlement?.newAshBalance).toBe(100 + expectedReconciled.totalAshEarned);

    const view = scene.getRunSettlementViewState();
    expect(view).not.toBeNull();
    expect(view!.settlement).toEqual(expectedReconciled);
    expect(view!.settlement?.isNewBestTide).toBe(false);
    expect(view!.newBestBadgeText).toBe('');
    expect(view!.roll.previousAshBalance).toBe(100);
    expect(view!.roll.targetAshBalance).toBe(100 + expectedReconciled.totalAshEarned);

    s.events.emit('shutdown');
  });

  it('23b. [Wave19 P1-2] Reentrant subscriber startNewRun() during run_end -> settleRunOnce() keeps new run clean and aborts stale run_end cleanup', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 80,
      totalAshEarned: 80,
      onboarding: {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    const store = scene.getMetaStore();
    const oldSim = s.sim;

    let restartedInSubscriber = false;
    store.subscribe(() => {
      if (!restartedInSubscriber) {
        restartedInSubscriber = true;
        s.startNewRun(90210);
      }
    });

    s.climaxVictoryTriggeredThisRun = true;
    s.sim.phase = 'victory';
    s.sim.tide = 20;
    s.sim.kills = 420;
    s.sim.summary = {
      outcome: 'victory',
      finalTide: 20,
      kills: 420,
      scrap: 500,
      score: 9_800,
      elapsedMs: 180_000,
    };
    s.consumeSimEvents([
      { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 420, score: 9_800 },
    ]);

    expect(restartedInSubscriber).toBe(true);
    expect(store.getState().ash).toBeGreaterThan(80);
    expect(s.sim).not.toBe(oldSim);
    expect(s.sim.phase).toBe('combat');
    expect(s.hasSettledCurrentRun).toBe(false);
    expect(s.lastRunSettlement).toBeNull();
    expect(s.lastRunSettlementNeedsReconcile).toBe(false);
    expect(s.endCooldownMs).toBe(0);
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    expect(s.bannerTimerMs).toBeGreaterThan(0);
    expect(s.bannerLabel.visible).toBe(true);
    expect(scene.getRunSettlementViewState()).toBeNull();

    s.events.emit('shutdown');
  });

  it('23c. [Wave19 P1-2 R1 P1] Reentrant subscriber startNewRun() during incomplete-onboarding run_end still settles run ash/stats and persists onboarding patch', () => {
    // Subcase 1: subscriber restarts on first store notification during run_end when onboarding.completed === false
    {
      const backing = createMemoryStorage();
      const base = createDefaultMetaSaveData();
      saveMetaSave(backing, {
        ...base,
        ash: 80,
        totalAshEarned: 80,
        onboarding: {
          completed: false,
          aimed: false,
          shiftedThrottle: false,
          pickedCard: false,
        },
      });
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      const store = scene.getMetaStore();
      const oldSim = s.sim;

      const expectedSettlement = calculateRunAshSettlement(
        { outcome: 'victory', finalTide: 20, kills: 420 },
        0,
        0,
        80,
      );

      let restartedInSubscriber = false;
      store.subscribe(() => {
        if (!restartedInSubscriber) {
          restartedInSubscriber = true;
          s.startNewRun(90210);
        }
      });

      s.climaxVictoryTriggeredThisRun = true;
      s.sim.phase = 'victory';
      s.sim.tide = 20;
      s.sim.kills = 420;
      s.sim.summary = {
        outcome: 'victory',
        finalTide: 20,
        kills: 420,
        scrap: 500,
        score: 9_800,
        elapsedMs: 180_000,
      };
      const hitstop = s.consumeSimEvents([
        { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 420, score: 9_800 },
      ]);

      expect(hitstop).toBe(false);
      expect(restartedInSubscriber).toBe(true);
      expect(store.getState().ash).toBe(80 + expectedSettlement.totalAshEarned);
      expect(store.getState().stats.runsCompleted).toBe(1);
      expect(store.getState().stats.victories).toBe(1);
      expect(store.getState().stats.bestTide).toBe(20);
      expect(store.getState().stats.totalKills).toBe(420);
      expect(store.getState().onboarding.aimed).toBe(true);
      expect(store.getState().onboarding.shiftedThrottle).toBe(true);

      const persisted = loadMetaSave(backing);
      expect(persisted.status).toBe('ok');
      expect(persisted.data.ash).toBe(80 + expectedSettlement.totalAshEarned);
      expect(persisted.data.stats.runsCompleted).toBe(1);
      expect(persisted.data.onboarding.aimed).toBe(true);
      expect(persisted.data.onboarding.shiftedThrottle).toBe(true);

      expect(s.sim).not.toBe(oldSim);
      expect(s.sim.phase).toBe('combat');
      expect(s.hasSettledCurrentRun).toBe(false);
      expect(s.lastRunSettlement).toBeNull();
      expect(s.endCooldownMs).toBe(0);
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
      expect(scene.getRunSettlementViewState()).toBeNull();

      s.events.emit('shutdown');
    }

    // Subcase 2: subscriber restarts only when onboarding persist patch fires after settleRunOnce()
    {
      const backing = createMemoryStorage();
      const base = createDefaultMetaSaveData();
      saveMetaSave(backing, {
        ...base,
        ash: 50,
        totalAshEarned: 50,
        onboarding: {
          completed: false,
          aimed: false,
          shiftedThrottle: false,
          pickedCard: false,
        },
      });
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      const store = scene.getMetaStore();
      const oldSim = s.sim;

      const expectedSettlement = calculateRunAshSettlement(
        { outcome: 'defeat', finalTide: 3, kills: 25 },
        0,
        0,
        50,
      );

      let restartedOnOnboardingFlush = false;
      store.subscribe((nextState) => {
        if (!restartedOnOnboardingFlush && nextState.onboarding.aimed) {
          restartedOnOnboardingFlush = true;
          s.startNewRun(90215);
        }
      });

      s.sim.phase = 'defeat';
      s.sim.tide = 3;
      s.sim.kills = 25;
      s.sim.summary = {
        outcome: 'defeat',
        finalTide: 3,
        kills: 25,
        scrap: 40,
        score: 700,
        elapsedMs: 30_000,
      };
      const hitstop = s.consumeSimEvents([
        { type: 'run_end', tick: 1800, outcome: 'defeat', finalTide: 3, kills: 25, score: 700 },
      ]);

      expect(hitstop).toBe(false);
      expect(restartedOnOnboardingFlush).toBe(true);
      expect(store.getState().ash).toBe(50 + expectedSettlement.totalAshEarned);
      expect(store.getState().stats.runsCompleted).toBe(1);
      expect(store.getState().onboarding.aimed).toBe(true);
      expect(store.getState().onboarding.shiftedThrottle).toBe(true);
      expect(s.sim).not.toBe(oldSim);
      expect(s.sim.phase).toBe('combat');
      expect(s.hasSettledCurrentRun).toBe(false);
      expect(s.lastRunSettlement).toBeNull();
      expect(s.endCooldownMs).toBe(0);
      expect(scene.getRunSettlementViewState()).toBeNull();

      s.events.emit('shutdown');
    }
  });

  it('23d. [Wave19 P1-2 R1 P2] startNewRun() and reentrant run_end early return clear pendingFrameShakeMag and trailing per-tick scratch buffers', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 60,
      totalAshEarned: 60,
      onboarding: {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    const store = scene.getMetaStore();

    // Direct startNewRun() clears pendingFrameShakeMag / Suppressed / FromBossDeath
    s.frameShakeActive = true;
    s.pendingFrameShakeMag = 14;
    s.pendingFrameShakeSuppressed = true;
    s.pendingFrameShakeFromBossDeath = true;
    s.startNewRun(90211);
    expect(s.pendingFrameShakeMag).toBe(0);
    expect(s.pendingFrameShakeSuppressed).toBe(false);
    expect(s.pendingFrameShakeFromBossDeath).toBe(false);

    // Reentrant subscriber during run_end: populate ALL per-tick scratch buffers AFTER consumeSimEvents
    // entry cleanup (right before swapping s.sim) so deleting ANY cleanup line in the early-return guard fails!
    const dummyEvent: SimEvent = {
      type: 'run_end',
      tick: 500,
      outcome: 'defeat',
      finalTide: 2,
      kills: 10,
      score: 200,
    };
    const dummyProjSnap = { preHitIdsRef: [42] as readonly number[] | null };
    let swappedSim = false;
    store.subscribe(() => {
      if (!swappedSim) {
        swappedSim = true;
        s.frameShakeActive = true;
        s.pendingFrameShakeMag = 18;
        s.pendingFrameShakeSuppressed = true;
        s.pendingFrameShakeFromBossDeath = true;
        s.hitBatchView.push({ x: 1, y: 2 });
        s.killBatchView.push({ x: 3, y: 4 });
        s.preStepProjectiles[0] = dummyProjSnap;
        s.preStepProjectileCount = 1;
        s.preStepProjById.set(1, dummyProjSnap);
        s.freshHpTrailIdsScratch.add(99);
        s.aliveIdScratch.add(77);
        s.aliveProjIdScratchValid = true;
        s.sameTickFireRayCount = 3;
        s.hasPreStepLaw3Hot = true;
        s.preStepLaw3HotBeforeTick = true;
        s.handledHitAudioEventsScratch.push(dummyEvent);
        s.handledTurretHitAudioEventsScratch.push(dummyEvent);
        s.sim = { ...s.sim };
      }
    });

    s.sim.phase = 'defeat';
    s.sim.tide = 2;
    s.sim.kills = 10;
    const hitstop = s.consumeSimEvents([dummyEvent]);

    expect(hitstop).toBe(false);
    expect(swappedSim).toBe(true);
    expect(s.hitBatchView.length).toBe(0);
    expect(s.killBatchView.length).toBe(0);
    expect(s.pendingFrameShakeMag).toBe(0);
    expect(s.pendingFrameShakeSuppressed).toBe(false);
    expect(s.pendingFrameShakeFromBossDeath).toBe(false);
    expect(s.preStepProjectileCount).toBe(0);
    expect(s.preStepProjById.size).toBe(0);
    expect(dummyProjSnap.preHitIdsRef).toBeNull();
    expect(s.freshHpTrailIdsScratch.size).toBe(0);
    expect(s.aliveIdScratch.size).toBe(0);
    expect(s.aliveProjIdScratchValid).toBe(false);
    expect(s.sameTickFireRayCount).toBe(0);
    expect(s.hasPreStepLaw3Hot).toBe(false);
    expect(s.preStepLaw3HotBeforeTick).toBe(false);
    expect(s.handledHitAudioEventsScratch.length).toBe(0);
    expect(s.handledTurretHitAudioEventsScratch.length).toBe(0);

    s.events.emit('shutdown');
  });

  it('24a. [Merge R1 P1-1] Blocks Showcase equip_and_launch and handleAlreadyUnlockedInShowcase under future_version_conflict without calling store.selectTurret()', () => {
    type ShowcaseFutureAccess = U1bSceneAccess & {
      stepTurretShowcase: (delta: number) => void;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean, allowAck?: boolean) => void;
      handleAlreadyUnlockedInShowcase: (store: ReturnType<AshtideScene['getMetaStore']>, turretId: string, def: unknown) => void;
      turretShowcase: { isOpen: () => boolean };
    };

    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 300,
      totalAshEarned: 300,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as ShowcaseFutureAccess;
    const store = scene.getMetaStore();

    // Open Armory + Showcase preview on unlocked non-selected turret 'ridgebreaker'
    s.sim.phase = 'defeat';
    s.openArmory(0);
    s.openTurretShowcase('ridgebreaker', 'preview', false);
    expect(s.turretShowcase.isOpen()).toBe(true);

    // Another tab writes v99 future save -> enter future_version_conflict
    const v99Payload = { ...createDefaultMetaSaveData(), schemaVersion: 99, ash: 500, totalAshEarned: 500 };
    const v99Raw = JSON.stringify({ v: 99, checksum: computeMetaChecksum(v99Payload), payload: v99Payload });
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    store.syncFromStorage();
    expect(store.hasExternalFutureVersionConflict()).toBe(true);

    const selectSpy = vi.spyOn(store, 'selectTurret');
    s.handleShowcaseLaunchAction(true, true);
    expect(selectSpy).not.toHaveBeenCalled();
    expect(store.getState().selectedTurretId).toBe('ashrain');
    expect(s.armoryOpen).toBe(true);
    expect(s.turretShowcase.isOpen()).toBe(true);
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    // Also verify handleAlreadyUnlockedInShowcase cross-tab race path never calls selectTurret under v99 conflict
    const ridgeDef = store.getCatalogSnapshot().turrets.find((t) => t.id === 'ridgebreaker')!.def;
    s.armoryNotice = '';
    s.handleAlreadyUnlockedInShowcase(store, 'ridgebreaker', ridgeDef);
    expect(selectSpy).not.toHaveBeenCalled();
    expect(store.getState().selectedTurretId).toBe('ashrain');
    expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

    selectSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('24b. [Merge R1 P1-2] Single-slot boot SecurityError recovery with unchanged disk does NOT bump lastRecoveredLoadStatusSeq or re-toast after Armory ack', () => {
    const backing = createMemoryStorage();
    const validData = migrateAndSanitizeMetaSave({
      ash: 190,
      totalAshEarned: 190,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
    });
    // Disk has corrupt primary + valid backup; at boot, reading primary throws transient SecurityError
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_on_disk');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(validData)));

    let failPrimaryRead = true;
    mockWin.localStorage = {
      getItem: (k) => {
        if (failPrimaryRead && k === META_SAVE_KEY) {
          throw new DOMException('Transient SecurityError', 'SecurityError');
        }
        return backing.getItem(k);
      },
      setItem: (k, v) => backing.setItem(k, v),
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    const store = scene.getMetaStore();

    // Boot recovered from .bak with partial readError (seq === 1) -> boot toast fired
    expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
    expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
    expect(s.a11yToastLabel.visible).toBe(true);

    // Dismiss boot toast (seq=1) -> primary read recovers with disk completely unchanged
    // MUST NOT bump seq (1 -> 2) or re-fire duplicate toast!
    s.a11yToastMs = 0;
    s.a11yToastLabel.setVisible(false);

    failPrimaryRead = false;
    store.syncFromStorage();
    expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
    expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
    expect(store.getLastSaveResult().ok).toBe(true);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(s.a11yToastMs).toBe(0);

    // Opening, rendering, and closing Armory now cleanly acknowledges seq=1
    s.sim.phase = 'combat';
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('已从备份恢复');
    s.closeArmoryResumeRun(false);
    expect(s.latchedBootSaveStatus).toBeNull();
    expect(s.bootRecoveryStatusAcknowledged).toBe(true);

    s.events.emit('shutdown');
  });

  it('25. [Wave-18 P1-3] T20 Climax Act 3 active: true -> false triggers exact 1 full-alpha renderEndOverlay redraw across fastCompleteMatch, fastRollMatch, and slow endKey paths with 0 steady-state redraws afterward', () => {
    type ClimaxAct3SceneAccess = U1bSceneAccess & {
      accessibility: { flashEnabled: boolean; flashIntensity: number };
      overlayGfx: { clear: () => unknown };
      overlayTitle: { alpha: number; visible: boolean; text: string };
      settlementClimaxSubtitleLabel: { alpha: number; visible: boolean; text: string };
      overlayStats: { alpha: number; visible: boolean; text: string };
      settlementCtaLabel: { alpha: number; visible: boolean; text: string };
      overlayHint: { alpha: number; visible: boolean; text: string };
      climaxVictoryOutro: {
        update: (dtMs: number, a11y: { flashEnabled: boolean; flashIntensity: number }) => {
          active: boolean;
          isClimax: boolean;
          act: string;
          settlementBackdropAlpha: number;
        };
        getSnapshot: () => {
          active: boolean;
          isClimax: boolean;
          act: string;
          settlementBackdropAlpha: number;
        };
        reset: () => void;
      };
      renderEndOverlay: (...args: unknown[]) => void;
    };

    const runTransitionCase = (mode: 'fastComplete' | 'fastRoll' | 'slowEndKey'): void => {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 10 });
      scene.create();
      const s = scene as unknown as ClimaxAct3SceneAccess;

      s.sim.tide = 20;
      s.sim.phase = 'victory';
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1500,
          targetId: 9101,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 350,
          radius: 51,
          angle: -Math.PI / 2,
          overkillDamage: 20,
          isCrit: true,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        {
          type: 'run_end',
          tick: 1500,
          outcome: 'victory',
          finalTide: 20,
          kills: 180,
          score: 12000,
        },
      ]);

      // Advance into early Act 3 (elapsedMs = 3580ms -> settlementElapsedMs = 80ms < 220ms -> translucent fadeAlpha < 1)
      const act3Snap = s.climaxVictoryOutro.update(3580, s.accessibility);
      expect(act3Snap.active).toBe(true);
      expect(act3Snap.isClimax).toBe(true);
      expect(act3Snap.act).toBe('settlement');
      expect(act3Snap.settlementBackdropAlpha).toBeGreaterThan(0.1);
      expect(act3Snap.settlementBackdropAlpha).toBeLessThan(0.8);

      s.settlementRollMs = mode === 'fastRoll' ? 120 : SETTLEMENT_ROLL_DURATION_MS;
      s.renderOverlays();
      expect(s.overlayTitle.alpha).toBeCloseTo(act3Snap.settlementBackdropAlpha, 4);
      expect(s.overlayTitle.alpha).toBeLessThan(0.8);

      const renderEndSpy = vi.spyOn(s, 'renderEndOverlay');
      const clearSpy = vi.spyOn(s.overlayGfx, 'clear');

      // Breathing frame while Act 3 is active MUST keep redrawing
      s.renderOverlays();
      expect(renderEndSpy, `${mode}: active Act 3 frame redraws`).toHaveBeenCalledTimes(1);
      expect(clearSpy, `${mode}: active Act 3 frame clears overlay`).toHaveBeenCalledTimes(1);

      renderEndSpy.mockClear();
      clearSpy.mockClear();

      // Transition Act 3 active: true -> false
      s.climaxVictoryOutro.reset();
      expect(s.climaxVictoryOutro.getSnapshot().active).toBe(false);
      if (mode === 'slowEndKey') {
        s.metaStoreRevision += 1;
      }

      // Transition frame MUST execute exact 1 full-alpha renderEndOverlay() to clear Act 3 translucent residual
      s.renderOverlays();
      expect(renderEndSpy, `${mode}: Act 3 true->false transition triggers exact 1 redraw`).toHaveBeenCalledTimes(1);
      expect(clearSpy, `${mode}: Act 3 true->false transition clears overlay once`).toHaveBeenCalledTimes(1);
      expect(s.overlayTitle.alpha, `${mode}: overlayTitle restored to alpha 1`).toBe(1);
      expect(s.settlementClimaxSubtitleLabel.alpha, `${mode}: climaxSubtitle restored to alpha 1`).toBe(1);
      expect(s.overlayStats.alpha, `${mode}: overlayStats restored to alpha 1`).toBe(1);
      expect(s.settlementCtaLabel.alpha, `${mode}: settlementCtaLabel restored to alpha 1`).toBe(1);
      expect(s.overlayHint.alpha, `${mode}: overlayHint restored to alpha 1`).toBe(1);

      // Subsequent steady-state frames (active === false) MUST perform 0 redraws
      for (let i = 0; i < 6; i += 1) {
        s.renderOverlays();
      }
      expect(renderEndSpy, `${mode}: steady-state after Act 3 end performs 0 redraws`).toHaveBeenCalledTimes(1);
      expect(clearSpy, `${mode}: steady-state after Act 3 end performs 0 clears`).toHaveBeenCalledTimes(1);

      renderEndSpy.mockRestore();
      clearSpy.mockRestore();
      s.events.emit('shutdown');
    };

    runTransitionCase('fastComplete');
    runTransitionCase('fastRoll');
    runTransitionCase('slowEndKey');
  });

  it('26. [Wave-18 P2-2 (a)] caches Armory MetaCatalogSnapshot across 420ms 60Hz unlock pulse frames (exact 1 getCatalogSnapshot call) and refreshes immediately when metaStoreRevision bumps', () => {
    type PulseCacheSceneAccess = U1bSceneAccess & {
      armoryUnlockPulseMs: number;
      armoryUnlockPulseRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
      overlayGfx: { clear: () => unknown };
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 100 });
    scene.create();
    const s = scene as unknown as PulseCacheSceneAccess;
    const store = scene.getMetaStore();

    s.openArmory(0);
    s.renderOverlays();

    // Purchase bonus Lv.1 to start the 420ms unlock pulse
    const hullBonus = store.getCatalogSnapshot().bonuses[0]!;
    s.handleArmoryBonusAction(hullBonus, 0);
    expect(s.armoryUnlockPulseMs).toBe(420);
    expect(s.armoryUnlockPulseRect).not.toBeNull();

    const revisionDuringPulse = s.metaStoreRevision;
    const snapSpy = vi.spyOn(store, 'getCatalogSnapshot');
    const clearSpy = vi.spyOn(s.overlayGfx, 'clear');

    // Drive full 420ms pulse + final pulse-clear frame at 60Hz (~30 frames)
    for (let f = 0; f < 30; f += 1) {
      scene.update(1000 + f * 16.67, 16.67);
    }

    expect(s.metaStoreRevision).toBe(revisionDuringPulse);
    expect(s.armoryUnlockPulseMs).toBe(0);
    expect(s.armoryUnlockPulseRect).toBeNull();
    expect(clearSpy.mock.calls.length).toBeGreaterThanOrEqual(20);
    expect(snapSpy).toHaveBeenCalledTimes(1);

    // Mutate store -> metaStoreRevision bumps -> next render refreshes snapshot immediately
    store.resetForTesting({ ash: 250 });
    expect(s.metaStoreRevision).toBeGreaterThan(revisionDuringPulse);
    snapSpy.mockClear();
    s.renderOverlays();
    expect(snapSpy).toHaveBeenCalledTimes(1);
    expect(s.armoryHeaderAsh.text).toContain('灰烬 250');

    // Further redraw with same revision (e.g. notice change without store mutation) reuses cached snapshot
    s.armoryNotice = '仅文案刷新验证缓存命中';
    s.renderOverlays();
    expect(snapSpy).toHaveBeenCalledTimes(1);

    snapSpy.mockRestore();
    clearSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('27a. Armory card/bonus slot clicks perform exact 1 syncFromStorage(), enforce pre-sync occlusion guard on boot recovery badge, and clear stale insufficientAshTarget on cross-tab unlock/upgrade', () => {
    type SlotSyncAccess = U1bSceneAccess & {
      getArmoryCardSlotRect: (i: number) => { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
      getArmoryBonusSlotRect: (i: number) => { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
      armoryInsufficientAshTarget: { readonly kind: string; readonly id: string; readonly level?: number } | null;
      bootRecoveryBadgeVisibleInArmorySession: boolean;
    };

    // (i) Normal card & bonus clicks must call syncFromStorage() exact 1 time (no double-sync)
    {
      const backing = createMemoryStorage();
      const base = migrateAndSanitizeMetaSave({ ash: 500, totalAshEarned: 500 });
      saveMetaSave(backing, base);
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SlotSyncAccess;
      const store = scene.getMetaStore();
      s.openArmory(0);
      s.renderOverlays();

      const cardRect = s.getArmoryCardSlotRect(0);
      const bonusRect = s.getArmoryBonusSlotRect(0);
      const syncSpy = vi.spyOn(store, 'syncFromStorage');

      s.handleArmoryClick(cardRect.x + cardRect.w / 2, cardRect.y + cardRect.h / 2, false);
      expect(syncSpy).toHaveBeenCalledTimes(1);

      syncSpy.mockClear();
      s.handleArmoryClick(bonusRect.x + bonusRect.w / 2, bonusRect.y + bonusRect.h / 2, false);
      expect(syncSpy).toHaveBeenCalledTimes(1);

      syncSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // (ii) Occluded boot recovery badge (v99 conflict) healed during a card-slot cross-tab click MUST clear
    // bootRecoveryBadgeVisibleInArmorySession (so closing Armory without rendering preserves latchedBootSaveStatus)
    // AND clear stale armoryInsufficientAshTarget when another tab unlocked the card.
    {
      const backing = createMemoryStorage();
      const recoveredData = migrateAndSanitizeMetaSave({
        ash: 10,
        totalAshEarned: 10,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SlotSyncAccess;
      const store = scene.getMetaStore();
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Click card slot 0 with insufficient ash to arm armoryInsufficientAshTarget
      const cardRect = s.getArmoryCardSlotRect(0);
      const unlockableCard0 = store.getCatalogSnapshot().cards.find((c) => !c.starter)!;
      s.handleArmoryClick(cardRect.x + cardRect.w / 2, cardRect.y + cardRect.h / 2, false);
      expect(s.armoryInsufficientAshTarget?.kind).toBe('card');
      expect(s.armoryInsufficientAshTarget?.id).toBe(unlockableCard0.id);

      // Another tab writes v99 conflict (occluding badge without a fresh render yet)
      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      store.syncFromStorage();
      expect(store.hasExternalFutureVersionConflict()).toBe(true);

      // Before next render, storage heals to v2 with unlockableCard0 already unlocked by another tab
      const healedUnlocked = migrateAndSanitizeMetaSave({
        ...recoveredData,
        ash: 100,
        totalAshEarned: 100,
        unlockedCardIds: [...recoveredData.unlockedCardIds, unlockableCard0.id],
      });
      saveMetaSave(backing, healedUnlocked);

      // Click card slot 0 -> sync heals v99 + triggers cross-tab early return:
      // MUST clear bootRecoveryBadgeVisibleInArmorySession AND clear stale armoryInsufficientAshTarget!
      s.handleArmoryClick(cardRect.x + cardRect.w / 2, cardRect.y + cardRect.h / 2, false);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);
      expect(s.armoryInsufficientAshTarget).toBeNull();
      expect(s.armoryNotice).toContain('存档已同步');

      // Closing Armory without rendering must preserve latchedBootSaveStatus!
      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryStatusAcknowledged).toBe(false);
      s.events.emit('shutdown');
    }

    // (iii) Same occlusion + stale insufficientAshTarget clearing on bonus-slot cross-tab upgrade
    {
      const backing = createMemoryStorage();
      const recoveredData = migrateAndSanitizeMetaSave({
        ash: 5,
        totalAshEarned: 5,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      });
      backing.setItem(META_SAVE_KEY, '{corrupt_primary');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(recoveredData)));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SlotSyncAccess;
      const store = scene.getMetaStore();
      s.sim.phase = 'combat';
      s.openArmory(0);
      s.renderOverlays();
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      const bonusRect = s.getArmoryBonusSlotRect(0);
      s.handleArmoryClick(bonusRect.x + bonusRect.w / 2, bonusRect.y + bonusRect.h / 2, false);
      expect(s.armoryInsufficientAshTarget?.kind).toBe('bonus');

      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      store.syncFromStorage();
      expect(store.hasExternalFutureVersionConflict()).toBe(true);

      const healedBonus = migrateAndSanitizeMetaSave({
        ...recoveredData,
        ash: 50,
        totalAshEarned: 50,
        bonusLevels: { ...recoveredData.bonusLevels, hull_reinforce: 1 },
      });
      saveMetaSave(backing, healedBonus);

      s.handleArmoryClick(bonusRect.x + bonusRect.w / 2, bonusRect.y + bonusRect.h / 2, false);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);
      expect(s.armoryInsufficientAshTarget).toBeNull();
      expect(s.armoryNotice).toContain('存档已同步');

      s.closeArmoryResumeRun(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      s.events.emit('shutdown');
    }

    // (iv) Non-vacuous armoryInsufficientAshTarget clearing on cross-tab card unlock & bonus upgrade when ash decreases
    // (subscriber leaves armoryInsufficientAshTarget intact because nextState.ash <= prevAsh and target remains unresolved)
    {
      // Card slot 0 cross-tab unlock while armoryInsufficientAshTarget points to locked card slot 1
      const backing = createMemoryStorage();
      const base = migrateAndSanitizeMetaSave({ ash: 70, totalAshEarned: 70 });
      saveMetaSave(backing, base);
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SlotSyncAccess;
      const store = scene.getMetaStore();
      s.openArmory(0);
      s.renderOverlays();

      const unlockableCards = store.getCatalogSnapshot().cards.filter((c) => !c.starter);
      const card0 = unlockableCards[0]!;
      const card1 = unlockableCards.find((c, idx) => idx > 0 && c.cost > 70) ?? unlockableCards[1]!;
      const card1SlotIdx = unlockableCards.indexOf(card1);
      expect(card1.cost).toBeGreaterThan(70);

      // Click unaffordable card1 -> arms armoryInsufficientAshTarget on card1
      const card1Rect = s.getArmoryCardSlotRect(card1SlotIdx);
      s.handleArmoryClick(card1Rect.x + card1Rect.w / 2, card1Rect.y + card1Rect.h / 2, false);
      expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: card1.id });

      // Another tab spends 65 ash to unlock card0 (ash drops 70 -> 5, card1 still locked & unaffordable)
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ...base,
          ash: 5,
          totalAshEarned: 70,
          unlockedCardIds: [...base.unlockedCardIds, card0.id],
        }),
      );

      // Assert target is STILL armed immediately before clicking card slot 0
      expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: card1.id });
      const card0Rect = s.getArmoryCardSlotRect(0);
      s.handleArmoryClick(card0Rect.x + card0Rect.w / 2, card0Rect.y + card0Rect.h / 2, false);
      expect(s.armoryNotice).toContain('存档已同步');
      expect(s.armoryInsufficientAshTarget).toBeNull();
      s.events.emit('shutdown');
    }

    {
      // Bonus slot 0 cross-tab upgrade while armoryInsufficientAshTarget points to locked card slot 0
      const backing = createMemoryStorage();
      const base = migrateAndSanitizeMetaSave({ ash: 30, totalAshEarned: 30 });
      saveMetaSave(backing, base);
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SlotSyncAccess;
      const store = scene.getMetaStore();
      s.openArmory(0);
      s.renderOverlays();

      const card0Rect = s.getArmoryCardSlotRect(0);
      const unlockableCard0 = store.getCatalogSnapshot().cards.filter((c) => !c.starter)[0]!;
      expect(unlockableCard0.cost).toBeGreaterThan(30);
      s.handleArmoryClick(card0Rect.x + card0Rect.w / 2, card0Rect.y + card0Rect.h / 2, false);
      expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: unlockableCard0.id });

      // Another tab spends 20 ash to upgrade hull_reinforce to Lv.1 (ash drops 30 -> 10, card0 still unaffordable)
      saveMetaSave(
        backing,
        migrateAndSanitizeMetaSave({
          ...base,
          ash: 10,
          totalAshEarned: 30,
          bonusLevels: { ...base.bonusLevels, hull_reinforce: 1 },
        }),
      );

      expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: unlockableCard0.id });
      const bonus0Rect = s.getArmoryBonusSlotRect(0);
      s.handleArmoryClick(bonus0Rect.x + bonus0Rect.w / 2, bonus0Rect.y + bonus0Rect.h / 2, false);
      expect(s.armoryNotice).toContain('存档已同步');
      expect(s.armoryInsufficientAshTarget).toBeNull();
      s.events.emit('shutdown');
    }
  });

  it('27b. Direct handleArmoryCardAction/handleArmoryBonusAction under ?cards=all refreshes stale locked/non-maxed entries from store while preserving synthetic dev unlocked/maxed entries', () => {
    const backing = createMemoryStorage();
    const base = migrateAndSanitizeMetaSave({
      ash: 200,
      totalAshEarned: 200,
      bonusLevels: { hull_reinforce: 5, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
    });
    const unlockableCard0 = new AshtideScene().getMetaStore().getCatalogSnapshot().cards.find((c) => !c.starter)!;
    const withUnlockedCard = migrateAndSanitizeMetaSave({
      ...base,
      unlockedCardIds: [...base.unlockedCardIds, unlockableCard0.id],
    });
    saveMetaSave(backing, withUnlockedCard);
    mockWin.localStorage = backing;
    mockWin.location.search = '?cards=all';

    try {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      const store = scene.getMetaStore();
      s.openArmory(0);

      // Pass stale locked card entry while real store already has it unlocked -> MUST read live unlocked state
      const staleLockedCard: MetaCardCatalogEntry = { ...unlockableCard0, unlocked: false };
      s.handleArmoryCardAction(staleLockedCard, 0);
      expect(s.armoryNotice).toContain('已解锁并加入抽卡池');

      // Pass stale non-maxed bonus entry while real store already has hull_reinforce maxed -> MUST read live maxed state
      const liveHull = store.getCatalogSnapshot().bonuses[0]!;
      expect(liveHull.isMaxed).toBe(true);
      const staleNonMaxedHull: MetaBonusCatalogEntry = { ...liveHull, level: 0, isMaxed: false, nextCost: 20 };
      s.handleArmoryBonusAction(staleNonMaxedHull, 0);
      expect(s.armoryNotice).toContain('已达最高等级');

      // Synthetic dev-unlocked card (not unlocked in store, rev unchanged) is still preserved
      const lockedCard1 = store.getCatalogSnapshot().cards.filter((c) => !c.starter)[1]!;
      expect(lockedCard1.unlocked).toBe(false);
      s.handleArmoryCardAction({ ...lockedCard1, unlocked: true }, 1);
      expect(s.armoryNotice).toContain('已入池');

      // Synthetic dev-maxed bonus (not maxed in store, rev unchanged) is still preserved
      const nonMaxedBonus1 = store.getCatalogSnapshot().bonuses[1]!;
      expect(nonMaxedBonus1.id).toBe('barrel_calibration');
      expect(nonMaxedBonus1.isMaxed).toBe(false);
      expect(nonMaxedBonus1.nextCost).not.toBeNull();
      s.armoryNotice = '';
      s.handleArmoryBonusAction({ ...nonMaxedBonus1, isMaxed: true, nextCost: null }, 1);
      expect(s.armoryNotice).toContain('已达最高等级');

      s.events.emit('shutdown');
    } finally {
      mockWin.location.search = '';
    }
  });

  it('27c. 60Hz Armory unlock pulse frames make 0 store.getState() allocations by reusing cached snapshot.selectedTurretId', () => {
    type PulseStateSpyAccess = U1bSceneAccess & {
      armoryUnlockPulseMs: number;
      overlayGfx: { clear: () => unknown };
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 100 });
    scene.create();
    const s = scene as unknown as PulseStateSpyAccess;
    const store = scene.getMetaStore();

    s.openArmory(0);
    s.renderOverlays();

    const hullBonus = store.getCatalogSnapshot().bonuses[0]!;
    s.handleArmoryBonusAction(hullBonus, 0);
    expect(s.armoryUnlockPulseMs).toBe(420);

    // Prime first post-purchase frame (warms paused backdrop + cached Armory snapshot), then verify all remaining 60Hz pulse frames make 0 getState() calls
    scene.update(983.33, 16.67);
    const getStateSpy = vi.spyOn(store, 'getState');
    const clearSpy = vi.spyOn(s.overlayGfx, 'clear');

    for (let f = 0; f < 30; f += 1) {
      scene.update(1000 + f * 16.67, 16.67);
    }

    expect(s.armoryUnlockPulseMs).toBe(0);
    expect(clearSpy.mock.calls.length).toBeGreaterThanOrEqual(20);
    expect(getStateSpy).toHaveBeenCalledTimes(0);

    getStateSpy.mockRestore();
    clearSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('28a. [Retro Audit Defect 2] Preserves Armory insufficient-ash notice and locked pulse when cross-tab sync drops Ash without resolving target, and clears both on handleArmoryTurretAction cross-tab early return', () => {
    type Defect2Access = U1bSceneAccess & {
      getArmoryCardSlotRect: (i: number) => { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
      armoryInsufficientAshTarget: { readonly kind: string; readonly id: string; readonly level?: number } | null;
      armoryLockedPulseMs: number;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
    };

    const backing = createMemoryStorage();
    const base = migrateAndSanitizeMetaSave({ ash: 70, totalAshEarned: 70 });
    saveMetaSave(backing, base);
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Defect2Access;
    const store = scene.getMetaStore();
    s.openArmory(0);
    s.renderOverlays();

    const unlockableCards = store.getCatalogSnapshot().cards.filter((c) => !c.starter);
    const card0 = unlockableCards[0]!;
    const card1 = unlockableCards.find((c, idx) => idx > 0 && c.cost > 70) ?? unlockableCards[1]!;
    const card1Idx = unlockableCards.indexOf(card1);
    const card1Rect = s.getArmoryCardSlotRect(card1Idx);

    // Click unaffordable card1 -> sets '灰烬不足' notice, locked pulse, and armoryInsufficientAshTarget
    s.handleArmoryClick(card1Rect.x + card1Rect.w / 2, card1Rect.y + card1Rect.h / 2, false);
    expect(s.armoryNotice.startsWith('灰烬不足')).toBe(true);
    expect(s.armoryLockedPulseMs).toBeGreaterThan(0);
    expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: card1.id });

    // Another tab spends 65 Ash unlocking card0 (Ash drops 70 -> 5, card1 still unaffordable)
    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ...base,
        ash: 5,
        totalAshEarned: 70,
        unlockedCardIds: [...base.unlockedCardIds, card0.id],
      }),
    );
    store.syncFromStorage();

    // Notice, locked pulse, and target MUST all survive intact (not wiped by duplicate unconditional block!)
    expect(s.armoryNotice.startsWith('灰烬不足')).toBe(true);
    expect(s.armoryLockedPulseMs).toBeGreaterThan(0);
    expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: card1.id });

    // Now test handleArmoryTurretAction cross-tab early return clears both locked pulse & armoryInsufficientAshTarget
    // Re-arm locked pulse on card1 at 5 Ash, then Tab B unlocks ridgebreaker while ash stays 5
    s.handleArmoryClick(card1Rect.x + card1Rect.w / 2, card1Rect.y + card1Rect.h / 2, false);
    expect(s.armoryLockedPulseMs).toBeGreaterThan(0);
    expect(s.armoryInsufficientAshTarget).toEqual({ kind: 'card', id: card1.id });

    saveMetaSave(
      backing,
      migrateAndSanitizeMetaSave({
        ...base,
        ash: 5,
        totalAshEarned: 70,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: [...base.unlockedCardIds, card0.id],
      }),
    );
    // Keyboard turret slot 1 action hits cross-tab early return (preSyncLockedUnaffordable && entry.unlocked)
    s.handleArmoryTurretAction(1, false);
    expect(s.armoryNotice).toContain('存档已同步');
    expect(s.armoryLockedPulseMs).toBe(0);
    expect(s.armoryInsufficientAshTarget).toBeNull();

    s.events.emit('shutdown');
  });

  it('28b. [Retro Audit Defect 3] Deduplicates Showcase launch/step syncFromStorage(), preserves Cross-Tab Race Guard #1 when cache is unprimed, and clears stale cache after local Showcase unlock', () => {
    type Defect3Access = U1bSceneAccess & {
      armoryInputLockMs: number;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      turretShowcase: { isOpen: () => boolean };
    };

    const SHOWCASE_LAUNCH_CENTER = {
      x: SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w / 2,
      y: SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h / 2,
    };
    const SHOWCASE_NEXT_CENTER = {
      x: 454 + 20, // SHOWCASE_NEXT_BTN center (x=454, y=150, w=40, h=28)
      y: 150 + 14,
    };

    // (i) Unprimed cachedShowcaseActionState (no renderOverlays after openTurretShowcase):
    // Tab B adds 200 Ash -> clicking Showcase Launch runs syncFromStorage() ONCE & Guard #1 blocks silent 80 Ash spend!
    {
      const backing = createMemoryStorage();
      const base = migrateAndSanitizeMetaSave({ ash: 0, totalAshEarned: 0 });
      saveMetaSave(backing, base);
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Defect3Access;
      const store = scene.getMetaStore();
      s.sim.phase = 'defeat';
      s.openArmory(0);
      // Open Showcase directly on locked ridgebreaker WITHOUT calling renderOverlays() (cache is null)
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      expect(s.turretShowcase.isOpen()).toBe(true);

      // Tab B earns 200 Ash
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 200, totalAshEarned: 200 }));

      const syncSpy = vi.spyOn(store, 'syncFromStorage');
      const purchaseSpy = vi.spyOn(store, 'purchaseTurret');
      s.handleArmoryClick(SHOWCASE_LAUNCH_CENTER.x, SHOWCASE_LAUNCH_CENTER.y, false);

      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(purchaseSpy).not.toHaveBeenCalled();
      expect(store.getState().unlockedTurretIds).not.toContain('ridgebreaker');
      expect(store.getState().ash).toBe(200);

      // Also verify clicking Showcase Next '>' calls syncFromStorage() exact 1 time (not 2)
      syncSpy.mockClear();
      s.armoryInputLockMs = 0;
      s.handleArmoryClick(SHOWCASE_NEXT_CENTER.x, SHOWCASE_NEXT_CENTER.y, false);
      expect(syncSpy).toHaveBeenCalledTimes(1);

      syncSpy.mockRestore();
      purchaseSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // (ii) Local unlock inside Showcase clears stale 'unlock' cache so immediate Launch launches instead of false-firing Guard #2
    {
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Defect3Access;
      const store = scene.getMetaStore();
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      // Prime cachedShowcaseActionState to actionKind === 'unlock'
      s.renderOverlays();

      // First click unlocks ridgebreaker and stays in Showcase ('unlock' mode)
      s.handleArmoryClick(SHOWCASE_LAUNCH_CENTER.x, SHOWCASE_LAUNCH_CENTER.y, false);
      expect(store.getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(s.turretShowcase.isOpen()).toBe(true);

      // Immediately click Launch BEFORE next renderOverlays() -> MUST close Showcase & launch (NOT false-fire Guard #2!)
      s.armoryInputLockMs = 0;
      s.handleArmoryClick(SHOWCASE_LAUNCH_CENTER.x, SHOWCASE_LAUNCH_CENTER.y, false);
      expect(s.turretShowcase.isOpen()).toBe(false);
      expect(s.armoryOpen).toBe(false);
      expect(s.sim.phase).toBe('combat');

      s.events.emit('shutdown');
    }
  });

  it('28c. [Retro Audit Defect 5] Desktop pointermove ignores non-finite NaN/Infinity coordinates in combat and upgrade phases without poisoning aimX/aimY', () => {
    type AimMoveAccess = U1bSceneAccess & {
      aimX: number;
      aimY: number;
      hoveredUpgradeIndex: number;
      input: { emit: (event: string, ...args: unknown[]) => void };
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as AimMoveAccess;

    const makeDesktopMove = (x: number, y: number) => ({
      id: 0,
      pointerId: 0,
      x,
      y,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
      event: { pointerType: 'mouse' },
    });

    // Establish valid finite combat aim
    s.sim.phase = 'combat';
    s.input.emit('pointermove', makeDesktopMove(240, 360));
    expect(Number.isFinite(s.aimX)).toBe(true);
    expect(Number.isFinite(s.aimY)).toBe(true);
    const validCombatAimX = s.aimX;
    const validCombatAimY = s.aimY;

    // Emit NaN and Infinity pointermove in combat -> aimX/aimY MUST remain finite and unchanged
    s.input.emit('pointermove', makeDesktopMove(Number.NaN, Number.NaN));
    expect(s.aimX).toBe(validCombatAimX);
    expect(s.aimY).toBe(validCombatAimY);
    s.input.emit('pointermove', makeDesktopMove(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY));
    expect(s.aimX).toBe(validCombatAimX);
    expect(s.aimY).toBe(validCombatAimY);

    // Emit NaN and Infinity pointermove in upgrade phase -> aimX/aimY MUST remain finite and unchanged
    s.sim.phase = 'upgrade';
    s.hoveredUpgradeIndex = 1;
    s.input.emit('pointermove', makeDesktopMove(Number.NaN, 300));
    expect(s.aimX).toBe(validCombatAimX);
    expect(s.aimY).toBe(validCombatAimY);
    expect(s.hoveredUpgradeIndex).toBe(-1);
    s.hoveredUpgradeIndex = 1;
    s.input.emit('pointermove', makeDesktopMove(200, Number.POSITIVE_INFINITY));
    expect(s.aimX).toBe(validCombatAimX);
    expect(s.aimY).toBe(validCombatAimY);
    expect(s.hoveredUpgradeIndex).toBe(-1);

    s.events.emit('shutdown');
  });

  it('29. [Merge R1 Defect 2] handleWindowStorage with key:null (localStorage.clear) respects Armory boot-recovery occlusion guard', () => {
    const backing = new Map<string, string>();
    const storageListeners = new Set<(ev: { key?: string | null; storageArea?: unknown }) => void>();
    const mockStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      clear: () => {
        backing.clear();
      },
    };
    const origWindow = (globalThis as { window?: unknown }).window;
    const stubWin = {
      localStorage: mockStorage,
      location: { search: '' },
      addEventListener: (type: string, fn: (ev: { key?: string | null; storageArea?: unknown }) => void) => {
        if (type === 'storage') {
          storageListeners.add(fn);
        }
      },
      removeEventListener: (type: string, fn: (ev: { key?: string | null; storageArea?: unknown }) => void) => {
        if (type === 'storage') {
          storageListeners.delete(fn);
        }
      },
    };
    (globalThis as { window?: unknown }).window = stubWin;

    try {
      // Seed corrupt primary + valid .bak -> boot recovered_from_backup (seq = 1)
      const base = migrateAndSanitizeMetaSave({ ash: 120, totalAshEarned: 120 });
      backing.set(META_SAVE_KEY, '{corrupt_boot');
      backing.set(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(base)));

      const store = new MetaProgressionStore(mockStorage);
      expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

      const scene = new AshtideScene();
      const s = scene as unknown as U1bSceneAccess & {
        metaStore: MetaProgressionStore;
        latchedBootSaveStatus: string | null;
        bootRecoveryBadgeVisibleInArmorySession: boolean;
        toggleArmory: () => void;
      };
      s.metaStore = store;
      scene.create();

      // Open Armory and render 1 frame so bootRecoveryBadgeVisibleInArmorySession === true
      s.openArmory();
      s.renderOverlays();
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Enter future_version_conflict occlusion WITHOUT an intervening Armory render
      const futurePayload = { ...base, schemaVersion: 3 };
      const futureRaw = JSON.stringify({
        v: 3,
        checksum: computeMetaChecksum(futurePayload),
        payload: futurePayload,
      });
      backing.set(META_SAVE_KEY, futureRaw);
      backing.set(META_SAVE_BACKUP_KEY, futureRaw);
      store.syncFromStorage();
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      // Another tab calls localStorage.clear() -> storage event with key: null
      backing.clear();
      for (const listener of storageListeners) {
        listener({ key: null, storageArea: mockStorage });
      }
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      // Occlusion guard MUST have cleared bootRecoveryBadgeVisibleInArmorySession before clearing conflict!
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(false);

      // Closing Armory without re-rendering MUST NOT prematurely clear latchedBootSaveStatus!
      s.toggleArmory();
      expect(s.armoryOpen).toBe(false);
      expect(s.latchedBootSaveStatus).toBe('recovered_from_backup');

      s.events.emit('shutdown');
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it('30. [Wave-32Q] Heals partial .bak QuotaExceededError via retryBackupMirror() on visibilitychange(hidden) and pagehide while keeping healthy & future_version_conflict paths zero-write', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 300,
      totalAshEarned: 300,
    });

    let failBakWrites = false;
    let setItemCalls = 0;
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        setItemCalls += 1;
        if (failBakWrites && k === META_SAVE_BACKUP_KEY) {
          throw new DOMException('Backup quota full', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // 30a. Transient .bak-only QuotaExceededError (primarySaved: true, backupSaved: false)
    //      -> quota recovers -> visibilitychange(hidden) immediately heals .bak!
    failBakWrites = true;
    const hullRes = scene.getMetaStore().purchaseBonus('hull_reinforce');
    expect(hullRes.ok).toBe(true);
    const failBeforeHidden = scene.getMetaStore().getLastSaveResult();
    expect(failBeforeHidden.ok).toBe(false);
    expect(failBeforeHidden.primarySaved).toBe(true);
    expect(failBeforeHidden.backupSaved).toBe(false);
    const primaryAfterHull = backing.getItem(META_SAVE_KEY);
    expect(primaryAfterHull).not.toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).not.toBe(primaryAfterHull);

    failBakWrites = false;
    s.pointerDownLeft = true;
    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult()).toEqual({ ok: true });
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(primaryAfterHull);

    // 30b. Transient .bak-only QuotaExceededError (primarySaved: true, backupSaved: false)
    //      -> quota recovers -> pagehide immediately heals .bak!
    failBakWrites = true;
    const barrelRes = scene.getMetaStore().purchaseBonus('barrel_calibration');
    expect(barrelRes.ok).toBe(true);
    const failBeforePageHide = scene.getMetaStore().getLastSaveResult();
    expect(failBeforePageHide.ok).toBe(false);
    expect(failBeforePageHide.primarySaved).toBe(true);
    expect(failBeforePageHide.backupSaved).toBe(false);
    const primaryAfterBarrel = backing.getItem(META_SAVE_KEY);
    expect(primaryAfterBarrel).not.toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).not.toBe(primaryAfterBarrel);

    failBakWrites = false;
    s.pointerDownLeft = true;
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(s.pointerDownLeft).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult()).toEqual({ ok: true });
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(primaryAfterBarrel);

    // 30c. Healthy counterexample: visibilitychange(hidden) & pagehide perform ZERO disk writes & 0 revision bumps
    const revHealthy = s.metaStoreRevision;
    const writesBeforeHealthy = setItemCalls;
    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(s.metaStoreRevision).toBe(revHealthy);
    expect(setItemCalls).toBe(writesBeforeHealthy);

    // 30d. High-version conflict counterexamples (both freshly-detected during unload sync and active conflict):
    //      ZERO disk writes on visibilitychange(hidden) & pagehide!
    failBakWrites = true;
    const coolRes = scene.getMetaStore().purchaseBonus('cooling_manifold');
    expect(coolRes.ok).toBe(true);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    expect(scene.getMetaStore().getLastSaveResult().primarySaved).toBe(true);
    expect(scene.getMetaStore().getLastSaveResult().backupSaved).toBe(false);

    // Another tab upgrades disk to v99 while our pending .bak mirror is still queued
    failBakWrites = false;
    const v99Raw = makeV99Raw(999);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    const writesBeforeV99Unload = setItemCalls;

    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(setItemCalls).toBe(writesBeforeV99Unload);
    expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);
    expect(backing.getItem(META_SAVE_KEY)).toBe(v99Raw);
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(v99Raw);

    // Under active future_version_conflict, clearing both keys + hidden/pagehide still writes ZERO times
    backing.removeItem(META_SAVE_KEY);
    backing.removeItem(META_SAVE_BACKUP_KEY);
    const writesBeforeClearedConflict = setItemCalls;
    mockDoc.hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
    for (const fn of winListeners.get('pagehide') ?? []) {
      fn();
    }
    expect(setItemCalls).toBe(writesBeforeClearedConflict);
    expect(backing.getItem(META_SAVE_KEY)).toBeNull();
    expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

    s.events.emit('shutdown');
  });

  it('30a. [Supply UX Defect 1 Scene] cross-tab firstDefeatSupplyAsh strip adopts reconciled store.lastRunSettlement (clears fake newBest & reentrant stale supply)', () => {
    let blockWrites = true;
    const backing = createMemoryStorage();
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    s.sim.phase = 'defeat';
    s.sim.tide = 1;
    s.sim.kills = 5;
    s.settleRunOnce({ outcome: 'defeat', finalTide: 1, kills: 5 });
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.renderOverlays();
    expect(s.settlementNewBestLabel.visible).toBe(true);

    // Tab B has veteran progress (bestTide: 5, ash: 100); quota clears -> syncFromStorage strips supply & reconciles newBest
    const veteran = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 100,
      stats: { runsCompleted: 3, victories: 0, bestTide: 5, totalKills: 120 },
    });
    backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
    blockWrites = false;
    scene.getMetaStore().syncFromStorage();
    s.renderOverlays();

    const view = scene.getRunSettlementViewState()!;
    expect(view.settlement?.firstDefeatSupplyAsh).toBeUndefined();
    expect(view.settlement?.totalAshEarned).toBe(4);
    expect(view.settlement?.isNewBestTide).toBe(false);
    expect(view.newBestBadgeText).toBe('');
    expect(s.settlementNewBestLabel.visible).toBe(false);

    s.events.emit('shutdown');
  });

  it('30b. [Supply UX Defects 2 & 5] futureVersionConflict suppresses Settlement affordable/save-fail contradiction and hides Armory locked-turret preview badges', () => {
    const backing = createMemoryStorage();
    const base = migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 });
    saveMetaSave(backing, base);
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    s.sim.phase = 'defeat';
    s.sim.tide = 3;
    s.sim.kills = 30;
    s.settleRunOnce({ outcome: 'defeat', finalTide: 3, kills: 30 });
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;

    // Cross-tab v99 save locks storage read-only
    const v99Raw = makeV99Raw(500);
    backing.setItem(META_SAVE_KEY, v99Raw);
    backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
    scene.getMetaStore().syncFromStorage();
    s.renderOverlays();

    const view = scene.getRunSettlementViewState()!;
    expect(view.futureVersionConflict).toBe(true);
    expect(view.hasAffordableUnlock).toBe(false);
    expect(view.unlockProgressRatio).toBe(0);
    expect(view.unlockTeaserText).not.toContain('可解锁');
    expect(view.secondaryHintText).not.toContain('存档写入失败');
    expect(view.secondaryHintText).toContain('只读');
    expect(s.overlayHint.text).not.toContain('存档写入失败');
    expect(s.settlementMilestoneLabel.text).not.toContain('可解锁');

    // Open Armory under futureVersionConflict -> locked turrets MUST NOT render cyan preview triangles (试射 badge)
    s.openArmory();
    const triSpy = vi.spyOn(s.overlayGfx, 'fillTriangle');
    s.renderOverlays();
    // Locked turret grid spans y in [186, 420] inside ARMORY_PANEL; only unlocked/preview button (y=154..182) can draw triangles, NOT locked turret slots
    const lockedSlotTriangles = triSpy.mock.calls.filter(
      ([, y0]) => typeof y0 === 'number' && y0 >= 186 && y0 <= 420,
    );
    expect(lockedSlotTriangles).toHaveLength(0);
    triSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('30c. [Supply UX Defect 3] rolling back an offline Armory bonus purchase after cross-tab supply strip clears stale notice instead of promoting green upgrade text', () => {
    let blockWrites = true;
    const backing = createMemoryStorage();
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;

    // Run-1 defeat under QuotaExceeded -> +20 Ash (incl. +16 supply) queued
    s.sim.phase = 'defeat';
    s.sim.tide = 1;
    s.sim.kills = 5;
    s.settleRunOnce({ outcome: 'defeat', finalTide: 1, kills: 5 });
    s.openArmory();
    const hullBonus = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
    s.handleArmoryBonusAction(hullBonus, 0);
    expect(s.armoryNotice).toContain('已强化 壁垒补强');
    expect(s.armoryNotice).toContain('未能写入存档');

    // Tab B spent the real 20 Ash on cooling_manifold Lv.1 (hull_reinforce stays 0); quota clears
    const tabB = migrateAndSanitizeMetaSave({
      ash: 0,
      totalAshEarned: 20,
      bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 1, ash_salvage: 0 },
      stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 5 },
    });
    backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
    blockWrites = false;
    scene.getMetaStore().syncFromStorage();

    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(0);
    expect(s.armoryNotice).not.toContain('已强化 壁垒补强');

    s.events.emit('shutdown');
  });

  it('30d. [E2E S2 Real Bug] closing and reopening Armory without an intervening meta write acknowledges boot recovery header to 存档已载入, and re-surfaces on a fresh recovery seq', () => {
    const backing = createMemoryStorage();
    const returningSave = migrateAndSanitizeMetaSave({
      ash: 345,
      totalAshEarned: 520,
      stats: { runsCompleted: 3, victories: 1, bestTide: 9, totalKills: 240 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    backing.setItem(META_SAVE_KEY, '{corrupt_primary');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(returningSave)));
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess & { toggleArmory: () => void };
    expect(scene.getMetaStore().getLoadStatus()).toBe('recovered_from_backup');

    // Open Armory -> shows recovered badge
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toBe('灰烬 345 · 已从备份恢复');

    // Close and reopen WITHOUT any meta-save write (loadStatus still 'recovered_from_backup')
    s.toggleArmory();
    expect(s.armoryOpen).toBe(false);
    expect(scene.getMetaStore().getLoadStatus()).toBe('recovered_from_backup');
    s.openArmory();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toBe('灰烬 345 · 存档已载入');

    // A brand-new mid-session backup recovery (seq 1 -> 2) MUST re-surface the badge cleanly
    backing.setItem(META_SAVE_KEY, '{corrupt_again_mid_session');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(returningSave)));
    scene.getMetaStore().syncFromStorage();
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toBe('灰烬 345 · 已从备份恢复');

    // Cross-type mid-session recovery (boot recovered_from_backup -> mid-session legacy v1 migrated without intervening write)
    // MUST display the newer latched '存档已升级' (#93c5fd) instead of stale boot '已从备份恢复' (#fbbf24)!
    const newerLegacyV1 = migrateAndSanitizeMetaSave({
      ash: 400,
      totalAshEarned: 600,
      stats: { runsCompleted: 4, victories: 1, bestTide: 9, totalKills: 300 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    backing.setItem(META_SAVE_KEY, JSON.stringify({ ...newerLegacyV1, schemaVersion: 1 }));
    backing.removeItem(META_SAVE_BACKUP_KEY);
    scene.getMetaStore().syncFromStorage();
    expect(scene.getMetaStore().getLoadStatus()).toBe('recovered_from_backup');
    expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('migrated');
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toBe('灰烬 400 · 存档已升级');
    expect(s.armoryHeaderAsh.style.color).toBe('#93c5fd');

    s.events.emit('shutdown');
  });

  it('30e. [Audit 9cfc5c40 P1] unparseable mid-session corruption on a fresh store fires recovery toast, displays 坏档已修复 in Armory across heal and pre-heal storage sync, and acknowledges cleanly on close/reopen', () => {
    // Scenario A (writable openArmory flow): fresh boot -> both keys corrupted with unparseable junk ->
    // openArmory() runs syncFromStorage() + retryBackupMirror() (healing to 'ok') -> MUST still show toast +
    // '灰烬 0 · 坏档已修复' until player closes Armory, then acknowledge to '灰烬 0 · 存档已载入'.
    {
      const backing = createMemoryStorage();
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess & {
        toggleArmory: () => void;
        bootRecoveryBadgeVisibleInArmorySession: boolean;
        lastAcknowledgedRecoverySeq: number;
      };
      expect(scene.getMetaStore().getLoadStatus()).toBe('fresh');
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(0);

      backing.setItem(META_SAVE_KEY, '{corrupt_fresh_primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt_fresh_backup');

      s.openArmory();
      s.renderOverlays();
      expect(scene.getMetaStore().getLoadStatus()).toBe('ok');
      expect(scene.getMetaStore().wasRepairedFromCorruption()).toBe(true);
      expect(scene.getMetaStore().getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('repaired_corrupt'));
      expect(s.armoryHeaderAsh.text).toBe('灰烬 0 · 坏档已修复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.toggleArmory();
      expect(s.armoryOpen).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(1);
      expect(s.latchedBootSaveStatus).toBeNull();

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toBe('灰烬 0 · 存档已载入');

      s.events.emit('shutdown');
    }

    // Scenario B (pre-heal cross-tab storage event while Armory is open): fresh boot -> open Armory ->
    // storage event delivers unparseable corruption (loadStatus='repaired_corrupt', not yet healed) ->
    // toast fires, header shows '坏档已修复', bootRecoveryBadgeVisibleInArmorySession=true -> closing Armory
    // acknowledges seq=1 even if loadStatus remains 'repaired_corrupt' with no intervening write!
    {
      const backing = createMemoryStorage();
      mockWin.localStorage = backing;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess & {
        toggleArmory: () => void;
        bootRecoveryBadgeVisibleInArmorySession: boolean;
        lastAcknowledgedRecoverySeq: number;
      };
      expect(scene.getMetaStore().getLoadStatus()).toBe('fresh');

      s.openArmory();
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toBe('灰烬 0 · 新存档');

      backing.setItem(META_SAVE_KEY, '{corrupt_open_armory_primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt_open_armory_backup');
      scene.getMetaStore().syncFromStorage();
      s.renderOverlays();

      expect(scene.getMetaStore().getLoadStatus()).toBe('repaired_corrupt');
      expect(scene.getMetaStore().getLastRecoveredLoadStatusSeq()).toBe(1);
      expect(s.a11yToastLabel.visible).toBe(true);
      expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('repaired_corrupt'));
      expect(s.armoryHeaderAsh.text).toBe('灰烬 0 · 坏档已修复');
      expect(s.bootRecoveryBadgeVisibleInArmorySession).toBe(true);

      s.toggleArmory();
      expect(s.armoryOpen).toBe(false);
      expect(s.lastAcknowledgedRecoverySeq).toBe(1);
      expect(scene.getMetaStore().getLoadStatus()).toBe('repaired_corrupt');

      // Re-display Armory without any intervening heal/write: acknowledged seq=1 MUST normalize header to '存档已载入'
      s.armoryOpen = true;
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toBe('灰烬 0 · 存档已载入');

      s.events.emit('shutdown');
    }
  });

  it('31. [Wave-32R] Enforces futureVersionConflict readonly parity across Turret Showcase CTA, badge, roster mask, click guard & v2 recovery cache invalidation', () => {
    // --- Part 1: Pure computeShowcaseActionState contract under futureVersionConflict ---
    const showcaseBase = {
      mode: 'preview' as const,
      unlocked: true,
      equipped: true,
      ash: 400,
      cost: 80,
      activeMidRunProgress: false,
      restartArmed: false,
    };

    const futureLockedRich = computeShowcaseActionState({
      ...showcaseBase,
      unlocked: false,
      equipped: false,
      ash: 400,
      cost: 120,
      futureVersionConflict: true,
    });
    expect(futureLockedRich.actionKind).toBe('locked_insufficient');
    expect(futureLockedRich.launchTone).toBe('muted');
    expect(futureLockedRich.launchLabel).toBe('高版本只读');
    expect(futureLockedRich.launchTextColor).toBe('#cbd5e1');
    expect(futureLockedRich.badgeText).toBe('高版本只读 · 仅试射');
    expect(futureLockedRich.badgeColor).toBe('#fca5a5');
    expect(futureLockedRich.hintText).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);
    expect(futureLockedRich.hintColor).toBe('#fca5a5');

    const futureLockedPoor = computeShowcaseActionState({
      ...showcaseBase,
      unlocked: false,
      equipped: false,
      ash: 10,
      cost: 120,
      futureVersionConflict: true,
    });
    expect(futureLockedPoor).toEqual(futureLockedRich);

    const futureUnlockedUnequipped = computeShowcaseActionState({
      ...showcaseBase,
      unlocked: true,
      equipped: false,
      ash: 400,
      cost: 80,
      futureVersionConflict: true,
    });
    expect(futureUnlockedUnequipped).toEqual(futureLockedRich);

    const futureEquipped = computeShowcaseActionState({
      ...showcaseBase,
      unlocked: true,
      equipped: true,
      futureVersionConflict: true,
    });
    expect(futureEquipped.actionKind).toBe('launch');
    expect(futureEquipped.launchTone).toBe('amber');
    expect(futureEquipped.launchLabel).toBe('立即出击');

    const normalLockedRich = computeShowcaseActionState({
      ...showcaseBase,
      unlocked: false,
      equipped: false,
      ash: 400,
      cost: 120,
      futureVersionConflict: false,
    });
    expect(normalLockedRich.actionKind).toBe('unlock');
    expect(normalLockedRich.launchTone).toBe('emerald');
    expect(normalLockedRich.launchLabel).toBe('解锁并试射 (-120)');

    const normalUnlockedUnequipped = computeShowcaseActionState({
      ...showcaseBase,
      unlocked: true,
      equipped: false,
      futureVersionConflict: false,
    });
    expect(normalUnlockedUnequipped.actionKind).toBe('equip_and_launch');
    expect(normalUnlockedUnequipped.launchLabel).toBe('装配并出击');

    // --- Part 2: Live AshtideScene Turret Showcase integration & v2 recovery ---
    type Wave32RShowcaseSceneAccess = U1bSceneAccess & {
      overlayGfx: {
        clear: () => unknown;
        fillStyle: (color: number, alpha?: number) => unknown;
        fillRect: (x: number, y: number, w: number, h: number) => unknown;
      };
      showcaseBadgeLabel: { text: string; visible: boolean; style: { color: string } };
      showcaseLaunchLabel: { text: string; visible: boolean; style: { color: string } };
      showcaseRenderOptsScratch: {
        launchButtonTone: string;
        affordableTurretMask: number;
      };
      turretShowcase: {
        isOpen: () => boolean;
      };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean, allowAck?: boolean) => void;
    };

    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32RShowcaseSceneAccess;
    const store = scene.getMetaStore();

    type DrawnRect = { x: number; y: number; w: number; h: number; color: number; alpha: number };
    let curColor = 0;
    let curAlpha = 1;
    let drawnRects: DrawnRect[] = [];
    const origClear = s.overlayGfx.clear.bind(s.overlayGfx);
    const origFillStyle = s.overlayGfx.fillStyle.bind(s.overlayGfx);
    const origFillRect = s.overlayGfx.fillRect.bind(s.overlayGfx);
    s.overlayGfx.clear = () => {
      drawnRects = [];
      return origClear();
    };
    s.overlayGfx.fillStyle = (color: number, alpha = 1) => {
      curColor = color;
      curAlpha = alpha;
      return origFillStyle(color, alpha);
    };
    s.overlayGfx.fillRect = (x: number, y: number, w: number, h: number) => {
      drawnRects.push({ x, y, w, h, color: curColor, alpha: curAlpha });
      return origFillRect(x, y, w, h);
    };

    const countShowcasePadlockRects = (): number =>
      drawnRects.filter(
        (r) =>
          r.x >= SHOWCASE_LAUNCH_BTN.x + 2 &&
          r.x + r.w < SHOWCASE_LAUNCH_BTN.x + 36 &&
          r.y >= SHOWCASE_LAUNCH_BTN.y + 2 &&
          r.y + r.h <= SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h - 2,
      ).length;

    try {
      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      store.syncFromStorage();
      expect(store.hasExternalFutureVersionConflict()).toBe(true);

      s.openArmory(0);
      const selectSpy = vi.spyOn(store, 'selectTurret');
      const purchaseSpy = vi.spyOn(store, 'purchaseTurret');

      // Unlocked non-equipped turret ('ridgebreaker') -> muted padlock CTA, readonly badge, affordableTurretMask === 0, zero-write click guard
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('高版本只读');
      expect(s.showcaseLaunchLabel.style.color).toBe('#cbd5e1');
      expect(s.showcaseBadgeLabel.text).toBe('高版本只读 · 仅试射');
      expect(s.showcaseBadgeLabel.style.color).toBe('#fca5a5');
      expect(s.showcaseRenderOptsScratch.launchButtonTone).toBe('muted');
      expect(s.showcaseRenderOptsScratch.affordableTurretMask).toBe(0);
      expect(countShowcasePadlockRects()).toBe(5);
      expect(
        drawnRects.some(
          (r) =>
            r.color === ARMORY_SHOWCASE_COLORS.rosterPipAffordable &&
            r.x >= SHOWCASE_ROSTER_STRIP_RECT.x &&
            r.x + r.w <= SHOWCASE_ROSTER_STRIP_RECT.x + SHOWCASE_ROSTER_STRIP_RECT.w &&
            r.y >= SHOWCASE_ROSTER_STRIP_RECT.y &&
            r.y + r.h <= SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h,
        ),
      ).toBe(false);

      const stateBeforeClick = store.getState();
      s.armoryNotice = '';
      s.handleShowcaseLaunchAction(true, true);
      expect(selectSpy).not.toHaveBeenCalled();
      expect(purchaseSpy).not.toHaveBeenCalled();
      expect(store.getState()).toEqual(stateBeforeClick);
      expect(s.turretShowcase.isOpen()).toBe(true);
      expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

      // Locked nominally affordable turret ('mawbore', cost 120 <= 400 Ash) -> muted padlock CTA, affordableTurretMask === 0, zero-write click guard
      s.openTurretShowcase('mawbore', 'preview', false);
      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('高版本只读');
      expect(s.showcaseBadgeLabel.text).toBe('高版本只读 · 仅试射');
      expect(s.showcaseRenderOptsScratch.launchButtonTone).toBe('muted');
      expect(s.showcaseRenderOptsScratch.affordableTurretMask).toBe(0);
      expect(countShowcasePadlockRects()).toBe(5);

      s.armoryNotice = '';
      s.handleShowcaseLaunchAction(true, true);
      expect(selectSpy).not.toHaveBeenCalled();
      expect(purchaseSpy).not.toHaveBeenCalled();
      expect(store.getState()).toEqual(stateBeforeClick);
      expect(s.turretShowcase.isOpen()).toBe(true);
      expect(s.armoryNotice).toBe(ARMORY_FUTURE_VERSION_READONLY_NOTICE);

      // Equipped current turret ('ashrain') -> retains amber launch CTA without gold affordable roster pips
      s.openTurretShowcase('ashrain', 'preview', false);
      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('立即出击');
      expect(s.showcaseRenderOptsScratch.launchButtonTone).toBe('amber');
      expect(s.showcaseRenderOptsScratch.affordableTurretMask).toBe(0);
      expect(countShowcasePadlockRects()).toBe(0);

      // Recovery back to valid v2 -> Showcase action & roster caches invalidate immediately
      s.openTurretShowcase('mawbore', 'preview', false);
      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('高版本只读');

      saveMetaSave(backing, {
        ...base,
        ash: 400,
        totalAshEarned: 400,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      store.syncFromStorage();
      expect(store.hasExternalFutureVersionConflict()).toBe(false);

      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('解锁并试射 (-120)');
      expect(s.showcaseRenderOptsScratch.launchButtonTone).toBe('emerald');
      expect(s.showcaseRenderOptsScratch.affordableTurretMask).not.toBe(0);
      expect(countShowcasePadlockRects()).toBe(0);

      selectSpy.mockRestore();
      purchaseSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('32a. [Save UX Polish #1] offline purchase rollback clears celebratory unlock pulse, displays explanatory rollback notice, and downgrades open unlock Showcase to preview', () => {
    type RollbackSceneAccess = U1bSceneAccess & {
      armoryUnlockPulseMs: number;
      armoryUnlockPulseRect: unknown;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
    };

    // Part 1: Offline bonus rollback clears armoryUnlockPulseMs and surfaces calm explanation
    {
      let blockWrites = true;
      const backing = createMemoryStorage();
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as RollbackSceneAccess;
      try {
        s.sim.phase = 'defeat';
        s.sim.tide = 1;
        s.sim.kills = 5;
        s.settleRunOnce({ outcome: 'defeat', finalTide: 1, kills: 5 });
        s.openArmory();
        const hullBonus = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
        s.handleArmoryBonusAction(hullBonus, 0);
        expect(s.armoryUnlockPulseMs).toBeGreaterThan(0);

        // Tab B already spent Ash on cooling_manifold Lv.1 -> quota heals -> hull_reinforce rolls back to Lv.0
        const tabB = migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 20,
          bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 1, ash_salvage: 0 },
          stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 5 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryNotice).toBe('存档已同步：原离线购买因余额变更未保留');
      } finally {
        s.events.emit('shutdown');
      }
    }

    // Part 2: Offline turret unlock opened Unlock Showcase -> cross-tab rollback downgrades Showcase to 'preview'
    {
      let blockWrites = false;
      const backing = createMemoryStorage();
      const base = migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 });
      saveMetaSave(backing, base);
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as RollbackSceneAccess;
      try {
        s.openArmory(0);

        // Pointer-unlock ridgebreaker (index 1, cost 80) offline -> enters Unlock Showcase
        blockWrites = true;
        s.handleArmoryTurretAction(1, true);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');

        // Tab B spent all Ash on a bonus -> ridgebreaker rolls back to locked!
        const spent = migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          bonusLevels: { hull_reinforce: 2, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(spent)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(spent)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        expect(scene.getMetaStore().getState().unlockedTurretIds).not.toContain('ridgebreaker');
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(s.armoryUnlockPulseMs).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }
    }
  });

  it('32b. [Save UX Polish #2] async background saveFailed while Armory is open appends save-failure suffix to positive notice so red warning tint matches text, then strips cleanly on recovery', () => {
    let blockWrites = false;
    const backing = createMemoryStorage();
    const base = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    saveMetaSave(backing, base);
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess & {
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
    };
    try {
      s.openArmory(0);

      // Equip ridgebreaker while writes succeed -> clean positive notice with no failure suffix
      s.handleArmoryTurretAction(1, false);
      expect(s.armoryNotice).toContain('已装配');
      expect(s.armoryNotice).not.toContain('未能写入存档');

      // Background storage write fails while Armory remains open
      blockWrites = true;
      scene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
      s.renderOverlays();

      expect(s.armoryNotice).toContain('未能写入存档');
      expect(s.armoryNoticeLabel.text).toContain('未能写入存档');
      expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');

      // Storage recovers -> suffix strips cleanly back to positive notice
      blockWrites = false;
      scene.getMetaStore().syncFromStorage();
      s.renderOverlays();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
      expect(s.armoryNotice).toContain('已装配');
      expect(s.armoryNotice).not.toContain('未能写入存档');
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('32c. [Save UX Polish #3] cross-tab veteran sync stripping firstDefeatSupplyAsh fires gentle explanation toast on Settlement/Armory without clobbering corrupt-save recovery toast', () => {
    // Part 1: Veteran cross-tab save strips +16 supply while viewing Settlement -> gentle explanation toast fires
    {
      let blockWrites = true;
      const backing = createMemoryStorage();
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      try {
        s.sim.phase = 'defeat';
        s.sim.tide = 1;
        s.sim.kills = 5;
        s.settleRunOnce({ outcome: 'defeat', finalTide: 1, kills: 5 });
        expect(s.lastRunSettlement?.firstDefeatSupplyAsh).toBe(16);
        s.a11yToastLabel.setVisible(false);
        s.a11yToastMs = 0;

        const veteran = migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          stats: { runsCompleted: 3, victories: 0, bestTide: 5, totalKills: 120 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        expect(s.lastRunSettlement?.firstDefeatSupplyAsh).toBeUndefined();
        expect(s.a11yToastLabel.visible).toBe(true);
        expect(s.a11yToastLabel.text).toBe('已同步存档，首次探索补给已核销');
      } finally {
        s.events.emit('shutdown');
      }
    }

    // Part 2: Corrupt-save repair on the same tick MUST keep higher-priority corruption recovery toast intact
    {
      let blockWrites = true;
      const backing = createMemoryStorage();
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as U1bSceneAccess;
      try {
        s.sim.phase = 'defeat';
        s.sim.tide = 1;
        s.sim.kills = 5;
        s.settleRunOnce({ outcome: 'defeat', finalTide: 1, kills: 5 });
        s.a11yToastLabel.setVisible(false);
        s.a11yToastMs = 0;

        backing.setItem(META_SAVE_KEY, '{corrupt_supply_strip_primary');
        backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt_supply_strip_backup');
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        expect(s.lastRunSettlement?.firstDefeatSupplyAsh).toBeUndefined();
        expect(s.a11yToastLabel.visible).toBe(true);
        expect(s.a11yToastLabel.text).toBe(formatBootSaveRecoveryNotice('repaired_corrupt'));
      } finally {
        s.events.emit('shutdown');
      }
    }
  });

  it('32d. [Save UX Polish #4] offline bonus upgrade Lv.1->Lv.2 rolled back to pre-existing Lv.1 suppresses phantom run-start loadout cue, while Lv.1->Lv.2->Lv.3 rolled back to Lv.2 honestly announces Lv.2', () => {
    type BannerCueSceneAccess = U1bSceneAccess & {
      bannerSubtitleText: string;
      startNewRun: (seed?: number) => void;
    };

    // Part 1: Pre-existing Lv.1 -> offline Lv.2 -> rolled back to Lv.1 -> NO phantom Lv.1 cue on startNewRun()
    {
      let blockWrites = false;
      const backing = createMemoryStorage();
      const baseLv1 = migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 120,
        bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      });
      saveMetaSave(backing, baseLv1);
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as BannerCueSceneAccess;
      try {
        s.openArmory(0);

        blockWrites = true;
        const hullBonus = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
        s.handleArmoryBonusAction(hullBonus, 0);
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(2);

        // Tab B spent the 100 Ash on cooling_manifold -> hull_reinforce stays at pre-existing Lv.1
        const tabBSpent = migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 120,
          bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 2, ash_salvage: 0 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(tabBSpent)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(tabBSpent)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);

        s.startNewRun(20261213);
        expect(s.bannerSubtitleText).toBe('');
      } finally {
        s.events.emit('shutdown');
      }
    }

    // Part 2: Pre-existing Lv.1 -> offline Lv.2 + Lv.3 -> Tab B leaves enough for Lv.2 only -> honestly announces Lv.2
    {
      let blockWrites = false;
      const backing = createMemoryStorage();
      const baseLv1 = migrateAndSanitizeMetaSave({
        ash: 300,
        totalAshEarned: 320,
        bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
      });
      saveMetaSave(backing, baseLv1);
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as BannerCueSceneAccess;
      try {
        s.openArmory(0);

        blockWrites = true;
        const lv2Entry = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
        const lv2Cost = lv2Entry.nextCost!;
        s.handleArmoryBonusAction(lv2Entry, 0);
        s.handleArmoryBonusAction(scene.getMetaStore().getCatalogSnapshot().bonuses[0]!, 0);
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(3);

        // Tab B drops Ash to exact cost of Lv.2 (Lv.2 succeeds on replay, Lv.3 rolls back)
        const tabBPartial = migrateAndSanitizeMetaSave({
          ash: lv2Cost,
          totalAshEarned: 320,
          bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 1, ash_salvage: 0 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(tabBPartial)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(tabBPartial)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(2);

        s.startNewRun(20261213);
        expect(s.bannerSubtitleText).toContain('壁垒补强 Lv.2');
      } finally {
        s.events.emit('shutdown');
      }
    }
  });

  it('32e. [Audit c708a102 #1] clearing insufficient-ash or transient v99 notice never drops pending offline purchase tracking before rollback', () => {
    type Audit1Access = U1bSceneAccess & {
      armoryUnlockPulseMs: number;
      armoryUnlockPulseDeferredInShowcase: boolean;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
      closeTurretShowcase: () => void;
    };

    // Trigger A: Offline buy hull_reinforce -> click unaffordable cooling_manifold within 340ms ->
    //            Tab B buys cooling_manifold (rolls back hull_reinforce) -> MUST still clear pulse & show rollback notice!
    {
      let blockWrites = false;
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 20, totalAshEarned: 20 }));
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Audit1Access;
      try {
        s.openArmory(0);
        blockWrites = true;
        const bonuses = scene.getMetaStore().getCatalogSnapshot().bonuses;
        s.handleArmoryBonusAction(bonuses[0]!, 0); // hull_reinforce Lv.1 (-20)
        expect(s.armoryUnlockPulseMs).toBeGreaterThan(0);
        s.handleArmoryBonusAction(bonuses[2]!, 2); // cooling_manifold unaffordable (0 < 20)
        expect(s.armoryNotice).toContain('灰烬不足');

        const tabB = migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 20,
          bonusLevels: { hull_reinforce: 0, barrel_calibration: 0, cooling_manifold: 1, ash_salvage: 0 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryNotice).toBe('存档已同步：原离线购买因余额变更未保留');
      } finally {
        s.events.emit('shutdown');
      }
    }

    // Trigger B: Offline unlock ridgebreaker into Unlock Showcase -> transient v99 conflict -> heals to broke v2 ->
    //            Showcase MUST downgrade to 'preview' & closing Showcase MUST NOT fire deferred unlock pulse on locked slot!
    {
      let blockWrites = false;
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Audit1Access;
      try {
        s.openArmory(0);
        blockWrites = true;
        s.handleArmoryTurretAction(1, true); // ridgebreaker (-80) -> Unlock Showcase
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(true);

        const v99Raw = makeV99Raw(500);
        backing.setItem(META_SAVE_KEY, v99Raw);
        backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
        scene.getMetaStore().syncFromStorage();
        expect(scene.getMetaStore().hasExternalFutureVersionConflict()).toBe(true);

        const broke = migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          bonusLevels: { hull_reinforce: 2, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(broke)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(broke)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        expect(scene.getMetaStore().getState().unlockedTurretIds).not.toContain('ridgebreaker');
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryUnlockPulseMs).toBe(0);

        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }
    }
  });

  it('32f. [Audit c708a102 #2] multiple offline purchases track every item so earlier expensive rollback is detected even when later cheap purchase survives', () => {
    type Audit2Access = U1bSceneAccess & {
      armoryUnlockPulseMs: number;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
    };

    let blockWrites = false;
    const backing = createMemoryStorage();
    saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
    mockWin.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Audit2Access;
    try {
      s.openArmory(0);
      blockWrites = true;
      // 1) Keyboard-unlock ridgebreaker (-80, leaves 20 Ash) -> arms unlock pulse on turret slot 1
      s.handleArmoryTurretAction(1, false);
      expect(s.armoryUnlockPulseMs).toBeGreaterThan(0);
      // 2) Immediately upgrade hull_reinforce Lv.1 (-20, leaves 0 Ash) within 340ms cooldown
      s.handleArmoryBonusAction(scene.getMetaStore().getCatalogSnapshot().bonuses[0]!, 0);
      expect(s.armoryNotice).toContain('已强化 壁垒补强');

      // Tab B spent 60 Ash (leaves 40 Ash) -> ridgebreaker (80) rolls back, hull_reinforce (20) survives!
      const tabB = migrateAndSanitizeMetaSave({
        ash: 40,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        bonusLevels: { hull_reinforce: 0, barrel_calibration: 1, cooling_manifold: 1, ash_salvage: 0 },
      });
      backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(tabB)));
      blockWrites = false;
      scene.getMetaStore().syncFromStorage();

      expect(scene.getMetaStore().getState().unlockedTurretIds).not.toContain('ridgebreaker');
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(s.armoryUnlockPulseMs).toBe(0);
      expect(s.armoryNotice).toBe('存档已同步：原离线购买因余额变更未保留');
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('32g. [Audit c708a102 #3 & #4] handleShowcaseLaunchAction reads live post-sync mode/restartArmed without stale cache keys, and showA11yToast guards undefined a11yToastLabel without aborting store subscriber', () => {
    type Audit34Access = U1bSceneAccess & {
      cachedShowcaseActionMode: 'unlock' | 'preview' | null;
      cachedShowcaseActionRestartArmed: boolean | null;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean, allowAck?: boolean) => void;
      pendingFunnelFirstDefeatSupplyAsh: number;
    };

    // Part A (#3): Unlock Showcase mid-run restartArmed -> handleShowcaseLaunchAction syncs rollback ->
    //              cachedShowcaseActionMode MUST reflect live 'preview' & restartArmed=false (not stale 'unlock'/true)!
    {
      let blockWrites = false;
      const backing = createMemoryStorage();
      saveMetaSave(backing, migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 }));
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Audit34Access;
      try {
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        s.sim.kills = 5;
        s.openArmory(0);
        blockWrites = true;
        s.handleArmoryTurretAction(1, true); // ridgebreaker -> Unlock Showcase
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        s.armoryMidRunRestartArmed = true;

        const broke = migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          bonusLevels: { hull_reinforce: 2, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(broke)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(broke)));
        blockWrites = false;

        s.handleShowcaseLaunchAction(true);
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(s.armoryMidRunRestartArmed).toBe(false);
        expect(s.cachedShowcaseActionMode).toBe('preview');
        expect(s.cachedShowcaseActionRestartArmed).toBe(false);
      } finally {
        s.events.emit('shutdown');
      }
    }

    // Part B (#4): Missing a11yToastLabel during supply strip MUST NOT throw or abort subsequent subscriber logic
    {
      let blockWrites = true;
      const backing = createMemoryStorage();
      mockWin.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Audit34Access;
      try {
        s.sim.phase = 'defeat';
        s.sim.tide = 1;
        s.sim.kills = 5;
        s.settleRunOnce({ outcome: 'defeat', finalTide: 1, kills: 5 });
        expect(s.pendingFunnelFirstDefeatSupplyAsh).toBe(16);

        // Simulate missing/uninitialized a11yToastLabel
        (s as unknown as { a11yToastLabel: unknown }).a11yToastLabel = undefined;

        const veteran = migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          stats: { runsCompleted: 3, victories: 0, bestTide: 5, totalKills: 120 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
        blockWrites = false;
        scene.getMetaStore().syncFromStorage();

        // Subsequent subscriber lines AFTER showA11yToast (funnel reconciliation) MUST still execute!
        expect(s.lastRunSettlement?.firstDefeatSupplyAsh).toBeUndefined();
        expect(s.pendingFunnelFirstDefeatSupplyAsh).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }
    }
  });

  it('32a. [Wave-32W] Cat-1: visibilitychange(hidden) & pagehide heal armed pendingBackupMirrorRaw / pendingPrimaryHeal when lastSaveResult.ok === true, stay zero-I/O when healthy, and never resurrect cleared storage', () => {
    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    saveMetaSave(backing, {
      ...base,
      ash: 300,
      totalAshEarned: 300,
    });

    let getItemCalls = 0;
    let setItemCalls = 0;
    mockWin.localStorage = {
      getItem: (k) => {
        getItemCalls += 1;
        return backing.getItem(k);
      },
      setItem: (k, v) => {
        setItemCalls += 1;
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as U1bSceneAccess;
    const store = scene.getMetaStore();

    try {
      // 1) Open Armory while healthy, then externally drop .bak -> read-only click on equipped turret 0
      //    runs prepareArmoryActionSync() which arms pendingBackupMirrorRaw while lastSaveResult.ok stays true.
      s.openArmory(0);
      const primaryRaw = backing.getItem(META_SAVE_KEY);
      expect(primaryRaw).not.toBeNull();
      backing.removeItem(META_SAVE_BACKUP_KEY);

      s.handleArmoryTurretAction(0, false);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();

      // visibilitychange(hidden) MUST flush armed .bak mirror immediately
      mockDoc.hidden = true;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBe(primaryRaw);
      expect(store.getLastSaveResult().ok).toBe(true);

      // 2) Corrupt primary while .bak stays valid -> prepareArmoryActionSync() arms pendingPrimaryHeal
      //    while lastSaveResult.ok stays true -> pagehide MUST heal primary immediately.
      mockDoc.hidden = false;
      backing.setItem(META_SAVE_KEY, '{corrupt-primary');
      s.handleArmoryTurretAction(0, false);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(backing.getItem(META_SAVE_KEY)).toBe('{corrupt-primary');

      for (const fn of winListeners.get('pagehide') ?? []) {
        fn();
      }
      expect(backing.getItem(META_SAVE_KEY)).toBe(backing.getItem(META_SAVE_BACKUP_KEY));
      expect(loadMetaSave(backing).status).toBe('ok');

      // 3) Healthy control: visibilitychange(hidden) & pagehide perform ZERO getItem, ZERO setItem, ZERO revision bumps
      const revBeforeHealthy = s.metaStoreRevision;
      const getsBeforeHealthy = getItemCalls;
      const setsBeforeHealthy = setItemCalls;
      mockDoc.hidden = true;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      for (const fn of winListeners.get('pagehide') ?? []) {
        fn();
      }
      expect(s.metaStoreRevision).toBe(revBeforeHealthy);
      expect(getItemCalls).toBe(getsBeforeHealthy);
      expect(setItemCalls).toBe(setsBeforeHealthy);

      // 4) Externally cleared storage counterexample: armed pendingBackupMirrorRaw MUST NOT resurrect cleared storage
      mockDoc.hidden = false;
      backing.removeItem(META_SAVE_BACKUP_KEY);
      s.handleArmoryTurretAction(0, false);
      expect(store.getLastSaveResult().ok).toBe(true);
      backing.removeItem(META_SAVE_KEY);
      backing.removeItem(META_SAVE_BACKUP_KEY);

      const setsBeforeCleared = setItemCalls;
      mockDoc.hidden = true;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      for (const fn of winListeners.get('pagehide') ?? []) {
        fn();
      }
      expect(setItemCalls).toBe(setsBeforeCleared);
      expect(backing.getItem(META_SAVE_KEY)).toBeNull();
      expect(backing.getItem(META_SAVE_BACKUP_KEY)).toBeNull();
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('32b. [Wave-32W] Cat-3: Armory turret/card/bonus slot clicks enforce preSyncFutureReadOnly guard when v99 clears to v2 on first click, then execute cleanly on second click', () => {
    type Wave32BArmorySceneAccess = U1bSceneAccess & {
      armoryInputLockMs: number;
      armoryInsufficientAshTarget: unknown;
      armoryLockedPulseMs: number;
      soundEngine: { playArmoryAction: (action: string) => void };
      handleArmoryCardSlotAction: (slotIndex: number) => void;
      handleArmoryBonusSlotAction: (slotIndex: number) => void;
    };

    const backing = createMemoryStorage();
    const base = createDefaultMetaSaveData();
    const validV2 = {
      ...base,
      ash: 400,
      totalAshEarned: 400,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'] as Array<'ashrain' | 'ridgebreaker'>,
      selectedTurretId: 'ashrain' as const,
      unlockedCardIds: [] as string[],
    };
    saveMetaSave(backing, validV2);
    mockWin.localStorage = backing;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32BArmorySceneAccess;
    const store = scene.getMetaStore();
    const sfxSpy = vi.spyOn(s.soundEngine, 'playArmoryAction');

    const armClearedFutureConflict = (): void => {
      const v99Raw = makeV99Raw(999);
      backing.setItem(META_SAVE_KEY, v99Raw);
      backing.setItem(META_SAVE_BACKUP_KEY, v99Raw);
      store.syncFromStorage();
      expect(store.hasExternalFutureVersionConflict()).toBe(true);
      s.armoryInsufficientAshTarget = { kind: 'card', id: 'dummy' };
      s.armoryLockedPulseMs = 200;
      s.armoryInputLockMs = 0;
      s.armoryNotice = '';
      sfxSpy.mockClear();
      // Another tab restores valid v2 behind the open Armory
      saveMetaSave(backing, store.getState());
    };

    try {
      s.openArmory(0);

      // 1) Turret slot 1 (unlocked non-equipped 'ridgebreaker') -> 1st click guards, 2nd click equips
      armClearedFutureConflict();
      s.handleArmoryTurretAction(1, true);
      expect(store.hasExternalFutureVersionConflict()).toBe(false);
      expect(store.getState().selectedTurretId).toBe('ashrain');
      expect(store.getState().ash).toBe(400);
      expect(s.turretShowcase.isOpen()).toBe(false);
      expect(s.armoryInsufficientAshTarget).toBeNull();
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      expect(s.armoryNotice).toBe('存档已同步：只读保护已解除 · 请再点确认');
      expect(sfxSpy).toHaveBeenCalledWith('reject');

      s.armoryInputLockMs = 0;
      s.handleArmoryTurretAction(1, true);
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');

      // 2) Turret slot 2 (locked affordable 'mawbore', cost 120 <= 400) -> 1st click guards, 2nd click purchases
      armClearedFutureConflict();
      s.handleArmoryTurretAction(2, true);
      expect(store.getState().ash).toBe(400);
      expect(store.getState().unlockedTurretIds).not.toContain('mawbore');
      expect(s.turretShowcase.isOpen()).toBe(false);
      expect(s.armoryNotice).toBe('存档已同步：只读保护已解除 · 请再点确认');
      expect(sfxSpy).toHaveBeenCalledWith('reject');

      s.armoryInputLockMs = 0;
      s.handleArmoryTurretAction(2, false);
      expect(store.getState().unlockedTurretIds).toContain('mawbore');
      expect(store.getState().ash).toBeLessThan(400);

      // 3) Card slot 0 (locked affordable) -> 1st click guards, 2nd click purchases
      const ashBeforeCard = store.getState().ash;
      const cardsBefore = store.getState().unlockedCardIds.length;
      armClearedFutureConflict();
      s.handleArmoryCardSlotAction(0);
      expect(store.getState().ash).toBe(ashBeforeCard);
      expect(store.getState().unlockedCardIds.length).toBe(cardsBefore);
      expect(s.armoryInsufficientAshTarget).toBeNull();
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      expect(s.armoryNotice).toBe('存档已同步：只读保护已解除 · 请再点确认');
      expect(sfxSpy).toHaveBeenCalledWith('reject');

      s.armoryInputLockMs = 0;
      s.handleArmoryCardSlotAction(0);
      expect(store.getState().unlockedCardIds.length).toBe(cardsBefore + 1);
      expect(store.getState().ash).toBeLessThan(ashBeforeCard);

      // 4) Bonus slot 0 (hull_reinforce Lv.0 affordable) -> 1st click guards, 2nd click upgrades
      const ashBeforeBonus = store.getState().ash;
      armClearedFutureConflict();
      s.handleArmoryBonusSlotAction(0);
      expect(store.getState().ash).toBe(ashBeforeBonus);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(0);
      expect(s.armoryInsufficientAshTarget).toBeNull();
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      expect(s.armoryNotice).toBe('存档已同步：只读保护已解除 · 请再点确认');
      expect(sfxSpy).toHaveBeenCalledWith('reject');

      s.armoryInputLockMs = 0;
      s.handleArmoryBonusSlotAction(0);
      expect(store.getState().bonusLevels.hull_reinforce).toBe(1);
      expect(store.getState().ash).toBeLessThan(ashBeforeBonus);

      sfxSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('32c. [Wave-32W] Cat-3: ?cards=all read-only Turret Showcase locked_insufficient primary CTA emits reject notice, cache reset & reject SFX while preserving locked silent-amber-hint contract', () => {
    type Wave32CShowcaseSceneAccess = U1bSceneAccess & {
      showcaseLaunchLabel: { text: string; visible: boolean; style: { color: string } };
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      soundEngine: { playArmoryAction: (action: string) => void };
      resetArmoryOverlayCache: () => void;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean, allowAck?: boolean) => void;
    };

    mockWin.location.search = '?cards=all';
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32CShowcaseSceneAccess;
    const sfxSpy = vi.spyOn(s.soundEngine, 'playArmoryAction');
    const resetCacheSpy = vi.spyOn(s, 'resetArmoryOverlayCache');

    try {
      s.openArmory(0);
      s.openTurretShowcase('mawbore', 'preview', false);
      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('测试模式只读');

      s.armoryNotice = '';
      s.showcaseInsufficientHintMs = 0;
      s.showcaseInsufficientHintText = '';
      sfxSpy.mockClear();
      resetCacheSpy.mockClear();

      s.handleShowcaseLaunchAction(true, true);
      expect(s.armoryNotice).toBe('测试卡池模式不可消耗灰烬或改写存档');
      expect(resetCacheSpy).toHaveBeenCalled();
      expect(sfxSpy).toHaveBeenCalledWith('reject');
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');
      expect(s.turretShowcase.isOpen()).toBe(true);

      s.renderOverlays();
      expect(s.showcaseHintLabel.text).toBe('测试卡池模式不可消耗灰烬 · 仅限实弹试射');

      sfxSpy.mockRestore();
      resetCacheSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
      mockWin.location.search = '';
    }
  });

  it('32d. [Wave-32W] Cat-6 & Cat-5: Settlement breakdown clamps >424px via cached setScale with cache reset, and clearPendingTouchA11yPillTap() immediately clears amber hold progress bar on PAUSE', () => {
    type Wave32DSceneAccess = U1bSceneAccess & {
      lastRunSettlement: RunAshSettlement | null;
      lastSettlementBreakdownScale: number;
      settlementBreakdownLabel: {
        text: string;
        visible: boolean;
        style: { color: string };
        setScale: (x: number, y?: number) => unknown;
      };
      renderEndOverlay: (g: unknown) => void;
      resetSettlementOverlayCache: () => void;
      clearLazyOverlayHudRefs: () => void;
      touchA11yPillDownPointerId: number | null;
      touchA11yPillDownIndex: number | null;
      touchA11yPillDownMs: number;
      touchA11yPillLongPressTriggered: boolean;
      a11yHoldProgressGfx: { clear: () => unknown } | null;
      lastA11yHoldProgressPx: number;
      getMonotonicNowMs: () => number;
      syncTouchAudioPillHoldProgress: () => void;
      clearPendingTouchA11yPillTap: () => void;
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32DSceneAccess;

    try {
      // --- Part A (Cat-6): Settlement breakdown 424px zero-GC scale clamp ---
      s.sim.phase = 'defeat';
      s.sim.tide = 12;
      s.sim.kills = 120;
      s.sim.summary = {
        outcome: 'defeat',
        finalTide: 12,
        kills: 120,
        scrap: 400,
        score: 9000,
        elapsedMs: 120_000,
      };
      s.lastRunSettlement = {
        outcome: 'victory',
        finalTide: 12,
        kills: 120,
        tideAsh: MAX_SAFE_META_INT,
        killAsh: MAX_SAFE_META_INT,
        victoryBonusAsh: MAX_SAFE_META_INT,
        firstDefeatSupplyAsh: 50,
        salvageLevel: 5,
        salvageMultiplier: 1.5,
        totalAshEarned: MAX_SAFE_META_INT,
        previousAsh: 0,
        newAshBalance: MAX_SAFE_META_INT,
        isNewBestTide: false,
        prevBestTide: 12,
        newBestTide: 12,
      };

      const setScaleSpy = vi.spyOn(s.settlementBreakdownLabel, 'setScale');
      s.renderOverlays();
      const longText = s.settlementBreakdownLabel.text;
      expect(longText.length).toBeGreaterThan(60);
      expect(setScaleSpy).toHaveBeenCalledTimes(1);
      const appliedScale = setScaleSpy.mock.calls[0]![0];
      expect(appliedScale).toBeGreaterThan(0);
      expect(appliedScale).toBeLessThan(1);
      expect(s.lastSettlementBreakdownScale).toBe(appliedScale);

      // Steady-state redraw with identical long text must NOT re-call setScale
      s.renderEndOverlay(s.overlayGfx);
      expect(setScaleSpy).toHaveBeenCalledTimes(1);

      // resetSettlementOverlayCache restores scale back to 1
      s.resetSettlementOverlayCache();
      expect(s.lastSettlementBreakdownScale).toBe(1);
      expect(setScaleSpy).toHaveBeenCalledTimes(2);
      expect(setScaleSpy).toHaveBeenLastCalledWith(1);

      // Short breakdown stays at scale 1 with zero extra setScale calls
      s.lastRunSettlement = {
        ...s.lastRunSettlement,
        outcome: 'defeat',
        tideAsh: 5,
        killAsh: 3,
        victoryBonusAsh: 0,
        firstDefeatSupplyAsh: 0,
        salvageLevel: 0,
        salvageMultiplier: 1,
        totalAshEarned: 8,
        newAshBalance: 8,
      };
      s.renderOverlays();
      expect(s.lastSettlementBreakdownScale).toBe(1);
      expect(setScaleSpy).toHaveBeenCalledTimes(2);

      // clearLazyOverlayHudRefs also resets cached scale to 1
      s.lastSettlementBreakdownScale = 0.75;
      s.clearLazyOverlayHudRefs();
      expect(s.lastSettlementBreakdownScale).toBe(1);
      setScaleSpy.mockRestore();

      // --- Part B (Cat-5): clearPendingTouchA11yPillTap() immediately clears amber hold progress bar ---
      s.touchA11yPillDownPointerId = 7;
      s.touchA11yPillDownIndex = 0;
      s.touchA11yPillDownMs = s.getMonotonicNowMs() - 300;
      s.touchA11yPillLongPressTriggered = false;
      s.syncTouchAudioPillHoldProgress();
      expect(s.lastA11yHoldProgressPx).toBeGreaterThan(0);
      expect(s.a11yHoldProgressGfx).not.toBeNull();

      const clearSpy = vi.spyOn(s.a11yHoldProgressGfx!, 'clear');
      // Scene PAUSE stops update() frames; resetHeldInputs() -> clearPendingTouchA11yPillTap() MUST clear bar immediately
      s.events.emit('pause');
      expect(s.lastA11yHoldProgressPx).toBe(0);
      expect(clearSpy).toHaveBeenCalledTimes(1);

      // Repeated clear when already at 0 short-circuits O(1) without extra graphics clear
      s.clearPendingTouchA11yPillTap();
      expect(clearSpy).toHaveBeenCalledTimes(1);
      clearSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });
});
