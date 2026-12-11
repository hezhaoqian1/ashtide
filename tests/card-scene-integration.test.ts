import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { EXPANSION_CARD_BY_ID, EXPANSION_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { FIELD_TUNINGS } from '../src/data/tunings.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  META_SAVE_BACKUP_KEY,
  META_SAVE_KEY,
  META_SAVE_SCHEMA_VERSION,
  computeMetaChecksum,
  createMetaSaveEnvelope,
  migrateAndSanitizeMetaSave,
} from '../src/meta/index.ts';
import {
  computeRelativeLuminance,
  getArchetypeVisualStyle,
  getRarityVisualStyle,
} from '../src/render/cardFaceVisuals.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_MAX_TIDES,
  DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS,
  ONBOARDING_T1_TEACHING_BUCKETS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  countEligibleUpgrades,
  getActiveSynergyPartners,
  getCardVisualMeta,
  getOrCreateExpansionMods,
  getThrottleTierSpec,
  rollUpgradeChoices,
  stepSim,
  type Asher,
  type DeployableEntity,
  type Projectile,
  type SimEvent,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';

// ---- Instrumented headless Phaser mock for Track C scene integration tests ----

interface RecordedTriangle {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedLine {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, RecordingGraphics, RecordingText } = vi.hoisted(() => {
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

  class RecGraphics {
    public clearCalls = 0;
    public arcCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public fillPathCalls = 0;
    public strokePathCalls = 0;
    public nanCount = 0;
    public triangles: RecordedTriangle[] = [];
    public lines: RecordedLine[] = [];
    public rects: RecordedRect[] = [];
    public pathPoints: Array<{ x: number; y: number }> = [];

    private curFillColor = 0xffffff;
    private curFillAlpha = 1;
    private curLineColor = 0xffffff;
    private curLineAlpha = 1;
    private curX = 0;
    private curY = 0;
    private hasPen = false;

    private checkFinite(...vals: number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i])) {
          this.nanCount += 1;
        }
      }
    }

    public resetStats(): void {
      this.clearCalls = 0;
      this.arcCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.fillPathCalls = 0;
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.triangles.length = 0;
      this.lines.length = 0;
      this.rects.length = 0;
      this.pathPoints.length = 0;
      this.hasPen = false;
    }

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.clearCalls += 1;
      this.triangles.length = 0;
      this.lines.length = 0;
      this.rects.length = 0;
      this.pathPoints.length = 0;
      this.hasPen = false;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(lineWidth: number, color: number, alpha = 1): this {
      this.checkFinite(lineWidth, color, alpha);
      this.curLineColor = color;
      this.curLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.rects.push({ x, y, w, h, color: this.curFillColor, alpha: this.curFillAlpha });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRoundedRectCalls += 1;
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRoundedRectCalls += 1;
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.triangles.push({
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
      });
      return this;
    }
    public arc(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.arcCalls += 1;
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkFinite(x0, y0, x1, y1);
      this.lines.push({ x0, y0, x1, y1, color: this.curLineColor, alpha: this.curLineAlpha });
      return this;
    }
    public beginPath(): this {
      this.hasPen = false;
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.curX = x;
      this.curY = y;
      this.hasPen = true;
      this.pathPoints.push({ x, y });
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      if (this.hasPen) {
        this.lines.push({
          x0: this.curX,
          y0: this.curY,
          x1: x,
          y1: y,
          color: this.curLineColor,
          alpha: this.curLineAlpha,
        });
      }
      this.curX = x;
      this.curY = y;
      this.hasPen = true;
      this.pathPoints.push({ x, y });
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

  class RecText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 64;
    public height = 18;
    public fontSize = 14;
    public lineSpacing = 0;
    public destroyed = false;
    public cjkWidthScale = 1;
    public readonly style: { color: string };
    public readonly wrapCallback?: (text: string, textObj: unknown) => string;
    public readonly context: {
      measureText: (s: string) => { width: number };
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: {
        color?: string;
        fontSize?: string;
        lineSpacing?: number;
        wordWrap?: { width?: number; callback?: (text: string, textObj: unknown) => string };
      },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
      this.wrapCallback = style?.wordWrap?.callback;
      if (style?.fontSize) {
        const parsed = Number.parseFloat(style.fontSize);
        if (Number.isFinite(parsed)) {
          this.fontSize = parsed;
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
                ? this.fontSize * this.cjkWidthScale
                : code === 32
                  ? this.fontSize * 0.34
                  : this.fontSize * 0.6;
          }
          return { width: w };
        },
      };
      this.recomputeMetrics();
    }

    private recomputeMetrics(): void {
      if (this.text.length === 0) {
        this.height = 0;
        return;
      }
      const wrapped = this.wrapCallback ? this.wrapCallback(this.text, this) : this.text;
      const lines = wrapped.split('\n');
      const lineCount = Math.max(1, lines.length);
      this.height =
        lineCount * (this.fontSize * 1.32) + Math.max(0, lineCount - 1) * this.lineSpacing;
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
      const parsed = typeof size === 'number' ? size : Number.parseFloat(size);
      if (Number.isFinite(parsed)) {
        this.fontSize = parsed;
        this.recomputeMetrics();
      }
      return this;
    }
    public setLineSpacing(spacing: number): this {
      this.lineSpacing = spacing;
      this.recomputeMetrics();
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
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class BaseScene {
    public readonly events = new Emitter();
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
      graphics: () => new RecGraphics(),
      image: () => new StubImage(),
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; fontSize?: string; lineSpacing?: number },
      ) => new RecText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: () => new StubKey(),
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

  return {
    MockSceneBase: BaseScene,
    RecordingGraphics: RecGraphics,
    RecordingText: RecText,
  };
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

import { AshtideScene, parseSceneQueryConfig } from '../src/game/AshtideScene.ts';

type RecGfxInstance = InstanceType<typeof RecordingGraphics>;
type RecTextInstance = InstanceType<typeof RecordingText>;

interface UpgradeSlotAccess {
  badgeText: RecTextInstance;
  categoryText: RecTextInstance;
  rarityText: RecTextInstance;
  synergyText: RecTextInstance;
  titleText: RecTextInstance;
  oneLinerText: RecTextInstance;
  summaryText: RecTextInstance;
  summaryLayoutText: string;
  summaryLayoutCompact: boolean | null;
  summaryLayoutAvailH: number;
  summaryLayoutTextRes: number;
  summaryLayoutFs: number;
  summaryLayoutLs: number;
}

interface SceneInternals {
  sim: SimState;
  worldGfx: RecGfxInstance;
  fxGfx: RecGfxInstance;
  hudGfx: RecGfxInstance;
  overlayGfx: RecGfxInstance;
  upgradeCardSlots: UpgradeSlotAccess[];
  upgradeDetailTitle: RecTextInstance;
  upgradeDetailBody: RecTextInstance;
  upgradeInputLockMs: number;
  pendingCardIndex: number | null;
  touchUpgradeDetailIndex: number;
  textResolution: number;
  lastUpgradeOverlayValid: boolean;
  upgradeSummaryCacheDirty: boolean;
  syncCameraViewport: () => void;
  resetUpgradeOverlayCache: (preserveTouchDetail?: boolean) => void;
  armoryNotice: string;
  handleArmoryCardAction: (
    entry: {
      readonly id: string;
      readonly name: string;
      readonly summary: string;
      readonly cost: number;
      readonly unlocked: boolean;
      readonly def: { readonly draftPolicy: { readonly excludedTurrets?: readonly string[] } };
    },
    slotIndex: number,
  ) => void;
  managedTexts: RecTextInstance[];
  hpLabel: RecTextInstance;
  onboardingHintLabel: RecTextInstance;
  armoryOpen: boolean;
  pointerDownLeft: boolean;
  visualTimeMs: number;
  aimX: number;
  aimY: number;
  aegisDischargeFlashMs: number;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  hitstopController: {
    trigger: (kind: 'kill' | 'crit' | 'boss_kill') => boolean;
    remainingMs: number;
    reset: () => void;
  };
  bossPresentation: {
    getState: () => {
      bar: { visible: boolean; alpha: number };
      warning: { warningActive: boolean; corridorAlpha: number; corridorLaneX: number; corridorColor: number; chevronPhase: number; warningIntensity: number };
      walkIn: { active: boolean };
    };
  };
  arcChainFxPool: Array<{ active: boolean; remainingMs: number }>;
  bankshotSparkFxPool: Array<{ active: boolean; remainingMs: number }>;
  overkillRingFxPool: Array<{ active: boolean; remainingMs: number; radius: number; angle: number }>;
  emberBurstFxPool: Array<{ active: boolean; remainingMs: number }>;
  quenchConeFxPool: Array<{
    active: boolean;
    remainingMs: number;
    rangePx: number;
    halfAngleRad: number;
  }>;
  fuelAirFxPool: Array<{ active: boolean; remainingMs: number; radiusPx: number }>;
  bulwarkSlamFxPool: Array<{ active: boolean; remainingMs: number; radiusPx: number }>;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  computeEffectiveNetHeatPerSec: () => number;
  renderWorld: (renderAlpha?: number) => void;
  renderHud: () => void;
  renderOverlays: () => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  getUpgradeCardLayout: (choiceCount: number) => {
    readonly compact: boolean;
    readonly cardH: number;
    readonly startY: number;
    readonly gap: number;
    readonly titleOffsetYWithOneLiner: number;
    readonly oneLinerOffsetY: number;
    readonly summaryOffsetY: number;
    readonly summaryOffsetYWithOneLiner: number;
    readonly safeBottomInset: number;
    readonly titleFontSizeWithOneLiner: number;
    readonly oneLinerFontSize: number;
  };
  settleRunOnce: (summary: {
    outcome: 'victory' | 'defeat';
    finalTide: number;
    kills: number;
  }) => unknown;
  isDevJumpMode: () => boolean;
  devCardsSelectedTurretId: TurretId | null;
  getSelectedArmoryTurretId: () => TurretId;
  handleArmoryTurretAction: (index: number, fromPointer?: boolean) => void;
  cachedMetaSaveFailed: boolean;
  onboardingFlow: {
    isDisabled: () => boolean;
  };
  recordOnboardingAim: (aimX: number, aimY: number) => void;
  endCooldownMs: number;
  spaceKey?: { emit: (event: string, ...args: unknown[]) => void };
}

interface MockWindowEnv {
  readonly location: { search: string };
  readonly localStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  readonly addEventListener: (type: string, listener: (event?: Event) => void) => void;
  readonly removeEventListener: (type: string, listener: (event?: Event) => void) => void;
  readonly dispatchWindowEvent: (type: string, event?: unknown) => void;
  readonly devicePixelRatio: number;
  __ashtideTelemetry?: (() => unknown) | undefined;
}

function createMockWindow(search: string, storageMap = new Map<string, string>()): MockWindowEnv {
  const listeners = new Map<string, Set<(event?: Event) => void>>();
  return {
    location: { search },
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    },
    addEventListener: (type: string, listener: (event?: Event) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener: (type: string, listener: (event?: Event) => void) => {
      listeners.get(type)?.delete(listener);
    },
    dispatchWindowEvent: (type: string, event?: unknown) => {
      const set = listeners.get(type);
      if (!set) {
        return;
      }
      for (const fn of Array.from(set)) {
        fn(event as Event);
      }
    },
    devicePixelRatio: 2,
  };
}

function asInternals(scene: AshtideScene): SceneInternals {
  return scene as unknown as SceneInternals;
}

function makeChoiceViewFromCardId(cardId: string): UpgradeChoiceView {
  const exp = EXPANSION_CARD_BY_ID[cardId];
  if (exp !== undefined) {
    return {
      id: exp.id,
      name: exp.name,
      category:
        exp.category === 'chassis'
          ? '炮体改造'
          : exp.category === 'ballistics'
            ? '弹道附加'
            : exp.category === 'survival'
              ? '生存'
              : '潮汐',
      summary: exp.ruleHook.ruleChangeSummary,
      kind: 'rule_card',
      archetype: exp.archetype,
      rarity: exp.rarity,
      oneLiner: exp.oneLiner,
    };
  }
  const base = CARD_BY_ID[cardId]!;
  const meta = getCardVisualMeta(cardId);
  return {
    id: base.id,
    name: base.name,
    category:
      base.category === 'chassis'
        ? '炮体改造'
        : base.category === 'ballistics'
          ? '弹道附加'
          : base.category === 'survival'
            ? '生存'
            : '潮汐',
    summary: base.ruleHook.ruleChangeSummary,
    kind: 'rule_card',
    archetype: meta?.archetype,
    rarity: meta?.rarity,
    oneLiner: meta?.oneLiner,
  };
}

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'ash_crawler',
    name: '蠕行灰者',
    archetype: 'crawler',
    x: 270,
    y: 360,
    vx: 0,
    vy: 20,
    radius: 17,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 1,
    speed: 58,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('Track C: Card Visuals & Batch 1 Battlefield Integration', () => {
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;
  const originalDocument = (globalThis as unknown as { document?: unknown }).document;
  let activeScenes: AshtideScene[] = [];

  function mountScene(search: string, storageMap = new Map<string, string>()): AshtideScene {
    const win = createMockWindow(search, storageMap);
    (globalThis as unknown as { window: MockWindowEnv }).window = win;
    const scene = new AshtideScene();
    scene.create();
    activeScenes.push(scene);
    return scene;
  }

  beforeEach(() => {
    activeScenes = [];
    (globalThis as unknown as { document: unknown }).document = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    for (const scene of activeScenes) {
      scene.events.emit('shutdown');
    }
    activeScenes = [];
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as unknown as { document?: unknown }).document;
    } else {
      (globalThis as unknown as { document?: unknown }).document = originalDocument;
    }
  });

  describe('1. URL ?cards= Query Config & Card Pool Isolation', () => {
    it('parses ?cards=all, ?cards=expansion, invalid/missing values, and keeps ?stress precedence & legacy equality intact', () => {
      // Legacy 5-key deep equality remains 100% intact for existing tests, while .devCardsMode reads null
      const emptyCfg = parseSceneQueryConfig('');
      expect(emptyCfg).toEqual({
        seed: null,
        stressTargetCount: 0,
        stressDisableHitstop: false,
        devStartTide: null,
        devTurretOverride: null,
      });
      expect(emptyCfg.devCardsMode).toBeNull();

      expect(parseSceneQueryConfig('?cards=all').devCardsMode).toBe('all');
      expect(parseSceneQueryConfig('?cards=expansion').devCardsMode).toBe('expansion');
      expect(parseSceneQueryConfig('?cards=ALL').devCardsMode).toBe('all');
      expect(parseSceneQueryConfig('?cards=%20Expansion%20').devCardsMode).toBe('expansion');

      for (const invalid of [
        '?cards=',
        '?cards=base',
        '?cards=bogus',
        '?cards=toString',
        '?cards=__proto__',
        '?tide=10',
      ]) {
        expect(parseSceneQueryConfig(invalid).devCardsMode, invalid).toBeNull();
      }

      // Free combination with ?seed, ?tide, ?turret
      const combo = parseSceneQueryConfig('?seed=77&tide=10&turret=ashlance&cards=all');
      expect(combo.seed).toBe(77);
      expect(combo.devStartTide).toBe(10);
      expect(combo.devTurretOverride).toBe('ashlance');
      expect(combo.devCardsMode).toBe('all');

      // ?stress takes strict precedence over ?cards
      const stressCfg = parseSceneQueryConfig('?stress=200&cards=all&tide=10');
      expect(stressCfg.stressTargetCount).toBe(200);
      expect(stressCfg.devCardsMode).toBeNull();
      expect(stressCfg.devStartTide).toBeNull();
    });

    it('injects all 35 cards on ?cards=all and pure 15 expansion cards on ?cards=expansion while leaving empty & bare ?tide=10 pools untouched', () => {
      // 1. ?cards=all -> all 35 implemented cards (filtered only by active turret exclusions),
      // keeps Armory accessible (isDevJumpMode() === false) while skipping meta localStorage persistence on run_end
      const allStorage = new Map<string, string>();
      const allScene = mountScene('?seed=42&cards=all', allStorage);
      const allInt = asInternals(allScene);
      expect(allInt.isDevJumpMode()).toBe(false);
      expect(allInt.onboardingHintLabel.text).toContain('[H] 军械库');
      const allSettlement = allInt.settleRunOnce({
        outcome: 'victory',
        finalTide: DEFAULT_MAX_TIDES,
        kills: 180,
      });
      expect(allSettlement).toBeNull();
      expect(allScene.getMetaStore().getState().ash).toBe(0);
      expect(allScene.getMetaStore().getState().stats.runsCompleted).toBe(0);
      expect(allStorage.size).toBe(0);

      // Verify onboardingFlow & end-screen confirm key never mutate localStorage or mis-open Armory under ?cards=all / ?cards=expansion
      const assertNoMetaOrOnboardingLeak = (
        label: string,
        scene: AshtideScene,
        internals: SceneInternals,
        storage: Map<string, string>,
        endPhase: 'victory' | 'defeat',
      ): void => {
        expect(internals.onboardingFlow.isDisabled(), `${label} onboarding disabled`).toBe(true);
        internals.recordOnboardingAim(220, 420);
        internals.recordOnboardingAim(300, 420); // >= 48px aim movement threshold
        internals.consumeSimEvents([
          {
            type: 'hit',
            tick: 10,
            targetId: 1,
            x: 220,
            y: 420,
            damage: 20,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 20,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
          { type: 'throttle_change', tick: 11, tier: 2, prevTier: 1 },
          {
            type: 'upgrade_picked',
            tick: 12,
            tide: 1,
            cardId: 'chassis-gearshift-surge',
            cardName: '换档脉涌',
            choiceIndex: 0,
          },
          {
            type: 'run_end',
            tick: 13,
            outcome: endPhase,
            finalTide: 5,
            kills: 75,
            score: 1200,
          },
        ]);
        // Advance 220 * 50ms = 11,000ms (> ONBOARDING_AIM_TIMEOUT_MS = 9,000ms)
        for (let f = 0; f < 220; f += 1) {
          scene.update((f + 1) * 50, 50);
        }
        expect(storage.size, `${label} storage stays untouched after onboarding events & timeout`).toBe(0);
        expect(scene.getMetaStore().getState().onboarding.completed, `${label} onboarding not completed`).toBe(false);

        const prevPhase = internals.sim.phase;
        internals.sim.phase = endPhase;
        internals.endCooldownMs = 0;
        internals.armoryOpen = false;
        expect(internals.spaceKey, `${label} spaceKey bound`).toBeDefined();
        internals.spaceKey!.emit('down', undefined, { repeat: false });
        expect(internals.armoryOpen, `${label} Space on non-settlement end screen must not open Armory`).toBe(false);
        internals.sim.phase = prevPhase;
      };

      assertNoMetaOrOnboardingLeak('?cards=all', allScene, allInt, allStorage, 'victory');

      // Standalone ?cards=expansion also skips meta persistence & onboarding writes so locked cards never pollute player save
      const expOnlyStorage = new Map<string, string>();
      const expOnlyScene = mountScene('?seed=42&cards=expansion', expOnlyStorage);
      const expOnlyInt = asInternals(expOnlyScene);
      expect(expOnlyInt.isDevJumpMode()).toBe(false);
      expect(
        expOnlyInt.settleRunOnce({ outcome: 'defeat', finalTide: 5, kills: 75 }),
      ).toBeNull();
      expect(expOnlyScene.getMetaStore().getState().ash).toBe(0);
      assertNoMetaOrOnboardingLeak('?cards=expansion', expOnlyScene, expOnlyInt, expOnlyStorage, 'defeat');
      const cardRequiresBurn = (c: (typeof ALL_IMPLEMENTED_UPGRADE_CARDS)[number]): boolean =>
        'requiresBurnSource' in c.draftPolicy && c.draftPolicy.requiresBurnSource === true;
      const simHasBurnSource = (sim: SimState): boolean =>
        (sim.turret.spec.burnDurationSec ?? 0) > 0 || sim.expansionMods?.hasEmberDetonator === true;

      allInt.sim.tide = DEFAULT_MAX_TIDES - 1;
      const allRolled = rollUpgradeChoices(allInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length + 5);
      const expectedAllForAshrain = ALL_IMPLEMENTED_UPGRADE_CARDS.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('ashrain') &&
          (!cardRequiresBurn(c) || simHasBurnSource(allInt.sim)),
      );
      expect(allRolled.length).toBe(expectedAllForAshrain.length);
      const allRolledIds = new Set(allRolled.map((c) => c.id));
      expect(allRolledIds.has('chassis-gearshift-surge')).toBe(true);
      expect(allRolledIds.has('ballistics-arc-pylon-beacon')).toBe(true);
      expect(allRolledIds.has('chassis-kill-vent')).toBe(true);
      expect(allRolledIds.has('ballistics-scorch-fuel-air')).toBe(false);

      // 2. ?cards=expansion (also combined with ?tide=10&turret=ashlance) -> pure 15 expansion cards
      const expScene = mountScene('?seed=42&tide=10&turret=ashlance&cards=expansion');
      const expInt = asInternals(expScene);
      expect(expInt.isDevJumpMode()).toBe(true);
      expect(expInt.sim.tide).toBe(10);
      expect(expInt.sim.turret.spec.id).toBe('ashlance');
      const expRolled = rollUpgradeChoices(expInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length + 5);
      const expPoolIds = new Set<string>([
        ...expInt.sim.appliedUpgrades.filter((id) => id in EXPANSION_CARD_BY_ID),
        ...expRolled.map((c) => c.id),
      ]);
      const expectedExpForAshlance = EXPANSION_IMPLEMENTED_CARDS.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('ashlance') &&
          (!cardRequiresBurn(c) || simHasBurnSource(expInt.sim) || expPoolIds.has(c.id)),
      );
      expect(EXPANSION_UPGRADE_CARDS.length).toBe(15);
      expect(Object.keys(TURRET_BY_ID).length).toBeGreaterThanOrEqual(6);
      expect(expPoolIds.size).toBe(expectedExpForAshlance.length);
      for (const id of expPoolIds) {
        expect(id in EXPANSION_CARD_BY_ID, `unexpected baseline card ${id} in ?cards=expansion`).toBe(
          true,
        );
      }

      // 3. Empty query -> starter metaStore pool + eligible expansion cards (locked baseline cards stay locked)
      const normalScene = mountScene('');
      const normalInt = asInternals(normalScene);
      const starterCards = normalScene.getMetaStore().buildSimOptions().upgradeCards;
      normalInt.sim.tide = 10;
      const expectedNormalPool = [
        ...starterCards,
        ...EXPANSION_IMPLEMENTED_CARDS.filter(
          (exp) => !starterCards.some((base) => base.id === exp.id),
        ),
      ];
      expect(countEligibleUpgrades(normalInt.sim)).toBe(
        expectedNormalPool.filter(
          (c) =>
            !(c.draftPolicy.excludedTurrets ?? []).includes('ashrain') &&
            (!cardRequiresBurn(c) || simHasBurnSource(normalInt.sim)),
        ).length,
      );
      const normalRolled = rollUpgradeChoices(normalInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length);
      const normalRolledIds = new Set(normalRolled.map((c) => c.id));
      for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
        const excludedOnAshrain =
          (expCard.draftPolicy.excludedTurrets ?? []).includes('ashrain') ||
          (cardRequiresBurn(expCard) && !simHasBurnSource(normalInt.sim));
        expect(normalRolledIds.has(expCard.id)).toBe(!excludedOnAshrain);
      }
      // Applying #36 unlocks #37 on ashrain immediately!
      expect(applyUpgradeCard(normalInt.sim, 'ballistics-ember-detonator')).toBe(true);
      expect(
        rollUpgradeChoices(normalInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length).some(
          (c) => c.id === 'ballistics-scorch-fuel-air',
        ),
      ).toBe(true);

      // 4. Bare ?seed=42&tide=10&turret=tidereel -> full ALL_IMPLEMENTED_UPGRADE_CARDS (baseline + expansion)
      const bareDevScene = mountScene('?seed=42&tide=10&turret=tidereel');
      const bareDevInt = asInternals(bareDevScene);
      const bareDevRolled = rollUpgradeChoices(
        bareDevInt.sim,
        ALL_IMPLEMENTED_UPGRADE_CARDS.length,
      );
      const allIdSet = new Set(ALL_IMPLEMENTED_UPGRADE_CARDS.map((c) => c.id));
      const bareDevUnion = new Set<string>([
        ...bareDevInt.sim.appliedUpgrades.filter((id) => allIdSet.has(id)),
        ...bareDevRolled.map((c) => c.id),
      ]);
      const appliedExclGroups = new Set(
        bareDevInt.sim.appliedUpgrades
          .map((id) => ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.id === id)?.draftPolicy.exclusiveGroup)
          .filter((g): g is string => typeof g === 'string' && g.length > 0),
      );
      const expectedAllTidereel = ALL_IMPLEMENTED_UPGRADE_CARDS.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('tidereel') &&
          (!cardRequiresBurn(c) || simHasBurnSource(bareDevInt.sim) || bareDevUnion.has(c.id)) &&
          (bareDevUnion.has(c.id) ||
            !c.draftPolicy.exclusiveGroup ||
            !appliedExclGroups.has(c.draftPolicy.exclusiveGroup)),
      );
      expect(bareDevUnion.size).toBe(expectedAllTidereel.length);
      expect(
        EXPANSION_IMPLEMENTED_CARDS.some(
          (c) => !(c.draftPolicy.excludedTurrets ?? []).includes('tidereel') && bareDevUnion.has(c.id),
        ),
      ).toBe(true);

      // 5. Cinderlob natively satisfies requiresBurnSource for #37
      const cinderBurnScene = mountScene('?seed=42&tide=10&turret=cinderlob&cards=all');
      const cinderBurnInt = asInternals(cinderBurnScene);
      const cinderBurnIds = new Set<string>([
        ...cinderBurnInt.sim.appliedUpgrades,
        ...rollUpgradeChoices(cinderBurnInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length).map((c) => c.id),
      ]);
      expect(cinderBurnIds.has('ballistics-scorch-fuel-air')).toBe(true);
    });

    it('normal-start runs across 10 seeds (+ seed=11) with fresh save surface avg >= 4 new cards per run with zero back-to-back repeats and zero 0-new runs', () => {
      const expIdSet = new Set(EXPANSION_IMPLEMENTED_CARDS.map((c) => c.id));
      let totalExpOffers = 0;
      let totalUniqueExp = 0;
      let backToBackRepeats = 0;
      const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

      for (const seed of seeds) {
        const scene = mountScene(`?seed=${seed}`);
        const internals = asInternals(scene);
        const sim = internals.sim;
        const uniqueExp = new Set<string>();
        let prevOfferedRuleIds: readonly string[] = [];

        // Play deterministically through Tides 1..12 (rule drafts + tuning drafts)
        for (let tick = 0; tick < 60 * 480 && sim.tide <= 12 && sim.phase !== 'defeat' && sim.phase !== 'victory'; tick += 1) {
          if (sim.phase === 'upgrade') {
            if (sim.activeDraftKind === 'rule_card') {
              const curIds = sim.upgradeChoices.map((c) => c.id);
              if (prevOfferedRuleIds.length > 0) {
                for (const id of curIds) {
                  if (prevOfferedRuleIds.includes(id)) {
                    backToBackRepeats += 1;
                  }
                }
              }
              prevOfferedRuleIds = curIds;
              for (const id of curIds) {
                if (expIdSet.has(id)) {
                  totalExpOffers += 1;
                  uniqueExp.add(id);
                }
              }
            }
            stepSim(sim, { aimX: 270, aimY: 220, holdFire: false, throttleTier: 2, selectedCardIndex: 0 });
          } else {
            let ax = 270;
            let ay = 220;
            if (sim.ashers.length > 0) {
              let best = sim.ashers[0]!;
              for (let i = 1; i < sim.ashers.length; i += 1) {
                if (sim.ashers[i]!.y > best.y) {
                  best = sim.ashers[i]!;
                }
              }
              ax = best.x;
              ay = best.y;
            }
            const heatCap = sim.expansionMods?.hasRedlineGovernor ? 78 : 85;
            const fire = !sim.turret.overheated && sim.turret.heat < heatCap;
            stepSim(sim, { aimX: ax, aimY: ay, holdFire: fire, throttleTier: fire ? 2 : 0 });
          }
        }
        expect(uniqueExp.size, `seed=${seed} must surface at least 3 distinct expansion cards`).toBeGreaterThanOrEqual(3);
        totalUniqueExp += uniqueExp.size;
      }

      expect(totalExpOffers / seeds.length).toBeGreaterThanOrEqual(4);
      expect(totalUniqueExp / seeds.length).toBeGreaterThanOrEqual(4);
      expect(backToBackRepeats).toBe(0);
    }, 30_000);

    it('Wave-6 BUG-1 Part A: read-only URL modes perform zero localStorage writes during create() even on v1 legacy, missing .bak, or corrupt saves', () => {
      const makeV1Raw = (ash: number): string => {
        const payload = {
          ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
          schemaVersion: 1,
        };
        const checksum = computeMetaChecksum(payload);
        return JSON.stringify({ v: 1, checksum, payload });
      };
      const makeV2Raw = (overrides: Parameters<typeof migrateAndSanitizeMetaSave>[0]): string =>
        JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

      const readOnlyQueries = [
        '?cards=all',
        '?cards=expansion',
        '?stress=100',
        '?tide=20',
        '?turret=ashlance',
      ] as const;

      const fixtures: ReadonlyArray<{
        readonly name: string;
        readonly seed: () => Map<string, string>;
        readonly expectedAsh: number;
      }> = [
        {
          name: 'v1_legacy_save',
          seed: () => new Map([[META_SAVE_KEY, makeV1Raw(160)]]),
          expectedAsh: 160,
        },
        {
          name: 'v2_missing_bak',
          seed: () => new Map([[META_SAVE_KEY, makeV2Raw({ ash: 215, totalAshEarned: 215 })]]),
          expectedAsh: 215,
        },
        {
          name: 'corrupt_primary_with_valid_bak',
          seed: () =>
            new Map([
              [META_SAVE_KEY, '{corrupt-primary'],
              [META_SAVE_BACKUP_KEY, makeV2Raw({ ash: 190, totalAshEarned: 190 })],
            ]),
          expectedAsh: 190,
        },
        {
          name: 'corrupt_primary_without_bak',
          seed: () => new Map([[META_SAVE_KEY, '{corrupt-only']]),
          expectedAsh: 0,
        },
      ];

      for (const query of readOnlyQueries) {
        for (const fixture of fixtures) {
          const storageMap = fixture.seed();
          const snapshotBefore = new Map(storageMap);
          const win = createMockWindow(query, storageMap);
          const setItemSpy = vi.spyOn(win.localStorage, 'setItem');
          const removeItemSpy = vi.spyOn(win.localStorage, 'removeItem');
          (globalThis as unknown as { window: MockWindowEnv }).window = win;

          const scene = new AshtideScene();
          scene.create();
          activeScenes.push(scene);

          expect(
            setItemSpy,
            `${query} (${fixture.name}): create() must not call localStorage.setItem`,
          ).not.toHaveBeenCalled();
          expect(
            removeItemSpy,
            `${query} (${fixture.name}): create() must not call localStorage.removeItem`,
          ).not.toHaveBeenCalled();
          expect(
            Array.from(storageMap.entries()),
            `${query} (${fixture.name}): storage contents must stay byte-for-byte identical`,
          ).toEqual(Array.from(snapshotBefore.entries()));
          expect(
            scene.getMetaStore().getState().ash,
            `${query} (${fixture.name}): loaded in-memory ash matches fixture`,
          ).toBe(fixture.expectedAsh);
          expect(
            scene.getMetaStore().getLastSaveResult().ok,
            `${query} (${fixture.name}): no fake lastSaveFailed banner`,
          ).toBe(true);
          expect(
            scene.getMetaStore().syncFromStorage(),
            `${query} (${fixture.name}): O(1) steady-state sync returns false`,
          ).toBe(false);
        }
      }
    });

    it('Wave-6 BUG-1 Part B: cross-tab storage event under ?cards=all & ?cards=expansion preserves devCardsSelectedTurretId while still unlocked', () => {
      const makeV2Raw = (overrides: Parameters<typeof migrateAndSanitizeMetaSave>[0]): string =>
        JSON.stringify(createMetaSaveEnvelope(migrateAndSanitizeMetaSave(overrides)));

      for (const query of ['?seed=42&cards=all', '?seed=42&cards=expansion'] as const) {
        const storageMap = new Map<string, string>();
        const initialRaw = makeV2Raw({
          ash: 100,
          totalAshEarned: 100,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        });
        storageMap.set(META_SAVE_KEY, initialRaw);
        storageMap.set(META_SAVE_BACKUP_KEY, initialRaw);

        const win = createMockWindow(query, storageMap);
        const setItemSpy = vi.spyOn(win.localStorage, 'setItem');
        const removeItemSpy = vi.spyOn(win.localStorage, 'removeItem');
        (globalThis as unknown as { window: MockWindowEnv }).window = win;

        const scene = new AshtideScene();
        scene.create();
        activeScenes.push(scene);
        const s = asInternals(scene);

        // Select unlocked ridgebreaker in Armory (index 1 in META_TURRET_UNLOCKS)
        const ridgeIndex = scene
          .getMetaStore()
          .getCatalogSnapshot()
          .turrets.findIndex((t) => t.id === 'ridgebreaker');
        expect(ridgeIndex).toBeGreaterThanOrEqual(0);
        s.handleArmoryTurretAction(ridgeIndex);
        expect(s.devCardsSelectedTurretId).toBe('ridgebreaker');
        expect(s.getSelectedArmoryTurretId()).toBe('ridgebreaker');
        expect(setItemSpy).not.toHaveBeenCalled();

        // Another tab writes updated v2 save (more Ash + new unlocked turret, primary selectedTurretId still ashrain)
        const updatedRaw = makeV2Raw({
          ash: 340,
          totalAshEarned: 340,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain', 'ridgebreaker', 'ashlance'],
        });
        storageMap.set(META_SAVE_KEY, updatedRaw);
        storageMap.set(META_SAVE_BACKUP_KEY, updatedRaw);
        win.dispatchWindowEvent('storage', { key: META_SAVE_KEY });

        // Store synced cross-tab state AND preserved devCardsSelectedTurretId!
        expect(scene.getMetaStore().getState().ash).toBe(340);
        expect(scene.getMetaStore().getState().unlockedTurretIds).toContain('ashlance');
        expect(
          s.devCardsSelectedTurretId,
          `${query}: cross-tab storage event must not wipe still-unlocked devCardsSelectedTurretId`,
        ).toBe('ridgebreaker');
        expect(s.getSelectedArmoryTurretId()).toBe('ridgebreaker');
        expect(setItemSpy).not.toHaveBeenCalled();
        expect(removeItemSpy).not.toHaveBeenCalled();

        // New run starts with preserved ridgebreaker override
        s.startNewRun(43);
        expect(s.sim.turret.spec.id).toBe('ridgebreaker');
        expect(META_SAVE_SCHEMA_VERSION).toBe(2);

        // If a store update no longer includes the selected turret as unlocked, devCardsSelectedTurretId clears cleanly
        scene.getMetaStore().resetForTesting({
          ash: 0,
          selectedTurretId: 'ashrain',
          unlockedTurretIds: ['ashrain'],
        });
        expect(s.devCardsSelectedTurretId).toBeNull();
        expect(s.getSelectedArmoryTurretId()).toBe('ashrain');
        expect(setItemSpy).not.toHaveBeenCalled();
        expect(removeItemSpy).not.toHaveBeenCalled();
      }
    });
  });

  describe('2. Procedural Card Face Upgrade, Synergy Pills, 4-Choice Compact Fit & Flash-OFF Cache', () => {
    it('renders expansion & baseline cards with archetype labels, rarity pills, oneLiner, synergy badges, and zero arc/roundedRect/fillPath', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'upgrade';
      s.sim.activeDraftKind = 'rule_card';
      s.sim.appliedUpgrades = [];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-redline-governor'), // thermal / relic (expansion)
        makeChoiceViewFromCardId('ballistics-arc-conductor'), // chain / rare (expansion)
        makeChoiceViewFromCardId('chassis-kill-vent'), // thermal / common (baseline)
      ];

      s.overlayGfx.resetStats();
      s.renderOverlays();

      expect(s.overlayGfx.arcCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.nanCount).toBe(0);
      expect(s.overlayGfx.triangles.length).toBeGreaterThan(20);

      // Slot 0: Relic thermal expansion card
      const slot0 = s.upgradeCardSlots[0]!;
      expect(slot0.badgeText.visible).toBe(true);
      expect(slot0.badgeText.text).toBe('[1]');
      expect(slot0.badgeText.x).toBeGreaterThan(86); // strictly clear of top-left archetype icon plinth
      expect(slot0.categoryText.visible).toBe(true);
      expect(slot0.categoryText.text).toBe(getArchetypeVisualStyle('thermal').label);
      expect(slot0.categoryText.x).toBeGreaterThan(slot0.badgeText.x + 24);
      expect(slot0.rarityText.visible).toBe(true);
      expect(slot0.rarityText.text).toBe(getRarityVisualStyle('relic').pipLabel);
      expect(slot0.rarityText.x).toBeGreaterThan(360);
      expect(slot0.synergyText.visible).toBe(false);
      expect(slot0.titleText.text).toBe('红线稳压阀');
      expect(slot0.oneLinerText.visible).toBe(false);
      expect(slot0.summaryText.visible).toBe(true);
      expect(slot0.summaryText.text).toBe(getCardVisualMeta('chassis-redline-governor')!.cardSummary);
      expect(slot0.summaryText.y).toBeGreaterThan(slot0.titleText.y);

      // Slot 1: Rare chain expansion card
      const slot1 = s.upgradeCardSlots[1]!;
      expect(slot1.categoryText.text).toBe(getArchetypeVisualStyle('chain').label);
      expect(slot1.rarityText.text).toBe(getRarityVisualStyle('rare').pipLabel);
      expect(slot1.oneLinerText.visible).toBe(false);
      expect(slot1.summaryText.text).toBe(getCardVisualMeta('ballistics-arc-conductor')!.cardSummary);

      // Slot 2: Common thermal baseline card
      const slot2 = s.upgradeCardSlots[2]!;
      expect(slot2.categoryText.text).toBe(getArchetypeVisualStyle('thermal').label);
      expect(slot2.rarityText.text).toBe(getRarityVisualStyle('common').pipLabel);
      expect(slot2.oneLinerText.visible).toBe(false);
      expect(slot2.summaryText.text).toBe(getCardVisualMeta('chassis-kill-vent')!.cardSummary);

      // Hovering slot 0 reveals exact numeric detail panel below cards without overlapping
      s.upgradeInputLockMs = 0;
      s.aimX = 270;
      s.aimY = 260;
      s.renderOverlays();
      expect(s.upgradeDetailTitle.visible).toBe(true);
      expect(s.upgradeDetailTitle.text).toContain('红线稳压阀');
      expect(s.upgradeDetailBody.visible).toBe(true);
      expect(s.upgradeDetailBody.text).toBe(getCardVisualMeta('chassis-redline-governor')!.detailSummary);
      expect(s.upgradeDetailTitle.y).toBeGreaterThan(744);
      expect(s.upgradeDetailBody.y + s.upgradeDetailBody.height).toBeLessThan(906);
      expect(s.overlayGfx.arcCalls).toBe(0);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);

      // Moving cursor off cards hides detail panel
      s.aimX = 10;
      s.aimY = 10;
      s.renderOverlays();
      expect(s.upgradeDetailTitle.visible).toBe(false);
      expect(s.upgradeDetailBody.visible).toBe(false);

      // Touch long-press (>= 320ms) reveals detail panel without picking card; short tap (< 320ms) picks card
      let fakeNow = 1000;
      const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
      try {
        const makeTouchPtr = (x: number, y: number, id = 11) => ({
          x,
          y,
          id,
          wasTouch: true,
          button: 0,
          wasCanceled: false,
          isDown: true,
          leftButtonDown: () => true,
          rightButtonDown: () => false,
        });
        s.pendingCardIndex = null;
        const inputEmitter = scene.input as unknown as {
          emit: (event: string, ...args: unknown[]) => void;
        };
        // Long press slot 1 (y ~ 440 in 3-choice layout)
        inputEmitter.emit('pointerdown', makeTouchPtr(270, 440, 11));
        fakeNow = 1360; // 360ms >= 320ms long-press threshold
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(true);
        expect(s.upgradeDetailTitle.text).toContain('导弧磁锚');
        expect(s.upgradeDetailBody.text).toBe(getCardVisualMeta('ballistics-arc-conductor')!.detailSummary);
        // Releasing after long press keeps detail panel visible and MUST NOT pick card
        inputEmitter.emit('pointerup', makeTouchPtr(270, 440, 11));
        expect(s.pendingCardIndex).toBeNull();
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(true);

        // Detail panel stays hidden during upgradeInputLockMs > 0 even if touchUpgradeDetailIndex is set
        s.upgradeInputLockMs = 120;
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(false);
        expect(s.upgradeDetailBody.visible).toBe(false);
        s.upgradeInputLockMs = 0;
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(true);

        // Tapping blank space outside cards clears touchUpgradeDetailIndex
        fakeNow = 1420;
        inputEmitter.emit('pointerdown', makeTouchPtr(10, 10, 13));
        inputEmitter.emit('pointerup', makeTouchPtr(10, 10, 13));
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(false);
        expect(s.touchUpgradeDetailIndex).toBe(-1);

        // Sliding finger outside touch threshold cancels pending long-press cleanly
        fakeNow = 1440;
        inputEmitter.emit('pointerdown', makeTouchPtr(270, 440, 14));
        inputEmitter.emit('pointermove', makeTouchPtr(340, 440, 14));
        fakeNow = 1900;
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(false);
        inputEmitter.emit('pointerup', makeTouchPtr(340, 440, 14));
        expect(s.pendingCardIndex).toBeNull();

        // pointercancel cancels pending long-press cleanly
        fakeNow = 1920;
        inputEmitter.emit('pointerdown', makeTouchPtr(270, 440, 15));
        inputEmitter.emit('pointercancel', makeTouchPtr(270, 440, 15));
        fakeNow = 2400;
        s.renderOverlays();
        expect(s.upgradeDetailTitle.visible).toBe(false);

        // Phase exit / re-entry clears touchUpgradeDetailIndex even before an overlay redraw
        fakeNow = 2450;
        inputEmitter.emit('pointerdown', makeTouchPtr(270, 440, 16));
        fakeNow = 2850;
        inputEmitter.emit('pointerup', makeTouchPtr(270, 440, 16));
        expect(s.touchUpgradeDetailIndex).toBe(1);
        s.enterUpgradePhase();
        expect(s.touchUpgradeDetailIndex).toBe(-1);
        s.upgradeInputLockMs = 0;

        // Short tap (< 320ms) on slot 2 (y ~ 620) clears detail panel and queues card 2
        fakeNow = 2900;
        inputEmitter.emit('pointerdown', makeTouchPtr(270, 620, 12));
        fakeNow = 3020; // 120ms < 320ms
        inputEmitter.emit('pointerup', makeTouchPtr(270, 620, 12));
        expect(s.pendingCardIndex).toBe(2);
        s.pendingCardIndex = null;
        // Restore mouse mode cleanly for subsequent assertions
        fakeNow = 3200;
        inputEmitter.emit('pointerdown', {
          x: 10,
          y: 10,
          id: 1,
          wasTouch: false,
          button: 0,
          wasCanceled: false,
          isDown: true,
          leftButtonDown: () => true,
          rightButtonDown: () => false,
        });
      } finally {
        perfSpy.mockRestore();
      }

      // Armory card click notice uses plain cardSummary (never leaks raw "30 单位" from src/data/cards.ts)
      const shrapnelCard = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
        (c) => c.id === 'ballistics-shrapnel-deathburst',
      )!;
      s.handleArmoryCardAction(
        {
          id: shrapnelCard.id,
          name: shrapnelCard.name,
          summary: shrapnelCard.ruleHook.ruleChangeSummary,
          cost: 85,
          unlocked: true,
          def: { draftPolicy: { excludedTurrets: shrapnelCard.draftPolicy.excludedTurrets } },
        },
        0,
      );
      expect(s.armoryNotice).not.toMatch(/单位|路宽|x\s*[∈=]|y\s*[∈=]/);
      expect(s.armoryNotice).toContain('击杀灰者立刻炸出范围碎壳');

      // Unused Slot 3 must have ALL 7 managed text objects hidden
      const slot3 = s.upgradeCardSlots[3]!;
      expect(slot3.badgeText.visible).toBe(false);
      expect(slot3.categoryText.visible).toBe(false);
      expect(slot3.rarityText.visible).toBe(false);
      expect(slot3.synergyText.visible).toBe(false);
      expect(slot3.titleText.visible).toBe(false);
      expect(slot3.oneLinerText.visible).toBe(false);
      expect(slot3.summaryText.visible).toBe(false);

      // Acquiring a synergy partner invalidates overlay cache and shows centered 协同 pill
      s.sim.appliedUpgrades = ['chassis-gearshift-surge', 'ballistics-arc-pylon-beacon'];
      const clearsBefore = s.overlayGfx.clearCalls;
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsBefore + 1);
      expect(slot0.synergyText.visible).toBe(true);
      expect(slot0.synergyText.text).toBe('协同');
      expect(slot0.synergyText.x).toBeLessThan(slot0.rarityText.x - 40);
      expect(slot1.synergyText.visible).toBe(true);
      expect(slot1.synergyText.text).toBe('协同');
      expect(slot2.synergyText.visible).toBe(true); // chassis-kill-vent synergizes with chassis-gearshift-surge
    });

    it('[R2-B] recognizes bidirectional 协同 synergy partners (reverse + forward) without false positives or prototype-key crashes', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'upgrade';
      s.sim.activeDraftKind = 'rule_card';

      // 1. Reverse synergy: owning ballistics-ricochet-edge lights up 协同 on offered tide-narrow-choke
      s.sim.appliedUpgrades = ['ballistics-ricochet-edge'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('tide-narrow-choke'),
        makeChoiceViewFromCardId('ballistics-trifurcate-prism'),
        makeChoiceViewFromCardId('chassis-charge-capacitor'),
      ];
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 2. Reverse synergy: owning chassis-shoulder-autocannon lights up 协同 on offered ballistics-skewer-rupture
      s.sim.appliedUpgrades = ['chassis-shoulder-autocannon'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('ballistics-skewer-rupture'),
        makeChoiceViewFromCardId('survival-ablative-plates'),
        makeChoiceViewFromCardId('ballistics-gravity-tether'),
      ];
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 3. Reverse synergy: owning chassis-kill-vent lights up 协同 on offered chassis-gearshift-surge
      s.sim.appliedUpgrades = ['chassis-kill-vent'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-gearshift-surge'),
        makeChoiceViewFromCardId('ballistics-ricochet-edge'),
        makeChoiceViewFromCardId('survival-ablative-plates'),
      ];
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 4. Forward synergy still works & Tide-2 field tuning in appliedUpgrades does not interfere
      s.sim.appliedUpgrades = ['tide-narrow-choke', 'tuning-bulkhead-brace'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('ballistics-ricochet-edge'),
        makeChoiceViewFromCardId('survival-ablative-plates'),
        makeChoiceViewFromCardId('chassis-kill-vent'),
      ];
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 5. Prototype keys in appliedUpgrades or offered choice IDs never throw and never light up 协同
      s.sim.appliedUpgrades = ['constructor', 'toString', '__proto__'];
      s.sim.upgradeChoices = [
        {
          id: 'constructor',
          name: '原型测试卡',
          category: '炮体改造',
          summary: '测试原型键安全性',
          kind: 'rule_card',
        },
        makeChoiceViewFromCardId('tide-narrow-choke'),
        makeChoiceViewFromCardId('chassis-kill-vent'),
      ];
      expect(() => s.renderOverlays()).not.toThrow();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 6. Real Tide-3 state (T1 card + T2 tuning in appliedUpgrades) lights up reverse 协同 cleanly, and self-ID never false-positives
      s.sim.appliedUpgrades = ['ballistics-ricochet-edge', 'tuning-bulkhead-brace'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('tide-narrow-choke'),
        makeChoiceViewFromCardId('ballistics-ricochet-edge'),
        makeChoiceViewFromCardId('survival-ablative-plates'),
      ];
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);
    });

    it('[T3-SameArch-1] renders Tier-A 协同 (2 diamonds, alpha 1) and Tier-B 同系 (1 diamond, alpha 0.82) across ALL 6 starter ashrain T1 teaching cards on onboarding Tide 3 (100% build-anchor affordance)', () => {
      const countDiamondGlyphTriangles = (
        gfx: RecGfxInstance,
        slot: UpgradeSlotAccess,
        borderHex: number,
        expectedAlpha: number,
      ): number => {
        const minX = slot.synergyText.x - 45;
        const maxX = slot.synergyText.x - 10;
        const minY = slot.synergyText.y - 4.5;
        const maxY = slot.synergyText.y + 4.5;
        let count = 0;
        for (let i = 0; i < gfx.triangles.length; i += 1) {
          const tri = gfx.triangles[i]!;
          if (tri.color !== borderHex || Math.abs(tri.alpha - expectedAlpha) > 1e-4) {
            continue;
          }
          if (
            tri.x0 >= minX &&
            tri.x0 <= maxX &&
            tri.x1 >= minX &&
            tri.x1 <= maxX &&
            tri.x2 >= minX &&
            tri.x2 <= maxX &&
            tri.y0 >= minY &&
            tri.y0 <= maxY &&
            tri.y1 >= minY &&
            tri.y1 <= maxY &&
            tri.y2 >= minY &&
            tri.y2 <= maxY
          ) {
            count += 1;
          }
        }
        return count;
      };

      const tierACards = new Set([
        'chassis-kill-vent',
        'ballistics-ricochet-edge',
        'ballistics-arc-conductor',
      ]);
      const tierBCards = new Set([
        'chassis-quench-discharge',
        'survival-ablative-plates',
        'chassis-shoulder-autocannon',
      ]);
      const allSixT1Cards = ONBOARDING_T1_TEACHING_BUCKETS.flat();
      expect(allSixT1Cards).toHaveLength(6);

      const flagModes: ReadonlyArray<{
        readonly label: string;
        readonly applyFlags: (sim: SimState) => void;
      }> = [
        {
          label: 'enableOnboardingT3Draft: true',
          applyFlags: (sim) => {
            sim.enableOnboardingT1Draft = false;
            sim.enableOnboardingT3Draft = true;
          },
        },
        {
          label: 'enableOnboardingT1Draft: true (T3 undefined fallback)',
          applyFlags: (sim) => {
            sim.enableOnboardingT1Draft = true;
            delete sim.enableOnboardingT3Draft;
          },
        },
      ];

      for (const mode of flagModes) {
        let coveredAnchorCards = 0;

        for (const t1CardId of allSixT1Cards) {
          const scene = mountScene('');
          const s = asInternals(scene);
          expect(s.sim.turret.spec.id).toBe('ashrain');
          mode.applyFlags(s.sim);
          expect(applyUpgradeCard(s.sim, t1CardId)).toBe(true);
          s.sim.appliedUpgrades.push('tuning-bulkhead-brace');
          s.sim.tide = 3;
          s.sim.phase = 'upgrade';
          s.sim.activeDraftKind = 'rule_card';

          const rolledChoices = rollUpgradeChoices(s.sim, 3);
          expect(rolledChoices, `${mode.label} ${t1CardId} rolled 3 choices`).toHaveLength(3);
          s.sim.upgradeChoices = rolledChoices;
          s.renderOverlays();

          expect(s.overlayGfx.arcCalls).toBe(0);
          expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
          expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
          expect(s.overlayGfx.nanCount).toBe(0);

          const ownedArch = getCardVisualMeta(t1CardId)?.archetype;
          expect(ownedArch).toBeDefined();

          let synergyCount = 0;
          let sameArchCount = 0;

          for (let i = 0; i < rolledChoices.length; i += 1) {
            const choice = rolledChoices[i]!;
            const slot = s.upgradeCardSlots[i]!;
            const choiceMeta = getCardVisualMeta(choice.id);
            const archStyle = getArchetypeVisualStyle(choiceMeta!.archetype);
            const isTrueSynergy =
              getActiveSynergyPartners(choice.id, s.sim.appliedUpgrades).length > 0;
            const isSameArch = !isTrueSynergy && choiceMeta!.archetype === ownedArch;

            if (isTrueSynergy) {
              synergyCount += 1;
              expect(slot.synergyText.visible, `${mode.label} ${t1CardId} -> ${choice.id}`).toBe(
                true,
              );
              expect(slot.synergyText.text, `${mode.label} ${t1CardId} -> ${choice.id}`).toBe(
                '协同',
              );
              expect(slot.synergyText.alpha, `${mode.label} ${t1CardId} -> ${choice.id}`).toBe(1);
              expect(slot.synergyText.style.color).toBe(archStyle.textCss);
              expect(
                countDiamondGlyphTriangles(s.overlayGfx, slot, archStyle.borderHex, 0.96),
                `${mode.label} ${t1CardId} -> ${choice.id} 2 interlocked diamonds (4 tris)`,
              ).toBe(4);
            } else if (isSameArch) {
              sameArchCount += 1;
              expect(slot.synergyText.visible, `${mode.label} ${t1CardId} -> ${choice.id}`).toBe(
                true,
              );
              expect(slot.synergyText.text, `${mode.label} ${t1CardId} -> ${choice.id}`).toBe(
                '同系',
              );
              expect(
                slot.synergyText.alpha,
                `${mode.label} ${t1CardId} -> ${choice.id}`,
              ).toBeCloseTo(0.82, 6);
              expect(slot.synergyText.style.color).toBe(archStyle.textCss);
              expect(
                countDiamondGlyphTriangles(s.overlayGfx, slot, archStyle.borderHex, 0.76),
                `${mode.label} ${t1CardId} -> ${choice.id} 1 single diamond (2 tris)`,
              ).toBe(2);
            } else {
              expect(slot.synergyText.visible, `${mode.label} ${t1CardId} -> ${choice.id}`).toBe(
                false,
              );
              expect(slot.synergyText.alpha).toBe(1);
            }
          }

          if (tierACards.has(t1CardId)) {
            expect(
              synergyCount,
              `${mode.label} Tier-A ${t1CardId} must light up 协同 on Tide-3 anchor`,
            ).toBeGreaterThanOrEqual(1);
            coveredAnchorCards += 1;
          } else {
            expect(tierBCards.has(t1CardId)).toBe(true);
            expect(synergyCount, `${mode.label} Tier-B ${t1CardId} has no true synergy`).toBe(0);
            expect(
              sameArchCount,
              `${mode.label} Tier-B ${t1CardId} must light up 同系 on Tide-3 same-archetype anchor`,
            ).toBeGreaterThanOrEqual(1);
            coveredAnchorCards += 1;
          }
        }

        // Real ashrain Tide-3 build-anchor visual affordance = 100% (6/6)
        expect(coveredAnchorCards, `${mode.label} 6/6 build-anchor coverage`).toBe(6);
      }
    });

    it('[T3-SameArch-2] strictly restricts 同系 to onboarding Tide-3 rule drafts, preserves 协同 precedence, and guards tuning/self/prototype keys', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'upgrade';
      s.sim.activeDraftKind = 'rule_card';

      // Owned thermal card + Tide-2 tuning:
      // - slot 0: chassis-redline-governor (thermal AND true synergy partner with chassis-kill-vent)
      // - slot 1: chassis-quench-discharge (thermal same-archetype ONLY, no synergy with chassis-kill-vent)
      // - slot 2: ballistics-ricochet-edge (chain, neither synergy nor same-archetype)
      s.sim.appliedUpgrades = ['chassis-kill-vent', 'tuning-bulkhead-brace'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-redline-governor'),
        makeChoiceViewFromCardId('chassis-quench-discharge'),
        makeChoiceViewFromCardId('ballistics-ricochet-edge'),
      ];

      // 1. Onboarding Tide 3: hasSynergy strictly takes precedence over hasSameArchetype on slot 0; slot 1 shows 同系
      s.sim.tide = 3;
      s.sim.enableOnboardingT1Draft = true;
      s.sim.enableOnboardingT3Draft = true;
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[0]!.synergyText.alpha).toBe(1);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[1]!.synergyText.text).toBe('同系');
      expect(s.upgradeCardSlots[1]!.synergyText.alpha).toBeCloseTo(0.82, 6);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.alpha).toBe(1);

      // 2. Veteran / disabled (both flags false) NEVER shows 同系 on Tide 3, still shows 协同
      s.sim.enableOnboardingT1Draft = false;
      s.sim.enableOnboardingT3Draft = false;
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[0]!.synergyText.alpha).toBe(1);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[1]!.synergyText.alpha).toBe(1);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 3. Explicit T3 opt-out (T1 true, T3 false) NEVER shows 同系 on Tide 3
      s.sim.enableOnboardingT1Draft = true;
      s.sim.enableOnboardingT3Draft = false;
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[1]!.synergyText.alpha).toBe(1);

      // 4. Non-Tide-3 (Tide 1, 4, 5) even when both onboarding flags are true NEVER shows 同系
      s.sim.enableOnboardingT1Draft = true;
      s.sim.enableOnboardingT3Draft = true;
      for (const nonT3Tide of [1, 4, 5]) {
        s.sim.tide = nonT3Tide;
        s.renderOverlays();
        expect(s.upgradeCardSlots[0]!.synergyText.visible, `tide ${nonT3Tide} slot0 协同`).toBe(
          true,
        );
        expect(s.upgradeCardSlots[0]!.synergyText.text, `tide ${nonT3Tide} slot0`).toBe('协同');
        expect(s.upgradeCardSlots[1]!.synergyText.visible, `tide ${nonT3Tide} slot1 no 同系`).toBe(
          false,
        );
        expect(s.upgradeCardSlots[1]!.synergyText.alpha, `tide ${nonT3Tide} slot1 alpha reset`).toBe(
          1,
        );
      }

      // 5. Field tuning draft on Tide 3 NEVER shows 同系 or 协同
      s.sim.tide = 3;
      s.sim.activeDraftKind = 'field_tuning';
      s.sim.upgradeChoices = FIELD_TUNINGS.slice(0, 3).map((t) => ({
        id: t.id,
        name: t.name,
        category: '野战整备',
        summary: t.summary,
        kind: 'field_tuning' as const,
      }));
      s.renderOverlays();
      for (let i = 0; i < 3; i += 1) {
        expect(s.upgradeCardSlots[i]!.synergyText.visible).toBe(false);
        expect(s.upgradeCardSlots[i]!.synergyText.alpha).toBe(1);
      }

      // 6. Prototype keys ('__proto__', 'constructor', 'toString'), tunings, and self-ID in appliedUpgrades never throw or trigger false badges
      s.sim.activeDraftKind = 'rule_card';
      s.sim.appliedUpgrades = [
        '__proto__',
        'constructor',
        'toString',
        'tuning-cooling-fins',
        'chassis-quench-discharge',
      ];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-quench-discharge'), // self-ID only -> MUST NOT trigger 同系
        makeChoiceViewFromCardId('ballistics-ricochet-edge'), // unrelated archetype
        makeChoiceViewFromCardId('survival-ablative-plates'), // unrelated archetype
      ];
      expect(() => s.renderOverlays()).not.toThrow();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);
    });

    it('[T3-SameArch-3 / 76a75e1d P2] invalidates upgrade overlay cache when in-place appliedUpgrades[0] mutation flips synergyMask or sameArchMask with identical length & lastAppliedId', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;
      s.sim.phase = 'upgrade';
      s.sim.tide = 3;
      s.sim.activeDraftKind = 'rule_card';
      s.sim.enableOnboardingT1Draft = true;
      s.sim.enableOnboardingT3Draft = true;

      s.sim.appliedUpgrades = ['chassis-quench-discharge', 'tuning-bulkhead-brace'];
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-kill-vent'), // thermal
        makeChoiceViewFromCardId('ballistics-ricochet-edge'), // chain
        makeChoiceViewFromCardId('survival-ablative-plates'), // shield
      ];

      // Initial render: slot 0 lights up 同系 (sameArchMask = 0b001, synergyMask = 0)
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('同系');
      expect(s.upgradeCardSlots[0]!.synergyText.alpha).toBeCloseTo(0.82, 6);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // Identical state hits cache (0 redraws)
      const clearsStable = s.overlayGfx.clearCalls;
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsStable);

      // 1. In-place mutation of appliedUpgrades[0] keeping length=2 & lastAppliedId='tuning-bulkhead-brace':
      //    sameArchMask changes 0b001 -> 0b100 (slot 0 off, slot 2 同系 on)
      s.sim.appliedUpgrades[0] = 'survival-recoil-bulwark';
      expect(s.sim.appliedUpgrades).toHaveLength(2);
      expect(s.sim.appliedUpgrades[1]).toBe('tuning-bulkhead-brace');
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsStable + 1);
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[0]!.synergyText.alpha).toBe(1);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[2]!.synergyText.text).toBe('同系');
      expect(s.upgradeCardSlots[2]!.synergyText.alpha).toBeCloseTo(0.82, 6);

      // 2. In-place mutation of appliedUpgrades[0] flipping synergyMask 0 -> 0b001 & sameArchMask 0b100 -> 0:
      //    chassis-redline-governor is a true synergy partner of slot 0 (chassis-kill-vent)
      const clearsBeforeSyn = s.overlayGfx.clearCalls;
      s.sim.appliedUpgrades[0] = 'chassis-redline-governor';
      expect(s.sim.appliedUpgrades).toHaveLength(2);
      expect(s.sim.appliedUpgrades[1]).toBe('tuning-bulkhead-brace');
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsBeforeSyn + 1);
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('协同');
      expect(s.upgradeCardSlots[0]!.synergyText.alpha).toBe(1);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.alpha).toBe(1);

      // 3. In-place mutation clearing synergyMask 0b001 -> 0 (pierce card unrelated to all 3 offered slots)
      const clearsBeforeNone = s.overlayGfx.clearCalls;
      s.sim.appliedUpgrades[0] = 'ballistics-trifurcate-prism';
      expect(s.sim.appliedUpgrades).toHaveLength(2);
      expect(s.sim.appliedUpgrades[1]).toBe('tuning-bulkhead-brace');
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsBeforeNone + 1);
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[1]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[2]!.synergyText.visible).toBe(false);

      // 4. Turning off onboarding T3 flag in-place while sameArchMask is active also invalidates cache
      s.sim.appliedUpgrades[0] = 'chassis-quench-discharge';
      s.renderOverlays();
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(true);
      expect(s.upgradeCardSlots[0]!.synergyText.text).toBe('同系');
      const clearsBeforeFlagOff = s.overlayGfx.clearCalls;
      s.sim.enableOnboardingT3Draft = false;
      s.sim.enableOnboardingT1Draft = false;
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsBeforeFlagOff + 1);
      expect(s.upgradeCardSlots[0]!.synergyText.visible).toBe(false);
      expect(s.upgradeCardSlots[0]!.synergyText.alpha).toBe(1);
    });

    it('[61c2fa46 Issue 4] syncCameraViewport() preserves touchUpgradeDetailIndex while re-measuring card summary fit, and repeated combat resetUpgradeOverlayCache() performs 0 per-slot mutations', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'upgrade';
      s.sim.activeDraftKind = 'rule_card';
      s.sim.tide = 2;
      s.upgradeInputLockMs = 0;
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-redline-governor'),
        makeChoiceViewFromCardId('ballistics-arc-conductor'),
        makeChoiceViewFromCardId('chassis-kill-vent'),
      ];

      // Activate touch mode and open long-press detail panel on card 0
      let fakeNow = 2000;
      const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
      try {
        const makeTouchPtr = (x: number, y: number, id: number) => ({
          x,
          y,
          id,
          wasTouch: true,
          button: 0,
          wasCanceled: false,
          isDown: true,
          leftButtonDown: () => true,
          rightButtonDown: () => false,
        });
        const inputEmitter = scene.input as unknown as {
          emit: (event: string, ...args: unknown[]) => void;
        };
        // Card 0 center is at y ~ 260 in 3-choice layout
        inputEmitter.emit('pointerdown', makeTouchPtr(270, 260, 21));
        fakeNow = 2360;
        s.renderOverlays();
        inputEmitter.emit('pointerup', makeTouchPtr(270, 260, 21));
        s.renderOverlays();

        expect(s.touchUpgradeDetailIndex).toBe(0);
        expect(s.upgradeDetailTitle.visible).toBe(true);
        expect(s.upgradeDetailBody.visible).toBe(true);
        expect(s.upgradeDetailBody.text).toBe(
          getCardVisualMeta('chassis-redline-governor')!.detailSummary,
        );
        expect(s.textResolution).toBe(2);
        expect(s.upgradeSummaryCacheDirty).toBe(true);
        expect(s.upgradeCardSlots[0]!.summaryLayoutTextRes).toBe(2);

        // 1. Viewport resize changing textResolution (540x960 -> 1080x1920 => textRes 2 -> 3):
        //    must preserve touchUpgradeDetailIndex === 0 and upgradeDetailBody.visible === true
        //    while invalidating & re-measuring card summary font fit.
        const mutableScale = scene.scale as unknown as { width: number; height: number };
        mutableScale.width = 1080;
        mutableScale.height = 1920;

        const detailFontSpy = vi.spyOn(s.upgradeDetailBody, 'setFontSize');
        const clearsBeforeResize = s.overlayGfx.clearCalls;
        s.syncCameraViewport();

        expect(s.textResolution).toBe(3);
        expect(s.touchUpgradeDetailIndex).toBe(0);
        expect(s.upgradeSummaryCacheDirty).toBe(false);
        expect(s.upgradeCardSlots[0]!.summaryLayoutText).toBe('');
        expect(s.upgradeCardSlots[0]!.summaryLayoutTextRes).toBe(-1);

        // Simulate taller Canvas glyph metrics at new resolution on slot 0 to prove summary font fit re-measures
        s.upgradeCardSlots[0]!.summaryText.height = 120;
        const summaryFontSpy = vi.spyOn(s.upgradeCardSlots[0]!.summaryText, 'setFontSize');
        s.renderOverlays();
        expect(s.overlayGfx.clearCalls).toBe(clearsBeforeResize + 1);
        expect(s.touchUpgradeDetailIndex).toBe(0);
        expect(s.upgradeDetailTitle.visible).toBe(true);
        expect(s.upgradeDetailBody.visible).toBe(true);
        expect(s.upgradeDetailBody.text).toBe(
          getCardVisualMeta('chassis-redline-governor')!.detailSummary,
        );
        expect(detailFontSpy.mock.calls.length).toBeGreaterThan(0);
        expect(summaryFontSpy.mock.calls.length).toBeGreaterThan(0);
        expect(s.upgradeCardSlots[0]!.summaryLayoutTextRes).toBe(3);
        expect(s.upgradeSummaryCacheDirty).toBe(true);
        detailFontSpy.mockRestore();
        summaryFontSpy.mockRestore();

        // Even when lastUpgradeOverlayValid is false while slot caches are dirty, syncCameraViewport() still clears them
        s.lastUpgradeOverlayValid = false;
        mutableScale.width = 1620;
        mutableScale.height = 2880;
        s.syncCameraViewport();
        expect(s.textResolution).toBe(4);
        expect(s.touchUpgradeDetailIndex).toBe(0);
        expect(s.upgradeSummaryCacheDirty).toBe(false);
        expect(s.upgradeCardSlots[0]!.summaryLayoutTextRes).toBe(-1);

        // Re-render upgrade overlay so slot caches become dirty again before leaving upgrade phase
        s.renderOverlays();
        expect(s.upgradeDetailBody.visible).toBe(true);
        expect(s.upgradeSummaryCacheDirty).toBe(true);

        // 2. Combat phase exit clears touchUpgradeDetailIndex + slot caches ONCE, then repeated
        //    60Hz resetUpgradeOverlayCache() / renderOverlays() calls perform 0 per-slot mutations.
        s.sim.phase = 'combat';
        s.renderOverlays();
        expect(s.touchUpgradeDetailIndex).toBe(-1);
        expect(s.lastUpgradeOverlayValid).toBe(false);
        expect(s.upgradeSummaryCacheDirty).toBe(false);
        for (const slot of s.upgradeCardSlots) {
          expect(slot.summaryLayoutText).toBe('');
          expect(slot.summaryLayoutCompact).toBeNull();
          expect(slot.summaryLayoutAvailH).toBe(-1);
          expect(slot.summaryLayoutTextRes).toBe(-1);
        }

        let slotMutations = 0;
        const trackedKeys = [
          'summaryLayoutText',
          'summaryLayoutCompact',
          'summaryLayoutAvailH',
          'summaryLayoutTextRes',
        ] as const;
        const restoreDescriptors: Array<() => void> = [];
        try {
          for (const slot of s.upgradeCardSlots) {
            for (const key of trackedKeys) {
              let value: unknown = slot[key];
              const orig = Object.getOwnPropertyDescriptor(slot, key);
              Object.defineProperty(slot, key, {
                configurable: true,
                enumerable: true,
                get: () => value,
                set: (next: unknown) => {
                  slotMutations += 1;
                  value = next;
                },
              });
              restoreDescriptors.push(() => {
                if (orig) {
                  Object.defineProperty(slot, key, orig);
                }
              });
            }
          }

          for (let frame = 0; frame < 10; frame += 1) {
            s.resetUpgradeOverlayCache();
            s.renderOverlays();
          }
          expect(s.upgradeSummaryCacheDirty).toBe(false);
          expect(slotMutations).toBe(0);
        } finally {
          for (const restore of restoreDescriptors) {
            restore();
          }
        }
      } finally {
        perfSpy.mockRestore();
      }
    });

    it('fits ALL 35 cards (base 20 + Batch 1 10 + Batch 2A 5, including 305-char #56) cleanly in 3-choice & 4-choice layouts at 1.32x CJK line height with >= 2px title/oneLiner gap, frozen layout constants, real-Canvas step-down, and Field Tuning', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'upgrade';
      s.sim.activeDraftKind = 'rule_card';

      // Frozen zero-allocation layout singletons
      const stdLayoutA = s.getUpgradeCardLayout(3);
      const stdLayoutB = s.getUpgradeCardLayout(3);
      const cmpLayoutA = s.getUpgradeCardLayout(4);
      const cmpLayoutB = s.getUpgradeCardLayout(4);
      expect(stdLayoutA).toBe(stdLayoutB);
      expect(cmpLayoutA).toBe(cmpLayoutB);
      expect(Object.isFrozen(stdLayoutA)).toBe(true);
      expect(Object.isFrozen(cmpLayoutA)).toBe(true);

      // Verify ALL 35 cards (20 base + 15 expansion) in BOTH 3-choice (h=164) and 4-choice (h=144) layouts:
      // every card face renders <= 2 lines at crisp 14px (3-choice) / 13px (4-choice) with ZERO coordinates or internal formulas
      const forbiddenDevCopyRe =
        /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|单位|路宽|路距|距内|距近邻|距击退|距震爆|max\(|min\(|√|1\/0\.5\/0\.25|\bO\(/i;
      expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(35);
      for (const card of ALL_IMPLEMENTED_UPGRADE_CARDS) {
        const meta = getCardVisualMeta(card.id);
        expect(meta, `${card.id} must have CardVisualMeta`).toBeDefined();
        expect(meta!.cardSummary.length, `${card.id} cardSummary non-empty`).toBeGreaterThan(8);
        expect(meta!.cardSummary.length, `${card.id} cardSummary concise`).toBeLessThanOrEqual(42);
        expect(meta!.detailSummary.length, `${card.id} detailSummary non-empty`).toBeGreaterThan(8);
        expect(
          forbiddenDevCopyRe.test(meta!.cardSummary),
          `${card.id} cardSummary must not expose dev coords/params: "${meta!.cardSummary}"`,
        ).toBe(false);
        expect(
          forbiddenDevCopyRe.test(meta!.detailSummary),
          `${card.id} detailSummary must not expose dev coords/params: "${meta!.detailSummary}"`,
        ).toBe(false);
        expect(
          forbiddenDevCopyRe.test(meta!.oneLiner),
          `${card.id} oneLiner must not expose dev coords/params: "${meta!.oneLiner}"`,
        ).toBe(false);
        if (card.id in EXPANSION_CARD_BY_ID) {
          expect(
            forbiddenDevCopyRe.test(card.ruleHook.ruleChangeSummary),
            `${card.id} ruleChangeSummary must not expose dev coords/formulas`,
          ).toBe(false);
        }
      }
      for (const modeCount of [3, 4] as const) {
        const layout = s.getUpgradeCardLayout(modeCount);
        const headerH = layout.cardH <= 148 ? Math.round(layout.cardH * 0.195) : Math.round(layout.cardH * 0.213);
        const lastCardBottom =
          layout.startY + (modeCount - 1) * (layout.cardH + layout.gap) + layout.cardH;
        expect(lastCardBottom).toBeLessThanOrEqual(860);

        // Verify adjacent cards never collide
        for (let i = 1; i < modeCount; i += 1) {
          const prevBottom = layout.startY + (i - 1) * (layout.cardH + layout.gap) + layout.cardH;
          const nextTop = layout.startY + i * (layout.cardH + layout.gap);
          expect(nextTop - prevBottom).toBeGreaterThanOrEqual(10);
        }

        for (let idx = 0; idx < ALL_IMPLEMENTED_UPGRADE_CARDS.length; idx += modeCount) {
          const batch: UpgradeChoiceView[] = [];
          for (let slotIdx = 0; slotIdx < modeCount; slotIdx += 1) {
            const card =
              ALL_IMPLEMENTED_UPGRADE_CARDS[(idx + slotIdx) % ALL_IMPLEMENTED_UPGRADE_CARDS.length]!;
            batch.push(makeChoiceViewFromCardId(card.id));
          }
          s.sim.upgradeChoices = batch;
          s.overlayGfx.resetStats();
          s.renderOverlays();
          expect(s.overlayGfx.nanCount).toBe(0);
          expect(s.overlayGfx.arcCalls).toBe(0);
          expect(s.overlayGfx.fillPathCalls).toBe(0);

          for (let i = 0; i < modeCount; i += 1) {
            const slot = s.upgradeCardSlots[i]!;
            const cardId = batch[i]!.id;
            const cardY = layout.startY + i * (layout.cardH + layout.gap);
            const cardBottomY = cardY + layout.cardH;
            expect(slot.titleText.visible).toBe(true);
            expect(slot.oneLinerText.visible).toBe(false);
            expect(slot.summaryText.visible).toBe(true);
            expect(slot.rarityText.visible).toBe(true);

            // Crisp harmonious font sizes (never shrunk below 14px in 3-choice / 13px in 4-choice) & strictly <= 2 lines
            const expectedSummaryFs = modeCount === 3 ? 14 : 13;
            expect(
              slot.summaryText.fontSize,
              `mode=${modeCount} card=${cardId} must keep readable ${expectedSummaryFs}px font`,
            ).toBe(expectedSummaryFs);
            const lineHeight = slot.summaryText.fontSize * 1.32;
            const maxTwoLineH = lineHeight * 2 + slot.summaryText.lineSpacing + 1e-4;
            expect(
              slot.summaryText.height,
              `mode=${modeCount} card=${cardId} must stay <= 2 lines (h=${slot.summaryText.height.toFixed(1)} vs max2=${maxTwoLineH.toFixed(1)})`,
            ).toBeLessThanOrEqual(maxTwoLineH);

            // Real geometric non-overlap checks at 1.32x CJK glyph box height:
            // header divider -> titleText -> summaryText -> card bottom
            const dividerY = cardY + headerH;
            const titleHalfH = (slot.titleText.fontSize * 1.32) * 0.5;
            const titleTop = slot.titleText.y - titleHalfH;
            const titleBottom = slot.titleText.y + titleHalfH;

            expect(
              titleTop - dividerY,
              `mode=${modeCount} card=${cardId}: title must clear header divider by >= 2px`,
            ).toBeGreaterThanOrEqual(2);
            expect(
              slot.summaryText.y - titleBottom,
              `mode=${modeCount} card=${cardId}: title & summary must have >= 4px gap at 1.32x CJK height`,
            ).toBeGreaterThanOrEqual(4);

            // Real CJK-wrapped rendered height stays strictly inside card bottom
            const summaryBottom = slot.summaryText.y + slot.summaryText.height;
            expect(
              summaryBottom,
              `mode=${modeCount} card=${cardId} fs=${slot.summaryText.fontSize} ls=${slot.summaryText.lineSpacing} h=${slot.summaryText.height.toFixed(1)} must fit inside cardBottom=${cardBottomY - layout.safeBottomInset}`,
            ).toBeLessThanOrEqual(cardBottomY - layout.safeBottomInset + 1e-4);

            // Hovering every card shows its exact numeric detail panel strictly below lastCardBottom & above bottom bar (y=906)
            s.upgradeInputLockMs = 0;
            s.aimX = 270;
            s.aimY = cardY + layout.cardH * 0.5;
            s.renderOverlays();
            const expectedPanelTop = layout.compact ? 820 : 754;
            const expectedPanelBottom = expectedPanelTop + (layout.compact ? 82 : 118);
            expect(
              expectedPanelTop,
              `mode=${modeCount} detail panel top (${expectedPanelTop}) must clear lastCardBottom (${lastCardBottom}) by >= 4px`,
            ).toBeGreaterThanOrEqual(lastCardBottom + 4);
            expect(expectedPanelBottom).toBeLessThan(906);
            expect(s.upgradeDetailTitle.visible, `mode=${modeCount} card=${cardId} detail title visible`).toBe(true);
            expect(s.upgradeDetailBody.visible, `mode=${modeCount} card=${cardId} detail body visible`).toBe(true);
            expect(s.upgradeDetailTitle.y).toBeGreaterThan(expectedPanelTop);
            expect(
              s.upgradeDetailBody.y + s.upgradeDetailBody.height,
              `mode=${modeCount} card=${cardId} detail body fits inside panel (${expectedPanelBottom})`,
            ).toBeLessThanOrEqual(expectedPanelBottom - 4 + 1e-4);
          }
          s.aimX = 10;
          s.aimY = 10;
        }
      }

      // Real-Canvas overflow guard: when actual rendered font metrics are wider (1.25x),
      // renderUpgradeOverlay steps down through smaller tiers until measured height <= availSummaryH
      const slot0 = s.upgradeCardSlots[0]!;
      const longSyntheticChoice = {
        ...makeChoiceViewFromCardId('ballistics-arc-pylon-beacon'),
        id: 'synthetic-overflow-guard-test',
        summary:
          '主炮每累计消耗一百五十点等效热量，便在瞄准位置竖起一座存在十秒的高压导电塔，最多同时部署两座并周期向附近最近单个灰者自动脉冲造成十点伤害；当非哨炮弹体主动射穿导电塔或迫炮在塔身起爆时，会立刻向周围两名灰者折射暴击前强弧并消耗一层贯穿；同时测试超宽中文字体在紧凑四选一卡片里的真实画布高度回落保护机制，确保极端长规则描述与所有代价条款完整留在卡片底栏安全边距以内且绝不发生截断与重叠。',
      };
      slot0.summaryText.cjkWidthScale = 1;
      s.sim.upgradeChoices = [
        longSyntheticChoice,
        makeChoiceViewFromCardId('ballistics-ember-detonator'),
        makeChoiceViewFromCardId('chassis-shoulder-autocannon'),
        makeChoiceViewFromCardId('survival-aegis-discharge'),
      ];
      s.renderOverlays();
      const baselineFontSize = slot0.summaryText.fontSize;
      slot0.summaryText.cjkWidthScale = 1.25;
      // Force overlay redraw with wider rendered metrics
      s.sim.upgradeChoices = [
        { ...longSyntheticChoice, summary: `${longSyntheticChoice.summary} ` },
        makeChoiceViewFromCardId('ballistics-ember-detonator'),
        makeChoiceViewFromCardId('chassis-shoulder-autocannon'),
        makeChoiceViewFromCardId('survival-aegis-discharge'),
      ];
      s.renderOverlays();
      const cmpLayout = s.getUpgradeCardLayout(4);
      const availCompactH = cmpLayout.cardH - cmpLayout.safeBottomInset - cmpLayout.summaryOffsetYWithOneLiner;
      expect(slot0.summaryText.fontSize).toBeLessThan(baselineFontSize);
      expect(slot0.summaryText.height).toBeLessThanOrEqual(availCompactH + 1e-4);
      slot0.summaryText.cjkWidthScale = 1;

      // Field Tuning draft hides oneLiner & synergy, shows 整备 pill
      s.sim.activeDraftKind = 'field_tuning';
      s.sim.upgradeChoices = FIELD_TUNINGS.slice(0, 3).map((t) => ({
        id: t.id,
        name: t.name,
        category: '野战整备',
        summary: t.summary,
        kind: 'field_tuning',
      }));
      s.renderOverlays();
      expect(s.overlayGfx.nanCount).toBe(0);
      for (let i = 0; i < 3; i += 1) {
        const slot = s.upgradeCardSlots[i]!;
        expect(slot.rarityText.visible).toBe(true);
        expect(slot.rarityText.text).toBe('整备');
        expect(slot.categoryText.text).toBe('野战整备');
        expect(slot.oneLinerText.visible).toBe(false);
        expect(slot.synergyText.visible).toBe(false);
      }

      // Leaving upgrade phase hides all 7 slot texts; SHUTDOWN destroys all managed texts with 0 leaks
      s.sim.phase = 'combat';
      s.renderOverlays();
      for (const slot of s.upgradeCardSlots) {
        expect(slot.badgeText.visible).toBe(false);
        expect(slot.categoryText.visible).toBe(false);
        expect(slot.rarityText.visible).toBe(false);
        expect(slot.synergyText.visible).toBe(false);
        expect(slot.titleText.visible).toBe(false);
        expect(slot.oneLinerText.visible).toBe(false);
        expect(slot.summaryText.visible).toBe(false);
      }
      const snapshotTexts = [...s.managedTexts];
      scene.events.emit('shutdown');
      expect(s.upgradeCardSlots.length).toBe(0);
      for (const txt of snapshotTexts) {
        expect(txt.destroyed).toBe(true);
      }
    });

    it('keeps steady-state 0 redraws when Flash is OFF (even with relic cards) and quantizes relic sheen to ~12Hz when Flash is ON', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'upgrade';
      s.sim.activeDraftKind = 'rule_card';
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('chassis-redline-governor'), // relic
        makeChoiceViewFromCardId('ballistics-skewer-rupture'), // rare
        makeChoiceViewFromCardId('chassis-kill-vent'), // common
      ];

      // Flash-OFF steady state: 0 redraws as visualTimeMs advances
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;
      s.visualTimeMs = 0;
      s.renderOverlays();
      const clearsFlashOffStart = s.overlayGfx.clearCalls;
      for (let t = 16; t <= 500; t += 16) {
        s.visualTimeMs = t;
        s.renderOverlays();
      }
      expect(s.overlayGfx.clearCalls).toBe(clearsFlashOffStart);
      expect(s.overlayGfx.nanCount).toBe(0);

      // Turning Flash ON immediately redraws, holds within 83ms bucket, and advances at ~12Hz
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      s.visualTimeMs = 10;
      s.renderOverlays();
      const clearsAfterFlashOn = s.overlayGfx.clearCalls;
      expect(clearsAfterFlashOn).toBe(clearsFlashOffStart + 1);

      // Still inside same 83ms bucket -> 0 redraw
      s.visualTimeMs = 50;
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsAfterFlashOn);

      // Next 83ms bucket -> 1 redraw
      s.visualTimeMs = 100;
      s.renderOverlays();
      expect(s.overlayGfx.clearCalls).toBe(clearsAfterFlashOn + 1);

      // Without any relic cards, Flash-ON also stays at steady-state 0 redraws
      s.sim.upgradeChoices = [
        makeChoiceViewFromCardId('ballistics-skewer-rupture'),
        makeChoiceViewFromCardId('chassis-kill-vent'),
        makeChoiceViewFromCardId('ballistics-arc-conductor'),
      ];
      s.visualTimeMs = 0;
      s.renderOverlays();
      const clearsNonRelic = s.overlayGfx.clearCalls;
      for (let t = 50; t <= 600; t += 50) {
        s.visualTimeMs = t;
        s.renderOverlays();
      }
      expect(s.overlayGfx.clearCalls).toBe(clearsNonRelic);
    });
  });

  describe('3. Battlefield Deployables, Expansion FX Pools, Asher Markers & #29 Bankshot Preview', () => {
    it('renders shoulder autocannons unclipped on outer shoulders (x=34/506) and arc_pylon inside the highway', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.burnZones = [];

      const leftShoulder: DeployableEntity = {
        id: 501,
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 14,
        permanent: true,
        remainingTicks: -1,
        maxTicks: -1,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: -1,
      };
      const rightShoulder: DeployableEntity = {
        id: 502,
        kind: 'shoulder_autocannon',
        x: 506,
        y: 710,
        radius: 14,
        permanent: true,
        remainingTicks: -1,
        maxTicks: -1,
        actionCooldownTicks: 10,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 1,
      };
      const pylon: DeployableEntity = {
        id: 503,
        kind: 'arc_pylon',
        x: 160,
        y: 420,
        radius: 18,
        permanent: false,
        remainingTicks: 480,
        maxTicks: 960,
        actionCooldownTicks: 15,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 2,
        side: 0,
      };
      s.sim.deployables = [leftShoulder, rightShoulder, pylon];

      s.worldGfx.resetStats();
      s.renderWorld(1);

      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.worldGfx.arcCalls).toBe(0);
      expect(s.worldGfx.fillRoundedRectCalls).toBe(0);
      expect(s.worldGfx.fillPathCalls).toBe(0);

      // Left shoulder autocannon MUST draw triangles strictly outside ROAD_LEFT (x < 50)
      const hasLeftShoulderGeo = s.worldGfx.triangles.some(
        (t) => t.x0 < ROAD_LEFT && t.y0 > 680 && t.y0 < 740,
      );
      expect(hasLeftShoulderGeo).toBe(true);

      // Right shoulder autocannon MUST draw triangles strictly outside ROAD_RIGHT (x > 490)
      const hasRightShoulderGeo = s.worldGfx.triangles.some(
        (t) => t.x0 > ROAD_RIGHT && t.y0 > 680 && t.y0 < 740,
      );
      expect(hasRightShoulderGeo).toBe(true);

      // Arc pylon draws inside highway around (160, 420)
      const hasPylonGeo = s.worldGfx.triangles.some(
        (t) =>
          t.x0 >= ROAD_LEFT &&
          t.x0 <= ROAD_RIGHT &&
          Math.abs(t.x0 - 160) < 28 &&
          Math.abs(t.y0 - 420) < 28,
      );
      expect(hasPylonGeo).toBe(true);

      // Expired non-permanent pylon (remainingTicks <= 0) is skipped cleanly
      s.sim.deployables = [{ ...pylon, remainingTicks: 0 }];
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const hasExpiredPylonGeo = s.worldGfx.triangles.some(
        (t) => Math.abs(t.x0 - 160) < 28 && Math.abs(t.y0 - 420) < 28,
      );
      expect(hasExpiredPylonGeo).toBe(false);
    });

    it('syncs #56 arc_pylon global shared relay cooldown and #55 shoulder_autocannon wing magazine & silent standby LED accurately', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.burnZones = [];
      s.sim.phase = 'combat';
      // Use Flash-OFF for deterministic exact palette color checks
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;

      const em = getOrCreateExpansionMods(s.sim);

      // 1. #56 Arc Pylon: Pylon B has local relayCooldownTicks === 0, but global pylonGlobalRelayCooldownTicks > 0
      const pylonA: DeployableEntity = {
        id: 601,
        kind: 'arc_pylon',
        x: 150,
        y: 360,
        radius: 18,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 960,
        actionCooldownTicks: 10,
        relayCooldownTicks: 24,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: 0,
      };
      const pylonB: DeployableEntity = {
        id: 602,
        kind: 'arc_pylon',
        x: 360,
        y: 360,
        radius: 18,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 960,
        actionCooldownTicks: 10,
        relayCooldownTicks: 0, // Local CD is 0, but global CD locks it out!
        hp: 0,
        maxHp: 0,
        createdAtTick: 2,
        side: 0,
      };
      em.hasArcPylon = true;
      em.pylonGlobalRelayCooldownTicks = 18;
      s.sim.deployables = [pylonA, pylonB];
      s.worldGfx.resetStats();
      s.renderWorld(1);

      const nearPylonB = (x: number, y: number): boolean =>
        Math.abs(x - pylonB.x) < 28 && Math.abs(y - pylonB.y) < 28;
      // [R34-D1]: drawArcPylon renders the cooling ring with drawRingOutlineFast (zero strokePath, pure fillTriangle quads)
      const pylonBCoolingTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0x569bc2 && nearPylonB(t.x0, t.y0),
      );
      const pylonBReadyElectrodeTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0xc8b842 && nearPylonB(t.x0, t.y0),
      );
      const pylonBCoolingElectrodeTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0x6e6a46 && nearPylonB(t.x0, t.y0),
      );
      expect(pylonBCoolingTris.length).toBeGreaterThan(0);
      expect(pylonBReadyElectrodeTris.length).toBe(0);
      expect(pylonBCoolingElectrodeTris.length).toBeGreaterThan(0);

      // Once global shared relay cooldown reaches 0, Pylon B flips back to bright gold READY electrode (no cooling ring)
      em.pylonGlobalRelayCooldownTicks = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x569bc2 && nearPylonB(t.x0, t.y0)).length,
      ).toBe(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0xc8b842 && nearPylonB(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);

      // 2. #55 Shoulder Autocannon: LED reflects wing magazine (shoulderAmmoCharges) & silent Tier 1/2/3 charging standby
      const leftWing: DeployableEntity = {
        id: 603,
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 14,
        permanent: true,
        remainingTicks: -1,
        maxTicks: -1,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: -1,
      };
      em.hasShoulderAutocannon = true;
      s.sim.deployables = [leftWing];
      const nearLeftWing = (x: number, y: number): boolean =>
        Math.abs(x - leftWing.x) < 20 && Math.abs(y - leftWing.y) < 20;

      // Case A: Magazine loaded (4) & main turret silent (holdFire=false) -> copper-green READY LED (0x4fa384)
      em.shoulderAmmoCharges = 4;
      s.pointerDownLeft = false;
      s.sim.turret.throttleTier = 2;
      s.sim.turret.overheated = false;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x4fa384 && nearLeftWing(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0xdb7e2e && nearLeftWing(t.x0, t.y0)).length,
      ).toBe(0);

      // Case B: Empty magazine (shoulderAmmoCharges === 0) -> amber standby LED (0xdb7e2e), NOT ready green
      em.shoulderAmmoCharges = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0xdb7e2e && nearLeftWing(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x4fa384 && nearLeftWing(t.x0, t.y0)).length,
      ).toBe(0);

      // Case C: Magazine loaded (4), but main turret actively firing in Tier 2 -> silent charging standby (amber LED)
      em.shoulderAmmoCharges = 4;
      s.pointerDownLeft = true;
      s.sim.turret.throttleTier = 2;
      s.sim.turret.overheated = false;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0xdb7e2e && nearLeftWing(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x4fa384 && nearLeftWing(t.x0, t.y0)).length,
      ).toBe(0);

      // Case D: Magazine loaded (4), holding fire in Tier 0 eco -> cover fire active -> copper-green READY LED
      s.sim.turret.throttleTier = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x4fa384 && nearLeftWing(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);

      // Case E: Magazine loaded (4), main turret overheated -> wing sentries locked out -> amber standby LED (even when silent/Tier 0)
      s.sim.turret.throttleTier = 2;
      s.sim.turret.overheated = true;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0xdb7e2e && nearLeftWing(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x4fa384 && nearLeftWing(t.x0, t.y0)).length,
      ).toBe(0);

      s.pointerDownLeft = false;
      s.sim.turret.throttleTier = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0xdb7e2e && nearLeftWing(t.x0, t.y0)).length,
      ).toBeGreaterThan(0);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x4fa384 && nearLeftWing(t.x0, t.y0)).length,
      ).toBe(0);
    });

    it('consumes arc_chain, guardrail_bounce, overkill_blast, and ember_detonate into fixed ring pools, clips strictly inside highway, pauses on hitstop, expires cleanly, and clears on restart', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.deployables = [];

      // Deliberately inject extreme coordinates straddling highway edges to verify strict WORLD_HIGHWAY_CLIP_BOUNDS
      const events: SimEvent[] = [
        {
          type: 'arc_chain',
          tick: 10,
          fromX: 20, // outside ROAD_LEFT
          fromY: 300,
          toX: 520, // outside ROAD_RIGHT
          toY: 420,
          damage: 40,
          viaPylon: false,
        },
        {
          type: 'arc_chain',
          tick: 11,
          fromX: 270,
          fromY: 40, // above TOP_ENGAGE_Y
          toX: 270,
          toY: 860, // below DEFENSE_LINE_Y
          damage: 55,
          viaPylon: true,
        },
        {
          type: 'guardrail_bounce',
          tick: 12,
          x: ROAD_LEFT,
          y: 440,
          side: 'left',
        },
        {
          type: 'guardrail_bounce',
          tick: 13,
          x: ROAD_RIGHT,
          y: 520,
          side: 'right',
        },
        {
          type: 'overkill_blast',
          tick: 14,
          x: ROAD_LEFT + 8,
          y: TOP_ENGAGE_Y + 8,
          radiusPx: 86.25,
          damage: 120,
          hitCount: 3,
          angle: -Math.PI * 0.25,
        },
        {
          type: 'ember_detonate',
          tick: 15,
          x: ROAD_RIGHT - 8,
          y: DEFENSE_LINE_Y - 8,
          radiusPx: 75,
          charges: 4,
          damage: 180,
          hitCount: 4,
        },
      ];

      // Pool initialization uses post-audit #35 fallback radius 48.75 (65 * 0.75)
      expect(s.overkillRingFxPool[0]!.radius).toBeCloseTo(48.75, 4);

      s.consumeSimEvents(events);
      expect(s.arcChainFxPool.filter((e) => e.active).length).toBe(2);
      expect(s.bankshotSparkFxPool.filter((e) => e.active).length).toBe(2);
      expect(s.overkillRingFxPool.filter((e) => e.active).length).toBe(1);
      expect(s.overkillRingFxPool.find((e) => e.active)?.angle).toBeCloseTo(-Math.PI * 0.25, 6);
      expect(s.emberBurstFxPool.filter((e) => e.active).length).toBe(1);

      // Missing/invalid radiusPx on overkill_blast uses post-audit fallback 48.75 (65 * 0.75)
      s.consumeSimEvents([
        {
          type: 'overkill_blast',
          tick: 16,
          x: 270,
          y: 420,
          radiusPx: 0,
          damage: 80,
          hitCount: 1,
          angle: -Math.PI * 0.5,
        },
      ]);
      const fallbackOverkill = s.overkillRingFxPool.filter((e) => e.active)[1]!;
      expect(fallbackOverkill.radius).toBeCloseTo(48.75, 4);
      expect(fallbackOverkill.angle).toBeCloseTo(-Math.PI * 0.5, 6);

      s.fxGfx.resetStats();
      s.renderWorld(1);

      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.arcCalls).toBe(0);
      expect(s.fxGfx.fillRoundedRectCalls).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      // [R34-D1]: all 4 combat FX renderers emit zero strokePath calls (pure fillTriangle quads)
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(24);

      const eps = 1e-4;
      for (const ln of s.fxGfx.lines) {
        expect(ln.x0).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
        expect(ln.x0).toBeLessThanOrEqual(ROAD_RIGHT + eps);
        expect(ln.x1).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
        expect(ln.x1).toBeLessThanOrEqual(ROAD_RIGHT + eps);
        expect(ln.y0).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
        expect(ln.y0).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
        expect(ln.y1).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
        expect(ln.y1).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
      }
      for (const tri of s.fxGfx.triangles) {
        for (const px of [tri.x0, tri.x1, tri.x2]) {
          expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
          expect(px).toBeLessThanOrEqual(ROAD_RIGHT + eps);
        }
        for (const py of [tri.y0, tri.y1, tri.y2]) {
          expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
          expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
        }
      }

      // Flash-OFF renders all 4 FX pools with zero NaN, zero strokePath, and zero errors
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;
      s.fxGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(24);

      // Ring-buffer overflow check: 40 arc_chain events keep fixed capacity 24 (zero growth)
      const flood: SimEvent[] = [];
      for (let i = 0; i < 40; i += 1) {
        flood.push({
          type: 'arc_chain',
          tick: 20 + i,
          fromX: 120 + i * 3,
          fromY: 240,
          toX: 380,
          toY: 360,
          damage: 25,
          viaPylon: i % 2 === 0,
        });
      }
      s.consumeSimEvents(flood);
      expect(s.arcChainFxPool.length).toBe(24);
      expect(s.arcChainFxPool.filter((e) => e.active).length).toBe(24);

      // Hitstop freeze pauses remainingMs countdown
      s.hitstopController.trigger('boss_kill');
      const remBeforeFreeze = s.emberBurstFxPool.find((e) => e.active)!.remainingMs;
      scene.update(16, 16);
      expect(s.emberBurstFxPool.find((e) => e.active)!.remainingMs).toBe(remBeforeFreeze);
      s.hitstopController.reset();

      // Advancing past 280ms expires all 4 pools cleanly
      for (let step = 0; step < 25; step += 1) {
        scene.update(100 + step * 16, 16);
      }
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(false);
      expect(s.bankshotSparkFxPool.some((e) => e.active)).toBe(false);
      expect(s.overkillRingFxPool.some((e) => e.active)).toBe(false);
      expect(s.emberBurstFxPool.some((e) => e.active)).toBe(false);

      // startNewRun resets all active expansion FX entries to inactive
      s.consumeSimEvents(events);
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(true);
      s.startNewRun(999);
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(false);
      expect(s.bankshotSparkFxPool.some((e) => e.active)).toBe(false);
      expect(s.overkillRingFxPool.some((e) => e.active)).toBe(false);
      expect(s.emberBurstFxPool.some((e) => e.active)).toBe(false);

      // enterUpgradePhase() clears all 4 expansion FX pools so tide-clearing bursts never freeze under the card overlay
      s.consumeSimEvents(events);
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(true);
      expect(s.bankshotSparkFxPool.some((e) => e.active)).toBe(true);
      expect(s.overkillRingFxPool.some((e) => e.active)).toBe(true);
      expect(s.emberBurstFxPool.some((e) => e.active)).toBe(true);
      s.enterUpgradePhase();
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(false);
      expect(s.bankshotSparkFxPool.some((e) => e.active)).toBe(false);
      expect(s.overkillRingFxPool.some((e) => e.active)).toBe(false);
      expect(s.emberBurstFxPool.some((e) => e.active)).toBe(false);

      // freezeEndPhaseVisuals() also clears all 4 expansion FX pools for both victory and defeat overlays
      for (const endPhase of ['victory', 'defeat'] as const) {
        s.consumeSimEvents(events);
        expect(s.overkillRingFxPool.some((e) => e.active)).toBe(true);
        s.freezeEndPhaseVisuals(endPhase);
        expect(s.arcChainFxPool.some((e) => e.active)).toBe(false);
        expect(s.bankshotSparkFxPool.some((e) => e.active)).toBe(false);
        expect(s.overkillRingFxPool.some((e) => e.active)).toBe(false);
        expect(s.emberBurstFxPool.some((e) => e.active)).toBe(false);
      }

      // SHUTDOWN empties all 4 expansion FX pools
      scene.events.emit('shutdown');
      expect(s.arcChainFxPool.length).toBe(0);
      expect(s.bankshotSparkFxPool.length).toBe(0);
      expect(s.overkillRingFxPool.length).toBe(0);
      expect(s.emberBurstFxPool.length).toBe(0);
    });

    it('renders expansion status markers (rupture, ember charges, arc anchor) on engageable ashers and skips dead/offscreen ashers', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.projectiles = [];
      s.sim.deployables = [];

      // Baseline empty fx/world draw (unmarked engageable asher)
      s.sim.ashers = [makeTestAsher({ id: 101, x: 260, y: 360 })];
      s.fxGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const baseFxLines = s.fxGfx.lines.length;
      const baseFxTris = s.fxGfx.triangles.length;
      const baseWorldTris = s.worldGfx.triangles.length;

      // Active engageable non-Boss asher with all 3 expansion markers:
      // Commit #44 [R20-3] routes non-Boss expansion markers to depth-10 worldGfx (below Boss Pass 3)
      // while keeping pure fillTriangle quads (zero strokePath/arc/fillPath).
      s.sim.ashers = [
        makeTestAsher({
          id: 102,
          x: 260,
          y: 360,
          emberChargeCount: 3,
          ruptureMarkTicksLeft: 180,
          arcAnchorTicksLeft: 200,
        }),
      ];
      s.fxGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.fxGfx.arcCalls).toBe(0);
      expect(s.worldGfx.arcCalls).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      expect(s.worldGfx.fillPathCalls).toBe(0);
      // [R34-D1]: drawAsherExpansionMarkers renders markers with pure fillTriangle quads (zero strokePath)
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.triangles.length).toBeGreaterThan(baseWorldTris + 10);
      expect(s.fxGfx.triangles.length).toBe(baseFxTris);

      // Dead or above TOP_ENGAGE_Y ashers must NOT draw markers (compare marked vs unmarked exact worldGfx tris)
      s.sim.ashers = [
        makeTestAsher({ id: 103, y: 20 }),
        makeTestAsher({ id: 104, y: 360, hp: 0 }),
      ];
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const unmarkedDeadOffscreenWorldTris = s.worldGfx.triangles.length;

      s.sim.ashers = [
        makeTestAsher({
          id: 103,
          y: 20, // y + radius (37) <= TOP_ENGAGE_Y (74)
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 100,
          arcAnchorTicksLeft: 100,
        }),
        makeTestAsher({
          id: 104,
          y: 360,
          hp: 0,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 100,
          arcAnchorTicksLeft: 100,
        }),
      ];
      s.fxGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.lines.length).toBe(baseFxLines);
      expect(s.fxGfx.triangles.length).toBe(baseFxTris);
      expect(s.worldGfx.triangles.length).toBe(unmarkedDeadOffscreenWorldTris);

      // Engageable Boss renders expansion markers; entering Boss (invulnerable) does not
      s.sim.ashers = [
        makeTestAsher({
          id: 105,
          kind: 'tidebringer-ironspine',
          archetype: 'warden',
          isBoss: true,
          formIndex: 1,
          entranceComplete: true,
          x: 270,
          y: 280,
          radius: 32,
          hp: 900,
          maxHp: 900,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 120,
          arcAnchorTicksLeft: 120,
        }),
      ];
      s.fxGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(baseFxTris + 10);

      s.sim.ashers = [
        makeTestAsher({
          id: 106,
          kind: 'tidebringer-ironspine',
          archetype: 'warden',
          isBoss: true,
          formIndex: 1,
          entranceComplete: false,
          x: 270,
          y: 100,
          radius: 32,
          hp: 900,
          maxHp: 900,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 120,
          arcAnchorTicksLeft: 120,
        }),
      ];
      s.fxGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.triangles.length).toBe(baseFxTris);

      // Strict highway boundary clipping on drawAsherExpansionMarkers in Pass 2 (worldGfx) & Pass 3 (fxGfx):
      // right-edge asher (x = ROAD_RIGHT - radius), bottom-edge asher & Boss (y = 815..816), top-edge asher (y = 58)
      const eps = 1e-4;
      const triKey = (tri: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }): string =>
        `${tri.x0.toFixed(3)},${tri.y0.toFixed(3)},${tri.x1.toFixed(3)},${tri.y1.toFixed(3)},${tri.x2.toFixed(3)},${tri.y2.toFixed(3)}`;
      const assertTrisClipped = (
        tris: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }>,
        minY: number,
        label: string,
      ): void => {
        for (const tri of tris) {
          for (const px of [tri.x0, tri.x1, tri.x2]) {
            expect(px, `${label} tri x`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
            expect(px, `${label} tri x`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
          }
          for (const py of [tri.y0, tri.y1, tri.y2]) {
            expect(py, `${label} tri y`).toBeGreaterThanOrEqual(minY - eps);
            expect(py, `${label} tri y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
          }
        }
      };
      const extractAddedWorldTris = (
        baseTris: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }>,
        markedTris: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }>,
      ) => {
        const counts = new Map<string, number>();
        for (const t of baseTris) {
          const k = triKey(t);
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        const added: Array<{ x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }> = [];
        for (const t of markedTris) {
          const k = triKey(t);
          const rem = counts.get(k) ?? 0;
          if (rem > 0) {
            counts.set(k, rem - 1);
          } else {
            added.push(t);
          }
        }
        return added;
      };
      const assertFxClipped = (minY: number, label: string): void => {
        for (const ln of s.fxGfx.lines) {
          expect(ln.x0, `${label} line x0`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
          expect(ln.x0, `${label} line x0`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
          expect(ln.x1, `${label} line x1`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
          expect(ln.x1, `${label} line x1`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
          expect(ln.y0, `${label} line y0`).toBeGreaterThanOrEqual(minY - eps);
          expect(ln.y0, `${label} line y0`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
          expect(ln.y1, `${label} line y1`).toBeGreaterThanOrEqual(minY - eps);
          expect(ln.y1, `${label} line y1`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
        }
        assertTrisClipped(s.fxGfx.triangles, minY, label);
      };

      // Right-edge asher + bottom-edge asher + top-edge emerging asher (no Boss HP bar -> minY = TOP_ENGAGE_Y = 74)
      s.sim.ashers = [
        makeTestAsher({ id: 201, x: ROAD_RIGHT - 17, y: 400, radius: 17 }),
        makeTestAsher({ id: 202, x: 270, y: 816, radius: 17 }),
        makeTestAsher({ id: 203, x: 220, y: 58, radius: 17 }),
      ];
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const unmarkedBoundaryWorldTris = s.worldGfx.triangles.slice();

      s.sim.ashers = [
        makeTestAsher({
          id: 201,
          x: ROAD_RIGHT - 17,
          y: 400,
          radius: 17,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 180,
          arcAnchorTicksLeft: 180,
        }),
        makeTestAsher({
          id: 202,
          x: 270,
          y: 816,
          radius: 17,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 180,
          arcAnchorTicksLeft: 180,
        }),
        makeTestAsher({
          id: 203,
          x: 220,
          y: 58, // y + radius = 75 > TOP_ENGAGE_Y (74), arc anchor tries to draw at y=36.5!
          radius: 17,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 180,
          arcAnchorTicksLeft: 180,
        }),
      ];
      s.fxGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      expect(s.worldGfx.fillPathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBe(baseFxTris);
      const boundaryMarkerTris = extractAddedWorldTris(unmarkedBoundaryWorldTris, s.worldGfx.triangles);
      expect(boundaryMarkerTris.length).toBeGreaterThan(0);
      assertTrisClipped(boundaryMarkerTris, TOP_ENGAGE_Y, 'boundary ashers (worldGfx)');
      assertFxClipped(TOP_ENGAGE_Y, 'boundary ashers (fxGfx)');

      // Bottom-edge Boss (Pass 3 fxGfx) + top-edge asher (Pass 2 worldGfx) under active Boss HP bar (minY raised to 114)
      const bossBar = s.bossPresentation.getState().bar;
      bossBar.visible = true;
      bossBar.alpha = 1;
      s.sim.ashers = [
        makeTestAsher({
          id: 204,
          kind: 'tidebringer-ironspine',
          archetype: 'warden',
          isBoss: true,
          formIndex: 1,
          entranceComplete: true,
          x: 270,
          y: 815,
          radius: 32,
          hp: 900,
          maxHp: 900,
        }),
        makeTestAsher({ id: 205, x: 200, y: 102, radius: 17 }),
      ];
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const unmarkedBossBarWorldTris = s.worldGfx.triangles.slice();

      s.sim.ashers = [
        makeTestAsher({
          id: 204,
          kind: 'tidebringer-ironspine',
          archetype: 'warden',
          isBoss: true,
          formIndex: 1,
          entranceComplete: true,
          x: 270,
          y: 815,
          radius: 32,
          hp: 900,
          maxHp: 900,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 180,
          arcAnchorTicksLeft: 180,
        }),
        makeTestAsher({
          id: 205,
          x: 200,
          y: 102, // arc anchor at y = 102 - 17 - 4.5 = 80.5 < 114 Boss bar clip!
          radius: 17,
          emberChargeCount: 4,
          ruptureMarkTicksLeft: 180,
          arcAnchorTicksLeft: 180,
        }),
      ];
      s.fxGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(baseFxTris);
      const bossBarGruntMarkerTris = extractAddedWorldTris(unmarkedBossBarWorldTris, s.worldGfx.triangles);
      expect(bossBarGruntMarkerTris.length).toBeGreaterThan(0);
      assertTrisClipped(bossBarGruntMarkerTris, 114, 'bossBar active grunt markers (worldGfx)');
      assertFxClipped(114, 'bossBar active + bottom Boss (fxGfx)');
      bossBar.visible = false;
      bossBar.alpha = 0;
    });

    it('renders #29 guardrail bankshot reflection dashed preview strictly inside highway for legal turrets with 0 strokePath, exact 0.15 slope floor, and excludes cinderlob, tidereel & ashrain', () => {
      const scene = mountScene('?turret=ridgebreaker&cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.burnZones = [];
      s.sim.phase = 'combat';
      s.armoryOpen = false;

      // Aim diagonally left so primary ray hits left guardrail (x=50) around y=420
      const diagLeftAngle = Math.atan2(420 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
      s.sim.turret.aimAngle = diagLeftAngle;
      s.aimX = ROAD_LEFT;
      s.aimY = 420;

      // 1. Without #29 active (including default undefined expansionMods): baseline triangle count
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const baseTriCount = s.worldGfx.triangles.length;
      const baseStrokeCalls = s.worldGfx.strokePathCalls;

      // 2. With #29 active: draws cold-steel blue reflected dashed preview using fillTriangle (0 extra strokePath!)
      const em = getOrCreateExpansionMods(s.sim);
      em.guardrailMaxWallBounces = 1;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.worldGfx.strokePathCalls).toBe(baseStrokeCalls);
      expect(s.worldGfx.triangles.length).toBeGreaterThan(baseTriCount + 6);

      // Filter the cold-steel blue bankshot triangles (0x7bb9db..0x90cbeb) and verify strict clipping bounds
      const bankTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0x90cbeb || t.color === 0x7bb9db,
      );
      expect(bankTris.length).toBeGreaterThanOrEqual(8);
      const eps = 1e-4;
      for (const tri of bankTris) {
        for (const px of [tri.x0, tri.x1, tri.x2]) {
          expect(px).toBeGreaterThanOrEqual(ROAD_LEFT + 1 - eps);
          expect(px).toBeLessThanOrEqual(ROAD_RIGHT - 1 + eps);
        }
        for (const py of [tri.y0, tri.y1, tri.y2]) {
          expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
          expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
        }
      }

      // 3. Shallow near-horizontal angle tests GUARDRAIL_MIN_UPWARD_SLOPE = 0.15 clamping & strict clipping
      s.sim.turret.aimAngle = -0.05; // aiming right nearly flat
      s.aimX = ROAD_RIGHT;
      s.aimY = s.sim.turret.y - 10;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.worldGfx.nanCount).toBe(0);
      const shallowBankTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0x90cbeb || t.color === 0x7bb9db,
      );
      expect(shallowBankTris.length).toBeGreaterThan(4);
      let minRefX = Infinity;
      let maxRefX = -Infinity;
      let yAtMinX = 0;
      let yAtMaxX = 0;
      for (const tri of shallowBankTris) {
        for (const [px, py] of [
          [tri.x0, tri.y0],
          [tri.x1, tri.y1],
          [tri.x2, tri.y2],
        ] as const) {
          expect(px).toBeGreaterThanOrEqual(ROAD_LEFT + 1 - eps);
          expect(px).toBeLessThanOrEqual(ROAD_RIGHT - 1 + eps);
          expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
          expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
          if (px < minRefX) {
            minRefX = px;
            yAtMinX = py;
          }
          if (px > maxRefX) {
            maxRefX = px;
            yAtMaxX = py;
          }
        }
      }
      // Reflected left-going ray climbs upward with slope >= 0.15 (y decreases as x decreases)
      const dxSpan = maxRefX - minRefX;
      expect(dxSpan).toBeGreaterThan(40);
      const dyClimb = yAtMaxX - yAtMinX;
      expect(dyClimb / dxSpan).toBeGreaterThanOrEqual(0.14);

      // 4. Straight-up aim does NOT hit either guardrail -> 0 reflection triangles
      s.sim.turret.aimAngle = -Math.PI / 2;
      s.aimX = TURRET_X;
      s.aimY = 200;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x90cbeb || t.color === 0x7bb9db).length,
      ).toBe(0);

      // 5. Excluded turrets (cinderlob delayed_mortar, tidereel returning_blade, ashrain rapid_stream) NEVER draw reflection preview
      s.sim.turret.aimAngle = diagLeftAngle;
      for (const excludedTurretId of [
        'cinderlob',
        'tidereel',
        'ashrain',
      ] as const satisfies readonly TurretId[]) {
        const excludedScene = mountScene(`?turret=${excludedTurretId}&cards=expansion`);
        const es = asInternals(excludedScene);
        getOrCreateExpansionMods(es.sim).guardrailMaxWallBounces = 1;
        es.sim.turret.aimAngle = diagLeftAngle;
        es.worldGfx.resetStats();
        es.renderWorld(1);
        expect(
          es.worldGfx.triangles.filter((t) => t.color === 0x90cbeb || t.color === 0x7bb9db).length,
          `excluded turret ${excludedTurretId} must not draw #29 reflection preview`,
        ).toBe(0);
      }

      // Also verify ashlance (legal piercing_lance turret) draws #29 reflection preview cleanly
      const lanceScene = mountScene('?turret=ashlance&cards=expansion');
      const ls = asInternals(lanceScene);
      getOrCreateExpansionMods(ls.sim).guardrailMaxWallBounces = 1;
      ls.sim.turret.aimAngle = diagLeftAngle;
      ls.worldGfx.resetStats();
      ls.renderWorld(1);
      expect(
        ls.worldGfx.triangles.filter((t) => t.color === 0x90cbeb || t.color === 0x7bb9db).length,
      ).toBeGreaterThanOrEqual(8);

      // 6. Armory open suppresses reflection preview
      s.sim.turret.aimAngle = diagLeftAngle;
      s.armoryOpen = true;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x90cbeb || t.color === 0x7bb9db).length,
      ).toBe(0);

      // 7. Upgrade phase suppresses reflection preview
      s.armoryOpen = false;
      s.sim.phase = 'upgrade';
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(
        s.worldGfx.triangles.filter((t) => t.color === 0x90cbeb || t.color === 0x7bb9db).length,
      ).toBe(0);
    });
  });

  describe('4. Post-Audit HUD & FX Clarity (#21, #22, #49/#16, #55)', () => {
    const FLASH_LEVELS = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    function sumRectLum(rects: readonly RecordedRect[]): number {
      let sum = 0;
      for (const r of rects) {
        sum += computeRelativeLuminance(r.color) * r.alpha;
      }
      return sum;
    }

    function sumTriLum(tris: readonly RecordedTriangle[]): number {
      let sum = 0;
      for (const t of tris) {
        sum += computeRelativeLuminance(t.color) * t.alpha;
      }
      return sum;
    }

    it('factors #22 redlineGovHeatMult and #21 gearshiftSurgeHeatMult / gearshiftStaleHeatMult into computeEffectiveNetHeatPerSec()', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 2;
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.5;

      const baseNet = s.computeEffectiveNetHeatPerSec();
      const baseCool = s.sim.turret.spec.coolRate * (1 + s.sim.cardMods.tuningCoolRateBonus);
      const baseGen = baseNet + baseCool;
      expect(baseGen).toBeGreaterThan(0);

      // #22 Redline Governor: sub-redline (0.50 < 0.70) keeps heat gen unchanged; in-redline [0.70, 0.90) applies redlineGovHeatMult (0.88);
      // >= forcedRatio (0.90) and overheated states do NOT apply governor discount (exact sim parity)
      const em = getOrCreateExpansionMods(s.sim);
      em.hasRedlineGovernor = true;
      em.redlineGovHeatMult = 0.88;
      em.redlineGovForcedOverheatRatio = 0.9;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen - baseCool, 5);

      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen * 0.88 - baseCool, 5);

      // Negative boundaries for #22: heatRatio >= forcedRatio (0.90) and overheated === true
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.9;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen - baseCool, 5);

      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
      s.sim.turret.overheated = true;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen - baseCool, 5);
      s.sim.turret.overheated = false;

      // #21 Gearshift Surge: active surge (expireTicks > 0, shotsUsed < maxShots, spanTicks > 0 || shotsUsed < minShots) multiplies heat gen by 0.65
      em.hasRedlineGovernor = false;
      em.hasGearshiftSurge = true;
      em.gearshiftSurgeHeatMult = 0.65;
      em.gearshiftStaleHeatMult = 1.3;
      em.gearshiftMinShots = 1;
      em.gearshiftMaxShots = 4;
      em.gearshiftStaleThresholdTicks = 132;
      em.gearshiftSurgeActive = true;
      em.gearshiftSurgeExpireTicks = 180;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 1;
      em.sameTierFiringTicks = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen * 0.65 - baseCool, 5);

      // Negative boundaries for #21: expireTicks === 0 -> surge inactive; spanTicks === 0 && shotsUsed >= minShots -> surge inactive
      em.gearshiftSurgeExpireTicks = 0;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen - baseCool, 5);

      em.gearshiftSurgeExpireTicks = 90;
      em.gearshiftSurgeWindowTicks = 0;
      em.gearshiftSurgeShotsUsed = 1;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen - baseCool, 5);

      // Guaranteed-shot grace boundary: spanTicks === 0 && shotsUsed === 0 (< minShots) -> surge still applies
      em.gearshiftSurgeShotsUsed = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen * 0.65 - baseCool, 5);

      // Exhausted surge shots (shotsUsed === maxShots) falls through; if stale >= threshold applies stale multiplier (1.30)
      em.gearshiftSurgeExpireTicks = 180;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 4;
      em.sameTierFiringTicks = 40;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen - baseCool, 5);

      em.sameTierFiringTicks = 132;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen * 1.3 - baseCool, 5);

      // #21 surge + #22 redline governor stack multiplicatively (0.88 * 0.65 = 0.572), clamped at EXPANSION_HEAT_MULT_FLOOR (0.65)
      em.hasRedlineGovernor = true;
      em.gearshiftSurgeActive = true;
      em.gearshiftSurgeExpireTicks = 180;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseGen * 0.65 - baseCool, 5);
    });

    it('renders #22 90% hard-lock danger marker and locked [90%, 100%] cap band on both bottom heat bar and turret arc (WebGL-safe, Flash-OFF monotonic)', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.phase = 'combat';
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.78;
      s.sim.turret.overheated = false;
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;

      // Baseline without #22: zero crimson-lock cap rects (0x5c1922) on heat bar or turret arc
      s.hudGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderHud();
      s.renderWorld(1);
      expect(s.hudGfx.rects.filter((r) => r.color === 0x5c1922).length).toBe(0);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x5c1922).length).toBe(0);

      // Activate #22 Redline Governor
      const em = getOrCreateExpansionMods(s.sim);
      em.hasRedlineGovernor = true;
      em.redlineGovForcedOverheatRatio = 0.9;

      const hudBandLums: number[] = [];
      const arcBandLums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.hudGfx.resetStats();
        s.worldGfx.resetStats();
        s.renderHud();
        s.renderWorld(1);

        expect(s.hudGfx.arcCalls).toBe(0);
        expect(s.hudGfx.fillPathCalls).toBe(0);
        expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
        expect(s.hudGfx.strokeRoundedRectCalls).toBe(0);
        expect(s.hudGfx.nanCount).toBe(0);
        expect(s.worldGfx.arcCalls).toBe(0);
        expect(s.worldGfx.fillPathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);

        // Bottom heat bar locked [90%, 100%] band & 90% hard-lock post around x=203.4..224, y=939
        const lockBarRects = s.hudGfx.rects.filter(
          (r) => r.x >= 200 && r.x <= 226 && r.y >= 933 && r.y <= 948 && r.color !== 0x1f242d,
        );
        expect(lockBarRects.some((r) => r.color === 0x5c1922)).toBe(true);
        expect(lockBarRects.length).toBeGreaterThanOrEqual(5);
        hudBandLums.push(sumRectLum(lockBarRects));

        // Turret heat arc locked [90%, 100%] cap band & radial hard-lock danger marker around turret (r=34)
        const nearTurretLockTris = s.worldGfx.triangles.filter(
          (t) =>
            Math.hypot(t.x0 - TURRET_X, t.y0 - TURRET_Y) >= 24 &&
            Math.hypot(t.x0 - TURRET_X, t.y0 - TURRET_Y) <= 46 &&
            (t.color === 0x5c1922 ||
              t.color === 0xd94848 ||
              t.color === 0xf87171 ||
              t.color === 0xdc3b3b ||
              t.color === 0xff6b4a ||
              t.x0 > TURRET_X + 20 && t.y0 < TURRET_Y - 5 && computeRelativeLuminance(t.color) > 0.15),
        );
        expect(s.worldGfx.triangles.some((t) => t.color === 0x5c1922)).toBe(true);
        expect(nearTurretLockTris.length).toBeGreaterThanOrEqual(8);
        arcBandLums.push(sumTriLum(nearTurretLockTris));
      }

      for (let i = 1; i < FLASH_LEVELS.length; i += 1) {
        expect(hudBandLums[i]!).toBeGreaterThanOrEqual(hudBandLums[i - 1]!);
        expect(arcBandLums[i]!).toBeGreaterThanOrEqual(arcBandLums[i - 1]!);
      }
      expect(hudBandLums[2]!).toBeGreaterThan(hudBandLums[0]!);
      expect(arcBandLums[2]!).toBeGreaterThan(arcBandLums[0]!);
    });

    it('renders #49/#16 ventBarrierHp teal-cyan HP-bar overlay, turret chassis shield/vulnerability rings, and shield_discharge FX pulse with Flash-OFF monotonicity and lifecycle resets', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.phase = 'combat';
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;

      const em = getOrCreateExpansionMods(s.sim);
      em.hasAegisDischarge = false;
      s.sim.cardMods.ventBarrierMax = 36;
      s.sim.cardMods.ventBarrierHp = 0;

      // 1. Baseline: no shield, no #49 -> zero teal shield rects on HP bar & zero shield/vulnerability rings on turret
      s.hudGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderHud();
      s.renderWorld(1);
      const hpBarShieldRectsBase = s.hudGfx.rects.filter(
        (r) => r.x >= 239 && r.x <= 525 && r.y >= 50 && r.y <= 62 && r.color === 0x2dd4bf,
      );
      expect(hpBarShieldRectsBase.length).toBe(0);
      expect(s.hpLabel.text).toBe(`防线耐久 ${Math.ceil(s.sim.hp)} / ${s.sim.maxHp}`);
      expect(s.hpLabel.text).not.toContain(' · 盾 ');
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x2dd4bf).length).toBe(0);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0xd9603b).length).toBe(0);

      // 2. Partial shield (18 / 36 = 50%) vs full shield (36 / 36 = 100%) scales HP-bar teal strip cleanly
      // and stays strictly contained inside HP bar [240, 524] x [53, 60]
      const collectHpBarShieldRects = () =>
        s.hudGfx.rects.filter(
          (r) =>
            r.x >= 235 &&
            r.x <= 529 &&
            r.y >= 49 &&
            r.y <= 64 &&
            r.color !== 0x1f242d &&
            r.color !== 0xd9cbb5 &&
            r.color !== 0x64748b &&
            r.color !== 0xe89b3c &&
            r.color !== 0xf25c2a,
        );
      const assertStrictHpBarContainment = (
        rects: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
      ): void => {
        expect(rects.length).toBe(3);
        for (const r of rects) {
          expect(r.x).toBeGreaterThanOrEqual(240);
          expect(r.x + r.w).toBeLessThanOrEqual(524);
          expect(r.y).toBeGreaterThanOrEqual(53);
          expect(r.y + r.h).toBeLessThanOrEqual(60);
        }
      };

      s.sim.cardMods.ventBarrierHp = 18;
      s.hudGfx.resetStats();
      s.worldGfx.resetStats();
      s.renderHud();
      s.renderWorld(1);
      const halfShieldRects = collectHpBarShieldRects();
      assertStrictHpBarContainment(halfShieldRects);
      const halfShieldRect = halfShieldRects.find(
        (r) => r.x === 240 && r.y === 53 && r.h === 3 && r.color === 0x2dd4bf,
      );
      expect(halfShieldRect).toBeDefined();
      expect(halfShieldRect!.w).toBeCloseTo(142, 1); // 284 * 0.5
      expect(s.hpLabel.text).toBe(`防线耐久 ${Math.ceil(s.sim.hp)} / ${s.sim.maxHp} · 盾 18`);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x2dd4bf).length).toBeGreaterThanOrEqual(20);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0xd9603b).length).toBe(0);

      s.sim.cardMods.ventBarrierHp = 36;
      const hpShieldLums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.hudGfx.resetStats();
        s.renderHud();
        expect(s.hpLabel.text).toBe(`防线耐久 ${Math.ceil(s.sim.hp)} / ${s.sim.maxHp} · 盾 36`);
        expect(s.hudGfx.arcCalls).toBe(0);
        expect(s.hudGfx.fillPathCalls).toBe(0);
        const shieldRects = collectHpBarShieldRects();
        assertStrictHpBarContainment(shieldRects);
        if (!lvl.flashEnabled) {
          expect(shieldRects[0]!.w).toBeCloseTo(284, 1);
          expect(shieldRects[0]!.w).toBeGreaterThan(halfShieldRect!.w);
        }
        hpShieldLums.push(sumRectLum(shieldRects));
      }
      expect(hpShieldLums[1]!).toBeGreaterThanOrEqual(hpShieldLums[0]!);
      expect(hpShieldLums[2]!).toBeGreaterThan(hpShieldLums[0]!);
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;

      // 3. #49 unshielded vulnerability rim (hasAegisDischarge && ventBarrierHp <= 0)
      em.hasAegisDischarge = true;
      s.sim.cardMods.ventBarrierHp = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x2dd4bf).length).toBe(0);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0xd9603b).length).toBeGreaterThanOrEqual(16);

      // 4. shield_discharge event triggers aegisDischargeFlashMs -> renders teal-gold shock ring on fxGfx strictly above BOTTOM_BAR_TOP_Y (906)
      s.consumeSimEvents([
        {
          type: 'shield_discharge',
          tick: 30,
          shieldSpent: 6,
          shieldRemaining: 12,
        },
      ]);
      expect(s.aegisDischargeFlashMs).toBeGreaterThan(0);

      const dischargeLums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expect(s.fxGfx.arcCalls).toBe(0);
        expect(s.fxGfx.fillPathCalls).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);
        expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(30);
        for (const tri of s.fxGfx.triangles) {
          expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(906 + 1e-4);
        }
        dischargeLums.push(sumTriLum(s.fxGfx.triangles));
      }
      expect(dischargeLums[1]!).toBeGreaterThanOrEqual(dischargeLums[0]!);
      expect(dischargeLums[2]!).toBeGreaterThan(dischargeLums[0]!);

      // Late-decay + danger-jitter worst case: aegisDischargeFlashMs = 4, heat = 0.95 * maxHeat, full shake
      // proves outer shock ring + clipBounds never intrude past BOTTOM_BAR_TOP_Y (906)
      const savedFlashMs = s.aegisDischargeFlashMs;
      const savedHeat = s.sim.turret.heat;
      const savedShakeEnabled = s.accessibility.shakeEnabled;
      const savedShakeIntensity = s.accessibility.shakeIntensity;
      const savedVisualTimeMs = s.visualTimeMs;
      s.aegisDischargeFlashMs = 4;
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
      s.accessibility.shakeEnabled = true;
      s.accessibility.shakeIntensity = 1;
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      for (const sampleTimeMs of [0, 17, 37, 61, 89, 131]) {
        s.visualTimeMs = sampleTimeMs;
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(30);
        for (const tri of s.fxGfx.triangles) {
          expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(906 + 1e-4);
        }
      }
      s.aegisDischargeFlashMs = savedFlashMs;
      s.sim.turret.heat = savedHeat;
      s.accessibility.shakeEnabled = savedShakeEnabled;
      s.accessibility.shakeIntensity = savedShakeIntensity;
      s.visualTimeMs = savedVisualTimeMs;

      // 5. Hitstop freezes aegisDischargeFlashMs; advancing >240ms expires it; startNewRun / enterUpgradePhase / freezeEndPhaseVisuals / shutdown reset it
      s.hitstopController.trigger('boss_kill');
      const remBeforeFreeze = s.aegisDischargeFlashMs;
      scene.update(16, 16);
      expect(s.aegisDischargeFlashMs).toBe(remBeforeFreeze);
      s.hitstopController.reset();

      for (let step = 0; step < 20; step += 1) {
        scene.update(100 + step * 16, 16);
      }
      expect(s.aegisDischargeFlashMs).toBe(0);

      const dischargeEv: SimEvent[] = [
        { type: 'shield_discharge', tick: 40, shieldSpent: 6, shieldRemaining: 6 },
      ];
      s.consumeSimEvents(dischargeEv);
      expect(s.aegisDischargeFlashMs).toBeGreaterThan(0);
      s.startNewRun(888);
      expect(s.aegisDischargeFlashMs).toBe(0);

      s.consumeSimEvents(dischargeEv);
      s.enterUpgradePhase();
      expect(s.aegisDischargeFlashMs).toBe(0);

      s.consumeSimEvents(dischargeEv);
      s.freezeEndPhaseVisuals('victory');
      expect(s.aegisDischargeFlashMs).toBe(0);

      s.consumeSimEvents(dischargeEv);
      scene.events.emit('shutdown');
      expect(s.aegisDischargeFlashMs).toBe(0);
    });

    it('renders #55 wing ammo charge pips on shoulder pedestals, copper-teal isDeployableShot bullets, and #21 surge/stale throttle accent bar with 0 new Text objects', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.burnZones = [];
      s.sim.phase = 'combat';

      const em = getOrCreateExpansionMods(s.sim);
      const leftWing: DeployableEntity = {
        id: 701,
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 14,
        permanent: true,
        remainingTicks: -1,
        maxTicks: -1,
        actionCooldownTicks: 0,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 1,
        side: -1,
      };
      em.hasShoulderAutocannon = true;
      em.shoulderMaxAmmoCharges = 4;
      em.shoulderAmmoCharges = 3;
      s.sim.deployables = [leftWing];
      s.sim.projectiles = [];
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;

      // 1. #55 Wing ammo charge pips populated from em.shoulderAmmoCharges / em.shoulderMaxAmmoCharges
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const nearWingRects = s.worldGfx.rects.filter(
        (r) => Math.abs(r.x - leftWing.x) < 20 && Math.abs(r.y - leftWing.y) < 20,
      );
      expect(nearWingRects.filter((r) => r.color === 0x36b89e).length).toBe(3);
      expect(nearWingRects.filter((r) => r.color === 0x3b4452).length).toBe(1);

      em.shoulderAmmoCharges = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const nearWingEmpty = s.worldGfx.rects.filter(
        (r) => Math.abs(r.x - leftWing.x) < 20 && Math.abs(r.y - leftWing.y) < 20,
      );
      expect(nearWingEmpty.filter((r) => r.color === 0x36b89e).length).toBe(0);
      expect(nearWingEmpty.filter((r) => r.color === 0x3b4452).length).toBe(4);

      // 12-charge high-capacity continuous bar mode stays strictly inside chamfered pedestal octagon
      em.shoulderMaxAmmoCharges = 12;
      em.shoulderAmmoCharges = 7;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const nearWingBar = s.worldGfx.rects.filter(
        (r) =>
          Math.abs(r.x - leftWing.x) < 20 &&
          Math.abs(r.y - leftWing.y) < 20 &&
          (r.color === 0x141820 || r.color === 0x3b4452 || r.color === 0x36b89e),
      );
      const barBgRects = nearWingBar.filter((r) => r.color === 0x141820);
      const barEmptyRects = nearWingBar.filter((r) => r.color === 0x3b4452);
      const barLitRects = nearWingBar.filter((r) => r.color === 0x36b89e);
      expect(barBgRects).toHaveLength(1);
      expect(barEmptyRects).toHaveLength(1);
      expect(barLitRects).toHaveLength(1);
      expect(barLitRects[0]!.w).toBeCloseTo(barEmptyRects[0]!.w * (7 / 12), 1);
      const wingPadHalf = leftWing.radius * 0.92;
      const wingPadCut = leftWing.radius * 0.24;
      const wingChamferLimit = 2 * wingPadHalf - wingPadCut;
      for (const r of nearWingBar) {
        const corners: ReadonlyArray<readonly [number, number]> = [
          [r.x, r.y],
          [r.x + r.w, r.y],
          [r.x, r.y + r.h],
          [r.x + r.w, r.y + r.h],
        ];
        for (const [cx, cy] of corners) {
          expect(Math.abs(cx - leftWing.x) + Math.abs(cy - leftWing.y)).toBeLessThanOrEqual(
            wingChamferLimit - 0.8 + 1e-6,
          );
        }
      }

      // 2. isDeployableShot === true bullet renders distinct copper-teal tracer (0x4de0c8) & core (0xd8fff6) even when main turret is in redline
      const sentryProj: Projectile = {
        id: 801,
        weaponId: 'shoulder_autocannon',
        x: 200,
        y: 420,
        prevX: 196,
        prevY: 432,
        vx: 160,
        vy: -520,
        radius: 3.5,
        damage: 18,
        baseDamage: 18,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 4,
        isDeployableShot: true,
      };
      const mainProj: Projectile = {
        id: 802,
        weaponId: 'ashrain',
        x: 340,
        y: 420,
        prevX: 340,
        prevY: 434,
        vx: 0,
        vy: -600,
        radius: 4,
        damage: 20,
        baseDamage: 20,
        isCrit: false,
        inRedline: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 4,
      };
      s.sim.deployables = [];
      s.sim.projectiles = [sentryProj, mainProj];
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8; // redline active!

      const sentryLums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expect(s.fxGfx.arcCalls).toBe(0);
        expect(s.fxGfx.fillPathCalls).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);

        const sentryTris = s.fxGfx.triangles.filter((t) => t.x0 < 260 && t.y0 > 380 && t.y0 < 460);
        const mainTris = s.fxGfx.triangles.filter((t) => t.x0 > 300 && t.y0 > 380 && t.y0 < 460);
        expect(sentryTris.length).toBeGreaterThanOrEqual(4);
        expect(mainTris.length).toBeGreaterThanOrEqual(4);
        if (lvl.flashIntensity === 1) {
          expect(sentryTris.some((t) => t.color === 0x4de0c8)).toBe(true);
          expect(sentryTris.some((t) => t.color === 0xd8fff6)).toBe(true);
          // Main bullet remains warm amber/white, NOT copper-teal
          expect(mainTris.some((t) => t.color === 0x4de0c8)).toBe(false);
        } else if (!lvl.flashEnabled) {
          expect(sentryTris.some((t) => t.color === 0x34b8a3)).toBe(true);
          expect(sentryTris.some((t) => t.color === 0x63c7b5)).toBe(true);
        }
        sentryLums.push(sumTriLum(sentryTris));
      }
      expect(sentryLums[1]!).toBeGreaterThanOrEqual(sentryLums[0]!);
      expect(sentryLums[2]!).toBeGreaterThan(sentryLums[0]!);

      // 3. #21 Gearshift Surge / Stale-Tax compact accent bar next to bottom throttle pill (0 new Text objects!)
      const managedTextCountBefore = s.managedTexts.length;
      em.hasGearshiftSurge = false;
      s.hudGfx.resetStats();
      s.renderHud();
      const cueZoneRects = () =>
        s.hudGfx.rects.filter(
          (r) =>
            (r.x >= 373 && r.x <= 381 && r.y >= 916 && r.y <= 950) ||
            (r.x >= 289 && r.x <= 333 && r.y >= 909 && r.y <= 916),
        );
      expect(cueZoneRects().length).toBe(0);

      // Surge active -> bright cyan-gold accent ticks/bar
      em.hasGearshiftSurge = true;
      em.gearshiftMinShots = 1;
      em.gearshiftMaxShots = 4;
      em.gearshiftStaleThresholdTicks = 132;
      em.gearshiftSurgeActive = true;
      em.gearshiftSurgeExpireTicks = 180;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 1;
      em.sameTierFiringTicks = 0;
      const surgeLums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.hudGfx.resetStats();
        s.renderHud();
        const rects = cueZoneRects();
        expect(rects.length).toBeGreaterThanOrEqual(4);
        if (!lvl.flashEnabled) {
          expect(rects.some((r) => r.color === 0x22b8cf)).toBe(true);
          expect(rects.some((r) => r.color === 0xd9a438)).toBe(true);
        } else if (lvl.flashIntensity === 1) {
          expect(rects.some((r) => r.color === 0x38e8ff)).toBe(true);
          expect(rects.some((r) => r.color === 0xfde047)).toBe(true);
        }
        surgeLums.push(sumRectLum(rects));
      }
      expect(surgeLums[1]!).toBeGreaterThanOrEqual(surgeLums[0]!);
      expect(surgeLums[2]!).toBeGreaterThan(surgeLums[0]!);

      // #21 Negative boundaries & guaranteed-shot remaining tick count parity
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;
      em.sameTierFiringTicks = 0;

      // expireTicks === 0 -> surge does not render (only 1 idle recessed track 0x181c23, zero cyan/gold surge rects)
      em.gearshiftSurgeActive = true;
      em.gearshiftSurgeExpireTicks = 0;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 0;
      s.hudGfx.resetStats();
      s.renderHud();
      const expiredCueRects = cueZoneRects();
      expect(expiredCueRects).toHaveLength(1);
      expect(expiredCueRects[0]!.color).toBe(0x181c23);

      // spanTicks === 0 && shotsUsed >= minShots -> surge does not render (only idle recessed track 0x181c23)
      em.gearshiftSurgeExpireTicks = 90;
      em.gearshiftSurgeWindowTicks = 0;
      em.gearshiftSurgeShotsUsed = 1;
      s.hudGfx.resetStats();
      s.renderHud();
      const exhaustedSpanCueRects = cueZoneRects();
      expect(exhaustedSpanCueRects).toHaveLength(1);
      expect(exhaustedSpanCueRects[0]!.color).toBe(0x181c23);

      // spanTicks === 0 && shotsUsed === 0 (< minShots) -> lights exactly 1 guaranteed-shot tick (NOT 4)
      em.gearshiftSurgeShotsUsed = 0;
      s.hudGfx.resetStats();
      s.renderHud();
      const verticalStackRects = s.hudGfx.rects.filter(
        (r) => r.x >= 373 && r.x <= 381 && r.y >= 916 && r.y <= 950,
      );
      const litVerticalTicks = verticalStackRects.filter(
        (r) => r.color === 0x22b8cf || r.color === 0xd9a438,
      );
      const unlitVerticalTicks = verticalStackRects.filter((r) => r.color === 0x334155);
      expect(litVerticalTicks).toHaveLength(1);
      expect(unlitVerticalTicks).toHaveLength(3);

      // Stale tax active -> crimson-orange accent bar
      em.gearshiftSurgeActive = false;
      em.sameTierFiringTicks = 140;
      const staleLums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.hudGfx.resetStats();
        s.renderHud();
        const rects = cueZoneRects();
        expect(rects.length).toBeGreaterThanOrEqual(3);
        if (!lvl.flashEnabled) {
          expect(rects.some((r) => r.color === 0xd94832)).toBe(true);
          expect(rects.some((r) => r.color === 0xd97324)).toBe(true);
        } else if (lvl.flashIntensity === 1) {
          expect(rects.some((r) => r.color === 0xff6840)).toBe(true);
          expect(rects.some((r) => r.color === 0xfb923c)).toBe(true);
        }
        staleLums.push(sumRectLum(rects));
      }
      expect(staleLums[1]!).toBeGreaterThanOrEqual(staleLums[0]!);
      expect(staleLums[2]!).toBeGreaterThan(staleLums[0]!);
      expect(s.managedTexts.length).toBe(managedTextCountBefore);
    });
  });

  describe('5. Batch 2A Battlefield FX, Pain Shackle Tethers & Heat-Trend Parity (#23, #37, #43, #50)', () => {
    const FLASH_LEVELS = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    function sumFxLuminance(gfx: RecGfxInstance): number {
      let sum = 0;
      for (const ln of gfx.lines) {
        sum += computeRelativeLuminance(ln.color) * ln.alpha;
      }
      for (const tri of gfx.triangles) {
        sum += computeRelativeLuminance(tri.color) * tri.alpha;
      }
      return sum;
    }

    function assertFxStrictlyInsideHighway(gfx: RecGfxInstance, label: string): void {
      const eps = 1e-4;
      for (const ln of gfx.lines) {
        expect(ln.x0, `${label} line x0`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
        expect(ln.x0, `${label} line x0`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
        expect(ln.x1, `${label} line x1`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
        expect(ln.x1, `${label} line x1`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
        expect(ln.y0, `${label} line y0`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
        expect(ln.y0, `${label} line y0`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
        expect(ln.y1, `${label} line y1`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
        expect(ln.y1, `${label} line y1`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
      }
      for (const tri of gfx.triangles) {
        for (const px of [tri.x0, tri.x1, tri.x2]) {
          expect(px, `${label} tri x`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
          expect(px, `${label} tri x`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
        }
        for (const py of [tri.y0, tri.y1, tri.y2]) {
          expect(py, `${label} tri y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - eps);
          expect(py, `${label} tri y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
        }
      }
    }

    it('consumes quench_cone, fuel_air_blast, and bulwark_slam into fixed pools (4/6/3), clips strictly inside highway, stays Flash-OFF monotonic, pauses on hitstop, expires cleanly, and clears across lifecycle resets', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.burnZones = [];
      s.sim.painShackles = [];
      s.sim.phase = 'combat';

      expect(s.quenchConeFxPool.length).toBe(4);
      expect(s.fuelAirFxPool.length).toBe(6);
      expect(s.bulwarkSlamFxPool.length).toBe(3);

      // Deliberately straddle highway boundaries (turret below defense line, right-top corner blast, wide defense-line slam)
      const batch2aEvents: SimEvent[] = [
        {
          type: 'quench_cone',
          tick: 21,
          x: TURRET_X,
          y: TURRET_Y, // 860 > DEFENSE_LINE_Y (824)
          angle: -Math.PI * 0.65,
          rangePx: 255,
          halfAngleRad: (12 * Math.PI) / 180,
          ventedHeat: 25,
          hitCount: 3,
        },
        {
          type: 'fuel_air_blast',
          tick: 22,
          x: ROAD_RIGHT - 6,
          y: TOP_ENGAGE_Y + 6,
          radiusPx: 145,
          damage: 135,
        },
        {
          type: 'bulwark_slam',
          tick: 23,
          x: TURRET_X,
          y: DEFENSE_LINE_Y,
          radiusPx: 240, // extends past both ROAD_LEFT and ROAD_RIGHT
          damage: 110,
          hitCount: 5,
        },
      ];

      s.consumeSimEvents(batch2aEvents);
      expect(s.quenchConeFxPool.filter((e) => e.active)).toHaveLength(1);
      expect(s.fuelAirFxPool.filter((e) => e.active)).toHaveLength(1);
      expect(s.bulwarkSlamFxPool.filter((e) => e.active)).toHaveLength(1);
      expect(s.quenchConeFxPool.find((e) => e.active)!.remainingMs).toBe(340);
      expect(s.fuelAirFxPool.find((e) => e.active)!.remainingMs).toBe(380);
      expect(s.bulwarkSlamFxPool.find((e) => e.active)!.remainingMs).toBe(420);

      // Verify WebGL-safe rendering, strict highway clipping & Flash-OFF monotonicity
      const lums: number[] = [];
      for (const lvl of FLASH_LEVELS) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.fxGfx.resetStats();
        s.renderWorld(1);

        expect(s.fxGfx.nanCount).toBe(0);
        expect(s.fxGfx.arcCalls).toBe(0);
        expect(s.fxGfx.fillRoundedRectCalls).toBe(0);
        expect(s.fxGfx.strokeRoundedRectCalls).toBe(0);
        expect(s.fxGfx.fillPathCalls).toBe(0);
        // [R34-D1]: Batch 2A combat FX renderers emit zero strokePath calls (pure fillTriangle quads)
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.triangles.length).toBeGreaterThan(50);
        assertFxStrictlyInsideHighway(s.fxGfx, `batch2a flash=${lvl.flashIntensity}`);
        lums.push(sumFxLuminance(s.fxGfx));
      }
      expect(lums[1]!).toBeGreaterThanOrEqual(lums[0]!);
      expect(lums[2]!).toBeGreaterThan(lums[0]!);

      // Ring-buffer overflow: flooding beyond caps never grows pool arrays
      const flood: SimEvent[] = [];
      for (let i = 0; i < 12; i += 1) {
        flood.push(
          {
            type: 'quench_cone',
            tick: 30 + i,
            x: TURRET_X,
            y: TURRET_Y,
            angle: -Math.PI * 0.5,
            rangePx: 255,
            halfAngleRad: 0.21,
            ventedHeat: 20,
            hitCount: 1,
          },
          {
            type: 'fuel_air_blast',
            tick: 30 + i,
            x: 160 + i * 16,
            y: 360,
            radiusPx: 90,
            damage: 100,
          },
          {
            type: 'bulwark_slam',
            tick: 30 + i,
            x: TURRET_X,
            y: DEFENSE_LINE_Y,
            radiusPx: 240,
            damage: 90,
            hitCount: 2,
          },
        );
      }
      s.consumeSimEvents(flood);
      expect(s.quenchConeFxPool.length).toBe(4);
      expect(s.quenchConeFxPool.filter((e) => e.active)).toHaveLength(4);
      expect(s.fuelAirFxPool.length).toBe(6);
      expect(s.fuelAirFxPool.filter((e) => e.active)).toHaveLength(6);
      expect(s.bulwarkSlamFxPool.length).toBe(3);
      expect(s.bulwarkSlamFxPool.filter((e) => e.active)).toHaveLength(3);

      // Hitstop pauses remainingMs countdown across all 3 pools
      s.hitstopController.trigger('boss_kill');
      const qRemBefore = s.quenchConeFxPool[0]!.remainingMs;
      const fRemBefore = s.fuelAirFxPool[0]!.remainingMs;
      const bRemBefore = s.bulwarkSlamFxPool[0]!.remainingMs;
      scene.update(16, 16);
      expect(s.quenchConeFxPool[0]!.remainingMs).toBe(qRemBefore);
      expect(s.fuelAirFxPool[0]!.remainingMs).toBe(fRemBefore);
      expect(s.bulwarkSlamFxPool[0]!.remainingMs).toBe(bRemBefore);
      s.hitstopController.reset();

      // Advancing past 420ms (30 * 16ms = 480ms) expires all 3 pools cleanly
      for (let step = 0; step < 30; step += 1) {
        scene.update(100 + step * 16, 16);
      }
      expect(s.quenchConeFxPool.some((e) => e.active)).toBe(false);
      expect(s.fuelAirFxPool.some((e) => e.active)).toBe(false);
      expect(s.bulwarkSlamFxPool.some((e) => e.active)).toBe(false);

      // startNewRun resets all 3 pools
      s.consumeSimEvents(batch2aEvents);
      expect(s.quenchConeFxPool.some((e) => e.active)).toBe(true);
      expect(s.fuelAirFxPool.some((e) => e.active)).toBe(true);
      expect(s.bulwarkSlamFxPool.some((e) => e.active)).toBe(true);
      s.startNewRun(999);
      expect(s.quenchConeFxPool.some((e) => e.active)).toBe(false);
      expect(s.fuelAirFxPool.some((e) => e.active)).toBe(false);
      expect(s.bulwarkSlamFxPool.some((e) => e.active)).toBe(false);

      // enterUpgradePhase clears all 3 pools
      s.consumeSimEvents(batch2aEvents);
      s.enterUpgradePhase();
      expect(s.quenchConeFxPool.some((e) => e.active)).toBe(false);
      expect(s.fuelAirFxPool.some((e) => e.active)).toBe(false);
      expect(s.bulwarkSlamFxPool.some((e) => e.active)).toBe(false);

      // freezeEndPhaseVisuals clears all 3 pools for both victory & defeat
      for (const endPhase of ['victory', 'defeat'] as const) {
        s.consumeSimEvents(batch2aEvents);
        expect(s.bulwarkSlamFxPool.some((e) => e.active)).toBe(true);
        s.freezeEndPhaseVisuals(endPhase);
        expect(s.quenchConeFxPool.some((e) => e.active)).toBe(false);
        expect(s.fuelAirFxPool.some((e) => e.active)).toBe(false);
        expect(s.bulwarkSlamFxPool.some((e) => e.active)).toBe(false);
      }

      // SHUTDOWN empties all 3 pools
      scene.events.emit('shutdown');
      expect(s.quenchConeFxPool.length).toBe(0);
      expect(s.fuelAirFxPool.length).toBe(0);
      expect(s.bulwarkSlamFxPool.length).toBe(0);
    });

    it('renders live #43 painShackles tethers for engageable pairs, skips missing/dead/offscreen/entering/expired endpoints, clips strictly inside highway, and holds Flash-OFF steady-state', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.burnZones = [];
      s.sim.phase = 'combat';

      const asherA = makeTestAsher({ id: 4301, x: 180, y: 340 });
      const asherB = makeTestAsher({ id: 4302, x: 310, y: 410 });
      s.sim.ashers = [asherA, asherB];
      s.sim.painShackles = [];

      // Baseline with no shackles: capture baseline fxGfx counts (e.g. reticle triangles)
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;
      s.visualTimeMs = 0;
      s.fxGfx.resetStats();
      s.renderWorld(1);
      const baseFxLines = s.fxGfx.lines.length;
      const baseFxTris = s.fxGfx.triangles.length;
      expect(baseFxLines).toBe(0);

      // Active shackle between alive engageable pair renders tether strands, zigzag chevrons & anchor diamonds
      s.sim.painShackles = [
        { id: 1, aId: 4301, bId: 4302, remainingTicks: 240, maxTicks: 300 },
      ];
      s.fxGfx.resetStats();
      s.renderWorld(1);

      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.arcCalls).toBe(0);
      expect(s.fxGfx.fillRoundedRectCalls).toBe(0);
      expect(s.fxGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      // [R34-D1]: drawPainShackleTether uses pure fillTriangle quads (zero strokePath)
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(baseFxTris + 14);
      assertFxStrictlyInsideHighway(s.fxGfx, 'painShackle interior');

      // Flash-OFF steady-state: varying visualTimeMs produces zero luminance or color drift
      const flashOffTriLum0 = s.fxGfx.triangles.reduce(
        (acc, tri) => acc + computeRelativeLuminance(tri.color) * tri.alpha,
        0,
      );
      const flashOffTriCount0 = s.fxGfx.triangles.length;
      const flashOffTotalLum0 = sumFxLuminance(s.fxGfx);
      for (const tMs of [125, 340, 710]) {
        s.visualTimeMs = tMs;
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.triangles.length).toBe(flashOffTriCount0);
        const triLum = s.fxGfx.triangles.reduce(
          (acc, tri) => acc + computeRelativeLuminance(tri.color) * tri.alpha,
          0,
        );
        expect(triLum).toBeCloseTo(flashOffTriLum0, 8);
        expect(sumFxLuminance(s.fxGfx)).toBeCloseTo(flashOffTotalLum0, 8);
      }

      // Flash-ON luminance is strictly monotonic >= Flash-OFF
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      s.fxGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      const flashOnTriLum = s.fxGfx.triangles.reduce(
        (acc, tri) => acc + computeRelativeLuminance(tri.color) * tri.alpha,
        0,
      );
      expect(flashOnTriLum).toBeGreaterThan(flashOffTriLum0);

      // Extreme boundary endpoints straddling highway edges remain strictly clipped inside WORLD_HIGHWAY_CLIP_BOUNDS
      s.sim.ashers = [
        makeTestAsher({ id: 4311, x: ROAD_LEFT - 12, y: TOP_ENGAGE_Y + 4 }),
        makeTestAsher({ id: 4312, x: ROAD_RIGHT + 12, y: DEFENSE_LINE_Y + 8 }),
      ];
      s.sim.painShackles = [
        { id: 2, aId: 4311, bId: 4312, remainingTicks: 180, maxTicks: 300 },
      ];
      s.fxGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(baseFxTris + 8);
      assertFxStrictlyInsideHighway(s.fxGfx, 'painShackle boundary straddle');

      // Negative endpoint guards: missing, dead, above TOP_ENGAGE_Y, entering boss, and expired link must all be skipped
      const deadAsher = makeTestAsher({ id: 4321, x: 200, y: 360, hp: 0 });
      const offscreenAsher = makeTestAsher({ id: 4322, x: 240, y: 30 }); // y + radius (47) <= TOP_ENGAGE_Y (74)
      const enteringBoss = makeTestAsher({
        id: 4323,
        kind: 'tidebringer-ironspine',
        archetype: 'warden',
        isBoss: true,
        formIndex: 1,
        entranceComplete: false,
        x: 270,
        y: 100,
        radius: 32,
        hp: 900,
        maxHp: 900,
      });
      const liveAsher = makeTestAsher({ id: 4324, x: 300, y: 380 });
      const liveAsher2 = makeTestAsher({ id: 4325, x: 360, y: 380 });
      s.sim.ashers = [deadAsher, offscreenAsher, enteringBoss, liveAsher, liveAsher2];
      s.sim.painShackles = [
        { id: 10, aId: 4324, bId: 999999, remainingTicks: 180, maxTicks: 300 }, // missing partner
        { id: 11, aId: 4324, bId: 4321, remainingTicks: 180, maxTicks: 300 }, // dead partner
        { id: 12, aId: 4324, bId: 4322, remainingTicks: 180, maxTicks: 300 }, // above TOP_ENGAGE_Y
        { id: 13, aId: 4324, bId: 4323, remainingTicks: 180, maxTicks: 300 }, // entering boss
        { id: 14, aId: 4324, bId: 4325, remainingTicks: 0, maxTicks: 300 }, // expired link
      ];
      s.fxGfx.resetStats();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.lines.length).toBe(baseFxLines);
      expect(s.fxGfx.triangles.length).toBe(baseFxTris);
    });

    it('computeEffectiveNetHeatPerSec() accurately models #23 (T0 0.55x fire rate), #37 (+8% without double-counting), and #43 (+12% only while painShackles active) in exact sim parity', () => {
      const scene = mountScene('?cards=all');
      const s = asInternals(scene);
      s.sim.phase = 'combat';
      s.sim.tide = 3; // satisfies #37 minTide: 3
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 0;

      const t0Spec = getThrottleTierSpec(0);
      const t2Spec = getThrottleTierSpec(2);
      const baseCool = s.sim.turret.spec.coolRate * (1 + s.sim.cardMods.tuningCoolRateBonus);
      const origHeatPerShot = s.sim.turret.spec.heatPerShot;
      const origFireRate = s.sim.turret.spec.fireRate;

      // Baseline Tier 0 (0.65x fireRateMult, 0.45x heatPerShotMult) & Tier 2 (1.28x, 1.20x)
      s.sim.turret.throttleTier = 0;
      const baseT0Gen = s.computeEffectiveNetHeatPerSec() + baseCool;
      expect(baseT0Gen).toBeCloseTo(
        origFireRate * t0Spec.fireRateMult * origHeatPerShot * t0Spec.heatPerShotMult,
        5,
      );

      s.sim.turret.throttleTier = 2;
      const baseT2Gen = s.computeEffectiveNetHeatPerSec() + baseCool;
      expect(baseT2Gen).toBeCloseTo(
        origFireRate * t2Spec.fireRateMult * origHeatPerShot * t2Spec.heatPerShotMult,
        5,
      );

      // 1. #23 Quench Discharge: Tier 0 fire rate drops to 0.55x; Tier 2 unchanged normally,
      //    AND held at 0.55x while quenchRecoveryTicks > 0 (0.70s / 42-tick cryo-purge recovery parity)!
      expect(applyUpgradeCard(s.sim, 'chassis-quench-discharge')).toBe(true);
      s.sim.turret.throttleTier = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(
        origFireRate * 0.55 * origHeatPerShot * t0Spec.heatPerShotMult - baseCool,
        5,
      );
      s.sim.turret.throttleTier = 2;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseT2Gen - baseCool, 5);
      s.sim.expansionMods!.quenchRecoveryTicks = 42;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(
        origFireRate * 0.55 * origHeatPerShot * t2Spec.heatPerShotMult - baseCool,
        5,
      );
      s.sim.expansionMods!.quenchRecoveryTicks = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseT2Gen - baseCool, 5);

      // 2. #37 Scorch Fuel-Air (unlocked on ashrain via #36 burn source): permanently applies +8% to turret.spec.heatPerShot (must NOT double-count!)
      expect(applyUpgradeCard(s.sim, 'ballistics-ember-detonator')).toBe(true);
      expect(applyUpgradeCard(s.sim, 'ballistics-scorch-fuel-air')).toBe(true);
      expect(s.sim.turret.spec.heatPerShot).toBeCloseTo(origHeatPerShot * 1.08, 4);
      s.sim.turret.throttleTier = 2;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseT2Gen * 1.08 - baseCool, 4);

      // 3. #43 Pain Shackle: +12% heatPerShot ONLY while painShackles.length > 0
      expect(applyUpgradeCard(s.sim, 'ballistics-pain-shackle')).toBe(true);
      s.sim.painShackles = [];
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseT2Gen * 1.08 - baseCool, 4);

      const liveA = makeTestAsher({ id: 5101, x: 220, y: 360 });
      const liveB = makeTestAsher({ id: 5102, x: 300, y: 360 });
      s.sim.ashers = [liveA, liveB];
      s.sim.painShackles = [
        { id: 1, aId: liveA.id, bId: liveB.id, remainingTicks: 240, maxTicks: 300 },
      ];
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseT2Gen * 1.08 * 1.12 - baseCool, 4);

      // Combined stacking at Tier 0 (#23 0.55x fire rate * #37 1.08x * #43 1.12x)
      s.sim.turret.throttleTier = 0;
      const stackedT0ExpectedGen =
        origFireRate * 0.55 * (origHeatPerShot * 1.08) * t0Spec.heatPerShotMult * 1.12;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(stackedT0ExpectedGen - baseCool, 4);

      // Exact live sim parity check: step 1 real shot with #23 + #37 + active #43 at Tier 0 and compare per-shot heat & cooldown
      s.sim.turret.heat = 0;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.spec = { ...s.sim.turret.spec, coolRate: 0 };
      const hudGenNoCool = s.computeEffectiveNetHeatPerSec();
      stepSim(s.sim, { aimX: TURRET_X, aimY: 360, holdFire: true });
      const simActualHeatPerShot = s.sim.turret.heat;
      const simActualEffectiveFireRate = 1 / s.sim.turret.fireCooldown;
      expect(hudGenNoCool).toBeCloseTo(simActualEffectiveFireRate * simActualHeatPerShot, 4);

      // Clearing painShackles immediately removes the +12% heat surcharge
      s.sim.painShackles = [];
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(
        origFireRate * 0.55 * (origHeatPerShot * 1.08) * t0Spec.heatPerShotMult,
        4,
      );
    });
  });

  describe('[R39-D3] Scene lifecycle & pre-create MetaProgressionStore readOnly isolation', () => {
    const makeV1Raw = (ash: number): string => {
      const payload = {
        ...migrateAndSanitizeMetaSave({ ash, totalAshEarned: ash }),
        schemaVersion: 1,
      };
      const checksum = computeMetaChecksum(payload);
      return JSON.stringify({ v: 1, checksum, payload });
    };

    const readOnlyQueries = [
      '?cards=all',
      '?cards=expansion',
      '?stress=200',
      '?tide=20',
      '?turret=ashlance',
    ] as const;

    it('Case 1: SHUTDOWN -> create() transitioning OUT of read-only query to normal URL creates writable MetaStore and persists normal-run mutations', () => {
      for (const query of readOnlyQueries) {
        const storageMap = new Map<string, string>();
        const win = createMockWindow(query, storageMap);
        const setItemSpy = vi.spyOn(win.localStorage, 'setItem');
        const removeItemSpy = vi.spyOn(win.localStorage, 'removeItem');
        (globalThis as unknown as { window: MockWindowEnv }).window = win;

        const scene = new AshtideScene();
        scene.create();
        activeScenes.push(scene);

        const readOnlyStore = scene.getMetaStore();
        expect(readOnlyStore.isReadOnly(), `${query}: initial store must be readOnly`).toBe(true);
        expect(setItemSpy, `${query}: 0 setItem writes in read-only mode`).not.toHaveBeenCalled();
        expect(removeItemSpy, `${query}: 0 removeItem writes in read-only mode`).not.toHaveBeenCalled();

        // Transition SHUTDOWN -> normal URL -> create() on the SAME scene instance
        scene.events.emit('shutdown');
        win.location.search = '';
        scene.create();

        const normalStore = scene.getMetaStore();
        expect(normalStore, `${query} -> normal: must replace stale readOnly store instance`).not.toBe(
          readOnlyStore,
        );
        expect(normalStore.isReadOnly(), `${query} -> normal: store must be writable`).toBe(false);

        // Normal-run settleRun & purchaseBonus MUST persist to localStorage
        const settlement = normalStore.settleRun({
          outcome: 'victory',
          finalTide: 12,
          kills: 240,
        });
        expect(settlement.totalAshEarned).toBeGreaterThanOrEqual(20);
        const purchase = normalStore.purchaseBonus('hull_reinforce');
        expect(purchase.ok, `${query} -> normal: purchaseBonus succeeds`).toBe(true);
        expect(setItemSpy.mock.calls.length, `${query} -> normal: writes persisted to localStorage`).toBeGreaterThan(
          0,
        );
        expect(storageMap.has(META_SAVE_KEY), `${query} -> normal: primary save key written`).toBe(
          true,
        );

        // Verify persisted data actually round-trips cleanly from storage
        const rawSaved = storageMap.get(META_SAVE_KEY)!;
        const parsed = JSON.parse(rawSaved) as { payload: { ash: number; bonusLevels: { hull_reinforce: number }; stats: { runsCompleted: number } } };
        expect(parsed.payload.bonusLevels.hull_reinforce).toBe(1);
        expect(parsed.payload.stats.runsCompleted).toBe(1);
        expect(parsed.payload.ash).toBe(normalStore.getState().ash);
      }
    });

    it('Case 2: SHUTDOWN -> create() transitioning FROM normal URL INTO read-only query creates readOnly MetaStore with 0 localStorage writes', () => {
      for (const query of readOnlyQueries) {
        const storageMap = new Map<string, string>();
        const win = createMockWindow('', storageMap);
        const setItemSpy = vi.spyOn(win.localStorage, 'setItem');
        const removeItemSpy = vi.spyOn(win.localStorage, 'removeItem');
        (globalThis as unknown as { window: MockWindowEnv }).window = win;

        const scene = new AshtideScene();
        scene.create();
        activeScenes.push(scene);

        const normalStore = scene.getMetaStore();
        expect(normalStore.isReadOnly(), `normal -> ${query}: initial store must be writable`).toBe(
          false,
        );
        normalStore.settleRun({
          outcome: 'defeat',
          finalTide: 4,
          kills: 60,
        });
        expect(setItemSpy).toHaveBeenCalled();

        // Transition SHUTDOWN -> read-only URL (with legacy v1 save on disk to also catch migration writes!)
        scene.events.emit('shutdown');
        storageMap.clear();
        storageMap.set(META_SAVE_KEY, makeV1Raw(160));
        const snapshotBefore = new Map(storageMap);
        setItemSpy.mockClear();
        removeItemSpy.mockClear();

        win.location.search = query;
        scene.create();

        const readOnlyStore = scene.getMetaStore();
        expect(readOnlyStore, `normal -> ${query}: must replace stale writable store instance`).not.toBe(
          normalStore,
        );
        expect(readOnlyStore.isReadOnly(), `normal -> ${query}: store must be readOnly`).toBe(true);
        expect(readOnlyStore.getState().ash, `normal -> ${query}: loads v1 ash read-only`).toBe(160);
        expect(setItemSpy, `normal -> ${query}: 0 localStorage.setItem writes`).not.toHaveBeenCalled();
        expect(removeItemSpy, `normal -> ${query}: 0 localStorage.removeItem writes`).not.toHaveBeenCalled();
        expect(Array.from(storageMap.entries())).toEqual(Array.from(snapshotBefore.entries()));
      }
    });

    it('Case 3: calling getMetaStore() BEFORE create() under read-only queries with v1 legacy save constructs readOnly store with 0 writes before & during create()', () => {
      for (const query of readOnlyQueries) {
        const storageMap = new Map<string, string>([[META_SAVE_KEY, makeV1Raw(160)]]);
        const snapshotBefore = new Map(storageMap);
        const win = createMockWindow(query, storageMap);
        const setItemSpy = vi.spyOn(win.localStorage, 'setItem');
        const removeItemSpy = vi.spyOn(win.localStorage, 'removeItem');
        (globalThis as unknown as { window: MockWindowEnv }).window = win;

        const scene = new AshtideScene();
        const preStore = scene.getMetaStore();

        expect(preStore.isReadOnly(), `${query}: pre-create getMetaStore() must be readOnly`).toBe(
          true,
        );
        expect(preStore.getState().ash, `${query}: pre-create store loads v1 ash`).toBe(160);
        expect(setItemSpy, `${query}: 0 setItem writes before create()`).not.toHaveBeenCalled();
        expect(removeItemSpy, `${query}: 0 removeItem writes before create()`).not.toHaveBeenCalled();
        expect(Array.from(storageMap.entries())).toEqual(Array.from(snapshotBefore.entries()));

        scene.create();
        activeScenes.push(scene);

        expect(scene.getMetaStore(), `${query}: create() reuses matching pre-create store`).toBe(
          preStore,
        );
        expect(scene.getMetaStore().isReadOnly()).toBe(true);
        expect(setItemSpy, `${query}: 0 setItem writes during create()`).not.toHaveBeenCalled();
        expect(removeItemSpy, `${query}: 0 removeItem writes during create()`).not.toHaveBeenCalled();
        expect(Array.from(storageMap.entries())).toEqual(Array.from(snapshotBefore.entries()));
      }
    });

    it('Case 4: post-shutdown & pre-create URL flips before create() re-read query config, reset runSeed, and replace mismatched MetaStore cleanly', () => {
      // 4A. Post-shutdown getMetaStore() after switching ?seed=42&cards=all -> normal URL constructs writable store & resets sim.seed to 20261129
      const storageMapA = new Map<string, string>();
      const winA = createMockWindow('?seed=42&cards=all', storageMapA);
      (globalThis as unknown as { window: MockWindowEnv }).window = winA;
      const sceneA = new AshtideScene();
      sceneA.create();
      activeScenes.push(sceneA);
      expect(sceneA.getMetaStore().isReadOnly()).toBe(true);
      expect((sceneA as unknown as { sim: { seed: number } }).sim.seed).toBe(42);

      sceneA.events.emit('shutdown');
      winA.location.search = '';
      const postShutdownStoreA = sceneA.getMetaStore();
      expect(postShutdownStoreA.isReadOnly()).toBe(false);
      sceneA.create();
      expect(sceneA.getMetaStore()).toBe(postShutdownStoreA);
      expect(sceneA.getMetaStore().isReadOnly()).toBe(false);
      expect((sceneA as unknown as { sim: { seed: number } }).sim.seed).toBe(20261129);

      // 4B. Pre-create getMetaStore() under ?seed=42&cards=all followed by URL flip -> '' before create() replaces stale readOnly store & resets sim.seed to 20261129
      const storageMapB = new Map<string, string>();
      const winB = createMockWindow('?seed=42&cards=all', storageMapB);
      (globalThis as unknown as { window: MockWindowEnv }).window = winB;
      const sceneB = new AshtideScene();
      const preStoreB = sceneB.getMetaStore();
      expect(preStoreB.isReadOnly()).toBe(true);
      winB.location.search = '';
      sceneB.create();
      activeScenes.push(sceneB);
      expect(sceneB.getMetaStore()).not.toBe(preStoreB);
      expect(sceneB.getMetaStore().isReadOnly()).toBe(false);
      expect((sceneB as unknown as { sim: { seed: number } }).sim.seed).toBe(20261129);

      // 4C. Reverse pre-create flip: '' -> ?cards=all with v1 legacy save present before create() replaces stale writable store with readOnly store & 0 writes during create()
      const storageMapC = new Map<string, string>();
      const winC = createMockWindow('', storageMapC);
      (globalThis as unknown as { window: MockWindowEnv }).window = winC;
      const sceneC = new AshtideScene();
      const preStoreC = sceneC.getMetaStore();
      expect(preStoreC.isReadOnly()).toBe(false);

      storageMapC.set(META_SAVE_KEY, makeV1Raw(160));
      const snapshotBeforeC = new Map(storageMapC);
      const setItemSpyC = vi.spyOn(winC.localStorage, 'setItem');
      const removeItemSpyC = vi.spyOn(winC.localStorage, 'removeItem');
      winC.location.search = '?cards=all';
      sceneC.create();
      activeScenes.push(sceneC);

      expect(sceneC.getMetaStore()).not.toBe(preStoreC);
      expect(sceneC.getMetaStore().isReadOnly()).toBe(true);
      expect(sceneC.getMetaStore().getState().ash).toBe(160);
      expect(setItemSpyC).not.toHaveBeenCalled();
      expect(removeItemSpyC).not.toHaveBeenCalled();
      expect(Array.from(storageMapC.entries())).toEqual(Array.from(snapshotBeforeC.entries()));
    });
  });
});
