import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID } from '../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { BATCH3A_CARD_BY_ID, BATCH3B_CARD_BY_ID, EXPANSION_CARD_BY_ID, EXPANSION_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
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
  drawPainShackleTether,
  getArchetypeVisualStyle,
  getRarityVisualStyle,
} from '../src/render/cardFaceVisuals.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_MAX_TIDES,
  DEFENSE_LINE_Y,
  EXPANSION_IMPLEMENTED_CARDS,
  ONBOARDING_T1_TEACHING_BUCKETS,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  applyExpansionCardEffect,
  applyUpgradeCard,
  countEligibleUpgrades,
  createSimState,
  getActiveSynergyPartners,
  getCardVisualMeta,
  getOrCreateExpansionMods,
  getThrottleTierSpec,
  hashSimState,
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

import {
  AshtideScene,
  computeBossLungeSnareMult,
  computeBossLungeTerminusY,
  lerpColorMonotonic,
  parseSceneQueryConfig,
} from '../src/game/AshtideScene.ts';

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
  bossLawBadgeLabel: RecTextInstance;
  updateVisualEffects: (dtMs: number, rawDtMs: number, simTicksRan: number) => void;
  drawBossHudAndWarning: (g: RecGfxInstance) => void;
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
    reducedMotion?: boolean;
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
  particles: Array<{ active: boolean }>;
  impactRings: Array<{ active: boolean }>;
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
  furnaceBlastFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; stacks: number }>;
  resonanceCraterFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean }>;
  capacitorStrikeFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean }>;
  slagMineBlastFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; empowered: boolean }>;
  furnaceBlastBrightCooldownMs: number;
  resonanceCraterBrightCooldownMs: number;
  capacitorStrikeBrightCooldownMs: number;
  slagMineBlastBrightCooldownMs: number;
  terminalExecutionFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; refunded: boolean; x: number; y: number }>;
  cinderletDetonateFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; x: number; y: number }>;
  trenchSpikeFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; x: number; y: number; radiusPx: number }>;
  terminalExecutionBrightCooldownMs: number;
  cinderletDetonateBrightCooldownMs: number;
  trenchSpikeBrightCooldownMs: number;
  terminalExecutionOptScratch: { alphaScale: number; flashEnabled: boolean; flashIntensity: number };
  cinderletMineOptScratch: { alphaScale: number; flashEnabled: boolean; flashIntensity: number };
  trenchSpikeOptScratch: { alphaScale: number; flashEnabled: boolean; flashIntensity: number };
  asherMarkerScratch: { ruptureActive: boolean; emberCharges: number; arcAnchorActive: boolean; shieldOuterBottomOffsetPx?: number };
  cryoInversionHaloRatio: number;
  weldDroneLeftPulseMs: number;
  weldDroneRightPulseMs: number;
  slagContagionFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; x: number; y: number; targetCount: number; t0x: number; t0y: number }>;
  shredResonanceFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; fromX: number; fromY: number; toX: number; toY: number; shredRatio: number }>;
  emergencyBulkheadFxPool: Array<{ active: boolean; remainingMs: number; bright: boolean; invulnTicks: number }>;
  slagContagionBrightCooldownMs: number;
  shredResonanceBrightCooldownMs: number;
  emergencyBulkheadBrightCooldownMs: number;
  slagContagionOptScratch: { alphaScale: number; flashEnabled: boolean; flashIntensity: number };
  shredResonanceOptScratch: { alphaScale: number; flashEnabled: boolean; flashIntensity: number };
  emergencyBulkheadOptScratch: { alphaScale: number; remainingRatio: number; flashEnabled: boolean; flashIntensity: number };
  chokeBoreOptScratch: { aimAngle: number; halfAngleRad: number; rangePx: number; flashEnabled: boolean; timeSec: number };
  cryoInversionOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number };
  weldDroneOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; weldPulse: number };
  slagBleedBandRatio: number;
  slagBleedBandStepped: boolean;
  prefersReducedMotion: boolean;
  preStepProjectiles: Array<{ id: number; simPierceLeftTracked?: number; hitsRemaining: number }>;
  preStepProjectileCount: number;
  hitProjMatchScratch: {
    inRedline: boolean | null;
    inLaw3Hot: boolean | null;
    canBePierceBlocked: boolean;
    matchedProj: Projectile | null;
    matchedPreSnap: unknown;
    matchedDeployableRay: boolean;
    matchedTurretRayIdx: number;
  };
  resolveHitProjectileRedline: (
    targetId: number,
    hitX: number,
    hitY: number,
    piercedCount?: number,
    isShieldBlockTarget?: boolean,
    hitAngle?: number,
  ) => boolean | null;
  sampleReticleThermalMetrics: () => { readonly redlineMin: number; readonly redlineMax: number; readonly valid: boolean };
  sampleReticleChamberMetrics: () => {
    readonly effectiveFireRate: number;
    readonly shotIntervalSec: number;
    readonly fireCooldown: number;
    readonly chamberProgress: number;
    readonly heavyCadence: boolean;
    readonly chambering: boolean;
    readonly valid: boolean;
  };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  resetExpansionFxPools: () => void;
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

    it('injects all 40 cards on ?cards=all and pure 20 expansion cards on ?cards=expansion while leaving empty & bare ?tide=10 pools untouched', () => {
      // 1. ?cards=all -> all 40 implemented cards (filtered only by active turret exclusions),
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
        (sim.turret.spec.burnDurationSec ?? 0) > 0 ||
        sim.expansionMods?.hasEmberDetonator === true ||
        sim.expansionMods?.hasSlagMineStake === true;
      const cardRequiresStatus = (c: (typeof ALL_IMPLEMENTED_UPGRADE_CARDS)[number]): boolean =>
        'requiresStatusSource' in c.draftPolicy && c.draftPolicy.requiresStatusSource === true;
      const simHasStatusSource = (sim: SimState): boolean =>
        simHasBurnSource(sim) ||
        sim.cardMods.snareDurationSec > 0 ||
        sim.expansionMods?.hasQuenchDischarge === true ||
        sim.expansionMods?.hasSlagBleedCooler === true ||
        sim.expansionMods?.hasSkewerRupture === true ||
        sim.expansionMods?.hasArcConductor === true ||
        sim.expansionMods?.hasShredResonance === true;

      allInt.sim.tide = DEFAULT_MAX_TIDES - 1;
      const allRolled = rollUpgradeChoices(allInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length + 5);
      const expectedAllForAshrain = ALL_IMPLEMENTED_UPGRADE_CARDS.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('ashrain') &&
          (!cardRequiresBurn(c) || simHasBurnSource(allInt.sim)) &&
          (!cardRequiresStatus(c) || simHasStatusSource(allInt.sim)),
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
      const appliedExpSet = new Set(expInt.sim.appliedUpgrades);
      const appliedExclusiveGroups = new Set(
        expInt.sim.appliedUpgrades
          .map((id) => EXPANSION_CARD_BY_ID[id]?.draftPolicy.exclusiveGroup)
          .filter((g): g is string => g !== undefined),
      );
      const appliedConflictIds = new Set<string>();
      for (const id of expInt.sim.appliedUpgrades) {
        for (const cid of EXPANSION_CARD_BY_ID[id]?.draftPolicy.conflictsWithCardIds ?? []) {
          appliedConflictIds.add(cid);
        }
      }
      const expectedExpForAshlance = EXPANSION_IMPLEMENTED_CARDS.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('ashlance') &&
          (!cardRequiresBurn(c) || simHasBurnSource(expInt.sim) || expPoolIds.has(c.id)) &&
          (!cardRequiresStatus(c) || simHasStatusSource(expInt.sim) || expPoolIds.has(c.id)) &&
          (appliedExpSet.has(c.id) ||
            ((c.draftPolicy.exclusiveGroup === undefined ||
              !appliedExclusiveGroups.has(c.draftPolicy.exclusiveGroup)) &&
              !appliedConflictIds.has(c.id) &&
              !(c.draftPolicy.conflictsWithCardIds ?? []).some((cid) => appliedExpSet.has(cid)))),
      );
      expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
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
            (!cardRequiresBurn(c) || simHasBurnSource(normalInt.sim)) &&
            (!cardRequiresStatus(c) || simHasStatusSource(normalInt.sim)),
        ).length,
      );
      const normalRolled = rollUpgradeChoices(normalInt.sim, ALL_IMPLEMENTED_UPGRADE_CARDS.length);
      const normalRolledIds = new Set(normalRolled.map((c) => c.id));
      for (const expCard of EXPANSION_IMPLEMENTED_CARDS) {
        const excludedOnAshrain =
          (expCard.draftPolicy.excludedTurrets ?? []).includes('ashrain') ||
          (cardRequiresBurn(expCard) && !simHasBurnSource(normalInt.sim)) ||
          (cardRequiresStatus(expCard) && !simHasStatusSource(normalInt.sim));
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
      const appliedBareIds = new Set(bareDevInt.sim.appliedUpgrades);
      const appliedConflictBlockedIds = new Set<string>();
      for (const id of appliedBareIds) {
        const appliedDef = ALL_IMPLEMENTED_UPGRADE_CARDS.find((c) => c.id === id);
        if (
          appliedDef !== undefined &&
          'conflictsWithCardIds' in appliedDef.draftPolicy &&
          appliedDef.draftPolicy.conflictsWithCardIds !== undefined
        ) {
          for (const cid of appliedDef.draftPolicy.conflictsWithCardIds) {
            appliedConflictBlockedIds.add(cid);
          }
        }
      }
      const conflictsWithApplied = (c: (typeof ALL_IMPLEMENTED_UPGRADE_CARDS)[number]): boolean =>
        appliedConflictBlockedIds.has(c.id) ||
        ('conflictsWithCardIds' in c.draftPolicy &&
          (c.draftPolicy.conflictsWithCardIds ?? []).some((cid) => appliedBareIds.has(cid)));
      const expectedAllTidereel = ALL_IMPLEMENTED_UPGRADE_CARDS.filter(
        (c) =>
          !(c.draftPolicy.excludedTurrets ?? []).includes('tidereel') &&
          (!cardRequiresBurn(c) || simHasBurnSource(bareDevInt.sim) || bareDevUnion.has(c.id)) &&
          (!cardRequiresStatus(c) || simHasStatusSource(bareDevInt.sim) || bareDevUnion.has(c.id)) &&
          (bareDevUnion.has(c.id) ||
            ((!c.draftPolicy.exclusiveGroup || !appliedExclGroups.has(c.draftPolicy.exclusiveGroup)) &&
              !conflictsWithApplied(c))),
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
        'survival-ablative-plates',
      ]);
      const tierBCards = new Set([
        'chassis-quench-discharge',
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

        const detailCommitSpy = vi.spyOn(s.upgradeDetailBody, 'setText');
        const clearsBeforeResize = s.overlayGfx.clearCalls;
        s.syncCameraViewport();

        expect(s.textResolution).toBe(3);
        expect(s.touchUpgradeDetailIndex).toBe(0);
        expect(s.upgradeSummaryCacheDirty).toBe(false);
        expect(s.upgradeCardSlots[0]!.summaryLayoutText).toBe('');
        expect(s.upgradeCardSlots[0]!.summaryLayoutTextRes).toBe(-1);

        // Simulate taller Canvas glyph metrics at new resolution on slot 0 to prove summary font fit re-measures
        // (under #321 dev-perf single-commit applyTextStyleAndContent: detail commits via setText(forceUpdate=true),
        // summary font-tier step-down commits via setFontSize when text is unchanged)
        const summaryFsBefore = s.upgradeCardSlots[0]!.summaryText.fontSize;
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
        expect(detailCommitSpy.mock.calls.length).toBeGreaterThan(0);
        expect(summaryFontSpy.mock.calls.length).toBeGreaterThan(0);
        expect(s.upgradeCardSlots[0]!.summaryText.fontSize).toBeLessThan(summaryFsBefore);
        expect(s.upgradeCardSlots[0]!.summaryLayoutTextRes).toBe(3);
        expect(s.upgradeSummaryCacheDirty).toBe(true);
        detailCommitSpy.mockRestore();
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

    it('fits ALL 40 cards (base 20 + Batch 1 10 + Batch 2A 5 + Batch 2B 5, including 305-char #56) cleanly in 3-choice & 4-choice layouts at 1.32x CJK line height with >= 2px title/oneLiner gap, frozen layout constants, real-Canvas step-down, and Field Tuning', () => {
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

      // Verify ALL 40 cards (20 base + 20 expansion) in BOTH 3-choice (h=164) and 4-choice (h=144) layouts:
      // every card face renders <= 2 lines at crisp 14px (3-choice) / 13px (4-choice) with ZERO coordinates or internal formulas
      const forbiddenDevCopyRe =
        /\(\s*\d+\s*,\s*\d+\s*\)|x\s*[∈=]|y\s*[∈=]|单位|路宽|路距|距内|距近邻|距击退|距震爆|max\(|min\(|√|1\/0\.5\/0\.25|\bO\(/i;
      expect(ALL_IMPLEMENTED_UPGRADE_CARDS.length).toBe(50);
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
        (t) => t.color === 0x968f60 && nearPylonB(t.x0, t.y0),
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

      // Active engageable non-Boss asher with all 3 expansion markers (no Boss active):
      // Commit #46 routes non-Boss expansion markers to fxGfx when no Boss/law badge is active
      // (and drops them to depth-10 worldGfx whenever a Boss is active, tested below under active Boss HP bar)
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
      expect(s.fxGfx.triangles.length).toBeGreaterThan(baseFxTris + 10);
      expect(s.worldGfx.triangles.length).toBe(baseWorldTris);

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
      expect(s.fxGfx.triangles.length).toBeGreaterThan(baseFxTris + 10);
      expect(s.worldGfx.triangles.length).toBe(unmarkedBoundaryWorldTris.length);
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
        'mawbore',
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
      expect(nearWingRects.filter((r) => r.color === 0x748296).length).toBe(1);

      em.shoulderAmmoCharges = 0;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const nearWingEmpty = s.worldGfx.rects.filter(
        (r) => Math.abs(r.x - leftWing.x) < 20 && Math.abs(r.y - leftWing.y) < 20,
      );
      expect(nearWingEmpty.filter((r) => r.color === 0x36b89e).length).toBe(0);
      expect(nearWingEmpty.filter((r) => r.color === 0x748296).length).toBe(4);

      // 12-charge high-capacity continuous bar mode stays strictly inside chamfered pedestal octagon
      em.shoulderMaxAmmoCharges = 12;
      em.shoulderAmmoCharges = 7;
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const nearWingBar = s.worldGfx.rects.filter(
        (r) =>
          Math.abs(r.x - leftWing.x) < 20 &&
          Math.abs(r.y - leftWing.y) < 20 &&
          (r.color === 0x141820 || r.color === 0x748296 || r.color === 0x36b89e),
      );
      const barBgRects = nearWingBar.filter((r) => r.color === 0x141820);
      const barEmptyRects = nearWingBar.filter((r) => r.color === 0x748296);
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

      // [AUD-02 + R63-D6c] Sentinel 4 (stripped vent-only surge): MUST render muted cyan vent-only bar with ZERO gold offensive pips/cap
      // and MUST draw 0x141820 @ 0.94 dark backing behind the cap bar BEFORE the 0x3b8ea5 @ 0.72 cap fill (WCAG >= 3.05:1, zero strokePath)
      em.gearshiftSurgeActive = true;
      em.gearshiftSurgeOriginTier = 4;
      em.gearshiftSurgeExpireTicks = 180;
      em.gearshiftSurgeWindowTicks = 48;
      em.gearshiftSurgeShotsUsed = 1;
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      s.hudGfx.resetStats();
      s.renderHud();
      const ventOnlyRects = cueZoneRects();
      expect(ventOnlyRects.some((r) => r.color === 0xd9a438 || r.color === 0xfde047)).toBe(false);
      expect(ventOnlyRects.some((r) => r.color === 0x3b8ea5)).toBe(true);
      const capRects = s.hudGfx.rects.filter((r) => r.x >= 289 && r.x <= 333 && r.y >= 909 && r.y <= 916);
      const capBackIdx = capRects.findIndex(
        (r) => r.color === 0x141820 && Math.abs(r.alpha - 0.94) < 1e-6 && r.x <= 290 && r.x + r.w >= 332 && r.y <= 911.5 && r.y + r.h >= 914.5,
      );
      const capMutedIdx = capRects.findIndex(
        (r) => r.color === 0x3b8ea5 && Math.abs(r.alpha - 0.72) < 1e-6 && r.x === 290 && r.y === 911.5 && r.w === 42 && r.h === 3,
      );
      expect(capBackIdx, '[R63-D6c] #21 muted cap bar must have 0x141820 @ 0.94 dark backing').toBeGreaterThanOrEqual(0);
      expect(capMutedIdx, '[R63-D6c] #21 muted cap bar must render 0x3b8ea5 @ 0.72 at exact cap rect').toBeGreaterThan(capBackIdx);
      em.gearshiftSurgeOriginTier = -1;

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

      // Invulnerable phase-transitioning Boss link pauses +12% HUD heat projection in exact sim parity (hasActivePainShackle)
      liveA.isBoss = true;
      liveA.entranceComplete = true;
      liveA.phaseTransitionTicks = 27;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(
        origFireRate * 0.55 * (origHeatPerShot * 1.08) * t0Spec.heatPerShotMult,
        4,
      );
      liveA.phaseTransitionTicks = 0;
      expect(s.computeEffectiveNetHeatPerSec()).toBeCloseTo(stackedT0ExpectedGen, 4);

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

  describe('6. Batch 2B Battlefield FX, Ground Overlays, 340ms Flash Gating & Resets (#24/#30/#38/#44/#57)', () => {
    it('renders all 5 Batch 2B hooks with 0 strokePath/arc/roundedRect, strict highway clip, 340ms bright throttle, #30 heat parity & clean pool resets', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = [];
      s.sim.burnZones = []; s.sim.painShackles = []; s.sim.vacuumLanes = [];
      s.sim.phase = 'combat'; s.sim.tick = 120;

      expect([
        s.furnaceBlastFxPool.length,
        s.resonanceCraterFxPool.length,
        s.capacitorStrikeFxPool.length,
        s.slagMineBlastFxPool.length,
      ]).toEqual([6, 6, 8, 6]);

      // 1. Live ground overlays (#30 vacuumLanes, #38 resonance anchor 1..3 stacks, #57 slag_mine_stake) on worldGfx
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const baseWorldTris = s.worldGfx.triangles.length;
      const em = getOrCreateExpansionMods(s.sim);
      em.hasResonanceCrater = true;
      em.resonanceAnchorX = ROAD_LEFT + 14;
      em.resonanceAnchorY = TOP_ENGAGE_Y + 26;
      em.resonanceAnchorStacks = 2;
      em.resonanceAnchorExpireTick = s.sim.tick + 90;
      s.sim.vacuumLanes = [
        { id: 1, x0: ROAD_LEFT - 10, y0: 260, x1: ROAD_RIGHT + 10, y1: 440, halfWidthPx: 31.5, remainingTicks: 60, maxTicks: 84, createdAtTick: 100 },
      ];
      s.sim.deployables = [
        { id: 2, kind: 'slag_mine_stake', x: ROAD_RIGHT - 18, y: 520, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 100, side: 0 },
      ];
      s.worldGfx.resetStats();
      s.renderWorld(1);
      expect([s.worldGfx.nanCount, s.worldGfx.arcCalls, s.worldGfx.fillRoundedRectCalls, s.worldGfx.strokeRoundedRectCalls, s.worldGfx.fillPathCalls, s.worldGfx.strokePathCalls]).toEqual([0, 0, 0, 0, 0, 0]);
      expect(s.worldGfx.triangles.length).toBeGreaterThan(baseWorldTris + 40);

      // 2. Transient pools + 340ms (<= 2.94 Hz) bright-flash gate + strict highway clipping
      // [R59-D2]: pre-aged #30 vacuumLanes above now arms the shared 340ms expansion bright cooldown,
      // so reset expansion cooldowns before verifying Batch 2B's independent first-burst onset.
      s.resetExpansionFxPools();
      const batch2bEvents: SimEvent[] = [
        { type: 'furnace_blast', tick: 121, x: ROAD_LEFT + 8, y: 300, radiusPx: 90, stacks: 5, damage: 180, hitCount: 3 },
        { type: 'resonance_crater', tick: 121, x: ROAD_RIGHT - 8, y: TOP_ENGAGE_Y + 10, radiusPx: 79, damage: 110, hitCount: 2 },
        { type: 'capacitor_strike', tick: 121, x: 270, y: 420, radiusPx: 101, damage: 64, hopCount: 3, stunnedCount: 2 },
        { type: 'slag_mine_detonate', tick: 121, deployableId: 2, x: ROAD_RIGHT - 10, y: DEFENSE_LINE_Y - 12, radiusPx: 86, damage: 82, empowered: true, hitCount: 2 },
      ];
      s.consumeSimEvents(batch2bEvents);
      expect([s.furnaceBlastFxPool[0]!.bright, s.resonanceCraterFxPool[0]!.bright, s.capacitorStrikeFxPool[0]!.bright, s.slagMineBlastFxPool[0]!.bright]).toEqual([true, true, true, true]);
      expect(s.furnaceBlastBrightCooldownMs).toBe(340);
      // Immediate back-to-back burst (< 340ms) throttled to bright=false
      s.consumeSimEvents(batch2bEvents);
      expect([s.furnaceBlastFxPool[1]!.bright, s.resonanceCraterFxPool[1]!.bright, s.capacitorStrikeFxPool[1]!.bright, s.slagMineBlastFxPool[1]!.bright]).toEqual([false, false, false, false]);

      const lums: number[] = [];
      for (const lvl of [{ flashEnabled: false, flashIntensity: 0 }, { flashEnabled: true, flashIntensity: 1 }]) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expect([s.fxGfx.nanCount, s.fxGfx.arcCalls, s.fxGfx.fillRoundedRectCalls, s.fxGfx.strokeRoundedRectCalls, s.fxGfx.fillPathCalls, s.fxGfx.strokePathCalls]).toEqual([0, 0, 0, 0, 0, 0]);
        expect(s.fxGfx.triangles.length).toBeGreaterThan(80);
        for (const tri of s.fxGfx.triangles) {
          for (const px of [tri.x0, tri.x1, tri.x2]) { expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4); expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4); }
          for (const py of [tri.y0, tri.y1, tri.y2]) { expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4); expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4); }
        }
        lums.push(s.fxGfx.triangles.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(lums[1]!).toBeGreaterThan(lums[0]!);

      // 3. Decay/expiry after 400ms, bright re-arm after 340ms, and full pool cleanup on reset/upgrade/end/shutdown
      for (let step = 0; step < 25; step += 1) scene.update(100 + step * 16, 16);
      expect(s.furnaceBlastBrightCooldownMs).toBe(0);
      expect([s.furnaceBlastFxPool, s.resonanceCraterFxPool, s.capacitorStrikeFxPool, s.slagMineBlastFxPool].some((p) => p.some((e) => e.active))).toBe(false);

      s.consumeSimEvents(batch2bEvents);
      expect(s.furnaceBlastFxPool.some((e) => e.active && e.bright)).toBe(true);
      s.enterUpgradePhase();
      expect([s.furnaceBlastFxPool, s.resonanceCraterFxPool, s.capacitorStrikeFxPool, s.slagMineBlastFxPool].some((p) => p.some((e) => e.active))).toBe(false);
      s.consumeSimEvents(batch2bEvents);
      s.freezeEndPhaseVisuals('victory');
      expect(s.resonanceCraterFxPool.some((e) => e.active)).toBe(false);
      s.consumeSimEvents(batch2bEvents);
      s.startNewRun(2026);
      expect(s.furnaceBlastFxPool.some((e) => e.active)).toBe(false);
      expect(s.furnaceBlastBrightCooldownMs).toBe(340);
      s.resetExpansionFxPools();
      expect(s.furnaceBlastBrightCooldownMs).toBe(0);

      // 4. #30 Vacuum Slipstream +12% heatPerShot parity without double-counting (eligible ashlance; ridgebreaker excluded)
      const vacScene = mountScene('?cards=expansion&turret=ashlance');
      const vs = asInternals(vacScene);
      vs.sim.tide = 3;
      const baseCool = vs.sim.turret.spec.coolRate * (1 + vs.sim.cardMods.tuningCoolRateBonus);
      const preVacuumGen = vs.computeEffectiveNetHeatPerSec() + baseCool;
      expect(applyUpgradeCard(vs.sim, 'ballistics-vacuum-slipstream')).toBe(true);
      expect(vs.computeEffectiveNetHeatPerSec() + baseCool).toBeCloseTo(preVacuumGen * 1.12, 4);
      vacScene.events.emit('shutdown');

      scene.events.emit('shutdown');
      expect([s.furnaceBlastFxPool.length, s.resonanceCraterFxPool.length, s.capacitorStrikeFxPool.length, s.slagMineBlastFxPool.length]).toEqual([0, 0, 0, 0]);
    });

    it('[R40-D1] tracks eventSpan, secondary flags, zero false Redline/deflect sparks, mid-tick displacement & baseline hash invariance for #24/#38/#57', () => {
      type R40Access = {
        sim: SimState; pointerDownLeft: boolean; preStepProjectileCount: number;
        accessibility: { shakeEnabled: boolean; shakeIntensity: number; flashEnabled: boolean; flashIntensity: number };
        impactRings: Array<{ active: boolean; color: number; x: number; y: number }>;
        particles: Array<{ active: boolean; color: number }>;
        midTickDisplacedIds: Int32Array; midTickDisplacedCount: number;
        soundEngine: { playShieldBlockClang: () => void };
        damageAggregator: { enqueue: (hit: { isRedline?: boolean; targetId: string }) => void };
        syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
      };
      const makeSlug = (id: number, x: number, y: number, pierceLeft = 2): Projectile => ({
        id, weaponId: 'ridgebreaker', x, y, prevX: x, prevY: y, vx: 0, vy: -1800, radius: 6,
        damage: 30, baseDamage: 30, isCrit: false, inRedline: false, pierceLeft, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, delivery: 'pierce_slug',
      });
      const setupCombat = (redline: boolean) => {
        const scene = mountScene('?cards=expansion&turret=ridgebreaker');
        const acc = scene as unknown as R40Access;
        acc.accessibility = { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 1 };
        acc.sim.tide = 6; acc.sim.phase = 'combat'; acc.sim.tick = 100; acc.sim.tideState.pendingSpawns = [];
        acc.sim.projectiles = []; acc.sim.deployables = []; acc.pointerDownLeft = false;
        acc.sim.turret.overheated = false; acc.sim.turret.fireCooldown = 10;
        acc.sim.turret.heat = redline ? acc.sim.turret.spec.maxHeat * 0.84 : 0;
        acc.sim.turret.inRedlineZone = redline;
        return { scene, acc };
      };
      const hasDisplaced = (acc: R40Access, id: number): boolean => {
        for (let k = 0; k < acc.midTickDisplacedCount; k += 1) if (acc.midTickDisplacedIds[k] === id) return true;
        return false;
      };

      // 1. Proximity #57 slag_mine_detonate in Redline (preStepProjectileCount === 0): 0 false Redline sparks/ring
      {
        const { scene, acc } = setupCombat(true);
        expect(applyUpgradeCard(acc.sim, 'ballistics-slag-mine-stake')).toBe(true);
        acc.sim.ashers = [
          makeTestAsher({ id: 8001, x: 270, y: 396, vx: 0, vy: 0, hp: 200, maxHp: 200 }),
          makeTestAsher({ id: 8002, x: 292, y: 400, vx: 0, vy: 0, hp: 200, maxHp: 200 }),
        ];
        acc.sim.deployables = [{ id: 8050, kind: 'slag_mine_stake', x: 270, y: 400, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 50, side: 0 }];
        const enqueuedRedline: boolean[] = [];
        const origEnqueue = acc.damageAggregator.enqueue.bind(acc.damageAggregator);
        vi.spyOn(acc.damageAggregator, 'enqueue').mockImplementation((hit) => { enqueuedRedline.push(hit.isRedline === true); origEnqueue(hit); });
        scene.update(100, 17);
        const mineEv = acc.sim.lastEvents.find((e) => e.type === 'slag_mine_detonate');
        expect(mineEv?.type === 'slag_mine_detonate' && !mineEv.empowered && mineEv.hitCount === 2 && (mineEv.eventSpan ?? -1) >= 2).toBe(true);
        expect(acc.preStepProjectileCount).toBe(0);
        expect(enqueuedRedline).toEqual([false, false]);
        expect(acc.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);
        expect(acc.particles.some((p) => p.active && p.color === 0xff6b2b)).toBe(false);
      }

      // 2. Piercing shot triggering #24 / #38 / empowered #57 overlapping shielded slag-aegis:
      //    0 false pierce-block deflect sparks, accurate eventSpan >= hitCount, and mid-tick displacement for #38 & empowered #57
      for (const kind of ['furnace_blast', 'resonance_crater', 'slag_mine_detonate'] as const) {
        const { scene, acc } = setupCombat(false);
        const front = makeTestAsher({ id: 8101, x: 270, y: 450, vx: 0, vy: 0, hp: 300, maxHp: 300, kbResist: 0 });
        const rayAegis = makeTestAsher({ id: 8102, kind: 'slag-aegis', archetype: 'armored', x: 270, y: 390, vx: 0, vy: 0, radius: 20, hp: 200, maxHp: 200, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true, hardness: 0.95, kbResist: 0 });
        const bystander = makeTestAsher({ id: 8103, x: 325, y: 445, vx: 0, vy: 0, hp: 400, maxHp: 400, kbResist: 0 });
        acc.sim.ashers = kind === 'slag_mine_detonate' ? [rayAegis, bystander] : [front, rayAegis, bystander];
        const slug1 = makeSlug(8201, 270, 470, 1);
        const slug2 = makeSlug(8202, 270, 420, 2);
        if (kind === 'furnace_blast') {
          expect(applyUpgradeCard(acc.sim, 'chassis-furnace-overpressure')).toBe(true);
          slug1.furnaceBlastStacks = 5; slug1.furnaceBlastShotSeq = 7;
        } else if (kind === 'resonance_crater') {
          expect(applyUpgradeCard(acc.sim, 'ballistics-resonance-crater')).toBe(true);
          const em = getOrCreateExpansionMods(acc.sim);
          em.resonanceAnchorX = 270; em.resonanceAnchorY = 450; em.resonanceAnchorStacks = 2;
          em.resonanceAnchorExpireTick = acc.sim.tick + 60; em.resonanceCooldownTicks = 0; em.resonanceMatchedVolleyId = 0;
        } else {
          expect(applyUpgradeCard(acc.sim, 'ballistics-slag-mine-stake')).toBe(true);
          acc.sim.deployables = [{ id: 8150, kind: 'slag_mine_stake', x: 270, y: 450, radius: 14, permanent: false, remainingTicks: 600, maxTicks: 1080, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 50, side: 0 }];
        }
        acc.sim.projectiles = [slug1, slug2];
        acc.syncRedlineProjectiles(false, false, false);
        const clangSpy = vi.spyOn(acc.soundEngine, 'playShieldBlockClang');
        scene.update(100, 17);
        const blastEv = acc.sim.lastEvents.find((e) => e.type === kind);
        expect(blastEv && (blastEv.type === 'furnace_blast' || blastEv.type === 'resonance_crater' || blastEv.type === 'slag_mine_detonate') && blastEv.hitCount >= 2 && (blastEv.eventSpan ?? -1) >= blastEv.hitCount && (blastEv.type !== 'slag_mine_detonate' || blastEv.empowered), `${kind}: eventSpan >= hitCount`).toBe(true);
        const aegisHits = acc.sim.lastEvents.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.targetId === rayAegis.id);
        expect(aegisHits.length, `${kind}: both blast & slug2 hit rayAegis`).toBe(2);
        expect(clangSpy, `${kind}: exact 1 true clang`).toHaveBeenCalledTimes(1);
        const deflectRings = acc.impactRings.filter((r) => r.active && r.color === 0x7dd3fc);
        expect(deflectRings.length === 1 && Math.abs(deflectRings[0]!.y - aegisHits[1]!.y) < 1.5, `${kind}: single cyan deflect ring on ballistic hit`).toBe(true);
        expect(bystander.y < 445 && hasDisplaced(acc, bystander.id) && hasDisplaced(acc, rayAegis.id), `${kind}: mid-tick displacement tracked`).toBe(true);
      }

      // 3. Zero impact on baseline 20-card hashSimState
      const runBase20 = (): string => {
        const sim = createSimState(20261129);
        for (let t = 0; t < 120; t += 1) stepSim(sim, { aimX: TURRET_X + ((t % 5) - 2) * 20, aimY: 360, holdFire: t % 30 < 20 });
        return hashSimState(sim);
      };
      expect(runBase20()).toBe(runBase20());
    });

    it('[18c489d0-3 | P1 #24 Redline HUD] hides redline +45% badge & inRedlineZone in Tier 3 at 80% heat with #24, and restores them in Tier 2', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene) as unknown as {
        sim: SimState;
        pointerDownLeft: boolean;
        wasInRedlineZone: boolean;
        redlineBadgeLabel: { visible: boolean; text: string };
      };
      s.sim.tide = 3;
      s.sim.phase = 'combat';
      s.sim.ashers = [makeTestAsher({ id: 9524, x: 270, y: 260, vx: 0, vy: 0, hp: 9999, maxHp: 9999 })];
      s.sim.tideState.pendingSpawns = [];
      s.pointerDownLeft = false;
      expect(applyUpgradeCard(s.sim, 'chassis-furnace-overpressure')).toBe(true);

      s.sim.turret.throttleTier = 3;
      s.sim.turret.overheated = false;
      s.sim.turret.fireCooldown = 10;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
      scene.update(100, 17);
      expect(s.sim.phase).toBe('combat');
      expect(s.sim.turret.overheated).toBe(false);
      expect(s.sim.turret.inRedlineZone).toBe(false);
      expect(s.redlineBadgeLabel.visible).toBe(false);

      s.sim.turret.throttleTier = 2;
      s.sim.turret.fireCooldown = 10;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
      scene.update(117, 17);
      expect(s.sim.phase).toBe('combat');
      expect(s.sim.turret.overheated).toBe(false);
      expect(s.sim.turret.inRedlineZone).toBe(true);
      expect(s.redlineBadgeLabel.visible).toBe(true);
      expect(s.redlineBadgeLabel.text).toContain('+45%');
    });

    it('[6eb7ff97 P1-4] renders #24 Furnace Overpressure & #44 Capacitor Strike live 5-pip diegetic combat HUD strips with Pass-0 0x0d1015@0.85, armed/cooling states, WCAG >= 3.5:1, zero overlap, armory & non-combat suppression, Flash monotonicity & 0 slow-path ops', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.ashers = [];
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.phase = 'combat';
      s.armoryOpen = false;
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 0;

      const compOver = (fg: number, alpha: number, bg: number): number => {
        const r = Math.round(((fg >>> 16) & 255) * alpha + ((bg >>> 16) & 255) * (1 - alpha));
        const g = Math.round(((fg >>> 8) & 255) * alpha + ((bg >>> 8) & 255) * (1 - alpha));
        const b = Math.round((fg & 255) * alpha + (bg & 255) * (1 - alpha));
        return (r << 16) | (g << 8) | b;
      };
      const contrastRatio = (a: number, b: number): number => {
        const la = computeRelativeLuminance(a);
        const lb = computeRelativeLuminance(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
      };
      const rectsOverlap = (
        a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
        b: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
      ): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      const sumRectLum = (rects: readonly RecordedRect[]): number =>
        rects.reduce((acc, r) => acc + computeRelativeLuminance(r.color) * r.alpha * r.w * r.h, 0);
      const flashLevels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1 },
      ] as const;

      const em = getOrCreateExpansionMods(s.sim);
      em.hasFurnaceOverpressure = false;
      em.hasCapacitorStrike = false;

      // Pocket rect bounds for left-of-turret diegetic pip strips (strictly inside bunker apron y=826..906, x=112..226)
      const inPipPocket = (r: RecordedRect): boolean =>
        r.x >= 112 && r.x + r.w <= 226 && r.y >= 826 && r.y + r.h <= 906;

      // 1. Baseline: neither #24 nor #44 acquired -> 0 rects in pip pocket
      s.hudGfx.resetStats();
      s.renderHud();
      expect(s.hudGfx.rects.filter(inPipPocket)).toHaveLength(0);

      // 2. Acquire BOTH #24 & #44 (plus #21/#22/#49) simultaneously -> 2 distinct non-overlapping 5-pip strips
      em.hasFurnaceOverpressure = true;
      em.furnaceStacks = 3;
      em.furnaceOverpressureArmed = false;
      em.hasCapacitorStrike = true;
      em.capacitorChargeCount = 2;
      em.capacitorCooldownTicks = 0;
      em.hasGearshiftSurge = true;
      em.hasRedlineGovernor = true;
      em.hasAegisDischarge = true;

      s.hudGfx.resetStats();
      s.renderHud();
      expect(s.hudGfx.strokePathCalls).toBe(0);
      expect(s.hudGfx.fillPathCalls).toBe(0);
      expect(s.hudGfx.arcCalls).toBe(0);
      expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
      expect(s.hudGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);

      const pocketRects = s.hudGfx.rects.filter(inPipPocket);
      const backPlates = pocketRects.filter(
        (r) => r.color === 0x0d1015 && Math.abs(r.alpha - 0.85) < 1e-6 && r.w >= 60 && r.h >= 12,
      );
      expect(backPlates, 'Both #24 and #44 render Pass-0 0x0d1015 @ 0.85 backing plates').toHaveLength(2);
      const [furnacePlate, capPlate] = [...backPlates].sort((a, b) => a.y - b.y) as [RecordedRect, RecordedRect];

      // Strict non-overlap between #24, #44, and ALL neighboring HUD / world widgets
      expect(rectsOverlap(furnacePlate, capPlate), '#24 and #44 strips never overlap').toBe(false);
      const forbiddenZones = [
        { name: 'defense-stripe', x: 0, y: 814, w: 540, h: 12 },
        { name: 'bottom-bar', x: 0, y: 906, w: 540, h: 54 },
        { name: 'armory-pill-hit', x: 8, y: 851, w: 104, h: 54 },
        { name: 'turret-bunker-shake', x: 220, y: 816, w: 100, h: 88 },
        { name: 'turret-tag', x: 318, y: 852, w: 64, h: 20 },
        { name: 'cool-pad-hit', x: 414, y: 851, w: 118, h: 54 },
        { name: 'onboarding-hint', x: 100, y: 762, w: 340, h: 20 },
      ];
      for (const plate of [furnacePlate, capPlate]) {
        for (const z of forbiddenZones) {
          expect(rectsOverlap(plate, z), `plate overlaps ${z.name}`).toBe(false);
        }
      }

      // Pass-0 backing precedes ALL foreground pips/rims inside each strip, 5 pips per strip, WCAG >= 3.5:1
      const plateApronComp = compOver(0x0d1015, 0.85, 0x1d2026);
      const inspectStripPips = (plate: RecordedRect) => {
        const plateIdx = s.hudGfx.rects.indexOf(plate);
        const inside = s.hudGfx.rects.filter(
          (r) =>
            r !== plate &&
            r.x >= plate.x - 1e-6 &&
            r.x + r.w <= plate.x + plate.w + 1e-6 &&
            r.y >= plate.y - 1e-6 &&
            r.y + r.h <= plate.y + plate.h + 1e-6,
        );
        for (const r of inside) {
          expect(s.hudGfx.rects.indexOf(r)).toBeGreaterThan(plateIdx);
        }
        const pips = inside.filter((r) => r.w >= 6 && r.w <= 12 && r.h >= 6 && r.h <= 12);
        expect(pips).toHaveLength(5);
        for (const p of pips) {
          const fgComp = compOver(p.color, p.alpha, plateApronComp);
          expect(
            contrastRatio(fgComp, plateApronComp),
            `pip 0x${p.color.toString(16)}@${p.alpha} vs backing >= 3.5:1`,
          ).toBeGreaterThanOrEqual(3.5);
        }
        return { inside, pips };
      };

      const fUnarmed = inspectStripPips(furnacePlate);
      const cActive = inspectStripPips(capPlate);
      // 3 filled amber pips + 2 empty pips for #24; 2 filled cyan pips + 3 empty pips for #44
      const fFilledColors = fUnarmed.pips.slice(0, 3).map((p) => p.color);
      const fEmptyColors = fUnarmed.pips.slice(3).map((p) => p.color);
      expect(new Set(fFilledColors).size).toBe(1);
      expect(new Set(fEmptyColors).size).toBe(1);
      expect(fFilledColors[0]).not.toBe(fEmptyColors[0]);
      const cFilledColors = cActive.pips.slice(0, 2).map((p) => p.color);
      const cEmptyColors = cActive.pips.slice(2).map((p) => p.color);
      expect(new Set(cFilledColors).size).toBe(1);
      expect(new Set(cEmptyColors).size).toBe(1);
      expect(cFilledColors[0]).not.toBe(cEmptyColors[0]);

      // 3. #24 Armed rim highlight strictly brighter than unarmed; #44 cooling state strictly dimmed vs active
      const unarmedLum = sumRectLum(fUnarmed.inside);
      const activeCapLum = sumRectLum(cActive.inside);
      em.furnaceOverpressureArmed = true;
      em.capacitorCooldownTicks = 45;
      s.hudGfx.resetStats();
      s.renderHud();
      const [fArmedPlate, cCoolPlate] = s.hudGfx.rects
        .filter((r) => inPipPocket(r) && r.color === 0x0d1015 && Math.abs(r.alpha - 0.85) < 1e-6 && r.w >= 60)
        .sort((a, b) => a.y - b.y) as [RecordedRect, RecordedRect];
      const fArmed = inspectStripPips(fArmedPlate);
      const cCool = inspectStripPips(cCoolPlate);
      expect(sumRectLum(fArmed.inside), '#24 armed rim highlight strictly brighter than unarmed').toBeGreaterThan(unarmedLum);
      expect(sumRectLum(cCool.inside), '#44 cooling state strictly dimmed vs active').toBeLessThan(activeCapLum);

      // 4. Single-card isolation (#24 only vs #44 only) & 0/5 clamped stack boundaries + Flash-OFF steady-state & monotonicity
      em.hasCapacitorStrike = false;
      em.furnaceStacks = 9; // clamps to 5
      s.hudGfx.resetStats();
      s.renderHud();
      const onlyFurnacePlates = s.hudGfx.rects.filter(
        (r) => inPipPocket(r) && r.color === 0x0d1015 && Math.abs(r.alpha - 0.85) < 1e-6 && r.w >= 60,
      );
      expect(onlyFurnacePlates).toHaveLength(1);
      const fullF = inspectStripPips(onlyFurnacePlates[0]!);
      expect(new Set(fullF.pips.map((p) => p.color)).size).toBe(1); // all 5 filled

      em.hasFurnaceOverpressure = false;
      em.hasCapacitorStrike = true;
      em.capacitorChargeCount = -3; // clamps to 0
      em.capacitorCooldownTicks = 0;
      s.hudGfx.resetStats();
      s.renderHud();
      const onlyCapPlates = s.hudGfx.rects.filter(
        (r) => inPipPocket(r) && r.color === 0x0d1015 && Math.abs(r.alpha - 0.85) < 1e-6 && r.w >= 60,
      );
      expect(onlyCapPlates).toHaveLength(1);
      const emptyC = inspectStripPips(onlyCapPlates[0]!);
      expect(new Set(emptyC.pips.map((p) => p.color)).size).toBe(1); // all 5 empty

      // Restore both active for Flash steady-state & monotonicity checks
      em.hasFurnaceOverpressure = true;
      em.furnaceStacks = 3;
      em.capacitorChargeCount = 2;
      s.visualTimeMs = 100;
      s.hudGfx.resetStats();
      s.renderHud();
      const snapA = s.hudGfx.rects.filter(inPipPocket);
      s.visualTimeMs = 2475;
      s.hudGfx.resetStats();
      s.renderHud();
      expect(snapA).toEqual(s.hudGfx.rects.filter(inPipPocket));

      const flashLums: number[] = [];
      for (const lvl of flashLevels) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.hudGfx.resetStats();
        s.renderHud();
        expect(s.hudGfx.strokePathCalls + s.hudGfx.fillPathCalls + s.hudGfx.arcCalls + s.hudGfx.fillRoundedRectCalls + s.hudGfx.strokeRoundedRectCalls).toBe(0);
        flashLums.push(sumRectLum(s.hudGfx.rects.filter(inPipPocket)));
      }
      expect(flashLums[1]!).toBeGreaterThanOrEqual(flashLums[0]!);
      expect(flashLums[2]!).toBeGreaterThan(flashLums[0]!);

      // 5. Strict suppression during armoryOpen & non-combat phases (armory clean-overlay invariant)
      s.armoryOpen = true;
      s.hudGfx.resetStats();
      s.renderHud();
      expect(s.hudGfx.rects.filter(inPipPocket), 'Suppressed when armoryOpen === true').toHaveLength(0);
      s.armoryOpen = false;
      for (const phase of ['intermission', 'upgrade', 'boss_intro', 'victory', 'defeat'] as const) {
        s.sim.phase = phase;
        s.hudGfx.resetStats();
        s.renderHud();
        expect(s.hudGfx.rects.filter(inPipPocket), `Suppressed during phase=${phase}`).toHaveLength(0);
      }
    });

    it('[Q5] gates #22 odd rapid_stream pierce VFX (sameTickFireRays + tick-1 #05 ricochet) & #33 terminalInitialPierceDelta, tracks #24 furnace_blast displacement, and renders #38 final-tick >= 0-stack dark-backed anchor', () => {
      type Q5Scene = {
        sim: SimState;
        pointerDownLeft: boolean;
        sameTickFireRays: Array<{ piercePerProj: number; canBePierceBlocked: boolean; inRedline: boolean }>;
        sameTickFireRayCount: number;
        midTickDisplacedIds: Int32Array;
        midTickDisplacedCount: number;
        impactRings: Array<{ active: boolean; color: number }>;
        resonanceOptScratch: { stacks: number; alphaScale: number };
        worldGfx: { resetStats: () => void; triangles: Array<{ color: number; alpha: number }> };
        soundEngine: { playShieldBlockClang: () => void };
        consumeSimEvents: (events: readonly SimEvent[]) => void;
        syncRedlineProjectiles: (r: boolean, b?: boolean, l?: boolean) => void;
        renderWorld: (alpha: number) => void;
      };
      // 1. #22 rapid_stream multi-fire sameTickFireRays parity: shotIdx 0 (even) -> base+1; shotIdx 1 (odd) -> base
      const rain = mountScene('?cards=expansion&turret=ashrain');
      const rAcc = rain as unknown as Q5Scene;
      rAcc.sim.tide = 6; rAcc.sim.phase = 'combat'; rAcc.sim.tick = 100;
      expect(applyUpgradeCard(rAcc.sim, 'chassis-redline-governor')).toBe(true);
      rAcc.sim.turret.spec = { ...rAcc.sim.turret.spec, pierce: 0 };
      rAcc.sim.turret.shotsFired = 2;
      rAcc.sim.turret.heat = rAcc.sim.turret.spec.maxHeat * 0.8;
      rAcc.sim.turret.inRedlineZone = true;
      rAcc.consumeSimEvents([
        { type: 'fire', tick: 100, weaponId: 'ashrain', muzzleX: 270, muzzleY: 830, angle: -Math.PI / 2, heatRatio: 0.8, inRedline: true, delivery: 'rapid_stream' },
        { type: 'fire', tick: 100, weaponId: 'ashrain', muzzleX: 270, muzzleY: 830, angle: -Math.PI / 2, heatRatio: 0.81, inRedline: true, delivery: 'rapid_stream' },
      ]);
      expect(rAcc.sameTickFireRays[0]!.piercePerProj).toBe(1);
      expect(rAcc.sameTickFireRays[0]!.canBePierceBlocked).toBe(true);
      expect(rAcc.sameTickFireRays[1]!.piercePerProj).toBe(0);
      expect(rAcc.sameTickFireRays[1]!.canBePierceBlocked).toBe(false);

      // 2. #22 Step 1 tick-1 #05 inline-ricochet on odd rapid_stream redline shot -> 0 false clang/cyan deflect ring
      const rico = mountScene('?cards=expansion&turret=ashrain');
      const rcAcc = rico as unknown as Q5Scene;
      rcAcc.sim.tide = 6; rcAcc.sim.phase = 'combat'; rcAcc.sim.tick = 101;
      expect(applyUpgradeCard(rcAcc.sim, 'chassis-redline-governor')).toBe(true);
      rcAcc.sim.turret.spec = { ...rcAcc.sim.turret.spec, pierce: 0 };
      const aegis = makeTestAsher({ id: 9501, kind: 'slag-aegis', archetype: 'armored', x: 270, y: 800, radius: 20, hp: 300, maxHp: 300, shield: 300, maxShield: 300, shieldDamageReduction: 0.78, shieldBlocksPierce: true, hardness: 0.95 });
      rcAcc.sim.ashers = [aegis];
      rcAcc.sim.turret.shotsFired = 2; // single odd shot (pre-shot idx = 1)
      rcAcc.sim.projectiles = [{
        id: 9510, weaponId: 'ashrain', x: 270, y: 800, prevX: 270, prevY: 800, vx: 600, vy: -200, radius: 4,
        damage: 18, baseDamage: 18, isCrit: false, inRedline: true, pierceLeft: 0, piercedCount: 0,
        bouncesLeft: 0, bouncedCount: 1, hitIds: [aegis.id], lifeTicks: 1, delivery: 'rapid_stream',
      }];
      const clangSpy = vi.spyOn(rcAcc.soundEngine, 'playShieldBlockClang');
      rcAcc.consumeSimEvents([
        { type: 'fire', tick: 101, weaponId: 'ashrain', muzzleX: 270, muzzleY: 830, angle: -Math.PI / 2, heatRatio: 0.8, inRedline: true, delivery: 'rapid_stream' },
        { type: 'hit', tick: 101, targetId: aegis.id, x: 270, y: 800, damage: 10, shieldDamage: 10, hpDamage: 0, armorMitigated: 0, hardness: 0.95, flashMs: 60, angle: -Math.PI / 2, isCrit: false, piercedCount: 0 },
      ]);
      expect(clangSpy).toHaveBeenCalledTimes(0);
      expect(rcAcc.impactRings.some((r) => r.active && r.color === 0x7dd3fc)).toBe(false);
      // Fallback without sameTickFireRays still enforces odd rapid_stream parity
      rcAcc.consumeSimEvents([
        { type: 'hit', tick: 101, targetId: aegis.id, x: 270, y: 800, damage: 10, shieldDamage: 10, hpDamage: 0, armorMitigated: 0, hardness: 0.95, flashMs: 60, angle: -Math.PI / 2, isCrit: false, piercedCount: 0 },
      ]);
      expect(clangSpy).toHaveBeenCalledTimes(0);

      // 3. #33 terminalInitialPierceDelta (-1) clamped on sameTickFireRays
      const term = mountScene('?cards=expansion&turret=ridgebreaker');
      const tAcc = term as unknown as Q5Scene;
      tAcc.sim.tide = 6; tAcc.sim.phase = 'combat'; tAcc.sim.tick = 102;
      const tEm = getOrCreateExpansionMods(tAcc.sim);
      tEm.hasTerminalExecution = true; tEm.terminalInitialPierceDelta = -1;
      const baseSpecPierce = Math.trunc(tAcc.sim.turret.spec.pierce);
      tAcc.sim.turret.shotsFired = 1;
      tAcc.consumeSimEvents([
        { type: 'fire', tick: 102, weaponId: 'ridgebreaker', muzzleX: 270, muzzleY: 830, angle: -Math.PI / 2, heatRatio: 0.2, inRedline: false, delivery: 'pierce_slug' },
      ]);
      expect(tAcc.sameTickFireRays[0]!.piercePerProj).toBe(Math.max(0, baseSpecPierce - 1));

      // 4. #24 furnace_blast sets displacesTargets so midTickDisplacedIds tracks pushed ashers
      const fScene = mountScene('?cards=expansion&turret=ridgebreaker');
      const fAcc = fScene as unknown as Q5Scene;
      fAcc.sim.tide = 6; fAcc.sim.phase = 'combat'; fAcc.sim.tick = 103;
      fAcc.consumeSimEvents([
        { type: 'hit', tick: 103, targetId: 9601, x: 295, y: 450, damage: 120, shieldDamage: 0, hpDamage: 120, armorMitigated: 0, hardness: 0, flashMs: 60, angle: 0, isCrit: false, piercedCount: 0 },
        { type: 'furnace_blast', tick: 103, x: 270, y: 450, radiusPx: 116, stacks: 5, damage: 280, hitCount: 1, eventSpan: 1 },
      ]);
      let foundFurnaceDisp = false;
      for (let k = 0; k < fAcc.midTickDisplacedCount; k += 1) if (fAcc.midTickDisplacedIds[k] === 9601) foundFurnaceDisp = true;
      expect(foundFurnaceDisp).toBe(true);

      // 5. #38 final-tick inclusive (>=) render & 0-stack cooldown anchor uses stacks=0, alphaScale=1
      const r38 = mountScene('?cards=expansion&turret=ridgebreaker');
      const a38 = r38 as unknown as Q5Scene;
      a38.sim.phase = 'combat'; a38.sim.tick = 200; a38.sim.ashers = []; a38.sim.deployables = []; a38.sim.vacuumLanes = [];
      a38.worldGfx.resetStats();
      a38.renderWorld(1);
      const baseTris = a38.worldGfx.triangles.length;
      const em38 = getOrCreateExpansionMods(a38.sim);
      em38.hasResonanceCrater = true;
      em38.resonanceAnchorX = 270; em38.resonanceAnchorY = 420;
      em38.resonanceAnchorStacks = 0;
      em38.resonanceAnchorExpireTick = 200; // exact final tick === sim.tick
      a38.worldGfx.resetStats();
      a38.renderWorld(1);
      expect(a38.worldGfx.triangles.length).toBeGreaterThan(baseTris);
      expect(a38.worldGfx.triangles.some((t) => t.color === 0x0d1015)).toBe(true);
      expect(a38.worldGfx.triangles.some((t) => t.color === 0xb8a28c || t.color === 0xcab6a0)).toBe(true);
      em38.resonanceAnchorExpireTick = 199; // expired (tick - 1) -> not rendered
      a38.worldGfx.resetStats();
      a38.renderWorld(1);
      expect(a38.worldGfx.triangles.length).toBe(baseTris);
    });
  });

  describe('7. Batch 3A Battlefield FX, Strobe Bright-Gate, Armory Suppression & Resets (#26/#33/#39/#52/#59)', () => {
    const expectZeroSlowPath = (gfx: { nanCount: number; arcCalls: number; fillRoundedRectCalls: number; strokeRoundedRectCalls: number; fillPathCalls: number; strokePathCalls: number }): void => {
      expect([gfx.nanCount, gfx.arcCalls, gfx.fillRoundedRectCalls, gfx.strokeRoundedRectCalls, gfx.fillPathCalls, gfx.strokePathCalls]).toEqual([0, 0, 0, 0, 0, 0]);
    };
    const applyB3A = (sim: SimState, id: string): void => {
      for (const eff of BATCH3A_CARD_BY_ID[id]!.ruleHook.effects) applyExpansionCardEffect(sim, eff);
    };
    const makeB3AAsher = (id: number, x: number, y: number, hp: number, contactDamage = 12): Asher => ({
      id, kind: 'ash-dragger', name: '痂灰蠕者', archetype: 'crawler', x, y, vx: 0, vy: 0,
      radius: 14, hp, maxHp: hp, shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 0,
      contactDamage, reward: 10, isBoss: false, formIndex: 0, hitFlashMs: 0,
    });

    it('renders #26 cryo inversion halo + HUD/reticle bounds, #59 weld drones (tier0Boosted + pulse decay), and #39 armed cinderlets with armory/non-combat suppression & 0 slow-path ops', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      const keepAliveSpawn = () => [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = [];
      s.sim.cinderlets = []; s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 100; s.sim.turret.fireCooldown = 999;
      expect([s.terminalExecutionFxPool.length, s.cinderletDetonateFxPool.length, s.trenchSpikeFxPool.length]).toEqual([12, 16, 6]);

      // Baseline world & HUD render with zero Batch 3A cards (no icy cryo HUD drift)
      const cryoPalette = new Set([0x1f4b66, 0x3b84ad, 0x5ec6f2, 0x66ccf2, 0x9be6ff, 0xc2f2ff]);
      s.accessibility.flashEnabled = false; s.accessibility.flashIntensity = 0;
      s.worldGfx.resetStats(); s.renderWorld(1);
      const baseWorldTris = s.worldGfx.triangles.length;
      expect(s.worldGfx.triangles.filter((t) => cryoPalette.has(t.color))).toHaveLength(0);
      s.hudGfx.resetStats(); s.renderHud();
      expect(s.hudGfx.rects.some((r) => r.color === 0x5ec6f2 || r.color === 0x1b4258 || r.color === 0x152c3b || r.color === 0x9be6ff)).toBe(false);

      // #26 Cryo Inversion Core: real card effect sets [0.10, 0.35] redline bounds
      const maxHeat = s.sim.turret.spec.maxHeat;
      applyB3A(s.sim, 'chassis-cryo-inversion-core');
      expect([s.sim.turret.redlineMinRatio, s.sim.turret.redlineMaxRatio]).toEqual([0.1, 0.35]);
      const reticleMetrics = s.sampleReticleThermalMetrics();
      expect(reticleMetrics.valid).toBe(true);
      expect(reticleMetrics.redlineMin).toBeCloseTo(maxHeat * 0.1, 4);
      expect(reticleMetrics.redlineMax).toBeCloseTo(maxHeat * 0.35, 4);

      // Outside [10%, 30%] -> halo stays off
      s.sim.turret.heat = maxHeat * 0.02; s.sim.turret.inRedlineZone = false;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => cryoPalette.has(t.color))).toHaveLength(0);

      // Inside [10%, 30%] -> frost halo renders around (TURRET_X, TURRET_Y), filtered by exact frost palette, clipped <= 906, Flash-OFF monotonic + icy bottom bar cue
      s.sim.turret.heat = maxHeat * 0.2; s.sim.turret.inRedlineZone = true;
      s.visualTimeMs = 250 / 1.2; // peak flashPulse === 1 for exact palette endpoints
      const cryoLums: number[] = [];
      for (const lvl of [{ on: false, fi: 0 }, { on: true, fi: 1 }]) {
        s.accessibility.flashEnabled = lvl.on; s.accessibility.flashIntensity = lvl.fi;
        s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
        const haloTris = s.worldGfx.triangles.filter((t) => cryoPalette.has(t.color));
        expect(haloTris.length).toBeGreaterThan(20);
        for (const t of haloTris) {
          expect(Math.max(t.y0, t.y1, t.y2)).toBeLessThanOrEqual(906 + 1e-4);
          expect(Math.min(t.y0, t.y1, t.y2)).toBeGreaterThanOrEqual(810);
        }
        cryoLums.push(haloTris.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(cryoLums[1]!).toBeGreaterThan(cryoLums[0]!);
      s.accessibility.flashEnabled = false; s.accessibility.flashIntensity = 0;
      s.hudGfx.resetStats(); s.renderHud(); expectZeroSlowPath(s.hudGfx);
      expect(s.hudGfx.rects.some((r) => r.color === 0x5ec6f2 || r.color === 0x1b4258)).toBe(true);

      // Smooth ramp-up inside band, instant fail-closed snap to 0 on overheated (even during effDtMs === 0 hitstop), & smooth decay outside band
      for (let i = 0; i < 6; i += 1) { s.sim.turret.heat = maxHeat * 0.2; scene.update(100 + i * 16, 16); }
      const midRatio = s.cryoInversionHaloRatio;
      expect(midRatio).toBeGreaterThan(0.2); expect(midRatio).toBeLessThan(1);
      for (let i = 0; i < 12; i += 1) { s.sim.turret.heat = maxHeat * 0.2; scene.update(200 + i * 16, 16); }
      expect(s.cryoInversionHaloRatio).toBeCloseTo(1, 4);
      s.sim.turret.overheated = true; s.sim.turret.heat = maxHeat * 0.2;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => cryoPalette.has(t.color))).toHaveLength(0);
      s.hitstopController.trigger('boss_kill');
      scene.update(395, 16); // effDtMs === 0 hitstop freeze must still zero cryo halo immediately
      expect(s.cryoInversionHaloRatio).toBe(0);
      s.hitstopController.reset(); s.sim.turret.overheated = false;
      s.cryoInversionHaloRatio = 1;
      for (let i = 0; i < 20; i += 1) { s.sim.turret.heat = maxHeat * 0.6; scene.update(400 + i * 16, 16); }
      expect(s.cryoInversionHaloRatio).toBe(0);

      // Armory & non-combat suppress #26 halo
      s.cryoInversionHaloRatio = 1; s.sim.turret.heat = maxHeat * 0.2;
      s.armoryOpen = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => cryoPalette.has(t.color))).toHaveLength(0);
      s.armoryOpen = false; s.sim.phase = 'upgrade'; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => cryoPalette.has(t.color))).toHaveLength(0);
      s.sim.phase = 'combat'; s.sim.expansionMods!.hasCryoInversion = false; s.cryoInversionHaloRatio = 0;

      // #59 Weld Drone Bay: real card spawns 2 permanent weld_drone units; tier0Boosted & real stepSim weld pulse arc + decay
      applyB3A(s.sim, 'survival-weld-drone-bay');
      expect(s.sim.deployables.filter((d) => d.kind === 'weld_drone')).toHaveLength(2);
      s.sim.turret.throttleTier = 1; s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      const t1Tris = s.worldGfx.triangles.length;
      expect(s.worldGfx.triangles.some((t) => t.color === 0x5ad4a8)).toBe(true);
      s.sim.turret.throttleTier = 0; s.worldGfx.resetStats(); s.renderWorld(1);
      const t0Tris = s.worldGfx.triangles.length;
      expect(t0Tris).toBeGreaterThan(t1Tris); // tier0Boosted wing fins added

      // Real sim step triggers deployable_fire (kind: 'weld_drone') when barrier granted during active fire
      const em = s.sim.expansionMods!;
      em.weldLastFireTick = s.sim.tick; em.weldTimerTicks = Math.max(1, (em.weldIntervalTicks ?? 180) - 1);
      s.sim.cardMods.ventBarrierHp = 0;
      const weldEvents = stepSim(s.sim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
      expect(weldEvents.some((ev) => ev.type === 'deployable_fire' && ev.kind === 'weld_drone')).toBe(true);
      s.consumeSimEvents(weldEvents);
      expect(s.weldDroneLeftPulseMs).toBe(420);
      s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      expect(s.worldGfx.triangles.length).toBeGreaterThan(t0Tris); // directional weld arc + spark drawn
      for (let i = 0; i < 30; i += 1) scene.update(800 + i * 16, 16);
      expect(s.weldDroneLeftPulseMs).toBe(0);
      // 2nd real stepSim alternates to right drone pulse
      em.weldLastFireTick = s.sim.tick; em.weldTimerTicks = Math.max(1, (em.weldIntervalTicks ?? 180) - 1);
      s.sim.cardMods.ventBarrierHp = 0;
      const weldEvents2 = stepSim(s.sim, { aimX: TURRET_X, aimY: 400, holdFire: false, throttleTier: 0 });
      s.consumeSimEvents(weldEvents2);
      expect(s.weldDroneRightPulseMs).toBe(420);
      expect(s.weldDroneLeftPulseMs).toBe(0);
      s.weldDroneRightPulseMs = 0;

      // #59 1-drone non-duplication (live count=1 does NOT trigger fallback), NaN weldDroneCount fallback guard, & armory/non-combat suppression
      s.worldGfx.resetStats(); s.renderWorld(1);
      const twoDroneEmerald = s.worldGfx.triangles.filter((t) => t.color === 0x5ad4a8).length;
      s.sim.deployables = s.sim.deployables.filter((d) => d.kind === 'weld_drone').slice(0, 1);
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x5ad4a8).length).toBe(twoDroneEmerald / 2);
      s.sim.deployables = []; em.weldDroneCount = Number.NaN; s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x5ad4a8).length).toBe(twoDroneEmerald);
      s.armoryOpen = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x5ad4a8)).toHaveLength(0);
      s.armoryOpen = false; s.sim.phase = 'intermission'; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => t.color === 0x5ad4a8)).toHaveLength(0);
      s.sim.phase = 'combat'; em.hasWeldDroneBay = false;

      // #39 Armed cinderlets: fuseRatio countdown changes lit segments, NaN fuse skipped cleanly, suppressed on armoryOpen
      s.sim.cinderlets = [
        { id: 901, x: ROAD_LEFT + 18, y: TOP_ENGAGE_Y + 14, fuseTicksLeft: 60, maxFuseTicks: 60, blastRadiusPx: 54, damage: 40, armorShred: 0, createdAtTick: s.sim.tick },
        { id: 902, x: ROAD_LEFT + 48, y: TOP_ENGAGE_Y + 24, fuseTicksLeft: Number.NaN, maxFuseTicks: Number.NaN, blastRadiusPx: 54, damage: 40, armorShred: 0, createdAtTick: s.sim.tick },
      ];
      s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      const fullFuseTris = s.worldGfx.triangles.length;
      expect(fullFuseTris).toBeGreaterThan(baseWorldTris + 16);
      s.sim.cinderlets[0]!.fuseTicksLeft = 5;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.length).toBeLessThan(fullFuseTris);
      s.armoryOpen = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.some((t) => t.color === 0x2a2422)).toBe(false);
      scene.events.emit('shutdown');
    });

    it('fires #33 (refunded + non-refunded), #39 detonate & #52 trench spike from real sim, enforces 340ms alphaScale=0.24 bright gate, clips to highway & clears on restart', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      const em = getOrCreateExpansionMods(s.sim);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = [];
      s.sim.cinderlets = []; s.sim.tideState.pendingSpawns = []; s.sim.phase = 'combat'; s.sim.tick = 200;
      s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 999;

      // #33 real scene.update (preStepProjectiles): pierceLeft=0 kills target 1 (terminal, refunded +2 -> pierceLeft=1),
      // passes through target 2 (non-terminal -> pierceLeft=0), then hits tanky target 3 (terminal, refunded=false)
      applyB3A(s.sim, 'ballistics-terminal-execution');
      s.sim.tideState.totalToSpawn = 999;
      s.sim.tideState.pendingSpawns = [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
      s.sim.ashers = [makeB3AAsher(1, TURRET_X, 540, 10), makeB3AAsher(2, TURRET_X, 504, 5000), makeB3AAsher(3, TURRET_X, 468, 5000)];
      const termSlug: Projectile = {
        id: 701, weaponId: 'ridgebreaker', x: TURRET_X, y: 556, prevX: TURRET_X, prevY: 556,
        vx: 0, vy: -6000, radius: 6, damage: 40, baseDamage: 40, isCrit: false, inRedline: false,
        pierceLeft: 0, piercedCount: 0, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, delivery: 'pierce_slug',
      };
      s.sim.projectiles = [termSlug];
      scene.update(100, 17);
      const activeSlashes = s.terminalExecutionFxPool.filter((e) => e.active);
      expect(activeSlashes.length).toBe(2);
      expect(activeSlashes.some((e) => e.refunded === true && e.bright === true)).toBe(true);
      expect(activeSlashes.some((e) => e.refunded === false && e.bright === false)).toBe(true);
      expect(s.terminalExecutionBrightCooldownMs).toBeGreaterThan(300);

      // Non-terminal hit (pierceLeft=1) & ricochet shot must NOT spawn #33 slash
      s.resetExpansionFxPools();
      s.sim.ashers = [makeB3AAsher(3, TURRET_X, 460, 5000)];
      s.sim.projectiles = [
        { ...termSlug, id: 702, y: 468, prevY: 468, pierceLeft: 1, hitIds: [] },
        { ...termSlug, id: 703, y: 468, prevY: 468, pierceLeft: 0, isRicochetShot: true, hitIds: [] },
      ];
      scene.update(120, 17);
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false);

      // 2. #39 detonate & #52 trench_spike from real stepSim + eventSpan secondary-hit isolation (zero false #33 slashes!)
      s.resetExpansionFxPools();
      applyB3A(s.sim, 'ballistics-cluster-cinderlets');
      applyB3A(s.sim, 'survival-trench-baffle');
      s.sim.projectiles = [];
      s.sim.ashers = [
        { ...makeB3AAsher(4, TURRET_X, DEFENSE_LINE_Y - 12, 500, 15), speed: 120 },
        makeB3AAsher(5, TURRET_X, DEFENSE_LINE_Y - 30, 500, 0),
      ];
      s.sim.cinderlets = [
        { id: 801, x: TURRET_X, y: DEFENSE_LINE_Y - 24, fuseTicksLeft: 1, maxFuseTicks: 30, blastRadiusPx: 64, damage: 45, armorShred: 0, createdAtTick: s.sim.tick - 1 },
      ];
      const realEvs: SimEvent[] = [];
      for (let t = 0; t < 12; t += 1) realEvs.push(...stepSim(s.sim, { aimX: TURRET_X, aimY: 300, holdFire: false, throttleTier: 1 }));
      expect(realEvs.some((ev) => ev.type === 'cinderlet_detonate')).toBe(true);
      expect(realEvs.some((ev) => ev.type === 'trench_spike')).toBe(true);
      s.consumeSimEvents(realEvs);
      expect(s.cinderletDetonateFxPool.some((e) => e.active && e.bright)).toBe(true);
      expect(s.trenchSpikeFxPool.some((e) => e.active)).toBe(true);
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false); // eventSpan blocks false #33 slash

      // Verify #52 trench_spike exact single-throttled alphaScale === 0.24 & <= 0.118 alpha, zero dark backing
      s.resetExpansionFxPools();
      const termPierceIdx = Math.max(0, Math.trunc(s.sim.turret.spec.pierce + (em.terminalInitialPierceDelta ?? -1)));
      const spikeEv: SimEvent = { type: 'trench_spike', tick: 300, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 96, damage: 50, hitCount: 1, eventSpan: 1 };
      const secHit: SimEvent = { type: 'hit', tick: 300, targetId: 4, x: TURRET_X, y: DEFENSE_LINE_Y - 10, damage: 50, isCrit: true, shieldDamage: 0, hpDamage: 50, armorMitigated: 0, hardness: 0, piercedCount: termPierceIdx, angle: -Math.PI / 2, flashMs: 60 };
      s.consumeSimEvents([secHit, spikeEv, spikeEv]);
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false); // trench_spike eventSpan blocked false #33
      expect([s.trenchSpikeFxPool[0]!.bright, s.trenchSpikeFxPool[1]!.bright]).toEqual([true, false]);
      expect(s.trenchSpikeBrightCooldownMs).toBe(340);

      // Isolate the single throttled slot -> alphaScale must equal 0.24 exactly with 0 dark-backing tris & <= 0.118 alpha
      // Also clear residual bright hit sparks/rings spawned by secHit so their [R83-F2] lifted dark backing does not pollute isolation
      s.trenchSpikeFxPool[0]!.active = false;
      for (const p of s.particles) p.active = false;
      for (const r of s.impactRings) r.active = false;
      s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.trenchSpikeOptScratch.alphaScale).toBeCloseTo(0.24, 6);
      const throttledSpikeTris = s.fxGfx.triangles.filter((t) => t.color === 0xd8a84e);
      expect(throttledSpikeTris.length).toBeGreaterThan(0);
      expect(s.fxGfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
      expect(Math.max(...throttledSpikeTris.map((t) => t.alpha))).toBeLessThanOrEqual(0.118 + 1e-6);

      // Cross-pool 340ms bright gate at tick=301 (<340ms) throttles #39 & #33, scaling alphaScale = 0.24 / 3
      s.consumeSimEvents([
        { type: 'cinderlet_detonate', tick: 301, mineId: 802, x: ROAD_LEFT + 6, y: 360, radiusPx: 58, damage: 45, hitCount: 1 },
        { type: 'hit', tick: 301, targetId: 99, x: ROAD_RIGHT - 6, y: TOP_ENGAGE_Y + 8, damage: 60, isCrit: true, shieldDamage: 0, hpDamage: 60, armorMitigated: 0, hardness: 0, piercedCount: termPierceIdx, angle: -Math.PI / 2, flashMs: 60 },
      ]);
      expect(s.cinderletDetonateFxPool[0]!.bright).toBe(false);
      expect(s.terminalExecutionFxPool[0]!.bright).toBe(false);
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.trenchSpikeOptScratch.alphaScale).toBeCloseTo(0.24 / 3, 6);
      expect(s.cinderletMineOptScratch.alphaScale).toBeCloseTo(0.24 / 3, 6);
      expect(s.terminalExecutionOptScratch.alphaScale).toBeCloseTo(0.24 / 3, 6);

      // Bright Flash-OFF -> Flash-ON monotonicity + strict highway clip on all 3 transient bursts
      const b3aColors = new Set([0xf08c54, 0xffcf6e, 0xf4a65a, 0xffe494, 0x62c8e8, 0xaef0ff, 0xf28a3e, 0xffcb74, 0xefa24a, 0xffe49c, 0xd8a84e, 0xfbe08a, 0xe4b85e, 0xfff0b2]);
      s.resetExpansionFxPools();
      s.consumeSimEvents([
        { type: 'hit', tick: 400, targetId: 88, x: ROAD_RIGHT - 6, y: TOP_ENGAGE_Y + 8, damage: 60, isCrit: true, shieldDamage: 0, hpDamage: 60, armorMitigated: 0, hardness: 0, piercedCount: termPierceIdx, angle: -Math.PI / 2, flashMs: 60 },
        { type: 'kill', tick: 400, targetId: 88, kind: 'ash-dragger', x: ROAD_RIGHT - 6, y: TOP_ENGAGE_Y + 8, radius: 14, angle: -Math.PI / 2, overkillDamage: 5, isCrit: true, isBoss: false, isSplit: false, reward: 10 },
        { type: 'cinderlet_detonate', tick: 400, mineId: 803, x: ROAD_LEFT + 6, y: 360, radiusPx: 58, damage: 45, hitCount: 1 },
        { type: 'trench_spike', tick: 400, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 96, damage: 50, hitCount: 1 },
      ]);
      expect(s.terminalExecutionFxPool[0]!.refunded).toBe(true);
      const lums: number[] = [];
      for (const lvl of [{ on: false, fi: 0 }, { on: true, fi: 1 }]) {
        s.accessibility.flashEnabled = lvl.on; s.accessibility.flashIntensity = lvl.fi;
        s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
        const burstTris = s.fxGfx.triangles.filter((t) => b3aColors.has(t.color));
        expect(burstTris.length).toBeGreaterThan(80);
        for (const tri of burstTris) {
          for (const px of [tri.x0, tri.x1, tri.x2]) { expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4); expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4); }
          for (const py of [tri.y0, tri.y1, tri.y2]) { expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4); expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4); }
        }
        lums.push(burstTris.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(lums[1]!).toBeGreaterThan(lums[0]!);

      // Armory suppression clears rendered Batch 3A fxGfx bursts
      s.armoryOpen = true; s.fxGfx.resetStats(); s.renderWorld(1);
      expect(s.fxGfx.triangles.filter((t) => b3aColors.has(t.color))).toHaveLength(0);
      s.armoryOpen = false;

      // Fixed capacity under 24x burst + expiry/re-arm + full lifecycle reset across upgrade/end/restart/shutdown
      for (let k = 0; k < 24; k += 1) s.consumeSimEvents([{ type: 'cinderlet_detonate', tick: 401 + k, mineId: 900 + k, x: 200, y: 350, radiusPx: 48, damage: 30, hitCount: 0 }]);
      expect(s.cinderletDetonateFxPool.length).toBe(16);
      s.enterUpgradePhase();
      expect([s.terminalExecutionFxPool, s.cinderletDetonateFxPool, s.trenchSpikeFxPool].some((p) => p.some((e) => e.active))).toBe(false);
      // [R68-P1-1] enterUpgradePhase preserves active strobe cooldown; reset pool cleanly to probe fresh [P2-6] hitCount===0 skip
      s.resetExpansionFxPools();
      s.sim.phase = 'combat'; em.hasTerminalExecution = true;
      // [P2-6] hitCount === 0 trench_spike is skipped cleanly without burning 340ms bright lock
      s.consumeSimEvents([{ type: 'trench_spike', tick: 499, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 96, damage: 50, hitCount: 0 }]);
      expect(s.trenchSpikeFxPool.some((e) => e.active)).toBe(false);
      expect(s.trenchSpikeBrightCooldownMs).toBe(0);
      // Active hitCount >= 1 burst still acquires bright immediately after skipped hitCount === 0
      s.consumeSimEvents([{ type: 'trench_spike', tick: 500, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 96, damage: 50, hitCount: 1 }]);
      expect(s.trenchSpikeFxPool[0]!.active && s.trenchSpikeFxPool[0]!.bright).toBe(true);
      s.freezeEndPhaseVisuals('victory');
      expect(s.trenchSpikeFxPool.some((e) => e.active)).toBe(false);
      expect(s.trenchSpikeBrightCooldownMs).toBe(340);
      s.sim.phase = 'combat'; s.weldDroneLeftPulseMs = 300; s.weldDroneRightPulseMs = 200; s.cryoInversionHaloRatio = 0.8;
      s.consumeSimEvents([{ type: 'cinderlet_detonate', tick: 501, mineId: 999, x: 250, y: 350, radiusPx: 48, damage: 30, hitCount: 0 }]);
      s.startNewRun(3030);
      expect([s.terminalExecutionFxPool, s.cinderletDetonateFxPool, s.trenchSpikeFxPool].some((p) => p.some((e) => e.active))).toBe(false);
      expect([s.terminalExecutionBrightCooldownMs, s.cinderletDetonateBrightCooldownMs, s.trenchSpikeBrightCooldownMs, s.cryoInversionHaloRatio, s.weldDroneLeftPulseMs, s.weldDroneRightPulseMs]).toEqual([0, 0, 340, 0, 0, 0]);
      scene.events.emit('shutdown');
      expect([s.terminalExecutionBrightCooldownMs, s.cinderletDetonateBrightCooldownMs, s.trenchSpikeBrightCooldownMs]).toEqual([0, 0, 0]);
      expect([s.terminalExecutionFxPool.length, s.cinderletDetonateFxPool.length, s.trenchSpikeFxPool.length]).toEqual([0, 0, 0]);
    });

    it('closes Batch 3A R2 #33 regressions (P2-1..P2-5) and non-finite/ricochet P3 guards', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      const keepAlive = () => [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
      const resetCombat = () => {
        s.resetExpansionFxPools(); s.hitstopController.reset(); s.preStepProjectileCount = 0;
        s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
        s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAlive();
        s.sim.phase = 'combat'; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 999;
        s.sim.cardMods.corpseShrapnelMaxHpRatio = 0; s.sim.cardMods.corpseShrapnelRadius = 0;
      };
      const baseSlug: Projectile = {
        id: 710, weaponId: 'ridgebreaker', x: TURRET_X, y: 556, prevX: TURRET_X, prevY: 556,
        vx: 0, vy: -6000, radius: 6, damage: 30, baseDamage: 30, isCrit: false, inRedline: false,
        pierceLeft: 0, piercedCount: 0, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, delivery: 'pierce_slug',
      };
      applyB3A(s.sim, 'ballistics-terminal-execution');
      const em = getOrCreateExpansionMods(s.sim);

      // [P2-1] Per-hit forward scan: slug 1 hits non-lethally, slug 2 kills same target in same tick -> only slug 2 refunds, zero zombie hitsRemaining
      resetCombat();
      s.sim.ashers = [makeB3AAsher(11, TURRET_X, 520, 80)];
      s.sim.projectiles = [
        { ...baseSlug, id: 711, x: TURRET_X - 6, prevX: TURRET_X - 6, damage: 25, baseDamage: 25, hitIds: [] },
        { ...baseSlug, id: 712, x: TURRET_X + 6, prevX: TURRET_X + 6, damage: 60, baseDamage: 60, hitIds: [] },
      ];
      scene.update(100, 17);
      const p21 = s.terminalExecutionFxPool.filter((e) => e.active);
      expect(p21.map((e) => e.refunded)).toEqual([false, true]);
      expect(s.preStepProjectiles[0]!.hitsRemaining).toBe(0);

      // [P2-2] Exhausted returning_blade (preSnap === null): bladeMaxPierce=1, pierceLeft=-1 -> hit 1 only; slag-aegis block -> 0; pre-step preserves -1
      resetCombat();
      const mkHit = (tick: number, targetId: number, y: number, piercedCount: number, isCrit: boolean, shieldDamage = 0, x = TURRET_X): SimEvent => ({
        type: 'hit', tick, targetId, x, y, damage: 40, isCrit, shieldDamage, hpDamage: shieldDamage > 0 ? 5 : 40, armorMitigated: 0, hardness: 0, piercedCount, angle: -Math.PI / 2, flashMs: 40,
      });
      s.sim.projectiles = [{ ...baseSlug, id: 721, weaponId: 'tidereel', delivery: 'returning_blade', bladePhase: 'outbound', bladeMaxPierce: 1, pierceLeft: -1, piercedCount: 1, lifeTicks: 1, prevX: TURRET_X, prevY: 560, x: TURRET_X, y: 480, hitIds: [21, 22] }];
      s.consumeSimEvents([mkHit(210, 21, 540, 0, false), mkHit(210, 22, 500, 1, true)]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active).map((e) => e.y)).toEqual([500]);
      resetCombat();
      s.sim.projectiles = [{ ...baseSlug, id: 722, weaponId: 'tidereel', delivery: 'returning_blade', bladePhase: 'outbound', bladeMaxPierce: 2, pierceLeft: -1, piercedCount: 0, lifeTicks: 1, prevX: TURRET_X, prevY: 560, x: TURRET_X, y: 520, hitIds: [23] }];
      s.consumeSimEvents([mkHit(211, 23, 520, 0, false, 20)]);
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false);
      resetCombat();
      s.sim.projectiles = [{ ...baseSlug, id: 723, weaponId: 'tidereel', delivery: 'returning_blade', bladePhase: 'outbound', bladeMaxPierce: 1, pierceLeft: -1, piercedCount: 1, lifeTicks: 2, y: 540, prevY: 540, vy: -120, hitIds: [24] }];
      scene.update(120, 17);
      expect(s.preStepProjectiles[0]!.simPierceLeftTracked).toBe(-1);

      // [P2-3] Consumed pierceLeft=0 preSnap with Base-20 Corpse Shrapnel must NOT let shrapnel hijack refunded budget
      resetCombat();
      s.sim.cardMods.corpseShrapnelMaxHpRatio = 0.5; s.sim.cardMods.corpseShrapnelRadius = 140;
      s.sim.ashers = [makeB3AAsher(31, TURRET_X, 540, 10), makeB3AAsher(32, TURRET_X + 24, 536, 5000), makeB3AAsher(33, TURRET_X, 504, 5000), makeB3AAsher(34, TURRET_X, 468, 5000)];
      s.sim.projectiles = [{ ...baseSlug, id: 731, damage: 40, baseDamage: 40, pierceLeft: 0, hitIds: [] }];
      scene.update(140, 17);
      const p23 = s.terminalExecutionFxPool.filter((e) => e.active);
      expect(p23).toHaveLength(2);
      expect(p23.some((e) => e.refunded && Math.abs(e.x - TURRET_X) < 1 && Math.abs(e.y - 540) <= 22) && p23.some((e) => !e.refunded && Math.abs(e.x - TURRET_X) < 1 && Math.abs(e.y - 468) <= 22)).toBe(true);

      // [P2-4] Q5 !shieldBlockedPierce blocks linear refund on intact slag-aegis (refunded: false); Step 1 preserves live refunded survivor (refunded: true)
      resetCombat();
      s.sim.ashers = [makeB3AAsher(41, TURRET_X, 540, 5000), { ...makeB3AAsher(42, TURRET_X, 504, 5), kind: 'slag-aegis', shield: 5, maxShield: 5, shieldBlocksPierce: true }];
      s.sim.projectiles = [{ ...baseSlug, id: 741, damage: 40, baseDamage: 40, pierceLeft: 1, hitIds: [] }];
      scene.update(160, 17);
      expect(s.sim.projectiles).toHaveLength(0);
      expect(s.terminalExecutionFxPool.filter((e) => e.active).map((e) => e.refunded)).toEqual([false]);
      const rawBaseTerm = Math.max(0, Math.trunc(s.sim.turret.spec.pierce + (em.terminalInitialPierceDelta ?? -1)));
      const baseTerm =
        typeof em.terminalMaxStartingPierceLeft === 'number' && Number.isFinite(em.terminalMaxStartingPierceLeft)
          ? Math.min(rawBaseTerm, Math.max(0, Math.trunc(em.terminalMaxStartingPierceLeft)))
          : rawBaseTerm;
      resetCombat();
      s.sim.ashers = [{ ...makeB3AAsher(43, TURRET_X, 504, 5), kind: 'slag-aegis', shield: 5, maxShield: 5, shieldBlocksPierce: true }];
      s.sim.projectiles = [{ ...baseSlug, id: 742, lifeTicks: 1, prevX: TURRET_X, prevY: 540, x: TURRET_X, y: 480, pierceLeft: 1, piercedCount: 2, terminalRefundsUsed: 1, hitIds: [43] }];
      s.consumeSimEvents([
        mkHit(245, 43, 504, 1, true, 5),
        { type: 'kill', tick: 245, targetId: 43, kind: 'slag-aegis', x: TURRET_X, y: 504, radius: 14, angle: -Math.PI / 2, overkillDamage: 50, isCrit: true, isBoss: false, isSplit: false, reward: 10 },
      ]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active).map((e) => e.refunded)).toEqual([true]);

      // [P2-5] Same-tick fallback includes #22 Redline Governor +pierce (even rapid_stream gets +1, odd excludes +1)
      resetCombat();
      em.hasRedlineGovernor = true; em.redlineGovPierceBonus = 1; s.sim.turret.shotsFired = 1;
      const mY = s.sim.turret.y - 24;
      s.consumeSimEvents([
        { type: 'fire', tick: 250, weaponId: 'ridgebreaker', muzzleX: TURRET_X, muzzleY: mY, angle: -Math.PI / 2, heatRatio: 0.8, inRedline: true, delivery: 'pierce_slug' },
        mkHit(250, 51, mY - 12, baseTerm, true), mkHit(250, 52, mY - 24, baseTerm + 1, true),
      ]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active).map((e) => e.y)).toEqual([mY - 24]);
      const origSpec = s.sim.turret.spec;
      s.sim.turret.spec = { ...origSpec, delivery: 'rapid_stream', pierce: 1 };
      resetCombat(); s.sim.turret.shotsFired = 1; // shotIdx=0 (even) -> initPierce=1
      s.consumeSimEvents([
        { type: 'fire', tick: 251, weaponId: 'ashrain', muzzleX: TURRET_X, muzzleY: mY, angle: -Math.PI / 2, heatRatio: 0.8, inRedline: true, delivery: 'rapid_stream' },
        mkHit(251, 53, mY - 10, 0, true), mkHit(251, 54, mY - 20, 1, true),
      ]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active).map((e) => e.y)).toEqual([mY - 20]);
      resetCombat(); s.sim.turret.shotsFired = 2; // shotIdx=1 (odd) -> initPierce=0
      s.consumeSimEvents([
        { type: 'fire', tick: 252, weaponId: 'ashrain', muzzleX: TURRET_X, muzzleY: mY, angle: -Math.PI / 2, heatRatio: 0.8, inRedline: true, delivery: 'rapid_stream' },
        mkHit(252, 55, mY - 10, 0, true),
      ]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active)).toHaveLength(1);
      s.sim.turret.spec = origSpec; em.hasRedlineGovernor = false;

      // [P3] Same-tick #05 in-place ricochet after non-lethal terminal hit emits non-refunded slash; non-finite coords don't burn bright gate
      resetCombat();
      s.sim.projectiles = [{ ...baseSlug, id: 761, lifeTicks: 1, bouncedCount: 1, isRicochetShot: true, x: TURRET_X, y: 500, prevX: TURRET_X, prevY: 500, pierceLeft: 0, piercedCount: 0, hitIds: [61] }];
      s.consumeSimEvents([mkHit(260, 61, 500, baseTerm, true)]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active && !e.refunded)).toHaveLength(1);
      resetCombat();
      s.consumeSimEvents([
        { type: 'cinderlet_detonate', tick: 261, mineId: 910, x: Number.NaN, y: 350, radiusPx: 48, damage: 30, hitCount: 1 },
        { type: 'trench_spike', tick: 261, x: Number.NaN, y: DEFENSE_LINE_Y, radiusPx: 96, damage: 50, hitCount: 1 },
        mkHit(261, 62, 400, baseTerm, true, 0, Number.NaN),
      ]);
      expect([s.terminalExecutionBrightCooldownMs, s.cinderletDetonateBrightCooldownMs, s.trenchSpikeBrightCooldownMs]).toEqual([0, 0, 0]);
      scene.events.emit('shutdown');
    });
  });

  describe('8. Batch 3B Battlefield FX, Strobe Bright-Gate, Secondary-Hit Isolation & Resets (#25/#32/#45/#46/#53)', () => {
    const expectZeroSlowPath = (gfx: { nanCount: number; arcCalls: number; fillRoundedRectCalls: number; strokeRoundedRectCalls: number; fillPathCalls: number; strokePathCalls: number }): void => {
      expect([gfx.nanCount, gfx.arcCalls, gfx.fillRoundedRectCalls, gfx.strokeRoundedRectCalls, gfx.fillPathCalls, gfx.strokePathCalls]).toEqual([0, 0, 0, 0, 0, 0]);
    };
    const applyB3B = (sim: SimState, id: string): void => {
      for (const eff of BATCH3B_CARD_BY_ID[id]!.ruleHook.effects) applyExpansionCardEffect(sim, eff);
    };
    const makeB3BAsher = (id: number, x: number, y: number, hp: number, overrides: Partial<Asher> = {}): Asher => ({
      id, kind: 'ash-dragger', name: '痂灰蠕者', archetype: 'crawler', x, y, vx: 0, vy: 0,
      radius: 14, hp, maxHp: hp, shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 0,
      contactDamage: 12, reward: 10, isBoss: false, formIndex: 0, hitFlashMs: 0, ...overrides,
    });
    const keepAliveSpawn = () => [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];

    it('renders #25 slag bleed heat band, #32 choke-bore focus cones, and #53 steady shutter with fail-closed hitstop/heat/overheat, reducedMotion & armory suppression', () => {
      const scene = mountScene('?cards=expansion&turret=mawbore');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 100; s.sim.turret.fireCooldown = 999; s.sim.turret.heat = 0; s.sim.turret.overheated = false;
      expect([s.slagContagionFxPool.length, s.shredResonanceFxPool.length, s.emergencyBulkheadFxPool.length]).toEqual([10, 12, 4]);

      const bandPalette = new Set([0x522112, 0x8c3818, 0xf6a64c, 0xf8b054, 0xffd07a, 0xffe49c, 0xf4aa50, 0xf8b458, 0xffdc88, 0xfff0b2]);
      const chokePalette = new Set([0x1b3a58, 0x326a9e, 0x6ab8e2, 0xa8e6ff, 0x7cc8ec, 0xd4f6ff]);
      const bulkheadPalette = new Set([0x5cccb0, 0x9ef7df, 0x242c36]);

      // Baseline render with zero Batch 3B cards
      s.accessibility.flashEnabled = false; s.accessibility.flashIntensity = 0;
      s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      expect(s.worldGfx.triangles.filter((t) => bandPalette.has(t.color))).toHaveLength(0);
      expect(s.worldGfx.triangles.filter((t) => chokePalette.has(t.color))).toHaveLength(0);
      expect(s.worldGfx.triangles.filter((t) => bulkheadPalette.has(t.color))).toHaveLength(0);

      // #25 Slag Bleed Cooler: inactive at heat=0 or ceaseTicks < delayTicks; unstepped renderWorld(1) works when active
      applyB3B(s.sim, 'chassis-slag-bleed-cooler');
      const em = s.sim.expansionMods!;
      const maxHeat = s.sim.turret.spec.maxHeat;
      em.slagBleedActive = true; s.sim.turret.heat = 0;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bandPalette.has(t.color))).toHaveLength(0);
      em.slagBleedActive = false; em.slagBleedCeaseTicks = 2; s.sim.turret.heat = maxHeat * 0.6;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bandPalette.has(t.color))).toHaveLength(0);

      // Active ceaseTicks >= delayTicks -> highway-clipped forge-amber band, Flash-OFF < Flash-ON monotonic
      em.slagBleedCeaseTicks = (em.slagBleedDelayTicks ?? 15) + 2;
      s.sim.turret.heat = maxHeat;
      s.visualTimeMs = 250 / 1.35;
      const bandLums: number[] = [];
      for (const lvl of [{ on: false, fi: 0 }, { on: true, fi: 1 }]) {
        s.accessibility.flashEnabled = lvl.on; s.accessibility.flashIntensity = lvl.fi;
        s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
        const tris = s.worldGfx.triangles.filter((t) => bandPalette.has(t.color));
        expect(tris.length).toBeGreaterThan(20);
        for (const tri of tris) {
          for (const px of [tri.x0, tri.x1, tri.x2]) { expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4); expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4); }
          for (const py of [tri.y0, tri.y1, tri.y2]) { expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4); expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4); }
        }
        bandLums.push(tris.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(bandLums[1]!).toBeGreaterThan(bandLums[0]!);

      // Smooth ramp-up, immediate fail-closed snap to 0 on overheat AND heat===0 even during effDtMs===0 hitstop
      s.sim.turret.fireCooldown = 0;
      s.accessibility.flashEnabled = false; s.accessibility.flashIntensity = 0;
      for (let i = 0; i < 6; i += 1) {
        s.sim.turret.heat = maxHeat * 0.6; em.slagBleedActive = true;
        scene.update(100 + i * 16, 16);
      }
      expect(s.slagBleedBandRatio).toBeGreaterThan(0.2);
      expect(s.slagBleedBandRatio).toBeLessThan(1);
      for (let i = 0; i < 12; i += 1) {
        s.sim.turret.heat = maxHeat * 0.6; em.slagBleedActive = true;
        scene.update(200 + i * 16, 16);
      }
      expect(s.slagBleedBandRatio).toBeCloseTo(1, 4);
      s.sim.turret.overheated = true;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bandPalette.has(t.color))).toHaveLength(0);
      s.hitstopController.trigger('boss_kill');
      scene.update(420, 16); // hitstop effDtMs===0 must still immediately zero slagBleedBandRatio
      expect(s.slagBleedBandRatio).toBe(0);
      s.sim.turret.overheated = false; s.slagBleedBandRatio = 0.9; s.sim.turret.heat = 0;
      scene.update(436, 16); // heat<=0 during hitstop also immediately zeros slagBleedBandRatio
      expect(s.slagBleedBandRatio).toBe(0);
      s.hitstopController.reset();

      // Armory & non-combat suppress #25
      s.slagBleedBandRatio = 1; s.sim.turret.heat = maxHeat * 0.5; em.slagBleedActive = true;
      s.armoryOpen = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bandPalette.has(t.color))).toHaveLength(0);
      s.armoryOpen = false; s.sim.phase = 'upgrade'; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bandPalette.has(t.color))).toHaveLength(0);
      s.sim.phase = 'combat'; em.hasSlagBleedCooler = false; s.slagBleedBandRatio = 0;

      // #32 Choke-Bore Sabot: tight focus cones around turret (y=860 NOT clipped by DEFENSE_LINE_Y), reducedMotion calm, overheat/armory/non-combat suppressed
      applyB3B(s.sim, 'chassis-choke-bore-sabot');
      s.sim.turret.aimAngle = -Math.PI * 0.45;
      s.visualTimeMs = 250 / 1.45;
      const chokeLums: number[] = [];
      for (const lvl of [{ on: false, fi: 0 }, { on: true, fi: 1 }]) {
        s.accessibility.flashEnabled = lvl.on; s.accessibility.flashIntensity = lvl.fi;
        s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
        const tris = s.worldGfx.triangles.filter((t) => chokePalette.has(t.color));
        expect(tris.length).toBeGreaterThan(20);
        expect(tris.some((t) => Math.max(t.y0, t.y1, t.y2) > DEFENSE_LINE_Y)).toBe(true); // rendered around TURRET_Y=860
        for (const tri of tris) {
          for (const py of [tri.y0, tri.y1, tri.y2]) expect(py).toBeLessThanOrEqual(906 + 1e-4);
        }
        chokeLums.push(tris.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(chokeLums[1]!).toBeGreaterThan(chokeLums[0]!);
      expect(s.chokeBoreOptScratch.aimAngle).toBeCloseTo(-Math.PI * 0.45, 5);
      // reducedMotion freezes pulse & calms Flash-ON
      s.prefersReducedMotion = true; s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.chokeBoreOptScratch.flashEnabled).toBe(false);
      expect(s.chokeBoreOptScratch.timeSec).toBe(0);
      s.prefersReducedMotion = false;
      // Overheat, armory & non-combat suppress #32
      s.sim.turret.overheated = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => chokePalette.has(t.color))).toHaveLength(0);
      s.sim.turret.overheated = false; s.armoryOpen = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => chokePalette.has(t.color))).toHaveLength(0);
      s.armoryOpen = false; s.sim.phase = 'intermission'; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => chokePalette.has(t.color))).toHaveLength(0);
      s.sim.phase = 'combat'; em.hasChokeBoreSabot = false;

      // #53 Steady active-invuln bulkhead shutter on worldGfx when bulkheadInvulnTicksLeft > 0
      applyB3B(s.sim, 'survival-emergency-bulkhead');
      em.bulkheadInvulnTicksLeft = 0;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bulkheadPalette.has(t.color))).toHaveLength(0);
      const dur = em.bulkheadInvulnDurationTicks ?? 132;
      em.bulkheadInvulnTicksLeft = Math.floor(dur / 2);
      s.visualTimeMs = 250 / 1.55;
      const bhLums: number[] = [];
      for (const lvl of [{ on: false, fi: 0 }, { on: true, fi: 1 }]) {
        s.accessibility.flashEnabled = lvl.on; s.accessibility.flashIntensity = lvl.fi;
        s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
        const tris = s.worldGfx.triangles.filter((t) => bulkheadPalette.has(t.color));
        expect(tris.length).toBeGreaterThan(20);
        for (const tri of tris) {
          for (const px of [tri.x0, tri.x1, tri.x2]) { expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4); expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4); }
          for (const py of [tri.y0, tri.y1, tri.y2]) { expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4); expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4); }
        }
        bhLums.push(tris.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(bhLums[1]!).toBeGreaterThan(bhLums[0]!);
      expect(s.emergencyBulkheadOptScratch.remainingRatio).toBeCloseTo(0.5, 2);
      s.armoryOpen = true; s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.filter((t) => bulkheadPalette.has(t.color))).toHaveLength(0);
      s.armoryOpen = false;
      scene.events.emit('shutdown');
    });

    it('fires #45 slag_contagion, #46 shred_resonance & #53 emergency_bulkhead from real sim, isolates secondary hits from #33, and skips invalid/0-count events before bright lock', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      const em = getOrCreateExpansionMods(s.sim);
      const resetCombat = () => {
        s.resetExpansionFxPools(); s.hitstopController.reset(); s.preStepProjectileCount = 0;
        s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
        s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
        s.sim.phase = 'combat'; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 999;
      };
      const baseSlug: Projectile = {
        id: 810, weaponId: 'ridgebreaker', x: TURRET_X, y: 500, prevX: TURRET_X, prevY: 500,
        vx: 0, vy: -6000, radius: 6, damage: 50, baseDamage: 50, isCrit: false, inRedline: false,
        pierceLeft: 2, piercedCount: 0, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, delivery: 'pierce_slug',
      };

      // 1. Real stepSim #45 slag_contagion: killing snared target spreads blight & emits slag_contagion; secondary hit does NOT spawn false #33 slash
      resetCombat();
      for (const eff of BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      applyB3B(s.sim, 'ballistics-slag-contagion');
      s.sim.ashers = [
        makeB3BAsher(1, TURRET_X, 460, 10, { snareTicksLeft: 120, snareSpeedMult: 0.7 }),
        makeB3BAsher(2, TURRET_X + 42, 460, 500),
      ];
      s.sim.projectiles = [{ ...baseSlug, id: 811, pierceLeft: 2, hitIds: [] }];
      const ev45 = stepSim(s.sim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      const contagionEv = ev45.find((e) => e.type === 'slag_contagion');
      expect(contagionEv).toBeDefined();
      s.consumeSimEvents(ev45);
      expect(s.slagContagionFxPool[0]!.active && s.slagContagionFxPool[0]!.bright).toBe(true);
      expect(s.slagContagionFxPool[0]!.targetCount).toBe(1);
      expect(s.slagContagionFxPool[0]!.t0x).toBeCloseTo(TURRET_X + 42, 2);
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false);
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.fxGfx.triangles.some((t) => t.color === 0xc8bc3c || t.color === 0xfff48c)).toBe(true);

      // 2. Real stepSim #46 shred_resonance: hitting shielded heavy emits arc_chain(arcSource:'shred_resonance') -> routes ONLY to shredResonanceFxPool (not arcChainFxPool) & blocks false #33
      resetCombat();
      applyB3B(s.sim, 'ballistics-shred-resonance');
      s.sim.cardMods.baseArmorShred = 0.6;
      s.sim.ashers = [
        makeB3BAsher(11, TURRET_X, 460, 500, { shield: 80, maxShield: 80, hardness: 0.5 }),
        makeB3BAsher(12, TURRET_X + 48, 460, 500),
        makeB3BAsher(13, TURRET_X - 48, 460, 500),
      ];
      s.sim.projectiles = [{ ...baseSlug, id: 812, pierceLeft: 2, hitIds: [] }];
      const ev46 = stepSim(s.sim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      const shredArcs = ev46.filter((e) => e.type === 'arc_chain' && e.arcSource === 'shred_resonance');
      expect(shredArcs.length).toBe(2);
      s.consumeSimEvents(ev46);
      expect(s.shredResonanceFxPool.filter((e) => e.active)).toHaveLength(2);
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(false); // strictly separated from generic arc_chain pool
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false);
      // Normal conductor arc_chain still routes to arcChainFxPool (not shredResonanceFxPool)
      s.consumeSimEvents([{ type: 'arc_chain', tick: 210, fromX: 200, fromY: 400, toX: 280, toY: 400, damage: 20, viaPylon: false, arcSource: 'conductor' }]);
      expect(s.arcChainFxPool.some((e) => e.active)).toBe(true);
      expect(s.shredResonanceFxPool.filter((e) => e.active)).toHaveLength(2);

      // Explicit synthetic secondary-hit guard: #45 (eventSpan) & #46 (arc_chain) hits with terminal pierce index must NOT trigger false #33
      resetCombat();
      const termPierce = Math.max(0, Math.trunc(s.sim.turret.spec.pierce + (em.terminalInitialPierceDelta ?? -1)));
      const mkSecHit = (tick: number, id: number, x: number, y: number): SimEvent => ({
        type: 'hit', tick, targetId: id, x, y, damage: 30, isCrit: true, shieldDamage: 0, hpDamage: 30,
        armorMitigated: 0, hardness: 0, piercedCount: termPierce, angle: 0, flashMs: 40,
      });
      s.consumeSimEvents([
        mkSecHit(220, 21, 310, 420),
        { type: 'slag_contagion', tick: 220, x: 250, y: 420, radiusPx: 110, damage: 30, targetCount: 1, chainDepth: 1, t0x: 310, t0y: 420, eventSpan: 1 },
        mkSecHit(220, 22, 330, 400),
        { type: 'arc_chain', tick: 220, fromX: 250, fromY: 400, toX: 330, toY: 400, damage: 30, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 },
      ]);
      expect(s.terminalExecutionFxPool.some((e) => e.active)).toBe(false);

      // 3. Real stepSim #53 emergency_bulkhead: lethal defense breach triggers slam FX on fxGfx (no double-draw on worldGfx), then hands off to steady worldGfx after 480ms
      resetCombat();
      applyB3B(s.sim, 'survival-emergency-bulkhead');
      s.sim.hp = 5;
      s.sim.ashers = [makeB3BAsher(31, TURRET_X, DEFENSE_LINE_Y - 1, 500, { speed: 120, contactDamage: 20 })];
      const ev53 = stepSim(s.sim, { aimX: TURRET_X, aimY: 300, holdFire: true, throttleTier: 1 });
      expect(ev53.some((e) => e.type === 'emergency_bulkhead')).toBe(true);
      expect(s.sim.hp).toBe(1);
      s.consumeSimEvents(ev53);
      expect(s.emergencyBulkheadFxPool[0]!.active && s.emergencyBulkheadFxPool[0]!.bright).toBe(true);
      s.visualTimeMs = 250 / 1.55;
      s.worldGfx.resetStats(); s.fxGfx.resetStats(); s.renderWorld(1);
      expectZeroSlowPath(s.worldGfx); expectZeroSlowPath(s.fxGfx);
      expect(s.fxGfx.triangles.some((t) => t.color === 0x5cccb0 || t.color === 0x9ef7df)).toBe(true);
      expect(s.worldGfx.triangles.some((t) => t.color === 0x5cccb0 || t.color === 0x9ef7df)).toBe(false); // zero double-draw during slam
      // Expire slam pool -> steady worldGfx shutter takes over seamlessly while bulkheadInvulnTicksLeft > 0
      s.emergencyBulkheadFxPool[0]!.active = false;
      s.worldGfx.resetStats(); s.fxGfx.resetStats(); s.renderWorld(1);
      expect(s.worldGfx.triangles.some((t) => t.color === 0x5cccb0 || t.color === 0x9ef7df)).toBe(true);

      // 4. Invalid / 0-count / Q6 intermission invulnTicks:0 events skipped BEFORE bright lock (zero lock burned)
      resetCombat();
      s.consumeSimEvents([
        { type: 'slag_contagion', tick: 250, x: 250, y: 400, radiusPx: 100, damage: 26, targetCount: 0, chainDepth: 1 },
        { type: 'slag_contagion', tick: 250, x: Number.NaN, y: 400, radiusPx: 100, damage: 26, targetCount: 2, chainDepth: 1 },
        { type: 'arc_chain', tick: 250, fromX: 250, fromY: 400, toX: 250, toY: 400, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 },
        { type: 'arc_chain', tick: 250, fromX: Number.NaN, fromY: 400, toX: 300, toY: 400, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 },
        { type: 'arc_chain', tick: 250, fromX: 250, fromY: 400, toX: 300, toY: 400, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: Number.NaN },
        { type: 'emergency_bulkhead', tick: 250, invulnTicks: 0, remainingHp: 1 },
        { type: 'emergency_bulkhead', tick: 250, invulnTicks: Number.NaN, remainingHp: 1 },
      ]);
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([0, 0, 0]);
      expect([s.slagContagionFxPool, s.shredResonanceFxPool, s.emergencyBulkheadFxPool].some((p) => p.some((e) => e.active))).toBe(false);
      // Valid events immediately after skipped invalids still acquire bright === true
      s.consumeSimEvents([
        { type: 'slag_contagion', tick: 251, x: 250, y: 400, radiusPx: 100, damage: 26, targetCount: 1, chainDepth: 1, t0x: 310, t0y: 400 },
        { type: 'arc_chain', tick: 251, fromX: 250, fromY: 400, toX: 320, toY: 420, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 },
        { type: 'emergency_bulkhead', tick: 251, invulnTicks: 132, remainingHp: 1 },
      ]);
      expect([s.slagContagionFxPool[0]!.bright, s.shredResonanceFxPool[0]!.bright, s.emergencyBulkheadFxPool[0]!.bright]).toEqual([true, true, true]);
      scene.events.emit('shutdown');
    });

    it('enforces 340ms alphaScale=0.24 / 1/N strobe throttling, Flash-OFF/ON monotonicity, P3 ray polish, and full 6-site lifecycle reset', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 300; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 999;

      // Single-pool duplicate within same tick -> [true, false]; isolate throttled slot -> alphaScale === 0.24, 0 dark backing, alpha <= 0.112
      const bhEv: SimEvent = { type: 'emergency_bulkhead', tick: 300, invulnTicks: 132, remainingHp: 1 };
      s.consumeSimEvents([bhEv, bhEv]);
      expect([s.emergencyBulkheadFxPool[0]!.bright, s.emergencyBulkheadFxPool[1]!.bright]).toEqual([true, false]);
      expect(s.emergencyBulkheadBrightCooldownMs).toBe(340);
      s.emergencyBulkheadFxPool[0]!.active = false;
      s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.emergencyBulkheadOptScratch.alphaScale).toBeCloseTo(0.24, 6);
      expect(s.fxGfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
      const throtBh = s.fxGfx.triangles.filter((t) => t.color === 0x5cccb0);
      expect(throtBh.length).toBeGreaterThan(0);
      expect(Math.max(...throtBh.map((t) => t.alpha))).toBeLessThanOrEqual(0.112 + 1e-6);

      // Cross-pool < 340ms throttling across #45, #46, #53 -> alphaScale === 0.24 / 3
      s.consumeSimEvents([
        { type: 'slag_contagion', tick: 301, x: ROAD_LEFT + 12, y: 360, radiusPx: 96, damage: 26, targetCount: 2, chainDepth: 1, t0x: ROAD_LEFT + 70, t0y: 350, t1x: ROAD_LEFT + 50, t1y: 410 },
        { type: 'arc_chain', tick: 301, fromX: ROAD_RIGHT - 14, fromY: TOP_ENGAGE_Y + 12, toX: ROAD_RIGHT - 84, toY: TOP_ENGAGE_Y + 48, damage: 24, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.8 },
      ]);
      expect([s.slagContagionFxPool[0]!.bright, s.shredResonanceFxPool[0]!.bright]).toEqual([false, false]);
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.emergencyBulkheadOptScratch.alphaScale).toBeCloseTo(0.24 / 3, 6);
      expect(s.slagContagionOptScratch.alphaScale).toBeCloseTo(0.24 / 3, 6);
      expect(s.shredResonanceOptScratch.alphaScale).toBeCloseTo(0.24 / 3, 6);

      // Bright Flash-OFF -> Flash-ON monotonicity + strict highway clip + armory suppression
      const b3bColors = new Set([0xc8bc3c, 0xfff48c, 0xb8c644, 0xeaff98, 0xc8ae3c, 0xd4bc48, 0xfff8c8, 0xd6be50, 0xfffce0, 0x5cccb0, 0x9ef7df, 0xe8a648, 0xffdf86]);
      s.resetExpansionFxPools();
      s.visualTimeMs = 250 / 1.55;
      s.consumeSimEvents([
        { type: 'slag_contagion', tick: 400, x: ROAD_LEFT + 8, y: 360, radiusPx: 96, damage: 26, targetCount: 2, chainDepth: 1, t0x: ROAD_LEFT + 64, t0y: 340, t1x: ROAD_LEFT + 44, t1y: 420 },
        { type: 'arc_chain', tick: 400, fromX: ROAD_RIGHT - 8, fromY: TOP_ENGAGE_Y + 10, toX: ROAD_RIGHT - 72, toY: TOP_ENGAGE_Y + 54, damage: 24, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.8 },
        { type: 'emergency_bulkhead', tick: 400, invulnTicks: 132, remainingHp: 1 },
      ]);
      const lums: number[] = [];
      for (const lvl of [{ on: false, fi: 0 }, { on: true, fi: 1 }]) {
        s.accessibility.flashEnabled = lvl.on; s.accessibility.flashIntensity = lvl.fi;
        s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
        const tris = s.fxGfx.triangles.filter((t) => b3bColors.has(t.color));
        expect(tris.length).toBeGreaterThan(60);
        for (const tri of tris) {
          for (const px of [tri.x0, tri.x1, tri.x2]) { expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4); expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4); }
          for (const py of [tri.y0, tri.y1, tri.y2]) { expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4); expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4); }
        }
        lums.push(tris.reduce((acc, t) => acc + computeRelativeLuminance(t.color) * t.alpha, 0));
      }
      expect(lums[1]!).toBeGreaterThan(lums[0]!);
      s.armoryOpen = true; s.fxGfx.resetStats(); s.renderWorld(1);
      expect(s.fxGfx.triangles.filter((t) => b3bColors.has(t.color))).toHaveLength(0);
      s.armoryOpen = false;

      // Batch 3A P3 symmetry polish: explicit same-tick matched turret ray still triggers #33 slash despite unrelated turret_hit in same tick
      s.resetExpansionFxPools();
      for (const eff of BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      const em = s.sim.expansionMods!;
      const termPierce = Math.max(0, Math.trunc(s.sim.turret.spec.pierce + (em.terminalInitialPierceDelta ?? -1)));
      const mY = s.sim.turret.y - 24;
      s.consumeSimEvents([
        { type: 'turret_hit', tick: 410, targetId: 80, damage: 10, remainingHp: 90, sourceX: ROAD_LEFT + 30, sourceY: DEFENSE_LINE_Y, attackKind: 'melee' },
        { type: 'fire', tick: 410, weaponId: 'ridgebreaker', muzzleX: TURRET_X, muzzleY: mY, angle: -Math.PI / 2, heatRatio: 0.2, inRedline: false, delivery: 'pierce_slug' },
        { type: 'hit', tick: 410, targetId: 77, x: TURRET_X, y: mY - 18, damage: 50, isCrit: true, shieldDamage: 0, hpDamage: 50, armorMitigated: 0, hardness: 0, piercedCount: termPierce, angle: -Math.PI / 2, flashMs: 40 },
      ]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active)).toHaveLength(1);

      // Overflow capacity stays fixed & cooldown decays > 340ms to re-arm bright + full 6-site lifecycle reset
      s.resetExpansionFxPools(); s.hitstopController.reset();
      for (let k = 0; k < 20; k += 1) {
        s.consumeSimEvents([
          { type: 'slag_contagion', tick: 420 + k, x: 240, y: 360, radiusPx: 90, damage: 26, targetCount: 1, chainDepth: 1 },
          { type: 'arc_chain', tick: 420 + k, fromX: 240, fromY: 360, toX: 300, toY: 360, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 },
          { type: 'emergency_bulkhead', tick: 420 + k, invulnTicks: 132, remainingHp: 1 },
        ]);
      }
      expect([s.slagContagionFxPool.length, s.shredResonanceFxPool.length, s.emergencyBulkheadFxPool.length]).toEqual([10, 12, 4]);
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([340, 340, 340]);
      for (let i = 0; i < 24; i += 1) scene.update(500 + i * 16, 16); // > 340ms decays bright cooldowns
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([0, 0, 0]);
      s.consumeSimEvents([{ type: 'slag_contagion', tick: 500, x: 240, y: 360, radiusPx: 90, damage: 26, targetCount: 1, chainDepth: 1 }]);
      expect(s.slagContagionFxPool.some((e) => e.active && e.bright)).toBe(true);
      s.slagBleedBandRatio = 0.8; s.slagBleedBandStepped = true;
      s.enterUpgradePhase();
      expect([s.slagContagionFxPool, s.shredResonanceFxPool, s.emergencyBulkheadFxPool].some((p) => p.some((e) => e.active))).toBe(false);
      // [R68-P1-1] enterUpgradePhase preserves active 340ms strobe cooldown while clearing slagBleedBandRatio & active FX entries
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs, s.slagBleedBandRatio]).toEqual([340, 0, 0, 0]);
      s.resetExpansionFxPools();
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([0, 0, 0]);
      s.sim.phase = 'combat'; s.slagBleedBandRatio = 0.6;
      s.consumeSimEvents([{ type: 'arc_chain', tick: 510, fromX: 240, fromY: 360, toX: 300, toY: 360, damage: 20, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.6 }]);
      s.freezeEndPhaseVisuals('victory');
      expect(s.shredResonanceFxPool.some((e) => e.active)).toBe(false);
      expect([s.shredResonanceBrightCooldownMs, s.slagBleedBandRatio]).toEqual([340, 0]);
      s.resetExpansionFxPools();
      s.sim.phase = 'combat'; s.slagBleedBandRatio = 0.7;
      s.consumeSimEvents([{ type: 'emergency_bulkhead', tick: 520, invulnTicks: 132, remainingHp: 1 }]);
      s.startNewRun(4040);
      expect([s.slagContagionFxPool, s.shredResonanceFxPool, s.emergencyBulkheadFxPool].some((p) => p.some((e) => e.active))).toBe(false);
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs, s.slagBleedBandRatio]).toEqual([0, 0, 340, 0]);
      scene.events.emit('shutdown');
      expect([s.slagContagionBrightCooldownMs, s.shredResonanceBrightCooldownMs, s.emergencyBulkheadBrightCooldownMs]).toEqual([0, 0, 0]);
      expect([s.slagContagionFxPool.length, s.shredResonanceFxPool.length, s.emergencyBulkheadFxPool.length]).toEqual([0, 0, 0]);
    });

    it('[Q7] aligns TRENCH_SPIKE_DEFAULT_RADIUS_PX to 160u (120px), counts throttled #53 bulkhead FX while remainingMs > 0, and closes R78-D1 (#33 tracking) & R78-D3 (#26/#59 reducedMotion)', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 400; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 0;

      // 1. TRENCH_SPIKE_DEFAULT_RADIUS_PX fallback = 160 * ROAD_TO_WORLD_SCALE (120px)
      s.consumeSimEvents([{ type: 'trench_spike', tick: 401, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 0, damage: 36, hitCount: 1 }]);
      expect(s.trenchSpikeFxPool[0]!.active).toBe(true);
      expect(s.trenchSpikeFxPool[0]!.radiusPx).toBeCloseTo(160 * ROAD_TO_WORLD_SCALE, 3);

      // 2. countThrottledExpansionPoolFx counts throttled #53 bulkhead FX even when remainingMs/lifeMs <= 0.01 (as long as remainingMs > 0)
      s.resetExpansionFxPools();
      const bhEv: SimEvent = { type: 'emergency_bulkhead', tick: 402, invulnTicks: 132, remainingHp: 1 };
      s.consumeSimEvents([bhEv, bhEv]);
      s.emergencyBulkheadFxPool[0]!.active = false;
      const throtEntry = s.emergencyBulkheadFxPool[1]!;
      expect(throtEntry.active && !throtEntry.bright).toBe(true);
      throtEntry.remainingMs = 2; // 2 / 480 = 0.00417 <= 0.01, still active & drawn via liveLeft/liveDur!
      s.consumeSimEvents([{ type: 'slag_contagion', tick: 403, x: 240, y: 360, radiusPx: 90, damage: 26, targetCount: 1, chainDepth: 1, t0x: 300, t0y: 360 }]);
      expect(s.slagContagionFxPool[0]!.active && !s.slagContagionFxPool[0]!.bright).toBe(true);
      s.fxGfx.resetStats(); s.renderWorld(1);
      // Both throttled #53 (remainingMs=2 > 0) AND throttled #45 must be counted -> alphaScale === 0.24 / 2!
      expect(s.emergencyBulkheadOptScratch.alphaScale).toBeCloseTo(0.24 / 2, 6);
      expect(s.slagContagionOptScratch.alphaScale).toBeCloseTo(0.24 / 2, 6);

      // 3. [R78-D1a] #33 + #38/#42 same-tick secondary-hit kill skips secondary hit in forward scan -> refunded=true & preserves subsequent refunded terminal slash!
      s.resetExpansionFxPools(); s.hitstopController.reset(); s.preStepProjectileCount = 0;
      const em = getOrCreateExpansionMods(s.sim);
      for (const eff of BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      for (const eff of EXPANSION_CARD_BY_ID['ballistics-resonance-crater']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      em.resonanceAnchorX = TURRET_X; em.resonanceAnchorY = 540; em.resonanceAnchorStacks = 2; em.resonanceAnchorExpireTick = s.sim.tick + 120; em.resonanceCooldownTicks = 0;
      s.sim.ashers = [
        makeB3BAsher(781, TURRET_X, 540, 120), // primary terminal hit leaves it alive, #38 crater secondary hit kills it -> sim refunds +2 pierce!
        makeB3BAsher(782, TURRET_X, 504, 5000),
        makeB3BAsher(783, TURRET_X, 468, 5000),
      ];
      const r78Slug: Projectile = {
        id: 7810, weaponId: 'ridgebreaker', x: TURRET_X, y: 556, prevX: TURRET_X, prevY: 556,
        vx: 0, vy: -6000, radius: 6, damage: 30, baseDamage: 30, isCrit: false, inRedline: false,
        pierceLeft: 0, piercedCount: 0, bouncesLeft: 0, bouncedCount: 0, hitIds: [], lifeTicks: 2, delivery: 'pierce_slug',
      };
      s.sim.projectiles = [r78Slug];
      s.sim.turret.fireCooldown = 999;
      scene.update(600, 17);
      const r78Slashes = s.terminalExecutionFxPool.filter((e) => e.active);
      expect(r78Slashes.length, 'R78-D1a: secondary-hit kill must refund and keep 2nd terminal slash').toBe(2);
      expect(r78Slashes.some((e) => e.refunded === true)).toBe(true);
      expect(r78Slashes.some((e) => e.refunded === false)).toBe(true);
      em.hasResonanceCrater = false;

      // 4. [R78-D1b] Same-tick #05 ricochet honors (!critRequired || ev.isCrit), blocks shield-blocked & non-terminal piercedCount hits
      const rawBaseTerm = Math.max(0, Math.trunc(s.sim.turret.spec.pierce + (em.terminalInitialPierceDelta ?? -1)));
      const baseTerm =
        typeof em.terminalMaxStartingPierceLeft === 'number' && Number.isFinite(em.terminalMaxStartingPierceLeft)
          ? Math.min(rawBaseTerm, Math.max(0, Math.trunc(em.terminalMaxStartingPierceLeft)))
          : rawBaseTerm;
      const mkTermHit = (tick: number, targetId: number, y: number, piercedCount: number, isCrit: boolean, shieldDamage = 0): SimEvent => ({
        type: 'hit', tick, targetId, x: TURRET_X, y, damage: 40, isCrit, shieldDamage, hpDamage: shieldDamage > 0 ? 5 : 40,
        armorMitigated: 0, hardness: 0, piercedCount, angle: -Math.PI / 2, flashMs: 40,
      });
      // (a) 0-crit forced (#59 weldCritChanceOverride=0) genuine terminal same-tick ricochet MUST emit non-refunded slash
      s.resetExpansionFxPools(); s.preStepProjectileCount = 0; s.sim.ashers = [];
      em.hasWeldDroneBay = true; em.weldCritChanceOverride = 0;
      s.sim.projectiles = [{ ...r78Slug, id: 7811, lifeTicks: 1, bouncedCount: 1, isRicochetShot: true, x: TURRET_X, y: 500, prevX: TURRET_X, prevY: 500, pierceLeft: 0, piercedCount: 0, hitIds: [785] }];
      s.consumeSimEvents([mkTermHit(410, 785, 500, baseTerm, false)]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active && !e.refunded), 'R78-D1b: 0-crit terminal same-tick ricochet must fire').toHaveLength(1);
      em.hasWeldDroneBay = false; em.weldCritChanceOverride = undefined;

      // (b) Non-terminal hit (piercedCount=0 < baseTerm=5) with isCrit=true OR blockedShieldHit on slag-aegis MUST NOT emit false slash
      s.resetExpansionFxPools(); s.preStepProjectileCount = 0;
      s.sim.ashers = [{ ...makeB3BAsher(786, TURRET_X, 500, 100), kind: 'slag-aegis', shield: 100, maxShield: 100, shieldBlocksPierce: true }];
      s.sim.projectiles = [{ ...r78Slug, id: 7812, lifeTicks: 1, bouncedCount: 1, isRicochetShot: true, x: TURRET_X, y: 500, prevX: TURRET_X, prevY: 500, pierceLeft: 0, piercedCount: 0, hitIds: [786] }];
      s.consumeSimEvents([mkTermHit(411, 786, 500, 0, true, 20)]);
      expect(s.terminalExecutionFxPool.some((e) => e.active), 'R78-D1b: non-terminal shield-blocked ricochet must NOT fire false slash').toBe(false);

      // (c) Non-terminal hit (piercedCount=0 < baseTerm=5) with isCrit=true on unshielded target before terminal ricochet MUST NOT emit false slash
      s.resetExpansionFxPools(); s.preStepProjectileCount = 0; s.sim.ashers = [makeB3BAsher(787, TURRET_X, 540, 500), makeB3BAsher(788, TURRET_X, 500, 500)];
      s.sim.projectiles = [{ ...r78Slug, id: 7813, lifeTicks: 1, bouncedCount: 1, isRicochetShot: true, x: TURRET_X, y: 500, prevX: TURRET_X, prevY: 500, pierceLeft: 0, piercedCount: 0, hitIds: [787, 788] }];
      s.consumeSimEvents([mkTermHit(412, 787, 540, 0, true), mkTermHit(412, 788, 500, baseTerm, true)]);
      expect(s.terminalExecutionFxPool.filter((e) => e.active).map((e) => e.y), 'R78-D1b: only baseTerm hit emits slash').toEqual([500]);

      // 5. [R78-D3] #26 cryo halo & #59 weld drone reducedMotion gating matches Batch 3B (#25/#32/#53)
      s.resetExpansionFxPools(); s.sim.ashers = []; s.sim.projectiles = [];
      for (const eff of BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      for (const eff of BATCH3A_CARD_BY_ID['survival-weld-drone-bay']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.2;
      s.cryoInversionHaloRatio = 1; s.weldDroneLeftPulseMs = 300; s.weldDroneRightPulseMs = 300;
      s.visualTimeMs = 1234;
      s.prefersReducedMotion = true; s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.cryoInversionOptScratch.timeSec).toBe(0);
      expect(s.cryoInversionOptScratch.flashEnabled).toBe(false);
      expect(s.cryoInversionOptScratch.flashIntensity).toBe(0);
      expect(s.weldDroneOptScratch.timeSec).toBe(0);
      expect(s.weldDroneOptScratch.flashEnabled).toBe(false);
      expect(s.weldDroneOptScratch.flashIntensity).toBe(0);
      expect(s.weldDroneOptScratch.weldPulse).toBe(0);
      s.prefersReducedMotion = false;
      scene.events.emit('shutdown');
    });

    it('[Q7 R2 #1a] emits terminal slash (refunded=false) for genuine terminal same-tick ricochet on tower-shielded slag-aegis while blocking non-terminal bounce', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 500; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 0;
      const em = getOrCreateExpansionMods(s.sim);
      for (const eff of BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!.ruleHook.effects) applyExpansionCardEffect(s.sim, eff);
      const rawBaseTerm = Math.max(0, Math.trunc(s.sim.turret.spec.pierce + (em.terminalInitialPierceDelta ?? -1)));
      const baseTerm =
        typeof em.terminalMaxStartingPierceLeft === 'number' && Number.isFinite(em.terminalMaxStartingPierceLeft)
          ? Math.min(rawBaseTerm, Math.max(0, Math.trunc(em.terminalMaxStartingPierceLeft)))
          : rawBaseTerm; // 6 - 1 = 5
      const mkHit = (tick: number, targetId: number, x: number, y: number, piercedCount: number, isCrit: boolean, shieldDamage = 0): SimEvent => ({
        type: 'hit', tick, targetId, x, y, damage: 40, isCrit, shieldDamage, hpDamage: shieldDamage > 0 ? 5 : 40,
        armorMitigated: 0, hardness: 0, piercedCount, angle: -Math.PI / 2, flashMs: 40,
      });
      const baseRicochetProj: Projectile = {
        id: 7901, weaponId: 'ridgebreaker', x: TURRET_X, y: 500, prevX: TURRET_X, prevY: 500,
        vx: 0, vy: -1200, radius: 6, damage: 40, baseDamage: 40, isCrit: true, inRedline: false,
        pierceLeft: 0, piercedCount: 0, bouncesLeft: 0, bouncedCount: 1, isRicochetShot: true,
        hitIds: [7911], lifeTicks: 1, delivery: 'pierce_slug', terminalRefundsUsed: 1,
      };
      s.resetExpansionFxPools(); s.preStepProjectileCount = 0;
      s.sim.ashers = [{ ...makeB3BAsher(7911, TURRET_X, 500, 100), kind: 'slag-aegis', shield: 100, maxShield: 100, shieldBlocksPierce: true }];
      s.sim.projectiles = [baseRicochetProj];
      // Terminal hit (piercedCount === baseTerm) on shielded slag-aegis (even with kill + terminalRefundsUsed=1): MUST emit terminal slash with refunded=false!
      s.consumeSimEvents([
        mkHit(501, 7911, TURRET_X, 500, baseTerm, true, 24),
        { type: 'kill', tick: 501, targetId: 7911, x: TURRET_X, y: 500, reward: 20, radius: 16, kind: 'slag-aegis', angle: -Math.PI / 2, overkillDamage: 0, isCrit: true, isBoss: false, isSplit: false },
      ]);
      const termShieldSlashes = s.terminalExecutionFxPool.filter((e) => e.active);
      expect(termShieldSlashes, 'Q7 R2 #1a: genuine terminal same-tick ricochet on shielded slag-aegis must emit slash').toHaveLength(1);
      expect(termShieldSlashes[0]!.refunded, 'Q7 R2 #1a: tower-shielded terminal hit must force refunded=false').toBe(false);

      // Non-terminal hit (piercedCount = 0 < baseTerm) on shielded slag-aegis: MUST emit 0 slashes!
      s.resetExpansionFxPools(); s.preStepProjectileCount = 0;
      s.sim.ashers = [{ ...makeB3BAsher(7912, TURRET_X, 500, 100), kind: 'slag-aegis', shield: 100, maxShield: 100, shieldBlocksPierce: true }];
      s.sim.projectiles = [{ ...baseRicochetProj, id: 7902, hitIds: [7912], terminalRefundsUsed: 0 }];
      s.consumeSimEvents([mkHit(502, 7912, TURRET_X, 500, 0, true, 24)]);
      expect(s.terminalExecutionFxPool.some((e) => e.active), 'Q7 R2 #1a: non-terminal slag-aegis bounce must emit 0 slashes').toBe(false);
      scene.events.emit('shutdown');
    });

    it('[Q7 R2 #1b] populates matchedTurretRayIdx in Step 1 for same-tick ricochet rays (#22 rapid_stream odd/even shotIdx parity)', () => {
      const rapidScene = mountScene('?cards=expansion&turret=ashrain');
      const rs = asInternals(rapidScene);
      rs.sim.ashers = []; rs.sim.projectiles = []; rs.sim.deployables = []; rs.sim.burnZones = []; rs.sim.cinderlets = [];
      rs.sim.tideState.totalToSpawn = 999; rs.sim.tideState.pendingSpawns = keepAliveSpawn();
      rs.sim.phase = 'combat'; rs.sim.tick = 520; rs.sim.turret.overheated = false;
      rs.sim.turret.spec = { ...rs.sim.turret.spec, pierce: 1 }; // with #33 (-1): odd shot => 0 pierce, even shot in redline (+1 from #22) => 1 pierce!
      rs.sim.turret.heat = rs.sim.turret.spec.maxHeat * 0.78; rs.sim.turret.inRedlineZone = true;
      for (const eff of EXPANSION_CARD_BY_ID['chassis-redline-governor']!.ruleHook.effects) applyExpansionCardEffect(rs.sim, eff);
      for (const eff of BATCH3A_CARD_BY_ID['ballistics-terminal-execution']!.ruleHook.effects) applyExpansionCardEffect(rs.sim, eff);
      const muzzleY = TURRET_Y - TURRET_MUZZLE_LENGTH;
      const bounceY = muzzleY - 50; // fwd = 50px <= 96px, perp = 0px < 18px!
      const mkFire = (tick: number, angle: number, muzzleX: number): SimEvent => ({
        type: 'fire', tick, weaponId: 'ashrain', angle, muzzleX, muzzleY, heatRatio: 0.78, inRedline: true, delivery: 'rapid_stream',
      });
      const mkHit = (tick: number, targetId: number, x: number, y: number, piercedCount: number, isCrit: boolean): SimEvent => ({
        type: 'hit', tick, targetId, x, y, damage: 18, isCrit, shieldDamage: 0, hpDamage: 18,
        armorMitigated: 0, hardness: 0, piercedCount, angle: -Math.PI / 2, flashMs: 40,
      });

      // Capture out.matchedTurretRayIdx right on resolveHitProjectileRedline return (before consumeSimEvents's trailing clearPreStepProjectiles reset)
      let observedRayIdx = -99;
      const origResolve = rs.resolveHitProjectileRedline.bind(rs);
      rs.resolveHitProjectileRedline = (targetId, hitX, hitY, piercedCount, isShieldBlockTarget, hitAngle) => {
        const res = origResolve(targetId, hitX, hitY, piercedCount, isShieldBlockTarget, hitAngle);
        observedRayIdx = rs.hitProjMatchScratch.matchedTurretRayIdx;
        return res;
      };

      // Parity Case 1: 2 same-tick redline fires (shotIdx 0 EVEN -> piercePerProj=1; shotIdx 1 ODD -> piercePerProj=0; shotsFired=2).
      // Fallback (matchedTurretRayIdx=-1) reads shotIdx=1 (ODD -> expectedInitPierce=0) and would drop ray 0's piercedCount=1 terminal hit!
      rs.resetExpansionFxPools(); rs.preStepProjectileCount = 0; observedRayIdx = -99;
      rs.sim.turret.shotsFired = 2;
      rs.sim.ashers = [makeB3BAsher(7921, TURRET_X, bounceY, 500)];
      rs.sim.projectiles = [{
        id: 7920, weaponId: 'ashrain', x: TURRET_X, y: bounceY, prevX: TURRET_X, prevY: bounceY,
        vx: 0, vy: -900, radius: 4, damage: 18, baseDamage: 18, isCrit: true, inRedline: true,
        pierceLeft: 0, piercedCount: 1, bouncesLeft: 0, bouncedCount: 1, isRicochetShot: true,
        hitIds: [7921], lifeTicks: 1, delivery: 'rapid_stream',
      }];
      rs.consumeSimEvents([
        mkFire(521, -Math.PI / 2, TURRET_X),
        mkFire(521, -Math.PI / 2 + 0.5, TURRET_X + 24),
        mkHit(521, 7921, TURRET_X, bounceY, 1, true),
      ]);
      expect(observedRayIdx, 'Q7 R2 #1b: matchedTurretRayIdx must match ray 0 (even shot)').toBe(0);
      expect(rs.terminalExecutionFxPool.filter((e) => e.active), 'Q7 R2 #1b: even shot ray 0 terminal hit at piercedCount=1 must emit slash').toHaveLength(1);

      // Parity Case 2: 2 same-tick redline fires (shotIdx 1 ODD -> piercePerProj=0; shotIdx 2 EVEN -> piercePerProj=1; shotsFired=3).
      // Fallback reads shotIdx=2 (EVEN -> expectedInitPierce=1) and would drop ray 0's piercedCount=0 terminal hit!
      rs.resetExpansionFxPools(); rs.preStepProjectileCount = 0; observedRayIdx = -99;
      rs.sim.turret.shotsFired = 3;
      rs.sim.ashers = [makeB3BAsher(7922, TURRET_X, bounceY, 500)];
      rs.sim.projectiles = [{
        id: 7925, weaponId: 'ashrain', x: TURRET_X, y: bounceY, prevX: TURRET_X, prevY: bounceY,
        vx: 0, vy: -900, radius: 4, damage: 18, baseDamage: 18, isCrit: true, inRedline: true,
        pierceLeft: 0, piercedCount: 0, bouncesLeft: 0, bouncedCount: 1, isRicochetShot: true,
        hitIds: [7922], lifeTicks: 1, delivery: 'rapid_stream',
      }];
      rs.consumeSimEvents([
        mkFire(522, -Math.PI / 2, TURRET_X),
        mkFire(522, -Math.PI / 2 + 0.5, TURRET_X + 24),
        mkHit(522, 7922, TURRET_X, bounceY, 0, true),
      ]);
      expect(observedRayIdx, 'Q7 R2 #1b: matchedTurretRayIdx must match ray 0 (odd shot)').toBe(0);
      expect(rs.terminalExecutionFxPool.filter((e) => e.active), 'Q7 R2 #1b: odd shot ray 0 terminal hit at piercedCount=0 must emit slash').toHaveLength(1);
      rapidScene.events.emit('shutdown');
    });

    it('[Q7 R2 #4] aligns HUD computeEffectiveNetHeatPerSec & sampleReticleChamberMetrics with #53 1.25x window and #53+#03 2.50x cap', () => {
      const hudScene = mountScene('?cards=all&turret=ridgebreaker');
      const hs = asInternals(hudScene);
      hs.sim.phase = 'combat'; hs.sim.turret.overheated = false; hs.sim.turret.throttleTier = 1;
      hs.sim.turret.heat = 0; hs.sim.turret.fireCooldown = 0.2;
      const spec = hs.sim.turret.spec;
      const tier1 = getThrottleTierSpec(1);

      // Baseline 20-card (#03 only, no #53) at 50% HP: bit-identical to (1 + 5 * 0.13) = 1.65x
      hs.sim.tide = 5;
      hs.sim.maxHp = 100; hs.sim.hp = 50;
      expect(applyUpgradeCard(hs.sim, 'survival-redline-adrenaline')).toBe(true);
      const fr03Only = spec.fireRate * tier1.fireRateMult * (1 + 5 * hs.sim.cardMods.missingHpFireRatePer10Pct);
      const hps03Only = spec.heatPerShot * tier1.heatPerShotMult * (1 + 5 * hs.sim.cardMods.missingHpHeatPer10Pct);
      expect(hs.sampleReticleChamberMetrics().effectiveFireRate).toBeCloseTo(fr03Only, 6);
      expect(hs.computeEffectiveNetHeatPerSec()).toBeCloseTo(fr03Only * hps03Only - spec.coolRate, 6);

      // Pure #53 active invuln window at full HP (no #03): exact 1.25x fireRate in BOTH reticle & HUD thermal trend!
      const pure53Scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const p53 = asInternals(pure53Scene);
      p53.sim.phase = 'combat'; p53.sim.turret.overheated = false; p53.sim.turret.throttleTier = 1;
      p53.sim.turret.heat = 0; p53.sim.turret.fireCooldown = 0.2;
      for (const eff of BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']!.ruleHook.effects) applyExpansionCardEffect(p53.sim, eff);
      p53.sim.hp = p53.sim.maxHp;
      p53.sim.expansionMods!.bulkheadInvulnTicksLeft = 100;
      p53.sim.expansionMods!.bulkheadCoolPenaltyActive = false;
      const p53Spec = p53.sim.turret.spec;
      const expected53Fr = p53Spec.fireRate * tier1.fireRateMult * 1.25;
      const expected53Net = expected53Fr * (p53Spec.heatPerShot * tier1.heatPerShotMult) - p53Spec.coolRate;
      expect(p53.sampleReticleChamberMetrics().effectiveFireRate, 'Q7 R2 #4: reticle must reflect #53 1.25x window').toBeCloseTo(expected53Fr, 6);
      expect(p53.computeEffectiveNetHeatPerSec(), 'Q7 R2 #4: HUD heat trend must reflect #53 1.25x window').toBeCloseTo(expected53Net, 6);
      pure53Scene.events.emit('shutdown');

      // Stacked #53 + #03 at 1 HP during invuln window (uncapped 2.2847 * 1.25 = 2.8559 > 2.50): MUST cap at exact 2.50x!
      for (const eff of BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']!.ruleHook.effects) applyExpansionCardEffect(hs.sim, eff);
      hs.sim.hp = 1;
      hs.sim.expansionMods!.bulkheadInvulnTicksLeft = 100;
      hs.sim.expansionMods!.bulkheadCoolPenaltyActive = true;
      const missingTenAt1Hp = ((hs.sim.maxHp - 1) / hs.sim.maxHp) * 10;
      const expectedCapFr = spec.fireRate * tier1.fireRateMult * 2.5;
      const expectedCapHps = spec.heatPerShot * tier1.heatPerShotMult * (1 + missingTenAt1Hp * hs.sim.cardMods.missingHpHeatPer10Pct);
      const expectedCapCool = spec.coolRate * (hs.sim.expansionMods!.bulkheadPostTriggerCoolMult ?? 0.65);
      expect(hs.sampleReticleChamberMetrics().effectiveFireRate, 'Q7 R2 #4: reticle must cap #53+#03 at 2.50x').toBeCloseTo(expectedCapFr, 6);
      expect(hs.computeEffectiveNetHeatPerSec(), 'Q7 R2 #4: HUD heat trend must cap #53+#03 at 2.50x').toBeCloseTo(expectedCapFr * expectedCapHps - expectedCapCool, 6);
      hudScene.events.emit('shutdown');
    });

    it('[Q8 · R81-D4] gates Batch 3B transient pools on !reducedMotion and keeps throttled #53 dim across 480ms slam->steady handoff', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 600; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 999;

      // 1. Under reducedMotion=true + flashEnabled=true, bright entries in all 3 Batch 3B transient pools must suppress bright flash
      s.resetExpansionFxPools();
      s.consumeSimEvents([
        { type: 'slag_contagion', tick: 601, x: 250, y: 380, radiusPx: 96, damage: 26, targetCount: 1, chainDepth: 1, t0x: 310, t0y: 380 },
        { type: 'arc_chain', tick: 601, fromX: 250, fromY: 380, toX: 320, toY: 420, damage: 24, viaPylon: false, arcSource: 'shred_resonance', shredRatio: 0.7 },
        { type: 'emergency_bulkhead', tick: 601, invulnTicks: 132, remainingHp: 1 },
      ]);
      expect([s.slagContagionFxPool[0]!.bright, s.shredResonanceFxPool[0]!.bright, s.emergencyBulkheadFxPool[0]!.bright]).toEqual([true, true, true]);
      s.prefersReducedMotion = true; s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.slagContagionOptScratch.flashEnabled).toBe(false);
      expect(s.slagContagionOptScratch.flashIntensity).toBe(0);
      expect(s.shredResonanceOptScratch.flashEnabled).toBe(false);
      expect(s.shredResonanceOptScratch.flashIntensity).toBe(0);
      expect(s.emergencyBulkheadOptScratch.flashEnabled).toBe(false);
      expect(s.emergencyBulkheadOptScratch.flashIntensity).toBe(0);
      s.prefersReducedMotion = false;

      // 2. Throttled #53 (spawned under active 340ms bright lock) hands off at t >= 480ms to steady worldGfx with flashEnabled=false & alphaScale=0.24
      s.resetExpansionFxPools();
      applyB3B(s.sim, 'survival-emergency-bulkhead');
      s.sim.expansionMods!.bulkheadInvulnTicksLeft = 132;
      s.sim.expansionMods!.bulkheadInvulnDurationTicks = 132;
      s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      // Open global 340ms strobe lock via #45, then trigger #53 on next tick -> #53 slam is throttled (bright === false)
      s.consumeSimEvents([{ type: 'slag_contagion', tick: 610, x: 250, y: 380, radiusPx: 96, damage: 26, targetCount: 1, chainDepth: 1, t0x: 310, t0y: 380 }]);
      s.consumeSimEvents([{ type: 'emergency_bulkhead', tick: 611, invulnTicks: 132, remainingHp: 1 }]);
      expect(s.emergencyBulkheadFxPool[0]!.active && !s.emergencyBulkheadFxPool[0]!.bright).toBe(true);
      // Advance > 480ms via scene.update while bulkhead invuln stays active -> slam expires, steady worldGfx takes over
      for (let i = 0; i < 35; i += 1) {
        s.sim.expansionMods!.bulkheadInvulnTicksLeft = 80;
        scene.update(1000 + i * 16, 16);
      }
      expect(s.emergencyBulkheadFxPool.some((e) => e.active)).toBe(false);
      s.worldGfx.resetStats(); s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      expect(s.emergencyBulkheadOptScratch.flashEnabled).toBe(false);
      expect(s.emergencyBulkheadOptScratch.flashIntensity).toBe(0);
      expect(s.emergencyBulkheadOptScratch.alphaScale).toBeCloseTo(0.24, 6);

      // 3. Once bulkheadInvulnTicksLeft hits 0, steady bright resets cleanly to true for future unthrottled/direct-sim steady rendering
      s.sim.expansionMods!.bulkheadInvulnTicksLeft = 0;
      scene.update(2000, 16);
      s.sim.expansionMods!.bulkheadInvulnTicksLeft = 66;
      s.worldGfx.resetStats(); s.renderWorld(1);
      expect(s.emergencyBulkheadOptScratch.flashEnabled).toBe(true);
      expect(s.emergencyBulkheadOptScratch.alphaScale).toBeCloseTo(1, 6);
      scene.events.emit('shutdown');
    });

    it('[Q9 · B3-3A] gates Batch 3A transient FX pools on !reducedMotion (flashEnabled=false, flashIntensity=0)', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 700; s.sim.turret.overheated = false; s.sim.turret.heat = 0; s.sim.turret.fireCooldown = 999;
      s.resetExpansionFxPools();

      // Seed bright entries directly into all 3 Batch 3A transient FX pools
      s.terminalExecutionFxPool[0]!.active = true;
      s.terminalExecutionFxPool[0]!.remainingMs = 120;
      s.terminalExecutionFxPool[0]!.bright = true;
      s.terminalExecutionFxPool[0]!.x = 260; s.terminalExecutionFxPool[0]!.y = 360;
      s.cinderletDetonateFxPool[0]!.active = true;
      s.cinderletDetonateFxPool[0]!.remainingMs = 120;
      s.cinderletDetonateFxPool[0]!.bright = true;
      s.cinderletDetonateFxPool[0]!.x = 290; s.cinderletDetonateFxPool[0]!.y = 400;
      s.trenchSpikeFxPool[0]!.active = true;
      s.trenchSpikeFxPool[0]!.remainingMs = 120;
      s.trenchSpikeFxPool[0]!.bright = true;
      s.trenchSpikeFxPool[0]!.x = 270; s.trenchSpikeFxPool[0]!.y = 820; s.trenchSpikeFxPool[0]!.radiusPx = 128;

      s.prefersReducedMotion = true; s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.fxGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.fxGfx);
      expect(s.terminalExecutionOptScratch.flashEnabled).toBe(false);
      expect(s.terminalExecutionOptScratch.flashIntensity).toBe(0);
      expect(s.cinderletMineOptScratch.flashEnabled).toBe(false);
      expect(s.cinderletMineOptScratch.flashIntensity).toBe(0);
      expect(s.trenchSpikeOptScratch.flashEnabled).toBe(false);
      expect(s.trenchSpikeOptScratch.flashIntensity).toBe(0);
      s.prefersReducedMotion = false;
      scene.events.emit('shutdown');
    });

    it('[Q9 · AUD8-04] passes exact shieldOuterBottomOffsetPx on shielded #7/E2/E6/#3 ashers and 0 on unshielded ashers', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = []; s.sim.cinderlets = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 720;

      // 1. Shielded #7 slag-aegis (r=20)
      s.sim.ashers = [makeTestAsher({ id: 9701, kind: 'slag-aegis', archetype: 'armored', x: 270, y: 400, radius: 20, hp: 42, maxHp: 42, shield: 155, maxShield: 155, emberChargeCount: 4 })];
      s.fxGfx.resetStats(); s.worldGfx.resetStats(); s.renderWorld(1);
      expectZeroSlowPath(s.fxGfx); expectZeroSlowPath(s.worldGfx);
      expect(s.asherMarkerScratch.shieldOuterBottomOffsetPx ?? 0).toBeGreaterThan(35);

      // 2. Shielded E6 scorch-hexer-bastion (r=14)
      s.sim.ashers = [makeTestAsher({ id: 9702, kind: 'scorch-hexer', archetype: 'spitter', eliteAffix: 'bastion', x: 270, y: 400, radius: 14, hp: 60, maxHp: 60, shield: 50, maxShield: 50, emberChargeCount: 4 })];
      s.fxGfx.resetStats(); s.worldGfx.resetStats(); s.renderWorld(1);
      expectZeroSlowPath(s.fxGfx); expectZeroSlowPath(s.worldGfx);
      expect(s.asherMarkerScratch.shieldOuterBottomOffsetPx ?? 0).toBeGreaterThan(25);

      // 3. Unshielded #7 slag-aegis (shield=0) must pass 0 (unchanged unshielded orbit)
      s.sim.ashers = [makeTestAsher({ id: 9703, kind: 'slag-aegis', archetype: 'armored', x: 270, y: 400, radius: 20, hp: 42, maxHp: 42, shield: 0, maxShield: 155, emberChargeCount: 4 })];
      s.fxGfx.resetStats(); s.worldGfx.resetStats(); s.renderWorld(1);
      expectZeroSlowPath(s.fxGfx); expectZeroSlowPath(s.worldGfx);
      expect(s.asherMarkerScratch.shieldOuterBottomOffsetPx ?? 0).toBe(0);
      scene.events.emit('shutdown');
    });

    it('[Q10A · D7] #39 armed ground mine respects prefersReducedMotion (flashEnabled=false, flashIntensity=0)', () => {
      const scene = mountScene('?cards=expansion&turret=ridgebreaker');
      const s = asInternals(scene);
      s.sim.ashers = []; s.sim.projectiles = []; s.sim.deployables = []; s.sim.burnZones = [];
      s.sim.tideState.totalToSpawn = 999; s.sim.tideState.pendingSpawns = keepAliveSpawn();
      s.sim.phase = 'combat'; s.sim.tick = 740;
      s.resetExpansionFxPools();
      s.sim.cinderlets = [
        { id: 9801, x: 270, y: 400, fuseTicksLeft: 20, maxFuseTicks: 33, blastRadiusPx: 48, damage: 30, armorShred: 0.25, createdAtTick: 730 },
      ];

      s.prefersReducedMotion = true; s.accessibility.flashEnabled = true; s.accessibility.flashIntensity = 1;
      s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      expect(s.cinderletMineOptScratch.flashEnabled).toBe(false);
      expect(s.cinderletMineOptScratch.flashIntensity).toBe(0);

      s.prefersReducedMotion = false;
      s.worldGfx.resetStats(); s.renderWorld(1); expectZeroSlowPath(s.worldGfx);
      expect(s.cinderletMineOptScratch.flashEnabled).toBe(true);
      expect(s.cinderletMineOptScratch.flashIntensity).toBeGreaterThan(0);
      scene.events.emit('shutdown');
    });

    it('[Q10D-R2 · P1/P2] mirrors #26 cryo-inverted T20 Law 3 HUD badge (<=35% active, 60% inactive) & caps scene fire-rate HUD/reticle <=2.5x under #26+#03+#53', () => {
      const scene = mountScene('?cards=expansion&turret=ashlance');
      const s = asInternals(scene);
      const fullPool50 = [
        ...ALL_IMPLEMENTED_UPGRADE_CARDS,
        ...Object.values(BATCH3A_CARD_BY_ID),
        ...Object.values(BATCH3B_CARD_BY_ID),
      ];
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.tideState.totalToSpawn = 999;
      s.sim.tideState.pendingSpawns = keepAliveSpawn();
      expect(applyUpgradeCard(s.sim, 'chassis-cryo-inversion-core', fullPool50)).toBe(true);
      expect(applyUpgradeCard(s.sim, 'survival-redline-adrenaline', fullPool50)).toBe(true);
      expect(applyUpgradeCard(s.sim, 'survival-emergency-bulkhead', fullPool50)).toBe(true);

      // 1. T20 Ashencrown P3 Law 3 HUD badge under #26: active at <=35% (25%), inactive at 60%
      s.sim.ashers = [
        makeTestAsher({
          id: 9920,
          kind: 'tidebringer-ashencrown',
          name: '终烬执潮者',
          tidebringerId: 'tidebringer-ashencrown',
          isBoss: true,
          entranceComplete: true,
          formIndex: 3,
          x: 270,
          y: 360,
          radius: 44,
          hp: 3000,
          maxHp: 5000,
        }),
      ];
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 25;
      s.updateVisualEffects(16, 16, 0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.visible).toBe(true);
      expect(s.bossLawBadgeLabel.text).toContain('[+50% 生效]');

      s.sim.turret.heat = 60;
      s.updateVisualEffects(16, 16, 0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('[未触发]');

      // 2. Scene fire-rate parity under #26 + #03 + #53 at 1 HP + invuln + heat=20: MUST cap <= 2.5x (not 2.75x)
      s.sim.hp = 1;
      s.sim.expansionMods!.bulkheadInvulnTicksLeft = 120;
      s.sim.turret.heat = 20;
      s.sim.turret.throttleTier = 1;
      const baseFr = TURRET_BY_ID.ashlance.stats.fireRate;
      const expectedCappedInterval = 1 / (baseFr * 2.5);
      const reticle = s.sampleReticleChamberMetrics();
      expect(reticle.shotIntervalSec).toBeCloseTo(expectedCappedInterval, 5);
      // computeEffectiveNetHeatPerSec must use capped 2.5x fire rate (not uncapped 2.75x) AND active T20 P3 Law 3 heatPerShotMultiplier (1.18x)
      const netHeat = s.computeEffectiveNetHeatPerSec();
      const expectedShotRate = baseFr * 2.5;
      const missingTenPct = ((s.sim.maxHp - 1) / s.sim.maxHp) * 10;
      const expectedHeatPerShot =
        s.sim.turret.spec.heatPerShot *
        1.18 *
        (1 + missingTenPct * s.sim.cardMods.missingHpHeatPer10Pct);
      const expectedNet = expectedShotRate * expectedHeatPerShot - s.sim.turret.spec.coolRate;
      const uncapped275Net = baseFr * 2.75 * expectedHeatPerShot - s.sim.turret.spec.coolRate;
      expect(netHeat).toBeCloseTo(expectedNet, 2);
      expect(netHeat).toBeLessThan(uncapped275Net - 10);

      // 3. [Q10F · 5536fd84 #1 P1] #59 + #03 HUD computeEffectiveNetHeatPerSec uses effective vitality (hp + barrier) for BOTH fire-rate AND heatPerShot
      const scene59 = mountScene('?cards=expansion&turret=ashrain');
      const s59 = asInternals(scene59);
      s59.sim.tide = 5;
      s59.sim.phase = 'combat';
      s59.sim.tideState.totalToSpawn = 999;
      s59.sim.tideState.pendingSpawns = keepAliveSpawn();
      expect(applyUpgradeCard(s59.sim, 'survival-weld-drone-bay', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      expect(applyUpgradeCard(s59.sim, 'survival-redline-adrenaline', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      s59.sim.hp = s59.sim.maxHp - 24;
      s59.sim.cardMods.ventBarrierHp = 24;
      s59.sim.turret.throttleTier = 1;
      const baseNet59 =
        s59.sim.turret.spec.fireRate * s59.sim.turret.spec.heatPerShot - s59.sim.turret.spec.coolRate;
      expect(s59.computeEffectiveNetHeatPerSec()).toBeCloseTo(baseNet59, 2);
      scene59.events.emit('shutdown');
      scene.events.emit('shutdown');
    });

    it('[Q10G · 2a587bf2 #3/#7c & @tide-qa 21:07] keeps #25 HUD net-heat in firing cool (0.85x), adds Boss law thermal mults, fixes #26 fallback 0.35 & preserves ice-cyan HUD bracket/淬冷 label', () => {
      // 1. [2a587bf2 #3 P1] #25 slag-bleed while paused MUST NOT inject 1.85x venting cool into continuous-fire net heat
      const scene25 = mountScene('?cards=expansion&turret=ridgebreaker');
      const s25 = asInternals(scene25);
      s25.sim.tide = 5;
      s25.sim.phase = 'combat';
      s25.sim.tideState.totalToSpawn = 999;
      s25.sim.tideState.pendingSpawns = keepAliveSpawn();
      expect(applyUpgradeCard(s25.sim, 'chassis-slag-bleed-cooler', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      s25.sim.turret.throttleTier = 1;
      s25.sim.turret.heat = 50;
      s25.sim.expansionMods!.slagBleedCeaseTicks = 15; // paused >= 0.15s (venting band active!)
      s25.sim.expansionMods!.slagBleedActive = true;
      const expectedFiringNet25 =
        s25.sim.turret.spec.fireRate * s25.sim.turret.spec.heatPerShot -
        s25.sim.turret.spec.coolRate * 0.85;
      expect(s25.computeEffectiveNetHeatPerSec()).toBeGreaterThan(10); // +11.74/s, NEVER fake -8.77/s cooling!
      expect(s25.computeEffectiveNetHeatPerSec()).toBeCloseTo(expectedFiringNet25, 2);

      // 1b. Active Tidebringer Law 1 (thermal_suppression) & Law 3 (redline_brinkmanship) thermal mults in computeEffectiveNetHeatPerSec()
      s25.sim.ashers = [
        makeTestAsher({
          id: 9931, kind: 'tidebringer-ashencrown', name: '终烬执潮者',
          tidebringerId: 'tidebringer-ashencrown', isBoss: true, entranceComplete: true,
          formIndex: 1, x: 270, y: 360, radius: 44, hp: 4500, maxHp: 5000,
        }),
      ];
      const netLaw1 = s25.computeEffectiveNetHeatPerSec();
      // Law 1 thermal_suppression slows passive cooling (0.72x) -> net heat strictly higher than without boss!
      expect(netLaw1).toBeGreaterThan(expectedFiringNet25 + 2);
      s25.sim.ashers[0]!.formIndex = 3;
      const netLaw3 = s25.computeEffectiveNetHeatPerSec();
      // Law 3 redline_brinkmanship boosts heatPerShot (1.18x) -> net heat strictly higher than without boss!
      expect(netLaw3).toBeGreaterThan(expectedFiringNet25 + 4);
      scene25.events.emit('shutdown');

      // 2. [2a587bf2 #7c & @tide-qa 21:07] #26 cryo fallback 0.35 + ice-cyan bracket (never amber overwrite) + 淬冷 label
      const scene26 = mountScene('?cards=expansion&turret=ashlance');
      const s26 = asInternals(scene26);
      s26.sim.tide = 6;
      s26.sim.phase = 'combat';
      s26.sim.tideState.totalToSpawn = 999;
      s26.sim.tideState.pendingSpawns = keepAliveSpawn();
      expect(applyUpgradeCard(s26.sim, 'chassis-cryo-inversion-core', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      // 2a. Stale fallback 0.3 -> 0.35 check
      s26.sim.turret.heat = 33;
      const savedMaxRatio = s26.sim.turret.redlineMaxRatio;
      s26.sim.turret.redlineMaxRatio = Number.NaN;
      expect((s26 as unknown as { isTurretInCryoInversionBand: () => boolean }).isTurretInCryoInversionBand()).toBe(true);
      s26.sim.turret.redlineMaxRatio = savedMaxRatio;

      // 2b. Live HUD at heat=28% inside [10%, 35%]: ice-cyan bracket (ZERO amber overwrite on heatBarY=939) & 淬冷 +45% in #7dd3fc!
      s26.sim.turret.heat = 28;
      s26.sim.turret.inRedlineZone = true;
      s26.sim.turret.overheated = false;
      s26.hudGfx.clear();
      (s26 as unknown as { renderHud: () => void }).renderHud();
      const redlineBadge = (s26 as unknown as { redlineBadgeLabel: { text: string; style: { color: string }; visible: boolean } }).redlineBadgeLabel;
      expect(redlineBadge.visible).toBe(true);
      expect(redlineBadge.text).toContain('淬冷');
      expect(redlineBadge.text).not.toContain('红线');
      expect(redlineBadge.style.color.toLowerCase()).toBe('#7dd3fc');
      // Inspect the LAST fillRects drawn around the [10%, 35%] bracket (y = 937, h = 9): MUST be ice-cyan, NOT amber!
      const bracketRects = s26.hudGfx.rects.filter(
        (r) => Math.abs(r.y - 937) < 0.1 && Math.abs(r.h - 9) < 0.1 && r.w <= 2,
      );
      expect(bracketRects.length).toBeGreaterThanOrEqual(2);
      const lastTwoBrackets = bracketRects.slice(-2);
      for (const br of lastTwoBrackets) {
        expect([0x9be6ff, 0x7dd3fc, 0x5ec6f2]).toContain(br.color);
      }
      // 2c. [Q10G R2] At critical >= 90% heat (inRedlineZone === false), #26 MUST preserve critical danger color on '临界' (NOT calm ice-cyan #7dd3fc!)
      s26.sim.turret.heat = 95;
      s26.sim.turret.inRedlineZone = false;
      s26.sim.turret.overheated = false;
      s26.hudGfx.clear();
      (s26 as unknown as { renderHud: () => void }).renderHud();
      expect(redlineBadge.visible).toBe(true);
      expect(redlineBadge.text).toBe('临界');
      expect(redlineBadge.style.color.toLowerCase()).not.toBe('#7dd3fc');
      scene26.events.emit('shutdown');
    });

    it('[Q10I · R101-1 P1] smooths #26 cryo heat-bar bracket/border across flashIntensity 0%->1% via lerpColorMonotonic & honors reducedMotion', () => {
      const scene = mountScene('?cards=expansion&turret=ashrain');
      const s = asInternals(scene);
      s.sim.tide = 6;
      s.sim.phase = 'combat';
      s.sim.tideState.totalToSpawn = 999;
      s.sim.tideState.pendingSpawns = keepAliveSpawn();
      expect(applyUpgradeCard(s.sim, 'chassis-cryo-inversion-core', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      const getLastBracket = () => {
        const rects = s.hudGfx.rects.filter(
          (r) => Math.abs(r.y - 937) < 0.1 && Math.abs(r.h - 9) < 0.1 && r.w <= 2,
        );
        expect(rects.length).toBeGreaterThanOrEqual(2);
        return rects[rects.length - 1]!;
      };

      // 1. Outside redline zone (heat=60%): flashIntensity 0% vs 1% vs 100% MUST all stay calm 0x5ec6f2 (no +47% cliff)
      s.sim.turret.heat = 60;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      s.accessibility.reducedMotion = false;
      s.accessibility.flashEnabled = true;
      for (const fi of [0, 0.01, 1]) {
        s.accessibility.flashIntensity = fi;
        s.hudGfx.clear();
        s.renderHud();
        expect(getLastBracket().color).toBe(0x5ec6f2);
      }

      // 2. Inside redline zone (heat=25%): 1% flash MUST smoothly interpolate (NOT snap to 0x9be6ff)
      s.sim.turret.heat = 25;
      s.sim.turret.inRedlineZone = true;
      s.accessibility.reducedMotion = false;
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 0.01;
      s.hudGfx.clear();
      s.renderHud();
      const expected1Pct = lerpColorMonotonic(0x5ec6f2, 0x9be6ff, 0.01);
      expect(getLastBracket().color).toBe(expected1Pct);
      expect(getLastBracket().color).not.toBe(0x9be6ff);

      // 3. Inside redline zone with reducedMotion=true & flashIntensity=1.0: MUST stay calm 0x5ec6f2
      s.accessibility.reducedMotion = true;
      s.accessibility.flashIntensity = 1;
      s.hudGfx.clear();
      s.renderHud();
      expect(getLastBracket().color).toBe(0x5ec6f2);
      scene.events.emit('shutdown');
    });

    it('[Q10I · 41d8bbd0 #7 P2] freezes #43 drawPainShackleTether 1.4Hz pulse under reducedMotion=true in AshtideScene.renderWorld()', () => {
      const scene = mountScene('?cards=expansion');
      const s = asInternals(scene);
      s.sim.phase = 'combat';
      s.sim.projectiles = [];
      s.sim.deployables = [];
      s.sim.burnZones = [];
      s.sim.ashers = [
        makeTestAsher({ id: 4311, x: 180, y: 340 }),
        makeTestAsher({ id: 4312, x: 310, y: 410 }),
      ];
      s.sim.painShackles = [
        { id: 1, aId: 4311, bId: 4312, remainingTicks: 240, maxTicks: 300 },
      ];
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      s.accessibility.reducedMotion = true;

      s.visualTimeMs = 178; // ~peak of sin(t * 1.4 * 2pi)
      s.fxGfx.resetStats();
      s.renderWorld(1);
      const peakSnap = s.fxGfx.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`);

      s.visualTimeMs = 536; // ~trough of sin(t * 1.4 * 2pi)
      s.fxGfx.resetStats();
      s.renderWorld(1);
      const troughSnap = s.fxGfx.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`);

      expect(peakSnap.length).toBeGreaterThan(10);
      expect(peakSnap).toEqual(troughSnap);

      // Direct drawPainShackleTether call with reducedMotion=true MUST also hold identical output across timeSec
      const gA = new RecordingGraphics();
      const gB = new RecordingGraphics();
      drawPainShackleTether(gA, 180, 340, 310, 410, 0.5, 0.178, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
      });
      drawPainShackleTether(gB, 180, 340, 310, 410, 0.5, 0.536, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: true,
      });
      expect(gA.triangles.length).toBeGreaterThan(10);
      expect(gA.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`)).toEqual(
        gB.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`),
      );
      scene.events.emit('shutdown');
    });

    it('[328a8c79-R6 #1 P1] computeBossLungeSnareMult matches live stepSim Boss lunge_surge travel (<0.01px) for #60 barricade slow, #47 filament slow, and staggered 5-channel expiry', () => {
      const runBossLungeCase = (
        seed: number,
        slowFields: Partial<Pick<
          Asher,
          | 'snareTicksLeft'
          | 'snareSpeedMult'
          | 'quenchSlowTicksLeft'
          | 'quenchSlowSpeedMult'
          | 'slagBleedSlowTicksLeft'
          | 'slagBleedSlowSpeedMult'
          | 'barricadeSlowTicksLeft'
          | 'barricadeSlowSpeedMult'
          | 'filamentSlowTicksLeft'
          | 'filamentSlowSpeedMult'
        >>,
      ) => {
        const def = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
        const phase = def.phases[2]!;
        const pressure = phase.pressure!;
        if (pressure.kind !== 'lunge_surge') {
          throw new Error('Expected ironspine P3 lunge_surge');
        }
        const surgeTicks = Math.max(1, Math.round(pressure.durationSec * 60));
        const sim = createSimState(seed, {
          enableUpgrades: false,
          includeExpansionCards: true,
          tideProvider: (tide) => ({
            tide,
            name: 'R6 Lunge Parity Tide',
            isBossTide: false,
            intermissionTicks: 0,
            groups: [],
          }),
        });
        getOrCreateExpansionMods(sim);
        sim.phase = 'combat';
        sim.tide = 5;
        sim.tideState.totalToSpawn = 1;
        sim.tideState.spawnedCount = 1;
        sim.tideState.pendingSpawns = [];
        const boss: Asher = {
          id: 96001,
          kind: 'tidebringer-ironspine',
          name: def.name,
          archetype: 'armored',
          x: TURRET_X,
          y: 200,
          vx: 0,
          vy: 0,
          radius: def.bodyRadius,
          hp: 500,
          maxHp: def.baseHp,
          shield: 0,
          maxShield: 100,
          shieldDamageReduction: phase.shieldDamageReduction,
          armor: 0,
          hardness: phase.armorHardness,
          baseHardness: phase.armorHardness,
          kbResist: phase.knockbackResist,
          speed: phase.speed,
          contactDamage: def.contactDamage,
          reward: 0,
          isBoss: true,
          tidebringerId: 'tidebringer-ironspine',
          formIndex: 3,
          entranceComplete: true,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 1,
          telegraphTotalTicks: Math.round(pressure.telegraphSec * 60),
          telegraphDamageTaken: 0,
          telegraphShieldDamageTaken: 0,
          surgeTicksLeft: 0,
          pressureCooldownTicks: 270,
          hitFlashMs: 0,
          ...slowFields,
        };
        sim.ashers = [boss];
        const predMult = computeBossLungeSnareMult(
          boss,
          pressure.surgeKnockbackResist,
          1,
          pressure.durationSec,
          phase.knockbackResist,
        );
        const predY = computeBossLungeTerminusY(
          200,
          def.bodyRadius,
          phase.speed,
          pressure.speedMultiplier,
          pressure.durationSec,
          DEFENSE_LINE_Y,
          predMult,
        );
        for (let t = 0; t < surgeTicks; t += 1) {
          stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        }
        return { predMult, predY, actualY: boss.y };
      };

      // Case A: #60 barricade slow only (fails pre-fix by +11.73px)
      const caseBarricade = runBossLungeCase(606001, {
        barricadeSlowTicksLeft: 120,
        barricadeSlowSpeedMult: 0.48,
      });
      expect(caseBarricade.predMult).toBeLessThan(0.95);
      expect(Math.abs(caseBarricade.predY - caseBarricade.actualY)).toBeLessThan(0.01);

      // Case B: #47 filament slow only (fails pre-fix by +7.65px)
      const caseFilament = runBossLungeCase(606002, {
        filamentSlowTicksLeft: 120,
        filamentSlowSpeedMult: 0.75,
      });
      expect(caseFilament.predMult).toBeLessThan(0.96);
      expect(Math.abs(caseFilament.predY - caseFilament.actualY)).toBeLessThan(0.01);

      // Case C: Staggered 5-channel expiry (all 5 slow channels expiring at distinct ticks across surge)
      const caseStaggered5 = runBossLungeCase(606003, {
        snareTicksLeft: 15,
        snareSpeedMult: 0.50,
        quenchSlowTicksLeft: 28,
        quenchSlowSpeedMult: 0.60,
        slagBleedSlowTicksLeft: 42,
        slagBleedSlowSpeedMult: 0.65,
        barricadeSlowTicksLeft: 54,
        barricadeSlowSpeedMult: 0.48,
        filamentSlowTicksLeft: 64,
        filamentSlowSpeedMult: 0.75,
      });
      expect(Math.abs(caseStaggered5.predY - caseStaggered5.actualY)).toBeLessThan(0.01);

      // Case D: Constant-mult mode & non-finite safety for #60/#47
      expect(
        computeBossLungeSnareMult({ barricadeSlowTicksLeft: 20, barricadeSlowSpeedMult: 0.48, kbResist: 0.75 }, 0.95),
      ).toBeCloseTo(0.9, 6);
      expect(
        computeBossLungeSnareMult({ filamentSlowTicksLeft: 20, filamentSlowSpeedMult: 0.75, kbResist: 0.75 }, 0.95),
      ).toBeCloseTo(1 - (1 - (1 - (1 - 0.75) * 0.5)) * (1 - 0.5 * 0.95), 6);
      expect(
        computeBossLungeSnareMult(
          { barricadeSlowTicksLeft: Number.NaN, barricadeSlowSpeedMult: Number.NaN, filamentSlowTicksLeft: -5, filamentSlowSpeedMult: Number.POSITIVE_INFINITY },
          0.95,
          1,
          1.1,
          0.75,
        ),
      ).toBe(1);
    });
  });
});
