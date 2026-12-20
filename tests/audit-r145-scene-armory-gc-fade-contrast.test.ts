import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessibilitySettings } from '../src/render/config.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import { getCardVisualMeta } from '../src/data/cardsExpansion.ts';
import type { TurretId } from '../src/data/types.ts';
import type { SimState } from '../src/sim/index.ts';
import type {
  MetaBonusCatalogEntry,
  MetaCatalogSnapshot,
  MetaLoadStatus,
} from '../src/meta/index.ts';
import type {
  ArmoryCardTileSubtextInput,
  ArmoryGuidanceInput,
  ArmoryHeaderStatusOptions,
  FormatArmoryBonusSubtextInput,
  SettlementFatalCause,
} from '../src/game/settlementFlow.ts';
import type { Rect } from '../src/game/armoryShowcaseRenderer.ts';
import type { OnboardingViewState } from '../src/game/onboardingFlow.ts';
import {
  CLIMAX_OUTRO_BANNER_PLATE_HEX,
  CLIMAX_OUTRO_BANNER_RECT,
  type ClimaxFlashAccessibility,
  type ClimaxVictoryOutroSnapshot,
} from '../src/render/victoryOutro.ts';

const callLog = vi.hoisted(() => ({
  headerCalls: 0,
  guidanceCalls: 0,
  cardSubCalls: 0,
  bonusSubCalls: 0,
  reset() {
    this.headerCalls = 0;
    this.guidanceCalls = 0;
    this.cardSubCalls = 0;
    this.bonusSubCalls = 0;
  },
}));

vi.mock('../src/game/settlementFlow.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/settlementFlow.ts')>();
  return {
    ...actual,
    formatArmoryHeaderStatus: (
      status: MetaLoadStatus,
      options?: ArmoryHeaderStatusOptions,
    ) => {
      callLog.headerCalls += 1;
      return actual.formatArmoryHeaderStatus(status, options);
    },
    computeArmoryGuidanceView: (input: ArmoryGuidanceInput) => {
      callLog.guidanceCalls += 1;
      return actual.computeArmoryGuidanceView(input);
    },
    formatArmoryCardTileSubtext: (input: ArmoryCardTileSubtextInput) => {
      callLog.cardSubCalls += 1;
      return actual.formatArmoryCardTileSubtext(input);
    },
    formatArmoryBonusSubtext: (input: FormatArmoryBonusSubtextInput) => {
      callLog.bonusSubCalls += 1;
      return actual.formatArmoryBonusSubtext(input);
    },
  };
});

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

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
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
    public setScaleCalls = 0;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this {
      this.scale = s;
      this.setScaleCalls += 1;
      return this;
    }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
    public setStroke(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class SpyGraphics {
    public color = 0;
    public alpha = 1;
    public clearCount = 0;
    public nanCount = 0;
    public rects: RecordedRect[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCount += 1;
      this.rects.length = 0;
      this.nanCount = 0;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        if (!Number.isFinite(nums[i]!)) {
          this.nanCount += 1;
        }
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h, this.alpha);
      this.rects.push({ color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new SpyGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene, formatLockSeconds } from '../src/game/AshtideScene.ts';
import {
  formatArmoryBonusSubtext as actualFormatArmoryBonusSubtext,
  formatArmoryCardTileSubtext as actualFormatArmoryCardTileSubtext,
  formatArmoryHeaderStatus as actualFormatArmoryHeaderStatus,
} from '../src/game/settlementFlow.ts';
import { MetaProgressionStore } from '../src/meta/index.ts';
import { ONBOARDING_BANNER_RECT, ONBOARDING_TOUCH_COLORS } from '../src/game/onboardingTouchRenderer.ts';

interface SpyGfxInst {
  clearCount: number;
  nanCount: number;
  rects: RecordedRect[];
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  alpha: number;
  visible: boolean;
  scale: number;
  setScaleCalls: number;
  style: Record<string, unknown>;
}

interface SlotProbe {
  titleText: TextProbe;
  subText: TextProbe;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  metaStore: MetaProgressionStore | null;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  hudGfx: SpyGfxInst;
  overlayGfx: SpyGfxInst;
  armoryOpen: boolean;
  armoryNotice: string;
  armoryUnlockPulseMs: number;
  armoryUnlockPulseRect: Rect | null;
  armoryLockedPulseMs: number;
  armoryLockedPulseRect: Rect | null;
  lastFatalTurretHit: SettlementFatalCause | null;
  metaStoreRevision: number;
  latchedBootSaveStatus: MetaLoadStatus | null;
  lastArmoryStatsFooterScale: number;
  bannerTimerMs: number;
  climaxVictoryTriggeredThisRun: boolean;
  ac: {
    h: unknown;
    g: unknown;
    sn?: MetaCatalogSnapshot | null;
    tx?: string[];
    fs?: number;
  };
  touchTracker: {
    isTouchModeActive(): boolean;
    onPointerDown(ev: { pointerId: number; wasTouch: boolean; nowMs: number }): void;
  };
  onboardingFlow: {
    isDisabled(): boolean;
    getViewState(input: unknown, out?: OnboardingViewState): OnboardingViewState;
  };
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        warningProgress: number;
        warningIntensity: number;
        edgePulseAlpha: number;
        edgeIsSteady: boolean;
        edgeColor: number;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
        bannerTitle: string;
        bannerSubtitle: string;
      };
      bar: {
        visible: boolean;
        alpha: number;
      };
    };
  };
  climaxVictoryOutro: {
    start(isClimax: boolean, a11y: ClimaxFlashAccessibility): void;
    update(dtMs: number, a11y: ClimaxFlashAccessibility): void;
    isHoldingSettlement(): boolean;
    getSnapshot(): ClimaxVictoryOutroSnapshot;
  };
  armoryHeaderAsh: TextProbe;
  armoryNoticeLabel: TextProbe;
  armoryProgressLabel: TextProbe;
  armoryStatsFooter: TextProbe;
  armoryTurretSlots: SlotProbe[];
  armoryCardSlots: SlotProbe[];
  armoryBonusSlots: SlotProbe[];
  bossWarningTitleLabel: TextProbe;
  bossWarningSubLabel: TextProbe;
  climaxBannerTitleLabel: TextProbe;
  climaxBannerSubLabel: TextProbe;
  onboardingStepTagLabel: TextProbe;
  onboardingConfirmLabel: TextProbe;
  getMetaStore(): MetaProgressionStore;
  getSelectedArmoryTurretId(fallback: TurretId): TurretId;
  isMetaSaveFailed(): boolean;
  isMetaFutureVersionConflict(): boolean;
  isMetaPersistenceDisabled(): boolean;
  formatBonusPerLevel(entry: MetaBonusCatalogEntry): string;
  formatBonusValue(entry: MetaBonusCatalogEntry): string;
  openArmory(lockMs?: number): void;
  closeArmoryResumeRun(): void;
  resetArmoryOverlayCache(): void;
  renderOverlays(): void;
  renderArmoryOverlay(g: SpyGfxInst, useDerivedCache?: boolean): void;
  drawBossHudAndWarning(g: SpyGfxInst): void;
  renderOnboardingHud(g: SpyGfxInst, hudFastPath?: boolean): void;
}

const mountedScenes: SceneProbe[] = [];

function createMemoryStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function mountScene(): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  const s = scene as unknown as SceneProbe;
  s.metaStore = new MetaProgressionStore(createMemoryStorage());
  scene.create();
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  s.prefersReducedMotion = false;
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

const clamp01 = (v: number): number => (Number.isNaN(v) || v < 0 ? 0 : v > 1 ? 1 : v);
const expectedFadeLabelAlpha = (a: number): number => {
  const c = clamp01(a);
  return c <= 0 ? 0 : c >= 1 ? 1 : Math.min(1, Math.max(c, Math.sqrt(c) * 1.12));
};

type Rgb = readonly [number, number, number];
function parseHexColor(color: number | string): Rgb {
  const n =
    typeof color === 'number'
      ? color & 0xffffff
      : Number.parseInt(color.replace(/^#/, ''), 16) & 0xffffff;
  return [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function blendOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = clamp01(alpha);
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function relativeLuminance(rgb: Rgb): number {
  const ch = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
}

function contrastRatio(c1: Rgb, c2: Rgb): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('[R145-2A · P2] renderArmoryOverlay(g, true) Zero-GC 60Hz Text & Formatter Cache', () => {
  it('hits cached headerAsh, 6 turret titles/subs, 4 card subs, 4 bonus titles/subs, progressText, and footerText+scale across 45 60Hz pulse frames while keeping useDerivedCache=false uncached', () => {
    const { s } = mountScene();
    const store = s.getMetaStore();
    store.resetForTesting();
    store.settleRun({ outcome: 'defeat', finalTide: 8, kills: 90 });

    s.sim.phase = 'defeat';
    s.lastFatalTurretHit = { isSelfBurn: true, isBoss: false };
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    s.resetArmoryOverlayCache();

    // Verify preallocated fixed-length text cache array exists on this.ac (27 slots: 6+6 turrets, 4 cards, 4+4 bonuses, headerAsh, progress, footer)
    expect(Array.isArray(s.ac.tx)).toBe(true);
    expect(s.ac.tx).toHaveLength(27);
    const txRef = s.ac.tx;

    const perLevelSpy = vi.spyOn(s, 'formatBonusPerLevel');
    const bonusValSpy = vi.spyOn(s, 'formatBonusValue');
    callLog.reset();
    s.overlayGfx.clearCount = 0;

    const pulseRect: Rect = { x: 40, y: 180, w: 220, h: 56 };
    for (let frame = 0; frame < 30; frame += 1) {
      s.armoryUnlockPulseMs = Math.max(1, 420 - frame * 14);
      s.armoryUnlockPulseRect = pulseRect;
      s.renderOverlays();
    }
    s.armoryUnlockPulseMs = 0;
    s.armoryUnlockPulseRect = null;
    for (let frame = 0; frame < 15; frame += 1) {
      s.armoryLockedPulseMs = Math.max(1, 360 - frame * 20);
      s.armoryLockedPulseRect = pulseRect;
      s.renderOverlays();
    }

    // Confirm overlay actually redrew on the 60Hz pulse frames
    expect(s.overlayGfx.clearCount).toBeGreaterThanOrEqual(40);
    // Card & bonus subtext formatters called ONLY on Frame 0 (4 each), 0 calls on all 44 subsequent frames!
    expect(callLog.cardSubCalls, 'formatArmoryCardTileSubtext called only once per card on Frame 0').toBe(4);
    expect(callLog.bonusSubCalls, 'formatArmoryBonusSubtext called only once per bonus on Frame 0').toBe(4);
    expect(perLevelSpy.mock.calls.length, 'formatBonusPerLevel called only once per bonus on Frame 0').toBe(4);
    expect(bonusValSpy.mock.calls.length, 'formatBonusValue called only once per bonus on Frame 0').toBe(4);
    expect(s.ac.tx![24]).toBe(s.armoryHeaderAsh.text);
    expect(s.ac.tx![25]).toBe(s.armoryProgressLabel.text);
    expect(s.ac.tx![26]).toBe(s.armoryStatsFooter.text);
    expect(s.ac.fs).toBe(1);

    // Direct renderArmoryOverlay(g) (default useDerivedCache=false) MUST stay uncached for audit-r138 parity
    callLog.reset();
    perLevelSpy.mockClear();
    bonusValSpy.mockClear();
    for (let i = 0; i < 5; i += 1) {
      s.renderArmoryOverlay(s.overlayGfx);
    }
    expect(callLog.cardSubCalls).toBe(5 * 4);
    expect(callLog.bonusSubCalls).toBe(5 * 4);
    expect(perLevelSpy.mock.calls.length).toBe(5 * 4);
    expect(bonusValSpy.mock.calls.length).toBe(5 * 4);

    // Fixed-length array identity remains unchanged across frames & resetArmoryOverlayCache()
    s.resetArmoryOverlayCache();
    expect(s.ac.tx).toBe(txRef);
    expect(s.ac.tx).toHaveLength(27);
    expect(s.ac.sn).toBeNull();
    expect(s.ac.tx!.every((x) => x === '')).toBe(true);
  });

  it('invalidates cached Armory texts bit-exact across touchMode, selectedTurret, readOnly/futureConflict, fatalCause/recommendation, store purchases, extreme footer scaling, and shutdown', () => {
    const { s } = mountScene();
    const store = s.getMetaStore();
    store.resetForTesting({
      ash: 600,
      totalAshEarned: 600,
      stats: { runsCompleted: 4, victories: 1, bestTide: 12, totalKills: 300 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });

    s.sim.phase = 'defeat';
    s.lastFatalTurretHit = { isSelfBurn: true, isBoss: false };
    s.openArmory(0);
    s.renderOverlays();

    const assertAllArmoryTextsMatchOracle = (label: string): void => {
      const snap = store.getCatalogSnapshot();
      const saveFailed = s.isMetaSaveFailed();
      const futureConflict = s.isMetaFutureVersionConflict();
      const readOnly = s.isMetaPersistenceDisabled() || futureConflict;
      const isTouch = s.touchTracker.isTouchModeActive();
      const selectedTurretId = s.getSelectedArmoryTurretId(snap.selectedTurretId);

      const expectedHeader = actualFormatArmoryHeaderStatus(snap.loadStatus, {
        saveFailed,
        futureVersionConflict: futureConflict,
        latchedBootStatus: s.latchedBootSaveStatus,
      });
      expect(s.armoryHeaderAsh.text, `${label}: headerAsh`).toBe(
        `灰烬 ${snap.ash} · ${expectedHeader.label}`,
      );

      for (let i = 0; i < s.armoryTurretSlots.length; i += 1) {
        const entry = snap.turrets[i];
        if (!entry) continue;
        const isSelected = entry.id === selectedTurretId;
        const isAffordableLocked = !readOnly && !entry.unlocked && entry.canAfford;
        const expectedTitle = isTouch
          ? `${entry.name} · ${entry.subtitle}`
          : `[${i + 1}] ${entry.name} · ${entry.subtitle}`;
        const expectedSub = isSelected
          ? '已装配出战'
          : entry.unlocked
            ? futureConflict
              ? '已解锁 · 高版本只读'
              : isTouch
                ? '已解锁 · 轻点装配'
                : '已解锁 · 点击装配'
            : readOnly
              ? `未解锁 · ${entry.cost} 灰烬`
              : isAffordableLocked
                ? `可解锁 · ${entry.cost} 灰烬`
                : isTouch
                  ? `${entry.cost} 灰烬 · 轻点试射`
                  : `${entry.cost} 灰烬 · 点击试射`;
        expect(s.armoryTurretSlots[i]!.titleText.text, `${label}: turret[${i}] title`).toBe(expectedTitle);
        expect(s.armoryTurretSlots[i]!.subText.text, `${label}: turret[${i}] sub`).toBe(expectedSub);
      }

      const unlockableCards = snap.cards.filter((c) => !c.starter);
      for (let i = 0; i < s.armoryCardSlots.length; i += 1) {
        const entry = unlockableCards[i];
        if (!entry) continue;
        const expectedCardSub = actualFormatArmoryCardTileSubtext({
          id: entry.id,
          cost: entry.cost,
          unlocked: entry.unlocked,
          summary: getCardVisualMeta(entry.id)?.cardSummary ?? entry.summary,
          excludedTurrets: entry.def.draftPolicy.excludedTurrets,
          selectedTurretId,
        });
        expect(s.armoryCardSlots[i]!.subText.text, `${label}: card[${i}] sub`).toBe(expectedCardSub);
      }

      for (let i = 0; i < s.armoryBonusSlots.length; i += 1) {
        const entry = snap.bonuses[i];
        if (!entry) continue;
        expect(s.armoryBonusSlots[i]!.titleText.text, `${label}: bonus[${i}] title`).toBe(
          `${entry.name}  Lv.${entry.level}/${entry.maxLevel}`,
        );
      }

      const m = snap.milestones;
      const base = `武装进度：炮型 ${m.unlockedTurretCount}/${m.totalTurretCount} · 规则卡 ${m.unlockedCardCount}/${m.totalUnlockableCardCount} · 改装 ${m.bonusLevelsEarned}/${m.bonusLevelsTotal}`;
      const expectedProgress =
        !readOnly && m.affordableCount > 0
          ? `${base} · 可解锁 ${m.affordableCount} 项`
          : m.nextCheapestUnlock === null
            ? `${base} · 全武装满级`
            : base;
      expect(s.armoryProgressLabel.text, `${label}: progressText`).toBe(expectedProgress);

      const expectedFooter = `战绩：出击 ${snap.stats.runsCompleted} · 通关 ${snap.stats.victories} · 最高第 ${snap.stats.bestTide} 潮 · 累计灰烬 ${snap.totalAshEarned}`;
      expect(s.armoryStatsFooter.text, `${label}: footerText`).toBe(expectedFooter);
    };

    assertAllArmoryTextsMatchOracle('initial desktop defeat');
    // Recommended bonus for selfBurn is cooling_manifold
    const snap0 = store.getCatalogSnapshot();
    const coolingIdx = snap0.bonuses.findIndex((b) => b.id === 'cooling_manifold');
    const barrelIdx = snap0.bonuses.findIndex((b) => b.id === 'barrel_calibration');
    expect(s.armoryBonusSlots[coolingIdx]!.subText.text).toContain('★推荐');

    // 1. Touch mode toggle updates turret titles & subtexts
    s.touchTracker.onPointerDown({ pointerId: 1, wasTouch: true, nowMs: 20_000 });
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('touch mode on');
    expect(s.armoryTurretSlots[0]!.titleText.text.startsWith('[1]')).toBe(false);

    // 2. Fatal cause switch (selfBurn -> spit) swaps recommendedBonusId & reasonTag
    s.lastFatalTurretHit = { enemyKind: 'spitter', isBoss: false, attackKind: 'spit' };
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('fatal cause -> spit');
    expect(s.armoryBonusSlots[coolingIdx]!.subText.text).not.toContain('★推荐');
    expect(s.armoryBonusSlots[barrelIdx]!.subText.text).toContain('★推荐');
    const expectedBarrelSub = actualFormatArmoryBonusSubtext({
      isMaxed: false,
      level: 0,
      nextCost: snap0.bonuses[barrelIdx]!.nextCost,
      perLevelText: s.formatBonusPerLevel(snap0.bonuses[barrelIdx]!),
      currentValueText: s.formatBonusValue(snap0.bonuses[barrelIdx]!),
      recommendedReasonTag: '克远吐',
    });
    expect(s.armoryBonusSlots[barrelIdx]!.subText.text).toBe(expectedBarrelSub);

    // 3. Future version conflict toggle updates header, turrets, bonuses, progress
    const origGetLastSaveResult = store.getLastSaveResult.bind(store);
    store.getLastSaveResult = () => ({ ok: false, error: 'future_version_conflict' });
    s.metaStoreRevision += 1;
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('futureVersionConflict=true');
    expect(s.armoryBonusSlots[barrelIdx]!.subText.text).not.toContain('★推荐');

    store.getLastSaveResult = origGetLastSaveResult;
    s.metaStoreRevision += 1;
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('futureVersionConflict=false restored');

    // 4. Real store mutations: unlock turret + select turret + unlock card + purchase bonus
    const unlocked = store.purchaseTurret('ridgebreaker');
    expect(unlocked.ok).toBe(true);
    store.selectTurret('ridgebreaker');
    s.metaStoreRevision += 1;
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('unlocked & selected ridgebreaker');

    const card0 = store.getCatalogSnapshot().cards.find((c) => !c.starter && !c.unlocked);
    expect(card0).toBeDefined();
    expect(store.purchaseCard(card0!.id).ok).toBe(true);
    expect(store.purchaseBonus('hull_reinforce').ok).toBe(true);
    s.metaStoreRevision += 1;
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('unlocked card & purchased bonus');

    // 4b. Selected turret change with identical snapshot ref (e.g. dev override) invalidates turret & card caches cleanly
    const selSpy = vi.spyOn(s, 'getSelectedArmoryTurretId').mockReturnValue('ashrain');
    s.armoryUnlockPulseMs = 200;
    s.armoryUnlockPulseRect = { x: 40, y: 180, w: 220, h: 56 };
    s.renderOverlays();
    expect(s.armoryTurretSlots[0]!.subText.text).toBe('已装配出战');
    selSpy.mockRestore();
    s.armoryUnlockPulseMs = 150;
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('selectedTurretId restored without snapshot swap');
    s.armoryUnlockPulseMs = 0;
    s.armoryUnlockPulseRect = null;

    // 5. Extreme stats footer scale clamp & zero setScale churn across pulse frames + resetArmoryOverlayCache()
    store.resetForTesting({
      ash: 1000000000,
      totalAshEarned: 1000000000,
      stats: { runsCompleted: 1000000000, victories: 1000000000, bestTide: 1000, totalKills: 1000000000 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.renderOverlays();
    assertAllArmoryTextsMatchOracle('extreme footer stats');
    expect(s.armoryStatsFooter.scale).toBeLessThan(1);
    expect(s.ac.fs).toBe(s.armoryStatsFooter.scale);
    const scaleCallsBefore = s.armoryStatsFooter.setScaleCalls;
    const clampedScale = s.armoryStatsFooter.scale;
    s.resetArmoryOverlayCache();
    expect(s.armoryStatsFooter.scale).toBe(clampedScale);
    s.renderOverlays();
    expect(s.armoryStatsFooter.setScaleCalls).toBe(scaleCallsBefore);
    expect(s.armoryStatsFooter.scale).toBe(clampedScale);

    // 6. Shutdown clears cached Armory state
    s.events.emit('shutdown');
    expect(s.ac.sn).toBeNull();
    expect(s.ac.tx!.every((x) => x === '')).toBe(true);
  });
});

describe('[R145-2B · P2] formatLockSeconds(ticks) Zero-Alloc LOCK_SECONDS_LUT & Exact Rounding Parity', () => {
  it('returns interned strings with 0 Number.prototype.toFixed calls across 0.1s..30.0s and matches IEEE-754 toFixed(1) bit-for-bit across all integer & midpoint boundaries', () => {
    const refOracle = (ticks: number): string => {
      const safeTicks = Number.isFinite(ticks) ? Math.max(0, ticks) : 0;
      return Math.max(0.1, safeTicks / 60).toFixed(1);
    };

    // Precompute oracle values BEFORE spying on Number.prototype.toFixed
    const expectedInt: string[] = [];
    for (let t = 0; t <= 1860; t += 1) {
      expectedInt.push(refOracle(t));
    }

    const buf = new ArrayBuffer(8);
    const f64 = new Float64Array(buf);
    const u64 = new BigUint64Array(buf);
    const nextUp = (x: number): number => { f64[0] = x; u64[0] = u64[0]! + 1n; return f64[0]!; };
    const nextDown = (x: number): number => { f64[0] = x; u64[0] = u64[0]! - 1n; return f64[0]!; };

    const boundarySamples: Array<{ ticks: number; expected: string }> = [];
    for (let k = 1; k <= 300; k += 1) {
      const midTicks = ((2 * k + 1) / 20) * 60;
      for (const t of [nextDown(midTicks), midTicks, nextUp(midTicks)]) {
        boundarySamples.push({ ticks: t, expected: refOracle(t) });
      }
    }

    const toFixedSpy = vi.spyOn(Number.prototype, 'toFixed');

    // In-range 0..1802 ticks (0.1s..30.0s): ZERO toFixed calls + exact character parity
    for (let t = 0; t <= 1802; t += 1) {
      expect(formatLockSeconds(t), `ticks=${t}`).toBe(expectedInt[t]);
    }
    // Special edge inputs that clamp to 0.1s: ZERO toFixed calls
    for (const special of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -100, -1, -0, 0, 0.5, 1, 2]) {
      expect(formatLockSeconds(special), `special=${String(special)}`).toBe('0.1');
    }
    expect(formatLockSeconds(60)).toBe('1.0');
    expect(formatLockSeconds(9)).toBe('0.1'); // IEEE-754 0.15 -> '0.1'
    expect(formatLockSeconds(21)).toBe('0.3'); // IEEE-754 0.35 -> '0.3'
    expect(formatLockSeconds(57)).toBe('0.9'); // IEEE-754 0.95 -> '0.9'
    expect(formatLockSeconds(1800)).toBe('30.0');
    expect(formatLockSeconds(1802)).toBe('30.0');
    expect(Object.is(formatLockSeconds(60), formatLockSeconds(60))).toBe(true);
    expect(toFixedSpy, '0 toFixed() allocations across 0.1s..30.0s LUT range').toHaveBeenCalledTimes(0);

    // Out-of-range (>= 1803 -> 30.1s+): cleanly falls back to toFixed(1)
    for (let t = 1803; t <= 1860; t += 1) {
      expect(formatLockSeconds(t), `out-of-range ticks=${t}`).toBe(expectedInt[t]);
    }
    expect(toFixedSpy).toHaveBeenCalledTimes(1860 - 1803 + 1);

    // Exact parity across all 300 midpoint boundaries & ULP neighbors
    for (let i = 0; i < boundarySamples.length; i += 1) {
      const sample = boundarySamples[i]!;
      expect(formatLockSeconds(sample.ticks), `midpoint ticks=${sample.ticks}`).toBe(sample.expected);
    }
  });
});

describe('[R145-3 · P2] Boss Warning Banner Fade-In/Out WCAG 1.4.3 Contrast Floor', () => {
  it('applies resolveFadeLabelAlpha to bossWarningTitleLabel & bossWarningSubLabel while keeping 0x11070a plate at 0.92*ba and guaranteeing >= 4.5:1 during fade', () => {
    const { s } = mountScene();
    s.sim.phase = 'combat';

    const state = s.bossPresentation.getState();
    state.bar.visible = false;
    state.bar.alpha = 0;
    const warn = state.warning;
    warn.warningActive = true;
    warn.warningProgress = 0.5;
    warn.warningIntensity = 0.6;
    warn.edgePulseAlpha = 0.5;
    warn.edgeIsSteady = true;
    warn.edgeColor = 0xd97706;
    warn.bannerSlideOffsetY = 0;
    warn.bannerTitle = '执潮者 · 铁脊';
    warn.bannerSubtitle = '高危个体逼近 · 保持防线火力';

    // ba <= 0.02 hides both labels cleanly
    warn.bannerAlpha = 0.02;
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    expect(s.bossWarningTitleLabel.visible).toBe(false);
    expect(s.bossWarningSubLabel.visible).toBe(false);

    const sampleAlphas = [0.03, 0.25, 0.35, 0.5, 0.58, 0.8, 1.0] as const;
    let prevAlpha = -1;
    const slateBg = parseHexColor(0x475569);
    const asphaltBg = parseHexColor(0x1b1e23);

    for (const ba of sampleAlphas) {
      warn.bannerAlpha = ba;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const expectedAlpha = expectedFadeLabelAlpha(ba);
      expect(s.bossWarningTitleLabel.visible, `ba=${ba}: title visible`).toBe(true);
      expect(s.bossWarningSubLabel.visible, `ba=${ba}: sub visible`).toBe(true);
      expect(s.bossWarningTitleLabel.alpha, `ba=${ba}: title alpha`).toBeCloseTo(expectedAlpha, 6);
      expect(s.bossWarningSubLabel.alpha, `ba=${ba}: sub alpha`).toBeCloseTo(expectedAlpha, 6);
      expect(s.bossWarningTitleLabel.alpha, `ba=${ba}: monotonic`).toBeGreaterThanOrEqual(prevAlpha);
      prevAlpha = s.bossWarningTitleLabel.alpha;

      // Plate 0x11070a strictly retains raw 0.92 * ba
      const plate = s.hudGfx.rects.find(
        (r) => r.color === 0x11070a && r.x === 56 && r.y === 216 && r.h === 68,
      );
      expect(plate, `ba=${ba}: warning plate exists`).toBeDefined();
      expect(plate!.alpha, `ba=${ba}: plate keeps 0.92*ba`).toBeCloseTo(0.92 * ba, 6);

      if (ba === 0.35 || ba === 0.5 || ba === 0.58) {
        for (const [bgName, bg] of [['asphalt', asphaltBg], ['slate', slateBg]] as const) {
          const compositedPlate = blendOver(parseHexColor(0x11070a), 0.92 * ba, bg);
          const titleFg = parseHexColor(String(s.bossWarningTitleLabel.style.color ?? '#fef2f2'));
          const subFg = parseHexColor(String(s.bossWarningSubLabel.style.color ?? '#fde68a'));
          const titleCr = contrastRatio(
            blendOver(titleFg, s.bossWarningTitleLabel.alpha, compositedPlate),
            compositedPlate,
          );
          const subCr = contrastRatio(
            blendOver(subFg, s.bossWarningSubLabel.alpha, compositedPlate),
            compositedPlate,
          );
          expect(titleCr, `ba=${ba} ${bgName}: title WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
          expect(subCr, `ba=${ba} ${bgName}: sub WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
        }
      }

      if (ba === 1.0) {
        expect(s.bossWarningTitleLabel.alpha).toBe(1);
        expect(s.bossWarningSubLabel.alpha).toBe(1);
      }
    }
  });
});

describe('[R145-4 · P2] T20 Climax Act 2 Dawn Banner Fade-In/Out WCAG 1.4.3 Contrast Floor', () => {
  it('applies resolveFadeLabelAlpha to climaxBannerTitleLabel & climaxBannerSubLabel while keeping 0x0d1017 plate at 0.88*ba and achieving >= 4.5:1 at ba=0.58 even at worst-case uiFi=0', () => {
    const { s } = mountScene();
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.climaxVictoryTriggeredThisRun = true;

    const a11y: ClimaxFlashAccessibility = {
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.climaxVictoryOutro.start(true, a11y);
    for (let i = 0; i < 6; i += 1) {
      s.climaxVictoryOutro.update(400, a11y);
    }
    const baseSnap = s.climaxVictoryOutro.getSnapshot();
    expect(baseSnap.act).toBe('tide_recede');
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    let activeSnap: ClimaxVictoryOutroSnapshot = baseSnap;
    vi.spyOn(s.climaxVictoryOutro, 'getSnapshot').mockImplementation(() => activeSnap);

    // ba <= 0.01 hides both climax banner labels cleanly
    activeSnap = {
      ...baseSnap,
      bannerAlpha: 0.01,
      banner: { ...baseSnap.banner, visible: true, alpha: 0.01 },
    };
    s.renderOverlays();
    expect(s.climaxBannerTitleLabel.visible).toBe(false);
    expect(s.climaxBannerSubLabel.visible).toBe(false);

    const sampleAlphas = [0.02, 0.25, 0.5, 0.58, 0.8, 1.0] as const;
    let prevAlpha = -1;
    const asphaltBg = parseHexColor(0x1b1e23);
    const slateBg = parseHexColor(0x475569);

    for (const ba of sampleAlphas) {
      activeSnap = {
        ...baseSnap,
        bannerAlpha: ba,
        banner: { ...baseSnap.banner, visible: true, alpha: ba },
      };
      s.renderOverlays();

      const expectedAlpha = expectedFadeLabelAlpha(ba);
      expect(s.climaxBannerTitleLabel.visible, `ba=${ba}: title visible`).toBe(true);
      expect(s.climaxBannerSubLabel.visible, `ba=${ba}: sub visible`).toBe(true);
      expect(s.climaxBannerTitleLabel.alpha, `ba=${ba}: title alpha`).toBeCloseTo(expectedAlpha, 6);
      expect(s.climaxBannerSubLabel.alpha, `ba=${ba}: sub alpha`).toBeCloseTo(expectedAlpha, 6);
      expect(s.climaxBannerTitleLabel.alpha, `ba=${ba}: monotonic`).toBeGreaterThanOrEqual(prevAlpha);
      prevAlpha = s.climaxBannerTitleLabel.alpha;

      // Obsidian plate 0x0d1017 strictly retains raw 0.88 * ba
      const plate = s.overlayGfx.rects.find(
        (r) =>
          r.color === CLIMAX_OUTRO_BANNER_PLATE_HEX &&
          r.x === CLIMAX_OUTRO_BANNER_RECT.x &&
          r.w === CLIMAX_OUTRO_BANNER_RECT.w &&
          r.h === CLIMAX_OUTRO_BANNER_RECT.h,
      );
      expect(plate, `ba=${ba}: climax plate exists`).toBeDefined();
      expect(plate!.alpha, `ba=${ba}: climax plate keeps 0.88*ba`).toBeCloseTo(0.88 * ba, 6);

      if (ba === 0.58) {
        // Worst-case uiFi=0 (#e6b644 / #d9a441) achieves >= 4.5:1 on both asphalt & bright slate
        expect(s.climaxBannerTitleLabel.style.color).toBe('#e6b644');
        expect(s.climaxBannerSubLabel.style.color).toBe('#d9a441');
        for (const [bgName, bg] of [['asphalt', asphaltBg], ['slate', slateBg]] as const) {
          const compositedPlate = blendOver(parseHexColor(CLIMAX_OUTRO_BANNER_PLATE_HEX), 0.88 * ba, bg);
          const titleCr = contrastRatio(
            blendOver(parseHexColor('#e6b644'), s.climaxBannerTitleLabel.alpha, compositedPlate),
            compositedPlate,
          );
          const subCr = contrastRatio(
            blendOver(parseHexColor('#d9a441'), s.climaxBannerSubLabel.alpha, compositedPlate),
            compositedPlate,
          );
          expect(titleCr, `ba=0.58 ${bgName}: climax title WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
          expect(subCr, `ba=0.58 ${bgName}: climax sub WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
        }
      }

      if (ba === 1.0) {
        expect(s.climaxBannerTitleLabel.alpha).toBe(1);
        expect(s.climaxBannerSubLabel.alpha).toBe(1);
      }
    }
  });
});

describe('[R145 Note] Onboarding Confirm Bar Fade-Out WCAG 1.4.3 Contrast Floor', () => {
  it('applies resolveFadeLabelAlpha to onboardingStepTagLabel & onboardingConfirmLabel during confirm fade-out, keeps banner plate at 0.95*confirmAlpha, and achieves >= 4.5:1 at confirmAlpha=0.58', () => {
    const { s } = mountScene();
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;

    let mockedConfirmAlpha = 0;
    const baseView: OnboardingViewState = {
      active: false,
      step: 'done',
      stepTag: '完成',
      promptText: '',
      confirmText: '✓ 上手完成',
      confirmAlpha: 0,
      bannerVisible: false,
      cueTarget: 'none',
      aimGuideOffset: 0,
      pulseAlpha: 0,
    };
    vi.spyOn(s.onboardingFlow, 'isDisabled').mockReturnValue(false);
    vi.spyOn(s.onboardingFlow, 'getViewState').mockImplementation((_in, out) => {
      const target = out ?? { ...baseView };
      Object.assign(target, baseView, { confirmAlpha: mockedConfirmAlpha });
      return target;
    });

    // confirmAlpha <= 0.01 hides both labels cleanly
    for (const hiddenAlpha of [0, 0.01]) {
      mockedConfirmAlpha = hiddenAlpha;
      s.hudGfx.clear();
      s.renderOnboardingHud(s.hudGfx, true);
      expect(s.onboardingStepTagLabel.visible, `alpha=${hiddenAlpha}: stepTag hidden`).toBe(false);
      expect(s.onboardingConfirmLabel.visible, `alpha=${hiddenAlpha}: confirm hidden`).toBe(false);
    }

    const sampleAlphas = [0.25, 0.476, 0.58, 0.8, 1.0] as const;
    let prevAlpha = -1;
    const asphaltBg = parseHexColor(0x1b1e23);
    const slateBg = parseHexColor(0x475569);

    for (const ca of sampleAlphas) {
      mockedConfirmAlpha = ca;
      s.hudGfx.clear();
      s.renderOnboardingHud(s.hudGfx, true);

      const expectedAlpha = expectedFadeLabelAlpha(ca);
      expect(s.onboardingStepTagLabel.visible, `ca=${ca}: stepTag visible`).toBe(true);
      expect(s.onboardingConfirmLabel.visible, `ca=${ca}: confirm visible`).toBe(true);
      expect(s.onboardingStepTagLabel.alpha, `ca=${ca}: stepTag alpha`).toBeCloseTo(expectedAlpha, 6);
      expect(s.onboardingConfirmLabel.alpha, `ca=${ca}: confirm alpha`).toBeCloseTo(expectedAlpha, 6);
      expect(s.onboardingConfirmLabel.alpha, `ca=${ca}: monotonic`).toBeGreaterThanOrEqual(prevAlpha);
      prevAlpha = s.onboardingConfirmLabel.alpha;

      // Banner fill plate 0x11151d strictly keeps raw 0.95 * ca
      const bannerPlate = s.hudGfx.rects.find(
        (r) =>
          r.color === ONBOARDING_TOUCH_COLORS.bannerFill &&
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.w === ONBOARDING_BANNER_RECT.w &&
          r.h === ONBOARDING_BANNER_RECT.h,
      );
      expect(bannerPlate, `ca=${ca}: onboarding banner plate exists`).toBeDefined();
      expect(bannerPlate!.alpha, `ca=${ca}: banner plate keeps 0.95*ca`).toBeCloseTo(0.95 * ca, 6);

      if (ca === 0.476) {
        expect(s.onboardingConfirmLabel.alpha).toBeGreaterThan(0);
        expect(s.onboardingConfirmLabel.alpha).toBeLessThan(1);
      }

      if (ca === 0.58) {
        for (const [bgName, bg] of [['asphalt', asphaltBg], ['slate', slateBg]] as const) {
          const compositedBanner = blendOver(
            parseHexColor(ONBOARDING_TOUCH_COLORS.bannerFill),
            0.95 * ca,
            bg,
          );
          const confirmCr = contrastRatio(
            blendOver(
              parseHexColor(ONBOARDING_TOUCH_COLORS.confirmText),
              s.onboardingConfirmLabel.alpha,
              compositedBanner,
            ),
            compositedBanner,
          );
          expect(confirmCr, `ca=0.58 ${bgName}: confirm label WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
        }
      }

      if (ca === 1.0) {
        expect(s.onboardingStepTagLabel.alpha).toBe(1);
        expect(s.onboardingConfirmLabel.alpha).toBe(1);
      }
    }
  });
});
