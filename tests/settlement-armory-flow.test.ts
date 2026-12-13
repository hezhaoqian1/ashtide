import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_CARD_BY_ID,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_CARD_BY_ID,
  BATCH4B2_EXPANSION_CARDS,
  CARD_VISUAL_META_BY_ID,
  getCardVisualMeta,
  type CardVisualMeta,
} from '../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  META_TURRET_UNLOCKS,
  createDefaultMetaSaveData,
  saveMetaSave,
  type MetaBonusCatalogEntry,
  type MetaCardCatalogEntry,
  type MetaUnlockMilestones,
  type RunAshSettlement,
  type StorageLike,
} from '../src/meta/index.ts';
import {
  ARMORY_OWNED_BONUS_BADGE_H,
  ARMORY_OWNED_BONUS_BADGE_W,
  ARMORY_PREVIEW_BTN,
  ARMORY_SHOWCASE_COLORS,
  SETTLEMENT_BREAKDOWN_Y,
  SETTLEMENT_MILESTONE_BAR,
  SETTLEMENT_NEW_BEST_BADGE,
  SETTLEMENT_RECAP_PANEL,
  SHOWCASE_NEXT_BTN,
  SHOWCASE_PREV_BTN,
  SHOWCASE_ROSTER_STRIP_RECT,
  SHOWCASE_VEIL_RECT,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  ARMORY_CARD_TILE_MAX_WIDTH_PX,
  ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
  RUN_START_LOADOUT_CUE_MAX_WIDTH_PX,
  SETTLEMENT_RECAP_LINE_MAX_WIDTH_PX,
  SETTLEMENT_ROLL_DURATION_MS,
  UPGRADE_DETAIL_TITLE_MAX_WIDTH_PX,
  UPGRADE_SUBHINT_MAX_WIDTH_PX,
  buildRunSettlementViewState,
  buildSettlementRunRecap,
  computeArmoryGuidanceView,
  computeSettlementRollDisplay,
  computeShowcaseActionState,
  estimateCjk11PxWidth,
  estimateCjk12PxWidth,
  estimateCjk13PxWidth,
  formatArmoryBonusSubtext,
  formatArmoryCardExclusionTag,
  formatArmoryCardTileSubtext,
  formatArmoryPostPurchaseNotice,
  formatAshBreakdownText,
  formatRunStartLoadoutCue,
  formatUpgradeDetailTitle,
  formatUpgradeSubHint,
  resolveRecommendedArmoryBonus,
  type ArmoryGuidanceInput,
  type ArmoryRecommendedBonusView,
  type ShowcaseActionStateInput,
} from '../src/game/settlementFlow.ts';
import {
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_CLOSE_BTN,
  SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN,
} from '../src/game/turretShowcase.ts';
import {
  SHOWCASE_SWIPE_BAND_RECT,
  TOUCH_AUDIO_PILL_LEFT_X,
  TOUCH_MODE_MOUSE_EXIT_QUIET_MS,
  TOUCH_PILL_SLOP_X,
  type TouchInputTracker,
} from '../src/game/touchControls.ts';
import { DEFAULT_THROTTLE_CONTROLS_LAYOUT } from '../src/render/throttleRedline.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  applyUpgradeCard,
  mapCardCategory,
  rollUpgradeChoices,
  type createSimState,
} from '../src/sim/index.ts';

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

// ---- Lightweight Phaser mock tracking fillRect, fillPath, fillRoundedRect, setText churn & key listeners ----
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

    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public fillRects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    public fillTriangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public clearCalls = 0;
    public depth = 0;
    public totalFillRectCalls = 0;
    public fillTriangleCalls = 0;
    public fillPathCalls = 0;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public fillCircleCalls = 0;
    public arcCalls = 0;
    private fillColor = 0;
    private fillAlpha = 1;

    public setDepth(depth = 0): this {
      this.depth = depth;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.fillTriangles.length = 0;
      this.fillTriangleCalls = 0;
      this.fillPathCalls = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.fillCircleCalls = 0;
      this.arcCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.totalFillRectCalls += 1;
      this.fillRects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      this.fillTriangleCalls += 1;
      this.fillTriangles.push({ x0, y0, x1, y1, x2, y2, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public strokeRect(): this {
      this.strokeRectCalls += 1;
      return this;
    }
    public fillRoundedRect(): this {
      this.fillRoundedRectCalls += 1;
      return this;
    }
    public strokeRoundedRect(): this {
      this.strokeRoundedRectCalls += 1;
      return this;
    }
    public fillCircle(): this {
      this.fillCircleCalls += 1;
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      this.arcCalls += 1;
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
      this.fillPathCalls += 1;
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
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
    public scale = 1;
    public scaleX = 1;
    public scaleY = 1;
    public cjkWidthScale = 1;
    public cjkLineHeightRatio = 1.32;
    public setTextCalls = 0;
    public measureTextCalls = 0;
    public updateTextCalls = 0;
    public setFontSizeCalls = 0;
    public setLineSpacingCalls = 0;
    public setScaleCalls = 0;
    public readonly context: {
      measureText: (s: string) => { width: number };
    };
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
          this.measureTextCalls += 1;
          let w = 0;
          for (const ch of s) {
            const code = ch.codePointAt(0) ?? 0;
            w +=
              code > 0xff
                ? this.fontSizePx * this.cjkWidthScale
                : code === 32
                  ? this.fontSizePx * 0.34
                  : this.fontSizePx * 0.6;
          }
          return { width: w };
        },
      };
      this.recomputeMetrics();
    }

    private recomputeMetrics(): void {
      this.updateTextCalls += 1;
      if (this.text.length === 0) {
        this.height = 0;
        return;
      }
      const wrapped = this.style.wordWrap?.callback
        ? this.style.wordWrap.callback(this.text, this)
        : this.text;
      const lines = wrapped.split('\n');
      const lineCount = Math.max(1, lines.length);
      this.height =
        lineCount * (this.fontSizePx * this.cjkLineHeightRatio) +
        Math.max(0, lineCount - 1) * this.lineSpacing;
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
      this.setTextCalls += 1;
      this.text = t;
      this.recomputeMetrics();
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
      this.setFontSizeCalls += 1;
      const parsed = typeof size === 'number' ? size : Number.parseFloat(size);
      if (Number.isFinite(parsed)) {
        this.fontSizePx = parsed;
        this.recomputeMetrics();
      }
      return this;
    }
    public setLineSpacing(v: number): this {
      this.setLineSpacingCalls += 1;
      this.lineSpacing = v;
      this.recomputeMetrics();
      return this;
    }
    public setScale(x = 1, y = x): this {
      this.setScaleCalls += 1;
      this.scale = x;
      this.scaleX = x;
      this.scaleY = y;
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
    public readonly createdKeys: StubKey[] = [];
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
          this.createdKeys.push(k);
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

import {
  AshtideScene,
  SETTLEMENT_CTA_BTN,
  SETTLEMENT_QUICK_RESTART_BTN,
  TOUCH_SETTLEMENT_CTA_HIT_RECT,
  TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT,
  TOUCH_SHOWCASE_CLOSE_HIT_RECT,
  TOUCH_SHOWCASE_LAUNCH_HIT_RECT,
  TOUCH_SHOWCASE_NEXT_HIT_RECT,
  TOUCH_SHOWCASE_PREV_HIT_RECT,
} from '../src/game/AshtideScene.ts';

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexRelLum(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >> 16) & 0xff) * a + ((bgHex >> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >> 8) & 0xff) * a + ((bgHex >> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (r << 16) | (g << 8) | b;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function cssHexToInt(css: string): number {
  return Number.parseInt(css.replace(/^#/, ''), 16);
}

type SceneTestAccess = InstanceType<typeof MockSceneBase> & {
  sim: ReturnType<typeof createSimState>;
  metaStoreRevision: number;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  armoryMidRunRestartArmed: boolean;
  armoryUnlockPulseMs: number;
  armoryUnlockPulseRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
  turretShowcase: {
    step: (dtMs: number) => readonly unknown[];
    stepInto: (dtMs: number, outCues: unknown[]) => readonly unknown[];
    getRenderState: () => unknown;
    fillRenderState: (out: unknown) => unknown;
  };
  formatCardExclusionTag: (entry: {
    readonly def: { readonly draftPolicy: { readonly excludedTurrets?: readonly string[] } };
  }) => string;
  a11yToastMs: number;
  bannerTimerMs: number;
  settlementRollMs: number;
  endCooldownMs: number;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  pillPointerCaptured: boolean;
  suppressLeftFireUntilRelease: boolean;
  soundEngine: {
    playThrottleChange: (tier: number, prevTier?: number) => boolean;
    playTideChime: () => boolean;
    playUpgradeSelect: () => boolean;
    playTurretFire: (delivery?: string, inRedline?: boolean, heatRatio?: number) => boolean;
    playHit: (opts: { isCrit: boolean; armorMitigated: boolean }) => boolean;
    playMortarDetonate: (radius?: number) => boolean;
    playBladeHoverOrReturn: (phase?: 'hover' | 'return') => boolean;
    playOverheatLockedClick: () => boolean;
  };
  hpLabel: { text: string; visible: boolean; style: { color: string } };
  heatStatusLabel: { text: string; visible: boolean; style: { color: string } };
  redlineBadgeLabel: { text: string; visible: boolean; style: { color: string } };
  a11yToastLabel: { text: string; visible: boolean; y: number; alpha: number };
  bannerLabel: { text: string; visible: boolean; alpha: number };
  bossPhaseSubLabel?: { text: string; visible: boolean; alpha: number; y: number; style: { color: string } };
  openArmory: (inputLockMs?: number) => void;
  handleArmoryClick: (px: number, py: number, fromPointer?: boolean) => void;
  startNewRun: (seed?: number, preserveSuppressedPointers?: boolean) => void;
  onboardingHintLabel: { text: string; visible: boolean; y: number; style: { color: string } };
  armoryPillLabel: { text: string; visible: boolean; depth: number; style: { color: string } };
  armoryHeaderAsh: { text: string; visible: boolean; style: { color: string } };
  armoryNoticeLabel: {
    text: string;
    visible: boolean;
    style: {
      color: string;
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };
  };
  armoryCardSlots: Array<{
    titleText: { text: string; visible: boolean; style: { color: string } };
    subText: { text: string; visible: boolean; style: { color: string } };
  }>;
  armoryPreviewBtnLabel: { text: string; visible: boolean };
  armoryResumeLabel: { text: string; visible: boolean };
  overlayTitle: { text: string; y: number; fontSizePx: number; visible: boolean; setTextCalls: number };
  settlementClimaxSubtitleLabel: {
    text: string;
    y: number;
    fontSizePx: number;
    visible: boolean;
    setTextCalls: number;
    style: { color: string };
  };
  overlayStats: { text: string; y: number; visible: boolean; setTextCalls: number };
  settlementBreakdownLabel: { text: string; y: number; visible: boolean; setTextCalls: number; style: { color: string } };
  settlementNewBestLabel: { text: string; visible: boolean; alpha: number; setTextCalls: number };
  settlementMilestoneLabel: { text: string; visible: boolean; alpha: number; setTextCalls: number; style: { color: string } };
  climaxVictoryOutro: {
    isHoldingSettlement: () => boolean;
    getSnapshot: () => {
      readonly active: boolean;
      readonly isClimax: boolean;
      readonly act: string;
      readonly elapsedMs: number;
      readonly settlementBackdropAlpha: number;
    };
  };
  settlementMilestoneScratch: { fadeAlpha?: number };
  settlementCtaLabel: { text: string; y: number; visible: boolean; setTextCalls: number; style: { color: string } };
  settlementQuickRestartLabel: {
    text: string;
    y: number;
    fontSizePx: number;
    visible: boolean;
    setTextCalls: number;
    style: { color: string };
  };
  settlementRecapHeadlineLabel: {
    text: string;
    y: number;
    fontSizePx: number;
    alpha: number;
    visible: boolean;
    setTextCalls: number;
    style: { color: string };
  };
  settlementRecapBuildLabel: {
    text: string;
    y: number;
    fontSizePx: number;
    alpha: number;
    visible: boolean;
    setTextCalls: number;
    style: { color: string };
  };
  overlayHint: {
    text: string;
    y: number;
    height: number;
    fontSizePx: number;
    cjkLineHeightRatio: number;
    visible: boolean;
    setTextCalls: number;
    context: {
      measureText: (s: string) => { width: number };
    };
    style: {
      color: string;
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };
  };
  armoryLaunchLabel: { text: string; visible: boolean; x: number; style: { color: string } };
  showcaseBadgeLabel: { text: string; visible: boolean; x: number; y: number; style: { color: string } };
  showcaseTitleLabel: { text: string; visible: boolean; x: number; y: number };
  showcaseDeliveryLabel: { text: string; visible: boolean; x: number; y: number };
  showcaseHintLabel: { text: string; visible: boolean; x: number; y: number; style: { color: string } };
  showcasePersonalityLabel: {
    text: string;
    visible: boolean;
    style: {
      color: string;
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };
  };
  showcaseStatLabels: Array<{
    nameText: { text: string; visible: boolean };
    valueText: { text: string; visible: boolean };
  }>;
  showcaseLaunchLabel: { text: string; visible: boolean; style: { color: string } };
  showcaseCloseLabel: { text: string; visible: boolean };
  hudGfx: {
    clearCalls: number;
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    fillRoundedRectCalls: number;
    strokeRoundedRectCalls: number;
  };
  overlayGfx: {
    clearCalls: number;
    totalFillRectCalls: number;
    fillTriangleCalls: number;
    fillTriangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }>;
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    fillPathCalls: number;
    strokePathCalls: number;
    strokeRectCalls: number;
    fillRoundedRectCalls: number;
    strokeRoundedRectCalls: number;
    fillCircleCalls: number;
    arcCalls: number;
  };
  consumeSimEvents(events: readonly unknown[]): boolean;
  renderHud(): void;
  renderOverlays(): void;
};

describe('Pure settlement presentation contract (src/game/settlementFlow.ts)', () => {
  const sampleSettlement: RunAshSettlement = {
    outcome: 'defeat',
    finalTide: 8,
    kills: 120,
    tideAsh: 90,
    killAsh: 18,
    victoryBonusAsh: 0,
    salvageLevel: 0,
    salvageMultiplier: 1,
    totalAshEarned: 108,
    previousAsh: 50,
    newAshBalance: 158,
    isNewBestTide: true,
    prevBestTide: 4,
    newBestTide: 8,
  };

  it('rolls tide, kills, ashEarned, and ashBalance monotonically from t=0ms -> mid-roll -> exact finals at t>=900ms', () => {
    const r0 = computeSettlementRollDisplay(sampleSettlement, 8, 120, 0, SETTLEMENT_ROLL_DURATION_MS);
    expect(r0.complete).toBe(false);
    expect(r0.linearProgress).toBe(0);
    expect(r0.easedProgress).toBe(0);
    expect(r0.tideReached).toBe(0);
    expect(r0.kills).toBe(0);
    expect(r0.ashEarned).toBe(0);
    expect(r0.ashBalance).toBe(50);

    const rMid = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      450,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(rMid.complete).toBe(false);
    expect(rMid.linearProgress).toBeCloseTo(0.5, 6);
    expect(rMid.easedProgress).toBeCloseTo(0.75, 6);
    expect(rMid.tideReached).toBeGreaterThan(0);
    expect(rMid.tideReached).toBeLessThan(8);
    expect(rMid.kills).toBeGreaterThan(0);
    expect(rMid.kills).toBeLessThan(120);
    expect(rMid.ashEarned).toBeGreaterThan(0);
    expect(rMid.ashEarned).toBeLessThan(108);
    expect(rMid.ashBalance).toBeGreaterThan(50);
    expect(rMid.ashBalance).toBeLessThan(158);

    // Monotonic sweep across 0..1200ms with zero overshoot
    let prev = r0;
    for (let t = 50; t <= 1200; t += 50) {
      const cur = computeSettlementRollDisplay(
        sampleSettlement,
        8,
        120,
        t,
        SETTLEMENT_ROLL_DURATION_MS,
      );
      expect(cur.tideReached).toBeGreaterThanOrEqual(prev.tideReached);
      expect(cur.tideReached).toBeLessThanOrEqual(8);
      expect(cur.kills).toBeGreaterThanOrEqual(prev.kills);
      expect(cur.kills).toBeLessThanOrEqual(120);
      expect(cur.ashEarned).toBeGreaterThanOrEqual(prev.ashEarned);
      expect(cur.ashEarned).toBeLessThanOrEqual(108);
      expect(cur.ashBalance).toBeGreaterThanOrEqual(prev.ashBalance);
      expect(cur.ashBalance).toBeLessThanOrEqual(158);
      prev = cur;
    }

    const rDone = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      SETTLEMENT_ROLL_DURATION_MS,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(rDone.complete).toBe(true);
    expect(rDone.tideReached).toBe(8);
    expect(rDone.kills).toBe(120);
    expect(rDone.ashEarned).toBe(108);
    expect(rDone.ashBalance).toBe(158);
  });

  it('handles null settlement, zero duration, negative/NaN inputs, and buildRunSettlementViewState cleanly', () => {
    const nullRoll = computeSettlementRollDisplay(null, 5, 42, Number.NaN, 900);
    expect(nullRoll.complete).toBe(false);
    expect(nullRoll.tideReached).toBe(0);
    expect(nullRoll.kills).toBe(0);
    expect(nullRoll.ashEarned).toBe(0);
    expect(nullRoll.ashBalance).toBe(0);

    const instantRoll = computeSettlementRollDisplay(sampleSettlement, 8, 120, 0, 0);
    expect(instantRoll.complete).toBe(true);
    expect(instantRoll.tideReached).toBe(8);
    expect(instantRoll.kills).toBe(120);
    expect(instantRoll.ashEarned).toBe(108);
    expect(instantRoll.ashBalance).toBe(158);

    const view = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: { ...sampleSettlement, outcome: 'victory', finalTide: 20, kills: 200 },
      elapsedMs: 900,
    });
    expect(view.titleText).toBe('二十潮全清');
    expect(view.isClimaxVictory).toBe(false);
    expect(view.climaxSubtitleText).toBeNull();
    expect(view.primaryCtaLabel).toBe('前往军械库');
    expect(view.secondaryHintText).toContain('[H] 军械库');
    expect(view.roll.complete).toBe(true);
  });

  it('supports T20 climax victory presentation contract with compact badge-clearing title and full dramatic subtitle while preserving roll, breakdown, milestone, and touch/desktop copy', () => {
    const victorySettlement: RunAshSettlement = {
      outcome: 'victory',
      finalTide: 20,
      kills: 240,
      tideAsh: 100,
      killAsh: 9,
      victoryBonusAsh: 75,
      salvageLevel: 1,
      salvageMultiplier: 1.1,
      totalAshEarned: 202,
      previousAsh: 40,
      newAshBalance: 242,
      isNewBestTide: true,
      prevBestTide: 16,
      newBestTide: 20,
    };

    const milestones: MetaUnlockMilestones = {
      affordableCount: 2,
      newlyAffordableCount: 2,
      affordableTurretNames: ['断脊'],
      nextLockedTurret: null,
      nextCheapestUnlock: null,
      unlockedTurretCount: 2,
      totalTurretCount: 6,
      unlockedCardCount: 1,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 1,
      bonusLevelsTotal: 20,
    };

    for (const elapsedMs of [0, 450, SETTLEMENT_ROLL_DURATION_MS] as const) {
      const baseVictory = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'victory',
        tideReached: 20,
        kills: 240,
        scrap: 1200,
        score: 8800,
        runDurationMs: 240_000,
        settlement: victorySettlement,
        milestones,
        elapsedMs,
        isTouchMode: false,
      });

      const climaxDesktop = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'victory',
        tideReached: 20,
        kills: 240,
        scrap: 1200,
        score: 8800,
        runDurationMs: 240_000,
        settlement: victorySettlement,
        milestones,
        elapsedMs,
        isTouchMode: false,
        isClimaxVictory: true,
      });

      expect(climaxDesktop.isClimaxVictory).toBe(true);
      expect(climaxDesktop.titleText).toBe('终烬崩落');
      expect(climaxDesktop.climaxSubtitleText).toBe('三律灰冠已覆灭 · 二十潮全清');

      // Quantitative layout clearance: overlayTitle is centered at x=270 (34px bold + 6px stroke)
      // inside SETTLEMENT_PANEL (x=46..494, w=448), clearing SETTLEMENT_NEW_BEST_BADGE (x=374..470)
      expect(climaxDesktop.titleText.length).toBeLessThanOrEqual(5);
      const estimatedTitleWidthPx = climaxDesktop.titleText.length * 34 + 6;
      const titleRightEdgePx = 270 + estimatedTitleWidthPx * 0.5;
      expect(titleRightEdgePx).toBeLessThan(SETTLEMENT_NEW_BEST_BADGE.x);
      expect(SETTLEMENT_NEW_BEST_BADGE.x - titleRightEdgePx).toBeGreaterThanOrEqual(20);

      // Subtitle centered below title must comfortably fit inside 412px inner panel width at 14px CJK sizing
      const subtitle = climaxDesktop.climaxSubtitleText!;
      let estimatedSubtitleWidthPx = 0;
      for (let i = 0; i < subtitle.length; i += 1) {
        estimatedSubtitleWidthPx += subtitle.charCodeAt(i) > 0xff ? 14 : 8;
      }
      expect(estimatedSubtitleWidthPx).toBeLessThanOrEqual(412);

      // Rolling counters, breakdown, new-best badge, milestone teaser, CTA, and desktop hint are preserved identically
      expect(climaxDesktop.roll).toEqual(baseVictory.roll);
      expect(climaxDesktop.ashBreakdownText).toBe('潮次 +100 · 击杀 +9 · 通关 +75 · 收集器 ×1.1');
      expect(climaxDesktop.newBestBadgeText).toBe('新纪录！');
      expect(climaxDesktop.hasAffordableUnlock).toBe(true);
      expect(climaxDesktop.unlockTeaserText).toBe('可解锁新炮「断脊」等 2 项');
      expect(climaxDesktop.unlockProgressRatio).toBe(1);
      expect(climaxDesktop.primaryCtaLabel).toBe('前往军械库');
      expect(climaxDesktop.secondaryHintText).toBe(
        '点击 / Enter / Space 进军械库 · [H] 军械库 · [R] 重开',
      );
    }

    const climaxTouch = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 240,
      scrap: 1200,
      score: 8800,
      runDurationMs: 240_000,
      settlement: victorySettlement,
      milestones,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: true,
      isClimaxVictory: true,
    });
    expect(climaxTouch.isClimaxVictory).toBe(true);
    expect(climaxTouch.titleText).toBe('终烬崩落');
    expect(climaxTouch.climaxSubtitleText).toBe('三律灰冠已覆灭 · 二十潮全清');
    expect(climaxTouch.primaryCtaLabel).toBe('前往军械库');
    expect(climaxTouch.secondaryHintText).toBe('轻点上方「前往军械库」或「再来一局」');
  });

  it('clamps isClimaxVictory strictly to false on defeat, mismatched outcomes, stress mode, null settlement, or omitted/false flag', () => {
    const victorySettlement: RunAshSettlement = {
      ...sampleSettlement,
      outcome: 'victory',
      finalTide: 20,
      kills: 200,
      victoryBonusAsh: 75,
    };

    // 1. Defeat with isClimaxVictory: true -> safely clamped to false
    const defeatClamped = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 8,
      kills: 120,
      scrap: 400,
      score: 1800,
      runDurationMs: 80_000,
      settlement: sampleSettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isClimaxVictory: true,
    });
    expect(defeatClamped.isClimaxVictory).toBe(false);
    expect(defeatClamped.titleText).toBe('防线失守');
    expect(defeatClamped.climaxSubtitleText).toBeNull();

    // 2. Defeat with stale/mismatched victory settlement and isClimaxVictory: true -> clamped to false
    const defeatMismatchedSettlement = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 20,
      kills: 200,
      scrap: 400,
      score: 1800,
      runDurationMs: 80_000,
      settlement: victorySettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isClimaxVictory: true,
    });
    expect(defeatMismatchedSettlement.isClimaxVictory).toBe(false);
    expect(defeatMismatchedSettlement.titleText).toBe('防线失守');
    expect(defeatMismatchedSettlement.climaxSubtitleText).toBeNull();

    // 3. Victory with mismatched defeat settlement and isClimaxVictory: true -> clamped to false
    const victoryMismatchedSettlement = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: sampleSettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isClimaxVictory: true,
    });
    expect(victoryMismatchedSettlement.isClimaxVictory).toBe(false);
    expect(victoryMismatchedSettlement.titleText).toBe('二十潮全清');
    expect(victoryMismatchedSettlement.climaxSubtitleText).toBeNull();

    // 4. Null settlement with isClimaxVictory: true -> clamped to false
    const nullSettlementView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: null,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isClimaxVictory: true,
    });
    expect(nullSettlementView.isClimaxVictory).toBe(false);
    expect(nullSettlementView.titleText).toBe('二十潮全清');
    expect(nullSettlementView.climaxSubtitleText).toBeNull();

    // 5. Stress mode with isClimaxVictory: true -> clamped to false
    const stressVictoryView = buildRunSettlementViewState({
      active: true,
      isStressMode: true,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: victorySettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isClimaxVictory: true,
    });
    expect(stressVictoryView.isClimaxVictory).toBe(false);
    expect(stressVictoryView.titleText).toBe('二十潮全清');
    expect(stressVictoryView.climaxSubtitleText).toBeNull();

    // 6. Omitted vs explicit false on victory preserves existing titleText byte-for-byte
    const omittedVictory = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: victorySettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
    });
    const explicitFalseVictory = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: victorySettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isClimaxVictory: false,
    });
    expect(omittedVictory.isClimaxVictory).toBe(false);
    expect(omittedVictory.titleText).toBe('二十潮全清');
    expect(omittedVictory.climaxSubtitleText).toBeNull();
    expect(explicitFalseVictory).toEqual(omittedVictory);
  });

  it('populates quickRestartCtaLabel cleanly for desktop, touch, and stress modes without altering primaryCtaLabel or secondaryHintText', () => {
    const desktopView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 3,
      kills: 24,
      scrap: 120,
      score: 480,
      runDurationMs: 42_000,
      settlement: sampleSettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: false,
    });
    expect(desktopView.quickRestartCtaLabel).toBe('[R] 再来一局');
    expect(desktopView.primaryCtaLabel).toBe('前往军械库');
    expect(desktopView.secondaryHintText).toBe(
      '点击 / Enter / Space 进军械库 · [H] 军械库 · [R] 重开',
    );

    const touchView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 3,
      kills: 24,
      scrap: 120,
      score: 480,
      runDurationMs: 42_000,
      settlement: sampleSettlement,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: true,
    });
    expect(touchView.quickRestartCtaLabel).toBe('再来一局');
    expect(touchView.primaryCtaLabel).toBe('前往军械库');
    expect(touchView.secondaryHintText).toBe('轻点上方「前往军械库」或「再来一局」');
    expect(estimateCjk12PxWidth(touchView.secondaryHintText) * (13 / 12)).toBeLessThanOrEqual(428);

    const stressView = buildRunSettlementViewState({
      active: true,
      isStressMode: true,
      outcome: 'defeat',
      tideReached: 1,
      kills: 10,
      scrap: 0,
      score: 100,
      runDurationMs: 5_000,
      settlement: null,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: true,
    });
    expect(stressView.quickRestartCtaLabel).toBe('');
    expect(stressView.primaryCtaLabel).toBe('立即重开');
    expect(stressView.secondaryHintText).toBe('轻点屏幕任意处重新开局');
  });

  it('formats post-purchase Armory guidance via formatArmoryPostPurchaseNotice with strict 12px CJK width guard', () => {
    const milestonesAffordable: MetaUnlockMilestones = {
      affordableCount: 3,
      newlyAffordableCount: 1,
      affordableTurretNames: ['断脊'],
      nextLockedTurret: null,
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        cost: 40,
        missingAsh: 0,
        progressRatio: 1,
      },
      unlockedTurretCount: 2,
      totalTurretCount: 6,
      unlockedCardCount: 1,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 1,
      bonusLevelsTotal: 19,
    };
    const milestonesEmptyWallet: MetaUnlockMilestones = {
      ...milestonesAffordable,
      affordableCount: 0,
      newlyAffordableCount: 0,
      affordableTurretNames: [],
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        cost: 40,
        missingAsh: 13,
        progressRatio: 27 / 40,
      },
    };
    const milestonesMaxed: MetaUnlockMilestones = {
      ...milestonesEmptyWallet,
      nextCheapestUnlock: null,
    };

    const base = '已强化 壁垒补强 至 Lv.1（-40 灰烬）';

    // 1. Still affordable -> appends " · 还可解锁 N 项" within default 448px
    const stillAffordable = formatArmoryPostPurchaseNotice(base, milestonesAffordable);
    expect(stillAffordable).toBe(`${base} · 还可解锁 3 项`);
    expect(estimateCjk12PxWidth(stillAffordable)).toBeLessThanOrEqual(448);

    // 2. Affordable count === 0 with remaining unlocks -> desktop vs touch "出击" nudge
    const launchDesktop = formatArmoryPostPurchaseNotice(base, milestonesEmptyWallet, {
      isTouchMode: false,
    });
    expect(launchDesktop).toBe(`${base} · 点「出击」开战`);
    expect(estimateCjk12PxWidth(launchDesktop)).toBeLessThanOrEqual(448);

    const launchTouch = formatArmoryPostPurchaseNotice(base, milestonesEmptyWallet, {
      isTouchMode: true,
    });
    expect(launchTouch).toBe(`${base} · 轻点「出击」开战`);
    expect(estimateCjk12PxWidth(launchTouch)).toBeLessThanOrEqual(448);

    // 3. 100% maxed Armory (affordableCount === 0 && nextCheapestUnlock === null) -> untouched baseText
    expect(formatArmoryPostPurchaseNotice(base, milestonesMaxed)).toBe(base);

    // 4. Mid-run or null/undefined milestones -> untouched baseText
    expect(
      formatArmoryPostPurchaseNotice(base, milestonesAffordable, { isMidRun: true }),
    ).toBe(base);
    expect(formatArmoryPostPurchaseNotice(base, null)).toBe(base);
    expect(formatArmoryPostPurchaseNotice(base, undefined)).toBe(base);

    // 5. Width overflow guard -> keeps baseText cleanly untouched (zero overflow, zero truncation)
    const tight = formatArmoryPostPurchaseNotice(base, milestonesAffordable, { maxWidthPx: 250 });
    expect(tight).toBe(base);
    const overlongBase = '这是一段已经非常接近四百四十八像素宽度上限的军械库购买成功提示文案测试用';
    expect(formatArmoryPostPurchaseNotice(overlongBase, milestonesAffordable)).toBe(overlongBase);
    expect(formatArmoryPostPurchaseNotice(overlongBase, milestonesEmptyWallet)).toBe(overlongBase);

    // 6. Empty/whitespace baseText stays untouched; NaN affordableCount safely clamps to 0
    expect(formatArmoryPostPurchaseNotice('   ', milestonesAffordable)).toBe('   ');
    expect(
      formatArmoryPostPurchaseNotice(base, {
        ...milestonesEmptyWallet,
        affordableCount: Number.NaN,
      }),
    ).toBe(`${base} · 点「出击」开战`);
  });

  it('[Wave-5 BUG-3] synchronizes roll.ashBalance & roll.targetAshBalance with liveAshBalance (including 0, spent down to 6, earned up to 90, and mid-roll interpolation) while keeping ashEarned exact', () => {
    const runSettlement: RunAshSettlement = {
      outcome: 'defeat',
      finalTide: 3,
      kills: 45,
      tideAsh: 24,
      killAsh: 6,
      victoryBonusAsh: 0,
      salvageLevel: 0,
      salvageMultiplier: 1,
      totalAshEarned: 30,
      previousAsh: 0,
      newAshBalance: 30,
      isNewBestTide: true,
      prevBestTide: 0,
      newBestTide: 3,
    };

    const baseInput = {
      active: true,
      isStressMode: false,
      outcome: 'defeat' as const,
      tideReached: 3,
      kills: 45,
      scrap: 120,
      score: 900,
      runDurationMs: 42_000,
      settlement: runSettlement,
      durationMs: SETTLEMENT_ROLL_DURATION_MS,
    };

    // 1. Complete roll: cross-tab spend down to 6 (e.g. -20 on 壁垒补强 Lv.1 + partial)
    const spentTo6 = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: 6,
    });
    expect(spentTo6.roll.complete).toBe(true);
    expect(spentTo6.roll.ashEarned).toBe(30);
    expect(spentTo6.roll.ashBalance).toBe(6);
    expect(spentTo6.roll.targetAshBalance).toBe(6);

    // 2. Complete roll: cross-tab spend down to exact 0 (MUST NOT fall back to 30!)
    const spentTo0 = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: 0,
    });
    expect(spentTo0.roll.complete).toBe(true);
    expect(spentTo0.roll.ashEarned).toBe(30);
    expect(spentTo0.roll.ashBalance).toBe(0);
    expect(spentTo0.roll.targetAshBalance).toBe(0);

    // 3. Complete roll: cross-tab gain up to 90
    const gainedTo90 = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: 90,
    });
    expect(gainedTo90.roll.complete).toBe(true);
    expect(gainedTo90.roll.ashEarned).toBe(30);
    expect(gainedTo90.roll.ashBalance).toBe(90);
    expect(gainedTo90.roll.targetAshBalance).toBe(90);

    // 4. Mid-roll interpolation: smoothly rolls toward liveAshBalance (6, 0, 90) with zero end-of-roll jump
    const midSpent6 = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: 450,
      liveAshBalance: 6,
    });
    expect(midSpent6.roll.complete).toBe(false);
    expect(midSpent6.roll.targetAshBalance).toBe(6);
    expect(midSpent6.roll.ashBalance).toBeGreaterThan(0);
    expect(midSpent6.roll.ashBalance).toBeLessThan(6);

    const midGained90 = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: 450,
      liveAshBalance: 90,
    });
    expect(midGained90.roll.complete).toBe(false);
    expect(midGained90.roll.targetAshBalance).toBe(90);
    expect(midGained90.roll.ashBalance).toBeGreaterThan(30);
    expect(midGained90.roll.ashBalance).toBeLessThan(90);

    // Downward mid-roll when previousAsh (50) > liveAshBalance (0): smoothly clamps to non-negative integer
    const midDownward = buildRunSettlementViewState({
      ...baseInput,
      settlement: sampleSettlement, // previousAsh=50, newAshBalance=158
      elapsedMs: 450,
      liveAshBalance: 0,
    });
    expect(midDownward.roll.complete).toBe(false);
    expect(midDownward.roll.targetAshBalance).toBe(0);
    expect(midDownward.roll.ashBalance).toBeGreaterThan(0);
    expect(midDownward.roll.ashBalance).toBeLessThan(50);

    // 5. Defensive clamping & ignore cases: negative clamps to 0; NaN/Infinity/omitted/stress ignore liveAshBalance
    const negLive = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: -15,
    });
    expect(negLive.roll.ashBalance).toBe(0);
    expect(negLive.roll.targetAshBalance).toBe(0);

    const nanLive = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: Number.NaN,
    });
    expect(nanLive.roll.ashBalance).toBe(30);
    expect(nanLive.roll.targetAshBalance).toBe(30);

    const infLive = buildRunSettlementViewState({
      ...baseInput,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: Number.POSITIVE_INFINITY,
    });
    expect(infLive.roll.ashBalance).toBe(30);

    const stressLive = buildRunSettlementViewState({
      ...baseInput,
      isStressMode: true,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      liveAshBalance: 90,
    });
    expect(stressLive.roll.ashBalance).toBe(30);
  });

  it('[R27 P3] synchronizes milestone unlockProgressRatio & unlockTeaserText smoothly with rolling roll.ashBalance while keeping CTA/badges flicker-free and post-roll byte-identical', () => {
    // 1. Unaffordable run rolling 0 -> 15 toward 24-cost 壁垒补强 (0/24 -> 8/24 -> 15/24)
    const unaffordableSettlement: RunAshSettlement = {
      outcome: 'defeat',
      finalTide: 3,
      kills: 75,
      tideAsh: 12,
      killAsh: 3,
      victoryBonusAsh: 0,
      salvageLevel: 0,
      salvageMultiplier: 1,
      totalAshEarned: 15,
      previousAsh: 0,
      newAshBalance: 15,
      isNewBestTide: true,
      prevBestTide: 0,
      newBestTide: 3,
    };
    const unaffordableMilestones: MetaUnlockMilestones = {
      affordableCount: 0,
      newlyAffordableCount: 0,
      affordableTurretNames: [],
      nextLockedTurret: {
        kind: 'turret',
        id: 'ridgebreaker',
        name: '断脊',
        subtitle: '重轨炮',
        cost: 80,
        missingAsh: 65,
        progressRatio: 15 / 80,
      },
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 24,
        missingAsh: 9,
        progressRatio: 15 / 24,
      },
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 19,
    };
    const makeUnaffordableView = (elapsedMs: number) =>
      buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 3,
        kills: 75,
        scrap: 90,
        score: 640,
        runDurationMs: 36_000,
        settlement: unaffordableSettlement,
        milestones: unaffordableMilestones,
        liveAshBalance: 15,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });

    const uStart = makeUnaffordableView(0);
    expect(uStart.roll.complete).toBe(false);
    expect(uStart.roll.ashBalance).toBe(0);
    expect(uStart.unlockProgressRatio).toBeCloseTo(0, 6);
    expect(uStart.unlockTeaserText).toBe('距「壁垒补强」还差 24 灰烬');
    expect(uStart.hasAffordableUnlock).toBe(false);
    expect(uStart.primaryCtaLabel).toBe('前往军械库');
    expect(uStart.quickRestartCtaLabel).toBe('[R] 再来一局');
    expect(uStart.newBestBadgeText).toBe('新纪录！');

    // t = 300ms -> linear = 1/3, eased = 5/9, floor(15 * 5/9) = 8 -> 8/24 = 0.3333..., 还差 16
    const uMid = makeUnaffordableView(300);
    expect(uMid.roll.complete).toBe(false);
    expect(uMid.roll.ashBalance).toBe(8);
    expect(uMid.unlockProgressRatio).toBeCloseTo(8 / 24, 6);
    expect(uMid.unlockTeaserText).toBe('距「壁垒补强」还差 16 灰烬');
    expect(uMid.hasAffordableUnlock).toBe(false);

    // Monotonic sweep across 0..1200ms with zero overshoot or CTA flicker
    let prevRatio = -1;
    for (let t = 0; t <= 1200; t += 50) {
      const cur = makeUnaffordableView(t);
      expect(cur.unlockProgressRatio).toBeGreaterThanOrEqual(prevRatio - 1e-9);
      expect(cur.unlockProgressRatio).toBeLessThanOrEqual(15 / 24 + 1e-9);
      expect(cur.hasAffordableUnlock).toBe(false);
      expect(cur.primaryCtaLabel).toBe('前往军械库');
      expect(cur.quickRestartCtaLabel).toBe('[R] 再来一局');
      expect(cur.newBestBadgeText).toBe('新纪录！');
      prevRatio = cur.unlockProgressRatio;
    }

    const uDone = makeUnaffordableView(SETTLEMENT_ROLL_DURATION_MS);
    expect(uDone.roll.complete).toBe(true);
    expect(uDone.roll.ashBalance).toBe(15);
    expect(uDone.unlockProgressRatio).toBeCloseTo(15 / 24, 6);
    expect(uDone.unlockTeaserText).toBe('距「壁垒补强」还差 9 灰烬');

    // 2. Threshold-crossing run rolling 10 -> 30 across 24-cost 壁垒补强
    const crossingSettlement: RunAshSettlement = {
      ...unaffordableSettlement,
      totalAshEarned: 20,
      previousAsh: 10,
      newAshBalance: 30,
    };
    const crossingMilestones: MetaUnlockMilestones = {
      ...unaffordableMilestones,
      affordableCount: 3,
      newlyAffordableCount: 3,
      affordableTurretNames: [],
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 24,
        missingAsh: 0,
        progressRatio: 1,
      },
    };
    const makeCrossingView = (elapsedMs: number) =>
      buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 4,
        kills: 100,
        scrap: 150,
        score: 1200,
        runDurationMs: 48_000,
        settlement: crossingSettlement,
        milestones: crossingMilestones,
        liveAshBalance: 30,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });

    // t = 0ms -> roll.ashBalance = 10 < 24: bar at 10/24, countdown text, CTA stays anchored (hasAffordableUnlock === true)
    const c0 = makeCrossingView(0);
    expect(c0.roll.complete).toBe(false);
    expect(c0.roll.ashBalance).toBe(10);
    expect(c0.unlockProgressRatio).toBeCloseTo(10 / 24, 6);
    expect(c0.unlockTeaserText).toBe('距「壁垒补强」还差 14 灰烬');
    expect(c0.hasAffordableUnlock).toBe(true);
    expect(c0.primaryCtaLabel).toBe('前往军械库');
    expect(c0.quickRestartCtaLabel).toBe('[R] 再来一局');
    expect(c0.newBestBadgeText).toBe('新纪录！');

    // t = 300ms -> roll.ashBalance = 10 + floor(20 * 5/9) = 21 < 24: still counting down
    const cBefore = makeCrossingView(300);
    expect(cBefore.roll.ashBalance).toBe(21);
    expect(cBefore.unlockProgressRatio).toBeCloseTo(21 / 24, 6);
    expect(cBefore.unlockTeaserText).toBe('距「壁垒补强」还差 3 灰烬');
    expect(cBefore.hasAffordableUnlock).toBe(true);

    // t = 450ms -> roll.ashBalance = 10 + floor(20 * 0.75) = 25 >= 24: crosses threshold -> 1.0 + celebratory 可解锁!
    const cCrossed = makeCrossingView(450);
    expect(cCrossed.roll.complete).toBe(false);
    expect(cCrossed.roll.ashBalance).toBe(25);
    expect(cCrossed.unlockProgressRatio).toBe(1);
    expect(cCrossed.unlockTeaserText).toBe('军械库有 3 项新武装可解锁！');
    expect(cCrossed.hasAffordableUnlock).toBe(true);

    // Post-roll (t = 900ms & 1200ms): byte-identical to final milestones
    const cDone = makeCrossingView(SETTLEMENT_ROLL_DURATION_MS);
    const cAfter = makeCrossingView(1200);
    expect(cDone.roll.complete).toBe(true);
    expect(cDone.unlockProgressRatio).toBe(1);
    expect(cDone.unlockTeaserText).toBe('军械库有 3 项新武装可解锁！');
    expect(cAfter.unlockProgressRatio).toBe(cDone.unlockProgressRatio);
    expect(cAfter.unlockTeaserText).toBe(cDone.unlockTeaserText);

    // 3. Already-affordable before run (30 -> 60 across 24-cost item) shows 1.0 & celebratory 可解锁 from t=0ms
    const alreadyAffordable = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 6,
      kills: 150,
      scrap: 240,
      score: 1800,
      runDurationMs: 65_000,
      settlement: { ...crossingSettlement, totalAshEarned: 30, previousAsh: 30, newAshBalance: 60 },
      milestones: crossingMilestones,
      elapsedMs: 0,
      durationMs: SETTLEMENT_ROLL_DURATION_MS,
    });
    expect(alreadyAffordable.unlockProgressRatio).toBe(1);
    expect(alreadyAffordable.unlockTeaserText).toBe('军械库有 3 项新武装可解锁！');
    expect(alreadyAffordable.hasAffordableUnlock).toBe(true);

    // 4. Maxed Armory (affordableCount === 0, nextCheapestUnlock === null) stays maxed at t=0ms
    const maxedView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 5000,
      runDurationMs: 120_000,
      settlement: { ...crossingSettlement, outcome: 'victory', totalAshEarned: 50, previousAsh: 100, newAshBalance: 150 },
      milestones: {
        ...unaffordableMilestones,
        nextLockedTurret: null,
        nextCheapestUnlock: null,
      },
      elapsedMs: 0,
      durationMs: SETTLEMENT_ROLL_DURATION_MS,
    });
    expect(maxedView.unlockProgressRatio).toBe(1);
    expect(maxedView.unlockTeaserText).toBe('军械库全部武装已满级');
  });

  it('[R27 P3] guards stale hasAffordableUnlock=false snapshots and preserves live milestones during hasExternalLiveSync mid-roll', () => {
    const baseLockedTurret = {
      kind: 'turret' as const,
      id: 'ridgebreaker',
      name: '断脊',
      subtitle: '重轨炮',
      cost: 80,
      missingAsh: 60,
      progressRatio: 20 / 80,
    };

    // 1. Defensive case: stale/synthetic hasAffordableUnlock === false with nextCost <= roll.ashBalance < targetAshBalance
    //    MUST NOT enter the rolling branch and emit contradictory 100% bar (1.0) alongside "还差 1 灰烬"!
    const staleRollSettlement: RunAshSettlement = {
      outcome: 'defeat',
      finalTide: 6,
      kills: 150,
      tideAsh: 24,
      killAsh: 6,
      victoryBonusAsh: 0,
      salvageLevel: 0,
      salvageMultiplier: 1,
      totalAshEarned: 30,
      previousAsh: 20,
      newAshBalance: 50,
      isNewBestTide: false,
      prevBestTide: 8,
      newBestTide: 8,
    };
    const staleZeroMissingMilestones: MetaUnlockMilestones = {
      affordableCount: 0,
      newlyAffordableCount: 0,
      affordableTurretNames: [],
      nextLockedTurret: baseLockedTurret,
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 20,
        missingAsh: 0,
        progressRatio: 1,
      },
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 19,
    };
    const stalePartialMilestones: MetaUnlockMilestones = {
      ...staleZeroMissingMilestones,
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 20,
        missingAsh: 5,
        progressRatio: 15 / 20,
      },
    };

    for (const elapsedMs of [0, 300] as const) {
      const staleZeroView = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 6,
        kills: 150,
        scrap: 180,
        score: 1500,
        runDurationMs: 52_000,
        settlement: staleRollSettlement,
        milestones: staleZeroMissingMilestones,
        liveAshBalance: 50,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      // roll.ashBalance is 20 (t=0) or 36 (t=300): nextCost (20) <= roll.ashBalance < targetAshBalance (50)
      expect(staleZeroView.roll.complete).toBe(false);
      expect(staleZeroView.roll.ashBalance).toBeGreaterThanOrEqual(20);
      expect(staleZeroView.roll.ashBalance).toBeLessThan(50);
      expect(staleZeroView.hasAffordableUnlock).toBe(false);
      expect(staleZeroView.unlockProgressRatio).toBe(1);
      expect(staleZeroView.unlockTeaserText).not.toBe('距「壁垒补强」还差 1 灰烬');
      expect(staleZeroView.unlockTeaserText).toBe('距「壁垒补强」还差 0 灰烬');

      const stalePartialView = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 6,
        kills: 150,
        scrap: 180,
        score: 1500,
        runDurationMs: 52_000,
        settlement: staleRollSettlement,
        milestones: stalePartialMilestones,
        liveAshBalance: 50,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      expect(stalePartialView.unlockProgressRatio).toBeCloseTo(15 / 20, 6);
      expect(stalePartialView.unlockTeaserText).toBe('距「壁垒补强」还差 5 灰烬');
    }

    // 2. hasExternalLiveSync + milestones at mid-roll (t = 0ms & t = 300ms):
    // 2a. Cross-tab increase: 0 -> 17 synced to liveAshBalance: 180 with affordable milestones
    //     must immediately surface unlockProgressRatio === 1 and celebratory 可解锁 (never masked by previousAsh: 0)
    const run0To17: RunAshSettlement = {
      outcome: 'defeat',
      finalTide: 3,
      kills: 125,
      tideAsh: 12,
      killAsh: 5,
      victoryBonusAsh: 0,
      salvageLevel: 0,
      salvageMultiplier: 1,
      totalAshEarned: 17,
      previousAsh: 0,
      newAshBalance: 17,
      isNewBestTide: true,
      prevBestTide: 0,
      newBestTide: 3,
    };
    const liveAffordableMilestones: MetaUnlockMilestones = {
      affordableCount: 5,
      newlyAffordableCount: 5,
      affordableTurretNames: ['断脊'],
      nextLockedTurret: { ...baseLockedTurret, missingAsh: 0, progressRatio: 1 },
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 20,
        missingAsh: 0,
        progressRatio: 1,
      },
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 19,
    };
    for (const elapsedMs of [0, 300] as const) {
      const syncedUp = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 3,
        kills: 125,
        scrap: 95,
        score: 760,
        runDurationMs: 34_000,
        settlement: run0To17,
        milestones: liveAffordableMilestones,
        liveAshBalance: 180,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      expect(syncedUp.roll.complete).toBe(false);
      expect(syncedUp.roll.targetAshBalance).toBe(180);
      expect(syncedUp.hasAffordableUnlock).toBe(true);
      expect(syncedUp.unlockProgressRatio).toBe(1);
      expect(syncedUp.unlockTeaserText).toBe('可解锁新炮「断脊」等 5 项');
    }

    // 2b. Cross-tab decrease: 0 -> 30 synced to liveAshBalance: 6 and 0, AND 50 -> 158 synced to liveAshBalance: 6
    //     with unaffordable milestones must immediately reflect live 6/20 (还差 14 灰烬) and 0/20 (还差 20 灰烬)
    const run0To30: RunAshSettlement = {
      ...run0To17,
      finalTide: 6,
      kills: 150,
      tideAsh: 24,
      killAsh: 6,
      totalAshEarned: 30,
      previousAsh: 0,
      newAshBalance: 30,
    };
    const liveUnaffordable6: MetaUnlockMilestones = {
      affordableCount: 0,
      newlyAffordableCount: 0,
      affordableTurretNames: [],
      nextLockedTurret: { ...baseLockedTurret, missingAsh: 74, progressRatio: 6 / 80 },
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 20,
        missingAsh: 14,
        progressRatio: 6 / 20,
      },
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 19,
    };
    const liveUnaffordable0: MetaUnlockMilestones = {
      ...liveUnaffordable6,
      nextLockedTurret: { ...baseLockedTurret, missingAsh: 80, progressRatio: 0 },
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强',
        subtitle: 'Lv.1',
        cost: 20,
        missingAsh: 20,
        progressRatio: 0,
      },
    };

    for (const elapsedMs of [0, 300] as const) {
      const syncedDownTo6 = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 6,
        kills: 150,
        scrap: 160,
        score: 1400,
        runDurationMs: 46_000,
        settlement: run0To30,
        milestones: liveUnaffordable6,
        liveAshBalance: 6,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      expect(syncedDownTo6.roll.complete).toBe(false);
      expect(syncedDownTo6.roll.targetAshBalance).toBe(6);
      expect(syncedDownTo6.hasAffordableUnlock).toBe(false);
      expect(syncedDownTo6.unlockProgressRatio).toBeCloseTo(6 / 20, 6);
      expect(syncedDownTo6.unlockTeaserText).toBe('距「壁垒补强」还差 14 灰烬');

      const syncedDownTo0 = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 6,
        kills: 150,
        scrap: 160,
        score: 1400,
        runDurationMs: 46_000,
        settlement: run0To30,
        milestones: liveUnaffordable0,
        liveAshBalance: 0,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      expect(syncedDownTo0.roll.complete).toBe(false);
      expect(syncedDownTo0.roll.targetAshBalance).toBe(0);
      expect(syncedDownTo0.hasAffordableUnlock).toBe(false);
      expect(syncedDownTo0.unlockProgressRatio).toBe(0);
      expect(syncedDownTo0.unlockTeaserText).toBe('距「壁垒补强」还差 20 灰烬');

      // 50 -> 158 synced down to liveAshBalance: 6 (previousAsh 50 > nextCost 20 > live 6)
      const synced50To158DownTo6 = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 8,
        kills: 120,
        scrap: 240,
        score: 2100,
        runDurationMs: 70_000,
        settlement: sampleSettlement, // previousAsh: 50, newAshBalance: 158
        milestones: liveUnaffordable6,
        liveAshBalance: 6,
        elapsedMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      expect(synced50To158DownTo6.roll.complete).toBe(false);
      expect(synced50To158DownTo6.roll.targetAshBalance).toBe(6);
      expect(synced50To158DownTo6.hasAffordableUnlock).toBe(false);
      expect(synced50To158DownTo6.unlockProgressRatio).toBeCloseTo(6 / 20, 6);
      expect(synced50To158DownTo6.unlockTeaserText).toBe('距「壁垒补强」还差 14 灰烬');
    }
  });

  it('resolves elapsedMs === +Infinity to complete roll while NaN / -Infinity / negative clamp to 0', () => {
    const infRoll = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      Number.POSITIVE_INFINITY,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(infRoll.complete).toBe(true);
    expect(infRoll.linearProgress).toBe(1);
    expect(infRoll.easedProgress).toBe(1);
    expect(infRoll.tideReached).toBe(8);
    expect(infRoll.kills).toBe(120);
    expect(infRoll.ashEarned).toBe(108);
    expect(infRoll.ashBalance).toBe(158);

    const negInfRoll = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      Number.NEGATIVE_INFINITY,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(negInfRoll.complete).toBe(false);
    expect(negInfRoll.linearProgress).toBe(0);
    expect(negInfRoll.easedProgress).toBe(0);
    expect(negInfRoll.tideReached).toBe(0);
    expect(negInfRoll.kills).toBe(0);
    expect(negInfRoll.ashEarned).toBe(0);
    expect(negInfRoll.ashBalance).toBe(50);

    const nanRoll = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      Number.NaN,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(nanRoll.complete).toBe(false);
    expect(nanRoll.linearProgress).toBe(0);
    expect(nanRoll.easedProgress).toBe(0);

    const infView = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 8,
      kills: 120,
      scrap: 300,
      score: 1800,
      runDurationMs: 65_000,
      settlement: sampleSettlement,
      elapsedMs: Number.POSITIVE_INFINITY,
      durationMs: SETTLEMENT_ROLL_DURATION_MS,
    });
    expect(infView.elapsedMs).toBe(SETTLEMENT_ROLL_DURATION_MS);
    expect(infView.roll.complete).toBe(true);
    expect(infView.roll.linearProgress).toBe(1);
    expect(infView.roll.easedProgress).toBe(1);
    expect(infView.roll.tideReached).toBe(8);
    expect(infView.roll.kills).toBe(120);
    expect(infView.roll.ashEarned).toBe(108);
    expect(infView.roll.ashBalance).toBe(158);

    for (const nonProgressElapsed of [Number.NaN, Number.NEGATIVE_INFINITY, -120] as const) {
      const clampedView = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 8,
        kills: 120,
        scrap: 300,
        score: 1800,
        runDurationMs: 65_000,
        settlement: sampleSettlement,
        elapsedMs: nonProgressElapsed,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
      });
      expect(clampedView.elapsedMs).toBe(0);
      expect(clampedView.roll.complete).toBe(false);
      expect(clampedView.roll.linearProgress).toBe(0);
      expect(clampedView.roll.easedProgress).toBe(0);
      expect(clampedView.roll.ashBalance).toBe(50);
    }
  });

  it('normalizes null/undefined settlement, prefers finite liveAshBalance over fallbackAshBalance, and handles undefined nextCheapestUnlock safely', () => {
    const baseViewInput = {
      active: true,
      isStressMode: false,
      outcome: 'defeat' as const,
      tideReached: 4,
      kills: 50,
      scrap: 100,
      score: 600,
      runDurationMs: 30_000,
      elapsedMs: 450,
      durationMs: SETTLEMENT_ROLL_DURATION_MS,
    };

    // 1. settlement: null prefers finite liveAshBalance (including 0) over fallbackAshBalance
    const nullWithLive = buildRunSettlementViewState({
      ...baseViewInput,
      settlement: null,
      fallbackAshBalance: 45,
      liveAshBalance: 120,
    });
    expect(nullWithLive.settlement).toBeNull();
    expect(nullWithLive.roll.previousAshBalance).toBe(120);
    expect(nullWithLive.roll.targetAshBalance).toBe(120);
    expect(nullWithLive.roll.ashBalance).toBe(120);
    expect(nullWithLive.roll.ashEarned).toBe(0);

    const nullWithZeroLive = buildRunSettlementViewState({
      ...baseViewInput,
      settlement: null,
      fallbackAshBalance: 45,
      liveAshBalance: 0,
    });
    expect(nullWithZeroLive.roll.previousAshBalance).toBe(0);
    expect(nullWithZeroLive.roll.targetAshBalance).toBe(0);
    expect(nullWithZeroLive.roll.ashBalance).toBe(0);

    const nullWithFallbackOnly = buildRunSettlementViewState({
      ...baseViewInput,
      settlement: null,
      fallbackAshBalance: 45,
      liveAshBalance: Number.NaN,
    });
    expect(nullWithFallbackOnly.roll.previousAshBalance).toBe(45);
    expect(nullWithFallbackOnly.roll.targetAshBalance).toBe(45);
    expect(nullWithFallbackOnly.roll.ashBalance).toBe(45);

    // 2. Stress mode with null settlement keeps all balances strictly 0
    const stressNull = buildRunSettlementViewState({
      ...baseViewInput,
      isStressMode: true,
      settlement: null,
      fallbackAshBalance: 45,
      liveAshBalance: 120,
    });
    expect(stressNull.roll.previousAshBalance).toBe(0);
    expect(stressNull.roll.targetAshBalance).toBe(0);
    expect(stressNull.roll.ashBalance).toBe(0);

    // 3. Runtime undefined settlement is normalized to null (never undefined)
    const undefinedSettlement = buildRunSettlementViewState({
      ...baseViewInput,
      settlement: undefined as unknown as null,
      fallbackAshBalance: 35,
      liveAshBalance: 88,
      isClimaxVictory: true,
    });
    expect(undefinedSettlement.settlement).toBeNull();
    expect(undefinedSettlement.roll.previousAshBalance).toBe(88);
    expect(undefinedSettlement.roll.targetAshBalance).toBe(88);
    expect(undefinedSettlement.roll.ashBalance).toBe(88);
    expect(undefinedSettlement.ashBreakdownText).toBe('');
    expect(undefinedSettlement.newBestBadgeText).toBe('');
    expect(undefinedSettlement.isClimaxVictory).toBe(false);

    // 4. Runtime undefined nextCheapestUnlock never throws in buildRunSettlementViewState or formatArmoryPostPurchaseNotice
    const milestonesWithUndefinedNext = {
      affordableCount: 0,
      newlyAffordableCount: 0,
      affordableTurretNames: [],
      nextLockedTurret: null,
      nextCheapestUnlock: undefined as unknown as null,
      unlockedTurretCount: 6,
      totalTurretCount: 6,
      unlockedCardCount: 4,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 20,
      bonusLevelsTotal: 20,
    } satisfies MetaUnlockMilestones;

    for (const elapsedMs of [300, SETTLEMENT_ROLL_DURATION_MS] as const) {
      const view = buildRunSettlementViewState({
        ...baseViewInput,
        settlement: sampleSettlement,
        milestones: milestonesWithUndefinedNext,
        elapsedMs,
      });
      expect(view.hasAffordableUnlock).toBe(false);
      expect(view.unlockTeaserText).toBe('军械库全部武装已满级');
      expect(view.unlockProgressRatio).toBe(1);
    }

    const noticeBase = '已强化 壁垒补强 至 Lv.5（-120 灰烬）';
    expect(formatArmoryPostPurchaseNotice(noticeBase, milestonesWithUndefinedNext)).toBe(noticeBase);
  });

  it('hardens formatArmoryCardTileSubtext, formatArmoryCardExclusionTag, formatAshBreakdownText, and surrogate-safe / bracket-safe truncation', () => {
    // 1. formatArmoryCardExclusionTag deduplication & prototype-key rejection
    expect(formatArmoryCardExclusionTag(undefined)).toBe('');
    expect(formatArmoryCardExclusionTag([])).toBe('');
    expect(formatArmoryCardExclusionTag(['ridgebreaker', 'ridgebreaker', 'mawbore'])).toBe(
      '不适断脊/裂口',
    );
    expect(
      formatArmoryCardExclusionTag(['constructor' as TurretId, 'toString' as TurretId]),
    ).toBe('');

    // 2. formatAshBreakdownText normal, null/undefined, and tiny positive salvageMultiplier fallback (never ×0)
    expect(formatAshBreakdownText(null)).toBe('');
    expect(formatAshBreakdownText(undefined as unknown as null)).toBe('');
    expect(
      formatAshBreakdownText({
        ...sampleSettlement,
        victoryBonusAsh: 75,
        salvageLevel: 2,
        salvageMultiplier: 1.2,
        firstDefeatSupplyAsh: 11,
      }),
    ).toBe('潮次 +90 · 击杀 +18 · 通关 +75 · 收集器 ×1.2 · 首次探索补给 +11');

    const tinyMultText = formatAshBreakdownText({
      ...sampleSettlement,
      salvageLevel: 2,
      salvageMultiplier: 0.001,
    });
    expect(tinyMultText).toBe('潮次 +90 · 击杀 +18 · 收集器 ×1.2');
    expect(tinyMultText).not.toContain('×0');

    expect(
      formatAshBreakdownText({
        ...sampleSettlement,
        salvageLevel: 1,
        salvageMultiplier: 0.004,
      }),
    ).toBe('潮次 +90 · 击杀 +18 · 收集器 ×1.1');

    expect(
      formatAshBreakdownText({
        ...sampleSettlement,
        salvageLevel: 1,
        salvageMultiplier: 0.01,
      }),
    ).toBe('潮次 +90 · 击杀 +18 · 收集器 ×0.01');

    // 3. Direct formatArmoryCardTileSubtext canonical locked & unlocked paths
    expect(
      formatArmoryCardTileSubtext({
        id: 'chassis-cold-bore-chamber',
        cost: 65,
        unlocked: false,
        summary: CARD_BY_ID['chassis-cold-bore-chamber']!.ruleHook.ruleChangeSummary,
      }),
    ).toBe('65灰 · 冷枪首弹增伤');
    expect(
      formatArmoryCardTileSubtext({
        id: 'tide-glass-bounty',
        cost: 95,
        unlocked: true,
        summary: CARD_BY_ID['tide-glass-bounty']!.ruleHook.ruleChangeSummary,
        excludedTurrets: ['ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
      }),
    ).toBe('已入池（当前炮型不抽取）');
    expect(
      formatArmoryCardTileSubtext({
        id: 'tide-glass-bounty',
        cost: 95,
        unlocked: true,
        summary: CARD_BY_ID['tide-glass-bounty']!.ruleHook.ruleChangeSummary,
        excludedTurrets: ['ridgebreaker'],
        selectedTurretId: 'ashrain',
      }),
    ).toBe('已入池 · 不适断脊');

    // 4. UTF-16 surrogate pairs are measured atomically (single wide glyph) and never split on truncation
    expect(estimateCjk11PxWidth('🔥')).toBe(11);
    expect(estimateCjk12PxWidth('🔥')).toBe(12);
    expect(estimateCjk11PxWidth('🔥弹')).toBe(22);
    expect(estimateCjk12PxWidth('🔥弹')).toBe(24);

    const hasLoneSurrogate = (s: string): boolean => {
      for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff) {
          const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
          if (next < 0xdc00 || next > 0xdfff) {
            return true;
          }
          i += 1;
        } else if (c >= 0xdc00 && c <= 0xdfff) {
          return true;
        }
      }
      return false;
    };

    for (let maxWidthPx = 68; maxWidthPx <= 150; maxWidthPx += 1) {
      const truncatedEmoji = formatArmoryCardTileSubtext({
        id: 'future-emoji-card',
        cost: 10,
        unlocked: false,
        summary: '🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥',
        maxWidthPx,
      });
      expect(hasLoneSurrogate(truncatedEmoji), `no lone surrogate at ${maxWidthPx}px`).toBe(false);
      expect(estimateCjk11PxWidth(truncatedEmoji)).toBeLessThanOrEqual(maxWidthPx);
      expect(truncatedEmoji.endsWith('…')).toBe(true);
    }

    // 5. Dangling open brackets / ellipsis before '…' are stripped cleanly (never '（…', '「…', or '……')
    const danglingFullParen = formatArmoryCardTileSubtext({
      id: 'future-open-paren',
      cost: 10,
      unlocked: false,
      summary: '炽焰弹幕（超长后续补充说明文字',
      maxWidthPx: 113,
    });
    expect(danglingFullParen).toBe('10灰 · 炽焰弹幕…');
    expect(danglingFullParen).not.toMatch(/[（《【「([\s…]…$/);

    const danglingQuoteBracket = formatArmoryCardTileSubtext({
      id: 'future-open-quote',
      cost: 10,
      unlocked: false,
      summary: '炽焰弹幕「超长后续补充说明」',
      maxWidthPx: 113,
    });
    expect(danglingQuoteBracket).toBe('10灰 · 炽焰弹幕…');

    const danglingAsciiBracket = formatArmoryCardTileSubtext({
      id: 'future-open-ascii',
      cost: 10,
      unlocked: false,
      summary: '炽焰弹幕[超长后续补充说明]',
      maxWidthPx: 108,
    });
    expect(danglingAsciiBracket).toBe('10灰 · 炽焰弹幕…');

    const danglingEllipsis = formatArmoryCardTileSubtext({
      id: 'future-ellipsis-summary',
      cost: 10,
      unlocked: false,
      summary: '炽焰弹幕…超长后续补充说明文字',
      maxWidthPx: 113,
    });
    expect(danglingEllipsis).toBe('10灰 · 炽焰弹幕…');
    expect(danglingEllipsis.endsWith('……')).toBe(false);
  });

  it('[Audit a1f7b94b P2] never emits standalone ellipsis hints for quoted summaries, clamps maxWidthPx < 11 safely, and completes +Infinity elapsedMs across 0/NaN/+Infinity durations', () => {
    // 1. Quoted / punctuation-leading fallback summaries never emit '10灰 · …' or '10灰 · 不适断脊 · …'
    const quotedNoExcl = formatArmoryCardTileSubtext({
      id: 'future-quoted-card',
      cost: 10,
      unlocked: false,
      summary: '「过热」超长补充说明文字',
      maxWidthPx: 65,
    });
    expect(quotedNoExcl).toBe('10灰');
    expect(quotedNoExcl).not.toContain('· …');
    expect(estimateCjk11PxWidth(quotedNoExcl)).toBeLessThanOrEqual(65);

    const ellipsisOnlyNoExcl = formatArmoryCardTileSubtext({
      id: 'future-ellipsis-only',
      cost: 10,
      unlocked: false,
      summary: '…',
    });
    expect(ellipsisOnlyNoExcl).toBe('10灰');

    const quotedWithExcl = formatArmoryCardTileSubtext({
      id: 'future-quoted-excl-card',
      cost: 10,
      unlocked: false,
      excludedTurrets: ['ridgebreaker'],
      summary: '「《【超长补充说明文字】》」',
      maxWidthPx: 149,
    });
    expect(quotedWithExcl).toBe('10灰 · 不适断脊');
    expect(quotedWithExcl).not.toContain('· …');
    expect(estimateCjk11PxWidth(quotedWithExcl)).toBeLessThanOrEqual(149);

    const ellipsisOnlyWithExcl = formatArmoryCardTileSubtext({
      id: 'future-ellipsis-excl-only',
      cost: 10,
      unlocked: false,
      excludedTurrets: ['ridgebreaker'],
      summary: '…',
    });
    expect(ellipsisOnlyWithExcl).toBe('10灰 · 不适断脊');

    // 2. Ultra-narrow maxWidthPx < 11 returns '' without overflowing an 11px '…', while maxWidthPx === 11 allows '…'
    for (const tinyWidth of [0.5, 5, 10, 10.9] as const) {
      const unlockedTiny = formatArmoryCardTileSubtext({
        id: 'future-tiny',
        cost: 10,
        unlocked: true,
        summary: '炽焰弹幕',
        maxWidthPx: tinyWidth,
      });
      const lockedTiny = formatArmoryCardTileSubtext({
        id: 'future-tiny',
        cost: 10,
        unlocked: false,
        summary: '炽焰弹幕',
        maxWidthPx: tinyWidth,
      });
      const exclTiny = formatArmoryCardTileSubtext({
        id: 'future-tiny',
        cost: 10,
        unlocked: false,
        excludedTurrets: ['ridgebreaker'],
        summary: '炽焰弹幕',
        maxWidthPx: tinyWidth,
      });
      expect(unlockedTiny).toBe('');
      expect(lockedTiny).toBe('');
      expect(exclTiny).toBe('');
      expect(estimateCjk11PxWidth(unlockedTiny)).toBeLessThanOrEqual(tinyWidth);
      expect(estimateCjk11PxWidth(lockedTiny)).toBeLessThanOrEqual(tinyWidth);
      expect(estimateCjk11PxWidth(exclTiny)).toBeLessThanOrEqual(tinyWidth);
    }
    expect(
      formatArmoryCardTileSubtext({
        id: 'future-tiny',
        cost: 10,
        unlocked: false,
        summary: '炽焰弹幕',
        maxWidthPx: 11,
      }),
    ).toBe('…');

    // 3. elapsedMs === +Infinity across durationMs: 0 | NaN | +Infinity resolves cleanly to finite complete roll
    for (const [dur, expectedDur] of [
      [0, 0],
      [Number.NaN, SETTLEMENT_ROLL_DURATION_MS],
      [Number.POSITIVE_INFINITY, SETTLEMENT_ROLL_DURATION_MS],
    ] as const) {
      const roll = computeSettlementRollDisplay(
        sampleSettlement,
        8,
        120,
        Number.POSITIVE_INFINITY,
        dur,
      );
      expect(roll.complete).toBe(true);
      expect(roll.linearProgress).toBe(1);
      expect(roll.easedProgress).toBe(1);
      expect(roll.tideReached).toBe(8);
      expect(roll.kills).toBe(120);
      expect(roll.ashEarned).toBe(108);
      expect(roll.ashBalance).toBe(158);

      const view = buildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        tideReached: 8,
        kills: 120,
        scrap: 300,
        score: 1800,
        runDurationMs: 65_000,
        settlement: sampleSettlement,
        elapsedMs: Number.POSITIVE_INFINITY,
        durationMs: dur,
      });
      expect(Number.isFinite(view.durationMs)).toBe(true);
      expect(Number.isFinite(view.elapsedMs)).toBe(true);
      expect(view.durationMs).toBe(expectedDur);
      expect(view.elapsedMs).toBe(expectedDur);
      expect(view.roll.complete).toBe(true);
      expect(view.roll.tideReached).toBe(8);
      expect(view.roll.kills).toBe(120);
      expect(view.roll.ashEarned).toBe(108);
      expect(view.roll.ashBalance).toBe(158);
    }
  });

  it('caps extreme finite counts in computeArmoryGuidanceView and ignores stale midRunChanged when isFromEndScreen is true', () => {
    const baseGuidance: ArmoryGuidanceInput = {
      affordableTurrets: 0,
      affordableCards: 0,
      affordableBonuses: 0,
      isTouchMode: false,
      isFromEndScreen: true,
      midRunChanged: false,
      activeMidRunProgress: false,
      saveFailed: false,
      devCardsReadOnly: false,
    };

    // 1. Extreme finite Number.MAX_VALUE inputs never overflow affordableTotal to Infinity
    const maxFinite = computeArmoryGuidanceView({
      ...baseGuidance,
      affordableTurrets: Number.MAX_VALUE,
      affordableCards: Number.MAX_VALUE,
      affordableBonuses: Number.MAX_VALUE,
      isTouchMode: true,
    });
    expect(Number.isFinite(maxFinite.affordableTotal)).toBe(true);
    expect(Number.isSafeInteger(maxFinite.affordableTotal)).toBe(true);
    expect(maxFinite.affordableTotal).toBe(3_000_000_000);
    expect(maxFinite.hasActionableGuidance).toBe(true);
    expect(maxFinite.defaultNotice).not.toContain('Infinity');

    // 2. Stale midRunChanged: true on end-screen Armory does NOT suppress actionable guidance or emit mid-run notice
    const endScreenDesktopStale = computeArmoryGuidanceView({
      ...baseGuidance,
      affordableBonuses: 2,
      isTouchMode: false,
      isFromEndScreen: true,
      midRunChanged: true,
    });
    expect(endScreenDesktopStale.hasActionableGuidance).toBe(true);
    expect(endScreenDesktopStale.noticeIsHighlighted).toBe(true);
    expect(endScreenDesktopStale.bonusesHeaderColor).toBe('#fbbf24');
    expect(endScreenDesktopStale.defaultNotice).toBe(
      '▼ 下方永久改装可解锁 2 项 · [Enter / Space / H] 出击',
    );

    const endScreenTouchStale = computeArmoryGuidanceView({
      ...baseGuidance,
      affordableBonuses: 2,
      isTouchMode: true,
      isFromEndScreen: true,
      midRunChanged: true,
    });
    expect(endScreenTouchStale.hasActionableGuidance).toBe(true);
    expect(endScreenTouchStale.noticeIsHighlighted).toBe(true);
    expect(endScreenTouchStale.bonusesHeaderColor).toBe('#fbbf24');
    expect(endScreenTouchStale.defaultNotice).toBe('▼ 下方永久改装可解锁 2 项 · 轻点金框强化');

    const endScreenTouchZeroStale = computeArmoryGuidanceView({
      ...baseGuidance,
      affordableBonuses: 0,
      isTouchMode: true,
      isFromEndScreen: true,
      midRunChanged: true,
    });
    expect(endScreenTouchZeroStale.hasActionableGuidance).toBe(false);
    expect(endScreenTouchZeroStale.defaultNotice).toBe('轻点炮型装配或试射 · 轻点解锁规则卡与改装');

    // 3. True mid-run midRunChanged: true (isFromEndScreen: false) preserves calm headers & legacy return-to-battle notice
    const midRunTouch = computeArmoryGuidanceView({
      ...baseGuidance,
      affordableBonuses: 2,
      isTouchMode: true,
      isFromEndScreen: false,
      midRunChanged: true,
    });
    expect(midRunTouch.hasActionableGuidance).toBe(false);
    expect(midRunTouch.noticeIsHighlighted).toBe(false);
    expect(midRunTouch.bonusesHeaderColor).toBe('#8fb88a');
    expect(midRunTouch.defaultNotice).toBe('新装备/改装将于下局生效 · 轻点返回战斗');
  });

  it('enforces strict pure-module source isolation for src/game/settlementFlow.ts', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/game/settlementFlow.ts'), 'utf8');
    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bwindow\b/);
    expect(source).not.toMatch(/\bdocument\b/);
    expect(source).not.toMatch(/\blocalStorage\b/);
    expect(source).not.toMatch(/\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/);
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(source).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(source).not.toMatch(/\bzombies?\b|僵尸|\bwave\b/i);
    expect(source).not.toMatch(/\{\s*\.\.\.\s*rawRoll\b/);
  });

  it('[Wave-31M] CJK 11/12/13px width & truncation helpers preserve UTF-16 surrogate pairs and strip dangling opening brackets', () => {
    const hasLoneSurrogate = (text: string): boolean => {
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
          if (next < 0xdc00 || next > 0xdfff) {
            return true;
          }
          i += 1;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return true;
        }
      }
      return false;
    };

    // 1. Surrogate-pair width parity across 11px, 12px, and 13px
    expect(estimateCjk11PxWidth('🔥')).toBe(11);
    expect(estimateCjk12PxWidth('🔥')).toBe(12);
    expect(estimateCjk13PxWidth('🔥')).toBe(13);
    expect(estimateCjk11PxWidth('A🔥一')).toBe(28.2);
    expect(estimateCjk12PxWidth('A🔥一')).toBe(30.8);
    expect(estimateCjk13PxWidth('A🔥一')).toBe(33.4);

    // Lone-surrogate input sanity check & fitTextToWidth parity across 11/12/13px public helpers
    expect(estimateCjk11PxWidth('\uD83D🔥')).toBe(22);
    expect(estimateCjk12PxWidth('\uD83D🔥')).toBe(24);
    expect(estimateCjk13PxWidth('\uD83D🔥')).toBe(26);
    expect(
      formatArmoryCardTileSubtext({
        id: 'custom-lone-surrogate',
        cost: 0,
        unlocked: false,
        summary: '\uD83D🔥一',
        maxWidthPx: 68,
      }),
    ).toBe('0灰 · \uD83D…');
    expect(
      formatArmoryCardTileSubtext({
        id: 'custom-lone-surrogate',
        cost: 0,
        unlocked: false,
        summary: '\uD83D🔥一',
        maxWidthPx: 69,
      }),
    ).toBe('0灰 · \uD83D🔥一');
    expect(
      formatRunStartLoadoutCue(
        [
          {
            kind: 'upgrade_bonus',
            id: 'cooling_manifold',
            label: '\uD83D🔥一',
            shortLabel: '\uD83D🔥',
          },
        ],
        { maxWidthPx: 126 },
      ),
    ).toBe('新武装生效 · \uD83D…');
    expect(
      formatRunStartLoadoutCue(
        [
          {
            kind: 'upgrade_bonus',
            id: 'cooling_manifold',
            label: '\uD83D🔥一',
            shortLabel: '\uD83D🔥',
          },
        ],
        { maxWidthPx: 127 },
      ),
    ).toBe('新武装生效 · \uD83D🔥一');

    // 12px post-purchase notice honors surrogate-pair width (10x 🔥 = 120px, not 240px)
    const affordableMilestones: MetaUnlockMilestones = {
      affordableCount: 1,
      newlyAffordableCount: 1,
      affordableTurretNames: [],
      nextLockedTurret: null,
      nextCheapestUnlock: null,
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 19,
    };
    expect(
      formatArmoryPostPurchaseNotice('🔥'.repeat(10), affordableMilestones, { maxWidthPx: 230 }),
    ).toBe(`${'🔥'.repeat(10)} · 还可解锁 1 项`);
    expect(
      formatArmoryPostPurchaseNotice('\uD83D🔥', affordableMilestones, { maxWidthPx: 125 }),
    ).toBe('\uD83D🔥 · 还可解锁 1 项');
    expect(
      formatArmoryPostPurchaseNotice('\uD83D🔥', affordableMilestones, { maxWidthPx: 124 }),
    ).toBe('\uD83D🔥');

    // 2. Zero lone UTF-16 surrogates on truncation across 11px, 12px, and 13px
    const subtextFire = formatArmoryCardTileSubtext({
      id: 'custom-fire',
      cost: 50,
      unlocked: false,
      summary: '🔥🔥🔥火焰伤害',
      maxWidthPx: 64,
    });
    expect(subtextFire).toBe('50灰 · 🔥…');
    expect(hasLoneSurrogate(subtextFire)).toBe(false);

    for (let w = 10; w <= 130; w += 2) {
      const fitted11 = formatArmoryCardTileSubtext({
        id: 'custom-fire-sweep',
        cost: 50,
        unlocked: false,
        summary: '🔥🔥🔥火焰伤害',
        maxWidthPx: w,
      });
      expect(hasLoneSurrogate(fitted11), `11px lone surrogate at maxWidthPx=${w}`).toBe(false);
      expect(estimateCjk11PxWidth(fitted11)).toBeLessThanOrEqual(w);
    }

    for (let w = 10; w <= 260; w += 2) {
      const recap = buildSettlementRunRecap({
        outcome: 'defeat',
        turretId: 'ashrain',
        appliedCardIds: ['ballistics-trifurcate-prism'],
        survivingBoss: {
          kind: 'tidebringer-ashencrown',
          hp: 540,
          maxHp: 4500,
          formIndex: 3,
        },
        maxWidthPx: w,
      });
      expect(hasLoneSurrogate(recap.headlineText), `12px lone surrogate at w=${w}`).toBe(false);
      expect(hasLoneSurrogate(recap.buildLineText), `11px recap lone surrogate at w=${w}`).toBe(
        false,
      );
      expect(estimateCjk12PxWidth(recap.headlineText)).toBeLessThanOrEqual(w);
      expect(estimateCjk11PxWidth(recap.buildLineText)).toBeLessThanOrEqual(w);
      expect(recap.headlineText).not.toMatch(/[（(「+]…$/);
      expect(recap.buildLineText).not.toMatch(/[（(「+]…$/);
    }

    for (let w = 10; w <= 220; w += 2) {
      const cue13 = formatRunStartLoadoutCue(
        [
          {
            kind: 'upgrade_bonus',
            id: 'cooling_manifold',
            label: '🔥🔥🔥散热歧管（+25%）',
            shortLabel: '🔥散热',
          },
        ],
        { maxWidthPx: w },
      );
      expect(hasLoneSurrogate(cue13), `13px lone surrogate at maxWidthPx=${w}`).toBe(false);
      expect(estimateCjk13PxWidth(cue13)).toBeLessThanOrEqual(w);
      expect(cue13).not.toMatch(/[（(「+]…$/);
    }

    // 3. Zero dangling opening brackets ('（', '(', '「', '+') on canonical strings
    expect(
      formatArmoryCardTileSubtext({
        id: 'x',
        cost: 0,
        unlocked: true,
        summary: '',
        excludedTurrets: ['ashrain'],
        selectedTurretId: 'ashrain',
        maxWidthPx: 55,
      }),
    ).toBe('已入池…');

    // Recap '构筑（骤雨）：...' (11px) & '惜败于 终烬执潮者 · 剩 12% 血（形态三）' (12px) never end in '（…'
    const narrowRecapBuild = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashrain',
      appliedCardIds: ['ballistics-trifurcate-prism'],
      survivingBoss: {
        kind: 'tidebringer-ashencrown',
        hp: 540,
        maxHp: 4500,
        formIndex: 3,
      },
      maxWidthPx: 44,
    });
    expect(narrowRecapBuild.buildLineText).toBe('构筑…');

    const narrowRecapHeadline = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashrain',
      appliedCardIds: ['ballistics-trifurcate-prism'],
      survivingBoss: {
        kind: 'tidebringer-ashencrown',
        hp: 540,
        maxHp: 4500,
        formIndex: 3,
      },
      maxWidthPx: 206,
    });
    expect(narrowRecapHeadline.headlineText).toBe('惜败于 终烬执潮者 · 剩 12% 血…');

    // '距「散热歧管」...' across 11px & 13px never leaves dangling '「…', and '+' / '(' are trimmed
    expect(
      formatArmoryCardTileSubtext({
        id: 'custom-quote',
        cost: 0,
        unlocked: false,
        summary: '距「散热歧管」还差 10 灰烬',
        maxWidthPx: 69,
      }),
    ).toBe('0灰 · 距…');
    expect(
      formatArmoryCardTileSubtext({
        id: 'custom-plus',
        cost: 0,
        unlocked: false,
        summary: '测试+额外',
        maxWidthPx: 75,
      }),
    ).toBe('0灰 · 测试…');
    expect(
      formatArmoryCardTileSubtext({
        id: 'custom-paren',
        cost: 0,
        unlocked: false,
        summary: '测试(甲乙',
        maxWidthPx: 75,
      }),
    ).toBe('0灰 · 测试…');
    expect(
      formatRunStartLoadoutCue(
        [
          {
            kind: 'upgrade_bonus',
            id: 'cooling_manifold',
            label: '距「散热歧管」还差 10 灰烬',
            shortLabel: '散热歧管',
          },
        ],
        { maxWidthPx: 127 },
      ),
    ).toBe('新武装生效 · 距…');

    // 4. Self-burn defeat headline truncation sweep + boundary checks + invalid maxWidthPx fallback
    for (let w = 10; w <= 150; w += 2) {
      const selfBurnRecap = buildSettlementRunRecap({
        outcome: 'defeat',
        fatalCause: { isSelfBurn: true },
        maxWidthPx: w,
      });
      expect(selfBurnRecap.headlineTone).toBe('defeat_cause');
      expect(
        estimateCjk12PxWidth(selfBurnRecap.headlineText),
        `self-burn headline exceeded maxWidthPx=${w}: "${selfBurnRecap.headlineText}"`,
      ).toBeLessThanOrEqual(w);
      expect(
        hasLoneSurrogate(selfBurnRecap.headlineText),
        `self-burn lone surrogate at maxWidthPx=${w}`,
      ).toBe(false);
      expect(selfBurnRecap.headlineText).not.toMatch(/[（(「+]…$/);
    }

    expect(
      buildSettlementRunRecap({
        outcome: 'defeat',
        fatalCause: { isSelfBurn: true },
        maxWidthPx: 48,
      }).headlineText,
    ).toBe('败因…');
    expect(
      buildSettlementRunRecap({
        outcome: 'defeat',
        fatalCause: { isSelfBurn: true },
        maxWidthPx: 60,
      }).headlineText,
    ).toBe('败因：过…');
    expect(
      buildSettlementRunRecap({
        outcome: 'defeat',
        fatalCause: { isSelfBurn: true },
        maxWidthPx: 10,
      }).headlineText,
    ).toBe('');

    for (const invalidMaxWidthPx of [
      0,
      -20,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const fallbackRecap = buildSettlementRunRecap({
        outcome: 'defeat',
        fatalCause: { isSelfBurn: true },
        maxWidthPx: invalidMaxWidthPx,
      });
      expect(fallbackRecap.headlineTone).toBe('defeat_cause');
      expect(fallbackRecap.headlineText).toBe('败因：过热自灼耗尽防线');
      expect(estimateCjk12PxWidth(fallbackRecap.headlineText)).toBeLessThanOrEqual(
        SETTLEMENT_RECAP_LINE_MAX_WIDTH_PX,
      );
    }
  });
});

describe('Director Priority #1: Opening [H] Armory hint -> Rolling Settlement -> Armory -> "出击" loop', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(() => {
    const memStorage = createMemoryStorage();
    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      localStorage: memStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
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

  function leftClick(s: SceneTestAccess, x: number, y: number): void {
    s.input.emit('pointerdown', {
      x,
      y,
      button: 0,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
  }

  function advanceMs(scene: AshtideScene, totalMs: number, stepMs = 50): void {
    let remaining = totalMs;
    const prevClock = (scene as unknown as { lastUpdateClockMs?: number }).lastUpdateClockMs;
    let clock =
      typeof prevClock === 'number' && Number.isFinite(prevClock) && prevClock > 100
        ? prevClock
        : 100;
    while (remaining > 0) {
      const dt = Math.min(stepMs, remaining);
      clock += dt;
      scene.update(clock, dt);
      remaining -= dt;
    }
  }

  it('1. Opening screen visibly displays "[H] 军械库" on both onboardingHintLabel and armoryPillLabel with WCAG >= 3.0:1 contrast', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Immediately visible after create() -> startNewRun()
    expect(s.onboardingHintLabel.visible).toBe(true);
    expect(s.onboardingHintLabel.text).toContain('[H] 军械库');
    expect(s.armoryPillLabel.visible).toBe(true);
    expect(s.armoryPillLabel.text).toBe('[H] 军械库');
    expect(s.armoryPillLabel.depth).toBe(45);

    // Render opening HUD frame and verify WCAG 1.4.11 >= 3.0:1 borders & >= 4.5:1 text contrast
    s.renderHud();
    expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(s.hudGfx.strokeRoundedRectCalls).toBe(0);

    const armoryPillBg = s.hudGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h === 28 && r.color === 0x161a22,
    );
    const armoryPillBorder = s.hudGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h <= 2 && r.color === 0xe89b3c,
    );
    expect(armoryPillBg).toBeDefined();
    expect(armoryPillBorder).toBeDefined();
    expect(contrastRatioHex(armoryPillBorder!.color, armoryPillBorder!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(armoryPillBorder!.color, armoryPillBorder!.alpha, 0x161a22)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(cssHexToInt(s.armoryPillLabel.style.color), 1, 0x161a22)).toBeGreaterThanOrEqual(4.5);

    const onboardingBorder = s.hudGfx.fillRects.find(
      (r) => r.y === 762 && r.w === 236 && r.h <= 2 && r.color === 0x758090,
    );
    expect(onboardingBorder).toBeDefined();
    expect(contrastRatioHex(onboardingBorder!.color, onboardingBorder!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(cssHexToInt(s.onboardingHintLabel.style.color), 1, 0x0d1015)).toBeGreaterThanOrEqual(4.5);

    // Clicking the opening [H] 军械库 pill enters Armory directly
    leftClick(s, 60, 866);
    expect(s.armoryOpen).toBe(true);

    s.events.emit('shutdown');
  });

  it('2. Both defeat and victory show rolling Settlement counters (t=0ms low -> t=450ms mid -> t>=900ms exact final) with zero post-roll text churn and WCAG >= 3.0:1 CTA', () => {
    const cases: ReadonlyArray<{
      readonly outcome: 'defeat' | 'victory';
      readonly finalTide: number;
      readonly kills: number;
      readonly priorAsh: number;
      readonly expectedEarned: number;
      readonly expectedTitle: string;
    }> = [
      {
        outcome: 'defeat',
        finalTide: 8,
        kills: 100,
        priorAsh: 60,
        // defeat tideAsh = (8-1)*4 + 4 = 32; killAsh = floor(100*0.04) = 4; total = 36
        expectedEarned: 36,
        expectedTitle: '防线失守',
      },
      {
        outcome: 'victory',
        finalTide: 20,
        kills: 200,
        priorAsh: 40,
        // victory tideAsh = 20*5 = 100; killAsh = floor(200*0.04) = 8; victoryBonus = 75; total = 183
        expectedEarned: 183,
        expectedTitle: '二十潮全清',
      },
    ];

    for (const tc of cases) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: tc.priorAsh });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = tc.outcome;
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 700,
          outcome: tc.outcome,
          finalTide: tc.finalTide,
          kills: tc.kills,
          score: 3200,
        },
      ]);

      // t = 0ms: starts low (0 tide, 0 kills, +0 ash, previousAsh balance)
      s.renderOverlays();
      const v0 = scene.getRunSettlementViewState();
      expect(v0).not.toBeNull();
      expect(v0!.active).toBe(true);
      expect(v0!.roll.complete).toBe(false);
      expect(v0!.roll.tideReached).toBe(0);
      expect(v0!.roll.kills).toBe(0);
      expect(v0!.roll.ashEarned).toBe(0);
      expect(v0!.roll.ashBalance).toBe(tc.priorAsh);
      expect(s.overlayTitle.text).toBe(tc.expectedTitle);
      expect(s.overlayStats.text).toContain('抵达潮次：第 0 潮');
      expect(s.overlayStats.text).toContain('击杀灰者：0');
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${tc.priorAsh}）`);
      expect(s.settlementCtaLabel.visible).toBe(true);

      // Verify zero earcut / fillRoundedRect / strokeRoundedRect / circle / arc on Settlement overlay
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.fillCircleCalls).toBe(0);
      expect(s.overlayGfx.arcCalls).toBe(0);

      // Verify WCAG 1.4.11 >= 3.0:1 & text >= 4.5:1 on Settlement CTA button
      const ctaFill = s.overlayGfx.fillRects.find(
        (r) => r.x === 100 && r.y === 556 && r.w === 340 && r.h === 48 && r.color === 0xf59e0b,
      );
      const ctaBorder = s.overlayGfx.fillRects.find(
        (r) => r.x === 100 && r.y === 556 && r.w === 340 && r.h <= 2 && r.color === 0xfef3c7,
      );
      expect(ctaFill).toBeDefined();
      expect(ctaBorder).toBeDefined();
      expect(contrastRatioHex(ctaFill!.color, ctaFill!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(ctaBorder!.color, ctaBorder!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(cssHexToInt(s.settlementCtaLabel.style.color), 1, ctaFill!.color)).toBeGreaterThanOrEqual(4.5);

      // t = 450ms: mid-roll strictly between start and final values
      advanceMs(scene, 450, 50);
      const vMid = scene.getRunSettlementViewState()!;
      expect(vMid.roll.complete).toBe(false);
      expect(vMid.roll.tideReached).toBeGreaterThan(0);
      expect(vMid.roll.tideReached).toBeLessThan(tc.finalTide);
      expect(vMid.roll.kills).toBeGreaterThan(0);
      expect(vMid.roll.kills).toBeLessThan(tc.kills);
      expect(vMid.roll.ashEarned).toBeGreaterThan(0);
      expect(vMid.roll.ashEarned).toBeLessThan(tc.expectedEarned);
      expect(vMid.roll.ashBalance).toBeGreaterThan(tc.priorAsh);
      expect(vMid.roll.ashBalance).toBeLessThan(tc.priorAsh + tc.expectedEarned);
      expect(s.overlayStats.text).toContain(`抵达潮次：第 ${vMid.roll.tideReached} 潮`);
      expect(s.overlayStats.text).toContain(`击杀灰者：${vMid.roll.kills}`);
      expect(s.overlayStats.text).toContain(
        `灰烬收益：+${vMid.roll.ashEarned}（累计 ${vMid.roll.ashBalance}）`,
      );

      // t >= 900ms: exact final tide/kills/ashEarned/ashBalanceAfter
      advanceMs(scene, 450, 50);
      const expectedBal = tc.priorAsh + tc.expectedEarned;
      const vFinal = scene.getRunSettlementViewState()!;
      expect(vFinal.roll.complete).toBe(true);
      expect(vFinal.roll.tideReached).toBe(tc.finalTide);
      expect(vFinal.roll.kills).toBe(tc.kills);
      expect(vFinal.roll.ashEarned).toBe(tc.expectedEarned);
      expect(vFinal.roll.ashBalance).toBe(expectedBal);
      expect(s.overlayStats.text).toContain(`抵达潮次：第 ${tc.finalTide} 潮`);
      expect(s.overlayStats.text).toContain(`击杀灰者：${tc.kills}`);
      expect(s.overlayStats.text).toContain(
        `灰烬收益：+${tc.expectedEarned}（累计 ${expectedBal}）`,
      );

      // Post-roll steady frames must cause ZERO setText calls, ZERO overlayGfx redraws, AND ZERO stepSim / lastEvents reallocations (P2-2)
      const callsTitle = s.overlayTitle.setTextCalls;
      const callsStats = s.overlayStats.setTextCalls;
      const callsCta = s.settlementCtaLabel.setTextCalls;
      const callsHint = s.overlayHint.setTextCalls;
      const clearCallsBeforeSteady = s.overlayGfx.clearCalls;
      const fillRectCallsBeforeSteady = s.overlayGfx.totalFillRectCalls;
      const lastEventsRefBeforeSteady = s.sim.lastEvents;
      advanceMs(scene, 1000, 16.67);
      expect(s.overlayTitle.setTextCalls).toBe(callsTitle);
      expect(s.overlayStats.setTextCalls).toBe(callsStats);
      expect(s.settlementCtaLabel.setTextCalls).toBe(callsCta);
      expect(s.overlayHint.setTextCalls).toBe(callsHint);
      expect(s.overlayGfx.clearCalls).toBe(clearCallsBeforeSteady);
      expect(s.overlayGfx.totalFillRectCalls).toBe(fillRectCallsBeforeSteady);
      expect(s.sim.lastEvents).toBe(lastEventsRefBeforeSteady);

      s.events.emit('shutdown');
    }
  });

  it('3. Clicking Settlement CTA/canvas (including mid-roll) or pressing Enter/Space/H enters Armory directly instead of skipping Armory', () => {
    const enterActions: ReadonlyArray<{
      readonly label: string;
      readonly advanceBeforeMs: number;
      readonly trigger: (s: SceneTestAccess) => void;
    }> = [
      {
        label: 'click primary CTA mid-roll (450ms)',
        advanceBeforeMs: 450,
        trigger: (s) => leftClick(s, 270, 580),
      },
      {
        label: 'click canvas outside CTA after roll (900ms)',
        advanceBeforeMs: 900,
        trigger: (s) => leftClick(s, 270, 160),
      },
      {
        label: 'press Enter key after endCooldownMs (350ms)',
        advanceBeforeMs: 350,
        trigger: (s) => s.keysByCode.get(13)?.emit('down', {}, { repeat: false }),
      },
      {
        label: 'press Space key after endCooldownMs (350ms)',
        advanceBeforeMs: 350,
        trigger: (s) => s.keysByCode.get(32)?.emit('down', {}, { repeat: false }),
      },
      {
        label: 'press H key after endCooldownMs (350ms)',
        advanceBeforeMs: 350,
        trigger: (s) => s.keysByCode.get(72)?.emit('down', {}, { repeat: false }),
      },
    ];

    for (const action of enterActions) {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // Space during combat must NOT open Armory
      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen, `${action.label}: Space during combat`).toBe(false);

      // End run on defeat
      const simBeforeEnd = s.sim;
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 6, kills: 70, score: 1200 },
      ]);
      advanceMs(scene, action.advanceBeforeMs, 50);

      // Accessibility [M] pill click on Settlement must NOT enter Armory
      leftClick(s, 404, 933);
      expect(s.armoryOpen, `${action.label}: [M] pill stays on Settlement`).toBe(false);

      // OS key-repeat on Enter/Space must be ignored
      s.keysByCode.get(13)?.emit('down', {}, { repeat: true });
      s.keysByCode.get(32)?.emit('down', {}, { repeat: true });
      expect(s.armoryOpen, `${action.label}: ignores key repeat`).toBe(false);

      // Perform actual transition action
      action.trigger(s);
      expect(s.armoryOpen, `${action.label}: enters Armory`).toBe(true);
      expect(s.sim, `${action.label}: does NOT skip Armory by restarting immediately`).toBe(simBeforeEnd);
      expect(s.settlementRollMs, `${action.label}: snaps roll to completion`).toBe(SETTLEMENT_ROLL_DURATION_MS);

      // Render Armory frame: Settlement texts hidden, Armory launch button visible & earcut-free
      scene.update(1500, 16.67);
      expect(s.overlayTitle.visible).toBe(false);
      expect(s.overlayStats.visible).toBe(false);
      expect(s.settlementCtaLabel.visible).toBe(false);
      expect(s.overlayHint.visible).toBe(false);
      expect(s.armoryPillLabel.visible).toBe(false);
      expect(s.armoryLaunchLabel.visible).toBe(true);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);

      s.events.emit('shutdown');
    }
  });

  it('4. Armory primary launch button text is exact "出击" (WCAG >= 3.0:1) and clicking it or pressing Enter/Space launches a fresh run with new loadout', () => {
    const launchMethods: ReadonlyArray<{
      readonly label: string;
      readonly trigger: (s: SceneTestAccess) => void;
      readonly expectSuppressFire: boolean;
    }> = [
      {
        label: 'click "出击" button',
        trigger: (s) => leftClick(s, 270, 812),
        expectSuppressFire: true,
      },
      {
        label: 'press Enter key',
        trigger: (s) => s.keysByCode.get(13)?.emit('down', {}, { repeat: false }),
        expectSuppressFire: false,
      },
      {
        label: 'press Space key',
        trigger: (s) => s.keysByCode.get(32)?.emit('down', {}, { repeat: false }),
        expectSuppressFire: false,
      },
    ];

    for (const method of launchMethods) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 200 });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // End run -> wait past 300ms endCooldownMs -> enter Armory via Enter
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 5, kills: 60, score: 900 },
      ]);
      advanceMs(scene, 350, 50);
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(true);

      // Advance past 240ms Settlement->Armory entry input lock before clicking upgrades / launching
      advanceMs(scene, 250, 50);
      expect(s.armoryInputLockMs).toBe(0);

      s.renderOverlays();
      expect(s.armoryLaunchLabel.text).toBe('出击');
      expect(s.armoryLaunchLabel.visible).toBe(true);
      // P2-1: Context-accurate notice copy when entering Armory from Settlement
      expect(s.armoryNoticeLabel.text).toContain('[Enter / Space / H] 出击');

      // Verify WCAG 1.4.11 >= 3.0:1 & text >= 4.5:1 on Armory "出击" button
      const launchFill = s.overlayGfx.fillRects.find(
        (r) => r.x === 90 && r.y === 788 && r.w === 360 && r.h === 48 && r.color === 0xf59e0b,
      );
      const launchBorder = s.overlayGfx.fillRects.find(
        (r) => r.x === 90 && r.y === 788 && r.w === 360 && r.h <= 2 && r.color === 0xfef3c7,
      );
      expect(launchFill).toBeDefined();
      expect(launchBorder).toBeDefined();
      expect(contrastRatioHex(launchFill!.color, launchFill!.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(launchBorder!.color, launchBorder!.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(cssHexToInt(s.armoryLaunchLabel.style.color), 1, launchFill!.color)).toBeGreaterThanOrEqual(4.5);

      // Buy & equip ridgebreaker (key [2], cost 80) AND buy hull_reinforce Lv.1 (click slot 0 at x=120, y=640, cost 40)
      s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
      leftClick(s, 120, 640);
      expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);

      const simBeforeLaunch = s.sim;
      method.trigger(s);

      expect(s.armoryOpen, `${method.label}: closes Armory`).toBe(false);
      expect(s.sim, `${method.label}: creates fresh SimState`).not.toBe(simBeforeLaunch);
      expect(s.sim.phase, `${method.label}: launches into combat`).toBe('combat');
      expect(s.settlementRollMs, `${method.label}: resets settlementRollMs`).toBe(0);
      expect(s.sim.turret.spec.id, `${method.label}: applies equipped turret`).toBe('ridgebreaker');
      expect(s.sim.maxHp, `${method.label}: applies hull_reinforce +6 bonus`).toBe(
        TURRET_BY_ID.ridgebreaker.hull.maxHp + 6,
      );
      expect(s.suppressLeftFireUntilRelease).toBe(method.expectSuppressFire);

      s.events.emit('shutdown');
    }
  });

  it('5. Keeps [R] quick-restart in normal mode and immediate click-to-restart in ?stress=50 mode, and cleans up all key listeners on shutdown', () => {
    // 5a. Normal mode: [R] quick-restarts from Settlement without opening Armory
    const normalScene = new AshtideScene();
    normalScene.create();
    const ns = normalScene as unknown as SceneTestAccess;

    for (const outcome of ['defeat', 'victory'] as const) {
      const simBefore = ns.sim;
      ns.sim.phase = outcome;
      ns.consumeSimEvents([
        { type: 'run_end', tick: 500, outcome, finalTide: 10, kills: 90, score: 1500 },
      ]);
      advanceMs(normalScene, 450, 50);
      expect(ns.settlementRollMs).toBe(450);

      ns.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(ns.armoryOpen).toBe(false);
      expect(ns.sim).not.toBe(simBefore);
      expect(ns.sim.phase).toBe('combat');
      expect(ns.settlementRollMs).toBe(0);
    }

    ns.events.emit('shutdown');
    expect(ns.settlementRollMs).toBe(0);
    for (const key of ns.createdKeys) {
      expect(key.listenerCount('down')).toBe(0);
    }

    // 5b. Stress mode (?stress=50): bypasses Armory & restarts immediately on click or [R]
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    win.location.search = '?stress=50';

    const stressScene = new AshtideScene();
    stressScene.create();
    const ss = stressScene as unknown as SceneTestAccess;

    expect(ss.onboardingHintLabel.visible).toBe(false);
    expect(ss.armoryPillLabel.visible).toBe(false);

    const stressSimBefore = ss.sim;
    ss.sim.phase = 'defeat';
    ss.consumeSimEvents([
      { type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 1, kills: 50, score: 500 },
    ]);
    ss.endCooldownMs = 0;
    ss.renderOverlays();

    expect(ss.settlementCtaLabel.visible).toBe(false);
    expect(ss.overlayHint.text).toBe('点击画布或按 R 立即重开');

    // Enter/Space/H must NOT open Armory in stress mode
    ss.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    ss.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    ss.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(ss.armoryOpen).toBe(false);

    // Canvas click restarts stress mode immediately
    leftClick(ss, 270, 500);
    expect(ss.armoryOpen).toBe(false);
    expect(ss.sim).not.toBe(stressSimBefore);
    expect(ss.sim.phase).toBe('combat');
    expect(ss.sim.ashers.length).toBe(50);

    // [R] also restarts stress mode immediately
    const stressSimAfterClick = ss.sim;
    ss.sim.phase = 'victory';
    ss.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(ss.armoryOpen).toBe(false);
    expect(ss.sim).not.toBe(stressSimAfterClick);
    expect(ss.sim.phase).toBe('combat');

    ss.events.emit('shutdown');
  });

  it('6. [P1-1, P1-2, P2-1] Enforces 300ms post-death endCooldownMs on Space/Enter/click, 240ms Settlement->Armory entry lock against double-click/double-tap, and context-accurate Armory notice', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 200 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // P2-1 mid-combat check: [H] in combat opens immediately (armoryInputLockMs === 0) with [H] 返回 notice
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(0);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('[H] 返回');
    // Close back to combat
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);

    // Trigger defeat -> endCooldownMs = 300
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 5, kills: 60, score: 900 },
    ]);
    expect(s.endCooldownMs).toBe(300);

    // P1-2: Space, Enter, and canvas/CTA clicks during endCooldownMs > 0 (t=0ms and t=200ms) MUST stay on Settlement
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    leftClick(s, 270, 580);
    expect(s.armoryOpen).toBe(false);

    advanceMs(scene, 200, 50);
    expect(s.endCooldownMs).toBe(100);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    leftClick(s, 270, 580);
    expect(s.armoryOpen).toBe(false);

    // Advance past 300ms -> click CTA to enter Armory -> sets armoryInputLockMs = 240
    advanceMs(scene, 150, 50);
    expect(s.endCooldownMs).toBe(0);
    const simBeforeArmory = s.sim;
    leftClick(s, 270, 580);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(240);

    const ashOnEntry = scene.getMetaStore().getState().ash;
    const bonusLvOnEntry = scene.getMetaStore().getState().bonusLevels.hull_reinforce;

    // P1-1: Rapid double-click on lower canvas ("出击" at 270,812) and bonus slot (120,640),
    // plus rapid double-tap Space / Enter / Esc / H during 240ms lock MUST NOT spend Ash or skip Armory
    leftClick(s, 120, 640);
    leftClick(s, 270, 812);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeArmory);
    expect(scene.getMetaStore().getState().ash).toBe(ashOnEntry);
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(bonusLvOnEntry);

    // Advance 150ms (still 90ms locked): still blocked (including [H])
    advanceMs(scene, 150, 50);
    expect(s.armoryInputLockMs).toBe(90);
    leftClick(s, 270, 812);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeArmory);

    // Advance remaining 100ms (>= 240ms total): lock expires, bonus purchase & Space/click launch succeed cleanly
    advanceMs(scene, 100, 50);
    expect(s.armoryInputLockMs).toBe(0);
    leftClick(s, 120, 640);
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(bonusLvOnEntry + 1);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simBeforeArmory);
    expect(s.sim.phase).toBe('combat');

    // Also test rapid double-tap Space/Enter entry path itself
    const simRun2 = s.sim;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 900, outcome: 'victory', finalTide: 20, kills: 150, score: 3000 },
    ]);
    advanceMs(scene, 350, 50);
    // Double-tap Space rapidly: 1st opens Armory, 2nd is swallowed by 240ms lock
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(240);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simRun2);

    // After 250ms, Enter launches fresh run
    advanceMs(scene, 250, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simRun2);
    expect(s.sim.phase).toBe('combat');
    expect(s.armoryInputLockMs).toBe(0);

    // Also test rapid double-tap [H] from Settlement: blocked during endCooldownMs > 0, then OS repeat ignored, 1st opens Armory with 240ms lock, 2nd stays in Armory
    const simRun3 = s.sim;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 1200, outcome: 'defeat', finalTide: 4, kills: 40, score: 650 },
    ]);
    advanceMs(scene, 100, 50);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    advanceMs(scene, 250, 50);
    expect(s.endCooldownMs).toBe(0);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: true });
    expect(s.armoryOpen).toBe(false);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(240);
    expect(s.sim).toBe(simRun3);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simRun3);

    // Once 240ms lock expires, OS key-repeat [H] stays ignored while real [H] launches cleanly
    advanceMs(scene, 250, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: true });
    expect(s.armoryOpen).toBe(true);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simRun3);
    expect(s.sim.phase).toBe('combat');

    s.events.emit('shutdown');
  });

  it('7. [P2-3] Renders Tide-1 0-kill / 0-ash defeat cleanly through AshtideScene.renderOverlays() with prior Ash preserved and zero NaN', () => {
    for (const priorAsh of [75, 0] as const) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: priorAsh });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 60, outcome: 'defeat', finalTide: 1, kills: 0, score: 0 },
      ]);
      expect(scene.getMetaStore().getState().ash).toBe(priorAsh);

      // t = 0ms
      s.renderOverlays();
      expect(s.overlayTitle.text).toBe('防线失守');
      expect(s.overlayStats.text).toContain('抵达潮次：第 0 潮');
      expect(s.overlayStats.text).toContain('击杀灰者：0');
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${priorAsh}）`);
      expect(s.overlayStats.text).not.toMatch(/NaN|Infinity|undefined/);

      // t = 450ms (mid-roll)
      advanceMs(scene, 450, 50);
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${priorAsh}）`);
      expect(s.overlayStats.text).not.toMatch(/NaN|Infinity|undefined/);

      // t >= 900ms (complete)
      advanceMs(scene, 450, 50);
      const view = scene.getRunSettlementViewState()!;
      expect(view.roll.complete).toBe(true);
      expect(view.roll.tideReached).toBe(1);
      expect(view.roll.kills).toBe(0);
      expect(view.roll.ashEarned).toBe(0);
      expect(view.roll.ashBalance).toBe(priorAsh);
      expect(s.overlayStats.text).toContain('抵达潮次：第 1 潮');
      expect(s.overlayStats.text).toContain('击杀灰者：0');
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${priorAsh}）`);
      expect(s.overlayStats.text).not.toMatch(/NaN|Infinity|undefined/);

      // Post-roll steady frames skip redraw cleanly
      const clearsBefore = s.overlayGfx.clearCalls;
      advanceMs(scene, 500, 50);
      expect(s.overlayGfx.clearCalls).toBe(clearsBefore);

      s.events.emit('shutdown');
    }
  });

  it('8. [Round 2A Settlement] Renders breakdown, 新纪录 badge, milestone bar/teaser, plays rolling & chime audio, keeps 0 post-roll redraws, and quiets HUD redline/defeat contrast', () => {
    // 8a. New best tide + affordable turret unlock (ridgebreaker costs 80) + active redline/overheat HUD check
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 60 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    const tickSpy = vi.spyOn(s.soundEngine, 'playThrottleChange');
    const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');

    // Simulate active combat redline & 0 HP right as defeat occurs
    s.sim.hp = 0;
    s.sim.turret.heat = 82;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = true;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 600, outcome: 'defeat', finalTide: 8, kills: 100, score: 2100 },
    ]);

    // HUD on defeat must suppress redlineBadgeLabel, mute heatStatusLabel to 已停火, and use high-contrast #fecaca for hpLabel
    s.renderHud();
    expect(s.redlineBadgeLabel.visible).toBe(false);
    expect(s.heatStatusLabel.text).toContain('已停火');
    expect(s.heatStatusLabel.style.color).toBe('#94a3b8');
    expect(s.hpLabel.style.color).toBe('#fecaca');

    // Step across full 900ms roll: rolling tick audio plays periodically, completion chime plays once at >= 900ms
    advanceMs(scene, 450, 50);
    expect(tickSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(tickSpy).toHaveBeenCalledWith(1, 0);
    expect(chimeSpy).toHaveBeenCalledTimes(0);

    advanceMs(scene, 450, 50);
    expect(chimeSpy).toHaveBeenCalledTimes(1);

    const view = scene.getRunSettlementViewState()!;
    expect(view.ashBreakdownText).toBe('潮次 +32 · 击杀 +4');
    expect(view.newBestBadgeText).toBe('新纪录！');
    expect(view.hasAffordableUnlock).toBe(true);
    expect(view.unlockTeaserText).toContain('可解锁新炮「断脊」');

    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementBreakdownLabel.text).toBe('潮次 +32 · 击杀 +4');
    expect(s.settlementNewBestLabel.visible).toBe(true);
    expect(s.settlementNewBestLabel.text).toBe('新纪录！');
    expect(s.settlementMilestoneLabel.visible).toBe(true);
    expect(s.settlementMilestoneLabel.text).toContain('可解锁新炮「断脊」');
    expect(s.settlementMilestoneLabel.style.color).toBe('#f8fafc');

    // Verify new-best badge & milestone bar rects rendered on overlayGfx with zero earcut/strokePath
    expect(
      s.overlayGfx.fillRects.some(
        (r) =>
          r.x === SETTLEMENT_NEW_BEST_BADGE.x &&
          r.y === SETTLEMENT_NEW_BEST_BADGE.y &&
          r.w === SETTLEMENT_NEW_BEST_BADGE.w,
      ),
    ).toBe(true);
    expect(
      s.overlayGfx.fillRects.some(
        (r) =>
          r.x === SETTLEMENT_MILESTONE_BAR.x &&
          r.y === SETTLEMENT_MILESTONE_BAR.y &&
          r.w === SETTLEMENT_MILESTONE_BAR.w,
      ),
    ).toBe(true);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    expect(s.overlayGfx.strokeRectCalls).toBe(0);

    // Post-roll steady frames must emit ZERO extra audio, ZERO setText calls, and ZERO overlayGfx redraws
    const ticksAfterRoll = tickSpy.mock.calls.length;
    const clearsAfterRoll = s.overlayGfx.clearCalls;
    const fillRectsAfterRoll = s.overlayGfx.totalFillRectCalls;
    const breakdownSetCalls = s.settlementBreakdownLabel.setTextCalls;
    const newBestSetCalls = s.settlementNewBestLabel.setTextCalls;
    const milestoneSetCalls = s.settlementMilestoneLabel.setTextCalls;
    advanceMs(scene, 1000, 50);
    expect(tickSpy.mock.calls.length).toBe(ticksAfterRoll);
    expect(chimeSpy).toHaveBeenCalledTimes(1);
    expect(s.overlayGfx.clearCalls).toBe(clearsAfterRoll);
    expect(s.overlayGfx.totalFillRectCalls).toBe(fillRectsAfterRoll);
    expect(s.settlementBreakdownLabel.setTextCalls).toBe(breakdownSetCalls);
    expect(s.settlementNewBestLabel.setTextCalls).toBe(newBestSetCalls);
    expect(s.settlementMilestoneLabel.setTextCalls).toBe(milestoneSetCalls);
    s.events.emit('shutdown');

    // 8b. Non-best tide + building toward cheapest unlock ("距「...」还差 X 灰烬") + 0-ash run emits 0 roll audio
    const scene2 = new AshtideScene();
    scene2.getMetaStore().resetForTesting({
      ash: 10,
      stats: { runsCompleted: 3, victories: 0, bestTide: 10, totalKills: 200 },
    });
    scene2.create();
    const s2 = scene2 as unknown as SceneTestAccess;
    const tickSpy2 = vi.spyOn(s2.soundEngine, 'playThrottleChange');
    const chimeSpy2 = vi.spyOn(s2.soundEngine, 'playTideChime');

    s2.sim.phase = 'defeat';
    s2.consumeSimEvents([
      { type: 'run_end', tick: 120, outcome: 'defeat', finalTide: 1, kills: 0, score: 0 },
    ]);
    advanceMs(scene2, 950, 50);
    expect(tickSpy2).toHaveBeenCalledTimes(0);
    expect(chimeSpy2).toHaveBeenCalledTimes(0);
    expect(s2.settlementNewBestLabel.visible).toBe(false);
    expect(s2.settlementMilestoneLabel.visible).toBe(true);
    expect(s2.settlementMilestoneLabel.text).toMatch(/^距「.+」还差 \d+ 灰烬$/);
    s2.events.emit('shutdown');
  });

  it('9. [C5-2 + QA P2 Settlement Pill Guard] Hides bottom-left [H] Armory pill on ALL Settlement screens (Desktop & Touch, defeat & victory), preserves 300ms cooldown & stray-tap snap, and mid-roll CTA / canvas click / [H] enforces 240ms lock & stops rolling audio', () => {
    const touchTap = (s: SceneTestAccess, x: number, y: number): void => {
      s.input.emit('pointerdown', {
        id: 1,
        x,
        y,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 1,
        x,
        y,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };
    const hasArmoryPillRect = (
      gfx: { fillRects: Array<{ x: number; y: number; w: number; h: number; color: number }> },
    ): boolean =>
      gfx.fillRects.some((r) => r.x === 14 && r.y === 852 && r.w === 94);

    // 9a. Defeat Settlement (Desktop first -> then Touch): pill hidden & 0 ARMORY_PILL gold rect painted,
    // 300ms cooldown enforced, touch stray tap mid-roll snaps roll without bypassing Settlement, CTA opens with 240ms lock
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 100 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 6, kills: 75, score: 1400 },
    ]);
    expect(s.endCooldownMs).toBe(300);
    // Desktop defeat Settlement hides bottom-left [H] pill & paints 0 ARMORY_PILL rect on overlayGfx/hudGfx
    advanceMs(scene, 50, 50);
    expect(s.armoryPillLabel.visible).toBe(false);
    expect(hasArmoryPillRect(s.overlayGfx)).toBe(false);
    expect(hasArmoryPillRect(s.hudGfx)).toBe(false);

    // Tapping old ARMORY_PILL coords (60, 866) during endCooldownMs > 0 must NOT bypass Settlement
    touchTap(s, 60, 866);
    expect(s.armoryOpen).toBe(false);

    // Advance past 300ms cooldown (450ms total -> still mid-roll) in touch mode
    advanceMs(scene, 400, 50);
    expect(s.endCooldownMs).toBe(0);
    expect(s.settlementRollMs).toBe(450);
    expect(s.armoryPillLabel.visible).toBe(false);
    expect(hasArmoryPillRect(s.overlayGfx)).toBe(false);
    expect(hasArmoryPillRect(s.hudGfx)).toBe(false);

    // Touch tap outside SETTLEMENT_CTA_BTN mid-roll snaps roll to 900ms WITHOUT dismissing Settlement
    touchTap(s, 270, 180);
    expect(s.settlementRollMs).toBe(SETTLEMENT_ROLL_DURATION_MS);
    expect(s.armoryOpen).toBe(false);

    // Subsequent stray touch taps outside CTA (including old pill coords 60, 866) stay on Settlement
    touchTap(s, 60, 866);
    touchTap(s, 270, 180);
    expect(s.armoryOpen).toBe(false);

    // Tapping SETTLEMENT_CTA_BTN (270, 580) opens Armory with 240ms input lock
    touchTap(s, 270, 580);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(240);
    s.events.emit('shutdown');

    // 9b. Victory Settlement (Desktop & Touch): pill hidden & 0 ARMORY_PILL gold rect painted,
    // and tapping SETTLEMENT_CTA_BTN mid-roll enters Armory with 240ms lock AND stops rolling audio immediately
    const scene2 = new AshtideScene();
    scene2.create();
    const s2 = scene2 as unknown as SceneTestAccess;
    const rollTickSpy = vi.spyOn(s2.soundEngine, 'playThrottleChange');
    const rollChimeSpy = vi.spyOn(s2.soundEngine, 'playTideChime');
    s2.sim.phase = 'victory';
    s2.consumeSimEvents([
      { type: 'run_end', tick: 900, outcome: 'victory', finalTide: 20, kills: 180, score: 3800 },
    ]);
    advanceMs(scene2, 350, 50);
    expect(s2.endCooldownMs).toBe(0);
    expect(s2.armoryPillLabel.visible).toBe(false);
    expect(hasArmoryPillRect(s2.overlayGfx)).toBe(false);
    expect(hasArmoryPillRect(s2.hudGfx)).toBe(false);
    expect(rollTickSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(rollChimeSpy).toHaveBeenCalledTimes(0);

    // Touch tap directly on SETTLEMENT_CTA_BTN mid-roll opens Armory with 240ms lock & stops rolling audio immediately
    touchTap(s2, 270, 580);
    expect(s2.armoryOpen).toBe(true);
    expect(s2.armoryInputLockMs).toBe(240);
    expect(s2.settlementRollMs).toBe(SETTLEMENT_ROLL_DURATION_MS);

    const ticksOnArmoryEntry = rollTickSpy.mock.calls.length;
    const chimesOnArmoryEntry = rollChimeSpy.mock.calls.length;
    advanceMs(scene2, 700, 50);
    expect(rollTickSpy.mock.calls.length).toBe(ticksOnArmoryEntry);
    expect(rollChimeSpy.mock.calls.length).toBe(chimesOnArmoryEntry);
    s2.events.emit('shutdown');

    // 9c. Desktop victory Settlement mid-roll via canvas click: 0 ARMORY_PILL painted, 240ms lock & stops rolling audio
    const scene3 = new AshtideScene();
    scene3.create();
    const s3 = scene3 as unknown as SceneTestAccess;
    const rollTickSpy3 = vi.spyOn(s3.soundEngine, 'playThrottleChange');
    const rollChimeSpy3 = vi.spyOn(s3.soundEngine, 'playTideChime');
    s3.sim.phase = 'victory';
    s3.consumeSimEvents([
      { type: 'run_end', tick: 900, outcome: 'victory', finalTide: 20, kills: 180, score: 3800 },
    ]);
    advanceMs(scene3, 350, 50);
    expect(s3.armoryPillLabel.visible).toBe(false);
    expect(hasArmoryPillRect(s3.overlayGfx)).toBe(false);
    expect(rollTickSpy3.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(rollChimeSpy3).toHaveBeenCalledTimes(0);

    leftClick(s3, 270, 300);
    expect(s3.armoryOpen).toBe(true);
    expect(s3.armoryInputLockMs).toBe(240);
    expect(s3.settlementRollMs).toBe(SETTLEMENT_ROLL_DURATION_MS);
    const ticks3 = rollTickSpy3.mock.calls.length;
    const chimes3 = rollChimeSpy3.mock.calls.length;
    advanceMs(scene3, 700, 50);
    expect(rollTickSpy3.mock.calls.length).toBe(ticks3);
    expect(rollChimeSpy3.mock.calls.length).toBe(chimes3);
    s3.events.emit('shutdown');

    // 9d. Desktop defeat Settlement mid-roll via [H] shortcut: 0 ARMORY_PILL painted, 240ms lock & stops rolling audio
    const scene4 = new AshtideScene();
    scene4.create();
    const s4 = scene4 as unknown as SceneTestAccess;
    const rollTickSpy4 = vi.spyOn(s4.soundEngine, 'playThrottleChange');
    const rollChimeSpy4 = vi.spyOn(s4.soundEngine, 'playTideChime');
    s4.sim.phase = 'defeat';
    s4.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'defeat', finalTide: 8, kills: 90, score: 1900 },
    ]);
    advanceMs(scene4, 350, 50);
    expect(s4.armoryPillLabel.visible).toBe(false);
    expect(hasArmoryPillRect(s4.overlayGfx)).toBe(false);
    expect(rollTickSpy4.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(rollChimeSpy4).toHaveBeenCalledTimes(0);

    s4.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s4.armoryOpen).toBe(true);
    expect(s4.armoryInputLockMs).toBe(240);
    expect(s4.settlementRollMs).toBe(SETTLEMENT_ROLL_DURATION_MS);
    const ticks4 = rollTickSpy4.mock.calls.length;
    const chimes4 = rollChimeSpy4.mock.calls.length;
    advanceMs(scene4, 700, 50);
    expect(rollTickSpy4.mock.calls.length).toBe(ticks4);
    expect(rollChimeSpy4.mock.calls.length).toBe(chimes4);
    s4.events.emit('shutdown');
  });

  it('10. [C1-1 + R21 P2-1/P2-2] Surfaces QuotaExceededError save failure in Armory, decrements a11yToastMs while Armory is open, and makes 0 store.getState() calls on idle Armory frames', () => {
    const quotaStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const win = (globalThis as Record<string, unknown>).window as { localStorage: StorageLike };
    win.localStorage = quotaStorage;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // End run so settleRun triggers setItem -> QuotaExceededError -> lastSaveResult.ok === false
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 5, kills: 50, score: 900 },
    ]);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

    // Open Armory -> displays 保存失败 in #fca5a5 and save-error notice
    advanceMs(scene, 350, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    scene.update(600, 16.67);

    expect(s.armoryHeaderAsh.text).toContain('保存失败');
    expect(s.armoryHeaderAsh.style.color).toBe('#fca5a5');
    expect(s.armoryNoticeLabel.text).toContain('存档写入失败');
    expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');

    // D7 + P2-1: Trigger [M] mute toast while Armory is open -> positioned at y=894 (strictly below ARMORY_PANEL bottom 882 and above BOTTOM_BAR_TOP_Y 906) and fades/hides cleanly
    const armoryPanelRect = s.overlayGfx.fillRects.find(
      (r) => r.x === 18 && r.y === 78 && r.w === 504 && r.color === 0x11151d,
    );
    expect(armoryPanelRect).toBeDefined();
    expect(armoryPanelRect!.h).toBe(804);
    const armoryPanelBottom = armoryPanelRect!.y + armoryPanelRect!.h;
    expect(armoryPanelBottom).toBe(882);

    s.keysByCode.get(77)?.emit('down', {}, { repeat: false });
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(894);
    expect(s.a11yToastLabel.y).toBeGreaterThan(armoryPanelBottom);
    expect(s.a11yToastLabel.y).toBeLessThan(906);
    expect(s.a11yToastMs).toBeGreaterThan(0);

    advanceMs(scene, 600, 50);
    expect(s.a11yToastMs).toBeGreaterThan(0);
    expect(s.a11yToastMs).toBeLessThan(600);

    advanceMs(scene, 600, 50);
    expect(s.a11yToastMs).toBe(0);
    expect(s.a11yToastLabel.visible).toBe(false);

    // P2-2: 60 idle Armory frames emit ZERO store.getState(), ZERO getCatalogSnapshot(), ZERO overlayGfx clears, and ZERO hudGfx redraws
    scene.update(2000, 16.67);
    const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
    const getSnapshotSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
    const clearsBefore = s.overlayGfx.clearCalls;
    const hudClearsBefore = s.hudGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(2020 + f * 16.67, 16.67);
    }
    expect(getStateSpy).toHaveBeenCalledTimes(0);
    expect(getSnapshotSpy).toHaveBeenCalledTimes(0);
    expect(s.overlayGfx.clearCalls).toBe(clearsBefore);
    expect(s.hudGfx.clearCalls).toBe(hudClearsBefore);

    // Shutdown + recreate must NOT leak duplicate MetaStore listeners
    s.events.emit('shutdown');
    const revAfterShutdown = s.metaStoreRevision;
    scene.getMetaStore().resetForTesting({ ash: 100 });
    expect(s.metaStoreRevision).toBe(revAfterShutdown);

    scene.create();
    expect(s.metaStoreRevision).toBe(0);
    scene.getMetaStore().resetForTesting({ ash: 120 });
    expect(s.metaStoreRevision).toBe(1);

    s.events.emit('shutdown');
  });

  it('11. [D2 Non-Destructive Mid-Run Armory Exit] [Esc], [H], and 返回战斗 ALWAYS resume identical SimState even after mid-run turret/card/ash_salvage purchases, with 20px button gap and live ash_salvage', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 260,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Advance mid-run combat with active progress (Tide 3, 25 kills)
    advanceMs(scene, 100, 50);
    s.sim.tide = 3;
    s.sim.kills = 25;
    const activeSim = s.sim;
    const tickBeforeArmory = activeSim.tick;
    expect(tickBeforeArmory).toBeGreaterThan(0);

    // 1. Open Armory mid-combat -> shows 返回战斗 (x=30..170) & 放弃重开 (x=190..510) with 20px horizontal gap
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    scene.update(300, 16.67);
    expect(s.armoryResumeLabel.visible).toBe(true);
    expect(s.armoryLaunchLabel.text).toBe('放弃重开');

    const resumeRect = s.overlayGfx.fillRects.find(
      (r) => r.x === 30 && r.y === 788 && r.w === 140 && r.h === 48 && r.color === 0x1a202c,
    );
    const midRunLaunchRect = s.overlayGfx.fillRects.find(
      (r) => r.x === 190 && r.y === 788 && r.w === 320 && r.h === 48 && r.color === 0xf59e0b,
    );
    expect(resumeRect).toBeDefined();
    expect(midRunLaunchRect).toBeDefined();
    expect(midRunLaunchRect!.x - (resumeRect!.x + resumeRect!.w)).toBe(20);

    // Clicking inside the 20px gap (x=180, y=812) is a safe no-op (neither resumes nor arms restart)
    leftClick(s, 180, 812);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.sim).toBe(activeSim);

    // 2. Press [Esc] without changing loadout -> resumes the EXACT same SimState (zero run loss)
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).toBe(activeSim);
    expect(s.sim.tick).toBe(tickBeforeArmory);

    // 3. Reopen Armory, buy ash_salvage bonus (bonus slot 3: col=1, row=1 -> x=393, y=724) -> 返回战斗 stays visible, [H] resumes identical SimState
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    leftClick(s, 393, 724);
    expect(scene.getMetaStore().getState().bonusLevels.ash_salvage).toBe(1);
    scene.update(330, 16.67);
    expect(s.armoryResumeLabel.visible).toBe(true);
    expect(s.armoryNoticeLabel.text).toContain('本局结算');

    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).toBe(activeSim);

    // 4. Reopen Armory, switch turret to ridgebreaker AND buy a rule card (slot 0 -> x=147, y=464) -> 返回战斗 MUST STAY VISIBLE!
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false }); // select ridgebreaker
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    leftClick(s, 147, 464); // buy card slot 0
    scene.update(360, 16.67);
    expect(s.armoryResumeLabel.visible).toBe(true);

    // Press [Esc] AFTER loadout changed -> MUST STILL resume active run (NEVER wipe!)
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).toBe(activeSim);
    expect(s.sim.turret.spec.id).toBe('ashrain'); // active run untouched

    // 5. Reopen Armory with deferred loadout change -> displays explicit next-run notice copy, and clicking 返回战斗 resumes SAME SimState
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    scene.update(400, 16.67);
    expect(s.armoryResumeLabel.visible).toBe(true);
    expect(s.armoryNoticeLabel.text).toBe('新装备/改装将于下局生效 · [Esc] / [H] 返回战斗');

    leftClick(s, 100, 812); // center of ARMORY_RESUME_BTN (30..170)
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).toBe(activeSim);
    expect(s.suppressLeftFireUntilRelease).toBe(true);

    // 6. Verify ash_salvage Lv.1 bought mid-run applies LIVE when this resumed run finishes!
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 900, outcome: 'defeat', finalTide: 3, kills: 25, score: 600 },
    ]);
    const settled = scene.getRunSettlementViewState()?.settlement;
    expect(settled).not.toBeNull();
    expect(settled!.salvageLevel).toBe(1);
    expect(settled!.salvageMultiplier).toBeCloseTo(1.1, 4);

    s.events.emit('shutdown');
  });

  it('12. [Live 6-Turret Showcase] Preview button, pointer unlock auto-showcase, live lane drag aim + audio with 0 earcut, close back to Armory, and Enter/立即出击 launch', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 150 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');
    const fireSpy = vi.spyOn(s.soundEngine, 'playTurretFire');
    const hitSpy = vi.spyOn(s.soundEngine, 'playHit');

    // Open Armory mid-combat
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    scene.update(100, 16.67);
    expect(s.armoryPreviewBtnLabel.visible).toBe(true);

    // 1. Click "试射当前炮" (ARMORY_PREVIEW_BTN) -> opens 'preview' showcase for ashrain
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    scene.update(120, 16.67);
    const previewState = scene.getTurretShowcaseState();
    expect(previewState.open).toBe(true);
    expect(previewState.mode).toBe('preview');
    expect(previewState.turretDef?.id).toBe('ashrain');
    expect(s.showcaseBadgeLabel.visible).toBe(true);
    expect(s.showcaseBadgeLabel.text).toBe('实弹靶场预览');
    expect(s.showcaseTitleLabel.text).toContain('骤雨');
    expect(s.armoryLaunchLabel.visible).toBe(false); // Armory labels cleanly hidden behind modal

    const telemetryOpen = (
      (globalThis as Record<string, unknown>).window as {
        __ashtideTelemetry?: () => { meta: { showcaseOpen: boolean } };
      }
    ).__ashtideTelemetry?.();
    expect(telemetryOpen?.meta.showcaseOpen).toBe(true);

    // Press [Esc] closes Showcase back to Armory (NOT closing Armory!)
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    scene.update(140, 16.67);
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.showcaseBadgeLabel.visible).toBe(false);
    expect(s.armoryLaunchLabel.visible).toBe(true);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock

    // 2. Click locked ridgebreaker turret slot (col=1, row=0 -> x=390, y=208, cost=80)
    // Must unlock, play chime, start 420ms pulse, AND auto-open celebratory 'unlock' showcase!
    leftClick(s, 390, 208);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(scene.getMetaStore().getState().ash).toBe(70);
    expect(chimeSpy).toHaveBeenCalledTimes(1);
    expect(s.armoryUnlockPulseMs).toBeGreaterThan(0);

    const unlockState = scene.getTurretShowcaseState();
    expect(unlockState.open).toBe(true);
    expect(unlockState.mode).toBe('unlock');
    expect(unlockState.turretDef?.id).toBe('ridgebreaker');

    // Drag inside SHOWCASE_LANE_RECT -> updates aimAngle live & steps projectiles/audio with 0 earcut/strokePath
    const dragX = SHOWCASE_LANE_RECT.x + 80;
    const dragY = SHOWCASE_LANE_RECT.y + 110;
    s.input.emit('pointermove', {
      x: dragX,
      y: dragY,
      wasTouch: false,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    const aimAfterDrag = scene.getTurretShowcaseState().aimAngle;
    expect(aimAfterDrag).toBeLessThan(-Math.PI * 0.55);

    // Aim back onto the center dummy column after 180ms Unlock Showcase entry lock expires so heavy pierce slugs impact and emit hit audio cues
    advanceMs(scene, 200, 50);
    leftClick(
      s,
      SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w * 0.5,
      SHOWCASE_LANE_RECT.y + 130,
    );

    const showcaseStepSpy = vi.spyOn(s.turretShowcase, 'step');
    const showcaseStepIntoSpy = vi.spyOn(s.turretShowcase, 'stepInto');
    const showcaseGetRenderSpy = vi.spyOn(s.turretShowcase, 'getRenderState');
    const showcaseFillRenderSpy = vi.spyOn(s.turretShowcase, 'fillRenderState');

    advanceMs(scene, 750, 50);
    expect(showcaseStepSpy).toHaveBeenCalledTimes(0);
    expect(showcaseGetRenderSpy).toHaveBeenCalledTimes(0);
    expect(showcaseStepIntoSpy).toHaveBeenCalled();
    expect(showcaseFillRenderSpy).toHaveBeenCalled();
    expect(fireSpy).toHaveBeenCalled();
    expect(hitSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    // All hit audio cues reuse the exact same pre-allocated scratch object (0 per-hit allocs)
    const firstHitArg = hitSpy.mock.calls[0]![0];
    for (let i = 1; i < hitSpy.mock.calls.length; i += 1) {
      expect(hitSpy.mock.calls[i]![0]).toBe(firstHitArg);
    }
    showcaseStepSpy.mockRestore();
    showcaseStepIntoSpy.mockRestore();
    showcaseGetRenderSpy.mockRestore();
    showcaseFillRenderSpy.mockRestore();
    expect(s.showcaseBadgeLabel.text).toBe('新炮解锁 · 实弹试射');
    expect(s.showcaseTitleLabel.text).toBe('断脊 · 重轨炮');
    expect(s.showcaseDeliveryLabel.text).toBe('重穿击退');
    expect(s.showcaseStatLabels).toHaveLength(4);
    expect(s.showcaseStatLabels.every((p) => p.nameText.visible && p.valueText.visible)).toBe(true);
    expect(s.overlayGfx.fillTriangleCalls).toBeGreaterThan(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    expect(s.overlayGfx.strokeRectCalls).toBe(0);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillCircleCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);

    // 3. Click "返回军械库" (SHOWCASE_CLOSE_BTN) -> returns to Armory
    leftClick(
      s,
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    );
    scene.update(1000, 16.67);
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.showcaseTitleLabel.visible).toBe(false);
    expect(s.armoryLaunchLabel.visible).toBe(true);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock

    // 4. Reopen preview for ridgebreaker and launch via clicking "立即出击" (SHOWCASE_LAUNCH_BTN)
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    expect(scene.getTurretShowcaseState().open).toBe(true);
    const simBeforeLaunch = s.sim;
    leftClick(
      s,
      SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
      SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
    );
    expect(s.armoryOpen).toBe(false);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).not.toBe(simBeforeLaunch);
    expect(s.sim.phase).toBe('combat');
    expect(s.sim.turret.spec.id).toBe('ridgebreaker');
    expect(s.suppressLeftFireUntilRelease).toBe(true);

    // 5. Also verify pressing Enter directly inside Showcase Modal launches fresh run cleanly
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    expect(scene.getTurretShowcaseState().open).toBe(true);
    const simBeforeEnter = s.sim;
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).not.toBe(simBeforeEnter);
    expect(s.sim.turret.spec.id).toBe('ridgebreaker');

    s.events.emit('shutdown');
  });

  it('13. [CJK Wrap + P2-4 Card Exclusion + Banner Run-End Clear] Wraps CJK showcase/notice copy cleanly, surfaces 薄壳死斗 断脊 exclusion before & after unlock, and clears active Tide banner on run_end', () => {
    const measure12px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 12 : 6.8;
      }
      return w;
    };
    const fakeTextObj = {
      context: {
        measureText: (str: string) => ({ width: measure12px(str) }),
      },
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 40 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // A. CJK wordWrap callbacks on showcasePersonalityLabel (428px) and armoryNoticeLabel (472px)
    const personalityWrap = s.showcasePersonalityLabel.style.wordWrap;
    const noticeWrap = s.armoryNoticeLabel.style.wordWrap;
    expect(personalityWrap?.width).toBe(428);
    expect(typeof personalityWrap?.callback).toBe('function');
    expect(noticeWrap?.width).toBe(472);
    expect(typeof noticeWrap?.callback).toBe('function');

    // Headless textObj without canvas context.measureText must never throw
    expect(personalityWrap!.callback!('无上下文安全回退测试', {})).toBe('无上下文安全回退测试');
    expect(noticeWrap!.callback!('无上下文安全回退测试', {})).toBe('无上下文安全回退测试');

    // Consecutive opening brackets must stay glued to their following glyph (never stranded at line end)
    const bracketText = '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸甲乙丙丁「（测试）」尾';
    const wrappedBrackets = personalityWrap!.callback!(bracketText, fakeTextObj);
    expect(wrappedBrackets).toContain('\n');
    for (const line of wrappedBrackets.split('\n')) {
      expect(line).not.toMatch(/[（《【「]$/);
    }

    // All 6 turrets' spaceless CJK personality strings wrap into lines <= 428px
    for (const turret of TURRETS) {
      const wrapped = personalityWrap!.callback!(turret.personality, fakeTextObj);
      expect(wrapped, `${turret.id} wraps into multiple lines`).toContain('\n');
      for (const line of wrapped.split('\n')) {
        expect(measure12px(line), `${turret.id} line fits <= 428px`).toBeLessThanOrEqual(428);
      }
    }

    // Overlong CJK notice wraps within 472px
    const longNotice = '这是一段超过四百七十二像素宽度的无空格中文测试提示用来确认军械库提示栏不会横向溢出画布边界。';
    const wrappedNotice = noticeWrap!.callback!(longNotice, fakeTextObj);
    expect(wrappedNotice).toContain('\n');
    for (const line of wrappedNotice.split('\n')) {
      expect(measure12px(line)).toBeLessThanOrEqual(472);
    }

    // B. Active Tide banner is cleared immediately on run_end and never ghosts steady Settlement
    s.consumeSimEvents([{ type: 'tide_start', tick: 10, tide: 2, isBossTide: false }]);
    expect(s.bannerTimerMs).toBeGreaterThan(0);
    expect(s.bannerLabel.visible).toBe(true);

    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 2, kills: 20, score: 300 },
    ]);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.bannerLabel.visible).toBe(false);

    // Advance past 900ms roll: steady post-roll Settlement freezes hudGfx cleanly
    advanceMs(scene, 1000, 50);
    const hudClearsSteady = s.hudGfx.clearCalls;
    advanceMs(scene, 200, 50);
    expect(s.hudGfx.clearCalls).toBe(hudClearsSteady);

    // Defensive check: if bannerTimerMs > 0 on post-roll Settlement, hudGfx keeps updating until banner clears
    s.bannerTimerMs = 100;
    s.bannerLabel.visible = true;
    advanceMs(scene, 50, 50);
    expect(s.hudGfx.clearCalls).toBeGreaterThan(hudClearsSteady);
    advanceMs(scene, 100, 50);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.bannerLabel.visible).toBe(false);
    const hudClearsAfterBanner = s.hudGfx.clearCalls;
    advanceMs(scene, 200, 50);
    expect(s.hudGfx.clearCalls).toBe(hudClearsAfterBanner);

    // C. Settlement default Armory notice (48 Ash -> 4 affordable Lv.1 bonuses) & selected-turret notice fit comfortably on 1 line (<= 450px)
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    advanceMs(scene, 250, 50);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe('▼ 下方永久改装可解锁 4 项 · [Enter / Space / H] 出击');
    expect(s.armoryNoticeLabel.style.color).toBe('#fbbf24');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap!.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // Re-pressing [1] on already-selected ashrain shows tightened single-line notice
    s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('点「试射当前炮」试射');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap!.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // D. P2-4: 薄壳死斗 (tide-glass-bounty, card slot index 3) surfaces turret exclusions before & after unlock
    const glassExclNames: string[] = [];
    for (const tid of CARD_BY_ID['tide-glass-bounty']?.draftPolicy.excludedTurrets ?? []) {
      const name = TURRET_BY_ID[tid]?.name;
      if (name && !glassExclNames.includes(name)) {
        glassExclNames.push(name);
      }
    }
    const glassExclTag = `不适${glassExclNames.join('/')}`;
    expect(glassExclTag).toContain('不适断脊');

    const glassSlot = s.armoryCardSlots[3]!;
    expect(glassSlot.titleText.text).toBe('薄壳死斗');
    expect(glassSlot.subText.text).toContain('95灰');
    expect(glassSlot.subText.text).toContain(glassExclTag);

    // Click 薄壳死斗 with insufficient Ash -> notice includes （${glassExclTag}）, clean · separator, no trailing space before …, and fits 1 line
    leftClick(s, 393, 532);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('灰烬不足');
    expect(s.armoryNoticeLabel.text).toContain(`（${glassExclTag}） · `);
    expect(s.armoryNoticeLabel.text).not.toMatch(/\s…|[，、；：]…/);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);

    // Also verify all 4 unlockable cards' insufficient-ash notices fit 1 clean line with proper punctuation
    const cardCenters: ReadonlyArray<readonly [number, number]> = [
      [147, 464],
      [393, 464],
      [147, 532],
      [393, 532],
    ];
    for (const [cx, cy] of cardCenters) {
      leftClick(s, cx, cy);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain(' · ');
      expect(s.armoryNoticeLabel.text).not.toMatch(/\s…|[，、；：]…/);
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap!.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
    }

    // Grant 200 Ash, unlock & equip ridgebreaker via keyboard [2] (cost 80 -> 120 Ash left); OS repeat must not overwrite unlock notice
    scene.getMetaStore().resetForTesting({ ash: 200 });
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(s.armoryNoticeLabel.text).toContain('已解锁并装配 断脊');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    s.keysByCode.get(50)?.emit('down', {}, { repeat: true });
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('已解锁并装配 断脊');
    expect(glassSlot.subText.text).toContain(glassExclTag);

    // Verify all 6 turrets' selected/insufficient notices fit <= 450px (1 clean line)
    for (const keyCode of [49, 50, 51, 52, 53, 54]) {
      s.keysByCode.get(keyCode)?.emit('down', {}, { repeat: false });
      s.renderOverlays();
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap!.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
    }
    // Re-equip ridgebreaker and restore 120 Ash for 薄壳死斗 unlock check
    scene.getMetaStore().resetForTesting({
      ash: 120,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });

    // Unlock 薄壳死斗 while ridgebreaker is equipped (cost 95 -> 25 Ash left)
    leftClick(s, 393, 532);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('已解锁规则卡「薄壳死斗」');
    expect(s.armoryNoticeLabel.text).toContain(`（${glassExclTag}）`);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(glassSlot.subText.text).toBe('已入池（当前炮型不抽取）');
    expect(glassSlot.subText.style.color).toBe('#fbbf24');

    // Clicking already-unlocked 薄壳死斗 also keeps （${glassExclTag}） cleanly without dangling punctuation before …
    leftClick(s, 393, 532);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain(`「薄壳死斗」已入池（${glassExclTag}）`);
    expect(s.armoryNoticeLabel.text).not.toMatch(/\s…|[，、；：]…/);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);

    // Switching back to ashrain updates slot subText to 已入池 · ${glassExclTag} in green
    s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    expect(glassSlot.subText.text).toBe(`已入池 · ${glassExclTag}`);
    expect(glassSlot.subText.style.color).toBe('#4ade80');

    // formatCardExclusionTag deduplicates turret IDs cleanly
    expect(
      s.formatCardExclusionTag({
        def: { draftPolicy: { excludedTurrets: ['ridgebreaker', 'ridgebreaker', 'mawbore'] } },
      }),
    ).toBe('不适断脊/裂口');

    // Locked card with 3+ excluded turrets must stay <= 214px inside card tile (never append overflowing hint)
    const measure11px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 11 : 6.2;
      }
      return w;
    };
    const baseSnap = scene.getMetaStore().getCatalogSnapshot();
    const multiExclSnap = {
      ...baseSnap,
      cards: baseSnap.cards.map((c) =>
        c.id === 'tide-glass-bounty'
          ? {
              ...c,
              unlocked: false,
              def: {
                ...c.def,
                draftPolicy: {
                  ...c.def.draftPolicy,
                  excludedTurrets: ['ridgebreaker', 'mawbore', 'cinderlob'] as const,
                },
              },
            }
          : c,
      ),
    };
    scene.getMetaStore().resetForTesting({ ash: 40 });
    const snapSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot').mockReturnValueOnce(multiExclSnap);
    s.renderOverlays();
    expect(glassSlot.subText.text).toBe('95灰 · 不适断脊/裂口/余烬');
    expect(measure11px(glassSlot.subText.text)).toBeLessThanOrEqual(214);
    snapSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('16. Settlement overlay cache invalidates cleanly across non-Settlement overlay switches and re-syncs metaStoreRevision after non-visual store mutations', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 50 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      {
        type: 'run_end',
        tick: 900,
        outcome: 'defeat',
        finalTide: 7,
        kills: 85,
        score: 2100,
      },
    ]);

    // 1. Mid-roll frame renders Settlement overlay
    advanceMs(scene, 450, 50);
    s.renderOverlays();
    expect(s.overlayTitle.visible).toBe(true);
    expect(s.settlementCtaLabel.visible).toBe(true);

    // 2. Switch to another overlay (Armory) and return without calling closeArmory -> Fast Path 2 MUST NOT false-hit
    s.armoryOpen = true;
    s.renderOverlays();
    expect(s.overlayTitle.visible).toBe(false);
    expect(s.settlementCtaLabel.visible).toBe(false);

    const clearsBeforeReturn = s.overlayGfx.clearCalls;
    s.armoryOpen = false;
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(clearsBeforeReturn + 1);
    expect(s.overlayTitle.visible).toBe(true);
    expect(s.settlementCtaLabel.visible).toBe(true);

    // 3. Complete roll, then trigger a non-visual store mutation (completeOnboarding) that bumps metaStoreRevision without changing endKey
    advanceMs(scene, 500, 50);
    s.renderOverlays();
    const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
    scene.getMetaStore().completeOnboarding();
    getStateSpy.mockClear();

    // First frame after revision bump checks endKey, sees no visual diff, and re-syncs cache (at most 1 getState call, 0 redraws)
    const clearsBeforeMutation = s.overlayGfx.clearCalls;
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(clearsBeforeMutation);
    expect(getStateSpy.mock.calls.length).toBeLessThanOrEqual(1);

    // Subsequent 60Hz steady frames must hit Fast Path 1 with ZERO store.getState() calls and ZERO redraws
    getStateSpy.mockClear();
    for (let i = 0; i < 10; i += 1) {
      s.renderOverlays();
    }
    expect(getStateSpy).not.toHaveBeenCalled();
    expect(s.overlayGfx.clearCalls).toBe(clearsBeforeMutation);

    getStateSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('17. [D2 Active Mid-Run 2-Tap Guard, Showcase Key Guard & Pointer Entry Lock] Protects mid-run progress across Armory & Showcase while keeping opening/Settlement 1-tap instant', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 200,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // A. Opening screen (Tide 1, 0 kills): pointer click on ARMORY_PILL sets 180ms entry lock; after lock expires, 1-tap launch stays instant
    const simOpening = s.sim;
    expect(s.sim.tide).toBe(1);
    expect(s.sim.kills).toBe(0);
    leftClick(s, 60, 866); // ARMORY_PILL
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);

    // Stray double-click during 180ms pointer lock must NOT arm or launch
    leftClick(s, 350, 812);
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simOpening);

    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.renderOverlays();
    expect(s.armoryLaunchLabel.text).toBe('出击');
    // 1-tap launch at opening screen (tide=1, kills=0) launches immediately
    leftClick(s, 350, 812);
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simOpening);

    // B. Active mid-run battle (Tide 4, 42 kills): Armory & Showcase enforce 2-tap confirm & guard [H] / [Space]
    s.sim.tide = 4;
    s.sim.kills = 42;
    const midRunSim = s.sim;

    // Keyboard [H] stays instant (armoryInputLockMs === 0)
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(0);
    scene.update(500, 16.67);
    expect(s.armoryLaunchLabel.text).toBe('放弃重开');

    // [Space] in Armory during active mid-run must NEVER arm or wipe the run
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.sim).toBe(midRunSim);

    // 1st click on ARMORY_MIDRUN_LAUNCH_BTN arms confirmation + 180ms input lock without wiping
    leftClick(s, 350, 812);
    expect(s.armoryInputLockMs).toBe(180);
    scene.update(520, 16.67);
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(midRunSim);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.armoryLaunchLabel.text).toBe('确认重开');
    expect(s.armoryNoticeLabel.text).toBe('再点一次确认结束本局并重开（当前进度不结算）');
    expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');

    // After 180ms arming lock expires, pressing another Armory button (turret slot [2]) disarms confirmation cleanly
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
    scene.update(540, 16.67);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.armoryLaunchLabel.text).toBe('放弃重开');
    expect(s.sim).toBe(midRunSim);

    // Open Showcase modal during active mid-run
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    scene.update(560, 16.67);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.showcaseLaunchLabel.text).toBe('放弃重开');

    // Pressing [H] inside Showcase closes Showcase back to Armory (NEVER wipes active run!)
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).toBe(midRunSim);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock

    // Reopen Showcase: [Space] must NOT wipe run; unarmed launch button is amber 0xf59e0b; 1st click arms crimson 0xf87171 + 0xfecaca trim
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    scene.update(580, 16.67);
    const unarmedLaunchRects = s.overlayGfx.fillRects.filter(
      (r) =>
        r.x === SHOWCASE_LAUNCH_BTN.x &&
        r.y === SHOWCASE_LAUNCH_BTN.y &&
        r.w === SHOWCASE_LAUNCH_BTN.w &&
        r.h === SHOWCASE_LAUNCH_BTN.h,
    );
    expect(unarmedLaunchRects.length).toBeGreaterThan(0);
    expect(unarmedLaunchRects[unarmedLaunchRects.length - 1]!.color).toBe(0xf59e0b);
    expect(unarmedLaunchRects.some((r) => r.color === 0xf87171)).toBe(false);

    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.sim).toBe(midRunSim);
    expect(s.armoryMidRunRestartArmed).toBe(false);

    leftClick(
      s,
      SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
      SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
    );
    scene.update(600, 16.67);
    expect(s.sim).toBe(midRunSim);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.showcaseLaunchLabel.text).toBe('确认重开');
    expect(s.showcaseHintLabel.text).toBe('再点一次确认结束本局并重开（当前进度不结算）');
    expect(s.showcaseHintLabel.style.color).toBe('#fca5a5');

    const armedLaunchFill = s.overlayGfx.fillRects
      .filter(
        (r) =>
          r.x === SHOWCASE_LAUNCH_BTN.x &&
          r.y === SHOWCASE_LAUNCH_BTN.y &&
          r.w === SHOWCASE_LAUNCH_BTN.w &&
          r.h === SHOWCASE_LAUNCH_BTN.h,
      )
      .at(-1);
    const armedLaunchTrim = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SHOWCASE_LAUNCH_BTN.x &&
        r.y === SHOWCASE_LAUNCH_BTN.y &&
        r.w === SHOWCASE_LAUNCH_BTN.w &&
        r.h === 2 &&
        r.color === 0xfecaca,
    );
    expect(armedLaunchFill).toBeDefined();
    expect(armedLaunchFill!.color).toBe(0xf87171);
    expect(armedLaunchFill!.alpha).toBeCloseTo(0.98, 2);
    expect(armedLaunchTrim).toBeDefined();
    expect(contrastRatioHex(armedLaunchFill!.color, armedLaunchFill!.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(armedLaunchTrim!.color, armedLaunchTrim!.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatioHex(cssHexToInt(s.showcaseLaunchLabel.style.color), 1, armedLaunchFill!.color),
    ).toBeGreaterThanOrEqual(4.5);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);

    // Closing Showcase after 180ms arm lock clears armed state so returning to Armory does NOT stay armed
    advanceMs(scene, 200, 50);
    leftClick(
      s,
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    );
    scene.update(620, 16.67);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.armoryLaunchLabel.text).toBe('放弃重开');
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock before clicking overlapping Launch button

    // 2-tap confirmation on Armory launch button (1st click arms + 180ms lock blocks rapid double-tap; 2nd click after lock confirms) launches fresh run with ridgebreaker
    leftClick(s, 350, 812);
    expect(s.sim).toBe(midRunSim);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);
    leftClick(s, 350, 812); // blocked by 180ms arm lock
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(midRunSim);
    advanceMs(scene, 200, 50);
    leftClick(s, 350, 812);
    expect(s.armoryOpen).toBe(false);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.sim).not.toBe(midRunSim);
    expect(s.sim.turret.spec.id).toBe('ridgebreaker');
    expect(s.suppressLeftFireUntilRelease).toBe(true);

    // C. Verify 2nd click inside Showcase also launches cleanly once armed & lock expires
    s.sim.tide = 2;
    s.sim.kills = 10;
    const midRunSim2 = s.sim;
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    leftClick(
      s,
      SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
      SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
    );
    expect(s.sim).toBe(midRunSim2);
    expect(s.armoryInputLockMs).toBe(180);
    advanceMs(scene, 200, 50);
    leftClick(
      s,
      SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
      SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
    );
    expect(s.armoryOpen).toBe(false);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).not.toBe(midRunSim2);
    expect(s.suppressLeftFireUntilRelease).toBe(true);

    // D. Verify [Enter] during active mid-run requires 2-tap confirmation + 180ms lock, while Settlement Showcase ignores [Space] and launches on [Enter] in 1 tap
    s.sim.tide = 2;
    s.sim.kills = 5;
    const midRunSim3 = s.sim;
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);
    expect(s.sim).toBe(midRunSim3);
    advanceMs(scene, 200, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(midRunSim3);

    // Settlement Showcase: [Space] is safely ignored, [H] returns to Armory, and [Enter] launches immediately in 1 tap
    const simBeforeDefeat = s.sim;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 600, outcome: 'defeat', finalTide: 3, kills: 20, score: 500 },
    ]);
    advanceMs(scene, 350, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    advanceMs(scene, 250, 50);
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    scene.update(900, 16.67);
    expect(s.showcaseLaunchLabel.text).toBe('立即出击');
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false }); // [H] closes Showcase back to Armory
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).toBe(simBeforeDefeat);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock

    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false }); // [Space] is ignored inside Showcase
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.sim).toBe(simBeforeDefeat);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // [Enter] from Settlement Showcase launches in 1 tap
    expect(s.armoryOpen).toBe(false);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).not.toBe(simBeforeDefeat);

    s.events.emit('shutdown');
  });

  it('18. [D6 Save-Write Failure Visibility] Surfaces QuotaExceededError warning on Settlement (zero-alloc steady state) AND never masks write failures after Armory purchases', () => {
    const measure12px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 12 : 6.8;
      }
      return w;
    };
    const fakeTextObj = {
      context: {
        measureText: (str: string) => ({ width: measure12px(str) }),
      },
    };
    const expectSingleLineSaveErrorNotice = (sc: SceneTestAccess, label: string): void => {
      const txt = sc.armoryNoticeLabel.text;
      const noticeWrap = sc.armoryNoticeLabel.style.wordWrap;
      expect(txt, `${label}: includes save-fail suffix`).toContain('· ⚠ 未能写入存档');
      expect(sc.armoryNoticeLabel.style.color, `${label}: red-300 warning color`).toBe('#fca5a5');
      expect(txt, `${label}: no dangling punctuation or double ellipsis`).not.toMatch(/[\s，、；：·（《【「…]…/);
      expect(measure12px(txt), `${label}: fits <= 450px single line`).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(txt, fakeTextObj), `${label}: zero line wrap`).not.toContain('\n');
    };

    let failWrites = false;
    const backing = new Map<string, string>();
    const flakyStorage: StorageLike = {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        if (failWrites) {
          throw new Error('QuotaExceededError');
        }
        backing.set(k, v);
      },
      removeItem: (k) => {
        backing.delete(k);
      },
    };
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.localStorage = flakyStorage;

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 300 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Flip storage into failing mode right before run_end
    failWrites = true;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'defeat', finalTide: 6, kills: 80, score: 1500 },
    ]);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);

    // Settlement must surface clear high-contrast #fca5a5 warning on settlementBreakdownLabel
    advanceMs(scene, 950, 50);
    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementBreakdownLabel.text).toBe('⚠ 存档写入失败：本局灰烬仅留当前会话');
    expect(s.settlementBreakdownLabel.style.color).toBe('#fca5a5');
    expect(contrastRatioHex(cssHexToInt('#fca5a5'), 1, 0x161922)).toBeGreaterThanOrEqual(4.5);

    // Steady-state Settlement frames with saveFailed=true must remain 100% zero-alloc (0 getState, 0 getLastSaveResult, 0 redraws)
    const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
    const getSaveResSpy = vi.spyOn(scene.getMetaStore(), 'getLastSaveResult');
    const clearsSteady = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(1500 + f * 16.67, 16.67);
    }
    expect(getStateSpy).toHaveBeenCalledTimes(0);
    expect(getSaveResSpy).toHaveBeenCalledTimes(0);
    expect(s.overlayGfx.clearCalls).toBe(clearsSteady);
    getStateSpy.mockRestore();
    getSaveResSpy.mockRestore();

    // Enter Armory -> wait past 240ms lock -> perform turret, card, insufficient-ash card, AND bonus actions while writes fail
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    advanceMs(scene, 250, 50);

    // 1) Turret unlock via keyboard [2]
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    expectSingleLineSaveErrorNotice(s, 'turret unlock');

    // 2) Card unlock via click (slot 0 -> x=147, y=464 & slot 1 静默自修 -> x=393, y=464), then re-click already-unlocked slot 1 (372px > 338.8px, no '·' -> genuinely exercises '…' truncation branch)
    leftClick(s, 147, 464);
    s.renderOverlays();
    expectSingleLineSaveErrorNotice(s, 'card unlock slot 0');

    leftClick(s, 393, 464);
    s.renderOverlays();
    expectSingleLineSaveErrorNotice(s, 'card unlock slot 1');

    leftClick(s, 393, 464);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('「静默自修」已入池');
    expect(s.armoryNoticeLabel.text).toContain('… · ⚠ 未能写入存档');
    expect(s.armoryNoticeLabel.text).not.toContain('状态下');
    expectSingleLineSaveErrorNotice(s, 'already-unlocked card slot 1 truncation');

    // 3) Bonus upgrade via click (slot 0 -> x=120, y=640)
    leftClick(s, 120, 640);
    s.renderOverlays();
    expectSingleLineSaveErrorNotice(s, 'bonus upgrade');

    // 4) Already-selected turret keeps single-line save failure visible in #fca5a5
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    expectSingleLineSaveErrorNotice(s, 'already-selected turret');

    // 5) Insufficient-ash card click & locked turret sweep (exercises '·' secondary-segment drop cleanly)
    scene.getMetaStore().resetForTesting({
      ash: 20,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
    leftClick(s, 393, 532); // 薄壳死斗 (95 ash, excludedTurrets: ['ridgebreaker'])
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('灰烬不足');
    expectSingleLineSaveErrorNotice(s, 'insufficient-ash card');

    // Sweep all locked turrets [3..6] (including cinderlob 余烬) -> keeps Ash cost, zero double ellipsis, fits <= 450px
    for (const keyCode of [51, 52, 53, 54]) {
      s.keysByCode.get(keyCode)?.emit('down', {}, { repeat: false });
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toMatch(/^灰烬不足（需 \d+）：解锁 /);
      expectSingleLineSaveErrorNotice(s, `insufficient-ash turret key ${keyCode}`);
    }

    // 6) Mid-run turret switch under failing storage also fits <= 450px on 1 line
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // launch fresh combat run
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false }); // open Armory mid-run
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false }); // switch ashrain -> ridgebreaker mid-run
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('已装配 断脊');
    expectSingleLineSaveErrorNotice(s, 'mid-run turret switch');

    // 7) Once storage recovers and a save succeeds, Armory warning clears AND next run Settlement restores normal breakdown text + #cbd5e1 color
    failWrites = false;
    s.keysByCode.get(49)?.emit('down', {}, { repeat: false }); // switch back to ashrain -> saves ok
    s.renderOverlays();
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.armoryNoticeLabel.text).not.toContain('未能写入存档');
    expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');

    // Resume combat and complete run -> Settlement restores normal breakdown text & #cbd5e1 color
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 800, outcome: 'defeat', finalTide: 5, kills: 50, score: 900 },
    ]);
    advanceMs(scene, 950, 50);
    expect(scene.getMetaStore().getLastSaveResult().ok).toBe(true);
    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementBreakdownLabel.text).toMatch(/^潮次 \+\d+ · 击杀 \+\d+/);
    expect(s.settlementBreakdownLabel.style.color).toBe('#cbd5e1');

    s.events.emit('shutdown');

    // 8) Startup storage failure at metaStoreRevision === 0 (before any notify()): queries getLastSaveResult() once, surfaces immediately on Armory & Settlement, stays 0-call cached on steady frames
    const blockedStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {},
    };
    win.localStorage = blockedStorage;
    const startupScene = new AshtideScene();
    startupScene.create();
    const ss = startupScene as unknown as SceneTestAccess;
    expect(ss.metaStoreRevision).toBe(0);

    const startupSaveSpy = vi.spyOn(startupScene.getMetaStore(), 'getLastSaveResult');
    // Open Armory at metaStoreRevision === 0 -> queries getLastSaveResult() strictly ONCE and immediately surfaces save failure
    ss.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    startupScene.update(100, 16.67);
    expect(ss.metaStoreRevision).toBe(0);
    expect(ss.armoryHeaderAsh.text).toContain('保存失败');
    expect(ss.armoryNoticeLabel.text).toContain('存档写入失败');
    expect(ss.armoryNoticeLabel.style.color).toBe('#fca5a5');
    expect(startupSaveSpy).toHaveBeenCalledTimes(1);

    // 60 steady idle Armory frames at metaStoreRevision === 0 emit 0 additional getLastSaveResult() calls and 0 redraws
    const startupArmoryClears = ss.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      startupScene.update(120 + f * 16.67, 16.67);
    }
    expect(startupSaveSpy).toHaveBeenCalledTimes(1);
    expect(ss.overlayGfx.clearCalls).toBe(startupArmoryClears);

    // Close Armory and enter Settlement directly at metaStoreRevision === 0 -> single rev-0 query serves BOTH Armory and Settlement (still 1 total)
    ss.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    ss.sim.phase = 'defeat';
    advanceMs(startupScene, 950, 50);
    expect(ss.metaStoreRevision).toBe(0);
    expect(ss.settlementBreakdownLabel.visible).toBe(true);
    expect(ss.settlementBreakdownLabel.text).toBe('⚠ 存档写入失败：本局灰烬仅留当前会话');
    expect(ss.settlementBreakdownLabel.style.color).toBe('#fca5a5');
    expect(startupSaveSpy).toHaveBeenCalledTimes(1);

    startupSaveSpy.mockClear();
    const startupSettleClears = ss.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      startupScene.update(1500 + f * 16.67, 16.67);
    }
    expect(startupSaveSpy).toHaveBeenCalledTimes(0);
    expect(ss.overlayGfx.clearCalls).toBe(startupSettleClears);
    startupSaveSpy.mockRestore();
    ss.events.emit('shutdown');

    // 9) Dev jump mode (?tide=5) remains isolated and never displays save-failure warning on Settlement
    win.localStorage = flakyStorage;
    failWrites = true;
    win.location.search = '?tide=5';
    const devScene = new AshtideScene();
    devScene.create();
    const ds = devScene as unknown as SceneTestAccess;
    ds.sim.phase = 'defeat';
    ds.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 5, kills: 10, score: 200 },
    ]);
    advanceMs(devScene, 950, 50);
    expect(ds.settlementBreakdownLabel.visible).toBe(false);
    ds.events.emit('shutdown');
  });

  it('19. [D8a Unlock Pulse Pause During Showcase] Freezes armoryUnlockPulseMs while Unlock Showcase is open so the 420ms golden pulse plays on return to Armory', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 150 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Open Armory and unlock ridgebreaker via pointer click (auto-opens Unlock Showcase)
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    leftClick(s, 390, 208);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryUnlockPulseMs).toBe(420);
    expect(s.armoryUnlockPulseRect).not.toBeNull();

    // Spend 750ms (> 420ms) inside Unlock Showcase: pulse timer & rect MUST stay frozen!
    advanceMs(scene, 750, 50);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryUnlockPulseMs).toBe(420);
    expect(s.armoryUnlockPulseRect).not.toBeNull();

    // Close Showcase back to Armory -> golden unlock pulse starts playing cleanly
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryUnlockPulseMs).toBe(420);

    // Advance 200ms in Armory -> mid-pulse (220ms left), overlayGfx actively redraws each pulse frame with 0 earcut
    const clearsBeforePulse = s.overlayGfx.clearCalls;
    advanceMs(scene, 200, 50);
    expect(s.armoryUnlockPulseMs).toBe(220);
    expect(s.armoryUnlockPulseRect).not.toBeNull();
    expect(s.overlayGfx.clearCalls).toBeGreaterThan(clearsBeforePulse + 2);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);

    // Advance remaining 250ms -> pulse finishes cleanly, clears pulse rect, and settles to 0 redraws on idle frames
    advanceMs(scene, 250, 50);
    expect(s.armoryUnlockPulseMs).toBe(0);
    expect(s.armoryUnlockPulseRect).toBeNull();
    scene.update(2000, 16.67);
    const clearsAfterPulseDone = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(2020 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(clearsAfterPulseDone);

    s.events.emit('shutdown');
  });

  it('20. [Settlement 1-Tap Quick Restart + Defect #1 Visual Hierarchy] Primary amber follows hasAffordableUnlock (Run-1 amber Quick Restart + slate Armory CTA; affordable amber Armory CTA + slate Quick Restart; WCAG >= 3.0:1 / >= 4.5:1, 0 earcut, 0 post-roll redraws), enforces endCooldownMs, restarts cleanly on desktop click, and hides in stress/dev-jump modes', () => {
    // 20a. Unaffordable defeat (+17 Ash -> 17 < 20 cheapest -> affordableCount === 0): amber Quick Restart primary + calm slate Armory CTA + extended 430px card + overlayHint y=688
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 0,
      stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 10 },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      // tide 4 defeat: tideAsh = 3*4 + 4 = 16; kills 25 -> killAsh = 1; total = 17 -> bal = 17 (< 20 cheapest)
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
    ]);
    expect(scene.getMetaStore().getState().ash).toBe(17);
    expect(s.endCooldownMs).toBe(300);

    // Geometry & visual check on Run 1 defeat (hasAffordableUnlock === false)
    s.renderOverlays();
    const viewRun1 = scene.getRunSettlementViewState()!;
    expect(viewRun1.hasAffordableUnlock).toBe(false);
    expect(viewRun1.quickRestartCtaLabel).toBe('[R] 再来一局');

    const cardRect = s.overlayGfx.fillRects.find(
      (r) => r.x === 46 && r.y === 288 && r.w === 448 && r.color === 0x161922,
    );
    expect(cardRect).toBeDefined();
    expect(cardRect!.h).toBe(430); // y = 288..718, clearing BOTTOM_BAR_TOP_Y=906 by 188px
    expect(906 - (cardRect!.y + cardRect!.h)).toBe(188);

    // Geometry stays 100% unchanged
    expect(SETTLEMENT_QUICK_RESTART_BTN).toEqual({ x: 100, y: 614, w: 340, h: 44 });
    expect(SETTLEMENT_QUICK_RESTART_BTN.y - (556 + 48)).toBe(10); // exact 10px gap below SETTLEMENT_CTA_BTN
    expect(s.overlayHint.y).toBe(688);
    expect(s.overlayHint.y - (SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h)).toBe(30);
    expect(cardRect!.y + cardRect!.h - s.overlayHint.y).toBe(30);

    // hasAffordableUnlock === false: Quick Restart is PRIMARY solid amber (0xf59e0b + 2px 0xfef3c7 trim + #0b0e14 text)
    const restartAmberFill = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === SETTLEMENT_QUICK_RESTART_BTN.h &&
        r.color === 0xf59e0b,
    );
    const restartAmberBorder = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === 2 &&
        r.color === 0xfef3c7,
    );
    expect(restartAmberFill).toBeDefined();
    expect(restartAmberBorder).toBeDefined();
    expect(s.settlementQuickRestartLabel.visible).toBe(true);
    expect(s.settlementQuickRestartLabel.text).toBe('[R] 再来一局');
    expect(s.settlementQuickRestartLabel.style.color).toBe('#0b0e14');
    expect(contrastRatioHex(restartAmberFill!.color, restartAmberFill!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(restartAmberBorder!.color, restartAmberBorder!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatioHex(cssHexToInt(s.settlementQuickRestartLabel.style.color), 1, restartAmberFill!.color),
    ).toBeGreaterThanOrEqual(4.5);

    // hasAffordableUnlock === false: Armory CTA is SECONDARY calm slate (0x1a202c + 2px 0x94a3b8 trim + #f1f5f9 text)
    const ctaSlateFill = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === SETTLEMENT_CTA_BTN.h &&
        r.color === 0x1a202c,
    );
    const ctaSlateBorder = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === 2 &&
        r.color === 0x94a3b8,
    );
    expect(ctaSlateFill).toBeDefined();
    expect(ctaSlateBorder).toBeDefined();
    expect(s.settlementCtaLabel.visible).toBe(true);
    expect(s.settlementCtaLabel.style.color).toBe('#f1f5f9');
    expect(contrastRatioHex(ctaSlateBorder!.color, ctaSlateBorder!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(ctaSlateBorder!.color, ctaSlateBorder!.alpha, ctaSlateFill!.color)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatioHex(cssHexToInt(s.settlementCtaLabel.style.color), 1, ctaSlateFill!.color),
    ).toBeGreaterThanOrEqual(4.5);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    expect(s.overlayGfx.fillCircleCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);

    // Desktop click inside SETTLEMENT_QUICK_RESTART_BTN during endCooldownMs > 0 MUST NOT restart
    const simBeforeCooldownClick = s.sim;
    leftClick(s, 270, 636);
    expect(s.sim).toBe(simBeforeCooldownClick);
    expect(s.sim.phase).toBe('defeat');
    expect(s.armoryOpen).toBe(false);

    // Complete 900ms roll -> steady state emits ZERO redraws & ZERO setTextCalls
    advanceMs(scene, 950, 50);
    expect(s.endCooldownMs).toBe(0);
    const steadyClears = s.overlayGfx.clearCalls;
    const steadyFillRects = s.overlayGfx.totalFillRectCalls;
    const steadyQuickCalls = s.settlementQuickRestartLabel.setTextCalls;
    advanceMs(scene, 600, 50);
    expect(s.overlayGfx.clearCalls).toBe(steadyClears);
    expect(s.overlayGfx.totalFillRectCalls).toBe(steadyFillRects);
    expect(s.settlementQuickRestartLabel.setTextCalls).toBe(steadyQuickCalls);

    // Desktop click on SETTLEMENT_QUICK_RESTART_BTN after cooldown starts fresh combat run cleanly with centered aim & pre-release jitter guard
    s.aimX = 40;
    s.aimY = 760;
    leftClick(s, 270, 636);
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simBeforeCooldownClick);
    expect(s.sim.phase).toBe('combat');
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.suppressLeftFireUntilRelease).toBe(true);
    expect(s.pillPointerCaptured).toBe(true);
    expect(s.pointerDownLeft).toBe(false);
    expect(s.leftClickBuffered).toBe(false);
    expect(s.settlementQuickRestartLabel.visible).toBe(false);

    // Pre-release mouse jitter must not snap aim to (272, 634) or fire
    s.input.emit('pointermove', {
      x: 272,
      y: 634,
      wasTouch: false,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.pointerDownLeft).toBe(false);
    s.input.emit('pointerup', {
      x: 272,
      y: 634,
      wasTouch: false,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.events.emit('shutdown');

    // 20b. When hasAffordableUnlock === true -> PRIMARY solid amber SETTLEMENT_CTA_BTN + calm slate secondary SETTLEMENT_QUICK_RESTART_BTN & canvas click still opens Armory
    const scene2 = new AshtideScene();
    scene2.getMetaStore().resetForTesting({ ash: 100 });
    scene2.create();
    const s2 = scene2 as unknown as SceneTestAccess;

    s2.sim.phase = 'defeat';
    s2.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 5, kills: 50, score: 1100 },
    ]);
    advanceMs(scene2, 950, 50);
    expect(scene2.getRunSettlementViewState()!.hasAffordableUnlock).toBe(true);

    const ctaAmberFill = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === SETTLEMENT_CTA_BTN.h &&
        r.color === 0xf59e0b,
    );
    const ctaAmberBorder = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === 2 &&
        r.color === 0xfef3c7,
    );
    expect(ctaAmberFill).toBeDefined();
    expect(ctaAmberBorder).toBeDefined();
    expect(s2.settlementCtaLabel.style.color).toBe('#0b0e14');
    expect(contrastRatioHex(ctaAmberFill!.color, ctaAmberFill!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(ctaAmberBorder!.color, ctaAmberBorder!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatioHex(cssHexToInt(s2.settlementCtaLabel.style.color), 1, ctaAmberFill!.color),
    ).toBeGreaterThanOrEqual(4.5);

    const slateFill = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === SETTLEMENT_QUICK_RESTART_BTN.h &&
        r.color === 0x1a202c,
    );
    const slateBorder = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === 2 &&
        r.color === 0x94a3b8,
    );
    expect(slateFill).toBeDefined();
    expect(slateBorder).toBeDefined();
    expect(s2.settlementQuickRestartLabel.style.color).toBe('#e2e8f0');
    expect(contrastRatioHex(slateBorder!.color, slateBorder!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(slateBorder!.color, slateBorder!.alpha, slateFill!.color)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatioHex(cssHexToInt(s2.settlementQuickRestartLabel.style.color), 1, slateFill!.color),
    ).toBeGreaterThanOrEqual(4.5);

    // Clicking outside SETTLEMENT_QUICK_RESTART_BTN (e.g. gap y=609 or SETTLEMENT_CTA_BTN) opens Armory
    leftClick(s2, 270, 609);
    expect(s2.armoryOpen).toBe(true);
    expect(s2.settlementQuickRestartLabel.visible).toBe(false);
    s2.events.emit('shutdown');

    // 20c. Stress mode (?stress=50) & dev jump mode (?tide=5) hide SETTLEMENT_QUICK_RESTART_BTN cleanly
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    for (const query of ['?stress=50', '?tide=5'] as const) {
      win.location.search = query;
      const isoScene = new AshtideScene();
      isoScene.create();
      const is = isoScene as unknown as SceneTestAccess;
      is.sim.phase = 'defeat';
      is.consumeSimEvents([
        { type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 1, kills: 10, score: 100 },
      ]);
      is.endCooldownMs = 0;
      is.renderOverlays();
      expect(is.settlementQuickRestartLabel.visible, `${query}: hides quick restart label`).toBe(false);
      expect(
        is.overlayGfx.fillRects.some(
          (r) =>
            r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
            r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
            r.w === SETTLEMENT_QUICK_RESTART_BTN.w,
        ),
        `${query}: paints 0 quick restart rects`,
      ).toBe(false);
      is.events.emit('shutdown');
    }
  });

  it('21. [Live Tide 20 Climax Victory Wiring] Renders 终烬崩落 + 三律灰冠已覆灭 · 二十潮全清 with zero overlap against badge/breakdown/stats, 0 post-roll churn, and hides cleanly on non-climax victory/defeat/Armory', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 40 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Live Tide 20 victory: sim.phase === 'victory' && sim.tide >= 20
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 1800, outcome: 'victory', finalTide: 20, kills: 260, score: 9200 },
    ]);
    advanceMs(scene, 950, 50);

    const climaxView = scene.getRunSettlementViewState()!;
    expect(climaxView.isClimaxVictory).toBe(true);
    expect(climaxView.titleText).toBe('终烬崩落');
    expect(climaxView.climaxSubtitleText).toBe('三律灰冠已覆灭 · 二十潮全清');

    expect(s.overlayTitle.visible).toBe(true);
    expect(s.overlayTitle.text).toBe('终烬崩落');
    expect(s.overlayTitle.y).toBe(322);
    expect(s.settlementClimaxSubtitleLabel.visible).toBe(true);
    expect(s.settlementClimaxSubtitleLabel.text).toBe('三律灰冠已覆灭 · 二十潮全清');
    expect(s.settlementClimaxSubtitleLabel.y).toBe(355);
    expect(s.settlementClimaxSubtitleLabel.style.color).toBe('#fde68a');
    expect(
      contrastRatioHex(cssHexToInt(s.settlementClimaxSubtitleLabel.style.color), 1, 0x161922),
    ).toBeGreaterThanOrEqual(4.5);

    // Quantitative zero-overlap checks across card top (290), badge (x=374..470, y=312..336), breakdown (y=374), stats (y=390..522)
    const titleHalfH = (s.overlayTitle.fontSizePx + 6) * 0.5; // 20px
    const titleTop = s.overlayTitle.y - titleHalfH; // 302
    const titleBottom = s.overlayTitle.y + titleHalfH; // 342
    const titleRightEdge = 270 + (s.overlayTitle.text.length * 34 + 6) * 0.5; // 341
    const subtitleHalfH = Math.ceil(s.settlementClimaxSubtitleLabel.fontSizePx * 0.5) + 1; // 7px
    const subtitleTop = s.settlementClimaxSubtitleLabel.y - subtitleHalfH; // 348
    const subtitleBottom = s.settlementClimaxSubtitleLabel.y + subtitleHalfH; // 362
    const breakdownTop = s.settlementBreakdownLabel.y - 6; // 368

    expect(titleTop).toBeGreaterThan(290);
    expect(titleRightEdge).toBeLessThan(SETTLEMENT_NEW_BEST_BADGE.x - 20);
    expect(subtitleTop).toBeGreaterThan(titleBottom);
    expect(subtitleTop).toBeGreaterThan(SETTLEMENT_NEW_BEST_BADGE.y + SETTLEMENT_NEW_BEST_BADGE.h);
    expect(breakdownTop).toBeGreaterThan(subtitleBottom);
    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementNewBestLabel.visible).toBe(true);

    // Post-roll steady frames emit 0 setTextCalls & 0 overlayGfx redraws
    const steadyClears = s.overlayGfx.clearCalls;
    const steadySubCalls = s.settlementClimaxSubtitleLabel.setTextCalls;
    advanceMs(scene, 600, 50);
    expect(s.overlayGfx.clearCalls).toBe(steadyClears);
    expect(s.settlementClimaxSubtitleLabel.setTextCalls).toBe(steadySubCalls);

    // Entering Armory cleanly hides climax subtitle & quick restart label
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    scene.update(2000, 16.67);
    expect(s.armoryOpen).toBe(true);
    expect(s.settlementClimaxSubtitleLabel.visible).toBe(false);
    expect(s.settlementQuickRestartLabel.visible).toBe(false);

    // Relaunch -> defeat resets overlayTitle.y back to 338 and hides climax subtitle
    advanceMs(scene, 250, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    s.sim.tide = 20;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 2100, outcome: 'defeat', finalTide: 20, kills: 190, score: 5000 },
    ]);
    advanceMs(scene, 950, 50);
    expect(scene.getRunSettlementViewState()!.isClimaxVictory).toBe(false);
    expect(s.overlayTitle.text).toBe('防线失守');
    expect(s.overlayTitle.y).toBe(338);
    expect(s.settlementClimaxSubtitleLabel.visible).toBe(false);

    // Stress mode victory on tide 20 must NEVER show climax subtitle
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    win.location.search = '?stress=50';
    const stressScene = new AshtideScene();
    stressScene.create();
    const ss = stressScene as unknown as SceneTestAccess;
    ss.sim.tide = 20;
    ss.sim.phase = 'victory';
    ss.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'victory', finalTide: 20, kills: 50, score: 1000 },
    ]);
    ss.renderOverlays();
    expect(stressScene.getRunSettlementViewState()!.isClimaxVictory).toBe(false);
    expect(ss.overlayTitle.text).toBe('二十潮全清');
    expect(ss.overlayTitle.y).toBe(338);
    expect(ss.settlementClimaxSubtitleLabel.visible).toBe(false);

    ss.events.emit('shutdown');
    s.events.emit('shutdown');
  });

  it('22. [Armory Post-Purchase Guided Notice] Live turret, card, and bonus purchases append 还可解锁 N 项 vs 出击 nudge strictly <= 450px (desktop & touch) while keeping mid-run & save-fail behavior intact', () => {
    const measure12px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 12 : 6.8;
      }
      return w;
    };
    const fakeTextObj = {
      context: {
        measureText: (str: string) => ({ width: measure12px(str) }),
      },
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 200 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;
    const noticeWrap = s.armoryNoticeLabel.style.wordWrap!;

    // End run -> open post-settlement Armory -> wait past 240ms lock
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 2, kills: 10, score: 300 },
    ]);
    advanceMs(scene, 350, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    advanceMs(scene, 250, 50);

    // 1. Keyboard turret unlock (ridgebreaker cost 80, leaving >= 120 Ash -> still affordable!)
    scene.getMetaStore().resetForTesting({ ash: 200 });
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
    s.renderOverlays();
    const afterTurretAffordable = scene.getMetaStore().getCatalogSnapshot().milestones.affordableCount;
    expect(afterTurretAffordable).toBeGreaterThan(0);
    expect(s.armoryNoticeLabel.text).toContain(` · 还可解锁 ${afterTurretAffordable} 项`);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // 2. Pointer turret unlock (mawbore cost 120 with 160 Ash -> 40 Ash left, still affordable!)
    scene.getMetaStore().resetForTesting({
      ash: 160,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    leftClick(s, 147, 290); // slot index 2 (col=0, row=1 -> x=30..264, y=266..334)
    expect(scene.getTurretShowcaseState().open).toBe(true);
    advanceMs(scene, 200, 50); // clear 180ms Unlock Showcase entry lock
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // close Unlock Showcase back to Armory
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock
    s.renderOverlays();
    const afterPointerTurretAffordable =
      scene.getMetaStore().getCatalogSnapshot().milestones.affordableCount;
    expect(afterPointerTurretAffordable).toBeGreaterThan(0);
    expect(s.armoryNoticeLabel.text).toContain(` · 还可解锁 ${afterPointerTurretAffordable} 项`);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // 3. Rule card unlock leaving 0 affordable (card 0 costs 65; grant 80 Ash -> 15 Ash left < 40) -> desktop 点「出击」开战
    scene.getMetaStore().resetForTesting({
      ash: 80,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
    });
    leftClick(s, 147, 464); // card slot 0 (cost 65 -> 15 Ash left)
    s.renderOverlays();
    expect(scene.getMetaStore().getCatalogSnapshot().milestones.affordableCount).toBe(0);
    expect(s.armoryNoticeLabel.text).toContain('已解锁规则卡');
    expect(s.armoryNoticeLabel.text).toContain(' · 点「出击」开战');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // 4. Bonus tuning upgrade leaving 0 affordable in touch mode (35 - 20 = 15 < 20 cheapest) -> touch 轻点「出击」开战
    scene.getMetaStore().resetForTesting({ ash: 35 });
    s.input.emit('pointerdown', {
      x: 120,
      y: 640,
      button: 0,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      x: 120,
      y: 640,
      button: 0,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.renderOverlays();
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
    expect(scene.getMetaStore().getState().ash).toBe(15);
    expect(scene.getMetaStore().getCatalogSnapshot().milestones.affordableCount).toBe(0);
    expect(s.armoryNoticeLabel.text).toContain('已强化 壁垒补强 至 Lv.1');
    expect(s.armoryNoticeLabel.text).toContain(' · 轻点「出击」开战');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // 5. Bonus tuning upgrade with leftover affordable Ash -> appends 还可解锁 N 项
    scene.getMetaStore().resetForTesting({ ash: 100 });
    s.input.emit('pointerdown', {
      x: 120,
      y: 640,
      button: 0,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      x: 120,
      y: 640,
      button: 0,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.renderOverlays();
    const bonusAffordableAfter = scene.getMetaStore().getCatalogSnapshot().milestones.affordableCount;
    expect(bonusAffordableAfter).toBeGreaterThan(0);
    expect(s.armoryNoticeLabel.text).toContain(` · 还可解锁 ${bonusAffordableAfter} 项`);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap.callback!(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

    // 6. Mid-run purchase must NOT append 还可解锁 or 出击 nudge
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // launch combat
    expect(s.sim.phase).toBe('combat');
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false }); // open mid-run Armory
    scene.getMetaStore().resetForTesting({ ash: 200 });
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false }); // unlock ridgebreaker mid-run
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('下局生效');
    expect(s.armoryNoticeLabel.text).not.toContain('还可解锁');
    expect(s.armoryNoticeLabel.text).not.toContain('开战');

    s.events.emit('shutdown');
  });

  it('27. [R33-D3 / BUG-2] Smoothly fades Settlement new-best badge & milestone bar in lockstep with text fadeAlpha across Act 3 fade-in without hard-popping at 0.35 or allocating scratch', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      stats: { runsCompleted: 1, victories: 0, bestTide: 10, totalKills: 100 },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Trigger Climax Tide 20 victory -> new best tide + affordable unlock
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 9000,
        targetId: 4001,
        kind: 'tidebringer-ashencrown',
        x: 270,
        y: 340,
        radius: 44,
        angle: -Math.PI * 0.5,
        overkillDamage: 20,
        isCrit: true,
        isBoss: true,
        isSplit: false,
        reward: 220,
      },
      { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 350, score: 19000 },
    ]);
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // Advance cleanly to exact Act 2 -> Act 3 boundary (elapsedMs = 3500, fadeAlpha = 0)
    const scratchRef = s.settlementMilestoneScratch;
    advanceMs(scene, 3500, 50);
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha).toBeCloseTo(0, 6);

    const getMilestoneRects = () =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          (r.x >= SETTLEMENT_NEW_BEST_BADGE.x &&
            r.x + r.w <= SETTLEMENT_NEW_BEST_BADGE.x + SETTLEMENT_NEW_BEST_BADGE.w &&
            r.y >= SETTLEMENT_NEW_BEST_BADGE.y &&
            r.y + r.h <= SETTLEMENT_NEW_BEST_BADGE.y + SETTLEMENT_NEW_BEST_BADGE.h) ||
          (r.x >= SETTLEMENT_MILESTONE_BAR.x &&
            r.x + r.w <= SETTLEMENT_MILESTONE_BAR.x + SETTLEMENT_MILESTONE_BAR.w &&
            r.y >= SETTLEMENT_MILESTONE_BAR.y &&
            r.y + r.h <= SETTLEMENT_MILESTONE_BAR.y + SETTLEMENT_MILESTONE_BAR.h),
      );

    // At fadeAlpha = 0: zero milestone/badge rects drawn
    expect(getMilestoneRects().length).toBe(0);

    // Advance ~40ms into Act 3 fade-in -> 0.05 < fadeAlpha < 0.34 (previously skipped completely!)
    advanceMs(scene, 40, 20);
    const lowFade = s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha;
    expect(lowFade).toBeGreaterThan(0.05);
    expect(lowFade).toBeLessThan(0.34);
    const lowRects = getMilestoneRects();
    expect(lowRects.length, 'milestone/badge rects must fade in smoothly below 0.35').toBeGreaterThanOrEqual(8);
    expect(s.settlementNewBestLabel.alpha).toBeCloseTo(lowFade, 5);
    expect(s.settlementMilestoneLabel.alpha).toBeCloseTo(lowFade, 5);
    for (const r of lowRects) {
      expect(r.alpha, 'rect alpha scales with lowFade instead of popping at 1.0').toBeLessThanOrEqual(
        lowFade + 1e-4,
      );
      expect(r.alpha).toBeGreaterThan(0);
    }

    // Advance another ~80ms -> ~0.35..0.80 fadeAlpha (previously hard-popped to alpha 0.96..1.0!)
    advanceMs(scene, 80, 40);
    const midFade = s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha;
    expect(midFade).toBeGreaterThanOrEqual(0.35);
    expect(midFade).toBeLessThan(0.8);
    const midRects = getMilestoneRects();
    expect(midRects.length).toBeGreaterThanOrEqual(8);
    expect(s.settlementNewBestLabel.alpha).toBeCloseTo(midFade, 5);
    expect(s.settlementMilestoneLabel.alpha).toBeCloseTo(midFade, 5);
    for (const r of midRects) {
      expect(r.alpha, 'rect alpha scales smoothly with midFade without hard-pop').toBeLessThanOrEqual(
        midFade + 1e-4,
      );
    }
    expect(s.settlementMilestoneScratch).toBe(scratchRef);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    expect(s.overlayGfx.strokeRectCalls).toBe(0);

    s.events.emit('shutdown');
  });

  it('28. [BUG-4] Guards [R] quick-restart against key repeat, endCooldownMs > 0, and Climax Victory Outro bypass (skips to Act 3 first instead of restarting)', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 50 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // A. Standard defeat: [R] blocked during 300ms endCooldownMs AND ignored on OS repeat=true
    const simBeforeDefeat = s.sim;
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 4, kills: 55, score: 800 },
    ]);
    expect(s.endCooldownMs).toBe(300);

    // Pressed during 300ms cooldown -> must NOT restart
    s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(s.sim).toBe(simBeforeDefeat);
    expect(s.sim.phase).toBe('defeat');

    // Expire cooldown, then send OS auto-repeat -> must NOT restart
    advanceMs(scene, 350, 50);
    expect(s.endCooldownMs).toBe(0);
    s.keysByCode.get(82)?.emit('down', {}, { repeat: true });
    expect(s.sim).toBe(simBeforeDefeat);
    expect(s.sim.phase).toBe('defeat');

    // Fresh non-repeat [R] after cooldown -> restarts cleanly
    s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(s.sim).not.toBe(simBeforeDefeat);
    expect(s.sim.phase).toBe('combat');

    // B. Climax Tide 20 victory: [R] during initial 300ms cooldown is blocked;
    //    after cooldown while Act 1-2 holds Settlement, [R] skips to Act 3 Settlement (200ms cooldown) without restarting;
    //    only a subsequent non-repeat [R] after the 200ms Act-3 cooldown starts a new run!
    const simClimax = s.sim;
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 9100,
        targetId: 4002,
        kind: 'tidebringer-ashencrown',
        x: 270,
        y: 340,
        radius: 44,
        angle: -Math.PI * 0.5,
        overkillDamage: 30,
        isCrit: true,
        isBoss: true,
        isSplit: false,
        reward: 220,
      },
      { type: 'run_end', tick: 9100, outcome: 'victory', finalTide: 20, kills: 410, score: 21000 },
    ]);
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(s.endCooldownMs).toBe(300);

    // During initial 300ms cooldown: [R] must NOT skip or restart
    s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(s.sim).toBe(simClimax);

    // Advance 400ms (still in Act 1 detonation, endCooldownMs = 0): OS repeat ignored, fresh [R] skips to Act 3 Settlement!
    advanceMs(scene, 400, 50);
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(s.endCooldownMs).toBe(0);
    s.keysByCode.get(82)?.emit('down', {}, { repeat: true });
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(s.sim).toBe(simClimax);

    s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(s.endCooldownMs).toBe(200);
    expect(s.sim).toBe(simClimax);
    expect(s.sim.phase).toBe('victory');

    // Immediate second [R] during 200ms Act-3 cooldown must NOT restart
    s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(s.sim).toBe(simClimax);
    expect(s.sim.phase).toBe('victory');

    // After 200ms Act-3 cooldown expires: OS repeat still ignored; fresh [R] launches fresh run!
    advanceMs(scene, 250, 50);
    expect(s.endCooldownMs).toBe(0);
    s.keysByCode.get(82)?.emit('down', {}, { repeat: true });
    expect(s.sim).toBe(simClimax);
    s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(s.sim).not.toBe(simClimax);
    expect(s.sim.phase).toBe('combat');
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('idle');

    s.events.emit('shutdown');
  });

  it('29. [R27 P3] Live AshtideScene rolling milestone bar & teaser: monotonic cyan fill for unaffordable runs, cyan->green+gold flip at threshold crossing with zero CTA flicker, and zero post-roll churn/reads', () => {
    const maxMilestoneInnerW = SETTLEMENT_MILESTONE_BAR.w - 4;
    const findMilestoneFill = (s: SceneTestAccess) =>
      s.overlayGfx.fillRects.find(
        (r) =>
          r.x === SETTLEMENT_MILESTONE_BAR.x + 2 &&
          r.y === SETTLEMENT_MILESTONE_BAR.y + 2 &&
          r.h === SETTLEMENT_MILESTONE_BAR.h - 4,
      );
    const findMilestoneTopBorder = (s: SceneTestAccess) =>
      s.overlayGfx.fillRects.find(
        (r) =>
          r.x === SETTLEMENT_MILESTONE_BAR.x &&
          r.y === SETTLEMENT_MILESTONE_BAR.y &&
          r.w === SETTLEMENT_MILESTONE_BAR.w &&
          r.h < 4,
      );
    const findPrimaryCtaFill = (s: SceneTestAccess) =>
      s.overlayGfx.fillRects.find(
        (r) =>
          r.x === SETTLEMENT_CTA_BTN.x &&
          r.y === SETTLEMENT_CTA_BTN.y &&
          r.w === SETTLEMENT_CTA_BTN.w &&
          r.h === SETTLEMENT_CTA_BTN.h,
      );
    const findQuickRestartFill = (s: SceneTestAccess) =>
      s.overlayGfx.fillRects.find(
        (r) =>
          r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
          r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
          r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
          r.h === SETTLEMENT_QUICK_RESTART_BTN.h,
      );

    // --- 29a. Unaffordable run (0 -> 17 vs cheapest 20 壁垒补强) ---
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 0,
        stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 10 },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // defeat tide 3 + 125 kills => tideAsh = 2*4 + 4 = 12, killAsh = floor(125*0.04) = 5 => total = 17
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 320, outcome: 'defeat', finalTide: 3, kills: 125, score: 900 },
      ]);

      s.renderOverlays();
      const clears0 = s.overlayGfx.clearCalls;
      expect(s.settlementMilestoneLabel.visible).toBe(true);
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 20 灰烬');
      expect(findMilestoneFill(s)).toBeUndefined();
      expect(findMilestoneTopBorder(s)?.color).toBe(0x67b8e8);
      expect(findPrimaryCtaFill(s)?.color).toBe(0x1a202c);
      expect(findQuickRestartFill(s)?.color).toBe(0xf59e0b);

      // t = 200ms -> eased = 32/81, ashBalance = floor(17 * 32/81) = 6 -> 6/20, 还差 14
      advanceMs(scene, 200, 50);
      const clears200 = s.overlayGfx.clearCalls;
      const fill200 = findMilestoneFill(s);
      expect(clears200).toBeGreaterThan(clears0);
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 14 灰烬');
      expect(fill200).toBeDefined();
      expect(fill200!.color).toBe(0x38bdf8);
      expect(fill200!.w).toBeCloseTo(maxMilestoneInnerW * (6 / 20), 4);
      expect(findMilestoneTopBorder(s)?.color).toBe(0x67b8e8);

      // t = 450ms -> eased = 0.75, ashBalance = floor(17 * 0.75) = 12 -> 12/20, 还差 8
      advanceMs(scene, 250, 50);
      const clears450 = s.overlayGfx.clearCalls;
      const fill450 = findMilestoneFill(s);
      expect(clears450).toBeGreaterThan(clears200);
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 8 灰烬');
      expect(fill450).toBeDefined();
      expect(fill450!.color).toBe(0x38bdf8);
      expect(fill450!.w).toBeCloseTo(maxMilestoneInnerW * (12 / 20), 4);
      expect(fill450!.w).toBeGreaterThan(fill200!.w);

      // t = 900ms -> roll complete, ashBalance = 17 -> 17/20, 还差 3
      advanceMs(scene, 450, 50);
      const clears900 = s.overlayGfx.clearCalls;
      const fill900 = findMilestoneFill(s);
      expect(clears900).toBeGreaterThan(clears450);
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 3 灰烬');
      expect(fill900).toBeDefined();
      expect(fill900!.color).toBe(0x38bdf8);
      expect(fill900!.w).toBeCloseTo(maxMilestoneInnerW * (17 / 20), 4);
      expect(fill900!.w).toBeGreaterThan(fill450!.w);
      expect(findMilestoneTopBorder(s)?.color).toBe(0x67b8e8);
      expect(s.overlayGfx.strokeRectCalls).toBe(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);

      // Post-roll steady frames: 0 overlayGfx.clearCalls, 0 label setTextCalls, 0 metaStore.getState() calls
      const steadyClears = s.overlayGfx.clearCalls;
      const steadyLabelCalls = s.settlementMilestoneLabel.setTextCalls;
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      advanceMs(scene, 1000, 16.67);
      expect(s.overlayGfx.clearCalls).toBe(steadyClears);
      expect(s.settlementMilestoneLabel.setTextCalls).toBe(steadyLabelCalls);
      expect(getStateSpy).toHaveBeenCalledTimes(0);

      s.events.emit('shutdown');
    }

    // --- 29b. Threshold-crossing run (0 -> 22 vs cheapest 20 壁垒补强) ---
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 0 });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // defeat tide 4 + 150 kills => tideAsh = 3*4 + 4 = 16, killAsh = floor(150*0.04) = 6 => total = 22 (3 Lv.1 unlocks: 20/20/22)
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 420, outcome: 'defeat', finalTide: 4, kills: 150, score: 1300 },
      ]);

      // t = 0ms: roll.ashBalance = 0 < 20 -> cyan border, countdown label, primary CTA ALREADY amber with zero flicker
      s.renderOverlays();
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 20 灰烬');
      expect(findMilestoneFill(s)).toBeUndefined();
      expect(findMilestoneTopBorder(s)?.color).toBe(0x67b8e8);
      expect(findPrimaryCtaFill(s)?.color).toBe(0xf59e0b);
      expect(findQuickRestartFill(s)?.color).toBe(0x1a202c);

      // t = 250ms: eased = 155/324, ashBalance = floor(22 * 155/324) = 10 < 20 -> cyan fill (0x38bdf8), cyan border, CTA still amber
      advanceMs(scene, 250, 50);
      const fill250 = findMilestoneFill(s);
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 10 灰烬');
      expect(fill250).toBeDefined();
      expect(fill250!.color).toBe(0x38bdf8);
      expect(fill250!.w).toBeCloseTo(maxMilestoneInnerW * (10 / 20), 4);
      expect(findMilestoneTopBorder(s)?.color).toBe(0x67b8e8);
      expect(findPrimaryCtaFill(s)?.color).toBe(0xf59e0b);
      expect(findQuickRestartFill(s)?.color).toBe(0x1a202c);

      // t = 500ms: eased = 65/81, ashBalance = floor(22 * 65/81) = 17 < 20 -> still cyan fill (0x38bdf8), growing wider, CTA still amber
      advanceMs(scene, 250, 50);
      const fill500 = findMilestoneFill(s);
      expect(s.settlementMilestoneLabel.text).toBe('距「壁垒补强」还差 3 灰烬');
      expect(fill500).toBeDefined();
      expect(fill500!.color).toBe(0x38bdf8);
      expect(fill500!.w).toBeCloseTo(maxMilestoneInnerW * (17 / 20), 4);
      expect(fill500!.w).toBeGreaterThan(fill250!.w);
      expect(findMilestoneTopBorder(s)?.color).toBe(0x67b8e8);
      expect(findPrimaryCtaFill(s)?.color).toBe(0xf59e0b);

      // t = 700ms: eased = 77/81, ashBalance = floor(22 * 77/81) = 20 >= 20 -> crosses threshold mid-roll!
      // Bar flips to celebratory green (0x22c55e) at 100% width + gold border, label flips to 可解锁, CTA stays amber!
      advanceMs(scene, 200, 50);
      const viewCrossed = scene.getRunSettlementViewState()!;
      expect(viewCrossed.roll.complete).toBe(false);
      expect(viewCrossed.roll.ashBalance).toBe(20);
      expect(s.settlementMilestoneLabel.text).toContain('可解锁');
      expect(s.settlementMilestoneLabel.text).toBe('军械库有 3 项新武装可解锁！');
      const fill700 = findMilestoneFill(s);
      expect(fill700).toBeDefined();
      expect(fill700!.color).toBe(0x22c55e);
      expect(fill700!.w).toBeCloseTo(maxMilestoneInnerW, 4);
      const border700 = findMilestoneTopBorder(s);
      expect(border700).toBeDefined();
      expect(border700!.color).not.toBe(0x67b8e8);
      expect((border700!.color >> 16) & 0xff).toBeGreaterThanOrEqual(0xf0);
      expect(findPrimaryCtaFill(s)?.color).toBe(0xf59e0b);
      expect(findQuickRestartFill(s)?.color).toBe(0x1a202c);

      // t = 900ms: roll complete at 22 Ash -> stays green 100% + celebratory label + amber CTA
      advanceMs(scene, 200, 50);
      const viewFinal = scene.getRunSettlementViewState()!;
      expect(viewFinal.roll.complete).toBe(true);
      expect(viewFinal.roll.ashBalance).toBe(22);
      expect(s.settlementMilestoneLabel.text).toBe('军械库有 3 项新武装可解锁！');
      const fill900 = findMilestoneFill(s);
      expect(fill900).toBeDefined();
      expect(fill900!.color).toBe(0x22c55e);
      expect(fill900!.w).toBeCloseTo(maxMilestoneInnerW, 4);
      expect(findPrimaryCtaFill(s)?.color).toBe(0xf59e0b);
      expect(s.overlayGfx.strokeRectCalls).toBe(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);

      // Post-roll steady frames (t > 900ms): 0 overlayGfx.clearCalls, 0 settlementMilestoneLabel.setTextCalls, 0 metaStore.getState() calls
      const steadyClears = s.overlayGfx.clearCalls;
      const steadyLabelCalls = s.settlementMilestoneLabel.setTextCalls;
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      advanceMs(scene, 1000, 16.67);
      expect(s.overlayGfx.clearCalls).toBe(steadyClears);
      expect(s.settlementMilestoneLabel.setTextCalls).toBe(steadyLabelCalls);
      expect(getStateSpy).toHaveBeenCalledTimes(0);

      s.events.emit('shutdown');
    }

    // --- 29c. Already-affordable before run (30 -> 52 vs cheapest 20): green + gold immediately at t = 0ms ---
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 30 });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 420, outcome: 'defeat', finalTide: 4, kills: 150, score: 1300 },
      ]);

      s.renderOverlays();
      const fill0 = findMilestoneFill(s);
      expect(s.settlementMilestoneLabel.text).toContain('可解锁');
      expect(fill0).toBeDefined();
      expect(fill0!.color).toBe(0x22c55e);
      expect(fill0!.w).toBeCloseTo(maxMilestoneInnerW, 4);
      expect(findMilestoneTopBorder(s)?.color).not.toBe(0x67b8e8);
      expect(findPrimaryCtaFill(s)?.color).toBe(0xf59e0b);

      s.events.emit('shutdown');
    }
  });

  it('30. [Wave-6 BUG-2] Meta-disabled (?cards=all / ?tide=20) Settlement enforces touch pointerup tap-threshold (28px) and preserves pointer suppression on touch & mouse restart', () => {
    type Bug2SceneAccess = SceneTestAccess & {
      runSeed: number;
      touchSettlementDownPointerId: number | null;
      touchSettlementDownTargetId: 'cta' | 'restart' | null;
      activePointerIds: Set<number>;
      touchTracker: {
        isTouchModeActive: () => boolean;
        isPointerSuppressed: (pointerId: number) => boolean;
      };
    };

    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;

    const makePtr = (
      id: number,
      x: number,
      y: number,
      wasTouch: boolean,
      isDown: boolean,
    ) => ({
      id,
      x,
      y,
      button: 0,
      wasTouch,
      isDown,
      leftButtonDown: () => isDown,
      rightButtonDown: () => false,
    });

    try {
      // --- 30a. ?cards=all touch Settlement: drag > 28px blocked, bottom-bar release blocked, clean tap confirms + preserves resting finger suppression ---
      win.location.search = '?cards=all';
      const setItemSpy = vi.spyOn(win.localStorage, 'setItem');
      const sceneTouch = new AshtideScene();
      sceneTouch.create();
      const st = sceneTouch as unknown as Bug2SceneAccess;

      // Finger #1 enters touch mode in combat and stays held across defeat
      st.input.emit('pointerdown', makePtr(1, 260, 480, true, true));
      expect(st.touchTracker.isTouchModeActive()).toBe(true);
      expect(st.activePointerIds.has(1)).toBe(true);

      st.sim.phase = 'defeat';
      st.consumeSimEvents([
        { type: 'run_end', tick: 360, outcome: 'defeat', finalTide: 5, kills: 60, score: 1100 },
      ]);
      expect(st.touchTracker.isPointerSuppressed(1)).toBe(true);
      advanceMs(sceneTouch, 350, 50);
      expect(st.endCooldownMs).toBe(0);

      const simBeforeTouch = st.sim;
      const seedBeforeTouch = st.runSeed;

      // Drag > 28px on meta-disabled Settlement MUST NOT restart on pointerdown OR pointerup
      st.input.emit('pointerdown', makePtr(2, 220, 420, true, true));
      expect(st.sim, 'pointerdown must not immediately restart in touch mode').toBe(simBeforeTouch);
      expect(st.sim.phase).toBe('defeat');
      expect(st.touchSettlementDownPointerId).toBe(2);
      expect(st.touchSettlementDownTargetId).toBe('restart');

      st.input.emit('pointermove', makePtr(2, 220, 460, true, true));
      st.input.emit('pointerup', makePtr(2, 220, 460, true, false));
      expect(st.sim, 'dragging > 28px must cancel restart').toBe(simBeforeTouch);
      expect(st.sim.phase).toBe('defeat');
      expect(st.touchSettlementDownPointerId).toBeNull();

      // Releasing inside bottom bar band (y >= 906) even within 28px must not restart
      st.input.emit('pointerdown', makePtr(3, 220, 900, true, true));
      expect(st.sim).toBe(simBeforeTouch);
      st.input.emit('pointerup', makePtr(3, 220, 912, true, false));
      expect(st.sim, 'releasing in bottom bar band must not restart').toBe(simBeforeTouch);

      // Clean tap (<= 28px) restarts next run cleanly AND preserves resting Finger #1 suppression
      st.input.emit('pointerdown', makePtr(4, 200, 400, true, true));
      expect(st.sim, 'fresh touch down waits for pointerup').toBe(simBeforeTouch);
      expect(st.touchSettlementDownPointerId).toBe(4);
      st.input.emit('pointerup', makePtr(4, 210, 408, true, false));

      expect(st.sim, 'clean touch tap restarts next run').not.toBe(simBeforeTouch);
      expect(st.sim.phase).toBe('combat');
      expect(st.runSeed).toBe(seedBeforeTouch + 1);
      expect(st.armoryOpen).toBe(false);
      expect(st.touchTracker.isPointerSuppressed(1)).toBe(true);
      expect(st.activePointerIds.has(1)).toBe(true);

      // Moving still-held resting Finger #1 must NOT fire or hijack aim
      st.input.emit('pointermove', makePtr(1, 290, 440, true, true));
      expect(st.pointerDownLeft).toBe(false);
      expect(setItemSpy).toHaveBeenCalledTimes(0);

      st.events.emit('shutdown');
      setItemSpy.mockRestore();

      // --- 30b. ?tide=20 desktop mouse Settlement: pointerdown restarts while preserving suppressLeftFireUntilRelease ---
      win.location.search = '?tide=20';
      const sceneMouse = new AshtideScene();
      sceneMouse.create();
      const sm = sceneMouse as unknown as Bug2SceneAccess;

      sm.sim.tide = 20;
      sm.sim.phase = 'victory';
      sm.consumeSimEvents([
        { type: 'run_end', tick: 900, outcome: 'victory', finalTide: 20, kills: 200, score: 8000 },
      ]);
      advanceMs(sceneMouse, 350, 50);
      expect(sm.endCooldownMs).toBe(0);

      const simBeforeMouse = sm.sim;
      const seedBeforeMouse = sm.runSeed;

      // Desktop left mouse down restarts immediately while suppressing left fire until release
      sm.input.emit('pointerdown', makePtr(0, 200, 400, false, true));
      expect(sm.sim).not.toBe(simBeforeMouse);
      expect(sm.sim.phase).toBe('combat');
      expect(sm.runSeed).toBe(seedBeforeMouse + 1);
      expect(sm.armoryOpen).toBe(false);
      expect(sm.suppressLeftFireUntilRelease).toBe(true);
      expect(sm.pillPointerCaptured).toBe(true);
      expect(sm.pointerDownLeft).toBe(false);
      expect(sm.touchTracker.isPointerSuppressed(0)).toBe(true);

      // Dragging still-held mouse button must NOT fire before mouseup
      sm.input.emit('pointermove', makePtr(0, 240, 360, false, true));
      expect(sm.suppressLeftFireUntilRelease).toBe(true);
      expect(sm.pointerDownLeft).toBe(false);

      // Mouse release clears suppression cleanly
      sm.input.emit('pointerup', makePtr(0, 240, 360, false, false));
      expect(sm.suppressLeftFireUntilRelease).toBe(false);
      expect(sm.touchTracker.isPointerSuppressed(0)).toBe(false);

      sm.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
    }
  });

  it('31. [Wave-6 BUG-3 + Touch Polish A/B] Guards [H] against defeat endCooldownMs > 0, renders touch Armory "已解锁 · 轻点装配", and positions upgrade-phase a11yToastLabel clear of detail panel', () => {
    type Bug3PolishSceneAccess = SceneTestAccess & {
      armoryTurretSlots: Array<{
        titleText: { text: string; visible: boolean };
        subText: { text: string; visible: boolean };
      }>;
      upgradeHeader: { y: number; visible: boolean };
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
    });
    scene.create();
    const s = scene as unknown as Bug3PolishSceneAccess;

    // --- 31a. [Wave-6 BUG-3]: [H] during defeat endCooldownMs > 0 must NOT open Armory ---
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 320, outcome: 'defeat', finalTide: 4, kills: 45, score: 850 },
    ]);
    expect(s.endCooldownMs).toBe(300);

    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen, '[H] at t=0ms (endCooldownMs=300) must stay on Settlement').toBe(false);

    advanceMs(scene, 200, 50);
    expect(s.endCooldownMs).toBe(100);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen, '[H] at t=200ms (endCooldownMs=100) must stay on Settlement').toBe(false);

    advanceMs(scene, 150, 50);
    expect(s.endCooldownMs).toBe(0);
    s.keysByCode.get(72)?.emit('down', {}, { repeat: true });
    expect(s.armoryOpen, '[H] OS key repeat must be ignored').toBe(false);

    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen, '[H] opens Armory cleanly once endCooldownMs === 0').toBe(true);
    expect(s.armoryInputLockMs).toBe(240);

    // --- 31b. Polish A: Armory unlocked turret subtext uses "已解锁 · 点击装配" on desktop and "已解锁 · 轻点装配" in touch mode ---
    s.renderOverlays();
    expect(s.armoryTurretSlots[0]?.subText.text).toBe('已装配出战');
    expect(s.armoryTurretSlots[1]?.subText.text).toBe('已解锁 · 点击装配');

    // Switch into touch mode via touch pointer interaction on empty Armory background
    advanceMs(scene, 300, 50);
    s.input.emit('pointerdown', {
      id: 1,
      x: 270,
      y: 120,
      button: 0,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 1,
      x: 270,
      y: 120,
      button: 0,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.renderOverlays();
    expect(s.armoryTurretSlots[0]?.subText.text).toBe('已装配出战');
    expect(s.armoryTurretSlots[1]?.subText.text).toBe('已解锁 · 轻点装配');

    // Armory-open a11y toast remains at y=894
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false });
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(894);

    // --- 31c. Polish B: Upgrade-phase a11yToastLabel clears Step 3 banner (<=104), upgradeHeader (>=131), and detail panels (754..872 / 820..902) ---
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // launch fresh combat run
    expect(s.armoryOpen).toBe(false);
    expect(s.sim.phase).toBe('combat');

    s.sim.phase = 'upgrade';
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false });
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(118);
    expect(s.a11yToastLabel.y - 7.5, 'clears Step 3 onboarding banner bottom (104)').toBeGreaterThan(104);
    expect(s.a11yToastLabel.y + 7.5, 'clears upgradeHeader top (131)').toBeLessThan(131);
    expect(s.a11yToastLabel.y + 7.5, 'clears upgrade detail panel top (754)').toBeLessThan(754);

    // Combat phase returns toast to COMBAT_A11Y_TOAST_Y (836)
    s.sim.phase = 'combat';
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false });
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(836);

    // Live in-flight relocation WITHOUT re-toggling [M]: combat (836) -> enterUpgradePhase (118)
    const starterCard = UPGRADE_CARDS[1]!; // chassis-kill-vent (eligible on all 6 turrets)
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      {
        id: starterCard.id,
        name: starterCard.name,
        category: '规则卡',
        summary: starterCard.ruleHook.ruleChangeSummary,
        kind: 'rule_card',
      },
    ];
    (s as unknown as { enterUpgradePhase: () => void }).enterUpgradePhase();
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(118);

    // Live in-flight relocation WITHOUT re-toggling [M]: upgrade (118) -> card pick back to combat (836)
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false }); // refresh full 1100ms timer at y=118
    expect(s.a11yToastLabel.y).toBe(118);
    (s as unknown as { upgradeInputLockMs: number }).upgradeInputLockMs = 0;
    (s as unknown as { pendingCardIndex: number | null }).pendingCardIndex = 0;
    scene.update(0, 16);
    expect(s.sim.phase).toBe('combat');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(836);

    // Live in-flight relocation WITHOUT re-toggling [M]: upgrade (118) -> startNewRun (836)
    s.sim.phase = 'upgrade';
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false });
    expect(s.a11yToastLabel.y).toBe(118);
    (s as unknown as { startNewRun: (seed: number) => void }).startNewRun(20261299);
    expect(s.sim.phase).toBe('combat');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(836);

    // Live in-flight relocation WITHOUT re-toggling [M]: upgrade (118) -> freezeEndPhaseVisuals (836)
    s.sim.phase = 'upgrade';
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false });
    expect(s.a11yToastLabel.y).toBe(118);
    s.sim.phase = 'defeat';
    (s as unknown as { freezeEndPhaseVisuals: (p: 'victory' | 'defeat') => void }).freezeEndPhaseVisuals('defeat');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(836);

    s.events.emit('shutdown');
  });

  it('32. [Wave-7 BUG-4] Syncs cross-tab saves on visibilitychange return, startNewRun(), openArmory(), and Armory interactions, and handles stale Armory notices & already_unlocked/max_level cleanly', () => {
    type Bug4SceneAccess = SceneTestAccess & {
      armoryNotice: string;
      openArmory: (inputLockMs?: number) => void;
      startNewRun: (seed: number, fromPointerClick?: boolean) => void;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
      handleArmoryCardAction: (entry: MetaCardCatalogEntry, slotIndex: number) => void;
      handleArmoryBonusAction: (entry: MetaBonusCatalogEntry, slotIndex: number) => void;
      handleArmoryClick: (px: number, py: number, isTouch?: boolean) => void;
    };

    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: StorageLike;
    };

    // --- 32a. Direct backing-storage update WITHOUT window.storage event: visibilitychange (hidden=false) + direct startNewRun() + openArmory() ---
    {
      const docListeners = new Map<string, Set<() => void>>();
      const mockDoc = {
        hidden: false,
        addEventListener: (event: string, fn: () => void) => {
          let set = docListeners.get(event);
          if (!set) {
            set = new Set();
            docListeners.set(event, set);
          }
          set.add(fn);
        },
        removeEventListener: (event: string, fn: () => void) => {
          docListeners.get(event)?.delete(fn);
        },
      };
      (globalThis as Record<string, unknown>).document = mockDoc;

      const sharedStorage = createMemoryStorage();
      win.localStorage = sharedStorage;

      const scene1 = new AshtideScene();
      scene1.create();
      const s1 = scene1 as unknown as Bug4SceneAccess;
      expect(scene1.getMetaStore().getState().selectedTurretId).toBe('ashrain');
      expect(scene1.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(0);
      expect(scene1.getMetaStore().getState().unlockedCardIds).not.toContain(
        'chassis-cold-bore-chamber',
      );

      // Scene 2 shares the same backing storage and does NOT receive visibilitychange
      const scene2 = new AshtideScene();
      scene2.create();
      const s2 = scene2 as unknown as Bug4SceneAccess;
      expect(s2.sim.turret.spec.id).toBe('ashrain');
      expect(s2.sim.maxHp).toBe(TURRET_BY_ID.ashrain.hull.maxHp);
      expect(
        rollUpgradeChoices(s2.sim, 99).some((c) => c.id === 'chassis-cold-bore-chamber'),
      ).toBe(false);

      // Scene 3 shares the same backing storage and opens Armory later without visibilitychange/window.storage
      const scene3 = new AshtideScene();
      scene3.create();
      const s3 = scene3 as unknown as Bug4SceneAccess;

      // Tab B writes updated save directly into backing storage WITHOUT firing window.storage!
      const base = createDefaultMetaSaveData();
      const crossTabSave = {
        ...base,
        ash: 310,
        totalAshEarned: 500,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'] as const,
        selectedTurretId: 'ridgebreaker' as const,
        unlockedCardIds: [...base.unlockedCardIds, 'chassis-cold-bore-chamber'],
        bonusLevels: {
          ...base.bonusLevels,
          hull_reinforce: 2,
        },
      };
      const saveRes = saveMetaSave(sharedStorage, crossTabSave);
      expect(saveRes.ok).toBe(true);

      // Backgrounding (hidden = true) resets held inputs without syncing
      s1.pointerDownLeft = true;
      const revBeforeHide = s1.metaStoreRevision;
      mockDoc.hidden = true;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      expect(s1.pointerDownLeft).toBe(false);
      expect(s1.metaStoreRevision).toBe(revBeforeHide);

      // Returning to foreground (hidden = false) syncs store immediately via visibilitychange
      mockDoc.hidden = false;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      const synced1 = scene1.getMetaStore().getState();
      expect(s1.metaStoreRevision).toBeGreaterThan(revBeforeHide);
      expect(synced1.ash).toBe(310);
      expect(synced1.selectedTurretId).toBe('ridgebreaker');
      expect(synced1.unlockedTurretIds).toContain('ridgebreaker');
      expect(synced1.bonusLevels.hull_reinforce).toBe(2);
      expect(synced1.unlockedCardIds).toContain('chassis-cold-bore-chamber');

      // Scene 2 launches a fresh run directly via startNewRun() WITHOUT visibilitychange or window.storage
      s2.startNewRun(20261242, false);
      expect(s2.sim.turret.spec.id).toBe('ridgebreaker');
      expect(s2.sim.maxHp).toBe(TURRET_BY_ID.ridgebreaker.hull.maxHp + 12);
      expect(
        scene2
          .getMetaStore()
          .buildSimOptions()
          .upgradeCards.some((c) => c.id === 'chassis-cold-bore-chamber'),
      ).toBe(true);
      expect(
        rollUpgradeChoices(s2.sim, 99).some((c) => c.id === 'chassis-cold-bore-chamber'),
      ).toBe(true);
      expect(applyUpgradeCard(s2.sim, 'chassis-cold-bore-chamber')).toBe(true);

      // Scene 3 opens Armory directly WITHOUT visibilitychange or window.storage -> live Ash & unlocks reflected immediately
      s3.openArmory();
      s3.renderOverlays();
      expect(scene3.getMetaStore().getState().ash).toBe(310);
      expect(scene3.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
      expect(s3.armoryHeaderAsh.text).toContain('灰烬 310');

      s1.events.emit('shutdown');
      s2.events.emit('shutdown');
      s3.events.emit('shutdown');
    }

    // --- 32b. Open Armory with stale snapshot while backing storage mutates behind it ---
    // 32b-1: hull_reinforce Lv.0 -> external Lv.1 + ash=180 -> handleArmoryBonusAction says Lv.2 & -85 灰烬 (NOT Lv.1)
    {
      const storage = createMemoryStorage();
      win.localStorage = storage;
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 200 });
      scene.create();
      const s = scene as unknown as Bug4SceneAccess;
      s.openArmory();

      const staleBonusEntry = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
      expect(staleBonusEntry.id).toBe('hull_reinforce');
      expect(staleBonusEntry.level).toBe(0);
      expect(staleBonusEntry.nextCost).toBe(20);

      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 180,
        totalAshEarned: 200,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 1 },
      });

      s.handleArmoryBonusAction(staleBonusEntry, 0);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(2);
      expect(scene.getMetaStore().getState().ash).toBe(95);
      expect(s.armoryNotice).toContain('Lv.2');
      expect(s.armoryNotice).toContain('-85 灰烬');
      expect(s.armoryNotice).not.toContain('Lv.1');

      s.events.emit('shutdown');
    }

    // 32b-2: hull_reinforce Lv.0 -> external Lv.1 + ash=50 -> handleArmoryBonusAction uses live Lv.1 cost 85 (missing 35, NOT stale cost 20)
    {
      const storage = createMemoryStorage();
      win.localStorage = storage;
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 50 });
      scene.create();
      const s = scene as unknown as Bug4SceneAccess;
      s.openArmory();

      const staleBonusEntry = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
      expect(staleBonusEntry.level).toBe(0);
      expect(staleBonusEntry.nextCost).toBe(20);

      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 50,
        totalAshEarned: 70,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 1 },
      });

      s.handleArmoryBonusAction(staleBonusEntry, 0);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(s.armoryNotice).toContain('还差 35 / 需 85');
      expect(s.armoryNotice).not.toContain('需 20');

      s.events.emit('shutdown');
    }

    // 32b-3: hull_reinforce Lv.0 -> external Lv.5 maxed -> handleArmoryBonusAction shows 已达最高等级
    {
      const storage = createMemoryStorage();
      win.localStorage = storage;
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 500 });
      scene.create();
      const s = scene as unknown as Bug4SceneAccess;
      s.openArmory();

      const staleBonusEntry = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
      expect(staleBonusEntry.isMaxed).toBe(false);

      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 500,
        totalAshEarned: 1200,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 5 },
      });

      s.handleArmoryBonusAction(staleBonusEntry, 0);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(5);
      expect(s.armoryNotice).toBe('壁垒补强 已达最高等级');

      s.events.emit('shutdown');
    }

    // 32b-4: external unlock ridgebreaker with ashrain selected -> handleArmoryTurretAction (normal AND race already_unlocked) selects ridgebreaker & syncs HUD
    {
      const storage = createMemoryStorage();
      win.localStorage = storage;
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 100 });
      scene.create();
      const s = scene as unknown as Bug4SceneAccess;
      s.openArmory();
      scene.update(100, 16.67);
      expect(s.heatStatusLabel.text).toContain('骤雨');

      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 20,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });

      s.handleArmoryTurretAction(1, false);
      expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
      expect(scene.getMetaStore().getState().ash).toBe(20);
      expect(s.armoryNotice).toContain('已装配 断脊');
      scene.update(130, 16.67);
      expect(s.heatStatusLabel.text).toContain('断脊');
      s.events.emit('shutdown');

      // Race condition: storage unlocks ridgebreaker right between getCatalogSnapshot() and purchaseTurret()
      const raceStorage = createMemoryStorage();
      win.localStorage = raceStorage;
      const raceScene = new AshtideScene();
      raceScene.getMetaStore().resetForTesting({ ash: 100 });
      raceScene.create();
      const rs = raceScene as unknown as Bug4SceneAccess;
      rs.openArmory();
      raceScene.update(100, 16.67);

      const store = raceScene.getMetaStore();
      const origSnapshot = store.getCatalogSnapshot.bind(store);
      const purchaseSpy = vi.spyOn(store, 'purchaseTurret');
      const selectSpy = vi.spyOn(store, 'selectTurret');
      vi.spyOn(store, 'getCatalogSnapshot').mockImplementationOnce(() => {
        const snap = origSnapshot();
        // Mutate backing storage AFTER snapshot was taken so purchaseTurret hits reason === 'already_unlocked'
        saveMetaSave(raceStorage, {
          ...base,
          ash: 20,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
        });
        return snap;
      });

      rs.handleArmoryTurretAction(1, false);
      expect(purchaseSpy).toHaveBeenCalledWith('ridgebreaker');
      expect(purchaseSpy.mock.results[0]?.value).toMatchObject({
        ok: false,
        reason: 'already_unlocked',
      });
      expect(selectSpy).toHaveBeenCalledWith('ridgebreaker');
      expect(store.getState().selectedTurretId).toBe('ridgebreaker');
      expect(store.getState().ash).toBe(20);
      expect(rs.armoryNotice).toContain('已装配 断脊');
      raceScene.update(130, 16.67);
      expect(rs.heatStatusLabel.text).toContain('断脊');
      rs.events.emit('shutdown');
    }

    // 32b-5: external unlock card behind open Armory -> stale handleArmoryCardAction shows 已解锁 notice (not silently swallowed!) & handleArmoryClick syncs before snapshot
    {
      const storage = createMemoryStorage();
      win.localStorage = storage;
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 100 });
      scene.create();
      const s = scene as unknown as Bug4SceneAccess;
      s.openArmory();

      const staleCardEntry = scene
        .getMetaStore()
        .getCatalogSnapshot()
        .cards.filter((c) => !c.starter)[0]!;
      expect(staleCardEntry.id).toBe('chassis-cold-bore-chamber');
      expect(staleCardEntry.unlocked).toBe(false);

      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 35,
        totalAshEarned: 100,
        unlockedCardIds: [...base.unlockedCardIds, 'chassis-cold-bore-chamber'],
      });

      s.handleArmoryCardAction(staleCardEntry, 0);
      expect(scene.getMetaStore().getState().ash).toBe(35);
      expect(scene.getMetaStore().getState().unlockedCardIds).toContain(
        'chassis-cold-bore-chamber',
      );
      expect(s.armoryNotice).toContain('已解锁');
      expect(s.armoryNotice).toBe(`${staleCardEntry.name} 已解锁并加入抽卡池`);

      // Also verify handleArmoryClick syncs storage before reading snapshot (e.g., clicking bonus slot 0 after external Lv.1 + ash=180):
      // Wave-19 Bug 1c: 1st click syncs without silently spending escalated 85 Ash, and 2nd click after lock confirms Lv.2 (-85 灰烬).
      saveMetaSave(storage, {
        ...base,
        ash: 180,
        totalAshEarned: 200,
        unlockedCardIds: [...base.unlockedCardIds, 'chassis-cold-bore-chamber'],
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 1 },
      });
      // Bonus slot 0 center: ARMORY_BONUS_GRID (x=30, y=600, colW=234, rowH=68) -> (147, 662)
      s.handleArmoryClick(147, 662, false);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(scene.getMetaStore().getState().ash).toBe(180);
      expect(s.armoryNotice).toContain('存档已同步');
      expect(s.armoryNotice).toContain('Lv.1');
      expect(s.armoryNotice).toContain('85');
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(147, 662, false);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(2);
      expect(s.armoryNotice).toContain('Lv.2');
      expect(s.armoryNotice).toContain('-85 灰烬');

      s.events.emit('shutdown');
    }
  });

  it('32b. [Wave-20A Bug 3] Recovers partial .bak QuotaExceededError via retryBackupMirror() on openArmory() and visibilitychange return, refreshing Armory save-warning overlay cleanly', () => {
    type BackupRecoverySceneAccess = SceneTestAccess & {
      openArmory: (inputLockMs?: number) => void;
      isMetaSaveFailed: () => boolean;
      renderOverlays: () => void;
      armoryOpen: boolean;
      metaStoreRevision: number;
    };

    const META_KEY = 'ashtide.meta.save';
    const META_BAK_KEY = 'ashtide.meta.save.bak';
    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: StorageLike;
    };

    // 1. openArmory() heals .bak once quota recovers and clears save-failed warning
    {
      const backing = createMemoryStorage();
      let blockBackup = true;
      win.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackup && k === META_BAK_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as BackupRecoverySceneAccess;
      const store = scene.getMetaStore();

      store.settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_KEY)).not.toBeNull();
      expect(backing.getItem(META_BAK_KEY)).toBeNull();
      expect(s.isMetaSaveFailed()).toBe(true);

      // Quota clears; idle syncFromStorage() remains O(1) without healing
      blockBackup = false;
      expect(store.syncFromStorage()).toBe(false);
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(backing.getItem(META_BAK_KEY)).toBeNull();

      // Player opens Armory -> retryBackupMirror() heals .bak, clears warning, bumps metaStoreRevision
      const revBeforeOpen = s.metaStoreRevision;
      s.openArmory();
      s.renderOverlays();
      expect(s.armoryOpen).toBe(true);
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_BAK_KEY)).toBe(backing.getItem(META_KEY));
      expect(s.metaStoreRevision).toBeGreaterThan(revBeforeOpen);
      expect(s.isMetaSaveFailed()).toBe(false);

      s.events.emit('shutdown');
    }

    // 2. visibilitychange (hidden: false) heals .bak once quota recovers and refreshes overlay state
    {
      const docListeners = new Map<string, Set<() => void>>();
      const mockDoc = {
        hidden: false,
        addEventListener: (event: string, fn: () => void) => {
          let set = docListeners.get(event);
          if (!set) {
            set = new Set();
            docListeners.set(event, set);
          }
          set.add(fn);
        },
        removeEventListener: (event: string, fn: () => void) => {
          docListeners.get(event)?.delete(fn);
        },
      };
      (globalThis as Record<string, unknown>).document = mockDoc;

      const backing = createMemoryStorage();
      let blockBackup = true;
      win.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackup && k === META_BAK_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as BackupRecoverySceneAccess;
      const store = scene.getMetaStore();

      store.settleRun({ outcome: 'defeat', finalTide: 5, kills: 40 });
      expect(store.getLastSaveResult().ok).toBe(false);
      expect(store.getLastSaveResult().primarySaved).toBe(true);
      expect(store.getLastSaveResult().backupSaved).toBe(false);
      expect(backing.getItem(META_BAK_KEY)).toBeNull();
      expect(s.isMetaSaveFailed()).toBe(true);

      // Quota still full while tab hides -> hidden=true visibilitychange flush fails cleanly
      mockDoc.hidden = true;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      expect(backing.getItem(META_BAK_KEY)).toBeNull();
      expect(store.getLastSaveResult().ok).toBe(false);

      // Quota clears & tab returns to foreground (hidden=false) -> heals .bak & refreshes cached save-failed state
      blockBackup = false;
      const revBeforeReturn = s.metaStoreRevision;
      mockDoc.hidden = false;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      s.renderOverlays();
      expect(store.getLastSaveResult()).toEqual({ ok: true });
      expect(backing.getItem(META_BAK_KEY)).toBe(backing.getItem(META_KEY));
      expect(s.metaStoreRevision).toBeGreaterThan(revBeforeReturn);
      expect(s.isMetaSaveFailed()).toBe(false);

      s.events.emit('shutdown');
    }

    // 3. [Wave-20A Red-Team R1 P2] Open Armory post-purchase .bak failure -> visibilitychange heals .bak and strips stale '⚠ 未能写入存档' suffix + Settlement breakdown restores cleanly
    {
      const docListeners = new Map<string, Set<() => void>>();
      const mockDoc = {
        hidden: false,
        addEventListener: (event: string, fn: () => void) => {
          let set = docListeners.get(event);
          if (!set) {
            set = new Set();
            docListeners.set(event, set);
          }
          set.add(fn);
        },
        removeEventListener: (event: string, fn: () => void) => {
          docListeners.get(event)?.delete(fn);
        },
      };
      (globalThis as Record<string, unknown>).document = mockDoc;

      const backing = createMemoryStorage();
      saveMetaSave(backing, {
        ...createDefaultMetaSaveData(),
        ash: 50,
        totalAshEarned: 50,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      let blockBackup = true;
      win.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockBackup && k === META_BAK_KEY) {
            throw new DOMException('Backup quota exceeded', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };

      type ArmoryUiSceneAccess = BackupRecoverySceneAccess & {
        armoryHeaderAsh: { text: string; style: { color: string } };
        armoryNoticeLabel: { text: string; style: { color: string } };
        settlementBreakdownLabel: { text: string; visible: boolean };
        getArmoryBonusSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
        hasSettledCurrentRun: boolean;
        lastRunSettlement: unknown;
      };
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as ArmoryUiSceneAccess;

      // Open Armory and buy bonus Lv.1 under .bak failure -> header shows '保存失败', notice has '未能写入存档'
      s.openArmory(0);
      s.renderOverlays();
      const bonus0 = s.getArmoryBonusSlotRect(0);
      leftClick(s, bonus0.x + bonus0.w * 0.5, bonus0.y + bonus0.h * 0.5);
      s.renderOverlays();
      expect(s.armoryHeaderAsh.text).toContain('保存失败');
      expect(s.armoryNoticeLabel.text).toContain('未能写入存档');

      // Quota recovers while Armory stays open -> visibilitychange return heals .bak AND strips stale warning suffix
      blockBackup = false;
      mockDoc.hidden = false;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      s.renderOverlays();
      expect(scene.getMetaStore().getLastSaveResult()).toEqual({ ok: true });
      expect(s.armoryHeaderAsh.text).not.toContain('保存失败');
      expect(s.armoryHeaderAsh.text).toContain('存档已载入');
      expect(s.armoryNoticeLabel.text).not.toContain('未能写入存档');
      expect(s.armoryNoticeLabel.text).toContain('已强化 壁垒补强');

      // Settlement screen .bak failure -> visibilitychange heals .bak and restores normal Ash breakdown text
      s.armoryOpen = false;
      blockBackup = true;
      s.sim.phase = 'defeat';
      s.sim.tide = 4;
      s.sim.kills = 35;
      s.hasSettledCurrentRun = false;
      s.lastRunSettlement = null;
      s.consumeSimEvents([
        { type: 'run_end', tick: 500, outcome: 'defeat', finalTide: 4, kills: 35, score: 1200 },
      ]);
      scene.update(500, 16.67);
      s.renderOverlays();
      expect(scene.getMetaStore().getLastSaveResult().ok).toBe(false);
      expect(s.settlementBreakdownLabel.text).toContain('存档写入失败');

      blockBackup = false;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      s.renderOverlays();
      expect(scene.getMetaStore().getLastSaveResult()).toEqual({ ok: true });
      expect(s.settlementBreakdownLabel.text).not.toContain('存档写入失败');
      expect(s.settlementBreakdownLabel.text).toContain('潮次');

      s.events.emit('shutdown');
    }
  });

  it('33. [Direction #1 Pure View-Model] computeArmoryGuidanceView covers all affordability tiers, suppressors, input sanitization, and strict CJK width & preview-button clearance', () => {
    const baseInput: ArmoryGuidanceInput = {
      affordableTurrets: 0,
      affordableCards: 0,
      affordableBonuses: 0,
      isTouchMode: false,
      isFromEndScreen: true,
      midRunChanged: false,
      activeMidRunProgress: false,
      saveFailed: false,
      devCardsReadOnly: false,
    };

    // A. 0 Ash default states (touch, desktop end-screen, desktop active mid-run, desktop fresh mid-run)
    const zeroTouch = computeArmoryGuidanceView({ ...baseInput, isTouchMode: true });
    expect(zeroTouch).toEqual({
      hasActionableGuidance: false,
      affordableTotal: 0,
      defaultNotice: '轻点炮型装配或试射 · 轻点解锁规则卡与改装',
      noticeIsHighlighted: false,
      turretsHeaderText: '炮型装配 / 解锁（轻点切换或解锁）',
      turretsHeaderColor: '#93c5fd',
      cardsHeaderText: '进阶规则卡（解锁后加入局内三选一卡池）',
      cardsHeaderColor: '#7cc7e8',
      bonusesHeaderText: '永久改装（等级上限封顶）',
      bonusesHeaderColor: '#8fb88a',
    });

    const zeroDesktopEnd = computeArmoryGuidanceView(baseInput);
    expect(zeroDesktopEnd).toEqual({
      hasActionableGuidance: false,
      affordableTotal: 0,
      defaultNotice: '1-6/点击装炮 · 点击解锁规则卡与改装 · [Enter / Space / H] 出击',
      noticeIsHighlighted: false,
      turretsHeaderText: '炮型装配 / 解锁（数字键 1-6 或点击）',
      turretsHeaderColor: '#93c5fd',
      cardsHeaderText: '进阶规则卡（解锁后加入局内三选一卡池）',
      cardsHeaderColor: '#7cc7e8',
      bonusesHeaderText: '永久改装（等级上限封顶）',
      bonusesHeaderColor: '#8fb88a',
    });

    const zeroDesktopMidActive = computeArmoryGuidanceView({
      ...baseInput,
      isFromEndScreen: false,
      activeMidRunProgress: true,
    });
    expect(zeroDesktopMidActive.hasActionableGuidance).toBe(false);
    expect(zeroDesktopMidActive.defaultNotice).toBe('点击或按 1-6 装配炮型 · [Esc] / [H] 返回战斗');

    const zeroDesktopMidFresh = computeArmoryGuidanceView({
      ...baseInput,
      isFromEndScreen: false,
      activeMidRunProgress: false,
    });
    expect(zeroDesktopMidFresh.hasActionableGuidance).toBe(false);
    expect(zeroDesktopMidFresh.defaultNotice).toBe(
      '1-6/点击装炮 · [Enter / Space] 出击 · [Esc] / [H] 返回',
    );

    // B. Signature Run-1 20 Ash bonuses-only (2 affordable bonuses) across touch, desktop end-screen, desktop mid-run
    const bonusesTouch = computeArmoryGuidanceView({
      ...baseInput,
      affordableBonuses: 2,
      isTouchMode: true,
    });
    expect(bonusesTouch).toEqual({
      hasActionableGuidance: true,
      affordableTotal: 2,
      defaultNotice: '▼ 下方永久改装可解锁 2 项 · 轻点金框强化',
      noticeIsHighlighted: true,
      turretsHeaderText: '炮型装配 / 解锁（轻点切换或解锁）',
      turretsHeaderColor: '#93c5fd',
      cardsHeaderText: '进阶规则卡（解锁后加入局内三选一卡池）',
      cardsHeaderColor: '#7cc7e8',
      bonusesHeaderText: '▼ 永久改装 · 可解锁 2 项（轻点金框）',
      bonusesHeaderColor: '#fbbf24',
    });

    const bonusesDesktopEnd = computeArmoryGuidanceView({
      ...baseInput,
      affordableBonuses: 2,
      isTouchMode: false,
      isFromEndScreen: true,
    });
    expect(bonusesDesktopEnd.hasActionableGuidance).toBe(true);
    expect(bonusesDesktopEnd.noticeIsHighlighted).toBe(true);
    expect(bonusesDesktopEnd.defaultNotice).toBe(
      '▼ 下方永久改装可解锁 2 项 · [Enter / Space / H] 出击',
    );
    expect(bonusesDesktopEnd.bonusesHeaderText).toBe('▼ 永久改装 · 可解锁 2 项（点击金框）');
    expect(bonusesDesktopEnd.bonusesHeaderColor).toBe('#fbbf24');

    const bonusesDesktopMid = computeArmoryGuidanceView({
      ...baseInput,
      affordableBonuses: 2,
      isTouchMode: false,
      isFromEndScreen: false,
      activeMidRunProgress: true,
    });
    expect(bonusesDesktopMid.defaultNotice).toBe('▼ 下方永久改装可解锁 2 项 · [Esc] / [H] 返回');

    // C. 65 Ash cards + bonuses AND cards-only (0 turrets)
    const cardsAndBonusesTouch = computeArmoryGuidanceView({
      ...baseInput,
      affordableCards: 1,
      affordableBonuses: 4,
      isTouchMode: true,
    });
    expect(cardsAndBonusesTouch.hasActionableGuidance).toBe(true);
    expect(cardsAndBonusesTouch.affordableTotal).toBe(5);
    expect(cardsAndBonusesTouch.defaultNotice).toBe('▼ 下方规则卡 1 项 · 改装 4 项可解锁 · 轻点金框');
    expect(cardsAndBonusesTouch.cardsHeaderText).toBe('★ 进阶规则卡 · 可解锁 1 项（入局内卡池）');
    expect(cardsAndBonusesTouch.cardsHeaderColor).toBe('#fbbf24');
    expect(cardsAndBonusesTouch.bonusesHeaderText).toBe('▼ 永久改装 · 可解锁 4 项（轻点金框）');
    expect(cardsAndBonusesTouch.bonusesHeaderColor).toBe('#fbbf24');
    expect(cardsAndBonusesTouch.turretsHeaderColor).toBe('#93c5fd');

    const cardsOnlyTouch = computeArmoryGuidanceView({
      ...baseInput,
      affordableCards: 2,
      affordableBonuses: 0,
      isTouchMode: true,
    });
    expect(cardsOnlyTouch.defaultNotice).toBe('▼ 下方规则卡可解锁 2 项 · 轻点金框解锁');
    expect(cardsOnlyTouch.cardsHeaderColor).toBe('#fbbf24');
    expect(cardsOnlyTouch.bonusesHeaderColor).toBe('#8fb88a');

    const cardsDesktopEnd = computeArmoryGuidanceView({
      ...baseInput,
      affordableCards: 1,
      affordableBonuses: 4,
      isTouchMode: false,
      isFromEndScreen: true,
    });
    expect(cardsDesktopEnd.defaultNotice).toBe('▼ 规则卡/改装可解锁 5 项 · [Enter / Space / H] 出击');

    const cardsDesktopMid = computeArmoryGuidanceView({
      ...baseInput,
      affordableCards: 1,
      affordableBonuses: 4,
      isTouchMode: false,
      isFromEndScreen: false,
    });
    expect(cardsDesktopMid.defaultNotice).toBe('▼ 规则卡/改装可解锁 5 项 · [Esc] / [H] 返回');

    // D. 100+ Ash turrets + cards + bonuses
    const turretsTouch = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: 1,
      affordableCards: 4,
      affordableBonuses: 4,
      isTouchMode: true,
    });
    expect(turretsTouch.hasActionableGuidance).toBe(true);
    expect(turretsTouch.affordableTotal).toBe(9);
    expect(turretsTouch.defaultNotice).toBe('★ 可解锁 9 项新武装（含 1 门新炮）· 轻点金框');
    expect(turretsTouch.turretsHeaderText).toBe('★ 炮型装配 · 可解锁 1 门');
    expect(turretsTouch.turretsHeaderColor).toBe('#fbbf24');
    expect(turretsTouch.cardsHeaderColor).toBe('#fbbf24');
    expect(turretsTouch.bonusesHeaderColor).toBe('#fbbf24');

    const turretsDesktopEnd = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: 5,
      affordableCards: 4,
      affordableBonuses: 4,
      isTouchMode: false,
      isFromEndScreen: true,
    });
    expect(turretsDesktopEnd.affordableTotal).toBe(13);
    expect(turretsDesktopEnd.defaultNotice).toBe('★ 可解锁 13 项新武装 · [Enter / Space / H] 出击');
    expect(turretsDesktopEnd.turretsHeaderText).toBe('★ 炮型装配（1-6 · 可解锁 5 门）');
    expect(turretsDesktopEnd.turretsHeaderColor).toBe('#fbbf24');

    const turretsDesktopMid = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: 2,
      affordableCards: 2,
      affordableBonuses: 4,
      isTouchMode: false,
      isFromEndScreen: false,
    });
    expect(turretsDesktopMid.defaultNotice).toBe('★ 可解锁 8 项新武装 · [Esc] / [H] 返回');

    // E. devCardsReadOnly suppression zeroes effective counts and suppresses all gold highlights
    const devSuppressed = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: 5,
      affordableCards: 4,
      affordableBonuses: 4,
      isTouchMode: true,
      devCardsReadOnly: true,
    });
    expect(devSuppressed).toEqual(zeroTouch);

    // F. saveFailed & midRunChanged suppression preserve exact legacy default notices & calm headers
    const saveFailedView = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: 2,
      affordableCards: 2,
      affordableBonuses: 4,
      saveFailed: true,
    });
    expect(saveFailedView.hasActionableGuidance).toBe(false);
    expect(saveFailedView.noticeIsHighlighted).toBe(false);
    expect(saveFailedView.defaultNotice).toBe('存档写入失败（可能处于无痕模式或空间不足）');
    expect(saveFailedView.turretsHeaderColor).toBe('#93c5fd');
    expect(saveFailedView.cardsHeaderColor).toBe('#7cc7e8');
    expect(saveFailedView.bonusesHeaderColor).toBe('#8fb88a');

    const midRunChangedTouch = computeArmoryGuidanceView({
      ...baseInput,
      affordableBonuses: 3,
      isTouchMode: true,
      isFromEndScreen: false,
      midRunChanged: true,
    });
    expect(midRunChangedTouch.hasActionableGuidance).toBe(false);
    expect(midRunChangedTouch.noticeIsHighlighted).toBe(false);
    expect(midRunChangedTouch.defaultNotice).toBe('新装备/改装将于下局生效 · 轻点返回战斗');
    expect(midRunChangedTouch.bonusesHeaderColor).toBe('#8fb88a');

    const midRunChangedDesktop = computeArmoryGuidanceView({
      ...baseInput,
      affordableBonuses: 3,
      isTouchMode: false,
      isFromEndScreen: false,
      midRunChanged: true,
    });
    expect(midRunChangedDesktop.hasActionableGuidance).toBe(false);
    expect(midRunChangedDesktop.defaultNotice).toBe('新装备/改装将于下局生效 · [Esc] / [H] 返回战斗');

    // G. Negative / NaN / Infinity / fractional count sanitization
    const sanitized = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: -3,
      affordableCards: Number.NaN,
      affordableBonuses: Number.POSITIVE_INFINITY,
    });
    expect(sanitized.affordableTotal).toBe(0);
    expect(sanitized.hasActionableGuidance).toBe(false);

    const floored = computeArmoryGuidanceView({
      ...baseInput,
      affordableTurrets: 0,
      affordableCards: 0,
      affordableBonuses: 2.9,
      isTouchMode: true,
    });
    expect(floored.affordableTotal).toBe(2);
    expect(floored.defaultNotice).toBe('▼ 下方永久改装可解锁 2 项 · 轻点金框强化');

    // H. Exhaustive CJK width (<= 410px), desktop key-hint invariants, & header clearances across all branches
    const cases: ReadonlyArray<ArmoryGuidanceInput> = [
      { ...baseInput, affordableBonuses: 4, isTouchMode: true },
      { ...baseInput, affordableBonuses: 4, isTouchMode: false, isFromEndScreen: true },
      { ...baseInput, affordableBonuses: 4, isTouchMode: false, isFromEndScreen: false },
      { ...baseInput, affordableCards: 4, affordableBonuses: 4, isTouchMode: true },
      { ...baseInput, affordableCards: 4, affordableBonuses: 0, isTouchMode: true },
      { ...baseInput, affordableCards: 4, affordableBonuses: 4, isTouchMode: false, isFromEndScreen: true },
      { ...baseInput, affordableCards: 4, affordableBonuses: 4, isTouchMode: false, isFromEndScreen: false },
      { ...baseInput, affordableTurrets: 5, affordableCards: 4, affordableBonuses: 4, isTouchMode: true },
      { ...baseInput, affordableTurrets: 5, affordableCards: 4, affordableBonuses: 4, isTouchMode: false, isFromEndScreen: true },
      { ...baseInput, affordableTurrets: 5, affordableCards: 4, affordableBonuses: 4, isTouchMode: false, isFromEndScreen: false },
    ];
    for (const c of cases) {
      const v = computeArmoryGuidanceView(c);
      expect(estimateCjk12PxWidth(v.defaultNotice), `notice <= 410px: ${v.defaultNotice}`).toBeLessThanOrEqual(410);
      if (!c.isTouchMode && c.isFromEndScreen) {
        expect(v.defaultNotice).toContain('[Enter / Space / H] 出击');
      }
      if (!c.isTouchMode && !c.isFromEndScreen) {
        expect(v.defaultNotice).toContain('[H] 返回');
      }
      const turretHeader13Px = estimateCjk12PxWidth(v.turretsHeaderText) * (13 / 12);
      expect(32 + turretHeader13Px, `turret header clears ARMORY_PREVIEW_BTN - 40: ${v.turretsHeaderText}`).toBeLessThan(
        ARMORY_PREVIEW_BTN.x - 40,
      );
      expect(estimateCjk12PxWidth(v.cardsHeaderText) * (13 / 12)).toBeLessThanOrEqual(476);
      expect(estimateCjk12PxWidth(v.bonusesHeaderText) * (13 / 12)).toBeLessThanOrEqual(476);
    }
  });

  it('34. [Direction #1 Live Armory Spotlight] Run-1 defeat (20 Ash) touch spotlight -> 20->0 Ash purchase clears gold to sole 出击 CTA -> 100 Ash all-section spotlight -> ?cards=all suppression -> strict WCAG & 0 idle redraws', () => {
    type GuidanceSceneAccess = SceneTestAccess & {
      armoryNotice: string;
      armorySectionTurrets: { x: number; text: string; visible: boolean; style: { color: string } };
      armorySectionCards: { x: number; text: string; visible: boolean; style: { color: string } };
      armorySectionBonuses: { x: number; text: string; visible: boolean; style: { color: string } };
      armoryTurretSlots: Array<{
        titleText: { x: number; text: string; visible: boolean; style: { color: string } };
        subText: { x: number; text: string; visible: boolean; style: { color: string } };
      }>;
      armoryBonusSlots: Array<{
        titleText: { x: number; text: string; visible: boolean; style: { color: string } };
        subText: { x: number; text: string; visible: boolean; style: { color: string } };
      }>;
      getArmoryTurretSlotRect: (i: number) => { x: number; y: number; w: number; h: number };
      getArmoryCardSlotRect: (i: number) => { x: number; y: number; w: number; h: number };
      getArmoryBonusSlotRect: (i: number) => { x: number; y: number; w: number; h: number };
    };

    const hasWarmAmberTile = (
      gfx: SceneTestAccess['overlayGfx'],
      rect: { x: number; y: number; w: number; h: number },
    ): boolean => {
      const hasFill = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === rect.h &&
          r.color === 0x221b11 &&
          Math.abs(r.alpha - 0.98) < 1e-3,
      );
      const has2PxTopBorder = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === 2 &&
          r.color === 0xf59e0b &&
          r.alpha === 1,
      );
      const hasLeftAccentBar = gfx.fillRects.some(
        (r) =>
          r.x === rect.x + 2 &&
          r.y === rect.y + 2 &&
          r.w === 3 &&
          r.h === rect.h - 4 &&
          r.color === 0xfbbf24 &&
          r.alpha === 1,
      );
      return hasFill && has2PxTopBorder && hasLeftAccentBar;
    };

    const touchTap = (sc: SceneTestAccess, x: number, y: number, id = 1): void => {
      sc.input.emit('pointerdown', {
        id,
        x,
        y,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      sc.input.emit('pointerup', {
        id,
        x,
        y,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    // --- Part A: Run-1 T4 defeat yielding exact 20 Ash (16 tide + 4 kill) in touch mode ---
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 0 });
    scene.create();
    const s = scene as unknown as GuidanceSceneAccess;

    // Activate touch mode cleanly
    touchTap(s, 270, 480, 1);

    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      // tide 4 defeat: rawTideAsh = (4-1)*4 + 4 = 16; kills 100 -> killAsh = 4 -> exact 20 Ash
      { type: 'run_end', tick: 420, outcome: 'defeat', finalTide: 4, kills: 100, score: 1100 },
    ]);
    expect(scene.getMetaStore().getState().ash).toBe(20);
    advanceMs(scene, 950, 50);

    // Tap Settlement primary CTA ("前往军械库") -> opens Armory with 240ms lock
    touchTap(s, 270, 580, 2);
    expect(s.armoryOpen).toBe(true);
    advanceMs(scene, 260, 50);
    s.renderOverlays();

    // Notice & Section headers: bonuses-only gold guidance, turrets & cards calm
    expect(s.armoryNoticeLabel.text).toBe('▼ 下方永久改装可解锁 2 项 · 轻点金框强化');
    expect(s.armoryNoticeLabel.style.color).toBe('#fbbf24');
    expect(estimateCjk12PxWidth(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(410);
    expect(s.armorySectionTurrets.text).toBe('炮型装配 / 解锁（轻点切换或解锁）');
    expect(s.armorySectionTurrets.style.color).toBe('#93c5fd');
    expect(s.armorySectionCards.text).toBe('进阶规则卡（解锁后加入局内三选一卡池）');
    expect(s.armorySectionCards.style.color).toBe('#7cc7e8');
    expect(s.armorySectionBonuses.text).toBe('▼ 永久改装 · 可解锁 2 项（轻点金框）');
    expect(s.armorySectionBonuses.style.color).toBe('#fbbf24');

    // Exact 2 affordable Lv.1 bonuses (slot 0 壁垒补强 20 Ash, slot 2 散热歧管 20 Ash) spotlighted in warm amber + 2px border + 3px left accent bar
    for (const idx of [0, 2]) {
      const rect = s.getArmoryBonusSlotRect(idx);
      expect(hasWarmAmberTile(s.overlayGfx, rect), `bonus slot ${idx} has warm amber spotlight`).toBe(true);
      expect(s.armoryBonusSlots[idx]!.titleText.x - (rect.x + 5)).toBe(5); // crisp 5px clearance past accent bar
      expect(s.armoryBonusSlots[idx]!.titleText.style.color).toBe('#fef3c7');
      expect(s.armoryBonusSlots[idx]!.subText.style.color).toBe('#fbbf24');
    }

    // 2 unaffordable bonuses (slot 1 膛线定标 22 Ash, slot 3 灰烬收集器 25 Ash), 4 locked cards, & 5 locked turrets recessed to #94a3b8
    for (const idx of [1, 3]) {
      const rect = s.getArmoryBonusSlotRect(idx);
      expect(hasWarmAmberTile(s.overlayGfx, rect), `unaffordable bonus ${idx} not amber`).toBe(false);
      expect(s.armoryBonusSlots[idx]!.titleText.style.color).toBe('#94a3b8');
      expect(s.armoryBonusSlots[idx]!.subText.style.color).toBe('#94a3b8');
    }
    for (let i = 0; i < 4; i += 1) {
      const rect = s.getArmoryCardSlotRect(i);
      expect(hasWarmAmberTile(s.overlayGfx, rect), `unaffordable card ${i} not amber`).toBe(false);
      expect(s.armoryCardSlots[i]!.titleText.style.color).toBe('#94a3b8');
      expect(s.armoryCardSlots[i]!.subText.style.color).toBe('#94a3b8');
    }
    expect(s.armoryTurretSlots[0]!.titleText.style.color).toBe('#fef3c7'); // equipped starter stays bright
    for (let i = 1; i < 6; i += 1) {
      const rect = s.getArmoryTurretSlotRect(i);
      expect(hasWarmAmberTile(s.overlayGfx, rect), `unaffordable turret ${i} not amber`).toBe(false);
      expect(s.armoryTurretSlots[i]!.titleText.style.color).toBe('#94a3b8');
      expect(s.armoryTurretSlots[i]!.subText.style.color).toBe('#94a3b8');
    }

    // Zero-earcut & strict WCAG 1.4.3 (>= 4.5:1) / 1.4.11 (>= 3.0:1) verification
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(contrastRatioHex(cssHexToInt('#fbbf24'), 1, 0x11151d)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(cssHexToInt('#fef3c7'), 1, 0x221b11)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(cssHexToInt('#fbbf24'), 1, 0x221b11)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(cssHexToInt('#94a3b8'), 1, 0x12161f)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(cssHexToInt('#94a3b8'), 1, 0x131720)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(cssHexToInt('#94a3b8'), 1, 0x141922)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(0xf59e0b, 1, 0x11151d)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(0xfbbf24, 1, 0x221b11)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(0x64748b, 1, 0x11151d)).toBeGreaterThanOrEqual(3.0);

    // Idle Armory frames perform 0 redraws
    const idleClearsBefore = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(2000 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(idleClearsBefore);

    // --- Part B: Purchasing 壁垒补强 Lv.1 (20 -> 0 Ash) clears all gold tile accents & restores calm headers so 出击 is the sole gold CTA ---
    const bonus0Rect = s.getArmoryBonusSlotRect(0);
    touchTap(s, bonus0Rect.x + bonus0Rect.w * 0.5, bonus0Rect.y + bonus0Rect.h * 0.5, 3);
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
    expect(scene.getMetaStore().getState().ash).toBe(0);
    s.renderOverlays();

    // Immediately after purchase: calm default section headers, celebratory emerald #6ee7b7 purchase notice, zero warm-amber tiles & zero accent bars
    expect(s.armorySectionBonuses.text).toBe('永久改装（等级上限封顶）');
    expect(s.armorySectionBonuses.style.color).toBe('#8fb88a');
    expect(s.armoryNoticeLabel.text).toContain('已强化 壁垒补强 至 Lv.1');
    expect(s.armoryNoticeLabel.text).toContain('轻点「出击」开战');
    expect(s.armoryNoticeLabel.style.color).toBe('#6ee7b7');
    expect(s.overlayGfx.fillRects.some((r) => r.color === 0x221b11)).toBe(false);
    expect(s.overlayGfx.fillRects.some((r) => r.color === 0xfbbf24 && r.w === 3)).toBe(false);

    // Advance past 420ms celebratory unlock pulse -> 出击 CTA (y=788) is the SOLE 0xf59e0b gold element on screen!
    advanceMs(scene, 500, 50);
    s.renderOverlays();
    const amberRectsAfterPulse = s.overlayGfx.fillRects.filter((r) => r.color === 0xf59e0b);
    expect(amberRectsAfterPulse.length).toBe(1);
    expect(amberRectsAfterPulse[0]).toMatchObject({ x: 90, y: 788, w: 360, h: 48 });

    const clearsAfterPurchase = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(4000 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(clearsAfterPurchase);

    // Clearing notice at 0 Ash surfaces calm next-milestone + try-before-you-buy touch notice in #cbd5e1
    s.armoryNotice = '';
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe('距「散热歧管」还差 20 灰烬 · 轻点未解锁炮型试射');
    expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');

    // --- Part C: High Ash (100 Ash) highlights affordable turret + cards + bonuses across ALL 3 sections ---
    scene.getMetaStore().resetForTesting({ ash: 100 });
    s.armoryNotice = '';
    s.renderOverlays();
    expect(s.armoryNoticeLabel.style.color).toBe('#fbbf24');
    expect(s.armorySectionTurrets.text).toBe('★ 炮型装配 · 可解锁 1 门');
    expect(s.armorySectionTurrets.style.color).toBe('#fbbf24');
    expect(s.armorySectionCards.text).toBe('★ 进阶规则卡 · 可解锁 4 项（入局内卡池）');
    expect(s.armorySectionCards.style.color).toBe('#fbbf24');
    expect(s.armorySectionBonuses.text).toBe('▼ 永久改装 · 可解锁 4 项（轻点金框）');
    expect(s.armorySectionBonuses.style.color).toBe('#fbbf24');
    expect(hasWarmAmberTile(s.overlayGfx, s.getArmoryTurretSlotRect(1))).toBe(true); // 断脊 (80 Ash)
    expect(s.armoryTurretSlots[1]!.titleText.style.color).toBe('#fef3c7');
    expect(hasWarmAmberTile(s.overlayGfx, s.getArmoryTurretSlotRect(2))).toBe(false); // 裂口 (120 Ash)
    expect(s.armoryTurretSlots[2]!.titleText.style.color).toBe('#94a3b8');
    for (let i = 0; i < 4; i += 1) {
      expect(hasWarmAmberTile(s.overlayGfx, s.getArmoryCardSlotRect(i))).toBe(true);
      expect(s.armoryCardSlots[i]!.titleText.style.color).toBe('#fef3c7');
    }
    for (let i = 0; i < 4; i += 1) {
      expect(hasWarmAmberTile(s.overlayGfx, s.getArmoryBonusSlotRect(i))).toBe(true);
      expect(s.armoryBonusSlots[i]!.titleText.style.color).toBe('#fef3c7');
    }

    s.events.emit('shutdown');

    // --- Part D: ?cards=all (devCardsReadOnly) suppresses ALL gold actionable guidance & spotlights even with 300 Ash ---
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    win.location.search = '?cards=all';
    try {
      saveMetaSave(win.localStorage, {
        ...createDefaultMetaSaveData(),
        ash: 300,
      });
      const devScene = new AshtideScene();
      devScene.create();
      const ds = devScene as unknown as GuidanceSceneAccess;

      ds.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(ds.armoryOpen).toBe(true);
      ds.renderOverlays();

      expect(ds.armoryNoticeLabel.style.color).toBe('#cbd5e1');
      expect(ds.armoryNoticeLabel.text).toBe('1-6/点击装炮 · [Enter / Space] 出击 · [Esc] / [H] 返回');
      expect(ds.armorySectionTurrets.text).toBe('炮型装配 / 解锁（数字键 1-6 或点击）');
      expect(ds.armorySectionTurrets.style.color).toBe('#93c5fd');
      expect(ds.armorySectionCards.text).toBe('进阶规则卡（解锁后加入局内三选一卡池）');
      expect(ds.armorySectionCards.style.color).toBe('#7cc7e8');
      expect(ds.armorySectionBonuses.text).toBe('永久改装（等级上限封顶）');
      expect(ds.armorySectionBonuses.style.color).toBe('#8fb88a');

      // Zero warm-amber tiles, zero left accent bars, all locked/non-maxed titles & subtexts recessed to #94a3b8
      expect(ds.overlayGfx.fillRects.some((r) => r.color === 0x221b11)).toBe(false);
      expect(ds.overlayGfx.fillRects.some((r) => r.color === 0xfbbf24 && r.w === 3)).toBe(false);
      for (let i = 1; i < 6; i += 1) {
        expect(ds.armoryTurretSlots[i]!.titleText.style.color).toBe('#94a3b8');
        expect(ds.armoryTurretSlots[i]!.subText.style.color).toBe('#94a3b8');
      }
      for (let i = 0; i < 4; i += 1) {
        expect(ds.armoryCardSlots[i]!.titleText.style.color).toBe('#94a3b8');
        expect(ds.armoryCardSlots[i]!.subText.style.color).toBe('#94a3b8');
        expect(ds.armoryBonusSlots[i]!.titleText.style.color).toBe('#94a3b8');
        expect(ds.armoryBonusSlots[i]!.subText.style.color).toBe('#94a3b8');
      }

      const devIdleClears = ds.overlayGfx.clearCalls;
      for (let f = 0; f < 60; f += 1) {
        devScene.update(1000 + f * 16.67, 16.67);
      }
      expect(ds.overlayGfx.clearCalls).toBe(devIdleClears);

      ds.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
    }
  });

  it('35. [Wave-10 BUG-5] 4-card compact detail panel clears Step 3 onboarding rim (>= 4px) & bottom bar (< 906), fits ALL 40+ real cards at >= 10px with 0 truncation, and ellipsis-clamps 260-char overflow stress cards cleanly', () => {
    type CompactDetailSceneAccess = SceneTestAccess & {
      upgradeInputLockMs: number;
      upgradeDetailAppliedText: string;
      upgradeSubHint: { y: number; visible: boolean };
      upgradeDetailTitle: {
        x: number;
        y: number;
        text: string;
        visible: boolean;
        fontSizePx: number;
      };
      upgradeDetailBody: {
        x: number;
        y: number;
        text: string;
        visible: boolean;
        height: number;
        fontSizePx: number;
        lineSpacing: number;
        cjkWidthScale: number;
        cjkLineHeightRatio: number;
        setTextCalls: number;
        measureTextCalls: number;
        updateTextCalls: number;
        setFontSizeCalls: number;
        setLineSpacingCalls: number;
        style: {
          wordWrap?: {
            readonly width?: number;
            readonly callback?: (text: string, textObj: unknown) => string;
          };
        };
      };
      upgradeHighlightRectScratch: { x: number; y: number; w: number; h: number };
      getUpgradeCardLayout: (choiceCount: number) => {
        readonly compact: boolean;
        readonly cardH: number;
        readonly startY: number;
        readonly gap: number;
      };
      hitTestUpgradeCard: (px: number, py: number) => number;
    };

    expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBeGreaterThanOrEqual(40);
    const allIds = new Set(ALL_IMPLEMENTED_UPGRADE_CARDS.map((c) => c.id));
    for (const keyId of [
      'survival-kinetic-bulwark-slam',
      'survival-aegis-discharge',
      'ballistics-scorch-fuel-air',
      'ballistics-ember-detonator',
    ] as const) {
      expect(allIds.has(keyId), `ALL_IMPLEMENTED_UPGRADE_CARDS contains ${keyId}`).toBe(true);
    }

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as CompactDetailSceneAccess;

    s.bannerTimerMs = 0;
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.upgradeInputLockMs = 0;

    const layout = s.getUpgradeCardLayout(4);
    expect(layout.compact).toBe(true);
    expect(layout.cardH).toBe(144);
    expect(layout.gap).toBeGreaterThanOrEqual(10);

    const makeChoice = (id: string, name: string, summary: string) => ({
      id,
      name,
      category: '规则改写',
      summary,
      kind: 'rule_card' as const,
    });

    // Seed initial 4-card compact draft with the 4 longest expansion cards and hover Card 0
    const longest4 = [
      'survival-kinetic-bulwark-slam',
      'survival-aegis-discharge',
      'ballistics-scorch-fuel-air',
      'ballistics-ember-detonator',
    ].map((id) => {
      const card = ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.id === id)!;
      return makeChoice(card.id, card.name, card.ruleHook.ruleChangeSummary);
    });
    s.sim.upgradeChoices = longest4;

    // Verify 100% SSOT consistency between compact rendering geometry and hitTestUpgradeCard
    for (let i = 0; i < 4; i += 1) {
      const cardY = layout.startY + i * (layout.cardH + layout.gap);
      expect(s.hitTestUpgradeCard(270, cardY + 2), `compact card ${i} top hit`).toBe(i);
      expect(
        s.hitTestUpgradeCard(270, cardY + layout.cardH - 2),
        `compact card ${i} bottom hit`,
      ).toBe(i);
      if (i < 3) {
        expect(
          s.hitTestUpgradeCard(270, cardY + layout.cardH + layout.gap * 0.5),
          `inter-card gap ${i}->${i + 1} misses`,
        ).toBe(-1);
      }
    }

    s.aimX = 270;
    s.aimY = layout.startY + layout.cardH * 0.5;
    s.renderOverlays();

    // Verify Step 3 onboarding rim is active, clears upgradeSubHint (y=186, 15px), and clears compact detail panel by >= 4px
    const rim = s.upgradeHighlightRectScratch;
    const expectedTotalH = 4 * layout.cardH + 3 * layout.gap;
    expect(rim.y).toBe(layout.startY - 4);
    expect(rim.h).toBe(expectedTotalH + 8);
    expect(
      rim.y,
      'Step 3 highlight top clears upgradeSubHint (y=186, 15px at 1.32x)',
    ).toBeGreaterThan(s.upgradeSubHint.y + 15 * 1.32 * 0.5);

    const panelRect = s.overlayGfx.fillRects.find(
      (r) => r.x === 48 && r.w === 444 && r.color === 0x0d121a && r.y >= 750,
    );
    expect(panelRect, 'compact detail panel background rendered').toBeDefined();
    const panelY = panelRect!.y;
    const panelH = panelRect!.h;
    const panelBottom = panelY + panelH;
    const rimBottom = rim.y + rim.h;

    expect(
      panelY - rimBottom,
      `compact detail panel top (${panelY}) must clear Step 3 rim bottom (${rimBottom}) by >= 4px`,
    ).toBeGreaterThanOrEqual(4);
    expect(
      panelBottom,
      `compact detail panel bottom (${panelBottom}) must stay <= 902 and well above BOTTOM_BAR_TOP_Y (906)`,
    ).toBeLessThanOrEqual(902);
    expect(906 - panelBottom).toBeGreaterThanOrEqual(4);
    expect(s.upgradeDetailTitle.y).toBeGreaterThan(820);
    expect(s.upgradeDetailTitle.y - 12.5 * 0.5).toBeGreaterThan(panelY + 1.5);
    expect(s.upgradeDetailBody.y).toBeGreaterThan(s.upgradeDetailTitle.y + 12.5 * 0.5);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);

    // Exhaustively verify ALL 35 implemented cards under both standard 1.32x CJK metrics
    // and realistic Windows YaHei 1.45x line height (including 1.15x wider glyph width)
    const metricProfiles: ReadonlyArray<{
      readonly label: string;
      readonly cjkLineHeightRatio: number;
      readonly cjkWidthScale: number;
    }> = [
      { label: '1.32x/1.00w', cjkLineHeightRatio: 1.32, cjkWidthScale: 1.0 },
      { label: '1.45x/1.15w', cjkLineHeightRatio: 1.45, cjkWidthScale: 1.15 },
    ];
    for (const profile of metricProfiles) {
      s.upgradeDetailBody.cjkLineHeightRatio = profile.cjkLineHeightRatio;
      s.upgradeDetailBody.cjkWidthScale = profile.cjkWidthScale;

      for (let baseIdx = 0; baseIdx < ALL_IMPLEMENTED_UPGRADE_CARDS.length; baseIdx += 4) {
        const batch = Array.from({ length: 4 }, (_, slotIdx) => {
          const card =
            ALL_IMPLEMENTED_UPGRADE_CARDS[
              (baseIdx + slotIdx) % ALL_IMPLEMENTED_UPGRADE_CARDS.length
            ]!;
          return makeChoice(card.id, card.name, card.ruleHook.ruleChangeSummary);
        });
        s.sim.upgradeChoices = batch;

        for (let slotIdx = 0; slotIdx < 4; slotIdx += 1) {
          const choice = batch[slotIdx]!;
          const meta = getCardVisualMeta(choice.id)!;
          expect(meta, `${choice.id} has visual meta`).toBeDefined();

          const cardY = layout.startY + slotIdx * (layout.cardH + layout.gap);
          s.upgradeDetailAppliedText = '';
          s.aimX = 270;
          s.aimY = cardY + layout.cardH * 0.5;
          s.renderOverlays();

          expect(s.upgradeDetailTitle.visible, `${profile.label} ${choice.id} title visible`).toBe(true);
          expect(s.upgradeDetailBody.visible, `${profile.label} ${choice.id} body visible`).toBe(true);
          expect(
            s.upgradeDetailBody.text,
            `${profile.label} ${choice.id} must NOT truncate real card detailSummary`,
          ).toBe(meta.detailSummary);
          expect(s.upgradeDetailBody.text.endsWith('…')).toBe(false);
          expect(
            s.upgradeDetailBody.fontSizePx,
            `${profile.label} ${choice.id} keeps readable >= 10px font`,
          ).toBeGreaterThanOrEqual(10);
          expect(
            s.upgradeDetailBody.y + s.upgradeDetailBody.height,
            `${profile.label} ${choice.id} fits inside compact detail bottom safe margin (${panelBottom - 5})`,
          ).toBeLessThanOrEqual(panelBottom - 5 + 1e-4);
        }
      }
    }

    // Synthetic 260-char overflow stress card: defensive ellipsis guard clamps strictly inside panelBottom - 5
    const syntheticId = 'synthetic-wave10-overflow-stress';
    const syntheticSummary =
      '开潮保底 14 护罩并跨潮保留（单持上限 24、搭泄压罩上限 36）· 低档每 2 击蓄 4 盾且单潮铸盾封顶 36 · 高档耗 6 盾启 0.4 秒超压重轰并附带 132% 伤、+18% 破甲与强震退 · 命中已预热焦区触发油气爆燃，对半径 145% 内目标造成剩余灼烧 165%+34 伤害与 50% 破甲，同目标受爆间隔 0.25 秒 · 过载连击两怪拴 5 秒痛链传导 50% 直伤，并在吸伤满 14 或护罩碎裂时放出半圆反震波（基础 65 + 1.2×吸伤，吸伤封顶 48，45% 破甲），附加高热卸压急冻锥与双哨近防测试超长文案防溢出保护条款。';
    expect(syntheticSummary.length).toBeGreaterThanOrEqual(260);

    const mutableMetaMap = CARD_VISUAL_META_BY_ID as Record<string, CardVisualMeta>;
    s.upgradeDetailBody.cjkLineHeightRatio = 1.32;
    s.upgradeDetailBody.cjkWidthScale = 1.0;
    try {
      mutableMetaMap[syntheticId] = {
        archetype: 'shield',
        rarity: 'relic',
        oneLiner: '超长压力测试',
        cardSummary: '超长详情溢出压力测试卡片。',
        detailSummary: syntheticSummary,
        synergyPartnerIds: [],
      };
      s.sim.upgradeChoices = [
        makeChoice(syntheticId, '超压溢出压测卡', syntheticSummary),
        longest4[1]!,
        longest4[2]!,
        longest4[3]!,
      ];
      s.upgradeDetailAppliedText = '';
      s.aimX = 270;
      s.aimY = layout.startY + layout.cardH * 0.5;
      s.renderOverlays();

      expect(s.upgradeDetailBody.visible).toBe(true);
      expect(s.upgradeDetailBody.fontSizePx).toBe(9);
      expect(s.upgradeDetailBody.text.endsWith('…')).toBe(true);
      expect(/[，、；：·（《【「]…$/.test(s.upgradeDetailBody.text)).toBe(false);
      expect(s.upgradeDetailBody.text.length).toBeGreaterThan(20);
      expect(s.upgradeDetailBody.text.length).toBeLessThan(syntheticSummary.length);
      expect(
        s.upgradeDetailBody.y + s.upgradeDetailBody.height,
        `synthetic 260-char stress summary must clamp <= ${panelBottom - 5}`,
      ).toBeLessThanOrEqual(panelBottom - 5 + 1e-4);

      // Subsequent animated frame (advancing visualTimeMs so renderUpgradeOverlay actually redraws)
      // performs 0 extra setText calls on the cached truncated detail text AND 0 card summary wrap/metrics recomputes!
      const clearCallsBeforeRedraw = s.overlayGfx.clearCalls;
      const setTextCallsAfterFit = s.upgradeDetailBody.setTextCalls;
      const measureSpy = vi.spyOn(
        s as unknown as { measureWrappedTextHeight: (...args: unknown[]) => number },
        'measureWrappedTextHeight',
      );
      const metricsSpy = vi.spyOn(
        s as unknown as { resolvePhaserTextMetrics: (...args: unknown[]) => unknown },
        'resolvePhaserTextMetrics',
      );
      try {
        (s as unknown as { visualTimeMs: number }).visualTimeMs += 200;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBeGreaterThan(clearCallsBeforeRedraw);
        expect(s.upgradeDetailBody.setTextCalls).toBe(setTextCallsAfterFit);
        // [Audit-1080066 · P2-2 / P2-3] 12Hz relic sheen redraw must perform 0 UpgradeCardSlot summary wrap/metrics calls
        expect(measureSpy).toHaveBeenCalledTimes(0);
        expect(metricsSpy).toHaveBeenCalledTimes(0);

        // Calling resetUpgradeOverlayCache() invalidates summaryAppliedText/Compact -> next render recomputes all 4 slots
        (s as unknown as { resetUpgradeOverlayCache: () => void }).resetUpgradeOverlayCache();
        s.renderOverlays();
        expect(measureSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
        measureSpy.mockClear();
        metricsSpy.mockClear();

        // Next 12Hz redraw after cache repopulation is again 0 calls
        (s as unknown as { visualTimeMs: number }).visualTimeMs += 200;
        s.renderOverlays();
        expect(measureSpy).toHaveBeenCalledTimes(0);
        expect(metricsSpy).toHaveBeenCalledTimes(0);
      } finally {
        measureSpy.mockRestore();
        metricsSpy.mockRestore();
      }

      // Switching the SAME card from 4-card compact -> 3-card standard invalidates upgradeDetailAppliedCompact & refits in taller 118px box
      const compactFlipMeasureSpy = vi.spyOn(
        s as unknown as { measureWrappedTextHeight: (...args: unknown[]) => number },
        'measureWrappedTextHeight',
      );
      try {
        s.sim.upgradeChoices = [
          makeChoice(syntheticId, '超压溢出压测卡', syntheticSummary),
          longest4[1]!,
          longest4[2]!,
        ];
        const standardLayout = s.getUpgradeCardLayout(3);
        expect(standardLayout.compact).toBe(false);
        s.aimX = 270;
        s.aimY = standardLayout.startY + standardLayout.cardH * 0.5;
        s.renderOverlays();
        expect(s.upgradeDetailBody.setTextCalls).toBeGreaterThan(setTextCallsAfterFit);
        expect(s.upgradeDetailBody.y + s.upgradeDetailBody.height).toBeLessThanOrEqual(754 + 118 - 6 + 1e-4);
        // Compact flip (4->3 cards) must recompute all 3 UpgradeCardSlot summaries
        expect(compactFlipMeasureSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
      } finally {
        compactFlipMeasureSpy.mockRestore();
      }

      // UTF-16 surrogate pair safety + double-ellipsis strip on compact 4-card overflow
      const surrogateId = 'synthetic-wave10-surrogate-overflow';
      const surrogateSummary = `${'🔥热浪连锁…'.repeat(38)}🔥终结`;
      mutableMetaMap[surrogateId] = {
        ...mutableMetaMap[syntheticId]!,
        detailSummary: surrogateSummary,
      };
      try {
        s.sim.upgradeChoices = [
          makeChoice(surrogateId, '代理对压测卡', surrogateSummary),
          longest4[1]!,
          longest4[2]!,
          longest4[3]!,
        ];
        s.aimX = 270;
        s.aimY = layout.startY + layout.cardH * 0.5;
        s.renderOverlays();
        expect(s.upgradeDetailBody.text.endsWith('…')).toBe(true);
        expect(s.upgradeDetailBody.text.endsWith('……')).toBe(false);
        expect(/[\uD800-\uDBFF]…$/.test(s.upgradeDetailBody.text)).toBe(false);
        expect(s.upgradeDetailBody.y + s.upgradeDetailBody.height).toBeLessThanOrEqual(
          panelBottom - 5 + 1e-4,
        );
        const hasLoneSurrogate = (line: string): boolean => {
          for (let i = 0; i < line.length; i += 1) {
            const code = line.charCodeAt(i);
            if (code >= 0xd800 && code <= 0xdbff) {
              const next = i + 1 < line.length ? line.charCodeAt(i + 1) : 0;
              if (next < 0xdc00 || next > 0xdfff) {
                return true;
              }
              i += 1;
            } else if (code >= 0xdc00 && code <= 0xdfff) {
              return true;
            }
          }
          return false;
        };
        const wrappedSurrogate = s.upgradeDetailBody.style.wordWrap!.callback!(
          s.upgradeDetailBody.text,
          s.upgradeDetailBody,
        );
        const wrappedSurrogateLines = wrappedSurrogate.split('\n');
        expect(wrappedSurrogateLines.length).toBeGreaterThanOrEqual(2);
        for (const wrappedLine of wrappedSurrogateLines) {
          expect(
            hasLoneSurrogate(wrappedLine),
            `wrapped line must not contain lone high/low surrogate: ${JSON.stringify(wrappedLine)}`,
          ).toBe(false);
        }
      } finally {
        delete mutableMetaMap[surrogateId];
      }
    } finally {
      delete mutableMetaMap[syntheticId];
    }

    s.events.emit('shutdown');
  });

  it('36. [Commit A2-1] wrapCjkText keeps UTF-16 surrogate pairs intact across line breaks and CJK punctuation', () => {
    type A2SurrogateSceneAccess = SceneTestAccess & {
      upgradeDetailBody: {
        fontSizePx: number;
        cjkWidthScale: number;
      };
      wrapCjkText: (text: string, textObj: unknown, maxWidth: number) => string;
    };

    const hasLoneSurrogate = (line: string): boolean => {
      for (let i = 0; i < line.length; i += 1) {
        const code = line.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = i + 1 < line.length ? line.charCodeAt(i + 1) : 0;
          if (next < 0xdc00 || next > 0xdfff) {
            return true;
          }
          i += 1;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return true;
        }
      }
      return false;
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as A2SurrogateSceneAccess;

    // CJK no-line-start punctuation glued after astral emoji ('🔥，') must never tear \uD83D\n\uDD25
    s.upgradeDetailBody.fontSizePx = 9;
    s.upgradeDetailBody.cjkWidthScale = 1;
    const punctSurrogateWrapped = s.wrapCjkText('甲乙🔥，丙', s.upgradeDetailBody, 27);
    const punctSurrogateLines = punctSurrogateWrapped.split('\n');
    expect(punctSurrogateLines).toEqual(['甲乙', '🔥，丙']);
    for (const line of punctSurrogateLines) {
      expect(hasLoneSurrogate(line)).toBe(false);
    }

    // Emoji-wider Canvas2D metrics (astral emoji 1.25em vs lone surrogate 0.6em) never split surrogate pairs
    const emojiWideMock = {
      context: {
        font: '9px EmojiTestFont',
        measureText: (str: string) => {
          let w = 0;
          for (const ch of str) {
            const cp = ch.codePointAt(0) ?? 0;
            w += cp > 0xffff ? 9 * 1.25 : cp >= 0xd800 && cp <= 0xdfff ? 9 * 0.6 : cp > 0xff ? 9 : 9 * 0.6;
          }
          return { width: w };
        },
      },
    };
    const emojiRepeat = '🔥热浪连锁…'.repeat(8);
    for (const testW of [45, 46, 47, 48, 49, 50, 51, 52]) {
      const wrapped = s.wrapCjkText(emojiRepeat, emojiWideMock, testW);
      for (const line of wrapped.split('\n')) {
        expect(hasLoneSurrogate(line), `width=${testW} must not tear surrogate: ${JSON.stringify(line)}`).toBe(false);
      }
    }

    s.events.emit('shutdown');
  });

  it('37. [Commit A2-2] wrapCjkText uses bounded <=256 cache (0 measureText on hit, font-key aware, cleared on shutdown)', () => {
    type A2CacheSceneAccess = SceneTestAccess & {
      upgradeDetailBody: {
        fontSizePx: number;
        cjkWidthScale: number;
        measureTextCalls: number;
      };
      cjkWrapCache: Map<string, string>;
      wrapCjkText: (text: string, textObj: unknown, maxWidth: number) => string;
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as A2CacheSceneAccess;

    const cacheSample = '主炮命中预热焦区触发油气爆燃并对半径145%内目标造成灼烧与破甲。';
    s.upgradeDetailBody.fontSizePx = 12.5;
    s.upgradeDetailBody.cjkWidthScale = 1;
    const measureBeforeCold = s.upgradeDetailBody.measureTextCalls;
    const wrappedCold = s.wrapCjkText(cacheSample, s.upgradeDetailBody, 200);
    expect(s.upgradeDetailBody.measureTextCalls).toBeGreaterThan(measureBeforeCold);

    // Cache hit must perform 0 ctx.measureText calls
    const measureBeforeHit = s.upgradeDetailBody.measureTextCalls;
    const wrappedHit = s.wrapCjkText(cacheSample, s.upgradeDetailBody, 200);
    expect(wrappedHit).toBe(wrappedCold);
    expect(s.upgradeDetailBody.measureTextCalls - measureBeforeHit).toBe(0);

    // Font size change must miss cache & re-measure at new width, then hit on repeat
    s.upgradeDetailBody.fontSizePx = 9;
    const measureBeforeResize = s.upgradeDetailBody.measureTextCalls;
    const wrappedSmaller = s.wrapCjkText(cacheSample, s.upgradeDetailBody, 200);
    expect(s.upgradeDetailBody.measureTextCalls).toBeGreaterThan(measureBeforeResize);
    expect(wrappedSmaller.split('\n').length).toBeLessThanOrEqual(wrappedCold.split('\n').length);
    const measureBeforeSecondHit = s.upgradeDetailBody.measureTextCalls;
    expect(s.wrapCjkText(cacheSample, s.upgradeDetailBody, 200)).toBe(wrappedSmaller);
    expect(s.upgradeDetailBody.measureTextCalls - measureBeforeSecondHit).toBe(0);

    // Bounded size <= 256 under heavy churn and cleared cleanly on shutdown
    expect(s.cjkWrapCache).toBeInstanceOf(Map);
    for (let idx = 0; idx < 300; idx += 1) {
      s.wrapCjkText(`缓存容量边界校验文本_${idx}_热浪过载`, s.upgradeDetailBody, 180);
    }
    expect(s.cjkWrapCache.size).toBeLessThanOrEqual(256);
    expect(s.cjkWrapCache.size).toBeGreaterThan(0);

    s.events.emit('shutdown');
    expect(s.cjkWrapCache.size).toBe(0);
  });

  it('38. [Commit A2-3] upgrade detail panel eliminates 3x updateText and binary-search GPU re-uploads on StubText and Phaser-faithful Text', () => {
    interface A2StubDetailBody {
      x: number;
      y: number;
      text: string;
      visible: boolean;
      height: number;
      fontSizePx: number;
      lineSpacing: number;
      cjkWidthScale: number;
      cjkLineHeightRatio: number;
      setTextCalls: number;
      measureTextCalls: number;
      updateTextCalls: number;
      setFontSizeCalls: number;
      setLineSpacingCalls: number;
      context: { measureText: (s: string) => { width: number } };
      style: {
        color: string;
        wordWrap?: {
          readonly width?: number;
          readonly callback?: (text: string, textObj: unknown) => string;
        };
      };
    }

    type A2DetailSceneAccess = SceneTestAccess & {
      upgradeInputLockMs: number;
      upgradeDetailAppliedText: string;
      upgradeDetailAppliedCompact: boolean | null;
      upgradeDetailBody: A2StubDetailBody;
      wrapCjkText: (text: string, textObj: unknown, maxWidth: number) => string;
      getUpgradeCardLayout: (choiceCount: number) => {
        readonly compact: boolean;
        readonly cardH: number;
        readonly startY: number;
        readonly gap: number;
      };
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as A2DetailSceneAccess;

    s.bannerTimerMs = 0;
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.upgradeInputLockMs = 0;
    const layout = s.getUpgradeCardLayout(4);
    expect(layout.compact).toBe(true);

    const makeChoice = (id: string, name: string, summary: string) => ({
      id,
      name,
      category: '主炮',
      summary,
      kind: 'rule_card' as const,
    });
    const realCardA = ALL_IMPLEMENTED_UPGRADE_CARDS[0]!;
    const realCardB = ALL_IMPLEMENTED_UPGRADE_CARDS[1]!;
    const realCardC = ALL_IMPLEMENTED_UPGRADE_CARDS[2]!;
    const overflowId = 'synthetic-a2-detail-spike-stress';
    const overflowSummary =
      '开潮保底 14 护罩并跨潮保留（单持上限 24、搭泄压罩上限 36）· 低档每 2 击蓄 4 盾且单潮铸盾封顶 36 · 高档耗 6 盾启 0.4 秒超压重轰并附带 132% 伤、+18% 破甲与强震退 · 命中已预热焦区触发油气爆燃，对半径 145% 内目标造成剩余灼烧 165%+34 伤害与 50% 破甲，同目标受爆间隔 0.25 秒 · 过载连击两怪拴 5 秒痛链传导 50% 直伤，并在吸伤满 14 或护罩碎裂时放出半圆反震波（基础 65 + 1.2×吸伤，吸伤封顶 48，45% 破甲），附加高热卸压急冻锥与双哨近防测试超长文案防溢出保护条款。';
    const mutableMetaMap = CARD_VISUAL_META_BY_ID as Record<string, CardVisualMeta>;
    try {
      mutableMetaMap[overflowId] = {
        archetype: 'shield',
        rarity: 'relic',
        oneLiner: 'A2单次排版验证',
        cardSummary: 'A2单次排版验证卡片。',
        detailSummary: overflowSummary,
        synergyPartnerIds: [],
      };
      s.sim.upgradeChoices = [
        makeChoice(overflowId, '超长详情单次排版压测卡', overflowSummary),
        makeChoice(realCardA.id, realCardA.name, realCardA.ruleHook.ruleChangeSummary),
        makeChoice(realCardB.id, realCardB.name, realCardB.ruleHook.ruleChangeSummary),
        makeChoice(realCardC.id, realCardC.name, realCardC.ruleHook.ruleChangeSummary),
      ];
      s.upgradeDetailBody.cjkWidthScale = 1;
      s.upgradeDetailBody.cjkLineHeightRatio = 1.32;
      s.upgradeDetailAppliedText = '';
      s.upgradeDetailAppliedCompact = null;

      // Hover overflow stress card (slot 0): shrinks 11->9 AND runs binary search ellipsis, yet commits ONCE!
      const beforeOverflowSetText = s.upgradeDetailBody.setTextCalls;
      const beforeOverflowUpdateText = s.upgradeDetailBody.updateTextCalls;
      const beforeOverflowSetFs = s.upgradeDetailBody.setFontSizeCalls;
      const beforeOverflowSetLs = s.upgradeDetailBody.setLineSpacingCalls;
      s.aimX = 270;
      s.aimY = layout.startY + layout.cardH * 0.5;
      s.renderOverlays();

      expect(s.upgradeDetailBody.fontSizePx).toBe(9);
      expect(s.upgradeDetailBody.text.endsWith('…')).toBe(true);
      expect(s.upgradeDetailBody.y + s.upgradeDetailBody.height).toBeLessThanOrEqual(815 + 87 - 5 + 1e-4);
      expect(s.upgradeDetailBody.setTextCalls - beforeOverflowSetText).toBe(1);
      expect(s.upgradeDetailBody.updateTextCalls - beforeOverflowUpdateText).toBe(1);
      expect(s.upgradeDetailBody.setFontSizeCalls - beforeOverflowSetFs).toBe(0);
      expect(s.upgradeDetailBody.setLineSpacingCalls - beforeOverflowSetLs).toBe(0);

      // Hover real card (slot 1), switch away, then hover back to slot 1: warm cache yields 0 measureText calls!
      s.aimY = layout.startY + (layout.cardH + layout.gap) * 1 + layout.cardH * 0.5;
      s.renderOverlays();
      s.aimY = layout.startY + (layout.cardH + layout.gap) * 2 + layout.cardH * 0.5;
      s.renderOverlays();

      const beforeWarmHoverMeasure = s.upgradeDetailBody.measureTextCalls;
      const beforeWarmHoverSetText = s.upgradeDetailBody.setTextCalls;
      const beforeWarmHoverUpdate = s.upgradeDetailBody.updateTextCalls;
      s.aimY = layout.startY + (layout.cardH + layout.gap) * 1 + layout.cardH * 0.5;
      s.renderOverlays();
      expect(s.upgradeDetailBody.setTextCalls - beforeWarmHoverSetText).toBe(1);
      expect(s.upgradeDetailBody.updateTextCalls - beforeWarmHoverUpdate).toBe(1);
      expect(s.upgradeDetailBody.measureTextCalls - beforeWarmHoverMeasure).toBe(0);

      // Verify Phaser-faithful TextStyle.setStyle(..., false) + updateText() + actualBoundingBoxAscent contract
      const phaserMockFontFamily = '"Noto Sans SC", sans-serif';
      let phaserUpdateTextCount = 0;
      let phaserSilentSetStyleCount = 0;
      let phaserEagerSetStyleCount = 0;
      let phaserSetTextCount = 0;
      let phaserSetFontSizeCount = 0;
      let phaserSetLineSpacingCount = 0;
      const phaserMock = {
        x: 0,
        y: 0,
        text: '',
        visible: false,
        height: 0,
        lineSpacing: 3,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        canvas: {} as HTMLCanvasElement,
        context: {
          font: `12.5px ${phaserMockFontFamily}`,
          measureText(str: string) {
            const parsedFs = Number.parseFloat(this.font) || 12.5;
            if (str === '|MÉqgy') {
              return {
                width: parsedFs * 4,
                actualBoundingBoxAscent: parsedFs * 1.02,
                actualBoundingBoxDescent: parsedFs * 0.3,
              };
            }
            let w = 0;
            for (const ch of str) {
              const cp = ch.codePointAt(0) ?? 0;
              w += cp > 0xff ? parsedFs : cp === 32 ? parsedFs * 0.34 : parsedFs * 0.6;
            }
            return { width: w };
          },
        },
        style: {
          fontFamily: phaserMockFontFamily,
          fontSize: '12.5px' as string | number,
          fontStyle: '',
          strokeThickness: 0,
          testString: '|MÉqgy',
          metrics: { ascent: 12.5 * 1.02, descent: 12.5 * 0.3, fontSize: 12.5 * 1.32 },
          syncFont(_canvas: HTMLCanvasElement, ctx: { font: string }) {
            ctx.font = `${this.fontStyle ? `${this.fontStyle} ` : ''}${this.fontSize} ${this.fontFamily}`.trim();
          },
          setStyle(
            next: { fontSize?: string | number; metrics?: { ascent: number; descent: number; fontSize: number } },
            updateText = true,
          ) {
            if (next.fontSize !== undefined) {
              this.fontSize = typeof next.fontSize === 'number' ? `${next.fontSize}px` : next.fontSize;
            }
            if (next.metrics !== undefined) {
              this.metrics = { ...next.metrics };
            }
            if (updateText) {
              phaserEagerSetStyleCount += 1;
              phaserMock.updateText();
            } else {
              phaserSilentSetStyleCount += 1;
            }
            return phaserMock;
          },
        },
        setPosition(x: number, y: number) {
          this.x = x;
          this.y = y;
          return this;
        },
        setVisible(v: boolean) {
          this.visible = v;
          return this;
        },
        setFontSize(size: number | string) {
          phaserSetFontSizeCount += 1;
          this.style.setStyle({ fontSize: size }, true);
          return this;
        },
        setLineSpacing(v: number) {
          phaserSetLineSpacingCount += 1;
          this.lineSpacing = v;
          return this.updateText();
        },
        setText(t: string) {
          phaserSetTextCount += 1;
          if (t !== this.text) {
            this.text = t;
            this.updateText();
          }
          return this;
        },
        updateText() {
          phaserUpdateTextCount += 1;
          this.style.syncFont(this.canvas, this.context);
          if (this.text.length === 0) {
            this.height = 0;
            return this;
          }
          const wrapped = s.wrapCjkText(this.text, this, 416);
          const lineCount = wrapped.split('\n').length;
          this.height =
            lineCount * (this.style.metrics.fontSize + this.style.strokeThickness) +
            Math.max(0, lineCount - 1) * this.lineSpacing +
            this.padding.top +
            this.padding.bottom;
          return this;
        },
      };

      const originalDetailBody = s.upgradeDetailBody;
      try {
        (s as unknown as { upgradeDetailBody: unknown }).upgradeDetailBody = phaserMock;
        s.upgradeDetailAppliedText = '';
        s.upgradeDetailAppliedCompact = null;

        // 1) Overflow stress card on Phaser-faithful Text: 1 silent setStyle, 0 eager setStyle, 1 updateText!
        s.aimY = layout.startY + layout.cardH * 0.5;
        s.renderOverlays();
        expect(phaserMock.style.fontSize).toBe('9px');
        expect(phaserMock.lineSpacing).toBe(1);
        expect(phaserMock.text.endsWith('…')).toBe(true);
        expect(phaserMock.y + phaserMock.height).toBeLessThanOrEqual(815 + 87 - 5 + 1e-4);
        expect(phaserUpdateTextCount).toBe(1);
        expect(phaserSilentSetStyleCount).toBe(1);
        expect(phaserEagerSetStyleCount).toBe(0);
        expect(phaserSetFontSizeCount).toBe(0);
        expect(phaserSetLineSpacingCount).toBe(0);
        expect(phaserSetTextCount).toBe(1);

        // 2) Same non-truncated card switching 4-card compact -> 3-card standard (text unchanged, fontSize/ls changed!):
        //    must still trigger exactly 1 updateText() so real Phaser repaints at the new font size!
        s.aimY = layout.startY + (layout.cardH + layout.gap) * 1 + layout.cardH * 0.5;
        s.renderOverlays();
        const cardAText = phaserMock.text;
        const updatesBeforeModeSwitch = phaserUpdateTextCount;
        s.sim.upgradeChoices = [
          makeChoice(realCardA.id, realCardA.name, realCardA.ruleHook.ruleChangeSummary),
          makeChoice(realCardB.id, realCardB.name, realCardB.ruleHook.ruleChangeSummary),
          makeChoice(realCardC.id, realCardC.name, realCardC.ruleHook.ruleChangeSummary),
        ];
        const stdLayout = s.getUpgradeCardLayout(3);
        s.aimY = stdLayout.startY + stdLayout.cardH * 0.5;
        s.renderOverlays();
        expect(phaserMock.text).toBe(cardAText);
        expect(phaserMock.style.fontSize).toBe('12.5px');
        expect(phaserMock.lineSpacing).toBe(3);
        expect(phaserUpdateTextCount - updatesBeforeModeSwitch).toBe(1);
      } finally {
        (s as unknown as { upgradeDetailBody: unknown }).upgradeDetailBody = originalDetailBody;
      }
    } finally {
      delete mutableMetaMap[overflowId];
    }

    // 3) Commit A2 hardening: direct wrapCjkText syncs stale ctx.font (including numeric style.fontSize)
    //    and resolvePhaserTextMetrics enforces 'alphabetic' baseline + separates custom testString keys
    const measuredFonts: string[] = [];
    const measuredBaselines: string[] = [];
    const ctxHardening = {
      font: '20px sans-serif',
      textBaseline: 'top',
      measureText(str: string) {
        measuredFonts.push(this.font);
        measuredBaselines.push(this.textBaseline);
        const pxMatch = /(\d+(?:\.\d+)?)px/.exec(this.font);
        const px = pxMatch ? Number(pxMatch[1]) : 20;
        const ascent = this.textBaseline === 'alphabetic' ? px * 0.8 : 0;
        const descent = this.textBaseline === 'alphabetic' ? px * 0.2 : px;
        return {
          width: [...str].length * px,
          actualBoundingBoxAscent: ascent,
          actualBoundingBoxDescent: descent,
        };
      },
    };
    const styleHardening = {
      fontFamily: 'sans-serif',
      fontSize: 10 as number | string,
      fontStyle: '',
      testString: '|MÉqgy',
      setStyle: () => undefined,
    };
    const hostHardening = {
      context: ctxHardening,
      style: styleHardening,
    } as unknown as Phaser.GameObjects.Text;
    const wrappedDesync = s.wrapCjkText('甲乙丙丁', hostHardening, 40);
    // At 10px, 4 chars = 40px -> fits on 1 line; stale 20px would have wrapped into 2 lines!
    expect(wrappedDesync).toBe('甲乙丙丁');
    expect(ctxHardening.font).toBe('20px sans-serif');
    expect(measuredFonts.every((f) => f === '10px sans-serif')).toBe(true);

    const resolveMetrics = (
      s as unknown as {
        resolvePhaserTextMetrics: (
          t: Phaser.GameObjects.Text,
          fs: number,
        ) => { ascent: number; descent: number; fontSize: number } | undefined;
      }
    ).resolvePhaserTextMetrics.bind(s);
    measuredBaselines.length = 0;
    const mDefault = resolveMetrics(hostHardening, 12);
    expect(mDefault).toBeDefined();
    expect(mDefault!.ascent).toBeCloseTo(9.6, 5);
    expect(mDefault!.descent).toBeCloseTo(2.4, 5);
    expect(ctxHardening.textBaseline).toBe('top');
    expect(measuredBaselines).toEqual(['alphabetic']);

    // Custom testString must not collide with default '|MÉqgy' cache key
    styleHardening.testString = 'CUSTOM';
    const countBeforeCustom = measuredBaselines.length;
    const mCustom = resolveMetrics(hostHardening, 12);
    expect(mCustom).toBeDefined();
    expect(measuredBaselines.length).toBe(countBeforeCustom + 1);

    s.events.emit('shutdown');
  });

  it('40. [R4-A First-Defeat Supply] AshtideScene Run-1 early defeat tops up Ash to >= 20 with highlighted "首次探索补给" breakdown, immediately unlocks 2 Armory Lv.1 bonuses, and never repeats on Run 2+', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 0 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Fresh account Run-1 early Tide-2 defeat (25 kills -> base 9 Ash -> +11 first-defeat supply = 20 Ash)
    s.sim.phase = 'defeat';
    s.sim.tide = 2;
    s.sim.kills = 25;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 2,
      kills: 25,
      scrap: 38,
      score: 260,
      elapsedMs: 28_000,
    };
    s.consumeSimEvents([
      { type: 'run_end', tick: 1680, outcome: 'defeat', finalTide: 2, kills: 25, score: 260 },
    ]);

    const run1View = scene.getRunSettlementViewState();
    expect(run1View).not.toBeNull();
    expect(run1View!.settlement?.firstDefeatSupplyAsh).toBe(11);
    expect(run1View!.settlement?.totalAshEarned).toBe(20);
    expect(run1View!.settlement?.newAshBalance).toBe(20);
    expect(scene.getMetaStore().getState().ash).toBe(20);

    // Advance settlement roll to completion and render overlay
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.renderOverlays();
    expect(s.settlementBreakdownLabel.visible).toBe(true);
    expect(s.settlementBreakdownLabel.text).toBe('潮次 +8 · 击杀 +1 · 首次探索补给 +11');
    expect(s.settlementBreakdownLabel.style.color).toBe('#fde68a');
    expect(s.settlementMilestoneLabel.visible).toBe(true);
    expect(s.settlementMilestoneLabel.text).toBe('军械库有 2 项新武装可解锁！');

    // Open Armory from Settlement and immediately buy cooling_manifold Lv.1 (20 Ash)
    const buyRes = scene.getMetaStore().purchaseBonus('cooling_manifold');
    expect(buyRes.ok).toBe(true);
    expect(buyRes.newAshBalance).toBe(0);

    // 2. Start Run 2 and suffer an early Tide-1 defeat -> MUST NOT grant first-defeat supply again
    (scene as unknown as { startNewRun(seed: number): void }).startNewRun(20261212);
    s.sim.phase = 'defeat';
    s.sim.tide = 1;
    s.sim.kills = 5;
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 1,
      kills: 5,
      scrap: 10,
      score: 50,
      elapsedMs: 10_000,
    };
    s.consumeSimEvents([
      { type: 'run_end', tick: 600, outcome: 'defeat', finalTide: 1, kills: 5, score: 50 },
    ]);

    const run2View = scene.getRunSettlementViewState();
    expect(run2View).not.toBeNull();
    expect(run2View!.settlement?.firstDefeatSupplyAsh).toBeUndefined();
    expect(run2View!.settlement?.totalAshEarned).toBe(4);
    expect(run2View!.settlement?.newAshBalance).toBe(4);

    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.renderOverlays();
    expect(s.settlementBreakdownLabel.text).toBe('潮次 +4 · 击杀 +0');
    expect(s.settlementBreakdownLabel.style.color).toBe('#cbd5e1');

    s.events.emit('shutdown');
  });

  it('Armory owned permanent bonus 4-tier visual hierarchy (Maxed > Affordable > Owned Lv.1+ Cyan > Locked Lv.0), cumulative value subtext, zero-earcut segmented level pip bars, WCAG contrast, and 0 idle churn', () => {
    const channelLin = (c: number): number => {
      const srgb = c / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
    };
    const relLum = (hex: number): number =>
      0.2126 * channelLin((hex >> 16) & 0xff) +
      0.7152 * channelLin((hex >> 8) & 0xff) +
      0.0722 * channelLin(hex & 0xff);
    const contrast = (a: number, b: number): number => {
      const l1 = relLum(a);
      const l2 = relLum(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const measure11px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 11 : 6.2;
      }
      return w;
    };

    const scene = new AshtideScene();
    // Mixed 4-tier state with 100 Ash:
    // - slot 0 (hull_reinforce): Lv.1/5, nextCost 85 <= 100 -> OWNED + AFFORDABLE (gold spotlight wins!)
    // - slot 1 (barrel_calibration): Lv.2/5, nextCost 145 > 100 -> OWNED + NON-AFFORDABLE (cyan tier!)
    // - slot 2 (cooling_manifold): Lv.5/5 -> MAXED (emerald tier!)
    // - slot 3 (ash_salvage): Lv.0/4, nextCost 25 <= 100 (also verified at 0 Ash locked Lv.0 below)
    scene.getMetaStore().resetForTesting({
      ash: 100,
      totalAshEarned: 1500,
      bonusLevels: {
        hull_reinforce: 1,
        barrel_calibration: 2,
        cooling_manifold: 5,
        ash_salvage: 0,
      },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess & {
      openArmory: (inputLockMs?: number) => void;
      armoryBonusSlots: Array<{
        titleText: { x: number; text: string; visible: boolean; style: { color: string } };
        subText: { x: number; text: string; visible: boolean; style: { color: string } };
      }>;
    };

    s.openArmory(0);
    s.renderOverlays();

    // Slot 0 (hull_reinforce Lv.1, affordable): warm amber fill + 3px gold bar + cumulative value subtext
    expect(s.armoryBonusSlots[0]!.titleText.text).toBe('壁垒补强  Lv.1/5');
    expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#fef3c7');
    expect(s.armoryBonusSlots[0]!.subText.text).toBe('当前 +6 耐久 · 下级 85 灰');
    expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#fbbf24');
    expect(
      s.overlayGfx.fillRects.some((r) => r.x === 30 && r.y === 600 && r.w === 234 && r.h === 68 && r.color === 0x221b11),
    ).toBe(true);
    expect(
      s.overlayGfx.fillRects.some((r) => r.x === 32 && r.y === 602 && r.w === 3 && r.h === 64 && r.color === 0xfbbf24),
    ).toBe(true);
    const slot0Pips = s.overlayGfx.fillRects.filter((r) => r.y === 659 && r.h === 3 && r.x >= 40 && r.x < 264);
    expect(slot0Pips).toHaveLength(5);
    expect(slot0Pips.filter((r) => r.color === 0xfbbf24)).toHaveLength(1);
    expect(slot0Pips.filter((r) => r.color === 0x796950)).toHaveLength(4);
    expect(contrast(slot0Pips[1]!.color, 0x221b11)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(slot0Pips[0]!.color, slot0Pips[1]!.color)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(slot0Pips[0]!.color, 0x221b11)).toBeGreaterThanOrEqual(3.0);

    // Slot 1 (barrel_calibration Lv.2, owned non-affordable): cyan-tinted owned tier + 2px cyan accent bar + cumulative subtext
    expect(s.armoryBonusSlots[1]!.titleText.text).toBe('膛线定标  Lv.2/5');
    expect(s.armoryBonusSlots[1]!.titleText.style.color).toBe('#e2e8f0');
    expect(s.armoryBonusSlots[1]!.subText.text).toBe('当前 +5% 伤害 · 下级 145 灰');
    expect(s.armoryBonusSlots[1]!.subText.style.color).toBe('#7dd3fc');
    expect(
      s.overlayGfx.fillRects.some((r) => r.x === 276 && r.y === 600 && r.w === 234 && r.h === 68 && r.color === 0x14222b),
    ).toBe(true);
    expect(
      s.overlayGfx.fillRects.some((r) => r.x === 277.5 && r.y === 601.5 && r.w === 2 && r.h === 65 && r.color === 0x38bdf8),
    ).toBe(true);
    const slot1Pips = s.overlayGfx.fillRects.filter((r) => r.y === 659 && r.h === 3 && r.x >= 286 && r.x < 510);
    expect(slot1Pips).toHaveLength(5);
    expect(slot1Pips.filter((r) => r.color === 0x7dd3fc)).toHaveLength(2);
    expect(slot1Pips.filter((r) => r.color === 0x557085)).toHaveLength(3);
    expect(contrast(slot1Pips[2]!.color, 0x14222b)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(slot1Pips[0]!.color, slot1Pips[2]!.color)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(slot1Pips[0]!.color, 0x14222b)).toBeGreaterThanOrEqual(4.5);

    // Slot 2 (cooling_manifold Lv.5/5, maxed): emerald tier + 5/5 emerald pips
    expect(s.armoryBonusSlots[2]!.titleText.text).toBe('散热歧管  Lv.5/5');
    expect(s.armoryBonusSlots[2]!.titleText.style.color).toBe('#86efac');
    expect(s.armoryBonusSlots[2]!.subText.text).toBe('已满级（累计 +15% 散热）');
    const slot2Pips = s.overlayGfx.fillRects.filter((r) => r.y === 735 && r.h === 3 && r.x >= 40 && r.x < 264);
    expect(slot2Pips).toHaveLength(5);
    expect(slot2Pips.filter((r) => r.color === 0x4ade80)).toHaveLength(5);
    expect(contrast(slot2Pips[0]!.color, 0x18241d)).toBeGreaterThanOrEqual(3.0);

    // Zero earcut / strokePath & strict WCAG 1.4.3 (>=4.5:1) & 1.4.11 (>=3.0:1) dual-contrast (empty-vs-card AND filled-vs-empty)
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(contrast(0xe2e8f0, 0x14222b)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(0x7dd3fc, 0x14222b)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(0x38bdf8, 0x14222b)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0x38bdf8, 0x11151d)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0x7dd3fc, 0x557085)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0x557085, 0x14222b)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0xfbbf24, 0x221b11)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0xfbbf24, 0x796950)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0x796950, 0x221b11)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0x64748b, 0x141922)).toBeGreaterThanOrEqual(3.0);
    expect(contrast(0x4ade80, 0x18241d)).toBeGreaterThanOrEqual(3.0);

    // Zero steady-state idle redraw churn over 60 frames
    const idleClears = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(2000 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(idleClears);

    // Drop Ash to 0 -> Slot 0 transitions to owned cyan tier while Slot 3 (Lv.0) stays calm recessed slate with 0/4 filled pips
    scene.getMetaStore().resetForTesting({
      ash: 0,
      totalAshEarned: 1500,
      bonusLevels: {
        hull_reinforce: 1,
        barrel_calibration: 4,
        cooling_manifold: 4,
        ash_salvage: 0,
      },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.renderOverlays();
    expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#e2e8f0');
    expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#7dd3fc');
    expect(s.armoryBonusSlots[3]!.titleText.style.color).toBe('#94a3b8');
    expect(s.armoryBonusSlots[3]!.subText.style.color).toBe('#94a3b8');
    expect(s.armoryBonusSlots[3]!.subText.text).toBe('+10% 灰烬/级 · 升级 25 灰烬');
    const slot0OwnedPips = s.overlayGfx.fillRects.filter((r) => r.y === 659 && r.h === 3 && r.x >= 40 && r.x < 264);
    expect(slot0OwnedPips).toHaveLength(5);
    expect(slot0OwnedPips.filter((r) => r.color === 0x7dd3fc)).toHaveLength(1);
    expect(slot0OwnedPips.filter((r) => r.color === 0x557085)).toHaveLength(4);
    const slot3Pips = s.overlayGfx.fillRects.filter((r) => r.y === 735 && r.h === 3 && r.x >= 286 && r.x < 510);
    expect(slot3Pips).toHaveLength(4);
    expect(slot3Pips.filter((r) => r.color === 0x64748b)).toHaveLength(4);
    expect(contrast(slot3Pips[0]!.color, 0x141922)).toBeGreaterThanOrEqual(3.0);

    // Verify all 4 bonuses at every Lv.1..maxLevel-1 stay strictly <= 214px with zero ellipsis/overflow
    for (const lvl of [1, 2, 3, 4] as const) {
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 2000,
        bonusLevels: {
          hull_reinforce: lvl,
          barrel_calibration: lvl,
          cooling_manifold: lvl,
          ash_salvage: Math.min(lvl, 3),
        },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.renderOverlays();
      for (const slot of s.armoryBonusSlots) {
        expect(slot.subText.text).not.toContain('…');
        expect(slot.subText.text).not.toContain('...');
        expect(measure11px(slot.subText.text)).toBeLessThanOrEqual(214);
      }
    }

    s.events.emit('shutdown');
  });

  it('Wave-14: celebratory emerald Armory purchase notice (#6ee7b7) + formatRunStartLoadoutCue & Run-Start active loadout banner confirmation (single, multi, A->B->A cancel, mid-run carryover, one-shot consume)', () => {
    // --- Part A: Pure formatRunStartLoadoutCue unit contract ---
    expect(formatRunStartLoadoutCue([])).toBe('');
    expect(
      formatRunStartLoadoutCue([
        { kind: 'upgrade_bonus', id: '   ', label: '壁垒补强 Lv.1', shortLabel: '壁垒补强 Lv.1' },
      ]),
    ).toBe('');

    // Single bonus upgrade / turret unlock / turret equip / card unlock
    const hullCue = formatRunStartLoadoutCue([
      {
        kind: 'upgrade_bonus',
        id: 'hull_reinforce',
        label: '壁垒补强 Lv.1（+6 耐久）',
        shortLabel: '壁垒补强 Lv.1',
      },
    ]);
    expect(hullCue).toBe('新武装生效 · 壁垒补强 Lv.1（+6 耐久）');
    expect(estimateCjk13PxWidth(hullCue)).toBeLessThanOrEqual(RUN_START_LOADOUT_CUE_MAX_WIDTH_PX);

    const turretUnlockCue = formatRunStartLoadoutCue(
      [
        {
          kind: 'unlock_turret',
          id: 'ridgebreaker',
          label: '断脊 · 重轨炮',
          shortLabel: '断脊',
        },
      ],
      { activeTurretId: 'ridgebreaker' },
    );
    expect(turretUnlockCue).toBe('新炮型出战 · 断脊 · 重轨炮');

    // Unlocked ridgebreaker then switched back to ashrain -> never falsely claims ridgebreaker is deployed!
    const turretUnlockedNotActiveCue = formatRunStartLoadoutCue(
      [
        {
          kind: 'unlock_turret',
          id: 'ridgebreaker',
          label: '断脊 · 重轨炮',
          shortLabel: '断脊',
        },
      ],
      { activeTurretId: 'ashrain' },
    );
    expect(turretUnlockedNotActiveCue).toBe('已解锁新炮 · 断脊 · 重轨炮');

    expect(
      formatRunStartLoadoutCue(
        [{ kind: 'equip_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' }],
        { activeTurretId: 'ridgebreaker' },
      ),
    ).toBe('换装出战 · 断脊 · 重轨炮');
    expect(
      formatRunStartLoadoutCue(
        [{ kind: 'equip_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' }],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('');

    expect(
      formatRunStartLoadoutCue([
        { kind: 'unlock_card', id: 'chassis-cold-bore-chamber', label: '冷膛首弹', shortLabel: '冷膛首弹' },
      ]),
    ).toBe('新规则卡入池 · 冷膛首弹');

    // Deduplication: buying Lv.1 -> Lv.2 of same bonus collapses to single Lv.2; unlock + equip same turret never double-counts
    expect(
      formatRunStartLoadoutCue([
        { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.1（+6 耐久）', shortLabel: '壁垒补强 Lv.1' },
        { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.2（+12 耐久）', shortLabel: '壁垒补强 Lv.2' },
      ]),
    ).toBe('新武装生效 · 壁垒补强 Lv.2（+12 耐久）');

    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'equip_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
        ],
        { activeTurretId: 'ridgebreaker' },
      ),
    ).toBe('新炮型出战 · 断脊 · 重轨炮');

    // 2 items pair formatting & 3+ items summary + priority (unlock_turret > upgrade_bonus > unlock_card)
    const pairCue = formatRunStartLoadoutCue(
      [
        { kind: 'unlock_card', id: 'chassis-cold-bore-chamber', label: '冷膛首弹', shortLabel: '冷膛首弹' },
        { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.1（+6 耐久）', shortLabel: '壁垒补强 Lv.1' },
      ],
      { activeTurretId: 'ashrain' },
    );
    expect(pairCue).toBe('新武装生效 · 壁垒补强 Lv.1 + 冷膛首弹');
    expect(estimateCjk13PxWidth(pairCue)).toBeLessThanOrEqual(RUN_START_LOADOUT_CUE_MAX_WIDTH_PX);

    const tripleCue = formatRunStartLoadoutCue(
      [
        { kind: 'unlock_card', id: 'chassis-cold-bore-chamber', label: '冷膛首弹', shortLabel: '冷膛首弹' },
        { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.1（+6 耐久）', shortLabel: '壁垒补强 Lv.1' },
        { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
      ],
      { activeTurretId: 'ridgebreaker' },
    );
    expect(tripleCue).toBe('新武装生效 · 断脊 等 3 项');

    // Tight maxWidthPx surrogate-safe truncation
    const clamped = formatRunStartLoadoutCue(
      [{ kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强🔥测试长文本', shortLabel: '壁垒补强' }],
      { maxWidthPx: 140 },
    );
    expect(estimateCjk13PxWidth(clamped)).toBeLessThanOrEqual(140);
    expect(clamped.endsWith('…')).toBe(true);

    // --- Part B: Live AshtideScene Armory purchase emerald notice + Run-Start banner subtitle ---
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 200,
      totalAshEarned: 200,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Fresh boot without prior Armory change -> bossPhaseSubLabel hidden
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(false);

    // Defeat -> Settlement -> Armory -> purchase hull_reinforce Lv.1 (-20 Ash) -> emerald #6ee7b7 notice!
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 80, score: 1200 },
    ]);
    s.openArmory(0);
    s.renderOverlays();
    s.handleArmoryClick(147, 634); // hull_reinforce slot 0
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('已强化 壁垒补强 至 Lv.1');
    expect(s.armoryNoticeLabel.style.color).toBe('#6ee7b7');

    // Launch Run 2 -> banner shows '第 1 潮 来袭' + subtitle '新武装生效 · 壁垒补强 Lv.1（+6 耐久）' (zero strokePath)
    s.handleArmoryClick(270, 816); // 出击
    s.renderHud();
    expect(s.bannerLabel.visible).toBe(true);
    expect(s.bannerLabel.text).toBe('第 1 潮 来袭');
    expect(s.bossPhaseSubLabel?.visible).toBe(true);
    expect(s.bossPhaseSubLabel?.text).toBe('新武装生效 · 壁垒补强 Lv.1（+6 耐久）');

    // Expires cleanly after bannerTimerMs elapses; starting Run 3 with no Armory change hides subtitle (one-shot!)
    advanceMs(scene, 1600, 50);
    expect(s.bossPhaseSubLabel?.visible).toBe(false);
    s.startNewRun(99001);
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(false);

    // Unlock ridgebreaker (-80 Ash) via keyboard/Armory -> emerald #6ee7b7 notice + Run-Start '新炮型出战 · 断脊 · 重轨炮'
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 4, kills: 60, score: 900 },
    ]);
    s.openArmory(0);
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false }); // Key '2' unlocks & equips ridgebreaker
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('已解锁并装配 断脊');
    expect(s.armoryNoticeLabel.style.color).toBe('#6ee7b7');
    s.handleArmoryClick(270, 816); // 出击
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(true);
    expect(s.bossPhaseSubLabel?.text).toBe('新炮型出战 · 断脊 · 重轨炮');

    // Switch A->B->A (ridgebreaker -> ashrain -> ridgebreaker) produces NO bogus switch cue AND turret switch keeps #cbd5e1!
    s.openArmory(0);
    s.keysByCode.get(49)?.emit('down', {}, { repeat: false }); // switch ridgebreaker -> ashrain
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('已装配 骤雨');
    expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false }); // switch back ashrain -> ridgebreaker
    s.renderOverlays();
    s.startNewRun(99002);
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(false);

    // Mid-run bonus upgrade + resume preserves cue across combat until the NEXT run starts!
    s.openArmory(0);
    s.handleArmoryClick(393, 634); // barrel_calibration Lv.1 (-22 Ash)
    s.renderOverlays();
    expect(s.armoryNoticeLabel.style.color).toBe('#6ee7b7');
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // Esc resumes mid-run combat
    expect(s.armoryOpen).toBe(false);
    s.startNewRun(99003); // Next run finally activates barrel_calibration Lv.1 -> displays cue!
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(true);
    expect(s.bossPhaseSubLabel?.text).toBe('新武装生效 · 膛线定标 Lv.1（+2.5% 伤害）');

    // --- Part C: Red-Team R1 regressions (P1-1 cross-tab/reset reconcile, P1-2 inactive turret exclusion, P2-1 consumed ash_salvage) ---
    // P1-2 + Wave-15B [BUG-B2]: inactive unlocked turret never falsely appears under '新武装生效';
    // all-inactive unlocked turrets fall back to '已解锁新炮' prefix.
    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.1（+6 耐久）', shortLabel: '壁垒补强 Lv.1' },
        ],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('新武装生效 · 壁垒补强 Lv.1（+6 耐久）');
    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.1（+6 耐久）', shortLabel: '壁垒补强 Lv.1' },
          { kind: 'unlock_card', id: 'chassis-cold-bore-chamber', label: '冷膛首弹', shortLabel: '冷膛首弹' },
        ],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('新武装生效 · 壁垒补强 Lv.1 + 冷膛首弹');
    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'unlock_turret', id: 'mawbore', label: '裂口 · 近距霰炮', shortLabel: '裂口' },
        ],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('已解锁新炮 · 断脊 + 裂口');
    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'unlock_turret', id: 'mawbore', label: '裂口 · 近距霰炮', shortLabel: '裂口' },
          { kind: 'unlock_turret', id: 'ashlance', label: '贯灰 · 磁针长矛', shortLabel: '贯灰' },
        ],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('已解锁新炮 · 断脊 等 3 项');

    // P1-1a: Cross-tab upgrade before launch reconciles Lv.1 -> Lv.2 (+12 耐久) from live storage!
    scene.getMetaStore().resetForTesting({
      ash: 200,
      totalAshEarned: 200,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99004);
    s.openArmory(0);
    s.handleArmoryClick(147, 634); // hull_reinforce Lv.1 locally
    const externalStateLv2 = {
      ...scene.getMetaStore().getState(),
      ash: 100,
      bonusLevels: { ...scene.getMetaStore().getState().bonusLevels, hull_reinforce: 2 },
    };
    const backingStorage = (
      globalThis as unknown as { window: { localStorage: StorageLike } }
    ).window.localStorage;
    saveMetaSave(backingStorage, externalStateLv2);
    s.handleArmoryClick(270, 816); // launch -> syncs Lv.2 from storage and displays Lv.2 (+12 耐久)!
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(true);
    expect(s.bossPhaseSubLabel?.text).toBe('新武装生效 · 壁垒补强 Lv.2（+12 耐久）');

    // P1-1b: resetForTesting wipes unlock/bonus before launch -> never announces non-existent Lv.0 / locked unlocks!
    s.openArmory(0);
    s.handleArmoryClick(393, 634); // barrel_calibration Lv.1
    scene.getMetaStore().resetForTesting({
      ash: 0,
      totalAshEarned: 0,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99005);
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(false);

    // P2-1: Mid-run ash_salvage consumed in settleRunOnce() does NOT re-announce on next run,
    //       while post-settlement ash_salvage purchase DOES announce on next run!
    scene.getMetaStore().resetForTesting({
      ash: 200,
      totalAshEarned: 200,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99006);
    s.openArmory(0);
    s.handleArmoryClick(393, 710); // ash_salvage Lv.1 mid-run (row 1 col 1: y=676..744, x=276..510)
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // Esc resume combat
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'defeat', finalTide: 4, kills: 80, score: 1200 },
    ]); // settleRunOnce consumes ash_salvage Lv.1 live!
    s.startNewRun(99007);
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(false);

    // Post-settlement ash_salvage Lv.2 purchase -> next run announces Lv.2 (+20% 灰烬)!
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 600, outcome: 'defeat', finalTide: 4, kills: 80, score: 1200 },
    ]);
    s.openArmory(0);
    s.handleArmoryClick(393, 710); // ash_salvage Lv.2 post-settlement
    s.handleArmoryClick(270, 816); // 出击
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(true);
    expect(s.bossPhaseSubLabel?.text).toBe('新武装生效 · 灰烬收集器 Lv.2（+20% 灰烬）');

    s.events.emit('shutdown');
  });

  it('41. Wave-15B [BUG-B1 & BUG-B2]: Armory Showcase reflects live permanent meta bonuses & multi-item Run-Start cue excludes unequipped unlocked turrets', () => {
    // --- BUG-B2: Pure multi-item inactive turret exclusion ---
    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'unlock_turret', id: 'mawbore', label: '裂口 · 近距霰炮', shortLabel: '裂口' },
        ],
        { activeTurretId: 'mawbore' },
      ),
    ).toBe('新炮型出战 · 裂口 · 近距霰炮');

    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'equip_turret', id: 'ashrain', label: '骤雨 · 速射机炮', shortLabel: '骤雨' },
        ],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('换装出战 · 骤雨 · 速射机炮');

    expect(
      formatRunStartLoadoutCue(
        [
          { kind: 'unlock_turret', id: 'ridgebreaker', label: '断脊 · 重轨炮', shortLabel: '断脊' },
          { kind: 'upgrade_bonus', id: 'hull_reinforce', label: '壁垒补强 Lv.1（+6 耐久）', shortLabel: '壁垒补强 Lv.1' },
        ],
        { activeTurretId: 'ashrain' },
      ),
    ).toBe('新武装生效 · 壁垒补强 Lv.1（+6 耐久）');

    // --- BUG-B1: Scene Armory -> Showcase opens with live barrel_calibration & cooling_manifold bonuses ---
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = createMemoryStorage();

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    scene.getMetaStore().resetForTesting({
      ash: 600,
      totalAshEarned: 600,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99501);
    s.openArmory(0);

    // Upgrade barrel_calibration Lv.2 (+5% damage: 18.0 -> 18.9) and cooling_manifold Lv.2 (+6% cool: 22.4 -> 23.74 -> '23.7/s')
    s.handleArmoryClick(393, 634); // barrel_calibration Lv.1
    s.handleArmoryClick(393, 634); // barrel_calibration Lv.2
    s.handleArmoryClick(147, 710); // cooling_manifold Lv.1
    s.handleArmoryClick(147, 710); // cooling_manifold Lv.2

    // Open preview showcase for ashrain via ARMORY_PREVIEW_BTN
    s.handleArmoryClick(
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    const previewState = scene.getTurretShowcaseState();
    expect(previewState.open).toBe(true);
    expect(previewState.turretDef?.id).toBe('ashrain');
    expect(previewState.statBars[0]!.valueText).toBe('18.9');
    expect(previewState.statBars[3]!.valueText).toBe('23.7/s');

    // Close preview via SHOWCASE_CLOSE_BTN, let 180ms post-showcase lock expire, and unlock ridgebreaker (col=1, row=0 -> x=390, y=208) -> unlock showcase ALSO gets +5% dmg / +6% cool!
    s.handleArmoryClick(
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    );
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(390, 208); // unlock ridgebreaker
    const unlockState = scene.getTurretShowcaseState();
    expect(unlockState.open).toBe(true);
    expect(unlockState.mode).toBe('unlock');
    expect(unlockState.turretDef?.id).toBe('ridgebreaker');
    // ridgebreaker base damage = 100 (*1.05 = 105 -> '105'), base cool = 20.5 (*1.06 = 21.73 -> '21.7/s')
    expect(unlockState.statBars[0]!.valueText).toBe('105');
    expect(unlockState.statBars[3]!.valueText).toBe('21.7/s');

    // Live scene E2E for BUG-B2: unlock ridgebreaker + upgrade hull_reinforce + re-equip ashrain + launch
    // -> Run-Start cue announces ONLY the active hull_reinforce bonus, NOT unequipped ridgebreaker!
    s.handleArmoryClick(
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    );
    scene.getMetaStore().resetForTesting({
      ash: 400,
      totalAshEarned: 400,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99502);
    s.openArmory(0);
    s.handleArmoryClick(390, 208); // unlock ridgebreaker (auto-opens unlock showcase)
    s.handleArmoryClick(
      SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5,
      SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5,
    );
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(147, 634); // upgrade hull_reinforce Lv.1
    s.handleArmoryClick(147, 208); // re-equip ashrain (col=0, row=0)
    s.handleArmoryClick(270, 816); // 出击
    s.renderHud();
    expect(s.bossPhaseSubLabel?.visible).toBe(true);
    expect(s.bossPhaseSubLabel?.text).toBe('新武装生效 · 壁垒补强 Lv.1（+6 耐久）');

    s.events.emit('shutdown');
  });

  it('42. Wave-16 Pure View-Model: computeShowcaseActionState covers all 4 action states, mid-run confirmation, readOnly, and NaN/negative sanitization', () => {
    const base: ShowcaseActionStateInput = {
      mode: 'preview',
      unlocked: true,
      equipped: true,
      ash: 20,
      cost: 0,
      activeMidRunProgress: false,
      restartArmed: false,
    };

    // 1. Equipped preview (non-mid-run) -> exact legacy badge '实弹靶场预览' & '立即出击'
    const eqPreview = computeShowcaseActionState(base);
    expect(eqPreview).toEqual({
      actionKind: 'launch',
      badgeText: '实弹靶场预览',
      badgeColor: '#7dd3fc',
      launchLabel: '立即出击',
      launchTone: 'amber',
      launchTextColor: '#0b0e14',
      hintText: '拖动靶道试射 · 左右切炮可试射全部 6 门炮',
      hintColor: '#cbd5e1',
    });

    // 2. Equipped unlock celebration mode -> gold badge
    const eqUnlock = computeShowcaseActionState({ ...base, mode: 'unlock' });
    expect(eqUnlock.badgeText).toBe('新炮解锁 · 实弹试射');
    expect(eqUnlock.badgeColor).toBe('#fde047');
    expect(eqUnlock.actionKind).toBe('launch');
    expect(eqUnlock.launchLabel).toBe('立即出击');

    // 3. Equipped mid-run unarmed -> '放弃重开' amber, armed -> '确认重开' danger
    const eqMidUnarmed = computeShowcaseActionState({
      ...base,
      activeMidRunProgress: true,
      restartArmed: false,
    });
    expect(eqMidUnarmed.actionKind).toBe('launch');
    expect(eqMidUnarmed.launchLabel).toBe('放弃重开');
    expect(eqMidUnarmed.launchTone).toBe('amber');
    const eqMidArmed = computeShowcaseActionState({
      ...base,
      activeMidRunProgress: true,
      restartArmed: true,
    });
    expect(eqMidArmed.actionKind).toBe('launch');
    expect(eqMidArmed.launchLabel).toBe('确认重开');
    expect(eqMidArmed.launchTone).toBe('danger');
    // Stale restartArmed=true when not mid-run stays safe 'amber' / '立即出击'
    const staleArmed = computeShowcaseActionState({
      ...base,
      activeMidRunProgress: false,
      restartArmed: true,
    });
    expect(staleArmed.launchLabel).toBe('立即出击');
    expect(staleArmed.launchTone).toBe('amber');

    // 4. Unlocked unequipped -> 'equip_and_launch' ('装配并出击' / mid-run '装配并重开' -> '确认重开')
    const unEq = computeShowcaseActionState({ ...base, equipped: false });
    expect(unEq.actionKind).toBe('equip_and_launch');
    expect(unEq.badgeText).toBe('实弹靶场预览');
    expect(unEq.badgeColor).toBe('#7dd3fc');
    expect(unEq.launchLabel).toBe('装配并出击');
    expect(unEq.launchTone).toBe('amber');
    expect(unEq.launchTextColor).toBe('#0b0e14');
    const unEqMid = computeShowcaseActionState({
      ...base,
      equipped: false,
      activeMidRunProgress: true,
      restartArmed: false,
    });
    expect(unEqMid.launchLabel).toBe('装配并重开');
    expect(unEqMid.launchTone).toBe('amber');
    const unEqMidArmed = computeShowcaseActionState({
      ...base,
      equipped: false,
      activeMidRunProgress: true,
      restartArmed: true,
    });
    expect(unEqMidArmed.launchLabel).toBe('确认重开');
    expect(unEqMidArmed.launchTone).toBe('danger');

    // 5. Locked & affordable -> 'unlock', emerald tone with WCAG >= 5.5:1 text contrast (actual 5.88:1 > AA 4.5:1)
    const affordable = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: 100,
      cost: 80,
    });
    expect(affordable).toEqual({
      actionKind: 'unlock',
      badgeText: '未解锁试射 · 可解锁 (-80 灰烬)',
      badgeColor: '#fde047',
      launchLabel: '解锁并试射 (-80)',
      launchTone: 'emerald',
      launchTextColor: '#052e16',
      hintText: '灰烬充足！点左下角立即解锁并装配此炮',
      hintColor: '#6ee7b7',
    });
    expect(contrastRatioHex(cssHexToInt(affordable.launchTextColor), 1, 0x10b981)).toBeGreaterThanOrEqual(5.5);

    // 6. Locked & insufficient Ash -> 'locked_insufficient', muted tone with WCAG >= 9.0:1 text contrast
    const insuff = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: 20,
      cost: 80,
    });
    expect(insuff).toEqual({
      actionKind: 'locked_insufficient',
      badgeText: '未解锁试射 · 还差 60 灰烬',
      badgeColor: '#cbd5e1',
      launchLabel: '还差 60 灰烬',
      launchTone: 'muted',
      launchTextColor: '#cbd5e1',
      hintText: '拖动靶道抢先试射 · 攒够灰烬即可解锁出战',
      hintColor: '#cbd5e1',
    });
    expect(contrastRatioHex(cssHexToInt(insuff.launchTextColor), 1, 0x1e293b)).toBeGreaterThanOrEqual(9.0);

    // 7. readOnly blocks unlock with truthful read-only copy (both ash >= cost and ash < cost; NEVER '还差 1 灰烬'!)
    const roLockedRich = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: 200,
      cost: 80,
      readOnly: true,
    });
    expect(roLockedRich).toEqual({
      actionKind: 'locked_insufficient',
      badgeText: '未解锁试射 · 只读测试模式',
      badgeColor: '#cbd5e1',
      launchLabel: '测试模式只读',
      launchTone: 'muted',
      launchTextColor: '#cbd5e1',
      hintText: '测试卡池模式不可消耗灰烬 · 仅限实弹试射',
      hintColor: '#cbd5e1',
    });

    const roLockedPoor = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: 10,
      cost: 80,
      readOnly: true,
    });
    expect(roLockedPoor).toEqual(roLockedRich);

    // 7b. Defensive: mode === 'unlock' with unlocked === false MUST NOT emit contradictory '新炮解锁 · 实弹试射' badge
    const contradictoryUnlock = computeShowcaseActionState({
      ...base,
      mode: 'unlock',
      unlocked: false,
      equipped: false,
      ash: 20,
      cost: 80,
    });
    expect(contradictoryUnlock.actionKind).toBe('locked_insufficient');
    expect(contradictoryUnlock.badgeText).toBe('未解锁试射 · 还差 60 灰烬');
    expect(contradictoryUnlock.badgeColor).toBe('#cbd5e1');

    // 8. Non-finite / negative / fractional ash & cost sanitization
    const nanState = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: Number.NaN,
      cost: -50,
    });
    expect(nanState.actionKind).toBe('unlock');
    expect(nanState.launchLabel).toBe('解锁并试射 (-0)');

    const negAsh = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: -100,
      cost: 80,
    });
    expect(negAsh.actionKind).toBe('locked_insufficient');
    expect(negAsh.launchLabel).toBe('还差 80 灰烬');

    const fracAsh = computeShowcaseActionState({
      ...base,
      unlocked: false,
      equipped: false,
      ash: 79.9,
      cost: 80,
    });
    expect(fracAsh.actionKind).toBe('locked_insufficient');
    expect(fracAsh.launchLabel).toBe('还差 1 灰烬');
  });

  it('43. Wave-16 Live Scene E2E: Run-1 6-turret Showcase switching, locked try-before-you-buy, in-place unlock, equip-and-launch, keyboard & touch cycling', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = createMemoryStorage();

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Run-1 player with 20 Ash, only starter 'ashrain' unlocked
    scene.getMetaStore().resetForTesting({
      ash: 20,
      totalAshEarned: 20,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99601);
    s.openArmory(0);

    const prevCx = SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w * 0.5;
    const prevCy = SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h * 0.5;
    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;

    // 1. Open Showcase -> equipped 'ashrain' & verify header text geometry clears PREV (right=88) and NEXT (left=452) by >= 12px
    leftClick(
      s,
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
    );
    scene.update(100, 16.67);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    expect(s.showcaseBadgeLabel.text).toBe('实弹靶场预览');
    expect(s.showcaseLaunchLabel.text).toBe('立即出击');
    expect(s.showcaseBadgeLabel.x).toBeGreaterThanOrEqual(SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w + 12);
    expect(s.showcaseTitleLabel.x).toBeGreaterThanOrEqual(SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w + 12);
    expect(s.showcaseDeliveryLabel.x).toBeLessThanOrEqual(SHOWCASE_NEXT_BTN.x - 12);
    expect(s.showcaseHintLabel.y).toBeGreaterThanOrEqual(SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h + 8);

    // 2. Click SHOWCASE_NEXT_BTN -> previews LOCKED 'ridgebreaker' (no 180ms lock!), blocked launch does NOT launch or spend Ash
    const simBefore = s.sim;
    leftClick(s, nextCx, nextCy);
    scene.update(116, 16.67);
    expect(s.armoryInputLockMs).toBe(0);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
    expect(s.showcaseBadgeLabel.text).toBe('未解锁试射 · 还差 60 灰烬');
    expect(s.showcaseLaunchLabel.text).toBe('还差 60 灰烬');
    expect(s.showcaseLaunchLabel.style.color).toBe('#cbd5e1');
    const mutedLaunchFill = s.overlayGfx.fillRects
      .filter(
        (r) =>
          r.x === SHOWCASE_LAUNCH_BTN.x &&
          r.y === SHOWCASE_LAUNCH_BTN.y &&
          r.w === SHOWCASE_LAUNCH_BTN.w &&
          r.h === SHOWCASE_LAUNCH_BTN.h,
      )
      .at(-1);
    expect(mutedLaunchFill?.color).toBe(0x1e293b);

    // Locked turret can still live-fire in the Showcase lane with 0 steady-state store.getState() allocations!
    const lockedFireSpy = vi.spyOn(s.soundEngine, 'playTurretFire');
    const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
    let sawLiveBallistics = false;
    for (let step = 0; step < 14; step += 1) {
      scene.update(150 + step * 50, 50);
      const st = scene.getTurretShowcaseState();
      if (st.projectiles.length + st.sparks.length > 0) {
        sawLiveBallistics = true;
      }
    }
    expect(lockedFireSpy).toHaveBeenCalled();
    expect(sawLiveBallistics).toBe(true);
    expect(getStateSpy).toHaveBeenCalledTimes(0);
    getStateSpy.mockRestore();
    lockedFireSpy.mockRestore();

    // Clicking SHOWCASE_LAUNCH_BTN or pressing [Enter] on locked insufficient turret does NOT launch or spend Ash
    leftClick(s, launchCx, launchCy);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.sim).toBe(simBefore);
    expect(scene.getMetaStore().getState().ash).toBe(20);
    expect(scene.getMetaStore().getState().unlockedTurretIds).toEqual(['ashrain']);

    // 3. Cycle through ALL 6 turrets & wrap cleanly back to 'ashrain' + backward step to 'tidereel'
    const visited: string[] = [scene.getTurretShowcaseState().turretDef!.id];
    for (let i = 0; i < 6; i += 1) {
      leftClick(s, nextCx, nextCy);
      visited.push(scene.getTurretShowcaseState().turretDef!.id);
    }
    expect(visited).toEqual([
      'ridgebreaker',
      'mawbore',
      'ashlance',
      'cinderlob',
      'tidereel',
      'ashrain',
      'ridgebreaker',
    ]);
    // Step back twice: ridgebreaker -> ashrain -> tidereel
    leftClick(s, prevCx, prevCy);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    leftClick(s, prevCx, prevCy);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('tidereel');

    // 4. Keyboard Left/Right/A/D cycling (ignores repeat=true)
    s.keysByCode.get(39)?.emit('down', {}, { repeat: true }); // Right repeat ignored
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('tidereel');
    s.keysByCode.get(39)?.emit('down', {}, { repeat: false }); // Right -> ashrain
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    s.keysByCode.get(68)?.emit('down', {}, { repeat: false }); // D -> ridgebreaker
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
    s.keysByCode.get(65)?.emit('down', {}, { repeat: false }); // A -> ashrain
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    s.keysByCode.get(37)?.emit('down', {}, { repeat: false }); // Left -> tidereel
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('tidereel');

    // 5. Touch tap on SHOWCASE_NEXT_BTN (including 4px outside button within 6px touch slop!) + tactile press highlight
    const touchNextSlopX = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w + 4;
    const touchNextSlopY = nextCy;
    s.input.emit('pointerdown', {
      id: 31,
      x: touchNextSlopX,
      y: touchNextSlopY,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.renderOverlays();
    expect(
      s.overlayGfx.fillRects.some(
        (r) =>
          r.x === SHOWCASE_NEXT_BTN.x &&
          r.y === SHOWCASE_NEXT_BTN.y &&
          r.w === SHOWCASE_NEXT_BTN.w &&
          r.h === SHOWCASE_NEXT_BTN.h &&
          r.color === 0x38bdf8,
      ),
    ).toBe(true);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    s.input.emit('pointerup', {
      id: 31,
      x: touchNextSlopX,
      y: touchNextSlopY,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    expect(s.armoryInputLockMs).toBe(0); // rapid touch cycling stays snappy!
    // Tap again immediately -> ridgebreaker
    s.input.emit('pointerdown', {
      id: 32,
      x: nextCx,
      y: nextCy,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 32,
      x: nextCx,
      y: nextCy,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');

    // 6. Grant 100 Ash -> Showcase flips to emerald unlock CTA -> click unlocks & equips 'ridgebreaker' in-place!
    scene.getMetaStore().resetForTesting({
      ash: 100,
      totalAshEarned: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.update(1200, 16.67);
    expect(s.showcaseBadgeLabel.text).toBe('未解锁试射 · 可解锁 (-80 灰烬)');
    expect(s.showcaseLaunchLabel.text).toBe('解锁并试射 (-80)');
    expect(s.showcaseLaunchLabel.style.color).toBe('#052e16');
    expect(s.showcaseHintLabel.text).toBe('灰烬充足！轻点左下角立即解锁并装配');
    const emeraldLaunchFill = s.overlayGfx.fillRects
      .filter(
        (r) =>
          r.x === SHOWCASE_LAUNCH_BTN.x &&
          r.y === SHOWCASE_LAUNCH_BTN.y &&
          r.w === SHOWCASE_LAUNCH_BTN.w &&
          r.h === SHOWCASE_LAUNCH_BTN.h,
      )
      .at(-1);
    expect(emeraldLaunchFill?.color).toBe(0x10b981);

    const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');
    s.input.emit('pointerdown', {
      id: 33,
      x: launchCx,
      y: launchCy,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 33,
      x: launchCx,
      y: launchCy,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    scene.update(1220, 16.67);
    expect(scene.getMetaStore().getState().ash).toBe(20);
    expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('ridgebreaker');
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(chimeSpy).toHaveBeenCalledTimes(1);
    expect(s.armoryUnlockPulseMs).toBeGreaterThan(0);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().mode).toBe('unlock');
    expect(s.showcaseBadgeLabel.text).toBe('新炮解锁 · 实弹试射');
    expect(s.showcaseLaunchLabel.text).toBe('立即出击');

    // 7. Wait out unlock entry lock -> switch to unlocked 'ashrain' -> '装配并出击' equips & launches with 'ashrain'!
    advanceMs(scene, 200, 50);
    s.input.emit('pointerdown', {
      id: 34,
      x: prevCx,
      y: prevCy,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 34,
      x: prevCx,
      y: prevCy,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    scene.update(1500, 16.67);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    expect(s.showcaseLaunchLabel.text).toBe('装配并出击');

    const simBeforeEquipLaunch = s.sim;
    s.input.emit('pointerdown', {
      id: 35,
      x: launchCx,
      y: launchCy,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 35,
      x: launchCx,
      y: launchCy,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(s.armoryOpen).toBe(false);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.sim).not.toBe(simBeforeEquipLaunch);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(s.sim.turret.spec.id).toBe('ashrain');

    // 8. Mid-run equip_and_launch: 1st click arms crimson confirmation WITHOUT switching selected turret prematurely; 2nd click equips & launches!
    s.sim.tide = 2;
    s.sim.kills = 8;
    const midRunSim = s.sim;
    s.openArmory(0);
    s.handleArmoryClick(
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      false,
    );
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(nextCx, nextCy, false); // unlocked 'ridgebreaker' while 'ashrain' equipped
    scene.update(1800, 16.67);
    expect(s.showcaseLaunchLabel.text).toBe('装配并重开');
    s.handleArmoryClick(launchCx, launchCy, false); // 1st click arms confirmation only
    scene.update(1820, 16.67);
    expect(s.sim).toBe(midRunSim);
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(s.showcaseLaunchLabel.text).toBe('确认重开');
    // 2nd click after 180ms arming lock equips 'ridgebreaker' and launches fresh run
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(launchCx, launchCy, false);
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(midRunSim);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(s.sim.turret.spec.id).toBe('ridgebreaker');

    // Verify keyboard listeners cleaned up on shutdown
    s.events.emit('shutdown');
    expect(s.keysByCode.get(37)?.listenerCount('down') ?? 0).toBe(0);
    expect(s.keysByCode.get(39)?.listenerCount('down') ?? 0).toBe(0);
    expect(s.keysByCode.get(65)?.listenerCount('down') ?? 0).toBe(0);
    expect(s.keysByCode.get(68)?.listenerCount('down') ?? 0).toBe(0);
  });

  it('Wave-18B [R57-D2] live AshtideScene regression: rapid Showcase next/ArrowRight cycling clamps muzzle & dummy bright flashes strictly < 3.0 Hz', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = createMemoryStorage();

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    try {
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.startNewRun(99801);
      s.openArmory(0);

      const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
      const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;

      // Open Showcase preview
      leftClick(
        s,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      );
      expect(scene.getTurretShowcaseState().open).toBe(true);

      // Spam SHOWCASE_NEXT_BTN & ArrowRight every 160ms (and every 192ms for dummy hit reach)
      // in live AshtideScene over 3.2s -> bright muzzle (> 0.25) & dummy (> 0.22) flashes strictly < 3.0 Hz!
      const analyzeBrightSeries = (ts: readonly number[], durationSec: number) => {
        let minGapMs = Number.POSITIVE_INFINITY;
        let maxInAny1000ms = 0;
        let maxPerAlignedSec = 0;
        const perSecCounts = new Map<number, number>();
        for (let i = 0; i < ts.length; i += 1) {
          if (i > 0) minGapMs = Math.min(minGapMs, ts[i]! - ts[i - 1]!);
          let winCount = 0;
          for (let j = i; j < ts.length && ts[j]! - ts[i]! <= 1000; j += 1) {
            winCount += 1;
          }
          if (winCount > maxInAny1000ms) maxInAny1000ms = winCount;
          const bucket = Math.floor((ts[i]! - ts[0]!) / 1000);
          const next = (perSecCounts.get(bucket) ?? 0) + 1;
          perSecCounts.set(bucket, next);
          if (next > maxPerAlignedSec) maxPerAlignedSec = next;
        }
        return { minGapMs, maxInAny1000ms, maxPerAlignedSec, avgHz: ts.length / durationSec };
      };

      let wallClockMs = 1000;
      const dt = 16;

      for (const switchTicks of [10, 12] as const) {
        // Let cooldown drain cleanly between sub-cases
        for (let drain = 0; drain < 25; drain += 1) {
          wallClockMs += dt;
          scene.update(wallClockMs, dt);
        }

        const totalTicks = 200; // 3200ms
        const durationSec = (totalTicks * dt) / 1000;
        const muzzleBrightTs: number[] = [];
        const dummyBrightTs: number[] = [];
        let prevMuzzleBright = false;
        let prevDummyBright = false;
        let switches = 0;

        for (let tick = 0; tick < totalTicks; tick += 1) {
          if (tick > 0 && tick % switchTicks === 0) {
            if (switches % 2 === 0) {
              leftClick(s, nextCx, nextCy);
            } else {
              s.keysByCode.get(39)?.emit('down', {}, { repeat: false }); // ArrowRight
            }
            prevMuzzleBright = false;
            prevDummyBright = false;
            switches += 1;
          }

          wallClockMs += dt;
          scene.update(wallClockMs, dt);
          const st = scene.getTurretShowcaseState();
          const muzzleBright = st.muzzleFlashAlpha > 0.25;
          if (muzzleBright && !prevMuzzleBright) {
            muzzleBrightTs.push(wallClockMs);
          }
          prevMuzzleBright = muzzleBright;

          const dummyBright = st.dummies.some((d) => d.flashAlpha > 0.22);
          if (dummyBright && !prevDummyBright) {
            dummyBrightTs.push(wallClockMs);
          }
          prevDummyBright = dummyBright;
        }

        expect(switches).toBeGreaterThanOrEqual(16);
        expect(muzzleBrightTs.length).toBeGreaterThanOrEqual(4);
        const mStats = analyzeBrightSeries(muzzleBrightTs, durationSec);
        expect(mStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(mStats.maxInAny1000ms).toBeLessThanOrEqual(3);
        expect(mStats.avgHz).toBeLessThan(3.0);
        if (switchTicks === 10) {
          // 160ms cycling -> bright flashes spaced every 480ms -> <= 2 full-bright flashes per second bucket
          expect(mStats.minGapMs).toBeGreaterThanOrEqual(480);
          expect(mStats.avgHz).toBeLessThan(2.5);
        }

        if (switchTicks === 12) {
          expect(dummyBrightTs.length).toBeGreaterThanOrEqual(3);
        }
        if (dummyBrightTs.length >= 2) {
          const dStats = analyzeBrightSeries(dummyBrightTs, durationSec);
          expect(dStats.minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
          expect(dStats.maxInAny1000ms).toBeLessThanOrEqual(3);
          expect(dStats.avgHz).toBeLessThan(3.0);
        }
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('Wave-18B [R57-D4] live AshtideScene regression: Showcase stepInto and closed cooldown decay enforce wallSafeDt under backwards/compressed timestamps while preserving synthetic equal-timestamp fallback', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = createMemoryStorage();

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    try {
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.startNewRun(99802);
      s.openArmory(0);

      leftClick(
        s,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      );
      expect(scene.getTurretShowcaseState().open).toBe(true);

      const stepIntoSpy = vi.spyOn(s.turretShowcase, 'stepInto');
      let wallClockMs = 1000;
      scene.update(wallClockMs, 16);
      const baselineElapsed = scene.getTurretShowcaseState().elapsedMs;
      expect(baselineElapsed).toBe(16);
      expect(stepIntoSpy.mock.calls.at(-1)?.[0]).toBe(16);

      // 1. Backwards timestamp (time < lastUpdateClockMs) with spoofed delta=50 -> wallSafeDt = 0!
      scene.update(wallClockMs - 100, 50);
      expect(stepIntoSpy.mock.calls.at(-1)?.[0]).toBe(0);
      expect(scene.getTurretShowcaseState().elapsedMs).toBe(baselineElapsed);

      // 2. Second backwards timestamp still below high-water mark -> STILL wallSafeDt = 0!
      scene.update(wallClockMs - 10, 50);
      expect(stepIntoSpy.mock.calls.at(-1)?.[0]).toBe(0);
      expect(scene.getTurretShowcaseState().elapsedMs).toBe(baselineElapsed);

      // 3. Compressed timestamp (time advances only +1ms while delta=50ms) -> wallSafeDt = 1ms!
      wallClockMs += 1;
      scene.update(wallClockMs, 50);
      expect(stepIntoSpy.mock.calls.at(-1)?.[0]).toBe(1);
      expect(scene.getTurretShowcaseState().elapsedMs).toBe(baselineElapsed + 1);

      // 4. Spoofed 50ms spam at +1ms/frame for 10 frames (10ms real wall time, 500ms fake delta)
      // MUST NOT advance Showcase by 500ms or fast-decay strobe cooldown!
      const elapsedBeforeSpam = scene.getTurretShowcaseState().elapsedMs;
      for (let i = 0; i < 10; i += 1) {
        wallClockMs += 1;
        scene.update(wallClockMs, 50);
      }
      expect(scene.getTurretShowcaseState().elapsedMs).toBe(elapsedBeforeSpam + 10);

      // 5. Synthetic equal-timestamp fallback (time === lastUpdateClockMs) preserves rawDt fallback
      const elapsedBeforeEq = scene.getTurretShowcaseState().elapsedMs;
      scene.update(wallClockMs, 25);
      expect(stepIntoSpy.mock.calls.at(-1)?.[0]).toBe(25);
      expect(scene.getTurretShowcaseState().elapsedMs).toBe(elapsedBeforeEq + 25);

      // 6. Closed-Showcase cooldown decay also honors wallSafeDt:
      // 6a. Close right after a bright shot, spam backwards + compressed (+1ms wall, 50ms fake delta) frames
      //     (enough fake delta to clear 180ms close lock, only 10ms real wall time), reopen -> MUST stay clamped (<= 0.25)!
      let firedBright = false;
      for (let i = 0; i < 12; i += 1) {
        wallClockMs += 16;
        scene.update(wallClockMs, 16);
        if (scene.getTurretShowcaseState().muzzleFlashAlpha > 0.25) {
          firedBright = true;
          break;
        }
      }
      expect(firedBright).toBe(true);
      s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // Close Showcase via Esc (arms 180ms armoryInputLockMs)
      expect(scene.getTurretShowcaseState().open).toBe(false);
      scene.update(wallClockMs - 100, 50); // backwards while closed -> 0ms cooldown decay
      for (let i = 0; i < 10; i += 1) {
        wallClockMs += 1;
        scene.update(wallClockMs, 50); // +10ms real wall time, +500ms fake delta (clears 180ms close lock)
      }
      leftClick(
        s,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      );
      expect(scene.getTurretShowcaseState().open).toBe(true);
      let spoofedReopenFirstFirePeak = 0;
      for (let i = 0; i < 10; i += 1) {
        wallClockMs += 16;
        scene.update(wallClockMs, 16); // +160ms real wall time (total ~170ms < 350ms since prior bright shot)
        spoofedReopenFirstFirePeak = Math.max(
          spoofedReopenFirstFirePeak,
          scene.getTurretShowcaseState().muzzleFlashAlpha,
        );
      }
      expect(spoofedReopenFirstFirePeak).toBeGreaterThan(0);
      expect(spoofedReopenFirstFirePeak).toBeLessThanOrEqual(0.25);

      // 6b. Close Showcase, wait >= 350ms real wall time while closed in Armory, reopen -> first shot fires full-bright (1)!
      s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
      expect(scene.getTurretShowcaseState().open).toBe(false);
      for (let i = 0; i < 10; i += 1) {
        wallClockMs += 40;
        scene.update(wallClockMs, 40);
      }
      leftClick(
        s,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      );
      expect(scene.getTurretShowcaseState().open).toBe(true);
      let reopenedBrightPeak = 0;
      for (let i = 0; i < 12; i += 1) {
        wallClockMs += 16;
        scene.update(wallClockMs, 16);
        reopenedBrightPeak = Math.max(reopenedBrightPeak, scene.getTurretShowcaseState().muzzleFlashAlpha);
      }
      expect(reopenedBrightPeak).toBe(1);

      stepIntoSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('44. Wave-16 Red-Team R1 regressions: cross-tab sync races never silently spend/launch, locked_insufficient does not pollute hidden armoryNotice, and failed selectTurret clears armoryMidRunRestartArmed', () => {
    const storage = createMemoryStorage();
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = storage;

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess & {
      armoryNotice: string;
      armoryInputLockMs: number;
      armoryMidRunRestartArmed: boolean;
    };

    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;
    const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
    const closeCy = SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5;

    // 1. Clicking locked_insufficient inside Showcase MUST NOT pollute hidden armoryNotice on return to Armory
    scene.getMetaStore().resetForTesting({
      ash: 20,
      totalAshEarned: 20,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99701);
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryNotice).toBe('');

    s.handleArmoryClick(
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      false,
    );
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(nextCx, nextCy, false); // locked 'ridgebreaker' (cost 80, ash 20 -> '还差 60 灰烬')
    scene.update(300, 16.67);
    expect(s.showcaseLaunchLabel.text).toBe('还差 60 灰烬');

    s.handleArmoryClick(launchCx, launchCy, false); // disabled CTA tap
    expect(s.armoryNotice).toBe(''); // MUST NOT pollute hidden armoryNotice!

    // 2. Cross-tab stale Ash race: user sees muted '还差 60 灰烬', Tab B saves ash=200 -> tapping disabled CTA MUST NOT spend 80 Ash!
    saveMetaSave(storage, {
      ...scene.getMetaStore().getState(),
      ash: 200,
      totalAshEarned: 200,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
    });
    s.handleArmoryClick(launchCx, launchCy, false);
    expect(scene.getMetaStore().getState().ash).toBe(200); // Zero unintended spend!
    expect(scene.getMetaStore().getState().unlockedTurretIds).not.toContain('ridgebreaker');
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
    scene.update(320, 16.67);
    expect(s.showcaseLaunchLabel.text).toBe('解锁并试射 (-80)');

    // 3. Cross-tab already-unlocked race: user sees emerald '解锁并试射 (-80)', Tab B unlocks ridgebreaker -> tapping Unlock MUST NOT launch run!
    advanceMs(scene, 200, 50);
    const simBeforeTabBUnlock = s.sim;
    saveMetaSave(storage, {
      ...scene.getMetaStore().getState(),
      ash: 120,
      totalAshEarned: 200,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    });
    s.handleArmoryClick(launchCx, launchCy, false);
    expect(s.sim).toBe(simBeforeTabBUnlock); // MUST NOT launch a run!
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker'); // Equipped cleanly!
    expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);

    // 4. Close Showcase back to Armory cleanly, then test failed selectTurret in mid-run equip_and_launch clears armoryMidRunRestartArmed
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(closeCx, closeCy, false);
    s.sim.tide = 2;
    s.sim.kills = 6;
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(
      ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
      ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      false,
    );
    advanceMs(scene, 200, 50);
    s.handleArmoryClick(SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w * 0.5, SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h * 0.5, false); // unlocked 'ashrain' while 'ridgebreaker' equipped
    scene.update(900, 16.67);
    expect(s.showcaseLaunchLabel.text).toBe('装配并重开');
    s.handleArmoryClick(launchCx, launchCy, false); // 1st click arms crimson confirmation
    expect(s.armoryMidRunRestartArmed).toBe(true);
    advanceMs(scene, 200, 50);

    const selectSpy = vi.spyOn(scene.getMetaStore(), 'selectTurret').mockReturnValueOnce({
      ok: false,
      reason: 'not_unlocked',
      costSpent: 0,
      newAshBalance: scene.getMetaStore().getState().ash,
      state: scene.getMetaStore().getState(),
    });
    s.handleArmoryClick(launchCx, launchCy, false); // 2nd click fails selectTurret -> MUST clear armoryMidRunRestartArmed!
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    selectSpy.mockRestore();

    // 5. Wave-17 [AUDIT-4]: Cross-tab storage upgrade while Showcase is open immediately refreshes statBars without resetting Showcase lane!
    advanceMs(scene, 200, 50);
    const elapsedBeforeCrossTab = scene.getTurretShowcaseState().elapsedMs;
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
    expect(scene.getTurretShowcaseState().statBars[0]!.valueText).toBe('18.0');
    expect(scene.getTurretShowcaseState().statBars[3]!.valueText).toBe('22.4/s');
    saveMetaSave(storage, {
      ...scene.getMetaStore().getState(),
      bonusLevels: {
        ...scene.getMetaStore().getState().bonusLevels,
        barrel_calibration: 2, // +5% -> 18.9
        cooling_manifold: 2, // +6% -> 23.7/s
      },
    });
    expect(scene.getMetaStore().syncFromStorage()).toBe(true);
    const stateAfterCrossTab = scene.getTurretShowcaseState();
    expect(stateAfterCrossTab.open).toBe(true);
    expect(stateAfterCrossTab.elapsedMs).toBe(elapsedBeforeCrossTab);
    expect(stateAfterCrossTab.statBars[0]!.valueText).toBe('18.9');
    expect(stateAfterCrossTab.statBars[3]!.valueText).toBe('23.7/s');
    advanceMs(scene, 16, 16);
    expect(s.showcaseStatLabels[0]!.valueText.text).toBe('18.9');
    expect(s.showcaseStatLabels[3]!.valueText.text).toBe('23.7/s');

    s.events.emit('shutdown');
  });

  it('45. Wave-18A: clicking/tapping unaffordable locked turret opens Showcase try-before-you-buy without leak/write, keyboard keeps Showcase closed, and all 5 slot subtitle states + cache invalidation fit cleanly', () => {
    const measure12px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 12 : 6.8;
      }
      return w;
    };
    const fakeTextObj = {
      context: {
        measureText: (str: string) => ({ width: measure12px(str) }),
      },
    };

    const storage = createMemoryStorage();
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = storage;

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 20,
      totalAshEarned: 20,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();

    type Wave18ASceneAccess = SceneTestAccess & {
      armoryNotice: string;
      touchArmoryPressedTargetId: string | null;
      armoryPreviewBtnLabel: { text: string; visible: boolean };
      armoryTurretSlots: Array<{
        titleText: { text: string; visible: boolean; style: { color: string } };
        subText: { text: string; visible: boolean; style: { color: string } };
      }>;
      getArmoryTurretSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
    };
    const s = scene as unknown as Wave18ASceneAccess;
    const noticeWrap = s.armoryNoticeLabel.style.wordWrap;

    const slot1Rect = s.getArmoryTurretSlotRect(1); // [2] 断脊 (cost 80)
    const slot1Cx = slot1Rect.x + slot1Rect.w * 0.5;
    const slot1Cy = slot1Rect.y + slot1Rect.h * 0.5;
    const prevCx = SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w * 0.5;
    const prevCy = SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h * 0.5;
    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;
    const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
    const closeCy = SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5;

    const emitTouchTap = (
      pointerId: number,
      x: number,
      y: number,
      onDown?: () => void,
    ): void => {
      s.input.emit('pointerdown', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      onDown?.();
      s.input.emit('pointerup', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    // --- (a) Desktop pointer click on unaffordable locked turret [2] 断脊 (20 Ash < 80) ---
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryPreviewBtnLabel.text).toBe('试射当前炮');

    const setItemSpy = vi.spyOn(storage, 'setItem');
    const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');
    const fireSpy = vi.spyOn(s.soundEngine, 'playTurretFire');

    leftClick(s, slot1Cx, slot1Cy);
    s.input.emit('pointerup', {
      x: slot1Cx,
      y: slot1Cy,
      button: 0,
      wasTouch: false,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });

    const desktopState = scene.getTurretShowcaseState();
    expect(desktopState.open).toBe(true);
    expect(desktopState.mode).toBe('preview');
    expect(desktopState.turretDef?.id).toBe('ridgebreaker');
    expect(scene.getMetaStore().getState().ash).toBe(20);
    expect(scene.getMetaStore().getState().unlockedTurretIds).toEqual(['ashrain']);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(setItemSpy).toHaveBeenCalledTimes(0);
    expect(chimeSpy).toHaveBeenCalledTimes(0);
    expect(s.armoryUnlockPulseMs).toBe(0);

    scene.update(100, 16.67);
    expect(s.showcaseBadgeLabel.text).toBe('未解锁试射 · 还差 60 灰烬');
    expect(s.showcaseLaunchLabel.text).toBe('还差 60 灰烬');

    // Aim/fire inside Showcase lane + cycle ▶ / ◀ cleanly
    leftClick(s, SHOWCASE_LANE_RECT.x + 90, SHOWCASE_LANE_RECT.y + 120);
    expect(scene.getTurretShowcaseState().aimAngle).toBeLessThan(-Math.PI * 0.55);
    advanceMs(scene, 450, 50);
    expect(fireSpy).toHaveBeenCalled();

    leftClick(s, nextCx, nextCy);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('mawbore');
    leftClick(s, prevCx, prevCy);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');

    // Close Showcase -> returns to Armory with single-line insufficient-ash notice
    leftClick(s, closeCx, closeCy);
    s.renderOverlays();
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.armoryNoticeLabel.text).toMatch(/^灰烬不足（需 80）：解锁 断脊 · /);
    expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
    expect(setItemSpy).toHaveBeenCalledTimes(0);

    // --- (b) Touch tap on locked turret slot: slop cancel, clean open on pointerup, zero leak into Showcase controls ---
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock
    s.armoryNotice = '';
    fireSpy.mockClear();

    // Dragging beyond touch slop cancels locked turret tap without opening Showcase
    s.input.emit('pointerdown', {
      id: 40,
      x: slot1Cx,
      y: slot1Cy,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(scene.getTurretShowcaseState().open).toBe(false);
    s.input.emit('pointermove', {
      id: 40,
      x: slot1Cx + 36,
      y: slot1Cy,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 40,
      x: slot1Cx + 36,
      y: slot1Cy,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(scene.getTurretShowcaseState().open).toBe(false);

    // Clean touch tap opens Showcase on pointerup (never on pointerdown) and arms 180ms entry input lock
    const simBeforeTouch = s.sim;
    emitTouchTap(41, slot1Cx, slot1Cy, () => {
      expect(scene.getTurretShowcaseState().open).toBe(false);
      expect(s.touchArmoryPressedTargetId).toBe('turret:1');
    });
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().mode).toBe('preview');
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);

    // Immediate stray touch taps on close/launch/prev/next during entry lock MUST NOT leak into Showcase
    emitTouchTap(42, closeCx, closeCy);
    emitTouchTap(43, launchCx, launchCy);
    emitTouchTap(44, prevCx, prevCy);
    emitTouchTap(45, nextCx, nextCy);
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeTouch);
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
    expect(scene.getMetaStore().getState().ash).toBe(20);
    expect(setItemSpy).toHaveBeenCalledTimes(0);

    // After 180ms entry lock expires, touch aim/fire & cycle ▶/◀ + close work cleanly
    advanceMs(scene, 200, 50);
    scene.update(1000, 16.67);
    expect(s.showcaseBadgeLabel.text).toBe('未解锁试射 · 还差 60 灰烬');
    emitTouchTap(46, SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w - 80, SHOWCASE_LANE_RECT.y + 120);
    expect(scene.getTurretShowcaseState().aimAngle).toBeGreaterThan(-Math.PI * 0.45);
    advanceMs(scene, 400, 50);
    expect(fireSpy).toHaveBeenCalled();

    emitTouchTap(47, nextCx, nextCy);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('mawbore');
    emitTouchTap(48, prevCx, prevCy);
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');

    emitTouchTap(49, closeCx, closeCy);
    s.renderOverlays();
    expect(s.armoryOpen).toBe(true);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.armoryNoticeLabel.text).toMatch(/^灰烬不足（需 80）：解锁 断脊 · /);
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
    expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
    expect(setItemSpy).toHaveBeenCalledTimes(0);

    // --- (c) Keyboard [2]..[6] (fromPointer === false) with insufficient Ash keeps Showcase closed ---
    advanceMs(scene, 200, 50);
    for (const keyCode of [50, 51, 52, 53, 54]) {
      s.keysByCode.get(keyCode)?.emit('down', {}, { repeat: false });
      s.renderOverlays();
      expect(scene.getTurretShowcaseState().open, `key ${keyCode} keeps Showcase closed`).toBe(false);
      expect(s.armoryNoticeLabel.text, `key ${keyCode} notice`).toMatch(/^灰烬不足（需 \d+）：解锁 /);
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
    }
    expect(scene.getMetaStore().getState().ash).toBe(20);
    expect(setItemSpy).toHaveBeenCalledTimes(0);

    setItemSpy.mockRestore();
    chimeSpy.mockRestore();
    fireSpy.mockRestore();
    s.events.emit('shutdown');

    // --- (d) Turret slot subtitles across all 5 states + live cache invalidation + max-cost width fit ---
    const subScene = new AshtideScene();
    subScene.getMetaStore().resetForTesting({
      ash: 100,
      totalAshEarned: 220,
      unlockedTurretIds: ['ashrain', 'mawbore'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    subScene.create();
    const ss = subScene as unknown as Wave18ASceneAccess;
    ss.openArmory(0);
    ss.renderOverlays();

    // Desktop mode: selected, unlocked, affordable locked, unaffordable locked
    expect(ss.armoryTurretSlots[0]!.subText.text).toBe('已装配出战');
    expect(ss.armoryTurretSlots[0]!.subText.style.color).toBe('#4ade80');
    expect(ss.armoryTurretSlots[2]!.subText.text).toBe('已解锁 · 点击装配');
    expect(ss.armoryTurretSlots[2]!.subText.style.color).toBe('#93c5fd');
    expect(ss.armoryTurretSlots[1]!.subText.text).toBe('可解锁 · 80 灰烬');
    expect(ss.armoryTurretSlots[1]!.subText.style.color).toBe('#fbbf24');
    expect(ss.armoryTurretSlots[3]!.subText.text).toBe('160 灰烬 · 点击试射');
    expect(ss.armoryTurretSlots[3]!.subText.style.color).toBe('#94a3b8');
    expect(ss.armoryTurretSlots[5]!.subText.text).toBe('260 灰烬 · 点击试射');
    expect(ss.armoryTurretSlots[5]!.subText.style.color).toBe('#94a3b8');

    // Cache invalidation on canAfford change (100 -> 20 Ash flips slot 1 from 可解锁 to 点击试射 immediately)
    subScene.getMetaStore().resetForTesting({
      ash: 20,
      totalAshEarned: 220,
      unlockedTurretIds: ['ashrain', 'mawbore'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    ss.renderOverlays();
    expect(ss.armoryTurretSlots[1]!.subText.text).toBe('80 灰烬 · 点击试射');
    expect(ss.armoryTurretSlots[1]!.subText.style.color).toBe('#94a3b8');

    // Cache invalidation on touch mode switch (desktop -> touch flips subtitles immediately without manual reset)
    ss.input.emit('pointerdown', {
      id: 60,
      x: 24,
      y: 84,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    ss.input.emit('pointerup', {
      id: 60,
      x: 24,
      y: 84,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    ss.renderOverlays();
    expect(ss.armoryTurretSlots[0]!.subText.text).toBe('已装配出战');
    expect(ss.armoryTurretSlots[0]!.subText.style.color).toBe('#4ade80');
    expect(ss.armoryTurretSlots[2]!.subText.text).toBe('已解锁 · 轻点装配');
    expect(ss.armoryTurretSlots[2]!.subText.style.color).toBe('#93c5fd');
    expect(ss.armoryTurretSlots[1]!.subText.text).toBe('80 灰烬 · 轻点试射');
    expect(ss.armoryTurretSlots[1]!.subText.style.color).toBe('#94a3b8');
    expect(ss.armoryTurretSlots[5]!.subText.text).toBe('260 灰烬 · 轻点试射');
    expect(ss.armoryTurretSlots[5]!.subText.style.color).toBe('#94a3b8');

    // Width fit check for max cost (250 & catalog max 260) inside turret slot width (234px - 20px horizontal margin)
    const slotInnerMaxPx = ss.getArmoryTurretSlotRect(0).w - 20;
    for (const candidate of [
      '250 灰烬 · 轻点试射',
      '250 灰烬 · 点击试射',
      '260 灰烬 · 轻点试射',
      '260 灰烬 · 点击试射',
      '可解锁 · 260 灰烬',
      '未解锁 · 260 灰烬',
    ]) {
      expect(measure12px(candidate), `subtitle width fit: ${candidate}`).toBeLessThanOrEqual(
        slotInnerMaxPx - 16,
      );
    }

    ss.events.emit('shutdown');

    // devCardsReadOnly (?cards=all): keeps '未解锁 · <cost> 灰烬' in #94a3b8 & clicking locked slot keeps Showcase closed
    const prevSearch = win.location.search;
    win.location.search = '?cards=all';
    try {
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 300,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
      });
      const devSetItemSpy = vi.spyOn(storage, 'setItem');
      const devScene = new AshtideScene();
      devScene.create();
      const ds = devScene as unknown as Wave18ASceneAccess;
      ds.openArmory(0);
      ds.renderOverlays();

      expect(ds.armoryTurretSlots[1]!.subText.text).toBe('未解锁 · 80 灰烬');
      expect(ds.armoryTurretSlots[1]!.subText.style.color).toBe('#94a3b8');
      expect(ds.armoryTurretSlots[5]!.subText.text).toBe('未解锁 · 260 灰烬');
      expect(ds.armoryTurretSlots[5]!.subText.style.color).toBe('#94a3b8');

      const devSlot1 = ds.getArmoryTurretSlotRect(1);
      leftClick(ds, devSlot1.x + devSlot1.w * 0.5, devSlot1.y + devSlot1.h * 0.5);
      expect(devScene.getTurretShowcaseState().open).toBe(false);
      expect(ds.armoryNotice).toBe('测试卡池模式不可消耗灰烬或改写存档');
      expect(devSetItemSpy).toHaveBeenCalledTimes(0);

      devSetItemSpy.mockRestore();
      ds.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
    }

    // --- Wave-18A Red-Team R1 [P1] Cross-tab stale-Ash / Tab-B-unlocked race guards + hardening ---
    {
      // 1. Pointer click on muted '80 灰烬 · 点击试射' after Tab B grants Ash (20 -> 100):
      //    MUST NOT silently spend 80 Ash or unlock ridgebreaker! Opens 'preview' Showcase with 0 writes, armoryInputLockMs >= 180, emerald CTA '解锁并试射 (-80)'.
      const raceStorage = createMemoryStorage();
      saveMetaSave(raceStorage, {
        ...createDefaultMetaSaveData(),
        ash: 20,
        totalAshEarned: 20,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = raceStorage;
      const raceScene = new AshtideScene();
      raceScene.create();
      type RaceSceneAccess = Wave18ASceneAccess & {
        armoryInputLockMs: number;
        armoryMidRunRestartArmed: boolean;
        showcaseLaunchLabel: { text: string; visible: boolean };
      };
      const rs = raceScene as unknown as RaceSceneAccess;
      rs.openArmory(0);
      rs.renderOverlays();
      expect(rs.armoryTurretSlots[1]!.subText.text).toBe('80 灰烬 · 点击试射');

      // Tab B writes ash: 100 to localStorage BEFORE Tab A renders/syncs
      saveMetaSave(raceStorage, {
        ...createDefaultMetaSaveData(),
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const raceSetSpy = vi.spyOn(raceStorage, 'setItem');
      rs.armoryMidRunRestartArmed = true;
      const rSlot1 = rs.getArmoryTurretSlotRect(1);
      leftClick(rs, rSlot1.x + rSlot1.w * 0.5, rSlot1.y + rSlot1.h * 0.5);

      expect(raceSetSpy).toHaveBeenCalledTimes(0);
      expect(raceScene.getMetaStore().getState().ash).toBe(100);
      expect(raceScene.getMetaStore().getState().unlockedTurretIds).toEqual(['ashrain']);
      expect(rs.armoryMidRunRestartArmed).toBe(false);
      expect(rs.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      expect(raceScene.getTurretShowcaseState().open).toBe(true);
      expect(raceScene.getTurretShowcaseState().mode).toBe('preview');
      expect(raceScene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
      rs.renderOverlays();
      expect(rs.showcaseLaunchLabel.text).toBe('解锁并试射 (-80)');

      // Close Showcase & verify 0 idle redraws after returning to Armory
      advanceMs(raceScene, 200, 50);
      leftClick(rs, closeCx, closeCy);
      expect(raceScene.getTurretShowcaseState().open).toBe(false);
      rs.renderOverlays();
      const idleClearsAfterClose = rs.overlayGfx.clearCalls;
      for (let f = 0; f < 30; f += 1) {
        raceScene.update(2000 + f * 16.67, 16.67);
      }
      expect(rs.overlayGfx.clearCalls).toBe(idleClearsAfterClose);

      // 2. Pointer click on muted '120 灰烬 · 点击试射' (mawbore, slot 2) after Tab B unlocks mawbore (keeping ashrain selected):
      //    MUST NOT silently select mawbore or write localStorage! Opens 'preview' Showcase with selectedTurretId unchanged.
      expect(rs.armoryTurretSlots[2]!.subText.text).toBe('120 灰烬 · 点击试射');
      saveMetaSave(raceStorage, {
        ...createDefaultMetaSaveData(),
        ash: 100,
        totalAshEarned: 220,
        unlockedTurretIds: ['ashrain', 'mawbore'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      raceSetSpy.mockClear();
      const rSlot2 = rs.getArmoryTurretSlotRect(2);
      leftClick(rs, rSlot2.x + rSlot2.w * 0.5, rSlot2.y + rSlot2.h * 0.5);

      expect(raceSetSpy).toHaveBeenCalledTimes(0);
      expect(raceScene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
      expect(rs.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      expect(raceScene.getTurretShowcaseState().open).toBe(true);
      expect(raceScene.getTurretShowcaseState().mode).toBe('preview');
      expect(raceScene.getTurretShowcaseState().turretDef?.id).toBe('mawbore');
      advanceMs(raceScene, 200, 50);
      leftClick(rs, closeCx, closeCy);
      expect(raceScene.getTurretShowcaseState().open).toBe(false);

      // 3. Keyboard [4] (cinderlob, index 3, cost 160) while Tab A shows unaffordable (ash=100) after Tab B earns ash=300:
      //    MUST NOT silently spend 160 Ash or open Showcase; refreshes Armory with single-line notice <= 450px & armoryInputLockMs >= 180.
      advanceMs(raceScene, 200, 50);
      saveMetaSave(raceStorage, {
        ...createDefaultMetaSaveData(),
        ash: 300,
        totalAshEarned: 420,
        unlockedTurretIds: ['ashrain', 'mawbore'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      raceSetSpy.mockClear();
      rs.keysByCode.get(52)?.emit('down', undefined, { repeat: false }); // key [4] -> index 3 (cinderlob, cost 160)
      expect(raceSetSpy).toHaveBeenCalledTimes(0);
      expect(raceScene.getMetaStore().getState().ash).toBe(300);
      expect(raceScene.getMetaStore().getState().unlockedTurretIds).toEqual(['ashrain', 'mawbore']);
      expect(raceScene.getTurretShowcaseState().open).toBe(false);
      expect(rs.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      rs.renderOverlays();
      expect(rs.armoryNoticeLabel.text).toContain('存档已同步');
      expect(measure12px(rs.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(rs.armoryTurretSlots[3]!.subText.text).toBe('可解锁 · 160 灰烬');

      raceSetSpy.mockRestore();
      rs.events.emit('shutdown');

      // 4. Hardening: saveFailed === true + pointer click on unaffordable locked slot preserves single-line save-error suffix on return
      const failBacking = createMemoryStorage();
      saveMetaSave(failBacking, {
        ...createDefaultMetaSaveData(),
        ash: 20,
        totalAshEarned: 20,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      let blockFailWrites = true;
      win.localStorage = {
        getItem: (k: string) => failBacking.getItem(k),
        setItem: (k: string, v: string) => {
          if (blockFailWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          failBacking.setItem(k, v);
        },
        removeItem: (k: string) => failBacking.removeItem(k),
      };
      const failScene = new AshtideScene();
      failScene.create();
      const fs = failScene as unknown as RaceSceneAccess;
      // Trigger a failed save write so getLastSaveResult().ok === false
      failScene.getMetaStore().purchaseBonus('hull_reinforce');
      expect(failScene.getMetaStore().getLastSaveResult().ok).toBe(false);
      fs.openArmory(0);
      fs.renderOverlays();
      const fSlot1 = fs.getArmoryTurretSlotRect(1);
      leftClick(fs, fSlot1.x + fSlot1.w * 0.5, fSlot1.y + fSlot1.h * 0.5);
      expect(failScene.getTurretShowcaseState().open).toBe(true);
      expect(failScene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
      advanceMs(failScene, 200, 50);
      leftClick(fs, closeCx, closeCy);
      expect(failScene.getTurretShowcaseState().open).toBe(false);
      fs.renderOverlays();
      expect(fs.armoryNoticeLabel.text).toContain('⚠ 未能写入存档');
      expect(measure12px(fs.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      blockFailWrites = false;
      fs.events.emit('shutdown');
    }
  });

  it('46. Wave-19 Bug 1 [P1]: Cross-tab stale-UI Armory card/bonus clicks NEVER silently spend Ash or buy escalated bonus tiers, arm 180ms lock, keep notices <= 450px single-line, and preserve devCardsReadOnly & saveFailed parity', () => {
    const measure12px = (str: string): number => {
      let w = 0;
      for (let i = 0; i < str.length; i += 1) {
        w += str.charCodeAt(i) > 0xff ? 12 : 6.8;
      }
      return w;
    };
    const fakeTextObj = {
      context: {
        measureText: (str: string) => ({ width: measure12px(str) }),
      },
    };
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';

    type Wave19Bug1Access = SceneTestAccess & {
      armoryNotice: string;
      armoryInputLockMs: number;
      armoryMidRunRestartArmed: boolean;
      armoryCardSlots: Array<{
        titleText: { text: string; visible: boolean; style: { color: string } };
        subText: { text: string; visible: boolean; style: { color: string } };
      }>;
      armoryBonusSlots: Array<{
        titleText: { text: string; visible: boolean; style: { color: string } };
        subText: { text: string; visible: boolean; style: { color: string } };
      }>;
      getArmoryCardSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
      getArmoryBonusSlotRect: (index: number) => { x: number; y: number; w: number; h: number };
    };

    const emitTouchTap = (sTarget: SceneTestAccess, pointerId: number, x: number, y: number): void => {
      sTarget.input.emit('pointerdown', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      sTarget.input.emit('pointerup', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    // --- Bug 1a: Cross-tab unaffordable -> affordable rule card slot click ---
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 10,
        totalAshEarned: 10,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave19Bug1Access;
      const noticeWrap = s.armoryNoticeLabel.style.wordWrap;
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryCardSlots[0]!.subText.style.color).toBe('#94a3b8');

      // Tab B earns 100 Ash (enough for slot 0 card 'chassis-cold-bore-chamber', cost 65)
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 100,
        totalAshEarned: 100,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const setItemSpy = vi.spyOn(storage, 'setItem');
      s.armoryMidRunRestartArmed = true;
      const card0 = s.getArmoryCardSlotRect(0);
      const card0Cx = card0.x + card0.w * 0.5;
      const card0Cy = card0.y + card0.h * 0.5;

      // 1st click: MUST NOT silently spend 65 Ash or write localStorage!
      leftClick(s, card0Cx, card0Cy);
      expect(setItemSpy).toHaveBeenCalledTimes(0);
      expect(scene.getMetaStore().getState().ash).toBe(100);
      expect(scene.getMetaStore().getState().unlockedCardIds).not.toContain(
        'chassis-cold-bore-chamber',
      );
      expect(s.armoryMidRunRestartArmed).toBe(false);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain('存档已同步');
      expect(s.armoryNoticeLabel.text).toContain('65');
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
      expect(s.armoryCardSlots[0]!.subText.style.color).toBe('#fbbf24');

      // Click during 180ms lock is blocked
      leftClick(s, card0Cx, card0Cy);
      expect(setItemSpy).toHaveBeenCalledTimes(0);
      expect(scene.getMetaStore().getState().ash).toBe(100);

      // 2nd click after 180ms lock cleanly purchases the card!
      advanceMs(scene, 200, 50);
      leftClick(s, card0Cx, card0Cy);
      expect(scene.getMetaStore().getState().ash).toBe(35);
      expect(scene.getMetaStore().getState().unlockedCardIds).toContain(
        'chassis-cold-bore-chamber',
      );
      expect(setItemSpy.mock.calls.length).toBeGreaterThan(0);

      setItemSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // --- Bug 1b: Cross-tab unaffordable -> affordable bonus slot click (touch path too!) ---
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 5,
        totalAshEarned: 5,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave19Bug1Access;
      const noticeWrap = s.armoryNoticeLabel.style.wordWrap;
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#7dd3fc');
      expect(s.armoryBonusSlots[1]!.subText.style.color).toBe('#94a3b8');

      // Tab B earns 60 Ash (enough for Lv.1 hull_reinforce, cost 20)
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 60,
        totalAshEarned: 60,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const setItemSpy = vi.spyOn(storage, 'setItem');
      const bonus0 = s.getArmoryBonusSlotRect(0);
      const bonus0Cx = bonus0.x + bonus0.w * 0.5;
      const bonus0Cy = bonus0.y + bonus0.h * 0.5;

      emitTouchTap(s, 11, bonus0Cx, bonus0Cy);
      expect(setItemSpy).toHaveBeenCalledTimes(0);
      expect(scene.getMetaStore().getState().ash).toBe(60);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(0);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain('存档已同步');
      expect(s.armoryNoticeLabel.text).toContain('20');
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
      expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#fbbf24');

      // 2nd tap after 180ms lock upgrades Lv.0 -> Lv.1 cleanly
      advanceMs(scene, 200, 50);
      emitTouchTap(s, 12, bonus0Cx, bonus0Cy);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(scene.getMetaStore().getState().ash).toBe(40);

      setItemSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // --- Bug 1c: Cross-tab bonus price escalation (Lv.0 20 Ash -> Tab B upgrades to Lv.1, next tier 85 Ash) ---
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 200,
        totalAshEarned: 200,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave19Bug1Access;
      const noticeWrap = s.armoryNoticeLabel.style.wordWrap;
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryBonusSlots[0]!.titleText.text).toContain('Lv.0/5');
      expect(s.armoryBonusSlots[0]!.subText.text).toContain('20');

      // Tab B buys Lv.1 (cost 20 -> remaining 180 Ash, next tier escalates to 85 Ash!)
      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 180,
        totalAshEarned: 200,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 1 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const setItemSpy = vi.spyOn(storage, 'setItem');
      const bonus0 = s.getArmoryBonusSlotRect(0);
      const bonus0Cx = bonus0.x + bonus0.w * 0.5;
      const bonus0Cy = bonus0.y + bonus0.h * 0.5;

      // 1st click MUST NOT silently spend 85 Ash for Lv.2!
      leftClick(s, bonus0Cx, bonus0Cy);
      expect(setItemSpy).toHaveBeenCalledTimes(0);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(scene.getMetaStore().getState().ash).toBe(180);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain('存档已同步');
      expect(s.armoryNoticeLabel.text).toContain('Lv.1');
      expect(s.armoryNoticeLabel.text).toContain('85');
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
      expect(s.armoryBonusSlots[0]!.titleText.text).toContain('Lv.1/5');
      expect(s.armoryBonusSlots[0]!.subText.text).toContain('85');

      // 2nd click after 180ms lock cleanly buys Lv.2 (-85 Ash -> 95 Ash)
      advanceMs(scene, 200, 50);
      leftClick(s, bonus0Cx, bonus0Cy);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(2);
      expect(scene.getMetaStore().getState().ash).toBe(95);
      expect(s.armoryNotice).toContain('Lv.2');
      expect(s.armoryNotice).toContain('-85 灰烬');

      setItemSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // --- Bug 1d: Cross-tab bonus maxed (Lv.5) & card already unlocked in Tab B + devCardsReadOnly & saveFailed parity ---
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 10,
        totalAshEarned: 10,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave19Bug1Access;
      const noticeWrap = s.armoryNoticeLabel.style.wordWrap;
      s.openArmory(0);
      s.renderOverlays();

      const base = createDefaultMetaSaveData();
      saveMetaSave(storage, {
        ...base,
        ash: 500,
        totalAshEarned: 1500,
        unlockedCardIds: [...base.unlockedCardIds, 'chassis-cold-bore-chamber'],
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 5 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const setItemSpy = vi.spyOn(storage, 'setItem');

      // Card already unlocked in Tab B -> 0 writes, clean 存档已同步 notice
      const card0 = s.getArmoryCardSlotRect(0);
      leftClick(s, card0.x + card0.w * 0.5, card0.y + card0.h * 0.5);
      expect(setItemSpy).toHaveBeenCalledTimes(0);
      expect(scene.getMetaStore().getState().ash).toBe(500);
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain('存档已同步');
      expect(s.armoryNoticeLabel.text).toContain('已入池');
      expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(s.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

      // Bonus maxed to Lv.5 in Tab B -> test from fresh scene where bonus 0 is still Lv.0 pre-sync
      setItemSpy.mockRestore();
      s.events.emit('shutdown');

      const maxStorage = createMemoryStorage();
      saveMetaSave(maxStorage, {
        ...base,
        ash: 10,
        totalAshEarned: 10,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = maxStorage;
      const maxScene = new AshtideScene();
      maxScene.create();
      const ms = maxScene as unknown as Wave19Bug1Access;
      ms.openArmory(0);
      ms.renderOverlays();

      saveMetaSave(maxStorage, {
        ...base,
        ash: 500,
        totalAshEarned: 1500,
        bonusLevels: { ...base.bonusLevels, hull_reinforce: 5 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const maxSetSpy = vi.spyOn(maxStorage, 'setItem');
      const bonus0 = ms.getArmoryBonusSlotRect(0);
      leftClick(ms, bonus0.x + bonus0.w * 0.5, bonus0.y + bonus0.h * 0.5);
      expect(maxSetSpy).toHaveBeenCalledTimes(0);
      expect(maxScene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(5);
      expect(maxScene.getMetaStore().getState().ash).toBe(500);
      expect(ms.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      ms.renderOverlays();
      expect(ms.armoryNoticeLabel.text).toContain('存档已同步');
      expect(ms.armoryNoticeLabel.text).toContain('已达最高等级');
      expect(measure12px(ms.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(ms.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
      maxSetSpy.mockRestore();
      ms.events.emit('shutdown');

      // devCardsReadOnly (?cards=all) parity: cross-tab Ash/level changes still refuse with read-only notice & 0 writes
      const prevSearch = win.location.search;
      win.location.search = '?cards=all';
      try {
        const devStorage = createMemoryStorage();
        saveMetaSave(devStorage, {
          ...base,
          ash: 10,
          totalAshEarned: 10,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        win.localStorage = devStorage;
        const devScene = new AshtideScene();
        devScene.create();
        const ds = devScene as unknown as Wave19Bug1Access;
        ds.openArmory(0);
        saveMetaSave(devStorage, {
          ...base,
          ash: 400,
          totalAshEarned: 400,
          bonusLevels: { ...base.bonusLevels, hull_reinforce: 1 },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const devSetSpy = vi.spyOn(devStorage, 'setItem');
        const dCard0 = ds.getArmoryCardSlotRect(0);
        leftClick(ds, dCard0.x + dCard0.w * 0.5, dCard0.y + dCard0.h * 0.5);
        expect(ds.armoryNotice).toBe('测试卡池模式不可消耗灰烬或改写存档');
        expect(devSetSpy).toHaveBeenCalledTimes(0);

        const dBonus0 = ds.getArmoryBonusSlotRect(0);
        leftClick(ds, dBonus0.x + dBonus0.w * 0.5, dBonus0.y + dBonus0.h * 0.5);
        expect(ds.armoryNotice).toBe('测试卡池模式不可消耗灰烬或改写存档');
        expect(devSetSpy).toHaveBeenCalledTimes(0);

        devSetSpy.mockRestore();
        ds.events.emit('shutdown');
      } finally {
        win.location.search = prevSearch;
      }

      // saveFailed === true parity: single-line '⚠ 未能写入存档' suffix stays <= 450px on both bonus & card sync notices
      let blockWrites = true;
      const failBacking2 = createMemoryStorage();
      saveMetaSave(failBacking2, {
        ...base,
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = {
        getItem: (k: string) => failBacking2.getItem(k),
        setItem: (k: string, v: string) => {
          if (blockWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          failBacking2.setItem(k, v);
        },
        removeItem: (k: string) => failBacking2.removeItem(k),
      };
      const failScene2 = new AshtideScene();
      failScene2.create();
      const fs2 = failScene2 as unknown as Wave19Bug1Access;
      // Trigger persistent saveFailed === true via un-flushed hull_reinforce Lv.1 mutation
      failScene2.getMetaStore().purchaseBonus('hull_reinforce');
      expect(failScene2.getMetaStore().getLastSaveResult().ok).toBe(false);
      fs2.openArmory(0);
      fs2.renderOverlays();
      // Tab B writes ash=400 & ash_salvage=3 (longest bonus name '灰烬收集器', nextCost 275) without flushing hull_reinforce
      saveMetaSave(failBacking2, {
        ...base,
        ash: 400,
        totalAshEarned: 800,
        bonusLevels: { ...base.bonusLevels, ash_salvage: 3 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const fBonus3 = fs2.getArmoryBonusSlotRect(3); // ash_salvage
      leftClick(fs2, fBonus3.x + fBonus3.w * 0.5, fBonus3.y + fBonus3.h * 0.5);
      fs2.renderOverlays();
      expect(fs2.armoryNoticeLabel.text).toContain('存档已同步');
      expect(fs2.armoryNoticeLabel.text).toContain('⚠ 未能写入存档');
      expect(measure12px(fs2.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(fs2.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');

      blockWrites = false;
      fs2.events.emit('shutdown');

      // Card sync notice under saveFailed === true
      const failBacking3 = createMemoryStorage();
      saveMetaSave(failBacking3, {
        ...base,
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      blockWrites = true;
      win.localStorage = {
        getItem: (k: string) => failBacking3.getItem(k),
        setItem: (k: string, v: string) => {
          if (blockWrites) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          failBacking3.setItem(k, v);
        },
        removeItem: (k: string) => failBacking3.removeItem(k),
      };
      const failScene3 = new AshtideScene();
      failScene3.create();
      const fs3 = failScene3 as unknown as Wave19Bug1Access;
      failScene3.getMetaStore().purchaseBonus('hull_reinforce');
      expect(failScene3.getMetaStore().getLastSaveResult().ok).toBe(false);
      fs3.openArmory(0);
      fs3.renderOverlays();
      saveMetaSave(failBacking3, {
        ...base,
        ash: 400,
        totalAshEarned: 400,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const fCard3 = fs3.getArmoryCardSlotRect(3); // 薄壳死斗 (cost 95)
      leftClick(fs3, fCard3.x + fCard3.w * 0.5, fCard3.y + fCard3.h * 0.5);
      fs3.renderOverlays();
      expect(fs3.armoryNoticeLabel.text).toContain('存档已同步');
      expect(fs3.armoryNoticeLabel.text).toContain('⚠ 未能写入存档');
      expect(measure12px(fs3.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);
      expect(noticeWrap?.callback?.(fs3.armoryNoticeLabel.text, fakeTextObj)).not.toContain('\n');
      blockWrites = false;
      fs3.events.emit('shutdown');
    }
  });

  it('47. Wave-19 Bug 2 [P2]: Expanded portrait touch hit rects (>= 44px CSS on 390x844) activate on touch slop margins, stay strictly ignored on desktop clicks, and preserve Settlement 604..614 & Armory gaps', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';

    type Wave19Bug2Access = SceneTestAccess & {
      armoryInputLockMs: number;
      touchArmoryPressedTargetId: string | null;
      touchSettlementPressedTargetId: string | null;
    };

    const emitTouchTap = (
      sTarget: SceneTestAccess,
      pointerId: number,
      x: number,
      y: number,
      onDown?: () => void,
    ): void => {
      sTarget.input.emit('pointerdown', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      onDown?.();
      sTarget.input.emit('pointerup', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    const emitDesktopClick = (sTarget: SceneTestAccess, x: number, y: number): void => {
      sTarget.input.emit('pointerdown', {
        id: 0,
        x,
        y,
        button: 0,
        wasTouch: false,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      sTarget.input.emit('pointerup', {
        id: 0,
        x,
        y,
        button: 0,
        wasTouch: false,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    // --- Part A: Touch scene verifies ALL expanded touch slop margins succeed cleanly ---
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 300,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave19Bug2Access;

      // 1. Armory Preview upward touch slop (y=134 inside TOUCH_ARMORY_PREVIEW_HIT_RECT 132..180) opens Showcase
      s.openArmory(0);
      emitTouchTap(s, 1, ARMORY_PREVIEW_BTN.x + 20, 134, () => {
        expect(s.touchArmoryPressedTargetId).toBe('preview');
      });
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
      advanceMs(scene, 200, 50);

      // 2. TOUCH_SHOWCASE_PREV_HIT_RECT & TOUCH_SHOWCASE_NEXT_HIT_RECT (62x62, 9px slop): tap 8px outside visual edges!
      const nextSlopX = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w + 8; // 504 inside 443..505
      const nextSlopY = SHOWCASE_NEXT_BTN.y - 8; // 134 inside 133..195
      emitTouchTap(s, 2, nextSlopX, nextSlopY, () => {
        expect(s.touchArmoryPressedTargetId).toBe('showcase_next');
      });
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');

      const prevSlopX = SHOWCASE_PREV_BTN.x - 8; // 36 inside 35..97
      const prevSlopY = SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h + 8; // 194 inside 133..195
      emitTouchTap(s, 3, prevSlopX, prevSlopY, () => {
        expect(s.touchArmoryPressedTargetId).toBe('showcase_prev');
      });
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');

      // 3. TOUCH_SHOWCASE_CLOSE_HIT_RECT (y=759..821): tap at top slop (y=761) AND bottom slop (y=819)
      const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
      emitTouchTap(s, 4, closeCx, 761, () => {
        expect(s.touchArmoryPressedTargetId).toBe('showcase_close');
      });
      expect(scene.getTurretShowcaseState().open).toBe(false);
      advanceMs(scene, 200, 50);

      emitTouchTap(s, 5, ARMORY_PREVIEW_BTN.x + 20, 155);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      advanceMs(scene, 200, 50);
      emitTouchTap(s, 6, closeCx, 819, () => {
        expect(s.touchArmoryPressedTargetId).toBe('showcase_close');
      });
      expect(scene.getTurretShowcaseState().open).toBe(false);
      advanceMs(scene, 200, 50);

      // 4. TOUCH_SHOWCASE_LAUNCH_HIT_RECT (y=759..821): tap at top slop (y=761) AND bottom slop (y=819)
      const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
      emitTouchTap(s, 7, ARMORY_PREVIEW_BTN.x + 20, 155);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      advanceMs(scene, 200, 50);
      const simBeforeShowcaseTop = s.sim;
      emitTouchTap(s, 8, launchCx, 761, () => {
        expect(s.touchArmoryPressedTargetId).toBe('showcase_launch');
      });
      expect(s.armoryOpen).toBe(false);
      expect(s.sim).not.toBe(simBeforeShowcaseTop);

      s.openArmory(0);
      emitTouchTap(s, 9, ARMORY_PREVIEW_BTN.x + 20, 155);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      advanceMs(scene, 200, 50);
      const simBeforeShowcaseBottom = s.sim;
      emitTouchTap(s, 10, launchCx, 819, () => {
        expect(s.touchArmoryPressedTargetId).toBe('showcase_launch');
      });
      expect(s.armoryOpen).toBe(false);
      expect(s.sim).not.toBe(simBeforeShowcaseBottom);

      // 5. TOUCH_ARMORY_RESUME_HIT_RECT & TOUCH_ARMORY_MIDRUN_LAUNCH_HIT_RECT (y=781..843)
      s.openArmory(0);
      emitTouchTap(s, 11, 100, 783, () => {
        expect(s.touchArmoryPressedTargetId).toBe('resume');
      });
      expect(s.armoryOpen).toBe(false);

      s.openArmory(0);
      const simBeforeMidRunSlop = s.sim;
      emitTouchTap(s, 12, 350, 841, () => {
        expect(s.touchArmoryPressedTargetId).toBe('launch');
      });
      expect(s.armoryOpen).toBe(false);
      expect(s.sim).not.toBe(simBeforeMidRunSlop);

      // 6. TOUCH_ARMORY_LAUNCH_HIT_RECT (end-screen Armory, y=781..843): y=783 AND y=841 both launch!
      for (const tapY of [783, 841] as const) {
        s.sim.phase = 'defeat';
        s.consumeSimEvents([
          { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
        ]);
        advanceMs(scene, 360, 60);
        s.openArmory(0);
        const simBeforeEndLaunch = s.sim;
        emitTouchTap(s, 20 + tapY, 270, tapY, () => {
          expect(s.touchArmoryPressedTargetId).toBe('launch');
        });
        expect(s.armoryOpen).toBe(false);
        expect(s.sim).not.toBe(simBeforeEndLaunch);
      }

      // 7. Settlement touch slop: CTA upward slop (y=552), Quick Restart downward slop (y=672), AND 604..614 gap strictly non-activating!
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
      ]);
      advanceMs(scene, 950, 50);
      const simOnSettlement = s.sim;
      const ctaCx = SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5;
      const restartCx = SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5;

      // Gap 604..614 (y=605, 609, 613) AND milestone bar above CTA touch rect (y=542) MUST NOT activate!
      for (const gapY of [542, 605, 609, 613] as const) {
        emitTouchTap(s, 100 + gapY, ctaCx, gapY, () => {
          expect(s.touchSettlementPressedTargetId).toBeNull();
        });
        expect(s.armoryOpen).toBe(false);
        expect(s.sim).toBe(simOnSettlement);
      }

      // CTA upward slop (y=552 inside 551..604) opens Armory cleanly!
      emitTouchTap(s, 120, ctaCx, 552, () => {
        expect(s.touchSettlementPressedTargetId).toBe('cta');
      });
      expect(s.armoryOpen).toBe(true);
      expect(s.sim).toBe(simOnSettlement);

      // Fresh defeat for Quick Restart downward slop (y=672 inside 614..675)
      advanceMs(scene, 260, 50);
      emitTouchTap(s, 121, 270, 812); // launch fresh run
      expect(s.armoryOpen).toBe(false);
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
      ]);
      advanceMs(scene, 950, 50);
      const simBeforeQuickRestart = s.sim;

      emitTouchTap(s, 122, restartCx, 672, () => {
        expect(s.touchSettlementPressedTargetId).toBe('restart');
      });
      expect(s.armoryOpen).toBe(false);
      expect(s.sim).not.toBe(simBeforeQuickRestart);
      expect(s.sim.phase).toBe('combat');

      s.events.emit('shutdown');
    }

    // --- Part B: Desktop scene verifies ALL expanded slop margins remain STRICT (miss on desktop!) ---
    {
      const storage = createMemoryStorage();
      saveMetaSave(storage, {
        ...createDefaultMetaSaveData(),
        ash: 300,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave19Bug2Access;
      s.openArmory(0);

      // Desktop clicks in Armory slop margins miss!
      const simBeforeDesktop = s.sim;
      emitDesktopClick(s, ARMORY_PREVIEW_BTN.x + 20, 134); // above ARMORY_PREVIEW_BTN.y (142)
      expect(scene.getTurretShowcaseState().open).toBe(false);
      emitDesktopClick(s, 100, 783); // above ARMORY_RESUME_BTN.y (788)
      emitDesktopClick(s, 100, 841); // below ARMORY_RESUME_BTN bottom (836)
      emitDesktopClick(s, 350, 783); // above ARMORY_MIDRUN_LAUNCH_BTN.y (788)
      emitDesktopClick(s, 350, 841); // below ARMORY_MIDRUN_LAUNCH_BTN bottom (836)
      expect(s.armoryOpen).toBe(true);
      expect(s.sim).toBe(simBeforeDesktop);

      // Desktop clicks in Showcase slop margins miss!
      emitDesktopClick(s, ARMORY_PREVIEW_BTN.x + 20, 155);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      advanceMs(scene, 200, 50);

      emitDesktopClick(s, SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w + 8, SHOWCASE_NEXT_BTN.y - 8);
      emitDesktopClick(s, SHOWCASE_PREV_BTN.x - 8, SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h + 8);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');

      const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
      const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
      emitDesktopClick(s, launchCx, 761);
      emitDesktopClick(s, launchCx, 819);
      emitDesktopClick(s, closeCx, 761);
      emitDesktopClick(s, closeCx, 819);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(s.armoryOpen).toBe(true);
      expect(s.sim).toBe(simBeforeDesktop);

      // Desktop click on Settlement Quick Restart downward slop (y=672) remains strict (does NOT quick-restart; opens Armory per desktop canvas rule)
      emitDesktopClick(s, closeCx, SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5);
      advanceMs(scene, 200, 50);
      emitDesktopClick(s, 100, 812); // resume
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
      ]);
      advanceMs(scene, 950, 50);
      const simDesktopSettlement = s.sim;
      emitDesktopClick(s, SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5, 672);
      expect(s.sim).toBe(simDesktopSettlement); // did NOT quick-restart!
      expect(s.armoryOpen).toBe(true); // desktop outside-quick-restart click opens Armory

      s.events.emit('shutdown');
    }
  });

  it('48. Wave-20B Bug 5 [P2]: 390x844 Settlement 5-line overlayStats uses 15px/lineSpacing=5 clearing SETTLEMENT_BREAKDOWN_Y (>=10px) & SETTLEMENT_MILESTONE_BAR.y (>=7px) under worst-case CJK metrics, and TOUCH_SETTLEMENT_CTA_HIT_RECT reaches >= 44 CSS px while preserving the 604..614 gap', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';

    const storage = createMemoryStorage();
    saveMetaSave(storage, {
      ...createDefaultMetaSaveData(),
      ash: 120,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    win.localStorage = storage;

    type Bug5Access = SceneTestAccess & {
      touchSettlementPressedTargetId: string | null;
      overlayStats: SceneTestAccess['overlayStats'] & {
        fontSizePx: number;
        lineSpacing: number;
        cjkLineHeightRatio: number;
      };
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Bug5Access;

    // Trigger normal-meta defeat Settlement with 5-line overlayStats
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
    ]);
    advanceMs(scene, 950, 50);

    // 1. overlayStats uses 15px / lineSpacing: 5 centered at y=456 with 5 lines
    const lines = s.overlayStats.text.split('\n');
    expect(lines).toHaveLength(5);
    expect(s.overlayStats.y).toBe(456);
    expect(s.overlayStats.fontSizePx).toBe(15);
    expect(s.overlayStats.lineSpacing).toBe(5);

    // 2. Worst-case CJK 5-line block height (1.40x fontSize per line) <= 126px,
    //    clearing BOTH SETTLEMENT_BREAKDOWN_Y bottom (>= 10px) AND SETTLEMENT_MILESTONE_BAR.y (>= 7px)!
    const worstCaseCjkRatio = 1.4;
    const worstCaseStatsHeight =
      lines.length * (s.overlayStats.fontSizePx * worstCaseCjkRatio) +
      (lines.length - 1) * s.overlayStats.lineSpacing;
    expect(worstCaseStatsHeight).toBeLessThanOrEqual(126);

    const breakdownBottom = SETTLEMENT_BREAKDOWN_Y + 12 * worstCaseCjkRatio * 0.5; // 382.4
    const statsTop = s.overlayStats.y - worstCaseStatsHeight * 0.5;
    const statsBottom = s.overlayStats.y + worstCaseStatsHeight * 0.5;
    expect(statsTop - breakdownBottom).toBeGreaterThanOrEqual(10);
    expect(SETTLEMENT_MILESTONE_BAR.y - statsBottom).toBeGreaterThanOrEqual(7);

    // 3. TOUCH_SETTLEMENT_CTA_HIT_RECT expands upward to y=543..604 (61 logical px = 44.06 CSS px >= 44 CSS px on 390x844)
    //    while strictly preserving the 604..614 inter-CTA dead-zone gap & missing y <= 542!
    expect(TOUCH_SETTLEMENT_CTA_HIT_RECT).toEqual({
      x: SETTLEMENT_CTA_BTN.x,
      y: 543,
      w: SETTLEMENT_CTA_BTN.w,
      h: 61,
    });
    expect(TOUCH_SETTLEMENT_CTA_HIT_RECT.h * (390 / 540)).toBeGreaterThanOrEqual(44);
    expect(TOUCH_SETTLEMENT_CTA_HIT_RECT.y + TOUCH_SETTLEMENT_CTA_HIT_RECT.h).toBe(
      SETTLEMENT_CTA_BTN.y + SETTLEMENT_CTA_BTN.h,
    );
    expect(
      TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT.y -
        (TOUCH_SETTLEMENT_CTA_HIT_RECT.y + TOUCH_SETTLEMENT_CTA_HIT_RECT.h),
    ).toBe(10);
    const emitTouchTap = (
      pointerId: number,
      x: number,
      y: number,
      onDown?: () => void,
    ): void => {
      s.input.emit('pointerdown', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      onDown?.();
      s.input.emit('pointerup', {
        id: pointerId,
        x,
        y,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    const ctaCx = SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5;
    const simOnSettlement = s.sim;

    // Strictly above CTA touch rect (y=542) AND exact 604..614 gap (y=605, 609, 613) MUST NOT activate!
    for (const missY of [542, 605, 609, 613] as const) {
      emitTouchTap(200 + missY, ctaCx, missY, () => {
        expect(s.touchSettlementPressedTargetId, `y=${missY} misses CTA`).toBeNull();
      });
      expect(s.armoryOpen).toBe(false);
      expect(s.sim).toBe(simOnSettlement);
    }

    // Expanded top edge of 61px (= 44.06 CSS px on 390x844) CTA touch hit rect (y=543, 544) arms 'cta' and opens Armory!
    expect(61 * (390 / 540)).toBeGreaterThanOrEqual(44);
    emitTouchTap(250, ctaCx, 543, () => {
      expect(s.touchSettlementPressedTargetId).toBe('cta');
    });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simOnSettlement);

    s.events.emit('shutdown');
  });

  it('49. [Wave-21A Feature 1] Armory affordableTotal===0 next-milestone + try-before-you-buy guidance in computeArmoryGuidanceView & live renderArmoryOverlay (touch/desktop, width fallbacks, suppressors, 0 idle redraws)', () => {
    const baseInput: ArmoryGuidanceInput = {
      affordableTurrets: 0,
      affordableCards: 0,
      affordableBonuses: 0,
      isTouchMode: false,
      isFromEndScreen: true,
      midRunChanged: false,
      activeMidRunProgress: false,
      saveFailed: false,
      devCardsReadOnly: false,
    };

    // 1. Omitting nextCheapestUnlock or passing null preserves legacy default notices byte-for-byte
    expect(computeArmoryGuidanceView({ ...baseInput, isTouchMode: true }).defaultNotice).toBe(
      '轻点炮型装配或试射 · 轻点解锁规则卡与改装',
    );
    expect(
      computeArmoryGuidanceView({ ...baseInput, isTouchMode: true, nextCheapestUnlock: null })
        .defaultNotice,
    ).toBe('轻点炮型装配或试射 · 轻点解锁规则卡与改装');
    expect(
      computeArmoryGuidanceView({ ...baseInput, nextCheapestUnlock: null }).defaultNotice,
    ).toBe('1-6/点击装炮 · 点击解锁规则卡与改装 · [Enter / Space / H] 出击');

    // 2. Valid nextCheapestUnlock when affordableTotal === 0 surfaces goal-pulling touch & desktop copy in calm state
    const touchMilestone = computeArmoryGuidanceView({
      ...baseInput,
      isTouchMode: true,
      nextCheapestUnlock: { name: '  壁垒补强  ', missingAsh: 8 },
    });
    expect(touchMilestone.hasActionableGuidance).toBe(false);
    expect(touchMilestone.noticeIsHighlighted).toBe(false);
    expect(touchMilestone.affordableTotal).toBe(0);
    expect(touchMilestone.defaultNotice).toBe('距「壁垒补强」还差 8 灰烬 · 轻点未解锁炮型试射');
    expect(estimateCjk12PxWidth(touchMilestone.defaultNotice)).toBeLessThanOrEqual(
      ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
    );
    expect(touchMilestone.turretsHeaderColor).toBe('#93c5fd');
    expect(touchMilestone.cardsHeaderColor).toBe('#7cc7e8');
    expect(touchMilestone.bonusesHeaderColor).toBe('#8fb88a');

    const desktopMilestone = computeArmoryGuidanceView({
      ...baseInput,
      isTouchMode: false,
      nextCheapestUnlock: { name: '灰烬收集器', missingAsh: 25 },
    });
    expect(desktopMilestone.hasActionableGuidance).toBe(false);
    expect(desktopMilestone.noticeIsHighlighted).toBe(false);
    expect(desktopMilestone.defaultNotice).toBe('距「灰烬收集器」还差 25 灰烬 · 点击未解锁炮型试射');
    expect(estimateCjk12PxWidth(desktopMilestone.defaultNotice)).toBeLessThanOrEqual(
      ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
    );

    // 2b. [P2-1] When all 6 turrets are already unlocked (hasLockedTurret === false), avoid contradictory "未解锁炮型" copy
    const touchAllTurretsUnlocked = computeArmoryGuidanceView({
      ...baseInput,
      isTouchMode: true,
      hasLockedTurret: false,
      nextCheapestUnlock: { name: '壁垒补强', missingAsh: 8 },
    });
    expect(touchAllTurretsUnlocked.hasActionableGuidance).toBe(false);
    expect(touchAllTurretsUnlocked.noticeIsHighlighted).toBe(false);
    expect(touchAllTurretsUnlocked.defaultNotice).toBe('距「壁垒补强」还差 8 灰烬 · 轻点「试射当前炮」试射');
    expect(touchAllTurretsUnlocked.defaultNotice).not.toContain('未解锁炮型');
    expect(estimateCjk12PxWidth(touchAllTurretsUnlocked.defaultNotice)).toBeLessThanOrEqual(
      ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
    );

    const desktopAllTurretsUnlocked = computeArmoryGuidanceView({
      ...baseInput,
      isTouchMode: false,
      hasLockedTurret: false,
      nextCheapestUnlock: { name: '灰烬收集器', missingAsh: 25 },
    });
    expect(desktopAllTurretsUnlocked.hasActionableGuidance).toBe(false);
    expect(desktopAllTurretsUnlocked.noticeIsHighlighted).toBe(false);
    expect(desktopAllTurretsUnlocked.defaultNotice).toBe('距「灰烬收集器」还差 25 灰烬 · 点「试射当前炮」试射');
    expect(desktopAllTurretsUnlocked.defaultNotice).not.toContain('未解锁炮型');
    expect(estimateCjk12PxWidth(desktopAllTurretsUnlocked.defaultNotice)).toBeLessThanOrEqual(
      ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
    );

    // Explicit hasLockedTurret: true matches omitted default
    expect(
      computeArmoryGuidanceView({
        ...baseInput,
        isTouchMode: true,
        hasLockedTurret: true,
        nextCheapestUnlock: { name: '壁垒补强', missingAsh: 8 },
      }).defaultNotice,
    ).toBe('距「壁垒补强」还差 8 灰烬 · 轻点未解锁炮型试射');

    // Width guard still drops suffix cleanly when hasLockedTurret === false with abnormally long name
    expect(
      computeArmoryGuidanceView({
        ...baseInput,
        isTouchMode: true,
        hasLockedTurret: false,
        nextCheapestUnlock: { name: '超长测试改装名称一二三四五六七八九十甲乙丙丁戊己', missingAsh: 12 },
      }).defaultNotice,
    ).toBe('距「超长测试改装名称一二三四五六七八九十甲乙丙丁戊己」还差 12 灰烬');

    // 3. Invalid / blank / non-positive / non-finite nextCheapestUnlock falls back cleanly to legacy default
    for (const bad of [
      { name: '', missingAsh: 10 },
      { name: '   ', missingAsh: 10 },
      { name: '壁垒补强', missingAsh: 0 },
      { name: '壁垒补强', missingAsh: -5 },
      { name: '壁垒补强', missingAsh: Number.NaN },
      { name: '壁垒补强', missingAsh: Number.POSITIVE_INFINITY },
      { name: '壁垒补强', missingAsh: 0.4 },
    ]) {
      expect(
        computeArmoryGuidanceView({ ...baseInput, isTouchMode: true, nextCheapestUnlock: bad })
          .defaultNotice,
      ).toBe('轻点炮型装配或试射 · 轻点解锁规则卡与改装');
    }

    // 4. Width guard: abnormally long name drops suffix first, and ultra-long name falls back to default notice
    const longNameFitsBaseOnly = '超长测试改装名称一二三四五六七八九十甲乙丙丁戊己';
    const longNameView = computeArmoryGuidanceView({
      ...baseInput,
      isTouchMode: true,
      nextCheapestUnlock: { name: longNameFitsBaseOnly, missingAsh: 12 },
    });
    expect(longNameView.defaultNotice).toBe(`距「${longNameFitsBaseOnly}」还差 12 灰烬`);
    expect(estimateCjk12PxWidth(longNameView.defaultNotice)).toBeLessThanOrEqual(
      ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
    );

    const ultraLongName = '超长测试改装名称一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳';
    const ultraLongView = computeArmoryGuidanceView({
      ...baseInput,
      isTouchMode: true,
      nextCheapestUnlock: { name: ultraLongName, missingAsh: 12 },
    });
    expect(ultraLongView.defaultNotice).toBe('轻点炮型装配或试射 · 轻点解锁规则卡与改装');

    // 5. Suppressed when saveFailed, midRunChanged, devCardsReadOnly, or affordableTotal > 0
    expect(
      computeArmoryGuidanceView({
        ...baseInput,
        saveFailed: true,
        nextCheapestUnlock: { name: '壁垒补强', missingAsh: 8 },
      }).defaultNotice,
    ).toBe('存档写入失败（可能处于无痕模式或空间不足）');
    expect(
      computeArmoryGuidanceView({
        ...baseInput,
        isFromEndScreen: false,
        midRunChanged: true,
        nextCheapestUnlock: { name: '壁垒补强', missingAsh: 8 },
      }).defaultNotice,
    ).toBe('新装备/改装将于下局生效 · [Esc] / [H] 返回战斗');
    expect(
      computeArmoryGuidanceView({
        ...baseInput,
        isTouchMode: true,
        devCardsReadOnly: true,
        nextCheapestUnlock: { name: '壁垒补强', missingAsh: 8 },
      }).defaultNotice,
    ).toBe('轻点炮型装配或试射 · 轻点解锁规则卡与改装');
    expect(
      computeArmoryGuidanceView({
        ...baseInput,
        affordableBonuses: 1,
        isTouchMode: true,
        nextCheapestUnlock: { name: '壁垒补强', missingAsh: 8 },
      }).defaultNotice,
    ).toBe('▼ 下方永久改装可解锁 1 项 · 轻点金框强化');

    // 6. Live AshtideScene renderArmoryOverlay integration: desktop + touch + maxed fallback + 0 idle redraws
    const storage = createMemoryStorage();
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = storage;

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 12,
      totalAshEarned: 12,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 8 灰烬 · 点击未解锁炮型试射');
    expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');
    expect(contrastRatioHex(cssHexToInt('#7dd3fc'), 1, 0x11151d)).toBeGreaterThanOrEqual(4.5);

    // 60 steady idle frames produce 0 redraws
    const idleClearsDesktop = s.overlayGfx.clearCalls;
    for (let f = 0; f < 60; f += 1) {
      scene.update(1000 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(idleClearsDesktop);

    // Switch to touch mode -> updates cleanly to touch copy
    s.input.emit('pointerdown', {
      id: 1,
      x: 270,
      y: 120,
      button: 0,
      wasTouch: true,
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 1,
      x: 270,
      y: 120,
      button: 0,
      wasTouch: true,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 8 灰烬 · 轻点未解锁炮型试射');
    expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');

    // [P2-1] All 6 turrets unlocked (炮型 6/6) with remaining bonuses at affordableTotal === 0 -> non-contradictory touch & desktop copy
    scene.getMetaStore().resetForTesting({
      ash: 12,
      totalAshEarned: 1000,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99800);
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 8 灰烬 · 轻点「试射当前炮」试射');
    expect(s.armoryNoticeLabel.text).not.toContain('未解锁炮型');
    expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');

    // Fully maxed Armory (nextCheapestUnlock === null, matching active run loadout) falls back cleanly to calm touch default notice
    scene.getMetaStore().resetForTesting({
      ash: 0,
      totalAshEarned: 5000,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
      unlockedCardIds: [
        'ballistics-trifurcate-prism',
        'chassis-kill-vent',
        'survival-redline-adrenaline',
        'chassis-overheat-blast',
        'ballistics-ricochet-edge',
        'tide-blood-surge',
        'chassis-cold-bore-chamber',
        'survival-recoil-bulwark',
        'ballistics-shrapnel-deathburst',
        'tide-glass-bounty',
      ],
      bonusLevels: {
        hull_reinforce: 5,
        barrel_calibration: 5,
        cooling_manifold: 5,
        ash_salvage: 4,
      },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.startNewRun(99801);
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toBe('轻点炮型装配或试射 · 轻点解锁规则卡与改装');
    expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');

    s.events.emit('shutdown');

    // [P2-1] Live desktop check with all 6 turrets unlocked (炮型 6/6) + remaining bonuses at affordableTotal === 0
    const desktopAllTurretsScene = new AshtideScene();
    desktopAllTurretsScene.getMetaStore().resetForTesting({
      ash: 12,
      totalAshEarned: 1000,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    desktopAllTurretsScene.create();
    const ds = desktopAllTurretsScene as unknown as SceneTestAccess;
    ds.openArmory(0);
    ds.renderOverlays();
    expect(ds.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 8 灰烬 · 点「试射当前炮」试射');
    expect(ds.armoryNoticeLabel.text).not.toContain('未解锁炮型');
    expect(ds.armoryNoticeLabel.style.color).toBe('#7dd3fc');
    ds.events.emit('shutdown');
  });

  it('50. [Wave-21A Feature 2] Showcase locked_insufficient plays tactile audio + 2200ms amber guidance hint (with affordableCount branching, wallSafeDt expiry, lifecycle clear, warning precedence, readOnly suppression) + Armory touch copy parity', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    win.location.search = '';
    const storage = createMemoryStorage();
    win.localStorage = storage;

    type Feature2SceneAccess = SceneTestAccess & {
      armoryNotice: string;
      armoryInputLockMs: number;
      armoryMidRunRestartArmed: boolean;
      showcaseInsufficientHintText: string;
      showcaseInsufficientHintMs: number;
      getArmoryTurretSlotRect: (i: number) => { x: number; y: number; w: number; h: number };
      closeTurretShowcase: () => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
      closeArmoryAndLaunch: (fromPointerClick?: boolean) => void;
    };

    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;

    // --- Part A: 20 Ash (2 affordable Lv.1 bonuses) -> locked ridgebreaker (cost 80, missing 60) ---
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Feature2SceneAccess;

      // Already-selected turret copy parity: desktop stays exact '点「试射当前炮」试射', touch uses '轻点「试射当前炮」试射'
      s.openArmory(0);
      const slot0 = s.getArmoryTurretSlotRect(0);
      leftClick(s, slot0.x + slot0.w * 0.5, slot0.y + slot0.h * 0.5);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain('· 点「试射当前炮」试射');
      expect(s.armoryNoticeLabel.text).not.toContain('轻点「试射当前炮」试射');

      s.input.emit('pointerdown', {
        id: 10,
        x: slot0.x + slot0.w * 0.5,
        y: slot0.y + slot0.h * 0.5,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 10,
        x: slot0.x + slot0.w * 0.5,
        y: slot0.y + slot0.h * 0.5,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toContain('· 轻点「试射当前炮」试射');
      expect(estimateCjk12PxWidth(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(450);

      // Open Showcase on locked ridgebreaker (cost 80, ash 20 -> missing 60, affordableCount = 2)
      s.armoryNotice = '';
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(nextCx, nextCy, false);
      scene.update(300, 16.67);
      expect(s.showcaseLaunchLabel.text).toBe('还差 60 灰烬');
      expect(s.showcaseHintLabel.text).toBe('拖动靶道试射 · 下方左右滑逛全部 6 门炮');

      const lockedClickSpy = vi.spyOn(s.soundEngine, 'playOverheatLockedClick');
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(lockedClickSpy).toHaveBeenCalledTimes(1);
      expect(s.armoryNotice).toBe(''); // zero hidden armoryNotice pollution
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      expect(s.showcaseInsufficientHintText).toBe('还差 60 灰烬 · 返回军械库可先强化 2 项');
      expect(estimateCjk11PxWidth(s.showcaseInsufficientHintText)).toBeLessThanOrEqual(428);

      scene.update(316, 16);
      expect(s.showcaseHintLabel.text).toBe('还差 60 灰烬 · 返回军械库可先强化 2 项');
      expect(s.showcaseHintLabel.style.color).toBe('#fbbf24');
      expect(contrastRatioHex(cssHexToInt('#fbbf24'), 1, 0x11151d)).toBeGreaterThan(9.0);

      // Non-monotonic backwards timestamp (wallSafeDt === 0) must NOT prematurely expire hint
      const hintMsBeforeBackwards = s.showcaseInsufficientHintMs;
      scene.update(100, 50);
      expect(s.showcaseInsufficientHintMs).toBe(hintMsBeforeBackwards);

      // Advance 1000ms forward (< 2200ms) -> hint remains active in amber
      for (let i = 0; i < 20; i += 1) {
        scene.update(366 + i * 50, 50);
      }
      expect(s.showcaseInsufficientHintMs).toBeGreaterThan(0);
      expect(s.showcaseHintLabel.text).toBe('还差 60 灰烬 · 返回军械库可先强化 2 项');
      expect(s.showcaseHintLabel.style.color).toBe('#fbbf24');

      // Advance remaining 1300ms -> expires cleanly back to default hintText & #cbd5e1
      for (let i = 0; i < 26; i += 1) {
        scene.update(1400 + i * 50, 50);
      }
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');
      expect(s.showcaseHintLabel.text).toBe('拖动靶道试射 · 下方左右滑逛全部 6 门炮');
      expect(s.showcaseHintLabel.style.color).toBe('#cbd5e1');

      // --- Part B: 5 Ash (affordableCount === 0) -> alternative guidance copy + lifecycle clears ---
      scene.getMetaStore().resetForTesting({
        ash: 5,
        totalAshEarned: 5,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.update(3000, 16);
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(lockedClickSpy).toHaveBeenCalledTimes(2);
      expect(s.showcaseInsufficientHintText).toBe('还差 75 灰烬 · 返回军械库出击再攒灰烬');
      scene.update(3016, 16);
      expect(s.showcaseHintLabel.text).toBe('还差 75 灰烬 · 返回军械库出击再攒灰烬');
      expect(s.showcaseHintLabel.style.color).toBe('#fbbf24');

      // [P2-2] Mid-run progress (activeMidRunProgress === true) avoids "出击" and surfaces "继续战斗攒灰烬"
      s.sim.kills = 12;
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(lockedClickSpy).toHaveBeenCalledTimes(3);
      expect(s.showcaseInsufficientHintText).toBe('还差 75 灰烬 · 返回军械库继续战斗攒灰烬');
      expect(s.showcaseInsufficientHintText).not.toContain('出击');
      expect(estimateCjk11PxWidth(s.showcaseInsufficientHintText)).toBeLessThanOrEqual(428);
      scene.update(3032, 16);
      expect(s.showcaseHintLabel.text).toBe('还差 75 灰烬 · 返回军械库继续战斗攒灰烬');
      expect(s.showcaseHintLabel.style.color).toBe('#fbbf24');
      s.sim.kills = 0;

      // Stepping to next turret clears transient hint immediately
      s.handleArmoryClick(nextCx, nextCy, false);
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');

      // Re-trigger and verify closeTurretShowcase clears
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      s.closeTurretShowcase();
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');

      // Re-open, trigger, and verify closeArmoryResumeRun clears
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(nextCx, nextCy, false);
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      s.closeArmoryResumeRun(false);
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');

      // Re-open, trigger, and verify openArmory & closeArmoryAndLaunch & shutdown clear
      s.openArmory(0);
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(nextCx, nextCy, false);
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      s.openArmory(0);
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');

      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(nextCx, nextCy, false);
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      s.closeArmoryAndLaunch(false);
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');

      // Re-open, trigger, verify shutdown clears cleanly
      s.openArmory(0);
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(scene, 200, 50);
      s.handleArmoryClick(nextCx, nextCy, false);
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      lockedClickSpy.mockRestore();
      s.events.emit('shutdown');
      expect(s.showcaseInsufficientHintMs).toBe(0);
      expect(s.showcaseInsufficientHintText).toBe('');
    }

    // --- Part C: saveFailedWarning takes visual precedence (#fca5a5) over transient amber hint ---
    {
      const backing = createMemoryStorage();
      let blockWrites = false;
      win.localStorage = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) {
            throw new DOMException('QuotaExceededError', 'QuotaExceededError');
          }
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const failScene = new AshtideScene();
      failScene.getMetaStore().resetForTesting({
        ash: 5,
        totalAshEarned: 5,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      failScene.create();
      const fs = failScene as unknown as Feature2SceneAccess;

      blockWrites = true;
      failScene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 1, kills: 0 });
      expect(failScene.getMetaStore().getLastSaveResult().ok).toBe(false);

      fs.openArmory(0);
      fs.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(failScene, 200, 50);
      fs.handleArmoryClick(nextCx, nextCy, false);
      fs.handleArmoryClick(launchCx, launchCy, false);
      failScene.update(400, 16);
      expect(fs.showcaseHintLabel.text).toBe('⚠ 存档写入失败：本次解锁仅留当前会话');
      expect(fs.showcaseHintLabel.style.color).toBe('#fca5a5');
      fs.events.emit('shutdown');
    }

    // --- Part D: ?cards=all (readOnly) stays silent and does NOT trigger insufficient-ash audio or amber hint ---
    win.location.search = '?cards=all';
    win.localStorage = createMemoryStorage();
    try {
      const roScene = new AshtideScene();
      roScene.create();
      const rs = roScene as unknown as Feature2SceneAccess;
      rs.openArmory(0);
      rs.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(roScene, 200, 50);
      rs.handleArmoryClick(nextCx, nextCy, false);
      roScene.update(300, 16);
      expect(rs.showcaseLaunchLabel.text).toBe('测试模式只读');

      const roClickSpy = vi.spyOn(rs.soundEngine, 'playOverheatLockedClick');
      rs.handleArmoryClick(launchCx, launchCy, false);
      expect(roClickSpy).toHaveBeenCalledTimes(0);
      expect(rs.showcaseInsufficientHintMs).toBe(0);
      expect(rs.showcaseInsufficientHintText).toBe('');
      roScene.update(320, 16);
      expect(rs.showcaseHintLabel.text).toBe('测试卡池模式不可消耗灰烬 · 仅限实弹试射');
      expect(rs.showcaseHintLabel.style.color).toBe('#cbd5e1');
      roClickSpy.mockRestore();
      rs.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
    }
  });

  it('51. [Wave-21A Feature 3] Settlement saveFailed early warning in buildRunSettlementViewState & live renderEndOverlay (touch/desktop widths, #fca5a5 WCAG AA, stress suppression, storage-heal cache reset)', () => {
    const baseViewInput = {
      active: true,
      isStressMode: false,
      outcome: 'defeat' as const,
      tideReached: 5,
      kills: 45,
      scrap: 240,
      score: 1200,
      runDurationMs: 52_000,
      settlement: {
        outcome: 'defeat' as const,
        finalTide: 5,
        kills: 45,
        tideAsh: 20,
        killAsh: 1,
        victoryBonusAsh: 0,
        salvageLevel: 0,
        salvageMultiplier: 1,
        totalAshEarned: 21,
        previousAsh: 0,
        newAshBalance: 21,
        isNewBestTide: true,
        prevBestTide: 0,
        newBestTide: 5,
      },
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
    };

    // 1. Pure buildRunSettlementViewState contract: omitted/false, desktop/touch saveFailed, width bounds, stress clamp
    const omitted = buildRunSettlementViewState(baseViewInput);
    const explicitFalse = buildRunSettlementViewState({ ...baseViewInput, saveFailed: false });
    expect(omitted.saveFailed).toBe(false);
    expect(explicitFalse).toEqual(omitted);

    const desktopWarn = buildRunSettlementViewState({
      ...baseViewInput,
      isTouchMode: false,
      saveFailed: true,
    });
    expect(desktopWarn.saveFailed).toBe(true);
    expect(desktopWarn.secondaryHintText).toBe('⚠ 存档写入失败 · 仅留当前会话 · [Enter/R] 继续');
    expect(estimateCjk13PxWidth(desktopWarn.secondaryHintText)).toBeLessThanOrEqual(388);
    expect(estimateCjk13PxWidth(desktopWarn.secondaryHintText) * 1.1).toBeLessThanOrEqual(428);

    const touchWarn = buildRunSettlementViewState({
      ...baseViewInput,
      isTouchMode: true,
      saveFailed: true,
    });
    expect(touchWarn.saveFailed).toBe(true);
    expect(touchWarn.secondaryHintText).toBe('⚠ 存档写入失败 · 仅留当前会话 · 轻点上方继续');
    expect(touchWarn.secondaryHintText).not.toMatch(/Enter|Space|\[H\]|\[R\]/);
    expect(estimateCjk13PxWidth(touchWarn.secondaryHintText)).toBeLessThanOrEqual(388);
    expect(estimateCjk13PxWidth(touchWarn.secondaryHintText) * 1.1).toBeLessThanOrEqual(428);

    const stressSuppressed = buildRunSettlementViewState({
      ...baseViewInput,
      isStressMode: true,
      isTouchMode: false,
      saveFailed: true,
    });
    expect(stressSuppressed.saveFailed).toBe(false);
    expect(stressSuppressed.secondaryHintText).toBe('点击画布或按 R 立即重开');

    // 2. Live AshtideScene Settlement: .bak write failure surfaces #fca5a5 overlayHint (desktop & touch) and heals cleanly on visibilitychange retryBackupMirror()
    const META_BAK_KEY = 'ashtide.meta.save.bak';
    const docListeners = new Map<string, Set<() => void>>();
    const mockDoc = {
      hidden: false,
      addEventListener: (event: string, fn: () => void) => {
        let set = docListeners.get(event);
        if (!set) {
          set = new Set();
          docListeners.set(event, set);
        }
        set.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        docListeners.get(event)?.delete(fn);
      },
    };
    const origDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = mockDoc;

    const backing = createMemoryStorage();
    let blockBackup = true;
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    win.location.search = '';
    win.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockBackup && k === META_BAK_KEY) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    try {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 5, kills: 45, score: 1200 },
      ]);
      advanceMs(scene, 950, 50);

      // Desktop saveFailed warning on Settlement view + overlayHint (#fca5a5 WCAG AA)
      const desktopLiveView = scene.getRunSettlementViewState()!;
      expect(desktopLiveView.saveFailed).toBe(true);
      expect(desktopLiveView.secondaryHintText).toBe(
        '⚠ 存档写入失败 · 仅留当前会话 · [Enter/R] 继续',
      );
      expect(s.overlayHint.text).toBe('⚠ 存档写入失败 · 仅留当前会话 · [Enter/R] 继续');
      expect(s.overlayHint.style.color).toBe('#fca5a5');
      expect(contrastRatioHex(cssHexToInt('#fca5a5'), 1, 0x161922)).toBeGreaterThanOrEqual(4.5);

      // Steady-state post-roll frames stay strictly 0 redraws
      const steadyClears = s.overlayGfx.clearCalls;
      for (let f = 0; f < 40; f += 1) {
        scene.update(2000 + f * 16.67, 16.67);
      }
      expect(s.overlayGfx.clearCalls).toBe(steadyClears);

      // Touch mode updates warning copy to touch variant cleanly
      s.input.emit('pointerdown', {
        id: 1,
        x: 270,
        y: 300,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 1,
        x: 270,
        y: 300,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      scene.update(3000, 16.67);
      expect(scene.getRunSettlementViewState()!.secondaryHintText).toBe(
        '⚠ 存档写入失败 · 仅留当前会话 · 轻点上方继续',
      );
      expect(s.overlayHint.text).toBe('⚠ 存档写入失败 · 仅留当前会话 · 轻点上方继续');
      expect(s.overlayHint.style.color).toBe('#fca5a5');

      // Storage quota recovers -> visibilitychange triggers retryBackupMirror() -> Settlement cache invalidates and restores normal #fbbf24 hint!
      blockBackup = false;
      mockDoc.hidden = false;
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      scene.update(3050, 16.67);
      expect(scene.getMetaStore().getLastSaveResult()).toEqual({ ok: true });
      expect(scene.getRunSettlementViewState()!.saveFailed).toBe(false);
      expect(s.overlayHint.text).toBe('轻点上方「前往军械库」或「再来一局」');
      expect(s.overlayHint.style.color).toBe('#fbbf24');

      s.events.emit('shutdown');
    } finally {
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });

  it('52. [Wave-22A] Live Showcase 6-turret roster progress strip wiring in renderTurretShowcaseOverlay (0-GC, 0-earcut, live switching/unlocking, ?cards=all readOnly)', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    const getRosterPips = (
      rects: ReadonlyArray<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>,
    ) =>
      rects
        .filter(
          (r) =>
            r.x >= SHOWCASE_ROSTER_STRIP_RECT.x &&
            r.x + r.w <= SHOWCASE_ROSTER_STRIP_RECT.x + SHOWCASE_ROSTER_STRIP_RECT.w &&
            r.y >= SHOWCASE_ROSTER_STRIP_RECT.y &&
            r.y + r.h <= SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h,
        )
        .sort((a, b) => a.x - b.x);

    const prevCx = SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w * 0.5;
    const prevCy = SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h * 0.5;
    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;

    try {
      // --- Part A: Live normal profile (100 ash, ashrain unlocked & equipped, ridgebreaker cost 80 affordable) ---
      const mem = createMemoryStorage();
      const seed = createDefaultMetaSaveData();
      saveMetaSave(mem, { ...seed, ash: 100, totalAshEarned: 100 });
      win.location.search = '';
      win.localStorage = mem;

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.openArmory(0);
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(scene, 200, 50);

      // Zero-GC invariant: steady-state renderTurretShowcaseOverlay calls neither getCatalogSnapshot() nor getState()
      const snapshotSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      scene.update(250, 16);
      scene.update(266, 16);
      expect(snapshotSpy).toHaveBeenCalledTimes(0);
      expect(getStateSpy).toHaveBeenCalledTimes(0);
      snapshotSpy.mockRestore();
      getStateSpy.mockRestore();

      // Zero earcut/strokePath on overlayGfx
      expect(s.overlayGfx.strokePathCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillCircleCalls).toBe(0);
      expect(s.overlayGfx.arcCalls).toBe(0);

      // 1/6: viewing ashrain (active equipped -> gold), ridgebreaker affordable (amber), 2..5 locked (slate)
      const pips0 = getRosterPips(s.overlayGfx.fillRects);
      expect(pips0).toHaveLength(6);
      expect(pips0.map((p) => p.h)).toEqual([6, 4, 4, 4, 4, 4]);
      expect(pips0.map((p) => p.color)).toEqual([
        0xfbbf24, 0xf59e0b, 0x64748b, 0x64748b, 0x64748b, 0x64748b,
      ]);

      // Tap [>] -> 2/6 ridgebreaker (active locked affordable -> gold; ashrain inactive equipped -> emerald)
      s.handleArmoryClick(nextCx, nextCy, false);
      scene.update(300, 16);
      const pips1 = getRosterPips(s.overlayGfx.fillRects);
      expect(pips1).toHaveLength(6);
      expect(pips1.map((p) => p.h)).toEqual([4, 6, 4, 4, 4, 4]);
      expect(pips1.map((p) => p.color)).toEqual([
        0x4ade80, 0xfbbf24, 0x64748b, 0x64748b, 0x64748b, 0x64748b,
      ]);

      // Tap [>] -> 3/6 mawbore (active locked unaffordable -> light slate; ashrain emerald; ridgebreaker amber)
      s.handleArmoryClick(nextCx, nextCy, false);
      scene.update(340, 16);
      const pips2 = getRosterPips(s.overlayGfx.fillRects);
      expect(pips2).toHaveLength(6);
      expect(pips2.map((p) => p.h)).toEqual([4, 4, 6, 4, 4, 4]);
      expect(pips2.map((p) => p.color)).toEqual([
        0x4ade80, 0xf59e0b, 0xe2e8f0, 0x64748b, 0x64748b, 0x64748b,
      ]);

      // Tap [<] back to ridgebreaker and unlock it (spends 80 ash -> 20 left, equips ridgebreaker in unlock mode)
      s.handleArmoryClick(prevCx, prevCy, false);
      scene.update(380, 16);
      s.handleArmoryClick(launchCx, launchCy, false);
      advanceMs(scene, 200, 50);
      const pipsUnlocked = getRosterPips(s.overlayGfx.fillRects);
      expect(pipsUnlocked).toHaveLength(6);
      expect(pipsUnlocked.map((p) => p.h)).toEqual([4, 6, 4, 4, 4, 4]);
      expect(pipsUnlocked.map((p) => p.color)).toEqual([
        0x38bdf8, 0xfbbf24, 0x64748b, 0x64748b, 0x64748b, 0x64748b,
      ]);

      // Tap [<] to preview ashrain (active unlocked non-equipped -> cyan; ridgebreaker inactive equipped -> emerald)
      s.handleArmoryClick(prevCx, prevCy, false);
      scene.update(620, 16);
      const pipsUnlockedPreview = getRosterPips(s.overlayGfx.fillRects);
      expect(pipsUnlockedPreview).toHaveLength(6);
      expect(pipsUnlockedPreview.map((p) => p.h)).toEqual([6, 4, 4, 4, 4, 4]);
      expect(pipsUnlockedPreview.map((p) => p.color)).toEqual([
        0x7dd3fc, 0x4ade80, 0x64748b, 0x64748b, 0x64748b, 0x64748b,
      ]);
      s.events.emit('shutdown');

      // --- Part B: ?cards=all (readOnly) suppresses affordableTurretMask strictly to 0 even with 500 ash ---
      const roMem = createMemoryStorage();
      saveMetaSave(roMem, { ...seed, ash: 500, totalAshEarned: 500 });
      win.location.search = '?cards=all';
      win.localStorage = roMem;

      const roScene = new AshtideScene();
      roScene.create();
      const rs = roScene as unknown as SceneTestAccess;
      rs.openArmory(0);
      rs.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      advanceMs(roScene, 200, 50);

      // Viewing ashrain (0/6): locked turrets 1..5 MUST be slate 0x64748b (never amber 0xf59e0b!)
      const roPips0 = getRosterPips(rs.overlayGfx.fillRects);
      expect(roPips0).toHaveLength(6);
      expect(roPips0.map((p) => p.color)).toEqual([
        0xfbbf24, 0x64748b, 0x64748b, 0x64748b, 0x64748b, 0x64748b,
      ]);

      // Tap [>] to ridgebreaker (1/6): active locked MUST be light slate 0xe2e8f0 (never gold 0xfbbf24!)
      rs.handleArmoryClick(nextCx, nextCy, false);
      roScene.update(300, 16);
      const roPips1 = getRosterPips(rs.overlayGfx.fillRects);
      expect(roPips1).toHaveLength(6);
      expect(roPips1.map((p) => p.h)).toEqual([4, 6, 4, 4, 4, 4]);
      expect(roPips1.map((p) => p.color)).toEqual([
        0x4ade80, 0xe2e8f0, 0x64748b, 0x64748b, 0x64748b, 0x64748b,
      ]);
      rs.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('53. [R7B-04] Settlement secondaryHintText stays strictly single-line at 13px bold (<= 428px) across all variants and clears TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT under saveFailed', () => {
    // 1. Live AshtideScene overlayHint under 13px bold CJK advance (1.22x) NEVER wraps to 2 lines or overlaps TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT (y=614..675)
    const META_BAK_KEY = 'ashtide.meta.save.bak';
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const backing = createMemoryStorage();
    win.location.search = '';
    win.localStorage = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (k === META_BAK_KEY) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    try {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // Apply realistic 13px bold CJK glyph advance (1.22x over base metrics; old desktop copy measured ~434px > 428px and wrapped to 2 lines)
      const baseMeasure = s.overlayHint.context.measureText;
      s.overlayHint.context.measureText = (str: string) => ({
        width: baseMeasure(str).width * 1.22,
      });

      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 5, kills: 45, score: 1200 },
      ]);
      advanceMs(scene, 950, 50);

      const quickRestartBottomY =
        TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT.y + TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT.h;
      expect(quickRestartBottomY).toBe(675);

      const assertHintSingleLineAndClearsQuickRestart = (label: string) => {
        const wrapCb = s.overlayHint.style.wordWrap?.callback;
        expect(wrapCb, `${label}: wordWrap callback missing`).toBeDefined();
        const wrapped = wrapCb!(s.overlayHint.text, s.overlayHint);
        const lineCount = wrapped.split('\n').length;
        expect(lineCount, `${label}: "${s.overlayHint.text}" wrapped to ${lineCount} lines:\n${wrapped}`).toBe(1);
        const hintTopY = s.overlayHint.y - s.overlayHint.height * 0.5;
        expect(
          hintTopY,
          `${label}: overlayHint top (${hintTopY}) collided with TOUCH_SETTLEMENT_QUICK_RESTART_HIT_RECT bottom (${quickRestartBottomY})`,
        ).toBeGreaterThan(quickRestartBottomY);
      };

      // Desktop saveFailed
      expect(scene.getRunSettlementViewState()!.saveFailed).toBe(true);
      assertHintSingleLineAndClearsQuickRestart('desktop saveFailed');

      // Touch saveFailed
      s.input.emit('pointerdown', {
        id: 1,
        x: 270,
        y: 300,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 1,
        x: 270,
        y: 300,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      scene.update(2000, 16.67);
      assertHintSingleLineAndClearsQuickRestart('touch saveFailed');

      s.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }

    // 2. Tightened saveFailed copy (touch & desktop) preserves critical semantic substrings and cuts width comfortably below 388px regular / 428px bold
    const baseSettlement: RunAshSettlement = {
      outcome: 'defeat',
      finalTide: 5,
      kills: 45,
      tideAsh: 20,
      killAsh: 1,
      victoryBonusAsh: 0,
      salvageLevel: 0,
      salvageMultiplier: 1,
      totalAshEarned: 21,
      previousAsh: 0,
      newAshBalance: 21,
      isNewBestTide: true,
      prevBestTide: 0,
      newBestTide: 5,
    };
    const milestonesNoneAffordable: MetaUnlockMilestones = {
      affordableCount: 0,
      newlyAffordableCount: 0,
      affordableTurretNames: [],
      nextLockedTurret: null,
      nextCheapestUnlock: {
        kind: 'bonus',
        id: 'hull_reinforce',
        name: '壁垒补强 Lv.1',
        cost: 25,
        missingAsh: 4,
        progressRatio: 21 / 25,
      },
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 20,
    };
    const milestonesAffordable: MetaUnlockMilestones = {
      affordableCount: 2,
      newlyAffordableCount: 2,
      affordableTurretNames: ['断脊'],
      nextLockedTurret: null,
      nextCheapestUnlock: {
        kind: 'turret',
        id: 'ridgebreaker',
        name: '断脊',
        cost: 80,
        missingAsh: 0,
        progressRatio: 1,
      },
      unlockedTurretCount: 1,
      totalTurretCount: 6,
      unlockedCardCount: 0,
      totalUnlockableCardCount: 4,
      bonusLevelsEarned: 0,
      bonusLevelsTotal: 20,
    };

    const touchSaveFailed = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 5,
      kills: 45,
      scrap: 240,
      score: 1200,
      runDurationMs: 52_000,
      settlement: baseSettlement,
      milestones: milestonesNoneAffordable,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: true,
      saveFailed: true,
    });
    expect(touchSaveFailed.secondaryHintText).toBe('⚠ 存档写入失败 · 仅留当前会话 · 轻点上方继续');
    expect(touchSaveFailed.secondaryHintText).toContain('存档写入失败');
    expect(touchSaveFailed.secondaryHintText).toContain('当前会话');
    expect(touchSaveFailed.secondaryHintText).toContain('轻点上方');
    expect(touchSaveFailed.secondaryHintText).not.toMatch(/Enter|Space|\[H\]|\[R\]/);
    expect(estimateCjk13PxWidth(touchSaveFailed.secondaryHintText)).toBeCloseTo(298.8, 1);
    expect(estimateCjk13PxWidth(touchSaveFailed.secondaryHintText) * 1.1).toBeLessThanOrEqual(428);

    const desktopSaveFailed = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'defeat',
      tideReached: 5,
      kills: 45,
      scrap: 240,
      score: 1200,
      runDurationMs: 52_000,
      settlement: baseSettlement,
      milestones: milestonesNoneAffordable,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
      isTouchMode: false,
      saveFailed: true,
    });
    expect(desktopSaveFailed.secondaryHintText).toBe('⚠ 存档写入失败 · 仅留当前会话 · [Enter/R] 继续');
    expect(desktopSaveFailed.secondaryHintText).toContain('存档写入失败');
    expect(desktopSaveFailed.secondaryHintText).toContain('当前会话');
    expect(desktopSaveFailed.secondaryHintText).toContain('[Enter/R]');
    expect(estimateCjk13PxWidth(desktopSaveFailed.secondaryHintText)).toBeCloseTo(320.8, 1);
    expect(estimateCjk13PxWidth(desktopSaveFailed.secondaryHintText) * 1.1).toBeLessThanOrEqual(428);

    // 3. Exhaustive single-line 13px bold (1.10x advance <= 428px, regular <= 388px) guard across ALL secondaryHintText variants
    for (const isTouchMode of [false, true]) {
      for (const saveFailed of [false, true]) {
        for (const isStressMode of [false, true]) {
          for (const milestones of [milestonesNoneAffordable, milestonesAffordable]) {
            const view = buildRunSettlementViewState({
              active: true,
              isStressMode,
              outcome: 'defeat',
              tideReached: 5,
              kills: 45,
              scrap: 240,
              score: 1200,
              runDurationMs: 52_000,
              settlement: isStressMode ? null : baseSettlement,
              milestones: isStressMode ? null : milestones,
              elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
              isTouchMode,
              saveFailed,
            });
            const regularW = estimateCjk13PxWidth(view.secondaryHintText);
            const boldW = regularW * 1.1;
            expect(view.secondaryHintText.length).toBeGreaterThan(0);
            expect(view.secondaryHintText).not.toContain('\n');
            expect(
              regularW,
              `regular 13px width exceeded 388px for touch=${isTouchMode} saveFailed=${saveFailed} stress=${isStressMode} affordable=${milestones.affordableCount}: "${view.secondaryHintText}"`,
            ).toBeLessThanOrEqual(388);
            expect(
              boldW,
              `bold 13px (1.10x) width exceeded 428px for touch=${isTouchMode} saveFailed=${saveFailed} stress=${isStressMode} affordable=${milestones.affordableCount}: "${view.secondaryHintText}"`,
            ).toBeLessThanOrEqual(428);
          }
        }
      }
    }
  });

  it('57. [Wave-24A] Tapping unaffordable Armory Rule Cards & Bonuses plays tactile locked audio, shows exact missing-Ash deficit + gold-tile pull (<= 448px single-line), renders calm monotonic zero-earcut 360ms amber rim, clears cleanly across lifecycles, and stays silent in ?cards=all read-only mode', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    type SlotRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    type Wave24ASceneAccess = SceneTestAccess & {
      armoryNotice: string;
      armoryLockedPulseMs: number;
      armoryLockedPulseRect: SlotRect | null;
      getArmoryCardSlotRect: (i: number) => SlotRect;
      getArmoryBonusSlotRect: (i: number) => SlotRect;
      closeTurretShowcase: () => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
      closeArmoryAndLaunch: (fromPointerClick?: boolean) => void;
    };

    const fakeTextObj = {
      context: {
        measureText: (str: string) => ({ width: estimateCjk12PxWidth(str) }),
      },
    };

    const getAmberRimRects = (
      rects: ReadonlyArray<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>,
      slot: SlotRect,
    ) =>
      rects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          ((r.x === slot.x && r.y === slot.y && r.w === slot.w && r.h === 2) ||
            (r.x === slot.x && r.y === slot.y + slot.h - 2 && r.w === slot.w && r.h === 2) ||
            (r.x === slot.x && r.y === slot.y + 2 && r.w === 2 && r.h === slot.h - 4) ||
            (r.x === slot.x + slot.w - 2 && r.y === slot.y + 2 && r.w === 2 && r.h === slot.h - 4)),
      );

    const emitTouchTap = (s: Wave24ASceneAccess, pointerId: number, x: number, y: number): void => {
      s.input.emit('pointerdown', {
        id: pointerId,
        x,
        y,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: pointerId,
        x,
        y,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    const assertSingleLineDeficitNotice = (
      s: Wave24ASceneAccess,
      label: string,
    ): void => {
      const txt = s.armoryNoticeLabel.text;
      expect(txt, `${label}: includes 灰烬不足`).toContain('灰烬不足');
      expect(s.armoryNoticeLabel.style.color, `${label}: #fca5a5 warning color`).toBe('#fca5a5');
      expect(txt, `${label}: no dangling punctuation before ellipsis`).not.toMatch(/[\s，、；：]…/);
      expect(
        estimateCjk12PxWidth(txt),
        `${label}: "${txt}" exceeded 448px (${estimateCjk12PxWidth(txt)}px)`,
      ).toBeLessThanOrEqual(448);
      expect(
        s.armoryNoticeLabel.style.wordWrap?.callback?.(txt, fakeTextObj),
        `${label}: wrapped across lines`,
      ).not.toContain('\n');
    };

    try {
      // --- Part 1: 20 Ash (2 affordable Lv.1 bonuses: hull_reinforce 20, cooling_manifold 20) ---
      const storage = createMemoryStorage();
      win.location.search = '';
      win.localStorage = storage;

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave24ASceneAccess;

      s.openArmory(0);
      s.renderOverlays();
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();

      const lockedClickSpy = vi.spyOn(s.soundEngine, 'playOverheatLockedClick');

      // Tap unaffordable Bonus slot 1 (膛线定标, cost 22, missing 2, 2 affordable gold tiles)
      const bonus1Rect = s.getArmoryBonusSlotRect(1);
      emitTouchTap(s, 101, bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5);
      expect(lockedClickSpy).toHaveBeenCalledTimes(1);
      expect(s.armoryLockedPulseMs).toBe(360);
      expect(s.armoryLockedPulseRect).toEqual(bonus1Rect);
      expect(s.armoryUnlockPulseMs).toBe(0);
      expect(s.armoryUnlockPulseRect).toBeNull();

      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toBe(
        '灰烬不足（还差 2 / 需 22）：升级 膛线定标 · 可先强化 2 项金框',
      );
      assertSingleLineDeficitNotice(s, 'bonus slot 1 at 20 Ash');

      // Calm monotonic zero-earcut 2px amber feedback rim at alpha = 0.85 (WCAG 1.4.11 >= 3:1 vs #101723)
      expect(s.overlayGfx.strokePathCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillCircleCalls).toBe(0);
      expect(s.overlayGfx.arcCalls).toBe(0);
      const rimStart = getAmberRimRects(s.overlayGfx.fillRects, bonus1Rect);
      expect(rimStart).toHaveLength(4);
      const alphaStart = rimStart[0]!.alpha;
      expect(alphaStart).toBeCloseTo(0.85, 4);
      expect(contrastRatioHex(0xfbbf24, alphaStart, 0x101723)).toBeGreaterThanOrEqual(3.0);

      // Establish monotonic clock, then verify backwards timestamp (wallSafeDt === 0) does NOT decay pulse
      scene.update(1000, 16);
      const msAfterFirstTick = s.armoryLockedPulseMs;
      expect(msAfterFirstTick).toBe(344);
      scene.update(900, 50); // backwards clock -> wallSafeDt = 0
      expect(s.armoryLockedPulseMs).toBe(msAfterFirstTick);

      // Monotonic decay via wallSafeDt to mid-pulse & full expiry to 0
      scene.update(1164, 164); // 164ms -> clamped to MAX_FRAME_DELTA_MS (100ms), remaining 244ms
      expect(s.armoryLockedPulseMs).toBeLessThan(msAfterFirstTick);
      expect(s.armoryLockedPulseMs).toBeGreaterThan(0);
      const rimMid = getAmberRimRects(s.overlayGfx.fillRects, bonus1Rect);
      expect(rimMid).toHaveLength(4);
      expect(rimMid[0]!.alpha).toBeLessThan(alphaStart);
      expect(rimMid[0]!.alpha).toBeCloseTo(0.85 * (s.armoryLockedPulseMs / 360), 4);

      for (let i = 0; i < 8; i += 1) {
        scene.update(1214 + i * 50, 50);
      }
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();
      expect(getAmberRimRects(s.overlayGfx.fillRects, bonus1Rect)).toHaveLength(0);

      // Steady-state zero-alloc invariant after pulse expires: 0 store.getState(), 0 getCatalogSnapshot(), 0 redraws
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      const getSnapshotSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
      const steadyClears = s.overlayGfx.clearCalls;
      for (let f = 0; f < 30; f += 1) {
        scene.update(2000 + f * 16.67, 16.67);
      }
      expect(getStateSpy).toHaveBeenCalledTimes(0);
      expect(getSnapshotSpy).toHaveBeenCalledTimes(0);
      expect(s.overlayGfx.clearCalls).toBe(steadyClears);
      getStateSpy.mockRestore();
      getSnapshotSpy.mockRestore();

      // --- Part 2: Unaffordable Rule Cards at 20 Ash (冷膛首弹 65 & 薄壳死斗 95 + exclusion suffix) ---
      const card0Rect = s.getArmoryCardSlotRect(0);
      emitTouchTap(s, 102, card0Rect.x + card0Rect.w * 0.5, card0Rect.y + card0Rect.h * 0.5);
      expect(lockedClickSpy).toHaveBeenCalledTimes(2);
      expect(s.armoryLockedPulseMs).toBe(360);
      expect(s.armoryLockedPulseRect).toEqual(card0Rect);
      expect(s.armoryUnlockPulseMs).toBe(0);
      s.renderOverlays();
      // Aligned to Commit 5I (95f1985): #07 cold-bore-chamber excludes cinderlob (不适余烬)
      expect(s.armoryNoticeLabel.text).toMatch(
        /^灰烬不足（还差 45 \/ 需 65）：「冷膛首弹」（不适余烬） · /,
      );
      assertSingleLineDeficitNotice(s, 'card slot 0 冷膛首弹 at 20 Ash');

      advanceMs(scene, 340, 50); // clear 340ms anti-strobe refractory while card0 locked rim is still active
      const card3Rect = s.getArmoryCardSlotRect(3);
      emitTouchTap(s, 103, card3Rect.x + card3Rect.w * 0.5, card3Rect.y + card3Rect.h * 0.5);
      expect(lockedClickSpy).toHaveBeenCalledTimes(3);
      expect(s.armoryLockedPulseMs).toBe(360);
      expect(s.armoryLockedPulseRect).toEqual(card3Rect);
      expect(s.armoryUnlockPulseMs).toBe(0);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toMatch(
        /^灰烬不足（还差 75 \/ 需 95）：「薄壳死斗」（不适断脊） · /,
      );
      assertSingleLineDeficitNotice(s, 'card slot 3 薄壳死斗 at 20 Ash');
      expect(getAmberRimRects(s.overlayGfx.fillRects, card3Rect)).toHaveLength(4);
      expect(getAmberRimRects(s.overlayGfx.fillRects, card0Rect)).toHaveLength(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);

      // --- Part 3: Clean lifecycle clears (unlock, openTurretShowcase, openArmory, closeArmory, startNewRun, shutdown) ---
      // 3a. Successful bonus unlock clears armoryLockedPulse cleanly and triggers armoryUnlockPulse
      advanceMs(scene, 340, 50); // clear 340ms refractory while card3 locked rim is still active (20ms left)
      const bonus0Rect = s.getArmoryBonusSlotRect(0); // 壁垒补强 cost 20 -> affordable!
      emitTouchTap(s, 104, bonus0Rect.x + bonus0Rect.w * 0.5, bonus0Rect.y + bonus0Rect.h * 0.5);
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();
      expect(s.armoryUnlockPulseMs).toBe(420);

      // 3b. At 0 Ash (affordableCount === 0), unaffordable Bonus omits '可先强化'
      advanceMs(scene, 340, 50);
      emitTouchTap(s, 105, bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5);
      expect(lockedClickSpy).toHaveBeenCalledTimes(4);
      expect(s.armoryLockedPulseMs).toBe(360);
      s.renderOverlays();
      expect(s.armoryNoticeLabel.text).toBe('灰烬不足（还差 22 / 需 22）：升级 膛线定标');
      expect(s.armoryNoticeLabel.text).not.toContain('可先强化');
      assertSingleLineDeficitNotice(s, 'bonus slot 1 at 0 Ash');

      // 3c. openTurretShowcase clears armoryLockedPulse
      s.handleArmoryClick(
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        false,
      );
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();
      s.closeTurretShowcase();
      advanceMs(scene, 350, 50);

      // 3d. openArmory clears armoryLockedPulse
      emitTouchTap(s, 106, bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5);
      expect(s.armoryLockedPulseMs).toBe(360);
      s.openArmory(0);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();

      // 3e. closeArmoryResumeRun clears armoryLockedPulse
      advanceMs(scene, 350, 50);
      emitTouchTap(s, 107, bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5);
      expect(s.armoryLockedPulseMs).toBe(360);
      s.closeArmoryResumeRun(false);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();

      // 3f. closeArmoryAndLaunch clears armoryLockedPulse
      advanceMs(scene, 350, 50);
      s.openArmory(0);
      emitTouchTap(s, 108, bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5);
      expect(s.armoryLockedPulseMs).toBe(360);
      s.closeArmoryAndLaunch(false);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();

      // 3g. startNewRun clears armoryLockedPulse
      advanceMs(scene, 350, 50);
      s.openArmory(0);
      emitTouchTap(s, 109, bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5);
      expect(s.armoryLockedPulseMs).toBe(360);
      s.startNewRun(99802);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();

      // --- Part 4: Exhaustive <= 448px single-line width audit across ALL 4 Cards & ALL 4 Bonuses (including 3-digit costs & worst-case exclusions) ---
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.openArmory(0);
      const expectedCardCosts = [65, 75, 85, 95] as const;
      for (let i = 0; i < 4; i += 1) {
        advanceMs(scene, 350, 50);
        const r = s.getArmoryCardSlotRect(i);
        emitTouchTap(s, 110 + i, r.x + r.w * 0.5, r.y + r.h * 0.5);
        s.renderOverlays();
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryLockedPulseRect).toEqual(r);
        expect(s.armoryNoticeLabel.text).toContain(
          `还差 ${expectedCardCosts[i]} / 需 ${expectedCardCosts[i]}`,
        );
        assertSingleLineDeficitNotice(s, `0 Ash card slot ${i}`);
      }

      // High-tier 3-digit bonus costs (260, 290, 260, 275) with affordableCount > 0 (ash=250 makes all 4 cards + turrets affordable -> 2-digit affordableCount!)
      scene.getMetaStore().resetForTesting({
        ash: 250,
        totalAshEarned: 1500,
        bonusLevels: {
          hull_reinforce: 4, // next cost 260 (missing 10)
          barrel_calibration: 4, // next cost 290 (missing 40)
          cooling_manifold: 4, // next cost 260 (missing 10)
          ash_salvage: 3, // next cost 275 (missing 25)
        },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const expectedHighBonusCosts = [260, 290, 260, 275] as const;
      for (let i = 0; i < 4; i += 1) {
        const r = s.getArmoryBonusSlotRect(i);
        emitTouchTap(s, 120 + i, r.x + r.w * 0.5, r.y + r.h * 0.5);
        s.renderOverlays();
        const cost = expectedHighBonusCosts[i]!;
        expect(s.armoryNoticeLabel.text).toContain(`还差 ${cost - 250} / 需 ${cost}`);
        expect(s.armoryNoticeLabel.text).toContain('可先强化 ');
        expect(s.armoryNoticeLabel.text).toContain(' 项金框');
        assertSingleLineDeficitNotice(s, `3-digit bonus slot ${i} with affordableCount>0`);
      }

      // 3-digit missing Ash + 3-digit cost (0 Ash at Lv.4/Lv.3)
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 1500,
        bonusLevels: {
          hull_reinforce: 4,
          barrel_calibration: 4,
          cooling_manifold: 4,
          ash_salvage: 3,
        },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      for (let i = 0; i < 4; i += 1) {
        advanceMs(scene, 350, 50);
        const r = s.getArmoryBonusSlotRect(i);
        emitTouchTap(s, 130 + i, r.x + r.w * 0.5, r.y + r.h * 0.5);
        s.renderOverlays();
        const cost = expectedHighBonusCosts[i]!;
        expect(s.armoryNoticeLabel.text).toContain(`还差 ${cost} / 需 ${cost}`);
        expect(s.armoryNoticeLabel.text).not.toContain('可先强化');
        assertSingleLineDeficitNotice(s, `3-digit bonus slot ${i} at 0 Ash`);
      }

      // Shutdown clears armoryLockedPulse cleanly
      expect(s.armoryLockedPulseMs).toBe(360);
      lockedClickSpy.mockRestore();
      s.events.emit('shutdown');
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseRect).toBeNull();

      // --- Part 4b: Desktop mouse leftClick parity (locked card & bonus trigger audio, deficit copy & 360ms amber rim) ---
      {
        const deskStorage = createMemoryStorage();
        win.location.search = '';
        win.localStorage = deskStorage;
        const deskScene = new AshtideScene();
        deskScene.getMetaStore().resetForTesting({
          ash: 20,
          totalAshEarned: 20,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        deskScene.create();
        const ds = deskScene as unknown as Wave24ASceneAccess;
        ds.openArmory(0);
        const deskLockedSpy = vi.spyOn(ds.soundEngine, 'playOverheatLockedClick');
        const db1 = ds.getArmoryBonusSlotRect(1);
        leftClick(ds, db1.x + db1.w * 0.5, db1.y + db1.h * 0.5);
        ds.renderOverlays();
        expect(deskLockedSpy).toHaveBeenCalledTimes(1);
        expect(ds.armoryLockedPulseMs).toBe(360);
        expect(ds.armoryLockedPulseRect).toEqual(db1);
        expect(ds.armoryNoticeLabel.text).toBe(
          '灰烬不足（还差 2 / 需 22）：升级 膛线定标 · 可先强化 2 项金框',
        );
        advanceMs(deskScene, 340, 50);
        const dc3 = ds.getArmoryCardSlotRect(3);
        leftClick(ds, dc3.x + dc3.w * 0.5, dc3.y + dc3.h * 0.5);
        ds.renderOverlays();
        expect(deskLockedSpy).toHaveBeenCalledTimes(2);
        expect(ds.armoryLockedPulseMs).toBe(360);
        expect(ds.armoryLockedPulseRect).toEqual(dc3);
        expect(ds.armoryNoticeLabel.text).toMatch(
          /^灰烬不足（还差 75 \/ 需 95）：「薄壳死斗」（不适断脊） · /,
        );
        deskLockedSpy.mockRestore();
        ds.events.emit('shutdown');
      }

      // --- Part 5: Read-only ?cards=all mode stays strictly silent (0 lockedClick, 0 pulse, 0 writes) ---
      const roStorage = createMemoryStorage();
      saveMetaSave(roStorage, {
        ...createDefaultMetaSaveData(),
        ash: 0,
        totalAshEarned: 0,
      });
      win.location.search = '?cards=all';
      win.localStorage = roStorage;

      const roScene = new AshtideScene();
      roScene.create();
      const rs = roScene as unknown as Wave24ASceneAccess;
      rs.openArmory(0);
      rs.renderOverlays();

      const roLockedSpy = vi.spyOn(rs.soundEngine, 'playOverheatLockedClick');
      const roSetItemSpy = vi.spyOn(roStorage, 'setItem');
      for (const rect of [
        rs.getArmoryCardSlotRect(0),
        rs.getArmoryCardSlotRect(3),
        rs.getArmoryBonusSlotRect(0),
        rs.getArmoryBonusSlotRect(1),
      ]) {
        leftClick(rs, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
        expect(rs.armoryLockedPulseMs).toBe(0);
        expect(rs.armoryLockedPulseRect).toBeNull();
        expect(rs.armoryNotice).toBe('测试卡池模式不可消耗灰烬或改写存档');
      }
      expect(roLockedSpy).toHaveBeenCalledTimes(0);
      expect(roSetItemSpy).toHaveBeenCalledTimes(0);
      roLockedSpy.mockRestore();
      roSetItemSpy.mockRestore();
      rs.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('58. [Wave-25A] Showcase one-handed horizontal touch swipe browsing (6-turret wrap, threshold/dominance/multi-touch/cancel/input-lock safety, lane aim & CTA isolation, WCAG < 3Hz flash clamp, desktop mouse unaffected, zero pointer leak & 0-GC steady state)', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      addEventListener: (type: string, fn: (event?: Event) => void) => void;
      removeEventListener: (type: string, fn: (event?: Event) => void) => void;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevAdd = win.addEventListener;
    const prevRemove = win.removeEventListener;

    const winListeners = new Map<string, Set<(event?: Event) => void>>();
    win.addEventListener = (type: string, fn: (event?: Event) => void) => {
      let bucket = winListeners.get(type);
      if (!bucket) {
        bucket = new Set();
        winListeners.set(type, bucket);
      }
      bucket.add(fn);
    };
    win.removeEventListener = (type: string, fn: (event?: Event) => void) => {
      winListeners.get(type)?.delete(fn);
    };
    const emitWinEvent = (type: string, event?: unknown): void => {
      const bucket = winListeners.get(type);
      if (!bucket) return;
      for (const fn of [...bucket]) {
        fn(event as Event);
      }
    };

    type Wave25ASceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      touchShowcaseSwipePointerId: number | null;
      touchShowcaseAimPointerId: number | null;
      touchArmoryDownPointerId: number | null;
      activePointerIds: Set<number>;
      armoryInputLockMs: number;
      armoryMidRunRestartArmed: boolean;
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      showcaseRenderOptsScratch: {
        activeTurretIndex?: number;
        turretCount?: number;
      };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
      closeArmoryAndLaunch: (fromPointerClick?: boolean) => void;
    };

    const makePointer = (
      id: number,
      x: number,
      y: number,
      opts: { wasTouch: boolean; isDown: boolean; wasCanceled?: boolean },
    ) => ({
      id,
      x,
      y,
      button: 0,
      wasTouch: opts.wasTouch,
      isDown: opts.isDown,
      wasCanceled: opts.wasCanceled === true,
      leftButtonDown: () => opts.isDown,
      rightButtonDown: () => false,
    });

    const emitTouchSwipe = (
      s: Wave25ASceneAccess,
      pointerId: number,
      startX: number,
      startY: number,
      endX: number,
      endY: number,
    ): void => {
      const midX = (startX + endX) * 0.5;
      const midY = (startY + endY) * 0.5;
      s.input.emit('pointerdown', makePointer(pointerId, startX, startY, { wasTouch: true, isDown: true }));
      s.input.emit('pointermove', makePointer(pointerId, midX, midY, { wasTouch: true, isDown: true }));
      s.input.emit('pointermove', makePointer(pointerId, endX, endY, { wasTouch: true, isDown: true }));
      s.input.emit('pointerup', makePointer(pointerId, endX, endY, { wasTouch: true, isDown: false }));
    };

    const emitTouchTap = (s: Wave25ASceneAccess, pointerId: number, x: number, y: number): void => {
      s.input.emit('pointerdown', makePointer(pointerId, x, y, { wasTouch: true, isDown: true }));
      s.input.emit('pointerup', makePointer(pointerId, x, y, { wasTouch: true, isDown: false }));
    };

    const rectsOverlap = (
      a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
      b: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    const assertZeroPointerLeak = (s: Wave25ASceneAccess, label: string): void => {
      expect(s.touchShowcaseSwipePointerId, `${label}: swipePointerId`).toBeNull();
      expect(s.touchShowcaseAimPointerId, `${label}: aimPointerId`).toBeNull();
      expect(s.touchArmoryDownPointerId, `${label}: armoryDownPointerId`).toBeNull();
      expect(s.touchTracker.hasActiveTouchPointer(), `${label}: hasActiveTouchPointer`).toBe(false);
      expect(s.activePointerIds.size, `${label}: activePointerIds`).toBe(0);
    };

    try {
      // 1. Live exported Showcase touch hit rects strictly clear SHOWCASE_SWIPE_BAND_RECT
      expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, SHOWCASE_LANE_RECT)).toBe(false);
      expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, TOUCH_SHOWCASE_PREV_HIT_RECT)).toBe(false);
      expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, TOUCH_SHOWCASE_NEXT_HIT_RECT)).toBe(false);
      expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, TOUCH_SHOWCASE_LAUNCH_HIT_RECT)).toBe(false);
      expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, TOUCH_SHOWCASE_CLOSE_HIT_RECT)).toBe(false);
      expect(
        SHOWCASE_SWIPE_BAND_RECT.y - (SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h),
      ).toBe(10);
      expect(
        TOUCH_SHOWCASE_LAUNCH_HIT_RECT.y - (SHOWCASE_SWIPE_BAND_RECT.y + SHOWCASE_SWIPE_BAND_RECT.h),
      ).toBe(2);
      expect(
        TOUCH_SHOWCASE_CLOSE_HIT_RECT.y - (SHOWCASE_SWIPE_BAND_RECT.y + SHOWCASE_SWIPE_BAND_RECT.h),
      ).toBe(2);

      // 2. Boot touch scene, open Armory & Live Showcase via touch
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave25ASceneAccess;
      s.startNewRun(99850);
      s.openArmory(0);

      emitTouchTap(
        s,
        10,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      );
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[0]!.id);
      expect(s.armoryInputLockMs).toBeGreaterThan(0);

      // 3. Swipe during armoryInputLockMs > 0 MUST be ignored & leave zero pointer leak
      const bandCenterY = SHOWCASE_SWIPE_BAND_RECT.y + SHOWCASE_SWIPE_BAND_RECT.h * 0.5;
      emitTouchSwipe(s, 11, 380, bandCenterY, 200, bandCenterY);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[0]!.id);
      assertZeroPointerLeak(s, 'during input lock');

      // Advance past entry input lock
      advanceMs(scene, 240, 60);
      expect(s.armoryInputLockMs).toBe(0);

      // 4. Swipe LEFT 6 times cycles all 6 turrets & wraps 6/6 -> 1/6, updating roster strip & clearing transient hints
      s.armoryMidRunRestartArmed = true;
      s.showcaseInsufficientHintMs = 1500;
      s.showcaseInsufficientHintText = '还差 20 灰烬';
      const rosterOrder = META_TURRET_UNLOCKS.map((entry) => entry.id);
      expect(rosterOrder.length).toBe(6);

      for (let i = 0; i < rosterOrder.length; i += 1) {
        const expectedNextId = rosterOrder[(i + 1) % rosterOrder.length]!;
        emitTouchSwipe(s, 20 + i, 370, bandCenterY, 240, bandCenterY + 12);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(expectedNextId);
        expect(s.armoryMidRunRestartArmed).toBe(false);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        s.renderOverlays();
        expect(s.showcaseRenderOptsScratch.activeTurretIndex).toBe((i + 1) % rosterOrder.length);
        expect(s.showcaseRenderOptsScratch.turretCount).toBe(6);
        assertZeroPointerLeak(s, `swipe left #${i + 1}`);
      }
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(rosterOrder[0]);

      // 5. Swipe RIGHT wraps backward (0 -> 5 -> 4)
      emitTouchSwipe(s, 30, 170, bandCenterY, 310, bandCenterY - 10);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(rosterOrder[5]);
      emitTouchSwipe(s, 31, 170, bandCenterY, 310, bandCenterY + 8);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(rosterOrder[4]);
      assertZeroPointerLeak(s, 'swipe right wrap');

      // 6. Swipe starting near bottom of band and drifting over CTA area cycles turret with ZERO accidental launch/close
      const simBefore = s.sim;
      emitTouchSwipe(s, 32, 390, 742, 230, 775); // dx=-160, dy=33 (|dx| >= 1.6*|dy| = 52.8)
      expect(s.armoryOpen).toBe(true);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(s.sim).toBe(simBefore);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(rosterOrder[5]);
      assertZeroPointerLeak(s, 'swipe drifting over CTA');

      // 7. Short tap, vertical drag, diagonal drag MUST NOT switch turret
      const steadyTurret = rosterOrder[5]!;
      emitTouchSwipe(s, 40, 270, bandCenterY, 230, bandCenterY); // dx=-40 < 48
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      emitTouchSwipe(s, 41, 270, 700, 280, 560); // vertical drag
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      emitTouchSwipe(s, 42, 340, 620, 260, 700); // 45-degree diagonal (|dx|=80 < 128)
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'short/vertical/diagonal rejection');

      // 8. Multi-touch cancels active swipe & never switches on either finger lift (even with 3rd finger)
      s.input.emit('pointerdown', makePointer(50, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(50);
      expect(s.touchTracker.isUiPointerCaptured(50)).toBe(true);
      s.input.emit('pointerdown', makePointer(51, 180, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerdown', makePointer(52, 320, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(50, 180, bandCenterY, { wasTouch: true, isDown: false }));
      s.input.emit('pointerup', makePointer(51, 380, bandCenterY, { wasTouch: true, isDown: false }));
      s.input.emit('pointerup', makePointer(52, 160, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      expect(s.touchTracker.isUiPointerCaptured(50)).toBe(false);
      expect(s.touchTracker.isUiPointerCaptured(51)).toBe(false);
      expect(s.touchTracker.isUiPointerCaptured(52)).toBe(false);
      assertZeroPointerLeak(s, 'multi-touch cancel');

      // 9. pointercancel, wasCanceled pointerup, pointerupoutside, window pointercancel, and dropped pointerup (move isDown:false)
      // 9a. Phaser pointercancel
      s.input.emit('pointerdown', makePointer(60, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(60);
      s.input.emit('pointercancel', makePointer(60, 200, bandCenterY, { wasTouch: true, isDown: false, wasCanceled: true }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'Phaser pointercancel');

      // 9b. pointerup with wasCanceled: true
      s.input.emit('pointerdown', makePointer(61, 380, bandCenterY, { wasTouch: true, isDown: true }));
      s.input.emit('pointerup', makePointer(61, 200, bandCenterY, { wasTouch: true, isDown: false, wasCanceled: true }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'wasCanceled pointerup');

      // 9c. pointerupoutside
      s.input.emit('pointerdown', makePointer(62, 380, bandCenterY, { wasTouch: true, isDown: true }));
      s.input.emit('pointerupoutside', makePointer(62, 200, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'pointerupoutside');

      // 9d. window pointercancel
      s.input.emit('pointerdown', makePointer(63, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(63);
      emitWinEvent('pointercancel', { pointerId: 63, pointerType: 'touch' });
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(63, 200, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'window pointercancel');

      // 9e. Dropped pointerup recovered via pointermove with isDown: false
      s.input.emit('pointerdown', makePointer(64, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(64);
      s.input.emit('pointermove', makePointer(64, 200, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'dropped pointerup move');

      // 10. Lane drag aiming 100% unaffected (even when dragging down from lane past y=540 into swipe band!)
      s.input.emit('pointerdown', makePointer(70, 380, 340, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseAimPointerId).toBe(70);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      const angleRight = scene.getTurretShowcaseState().aimAngle;
      s.input.emit('pointermove', makePointer(70, 120, 340, { wasTouch: true, isDown: true }));
      const angleLeft = scene.getTurretShowcaseState().aimAngle;
      expect(angleLeft).toBeLessThan(angleRight - 0.2);
      // Drag down into swipe band & lift -> must NOT switch turret!
      s.input.emit('pointermove', makePointer(70, 120, bandCenterY, { wasTouch: true, isDown: true }));
      s.input.emit('pointerup', makePointer(70, 120, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(steadyTurret);
      assertZeroPointerLeak(s, 'lane drag crossing into swipe band');

      // 11. Rapid touch swipes preserve WCAG < 3.0 Hz bright flash clamp
      let wallClockMs = 5000;
      const dt = 16;
      for (let drain = 0; drain < 25; drain += 1) {
        wallClockMs += dt;
        scene.update(wallClockMs, dt);
      }
      const totalTicks = 200; // 3200ms
      const durationSec = (totalTicks * dt) / 1000;
      const muzzleBrightTs: number[] = [];
      let prevMuzzleBright = false;
      let swipeCount = 0;
      for (let tick = 0; tick < totalTicks; tick += 1) {
        if (tick > 0 && tick % 10 === 0) {
          emitTouchSwipe(s, 200 + swipeCount, 380, bandCenterY, 220, bandCenterY);
          prevMuzzleBright = false;
          swipeCount += 1;
        }
        wallClockMs += dt;
        scene.update(wallClockMs, dt);
        const st = scene.getTurretShowcaseState();
        const bright = st.muzzleFlashAlpha > 0.25;
        if (bright && !prevMuzzleBright) {
          muzzleBrightTs.push(wallClockMs);
        }
        prevMuzzleBright = bright;
      }
      expect(swipeCount).toBeGreaterThanOrEqual(19);
      expect(muzzleBrightTs.length).toBeGreaterThanOrEqual(4);
      let minGapMs = Number.POSITIVE_INFINITY;
      for (let i = 1; i < muzzleBrightTs.length; i += 1) {
        minGapMs = Math.min(minGapMs, muzzleBrightTs[i]! - muzzleBrightTs[i - 1]!);
      }
      expect(minGapMs).toBeGreaterThanOrEqual(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(muzzleBrightTs.length / durationSec).toBeLessThan(3.0);
      assertZeroPointerLeak(s, 'rapid WCAG swipes');

      // 12. Steady-state 60fps Showcase after swiping: 0 store.getState(), 0 getCatalogSnapshot(), 0 earcut
      s.renderOverlays();
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      const getSnapSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
      for (let f = 0; f < 30; f += 1) {
        wallClockMs += dt;
        scene.update(wallClockMs, dt);
      }
      expect(getStateSpy).toHaveBeenCalledTimes(0);
      expect(getSnapSpy).toHaveBeenCalledTimes(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      getStateSpy.mockRestore();
      getSnapSpy.mockRestore();

      // 13. Bottom CTA touch taps (CLOSE & LAUNCH at top slop y=761) remain 100% unaffected
      emitTouchTap(
        s,
        80,
        TOUCH_SHOWCASE_CLOSE_HIT_RECT.x + TOUCH_SHOWCASE_CLOSE_HIT_RECT.w * 0.5,
        TOUCH_SHOWCASE_CLOSE_HIT_RECT.y + 2,
      );
      expect(scene.getTurretShowcaseState().open).toBe(false);
      expect(s.armoryOpen).toBe(true);
      assertZeroPointerLeak(s, 'touch close CTA');

      advanceMs(scene, 240, 60);
      emitTouchTap(
        s,
        81,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      );
      advanceMs(scene, 240, 60);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
      const simBeforeLaunch = s.sim;
      emitTouchTap(
        s,
        82,
        TOUCH_SHOWCASE_LAUNCH_HIT_RECT.x + TOUCH_SHOWCASE_LAUNCH_HIT_RECT.w * 0.5,
        TOUCH_SHOWCASE_LAUNCH_HIT_RECT.y + 2,
      );
      expect(s.armoryOpen).toBe(false);
      expect(scene.getTurretShowcaseState().open).toBe(false);
      expect(s.sim).not.toBe(simBeforeLaunch);
      assertZeroPointerLeak(s, 'touch launch CTA');

      // 14. Lifecycle clear audit (openTurretShowcase, closeTurretShowcase, openArmory, closeArmoryResumeRun, closeArmoryAndLaunch, startNewRun, shutdown)
      const armSwipe = (pid: number) => {
        s.openArmory(0);
        s.openTurretShowcase('ashrain', 'preview', false);
        s.input.emit('pointerdown', makePointer(pid, 380, bandCenterY, { wasTouch: true, isDown: true }));
        expect(s.touchShowcaseSwipePointerId).toBe(pid);
      };
      armSwipe(90);
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(90, 200, bandCenterY, { wasTouch: true, isDown: false }));

      armSwipe(91);
      s.closeTurretShowcase();
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(91, 200, bandCenterY, { wasTouch: true, isDown: false }));

      armSwipe(92);
      s.openArmory(0);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(92, 200, bandCenterY, { wasTouch: true, isDown: false }));

      armSwipe(93);
      s.closeArmoryResumeRun(false);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(93, 200, bandCenterY, { wasTouch: true, isDown: false }));

      armSwipe(94);
      s.closeArmoryAndLaunch(false);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(94, 200, bandCenterY, { wasTouch: true, isDown: false }));

      armSwipe(95);
      s.startNewRun(99855);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      s.input.emit('pointerup', makePointer(95, 200, bandCenterY, { wasTouch: true, isDown: false }));

      armSwipe(96);
      s.events.emit('shutdown');
      expect(s.touchShowcaseSwipePointerId).toBeNull();

      // 15. Desktop mouse drag in SHOWCASE_SWIPE_BAND_RECT MUST NOT trigger touch swipe
      const deskScene = new AshtideScene();
      deskScene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      deskScene.create();
      const ds = deskScene as unknown as Wave25ASceneAccess;
      ds.openArmory(0);
      ds.openTurretShowcase('ashrain', 'preview', false);
      ds.input.emit('pointerdown', makePointer(0, 380, bandCenterY, { wasTouch: false, isDown: true }));
      expect(ds.touchShowcaseSwipePointerId).toBeNull();
      ds.input.emit('pointermove', makePointer(0, 200, bandCenterY, { wasTouch: false, isDown: true }));
      ds.input.emit('pointerup', makePointer(0, 200, bandCenterY, { wasTouch: false, isDown: false }));
      expect(deskScene.getTurretShowcaseState().turretDef?.id).toBe('ashrain');
      expect(ds.touchShowcaseSwipePointerId).toBeNull();
      ds.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.addEventListener = prevAdd;
      win.removeEventListener = prevRemove;
    }
  });

  it('59. [Wave-25C R11 BUG-R11-02] Active Showcase touch swipe: hybrid non-touch mouse a11y pill click is safely blocked by hasPendingTouchTap() without leak, while second-finger touch (wasTouch or pointerType=touch) cancels swipe via useTouchHit && confirms pill cleanly', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    type Wave25CSceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      touchShowcaseSwipePointerId: number | null;
      touchA11yPillDownPointerId: number | null;
      activePointerIds: Set<number>;
      accessibility: { shakeEnabled: boolean; shakeIntensity: number };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
    };

    const makePointer = (
      id: number,
      x: number,
      y: number,
      opts: { wasTouch: boolean; isDown: boolean; pointerType?: string },
    ) => ({
      id,
      x,
      y,
      button: 0,
      wasTouch: opts.wasTouch,
      pointerType: opts.pointerType,
      isDown: opts.isDown,
      wasCanceled: false,
      leftButtonDown: () => opts.isDown,
      rightButtonDown: () => false,
    });

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave25CSceneAccess;
      s.startNewRun(99859);
      s.openArmory(0);
      s.openTurretShowcase('ashrain', 'preview', false);

      const bandCenterY = SHOWCASE_SWIPE_BAND_RECT.y + SHOWCASE_SWIPE_BAND_RECT.h * 0.5;
      const shakePillCenterX = 460;
      const shakePillCenterY = 933;
      const shakeBefore = s.accessibility.shakeIntensity;

      // 1. Hybrid non-touch mouse click on a11y pill while Showcase touch swipe is active:
      //    blocked early by hasPendingTouchTap() (Wave-9 hybrid guard) -> no dual-pointer state, no pill trigger, no leak.
      s.input.emit('pointerdown', makePointer(50, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(50);
      expect(s.touchTracker.isTouchModeActive()).toBe(true);

      s.input.emit(
        'pointerdown',
        makePointer(0, shakePillCenterX, shakePillCenterY, { wasTouch: false, isDown: true }),
      );
      expect(s.touchShowcaseSwipePointerId).toBe(50);
      expect(s.touchA11yPillDownPointerId).toBeNull();
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(false);
      expect(s.accessibility.shakeIntensity).toBe(shakeBefore);

      s.input.emit(
        'pointerup',
        makePointer(0, shakePillCenterX, shakePillCenterY, { wasTouch: false, isDown: false }),
      );
      expect(s.accessibility.shakeIntensity).toBe(shakeBefore);
      expect(s.touchShowcaseSwipePointerId).toBe(50);

      // Original touch swipe still completes cleanly with zero pointer leak
      s.input.emit('pointermove', makePointer(50, 200, bandCenterY, { wasTouch: true, isDown: true }));
      s.input.emit('pointerup', makePointer(50, 200, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[1]!.id);
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      expect(s.touchA11yPillDownPointerId).toBeNull();
      expect(s.touchTracker.hasActiveTouchPointer()).toBe(false);
      expect(s.activePointerIds.size).toBe(0);

      // 2. Second touch finger (wasTouch: true) pressing a11y pill cancels active swipe (via useTouchHit &&) without switching turret
      const turretAfterFirstSwipe = scene.getTurretShowcaseState().turretDef?.id;
      s.input.emit('pointerdown', makePointer(51, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(51);
      s.input.emit(
        'pointerdown',
        makePointer(52, shakePillCenterX, shakePillCenterY, { wasTouch: true, isDown: true }),
      );
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      expect(s.touchA11yPillDownPointerId).toBe(52);
      s.input.emit('pointermove', makePointer(51, 200, bandCenterY, { wasTouch: true, isDown: true }));
      s.input.emit('pointerup', makePointer(51, 200, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(turretAfterFirstSwipe);
      s.input.emit(
        'pointerup',
        makePointer(52, shakePillCenterX, shakePillCenterY, { wasTouch: true, isDown: false }),
      );
      expect(s.accessibility.shakeIntensity).not.toBe(shakeBefore);
      expect(s.touchA11yPillDownPointerId).toBeNull();
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      expect(s.touchTracker.hasActiveTouchPointer()).toBe(false);
      expect(s.activePointerIds.size).toBe(0);

      // 3. Touch PointerEvent with pointer.wasTouch=false + pointerType='touch' also cancels active swipe cleanly
      const shakeAfterSecond = s.accessibility.shakeIntensity;
      s.input.emit('pointerdown', makePointer(53, 380, bandCenterY, { wasTouch: true, isDown: true }));
      expect(s.touchShowcaseSwipePointerId).toBe(53);
      s.input.emit(
        'pointerdown',
        makePointer(54, shakePillCenterX, shakePillCenterY, {
          wasTouch: false,
          pointerType: 'touch',
          isDown: true,
        }),
      );
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      expect(s.touchA11yPillDownPointerId).toBe(54);
      s.input.emit('pointerup', makePointer(53, 200, bandCenterY, { wasTouch: true, isDown: false }));
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe(turretAfterFirstSwipe);
      s.input.emit(
        'pointerup',
        makePointer(54, shakePillCenterX, shakePillCenterY, {
          wasTouch: false,
          pointerType: 'touch',
          isDown: false,
        }),
      );
      expect(s.accessibility.shakeIntensity).not.toBe(shakeAfterSecond);
      expect(s.touchA11yPillDownPointerId).toBeNull();
      expect(s.touchShowcaseSwipePointerId).toBeNull();
      expect(s.touchTracker.hasActiveTouchPointer()).toBe(false);
      expect(s.activePointerIds.size).toBe(0);

      s.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('60. [Wave-26A] Showcase mobile touch swipe discoverability: pure touch/desktop hint matrix (<= 320px single-line), live touch<->desktop cache invalidation, flanking roster chevrons, and 0 steady-state store.getState() / getCatalogSnapshot()', () => {
    // --- Part A: Pure computeShowcaseActionState touch vs desktop matrix ---
    const cases = [
      {
        label: 'unlocked_equipped_preview',
        input: {
          mode: 'preview' as const,
          unlocked: true,
          equipped: true,
          ash: 20,
          cost: 0,
          activeMidRunProgress: false,
          restartArmed: false,
        },
        desktopHint: '拖动靶道试射 · 左右切炮可试射全部 6 门炮',
        touchHint: '拖动靶道试射 · 下方左右滑切 6 门炮',
        hintColor: '#cbd5e1',
      },
      {
        label: 'unlocked_equipped_celebration',
        input: {
          mode: 'unlock' as const,
          unlocked: true,
          equipped: true,
          ash: 20,
          cost: 80,
          activeMidRunProgress: false,
          restartArmed: false,
        },
        desktopHint: '拖动靶道试射 · 左右切炮可试射全部 6 门炮',
        touchHint: '拖动靶道试射 · 下方左右滑切 6 门炮',
        hintColor: '#cbd5e1',
      },
      {
        label: 'unlocked_unequipped_preview',
        input: {
          mode: 'preview' as const,
          unlocked: true,
          equipped: false,
          ash: 20,
          cost: 80,
          activeMidRunProgress: false,
          restartArmed: false,
        },
        desktopHint: '拖动靶道试射 · 左右切炮可试射全部 6 门炮',
        touchHint: '拖动靶道试射 · 下方左右滑切 6 门炮',
        hintColor: '#cbd5e1',
      },
      {
        label: 'readonly_locked_rich',
        input: {
          mode: 'preview' as const,
          unlocked: false,
          equipped: false,
          ash: 200,
          cost: 80,
          activeMidRunProgress: false,
          restartArmed: false,
          readOnly: true,
        },
        desktopHint: '测试卡池模式不可消耗灰烬 · 仅限实弹试射',
        touchHint: '测试模式只读 · 下方左右滑试射 6 门炮',
        hintColor: '#cbd5e1',
      },
      {
        label: 'readonly_locked_poor',
        input: {
          mode: 'preview' as const,
          unlocked: false,
          equipped: false,
          ash: 10,
          cost: 80,
          activeMidRunProgress: false,
          restartArmed: false,
          readOnly: true,
        },
        desktopHint: '测试卡池模式不可消耗灰烬 · 仅限实弹试射',
        touchHint: '测试模式只读 · 下方左右滑试射 6 门炮',
        hintColor: '#cbd5e1',
      },
      {
        label: 'locked_affordable_unlock',
        input: {
          mode: 'preview' as const,
          unlocked: false,
          equipped: false,
          ash: 100,
          cost: 80,
          activeMidRunProgress: false,
          restartArmed: false,
        },
        desktopHint: '灰烬充足！点左下角立即解锁并装配此炮',
        touchHint: '灰烬充足！轻点左下角立即解锁并装配',
        hintColor: '#6ee7b7',
      },
      {
        label: 'locked_insufficient',
        input: {
          mode: 'preview' as const,
          unlocked: false,
          equipped: false,
          ash: 20,
          cost: 80,
          activeMidRunProgress: false,
          restartArmed: false,
        },
        desktopHint: '拖动靶道抢先试射 · 攒够灰烬即可解锁出战',
        touchHint: '拖动靶道试射 · 下方左右滑逛全部 6 门炮',
        hintColor: '#cbd5e1',
      },
    ];

    for (const tc of cases) {
      const omitted = computeShowcaseActionState(tc.input);
      const desktop = computeShowcaseActionState({ ...tc.input, isTouchMode: false });
      const touch = computeShowcaseActionState({ ...tc.input, isTouchMode: true });

      expect(omitted, `${tc.label}: omitted === desktop`).toEqual(desktop);
      expect(desktop.hintText, `${tc.label}: desktop hintText`).toBe(tc.desktopHint);
      expect(touch.hintText, `${tc.label}: touch hintText`).toBe(tc.touchHint);
      expect(desktop.hintColor, `${tc.label}: desktop hintColor`).toBe(tc.hintColor);
      expect(touch.hintColor, `${tc.label}: touch hintColor`).toBe(tc.hintColor);

      // Every single non-hint field remains identical across desktop & touch
      expect({ ...touch, hintText: desktop.hintText }, `${tc.label}: non-hint parity`).toEqual(desktop);

      // Single-line 11px width budget inside SHOWCASE_MODAL_RECT.w = 476px (<= 320px)
      expect(estimateCjk11PxWidth(desktop.hintText), `${tc.label}: desktop width`).toBeLessThanOrEqual(320);
      expect(estimateCjk11PxWidth(touch.hintText), `${tc.label}: touch width`).toBeLessThanOrEqual(320);
    }

    // --- Part B: Live scene touch <-> desktop switching, cache invalidation, chevrons & 0 steady-state alloc ---
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    let fakeNowMs = 10_000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNowMs);

    type Wave26ASceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      armoryMidRunRestartArmed: boolean;
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      showcaseRenderOptsScratch: {
        isTouchMode: boolean;
        activeTurretIndex: number;
        turretCount: number;
      };
      cachedShowcaseActionTouchMode: boolean;
      resetShowcaseActionCache: () => void;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
    };

    const getRosterChevrons = (s: Wave26ASceneAccess) =>
      s.overlayGfx.fillTriangles
        .filter((t) => {
          const minY = Math.min(t.y0, t.y1, t.y2);
          const maxY = Math.max(t.y0, t.y1, t.y2);
          return minY >= 740 && maxY <= 765;
        })
        .sort((a, b) => Math.min(a.x0, a.x1, a.x2) - Math.min(b.x0, b.x1, b.x2));

    const laneCx = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w * 0.5;
    const laneCy = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h * 0.5;
    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave26ASceneAccess;
      s.openArmory(0);
      s.openTurretShowcase('ashrain', 'preview', false);

      // 1. Desktop mode initial frame -> desktop hint, isTouchMode=false, 0 chevrons
      scene.update(84, 16);
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      expect(s.showcaseHintLabel.text).toBe('拖动靶道试射 · 左右切炮可试射全部 6 门炮');
      expect(s.showcaseRenderOptsScratch.isTouchMode).toBe(false);
      expect(getRosterChevrons(s)).toHaveLength(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);

      // Steady-state desktop frames: 0 store.getState() & 0 getCatalogSnapshot()
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      const snapshotSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
      scene.update(100, 16);
      scene.update(116, 16);
      expect(getStateSpy).toHaveBeenCalledTimes(0);
      expect(snapshotSpy).toHaveBeenCalledTimes(0);

      // 2. Switch desktop -> touch on the EXACT same turret (no metaStoreRevision bump!) via lane touch tap
      fakeNowMs += 50;
      s.input.emit('pointerdown', {
        id: 41,
        x: laneCx,
        y: laneCy,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 41,
        x: laneCx,
        y: laneCy,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      s.renderOverlays();
      expect(getStateSpy).toHaveBeenCalledTimes(1); // exactly 1 cache miss for isTouchMode flip
      expect(snapshotSpy).toHaveBeenCalledTimes(0);
      expect(s.showcaseHintLabel.text).toBe('拖动靶道试射 · 下方左右滑切 6 门炮');
      expect(s.showcaseRenderOptsScratch.isTouchMode).toBe(true);
      expect(s.cachedShowcaseActionTouchMode).toBe(true);
      const liveChevrons = getRosterChevrons(s);
      expect(liveChevrons).toHaveLength(2);
      expect(liveChevrons[0]!.color).toBe(0x94a3b8);
      expect(liveChevrons[0]!.alpha).toBeCloseTo(0.9, 6);
      expect(Math.min(liveChevrons[0]!.y0, liveChevrons[0]!.y1, liveChevrons[0]!.y2)).toBe(749);
      expect(Math.max(liveChevrons[0]!.y0, liveChevrons[0]!.y1, liveChevrons[0]!.y2)).toBe(755);
      expect(Math.min(liveChevrons[0]!.x0, liveChevrons[0]!.x1, liveChevrons[0]!.x2)).toBe(152);
      expect(Math.max(liveChevrons[1]!.x0, liveChevrons[1]!.x1, liveChevrons[1]!.x2)).toBe(388);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);

      // Steady-state touch frames: 0 store.getState() & 0 getCatalogSnapshot()
      getStateSpy.mockClear();
      snapshotSpy.mockClear();
      scene.update(200, 16);
      scene.update(216, 16);
      expect(getStateSpy).toHaveBeenCalledTimes(0);
      expect(snapshotSpy).toHaveBeenCalledTimes(0);

      // 3. Switch touch -> desktop on the EXACT same turret (past mouse-exit quiet window, no metaStoreRevision bump!)
      fakeNowMs += 700;
      s.input.emit('pointerdown', {
        id: 0,
        x: laneCx,
        y: laneCy,
        button: 0,
        wasTouch: false,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 0,
        x: laneCx,
        y: laneCy,
        button: 0,
        wasTouch: false,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      s.renderOverlays();
      expect(getStateSpy).toHaveBeenCalledTimes(1); // exactly 1 cache miss for isTouchMode flip back
      expect(snapshotSpy).toHaveBeenCalledTimes(0);
      expect(s.showcaseHintLabel.text).toBe('拖动靶道试射 · 左右切炮可试射全部 6 门炮');
      expect(s.showcaseRenderOptsScratch.isTouchMode).toBe(false);
      expect(s.cachedShowcaseActionTouchMode).toBe(false);
      expect(getRosterChevrons(s)).toHaveLength(0);

      // Steady-state desktop frames again: 0 store.getState() & 0 getCatalogSnapshot()
      getStateSpy.mockClear();
      snapshotSpy.mockClear();
      scene.update(300, 16);
      scene.update(316, 16);
      expect(getStateSpy).toHaveBeenCalledTimes(0);
      expect(snapshotSpy).toHaveBeenCalledTimes(0);
      getStateSpy.mockRestore();
      snapshotSpy.mockRestore();

      // 4. Touch mode locked_insufficient -> unlock -> cache reset verification
      fakeNowMs += 50;
      s.input.emit('pointerdown', {
        id: 42,
        x: nextCx,
        y: nextCy,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 42,
        x: nextCx,
        y: nextCy,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
      s.renderOverlays();
      expect(s.showcaseHintLabel.text).toBe('拖动靶道试射 · 下方左右滑逛全部 6 门炮');
      expect(s.showcaseHintLabel.style.color).toBe('#cbd5e1');

      scene.getMetaStore().resetForTesting({
        ash: 100,
        totalAshEarned: 100,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.renderOverlays();
      expect(s.showcaseHintLabel.text).toBe('灰烬充足！轻点左下角立即解锁并装配');
      expect(s.showcaseHintLabel.style.color).toBe('#6ee7b7');

      s.resetShowcaseActionCache();
      expect(s.cachedShowcaseActionTouchMode).toBe(false);
      s.events.emit('shutdown');

      // 5. Read-only (?cards=all) live touch vs desktop hint parity
      win.location.search = '?cards=all';
      win.localStorage = createMemoryStorage();
      const roScene = new AshtideScene();
      roScene.create();
      const rs = roScene as unknown as Wave26ASceneAccess;
      rs.openArmory(0);
      rs.openTurretShowcase('ridgebreaker', 'preview', false);
      rs.renderOverlays();
      expect(rs.showcaseHintLabel.text).toBe('测试卡池模式不可消耗灰烬 · 仅限实弹试射');
      expect(getRosterChevrons(rs)).toHaveLength(0);

      fakeNowMs += 50;
      rs.input.emit('pointerdown', {
        id: 43,
        x: laneCx,
        y: laneCy,
        button: 0,
        wasTouch: true,
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      rs.input.emit('pointerup', {
        id: 43,
        x: laneCx,
        y: laneCy,
        button: 0,
        wasTouch: true,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
      rs.renderOverlays();
      expect(rs.showcaseHintLabel.text).toBe('测试模式只读 · 下方左右滑试射 6 门炮');
      expect(getRosterChevrons(rs)).toHaveLength(2);
      rs.events.emit('shutdown');
    } finally {
      perfSpy.mockRestore();
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('61. [Wave-26B] Showcase locked-CTA 360ms amber pulse, cross-tab insufficient_ash parity, and 220ms directional switch highlight honor monotonicity, reducedMotion, zero-earcut, zero-GC & full reset isolation', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const doc = (globalThis as Record<string, unknown>).document as {
      hidden: boolean;
      dispatchEvent?: (evt: Event) => boolean;
      listeners?: Map<string, Set<() => void>>;
    } | undefined;
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    let fakeNowMs = 20_000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNowMs);

    type Wave26BSceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      armoryNotice: string;
      armoryInputLockMs: number;
      armoryLockedPulseMs: number;
      devTurretOverride: string | null;
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      showcaseLockedPulseMs: number;
      showcaseSwitchPulseMs: number;
      showcaseSwitchPulseDir: -1 | 0 | 1;
      prefersReducedMotion: boolean;
      accessibility: { flashEnabled: boolean; flashIntensity: number; shakeEnabled: boolean; shakeIntensity: number };
      soundEngine: { playOverheatLockedClick: () => void };
      showcaseRenderOptsScratch: {
        isTouchMode: boolean;
        switchPulseDir: -1 | 0 | 1;
        switchPulseRatio: number;
      };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
      closeArmoryAndLaunch: (fromPointerClick?: boolean) => void;
      stepTurretShowcase: (delta: -1 | 1) => void;
    };

    const getLaunchAmberRim = (s: Wave26BSceneAccess) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          r.x >= SHOWCASE_LAUNCH_BTN.x &&
          r.y >= SHOWCASE_LAUNCH_BTN.y &&
          r.x + r.w <= SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w &&
          r.y + r.h <= SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h &&
          (r.h === 2 || r.w === 2),
      );

    const getCyanSwitcherTop = (
      s: Wave26BSceneAccess,
      btn: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ) =>
      s.overlayGfx.fillRects.filter(
        (r) => r.x === btn.x && r.y === btn.y && r.w === btn.w && r.h === 2 && r.color === 0x38bdf8,
      );

    const getCyanChevronTris = (s: Wave26BSceneAccess) =>
      s.overlayGfx.fillTriangles.filter((t) => {
        const minY = Math.min(t.y0, t.y1, t.y2);
        const maxY = Math.max(t.y0, t.y1, t.y2);
        return minY >= 740 && maxY <= 765 && t.color === 0x38bdf8;
      });

    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;
    const prevCx = SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w * 0.5;
    const prevCy = SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h * 0.5;
    const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
    const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
    const swipeBandY = 660;

    try {
      const storage = createMemoryStorage();
      win.location.search = '';
      win.localStorage = storage;
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave26BSceneAccess;
      const scratchRef = s.showcaseRenderOptsScratch;
      const lockedClickSpy = vi.spyOn(s.soundEngine, 'playOverheatLockedClick');

      s.openArmory(0);
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      expect(s.showcaseLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseDir).toBe(0);

      // 1. locked_insufficient tap triggers audio + exact unchanged amber hint + isolated 360ms amber rim
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(lockedClickSpy).toHaveBeenCalledTimes(1);
      expect(s.showcaseLockedPulseMs).toBe(360);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      expect(s.showcaseInsufficientHintText).toBe('还差 60 灰烬 · 返回军械库可先强化 2 项');
      expect(s.armoryNotice).toBe('');

      // Flash monotonicity (flashEnabled=false === flashIntensity=0 === reducedMotion -> 0 < 0.5 < 1.0) & zero earcut
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 1;
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.strokePathCalls).toBe(0);

      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 0;
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(0);

      s.accessibility.flashIntensity = 0.5;
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(4);
      expect(getLaunchAmberRim(s)[0]!.alpha).toBeCloseTo(0.425, 6);

      s.accessibility.flashIntensity = 1;
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(4);
      expect(getLaunchAmberRim(s)[0]!.alpha).toBeCloseTo(0.85, 6);

      // Reduced motion suppresses bright transient rim (|dL| === 0 < 0.10) while pulse timer still decays monotonically
      s.prefersReducedMotion = true;
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(0);
      scene.update(100, 100);
      expect(s.showcaseLockedPulseMs).toBeLessThan(360);
      expect(s.showcaseLockedPulseMs).toBeGreaterThan(0);
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(0);
      s.prefersReducedMotion = false;

      // Backwards clock safety & monotonic decay to 0
      const msBeforeBackwards = s.showcaseLockedPulseMs;
      scene.update(50, 16);
      expect(s.showcaseLockedPulseMs).toBe(msBeforeBackwards);
      scene.update(220, 120);
      expect(s.showcaseLockedPulseMs).toBeLessThan(msBeforeBackwards);
      expect(s.showcaseLockedPulseMs).toBeGreaterThan(0);
      const midExpectedAlpha = 0.85 * (s.showcaseLockedPulseMs / 360);
      s.renderOverlays();
      expect(getLaunchAmberRim(s)[0]!.alpha).toBeCloseTo(midExpectedAlpha, 4);
      advanceMs(scene, 400, 50);
      expect(s.showcaseLockedPulseMs).toBe(0);
      s.renderOverlays();
      expect(getLaunchAmberRim(s)).toHaveLength(0);

      // 2. Cross-tab spend race parity: case 'unlock' -> purchaseTurret returns insufficient_ash
      scene.getMetaStore().resetForTesting({
        ash: 100,
        totalAshEarned: 100,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      s.renderOverlays();
      expect(s.showcaseLaunchLabel.text).toBe('解锁并试射 (-80)');
      const spentState = { ...scene.getMetaStore().getState(), ash: 5 };
      const purchaseSpy = vi.spyOn(scene.getMetaStore(), 'purchaseTurret').mockReturnValueOnce({
        ok: false,
        reason: 'insufficient_ash',
        costSpent: 0,
        newAshBalance: 5,
        state: spentState,
      });
      lockedClickSpy.mockClear();
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(purchaseSpy).toHaveBeenCalledTimes(1);
      expect(lockedClickSpy).toHaveBeenCalledTimes(1);
      expect(s.showcaseLockedPulseMs).toBe(360);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.showcaseInsufficientHintMs).toBe(2200);
      expect(s.showcaseInsufficientHintText).toBe('还差 75 灰烬 · 返回军械库出击再攒灰烬');
      expect(s.armoryInputLockMs).toBeGreaterThanOrEqual(180);
      expect(s.armoryNotice).toBe('');
      purchaseSpy.mockRestore();

      // 3. Isolation & reset matrix for showcaseLockedPulseMs & showcaseSwitchPulseMs
      // 3a. closeTurretShowcase leaves zero ghost rim on Armory cards
      s.showcaseSwitchPulseDir = 1;
      s.showcaseSwitchPulseMs = 220;
      s.closeTurretShowcase();
      expect(s.showcaseLockedPulseMs).toBe(0);
      expect(s.armoryLockedPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseDir).toBe(0);
      s.renderOverlays();
      expect(
        s.overlayGfx.fillRects.filter((r) => r.color === 0xfbbf24 && r.alpha < 0.9 && (r.h === 2 || r.w === 2)),
      ).toHaveLength(0);

      // 3b. Cross-tab store sync while Showcase open clears showcaseLockedPulseMs
      advanceMs(scene, 350, 50);
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      s.armoryInputLockMs = 0;
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseLockedPulseMs).toBe(360);
      saveMetaSave(storage, { ...scene.getMetaStore().getState(), ash: 30, totalAshEarned: 30 });
      expect(scene.getMetaStore().syncFromStorage()).toBe(true);
      expect(s.showcaseLockedPulseMs).toBe(0);
      expect(s.showcaseInsufficientHintMs).toBe(0);

      // 3c. Cross-tab race guard #1 (locked_insufficient -> became affordable) clears showcaseLockedPulseMs
      advanceMs(scene, 350, 50);
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseLockedPulseMs).toBe(360);
      saveMetaSave(storage, { ...scene.getMetaStore().getState(), ash: 150, totalAshEarned: 150 });
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseLockedPulseMs).toBe(0);
      expect(s.showcaseInsufficientHintMs).toBe(0);

      // 3d. Turret switch clears showcaseLockedPulseMs and arms 220ms showcaseSwitchPulseMs
      advanceMs(scene, 350, 50);
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      s.armoryInputLockMs = 0;
      s.handleArmoryClick(launchCx, launchCy, false);
      expect(s.showcaseLockedPulseMs).toBe(360);

      // Touch swipe left (dx < 0) after 340ms cross-channel refractory (locked pulse still active at 20ms) -> clears locked pulse & arms +1 cyan highlight
      advanceMs(scene, 340, 50);
      fakeNowMs += 50;
      s.input.emit('pointerdown', {
        id: 71, x: 380, y: swipeBandY, button: 0, wasTouch: true, isDown: true,
        leftButtonDown: () => true, rightButtonDown: () => false,
      });
      s.input.emit('pointermove', {
        id: 71, x: 200, y: swipeBandY, button: 0, wasTouch: true, isDown: true,
        leftButtonDown: () => true, rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 71, x: 200, y: swipeBandY, button: 0, wasTouch: true, isDown: false,
        leftButtonDown: () => false, rightButtonDown: () => false,
      });
      expect(s.showcaseLockedPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseDir).toBe(1);
      expect(s.showcaseSwitchPulseMs).toBe(220);
      s.renderOverlays();
      expect(s.showcaseRenderOptsScratch).toBe(scratchRef);
      expect(s.showcaseRenderOptsScratch.switchPulseDir).toBe(1);
      expect(s.showcaseRenderOptsScratch.switchPulseRatio).toBeCloseTo(1, 6);
      expect(getCyanChevronTris(s)).toHaveLength(1);
      expect(Math.max(getCyanChevronTris(s)[0]!.x0, getCyanChevronTris(s)[0]!.x1, getCyanChevronTris(s)[0]!.x2)).toBe(388);
      expect(getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN)).toHaveLength(1);
      expect(getCyanSwitcherTop(s, SHOWCASE_PREV_BTN)).toHaveLength(0);

      // Touch swipe right (dx > 0) after 340ms refractory -> -1 prev turret & left chevron + PREV button cyan highlight
      advanceMs(scene, 350, 50);
      fakeNowMs += 50;
      s.input.emit('pointerdown', {
        id: 72, x: 200, y: swipeBandY, button: 0, wasTouch: true, isDown: true,
        leftButtonDown: () => true, rightButtonDown: () => false,
      });
      s.input.emit('pointermove', {
        id: 72, x: 380, y: swipeBandY, button: 0, wasTouch: true, isDown: true,
        leftButtonDown: () => true, rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 72, x: 380, y: swipeBandY, button: 0, wasTouch: true, isDown: false,
        leftButtonDown: () => false, rightButtonDown: () => false,
      });
      expect(s.showcaseSwitchPulseDir).toBe(-1);
      expect(s.showcaseSwitchPulseMs).toBe(220);
      s.renderOverlays();
      expect(getCyanChevronTris(s)).toHaveLength(1);
      expect(Math.min(getCyanChevronTris(s)[0]!.x0, getCyanChevronTris(s)[0]!.x1, getCyanChevronTris(s)[0]!.x2)).toBe(152);
      expect(getCyanSwitcherTop(s, SHOWCASE_PREV_BTN)).toHaveLength(1);
      expect(getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN)).toHaveLength(0);

      // Reduced motion suppresses switch cyan pulse (ratio === 0, |dL| === 0 < 0.10) while decaying monotonically to 0
      s.prefersReducedMotion = true;
      s.renderOverlays();
      expect(s.showcaseRenderOptsScratch.switchPulseRatio).toBe(0);
      expect(getCyanChevronTris(s)).toHaveLength(0);
      expect(getCyanSwitcherTop(s, SHOWCASE_PREV_BTN)).toHaveLength(0);
      advanceMs(scene, 100, 50);
      expect(s.showcaseSwitchPulseMs).toBeGreaterThan(0);
      expect(s.showcaseSwitchPulseMs).toBeLessThan(220);
      s.renderOverlays();
      expect(s.showcaseRenderOptsScratch.switchPulseRatio).toBe(0);
      advanceMs(scene, 150, 50);
      expect(s.showcaseSwitchPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseDir).toBe(0);
      s.renderOverlays();
      expect(getCyanChevronTris(s)).toHaveLength(0);
      expect(getCyanSwitcherTop(s, SHOWCASE_PREV_BTN)).toHaveLength(0);
      s.prefersReducedMotion = false;

      // Desktop Prev/Next button tap after >= 340ms refractory -> switcher rim highlighted, 0 roster chevrons
      advanceMs(scene, 100, 50);
      fakeNowMs += 700;
      s.input.emit('pointerdown', {
        id: 0, x: nextCx, y: nextCy, button: 0, wasTouch: false, isDown: true,
        leftButtonDown: () => true, rightButtonDown: () => false,
      });
      s.input.emit('pointerup', {
        id: 0, x: nextCx, y: nextCy, button: 0, wasTouch: false, isDown: false,
        leftButtonDown: () => false, rightButtonDown: () => false,
      });
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      expect(s.showcaseSwitchPulseDir).toBe(1);
      expect(s.showcaseSwitchPulseMs).toBe(220);
      s.renderOverlays();
      expect(getCyanChevronTris(s)).toHaveLength(0);
      expect(getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN)).toHaveLength(1);

      advanceMs(scene, 350, 50);
      s.handleArmoryClick(prevCx, prevCy, false);
      expect(s.showcaseSwitchPulseDir).toBe(-1);
      expect(s.showcaseSwitchPulseMs).toBe(220);

      // Keyboard LEFT (37) / RIGHT (39) arrows arm -1 / +1 220ms directional pulse after >= 340ms refractory
      advanceMs(scene, 350, 50);
      s.showcaseSwitchPulseMs = 0;
      s.showcaseSwitchPulseDir = 0;
      s.keysByCode.get(39)?.emit('down', undefined, { repeat: false });
      expect(s.showcaseSwitchPulseDir).toBe(1);
      expect(s.showcaseSwitchPulseMs).toBe(220);
      advanceMs(scene, 350, 50);
      s.showcaseSwitchPulseMs = 0;
      s.showcaseSwitchPulseDir = 0;
      s.keysByCode.get(37)?.emit('down', undefined, { repeat: false });
      expect(s.showcaseSwitchPulseDir).toBe(-1);
      expect(s.showcaseSwitchPulseMs).toBe(220);

      // Unlock openTurretShowcase clears switch pulse
      s.openTurretShowcase('ridgebreaker', 'unlock', false);
      expect(s.showcaseSwitchPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseDir).toBe(0);

      // openArmory / closeArmoryResumeRun / closeArmoryAndLaunch / startNewRun / visibilitychange / shutdown resets
      for (const resetAction of [
        () => s.openArmory(0),
        () => s.closeArmoryResumeRun(false),
        () => s.closeArmoryAndLaunch(false),
        () => s.startNewRun(99881),
      ]) {
        s.openArmory(0);
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.showcaseLockedPulseMs = 360;
        s.showcaseSwitchPulseMs = 220;
        s.showcaseSwitchPulseDir = 1;
        resetAction();
        expect(s.showcaseLockedPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
      }

      if (doc) {
        const prevHidden = doc.hidden;
        s.openArmory(0);
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.showcaseLockedPulseMs = 360;
        s.showcaseSwitchPulseMs = 220;
        s.showcaseSwitchPulseDir = -1;
        doc.hidden = true;
        if (typeof doc.dispatchEvent === 'function') {
          doc.dispatchEvent(new Event('visibilitychange'));
          expect(s.showcaseLockedPulseMs).toBe(0);
          expect(s.showcaseSwitchPulseMs).toBe(0);
          expect(s.showcaseSwitchPulseDir).toBe(0);
        }
        doc.hidden = prevHidden;
      }

      s.openArmory(0);
      s.openTurretShowcase('ridgebreaker', 'preview', false);
      s.showcaseLockedPulseMs = 360;
      s.showcaseSwitchPulseMs = 220;
      s.showcaseSwitchPulseDir = 1;
      s.events.emit('shutdown');
      expect(s.showcaseLockedPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseMs).toBe(0);
      expect(s.showcaseSwitchPulseDir).toBe(0);

      // 4. Read-only ?cards=all (locked) & devTurretOverride (unlocked other turret) keep showcaseLockedPulseMs = 0
      win.location.search = '?cards=all';
      win.localStorage = createMemoryStorage();
      const devScene = new AshtideScene();
      devScene.create();
      const ds = devScene as unknown as Wave26BSceneAccess;
      ds.openArmory(0);
      ds.openTurretShowcase('ridgebreaker', 'preview', false);
      ds.handleArmoryClick(launchCx, launchCy, false);
      expect(ds.showcaseLockedPulseMs).toBe(0);
      expect(ds.showcaseInsufficientHintMs).toBe(0);

      devScene.getMetaStore().resetForTesting({
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      ds.openTurretShowcase('ridgebreaker', 'preview', false);
      ds.devTurretOverride = 'ashrain';
      ds.renderOverlays();
      ds.showcaseLockedPulseMs = 120;
      ds.handleArmoryClick(launchCx, launchCy, false);
      expect(ds.showcaseLockedPulseMs).toBe(0);
      expect(ds.showcaseInsufficientHintMs).toBe(2200);
      ds.events.emit('shutdown');
    } finally {
      perfSpy.mockRestore();
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('62. [Wave-26D] Touch swipe starting on roster strip (270, 752) and </> chevrons (155/385, 752) cycles Showcase turret without firing launch/close, while vertical or short tap on (270, 752) is ignored', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    type Wave26DSceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      touchShowcaseSwipePointerId: number | null;
      touchShowcaseAimPointerId: number | null;
      touchArmoryDownPointerId: number | null;
      activePointerIds: Set<number>;
      armoryInputLockMs: number;
      showcaseInsufficientHintMs: number;
    };

    const makeTouchPointer = (id: number, x: number, y: number, isDown: boolean) => ({
      id,
      x,
      y,
      button: 0,
      wasTouch: true,
      isDown,
      wasCanceled: false,
      leftButtonDown: () => isDown,
      rightButtonDown: () => false,
    });

    const emitTouchSwipe = (
      s: Wave26DSceneAccess,
      pointerId: number,
      startX: number,
      startY: number,
      endX: number,
      endY: number,
    ): void => {
      const midX = (startX + endX) * 0.5;
      const midY = (startY + endY) * 0.5;
      s.input.emit('pointerdown', makeTouchPointer(pointerId, startX, startY, true));
      s.input.emit('pointermove', makeTouchPointer(pointerId, midX, midY, true));
      s.input.emit('pointermove', makeTouchPointer(pointerId, endX, endY, true));
      s.input.emit('pointerup', makeTouchPointer(pointerId, endX, endY, false));
    };

    const emitTouchTap = (s: Wave26DSceneAccess, pointerId: number, x: number, y: number): void => {
      s.input.emit('pointerdown', makeTouchPointer(pointerId, x, y, true));
      s.input.emit('pointerup', makeTouchPointer(pointerId, x, y, false));
    };

    const assertZeroPointerLeak = (s: Wave26DSceneAccess, label: string): void => {
      expect(s.touchShowcaseSwipePointerId, `${label}: swipePointerId`).toBeNull();
      expect(s.touchShowcaseAimPointerId, `${label}: aimPointerId`).toBeNull();
      expect(s.touchArmoryDownPointerId, `${label}: armoryDownPointerId`).toBeNull();
      expect(s.touchTracker.hasActiveTouchPointer(), `${label}: hasActiveTouchPointer`).toBe(false);
      expect(s.activePointerIds.size, `${label}: activePointerIds`).toBe(0);
    };

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave26DSceneAccess;
      try {
        s.startNewRun(99890);
        s.openArmory(0);

        emitTouchTap(
          s,
          101,
          ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
          ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[0]!.id);
        advanceMs(scene, 240, 60);
        expect(s.armoryInputLockMs).toBe(0);

        // 1. Swipe LEFT starting directly on roster strip center (270, 752) cycles 0 -> 1 without firing CTAs
        emitTouchSwipe(s, 102, 270, 752, 190, 752);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(s.armoryOpen).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[1]!.id);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        assertZeroPointerLeak(s, 'roster strip left swipe');

        // 2. Swipe RIGHT starting directly on left `<` chevron (155, 752) cycles 1 -> 0 without firing CTAs
        emitTouchSwipe(s, 103, 155, 752, 235, 752);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(s.armoryOpen).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[0]!.id);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        assertZeroPointerLeak(s, 'left chevron right swipe');

        // 3. Swipe LEFT starting directly on right `>` chevron (385, 752) cycles 0 -> 1 without firing CTAs
        emitTouchSwipe(s, 104, 385, 752, 305, 752);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(s.armoryOpen).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[1]!.id);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        assertZeroPointerLeak(s, 'right chevron left swipe');

        // 4. Short tap & sub-threshold jitter on (270, 752) MUST NOT cycle or fire launch/close
        emitTouchTap(s, 105, 270, 752);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(s.armoryOpen).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[1]!.id);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        assertZeroPointerLeak(s, 'roster strip tap');

        emitTouchSwipe(s, 106, 270, 752, 246, 752);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(s.armoryOpen).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[1]!.id);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        assertZeroPointerLeak(s, 'roster strip short horizontal drag');

        // 5. Vertical drag on (270, 752) MUST NOT cycle or fire launch/close
        emitTouchSwipe(s, 107, 270, 752, 270, 672);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(s.armoryOpen).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(META_TURRET_UNLOCKS[1]!.id);
        expect(s.showcaseInsufficientHintMs).toBe(0);
        assertZeroPointerLeak(s, 'roster strip vertical drag');
      } finally {
        s.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('63. [Wave-28B R15-B-1/2] armoryUnlockPulseMs decays strictly on wallSafeDt (failing closed on NaN/backwards time while armoryInputLockMs stays on rawDt), and both window blur and document visibilitychange(hidden) clear all 4 Armory/Showcase transient pulses without overlay cache staleness', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      addEventListener: (type: string, fn: (event?: Event) => void) => void;
      removeEventListener: (type: string, fn: (event?: Event) => void) => void;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevWinAdd = win.addEventListener;
    const prevWinRemove = win.removeEventListener;
    const prevDoc = (globalThis as Record<string, unknown>).document;

    const winListeners = new Map<string, Set<(event?: Event) => void>>();
    win.addEventListener = (type: string, fn: (event?: Event) => void) => {
      let bucket = winListeners.get(type);
      if (!bucket) {
        bucket = new Set();
        winListeners.set(type, bucket);
      }
      bucket.add(fn);
    };
    win.removeEventListener = (type: string, fn: (event?: Event) => void) => {
      winListeners.get(type)?.delete(fn);
    };
    const emitWinEvent = (type: string): number => {
      const bucket = winListeners.get(type);
      if (!bucket) return 0;
      const snapshot = [...bucket];
      for (const fn of snapshot) {
        fn();
      }
      return snapshot.length;
    };

    const docListeners = new Map<string, Set<() => void>>();
    const mockDoc = {
      hidden: false,
      addEventListener: (type: string, fn: () => void) => {
        let bucket = docListeners.get(type);
        if (!bucket) {
          bucket = new Set();
          docListeners.set(type, bucket);
        }
        bucket.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const emitDocEvent = (type: string): number => {
      const bucket = docListeners.get(type);
      if (!bucket) return 0;
      const snapshot = [...bucket];
      for (const fn of snapshot) {
        fn();
      }
      return snapshot.length;
    };

    type PulseLifecycleSceneAccess = SceneTestAccess & {
      armoryLockedPulseMs: number;
      armoryLockedPulseRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
      showcaseLockedPulseMs: number;
      showcaseSwitchPulseMs: number;
      showcaseSwitchPulseDir: -1 | 0 | 1;
      showcaseRenderOptsScratch: {
        switchPulseDir: -1 | 0 | 1;
        switchPulseRatio: number;
      };
      lastArmoryOverlayPulseFrame: number;
      lastArmoryOverlayLockedPulseFrame: number;
      lastUpdateClockMs: number;
    };

    const sampleUnlockRect = { x: 40, y: 200, w: 140, h: 72 };
    const sampleLockedRect = { x: 200, y: 200, w: 140, h: 72 };

    try {
      (globalThis as Record<string, unknown>).document = mockDoc;
      win.location.search = '';
      win.localStorage = createMemoryStorage();

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as PulseLifecycleSceneAccess;

      try {
        expect(winListeners.get('blur')?.size ?? 0).toBeGreaterThanOrEqual(1);
        expect(docListeners.get('visibilitychange')?.size ?? 0).toBeGreaterThanOrEqual(1);

        // 1. R15-B-1: armoryUnlockPulseMs must drain on wallSafeDt (NOT rawDt),
        // while input debounce (armoryInputLockMs) stays on rawDt.
        s.openArmory(120);
        // Seed positive monotonic clock high-water mark at t = 1000ms
        scene.update(1000, 16);
        expect(s.lastUpdateClockMs).toBe(1000);

        s.armoryUnlockPulseMs = 420;
        s.armoryUnlockPulseRect = sampleUnlockRect;
        s.armoryLockedPulseMs = 360;
        s.armoryLockedPulseRect = sampleLockedRect;
        s.armoryInputLockMs = 100;

        // Invalid time (NaN): wallSafeDt === 0 -> visual pulses hold steady, armoryInputLockMs drains by rawDt (16)
        scene.update(Number.NaN, 16);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toBe(sampleUnlockRect);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryInputLockMs).toBe(84);

        // Negative time: wallSafeDt === 0 -> visual pulses hold steady
        scene.update(-50, 30);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryInputLockMs).toBe(54);

        // Backwards time (time < lastUpdateClockMs) with delta = 50: wallSafeDt === 0 -> visual pulses hold steady
        scene.update(900, 50);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toBe(sampleUnlockRect);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryInputLockMs).toBe(4);

        // Zero time after positive monotonic clock: wallSafeDt === 0 -> visual pulses hold steady
        scene.update(0, 50);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryInputLockMs).toBe(0);

        // Monotonic forward time (+50ms wall clock, delta = 50): drains by exact wallSafeDt = 50ms
        scene.update(1050, 50);
        expect(s.armoryUnlockPulseMs).toBe(370);
        expect(s.armoryUnlockPulseRect).toBe(sampleUnlockRect);
        expect(s.armoryLockedPulseMs).toBe(310);

        // Inflated delta (50) with smaller wall-clock step (+10ms): clamped to wallSafeDt = 10ms
        scene.update(1060, 50);
        expect(s.armoryUnlockPulseMs).toBe(360);
        expect(s.armoryLockedPulseMs).toBe(300);

        // Drain armoryUnlockPulseMs all the way to 0 via monotonic wall time -> rect clears to null
        let clockMs = 1060;
        for (let i = 0; i < 8; i += 1) {
          clockMs += 50;
          scene.update(clockMs, 50);
        }
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();

        // 2. R15-B-2 (blur): window blur (without document.hidden) clears ALL 4 Armory/Showcase transient pulses
        s.armoryUnlockPulseMs = 420;
        s.armoryUnlockPulseRect = sampleUnlockRect;
        s.armoryLockedPulseMs = 360;
        s.armoryLockedPulseRect = sampleLockedRect;
        s.showcaseLockedPulseMs = 360;
        s.showcaseSwitchPulseMs = 220;
        s.showcaseSwitchPulseDir = 1;
        s.showcaseRenderOptsScratch.switchPulseDir = 1;
        s.showcaseRenderOptsScratch.switchPulseRatio = 0.75;
        s.renderOverlays();
        expect(s.lastArmoryOverlayPulseFrame).toBeGreaterThan(0);
        expect(s.lastArmoryOverlayLockedPulseFrame).toBeGreaterThan(0);

        expect(mockDoc.hidden).toBe(false);
        expect(emitWinEvent('blur')).toBeGreaterThanOrEqual(1);

        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.showcaseLockedPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
        expect(s.showcaseRenderOptsScratch.switchPulseDir).toBe(0);
        expect(s.showcaseRenderOptsScratch.switchPulseRatio).toBe(0);

        // Re-rendering after blur cleanly updates Armory overlay pulse cache frames to 0 (no staleness)
        s.renderOverlays();
        expect(s.lastArmoryOverlayPulseFrame).toBe(0);
        expect(s.lastArmoryOverlayLockedPulseFrame).toBe(0);

        // 3. R15-B-2 (visibilitychange -> hidden=true): clears ALL 4 Armory/Showcase transient pulses unconditionally
        s.armoryUnlockPulseMs = 420;
        s.armoryUnlockPulseRect = sampleUnlockRect;
        s.armoryLockedPulseMs = 360;
        s.armoryLockedPulseRect = sampleLockedRect;
        s.showcaseLockedPulseMs = 360;
        s.showcaseSwitchPulseMs = 220;
        s.showcaseSwitchPulseDir = -1;
        s.showcaseRenderOptsScratch.switchPulseDir = -1;
        s.showcaseRenderOptsScratch.switchPulseRatio = 0.65;
        s.renderOverlays();
        expect(s.lastArmoryOverlayPulseFrame).toBeGreaterThan(0);
        expect(s.lastArmoryOverlayLockedPulseFrame).toBeGreaterThan(0);

        // Visible visibilitychange (hidden === false) does NOT clear active pulses
        mockDoc.hidden = false;
        expect(emitDocEvent('visibilitychange')).toBeGreaterThanOrEqual(1);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.showcaseLockedPulseMs).toBe(360);
        expect(s.showcaseSwitchPulseMs).toBe(220);

        const prevHidden = mockDoc.hidden;
        try {
          mockDoc.hidden = true;
          expect(emitDocEvent('visibilitychange')).toBeGreaterThanOrEqual(1);
          expect(s.armoryUnlockPulseMs).toBe(0);
          expect(s.armoryUnlockPulseRect).toBeNull();
          expect(s.armoryLockedPulseMs).toBe(0);
          expect(s.armoryLockedPulseRect).toBeNull();
          expect(s.showcaseLockedPulseMs).toBe(0);
          expect(s.showcaseSwitchPulseMs).toBe(0);
          expect(s.showcaseSwitchPulseDir).toBe(0);
          expect(s.showcaseRenderOptsScratch.switchPulseDir).toBe(0);
          expect(s.showcaseRenderOptsScratch.switchPulseRatio).toBe(0);
        } finally {
          mockDoc.hidden = prevHidden;
        }

        // Re-rendering after visibilitychange(hidden) cleanly updates Armory overlay pulse cache frames to 0
        s.renderOverlays();
        expect(s.lastArmoryOverlayPulseFrame).toBe(0);
        expect(s.lastArmoryOverlayLockedPulseFrame).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }

      expect(winListeners.get('blur')?.size ?? 0).toBe(0);
      expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
    } finally {
      win.addEventListener = prevWinAdd;
      win.removeEventListener = prevWinRemove;
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      if (prevDoc === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }
    }
  });

  it('64. [Wave-28C R77-D2] Live Turret Showcase folds reducedMotion into flash options, enforces 340ms (<= 2.94 Hz) wallSafeDt refractory gates on switch cyan & locked-CTA amber pulses, and holds |dL| < 0.10 under Flash-OFF & reducedMotion', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    let fakeNowMs = 40_000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNowMs);

    const srgbToLinear = (c8: number): number => {
      const c = c8 / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const relativeLuminance = (hex: number): number =>
      0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
      0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
      0.0722 * srgbToLinear(hex & 0xff);
    const blendedDeltaL = (fgHex: number, alpha: number, bgHex: number): number => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
      const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
      const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
      const blendLum =
        0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
      return Math.abs(blendLum - relativeLuminance(bgHex));
    };

    type Wave28CSceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      armoryInputLockMs: number;
      prefersReducedMotion: boolean;
      accessibility: {
        flashEnabled: boolean;
        flashIntensity: number;
        shakeEnabled: boolean;
        shakeIntensity: number;
      };
      soundEngine: { playOverheatLockedClick: () => void };
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      showcaseLockedPulseMs: number;
      showcaseLockedPulseCooldownMs: number;
      showcaseSwitchPulseMs: number;
      showcaseSwitchPulseCooldownMs: number;
      showcaseSwitchPulseDir: -1 | 0 | 1;
      showcaseRenderOptsScratch: {
        flashEnabled: boolean;
        flashIntensity: number;
        isTouchMode: boolean;
        switchPulseDir: -1 | 0 | 1;
        switchPulseRatio: number;
      };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      stepTurretShowcase: (delta: -1 | 1) => void;
    };

    const getLaunchAmberRim = (s: Wave28CSceneAccess) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          r.x >= SHOWCASE_LAUNCH_BTN.x &&
          r.y >= SHOWCASE_LAUNCH_BTN.y &&
          r.x + r.w <= SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w &&
          r.y + r.h <= SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h &&
          (r.h === 2 || r.w === 2),
      );

    const getCyanSwitcherTop = (
      s: Wave28CSceneAccess,
      btn: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ) =>
      s.overlayGfx.fillRects.filter(
        (r) => r.x === btn.x && r.y === btn.y && r.w === btn.w && r.h === 2 && r.color === 0x38bdf8,
      );

    const getCyanChevronTris = (s: Wave28CSceneAccess) =>
      s.overlayGfx.fillTriangles.filter((t) => {
        const minY = Math.min(t.y0, t.y1, t.y2);
        const maxY = Math.max(t.y0, t.y1, t.y2);
        return minY >= 740 && maxY <= 765 && t.color === 0x38bdf8;
      });

    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;
    const swipeBandY = 660;

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave28CSceneAccess;
      const scratchRef = s.showcaseRenderOptsScratch;
      const lockedClickSpy = vi.spyOn(s.soundEngine, 'playOverheatLockedClick');

      try {
        s.openArmory(0);
        s.openTurretShowcase('ridgebreaker', 'unlock', false);
        // Step live showcase until turret fires & creates muzzle/hit activity
        advanceMs(scene, 400, 50);

        // 1. Sub-item 1: reducedMotion folds into showcaseRenderOptsScratch.flashEnabled & flashIntensity
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 1;
        s.prefersReducedMotion = false;
        s.renderOverlays();
        expect(s.showcaseRenderOptsScratch).toBe(scratchRef);
        expect(s.showcaseRenderOptsScratch.flashEnabled).toBe(true);
        expect(s.showcaseRenderOptsScratch.flashIntensity).toBe(1);

        s.prefersReducedMotion = true;
        s.renderOverlays();
        expect(s.showcaseRenderOptsScratch.flashEnabled).toBe(false);
        expect(s.showcaseRenderOptsScratch.flashIntensity).toBe(0);
        const reducedMotionRects = [...s.overlayGfx.fillRects];
        const reducedMotionTris = [...s.overlayGfx.fillTriangles];

        s.prefersReducedMotion = false;
        s.accessibility.flashEnabled = false;
        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        expect(s.showcaseRenderOptsScratch.flashEnabled).toBe(false);
        expect(s.showcaseRenderOptsScratch.flashIntensity).toBe(0);
        // Exact visual parity between prefers-reduced-motion: reduce and Flash-OFF in live Showcase lane
        expect(reducedMotionRects).toEqual(s.overlayGfx.fillRects);
        expect(reducedMotionTris).toEqual(s.overlayGfx.fillTriangles);

        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 0;
        s.renderOverlays();
        expect(s.showcaseRenderOptsScratch.flashEnabled).toBe(false);
        expect(s.showcaseRenderOptsScratch.flashIntensity).toBe(0);

        s.accessibility.flashIntensity = 0.5;
        s.renderOverlays();
        expect(s.showcaseRenderOptsScratch.flashEnabled).toBe(true);
        expect(s.showcaseRenderOptsScratch.flashIntensity).toBeCloseTo(0.5, 6);

        // 2. Sub-item 2: 340ms (<= 2.94 Hz) refractory gate + effFlash modulation on Showcase switch cyan pulse
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 1;
        s.prefersReducedMotion = false;
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.armoryInputLockMs = 0;

        // Touch swipe left (+1) arms 220ms cyan pulse & 340ms refractory cooldown
        fakeNowMs += 50;
        s.input.emit('pointerdown', {
          id: 91, x: 380, y: swipeBandY, button: 0, wasTouch: true, isDown: true,
          leftButtonDown: () => true, rightButtonDown: () => false,
        });
        s.input.emit('pointermove', {
          id: 91, x: 200, y: swipeBandY, button: 0, wasTouch: true, isDown: true,
          leftButtonDown: () => true, rightButtonDown: () => false,
        });
        s.input.emit('pointerup', {
          id: 91, x: 200, y: swipeBandY, button: 0, wasTouch: true, isDown: false,
          leftButtonDown: () => false, rightButtonDown: () => false,
        });
        expect(s.showcaseSwitchPulseDir).toBe(1);
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(340);

        // Flash monotonicity & Flash-OFF / reducedMotion |dL| === 0 < 0.10
        const cyanBgs = [0x1a2230, 0x7cc7e8, 0x11151d, 0x94a3b8] as const;
        for (const mode of [
          { label: 'flashDisabled', flashEnabled: false, flashIntensity: 1, reducedMotion: false },
          { label: 'flashZero', flashEnabled: true, flashIntensity: 0, reducedMotion: false },
          { label: 'reducedMotion', flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        ]) {
          s.accessibility.flashEnabled = mode.flashEnabled;
          s.accessibility.flashIntensity = mode.flashIntensity;
          s.prefersReducedMotion = mode.reducedMotion;
          s.renderOverlays();
          expect(s.showcaseRenderOptsScratch.switchPulseRatio, mode.label).toBe(0);
          expect(getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN), mode.label).toHaveLength(0);
          expect(getCyanChevronTris(s), mode.label).toHaveLength(0);
          for (const bg of cyanBgs) {
            expect(blendedDeltaL(0x38bdf8, 0, bg), `${mode.label}:0x${bg.toString(16)}`).toBeLessThan(0.1);
          }
        }

        s.prefersReducedMotion = false;
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 0.5;
        s.renderOverlays();
        const ratio50 = s.showcaseRenderOptsScratch.switchPulseRatio;
        const switcher50 = getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN)[0]!.alpha;
        const chevron50 = getCyanChevronTris(s)[0]!.alpha;
        expect(ratio50).toBeCloseTo(0.5, 6);
        expect(switcher50).toBeCloseTo(0.45, 6);
        expect(chevron50).toBeCloseTo(0.5, 6);

        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        const ratio100 = s.showcaseRenderOptsScratch.switchPulseRatio;
        const switcher100 = getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN)[0]!.alpha;
        const chevron100 = getCyanChevronTris(s)[0]!.alpha;
        expect(ratio100).toBeCloseTo(1, 6);
        expect(switcher100).toBeCloseTo(0.9, 6);
        expect(chevron100).toBeCloseTo(1, 6);
        expect(0).toBeLessThan(ratio50);
        expect(ratio50).toBeLessThan(ratio100);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokePathCalls).toBe(0);

        // Rapid turret cycling within < 340ms still switches turrets, but NEVER re-arms cyan pulse
        const idAfterFirst = scene.getTurretShowcaseState().turretDef?.id;
        advanceMs(scene, 100, 50);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(240);
        s.stepTurretShowcase(1);
        expect(scene.getTurretShowcaseState().turretDef?.id).not.toBe(idAfterFirst);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(240);

        // Backwards & NaN timestamps fail closed (do NOT drain refractory cooldown)
        scene.update(Number.NaN, 50);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(240);
        scene.update(50, 50);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(240);

        // Even at 330ms total elapsed (< 340ms) AND after rapid close/reopen Showcase, still refractory-gated
        advanceMs(scene, 230, 50);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(10);
        s.closeTurretShowcase();
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.stepTurretShowcase(-1);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(10);

        // At >= 340ms elapsed, cooldown reaches 0 and next switch cleanly re-arms cyan pulse
        advanceMs(scene, 10, 10);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(0);
        s.stepTurretShowcase(-1);
        expect(s.showcaseSwitchPulseDir).toBe(-1);
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(340);

        // Cooldown decays while Showcase is closed inside Armory as well
        s.closeTurretShowcase();
        advanceMs(scene, 340, 50);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(0);

        // 3. Sub-item 3: 340ms (<= 2.94 Hz) refractory gate + Flash-OFF / reducedMotion |dL| < 0.10 on locked-CTA amber rim
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.armoryInputLockMs = 0;
        lockedClickSpy.mockClear();

        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(1);
        expect(s.showcaseLockedPulseMs).toBe(360);
        expect(s.showcaseLockedPulseCooldownMs).toBe(340);
        expect(s.showcaseInsufficientHintMs).toBe(2200);
        expect(s.showcaseInsufficientHintText).toBe('还差 60 灰烬 · 返回军械库可先强化 2 项');

        // Exact WCAG sRGB |dL| check across launchMutedFill, launchMutedTrim, modalChassis under Flash-OFF & reducedMotion
        const amberBgs = [0x1e293b, 0x64748b, 0x11151d] as const;
        for (const mode of [
          { label: 'flashDisabled', flashEnabled: false, flashIntensity: 1, reducedMotion: false },
          { label: 'flashZero', flashEnabled: true, flashIntensity: 0, reducedMotion: false },
          { label: 'reducedMotion', flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        ]) {
          s.accessibility.flashEnabled = mode.flashEnabled;
          s.accessibility.flashIntensity = mode.flashIntensity;
          s.prefersReducedMotion = mode.reducedMotion;
          s.renderOverlays();
          const rim = getLaunchAmberRim(s);
          expect(rim, mode.label).toHaveLength(0);
          const peakAlpha = rim.reduce((max, r) => Math.max(max, r.alpha), 0);
          for (const bg of amberBgs) {
            expect(blendedDeltaL(0xfbbf24, peakAlpha, bg), `${mode.label}:0x${bg.toString(16)}`).toBeLessThan(0.1);
          }
        }

        // Monotonicity 0% < 50% < 100%
        s.prefersReducedMotion = false;
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 0.5;
        s.renderOverlays();
        const amber50 = getLaunchAmberRim(s)[0]!.alpha;
        expect(amber50).toBeCloseTo(0.425, 6);

        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        const amber100 = getLaunchAmberRim(s)[0]!.alpha;
        expect(amber100).toBeCloseTo(0.85, 6);
        expect(0).toBeLessThan(amber50);
        expect(amber50).toBeLessThan(amber100);

        // Rapid locked-CTA clicks within < 340ms STILL play audio & refresh hint text, but do NOT re-arm amber rim
        advanceMs(scene, 100, 50);
        expect(s.showcaseLockedPulseMs).toBe(260);
        expect(s.showcaseLockedPulseCooldownMs).toBe(240);
        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(2);
        expect(s.showcaseInsufficientHintMs).toBe(2200);
        expect(s.showcaseLockedPulseMs).toBe(260);
        expect(s.showcaseLockedPulseCooldownMs).toBe(240);

        // Alternating turret switch (which clears active pulse) + locked-CTA click within < 340ms STILL suppresses new amber rim
        s.stepTurretShowcase(1);
        expect(s.showcaseLockedPulseMs).toBe(0);
        expect(s.showcaseLockedPulseCooldownMs).toBe(240);
        advanceMs(scene, 230, 50);
        expect(s.showcaseLockedPulseCooldownMs).toBe(10);
        // Backwards/NaN clock fails closed on locked cooldown
        scene.update(Number.NaN, 50);
        expect(s.showcaseLockedPulseCooldownMs).toBe(10);
        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(3);
        expect(s.showcaseInsufficientHintMs).toBe(2200);
        expect(s.showcaseLockedPulseMs).toBe(0);
        s.renderOverlays();
        expect(getLaunchAmberRim(s)).toHaveLength(0);

        // After >= 340ms total wallSafeDt, cooldown expires and next locked click cleanly re-arms amber rim
        advanceMs(scene, 10, 10);
        expect(s.showcaseLockedPulseCooldownMs).toBe(0);
        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(4);
        expect(s.showcaseLockedPulseMs).toBe(360);
        expect(s.showcaseLockedPulseCooldownMs).toBe(340);
        s.renderOverlays();
        expect(getLaunchAmberRim(s)).toHaveLength(4);
        expect(getLaunchAmberRim(s)[0]!.alpha).toBeCloseTo(0.85, 6);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokePathCalls).toBe(0);
        expect(s.showcaseRenderOptsScratch).toBe(scratchRef);
      } finally {
        s.events.emit('shutdown');
      }
      expect(s.showcaseLockedPulseCooldownMs).toBe(0);
      expect(s.showcaseSwitchPulseCooldownMs).toBe(0);
    } finally {
      perfSpy.mockRestore();
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('65. [Wave-29B R16-B-1] openTurretShowcase preview clears active Armory unlock pulse so Showcase never freezes & replays a stale glow on close, while unlock mode preserves the D8a celebration pulse', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    type R16PulseSceneAccess = SceneTestAccess & {
      getArmoryBonusSlotRect: (index: number) => {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      };
      getArmoryTurretSlotRect: (index: number) => {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      };
      closeTurretShowcase: () => void;
      renderOverlays: () => void;
      lastArmoryOverlayPulseFrame: number;
      lastArmoryOverlayPulseRect: {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      } | null;
    };

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();

      const scene = new AshtideScene();
      // 250 Ash covers bonus0 lv1 (20), ridgebreaker (80), and mawbore (120)
      scene.getMetaStore().resetForTesting({
        ash: 250,
        totalAshEarned: 250,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as R16PulseSceneAccess;

      try {
        // 1. Armory bonus upgrade arms 420ms unlock pulse -> entering Preview Showcase via ARMORY_PREVIEW_BTN MUST clear it
        s.openArmory(0);
        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).not.toBeNull();

        // Advance 100ms in Armory so pulse is actively mid-flight (320ms remaining)
        advanceMs(scene, 100, 50);
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryUnlockPulseRect).not.toBeNull();

        // Click ARMORY_PREVIEW_BTN -> openTurretShowcase(..., 'preview') MUST clear armoryUnlockPulseMs & Rect immediately
        s.handleArmoryClick(
          ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
          ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();

        // Spend 600ms inside Preview Showcase & close back to Armory -> zero stale glow replay, 0 idle redraws, 0 earcut/strokePath
        advanceMs(scene, 600, 50);
        s.closeTurretShowcase();
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(s.armoryOpen).toBe(true);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        s.renderOverlays();
        expect(s.lastArmoryOverlayPulseFrame).toBe(0);
        expect(s.lastArmoryOverlayPulseRect).toBeNull();
        const idleClears = s.overlayGfx.clearCalls;
        advanceMs(scene, 340, 50);
        expect(s.overlayGfx.clearCalls).toBe(idleClears);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokePathCalls).toBe(0);

        // 2. Unaffordable locked turret click enters Preview Showcase -> also clears active Armory unlock pulse
        scene.getMetaStore().resetForTesting({
          ash: 30,
          totalAshEarned: 30,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).not.toBeNull();

        const turret1Rect = s.getArmoryTurretSlotRect(1); // ridgebreaker cost 80 > remaining 10 Ash
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        s.closeTurretShowcase();
        advanceMs(scene, 340, 50); // clear close input lock & 340ms unlock pulse refractory window

        // 3. Regression guard: Unlock Showcase ('unlock' mode) MUST preserve the freshly armed 420ms D8a unlock pulse
        //    both from Armory pointer unlock AND from Showcase-side unlock, while stepping Next ('preview') clears it.
        scene.getMetaStore().resetForTesting({
          ash: 250,
          totalAshEarned: 250,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).not.toBeNull();

        // Stepping Next switches from 'unlock' celebration into 'preview' browsing -> clears frozen pulse so it won't replay stale on close
        advanceMs(scene, 340, 50); // clear Unlock Showcase entry lock & 340ms refractory window (pulse stays frozen at 420)
        expect(s.armoryUnlockPulseMs).toBe(420);
        s.handleArmoryClick(
          SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5,
          SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();

        // Showcase-side unlock (affordable locked turret -> click SHOWCASE_LAUNCH_BTN) preserves its fresh 420ms 'unlock' pulse
        const nextTurretId = scene.getTurretShowcaseState().turretDef?.id;
        expect(nextTurretId).toBe(META_TURRET_UNLOCKS[2]?.id);
        s.handleArmoryClick(
          SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
          SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).not.toBeNull();
      } finally {
        s.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('66. [Wave-29B R81-D6] Armory overlay folds reducedMotion into cache key & flash rendering (|ΔL| < 0.10 under Flash-OFF/reducedMotion, 0% < 50% < 100% monotonicity) and enforces 340ms (<= 2.94 Hz) wallSafeDt refractory cooldown on armoryUnlockPulse including D8a Showcase return', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      addEventListener: (type: string, fn: (event?: Event) => void) => void;
      removeEventListener: (type: string, fn: (event?: Event) => void) => void;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevWinAdd = win.addEventListener;
    const prevWinRemove = win.removeEventListener;

    const winListeners = new Map<string, Set<(event?: Event) => void>>();
    win.addEventListener = (type: string, fn: (event?: Event) => void) => {
      let bucket = winListeners.get(type);
      if (!bucket) {
        bucket = new Set();
        winListeners.set(type, bucket);
      }
      bucket.add(fn);
    };
    win.removeEventListener = (type: string, fn: (event?: Event) => void) => {
      winListeners.get(type)?.delete(fn);
    };
    const emitWinEvent = (type: string): number => {
      const bucket = winListeners.get(type);
      if (!bucket) return 0;
      const snapshot = [...bucket];
      for (const fn of snapshot) {
        fn();
      }
      return snapshot.length;
    };

    const srgbToLinear = (c8: number): number => {
      const c = c8 / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const relativeLuminance = (hex: number): number =>
      0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
      0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
      0.0722 * srgbToLinear(hex & 0xff);
    const blendedDeltaL = (fgHex: number, alpha: number, bgHex: number): number => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
      const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
      const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
      const blendLum =
        0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
      return Math.abs(blendLum - relativeLuminance(bgHex));
    };

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type R81D6SceneAccess = SceneTestAccess & {
      prefersReducedMotion: boolean;
      accessibility: {
        flashEnabled: boolean;
        flashIntensity: number;
        shakeEnabled: boolean;
        shakeIntensity: number;
        reducedMotion?: boolean;
      };
      soundEngine: {
        playUpgradeSelect: () => void;
        playTideChime: () => void;
        playOverheatLockedClick: () => void;
      };
      armoryNotice: string;
      armoryLockedPulseMs: number;
      armoryLockedPulseRect: SlotRect | null;
      armoryShowcasePulseCooldownMs: number;
      lastArmoryOverlayFlashKey: number;
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
      renderOverlays: () => void;
    };

    const armoryBgsAndBorders = [
      0x07090d,
      0x11151d,
      0x12161f,
      0x131720,
      0x141922,
      0x14222b,
      0x171c26,
      0x17212a,
      0x18241d,
      0x1d293a,
      0x221b11,
      0x64748b,
      0x8194ad,
      0x38bdf8,
      0xf59e0b,
      0xfbbf24,
      0x4ade80,
    ] as const;

    const getPreviewSheenRects = (s: R81D6SceneAccess) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xbae6fd &&
          r.x === ARMORY_PREVIEW_BTN.x + 2 &&
          r.y === ARMORY_PREVIEW_BTN.y + 2 &&
          r.h === 3,
      );

    const getUnlockPulseTopRects = (s: R81D6SceneAccess, rect: SlotRect) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h >= 1.9 &&
          r.h <= 3.5 &&
          (r.color === 0xf59e0b || r.color === 0xfde047 || r.color === 0xf9bf29),
      );

    const getUnlockPulseHaloRects = (s: R81D6SceneAccess, rect: SlotRect) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.x < rect.x - 0.5 &&
          r.x >= rect.x - 10 &&
          r.w > rect.w + 1 &&
          r.h === 1.5,
      );

    const getLockedRimRects = (s: R81D6SceneAccess, rect: SlotRect) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          r.x >= rect.x &&
          r.y >= rect.y &&
          r.x + r.w <= rect.x + rect.w &&
          r.y + r.h <= rect.y + rect.h &&
          (r.h === 2 || r.w === 2) &&
          r.alpha < 0.99,
      );

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();

      const scene = new AshtideScene();
      // 2000 Ash covers all test bonuses, cards, and turrets across the whole scenario
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as R81D6SceneAccess;
      const upgradeSpy = vi.spyOn(s.soundEngine, 'playUpgradeSelect');
      const chimeSpy = vi.spyOn(s.soundEngine, 'playTideChime');

      try {
        s.openArmory(0);

        // --- Part 1: Armory overlay cache key + reducedMotion + Flash-OFF |ΔL| < 0.10 ---
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 1;
        s.prefersReducedMotion = false;
        s.renderOverlays();
        expect(s.lastArmoryOverlayFlashKey).toBe(100);
        expect(getPreviewSheenRects(s)).toHaveLength(1);

        // Toggling prefersReducedMotion MUST immediately miss Armory overlay cache and redraw in Flash-OFF parity
        const clearsBeforeRm = s.overlayGfx.clearCalls;
        s.prefersReducedMotion = true;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeRm + 1);
        expect(s.lastArmoryOverlayFlashKey).toBe(0);
        expect(getPreviewSheenRects(s)).toHaveLength(0);
        const rmIdleRects = [...s.overlayGfx.fillRects];

        // Matches flashEnabled=false pixel-for-pixel
        s.prefersReducedMotion = false;
        s.accessibility.flashEnabled = false;
        s.renderOverlays();
        expect(s.lastArmoryOverlayFlashKey).toBe(0);
        expect(s.overlayGfx.fillRects).toEqual(rmIdleRects);

        // accessibility.reducedMotion=true also folds cleanly into cache key & Flash-OFF parity
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        expect(s.lastArmoryOverlayFlashKey).toBe(100);
        const clearsBeforeAccRm = s.overlayGfx.clearCalls;
        s.accessibility.reducedMotion = true;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeAccRm + 1);
        expect(s.lastArmoryOverlayFlashKey).toBe(0);
        expect(s.overlayGfx.fillRects).toEqual(rmIdleRects);
        s.accessibility.reducedMotion = false;

        // Non-finite flashIntensity folds cleanly to 0 without crashing cache or renderer
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = Number.NaN;
        s.renderOverlays();
        expect(s.lastArmoryOverlayFlashKey).toBe(0);
        expect(getPreviewSheenRects(s)).toHaveLength(0);

        // Restoring flashIntensity=1 invalidates cache & restores preview sheen
        const clearsBeforeRestore = s.overlayGfx.clearCalls;
        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeRestore + 1);
        expect(s.lastArmoryOverlayFlashKey).toBe(100);
        expect(getPreviewSheenRects(s)).toHaveLength(1);

        // 1b. armoryLockedPulse: Flash-OFF / reducedMotion => 0 amber rim rects (|ΔL| === 0 < 0.10), 0% < 50% < 100% monotonic
        const bonus1Rect = s.getArmoryBonusSlotRect(1); // cost 22 > 20 Ash -> unaffordable
        s.handleArmoryClick(
          bonus1Rect.x + bonus1Rect.w * 0.5,
          bonus1Rect.y + bonus1Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryLockedPulseRect).toEqual(bonus1Rect);

        for (const mode of [
          { label: 'flashDisabled', flashEnabled: false, flashIntensity: 1, reducedMotion: false },
          { label: 'flashZero', flashEnabled: true, flashIntensity: 0, reducedMotion: false },
          { label: 'reducedMotion', flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        ]) {
          s.accessibility.flashEnabled = mode.flashEnabled;
          s.accessibility.flashIntensity = mode.flashIntensity;
          s.prefersReducedMotion = mode.reducedMotion;
          s.renderOverlays();
          const rim = getLockedRimRects(s, bonus1Rect);
          expect(rim, mode.label).toHaveLength(0);
          for (const bg of armoryBgsAndBorders) {
            expect(blendedDeltaL(0xfbbf24, 0, bg), `${mode.label}:0x${bg.toString(16)}`).toBeLessThan(0.1);
          }
        }

        s.prefersReducedMotion = false;
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 0.5;
        s.renderOverlays();
        const locked50 = getLockedRimRects(s, bonus1Rect);
        expect(locked50).toHaveLength(4);
        expect(locked50[0]!.alpha).toBeCloseTo(0.425, 6);

        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        const locked100 = getLockedRimRects(s, bonus1Rect);
        expect(locked100).toHaveLength(4);
        expect(locked100[0]!.alpha).toBeCloseTo(0.85, 6);
        expect(0).toBeLessThan(locked50[0]!.alpha);
        expect(locked50[0]!.alpha).toBeLessThan(locked100[0]!.alpha);

        // 1c. armoryUnlockPulse: Flash-OFF / reducedMotion => 4 steady rects with alpha 0.22 (|ΔL| < 0.10 on all Armory colors), 0% < 50% < 100% monotonic
        advanceMs(scene, 340, 50); // clear 340ms cross-channel refractory while bonus1 locked rim is still active (20ms left)
        const bonus0Rect = s.getArmoryBonusSlotRect(0); // cost 20 -> affordable!
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(bonus0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        let unlockAlpha0 = -1;
        for (const mode of [
          { label: 'flashDisabled', flashEnabled: false, flashIntensity: 1, reducedMotion: false },
          { label: 'flashZero', flashEnabled: true, flashIntensity: 0, reducedMotion: false },
          { label: 'reducedMotion', flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        ]) {
          s.accessibility.flashEnabled = mode.flashEnabled;
          s.accessibility.flashIntensity = mode.flashIntensity;
          s.prefersReducedMotion = mode.reducedMotion;
          s.renderOverlays();
          const topRects = getUnlockPulseTopRects(s, bonus0Rect);
          const haloRects = getUnlockPulseHaloRects(s, bonus0Rect);
          expect(topRects, mode.label).toHaveLength(1);
          expect(haloRects, mode.label).toHaveLength(0);
          expect(topRects[0]!.color, mode.label).toBe(0xf59e0b);
          expect(topRects[0]!.alpha, mode.label).toBeCloseTo(0.22, 6);
          unlockAlpha0 = topRects[0]!.alpha;
          for (const bg of armoryBgsAndBorders) {
            expect(
              blendedDeltaL(topRects[0]!.color, topRects[0]!.alpha, bg),
              `${mode.label}:0x${bg.toString(16)}`,
            ).toBeLessThan(0.1);
          }
        }

        s.prefersReducedMotion = false;
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 0.5;
        s.renderOverlays();
        const unlockTop50 = getUnlockPulseTopRects(s, bonus0Rect);
        expect(unlockTop50).toHaveLength(1);
        expect(unlockTop50[0]!.alpha).toBeCloseTo(0.61, 6);
        expect(getUnlockPulseHaloRects(s, bonus0Rect).length).toBeGreaterThan(0);

        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        const unlockTop100 = getUnlockPulseTopRects(s, bonus0Rect);
        expect(unlockTop100).toHaveLength(1);
        expect(unlockTop100[0]!.alpha).toBeCloseTo(1.0, 6);
        expect(getUnlockPulseHaloRects(s, bonus0Rect).length).toBeGreaterThan(0);
        expect(unlockAlpha0).toBeLessThan(unlockTop50[0]!.alpha);
        expect(unlockTop50[0]!.alpha).toBeLessThan(unlockTop100[0]!.alpha);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokePathCalls).toBe(0);

        // --- Part 2: 340ms (<= 2.94 Hz) wallSafeDt refractory cooldown on armoryUnlockPulse ---
        // Grant abundant Ash for rapid multi-purchase verification without resetting cooldown
        scene.getMetaStore().resetForTesting({
          ash: 2000,
          totalAshEarned: 2000,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        upgradeSpy.mockClear();
        chimeSpy.mockClear();

        // Advance 100ms via monotonic wall clock -> pulse 320ms, cooldown 240ms
        advanceMs(scene, 100, 50);
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Rapidly buy bonus1 & card0 within < 340ms -> purchases, Ash, audio & notice ALL succeed, pulse NOT re-armed
        const ashBeforeRapid = scene.getMetaStore().getState().ash;
        s.handleArmoryClick(
          bonus1Rect.x + bonus1Rect.w * 0.5,
          bonus1Rect.y + bonus1Rect.h * 0.5,
          true,
        );
        expect(scene.getMetaStore().getState().ash).toBeLessThan(ashBeforeRapid);
        expect(upgradeSpy).toHaveBeenCalledTimes(1);
        expect(s.armoryNotice).toContain('已强化 ');
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryUnlockPulseRect).toEqual(bonus0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        const card0Rect = s.getArmoryCardSlotRect(0);
        s.handleArmoryClick(
          card0Rect.x + card0Rect.w * 0.5,
          card0Rect.y + card0Rect.h * 0.5,
          true,
        );
        expect(upgradeSpy).toHaveBeenCalledTimes(2);
        expect(s.armoryNotice).toContain('已解锁规则卡');
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryUnlockPulseRect).toEqual(bonus0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Non-finite, negative & backwards timestamps fail closed (do NOT decay refractory cooldown)
        scene.update(Number.NaN, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        scene.update(-100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        scene.update(50, 50); // backwards vs current high-water clock
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Bypass defenses: window blur, preview Showcase open/close, and Armory close/reopen NEVER reset cooldown!
        expect(emitWinEvent('blur')).toBeGreaterThanOrEqual(1);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        s.openTurretShowcase('ashrain', 'preview', false);
        s.closeTurretShowcase();
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        s.closeArmoryResumeRun(false);
        s.openArmory(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Buying card1 right after blur/close-reopen while cooldown > 0 still succeeds, pulse stays 0!
        const card1Rect = s.getArmoryCardSlotRect(1);
        s.handleArmoryClick(
          card1Rect.x + card1Rect.w * 0.5,
          card1Rect.y + card1Rect.h * 0.5,
          true,
        );
        expect(upgradeSpy).toHaveBeenCalledTimes(3);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Advance 230ms (still 10ms remaining) -> still gated; then +10ms (>= 340ms total) -> cleanly re-arms!
        advanceMs(scene, 230, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(10);
        const bonus2Rect = s.getArmoryBonusSlotRect(2);
        s.handleArmoryClick(
          bonus2Rect.x + bonus2Rect.w * 0.5,
          bonus2Rect.y + bonus2Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(10);

        advanceMs(scene, 10, 10);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.handleArmoryClick(
          bonus2Rect.x + bonus2Rect.w * 0.5,
          bonus2Rect.y + bonus2Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(bonus2Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // --- Part 3: D8a Unlock Showcase return refreshes 340ms cooldown & prevents rapid back-to-back Armory flashes ---
        // Case 3a: Long stay (>= 340ms, Test 19 scenario) inside Unlock Showcase -> closeTurretShowcase refreshes cooldown to 340ms
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        const turret1Rect = s.getArmoryTurretSlotRect(1); // ridgebreaker
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);

        advanceMs(scene, 750, 50); // Test 19 stay: pulse frozen at 420, cooldown remains 0 until reveal
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);

        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // Advance 200ms (clears 180ms close lock, pulse at 220, cooldown at 140) -> buying card2 does NOT re-arm flash
        advanceMs(scene, 200, 50);
        expect(s.armoryUnlockPulseMs).toBe(220);
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);
        const card2Rect = s.getArmoryCardSlotRect(2);
        s.handleArmoryClick(
          card2Rect.x + card2Rect.w * 0.5,
          card2Rect.y + card2Rect.h * 0.5,
          true,
        );
        expect(s.armoryNotice).toContain('已解锁规则卡');
        expect(s.armoryUnlockPulseMs).toBe(220);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);

        // Case 3b: Short stay (200ms < 340ms) inside Unlock Showcase -> closeTurretShowcase still refreshes cooldown to 340ms
        advanceMs(scene, 140, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        const turret2Rect = s.getArmoryTurretSlotRect(2); // mawbore
        s.handleArmoryClick(
          turret2Rect.x + turret2Rect.w * 0.5,
          turret2Rect.y + turret2Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);

        advanceMs(scene, 200, 50); // cooldown stays 0 while deferred pulse stays frozen at 420
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // 200ms after closing Showcase (400ms since unlock, only 200ms since visible play!) -> still refractory-gated (140ms left)
        advanceMs(scene, 200, 50);
        expect(s.armoryUnlockPulseMs).toBe(220);
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);
        const card3Rect = s.getArmoryCardSlotRect(3);
        s.handleArmoryClick(
          card3Rect.x + card3Rect.w * 0.5,
          card3Rect.y + card3Rect.h * 0.5,
          true,
        );
        expect(s.armoryNotice).toContain('已解锁规则卡');
        expect(s.armoryUnlockPulseMs).toBe(220);
        expect(s.armoryUnlockPulseRect).toEqual(turret2Rect);

        // Case 3c: Buying bonus then immediately (< 340ms) unlocking a turret into 'unlock' Showcase must NOT freeze stale bonus pulse
        advanceMs(scene, 140, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        const bonus3Rect = s.getArmoryBonusSlotRect(3);
        s.handleArmoryClick(
          bonus3Rect.x + bonus3Rect.w * 0.5,
          bonus3Rect.y + bonus3Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(bonus3Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        advanceMs(scene, 100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        const turret3Rect = s.getArmoryTurretSlotRect(3);
        s.handleArmoryClick(
          turret3Rect.x + turret3Rect.w * 0.5,
          turret3Rect.y + turret3Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret3Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Case 3d: Keyboard turret unlock stays in Armory and obeys 340ms refractory gate
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        chimeSpy.mockClear();
        s.keysByCode.get(53)?.emit('down', {}, { repeat: false }); // [5] -> turret index 4
        expect(chimeSpy).toHaveBeenCalledTimes(1);
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(s.getArmoryTurretSlotRect(4));
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        advanceMs(scene, 100, 50);
        s.keysByCode.get(54)?.emit('down', {}, { repeat: false }); // [6] -> turret index 5 within < 340ms
        expect(chimeSpy).toHaveBeenCalledTimes(2);
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryUnlockPulseRect).toEqual(s.getArmoryTurretSlotRect(4));
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
      } finally {
        s.events.emit('shutdown');
      }

      // Shutdown resets armoryShowcasePulseCooldownMs cleanly
      expect(s.armoryShowcasePulseCooldownMs).toBe(0);
    } finally {
      win.addEventListener = prevWinAdd;
      win.removeEventListener = prevWinRemove;
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('67. [Wave-29B Hardening] Closes tiny flashIntensity cache desync, zero-redraw Flash-OFF/reducedMotion locked pulse decay, live matchMedia reduced-motion listener lifecycle, idempotent closeTurretShowcase cooldown guard, and visibilitychange/launch/cross-tab cooldown invariants', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => unknown;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevDoc = (globalThis as Record<string, unknown>).document;

    const mqlListeners = new Set<(event?: { readonly matches?: boolean }) => void>();
    const fakeMql = {
      matches: false,
      addEventListener: (type: string, fn: (event?: { readonly matches?: boolean }) => void) => {
        if (type === 'change') {
          mqlListeners.add(fn);
        }
      },
      removeEventListener: (type: string, fn: (event?: { readonly matches?: boolean }) => void) => {
        if (type === 'change') {
          mqlListeners.delete(fn);
        }
      },
    };
    const emitReducedMotionChange = (matches: boolean): void => {
      fakeMql.matches = matches;
      for (const fn of [...mqlListeners]) {
        fn({ matches });
      }
    };

    const docListeners = new Map<string, Set<() => void>>();
    const mockDoc = {
      hidden: false,
      addEventListener: (type: string, fn: () => void) => {
        let bucket = docListeners.get(type);
        if (!bucket) {
          bucket = new Set();
          docListeners.set(type, bucket);
        }
        bucket.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const emitDocEvent = (type: string): number => {
      const bucket = docListeners.get(type);
      if (!bucket) return 0;
      const snapshot = [...bucket];
      for (const fn of snapshot) {
        fn();
      }
      return snapshot.length;
    };

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type HardeningSceneAccess = SceneTestAccess & {
      prefersReducedMotion: boolean;
      accessibility: {
        flashEnabled: boolean;
        flashIntensity: number;
        shakeEnabled: boolean;
        shakeIntensity: number;
        reducedMotion?: boolean;
      };
      armoryLockedPulseMs: number;
      armoryLockedPulseRect: SlotRect | null;
      armoryShowcasePulseCooldownMs: number;
      lastArmoryOverlayFlashKey: number;
      lastArmoryOverlayLockedPulseFrame: number;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      closeArmoryAndLaunch: (fromPointerClick?: boolean) => void;
      startNewRun: (seed: number) => void;
      renderOverlays: () => void;
    };

    const getPreviewSheenRects = (s: HardeningSceneAccess) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xbae6fd &&
          r.x === ARMORY_PREVIEW_BTN.x + 2 &&
          r.y === ARMORY_PREVIEW_BTN.y + 2 &&
          r.h === 3,
      );

    const getLockedRimRects = (s: HardeningSceneAccess, rect: SlotRect) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          r.x >= rect.x &&
          r.y >= rect.y &&
          r.x + r.w <= rect.x + rect.w &&
          r.y + r.h <= rect.y + rect.h &&
          (r.h === 2 || r.w === 2) &&
          r.alpha < 0.99,
      );

    try {
      (globalThis as Record<string, unknown>).document = mockDoc;
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      win.matchMedia = (query: string) =>
        query === '(prefers-reduced-motion: reduce)' ? fakeMql : { matches: false };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as HardeningSceneAccess;

      try {
        s.openArmory(0);

        // 1. Live OS matchMedia('prefers-reduced-motion: reduce') change listener updates prefersReducedMotion & invalidates cache
        expect(mqlListeners.size).toBe(1);
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 1;
        s.renderOverlays();
        expect(s.lastArmoryOverlayFlashKey).toBe(100);
        expect(getPreviewSheenRects(s)).toHaveLength(1);

        const clearsBeforeOsRm = s.overlayGfx.clearCalls;
        emitReducedMotionChange(true);
        expect(s.prefersReducedMotion).toBe(true);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeOsRm + 1);
        expect(s.lastArmoryOverlayFlashKey).toBe(0);
        expect(getPreviewSheenRects(s)).toHaveLength(0);

        const clearsBeforeOsRestore = s.overlayGfx.clearCalls;
        emitReducedMotionChange(false);
        expect(s.prefersReducedMotion).toBe(false);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeOsRestore + 1);
        expect(s.lastArmoryOverlayFlashKey).toBe(100);
        expect(getPreviewSheenRects(s)).toHaveLength(1);

        // 2. Tiny positive flashIntensity (0.004 < 0.005) MUST NOT collide with flashKey === 0 and cause stale cache hits
        const bonus1Rect = s.getArmoryBonusSlotRect(1); // cost 22 > 20 Ash -> unaffordable
        s.handleArmoryClick(
          bonus1Rect.x + bonus1Rect.w * 0.5,
          bonus1Rect.y + bonus1Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(360);
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 0.004;
        s.prefersReducedMotion = false;
        s.renderOverlays();
        expect(s.lastArmoryOverlayFlashKey).toBeGreaterThan(0);
        expect(getPreviewSheenRects(s)).toHaveLength(1);
        expect(getLockedRimRects(s, bonus1Rect)).toHaveLength(4);

        const clearsBeforeTinyOff = s.overlayGfx.clearCalls;
        s.prefersReducedMotion = true;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeTinyOff + 1);
        expect(s.lastArmoryOverlayFlashKey).toBe(0);
        expect(getPreviewSheenRects(s)).toHaveLength(0);
        expect(getLockedRimRects(s, bonus1Rect)).toHaveLength(0);

        // 3. Under Flash-OFF / reducedMotion, decaying armoryLockedPulseMs produces 0 wasted 60Hz overlay redraws & 0 snapshot allocs,
        //    yet flipping reducedMotion back OFF mid-pulse immediately misses cache and draws the amber rim
        advanceMs(scene, 350, 50);
        s.accessibility.flashIntensity = 1;
        s.prefersReducedMotion = true;
        s.handleArmoryClick(
          bonus1Rect.x + bonus1Rect.w * 0.5,
          bonus1Rect.y + bonus1Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(360);
        s.renderOverlays();
        expect(s.lastArmoryOverlayLockedPulseFrame).toBe(0);
        expect(getLockedRimRects(s, bonus1Rect)).toHaveLength(0);

        const snapshotSpy = vi.spyOn(scene.getMetaStore(), 'getCatalogSnapshot');
        const clearsDuringRmLocked = s.overlayGfx.clearCalls;
        advanceMs(scene, 150, 16);
        expect(s.armoryLockedPulseMs).toBeGreaterThan(0);
        expect(s.overlayGfx.clearCalls).toBe(clearsDuringRmLocked);
        expect(snapshotSpy).toHaveBeenCalledTimes(0);

        // Turning reducedMotion OFF mid-pulse immediately redraws the active amber rim
        s.prefersReducedMotion = false;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsDuringRmLocked + 1);
        expect(getLockedRimRects(s, bonus1Rect)).toHaveLength(4);
        snapshotSpy.mockRestore();

        // 4. Idempotent closeTurretShowcase() while Showcase is already closed MUST NOT re-extend armoryShowcasePulseCooldownMs
        advanceMs(scene, 200, 50); // clear remaining 190ms refractory from locked tap above
        scene.getMetaStore().resetForTesting({
          ash: 2000,
          totalAshEarned: 2000,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        advanceMs(scene, 350, 50); // pulse still active (70ms), cooldown expired (0ms), Showcase is CLOSED
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(s.armoryUnlockPulseMs).toBe(70);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.closeTurretShowcase();
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);

        // 5. visibilitychange(hidden), closeArmoryAndLaunch(), and startNewRun() NEVER bypass armoryShowcasePulseCooldownMs
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        advanceMs(scene, 100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        mockDoc.hidden = true;
        expect(emitDocEvent('visibilitychange')).toBeGreaterThanOrEqual(1);
        mockDoc.hidden = false;
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        s.closeArmoryAndLaunch(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        s.startNewRun(99911);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // 6. Cross-tab already_unlocked path in Showcase never spuriously arms unlock pulse or resets cooldown
        s.openArmory(0);
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.armoryInputLockMs = 0;
        // Cache 'unlock' action while locked, then another tab unlocks ridgebreaker in storage
        s.renderOverlays();
        const remoteSave = {
          ...scene.getMetaStore().getState(),
          unlockedTurretIds: [...scene.getMetaStore().getState().unlockedTurretIds, 'ridgebreaker' as const],
        };
        saveMetaSave(win.localStorage, remoteSave);
        s.handleArmoryClick(
          SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5,
          SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5,
          true,
        );
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
      } finally {
        s.events.emit('shutdown');
      }

      // Shutdown cleanly unsubscribes matchMedia listener (0 leaks)
      expect(mqlListeners.size).toBe(0);

      // 7. Throwing window.matchMedia must not crash scene.create()
      win.matchMedia = () => {
        throw new Error('matchMedia unsupported');
      };
      const fallbackScene = new AshtideScene();
      fallbackScene.create();
      const fs = fallbackScene as unknown as HardeningSceneAccess;
      expect(fs.prefersReducedMotion).toBe(false);
      fs.events.emit('shutdown');
    } finally {
      win.matchMedia = prevMatchMedia;
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      if (prevDoc === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }
    }
  });

  it('68. [R84-D1 + Armory Locked Refractory] Enforces unified 340ms (<= 2.94 Hz) cross-channel refractory interlock across Showcase switch, Showcase locked CTA, Armory unlock, and Armory locked pulses', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      addEventListener: (type: string, fn: (event?: Event) => void) => void;
      removeEventListener: (type: string, fn: (event?: Event) => void) => void;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevWinAdd = win.addEventListener;
    const prevWinRemove = win.removeEventListener;
    const prevDoc = (globalThis as Record<string, unknown>).document;

    const winListeners = new Map<string, Set<(event?: Event) => void>>();
    win.addEventListener = (type: string, fn: (event?: Event) => void) => {
      let bucket = winListeners.get(type);
      if (!bucket) {
        bucket = new Set();
        winListeners.set(type, bucket);
      }
      bucket.add(fn);
    };
    win.removeEventListener = (type: string, fn: (event?: Event) => void) => {
      winListeners.get(type)?.delete(fn);
    };
    const emitWinEvent = (type: string): number => {
      const bucket = winListeners.get(type);
      if (!bucket) return 0;
      const snapshot = [...bucket];
      for (const fn of snapshot) {
        fn();
      }
      return snapshot.length;
    };

    const docListeners = new Map<string, Set<() => void>>();
    const mockDoc = {
      hidden: false,
      addEventListener: (type: string, fn: () => void) => {
        let bucket = docListeners.get(type);
        if (!bucket) {
          bucket = new Set();
          docListeners.set(type, bucket);
        }
        bucket.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const emitDocEvent = (type: string): number => {
      const bucket = docListeners.get(type);
      if (!bucket) return 0;
      const snapshot = [...bucket];
      for (const fn of snapshot) {
        fn();
      }
      return snapshot.length;
    };

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type R84D1SceneAccess = SceneTestAccess & {
      armoryInputLockMs: number;
      armoryNotice: string;
      armoryLockedPulseMs: number;
      armoryLockedPulseRect: SlotRect | null;
      armoryShowcasePulseCooldownMs: number;
      showcaseLockedPulseMs: number;
      showcaseLockedPulseCooldownMs: number;
      showcaseSwitchPulseMs: number;
      showcaseSwitchPulseCooldownMs: number;
      showcaseSwitchPulseDir: -1 | 0 | 1;
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      soundEngine: {
        playOverheatLockedClick: () => void;
        playUpgradeSelect: () => void;
        playTideChime: () => void;
      };
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      stepTurretShowcase: (delta: -1 | 1) => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
      renderOverlays: () => void;
    };

    const getLaunchAmberRim = (s: R84D1SceneAccess) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          r.x >= SHOWCASE_LAUNCH_BTN.x &&
          r.y >= SHOWCASE_LAUNCH_BTN.y &&
          r.x + r.w <= SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w &&
          r.y + r.h <= SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h &&
          (r.h === 2 || r.w === 2),
      );

    const getCyanSwitcherTop = (
      s: R84D1SceneAccess,
      btn: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ) =>
      s.overlayGfx.fillRects.filter(
        (r) => r.x === btn.x && r.y === btn.y && r.w === btn.w && r.h === 2 && r.color === 0x38bdf8,
      );

    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;

    try {
      (globalThis as Record<string, unknown>).document = mockDoc;
      win.location.search = '';
      win.localStorage = createMemoryStorage();

      const scene = new AshtideScene();
      // 20 Ash: all locked turrets (cost >= 80), all cards (cost >= 65), and bonus1 (cost 22) are unaffordable; bonus0 (cost 20) is affordable
      scene.getMetaStore().resetForTesting({
        ash: 20,
        totalAshEarned: 20,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as R84D1SceneAccess;
      const lockedClickSpy = vi.spyOn(s.soundEngine, 'playOverheatLockedClick');
      const upgradeSpy = vi.spyOn(s.soundEngine, 'playUpgradeSelect');

      try {
        s.openArmory(0);

        // --- Part 1A [R84-D1]: Showcase switch -> locked Launch CTA interlock at 170ms / 339ms / 340ms ---
        s.openTurretShowcase('ashrain', 'preview', false);
        s.armoryInputLockMs = 0;

        // ArrowRight switches ashrain -> ridgebreaker (locked, cost 80) and arms cyan switch pulse + unified 340ms cooldown
        s.keysByCode.get(39)?.emit('down', undefined, { repeat: false });
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.showcaseSwitchPulseDir).toBe(1);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(340);

        // At 170ms (< 340ms): clicking locked Launch CTA MUST suppress amber rim while still firing SFX & hint text/timer
        advanceMs(scene, 170, 50);
        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(1);
        expect(s.showcaseInsufficientHintMs).toBe(2200);
        expect(s.showcaseInsufficientHintText).toContain('还差 60 灰烬');
        expect(s.showcaseLockedPulseMs).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);
        expect(s.showcaseSwitchPulseCooldownMs).toBe(170);
        expect(s.showcaseLockedPulseCooldownMs).toBe(170);
        s.renderOverlays();
        expect(getLaunchAmberRim(s)).toHaveLength(0);

        // At 339ms total (1ms remaining): STILL suppressed
        advanceMs(scene, 169, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);
        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(2);
        expect(s.showcaseInsufficientHintMs).toBe(2200);
        expect(s.showcaseLockedPulseMs).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        // At 340ms total (cooldown === 0): cleanly arms 360ms amber rim + refreshes 340ms unified cooldown
        advanceMs(scene, 1, 1);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.handleArmoryClick(launchCx, launchCy, false);
        expect(lockedClickSpy).toHaveBeenCalledTimes(3);
        expect(s.showcaseLockedPulseMs).toBe(360);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        s.renderOverlays();
        expect(getLaunchAmberRim(s)).toHaveLength(4);

        // --- Part 1B [R84-D1]: Showcase locked Launch CTA -> switch interlock at 170ms / 339ms / 340ms ---
        // At 170ms (< 340ms): ArrowRight MUST switch turret & clear locked pulse, MUST NOT fire cyan switch pulse
        advanceMs(scene, 170, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);
        const beforeSwitchId = scene.getTurretShowcaseState().turretDef?.id;
        s.keysByCode.get(39)?.emit('down', undefined, { repeat: false });
        expect(scene.getTurretShowcaseState().turretDef?.id).not.toBe(beforeSwitchId);
        expect(s.showcaseLockedPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);
        s.renderOverlays();
        expect(getCyanSwitcherTop(s, SHOWCASE_NEXT_BTN)).toHaveLength(0);
        expect(getCyanSwitcherTop(s, SHOWCASE_PREV_BTN)).toHaveLength(0);

        // At 339ms total (1ms remaining): ArrowLeft STILL switches turret & suppresses cyan pulse
        advanceMs(scene, 169, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);
        s.keysByCode.get(37)?.emit('down', undefined, { repeat: false });
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe(beforeSwitchId);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        // At 340ms total (cooldown === 0): ArrowRight cleanly arms 220ms cyan switch pulse
        advanceMs(scene, 1, 1);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.keysByCode.get(39)?.emit('down', undefined, { repeat: false });
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.showcaseSwitchPulseDir).toBe(1);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // --- Part 1C [R84-D1]: Sustained 5.88 Hz (170ms) alternating switch <-> locked CTA stays strictly <= 2.94 Hz (< 3 Hz) ---
        advanceMs(scene, 340, 50);
        // Stay on locked turret slots by stepping +1 from ridgebreaker -> mawbore -> cinderlob -> ...
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.armoryInputLockMs = 0;
        const onsetTimesMs: number[] = [];
        let simElapsedMs = 0;
        for (let step = 0; step < 10; step += 1) {
          if (step > 0) {
            advanceMs(scene, 170, 50);
            simElapsedMs += 170;
          }
          if (step % 2 === 0) {
            // Switch between locked turrets (index 1 <-> 2) so Launch CTA is always locked
            const curId = scene.getTurretShowcaseState().turretDef?.id;
            const dir: -1 | 1 = curId === 'ridgebreaker' ? 1 : -1;
            s.stepTurretShowcase(dir);
            if (s.showcaseSwitchPulseMs === 220) {
              onsetTimesMs.push(simElapsedMs);
            }
          } else {
            const prevLockedMs = s.showcaseLockedPulseMs;
            s.handleArmoryClick(launchCx, launchCy, false);
            if (s.showcaseLockedPulseMs === 360 && prevLockedMs !== 360) {
              onsetTimesMs.push(simElapsedMs);
            }
          }
        }
        // Over 9 * 170 = 1530ms, every consecutive visual pulse onset MUST be >= 340ms apart (<= 2.94 Hz)
        expect(onsetTimesMs.length).toBeLessThanOrEqual(5);
        for (let i = 1; i < onsetTimesMs.length; i += 1) {
          expect(onsetTimesMs[i]! - onsetTimesMs[i - 1]!).toBeGreaterThanOrEqual(340);
        }

        // --- Part 2: Armory armoryLockedPulse 340ms refractory (rapid card/bonus taps + bypass resistance) ---
        s.closeTurretShowcase();
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        lockedClickSpy.mockClear();

        const card0Rect = s.getArmoryCardSlotRect(0); // cost 65 > 20 Ash
        const card3Rect = s.getArmoryCardSlotRect(3); // cost 95 > 20 Ash
        const bonus0Rect = s.getArmoryBonusSlotRect(0); // cost 20 === 20 Ash (affordable)
        const bonus1Rect = s.getArmoryBonusSlotRect(1); // cost 22 > 20 Ash

        // First unaffordable card tap arms 360ms amber rim & unified 340ms cooldown
        s.handleArmoryClick(card0Rect.x + card0Rect.w * 0.5, card0Rect.y + card0Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(1);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryLockedPulseRect).toEqual(card0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        expect(s.armoryNotice).toContain('冷膛首弹');

        // 170ms later: tapping unaffordable bonus1 fires SFX & updates deficit notice, does NOT re-arm or jump amber rim
        advanceMs(scene, 170, 50);
        expect(s.armoryLockedPulseMs).toBe(190);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(2);
        expect(s.armoryNotice).toContain('膛线定标');
        expect(s.armoryLockedPulseMs).toBe(190);
        expect(s.armoryLockedPulseRect).toEqual(card0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);

        // 339ms total (1ms remaining): tapping unaffordable card3 STILL suppressed
        advanceMs(scene, 169, 50);
        expect(s.armoryLockedPulseMs).toBe(21);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);
        s.handleArmoryClick(card3Rect.x + card3Rect.w * 0.5, card3Rect.y + card3Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(3);
        expect(s.armoryNotice).toContain('薄壳死斗');
        expect(s.armoryLockedPulseMs).toBe(21);
        expect(s.armoryLockedPulseRect).toEqual(card0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        // Bypass defenses: blur, visibilitychange, openArmory, closeArmoryResumeRun + reopen NEVER reset unified cooldown
        expect(emitWinEvent('blur')).toBeGreaterThanOrEqual(1);
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        mockDoc.hidden = true;
        expect(emitDocEvent('visibilitychange')).toBeGreaterThanOrEqual(1);
        mockDoc.hidden = false;
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        s.openArmory(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);
        s.closeArmoryResumeRun(false);
        s.openArmory(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        // Tapping locked bonus1 right after bypass attempts while 1ms remains STILL keeps visual pulse 0 while SFX/notice work
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(4);
        expect(s.armoryNotice).toContain('膛线定标');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(1);

        // At 340ms total (cooldown === 0): tapping locked bonus1 cleanly re-arms 360ms amber rim & 340ms cooldown
        advanceMs(scene, 1, 1);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(5);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryLockedPulseRect).toEqual(bonus1Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // --- Part 3: Cross-channel interlock (Armory locked <-> Armory unlock, D8a return -> locked, Armory locked -> Showcase switch) ---
        // 3A. Armory locked tap -> 170ms -> affordable bonus0 purchase: clears locked rim, completes purchase/audio/notice, suppresses unlock pulse
        advanceMs(scene, 170, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);
        upgradeSpy.mockClear();
        s.handleArmoryClick(bonus0Rect.x + bonus0Rect.w * 0.5, bonus0Rect.y + bonus0Rect.h * 0.5, true);
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
        expect(upgradeSpy).toHaveBeenCalledTimes(1);
        expect(s.armoryNotice).toContain('已强化 ');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);

        // 3B. Wait remaining 170ms -> purchase affordable card0 (grant 80 Ash so card0 cost 65 is affordable, leaving 15 Ash < bonus1 cost 22)
        advanceMs(scene, 170, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        scene.getMetaStore().resetForTesting({
          ash: 80,
          totalAshEarned: 80,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.handleArmoryClick(card0Rect.x + card0Rect.w * 0.5, card0Rect.y + card0Rect.h * 0.5, true);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(card0Rect);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // 170ms later: tapping unaffordable bonus1 (cost 22 > remaining 15 Ash) MUST suppress armoryLockedPulse while unlock pulse decays monotonically
        advanceMs(scene, 170, 50);
        expect(s.armoryUnlockPulseMs).toBe(250);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);
        lockedClickSpy.mockClear();
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(1);
        expect(s.armoryNotice).toContain('灰烬不足');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.armoryUnlockPulseMs).toBe(250);
        expect(s.armoryShowcasePulseCooldownMs).toBe(170);

        // 3C. D8a Unlock Showcase return -> Armory locked tap within < 340ms is interlocked
        advanceMs(scene, 170, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        scene.getMetaStore().resetForTesting({
          ash: 90, // ridgebreaker costs 80 -> leaves 10 Ash (< bonus1 cost 22)
          totalAshEarned: 90,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const turret1Rect = s.getArmoryTurretSlotRect(1);
        s.handleArmoryClick(turret1Rect.x + turret1Rect.w * 0.5, turret1Rect.y + turret1Rect.h * 0.5, true);
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        advanceMs(scene, 500, 50); // pulse frozen at 420, cooldown decays to 0
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.closeTurretShowcase(); // reveals D8a pulse & refreshes unified cooldown to 340ms
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        advanceMs(scene, 200, 50); // clears 180ms close input lock; 140ms refractory remains
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);
        lockedClickSpy.mockClear();
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(1);
        expect(s.armoryNotice).toContain('灰烬不足');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);

        // 3D. Armory locked tap -> Preview Showcase switch within < 340ms is interlocked
        advanceMs(scene, 140, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        advanceMs(scene, 100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.stepTurretShowcase(1);
        expect(s.showcaseSwitchPulseMs).toBe(0);
        expect(s.showcaseSwitchPulseDir).toBe(0);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // 3E. Non-finite cooldown fails closed on pulse emission and sanitizes to 0 on next update
        s.closeTurretShowcase();
        advanceMs(scene, 200, 50); // clear close input lock
        s.armoryShowcasePulseCooldownMs = Number.NaN;
        lockedClickSpy.mockClear();
        s.handleArmoryClick(bonus1Rect.x + bonus1Rect.w * 0.5, bonus1Rect.y + bonus1Rect.h * 0.5, true);
        expect(lockedClickSpy).toHaveBeenCalledTimes(1);
        expect(s.armoryLockedPulseMs).toBe(0);
        advanceMs(scene, 16, 16);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);

        // 3F. Showcase-side unlock deferred D8a pulse: closing < 340ms after a switch pulse suppresses Armory glow,
        //     while closing >= 340ms after a switch pulse reveals the 420ms D8a glow and refreshes cooldown to 340ms
        scene.getMetaStore().resetForTesting({
          ash: 500,
          totalAshEarned: 500,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.openTurretShowcase('ashrain', 'preview', false);
        s.armoryInputLockMs = 0;
        s.stepTurretShowcase(1); // ridgebreaker (locked, cost 80) + cyan switch pulse (cd = 340)
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        s.handleArmoryClick(launchCx, launchCy, false); // Showcase-side unlock -> queues deferred D8a pulse
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        advanceMs(scene, 200, 50); // still 140ms left on switch pulse refractory
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);
        s.closeTurretShowcase(); // < 340ms since switch pulse -> suppresses deferred Armory glow!
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);

        // Now wait out refractory, switch to mawbore, unlock in Showcase, wait >= 340ms, then close -> reveals D8a glow & sets cd=340
        advanceMs(scene, 200, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.armoryInputLockMs = 0;
        s.stepTurretShowcase(1); // mawbore (locked, cost 120) + cyan switch pulse (cd = 340)
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        s.handleArmoryClick(launchCx, launchCy, false); // Showcase-side unlock -> queues deferred D8a pulse
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryUnlockPulseMs).toBe(420);
        advanceMs(scene, 340, 50); // switch pulse refractory fully expired while D8a pulse stayed frozen
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.closeTurretShowcase(); // >= 340ms -> reveals 420ms D8a glow & refreshes cooldown to 340ms
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(s.getArmoryTurretSlotRect(2));
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
      } finally {
        s.events.emit('shutdown');
      }

      // Shutdown cleanly resets unified cooldown and compatibility views to 0
      expect(s.armoryShowcasePulseCooldownMs).toBe(0);
      expect(s.showcaseLockedPulseCooldownMs).toBe(0);
      expect(s.showcaseSwitchPulseCooldownMs).toBe(0);
    } finally {
      win.addEventListener = prevWinAdd;
      win.removeEventListener = prevWinRemove;
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      if (prevDoc === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }
    }
  });

  it('69. [ReducedMotion P1] Preserves prefersReducedMotion on throwing listener registration and enforces live OS reduced-motion across Upgrade 12Hz Relic sheen & Step 3 rim, Settlement milestone pulse & cache, and paused Armory backdrop cache', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => unknown;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;

    type RmSceneAccess = SceneTestAccess & {
      prefersReducedMotion: boolean;
      visualTimeMs: number;
      accessibility: {
        flashEnabled: boolean;
        flashIntensity: number;
        shakeEnabled: boolean;
        shakeIntensity: number;
        reducedMotion?: boolean;
      };
      lastRunSettlement: RunAshSettlement | null;
      lastUpgradeOverlayFlashKey: number;
      lastUpgradeOverlayObFlashKey: number;
      lastUpgradeOverlayObPulseQ: number;
      lastUpgradeOverlayRelicSheenTick: number;
      lastSettlementFlashKey: number;
      lastPausedBackdropMode: number;
      lastPausedBackdropFlash: number;
      lastPausedBackdropShake: number;
      lastA11yPillsKey: number;
      a11yToastMs: number;
      cleanupReducedMotionListener: (() => void) | null;
      unsubscribeMetaStore: (() => void) | null;
      cycleFlashAccessibility: () => void;
      cycleShakeAccessibility: () => void;
      upgradeCardChromeScratch: {
        flashEnabled: boolean;
        flashIntensity: number;
      };
      onboardingCueRenderScratch: {
        flashEnabled: boolean;
        flashIntensity: number;
      };
      settlementMilestoneScratch: {
        flashEnabled: boolean;
        flashIntensity: number;
        fadeAlpha?: number;
      };
      closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
    };

    const getRelicSheenTriangles = (s: RmSceneAccess) =>
      s.overlayGfx.fillTriangles.filter(
        (t) => t.color === 0xf6d98e && t.alpha >= 0.1 && t.alpha <= 0.35,
      );

    const getMilestoneBorderRects = (s: RmSceneAccess) =>
      s.overlayGfx.fillRects.filter(
        (r) =>
          r.x === SETTLEMENT_MILESTONE_BAR.x &&
          r.y === SETTLEMENT_MILESTONE_BAR.y &&
          r.w === SETTLEMENT_MILESTONE_BAR.w &&
          r.h === 1.5,
      );

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();

      // 1. matchMedia returning { matches: true } with throwing addEventListener / addListener MUST preserve prefersReducedMotion = true (fail-safe)
      win.matchMedia = (query: string) =>
        query === '(prefers-reduced-motion: reduce)'
          ? {
              matches: true,
              addEventListener: () => {
                throw new Error('addEventListener denied');
              },
            }
          : { matches: false };
      const throwAddEventScene = new AshtideScene();
      throwAddEventScene.create();
      const sThrow1 = throwAddEventScene as unknown as RmSceneAccess;
      try {
        expect(sThrow1.prefersReducedMotion).toBe(true);
        expect(sThrow1.cleanupReducedMotionListener).toBeNull();
      } finally {
        sThrow1.events.emit('shutdown');
      }

      win.matchMedia = (query: string) =>
        query === '(prefers-reduced-motion: reduce)'
          ? {
              matches: true,
              addListener: () => {
                throw new Error('addListener denied');
              },
            }
          : { matches: false };
      const throwAddLegacyScene = new AshtideScene();
      throwAddLegacyScene.create();
      const sThrow2 = throwAddLegacyScene as unknown as RmSceneAccess;
      try {
        expect(sThrow2.prefersReducedMotion).toBe(true);
        expect(sThrow2.cleanupReducedMotionListener).toBeNull();
      } finally {
        sThrow2.events.emit('shutdown');
      }

      // Throwing removeEventListener / removeListener during shutdown MUST NOT abort scene cleanup
      win.matchMedia = (query: string) =>
        query === '(prefers-reduced-motion: reduce)'
          ? {
              matches: true,
              addEventListener: () => {},
              removeEventListener: () => {
                throw new Error('removeEventListener denied');
              },
            }
          : { matches: false };
      const throwRemoveScene = new AshtideScene();
      throwRemoveScene.create();
      const sThrowRemove = throwRemoveScene as unknown as RmSceneAccess;
      expect(sThrowRemove.prefersReducedMotion).toBe(true);
      expect(sThrowRemove.unsubscribeMetaStore).not.toBeNull();
      expect(() => sThrowRemove.events.emit('shutdown')).not.toThrow();
      expect(sThrowRemove.cleanupReducedMotionListener).toBeNull();
      expect(sThrowRemove.unsubscribeMetaStore).toBeNull();

      // 2. Live OS matchMedia('prefers-reduced-motion: reduce') across Upgrade, Settlement, and Paused Armory
      const mqlListeners = new Set<(event?: { readonly matches?: boolean }) => void>();
      const fakeMql = {
        matches: false,
        addEventListener: (type: string, fn: (event?: { readonly matches?: boolean }) => void) => {
          if (type === 'change') {
            mqlListeners.add(fn);
          }
        },
        removeEventListener: (
          type: string,
          fn: (event?: { readonly matches?: boolean }) => void,
        ) => {
          if (type === 'change') {
            mqlListeners.delete(fn);
          }
        },
      };
      const emitReducedMotionChange = (matches: boolean): void => {
        fakeMql.matches = matches;
        for (const fn of [...mqlListeners]) {
          fn({ matches });
        }
      };

      win.matchMedia = (query: string) =>
        query === '(prefers-reduced-motion: reduce)' ? fakeMql : { matches: false };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 200,
        totalAshEarned: 200,
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as RmSceneAccess;

      try {
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = 1;
        s.bannerTimerMs = 0;

        // 2A. Upgrade Draft: 12Hz Relic breathing sheen & Step 3 onboarding rim pulse + cache invalidation
        s.sim.phase = 'upgrade';
        s.sim.activeDraftKind = 'rule_card';
        s.sim.upgradeChoices = [
          {
            id: 'survival-emergency-bulkhead',
            name: '绝境铁闸',
            category: '生存防御',
            summary: '免死清热护盾',
            kind: 'rule_card',
            rarity: 'relic',
            archetype: 'shield',
          },
        ];
        s.visualTimeMs = 100;
        s.renderOverlays();
        expect(s.lastUpgradeOverlayFlashKey).toBe(100);
        expect(s.lastUpgradeOverlayObFlashKey).toBe(100);
        expect(s.lastUpgradeOverlayRelicSheenTick).toBe(1);
        expect(s.upgradeCardChromeScratch.flashEnabled).toBe(true);
        expect(s.onboardingCueRenderScratch.flashEnabled).toBe(true);
        expect(getRelicSheenTriangles(s).length).toBeGreaterThan(0);

        const clearsBeforeRmUpgrade = s.overlayGfx.clearCalls;
        emitReducedMotionChange(true);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeRmUpgrade + 1);
        expect(s.lastUpgradeOverlayFlashKey).toBe(0);
        expect(s.lastUpgradeOverlayObFlashKey).toBe(0);
        expect(s.lastUpgradeOverlayObPulseQ).toBe(0);
        expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);
        expect(s.upgradeCardChromeScratch.flashEnabled).toBe(false);
        expect(s.upgradeCardChromeScratch.flashIntensity).toBe(0);
        expect(s.onboardingCueRenderScratch.flashEnabled).toBe(false);
        expect(s.onboardingCueRenderScratch.flashIntensity).toBe(0);
        expect(getRelicSheenTriangles(s)).toHaveLength(0);

        // Advancing time across multiple 83ms Relic sheen ticks produces 0 redraws under reducedMotion
        const clearsDuringRmUpgrade = s.overlayGfx.clearCalls;
        for (const t of [183, 266, 350, 500]) {
          s.visualTimeMs = t;
          s.renderOverlays();
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsDuringRmUpgrade);
        expect(s.lastUpgradeOverlayRelicSheenTick).toBe(0);

        // Turning OS reducedMotion back OFF immediately misses cache and restores Relic sheen & Step 3 pulse
        emitReducedMotionChange(false);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsDuringRmUpgrade + 1);
        expect(s.lastUpgradeOverlayFlashKey).toBe(100);
        expect(s.lastUpgradeOverlayObFlashKey).toBe(100);
        expect(s.lastUpgradeOverlayRelicSheenTick).toBe(Math.floor(500 / 83));
        expect(getRelicSheenTriangles(s).length).toBeGreaterThan(0);

        // 2B. Settlement overlay: affordable milestone bar pulse freeze & live OS cache invalidation
        s.sim.phase = 'defeat';
        s.lastRunSettlement = {
          outcome: 'defeat',
          finalTide: 6,
          kills: 95,
          tideAsh: 70,
          killAsh: 14,
          victoryBonusAsh: 0,
          salvageLevel: 0,
          salvageMultiplier: 1,
          totalAshEarned: 84,
          previousAsh: 116,
          newAshBalance: 200,
          isNewBestTide: true,
          prevBestTide: 3,
          newBestTide: 6,
        };
        s.settlementRollMs = 200; // mid-roll (1.4Hz milestone pulse active)
        s.renderOverlays();
        expect(s.lastSettlementFlashKey).toBe(100);
        expect(s.settlementMilestoneScratch.flashEnabled).toBe(true);
        expect(s.settlementMilestoneScratch.flashIntensity).toBe(1);
        const flashBorder = getMilestoneBorderRects(s)[0];
        expect(flashBorder).toBeDefined();
        expect(flashBorder!.color).not.toBe(ARMORY_SHOWCASE_COLORS.milestoneBorderAffordableSteady);
        expect(flashBorder!.alpha).toBeGreaterThan(0.89);

        const clearsBeforeRmSettlement = s.overlayGfx.clearCalls;
        emitReducedMotionChange(true);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeRmSettlement + 1);
        expect(s.lastSettlementFlashKey).toBe(0);
        expect(s.settlementMilestoneScratch.flashEnabled).toBe(false);
        expect(s.settlementMilestoneScratch.flashIntensity).toBe(0);
        const steadyBorderT1 = getMilestoneBorderRects(s)[0];
        expect(steadyBorderT1).toBeDefined();
        expect(steadyBorderT1!.color).toBe(ARMORY_SHOWCASE_COLORS.milestoneBorderAffordableSteady);
        expect(steadyBorderT1!.alpha).toBeCloseTo(0.88, 6);

        // Advance mid-roll across opposite 1.4Hz phase -> border remains identically steady
        s.settlementRollMs = 600;
        s.renderOverlays();
        const steadyBorderT2 = getMilestoneBorderRects(s)[0];
        expect(steadyBorderT2).toBeDefined();
        expect(steadyBorderT2!.color).toBe(ARMORY_SHOWCASE_COLORS.milestoneBorderAffordableSteady);
        expect(steadyBorderT2!.alpha).toBeCloseTo(0.88, 6);

        // Post-roll complete cache hit -> live OS toggle immediately invalidates Settlement cache
        emitReducedMotionChange(false);
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS + 100;
        s.renderOverlays();
        expect(s.lastSettlementFlashKey).toBe(100);
        const clearsAfterRollComplete = s.overlayGfx.clearCalls;
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsAfterRollComplete); // steady cache hit

        emitReducedMotionChange(true);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsAfterRollComplete + 1);
        expect(s.lastSettlementFlashKey).toBe(0);
        expect(s.settlementMilestoneScratch.flashEnabled).toBe(false);

        emitReducedMotionChange(false);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsAfterRollComplete + 2);
        expect(s.lastSettlementFlashKey).toBe(100);

        // 2C. Paused Armory backdropFlash cache invalidation on live OS reduced-motion toggle
        s.sim.phase = 'combat';
        s.openArmory(0);
        scene.update(1000, 16);
        expect(s.lastPausedBackdropMode).toBe(1);
        expect(s.lastPausedBackdropFlash).toBe(1);
        const hudClearsSteady = s.hudGfx.clearCalls;
        scene.update(1016, 16);
        expect(s.hudGfx.clearCalls).toBe(hudClearsSteady); // steady paused backdrop cache hit

        emitReducedMotionChange(true);
        scene.update(1032, 16);
        expect(s.lastPausedBackdropFlash).toBe(0);
        expect(s.hudGfx.clearCalls).toBe(hudClearsSteady + 1); // backdrop invalidated & redrawn

        const hudClearsRmSteady = s.hudGfx.clearCalls;
        scene.update(1048, 16);
        expect(s.hudGfx.clearCalls).toBe(hudClearsRmSteady); // steady cache hit again

        // [R1 P1] Under prefers-reduced-motion: reduce, toggling [B] / [V] while paused in Armory
        // MUST immediately refresh unveiled bottom-bar a11yPillsGfx (lastA11yPillsKey) despite backdropFlash===0 & backdropShake===0
        expect(s.lastPausedBackdropFlash).toBe(0);
        expect(s.lastPausedBackdropShake).toBe(0);
        expect(s.lastA11yPillsKey).toBe(10); // audio=0, shake=2(100%), flash=2(100%)
        s.cycleFlashAccessibility(); // 100% -> 50% (tier 1)
        scene.update(1056, 16);
        expect(s.lastA11yPillsKey).toBe(9);
        s.cycleFlashAccessibility(); // 50% -> OFF (tier 0)
        scene.update(1060, 16);
        expect(s.lastA11yPillsKey).toBe(8);
        const hudClearsAfterFlashOff = s.hudGfx.clearCalls;
        scene.update(1062, 16);
        expect(s.hudGfx.clearCalls).toBe(hudClearsAfterFlashOff); // steady cache hit with 0 redraws
        s.cycleShakeAccessibility(); // 100% -> 50% (tier 1)
        scene.update(1063, 16);
        expect(s.lastA11yPillsKey).toBe(4);
        // Restore flash & shake back to 100% for live OS reducedMotion OFF transition check
        s.cycleFlashAccessibility();
        s.cycleShakeAccessibility();
        s.cycleShakeAccessibility();
        scene.update(1064, 16);
        expect(s.lastA11yPillsKey).toBe(10);

        const hudClearsBeforeRmOff = s.hudGfx.clearCalls;
        emitReducedMotionChange(false);
        scene.update(1080, 16);
        expect(s.lastPausedBackdropFlash).toBe(1);
        expect(s.hudGfx.clearCalls).toBe(hudClearsBeforeRmOff + 1); // backdrop invalidated & restored

        // Also verify steady post-roll Settlement (mode === 2) under reducedMotion refreshes lastA11yPillsKey
        // when accessibility mutates directly without a11yToastMs > 0
        s.closeArmoryResumeRun(false);
        emitReducedMotionChange(true);
        s.sim.phase = 'defeat';
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS + 100;
        s.bannerTimerMs = 0;
        s.a11yToastMs = 0;
        scene.update(1096, 16);
        expect(s.lastPausedBackdropMode).toBe(2);
        expect(s.lastPausedBackdropFlash).toBe(0);
        expect(s.lastA11yPillsKey).toBe(10);
        s.accessibility.flashEnabled = false;
        s.accessibility.flashIntensity = 0;
        scene.update(1112, 16);
        expect(s.lastA11yPillsKey).toBe(8);
      } finally {
        s.events.emit('shutdown');
      }
      expect(mqlListeners.size).toBe(0);
    } finally {
      win.matchMedia = prevMatchMedia;
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('70. [Wave-30D R90-D4] Defers Armory pointer-click turret unlock pulse until closeTurretShowcase() without burning Showcase cooldown or discarding pulses while refractory is active', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type R90D4SceneAccess = SceneTestAccess & {
      armoryInputLockMs: number;
      armoryLockedPulseMs: number;
      armoryLockedPulseRect: SlotRect | null;
      armoryUnlockPulseDeferredInShowcase: boolean;
      armoryShowcasePulseCooldownMs: number;
      showcaseSwitchPulseMs: number;
      showcaseSwitchPulseDir: -1 | 0 | 1;
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      closeTurretShowcase: () => void;
      stepTurretShowcase: (delta: -1 | 1) => void;
    };

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 100,
        totalAshEarned: 100,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as R90D4SceneAccess;

      try {
        s.openArmory(0);

        const turret1Rect = s.getArmoryTurretSlotRect(1); // ridgebreaker (cost 80)
        const turret2Rect = s.getArmoryTurretSlotRect(2); // mawbore (cost 120)
        const card3Rect = s.getArmoryCardSlotRect(3); // tide-glass-bounty (cost 95)
        const bonus0Rect = s.getArmoryBonusSlotRect(0); // hull_reinforce (Lv.2->3 cost 125)

        // --- Case A: Cooldown === 0 -> Armory pointer-click unlocks ridgebreaker -> deferred in Showcase without burning cooldown; immediate stepTurretShowcase(1) fires cyan switch pulse ---
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(true);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);

        s.armoryInputLockMs = 0;
        s.stepTurretShowcase(1);
        expect(scene.getTurretShowcaseState().mode).toBe('preview');
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe('mawbore');
        expect(s.showcaseSwitchPulseMs).toBe(220);
        expect(s.showcaseSwitchPulseDir).toBe(1);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);

        // --- Case B: Armory pointer-click unlocks ridgebreaker with cooldown === 0 -> closing Showcase (immediately or after >= 340ms) reveals 420ms Armory glow & arms 340ms cooldown ---
        s.closeTurretShowcase();
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.armoryInputLockMs = 0;
        scene.getMetaStore().resetForTesting({
          ash: 250,
          totalAshEarned: 250,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });

        // B1: immediate close while cooldown === 0
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(true);
        s.closeTurretShowcase();
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // B2: close after staying >= 340ms in Showcase (unlock pulse stays frozen, then reveals & arms 340ms cooldown)
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.armoryInputLockMs = 0;
        s.handleArmoryClick(
          turret2Rect.x + turret2Rect.w * 0.5,
          turret2Rect.y + turret2Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(true);
        advanceMs(scene, 400, 50);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret2Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // --- Case C: Armory locked tap -> 100ms (240ms cooldown left) -> Armory pointer-click unlock queues deferred pulse (NOT dropped) ---
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.armoryInputLockMs = 0;
        // 85 Ash: card3 (cost 95) is unaffordable; ridgebreaker (cost 80) is affordable
        scene.getMetaStore().resetForTesting({
          ash: 85,
          totalAshEarned: 85,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.handleArmoryClick(
          card3Rect.x + card3Rect.w * 0.5,
          card3Rect.y + card3Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        advanceMs(scene, 100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // Sub-case C1: unlock ridgebreaker while 240ms cooldown remains -> deferred pulse is queued; closing after 100ms (140ms left) suppresses glow
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryLockedPulseRect).toBeNull();
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(true);

        advanceMs(scene, 100, 50);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);
        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(140);

        // Sub-case C2: unlock mawbore while 240ms cooldown remains, wait >= 240ms in Showcase until cooldown === 0 -> close reveals 420ms Armory unlock glow!
        advanceMs(scene, 200, 50); // clears 140ms cooldown & 180ms close lock
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.armoryInputLockMs = 0;
        // 120 Ash + hull_reinforce Lv.2 (next cost 125 > 120 unaffordable) + mawbore cost 120 affordable
        scene.getMetaStore().resetForTesting({
          ash: 120,
          totalAshEarned: 300,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          bonusLevels: {
            hull_reinforce: 2,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        advanceMs(scene, 100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        s.handleArmoryClick(
          turret2Rect.x + turret2Rect.w * 0.5,
          turret2Rect.y + turret2Rect.h * 0.5,
          true,
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().mode).toBe('unlock');
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret2Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(true);

        advanceMs(scene, 240, 50); // cooldown decays to 0 while deferred unlock pulse stays frozen at 420
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(420);

        s.closeTurretShowcase();
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret2Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // --- Case D: Keyboard [2] unlock in Armory (fromPointer === false, no Showcase) STILL enforces immediate 340ms refractory ---
        advanceMs(scene, 340, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        s.armoryInputLockMs = 0;
        scene.getMetaStore().resetForTesting({
          ash: 300,
          totalAshEarned: 300,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });

        // D1: Cooldown === 0 -> [2] unlocks ridgebreaker in Armory, arms 420ms glow + 340ms cooldown immediately
        s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('ridgebreaker');
        expect(s.armoryUnlockPulseMs).toBe(420);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);

        // D2: Cooldown > 0 (100ms later, 240ms left) -> [3] unlocks mawbore in Armory, suppresses new glow while keeping cooldown intact
        advanceMs(scene, 100, 50);
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        s.keysByCode.get(51)?.emit('down', {}, { repeat: false });
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('mawbore');
        expect(s.armoryUnlockPulseMs).toBe(320);
        expect(s.armoryUnlockPulseRect).toEqual(turret1Rect);
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);

        // D3: Cooldown > 0 after Armory locked tap (no active unlock pulse) -> [2] clears locked pulse, suppresses unlock glow & preserves remaining cooldown
        advanceMs(scene, 240, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(0);
        scene.getMetaStore().resetForTesting({
          ash: 85,
          totalAshEarned: 85,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.handleArmoryClick(
          card3Rect.x + card3Rect.w * 0.5,
          card3Rect.y + card3Rect.h * 0.5,
          true,
        );
        expect(s.armoryLockedPulseMs).toBe(360);
        expect(s.armoryShowcasePulseCooldownMs).toBe(340);
        advanceMs(scene, 100, 50);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
        s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('ridgebreaker');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.armoryUnlockPulseMs).toBe(0);
        expect(s.armoryUnlockPulseRect).toBeNull();
        expect(s.armoryUnlockPulseDeferredInShowcase).toBe(false);
        expect(s.armoryShowcasePulseCooldownMs).toBe(240);
      } finally {
        s.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('71. [Wave-31A] Strips desktop [1]..[6] turret keycaps in Touch Armory with live desktop<->touch cache invalidation and draws zero-earcut WCAG actionable section header spotlights', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => { matches: boolean };
      innerWidth?: number;
      navigator?: { maxTouchPoints: number };
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevInnerWidth = win.innerWidth;
    const prevNavigator = win.navigator;

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type TextLike = {
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly visible: boolean;
      readonly style: { readonly color: string };
    };
    type SpotlightSceneAccess = SceneTestAccess & {
      touchTracker: TouchInputTracker;
      armoryHeaderTitle: TextLike;
      armorySectionTurrets: TextLike;
      armorySectionCards: TextLike;
      armorySectionBonuses: TextLike;
      armoryProgressLabel: TextLike;
      armoryStatsFooter: TextLike;
      armoryTurretSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      armoryBonusSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      isMetaSaveFailed: () => boolean;
      hasMidRunLoadoutChanged: () => boolean;
    };

    const TURRETS_SPOTLIGHT: SlotRect = { x: 26, y: 149, w: 356, h: 20 };
    const CARDS_SPOTLIGHT: SlotRect = { x: 26, y: 414, w: 484, h: 20 };
    const BONUSES_SPOTLIGHT: SlotRect = { x: 26, y: 574, w: 484, h: 20 };
    const TOUCH_PREVIEW_HIT_LEFT_X = 390;

    const countSectionSpotlights = (gfx: SceneTestAccess['overlayGfx']): number =>
      gfx.fillRects.filter((r) => r.color === 0x261d0f).length;

    const hasSectionSpotlight = (
      gfx: SceneTestAccess['overlayGfx'],
      rect: SlotRect,
    ): boolean => {
      const hasFill = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === rect.h &&
          r.color === 0x261d0f &&
          Math.abs(r.alpha - 0.96) < 1e-3,
      );
      const hasTopTrim = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === 1 &&
          r.color === 0x92600e &&
          Math.abs(r.alpha - 0.9) < 1e-3,
      );
      const hasBottomTrim = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y + rect.h - 1 &&
          r.w === rect.w &&
          r.h === 1 &&
          r.color === 0x92600e &&
          Math.abs(r.alpha - 0.9) < 1e-3,
      );
      const hasLeftRail = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === 3 &&
          r.h === rect.h &&
          r.color === 0xfbbf24 &&
          r.alpha === 1,
      );
      return hasFill && hasTopTrim && hasBottomTrim && hasLeftRail;
    };

    const collectVisibleArmoryTexts = (s: SpotlightSceneAccess): string[] => {
      const texts: string[] = [];
      const pushIfVisible = (label: { readonly text: string; readonly visible: boolean }): void => {
        if (label.visible) {
          texts.push(label.text);
        }
      };
      pushIfVisible(s.armoryHeaderTitle);
      pushIfVisible(s.armoryHeaderAsh);
      pushIfVisible(s.armoryNoticeLabel);
      pushIfVisible(s.armorySectionTurrets);
      pushIfVisible(s.armoryPreviewBtnLabel);
      pushIfVisible(s.armorySectionCards);
      pushIfVisible(s.armorySectionBonuses);
      pushIfVisible(s.armoryResumeLabel);
      pushIfVisible(s.armoryLaunchLabel);
      pushIfVisible(s.armoryProgressLabel);
      pushIfVisible(s.armoryStatsFooter);
      for (const slot of s.armoryTurretSlots) {
        pushIfVisible(slot.titleText);
        pushIfVisible(slot.subText);
      }
      for (const slot of s.armoryCardSlots) {
        pushIfVisible(slot.titleText);
        pushIfVisible(slot.subText);
      }
      for (const slot of s.armoryBonusSlots) {
        pushIfVisible(slot.titleText);
        pushIfVisible(slot.subText);
      }
      return texts;
    };

    const expectedTouchTurretTitles = [
      '骤雨 · 转管机炮',
      '断脊 · 重轨炮',
      '裂口 · 近距霰炮',
      '贯灰 · 磁针长矛',
      '余烬 · 燃雷迫炮',
      '折潮 · 回旋投刃',
    ];
    const expectedDesktopTurretTitles = expectedTouchTurretTitles.map(
      (title, idx) => `[${idx + 1}] ${title}`,
    );

    let nowClockMs = 1000;
    const perfNowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowClockMs);

    try {
      // --- Case 1 & 2: 390x844 Touch Mode with 25 Ash (Run-1 defeat) ---
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 25,
        totalAshEarned: 25,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as SpotlightSceneAccess;

      try {
        expect(s.touchTracker.isTouchModeActive()).toBe(true);
        s.sim.phase = 'defeat';
        s.openArmory(0);
        s.renderOverlays();

        // 1a. Touch Mode omits [1]..[6] on all 6 turret titles and leaks zero desktop keycaps anywhere in Armory
        expect(s.armoryTurretSlots.map((slot) => slot.titleText.text)).toEqual(
          expectedTouchTurretTitles,
        );
        const visibleTouchTexts = collectVisibleArmoryTexts(s);
        expect(visibleTouchTexts.length).toBeGreaterThanOrEqual(20);
        for (const text of visibleTouchTexts) {
          expect(text, `touch Armory text "${text}" must omit desktop keycaps`).not.toMatch(
            /\[[1-6]\]|\[Esc\]|\[H\]|\[Enter/i,
          );
        }

        // 2. Run-1 25 Ash: ONLY ARMORY_BONUSES_HEADER_SPOTLIGHT draws, 0 earcut, clean clearances, WCAG >= 4.5:1 / >= 3.0:1
        expect(countSectionSpotlights(s.overlayGfx)).toBe(1);
        expect(hasSectionSpotlight(s.overlayGfx, BONUSES_SPOTLIGHT)).toBe(true);
        expect(hasSectionSpotlight(s.overlayGfx, TURRETS_SPOTLIGHT)).toBe(false);
        expect(hasSectionSpotlight(s.overlayGfx, CARDS_SPOTLIGHT)).toBe(false);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.strokeRectCalls).toBe(0);

        const cardBottom = s.getArmoryCardSlotRect(3).y + s.getArmoryCardSlotRect(3).h;
        const bonusTop = s.getArmoryBonusSlotRect(0).y;
        expect(cardBottom).toBe(568);
        expect(bonusTop).toBe(600);
        expect(BONUSES_SPOTLIGHT.y).toBeGreaterThan(cardBottom);
        expect(BONUSES_SPOTLIGHT.y + BONUSES_SPOTLIGHT.h).toBeLessThan(bonusTop);
        expect(BONUSES_SPOTLIGHT.y + BONUSES_SPOTLIGHT.h * 0.5).toBe(s.armorySectionBonuses.y);
        expect(BONUSES_SPOTLIGHT.x + 3).toBeLessThanOrEqual(s.armorySectionBonuses.x - 3);

        const blendedSpotlightBg = blendOverBg(0x261d0f, 0.96, 0x11151d);
        expect(
          contrastRatioHex(cssHexToInt(s.armorySectionBonuses.style.color), 1, blendedSpotlightBg),
        ).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatioHex(0xfbbf24, 1, 0x11151d)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0xfbbf24, 1, blendedSpotlightBg)).toBeGreaterThanOrEqual(3.0);

        // Static non-flashing spotlight causes 0 idle redraws across 60 frames
        const idleClearsBefore = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(2000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(idleClearsBefore);

        // 1b. Live Touch -> Desktop transition invalidates Armory overlay cache and restores [1]..[6]
        const clearsBeforeDesktop = s.overlayGfx.clearCalls;
        nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
        s.input.emit('pointermove', {
          id: 0,
          x: 260,
          y: 320,
          isDown: false,
          wasTouch: false,
          leftButtonDown: () => false,
          rightButtonDown: () => false,
        });
        expect(s.touchTracker.isTouchModeActive()).toBe(false);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeDesktop + 1);
        expect(s.armoryTurretSlots.map((slot) => slot.titleText.text)).toEqual(
          expectedDesktopTurretTitles,
        );

        // 1c. Live Desktop -> Touch transition invalidates Armory overlay cache and strips [1]..[6] again
        const clearsBeforeTouchBack = s.overlayGfx.clearCalls;
        nowClockMs += 50;
        s.input.emit('pointerdown', {
          id: 1,
          x: 100,
          y: 100,
          button: 0,
          isDown: true,
          wasTouch: true,
          leftButtonDown: () => true,
          rightButtonDown: () => false,
        });
        s.input.emit('pointerup', {
          id: 1,
          x: 100,
          y: 100,
          button: 0,
          isDown: false,
          wasTouch: true,
          leftButtonDown: () => false,
          rightButtonDown: () => false,
        });
        expect(s.touchTracker.isTouchModeActive()).toBe(true);
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeTouchBack + 1);
        expect(s.armoryTurretSlots.map((slot) => slot.titleText.text)).toEqual(
          expectedTouchTurretTitles,
        );

        // --- Case 3: 95 Ash -> ALL 3 section spotlights draw (Turret 断脊 80 + Cards 65..95 + Bonuses 20..25) ---
        scene.getMetaStore().resetForTesting({
          ash: 95,
          totalAshEarned: 95,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();

        expect(countSectionSpotlights(s.overlayGfx)).toBe(3);
        expect(hasSectionSpotlight(s.overlayGfx, TURRETS_SPOTLIGHT)).toBe(true);
        expect(hasSectionSpotlight(s.overlayGfx, CARDS_SPOTLIGHT)).toBe(true);
        expect(hasSectionSpotlight(s.overlayGfx, BONUSES_SPOTLIGHT)).toBe(true);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);

        // Turret spotlight clears ARMORY_PREVIEW_BTN (396), TOUCH_ARMORY_PREVIEW_HIT_RECT (390), header divider (139), turret grid (190)
        expect(TURRETS_SPOTLIGHT.x + TURRETS_SPOTLIGHT.w).toBeLessThanOrEqual(382);
        expect(TURRETS_SPOTLIGHT.x + TURRETS_SPOTLIGHT.w).toBeLessThan(TOUCH_PREVIEW_HIT_LEFT_X);
        expect(TURRETS_SPOTLIGHT.x + TURRETS_SPOTLIGHT.w).toBeLessThan(ARMORY_PREVIEW_BTN.x);
        expect(TURRETS_SPOTLIGHT.y).toBeGreaterThan(139);
        expect(TURRETS_SPOTLIGHT.y + TURRETS_SPOTLIGHT.h).toBeLessThan(
          s.getArmoryTurretSlotRect(0).y,
        );
        expect(TURRETS_SPOTLIGHT.y + TURRETS_SPOTLIGHT.h * 0.5).toBe(s.armorySectionTurrets.y);

        // Cards spotlight clears turret grid bottom (410) and card grid top (440)
        const turretBottom = s.getArmoryTurretSlotRect(5).y + s.getArmoryTurretSlotRect(5).h;
        expect(turretBottom).toBe(410);
        expect(CARDS_SPOTLIGHT.y).toBeGreaterThan(turretBottom);
        expect(CARDS_SPOTLIGHT.y + CARDS_SPOTLIGHT.h).toBeLessThan(s.getArmoryCardSlotRect(0).y);
        expect(CARDS_SPOTLIGHT.y + CARDS_SPOTLIGHT.h * 0.5).toBe(s.armorySectionCards.y);

        // --- Case 4a: 10 Ash (0 affordable) -> ZERO section spotlights ---
        scene.getMetaStore().resetForTesting({
          ash: 10,
          totalAshEarned: 10,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(countSectionSpotlights(s.overlayGfx)).toBe(0);

        // --- Case 4b: midRunChanged with 100 Ash still remaining -> ZERO section spotlights ---
        s.armoryOpen = false;
        s.startNewRun(42);
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        scene.getMetaStore().resetForTesting({
          ash: 120,
          totalAshEarned: 120,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.openArmory(0);
        s.renderOverlays();
        expect(countSectionSpotlights(s.overlayGfx)).toBe(3);

        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        expect(scene.getMetaStore().getState().ash).toBe(100);
        expect(s.hasMidRunLoadoutChanged()).toBe(true);
        s.renderOverlays();
        expect(countSectionSpotlights(s.overlayGfx)).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }

      // --- Case 4c: saveFailed with >= 95 Ash -> ZERO section spotlights ---
      {
        const backing = createMemoryStorage();
        let failAllWrites = false;
        win.localStorage = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            if (failAllWrites) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        saveMetaSave(backing, {
          ...createDefaultMetaSaveData(),
          ash: 100,
          totalAshEarned: 100,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        failAllWrites = true;

        const failScene = new AshtideScene();
        failScene.create();
        const fs = failScene as unknown as SpotlightSceneAccess;
        try {
          failScene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 4, kills: 30 });
          expect(failScene.getMetaStore().getLastSaveResult().ok).toBe(false);
          expect(failScene.getMetaStore().getState().ash).toBeGreaterThanOrEqual(100);
          fs.sim.phase = 'defeat';
          fs.openArmory(0);
          fs.renderOverlays();
          expect(fs.isMetaSaveFailed()).toBe(true);
          expect(countSectionSpotlights(fs.overlayGfx)).toBe(0);
        } finally {
          fs.events.emit('shutdown');
        }
      }

      // --- Case 4d: ?cards=all read-only mode with 300 Ash -> ZERO section spotlights ---
      {
        win.location.search = '?cards=all';
        win.localStorage = createMemoryStorage();
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 300,
          totalAshEarned: 300,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const devScene = new AshtideScene();
        devScene.create();
        const ds = devScene as unknown as SpotlightSceneAccess;
        try {
          ds.openArmory(0);
          ds.renderOverlays();
          expect(countSectionSpotlights(ds.overlayGfx)).toBe(0);
        } finally {
          ds.events.emit('shutdown');
        }
      }
    } finally {
      perfNowSpy.mockRestore();
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.matchMedia = prevMatchMedia;
      win.innerWidth = prevInnerWidth;
      win.navigator = prevNavigator;
    }
  });

  it('72. [Wave-32A] Armory 0-affordable next-unlock progress cue highlights subheader (#7dd3fc) and draws zero-earcut inline progress bar on exact bonus/card/turret target while honoring all suppressors and 0 idle redraws', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => { matches: boolean };
      innerWidth?: number;
      navigator?: { maxTouchPoints: number };
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevInnerWidth = win.innerWidth;
    const prevNavigator = win.navigator;

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type TextLike = {
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly visible: boolean;
      readonly style: { readonly color: string };
    };
    type NextTargetSceneAccess = Omit<SceneTestAccess, 'armoryCardSlots'> & {
      armoryNotice: string;
      armoryTurretSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      armoryCardSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      armoryBonusSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      isMetaSaveFailed: () => boolean;
      hasMidRunLoadoutChanged: () => boolean;
    };

    const ALL_META_CARD_IDS = [
      'ballistics-trifurcate-prism',
      'chassis-kill-vent',
      'survival-redline-adrenaline',
      'chassis-overheat-blast',
      'ballistics-ricochet-edge',
      'tide-blood-surge',
      'chassis-cold-bore-chamber',
      'survival-recoil-bulwark',
      'ballistics-shrapnel-deathburst',
      'tide-glass-bounty',
    ];
    const ALL_MAXED_BONUSES = {
      hull_reinforce: 5,
      barrel_calibration: 5,
      cooling_manifold: 5,
      ash_salvage: 4,
    };

    const hasCyanTargetFrame = (
      gfx: SceneTestAccess['overlayGfx'],
      rect: SlotRect,
      bgColor: number,
    ): boolean => {
      const hasBg = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === rect.h &&
          r.color === bgColor &&
          Math.abs(r.alpha - 0.98) < 1e-3,
      );
      const hasTopBorder = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === 1.5 &&
          r.color === 0x38bdf8 &&
          r.alpha === 1,
      );
      const hasBottomBorder = gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y + rect.h - 1.5 &&
          r.w === rect.w &&
          r.h === 1.5 &&
          r.color === 0x38bdf8 &&
          r.alpha === 1,
      );
      const hasLeftRail = gfx.fillRects.some(
        (r) =>
          r.x === rect.x + 1.5 &&
          r.y === rect.y + 1.5 &&
          r.w === 2 &&
          r.h === rect.h - 3 &&
          r.color === 0x38bdf8 &&
          r.alpha === 1,
      );
      return hasBg && hasTopBorder && hasBottomBorder && hasLeftRail;
    };

    const hasFlatSlateBorder = (
      gfx: SceneTestAccess['overlayGfx'],
      rect: SlotRect,
    ): boolean =>
      gfx.fillRects.some(
        (r) =>
          r.x === rect.x &&
          r.y === rect.y &&
          r.w === rect.w &&
          r.h === 1 &&
          r.color === 0x64748b &&
          r.alpha === 1,
      );

    const hasInlineProgressBar = (
      gfx: SceneTestAccess['overlayGfx'],
      rect: SlotRect,
      barY: number,
      expectedFillW: number,
    ): boolean => {
      const barX = rect.x + 10;
      const barW = rect.w - 20;
      const hasTrack = gfx.fillRects.some(
        (r) =>
          r.x === barX &&
          r.y === barY &&
          r.w === barW &&
          r.h === 3 &&
          r.color === 0x557085 &&
          r.alpha === 1,
      );
      const hasFill = gfx.fillRects.some(
        (r) =>
          r.x === barX &&
          r.y === barY &&
          r.w === expectedFillW &&
          r.h === 3 &&
          r.color === 0xbae6fd &&
          r.alpha === 1,
      );
      return hasTrack && hasFill;
    };

    const getArmorySlotRects = (sceneAccess: NextTargetSceneAccess): readonly SlotRect[] => [
      ...Array.from({ length: 6 }, (_, i) => sceneAccess.getArmoryTurretSlotRect(i)),
      ...Array.from({ length: 4 }, (_, i) => sceneAccess.getArmoryCardSlotRect(i)),
      ...Array.from({ length: 4 }, (_, i) => sceneAccess.getArmoryBonusSlotRect(i)),
    ];

    const isRectInsideSlot = (
      r: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
      slot: SlotRect,
    ): boolean =>
      r.x >= slot.x &&
      r.y >= slot.y &&
      r.x + r.w <= slot.x + slot.w &&
      r.y + r.h <= slot.y + slot.h;

    const hasAnyNextTargetCyanGraphics = (
      sceneAccess: NextTargetSceneAccess,
      gfx: SceneTestAccess['overlayGfx'],
    ): boolean => {
      const slotRects = getArmorySlotRects(sceneAccess);
      return gfx.fillRects.some(
        (r) =>
          (r.color === 0x38bdf8 ||
            r.color === 0xbae6fd ||
            r.color === 0x557085 ||
            r.color === 0x13202b ||
            r.color === 0x14222b) &&
          slotRects.some((slot) => isRectInsideSlot(r, slot)),
      );
    };

    try {
      // --- Case 1: Bonus target (Run-1 Tide-3 defeat: 16 Ash -> 壁垒补强 Lv.0/5, cost 20, 80%) ---
      win.location.search = '';
      const sharedStorage = createMemoryStorage();
      win.localStorage = sharedStorage;
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 0,
        totalAshEarned: 0,
        stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 0 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as NextTargetSceneAccess;

      try {
        // Explicit WCAG 1.4.11 dual-contrast invariants for unified Armory cyan progress palette
        expect(contrastRatioHex(0x557085, 1, 0x13202b)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0x557085, 1, 0x14222b)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0xbae6fd, 1, 0x557085)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0xbae6fd, 1, 0x13202b)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0xbae6fd, 1, 0x14222b)).toBeGreaterThanOrEqual(3.0);

        // Tide-3 defeat with 100 kills: (3-1)*4 + 4 = 12 tide + floor(100*0.04) = 4 kill -> exact 16 Ash
        s.sim.phase = 'defeat';
        s.consumeSimEvents([
          { type: 'run_end', tick: 360, outcome: 'defeat', finalTide: 3, kills: 100, score: 820 },
        ]);
        expect(scene.getMetaStore().getState().ash).toBe(16);
        s.openArmory(0);
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 4 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');
        expect(contrastRatioHex(cssHexToInt('#7dd3fc'), 1, 0x11151d)).toBeGreaterThanOrEqual(4.5);

        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        expect(hasCyanTargetFrame(s.overlayGfx, bonus0Rect, 0x14222b)).toBe(true);
        expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#e0f2fe');
        expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#7dd3fc');
        expect(contrastRatioHex(cssHexToInt('#e0f2fe'), 1, 0x14222b)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatioHex(cssHexToInt('#7dd3fc'), 1, 0x14222b)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatioHex(0x38bdf8, 1, 0x11151d)).toBeGreaterThanOrEqual(3.0);

        // Pip segment 0 (seg === 0) receives 80% proportional dual-contrast 0xbae6fd fill over 0x557085 track
        // (pipW = (214 - 16) / 5 = 39.6 -> fillW = 32)
        const pipY0 = bonus0Rect.y + bonus0Rect.h - 9;
        const pipW5 = (bonus0Rect.w - 20 - 4 * 4) / 5;
        const maxPartialPipW5 = Math.floor(pipW5) - 2;
        const expectedBonusFillW = Math.min(maxPartialPipW5, Math.max(2, Math.round(pipW5 * 0.8)));
        expect(expectedBonusFillW).toBe(32);
        const bonus0PartialPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(bonus0PartialPips).toHaveLength(1);
        expect(bonus0PartialPips[0]!.x).toBe(bonus0Rect.x + 10);
        expect(bonus0PartialPips[0]!.w).toBe(expectedBonusFillW);
        expect(
          s.overlayGfx.fillRects.filter(
            (r) =>
              r.y === pipY0 &&
              r.h === 3 &&
              r.color === 0x38bdf8 &&
              r.x >= bonus0Rect.x + 10 &&
              r.x < bonus0Rect.x + bonus0Rect.w - 10,
          ),
        ).toHaveLength(0);

        // Other 3 bonuses stay flat slate (0x64748b border, #94a3b8 text, zero cyan highlight)
        for (const idx of [1, 2, 3]) {
          const rect = s.getArmoryBonusSlotRect(idx);
          expect(hasCyanTargetFrame(s.overlayGfx, rect, 0x14222b)).toBe(false);
          expect(hasFlatSlateBorder(s.overlayGfx, rect)).toBe(true);
          expect(s.armoryBonusSlots[idx]!.titleText.style.color).toBe('#94a3b8');
          expect(s.armoryBonusSlots[idx]!.subText.style.color).toBe('#94a3b8');
        }

        // Zero earcut / strokeRect & 0 idle redraws across 60 steady frames
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.strokeRectCalls).toBe(0);
        const idleClearsBefore = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(2000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(idleClearsBefore);

        // --- Case 1b: Owned Lv.1 bonus target (hull_reinforce Lv.1/5, nextCost 85, 42 Ash -> seg 0 completed 0x7dd3fc + seg 1 partial 0xbae6fd) ---
        scene.getMetaStore().resetForTesting({
          ash: 42,
          totalAshEarned: 1500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: {
            hull_reinforce: 1,
            barrel_calibration: 5,
            cooling_manifold: 5,
            ash_salvage: 4,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 43 灰烬 · 轻点「试射当前炮」试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');
        const expectedLv2FillW = Math.min(maxPartialPipW5, Math.max(2, Math.round(pipW5 * (42 / 85))));
        const lv2CompletedPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0x7dd3fc &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(lv2CompletedPips).toHaveLength(1);
        expect(lv2CompletedPips[0]!.x).toBe(bonus0Rect.x + 10);
        const lv2PartialPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(lv2PartialPips).toHaveLength(1);
        expect(lv2PartialPips[0]!.x).toBeCloseTo(bonus0Rect.x + 10 + (pipW5 + 4), 4);
        expect(lv2PartialPips[0]!.w).toBe(expectedLv2FillW);

        // --- Case 1c: Owned non-target Lv.1 bonus (壁垒补强 Lv.1/5, nextCost 85) + separate Lv.0 target bonus (散热歧管 Lv.0/5, cost 20) at 16 Ash ---
        scene.getMetaStore().resetForTesting({
          ash: 16,
          totalAshEarned: 36,
          bonusLevels: {
            hull_reinforce: 1,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe('距「散热歧管」还差 4 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');

        // 壁垒补强 (slot 0, owned non-target) retains completed pip 0x7dd3fc and has ZERO 0xbae6fd partial fills
        expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#e2e8f0');
        expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#7dd3fc');
        const nonTargetCompletedPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0x7dd3fc &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(nonTargetCompletedPips).toHaveLength(1);
        const nonTargetPartialPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(nonTargetPartialPips).toHaveLength(0);

        // 散热歧管 (slot 2, Lv.0 target) receives 0xbae6fd partial pip at seg 0
        const bonus2Rect = s.getArmoryBonusSlotRect(2);
        const pipY2 = bonus2Rect.y + bonus2Rect.h - 9;
        expect(hasCyanTargetFrame(s.overlayGfx, bonus2Rect, 0x14222b)).toBe(true);
        expect(s.armoryBonusSlots[2]!.titleText.style.color).toBe('#e0f2fe');
        expect(s.armoryBonusSlots[2]!.subText.style.color).toBe('#7dd3fc');
        const targetBonus2PartialPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY2 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus2Rect.x + 10 &&
            r.x < bonus2Rect.x + bonus2Rect.w - 10,
        );
        expect(targetBonus2PartialPips).toHaveLength(1);
        expect(targetBonus2PartialPips[0]!.x).toBe(bonus2Rect.x + 10);
        expect(targetBonus2PartialPips[0]!.w).toBe(expectedBonusFillW);

        // --- Case 1d: Min 2px fill (ash = 1) & near-100% unaffordable cap (ratio < 1 leaves >= 2px unfilled) ---
        // 1d-1: ash = 1 on Lv.0 -> 1 bonus (cost 20, ratio = 0.05) -> exact 2px fill
        scene.getMetaStore().resetForTesting({
          ash: 1,
          totalAshEarned: 1,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        const minFillPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(minFillPips).toHaveLength(1);
        expect(minFillPips[0]!.w).toBe(2);

        // 1d-2: ash = 259 on Lv.4 -> 5 hull_reinforce (cost 260, ratio = 259/260 < 1) -> capped at <= floor(pipW5) - 2
        scene.getMetaStore().resetForTesting({
          ash: 259,
          totalAshEarned: 3500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: {
            hull_reinforce: 4,
            barrel_calibration: 5,
            cooling_manifold: 5,
            ash_salvage: 4,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 1 灰烬 · 轻点「试射当前炮」试射');
        const lv5CompletedPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0x7dd3fc &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(lv5CompletedPips).toHaveLength(4);
        const lv5NearFullPips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(lv5NearFullPips).toHaveLength(1);
        expect(lv5NearFullPips[0]!.x).toBeCloseTo(bonus0Rect.x + 10 + 4 * (pipW5 + 4), 4);
        expect(lv5NearFullPips[0]!.w).toBeLessThanOrEqual(maxPartialPipW5);
        expect(lv5NearFullPips[0]!.w).toBe(maxPartialPipW5);
        expect(pipW5 - lv5NearFullPips[0]!.w).toBeGreaterThanOrEqual(2);

        // 1d-3: Near-100% cap on turret/card inline progress bar (ash = 79/80 on ridgebreaker, 64/65 on card0, 259/260 on tidereel)
        const card0RectForCap = s.getArmoryCardSlotRect(0);
        const card0BarYForCap = card0RectForCap.y + card0RectForCap.h - 6;
        const card0BarWForCap = card0RectForCap.w - 20;
        scene.getMetaStore().resetForTesting({
          ash: 64,
          totalAshEarned: 2600,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        const expectedNearFullCard64W = Math.min(
          Math.floor(card0BarWForCap) - 2,
          Math.max(2, Math.round(card0BarWForCap * (64 / 65))),
        );
        expect(expectedNearFullCard64W).toBeLessThanOrEqual(Math.floor(card0BarWForCap) - 2);
        expect(card0BarWForCap - expectedNearFullCard64W).toBeGreaterThanOrEqual(2);
        expect(
          hasInlineProgressBar(s.overlayGfx, card0RectForCap, card0BarYForCap, expectedNearFullCard64W),
        ).toBe(true);

        const turret1RectForCap = s.getArmoryTurretSlotRect(1);
        const turret1BarYForCap = turret1RectForCap.y + turret1RectForCap.h - 7;
        const turret1BarWForCap = turret1RectForCap.w - 20;
        scene.getMetaStore().resetForTesting({
          ash: 79,
          totalAshEarned: 3100,
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        const expectedNearFullTurret79W = Math.min(
          Math.floor(turret1BarWForCap) - 2,
          Math.max(2, Math.round(turret1BarWForCap * (79 / 80))),
        );
        expect(expectedNearFullTurret79W).toBeLessThanOrEqual(Math.floor(turret1BarWForCap) - 2);
        expect(turret1BarWForCap - expectedNearFullTurret79W).toBeGreaterThanOrEqual(2);
        expect(
          hasInlineProgressBar(
            s.overlayGfx,
            turret1RectForCap,
            turret1BarYForCap,
            expectedNearFullTurret79W,
          ),
        ).toBe(true);

        // Strict clamping case on 214px inline bar: 259/260 -> round(213.18) = 213 must clamp to 212 (= floor(214) - 2)
        const turret5RectForCap = s.getArmoryTurretSlotRect(5);
        const turret5BarYForCap = turret5RectForCap.y + turret5RectForCap.h - 7;
        const turret5BarWForCap = turret5RectForCap.w - 20;
        scene.getMetaStore().resetForTesting({
          ash: 259,
          totalAshEarned: 4000,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob'],
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(
          hasInlineProgressBar(
            s.overlayGfx,
            turret5RectForCap,
            turret5BarYForCap,
            Math.floor(turret5BarWForCap) - 2,
          ),
        ).toBe(true);
        expect(turret5BarWForCap - (Math.floor(turret5BarWForCap) - 2)).toBeGreaterThanOrEqual(2);

        // --- Case 1e: Cross-tab saveMetaSave + syncFromStorage (0 -> 16 -> 19 Ash while Armory stays open) ---
        scene.getMetaStore().resetForTesting({
          ash: 0,
          totalAshEarned: 0,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        scene.update(6000, 16.67);
        expect(s.armoryOpen).toBe(true);
        expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');
        expect(hasAnyNextTargetCyanGraphics(s, s.overlayGfx)).toBe(false);
        const clearsAt0Ash = s.overlayGfx.clearCalls;

        // Cross-tab write 0 -> 16 Ash while Armory remains open (no reopen, live cache invalidation)
        saveMetaSave(sharedStorage, {
          ...scene.getMetaStore().getState(),
          ash: 16,
          totalAshEarned: 16,
        });
        expect(scene.getMetaStore().syncFromStorage()).toBe(true);
        scene.update(6016.67, 16.67);
        expect(s.armoryOpen).toBe(true);
        expect(s.overlayGfx.clearCalls).toBe(clearsAt0Ash + 1);
        expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 4 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');
        const synced16Pips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(synced16Pips).toHaveLength(1);
        expect(synced16Pips[0]!.w).toBe(32);
        scene.update(6033.34, 16.67);
        expect(s.overlayGfx.clearCalls).toBe(clearsAt0Ash + 1);

        // Cross-tab write 16 -> 19 Ash while Armory remains open -> bar grows (32 -> 37, capped >= 2px short of full)
        saveMetaSave(sharedStorage, {
          ...scene.getMetaStore().getState(),
          ash: 19,
          totalAshEarned: 19,
        });
        expect(scene.getMetaStore().syncFromStorage()).toBe(true);
        scene.update(6050, 16.67);
        expect(s.armoryOpen).toBe(true);
        expect(s.overlayGfx.clearCalls).toBe(clearsAt0Ash + 2);
        expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 1 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');
        const synced19Pips = s.overlayGfx.fillRects.filter(
          (r) =>
            r.y === pipY0 &&
            r.h === 3 &&
            r.color === 0xbae6fd &&
            r.x >= bonus0Rect.x + 10 &&
            r.x < bonus0Rect.x + bonus0Rect.w - 10,
        );
        expect(synced19Pips).toHaveLength(1);
        expect(synced19Pips[0]!.w).toBeGreaterThan(synced16Pips[0]!.w);
        expect(synced19Pips[0]!.w).toBe(maxPartialPipW5);
        expect(pipW5 - synced19Pips[0]!.w).toBeGreaterThanOrEqual(2);
        scene.update(6066.67, 16.67);
        expect(s.overlayGfx.clearCalls).toBe(clearsAt0Ash + 2);

        // --- Case 2: Card target (50 Ash, all bonuses maxed -> 冷膛首弹, cost 65, 50/65 ≈ 77%) ---
        scene.getMetaStore().resetForTesting({
          ash: 50,
          totalAshEarned: 2500,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toBe('距「冷膛首弹」还差 15 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');

        const card0Rect = s.getArmoryCardSlotRect(0);
        const card0BarY = card0Rect.y + card0Rect.h - 6; // sy + 54
        const expectedCardFillW = Math.round((card0Rect.w - 20) * (50 / 65));
        expect(card0BarY).toBe(card0Rect.y + 54);
        expect(card0BarY).toBeGreaterThan(s.armoryCardSlots[0]!.subText.y + 5.5); // clears 11px subText cleanly
        expect(hasCyanTargetFrame(s.overlayGfx, card0Rect, 0x13202b)).toBe(true);
        expect(hasInlineProgressBar(s.overlayGfx, card0Rect, card0BarY, expectedCardFillW)).toBe(true);
        expect(s.armoryCardSlots[0]!.titleText.style.color).toBe('#e0f2fe');
        expect(s.armoryCardSlots[0]!.subText.style.color).toBe('#7dd3fc');
        expect(contrastRatioHex(cssHexToInt('#e0f2fe'), 1, 0x13202b)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatioHex(cssHexToInt('#7dd3fc'), 1, 0x13202b)).toBeGreaterThanOrEqual(4.5);
        for (const idx of [1, 2, 3]) {
          const rect = s.getArmoryCardSlotRect(idx);
          expect(hasCyanTargetFrame(s.overlayGfx, rect, 0x13202b)).toBe(false);
          expect(hasFlatSlateBorder(s.overlayGfx, rect)).toBe(true);
          expect(s.armoryCardSlots[idx]!.titleText.style.color).toBe('#94a3b8');
          expect(s.armoryCardSlots[idx]!.subText.style.color).toBe('#94a3b8');
        }
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokeRectCalls).toBe(0);

        // --- Case 3: Turret target (65 Ash, all cards unlocked & all bonuses maxed -> 断脊 · 重轨炮, cost 80, 81.25%) ---
        scene.getMetaStore().resetForTesting({
          ash: 65,
          totalAshEarned: 3000,
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toBe('距「断脊」还差 15 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#7dd3fc');

        const turret1Rect = s.getArmoryTurretSlotRect(1);
        const turret1BarY = turret1Rect.y + turret1Rect.h - 7; // sy + 61
        const expectedTurretFillW = Math.round((turret1Rect.w - 20) * (65 / 80));
        expect(turret1BarY).toBe(turret1Rect.y + 61);
        expect(turret1BarY).toBeGreaterThan(s.armoryTurretSlots[1]!.subText.y + 6); // clears 12px subText cleanly
        expect(hasCyanTargetFrame(s.overlayGfx, turret1Rect, 0x13202b)).toBe(true);
        expect(hasInlineProgressBar(s.overlayGfx, turret1Rect, turret1BarY, expectedTurretFillW)).toBe(true);
        expect(s.armoryTurretSlots[1]!.titleText.style.color).toBe('#e0f2fe');
        expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#7dd3fc');
        for (const idx of [2, 3, 4, 5]) {
          const rect = s.getArmoryTurretSlotRect(idx);
          expect(hasCyanTargetFrame(s.overlayGfx, rect, 0x13202b)).toBe(false);
          expect(hasFlatSlateBorder(s.overlayGfx, rect)).toBe(true);
          expect(s.armoryTurretSlots[idx]!.titleText.style.color).toBe('#94a3b8');
          expect(s.armoryTurretSlots[idx]!.subText.style.color).toBe('#94a3b8');
        }
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokeRectCalls).toBe(0);

        // --- Case 4a: Suppressor ash === 0 -> ZERO cyan target highlight/bar inside slots, subheader stays #cbd5e1 ---
        scene.getMetaStore().resetForTesting({
          ash: 0,
          totalAshEarned: 0,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe('距「壁垒补强」还差 20 灰烬 · 轻点未解锁炮型试射');
        expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');
        // ARMORY_PREVIEW_BTN keeps its legitimate 0xbae6fd top sheen outside slot rects, while all 14 slots stay clean
        expect(s.overlayGfx.fillRects.some((r) => r.color === 0xbae6fd)).toBe(true);
        expect(hasAnyNextTargetCyanGraphics(s, s.overlayGfx)).toBe(false);
        expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#94a3b8');
        expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#94a3b8');

        // --- Case 4b: Suppressor affordableTotal > 0 (20 Ash) -> gold spotlight wins, ZERO cyan target progress ---
        scene.getMetaStore().resetForTesting({
          ash: 20,
          totalAshEarned: 20,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(s.armoryNoticeLabel.style.color).toBe('#fbbf24');
        expect(hasAnyNextTargetCyanGraphics(s, s.overlayGfx)).toBe(false);
        expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#fef3c7');
        expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#fbbf24');

        // --- Case 4c: Suppressor fully maxed save (nextCheapestUnlock === null, 50 Ash) -> ZERO cyan target progress ---
        scene.getMetaStore().resetForTesting({
          ash: 50,
          totalAshEarned: 5000,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');
        expect(hasAnyNextTargetCyanGraphics(s, s.overlayGfx)).toBe(false);

        // --- Case 4d: Suppressor midRunChanged with 16 Ash -> ZERO cyan target highlight/bar ---
        s.armoryOpen = false;
        scene.getMetaStore().resetForTesting({
          ash: 16,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.startNewRun(72);
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        s.openArmory(0);
        s.renderOverlays();
        expect(hasCyanTargetFrame(s.overlayGfx, s.getArmoryBonusSlotRect(0), 0x14222b)).toBe(true);

        const t1Rect = s.getArmoryTurretSlotRect(1);
        s.handleArmoryClick(t1Rect.x + t1Rect.w * 0.5, t1Rect.y + t1Rect.h * 0.5, true);
        expect(s.hasMidRunLoadoutChanged()).toBe(true);
        expect(scene.getMetaStore().getState().ash).toBe(16);
        s.armoryNotice = '';
        s.renderOverlays();
        expect(s.armoryNoticeLabel.style.color).toBe('#cbd5e1');
        expect(hasAnyNextTargetCyanGraphics(s, s.overlayGfx)).toBe(false);
        expect(s.armoryBonusSlots[0]!.titleText.style.color).toBe('#94a3b8');
        expect(s.armoryBonusSlots[0]!.subText.style.color).toBe('#94a3b8');
      } finally {
        s.events.emit('shutdown');
      }

      // --- Case 4e: Suppressor saveFailed (QuotaExceededError) with 16 Ash -> ZERO cyan target highlight/bar ---
      {
        const backing = createMemoryStorage();
        let failAllWrites = false;
        win.localStorage = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            if (failAllWrites) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        saveMetaSave(backing, {
          ...createDefaultMetaSaveData(),
          ash: 0,
          totalAshEarned: 0,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        failAllWrites = true;

        const failScene = new AshtideScene();
        failScene.create();
        const fs = failScene as unknown as NextTargetSceneAccess;
        try {
          failScene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 3, kills: 100 });
          expect(failScene.getMetaStore().getLastSaveResult().ok).toBe(false);
          expect(failScene.getMetaStore().getState().ash).toBe(16);
          fs.sim.phase = 'defeat';
          fs.openArmory(0);
          fs.renderOverlays();
          expect(fs.isMetaSaveFailed()).toBe(true);
          expect(fs.armoryNoticeLabel.style.color).toBe('#fca5a5');
          expect(hasAnyNextTargetCyanGraphics(fs, fs.overlayGfx)).toBe(false);
          expect(fs.armoryBonusSlots[0]!.titleText.style.color).toBe('#94a3b8');
        } finally {
          fs.events.emit('shutdown');
        }
      }

      // --- Case 4f: Suppressor devCardsReadOnly (?cards=all) with 16 Ash -> ZERO cyan target highlight/bar ---
      {
        win.location.search = '?cards=all';
        win.localStorage = createMemoryStorage();
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 16,
          totalAshEarned: 16,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const devScene = new AshtideScene();
        devScene.create();
        const ds = devScene as unknown as NextTargetSceneAccess;
        try {
          ds.openArmory(0);
          ds.renderOverlays();
          expect(ds.armoryNoticeLabel.style.color).toBe('#cbd5e1');
          expect(hasAnyNextTargetCyanGraphics(ds, ds.overlayGfx)).toBe(false);
          expect(ds.armoryBonusSlots[0]!.titleText.style.color).toBe('#94a3b8');
          expect(ds.armoryBonusSlots[0]!.subText.style.color).toBe('#94a3b8');
        } finally {
          ds.events.emit('shutdown');
        }
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.matchMedia = prevMatchMedia;
      win.innerWidth = prevInnerWidth;
      win.navigator = prevNavigator;
    }
  });

  it('73. [Wave-32B] Pure buildSettlementRunRecap & buildRunSettlementViewState recap contract (headline priority, prototype-safe Chinese names, 424px card packing, stress/back-compat)', () => {
    expect(SETTLEMENT_RECAP_LINE_MAX_WIDTH_PX).toBe(424);

    // 1. Priority 1: Defeat with surviving Boss (T20 Ashencrown) takes precedence over fatalCause
    const t20BossClose = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ridgebreaker',
      appliedCardIds: [
        'ballistics-trifurcate-prism',
        'chassis-kill-vent',
        'ballistics-trifurcate-prism',
      ],
      ownedTuningCounts: { 'tuning-bore-polish': 2, 'tuning-coolant-flush': 1 },
      survivingBoss: {
        kind: 'tidebringer-ashencrown',
        hp: 540,
        maxHp: 4500,
        shield: 120,
        maxShield: 400,
        formIndex: 3,
      },
      fatalCause: { enemyKind: 'cinder-dart', attackKind: 'breach' },
    });
    expect(t20BossClose.visible).toBe(true);
    expect(t20BossClose.headlineTone).toBe('boss_close');
    expect(t20BossClose.headlineText).toContain('惜败于 终烬执潮者');
    expect(t20BossClose.headlineText).toContain('剩 12% 血');
    expect(t20BossClose.headlineText).toContain('形态三');
    expect(t20BossClose.headlineText).toContain(' · 含盾');
    expect(estimateCjk12PxWidth(t20BossClose.headlineText)).toBeLessThanOrEqual(424);
    expect(t20BossClose.buildLineText).toBe('构筑（断脊）：三棱折裂×2 · 杀烬急冷 · 整备×3');
    expect(estimateCjk11PxWidth(t20BossClose.buildLineText)).toBeLessThanOrEqual(424);

    // 1b. HP% clamping: tiny living HP clamps to 1% (never 0%), over-max clamps to 100%, shield=0 omits 含盾, no formIndex omits formSuffix
    const tinyHpBoss = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashrain',
      survivingBoss: { kind: 'tidebringer-ironspine', hp: 0.2, maxHp: 560, shield: 0 },
    });
    expect(tinyHpBoss.headlineTone).toBe('boss_close');
    expect(tinyHpBoss.headlineText).toBe('惜败于 铁脊执潮者 · 剩 1% 血');

    const fullHpBoss = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashrain',
      survivingBoss: { kind: 'tidebringer-veilcaster', hp: 1200, maxHp: 950, shield: -5, formIndex: 1 },
    });
    expect(fullHpBoss.headlineTone).toBe('boss_close');
    expect(fullHpBoss.headlineText).toContain('惜败于 灰幕铸潮者 · 剩 100% 血');
    expect(fullHpBoss.headlineText).not.toContain('含盾');

    // 2. Priority 2: Defeat with fatalCause (self-burn + all 4 attackKind verbs + expansion/base/boss + prototype-safe fallback)
    const selfBurn = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'mawbore',
      appliedCardIds: ['chassis-overheat-blast'],
      fatalCause: { isSelfBurn: true },
    });
    expect(selfBurn.headlineTone).toBe('defeat_cause');
    expect(selfBurn.headlineText).toBe('败因：过热自灼耗尽防线');
    expect(selfBurn.buildLineText).toBe('构筑（裂口）：熔芯泄爆');

    const spitDefeat = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashrain',
      fatalCause: { enemyKind: 'scorch-hexer', attackKind: 'spit' },
    });
    expect(spitDefeat.headlineTone).toBe('defeat_cause');
    expect(spitDefeat.headlineText).toBe('败因：被 炙喉热蚀 远吐破防');
    expect(spitDefeat.buildLineText).toBe('出战：骤雨 · 尚无局内规则卡');

    const barrageDefeat = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashlance',
      fatalCause: { enemyKind: 'tidebringer-ashencrown', isBoss: true, attackKind: 'barrage' },
    });
    expect(barrageDefeat.headlineTone).toBe('defeat_cause');
    expect(barrageDefeat.headlineText).toBe('败因：被 终烬执潮者 齐射破防');

    const meleeDefeat = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'tidereel',
      fatalCause: { enemyKind: 'tidebringer-breachfang', isBoss: true, attackKind: 'melee' },
    });
    expect(meleeDefeat.headlineTone).toBe('defeat_cause');
    expect(meleeDefeat.headlineText).toBe('败因：被 蚀壁冲潮者 重击破防');

    const breachDefeat = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'cinderlob',
      ownedTuningCounts: { 'tuning-bore-polish': 4 },
      fatalCause: { enemyKind: 'cinder-dart', attackKind: 'breach' },
    });
    expect(breachDefeat.headlineTone).toBe('defeat_cause');
    expect(breachDefeat.headlineText).toBe('败因：被 掠灰疾足 突破防线');
    expect(breachDefeat.buildLineText).toBe('构筑（余烬）：野战整备 4 层');

    // Prototype keys never leak Object.prototype properties
    const protoSafe = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'toString',
      appliedCardIds: ['constructor', '__proto__', 'hasOwnProperty'],
      fatalCause: { enemyKind: 'toString' },
    });
    expect(protoSafe.headlineTone).toBe('defeat_cause');
    expect(protoSafe.headlineText).toBe('败因：被 灰者 突破防线');
    expect(protoSafe.buildLineText).toBe('尚无局内规则卡');

    // 3. Priority 3: Victory (ignores survivingBoss / fatalCause) & defeat without boss/fatalCause -> 'loadout'
    const victoryManyCards = buildSettlementRunRecap({
      outcome: 'victory',
      turretId: 'ashlance',
      appliedCardIds: [
        'ballistics-trifurcate-prism',
        'chassis-kill-vent',
        'survival-redline-adrenaline',
        'chassis-overheat-blast',
        'ballistics-ricochet-edge',
        'tide-blood-surge',
        'chassis-cold-bore-chamber',
        'chassis-charge-capacitor',
        'chassis-alternating-barrels',
        'ballistics-shrapnel-deathburst',
      ],
      ownedTuningCounts: { 'tuning-bore-polish': 3, 'tuning-coolant-flush': 2 },
      survivingBoss: { kind: 'tidebringer-ashencrown', hp: 100, maxHp: 4500 },
      fatalCause: { isSelfBurn: true },
    });
    expect(victoryManyCards.headlineTone).toBe('loadout');
    expect(victoryManyCards.headlineText).toBe('出战：贯灰 · 规则卡 10 张 · 整备 5 层');
    expect(victoryManyCards.buildLineText.startsWith('构筑：')).toBe(true);
    expect(victoryManyCards.buildLineText).toMatch(/ \+\d+$/);
    expect(victoryManyCards.buildLineText).not.toContain('整备×');
    expect(estimateCjk12PxWidth(victoryManyCards.headlineText)).toBeLessThanOrEqual(424);
    expect(estimateCjk11PxWidth(victoryManyCards.buildLineText)).toBeLessThanOrEqual(424);

    // Defeat with many cards + tunings still fits <= 424px and packs +remaining cleanly
    const defeatManyCards = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ridgebreaker',
      appliedCardIds: [
        'ballistics-trifurcate-prism',
        'chassis-kill-vent',
        'survival-redline-adrenaline',
        'chassis-overheat-blast',
        'ballistics-ricochet-edge',
        'tide-blood-surge',
        'chassis-cold-bore-chamber',
        'chassis-charge-capacitor',
      ],
      ownedTuningCounts: { 'tuning-bore-polish': 5 },
      survivingBoss: { kind: 'tidebringer-ashencrown', hp: 400, maxHp: 4500, formIndex: 3 },
    });
    expect(defeatManyCards.buildLineText.startsWith('构筑（断脊）：')).toBe(true);
    expect(defeatManyCards.buildLineText).toMatch(/ \+\d+/);
    expect(defeatManyCards.buildLineText).toContain(' · 整备×5');
    expect(estimateCjk11PxWidth(defeatManyCards.buildLineText)).toBeLessThanOrEqual(424);

    // Unknown turret on loadout falls back to '灰潮炮台'
    const fallbackTurretLoadout = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'nonexistent',
      appliedCardIds: [],
    });
    expect(fallbackTurretLoadout.headlineTone).toBe('loadout');
    expect(fallbackTurretLoadout.headlineText).toBe('出战：灰潮炮台 · 规则卡 0 张');
    expect(fallbackTurretLoadout.buildLineText).toBe('尚无局内规则卡');

    // 4. buildRunSettlementViewState integration & backwards compatibility
    const baseViewIn = {
      active: true,
      isStressMode: false,
      outcome: 'defeat' as const,
      tideReached: 10,
      kills: 200,
      scrap: 500,
      score: 12000,
      runDurationMs: 180000,
      settlement: null,
      elapsedMs: SETTLEMENT_ROLL_DURATION_MS,
    };
    expect(buildRunSettlementViewState(baseViewIn).recap).toBeNull();
    expect(
      buildRunSettlementViewState({
        ...baseViewIn,
        isStressMode: true,
        recapInput: { outcome: 'defeat', turretId: 'ashrain', fatalCause: { isSelfBurn: true } },
      }).recap,
    ).toBeNull();
    const withRecap = buildRunSettlementViewState({
      ...baseViewIn,
      recapInput: { outcome: 'defeat', turretId: 'ashrain', fatalCause: { isSelfBurn: true } },
    });
    expect(withRecap.recap).not.toBeNull();
    expect(withRecap.recap!.headlineTone).toBe('defeat_cause');
    expect(withRecap.recap!.headlineText).toBe('败因：过热自灼耗尽防线');
  });

  it('74. [Wave-32B] AshtideScene Settlement Run Recap end-to-end: surviving Boss, fatal enemy/self-burn, victory, stress suppression, Armory/restart reset, 0 idle redraws & live invalidation', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 100,
        totalAshEarned: 100,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess & {
        capturePreStepAsherSnapshots: () => void;
        lastFatalTurretHit: unknown;
      };

      try {
        // --- 1. Surviving Boss defeat (picks highest maxHp living Boss), locks existing Settlement card coords, 0 earcut, 0 idle redraws ---
        s.sim.tide = 20;
        s.sim.appliedUpgrades.push('ballistics-trifurcate-prism', 'chassis-kill-vent');
        s.sim.ownedTuningCounts['tuning-bore-polish'] = 2;
        s.sim.ashers.push(
          {
            id: 901,
            kind: 'tidebringer-ironspine',
            tidebringerId: 'tidebringer-ironspine',
            name: '铁脊执潮者',
            archetype: 'warden',
            x: 240,
            y: 420,
            vx: 0,
            vy: 0,
            radius: 38,
            hp: 400,
            maxHp: 560,
            shield: 0,
            maxShield: 100,
            armor: 0,
            hardness: 0.4,
            speed: 30,
            contactDamage: 20,
            reward: 65,
            isBoss: true,
            formIndex: 2,
            hitFlashMs: 0,
          },
          {
            id: 902,
            kind: 'tidebringer-ashencrown',
            tidebringerId: 'tidebringer-ashencrown',
            name: '终烬执潮者',
            archetype: 'warden',
            x: 270,
            y: 480,
            vx: 0,
            vy: 0,
            radius: 44,
            hp: 675,
            maxHp: 4500,
            shield: 90,
            maxShield: 360,
            armor: 0,
            hardness: 0.35,
            speed: 24,
            contactDamage: 15,
            reward: 220,
            isBoss: true,
            formIndex: 3,
            hitFlashMs: 0,
          },
        );
        s.sim.phase = 'defeat';
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        s.renderOverlays();

        const bossView = scene.getRunSettlementViewState()!;
        expect(bossView.recap).not.toBeNull();
        expect(bossView.recap!.headlineTone).toBe('boss_close');
        expect(bossView.recap!.headlineText).toContain('惜败于 终烬执潮者 · 剩 15% 血（形态三） · 含盾');
        expect(bossView.recap!.buildLineText).toBe('构筑（断脊）：三棱折裂 · 杀烬急冷 · 整备×2');

        // Managed labels rendered at exact positions & colors
        expect(s.settlementRecapHeadlineLabel.visible).toBe(true);
        expect(s.settlementRecapHeadlineLabel.y).toBe(748);
        expect(s.settlementRecapHeadlineLabel.fontSizePx).toBe(12);
        expect(s.settlementRecapHeadlineLabel.style.color).toBe('#fde68a');
        expect(s.settlementRecapHeadlineLabel.text).toBe(bossView.recap!.headlineText);
        expect(s.settlementRecapBuildLabel.visible).toBe(true);
        expect(s.settlementRecapBuildLabel.y).toBe(772);
        expect(s.settlementRecapBuildLabel.fontSizePx).toBe(11);
        expect(s.settlementRecapBuildLabel.style.color).toBe('#cbd5e1');
        expect(s.settlementRecapBuildLabel.text).toBe(bossView.recap!.buildLineText);

        // Locked main Settlement card coordinates completely untouched
        expect(s.settlementBreakdownLabel.y).toBe(SETTLEMENT_BREAKDOWN_Y);
        expect(s.overlayStats.y).toBe(456);
        expect(SETTLEMENT_MILESTONE_BAR.y).toBe(529);
        expect(SETTLEMENT_CTA_BTN.y).toBe(556);
        expect(SETTLEMENT_QUICK_RESTART_BTN.y).toBe(614);
        expect(s.overlayHint.y).toBe(688);

        // Recap panel drawn with pure fillRect (bg + border + 3px amber rail), 0 earcut
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === SETTLEMENT_RECAP_PANEL.x &&
              r.y === SETTLEMENT_RECAP_PANEL.y &&
              r.w === SETTLEMENT_RECAP_PANEL.w &&
              r.h === SETTLEMENT_RECAP_PANEL.h &&
              r.color === 0x141822,
          ),
        ).toBe(true);
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === SETTLEMENT_RECAP_PANEL.x &&
              r.y === SETTLEMENT_RECAP_PANEL.y &&
              r.w === 3 &&
              r.h === SETTLEMENT_RECAP_PANEL.h &&
              r.color === 0xf59e0b,
          ),
        ).toBe(true);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.strokePathCalls).toBe(0);
        expect(s.overlayGfx.arcCalls).toBe(0);
        expect(s.overlayGfx.fillCircleCalls).toBe(0);

        // Steady Settlement keeps strictly 0 idle redraws & 0 setText churn across 60 frames
        const steadyClears = s.overlayGfx.clearCalls;
        const steadyHeadlineSets = s.settlementRecapHeadlineLabel.setTextCalls;
        const steadyBuildSets = s.settlementRecapBuildLabel.setTextCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(1000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(steadyClears);
        expect(s.settlementRecapHeadlineLabel.setTextCalls).toBe(steadyHeadlineSets);
        expect(s.settlementRecapBuildLabel.setTextCalls).toBe(steadyBuildSets);

        // Live cache invalidation: mutating surviving boss HP updates recap on next renderOverlays()
        s.sim.ashers[1]!.hp = 225; // 5%
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(steadyClears + 1);
        expect(s.settlementRecapHeadlineLabel.text).toContain('剩 5% 血');

        // Opening Armory hides both recap labels cleanly via hideEndOverlayTexts()
        s.openArmory(0);
        s.renderOverlays();
        expect(s.settlementRecapHeadlineLabel.visible).toBe(false);
        expect(s.settlementRecapBuildLabel.visible).toBe(false);

        // --- 2. Fatal non-boss breach (routine cinder-dart removed from sim.ashers after pre-step snapshot) + Aegis non-overwrite ---
        s.startNewRun(101);
        expect(s.lastFatalTurretHit).toBeNull();
        s.sim.ashers.push({
          id: 501,
          kind: 'cinder-dart',
          name: '掠灰疾足',
          archetype: 'sprinter',
          x: 270,
          y: 780,
          vx: 0,
          vy: 120,
          radius: 12,
          hp: 17,
          maxHp: 17,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.08,
          speed: 124,
          contactDamage: 4,
          reward: 8,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        });
        s.capturePreStepAsherSnapshots();
        // Simulate cinder-dart breaching and being removed from sim.ashers
        s.sim.ashers.length = 0;
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 120,
            targetId: 501,
            damage: 4,
            remainingHp: 10,
            sourceX: 270,
            sourceY: 790,
            attackKind: 'breach',
          },
          // Aegis-blocked hit must NOT overwrite lastFatalTurretHit
          {
            type: 'turret_hit',
            tick: 121,
            targetId: 0,
            damage: 5,
            remainingHp: 10,
            sourceX: 270,
            sourceY: 790,
            isSelfBurn: true,
            blockedByAegis: true,
          },
          // 0-damage barrier-absorbed hit must NOT overwrite lastFatalTurretHit
          {
            type: 'turret_hit',
            tick: 122,
            targetId: 0,
            damage: 0,
            remainingHp: 10,
            sourceX: 270,
            sourceY: 790,
            isSelfBurn: true,
          },
        ]);
        s.sim.phase = 'defeat';
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        s.renderOverlays();
        expect(scene.getRunSettlementViewState()!.recap!.headlineTone).toBe('defeat_cause');
        expect(s.settlementRecapHeadlineLabel.text).toBe('败因：被 掠灰疾足 突破防线');
        expect(s.settlementRecapHeadlineLabel.style.color).toBe('#fecaca');
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === SETTLEMENT_RECAP_PANEL.x &&
              r.y === SETTLEMENT_RECAP_PANEL.y &&
              r.w === 3 &&
              r.color === 0xf87171,
          ),
        ).toBe(true);

        // --- 3. Self-burn defeat & Victory ('loadout') & startNewRun reset ---
        s.startNewRun(102);
        expect(s.lastFatalTurretHit).toBeNull();
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 200,
            targetId: 0,
            damage: 6,
            remainingHp: 0,
            sourceX: 270,
            sourceY: 820,
            isSelfBurn: true,
          },
        ]);
        s.sim.phase = 'defeat';
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        s.renderOverlays();
        expect(s.settlementRecapHeadlineLabel.text).toBe('败因：过热自灼耗尽防线');

        // Victory uses 'loadout' tone even if lastFatalTurretHit was recorded earlier in run
        s.sim.appliedUpgrades.push('chassis-overheat-blast');
        s.sim.phase = 'victory';
        s.renderOverlays();
        expect(scene.getRunSettlementViewState()!.recap!.headlineTone).toBe('loadout');
        expect(s.settlementRecapHeadlineLabel.style.color).toBe('#e2e8f0');
        expect(s.settlementRecapHeadlineLabel.text).toBe('出战：断脊 · 规则卡 1 张');
        expect(s.settlementRecapBuildLabel.text).toBe('构筑：熔芯泄爆');
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === SETTLEMENT_RECAP_PANEL.x &&
              r.y === SETTLEMENT_RECAP_PANEL.y &&
              r.w === 3 &&
              r.color === 0x64748b,
          ),
        ).toBe(true);

        // Starting a fresh run resets lastFatalTurretHit so an unattributed defeat falls back to 'loadout'
        s.startNewRun(103);
        expect(s.lastFatalTurretHit).toBeNull();
        s.sim.phase = 'defeat';
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        s.renderOverlays();
        expect(scene.getRunSettlementViewState()!.recap!.headlineTone).toBe('loadout');
      } finally {
        s.events.emit('shutdown');
      }

      // --- 4. Stress mode (?stress=100): recap is null, labels hidden, panel not drawn ---
      win.location.search = '?stress=100';
      const stressScene = new AshtideScene();
      stressScene.create();
      const ss = stressScene as unknown as SceneTestAccess;
      try {
        ss.sim.phase = 'defeat';
        ss.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        ss.renderOverlays();
        expect(stressScene.getRunSettlementViewState()!.recap).toBeNull();
        expect(ss.settlementRecapHeadlineLabel.visible).toBe(false);
        expect(ss.settlementRecapBuildLabel.visible).toBe(false);
        expect(
          ss.overlayGfx.fillRects.some(
            (r) =>
              r.x === SETTLEMENT_RECAP_PANEL.x &&
              r.y === SETTLEMENT_RECAP_PANEL.y &&
              r.w === SETTLEMENT_RECAP_PANEL.w &&
              r.h === SETTLEMENT_RECAP_PANEL.h,
          ),
        ).toBe(false);
      } finally {
        ss.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('75. [Wave-32C] End-screen Armory veil covers top HUD (y=0..906) while mid-run preserves y=66..906 with phase cache invalidation, and isNextTarget top-edge 0xbae6fd beacon distinguishes next target from owned hasLevels bonuses across all 3 card types & suppressors', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => { matches: boolean };
      innerWidth?: number;
      navigator?: { maxTouchPoints: number };
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevInnerWidth = win.innerWidth;
    const prevNavigator = win.navigator;

    type SlotRect = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
    type TextLike = {
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly visible: boolean;
      readonly depth: number;
      readonly fontSizePx: number;
      readonly style: { readonly color: string };
    };
    type GfxWithDepth = SceneTestAccess['overlayGfx'] & { readonly depth: number };
    type ClaritySceneAccess = Omit<SceneTestAccess, 'armoryCardSlots' | 'overlayGfx'> & {
      overlayGfx: GfxWithDepth;
      hudGfx: GfxWithDepth;
      tideLabel: TextLike;
      remainLabel: TextLike;
      statsLabel: TextLike;
      hpLabel: TextLike;
      armoryHeaderTitle: TextLike;
      armoryNotice: string;
      armoryTurretSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      armoryCardSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      armoryBonusSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      getArmoryCardSlotRect: (index: number) => SlotRect;
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      isMetaSaveFailed: () => boolean;
      hasMidRunLoadoutChanged: () => boolean;
    };

    const ALL_META_CARD_IDS = [
      'ballistics-trifurcate-prism',
      'chassis-kill-vent',
      'survival-redline-adrenaline',
      'chassis-overheat-blast',
      'ballistics-ricochet-edge',
      'tide-blood-surge',
      'chassis-cold-bore-chamber',
      'survival-recoil-bulwark',
      'ballistics-shrapnel-deathburst',
      'tide-glass-bounty',
    ];
    const ALL_MAXED_BONUSES = {
      hull_reinforce: 5,
      barrel_calibration: 5,
      cooling_manifold: 5,
      ash_salvage: 4,
    };

    const getArmoryVeilRects = (gfx: GfxWithDepth) =>
      gfx.fillRects.filter(
        (r) =>
          r.x === 0 &&
          r.w === 540 &&
          r.color === 0x07090d &&
          Math.abs(r.alpha - 0.88) < 1e-3,
      );

    const getBeaconStripsInRect = (gfx: GfxWithDepth, rect: SlotRect) =>
      gfx.fillRects.filter(
        (r) =>
          r.color === 0xbae6fd &&
          r.alpha === 1 &&
          r.x === rect.x + 2 &&
          r.y === rect.y + 1.5 &&
          r.w === rect.w - 4 &&
          r.h === 2,
      );

    const getAllSlotRects = (sa: ClaritySceneAccess): readonly SlotRect[] => [
      ...Array.from({ length: 6 }, (_, i) => sa.getArmoryTurretSlotRect(i)),
      ...Array.from({ length: 4 }, (_, i) => sa.getArmoryCardSlotRect(i)),
      ...Array.from({ length: 4 }, (_, i) => sa.getArmoryBonusSlotRect(i)),
    ];

    const getAnyTopBeaconInSlots = (sa: ClaritySceneAccess, gfx: GfxWithDepth) => {
      const slots = getAllSlotRects(sa);
      return gfx.fillRects.filter(
        (r) =>
          r.color === 0xbae6fd &&
          r.h === 2 &&
          slots.some(
            (slot) =>
              r.x >= slot.x &&
              r.y >= slot.y &&
              r.x + r.w <= slot.x + slot.w &&
              r.y + r.h <= slot.y + slot.h,
          ),
      );
    };

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 8,
        totalAshEarned: 28,
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as ClaritySceneAccess;

      try {
        // WCAG 1.4.11 >= 3.0:1 for 0xbae6fd top-edge beacon against all Armory card & panel backgrounds
        expect(contrastRatioHex(0xbae6fd, 1, 0x14222b)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0xbae6fd, 1, 0x13202b)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioHex(0xbae6fd, 1, 0x11151d)).toBeGreaterThanOrEqual(3.0);

        // Depth invariant: overlayGfx (60) sits cleanly above top HUD (hudGfx=40, top texts=45) and below Armory texts (65)
        expect(s.overlayGfx.depth).toBeGreaterThan(s.hudGfx.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.hpLabel.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.tideLabel.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.remainLabel.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.statsLabel.depth);
        expect(s.armoryHeaderTitle.depth).toBeGreaterThan(s.overlayGfx.depth);

        // --- Part 1: End-screen veil covers y=0..BOTTOM_BAR_TOP_Y (906), mid-run preserves y=66..906, live phase transition invalidates cache ---
        // 1a. Defeat -> Open Armory: veil starts at y=0 and spans full 906px to BOTTOM_BAR_TOP_Y
        s.sim.phase = 'defeat';
        s.openArmory(0);
        s.renderOverlays();
        const defeatVeils = getArmoryVeilRects(s.overlayGfx);
        expect(defeatVeils).toHaveLength(1);
        expect(defeatVeils[0]).toMatchObject({ x: 0, y: 0, w: 540, h: 906 });

        // 1b. Victory -> Armory: veil also starts at y=0..906
        s.sim.phase = 'victory';
        s.renderOverlays();
        const victoryVeils = getArmoryVeilRects(s.overlayGfx);
        expect(victoryVeils).toHaveLength(1);
        expect(victoryVeils[0]).toMatchObject({ x: 0, y: 0, w: 540, h: 906 });

        // 1c. Mid-run combat -> Open Armory: veil preserves top HUD band (y=66..906, h=840)
        s.armoryOpen = false;
        s.startNewRun(75);
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        s.openArmory(0);
        scene.update(1000, 16.67);
        const combatVeils = getArmoryVeilRects(s.overlayGfx);
        expect(combatVeils).toHaveLength(1);
        expect(combatVeils[0]).toMatchObject({ x: 0, y: 66, w: 540, h: 840 });

        // 1d. Intermission -> Armory: also preserves top HUD band (y=66..906)
        const clearsBeforeIntermission = s.overlayGfx.clearCalls;
        s.sim.phase = 'intermission';
        scene.update(1016.67, 16.67);
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeIntermission + 1);
        const intermissionVeils = getArmoryVeilRects(s.overlayGfx);
        expect(intermissionVeils).toHaveLength(1);
        expect(intermissionVeils[0]).toMatchObject({ x: 0, y: 66, w: 540, h: 840 });

        // 1e. Live cache invalidation: combat -> defeat with identical Ash (8) & metaRevision must redraw veil from y=66 to y=0
        s.sim.phase = 'combat';
        scene.update(1033.34, 16.67);
        expect(getArmoryVeilRects(s.overlayGfx)[0]).toMatchObject({ x: 0, y: 66, w: 540, h: 840 });
        const clearsAtCombatSteady = s.overlayGfx.clearCalls;
        scene.update(1050, 16.67);
        expect(s.overlayGfx.clearCalls).toBe(clearsAtCombatSteady);

        s.sim.phase = 'defeat';
        scene.update(1066.67, 16.67);
        expect(s.overlayGfx.clearCalls).toBe(clearsAtCombatSteady + 1);
        const transitionedDefeatVeils = getArmoryVeilRects(s.overlayGfx);
        expect(transitionedDefeatVeils).toHaveLength(1);
        expect(transitionedDefeatVeils[0]).toMatchObject({ x: 0, y: 0, w: 540, h: 906 });

        // 60 steady frames in defeat Armory: 0 idle redraws & 0 earcut
        const clearsBeforeIdle60 = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(2000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeIdle60);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.strokePathCalls).toBe(0);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
        expect(s.overlayGfx.strokeRectCalls).toBe(0);

        // --- Part 2: isNextTarget top-edge 0xbae6fd beacon vs owned hasLevels bonus disambiguation ---
        // 2a. Real 05-armory-first-unlock state: hull_reinforce Lv.1/5 (hasLevels=true, non-target) + cooling_manifold Lv.0/5 (isNextTarget=true) at 8 Ash
        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        const bonus2Rect = s.getArmoryBonusSlotRect(2);
        expect(s.armoryNoticeLabel.text).toBe('距「散热歧管」还差 12 灰烬 · 轻点未解锁炮型试射');

        // Owned non-target bonus (slot 0) keeps its locked 0x14222b + 0x38bdf8 frame/rail but draws ZERO top-edge beacon strips
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === bonus0Rect.x &&
              r.y === bonus0Rect.y &&
              r.w === bonus0Rect.w &&
              r.h === bonus0Rect.h &&
              r.color === 0x14222b,
          ),
        ).toBe(true);
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === bonus0Rect.x + 1.5 &&
              r.y === bonus0Rect.y + 1.5 &&
              r.w === 2 &&
              r.h === bonus0Rect.h - 3 &&
              r.color === 0x38bdf8,
          ),
        ).toBe(true);
        expect(getBeaconStripsInRect(s.overlayGfx, bonus0Rect)).toHaveLength(0);

        // Target bonus (slot 2) draws exactly 1 top-edge 0xbae6fd beacon strip clearing titleText by >= 5px
        const bonus2Beacons = getBeaconStripsInRect(s.overlayGfx, bonus2Rect);
        expect(bonus2Beacons).toHaveLength(1);
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);
        const bonus2TitleTop =
          s.armoryBonusSlots[2]!.titleText.y - s.armoryBonusSlots[2]!.titleText.fontSizePx * 0.6;
        expect(bonus2TitleTop - (bonus2Beacons[0]!.y + bonus2Beacons[0]!.h)).toBeGreaterThanOrEqual(5);

        // 2b. Owned target bonus (hull_reinforce Lv.1/5 IS isNextTarget at 42 Ash when others maxed) gets exact 1 beacon strip
        scene.getMetaStore().resetForTesting({
          ash: 42,
          totalAshEarned: 1500,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: {
            hull_reinforce: 1,
            barrel_calibration: 5,
            cooling_manifold: 5,
            ash_salvage: 4,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(getBeaconStripsInRect(s.overlayGfx, bonus0Rect)).toHaveLength(1);
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);

        // 2c. Rule Card target (50 Ash, all bonuses maxed -> 冷膛首弹 slot 0): exact 1 top beacon clearing titleText by >= 5px
        scene.getMetaStore().resetForTesting({
          ash: 50,
          totalAshEarned: 2500,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        const card0Rect = s.getArmoryCardSlotRect(0);
        const card0Beacons = getBeaconStripsInRect(s.overlayGfx, card0Rect);
        expect(card0Beacons).toHaveLength(1);
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);
        const card0TitleTop =
          s.armoryCardSlots[0]!.titleText.y - s.armoryCardSlots[0]!.titleText.fontSizePx * 0.6;
        expect(card0TitleTop - (card0Beacons[0]!.y + card0Beacons[0]!.h)).toBeGreaterThanOrEqual(5);

        // 2d. Turret target (65 Ash, all cards & bonuses maxed -> 断脊 slot 1): exact 1 top beacon clearing titleText by >= 5px
        scene.getMetaStore().resetForTesting({
          ash: 65,
          totalAshEarned: 3000,
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        const turret1Rect = s.getArmoryTurretSlotRect(1);
        const turret1Beacons = getBeaconStripsInRect(s.overlayGfx, turret1Rect);
        expect(turret1Beacons).toHaveLength(1);
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);
        const turret1TitleTop =
          s.armoryTurretSlots[1]!.titleText.y - s.armoryTurretSlots[1]!.titleText.fontSizePx * 0.6;
        expect(turret1TitleTop - (turret1Beacons[0]!.y + turret1Beacons[0]!.h)).toBeGreaterThanOrEqual(5);

        // --- Part 3: All suppressors strictly draw 0 top-edge beacon strips across all 14 slots ---
        // Suppressor 1: ash === 0
        scene.getMetaStore().resetForTesting({
          ash: 0,
          totalAshEarned: 0,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(0);

        // Suppressor 2: affordableTotal > 0 (20 Ash -> gold spotlight)
        scene.getMetaStore().resetForTesting({
          ash: 20,
          totalAshEarned: 20,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(0);

        // Suppressor 3: fully maxed save (nextCheapestUnlock === null, 50 Ash)
        scene.getMetaStore().resetForTesting({
          ash: 50,
          totalAshEarned: 5000,
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(0);

        // Suppressor 4: Turret Showcase open (试射开启, 16 Ash) -> 0 slot beacons;
        // also verifies end-screen Showcase covers top HUD (y=0..66) while mid-run Showcase leaves y=0..66 unobstructed
        scene.getMetaStore().resetForTesting({
          ash: 16,
          totalAshEarned: 16,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.sim.phase = 'defeat';
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(0);
        const endScreenShowcaseTopVeils = s.overlayGfx.fillRects.filter(
          (r) =>
            r.x === 0 &&
            r.y === 0 &&
            r.w === 540 &&
            r.h === 66 &&
            r.color === 0x07090d &&
            Math.abs(r.alpha - 0.88) < 1e-3,
        );
        expect(endScreenShowcaseTopVeils).toHaveLength(1);

        // Victory Showcase also covers top HUD (y=0..66)
        s.sim.phase = 'victory';
        s.renderOverlays();
        expect(
          s.overlayGfx.fillRects.filter(
            (r) =>
              r.x === 0 &&
              r.y === 0 &&
              r.w === 540 &&
              r.h === 66 &&
              r.color === 0x07090d &&
              Math.abs(r.alpha - 0.88) < 1e-3,
          ),
        ).toHaveLength(1);

        // Mid-run combat Showcase keeps top HUD unobstructed (zero y=0..66 veil)
        s.sim.phase = 'combat';
        s.renderOverlays();
        expect(
          s.overlayGfx.fillRects.filter(
            (r) => r.x === 0 && r.y === 0 && r.w === 540 && r.h === 66 && r.color === 0x07090d,
          ),
        ).toHaveLength(0);
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(0);

        s.sim.phase = 'defeat';
        s.closeTurretShowcase();
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);

        // Suppressor 5: midRunChanged (换装确认, 16 Ash) -> 0 slot beacons
        s.armoryOpen = false;
        scene.getMetaStore().resetForTesting({
          ash: 16,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.startNewRun(76);
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        s.openArmory(0);
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(1);
        s.handleArmoryClick(
          turret1Rect.x + turret1Rect.w * 0.5,
          turret1Rect.y + turret1Rect.h * 0.5,
          true,
        );
        expect(s.hasMidRunLoadoutChanged()).toBe(true);
        s.armoryNotice = '';
        s.renderOverlays();
        expect(getAnyTopBeaconInSlots(s, s.overlayGfx)).toHaveLength(0);
      } finally {
        s.events.emit('shutdown');
      }

      // Suppressor 6: saveFailed (QuotaExceededError, 16 Ash) -> 0 slot beacons
      {
        const backing = createMemoryStorage();
        let failWrites = false;
        win.localStorage = {
          getItem: (k) => backing.getItem(k),
          setItem: (k, v) => {
            if (failWrites) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            backing.setItem(k, v);
          },
          removeItem: (k) => backing.removeItem(k),
        };
        saveMetaSave(backing, {
          ...createDefaultMetaSaveData(),
          ash: 0,
          totalAshEarned: 0,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        failWrites = true;
        const failScene = new AshtideScene();
        failScene.create();
        const fs = failScene as unknown as ClaritySceneAccess;
        try {
          failScene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 3, kills: 100 });
          expect(fs.isMetaSaveFailed()).toBe(true);
          fs.sim.phase = 'defeat';
          fs.openArmory(0);
          fs.renderOverlays();
          expect(getAnyTopBeaconInSlots(fs, fs.overlayGfx)).toHaveLength(0);
        } finally {
          fs.events.emit('shutdown');
        }
      }

      // Suppressor 7: devCardsReadOnly (?cards=all, 16 Ash) -> 0 slot beacons
      {
        win.location.search = '?cards=all';
        win.localStorage = createMemoryStorage();
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 16,
          totalAshEarned: 16,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const devScene = new AshtideScene();
        devScene.create();
        const ds = devScene as unknown as ClaritySceneAccess;
        try {
          ds.sim.phase = 'defeat';
          ds.openArmory(0);
          ds.renderOverlays();
          expect(getAnyTopBeaconInSlots(ds, ds.overlayGfx)).toHaveLength(0);
        } finally {
          ds.events.emit('shutdown');
        }
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.matchMedia = prevMatchMedia;
      win.innerWidth = prevInnerWidth;
      win.navigator = prevNavigator;
    }
  });

  it('76. [Wave-32D] Settlement, Armory, and Showcase dim non-interactive bottom combat controls (x=0..AUDIO_PILL.x-8, y=906..960) without overlapping upper veils or 3 a11y pills, preserve Climax Act 3 fadeAlpha & Upgrade, clear cleanly in combat, and keep Wave-31E a11y pills interactive across touch/desktop hot-switch', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => { matches: boolean };
      innerWidth?: number;
      navigator?: { maxTouchPoints: number };
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevInnerWidth = win.innerWidth;
    const prevNavigator = win.navigator;

    const BOTTOM_BAR_TOP_Y = 906;
    const WORLD_HEIGHT = 960;
    const BOTTOM_BAR_H = WORLD_HEIGHT - BOTTOM_BAR_TOP_Y;
    const EXPECTED_VEIL_W = TOUCH_AUDIO_PILL_LEFT_X - 8;
    const AUDIO_PILL = { x: TOUCH_AUDIO_PILL_LEFT_X, y: 917, w: 42, h: 32 } as const;
    const SHAKE_PILL = { x: 439, y: 917, w: 42, h: 32 } as const;
    const FLASH_PILL = { x: 488, y: 917, w: 42, h: 32 } as const;
    const A11Y_PILLS = [AUDIO_PILL, SHAKE_PILL, FLASH_PILL] as const;

    type RectLike = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    type GfxWithDepth = SceneTestAccess['overlayGfx'] & { readonly depth: number };
    type TextWithDepth = {
      readonly text: string;
      readonly visible: boolean;
      readonly depth: number;
    };
    type BottomVeilSceneAccess = Omit<SceneTestAccess, 'overlayGfx' | 'hudGfx'> & {
      overlayGfx: GfxWithDepth;
      hudGfx: GfxWithDepth;
      a11yPillsGfx: GfxWithDepth;
      heatStatusLabel: TextWithDepth;
      redlineBadgeLabel: TextWithDepth;
      heatTrendLabel: TextWithDepth;
      throttleTierLabel: TextWithDepth;
      audioKeyLabel: TextWithDepth;
      shakeKeyLabel: TextWithDepth;
      flashKeyLabel: TextWithDepth;
      touchTracker: TouchInputTracker;
      audioMuted: boolean;
      accessibility: {
        readonly shakeEnabled: boolean;
        readonly shakeIntensity: number;
        readonly flashEnabled: boolean;
        readonly flashIntensity: number;
      };
      climaxVictoryTriggeredThisRun: boolean;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
    };

    const rectsOverlap = (a: RectLike, b: RectLike): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    const assertZeroEarcut = (gfx: GfxWithDepth, label: string): void => {
      expect(gfx.fillPathCalls, `${label}: zero fillPath`).toBe(0);
      expect(gfx.strokePathCalls, `${label}: zero strokePath`).toBe(0);
      expect(gfx.fillRoundedRectCalls, `${label}: zero fillRoundedRect`).toBe(0);
      expect(gfx.strokeRoundedRectCalls, `${label}: zero strokeRoundedRect`).toBe(0);
      expect(gfx.strokeRectCalls, `${label}: zero strokeRect`).toBe(0);
    };

    const assertSingleBottomCombatVeil = (
      gfx: GfxWithDepth,
      expectedAlpha: number,
      label: string,
    ): void => {
      assertZeroEarcut(gfx, label);
      const bottomRects = gfx.fillRects.filter((r) => r.y + r.h > BOTTOM_BAR_TOP_Y);
      expect(bottomRects, `${label}: exact single bottom combat veil without upper overlap`).toHaveLength(1);
      const veil = bottomRects[0]!;
      expect(veil.x, `${label}: veil.x`).toBe(0);
      expect(veil.y, `${label}: veil.y`).toBe(BOTTOM_BAR_TOP_Y);
      expect(veil.w, `${label}: veil.w`).toBe(EXPECTED_VEIL_W);
      expect(veil.h, `${label}: veil.h`).toBe(BOTTOM_BAR_H);
      expect(veil.color, `${label}: veil.color`).toBe(0x07090d);
      expect(veil.alpha, `${label}: veil.alpha`).toBeCloseTo(expectedAlpha, 5);

      // Zero double-alpha overlap from any upper rect extending into y=906..960
      for (const upper of gfx.fillRects) {
        if (upper === veil) {
          continue;
        }
        expect(
          upper.y + upper.h,
          `${label}: upper fillRect (${upper.x},${upper.y},${upper.w}x${upper.h}) must not overlap y>=906`,
        ).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y);
      }

      // Covers throttle [+] right edge and keeps >= 8px clearance from AUDIO_PILL (0px overlap with all 3 a11y pills)
      const throttleRightX =
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.w;
      expect(veil.x + veil.w, `${label}: covers throttle [+] right edge`).toBeGreaterThan(throttleRightX);
      expect(
        AUDIO_PILL.x - (veil.x + veil.w),
        `${label}: >= 8px gap before AUDIO_PILL.x`,
      ).toBeGreaterThanOrEqual(8);
      expect(
        veil.x + veil.w,
        `${label}: clears AUDIO_PILL touch slop`,
      ).toBeLessThan(AUDIO_PILL.x - TOUCH_PILL_SLOP_X);
      for (const pill of A11Y_PILLS) {
        expect(rectsOverlap(veil, pill), `${label}: 0px overlap with pill x=${pill.x}`).toBe(false);
      }
    };

    let nowClockMs = 1000;
    const perfNowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowClockMs);

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 35,
        totalAshEarned: 120,
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as BottomVeilSceneAccess;

      const emitTouchTap = (pointerId: number, x: number, y: number): void => {
        nowClockMs += 20;
        s.input.emit('pointerdown', {
          id: pointerId,
          x,
          y,
          button: 0,
          isDown: true,
          wasTouch: true,
          leftButtonDown: () => true,
          rightButtonDown: () => false,
        });
        nowClockMs += 20;
        s.input.emit('pointerup', {
          id: pointerId,
          x,
          y,
          button: 0,
          isDown: false,
          wasTouch: true,
          leftButtonDown: () => false,
          rightButtonDown: () => false,
        });
      };

      const emitMouseClick = (x: number, y: number): void => {
        nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
        s.input.emit('pointermove', {
          id: 0,
          x,
          y,
          isDown: false,
          wasTouch: false,
          leftButtonDown: () => false,
          rightButtonDown: () => false,
        });
        nowClockMs += 16;
        s.input.emit('pointerdown', {
          id: 0,
          x,
          y,
          button: 0,
          isDown: true,
          wasTouch: false,
          leftButtonDown: () => true,
          rightButtonDown: () => false,
        });
        nowClockMs += 16;
        s.input.emit('pointerup', {
          id: 0,
          x,
          y,
          button: 0,
          isDown: false,
          wasTouch: false,
          leftButtonDown: () => false,
          rightButtonDown: () => false,
        });
      };

      try {
        // --- Part 1: Geometry & Depth Hierarchy ---
        expect(
          DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.w,
        ).toBeLessThan(EXPECTED_VEIL_W);
        expect(TOUCH_AUDIO_PILL_LEFT_X - EXPECTED_VEIL_W).toBeGreaterThanOrEqual(8);
        expect(EXPECTED_VEIL_W).toBeLessThan(TOUCH_AUDIO_PILL_LEFT_X - TOUCH_PILL_SLOP_X);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.hudGfx.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.a11yPillsGfx.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.heatStatusLabel.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.redlineBadgeLabel.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.heatTrendLabel.depth);
        expect(s.overlayGfx.depth).toBeGreaterThan(s.throttleTierLabel.depth);

        // --- Part 2: Settlement Overlay (defeat, non-climax victory, and Climax Act 3 fadeAlpha=0/0.5/1) ---
        // 2a. Defeat settlement
        s.sim.phase = 'defeat';
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        s.endCooldownMs = 0;
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'settlement-defeat');
        const defeatMainVeil = s.overlayGfx.fillRects.find(
          (r) => r.x === 0 && r.y === 0 && r.w === 540 && r.h === BOTTOM_BAR_TOP_Y && r.color === 0x07090d,
        );
        expect(defeatMainVeil).toBeDefined();
        expect(defeatMainVeil!.alpha).toBeCloseTo(0.78, 5);
        const clearsBeforeDefeatIdle = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(2000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeDefeatIdle);

        // 2b. Non-climax Victory settlement
        s.sim.phase = 'victory';
        s.sim.tide = 5;
        s.climaxVictoryTriggeredThisRun = false;
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'settlement-victory');
        const victoryMainVeil = s.overlayGfx.fillRects.find(
          (r) => r.x === 0 && r.y === 0 && r.w === 540 && r.h === BOTTOM_BAR_TOP_Y && r.color === 0x07090d,
        );
        expect(victoryMainVeil).toBeDefined();
        expect(victoryMainVeil!.alpha).toBeCloseTo(0.78, 5);

        // 2c. Climax Act 3 fadeAlpha = 0 / 0.5 / 1
        s.startNewRun(3204);
        s.sim.tide = 20;
        s.sim.phase = 'victory';
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: 9000,
            targetId: 4001,
            kind: 'tidebringer-ashencrown',
            x: 270,
            y: 340,
            radius: 44,
            angle: -Math.PI * 0.5,
            overkillDamage: 20,
            isCrit: true,
            isBoss: true,
            isSplit: false,
            reward: 220,
          },
          { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 350, score: 19000 },
        ]);
        expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

        // Exact Act 2 -> Act 3 boundary: fadeAlpha === 0 -> 0 bottom-bar veil rects
        advanceMs(scene, 3500, 50);
        expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
        expect(s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha).toBeCloseTo(0, 6);
        expect(
          s.overlayGfx.fillRects.filter((r) => r.y + r.h > BOTTOM_BAR_TOP_Y),
          'climax Act 3 fadeAlpha=0 draws zero bottom combat veil',
        ).toHaveLength(0);

        // Halfway through 220ms Act 3 fade-in (+110ms): fadeAlpha === 0.5 -> alpha === 0.84 * 0.5
        advanceMs(scene, 110, 22);
        const midAlpha = s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha;
        expect(midAlpha).toBeCloseTo(0.5, 4);
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84 * midAlpha, 'climax-act3-fade-0.5');

        // Completed Act 3 fade-in (+110ms): fadeAlpha === 1 -> alpha === 0.84
        advanceMs(scene, 110, 22);
        const fullAlpha = s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha;
        expect(fullAlpha).toBeCloseTo(1, 5);
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'climax-act3-fade-1.0');

        // --- Part 3: Armory Overlay (end-screen defeat/victory & mid-run combat) ---
        s.sim.phase = 'defeat';
        s.openArmory(0);
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'armory-defeat');
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === 0 &&
              r.y === 0 &&
              r.w === 540 &&
              r.h === BOTTOM_BAR_TOP_Y &&
              r.color === 0x07090d &&
              Math.abs(r.alpha - 0.88) < 1e-3,
          ),
        ).toBe(true);
        const clearsBeforeArmoryIdle = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(12000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeArmoryIdle);

        s.sim.phase = 'victory';
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'armory-victory');

        s.armoryOpen = false;
        s.startNewRun(3205);
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        s.openArmory(0);
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'armory-midrun-combat');
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === 0 &&
              r.y === 66 &&
              r.w === 540 &&
              r.h === BOTTOM_BAR_TOP_Y - 66 &&
              r.color === 0x07090d &&
              Math.abs(r.alpha - 0.88) < 1e-3,
          ),
        ).toBe(true);
        const clearsBeforeMidRunArmoryIdle = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(14000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeMidRunArmoryIdle);

        // --- Part 4: Turret Showcase Overlay (end-screen defeat/victory & mid-run combat) ---
        s.sim.phase = 'defeat';
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'showcase-defeat');
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === SHOWCASE_VEIL_RECT.x &&
              r.y === SHOWCASE_VEIL_RECT.y &&
              r.w === SHOWCASE_VEIL_RECT.w &&
              r.h === SHOWCASE_VEIL_RECT.h,
          ),
        ).toBe(true);
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === 0 &&
              r.y === 0 &&
              r.w === 540 &&
              r.h === 66 &&
              r.color === 0x07090d &&
              Math.abs(r.alpha - 0.88) < 1e-3,
          ),
        ).toBe(true);

        s.sim.phase = 'victory';
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'showcase-victory');

        s.sim.phase = 'combat';
        s.renderOverlays();
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'showcase-midrun-combat');
        expect(
          s.overlayGfx.fillRects.filter(
            (r) => r.x === 0 && r.y === 0 && r.w === 540 && r.h === 66 && r.color === 0x07090d,
          ),
        ).toHaveLength(0);

        // --- Part 5: Wave-31E Touch & Desktop A11y Pill Interactivity + Hot-Switch under All 3 Modals ---
        // 5a. Showcase open (Touch mode): tap AUDIO_PILL toggles audioMuted, hides M/V/B keycaps, keeps bottom veil
        expect(s.touchTracker.isTouchModeActive()).toBe(true);
        const audioBeforeShowcaseTap = s.audioMuted;
        emitTouchTap(11, AUDIO_PILL.x + AUDIO_PILL.w * 0.5, AUDIO_PILL.y + AUDIO_PILL.h * 0.5);
        expect(s.audioMuted).toBe(!audioBeforeShowcaseTap);
        scene.update(16000, 16.67);
        expect(s.audioKeyLabel.visible).toBe(false);
        expect(s.shakeKeyLabel.visible).toBe(false);
        expect(s.flashKeyLabel.visible).toBe(false);
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'showcase-after-touch-a11y-tap');

        // 5b. Close Showcase -> Armory open: hot-switch to Desktop mouse click on SHAKE_PILL restores M/V/B keycaps & toggles shake
        s.closeTurretShowcase();
        s.sim.phase = 'defeat';
        s.renderOverlays();
        const shakeBeforeDesktopClick = s.accessibility.shakeIntensity;
        emitMouseClick(SHAKE_PILL.x + SHAKE_PILL.w * 0.5, SHAKE_PILL.y + SHAKE_PILL.h * 0.5);
        expect(s.touchTracker.isTouchModeActive()).toBe(false);
        expect(s.accessibility.shakeIntensity).not.toBe(shakeBeforeDesktopClick);
        scene.update(16100, 16.67);
        expect(s.audioKeyLabel.visible).toBe(true);
        expect(s.shakeKeyLabel.visible).toBe(true);
        expect(s.flashKeyLabel.visible).toBe(true);
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'armory-after-desktop-a11y-click');

        // 5c. Close Armory -> Settlement open: hot-switch back to Touch tap on FLASH_PILL hides M/V/B & toggles flash
        s.armoryOpen = false;
        s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
        s.endCooldownMs = 0;
        s.renderOverlays();
        const flashBeforeTouchTap = s.accessibility.flashIntensity;
        emitTouchTap(12, FLASH_PILL.x + FLASH_PILL.w * 0.5, FLASH_PILL.y + FLASH_PILL.h * 0.5);
        expect(s.touchTracker.isTouchModeActive()).toBe(true);
        expect(s.accessibility.flashIntensity).not.toBe(flashBeforeTouchTap);
        scene.update(16200, 16.67);
        expect(s.audioKeyLabel.visible).toBe(false);
        expect(s.shakeKeyLabel.visible).toBe(false);
        expect(s.flashKeyLabel.visible).toBe(false);
        assertSingleBottomCombatVeil(s.overlayGfx, 0.84, 'settlement-after-touch-a11y-tap');

        // --- Part 6: Upgrade Overlay Untouched & Combat Clean Clear (0 Residual, 60-Frame 0 Redraw) ---
        s.startNewRun(3206);
        s.sim.phase = 'upgrade';
        s.sim.upgradeChoices = rollUpgradeChoices(s.sim, 3);
        s.renderOverlays();
        expect(
          s.overlayGfx.fillRects.filter((r) => r.y + r.h > BOTTOM_BAR_TOP_Y),
          'renderUpgradeOverlay must remain untouched with zero bottom combat veil',
        ).toHaveLength(0);

        // Return to active combat with all modals closed -> overlayGfx clears cleanly (0 residual) & 60 steady frames = 0 redraws
        s.sim.phase = 'combat';
        s.armoryOpen = false;
        s.renderOverlays();
        expect(s.overlayGfx.fillRects, 'combat clears overlayGfx completely with zero residual veil').toHaveLength(0);
        const clearsBeforeCombatSteady = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(18000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeCombatSteady);
        expect(s.overlayGfx.fillRects).toHaveLength(0);
      } finally {
        s.events.emit('shutdown');
      }
    } finally {
      perfNowSpy.mockRestore();
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.matchMedia = prevMatchMedia;
      win.innerWidth = prevInnerWidth;
      win.navigator = prevNavigator;
    }
  });

  it('77. [Wave-31K] Cross-tab syncFromStorage() while Armory is open clears stale "灰烬不足" armoryNotice, resets paused backdrop cache to refresh bottom-bar heatStatusLabel turret name with 0 steady-state redraws, and preserves local unaffordable click feedback', () => {
    type Wave31KArmoryAccess = SceneTestAccess & {
      armoryNotice: string;
      armoryLockedPulseMs: number;
      lastPausedBackdropMode: number;
      worldGfx: { clearCalls: number };
      getArmoryBonusSlotRect: (i: number) => { x: number; y: number; w: number; h: number };
      getArmoryCardSlotRect: (i: number) => { x: number; y: number; w: number; h: number };
    };

    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      saveMetaSave(win.localStorage, {
        ...createDefaultMetaSaveData(),
        ash: 0,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave31KArmoryAccess;

      try {
        // 1. Mid-run combat: open Armory and warm up paused backdrop + overlay caches
        s.sim.phase = 'combat';
        s.sim.tide = 2;
        s.openArmory(0);
        scene.update(1000, 16.67);
        expect(s.armoryOpen).toBe(true);
        expect(s.lastPausedBackdropMode).toBe(1);
        expect(s.heatStatusLabel.text).toContain('骤雨');

        // 2. Click unaffordable bonus slot 0 (壁垒补强, 20 Ash) -> produces "灰烬不足..." warning notice
        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        scene.update(1016.67, 16.67);
        expect(s.armoryNotice.startsWith('灰烬不足')).toBe(true);
        expect(s.armoryNoticeLabel.text.startsWith('灰烬不足')).toBe(true);
        expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');

        // 3a. Cross-tab writes high Ash (300, keeping ashrain equipped so midRunChanged === false) -> syncFromStorage()
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 300,
          totalAshEarned: 300,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        expect(scene.getMetaStore().syncFromStorage()).toBe(true);

        // Immediately after store.subscribe fires: stale "灰烬不足" notice & locked pulse cleared, paused backdrop cache invalidated
        expect(s.armoryNotice).toBe('');
        expect(s.armoryLockedPulseMs).toBe(0);
        expect(s.lastPausedBackdropMode).toBe(0);

        // Single update frame switches Armory top notice to live gold unlockable guidance (no stale "灰烬不足")
        scene.update(1033.34, 16.67);
        expect(s.armoryNoticeLabel.text.startsWith('灰烬不足')).toBe(false);
        expect(s.armoryNoticeLabel.text).toContain('可解锁');
        expect(s.armoryNoticeLabel.style.color).toBe('#fbbf24');
        expect(s.lastPausedBackdropMode).toBe(1);

        // 3b. Cross-tab unlocks & equips ridgebreaker ('断脊') while paused in Armory -> refreshes paused backdrop & bottom-bar heatStatusLabel
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 300,
          totalAshEarned: 300,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        expect(scene.getMetaStore().syncFromStorage()).toBe(true);
        expect(s.lastPausedBackdropMode).toBe(0);

        scene.update(1050, 16.67);
        expect(s.armoryNoticeLabel.text.startsWith('灰烬不足')).toBe(false);
        expect(s.heatStatusLabel.text).toContain('断脊');
        expect(s.lastPausedBackdropMode).toBe(1);

        // 4. Subsequent 60 steady frames in paused Armory perform 0 world/HUD/overlay redraws
        const steadyWorldClears = s.worldGfx.clearCalls;
        const steadyHudClears = s.hudGfx.clearCalls;
        const steadyOverlayClears = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(2000 + f * 16.67, 16.67);
        }
        expect(s.worldGfx.clearCalls).toBe(steadyWorldClears);
        expect(s.hudGfx.clearCalls).toBe(steadyHudClears);
        expect(s.overlayGfx.clearCalls).toBe(steadyOverlayClears);

        // 5. Regression guard: local click on an unaffordable item (both clean & with concurrent non-sufficient storage drift)
        //    still assigns & renders fresh "灰烬不足..." after purchase*() returns without being wiped by subscribe!
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 0,
          totalAshEarned: 300,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        expect(scene.getMetaStore().syncFromStorage()).toBe(true);
        scene.update(3200, 16.67);
        expect(s.armoryNotice).toBe('');

        // Local click on unaffordable bonus slot 0 (0 < 20 Ash)
        s.handleArmoryClick(
          bonus0Rect.x + bonus0Rect.w * 0.5,
          bonus0Rect.y + bonus0Rect.h * 0.5,
          true,
        );
        scene.update(3216.67, 16.67);
        expect(s.armoryNotice.startsWith('灰烬不足')).toBe(true);
        expect(s.armoryNoticeLabel.text.startsWith('灰烬不足')).toBe(true);
        expect(s.armoryNoticeLabel.style.color).toBe('#fca5a5');

        // Local click on unaffordable card slot 0 while storage simultaneously has a minor non-sufficient Ash bump (0 -> 5 < 55)
        // causing purchaseCard -> syncExternalStorage -> subscribe BEFORE returning insufficient_ash: fresh notice must survive!
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 5,
          totalAshEarned: 305,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ridgebreaker',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const card0Rect = s.getArmoryCardSlotRect(0);
        s.handleArmoryClick(
          card0Rect.x + card0Rect.w * 0.5,
          card0Rect.y + card0Rect.h * 0.5,
          true,
        );
        scene.update(3233.34, 16.67);
        expect(s.armoryNotice.startsWith('灰烬不足')).toBe(true);
        expect(s.armoryNoticeLabel.text.startsWith('灰烬不足')).toBe(true);
      } finally {
        s.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('78. [Wave-32E] Armory locked-turret live-preview ▶ badge renders on unaffordable locked turrets (Run-1 8 Ash -> slots 1..5, clears title/sub/edges/isNextTarget beacon+bar), skips equipped/unlocked/affordable/suppressors, opens Showcase on click, and keeps 60 idle frames at 0 redraws & 0 earcut', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => { matches: boolean };
      innerWidth?: number;
      navigator?: { maxTouchPoints: number };
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevInnerWidth = win.innerWidth;
    const prevNavigator = win.navigator;

    type SlotRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    type TextLike = {
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly visible: boolean;
      readonly fontSizePx: number;
      readonly style: { readonly color: string };
    };
    type BadgeSceneAccess = Omit<SceneTestAccess, 'armoryTurretSlots' | 'turretShowcase'> & {
      armoryTurretSlots: Array<{ titleText: TextLike; subText: TextLike }>;
      armoryPreviewBtnLabel: TextLike;
      turretShowcase: {
        isOpen: () => boolean;
        getRenderState: () => {
          readonly turretDef: { readonly id: string } | null;
          readonly mode: 'unlock' | 'preview';
        };
      };
      getArmoryTurretSlotRect: (index: number) => SlotRect;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
    };

    const BADGE_SIZE = 24;
    const ALL_META_CARD_IDS = [
      'ballistics-trifurcate-prism',
      'chassis-kill-vent',
      'survival-redline-adrenaline',
      'chassis-overheat-blast',
      'ballistics-ricochet-edge',
      'tide-blood-surge',
      'chassis-cold-bore-chamber',
      'survival-recoil-bulwark',
      'ballistics-shrapnel-deathburst',
      'tide-glass-bounty',
    ];
    const ALL_MAXED_BONUSES = {
      hull_reinforce: 5,
      barrel_calibration: 5,
      cooling_manifold: 5,
      ash_salvage: 4,
    };

    const rectContains = (outer: SlotRect, inner: SlotRect): boolean =>
      inner.x >= outer.x &&
      inner.y >= outer.y &&
      inner.x + inner.w <= outer.x + outer.w &&
      inner.y + inner.h <= outer.y + outer.h;

    const rectsOverlap = (a: SlotRect, b: SlotRect): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    const getPreviewBadgeInSlot = (gfx: SceneTestAccess['overlayGfx'], rect: SlotRect) => {
      const bx = rect.x + rect.w - 32;
      const by = rect.y + 20;
      const cx = bx + BADGE_SIZE * 0.5;
      const cy = by + BADGE_SIZE * 0.5;
      const bgBoxes = gfx.fillRects.filter(
        (r) =>
          r.x === bx &&
          r.y === by &&
          r.w === BADGE_SIZE &&
          r.h === BADGE_SIZE &&
          r.color === ARMORY_SHOWCASE_COLORS.armoryPreviewFill &&
          Math.abs(r.alpha - 0.96) < 1e-4,
      );
      const borderRects = gfx.fillRects.filter(
        (r) =>
          r.color === ARMORY_SHOWCASE_COLORS.armoryPreviewBorder &&
          Math.abs(r.alpha - 0.92) < 1e-4 &&
          rectContains({ x: bx, y: by, w: BADGE_SIZE, h: BADGE_SIZE }, r),
      );
      const playTris = gfx.fillTriangles.filter(
        (t) =>
          t.color === 0x7dd3fc &&
          t.alpha === 1 &&
          Math.abs(t.x0 - (cx - 4)) < 1e-4 &&
          Math.abs(t.y0 - (cy - 5.5)) < 1e-4 &&
          Math.abs(t.x1 - (cx + 5.5)) < 1e-4 &&
          Math.abs(t.y1 - cy) < 1e-4 &&
          Math.abs(t.x2 - (cx - 4)) < 1e-4 &&
          Math.abs(t.y2 - (cy + 5.5)) < 1e-4,
      );
      return { bx, by, bgBoxes, borderRects, playTris };
    };

    const countBadgesAcrossSlots = (sa: BadgeSceneAccess): number => {
      let total = 0;
      for (let i = 0; i < 6; i += 1) {
        const rect = sa.getArmoryTurretSlotRect(i);
        const found = getPreviewBadgeInSlot(sa.overlayGfx, rect);
        if (found.bgBoxes.length > 0 || found.playTris.length > 0) {
          total += 1;
        }
      }
      return total;
    };

    const assertZeroEarcut = (gfx: SceneTestAccess['overlayGfx'], label: string): void => {
      expect(gfx.fillPathCalls, `${label}: zero fillPath`).toBe(0);
      expect(gfx.strokePathCalls, `${label}: zero strokePath`).toBe(0);
      expect(gfx.strokeRectCalls, `${label}: zero strokeRect`).toBe(0);
      expect(gfx.fillRoundedRectCalls, `${label}: zero fillRoundedRect`).toBe(0);
      expect(gfx.strokeRoundedRectCalls, `${label}: zero strokeRoundedRect`).toBe(0);
      expect(gfx.fillCircleCalls, `${label}: zero fillCircle`).toBe(0);
      expect(gfx.arcCalls, `${label}: zero arc`).toBe(0);
    };

    try {
      // --- Part 1: Run-1 0-affordable state (8 Ash, touch mode) -> slots 1..5 render badge, slot 0 renders 0 ---
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 8,
        totalAshEarned: 8,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as BadgeSceneAccess;

      try {
        s.sim.phase = 'defeat';
        s.openArmory(0);
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'run1-8ash');

        // Locked header/button copy remains untouched
        expect(s.armoryPreviewBtnLabel.text).toBe('试射当前炮');

        // Slot 0 (equipped starter) renders 0 preview badges
        const slot0Badge = getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(0));
        expect(slot0Badge.bgBoxes).toHaveLength(0);
        expect(slot0Badge.borderRects).toHaveLength(0);
        expect(slot0Badge.playTris).toHaveLength(0);

        // Slots 1..5 (all 5 locked unaffordable turrets) render exact 1 preview badge each, clearing titleText, subText, and card edges
        expect(countBadgesAcrossSlots(s)).toBe(5);
        for (let i = 1; i < 6; i += 1) {
          const rect = s.getArmoryTurretSlotRect(i);
          const badge = getPreviewBadgeInSlot(s.overlayGfx, rect);
          expect(badge.bgBoxes, `slot ${i} bg box`).toHaveLength(1);
          expect(badge.borderRects, `slot ${i} 4 border rects`).toHaveLength(4);
          expect(badge.playTris, `slot ${i} play triangle`).toHaveLength(1);

          // Existing locked slot text & #94a3b8 color contract preserved
          const slotTexts = s.armoryTurretSlots[i]!;
          expect(slotTexts.titleText.style.color).toBe('#94a3b8');
          expect(slotTexts.subText.style.color).toBe('#94a3b8');
          expect(slotTexts.subText.text).toContain('灰烬 · 轻点试射');

          // Horizontal clearance: titleText (14px bold) & subText (12px) clear badge left edge (rect.x + 202), and badge clears card right edge by 8px
          const titleRightX = slotTexts.titleText.x + estimateCjk12PxWidth(slotTexts.titleText.text) * (14 / 12);
          const subRightX = slotTexts.subText.x + estimateCjk12PxWidth(slotTexts.subText.text);
          expect(badge.bx - titleRightX, `slot ${i} title clears badge`).toBeGreaterThanOrEqual(50);
          expect(badge.bx - subRightX, `slot ${i} sub clears badge`).toBeGreaterThanOrEqual(70);
          expect(rect.x + rect.w - (badge.bx + BADGE_SIZE), `slot ${i} right margin`).toBe(8);
          expect(badge.by - rect.y, `slot ${i} top margin`).toBe(20);
          expect(rect.y + rect.h - (badge.by + BADGE_SIZE), `slot ${i} bottom margin`).toBe(24);
        }

        // Also check desktop longest title "[6] 折潮 · 回旋投刃" clears badge by >= 50px
        const longestDesktopTitleW = estimateCjk12PxWidth('[6] 折潮 · 回旋投刃') * (14 / 12);
        expect(202 - (10 + longestDesktopTitleW)).toBeGreaterThanOrEqual(50);

        // 60 steady frames in Armory produce 0 idle redraws & 0 earcut calls
        scene.update(1000, 16.67);
        const clearsBeforeIdle60 = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(1016.67 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeIdle60);
        assertZeroEarcut(s.overlayGfx, 'armory-idle-60');

        // Clicking a locked turret slot directly on its ▶ preview badge launches Turret Showcase for that turret
        const slot5Rect = s.getArmoryTurretSlotRect(5);
        const slot5Badge = getPreviewBadgeInSlot(s.overlayGfx, slot5Rect);
        s.handleArmoryClick(slot5Badge.bx + BADGE_SIZE * 0.5, slot5Badge.by + BADGE_SIZE * 0.5, true);
        expect(s.turretShowcase.isOpen()).toBe(true);
        expect(s.turretShowcase.getRenderState().turretDef?.id).toBe('tidereel');
        expect(s.turretShowcase.getRenderState().mode).toBe('preview');

        // Suppressor: Turret Showcase open renders 0 turret slot preview badges
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'showcase-open');
        expect(countBadgesAcrossSlots(s)).toBe(0);
        s.closeTurretShowcase();
        s.renderOverlays();
        expect(countBadgesAcrossSlots(s)).toBe(5);

        // --- Part 2: Unlocked turret (slot 1 unlocked) -> 0 badges on slots 0..1, 4 badges on slots 2..5 ---
        scene.getMetaStore().resetForTesting({
          ash: 8,
          totalAshEarned: 88,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(0)).bgBoxes).toHaveLength(0);
        expect(getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(1)).bgBoxes).toHaveLength(0);
        expect(getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(1)).playTris).toHaveLength(0);
        for (let i = 2; i < 6; i += 1) {
          const b = getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(i));
          expect(b.bgBoxes, `unlocked-case slot ${i} bg`).toHaveLength(1);
          expect(b.playTris, `unlocked-case slot ${i} tri`).toHaveLength(1);
        }
        expect(countBadgesAcrossSlots(s)).toBe(4);

        // --- Part 3: Affordable locked turret (80 Ash -> slot 1 gold affordable) -> 0 badges on slot 1, 4 badges on slots 2..5 ---
        scene.getMetaStore().resetForTesting({
          ash: 80,
          totalAshEarned: 80,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        expect(getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(0)).bgBoxes).toHaveLength(0);
        expect(getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(1)).bgBoxes).toHaveLength(0);
        expect(getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(1)).playTris).toHaveLength(0);
        for (let i = 2; i < 6; i += 1) {
          const b = getPreviewBadgeInSlot(s.overlayGfx, s.getArmoryTurretSlotRect(i));
          expect(b.bgBoxes, `affordable-case slot ${i} bg`).toHaveLength(1);
          expect(b.playTris, `affordable-case slot ${i} tri`).toHaveLength(1);
        }
        expect(countBadgesAcrossSlots(s)).toBe(4);

        // --- Part 4: isNextTarget locked turret (65 Ash, cards & bonuses maxed -> slot 1 has beacon + progress bar + ▶ badge with 0 overlap) ---
        scene.getMetaStore().resetForTesting({
          ash: 65,
          totalAshEarned: 3000,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          unlockedCardIds: ALL_META_CARD_IDS,
          bonusLevels: ALL_MAXED_BONUSES,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'isNextTarget-turret');
        const slot1Rect = s.getArmoryTurretSlotRect(1);
        const topBeacons = s.overlayGfx.fillRects.filter(
          (r) =>
            r.color === 0xbae6fd &&
            r.alpha === 1 &&
            r.x === slot1Rect.x + 2 &&
            r.y === slot1Rect.y + 1.5 &&
            r.w === slot1Rect.w - 4 &&
            r.h === 2,
        );
        const progressTroughs = s.overlayGfx.fillRects.filter(
          (r) =>
            r.color === 0x557085 &&
            r.alpha === 1 &&
            r.x === slot1Rect.x + 10 &&
            r.y === slot1Rect.y + slot1Rect.h - 7 &&
            r.w === slot1Rect.w - 20 &&
            r.h === 3,
        );
        const progressFills = s.overlayGfx.fillRects.filter(
          (r) =>
            r.color === 0xbae6fd &&
            r.alpha === 1 &&
            r.x === slot1Rect.x + 10 &&
            r.y === slot1Rect.y + slot1Rect.h - 7 &&
            r.h === 3 &&
            r.w > 0,
        );
        const slot1Badge = getPreviewBadgeInSlot(s.overlayGfx, slot1Rect);
        expect(topBeacons).toHaveLength(1);
        expect(progressTroughs).toHaveLength(1);
        expect(progressFills).toHaveLength(1);
        expect(slot1Badge.bgBoxes).toHaveLength(1);
        expect(slot1Badge.borderRects).toHaveLength(4);
        expect(slot1Badge.playTris).toHaveLength(1);

        const badgeRect: SlotRect = { x: slot1Badge.bx, y: slot1Badge.by, w: BADGE_SIZE, h: BADGE_SIZE };
        expect(rectsOverlap(badgeRect, topBeacons[0]!)).toBe(false);
        expect(rectsOverlap(badgeRect, progressTroughs[0]!)).toBe(false);
        expect(rectsOverlap(badgeRect, progressFills[0]!)).toBe(false);
        expect(badgeRect.y - (topBeacons[0]!.y + topBeacons[0]!.h)).toBeCloseTo(16.5, 6);
        expect(progressTroughs[0]!.y - (badgeRect.y + badgeRect.h)).toBe(17);
        expect(countBadgesAcrossSlots(s)).toBe(5);
      } finally {
        s.events.emit('shutdown');
      }

      // --- Part 5: Suppressors (?cards=all devCardsReadOnly, ?turret=ridgebreaker devJumpMode, ?stress=20 stressTargetCount) -> 0 badges ---
      for (const query of ['?cards=all', '?turret=ridgebreaker', '?stress=20'] as const) {
        win.location.search = query;
        win.localStorage = createMemoryStorage();
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 8,
          totalAshEarned: 8,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        const devScene = new AshtideScene();
        devScene.create();
        const ds = devScene as unknown as BadgeSceneAccess;
        try {
          ds.sim.phase = 'defeat';
          ds.openArmory(0);
          ds.renderOverlays();
          assertZeroEarcut(ds.overlayGfx, `suppressor-${query}`);
          expect(countBadgesAcrossSlots(ds), `suppressor ${query} draws 0 preview badges`).toBe(0);
        } finally {
          ds.events.emit('shutdown');
        }
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.matchMedia = prevMatchMedia;
      win.innerWidth = prevInnerWidth;
      win.navigator = prevNavigator;
    }
  });

  it('79. [Wave-32F] Cross-tab already-unlocked Showcase launch shows next-run armoryNotice when paused mid-run (both Tab-B-selected and Tab-B-unselected branches) while preserving "可直接出击" post-defeat', () => {
    type Wave32FShowcaseAccess = Omit<SceneTestAccess, 'turretShowcase'> & {
      armoryNotice: string;
      armoryLoadoutChanged: boolean;
      turretShowcase: {
        isOpen: () => boolean;
      };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean) => void;
    };

    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    const runCase = (
      phase: 'combat' | 'defeat',
      tabBSelectedTurretId: 'cinderlob' | 'ashrain',
      expectedNotice: string,
    ): void => {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      saveMetaSave(win.localStorage, {
        ...createDefaultMetaSaveData(),
        ash: 250,
        totalAshEarned: 250,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as Wave32FShowcaseAccess;

      try {
        s.sim.phase = phase;
        if (phase === 'combat') {
          s.sim.tide = 2;
        }
        expect(s.sim.turret.spec.id).toBe('ashrain');

        // Tab A opens Armory and previews locked affordable cinderlob (210 Ash <= 250 Ash)
        s.openArmory(0);
        s.openTurretShowcase('cinderlob', 'preview', false);
        s.renderOverlays();
        expect(s.armoryOpen).toBe(true);
        expect(s.turretShowcase.isOpen()).toBe(true);

        // Cross-tab Tab B unlocks cinderlob in localStorage (with or without selecting it)
        saveMetaSave(win.localStorage, {
          ...createDefaultMetaSaveData(),
          ash: 40,
          totalAshEarned: 250,
          unlockedTurretIds: ['ashrain', 'cinderlob'],
          selectedTurretId: tabBSelectedTurretId,
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });

        // Tab A taps "解锁并试射" -> hits cross-tab race guard #2 -> handleAlreadyUnlockedInShowcase()
        s.handleShowcaseLaunchAction(true);

        expect(s.armoryOpen).toBe(true);
        expect(s.turretShowcase.isOpen()).toBe(true);
        expect(s.sim.turret.spec.id).toBe('ashrain');
        expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('cinderlob');
        expect(scene.getMetaStore().getState().selectedTurretId).toBe('cinderlob');
        expect(s.armoryLoadoutChanged).toBe(true);
        expect(s.armoryNotice).toBe(expectedNotice);
        if (phase === 'combat') {
          expect(s.armoryNotice).not.toContain('可直接出击');
        }

        // Closing Showcase renders the exact notice in Armory's armoryNoticeLabel
        s.closeTurretShowcase();
        s.renderOverlays();
        expect(s.turretShowcase.isOpen()).toBe(false);
        expect(s.armoryNoticeLabel.visible).toBe(true);
        expect(s.armoryNoticeLabel.text).toBe(expectedNotice);
      } finally {
        s.events.emit('shutdown');
      }
    };

    try {
      // (a) Mid-run pause: both Tab B unlocked+selected cinderlob AND Tab B unlocked cinderlob keeping ashrain selected
      runCase('combat', 'cinderlob', '余烬 已解锁并装配 · 新装备/改装将于下局生效');
      runCase('combat', 'ashrain', '余烬 已解锁并装配 · 新装备/改装将于下局生效');

      // (b) Post-defeat control: same cross-tab unlock preserves "可直接出击"
      runCase('defeat', 'cinderlob', '余烬 已解锁并装配 · 可直接出击');
      runCase('defeat', 'ashrain', '余烬 已解锁并装配 · 可直接出击');
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('80. [Wave-32H] Armory owned bonus renders emerald ✓ badge (disambiguating Lv.1/5 from unowned Lv.0/5 next target) and locked Showcase CTA renders geometric padlock with 0 earcut & 0 idle churn', () => {
    type SlotRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    type Wave32HSceneAccess = Omit<SceneTestAccess, 'turretShowcase'> & {
      armoryBonusSlots: ReadonlyArray<{
        titleText: { x: number; text: string };
        subText: { x: number; text: string };
      }>;
      showcaseLaunchLabel: {
        text: string;
        visible: boolean;
        x: number;
        y: number;
      };
      turretShowcase: {
        isOpen: () => boolean;
      };
      getArmoryBonusSlotRect: (index: number) => SlotRect;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
    };

    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
      matchMedia?: (query: string) => { matches: boolean };
      innerWidth?: number;
      navigator?: { maxTouchPoints?: number };
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;
    const prevMatchMedia = win.matchMedia;
    const prevInnerWidth = win.innerWidth;
    const prevNavigator = win.navigator;

    const rectContains = (outer: SlotRect, inner: SlotRect): boolean =>
      inner.x >= outer.x &&
      inner.y >= outer.y &&
      inner.x + inner.w <= outer.x + outer.w &&
      inner.y + inner.h <= outer.y + outer.h;

    const getOwnedBadgeInBonusSlot = (gfx: SceneTestAccess['overlayGfx'], rect: SlotRect) => {
      const bx = rect.x + rect.w - 28;
      const by = rect.y + 8;
      const badgeRect: SlotRect = {
        x: bx,
        y: by,
        w: ARMORY_OWNED_BONUS_BADGE_W,
        h: ARMORY_OWNED_BONUS_BADGE_H,
      };
      const bgBoxes = gfx.fillRects.filter(
        (r) =>
          r.x === bx &&
          r.y === by &&
          r.w === ARMORY_OWNED_BONUS_BADGE_W &&
          r.h === ARMORY_OWNED_BONUS_BADGE_H &&
          r.color === 0x14291f &&
          Math.abs(r.alpha - 0.98) < 1e-4,
      );
      const borderRects = gfx.fillRects.filter(
        (r) =>
          r.color === 0x4ade80 &&
          Math.abs(r.alpha - 0.96) < 1e-4 &&
          rectContains(badgeRect, r),
      );
      const checkTris = gfx.fillTriangles.filter((t) => {
        if (t.color !== 0x86efac || t.alpha !== 1) return false;
        const minX = Math.min(t.x0, t.x1, t.x2);
        const maxX = Math.max(t.x0, t.x1, t.x2);
        const minY = Math.min(t.y0, t.y1, t.y2);
        const maxY = Math.max(t.y0, t.y1, t.y2);
        return minX >= bx + 4 && maxX <= bx + 16 && minY >= by + 3 && maxY <= by + 13;
      });
      return { bx, by, badgeRect, bgBoxes, borderRects, checkTris };
    };

    const getTopBeaconsInSlot = (gfx: SceneTestAccess['overlayGfx'], rect: SlotRect) =>
      gfx.fillRects.filter(
        (r) =>
          r.color === 0xbae6fd &&
          r.alpha === 1 &&
          r.x === rect.x + 2 &&
          r.y === rect.y + 1.5 &&
          r.w === rect.w - 4 &&
          r.h === 2,
      );

    const getShowcasePadlockRects = (gfx: SceneTestAccess['overlayGfx']) =>
      gfx.fillRects.filter(
        (r) =>
          rectContains(SHOWCASE_LAUNCH_BTN, r) &&
          r.x >= SHOWCASE_LAUNCH_BTN.x + 2 &&
          r.x + r.w < SHOWCASE_LAUNCH_BTN.x + 36 &&
          r.y >= SHOWCASE_LAUNCH_BTN.y + 2 &&
          r.y + r.h <= SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h - 2,
      );

    const assertZeroEarcut = (gfx: SceneTestAccess['overlayGfx'], label: string): void => {
      expect(gfx.fillPathCalls, `${label}: zero fillPath`).toBe(0);
      expect(gfx.strokePathCalls, `${label}: zero strokePath`).toBe(0);
      expect(gfx.strokeRectCalls, `${label}: zero strokeRect`).toBe(0);
      expect(gfx.fillRoundedRectCalls, `${label}: zero fillRoundedRect`).toBe(0);
      expect(gfx.strokeRoundedRectCalls, `${label}: zero strokeRoundedRect`).toBe(0);
      expect(gfx.fillCircleCalls, `${label}: zero fillCircle`).toBe(0);
      expect(gfx.arcCalls, `${label}: zero arc`).toBe(0);
    };

    try {
      win.location.search = '';
      win.localStorage = createMemoryStorage();
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const scene = new AshtideScene();
      // Exact post-first-unlock state: 1 Ash remaining, hull_reinforce Lv.1/5 owned, cooling_manifold Lv.0/5 is next target
      scene.getMetaStore().resetForTesting({
        ash: 1,
        totalAshEarned: 21,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        bonusLevels: {
          hull_reinforce: 1,
          barrel_calibration: 0,
          cooling_manifold: 0,
          ash_salvage: 0,
        },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      scene.create();
      const s = scene as unknown as Wave32HSceneAccess;

      try {
        s.sim.phase = 'defeat';
        s.openArmory(0);
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'post-first-unlock');

        const bonus0Rect = s.getArmoryBonusSlotRect(0);
        const bonus1Rect = s.getArmoryBonusSlotRect(1);
        const bonus2Rect = s.getArmoryBonusSlotRect(2);
        const bonus3Rect = s.getArmoryBonusSlotRect(3);

        // Slot 0 (hull_reinforce Lv.1/5): emerald ✓ badge present, 0xbae6fd top beacon absent, existing cyan fill/rail intact
        const badge0 = getOwnedBadgeInBonusSlot(s.overlayGfx, bonus0Rect);
        expect(badge0.bgBoxes).toHaveLength(1);
        expect(badge0.borderRects).toHaveLength(4);
        expect(badge0.checkTris).toHaveLength(4);
        expect(getTopBeaconsInSlot(s.overlayGfx, bonus0Rect)).toHaveLength(0);
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === bonus0Rect.x &&
              r.y === bonus0Rect.y &&
              r.w === bonus0Rect.w &&
              r.h === bonus0Rect.h &&
              r.color === 0x14222b,
          ),
        ).toBe(true);
        expect(
          s.overlayGfx.fillRects.some(
            (r) =>
              r.x === bonus0Rect.x + 1.5 &&
              r.y === bonus0Rect.y + 1.5 &&
              r.w === 2 &&
              r.h === bonus0Rect.h - 3 &&
              r.color === 0x38bdf8,
          ),
        ).toBe(true);
        // Title / subtext / pip clearance
        const slot0TitleRight =
          s.armoryBonusSlots[0]!.titleText.x +
          estimateCjk12PxWidth(s.armoryBonusSlots[0]!.titleText.text) * (14 / 12);
        expect(badge0.bx - slot0TitleRight).toBeGreaterThanOrEqual(43);
        expect(bonus0Rect.y + 42 - (badge0.by + ARMORY_OWNED_BONUS_BADGE_H)).toBeGreaterThanOrEqual(10);
        expect(bonus0Rect.y + 59 - (badge0.by + ARMORY_OWNED_BONUS_BADGE_H)).toBeGreaterThanOrEqual(30);

        // Slot 2 (cooling_manifold Lv.0/5, unowned next target): exact 1 top beacon, ZERO emerald ✓ badge
        expect(getTopBeaconsInSlot(s.overlayGfx, bonus2Rect)).toHaveLength(1);
        const badge2 = getOwnedBadgeInBonusSlot(s.overlayGfx, bonus2Rect);
        expect(badge2.bgBoxes).toHaveLength(0);
        expect(badge2.borderRects).toHaveLength(0);
        expect(badge2.checkTris).toHaveLength(0);

        // Slots 1 & 3 (unowned Lv.0): ZERO emerald ✓ badge
        for (const [idx, rect] of [
          [1, bonus1Rect],
          [3, bonus3Rect],
        ] as const) {
          const b = getOwnedBadgeInBonusSlot(s.overlayGfx, rect);
          expect(b.bgBoxes, `unowned slot ${idx} bg`).toHaveLength(0);
          expect(b.borderRects, `unowned slot ${idx} border`).toHaveLength(0);
          expect(b.checkTris, `unowned slot ${idx} check`).toHaveLength(0);
        }

        // 0 steady-state idle redraws over 60 frames & 0 earcut calls
        scene.update(1000, 16.67);
        const clearsBeforeIdle = s.overlayGfx.clearCalls;
        for (let f = 0; f < 60; f += 1) {
          scene.update(1016.67 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeIdle);
        assertZeroEarcut(s.overlayGfx, 'armory-idle-60');

        // Maxed (Lv.5/5) & unowned (Lv.0) slots render ZERO ✓ badge, while Lv.1..4 owned slots render ✓ badge
        scene.getMetaStore().resetForTesting({
          ash: 100,
          totalAshEarned: 1500,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          bonusLevels: {
            hull_reinforce: 5,
            barrel_calibration: 1,
            cooling_manifold: 5,
            ash_salvage: 0,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'maxed-vs-owned');
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus0Rect).bgBoxes).toHaveLength(0);
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus0Rect).checkTris).toHaveLength(0);
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus2Rect).bgBoxes).toHaveLength(0);
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus3Rect).bgBoxes).toHaveLength(0);
        // Slot 1 (Lv.1/5 owned & affordable at 100 Ash >= 98) DOES render the emerald ✓ badge over 0x221b11 fill
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus1Rect).bgBoxes).toHaveLength(1);
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus1Rect).borderRects).toHaveLength(4);
        expect(getOwnedBadgeInBonusSlot(s.overlayGfx, bonus1Rect).checkTris).toHaveLength(4);

        // --- Part 2: Showcase locked unaffordable (ridgebreaker at 8 Ash) renders padlock; unlocked (ashrain) renders 0 ---
        scene.getMetaStore().resetForTesting({
          ash: 8,
          totalAshEarned: 8,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'showcase-locked-padlock');
        expect(s.turretShowcase.isOpen()).toBe(true);
        expect(s.showcaseLaunchLabel.text).toBe('还差 72 灰烬');

        const lockedPadlock = getShowcasePadlockRects(s.overlayGfx);
        expect(lockedPadlock).toHaveLength(5);
        expect(lockedPadlock.filter((r) => r.color === 0x94a3b8)).toHaveLength(3);
        expect(lockedPadlock.filter((r) => r.color === 0xcbd5e1)).toHaveLength(1);
        expect(lockedPadlock.filter((r) => r.color === 0x1e293b)).toHaveLength(1);
        // Padlock right edge clears centered 16px bold "还差 72 灰烬" label cleanly
        const padlockRightX = Math.max(...lockedPadlock.map((r) => r.x + r.w));
        const labelHalfW = estimateCjk12PxWidth(s.showcaseLaunchLabel.text) * (16 / 12) * 0.5;
        expect(s.showcaseLaunchLabel.x - labelHalfW - padlockRightX).toBeGreaterThanOrEqual(20);

        // Unlocked Showcase (ashrain) draws ZERO padlock rects
        s.openTurretShowcase('ashrain', 'preview', false);
        s.renderOverlays();
        assertZeroEarcut(s.overlayGfx, 'showcase-unlocked-no-padlock');
        expect(getShowcasePadlockRects(s.overlayGfx)).toHaveLength(0);
      } finally {
        s.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
      win.matchMedia = prevMatchMedia;
      win.innerWidth = prevInnerWidth;
      win.navigator = prevNavigator;
    }
  });

  it('81. [Wave-32I] Mid-run Showcase [Enter] unlocks affordable locked turret in-place while preserving active SimState, keeping [Space] and unlocked-turret [Enter] blocked', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      totalAshEarned: 100,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    try {
      // Establish active mid-run progress (kills >= 1 -> isActiveMidRunProgress() === true)
      s.sim.phase = 'combat';
      s.sim.tide = 2;
      s.sim.kills = 8;
      const midRunSim = s.sim;

      // Open Armory mid-run and enter Showcase preview on locked affordable ridgebreaker (cost 80 <= 100 Ash)
      s.keysByCode.get(72)?.emit('down', {}, { repeat: false }); // [H]
      expect(s.armoryOpen).toBe(true);
      expect(s.armoryInputLockMs).toBe(0);
      leftClick(
        s,
        ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
        ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
      ); // opens preview Showcase on ashrain
      leftClick(
        s,
        SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5,
        SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5,
      ); // steps preview Showcase to locked affordable ridgebreaker
      scene.update(1000, 16.67);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
      expect(scene.getTurretShowcaseState().mode).toBe('preview');
      expect(s.showcaseLaunchLabel.text).toBe('解锁并试射 (-80)');

      // [Space] MUST stay blocked even on unlockable mid-run Showcase CTA
      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(scene.getMetaStore().getState().unlockedTurretIds).toEqual(['ashrain']);
      expect(scene.getMetaStore().getState().ash).toBe(100);
      expect(s.sim).toBe(midRunSim);
      expect(s.armoryOpen).toBe(true);

      // [Enter] unlocks ridgebreaker in-place without abandoning mid-run SimState!
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      scene.update(1050, 16.67);
      expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('ridgebreaker');
      expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
      expect(scene.getMetaStore().getState().ash).toBe(20);
      expect(s.sim).toBe(midRunSim);
      expect(s.armoryOpen).toBe(true);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(scene.getTurretShowcaseState().mode).toBe('unlock');
      expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
      expect(s.armoryMidRunRestartArmed).toBe(false);

      // Wait for unlock showcase entry lock (180ms) to expire; ridgebreaker is now unlocked ('launch' CTA)
      advanceMs(scene, 220, 50);
      expect(s.armoryInputLockMs).toBe(0);
      expect(s.showcaseLaunchLabel.text).toBe('放弃重开');

      // Pressing [Enter] on unlocked/launchable turret mid-run MUST remain blocked (neither arms nor abandons run!)
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.sim).toBe(midRunSim);
      expect(s.armoryOpen).toBe(true);
      expect(scene.getTurretShowcaseState().open).toBe(true);
      expect(s.armoryMidRunRestartArmed).toBe(false);

      // Pressing [Space] also stays blocked
      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(s.sim).toBe(midRunSim);
      expect(s.armoryOpen).toBe(true);
      expect(s.armoryMidRunRestartArmed).toBe(false);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('82. [Wave-32J] Showcase cache invalidation & key alignment, Lazy HUD rollback/early-return symmetry, and armoryStatsFooter extreme-stats clamping', () => {
    type Wave32JText = {
      text: string;
      visible: boolean;
      scale: number;
      setScaleCalls: number;
      setVisible: (v: boolean) => Wave32JText;
    };
    type Wave32JSceneAccess = Omit<SceneTestAccess, 'turretShowcase'> & {
      hudActive: boolean;
      armoryNotice: string;
      armoryPillLabel: Wave32JText;
      armoryStatsFooter: Wave32JText;
      upgradeOverlayHudCreated: boolean;
      armoryOverlayHudCreated: boolean;
      showcaseOverlayHudCreated: boolean;
      lastUpgradeOverlayValid: boolean;
      lastArmoryOverlayValid: boolean;
      upgradeDetailAppliedText: string;
      upgradeDetailBody: Wave32JText;
      _upgradeHeader?: Wave32JText;
      _upgradeDetailBody?: Wave32JText;
      _upgradeCardSlots: Array<{ titleText: Wave32JText }>;
      _armoryHeaderTitle?: Wave32JText;
      _armoryStatsFooter?: Wave32JText;
      _armoryTurretSlots: Array<{ titleText: Wave32JText }>;
      lastArmoryStatsFooterScale: number;
      cachedShowcaseActionState: { readonly actionKind: string } | null;
      cachedShowcaseActionTurretId: string | null;
      cachedShowcaseActionMode: 'unlock' | 'preview' | null;
      cachedShowcaseActionActiveMidRun: boolean;
      cachedShowcaseActionRestartArmed: boolean;
      turretShowcase: {
        isOpen: () => boolean;
      };
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean) => void;
      ensureUpgradeOverlayHud: () => boolean;
      ensureArmoryOverlayHud: () => boolean;
      ensureShowcaseOverlayHud: () => boolean;
      clearUpgradeOverlayHudRefs: () => void;
      clearArmoryOverlayHudRefs: () => void;
      clearShowcaseOverlayHudRefs: () => void;
      resetArmoryOverlayCache: () => void;
    };

    const estimateHud12PxWidth = (text: string): number => {
      let units = 0;
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        units +=
          (code >= 0x3000 && code <= 0x9fff) ||
          (code >= 0xff00 && code <= 0xffef) ||
          (code >= 0x2160 && code <= 0x216f)
            ? 1
            : 0.58;
      }
      return units * 12;
    };

    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const prevStorage = win.localStorage;

    try {
      // --- Part A (Audit #4): Showcase cache invalidation on openTurretShowcase & key alignment in handleShowcaseLaunchAction ---
      // A1: Preview render -> in-place unlock -> immediate launch WITHOUT intermediate renderOverlays() MUST launch cleanly
      {
        win.location.search = '';
        const storage = createMemoryStorage();
        saveMetaSave(storage, {
          ...createDefaultMetaSaveData(),
          ash: 100,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        win.localStorage = storage;

        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as Wave32JSceneAccess;
        try {
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.openTurretShowcase('ridgebreaker', 'preview', false);
          s.renderOverlays();

          expect(s.cachedShowcaseActionState?.actionKind).toBe('unlock');
          expect(s.cachedShowcaseActionTurretId).toBe('ridgebreaker');
          expect(s.cachedShowcaseActionMode).toBe('preview');

          // In-place unlock switches Showcase into 'unlock' mode and MUST clear cachedShowcaseActionState
          s.handleShowcaseLaunchAction(true);
          expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('ridgebreaker');
          expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
          expect(scene.getTurretShowcaseState().open).toBe(true);
          expect(scene.getTurretShowcaseState().mode).toBe('unlock');
          expect(s.cachedShowcaseActionState).toBeNull();

          // Expire input lock WITHOUT rendering a frame, then trigger launch -> MUST launch new run with ridgebreaker
          s.armoryInputLockMs = 0;
          s.handleShowcaseLaunchAction(true);
          expect(s.armoryOpen).toBe(false);
          expect(scene.getTurretShowcaseState().open).toBe(false);
          expect(s.sim.phase).toBe('combat');
          expect(s.sim.turret.spec.id).toBe('ridgebreaker');

          // A2: Defense-in-depth key alignment in handleShowcaseLaunchAction when stale preview cache lingers in unlock mode
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.openTurretShowcase('ridgebreaker', 'unlock', false);
          s.cachedShowcaseActionState = { actionKind: 'unlock' };
          s.cachedShowcaseActionTurretId = 'ridgebreaker';
          s.cachedShowcaseActionMode = 'preview';
          s.cachedShowcaseActionActiveMidRun = false;
          s.cachedShowcaseActionRestartArmed = false;
          s.armoryInputLockMs = 0;
          s.handleShowcaseLaunchAction(true);
          expect(s.armoryOpen).toBe(false);
          expect(scene.getTurretShowcaseState().open).toBe(false);
          expect(s.sim.phase).toBe('combat');
          expect(s.sim.turret.spec.id).toBe('ridgebreaker');
        } finally {
          s.events.emit('shutdown');
        }
      }

      // A3: Negative control — real cross-tab race guard #2 (Tab B unlocks while Tab A stays in 'preview') STILL intercepts cleanly
      {
        win.location.search = '';
        const storage = createMemoryStorage();
        saveMetaSave(storage, {
          ...createDefaultMetaSaveData(),
          ash: 100,
          totalAshEarned: 100,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        win.localStorage = storage;

        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as Wave32JSceneAccess;
        try {
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.openTurretShowcase('ridgebreaker', 'preview', false);
          s.renderOverlays();
          expect(s.cachedShowcaseActionState?.actionKind).toBe('unlock');
          expect(scene.getTurretShowcaseState().mode).toBe('preview');

          // Tab B unlocks ridgebreaker in storage before Tab A clicks
          saveMetaSave(storage, {
            ...createDefaultMetaSaveData(),
            ash: 20,
            totalAshEarned: 100,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ashrain',
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });

          s.handleShowcaseLaunchAction(true);
          expect(s.armoryOpen).toBe(true);
          expect(scene.getTurretShowcaseState().open).toBe(true);
          expect(scene.getTurretShowcaseState().mode).toBe('preview');
          expect(s.sim.phase).toBe('defeat');
          expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
          expect(s.armoryNotice).toContain('已解锁并装配');
        } finally {
          s.events.emit('shutdown');
        }
      }

      // A4: Negative control — real cross-tab race guard #1 (locked_insufficient -> unlock / launch) STILL intercepts without silently spending or launching
      {
        win.location.search = '';
        const storage = createMemoryStorage();
        saveMetaSave(storage, {
          ...createDefaultMetaSaveData(),
          ash: 10,
          totalAshEarned: 10,
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        win.localStorage = storage;

        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as Wave32JSceneAccess;
        try {
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.openTurretShowcase('ridgebreaker', 'preview', false);
          s.renderOverlays();
          expect(s.cachedShowcaseActionState?.actionKind).toBe('locked_insufficient');
          expect(scene.getTurretShowcaseState().mode).toBe('preview');

          // Subcase 1: Tab B earns Ash in storage before Tab A clicks disabled CTA -> MUST refresh CTA to 'unlock' without spending Ash
          saveMetaSave(storage, {
            ...createDefaultMetaSaveData(),
            ash: 200,
            totalAshEarned: 200,
            unlockedTurretIds: ['ashrain'],
            selectedTurretId: 'ashrain',
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.armoryInputLockMs = 0;
          s.handleShowcaseLaunchAction(true);
          expect(s.armoryOpen).toBe(true);
          expect(scene.getTurretShowcaseState().open).toBe(true);
          expect(scene.getTurretShowcaseState().mode).toBe('preview');
          expect(s.sim.phase).toBe('defeat');
          expect(scene.getMetaStore().getState().ash).toBe(200);
          expect(scene.getMetaStore().getState().unlockedTurretIds).not.toContain('ridgebreaker');
          expect(s.cachedShowcaseActionState?.actionKind).toBe('unlock');
          expect(s.armoryInputLockMs).toBeGreaterThan(0);

          // Subcase 2: Reset to insufficient ash, then Tab B unlocks & equips turret in storage -> MUST refresh CTA to 'launch' without launching run
          saveMetaSave(storage, {
            ...createDefaultMetaSaveData(),
            ash: 10,
            totalAshEarned: 10,
            unlockedTurretIds: ['ashrain'],
            selectedTurretId: 'ashrain',
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          scene.getMetaStore().syncFromStorage();
          s.openTurretShowcase('ridgebreaker', 'preview', false);
          s.renderOverlays();
          expect(s.cachedShowcaseActionState?.actionKind).toBe('locked_insufficient');

          saveMetaSave(storage, {
            ...createDefaultMetaSaveData(),
            ash: 20,
            totalAshEarned: 100,
            unlockedTurretIds: ['ashrain', 'ridgebreaker'],
            selectedTurretId: 'ridgebreaker',
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.armoryInputLockMs = 0;
          s.handleShowcaseLaunchAction(true);
          expect(s.armoryOpen).toBe(true);
          expect(scene.getTurretShowcaseState().open).toBe(true);
          expect(scene.getTurretShowcaseState().mode).toBe('preview');
          expect(s.sim.phase).toBe('defeat');
          expect(s.cachedShowcaseActionState?.actionKind).toBe('launch');
          expect(s.armoryInputLockMs).toBeGreaterThan(0);
        } finally {
          s.events.emit('shutdown');
        }
      }

      // --- Part B (Audit #5a): Lazy HUD rollback cache reset symmetry & upgrade early-return hiding ---
      // B1: ensureUpgradeOverlayHud() mid-init throw resets lastUpgradeOverlayValid & upgradeDetailAppliedText; retry renders cleanly
      {
        win.location.search = '';
        win.localStorage = createMemoryStorage();
        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as Wave32JSceneAccess;
        try {
          s.sim.phase = 'upgrade';
          s.sim.upgradeChoices = rollUpgradeChoices(s.sim);
          s.renderOverlays();
          expect(s.upgradeOverlayHudCreated).toBe(true);
          expect(s.lastUpgradeOverlayValid).toBe(true);
          const expectedDetailText = s.upgradeDetailAppliedText;
          expect(expectedDetailText.length).toBeGreaterThan(0);
          expect(s.upgradeDetailBody.text.length).toBeGreaterThan(0);

          // Clear refs without resetting cache, then fail mid-init inside ensureUpgradeOverlayHud()
          s.clearUpgradeOverlayHudRefs();
          expect(s.lastUpgradeOverlayValid).toBe(true);
          expect(s.upgradeDetailAppliedText).toBe(expectedDetailText);

          const origAddText = s.add.text;
          let calls = 0;
          s.add.text = ((...args: Parameters<typeof origAddText>) => {
            calls += 1;
            if (calls === 4) {
              throw new Error('simulated upgrade hud mid-init error');
            }
            return origAddText(...args);
          }) as typeof s.add.text;

          expect(() => s.ensureUpgradeOverlayHud()).toThrow('simulated upgrade hud mid-init error');
          expect(s.upgradeOverlayHudCreated).toBe(false);
          expect(s.lastUpgradeOverlayValid).toBe(false);
          expect(s.upgradeDetailAppliedText).toBe('');

          // Restore add.text & verify retry render cleanly repopulates upgradeDetailBody
          s.add.text = origAddText;
          s.renderOverlays();
          expect(s.upgradeOverlayHudCreated).toBe(true);
          expect(s.lastUpgradeOverlayValid).toBe(true);
          expect(s.upgradeDetailBody.visible).toBe(true);
          expect(s.upgradeDetailBody.text.length).toBeGreaterThan(0);
          expect(s.upgradeDetailAppliedText).toBe(expectedDetailText);

          // B2: Symmetric catch rollback for Armory & Showcase lazy overlay HUDs
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.renderOverlays();
          expect(s.armoryOverlayHudCreated).toBe(true);
          expect(s.lastArmoryOverlayValid).toBe(true);
          s.clearArmoryOverlayHudRefs();
          calls = 0;
          s.add.text = ((...args: Parameters<typeof origAddText>) => {
            calls += 1;
            if (calls === 4) {
              throw new Error('simulated armory hud mid-init error');
            }
            return origAddText(...args);
          }) as typeof s.add.text;
          expect(() => s.ensureArmoryOverlayHud()).toThrow('simulated armory hud mid-init error');
          expect(s.armoryOverlayHudCreated).toBe(false);
          expect(s.lastArmoryOverlayValid).toBe(false);

          s.add.text = origAddText;
          s.openTurretShowcase('ashrain', 'preview', false);
          s.renderOverlays();
          expect(s.showcaseOverlayHudCreated).toBe(true);
          expect(s.cachedShowcaseActionState).not.toBeNull();
          s.clearShowcaseOverlayHudRefs();
          calls = 0;
          s.add.text = ((...args: Parameters<typeof origAddText>) => {
            calls += 1;
            if (calls === 4) {
              throw new Error('simulated showcase hud mid-init error');
            }
            return origAddText(...args);
          }) as typeof s.add.text;
          expect(() => s.ensureShowcaseOverlayHud()).toThrow('simulated showcase hud mid-init error');
          expect(s.showcaseOverlayHudCreated).toBe(false);
          expect(s.cachedShowcaseActionState).toBeNull();
          s.add.text = origAddText;
        } finally {
          s.events.emit('shutdown');
        }
      }

      // B3: renderOverlays() in phase === 'upgrade' when ensureUpgradeOverlayHud() returns false hides armoryPillLabel & residual upgrade texts
      {
        win.location.search = '';
        win.localStorage = createMemoryStorage();
        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as Wave32JSceneAccess;
        try {
          s.sim.phase = 'upgrade';
          s.sim.upgradeChoices = rollUpgradeChoices(s.sim);
          s.renderOverlays();
          expect(s._upgradeHeader?.visible).toBe(true);
          expect(s._upgradeCardSlots[0]?.titleText.visible).toBe(true);

          // Leave partial residual upgrade texts + armoryPillLabel visible while ensureUpgradeOverlayHud() returns false
          s.armoryPillLabel.setVisible(true);
          s.upgradeOverlayHudCreated = false;
          s._upgradeDetailBody = undefined;
          s.hudActive = false;
          s.lastUpgradeOverlayValid = false;

          expect(s.armoryPillLabel.visible).toBe(true);
          expect(s._upgradeHeader?.visible).toBe(true);
          expect(s._upgradeCardSlots[0]?.titleText.visible).toBe(true);

          s.renderOverlays();
          expect(s.upgradeOverlayHudCreated).toBe(false);
          expect(s.armoryPillLabel.visible).toBe(false);
          expect(s._upgradeHeader?.visible).toBe(false);
          expect(s._upgradeCardSlots[0]?.titleText.visible).toBe(false);

          // Symmetric Armory early-return: ensureArmoryOverlayHud() returning false hides residual armory texts & armoryPillLabel without triggering lazy getters
          s.hudActive = true;
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.renderOverlays();
          expect(s.armoryOverlayHudCreated).toBe(true);
          expect(s._armoryHeaderTitle?.visible).toBe(true);
          expect(s._armoryTurretSlots[0]?.titleText.visible).toBe(true);

          s.armoryPillLabel.setVisible(true);
          s.armoryOverlayHudCreated = false;
          s._armoryStatsFooter = undefined;
          s.hudActive = false;
          s.lastArmoryOverlayValid = false;

          expect(s.armoryPillLabel.visible).toBe(true);
          expect(s._armoryHeaderTitle?.visible).toBe(true);
          expect(s._armoryTurretSlots[0]?.titleText.visible).toBe(true);

          s.renderOverlays();
          expect(s.armoryOverlayHudCreated).toBe(false);
          expect(s.armoryPillLabel.visible).toBe(false);
          expect(s._armoryHeaderTitle?.visible).toBe(false);
          expect(s._armoryTurretSlots[0]?.titleText.visible).toBe(false);
        } finally {
          s.events.emit('shutdown');
        }
      }

      // --- Part C (Audit #5b): armoryStatsFooter extreme-stats width clamping (0 GC) ---
      {
        win.location.search = '';
        win.localStorage = createMemoryStorage();
        const scene = new AshtideScene();
        scene.getMetaStore().resetForTesting({
          ash: 200,
          totalAshEarned: 1250,
          stats: { runsCompleted: 12, victories: 3, bestTide: 8, totalKills: 420 },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        scene.create();
        const s = scene as unknown as Wave32JSceneAccess;
        try {
          s.sim.phase = 'defeat';
          s.openArmory(0);
          s.renderOverlays();

          // Normal stats: scale stays 1 with 0 setScale calls
          expect(s.armoryStatsFooter.visible).toBe(true);
          expect(estimateHud12PxWidth(s.armoryStatsFooter.text)).toBeLessThanOrEqual(476);
          expect(s.armoryStatsFooter.scale).toBe(1);
          expect(s.armoryStatsFooter.setScaleCalls).toBe(0);

          // Extreme stats (9-digit ash/runs/victories, 3-digit tide): clamped into [0.72, 1) so scaled width <= 476px
          scene.getMetaStore().resetForTesting({
            ash: 999999999,
            totalAshEarned: 999999999,
            stats: { runsCompleted: 999999999, victories: 999999999, bestTide: 999, totalKills: 999999999 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.renderOverlays();
          const extremeRawW = estimateHud12PxWidth(s.armoryStatsFooter.text);
          expect(extremeRawW).toBeGreaterThan(476);
          expect(s.armoryStatsFooter.scale).toBeGreaterThanOrEqual(0.72);
          expect(s.armoryStatsFooter.scale).toBeLessThan(1);
          expect(extremeRawW * s.armoryStatsFooter.scale).toBeLessThanOrEqual(476 + 1e-3);
          const scaleCallsAfterClamp = s.armoryStatsFooter.setScaleCalls;
          expect(scaleCallsAfterClamp).toBe(1);

          // Steady-state idle frames produce 0 redundant setScale calls
          scene.update(1000, 16.67);
          for (let f = 0; f < 30; f += 1) {
            scene.update(1016.67 + f * 16.67, 16.67);
          }
          expect(s.armoryStatsFooter.setScaleCalls).toBe(scaleCallsAfterClamp);

          // Reverting back to normal stats restores scale === 1 (both direct re-render and after resetArmoryOverlayCache)
          scene.getMetaStore().resetForTesting({
            ash: 200,
            totalAshEarned: 1250,
            stats: { runsCompleted: 12, victories: 3, bestTide: 8, totalKills: 420 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.renderOverlays();
          expect(s.armoryStatsFooter.scale).toBe(1);

          // Re-clamp extreme stats, then resetArmoryOverlayCache() MUST NOT snap visible footer back to scale 1 or churn setScale on re-render
          scene.getMetaStore().resetForTesting({
            ash: 1000000000,
            totalAshEarned: 1000000000,
            stats: { runsCompleted: 1000000000, victories: 1000000000, bestTide: 1000, totalKills: 1000000000 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.renderOverlays();
          const maxCapRawW = estimateHud12PxWidth(s.armoryStatsFooter.text);
          expect(maxCapRawW).toBeGreaterThan(476);
          expect(s.armoryStatsFooter.scale).toBeGreaterThanOrEqual(0.72);
          expect(s.armoryStatsFooter.scale).toBeLessThan(1);
          expect(maxCapRawW * s.armoryStatsFooter.scale).toBeLessThanOrEqual(476 + 1e-3);

          const clampedScaleBeforeReset = s.armoryStatsFooter.scale;
          const setScaleCallsBeforeReset = s.armoryStatsFooter.setScaleCalls;
          s.resetArmoryOverlayCache();
          // Immediately after cache reset (while armory stays open): scale MUST stay clamped (< 1), 0 setScale churn
          expect(s.armoryStatsFooter.scale).toBeLessThan(1);
          expect(s.armoryStatsFooter.scale).toBe(clampedScaleBeforeReset);
          expect(s.armoryStatsFooter.setScaleCalls).toBe(setScaleCallsBeforeReset);

          // Re-rendering while still under extreme stats MUST NOT invoke setScale again
          s.renderOverlays();
          expect(s.armoryStatsFooter.scale).toBe(clampedScaleBeforeReset);
          expect(s.armoryStatsFooter.setScaleCalls).toBe(setScaleCallsBeforeReset);

          // Switching back to normal stats and re-rendering restores scale === 1 cleanly
          scene.getMetaStore().resetForTesting({
            ash: 50,
            totalAshEarned: 50,
            stats: { runsCompleted: 1, victories: 0, bestTide: 2, totalKills: 15 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.renderOverlays();
          expect(s.armoryStatsFooter.scale).toBe(1);
          expect(s.armoryStatsFooter.setScaleCalls).toBe(setScaleCallsBeforeReset + 1);
          expect(s.lastArmoryStatsFooterScale).toBe(1);

          // Clearing armory HUD refs & recreating fresh armory HUD under normal stats keeps cache synced at 1 with 0 setScale calls
          scene.getMetaStore().resetForTesting({
            ash: 1000000000,
            totalAshEarned: 1000000000,
            stats: { runsCompleted: 1000000000, victories: 1000000000, bestTide: 1000, totalKills: 1000000000 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.renderOverlays();
          expect(s.lastArmoryStatsFooterScale).toBeLessThan(1);
          s.clearArmoryOverlayHudRefs();
          expect(s.lastArmoryStatsFooterScale).toBe(1);
          s.resetArmoryOverlayCache();
          scene.getMetaStore().resetForTesting({
            ash: 50,
            totalAshEarned: 50,
            stats: { runsCompleted: 1, victories: 0, bestTide: 2, totalKills: 15 },
            onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
          });
          s.renderOverlays();
          expect(s.armoryStatsFooter.scale).toBe(1);
          expect(s.armoryStatsFooter.setScaleCalls).toBe(0);
          expect(s.lastArmoryStatsFooterScale).toBe(1);
        } finally {
          s.events.emit('shutdown');
        }
      }
    } finally {
      win.location.search = prevSearch;
      win.localStorage = prevStorage;
    }
  });

  it('[Audit cd9072b4 P2-2] buildSettlementRunRecap resolves staged Batch 4 rule cards cleanly while ignoring prototype keys', () => {
    const recap = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ashrain',
      appliedCardIds: [
        'tide-kiln-draft-bellows',
        'ballistics-shatter-breach-charge',
        '__proto__',
        'constructor',
      ],
      ownedTuningCounts: {},
    });
    expect(recap.buildLineText).toContain('灰窑鼓风潮');
    expect(recap.buildLineText).toContain('破盾定向装药');
    expect(recap.buildLineText).not.toContain('__proto__');
    expect(recap.buildLineText).not.toContain('constructor');
  });

  it('83. [Wave-31U] buildSettlementRunRecap recognizes Batch 4A1/4B1/4B2 canonical cards with exact totalCardCount, Chinese names, ×2 stacking, and prototype-key rejection', () => {
    // 1. Victory loadout recap combining all 3 Batch 4 batches + ×2 stack + prototype/unknown noise
    const mixedBatch4 = buildSettlementRunRecap({
      outcome: 'victory',
      turretId: 'ashrain',
      appliedCardIds: [
        'tide-kiln-draft-bellows',
        'toString',
        'tide-volatile-ashfall',
        '__proto__',
        'chassis-thermal-sink-tower',
        'constructor',
        'fake-unknown-card',
        'tide-kiln-draft-bellows',
      ],
    });
    expect(mixedBatch4.visible).toBe(true);
    expect(mixedBatch4.headlineTone).toBe('loadout');
    expect(mixedBatch4.headlineText).toBe('出战：骤雨 · 规则卡 4 张');
    expect(mixedBatch4.buildLineText).toBe('构筑：灰窑鼓风潮×2 · 硝灰爆燃潮 · 散热导炉桩');
    expect(estimateCjk12PxWidth(mixedBatch4.headlineText)).toBeLessThanOrEqual(424);
    expect(estimateCjk11PxWidth(mixedBatch4.buildLineText)).toBeLessThanOrEqual(424);

    // 2. Defeat recap with ×2 stacked Batch 4 cards from BATCH4A1 & BATCH4B2
    const defeatBatch4 = buildSettlementRunRecap({
      outcome: 'defeat',
      turretId: 'ridgebreaker',
      appliedCardIds: [
        'chassis-twin-beam-filament',
        'survival-slag-plate-converter',
        'tide-gravity-barricade-rig',
        'chassis-twin-beam-filament',
        'hasOwnProperty',
      ],
      fatalCause: { enemyKind: 'cinder-dart', attackKind: 'breach' },
    });
    expect(defeatBatch4.headlineTone).toBe('defeat_cause');
    expect(defeatBatch4.buildLineText).toBe('构筑（断脊）：跨发弧丝×2 · 熔壳铸盾炉 · 磁阻路障桩');
    expect(estimateCjk11PxWidth(defeatBatch4.buildLineText)).toBeLessThanOrEqual(424);

    // 3. Exhaustive sweep across all 10 Batch 4 cards (5 + 3 + 2): none silently dropped
    const allBatch4Entries = [
      ...Object.values(BATCH4A1_CARD_BY_ID),
      ...Object.values(BATCH4B1_CARD_BY_ID),
      ...Object.values(BATCH4B2_CARD_BY_ID),
    ];
    expect(allBatch4Entries.length).toBe(10);
    for (const card of allBatch4Entries) {
      const single = buildSettlementRunRecap({
        outcome: 'victory',
        turretId: 'ashrain',
        appliedCardIds: [card.id],
      });
      expect(single.headlineText, `${card.id} totalCardCount`).toBe('出战：骤雨 · 规则卡 1 张');
      expect(single.buildLineText, `${card.id} Chinese name`).toBe(`构筑：${card.name}`);
    }

    // 4. Prototype-pollution & unknown keys only -> 0 cards counted
    const protoOnly = buildSettlementRunRecap({
      outcome: 'victory',
      turretId: 'ashrain',
      appliedCardIds: ['toString', '__proto__', 'constructor', 'valueOf', 'fake-unknown-card'],
    });
    expect(protoOnly.headlineText).toBe('出战：骤雨 · 规则卡 0 张');
    expect(protoOnly.buildLineText).toBe('出战：骤雨 · 尚无局内规则卡');

    // 5. All 10 Batch 4 cards under default maxWidthPx (424px) -> totalCardCount === 10, compact `+N` packing, width <= 424
    const allTenBatch4Ids = allBatch4Entries.map((card) => card.id);
    const packedAllTenBatch4 = buildSettlementRunRecap({
      outcome: 'victory',
      turretId: 'ashrain',
      appliedCardIds: allTenBatch4Ids,
    });
    expect(packedAllTenBatch4.visible).toBe(true);
    expect(packedAllTenBatch4.headlineTone).toBe('loadout');
    expect(packedAllTenBatch4.headlineText).toBe('出战：骤雨 · 规则卡 10 张');
    expect(packedAllTenBatch4.buildLineText).toContain(' +');
    expect(estimateCjk12PxWidth(packedAllTenBatch4.headlineText)).toBeLessThanOrEqual(424);
    expect(estimateCjk11PxWidth(packedAllTenBatch4.buildLineText)).toBeLessThanOrEqual(424);

    // 6. Extreme narrow maxWidthPx (80px) -> ellipsis truncation within 80px budget
    const narrowBatch4 = buildSettlementRunRecap({
      outcome: 'victory',
      turretId: 'ashrain',
      appliedCardIds: allTenBatch4Ids,
      maxWidthPx: 80,
    });
    expect(narrowBatch4.visible).toBe(true);
    expect(narrowBatch4.buildLineText.endsWith('…')).toBe(true);
    expect(estimateCjk11PxWidth(narrowBatch4.buildLineText)).toBeLessThanOrEqual(80);
  });

  it('84. [Wave-32N] #1 resolveUpgradeSelectAudioOptions resolves rarity & category for all 10 Batch 4 expansion cards without prototype leaks', () => {
    type Wave32NAudioSceneAccess = SceneTestAccess & {
      pendingPickedUpgradeChoice: unknown;
      pendingPickedUpgradeDraftKind: unknown;
      resolveUpgradeSelectAudioOptions: (ev: {
        readonly type: 'upgrade_picked';
        readonly tick: number;
        readonly tide: number;
        readonly draftKind?: 'rule_card' | 'field_tuning';
        readonly cardId: string;
        readonly cardName: string;
        readonly choiceIndex: number;
      }) => {
        readonly draftKind?: 'rule_card' | 'field_tuning';
        readonly rarity?: 'common' | 'rare' | 'relic';
        readonly category?: string;
      };
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32NAudioSceneAccess;
    try {
      s.pendingPickedUpgradeChoice = null;
      s.pendingPickedUpgradeDraftKind = null;
      s.sim.upgradeChoices = [];

      const batch4Cards = [
        ...BATCH4A1_EXPANSION_CARDS,
        ...BATCH4B1_EXPANSION_CARDS,
        ...BATCH4B2_EXPANSION_CARDS,
      ];
      expect(batch4Cards.length).toBe(10);

      for (const card of batch4Cards) {
        const opts = s.resolveUpgradeSelectAudioOptions({
          type: 'upgrade_picked',
          tick: 120,
          tide: 3,
          draftKind: 'rule_card',
          cardId: card.id,
          cardName: card.name,
          choiceIndex: 0,
        });
        expect(opts.draftKind).toBe('rule_card');
        expect(opts.rarity).toBe(card.rarity);
        expect(opts.category).toBe(mapCardCategory(card.category));
      }

      // Prototype-key safety guard (Object.prototype.hasOwnProperty)
      for (const protoKey of ['toString', 'constructor']) {
        const opts = s.resolveUpgradeSelectAudioOptions({
          type: 'upgrade_picked',
          tick: 120,
          tide: 3,
          draftKind: 'rule_card',
          cardId: protoKey,
          cardName: protoKey,
          choiceIndex: 0,
        });
        expect(opts.draftKind).toBe('rule_card');
        expect(opts.rarity).toBe('common');
        expect(opts.category).toBeUndefined();
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('84. [Wave-32N] #2 syncCameraViewport clears cjkWrapCache & textFontMetricsCache on resolution change and upgradeDetailBody dirty-checks textResolution', () => {
    type Wave32NResText = {
      text: string;
      visible: boolean;
      setTextCalls: number;
    };
    type Wave32NResSceneAccess = SceneTestAccess & {
      textResolution: number;
      cjkWrapCache: Map<string, string>;
      textFontMetricsCache: Map<string, { ascent: number; descent: number; fontSize: number }>;
      lastUpgradeOverlayValid: boolean;
      hoveredUpgradeIndex: number;
      upgradeDetailAppliedText: string;
      upgradeDetailAppliedCompact: boolean | null;
      upgradeDetailAppliedTextRes: number;
      upgradeDetailBody: Wave32NResText;
      syncCameraViewport: () => void;
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32NResSceneAccess;
    try {
      s.sim.phase = 'upgrade';
      s.sim.upgradeChoices = rollUpgradeChoices(s.sim);
      s.hoveredUpgradeIndex = 0;
      s.renderOverlays();

      expect(s.textResolution).toBe(2);
      expect(s.upgradeDetailBody.visible).toBe(true);
      expect(s.upgradeDetailAppliedText.length).toBeGreaterThan(0);
      expect(s.upgradeDetailAppliedTextRes).toBe(2);
      const setTextCallsInitial = s.upgradeDetailBody.setTextCalls;

      // Same textResolution reuses cached detail layout (0 extra setText calls)
      s.lastUpgradeOverlayValid = false;
      s.renderOverlays();
      expect(s.upgradeDetailBody.setTextCalls).toBe(setTextCallsInitial);

      // Seed both wrap/metrics caches, then trigger viewport resize changing textResolution 2 -> 3
      s.cjkWrapCache.set('wave32n-stale-wrap', 'wrapped');
      s.textFontMetricsCache.set('wave32n-stale-metrics', {
        ascent: 10,
        descent: 3,
        fontSize: 13,
      });
      s.scale.width = 1080;
      s.scale.height = 1920;
      s.syncCameraViewport();

      expect(s.textResolution).toBe(3);
      expect(s.cjkWrapCache.size).toBe(0);
      expect(s.textFontMetricsCache.size).toBe(0);
      expect(s.upgradeDetailAppliedTextRes).toBe(-1);

      s.renderOverlays();
      expect(s.upgradeDetailAppliedTextRes).toBe(3);
      expect(s.upgradeDetailBody.setTextCalls).toBeGreaterThan(setTextCallsInitial);
      const setTextCallsAtRes3 = s.upgradeDetailBody.setTextCalls;

      // Direct textResolution change (without clearing upgradeDetailAppliedText/Compact) MUST trigger detail relayout
      s.textResolution = 4;
      s.lastUpgradeOverlayValid = false;
      s.renderOverlays();
      expect(s.upgradeDetailBody.setTextCalls).toBeGreaterThan(setTextCallsAtRes3);
      expect(s.upgradeDetailAppliedTextRes).toBe(4);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('85. [Wave-32N] #3 cycleShakeAccessibility & cycleFlashAccessibility immediately refresh baked WebGL a11yPillsImage key on the same frame', () => {
    type TrackedImage = {
      textureKey: string;
      setTextureCalls: number;
      visible: boolean;
      setOrigin: () => TrackedImage;
      setDepth: () => TrackedImage;
      setScrollFactor: () => TrackedImage;
      setDisplaySize: () => TrackedImage;
      setVisible: (v: boolean) => TrackedImage;
      setTexture: (key: string) => TrackedImage;
      destroy: () => void;
    };
    type Wave32NA11ySceneAccess = SceneTestAccess & {
      lastA11yPillsKey: number;
      a11yPillsImage: TrackedImage | null;
      cycleShakeAccessibility: () => void;
      cycleFlashAccessibility: () => void;
      syncAccessibilityIconPills: () => void;
    };

    const scene = new AshtideScene();
    const s = scene as unknown as Wave32NA11ySceneAccess;
    const bakedTextureKeys = new Set<string>();
    let generateTextureCalls = 0;

    // Enable baked WebGL a11y icon pills path on this scene instance
    (s.game as unknown as { renderer: { type: number } }).renderer = { type: 2 };
    (s.textures as unknown as { exists: (k: string) => boolean; remove: (k: string) => void }).exists = (
      k: string,
    ) => bakedTextureKeys.has(k);
    (s.textures as unknown as { exists: (k: string) => boolean; remove: (k: string) => void }).remove = (
      k: string,
    ) => {
      bakedTextureKeys.delete(k);
    };
    const origAddGraphics = s.add.graphics;
    s.add.graphics = (() => {
      const g = origAddGraphics();
      g.generateTexture = (texKey?: string) => {
        generateTextureCalls += 1;
        if (typeof texKey === 'string') {
          bakedTextureKeys.add(texKey);
        }
        return g;
      };
      return g;
    }) as typeof s.add.graphics;
    s.add.image = ((_x?: number, _y?: number, key?: string) => {
      const img: TrackedImage = {
        textureKey: typeof key === 'string' ? key : '',
        setTextureCalls: 0,
        visible: true,
        setOrigin: () => img,
        setDepth: () => img,
        setScrollFactor: () => img,
        setDisplaySize: () => img,
        setVisible: (v: boolean) => {
          img.visible = v;
          return img;
        },
        setTexture: (nextKey: string) => {
          img.setTextureCalls += 1;
          img.textureKey = nextKey;
          return img;
        },
        destroy: () => {},
      };
      return img;
    }) as unknown as typeof s.add.image;

    scene.create();
    try {
      s.renderHud();
      expect(s.a11yPillsImage).not.toBeNull();
      expect(s.lastA11yPillsKey).toBe(10); // shake=2, flash=2 -> (2<<2)|2
      expect(s.a11yPillsImage!.textureKey).toBe('ashtide-a11y-pills-v1-10');
      const genAfterBoot = generateTextureCalls;

      // Cycle shake WITHOUT calling update()/renderHud(): baked a11yPillsImage MUST refresh immediately
      s.cycleShakeAccessibility();
      expect(s.lastA11yPillsKey).toBe(6); // shake=1, flash=2 -> (1<<2)|2
      expect(s.a11yPillsImage!.textureKey).toBe('ashtide-a11y-pills-v1-6');
      expect(s.a11yPillsImage!.setTextureCalls).toBe(1);
      expect(generateTextureCalls).toBe(genAfterBoot + 1);

      // Cycle flash WITHOUT calling update()/renderHud(): baked a11yPillsImage MUST refresh immediately
      s.cycleFlashAccessibility();
      expect(s.lastA11yPillsKey).toBe(5); // shake=1, flash=1 -> (1<<2)|1
      expect(s.a11yPillsImage!.textureKey).toBe('ashtide-a11y-pills-v1-5');
      expect(s.a11yPillsImage!.setTextureCalls).toBe(2);
      expect(generateTextureCalls).toBe(genAfterBoot + 2);

      // Key dedupe: redundant sync does 0 extra rebakes or setTexture calls
      s.syncAccessibilityIconPills();
      expect(s.a11yPillsImage!.setTextureCalls).toBe(2);
      expect(generateTextureCalls).toBe(genAfterBoot + 2);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('86. [Wave-32N] #5a Armory & Showcase handleArmoryClick hit priority matches getArmoryHitTargetId 100% while preserving storage sync & restart-confirm side effects', () => {
    type RectLike = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    type Wave32NHitSceneAccess = SceneTestAccess & {
      armoryMidRunRestartArmed: boolean;
      isPointInRect: (px: number, py: number, rect: RectLike) => boolean;
      getArmoryHitTargetId: (px: number, py: number, isTouch: boolean) => string | null;
      handleArmoryClick: (px: number, py: number, isTouch?: boolean) => void;
      getArmoryTurretSlotRect: (index: number) => RectLike;
      getArmoryBonusSlotRect: (index: number) => RectLike;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      closeTurretShowcase: () => void;
      stepTurretShowcase: (delta: -1 | 1, skipSync?: boolean) => void;
      handleShowcaseLaunchAction: (fromPointerClick: boolean) => void;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
      handleArmoryBonusSlotAction: (slotIndex: number) => void;
      closeArmoryResumeRun: (fromPointerClick?: boolean, allowAcknowledgeBootRecovery?: boolean) => void;
      requestArmoryLaunch: (
        fromPointerClick?: boolean,
        allowAcknowledgeBootRecovery?: boolean,
        bypassShowcaseAction?: boolean,
      ) => void;
    };

    const rectMatches = (a: RectLike, b: RectLike): boolean =>
      a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 300,
      totalAshEarned: 300,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as Wave32NHitSceneAccess;
    const origIsPointInRect = s.isPointInRect.bind(s);
    try {
      const turret0Rect = s.getArmoryTurretSlotRect(0);
      const bonus0Rect = s.getArmoryBonusSlotRect(0);
      const armoryLaunchRect: RectLike = { x: 90, y: 788, w: 360, h: 48 };
      const armoryResumeRect: RectLike = { x: 30, y: 788, w: 140, h: 48 };

      // 1. Armory main screen: preview button beats turret slot 0
      s.sim.phase = 'defeat';
      s.openArmory(0);
      const previewSpy = vi.spyOn(s, 'openTurretShowcase');
      const turretSpy = vi.spyOn(s, 'handleArmoryTurretAction');
      s.isPointInRect = (_px, _py, rect) =>
        rectMatches(rect, ARMORY_PREVIEW_BTN) || rectMatches(rect, turret0Rect);
      expect(s.getArmoryHitTargetId(0, 0, false)).toBe('preview');
      s.handleArmoryClick(0, 0, false);
      expect(previewSpy).toHaveBeenCalledTimes(1);
      expect(turretSpy).not.toHaveBeenCalled();
      expect(scene.getTurretShowcaseState().open).toBe(true);
      s.closeTurretShowcase();
      previewSpy.mockRestore();
      turretSpy.mockRestore();

      // 2. Armory main screen (post-settlement): launch button beats bonus slot 0 and still syncs storage first
      const syncSpy = vi.spyOn(scene.getMetaStore(), 'syncFromStorage');
      const launchSpy = vi.spyOn(s, 'requestArmoryLaunch').mockImplementation(() => {});
      const bonusSpy = vi.spyOn(s, 'handleArmoryBonusSlotAction');
      s.isPointInRect = (_px, _py, rect) =>
        rectMatches(rect, armoryLaunchRect) || rectMatches(rect, bonus0Rect);
      expect(s.getArmoryHitTargetId(0, 0, false)).toBe('launch');
      s.handleArmoryClick(0, 0, false);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(launchSpy).toHaveBeenCalledWith(true, expect.any(Boolean));
      expect(bonusSpy).not.toHaveBeenCalled();
      syncSpy.mockRestore();
      launchSpy.mockRestore();
      bonusSpy.mockRestore();

      // 3. Armory main screen (mid-run): resume button beats bonus slot 0
      s.sim.phase = 'combat';
      s.openArmory(0);
      const resumeSpy = vi.spyOn(s, 'closeArmoryResumeRun').mockImplementation(() => {});
      const bonusMidSpy = vi.spyOn(s, 'handleArmoryBonusSlotAction');
      s.isPointInRect = (_px, _py, rect) =>
        rectMatches(rect, armoryResumeRect) || rectMatches(rect, bonus0Rect);
      expect(s.getArmoryHitTargetId(0, 0, false)).toBe('resume');
      s.handleArmoryClick(0, 0, false);
      expect(resumeSpy).toHaveBeenCalledWith(true, expect.any(Boolean));
      expect(bonusMidSpy).not.toHaveBeenCalled();
      resumeSpy.mockRestore();
      bonusMidSpy.mockRestore();

      // 4. Showcase modal: prev & next switchers beat showcase launch button, and launch beats close
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.openTurretShowcase('ashrain', 'preview', false);
      const stepSpy = vi.spyOn(s, 'stepTurretShowcase').mockImplementation(() => {});
      const scLaunchSpy = vi.spyOn(s, 'handleShowcaseLaunchAction').mockImplementation(() => {});
      const scCloseSpy = vi.spyOn(s, 'closeTurretShowcase').mockImplementation(() => {});

      s.isPointInRect = (_px, _py, rect) =>
        rectMatches(rect, SHOWCASE_PREV_BTN) || rectMatches(rect, SHOWCASE_LAUNCH_BTN);
      expect(s.getArmoryHitTargetId(0, 0, false)).toBe('showcase_prev');
      s.handleArmoryClick(0, 0, false);
      expect(stepSpy).toHaveBeenCalledWith(-1, true);
      expect(scLaunchSpy).not.toHaveBeenCalled();

      stepSpy.mockClear();
      s.isPointInRect = (_px, _py, rect) =>
        rectMatches(rect, SHOWCASE_NEXT_BTN) || rectMatches(rect, SHOWCASE_LAUNCH_BTN);
      expect(s.getArmoryHitTargetId(0, 0, false)).toBe('showcase_next');
      s.handleArmoryClick(0, 0, false);
      expect(stepSpy).toHaveBeenCalledWith(1, true);
      expect(scLaunchSpy).not.toHaveBeenCalled();

      s.isPointInRect = (_px, _py, rect) =>
        rectMatches(rect, SHOWCASE_LAUNCH_BTN) || rectMatches(rect, SHOWCASE_CLOSE_BTN);
      expect(s.getArmoryHitTargetId(0, 0, false)).toBe('showcase_launch');
      s.handleArmoryClick(0, 0, false);
      expect(scLaunchSpy).toHaveBeenCalledWith(true);
      expect(scCloseSpy).not.toHaveBeenCalled();

      // Empty space click in Showcase still clears armoryMidRunRestartArmed
      s.isPointInRect = origIsPointInRect;
      s.armoryMidRunRestartArmed = true;
      s.handleArmoryClick(2, 2, false);
      expect(s.armoryMidRunRestartArmed).toBe(false);

      stepSpy.mockRestore();
      scLaunchSpy.mockRestore();
      scCloseSpy.mockRestore();
    } finally {
      s.isPointInRect = origIsPointInRect;
      s.events.emit('shutdown');
    }
  });

  it('87. [Wave-32N] #5b showcaseHintLabel zero-GC width scaling clamps oversized copy <= 352px (clearing prev/next buttons), restores 1 on short copy, and avoids cache-reset flicker', () => {
    type Wave32NHintText = {
      text: string;
      visible: boolean;
      width: number;
      scale: number;
      setScaleCalls: number;
    };
    type Wave32NHintSceneAccess = SceneTestAccess & {
      showcaseHintLabel: Wave32NHintText;
      lastShowcaseHintScale: number;
      showcaseInsufficientHintMs: number;
      showcaseInsufficientHintText: string;
      openTurretShowcase: (turretId: string, mode: 'unlock' | 'preview', applyLock?: boolean) => void;
      resetShowcaseActionCache: () => void;
      resetArmoryOverlayCache: () => void;
      clearShowcaseOverlayHudRefs: () => void;
    };

    const estimateHud11PxWidth = (text: string): number => {
      let units = 0;
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        units +=
          (code >= 0x3000 && code <= 0x9fff) ||
          (code >= 0xff00 && code <= 0xffef) ||
          (code >= 0x2160 && code <= 0x216f)
            ? 1
            : 0.58;
      }
      return units * 11;
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as Wave32NHintSceneAccess;
    try {
      s.sim.phase = 'defeat';
      s.openArmory(0);
      s.openTurretShowcase('ashrain', 'preview', false);
      s.renderOverlays();

      // 1. Short default hint keeps scale === 1 with 0 setScale calls
      expect(s.showcaseHintLabel.visible).toBe(true);
      expect(estimateHud11PxWidth(s.showcaseHintLabel.text)).toBeLessThanOrEqual(352);
      expect(s.showcaseHintLabel.scale).toBe(1);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(0);
      expect(s.lastShowcaseHintScale).toBe(1);

      // 2. Oversized hint text (> 352px) clamps scale into [0.72, 1) so rendered width <= 352px, clearing prev (right=88) and next (left=452) by >= 6px
      const oversizedHint =
        '还差 99999 灰烬 · 返回军械库可先强化全部可用升级项目再继续出击攒取灰烬';
      const oversizedRawW = estimateHud11PxWidth(oversizedHint);
      expect(oversizedRawW).toBeGreaterThan(352);
      s.showcaseInsufficientHintMs = 2200;
      s.showcaseInsufficientHintText = oversizedHint;
      s.renderOverlays();

      expect(s.showcaseHintLabel.text).toBe(oversizedHint);
      expect(s.showcaseHintLabel.scale).toBeGreaterThanOrEqual(0.72);
      expect(s.showcaseHintLabel.scale).toBeLessThan(1);
      const scaledW = oversizedRawW * s.showcaseHintLabel.scale;
      expect(scaledW).toBeLessThanOrEqual(352 + 1e-3);
      expect(270 - scaledW * 0.5).toBeGreaterThanOrEqual(
        SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w + 6 - 1e-3,
      );
      expect(270 + scaledW * 0.5).toBeLessThanOrEqual(SHOWCASE_NEXT_BTN.x - 6 + 1e-3);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(1);
      const clampedScale = s.showcaseHintLabel.scale;

      // 3. Steady-state idle frames produce 0 redundant setScale calls
      for (let f = 0; f < 30; f += 1) {
        scene.update(1000 + f * 16.67, 16.67);
      }
      expect(s.showcaseHintLabel.scale).toBe(clampedScale);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(1);

      // 4. Cache resets while Showcase remains open MUST NOT snap visible hint back to scale 1 (0 flicker / 0 churn)
      s.resetShowcaseActionCache();
      s.resetArmoryOverlayCache();
      expect(s.showcaseHintLabel.scale).toBe(clampedScale);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(1);
      s.renderOverlays();
      expect(s.showcaseHintLabel.scale).toBe(clampedScale);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(1);

      // 5. Reverting to short hint cleanly restores scale === 1
      s.showcaseInsufficientHintMs = 0;
      s.showcaseInsufficientHintText = '';
      s.renderOverlays();
      expect(s.showcaseHintLabel.scale).toBe(1);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(2);
      expect(s.lastShowcaseHintScale).toBe(1);

      // 6. Real Phaser wide-font rendered width (> 352px) also clamps and recovers cleanly
      s.showcaseHintLabel.width = 440;
      s.renderOverlays();
      expect(s.showcaseHintLabel.scale).toBeCloseTo(352 / 440, 6);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(3);
      s.showcaseHintLabel.width = 80;
      s.renderOverlays();
      expect(s.showcaseHintLabel.scale).toBe(1);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(4);

      // 7. clearShowcaseOverlayHudRefs resets cached scale to 1 for freshly created HUD
      s.showcaseInsufficientHintMs = 2200;
      s.showcaseInsufficientHintText = oversizedHint;
      s.renderOverlays();
      expect(s.lastShowcaseHintScale).toBeLessThan(1);
      s.clearShowcaseOverlayHudRefs();
      expect(s.lastShowcaseHintScale).toBe(1);
      s.showcaseInsufficientHintMs = 0;
      s.showcaseInsufficientHintText = '';
      s.renderOverlays();
      expect(s.showcaseHintLabel.scale).toBe(1);
      expect(s.showcaseHintLabel.setScaleCalls).toBe(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  describe('Option A: post-defeat contextual Armory bonus recommendation', () => {
    const baseGuidanceInput: ArmoryGuidanceInput = {
      affordableTurrets: 0,
      affordableCards: 0,
      affordableBonuses: 3,
      isTouchMode: false,
      isFromEndScreen: true,
      midRunChanged: false,
      activeMidRunProgress: false,
      saveFailed: false,
      devCardsReadOnly: false,
      affordableBonusIds: ['hull_reinforce', 'barrel_calibration', 'cooling_manifold'],
    };

    it('maps defeat causes to contextual recommended bonuses with fallbacks, suppression gates, width caps, and prototype safety', () => {
      // 1. Self-burn -> cooling_manifold ('防过热'), fallback -> hull_reinforce ('稳防线')
      const selfBurnRec: ArmoryRecommendedBonusView | null = resolveRecommendedArmoryBonus({
        isFromEndScreen: true,
        saveFailed: false,
        devCardsReadOnly: false,
        affordableBonuses: 2,
        lastDefeatCause: { isSelfBurn: true },
        affordableBonusIds: ['hull_reinforce', 'cooling_manifold'],
      });
      expect(selfBurnRec).toEqual({ bonusId: 'cooling_manifold', reasonTag: '防过热' });

      const selfBurnFallback = resolveRecommendedArmoryBonus({
        isFromEndScreen: true,
        saveFailed: false,
        devCardsReadOnly: false,
        affordableBonuses: 1,
        lastDefeatCause: { isSelfBurn: true },
        affordableBonusIds: ['hull_reinforce'],
      });
      expect(selfBurnFallback).toEqual({ bonusId: 'hull_reinforce', reasonTag: '稳防线' });

      // 2. Spitter / barrage -> barrel_calibration ('克远吐'), 20-Ash fallback -> hull_reinforce ('稳防线')
      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 3,
          lastDefeatCause: { enemyKind: 'ember-spitter', attackKind: 'spit' },
          affordableBonusIds: ['hull_reinforce', 'barrel_calibration', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'barrel_calibration', reasonTag: '克远吐' });

      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatCause: { enemyKind: 'ember-spitter', attackKind: 'spit' },
          // 20-Ash Run-1 case: barrel_calibration (22 Ash) not affordable -> falls back to hull_reinforce (20 Ash)
          affordableBonusIds: ['hull_reinforce', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'hull_reinforce', reasonTag: '稳防线' });

      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatCause: { enemyKind: 'ash-warden', isBoss: true, attackKind: 'barrage' },
          affordableBonusIds: ['hull_reinforce', 'barrel_calibration'],
        }),
      ).toEqual({ bonusId: 'barrel_calibration', reasonTag: '克远吐' });

      // 3. Surviving Boss close defeat -> barrel_calibration ('破首领'), fallback -> hull_reinforce ('稳防线')
      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 3,
          lastDefeatHadBoss: true,
          lastDefeatCause: { enemyKind: 'cinder-matriarch', isBoss: true, attackKind: 'melee' },
          affordableBonusIds: ['hull_reinforce', 'barrel_calibration', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'barrel_calibration', reasonTag: '破首领' });

      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatHadBoss: true,
          lastDefeatCause: null,
          affordableBonusIds: ['hull_reinforce', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'hull_reinforce', reasonTag: '稳防线' });

      // 4. Physical breach / melee defeat -> hull_reinforce ('稳防线'), fallback -> barrel_calibration ('提输出')
      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 3,
          lastDefeatCause: { enemyKind: 'rusher', attackKind: 'breach' },
          affordableBonusIds: ['hull_reinforce', 'barrel_calibration', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'hull_reinforce', reasonTag: '稳防线' });

      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatCause: { enemyKind: 'rusher', attackKind: 'breach' },
          affordableBonusIds: ['barrel_calibration', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'barrel_calibration', reasonTag: '提输出' });

      // 5. Suppression gates: omitted / victory / mid-run / saveFailed / devCardsReadOnly / 0 affordable / non-matching bonus
      expect(
        computeArmoryGuidanceView({
          ...baseGuidanceInput,
          lastDefeatCause: undefined,
          lastDefeatHadBoss: false,
        }).recommendedBonus,
      ).toBeNull();
      expect(
        computeArmoryGuidanceView({
          ...baseGuidanceInput,
          isFromEndScreen: false,
          lastDefeatCause: { isSelfBurn: true },
        }).recommendedBonus,
      ).toBeNull();
      expect(
        computeArmoryGuidanceView({
          ...baseGuidanceInput,
          saveFailed: true,
          lastDefeatCause: { isSelfBurn: true },
        }).recommendedBonus,
      ).toBeNull();
      expect(
        computeArmoryGuidanceView({
          ...baseGuidanceInput,
          devCardsReadOnly: true,
          lastDefeatCause: { isSelfBurn: true },
        }).recommendedBonus,
      ).toBeNull();
      expect(
        computeArmoryGuidanceView({
          ...baseGuidanceInput,
          affordableBonuses: 0,
          lastDefeatCause: { isSelfBurn: true },
        }).recommendedBonus,
      ).toBeNull();
      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 1,
          lastDefeatCause: { isSelfBurn: true },
          affordableBonusIds: ['ash_salvage'],
        }),
      ).toBeNull();

      // 6. Prototype / malformed inputs never spoof or throw
      const protoCause = Object.create({ isSelfBurn: true, attackKind: 'spit' }) as Record<string, unknown>;
      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatCause: protoCause,
          affordableBonusIds: ['hull_reinforce', 'cooling_manifold'],
        }),
      ).toEqual({ bonusId: 'hull_reinforce', reasonTag: '稳防线' });

      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatCause: 'bad-cause' as unknown as ArmoryGuidanceInput['lastDefeatCause'],
          affordableBonusIds: ['__proto__', 'constructor', 'toString'] as unknown as ArmoryGuidanceInput['affordableBonusIds'],
        }),
      ).toBeNull();

      expect(
        resolveRecommendedArmoryBonus({
          isFromEndScreen: true,
          affordableBonuses: 2,
          lastDefeatCause: [] as unknown as ArmoryGuidanceInput['lastDefeatCause'],
          affordableBonusIds: ['hull_reinforce', 'cooling_manifold'],
        }),
      ).toBeNull();

      // 7. Notice & header CJK width caps (<= 448px notice, <= 476px header) + only refines defaultNotice when bonuses-only
      const noticeCases: Array<{
        readonly label: string;
        readonly input: ArmoryGuidanceInput;
        readonly expectedBonusId: ArmoryRecommendedBonusView['bonusId'];
        readonly expectedTag: string;
      }> = [
        {
          label: 'desktop self-burn',
          input: { ...baseGuidanceInput, isTouchMode: false, lastDefeatCause: { isSelfBurn: true } },
          expectedBonusId: 'cooling_manifold',
          expectedTag: '防过热',
        },
        {
          label: 'touch self-burn',
          input: { ...baseGuidanceInput, isTouchMode: true, lastDefeatCause: { isSelfBurn: true } },
          expectedBonusId: 'cooling_manifold',
          expectedTag: '防过热',
        },
        {
          label: 'desktop boss close',
          input: { ...baseGuidanceInput, isTouchMode: false, lastDefeatHadBoss: true },
          expectedBonusId: 'barrel_calibration',
          expectedTag: '破首领',
        },
        {
          label: 'touch spitter',
          input: {
            ...baseGuidanceInput,
            isTouchMode: true,
            lastDefeatCause: { enemyKind: 'ember-spitter', attackKind: 'spit' },
          },
          expectedBonusId: 'barrel_calibration',
          expectedTag: '克远吐',
        },
        {
          label: 'desktop breach',
          input: {
            ...baseGuidanceInput,
            isTouchMode: false,
            lastDefeatCause: { enemyKind: 'rusher', attackKind: 'breach' },
          },
          expectedBonusId: 'hull_reinforce',
          expectedTag: '稳防线',
        },
      ];
      for (const tc of noticeCases) {
        const view = computeArmoryGuidanceView(tc.input);
        expect(view.recommendedBonus, tc.label).toEqual({
          bonusId: tc.expectedBonusId,
          reasonTag: tc.expectedTag,
        });
        expect(view.defaultNotice, tc.label).toContain(tc.expectedTag);
        expect(view.defaultNotice, tc.label).toContain('推荐');
        expect(estimateCjk12PxWidth(view.defaultNotice), tc.label).toBeLessThanOrEqual(
          ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
        );
        expect(estimateCjk13PxWidth(view.bonusesHeaderText), tc.label).toBeLessThanOrEqual(476);
      }

      // When a turret or card is ALSO affordable, defaultNotice keeps the standard turret/card copy while recommendedBonus remains active for the bonus slot
      const withTurretView = computeArmoryGuidanceView({
        ...baseGuidanceInput,
        affordableTurrets: 1,
        lastDefeatCause: { isSelfBurn: true },
      });
      expect(withTurretView.recommendedBonus).toEqual({
        bonusId: 'cooling_manifold',
        reasonTag: '防过热',
      });
      expect(withTurretView.defaultNotice).toBe('★ 可解锁 4 项新武装 · [Enter / Space / H] 出击');

      // Backward compatibility: omitted defeat context leaves defaultNotice & bonusesHeaderText 100% unchanged
      const legacyView = computeArmoryGuidanceView({
        ...baseGuidanceInput,
        affordableBonuses: 2,
      });
      expect(legacyView.recommendedBonus).toBeNull();
      expect(legacyView.defaultNotice).toBe('▼ 下方永久改装可解锁 2 项 · [Enter / Space / H] 出击');
      expect(legacyView.bonusesHeaderText).toBe('▼ 永久改装 · 可解锁 2 项（点击金框）');

      // 8. formatArmoryBonusSubtext strict 214px 11px-CJK width caps & clean fallback
      const subtextCases = [
        {
          perLevelText: '+3% 散热/级',
          currentValueText: '+3% 散热',
          level: 0,
          nextCost: 20,
          recommendedReasonTag: '防过热',
        },
        {
          perLevelText: '+2.5% 伤害/级',
          currentValueText: '+10% 伤害',
          level: 4,
          nextCost: 290,
          recommendedReasonTag: '破首领',
        },
        {
          perLevelText: '+2.5% 伤害/级',
          currentValueText: '+2.5% 伤害',
          level: 0,
          nextCost: 22,
          recommendedReasonTag: '克远吐',
        },
        {
          perLevelText: '+6 耐久/级',
          currentValueText: '+24 耐久',
          level: 4,
          nextCost: 260,
          recommendedReasonTag: '稳防线',
        },
      ];
      for (const sc of subtextCases) {
        const sub = formatArmoryBonusSubtext({
          isMaxed: false,
          ...sc,
        });
        expect(sub).toContain(`★推荐(${sc.recommendedReasonTag})`);
        expect(sub).toContain(`${sc.nextCost}灰`);
        expect(estimateCjk11PxWidth(sub)).toBeLessThanOrEqual(ARMORY_CARD_TILE_MAX_WIDTH_PX);
      }

      // Falls back cleanly to standard subtext when maxWidthPx is too tight or when maxed/unrecommended
      expect(
        formatArmoryBonusSubtext({
          isMaxed: false,
          level: 0,
          nextCost: 20,
          perLevelText: '+3% 散热/级',
          currentValueText: '+0% 散热',
          recommendedReasonTag: '防过热',
          maxWidthPx: 100,
        }),
      ).toBe('+3% 散热/级 · 升级 20 灰烬');

      expect(
        formatArmoryBonusSubtext({
          isMaxed: false,
          level: 1,
          nextCost: 85,
          perLevelText: '+3% 散热/级',
          currentValueText: '+3% 散热',
          recommendedReasonTag: null,
        }),
      ).toBe('当前 +3% 散热 · 下级 85 灰');

      expect(
        formatArmoryBonusSubtext({
          isMaxed: false,
          level: 0,
          nextCost: 20,
          perLevelText: '   ',
          currentValueText: '+0% 散热',
          recommendedReasonTag: '防过热',
        }),
      ).toBe('★推荐(防过热) · 20灰');

      expect(
        formatArmoryBonusSubtext({
          isMaxed: true,
          level: 5,
          nextCost: null,
          perLevelText: '+3% 散热/级',
          currentValueText: '+15% 散热',
          recommendedReasonTag: '防过热',
        }),
      ).toBe('已满级（累计 +15% 散热）');
    });

    it('renders matching post-defeat bonus recommendation rail/notice/subtext in AshtideScene for self-burn, spitter, and breach defeats and clears cleanly upon purchase with 0 steady-state redraws', () => {
      type RecSceneAccess = SceneTestAccess & {
        armoryNotice: string;
        lastFatalTurretHit: {
          readonly isSelfBurn?: boolean;
          readonly enemyKind?: string;
          readonly isBoss?: boolean;
          readonly attackKind?: 'breach' | 'melee' | 'spit' | 'barrage';
        } | null;
        armoryBonusSlots: Array<{
          titleText: { text: string; visible: boolean; style: { color: string } };
          subText: { text: string; visible: boolean; style: { color: string } };
        }>;
        getArmoryBonusSlotRect: (idx: number) => { x: number; y: number; w: number; h: number };
        consumeSimEvents: (events: readonly Record<string, unknown>[]) => void;
        renderOverlays: () => void;
      };

      const hasRecommendedTopRail = (
        gfx: RecSceneAccess['overlayGfx'],
        rect: { x: number; y: number; w: number; h: number },
      ): boolean =>
        gfx.fillRects.some(
          (r) =>
            r.color === 0xfde047 &&
            r.alpha === 1 &&
            r.x === rect.x + 5 &&
            r.y === rect.y + 2 &&
            r.w === rect.w - 7 &&
            r.h === 2,
        );

      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 25 });
      scene.create();
      const s = scene as unknown as RecSceneAccess;

      try {
        // --- Case 1: Real self-burn defeat -> recommends slot 2 (cooling_manifold / 散热歧管) ---
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 120,
            targetId: 0,
            damage: 20,
            remainingHp: 0,
            sourceX: 270,
            sourceY: 820,
            isSelfBurn: true,
          },
        ]);
        s.sim.phase = 'defeat';
        s.openArmory(0);
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toBe('▼ 防过热推荐「散热歧管」· 点击金框强化 · [Enter] 出击');
        expect(estimateCjk12PxWidth(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(
          ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX,
        );
        expect(s.armoryBonusSlots[2]!.titleText.text).toBe('散热歧管  Lv.0/5');
        expect(s.armoryBonusSlots[2]!.subText.text).toContain('★推荐(防过热)');
        expect(estimateCjk11PxWidth(s.armoryBonusSlots[2]!.subText.text)).toBeLessThanOrEqual(
          ARMORY_CARD_TILE_MAX_WIDTH_PX,
        );
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(2))).toBe(true);
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(0))).toBe(false);
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(1))).toBe(false);
        expect(s.overlayGfx.strokePathCalls).toBe(0);
        expect(s.overlayGfx.fillPathCalls).toBe(0);
        expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);

        // --- Case 2: Real spitter defeat -> recommends slot 1 (barrel_calibration / 膛线定标) ---
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 150,
            targetId: 77,
            damage: 15,
            remainingHp: 0,
            sourceX: 240,
            sourceY: 600,
            attackKind: 'spit',
          },
        ]);
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toBe('▼ 克远吐推荐「膛线定标」· 点击金框强化 · [Enter] 出击');
        expect(s.armoryBonusSlots[1]!.titleText.text).toBe('膛线定标  Lv.0/5');
        expect(s.armoryBonusSlots[1]!.subText.text).toContain('★推荐(克远吐)');
        expect(estimateCjk11PxWidth(s.armoryBonusSlots[1]!.subText.text)).toBeLessThanOrEqual(
          ARMORY_CARD_TILE_MAX_WIDTH_PX,
        );
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(1))).toBe(true);
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(2))).toBe(false);

        // --- Case 3: Real breach defeat -> recommends slot 0 (hull_reinforce / 壁垒补强) ---
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 180,
            targetId: 88,
            damage: 25,
            remainingHp: 0,
            sourceX: 270,
            sourceY: 790,
            attackKind: 'breach',
          },
        ]);
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toBe('▼ 稳防线推荐「壁垒补强」· 点击金框强化 · [Enter] 出击');
        expect(s.armoryBonusSlots[0]!.titleText.text).toBe('壁垒补强  Lv.0/5');
        expect(s.armoryBonusSlots[0]!.subText.text).toContain('★推荐(稳防线)');
        expect(estimateCjk11PxWidth(s.armoryBonusSlots[0]!.subText.text)).toBeLessThanOrEqual(
          ARMORY_CARD_TILE_MAX_WIDTH_PX,
        );
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(0))).toBe(true);
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(1))).toBe(false);

        // --- Case 3b: Surviving Boss in sim.ashers -> recommends slot 1 (barrel_calibration / 破首领) ---
        s.sim.ashers.push({
          id: 901,
          kind: 'tidebringer-ashwarden',
          tidebringerId: 'ashwarden',
          isBoss: true,
          hp: 120,
          maxHp: 600,
          shield: 0,
          maxShield: 0,
          x: 270,
          y: 360,
          vx: 0,
          vy: 0,
          radius: 30,
          armor: 0,
          reward: 0,
          contactDamage: 20,
          speed: 20,
          archetype: 'boss',
          isSplit: false,
        } as unknown as (typeof s.sim.ashers)[number]);
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe('▼ 破首领推荐「膛线定标」· 点击金框强化 · [Enter] 出击');
        expect(s.armoryBonusSlots[1]!.subText.text).toContain('★推荐(破首领)');
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(1))).toBe(true);
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(0))).toBe(false);

        // --- Case 3c: Victory & mid-run combat suppress recommendation even with non-null lastFatalTurretHit ---
        s.sim.phase = 'victory';
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe('▼ 下方永久改装可解锁 4 项 · [Enter / Space / H] 出击');
        expect(s.armoryBonusSlots[1]!.subText.text).not.toContain('★推荐');
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(1))).toBe(false);

        s.sim.phase = 'combat';
        s.renderOverlays();
        expect(s.armoryBonusSlots[0]!.subText.text).not.toContain('★推荐');
        expect(s.armoryBonusSlots[1]!.subText.text).not.toContain('★推荐');
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(0))).toBe(false);
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(1))).toBe(false);

        // Restore breach defeat state (without boss) before Case 4 purchase
        s.sim.ashers.length = 0;
        s.sim.phase = 'defeat';
        s.renderOverlays();
        expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(0))).toBe(true);

        // --- Case 4: Purchasing the recommended bonus (壁垒补强 Lv.1: 25 -> 5 Ash) immediately clears recommendation + 0 steady-state redraws ---
        const slot0Rect = s.getArmoryBonusSlotRect(0);
        s.handleArmoryClick(slot0Rect.x + slot0Rect.w * 0.5, slot0Rect.y + slot0Rect.h * 0.5, false);
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);
        expect(scene.getMetaStore().getState().ash).toBe(5);
        s.renderOverlays();

        expect(s.armoryNoticeLabel.text).toContain('已强化 壁垒补强 至 Lv.1');
        expect(s.armoryBonusSlots[0]!.subText.text).not.toContain('★推荐');
        expect(s.armoryBonusSlots[0]!.subText.text).toBe('当前 +6 耐久 · 下级 85 灰');
        for (let idx = 0; idx < 4; idx += 1) {
          expect(hasRecommendedTopRail(s.overlayGfx, s.getArmoryBonusSlotRect(idx))).toBe(false);
        }

        // Advance past 420ms celebratory pulse, then verify 30 idle frames perform 0 overlayGfx redraws
        for (let step = 0; step < 12; step += 1) {
          scene.update(1000 + step * 50, 50);
        }
        const steadyClears = s.overlayGfx.clearCalls;
        for (let f = 0; f < 30; f += 1) {
          scene.update(2000 + f * 16.67, 16.67);
        }
        expect(s.overlayGfx.clearCalls).toBe(steadyClears);
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

  it('88. [Wave-32P] Armory equipped turret border uses emerald 0x4ade80 so gold border (0xf59e0b + 0xfbbf24 bar) is 100% exclusive to affordable purchases', () => {
    type RectLike = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
    type FillRectRec = {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly color: number;
      readonly alpha: number;
    };
    type SlotTextView = {
      readonly titleText: { readonly text: string; readonly style: { readonly color: string } };
      readonly subText: { readonly text: string; readonly style: { readonly color: string } };
    };
    type Wave32PSceneAccess = SceneTestAccess & {
      armoryTurretSlots: readonly SlotTextView[];
      armoryBonusSlots: readonly SlotTextView[];
      getArmoryTurretSlotRect: (index: number) => RectLike;
      getArmoryCardSlotRect: (index: number) => RectLike;
      getArmoryBonusSlotRect: (index: number) => RectLike;
      handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
    };

    const getSlotBorderEdges = (
      rects: readonly FillRectRec[],
      slot: RectLike,
      thickness: number,
    ): FillRectRec[] =>
      rects.filter(
        (r) =>
          (r.x === slot.x && r.y === slot.y && r.w === slot.w && r.h === thickness) ||
          (r.x === slot.x &&
            r.y === slot.y + slot.h - thickness &&
            r.w === slot.w &&
            r.h === thickness) ||
          (r.x === slot.x &&
            r.y === slot.y + thickness &&
            r.w === thickness &&
            r.h === slot.h - thickness * 2) ||
          (r.x === slot.x + slot.w - thickness &&
            r.y === slot.y + thickness &&
            r.w === thickness &&
            r.h === slot.h - thickness * 2),
      );

    const isBorderEdgeOfRect = (r: FillRectRec, slot: RectLike, thickness: number): boolean =>
      (r.x === slot.x && r.y === slot.y && r.w === slot.w && r.h === thickness) ||
      (r.x === slot.x &&
        r.y === slot.y + slot.h - thickness &&
        r.w === slot.w &&
        r.h === thickness) ||
      (r.x === slot.x &&
        r.y === slot.y + thickness &&
        r.w === thickness &&
        r.h === slot.h - thickness * 2) ||
      (r.x === slot.x + slot.w - thickness &&
        r.y === slot.y + thickness &&
        r.w === thickness &&
        r.h === slot.h - thickness * 2);

    const hasGoldLeftAccentBar = (rects: readonly FillRectRec[], slot: RectLike): boolean =>
      rects.some(
        (r) =>
          r.x === slot.x + 2 &&
          r.y === slot.y + 2 &&
          r.w === 3 &&
          r.h === slot.h - 4 &&
          r.color === 0xfbbf24 &&
          r.alpha === 1,
      );

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 0 });
    scene.create();
    const s = scene as unknown as Wave32PSceneAccess;

    try {
      // 1. First defeat yielding exact 20 Ash (2 affordable permanent bonuses: 壁垒补强 & 散热歧管; default turret 骤雨 equipped)
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 420, outcome: 'defeat', finalTide: 4, kills: 100, score: 1100 },
      ]);
      expect(scene.getMetaStore().getState().ash).toBe(20);
      expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');

      s.openArmory(0);
      s.renderOverlays();

      const slot0Rect = s.getArmoryTurretSlotRect(0);
      expect(s.armoryTurretSlots[0]!.titleText.text).toContain('骤雨');
      expect(s.armoryTurretSlots[0]!.subText.text).toBe('已装配出战');
      expect(s.armoryTurretSlots[0]!.subText.style.color).toBe('#4ade80');

      // Equipped turret slot 0 border MUST be 2px emerald 0x4ade80 with zero 0xfbbf24 / 0xf59e0b gold borders
      const slot0Borders2px = getSlotBorderEdges(s.overlayGfx.fillRects, slot0Rect, 2);
      expect(slot0Borders2px).toHaveLength(4);
      for (const edge of slot0Borders2px) {
        expect(edge.color).toBe(0x4ade80);
        expect(edge.alpha).toBe(1);
      }
      const slot0GoldBorders = [1, 1.5, 2].flatMap((t) =>
        getSlotBorderEdges(s.overlayGfx.fillRects, slot0Rect, t).filter(
          (r) => r.color === 0xfbbf24 || r.color === 0xf59e0b,
        ),
      );
      expect(slot0GoldBorders).toHaveLength(0);
      // WCAG 1.4.11 non-text contrast >= 3.0:1 against card fill 0x1d293a & panel bg 0x11151d
      expect(contrastRatioHex(0x4ade80, 1, 0x1d293a)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(0x4ade80, 1, 0x11151d)).toBeGreaterThanOrEqual(3.0);

      // 2. Full-screen gold borders (0xf59e0b 2px border + 0xfbbf24 3px left accent bar) belong 100% uniquely to the 2 affordable bonuses
      const bonus0Rect = s.getArmoryBonusSlotRect(0);
      const bonus2Rect = s.getArmoryBonusSlotRect(2);
      expect(s.armoryBonusSlots[0]!.titleText.text).toContain('壁垒补强');
      expect(s.armoryBonusSlots[2]!.titleText.text).toContain('散热歧管');

      const allSlots: ReadonlyArray<{ readonly id: string; readonly rect: RectLike }> = [
        ...Array.from({ length: 6 }, (_, i) => ({
          id: `turret:${i}`,
          rect: s.getArmoryTurretSlotRect(i),
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          id: `card:${i}`,
          rect: s.getArmoryCardSlotRect(i),
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          id: `bonus:${i}`,
          rect: s.getArmoryBonusSlotRect(i),
        })),
      ];

      const goldBorderSlotIds = allSlots
        .filter((slot) =>
          [1, 1.5, 2].some((t) =>
            getSlotBorderEdges(s.overlayGfx.fillRects, slot.rect, t).some(
              (r) => r.color === 0xf59e0b || r.color === 0xfbbf24,
            ),
          ),
        )
        .map((slot) => slot.id);
      const goldAccentSlotIds = allSlots
        .filter((slot) => hasGoldLeftAccentBar(s.overlayGfx.fillRects, slot.rect))
        .map((slot) => slot.id);

      expect(goldBorderSlotIds).toEqual(['bonus:0', 'bonus:2']);
      expect(goldAccentSlotIds).toEqual(['bonus:0', 'bonus:2']);

      for (const rect of [bonus0Rect, bonus2Rect]) {
        const edges = getSlotBorderEdges(s.overlayGfx.fillRects, rect, 2);
        expect(edges).toHaveLength(4);
        for (const edge of edges) {
          expect(edge.color).toBe(0xf59e0b);
          expect(edge.alpha).toBe(1);
        }
        expect(hasGoldLeftAccentBar(s.overlayGfx.fillRects, rect)).toBe(true);
      }

      // Full-screen sweep: every gold border strip (w <= 2 || h <= 2) anywhere in overlayGfx MUST lie strictly on bonus:0 or bonus:2
      const screenGoldBorderRects = s.overlayGfx.fillRects.filter(
        (r) => (r.color === 0xf59e0b || r.color === 0xfbbf24) && (r.w <= 2 || r.h <= 2),
      );
      expect(screenGoldBorderRects).toHaveLength(8);
      for (const r of screenGoldBorderRects) {
        expect(r.color).toBe(0xf59e0b);
        expect(isBorderEdgeOfRect(r, bonus0Rect, 2) || isBorderEdgeOfRect(r, bonus2Rect, 2)).toBe(
          true,
        );
      }

      // Full-screen sweep: every gold 3px card accent bar (excluding the 20px section header spotlight rail) belongs strictly to bonus:0 or bonus:2
      const screenGoldCardAccentBars = s.overlayGfx.fillRects.filter(
        (r) => r.color === 0xfbbf24 && r.w === 3 && r.h > 20,
      );
      expect(screenGoldCardAccentBars).toHaveLength(2);
      for (const bar of screenGoldCardAccentBars) {
        const matchesBonus0 =
          bar.x === bonus0Rect.x + 2 &&
          bar.y === bonus0Rect.y + 2 &&
          bar.h === bonus0Rect.h - 4;
        const matchesBonus2 =
          bar.x === bonus2Rect.x + 2 &&
          bar.y === bonus2Rect.y + 2 &&
          bar.h === bonus2Rect.h - 4;
        expect(matchesBonus0 || matchesBonus2).toBe(true);
      }

      // 3. Equipping another unlocked turret switches emerald 0x4ade80 border to the new slot and reverts the old slot to 0x8194ad
      scene.getMetaStore().resetForTesting({
        ash: 20,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
      });
      s.renderOverlays();

      const slot1Rect = s.getArmoryTurretSlotRect(1);
      const slot1PreBorders = getSlotBorderEdges(s.overlayGfx.fillRects, slot1Rect, 1);
      expect(slot1PreBorders).toHaveLength(4);
      for (const edge of slot1PreBorders) {
        expect(edge.color).toBe(0x8194ad);
      }

      s.handleArmoryTurretAction(1, true);
      s.renderOverlays();

      expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
      expect(s.armoryTurretSlots[1]!.subText.text).toBe('已装配出战');
      expect(s.armoryTurretSlots[1]!.subText.style.color).toBe('#4ade80');

      const slot1EquippedBorders = getSlotBorderEdges(s.overlayGfx.fillRects, slot1Rect, 2);
      expect(slot1EquippedBorders).toHaveLength(4);
      for (const edge of slot1EquippedBorders) {
        expect(edge.color).toBe(0x4ade80);
        expect(edge.alpha).toBe(1);
      }
      expect(
        getSlotBorderEdges(s.overlayGfx.fillRects, slot1Rect, 2).filter(
          (r) => r.color === 0xfbbf24 || r.color === 0xf59e0b,
        ),
      ).toHaveLength(0);

      const slot0RevertedBorders = getSlotBorderEdges(s.overlayGfx.fillRects, slot0Rect, 1);
      expect(slot0RevertedBorders).toHaveLength(4);
      for (const edge of slot0RevertedBorders) {
        expect(edge.color).toBe(0x8194ad);
        expect(edge.alpha).toBe(1);
      }
      expect(getSlotBorderEdges(s.overlayGfx.fillRects, slot0Rect, 2)).toHaveLength(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('89. [Commit M9] formatUpgradeDetailTitle appends owned synergy or same-archetype card names within 416px 12.5px-CJK content width budget', () => {
    expect(UPGRADE_DETAIL_TITLE_MAX_WIDTH_PX).toBe(416);

    // 1. Plain baseline when no synergy/same-archetype partner exists (plus empty/whitespace cardName)
    expect(formatUpgradeDetailTitle({ cardName: '换档脉涌' })).toBe('精确数值 · 换档脉涌');
    expect(
      formatUpgradeDetailTitle({
        cardName: '   ',
        synergyPartnerNames: ['杀烬急冷'],
      }),
    ).toBe('精确数值 · 协同：杀烬急冷');
    expect(formatUpgradeDetailTitle({ cardName: '' })).toBe('精确数值');
    expect(
      formatUpgradeDetailTitle({
        cardName: '换档脉涌',
        synergyPartnerNames: ['', '   ', null as unknown as string, 123 as unknown as string],
        sameArchetypeNames: [],
      }),
    ).toBe('精确数值 · 换档脉涌');

    // 2. Single and dual synergy partner names (with deduplication)
    expect(
      formatUpgradeDetailTitle({
        cardName: '换档脉涌',
        synergyPartnerNames: ['杀烬急冷', '杀烬急冷'],
      }),
    ).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷');

    const dualSynergy = formatUpgradeDetailTitle({
      cardName: '换档脉涌',
      synergyPartnerNames: ['杀烬急冷', '红线稳压阀'],
    });
    expect(dualSynergy).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷 / 红线稳压阀');
    expect(estimateCjk12PxWidth(dualSynergy) * (12.5 / 12)).toBeLessThanOrEqual(
      UPGRADE_DETAIL_TITLE_MAX_WIDTH_PX,
    );

    // 3. 3+ synergy partners compact cleanly into `+N`
    const tripleSynergy = formatUpgradeDetailTitle({
      cardName: '换档脉涌',
      synergyPartnerNames: ['杀烬急冷', '红线稳压阀', '骤冷卸压弹'],
    });
    expect(tripleSynergy).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷 +2');

    // 4. Direct synergy strictly outranks same-archetype names; same-archetype shows when synergy is empty
    expect(
      formatUpgradeDetailTitle({
        cardName: '换档脉涌',
        synergyPartnerNames: ['杀烬急冷'],
        sameArchetypeNames: ['熔芯泄爆'],
      }),
    ).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷');

    expect(
      formatUpgradeDetailTitle({
        cardName: '骤冷卸压弹',
        sameArchetypeNames: ['杀烬急冷'],
      }),
    ).toBe('精确数值 · 骤冷卸压弹 · 同系：杀烬急冷');

    // 5. Default 416px budget prevents long 7-CJK card + two 8-CJK partners (438.9px, previously <=444px) from overflowing right panel border
    const longPairDefault = formatUpgradeDetailTitle({
      cardName: '高压蓄能震荡炮',
      synergyPartnerNames: ['复合热导散热塔桩', '重型电磁稳压护板'],
    });
    expect(longPairDefault).toBe('精确数值 · 高压蓄能震荡炮 · 协同：复合热导散热塔桩 +1');
    expect(estimateCjk12PxWidth(longPairDefault) * (12.5 / 12)).toBeLessThanOrEqual(416);

    // 6. Tight maxWidthPx falls back gracefully across all 3 tiers without overflowing or truncating cardName
    expect(
      formatUpgradeDetailTitle({
        cardName: '换档脉涌',
        synergyPartnerNames: ['杀烬急冷', '红线稳压阀'],
        maxWidthPx: 260,
      }),
    ).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷 +1');

    expect(
      formatUpgradeDetailTitle({
        cardName: '换档脉涌',
        synergyPartnerNames: ['杀烬急冷', '红线稳压阀'],
        maxWidthPx: 240,
      }),
    ).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷');

    expect(
      formatUpgradeDetailTitle({
        cardName: '换档脉涌',
        synergyPartnerNames: ['杀烬急冷'],
        maxWidthPx: 140,
      }),
    ).toBe('精确数值 · 换档脉涌');

    // 7. Non-finite / non-positive maxWidthPx falls back safely to default 416px budget
    for (const badWidth of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        formatUpgradeDetailTitle({
          cardName: '换档脉涌',
          synergyPartnerNames: ['杀烬急冷', '红线稳压阀'],
          maxWidthPx: badWidth,
        }),
      ).toBe('精确数值 · 换档脉涌 · 协同：杀烬急冷 / 红线稳压阀');
    }
  });

  it('90. [Commit M11] formatUpgradeSubHint highlights T3 onboarding build-link with Tide-1 card name across Desktop & Touch within 460px 15px-CJK budget', () => {
    expect(UPGRADE_SUBHINT_MAX_WIDTH_PX).toBe(460);

    // 1. Standard baselines (rule_card & field_tuning, desktop & touch) match exact legacy strings & unhighlighted state
    expect(
      formatUpgradeSubHint({ isTouchMode: false, isFieldTuning: false, keyHintList: '1/2/3' }),
    ).toEqual({ text: '点击或按 1/2/3 选卡 · 悬停查看精确数值', highlighted: false });
    expect(
      formatUpgradeSubHint({ isTouchMode: true, isFieldTuning: false, keyHintList: '1/2/3' }),
    ).toEqual({ text: '轻点选卡 · 长按卡片查看精确数值', highlighted: false });
    expect(
      formatUpgradeSubHint({ isTouchMode: false, isFieldTuning: true, keyHintList: '1/2/3' }),
    ).toEqual({ text: '点击卡片或按数字键 1/2/3 挑选一项野战整备', highlighted: false });
    expect(
      formatUpgradeSubHint({ isTouchMode: true, isFieldTuning: true, keyHintList: '1/2/3' }),
    ).toEqual({ text: '轻点一张卡片挑选野战整备', highlighted: false });

    // 2. T3 onboarding with direct synergy: Desktop & Touch (zero PC keybind leakage on touch!)
    const desktopSynergy = formatUpgradeSubHint({
      isTouchMode: false,
      isFieldTuning: false,
      keyHintList: '1/2/3',
      isOnboardingT3BuildLink: true,
      hasDirectSynergy: true,
      hasSameArchetype: true,
      ownedCardName: '肩装自律机炮',
    });
    expect(desktopSynergy).toEqual({
      text: '亮标「协同」与「肩装自律机炮」联动 · 按 1/2/3 选卡',
      highlighted: true,
    });

    const touchSynergy = formatUpgradeSubHint({
      isTouchMode: true,
      isFieldTuning: false,
      keyHintList: '1/2/3',
      isOnboardingT3BuildLink: true,
      hasDirectSynergy: true,
      hasSameArchetype: false,
      ownedCardName: '肩装自律机炮',
    });
    expect(touchSynergy).toEqual({
      text: '亮标「协同」与「肩装自律机炮」联动 · 轻点选 / 长按看详情',
      highlighted: true,
    });
    expect(touchSynergy.text).not.toMatch(/1\s*\/\s*2|\[|数字键|按\s*\d|悬停/);

    // 3. T3 onboarding with same-archetype only (no direct synergy)
    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: false,
        keyHintList: '1/2/3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: false,
        hasSameArchetype: true,
        ownedCardName: '杀烬急冷',
      }),
    ).toEqual({
      text: '亮标「同系」与「杀烬急冷」同流派 · 按 1/2/3 选卡',
      highlighted: true,
    });
    expect(
      formatUpgradeSubHint({
        isTouchMode: true,
        isFieldTuning: false,
        keyHintList: '1/2/3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: false,
        hasSameArchetype: true,
        ownedCardName: '杀烬急冷',
      }),
    ).toEqual({
      text: '亮标「同系」与「杀烬急冷」同流派 · 轻点选 / 长按看详情',
      highlighted: true,
    });

    // 4. Suppressed cleanly on field_tuning, missing ownedCardName, or no active build link
    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: true,
        keyHintList: '1/2/3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: true,
        ownedCardName: '杀烬急冷',
      }).highlighted,
    ).toBe(false);
    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: false,
        keyHintList: '1/2/3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: true,
        ownedCardName: '   ',
      }),
    ).toEqual({ text: '点击或按 1/2/3 选卡 · 悬停查看精确数值', highlighted: false });
    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: false,
        keyHintList: '1/2/3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: false,
        hasSameArchetype: false,
        ownedCardName: '杀烬急冷',
      }).highlighted,
    ).toBe(false);

    // 5. Strict monotonic three-tier width fallback (Tier 1 > Tier 2 > Tier 3 -> Baseline) on BOTH Touch & Desktop
    expect(
      formatUpgradeSubHint({
        isTouchMode: true,
        isFieldTuning: false,
        keyHintList: '1 / 2 / 3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: true,
        ownedCardName: '肩装自律机炮',
        maxWidthPx: 360,
      }),
    ).toEqual({ text: '亮标卡与「肩装自律机炮」联动 · 轻点选卡', highlighted: true });

    // Monotonic even for 4-char cards: tier2 ('亮标卡与「杀烬急冷」联动 · 轻点选卡' = 265.5px) > tier3 ('亮标卡与首卡联动 · 轻点选卡' = 205.5px)
    expect(
      formatUpgradeSubHint({
        isTouchMode: true,
        isFieldTuning: false,
        keyHintList: '1 / 2 / 3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: true,
        ownedCardName: '杀烬急冷',
        maxWidthPx: 250,
      }),
    ).toEqual({ text: '亮标卡与首卡联动 · 轻点选卡', highlighted: true });

    expect(
      formatUpgradeSubHint({
        isTouchMode: true,
        isFieldTuning: false,
        keyHintList: '1 / 2 / 3',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: true,
        ownedCardName: '肩装自律机炮',
        maxWidthPx: 180,
      }),
    ).toEqual({ text: '轻点选卡 · 长按卡片查看精确数值', highlighted: false });

    // Desktop 4-choice ('1 / 2 / 3 / 4') + 6-char same-archetype card falls back cleanly to Tier 2 (423px <= 460px), Tier 3 (333px <= 360px), and Baseline
    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: false,
        keyHintList: '1 / 2 / 3 / 4',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: false,
        hasSameArchetype: true,
        ownedCardName: '路肩自律哨炮',
      }),
    ).toEqual({ text: '亮标卡与「路肩自律哨炮」同流派 · 按 1 / 2 / 3 / 4 选卡', highlighted: true });

    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: false,
        keyHintList: '1 / 2 / 3 / 4',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: false,
        hasSameArchetype: true,
        ownedCardName: '路肩自律哨炮',
        maxWidthPx: 360,
      }),
    ).toEqual({ text: '亮标卡与首卡同流派 · 按 1 / 2 / 3 / 4 选卡', highlighted: true });

    expect(
      formatUpgradeSubHint({
        isTouchMode: false,
        isFieldTuning: false,
        keyHintList: '1 / 2 / 3 / 4',
        isOnboardingT3BuildLink: true,
        hasDirectSynergy: false,
        hasSameArchetype: true,
        ownedCardName: '路肩自律哨炮',
        maxWidthPx: 240,
      }),
    ).toEqual({ text: '点击或按 1 / 2 / 3 / 4 选卡 · 悬停查看精确数值', highlighted: false });

    // 6. Non-finite / non-positive maxWidthPx falls back safely to default 460px budget
    for (const badWidth of [Number.NaN, 0, -10, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        formatUpgradeSubHint({
          isTouchMode: false,
          isFieldTuning: false,
          keyHintList: '1/2/3',
          isOnboardingT3BuildLink: true,
          hasDirectSynergy: true,
          ownedCardName: '杀烬急冷',
          maxWidthPx: badWidth,
        }),
      ).toEqual({
        text: '亮标「协同」与「杀烬急冷」联动 · 按 1/2/3 选卡',
        highlighted: true,
      });
    }
  });
});
