import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { FIELD_TUNINGS } from '../src/data/tunings.ts';
import {
  ARMORY_PREVIEW_BTN,
  ARMORY_SHOWCASE_COLORS,
} from '../src/game/armoryShowcaseRenderer.ts';
import { SETTLEMENT_ROLL_DURATION_MS } from '../src/game/settlementFlow.ts';
import {
  SHOWCASE_CLOSE_BTN,
  SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN,
} from '../src/game/turretShowcase.ts';
import { ONBOARDING_CONFIRM_DONE_MS } from '../src/game/onboardingFlow.ts';
import { EARLY_DANGER_CUE_BIT_CINDER_DART } from '../src/game/onboardingFunnel.ts';
import {
  COMBAT_A11Y_TOAST_Y,
  DEFAULT_THROTTLE_HIGHLIGHT_RECT,
  GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT,
  ONBOARDING_BANNER_BOSS_Y,
  ONBOARDING_BANNER_LAW_BADGE_Y,
  ONBOARDING_BANNER_RECT,
  ONBOARDING_ROAD_GUIDE_Y,
  ONBOARDING_TOUCH_COLORS,
} from '../src/game/onboardingTouchRenderer.ts';
import {
  TOUCH_AIM_OFFSET_Y,
  TOUCH_ARMORY_PILL_HIT_RECT,
  TOUCH_COOL_PAD_RECT,
  TOUCH_MODE_MOUSE_EXIT_QUIET_MS,
} from '../src/game/touchControls.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  migrateAndSanitizeMetaSave,
  saveMetaSave,
  type StorageLike,
} from '../src/meta/index.ts';
import { DEFAULT_THROTTLE_CONTROLS_LAYOUT } from '../src/render/throttleRedline.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_WIDTH,
} from '../src/sim/constants.ts';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion.ts';
import {
  ONBOARDING_T1_TEACHING_BUCKETS,
  ONBOARDING_T1_TRAP_CARD_IDS,
  rollUpgradeChoices,
  type SimState,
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

// ---- Lightweight Phaser mock tracking fillRect, fillTriangle, earcut, setText & pointer listeners ----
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
    public filledPaths: Array<{
      points: Array<{ x: number; y: number }>;
      closed: boolean;
      color: number;
      alpha: number;
    }> = [];
    public clearCalls = 0;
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
    private currentPathPoints: Array<{ x: number; y: number }> = [];
    private currentPathClosed = false;

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.fillTriangles.length = 0;
      this.filledPaths.length = 0;
      this.currentPathPoints.length = 0;
      this.currentPathClosed = false;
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
      this.fillTriangles.push({
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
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
      this.currentPathPoints = [];
      this.currentPathClosed = false;
      return this;
    }
    public moveTo(x = 0, y = 0): this {
      this.currentPathPoints.push({ x, y });
      return this;
    }
    public lineTo(x = 0, y = 0): this {
      this.currentPathPoints.push({ x, y });
      return this;
    }
    public closePath(): this {
      this.currentPathClosed = true;
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      this.filledPaths.push({
        points: this.currentPathPoints.slice(),
        closed: this.currentPathClosed,
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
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
    public fontSizePx = 14;
    public lineSpacing = 0;
    public setTextCalls = 0;
    public readonly style: {
      color: string;
      strokeThickness?: number;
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
        strokeThickness?: number;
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
        strokeThickness: style?.strokeThickness,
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
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setY(y: number): this {
      this.y = y;
      return this;
    }
    public setText(next: string): this {
      this.text = next;
      this.setTextCalls += 1;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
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
    public setResolution(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly input = Object.assign(new Emitter(), {
      keyboard: {
        addKey: (code: number) => {
          let key = this.keysByCode.get(code);
          if (!key) {
            key = new StubKey();
            this.keysByCode.set(code, key);
          }
          return key;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    });
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: () => {},
      },
    };
    public readonly game = { canvas: null };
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
    public readonly make = {
      graphics: () => new StubGraphics(),
    };
  }

  return { MockSceneBase };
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
          Q: 81,
          E: 69,
          H: 72,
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
} from '../src/game/AshtideScene.ts';

interface StubTextView {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  depth: number;
  fontSizePx: number;
  lineSpacing: number;
  setTextCalls: number;
  style: {
    color: string;
    strokeThickness?: number;
    wordWrap?: {
      readonly width?: number;
      readonly callback?: (text: string, textObj: unknown) => string;
    };
  };
}

interface StubGfxView {
  clearCalls: number;
  totalFillRectCalls: number;
  fillTriangleCalls: number;
  fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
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
  filledPaths: Array<{
    points: Array<{ x: number; y: number }>;
    closed: boolean;
    color: number;
    alpha: number;
  }>;
  fillPathCalls: number;
  strokePathCalls: number;
  fillRoundedRectCalls: number;
  strokeRoundedRectCalls: number;
  fillCircleCalls: number;
  arcCalls: number;
}

interface SceneTestAccess {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  leftClickBuffered: boolean;
  pillPointerCaptured: boolean;
  suppressLeftFireUntilRelease: boolean;
  activePointerIds: Set<number>;
  touchIdentifierToPointerId: Map<number, number>;
  endCooldownMs: number;
  settlementRollMs: number;
  pendingCardIndex: number | null;
  hoveredUpgradeIndex: number;
  touchUpgradeDownPointerId: number | null;
  touchUpgradePressedCardIdx: number;
  touchUpgradeLongPressTriggered: boolean;
  touchUpgradeDetailIndex: number;
  upgradeInputLockMs: number;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  armoryNotice: string;
  lastRunSettlement: {
    readonly totalAshEarned: number;
    readonly previousAsh: number;
    readonly newAshBalance: number;
  } | null;
  touchArmoryDownPointerId: number | null;
  touchArmoryDownTargetId: string | null;
  touchArmoryPressedTargetId: string | null;
  touchShowcaseAimPointerId: number | null;
  touchArmoryPillDownPointerId: number | null;
  touchA11yPillDownPointerId: number | null;
  touchThrottleDownPointerId: number | null;
  pendingThrottleDelta: number;
  touchSettlementDownPointerId: number | null;
  touchSettlementDownX: number;
  touchSettlementDownY: number;
  touchSettlementDownTargetId: 'cta' | 'restart' | 'climax_skip' | null;
  touchSettlementPressedTargetId: 'cta' | 'restart' | null;
  climaxVictoryOutro: {
    isHoldingSettlement(): boolean;
    getSnapshot(): {
      readonly active: boolean;
      readonly act: string;
    };
  };
  armoryMidRunRestartArmed: boolean;
  bannerTimerMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  damageNumberTopBound: number;
  damageNumberPool: {
    readonly bounds: { readonly top: number } | null;
  };
  ashlingDebutBanner: {
    onTideEntered(tide: number, isBossActive: boolean): boolean;
    dismiss(): void;
  };
  audioMuted: boolean;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  events: {
    emit(event: string, ...args: unknown[]): void;
  };
  input: {
    emit(event: string, ...args: unknown[]): void;
    listenerCount(event: string): number;
  };
  keysByCode: Map<number, { isDown: boolean; emit(event: string, ...args: unknown[]): void }>;
  touchTracker: {
    isTouchModeActive(): boolean;
    isCoolPadHeld(): boolean;
    isAimPointerActive(): boolean;
    hasActiveTouchPointer(): boolean;
    isUiPointerCaptured(id: number): boolean;
    isPointerSuppressed(id: number): boolean;
    isTouchPointerTracked(id: number): boolean;
    beginModalSession(nowMs?: number): void;
    getAimPointerId(): number | null;
  };
  onboardingFlow: {
    getStep(): string;
    isCompleted(): boolean;
    isDisabled(): boolean;
    isThermalRescueActive(): boolean;
    getProgressSnapshot(): {
      readonly completed: boolean;
      readonly aimed: boolean;
      readonly shiftedThrottle: boolean;
      readonly pickedCard: boolean;
    };
    syncExternalProgress(progress: { readonly completed?: boolean }): boolean;
    recordAimMove(x: number, y: number): unknown;
    recordHit(kills?: number): unknown;
    recordRedlineEntered(): unknown;
    recordCardPicked(): unknown;
    step(dtMs: number, phase: string, bannerDeferred?: boolean): boolean;
    getViewState(input: {
      readonly phase: string;
      readonly isTouchMode: boolean;
      readonly visualTimeMs: number;
      readonly flashEnabled: boolean;
      readonly flashIntensity: number;
    }): {
      readonly active: boolean;
      readonly confirmText: string;
      readonly confirmAlpha: number;
    };
  };
  bannerLabel: StubTextView;
  overheatReticleLabel: StubTextView;
  coolPadLabel: StubTextView;
  onboardingStepTagLabel: StubTextView;
  onboardingPromptLabel: StubTextView;
  onboardingConfirmLabel: StubTextView;
  onboardingHintLabel: StubTextView;
  a11yToastLabel: StubTextView;
  sweepCalloutLabel: StubTextView;
  heatStatusLabel: StubTextView;
  armoryPillLabel: StubTextView;
  armoryNoticeLabel: StubTextView;
  armorySectionTurrets: StubTextView;
  armoryPreviewBtnLabel: StubTextView;
  armorySectionCards: StubTextView;
  armorySectionBonuses: StubTextView;
  armoryProgressLabel: StubTextView;
  armoryHeaderAsh: StubTextView;
  armoryTurretSlots: Array<{ titleText: StubTextView; subText: StubTextView }>;
  settlementMilestoneLabel: StubTextView;
  metaStoreRevision: number;
  renderOverlays(): void;
  upgradeCardSlots: Array<{
    badgeText: StubTextView;
    categoryText: StubTextView;
    titleText: StubTextView;
    summaryText: StubTextView;
  }>;
  upgradeDetailTitle: StubTextView;
  upgradeDetailBody: StubTextView;
  armoryCardSlots: Array<{ titleText: StubTextView; subText: StubTextView }>;
  armoryBonusSlots: Array<{ titleText: StubTextView; subText: StubTextView }>;
  showcaseHintLabel: StubTextView;
  showcaseHitPopupLabels: StubTextView[];
  settlementCtaLabel: StubTextView;
  settlementQuickRestartLabel: StubTextView;
  overlayStats: StubTextView;
  overlayHint: StubTextView;
  hudGfx: StubGfxView;
  overlayGfx: StubGfxView;
  computeHoldFire(): boolean;
  consumeSimEvents(events: readonly unknown[], phaseBeforeTick?: string): boolean;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  openArmory(inputLockMs?: number): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
  openArmoryFromSettlement(): void;
  openTurretShowcase(turretId: string, mode: 'unlock' | 'preview'): void;
  toggleArmory(): void;
  isArmoryPillVisible(): boolean;
  getArmoryTurretSlotRect(index: number): { x: number; y: number; w: number; h: number };
  getArmoryCardSlotRect(index: number): { x: number; y: number; w: number; h: number };
  getArmoryBonusSlotRect(index: number): { x: number; y: number; w: number; h: number };
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
  isBossOnboardingBannerActive(): boolean;
  getCombatOnboardingBannerBottomY(bossBarVisible: boolean): number;
  syncDamageNumberTopBound(
    bossBarVisible: boolean,
    bossWarningPlateBottomY?: number,
    bossLawBadgeVisible?: boolean,
  ): void;
  dispatchKillClusters(
    clusters: readonly unknown[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
  ): void;
  renderWorld(alpha: number): void;
  renderHud(): void;
  renderOverlays(): void;
}

interface PointerStub {
  id: number;
  x: number;
  y: number;
  button: number;
  wasTouch: boolean;
  wasCanceled: boolean;
  identifier?: number;
  pointerType?: string;
  event?: { readonly pointerId?: number; readonly pointerType?: string };
  isDown: boolean;
  leftButtonDown: () => boolean;
  rightButtonDown: () => boolean;
}

function makePointer(
  id: number,
  x: number,
  y: number,
  wasTouch: boolean,
  isDown: boolean,
  eventPointerId?: number,
  wasCanceled = false,
  touchIdentifier?: number,
): PointerStub {
  return {
    id,
    x,
    y,
    button: 0,
    wasTouch,
    wasCanceled,
    ...(touchIdentifier !== undefined ? { identifier: touchIdentifier } : {}),
    pointerType: wasTouch ? 'touch' : 'mouse',
    ...(eventPointerId !== undefined
      ? { event: { pointerId: eventPointerId, pointerType: wasTouch ? 'touch' : 'mouse' } }
      : {}),
    isDown,
    leftButtonDown: () => isDown,
    rightButtonDown: () => false,
  };
}

function advanceMs(scene: AshtideScene, totalMs: number, stepMs = 50): void {
  let elapsed = 0;
  let now = 100;
  while (elapsed < totalMs) {
    const dt = Math.min(stepMs, totalMs - elapsed);
    now += dt;
    scene.update(now, dt);
    elapsed += dt;
  }
}

function measure12px(str: string): number {
  let w = 0;
  for (let i = 0; i < str.length; i += 1) {
    w += str.charCodeAt(i) > 0xff ? 12 : 6.8;
  }
  return w;
}

let savedWindow: unknown;
let savedDocument: unknown;
let savedTouchEvent: unknown;
let nowClockMs = 1000;
let perfNowSpy: ReturnType<typeof vi.spyOn> | null = null;
let windowListeners = new Map<string, Set<(ev?: unknown) => void>>();

function emitWindowEvent(eventName: string, ev?: unknown): void {
  const set = windowListeners.get(eventName);
  if (!set) {
    return;
  }
  for (const fn of [...set]) {
    fn(ev);
  }
}

beforeEach(() => {
  savedWindow = (globalThis as Record<string, unknown>).window;
  savedDocument = (globalThis as Record<string, unknown>).document;
  savedTouchEvent = (globalThis as Record<string, unknown>).TouchEvent;
  nowClockMs = 1000;
  perfNowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowClockMs);
  windowListeners = new Map();
  const storage = createMemoryStorage();
  const winStub = {
    location: { search: '' },
    localStorage: storage,
    addEventListener: (ev: string, fn: (e?: unknown) => void) => {
      let set = windowListeners.get(ev);
      if (!set) {
        set = new Set();
        windowListeners.set(ev, set);
      }
      set.add(fn);
    },
    removeEventListener: (ev: string, fn: (e?: unknown) => void) => {
      windowListeners.get(ev)?.delete(fn);
    },
  };
  const docStub = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as Record<string, unknown>).window = winStub;
  (globalThis as Record<string, unknown>).document = docStub;
});

afterEach(() => {
  perfNowSpy?.mockRestore();
  perfNowSpy = null;
  (globalThis as Record<string, unknown>).window = savedWindow;
  (globalThis as Record<string, unknown>).document = savedDocument;
  if (savedTouchEvent === undefined) {
    delete (globalThis as Record<string, unknown>).TouchEvent;
  } else {
    (globalThis as Record<string, unknown>).TouchEvent = savedTouchEvent;
  }
});

describe('Round 2B: AshtideScene touch controls, onboarding flow & Armory/Settlement polish', () => {
  it('1. Multi-touch drag aiming (-42px offset + 0-earcut tether) + simultaneous Finger #2 throttle/bottom-bar/a11y taps with zero aim freeze or bunker snap, plus hybrid mouse exit', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Clear initial tide banner so HUD renders clean combat state
    advanceMs(scene, 1600, 50);

    // Finger #1 touches highway at (270, 500) -> enters touch mode & applies -42px upward aim offset
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(500 + TOUCH_AIM_OFFSET_Y); // 458
    expect(s.pointerDownLeft).toBe(true);

    // Render HUD: tether draws contact diamond (2 triangles) + 3 ticks with 0 earcut
    s.renderHud();
    expect(s.hudGfx.fillTriangleCalls).toBeGreaterThanOrEqual(2);
    expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(s.hudGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.hudGfx.fillCircleCalls).toBe(0);
    expect(s.hudGfx.arcCalls).toBe(0);

    // Drag Finger #1 to (220, 440) -> aim tracks smoothly at (220, 398)
    nowClockMs += 50;
    s.input.emit('pointermove', makePointer(1, 220, 440, true, true));
    expect(s.aimX).toBe(220);
    expect(s.aimY).toBe(398);

    // Finger #2 taps bottom-bar throttle [+] inside touch slop (y = layout.up.y - 6 = 911) while Finger #1 is held!
    const tierBefore = s.sim.turret.throttleTier;
    const upRect = DEFAULT_THROTTLE_CONTROLS_LAYOUT.up;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, upRect.x + upRect.w * 0.5, upRect.y - 6, true, true));
    // Aim MUST NOT snap down to bunker, and Finger #1 MUST stay active
    expect(s.aimX).toBe(220);
    expect(s.aimY).toBe(398);
    expect(s.touchTracker.getAimPointerId()).toBe(1);
    expect(s.pointerDownLeft).toBe(true);
    // Lift Finger #2 -> Finger #1 still aiming!
    nowClockMs += 30;
    s.input.emit('pointerup', makePointer(2, upRect.x + upRect.w * 0.5, upRect.y - 6, true, false));
    expect(s.touchTracker.getAimPointerId()).toBe(1);
    expect(s.pointerDownLeft).toBe(true);
    scene.update(2000, 16.67);
    expect(s.sim.turret.throttleTier).toBe(Math.min(3, tierBefore + 1));

    // Finger #2 taps missed bottom-bar gap (210, 930) AND (379, 930) while Finger #1 drags -> ZERO aim snap or freeze!
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(2, 210, 930, true, true));
    s.input.emit('pointerup', makePointer(2, 210, 930, true, false));
    expect(s.aimX).toBe(220);
    expect(s.aimY).toBe(398);
    expect(s.touchTracker.getAimPointerId()).toBe(1);

    // Finger #2 taps [M] audio pill vertical slop (x=404, y=911) -> mutes audio without breaking Finger #1 drag
    expect(s.audioMuted).toBe(false);
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(2, 404, 911, true, true));
    s.input.emit('pointerup', makePointer(2, 404, 911, true, false));
    expect(s.audioMuted).toBe(true);
    expect(s.aimX).toBe(220);
    expect(s.aimY).toBe(398);

    // Finger #1 continues dragging after Finger #2 released -> zero aim freeze!
    nowClockMs += 30;
    s.input.emit('pointermove', makePointer(1, 310, 400, true, true));
    expect(s.aimX).toBe(310);
    expect(s.aimY).toBe(358);

    // Lift Finger #1 cleanly
    nowClockMs += 30;
    s.input.emit('pointerup', makePointer(1, 310, 400, true, false));
    expect(s.touchTracker.isAimPointerActive()).toBe(false);

    // Single missed bottom-bar tap (no aim finger held) MUST NOT move aim or buffer shot
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(3, 180, 935, true, true));
    expect(s.aimX).toBe(310);
    expect(s.aimY).toBe(358);
    expect(s.leftClickBuffered).toBe(false);
    expect(s.pointerDownLeft).toBe(false);
    s.input.emit('pointerup', makePointer(3, 180, 935, true, false));

    // Hybrid laptop exit: emulated mousemove < 500ms stays in touchMode; genuine mousemove >= 500ms exits touchMode!
    nowClockMs += 100;
    s.input.emit('pointermove', makePointer(0, 260, 320, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS;
    s.input.emit('pointermove', makePointer(0, 260, 320, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    expect(s.aimX).toBe(260);
    expect(s.aimY).toBe(320);

    // [A.4] Re-enter touch mode, wait >= 500ms, then direct mouse pointerdown inside TOUCH_COOL_PAD_RECT:
    // MUST exit touchMode BEFORE useTouchHit so it aims normally and NEVER activates Cool Pad!
    nowClockMs += 50;
    s.input.emit('pointerdown', makePointer(4, 270, 500, true, true));
    s.input.emit('pointerup', makePointer(4, 270, 500, true, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 10;
    const coolCenterX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolCenterY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    s.input.emit('pointerdown', makePointer(0, coolCenterX, coolCenterY, false, true));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.aimX).toBe(coolCenterX);
    expect(s.aimY).toBe(coolCenterY);
    s.input.emit('pointerup', makePointer(0, coolCenterX, coolCenterY, false, false));

    s.events.emit('shutdown');
  });

  it('2. Right-bunker 按住散热 pad (TOUCH_COOL_PAD_RECT, 0 earcut) forces computeHoldFire()=false while held and releases cleanly on pointerup AND pointercancel', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Desktop mode: cool pad is hidden
    s.renderHud();
    expect(s.coolPadLabel.visible).toBe(false);

    // Seed an engageable enemy on the road and warm turret heat so cooling is observable
    s.sim.ashers.push({
      id: 9001,
      kind: 'drifter',
      name: '游灰者',
      archetype: 'crawler',
      x: 270,
      y: 340,
      vx: 0,
      vy: 20,
      radius: 17,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 20,
      contactDamage: 10,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.6;

    // Finger #1 enters touch mode and drags aim on highway
    s.input.emit('pointerdown', makePointer(1, 270, 460, true, true));
    s.renderHud();
    expect(s.coolPadLabel.visible).toBe(true);
    expect(s.coolPadLabel.text).toBe('按住散热');
    expect(s.computeHoldFire()).toBe(true);
    // Verify drawTouchCoolPad painted strictly inside TOUCH_COOL_PAD_RECT with 0 earcut
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === TOUCH_COOL_PAD_RECT.x &&
          r.y === TOUCH_COOL_PAD_RECT.y &&
          r.w === TOUCH_COOL_PAD_RECT.w &&
          r.h === TOUCH_COOL_PAD_RECT.h,
      ),
    ).toBe(true);
    expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(s.hudGfx.fillCircleCalls).toBe(0);

    // Finger #2 presses right-bunker Cool Pad inside touch slop (416, 851) -> computeHoldFire() becomes false!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, TOUCH_COOL_PAD_RECT.x - 4, TOUCH_COOL_PAD_RECT.y - 3, true, true));
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.computeHoldFire()).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(1);
    s.renderHud();
    expect(s.coolPadLabel.text).toBe('散热中');
    expect(s.heatStatusLabel.text).toMatch(/散热/);

    // Stepping simulation while Cool Pad is held actually cools turret heat (rescuing 静默自修 / 紧急泄压罩 / 冷膛首弹)
    const heatBeforeCool = s.sim.turret.heat;
    advanceMs(scene, 200, 16.67);
    expect(s.sim.turret.heat).toBeLessThan(heatBeforeCool);

    // Release Finger #2 via pointerup -> computeHoldFire() returns true, Finger #1 still aims
    nowClockMs += 40;
    s.input.emit('pointerup', makePointer(2, TOUCH_COOL_PAD_RECT.x + 20, TOUCH_COOL_PAD_RECT.y + 20, true, false));
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.computeHoldFire()).toBe(true);
    expect(s.touchTracker.getAimPointerId()).toBe(1);
    s.renderHud();
    expect(s.coolPadLabel.text).toBe('按住散热');

    // Press Finger #2 again on Cool Pad -> cancel via pointercancel -> releases cleanly without dropping Finger #1!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, TOUCH_COOL_PAD_RECT.x + 40, TOUCH_COOL_PAD_RECT.y + 20, true, true));
    expect(s.computeHoldFire()).toBe(false);
    nowClockMs += 40;
    s.input.emit('pointercancel', makePointer(2, TOUCH_COOL_PAD_RECT.x + 40, TOUCH_COOL_PAD_RECT.y + 20, true, false));
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.computeHoldFire()).toBe(true);
    expect(s.touchTracker.getAimPointerId()).toBe(1);

    // Lift Finger #1, then test [A.5] real-browser pointer.event.pointerId precedence (id:1/event.pointerId:15 aiming + id:2/event.pointerId:16 Cool Pad)
    s.input.emit('pointerup', makePointer(1, 270, 460, true, false));
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 270, 460, true, true, 15));
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 16),
    );
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.computeHoldFire()).toBe(false);
    // window pointercancel { pointerId: 16 } cancels ONLY Cool Pad 16 while Finger 15 stays aiming!
    emitWindowEvent('pointercancel', { pointerId: 16 });
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.computeHoldFire()).toBe(true);

    // [A.5 Red-Team #2] Phaser pointercancel followed immediately by bubbling window pointercancel (matching ID AND mismatched PointerEvent ID) MUST preserve Finger 15!
    nowClockMs += 40;
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 16),
    );
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    s.input.emit(
      'pointercancel',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, false, 16),
    );
    emitWindowEvent('pointercancel', { pointerId: 16 }); // same-finger bubbling double-fire
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    nowClockMs += 40;
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 20),
    );
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    s.input.emit(
      'pointercancel',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, false, 20),
    );
    emitWindowEvent('pointercancel', { pointerId: 55 }); // TouchEvent vs PointerEvent ID-space mismatch
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    // Real Phaser 3 touchcancel emits pointerup with wasCanceled:true followed by bubbling window pointercancel (both matching & mismatched IDs)
    nowClockMs += 40;
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true),
    );
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    s.input.emit(
      'pointerup',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, false, undefined, true),
    );
    emitWindowEvent('pointercancel', { pointerId: 55 });
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    nowClockMs += 40;
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 21),
    );
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    s.input.emit(
      'pointerup',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, false, 21, true),
    );
    emitWindowEvent('pointercancel', { pointerId: 21 });
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    // Secondary aim finger on highway cancelled directly via window pointercancel MUST preserve primary Finger 15!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 220, 420, true, true, 18));
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    emitWindowEvent('pointercancel', { pointerId: 18 });
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    // Unrecognized window pointercancel { pointerId: 999 } while Cool Pad is held falls back to clearPointerButtons() so Cool Pad NEVER locks!
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 17),
    );
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    emitWindowEvent('pointercancel', { pointerId: 999 });
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);

    s.events.emit('shutdown');
  });

  it('3. Touch upgrade modal disables stale hover (-1), suppresses held combat fingers via beginModalSession(), cancels swipes, and commits on pointerup; Armory touch confirms on pointerup with upward-only Preview slop', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 100 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Hold Finger #1 aiming in combat in touch mode
    s.input.emit('pointerdown', makePointer(1, 270, 320, true, true));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    // Transition to upgrade phase with 3 choices
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '改写甲', category: '炮体改造', summary: '测试效果一', kind: 'rule_card' },
      { id: 'c2', name: '改写乙', category: '弹道附加', summary: '测试效果二', kind: 'rule_card' },
      { id: 'c3', name: '改写丙', category: '生存', summary: '测试效果三', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();

    // beginModalSession() suppresses Finger #1 and touch mode forces hovered === -1
    expect(s.touchTracker.isPointerSuppressed(1)).toBe(true);
    expect(s.hoveredUpgradeIndex).toBe(-1);
    s.renderOverlays();
    expect(s.hoveredUpgradeIndex).toBe(-1);

    // Advance past 240ms upgrade input lock; lifting held combat Finger #1 over Card 0 MUST NOT pick a card
    advanceMs(scene, 260, 50);
    s.input.emit('pointerup', makePointer(1, 270, 280, true, false));
    expect(s.pendingCardIndex).toBeNull();

    // Touch pointermove in upgrade keeps hovered === -1
    s.input.emit('pointermove', makePointer(2, 270, 280, true, false));
    expect(s.hoveredUpgradeIndex).toBe(-1);

    // Touch swipe on Card 0 (travel 50px > 28px threshold) cancels cleanly
    s.input.emit('pointerdown', makePointer(2, 270, 250, true, true));
    expect(s.pendingCardIndex).toBeNull(); // never commits on pointerdown for touch!
    s.input.emit('pointerup', makePointer(2, 270, 300, true, false));
    expect(s.pendingCardIndex).toBeNull();

    // Touch press on Card 0 -> pointercancel cancels cleanly
    s.input.emit('pointerdown', makePointer(2, 270, 260, true, true));
    s.input.emit('pointercancel', makePointer(2, 270, 260, true, false));
    expect(s.pendingCardIndex).toBeNull();

    // [A.5 Red-Team #1] Real Phaser 3 touchcancel emits pointerup with wasCanceled:true -> MUST NOT commit Upgrade Card pick!
    s.input.emit('pointerdown', makePointer(2, 270, 260, true, true));
    s.input.emit('pointerup', makePointer(2, 270, 260, true, false, undefined, true));
    expect(s.pendingCardIndex).toBeNull();
    expect(s.sim.phase).toBe('upgrade');

    // Clean touch tap within threshold on Card 1 (y=398..562) commits on pointerup (proves down state reset cleanly!)
    s.input.emit('pointerdown', makePointer(2, 270, 440, true, true));
    expect(s.pendingCardIndex).toBeNull();
    s.input.emit('pointerup', makePointer(2, 276, 448, true, false));
    expect(s.pendingCardIndex).toBe(1);

    // Return to combat & test Armory touch pointerup confirmation + expanded ARMORY_PREVIEW_BTN touch hitbox (y=138..180, >=10px clear of Slot [2] y=190)
    s.pendingCardIndex = null;
    s.sim.phase = 'combat';
    // Verify Finding 4 portrait Armory section alignment & bonus slot typography offsets
    expect(s.armorySectionTurrets.y).toBe(159);
    expect(s.armoryPreviewBtnLabel.fontSizePx).toBe(12);
    expect(s.armorySectionCards.y).toBe(424);
    expect(s.armorySectionBonuses.y).toBe(584);
    expect(s.armoryBonusSlots[0]!.titleText.y).toBe(620);
    expect(s.armoryBonusSlots[0]!.subText.y).toBe(646);

    // Open Armory via touch tap on expanded ARMORY_PILL downward slop (x=10, y=892 inside { x:8, y:851, w:104, h:54 })
    s.input.emit('pointerdown', makePointer(3, 10, 892, true, true));
    expect(s.armoryOpen).toBe(false);
    s.input.emit('pointerup', makePointer(3, 10, 892, true, false));
    expect(s.armoryOpen).toBe(true);
    advanceMs(scene, 200, 50); // clear 180ms entry lock

    // Swipe across ARMORY_PREVIEW_BTN (> 28px) must NOT open Showcase
    s.input.emit('pointerdown', makePointer(4, ARMORY_PREVIEW_BTN.x + 20, 150, true, true));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    s.input.emit('pointerup', makePointer(4, ARMORY_PREVIEW_BTN.x + 60, 150, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(false);

    // Expanded touch slop tap at y=138 (4px above ARMORY_PREVIEW_BTN top 142) opens Showcase on pointerup (not pointerdown!)
    s.input.emit('pointerdown', makePointer(4, ARMORY_PREVIEW_BTN.x + 20, 138, true, true));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    s.input.emit('pointerup', makePointer(4, ARMORY_PREVIEW_BTN.x + 22, 140, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);

    // Close Showcase via Escape after 180ms preview entry lock; verify bottom edge of TOUCH_ARMORY_PREVIEW_HIT_RECT (y=180) opens Preview
    advanceMs(scene, 200, 50); // clear 180ms Showcase preview lock
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(scene.getTurretShowcaseState().open).toBe(false);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock
    s.input.emit('pointerdown', makePointer(4, ARMORY_PREVIEW_BTN.x + 20, 180, true, true));
    s.input.emit('pointerup', makePointer(4, ARMORY_PREVIEW_BTN.x + 20, 180, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getMetaStore().getState().ash).toBe(100);

    // Close Showcase via Escape after 180ms preview entry lock; verify a slightly low thumb tap in the 10px dead zone (y=185, between TOUCH_ARMORY_PREVIEW_HIT_RECT bottom 180 and Slot [2] top 190) NEVER opens Preview OR buys Slot [2]!
    advanceMs(scene, 200, 50); // clear 180ms Showcase preview lock
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(scene.getTurretShowcaseState().open).toBe(false);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock
    s.input.emit('pointerdown', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 185, true, true));
    s.input.emit('pointerup', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 185, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getMetaStore().getState().ash).toBe(100);

    // Verify cross-target thumb drift (Preview y=170 -> Slot [2] y=194, 24px <= 28px) cancels safely without spending Ash!
    s.input.emit('pointerdown', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 170, true, true));
    s.input.emit('pointerup', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 194, true, false));
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getTurretShowcaseState().open).toBe(false);

    // [A.1] Background/gap-to-button drift (null -> 'turret:1' AND null -> 'launch', <= 28px) MUST NOT spend Ash or launch!
    const simBeforeGapDrift = s.sim;
    s.input.emit('pointerdown', makePointer(5, 390, 185, true, true)); // 10px dead-zone gap above Slot [2] (null target)
    s.input.emit('pointerup', makePointer(5, 390, 196, true, false)); // drifts 11px onto Slot [2] ('turret:1')
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    s.input.emit('pointerdown', makePointer(5, 350, 774, true, true)); // gap above launch button (null target)
    s.input.emit('pointerup', makePointer(5, 350, 796, true, false)); // drifts 22px onto launch button ('launch')
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeGapDrift);

    // Background-to-background tap (null === null) still clears armed restart confirmation cleanly
    s.armoryMidRunRestartArmed = true;
    s.input.emit('pointerdown', makePointer(5, 320, 155, true, true));
    s.input.emit('pointerup', makePointer(5, 322, 157, true, false));
    expect(s.armoryMidRunRestartArmed).toBe(false);

    // [A.5 Red-Team #1] Real Phaser 3 pointerup with wasCanceled:true on Armory purchase AND launch buttons MUST NOT spend Ash or launch!
    const simBeforeCanceledArmory = s.sim;
    s.input.emit('pointerdown', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 192, true, true));
    s.input.emit(
      'pointerup',
      makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 192, true, false, undefined, true),
    );
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.armoryOpen).toBe(true);
    s.input.emit('pointerdown', makePointer(5, 350, 812, true, true));
    s.input.emit('pointerup', makePointer(5, 350, 812, true, false, undefined, true));
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeCanceledArmory);

    // Clean tap on Slot [2] top edge (y=192, inside ARMORY_TURRET_GRID.y=190) does NOT trigger Preview slop and unlocks ridgebreaker (proves modal down state reset cleanly!)
    s.input.emit('pointerdown', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 192, true, true));
    s.input.emit('pointerup', makePointer(5, ARMORY_PREVIEW_BTN.x + 20, 192, true, false));
    // Slot [2] is ridgebreaker (cost 80, ash=100) -> unlocks & opens Unlock Showcase for ridgebreaker (NOT preview for ashrain!)
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(scene.getTurretShowcaseState().mode).toBe('unlock');
    expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');

    // [B.4] Closing Armory via pointer click ([返回战斗] at 100, 812) suppresses pre-release jitter so turret aim NEVER snaps to (100, 812)!
    advanceMs(scene, 200, 50); // clear 180ms Unlock Showcase entry lock
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // close showcase back to Armory
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock
    s.aimX = 270;
    s.aimY = 300;
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointerdown', makePointer(0, 100, 812, false, true)); // mouse click ARMORY_RESUME_BTN
    expect(s.armoryOpen).toBe(false);
    // Pre-release pointer jitter while button is still held MUST NOT snap turret aim to (102, 810)
    s.input.emit('pointermove', makePointer(0, 102, 810, false, true));
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.pointerDownLeft).toBe(false);
    s.input.emit('pointerup', makePointer(0, 102, 810, false, false));

    s.events.emit('shutdown');
  });

  it('4. OnboardingFlowController 3-step live flow + MetaProgressionStore persistence + banner arbitration + Boss sweep clearance + upgrade cache/no-hud-dup + settlement guard + veteran skip + combat a11yToast Y=COMBAT_A11Y_TOAST_Y', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // A. Opening tide banner (bannerTimerMs=1500) defers onboarding banner (0% overlap with drawBannerPlate)
    expect(s.bannerTimerMs).toBeGreaterThan(0);
    s.renderHud();
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    // Desktop opening preserves legacy PC hint for desktop backward compatibility
    expect(s.onboardingHintLabel.visible).toBe(true);

    // [B.5] Combat a11yToastLabel sits at COMBAT_A11Y_TOAST_Y with strokeThickness=2, clear of DEFENSE_LINE_Y & TOUCH_COOL_PAD_RECT
    s.keysByCode.get(77)?.emit('down', {}, { repeat: false }); // [M] mute toast
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(COMBAT_A11Y_TOAST_Y);
    expect(s.a11yToastLabel.style.strokeThickness).toBe(2);
    expect(s.a11yToastLabel.y).toBeGreaterThan(DEFENSE_LINE_Y);
    expect(s.a11yToastLabel.y).toBeLessThan(TOUCH_COOL_PAD_RECT.y);

    // B. Advance past tide banner -> Step 1 (1/3) renders cleanly on hudGfx with 0 earcut
    advanceMs(scene, 1600, 50);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.onboardingFlow.getStep()).toBe('aim');
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('1/3');
    expect(s.onboardingPromptLabel.visible).toBe(true);
    expect(s.onboardingPromptLabel.text).toBe('移动瞄准 · 自动开火');
    expect(s.onboardingStepTagLabel.y).toBe(ONBOARDING_BANNER_RECT.y + ONBOARDING_BANNER_RECT.h * 0.5);
    expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(s.hudGfx.fillCircleCalls).toBe(0);

    // Active Boss HP bar shifts onboarding banner down to ONBOARDING_BANNER_BOSS_Y (118) with 0% overlap
    s.sim.ashers.push({
      id: 9999,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: 270,
      y: 260,
      vx: 0,
      vy: 0,
      radius: 34,
      hp: 800,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      armor: 4,
      hardness: 2,
      speed: 20,
      contactDamage: 20,
      reward: 10,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
      entranceComplete: true,
      tidebringerId: 'tidebringer-ironspine',
    });
    scene.update(2000, 16.67);
    expect(s.bossBarBoundsApplied).toBe(true);
    expect(s.onboardingStepTagLabel.y).toBe(ONBOARDING_BANNER_BOSS_Y + ONBOARDING_BANNER_RECT.h * 0.5);
    // [B.3] While Boss onboarding banner is visible (y=118..148), sweepCalloutLabel minCalloutY rises to >= 166 (0% overlap)
    s.dispatchKillClusters(
      [
        {
          tier: 'sweep',
          count: 4,
          x: 270,
          y: 90,
          spanRadius: 20,
          angle: -Math.PI / 2,
          hasCrit: false,
          isBoss: false,
          particleBudget: 6,
          ringCount: 1,
          ringRadius: 40,
          ringAlpha: 0.6,
          shakePower: 0,
          calloutText: '横扫 ×4',
          chainPointCount: 0,
          chainPointsX: [0],
          chainPointsY: [0],
        },
      ],
      true,
      true,
      false,
    );
    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(166);
    // And while a tide/boss banner is active in Boss mode, onboarding banner defers cleanly (0% overlap with drawBannerPlate)
    s.bannerTimerMs = 1200;
    s.renderHud();
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    s.bannerTimerMs = 0;
    s.sim.ashers.length = 0;
    scene.update(2050, 16.67);

    // Entering touch mode suppresses legacy PC onboardingHintLabel AND switches prompt to touch wording!
    s.input.emit('pointerdown', makePointer(1, 200, 480, true, true));
    s.renderHud();
    expect(s.onboardingHintLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.text).toBe('按住屏幕拖动瞄准 · 自动开火');

    // Drag >= 48px + hit event completes Step 1 & persists aimed=true immediately
    s.input.emit('pointermove', makePointer(1, 290, 480, true, true));
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 270,
        y: 300,
        damage: 15,
        hpDamage: 15,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0,
        isCrit: false,
        angle: -Math.PI / 2,
      },
    ]);
    expect(s.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(scene.getMetaStore().getState().onboarding.aimed).toBe(true);
    s.renderHud();
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('✓ 瞄准就绪');
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(
      s.hudGfx.fillRects.some((r) => r.color === ONBOARDING_TOUCH_COLORS.bannerBorderConfirm),
    ).toBe(true);

    // Advance past 1100ms confirm toast -> Step 2 (2/3) throttle prompt appears
    advanceMs(scene, 1200, 50);
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('2/3');
    expect(s.onboardingPromptLabel.text).toBe('点下方 -/+ 换档 · 红线区 +45%伤');

    // Emit throttle_change -> Step 2 completes & persists shiftedThrottle=true immediately (confirm toast active for 1100ms)
    s.consumeSimEvents([{ type: 'throttle_change', tick: 20, tier: 2, prevTier: 1 }]);
    expect(s.onboardingFlow.getStep()).toBe('pick_card');
    expect(scene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(true);

    // [A.2] Enter upgrade phase WHILE Step 2 confirm toast is still active!
    // 1) hudGfx MUST NOT duplicate drawOnboardingCue during upgrade phase (0 onboarding banner rects on hudGfx)
    // 2) overlayGfx MUST draw green confirm banner -> transition to amber Step 3 banner -> redraw on [B] flash toggle!
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '测试卡', category: '炮体改造', summary: '说明', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    s.renderHud();
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_RECT.y &&
          r.w === ONBOARDING_BANNER_RECT.w,
      ),
    ).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    s.renderOverlays();
    expect(
      s.overlayGfx.fillRects.some((r) => r.color === ONBOARDING_TOUCH_COLORS.bannerBorderConfirm),
    ).toBe(true);

    // Advance past 1100ms confirm toast -> overlayGfx cache invalidates cleanly from green confirm -> amber Step 3!
    advanceMs(scene, 1200, 50);
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('3/3');
    expect(s.onboardingPromptLabel.text).toBe('轻点一张卡片 · 立刻改写打法');
    expect(
      s.overlayGfx.fillRects.some((r) => r.color === ONBOARDING_TOUCH_COLORS.bannerBorderConfirm),
    ).toBe(false);
    expect(
      s.overlayGfx.fillRects.some(
        (r) =>
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_RECT.y &&
          r.w === ONBOARDING_BANNER_RECT.w,
      ),
    ).toBe(true);

    // Toggling [B] flash accessibility redraws upgrade onboarding cue cleanly
    const clearsBeforeFlash = s.overlayGfx.clearCalls;
    s.keysByCode.get(66)?.emit('down', {}, { repeat: false }); // [B] 100% -> 50%
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBeGreaterThan(clearsBeforeFlash);

    // Emit upgrade_picked -> Step 3 completes & persists pickedCard=true, completed=true!
    s.consumeSimEvents([
      { type: 'upgrade_picked', tick: 30, cardId: 'c1', cardName: '测试卡', tide: 2 },
    ]);
    expect(s.onboardingFlow.isCompleted()).toBe(true);
    expect(scene.getMetaStore().getState().onboarding).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    // [A.2] Post-onboarding Upgrade phase (after 1500ms card banner + 1200ms deferred confirm fades) MUST stay 0-redraw steady state!
    advanceMs(scene, 2800, 50);
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    advanceMs(scene, 300, 50); // clear upgrade lock
    const steadyUpgradeClears = s.overlayGfx.clearCalls;
    for (let f = 0; f < 20; f += 1) {
      scene.update(6000 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(steadyUpgradeClears);
    s.events.emit('shutdown');

    // [A.3] Active Step 1 confirm toast MUST NOT bleed or freeze onto Settlement (victory/defeat)!
    const bleedScene = new AshtideScene();
    bleedScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    bleedScene.create();
    const bs = bleedScene as unknown as SceneTestAccess;
    advanceMs(bleedScene, 1600, 50);
    bs.input.emit('pointerdown', makePointer(1, 200, 480, true, true));
    bs.input.emit('pointermove', makePointer(1, 290, 480, true, true));
    bs.consumeSimEvents([
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 270,
        y: 300,
        damage: 15,
        hpDamage: 15,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0,
        isCrit: false,
        angle: -Math.PI / 2,
      },
    ]);
    bs.renderHud();
    expect(bs.onboardingConfirmLabel.visible).toBe(true);
    // Enter defeat immediately while confirm toast is still active -> labels & banner MUST hide!
    bs.sim.phase = 'defeat';
    bs.consumeSimEvents([
      { type: 'run_end', tick: 20, outcome: 'defeat', finalTide: 1, kills: 1, score: 10 },
    ]);
    bs.renderHud();
    expect(bs.onboardingStepTagLabel.visible).toBe(false);
    expect(bs.onboardingPromptLabel.visible).toBe(false);
    expect(bs.onboardingConfirmLabel.visible).toBe(false);
    expect(
      bs.hudGfx.fillRects.some((r) => r.color === ONBOARDING_TOUCH_COLORS.bannerBorderConfirm),
    ).toBe(false);
    bs.events.emit('shutdown');

    // C. Veteran save (already completed in storage) skips onboarding completely!
    const veteranScene = new AshtideScene();
    veteranScene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    veteranScene.create();
    const vs = veteranScene as unknown as SceneTestAccess;
    expect(vs.onboardingFlow.isCompleted()).toBe(true);
    advanceMs(veteranScene, 1600, 50);
    expect(vs.onboardingStepTagLabel.visible).toBe(false);
    expect(vs.onboardingPromptLabel.visible).toBe(false);
    expect(vs.onboardingConfirmLabel.visible).toBe(false);
    vs.events.emit('shutdown');
  });

  it('5. Armory concise card subtexts (0 ellipsis), touch Settlement copy & hidden duplicate [H] pill, overlayHint wordWrap=428, and immediate bottom-bar turret name sync on Armory equip', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 0,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Settlement overlayHint has wordWrap width 428
    expect(s.overlayHint.style.wordWrap?.width).toBe(428);

    // Open Armory in desktop mode -> verify all 4 unlockable meta rule cards use formatArmoryCardTileSubtext (0 ellipsis!)
    const glassExclNames: string[] = [];
    for (const tid of CARD_BY_ID['tide-glass-bounty']?.draftPolicy.excludedTurrets ?? []) {
      const name = TURRET_BY_ID[tid]?.name;
      if (name && !glassExclNames.includes(name)) {
        glassExclNames.push(name);
      }
    }
    const glassExclTag = `不适${glassExclNames.join('/')}`;
    expect(glassExclTag).toContain('不适断脊');

    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    scene.update(100, 16.67);
    expect(s.armoryCardSlots.map((slot) => slot.subText.text)).toEqual([
      '65灰 · 冷枪首弹增伤',
      '75灰 · 停火缓慢修墙',
      '85灰 · 不适余烬 · 击杀溅射爆炸',
      `95灰 · ${glassExclTag} · 脆皮高回报`,
    ]);
    for (const slot of s.armoryCardSlots) {
      expect(slot.subText.text).not.toContain('...');
      expect(slot.subText.text).not.toContain('…');
    }
    // Desktop opening Armory defaultNotice fits <= 410px on 1 line
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(410);

    // Equip ridgebreaker (断脊) inside Armory -> bottom-bar heatStatusLabel IMMEDIATELY syncs to '断脊' on next update()!
    expect(s.heatStatusLabel.text).toContain('骤雨');
    s.keysByCode.get(50)?.emit('down', {}, { repeat: false }); // [2] equip ridgebreaker
    scene.update(120, 16.67);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(s.heatStatusLabel.text).toContain('断脊');

    // Resume mid-run combat (without launching new run) -> bottom-bar heatStatusLabel reverts to active run turret '骤雨'
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    scene.update(140, 16.67);
    expect(s.armoryOpen).toBe(false);
    expect(s.heatStatusLabel.text).toContain('骤雨');

    // Enter touch mode, then trigger Settlement -> touch copy, hidden duplicate [H] pill, and 0-alloc steady state
    s.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'defeat', finalTide: 5, kills: 60, score: 1200 },
    ]);
    advanceMs(scene, 950, 50);

    const touchView = scene.getRunSettlementViewState();
    expect(touchView).not.toBeNull();
    expect(touchView!.secondaryHintText).toBe('轻点上方「前往军械库」或「再来一局」');
    expect(s.overlayHint.text).toBe('轻点上方「前往军械库」或「再来一局」');
    expect(measure12px(s.overlayHint.text) * (13 / 12)).toBeLessThanOrEqual(428);
    expect(s.armoryPillLabel.visible).toBe(false); // duplicate [H] pill hidden on touch Settlement!

    // Steady-state touch Settlement frames emit 0 getState() calls and 0 overlayGfx redraws
    const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
    const steadySettlementClears = s.overlayGfx.clearCalls;
    for (let f = 0; f < 40; f += 1) {
      scene.update(2000 + f * 16.67, 16.67);
    }
    expect(getStateSpy).toHaveBeenCalledTimes(0);
    expect(s.overlayGfx.clearCalls).toBe(steadySettlementClears);
    getStateSpy.mockRestore();

    // Open Armory in touch mode (22 Ash -> 3 affordable Lv.1 bonuses) -> actionable touch guidance <= 410px, and idle Armory stays 0-redraw
    s.input.emit('pointerdown', makePointer(2, 270, 580, true, true)); // SETTLEMENT_CTA_BTN
    s.input.emit('pointerup', makePointer(2, 270, 580, true, false));
    expect(s.armoryOpen).toBe(true);
    scene.update(3000, 16.67);
    expect(s.armoryNoticeLabel.text).toBe('▼ 下方永久改装可解锁 3 项 · 轻点金框强化');
    expect(s.armoryNoticeLabel.style.color).toBe('#fbbf24');
    expect(measure12px(s.armoryNoticeLabel.text)).toBeLessThanOrEqual(410);

    const steadyArmoryClears = s.overlayGfx.clearCalls;
    for (let f = 0; f < 40; f += 1) {
      scene.update(3100 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(steadyArmoryClears);

    // Hybrid mouse exit back on Settlement restores desktop copy via touchMode cache key while keeping duplicate bottom-left [H] pill hidden on desktop Settlement too
    s.armoryOpen = false;
    s.sim.phase = 'defeat';
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 270, 300, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    scene.update(4000, 16.67);
    expect(scene.getRunSettlementViewState()!.secondaryHintText).toContain('[H] 军械库');
    expect(s.overlayHint.text).toContain('[H] 军械库');
    expect(s.armoryPillLabel.visible).toBe(false);
    expect(
      s.overlayGfx.fillRects.some((r) => r.x === 14 && r.y === 852 && r.w === 94),
    ).toBe(false);
    // Returning to combat restores [H] Armory pill visibility cleanly
    s.sim.phase = 'combat';
    s.renderHud();
    expect(s.armoryPillLabel.visible).toBe(true);

    s.events.emit('shutdown');
  });

  it('6. isDevJumpMode() full onboarding/meta isolation + SHUTDOWN & DESTROY listener cleanup (including pointercancel & pointerupoutside) + 0 earcut', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    win.location.search = '?tide=8&turret=ridgebreaker';

    const scene = new AshtideScene();
    const markSpy = vi.spyOn(scene.getMetaStore(), 'markOnboardingProgress');
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    expect(s.onboardingFlow.isDisabled()).toBe(true);
    advanceMs(scene, 1600, 50);
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(false);

    // Aim, hit, throttle, card pick, and run_end in dev-jump mode MUST NEVER persist onboarding
    s.input.emit('pointerdown', makePointer(1, 200, 480, true, true));
    s.input.emit('pointermove', makePointer(1, 320, 420, true, true));
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 270,
        y: 300,
        damage: 30,
        hpDamage: 30,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0,
        isCrit: false,
        angle: -Math.PI / 2,
      },
      { type: 'throttle_change', tick: 11, tier: 2, prevTier: 1 },
      { type: 'upgrade_picked', tick: 12, cardId: 'c1', cardName: '测试', tide: 9 },
      { type: 'run_end', tick: 20, outcome: 'defeat', finalTide: 8, kills: 25, score: 500 },
    ]);
    expect(markSpy).toHaveBeenCalledTimes(0);

    // Zero earcut on both hudGfx and overlayGfx
    s.renderHud();
    s.renderOverlays();
    expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(s.hudGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.hudGfx.fillCircleCalls).toBe(0);
    expect(s.hudGfx.arcCalls).toBe(0);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillCircleCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);

    // Verify ALL pointer + gameout + window touchcancel/pointercancel listeners are bound and strictly removed on SHUTDOWN
    const pointerEvents = [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointerupoutside',
      'pointercancel',
      'gameout',
    ] as const;
    const winObj = (globalThis as Record<string, unknown>).window as {
      removeEventListener: (ev: string, fn: (e?: unknown) => void) => void;
    };
    const removeWinSpy = vi.spyOn(winObj, 'removeEventListener');
    for (const ev of pointerEvents) {
      expect(s.input.listenerCount(ev), `bound ${ev}`).toBeGreaterThan(0);
    }
    expect(windowListeners.get('pointercancel')?.size ?? 0, 'bound window pointercancel').toBeGreaterThan(0);
    expect(windowListeners.get('touchcancel')?.size ?? 0, 'bound window touchcancel').toBeGreaterThan(0);
    expect(windowListeners.get('storage')?.size ?? 0, 'bound window storage').toBeGreaterThan(0);
    s.events.emit('shutdown');
    for (const ev of pointerEvents) {
      expect(s.input.listenerCount(ev), `cleaned on SHUTDOWN ${ev}`).toBe(0);
    }
    expect(windowListeners.get('pointercancel')?.size ?? 0, 'cleaned window pointercancel on SHUTDOWN').toBe(0);
    expect(windowListeners.get('touchcancel')?.size ?? 0, 'cleaned window touchcancel on SHUTDOWN').toBe(0);
    expect(windowListeners.get('storage')?.size ?? 0, 'cleaned window storage on SHUTDOWN').toBe(0);
    expect(
      removeWinSpy.mock.calls.some((call) => call[0] === 'touchcancel'),
      'window.removeEventListener(touchcancel) called on SHUTDOWN',
    ).toBe(true);
    expect(
      removeWinSpy.mock.calls.some((call) => call[0] === 'storage'),
      'window.removeEventListener(storage) called on SHUTDOWN',
    ).toBe(true);

    // Verify DESTROY also cleans all pointer + gameout + window touchcancel + window storage listeners cleanly
    win.location.search = '';
    const scene2 = new AshtideScene();
    scene2.create();
    const s2 = scene2 as unknown as SceneTestAccess;
    for (const ev of pointerEvents) {
      expect(s2.input.listenerCount(ev), `scene2 bound ${ev}`).toBeGreaterThan(0);
    }
    expect(windowListeners.get('touchcancel')?.size ?? 0, 'scene2 bound window touchcancel').toBeGreaterThan(0);
    expect(windowListeners.get('storage')?.size ?? 0, 'scene2 bound window storage').toBeGreaterThan(0);
    s2.events.emit('destroy');
    for (const ev of pointerEvents) {
      expect(s2.input.listenerCount(ev), `cleaned on DESTROY ${ev}`).toBe(0);
    }
    expect(windowListeners.get('touchcancel')?.size ?? 0, 'cleaned window touchcancel on DESTROY').toBe(0);
    expect(windowListeners.get('storage')?.size ?? 0, 'cleaned window storage on DESTROY').toBe(0);
    removeWinSpy.mockRestore();
    markSpy.mockRestore();
  });

  it('7. Audit DEFECT-2/4/7 & R26-6(3): Showcase save-fail hint, 12 pooled hit popups, 180ms arm lock + Showcase [Space]/[Enter] guards, and preview button flashIntensity===0 parity', () => {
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
    win.location.search = '';
    win.localStorage = flakyStorage;

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 200,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'ashlance'],
      selectedTurretId: 'ashlance',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // [B.2 / DEFECT-4] Pooled 12 showcase hit popup labels at depth 67
    expect(s.showcaseHitPopupLabels).toHaveLength(12);
    expect(s.showcaseHitPopupLabels.every((l) => l.depth === 67 && !l.visible)).toBe(true);

    // [B.5 / R26-6(3)] flashEnabled:true, flashIntensity:0 draws ARMORY_PREVIEW_BTN identically to flashEnabled:false
    // Force an intermediate flashEnabled:true, flashIntensity:1 redraw so the Armory overlay cache actually re-renders on intensity 0!
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
    s.renderOverlays();
    const previewRectsOff = s.overlayGfx.fillRects.filter(
      (r) =>
        r.x >= ARMORY_PREVIEW_BTN.x - 1 &&
        r.x + r.w <= ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w + 1 &&
        r.y >= ARMORY_PREVIEW_BTN.y - 1 &&
        r.y + r.h <= ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h + 1,
    );
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.renderOverlays();
    const previewRectsOn = s.overlayGfx.fillRects.filter(
      (r) =>
        r.x >= ARMORY_PREVIEW_BTN.x - 1 &&
        r.x + r.w <= ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w + 1 &&
        r.y >= ARMORY_PREVIEW_BTN.y - 1 &&
        r.y + r.h <= ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h + 1,
    );
    expect(previewRectsOn).not.toEqual(previewRectsOff);
    const clearsBeforeZeroIntensity = s.overlayGfx.clearCalls;
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 0 };
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBeGreaterThan(clearsBeforeZeroIntensity);
    const previewRectsZero = s.overlayGfx.fillRects.filter(
      (r) =>
        r.x >= ARMORY_PREVIEW_BTN.x - 1 &&
        r.x + r.w <= ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w + 1 &&
        r.y >= ARMORY_PREVIEW_BTN.y - 1 &&
        r.y + r.h <= ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h + 1,
    );
    expect(previewRectsZero).toEqual(previewRectsOff);

    // [B.1 / DEFECT-2 + B.2 / DEFECT-4] Trigger save failure on mid-run Showcase unlock/preview -> shows red save-fail hint AND live hit popups!
    s.sim.tide = 3;
    s.sim.kills = 25;
    const midRunSim = s.sim;
    failWrites = true;
    // Open Showcase for ashlance via ARMORY_PREVIEW_BTN, then mutate storage failure via selectTurret
    scene.getMetaStore().selectTurret('ridgebreaker'); // fails write -> isMetaSaveFailed() = true
    scene.getMetaStore().selectTurret('ashlance'); // fails write -> stays ashlance
    s.input.emit(
      'pointerdown',
      makePointer(0, ARMORY_PREVIEW_BTN.x + 20, ARMORY_PREVIEW_BTN.y + 10, false, true),
    );
    s.input.emit(
      'pointerup',
      makePointer(0, ARMORY_PREVIEW_BTN.x + 20, ARMORY_PREVIEW_BTN.y + 10, false, false),
    );
    expect(scene.getTurretShowcaseState().open).toBe(true);
    // Step showcase so ashlance hits dummies and emits hitPopups
    advanceMs(scene, 900, 50);
    expect(s.showcaseHintLabel.text).toBe('⚠ 存档写入失败：本次解锁仅留当前会话');
    expect(s.showcaseHintLabel.style.color).toBe('#fca5a5');
    expect(s.showcaseHitPopupLabels.some((l) => l.visible && l.text.length > 0)).toBe(true);

    // [B.4 / DEFECT-7] Inside mid-run Showcase: BOTH [Space] AND [Enter] are ignored!
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.sim).toBe(midRunSim);

    // Close Showcase -> ALL 12 showcaseHitPopupLabels hide cleanly!
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.showcaseHitPopupLabels.every((l) => !l.visible)).toBe(true);
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock

    // [B.4 / DEFECT-7] Mid-run requestArmoryLaunch() arms restart AND sets 180ms armoryInputLockMs blocking rapid double-tap!
    s.input.emit('pointerdown', makePointer(0, 350, 812, false, true)); // 1st click arms
    s.input.emit('pointerup', makePointer(0, 350, 812, false, false));
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);
    expect(s.sim).toBe(midRunSim);
    // Rapid 0ms muscle-memory 2nd click MUST BE BLOCKED!
    s.input.emit('pointerdown', makePointer(0, 350, 812, false, true));
    s.input.emit('pointerup', makePointer(0, 350, 812, false, false));
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(midRunSim);

    // After 180ms expires, 2nd click launches fresh run cleanly and suppresses pre-release jitter aim snap!
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.aimX = 270;
    s.aimY = 300;
    s.input.emit('pointerdown', makePointer(0, 350, 812, false, true));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(midRunSim);
    s.input.emit('pointermove', makePointer(0, 352, 810, false, true));
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    s.input.emit('pointerup', makePointer(0, 352, 810, false, false));

    // From opening/Settlement Showcase: [Space] is STILL ignored while [Enter] launches in 1 key!
    failWrites = false;
    const simFresh = s.sim;
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    s.input.emit(
      'pointerdown',
      makePointer(0, ARMORY_PREVIEW_BTN.x + 20, ARMORY_PREVIEW_BTN.y + 10, false, true),
    );
    s.input.emit(
      'pointerup',
      makePointer(0, ARMORY_PREVIEW_BTN.x + 20, ARMORY_PREVIEW_BTN.y + 10, false, false),
    );
    expect(scene.getTurretShowcaseState().open).toBe(true);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false }); // [Space] ignored in Showcase!
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.sim).toBe(simFresh);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false }); // [Enter] launches from opening Showcase!
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simFresh);

    s.events.emit('shutdown');
  });

  it('8. [Track A deferBanner] During opening tide banner (bannerTimerMs > 0), top onboarding banner labels & plate are hidden while spatial road_aim chevrons STILL render with 0 earcut', () => {
    const deferScene = new AshtideScene();
    deferScene.create();
    const ds = deferScene as unknown as SceneTestAccess;

    expect(ds.bannerTimerMs).toBeGreaterThan(0);
    expect(ds.onboardingFlow.getStep()).toBe('aim');
    ds.renderHud();

    expect(ds.onboardingStepTagLabel.visible).toBe(false);
    expect(ds.onboardingPromptLabel.visible).toBe(false);
    expect(ds.onboardingConfirmLabel.visible).toBe(false);
    // Zero top banner plate painted at ONBOARDING_BANNER_RECT while tide banner owns top band
    expect(
      ds.hudGfx.fillRects.some(
        (r) =>
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_RECT.y &&
          r.w === ONBOARDING_BANNER_RECT.w,
      ),
    ).toBe(false);
    // Spatial road_aim chevrons STILL render at ONBOARDING_ROAD_GUIDE_Y with zero earcut
    const roadAimChevrons = ds.hudGfx.fillTriangles.filter(
      (t) => t.y0 === ONBOARDING_ROAD_GUIDE_Y,
    );
    expect(ds.hudGfx.fillTriangles.length).toBeGreaterThanOrEqual(2);
    expect(roadAimChevrons.length).toBe(2);
    expect(ds.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(ds.hudGfx.strokeRoundedRectCalls).toBe(0);
    expect(ds.hudGfx.fillCircleCalls).toBe(0);
    expect(ds.hudGfx.arcCalls).toBe(0);
    expect(ds.hudGfx.fillPathCalls).toBe(0);
    expect(ds.hudGfx.strokePathCalls).toBe(0);

    // Boss bar + active tide banner keeps isBossOnboardingBannerActive() === false (no top banner shown)
    ds.bossBarBoundsApplied = true;
    expect(ds.isBossOnboardingBannerActive()).toBe(false);

    // Transitioning from combat (deferBanner=true) into Upgrade overlay resets scratch deferBanner=false cleanly
    ds.sim.phase = 'upgrade';
    ds.sim.upgradeChoices = [
      { id: 'c1', name: '测试卡', category: '炮体改造', summary: '说明', kind: 'rule_card' },
    ];
    ds.enterUpgradePhase();
    ds.renderOverlays();
    expect(ds.bannerTimerMs).toBe(0);
    // Step 1/3 or Step 3 banner paints on overlayGfx when onboarding is active in Upgrade (never stuck deferred)
    expect(
      ds.overlayGfx.fillRects.some(
        (r) =>
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_RECT.y &&
          r.w === ONBOARDING_BANNER_RECT.w,
      ),
    ).toBe(true);
    ds.events.emit('shutdown');
  });

  it('9. [Track A flashIntensity] drawArmoryPreviewButton renders strictly monotonic 0% < 50% < 100% highlight/accent/border alpha with clean Armory cache invalidation', () => {
    const flashScene = new AshtideScene();
    flashScene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    flashScene.create();
    const fs = flashScene as unknown as SceneTestAccess;

    fs.keysByCode.get(72)?.emit('down', {}, { repeat: false }); // open Armory
    expect(fs.armoryOpen).toBe(true);

    const samplePreviewButton = (flashEnabled: boolean, flashIntensity: number) => {
      const clearsBefore = fs.overlayGfx.clearCalls;
      fs.accessibility = { ...fs.accessibility, flashEnabled, flashIntensity };
      fs.renderOverlays();
      const rects = fs.overlayGfx.fillRects.filter(
        (r) =>
          r.x >= ARMORY_PREVIEW_BTN.x - 1 &&
          r.x + r.w <= ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w + 1 &&
          r.y >= ARMORY_PREVIEW_BTN.y - 1 &&
          r.y + r.h <= ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h + 1,
      );
      const topHighlight = rects.find(
        (r) =>
          r.color === 0xbae6fd &&
          r.x === ARMORY_PREVIEW_BTN.x + 2 &&
          r.y === ARMORY_PREVIEW_BTN.y + 2,
      );
      const leftAccent = rects.find(
        (r) => r.x === ARMORY_PREVIEW_BTN.x + 3 && r.y === ARMORY_PREVIEW_BTN.y + 5,
      );
      const topBorder = rects.find(
        (r) =>
          r.color === ARMORY_SHOWCASE_COLORS.armoryPreviewBorder &&
          r.x === ARMORY_PREVIEW_BTN.x &&
          r.y === ARMORY_PREVIEW_BTN.y &&
          r.w === ARMORY_PREVIEW_BTN.w,
      );
      return {
        redrew: fs.overlayGfx.clearCalls > clearsBefore,
        rects,
        highlightAlpha: topHighlight?.alpha ?? 0,
        accentAlpha: leftAccent?.alpha ?? 0,
        accentColor: leftAccent?.color ?? 0,
        borderAlpha: topBorder?.alpha ?? 0,
      };
    };

    const s0 = samplePreviewButton(true, 0);
    const s50 = samplePreviewButton(true, 0.5);
    const s100 = samplePreviewButton(true, 1.0);

    expect(s0.redrew).toBe(true);
    expect(s50.redrew).toBe(true);
    expect(s100.redrew).toBe(true);
    // Strict monotonic 0% < 50% < 100% across highlight strip, left amber accent, and outer cyan border
    expect(s0.highlightAlpha).toBe(0);
    expect(s50.highlightAlpha).toBeGreaterThan(s0.highlightAlpha);
    expect(s50.highlightAlpha).toBeLessThan(s100.highlightAlpha);
    expect(s50.accentAlpha).toBeGreaterThan(s0.accentAlpha);
    expect(s50.accentAlpha).toBeLessThan(s100.accentAlpha);
    expect(s50.accentColor).not.toBe(s0.accentColor);
    expect(s50.accentColor).not.toBe(s100.accentColor);
    expect(s50.borderAlpha).toBeGreaterThan(s0.borderAlpha);
    expect(s50.borderAlpha).toBeLessThan(s100.borderAlpha);
    expect(s50.rects).not.toEqual(s0.rects);
    expect(s50.rects).not.toEqual(s100.rects);
    fs.events.emit('shutdown');
  });

  it('10. [Track A beginModalSession(nowMs)] Holding touch aim in combat -> entering Upgrade/Armory at t=5000 anchors touch activity at 5000 so mouse move at 5400 stays touch and exits cleanly at 5500', () => {
    const modalScene = new AshtideScene();
    modalScene.create();
    const ms = modalScene as unknown as SceneTestAccess;

    nowClockMs = 1000;
    ms.input.emit('pointerdown', makePointer(1, 270, 420, true, true));
    expect(ms.touchTracker.isTouchModeActive()).toBe(true);
    expect(ms.touchTracker.isAimPointerActive()).toBe(true);

    nowClockMs = 5000;
    ms.sim.phase = 'upgrade';
    ms.sim.upgradeChoices = [
      { id: 'c1', name: '改写甲', category: '炮体改造', summary: '测试一', kind: 'rule_card' },
      { id: 'c2', name: '改写乙', category: '弹道附加', summary: '测试二', kind: 'rule_card' },
      { id: 'c3', name: '改写丙', category: '生存', summary: '测试三', kind: 'rule_card' },
    ];
    ms.enterUpgradePhase();
    expect(ms.touchTracker.isPointerSuppressed(1)).toBe(true);

    nowClockMs = 5400;
    ms.input.emit('pointermove', makePointer(0, 270, 280, false, false));
    expect(ms.touchTracker.isTouchModeActive()).toBe(true);
    expect(ms.hoveredUpgradeIndex).toBe(-1);

    nowClockMs = 5500;
    ms.input.emit('pointermove', makePointer(0, 270, 280, false, false));
    expect(ms.touchTracker.isTouchModeActive()).toBe(false);

    // Same timestamp anchor check on openArmory() while holding touch aim
    ms.sim.phase = 'combat';
    nowClockMs = 6000;
    ms.input.emit('pointerdown', makePointer(2, 270, 420, true, true));
    expect(ms.touchTracker.isTouchModeActive()).toBe(true);
    nowClockMs = 7000;
    ms.openArmory();
    nowClockMs = 7400;
    ms.input.emit('pointermove', makePointer(0, 270, 300, false, false));
    expect(ms.touchTracker.isTouchModeActive()).toBe(true);
    nowClockMs = 7500;
    ms.input.emit('pointermove', makePointer(0, 270, 300, false, false));
    expect(ms.touchTracker.isTouchModeActive()).toBe(false);
    ms.events.emit('shutdown');
  });

  it('11. [R3 stale cancel dedupe expiry] Unpaired Phaser cancel at t=1000 followed >100ms later by fresh cancel + paired window cancel leaves no stale count that swallows orphaned { pointerId: 999 } fallback', () => {
    for (const useWasCanceledPointerUp of [false, true]) {
      const cancelScene = new AshtideScene();
      cancelScene.create();
      const cs = cancelScene as unknown as SceneTestAccess;

      nowClockMs = 1000;
      // Hold 3 fingers simultaneously: Finger 15 (aim), Finger 16 (cool pad), Finger 17 (secondary aim)
      cs.input.emit('pointerdown', makePointer(1, 270, 460, true, true, 15));
      cs.input.emit(
        'pointerdown',
        makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 16),
      );
      cs.input.emit('pointerdown', makePointer(3, 210, 420, true, true, 17));
      expect(cs.touchTracker.getAimPointerId()).toBe(15);
      expect(cs.touchTracker.isCoolPadHeld()).toBe(true);

      // Unpaired Phaser cancel on Finger 16 at t=1000 (no matching window pointercancel arrives)
      if (useWasCanceledPointerUp) {
        cs.input.emit(
          'pointerup',
          makePointer(
            2,
            TOUCH_COOL_PAD_RECT.x + 30,
            TOUCH_COOL_PAD_RECT.y + 20,
            true,
            false,
            16,
            true,
          ),
        );
      } else {
        cs.input.emit(
          'pointercancel',
          makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, false, 16),
        );
      }
      expect(cs.touchTracker.isCoolPadHeld()).toBe(false);
      expect(cs.touchTracker.getAimPointerId()).toBe(15);

      // Advance >100ms (t=1200) with NO pointerdown in between -> fresh Phaser cancel on Finger 17 + paired window cancel
      nowClockMs = 1200;
      if (useWasCanceledPointerUp) {
        cs.input.emit('pointerup', makePointer(3, 210, 420, true, false, 17, true));
      } else {
        cs.input.emit('pointercancel', makePointer(3, 210, 420, true, false, 17));
      }
      // Paired mismatched-ID window pointercancel consumes ONLY the fresh t=1200 cancel (preserving Finger 15)
      emitWindowEvent('pointercancel', { pointerId: 55 });
      expect(cs.touchTracker.getAimPointerId()).toBe(15);
      expect(cs.touchTracker.isAimPointerActive()).toBe(true);

      // Subsequent orphaned window pointercancel { pointerId: 999 } at t=1210 MUST NOT be swallowed -> triggers clearPointerButtons()!
      nowClockMs = 1210;
      emitWindowEvent('pointercancel', { pointerId: 999 });
      expect(
        cs.touchTracker.isAimPointerActive(),
        `wasCanceledPointerUp=${String(useWasCanceledPointerUp)}: orphaned fallback must clear stuck aim`,
      ).toBe(false);
      expect(cs.pointerDownLeft).toBe(false);
      cs.events.emit('shutdown');
    }
  });

  it('12. [Audit Finding 1 — GAME_OUT touch drift] Multi-touch GAME_OUT preserves Finger #1 aim & Finger #2 Cool Pad while desktop mouse-only GAME_OUT clears mouse buttons cleanly', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;
    advanceMs(scene, 1600, 50);

    // Seed an engageable enemy so computeHoldFire() reflects Cool Pad cleanly
    s.sim.ashers.push({
      id: 9101,
      kind: 'drifter',
      name: '游灰者',
      archetype: 'crawler',
      x: 270,
      y: 340,
      vx: 0,
      vy: 20,
      radius: 17,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 20,
      contactDamage: 10,
      reward: 1,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });

    // Hold Finger #1 (eventPointerId=15) aiming on highway + Finger #2 (eventPointerId=16) holding Cool Pad
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true, 15));
    s.input.emit(
      'pointerdown',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, true, 16),
    );
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.computeHoldFire()).toBe(false);

    // Emit GAME_OUT with touchmove event AND no-arg GAME_OUT while multi-touch is active
    s.input.emit('gameout', 1000, { type: 'touchmove' });
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.computeHoldFire()).toBe(false);

    s.input.emit('gameout');
    expect(s.touchTracker.getAimPointerId()).toBe(15);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.computeHoldFire()).toBe(false);

    // Sliding Finger #1 back onto canvas continues updating aimX/aimY smoothly (zero freeze!)
    nowClockMs += 40;
    s.input.emit('pointermove', makePointer(1, 210, 420, true, true, 15));
    expect(s.aimX).toBe(210);
    expect(s.aimY).toBe(420 + TOUCH_AIM_OFFSET_Y);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.computeHoldFire()).toBe(false);

    // Lift both fingers cleanly, wait >= 500ms, and exit touch mode to verify desktop mouse-only GAME_OUT
    nowClockMs += 40;
    s.input.emit(
      'pointerup',
      makePointer(2, TOUCH_COOL_PAD_RECT.x + 30, TOUCH_COOL_PAD_RECT.y + 20, true, false, 16),
    );
    s.input.emit('pointerup', makePointer(1, 210, 420, true, false, 15));
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 270, 400, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);

    // Desktop mouse left + right buttons held -> GAME_OUT clears pointerDownLeft & pointerDownRight cleanly
    s.input.emit('pointerdown', makePointer(0, 270, 400, false, true));
    s.input.emit('pointerdown', {
      id: 0,
      x: 270,
      y: 400,
      button: 2,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      isDown: true,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownLeft).toBe(true);
    expect(s.pointerDownRight).toBe(true);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);

    s.input.emit('gameout', 2000, { type: 'mouseout' });
    expect(s.pointerDownLeft).toBe(false);
    expect(s.pointerDownRight).toBe(false);
    expect(s.leftClickBuffered).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.activePointerIds.size).toBe(0);

    // [Red-Team Bug #3] Desktop mouse right-click drag-out GAME_OUT leaves zero leaked activePointerIds
    s.input.emit('pointerdown', {
      id: 0,
      x: 270,
      y: 400,
      button: 2,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      isDown: true,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);
    expect(s.activePointerIds.has(0)).toBe(true);
    s.input.emit('gameout', 2100, { type: 'mouseout' });
    expect(s.pointerDownRight).toBe(false);
    expect(s.activePointerIds.size).toBe(0);

    // [Red-Team Bug #3] Desktop mouse UI-captured drag-out (Top HUD y<66 & bottom bar y>=906) GAME_OUT leaks 0 activePointerIds or uiCapturedPointerIds
    s.input.emit('pointerdown', makePointer(0, 200, 30, false, true));
    expect(s.activePointerIds.has(0)).toBe(true);
    expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
    expect(s.pillPointerCaptured).toBe(true);
    s.input.emit('gameout', 2200, { type: 'mouseout' });
    expect(s.activePointerIds.size).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
    expect(s.pillPointerCaptured).toBe(false);

    s.input.emit('pointerdown', makePointer(0, 180, 935, false, true));
    expect(s.activePointerIds.has(0)).toBe(true);
    expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
    expect(s.pillPointerCaptured).toBe(true);
    s.input.emit('gameout', 2300, { type: 'mouseout' });
    expect(s.activePointerIds.size).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
    expect(s.pillPointerCaptured).toBe(false);

    // [Red-Team Bug #3] GAME_OUT with { type: 'pointerout', pointerType: 'touch' } right after beginModalSession() is ignored cleanly
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 270, 480, true, true, undefined, false, 301));
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '改写甲', category: '炮体改造', summary: '测试一', kind: 'rule_card' },
    ];
    s.enterUpgradePhase(); // calls beginModalSession(nowMs): activeTouchPointerIds emptied while id=1 stays suppressed
    s.suppressLeftFireUntilRelease = true;
    s.pillPointerCaptured = true;
    expect(s.touchTracker.isPointerSuppressed(1)).toBe(true);
    expect(s.activePointerIds.has(1)).toBe(true);
    s.input.emit('gameout', 2400, { type: 'pointerout', pointerType: 'touch' });
    expect(s.touchTracker.isPointerSuppressed(1)).toBe(true);
    expect(s.activePointerIds.has(1)).toBe(true);
    expect(s.suppressLeftFireUntilRelease).toBe(true);
    expect(s.pillPointerCaptured).toBe(true);

    s.events.emit('shutdown');
  });

  it('13. [Audit Finding 2 — pointercancel vs touchcancel namespace & ordering] Touch pointercancel before touchcancel never wipes or cross-cancels fingers; window touchcancel cancels ONLY exact Touch.identifier', () => {
    class MockTouchEvent {}
    (globalThis as Record<string, unknown>).TouchEvent = MockTouchEvent;

    try {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;
      advanceMs(scene, 1600, 50);

      s.sim.ashers.push({
        id: 9201,
        kind: 'drifter',
        name: '游灰者',
        archetype: 'crawler',
        x: 270,
        y: 340,
        vx: 0,
        vy: 20,
        radius: 17,
        hp: 500,
        maxHp: 500,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 20,
        contactDamage: 10,
        reward: 1,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });

      // Chromium/WebKit Phaser TouchManager pointers: Phaser pool slot id=1/2, native Touch.identifier=101/102 (no event.pointerId!)
      s.input.emit('pointerdown', makePointer(1, 270, 460, true, true, undefined, false, 101));
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          102,
        ),
      );
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      expect(s.computeHoldFire()).toBe(false);

      // 1a. Browser fires window pointercancel FIRST with mismatched PointerEvent.pointerId=43 -> MUST NOT wipe Finger #1 or #2!
      emitWindowEvent('pointercancel', { pointerId: 43, pointerType: 'touch' });
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      expect(s.computeHoldFire()).toBe(false);

      // 1b. Cross-collision test: window pointercancel { pointerId: 2, pointerType: 'touch' } MUST NOT falsely cancel Phaser slot 2!
      emitWindowEvent('pointercancel', { pointerId: 2, pointerType: 'touch' });
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      expect(s.computeHoldFire()).toBe(false);

      // 2. Window touchcancel fires with changedTouches: [{ identifier: 102 }] -> cancels ONLY Finger #2 Cool Pad while Finger #1 stays aiming & firing!
      emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 102 }] });
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // Finger #1 still tracks movement cleanly
      nowClockMs += 30;
      s.input.emit('pointermove', makePointer(1, 225, 410, true, true, undefined, false, 101));
      expect(s.aimX).toBe(225);
      expect(s.aimY).toBe(410 + TOUCH_AIM_OFFSET_Y);

      // 3. Phaser-first ordering: Phaser emits pointerup(wasCanceled:true) for identifier 103, then window touchcancel arrives within <=100ms -> Finger #1 preserved!
      nowClockMs += 40;
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          103,
        ),
      );
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      s.input.emit(
        'pointerup',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          false,
          undefined,
          true,
          103,
        ),
      );
      emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 103 }] });
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // 4. Verify identifier === 0 (Chrome/Android primary touch) cancels cleanly by exact identifier without wiping Finger #1!
      nowClockMs += 150;
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          0,
        ),
      );
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 0 }] });
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // 5. [Red-Team Bug #1 + Bug #2 pass-through] Primary touch identifier===0 + surviving Finger #2 (identifier=101):
      // Pre-touch desktop mouse button passes through Bug #2 via wasKnownActive without erasing touch identifier 0 mapping!
      s.input.emit('pointerup', makePointer(1, 225, 410, true, false, undefined, false, 101));
      nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      s.input.emit('pointermove', makePointer(0, 270, 460, false, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      s.input.emit('pointerdown', {
        id: 0,
        x: 270,
        y: 460,
        button: 2,
        wasTouch: false,
        wasCanceled: false,
        identifier: 0,
        pointerType: 'mouse',
        isDown: true,
        leftButtonDown: () => false,
        rightButtonDown: () => true,
      });
      expect(s.activePointerIds.has(0)).toBe(true);
      expect(s.pointerDownRight).toBe(true);

      s.input.emit('pointerdown', makePointer(1, 270, 460, true, true, undefined, false, 0));
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          101,
        ),
      );
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      expect(s.touchIdentifierToPointerId.get(0)).toBe(1);
      // Pre-touch mouse pointerup (id:0, wasTouch:false, identifier:0) passes through Bug #2 -> releases right-click & preserves touch id 0!
      s.input.emit('pointerup', makePointer(0, 270, 460, false, false, undefined, false, 0));
      expect(s.activePointerIds.has(0)).toBe(false);
      expect(s.pointerDownRight).toBe(false);
      expect(s.touchIdentifierToPointerId.get(0)).toBe(1);
      // Mouse pointercancel (id:0, wasTouch:false, identifier:0) & wrong-owner touch pointerup (id:9, identifier:0) also preserve touch id 0!
      s.input.emit('pointercancel', makePointer(0, 270, 460, false, false, undefined, true, 0));
      expect(s.touchIdentifierToPointerId.get(0)).toBe(1);
      s.input.emit('pointerup', makePointer(9, 270, 460, true, false, undefined, false, 0));
      expect(s.touchIdentifierToPointerId.get(0)).toBe(1);
      // Advance >100ms past mouse pointercancel dedupe window -> window touchcancel cancels ONLY Finger #1 (id 0) and preserves Finger #2!
      nowClockMs += 150;
      emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 0 }] });
      expect(s.touchTracker.isAimPointerActive()).toBe(false);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true); // surviving Finger #2 preserved!
      s.input.emit(
        'pointerup',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          false,
          undefined,
          false,
          101,
        ),
      );

      // 6. Multi-touch changedTouches.length >= 2:
      // (a) 1 already Phaser-deduped + 1 matched cancel in same event preserves surviving 3rd finger!
      nowClockMs += 60;
      s.input.emit('pointerdown', makePointer(1, 270, 460, true, true, undefined, false, 201));
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          202,
        ),
      );
      s.input.emit('pointerdown', makePointer(3, 210, 420, true, true, undefined, false, 203));
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      // Phaser cancels Finger #2 (202) first, then window touchcancel reports both 202 (deduped) + 203 (matched)
      s.input.emit(
        'pointerup',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          false,
          undefined,
          true,
          202,
        ),
      );
      emitWindowEvent('touchcancel', {
        changedTouches: [{ identifier: 202 }, { identifier: 203 }],
      });
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.activePointerIds.has(3)).toBe(false);
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // (b) 2 simultaneous matched cancels in same event preserve surviving 3rd finger!
      nowClockMs += 40;
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          204,
        ),
      );
      s.input.emit('pointerdown', makePointer(3, 210, 420, true, true, undefined, false, 205));
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      emitWindowEvent('touchcancel', {
        changedTouches: [{ identifier: 204 }, { identifier: 205 }],
      });
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.activePointerIds.has(3)).toBe(false);
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // 7. Orphaned window touchcancel with unknown identifier while Cool Pad is held still falls back to clearPointerButtons() so Cool Pad never locks!
      nowClockMs += 150;
      s.input.emit(
        'pointerdown',
        makePointer(
          2,
          TOUCH_COOL_PAD_RECT.x + 30,
          TOUCH_COOL_PAD_RECT.y + 20,
          true,
          true,
          undefined,
          false,
          104,
        ),
      );
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 999 }] });
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.touchTracker.isAimPointerActive()).toBe(false);

      s.events.emit('shutdown');
    } finally {
      delete (globalThis as Record<string, unknown>).TouchEvent;
    }
  });

  it('14. [Audit Finding 3 — Letterbox, iOS ghost mouse click & Top HUD y<66 guard] Suppresses off-canvas letterbox & quiet-window mouse ghost clicks on Settlement/modals and captures Top HUD touches without aim snap or hijack', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 100 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;
    advanceMs(scene, 1600, 50);

    // --- Part A: Combat top-letterbox (ly = -40) and Top HUD (ly = 30) ---
    s.sim.ashers.length = 0; // no engageable ashers -> computeHoldFire() is false unless left fire forced
    s.aimX = 270;
    s.aimY = 420;
    expect(s.computeHoldFire()).toBe(false);

    // Off-canvas top letterbox touch (ly = -40): enters touchMode for balanced release, NEVER snaps aim to 74 or forces fire
    s.input.emit('pointerdown', makePointer(1, 200, -40, true, true, undefined, false, 201));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(420);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);
    s.input.emit('pointerup', makePointer(1, 200, -40, true, false, undefined, false, 201));

    // Top HUD touch (ly = 30 < 66, identifier=0): NEVER snaps aim to TOP_ENGAGE_Y (74) or forces fire
    // [Red-Team Bug #2] Ghost mouse pointerdown/pointerup (id:0, wasTouch:false, identifier:0) within <500ms while touch holds Top HUD MUST NOT clear pillPointerCaptured or touch mappings!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 200, 30, true, true, undefined, false, 0));
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(420);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);
    expect(s.pillPointerCaptured).toBe(true);
    expect(s.touchTracker.isUiPointerCaptured(2)).toBe(true);
    expect(s.touchIdentifierToPointerId.get(0)).toBe(2);
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(0, 200, 30, false, true, undefined, false, 0));
    s.input.emit('pointerup', makePointer(0, 200, 30, false, false, undefined, false, 0));
    expect(s.pillPointerCaptured).toBe(true);
    expect(s.touchTracker.isUiPointerCaptured(2)).toBe(true);
    expect(s.touchIdentifierToPointerId.get(0)).toBe(2);
    s.input.emit('pointerup', makePointer(2, 200, 30, true, false, undefined, false, 0));
    expect(s.pillPointerCaptured).toBe(false);

    // Multi-touch: Finger #1 aims on highway while Finger #2 touches Top HUD (ly = 30) -> Finger #2 MUST NOT register as secondary aim or hijack aim when Finger #1 lifts!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true, undefined, false, 203));
    expect(s.touchTracker.getAimPointerId()).toBe(1);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(500 + TOUCH_AIM_OFFSET_Y); // 458

    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(2, 180, 30, true, true, undefined, false, 204));
    expect(s.touchTracker.getAimPointerId()).toBe(1);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);

    // Lift Finger #1 while Finger #2 remains held on Top HUD -> aim stops cleanly (NOT hijacked by Finger #2!)
    nowClockMs += 30;
    s.input.emit('pointerup', makePointer(1, 270, 500, true, false, undefined, false, 203));
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);

    // Dragging Finger #2 from Top HUD down onto highway still never hijacks aim
    nowClockMs += 30;
    s.input.emit('pointermove', makePointer(2, 180, 300, true, true, undefined, false, 204));
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);
    s.input.emit('pointerup', makePointer(2, 180, 300, true, false, undefined, false, 204));

    // --- Part B: iOS Safari Settlement top-letterbox & <500ms synthetic mouse ghost clicks ---
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'defeat', finalTide: 5, kills: 50, score: 1000 },
    ]);
    advanceMs(scene, 400, 50); // clear 300ms endCooldownMs
    expect(s.endCooldownMs).toBe(0);
    expect(s.armoryOpen).toBe(false);

    // Touch tap on top letterbox (ly = -63) refreshes touch quiet window & MUST NOT dismiss Settlement or snap roll
    const rollBeforeLetterbox = s.settlementRollMs;
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(3, 270, -63, true, true, undefined, false, 205));
    s.input.emit('pointerup', makePointer(3, 270, -63, true, false, undefined, false, 205));
    expect(s.armoryOpen).toBe(false);
    expect(s.settlementRollMs).toBe(rollBeforeLetterbox);

    // Synthetic iOS Safari compatibility mousedown (wasTouch:false) within <500ms at ly=-63 AND at ly=200 MUST NOT dismiss Settlement!
    nowClockMs += 60;
    s.input.emit('pointerdown', makePointer(0, 270, -63, false, true));
    s.input.emit('pointerup', makePointer(0, 270, -63, false, false));
    expect(s.armoryOpen).toBe(false);

    nowClockMs += 60;
    s.input.emit('pointerdown', makePointer(0, 270, 200, false, true));
    s.input.emit('pointerup', makePointer(0, 270, 200, false, false));
    expect(s.armoryOpen).toBe(false);

    // Even after >= 500ms desktop mouse exit, an off-canvas letterbox click (ly = -63) STILL MUST NOT dismiss Settlement!
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointerdown', makePointer(0, 270, -63, false, true));
    s.input.emit('pointerup', makePointer(0, 270, -63, false, false));
    expect(s.armoryOpen).toBe(false);

    // --- Part C: Synthetic iOS mouse ghost clicks (< 500ms after touch) in Upgrade & Armory ---
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '改写甲', category: '炮体改造', summary: '测试一', kind: 'rule_card' },
      { id: 'c2', name: '改写乙', category: '弹道附加', summary: '测试二', kind: 'rule_card' },
      { id: 'c3', name: '改写丙', category: '生存', summary: '测试三', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    advanceMs(scene, 260, 50); // clear 240ms lock
    // Touch outside card refreshes touch quiet window; immediate synthetic mouse click on Card 0 MUST NOT pick!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(4, 270, 120, true, true, undefined, false, 206));
    s.input.emit('pointerup', makePointer(4, 270, 120, true, false, undefined, false, 206));
    nowClockMs += 50;
    s.input.emit('pointerdown', makePointer(0, 270, 280, false, true));
    s.input.emit('pointerup', makePointer(0, 270, 280, false, false));
    expect(s.pendingCardIndex).toBeNull();

    // Armory open: touch background then synthetic mouse click on Slot [2] (390, 208) within <500ms MUST NOT spend Ash!
    s.sim.phase = 'combat';
    s.openArmory(0);
    const ashBeforeArmoryGhost = scene.getMetaStore().getState().ash;
    expect(ashBeforeArmoryGhost).toBeGreaterThanOrEqual(80);
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(5, 320, 155, true, true, undefined, false, 207));
    s.input.emit('pointerup', makePointer(5, 320, 155, true, false, undefined, false, 207));
    nowClockMs += 50;
    s.input.emit('pointerdown', makePointer(0, 390, 208, false, true));
    s.input.emit('pointerup', makePointer(0, 390, 208, false, false));
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getMetaStore().getState().ash).toBe(ashBeforeArmoryGhost);

    // --- Part D: Legitimate desktop mouse return after >= 500ms still works cleanly in Upgrade & Settlement ---
    s.armoryOpen = false;
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    advanceMs(scene, 260, 50); // clear 240ms lock
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointerdown', makePointer(0, 270, 280, false, true));
    s.input.emit('pointerup', makePointer(0, 270, 280, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    expect(s.pendingCardIndex).toBe(0);

    // Re-enter touch mode on Settlement, wait >= 500ms -> desktop mouse click inside canvas opens Armory!
    s.sim.phase = 'defeat';
    s.endCooldownMs = 0;
    s.input.emit('pointerdown', makePointer(6, 270, -63, true, true, undefined, false, 208));
    s.input.emit('pointerup', makePointer(6, 270, -63, true, false, undefined, false, 208));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    expect(s.armoryOpen).toBe(false);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointerdown', makePointer(0, 270, 200, false, true));
    s.input.emit('pointerup', makePointer(0, 270, 200, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    expect(s.armoryOpen).toBe(true);

    s.events.emit('shutdown');
  });

  it('15. Frame-0 coarse-pointer mobile boot activates touchMode & touch-native labels (zero PC hint leakage), cleanly transitions desktop <-> touch, and keeps hybrid coarse+fine laptops in desktop mode', () => {
    const win = (globalThis as Record<string, unknown>).window as Record<string, unknown>;
    const savedMatchMedia = win.matchMedia;
    const savedInnerWidth = win.innerWidth;
    const savedNavigator = win.navigator;

    try {
      // --- Part A: Coarse-only mobile phone (390x844) boots directly into touch mode on Frame 0 ---
      win.matchMedia = (query: string) => ({ matches: query === '(pointer: coarse)' });
      win.innerWidth = 390;
      win.navigator = { maxTouchPoints: 5 };

      const mobileScene = new AshtideScene();
      mobileScene.create();
      const s = mobileScene as unknown as SceneTestAccess;

      // Immediately after create() — zero user touch has happened yet!
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      expect(s.onboardingHintLabel.visible).toBe(false); // zero PC keyboard hint on Frame 0!
      expect(s.armoryPillLabel.visible).toBe(true);
      expect(s.armoryPillLabel.text).toBe('军械库');
      expect(s.armoryPillLabel.x).toBe(61); // centered in ARMORY_PILL (14 + 94 * 0.5)
      expect(s.armoryPillLabel.y).toBe(866); // centered in ARMORY_PILL (852 + 28 * 0.5)
      expect(s.armoryPillLabel.style.color).toBe('#fde68a');

      // Frame-0 HUD render shows touch Cool Pad ("按住散热") & touch Armory pill ("军械库") with zero churn
      s.renderHud();
      expect(s.onboardingHintLabel.visible).toBe(false);
      expect(s.coolPadLabel.visible).toBe(true);
      expect(s.coolPadLabel.text).toBe('按住散热');
      expect(s.armoryPillLabel.visible).toBe(true);
      expect(s.armoryPillLabel.text).toBe('军械库');
      const pillCallsAfterFrame0 = s.armoryPillLabel.setTextCalls;
      s.renderHud();
      expect(s.armoryPillLabel.setTextCalls).toBe(pillCallsAfterFrame0);

      // Opening Armory on mobile shows touch-native turret section header clearing ARMORY_PREVIEW_BTN
      s.openArmory(0);
      s.renderOverlays();
      expect(s.armorySectionTurrets.visible).toBe(true);
      expect(s.armorySectionTurrets.text).toBe('炮型装配 / 解锁（轻点切换或解锁）');
      const touchHeaderWidthPx = measure12px(s.armorySectionTurrets.text) * (13 / 12);
      expect(s.armorySectionTurrets.x + touchHeaderWidthPx).toBeLessThan(ARMORY_PREVIEW_BTN.x - 40);
      const headerCallsAfterOpen = s.armorySectionTurrets.setTextCalls;
      s.renderOverlays();
      expect(s.armorySectionTurrets.setTextCalls).toBe(headerCallsAfterOpen);

      // Startup synthetic mousemove (< 500ms after boot) must NOT drop touch mode prematurely
      nowClockMs += 100;
      s.input.emit('pointermove', makePointer(0, 260, 320, false, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);

      // --- Part B: Advancing >= 500ms + desktop mouse exits touch mode & dynamically updates both labels ---
      nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      s.input.emit('pointermove', makePointer(0, 260, 320, false, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(false);

      // Armory cache key includes isTouchMode -> immediately refreshes armorySectionTurrets without stale cache
      s.renderOverlays();
      expect(s.armorySectionTurrets.text).toBe('炮型装配 / 解锁（数字键 1-6 或点击）');

      // Return to combat HUD -> armoryPillLabel switches to '[H] 军械库' & coolPad hides
      s.armoryOpen = false;
      s.renderOverlays();
      s.renderHud();
      expect(s.armoryPillLabel.text).toBe('[H] 军械库');
      expect(s.coolPadLabel.visible).toBe(false);

      // Touching again cleanly flips both armoryPillLabel & armorySectionTurrets back to touch-native copy!
      nowClockMs += 40;
      s.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
      s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      s.renderHud();
      expect(s.armoryPillLabel.text).toBe('军械库');
      expect(s.coolPadLabel.visible).toBe(true);
      expect(s.coolPadLabel.text).toBe('按住散热');

      s.openArmory(0);
      s.renderOverlays();
      expect(s.armorySectionTurrets.text).toBe('炮型装配 / 解锁（轻点切换或解锁）');
      s.events.emit('shutdown');

      // --- Part C: Hybrid Windows touchscreen laptop (coarse: true & fine: true) boots in desktop mode ---
      win.matchMedia = (query: string) => ({
        matches: query === '(pointer: coarse)' || query === '(pointer: fine)',
      });
      win.innerWidth = 1280;
      win.navigator = { maxTouchPoints: 10 };

      const laptopScene = new AshtideScene();
      laptopScene.create();
      const l = laptopScene as unknown as SceneTestAccess;

      expect(l.touchTracker.isTouchModeActive()).toBe(false);
      expect(l.onboardingHintLabel.visible).toBe(true);
      expect(l.armoryPillLabel.text).toBe('[H] 军械库');
      l.renderHud();
      expect(l.coolPadLabel.visible).toBe(false);
      expect(l.armoryPillLabel.text).toBe('[H] 军械库');

      l.openArmory(0);
      l.renderOverlays();
      expect(l.armorySectionTurrets.text).toBe('炮型装配 / 解锁（数字键 1-6 或点击）');
      l.events.emit('shutdown');
    } finally {
      if (savedMatchMedia === undefined) {
        delete win.matchMedia;
      } else {
        win.matchMedia = savedMatchMedia;
      }
      if (savedInnerWidth === undefined) {
        delete win.innerWidth;
      } else {
        win.innerWidth = savedInnerWidth;
      }
      if (savedNavigator === undefined) {
        delete win.navigator;
      } else {
        win.navigator = savedNavigator;
      }
    }
  });

  it('16. Touch Tactile Press Feedback (Upgrade + Armory live drag-off cancel), R3.2 Armory Collection Progress Summary (y=766, 3 states, 0 churn), and Ashencrown Live Law Badge Onboarding & Sweep-Callout Clearance', () => {
    const srgbToLin = (c8: number): number => {
      const srgb = c8 / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    const relLum = (hex: number): number =>
      0.2126 * srgbToLin((hex >>> 16) & 0xff) +
      0.7152 * srgbToLin((hex >>> 8) & 0xff) +
      0.0722 * srgbToLin(hex & 0xff);
    const blendHex = (fg: number, alpha: number, bg: number): number => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = Math.round(((fg >>> 16) & 0xff) * a + ((bg >>> 16) & 0xff) * (1 - a));
      const g = Math.round(((fg >>> 8) & 0xff) * a + ((bg >>> 8) & 0xff) * (1 - a));
      const b = Math.round((fg & 0xff) * a + (bg & 0xff) * (1 - a));
      return ((r << 16) | (g << 8) | b) >>> 0;
    };
    const contrastRatio = (a: number, b: number): number => {
      const l1 = relLum(a);
      const l2 = relLum(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const hasTactileOverlay = (
      gfx: StubGfxView,
      r: { x: number; y: number; w: number; h: number },
    ): boolean => {
      const hasWash = gfx.fillRects.some(
        (rect) =>
          rect.color === 0x38bdf8 &&
          Math.abs(rect.alpha - 0.14) < 0.005 &&
          rect.x === r.x &&
          rect.y === r.y &&
          rect.w === r.w &&
          rect.h === r.h,
      );
      const hasTopTrim = gfx.fillRects.some(
        (rect) =>
          rect.color === 0x38bdf8 &&
          Math.abs(rect.alpha - 0.96) < 0.005 &&
          rect.x === r.x &&
          rect.y === r.y &&
          rect.w === r.w &&
          rect.h === 2,
      );
      return hasWash && hasTopTrim;
    };

    const getLaunchTactileOverlay = (
      gfx: StubGfxView,
      r: { x: number; y: number; w: number; h: number },
    ) => {
      const wash = gfx.fillRects.find(
        (rect) =>
          rect.color === 0x0b0e14 &&
          Math.abs(rect.alpha - 0.2) < 0.005 &&
          rect.x === r.x &&
          rect.y === r.y &&
          rect.w === r.w &&
          rect.h === r.h,
      );
      const topTrim = gfx.fillRects.find(
        (rect) =>
          rect.color === 0xffffff &&
          Math.abs(rect.alpha - 1) < 0.005 &&
          rect.x === r.x &&
          rect.y === r.y &&
          rect.w === r.w &&
          rect.h === 2,
      );
      return { wash, topTrim };
    };

    const countTactileCyanRects = (gfx: StubGfxView): number =>
      gfx.fillRects.filter(
        (rect) =>
          (rect.color === 0x38bdf8 &&
            (Math.abs(rect.alpha - 0.14) < 0.005 || Math.abs(rect.alpha - 0.96) < 0.005)) ||
          (rect.color === 0x0b0e14 && Math.abs(rect.alpha - 0.2) < 0.005) ||
          (rect.color === 0xffffff && Math.abs(rect.alpha - 1) < 0.005),
      ).length;

    // --- Part A: Upgrade Card Touch Tactile Press Feedback + Hold-Through-Lock + PointerId Isolation + Live Drag-Off Cancel ---
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Activate touch mode cleanly
    s.input.emit('pointerdown', makePointer(1, 270, 460, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 460, true, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    // Enter Upgrade phase with 3 choices
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '改写甲', category: '炮体改造', summary: '测试效果一', kind: 'rule_card' },
      { id: 'c2', name: '改写乙', category: '弹道附加', summary: '测试效果二', kind: 'rule_card' },
      { id: 'c3', name: '改写丙', category: '生存', summary: '测试效果三', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    s.renderOverlays();

    // Hold-through-lock regression: touch starting during 240ms input lock MUST NOT light up on pointermove OR commit on pointerup after lock expires!
    expect(s.upgradeInputLockMs).toBeGreaterThan(0);
    s.input.emit('pointerdown', makePointer(2, 270, 440, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(-1);
    advanceMs(scene, 260, 50); // clear 240ms upgrade lock while Finger #2 is STILL held!
    expect(s.upgradeInputLockMs).toBe(0);
    s.input.emit('pointermove', makePointer(2, 272, 442, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(-1);
    s.renderOverlays();
    expect(s.upgradeCardSlots[1]!.badgeText.style.color).toBe('#e89b3c');
    s.input.emit('pointerup', makePointer(2, 272, 442, true, false));
    expect(s.pendingCardIndex).toBeNull();
    expect(s.touchUpgradePressedCardIdx).toBe(-1);

    // Steady idle frames do 0 redraw and keep Card 1 unhighlighted
    expect(s.hoveredUpgradeIndex).toBe(-1);
    expect(s.upgradeCardSlots[1]!.badgeText.style.color).toBe('#e89b3c');
    expect(s.upgradeCardSlots[1]!.titleText.style.color).toBe('#f4efe6');
    const idleUpgradeClears = s.overlayGfx.clearCalls;
    for (let f = 0; f < 6; f += 1) {
      s.renderOverlays();
    }
    expect(s.overlayGfx.clearCalls).toBe(idleUpgradeClears);

    // Touch pointerdown on Card 1 (Finger id=1, y=398..562) -> sets touchUpgradePressedCardIdx === 1 and repaints highlight with 0 earcut
    s.input.emit('pointerdown', makePointer(1, 270, 440, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(1);
    expect(s.hoveredUpgradeIndex).toBe(-1); // zero stale hover in touch mode!
    expect(s.pendingCardIndex).toBeNull();
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(idleUpgradeClears + 1);
    expect(s.upgradeCardSlots[1]!.badgeText.style.color).toBe('#fff5c0');
    expect(s.upgradeCardSlots[1]!.titleText.style.color).toBe('#fffdf7');
    expect(s.upgradeCardSlots[1]!.summaryText.style.color).toBe('#f1f5f9');
    expect(s.upgradeCardSlots[0]!.badgeText.style.color).toBe('#e89b3c');
    expect(s.upgradeCardSlots[2]!.badgeText.style.color).toBe('#e89b3c');
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillCircleCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);

    // Stray mouse pointermove with event.pointerId === 1 (matching Phaser touch slot id=1) MUST NOT clear Finger #1's press highlight!
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 1));
    expect(s.touchUpgradePressedCardIdx).toBe(1);

    // Idle frames while thumb stays down inside threshold do 0 extra redraws
    const heldUpgradeClears = s.overlayGfx.clearCalls;
    s.renderOverlays();
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(heldUpgradeClears);

    // Live drag-off cancel: dragging > 28px (40px downward) via pointermove clears highlight BEFORE pointerup!
    s.input.emit('pointermove', makePointer(1, 270, 480, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(-1);
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(heldUpgradeClears + 1);
    expect(s.upgradeCardSlots[1]!.badgeText.style.color).toBe('#e89b3c');
    expect(s.upgradeCardSlots[1]!.titleText.style.color).toBe('#f4efe6');

    // Releasing after drag-off leaves pendingCardIndex === null
    s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    expect(s.pendingCardIndex).toBeNull();
    expect(s.touchUpgradePressedCardIdx).toBe(-1);

    // Pressing Card 0 -> pointercancel clears touchUpgradePressedCardIdx === -1 & highlight
    s.input.emit('pointerdown', makePointer(2, 270, 260, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(0);
    s.renderOverlays();
    expect(s.upgradeCardSlots[0]!.badgeText.style.color).toBe('#fff5c0');
    s.input.emit('pointercancel', makePointer(2, 270, 260, true, false));
    expect(s.touchUpgradePressedCardIdx).toBe(-1);
    s.renderOverlays();
    expect(s.upgradeCardSlots[0]!.badgeText.style.color).toBe('#e89b3c');

    // Pressing Card 0 -> pointerup with wasCanceled:true clears touchUpgradePressedCardIdx === -1 without picking
    s.input.emit('pointerdown', makePointer(2, 270, 260, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(0);
    s.input.emit('pointerup', makePointer(2, 270, 260, true, false, undefined, true));
    expect(s.touchUpgradePressedCardIdx).toBe(-1);
    expect(s.pendingCardIndex).toBeNull();

    // Clean press on Card 1 & release inside threshold commits pendingCardIndex === 1 and clears -1
    s.input.emit('pointerdown', makePointer(2, 270, 440, true, true));
    expect(s.touchUpgradePressedCardIdx).toBe(1);
    s.renderOverlays();
    expect(s.upgradeCardSlots[1]!.badgeText.style.color).toBe('#fff5c0');
    s.input.emit('pointerup', makePointer(2, 276, 448, true, false));
    expect(s.pendingCardIndex).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(-1);

    // --- Part B: Armory Touch Tactile Press Feedback + Hold-Through-Lock + PointerId Isolation + WCAG Launch CTA ---
    s.pendingCardIndex = null;
    s.sim.phase = 'combat';

    // Armory hold-through-lock regression: touch starting during 180ms openArmory(180) lock stays null even after lock ticks to 0!
    s.openArmory(180);
    expect(s.armoryInputLockMs).toBe(180);
    s.input.emit('pointerdown', makePointer(1, 300, 210, true, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.input.emit('pointermove', makePointer(1, 302, 212, true, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.renderOverlays();
    expect(countTactileCyanRects(s.overlayGfx)).toBe(0);
    s.input.emit('pointerup', makePointer(1, 302, 212, true, false));
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');

    const idleArmoryClears = s.overlayGfx.clearCalls;
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(idleArmoryClears);

    // B1. Press 'turret:1' (Finger id=1, Slot [2]: x=276, y=190, w=234, h=68) -> paints 0x38bdf8 tactile border on exact rect
    const turret1Rect = { x: 276, y: 190, w: 234, h: 68 };
    s.input.emit('pointerdown', makePointer(1, 300, 210, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('turret:1');
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(idleArmoryClears + 1);
    expect(hasTactileOverlay(s.overlayGfx, turret1Rect)).toBe(true);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillCircleCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);

    // Stray mouse pointermove with event.pointerId === 1 MUST NOT clear Finger #1's Armory press highlight!
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 1));
    expect(s.touchArmoryPressedTargetId).toBe('turret:1');

    // Dragging >28px via pointermove clears touchArmoryPressedTargetId === null LIVE BEFORE pointerup and removes highlight!
    s.input.emit('pointermove', makePointer(1, 300, 248, true, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.renderOverlays();
    expect(countTactileCyanRects(s.overlayGfx)).toBe(0);
    // Release cancels cleanly without spending Ash!
    s.input.emit('pointerup', makePointer(1, 300, 248, true, false));
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');

    // B2. Press 'preview' -> paints 0x38bdf8 highlight on ARMORY_PREVIEW_BTN; dragging off into y=185 dead zone clears BEFORE pointerup!
    s.input.emit('pointerdown', makePointer(3, ARMORY_PREVIEW_BTN.x + 20, 155, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('preview');
    s.renderOverlays();
    expect(hasTactileOverlay(s.overlayGfx, ARMORY_PREVIEW_BTN)).toBe(true);
    s.input.emit('pointermove', makePointer(3, ARMORY_PREVIEW_BTN.x + 20, 185, true, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.renderOverlays();
    expect(countTactileCyanRects(s.overlayGfx)).toBe(0);
    s.input.emit('pointerup', makePointer(3, ARMORY_PREVIEW_BTN.x + 20, 185, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(false);

    // B3. Mid-run split 'launch' (amber & armed crimson WCAG >= 3.0:1 UI / >= 4.5:1 text) + 'resume'
    const midrunLaunchRect = { x: 190, y: 788, w: 320, h: 48 };
    const resumeBtnRect = { x: 30, y: 788, w: 140, h: 48 };
    // Normal amber mid-run 'launch' press
    s.input.emit('pointerdown', makePointer(3, 350, 812, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('launch');
    s.renderOverlays();
    expect(hasTactileOverlay(s.overlayGfx, midrunLaunchRect)).toBe(false); // zero low-contrast cyan on bright amber!
    const amberLaunch = getLaunchTactileOverlay(s.overlayGfx, midrunLaunchRect);
    expect(amberLaunch.wash).toBeDefined();
    expect(amberLaunch.topTrim).toBeDefined();
    const depressedAmber = blendHex(amberLaunch.wash!.color, amberLaunch.wash!.alpha, 0xf59e0b);
    expect(contrastRatio(0x0b0e14, depressedAmber)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(amberLaunch.topTrim!.color, depressedAmber)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(amberLaunch.topTrim!.color, 0x11151d)).toBeGreaterThanOrEqual(3.0);
    s.input.emit('pointercancel', makePointer(3, 350, 812, true, false));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.renderOverlays();
    expect(countTactileCyanRects(s.overlayGfx)).toBe(0);

    // Mid-run active progress -> tapping 'launch' arms crimson restart + sets 180ms armoryInputLockMs + resets pressed target;
    // pressing crimson 'launch' after lock expires paints WCAG-compliant depressed crimson highlight!
    s.sim.tide = 3;
    s.sim.kills = 25;
    s.input.emit('pointerdown', makePointer(3, 350, 812, true, true));
    s.input.emit('pointerup', makePointer(3, 350, 812, true, false));
    expect(s.armoryMidRunRestartArmed).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);
    expect(s.touchArmoryPressedTargetId).toBeNull();
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.input.emit('pointerdown', makePointer(3, 350, 812, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('launch');
    s.renderOverlays();
    const crimsonLaunch = getLaunchTactileOverlay(s.overlayGfx, midrunLaunchRect);
    expect(crimsonLaunch.wash).toBeDefined();
    expect(crimsonLaunch.topTrim).toBeDefined();
    const depressedCrimson = blendHex(crimsonLaunch.wash!.color, crimsonLaunch.wash!.alpha, 0xf87171);
    expect(contrastRatio(0x0b0e14, depressedCrimson)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(crimsonLaunch.topTrim!.color, depressedCrimson)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(crimsonLaunch.topTrim!.color, 0x11151d)).toBeGreaterThanOrEqual(3.0);
    s.input.emit('pointercancel', makePointer(3, 350, 812, true, false));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.armoryMidRunRestartArmed = false;

    s.input.emit('pointerdown', makePointer(3, 100, 812, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('resume');
    s.renderOverlays();
    expect(hasTactileOverlay(s.overlayGfx, resumeBtnRect)).toBe(true);
    s.input.emit('pointerup', makePointer(3, 100, 812, true, false, undefined, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.armoryOpen).toBe(true);

    // B3b. Press 'card:0' (x=30, y=440, w=234, h=60) & 'bonus:0' (x=30, y=600, w=234, h=68) tactile highlight + live drag-off cancel
    const card0Rect = { x: 30, y: 440, w: 234, h: 60 };
    s.input.emit('pointerdown', makePointer(3, 80, 460, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('card:0');
    s.renderOverlays();
    expect(hasTactileOverlay(s.overlayGfx, card0Rect)).toBe(true);
    s.input.emit('pointermove', makePointer(3, 80, 500, true, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(3, 80, 500, true, false));
    expect(scene.getMetaStore().getState().ash).toBe(100);

    const bonus0Rect = { x: 30, y: 600, w: 234, h: 68 };
    s.input.emit('pointerdown', makePointer(3, 80, 620, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
    s.renderOverlays();
    expect(hasTactileOverlay(s.overlayGfx, bonus0Rect)).toBe(true);
    s.input.emit('pointercancel', makePointer(3, 80, 620, true, false));
    expect(s.touchArmoryPressedTargetId).toBeNull();

    // B4. End-screen full-width 'launch' (ARMORY_LAUNCH_BTN: x=90, y=788, w=360, h=48)
    const fullLaunchRect = { x: 90, y: 788, w: 360, h: 48 };
    s.sim.phase = 'defeat';
    s.openArmory(0);
    s.renderOverlays();
    s.input.emit('pointerdown', makePointer(3, 270, 812, true, true));
    expect(s.touchArmoryPressedTargetId).toBe('launch');
    s.renderOverlays();
    const fullAmberLaunch = getLaunchTactileOverlay(s.overlayGfx, fullLaunchRect);
    expect(fullAmberLaunch.wash).toBeDefined();
    expect(fullAmberLaunch.topTrim).toBeDefined();
    s.input.emit('pointermove', makePointer(3, 270, 770, true, true));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.renderOverlays();
    expect(countTactileCyanRects(s.overlayGfx)).toBe(0);
    s.input.emit('pointerup', makePointer(3, 270, 770, true, false));
    expect(s.armoryOpen).toBe(true);

    // --- Part C: R3.2 Armory Collection Progress Summary (y=766, 3 WCAG states, hidden on close, 0 idle churn) ---
    // (a) 0 affordable (starter state, ash=0)
    scene.getMetaStore().resetForTesting({
      ash: 0,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.renderOverlays();
    expect(s.armoryProgressLabel.visible).toBe(true);
    expect(s.armoryProgressLabel.y).toBe(766);
    expect(s.armoryProgressLabel.y).toBeGreaterThan(744); // clears ARMORY_BONUS_GRID bottom (600 + 2*68 + 8 = 744)
    expect(s.armoryProgressLabel.y).toBeLessThan(788); // clears ARMORY_LAUNCH_BTN top (788)
    expect(s.armoryProgressLabel.text).toBe('武装进度：炮型 1/6 · 规则卡 0/4 · 改装 0/19');
    expect(s.armoryProgressLabel.style.color).toBe('#cbd5e1');
    // Idle frames emit 0 setText churn
    const progressCallsIdle = s.armoryProgressLabel.setTextCalls;
    s.renderOverlays();
    s.renderOverlays();
    expect(s.armoryProgressLabel.setTextCalls).toBe(progressCallsIdle);

    // (b) Affordable items present (ash=100)
    scene.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    const expectedAffordable = scene.getMetaStore().getCatalogSnapshot().milestones.affordableCount;
    expect(expectedAffordable).toBeGreaterThan(0);
    s.renderOverlays();
    expect(s.armoryProgressLabel.text).toBe(
      `武装进度：炮型 1/6 · 规则卡 0/4 · 改装 0/19 · 可解锁 ${expectedAffordable} 项`,
    );
    expect(s.armoryProgressLabel.style.color).toBe('#86efac');

    // (c) 100% maxed collection (all 6 turrets, all 4 unlockable cards, all 19 bonus levels)
    scene.getMetaStore().resetForTesting({
      ash: 500,
      unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'],
      selectedTurretId: 'tidereel',
      unlockedCardIds: [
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
    s.renderOverlays();
    expect(s.armoryProgressLabel.text).toBe(
      '武装进度：炮型 6/6 · 规则卡 4/4 · 改装 19/19 · 全武装满级',
    );
    expect(s.armoryProgressLabel.style.color).toBe('#fde68a');
    expect(measure12px(s.armoryProgressLabel.text)).toBeLessThan(480);

    // Opening Turret Showcase hides armoryProgressLabel cleanly (and closing Showcase restores it)
    s.input.emit('pointerdown', makePointer(3, ARMORY_PREVIEW_BTN.x + 20, 155, true, true));
    s.input.emit('pointerup', makePointer(3, ARMORY_PREVIEW_BTN.x + 20, 155, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    s.renderOverlays();
    expect(s.armoryProgressLabel.visible).toBe(false);
    advanceMs(scene, 200, 50); // clear 180ms Showcase preview lock
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(scene.getTurretShowcaseState().open).toBe(false);
    s.renderOverlays();
    expect(s.armoryProgressLabel.visible).toBe(true);

    // Closing Armory hides armoryProgressLabel cleanly
    s.armoryOpen = false;
    s.renderOverlays();
    expect(s.armoryProgressLabel.visible).toBe(false);
    s.events.emit('shutdown');

    // --- Part D: Ashencrown Live Law Badge (y=109..129) Onboarding & Sweep-Callout Clearance ---
    const lawScene = new AshtideScene();
    lawScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    lawScene.create();
    const ls = lawScene as unknown as SceneTestAccess;

    // Clear opening tide banner so Step 1 onboarding banner is visible
    advanceMs(lawScene, 1600, 50);
    expect(ls.bannerTimerMs).toBe(0);
    expect(ls.onboardingStepTagLabel.visible).toBe(true);

    // 1. Standard Boss without Law Badge (ironspine): onboarding banner sits at y=118..148 & sweepCallout >= 166
    ls.sim.tide = 5;
    ls.sim.ashers.push({
      id: 9997,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: 270,
      y: 260,
      vx: 0,
      vy: 0,
      radius: 34,
      hp: 800,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      armor: 4,
      hardness: 2,
      speed: 20,
      contactDamage: 20,
      reward: 10,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
      entranceComplete: true,
      tidebringerId: 'tidebringer-ironspine',
    });
    lawScene.update(2000, 16.67);
    expect(ls.bossBarBoundsApplied).toBe(true);
    expect(ls.bossLawBadgeVisible).toBe(false);
    expect(ls.onboardingStepTagLabel.y).toBe(
      ONBOARDING_BANNER_BOSS_Y + ONBOARDING_BANNER_RECT.h * 0.5,
    ); // 133 (inside 118..148)
    ls.dispatchKillClusters(
      [
        {
          tier: 'sweep',
          count: 4,
          x: 270,
          y: 90,
          spanRadius: 20,
          angle: -Math.PI / 2,
          hasCrit: false,
          isBoss: false,
          particleBudget: 6,
          ringCount: 1,
          ringRadius: 40,
          ringAlpha: 0.6,
          shakePower: 0,
          calloutText: '横扫 ×4',
          chainPointCount: 0,
          chainPointsX: [0],
          chainPointsY: [0],
        },
      ],
      true,
      true,
      false,
    );
    expect(ls.sweepCalloutLabel.visible).toBe(true);
    expect(ls.sweepCalloutLabel.y).toBe(166); // exact 166 floor without Law Badge

    // 2. Ashencrown Boss with Live Law Badge (y=109..129): live-shifts onboarding banner to y=136..166 & nudges active callout from 166 -> >= 184!
    ls.sim.ashers.length = 0;
    ls.sim.tide = 20;
    ls.sim.ashers.push({
      id: 9998,
      kind: 'tidebringer-ashencrown',
      name: '烬冕执潮者',
      archetype: 'warden',
      x: 270,
      y: 260,
      vx: 0,
      vy: 0,
      radius: 36,
      hp: 1800,
      maxHp: 2000,
      shield: 0,
      maxShield: 0,
      armor: 4,
      hardness: 2,
      speed: 18,
      contactDamage: 24,
      reward: 20,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
      entranceComplete: true,
      tidebringerId: 'tidebringer-ashencrown',
    });
    lawScene.update(2050, 16.67);
    expect(ls.bossBarBoundsApplied).toBe(true);
    expect(ls.bossLawBadgeVisible).toBe(true);
    expect(
      ls.hudGfx.fillRects.some(
        (r) =>
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_LAW_BADGE_Y &&
          r.w === ONBOARDING_BANNER_RECT.w &&
          r.h === ONBOARDING_BANNER_RECT.h,
      ),
    ).toBe(true);
    expect(ls.onboardingStepTagLabel.y).toBe(
      ONBOARDING_BANNER_LAW_BADGE_Y + ONBOARDING_BANNER_RECT.h * 0.5,
    ); // 151 (inside 136..166, clearing Live Law Badge 109..129 by 7px!)
    expect(ls.onboardingPromptLabel.y).toBe(
      ONBOARDING_BANNER_LAW_BADGE_Y + ONBOARDING_BANNER_RECT.h * 0.5,
    );
    // Previously placed y=166 callout was live-nudged to >= 184 by renderOnboardingHud!
    expect(ls.sweepCalloutLabel.y).toBeGreaterThanOrEqual(184);

    // 3. Fresh high-road kill cluster while Ashencrown Law Badge + onboarding active also spawns strictly at y >= 184!
    ls.dispatchKillClusters(
      [
        {
          tier: 'sweep',
          count: 5,
          x: 270,
          y: 90,
          spanRadius: 20,
          angle: -Math.PI / 2,
          hasCrit: false,
          isBoss: false,
          particleBudget: 6,
          ringCount: 1,
          ringRadius: 40,
          ringAlpha: 0.6,
          shakePower: 0,
          calloutText: '横扫 ×5',
          chainPointCount: 0,
          chainPointsX: [0],
          chainPointsY: [0],
        },
      ],
      true,
      true,
      false,
    );
    expect(ls.sweepCalloutLabel.visible).toBe(true);
    expect(ls.sweepCalloutLabel.y).toBeGreaterThanOrEqual(184);
    ls.events.emit('shutdown');
  });

  it('17. [R28-A3] Boss + Ashencrown Law Badge onboarding clearance in getCombatOnboardingBannerBottomY / syncDamageNumberTopBound / overheatReticleLabel AND Fresh-Run Aim Centering on startNewRun()', () => {
    // --- Part A: R28-A3 Boss + Live Law Badge combat onboarding clearance ---
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Clear opening 1.5s tide toast banner so Step 1 combat onboarding banner is live
    advanceMs(scene, 1600, 50);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.onboardingFlow.isDisabled()).toBe(false);
    expect(s.onboardingFlow.isCompleted()).toBe(false);

    // 1. Normal combat (no Boss bar): onboarding banner at y=74..104 -> onboardingBottom=104, topBound=110
    s.syncDamageNumberTopBound(false, 0, false);
    expect(s.getCombatOnboardingBannerBottomY(false)).toBe(
      ONBOARDING_BANNER_RECT.y + ONBOARDING_BANNER_RECT.h,
    ); // 104
    expect(s.damageNumberTopBound).toBe(110);
    expect(s.damageNumberPool.bounds?.top).toBe(110);

    // 2. Boss bar visible + active combat onboarding (banner y=118..148):
    //    onboardingBottom=148 -> damageNumberTopBound=154 (NOT 118!), overheatReticleLabel clears 148+12=160!
    s.syncDamageNumberTopBound(true, 0, false);
    expect(s.bossBarBoundsApplied).toBe(true);
    expect(s.bossLawBadgeVisible).toBe(false);
    expect(s.getCombatOnboardingBannerBottomY(true)).toBe(
      ONBOARDING_BANNER_BOSS_Y + ONBOARDING_BANNER_RECT.h,
    ); // 148
    expect(s.damageNumberTopBound).toBe(154);
    expect(s.damageNumberPool.bounds?.top).toBe(154);

    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.aimX = 270;
    s.aimY = 100;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(160);

    // 3. Boss bar + Ashencrown Live Law Badge visible + active combat onboarding (banner y=136..166):
    //    onboardingBottom=166 -> damageNumberTopBound=172 (NOT 140!), overheatReticleLabel clears 166+12=178!
    s.syncDamageNumberTopBound(true, 0, true);
    expect(s.bossBarBoundsApplied).toBe(true);
    expect(s.bossLawBadgeVisible).toBe(true);
    expect(s.getCombatOnboardingBannerBottomY(true)).toBe(
      ONBOARDING_BANNER_LAW_BADGE_Y + ONBOARDING_BANNER_RECT.h,
    ); // 166
    expect(s.damageNumberTopBound).toBe(172);
    expect(s.damageNumberPool.bounds?.top).toBe(172);

    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(178);
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;

    // 4. Deferred via bannerTimerMs > 0 (isolated from bannerPlate by hiding bannerLabel): returns 0 -> exact 118 / 140
    s.bannerTimerMs = 800;
    s.bannerLabel.visible = false;
    expect(s.getCombatOnboardingBannerBottomY(true)).toBe(0);
    s.syncDamageNumberTopBound(true, 0, false);
    expect(s.damageNumberTopBound).toBe(118);
    expect(s.damageNumberPool.bounds?.top).toBe(118);
    s.syncDamageNumberTopBound(true, 0, true);
    expect(s.damageNumberTopBound).toBe(140);
    expect(s.damageNumberPool.bounds?.top).toBe(140);
    s.bannerTimerMs = 0;

    // 5. Deferred via debutBottom > 0 (Ashling Debut banner on non-Boss Tide 6): onboarding returns 0 -> debut floor >= 132
    s.syncDamageNumberTopBound(false, 0, false);
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    expect(s.getCombatOnboardingBannerBottomY(false)).toBe(0);
    s.syncDamageNumberTopBound(false, 0, false);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(132);
    s.ashlingDebutBanner.dismiss();
    // Dismissing debut restores active onboarding clearance cleanly (110)
    s.syncDamageNumberTopBound(false, 0, false);
    expect(s.damageNumberTopBound).toBe(110);

    // 6. Completed onboarding + confirm toast faded -> returns 0 -> exact 118 / 140 Boss floors & TOP_ENGAGE_Y - 8 baseline!
    s.onboardingFlow.recordAimMove(200, 300);
    s.onboardingFlow.recordAimMove(340, 300);
    s.onboardingFlow.recordHit(1);
    s.onboardingFlow.recordRedlineEntered();
    s.onboardingFlow.recordCardPicked();
    s.onboardingFlow.step(5000, 'combat');
    expect(s.onboardingFlow.isCompleted()).toBe(true);
    expect(s.getCombatOnboardingBannerBottomY(false)).toBe(0);
    expect(s.getCombatOnboardingBannerBottomY(true)).toBe(0);

    s.syncDamageNumberTopBound(true, 0, false);
    expect(s.damageNumberTopBound).toBe(118);
    expect(s.damageNumberPool.bounds?.top).toBe(118);
    s.syncDamageNumberTopBound(true, 0, true);
    expect(s.damageNumberTopBound).toBe(140);
    expect(s.damageNumberPool.bounds?.top).toBe(140);
    s.syncDamageNumberTopBound(false, 0, false);
    expect(s.damageNumberTopBound).toBe(TOP_ENGAGE_Y - 8);
    expect(s.damageNumberPool.bounds?.top).toBe(TOP_ENGAGE_Y - 8);

    // --- Part B: Fresh-Run Aim Centering on startNewRun() (10-relaunched off-road reticle regression) ---
    // 1. Direct startNewRun() after off-road aim (20, 780) resets reticle cleanly to center highway (270, 300)
    s.aimX = 20; // off-road outside ROAD_LEFT (50)
    s.aimY = 780;
    expect(s.aimX).toBeLessThan(ROAD_LEFT);
    s.startNewRun(4242);
    expect(s.aimX).toBe(WORLD_WIDTH * 0.5); // 270
    expect(s.aimX).toBeGreaterThan(ROAD_LEFT);
    expect(s.aimX).toBeLessThan(ROAD_RIGHT);
    expect(s.aimY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
    expect(s.aimY).toBeLessThanOrEqual(DEFENSE_LINE_Y);
    expect(s.aimY).toBe(300);

    // 2. End-screen Armory relaunch via pointer tap on 出击 (270, 812) after Run 2 ended with off-road aim (20, 780):
    //    resets aim to (270, 300) AND still blocks pre-release launch-button pointer jitter!
    s.aimX = 20;
    s.aimY = 780;
    s.sim.phase = 'defeat';
    const prevSim = s.sim;
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    // Tap full-width ARMORY_LAUNCH_BTN (x=90..450, y=788..836) via mouse pointerdown (triggers closeArmoryAndLaunch(true))
    s.input.emit('pointerdown', makePointer(0, 350, 812, false, true));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(prevSim);
    expect(s.aimX).toBe(WORLD_WIDTH * 0.5); // 270
    expect(s.aimY).toBe(300);
    // Pre-release launch-button jitter MUST NOT snap aim to (352, 810)!
    s.input.emit('pointermove', makePointer(0, 352, 810, false, true));
    expect(s.aimX).toBe(WORLD_WIDTH * 0.5);
    expect(s.aimY).toBe(300);
    expect(s.pointerDownLeft).toBe(false);
    s.input.emit('pointerup', makePointer(0, 352, 810, false, false));

    // 3. Touch relaunch from end-screen Armory via tap (pointerdown + pointerup) after off-road aim (20, 780)
    s.aimX = 20;
    s.aimY = 780;
    s.sim.phase = 'defeat';
    const prevSimTouch = s.sim;
    s.openArmory(0);
    s.input.emit('pointerdown', makePointer(1, 270, 812, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 812, true, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(prevSimTouch);
    expect(s.aimX).toBe(WORLD_WIDTH * 0.5);
    expect(s.aimY).toBe(300);

    // 4. Mid-run Armory resume ([返回战斗]) preserves live in-run aim instead of wiping it!
    s.sim.phase = 'combat';
    s.sim.tide = 3;
    s.sim.kills = 12;
    s.aimX = 180;
    s.aimY = 420;
    s.openArmory(0);
    s.input.emit('pointerdown', makePointer(1, 100, 812, true, true));
    s.input.emit('pointerup', makePointer(1, 100, 812, true, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.aimX).toBe(180);
    expect(s.aimY).toBe(420);

    s.events.emit('shutdown');
  });

  it('18. [Touch Settlement 1-Tap Quick Restart] Tactile press feedback, live drag-off cancel, pointercancel/wasCanceled, hold-through-cooldown guard, hybrid label switch, and zero Frame-0 misfire after release', () => {
    const srgbLin = (c: number): number => {
      const n = c / 255;
      return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    };
    const relLum = (hex: number): number =>
      0.2126 * srgbLin((hex >> 16) & 0xff) +
      0.7152 * srgbLin((hex >> 8) & 0xff) +
      0.0722 * srgbLin(hex & 0xff);
    const contrastRatio = (a: number, b: number): number => {
      const la = relLum(a);
      const lb = relLum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    const blendHex = (fg: number, alpha: number, bg: number): number => {
      const r = Math.round(((fg >> 16) & 0xff) * alpha + ((bg >> 16) & 0xff) * (1 - alpha));
      const g = Math.round(((fg >> 8) & 0xff) * alpha + ((bg >> 8) & 0xff) * (1 - alpha));
      const b = Math.round((fg & 0xff) * alpha + (bg & 0xff) * (1 - alpha));
      return (r << 16) | (g << 8) | b;
    };

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 0,
      stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 10 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Enter touch mode cleanly
    s.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    // Early Run-1 defeat (+17 Ash -> 17 Ash total < 20 cheapest, affordableCount === 0)
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
    ]);
    expect(s.endCooldownMs).toBe(300);

    // Touch label shows clean '再来一局' with zero '[R]' PC key leakage; Run 1 (0 affordable) promotes Quick Restart to primary solid amber & Armory CTA to calm slate
    s.renderOverlays();
    expect(s.settlementQuickRestartLabel.visible).toBe(true);
    expect(s.settlementQuickRestartLabel.text).toBe('再来一局');
    expect(s.settlementQuickRestartLabel.style.color).toBe('#0b0e14');
    expect(s.settlementCtaLabel.visible).toBe(true);
    expect(s.settlementCtaLabel.style.color).toBe('#f1f5f9');

    // Hold-through-cooldown guard: pressing SETTLEMENT_QUICK_RESTART_BTN during 300ms cooldown MUST NOT highlight on move or restart on release after cooldown expires!
    const simBeforeRestart = s.sim;
    const btnCx = SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5; // 270
    const btnCy = SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h * 0.5; // 636
    s.input.emit('pointerdown', makePointer(2, btnCx, btnCy, true, true));
    expect(s.touchSettlementPressedTargetId).toBeNull();
    advanceMs(scene, 950, 50); // clear 300ms cooldown AND finish 900ms roll while Finger #2 stays held
    expect(s.endCooldownMs).toBe(0);
    s.input.emit('pointermove', makePointer(2, btnCx + 2, btnCy + 2, true, true));
    expect(s.touchSettlementPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(2, btnCx + 2, btnCy + 2, true, false));
    expect(s.sim).toBe(simBeforeRestart);
    expect(s.sim.phase).toBe('defeat');

    // Steady idle Settlement frames do 0 overlayGfx redraws
    const idleClears = s.overlayGfx.clearCalls;
    for (let f = 0; f < 8; f += 1) {
      scene.update(2000 + f * 16.67, 16.67);
    }
    expect(s.overlayGfx.clearCalls).toBe(idleClears);

    // 1. Touch pointerdown on primary amber SETTLEMENT_QUICK_RESTART_BTN -> depressed amber tactile highlight (0 earcut, WCAG >= 3.0:1 / >= 4.5:1), does NOT restart yet!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(3, btnCx, btnCy, true, true));
    expect(s.touchSettlementPressedTargetId).toBe('restart');
    expect(s.sim).toBe(simBeforeRestart);
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(idleClears + 1);
    const pressWash = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === SETTLEMENT_QUICK_RESTART_BTN.h &&
        r.color === 0x0b0e14 &&
        Math.abs(r.alpha - 0.2) < 0.005,
    );
    const pressTrim = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === 2 &&
        r.color === 0xffffff,
    );
    expect(pressWash).toBeDefined();
    expect(pressTrim).toBeDefined();
    const pressedFill = blendHex(pressWash!.color, pressWash!.alpha, 0xf59e0b);
    expect(contrastRatio(pressTrim!.color, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(pressTrim!.color, pressedFill)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(0x0b0e14, pressedFill)).toBeGreaterThanOrEqual(4.5);
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);

    // Steady frames while thumb stays still do 0 extra redraws
    const heldClears = s.overlayGfx.clearCalls;
    s.renderOverlays();
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(heldClears);

    // Stray mouse pointermove with matching pointerId === 3 MUST NOT clear touch press highlight!
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 3));
    expect(s.touchSettlementPressedTargetId).toBe('restart');

    // 2. Live drag-off cancel into 10px gap above button (y=609) clears highlight BEFORE pointerup & stays on Settlement!
    s.input.emit('pointermove', makePointer(3, btnCx, 609, true, true));
    expect(s.touchSettlementPressedTargetId).toBeNull();
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(heldClears + 1);
    s.input.emit('pointerup', makePointer(3, btnCx, 609, true, false));
    expect(s.sim).toBe(simBeforeRestart);
    expect(s.sim.phase).toBe('defeat');
    expect(s.armoryOpen).toBe(false);

    // 3. pointercancel & pointerup(wasCanceled:true) clear tactile highlight cleanly without restarting
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(4, btnCx, btnCy, true, true));
    expect(s.touchSettlementPressedTargetId).toBe('restart');
    s.input.emit('pointercancel', makePointer(4, btnCx, btnCy, true, false));
    expect(s.touchSettlementPressedTargetId).toBeNull();
    expect(s.sim).toBe(simBeforeRestart);

    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(4, btnCx, btnCy, true, true));
    expect(s.touchSettlementPressedTargetId).toBe('restart');
    s.input.emit('pointerup', makePointer(4, btnCx, btnCy, true, false, undefined, true));
    expect(s.touchSettlementPressedTargetId).toBeNull();
    expect(s.sim).toBe(simBeforeRestart);

    // 4. Hybrid mouse exit dynamically switches label '再来一局' -> '[R] 再来一局', and touch switches back!
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 270, 200, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    s.renderOverlays();
    expect(s.settlementQuickRestartLabel.text).toBe('[R] 再来一局');

    // 5. Clean touch tap (pointerdown + pointerup inside threshold) with a 2nd resting finger held on screen:
    //    restarts fresh run immediately with centered aim (270, 300), zero Frame-0 misfire, AND resting finger suppressed!
    nowClockMs += 40;
    s.aimX = 32;
    s.aimY = 790;
    s.input.emit('pointerdown', makePointer(5, 100, 220, true, true)); // resting 2nd finger
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.renderOverlays();
    expect(s.settlementQuickRestartLabel.text).toBe('再来一局');

    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(6, btnCx, btnCy, true, true));
    expect(s.touchSettlementPressedTargetId).toBe('restart');
    s.input.emit('pointerup', makePointer(6, btnCx + 4, btnCy - 3, true, false));

    expect(s.touchSettlementPressedTargetId).toBeNull();
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simBeforeRestart);
    expect(s.sim.phase).toBe('combat');
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.pointerDownLeft).toBe(false);
    expect(s.leftClickBuffered).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.touchTracker.isPointerSuppressed(5)).toBe(true);

    // Resting Finger #5 moving on Frame 0 MUST NOT hijack aim or fire!
    s.input.emit('pointermove', makePointer(5, 140, 320, true, true));
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.pointerDownLeft).toBe(false);
    s.input.emit('pointerup', makePointer(5, 140, 320, true, false));

    // Next genuine highway touch on Run 2 immediately aims normally!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(7, 240, 460, true, true));
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.aimX).toBe(240);
    expect(s.aimY).toBe(460 + TOUCH_AIM_OFFSET_Y);
    s.input.emit('pointerup', makePointer(7, 240, 460, true, false));

    s.events.emit('shutdown');
  });

  it('19. [Audit #1] Armory pill touch protection: Lane-1 aim (95,846) never misfires Armory, active aim blocks 2nd-finger pill brush, swipe/cancel aborts cleanly, downward slop (10,892) commits on pointerup, desktop click stays immediate', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Lane-1 defense-line touch aim at (95, 846) starts aiming at aimY=804 and NEVER opens Armory
    expect(TOUCH_ARMORY_PILL_HIT_RECT).toEqual({ x: 8, y: 851, w: 104, h: 54 });
    s.input.emit('pointerdown', makePointer(1, 95, 846, true, true));
    expect(s.armoryOpen).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.aimX).toBe(95);
    expect(s.aimY).toBe(804); // 846 + TOUCH_AIM_OFFSET_Y (-42)
    expect(s.pointerDownLeft).toBe(true);

    // 2. While Finger #1 is actively aiming, Finger #2 brushing Armory pill (50, 870) MUST NOT open Armory or disrupt Finger #1!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(2, 50, 870, true, true));
    expect(s.armoryOpen).toBe(false);
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    expect(s.touchTracker.isUiPointerCaptured(2)).toBe(true);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.aimX).toBe(95);
    expect(s.aimY).toBe(804);
    expect(s.pointerDownLeft).toBe(true);

    s.input.emit('pointermove', makePointer(2, 52, 871, true, true));
    s.input.emit('pointerup', makePointer(2, 52, 871, true, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.aimX).toBe(95);
    expect(s.aimY).toBe(804);
    expect(s.pointerDownLeft).toBe(true);

    // Release Finger #1 aim
    s.input.emit('pointerup', makePointer(1, 95, 846, true, false));
    expect(s.touchTracker.isAimPointerActive()).toBe(false);

    // 3. Single-finger swipe off Armory pill (50, 870) -> (180, 870) cancels cleanly on pointermove, even if dragged back before pointerup!
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(3, 50, 870, true, true));
    expect(s.armoryOpen).toBe(false);
    expect(s.touchArmoryPillDownPointerId).toBe(3);
    expect(s.pointerDownLeft).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);

    s.input.emit('pointermove', makePointer(3, 180, 870, true, true));
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    // Dragging back onto pill after leaving threshold MUST remain cancelled
    s.input.emit('pointermove', makePointer(3, 50, 870, true, true));
    s.input.emit('pointerup', makePointer(3, 50, 870, true, false));
    expect(s.armoryOpen).toBe(false);

    // 4. pointercancel, wasCanceled:true, pointerupoutside, and window blur all clear pending pill tap without opening Armory
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(4, 50, 870, true, true));
    expect(s.touchArmoryPillDownPointerId).toBe(4);
    s.input.emit('pointercancel', makePointer(4, 50, 870, true, false));
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    expect(s.armoryOpen).toBe(false);

    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(4, 50, 870, true, true));
    s.input.emit('pointerup', makePointer(4, 50, 870, true, false, undefined, true));
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    expect(s.armoryOpen).toBe(false);

    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(4, 50, 870, true, true));
    s.input.emit('pointerupoutside', makePointer(4, 50, 870, true, false));
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    expect(s.armoryOpen).toBe(false);

    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(4, 50, 870, true, true));
    expect(s.touchArmoryPillDownPointerId).toBe(4);
    emitWindowEvent('blur');
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(4, 50, 870, true, false));
    expect(s.armoryOpen).toBe(false);

    // window touchcancel (exact identifier) and window pointercancel (exact pointerId) clear pending Armory pill tap cleanly
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(4, 50, 870, true, true, undefined, false, 77));
    expect(s.touchArmoryPillDownPointerId).toBe(4);
    emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 77 }] });
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(4, 50, 870, true, false, undefined, false, 77));
    expect(s.armoryOpen).toBe(false);

    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(4, 50, 870, true, true));
    expect(s.touchArmoryPillDownPointerId).toBe(4);
    emitWindowEvent('pointercancel', { pointerId: 4 });
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(4, 50, 870, true, false));
    expect(s.armoryOpen).toBe(false);

    // 5. Palm resting on Armory pill (50, 870) while Finger #2 begins highway aim (270, 460) cancels pending pill tap!
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(5, 50, 870, true, true));
    expect(s.touchArmoryPillDownPointerId).toBe(5);
    s.input.emit('pointerdown', makePointer(6, 270, 460, true, true));
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(5, 50, 870, true, false));
    expect(s.armoryOpen).toBe(false);
    s.input.emit('pointerup', makePointer(6, 270, 460, true, false));

    // 6. Clean single-finger touch tap on downward slop (10, 892) stays closed on pointerdown;
    //    colliding hybrid mouse pointermove (event.pointerId===7, isDown:false) MUST NOT corrupt held pill state or exit touchMode!
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(7, 10, 892, true, true, 7));
    expect(s.armoryOpen).toBe(false);
    expect(s.touchArmoryPillDownPointerId).toBe(7);
    expect(s.touchTracker.isUiPointerCaptured(7)).toBe(true);
    expect(s.pillPointerCaptured).toBe(true);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 7));
    expect(s.touchArmoryPillDownPointerId).toBe(7);
    expect(s.touchTracker.isUiPointerCaptured(7)).toBe(true);
    expect(s.pillPointerCaptured).toBe(true);
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.input.emit('pointerup', makePointer(7, 12, 894, true, false, 7));
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBeGreaterThan(0);
    expect(s.touchArmoryPillDownPointerId).toBeNull();

    // 6b. Lost pointerup (touch pointermove with isDown:false at pill) & recycled pointerId on off-canvas / Cool Pad
    //     MUST clear stale touchArmoryPillDownPointerId so Armory never opens unexpectedly!
    advanceMs(scene, 200, 50);
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    nowClockMs += 30;
    s.input.emit('pointerdown', makePointer(8, 50, 870, true, true, 8));
    expect(s.touchArmoryPillDownPointerId).toBe(8);
    s.input.emit('pointermove', makePointer(8, 50, 870, true, false, 8)); // dropped pointerup -> isDown=false
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(8, 50, 870, true, false, 8));
    expect(s.armoryOpen).toBe(false);

    // Recycled pointerId without intervening move -> off-canvas pointerdown clears stale pill state
    s.input.emit('pointerdown', makePointer(9, 50, 870, true, true, 9));
    expect(s.touchArmoryPillDownPointerId).toBe(9);
    s.input.emit('pointerdown', makePointer(9, -20, 400, true, true, 9)); // off-canvas letterbox reuse
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(9, 50, 870, true, false, 9));
    expect(s.armoryOpen).toBe(false);

    // Recycled pointerId on Cool Pad also clears stale pill state
    s.input.emit('pointerdown', makePointer(10, 50, 870, true, true, 10));
    expect(s.touchArmoryPillDownPointerId).toBe(10);
    s.input.emit(
      'pointerdown',
      makePointer(10, TOUCH_COOL_PAD_RECT.x + 20, TOUCH_COOL_PAD_RECT.y + 20, true, true, 10),
    );
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(10, 50, 870, true, false, 10));
    expect(s.armoryOpen).toBe(false);

    // 7. Exit touch mode via mouse quiet window and verify desktop mouse click on ARMORY_PILL still opens immediately on pointerdown!
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointerdown', makePointer(0, 60, 866, false, true));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    expect(s.armoryOpen).toBe(true);
    s.input.emit('pointerup', makePointer(0, 60, 866, false, false));

    s.events.emit('shutdown');
  });

  it('20. [Audit #2] Multi-finger press hijack guard in Upgrade, Armory, and Settlement touch modals preserves Finger #1 held target undisturbed', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Enter touch mode
    s.input.emit('pointerdown', makePointer(1, 270, 460, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 460, true, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);

    // --- A. Upgrade modal multi-finger hijack guard ---
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '改写甲', category: '炮体改造', summary: '测试效果一', kind: 'rule_card' },
      { id: 'c2', name: '改写乙', category: '弹道附加', summary: '测试效果二', kind: 'rule_card' },
      { id: 'c3', name: '改写丙', category: '生存', summary: '测试效果三', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    advanceMs(scene, 260, 50); // clear 240ms input lock

    // Finger #1 holds Card 0 (y=216..380)
    s.input.emit('pointerdown', makePointer(1, 270, 260, true, true));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(0);

    // Finger #2 taps Card 2 (y=580..744) & lifts -> MUST NOT hijack or pick Card 2, and Finger #1 press stays intact!
    s.input.emit('pointerdown', makePointer(2, 270, 620, true, true));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(0);
    s.input.emit('pointerup', makePointer(2, 270, 620, true, false));
    expect(s.pendingCardIndex).toBeNull();
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(0);

    // Finger #3 touches blank space (20, 200) & lifts -> MUST NOT erase Finger #1 press!
    s.input.emit('pointerdown', makePointer(3, 20, 200, true, true));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(0);
    s.input.emit('pointerup', makePointer(3, 20, 200, true, false));
    expect(s.pendingCardIndex).toBeNull();
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(0);

    // Finger #4 touches Card 1 & cancels -> Finger #1 still undisturbed
    s.input.emit('pointerdown', makePointer(4, 270, 440, true, true));
    s.input.emit('pointercancel', makePointer(4, 270, 440, true, false));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.touchUpgradePressedCardIdx).toBe(0);

    // Releasing Finger #1 commits Card 0 cleanly!
    s.input.emit('pointerup', makePointer(1, 272, 264, true, false));
    expect(s.pendingCardIndex).toBe(0);
    expect(s.touchUpgradeDownPointerId).toBeNull();
    expect(s.touchUpgradePressedCardIdx).toBe(-1);

    // Polish: Finger #1 cancelled while Finger #2 held -> Finger #2 lifts inert, then Finger #3 taps cleanly!
    s.pendingCardIndex = null;
    s.input.emit('pointerdown', makePointer(11, 270, 260, true, true));
    s.input.emit('pointerdown', makePointer(12, 270, 620, true, true));
    s.input.emit('pointercancel', makePointer(11, 270, 260, true, false));
    expect(s.touchUpgradeDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(12, 270, 620, true, false));
    expect(s.pendingCardIndex).toBeNull();
    s.input.emit('pointerdown', makePointer(13, 270, 440, true, true));
    s.input.emit('pointerup', makePointer(13, 270, 440, true, false));
    expect(s.pendingCardIndex).toBe(1);

    // --- B. Armory modal multi-finger hijack guard ---
    s.pendingCardIndex = null;
    s.sim.phase = 'combat';
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    const simBeforeArmory = s.sim;

    // Finger #1 holds owned Slot [1] ('turret:0', x=30..264, y=190..258)
    s.input.emit('pointerdown', makePointer(1, 150, 215, true, true));
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryPressedTargetId).toBe('turret:0');

    // Finger #2 taps unowned Slot [2] ('turret:1', ridgebreaker cost 80, x=276..510, y=190..258) & lifts -> MUST NOT buy or hijack!
    s.input.emit('pointerdown', makePointer(2, 390, 215, true, true));
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryPressedTargetId).toBe('turret:0');
    s.input.emit('pointerup', makePointer(2, 390, 215, true, false));
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryPressedTargetId).toBe('turret:0');

    // Finger #3 taps Launch button (350, 812) & lifts -> MUST NOT launch or hijack!
    s.input.emit('pointerdown', makePointer(3, 350, 812, true, true));
    s.input.emit('pointerup', makePointer(3, 350, 812, true, false));
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeArmory);
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryPressedTargetId).toBe('turret:0');

    // Finger #4 taps blank space (320, 155) & lifts -> MUST NOT clear Finger #1 press!
    s.input.emit('pointerdown', makePointer(4, 320, 155, true, true));
    s.input.emit('pointerup', makePointer(4, 320, 155, true, false));
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryPressedTargetId).toBe('turret:0');

    // Releasing Finger #1 cleanly completes Slot [1] tap without spending Ash!
    s.input.emit('pointerup', makePointer(1, 152, 218, true, false));
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(scene.getMetaStore().getState().ash).toBe(100);
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ashrain');

    // --- C. Settlement modal multi-finger hijack guard ---
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 3, kills: 15, score: 300 },
    ]);
    advanceMs(scene, 950, 50); // clear 300ms cooldown & finish roll
    const simBeforeSettlement = s.sim;

    const restartCx = SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5;
    const restartCy = SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h * 0.5;
    const ctaCx = SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5;
    const ctaCy = SETTLEMENT_CTA_BTN.y + SETTLEMENT_CTA_BTN.h * 0.5;

    // Finger #1 holds SETTLEMENT_QUICK_RESTART_BTN
    s.input.emit('pointerdown', makePointer(1, restartCx, restartCy, true, true));
    expect(s.touchSettlementDownPointerId).toBe(1);
    expect(s.touchSettlementPressedTargetId).toBe('restart');

    // Finger #2 brushes blank space & lifts -> MUST NOT cancel Finger #1 held restart!
    s.input.emit('pointerdown', makePointer(2, 100, 220, true, true));
    s.input.emit('pointerup', makePointer(2, 100, 220, true, false));
    expect(s.touchSettlementDownPointerId).toBe(1);
    expect(s.touchSettlementPressedTargetId).toBe('restart');

    // Finger #3 brushes SETTLEMENT_CTA_BTN & lifts -> MUST NOT hijack into Armory while Finger #1 holds restart!
    s.input.emit('pointerdown', makePointer(3, ctaCx, ctaCy, true, true));
    s.input.emit('pointerup', makePointer(3, ctaCx, ctaCy, true, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).toBe(simBeforeSettlement);
    expect(s.touchSettlementDownPointerId).toBe(1);
    expect(s.touchSettlementPressedTargetId).toBe('restart');

    // Releasing Finger #1 commits quick restart cleanly!
    s.input.emit('pointerup', makePointer(1, restartCx + 3, restartCy - 2, true, false));
    expect(s.touchSettlementDownPointerId).toBeNull();
    expect(s.touchSettlementPressedTargetId).toBeNull();
    expect(s.sim).not.toBe(simBeforeSettlement);
    expect(s.sim.phase).toBe('combat');

    s.events.emit('shutdown');
  });

  it('21. [Audit #4] Full 20-card UPGRADE_CARDS overflow regression across 3-card (164px) and 4-card (144px) upgrade layouts including survival-reactive-counterbarrage', () => {
    expect(UPGRADE_CARDS.length).toBe(20);

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    const categoryLabel = (category: string): string => {
      switch (category) {
        case 'chassis':
          return '炮体改造';
        case 'ballistics':
          return '弹道附加';
        case 'survival':
          return '生存';
        case 'tide':
          return '潮汐规则';
        default:
          return '规则改写';
      }
    };

    const measureWrappedHeight = (
      summaryText: StubTextView,
      summary: string,
    ): { readonly lines: number; readonly heightPx: number; readonly fs: number; readonly ls: number } => {
      const fs = summaryText.fontSizePx;
      const ls = summaryText.lineSpacing;
      const wrapCallback = summaryText.style.wordWrap?.callback;
      expect(typeof wrapCallback).toBe('function');
      const mockTextObj = {
        context: {
          measureText: (str: string) => {
            let width = 0;
            for (let i = 0; i < str.length; i += 1) {
              width += str.charCodeAt(i) > 0xff ? fs : fs * 0.56;
            }
            return { width };
          },
        },
      };
      const wrapped = wrapCallback!(summary, mockTextObj);
      const lines = wrapped.split('\n').length;
      // Conservative 1.35x CJK glyph line height + inter-line spacing
      const heightPx = lines * (fs * 1.35) + Math.max(0, lines - 1) * ls;
      return { lines, heightPx, fs, ls };
    };

    const layouts: ReadonlyArray<{
      readonly displayCount: 3 | 4;
      readonly cardH: number;
      readonly summaryOffsetY: number;
      readonly safeBottomInset: number;
      readonly minFs: number;
    }> = [
      { displayCount: 3, cardH: 164, summaryOffsetY: 82, safeBottomInset: 12, minFs: 8 },
      { displayCount: 4, cardH: 144, summaryOffsetY: 68, safeBottomInset: 10, minFs: 7.5 },
    ];

    let checkedReactive3Card = false;
    let checkedReactive4Card = false;

    for (const cfg of layouts) {
      const maxSummaryHeightPx = cfg.cardH - cfg.summaryOffsetY - cfg.safeBottomInset;
      for (let start = 0; start < UPGRADE_CARDS.length; start += cfg.displayCount) {
        const batch = [];
        for (let slotIdx = 0; slotIdx < cfg.displayCount; slotIdx += 1) {
          const card = UPGRADE_CARDS[(start + slotIdx) % UPGRADE_CARDS.length]!;
          batch.push({
            id: card.id,
            name: card.name,
            category: categoryLabel(card.category),
            summary: card.ruleHook.ruleChangeSummary,
            kind: 'rule_card' as const,
          });
        }

        s.sim.phase = 'upgrade';
        s.sim.activeDraftKind = 'rule_card';
        s.sim.upgradeChoices = batch;
        s.enterUpgradePhase();
        s.renderOverlays();

        for (let slotIdx = 0; slotIdx < cfg.displayCount; slotIdx += 1) {
          const choice = batch[slotIdx]!;
          const summaryText = s.upgradeCardSlots[slotIdx]!.summaryText;
          const renderedSummary = summaryText.text || choice.summary;
          const m = measureWrappedHeight(summaryText, renderedSummary);

          expect(m.fs).toBeGreaterThanOrEqual(cfg.minFs);
          expect(
            m.heightPx,
            `${cfg.displayCount}-card overflow on ${choice.id}: fs=${m.fs}, ls=${m.ls}, lines=${m.lines}, height=${m.heightPx.toFixed(1)} > limit=${maxSummaryHeightPx}`,
          ).toBeLessThanOrEqual(maxSummaryHeightPx);

          if (choice.id === 'survival-reactive-counterbarrage') {
            expect(m.fs).toBeGreaterThanOrEqual(cfg.displayCount === 3 ? 12 : 11);
            expect(m.fs).toBeLessThanOrEqual(14);
            expect(m.lines).toBeLessThanOrEqual(2);
            if (cfg.displayCount === 3) {
              checkedReactive3Card = true;
            } else {
              checkedReactive4Card = true;
            }
          }
        }
      }
    }

    expect(checkedReactive3Card).toBe(true);
    expect(checkedReactive4Card).toBe(true);
    s.events.emit('shutdown');
  });

  it('22. [Audit #6] Wiring bannerDeferred to onboardingFlow.step() preserves full 1200ms ✓ 上手完成 toast across 1500ms card banner and freezes during Ashling debut banner', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Clear opening 1500ms tide banner first
    advanceMs(scene, 1600, 50);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.onboardingFlow.getStep()).toBe('pick_card');

    // Enter Upgrade phase and pick the first upgrade card -> sets bannerTimerMs=1500 ('已装配 · 三棱折裂') AND triggers '✓ 上手完成' (1200ms)
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '三棱折裂', category: '弹道附加', summary: '测试效果', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    s.sim.phase = 'combat';
    s.consumeSimEvents([
      { type: 'upgrade_picked', tick: 30, cardId: 'c1', cardName: '三棱折裂', tide: 2 },
    ]);
    expect(s.bannerTimerMs).toBe(1500);
    expect(s.onboardingFlow.isCompleted()).toBe(true);

    const sampleConfirmView = () =>
      s.onboardingFlow.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 500,
        flashEnabled: true,
        flashIntensity: 1,
      });

    // Advance 1400ms while central card banner (1500ms) is still active -> '✓ 上手完成' stays frozen (confirmAlpha === 1) & hidden behind banner!
    advanceMs(scene, 1400, 50);
    expect(s.bannerTimerMs).toBeGreaterThan(0);
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    const midBannerView = sampleConfirmView();
    expect(midBannerView.active).toBe(true);
    expect(midBannerView.confirmText).toBe('✓ 上手完成');
    expect(midBannerView.confirmAlpha).toBe(1);

    // Advance remaining 100ms so bannerTimerMs reaches 0 -> '✓ 上手完成' immediately becomes visible at full alpha!
    advanceMs(scene, 100, 50);
    expect(s.bannerTimerMs).toBe(0);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('✓ 上手完成');
    expect(s.onboardingConfirmLabel.alpha).toBe(1);

    // Plays cleanly for full 1200ms (ONBOARDING_CONFIRM_DONE_MS): steady at 750ms, fading at 1000ms, hidden after 1200ms!
    expect(ONBOARDING_CONFIRM_DONE_MS).toBe(1200);
    advanceMs(scene, 750, 50);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('✓ 上手完成');
    expect(s.onboardingConfirmLabel.alpha).toBe(1);

    advanceMs(scene, 250, 50); // 200ms remaining in 420ms fade tail
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.alpha).toBeGreaterThan(0);
    expect(s.onboardingConfirmLabel.alpha).toBeLessThan(1);

    advanceMs(scene, 250, 50); // past full 1200ms duration
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    const doneView = sampleConfirmView();
    expect(doneView.active).toBe(false);
    expect(doneView.confirmAlpha).toBe(0);

    s.events.emit('shutdown');

    // Also verify Ashling Debut banner defers & freezes confirm toast until debut banner dismisses
    const debutScene = new AshtideScene();
    debutScene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    debutScene.create();
    const ds = debutScene as unknown as SceneTestAccess;
    advanceMs(debutScene, 1600, 50); // clear opening banner
    expect(ds.bannerTimerMs).toBe(0);

    // Trigger Step 1 confirm toast ('✓ 瞄准就绪', 1100ms) while Tide 6 Ashling Debut banner is active
    ds.onboardingFlow.recordAimMove(200, 400);
    ds.onboardingFlow.recordAimMove(320, 400);
    ds.onboardingFlow.recordHit(1);
    expect(ds.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);

    // Step 1200ms (> 1100ms Step 1 confirm toast!) while debut banner is active -> toast MUST stay preserved at alpha 1!
    advanceMs(debutScene, 1200, 50);
    const debutFrozenView = ds.onboardingFlow.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(debutFrozenView.confirmText).toBe('✓ 瞄准就绪');
    expect(debutFrozenView.confirmAlpha).toBe(1);
    expect(ds.onboardingConfirmLabel.visible).toBe(false);

    // Dismiss debut banner -> '✓ 瞄准就绪' immediately renders visibly & fades after 1100ms
    ds.ashlingDebutBanner.dismiss();
    debutScene.update(4000, 50);
    expect(ds.onboardingConfirmLabel.visible).toBe(true);
    expect(ds.onboardingConfirmLabel.text).toBe('✓ 瞄准就绪');
    advanceMs(debutScene, 1150, 50);
    expect(ds.onboardingConfirmLabel.visible).toBe(false);

    ds.events.emit('shutdown');
  });

  it('23. [Audit #3] window storage event live-syncs open Armory & Settlement UI, ignores unrelated keys, handles missing event safely, and detaches on shutdown', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: StorageLike;
    };
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 20,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Open Armory showing 20 Ash & only ashrain unlocked
    s.openArmory(0);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('20');
    expect(s.armoryTurretSlots[1]!.subText.text).toContain('80');
    const revBefore = s.metaStoreRevision;

    // 2. Unrelated storage key MUST be ignored with 0 syncFromStorage() calls
    const syncSpy = vi.spyOn(scene.getMetaStore(), 'syncFromStorage');
    emitWindowEvent('storage', { key: 'other.app.key' });
    expect(syncSpy).not.toHaveBeenCalled();

    // 3. External Tab B unlocks & equips ridgebreaker with 150 Ash left -> storage event live-refreshes open Armory!
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ash: 150,
        totalAshEarned: 230,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(s.metaStoreRevision).toBeGreaterThan(revBefore);
    s.renderOverlays();
    expect(s.armoryHeaderAsh.text).toContain('150');
    expect(s.armoryTurretSlots[1]!.subText.text).toContain('已装配');

    // 4. Open Settlement (0 affordable initially: 5 + 12 = 17 Ash < 20 cheapest), then external Tab B writes 180 Ash via storage event ->
    //    live-updates Settlement milestone teaser to affordable state with zero stale cache!
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false }); // close Armory
    scene.getMetaStore().resetForTesting({
      ash: 5,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', outcome: 'defeat', finalTide: 3, kills: 10 },
    ]);
    s.renderOverlays();
    expect(s.settlementMilestoneLabel.text).toContain('还差');

    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ash: 180,
        totalAshEarned: 180,
        unlockedTurretIds: ['ashrain'],
        selectedTurretId: 'ashrain',
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_BACKUP_KEY });
    s.renderOverlays();
    expect(s.settlementMilestoneLabel.text).toContain('可解锁');

    // 5. key: null (Storage.clear broadcast) & undefined event MUST NOT throw
    expect(() => emitWindowEvent('storage', { key: null })).not.toThrow();
    expect(() => emitWindowEvent('storage')).not.toThrow();

    // 6. Post-shutdown storage events MUST NOT invoke syncFromStorage()
    syncSpy.mockClear();
    s.events.emit('shutdown');
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    expect(syncSpy).not.toHaveBeenCalled();
    syncSpy.mockRestore();
  });

  it('24. [Audit Defect #1 + #2] Touch SETTLEMENT_CTA_BTN confirms on pointerup with slate & amber tactile press feedback (WCAG >= 3.0:1 / >= 4.5:1, 0 earcut), live drag-off cancel (gap & Quick Restart), cancel/cooldown/multi-finger guards, and clean pointerup Armory open', () => {
    const blendHex = (fg: number, alpha: number, bg: number): number => {
      const fr = (fg >> 16) & 0xff;
      const fgG = (fg >> 8) & 0xff;
      const fb = fg & 0xff;
      const br = (bg >> 16) & 0xff;
      const bgG = (bg >> 8) & 0xff;
      const bb = bg & 0xff;
      const r = Math.round(fr * alpha + br * (1 - alpha));
      const g = Math.round(fgG * alpha + bgG * (1 - alpha));
      const b = Math.round(fb * alpha + bb * (1 - alpha));
      return (r << 16) | (g << 8) | b;
    };
    const relLum = (hex: number): number => {
      const ch = [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff].map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
    };
    const contrastRatio = (a: number, b: number): number => {
      const la = relLum(a);
      const lb = relLum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    const ctaCx = SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5; // 270
    const ctaCy = SETTLEMENT_CTA_BTN.y + SETTLEMENT_CTA_BTN.h * 0.5; // 580
    const restartCx = SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5; // 270
    const restartCy = SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h * 0.5; // 636

    // --- Part A: hasAffordableUnlock === false (Early Run 1: 0 + 17 = 17 Ash < 24 cheapest -> slate SETTLEMENT_CTA_BTN) ---
    const sceneSlate = new AshtideScene();
    sceneSlate.getMetaStore().resetForTesting({
      ash: 0,
      stats: { runsCompleted: 1, victories: 0, bestTide: 1, totalKills: 10 },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    sceneSlate.create();
    const s1 = sceneSlate as unknown as SceneTestAccess;

    // Activate touch mode
    s1.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s1.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    expect(s1.touchTracker.isTouchModeActive()).toBe(true);

    s1.sim.phase = 'defeat';
    s1.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 25, score: 500 },
    ]);
    expect(s1.endCooldownMs).toBe(300);

    // Hold-through-cooldown guard on SETTLEMENT_CTA_BTN: pressing during 300ms cooldown must NOT highlight on move or open Armory on release!
    s1.input.emit('pointerdown', makePointer(2, ctaCx, ctaCy, true, true));
    expect(s1.touchSettlementPressedTargetId).toBeNull();
    expect(s1.armoryOpen).toBe(false);
    advanceMs(sceneSlate, 400, 50); // past 300ms cooldown while mid-roll (400ms < 900ms)
    expect(s1.endCooldownMs).toBe(0);
    s1.input.emit('pointermove', makePointer(2, ctaCx + 2, ctaCy + 2, true, true));
    expect(s1.touchSettlementPressedTargetId).toBeNull();
    s1.input.emit('pointerup', makePointer(2, ctaCx + 2, ctaCy + 2, true, false));
    expect(s1.armoryOpen).toBe(false);

    // Mid-roll touch outside BOTH buttons snaps settlementRollMs to 900ms without opening Armory
    nowClockMs += 40;
    expect(s1.settlementRollMs).toBeLessThan(900);
    s1.input.emit('pointerdown', makePointer(3, 270, 220, true, true));
    s1.input.emit('pointerup', makePointer(3, 270, 220, true, false));
    expect(s1.settlementRollMs).toBe(900);
    expect(s1.armoryOpen).toBe(false);

    s1.renderOverlays();
    expect(sceneSlate.getRunSettlementViewState()!.hasAffordableUnlock).toBe(false);
    expect(s1.overlayHint.text).toBe('轻点上方「前往军械库」或「再来一局」');
    const idleSlateClears = s1.overlayGfx.clearCalls;

    // 1. Touch pointerdown on calm-slate SETTLEMENT_CTA_BTN -> cyan wash 0x38bdf8 @ 0.14 + 2px 0x7dd3fc trim, does NOT open Armory yet!
    nowClockMs += 40;
    s1.input.emit('pointerdown', makePointer(4, ctaCx, ctaCy, true, true));
    expect(s1.touchSettlementDownPointerId).toBe(4);
    expect(s1.touchSettlementPressedTargetId).toBe('cta');
    expect(s1.armoryOpen).toBe(false);
    expect(s1.pillPointerCaptured).toBe(true);
    s1.renderOverlays();
    expect(s1.overlayGfx.clearCalls).toBe(idleSlateClears + 1);
    const slatePressWash = s1.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === SETTLEMENT_CTA_BTN.h &&
        r.color === 0x38bdf8 &&
        Math.abs(r.alpha - 0.14) < 0.005,
    );
    const slatePressTrim = s1.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === 2 &&
        r.color === 0x7dd3fc,
    );
    expect(slatePressWash).toBeDefined();
    expect(slatePressTrim).toBeDefined();
    const slatePressedFill = blendHex(slatePressWash!.color, slatePressWash!.alpha, 0x1a202c);
    expect(contrastRatio(slatePressTrim!.color, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(slatePressTrim!.color, slatePressedFill)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(0xf1f5f9, slatePressedFill)).toBeGreaterThanOrEqual(4.5);
    expect(s1.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s1.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s1.overlayGfx.fillPathCalls).toBe(0);
    expect(s1.overlayGfx.strokePathCalls).toBe(0);

    // Steady held frames do 0 extra redraws, and stray mouse move with matching id=4 does NOT clear highlight
    const heldSlateClears = s1.overlayGfx.clearCalls;
    s1.renderOverlays();
    s1.renderOverlays();
    expect(s1.overlayGfx.clearCalls).toBe(heldSlateClears);
    s1.input.emit('pointermove', makePointer(0, 10, 10, false, false, 4));
    expect(s1.touchSettlementPressedTargetId).toBe('cta');

    // Multi-finger guard: while Finger #4 holds 'cta', Finger #5 taps 'restart' & Finger #6 taps blank space -> neither hijacks or clears 'cta'!
    const simBeforeMulti = s1.sim;
    s1.input.emit('pointerdown', makePointer(5, restartCx, restartCy, true, true));
    s1.input.emit('pointerup', makePointer(5, restartCx, restartCy, true, false));
    expect(s1.sim).toBe(simBeforeMulti);
    expect(s1.armoryOpen).toBe(false);
    expect(s1.touchSettlementDownPointerId).toBe(4);
    expect(s1.touchSettlementPressedTargetId).toBe('cta');
    s1.input.emit('pointerdown', makePointer(6, 120, 220, true, true));
    s1.input.emit('pointerup', makePointer(6, 120, 220, true, false));
    expect(s1.touchSettlementDownPointerId).toBe(4);
    expect(s1.touchSettlementPressedTargetId).toBe('cta');

    // Live drag-off cancel into 10px gap below CTA (y=609) clears highlight BEFORE pointerup & stays on Settlement!
    s1.input.emit('pointermove', makePointer(4, ctaCx, 609, true, true));
    expect(s1.touchSettlementPressedTargetId).toBeNull();
    s1.renderOverlays();
    expect(s1.overlayGfx.clearCalls).toBe(heldSlateClears + 1);
    s1.input.emit('pointerup', makePointer(4, ctaCx, 609, true, false));
    expect(s1.armoryOpen).toBe(false);
    expect(s1.sim).toBe(simBeforeMulti);

    // Live drag-off from CTA onto Quick Restart (y=636) cancels cleanly without opening Armory OR restarting!
    nowClockMs += 40;
    s1.input.emit('pointerdown', makePointer(7, ctaCx, ctaCy, true, true));
    expect(s1.touchSettlementPressedTargetId).toBe('cta');
    s1.input.emit('pointermove', makePointer(7, restartCx, restartCy, true, true));
    expect(s1.touchSettlementPressedTargetId).toBeNull();
    s1.input.emit('pointerup', makePointer(7, restartCx, restartCy, true, false));
    expect(s1.armoryOpen).toBe(false);
    expect(s1.sim).toBe(simBeforeMulti);

    // pointercancel & pointerup(wasCanceled:true) clear tactile highlight cleanly without opening Armory
    nowClockMs += 40;
    s1.input.emit('pointerdown', makePointer(8, ctaCx, ctaCy, true, true));
    expect(s1.touchSettlementPressedTargetId).toBe('cta');
    s1.input.emit('pointercancel', makePointer(8, ctaCx, ctaCy, true, false));
    expect(s1.touchSettlementDownPointerId).toBeNull();
    expect(s1.touchSettlementPressedTargetId).toBeNull();
    expect(s1.armoryOpen).toBe(false);

    nowClockMs += 40;
    s1.input.emit('pointerdown', makePointer(8, ctaCx, ctaCy, true, true));
    expect(s1.touchSettlementPressedTargetId).toBe('cta');
    s1.input.emit('pointerup', makePointer(8, ctaCx, ctaCy, true, false, undefined, true));
    expect(s1.touchSettlementDownPointerId).toBeNull();
    expect(s1.touchSettlementPressedTargetId).toBeNull();
    expect(s1.armoryOpen).toBe(false);

    s1.events.emit('shutdown');

    // --- Part B: hasAffordableUnlock === true (100+ Ash -> primary amber SETTLEMENT_CTA_BTN & calm slate SETTLEMENT_QUICK_RESTART_BTN) ---
    const sceneAmber = new AshtideScene();
    sceneAmber.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    sceneAmber.create();
    const s2 = sceneAmber as unknown as SceneTestAccess;

    s2.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s2.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    s2.sim.phase = 'defeat';
    s2.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 5, kills: 50, score: 1100 },
    ]);
    advanceMs(sceneAmber, 950, 50);
    expect(sceneAmber.getRunSettlementViewState()!.hasAffordableUnlock).toBe(true);
    expect(s2.settlementCtaLabel.style.color).toBe('#0b0e14');
    expect(s2.settlementQuickRestartLabel.style.color).toBe('#e2e8f0');

    // Verify calm-slate SETTLEMENT_QUICK_RESTART_BTN press state when hasAffordableUnlock === true
    nowClockMs += 40;
    s2.input.emit('pointerdown', makePointer(2, restartCx, restartCy, true, true));
    expect(s2.touchSettlementPressedTargetId).toBe('restart');
    s2.renderOverlays();
    const restartSlateWash = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === SETTLEMENT_QUICK_RESTART_BTN.h &&
        r.color === 0x38bdf8 &&
        Math.abs(r.alpha - 0.14) < 0.005,
    );
    const restartSlateTrim = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_QUICK_RESTART_BTN.x &&
        r.y === SETTLEMENT_QUICK_RESTART_BTN.y &&
        r.w === SETTLEMENT_QUICK_RESTART_BTN.w &&
        r.h === 2 &&
        r.color === 0x7dd3fc,
    );
    expect(restartSlateWash).toBeDefined();
    expect(restartSlateTrim).toBeDefined();
    const restartSlatePressedFill = blendHex(
      restartSlateWash!.color,
      restartSlateWash!.alpha,
      0x1a202c,
    );
    expect(contrastRatio(restartSlateTrim!.color, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(restartSlateTrim!.color, restartSlatePressedFill)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(0xe2e8f0, restartSlatePressedFill)).toBeGreaterThanOrEqual(4.5);
    s2.input.emit('pointercancel', makePointer(2, restartCx, restartCy, true, false));
    expect(s2.touchSettlementPressedTargetId).toBeNull();

    // Verify primary amber SETTLEMENT_CTA_BTN press highlight (0x0b0e14 @ 0.2 + 2px 0xffffff trim) & clean pointerup open with resting 2nd finger suppressed
    nowClockMs += 40;
    s2.input.emit('pointerdown', makePointer(9, 100, 220, true, true)); // resting finger on blank space
    s2.input.emit('pointerdown', makePointer(10, ctaCx, ctaCy, true, true));
    expect(s2.touchSettlementPressedTargetId).toBe('cta');
    expect(s2.armoryOpen).toBe(false);
    s2.renderOverlays();
    const amberPressWash = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === SETTLEMENT_CTA_BTN.h &&
        r.color === 0x0b0e14 &&
        Math.abs(r.alpha - 0.2) < 0.005,
    );
    const amberPressTrim = s2.overlayGfx.fillRects.find(
      (r) =>
        r.x === SETTLEMENT_CTA_BTN.x &&
        r.y === SETTLEMENT_CTA_BTN.y &&
        r.w === SETTLEMENT_CTA_BTN.w &&
        r.h === 2 &&
        r.color === 0xffffff,
    );
    expect(amberPressWash).toBeDefined();
    expect(amberPressTrim).toBeDefined();
    const amberPressedFill = blendHex(amberPressWash!.color, amberPressWash!.alpha, 0xf59e0b);
    expect(contrastRatio(amberPressTrim!.color, 0x161922)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(amberPressTrim!.color, amberPressedFill)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(0x0b0e14, amberPressedFill)).toBeGreaterThanOrEqual(4.5);

    // Clean pointerup inside SETTLEMENT_CTA_BTN opens Armory with 240ms lock & suppresses resting Finger #9!
    s2.input.emit('pointerup', makePointer(10, ctaCx + 4, ctaCy - 3, true, false));
    expect(s2.touchSettlementDownPointerId).toBeNull();
    expect(s2.touchSettlementPressedTargetId).toBeNull();
    expect(s2.armoryOpen).toBe(true);
    expect(s2.armoryInputLockMs).toBe(240);
    expect(s2.touchTracker.isPointerSuppressed(9)).toBe(true);
    s2.input.emit('pointerup', makePointer(9, 100, 220, true, false));

    s2.events.emit('shutdown');
  });

  it('25. [Audit Defect #3] Armory blank-space touch does NOT occupy touchArmoryDownPointerId, allowing Finger #2 turret/tuning/Showcase/Launch taps to succeed cleanly while suppressing resting Finger #1 on launch', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 200,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Activate touch mode and open Armory
    s.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);

    // 1. Finger #1 rests on empty Armory background (24, 120): disarms mid-run restart confirm AND must NOT occupy touchArmoryDownPointerId!
    s.armoryMidRunRestartArmed = true;
    s.input.emit('pointerdown', makePointer(1, 24, 120, true, true));
    expect(s.armoryMidRunRestartArmed).toBe(false);
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();

    // 2. While Finger #1 stays resting on (24, 120), Finger #2 upgrades bonus tuning ('bonus:0' at 120, 640) cleanly!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 120, 640, true, true));
    expect(s.touchArmoryDownPointerId).toBe(2);
    expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
    s.input.emit('pointerup', makePointer(2, 120, 640, true, false));
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);

    // 3. While Finger #1 STILL rests on (24, 120), Finger #3 unlocks turret Slot [2] ('turret:1' at 390, 215 -> ridgebreaker) cleanly!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(3, 390, 215, true, true));
    expect(s.touchArmoryDownPointerId).toBe(3);
    expect(s.touchArmoryPressedTargetId).toBe('turret:1');
    s.input.emit('pointerup', makePointer(3, 390, 215, true, false));
    expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
    expect(scene.getTurretShowcaseState().open).toBe(true);
    advanceMs(scene, 200, 50); // clear 180ms Unlock Showcase entry lock

    // 4. Inside Showcase, Finger #4 rests on blank Showcase background (24, 120) -> does NOT occupy touchArmoryDownPointerId; Finger #5 taps Close cleanly!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(4, 24, 120, true, true));
    expect(s.touchArmoryDownPointerId).toBeNull();
    const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
    const closeCy = SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5;
    s.input.emit('pointerdown', makePointer(5, closeCx, closeCy, true, true));
    expect(s.touchArmoryDownPointerId).toBe(5);
    s.input.emit('pointerup', makePointer(5, closeCx, closeCy, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    s.input.emit('pointerup', makePointer(4, 24, 120, true, false));
    advanceMs(scene, 200, 50); // clear 180ms Showcase close lock

    // 5. While Finger #1 STILL rests on (24, 120), Finger #6 taps Launch (270, 812) -> launches fresh run cleanly & suppresses resting Finger #1!
    const simBeforeLaunch = s.sim;
    s.aimX = 48;
    s.aimY = 740;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(6, 270, 812, true, true));
    expect(s.touchArmoryDownPointerId).toBe(6);
    expect(s.touchArmoryPressedTargetId).toBe('launch');
    s.input.emit('pointerup', makePointer(6, 270, 812, true, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simBeforeLaunch);
    expect(s.sim.phase).toBe('combat');
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.touchTracker.isPointerSuppressed(1)).toBe(true);

    // Moving resting Finger #1 on Frame 0 must NOT hijack aim or fire!
    s.input.emit('pointermove', makePointer(1, 140, 320, true, true));
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(300);
    expect(s.pointerDownLeft).toBe(false);
    s.input.emit('pointerup', makePointer(1, 140, 320, true, false));

    s.events.emit('shutdown');
  });

  it('26. [Climax Outro Touch Handoff] Act 1-2 skip tap & natural 3500ms transition suppress active fingers via beginModalSession, guard pointermove/pointerup while holding Settlement, and accept fresh Act-3 taps cleanly', () => {
    const ctaCx = SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5;
    const ctaCy = SETTLEMENT_CTA_BTN.y + SETTLEMENT_CTA_BTN.h * 0.5;
    const restartCx = SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5;
    const restartCy = SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h * 0.5;

    // --- Part A: Skip tap inside SETTLEMENT_CTA_BTN during Act 1-2 suppresses skip finger & never ghost-opens Armory ---
    const sceneA = new AshtideScene();
    sceneA.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    sceneA.create();
    const sA = sceneA as unknown as SceneTestAccess;

    sA.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    sA.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    sA.sim.tide = 20;
    sA.sim.phase = 'victory';
    sA.consumeSimEvents([
      {
        type: 'kill',
        tick: 9000,
        targetId: 999,
        kind: 'tidebringer-ashencrown',
        x: 270,
        y: 260,
        radius: 42,
        isBoss: true,
        overkillDamage: 25,
        angle: -Math.PI * 0.5,
        isCrit: true,
      },
      { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 420, score: 18000 },
    ]);
    expect(sA.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // Advance past initial endCooldownMs while still holding Settlement in Act 1-2
    advanceMs(sceneA, 700, 50);
    expect(sA.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sA.endCooldownMs).toBeLessThanOrEqual(0);

    // Touch pointerdown inside SETTLEMENT_CTA_BTN during Act 1-2 records pending 'climax_skip' WITHOUT skipping yet;
    // resting Finger #9 placed inside SETTLEMENT_CTA_BTN is ignored while Finger #2 completes clean pointerup skip,
    // which transitions to Act 3, suppresses resting Finger #9 via beginModalSession, and never ghost-opens Armory!
    nowClockMs += 40;
    sA.input.emit('pointerdown', makePointer(2, ctaCx, ctaCy, true, true));
    expect(sA.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sA.touchSettlementDownPointerId).toBe(2);
    expect(sA.touchSettlementDownTargetId).toBe('climax_skip');
    expect(sA.touchSettlementPressedTargetId).toBeNull();
    expect(sA.armoryOpen).toBe(false);
    // Secondary resting Finger #9 placed inside SETTLEMENT_CTA_BTN does not hijack Finger #2
    sA.input.emit('pointerdown', makePointer(9, ctaCx, ctaCy, true, true));
    expect(sA.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sA.touchSettlementDownPointerId).toBe(2);
    // Lifting Finger #2 within 28px skips to Act 3 & suppresses resting Finger #9!
    sA.input.emit('pointerup', makePointer(2, ctaCx + 2, ctaCy, true, false));
    expect(sA.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    expect(sA.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(sA.touchTracker.isPointerSuppressed(9)).toBe(true);
    expect(sA.touchSettlementDownPointerId).toBeNull();
    expect(sA.touchSettlementPressedTargetId).toBeNull();
    expect(sA.armoryOpen).toBe(false);
    expect(sA.endCooldownMs).toBe(200);

    // Even after Act-3 200ms cooldown elapses, moving/lifting suppressed Finger #9 must NOT open Armory
    advanceMs(sceneA, 250, 50);
    expect(sA.endCooldownMs).toBeLessThanOrEqual(0);
    sA.input.emit('pointermove', makePointer(9, ctaCx + 2, ctaCy, true, true));
    expect(sA.touchSettlementPressedTargetId).toBeNull();
    sA.input.emit('pointerup', makePointer(9, ctaCx + 2, ctaCy, true, false));
    expect(sA.armoryOpen).toBe(false);

    // Fresh Finger #3 tap inside SETTLEMENT_CTA_BTN confirms normally
    nowClockMs += 40;
    sA.input.emit('pointerdown', makePointer(3, ctaCx, ctaCy, true, true));
    expect(sA.touchSettlementDownPointerId).toBe(3);
    expect(sA.touchSettlementPressedTargetId).toBe('cta');
    sA.input.emit('pointerup', makePointer(3, ctaCx, ctaCy, true, false));
    expect(sA.armoryOpen).toBe(true);
    sA.events.emit('shutdown');

    // --- Part B: Defense-in-depth isHoldingSettlement() move/release guards + natural 3500ms resting-finger suppression ---
    const sceneB = new AshtideScene();
    sceneB.getMetaStore().resetForTesting({
      ash: 10,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    sceneB.create();
    const sB = sceneB as unknown as SceneTestAccess;

    sB.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    sB.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    sB.sim.tide = 20;
    sB.sim.phase = 'victory';
    sB.consumeSimEvents([
      {
        type: 'kill',
        tick: 9000,
        targetId: 999,
        kind: 'tidebringer-ashencrown',
        x: 270,
        y: 260,
        radius: 42,
        isBoss: true,
        overkillDamage: 25,
        angle: -Math.PI * 0.5,
        isCrit: true,
      },
      { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 420, score: 18000 },
    ]);
    expect(sB.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // Defense-in-depth: while isHoldingSettlement() === true, stale pending Settlement tap state cannot highlight or confirm
    const simBeforeHold = sB.sim;
    sB.endCooldownMs = 0;
    sB.touchSettlementDownPointerId = 5;
    sB.touchSettlementDownX = restartCx;
    sB.touchSettlementDownY = restartCy;
    sB.touchSettlementDownTargetId = 'restart';
    sB.touchSettlementPressedTargetId = 'restart';
    sB.input.emit('pointermove', makePointer(5, restartCx + 1, restartCy, true, true));
    expect(sB.touchSettlementPressedTargetId).toBeNull();
    sB.input.emit('pointerup', makePointer(5, restartCx + 1, restartCy, true, false));
    expect(sB.sim).toBe(simBeforeHold);
    expect(sB.touchSettlementDownPointerId).toBeNull();

    // Resting Finger #6 placed during Act 1 while endCooldownMs > 0 (does not skip) stays held across natural 3500ms entry
    sB.endCooldownMs = 400;
    nowClockMs += 40;
    sB.input.emit('pointerdown', makePointer(6, restartCx, restartCy, true, true));
    expect(sB.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sB.touchTracker.isPointerSuppressed(6)).toBe(false);

    advanceMs(sceneB, 3600, 50);
    expect(sB.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    expect(sB.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(sB.touchTracker.isPointerSuppressed(6)).toBe(true);
    expect(sB.touchSettlementDownPointerId).toBeNull();

    // Wait past Act-3 200ms cooldown and lift resting Finger #6 inside SETTLEMENT_QUICK_RESTART_BTN -> must NOT restart
    advanceMs(sceneB, 250, 50);
    sB.input.emit('pointerup', makePointer(6, restartCx, restartCy, true, false));
    expect(sB.sim).toBe(simBeforeHold);
    expect(sB.sim.phase).toBe('victory');

    // Fresh Finger #7 tap inside SETTLEMENT_QUICK_RESTART_BTN launches a fresh run cleanly
    nowClockMs += 40;
    sB.input.emit('pointerdown', makePointer(7, restartCx, restartCy, true, true));
    expect(sB.touchSettlementPressedTargetId).toBe('restart');
    sB.input.emit('pointerup', makePointer(7, restartCx, restartCy, true, false));
    expect(sB.sim).not.toBe(simBeforeHold);
    expect(sB.sim.phase).toBe('combat');

    sB.events.emit('shutdown');
  });

  it('27. [devCardsMode Parity] ?cards=all preserves combat Armory access & live HUD turret sync while blocking onboarding and end-screen Settlement [H]/openArmoryFromSettlement', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    const prevSearch = win.location.search;
    win.location.search = '?cards=all';
    try {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        ash: 150,
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ashrain',
        stats: { runsCompleted: 2, victories: 0, bestTide: 5, totalKills: 120 },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // Combat: onboarding disabled, while Armory remains accessible for turret testing with live bottom-bar HUD sync
      expect(s.isArmoryPillVisible()).toBe(true);
      expect(s.onboardingHintLabel.text).toContain('[H] 军械库');
      expect(s.getCombatOnboardingBannerBottomY(false)).toBe(0);
      s.keysByCode.get(72)?.emit('down'); // [H] opens Armory in combat
      expect(s.armoryOpen).toBe(true);
      expect(scene.getMetaStore().selectTurret('ridgebreaker').ok).toBe(true);
      s.renderHud();
      expect(s.heatStatusLabel.text).toContain('断脊');
      s.keysByCode.get(72)?.emit('down'); // [H] closes Armory
      expect(s.armoryOpen).toBe(false);

      // Settlement: non-meta end screen skips Ash settlement AND blocks [H] / toggleArmory / openArmoryFromSettlement
      const beforeSettlementSnap = JSON.stringify(scene.getMetaStore().getState());
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 900, outcome: 'defeat', finalTide: 6, kills: 75, score: 2400 },
      ]);
      advanceMs(scene, 950, 50);
      expect(scene.getRunSettlementViewState()?.isStressMode).toBe(true);
      s.keysByCode.get(72)?.emit('down'); // [H] on non-meta Settlement must NOT open Armory
      expect(s.armoryOpen).toBe(false);
      s.toggleArmory();
      s.openArmoryFromSettlement();
      expect(s.armoryOpen).toBe(false);
      expect(JSON.stringify(scene.getMetaStore().getState())).toBe(beforeSettlementSnap);

      s.events.emit('shutdown');
    } finally {
      win.location.search = prevSearch;
    }
  });

  it('28. [BUG-3] Arms 180ms armoryInputLockMs on Showcase unlock open & closeTurretShowcase (plus beginModalSession) so double-tapping SHOWCASE_CLOSE_BTN/ARMORY_LAUNCH_BTN overlap (360, 800) never misfires Launch', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 200,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Verify overlap point (360, 800) sits inside SHOWCASE_CLOSE_BTN (278..488, 766..814) AND ARMORY_LAUNCH_BTN (90..450, 788..836)
    const overlapX = 360;
    const overlapY = 800;
    expect(overlapX).toBeGreaterThanOrEqual(SHOWCASE_CLOSE_BTN.x);
    expect(overlapX).toBeLessThanOrEqual(SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w);
    expect(overlapY).toBeGreaterThanOrEqual(SHOWCASE_CLOSE_BTN.y);
    expect(overlapY).toBeLessThanOrEqual(SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h);

    // Enter touch mode & open Armory cleanly (opening screen: tide=1, kills=0 -> 1-tap Launch underneath!)
    s.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    const simBefore = s.sim;

    // 1. Touch unlock of Slot [2] (ridgebreaker) opens Unlock Showcase AND arms 180ms armoryInputLockMs
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 390, 215, true, true));
    s.input.emit('pointerup', makePointer(2, 390, 215, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().mode).toBe('unlock');
    expect(s.armoryInputLockMs).toBe(180);

    // Immediate double-tap on overlap (360, 800) during unlock lock must NOT close Showcase or Launch
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(3, overlapX, overlapY, true, true));
    s.input.emit('pointerup', makePointer(3, overlapX, overlapY, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBefore);

    // 2. Expire unlock lock; place resting Finger #4 on blank space while Finger #5 taps Close at overlap (360, 800)
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(4, 24, 120, true, true));
    s.input.emit('pointerdown', makePointer(5, overlapX, overlapY, true, true));
    s.input.emit('pointerup', makePointer(5, overlapX, overlapY, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);
    expect(s.touchTracker.isPointerSuppressed(4)).toBe(true);
    expect(s.sim).toBe(simBefore);

    // Immediate double-tap on exact overlap point (360, 800) at 0ms and 100ms MUST BE BLOCKED from firing Launch underneath!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(6, overlapX, overlapY, true, true));
    s.input.emit('pointerup', makePointer(6, overlapX, overlapY, true, false));
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBefore);

    advanceMs(scene, 100, 50);
    expect(s.armoryInputLockMs).toBe(80);
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(7, overlapX, overlapY, true, true));
    s.input.emit('pointerup', makePointer(7, overlapX, overlapY, true, false));
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBefore);

    // Release resting Finger #4 cleanly, wait past remaining 80ms lock -> fresh Finger #8 tap on (360, 800) launches cleanly!
    s.input.emit('pointerup', makePointer(4, 24, 120, true, false));
    advanceMs(scene, 100, 50);
    expect(s.armoryInputLockMs).toBe(0);
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(8, overlapX, overlapY, true, true));
    s.input.emit('pointerup', makePointer(8, overlapX, overlapY, true, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simBefore);
    expect(s.sim.phase).toBe('combat');

    // 3. Desktop mouse double-click at overlap (360, 800): 1st click closes Showcase + arms 180ms lock, 2nd immediate click does NOT launch; click after 200ms works cleanly!
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 270, 420, false, false));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    const simDesktop = s.sim;
    s.openArmory(0);
    s.openTurretShowcase('ridgebreaker', 'preview');
    expect(scene.getTurretShowcaseState().open).toBe(true);
    s.input.emit('pointerdown', makePointer(0, overlapX, overlapY, false, true));
    s.input.emit('pointerup', makePointer(0, overlapX, overlapY, false, false));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(180);
    expect(s.sim).toBe(simDesktop);

    // Immediate desktop 2nd click at (360, 800) is blocked!
    s.input.emit('pointerdown', makePointer(0, overlapX, overlapY, false, true));
    s.input.emit('pointerup', makePointer(0, overlapX, overlapY, false, false));
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simDesktop);

    // After 200ms, desktop click on (360, 800) launches cleanly without suppression artifacts!
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);
    s.input.emit('pointerdown', makePointer(0, overlapX, overlapY, false, true));
    s.input.emit('pointerup', makePointer(0, overlapX, overlapY, false, false));
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simDesktop);

    s.events.emit('shutdown');
  });

  it('29. [BUG-5A] window storage event live-syncs onboarding progression and dismisses active tutorial banners/rims/labels across combat & upgrade without redundant writeback or breaking local confirm toasts', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: StorageLike;
    };
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;
    s.bannerTimerMs = 0;

    // 1. Fresh Tab A renders Step 1 ('1/3') banner and road_aim cue
    s.renderHud();
    expect(s.onboardingFlow.getStep()).toBe('aim');
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('1/3');
    expect(s.onboardingPromptLabel.visible).toBe(true);

    // 2. External Tab B completes Step 1 only -> storage event advances Tab A cleanly to Step 2 ('2/3') with no spurious confirm toast
    const markSpy = vi.spyOn(scene.getMetaStore(), 'markOnboardingProgress');
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    expect(s.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(s.onboardingFlow.isCompleted()).toBe(false);
    expect(markSpy).not.toHaveBeenCalled();

    s.renderHud();
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('2/3');
    expect(s.onboardingConfirmLabel.visible).toBe(false);

    // 3. Enter upgrade phase (Step 3 '3/3' banner + card focus rim on overlayGfx) -> external Tab B completes onboarding!
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '测试卡', category: '炮体改造', summary: '说明', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    s.renderHud();
    s.renderOverlays();
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('3/3');
    expect(
      s.overlayGfx.fillRects.some(
        (r) => r.x === ONBOARDING_BANNER_RECT.x && r.y === ONBOARDING_BANNER_RECT.y,
      ),
    ).toBe(true);

    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });

    // Immediately dismissed without waiting for reload AND without writing redundant patch back
    expect(s.onboardingFlow.isCompleted()).toBe(true);
    expect(s.onboardingFlow.getStep()).toBe('done');
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    expect(markSpy).not.toHaveBeenCalled();

    // Upgrade overlay cache invalidated -> redraws crisply without Step 3 banner plate
    s.renderOverlays();
    expect(
      s.overlayGfx.fillRects.some(
        (r) => r.x === ONBOARDING_BANNER_RECT.x && r.y === ONBOARDING_BANNER_RECT.y,
      ),
    ).toBe(false);

    // Back in combat: zero onboarding banner/bracket/labels rendered
    s.sim.phase = 'combat';
    s.renderHud();
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(false);
    expect(
      s.hudGfx.fillRects.some(
        (r) => r.x === ONBOARDING_BANNER_RECT.x && r.y === ONBOARDING_BANNER_RECT.y,
      ),
    ).toBe(false);

    markSpy.mockRestore();
    s.events.emit('shutdown');

    // 4. Regression guard: single-tab local Step 3 completion still shows '✓ 上手完成' confirm toast (subscribe echo is a no-op)
    const sceneLocal = new AshtideScene();
    sceneLocal.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    sceneLocal.create();
    const sL = sceneLocal as unknown as SceneTestAccess;
    sL.bannerTimerMs = 0;
    sL.consumeSimEvents([
      { type: 'upgrade_picked', tick: 30, cardId: 'c1', cardName: '测试卡', tide: 2 },
    ]);
    sL.bannerTimerMs = 0;
    sL.renderHud();
    expect(sL.onboardingFlow.isCompleted()).toBe(true);
    expect(sL.onboardingConfirmLabel.visible).toBe(true);
    expect(sL.onboardingConfirmLabel.text).toBe('✓ 上手完成');
    sL.events.emit('shutdown');
  });

  it('30. [BUG-5B] Step 2 throttle highlight switches to GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT when #21 Gearshift Surge is active with zero overlap against #21 bars and AUDIO_PILL', () => {
    const rectsOverlap = (
      a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
      b: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;
    s.bannerTimerMs = 0;
    s.accessibility.flashEnabled = false; // deterministic steady bracket color ONBOARDING_TOUCH_COLORS.throttleBracketSteady

    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const gearshiftCapBar = {
      x: layout.badge.x,
      y: layout.badge.y - 5.5,
      w: layout.badge.w,
      h: 3,
    };
    const gearshiftVerticalBar = {
      x: layout.up.x + layout.up.w + 2.5,
      y: layout.up.y,
      w: 5,
      h: layout.up.h,
    };
    const audioPill = { x: 390, y: 917, w: 42, h: 32 };

    // 1. Without #21 Gearshift Surge -> uses DEFAULT_THROTTLE_HIGHLIGHT_RECT
    s.renderHud();
    const defaultBracketStrips = s.hudGfx.fillRects.filter(
      (r) => r.y >= 906 && r.color === ONBOARDING_TOUCH_COLORS.throttleBracketSteady,
    );
    expect(defaultBracketStrips).toHaveLength(4);
    expect(
      defaultBracketStrips.some(
        (r) =>
          r.x === DEFAULT_THROTTLE_HIGHLIGHT_RECT.x &&
          r.y === DEFAULT_THROTTLE_HIGHLIGHT_RECT.y &&
          r.w === DEFAULT_THROTTLE_HIGHLIGHT_RECT.w,
      ),
    ).toBe(true);

    // 2. Enable #21 Gearshift Surge (active surge draws both vertical stack and cap bar) -> switches cleanly to GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT
    const em = getOrCreateExpansionMods(s.sim);
    em.hasGearshiftSurge = true;
    em.gearshiftSurgeActive = true;
    em.gearshiftSurgeExpireTicks = 90;
    em.gearshiftSurgeWindowTicks = 60;
    em.gearshiftSurgeShotsUsed = 0;
    em.gearshiftMinShots = 1;
    em.gearshiftMaxShots = 4;

    s.renderHud();
    // Confirm #21 vertical bar and cap bar actually rendered in this frame
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === gearshiftVerticalBar.x &&
          r.y === gearshiftVerticalBar.y &&
          r.w === gearshiftVerticalBar.w &&
          r.h === gearshiftVerticalBar.h,
      ),
    ).toBe(true);
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === gearshiftCapBar.x &&
          r.y === gearshiftCapBar.y &&
          r.w === gearshiftCapBar.w &&
          r.h === gearshiftCapBar.h,
      ),
    ).toBe(true);

    // Confirm Step 2 bracket switched to GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT with ZERO overlap against #21 bars and AUDIO_PILL
    const gsBracketStrips = s.hudGfx.fillRects.filter(
      (r) => r.y >= 906 && r.color === ONBOARDING_TOUCH_COLORS.throttleBracketSteady,
    );
    expect(gsBracketStrips).toHaveLength(4);
    expect(
      gsBracketStrips.some(
        (r) =>
          r.x === GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.x &&
          r.y === GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.y &&
          r.w === GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.w,
      ),
    ).toBe(true);
    for (const strip of gsBracketStrips) {
      expect(rectsOverlap(strip, gearshiftCapBar)).toBe(false);
      expect(rectsOverlap(strip, gearshiftVerticalBar)).toBe(false);
      expect(rectsOverlap(strip, audioPill)).toBe(false);
      expect(strip.x + strip.w).toBeLessThan(audioPill.x);
    }

    s.events.emit('shutdown');
  });

  it('31. [Wave-5 BUG-2] ?cards=expansion and ?cards=all Armory refuse Ash-spending turret/card/bonus purchases (pointer & keyboard) with zero localStorage mutation while preserving unlocked turret selection & live HUD sync', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const prevSearch = win.location.search;
    const expectedNotice = '测试卡池模式不可消耗灰烬或改写存档';

    for (const query of ['?cards=expansion', '?cards=all'] as const) {
      win.location.search = query;
      try {
        const seeded = migrateAndSanitizeMetaSave({
          ash: 300,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          selectedTurretId: 'ashrain',
          unlockedCardIds: [],
          bonusLevels: {
            hull_reinforce: 0,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        });
        saveMetaSave(win.localStorage, seeded);
        const beforePrimaryRaw = win.localStorage.getItem(META_SAVE_KEY);
        const beforeBackupRaw = win.localStorage.getItem(META_SAVE_BACKUP_KEY);
        const setItemSpy = vi.spyOn(win.localStorage, 'setItem');

        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as SceneTestAccess;

        // Combat Armory remains openable
        expect(s.isArmoryPillVisible()).toBe(true);
        expect(s.onboardingHintLabel.text).toContain('[H] 军械库');
        s.keysByCode.get(72)?.emit('down'); // [H]
        expect(s.armoryOpen).toBe(true);
        s.renderOverlays();

        // 1. Pointer click on locked turret slot [3] (mawbore, index 2) refuses purchase & never writes localStorage
        s.armoryMidRunRestartArmed = true;
        const lockedTurretRect = s.getArmoryTurretSlotRect(2);
        s.input.emit(
          'pointerdown',
          makePointer(
            0,
            lockedTurretRect.x + lockedTurretRect.w * 0.5,
            lockedTurretRect.y + lockedTurretRect.h * 0.5,
            false,
            true,
          ),
        );
        s.input.emit(
          'pointerup',
          makePointer(
            0,
            lockedTurretRect.x + lockedTurretRect.w * 0.5,
            lockedTurretRect.y + lockedTurretRect.h * 0.5,
            false,
            false,
          ),
        );
        expect(scene.getMetaStore().getState().ash).toBe(300);
        expect(scene.getMetaStore().getState().unlockedTurretIds).toEqual([
          'ashrain',
          'ridgebreaker',
        ]);
        expect(scene.getTurretShowcaseState().open).toBe(false);
        expect(s.armoryMidRunRestartArmed).toBe(false);
        expect(s.armoryNotice).toBe(expectedNotice);
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe(expectedNotice);

        // 2. Keyboard [3] (keyCode 51) on locked turret also refuses purchase
        s.armoryNotice = '';
        s.keysByCode.get(51)?.emit('down', undefined, { repeat: false });
        expect(scene.getMetaStore().getState().ash).toBe(300);
        expect(scene.getMetaStore().getState().unlockedTurretIds).toEqual([
          'ashrain',
          'ridgebreaker',
        ]);
        expect(s.armoryNotice).toBe(expectedNotice);

        // 3. Pointer click on locked rule card slot [0] (chassis-cold-bore-chamber) refuses purchase
        s.armoryNotice = '';
        s.armoryMidRunRestartArmed = true;
        const lockedCardRect = s.getArmoryCardSlotRect(0);
        s.input.emit(
          'pointerdown',
          makePointer(
            0,
            lockedCardRect.x + lockedCardRect.w * 0.5,
            lockedCardRect.y + lockedCardRect.h * 0.5,
            false,
            true,
          ),
        );
        s.input.emit(
          'pointerup',
          makePointer(
            0,
            lockedCardRect.x + lockedCardRect.w * 0.5,
            lockedCardRect.y + lockedCardRect.h * 0.5,
            false,
            false,
          ),
        );
        expect(scene.getMetaStore().getState().ash).toBe(300);
        expect(scene.getMetaStore().getState().unlockedCardIds).not.toContain(
          'chassis-cold-bore-chamber',
        );
        expect(s.armoryMidRunRestartArmed).toBe(false);
        expect(s.armoryNotice).toBe(expectedNotice);
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe(expectedNotice);

        // 4. Pointer click on non-maxed bonus slot [0] (hull_reinforce) refuses purchase
        s.armoryNotice = '';
        s.armoryMidRunRestartArmed = true;
        const bonusRect = s.getArmoryBonusSlotRect(0);
        s.input.emit(
          'pointerdown',
          makePointer(
            0,
            bonusRect.x + bonusRect.w * 0.5,
            bonusRect.y + bonusRect.h * 0.5,
            false,
            true,
          ),
        );
        s.input.emit(
          'pointerup',
          makePointer(
            0,
            bonusRect.x + bonusRect.w * 0.5,
            bonusRect.y + bonusRect.h * 0.5,
            false,
            false,
          ),
        );
        expect(scene.getMetaStore().getState().ash).toBe(300);
        expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(0);
        expect(s.armoryMidRunRestartArmed).toBe(false);
        expect(s.armoryNotice).toBe(expectedNotice);
        s.renderOverlays();
        expect(s.armoryNoticeLabel.text).toBe(expectedNotice);

        // 5. Clicking already-unlocked turret slot [2] (ridgebreaker) still equips for live HUD sync & preview WITHOUT mutating localStorage
        const unlockedTurretRect = s.getArmoryTurretSlotRect(1);
        s.input.emit(
          'pointerdown',
          makePointer(
            0,
            unlockedTurretRect.x + unlockedTurretRect.w * 0.5,
            unlockedTurretRect.y + unlockedTurretRect.h * 0.5,
            false,
            true,
          ),
        );
        s.input.emit(
          'pointerup',
          makePointer(
            0,
            unlockedTurretRect.x + unlockedTurretRect.w * 0.5,
            unlockedTurretRect.y + unlockedTurretRect.h * 0.5,
            false,
            false,
          ),
        );
        s.renderHud();
        s.renderOverlays();
        expect(s.heatStatusLabel.text).toContain('断脊');
        expect(s.armoryTurretSlots[1]!.subText.text).toBe('已装配出战');

        // Preview button opens Showcase for the newly equipped unlocked turret & Enter launches with it, still 0 localStorage writes!
        s.input.emit(
          'pointerdown',
          makePointer(
            0,
            ARMORY_PREVIEW_BTN.x + ARMORY_PREVIEW_BTN.w * 0.5,
            ARMORY_PREVIEW_BTN.y + ARMORY_PREVIEW_BTN.h * 0.5,
            false,
            true,
          ),
        );
        expect(scene.getTurretShowcaseState().open).toBe(true);
        expect(scene.getTurretShowcaseState().turretDef?.id).toBe('ridgebreaker');
        s.keysByCode.get(27)?.emit('down', undefined, { repeat: false }); // [Esc] closes Showcase
        advanceMs(scene, 200, 50); // clear 180ms showcase close lock
        s.keysByCode.get(13)?.emit('down', undefined, { repeat: false }); // [Enter] launches fresh run
        expect(s.armoryOpen).toBe(false);
        expect(s.sim.turret.spec.id).toBe('ridgebreaker');

        // Zero localStorage writes occurred across the entire Armory session!
        expect(setItemSpy).not.toHaveBeenCalled();
        expect(win.localStorage.getItem(META_SAVE_KEY)).toBe(beforePrimaryRaw);
        expect(win.localStorage.getItem(META_SAVE_BACKUP_KEY)).toBe(beforeBackupRaw);

        setItemSpy.mockRestore();
        s.events.emit('shutdown');
      } finally {
        win.location.search = prevSearch;
      }
    }
  });

  it('32. [Wave-5 BUG-3] Cross-tab window storage sync keeps Settlement overlayStats "累计 N" 1:1 synchronized with settlementMilestoneLabel across spend to 6, spend to 0, earn to 90, and mid-roll updates without stale cache hits', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: StorageLike;
    };
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 0,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      bonusLevels: {
        hull_reinforce: 0,
        barrel_calibration: 0,
        cooling_manifold: 0,
        ash_salvage: 0,
      },
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Settle a defeat run on Tab A (starting from ash=0 -> earns +30 Ash, newAshBalance=30)
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 900, outcome: 'defeat', finalTide: 3, kills: 60, score: 1500 },
    ]);
    const settled = s.lastRunSettlement;
    expect(settled).not.toBeNull();
    const earned = settled!.totalAshEarned;
    const initialBal = settled!.newAshBalance;
    expect(earned).toBeGreaterThan(0);

    // Roll completes -> steady-state Layer-1 cache hits with zero extra clears
    advanceMs(scene, 950, 50);
    s.renderOverlays();
    expect(s.overlayStats.text).toContain(`灰烬收益：+${earned}（累计 ${initialBal}）`);
    const clearsAfterComplete = s.overlayGfx.clearCalls;
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(clearsAfterComplete);

    // 1. Tab B buys 壁垒补强 Lv.1 (-20 Ash) leaving live ash = 6 -> BOTH overlayStats & milestone bar sync 1:1!
    const baseState = scene.getMetaStore().getState();
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ...baseState,
        ash: 6,
        bonusLevels: { ...baseState.bonusLevels, hull_reinforce: 1 },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    s.renderOverlays();
    expect(scene.getRunSettlementViewState()?.roll.ashBalance).toBe(6);
    expect(scene.getRunSettlementViewState()?.roll.targetAshBalance).toBe(6);
    expect(s.overlayStats.text).toContain(`灰烬收益：+${earned}（累计 6）`);
    expect(s.settlementMilestoneLabel.text).toBe('距「散热歧管」还差 14 灰烬');

    // Layer-1 cache re-engages cleanly in steady state after cross-tab update
    const clearsAfter6 = s.overlayGfx.clearCalls;
    s.renderOverlays();
    expect(s.overlayGfx.clearCalls).toBe(clearsAfter6);

    // 2. Tab B spends remaining Ash down to exact 0 -> overlayStats shows 累计 0 (never falls back to settled balance!)
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ...baseState,
        ash: 0,
        bonusLevels: { ...baseState.bonusLevels, hull_reinforce: 1 },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    s.renderOverlays();
    expect(scene.getRunSettlementViewState()?.roll.ashBalance).toBe(0);
    expect(scene.getRunSettlementViewState()?.roll.targetAshBalance).toBe(0);
    expect(s.overlayStats.text).toContain(`灰烬收益：+${earned}（累计 0）`);
    expect(s.settlementMilestoneLabel.text).toBe('距「散热歧管」还差 20 灰烬');

    // 3. Tab B finishes a run earning up to 90 Ash -> overlayStats shows 累计 90 AND milestone unlocks 「断脊」!
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ...baseState,
        ash: 90,
        bonusLevels: { ...baseState.bonusLevels, hull_reinforce: 1 },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    s.renderOverlays();
    expect(scene.getRunSettlementViewState()?.roll.ashBalance).toBe(90);
    expect(s.overlayStats.text).toContain(`灰烬收益：+${earned}（累计 90）`);
    expect(s.settlementMilestoneLabel.text).toContain('可解锁新炮「断脊」');

    // 4. Mid-roll cross-tab sync: rewind roll to mid-roll (250ms), Tab B sets ash=120 -> Layer-2 cache never freezes ashBalance
    s.settlementRollMs = 250;
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ...baseState,
        ash: 120,
        bonusLevels: { ...baseState.bonusLevels, hull_reinforce: 1 },
      }),
    );
    emitWindowEvent('storage', { key: META_SAVE_KEY });
    s.renderOverlays();
    const midRollBal1 = scene.getRunSettlementViewState()!.roll.ashBalance;
    expect(midRollBal1).toBeGreaterThan(0);
    expect(midRollBal1).toBeLessThan(120);
    expect(s.overlayStats.text).toContain(`（累计 ${midRollBal1}）`);

    // Advance mid-roll without another storage event -> Layer-2 must NOT freeze on rawRoll match!
    s.settlementRollMs = 600;
    s.renderOverlays();
    const midRollBal2 = scene.getRunSettlementViewState()!.roll.ashBalance;
    expect(midRollBal2).toBeGreaterThan(midRollBal1);
    expect(midRollBal2).toBeLessThan(120);
    expect(s.overlayStats.text).toContain(`（累计 ${midRollBal2}）`);

    // Finish roll -> exact 120 with zero jump
    s.settlementRollMs = 950;
    s.renderOverlays();
    expect(scene.getRunSettlementViewState()!.roll.ashBalance).toBe(120);
    expect(s.overlayStats.text).toContain(`灰烬收益：+${earned}（累计 120）`);

    s.events.emit('shutdown');
  });

  it('33. [BUG-1] Field-tuning and no-detail choices still confirm on slow touch tap (>= 320ms) instead of being silently swallowed', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    const fieldTuningChoices = FIELD_TUNINGS.slice(0, 3).map((t) => ({
      id: t.id,
      name: t.name,
      category: '野战整备',
      summary: t.summary,
      kind: 'field_tuning' as const,
    }));

    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'field_tuning';
    s.sim.upgradeChoices = fieldTuningChoices;
    s.enterUpgradePhase();
    s.upgradeInputLockMs = 0;
    s.renderOverlays();

    let fakeNow = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
    try {
      // 1. Slow touch press (>= 320ms) on Card 1 with an intervening renderOverlays() must NOT open detail and MUST confirm on release
      s.pendingCardIndex = null;
      s.input.emit('pointerdown', makePointer(21, 270, 480, true, true));
      fakeNow = 1400; // 400ms >= 320ms
      s.renderOverlays();
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      s.input.emit('pointerup', makePointer(21, 270, 480, true, false));
      expect(s.pendingCardIndex).toBe(1);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      // 2. Slow touch press (>= 320ms) on Card 0 WITHOUT an intervening renderOverlays() still confirms cleanly
      s.pendingCardIndex = null;
      fakeNow = 2000;
      s.input.emit('pointerdown', makePointer(22, 270, 290, true, true));
      fakeNow = 2450; // 450ms >= 320ms
      s.input.emit('pointerup', makePointer(22, 270, 290, true, false));
      expect(s.pendingCardIndex).toBe(0);
      expect(s.touchUpgradeDetailIndex).toBe(-1);

      // 3. Dragging past the 28px tap threshold on a field_tuning card still cancels safely without picking
      s.pendingCardIndex = null;
      fakeNow = 3000;
      s.input.emit('pointerdown', makePointer(23, 270, 290, true, true));
      s.input.emit('pointermove', makePointer(23, 270, 340, true, true));
      fakeNow = 3450;
      s.input.emit('pointerup', makePointer(23, 270, 340, true, false));
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(-1);

      // 4. Short touch tap (< 320ms) on field_tuning card continues to confirm cleanly
      s.pendingCardIndex = null;
      fakeNow = 3600;
      s.input.emit('pointerdown', makePointer(24, 270, 660, true, true));
      fakeNow = 3680;
      s.input.emit('pointerup', makePointer(24, 270, 660, true, false));
      expect(s.pendingCardIndex).toBe(2);
      expect(s.touchUpgradeDetailIndex).toBe(-1);

      // 5. Rule-card draft containing a choice without detailSummary (or kind='field_tuning') also confirms on slow tap (>= 320ms)
      s.sim.activeDraftKind = 'rule_card';
      s.sim.upgradeChoices = [
        {
          id: UPGRADE_CARDS[0]!.id,
          name: UPGRADE_CARDS[0]!.name,
          category: '规则卡',
          summary: UPGRADE_CARDS[0]!.ruleHook.ruleChangeSummary,
          kind: 'rule_card' as const,
        },
        {
          id: 'synthetic-no-detail-card',
          name: '无详卡测试',
          category: '规则卡',
          summary: '测试无 detailSummary 卡片慢按仍可确认',
          kind: 'rule_card' as const,
        },
        fieldTuningChoices[0]!,
      ];
      s.enterUpgradePhase();
      s.upgradeInputLockMs = 0;
      s.renderOverlays();

      s.pendingCardIndex = null;
      fakeNow = 4000;
      s.input.emit('pointerdown', makePointer(25, 270, 480, true, true));
      fakeNow = 4420;
      s.renderOverlays();
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);
      s.input.emit('pointerup', makePointer(25, 270, 480, true, false));
      expect(s.pendingCardIndex).toBe(1);
      expect(s.touchUpgradeDetailIndex).toBe(-1);

      s.pendingCardIndex = null;
      fakeNow = 4600;
      s.input.emit('pointerdown', makePointer(26, 270, 660, true, true));
      fakeNow = 5020;
      s.renderOverlays();
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      s.input.emit('pointerup', makePointer(26, 270, 660, true, false));
      expect(s.pendingCardIndex).toBe(2);
      expect(s.touchUpgradeDetailIndex).toBe(-1);

      // 6. Mixed draft where choices[0].kind === 'field_tuning' (even if activeDraftKind !== 'field_tuning')
      // matches isFieldTuningDraft semantics so slow tap on Card 1 is never swallowed without a detail panel.
      s.sim.activeDraftKind = 'rule_card';
      s.sim.upgradeChoices = [
        fieldTuningChoices[0]!,
        {
          id: UPGRADE_CARDS[0]!.id,
          name: UPGRADE_CARDS[0]!.name,
          category: '规则卡',
          summary: UPGRADE_CARDS[0]!.ruleHook.ruleChangeSummary,
          kind: 'rule_card' as const,
        },
        fieldTuningChoices[1]!,
      ];
      s.enterUpgradePhase();
      s.upgradeInputLockMs = 0;
      s.renderOverlays();

      s.pendingCardIndex = null;
      fakeNow = 5200;
      s.input.emit('pointerdown', makePointer(27, 270, 480, true, true));
      fakeNow = 5620;
      s.renderOverlays();
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);
      s.input.emit('pointerup', makePointer(27, 270, 480, true, false));
      expect(s.pendingCardIndex).toBe(1);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
    } finally {
      perfSpy.mockRestore();
    }

    s.events.emit('shutdown');
  });

  it('34. [BUG-2] Sliding touch finger off card edge within 28px tap threshold into gap or adjacent card does not trigger wrong-card long-press detail', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    const makeRuleChoices = (count: 3 | 4) =>
      UPGRADE_CARDS.slice(0, count).map((card) => ({
        id: card.id,
        name: card.name,
        category: '规则卡',
        summary: card.ruleHook.ruleChangeSummary,
        kind: 'rule_card' as const,
      }));

    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = makeRuleChoices(3);
    s.enterUpgradePhase();
    s.upgradeInputLockMs = 0;
    s.renderOverlays();

    let fakeNow = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
    try {
      // 1. 3-choice layout: Card 0 [216..380], 18px gap (380..398), Card 1 [398..562].
      // Start near bottom of Card 0 (y=376) and slide 24px (<= 28px threshold) onto Card 1 (y=400).
      s.pendingCardIndex = null;
      s.input.emit('pointerdown', makePointer(31, 270, 376, true, true));
      expect(s.touchUpgradePressedCardIdx).toBe(0);

      fakeNow = 1100;
      s.input.emit('pointermove', makePointer(31, 270, 400, true, true));
      expect(s.touchUpgradePressedCardIdx).toBe(-1);

      fakeNow = 1400; // 400ms >= 320ms while finger is over Card 1
      s.renderOverlays();
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      // Lifting off Card 0 (on Card 1) must neither pick a card nor leave Card 0 detail stuck open
      s.input.emit('pointerup', makePointer(31, 270, 400, true, false));
      s.renderOverlays();
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      // 2. 4-choice compact layout: Card 0 [204..348], 12px gap (348..360), Card 1 [360..504].
      // Start near bottom of Card 0 (y=344) and slide 10px into the gap (y=354).
      s.sim.upgradeChoices = makeRuleChoices(4);
      s.enterUpgradePhase();
      s.upgradeInputLockMs = 0;
      s.renderOverlays();

      fakeNow = 2000;
      s.input.emit('pointerdown', makePointer(32, 270, 344, true, true));
      expect(s.touchUpgradePressedCardIdx).toBe(0);

      fakeNow = 2080;
      s.input.emit('pointermove', makePointer(32, 270, 354, true, true));
      expect(s.touchUpgradePressedCardIdx).toBe(-1);

      fakeNow = 2450; // 450ms >= 320ms while finger sits in inter-card gap
      s.renderOverlays();
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      s.input.emit('pointerup', makePointer(32, 270, 354, true, false));
      s.renderOverlays();
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      // 3. Intentional long-press ON Card 0 (>= 320ms before sliding 15px off) keeps Card 0 detail open without picking
      fakeNow = 3000;
      s.input.emit('pointerdown', makePointer(33, 270, 344, true, true));
      fakeNow = 3380; // 380ms >= 320ms while still on Card 0
      s.renderOverlays();
      expect(s.touchUpgradeDetailIndex).toBe(0);
      expect(s.upgradeDetailTitle.visible).toBe(true);

      s.input.emit('pointermove', makePointer(33, 270, 359, true, true));
      s.input.emit('pointerup', makePointer(33, 270, 359, true, false));
      s.renderOverlays();
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(0);
      expect(s.upgradeDetailTitle.visible).toBe(true);
    } finally {
      perfSpy.mockRestore();
    }

    s.events.emit('shutdown');
  });

  it('35. [BUG-3] Touch -> Mouse -> Touch bottom-bar switch clears touchUpgradeDetailIndex and never resurrects a stale detail panel', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = UPGRADE_CARDS.slice(0, 3).map((card) => ({
      id: card.id,
      name: card.name,
      category: '规则卡',
      summary: card.ruleHook.ruleChangeSummary,
      kind: 'rule_card' as const,
    }));
    s.enterUpgradePhase();
    s.upgradeInputLockMs = 0;
    s.renderOverlays();

    let fakeNow = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
    try {
      // 1. Touch long-press Card 1 opens detail panel
      s.pendingCardIndex = null;
      s.input.emit('pointerdown', makePointer(41, 270, 480, true, true));
      fakeNow = 1380;
      s.renderOverlays();
      s.input.emit('pointerup', makePointer(41, 270, 480, true, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      expect(s.touchUpgradeDetailIndex).toBe(1);
      expect(s.upgradeDetailTitle.visible).toBe(true);

      // 2. After quiet interval, mouse hover exits touchMode -> detail state must be cleared
      fakeNow += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      s.input.emit('pointermove', makePointer(1, 10, 10, false, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      s.renderOverlays();
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.upgradeDetailTitle.visible).toBe(false);

      // 3. Tapping bottom-bar [M] accessibility pill (x=404, y=933) re-enters touchMode without resurrecting Card 1 detail
      fakeNow += 100;
      s.input.emit('pointerdown', makePointer(42, 404, 933, true, true));
      s.input.emit('pointerup', makePointer(42, 404, 933, true, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      s.renderOverlays();
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);
      expect(s.upgradeDetailBody.visible).toBe(false);

      // 4. Same-frame Touch -> Mouse exit -> Touch bottom-bar tap WITHOUT intervening renderOverlays() also never resurrects stale detail
      fakeNow += 100;
      s.input.emit('pointerdown', makePointer(43, 270, 660, true, true));
      fakeNow += 380;
      s.renderOverlays();
      s.input.emit('pointerup', makePointer(43, 270, 660, true, false));
      expect(s.touchUpgradeDetailIndex).toBe(2);
      expect(s.upgradeDetailTitle.visible).toBe(true);

      fakeNow += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      s.input.emit('pointermove', makePointer(1, 10, 10, false, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      // Immediately tap bottom-bar band (y=935) with touch BEFORE any renderOverlays() runs
      fakeNow += 20;
      s.input.emit('pointerdown', makePointer(44, 120, 935, true, true));
      s.input.emit('pointerup', makePointer(44, 120, 935, true, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      s.renderOverlays();
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.upgradeDetailTitle.visible).toBe(false);
      expect(s.upgradeDetailBody.visible).toBe(false);

      // 5. Out-of-bounds pillarbox mouse pointerdown (-5, 400) -> mouse move -> same-frame touch [M] pill
      // WITHOUT intervening renderOverlays() must also clear touchUpgradeDetailIndex and never resurrect it.
      fakeNow += 100;
      s.input.emit('pointerdown', makePointer(45, 270, 480, true, true));
      fakeNow += 380;
      s.renderOverlays();
      s.input.emit('pointerup', makePointer(45, 270, 480, true, false));
      expect(s.touchUpgradeDetailIndex).toBe(1);
      expect(s.upgradeDetailTitle.visible).toBe(true);

      fakeNow += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      s.input.emit('pointerdown', makePointer(2, -5, 400, false, true));
      s.input.emit('pointerup', makePointer(2, -5, 400, false, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      s.input.emit('pointermove', makePointer(2, 10, 10, false, false));
      // Immediately tap bottom-bar [M] pill with touch BEFORE any renderOverlays() runs
      fakeNow += 20;
      s.input.emit('pointerdown', makePointer(46, 404, 933, true, true));
      s.input.emit('pointerup', makePointer(46, 404, 933, true, false));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      s.renderOverlays();
      expect(s.pendingCardIndex).toBeNull();
      expect(s.touchUpgradeDetailIndex).toBe(-1);
      expect(s.touchUpgradeLongPressTriggered).toBe(false);
      expect(s.upgradeDetailTitle.visible).toBe(false);
      expect(s.upgradeDetailBody.visible).toBe(false);
    } finally {
      perfSpy.mockRestore();
    }

    s.events.emit('shutdown');
  });

  it('36. [Wave-7 BUG-1] Right-flank defense-line touch aiming (rawY <= 850) never hijacks Cool Pad, while TOUCH_COOL_PAD_HIT_RECT (414..532, 851..900) cools cleanly with vertically centered coolPadLabel', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Enter touch mode
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 500, true, false));
    s.renderHud();

    // coolPadLabel centered vertically inside shifted TOUCH_COOL_PAD_RECT (854 + 42/2 = 875)
    expect(s.coolPadLabel.y).toBe(TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5);
    expect(s.coolPadLabel.y).toBe(875);

    // Right-flank defense-line touch aiming at rawY in [839..850] MUST aim and fire (NEVER activate Cool Pad)
    for (const [pid, rawX, rawY] of [
      [11, 414, 839],
      [12, 420, 846],
      [13, 473, 850],
      [14, 485, 848],
    ] as const) {
      nowClockMs += 20;
      s.input.emit('pointerdown', makePointer(pid, rawX, rawY, true, true));
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.touchTracker.getAimPointerId()).toBe(pid);
      expect(s.aimY).toBe(rawY - 42);
      expect(s.computeHoldFire()).toBe(true);
      s.input.emit('pointerup', makePointer(pid, rawX, rawY, true, false));
    }

    // Multi-touch: Finger #1 aims at right-flank defense line (473, 850) while Finger #2 holds Cool Pad at (414, 851) and (532, 900)
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(21, 473, 850, true, true));
    expect(s.touchTracker.getAimPointerId()).toBe(21);
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.computeHoldFire()).toBe(true);

    s.input.emit('pointerdown', makePointer(22, 414, 851, true, true));
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    expect(s.touchTracker.getAimPointerId()).toBe(21);
    expect(s.computeHoldFire()).toBe(false);
    s.input.emit('pointerup', makePointer(22, 414, 851, true, false));
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.computeHoldFire()).toBe(true);

    s.input.emit('pointerdown', makePointer(23, 532, 900, true, true));
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    s.input.emit('pointerup', makePointer(23, 532, 900, true, false));
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    s.input.emit('pointerup', makePointer(21, 473, 850, true, false));

    s.events.emit('shutdown');
  });

  it('37. [Wave-7 BUG-2] Bottom-bar [M]/[V]/[B] touch taps confirm on pointerup (never on pointerdown), cancel on drag-off/cancel/modal/reset, protect dead-zones, and keep desktop clicks immediate', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Desktop mode: mouse click on [M]/[V]/[B] stays immediate on pointerdown
    expect(s.audioMuted).toBe(false);
    s.input.emit('pointerdown', makePointer(0, 404, 933, false, true));
    expect(s.audioMuted).toBe(true);
    s.input.emit('pointerup', makePointer(0, 404, 933, false, false));

    const initShake = s.accessibility.shakeIntensity;
    s.input.emit('pointerdown', makePointer(0, 454, 933, false, true));
    expect(s.accessibility.shakeIntensity).not.toBe(initShake);
    s.input.emit('pointerup', makePointer(0, 454, 933, false, false));

    const initFlash = s.accessibility.flashIntensity;
    s.input.emit('pointerdown', makePointer(0, 504, 933, false, true));
    expect(s.accessibility.flashIntensity).not.toBe(initFlash);
    s.input.emit('pointerup', makePointer(0, 504, 933, false, false));

    // 2. Touch mode: pointerdown on [M] does NOT toggle yet; pointerup inside [M] confirms!
    const mutedBefore = s.audioMuted;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 404, 933, true, true));
    expect(s.audioMuted).toBe(mutedBefore);
    s.input.emit('pointerup', makePointer(1, 408, 935, true, false));
    expect(s.audioMuted).toBe(!mutedBefore);

    // 3. Touch drag-off from [M] to dead-zone (384, 933) or [V] (454, 933) and back to [M] cancels on pointermove -> NO toggle!
    const mutedBeforeDrag = s.audioMuted;
    const shakeBeforeDrag = s.accessibility.shakeIntensity;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 410, 933, true, true));
    expect(s.audioMuted).toBe(mutedBeforeDrag);
    s.input.emit('pointermove', makePointer(2, 454, 933, true, true));
    s.input.emit('pointermove', makePointer(2, 410, 933, true, true));
    s.input.emit('pointerup', makePointer(2, 410, 933, true, false));
    expect(s.audioMuted).toBe(mutedBeforeDrag);
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeDrag);

    // 4. Touch dead-zones: [+]..[M] (377..387, including #21 highlight edge 381.75) and [M]..[V] (435.5) and [V]..[B] (484.5) trigger NOTHING and never snap aim
    const aimBeforeDead = { x: s.aimX, y: s.aimY };
    const mutedDead = s.audioMuted;
    const shakeDead = s.accessibility.shakeIntensity;
    const flashDead = s.accessibility.flashIntensity;
    for (const [pid, dx] of [
      [3, 378],
      [4, 381.75],
      [5, 386],
      [6, 435.5],
      [7, 484.5],
    ] as const) {
      nowClockMs += 20;
      s.input.emit('pointerdown', makePointer(pid, dx, 933, true, true));
      s.input.emit('pointerup', makePointer(pid, dx, 933, true, false));
    }
    expect(s.audioMuted).toBe(mutedDead);
    expect(s.accessibility.shakeIntensity).toBe(shakeDead);
    expect(s.accessibility.flashIntensity).toBe(flashDead);
    expect(s.aimX).toBe(aimBeforeDead.x);
    expect(s.aimY).toBe(aimBeforeDead.y);

    // 5. pointercancel, pointerupoutside, window touchcancel, window pointercancel, blur (resetHeldInputs), and modal transition cancel pending [V] tap cleanly
    const shakeBeforeCancel = s.accessibility.shakeIntensity;
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(8, 460, 933, true, true));
    s.input.emit('pointercancel', makePointer(8, 460, 933, true, false));
    s.input.emit('pointerup', makePointer(8, 460, 933, true, false));
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeCancel);

    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(9, 460, 933, true, true));
    s.input.emit('pointerupoutside', makePointer(9, 460, 933, true, false));
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeCancel);

    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(10, 460, 933, true, true, 77, false, 55));
    emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 55 }] });
    s.input.emit('pointerup', makePointer(10, 460, 933, true, false, 77, false, 55));
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeCancel);

    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(10, 460, 933, true, true, 78));
    emitWindowEvent('pointercancel', { pointerId: 78 });
    s.input.emit('pointerup', makePointer(10, 460, 933, true, false, 78));
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeCancel);

    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(10, 460, 933, true, true));
    emitWindowEvent('blur');
    s.input.emit('pointerup', makePointer(10, 460, 933, true, false));
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeCancel);

    // Colliding hybrid mouse pointermove (same event.pointerId, wasTouch: false) MUST NOT corrupt held [V] touch tap
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(10, 460, 933, true, true, 79));
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 79));
    expect(s.accessibility.shakeIntensity).toBe(shakeBeforeCancel);
    s.input.emit('pointerup', makePointer(10, 460, 933, true, false, 79));
    expect(s.accessibility.shakeIntensity).not.toBe(shakeBeforeCancel);

    // 6. Active multi-touch aim (Finger #1) + single-finger pill lock (Finger #2 holds [M], Finger #3 brushes [B])
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(11, 270, 500, true, true));
    expect(s.touchTracker.getAimPointerId()).toBe(11);
    const mutedMulti = s.audioMuted;
    const flashMulti = s.accessibility.flashIntensity;
    s.input.emit('pointerdown', makePointer(12, 410, 933, true, true));
    s.input.emit('pointerdown', makePointer(13, 508, 933, true, true));
    expect(s.audioMuted).toBe(mutedMulti);
    expect(s.accessibility.flashIntensity).toBe(flashMulti);
    s.input.emit('pointerup', makePointer(13, 508, 933, true, false));
    expect(s.accessibility.flashIntensity).toBe(flashMulti); // blocked by single-finger lock
    s.input.emit('pointerup', makePointer(12, 410, 933, true, false));
    expect(s.audioMuted).toBe(!mutedMulti); // Finger #2 confirms [M]
    expect(s.touchTracker.getAimPointerId()).toBe(11); // Finger #1 aim uninterrupted!
    s.input.emit('pointerup', makePointer(11, 270, 500, true, false));

    // 7. Mid-press modal transition (entering upgrade phase) cancels pending [M] tap cleanly; upgrade overlay still supports drag-off cancel & clean pointerup confirm
    const mutedModal = s.audioMuted;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(14, 410, 933, true, true));
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    s.input.emit('pointerup', makePointer(14, 410, 933, true, false));
    expect(s.audioMuted).toBe(mutedModal);

    const flashUpgrade = s.accessibility.flashIntensity;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(14, 508, 933, true, true));
    expect(s.accessibility.flashIntensity).toBe(flashUpgrade);
    s.input.emit('pointermove', makePointer(14, 460, 933, true, true));
    s.input.emit('pointermove', makePointer(14, 508, 933, true, true));
    s.input.emit('pointerup', makePointer(14, 508, 933, true, false));
    expect(s.accessibility.flashIntensity).toBe(flashUpgrade);

    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(15, 508, 933, true, true));
    expect(s.accessibility.flashIntensity).toBe(flashUpgrade);
    s.input.emit('pointerup', makePointer(15, 508, 933, true, false));
    expect(s.accessibility.flashIntensity).not.toBe(flashUpgrade);

    // 8. Armory overlay & defeat settlement overlay: drag-off cancels on pointermove, clean tap confirms on pointerup
    s.sim.phase = 'combat';
    s.openArmory();
    const mutedArmory = s.audioMuted;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(16, 410, 933, true, true));
    s.input.emit('pointermove', makePointer(16, 380, 933, true, true));
    s.input.emit('pointermove', makePointer(16, 410, 933, true, true));
    s.input.emit('pointerup', makePointer(16, 410, 933, true, false));
    expect(s.audioMuted).toBe(mutedArmory);

    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(17, 410, 933, true, true));
    expect(s.audioMuted).toBe(mutedArmory);
    s.input.emit('pointerup', makePointer(17, 410, 933, true, false));
    expect(s.audioMuted).toBe(!mutedArmory);

    s.armoryOpen = false;
    s.sim.phase = 'defeat';
    const mutedDefeat = s.audioMuted;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(18, 410, 933, true, true));
    s.input.emit('pointermove', makePointer(18, 460, 933, true, true));
    s.input.emit('pointermove', makePointer(18, 410, 933, true, true));
    s.input.emit('pointerup', makePointer(18, 410, 933, true, false));
    expect(s.audioMuted).toBe(mutedDefeat);

    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(19, 410, 933, true, true));
    expect(s.audioMuted).toBe(mutedDefeat);
    s.input.emit('pointerup', makePointer(19, 410, 933, true, false));
    expect(s.audioMuted).toBe(!mutedDefeat);

    // 9. [R1 Multi-Touch Lockout Guard] Holding Finger #1 on [M] while Finger #2 closes Turret Showcase
    // or resumes combat from Armory clears pending a11y pill lock so Finger #3 can tap [M]/[V]/[B] immediately
    // and Finger #1 lifting later never spuriously toggles [M].
    s.sim.phase = 'combat';
    s.openArmory();
    s.armoryInputLockMs = 0;
    (s as unknown as { openTurretShowcase: (id: string, mode: 'preview' | 'unlock') => void }).openTurretShowcase(
      'ashrain',
      'preview',
    );
    s.armoryInputLockMs = 0;
    const mutedBeforeShowcaseClose = s.audioMuted;
    nowClockMs += 40;
    // Finger #1 holds [M]
    s.input.emit('pointerdown', makePointer(21, 410, 933, true, true));
    // Finger #2 closes Turret Showcase via closeTurretShowcase()
    (s as unknown as { closeTurretShowcase: () => void }).closeTurretShowcase();
    // Finger #3 taps [M] while Finger #1 is still held -> MUST NOT be locked out!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(23, 410, 933, true, true));
    s.input.emit('pointerup', makePointer(23, 410, 933, true, false));
    expect(s.audioMuted).toBe(!mutedBeforeShowcaseClose);
    // Finger #1 lifts later -> suppressed & cleared, MUST NOT toggle [M] again
    s.input.emit('pointerup', makePointer(21, 410, 933, true, false));
    expect(s.audioMuted).toBe(!mutedBeforeShowcaseClose);

    // Same guard for closeArmoryResumeRun(true): Finger #1 holds [M] -> Finger #2 resumes combat -> Finger #3 toggles [V]
    const mutedBeforeResume = s.audioMuted;
    const shakeBeforeResume = s.accessibility.shakeIntensity;
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(24, 410, 933, true, true));
    (s as unknown as { closeArmoryResumeRun: (fromPointer?: boolean) => void }).closeArmoryResumeRun(true);
    expect(s.armoryOpen).toBe(false);
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(25, 460, 933, true, true));
    s.input.emit('pointerup', makePointer(25, 460, 933, true, false));
    expect(s.accessibility.shakeIntensity).not.toBe(shakeBeforeResume);
    // Finger #1 lifts later -> MUST NOT toggle [M]
    s.input.emit('pointerup', makePointer(24, 410, 933, true, false));
    expect(s.audioMuted).toBe(mutedBeforeResume);

    s.events.emit('shutdown');
  });

  it('38. [Wave-8 BUG-3] Bottom-bar throttle [-]/[+] touch taps confirm on pointerup (never on pointerdown), cancel on drag-off/cancel/blur/modal/resume, keep multi-touch aim independent, and keep desktop clicks immediate', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Advance past intro banner so combat sim steps normally
    advanceMs(scene, 1600, 50);
    const stepOneTick = (): void => {
      nowClockMs += 20;
      scene.update(nowClockMs, 20);
    };

    // 1. Desktop mode: mouse click on [+] (353, 933) and [-] (269, 933) stays immediate on pointerdown
    const initialTier = s.sim.turret.throttleTier; // 1
    expect(initialTier).toBe(1);
    s.input.emit('pointerdown', makePointer(0, 353, 933, false, true));
    expect(s.pendingThrottleDelta).toBe(1);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(2);
    s.input.emit('pointerup', makePointer(0, 353, 933, false, false));

    s.input.emit('pointerdown', makePointer(0, 269, 933, false, true));
    expect(s.pendingThrottleDelta).toBe(-1);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(1);
    s.input.emit('pointerup', makePointer(0, 269, 933, false, false));

    // 2. Touch mode: pointerdown on [+] (353, 950) does NOT shift throttle immediately; clean pointerup (<= 28px) confirms!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 353, 950, true, true));
    expect(s.touchThrottleDownPointerId).toBe(1);
    expect(s.pendingThrottleDelta).toBe(0);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(1);
    s.input.emit('pointerup', makePointer(1, 356, 946, true, false));
    expect(s.touchThrottleDownPointerId).toBeNull();
    expect(s.pendingThrottleDelta).toBe(1);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(2);

    // Clean touch tap on [-] (264, 950) -> pointerdown does not shift yet, pointerup confirms -1
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 264, 950, true, true));
    expect(s.pendingThrottleDelta).toBe(0);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(2);
    s.input.emit('pointerup', makePointer(2, 268, 946, true, false));
    expect(s.pendingThrottleDelta).toBe(-1);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(1);

    // 3. Drag upward from [-] (264, 950) to (264, 880) cancels cleanly -> 0 throttle shift (both direct release AND drag-back release)
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(3, 264, 950, true, true));
    expect(s.pendingThrottleDelta).toBe(0);
    s.input.emit('pointermove', makePointer(3, 264, 880, true, true));
    expect(s.touchThrottleDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(3, 264, 880, true, false));
    expect(s.pendingThrottleDelta).toBe(0);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(1);

    // Drag upward from [+] (353, 950) to (353, 880) and back to (353, 950) before release -> stays cancelled!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(4, 353, 950, true, true));
    s.input.emit('pointermove', makePointer(4, 353, 880, true, true));
    expect(s.touchThrottleDownPointerId).toBeNull();
    s.input.emit('pointermove', makePointer(4, 353, 950, true, true));
    s.input.emit('pointerup', makePointer(4, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(1);

    // Horizontal drag off [-] (264, 933) to badge/other button (311, 933) and back -> cancelled!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(5, 264, 933, true, true));
    s.input.emit('pointermove', makePointer(5, 311, 933, true, true));
    s.input.emit('pointermove', makePointer(5, 264, 933, true, true));
    s.input.emit('pointerup', makePointer(5, 264, 933, true, false));
    expect(s.pendingThrottleDelta).toBe(0);

    // 4. All cancel/interruption guards clear pending throttle tap with 0 shift:
    // 4a. pointercancel & wasCanceled:true pointerup
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(6, 353, 950, true, true));
    s.input.emit('pointercancel', makePointer(6, 353, 950, true, false));
    s.input.emit('pointerup', makePointer(6, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0);

    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(6, 353, 950, true, true));
    s.input.emit('pointerup', makePointer(6, 353, 950, true, false, undefined, true));
    expect(s.pendingThrottleDelta).toBe(0);

    // 4b. pointerupoutside
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(7, 353, 950, true, true));
    s.input.emit('pointerupoutside', makePointer(7, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0);

    // 4c. window touchcancel
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(8, 353, 950, true, true, 81, false, 61));
    emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 61 }] });
    s.input.emit('pointerup', makePointer(8, 353, 950, true, false, 81, false, 61));
    expect(s.pendingThrottleDelta).toBe(0);

    // 4d. window pointercancel
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(8, 353, 950, true, true, 82));
    emitWindowEvent('pointercancel', { pointerId: 82 });
    s.input.emit('pointerup', makePointer(8, 353, 950, true, false, 82));
    expect(s.pendingThrottleDelta).toBe(0);

    // 4e. window blur (resetHeldInputs)
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(9, 353, 950, true, true));
    emitWindowEvent('blur');
    s.input.emit('pointerup', makePointer(9, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0);

    // 4f. enterUpgradePhase mid-press
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(10, 353, 950, true, true));
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    s.input.emit('pointerup', makePointer(10, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0);
    s.sim.phase = 'combat';

    // 4g. closeArmoryResumeRun(true) clears pending throttle lock & prevents lockout or spurious shift
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(11, 353, 950, true, true));
    expect(s.touchThrottleDownPointerId).toBe(11);
    (s as unknown as { closeArmoryResumeRun: (fromPointer?: boolean) => void }).closeArmoryResumeRun(true);
    expect(s.touchThrottleDownPointerId).toBeNull();
    // Finger #11 lifting later MUST NOT shift throttle
    s.input.emit('pointerup', makePointer(11, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0);

    // 5. Colliding hybrid mouse pointermove / pointerup / pointercancel (same event.pointerId, wasTouch: false)
    //    MUST NOT corrupt, cancel, or prematurely confirm a held touch throttle tap!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(12, 353, 950, true, true, 85));
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 85));
    expect(s.touchThrottleDownPointerId).toBe(85);
    expect(s.pendingThrottleDelta).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(85)).toBe(true);
    // Colliding non-touch mouse pointerup off-button (10, 10) must NOT cancel or evict Finger #12
    s.input.emit('pointerup', makePointer(0, 10, 10, false, false, 85));
    expect(s.touchThrottleDownPointerId).toBe(85);
    expect(s.pendingThrottleDelta).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(85)).toBe(true);
    // Colliding non-touch mouse pointerup on-button (353, 950) must NOT prematurely trigger throttle
    s.input.emit('pointerup', makePointer(0, 353, 950, false, false, 85));
    expect(s.touchThrottleDownPointerId).toBe(85);
    expect(s.pendingThrottleDelta).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(85)).toBe(true);
    // Colliding non-touch mouse pointercancel must NOT cancel or evict Finger #12
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 85));
    expect(s.touchThrottleDownPointerId).toBe(85);
    expect(s.pendingThrottleDelta).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(85)).toBe(true);
    // Genuine touch pointerup from Finger #12 confirms [+] cleanly
    s.input.emit('pointerup', makePointer(12, 353, 950, true, false, 85));
    expect(s.touchThrottleDownPointerId).toBeNull();
    expect(s.pendingThrottleDelta).toBe(1);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(2);

    // 6. Multi-touch independence alongside Finger #1 active combat aim + single-finger throttle lock
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(20, 270, 500, true, true));
    expect(s.touchTracker.getAimPointerId()).toBe(20);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);
    expect(s.pointerDownLeft).toBe(true);

    // Finger #2 holds [-] (264, 950) while Finger #3 brushes [+] (353, 950) -> single-finger lock blocks Finger #3
    s.input.emit('pointerdown', makePointer(21, 264, 950, true, true));
    s.input.emit('pointerdown', makePointer(22, 353, 950, true, true));
    expect(s.pendingThrottleDelta).toBe(0);
    s.input.emit('pointerup', makePointer(22, 353, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(0); // Finger #3 blocked by lock
    s.input.emit('pointerup', makePointer(21, 264, 950, true, false));
    expect(s.pendingThrottleDelta).toBe(-1); // Finger #2 confirms [-]
    expect(s.touchTracker.getAimPointerId()).toBe(20);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);
    expect(s.pointerDownLeft).toBe(true);
    stepOneTick();
    expect(s.sim.turret.throttleTier).toBe(1);
    s.input.emit('pointerup', makePointer(20, 270, 500, true, false));

    // 7. Defensive guard: bottom-bar pointerdown while sim is null must never throw TypeError
    const savedSim = s.sim;
    (s as unknown as { sim: unknown }).sim = null;
    try {
      expect(() => {
        s.input.emit('pointerdown', makePointer(25, 353, 950, true, true));
        s.input.emit('pointerup', makePointer(25, 353, 950, true, false));
      }).not.toThrow();
      expect(s.touchThrottleDownPointerId).toBeNull();
    } finally {
      (s as unknown as { sim: unknown }).sim = savedSim;
    }

    s.events.emit('shutdown');
  });

  it('39. [Wave-8 BUG-4] Uncaptured y=901..905 seam strip above bottom bar routes Cool Pad (470,903), Armory Pill (55,903), and center seam (270,903) without aim snap or buffered fire', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Enter touch mode at a known combat aim point (270, 500 -> aim 270, 458)
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 500, true, false));
    s.leftClickBuffered = false;
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);
    expect(s.isArmoryPillVisible()).toBe(true);

    // 1. Right seam (470, 903) & bottom edge (470, 905) activate Cool Pad cleanly with zero aim snap or buffered shot
    for (const [pid, y] of [
      [10, 903],
      [11, 905],
    ] as const) {
      nowClockMs += 20;
      s.input.emit('pointerdown', makePointer(pid, 470, y, true, true));
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      expect(s.touchTracker.isAimPointerActive()).toBe(false);
      expect(s.aimX).toBe(270);
      expect(s.aimY).toBe(458);
      expect(s.leftClickBuffered).toBe(false);
      s.input.emit('pointerup', makePointer(pid, 470, y, true, false));
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    }

    // 2. Left seam (55, 903) & bottom edge (55, 905) capture pending Armory Pill tap with zero aim snap or buffered shot
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(12, 55, 903, true, true));
    expect(s.touchArmoryPillDownPointerId).toBe(12);
    expect(s.armoryOpen).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.aimX).toBe(270);
    expect(s.aimY).toBe(458);
    expect(s.leftClickBuffered).toBe(false);
    expect(s.pointerDownLeft).toBe(false);
    // Cancel via drag-off so Armory stays closed for subsequent seam checks
    s.input.emit('pointermove', makePointer(12, 160, 903, true, true));
    expect(s.touchArmoryPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makePointer(12, 160, 903, true, false));
    expect(s.armoryOpen).toBe(false);

    // Clean pointerup at (55, 905) confirms Armory Pill tap
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(13, 55, 905, true, true));
    expect(s.touchArmoryPillDownPointerId).toBe(13);
    expect(s.aimY).toBe(458);
    expect(s.leftClickBuffered).toBe(false);
    s.input.emit('pointerup', makePointer(13, 55, 905, true, false));
    expect(s.armoryOpen).toBe(true);
    (s as unknown as { closeArmoryResumeRun: (fromPointer?: boolean) => void }).closeArmoryResumeRun(false);
    expect(s.armoryOpen).toBe(false);

    // 3. Center seam (270, 903), adjacent seam points, AND subpixel float DPR seams (900.5 & 905.5)
    //    capture strictly as 'ui' (zero aim snap, zero buffered fire) and release cleanly on pointerup & pointercancel
    for (const [pid, x, y, cancelInstead] of [
      [14, 270, 903, false],
      [15, 150, 901, false],
      [16, 353, 904, false],
      [17, 404, 905, false],
      [30, 270, 900.5, false],
      [31, 270, 905.5, false],
      [32, 470, 905.5, false],
      [33, 55, 905.5, true],
    ] as const) {
      nowClockMs += 20;
      s.input.emit('pointerdown', makePointer(pid, x, y, true, true));
      expect(s.touchTracker.isUiPointerCaptured(pid)).toBe(true);
      expect(s.pillPointerCaptured).toBe(true);
      expect(s.touchTracker.isAimPointerActive()).toBe(false);
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      expect(s.touchArmoryPillDownPointerId).toBeNull();
      expect(s.aimX).toBe(270);
      expect(s.aimY).toBe(458);
      expect(s.leftClickBuffered).toBe(false);
      expect(s.pointerDownLeft).toBe(false);
      s.input.emit(cancelInstead ? 'pointercancel' : 'pointerup', makePointer(pid, x, y, true, false));
      expect(s.touchTracker.isUiPointerCaptured(pid)).toBe(false);
      expect(s.pillPointerCaptured).toBe(false);
    }

    // 4. Multi-touch safety: Finger #1 holds combat aim (220, 480 -> aim 220, 438) while Finger #2 touches center seam (270, 903)
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(18, 220, 480, true, true));
    expect(s.touchTracker.getAimPointerId()).toBe(18);
    expect(s.aimX).toBe(220);
    expect(s.aimY).toBe(438);
    expect(s.pointerDownLeft).toBe(true);
    s.input.emit('pointerdown', makePointer(19, 270, 903, true, true));
    expect(s.touchTracker.isUiPointerCaptured(19)).toBe(true);
    expect(s.touchTracker.getAimPointerId()).toBe(18);
    expect(s.aimX).toBe(220);
    expect(s.aimY).toBe(438);
    expect(s.pointerDownLeft).toBe(true);
    s.input.emit('pointerup', makePointer(19, 270, 903, true, false));
    s.input.emit('pointerup', makePointer(18, 220, 480, true, false));

    // 5. Defense-line aim ceiling (y=850) remains 100% legitimate combat aim (aimY=808)
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(20, 470, 850, true, true));
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);
    expect(s.aimY).toBe(808);
    s.input.emit('pointerup', makePointer(20, 470, 850, true, false));

    s.events.emit('shutdown');

    // 6. When Armory Pill is hidden (e.g. dev-jump ?tide=3), (55, 903) still captures as 'ui' with zero aim snap or buffered shot
    (globalThis as unknown as { window: { location: { search: string } } }).window.location.search = '?tide=3';
    const sceneDevJump = new AshtideScene();
    sceneDevJump.create();
    const s2 = sceneDevJump as unknown as SceneTestAccess;
    expect(s2.isArmoryPillVisible()).toBe(false);
    s2.input.emit('pointerdown', makePointer(1, 270, 500, true, true));
    s2.input.emit('pointerup', makePointer(1, 270, 500, true, false));
    s2.leftClickBuffered = false;
    nowClockMs += 20;
    s2.input.emit('pointerdown', makePointer(2, 55, 903, true, true));
    expect(s2.touchTracker.isUiPointerCaptured(2)).toBe(true);
    expect(s2.touchTracker.isAimPointerActive()).toBe(false);
    expect(s2.aimX).toBe(270);
    expect(s2.aimY).toBe(458);
    expect(s2.leftClickBuffered).toBe(false);
    s2.input.emit('pointerup', makePointer(2, 55, 903, true, false));
    s2.events.emit('shutdown');
    (globalThis as unknown as { window: { location: { search: string } } }).window.location.search = '';
  });

  it('40. [Wave-9 BUG-2] Colliding hybrid non-touch mouse pointermove/pointerup/pointercancel/window.pointercancel NEVER prematurely confirms or cancels Upgrade/Armory/ArmoryPill/A11yPill/Settlement taps or active touch aim/Cool Pad', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Upgrade card long-press inspection (< 320ms): colliding mouse pointerId=1 MUST NOT mis-pick card or cancel press!
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true, 1));
    s.input.emit('pointerup', makePointer(1, 270, 500, true, false, 1));
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'chassis-kill-vent', name: '杀烬急冷', category: '炮体改造', summary: '击杀排热', kind: 'rule_card' },
      { id: 'ballistics-ricochet-edge', name: '跳弹刃', category: '弹道附加', summary: '护栏跳弹', kind: 'rule_card' },
      { id: 'survival-redline-adrenaline', name: '红线肾上腺', category: '生存', summary: '红线增伤', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    advanceMs(scene, 520, 50); // clear upgrade entry lock (450ms)
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 270, 280, true, true, 1));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.pendingCardIndex).toBeNull();
    // Colliding mouse pointerup on-card at < 320ms MUST NOT mis-pick card 0!
    nowClockMs += 60;
    s.input.emit('pointerup', makePointer(0, 270, 280, false, false, 1));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.pendingCardIndex).toBeNull();
    // Advance past TOUCH_MODE_MOUSE_EXIT_QUIET_MS while Finger #1 is still held
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 1));
    s.input.emit('pointerup', makePointer(0, 270, 280, false, false, 1));
    s.input.emit('pointerupoutside', makePointer(0, 10, 10, false, false, 1));
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 1));
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 1 }); // [R45-D2] colliding stylus cancel
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 999 });
    emitWindowEvent('pointercancel', { pointerType: 'mouse' });
    emitWindowEvent('pointercancel', { pointerType: 'pen' });
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.pendingCardIndex).toBeNull();
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    // Genuine touch pointerup after >=320ms opens long-press detail cleanly; follow-up short tap (<320ms) picks card 0
    s.input.emit('pointerup', makePointer(1, 270, 280, true, false, 1));
    expect(s.touchUpgradeDetailIndex).toBe(0);
    expect(s.pendingCardIndex).toBeNull();
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 270, 280, true, true, 1));
    nowClockMs += 50;
    // Colliding mouse pointerdown / pointerup during short hold MUST NOT exit touch mode or prematurely pick!
    s.input.emit('pointerdown', makePointer(0, 270, 280, false, true, 1));
    s.input.emit('pointerup', makePointer(0, 270, 280, false, false, 1));
    expect(s.touchUpgradeDownPointerId).toBe(1);
    expect(s.pendingCardIndex).toBeNull();
    s.input.emit('pointerup', makePointer(1, 270, 280, true, false, 1));
    expect(s.pendingCardIndex).toBe(0);
    s.sim.phase = 'combat';
    s.pendingCardIndex = null;

    // 2. Active touch combat aim (primary pid=21 + secondary pid=23) + dual Cool Pad (pid=22 + pid=24):
    //    colliding mouse events AND unmatched finite-ID pen cancel MUST NOT drop ANY primary or secondary finger!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 260, 480, true, true, 21));
    s.input.emit('pointerdown', makePointer(3, 300, 440, true, true, 23)); // secondary touch aim
    s.input.emit('pointerdown', makePointer(2, 470, 875, true, true, 22)); // 1st Cool Pad finger
    s.input.emit('pointerdown', makePointer(4, 480, 875, true, true, 24)); // 2nd Cool Pad finger
    expect(s.touchTracker.getAimPointerId()).toBe(21);
    expect(s.touchTracker.isTouchPointerTracked(23)).toBe(true);
    expect(s.touchTracker.isTouchPointerTracked(24)).toBe(true);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 21));
    s.input.emit('pointerup', makePointer(0, 10, 10, false, false, 21));
    s.input.emit('pointerup', makePointer(0, 10, 10, false, false, 23)); // secondary aim collision
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 22));
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 24)); // 2nd Cool Pad collision
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 21 });
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 22 });
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 23 });
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 24 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 21 }); // [R45-D2] colliding stylus cancels
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 22 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 23 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 24 });
    emitWindowEvent('pointercancel', { pointerType: 'mouse' });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 999 }); // unmatched finite-ID pen cancel!
    expect(s.touchTracker.getAimPointerId()).toBe(21);
    expect(s.touchTracker.isTouchPointerTracked(23)).toBe(true);
    expect(s.touchTracker.isTouchPointerTracked(24)).toBe(true);
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    // Lifting primary aim (21) promotes secondary aim (23); lifting 1st Cool Pad (22) keeps 2nd Cool Pad (24) held!
    s.input.emit('pointerup', makePointer(1, 260, 480, true, false, 21));
    expect(s.touchTracker.getAimPointerId()).toBe(23);
    s.input.emit('pointerup', makePointer(2, 470, 875, true, false, 22));
    expect(s.touchTracker.isCoolPadHeld()).toBe(true);
    s.input.emit('pointerup', makePointer(4, 480, 875, true, false, 24));
    s.input.emit('pointerup', makePointer(3, 300, 440, true, false, 23));
    expect(s.touchTracker.isAimPointerActive()).toBe(false);
    expect(s.touchTracker.isCoolPadHeld()).toBe(false);

    // 2b. Bottom-bar throttle [+] pending tap (pid=29): colliding window.pointercancel (mouse) & unmatched pen MUST NOT cancel!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 353, 950, true, true, 29));
    expect(s.touchThrottleDownPointerId).toBe(29);
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 29 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 29 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 999 });
    expect(s.touchThrottleDownPointerId).toBe(29);
    s.input.emit('pointerup', makePointer(1, 353, 950, true, false, 29));
    expect(s.touchThrottleDownPointerId).toBeNull();
    expect(s.pendingThrottleDelta).toBe(1);
    s.pendingThrottleDelta = 0;

    // 3. Bottom-bar [M] A11y pill pending tap (pid=31): colliding mouse events MUST NOT toggle mute or cancel!
    const mutedBefore = s.audioMuted;
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 412, 933, true, true, 31));
    expect(s.touchA11yPillDownPointerId).toBe(31);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 31));
    s.input.emit('pointerup', makePointer(0, 412, 933, false, false, 31));
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 31));
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 31 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 31 });
    expect(s.touchA11yPillDownPointerId).toBe(31);
    expect(s.audioMuted).toBe(mutedBefore);
    s.input.emit('pointerup', makePointer(1, 412, 933, true, false, 31));
    expect(s.touchA11yPillDownPointerId).toBeNull();
    expect(s.audioMuted).toBe(!mutedBefore);

    // 4. Armory Pill pending tap (pid=32): colliding mouse events MUST NOT open Armory early or cancel!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 55, 866, true, true, 32));
    expect(s.touchArmoryPillDownPointerId).toBe(32);
    expect(s.armoryOpen).toBe(false);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 32));
    s.input.emit('pointerup', makePointer(0, 55, 866, false, false, 32));
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 32));
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 32 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 32 });
    expect(s.touchArmoryPillDownPointerId).toBe(32);
    expect(s.armoryOpen).toBe(false);
    s.input.emit('pointerup', makePointer(1, 55, 866, true, false, 32));
    expect(s.armoryOpen).toBe(true);

    // 5. Armory unlock tile pending tap (pid=33): colliding mouse events MUST NOT spend Ash early or cancel!
    advanceMs(scene, 240, 60); // clear armory entry lock
    const ashBefore = scene.getMetaStore().getState().ash;
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 147, 634, true, true, 33)); // 壁垒补强 Lv.1 (-20 Ash)
    expect(s.touchArmoryDownPointerId).toBe(33);
    expect(scene.getMetaStore().getState().ash).toBe(ashBefore);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 33));
    s.input.emit('pointerup', makePointer(0, 147, 634, false, false, 33));
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 33));
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 33 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 33 });
    expect(s.touchArmoryDownPointerId).toBe(33);
    expect(scene.getMetaStore().getState().ash).toBe(ashBefore);
    s.input.emit('pointerup', makePointer(1, 147, 634, true, false, 33));
    expect(scene.getMetaStore().getState().ash).toBe(ashBefore - 20);
    (s as unknown as { closeArmoryResumeRun: (fromPointer?: boolean) => void }).closeArmoryResumeRun(false);
    expect(s.armoryOpen).toBe(false);

    // 6. Settlement CTA pending tap (pid=34): colliding mouse events MUST NOT open Armory early or cancel!
    s.sim.phase = 'defeat';
    s.consumeSimEvents([{ type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 100, score: 1200 }]);
    advanceMs(scene, 360, 60); // clear endCooldownMs
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 270, 580, true, true, 34));
    expect(s.touchSettlementDownPointerId).toBe(34);
    expect(s.armoryOpen).toBe(false);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 10, 10, false, false, 34));
    s.input.emit('pointerup', makePointer(0, 270, 580, false, false, 34));
    s.input.emit('pointercancel', makePointer(0, 10, 10, false, false, 34));
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 34 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 34 });
    expect(s.touchSettlementDownPointerId).toBe(34);
    expect(s.armoryOpen).toBe(false);
    s.input.emit('pointerup', makePointer(1, 270, 580, true, false, 34));
    expect(s.armoryOpen).toBe(true);

    // 7. Genuine desktop mouse pointercancel outside touch mode AND pre-touch desktop mouse uiCaptured/suppressed
    //    release/cancel after concurrent touch activates touchMode MUST BOTH clean up cleanly (zero false positive)!
    (s as unknown as { closeArmoryResumeRun: (fromPointer?: boolean) => void }).closeArmoryResumeRun(false);
    s.startNewRun(20261129);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 270, 420, false, false, 1));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    s.input.emit('pointerdown', makePointer(0, 270, 420, false, true, 1));
    expect(s.pointerDownLeft).toBe(true);
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
    expect(s.pointerDownLeft).toBe(false);

    // 7b. Pre-touch desktop mouse uiCaptured (Top HUD pid=51) + concurrent touch finger (pid=52) -> mouse pointerup cleans uiCaptured!
    s.input.emit('pointerdown', makePointer(0, 270, 30, false, true, 51));
    expect(s.touchTracker.isUiPointerCaptured(51)).toBe(true);
    expect(s.touchTracker.isTouchPointerTracked(51)).toBe(false);
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 270, 460, true, true, 52));
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.input.emit('pointerup', makePointer(0, 270, 30, false, false, 51));
    expect(s.touchTracker.isUiPointerCaptured(51)).toBe(false);
    expect(s.touchTracker.getAimPointerId()).toBe(52);
    s.input.emit('pointerup', makePointer(1, 270, 460, true, false, 52));

    // 7c. Pre-touch desktop mouse suppressed (held LMB pid=53 -> beginModalSession) + concurrent touch -> mouse pointercancel clears suppressed!
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 100;
    s.input.emit('pointermove', makePointer(0, 270, 420, false, false, 53));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    s.input.emit('pointerdown', makePointer(0, 270, 420, false, true, 53));
    s.touchTracker.beginModalSession(nowClockMs);
    expect(s.touchTracker.isPointerSuppressed(53)).toBe(true);
    expect(s.touchTracker.isTouchPointerTracked(53)).toBe(false);
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 270, 500, true, true, 54)); // flips touchMode = true
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.input.emit('pointercancel', makePointer(0, 420, 420, false, false, 53));
    expect(s.touchTracker.isPointerSuppressed(53)).toBe(false);
    s.input.emit('pointerup', makePointer(1, 270, 500, true, false, 54));

    // 7d. Dropped touch pointerup after beginModalSession(nowMs) + quiet window elapsed -> direct desktop mouse
    //     pointerdown with colliding pointerId=1 (NO prior pointermove!) MUST exit touchMode cleanly instead of locking out!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(1, 270, 460, true, true, 1));
    s.touchTracker.beginModalSession(nowClockMs); // suppresses touch pid=1, drops pointerup
    expect(s.touchTracker.isTouchPointerTracked(1)).toBe(true);
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointerdown', makePointer(0, 270, 420, false, true, 1));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    expect(s.pointerDownLeft).toBe(true);
    s.input.emit('pointerup', makePointer(0, 270, 420, false, false, 1));

    // 7e. [R45-D2] Genuine non-touch stylus/pen pointerdown (isTouchOwnedPointerId === false) STILL cancels cleanly on pen pointercancel!
    nowClockMs += 20;
    s.input.emit('pointerdown', makePointer(0, 270, 420, false, true, 55));
    expect(s.pointerDownLeft).toBe(true);
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 55 });
    expect(s.pointerDownLeft).toBe(false);

    s.events.emit('shutdown');
  });

  it('41. [Wave-10 BUG-3 & BUG-4] Climax Victory Outro touch skips on pointerup only (swipe/cancel safe, desktop immediate) & Showcase touch locks preview, isolates aim from button grazes, and paints zero-earcut button press feedback', () => {
    const channelLin = (c: number): number => {
      const srgb = c / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
    };
    const relLum = (hex: number): number => {
      const r = (hex >> 16) & 0xff;
      const g = (hex >> 8) & 0xff;
      const b = hex & 0xff;
      return 0.2126 * channelLin(r) + 0.7152 * channelLin(g) + 0.0722 * channelLin(b);
    };
    const contrastRatio = (hexA: number, hexB: number): number => {
      const l1 = relLum(hexA);
      const l2 = relLum(hexB);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const blendHex = (fg: number, alpha: number, bg: number): number => {
      const fr = (fg >> 16) & 0xff;
      const fgC = (fg >> 8) & 0xff;
      const fb = fg & 0xff;
      const br = (bg >> 16) & 0xff;
      const bgC = (bg >> 8) & 0xff;
      const bb = bg & 0xff;
      const r = Math.round(fr * alpha + br * (1 - alpha));
      const g = Math.round(fgC * alpha + bgC * (1 - alpha));
      const b = Math.round(fb * alpha + bb * (1 - alpha));
      return (r << 16) | (g << 8) | b;
    };

    const triggerClimaxVictory = (sTarget: SceneTestAccess): void => {
      sTarget.sim.tide = 20;
      sTarget.sim.phase = 'victory';
      sTarget.consumeSimEvents([
        {
          type: 'kill',
          tick: 9000,
          targetId: 999,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 260,
          radius: 42,
          isBoss: true,
          overkillDamage: 25,
          angle: -Math.PI * 0.5,
          isCrit: true,
        },
        { type: 'run_end', tick: 9000, outcome: 'victory', finalTide: 20, kills: 420, score: 18000 },
      ]);
    };

    // === Part A: Wave-10 BUG-3 — Tide 20 Climax Victory Outro touch skip ===
    const sceneClimax = new AshtideScene();
    sceneClimax.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    sceneClimax.create();
    const sC = sceneClimax as unknown as SceneTestAccess;

    // Enter touch mode & enter Tide 20 Climax Outro
    sC.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    sC.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    triggerClimaxVictory(sC);
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    advanceMs(sceneClimax, 700, 50);
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sC.endCooldownMs).toBeLessThanOrEqual(0);

    // 1. Touch pointerdown MUST NOT skip immediately; secondary finger ignored; swipe > 28px cancels permanently!
    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(2, 270, 500, true, true));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sC.touchSettlementDownPointerId).toBe(2);
    expect(sC.touchSettlementDownTargetId).toBe('climax_skip');
    expect(sC.touchSettlementPressedTargetId).toBeNull();
    // Secondary finger down/up MUST NOT hijack or skip
    sC.input.emit('pointerdown', makePointer(3, 220, 500, true, true));
    sC.input.emit('pointerup', makePointer(3, 220, 500, true, false));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sC.touchSettlementDownPointerId).toBe(2);
    // Colliding mouse move/up/cancel MUST NOT prematurely skip or clear touch pending tap
    sC.input.emit('pointermove', makePointer(0, 270, 500, false, false, 2));
    sC.input.emit('pointerup', makePointer(0, 270, 500, false, false, 2));
    sC.input.emit('pointercancel', makePointer(0, 270, 500, false, false, 2));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    expect(sC.touchSettlementDownPointerId).toBe(2);
    // Swipe > 28px clears pending tap live; dragging back inside 28px & lifting STILL must NOT skip!
    sC.input.emit('pointermove', makePointer(2, 310, 500, true, true));
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.touchSettlementDownTargetId).toBeNull();
    sC.input.emit('pointermove', makePointer(2, 270, 500, true, true));
    sC.input.emit('pointerup', makePointer(2, 270, 500, true, false));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // 2. pointercancel, wasCanceled:true pointerup, pointerupoutside, window touchcancel, window pointercancel, and blur all abort cleanly!
    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(4, 270, 500, true, true));
    expect(sC.touchSettlementDownTargetId).toBe('climax_skip');
    sC.input.emit('pointercancel', makePointer(4, 270, 500, true, false));
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(5, 270, 500, true, true));
    sC.input.emit('pointerup', makePointer(5, 270, 500, true, false, undefined, true));
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(6, 270, 500, true, true));
    sC.input.emit('pointerupoutside', makePointer(6, 270, 500, true, false));
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // Exact-ID window touchcancel (8th arg = touchIdentifier) & positive exact-ID window pointercancel abort climax_skip
    // WITHOUT disturbing an unrelated held sibling touch finger on [M] (proving exact-ID branch, NOT nuclear clearPointerButtons)!
    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(7, 270, 500, true, true, 77, false, 77));
    sC.input.emit('pointerdown', makePointer(16, 412, 933, true, true, 16, false, 16));
    expect(sC.touchSettlementDownPointerId).toBe(77);
    expect(sC.touchA11yPillDownPointerId).toBe(16);
    emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 77 }] });
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.touchA11yPillDownPointerId).toBe(16); // sibling [M] survived -> exact-ID match!
    sC.input.emit('pointerup', makePointer(7, 270, 500, true, false, 77, false, 77));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    sC.input.emit('pointercancel', makePointer(16, 412, 933, true, false, 16, false, 16));
    expect(sC.touchA11yPillDownPointerId).toBeNull();

    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(7, 270, 500, true, true, 79));
    sC.input.emit('pointerdown', makePointer(16, 412, 933, true, true, 16));
    expect(sC.touchSettlementDownPointerId).toBe(79);
    expect(sC.touchA11yPillDownPointerId).toBe(16);
    emitWindowEvent('pointercancel', { pointerId: 79 });
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.touchA11yPillDownPointerId).toBe(16); // sibling [M] survived -> exact-ID match!
    sC.input.emit('pointerup', makePointer(7, 270, 500, true, false, 79));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    sC.input.emit('pointercancel', makePointer(16, 412, 933, true, false, 16));
    expect(sC.touchA11yPillDownPointerId).toBeNull();

    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(8, 270, 500, true, true, 88));
    emitWindowEvent('blur');
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // 2b. [Red-Team R1 P2-1] Stale same-pointerId reuse guard: dropped pointerup on climax_skip (410, 904)
    //     followed by tapping [M] at (410, 922) (only 18px <= 28px away, same pointerId=1) MUST clear stale
    //     touchSettlementDownPointerId so lifting toggles Mute WITHOUT accidentally skipping Climax Outro!
    const mutedBeforeClimaxReuse = sC.audioMuted;
    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(1, 410, 904, true, true, 1));
    expect(sC.touchSettlementDownPointerId).toBe(1);
    expect(sC.touchSettlementDownTargetId).toBe('climax_skip');
    // OS drops pointerup -> next touch reuses pointerId=1 on [M]
    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(1, 410, 922, true, true, 1));
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.touchA11yPillDownPointerId).toBe(1);
    sC.input.emit('pointerup', makePointer(1, 410, 922, true, false, 1));
    expect(sC.audioMuted).toBe(!mutedBeforeClimaxReuse);
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

    // 3. Clean touch tap (pointerdown -> small jitter <= 28px -> pointerup) skips cleanly to Act 3!
    nowClockMs += 40;
    sC.input.emit('pointerdown', makePointer(9, 270, 500, true, true));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    sC.input.emit('pointermove', makePointer(9, 276, 504, true, true));
    expect(sC.touchSettlementDownPointerId).toBe(9);
    sC.input.emit('pointerup', makePointer(9, 276, 504, true, false));
    expect(sC.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    expect(sC.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(sC.touchSettlementDownPointerId).toBeNull();
    expect(sC.armoryOpen).toBe(false);
    expect(sC.endCooldownMs).toBe(200);
    sC.events.emit('shutdown');

    // 4. Desktop click parity: mouse pointerdown still skips IMMEDIATELY on pointerdown!
    const sceneDesktopClimax = new AshtideScene();
    sceneDesktopClimax.getMetaStore().resetForTesting({
      ash: 100,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    sceneDesktopClimax.create();
    const sDC = sceneDesktopClimax as unknown as SceneTestAccess;
    expect(sDC.touchTracker.isTouchModeActive()).toBe(false);
    triggerClimaxVictory(sDC);
    advanceMs(sceneDesktopClimax, 700, 50);
    expect(sDC.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    sDC.input.emit('pointerdown', makePointer(0, 270, 500, false, true));
    expect(sDC.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    expect(sDC.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    sDC.input.emit('pointerup', makePointer(0, 270, 500, false, false));
    sDC.events.emit('shutdown');

    // === Part B: Wave-10 BUG-4 — Showcase multi-touch aim isolation, 'preview' lock, and button press feedback ===
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 150,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ridgebreaker',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    const laneLeftX = SHOWCASE_LANE_RECT.x + 70;
    const laneRightX = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w - 70;
    const laneMidY = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h * 0.45;
    const launchCx = SHOWCASE_LAUNCH_BTN.x + SHOWCASE_LAUNCH_BTN.w * 0.5;
    const launchCy = SHOWCASE_LAUNCH_BTN.y + SHOWCASE_LAUNCH_BTN.h * 0.5;
    const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
    const closeCy = SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5;

    // Enter touch mode & open Armory cleanly (tide=1, kills=0 -> 1-tap Launch)
    s.input.emit('pointerdown', makePointer(1, 270, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 270, 480, true, false));
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    const simBefore = s.sim;

    // 1. Opening Showcase in 'preview' mode via touch arms 180ms armoryInputLockMs!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, ARMORY_PREVIEW_BTN.x + 20, 155, true, true));
    s.input.emit('pointerup', makePointer(2, ARMORY_PREVIEW_BTN.x + 20, 155, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(scene.getTurretShowcaseState().mode).toBe('preview');
    expect(s.armoryInputLockMs).toBe(180);

    // Immediate taps on SHOWCASE_LAUNCH_BTN / SHOWCASE_CLOSE_BTN during 180ms preview lock MUST BE BLOCKED!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(3, launchCx, launchCy, true, true));
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(3, launchCx, launchCy, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBefore);

    s.input.emit('pointerdown', makePointer(4, closeCx, closeCy, true, true));
    s.input.emit('pointerup', makePointer(4, closeCx, closeCy, true, false));
    expect(scene.getTurretShowcaseState().open).toBe(true);

    // Clear 180ms preview lock
    advanceMs(scene, 200, 50);
    expect(s.armoryInputLockMs).toBe(0);

    // 2. Finger #10 drags aim inside SHOWCASE_LANE_RECT -> sets touchShowcaseAimPointerId & BLOCKS Finger #11/#12 button grazes!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(10, laneLeftX, laneMidY, true, true, 10));
    expect(s.touchShowcaseAimPointerId).toBe(10);
    const aimAfterLeft = scene.getTurretShowcaseState().aimAngle;
    expect(aimAfterLeft).toBeLessThan(-Math.PI * 0.55);

    // Finger #11 grazes SHOWCASE_LAUNCH_BTN & lifts -> MUST NOT launch or highlight!
    s.input.emit('pointerdown', makePointer(11, launchCx, launchCy, true, true, 11));
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(11, launchCx, launchCy, true, false, 11));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBefore);
    expect(s.touchShowcaseAimPointerId).toBe(10);

    // Finger #12 grazes SHOWCASE_CLOSE_BTN & lifts -> MUST NOT close or highlight!
    s.input.emit('pointerdown', makePointer(12, closeCx, closeCy, true, true, 12));
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(12, closeCx, closeCy, true, false, 12));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.touchShowcaseAimPointerId).toBe(10);

    // Secondary Finger #13 touching inside SHOWCASE_LANE_RECT MUST NOT steal aim from Finger #10!
    s.input.emit('pointerdown', makePointer(13, laneRightX, laneMidY, true, true, 13));
    expect(s.touchShowcaseAimPointerId).toBe(10);
    expect(scene.getTurretShowcaseState().aimAngle).toBeCloseTo(aimAfterLeft, 5);
    s.input.emit('pointermove', makePointer(13, laneRightX, laneMidY - 20, true, true, 13));
    expect(scene.getTurretShowcaseState().aimAngle).toBeCloseTo(aimAfterLeft, 5);
    s.input.emit('pointerup', makePointer(13, laneRightX, laneMidY - 20, true, false, 13));
    expect(s.touchShowcaseAimPointerId).toBe(10);

    // Colliding mouse events with pointerId=10 MUST NOT release touchShowcaseAimPointerId or exit touchMode!
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, laneRightX, laneMidY, false, false, 10));
    s.input.emit('pointerup', makePointer(0, laneRightX, laneMidY, false, false, 10));
    s.input.emit('pointercancel', makePointer(0, laneRightX, laneMidY, false, false, 10));
    emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 10 });
    emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 10 });
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    expect(s.touchShowcaseAimPointerId).toBe(10);
    expect(scene.getTurretShowcaseState().aimAngle).toBeCloseTo(aimAfterLeft, 5);

    // Finger #10 drags aim right -> updates cleanly, then lifts -> clears touchShowcaseAimPointerId!
    s.input.emit('pointermove', makePointer(10, laneRightX, laneMidY, true, true, 10));
    const aimAfterRight = scene.getTurretShowcaseState().aimAngle;
    expect(aimAfterRight).toBeGreaterThan(-Math.PI * 0.45);
    s.input.emit('pointerup', makePointer(10, laneRightX, laneMidY, true, false, 10));
    expect(s.touchShowcaseAimPointerId).toBeNull();

    // Verify pointercancel, exact-ID window touchcancel (8th arg touchIdentifier), & positive exact-ID window pointercancel
    // clear touchShowcaseAimPointerId cleanly WITHOUT cancelling an unrelated held [M] sibling finger!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(14, laneLeftX, laneMidY, true, true, 14));
    expect(s.touchShowcaseAimPointerId).toBe(14);
    s.input.emit('pointercancel', makePointer(14, laneLeftX, laneMidY, true, false, 14));
    expect(s.touchShowcaseAimPointerId).toBeNull();

    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(15, laneLeftX, laneMidY, true, true, 15, false, 15));
    s.input.emit('pointerdown', makePointer(16, 412, 933, true, true, 16, false, 16));
    expect(s.touchShowcaseAimPointerId).toBe(15);
    expect(s.touchA11yPillDownPointerId).toBe(16);
    emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 15 }] });
    expect(s.touchShowcaseAimPointerId).toBeNull();
    expect(s.touchA11yPillDownPointerId).toBe(16); // sibling [M] survived -> exact-ID branch!
    s.input.emit('pointercancel', makePointer(16, 412, 933, true, false, 16, false, 16));
    expect(s.touchA11yPillDownPointerId).toBeNull();

    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(17, laneLeftX, laneMidY, true, true, 17));
    s.input.emit('pointerdown', makePointer(16, 412, 933, true, true, 16));
    expect(s.touchShowcaseAimPointerId).toBe(17);
    expect(s.touchA11yPillDownPointerId).toBe(16);
    emitWindowEvent('pointercancel', { pointerId: 17 });
    expect(s.touchShowcaseAimPointerId).toBeNull();
    expect(s.touchA11yPillDownPointerId).toBe(16); // sibling [M] survived -> exact-ID branch!
    s.input.emit('pointercancel', makePointer(16, 412, 933, true, false, 16));
    expect(s.touchA11yPillDownPointerId).toBeNull();

    // [Red-Team R1 P2-1] Dropped pointerup on SHOWCASE_CLOSE_BTN followed by [M] tap with reused pointerId=1
    // MUST immediately clear stale touchArmoryDownPointerId & touchArmoryPressedTargetId!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, closeCx, closeCy, true, true, 1));
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryPressedTargetId).toBe('showcase_close');
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(1, 412, 933, true, true, 1));
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.touchA11yPillDownPointerId).toBe(1);
    s.input.emit('pointercancel', makePointer(1, 412, 933, true, false, 1));
    expect(s.touchA11yPillDownPointerId).toBeNull();

    // 3. Pressing SHOWCASE_CLOSE_BTN sets touchArmoryPressedTargetId === 'showcase_close' & renders zero-earcut WCAG highlight;
    //    dragging up into SHOWCASE_LANE_RECT cancels press WITHOUT hijacking aim and removes highlight!
    nowClockMs += 40;
    const aimBeforeClosePress = scene.getTurretShowcaseState().aimAngle;
    s.input.emit('pointerdown', makePointer(20, closeCx, closeCy, true, true, 20));
    expect(s.touchArmoryDownPointerId).toBe(20);
    expect(s.touchArmoryPressedTargetId).toBe('showcase_close');
    // Finger #21 touching SHOWCASE_LANE_RECT while Finger #20 presses Close MUST NOT hijack aim!
    s.input.emit('pointerdown', makePointer(21, laneRightX, laneMidY, true, true, 21));
    expect(s.touchShowcaseAimPointerId).toBeNull();
    expect(scene.getTurretShowcaseState().aimAngle).toBeCloseTo(aimBeforeClosePress, 5);
    s.input.emit('pointerup', makePointer(21, laneRightX, laneMidY, true, false, 21));

    // Render Showcase with SHOWCASE_CLOSE_BTN pressed -> crisp 0-earcut cyan tactile overlay with WCAG >= 3.0:1 / >= 4.5:1
    s.renderOverlays();
    const closeWash = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SHOWCASE_CLOSE_BTN.x &&
        r.y === SHOWCASE_CLOSE_BTN.y &&
        r.w === SHOWCASE_CLOSE_BTN.w &&
        r.h === SHOWCASE_CLOSE_BTN.h &&
        r.color === 0x38bdf8,
    );
    const closeTopTrim = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SHOWCASE_CLOSE_BTN.x &&
        r.y === SHOWCASE_CLOSE_BTN.y &&
        r.w === SHOWCASE_CLOSE_BTN.w &&
        r.h === 2 &&
        r.color === 0x38bdf8,
    );
    expect(closeWash).toBeDefined();
    expect(closeTopTrim).toBeDefined();
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.fillPathCalls).toBe(0);
    expect(s.overlayGfx.strokePathCalls).toBe(0);
    expect(s.overlayGfx.fillCircleCalls).toBe(0);
    expect(s.overlayGfx.arcCalls).toBe(0);
    const pressedCloseBg = blendHex(
      closeWash!.color,
      closeWash!.alpha,
      ARMORY_SHOWCASE_COLORS.closeFill,
    );
    expect(contrastRatio(ARMORY_SHOWCASE_COLORS.closeText, pressedCloseBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(closeTopTrim!.color, pressedCloseBg)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatio(closeTopTrim!.color, ARMORY_SHOWCASE_COLORS.modalChassis),
    ).toBeGreaterThanOrEqual(3.0);

    // Drag Finger #20 UP into SHOWCASE_LANE_RECT -> cancels button press, removes highlight, NEVER hijacks aim!
    s.input.emit('pointermove', makePointer(20, laneRightX, laneMidY, true, true, 20));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.touchShowcaseAimPointerId).toBeNull();
    expect(scene.getTurretShowcaseState().aimAngle).toBeCloseTo(aimBeforeClosePress, 5);
    s.renderOverlays();
    expect(
      s.overlayGfx.fillRects.some(
        (r) =>
          r.x === SHOWCASE_CLOSE_BTN.x &&
          r.y === SHOWCASE_CLOSE_BTN.y &&
          r.w === SHOWCASE_CLOSE_BTN.w &&
          r.h === SHOWCASE_CLOSE_BTN.h &&
          r.color === 0x38bdf8,
      ),
    ).toBe(false);
    // Even dragging back onto SHOWCASE_CLOSE_BTN after >28px swipe & releasing MUST NOT close Showcase!
    s.input.emit('pointermove', makePointer(20, closeCx, closeCy, true, true, 20));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(20, closeCx, closeCy, true, false, 20));
    expect(scene.getTurretShowcaseState().open).toBe(true);
    expect(s.touchArmoryDownPointerId).toBeNull();

    // 4. Pressing SHOWCASE_LAUNCH_BTN renders depressed amber/crimson CTA tactile highlight (0-earcut, WCAG >= 3.0:1 / >= 4.5:1)
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(22, launchCx, launchCy, true, true, 22));
    expect(s.touchArmoryPressedTargetId).toBe('showcase_launch');
    s.renderOverlays();
    const launchWash = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SHOWCASE_LAUNCH_BTN.x &&
        r.y === SHOWCASE_LAUNCH_BTN.y &&
        r.w === SHOWCASE_LAUNCH_BTN.w &&
        r.h === SHOWCASE_LAUNCH_BTN.h &&
        r.color === 0x0b0e14,
    );
    const launchTopTrim = s.overlayGfx.fillRects.find(
      (r) =>
        r.x === SHOWCASE_LAUNCH_BTN.x &&
        r.y === SHOWCASE_LAUNCH_BTN.y &&
        r.w === SHOWCASE_LAUNCH_BTN.w &&
        r.h === 2 &&
        r.color === 0xffffff,
    );
    expect(launchWash).toBeDefined();
    expect(launchTopTrim).toBeDefined();
    const depressedShowcaseAmber = blendHex(
      launchWash!.color,
      launchWash!.alpha,
      ARMORY_SHOWCASE_COLORS.launchFill,
    );
    expect(
      contrastRatio(ARMORY_SHOWCASE_COLORS.launchText, depressedShowcaseAmber),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(launchTopTrim!.color, depressedShowcaseAmber)).toBeGreaterThanOrEqual(3.0);
    expect(
      contrastRatio(launchTopTrim!.color, ARMORY_SHOWCASE_COLORS.modalChassis),
    ).toBeGreaterThanOrEqual(3.0);
    s.input.emit('pointercancel', makePointer(22, launchCx, launchCy, true, false, 22));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.sim).toBe(simBefore);

    // 5. Clean touch tap on SHOWCASE_CLOSE_BTN closes Showcase and clears all Showcase touch state!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(23, closeCx, closeCy, true, true, 23));
    expect(s.touchArmoryPressedTargetId).toBe('showcase_close');
    s.input.emit('pointerup', makePointer(23, closeCx, closeCy, true, false, 23));
    expect(scene.getTurretShowcaseState().open).toBe(false);
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.touchShowcaseAimPointerId).toBeNull();
    expect(s.armoryOpen).toBe(true);

    s.events.emit('shutdown');
  });

  it('42. [Wave-11 BUG-1] Normal Armory, Settlement (normal & ?cards=all), and Upgrade handlePointerMove permanently cancel >28px swipe-off-and-back AND recover cleanly from dropped pointerup (!isDown)', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 250,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Normal Armory: swipe >28px away from locked turret/bonus & drift back within 28px MUST NOT spend Ash!
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    const ashBeforeSwipe = scene.getMetaStore().getState().ash;
    // Touch down on 壁垒补强 bonus slot (147, 634, cost 20)
    s.input.emit('pointerdown', makePointer(1, 147, 634, true, true, 1));
    expect(s.touchArmoryDownPointerId).toBe(1);
    expect(s.touchArmoryDownTargetId).toBe('bonus:0');
    expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
    // Swipe 60px right (> 28px threshold) -> permanently disarms touchArmoryDownTargetId & clears highlight!
    s.input.emit('pointermove', makePointer(1, 207, 634, true, true, 1));
    expect(s.touchArmoryDownTargetId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    // Drift back onto (147, 634) & lift -> MUST NOT spend Ash!
    s.input.emit('pointermove', makePointer(1, 147, 634, true, true, 1));
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(1, 147, 634, true, false, 1));
    expect(scene.getMetaStore().getState().ash).toBe(ashBeforeSwipe);
    expect(s.touchArmoryDownPointerId).toBeNull();

    // 1a. Small jitter (<= 28px) out of tile edge & back onto tile STILL preserves press highlight & confirms cleanly!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(4, 147, 608, true, true, 4));
    expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
    s.input.emit('pointermove', makePointer(4, 147, 594, true, true, 4)); // 14px <= 28px into gap above tile
    expect(s.touchArmoryDownTargetId).toBe('bonus:0');
    expect(s.touchArmoryPressedTargetId).toBeNull();
    s.input.emit('pointermove', makePointer(4, 147, 608, true, true, 4)); // back onto tile within 28px
    expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
    s.input.emit('pointercancel', makePointer(4, 147, 608, true, false, 4));
    expect(scene.getMetaStore().getState().ash).toBe(ashBeforeSwipe);

    // 1b. Normal Armory dropped pointerup (!isDown on pointermove) MUST clear touchArmoryDownPointerId AND release
    //     pointerId from touchTracker / activePointerIds (no touch soft-lock AND no permanent hybrid mouse lockout!)
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(2, 147, 634, true, true, 2));
    expect(s.touchArmoryDownPointerId).toBe(2);
    expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
    expect(s.touchTracker.isUiPointerCaptured(2)).toBe(true);
    s.input.emit('pointermove', makePointer(2, 147, 634, true, false, 2)); // dropped pointerup -> isDown=false!
    expect(s.touchArmoryDownPointerId).toBeNull();
    expect(s.touchArmoryDownTargetId).toBeNull();
    expect(s.touchArmoryPressedTargetId).toBeNull();
    expect(s.touchTracker.hasActiveTouchPointer()).toBe(false);
    expect(s.touchTracker.isUiPointerCaptured(2)).toBe(false);
    // Hybrid mouse exit works cleanly after quiet window (no leaked activeTouchPointerIds!)
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 270, 420, false, false, 90));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    // Incrementing pointerId=3 (Android/iOS) immediately succeeds without soft-lock!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(3, 147, 634, true, true, 3));
    expect(s.touchArmoryDownPointerId).toBe(3);
    s.input.emit('pointerup', makePointer(3, 147, 634, true, false, 3));
    expect(scene.getMetaStore().getState().ash).toBe(ashBeforeSwipe - 20);
    (s as unknown as { closeArmoryResumeRun: (fromPointer?: boolean) => void }).closeArmoryResumeRun(false);
    expect(s.armoryOpen).toBe(false);

    // 2. Upgrade modal: dropped pointerup (!isDown on pointermove) clears touchUpgradeDownPointerId & touchTracker,
    //    prevents autonomous 320ms long-press detail popup, and keeps combat mouse input alive after card pick!
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'chassis-kill-vent', name: '杀烬急冷', category: '炮体改造', summary: '击杀排热', kind: 'rule_card' },
      { id: 'ballistics-ricochet-edge', name: '跳弹刃', category: '弹道附加', summary: '护栏跳弹', kind: 'rule_card' },
      { id: 'survival-redline-adrenaline', name: '红线肾上腺', category: '生存', summary: '红线增伤', kind: 'rule_card' },
    ];
    s.enterUpgradePhase();
    advanceMs(scene, 520, 50);
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(11, 270, 280, true, true, 11));
    expect(s.touchUpgradeDownPointerId).toBe(11);
    expect(s.touchUpgradePressedCardIdx).toBe(0);
    expect(s.touchTracker.isUiPointerCaptured(11)).toBe(true);
    s.input.emit('pointermove', makePointer(11, 270, 280, true, false, 11)); // dropped pointerup -> isDown=false!
    expect(s.touchUpgradeDownPointerId).toBeNull();
    expect(s.touchUpgradePressedCardIdx).toBe(-1);
    expect(s.touchTracker.hasActiveTouchPointer()).toBe(false);
    expect(s.touchTracker.isUiPointerCaptured(11)).toBe(false);
    nowClockMs += 400; // past 320ms long-press threshold
    scene.update(nowClockMs, 16.67);
    expect(s.touchUpgradeDetailIndex).toBe(-1); // MUST NOT autonomously pop detail panel!
    // Incrementing pointerId=12 picks card 0 cleanly, and returning to combat allows mouse exit without lockout!
    s.input.emit('pointerdown', makePointer(12, 270, 280, true, true, 12));
    s.input.emit('pointerup', makePointer(12, 270, 280, true, false, 12));
    expect(s.pendingCardIndex).toBe(0);
    s.sim.phase = 'combat';
    s.pendingCardIndex = null;
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 270, 420, false, false, 91));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);

    // 3. Normal Settlement: swipe >28px away from CTA or Quick Restart & drift back MUST NOT trigger;
    //    dropped pointerup (!isDown) MUST clear touchSettlementDownPointerId so incrementing pointerId works!
    s.sim.phase = 'defeat';
    s.consumeSimEvents([{ type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 100, score: 1200 }]);
    advanceMs(scene, 360, 60);
    const simBeforeSettlement = s.sim;

    // 3a. CTA swipe-off-and-back
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(21, 270, 580, true, true, 21));
    expect(s.touchSettlementDownTargetId).toBe('cta');
    expect(s.touchSettlementPressedTargetId).toBe('cta');
    s.input.emit('pointermove', makePointer(21, 330, 580, true, true, 21)); // +60px > 28px
    expect(s.touchSettlementDownTargetId).toBeNull();
    expect(s.touchSettlementPressedTargetId).toBeNull();
    s.input.emit('pointermove', makePointer(21, 270, 580, true, true, 21));
    expect(s.touchSettlementPressedTargetId).toBeNull();
    s.input.emit('pointerup', makePointer(21, 270, 580, true, false, 21));
    expect(s.armoryOpen).toBe(false);
    expect(s.touchSettlementDownPointerId).toBeNull();

    // 3b. Quick Restart swipe-off-and-back
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(22, 270, 650, true, true, 22));
    expect(s.touchSettlementDownTargetId).toBe('restart');
    s.input.emit('pointermove', makePointer(22, 330, 650, true, true, 22)); // +60px > 28px
    expect(s.touchSettlementDownTargetId).toBeNull();
    expect(s.touchSettlementPressedTargetId).toBeNull();
    s.input.emit('pointermove', makePointer(22, 270, 650, true, true, 22));
    s.input.emit('pointerup', makePointer(22, 270, 650, true, false, 22));
    expect(s.sim).toBe(simBeforeSettlement);

    // 3c. Settlement dropped pointerup (!isDown) releases touchTracker & recovers cleanly for incrementing pointerId=24 & mouse exit!
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(23, 270, 580, true, true, 23));
    expect(s.touchSettlementDownPointerId).toBe(23);
    expect(s.touchTracker.isUiPointerCaptured(23)).toBe(true);
    s.input.emit('pointermove', makePointer(23, 270, 580, true, false, 23));
    expect(s.touchSettlementDownPointerId).toBeNull();
    expect(s.touchSettlementPressedTargetId).toBeNull();
    expect(s.touchTracker.hasActiveTouchPointer()).toBe(false);
    expect(s.touchTracker.isUiPointerCaptured(23)).toBe(false);
    nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
    s.input.emit('pointermove', makePointer(0, 270, 420, false, false, 92));
    expect(s.touchTracker.isTouchModeActive()).toBe(false);
    nowClockMs += 40;
    s.input.emit('pointerdown', makePointer(24, 270, 580, true, true, 24));
    s.input.emit('pointerup', makePointer(24, 270, 580, true, false, 24));
    expect(s.armoryOpen).toBe(true);
    s.events.emit('shutdown');

    // 4. ?cards=all Settlement: swipe-off-and-back MUST NOT restart; dropped pointerup (!isDown) MUST NOT soft-lock!
    const winLoc = (globalThis as unknown as { window: { location: { search: string } } }).window.location;
    const prevSearch = winLoc.search;
    winLoc.search = '?cards=all';
    const devScene = new AshtideScene();
    try {
      devScene.create();
      const sDev = devScene as unknown as SceneTestAccess;
      sDev.sim.phase = 'defeat';
      sDev.consumeSimEvents([{ type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 3, kills: 60, score: 800 }]);
      advanceMs(devScene, 360, 60);
      const devSimBefore = sDev.sim;

      // Swipe >28px & back -> MUST NOT restart
      nowClockMs += 40;
      sDev.input.emit('pointerdown', makePointer(31, 270, 500, true, true, 31));
      expect(sDev.touchSettlementDownTargetId).toBe('restart');
      sDev.input.emit('pointermove', makePointer(31, 330, 500, true, true, 31));
      expect(sDev.touchSettlementDownTargetId).toBeNull();
      sDev.input.emit('pointermove', makePointer(31, 270, 500, true, true, 31));
      sDev.input.emit('pointerup', makePointer(31, 270, 500, true, false, 31));
      expect(sDev.sim).toBe(devSimBefore);

      // Dropped pointerup (!isDown) -> clears touchTracker cleanly so incrementing pid=33 & mouse exit both work!
      nowClockMs += 40;
      sDev.input.emit('pointerdown', makePointer(32, 270, 500, true, true, 32));
      expect(sDev.touchSettlementDownPointerId).toBe(32);
      expect(sDev.touchTracker.isUiPointerCaptured(32)).toBe(true);
      sDev.input.emit('pointermove', makePointer(32, 270, 500, true, false, 32));
      expect(sDev.touchSettlementDownPointerId).toBeNull();
      expect(sDev.touchTracker.hasActiveTouchPointer()).toBe(false);
      expect(sDev.touchTracker.isUiPointerCaptured(32)).toBe(false);
      nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      sDev.input.emit('pointermove', makePointer(0, 270, 420, false, false, 93));
      expect(sDev.touchTracker.isTouchModeActive()).toBe(false);
      nowClockMs += 40;
      sDev.input.emit('pointerdown', makePointer(33, 270, 500, true, true, 33));
      sDev.input.emit('pointerup', makePointer(33, 270, 500, true, false, 33));
      expect(sDev.sim).not.toBe(devSimBefore);
      sDev.events.emit('shutdown');
    } finally {
      winLoc.search = prevSearch;
    }
  });

  it('Pre-Tide-3 Thermal Cooldown Rescue: activates on Tide 2 high-heat/overheat after Step 1-3, respects banner/upgrade/veteran guards, and resolves via Q downshift or touch cool pad', () => {
    // 1. Desktop new-player flow: Tide 1 Step 1 -> upshift Tier 2 -> Step 3 card pick -> Tide 2 near-overheat -> overheat -> Q downshift
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Clear initial tide banner and complete Step 1 (aim + hit)
    s.bannerTimerMs = 0;
    s.sim.ashers.length = 0;
    scene.update(200, 16.67);
    s.onboardingFlow.recordAimMove(200, 460);
    s.onboardingFlow.recordAimMove(270, 460);
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 270,
        y: 300,
        damage: 15,
        hpDamage: 15,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0,
        isCrit: false,
        angle: -Math.PI / 2,
      },
    ]);
    expect(s.onboardingFlow.getStep()).toBe('throttle_redline');

    // Upshift Tier 1 -> Tier 2 (completes Step 2 without mastering cooldown)
    s.sim.turret.throttleTier = 2;
    s.consumeSimEvents([{ type: 'throttle_change', tick: 20, tier: 2, prevTier: 1 }]);
    expect(s.onboardingFlow.getStep()).toBe('pick_card');

    // Pick card on Tide 1 -> Step 3 completes locally (MetaStore subscribe echoes completed=true)
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.consumeSimEvents([
      { type: 'upgrade_picked', tick: 30, cardId: 'c1', cardName: '测试卡', tide: 2 },
    ]);
    expect(s.onboardingFlow.isCompleted()).toBe(true);
    // Card-pick banner ('bannerTimerMs > 0') MUST defer thermal rescue without activating, burning episode budget, or leaking throttle bracket
    s.sim.turret.throttleTier = 3;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
    s.sim.turret.overheated = false;
    s.bannerTimerMs = 1200;
    scene.update(400, 16.67);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === DEFAULT_THROTTLE_HIGHLIGHT_RECT.x &&
          r.y === DEFAULT_THROTTLE_HIGHLIGHT_RECT.y &&
          r.w === DEFAULT_THROTTLE_HIGHLIGHT_RECT.w,
      ),
    ).toBe(false);

    // Clear bannerTimerMs -> while '✓ 上手完成' toast is showing, thermal rescue MUST stay deferred without leaking amber bracket
    s.bannerTimerMs = 0;
    s.sim.turret.throttleTier = 3;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
    scene.update(450, 50);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('✓ 上手完成');
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === DEFAULT_THROTTLE_HIGHLIGHT_RECT.x &&
          r.y === DEFAULT_THROTTLE_HIGHLIGHT_RECT.y &&
          r.w === DEFAULT_THROTTLE_HIGHLIGHT_RECT.w,
      ),
    ).toBe(false);

    // Drain '✓ 上手完成' toast -> Tide 2 near-overheat prompt + throttle highlight bracket activate cleanly
    for (let f = 0; f < 30; f += 1) {
      s.sim.turret.throttleTier = 3;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(500 + f * 50, 50);
    }
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('降温');
    expect(s.onboardingPromptLabel.visible).toBe(true);
    expect(s.onboardingPromptLabel.text).toBe('即将过热 · 按Q降省热档或空格散热');
    expect(
      s.hudGfx.fillRects.some(
        (r) =>
          r.x === DEFAULT_THROTTLE_HIGHLIGHT_RECT.x &&
          r.y === DEFAULT_THROTTLE_HIGHLIGHT_RECT.y &&
          r.w === DEFAULT_THROTTLE_HIGHLIGHT_RECT.w,
      ),
    ).toBe(true);

    // Escalate to overheat lockout -> prompt switches in-place to overheat wording
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    scene.update(2500, 16.67);
    expect(s.onboardingStepTagLabel.text).toBe('降温');
    expect(s.onboardingPromptLabel.text).toBe('过热锁死 · 按Q降省热档防再锁');

    // First Q press (Tier 3 -> Tier 2, still overheat-prone) MUST keep rescue active
    s.keysByCode.get(81)?.emit('down', {}, { repeat: false });
    scene.update(2520, 20);
    expect(s.sim.turret.throttleTier).toBe(2);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.onboardingPromptLabel.visible).toBe(true);

    // Second Q press (Tier 2 -> Tier 1 '标准') resolves rescue with truthful Tier-1 confirm copy and single left-pill checkmark
    s.keysByCode.get(81)?.emit('down', {}, { repeat: false });
    scene.update(2540, 20);
    expect(s.sim.turret.throttleTier).toBe(1);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);
    expect(s.onboardingStepTagLabel.text).toBe('✓');
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('控温生效 · 再降省热档可边打边冷');
    s.events.emit('shutdown');

    // 2. Touch cool-pad hold (>= 250ms) + upgrade phase clearing + Tier-0 overheat guard
    const touchScene = new AshtideScene();
    touchScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    touchScene.create();
    const ts = touchScene as unknown as SceneTestAccess;
    ts.bannerTimerMs = 0;
    ts.sim.ashers.length = 0;
    ts.sim.tide = 2;
    ts.sim.phase = 'combat';
    ts.input.emit('pointerdown', makePointer(1, 200, 480, true, true));
    ts.input.emit('pointerup', makePointer(1, 200, 480, true, false));
    // Tier 0 overheat must NOT show impossible downshift instruction
    ts.sim.turret.throttleTier = 0;
    ts.sim.turret.heat = ts.sim.turret.spec.maxHeat;
    ts.sim.turret.overheated = true;
    touchScene.update(180, 16.67);
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(ts.onboardingPromptLabel.visible).toBe(false);

    ts.sim.turret.throttleTier = 2;
    ts.sim.turret.heat = ts.sim.turret.spec.maxHeat * 0.91;
    ts.sim.turret.overheated = false;
    touchScene.update(200, 16.67);
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(ts.onboardingStepTagLabel.text).toBe('降温');
    expect(ts.onboardingPromptLabel.text).toBe('即将过热 · 点-降档或按住右侧散热');

    // Switching to upgrade phase immediately hides & clears rescue
    ts.sim.phase = 'upgrade';
    touchScene.update(230, 16.67);
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(false);

    // Return to Tide 2 combat, re-trigger rescue (Episode 2), then hold touch cool pad >= 250ms
    ts.sim.phase = 'combat';
    ts.sim.turret.throttleTier = 2;
    ts.sim.turret.heat = ts.sim.turret.spec.maxHeat * 0.9;
    ts.sim.turret.overheated = false;
    touchScene.update(260, 16.67);
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(true);

    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    ts.input.emit('pointerdown', makePointer(2, coolX, coolY, true, true));
    for (let f = 0; f < 6; f += 1) {
      ts.sim.turret.heat = ts.sim.turret.spec.maxHeat * 0.8;
      ts.sim.turret.overheated = false;
      touchScene.update(300 + f * 50, 50);
    }
    ts.input.emit('pointerup', makePointer(2, coolX, coolY, true, false));
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(ts.onboardingStepTagLabel.text).toBe('✓');
    expect(ts.onboardingConfirmLabel.visible).toBe(true);
    expect(ts.onboardingConfirmLabel.text).toBe('控温生效 · 停火可快冷');
    ts.events.emit('shutdown');

    // 3. Veteran save (completed=true) and external syncExternalProgress({ completed: true }) never show rescue
    const veteranScene = new AshtideScene();
    veteranScene.getMetaStore().resetForTesting({
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    veteranScene.create();
    const vs = veteranScene as unknown as SceneTestAccess;
    vs.bannerTimerMs = 0;
    vs.sim.tide = 2;
    vs.sim.phase = 'combat';
    vs.sim.turret.throttleTier = 2;
    vs.sim.turret.heat = vs.sim.turret.spec.maxHeat;
    vs.sim.turret.overheated = true;
    veteranScene.update(200, 16.67);
    expect(vs.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(vs.onboardingPromptLabel.visible).toBe(false);
    vs.events.emit('shutdown');

    const syncedScene = new AshtideScene();
    syncedScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    syncedScene.create();
    const ss = syncedScene as unknown as SceneTestAccess;
    ss.bannerTimerMs = 0;
    expect(ss.onboardingFlow.syncExternalProgress({ completed: true })).toBe(true);
    ss.sim.tide = 2;
    ss.sim.phase = 'combat';
    ss.sim.turret.throttleTier = 2;
    ss.sim.turret.heat = ss.sim.turret.spec.maxHeat;
    ss.sim.turret.overheated = true;
    syncedScene.update(200, 16.67);
    expect(ss.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(ss.onboardingPromptLabel.visible).toBe(false);
    ss.events.emit('shutdown');
  });

  it('R1-B audit repro: Tide 1 double-overheat leaves Tide 2 mobile rescue armed, touch [-] resolves with confirm toast, and telemetry exposes live onboarding state', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Enter touch mode & complete Step 1 + Step 2 upshift on Tide 1
    s.bannerTimerMs = 0;
    s.sim.ashers.length = 0;
    s.input.emit('pointerdown', makePointer(1, 180, 480, true, true));
    s.input.emit('pointermove', makePointer(1, 260, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 260, 480, true, false));
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 260,
        y: 300,
        damage: 18,
        hpDamage: 18,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0,
        isCrit: false,
        angle: -Math.PI / 2,
      },
    ]);
    s.sim.turret.throttleTier = 2;
    s.consumeSimEvents([{ type: 'throttle_change', tick: 20, tier: 2, prevTier: 1 }]);
    // Drain Step-2 confirm toast during Tide 1
    for (let f = 0; f < 30; f += 1) {
      scene.update(100 + f * 50, 50);
    }

    // Two full overheat cycles during Tide 1 must NOT burn Tide 2-3 rescue budget
    for (let cycle = 0; cycle < 2; cycle += 1) {
      s.sim.tide = 1;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(2000 + cycle * 400, 16.67);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);

      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      scene.update(2100 + cycle * 400, 16.67);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);

      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.3;
      s.sim.turret.overheated = false;
      scene.update(2200 + cycle * 400, 16.67);
    }

    // Non-combat downshift during upgrade must NOT mark cooldown mastered
    s.sim.phase = 'upgrade';
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.sim.turret.throttleTier = 1;
    s.consumeSimEvents([{ type: 'throttle_change', tick: 50, tier: 1, prevTier: 2 }]);
    s.sim.turret.throttleTier = 2;

    // Pick card -> enter Tide 2 -> overheat immediately while '✓ 上手完成' is still active (bannerTimerMs=0)
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.consumeSimEvents([
      { type: 'upgrade_picked', tick: 60, cardId: 'c1', cardName: '测试卡', tide: 2 },
    ]);
    s.bannerTimerMs = 0;
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.sim.turret.overheated = true;
    scene.update(3200, 16.67);

    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.text).toBe('降温');
    expect(s.onboardingPromptLabel.visible).toBe(true);
    expect(s.onboardingPromptLabel.text).toBe('过热锁死 · 点-降省热档防再锁');

    // Telemetry must accurately expose live onboarding rescue state
    const teleBefore = (
      window as unknown as {
        __ashtideTelemetry?: () => {
          onboarding?: {
            thermalRescueActive: boolean;
            stepTag: string;
            promptVisible: boolean;
            promptText: string;
            confirmVisible: boolean;
            confirmText: string;
          };
        };
      }
    ).__ashtideTelemetry?.();
    expect(teleBefore?.onboarding?.thermalRescueActive).toBe(true);
    expect(teleBefore?.onboarding?.stepTag).toBe('降温');
    expect(teleBefore?.onboarding?.promptVisible).toBe(true);
    expect(teleBefore?.onboarding?.promptText).toBe('过热锁死 · 点-降省热档防再锁');

    // Tap mobile bottom-bar [-] button -> shifts Tier 2 -> Tier 1 and shows confirm toast!
    s.input.emit('pointerdown', makePointer(2, 269, 933, true, true));
    s.input.emit('pointerup', makePointer(2, 269, 933, true, false));
    scene.update(3250, 20);
    expect(s.sim.turret.throttleTier).toBe(1);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('控温生效 · 再降省热档可边打边冷');

    const teleAfter = (
      window as unknown as {
        __ashtideTelemetry?: () => {
          onboarding?: {
            thermalRescueActive: boolean;
            confirmVisible: boolean;
            confirmText: string;
          };
        };
      }
    ).__ashtideTelemetry?.();
    expect(teleAfter?.onboarding?.thermalRescueActive).toBe(false);
    expect(teleAfter?.onboarding?.confirmVisible).toBe(true);
    expect(teleAfter?.onboarding?.confirmText).toBe('控温生效 · 再降省热档可边打边冷');

    // Second tap on [-] (Tier 1 -> Tier 0) updates confirm toast truthfully to Tier-0 copy
    s.input.emit('pointerdown', makePointer(3, 269, 933, true, true));
    s.input.emit('pointerup', makePointer(3, 269, 933, true, false));
    scene.update(3280, 20);
    expect(s.sim.turret.throttleTier).toBe(0);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('控温生效 · 省热档可边打边冷');
    s.events.emit('shutdown');
  });

  it('44. [R2-A T1 Teaching Draft] AshtideScene enables enableOnboardingT1Draft only on fresh save (completed=false & pickedCard=false), disables once pickedCard/completed is true, and disables in ?cards=all / ?tide= / ?stress= dev modes', () => {
    const win = window as unknown as {
      location: { search: string };
      localStorage: StorageLike;
    };
    const trapSet = new Set<string>(ONBOARDING_T1_TRAP_CARD_IDS);

    // 1. Fresh save (default empty storage: completed=false, pickedCard=false) -> enabled + T1 rolls 1 per teaching bucket
    const freshScene = new AshtideScene();
    freshScene.create();
    const fresh = freshScene as unknown as SceneTestAccess;
    expect(fresh.sim.enableOnboardingT1Draft).toBe(true);

    const choices = rollUpgradeChoices(fresh.sim, 3);
    expect(choices.length).toBe(3);
    const bucketHits = choices.map((c) =>
      ONBOARDING_T1_TEACHING_BUCKETS.findIndex((b) => b.includes(c.id)),
    );
    expect([...bucketHits].sort((a, b) => a - b)).toEqual([0, 1, 2]);
    for (const c of choices) {
      expect(trapSet.has(c.id)).toBe(false);
    }

    // Picking a card in Run 1 persists pickedCard=true -> subsequent startNewRun disables T1 teaching draft
    fresh.consumeSimEvents([
      { type: 'upgrade_picked', tick: 120, tide: 1, cardId: choices[0]!.id, cardName: choices[0]!.name, choiceIndex: 0 },
    ]);
    expect(freshScene.getMetaStore().getState().onboarding.pickedCard).toBe(true);
    fresh.startNewRun(20261209);
    expect(fresh.sim.enableOnboardingT1Draft).toBeUndefined();
    expect('enableOnboardingT1Draft' in fresh.sim).toBe(false);
    fresh.events.emit('shutdown');

    // 2. Existing save with pickedCard: true (even when completed: false) -> disabled
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: true },
      }),
    );
    const pickedScene = new AshtideScene();
    pickedScene.create();
    const picked = pickedScene as unknown as SceneTestAccess;
    expect(picked.sim.enableOnboardingT1Draft).toBeUndefined();
    expect('enableOnboardingT1Draft' in picked.sim).toBe(false);
    picked.events.emit('shutdown');

    // 3. Existing save with completed: true -> disabled
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    const completedScene = new AshtideScene();
    completedScene.create();
    const completed = completedScene as unknown as SceneTestAccess;
    expect(completed.sim.enableOnboardingT1Draft).toBeUndefined();
    expect('enableOnboardingT1Draft' in completed.sim).toBe(false);
    completed.events.emit('shutdown');

    // 4. Dev / Stress query modes (?cards=all, ?cards=expansion, ?tide=5, ?turret=ridgebreaker, ?stress=100) MUST disable even on a fresh save
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const prevSearch = win.location.search;
    try {
      for (const query of [
        '?cards=all',
        '?cards=expansion',
        '?tide=5',
        '?turret=ridgebreaker',
        '?stress=100',
      ] as const) {
        win.location.search = query;
        const devScene = new AshtideScene();
        devScene.create();
        const dev = devScene as unknown as SceneTestAccess;
        expect(dev.sim.enableOnboardingT1Draft, `query ${query} must not enable T1 teaching draft`).toBeUndefined();
        expect('enableOnboardingT1Draft' in dev.sim).toBe(false);
        dev.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
    }
  });

  it('45. [R1-C Deep-Audit Repro] Real natural cooling while holding touch cool pad across 0.55/0.50 thresholds preserves cool-hold confirm toast & mastery, and NaN throttle_change tier never pollutes lastKnownThrottleTier', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // 1. Activate touch mode and trigger near_overheat on Tide 2
    s.bannerTimerMs = 0;
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.input.emit('pointerdown', makePointer(1, 200, 480, true, true));
    s.input.emit('pointerup', makePointer(1, 200, 480, true, false));
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.91;
    s.sim.turret.overheated = false;
    scene.update(100, 16.67);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

    // 2. Start holding touch cool pad at heatRatio = 0.56 (just above 0.55 early dismiss)
    // and let real 60Hz cooling drop heat naturally across BOTH 0.55 and 0.50 during the 250ms hold!
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.56;
    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    s.input.emit('pointerdown', makePointer(2, coolX, coolY, true, true));
    for (let f = 0; f < 7; f += 1) {
      scene.update(150 + f * 50, 50);
    }
    s.input.emit('pointerup', makePointer(2, coolX, coolY, true, false));

    // Heat genuinely cooled below 0.50 during the hold, yet confirm toast & mastery MUST succeed!
    expect(s.sim.turret.heat / s.sim.turret.spec.maxHeat).toBeLessThan(0.5);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('控温生效 · 停火可快冷');

    // Subsequent overheat on Tide 3 must NOT re-trigger rescue (mastery latched)
    s.sim.tide = 3;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.sim.turret.overheated = true;
    s.sim.turret.throttleTier = 2;
    scene.update(2000, 50);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);

    // 3. Non-finite ev.tier on throttle_change MUST NOT pollute lastKnownThrottleTier
    const tierProbe = s as unknown as { lastKnownThrottleTier: number | null };
    tierProbe.lastKnownThrottleTier = 2;
    s.consumeSimEvents([
      { type: 'throttle_change', tick: 200, prevTier: 2, tier: Number.NaN },
    ]);
    expect(tierProbe.lastKnownThrottleTier).toBe(2);

    s.events.emit('shutdown');
  });

  it('46. [R5-B] window.__ashtideTelemetry().onboardingFunnel tracks Run 1 milestones, T1-T3 pacing, danger cue, thermal rescue, first defeat supply, Armory conversion across monotonic session clock, and Run 2 reset', () => {
    const win = window as unknown as { localStorage: StorageLike };
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess & {
      closeArmoryAndLaunch(fromPointerClick?: boolean): void;
      handleArmoryBonusAction(entry: unknown, slotIndex: number): void;
      sessionFunnelElapsedMs: number;
    };

    const readFunnel = () => window.__ashtideTelemetry?.()?.onboardingFunnel;

    // 1. Fresh-save initialization
    const init = readFunnel();
    expect(init).toBeDefined();
    expect(init?.enabled).toBe(true);
    expect(init?.isFreshProfile).toBe(true);
    expect(init?.runIndex).toBe(1);
    expect(init?.currentRunHighestTide).toBe(1);
    expect(init?.earlyTides[0]).toEqual({
      tide: 1,
      enteredMs: 0,
      clearedMs: null,
      durationMs: null,
      hullDamageTaken: 0,
      overheats: 0,
    });
    expect(init?.firstAimMoveMs).toBeNull();

    // 2. First aim move at t = 250ms (5 frames x 50ms), plus second drag >24px for Step 1 aim displacement
    for (let i = 0; i < 5; i += 1) {
      scene.update(50 * (i + 1), 50);
    }
    s.input.emit('pointermove', makePointer(0, 310, 420, false, false));
    s.input.emit('pointermove', makePointer(0, 360, 420, false, false));
    expect(readFunnel()?.firstAimMoveMs).toBe(250);

    // 3. First hit, kill, and upshift at t = 400ms
    for (let i = 0; i < 3; i += 1) {
      scene.update(300 + 50 * i, 50);
    }
    s.sim.turret.throttleTier = 2;
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 20,
        targetId: 101,
        x: 270,
        y: 360,
        damage: 25,
        hpDamage: 25,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
      {
        type: 'kill',
        tick: 20,
        targetId: 101,
        x: 270,
        y: 360,
        radius: 14,
        kind: 'ash-crawler',
        isBoss: false,
        overkillDamage: 5,
        angle: -Math.PI / 2,
        isCrit: false,
      },
      {
        type: 'throttle_change',
        tick: 20,
        prevTier: 1,
        tier: 2,
      },
    ]);
    const afterT1Combat = readFunnel()!;
    expect(afterT1Combat.firstHitMs).toBe(400);
    expect(afterT1Combat.firstKillMs).toBe(400);
    expect(afterT1Combat.firstThrottleShiftMs).toBe(400);
    expect(afterT1Combat.firstDownshiftMs).toBeNull();

    // 4. Tide 1 clear + Rule-card draft offer & pick (t = 600 -> 700 -> 1000)
    for (let i = 0; i < 4; i += 1) {
      scene.update(450 + 50 * i, 50);
    }
    s.consumeSimEvents([{ type: 'tide_clear', tick: 60, tide: 1 }]);
    expect(readFunnel()?.earlyTides[0]).toEqual({
      tide: 1,
      enteredMs: 0,
      clearedMs: 600,
      durationMs: 600,
      hullDamageTaken: 0,
      overheats: 0,
    });

    for (let i = 0; i < 2; i += 1) {
      scene.update(650 + 50 * i, 50);
    }
    s.consumeSimEvents([
      {
        type: 'upgrade_offered',
        tick: 65,
        tide: 1,
        draftKind: 'rule_card',
        choices: [
          { id: 'chain-arc', name: '链式电弧', category: '弹道附加', summary: '测试', kind: 'rule_card' },
          { id: 'heavy-slug', name: '重铅独头', category: '炮体改造', summary: '测试', kind: 'rule_card' },
          { id: 'field-aegis', name: '壁垒护盾', category: '生存', summary: '测试', kind: 'rule_card' },
        ],
      },
    ]);
    expect(readFunnel()?.firstDraftOfferedMs).toBe(700);
    expect(readFunnel()?.firstDraftCardCount).toBe(3);
    expect(readFunnel()?.firstDraftPickedMs).toBeNull();

    for (let i = 0; i < 6; i += 1) {
      scene.update(750 + 50 * i, 50);
    }
    s.consumeSimEvents([
      {
        type: 'upgrade_picked',
        tick: 70,
        tide: 1,
        draftKind: 'rule_card',
        cardId: 'chain-arc',
        cardName: '链式电弧',
        choiceIndex: 0,
      },
      {
        type: 'tide_start',
        tick: 71,
        tide: 2,
        totalTides: 20,
        isBossTide: false,
      },
    ]);
    const afterDraft = readFunnel()!;
    expect(afterDraft.firstDraftPickedMs).toBe(1000);
    expect(afterDraft.firstDraftDecisionMs).toBe(300);
    expect(afterDraft.firstDraftPickedCardId).toBe('chain-arc');
    expect(afterDraft.currentRunHighestTide).toBe(2);
    expect(afterDraft.earlyTides[1].enteredMs).toBe(1000);

    // 5. Tide 2: wait for onboarding confirm toast (1200ms) & banner to clear naturally (26 x 50ms = 1300ms -> t = 2300ms)
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;
    for (let i = 0; i < 26; i += 1) {
      scene.update(1050 + 50 * i, 50);
    }
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.bannerTimerMs = 0;
    s.sim.ashers.push({
      id: 202,
      kind: 'cinder-dart',
      name: '烬箭',
      archetype: 'sprinter',
      x: 270,
      y: 260,
      vx: 0,
      vy: 40,
      radius: 12,
      hp: 40,
      maxHp: 40,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 40,
      contactDamage: 10,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    scene.update(2350, 50);
    const afterCue = readFunnel()!;
    expect(afterCue.earlyDangerCuesShownCount).toBe(1);
    expect(afterCue.earlyDangerCuesUniqueCount).toBe(1);
    expect(afterCue.earlyDangerCuesMask).toBe(EARLY_DANGER_CUE_BIT_CINDER_DART);
    expect(afterCue.firstEarlyDangerCueMs).toBe(2350);

    // Trigger urgent overheat lockout rescue (preempts early cue!) and record overheat event
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.sim.turret.overheated = true;
    s.consumeSimEvents([{ type: 'overheat', tick: 90, entered: true }]);
    scene.update(2400, 50);
    const afterOverheat = readFunnel()!;
    expect(afterOverheat.overheatCount).toBe(1);
    expect(afterOverheat.currentRunOverheatCount).toBe(1);
    expect(afterOverheat.firstOverheatMs).toBe(2350);
    expect(afterOverheat.thermalRescueShownCount).toBe(1);
    expect(afterOverheat.currentRunThermalRescueShownCount).toBe(1);
    expect(afterOverheat.firstThermalRescueShownMs).toBe(2400);

    // Downshift resolves thermal rescue
    s.sim.turret.throttleTier = 1;
    s.consumeSimEvents([{ type: 'throttle_change', tick: 92, prevTier: 2, tier: 1 }]);
    const afterRescueResolve = readFunnel()!;
    expect(afterRescueResolve.firstDownshiftMs).toBe(2400);
    expect(afterRescueResolve.thermalRescueResolvedCount).toBe(1);
    expect(afterRescueResolve.currentRunThermalRescueResolvedCount).toBe(1);
    expect(afterRescueResolve.firstThermalRescueResolvedMs).toBe(2400);

    // 6. Spitter hull damage & first defeat with R4-A 20-Ash supply floor
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.sim.ashers.push({
      id: 203,
      kind: 'ember-spitter',
      name: '灰吐者',
      archetype: 'spitter',
      x: 240,
      y: 300,
      vx: 0,
      vy: 0,
      radius: 15,
      hp: 50,
      maxHp: 50,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 20,
      contactDamage: 12,
      reward: 8,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 110,
        targetId: 203,
        damage: 100,
        remainingHp: 0,
        sourceX: 240,
        sourceY: 300,
        attackKind: 'spit',
      },
      {
        type: 'run_end',
        tick: 110,
        outcome: 'defeat',
        finalTide: 2,
        kills: 15,
        score: 420,
      },
    ]);
    const afterDefeat = readFunnel()!;
    expect(afterDefeat.currentRunOutcome).toBe('defeat');
    expect(afterDefeat.firstDefeatTide).toBe(2);
    expect(afterDefeat.firstDefeatElapsedMs).toBe(2400);
    expect(afterDefeat.firstDefeatOverheated).toBe(false);
    expect(afterDefeat.firstDefeatCause).toBe('spitter_chip');
    expect(afterDefeat.firstDefeatAshEarned).toBe(20);
    expect(afterDefeat.firstDefeatSupplyGranted).toBe(true);

    // 7. Settlement -> Armory -> Purchase with monotonic session clock advancing even while armoryOpen === true!
    for (let i = 0; i < 8; i += 1) {
      scene.update(2450 + 50 * i, 50);
    }
    s.openArmoryFromSettlement();
    expect(readFunnel()?.firstArmoryOpenMs).toBe(2800);

    for (let i = 0; i < 6; i += 1) {
      scene.update(2850 + 50 * i, 50);
    }
    const bonusEntry = scene.getMetaStore().getCatalogSnapshot().bonuses[0]!;
    s.handleArmoryBonusAction(bonusEntry, 0);
    const afterPurchase = readFunnel()!;
    expect(afterPurchase.firstPurchaseMs).toBe(3100);
    expect(afterPurchase.firstPurchaseItemKind).toBe('bonus');
    expect(afterPurchase.firstPurchaseItemId).toBe(bonusEntry.id);
    expect(afterPurchase.firstPurchaseCost).toBe(20);
    expect(afterPurchase.firstPurchaseAfterDefeatMs).toBe(700);

    // 8. Launch Run 2: per-run fields reset while session first* milestones stay intact
    s.closeArmoryAndLaunch();
    const run2 = readFunnel()!;
    expect(run2.runIndex).toBe(2);
    expect(run2.currentRunHighestTide).toBe(1);
    expect(run2.currentRunOutcome).toBeNull();
    expect(run2.currentRunOverheatCount).toBe(0);
    expect(run2.currentRunThermalRescueShownCount).toBe(0);
    expect(run2.currentRunThermalRescueResolvedCount).toBe(0);
    expect(run2.earlyTides[0]).toEqual({
      tide: 1,
      enteredMs: 3100,
      clearedMs: null,
      durationMs: null,
      hullDamageTaken: 0,
      overheats: 0,
    });
    expect(run2.earlyTides[1].enteredMs).toBeNull();
    // Session milestones remain preserved
    expect(run2.firstAimMoveMs).toBe(250);
    expect(run2.firstDraftPickedCardId).toBe('chain-arc');
    expect(run2.firstDefeatTide).toBe(2);
    expect(run2.firstDefeatSupplyGranted).toBe(true);
    expect(run2.firstPurchaseItemId).toBe(bonusEntry.id);
    expect(run2.firstPurchaseAfterDefeatMs).toBe(700);

    // 9. [R5-B Audit P1-3] Non-zero Tide 1 hull damage (18) + overheat (1) & Tide 2 reset + independent damage
    s.sim.ashers.length = 0;
    s.sim.turret.heat = 0;
    s.sim.turret.overheated = false;
    scene.update(3150, 50);
    scene.update(3200, 50);
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 15,
        targetId: 901,
        damage: 18,
        remainingHp: 82,
        sourceX: 270,
        sourceY: 700,
        attackKind: 'breach',
      },
      { type: 'overheat', tick: 16, entered: true },
      { type: 'tide_clear', tick: 20, tide: 1 },
    ]);
    const run2AfterT1 = readFunnel()!;
    expect(run2AfterT1.earlyTides[0]).toEqual({
      tide: 1,
      enteredMs: 3100,
      clearedMs: 3200,
      durationMs: 100,
      hullDamageTaken: 18,
      overheats: 1,
    });
    expect(run2AfterT1.currentRunOverheatCount).toBe(1);
    expect(run2AfterT1.overheatCount).toBe(2);

    // Tide 2 start resets per-tide damage & overheat accumulators cleanly before Tide 2 clear
    s.consumeSimEvents([
      { type: 'tide_start', tick: 21, tide: 2, totalTides: 20, isBossTide: false },
    ]);
    s.sim.turret.heat = 0;
    s.sim.turret.overheated = false;
    scene.update(3250, 50);
    scene.update(3300, 50);
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 28,
        targetId: 902,
        damage: 7,
        remainingHp: 75,
        sourceX: 270,
        sourceY: 700,
        attackKind: 'breach',
      },
      { type: 'tide_clear', tick: 30, tide: 2 },
    ]);
    const run2AfterT2 = readFunnel()!;
    expect(run2AfterT2.earlyTides[1]).toEqual({
      tide: 2,
      enteredMs: 3200,
      clearedMs: 3300,
      durationMs: 100,
      hullDamageTaken: 7,
      overheats: 0,
    });

    s.events.emit('shutdown');
  });

  it('47. [R5-B] Dev/stress queries disable onboardingFunnel cleanly, field_tuning does not pollute firstDraft, and returning saves track with isFreshProfile: false', () => {
    const win = window as unknown as {
      localStorage: StorageLike;
      location: { search: string };
    };
    const prevSearch = win.location.search;
    try {
      // 1. Dev / Stress modes disable funnel telemetry completely
      for (const query of ['?tide=2', '?stress=40', '?cards=all', '?turret=ridgebreaker'] as const) {
        win.localStorage.removeItem(META_SAVE_KEY);
        win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
        win.location.search = query;
        const devScene = new AshtideScene();
        devScene.create();
        const dev = devScene as unknown as SceneTestAccess;
        devScene.update(50, 50);
        dev.input.emit('pointermove', makePointer(0, 300, 400, false, false));
        dev.consumeSimEvents([
          { type: 'overheat', tick: 10, entered: true },
          { type: 'tide_clear', tick: 20, tide: 1 },
        ]);
        const snap = window.__ashtideTelemetry?.()?.onboardingFunnel;
        expect(snap?.enabled, `query ${query} must disable funnel`).toBe(false);
        expect(snap?.isFreshProfile).toBe(false);
        expect(snap?.firstAimMoveMs).toBeNull();
        expect(snap?.overheatCount).toBe(0);
        expect(snap?.earlyTides[0].enteredMs).toBeNull();
        dev.events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
    }

    // 2. Returning completed save: enabled: true, isFreshProfile: false, records aim even with onboarding completed, ignores field_tuning draft (with or without draftKind)
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        stats: { runsCompleted: 1, bestTide: 3, totalKills: 30, victories: 0 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    const retScene = new AshtideScene();
    retScene.create();
    const ret = retScene as unknown as SceneTestAccess;
    retScene.update(50, 50);
    retScene.update(100, 50);
    ret.input.emit('pointermove', makePointer(0, 330, 440, false, false));
    ret.consumeSimEvents([
      {
        type: 'upgrade_offered',
        tick: 39,
        tide: 2,
        draftKind: 'rule_card',
        choices: [],
      },
      {
        type: 'upgrade_offered',
        tick: 40,
        tide: 2,
        draftKind: 'field_tuning',
        choices: [
          { id: 'tune-a', name: '调校甲', category: '炮体改造', summary: '测试', kind: 'field_tuning' },
        ],
      },
      {
        type: 'upgrade_picked',
        tick: 41,
        tide: 2,
        draftKind: 'field_tuning',
        cardId: 'tune-a',
        cardName: '调校甲',
        choiceIndex: 0,
      },
      {
        type: 'upgrade_offered',
        tick: 42,
        tide: 2,
        choices: [
          { id: 'tune-b', name: '调校乙', category: '炮体改造', summary: '测试', kind: 'field_tuning' },
        ],
      },
      {
        type: 'upgrade_picked',
        tick: 43,
        tide: 2,
        cardId: 'tune-b',
        cardName: '调校乙',
        choiceIndex: 0,
      },
      {
        type: 'upgrade_picked',
        tick: 44,
        tide: 2,
        cardId: FIELD_TUNINGS[0]!.id,
        cardName: FIELD_TUNINGS[0]!.name,
        choiceIndex: 0,
      },
    ]);
    const retSnap = window.__ashtideTelemetry?.()?.onboardingFunnel;
    expect(retSnap?.enabled).toBe(true);
    expect(retSnap?.isFreshProfile).toBe(false);
    expect(retSnap?.firstAimMoveMs).toBe(100);
    expect(retSnap?.firstDraftOfferedMs).toBeNull();
    expect(retSnap?.firstDraftCardCount).toBe(0);
    expect(retSnap?.firstDraftPickedMs).toBeNull();
    expect(retSnap?.firstDraftPickedCardId).toBeNull();

    // Subsequent real rule_card draft records cleanly after ignored field_tuning & empty choices
    retScene.update(150, 50);
    ret.consumeSimEvents([
      {
        type: 'upgrade_offered',
        tick: 50,
        tide: 2,
        choices: [
          { id: 'chain-arc', name: '链式电弧', category: '弹道附加', summary: '测试', kind: 'rule_card' },
          { id: 'heavy-slug', name: '重铅独头', category: '炮体改造', summary: '测试', kind: 'rule_card' },
        ],
      },
      {
        type: 'upgrade_picked',
        tick: 51,
        tide: 2,
        cardId: 'chain-arc',
        cardName: '链式电弧',
        choiceIndex: 0,
      },
    ]);
    const retAfterRealDraft = window.__ashtideTelemetry?.()?.onboardingFunnel;
    expect(retAfterRealDraft?.firstDraftOfferedMs).toBe(150);
    expect(retAfterRealDraft?.firstDraftCardCount).toBe(2);
    expect(retAfterRealDraft?.firstDraftPickedMs).toBe(150);
    expect(retAfterRealDraft?.firstDraftPickedCardId).toBe('chain-arc');
    ret.events.emit('shutdown');

    // 3. Partial-progress save (onboarding incomplete, runsCompleted=0, totalAshEarned=0, but bestTide>0 / bonus upgraded) -> isFreshProfile: false
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        stats: { runsCompleted: 0, bestTide: 2, totalKills: 0, victories: 0 },
        bonusLevels: { hull_reinforce: 1, barrel_calibration: 0, cooling_manifold: 0, ash_salvage: 0 },
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    const partialScene = new AshtideScene();
    partialScene.create();
    const partialSnap = window.__ashtideTelemetry?.()?.onboardingFunnel;
    expect(partialSnap?.enabled).toBe(true);
    expect(partialSnap?.isFreshProfile).toBe(false);
    (partialScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 4. Repaired corrupt save -> enabled: true, isFreshProfile: false
    win.localStorage.setItem(META_SAVE_KEY, '{corrupt json');
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const corruptScene = new AshtideScene();
    corruptScene.create();
    const corruptSnap = window.__ashtideTelemetry?.()?.onboardingFunnel;
    expect(corruptScene.getMetaStore().getLoadStatus()).toBe('repaired_corrupt');
    expect(corruptSnap?.enabled).toBe(true);
    expect(corruptSnap?.isFreshProfile).toBe(false);
    (corruptScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 5. Storage read failure (SecurityError on getItem) -> enabled: true, isFreshProfile: false
    const origStorage = win.localStorage;
    win.localStorage = {
      getItem: () => {
        throw new Error('SecurityError: storage blocked');
      },
      setItem: () => {
        throw new Error('SecurityError: storage blocked');
      },
      removeItem: () => {
        throw new Error('SecurityError: storage blocked');
      },
    };
    try {
      const errScene = new AshtideScene();
      errScene.create();
      const errSnap = window.__ashtideTelemetry?.()?.onboardingFunnel;
      expect(errSnap?.enabled).toBe(true);
      expect(errSnap?.isFreshProfile).toBe(false);
      (errScene as unknown as SceneTestAccess).events.emit('shutdown');
    } finally {
      win.localStorage = origStorage;
    }
  });

  it('48. [Audit P1-2] openArmory() and closeArmoryResumeRun() reset manualCoolHoldMs so holding cool across Armory modal cannot accumulate false cooldown mastery', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    s.bannerTimerMs = 0;
    s.sim.ashers.length = 0;
    s.sim.tide = 2;
    s.sim.phase = 'combat';
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
    s.sim.turret.overheated = false;

    // Activate near_overheat rescue on Tide 2
    scene.update(100, 16.67);
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

    // Hold Space to accumulate 180ms (< 250ms threshold)
    const spaceKey = s.keysByCode.get(32);
    expect(spaceKey).toBeDefined();
    spaceKey!.isDown = true;
    for (let f = 0; f < 4; f += 1) {
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
      s.sim.turret.overheated = false;
      scene.update(145 + f * 45, 45);
    }
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

    // Open Armory while Space is still held -> advance paused frame -> close Armory and resume
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    scene.update(400, 50);
    s.closeArmoryResumeRun(false);
    expect(s.armoryOpen).toBe(false);

    // Holding Space for only 100ms after closing Armory (180 + 100 = 280ms if leaked!) MUST NOT falsely master cooldown
    for (let f = 0; f < 2; f += 1) {
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
      s.sim.turret.overheated = false;
      scene.update(450 + f * 50, 50);
    }
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(s.onboardingConfirmLabel.visible).toBe(false);

    // Continuing to hold for another 150ms (reaching a genuine continuous 250ms post-Armory hold) resolves cleanly
    for (let f = 0; f < 3; f += 1) {
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
      s.sim.turret.overheated = false;
      scene.update(550 + f * 50, 50);
    }
    spaceKey!.isDown = false;
    expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(s.onboardingConfirmLabel.visible).toBe(true);
    expect(s.onboardingConfirmLabel.text).toBe('控温生效 · 停火可快冷');

    s.events.emit('shutdown');
  });

  it('49. [R5-B Audit P1-1/P1-2/P1-3 & P2-2/P2-3] Stale meta store syncs before isFreshProfile latch, Armory turret/card/failure paths, manual cool-hold rescue resolution, spitter->breach cause overwrite, cleanup reset, and throttle guards', () => {
    const win = window as unknown as { localStorage: StorageLike };
    const readFunnel = () => window.__ashtideTelemetry?.()?.onboardingFunnel;

    // 1. [P1-1] getMetaStore() reads empty disk -> external veteran save written -> create() MUST sync before latching isFreshProfile!
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const staleScene = new AshtideScene();
    staleScene.getMetaStore(); // reads empty storage and caches fresh default state
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        ash: 40,
        totalAshEarned: 40,
        stats: { runsCompleted: 3, bestTide: 5, totalKills: 80, victories: 0 },
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
      }),
    );
    staleScene.create();
    const staleSnap = readFunnel()!;
    expect(staleSnap.enabled).toBe(true);
    expect(staleSnap.isFreshProfile).toBe(false);
    (staleScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 2. [P1-3(4)] Armory failures (insufficient_ash) and selecting already-unlocked turret MUST NOT record firstPurchase
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const failArmoryScene = new AshtideScene();
    failArmoryScene.getMetaStore().resetForTesting({
      ash: 10,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    failArmoryScene.create();
    const failArmory = failArmoryScene as unknown as SceneTestAccess & {
      handleArmoryTurretAction(index: number, fromPointer?: boolean): void;
      handleArmoryCardAction(entry: unknown, slotIndex: number): void;
    };
    failArmoryScene.update(50, 50);
    failArmory.openArmory(0);
    failArmory.handleArmoryTurretAction(0, false); // already selected starter turret
    failArmory.handleArmoryTurretAction(1, false); // already unlocked ridgebreaker (select only, not purchase)
    failArmory.handleArmoryTurretAction(2, false); // locked mawbore (insufficient_ash)
    const lockedCardFail = failArmoryScene
      .getMetaStore()
      .getCatalogSnapshot()
      .cards.find((c) => !c.unlocked && !c.starter)!;
    failArmory.handleArmoryCardAction(lockedCardFail, 0); // locked gated card (insufficient_ash)
    expect(readFunnel()?.firstPurchaseMs).toBeNull();
    expect(readFunnel()?.firstPurchaseItemKind).toBeNull();
    expect(readFunnel()?.firstPurchaseItemId).toBeNull();
    expect(readFunnel()?.firstPurchaseCost).toBeNull();
    failArmory.events.emit('shutdown');

    // 3. [P1-3(4)] Armory turret purchase with sufficient Ash records kind='turret', id, and cost
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const turretBuyScene = new AshtideScene();
    turretBuyScene.getMetaStore().resetForTesting({
      ash: 200,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    turretBuyScene.create();
    const turretBuy = turretBuyScene as unknown as SceneTestAccess & {
      handleArmoryTurretAction(index: number, fromPointer?: boolean): void;
    };
    turretBuyScene.update(50, 50);
    turretBuyScene.update(100, 50);
    turretBuy.openArmory(0);
    turretBuyScene.update(150, 50);
    turretBuy.handleArmoryTurretAction(1, false); // unlocks ridgebreaker (cost 80)
    const afterTurretBuy = readFunnel()!;
    expect(afterTurretBuy.firstPurchaseMs).toBe(150);
    expect(afterTurretBuy.firstPurchaseItemKind).toBe('turret');
    expect(afterTurretBuy.firstPurchaseItemId).toBe('ridgebreaker');
    expect(afterTurretBuy.firstPurchaseCost).toBe(80);
    turretBuy.events.emit('shutdown');

    // 4. [P1-3(4)] Armory card purchase with sufficient Ash records kind='card', id, and cost
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const cardBuyScene = new AshtideScene();
    cardBuyScene.getMetaStore().resetForTesting({
      ash: 200,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    cardBuyScene.create();
    const cardBuy = cardBuyScene as unknown as SceneTestAccess & {
      handleArmoryCardAction(entry: unknown, slotIndex: number): void;
    };
    cardBuyScene.update(50, 50);
    cardBuy.openArmory(0);
    cardBuyScene.update(100, 50);
    const unlockableCards = cardBuyScene
      .getMetaStore()
      .getCatalogSnapshot()
      .cards.filter((c) => !c.starter);
    const targetCard = unlockableCards[0]!;
    expect(targetCard.unlocked).toBe(false);
    cardBuy.handleArmoryCardAction(targetCard, 0);
    const afterCardBuy = readFunnel()!;
    expect(afterCardBuy.firstPurchaseMs).toBe(100);
    expect(afterCardBuy.firstPurchaseItemKind).toBe('card');
    expect(afterCardBuy.firstPurchaseItemId).toBe(targetCard.id);
    expect(afterCardBuy.firstPurchaseCost).toBe(targetCard.cost);
    cardBuy.events.emit('shutdown');

    // 5. [P1-3(5)] Manual cool-hold (recordManualCoolHold) resolves thermal rescue into funnel + spitter->breach overwrites defeat cause
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const coolScene = new AshtideScene();
    coolScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    coolScene.create();
    const cs = coolScene as unknown as SceneTestAccess;
    cs.bannerTimerMs = 0;
    cs.sim.ashers.length = 0;
    cs.sim.tide = 2;
    cs.sim.phase = 'combat';
    cs.sim.turret.throttleTier = 2;
    cs.sim.turret.heat = cs.sim.turret.spec.maxHeat * 0.92;
    cs.sim.turret.overheated = false;
    coolScene.update(50, 50);
    expect(cs.onboardingFlow.isThermalRescueActive()).toBe(true);
    expect(readFunnel()?.thermalRescueShownCount).toBe(1);
    expect(readFunnel()?.thermalRescueResolvedCount).toBe(0);
    expect(readFunnel()?.firstThermalRescueResolvedMs).toBeNull();

    // Hold touch cool pad across 250ms to resolve thermal rescue via recordManualCoolHold
    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    cs.input.emit('pointerdown', makePointer(2, coolX, coolY, true, true));
    for (let f = 0; f < 5; f += 1) {
      cs.sim.ashers.length = 0;
      cs.sim.turret.heat = cs.sim.turret.spec.maxHeat * 0.85;
      cs.sim.turret.overheated = false;
      coolScene.update(100 + f * 50, 50);
    }
    cs.input.emit('pointerup', makePointer(2, coolX, coolY, true, false));
    expect(cs.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(readFunnel()?.thermalRescueResolvedCount).toBe(1);
    expect(readFunnel()?.currentRunThermalRescueResolvedCount).toBe(1);
    expect(readFunnel()?.firstThermalRescueResolvedMs).toBe(300);

    // Spitter chip damage followed by normal breach lethal hit -> firstDefeatCause MUST be 'swarm_breach', NOT 'spitter_chip'
    cs.sim.turret.heat = 0;
    cs.sim.turret.overheated = false;
    cs.sim.ashers.push({
      id: 501,
      kind: 'ember-spitter',
      name: '灰吐者',
      archetype: 'spitter',
      x: 240,
      y: 300,
      vx: 0,
      vy: 0,
      radius: 15,
      hp: 50,
      maxHp: 50,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 20,
      contactDamage: 12,
      reward: 8,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    cs.sim.phase = 'defeat';
    cs.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 120,
        targetId: 501,
        damage: 15,
        remainingHp: 85,
        sourceX: 240,
        sourceY: 300,
        attackKind: 'spit',
      },
      {
        type: 'turret_hit',
        tick: 121,
        targetId: 502,
        damage: 85,
        remainingHp: 0,
        sourceX: 270,
        sourceY: 700,
        attackKind: 'breach',
      },
      {
        type: 'run_end',
        tick: 121,
        outcome: 'defeat',
        finalTide: 2,
        kills: 10,
        score: 250,
      },
    ]);
    const afterOverwriteDefeat = readFunnel()!;
    expect(afterOverwriteDefeat.firstDefeatOverheated).toBe(false);
    expect(afterOverwriteDefeat.firstDefeatCause).toBe('swarm_breach');
    cs.events.emit('shutdown');

    // 6. [P2-2 & P2-3] throttle_change NaN prevTier guard, updateVisualEffects phase guard, and handleSceneCleanup funnel reset
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const guardScene = new AshtideScene();
    guardScene.create();
    const gs = guardScene as unknown as SceneTestAccess & {
      lastKnownThrottleTier: number | null;
      sessionFunnelElapsedMs: number;
      funnelRunStarted: boolean;
      funnelTideHullDamage: number;
      funnelTideOverheats: number;
      funnelLastDamageWasSpitter: boolean;
      funnelPendingDraftKind: string | null;
      funnelOfferCardIdsScratch: string[];
    };

    // Malformed throttle_change with prevTier: NaN while lastKnownThrottleTier === null MUST NOT record firstThrottleShiftMs
    expect(gs.lastKnownThrottleTier).toBeNull();
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 1, prevTier: Number.NaN, tier: 1 },
    ]);
    expect(readFunnel()?.firstThrottleShiftMs).toBeNull();

    // Polling fallback in updateVisualEffects outside combat/intermission (e.g., upgrade phase) MUST NOT record throttle shift
    gs.sim.phase = 'upgrade';
    gs.sim.turret.throttleTier = 2;
    guardScene.update(50, 50);
    expect(readFunnel()?.firstThrottleShiftMs).toBeNull();

    // Returning to combat phase with a real tier change DOES record throttle shift via polling fallback
    gs.sim.phase = 'combat';
    gs.sim.turret.throttleTier = 3;
    guardScene.update(100, 50);
    expect(readFunnel()?.firstThrottleShiftMs).toBe(100);

    // Populate funnel scratch/accumulators, then emit shutdown -> handleSceneCleanup clears all 7 funnel fields
    gs.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 10,
        targetId: 601,
        damage: 14,
        remainingHp: 86,
        sourceX: 250,
        sourceY: 320,
        attackKind: 'spit',
      },
      { type: 'overheat', tick: 11, entered: true },
      {
        type: 'upgrade_offered',
        tick: 12,
        tide: 1,
        choices: [
          { id: 'tune-x', name: '调校', category: '炮体改造', summary: '测试', kind: 'field_tuning' },
        ],
      },
    ]);
    expect(gs.sessionFunnelElapsedMs).toBeGreaterThan(0);
    expect(gs.funnelRunStarted).toBe(true);
    expect(gs.funnelTideHullDamage).toBe(14);
    expect(gs.funnelTideOverheats).toBe(1);
    expect(gs.funnelLastDamageWasSpitter).toBe(true);
    expect(gs.funnelPendingDraftKind).toBe('field_tuning');
    gs.events.emit('shutdown');
    expect(gs.sessionFunnelElapsedMs).toBe(0);
    expect(gs.funnelRunStarted).toBe(false);
    expect(gs.funnelTideHullDamage).toBe(0);
    expect(gs.funnelTideOverheats).toBe(0);
    expect(gs.funnelLastDamageWasSpitter).toBe(false);
    expect(gs.funnelPendingDraftKind).toBeNull();
    expect(gs.funnelOfferCardIdsScratch.length).toBe(0);
  });

  it('50. [Audit P2-1] window blur & document visibilitychange (resetHeldInputs) reset partial manualCoolHoldMs', () => {
    const win = globalThis.window as unknown as {
      localStorage: { removeItem(k: string): void };
    };

    // (a1) window blur -> resetHeldInputs() resets partial manualCoolHoldMs
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const blurScene = new AshtideScene();
    blurScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    blurScene.create();
    const bs = blurScene as unknown as SceneTestAccess;
    bs.bannerTimerMs = 0;
    bs.sim.ashers.length = 0;
    bs.sim.tide = 2;
    bs.sim.phase = 'combat';
    bs.sim.turret.throttleTier = 2;
    bs.sim.turret.heat = bs.sim.turret.spec.maxHeat * 0.92;
    bs.sim.turret.overheated = false;
    blurScene.update(50, 50);
    expect(bs.onboardingFlow.isThermalRescueActive()).toBe(true);

    // Hold touch cool pad for 180ms (3 x 50ms + 30ms) -> partial hold, rescue stays active
    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    bs.input.emit('pointerdown', makePointer(2, coolX, coolY, true, true));
    let t = 100;
    for (const dt of [50, 50, 50, 30]) {
      bs.sim.ashers.length = 0;
      bs.sim.turret.heat = bs.sim.turret.spec.maxHeat * 0.85;
      bs.sim.turret.overheated = false;
      blurScene.update(t, dt);
      t += dt;
    }
    expect(bs.onboardingFlow.isThermalRescueActive()).toBe(true);

    // Window blur cancels held inputs & MUST immediately reset manualCoolHoldMs;
    // immediately re-holding cool pad before the next RAF frame for 100ms (2 x 50ms) MUST NOT falsely master cooldown
    emitWindowEvent('blur');
    bs.input.emit('pointerdown', makePointer(3, coolX, coolY, true, true));
    for (const dt of [50, 50]) {
      bs.sim.ashers.length = 0;
      bs.sim.turret.heat = bs.sim.turret.spec.maxHeat * 0.85;
      bs.sim.turret.overheated = false;
      blurScene.update(t, dt);
      t += dt;
    }
    expect(bs.onboardingFlow.isThermalRescueActive()).toBe(true);

    // Continuing the same hold another 150ms (total 250ms post-blur) DOES resolve & master cleanly
    for (const dt of [50, 50, 50]) {
      bs.sim.ashers.length = 0;
      bs.sim.turret.heat = bs.sim.turret.spec.maxHeat * 0.85;
      bs.sim.turret.overheated = false;
      blurScene.update(t, dt);
      t += dt;
    }
    bs.input.emit('pointerup', makePointer(3, coolX, coolY, true, false));
    expect(bs.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(
      bs.onboardingFlow.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: t,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmText,
    ).toBe('控温生效 · 停火可快冷');
    bs.events.emit('shutdown');

    // (a2) document visibilitychange (hidden=true) -> resetHeldInputs() also resets partial manualCoolHoldMs
    const docListeners = new Map<string, Set<() => void>>();
    const docStub = {
      hidden: false,
      addEventListener: (ev: string, fn: () => void) => {
        let set = docListeners.get(ev);
        if (!set) {
          set = new Set();
          docListeners.set(ev, set);
        }
        set.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        docListeners.get(ev)?.delete(fn);
      },
    };
    const origDocument = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = docStub;

    try {
      win.localStorage.removeItem(META_SAVE_KEY);
      win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
      const visScene = new AshtideScene();
      visScene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      visScene.create();
      const vs = visScene as unknown as SceneTestAccess;
      vs.bannerTimerMs = 0;
      vs.sim.ashers.length = 0;
      vs.sim.tide = 2;
      vs.sim.phase = 'combat';
      vs.sim.turret.throttleTier = 2;
      vs.sim.turret.heat = vs.sim.turret.spec.maxHeat * 0.92;
      vs.sim.turret.overheated = false;
      visScene.update(50, 50);
      expect(vs.onboardingFlow.isThermalRescueActive()).toBe(true);

      vs.input.emit('pointerdown', makePointer(4, coolX, coolY, true, true));
      let vt = 100;
      for (const dt of [50, 50, 50, 30]) {
        vs.sim.ashers.length = 0;
        vs.sim.turret.heat = vs.sim.turret.spec.maxHeat * 0.85;
        vs.sim.turret.overheated = false;
        visScene.update(vt, dt);
        vt += dt;
      }
      expect(vs.onboardingFlow.isThermalRescueActive()).toBe(true);

      docStub.hidden = true;
      for (const fn of [...(docListeners.get('visibilitychange') ?? [])]) {
        fn();
      }
      docStub.hidden = false;
      vs.input.emit('pointerdown', makePointer(5, coolX, coolY, true, true));
      for (const dt of [50, 50]) {
        vs.sim.ashers.length = 0;
        vs.sim.turret.heat = vs.sim.turret.spec.maxHeat * 0.85;
        vs.sim.turret.overheated = false;
        visScene.update(vt, dt);
        vt += dt;
      }
      expect(vs.onboardingFlow.isThermalRescueActive()).toBe(true);
      for (const dt of [50, 50, 50]) {
        vs.sim.ashers.length = 0;
        vs.sim.turret.heat = vs.sim.turret.spec.maxHeat * 0.85;
        vs.sim.turret.overheated = false;
        visScene.update(vt, dt);
        vt += dt;
      }
      vs.input.emit('pointerup', makePointer(5, coolX, coolY, true, false));
      expect(vs.onboardingFlow.isThermalRescueActive()).toBe(false);
      vs.events.emit('shutdown');
    } finally {
      if (origDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = origDocument;
      }
    }
  });

  it('51. [Audit P2-2] malformed throttle_change & non-live phase polling fallback do not flip onboardingFlow shiftedThrottle or flush to MetaStore', () => {
    const win = globalThis.window as unknown as {
      localStorage: { removeItem(k: string): void };
    };

    // (b) Malformed throttle_change & non-live phase polling fallback MUST NOT flip onboardingFlow shiftedThrottle or persist to MetaStore
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const guardScene = new AshtideScene();
    guardScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    guardScene.create();
    const gs = guardScene as unknown as SceneTestAccess & {
      lastKnownThrottleTier: number | null;
    };
    expect(gs.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(guardScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(false);
    expect(gs.lastKnownThrottleTier).toBeNull();

    // 1. Malformed throttle_change with prevTier: NaN while lastKnownThrottleTier === null
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 1, prevTier: Number.NaN, tier: 1 },
    ]);
    expect(gs.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(guardScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(false);

    // 2. Same-tier no-op and non-finite tier throttle_change events
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 2, prevTier: 1, tier: 1 },
      { type: 'throttle_change', tick: 3, prevTier: 1, tier: Number.NaN },
    ]);
    expect(gs.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(guardScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(false);

    // 3. throttle_change event during non-live phase ('upgrade')
    gs.sim.phase = 'upgrade';
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 4, prevTier: 1, tier: 2 },
    ]);
    expect(gs.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(guardScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(false);

    // 4. Polling fallback in updateVisualEffects during sim.phase === 'upgrade'
    gs.sim.phase = 'upgrade';
    gs.sim.turret.throttleTier = 3;
    guardScene.update(50, 50);
    expect(gs.onboardingFlow.getStep()).toBe('throttle_redline');
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(guardScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(false);

    // 5. Real throttle shift in combat phase DOES complete Step 2 cleanly & persists to MetaStore
    gs.sim.phase = 'combat';
    gs.sim.turret.throttleTier = 2;
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 5, prevTier: 3, tier: 2 },
    ]);
    expect(gs.onboardingFlow.getStep()).toBe('pick_card');
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(true);
    expect(guardScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(true);
    gs.events.emit('shutdown');

    // 6. Polling fallback in combat phase also completes Step 2 cleanly
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const pollScene = new AshtideScene();
    pollScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    pollScene.create();
    const ps = pollScene as unknown as SceneTestAccess;
    ps.sim.phase = 'combat';
    ps.sim.turret.throttleTier = 1;
    pollScene.update(50, 50); // seeds lastKnownThrottleTier = 1
    expect(ps.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(pollScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(false);

    ps.sim.turret.throttleTier = 2;
    pollScene.update(100, 50); // polling fallback detects 1 -> 2 in combat
    expect(ps.onboardingFlow.getStep()).toBe('pick_card');
    expect(ps.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(true);
    expect(pollScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(true);
    ps.events.emit('shutdown');
  });

  it('52. [Audit 68776967 P1-3 & P1-4] pendingStorageHeal after repaired_corrupt preserves non-fresh funnel/supply guard, and cross-tab supply strip reconciles lastRunSettlement UI', () => {
    const win = globalThis.window as unknown as {
      localStorage: StorageLike;
    };
    const origStorage = win.localStorage;
    const readFunnel = () => window.__ashtideTelemetry?.()?.onboardingFunnel;

    try {
      // Part A [P1-4]: Corrupt save + transient QuotaExceededError during boot heal -> create() syncs & flushes heal ->
      // isFreshProfile MUST remain false and Run-1 defeat MUST NOT grant firstDefeatSupplyAsh
      const backingA = new Map<string, string>([
        [META_SAVE_KEY, '{corrupt-primary'],
        [META_SAVE_BACKUP_KEY, '{corrupt-backup'],
      ]);
      let failWriteA = true;
      win.localStorage = {
        getItem: (k) => backingA.get(k) ?? null,
        setItem: (k, v) => {
          if (failWriteA) {
            throw new Error('QuotaExceededError: transient boot quota');
          }
          backingA.set(k, v);
        },
        removeItem: (k) => {
          backingA.delete(k);
        },
      };
      const corruptHealScene = new AshtideScene();
      const preStore = corruptHealScene.getMetaStore();
      expect(preStore.getLoadStatus()).toBe('repaired_corrupt');
      expect(preStore.getLastSaveResult().ok).toBe(false);

      // Clear transient write fault before create() calls store.syncFromStorage()
      failWriteA = false;
      corruptHealScene.create();
      const csA = corruptHealScene as unknown as SceneTestAccess;
      expect(readFunnel()?.enabled).toBe(true);
      expect(readFunnel()?.isFreshProfile).toBe(false);

      // Defeat on Tide 1 must NOT award firstDefeatSupplyAsh
      csA.sim.phase = 'defeat';
      csA.consumeSimEvents([
        { type: 'run_end', tick: 20, outcome: 'defeat', finalTide: 1, kills: 5, score: 100 },
      ]);
      const viewA = corruptHealScene.getRunSettlementViewState()!;
      expect(viewA).not.toBeNull();
      expect(viewA.settlement?.firstDefeatSupplyAsh).toBeUndefined();
      expect(viewA.roll.targetAshEarned).toBe(4);
      expect(viewA.ashBreakdownText).not.toContain('首次探索补给');
      expect(readFunnel()?.firstDefeatSupplyGranted).toBe(false);
      csA.events.emit('shutdown');

      // Part B [P1-3]: Tab A settles Run 1 under QuotaExceededError (optimistic +20 Ash w/ +16 supply),
      // Tab B settles Run 1 & spends 20 Ash on hull_reinforce Lv.1 -> Tab A syncs -> replay strips 16 supply ->
      // Tab A's Settlement UI MUST reconcile from (+20 / 首次探索补给 +16) to (+4 / 累计 4 / no supply text)
      const backingB = new Map<string, string>();
      let failWriteB = false;
      win.localStorage = {
        getItem: (k) => backingB.get(k) ?? null,
        setItem: (k, v) => {
          if (failWriteB) {
            throw new Error('QuotaExceededError: Tab A offline');
          }
          backingB.set(k, v);
        },
        removeItem: (k) => {
          backingB.delete(k);
        },
      };

      const tabAScene = new AshtideScene();
      tabAScene.create();
      const tabA = tabAScene as unknown as SceneTestAccess;
      failWriteB = true;
      tabA.sim.phase = 'defeat';
      tabA.consumeSimEvents([
        { type: 'run_end', tick: 30, outcome: 'defeat', finalTide: 1, kills: 5, score: 100 },
      ]);
      const beforeSyncView = tabAScene.getRunSettlementViewState()!;
      expect(beforeSyncView).not.toBeNull();
      expect(beforeSyncView.settlement?.firstDefeatSupplyAsh).toBe(16);
      expect(beforeSyncView.roll.targetAshEarned).toBe(20);
      expect(beforeSyncView.ashBreakdownText).toContain('首次探索补给 +16');

      // Tab B completes Run 1 (+20 Ash) and buys hull_reinforce Lv.1 (20 Ash -> 0 Ash left)
      failWriteB = false;
      saveMetaSave(
        win.localStorage,
        migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 20,
          bonusLevels: {
            hull_reinforce: 1,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          stats: { runsCompleted: 1, bestTide: 1, totalKills: 5, victories: 0 },
        }),
      );

      // Tab A syncs external storage -> replayPendingMutations strips duplicate 16 supply -> live ash = 4
      tabAScene.getMetaStore().syncFromStorage();
      expect(tabAScene.getMetaStore().getState().ash).toBe(4);

      const afterSyncView = tabAScene.getRunSettlementViewState()!;
      expect(afterSyncView).not.toBeNull();
      expect(afterSyncView.settlement?.firstDefeatSupplyAsh).toBeUndefined();
      expect(afterSyncView.roll.targetAshEarned).toBe(4);
      expect(afterSyncView.roll.targetAshBalance).toBe(4);
      expect(afterSyncView.ashBreakdownText).not.toContain('首次探索补给');
      // [Audit 9f3b8fc7 P1-3a] onboardingFunnel telemetry MUST reconcile in lockstep with stripped settlement
      expect(readFunnel()?.firstDefeatSupplyGranted).toBe(false);
      expect(readFunnel()?.firstDefeatAshEarned).toBe(4);
      tabA.events.emit('shutdown');

      // Part C [Audit af9da76f P1-2]: Quick Restart (startNewRun) clears lastRunSettlement BEFORE calling syncFromStorage() ->
      // session-level onboardingFunnel MUST STILL reconcile firstDefeatSupplyGranted & firstDefeatAshEarned!
      const backingC = new Map<string, string>();
      let failWriteC = false;
      win.localStorage = {
        getItem: (k) => backingC.get(k) ?? null,
        setItem: (k, v) => {
          if (failWriteC) {
            throw new Error('QuotaExceededError: Tab A offline');
          }
          backingC.set(k, v);
        },
        removeItem: (k) => {
          backingC.delete(k);
        },
      };
      const quickRestartScene = new AshtideScene();
      quickRestartScene.create();
      const qr = quickRestartScene as unknown as SceneTestAccess;
      failWriteC = true;
      qr.sim.phase = 'defeat';
      qr.consumeSimEvents([
        { type: 'run_end', tick: 30, outcome: 'defeat', finalTide: 1, kills: 5, score: 100 },
      ]);
      expect(readFunnel()?.firstDefeatSupplyGranted).toBe(true);
      expect(readFunnel()?.firstDefeatAshEarned).toBe(20);

      // Tab B completes Run 1 (+20 Ash) and spends 20 Ash online
      failWriteC = false;
      saveMetaSave(
        win.localStorage,
        migrateAndSanitizeMetaSave({
          ash: 0,
          totalAshEarned: 20,
          bonusLevels: {
            hull_reinforce: 1,
            barrel_calibration: 0,
            cooling_manifold: 0,
            ash_salvage: 0,
          },
          stats: { runsCompleted: 1, bestTide: 1, totalKills: 5, victories: 0 },
        }),
      );

      // Player hits Quick Restart (startNewRun clears lastRunSettlement BEFORE syncFromStorage!)
      qr.startNewRun(4242);
      expect(quickRestartScene.getMetaStore().getState().ash).toBe(4);
      expect(readFunnel()?.firstDefeatSupplyGranted).toBe(false);
      expect(readFunnel()?.firstDefeatAshEarned).toBe(4);
      qr.events.emit('shutdown');
    } finally {
      win.localStorage = origStorage;
    }
  });

  it('53. [Audit 68776967 P1-1 & P2-5] thermal-rescue preemption does not double-count earlyDangerCuesShownCount in a single run, and final-tick combat throttle_change records using phaseBeforeTick', () => {
    const win = globalThis.window as unknown as {
      localStorage: { removeItem(k: string): void };
    };
    const readFunnel = () => window.__ashtideTelemetry?.()?.onboardingFunnel;

    // Part A [P1-1]: Ember-spitter early danger cue on Tide 3 -> preempted within < 1690ms by overheat lockout ->
    // re-displayed after rescue resolves -> earlyDangerCuesShownCount MUST stay 1 in Run 1 (and reset cleanly in Run 2)
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const cueScene = new AshtideScene();
    cueScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    cueScene.create();
    const cs = cueScene as unknown as SceneTestAccess & {
      checkAshlingDebutEmergence(): void;
      syncOnboardingThermalRescueState(): void;
      ashlingDebutBanner: {
        getViewState(): { readonly active: boolean; readonly ashlingId: string };
      };
    };
    cs.bannerTimerMs = 0;
    cs.sim.tide = 3;
    cs.sim.phase = 'combat';
    cs.sim.turret.throttleTier = 1;
    cs.sim.turret.heat = 0;
    cs.sim.turret.overheated = false;
    cs.sim.ashers = [
      {
        id: 701,
        kind: 'ember-spitter',
        name: '烬喉远吐',
        archetype: 'spitter',
        x: 270,
        y: 260,
        vx: 0,
        vy: 0,
        radius: 15,
        hp: 60,
        maxHp: 60,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 20,
        contactDamage: 12,
        reward: 8,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    ];
    // Complete Step 3 and let confirm toast expire so R3-A cue displays cleanly on Tide 3
    cs.onboardingFlow.recordCardPicked();
    cs.onboardingFlow.step(1500, 'combat', false);

    cueScene.update(100, 50);
    cs.checkAshlingDebutEmergence();
    const afterFirstCue = readFunnel()!;
    expect(afterFirstCue.earlyDangerCuesShownCount).toBe(1);
    expect(afterFirstCue.earlyDangerCuesUniqueCount).toBe(1);

    // Preempt within < 1690ms via overheat lockout at Tier 2 -> requeues ember-spitter
    cs.sim.turret.throttleTier = 2;
    cs.sim.turret.heat = cs.sim.turret.spec.maxHeat;
    cs.sim.turret.overheated = true;
    cs.syncOnboardingThermalRescueState();
    expect(cs.onboardingFlow.isThermalRescueActive()).toBe(true);

    // Resolve thermal rescue by downshifting to Tier 0 and expire confirm toast
    cs.sim.turret.throttleTier = 0;
    cs.sim.turret.heat = 0;
    cs.sim.turret.overheated = false;
    cs.consumeSimEvents([{ type: 'throttle_change', tick: 25, prevTier: 2, tier: 0 }]);
    cs.onboardingFlow.step(1500, 'combat', false);

    // Re-display queued ember-spitter in the same run -> banner MUST visibly re-display while NOT double-counting earlyDangerCuesShownCount!
    cs.checkAshlingDebutEmergence();
    const replayBanner = cs.ashlingDebutBanner.getViewState();
    expect(replayBanner.active).toBe(true);
    expect(replayBanner.ashlingId).toBe('ember-spitter');
    const afterReplayCue = readFunnel()!;
    expect(afterReplayCue.earlyDangerCuesShownCount).toBe(1);
    expect(afterReplayCue.earlyDangerCuesUniqueCount).toBe(1);

    // New run resets the per-run deduplication mask so Run 2 DOES count its own display
    cs.startNewRun(20261210);
    cs.bannerTimerMs = 0;
    cs.sim.tide = 3;
    cs.sim.phase = 'combat';
    cs.sim.ashers = [
      {
        id: 702,
        kind: 'ember-spitter',
        name: '烬喉远吐',
        archetype: 'spitter',
        x: 270,
        y: 260,
        vx: 0,
        vy: 0,
        radius: 15,
        hp: 60,
        maxHp: 60,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 20,
        contactDamage: 12,
        reward: 8,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    ];
    cs.checkAshlingDebutEmergence();
    expect(readFunnel()?.earlyDangerCuesShownCount).toBe(2);
    cs.events.emit('shutdown');

    // Part B [P2-5]: Combat throttle_change emitted on the exact final tick where sim.phase transitions
    // from 'combat' -> 'upgrade' MUST still record funnel shift, Step-2 completion, and thermal rescue downshift
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const tickScene = new AshtideScene();
    tickScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    tickScene.create();
    const ts = tickScene as unknown as SceneTestAccess;
    ts.sim.tide = 1;
    ts.sim.phase = 'upgrade'; // post-tick phase already transitioned out of combat
    tickScene.update(50, 50);
    ts.consumeSimEvents([{ type: 'throttle_change', tick: 40, prevTier: 1, tier: 2 }], 'combat');
    expect(readFunnel()?.firstThrottleShiftMs).toBe(50);
    expect(ts.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(true);
    expect(tickScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(true);

    // Also verify thermal-rescue downshift on a Tide 2 combat -> upgrade final tick resolves cleanly
    ts.onboardingFlow.recordCardPicked();
    ts.onboardingFlow.step(1500, 'combat', false);
    ts.bannerTimerMs = 0;
    ts.sim.tide = 2;
    ts.sim.phase = 'combat';
    ts.sim.turret.throttleTier = 2;
    ts.sim.turret.heat = ts.sim.turret.spec.maxHeat * 0.92;
    ts.sim.turret.overheated = false;
    tickScene.update(100, 50);
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(true);

    ts.sim.phase = 'upgrade'; // post-tick transition on the exact downshift tick
    ts.sim.turret.throttleTier = 0;
    ts.consumeSimEvents([{ type: 'throttle_change', tick: 80, prevTier: 2, tier: 0 }], 'combat');
    expect(ts.onboardingFlow.isThermalRescueActive()).toBe(false);
    expect(readFunnel()?.thermalRescueResolvedCount).toBe(1);
    ts.events.emit('shutdown');

    // Part C [8d677c9c P2-5]: Real AshtideScene.update() -> stepSim() final-tick combat -> defeat transition
    // proves update() captures phaseBeforeTick='combat' and passes it into consumeSimEvents without synthetic calls
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const liveTickScene = new AshtideScene();
    liveTickScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    liveTickScene.create();
    const lts = liveTickScene as unknown as SceneTestAccess & {
      queueThrottleDelta(delta: number): void;
      sim: SceneTestAccess['sim'] & {
        hp: number;
        world: { defenseLineY: number };
        tideState: { pendingSpawns: unknown[] };
      };
    };
    lts.sim.tide = 1;
    lts.sim.phase = 'combat';
    lts.sim.hp = 1;
    lts.sim.turret.throttleTier = 1;
    lts.sim.tideState.pendingSpawns = [];
    // Place a lethal breacher right on defenseLineY so the very next sim tick transitions combat -> defeat
    lts.sim.ashers = [
      {
        id: 799,
        kind: 'ash-crawler',
        name: '灰爬者',
        archetype: 'crawler',
        x: 120,
        y: lts.sim.world.defenseLineY,
        vx: 0,
        vy: 120,
        radius: 14,
        hp: 500,
        maxHp: 500,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 120,
        contactDamage: 25,
        reward: 4,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      },
    ];
    // Queue +1 throttle delta right before the lethal combat tick -> stepSim emits throttle_change AND transitions to defeat in the same tick
    lts.queueThrottleDelta(1);
    liveTickScene.update(20, 20);
    expect(lts.sim.phase).toBe('defeat');
    expect(lts.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(true);
    expect(liveTickScene.getMetaStore().getState().onboarding.shiftedThrottle).toBe(true);
    expect(readFunnel()?.firstThrottleShiftMs).not.toBeNull();
    lts.events.emit('shutdown');
  });

  it('54. [Audit 4dc33ccc P2-1 & P2-2] throttle_change enforces strict [0..3] integer tiers, ignores invalid prevTier without poisoning state/flash, and pointer release/cancel/GAME_OUT resets partial manualCoolHoldMs', () => {
    const win = globalThis.window as unknown as {
      localStorage: { removeItem(k: string): void };
    };
    const readFunnel = () => window.__ashtideTelemetry?.()?.onboardingFunnel;

    // --- Part A [P2-1]: Strict [0..3] integer tier guard, explicit invalid prevTier guard, & throttleSwitchFlashMs gate ---
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const guardScene = new AshtideScene();
    guardScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    guardScene.create();
    const gs = guardScene as unknown as SceneTestAccess & {
      lastKnownThrottleTier: number | null;
      throttleSwitchFlashMs: number;
    };
    gs.sim.phase = 'combat';
    gs.lastKnownThrottleTier = null;
    gs.throttleSwitchFlashMs = 180;

    // 1. Out-of-range / non-integer tier values MUST NOT poison lastKnownThrottleTier, advance Step 2, record funnel, or reset flash
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 1, prevTier: 1, tier: 4 },
      { type: 'throttle_change', tick: 2, prevTier: 1, tier: -1 },
      { type: 'throttle_change', tick: 3, prevTier: 1, tier: 1.5 },
    ]);
    expect(gs.lastKnownThrottleTier).toBeNull();
    expect(gs.throttleSwitchFlashMs).toBe(180);
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(readFunnel()?.firstThrottleShiftMs).toBeNull();

    // 2. Double malformed prevTier: NaN sequence AND out-of-range prevTier MUST NOT poison lastKnownThrottleTier or fake a shift
    gs.consumeSimEvents([
      { type: 'throttle_change', tick: 4, prevTier: Number.NaN, tier: 1 },
      { type: 'throttle_change', tick: 5, prevTier: Number.NaN, tier: 2 },
      { type: 'throttle_change', tick: 6, prevTier: 4, tier: 2 },
      { type: 'throttle_change', tick: 7, prevTier: -1, tier: 0 },
      { type: 'throttle_change', tick: 8, prevTier: 1.5, tier: 2 },
    ]);
    expect(gs.lastKnownThrottleTier).toBeNull();
    expect(gs.throttleSwitchFlashMs).toBe(180);
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
    expect(readFunnel()?.firstThrottleShiftMs).toBeNull();

    // 3. Omitted prevTier (undefined) seeds lastKnownThrottleTier cleanly without resetting flash or advancing Step 2
    gs.consumeSimEvents([{ type: 'throttle_change', tick: 9, tier: 1 }]);
    expect(gs.lastKnownThrottleTier).toBe(1);
    expect(gs.throttleSwitchFlashMs).toBe(180);
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);

    // 4. Same-tier no-op and non-live phase ('upgrade') MUST NOT reset throttleSwitchFlashMs or advance Step 2
    gs.consumeSimEvents([{ type: 'throttle_change', tick: 10, prevTier: 1, tier: 1 }]);
    expect(gs.throttleSwitchFlashMs).toBe(180);
    gs.sim.phase = 'upgrade';
    gs.consumeSimEvents([{ type: 'throttle_change', tick: 11, prevTier: 1, tier: 2 }]);
    expect(gs.lastKnownThrottleTier).toBe(2);
    expect(gs.throttleSwitchFlashMs).toBe(180);
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);

    // 5. Real live shift in combat DOES update lastKnownThrottleTier, reset flash to 0, advance Step 2 & record funnel
    gs.sim.phase = 'combat';
    guardScene.update(50, 50);
    gs.throttleSwitchFlashMs = 180;
    gs.consumeSimEvents([{ type: 'throttle_change', tick: 12, prevTier: 2, tier: 1 }]);
    expect(gs.lastKnownThrottleTier).toBe(1);
    expect(gs.throttleSwitchFlashMs).toBe(0);
    expect(gs.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(true);
    expect(readFunnel()?.firstThrottleShiftMs).toBe(50);
    gs.events.emit('shutdown');

    // --- Part B [P2-2]: Pointer release / cancel / window.touchcancel / window.pointercancel / GAME_OUT reset partial manualCoolHoldMs ---
    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    const makeRightMouse = (id: number, isDown: boolean): PointerStub => ({
      id,
      x: 270,
      y: 420,
      button: 2,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      isDown,
      leftButtonDown: () => false,
      rightButtonDown: () => isDown,
    });

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly isTouch: boolean;
      readonly press: (s: SceneTestAccess) => void;
      readonly releaseThenRepress: (s: SceneTestAccess) => void;
      readonly finalRelease: (s: SceneTestAccess) => void;
    }> = [
      {
        label: 'touch pointerup',
        isTouch: true,
        press: (s) => s.input.emit('pointerdown', makePointer(11, coolX, coolY, true, true)),
        releaseThenRepress: (s) => {
          s.input.emit('pointerup', makePointer(11, coolX, coolY, true, false));
          s.input.emit('pointerdown', makePointer(12, coolX, coolY, true, true));
        },
        finalRelease: (s) => s.input.emit('pointerup', makePointer(12, coolX, coolY, true, false)),
      },
      {
        label: 'touch pointercancel',
        isTouch: true,
        press: (s) => s.input.emit('pointerdown', makePointer(21, coolX, coolY, true, true)),
        releaseThenRepress: (s) => {
          s.input.emit('pointercancel', makePointer(21, coolX, coolY, true, false, undefined, true));
          s.input.emit('pointerdown', makePointer(22, coolX, coolY, true, true));
        },
        finalRelease: (s) => s.input.emit('pointerup', makePointer(22, coolX, coolY, true, false)),
      },
      {
        label: 'window touchcancel (matched identifier)',
        isTouch: true,
        press: (s) => s.input.emit('pointerdown', makePointer(31, coolX, coolY, true, true, 31, false, 77)),
        releaseThenRepress: (s) => {
          emitWindowEvent('touchcancel', { changedTouches: [{ identifier: 77 }] });
          s.input.emit('pointerdown', makePointer(32, coolX, coolY, true, true, 32, false, 78));
        },
        finalRelease: (s) => s.input.emit('pointerup', makePointer(32, coolX, coolY, true, false, 32, false, 78)),
      },
      {
        label: 'window pointercancel (matched pointerId)',
        isTouch: true,
        press: (s) => s.input.emit('pointerdown', makePointer(41, coolX, coolY, true, true, 88)),
        releaseThenRepress: (s) => {
          emitWindowEvent('pointercancel', { pointerId: 88 });
          s.input.emit('pointerdown', makePointer(42, coolX, coolY, true, true, 89));
        },
        finalRelease: (s) => s.input.emit('pointerup', makePointer(42, coolX, coolY, true, false, 89)),
      },
      {
        label: 'desktop RMB GAME_OUT',
        isTouch: false,
        press: (s) => s.input.emit('pointerdown', makeRightMouse(51, true)),
        releaseThenRepress: (s) => {
          s.input.emit('gameout', 2000, { type: 'mouseout' });
          s.input.emit('pointerdown', makeRightMouse(52, true));
        },
        finalRelease: (s) => s.input.emit('pointerup', makeRightMouse(52, false)),
      },
    ];

    for (const c of cases) {
      win.localStorage.removeItem(META_SAVE_KEY);
      win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;
      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive(), `${c.label}: rescue active`).toBe(true);

      // Hold for 180ms (< 220ms threshold)
      c.press(s);
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive(), `${c.label}: still active at 180ms`).toBe(true);

      // Release/cancel and immediately re-press in the same frame -> MUST reset manualCoolHoldMs to 0!
      c.releaseThenRepress(s);
      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(
        s.onboardingFlow.isThermalRescueActive(),
        `${c.label}: 100ms after same-frame release+repress must NOT falsely resolve rescue`,
      ).toBe(true);

      // Holding another 150ms (250ms total since re-press) DOES resolve cleanly
      for (const dt of [50, 50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      c.finalRelease(s);
      expect(s.onboardingFlow.isThermalRescueActive(), `${c.label}: 250ms post-repress resolves`).toBe(false);
      expect(
        s.onboardingFlow.getViewState({
          phase: 'combat',
          isTouchMode: c.isTouch,
          visualTimeMs: t,
          flashEnabled: true,
          flashIntensity: 1,
        }).confirmText,
      ).toBe('控温生效 · 停火可快冷');
      s.events.emit('shutdown');
    }
  });

  it('55. [Audit 8d677c9c P1-2] AshtideScene enables independent enableOnboardingT3Draft on Run 1 AND Run 2 after Tide 2/3 defeat (even when pickedCard/completed is true), and disables after bestTide>=4, victory, repaired_corrupt, veteran stub, or dev/stress modes', () => {
    const win = window as unknown as {
      location: { search: string };
      localStorage: StorageLike;
    };

    const readT3Flag = (scene: AshtideScene): boolean | undefined =>
      (scene as unknown as { sim: { enableOnboardingT3Draft?: boolean } }).sim.enableOnboardingT3Draft;
    const readT1Flag = (scene: AshtideScene): boolean | undefined =>
      (scene as unknown as { sim: { enableOnboardingT1Draft?: boolean } }).sim.enableOnboardingT1Draft;

    // 1. Fresh Run 1 -> BOTH T1 & T3 onboarding drafts enabled
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const run1Scene = new AshtideScene();
    run1Scene.create();
    const r1 = run1Scene as unknown as SceneTestAccess;
    expect(readT1Flag(run1Scene)).toBe(true);
    expect(readT3Flag(run1Scene)).toBe(true);

    // Clear T1 (complete all 3 steps -> completed=true, pickedCard=true), then die on Tide 2 (bestTide=2) ->
    // Run 2 disables T1 draft while KEEPING enableOnboardingT3Draft=true so player still gets their first R2-B Tide-3 draft!
    run1Scene.getMetaStore().markOnboardingProgress({ completed: true, aimed: true, shiftedThrottle: true, pickedCard: true });
    run1Scene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 2, kills: 20 }, { enableFirstDefeatSupply: true });
    r1.startNewRun(20261211);
    expect(readT1Flag(run1Scene)).toBeUndefined();
    expect(readT3Flag(run1Scene)).toBe(true);

    // Die on Tide 3 (bestTide=3, before reaching Tide-3 upgrade draft) -> Run 3 STILL keeps enableOnboardingT3Draft=true
    run1Scene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 3, kills: 35 });
    r1.startNewRun(20261212);
    expect(readT1Flag(run1Scene)).toBeUndefined();
    expect(readT3Flag(run1Scene)).toBe(true);

    // Clear Tide 3 & die on Tide 4 (bestTide=4) -> Run 4 disables enableOnboardingT3Draft cleanly
    run1Scene.getMetaStore().settleRun({ outcome: 'defeat', finalTide: 4, kills: 60 });
    r1.startNewRun(20261213);
    expect(readT1Flag(run1Scene)).toBeUndefined();
    expect(readT3Flag(run1Scene)).toBeUndefined();
    r1.events.emit('shutdown');

    const assertT3DraftMatchesDisabledBaseline = (scene: AshtideScene, label: string): void => {
      const sim = (scene as unknown as { sim: Parameters<typeof rollUpgradeChoices>[0] }).sim;
      sim.appliedUpgrades = ['ballistics-ricochet-edge'];
      sim.tide = 3;
      const ctrl = structuredClone(sim);
      delete (ctrl as { enableOnboardingT1Draft?: boolean }).enableOnboardingT1Draft;
      delete (ctrl as { enableOnboardingT3Draft?: boolean }).enableOnboardingT3Draft;
      expect(rollUpgradeChoices(sim, 3), `${label}: Tide-3 roll must match disabled baseline`).toEqual(
        rollUpgradeChoices(ctrl, 3),
      );
    };

    // 2. Victory save (even with onboarding.completed=false, pickedCard=false, low bestTide) -> BOTH T1 & T3 disabled
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        stats: { runsCompleted: 1, victories: 1, bestTide: 3, totalKills: 40 },
      }),
    );
    const vicScene = new AshtideScene();
    vicScene.create();
    expect(readT1Flag(vicScene)).toBeUndefined();
    expect(readT3Flag(vicScene)).toBeUndefined();
    assertT3DraftMatchesDisabledBaseline(vicScene, 'victory save');
    (vicScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 3. Veteran test stub (completed: true with default stats runsCompleted: 0, bestTide: 0) -> BOTH T1 & T3 disabled
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
    );
    const vetScene = new AshtideScene();
    vetScene.create();
    expect(readT1Flag(vetScene)).toBeUndefined();
    expect(readT3Flag(vetScene)).toBeUndefined();
    assertT3DraftMatchesDisabledBaseline(vetScene, 'veteran stub');
    (vetScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 4. Repaired-corrupt save -> BOTH T1 & T3 disabled (and actual Tide-3 roll matches disabled baseline!)
    win.localStorage.setItem(META_SAVE_KEY, '{corrupt');
    win.localStorage.setItem(META_SAVE_BACKUP_KEY, '{corrupt-bak');
    const corruptScene = new AshtideScene();
    corruptScene.create();
    expect(readT1Flag(corruptScene)).toBeUndefined();
    expect(readT3Flag(corruptScene)).toBeUndefined();
    assertT3DraftMatchesDisabledBaseline(corruptScene, 'repaired_corrupt save');
    (corruptScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 5. Migrated/custom save with completed=false, pickedCard=false, bestTide=10 -> T1 enabled, T3 EXPLICITLY false (Tide-3 roll matches disabled baseline)
    saveMetaSave(
      win.localStorage,
      migrateAndSanitizeMetaSave({
        onboarding: { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false },
        stats: { runsCompleted: 2, victories: 0, bestTide: 10, totalKills: 90 },
      }),
    );
    const migratedHighTideScene = new AshtideScene();
    migratedHighTideScene.create();
    expect(readT1Flag(migratedHighTideScene)).toBe(true);
    expect(readT3Flag(migratedHighTideScene)).toBe(false);
    assertT3DraftMatchesDisabledBaseline(migratedHighTideScene, 'migrated bestTide=10 save');
    (migratedHighTideScene as unknown as SceneTestAccess).events.emit('shutdown');

    // 6. Dev/stress query modes (?cards=all, ?tide=3, ?turret=ridgebreaker, ?stress=100) -> disabled even on fresh save
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const prevSearch = win.location.search;
    try {
      for (const query of ['?cards=all', '?tide=3', '?turret=ridgebreaker', '?stress=100'] as const) {
        win.location.search = query;
        const devScene = new AshtideScene();
        devScene.create();
        expect(readT3Flag(devScene), `query ${query} must not enable T3 draft`).toBeUndefined();
        (devScene as unknown as SceneTestAccess).events.emit('shutdown');
      }
    } finally {
      win.location.search = prevSearch;
    }
  });

  it('56. [Audit 9f3b8fc7 P1-1/P1-2/P1-5] polling throttle fallback validates raw [0..3] integer tier & gates flash/SFX on live phases, 4 single-frame cool-hold interruption paths reset manualCoolHoldMs, and Canvas2D renders onboarding cues & touch tether cleanly', () => {
    const win = globalThis.window as unknown as {
      localStorage: { removeItem(k: string): void };
    };
    const readFunnel = () => window.__ashtideTelemetry?.()?.onboardingFunnel;

    // --- Part A [P1-1]: updateVisualEffects throttle polling fallback guards ---
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const pollScene = new AshtideScene();
    pollScene.getMetaStore().resetForTesting({
      onboarding: { completed: false, aimed: true, shiftedThrottle: false, pickedCard: false },
    });
    pollScene.create();
    const ps = pollScene as unknown as SceneTestAccess & {
      lastKnownThrottleTier: number | null;
      throttleSwitchFlashMs: number;
      soundEngine: { playThrottleChange(next: number, prev: number): void };
    };
    const sfxSpy = vi.spyOn(ps.soundEngine, 'playThrottleChange');

    // Seed lastKnownThrottleTier = 1 cleanly
    ps.sim.phase = 'combat';
    ps.sim.turret.throttleTier = 1;
    pollScene.update(50, 50);
    expect(ps.lastKnownThrottleTier).toBe(1);
    expect(sfxSpy).not.toHaveBeenCalled();

    // 1. Non-live phases ('upgrade' & 'defeat') MUST NOT reset throttleSwitchFlashMs or play throttle SFX
    ps.throttleSwitchFlashMs = 180;
    ps.sim.phase = 'upgrade';
    ps.sim.turret.throttleTier = 3;
    pollScene.update(100, 50);
    expect(ps.throttleSwitchFlashMs).toBe(180);
    expect(sfxSpy).not.toHaveBeenCalled();
    expect(ps.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);

    ps.sim.phase = 'defeat';
    ps.sim.turret.throttleTier = 0;
    pollScene.update(150, 50);
    expect(ps.throttleSwitchFlashMs).toBe(180);
    expect(sfxSpy).not.toHaveBeenCalled();
    expect(ps.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);

    // 2. Out-of-range / non-integer raw throttleTier in live combat (4, -1, 1.6, NaN) MUST NOT coerce via toThrottleTier,
    // poison lastKnownThrottleTier, reset flash, play SFX, advance Step 2, or record funnel shift
    ps.sim.phase = 'combat';
    ps.lastKnownThrottleTier = 1;
    ps.throttleSwitchFlashMs = 180;
    for (const badTier of [4, -1, 1.6, Number.NaN] as const) {
      (ps.sim.turret as { throttleTier: number }).throttleTier = badTier;
      pollScene.update(200, 50);
      expect(ps.lastKnownThrottleTier, `badTier=${String(badTier)} must not poison lastKnownThrottleTier`).toBe(1);
      expect(ps.throttleSwitchFlashMs, `badTier=${String(badTier)} must not reset flash`).toBe(180);
      expect(sfxSpy, `badTier=${String(badTier)} must not play throttle SFX`).not.toHaveBeenCalled();
      expect(ps.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(false);
      expect(readFunnel()?.firstThrottleShiftMs).toBeNull();
    }

    // 3. Valid live combat polling shift (1 -> 2) DOES reset flash, play SFX, advance Step 2 & record funnel
    ps.sim.turret.throttleTier = 2;
    pollScene.update(250, 50);
    expect(ps.lastKnownThrottleTier).toBe(2);
    expect(ps.throttleSwitchFlashMs).toBe(0);
    expect(sfxSpy).toHaveBeenCalledWith(2, 1);
    expect(ps.onboardingFlow.getProgressSnapshot().shiftedThrottle).toBe(true);
    expect(readFunnel()?.firstThrottleShiftMs).not.toBeNull();
    ps.events.emit('shutdown');

    // --- Part B [P1-2]: 4 single-frame cool-hold interruption paths reset partial manualCoolHoldMs ---
    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    const makeRightMouse = (id: number, isDown: boolean): PointerStub => ({
      id,
      x: 270,
      y: 420,
      button: 2,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      isDown,
      leftButtonDown: () => false,
      rightButtonDown: () => isDown,
    });
    type KeyStubAccess = { isDown: boolean; emit(ev: string, ...args: unknown[]): void; listenerCount(ev: string): number };

    const interruptCases: ReadonlyArray<{
      readonly label: string;
      readonly isTouch: boolean;
      readonly press: (s: SceneTestAccess, space: KeyStubAccess) => void;
      readonly interruptThenResume: (s: SceneTestAccess, space: KeyStubAccess) => void;
      readonly finalRelease: (s: SceneTestAccess, space: KeyStubAccess) => void;
    }> = [
      {
        label: 'Space up + same-frame re-press',
        isTouch: false,
        press: (_s, space) => {
          space.isDown = true;
          space.emit('down');
        },
        interruptThenResume: (_s, space) => {
          space.isDown = false;
          space.emit('up');
          space.isDown = true;
          space.emit('down');
        },
        finalRelease: (_s, space) => {
          space.isDown = false;
          space.emit('up');
        },
      },
      {
        label: 'Space held + same-frame LMB override press & release',
        isTouch: false,
        press: (_s, space) => {
          space.isDown = true;
          space.emit('down');
        },
        interruptThenResume: (s) => {
          s.input.emit('pointerdown', makePointer(61, 270, 420, false, true));
          s.input.emit('pointerup', makePointer(61, 270, 420, false, false));
          // Simulate LMB shot consumed immediately (clearing leftClickBuffered) so manualPause resumes on the exact same frame
          (s as unknown as { leftClickBuffered: boolean }).leftClickBuffered = false;
        },
        finalRelease: (_s, space) => {
          space.isDown = false;
          space.emit('up');
        },
      },
      {
        label: 'Desktop RMB dropped pointerup via pointermove (!rightButtonDown)',
        isTouch: false,
        press: (s) => s.input.emit('pointerdown', makeRightMouse(71, true)),
        interruptThenResume: (s) => {
          s.input.emit('pointermove', makeRightMouse(71, false));
          s.input.emit('pointerdown', makeRightMouse(72, true));
        },
        finalRelease: (s) => s.input.emit('pointerup', makeRightMouse(72, false)),
      },
      {
        label: 'Touch Cool Pad dropped pointerup via pointermove (!isDown)',
        isTouch: true,
        press: (s) => s.input.emit('pointerdown', makePointer(81, coolX, coolY, true, true)),
        interruptThenResume: (s) => {
          s.input.emit('pointermove', makePointer(81, coolX + 2, coolY, true, false));
          s.input.emit('pointerdown', makePointer(82, coolX, coolY, true, true));
        },
        finalRelease: (s) => s.input.emit('pointerup', makePointer(82, coolX, coolY, true, false)),
      },
    ];

    for (const c of interruptCases) {
      win.localStorage.removeItem(META_SAVE_KEY);
      win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;
      const space = s.keysByCode.get(32) as unknown as KeyStubAccess;
      expect(space.listenerCount('up'), `${c.label}: spaceKey up listener bound`).toBe(1);

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive(), `${c.label}: rescue active`).toBe(true);

      c.press(s, space);
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive(), `${c.label}: still active at 180ms`).toBe(true);

      c.interruptThenResume(s, space);
      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(
        s.onboardingFlow.isThermalRescueActive(),
        `${c.label}: 100ms post-interrupt must NOT falsely resolve rescue`,
      ).toBe(true);

      for (const dt of [50, 50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      c.finalRelease(s, space);
      expect(s.onboardingFlow.isThermalRescueActive(), `${c.label}: 250ms post-resume resolves`).toBe(false);
      s.events.emit('shutdown');
      expect(space.listenerCount('up'), `${c.label}: spaceKey up listener cleaned up on shutdown`).toBe(0);
    }

    // --- Part C [P1-5 + Audit 8d3aefa7 P1-2/P2-6]: Canvas2D (no fillTriangle) still renders onboarding banner, amber badge, chevrons, throttle bracket, touch tether & Step-3 focus rim with valid triangle geometry, optional closePath/moveTo/lineTo guards, and try/finally target cleanup ---
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    const c2dScene = new AshtideScene();
    c2dScene.create();
    const cs = c2dScene as unknown as SceneTestAccess & {
      renderHud(): void;
      renderOnboardingHud(g: unknown): void;
      renderOverlays(): void;
      canvas2dTriTarget: unknown;
      hudGfx: StubGfxView & {
        fillTriangle?: unknown;
        closePath?: unknown;
        moveTo?: unknown;
        lineTo?: unknown;
        fillPath?: unknown;
        fillPathCalls: number;
        clear(): void;
      };
      overlayGfx: StubGfxView & {
        fillTriangle?: unknown;
        fillStyle?: unknown;
        fillPathCalls: number;
        clear(): void;
      };
      onboardingStepTagLabel: { visible: boolean; text: string };
      onboardingFlow: SceneTestAccess['onboardingFlow'] & {
        recordAimMove(x: number, y: number): void;
        recordHit(): void;
        recordThrottleChange(): void;
      };
    };
    const expectValidTrianglePath = (
      path: {
        points: Array<{ x: number; y: number }>;
        closed: boolean;
        color: number;
        alpha: number;
      },
      expectedClosed: boolean,
      label: string,
    ): void => {
      expect(path.points, `${label}: 3 vertices`).toHaveLength(3);
      expect(path.closed, `${label}: closed=${String(expectedClosed)}`).toBe(expectedClosed);
      for (const pt of path.points) {
        expect(Number.isFinite(pt.x), `${label}: finite x`).toBe(true);
        expect(Number.isFinite(pt.y), `${label}: finite y`).toBe(true);
        expect(pt.x, `${label}: x in [0, 540]`).toBeGreaterThanOrEqual(0);
        expect(pt.x, `${label}: x in [0, 540]`).toBeLessThanOrEqual(WORLD_WIDTH);
        expect(pt.y, `${label}: y in [0, 960]`).toBeGreaterThanOrEqual(0);
        expect(pt.y, `${label}: y in [0, 960]`).toBeLessThanOrEqual(960);
      }
      const [p0, p1, p2] = path.points as [
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
      ];
      const area = Math.abs((p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y)) * 0.5;
      expect(area, `${label}: non-degenerate triangle area`).toBeGreaterThan(1);
      expect(path.alpha, `${label}: visible alpha`).toBeGreaterThan(0);
      expect(path.alpha, `${label}: alpha <= 1`).toBeLessThanOrEqual(1);
    };

    // Simulate Canvas2D Graphics context lacking fillTriangle (shadow prototype method cleanly)
    cs.hudGfx.fillTriangle = undefined;
    cs.overlayGfx.fillTriangle = undefined;
    cs.bannerTimerMs = 0;
    cs.sim.phase = 'combat';

    // Step 1 (road_aim): banner plate + amber step badge fillRects AND 2 chevron fillPath triangles
    cs.hudGfx.clear();
    cs.hudGfx.fillPathCalls = 0;
    cs.renderHud();
    expect(cs.onboardingStepTagLabel.visible).toBe(true);
    expect(
      cs.hudGfx.fillRects.some((r) => r.color === 0xf59e0b && r.w === 34 && r.h === 20),
      'Canvas2D Step 1 MUST paint amber step badge pill behind dark #0b0e14 text',
    ).toBe(true);
    expect(
      cs.hudGfx.filledPaths.length,
      'Canvas2D Step 1 MUST paint both road_aim chevron triangles via fillPath fallback',
    ).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < cs.hudGfx.filledPaths.length; i += 1) {
      const tri = cs.hudGfx.filledPaths[i]!;
      expectValidTrianglePath(tri, true, `Step 1 chevron #${i}`);
      for (const pt of tri.points) {
        expect(pt.y).toBeGreaterThanOrEqual(ONBOARDING_ROAD_GUIDE_Y - 10);
        expect(pt.y).toBeLessThanOrEqual(ONBOARDING_ROAD_GUIDE_Y + 10);
      }
      expect((tri.color >>> 16) & 0xff).toBeGreaterThanOrEqual(0xf5);
    }
    expect(cs.canvas2dTriTarget).toBeNull();

    // Touch aim tether + Step 1 chevrons coexisting on Canvas2D: >= 6 valid triangles (4 tether + 2 chevrons)
    cs.input.emit('pointerdown', makePointer(91, 270, 500, true, true));
    cs.hudGfx.clear();
    cs.hudGfx.fillPathCalls = 0;
    cs.renderHud();
    expect(
      cs.hudGfx.filledPaths.length,
      'Canvas2D Step-1 chevrons (2) + touch aim tether (4) MUST coexist (>= 6 triangles)',
    ).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < cs.hudGfx.filledPaths.length; i += 1) {
      expectValidTrianglePath(cs.hudGfx.filledPaths[i]!, true, `Step 1 + tether tri #${i}`);
    }
    const tetherBackingTris = cs.hudGfx.filledPaths.filter(
      (p) =>
        p.color === ONBOARDING_TOUCH_COLORS.touchTetherBacking &&
        p.points.every((pt) => Math.abs(pt.x - 270) <= 10 && Math.abs(pt.y - 500) <= 10),
    );
    const tetherFrontTris = cs.hudGfx.filledPaths.filter(
      (p) =>
        (p.color & 0xff) >= 0xe8 &&
        p.points.every((pt) => Math.abs(pt.x - 270) <= 10 && Math.abs(pt.y - 500) <= 10),
    );
    const step1CoexistChevrons = cs.hudGfx.filledPaths.filter(
      (p) =>
        ((p.color >>> 16) & 0xff) >= 0xf5 &&
        p.points.every(
          (pt) => pt.y >= ONBOARDING_ROAD_GUIDE_Y - 10 && pt.y <= ONBOARDING_ROAD_GUIDE_Y + 10,
        ),
    );
    expect(tetherBackingTris.length).toBeGreaterThanOrEqual(2);
    expect(tetherFrontTris.length).toBeGreaterThanOrEqual(2);
    expect(step1CoexistChevrons.length).toBeGreaterThanOrEqual(2);

    // Sub-check [8d3aefa7 P1-2]: closePath === undefined must succeed cleanly (closed=false), and missing moveTo/lineTo must no-op without throwing
    cs.hudGfx.closePath = undefined;
    cs.hudGfx.clear();
    expect(() => cs.renderHud()).not.toThrow();
    expect(cs.hudGfx.filledPaths.length).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < cs.hudGfx.filledPaths.length; i += 1) {
      expectValidTrianglePath(cs.hudGfx.filledPaths[i]!, false, `closePath=undefined tri #${i}`);
    }
    delete cs.hudGfx.closePath;

    cs.hudGfx.moveTo = undefined;
    cs.hudGfx.clear();
    expect(() => cs.renderOnboardingHud(cs.hudGfx)).not.toThrow();
    expect(cs.hudGfx.filledPaths.length).toBe(0);
    expect(cs.canvas2dTriTarget).toBeNull();
    delete cs.hudGfx.moveTo;

    cs.hudGfx.lineTo = undefined;
    cs.hudGfx.clear();
    expect(() => cs.renderOnboardingHud(cs.hudGfx)).not.toThrow();
    expect(cs.hudGfx.filledPaths.length).toBe(0);
    expect(cs.canvas2dTriTarget).toBeNull();
    delete cs.hudGfx.lineTo;

    // Sub-check [8d3aefa7 P1-2]: throwing fillPath during drawTouchAimTether MUST clear canvas2dTriTarget via try/finally
    cs.hudGfx.fillPath = () => {
      throw new Error('boom-tether-fillPath');
    };
    expect(() => cs.renderHud()).toThrow('boom-tether-fillPath');
    expect(cs.canvas2dTriTarget, 'tether throw MUST clear canvas2dTriTarget').toBeNull();
    delete cs.hudGfx.fillPath;

    cs.input.emit('pointerup', makePointer(91, 270, 500, true, false));

    // Sub-check [8d3aefa7 P1-2]: throwing fillPath during HUD drawOnboardingCue MUST clear canvas2dTriTarget via try/finally
    cs.hudGfx.fillPath = () => {
      throw new Error('boom-hud-cue-fillPath');
    };
    expect(() => cs.renderHud()).toThrow('boom-hud-cue-fillPath');
    expect(cs.canvas2dTriTarget, 'HUD cue throw MUST clear canvas2dTriTarget').toBeNull();
    delete cs.hudGfx.fillPath;

    // Step 2 (throttle_bar): complete Step 1 (sweep aim + hit) -> amber badge + throttle highlight bracket + downward triangle fillPath
    cs.onboardingFlow.recordAimMove(180, 420);
    cs.onboardingFlow.recordAimMove(340, 420);
    cs.onboardingFlow.recordHit();
    cs.onboardingFlow.step(1500, 'combat', false);
    expect(cs.onboardingFlow.getStep()).toBe('throttle_redline');
    cs.hudGfx.clear();
    cs.hudGfx.fillPathCalls = 0;
    cs.renderHud();
    expect(
      cs.hudGfx.fillRects.some((r) => r.color === 0xf59e0b && r.w === 34 && r.h === 20),
      'Canvas2D Step 2 MUST paint amber step badge pill',
    ).toBe(true);
    expect(
      cs.hudGfx.filledPaths.length,
      'Canvas2D Step 2 MUST paint throttle downward indicator triangle',
    ).toBeGreaterThanOrEqual(1);
    const step2Tri = cs.hudGfx.filledPaths[0]!;
    expectValidTrianglePath(step2Tri, true, 'Step 2 throttle indicator');
    const expectedTipX = DEFAULT_THROTTLE_HIGHLIGHT_RECT.x + DEFAULT_THROTTLE_HIGHLIGHT_RECT.w * 0.5;
    const expectedTipY = DEFAULT_THROTTLE_HIGHLIGHT_RECT.y - 2;
    expect(step2Tri.points.some((pt) => Math.abs(pt.x - expectedTipX) <= 1 && Math.abs(pt.y - expectedTipY) <= 1)).toBe(true);
    expect((step2Tri.color >>> 16) & 0xff).toBeGreaterThanOrEqual(0xf5);

    // Step 3 (upgrade_cards): overlayGfx MUST paint Step-3 banner + badge + card focus rim without fillTriangle
    cs.onboardingFlow.recordThrottleChange();
    cs.onboardingFlow.step(1500, 'combat', false);
    expect(cs.onboardingFlow.getStep()).toBe('pick_card');
    cs.sim.phase = 'upgrade';
    (cs.sim as unknown as { upgradeChoices: unknown[] }).upgradeChoices = rollUpgradeChoices(
      cs.sim as unknown as Parameters<typeof rollUpgradeChoices>[0],
      3,
    );
    cs.enterUpgradePhase();
    cs.overlayGfx.clear();
    cs.renderOverlays();
    expect(
      cs.overlayGfx.fillRects.some((r) => r.color === 0xf59e0b && r.w === 34 && r.h === 20),
      'Canvas2D Step 3 overlay MUST paint amber step badge pill behind 3/3 text',
    ).toBe(true);
    expect(
      cs.overlayGfx.fillRects.some((r) => r.w === 452 && r.h === 2),
      'Canvas2D Step 3 overlay MUST paint upgrade card focus rim (UPGRADE_CARD_W + 8 = 452)',
    ).toBe(true);
    expect(cs.canvas2dTriTarget).toBeNull();

    // Sub-check [8d3aefa7 P1-2]: throwing inside upgrade drawOnboardingCue MUST clear canvas2dTriTarget via try/finally
    const origOverlayFillStyle = Object.getPrototypeOf(cs.overlayGfx).fillStyle as (
      color?: number,
      alpha?: number,
    ) => unknown;
    cs.overlayGfx.fillStyle = function (this: unknown, color?: number, alpha?: number): unknown {
      if (color === ONBOARDING_TOUCH_COLORS.bannerFill) {
        throw new Error('boom-upgrade-cue');
      }
      return origOverlayFillStyle.call(this, color, alpha);
    };
    cs.enterUpgradePhase();
    expect(() => cs.renderOverlays()).toThrow('boom-upgrade-cue');
    expect(cs.canvas2dTriTarget, 'upgrade cue throw MUST clear canvas2dTriTarget').toBeNull();
    delete cs.overlayGfx.fillStyle;
    cs.events.emit('shutdown');
  });

  it('57. [Audits 8d3aefa7 P1-3, 9f3b8fc7 P1-3b, a6be2992 P1-1/P1-2] UI-captured RMB & recycled-ID cool eviction reset manualCoolHoldMs, cross-tab live Ash hits fastRollMatch, upgrade summary font fit caches & invalidates on textResolution change, and modal touch drags refresh touch activity', () => {
    const win = globalThis.window as unknown as {
      localStorage: StorageLike;
    };

    // --- Part A [8d3aefa7 P1-3]: Desktop RMB + UI-captured LMB dropped RMB pointerup AND recycled pointerId UI tap evicting 'cool' ---
    const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
    const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;

    // A1: Desktop RMB held + LMB captured as 'ui' (top HUD band y<66) + dropped RMB pointerup -> next pointermove resets manualCoolHoldMs
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      // Hold RMB on pointerId=1 for 180ms
      s.input.emit('pointerdown', {
        id: 1,
        x: 270,
        y: 420,
        button: 2,
        wasTouch: false,
        wasCanceled: false,
        pointerType: 'mouse',
        isDown: true,
        leftButtonDown: () => false,
        rightButtonDown: () => true,
      } satisfies PointerStub);
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
      expect(s.pointerDownRight).toBe(true);

      // Capture pointerId=1 as 'ui' (LMB down on top HUD band while RMB still held)
      s.input.emit('pointerdown', {
        id: 1,
        x: 200,
        y: 30,
        button: 0,
        wasTouch: false,
        wasCanceled: false,
        pointerType: 'mouse',
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => true,
      } satisfies PointerStub);
      expect(s.touchTracker.isUiPointerCaptured(1)).toBe(true);
      expect(s.pointerDownRight).toBe(true);

      // Drop RMB pointerup: pointermove arrives with LMB still down (keeps pointerId=1 UI-captured) and rightButtonDown() === false
      s.input.emit('pointermove', {
        id: 1,
        x: 205,
        y: 32,
        button: 0,
        wasTouch: false,
        wasCanceled: false,
        pointerType: 'mouse',
        isDown: true,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      } satisfies PointerStub);
      expect(s.pointerDownRight, 'UI-captured pointermove MUST sync desktop pointerDownRight=false').toBe(false);

      // Re-press RMB on the same frame and hold only 100ms: MUST NOT falsely resolve rescue (180+100 would if reset missed!)
      s.input.emit('pointerdown', {
        id: 2,
        x: 270,
        y: 420,
        button: 2,
        wasTouch: false,
        wasCanceled: false,
        pointerType: 'mouse',
        isDown: true,
        leftButtonDown: () => false,
        rightButtonDown: () => true,
      } satisfies PointerStub);
      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(
        s.onboardingFlow.isThermalRescueActive(),
        '100ms post-UI-move RMB release MUST NOT accumulate stale 180ms cool hold',
      ).toBe(true);

      // Additional 150ms (250ms total fresh hold) resolves rescue cleanly
      for (const dt of [50, 50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
      s.events.emit('shutdown');
    }

    // A2: Recycled pointerId UI-role tap evicting 'cool' resets manualCoolHoldMs
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      // Hold Cool Pad with pointerId=15 for 180ms
      s.input.emit('pointerdown', makePointer(15, coolX, coolY, true, true));
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      // Dropped pointerup -> same pointerId=15 taps top HUD band ('ui' role) evicting 'cool', then fresh finger #16 holds cool same frame
      s.input.emit('pointerdown', makePointer(15, 200, 30, true, true));
      expect(s.touchTracker.isCoolPadHeld()).toBe(false);
      s.input.emit('pointerdown', makePointer(16, coolX, coolY, true, true));
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);

      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(
        s.onboardingFlow.isThermalRescueActive(),
        'Recycled pointerId UI eviction MUST reset partial manualCoolHoldMs before same-frame resume',
      ).toBe(true);

      for (const dt of [50, 50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
      s.events.emit('shutdown');
    }

    // --- Part B [9f3b8fc7 P1-3b]: Cross-tab live Ash update during active settlement roll hits fastRollMatch ---
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 10 });
      scene.create();
      const s = scene as unknown as SceneTestAccess & {
        lastSettlementViewRef: { roll: { targetAshBalance: number; ashBalance: number } } | null;
        renderEndOverlay(...args: unknown[]): void;
      };

      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 900,
          outcome: 'defeat',
          finalTide: 3,
          kills: 20,
          score: 600,
        },
      ]);
      expect(s.lastRunSettlement).not.toBeNull();
      s.settlementRollMs = Math.min(200, SETTLEMENT_ROLL_DURATION_MS - 100);
      s.renderOverlays();

      // Simulate cross-tab storage write changing live wallet Ash far above settlement.newAshBalance
      const liveSyncedAsh = (s.lastRunSettlement?.newAshBalance ?? 30) + 150;
      const externalSave = {
        ...scene.getMetaStore().getState(),
        ash: liveSyncedAsh,
      };
      saveMetaSave(win.localStorage, externalSave);
      expect(scene.getMetaStore().syncFromStorage()).toBe(true);
      expect(scene.getMetaStore().getState().ash).toBe(liveSyncedAsh);

      // First render after cross-tab sync picks up new liveAshBalance target
      s.renderOverlays();
      const viewAfterSync = s.lastSettlementViewRef;
      expect(viewAfterSync).not.toBeNull();
      expect(viewAfterSync?.roll.targetAshBalance).toBe(liveSyncedAsh);

      const clearsAfterSync = s.overlayGfx.clearCalls;
      const getStateSpy = vi.spyOn(scene.getMetaStore(), 'getState');
      const renderEndSpy = vi.spyOn(s, 'renderEndOverlay');

      // 10 steady frames on the same integer counter tick MUST hit fastRollMatch with 0 getState(), 0 view rebuild, 0 redraws
      for (let i = 0; i < 10; i += 1) {
        s.renderOverlays();
      }
      expect(getStateSpy, 'fastRollMatch MUST skip metaStore.getState() during cross-tab live roll').not.toHaveBeenCalled();
      expect(s.lastSettlementViewRef, 'fastRollMatch MUST preserve lastSettlementViewRef identity').toBe(viewAfterSync);
      expect(s.overlayGfx.clearCalls, 'fastRollMatch MUST avoid repeated g.clear() redraws').toBe(clearsAfterSync);
      expect(renderEndSpy, 'fastRollMatch MUST avoid repeated renderEndOverlay calls').not.toHaveBeenCalled();

      // Advancing roll time to next integer counter step MUST invalidate fastRollMatch and redraw cleanly
      s.settlementRollMs = Math.min(550, SETTLEMENT_ROLL_DURATION_MS - 50);
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsAfterSync + 1);
      expect(renderEndSpy).toHaveBeenCalledTimes(1);
      expect(s.lastSettlementViewRef).not.toBe(viewAfterSync);
      expect(s.lastSettlementViewRef?.roll.ashBalance).toBeGreaterThan(viewAfterSync!.roll.ashBalance);

      // A second cross-tab live Ash sync MUST still invalidate via metaStoreRevision immediately
      const secondSyncedAsh = liveSyncedAsh + 200;
      saveMetaSave(win.localStorage, { ...scene.getMetaStore().getState(), ash: secondSyncedAsh });
      expect(scene.getMetaStore().syncFromStorage()).toBe(true);
      s.renderOverlays();
      expect(s.lastSettlementViewRef?.roll.targetAshBalance).toBe(secondSyncedAsh);

      getStateSpy.mockRestore();
      renderEndSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // --- Part C [a6be2992 P1-1]: Upgrade slot summary font fit cache & syncCameraViewport textResolution invalidation ---
    win.localStorage.removeItem(META_SAVE_KEY);
    win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess & {
        scale: { width: number; height: number };
        textResolution: number;
        syncCameraViewport(): void;
        renderUpgradeOverlay(g: unknown): void;
        upgradeCardSlots: Array<{
          badgeText: StubTextView;
          categoryText: StubTextView;
          titleText: StubTextView;
          summaryText: StubTextView & {
            height?: number;
            setFontSize(size: number | string): unknown;
            setLineSpacing(v: number): unknown;
          };
        }>;
      };

      s.sim.phase = 'upgrade';
      (s.sim as unknown as { upgradeChoices: unknown[] }).upgradeChoices = rollUpgradeChoices(
        s.sim as unknown as Parameters<typeof rollUpgradeChoices>[0],
        3,
      );
      s.enterUpgradePhase();

      const slot0Summary = s.upgradeCardSlots[0]!.summaryText;
      // Simulate real Canvas height overflow at >= 14px (res=2) and at >= 13px once textResolution increases to 3
      let overflowThresholdPx = 14;
      Object.defineProperty(slot0Summary, 'height', {
        configurable: true,
        get: () => (slot0Summary.fontSizePx >= overflowThresholdPx ? 200 : 42),
      });

      const setFontSizeSpy = vi.spyOn(slot0Summary, 'setFontSize');
      const setLineSpacingSpy = vi.spyOn(slot0Summary, 'setLineSpacing');

      // Initial render steps down from 14px -> 13px via the overflow guard and caches the fit
      s.renderOverlays();
      expect(slot0Summary.fontSizePx).toBe(13);
      expect(setFontSizeSpy).toHaveBeenCalledWith(13);

      // Repeated redraws (e.g. hover/pulse forcing renderUpgradeOverlay) MUST reuse cached fit with ZERO setFontSize/setLineSpacing thrashing
      setFontSizeSpy.mockClear();
      setLineSpacingSpy.mockClear();
      for (let i = 0; i < 5; i += 1) {
        s.renderUpgradeOverlay(s.overlayGfx);
      }
      expect(
        setFontSizeSpy,
        'Repeated renderUpgradeOverlay redraws MUST NOT reset & re-step summaryText.setFontSize()',
      ).not.toHaveBeenCalled();
      expect(
        setLineSpacingSpy,
        'Repeated renderUpgradeOverlay redraws MUST NOT thrash summaryText.setLineSpacing()',
      ).not.toHaveBeenCalled();
      expect(slot0Summary.fontSizePx).toBe(13);

      // Viewport resize changing textResolution (2 -> 3) MUST invalidate upgrade overlay cache & re-measure summary fit
      const prevRes = s.textResolution;
      const clearsBeforeResize = s.overlayGfx.clearCalls;
      overflowThresholdPx = 13; // At new textResolution=3, 13px overflows -> must step down to 12px
      s.scale.width = 1080;
      s.scale.height = 1920;
      s.syncCameraViewport();
      expect(s.textResolution).not.toBe(prevRes);

      s.renderOverlays();
      expect(
        s.overlayGfx.clearCalls,
        'syncCameraViewport textResolution change MUST invalidate upgrade overlay cache',
      ).toBe(clearsBeforeResize + 1);
      expect(slot0Summary.fontSizePx).toBe(12);

      // Steady redraws at new resolution MUST cache 12px cleanly with zero thrash
      setFontSizeSpy.mockClear();
      s.renderUpgradeOverlay(s.overlayGfx);
      expect(setFontSizeSpy).not.toHaveBeenCalled();
      expect(slot0Summary.fontSizePx).toBe(12);

      setFontSizeSpy.mockRestore();
      setLineSpacingSpy.mockRestore();
      s.events.emit('shutdown');
    }

    // --- Part D [a6be2992 P1-2]: Touch drag/hold inside Upgrade, Armory & Settlement modals refreshes touchTracker activity ---
    const modalCases: ReadonlyArray<{
      readonly label: string;
      readonly baseTimeMs: number;
      readonly enterModal: (s: SceneTestAccess) => void;
    }> = [
      {
        label: 'Upgrade modal',
        baseTimeMs: 1000,
        enterModal: (s) => {
          s.sim.phase = 'upgrade';
          (s.sim as unknown as { upgradeChoices: unknown[] }).upgradeChoices = rollUpgradeChoices(
            s.sim as unknown as Parameters<typeof rollUpgradeChoices>[0],
            3,
          );
          s.enterUpgradePhase();
        },
      },
      {
        label: 'Armory modal',
        baseTimeMs: 3000,
        enterModal: (s) => {
          s.openArmory(0);
        },
      },
      {
        label: 'Settlement modal',
        baseTimeMs: 5000,
        enterModal: (s) => {
          s.sim.phase = 'defeat';
          s.consumeSimEvents([
            {
              type: 'run_end',
              tick: 600,
              outcome: 'defeat',
              finalTide: 2,
              kills: 15,
              score: 300,
            },
          ]);
        },
      },
    ];

    for (const mc of modalCases) {
      win.localStorage.removeItem(META_SAVE_KEY);
      win.localStorage.removeItem(META_SAVE_BACKUP_KEY);
      nowClockMs = mc.baseTimeMs;
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // Enter touch mode via combat finger, then transition into modal (beginModalSession clears activeTouchPointerIds)
      s.input.emit('pointerdown', makePointer(1, 270, 500, true, true));
      expect(s.touchTracker.isTouchModeActive(), `${mc.label}: touch mode active`).toBe(true);
      mc.enterModal(s);
      expect(s.touchTracker.hasActiveTouchPointer(), `${mc.label}: modal session suppressed combat pointer`).toBe(false);

      // Advance past the 500ms quiet window, then drag/hold touch inside the modal -> MUST refresh lastTouchActivityMs
      nowClockMs = mc.baseTimeMs + TOUCH_MODE_MOUSE_EXIT_QUIET_MS + 50;
      s.input.emit('pointermove', makePointer(1, 272, 504, true, true));

      // Emulated mouse move 100ms later MUST NOT exit touch mode because the modal touch move refreshed activity
      nowClockMs += 100;
      s.input.emit('pointermove', makePointer(99, 270, 300, false, false));
      expect(
        s.touchTracker.isTouchModeActive(),
        `${mc.label}: touch move inside modal MUST keep touch mode active against mouse move 100ms later`,
      ).toBe(true);

      // Once a full quiet window elapses after the modal touch move, a real mouse move exits cleanly
      nowClockMs += TOUCH_MODE_MOUSE_EXIT_QUIET_MS;
      s.input.emit('pointermove', makePointer(99, 270, 300, false, false));
      expect(
        s.touchTracker.isTouchModeActive(),
        `${mc.label}: quiet mouse move after full quiet window exits touch mode`,
      ).toBe(false);
      s.events.emit('shutdown');
    }
  });

  it('58. [Audit 0b6aa45f P1-3] non-touch pointercancel & window pointercancel clear held RMB, computeHoldFire lockout & manualCoolHoldMs while touch aim stays active (touch cancel preserves RMB)', () => {
    const makeRmb = (
      id: number,
      pointerType = 'mouse',
      isDown = true,
      wasCanceled = false,
    ): PointerStub => ({
      id,
      x: 270,
      y: 420,
      button: 2,
      wasTouch: false,
      wasCanceled,
      pointerType,
      event: { pointerId: id, pointerType },
      isDown,
      leftButtonDown: () => false,
      rightButtonDown: () => isDown,
    });

    const runCase = (
      label: string,
      cancel: (s: SceneTestAccess) => void,
      expectRmbCleared: boolean,
    ): void => {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive(), `${label}: rescue armed`).toBe(true);

      // Hold desktop RMB (id=61) + active touch aim finger (id=62) + secondary touch finger (id=63)
      s.input.emit('pointerdown', makeRmb(61, 'mouse', true));
      s.input.emit('pointerdown', makePointer(62, 270, 500, true, true, 62));
      s.input.emit('pointerdown', makePointer(63, 220, 520, true, true, 63));
      expect(s.pointerDownRight, `${label}: RMB held`).toBe(true);
      expect(s.touchTracker.isAimPointerActive(), `${label}: touch aim held`).toBe(true);
      expect(s.computeHoldFire(), `${label}: RMB suppresses fire`).toBe(false);

      // Accumulate 180ms (< 250ms cool-hold threshold) while RMB is held
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive(), `${label}: still active at 180ms`).toBe(true);

      // Trigger cancel while touch aim finger (id=62) remains active
      cancel(s);
      expect(s.touchTracker.isAimPointerActive(), `${label}: aim stays active`).toBe(true);
      expect(s.pointerDownRight, `${label}: pointerDownRight`).toBe(!expectRmbCleared);
      expect(s.computeHoldFire(), `${label}: computeHoldFire unlocked iff RMB cleared`).toBe(
        expectRmbCleared,
      );

      if (expectRmbCleared) {
        // Engage Touch Cool Pad on the SAME frame (while touch aim finger 62 stays held):
        // holding 100ms MUST NOT resolve rescue (proves stale 180ms RMB hold was truly wiped!),
        // and holding +150ms more (250ms fresh cool hold) MUST genuinely resolve rescue (non-tautological!)
        const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
        const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
        s.input.emit('pointerdown', makePointer(65, coolX, coolY, true, true, 65));
        expect(s.touchTracker.isCoolPadHeld(), `${label}: Touch Cool Pad engaged`).toBe(true);
        for (const dt of [50, 50]) {
          s.sim.ashers.length = 0;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
          s.sim.turret.overheated = false;
          scene.update(t, dt);
          t += dt;
        }
        expect(
          s.onboardingFlow.isThermalRescueActive(),
          `${label}: 100ms fresh cool hold after cancel MUST NOT falsely resolve rescue`,
        ).toBe(true);
        for (const dt of [50, 50, 50]) {
          s.sim.ashers.length = 0;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
          s.sim.turret.overheated = false;
          scene.update(t, dt);
          t += dt;
        }
        expect(
          s.onboardingFlow.isThermalRescueActive(),
          `${label}: +150ms (250ms fresh cool hold) MUST resolve rescue`,
        ).toBe(false);
      } else {
        // Touch cancel preserved independent desktop RMB -> holding 100ms more (280ms total) resolves cleanly
        for (const dt of [50, 50]) {
          s.sim.ashers.length = 0;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
          s.sim.turret.overheated = false;
          scene.update(t, dt);
          t += dt;
        }
        expect(
          s.onboardingFlow.isThermalRescueActive(),
          `${label}: preserved RMB resolves after 280ms total`,
        ).toBe(false);
      }
      s.events.emit('shutdown');
    };

    // Touch cancels (Phaser & window, including empty pointerType on touch-owned pointerId) MUST preserve independently held desktop RMB
    runCase(
      'phaser touch pointercancel',
      (s) => s.input.emit('pointercancel', makePointer(63, 220, 520, true, false, 63, true)),
      false,
    );
    runCase(
      'window touch pointercancel',
      () => emitWindowEvent('pointercancel', { pointerType: 'touch', pointerId: 63 }),
      false,
    );
    runCase(
      'window empty-pointerType touch-owned pointercancel',
      () => emitWindowEvent('pointercancel', { pointerType: '', pointerId: 63 }),
      false,
    );

    // Non-touch cancels (Phaser & window mouse/pen/empty, plus wasCanceled pointerup/pointerupoutside with rightButtonDown still true)
    // MUST clear held RMB & manualCoolHoldMs even while touch aim stays active
    runCase(
      'phaser mouse pointercancel',
      (s) => s.input.emit('pointercancel', makeRmb(61, 'mouse', false, true)),
      true,
    );
    runCase(
      'phaser mouse wasCanceled pointerup (rightButtonDown=true)',
      (s) => s.input.emit('pointerup', makeRmb(61, 'mouse', true, true)),
      true,
    );
    runCase(
      'phaser mouse wasCanceled pointerupoutside (rightButtonDown=true)',
      (s) => s.input.emit('pointerupoutside', makeRmb(61, 'mouse', true, true)),
      true,
    );
    for (const pointerType of ['mouse', 'pen', ''] as const) {
      runCase(
        `window ${pointerType || 'empty'} pointercancel`,
        () => emitWindowEvent('pointercancel', { pointerType, pointerId: 61 }),
        true,
      );
    }
  });

  it('59. [Audit 7bbae207 P1-2 / P2-1 / P2-2] resets RMB & cool-hold on Upgrade/End entry, clears pointerDownLeft on recycled OOB/Cool-Pad aim eviction, and preserves desktop RMB on !isAimPointerActive touch cancels', () => {
    const makeRmb = (id: number, isDown = true): PointerStub => ({
      id,
      x: 270,
      y: 420,
      button: 2,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      event: { pointerId: id, pointerType: 'mouse' },
      isDown,
      leftButtonDown: () => false,
      rightButtonDown: () => isDown,
    });

    // Part A (P1-2): enterUpgradePhase() & freezeEndPhaseVisuals() clear pointerDownRight and manualCoolHoldMs
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      // Hold desktop RMB for 180ms (< 250ms cool-hold threshold)
      s.input.emit('pointerdown', makeRmb(1, true));
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.pointerDownRight).toBe(true);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      // At throttleTier=1 & 25% heat (outside redline), renderHud() emits full-width '停火散热' (#60a5fa) vs '待命散热' (#93c5fd)
      s.sim.turret.throttleTier = 1;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.25;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      s.renderHud();
      expect(s.heatStatusLabel.text).toContain('停火散热');
      expect(s.heatStatusLabel.style.color).toBe('#60a5fa');

      // Transition into Upgrade draft -> MUST clear pointerDownRight, HUD manual_pause text/color, and manualCoolHoldMs
      s.sim.phase = 'upgrade';
      s.enterUpgradePhase();
      expect(s.pointerDownRight).toBe(false);
      expect(s.pointerDownLeft).toBe(false);
      expect(s.leftClickBuffered).toBe(false);
      s.renderHud();
      expect(s.heatStatusLabel.text).toContain('待命散热');
      expect(s.heatStatusLabel.style.color).toBe('#93c5fd');
      s.sim.turret.throttleTier = 2;

      // Return to combat: holding RMB for only 100ms MUST NOT falsely resolve rescue (proves 180ms hold was cleared),
      // while +150ms (250ms fresh hold) MUST resolve rescue!
      s.sim.phase = 'combat';
      s.input.emit('pointerdown', makeRmb(2, true));
      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
      for (const dt of [50, 50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
      s.events.emit('shutdown');
    }

    // Part A2 (P1-2): freezeEndPhaseVisuals('defeat') clears pointerDownLeft, pointerDownRight, AND manualCoolHoldMs in a fresh scene
    {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      s.input.emit('pointerdown', makeRmb(3, true));
      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.pointerDownRight).toBe(true);
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);

      s.pointerDownLeft = true;
      s.leftClickBuffered = true;
      s.sim.phase = 'defeat';
      s.freezeEndPhaseVisuals('defeat');
      expect(s.pointerDownLeft).toBe(false);
      expect(s.pointerDownRight).toBe(false);
      expect(s.leftClickBuffered).toBe(false);

      // Verify manualCoolHoldMs was genuinely reset (100ms fresh hold stays active; +150ms resolves)
      s.sim.phase = 'combat';
      s.input.emit('pointerdown', makeRmb(4, true));
      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(true);
      for (const dt of [50, 50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive()).toBe(false);
      s.events.emit('shutdown');
    }

    // Part B (P2-1): Recycled activeAimPointerId hitting OOB or Touch Cool Pad clears pointerDownLeft & stops empty-road fire
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = 'combat';
      s.sim.ashers.length = 0;
      s.input.emit('pointerdown', makePointer(10, 270, 500, true, true, 10));
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.pointerDownLeft).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // Recycled pointerId=10 hits out-of-bounds bezel without prior pointerup
      s.input.emit('pointerdown', makePointer(10, -5, 400, true, true, 10));
      expect(s.touchTracker.isAimPointerActive()).toBe(false);
      expect(s.pointerDownLeft).toBe(false);
      expect(s.pillPointerCaptured).toBe(true);
      expect(s.computeHoldFire()).toBe(false);

      // Recycled pointerId=11 moves directly from highway onto Touch Cool Pad without prior pointerup
      s.input.emit('pointerdown', makePointer(11, 270, 500, true, true, 11));
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.pointerDownLeft).toBe(true);
      const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
      const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
      s.input.emit('pointerdown', makePointer(11, coolX, coolY, true, true, 11));
      expect(s.touchTracker.isAimPointerActive()).toBe(false);
      expect(s.touchTracker.isCoolPadHeld()).toBe(true);
      expect(s.pointerDownLeft).toBe(false);
      expect(s.computeHoldFire()).toBe(false);
      s.events.emit('shutdown');
    }

    // Part B2 (Audit 936c3218 P1): Non-touch desktop/pen recycled activeAimPointerId hitting OOB also evicts aim & clears pointerDownLeft
    {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = 'combat';
      s.sim.ashers.length = 0;
      s.input.emit('pointerdown', makePointer(0, 270, 500, false, true, 0));
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.pointerDownLeft).toBe(true);
      expect(s.computeHoldFire()).toBe(true);

      // Recycled desktop pointerId=0 hits OOB letterbox without prior pointerup
      s.input.emit('pointerdown', makePointer(0, -5, 400, false, true, 0));
      expect(s.touchTracker.isAimPointerActive()).toBe(false);
      expect(s.pointerDownLeft).toBe(false);
      expect(s.pillPointerCaptured).toBe(true);
      expect(s.computeHoldFire()).toBe(false);
      s.events.emit('shutdown');
    }

    // Part C (P2-2): Touch cancel paths when !isAimPointerActive() preserve independently held desktop RMB & cool hold
    const touchCancelCases: Array<{
      readonly label: string;
      readonly trigger: (s: SceneTestAccess) => void;
    }> = [
      {
        label: 'phaser touch wasCanceled pointerup (!aim)',
        trigger: (s) => s.input.emit('pointerup', makePointer(62, 270, 500, true, false, 62, true)),
      },
      {
        label: 'phaser touch pointercancel (!aim)',
        trigger: (s) =>
          s.input.emit('pointercancel', makePointer(62, 270, 500, true, false, 62, true)),
      },
      {
        label: 'window touchcancel matched changedTouches (!aim)',
        trigger: () =>
          emitWindowEvent('touchcancel', {
            changedTouches: [{ identifier: 62 }],
          }),
      },
      {
        label: 'window touch pointercancel (!aim)',
        trigger: () =>
          emitWindowEvent('pointercancel', {
            pointerType: 'touch',
            pointerId: 62,
          }),
      },
      {
        label: 'window empty-pointerType touch-owned pointercancel (!aim)',
        trigger: () =>
          emitWindowEvent('pointercancel', {
            pointerType: '',
            pointerId: 62,
          }),
      },
    ];

    for (const tc of touchCancelCases) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({
        onboarding: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.bannerTimerMs = 0;
      s.sim.ashers.length = 0;
      s.sim.tide = 2;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.92;
      s.sim.turret.overheated = false;
      scene.update(50, 50);
      expect(s.onboardingFlow.isThermalRescueActive(), `${tc.label}: rescue armed`).toBe(true);

      // Hold desktop RMB (id=61) + lone touch aim finger (id=62, touchIdentifier=62, no second aim finger)
      s.input.emit('pointerdown', makeRmb(61, true));
      s.input.emit('pointerdown', makePointer(62, 270, 500, true, true, 62, false, 62));
      expect(s.pointerDownRight, `${tc.label}: RMB held`).toBe(true);
      expect(s.touchTracker.isAimPointerActive(), `${tc.label}: lone touch aim active`).toBe(true);

      let t = 100;
      for (const dt of [50, 50, 50, 30]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(s.onboardingFlow.isThermalRescueActive(), `${tc.label}: active at 180ms`).toBe(true);

      // Cancel the lone touch finger -> !isAimPointerActive(), pointerDownLeft clears, desktop RMB & cool hold preserved!
      tc.trigger(s);
      expect(s.touchTracker.isAimPointerActive(), `${tc.label}: aim cleared`).toBe(false);
      expect(s.pointerDownLeft, `${tc.label}: touch fire cleared`).toBe(false);
      expect(s.pointerDownRight, `${tc.label}: desktop RMB preserved`).toBe(true);
      expect(s.computeHoldFire(), `${tc.label}: RMB still suppresses fire`).toBe(false);

      // +100ms more (280ms continuous RMB cool hold) MUST resolve Thermal Rescue cleanly
      for (const dt of [50, 50]) {
        s.sim.ashers.length = 0;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.sim.turret.overheated = false;
        scene.update(t, dt);
        t += dt;
      }
      expect(
        s.onboardingFlow.isThermalRescueActive(),
        `${tc.label}: preserved RMB finishes rescue at 280ms`,
      ).toBe(false);
      s.events.emit('shutdown');
    }
  });
});
