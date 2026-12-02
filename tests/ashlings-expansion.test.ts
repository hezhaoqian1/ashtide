import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASHLING_DEBUT_BY_TIDE,
  EXPANSION_ASHLINGS,
  EXPANSION_ASHLING_BY_ID,
  EXPANSION_ASHLING_IDS,
  EXPANSION_TIDE_REPLACEMENTS,
  type AshlingTideReplacementRule,
} from '../src/data/ashlingsExpansion.ts';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TIDES } from '../src/data/tides.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ASHLING_DEBUT_CLEAR_Y,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_TOTAL_MS,
  ASHLING_VISUALS_ASPHALT_HEX,
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_AURA_PULSE_HZ,
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_CREST_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  AURA_COLLAPSE_LIFE_MS,
  AshlingAuraCollapsePool,
  AshlingDebutBannerController,
  AshlingShieldShatterPool,
  CINDER_BROOD_EYE_FLASH_HEX,
  CINDER_BROOD_EYE_STEADY_HEX,
  CINDER_BROOD_HULL_FILL_HEX,
  CINDER_BROOD_POD_BROKEN_FLASH_HEX,
  CINDER_BROOD_POD_BROKEN_STEADY_HEX,
  CINDER_BROOD_POD_CORE_FLASH_HEX,
  CINDER_BROOD_POD_CORE_STEADY_HEX,
  CINDER_BROOD_POD_SHIELDED_FLASH_HEX,
  CINDER_BROOD_POD_STEADY_HEX,
  CINDER_BROOD_PULSE_HZ,
  CINDER_BROOD_RIM_FLASH_HEX,
  CINDER_BROOD_RIM_STEADY_HEX,
  CINDER_BROOD_SHIELD_BACK_HEX,
  CINDER_BROOD_SHIELD_FLASH_HEX,
  CINDER_BROOD_SHIELD_STEADY_HEX,
  CINDER_BROOD_SPINE_HEX,
  DEFAULT_DEFENSE_LINE_Y,
  FLARE_SKITTER_CORE_PULSE_HZ,
  FLARE_SKITTER_FLASH_EYE_HEX,
  FLARE_SKITTER_FLASH_OUTER_HEX,
  FLARE_SKITTER_STEADY_EYE_HEX,
  FLARE_SKITTER_STEADY_HEX,
  HitFlashController,
  KILN_RAM_ENRAGE_PULSE_HZ,
  KILN_RAM_EYE_CALM_FLASH_HEX,
  KILN_RAM_EYE_CALM_STEADY_HEX,
  KILN_RAM_EYE_ENRAGED_FLASH_HEX,
  KILN_RAM_EYE_ENRAGED_STEADY_HEX,
  KILN_RAM_GRATE_CALM_FLASH_HEX,
  KILN_RAM_GRATE_CALM_STEADY_HEX,
  KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX,
  KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX,
  KILN_RAM_GRATE_ENRAGED_OUTER_FLASH_HEX,
  KILN_RAM_GRATE_ENRAGED_OUTER_STEADY_HEX,
  KILN_RAM_HULL_CALM_HEX,
  KILN_RAM_HULL_ENRAGED_HEX,
  KILN_RAM_HULL_UNIT_8,
  KILN_RAM_PROW_BACK_HEX,
  KILN_RAM_PROW_BEVEL_CALM_FLASH_HEX,
  KILN_RAM_PROW_BEVEL_CALM_STEADY_HEX,
  KILN_RAM_PROW_BEVEL_ENRAGED_FLASH_HEX,
  KILN_RAM_PROW_BEVEL_ENRAGED_STEADY_HEX,
  KILN_RAM_RIM_CALM_FLASH_HEX,
  KILN_RAM_RIM_CALM_STEADY_HEX,
  KILN_RAM_RIM_ENRAGED_FLASH_HEX,
  KILN_RAM_RIM_ENRAGED_STEADY_HEX,
  KILN_RAM_VENT_CALM_FLASH_HEX,
  KILN_RAM_VENT_CALM_STEADY_HEX,
  KILN_RAM_VENT_ENRAGED_FLASH_HEX,
  KILN_RAM_VENT_ENRAGED_STEADY_HEX,
  MAX_AURA_COLLAPSE_BURSTS,
  MAX_SHIELD_SHATTER_BURSTS,
  MAX_SPLIT_POD_BURSTS,
  SCORCH_HEXER_FLASH_CORE_HEX,
  SCORCH_HEXER_FLASH_OUTER_HEX,
  SCORCH_HEXER_IDLE_PULSE_HZ,
  SCORCH_HEXER_STEADY_HEX,
  SHIELD_SHATTER_LIFE_MS,
  SHIELD_SHATTER_RING_LIFE_MS,
  SLAG_AEGIS_CORE_PULSE_HZ,
  SLAG_AEGIS_NON_FLASH_CUE_HEX,
  classifyHordeEntityLod,
  drawAshWarderBulwarkField,
  drawAshWarderDetailOverlay,
  drawAshlingDebutBannerPlate,
  drawCinderBroodDetailOverlay,
  drawCinderBroodShieldHitFlash,
  drawCinderBroodShieldNonFlashCue,
  drawFlareSkitterDetailOverlay,
  drawKilnRamDetailOverlay,
  drawScorchHexerDetailOverlay,
  drawSlagAegisDetailOverlay,
  drawSlagAegisShieldHitFlash,
  drawSlagAegisShieldNonFlashCue,
  fillStarPolyFast,
  getEliteVisualMarker,
  shouldDrawEntityHealthBar,
  writeExpansionAshlingHullVerts,
  type AccessibilitySettings,
  type AshlingVisualGraphicsLike,
} from '../src/render/index.ts';
import {
  ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS,
  AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX,
  AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX,
  AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX,
  AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX,
  fillClippedConvexPolyCanvas2D,
  fillClippedQuadCanvas2D,
  fillClippedStyledQuadCanvas2D,
  fillClippedTriangleCanvas2D,
  fillThickLineFast as fillAshlingThickLineFast,
} from '../src/render/ashlingVisuals.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  HIGHWAY_LANES,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  SCORCH_HEXER_CHARGE_SEC,
  SCORCH_HEXER_CHARGE_TICKS,
  SCORCH_HEXER_TELEGRAPH_TICKS,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyUpgradeCard,
  clampRangedReentryCooldown,
  computeAshlingEffectiveHardness,
  computeHardness,
  computeScorchHexerChargeRatio,
  createSimState,
  createStressSimState,
  getDefaultTideConfig,
  hashSimState,
  isHeatRangedChargingBraced,
  makeAsherSpecFromDef,
  makeDataAsherSpec,
  makeWardenSpec,
  resolveAshlingDebutForTide,
  resolveAshlingDefById,
  resolveExpansionTideSpawnGroups,
  resolveShieldBlocksPierce,
  resolveUnshieldedHardness,
  shouldShieldBlockPierce,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type BossAbilityEvent,
  type HitEvent,
  type KillEvent,
  type OverheatEvent,
  type SimAshlingDef,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Contrast & Relative Luminance Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = ASHLING_VISUALS_ASPHALT_HEX;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording WebGL-Fast Graphics Spy (fillTriangle present => 0 strokePath)
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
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

class RecordingWebGLGraphics implements AshlingVisualGraphicsLike {
  public triangles: RecordedTri[] = [];
  public rects: RecordedRect[] = [];
  public strokePathCount = 0;
  public fillStyleCallCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.triangles = [];
    this.rects = [];
    this.strokePathCount = 0;
    this.fillStyleCallCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCallCount += 1;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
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
    this.triangles.push({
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
    this.strokePathCount += 1;
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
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

// ---------------------------------------------------------------------------
// Strictly-Typed Mock Phaser Scene Base (for ?tide=6 debut & shatter integration)
// ---------------------------------------------------------------------------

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
  }

  class StubText {
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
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
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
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
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(): this {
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
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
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
    public strokeRect(): this {
      return this;
    }
    public fillTriangle(): this {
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
    public strokePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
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
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          SPACE: 32,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import {
  AshtideScene,
  computeAsherBarLayout,
  drawPrecomputedArcFast,
  drawPrecomputedRingFast,
  fillPolyDisk,
  fillThickLineFast as fillSceneThickLineFast,
  fillTriangleFan,
} from '../src/game/AshtideScene.ts';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
} from '../src/game/onboardingFlow.ts';

interface StubTextView {
  text: string;
  visible: boolean;
  alpha: number;
  x: number;
  y: number;
  setVisible: (v: boolean) => unknown;
  destroy: () => void;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: RecordingWebGLGraphics;
  fxGfx: RecordingWebGLGraphics;
  hudGfx: RecordingWebGLGraphics;
  particles: Array<{
    active: boolean;
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    color: number;
    alpha: number;
    elapsedMs: number;
    lifeMs: number;
    rotation: number;
    vRot: number;
    kind: 'spark' | 'shard' | 'steam';
  }>;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  damageNumberTopBound: number;
  bannerLabel: StubTextView;
  ashlingDebutTitleLabel: StubTextView;
  ashlingDebutCueLabel: StubTextView;
  onboardingStepTagLabel: StubTextView;
  onboardingPromptLabel: StubTextView;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingShatterPool: AshlingShieldShatterPool;
  ashlingAuraCollapsePool: AshlingAuraCollapsePool;
  splitBurstMetaSeq: Float64Array;
  triggerTaggedSplitterRupture: (
    x: number,
    y: number,
    radius: number,
    splitCount: 2 | 3,
    isCinderBrood: boolean,
  ) => void;
  preShieldedAegisIds: Int32Array;
  preShieldedAegisVariants: Uint8Array;
  preShieldedAegisCount: number;
  recordPreShieldedAegisId: (id: number, variantCode?: 0 | 1, skipDedupe?: boolean) => void;
  hasPreShieldedAegisId: (id: number) => boolean;
  consumePreShieldedAegisId: (id: number) => boolean;
  breachFlashMs: number;
  defenseHpTrailHoldMs: number;
  cameraShake: {
    sample: (dtMs: number, reducedMotion: boolean) => { readonly x: number; readonly y: number };
    reset: () => void;
  };
  idStringCache: Map<number, string>;
  hpTrailMap: Map<number, unknown>;
  soundEngine: {
    playTurretHit: () => void;
    playVolatileDetonate: () => void;
    playFlareSkitterDetonate: (hasHeatSpike?: boolean) => void;
    playHeatHexBolt: () => void;
    playSpitterAcidSpit: () => void;
  };
  hordeSpecialFx: {
    triggerSpitterAttack: (
      sourceX: number,
      sourceY: number,
      targetX: number,
      targetY: number,
      accessibility?: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ) => void;
    triggerSplitterRupture: (
      x: number,
      y: number,
      radius?: number,
      accessibility?: AccessibilitySettings,
      splitCount?: number,
    ) => void;
    triggerVolatileDetonation: (
      x: number,
      y: number,
      radius?: number,
      accessibility?: AccessibilitySettings,
      heatAdded?: number,
    ) => void;
    triggerEnrageIgnition: (
      x: number,
      y: number,
      radius: number,
      accessibility?: AccessibilitySettings,
    ) => void;
    update: (dtMs: number, accessibility?: AccessibilitySettings) => void;
    syncAccessibility: (accessibility?: AccessibilitySettings) => void;
    getActiveSpitsView: () => readonly {
      readonly impactAlpha: number;
      readonly coreAlpha: number;
      readonly coreColor: number;
      readonly variant: 'acid' | 'heat';
    }[];
    getActiveSplitsView: () => readonly { readonly splitCount: number }[];
    getActiveVolatileDetonationsView: () => readonly { readonly hasHeatSpike: boolean }[];
    getActiveEnrageIgnitionsView: () => readonly {
      readonly x: number;
      readonly y: number;
      readonly radius: number;
      readonly ringRadius: number;
      readonly ringColor: number;
      readonly sparkColor: number;
      alpha: number;
      readonly coreAlpha: number;
      bright?: boolean;
    }[];
    reset: () => void;
  };
  aegisDeflectedBolts: readonly {
    readonly active: boolean;
    readonly startX: number;
    readonly startY: number;
    readonly targetX: number;
    readonly targetY: number;
    readonly elapsedMs: number;
    readonly durationMs: number;
  }[];
  aegisDeflectedBoltActiveCount: number;
  updateAegisDeflectedBolts: (dtMs: number) => void;
  drawAegisDeflectedBolts: (fx: RecordingWebGLGraphics, flashVisible: boolean) => void;
  resetAegisDeflectedBolts: () => void;
  pendingDebutFallbackKind: string;
  bannerSuppressedByDebut: boolean;
  armoryOpen: boolean;
  openArmory: () => void;
  closeArmoryResumeRun: () => void;
  bossPresentation: {
    getState: () => {
      readonly warning: { readonly warningActive: boolean; readonly bannerAlpha: number };
      readonly bar: { readonly visible: boolean; readonly alpha: number };
    };
    reset: () => void;
  };
  preStepAsherPool: readonly unknown[];
  asherById: {
    readonly size: number;
    clear: () => void;
    get: (id: number) => Asher | undefined;
    has: (id: number) => boolean;
  };
  syncAsherByIdIndex: () => void;
  findAsherById: (id: number) => Asher | null;
  activeBulwarkEmitterCount: number;
  classifyBulwarkProtectionSource: (asher: Asher) => 0 | 1 | 2;
  isProtectedByBulwarkEmitter: (asher: Asher) => boolean;
  visualTimeMs: number;
  preStepAsherById: {
    readonly size: number;
    has: (id: number) => boolean;
    clear: () => void;
    releaseReferences: () => void;
    get: (id: number) =>
      | {
          readonly kind?: string;
          readonly radius: number;
          readonly splitIntoId: string | undefined;
          readonly splitCount: number;
          readonly selfDestructOnAttack: boolean;
          readonly turretHeatOnHit: number;
          readonly enraged: boolean;
        }
      | undefined;
  };
  hitFlashController: {
    trigger: (targetId: string, hardness: number, isHardHit: boolean) => number;
    clearTarget: (targetId: string) => void;
  };
  getEntityIdKey: (id: number) => string;
  bossBarBoundsApplied: boolean;
  bossWarningPlateBottomY: number;
  bannerTimerMs: number;
  renderHud: () => void;
  renderWorld: (alpha: number) => void;
  drawAsher: (
    g: RecordingWebGLGraphics,
    asher: SimState['ashers'][number],
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
  ) => void;
  drawBossGroundLayer: (
    g: RecordingWebGLGraphics,
    asher: SimState['ashers'][number],
    renderX: number,
    renderY: number,
    flashVisible: boolean,
  ) => void;
  capturePreStepAsherSnapshots: () => void;
  detectAshlingShieldShatters: () => void;
  detectAsherEnrageTransitions: () => void;
  checkAshlingDebutEmergence: () => void;
  showBanner: (message: string, durationMs: number) => void;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  drawHordeSpecialFx: (fx: RecordingWebGLGraphics, flashVisible: boolean) => void;
  enterUpgradePhase: () => void;
  startNewRun: (seed: number) => void;
  consumeSimEvents: (events: readonly unknown[], overheatedBeforeTick?: boolean) => boolean;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 12,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    ...overrides,
  };
}

function makeSoloTide(groups: TideConfig['groups'], tide = 6): (t: number) => TideConfig {
  return () => ({
    tide,
    name: `Expansion Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Slice 1: 6->12 Ashlings Expansion Base + #7 slag-aegis + Debut Banner', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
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
    vi.restoreAllMocks();
  });

  it('1. Data contract: #7 slag-aegis stats, originality terms, T6 replacement, and T1-T5 zero mutation', () => {
    expect(EXPANSION_ASHLING_IDS).toEqual([
      'slag-aegis',
      'scorch-hexer',
      'ash-warder',
      'flare-skitter',
      'cinder-brood',
      'kiln-ram',
    ]);
    expect(EXPANSION_ASHLINGS).toHaveLength(6);

    const aegis = EXPANSION_ASHLING_BY_ID['slag-aegis'];
    expect(aegis).toBeDefined();
    expect(aegis).toMatchObject({
      id: 'slag-aegis',
      name: '炉盾前卫',
      archetype: 'armored',
      hp: 42,
      shield: 155,
      shieldDamageReduction: 0.78,
      speed: 50,
      contactDamage: 11,
      attackRange: 0,
      attackCooldownSec: 1.5,
      armorHardness: 0.95,
      unshieldedHardness: 0.15,
      shieldBlocksPierce: true,
      knockbackResist: 0.45,
      threatWeight: 2.3,
      visualRadius: 20,
      debutTide: 6,
      debutCue: '阻穿厚盾78%减伤 · 破盾后42血一击即溃',
      debutAccentHex: 0x67e8f9,
      debutSteadyAccentHex: 0x5ea3cc,
    });
    expect(aegis!.debutCue.length).toBeLessThanOrEqual(24);
    expect(aegis!.unshieldedHardness!).toBeLessThan(aegis!.armorHardness);

    // Originality check across all expansion text fields
    const forbidden = /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;
    for (const def of EXPANSION_ASHLINGS) {
      for (const txt of [def.id, def.name, def.debutTitle, def.debutCue]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }
    }

    // Tides 1..5 are 100% untouched
    for (let t = 1; t <= 5; t += 1) {
      const baseTide = TIDES.find((entry) => entry.tideNumber === t)!;
      expect(resolveExpansionTideSpawnGroups(t, baseTide.groups)).toBe(baseTide.groups);
      expect(resolveAshlingDebutForTide(t)).toBeNull();
    }

    // Tide 6 smoothly swaps 1 slag-carapace + 2 ash-dragger into 2 slag-aegis (resolved total <= baseline)
    expect(EXPANSION_TIDE_REPLACEMENTS[6]).toBeDefined();
    const t6Base = TIDES.find((entry) => entry.tideNumber === 6)!;
    const t6Resolved = resolveExpansionTideSpawnGroups(6, t6Base.groups);
    expect(t6Resolved).not.toBe(t6Base.groups);
    const sumByKind = (groups: typeof t6Base.groups, id: string): number =>
      groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
    const baseCarapace = sumByKind(t6Base.groups, 'slag-carapace');
    const baseDragger = sumByKind(t6Base.groups, 'ash-dragger');
    expect(baseCarapace).toBeGreaterThanOrEqual(2);
    expect(baseDragger).toBeGreaterThanOrEqual(2);
    expect(sumByKind(t6Resolved, 'slag-carapace')).toBe(baseCarapace - 1);
    expect(sumByKind(t6Resolved, 'ash-dragger')).toBe(baseDragger - 2);
    const t6BaseSum = t6Base.groups.reduce((acc, g) => acc + g.count, 0);
    const t6ResolvedSum = t6Resolved.reduce((acc, g) => acc + g.count, 0);
    expect(t6ResolvedSum).toBeLessThanOrEqual(t6BaseSum);
    const aegisGroup = t6Resolved.find((g) => g.ashlingId === 'slag-aegis');
    expect(aegisGroup).toEqual({
      ashlingId: 'slag-aegis',
      count: 2,
      startDelaySec: 0.4,
      intervalSec: 4.5,
    });

    expect(ASHLING_DEBUT_BY_TIDE[6]?.ashlingId).toBe('slag-aegis');
    expect(resolveAshlingDebutForTide(6)?.title).toBe('新灰者登场 · 炉盾前卫');
  });

  it('2. Yield-to-SSOT: skips replacement without duplicate spawns when baseGroups already include slag-aegis', () => {
    const alreadyMerged = [
      { ashlingId: 'slag-carapace', count: 1, startDelaySec: 0.5, intervalSec: 5.5 },
      { ashlingId: 'slag-aegis', count: 3, startDelaySec: 1.0, intervalSec: 4.0 },
      { ashlingId: 'ash-dragger', count: 40, startDelaySec: 0, intervalSec: 0.11 },
    ] as const;

    const resolved = resolveExpansionTideSpawnGroups(6, alreadyMerged);
    expect(resolved).toBe(alreadyMerged);
    expect(resolved.filter((g) => g.ashlingId === 'slag-aegis')).toHaveLength(1);
    expect(resolved.find((g) => g.ashlingId === 'slag-aegis')?.count).toBe(3);

    // Resolver prefers tide-sys base ashling defs, falls back to expansion defs, and guards prototype keys
    expect(resolveAshlingDefById('slag-carapace')?.name).toBe('熔甲重灰');
    expect(resolveAshlingDefById('slag-aegis')?.name).toBe('炉盾前卫');
    expect(resolveAshlingDefById('unknown-ashling')).toBeUndefined();
    expect(resolveAshlingDefById('toString')).toBeUndefined();
    expect(resolveAshlingDefById('constructor')).toBeUndefined();

    // Multi-group symmetric reduction: twin ash-dragger groups split reductions evenly (23+23 -> 22+22)
    const twinGroups = [
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 0, intervalSec: 4 },
      { ashlingId: 'ash-dragger', count: 23, startDelaySec: 0, intervalSec: 0.2 },
      { ashlingId: 'ash-dragger', count: 23, startDelaySec: 0.1, intervalSec: 0.2 },
    ] as const;
    const twinResolved = resolveExpansionTideSpawnGroups(6, twinGroups);
    const draggerCounts = twinResolved
      .filter((g) => g.ashlingId === 'ash-dragger')
      .map((g) => g.count);
    expect(draggerCounts).toEqual([22, 22]);
  });

  it('3. Combat feel shift & armorShred contrast: slag-aegis 42 HP / 155 shield @ 78% DR + 0.95->0.15 hardness + 6-turret matchup contrast', () => {
    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    const carapaceSpec = makeDataAsherSpec('slag-carapace', 1);
    expect(aegisSpec.maxHp).toBe(42);
    expect(aegisSpec.maxShield).toBe(155);
    expect(aegisSpec.hardness).toBe(0.95);
    expect(aegisSpec.unshieldedHardness).toBe(0.15);

    // A. Low-shred turret vs high-shred turret shield-break shot count comparison (40 dmg guarantees distinct post-break hit)
    const runBreakTest = (baseArmorShred: number) => {
      const state = createSimState(9101, {
        totalTides: 1,
        enableUpgrades: false,
        baseArmorShred,
        turretSpec: makePrecisionTurret({ damage: 40 }),
        tideProvider: makeSoloTide([
          {
            spec: aegisSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ]),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 320, holdFire: false });
      const aegis = state.ashers[0]!;
      aegis.y = 320;
      aegis.vy = 0;
      aegis.speed = 0;

      const hits: HitEvent[] = [];
      let shieldBreakHitIdx = -1;
      let shotsToBreak = 0;
      let killed = false;

      for (let shot = 0; shot < 30 && !killed; shot += 1) {
        const shieldBefore = aegis.shield;
        state.turret.fireCooldown = 0;
        for (let t = 0; t < 10; t += 1) {
          const evs = stepSim(state, { aimX: aegis.x, aimY: aegis.y, holdFire: t === 0 });
          const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === aegis.id);
          if (hit) {
            hits.push(hit);
            if (shieldBefore > 0) {
              shotsToBreak += 1;
              if (aegis.shield <= 0 && shieldBreakHitIdx === -1) {
                shieldBreakHitIdx = hits.length - 1;
              }
            }
          }
          if (evs.some((e) => e.type === 'kill' && e.targetId === aegis.id)) {
            killed = true;
            break;
          }
          if (hit) {
            break;
          }
        }
      }

      return { hits, shieldBreakHitIdx, shotsToBreak, killed, aegis };
    };

    const lowShred = runBreakTest(0);
    const highShred = runBreakTest(0.65);

    expect(lowShred.killed).toBe(true);
    expect(highShred.killed).toBe(true);
    // Low shred: 40 * (1 - 0.78) = 8.8 shield dmg/shot => 18 shots to crack 155 shield (zero HP lock!)
    // High shred (0.65): effective DR = 0.78 * 0.35 = 0.273 => 29.08 dmg/shot => 6 shots to crack
    expect(lowShred.hits[0]!.shieldDamage).toBeCloseTo(8.8, 4);
    expect(highShred.hits[0]!.shieldDamage).toBeCloseTo(29.08, 4);
    expect(highShred.shotsToBreak).toBeLessThan(lowShred.shotsToBreak);

    // Shielded hit vs post-shield-break hit hardness & flash feel jump
    const shieldedHit = lowShred.hits[0]!;
    expect(shieldedHit.hardness).toBeCloseTo(0.95, 5);
    expect(shieldedHit.flashMs).toBeLessThanOrEqual(40);

    // Post-shield-break hit (shot 18 leaves 26.55 HP -> shot 19 strikes exposed core!)
    const postBreakHit = lowShred.hits[lowShred.shieldBreakHitIdx + 1]!;
    expect(postBreakHit).toBeDefined();
    expect(postBreakHit.hardness).toBeCloseTo(0.15, 5);
    expect(postBreakHit.flashMs).toBe(73);
    expect(postBreakHit.flashMs).toBeGreaterThan(shieldedHit.flashMs + 25);

    // HitFlashController duration jumps cleanly from ~35ms (shielded hard) to 90ms (unshielded soft)
    const flashCtrl = new HitFlashController();
    const shieldedFlashMs = flashCtrl.trigger('aegis-1', shieldedHit.hardness, shieldedHit.armorMitigated > 0);
    const unshieldedFlashMs = flashCtrl.trigger('aegis-2', postBreakHit.hardness, postBreakHit.armorMitigated > 0);
    expect(shieldedFlashMs).toBeLessThanOrEqual(36);
    expect(unshieldedFlashMs).toBe(90);

    // B. @tide-sys [10:50] 42/155@78% turret matchup verification:
    //    (1) ashrain (38% shred) vs ridgebreaker (68% shred) break contrast (zero HP lock)
    const runTurretKillsTarget = (
      turretId: 'ashrain' | 'ridgebreaker' | 'cinderlob',
      targetSpec: typeof aegisSpec,
      targetY = 380,
    ) => {
      const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
      const state = createSimState(9105, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        baseArmorShred: opts.baseArmorShred,
        turretSpec: {
          ...opts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
          heatPerShot: 0,
        },
        tideProvider: makeSoloTide([
          { spec: targetSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ]),
      });
      stepSim(state, { aimX: TURRET_X, aimY: targetY, holdFire: false });
      const target = state.ashers[0]!;
      target.x = TURRET_X;
      target.y = targetY;
      target.vx = 0;
      target.vy = 0;
      target.speed = 0;
      let shotsFired = 0;
      let hitsToBreak = 0;
      let totalHits = 0;
      let killed = false;
      for (let t = 0; t < 360 && !killed; t += 1) {
        const shieldBefore = target.shield;
        const evs = stepSim(state, { aimX: target.x, aimY: target.y, holdFire: true });
        for (let i = 0; i < evs.length; i += 1) {
          const ev = evs[i]!;
          if (ev.type === 'fire') {
            shotsFired += 1;
          } else if (ev.type === 'hit' && ev.targetId === target.id) {
            totalHits += 1;
          }
        }
        if (shieldBefore > 0 && target.shield <= 0 && hitsToBreak === 0) {
          hitsToBreak = totalHits;
        }
        if (evs.some((e) => e.type === 'kill' && e.targetId === target.id)) {
          killed = true;
        }
      }
      return { shotsFired, hitsToBreak, killed };
    };

    const ashrainVsAegis = runTurretKillsTarget('ashrain', aegisSpec);
    const ridgeVsAegis = runTurretKillsTarget('ridgebreaker', aegisSpec);
    expect(ashrainVsAegis.killed).toBe(true);
    expect(ridgeVsAegis.killed).toBe(true);
    expect(ridgeVsAegis.hitsToBreak).toBe(3);
    expect(ashrainVsAegis.hitsToBreak).toBeGreaterThan(ridgeVsAegis.hitsToBreak * 4);

    //    (2) cinderlob kills slag-aegis in 3 shots (direct + burn) vs slag-carapace requiring >= 4 shots
    const cinderVsAegis = runTurretKillsTarget('cinderlob', aegisSpec);
    const cinderVsCarapace = runTurretKillsTarget('cinderlob', carapaceSpec);
    expect(cinderVsAegis.killed).toBe(true);
    expect(cinderVsCarapace.killed).toBe(true);
    expect(cinderVsAegis.shotsFired).toBe(3);
    expect(cinderVsCarapace.shotsFired).toBeGreaterThanOrEqual(4);

    //    (3) mawbore close-range (within 220 road units) 5-pellet burst breaks 155 shield in 1 shot leaving exposed core!
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawState = createSimState(9106, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      baseArmorShred: mawOpts.baseArmorShred,
      turretSpec: {
        ...mawOpts.turretSpec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
      },
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    stepSim(mawState, { aimX: TURRET_X, aimY: 700, holdFire: false });
    const closeAegis = mawState.ashers[0]!;
    closeAegis.x = TURRET_X;
    closeAegis.y = 700; // 160px from TURRET_Y (860) = 213.3 road units < 220 optimalRangeMax
    closeAegis.vx = 0;
    closeAegis.vy = 0;
    closeAegis.speed = 0;
    stepSim(mawState, { aimX: TURRET_X, aimY: 700, holdFire: true });
    for (let t = 0; t < 25 && mawState.projectiles.length > 0; t += 1) {
      stepSim(mawState, { aimX: TURRET_X, aimY: 700, holdFire: false });
    }
    expect(closeAegis.shield).toBe(0);
    expect(closeAegis.hp).toBeGreaterThan(0);
    expect(closeAegis.hp).toBeLessThan(closeAegis.maxHp);
    expect(closeAegis.hardness).toBeCloseTo(0.15, 5);

    // Regression guard: slag-carapace without unshieldedHardness retains 0.9 * 0.75 = 0.675 after break
    const carapaceHardness = computeAshlingEffectiveHardness(
      {
        kind: 'slag-carapace',
        tidebringerId: undefined,
        hardness: 0.9,
        baseHardness: 0.9,
        unshieldedHardness: undefined,
        armor: 0,
        shield: 0,
        maxShield: 155,
      },
      computeHardness,
    );
    expect(carapaceHardness).toBeCloseTo(0.675, 5);
  });

  it('4. ?tide=6 deterministic replay: spawns slag-aegis cleanly, bit-identical twin hashes, JSON round-trip, unshieldedHardness hash sensitivity', () => {
    const t6Config = getDefaultTideConfig(6);
    expect(t6Config.groups.some((g) => g.spec.id === 'slag-aegis' && g.count === 2)).toBe(true);

    const runTide6 = (seed: number) => {
      const state = createSimState(seed, { startTide: 6, enableUpgrades: true });
      const hashes: string[] = [hashSimState(state)];
      let sawSlagAegis = false;

      for (let t = 0; t < 240; t += 1) {
        const target = state.ashers
          .filter((a) => a.hp > 0)
          .sort((a, b) => b.y - a.y)[0];
        stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 260,
          holdFire: target !== undefined && t % 5 !== 0,
        });
        if (state.ashers.some((a) => a.kind === 'slag-aegis')) {
          sawSlagAegis = true;
        }
        hashes.push(hashSimState(state));
      }

      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(state));
      return { state, hashes, sawSlagAegis };
    };

    const runA = runTide6(20261130);
    const runB = runTide6(20261130);
    expect(runA.sawSlagAegis).toBe(true);
    expect(runA.hashes).toEqual(runB.hashes);

    // Mutating unshieldedHardness on a live asher MUST change hashSimState
    const liveAegis = runA.state.ashers.find((a) => a.kind === 'slag-aegis');
    expect(liveAegis).toBeDefined();
    const baseHash = hashSimState(runA.state);
    const prevUh = liveAegis!.unshieldedHardness;
    liveAegis!.unshieldedHardness = 0.42;
    expect(hashSimState(runA.state)).not.toBe(baseHash);
    liveAegis!.unshieldedHardness = prevUh;
    expect(hashSimState(runA.state)).toBe(baseHash);

    // Mutating unshieldedHardness on a pendingSpawn spec MUST change hashSimState
    const freshT6 = createSimState(20261130, { startTide: 6, enableUpgrades: false });
    const pendingIdx = freshT6.tideState.pendingSpawns.findIndex((p) => p.spec.id === 'slag-aegis');
    expect(pendingIdx).toBeGreaterThanOrEqual(0);
    const baseFreshHash = hashSimState(freshT6);
    const origEntry = freshT6.tideState.pendingSpawns[pendingIdx]!;
    freshT6.tideState.pendingSpawns[pendingIdx] = {
      ...origEntry,
      spec: { ...origEntry.spec, unshieldedHardness: 0.77 },
    };
    expect(hashSimState(freshT6)).not.toBe(baseFreshHash);
  });

  it('5. Slag-Aegis visuals & shield-shatter FX: flat-chamfered 2.72r+ barricade <=38 tris, hull contraction, zero 0x67e8f9 when broken, NaN guard, batched shatter, WCAG >= 3.0:1, monotonic 0/25/50/100%', () => {
    const r = 20;
    const shieldedVerts = new Float64Array(24);
    const brokenVerts = new Float64Array(24);

    const shieldedCount = writeExpansionAshlingHullVerts(
      { kind: 'slag-aegis', shield: 155, maxShield: 155 },
      270,
      360,
      r,
      0,
      shieldedVerts,
    );
    const brokenCount = writeExpansionAshlingHullVerts(
      { kind: 'slag-aegis', shield: 0, maxShield: 155 },
      270,
      360,
      r,
      0,
      brokenVerts,
    );
    expect(shieldedCount).toBe(6);
    expect(brokenCount).toBe(8);
    expect(
      writeExpansionAshlingHullVerts(
        { kind: 'slag-carapace', shield: 155, maxShield: 155 },
        270,
        360,
        r,
        0,
        brokenVerts,
      ),
    ).toBe(0);

    const measureSpanX = (verts: Float64Array, count: number): number => {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < count; i += 1) {
        const x = verts[i * 2]!;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      return maxX - minX;
    };
    const shieldedWidth = measureSpanX(shieldedVerts, shieldedCount);
    const brokenWidth = measureSpanX(brokenVerts, brokenCount);
    expect(shieldedWidth).toBeCloseTo(r * 2.4, 3);
    expect(brokenWidth).toBeCloseTo(r * 1.44, 3);
    expect(brokenWidth).toBeLessThanOrEqual(shieldedWidth * 0.64); // >= 36% narrower on break

    // Shielded overlay draws broad flat-chamfered barricade (>= 2.6r wide, <= 38 overlay tris)
    // with >= 12 dark-steel & >= 12 cyan triangles below cy + 0.5r and 0 strokePath
    const g = new RecordingWebGLGraphics();
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 155, maxShield: 155 },
      270,
      360,
      r,
      0,
      true,
      1,
      200,
    );
    expect(g.strokePathCount).toBe(0);
    expect(g.triangles.length).toBeLessThanOrEqual(38);
    expect(g.triangles.length).toBe(30); // 12 dark-steel + 12 cyan bevel + 6 gold barricade bolts
    const darkWallTris = g.triangles.filter(
      (t) => t.color === 0x1e293b && (t.y0 + t.y1 + t.y2) / 3 > 360 + r * 0.5,
    );
    const cyanWallTris = g.triangles.filter(
      (t) => t.color === 0x67e8f9 && (t.y0 + t.y1 + t.y2) / 3 > 360 + r * 0.5,
    );
    expect(darkWallTris.length).toBeGreaterThanOrEqual(12);
    expect(cyanWallTris.length).toBeGreaterThanOrEqual(12);
    let minWallX = Number.POSITIVE_INFINITY;
    let maxWallX = Number.NEGATIVE_INFINITY;
    for (const tri of cyanWallTris) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        if (x < minWallX) minWallX = x;
        if (x > maxWallX) maxWallX = x;
      }
    }
    expect(maxWallX - minWallX).toBeGreaterThanOrEqual(r * 2.6);

    // NaN radius guard emits 0 triangles cleanly
    g.clear();
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 190, maxShield: 190 },
      270,
      360,
      Number.NaN,
      0,
      true,
      1,
      200,
    );
    expect(g.triangles).toHaveLength(0);
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 0, maxShield: 190 },
      270,
      360,
      Number.NaN,
      0,
      true,
      1,
      200,
    );
    expect(g.triangles).toHaveLength(0);

    // Shielded barricade cyan bevel & gold bolts honor Flash-OFF steady (#5ea3cc / #d99226)
    // and strict 0/25/50/100% WCAG & independent monotonic luminance curves
    const cyanRimLums: number[] = [];
    const goldStudLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawSlagAegisDetailOverlay(
        g,
        { kind: 'slag-aegis', shield: 190, maxShield: 190 },
        270,
        360,
        r,
        0,
        fOn,
        fInt,
        200,
      );
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.length).toBeLessThanOrEqual(38);
      const shieldHighlights = g.triangles.filter(
        (t) =>
          t.color !== 0x1e293b &&
          t.color !== 0x475569 &&
          t.color !== 0x94a3b8 &&
          (t.y0 + t.y1 + t.y2) / 3 > 360 + r * 0.5,
      );
      // Separate cool cyan barricade bevel (b > r) from warm gold diamond bolts (r > b)
      const cyanRimTris = shieldHighlights.filter((t) => (t.color & 0xff) > ((t.color >>> 16) & 0xff));
      const goldStudTris = shieldHighlights.filter((t) => ((t.color >>> 16) & 0xff) > (t.color & 0xff));
      expect(cyanRimTris.length).toBe(12);
      expect(goldStudTris.length).toBe(6);
      if (!fOn) {
        expect(cyanRimTris.every((t) => t.color === 0x5ea3cc)).toBe(true);
        expect(goldStudTris.every((t) => t.color === 0xd99226)).toBe(true);
      } else if (fInt === 1) {
        expect(cyanRimTris.every((t) => t.color === 0x67e8f9)).toBe(true);
        expect(goldStudTris.every((t) => t.color === 0xfde68a)).toBe(true);
      }
      for (const t of shieldHighlights) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      cyanRimLums.push(
        Math.max(...cyanRimTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
      goldStudLums.push(
        Math.max(...goldStudTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < cyanRimLums.length; i += 1) {
      expect(cyanRimLums[i]!).toBeGreaterThanOrEqual(cyanRimLums[i - 1]! - 1e-6);
      expect(goldStudLums[i]!).toBeGreaterThanOrEqual(goldStudLums[i - 1]! - 1e-6);
    }

    // Unshielded overlay: pulse < 2.0 Hz, zero 0x67e8f9, steady Flash-OFF, WCAG >= 3.0:1, monotonic 0/25/50/100%
    expect(SLAG_AEGIS_CORE_PULSE_HZ).toBeLessThan(2.0);
    const gOffT0 = new RecordingWebGLGraphics();
    const gOffT1 = new RecordingWebGLGraphics();
    drawSlagAegisDetailOverlay(gOffT0, { kind: 'slag-aegis', shield: 0, maxShield: 190 }, 270, 360, r, 0, false, 0, 0);
    drawSlagAegisDetailOverlay(gOffT1, { kind: 'slag-aegis', shield: 0, maxShield: 190 }, 270, 360, r, 0, false, 0, 333);
    expect(gOffT0.strokePathCount).toBe(0);
    expect(gOffT0.triangles.filter((t) => t.color === 0x67e8f9)).toHaveLength(0);
    expect(gOffT0.triangles).toEqual(gOffT1.triangles); // strictly steady Flash-OFF

    const coreLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawSlagAegisDetailOverlay(
        g,
        { kind: 'slag-aegis', shield: 0, maxShield: 190 },
        270,
        360,
        r,
        0,
        fOn,
        fInt,
        166, // near peak of 1.5 Hz pulse
      );
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.filter((t) => t.color === 0x67e8f9)).toHaveLength(0);
      const warmCoreTris = g.triangles.filter((t) => t.color !== 0x1b1412);
      expect(warmCoreTris.length).toBeGreaterThan(8);
      for (const t of warmCoreTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      coreLums.push(
        Math.max(...warmCoreTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < coreLums.length; i += 1) {
      expect(coreLums[i]!).toBeGreaterThanOrEqual(coreLums[i - 1]! - 1e-6);
    }

    // AshlingShieldShatterPool lifecycle, bounded capacity, WCAG >= 3.0:1, monotonicity, zero strokePath
    const pool = new AshlingShieldShatterPool();
    for (let k = 0; k < MAX_SHIELD_SHATTER_BURSTS + 3; k += 1) {
      pool.triggerShieldShatter(200 + k * 10, 320, 20);
    }
    expect(pool.getActiveCount()).toBe(MAX_SHIELD_SHATTER_BURSTS);
    pool.reset();
    expect(pool.getActiveCount()).toBe(0);

    pool.triggerShieldShatter(270, 360, 20);
    expect(pool.getActiveCount()).toBe(1);

    const shatterLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      pool.draw(g, fOn, fInt);
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.length).toBeGreaterThanOrEqual(32 + 4 * 6); // 16-seg ring + 4 shards
      const highlightTris = g.triangles.filter(
        (t) => t.color !== 0x1e293b && t.color !== 0x475569,
      );
      expect(highlightTris.length).toBeGreaterThanOrEqual(32);
      for (const t of highlightTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      shatterLums.push(
        Math.max(...highlightTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < shatterLums.length; i += 1) {
      expect(shatterLums[i]!).toBeGreaterThanOrEqual(shatterLums[i - 1]! - 1e-6);
    }

    // Ring expires cleanly at SHIELD_SHATTER_RING_LIFE_MS while shards continue until SHIELD_SHATTER_LIFE_MS
    // Batched color passes: 3 fillStyle switches for 4 shards (down from 12)
    pool.update(SHIELD_SHATTER_RING_LIFE_MS);
    expect(pool.getActiveCount()).toBe(1);
    g.clear();
    pool.draw(g, true, 1);
    expect(g.triangles.length).toBe(4 * 6); // 4 shards x 3 quads x 2 tris, ring gone!
    expect(g.fillStyleCallCount).toBe(3); // 3 batched color passes across all 4 shards
    pool.update(SHIELD_SHATTER_LIFE_MS - SHIELD_SHATTER_RING_LIFE_MS + 1);
    expect(pool.getActiveCount()).toBe(0);

    // Guardrail + top/bottom/corner clipping: NEVER bleeds outside [ROAD_LEFT, ROAD_RIGHT] x [74, 820]
    const clipBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 74, maxY: 820 };
    pool.triggerShieldShatter(ROAD_LEFT + 12, 84, 20);
    pool.triggerShieldShatter(ROAD_RIGHT - 12, 84, 20);
    pool.triggerShieldShatter(ROAD_LEFT + 12, 810, 20);
    pool.triggerShieldShatter(ROAD_RIGHT - 12, 810, 20);
    pool.update(120);
    g.clear();
    pool.draw(g, true, 1, clipBounds);
    expect(g.strokePathCount).toBe(0);
    expect(g.triangles.length).toBeGreaterThan(20);
    for (const tri of g.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(74 - 1e-6);
        expect(y).toBeLessThanOrEqual(820 + 1e-6);
      }
    }

    // Degenerate / NaN / +Infinity radius & stride safety in drawSlagAegisDetailOverlay
    g.clear();
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 190, maxShield: 190 },
      270,
      360,
      Number.NaN,
      0,
      true,
      1,
      200,
    );
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 190, maxShield: 190 },
      270,
      360,
      Number.POSITIVE_INFINITY,
      0,
      true,
      1,
      200,
    );
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 0, maxShield: 190 },
      270,
      360,
      Number.POSITIVE_INFINITY,
      0,
      true,
      1,
      200,
    );
    expect(g.triangles).toHaveLength(0);
    expect(g.rects).toHaveLength(0);

    // Non-finite stride is sanitized to 0 (all emitted rects/triangles stay finite)
    g.clear();
    drawSlagAegisDetailOverlay(
      g,
      { kind: 'slag-aegis', shield: 190, maxShield: 190 },
      270,
      360,
      r,
      Number.NaN,
      true,
      1,
      200,
    );
    expect(g.triangles.length).toBeGreaterThan(0);
    expect(g.rects.length).toBeGreaterThan(0);
    for (const rect of g.rects) {
      expect(Number.isFinite(rect.x) && Number.isFinite(rect.y)).toBe(true);
    }

    // Degenerate / NaN clipBounds safely skips all triangles
    g.clear();
    pool.draw(g, true, 1, { minX: 490, maxX: 50, minY: 74, maxY: 820 });
    pool.draw(g, true, 1, { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 });
    expect(g.triangles).toHaveLength(0);
    pool.reset();
  });

  it('6. Debut banner arrival-synced trigger (onSpeciesEmerged), compact h=46 plate WCAG/monotonicity, and AshtideScene ?tide=6 lifecycle', () => {
    expect(ASHLING_DEBUT_PLATE_HEIGHT).toBe(46);
    expect(ASHLING_DEBUT_CLEAR_Y).toBe(ASHLING_DEBUT_PLATE_BASE_Y + ASHLING_DEBUT_PLATE_HEIGHT + 4);
    expect(ASHLING_DEBUT_CLEAR_Y).toBe(124);

    const ctrl = new AshlingDebutBannerController();
    const ref0 = ctrl.getViewState();
    expect(ref0.active).toBe(false);

    // onSpeciesEmerged does NOT fire on empty highway, offscreen or banner-occluded asher (y - r < ASHLING_DEBUT_CLEAR_Y),
    // non-finite / negative radius, dead asher, non-debut tide, or stress mode
    expect(ctrl.onSpeciesEmerged(6, [], ASHLING_DEBUT_CLEAR_Y, false)).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: -20, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: TOP_ENGAGE_Y - 19, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: ASHLING_DEBUT_CLEAR_Y + 19.9, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: Number.NaN, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: 180, radius: -5 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 0, y: 160, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        1,
        [{ kind: 'slag-aegis', hp: 34, y: 160, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: 160, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        true,
      ),
    ).toBe(false);
    expect(ctrl.getViewState().active).toBe(false);

    // Fires on the exact tick a live slag-aegis clears below the banner (y - r >= ASHLING_DEBUT_CLEAR_Y => y >= 144 for r=20);
    // second call in same run is ignored; zero-GC reused scratch
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [
          { kind: 'ash-dragger', hp: 30, y: 200, radius: 12 },
          { kind: 'slag-aegis', hp: 34, y: ASHLING_DEBUT_CLEAR_Y + 20, radius: 20 },
        ],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(true);
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: 180, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(false);
    const ref1 = ctrl.getViewState();
    expect(ref1).toBe(ref0);
    expect(ref1.active).toBe(true);
    expect(ref1.ashlingId).toBe('slag-aegis');
    expect(ref1.title).toBe('新灰者登场 · 炉盾前卫');
    expect(ref1.plateHeight).toBe(46);

    // Never overlaps top HUD bar (y=0..67) across ENTIRE lifecycle (t=0, fade-in, hold, fade-out)
    expect(ref1.plateY).toBeGreaterThanOrEqual(68);
    for (const stepMs of [10, 30, 40, ASHLING_DEBUT_FADE_IN_MS - 80]) {
      ctrl.update(stepMs);
      expect(ctrl.getViewState().plateY).toBeGreaterThanOrEqual(68);
    }
    expect(ctrl.getViewState().alpha).toBeCloseTo(1, 5);
    expect(ctrl.getViewState().plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);

    // Plate rendering across 0/25/50/100%: zero strokePath, WCAG >= 3.0:1, monotonic luminance
    const g = new RecordingWebGLGraphics();
    const plateAccentLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawAshlingDebutBannerPlate(g, ctrl.getViewState(), 540, fOn, fInt);
      expect(g.strokePathCount).toBe(0);
      expect(g.rects.length).toBeGreaterThanOrEqual(5);
      const accentRects = g.rects.filter((r) => r.color !== 0x0c0f15);
      expect(accentRects.length).toBeGreaterThanOrEqual(4);
      for (const rect of accentRects) {
        expect(contrastRatioHex(rect.color, rect.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      plateAccentLums.push(
        Math.max(...accentRects.map((r) => hexRelLum(blendOverBg(r.color, r.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < plateAccentLums.length; i += 1) {
      expect(plateAccentLums[i]!).toBeGreaterThanOrEqual(plateAccentLums[i - 1]! - 1e-6);
    }

    // Advances cleanly through hold & fade-out (plateY >= 68 throughout) and expires at ASHLING_DEBUT_TOTAL_MS
    ctrl.update(ASHLING_DEBUT_HOLD_MS + 100);
    expect(ctrl.getViewState().active).toBe(true);
    expect(ctrl.getViewState().alpha).toBeLessThan(1);
    expect(ctrl.getViewState().plateY).toBeGreaterThanOrEqual(68);
    ctrl.update(260);
    expect(ctrl.getViewState().plateY).toBeGreaterThanOrEqual(68);
    ctrl.update(ASHLING_DEBUT_TOTAL_MS);
    expect(ctrl.getViewState().active).toBe(false);

    // Reset allows triggering again on a new run
    ctrl.reset();
    expect(
      ctrl.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: ASHLING_DEBUT_CLEAR_Y + 20, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(true);

    // Real AshtideScene integration with ?tide=6: does NOT fire on empty t=0 highway or while behind banner (y=74..120);
    // triggers on the exact tick slag-aegis clears below ASHLING_DEBUT_CLEAR_Y (y - r >= 124) unobstructed!
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '?tide=6&seed=777' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    s.worldGfx = new RecordingWebGLGraphics();
    s.fxGfx = new RecordingWebGLGraphics();
    s.hudGfx = new RecordingWebGLGraphics();

    expect(s.sim.tide).toBe(6);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

    // Advance Tide 6 until first slag-aegis fully clears below ASHLING_DEBUT_CLEAR_Y (124)
    let emergedAtTick = -1;
    let firstAegisYOnTrigger = Number.NEGATIVE_INFINITY;
    for (let tick = 1; tick <= 600; tick += 1) {
      scene.update(tick * 17, FIXED_DT_MS);
      const aegis = s.sim.ashers.find((a) => a.kind === 'slag-aegis');
      const bannerActive = s.ashlingDebutBanner.getViewState().active;
      if (aegis === undefined || aegis.y - aegis.radius < ASHLING_DEBUT_CLEAR_Y) {
        expect(bannerActive).toBe(false);
      } else {
        expect(bannerActive).toBe(true);
        emergedAtTick = tick;
        firstAegisYOnTrigger = aegis.y;
        break;
      }
    }
    expect(emergedAtTick).toBeGreaterThan(120); // startDelaySec=0.4 + march until top edge clears y=124
    expect(firstAegisYOnTrigger - 20).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(128); // 120 + 8

    // Banner remains active while slag-aegis advances unobstructed below the banner plate
    for (let step = 1; step <= 120; step += 1) {
      scene.update((emergedAtTick + step) * 17, FIXED_DT_MS);
    }
    const advancingAegis = s.sim.ashers.find((a) => a.kind === 'slag-aegis');
    expect(advancingAegis).toBeDefined();
    expect(advancingAegis!.y).toBeGreaterThan(160);
    expect(advancingAegis!.y).toBeLessThan(320);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);

    // Routine toast suppression while debut banner is active (prove real active routine banner gets suppressed)
    const onboardingProbe = s as unknown as {
      bannerTimerMs: number;
      onboardingFlow: OnboardingFlowController;
      isDevJumpMode: () => boolean;
      showBanner: (message: string, durationMs: number) => void;
    };
    const origBannerTimerMs = onboardingProbe.bannerTimerMs;
    const origOnboardingFlow = onboardingProbe.onboardingFlow;
    onboardingProbe.showBanner('第 6 潮 来袭', 800);
    expect(s.bannerLabel.visible).toBe(true);
    s.hudGfx.clear();
    s.renderHud();
    expect(s.hudGfx.strokePathCount).toBe(0);
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.ashlingDebutCueLabel.visible).toBe(true);
    expect(s.bannerLabel.visible).toBe(false); // suppressed while debut banner owns y=[74..120]
    expect(s.hudGfx.rects.filter((rect) => rect.color === 0x0c0e13)).toHaveLength(0); // zero routine banner plate drawn
    expect(s.onboardingStepTagLabel.visible).toBe(false); // onboarding HUD suppressed during Debut
    expect(s.onboardingPromptLabel.visible).toBe(false);

    // True positive + negative guard: with routine banner expired (bannerTimerMs=0) and a real enabled
    // OnboardingFlowController on a non-dev-jump run, Debut Banner suppresses onboarding HUD while active,
    // and dismissing Debut immediately reveals the onboarding banner (proving no false-positive masking).
    const devJumpSpy = vi.spyOn(onboardingProbe, 'isDevJumpMode').mockReturnValue(false);
    onboardingProbe.bannerTimerMs = 0;
    onboardingProbe.onboardingFlow = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      disabled: false,
    });
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.onboardingStepTagLabel.visible).toBe(false);
    expect(s.onboardingPromptLabel.visible).toBe(false);

    // Reverse check: dismissing Debut immediately exposes the real onboarding banner
    s.ashlingDebutBanner.dismiss();
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.onboardingStepTagLabel.visible).toBe(true);
    expect(s.onboardingPromptLabel.visible).toBe(true);

    // Restore scene state & re-arm Tide 6 debut banner for subsequent Boss HUD mutual-exclusion check
    devJumpSpy.mockRestore();
    onboardingProbe.bannerTimerMs = origBannerTimerMs;
    onboardingProbe.onboardingFlow = origOnboardingFlow;
    s.ashlingDebutBanner.reset();
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);

    // When Boss HUD (bossWarning or bossBar) activates, debut labels hide with zero overlap
    s.bossBarBoundsApplied = true;
    s.bossWarningPlateBottomY = 284;
    const bossPres = (
      s as unknown as {
        bossPresentation: {
          getState: () => {
            warning: { warningActive: boolean; bannerAlpha: number };
            bar: { visible: boolean; alpha: number };
          };
        };
      }
    ).bossPresentation;
    const origGetState = bossPres.getState.bind(bossPres);
    vi.spyOn(bossPres, 'getState').mockReturnValue({
      ...origGetState(),
      bar: { ...origGetState().bar, visible: true, alpha: 1 },
    } as ReturnType<typeof origGetState>);
    s.renderHud();
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.ashlingDebutCueLabel.visible).toBe(false);
    vi.restoreAllMocks();
    s.bossBarBoundsApplied = false;
    s.bossWarningPlateBottomY = 0;

    // Breaking a slag-aegis shield in real AshtideScene.update triggers ashlingShatterPool cleanly (non-lethal break leaves core alive)
    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    s.sim = createSimState(8801, {
      totalTides: 1,
      enableUpgrades: false,
      baseArmorShred: 1,
      turretSpec: makePrecisionTurret({ damage: 170 }),
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 2, spawnIntervalTicks: 120, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    // Advance past any prior hitstop window so the solo slag-aegis spawns deterministically
    for (let w = 0; w < 6 && s.sim.ashers.length === 0; w += 1) {
      scene.update(16 + w * 20, FIXED_DT_MS);
    }
    const liveAegis = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    expect(liveAegis).toBeDefined();
    liveAegis.y = 320;
    s.aimX = liveAegis.x;
    s.aimY = liveAegis.y;
    s.pointerDownLeft = true;

    let shattered = false;
    for (let step = 0; step < 12; step += 1) {
      scene.update(50 + step * 17, FIXED_DT_MS);
      if (s.ashlingShatterPool.getActiveCount() > 0) {
        shattered = true;
        break;
      }
    }
    expect(shattered).toBe(true);
    expect(s.fxGfx.strokePathCount).toBe(0);

    // One-shot shield-break kill (damage=300, shred=1) AND DoT kill-only event BOTH trigger shatter cleanly
    s.ashlingShatterPool.reset();
    s.pointerDownLeft = false;
    s.sim = createSimState(8802, {
      totalTides: 1,
      enableUpgrades: false,
      baseArmorShred: 1,
      turretSpec: makePrecisionTurret({ damage: 300 }),
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 2, spawnIntervalTicks: 120, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    // Advance past any prior hitstop window so the solo slag-aegis spawns deterministically
    for (let w = 0; w < 6 && s.sim.ashers.length === 0; w += 1) {
      scene.update(400 + w * 20, FIXED_DT_MS);
    }
    const oneShotAegis = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    expect(oneShotAegis).toBeDefined();
    oneShotAegis.y = 320;
    s.aimX = oneShotAegis.x;
    s.aimY = oneShotAegis.y;
    s.pointerDownLeft = true;
    let oneShotShattered = false;
    for (let step = 0; step < 12; step += 1) {
      scene.update(550 + step * 20, FIXED_DT_MS);
      if (s.ashlingShatterPool.getActiveCount() > 0 && s.sim.ashers.length === 0) {
        oneShotShattered = true;
        break;
      }
    }
    expect(oneShotShattered).toBe(true);

    // DoT kill-only event (no hit event emitted) on a tracked shielded slag-aegis triggers shatter via case 'kill'
    s.ashlingShatterPool.reset();
    s.recordPreShieldedAegisId(9991);
    s.consumeSimEvents([
      {
        type: 'kill',
        targetId: 9991,
        kind: 'slag-aegis',
        x: 270,
        y: 340,
        radius: 20,
        angle: 0,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 28,
      },
    ]);
    expect(s.ashlingShatterPool.getActiveCount()).toBe(1);
    expect(s.hasPreShieldedAegisId(9991)).toBe(false);

    // Upgrade phase hides debut banner & clears shatter pool / shield snapshot buffer
    s.enterUpgradePhase();
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.ashlingShatterPool.getActiveCount()).toBe(0);
    expect(s.preShieldedAegisCount).toBe(0);

    // Restarting run resets shown set cleanly (inactive at empty t=0, re-triggers when slag-aegis clears banner)
    s.startNewRun(778);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(
      s.ashlingDebutBanner.onSpeciesEmerged(
        6,
        [{ kind: 'slag-aegis', hp: 34, y: ASHLING_DEBUT_CLEAR_Y + 20, radius: 20 }],
        ASHLING_DEBUT_CLEAR_Y,
        false,
      ),
    ).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);

    // Shutdown resets cleanly
    s.events.emit('shutdown');
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.ashlingShatterPool.getActiveCount()).toBe(0);
    expect(s.preShieldedAegisCount).toBe(0);
  });

  it('7. 150-asher mixed horde including slag-aegis: deterministic 180-tick smoke with zero NaN or out-of-bounds', () => {
    const makeMixed150Provider = (): ((tide: number) => TideConfig) => () => ({
      tide: 6,
      name: '150 混合灰潮冒烟',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        { spec: makeDataAsherSpec('slag-aegis', 1.04), count: 16, spawnIntervalTicks: 2, startDelayTicks: 0 },
        { spec: makeDataAsherSpec('ash-dragger', 1.04), count: 80, spawnIntervalTicks: 1, startDelayTicks: 0 },
        { spec: makeDataAsherSpec('cinder-dart', 1.04), count: 24, spawnIntervalTicks: 2, startDelayTicks: 2 },
        { spec: makeDataAsherSpec('fissure-husk', 1.04), count: 14, spawnIntervalTicks: 3, startDelayTicks: 4 },
        { spec: makeDataAsherSpec('ember-spitter', 1.04), count: 10, spawnIntervalTicks: 4, startDelayTicks: 6 },
        { spec: makeDataAsherSpec('slag-carapace', 1.04), count: 6, spawnIntervalTicks: 5, startDelayTicks: 8 },
      ],
    });

    const runSmoke = (seed: number): { readonly state: SimState; readonly finalHash: string } => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        baseArmorShred: 0.35,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 38,
          fireRate: 10,
          pierce: 2,
        },
        tideProvider: makeMixed150Provider(),
      });
      expect(state.tideState.totalToSpawn).toBe(150);

      // Under R50-D1 non-Boss entry-line backpressure, 150 mixed units rate-limit cleanly
      // through the highway entry line without stacking; step 360 ticks so >= 120 enter cleanly.
      for (let t = 0; t < 360 && state.phase === 'combat'; t += 1) {
        const laneX = HIGHWAY_LANES[t % HIGHWAY_LANES.length]!;
        stepSim(state, {
          aimX: laneX,
          aimY: 240 + (t % 5) * 40,
          holdFire: true,
        });
      }

      for (const a of state.ashers) {
        expect(Number.isFinite(a.x)).toBe(true);
        expect(Number.isFinite(a.y)).toBe(true);
        expect(Number.isFinite(a.hp)).toBe(true);
        expect(Number.isFinite(a.shield)).toBe(true);
        expect(Number.isFinite(a.hardness)).toBe(true);
        expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1);
        expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT + 1);
      }
      expect(Number.isFinite(state.hp)).toBe(true);
      expect(Number.isFinite(state.turret.heat)).toBe(true);

      return { state, finalHash: hashSimState(state) };
    };

    const smokeA = runSmoke(20261130);
    const smokeB = runSmoke(20261130);
    expect(smokeA.finalHash).toBe(smokeB.finalHash);
    expect(smokeA.state.tideState.spawnedCount).toBeGreaterThanOrEqual(120);
    expect(smokeA.state.ashers.some((a) => a.kind === 'slag-aegis')).toBe(true);
  });

  it('8. Tide 6 crowd-separation invariant (tide-core contract): 0 crushed pairs (< 0.55 sumR) and 0 >=3s stalls', () => {
    const state = createSimState(20261129, {
      startTide: 6,
      totalTides: 6,
      enableUpgrades: false,
      maxHp: 5000,
    });

    const engagedSinceTick = new Map<number, number>();
    const lastProgressY = new Map<number, { y: number; tick: number }>();
    let crushedCount = 0;
    let stalledCount = 0;
    let sawSlagAegisOnHighway = false;

    for (let tick = 1; tick <= 900 && state.phase === 'combat'; tick += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });

      const active = state.ashers.filter((a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6);
      for (const a of active) {
        if (a.kind === 'slag-aegis') {
          sawSlagAegisOnHighway = true;
        }
        // Only moving ashers should be tracked for traffic stalls (ranged ember-spitters stop intentionally at stopRange with vy === 0)
        if (a.vy <= 0) {
          continue;
        }
        if (!engagedSinceTick.has(a.id)) {
          engagedSinceTick.set(a.id, tick);
          lastProgressY.set(a.id, { y: a.y, tick });
        } else {
          const prev = lastProgressY.get(a.id)!;
          if (a.y - prev.y >= 1.0) {
            lastProgressY.set(a.id, { y: a.y, tick });
          } else if (tick - prev.tick >= 180) {
            stalledCount += 1;
          }
        }
      }

      // Check separation on pairs that have both been moving on the highway for >= 15 ticks
      for (let i = 0; i < active.length; i += 1) {
        const a = active[i]!;
        if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
        for (let j = i + 1; j < active.length; j += 1) {
          const b = active[j]!;
          if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          const minAllowed = 0.55 * (a.radius + b.radius);
          if (dist < minAllowed) {
            crushedCount += 1;
          }
        }
      }
    }

    expect(sawSlagAegisOnHighway).toBe(true);
    expect(crushedCount).toBe(0);
    expect(stalledCount).toBe(0);
  });

  it('9. R1.5 Visual & LOD hardening (C2-1, C2-3, C3-2): kiln-ram & flare-skitter elite LOD + 50% enrage notch, scorch-hexer thermal marker/hull, slag-aegis <=72 total tris + proportional bars + swarm_lod Flash-OFF', () => {
    // A. C2-1: kiln-ram & flare-skitter promote to 'elite' even at activeCount = 80 and y = 200 / 700
    const kilnRamSnap = {
      kind: 'kiln-ram',
      archetype: 'crawler' as const,
      y: 200,
      radius: 18,
      hp: 260,
      maxHp: 260,
      armor: 0,
      shield: 0,
      maxShield: 0,
      isBoss: false,
      enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
      enraged: false,
    };
    const flareSkitterSnap = {
      kind: 'flare-skitter',
      archetype: 'sprinter' as const,
      y: 200,
      radius: 11,
      hp: 26,
      maxHp: 26,
      armor: 0,
      shield: 0,
      maxShield: 0,
      isBoss: false,
      selfDestructOnAttack: true,
    };
    const routineDraggerSnap = {
      kind: 'ash-dragger',
      archetype: 'crawler' as const,
      y: 200,
      radius: 12,
      hp: 30,
      maxHp: 30,
      armor: 0,
      shield: 0,
      maxShield: 0,
      isBoss: false,
    };

    for (const yPos of [200, 700]) {
      const kilnLod = classifyHordeEntityLod({ ...kilnRamSnap, y: yPos }, 80, DEFAULT_DEFENSE_LINE_Y);
      const flareLod = classifyHordeEntityLod({ ...flareSkitterSnap, y: yPos }, 80, DEFAULT_DEFENSE_LINE_Y);
      expect(kilnLod).toBe('elite');
      expect(flareLod).toBe('elite');
      expect(shouldDrawEntityHealthBar({ ...kilnRamSnap, y: yPos }, kilnLod, 80)).toBe(true);
      expect(shouldDrawEntityHealthBar({ ...flareSkitterSnap, y: yPos }, flareLod, 80)).toBe(true);
    }
    // Routine crawler still enters swarm_lod at activeCount = 80, y = 200
    expect(classifyHordeEntityLod(routineDraggerSnap, 80, DEFAULT_DEFENSE_LINE_Y)).toBe('swarm_lod');

    // Also verify flag-only / kind-only promotion variants
    expect(
      classifyHordeEntityLod(
        { ...routineDraggerSnap, kind: 'custom-enrager', enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2 } },
        80,
      ),
    ).toBe('elite');
    expect(
      classifyHordeEntityLod({ ...routineDraggerSnap, kind: 'custom-enrager', enraged: true }, 80),
    ).toBe('elite');
    expect(
      classifyHordeEntityLod({ ...routineDraggerSnap, kind: 'kiln-ram' }, 80),
    ).toBe('elite');
    expect(
      classifyHordeEntityLod(
        { ...routineDraggerSnap, archetype: 'sprinter', kind: 'custom-bomber', selfDestructOnAttack: true },
        80,
      ),
    ).toBe('elite');
    expect(
      classifyHordeEntityLod({ ...routineDraggerSnap, archetype: 'sprinter', kind: 'flare-skitter' }, 80),
    ).toBe('elite');

    // B. getEliteVisualMarker thermal-orange colors for #8 scorch-hexer vs acid-lime for ember-spitter
    const scorchMarker = getEliteVisualMarker('spitter', false, 300, DEFAULT_DEFENSE_LINE_Y, undefined, 'scorch-hexer');
    const acidMarker = getEliteVisualMarker('spitter', false, 300, DEFAULT_DEFENSE_LINE_Y);
    expect(scorchMarker).not.toBeNull();
    expect(acidMarker).not.toBeNull();
    expect(scorchMarker!.rimColor).toBe(0xfb923c);
    expect(scorchMarker!.accentColor).toBe(0xfef08a);
    expect(scorchMarker!.rimColor).not.toBe(0xa3e635);
    expect(acidMarker!.rimColor).toBe(0xa3e635);
    expect(acidMarker!.accentColor).toBe(0xd9f99d);
    expect(contrastRatioHex(scorchMarker!.rimColor, 1, ASPHALT_HEX)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatioHex(scorchMarker!.accentColor, 1, ASPHALT_HEX)).toBeGreaterThanOrEqual(4.5);

    // C. Real AshtideScene rendering checks:
    //    1) kiln-ram draws 50% enrage threshold notch on HP bar in renderWorld
    //    2) shielded slag-aegis uses obsidian-iron hull (0x262c36), steel rim (0x94a3b8), <=72 total GPU tris,
    //       and proportional shield/HP bars (shield wider 1.22x, HP narrower 0.60x)
    //    3) slag-aegis swarm_lod Flash-OFF uses steady 0x5ea3cc instead of 0x67e8f9
    //    4) scorch-hexer uses charred furnace brown hull (0x3b231e), orange rim (0xf97316), and thermal marker (0xfb923c)
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '?tide=1&seed=901' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    s.worldGfx = new RecordingWebGLGraphics();
    s.fxGfx = new RecordingWebGLGraphics();
    s.hudGfx = new RecordingWebGLGraphics();

    const kilnRamDef: SimAshlingDef = {
      id: 'kiln-ram',
      name: '焦炉撞角',
      archetype: 'crawler',
      hp: 260,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 26,
      contactDamage: 24,
      attackRange: 0,
      attackCooldownSec: 2.1,
      enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
      armorHardness: 0.8,
      knockbackResist: 0.92,
      threatWeight: 3.1,
    };
    const kilnSpec = makeAsherSpecFromDef(kilnRamDef);
    s.sim.ashers = [
      {
        id: 7001,
        kind: 'kiln-ram',
        name: kilnSpec.name,
        archetype: 'crawler',
        x: 270,
        y: 360,
        vx: 0,
        vy: 19.5,
        radius: kilnSpec.radius,
        hp: 260,
        maxHp: 260,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.8,
        speed: 19.5,
        contactDamage: 24,
        reward: 37,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
        enraged: false,
      },
    ];
    s.worldGfx.clear();
    s.renderWorld(1);
    expect(s.worldGfx.strokePathCount).toBe(0);
    // 50% enrage threshold notch: crisp 1.5px dark rect (0x06080c @ 0.92, height 6px) centered on renderX=270
    const enrageNotches = s.worldGfx.rects.filter(
      (rect) =>
        rect.color === 0x06080c &&
        Math.abs(rect.alpha - 0.92) < 0.02 &&
        Math.abs(rect.w - 1.5) < 0.05 &&
        Math.abs(rect.h - 6) < 0.05 &&
        Math.abs(rect.x + rect.w * 0.5 - 270) < 1.5,
    );
    expect(enrageNotches.length).toBe(1);

    // Shielded slag-aegis full render: obsidian-iron hull, <= 72 total GPU tris, wider shield bar & narrower HP bar
    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    const aegisAsher: SimState['ashers'][number] = {
      id: 7002,
      kind: 'slag-aegis',
      name: aegisSpec.name,
      archetype: 'armored',
      x: 270,
      y: 360,
      vx: 0,
      vy: 33,
      radius: 20,
      hp: 42,
      maxHp: 42,
      shield: 155,
      maxShield: 155,
      armor: 0,
      hardness: 0.95,
      baseHardness: 0.95,
      unshieldedHardness: 0.15,
      speed: 33,
      contactDamage: 11,
      reward: 28,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, aegisAsher, 270, 360, 1, 'elite');
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.triangles.some((t) => t.color === 0x262c36)).toBe(true); // forged obsidian-iron hull
    expect(s.worldGfx.triangles.some((t) => t.color === 0xcbd5e1)).toBe(true); // flash-scaled steel rim (0x94a3b8 -> 0xcbd5e1)
    const totalGpuTris = s.worldGfx.triangles.length + s.worldGfx.rects.length * 2;
    expect(totalGpuTris).toBeLessThanOrEqual(72);

    // Shield bar (0x38bdf8 fill) wider than standard barW=45 (~55px), HP fill (0xf43f5e) visibly narrower (~27px)
    const shFillRect = s.worldGfx.rects.find((rect) => rect.color === 0x38bdf8);
    const hpFillRect = s.worldGfx.rects.find((rect) => rect.color === 0xf43f5e);
    expect(shFillRect).toBeDefined();
    expect(hpFillRect).toBeDefined();
    expect(shFillRect!.w).toBeCloseTo(Math.round(45 * 1.22), 1);
    expect(hpFillRect!.w).toBeCloseTo(Math.round(45 * 0.6), 1);
    expect(shFillRect!.w).toBeGreaterThan(hpFillRect!.w * 1.8);

    // swarm_lod slag-aegis under Flash-OFF uses steady 0x5ea3cc (zero 0x67e8f9)
    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, aegisAsher, 270, 200, 120, 'swarm_lod');
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.rects.some((rect) => rect.color === 0x5ea3cc)).toBe(true);
    expect(s.worldGfx.rects.some((rect) => rect.color === 0x67e8f9)).toBe(false);

    // #8 scorch-hexer uses charred obsidian-iron hull (0x291714), furnace backplate (0x3b231e), thermal orange rim/outer (0xfba83c), core (0xfef08a), ZERO acid green (0x45594c / 0xa3e635)
    const scorchAsher: SimState['ashers'][number] = {
      id: 7003,
      kind: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      x: 270,
      y: 360,
      vx: 0,
      vy: 0,
      radius: 14,
      hp: 42,
      maxHp: 42,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0.18,
      speed: 43.5,
      contactDamage: 3,
      reward: 21,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      turretHeatOnHit: 9,
      stopRange: 405,
    };
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, scorchAsher, 270, 360, 1, 'elite');
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.triangles.some((t) => t.color === 0x291714)).toBe(true);
    expect(s.worldGfx.triangles.some((t) => t.color === 0x3b231e)).toBe(true);
    expect(s.worldGfx.triangles.some((t) => t.color === SCORCH_HEXER_FLASH_OUTER_HEX)).toBe(true);
    expect(s.worldGfx.triangles.some((t) => t.color === 0xfef08a)).toBe(true);
    expect(s.worldGfx.triangles.some((t) => t.color === 0x45594c)).toBe(false);
    expect(s.worldGfx.triangles.some((t) => t.color === 0xa3e635)).toBe(false);

    s.events.emit('shutdown');
  });

  it('10. R1.5 Ranged knockback telegraph preservation (C4-2): scorch-hexer clamps rangedCooldownTicks >= 39 on reentry without mutating ember-spitter', () => {
    expect(SCORCH_HEXER_TELEGRAPH_TICKS).toBe(39);
    expect(clampRangedReentryCooldown(5, 159)).toBe(39);
    expect(clampRangedReentryCooldown(80, 159)).toBe(80);
    expect(clampRangedReentryCooldown(5, 20)).toBe(20);
    expect(clampRangedReentryCooldown(-10, 159)).toBe(39);
    expect(clampRangedReentryCooldown(Number.NaN, 159)).toBe(39);

    const scorchDef: SimAshlingDef = {
      id: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      hp: 42,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 115,
      contactDamage: 3,
      attackRange: 540,
      attackCooldownSec: 2.65,
      turretHeatOnHit: 9,
      armorHardness: 0.18,
      knockbackResist: 0.15,
      threatWeight: 1.75,
    };
    const scorchSpec = makeAsherSpecFromDef(scorchDef);
    const state = createSimState(9201, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide(
        [{ spec: scorchSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
        7,
      ),
    });

    // Spawn scorch-hexer, simulate knockback above stopY = 415 while rangedCooldownTicks = 5
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const hexer = state.ashers[0]!;
    const stopY = state.world.defenseLineY - hexer.stopRange!;
    expect(stopY).toBeCloseTo(415, 3);
    hexer.y = stopY - 12;
    hexer.vy = hexer.speed;
    hexer.rangedCooldownTicks = 5;

    // March back into stopY without firing turret
    let reachedStop = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(evs.some((e) => e.type === 'turret_hit')).toBe(false);
      if (hexer.y >= stopY) {
        reachedStop = true;
        break;
      }
    }
    expect(reachedStop).toBe(true);
    expect(hexer.rangedCooldownTicks).toBeGreaterThanOrEqual(SCORCH_HEXER_TELEGRAPH_TICKS);

    // Must NOT ambush-fire during the next 38 ticks (full 0.65s telegraph preserved); fires on tick 39!
    let firedAtTick = -1;
    for (let t = 1; t <= 45; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (evs.some((e) => e.type === 'turret_hit')) {
        firedAtTick = t;
        break;
      }
    }
    expect(firedAtTick).toBe(SCORCH_HEXER_TELEGRAPH_TICKS);

    // Regression guard: ember-spitter (no turretHeatOnHit) keeps exact historical reentry cooldown
    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    const spitterState = createSimState(9202, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      tideProvider: makeSoloTide(
        [{ spec: spitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
        4,
      ),
    });
    stepSim(spitterState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const spitter = spitterState.ashers[0]!;
    const spitterStopY = spitterState.world.defenseLineY - spitter.stopRange!;
    spitter.y = spitterStopY - 1;
    spitter.vy = spitter.speed;
    spitter.rangedCooldownTicks = 5;
    for (let t = 0; t < 5 && spitter.y < spitterStopY; t += 1) {
      stepSim(spitterState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(spitter.y).toBeGreaterThanOrEqual(spitterStopY);
    expect(spitter.rangedCooldownTicks).toBe(5);
  });

  it('11. #7 slag-aegis tower-shield pierce intercept (shieldBlocksPierce): stops linear pierce & outbound sawblade while shielded, preserves ricochet deflection, restores pierce post-break, and hashes deterministically', () => {
    // 1. Pure unit edge cases for shouldShieldBlockPierce & resolveShieldBlocksPierce
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: true }, 155)).toBe(true);
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: true }, 0.001)).toBe(true);
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: true }, 0)).toBe(false);
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: true }, -1)).toBe(false);
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: true }, Number.NaN)).toBe(false);
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: true }, Number.POSITIVE_INFINITY)).toBe(
      false,
    );
    expect(shouldShieldBlockPierce({ shieldBlocksPierce: false }, 155)).toBe(false);
    expect(shouldShieldBlockPierce({}, 155)).toBe(false);

    expect(resolveShieldBlocksPierce({ id: 'slag-aegis' })).toBe(true);
    expect(resolveShieldBlocksPierce({ id: 'slag-aegis', shieldBlocksPierce: false })).toBeUndefined();
    expect(resolveShieldBlocksPierce({ id: 'slag-carapace' })).toBeUndefined();
    expect(resolveShieldBlocksPierce({ id: 'toString' })).toBeUndefined();

    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    const carapaceSpec = makeDataAsherSpec('slag-carapace', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    expect(aegisSpec.shieldBlocksPierce).toBe(true);
    expect(carapaceSpec.shieldBlocksPierce).toBeUndefined();

    const ridgeBaseOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
    const ridgeDeterministicSpec: TurretSpec = {
      ...ridgeBaseOpts.turretSpec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };

    const runLineShot = (
      frontSpec: typeof aegisSpec,
      frontShieldOverride?: number,
    ): {
      readonly front: SimState['ashers'][number];
      readonly behind: SimState['ashers'][number];
      readonly state: SimState;
    } => {
      const state = createSimState(9301, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        baseArmorShred: ridgeBaseOpts.baseArmorShred,
        turretSpec: ridgeDeterministicSpec,
        tideProvider: makeSoloTide([
          { spec: frontSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
          { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ]),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const front = state.ashers.find((a) => a.kind === frontSpec.id)!;
      const behind = state.ashers.find((a) => a.kind === 'ash-dragger')!;
      expect(front).toBeDefined();
      expect(behind).toBeDefined();
      front.x = TURRET_X;
      front.y = 420;
      front.vx = 0;
      front.vy = 0;
      front.speed = 0;
      if (frontShieldOverride !== undefined) {
        front.shield = frontShieldOverride;
      }
      behind.x = TURRET_X;
      behind.y = 330;
      behind.vx = 0;
      behind.vy = 0;
      behind.speed = 0;

      // Fire 1 straight-up ridgebreaker slug (aimAngle = -Math.PI / 2) and resolve full flight
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      for (let t = 0; t < 45 && state.projectiles.length > 0; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      return { front, behind, state };
    };

    // 2. Shielded slag-aegis blocks linear pierce (ridgebreaker pierce=6); slag-carapace lets it pierce through!
    const shieldedAegisRun = runLineShot(aegisSpec);
    expect(shieldedAegisRun.front.shieldBlocksPierce).toBe(true);
    expect(shieldedAegisRun.front.shield).toBeLessThan(shieldedAegisRun.front.maxShield);
    expect(shieldedAegisRun.front.shield).toBeGreaterThan(0);
    expect(shieldedAegisRun.behind.hp).toBe(shieldedAegisRun.behind.maxHp);

    const shieldedCarapaceRun = runLineShot(carapaceSpec);
    expect(shieldedCarapaceRun.front.shieldBlocksPierce).toBeUndefined();
    expect(shieldedCarapaceRun.front.shield).toBeLessThan(shieldedCarapaceRun.front.maxShield);
    expect(shieldedCarapaceRun.behind.hp).toBeLessThan(shieldedCarapaceRun.behind.maxHp);

    // 3. Shield-breaking shot (shieldBeforeHit = 5 > 0) STILL blocks pierce; post-break (shield = 0) punches through!
    const breakingRun = runLineShot(aegisSpec, 5);
    expect(breakingRun.front.shield).toBe(0);
    expect(breakingRun.behind.hp).toBe(breakingRun.behind.maxHp);

    const unshieldedRun = runLineShot(aegisSpec, 0);
    expect(unshieldedRun.behind.hp).toBeLessThan(unshieldedRun.behind.maxHp);

    // 4. Ricochet (bouncesLeft > 0) still deflects sideways around shielded slag-aegis without piercing behind
    const ricochetState = createSimState(9302, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      baseArmorShred: ridgeBaseOpts.baseArmorShred,
      turretSpec: ridgeDeterministicSpec,
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    ricochetState.cardMods.ricochetBounces = 1;
    ricochetState.cardMods.ricochetSearchRadius = 150;
    stepSim(ricochetState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(ricochetState, { aimX: TURRET_X, aimY: 200, holdFire: false });

    const ricAegis = ricochetState.ashers.find((a) => a.kind === 'slag-aegis')!;
    const draggers = ricochetState.ashers.filter((a) => a.kind === 'ash-dragger');
    expect(draggers).toHaveLength(2);
    const ricBehind = draggers[0]!;
    const ricFlank = draggers[1]!;

    ricAegis.x = TURRET_X;
    ricAegis.y = 420;
    ricAegis.vx = 0;
    ricAegis.vy = 0;
    ricAegis.speed = 0;

    ricBehind.x = TURRET_X;
    ricBehind.y = 330;
    ricBehind.vx = 0;
    ricBehind.vy = 0;
    ricBehind.speed = 0;

    ricFlank.x = 340;
    ricFlank.y = 420;
    ricFlank.vx = 0;
    ricFlank.vy = 0;
    ricFlank.speed = 0;

    stepSim(ricochetState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    for (let t = 0; t < 60 && ricochetState.projectiles.length > 0; t += 1) {
      stepSim(ricochetState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(ricAegis.shield).toBeLessThan(ricAegis.maxShield);
    expect(ricBehind.hp).toBe(ricBehind.maxHp);
    expect(ricFlank.hp).toBeLessThan(ricFlank.maxHp);

    // 5. returning_blade (tidereel):
    //    (a) outbound stops piercing behind shielded slag-aegis (yet preserves ricochet deflection without leaking reservedPierceIds);
    //    (b) hover completes cleanly;
    //    (c) curved return restores pierceLeft and slices bladeBehind -> shielded bladeAegis -> bladeReturnAfter without shieldBlocksPierce blocking return!
    const bladeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const bladeDeterministicSpec: TurretSpec = {
      ...bladeOpts.turretSpec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };
    const bladeState = createSimState(9303, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      baseArmorShred: bladeOpts.baseArmorShred,
      turretSpec: bladeDeterministicSpec,
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X, TURRET_X - 28] },
      ]),
    });
    stepSim(bladeState, { aimX: TURRET_X, aimY: 300, holdFire: false });
    stepSim(bladeState, { aimX: TURRET_X, aimY: 300, holdFire: false });
    const bladeAegis = bladeState.ashers.find((a) => a.kind === 'slag-aegis')!;
    const bladeDraggers = bladeState.ashers.filter((a) => a.kind === 'ash-dragger');
    expect(bladeDraggers).toHaveLength(2);
    const bladeBehind = bladeDraggers[0]!;
    const bladeReturnAfter = bladeDraggers[1]!;
    bladeAegis.x = TURRET_X;
    bladeAegis.y = 440;
    bladeAegis.vx = 0;
    bladeAegis.vy = 0;
    bladeAegis.speed = 0;
    bladeBehind.x = TURRET_X;
    bladeBehind.y = 350;
    bladeBehind.vx = 0;
    bladeBehind.vy = 0;
    bladeBehind.speed = 0;
    // Place bladeReturnAfter off the straight outbound path (TURRET_X - 28) right on the return flank arc (progress ~ 0.54, peakArc = -24px)
    bladeReturnAfter.x = TURRET_X - 28;
    bladeReturnAfter.y = 600;
    bladeReturnAfter.vx = 0;
    bladeReturnAfter.vy = 0;
    bladeReturnAfter.speed = 0;

    stepSim(bladeState, { aimX: TURRET_X, aimY: 300, holdFire: true });
    let hitAegisOnOutbound = false;
    let hitBehindOnOutbound = false;
    let hitReturnAfterOnOutbound = false;
    let hitBehindOnReturn = false;
    let hitAegisOnReturn = false;
    let hitReturnAfterOnReturn = false;
    let aegisStillShieldedOnReturnHit = false;
    let sawHoverPhase = false;
    let sawReturnPhase = false;

    for (let t = 0; t < 240 && bladeState.projectiles.length > 0; t += 1) {
      const bladeBefore = bladeState.projectiles[0]!;
      const phaseBefore = bladeBefore.bladePhase ?? 'outbound';
      const aegisShieldBeforeTick = bladeAegis.shield;
      const evs = stepSim(bladeState, { aimX: TURRET_X, aimY: 300, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          if (phaseBefore === 'outbound') {
            if (ev.targetId === bladeAegis.id) {
              hitAegisOnOutbound = true;
            }
            if (ev.targetId === bladeBehind.id) {
              hitBehindOnOutbound = true;
            }
            if (ev.targetId === bladeReturnAfter.id) {
              hitReturnAfterOnOutbound = true;
            }
          } else if (phaseBefore === 'return') {
            if (ev.targetId === bladeBehind.id) {
              hitBehindOnReturn = true;
            }
            if (ev.targetId === bladeAegis.id) {
              hitAegisOnReturn = true;
              aegisStillShieldedOnReturnHit = aegisShieldBeforeTick > 0;
            }
            if (ev.targetId === bladeReturnAfter.id) {
              hitReturnAfterOnReturn = true;
            }
          }
        }
      }
      const bladeAfter = bladeState.projectiles[0];
      if (bladeAfter?.bladePhase === 'hover') {
        sawHoverPhase = true;
        expect(bladeBehind.hp).toBe(bladeBehind.maxHp);
      } else if (bladeAfter?.bladePhase === 'return') {
        sawReturnPhase = true;
      }
    }

    expect(hitAegisOnOutbound).toBe(true);
    expect(hitBehindOnOutbound).toBe(false);
    expect(hitReturnAfterOnOutbound).toBe(false);
    expect(bladeAegis.shield).toBeLessThan(bladeAegis.maxShield);
    expect(sawHoverPhase).toBe(true);
    expect(sawReturnPhase).toBe(true);
    expect(hitBehindOnReturn).toBe(true);
    expect(bladeBehind.hp).toBeLessThan(bladeBehind.maxHp);
    expect(hitAegisOnReturn).toBe(true);
    expect(aegisStillShieldedOnReturnHit).toBe(true);
    expect(hitReturnAfterOnReturn).toBe(true);
    expect(bladeReturnAfter.hp).toBeLessThan(bladeReturnAfter.maxHp);
    expect(bladeState.projectiles).toHaveLength(0);

    // 5b. returning_blade outbound with ricochetBounces=1 still deflects sideways off shielded slag-aegis (no stale reservedPierceIds)
    const bladeRicState = createSimState(9304, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      baseArmorShred: bladeOpts.baseArmorShred,
      turretSpec: bladeDeterministicSpec,
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X, TURRET_X + 70] },
      ]),
    });
    bladeRicState.cardMods.ricochetBounces = 1;
    bladeRicState.cardMods.ricochetSearchRadius = 150;
    stepSim(bladeRicState, { aimX: TURRET_X, aimY: 300, holdFire: false });
    stepSim(bladeRicState, { aimX: TURRET_X, aimY: 300, holdFire: false });
    const bladeRicAegis = bladeRicState.ashers.find((a) => a.kind === 'slag-aegis')!;
    const bladeRicDraggers = bladeRicState.ashers.filter((a) => a.kind === 'ash-dragger');
    expect(bladeRicDraggers).toHaveLength(2);
    const bladeRicBehind = bladeRicDraggers[0]!;
    const bladeRicFlank = bladeRicDraggers[1]!;
    bladeRicAegis.x = TURRET_X;
    bladeRicAegis.y = 440;
    bladeRicAegis.vx = 0;
    bladeRicAegis.vy = 0;
    bladeRicAegis.speed = 0;
    bladeRicBehind.x = TURRET_X;
    bladeRicBehind.y = 350;
    bladeRicBehind.vx = 0;
    bladeRicBehind.vy = 0;
    bladeRicBehind.speed = 0;
    bladeRicFlank.x = TURRET_X + 70;
    bladeRicFlank.y = 440;
    bladeRicFlank.vx = 0;
    bladeRicFlank.vy = 0;
    bladeRicFlank.speed = 0;

    stepSim(bladeRicState, { aimX: TURRET_X, aimY: 300, holdFire: true });
    let bladeRicBehindHitBeforeReturn = false;
    let bladeRicFlankHit = false;
    let sawRicochetChildWithoutReservedBehind = false;
    for (let t = 0; t < 120 && bladeRicState.projectiles.length > 0; t += 1) {
      const mainBlade = bladeRicState.projectiles.find((p) => p.delivery === 'returning_blade');
      const mainPhase = mainBlade?.bladePhase ?? 'outbound';
      const evs = stepSim(bladeRicState, { aimX: TURRET_X, aimY: 300, holdFire: false });
      const ricChild = bladeRicState.projectiles.find((p) => p.bouncedCount > 0);
      if (ricChild !== undefined && !ricChild.hitIds.includes(bladeRicBehind.id)) {
        sawRicochetChildWithoutReservedBehind = true;
      }
      for (const ev of evs) {
        if (ev.type === 'hit') {
          if (ev.targetId === bladeRicBehind.id && mainPhase === 'outbound') {
            bladeRicBehindHitBeforeReturn = true;
          }
          if (ev.targetId === bladeRicFlank.id) {
            bladeRicFlankHit = true;
          }
        }
      }
      const hasActiveRicChild = bladeRicState.projectiles.some((p) => p.bouncedCount > 0);
      if (mainPhase === 'hover' && !hasActiveRicChild) {
        break;
      }
    }
    expect(bladeRicAegis.shield).toBeLessThan(bladeRicAegis.maxShield);
    expect(bladeRicBehindHitBeforeReturn).toBe(false);
    expect(sawRicochetChildWithoutReservedBehind).toBe(true);
    expect(bladeRicFlankHit).toBe(true);
    expect(bladeRicFlank.hp).toBeLessThan(bladeRicFlank.maxHp);

    // 6. hashSimState sensitivity (live asher + pendingSpawn) & 240-tick Tide 6 ridgebreaker determinism
    const freshT6 = createSimState(20261201, {
      startTide: 6,
      enableUpgrades: false,
      baseArmorShred: ridgeBaseOpts.baseArmorShred,
      turretSpec: ridgeBaseOpts.turretSpec,
    });
    const pendingIdx = freshT6.tideState.pendingSpawns.findIndex((p) => p.spec.id === 'slag-aegis');
    expect(pendingIdx).toBeGreaterThanOrEqual(0);
    const pendingBaseHash = hashSimState(freshT6);
    const origPending = freshT6.tideState.pendingSpawns[pendingIdx]!;
    freshT6.tideState.pendingSpawns[pendingIdx] = {
      ...origPending,
      spec: { ...origPending.spec, shieldBlocksPierce: false },
    };
    expect(hashSimState(freshT6)).not.toBe(pendingBaseHash);
    freshT6.tideState.pendingSpawns[pendingIdx] = origPending;
    expect(hashSimState(freshT6)).toBe(pendingBaseHash);

    const runRidgeTide6 = (seed: number) => {
      const state = createSimState(seed, {
        startTide: 6,
        enableUpgrades: false,
        baseArmorShred: ridgeBaseOpts.baseArmorShred,
        turretSpec: ridgeBaseOpts.turretSpec,
      });
      const hashes: string[] = [hashSimState(state)];
      let sawLiveAegis = false;

      for (let t = 0; t < 320; t += 1) {
        const aegis = state.ashers.find((a) => a.kind === 'slag-aegis' && a.hp > 0);
        const fallback = state.ashers
          .filter((a) => a.hp > 0)
          .sort((a, b) => b.y - a.y)[0];
        const aimTarget = aegis ?? fallback;
        if (aegis !== undefined) {
          sawLiveAegis = true;
        }
        stepSim(state, {
          aimX: aimTarget?.x ?? TURRET_X,
          aimY: aimTarget?.y ?? 260,
          holdFire: aimTarget !== undefined,
        });
        hashes.push(hashSimState(state));
      }
      return { state, hashes, sawLiveAegis };
    };

    const detA = runRidgeTide6(20261201);
    const detB = runRidgeTide6(20261201);
    expect(detA.sawLiveAegis).toBe(true);
    expect(detA.hashes).toEqual(detB.hashes);

    const liveAegis = detA.state.ashers.find((a) => a.kind === 'slag-aegis');
    expect(liveAegis).toBeDefined();
    const liveHashBefore = hashSimState(detA.state);
    const prevFlag = liveAegis!.shieldBlocksPierce;
    liveAegis!.shieldBlocksPierce = false;
    expect(hashSimState(detA.state)).not.toBe(liveHashBefore);
    liveAegis!.shieldBlocksPierce = prevFlag;
    expect(hashSimState(detA.state)).toBe(liveHashBefore);
  });

  it('12. 5-Class Audit & R29 hardening (C1-1, C1-2, C1-3, C2-1, C2-2, C4-1/R29-D6, R29-D4, R29-D7)', () => {
    const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    const huskSpec = makeDataAsherSpec('fissure-husk', 1);

    // -----------------------------------------------------------------------
    // 1. C1-1: Same-tick split offspring protection (mawbore burst + corpseShrapnel + ricochet)
    // -----------------------------------------------------------------------
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const mawDeterministicSpec: TurretSpec = {
      ...mawOpts.turretSpec,
      critChance: 0,
      spreadRad: 0.04,
      heatSpreadRad: 0,
    };
    const mawState = createSimState(9401, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      baseArmorShred: mawOpts.baseArmorShred,
      turretSpec: mawDeterministicSpec,
      tideProvider: makeSoloTide([
        { spec: huskSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    stepSim(mawState, { aimX: TURRET_X, aimY: 660, holdFire: false });
    const husk = mawState.ashers[0]!;
    expect(husk.kind).toBe('fissure-husk');
    husk.x = TURRET_X;
    husk.y = 660;
    husk.hp = 5;
    husk.vx = 0;
    husk.vy = 0;
    husk.speed = 0;

    // Fire full 5-pellet mawbore burst; track exact tick husk dies
    stepSim(mawState, { aimX: TURRET_X, aimY: 660, holdFire: true });
    let huskKilledOnTick = false;
    for (let t = 0; t < 30; t += 1) {
      const evs = stepSim(mawState, { aimX: TURRET_X, aimY: 660, holdFire: false });
      if (evs.some((e) => e.type === 'kill' && e.targetId === husk.id)) {
        huskKilledOnTick = true;
        const offspring = mawState.ashers.filter((a) => a.isOffspring === true);
        expect(offspring).toHaveLength(husk.splitCount ?? 2);
        for (const child of offspring) {
          expect(child.hp).toBe(child.maxHp);
          expect(evs.some((e) => (e.type === 'hit' || e.type === 'kill') && e.targetId === child.id)).toBe(
            false,
          );
        }
        break;
      }
    }
    expect(huskKilledOnTick).toBe(true);

    // On tick >= 1, offspring are immediately damageable as normal
    const targetChild = mawState.ashers.find((a) => a.isOffspring === true)!;
    expect(targetChild).toBeDefined();
    targetChild.vx = 0;
    targetChild.vy = 0;
    targetChild.speed = 0;
    mawState.turret.fireCooldown = 0;
    mawState.turret.heat = 0;
    let childHitOnLaterTick = false;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(mawState, {
        aimX: targetChild.x,
        aimY: targetChild.y,
        holdFire: t === 0,
      });
      if (evs.some((e) => (e.type === 'hit' || e.type === 'kill') && e.targetId === targetChild.id)) {
        childHitOnLaterTick = true;
        break;
      }
    }
    expect(childHitOnLaterTick).toBe(true);

    // C1-1b: same-tick corpseShrapnel from adjacent kill does NOT vaporize tick-0 split offspring
    const shrapState = createSimState(9402, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 60, pierce: 2 }),
      tideProvider: makeSoloTide([
        { spec: huskSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    shrapState.cardMods.corpseShrapnelMaxHpRatio = 2.0;
    shrapState.cardMods.corpseShrapnelRadius = 180;
    stepSim(shrapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const shrapHusk = shrapState.ashers.find((a) => a.kind === 'fissure-husk')!;
    const shrapDragger = shrapState.ashers.find((a) => a.kind === 'ash-dragger')!;
    shrapHusk.x = TURRET_X;
    shrapHusk.y = 430;
    shrapHusk.hp = 5;
    shrapHusk.maxHp = 200;
    shrapHusk.vx = 0;
    shrapHusk.vy = 0;
    shrapHusk.speed = 0;
    shrapDragger.x = TURRET_X;
    shrapDragger.y = 400;
    shrapDragger.hp = 5;
    shrapDragger.maxHp = 200;
    shrapDragger.vx = 0;
    shrapDragger.vy = 0;
    shrapDragger.speed = 0;

    stepSim(shrapState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    let bothKilledSameTick = false;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(shrapState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const killedHusk = evs.some((e) => e.type === 'kill' && e.targetId === shrapHusk.id);
      const killedDragger = evs.some((e) => e.type === 'kill' && e.targetId === shrapDragger.id);
      if (killedHusk && killedDragger) {
        bothKilledSameTick = true;
        const offspring = shrapState.ashers.filter((a) => a.isOffspring === true);
        expect(offspring).toHaveLength(shrapHusk.splitCount ?? 2);
        for (const child of offspring) {
          expect(child.hp).toBe(child.maxHp);
          expect(evs.some((e) => (e.type === 'hit' || e.type === 'kill') && e.targetId === child.id)).toBe(
            false,
          );
        }
        break;
      }
    }
    expect(bothKilledSameTick).toBe(true);

    // C1-1c: ricochet off a killed fissure-husk must NOT bounce onto its own tick-0 split offspring
    const ricSplitState = createSimState(9408, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 60, pierce: 0 }),
      tideProvider: makeSoloTide([
        { spec: huskSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    ricSplitState.cardMods.ricochetBounces = 1;
    ricSplitState.cardMods.ricochetSearchRadius = 200;
    stepSim(ricSplitState, { aimX: TURRET_X, aimY: 420, holdFire: false });
    const ricHusk = ricSplitState.ashers[0]!;
    ricHusk.x = TURRET_X;
    ricHusk.y = 420;
    ricHusk.hp = 5;
    ricHusk.vx = 0;
    ricHusk.vy = 0;
    ricHusk.speed = 0;
    stepSim(ricSplitState, { aimX: TURRET_X, aimY: 420, holdFire: true });
    let ricHuskKilled = false;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(ricSplitState, { aimX: TURRET_X, aimY: 420, holdFire: false });
      if (evs.some((e) => e.type === 'kill' && e.targetId === ricHusk.id)) {
        ricHuskKilled = true;
        const offspring = ricSplitState.ashers.filter((a) => a.isOffspring === true);
        expect(offspring).toHaveLength(ricHusk.splitCount ?? 2);
        expect(ricSplitState.projectiles.some((p) => p.bouncedCount > 0)).toBe(false);
        for (const child of offspring) {
          expect(child.hp).toBe(child.maxHp);
        }
        break;
      }
    }
    expect(ricHuskKilled).toBe(true);

    // -----------------------------------------------------------------------
    // 2. C1-2: ventBarrierHp zero-phantom-heat emit + blockedByAegis self-destruct vs regular invariant
    // -----------------------------------------------------------------------
    const scorchDef: SimAshlingDef = {
      id: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      hp: 42,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 115,
      contactDamage: 3,
      attackRange: 540,
      attackCooldownSec: 2.65,
      turretHeatOnHit: 9,
      armorHardness: 0.18,
      knockbackResist: 0.15,
      threatWeight: 1.75,
    };
    const scorchState = createSimState(9403, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 100,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide([
        {
          spec: makeAsherSpecFromDef(scorchDef),
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });
    stepSim(scorchState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const hexer = scorchState.ashers[0]!;
    hexer.y = scorchState.world.defenseLineY - hexer.stopRange!;
    hexer.vy = 0;
    hexer.rangedCooldownTicks = 1;
    scorchState.cardMods.ventBarrierHp = 10;
    scorchState.cardMods.counterSalvoShots = 1;
    scorchState.cardMods.counterSalvoDamageMult = 1;
    scorchState.cardMods.counterSalvoCooldownTicks = 0;
    scorchState.turret.heat = 20;

    const scorchEvs = stepSim(scorchState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(scorchState.hp).toBe(100);
    expect(scorchState.cardMods.ventBarrierHp).toBeCloseTo(7, 5);
    expect(scorchState.turret.heat).toBeCloseTo(29, 5); // +9 heat applied
    const scorchHitEv = scorchEvs.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === hexer.id,
    );
    expect(scorchHitEv).toBeDefined();
    expect(scorchHitEv!.damage).toBe(0);
    expect(scorchHitEv!.attackKind).toBe('spit');
    // hullDamaged is false => Counter-Salvo must NOT wrongly trigger
    expect(scorchEvs.some((e) => e.type === 'hit' && e.targetId === hexer.id)).toBe(false);

    // flare-skitter (selfDestructOnAttack=true) vs aegisReady emits turret_hit (damage=0) for cleanup/VFX;
    // regular ash-dragger blocked by aegisReady still emits ZERO turret_hit events!
    const skitterDef: SimAshlingDef = {
      id: 'flare-skitter',
      name: '爆燃窜灰',
      archetype: 'sprinter',
      hp: 26,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 132,
      contactDamage: 18,
      attackRange: 0,
      attackCooldownSec: 1.0,
      selfDestructOnAttack: true,
      turretHeatOnHit: 16,
      armorHardness: 0.1,
      knockbackResist: 0,
      threatWeight: 1.9,
    };
    const aegisBlockState = createSimState(9404, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 100,
      tideProvider: makeSoloTide([
        {
          spec: makeAsherSpecFromDef(skitterDef),
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
        {
          spec: draggerSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 60],
        },
      ]),
    });
    aegisBlockState.cardMods.aegisRechargeSec = 10;
    aegisBlockState.cardMods.aegisReady = true;
    aegisBlockState.cardMods.aegisCooldownTicks = 0;
    stepSim(aegisBlockState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const skitter = aegisBlockState.ashers.find((a) => a.kind === 'flare-skitter')!;
    const regDragger = aegisBlockState.ashers.find((a) => a.kind === 'ash-dragger')!;
    skitter.y = DEFENSE_LINE_Y - 0.5;
    regDragger.y = 300;
    regDragger.vy = 0;
    regDragger.speed = 0;

    const skitterEvs = stepSim(aegisBlockState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(aegisBlockState.hp).toBe(100);
    expect(aegisBlockState.cardMods.aegisReady).toBe(false);
    expect(aegisBlockState.ashers.some((a) => a.id === skitter.id)).toBe(false);
    const skitterHitEv = skitterEvs.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === skitter.id,
    );
    expect(skitterHitEv).toBeDefined();
    expect(skitterHitEv!.damage).toBe(0);

    // Re-arm aegisReady for regular ash-dragger breach: MUST emit 0 turret_hit events
    aegisBlockState.cardMods.aegisReady = true;
    aegisBlockState.cardMods.aegisCooldownTicks = 0;
    regDragger.y = DEFENSE_LINE_Y - 0.5;
    regDragger.speed = 60;
    regDragger.vy = 60;
    const draggerEvs = stepSim(aegisBlockState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(aegisBlockState.hp).toBe(100);
    expect(aegisBlockState.cardMods.aegisReady).toBe(false);
    expect(draggerEvs.some((e) => e.type === 'turret_hit')).toBe(false);

    // -----------------------------------------------------------------------
    // 3. C1-3: Inline ricochet off shielded slag-aegis resets proj.piercedCount = 0
    // -----------------------------------------------------------------------
    const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
    const lanceDeterministicSpec: TurretSpec = {
      ...lanceOpts.turretSpec,
      critChance: 0,
      spreadRad: 0,
      heatSpreadRad: 0,
    };
    const lanceState = createSimState(9405, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      baseArmorShred: lanceOpts.baseArmorShred,
      turretSpec: lanceDeterministicSpec,
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        { spec: draggerSpec, count: 3, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    lanceState.cardMods.ricochetBounces = 1;
    lanceState.cardMods.ricochetSearchRadius = 150;
    lanceState.cardMods.ricochetBouncedDamageMult = 1;

    for (let w = 0; w < 4; w += 1) {
      stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    const lanceAegis = lanceState.ashers.find((a) => a.kind === 'slag-aegis')!;
    const lanceDraggers = lanceState.ashers.filter((a) => a.kind === 'ash-dragger');
    expect(lanceDraggers).toHaveLength(3);
    const front1 = lanceDraggers[0]!;
    const front2 = lanceDraggers[1]!;
    const flank = lanceDraggers[2]!;
    for (const a of [front1, front2, lanceAegis, flank]) {
      a.vx = 0;
      a.vy = 0;
      a.speed = 0;
      a.armor = 0;
    }
    front1.x = TURRET_X;
    front1.y = 560;
    front1.hp = 200;
    front1.maxHp = 200;
    front2.x = TURRET_X;
    front2.y = 500;
    front2.hp = 200;
    front2.maxHp = 200;
    lanceAegis.x = TURRET_X;
    lanceAegis.y = 420;
    flank.x = TURRET_X + 65;
    flank.y = 420;
    flank.hp = 200;
    flank.maxHp = 200;

    stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: true });
    let flankHit: HitEvent | undefined;
    let front2Hit: HitEvent | undefined;
    for (let t = 0; t < 45 && lanceState.projectiles.length > 0; t += 1) {
      const evs = stepSim(lanceState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'hit') {
          if (ev.targetId === front2.id) {
            front2Hit = ev;
          }
          if (ev.targetId === flank.id) {
            flankHit = ev;
          }
        }
      }
    }
    expect(front2Hit).toBeDefined();
    expect(front2Hit!.piercedCount).toBe(1);
    expect(front2Hit!.damage).toBeCloseTo(37.5 * 1.21, 3);
    expect(flankHit).toBeDefined();
    expect(flankHit!.piercedCount).toBe(0);
    // Must equal base bounced damage 37.5, NOT 37.5 * (1 + 2 * 0.21) = 53.25!
    expect(flankHit!.damage).toBeCloseTo(37.5, 3);

    // -----------------------------------------------------------------------
    // 4. C2-1 + C2-2: ASHLING_DEBUT_CLEAR_Y === 124 & flipped-below shield bar clearance
    // -----------------------------------------------------------------------
    expect(ASHLING_DEBUT_CLEAR_Y).toBe(124);
    const aegisFlippedLayout = computeAsherBarLayout(80, 20, false, true, undefined, 13);
    expect(aegisFlippedLayout.visible).toBe(true);
    expect(aegisFlippedLayout.flippedBelow).toBe(true);
    expect(aegisFlippedLayout.shY).toBe(113); // 80 + 20 + 13
    expect(aegisFlippedLayout.topEdge).toBe(112);
    expect(aegisFlippedLayout.topEdge).toBeGreaterThan(80 + 27.6); // clears cyan barricade bevel (107.6)
    // Non-finite / negative belowOffsetPx falls back safely to default 8
    expect(computeAsherBarLayout(80, 20, false, true, undefined, Number.NaN).shY).toBe(108);
    expect(computeAsherBarLayout(80, 20, false, true, undefined, -4).shY).toBe(108);

    // -----------------------------------------------------------------------
    // 5. C4-1 / R29-D6: drawSlagAegisDetailOverlay highway & defense-line clipping
    // -----------------------------------------------------------------------
    const highwayClip = {
      minX: ROAD_LEFT,
      maxX: ROAD_RIGHT,
      minY: TOP_ENGAGE_Y,
      maxY: DEFENSE_LINE_Y,
    };
    const clipG = new RecordingWebGLGraphics();
    const edgeCases: readonly { readonly x: number; readonly y: number; readonly shield: number }[] = [
      { x: ROAD_LEFT + 20, y: 400, shield: 190 },
      { x: ROAD_RIGHT - 20, y: 400, shield: 190 },
      { x: 270, y: 819, shield: 190 },
      { x: 270, y: 800, shield: 190 },
      { x: ROAD_LEFT + 20, y: TOP_ENGAGE_Y + 6, shield: 190 },
      { x: ROAD_LEFT + 20, y: 400, shield: 0 },
      { x: ROAD_RIGHT - 20, y: 400, shield: 0 },
      { x: 270, y: 819, shield: 0 },
    ];
    for (const c of edgeCases) {
      clipG.clear();
      drawSlagAegisDetailOverlay(
        clipG,
        { kind: 'slag-aegis', shield: c.shield, maxShield: 190 },
        c.x,
        c.y,
        20,
        0,
        true,
        1,
        200,
        highwayClip,
      );
      expect(clipG.strokePathCount).toBe(0);
      expect(clipG.triangles.length + clipG.rects.length).toBeGreaterThan(0);
      for (const tri of clipG.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
      for (const rect of clipG.rects) {
        expect(rect.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(rect.x + rect.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        expect(rect.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(rect.y + rect.h).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }

    // Degenerate / NaN / Infinity clipBounds emit ZERO primitives
    for (const badClip of [
      { minX: 490, maxX: 50, minY: 74, maxY: 820 },
      { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 },
      { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 },
    ]) {
      clipG.clear();
      drawSlagAegisDetailOverlay(
        clipG,
        { kind: 'slag-aegis', shield: 190, maxShield: 190 },
        270,
        400,
        20,
        0,
        true,
        1,
        200,
        badClip,
      );
      drawSlagAegisDetailOverlay(
        clipG,
        { kind: 'slag-aegis', shield: 0, maxShield: 190 },
        270,
        400,
        20,
        0,
        true,
        1,
        200,
        badClip,
      );
      expect(clipG.triangles).toHaveLength(0);
      expect(clipG.rects).toHaveLength(0);
    }

    // -----------------------------------------------------------------------
    // 6. R29-D4 + R29-D7: NaN fallback in resolveUnshieldedHardness / computeAshlingEffectiveHardness,
    //    zero-GC Int32Array preShieldedAegisIds in AshtideScene, and cleanup label ordering
    // -----------------------------------------------------------------------
    expect(resolveUnshieldedHardness({ id: 'slag-aegis', unshieldedHardness: Number.NaN })).toBe(0.15);
    expect(
      resolveUnshieldedHardness({ id: 'slag-aegis', unshieldedHardness: Number.POSITIVE_INFINITY }),
    ).toBe(0.15);
    expect(
      computeAshlingEffectiveHardness(
        {
          kind: 'slag-aegis',
          tidebringerId: undefined,
          hardness: 0.95,
          baseHardness: 0.95,
          unshieldedHardness: Number.NaN,
          armor: 0,
          shield: 0,
          maxShield: 190,
        },
        computeHardness,
      ),
    ).toBe(0.15);

    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '?tide=6&seed=9406' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    s.worldGfx = new RecordingWebGLGraphics();
    s.fxGfx = new RecordingWebGLGraphics();
    s.hudGfx = new RecordingWebGLGraphics();

    expect(s.preShieldedAegisIds).toBeInstanceOf(Int32Array);
    const backingBufferRef = s.preShieldedAegisIds;

    // Verify AshtideScene.drawAsher draws flipped-below slag-aegis shield bar >= 113 at y=80, r=20
    const highAegis: SimState['ashers'][number] = {
      id: 9410,
      kind: 'slag-aegis',
      name: aegisSpec.name,
      archetype: 'armored',
      x: 270,
      y: 80,
      vx: 0,
      vy: 33,
      radius: 20,
      hp: 42,
      maxHp: 42,
      shield: 155,
      maxShield: 155,
      armor: 0,
      hardness: 0.95,
      baseHardness: 0.95,
      unshieldedHardness: 0.15,
      speed: 33,
      contactDamage: 11,
      reward: 28,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, highAegis, 270, 80, 1, 'elite');
    const flippedShieldRect = s.worldGfx.rects.find((r) => r.color === 0x38bdf8);
    expect(flippedShieldRect).toBeDefined();
    expect(flippedShieldRect!.y).toBeGreaterThanOrEqual(113);

    // R29-D6 / C4-1 full scene render clipping: slag-aegis hull (fillConvexPolyFan), active white hit-flash hull (0xfffdf7),
    // and detail overlay stay strictly inside [50, 490] x [74, 820] across left/right/top/bottom boundaries
    const origAccessibility = s.accessibility;
    s.accessibility = { ...origAccessibility, flashEnabled: true, flashIntensity: 1 };
    const highAegisKey = s.getEntityIdKey(highAegis.id);
    for (const [edgeX, edgeY, minTris, withHitFlash] of [
      [ROAD_LEFT + 20, 400, 20, false],
      [ROAD_LEFT + 20, 400, 20, true],
      [ROAD_RIGHT - 20, 400, 20, true],
      [270, TOP_ENGAGE_Y + 6, 8, true],
      [270, 800, 20, true],
      [270, 819, 8, true],
    ] as const) {
      if (withHitFlash) {
        s.hitFlashController.trigger(highAegisKey, 0.95, true);
      } else {
        s.hitFlashController.clearTarget(highAegisKey);
      }
      s.worldGfx.clear();
      const edgeAegis = { ...highAegis, x: edgeX, y: edgeY };
      s.drawAsher(s.worldGfx, edgeAegis, edgeX, edgeY, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.triangles.length).toBeGreaterThanOrEqual(minTris);
      if (withHitFlash) {
        const whiteFlashTris = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(whiteFlashTris.length).toBeGreaterThan(0);
      }
      for (const tri of s.worldGfx.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(820 + 1e-6);
        }
      }
    }
    s.hitFlashController.clearTarget(highAegisKey);
    s.accessibility = origAccessibility;

    // R29-D4 idempotency guard: duplicate recordPreShieldedAegisId calls store ID only once
    s.preShieldedAegisCount = 0;
    s.recordPreShieldedAegisId(4242);
    s.recordPreShieldedAegisId(4242);
    expect(s.preShieldedAegisCount).toBe(1);
    expect(s.consumePreShieldedAegisId(4242)).toBe(true);
    expect(s.hasPreShieldedAegisId(4242)).toBe(false);
    expect(s.consumePreShieldedAegisId(4242)).toBe(false);

    // C1-1 Counter-Salvo + ricochetBounces=2 killing fissure-husk protects tick-0 split offspring
    const csState = createSimState(9415, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 500, critChance: 0 }),
      tideProvider: makeSoloTide([
        { spec: makeDataAsherSpec('ash-dragger', 1), count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X - 60] },
        { spec: makeDataAsherSpec('fissure-husk', 1), count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    csState.cardMods.counterSalvoShots = 1;
    csState.cardMods.counterSalvoDamageMult = 1;
    csState.cardMods.ricochetBounces = 2;
    csState.cardMods.ricochetSearchRadius = 200;
    stepSim(csState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    stepSim(csState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const csBreacher = csState.ashers.find((a) => a.kind === 'ash-dragger')!;
    const csHusk = csState.ashers.find((a) => a.kind === 'fissure-husk')!;
    csBreacher.x = TURRET_X - 60;
    csBreacher.y = csState.world.defenseLineY - 1;
    csBreacher.vy = 120;
    csHusk.x = TURRET_X;
    csHusk.y = 420;
    csHusk.vx = 0;
    csHusk.vy = 0;
    csHusk.speed = 0;
    csHusk.hp = 10;
    const csEvs = stepSim(csState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(csEvs.some((e) => e.type === 'kill' && e.targetId === csHusk.id)).toBe(true);
    const csOffspring = csState.ashers.filter((a) => a.isOffspring === true);
    expect(csOffspring.length).toBeGreaterThanOrEqual(3);
    for (const child of csOffspring) {
      expect(child.hp).toBe(child.maxHp);
      expect(csEvs.some((e) => e.type === 'hit' && e.targetId === child.id)).toBe(false);
    }

    // C1-2 AshtideScene end-to-end: damage=0 turret_hit (flare-skitter on aegisReady & scorch-hexer on ventBarrierHp)
    // plays dedicated FX/SFX and cleans entity caches WITHOUT firing breachFlashMs / defenseHpTrailHoldMs / playTurretHit()
    const playTurretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');
    const playVolatileSpy = vi.spyOn(s.soundEngine, 'playFlareSkitterDetonate');
    const playHeatHexSpy = vi.spyOn(s.soundEngine, 'playHeatHexBolt');

    // (a) flare-skitter vs aegisReady
    const flareE2eSpec = makeAsherSpecFromDef({
      id: 'flare-skitter',
      name: '燃爆疾虫',
      archetype: 'sprinter',
      hp: 26,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 112,
      contactDamage: 14,
      attackRange: 0,
      attackCooldownSec: 0.6,
      turretHeatOnHit: 10,
      selfDestructOnAttack: true,
      armorHardness: 0.12,
      knockbackResist: 0.1,
      threatWeight: 1.55,
      visualRadius: 11,
    });
    s.pointerDownLeft = false;
    s.breachFlashMs = 0;
    s.defenseHpTrailHoldMs = 0;
    s.sim = createSimState(9416, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret(),
      tideProvider: makeSoloTide([
        { spec: flareE2eSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    s.sim.cardMods.aegisRechargeSec = 8.5;
    s.sim.cardMods.aegisReady = true;
    scene.update(100, FIXED_DT_MS);
    const liveFlare = s.sim.ashers.find((a) => a.kind === 'flare-skitter')!;
    expect(liveFlare).toBeDefined();
    liveFlare.y = s.sim.world.defenseLineY - 0.5;
    liveFlare.vy = 120;
    playTurretHitSpy.mockClear();
    playVolatileSpy.mockClear();
    s.breachFlashMs = 0;
    s.defenseHpTrailHoldMs = 0;
    scene.update(120, FIXED_DT_MS);
    expect(s.sim.cardMods.aegisReady).toBe(false);
    expect(s.breachFlashMs).toBe(0);
    expect(s.defenseHpTrailHoldMs).toBe(0);
    expect(playVolatileSpy).toHaveBeenCalledTimes(1);
    expect(playTurretHitSpy).not.toHaveBeenCalled();
    expect(s.hpTrailMap.has(liveFlare.id)).toBe(false);
    expect(s.idStringCache.has(liveFlare.id)).toBe(false);

    // (b) scorch-hexer vs ventBarrierHp
    const hexE2eSpec = makeAsherSpecFromDef({
      id: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      hp: 42,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 115,
      contactDamage: 3,
      attackRange: 540,
      attackCooldownSec: 2.65,
      turretHeatOnHit: 9,
      armorHardness: 0.18,
      knockbackResist: 0.15,
      threatWeight: 1.75,
      visualRadius: 14,
    });
    s.sim = createSimState(9417, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide([
        { spec: hexE2eSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    s.sim.cardMods.ventBarrierHp = 12;
    scene.update(200, FIXED_DT_MS);
    const liveHex = s.sim.ashers.find((a) => a.kind === 'scorch-hexer')!;
    expect(liveHex).toBeDefined();
    liveHex.y = s.sim.world.defenseLineY - liveHex.stopRange!;
    liveHex.vy = 0;
    liveHex.rangedCooldownTicks = 1;
    playTurretHitSpy.mockClear();
    playHeatHexSpy.mockClear();
    s.breachFlashMs = 0;
    s.defenseHpTrailHoldMs = 0;
    scene.update(220, FIXED_DT_MS);
    expect(s.sim.cardMods.ventBarrierHp).toBe(9);
    expect(s.sim.turret.heat).toBeGreaterThanOrEqual(9);
    expect(s.breachFlashMs).toBe(0);
    expect(s.defenseHpTrailHoldMs).toBe(0);
    expect(playHeatHexSpy).toHaveBeenCalledTimes(1);
    expect(playTurretHitSpy).not.toHaveBeenCalled();
    expect(s.hordeSpecialFx.getActiveSpitsView().length).toBeGreaterThan(0);

    playTurretHitSpy.mockRestore();
    playVolatileSpy.mockRestore();
    playHeatHexSpy.mockRestore();

    // Shield break + one-shot kill cycles keep the exact same Int32Array backing reference (zero GC reallocation)
    s.sim = createSimState(9407, {
      totalTides: 1,
      enableUpgrades: false,
      baseArmorShred: 1,
      turretSpec: makePrecisionTurret({ damage: 170 }),
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 2, spawnIntervalTicks: 120, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    scene.update(16, FIXED_DT_MS);
    const breakTarget = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    breakTarget.y = 320;
    s.aimX = breakTarget.x;
    s.aimY = breakTarget.y;
    s.pointerDownLeft = true;
    for (let step = 0; step < 10 && s.ashlingShatterPool.getActiveCount() === 0; step += 1) {
      scene.update(40 + step * 17, FIXED_DT_MS);
    }
    expect(s.ashlingShatterPool.getActiveCount()).toBeGreaterThan(0);
    expect(s.preShieldedAegisIds).toBe(backingBufferRef);

    // One-shot kill (damage=300, shred=1) also triggers shield-shatter cleanly with the exact same Int32Array buffer
    s.ashlingShatterPool.reset();
    s.pointerDownLeft = false;
    s.sim = createSimState(9409, {
      totalTides: 1,
      enableUpgrades: false,
      baseArmorShred: 1,
      turretSpec: makePrecisionTurret({ damage: 300 }),
      tideProvider: makeSoloTide([
        { spec: aegisSpec, count: 2, spawnIntervalTicks: 120, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    for (let w = 0; w < 6 && s.sim.ashers.length === 0; w += 1) {
      scene.update(400 + w * 20, FIXED_DT_MS);
    }
    const oneShotTarget = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    expect(oneShotTarget).toBeDefined();
    oneShotTarget.y = 320;
    s.aimX = oneShotTarget.x;
    s.aimY = oneShotTarget.y;
    s.pointerDownLeft = true;
    let oneShotTriggered = false;
    for (let step = 0; step < 12; step += 1) {
      scene.update(550 + step * 20, FIXED_DT_MS);
      if (s.ashlingShatterPool.getActiveCount() > 0 && s.sim.ashers.length === 0) {
        oneShotTriggered = true;
        break;
      }
    }
    expect(oneShotTriggered).toBe(true);
    expect(s.preShieldedAegisIds).toBe(backingBufferRef);

    // Verify shutdown calls hideAshlingDebutLabels() BEFORE destroySceneDisplayObjects() destroys the label
    const callOrder: string[] = [];
    const origSetVisible = s.ashlingDebutTitleLabel.setVisible.bind(s.ashlingDebutTitleLabel);
    const origDestroy = s.ashlingDebutTitleLabel.destroy.bind(s.ashlingDebutTitleLabel);
    vi.spyOn(s.ashlingDebutTitleLabel, 'setVisible').mockImplementation((v: boolean) => {
      callOrder.push(`setVisible:${String(v)}`);
      return origSetVisible(v);
    });
    vi.spyOn(s.ashlingDebutTitleLabel, 'destroy').mockImplementation(() => {
      callOrder.push('destroy');
      origDestroy();
    });
    s.events.emit('shutdown');
    const hideIdx = callOrder.indexOf('setVisible:false');
    const destroyIdx = callOrder.indexOf('destroy');
    expect(hideIdx).toBeGreaterThanOrEqual(0);
    expect(destroyIdx).toBeGreaterThan(hideIdx);
    // Never calls setVisible AFTER destroy!
    expect(callOrder.slice(destroyIdx + 1).some((entry) => entry.startsWith('setVisible'))).toBe(false);
    expect(s.preShieldedAegisCount).toBe(0);
    expect(s.preShieldedAegisIds).toBe(backingBufferRef);
  });

  it('13. Slice 2 (#8 scorch-hexer T7 + R30-3 + R30-4 + tide-qa [11:22]): data, charge ratio, knockback-separation guard, heat feel, clipped 11-vert star hull & overlay, smooth heavy-shield lerp, debut deferral, and T7 replay/separation/scene lifecycle', () => {
    // -----------------------------------------------------------------------
    // 1. Data contract & T7 replacement + Yield-to-SSOT
    // -----------------------------------------------------------------------
    const hexerDef = EXPANSION_ASHLING_BY_ID['scorch-hexer'];
    expect(hexerDef).toBeDefined();
    expect(hexerDef).toMatchObject({
      id: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      hp: 42,
      shield: 0,
      shieldDamageReduction: 0,
      speed: 115,
      contactDamage: 3,
      attackRange: 540,
      attackCooldownSec: 2.65,
      turretHeatOnHit: 9,
      armorHardness: 0.18,
      knockbackResist: 0.15,
      threatWeight: 1.75,
      visualRadius: 14,
      debutTide: 7,
      debutTitle: '新灰者登场 · 炙喉热蚀',
      debutCue: '远距蓄力喷吐热蚀弹+9炮热 · 抢杀止热',
      debutAccentHex: 0xfb923c,
      debutSteadyAccentHex: 0xd99226,
    });
    expect(hexerDef!.debutCue.length).toBeLessThanOrEqual(24);
    expect(resolveAshlingDefById('scorch-hexer')?.name).toBe('炙喉热蚀');
    expect(ASHLING_DEBUT_BY_TIDE[7]?.ashlingId).toBe('scorch-hexer');
    expect(resolveAshlingDebutForTide(7)?.title).toBe('新灰者登场 · 炙喉热蚀');

    expect(EXPANSION_TIDE_REPLACEMENTS[7]).toBeDefined();
    const t7Base = TIDES.find((entry) => entry.tideNumber === 7)!;
    const t7Resolved = resolveExpansionTideSpawnGroups(7, t7Base.groups);
    expect(t7Resolved).not.toBe(t7Base.groups);
    const sumByKind = (groups: typeof t7Base.groups, id: string): number =>
      groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
    expect(sumByKind(t7Resolved, 'ember-spitter')).toBe(sumByKind(t7Base.groups, 'ember-spitter') - 3);
    expect(sumByKind(t7Resolved, 'ash-dragger')).toBe(sumByKind(t7Base.groups, 'ash-dragger'));
    expect(t7Resolved.reduce((acc, g) => acc + g.count, 0)).toBe(
      t7Base.groups.reduce((acc, g) => acc + g.count, 0),
    );
    expect(t7Resolved.find((g) => g.ashlingId === 'scorch-hexer')).toEqual({
      ashlingId: 'scorch-hexer',
      count: 3,
      startDelaySec: 1.0,
      intervalSec: 1.15,
    });

    // Yield-to-SSOT guard on Tide 7
    const t7AlreadyMerged = [
      { ashlingId: 'ember-spitter', count: 2, startDelaySec: 1.0, intervalSec: 2.0 },
      { ashlingId: 'scorch-hexer', count: 4, startDelaySec: 1.2, intervalSec: 1.5 },
      { ashlingId: 'ash-dragger', count: 40, startDelaySec: 0, intervalSec: 0.1 },
    ] as const;
    expect(resolveExpansionTideSpawnGroups(7, t7AlreadyMerged)).toBe(t7AlreadyMerged);

    const t7Config = getDefaultTideConfig(7);
    expect(t7Config.groups.some((g) => g.spec.id === 'scorch-hexer' && g.count === 3)).toBe(true);

    // -----------------------------------------------------------------------
    // 2. computeScorchHexerChargeRatio unit & edge-case coverage
    // -----------------------------------------------------------------------
    expect(SCORCH_HEXER_CHARGE_SEC).toBe(0.65);
    expect(SCORCH_HEXER_CHARGE_TICKS).toBe(39);

    const baseChargeSnap = {
      kind: 'scorch-hexer',
      archetype: 'spitter' as const,
      hp: 42,
      y: 415, // exact stopY = 820 - 405
      stopRange: 405,
      rangedCooldownTicks: 39,
      rangedAttackIntervalTicks: 159,
      turretHeatOnHit: 9,
      isBoss: false,
    };
    // Marching above stopY => 0 (exact sim/visual parity, no desync at stopY - 1.5); stationed at stopY => active
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, y: 412.9 })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, y: 413.5 })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, y: 415 })).toBeGreaterThan(0);
    // Outside 39-tick window or <= 0 => 0
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, rangedCooldownTicks: 40 })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, rangedCooldownTicks: 80 })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, rangedCooldownTicks: 0 })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, rangedCooldownTicks: -5 })).toBe(0);

    // Strictly monotonic climb across all 39 ticks (cd = 39 -> 1) from 1/39 to 1.0
    let prevRatio = 0;
    for (let cd = SCORCH_HEXER_CHARGE_TICKS; cd >= 1; cd -= 1) {
      const ratio = computeScorchHexerChargeRatio({ ...baseChargeSnap, rangedCooldownTicks: cd });
      expect(ratio).toBeGreaterThan(prevRatio);
      expect(ratio).toBeLessThanOrEqual(1);
      prevRatio = ratio;
    }
    expect(prevRatio).toBeCloseTo(1, 6);

    // Non-heat ember-spitter, Boss, dead, and NaN inputs all return 0
    expect(
      computeScorchHexerChargeRatio({
        ...baseChargeSnap,
        kind: 'ember-spitter',
        turretHeatOnHit: undefined,
      }),
    ).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, isBoss: true })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, hp: 0 })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, hp: Number.NaN })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, y: Number.NaN })).toBe(0);
    expect(computeScorchHexerChargeRatio({ ...baseChargeSnap, stopRange: Number.NaN })).toBe(0);
    expect(
      computeScorchHexerChargeRatio({ ...baseChargeSnap, rangedCooldownTicks: Number.NaN }),
    ).toBe(0);
    expect(computeScorchHexerChargeRatio(baseChargeSnap, Number.NaN)).toBe(0);

    // -----------------------------------------------------------------------
    // 3. R30-3 knockback + separation bypass guard:
    //    scorch-hexer knocked to stopY - 2.5 with rangedCooldownTicks = 1 MUST clamp >= 39
    //    unconditionally on the y < stopY branch even if separateMovingAshers pushes it back
    //    past stopY on the exact same tick (ZERO 16.7ms ambush fire!)
    // -----------------------------------------------------------------------
    const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);
    const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
    expect(hexerSpec.turretHeatOnHit).toBe(9);
    expect(hexerSpec.radius).toBe(14);
    expect(hexerSpec.stopRange).toBeCloseTo(405, 3);

    const r303State = createSimState(9501, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide(
        [
          { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
          { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ],
        7,
      ),
    });
    stepSim(r303State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const r303Hexer = r303State.ashers.find((a) => a.kind === 'scorch-hexer')!;
    const r303Crowder = r303State.ashers.find((a) => a.kind === 'ash-dragger')!;
    const hexStopY = r303State.world.defenseLineY - r303Hexer.stopRange!;
    expect(hexStopY).toBeCloseTo(415, 3);

    // Place scorch-hexer at stopY - 1.8 (413.2) with cd = 1 (at speed=115 => 1.4375px/tick, normal movement
    // reaches 414.6375 < 415), and overlap a dragger directly behind it so separateMovingAshers (up to 1.55x = 2.228px)
    // vaults scorch-hexer onto stopY (415) on tick 0!
    r303Hexer.x = TURRET_X;
    r303Hexer.y = hexStopY - 1.8;
    r303Hexer.vy = r303Hexer.speed;
    r303Hexer.rangedCooldownTicks = 1;
    r303Crowder.x = TURRET_X;
    r303Crowder.y = hexStopY - 10;
    r303Crowder.vy = r303Crowder.speed;

    const tick0Evs = stepSim(r303State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(tick0Evs.some((e) => e.type === 'turret_hit')).toBe(false);
    // Verify separation ACTUALLY catapulted scorch-hexer to stopY on tick 0 (bypassing movement-arrival clamp!)
    expect(r303Hexer.y).toBeGreaterThanOrEqual(hexStopY);
    // Clamped unconditionally on y < stopY branch BEFORE separation vaulted it to stopY!
    expect(r303Hexer.rangedCooldownTicks).toBeGreaterThanOrEqual(SCORCH_HEXER_CHARGE_TICKS);

    // Move crowder away and advance: MUST NOT ambush-fire on t=1 (must wait full >= 39 ticks)!
    r303Crowder.x = ROAD_LEFT + 30;
    r303Crowder.y = 200;
    r303Crowder.vy = 0;
    r303Crowder.speed = 0;
    let r303FiredAt = -1;
    for (let t = 1; t <= 45; t += 1) {
      const evs = stepSim(r303State, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (evs.some((e) => e.type === 'turret_hit' && e.targetId === r303Hexer.id)) {
        r303FiredAt = t;
        break;
      }
    }
    expect(r303FiredAt).toBeGreaterThanOrEqual(SCORCH_HEXER_CHARGE_TICKS);

    // Non-regression: non-heat ember-spitter at y < stopY with cd = 1 is NOT clamped by R30-3
    const spitterR303Spec = makeDataAsherSpec('ember-spitter', 1);
    const spitterR303State = createSimState(95012, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      tideProvider: makeSoloTide([
        { spec: spitterR303Spec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    stepSim(spitterR303State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const spitterR303 = spitterR303State.ashers[0]!;
    const spitterStopY = spitterR303State.world.defenseLineY - spitterR303.stopRange!;
    spitterR303.x = TURRET_X;
    spitterR303.y = spitterStopY - 10;
    spitterR303.vy = spitterR303.speed;
    spitterR303.rangedCooldownTicks = 1;
    stepSim(spitterR303State, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(spitterR303.rangedCooldownTicks).toBe(1);

    // -----------------------------------------------------------------------
    // 4. +9 turretHeatOnHit gameplay feel shift vs untouched ember-spitter
    // -----------------------------------------------------------------------
    const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
    expect(spitterSpec.turretHeatOnHit).toBeUndefined();

    const runHeatPressureDuel = (enemySpec: typeof hexerSpec) => {
      const state = createSimState(9502, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({
          damage: 1,
          fireRate: 5,
          heatPerShot: 4.2,
          coolRate: 21, // steady-state net heat ~0 without external heat pressure
          maxHeat: 100,
        }),
        tideProvider: makeSoloTide(
          [
            {
              spec: enemySpec,
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X - 40, TURRET_X + 40],
            },
          ],
          7,
        ),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
      stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: false });
      expect(state.ashers).toHaveLength(2);
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i]!;
        a.y = state.world.defenseLineY - (a.stopRange ?? 0);
        a.vy = 0;
        a.rangedCooldownTicks = 10 + i * 25;
      }
      state.turret.heat = 58; // active sustained firing baseline
      let peakHeat = state.turret.heat;
      let overheatedAtTick = -1;
      let enteredRedlineAtTick = -1;
      for (let t = 1; t <= 420; t += 1) {
        // Aim off-lane so enemies survive and fire steadily while turret fires continuously
        const evs = stepSim(state, { aimX: ROAD_LEFT + 10, aimY: 120, holdFire: true });
        if (state.turret.heat > peakHeat) {
          peakHeat = state.turret.heat;
        }
        if (enteredRedlineAtTick === -1 && state.turret.inRedlineZone) {
          enteredRedlineAtTick = t;
        }
        if (overheatedAtTick === -1 && evs.some((e) => e.type === 'overheat' && e.entered)) {
          overheatedAtTick = t;
          break;
        }
      }
      return { peakHeat, overheatedAtTick, enteredRedlineAtTick };
    };

    const hexerPressure = runHeatPressureDuel(hexerSpec);
    const spitterPressure = runHeatPressureDuel(spitterSpec);
    expect(hexerPressure.overheatedAtTick).toBeGreaterThan(0);
    expect(hexerPressure.enteredRedlineAtTick).toBeGreaterThan(0);
    expect(spitterPressure.overheatedAtTick).toBe(-1);
    expect(hexerPressure.peakHeat).toBeGreaterThan(spitterPressure.peakHeat + 25);

    // -----------------------------------------------------------------------
    // 5. 11-vert tuning-fork hull (writeExpansionAshlingHullVerts + fillStarPolyFast)
    //    & drawScorchHexerDetailOverlay (21 idle / 33 <= 34 charging, WCAG >= 3.0:1, monotonic, clipped)
    // -----------------------------------------------------------------------
    const r = 14;
    const hexVerts = new Float64Array(24);
    const hexCount = writeExpansionAshlingHullVerts(
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      r,
      0,
      hexVerts,
    );
    expect(hexCount).toBe(11);

    // Verify exact 1.44r x 2.16r bounding box, concave notches, and strictly positive CW star winding around (cx, cy)
    let hMinX = Number.POSITIVE_INFINITY;
    let hMaxX = Number.NEGATIVE_INFINITY;
    let hMinY = Number.POSITIVE_INFINITY;
    let hMaxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < hexCount; i += 1) {
      const vx = hexVerts[i * 2]!;
      const vy = hexVerts[i * 2 + 1]!;
      if (vx < hMinX) hMinX = vx;
      if (vx > hMaxX) hMaxX = vx;
      if (vy < hMinY) hMinY = vy;
      if (vy > hMaxY) hMaxY = vy;
      const nextIdx = (i + 1) % hexCount;
      const nx = hexVerts[nextIdx * 2]!;
      const ny = hexVerts[nextIdx * 2 + 1]!;
      // Strictly positive CW cross product around (270, 360) guarantees non-overlapping star triangles
      const cross = (vx - 270) * (ny - 360) - (vy - 360) * (nx - 270);
      expect(cross).toBeGreaterThan(0);
    }
    expect(hMaxX - hMinX).toBeCloseTo(r * 1.44, 3);
    expect(hMaxY - hMinY).toBeCloseTo(r * 2.16, 3);
    // Concavity check: inner prong notches (verts 5 & 7) sit well above flanking tips (verts 4, 6, 8)
    expect(hexVerts[5 * 2 + 1]!).toBeLessThan(hexVerts[4 * 2 + 1]! - r * 0.3);
    expect(hexVerts[7 * 2 + 1]!).toBeLessThan(hexVerts[8 * 2 + 1]! - r * 0.3);

    const g = new RecordingWebGLGraphics();
    g.fillStyle(0x291714, 1);
    fillStarPolyFast(g, 270, 360, hexVerts, hexCount);
    expect(g.strokePathCount).toBe(0);
    expect(g.triangles).toHaveLength(11);
    // Every unclipped triangle fans strictly from (cx, cy) = (270, 360)
    for (const tri of g.triangles) {
      expect(tri.x0).toBe(270);
      expect(tri.y0).toBe(360);
    }

    // Clipped fillStarPolyFast stays strictly inside WORLD_HIGHWAY_CLIP_BOUNDS at all 4 boundaries
    const highwayClip = {
      minX: ROAD_LEFT,
      maxX: ROAD_RIGHT,
      minY: TOP_ENGAGE_Y,
      maxY: DEFENSE_LINE_Y,
    };
    for (const [bx, by] of [
      [ROAD_LEFT + 4, 360],
      [ROAD_RIGHT - 4, 360],
      [270, TOP_ENGAGE_Y + 4],
      [270, DEFENSE_LINE_Y - 4],
    ] as const) {
      writeExpansionAshlingHullVerts(
        { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
        bx,
        by,
        r,
        0,
        hexVerts,
      );
      g.clear();
      g.fillStyle(0x291714, 1);
      fillStarPolyFast(g, bx, by, hexVerts, 11, highwayClip);
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.length).toBeGreaterThan(0);
      for (const tri of g.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    }

    // Degenerate / NaN / non-integer guards on fillStarPolyFast
    g.clear();
    fillStarPolyFast(g, Number.NaN, 360, hexVerts, 11, highwayClip);
    fillStarPolyFast(g, 270, 360, hexVerts, Number.NaN, highwayClip);
    fillStarPolyFast(g, 270, 360, new Float64Array(7), 3.5, highwayClip);
    fillStarPolyFast(g, 270, 360, hexVerts, 2, highwayClip);
    fillStarPolyFast(g, 270, 360, new Float64Array(10), 11, highwayClip);
    fillStarPolyFast(g, 270, 360, hexVerts, 11, { minX: 490, maxX: 50, minY: 74, maxY: 820 });
    expect(g.triangles).toHaveLength(0);

    // drawScorchHexerDetailOverlay: 21 tris idle / 33 <= 34 tris charging, < 2.0Hz pulse, steady Flash-OFF, WCAG >= 3.0:1, monotonic 0/25/50/100%, clipped
    expect(SCORCH_HEXER_IDLE_PULSE_HZ).toBeLessThan(2.0);
    g.clear();
    drawScorchHexerDetailOverlay(
      g,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      r,
      0,
      0,
      true,
      1,
      200,
      highwayClip,
    );
    expect(g.strokePathCount).toBe(0);
    expect(g.triangles).toHaveLength(21);

    g.clear();
    drawScorchHexerDetailOverlay(
      g,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      r,
      0,
      0.85,
      true,
      1,
      200,
      highwayClip,
    );
    expect(g.strokePathCount).toBe(0);
    expect(g.triangles).toHaveLength(33);
    expect(g.triangles.length).toBeLessThanOrEqual(34);

    // Strictly time-invariant at Flash-OFF idle
    const gOffA = new RecordingWebGLGraphics();
    const gOffB = new RecordingWebGLGraphics();
    drawScorchHexerDetailOverlay(
      gOffA,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      r,
      0,
      0,
      false,
      0,
      0,
      highwayClip,
    );
    drawScorchHexerDetailOverlay(
      gOffB,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      r,
      0,
      0,
      false,
      0,
      357,
      highwayClip,
    );
    expect(gOffA.triangles).toEqual(gOffB.triangles);
    expect(gOffA.rects).toEqual(gOffB.rects);

    // WCAG >= 3.0:1 and monotonic luminance across 0% <= 25% <= 50% <= 100% while charging
    const outerLums: number[] = [];
    const coreLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      g.clear();
      drawScorchHexerDetailOverlay(
        g,
        { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
        270,
        360,
        r,
        0,
        0.75,
        fOn,
        fInt,
        180,
        highwayClip,
      );
      expect(g.strokePathCount).toBe(0);
      const emissiveTris = g.triangles.filter((t) => t.color !== 0x3b231e);
      expect(emissiveTris).toHaveLength(30); // 6 conduits + 12 sac + 12 charging ring
      for (const t of emissiveTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      const emissiveRects = g.rects.filter((rc) => rc.color !== 0x1e1412 && rc.color !== 0x3b231e);
      for (const rc of emissiveRects) {
        expect(contrastRatioHex(rc.color, rc.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      if (!fOn) {
        expect(emissiveTris.every((t) => t.color === SCORCH_HEXER_STEADY_HEX)).toBe(true);
      } else if (fInt === 1) {
        expect(emissiveTris.some((t) => t.color === SCORCH_HEXER_FLASH_OUTER_HEX)).toBe(true);
        expect(emissiveTris.some((t) => t.color === SCORCH_HEXER_FLASH_CORE_HEX)).toBe(true);
      }
      // Track min (ring/outer) and max (core) emissive luminance independently
      const lums = emissiveTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)));
      outerLums.push(Math.min(...lums));
      coreLums.push(Math.max(...lums));
    }
    for (let i = 1; i < outerLums.length; i += 1) {
      expect(outerLums[i]!).toBeGreaterThan(outerLums[i - 1]!);
      expect(coreLums[i]!).toBeGreaterThan(coreLums[i - 1]!);
    }

    // Boundary clipping for drawScorchHexerDetailOverlay (both tris & rects) + NaN/degenerate clip safety
    for (const [bx, by] of [
      [ROAD_LEFT + 6, 360],
      [ROAD_RIGHT - 6, 360],
      [270, TOP_ENGAGE_Y + 6],
      [270, DEFENSE_LINE_Y - 6],
    ] as const) {
      g.clear();
      drawScorchHexerDetailOverlay(
        g,
        { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
        bx,
        by,
        r,
        0,
        0.9,
        true,
        1,
        180,
        highwayClip,
      );
      expect(g.strokePathCount).toBe(0);
      expect(g.triangles.length + g.rects.length).toBeGreaterThan(0);
      for (const tri of g.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
      for (const rect of g.rects) {
        expect(rect.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(rect.x + rect.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        expect(rect.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(rect.y + rect.h).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }
    g.clear();
    drawScorchHexerDetailOverlay(
      g,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      Number.NaN,
      0,
      0.5,
      true,
      1,
      100,
      highwayClip,
    );
    drawScorchHexerDetailOverlay(
      g,
      { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
      270,
      360,
      r,
      0,
      0.5,
      true,
      1,
      100,
      { minX: 490, maxX: 50, minY: 74, maxY: 820 },
    );
    expect(g.triangles).toHaveLength(0);
    expect(g.rects).toHaveLength(0);

    // -----------------------------------------------------------------------
    // 6. Scene checks: scorch-hexer clipped hull + white hit-flash, R30-4 smooth heavy-shield
    //    interpolation (swarm_lod & generic isHeavyFrontShield), and tide-qa [11:22] debut deferral
    // -----------------------------------------------------------------------
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '?tide=6&seed=9506' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    s.worldGfx = new RecordingWebGLGraphics();
    s.fxGfx = new RecordingWebGLGraphics();
    s.hudGfx = new RecordingWebGLGraphics();

    // 6a. Full AshtideScene.drawAsher clipping for scorch-hexer (hull + charging overlay + white hit-flash 0xfffdf7)
    const hexAsher: SimState['ashers'][number] = {
      id: 9510,
      kind: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      x: 270,
      y: 415,
      vx: 0,
      vy: 0,
      radius: 14,
      hp: 42,
      maxHp: 42,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0.18,
      speed: 43.5,
      contactDamage: 3,
      reward: 21,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      turretHeatOnHit: 9,
      stopRange: 405,
      rangedCooldownTicks: 10,
      rangedAttackIntervalTicks: 159,
    };
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    const hexKey = s.getEntityIdKey(hexAsher.id);
    for (const [edgeX, edgeY, withHitFlash] of [
      [ROAD_LEFT + 6, 415, false],
      [ROAD_LEFT + 6, 415, true],
      [ROAD_RIGHT - 6, 415, true],
      [270, TOP_ENGAGE_Y + 6, true],
      [270, DEFENSE_LINE_Y - 6, true],
    ] as const) {
      if (withHitFlash) {
        s.hitFlashController.trigger(hexKey, 0.18, false);
      } else {
        s.hitFlashController.clearTarget(hexKey);
      }
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, { ...hexAsher, x: edgeX, y: edgeY }, edgeX, edgeY, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.triangles.length).toBeGreaterThan(15);
      if (withHitFlash) {
        expect(s.worldGfx.triangles.some((t) => t.color === 0xfffdf7)).toBe(true);
      }
      for (const tri of s.worldGfx.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    }
    s.hitFlashController.clearTarget(hexKey);

    // 6b. R30-4 smooth interpolation at 0% / 5% / 50% / 100% for:
    //     (i) swarm_lod heavy shield bar (slag-aegis)
    const lodAegis: SimState['ashers'][number] = {
      id: 9511,
      kind: 'slag-aegis',
      name: '炉盾前卫',
      archetype: 'armored',
      x: 270,
      y: 220,
      vx: 0,
      vy: 33,
      radius: 20,
      hp: 42,
      maxHp: 42,
      shield: 155,
      maxShield: 155,
      armor: 0,
      hardness: 0.95,
      speed: 33,
      contactDamage: 11,
      reward: 28,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    };
    const lodBarSamples: Array<{ color: number; alpha: number; lum: number }> = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.05],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, lodAegis, 270, 220, 120, 'swarm_lod');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const edgeRect = s.worldGfx.rects.find(
        (rc) => Math.abs(rc.h - 2) < 0.05 && Math.abs(rc.w - lodAegis.radius * 1.28) < 0.5,
      );
      expect(edgeRect).toBeDefined();
      expect(contrastRatioHex(edgeRect!.color, edgeRect!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      lodBarSamples.push({
        color: edgeRect!.color,
        alpha: edgeRect!.alpha,
        lum: hexRelLum(blendOverBg(edgeRect!.color, edgeRect!.alpha, ASPHALT_HEX)),
      });
    }
    expect(lodBarSamples[0]!.color).toBe(0x5ea3cc);
    expect(lodBarSamples[1]!.color).not.toBe(0x67e8f9); // ZERO 5% step jump to full cyan!
    expect(lodBarSamples[3]!.color).toBe(0x67e8f9);
    for (let i = 1; i < lodBarSamples.length; i += 1) {
      expect(lodBarSamples[i]!.lum).toBeGreaterThan(lodBarSamples[i - 1]!.lum);
      expect(lodBarSamples[i]!.alpha).toBeGreaterThan(lodBarSamples[i - 1]!.alpha);
    }

    //     (ii) generic isHeavyFrontShield branch (non-slag-aegis armored with maxShield >= 3 * maxHp)
    const genericHeavy: SimState['ashers'][number] = {
      ...lodAegis,
      id: 9512,
      kind: 'custom-bastion',
      hp: 40,
      maxHp: 40,
      shield: 160,
      maxShield: 160,
      y: 360,
    };
    const genericEdgeSamples: Array<{ color: number; alpha: number; lum: number }> = [];
    const genericStudSamples: Array<{ color: number; alpha: number; lum: number }> = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.05],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, genericHeavy, 270, 360, 1, 'standard');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const slabTris = s.worldGfx.triangles.filter(
        (t) =>
          (t.y0 + t.y1 + t.y2) / 3 > 360 + genericHeavy.radius * 0.5 &&
          t.color !== 0x1e293b &&
          t.color !== 0x475569 &&
          t.color !== 0x8b95a3 &&
          t.color !== 0x334155 &&
          t.color !== 0x94a3b8 &&
          t.color !== 0x38bdf8,
      );
      const cyanEdgeTris = slabTris.filter((t) => (t.color & 0xff) > ((t.color >>> 16) & 0xff));
      const goldStudTris = slabTris.filter((t) => ((t.color >>> 16) & 0xff) > (t.color & 0xff));
      expect(cyanEdgeTris.length).toBeGreaterThanOrEqual(12);
      expect(goldStudTris.length).toBe(2);
      for (const t of [...cyanEdgeTris, ...goldStudTris]) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      genericEdgeSamples.push({
        color: cyanEdgeTris[0]!.color,
        alpha: cyanEdgeTris[0]!.alpha,
        lum: hexRelLum(blendOverBg(cyanEdgeTris[0]!.color, cyanEdgeTris[0]!.alpha, ASPHALT_HEX)),
      });
      genericStudSamples.push({
        color: goldStudTris[0]!.color,
        alpha: goldStudTris[0]!.alpha,
        lum: hexRelLum(blendOverBg(goldStudTris[0]!.color, goldStudTris[0]!.alpha, ASPHALT_HEX)),
      });
    }
    expect(genericEdgeSamples[0]!.color).toBe(0x5ea3cc); // ZERO 0x67e8f9 @ 0.95 at Flash 0%!
    expect(genericEdgeSamples[1]!.color).not.toBe(0x67e8f9);
    expect(genericEdgeSamples[3]!.color).toBe(0x67e8f9);
    expect(genericStudSamples[0]!.color).toBe(0xd99226);
    expect(genericStudSamples[3]!.color).toBe(0xfde68a);
    for (let i = 1; i < genericEdgeSamples.length; i += 1) {
      expect(genericEdgeSamples[i]!.lum).toBeGreaterThan(genericEdgeSamples[i - 1]!.lum);
      expect(genericEdgeSamples[i]!.alpha).toBeGreaterThan(genericEdgeSamples[i - 1]!.alpha);
      expect(genericStudSamples[i]!.lum).toBeGreaterThan(genericStudSamples[i - 1]!.lum);
    }

    // 6c. tide-qa [11:22]: debut banner deferral while bannerTimerMs > 0 (never clobbers equipped-card banner!)
    const bannerProbe = s as unknown as {
      bannerTimerMs: number;
      showBanner: (message: string, durationMs: number) => void;
    };
    s.ashlingDebutBanner.reset();
    s.sim.tide = 6;
    s.sim.phase = 'combat';
    s.sim.ashers = [{ ...lodAegis, y: 220 }];
    bannerProbe.showBanner('已装配 · 破甲熔炉 · 第 6 潮', 400);
    expect(bannerProbe.bannerTimerMs).toBe(400);

    // Step 10 frames (166.7ms < 400ms): equipped-card banner stays visible, debut is cleanly deferred!
    for (let f = 1; f <= 10; f += 1) {
      s.hudGfx.clear();
      scene.update(1000 + f * 17, FIXED_DT_MS);
    }
    expect(bannerProbe.bannerTimerMs).toBeGreaterThan(0);
    expect(s.bannerLabel.visible).toBe(true);
    expect(s.bannerLabel.text).toBe('已装配 · 破甲熔炉 · 第 6 潮');
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.ashlingDebutTitleLabel.visible).toBe(false);
    expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0e13)).toBe(true);
    expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0f15)).toBe(false);

    // Advance past remaining bannerTimerMs (~250ms): routine banner finishes and Debut Banner triggers cleanly!
    for (let f = 11; f <= 30; f += 1) {
      s.hudGfx.clear();
      scene.update(1000 + f * 17, FIXED_DT_MS);
    }
    expect(bannerProbe.bannerTimerMs).toBe(0);
    expect(s.bannerLabel.visible).toBe(false);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.ashlingDebutTitleLabel.text).toBe('新灰者登场 · 炉盾前卫');
    expect(s.ashlingDebutCueLabel.visible).toBe(true);
    expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0f15)).toBe(true);
    s.events.emit('shutdown');

    // -----------------------------------------------------------------------
    // 7. ?tide=7 deterministic twin-hash replay + T7 crowd-separation invariant
    //    + T7 AshtideScene debut lifecycle
    // -----------------------------------------------------------------------
    const runTide7Replay = (seed: number) => {
      const state = createSimState(seed, { startTide: 7, enableUpgrades: true });
      const hashes: string[] = [hashSimState(state)];
      let sawScorchHexer = false;
      for (let t = 0; t < 420; t += 1) {
        const target = state.ashers
          .filter((a) => a.hp > 0)
          .sort((a, b) => b.y - a.y)[0];
        stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 260,
          holdFire: target !== undefined && t % 6 !== 0,
        });
        for (const a of state.ashers) {
          if (a.kind === 'scorch-hexer') {
            sawScorchHexer = true;
          }
        }
        hashes.push(hashSimState(state));
      }
      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(state));
      return { state, hashes, sawScorchHexer };
    };

    const t7RunA = runTide7Replay(20261201);
    const t7RunB = runTide7Replay(20261201);
    expect(t7RunA.sawScorchHexer).toBe(true);
    expect(t7RunA.hashes).toEqual(t7RunB.hashes);

    // T7 crowd-separation invariant (0 crushed pairs < 0.55 sumR, 0 stalls >= 3s)
    const sepState = createSimState(20261201, {
      startTide: 7,
      totalTides: 7,
      enableUpgrades: false,
      maxHp: 5000,
    });
    const engagedSinceTick = new Map<number, number>();
    const lastProgressY = new Map<number, { y: number; tick: number }>();
    let crushedCount = 0;
    let stalledCount = 0;
    let sawScorchOnHighway = false;
    let sawScorchChargingOnHighway = false;

    for (let tick = 1; tick <= 900 && sepState.phase === 'combat'; tick += 1) {
      stepSim(sepState, { aimX: TURRET_X, aimY: 260, holdFire: false });
      const active = sepState.ashers.filter((a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6);
      for (const a of active) {
        if (a.kind === 'scorch-hexer') {
          sawScorchOnHighway = true;
          if (computeScorchHexerChargeRatio(a, sepState.world.defenseLineY) > 0) {
            sawScorchChargingOnHighway = true;
          }
        }
        if (a.vy <= 0) {
          continue;
        }
        if (!engagedSinceTick.has(a.id)) {
          engagedSinceTick.set(a.id, tick);
          lastProgressY.set(a.id, { y: a.y, tick });
        } else {
          const prev = lastProgressY.get(a.id)!;
          if (a.y - prev.y >= 1.0) {
            lastProgressY.set(a.id, { y: a.y, tick });
          } else if (tick - prev.tick >= 180) {
            stalledCount += 1;
          }
        }
      }
      for (let i = 0; i < active.length; i += 1) {
        const a = active[i]!;
        if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
        for (let j = i + 1; j < active.length; j += 1) {
          const b = active[j]!;
          if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
          if (Math.hypot(a.x - b.x, a.y - b.y) < 0.55 * (a.radius + b.radius)) {
            crushedCount += 1;
          }
        }
      }
    }
    expect(sawScorchOnHighway).toBe(true);
    expect(sawScorchChargingOnHighway).toBe(true);
    expect(crushedCount).toBe(0);
    expect(stalledCount).toBe(0);

    // T7 AshtideScene debut lifecycle (?tide=7&seed=20261201)
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '?tide=7&seed=20261201' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const t7Scene = new AshtideScene();
    t7Scene.create();
    const s7 = t7Scene as unknown as SceneProbe & { bannerTimerMs: number };
    s7.worldGfx = new RecordingWebGLGraphics();
    s7.fxGfx = new RecordingWebGLGraphics();
    s7.hudGfx = new RecordingWebGLGraphics();

    expect(s7.sim.tide).toBe(7);
    expect(s7.ashlingDebutBanner.getViewState().active).toBe(false);

    let t7EmergedTick = -1;
    let firstHexerY = Number.NEGATIVE_INFINITY;
    for (let tick = 1; tick <= 600; tick += 1) {
      t7Scene.update(tick * 17, FIXED_DT_MS);
      const hexer = s7.sim.ashers.find((a) => a.kind === 'scorch-hexer');
      const active = s7.ashlingDebutBanner.getViewState().active;
      if (
        hexer === undefined ||
        hexer.y - hexer.radius < ASHLING_DEBUT_CLEAR_Y ||
        s7.bannerTimerMs > 0
      ) {
        expect(active).toBe(false);
      } else {
        expect(active).toBe(true);
        t7EmergedTick = tick;
        firstHexerY = hexer.y;
        break;
      }
    }
    expect(t7EmergedTick).toBeGreaterThan(120);
    expect(firstHexerY - 14).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
    expect(s7.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s7.ashlingDebutTitleLabel.text).toBe('新灰者登场 · 炙喉热蚀');
    expect(s7.ashlingDebutCueLabel.visible).toBe(true);
    expect(s7.ashlingDebutCueLabel.text).toBe('远距蓄力喷吐热蚀弹+9炮热 · 抢杀止热');
    expect(s7.hudGfx.strokePathCount).toBe(0);
    expect(s7.worldGfx.strokePathCount).toBe(0);
    s7.events.emit('shutdown');
  });

  // =========================================================================
  // 14. Commit 7 5-Class Audit Hardening (8 verified P1/P2 defects)
  // =========================================================================
  describe('14. Commit 7 5-Class Audit Hardening (8 verified P1/P2 defects)', () => {
    it('14.1 [P1 Cat 1] tidereel hover phase blocks pierce on shielded slag-aegis while keeping return phase unblocked', () => {
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const state = createSimState(7001, {
        ...reelOpts,
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: {
          ...reelOpts.turretSpec,
          spreadRad: 0,
          critChance: 0,
          knockback: 0,
          heatPerShot: 0,
        },
        tideProvider: makeSoloTide([
          {
            spec: aegisSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
          {
            spec: draggerSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ]),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const aegis = state.ashers.find((a) => a.kind === 'slag-aegis')!;
      const bystander = state.ashers.find((a) => a.kind === 'ash-dragger')!;
      expect(aegis).toBeDefined();
      expect(bystander).toBeDefined();
      // Ensure slag-aegis has smaller ID so hoverTargetsScratch visits it first
      expect(aegis.id).toBeLessThan(bystander.id);
      aegis.x = TURRET_X;
      aegis.y = 400;
      aegis.vy = 0;
      aegis.speed = 0;
      aegis.shield = 155;
      aegis.maxShield = 155;
      bystander.x = TURRET_X;
      bystander.y = 392;
      bystander.vy = 0;
      bystander.speed = 0;
      const bystanderInitialHp = bystander.hp;

      // Inject a tidereel sawblade directly entering hover phase at (TURRET_X, 400) with pierceLeft = 4
      state.projectiles.push({
        id: state.nextEntityId++,
        weaponId: 'tidereel',
        x: TURRET_X,
        y: 400,
        prevX: TURRET_X,
        prevY: 410,
        vx: 0,
        vy: 0,
        damage: 38.6,
        baseDamage: 38.6,
        radius: 26,
        pierceLeft: 4,
        piercedCount: 0,
        isCrit: false,
        hitIds: [],
        lifeTicks: 10,
        bouncesLeft: 0,
        bouncedCount: 0,
        delivery: 'returning_blade',
        bladePhase: 'hover',
        hoverTicksLeft: 4,
        bladeMaxPierce: 4,
        returnDamageMult: 1.4,
        knockback: 0,
      });

      const hoverEvents = stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const aegisHoverHit = hoverEvents.find((e) => e.type === 'hit' && e.targetId === aegis.id);
      const bystanderHoverHit = hoverEvents.find(
        (e) => e.type === 'hit' && e.targetId === bystander.id,
      );
      expect(aegisHoverHit).toBeDefined();
      expect(aegis.shield).toBeLessThan(155);
      // Shielded slag-aegis MUST block hover pierce so bystander behind it is untouched during hover
      expect(bystanderHoverHit).toBeUndefined();
      expect(bystander.hp).toBe(bystanderInitialHp);
      expect(state.projectiles[0]!.pierceLeft).toBe(-1);

      // Advance remaining hover ticks -> still zero bystander damage until return phase begins
      for (let t = 0; t < 3; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(bystander.hp).toBe(bystanderInitialHp);
      expect(state.projectiles[0]?.bladePhase).toBe('return');

      // Return phase remains intentionally unblocked (curved back-slice can hit both!)
      // Place bystander slightly toward turret along return trajectory
      bystander.y = 430;
      let bystanderReturnHit = false;
      for (let t = 0; t < 25 && state.projectiles.length > 0; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
        if (evs.some((e) => e.type === 'hit' && e.targetId === bystander.id)) {
          bystanderReturnHit = true;
          break;
        }
      }
      expect(bystanderReturnHit).toBe(true);
    });

    it('14.2 [P1 Cat 1/2] blockedByAegis suppresses false volatile yellow heat-spike ring while ventBarrierHp preserves heat + ring', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();

      const makeFlareSkitter = (id: number): Asher => ({
        id,
        kind: 'flare-skitter',
        name: '燃爆疾虫',
        archetype: 'sprinter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        vx: 0,
        vy: 120,
        speed: 120,
        radius: 11,
        hp: 26,
        maxHp: 26,
        armor: 0,
        shield: 0,
        maxShield: 0,
        shieldDamageReduction: 0,
        hardness: 0.12,
        baseHardness: 0.12,
        kbResist: 0.1,
        contactDamage: 14,
        turretHeatOnHit: 10,
        selfDestructOnAttack: true,
        reward: 19,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      });

      // A. Aegis blocks flare-skitter breach: emits turret_hit with blockedByAegis: true, heat=0, detonation hasHeatSpike=false
      s.sim.ashers = [makeFlareSkitter(9701)];
      s.sim.tideState.pendingSpawns = [
        { spawnAtTick: 999_999, laneX: TURRET_X, spec: makeDataAsherSpec('ash-dragger', 1) },
      ];
      s.sim.tideState.totalToSpawn = 10;
      s.sim.tideState.spawnedCount = 1;
      s.sim.cardMods.aegisRechargeSec = 8.5;
      s.sim.cardMods.aegisReady = true;
      s.sim.cardMods.aegisCooldownTicks = 0;
      s.sim.cardMods.ventBarrierHp = 0;
      s.sim.turret.heat = 0;
      s.sim.turret.overheated = false;
      s.sim.turret.fireCooldown = 10;
      s.hordeSpecialFx.reset();

      scene.update(100, FIXED_DT_MS);
      const aegisHitEv = s.sim.lastEvents.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === 9701,
      );
      expect(aegisHitEv).toBeDefined();
      expect(aegisHitEv!.damage).toBe(0);
      expect(aegisHitEv!.blockedByAegis).toBe(true);
      expect(s.sim.turret.heat).toBe(0);
      const aegisDets = s.hordeSpecialFx.getActiveVolatileDetonationsView();
      expect(aegisDets.length).toBe(1);
      expect(aegisDets[0]!.hasHeatSpike).toBe(false);

      // B. ventBarrierHp absorbs flare-skitter breach: blockedByAegis is undefined, heat IS applied (+10), detonation hasHeatSpike=true
      s.sim.ashers = [makeFlareSkitter(9702)];
      s.sim.cardMods.aegisReady = false;
      s.sim.cardMods.aegisCooldownTicks = 300;
      s.sim.cardMods.ventBarrierHp = 50;
      s.sim.turret.heat = 0;
      s.sim.turret.overheated = false;
      s.sim.turret.fireCooldown = 10;
      s.hordeSpecialFx.reset();

      scene.update(117, FIXED_DT_MS);
      const barrierHitEv = s.sim.lastEvents.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === 9702,
      );
      expect(barrierHitEv).toBeDefined();
      expect(barrierHitEv!.damage).toBe(0);
      expect(barrierHitEv!.blockedByAegis).toBeUndefined();
      expect(s.sim.turret.heat).toBeCloseTo(10, 4);
      const barrierDets = s.hordeSpecialFx.getActiveVolatileDetonationsView();
      expect(barrierDets.length).toBe(1);
      expect(barrierDets[0]!.hasHeatSpike).toBe(true);

      s.events.emit('shutdown');
    });

    it('14.3 [P1 Cat 2] slag-aegis white hit-flash (0xfffdf7) illuminates protruding 2.72r front tower shield and clips strictly inside highway', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };

      const shieldedAegis: Asher = {
        id: 9703,
        kind: 'slag-aegis',
        name: '炉盾前卫',
        archetype: 'armored',
        x: 270,
        y: 400,
        vx: 0,
        vy: 33,
        speed: 33,
        radius: 20,
        hp: 42,
        maxHp: 42,
        armor: 0,
        shield: 155,
        maxShield: 155,
        shieldDamageReduction: 0.78,
        hardness: 0.95,
        baseHardness: 0.95,
        unshieldedHardness: 0.15,
        shieldBlocksPierce: true,
        kbResist: 0.45,
        contactDamage: 11,
        reward: 28,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
      const key = s.getEntityIdKey(shieldedAegis.id);
      s.hitFlashController.trigger(key, 0.95, true);

      // Direct unit coverage of drawSlagAegisShieldHitFlash (zero-GC, guards, highway clip)
      const directGfx = new RecordingWebGLGraphics();
      const clip = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
      drawSlagAegisShieldHitFlash(directGfx, Number.NaN, 400, 20, 0.9, clip);
      drawSlagAegisShieldHitFlash(directGfx, 270, 400, 0, 0.9, clip);
      drawSlagAegisShieldHitFlash(directGfx, 270, 400, 20, 0.01, clip);
      drawSlagAegisShieldHitFlash(directGfx, 270, 400, 20, 0.9, { minX: 100, maxX: 50, minY: 74, maxY: 820 });
      expect(directGfx.triangles.length).toBe(0);
      drawSlagAegisShieldHitFlash(directGfx, 270, 400, 20, 0.9, clip);
      expect(directGfx.strokePathCount).toBe(0);
      expect(directGfx.triangles.length).toBe(12);
      expect(directGfx.triangles.every((t) => t.color === 0xfffdf7)).toBe(true);

      // Center draw: white 0xfffdf7 triangles MUST include 4 chassis + 12 protruding 2.72r tower-shield tris
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, shieldedAegis, 270, 400, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const whiteTris = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
      expect(whiteTris.length).toBe(16);
      const prowWhiteTris = whiteTris.filter(
        (t) => Math.max(t.y0, t.y1, t.y2) > 400 + 20 * 0.82 + 0.5,
      );
      expect(prowWhiteTris.length).toBeGreaterThanOrEqual(10);
      const maxWhiteAbsX = Math.max(
        ...whiteTris.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]),
      );
      expect(maxWhiteAbsX).toBeGreaterThan(20 * 1.25);

      // Left & right road edges: all 0xfffdf7 tower-shield flash triangles stay strictly clipped inside [ROAD_LEFT, ROAD_RIGHT]
      for (const edgeX of [ROAD_LEFT + 20, ROAD_RIGHT - 20]) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...shieldedAegis, x: edgeX }, edgeX, 400, 1, 'elite');
        const edgeWhite = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(edgeWhite.length).toBeGreaterThan(4);
        for (const tri of edgeWhite) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
      }

      // Unshielded slag-aegis (shield === 0) must NOT draw tower-shield prow hit-flash triangles
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, { ...shieldedAegis, shield: 0 }, 270, 400, 1, 'elite');
      const brokenWhite = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
      const brokenMaxY = Math.max(...brokenWhite.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(brokenMaxY).toBeLessThanOrEqual(400 + 20 * 0.92 + 1e-3);

      s.hitFlashController.clearTarget(key);
      s.events.emit('shutdown');
    });

    it('14.4 [P1 Cat 2] wide slag-aegis shield bar clamps X inside [50, 490] and ground shadow clips >= TOP_ENGAGE_Y (74)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();

      const aegis: Asher = {
        id: 9704,
        kind: 'slag-aegis',
        name: '炉盾前卫',
        archetype: 'armored',
        x: 70,
        y: 400,
        vx: 0,
        vy: 33,
        speed: 33,
        radius: 20,
        hp: 42,
        maxHp: 42,
        armor: 0,
        shield: 155,
        maxShield: 155,
        shieldDamageReduction: 0.78,
        hardness: 0.95,
        baseHardness: 0.95,
        unshieldedHardness: 0.15,
        shieldBlocksPierce: true,
        kbResist: 0.45,
        contactDamage: 11,
        reward: 28,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };

      // A. Wide 1.22x shield bar (rim + trough + fill) at left edge x=70 and right edge x=470 stays strictly inside [50, 490]
      for (const edgeX of [70, 470]) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...aegis, x: edgeX }, edgeX, 400, 1, 'elite');
        const shieldBarRects = s.worldGfx.rects.filter(
          (rc) =>
            (rc.color === 0x5ea3cc ||
              rc.color === 0x7dd3fc ||
              rc.color === 0x0c1f2e ||
              rc.color === 0x38bdf8) &&
            rc.h <= 6.5 &&
            rc.w >= 40,
        );
        expect(shieldBarRects.length).toBe(3);
        for (const rc of shieldBarRects) {
          expect(rc.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
      }

      // B. Grunt ground shadow at emerging y=65 clips strictly >= TOP_ENGAGE_Y (74)
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, { ...aegis, x: 270, y: 65 }, 270, 65, 1, 'elite');
      const shadowRects = s.worldGfx.rects.filter(
        (rc) => rc.color === 0x080a0e && Math.abs(rc.alpha - 0.46) < 1e-3,
      );
      expect(shadowRects.length).toBeGreaterThan(0);
      for (const sr of shadowRects) {
        expect(sr.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(sr.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(sr.x + sr.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }

      s.events.emit('shutdown');
    });

    it('14.5 [P1 Cat 2] Debut Banner early-kill fallback triggers when T6 slag-aegis is killed at y=100 before clearing y-r>=124 (still respecting bannerTimerMs)', () => {
      // Pure controller unit coverage for onSpeciesEngaged (guards + dedup + onSpeciesEmerged untouched)
      const ctrl = new AshlingDebutBannerController();
      expect(ctrl.onSpeciesEngaged(6, 'slag-aegis', true)).toBe(false); // stress mode suppressed
      expect(ctrl.onSpeciesEngaged(Number.NaN, 'slag-aegis', false)).toBe(false);
      expect(ctrl.onSpeciesEngaged(6, '', false)).toBe(false);
      expect(ctrl.onSpeciesEngaged(6, 'ash-dragger', false)).toBe(false);
      expect(ctrl.onSpeciesEngaged(6, 'scorch-hexer', false)).toBe(false);
      expect(
        ctrl.onSpeciesEmerged(6, [{ kind: 'slag-aegis', hp: 42, y: 100, radius: 20 }], ASHLING_DEBUT_CLEAR_Y, false),
      ).toBe(false);
      expect(ctrl.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(true);
      expect(ctrl.getViewState().active).toBe(true);
      expect(ctrl.getViewState().ashlingId).toBe('slag-aegis');
      expect(ctrl.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(false); // deduplicated

      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?tide=6&seed=20261201' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();

      expect(s.sim.tide).toBe(6);
      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

      // Early kill in the upper emergence dead zone (y=100, y - r = 80 < 124) while routine bannerTimerMs=300 is still active
      s.bannerTimerMs = 300;
      s.sim.ashers = [];
      s.sim.tideState.pendingSpawns = [];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 40,
          targetId: 9705,
          kind: 'slag-aegis',
          x: 270,
          y: 100,
          radius: 20,
          bounty: 28,
          isBoss: false,
          overkillDamage: 20,
          angle: -Math.PI / 2,
          isCrit: false,
        },
      ]);
      // While bannerTimerMs > 0, equipped-card / tide banner MUST NOT be clobbered
      s.checkAshlingDebutEmergence();
      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);

      // As soon as bannerTimerMs expires, fallback triggers debut banner cleanly via onSpeciesEngaged
      s.bannerTimerMs = 0;
      s.checkAshlingDebutEmergence();
      const view = s.ashlingDebutBanner.getViewState();
      expect(view.active).toBe(true);
      expect(view.ashlingId).toBe('slag-aegis');
      expect(view.title).toBe('新灰者登场 · 炉盾前卫');

      s.events.emit('shutdown');
    });

    it('14.6 [P1 Cat 3] Zero-GC refactoring in stepBurnZones, triggerOverheatBlast, triggerHitCounterSalvo, and computeSplitProjectileMods preserves bit-identical determinism', () => {
      // A. Static source verification against hot-path allocations in src/sim/engine.ts
      const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
      const sliceFn = (startSig: string, nextSig: string): string => {
        const start = engineSrc.indexOf(startSig);
        const end = engineSrc.indexOf(nextSig, start + 1);
        expect(start, `missing ${startSig}`).toBeGreaterThan(-1);
        expect(end, `missing ${nextSig}`).toBeGreaterThan(start);
        return engineSrc.slice(start, end);
      };

      const splitModsBody = sliceFn(
        'function computeSplitProjectileMods(',
        'export function getEffectiveTurretBlastRadius(',
      );
      expect(splitModsBody).toContain('splitProjModsScratch');
      expect(splitModsBody).not.toMatch(/return\s*\{\s*damageMult/);

      const overheatBody = sliceFn(
        'function triggerOverheatBlast(',
        'function syncTurretThrottleDerived(',
      );
      expect(overheatBody).toContain('overheatBlastTargetsScratch');
      expect(overheatBody).toContain('compareAshersById');
      expect(overheatBody).toContain('damageAppScratch[0]');
      expect(overheatBody).not.toContain('(a, b) => a.id - b.id');
      expect(overheatBody).not.toContain('state.ashers.filter(');

      const burnZonesBody = sliceFn(
        'function stepBurnZones(',
        'function applyProjectileHitDamage(',
      );
      expect(burnZonesBody).toContain('compareAshersById');
      expect(burnZonesBody).toContain('damageAppScratch[0]');
      expect(burnZonesBody).not.toContain('(a, b) => a.id - b.id');

      const counterSalvoBody = sliceFn(
        'function triggerHitCounterSalvo(',
        'function resolveEnemyAttackOnTurret(',
      );
      expect(counterSalvoBody).not.toContain('const isTargetInRange =');
      expect(counterSalvoBody).not.toContain('const applyCounterImpact =');
      expect(counterSalvoBody).not.toContain('counterSalvoKbScratch.push({');
      expect(counterSalvoBody).toContain('isCounterSalvoTargetInRange(');
      expect(counterSalvoBody).toContain('applyCounterSalvoImpact(');

      // B. Twin-run bit-identical determinism GENUINELY executing burnZones + triggerHitCounterSalvo
      //    (direct + ricochet + counterSalvoKbScratch) + triggerOverheatBlast (overheatBlastKbPool)
      //    + smaller-batch pool reuse verifying applySafeKnockbackBatch(..., count) never reads nulled slots
      const runCombined = () => {
        const st = createSimState(7006, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({
            damage: 25,
            knockback: 50,
            heatPerShot: 60,
            maxHeat: 100,
            range: 900,
          }),
          tideProvider: makeSoloTide([
            {
              spec: makeDataAsherSpec('ash-dragger', 1),
              count: 6,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [180, 230, 280, 330, 380, 270],
            },
          ]),
        });
        st.cardMods.overheatBlastDamage = 30;
        st.cardMods.overheatBlastRadius = 500;
        st.cardMods.overheatBlastKnockback = 80;
        st.cardMods.counterSalvoShots = 2;
        st.cardMods.ricochetBounces = 2;
        st.cardMods.ricochetSearchRadius = 240;
        st.cardMods.counterSalvoHeatRefund = 5;

        for (let t = 0; t < 8; t += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 500, holdFire: false });
        }
        expect(st.ashers.length).toBe(6);
        // idx 0..2: durable targets inside burnZone + overheatBlast + counterSalvo ricochet range (hp=180 so they survive & get knocked back!)
        // idx 3: fragile burn victim (hp=2) to verify burn-zone kill compaction
        // idx 4: t=0 breacher (triggers counterSalvo + ricochet + counterSalvoKbScratch while holdFire=false!)
        // idx 5: t=5 breacher (smaller-batch second counterSalvo verifying pool reuse!)
        st.ashers.forEach((a, idx) => {
          a.vx = 0;
          if (idx <= 2) {
            a.x = 210 + idx * 50;
            a.y = 540;
            a.vy = 20;
            a.hp = 180;
            a.maxHp = 180;
          } else if (idx === 3) {
            a.x = 260;
            a.y = 520;
            a.vy = 0;
            a.hp = 1.5;
            a.maxHp = 30;
          } else if (idx === 4) {
            a.x = 260;
            a.y = DEFENSE_LINE_Y - 0.5;
            a.vy = 120;
            a.hp = 30;
            a.maxHp = 30;
          } else {
            a.x = 300;
            a.y = DEFENSE_LINE_Y - 10;
            a.vy = 120;
            a.hp = 30;
            a.maxHp = 30;
          }
        });
        const durableIds = new Set([st.ashers[0]!.id, st.ashers[1]!.id, st.ashers[2]!.id]);
        const burnVictimId = st.ashers[3]!.id;
        st.burnZones.push({
          id: 901,
          x: 260,
          y: 540,
          radius: 150,
          dps: 120, // 2.0 dmg/tick -> kills burnVictim (hp=1.5) and damages durables
          remainingTicks: 10,
          maxTicks: 10,
        });
        st.turret.heat = 55;
        st.turret.fireCooldown = 0;

        let burnVictimKilled = false;
        let counterSalvoHitEventsT0 = 0;
        let counterSalvoKbApplied = false;
        let overheatBlastCount = 0;
        let overheatBlastKbApplied = false;
        const hashes: string[] = [];

        for (let t = 0; t < 12; t += 1) {
          // Prepare a smaller-batch 2nd overheat blast at t=6 (leaving only 1 durable alive in range)
          if (t === 6) {
            st.turret.overheated = false;
            st.turret.heat = 60;
            st.turret.fireCooldown = 0;
            for (const a of st.ashers) {
              if (durableIds.has(a.id) && a.id !== st.ashers[0]?.id) {
                a.y = 140; // outside overheat blast radius so 2nd blast has smaller kbCount!
              }
            }
          }
          const preDurableMinY = Math.min(
            ...st.ashers.filter((a) => durableIds.has(a.id)).map((a) => a.y),
          );
          const evs = stepSim(st, { aimX: 260, aimY: 540, holdFire: t === 1 || t === 6 });
          const postDurableMinY = Math.min(
            ...st.ashers.filter((a) => durableIds.has(a.id)).map((a) => a.y),
          );
          if (evs.some((e) => e.type === 'kill' && e.targetId === burnVictimId)) {
            burnVictimKilled = true;
          }
          if (t === 0) {
            // holdFire=false & 0 projectiles -> non-DoT hit events on durables come strictly from triggerHitCounterSalvo (direct + ricochet)!
            const csHits = evs.filter(
              (e) => e.type === 'hit' && durableIds.has(e.targetId) && e.damage >= 5,
            );
            counterSalvoHitEventsT0 = csHits.length;
            if (postDurableMinY < preDurableMinY - 5) {
              counterSalvoKbApplied = true;
            }
          }
          if (evs.some((e) => e.type === 'overheat_blast')) {
            overheatBlastCount += 1;
            if (postDurableMinY < preDurableMinY - 10) {
              overheatBlastKbApplied = true;
            }
          }
          hashes.push(hashSimState(st));
        }
        return {
          hashes,
          kills: st.kills,
          hp: st.hp,
          burnVictimKilled,
          counterSalvoHitEventsT0,
          counterSalvoKbApplied,
          overheatBlastCount,
          overheatBlastKbApplied,
        };
      };

      const runA = runCombined();
      const runB = runCombined();
      expect(runA.hashes).toEqual(runB.hashes);
      expect(runA.kills).toBe(runB.kills);
      expect(runA.burnVictimKilled).toBe(true);
      expect(runA.hp).toBeLessThan(500);
      expect(runA.counterSalvoHitEventsT0).toBeGreaterThanOrEqual(2);
      expect(runA.counterSalvoKbApplied).toBe(true);
      expect(runA.overheatBlastCount).toBe(2);
      expect(runA.overheatBlastKbApplied).toBe(true);
    });

    it('14.7 [P1/P2 Cat 4] resolveChargeInterruptPushbackClearance clamps scorch-hexer <= stopY & cd >= 39, and dual-row ranged formations never collapse into a 1D wall', () => {
      // A. resolveChargeInterruptPushbackClearance ranged clamp + immediate reentry cooldown clamp
      const bossSpec = makeWardenSpec(15);
      const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);
      const dartSpec = makeDataAsherSpec('cinder-dart', 1);
      const stateA = createSimState(7007, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ damage: 60, knockback: 0, range: 980 }),
        tideProvider: makeSoloTide([
          {
            spec: hexerSpec,
            count: 9,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: bossSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [270],
          },
          {
            spec: dartSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [120],
          },
        ]),
      });
      stateA.cardMods.counterSalvoShots = 1;
      stateA.cardMods.counterSalvoCooldownSec = 0;
      for (let t = 0; t < 12; t += 1) {
        stepSim(stateA, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      const hexers = stateA.ashers.filter((a) => a.kind === 'scorch-hexer');
      const boss = stateA.ashers.find((a) => a.isBoss)!;
      const breacher = stateA.ashers.find((a) => a.kind === 'cinder-dart')!;
      expect(hexers.length).toBe(9);
      expect(boss).toBeDefined();
      expect(breacher).toBeDefined();

      // Target scorch-hexer at center (270, 415) with low rangedCooldownTicks=5; flankers pack y=415 so baseY has no free lateral X
      const targetHexer = hexers[0]!;
      const stopY = DEFENSE_LINE_Y - targetHexer.stopRange!; // 415
      targetHexer.x = 270;
      targetHexer.y = stopY;
      targetHexer.vy = 0;
      targetHexer.rangedCooldownTicks = 5;
      const flankXs = [75, 120, 165, 210, 330, 375, 420, 465];
      for (let i = 0; i < flankXs.length; i += 1) {
        const f = hexers[i + 1]!;
        f.x = flankXs[i]!;
        f.y = stopY;
        f.vy = 0;
        f.rangedCooldownTicks = 120;
      }

      // Breachfang at y = stopY + pushbackWorld in lunge_surge telegraph so charge_interrupt pushes Boss right onto (270, 415)
      const breachfangInterrupt = TIDEBRINGER_BY_ID['tidebringer-breachfang']!.phases[0]!.chargeInterrupt!;
      const interruptPushWorld = breachfangInterrupt.pushbackRoadUnits * ROAD_TO_WORLD_SCALE;
      boss.entranceComplete = true;
      boss.x = 270;
      boss.y = stopY + interruptPushWorld;
      boss.vy = 0;
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 30;
      boss.telegraphTotalTicks = 60;
      boss.telegraphDamageTaken = Math.max(
        0,
        Math.ceil(boss.maxHp * breachfangInterrupt.damageThresholdRatio) - 25,
      );

      // Order ashers so targetHexer steps BEFORE breacher triggers counterSalvo -> Boss charge_interrupt
      breacher.x = 120;
      breacher.y = DEFENSE_LINE_Y - 0.5;
      breacher.vy = 120;
      stateA.ashers = [targetHexer, ...hexers.slice(1), boss, breacher];

      const intrEvs = stepSim(stateA, { aimX: TURRET_X, aimY: 400, holdFire: false });
      const intrEv = intrEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      expect(intrEv).toBeDefined();
      expect(boss.y).toBeCloseTo(stopY, 2);
      // targetHexer MUST stay <= stopY (never dumped below stopY into 482) AND clamp cd >= 39 when displaced above stopY
      expect(targetHexer.y).toBeLessThanOrEqual(stopY + 1e-6);
      expect(targetHexer.y).toBeLessThan(stopY - 1);
      expect(targetHexer.rangedCooldownTicks!).toBeGreaterThanOrEqual(SCORCH_HEXER_TELEGRAPH_TICKS);

      // B. precomputeStationaryClusters dual-row vertical guard:
      // ember-spitter row (y=325, left half) + stationary bridge (y=370) + scorch-hexer row (y=415, right half)
      // must NOT transitively collapse into one 1D wall that stalls a passing slag-aegis!
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const stateB = createSimState(7008, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        tideProvider: makeSoloTide([
          { spec: spitterSpec, count: 5, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
          { spec: hexerSpec, count: 4, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
          { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
        ]),
      });
      for (let t = 0; t < 12; t += 1) {
        stepSim(stateB, { aimX: TURRET_X, aimY: 300, holdFire: false });
      }
      const spitters = stateB.ashers.filter((a) => a.kind === 'ember-spitter');
      const hexersB = stateB.ashers.filter((a) => a.kind === 'scorch-hexer');
      const runner = stateB.ashers.find((a) => a.kind === 'slag-aegis')!;
      const leftXs = [80, 140, 200, 260];
      for (let i = 0; i < 4; i += 1) {
        spitters[i]!.x = leftXs[i]!;
        spitters[i]!.y = 325;
        spitters[i]!.vy = 0;
        spitters[i]!.rangedCooldownTicks = 9999;
      }
      // Stationary bridge spitter at y=370 (>= stopY=325 so vy=0) sitting between the two staggered rows
      spitters[4]!.x = 270;
      spitters[4]!.y = 370;
      spitters[4]!.vy = 0;
      spitters[4]!.rangedCooldownTicks = 9999;

      const rightXs = [280, 340, 400, 460];
      for (let i = 0; i < 4; i += 1) {
        hexersB[i]!.x = rightXs[i]!;
        hexersB[i]!.y = 415;
        hexersB[i]!.vy = 0;
        hexersB[i]!.rangedCooldownTicks = 9999;
      }

      runner.x = 270;
      runner.y = 260;
      runner.vy = runner.speed;
      for (let t = 0; t < 480; t += 1) {
        stepSim(stateB, { aimX: TURRET_X, aimY: 300, holdFire: false });
        if (!stateB.ashers.includes(runner) || runner.y >= 470) {
          break;
        }
      }
      const passedBothRows = !stateB.ashers.includes(runner) || runner.y >= 470;
      expect(passedBothRows).toBe(true);
    });

    it('14.8 [P2 Cat 5 + 10eb863 Parity] Boss escort_bulwark aura clips inside [50, 490] x [74, 820] and T6/T7 spawn timing locks exact parity', () => {
      // A. Boss escort_bulwark ground aura highway clip
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };

      const bossAura: Asher = {
        id: 9708,
        kind: 'tidebringer-ironspine',
        name: '执潮者·铁脊',
        archetype: 'warden',
        tidebringerId: 'tidebringer-ironspine',
        formIndex: 1,
        hitFlashMs: 0,
        entranceComplete: true,
        escortAuraRadius: 105,
        x: 80,
        y: 260,
        vx: 0,
        vy: 14,
        speed: 14,
        radius: 44,
        hp: 560,
        maxHp: 560,
        armor: 0,
        shield: 240,
        maxShield: 240,
        shieldDamageReduction: 0.55,
        hardness: 0.88,
        baseHardness: 0.88,
        kbResist: 0.9,
        contactDamage: 24,
        reward: 180,
        isBoss: true,
      };

      for (const [bx, by] of [
        [80, 260],
        [460, 260],
        [270, 110],
      ] as const) {
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, { ...bossAura, x: bx, y: by }, bx, by, true);
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.triangles.length).toBeGreaterThan(0);
        for (const tri of s.worldGfx.triangles) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
        for (const rc of s.worldGfx.rects) {
          expect(rc.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
      s.events.emit('shutdown');

      // B. T6 vanguard timing (0.4s / 4.5s) & T7 10eb863 ranged/total parity (reduceCounts: { 'ember-spitter': 3 }, 9 ranged, 91 total, startDelaySec: 1.0)
      const t6Rule = EXPANSION_TIDE_REPLACEMENTS[6]!;
      expect(t6Rule.addGroups[0]).toEqual({
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.4,
        intervalSec: 4.5,
      });

      const t7Rule = EXPANSION_TIDE_REPLACEMENTS[7]!;
      expect(t7Rule.reduceCounts).toEqual({ 'ember-spitter': 3 });
      expect(t7Rule.addGroups[0]).toEqual({
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.0,
        intervalSec: 1.15,
      });

      const t7Base = TIDES.find((entry) => entry.tideNumber === 7)!;
      const t7Resolved = resolveExpansionTideSpawnGroups(7, t7Base.groups);
      const countById = (groups: typeof t7Base.groups, id: string) =>
        groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
      expect(countById(t7Resolved, 'ember-spitter')).toBe(6);
      expect(countById(t7Resolved, 'scorch-hexer')).toBe(3);
      expect(countById(t7Resolved, 'ember-spitter') + countById(t7Resolved, 'scorch-hexer')).toBe(
        countById(t7Base.groups, 'ember-spitter'),
      );
      expect(t7Resolved.reduce((acc, g) => acc + g.count, 0)).toBe(91);
      expect(t7Base.groups.reduce((acc, g) => acc + g.count, 0)).toBe(91);
    });
  });

  // =========================================================================
  // 15. Commit 8 Post-Commit7 5-Class Audit Closure (6 verified P1/P2 defects)
  // =========================================================================
  describe('15. Commit 8 Post-Commit7 5-Class Audit Closure (6 verified P1/P2 defects)', () => {
    it('15.1 [P1 Cat 1] tidereel hover visits front-most slag-aegis (larger y) BEFORE earlier-spawned rear dragger (smaller id) and blocks pierce', () => {
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const state = createSimState(8001, {
        ...reelOpts,
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: {
          ...reelOpts.turretSpec,
          spreadRad: 0,
          critChance: 0,
          knockback: 0,
          heatPerShot: 0,
        },
        tideProvider: makeSoloTide([
          {
            spec: draggerSpec,
            count: 2,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X, TURRET_X - 10],
          },
          {
            spec: aegisSpec,
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 2,
            laneX: [TURRET_X],
          },
        ]),
      });

      // Step 3 ticks so both draggers spawn BEFORE slag-aegis (live Tide 6+ spawn order: dragger.id < aegis.id)
      for (let t = 0; t < 3; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 415, holdFire: false });
      }
      const draggers = state.ashers.filter((a) => a.kind === 'ash-dragger');
      const aegis = state.ashers.find((a) => a.kind === 'slag-aegis')!;
      expect(draggers).toHaveLength(2);
      expect(aegis).toBeDefined();
      const rearDragger = draggers[0]!;
      const tieDragger = draggers[1]!;
      expect(rearDragger.id).toBeLessThan(aegis.id);

      // Position slag-aegis IN FRONT (y=430, closer to turret) and rearDragger BEHIND (y=400), both inside hover reach!
      aegis.x = TURRET_X;
      aegis.y = 430;
      aegis.vy = 0;
      aegis.speed = 0;
      aegis.shield = 155;
      aegis.maxShield = 155;

      rearDragger.x = TURRET_X;
      rearDragger.y = 400;
      rearDragger.vy = 0;
      rearDragger.speed = 0;
      const rearInitialHp = rearDragger.hp;

      // Keep 2nd dragger out of range for Part A
      tieDragger.x = ROAD_LEFT + 20;
      tieDragger.y = 200;
      tieDragger.vy = 0;
      tieDragger.speed = 0;

      // Inject tidereel hovering at (TURRET_X, 415) with pierceLeft = 4
      state.projectiles.push({
        id: state.nextEntityId++,
        weaponId: 'tidereel',
        x: TURRET_X,
        y: 415,
        prevX: TURRET_X,
        prevY: 425,
        vx: 0,
        vy: 0,
        damage: 38.6,
        baseDamage: 38.6,
        radius: 26,
        pierceLeft: 4,
        piercedCount: 0,
        isCrit: false,
        hitIds: [],
        lifeTicks: 10,
        bouncesLeft: 0,
        bouncedCount: 0,
        delivery: 'returning_blade',
        bladePhase: 'hover',
        hoverTicksLeft: 4,
        bladeMaxPierce: 4,
        returnDamageMult: 1.4,
        knockback: 0,
      });

      const hoverEvents = stepSim(state, { aimX: TURRET_X, aimY: 415, holdFire: false });
      const aegisHit = hoverEvents.find((e) => e.type === 'hit' && e.targetId === aegis.id);
      const rearHit = hoverEvents.find((e) => e.type === 'hit' && e.targetId === rearDragger.id);

      expect(aegisHit).toBeDefined();
      expect(aegis.shield).toBeLessThan(155);
      // Front-most slag-aegis MUST be visited BEFORE earlier-spawned rearDragger and block pierce!
      expect(rearHit).toBeUndefined();
      expect(rearDragger.hp).toBe(rearInitialHp);
      expect(state.projectiles[0]!.pierceLeft).toBe(-1);

      // Part B: equal-y tie-break inside compareHoverTargetsFrontToBack (shielded slag-aegis behind at y=400,
      // two draggers tied in front at y=430, pierceLeft=0 -> smaller id visited first deterministically!)
      state.projectiles.length = 0;
      aegis.x = TURRET_X;
      aegis.y = 400;
      aegis.shield = 155;
      rearDragger.x = TURRET_X - 8;
      rearDragger.y = 430;
      tieDragger.x = TURRET_X + 8;
      tieDragger.y = 430;
      const tieInitialHp = tieDragger.hp;
      expect(rearDragger.id).toBeLessThan(tieDragger.id);
      state.projectiles.push({
        id: state.nextEntityId++,
        weaponId: 'tidereel',
        x: TURRET_X,
        y: 415,
        prevX: TURRET_X,
        prevY: 425,
        vx: 0,
        vy: 0,
        damage: 10,
        baseDamage: 10,
        radius: 26,
        pierceLeft: 0,
        piercedCount: 0,
        isCrit: false,
        hitIds: [],
        lifeTicks: 10,
        bouncesLeft: 0,
        bouncedCount: 0,
        delivery: 'returning_blade',
        bladePhase: 'hover',
        hoverTicksLeft: 2,
        bladeMaxPierce: 0,
        returnDamageMult: 1.4,
        knockback: 0,
      });
      const tieEvents = stepSim(state, { aimX: TURRET_X, aimY: 415, holdFire: false });
      expect(tieEvents.some((e) => e.type === 'hit' && e.targetId === rearDragger.id)).toBe(true);
      expect(tieEvents.some((e) => e.type === 'hit' && e.targetId === tieDragger.id)).toBe(false);
      expect(tieDragger.hp).toBe(tieInitialHp);
    });

    it('15.2 [P2 Cat 1 + P1 Cat 3] collectReservedPierceIds truncates after shielded slag-aegis so ricochet hits scorch-hexer behind tower shield', () => {
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);

      const runPierceRicochetLine = (aegisShield: number) => {
        const state = createSimState(8002, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({
            damage: 25,
            pierce: 4,
            projectileSpeed: 900,
            knockback: 0,
            range: 980,
          }),
          tideProvider: makeSoloTide([
            { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X, TURRET_X + 160] },
            { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
          ]),
        });
        state.cardMods.ricochetBounces = 1;
        state.cardMods.ricochetSearchRadius = 260; // 195px world radius (front->hexer=120px < front->flank=160px <= 195px)
        state.cardMods.ricochetBouncedDamageMult = 1;

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const draggers = state.ashers.filter((a) => a.kind === 'ash-dragger');
        const aegis = state.ashers.find((a) => a.kind === 'slag-aegis')!;
        const hexer = state.ashers.find((a) => a.kind === 'scorch-hexer')!;
        expect(draggers).toHaveLength(2);
        expect(aegis).toBeDefined();
        expect(hexer).toBeDefined();
        const front = draggers[0]!;
        const farFlank = draggers[1]!;

        for (const unit of [front, farFlank, aegis, hexer]) {
          unit.x = TURRET_X;
          unit.vx = 0;
          unit.vy = 0;
          unit.speed = 0;
        }
        front.y = 540;
        front.hp = 200;
        front.maxHp = 200;
        farFlank.x = TURRET_X + 160;
        farFlank.y = 540;
        farFlank.hp = 200;
        farFlank.maxHp = 200;
        aegis.y = 480;
        aegis.shield = aegisShield;
        hexer.y = 420;
        hexer.hp = 200;
        hexer.maxHp = 200;
        hexer.rangedCooldownTicks = 9999;

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
        let spawnedRicChild = false;
        let ricChildTargetedHexer = false;
        let ricChildTargetedFlank = false;
        let ricChildExcludedAegis = false;
        let ricChildExcludedHexer = false;

        for (let t = 0; t < 45 && state.projectiles.length > 0; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          const ricChild = state.projectiles.find((p) => p.bouncedCount > 0);
          if (ricChild !== undefined) {
            spawnedRicChild = true;
            if (ricChild.ricochetTargetId === hexer.id) {
              ricChildTargetedHexer = true;
            }
            if (ricChild.ricochetTargetId === farFlank.id) {
              ricChildTargetedFlank = true;
            }
            if (ricChild.hitIds.includes(aegis.id)) {
              ricChildExcludedAegis = true;
            }
            if (ricChild.hitIds.includes(hexer.id)) {
              ricChildExcludedHexer = true;
            }
          }
        }
        return {
          front,
          farFlank,
          aegis,
          hexer,
          spawnedRicChild,
          ricChildTargetedHexer,
          ricChildTargetedFlank,
          ricChildExcludedAegis,
          ricChildExcludedHexer,
        };
      };

      // A. Shielded slag-aegis (shield=155): aegis stays reserved, scorch-hexer behind tower shield is NOT reserved -> ricochet targets closer scorch-hexer (120px) instead of wasting bounce on farFlank (160px)!
      const shielded = runPierceRicochetLine(155);
      expect(shielded.front.hp).toBeLessThan(shielded.front.maxHp);
      expect(shielded.aegis.shield).toBeLessThan(155);
      expect(shielded.spawnedRicChild).toBe(true);
      expect(shielded.ricChildExcludedAegis).toBe(true);
      expect(shielded.ricChildExcludedHexer).toBe(false);
      expect(shielded.ricChildTargetedHexer).toBe(true);
      expect(shielded.ricChildTargetedFlank).toBe(false);
      expect(shielded.hexer.hp).toBeLessThan(shielded.hexer.maxHp);
      expect(shielded.farFlank.hp).toBe(shielded.farFlank.maxHp);

      // B. Unshielded slag-aegis (shield=0): parent pierces straight through to scorch-hexer, so scorch-hexer STAYS reserved and ricochet deflects to farFlank!
      const unshielded = runPierceRicochetLine(0);
      expect(unshielded.spawnedRicChild).toBe(true);
      expect(unshielded.ricChildExcludedHexer).toBe(true);
      expect(unshielded.ricChildTargetedFlank).toBe(true);

      // C. Returning blade (bladePhase === 'return'): curved back-slice intentionally bypasses tower shield,
      //    so collectReservedPierceIds MUST NOT truncate targets beyond shielded slag-aegis (ricochet deflects to flank!)
      const reelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const retState = createSimState(80021, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        baseArmorShred: reelOpts.baseArmorShred,
        turretSpec: {
          ...reelOpts.turretSpec,
          critChance: 0,
          spreadRad: 0,
          heatSpreadRad: 0,
        },
        tideProvider: makeSoloTide([
          { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X, TURRET_X] },
          { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
          { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ]),
      });
      retState.cardMods.ricochetBounces = 1;
      retState.cardMods.ricochetSearchRadius = 240;
      for (let t = 0; t < 6; t += 1) {
        stepSim(retState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const [retRear, retFlank] = retState.ashers.filter((a) => a.kind === 'ash-dragger');
      const retAegis = retState.ashers.find((a) => a.kind === 'slag-aegis')!;
      const retFront = retState.ashers.find((a) => a.kind === 'scorch-hexer')!;
      // Return blade travels DOWNWARD (+y) toward turret (270, 860): retRear(320) -> retAegis(380, shield=155) -> retFront(440)
      retRear!.x = TURRET_X;
      retRear!.y = 320;
      retRear!.hp = 200;
      retRear!.maxHp = 200;
      retAegis.x = TURRET_X;
      retAegis.y = 380;
      retAegis.shield = 155;
      retAegis.maxShield = 155;
      retFront.x = TURRET_X;
      retFront.y = 440;
      retFront.hp = 200;
      retFront.maxHp = 200;
      // Flank decoy slightly farther (160px) than retFront (120px) from retRear
      retFlank!.x = TURRET_X + 160;
      retFlank!.y = 320;
      retFlank!.hp = 200;
      retFlank!.maxHp = 200;
      for (const a of retState.ashers) {
        a.vx = 0;
        a.vy = 0;
        a.speed = 0;
      }
      retState.projectiles.push({
        id: retState.nextEntityId++,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        bladePhase: 'return',
        bladeMaxPierce: 4,
        x: TURRET_X,
        y: 300,
        prevX: TURRET_X,
        prevY: 300,
        vx: 0,
        vy: 720,
        radius: 14,
        damage: 40,
        baseDamage: 40,
        isCrit: false,
        pierceLeft: 4,
        piercedCount: 0,
        bouncesLeft: 1,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 120,
        knockback: 0,
      });
      let retRicChildExcludedFront = false;
      let retRicChildTargetedFlank = false;
      for (let t = 0; t < 35 && retState.projectiles.length > 0; t += 1) {
        stepSim(retState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const ric = retState.projectiles.find((p) => p.bouncedCount > 0);
        if (ric !== undefined) {
          if (ric.hitIds.includes(retFront.id)) {
            retRicChildExcludedFront = true;
          }
          if (ric.ricochetTargetId === retFlank!.id) {
            retRicChildTargetedFlank = true;
          }
        }
      }
      expect(retRicChildExcludedFront).toBe(true);
      expect(retRicChildTargetedFlank).toBe(true);
      expect(retAegis.shield).toBeLessThan(155);
      expect(retFront.hp).toBeLessThan(retFront.maxHp);
      expect(retFlank!.hp).toBeLessThan(retFlank!.maxHp);
      expect(unshielded.hexer.hp).toBeLessThan(unshielded.hexer.maxHp);
      expect(unshielded.farFlank.hp).toBeLessThan(unshielded.farFlank.maxHp);
    });

    it('15.3 [P1 Cat 2] AshlingDebutBanner vs showBanner: tide_clear/tide_start dismisses debut, suppressed bannerLabel restores cleanly, and run_end clears pendingDebutFallbackKind', () => {
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?tide=6&seed=20261201' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();
      s.sim.phase = 'combat';

      // (a1) tide_clear dismisses active Debut Banner so tide-clear toast is NEVER swallowed
      expect(s.ashlingDebutBanner.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(true);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.ashlingDebutTitleLabel.visible).toBe(true);

      s.sim.tideState.pendingUpgradeAfterClear = false;
      s.consumeSimEvents([{ type: 'tide_clear', tick: 120, tide: 6 }]);
      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(s.ashlingDebutTitleLabel.visible).toBe(false);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.bannerLabel.visible).toBe(true);
      expect(s.bannerLabel.text).toContain('第 6 潮 肃清');
      expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0e13)).toBe(true);
      expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0f15)).toBe(false);

      // (a2) tide_start dismisses a late T6 Debut Banner so it NEVER leaks into T7 or swallows "第 7 潮 来袭"
      s.ashlingDebutBanner.reset();
      expect(s.ashlingDebutBanner.onSpeciesEngaged(6, 'slag-aegis', false)).toBe(true);
      s.pendingDebutFallbackKind = 'slag-aegis';
      s.hudGfx.clear();
      s.renderHud();
      expect(s.ashlingDebutTitleLabel.visible).toBe(true);

      s.sim.tick = 240;
      s.sim.tide = 7;
      s.consumeSimEvents([{ type: 'tide_start', tick: 240, tide: 7 }]);
      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(s.ashlingDebutTitleLabel.visible).toBe(false);
      expect(s.pendingDebutFallbackKind).toBe('');
      s.hudGfx.clear();
      s.renderHud();
      expect(s.bannerLabel.visible).toBe(true);
      expect(s.bannerLabel.text).toBe('第 7 潮 来袭');
      expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0e13)).toBe(true);
      expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0f15)).toBe(false);

      // (b) When showBanner is suppressed by an active Debut Banner and Debut expires while bannerTimerMs > 0,
      //     bannerLabel visibility MUST be restored cleanly (zero ghost bannerTimerMs > 0 with visible === false)
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);
      expect(s.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
      s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS - 100);
      expect(s.ashlingDebutBanner.getViewState().active).toBe(true);

      s.showBanner('测试横幅恢复', 1400);
      expect(s.bannerTimerMs).toBe(1400);
      s.hudGfx.clear();
      s.renderHud();
      // While Debut is active, routine bannerLabel is suppressed to avoid overlapping plates
      expect(s.bannerLabel.visible).toBe(false);
      expect(s.ashlingDebutTitleLabel.visible).toBe(true);

      // Advance 200ms: Debut completes, bannerTimerMs is still 1200ms > 0 -> bannerLabel MUST restore to visible!
      s.updateVisualEffects(200, 200, 0);
      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(s.bannerTimerMs).toBeCloseTo(1200, 1);
      expect(s.bannerLabel.visible).toBe(true);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0e13)).toBe(true);
      expect(s.hudGfx.rects.some((rc) => rc.color === 0x0c0f15)).toBe(false);

      // (c) Armory open/close during Debut suppression (normal non-dev-jump run) preserves bannerSuppressedByDebut
      //     and restores bannerLabel on Debut expiry
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?seed=20261201' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const armoryScene = new AshtideScene();
      armoryScene.create();
      const sa = armoryScene as unknown as SceneProbe;
      sa.worldGfx = new RecordingWebGLGraphics();
      sa.fxGfx = new RecordingWebGLGraphics();
      sa.hudGfx = new RecordingWebGLGraphics();
      sa.sim.phase = 'combat';
      sa.sim.tide = 7;
      sa.ashlingDebutBanner.reset();
      sa.bannerTimerMs = 0;
      sa.bannerLabel.setVisible(false);
      expect(sa.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
      sa.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS - 100);
      sa.showBanner('军械库暂停测试横幅', 1600);
      sa.hudGfx.clear();
      sa.renderHud();
      expect(sa.bannerLabel.visible).toBe(false);
      expect(sa.bannerSuppressedByDebut).toBe(true);
      // Opening armory renders paused HUD with armoryOpen=true: MUST NOT flash bannerLabel OR clear bannerSuppressedByDebut!
      sa.openArmory();
      expect(sa.armoryOpen).toBe(true);
      sa.hudGfx.clear();
      sa.renderHud();
      expect(sa.bannerLabel.visible).toBe(false);
      expect(sa.bannerSuppressedByDebut).toBe(true);
      // Closing armory returns to combat; Debut expiration restores routine bannerLabel cleanly!
      sa.closeArmoryResumeRun();
      expect(sa.armoryOpen).toBe(false);
      sa.updateVisualEffects(200, 200, 0);
      expect(sa.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(sa.bannerLabel.visible).toBe(true);
      expect(sa.bannerSuppressedByDebut).toBe(false);
      sa.events.emit('shutdown');

      // (d) Boss warning banner active while bannerSuppressedByDebut=true MUST NOT restore routine bannerLabel over Boss warning!
      s.ashlingDebutBanner.reset();
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);
      expect(s.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
      s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS - 100);
      s.showBanner('防穿透首领预警测试', 1600);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.bannerLabel.visible).toBe(false);
      expect(s.bannerSuppressedByDebut).toBe(true);
      // Activate genuine Boss warning via pending Boss spawn within warning lead window
      s.sim.tide = 10;
      s.sim.tideState.pendingSpawns = [
        { spec: makeWardenSpec(10), spawnAtTick: s.sim.tideState.tideTick + 60, laneX: TURRET_X },
      ];
      s.updateVisualEffects(16, 16, 0);
      const warnState = s.bossPresentation.getState().warning;
      expect(warnState.warningActive).toBe(true);
      expect(warnState.bannerAlpha).toBeGreaterThan(0.02);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.bannerLabel.visible).toBe(false);
      expect(s.bannerSuppressedByDebut).toBe(false);
      // Even when Debut expires while Boss warning is still active, updateVisualEffects MUST NOT flash bannerLabel!
      s.bannerSuppressedByDebut = true;
      s.updateVisualEffects(200, 200, 0);
      expect(s.bannerLabel.visible).toBe(false);
      s.sim.tideState.pendingSpawns = [];
      s.bossPresentation.reset();

      // (e) run_end clears pendingDebutFallbackKind
      s.pendingDebutFallbackKind = 'scorch-hexer';
      s.consumeSimEvents([
        { type: 'run_end', tick: 360, outcome: 'defeat', finalTide: 7, kills: 55 },
      ]);
      expect(s.pendingDebutFallbackKind).toBe('');
      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(s.bannerTimerMs).toBe(0);

      s.events.emit('shutdown');
    });

    it('15.4 [P1 Cat 2] edge HP & shield bars clamp inside [50, 490] for scorch-hexer, slag-carapace (hpX===shX zero shear), and swarm_lod ash-dragger', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();

      // A. Edge #8 scorch-hexer at x=64 & x=476 (damaged so HP bar draws)
      const edgeHexer: Asher = {
        id: 9801,
        kind: 'scorch-hexer',
        name: '炙喉热蚀',
        archetype: 'spitter',
        x: 64,
        y: 380,
        vx: 0,
        vy: 0,
        speed: 86.25,
        radius: 14,
        hp: 20,
        maxHp: 42,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.18,
        contactDamage: 3,
        reward: 21,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        turretHeatOnHit: 9,
        stopRange: 405,
      };
      for (const edgeX of [64, 476]) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...edgeHexer, x: edgeX }, edgeX, 380, 1, 'elite');
        const hpBarRects = s.worldGfx.rects.filter(
          (rc) =>
            (rc.color === 0x94a3b8 ||
              rc.color === 0xcbd5e1 ||
              rc.color === 0x0c0e13 ||
              rc.color === 0xf97316 ||
              rc.color === 0xf43f5e) &&
            rc.y < 380 - 14 &&
            rc.w >= 14,
        );
        expect(hpBarRects.length).toBeGreaterThanOrEqual(3);
        for (const rc of hpBarRects) {
          expect(rc.x, `scorch-hexer x=${edgeX} rect left=${rc.x}`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(rc.x + rc.w, `scorch-hexer x=${edgeX} rect right=${rc.x + rc.w}`).toBeLessThanOrEqual(
            ROAD_RIGHT + 1e-6,
          );
        }
      }

      // B. Edge slag-carapace at x=70 & x=470: ALL HP + shield bar rims strictly inside [50, 490] AND hpX === shX (zero 4.5px shear!)
      const edgeCarapace: Asher = {
        id: 9802,
        kind: 'slag-carapace',
        name: '熔甲重灰',
        archetype: 'armored',
        x: 70,
        y: 380,
        vx: 0,
        vy: 24,
        speed: 24,
        radius: 20,
        hp: 100,
        maxHp: 165,
        armor: 0,
        shield: 120,
        maxShield: 155,
        shieldDamageReduction: 0.62,
        hardness: 0.9,
        contactDamage: 18,
        reward: 36,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
      for (const edgeX of [70, 470]) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...edgeCarapace, x: edgeX }, edgeX, 380, 1, 'elite');
        const hpRim = s.worldGfx.rects.find(
          (rc) => (rc.color === 0x94a3b8 || rc.color === 0xcbd5e1) && rc.y < 380 - 20 && rc.w >= 40,
        );
        const hpTrough = s.worldGfx.rects.find((rc) => rc.color === 0x0c0e13 && rc.y < 380 - 20 && rc.w >= 40);
        const shRim = s.worldGfx.rects.find(
          (rc) => (rc.color === 0x5ea3cc || rc.color === 0x7dd3fc) && rc.y < 380 - 20 && rc.w >= 40,
        );
        const shTrough = s.worldGfx.rects.find((rc) => rc.color === 0x0c1f2e && rc.y < 380 - 20 && rc.w >= 40);
        expect(hpRim).toBeDefined();
        expect(hpTrough).toBeDefined();
        expect(shRim).toBeDefined();
        expect(shTrough).toBeDefined();
        for (const rc of [hpRim!, hpTrough!, shRim!, shTrough!]) {
          expect(rc.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        expect(hpTrough!.x).toBeCloseTo(shTrough!.x, 6);
        expect(hpRim!.x).toBeCloseTo(shRim!.x, 6);
      }

      // C. Edge swarm_lod ash-dragger at x=62 & x=478 (damaged so HP bar draws)
      const edgeSwarmDragger: Asher = {
        id: 9803,
        kind: 'ash-dragger',
        name: '痂灰蠕者',
        archetype: 'crawler',
        x: 62,
        y: 380,
        vx: 0,
        vy: 30,
        speed: 30,
        radius: 12,
        hp: 15,
        maxHp: 30,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.25,
        contactDamage: 5,
        reward: 7,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
      for (const edgeX of [62, 478]) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...edgeSwarmDragger, x: edgeX }, edgeX, 380, 80, 'swarm_lod');
        const swarmBarRects = s.worldGfx.rects.filter(
          (rc) =>
            (rc.color === 0x94a3b8 ||
              rc.color === 0xcbd5e1 ||
              rc.color === 0x06080c ||
              rc.color === 0xf97316 ||
              rc.color === 0xf43f5e) &&
            rc.y < 380 - 12 &&
            rc.w >= 12,
        );
        expect(swarmBarRects.length).toBeGreaterThanOrEqual(3);
        for (const rc of swarmBarRects) {
          expect(rc.x, `swarm_lod x=${edgeX} rect left=${rc.x}`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(rc.x + rc.w, `swarm_lod x=${edgeX} rect right=${rc.x + rc.w}`).toBeLessThanOrEqual(
            ROAD_RIGHT + 1e-6,
          );
        }
      }

      s.events.emit('shutdown');
    });

    it('15.5 [P2 Cat 2] slag-aegis Flash-OFF tower-shield contour & scorch-hexer heat impact inner thermal diamond (0 strokePath, clipped, WCAG >= 3.0:1, monotonic)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();

      // Direct unit coverage of drawSlagAegisShieldNonFlashCue (zero-GC, guards, clipped 12 backing + 12 amber-ivory tris)
      expect(SLAG_AEGIS_NON_FLASH_CUE_HEX).toBe(0xd9b36c);
      const directCueGfx = new RecordingWebGLGraphics();
      const hwClip = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
      drawSlagAegisShieldNonFlashCue(directCueGfx, Number.NaN, 400, 20, 0.85, hwClip);
      drawSlagAegisShieldNonFlashCue(directCueGfx, 270, 400, 0, 0.85, hwClip);
      drawSlagAegisShieldNonFlashCue(directCueGfx, 270, 400, 20, 0.01, hwClip);
      drawSlagAegisShieldNonFlashCue(directCueGfx, 270, 400, 20, 0.85, {
        minX: 100,
        maxX: 50,
        minY: 74,
        maxY: 820,
      });
      expect(directCueGfx.triangles.length).toBe(0);
      drawSlagAegisShieldNonFlashCue(directCueGfx, 270, 400, 20, 0.85, hwClip);
      expect(directCueGfx.strokePathCount).toBe(0);
      expect(directCueGfx.triangles.length).toBe(24);
      expect(directCueGfx.triangles.filter((t) => t.color === 0x0d1015).length).toBe(12);
      expect(directCueGfx.triangles.filter((t) => t.color === SLAG_AEGIS_NON_FLASH_CUE_HEX).length).toBe(12);

      // Part A: slag-aegis Flash-OFF non-flashing tower-shield contour (0x0d1015 backing + 0xd9b36c amber-ivory)
      const shieldedAegis: Asher = {
        id: 9804,
        kind: 'slag-aegis',
        name: '炉盾前卫',
        archetype: 'armored',
        x: 270,
        y: 400,
        vx: 0,
        vy: 37.5,
        speed: 37.5,
        radius: 20,
        hp: 42,
        maxHp: 42,
        armor: 0,
        shield: 155,
        maxShield: 155,
        shieldDamageReduction: 0.78,
        hardness: 0.95,
        baseHardness: 0.95,
        unshieldedHardness: 0.15,
        shieldBlocksPierce: true,
        kbResist: 0.45,
        contactDamage: 11,
        reward: 28,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
      s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
      const key = s.getEntityIdKey(shieldedAegis.id);
      s.hitFlashController.trigger(key, 0.95, true);

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, shieldedAegis, 270, 400, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const shieldCueTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0xd9b36c && Math.max(t.y0, t.y1, t.y2) > 400 + 20 * 0.82,
      );
      const shieldBackingTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0x0d1015 && Math.max(t.y0, t.y1, t.y2) > 400 + 20 * 0.82,
      );
      expect(shieldCueTris.length).toBeGreaterThanOrEqual(10);
      expect(shieldBackingTris.length).toBeGreaterThanOrEqual(10);
      for (const tri of shieldCueTris) {
        expect(contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }

      // Edge-clipped Flash-OFF tower-shield cue strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]
      for (const edgeX of [ROAD_LEFT + 20, ROAD_RIGHT - 20]) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...shieldedAegis, x: edgeX }, edgeX, 400, 1, 'elite');
        const edgeCueTris = s.worldGfx.triangles.filter((t) => t.color === 0xd9b36c);
        expect(edgeCueTris.length).toBeGreaterThan(0);
        for (const tri of edgeCueTris) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
      }

      // Unshielded slag-aegis (shield=0) must NOT draw tower-shield Flash-OFF contour
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, { ...shieldedAegis, shield: 0 }, 270, 400, 1, 'elite');
      expect(s.worldGfx.triangles.filter((t) => t.color === 0xd9b36c).length).toBe(0);
      s.hitFlashController.clearTarget(key);

      // Part B: scorch-hexer 'heat' bolt impact draws extra clipped inner 4-point thermal diamond vs 'acid' impact
      const impactLums: number[] = [];
      for (const [fOn, fInt] of [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const a11y: AccessibilitySettings = {
          ...s.accessibility,
          flashEnabled: fOn,
          flashIntensity: fInt,
        };
        s.accessibility = a11y;
        const flashVisible = fOn && fInt > 0;

        // Acid impact baseline at onset peak (175ms > 171ms ACID_SPIT_IMPACT_START_MS)
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'acid');
        s.hordeSpecialFx.update(175, a11y);
        expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.impactAlpha).toBeGreaterThan(0.01);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, flashVisible);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const acidImpactTris = s.fxGfx.triangles.length;

        // Heat impact at identical position & timestamp -> must add clipped 4-point inner thermal diamond
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
        s.hordeSpecialFx.update(175, a11y);
        expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.impactAlpha).toBeGreaterThan(0.01);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, flashVisible);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const heatImpactTris = s.fxGfx.triangles.length;
        expect(heatImpactTris).toBeGreaterThanOrEqual(acidImpactTris + 8);

        // Verify all rendered heat impact tris stay strictly clipped inside highway & inner thermal diamond clears WCAG >= 3.0:1
        for (const tri of s.fxGfx.triangles) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
        const effFlash = flashVisible ? Math.max(0, Math.min(1, fInt)) : 0;
        const diamondColorExpected =
          effFlash > 0
            ? (Math.round(0xea + (0xfe - 0xea) * effFlash) << 16) |
              (Math.round(0xb3 + (0xf0 - 0xb3) * effFlash) << 8) |
              Math.round(0x4c + (0x8a - 0x4c) * effFlash)
            : 0xeab34c;
        const diamondTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return (
            t.color === diamondColorExpected &&
            t.alpha >= 0.5 &&
            Math.hypot(cx - 270, cy - 760) < 30
          );
        });
        expect(diamondTris.length).toBeGreaterThanOrEqual(8);
        for (const tri of diamondTris) {
          expect(contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        }
        impactLums.push(
          Math.max(...diamondTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
        );
      }
      for (let i = 1; i < impactLums.length; i += 1) {
        expect(impactLums[i]!).toBeGreaterThanOrEqual(impactLums[i - 1]! - 1e-6);
      }

      // Defense-line (y=820) & left-edge (x=54) heat impact clipping guard (un-sheared at y=820, strictly <= BOTTOM_BAR_TOP_Y=906)
      const edgeA11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(64, 415, 54, DEFENSE_LINE_Y, edgeA11y, 'heat');
      s.hordeSpecialFx.update(210, edgeA11y);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(0);
      for (const tri of s.fxGfx.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(906 + 1e-6);
        }
      }

      s.events.emit('shutdown');
    });

    it('15.6 [P1 Cat 3] Zero-GC flat dense scratch tables eliminate 60Hz Map/Set.clear() churn in AshtideScene and spatial-grid collectReservedPierceIds matches 150-entity determinism', () => {
      // A. Static zero-GC verification on AshtideScene.ts & src/sim/engine.ts
      const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
      expect(
        /private\s+readonly\s+preStepAsherById\s*=\s*new\s+Map</.test(sceneSrc),
        'preStepAsherById must not be a 60Hz V8 Map',
      ).toBe(false);
      expect(
        /private\s+readonly\s+freshHpTrailIdsScratch\s*=\s*new\s+Set</.test(sceneSrc),
        'freshHpTrailIdsScratch must not be a 60Hz V8 Set',
      ).toBe(false);
      expect(
        /private\s+readonly\s+killedEntitiesScratch\s*=\s*new\s+Map</.test(sceneSrc),
        'killedEntitiesScratch must not be a 60Hz V8 Map',
      ).toBe(false);
      expect(
        /private\s+(?:readonly\s+)?aliveIdScratch\s*=\s*new\s+Set</.test(sceneSrc),
        'aliveIdScratch must not be a 60Hz V8 Set',
      ).toBe(false);

      const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
      const rStart = engineSrc.indexOf('function collectReservedPierceIds(');
      const rEnd = engineSrc.indexOf('function buildChildExcludeIds(', rStart + 1);
      expect(rStart).toBeGreaterThan(-1);
      expect(rEnd).toBeGreaterThan(rStart);
      const reservedBody = engineSrc.slice(rStart, rEnd);
      expect(reservedBody).toContain('gridHead[');
      expect(reservedBody).toContain('gridNext[');
      expect(reservedBody).toContain('shouldShieldBlockPierce(');
      expect(reservedBody).not.toContain('for (let m = 0; m < asherLen; m += 1)');

      // B. Behavioral equivalence of dense preStepAsherById across volatile / splitter / aura / enrage events
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();
      s.sim.phase = 'combat';

      const specials: Asher[] = [
        {
          id: 7101,
          kind: 'fissure-husk',
          name: '裂腔母灰',
          archetype: 'splitter',
          x: 200,
          y: 340,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 15,
          hp: 46,
          maxHp: 46,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.28,
          contactDamage: 7,
          reward: 17,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          splitIntoId: 'ash-mite',
          splitCount: 3,
        },
        {
          id: 7102,
          kind: 'cinder-brood',
          name: '灰巢重母',
          archetype: 'splitter',
          x: 240,
          y: 340,
          vx: 0,
          vy: 27,
          speed: 27,
          radius: 16,
          hp: 76,
          maxHp: 76,
          armor: 0,
          shield: 55,
          maxShield: 55,
          hardness: 0.72,
          contactDamage: 12,
          reward: 31,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          splitIntoId: 'cinder-dart',
          splitCount: 2,
        },
        {
          id: 7103,
          kind: 'flare-skitter',
          name: '燃爆疾虫',
          archetype: 'sprinter',
          x: 270,
          y: 800,
          vx: 0,
          vy: 84,
          speed: 84,
          radius: 11,
          hp: 26,
          maxHp: 26,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.12,
          contactDamage: 14,
          reward: 19,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          selfDestructOnAttack: true,
          turretHeatOnHit: 10,
        },
        {
          id: 7104,
          kind: 'scorch-hexer',
          name: '炙喉热蚀',
          archetype: 'spitter',
          x: 310,
          y: 415,
          vx: 0,
          vy: 0,
          speed: 86.25,
          radius: 14,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.18,
          contactDamage: 3,
          reward: 21,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 9,
        },
        {
          id: 7105,
          kind: 'kiln-ram',
          name: '焦炉撞角',
          archetype: 'crawler',
          x: 350,
          y: 360,
          vx: 0,
          vy: 19.5,
          speed: 19.5,
          radius: 18,
          hp: 260,
          maxHp: 260,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.8,
          contactDamage: 24,
          reward: 37,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
          enraged: false,
        },
        {
          id: 7106,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 390,
          y: 360,
          vx: 0,
          vy: 28.5,
          speed: 28.5,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        },
      ];
      s.sim.ashers = specials;
      s.capturePreStepAsherSnapshots();
      expect(s.preStepAsherById.size).toBe(6);
      for (const sp of specials) {
        expect(s.preStepAsherById.has(sp.id)).toBe(true);
      }
      expect(s.preStepAsherById.get(7101)?.splitCount).toBe(3);
      expect(s.preStepAsherById.get(7102)?.splitCount).toBe(2);
      expect(s.preStepAsherById.get(7103)?.selfDestructOnAttack).toBe(true);
      expect(s.preStepAsherById.get(7104)?.turretHeatOnHit).toBe(9);
      expect(s.preStepAsherById.get(7105)?.enraged).toBe(false);
      expect(s.preStepAsherById.get(7106)?.kind).toBe('ash-warder');

      // Repeated 60Hz captures reuse exact pool identities without growth
      const poolLen0 = s.preStepAsherPool.length;
      const poolRef0 = s.preStepAsherPool[0];
      for (let f = 0; f < 120; f += 1) {
        s.capturePreStepAsherSnapshots();
      }
      expect(s.preStepAsherById.size).toBe(6);
      expect(s.preStepAsherPool.length).toBe(poolLen0);
      expect(s.preStepAsherPool[0]).toBe(poolRef0);

      // Verify enrage transition, splitter rupture, volatile detonation, and heat-spit routing all work with dense table
      s.hordeSpecialFx.reset();
      specials[4]!.enraged = true;
      s.detectAsherEnrageTransitions();
      expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView().length).toBe(1);

      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 50,
          targetId: 7102,
          kind: 'cinder-brood',
          x: 240,
          y: 340,
          radius: 16,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: true,
          reward: 31,
        },
        {
          type: 'turret_hit',
          tick: 50,
          targetId: 7103,
          damage: 14,
          remainingHp: 86,
          sourceX: 270,
          sourceY: 820,
          attackKind: 'breach',
        },
        {
          type: 'turret_hit',
          tick: 50,
          targetId: 7104,
          damage: 3,
          remainingHp: 83,
          sourceX: 310,
          sourceY: 415,
          attackKind: 'spit',
        },
      ]);
      expect(s.hordeSpecialFx.getActiveSplitsView().length).toBe(1);
      expect(s.hordeSpecialFx.getActiveVolatileDetonationsView().length).toBe(1);
      expect(s.hordeSpecialFx.getActiveSpitsView().length).toBe(1);
      expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.variant).toBe('heat');

      // Exercise DenseIntKeyMap.grow() power-of-2 rehash (128 -> 256) with 72 special Ashlings (> 64 load threshold),
      // then verify O(1) clear() and releaseReferences()
      const growSpecials: SimState['ashers'] = [];
      for (let i = 0; i < 72; i += 1) {
        growSpecials.push({
          ...specials[3]!,
          id: 9000 + i * 3,
          x: 80 + (i % 8) * 50,
          y: 220 + Math.floor(i / 8) * 30,
          turretHeatOnHit: 9 + (i % 5),
        });
      }
      s.sim.ashers = growSpecials;
      s.capturePreStepAsherSnapshots();
      expect(s.preStepAsherById.size).toBe(72);
      for (let i = 0; i < 72; i += 1) {
        const id = 9000 + i * 3;
        expect(s.preStepAsherById.has(id)).toBe(true);
        expect(s.preStepAsherById.get(id)?.turretHeatOnHit).toBe(9 + (i % 5));
      }
      expect(s.preStepAsherById.has(9001)).toBe(false);
      s.preStepAsherById.clear();
      expect(s.preStepAsherById.size).toBe(0);
      expect(s.preStepAsherById.has(9000)).toBe(false);
      s.capturePreStepAsherSnapshots();
      expect(s.preStepAsherById.size).toBe(72);
      s.preStepAsherById.releaseReferences();
      expect(s.preStepAsherById.size).toBe(0);
      expect(s.preStepAsherById.get(9000)).toBeUndefined();

      s.events.emit('shutdown');

      // C. 150-entity mixed horde determinism exercising spatial-grid collectReservedPierceIds + shieldBlocksPierce + ricochet
      const runMixedHorde150 = () => {
        const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
        const st = createSimState(8006, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 5000,
          baseArmorShred: lanceOpts.baseArmorShred,
          turretSpec: {
            ...lanceOpts.turretSpec,
            fireRate: 6,
            heatPerShot: 0,
            spreadRad: 0,
            critChance: 0,
          },
          tideProvider: makeSoloTide([
            { spec: makeDataAsherSpec('ash-dragger', 1), count: 80, spawnIntervalTicks: 1, startDelayTicks: 0 },
            { spec: makeDataAsherSpec('cinder-dart', 1), count: 25, spawnIntervalTicks: 1, startDelayTicks: 0 },
            { spec: makeDataAsherSpec('slag-aegis', 1), count: 15, spawnIntervalTicks: 1, startDelayTicks: 0 },
            { spec: makeDataAsherSpec('scorch-hexer', 1), count: 10, spawnIntervalTicks: 1, startDelayTicks: 0 },
            { spec: makeDataAsherSpec('fissure-husk', 1), count: 10, spawnIntervalTicks: 1, startDelayTicks: 0 },
            { spec: makeDataAsherSpec('ember-spitter', 1), count: 10, spawnIntervalTicks: 1, startDelayTicks: 0 },
          ]),
        });
        st.cardMods.ricochetBounces = 2;
        st.cardMods.ricochetSearchRadius = 220;

        // Spawn all 150 entities cleanly across highway before firing (respecting R50-D1 entry-line backpressure)
        for (let t = 0; t < 360 && st.tideState.pendingSpawns.length > 0; t += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: false });
        }
        expect(st.ashers.length).toBeGreaterThanOrEqual(140);

        const hashes: string[] = [];
        let ricochetChildrenSeen = 0;
        let hitCount = 0;
        for (let t = 0; t < 90; t += 1) {
          const aimX = ROAD_LEFT + 40 + ((t * 53) % 360);
          const evs = stepSim(st, { aimX, aimY: 260, holdFire: true });
          for (const ev of evs) {
            if (ev.type === 'hit') {
              hitCount += 1;
            }
          }
          for (const p of st.projectiles) {
            if (p.bouncedCount > 0) {
              ricochetChildrenSeen += 1;
            }
          }
          hashes.push(hashSimState(st));
        }
        return { hashes, ricochetChildrenSeen, hitCount, kills: st.kills };
      };

      const hordeA = runMixedHorde150();
      const hordeB = runMixedHorde150();
      expect(hordeA.hashes).toEqual(hordeB.hashes);
      expect(hordeA.ricochetChildrenSeen).toBeGreaterThan(0);
      expect(hordeA.hitCount).toBeGreaterThan(30);
      expect(hordeA.kills).toBe(hordeB.kills);
    });
  });

  describe('Commit 9: Quality Hardening & Pre-Slice-3 Audit Fixes (#16.1–#16.4)', () => {
    it('16.1 [P1 Cat 2] scorch-hexer heat inner thermal diamond is strictly monotonic in alpha & blended luminance across {0%, 1%, 5%, 25%, 50%, 100%} at peak and mid/late decay (+60ms, +110ms) with peak CR >= 3.0:1', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();

      const flashLevels: ReadonlyArray<readonly [boolean, number, string]> = [
        [false, 0, '0%'],
        [true, 0.01, '1%'],
        [true, 0.05, '5%'],
        [true, 0.25, '25%'],
        [true, 0.5, '50%'],
        [true, 1.0, '100%'],
      ];
      // Peak impact (175ms, right after 171ms impact onset), mid-decay (+35ms=210ms, +60ms=235ms), late-decay (+110ms=285ms)
      const sampleTimesMs = [175, 210, 235, 285] as const;

      for (const dtMs of sampleTimesMs) {
        const alphas: number[] = [];
        const lums: number[] = [];

        for (const [fOn, fInt, label] of flashLevels) {
          const a11y: AccessibilitySettings = {
            ...s.accessibility,
            flashEnabled: fOn,
            flashIntensity: fInt,
          };
          s.accessibility = a11y;
          const flashVisible = fOn && fInt > 0;

          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
          s.hordeSpecialFx.update(dtMs, a11y);
          expect(
            s.hordeSpecialFx.getActiveSpitsView()[0]!.impactAlpha,
            `heat bolt active at dt=${dtMs}ms (${label})`,
          ).toBeGreaterThan(0.01);

          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, flashVisible);
          expect(s.fxGfx.strokePathCount).toBe(0);
          // 12-seg outer impact ring (24 tris) + 4-edge inner thermal diamond (last 8 tris)
          expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(32);

          const diamondTris = s.fxGfx.triangles.slice(-8);
          const firstColor = diamondTris[0]!.color;
          const firstAlpha = diamondTris[0]!.alpha;
          expect(firstColor).not.toBe(0xfb923c);
          expect(firstColor).not.toBe(0xd99226);

          for (const tri of diamondTris) {
            expect(tri.color).toBe(firstColor);
            expect(tri.alpha).toBeCloseTo(firstAlpha, 6);
            const tcx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const tcy = (tri.y0 + tri.y1 + tri.y2) / 3;
            expect(Math.hypot(tcx - 270, tcy - 760)).toBeLessThan(32);
          }

          if (dtMs === 175) {
            const peakCr = contrastRatioHex(firstColor, firstAlpha, ASPHALT_HEX);
            expect(
              peakCr,
              `heat thermal diamond peak CR at ${label} (color=0x${firstColor.toString(16)}, alpha=${firstAlpha.toFixed(4)}) >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
          }

          alphas.push(firstAlpha);
          lums.push(hexRelLum(blendOverBg(firstColor, firstAlpha, ASPHALT_HEX)));
        }

        for (let i = 1; i < flashLevels.length; i += 1) {
          const prevLabel = flashLevels[i - 1]![2];
          const currLabel = flashLevels[i]![2];
          expect(
            alphas[i]!,
            `dt=${dtMs}ms alpha monotonic: ${prevLabel} (${alphas[i - 1]!.toFixed(5)}) <= ${currLabel} (${alphas[i]!.toFixed(5)})`,
          ).toBeGreaterThanOrEqual(alphas[i - 1]! - 1e-6);
          expect(
            lums[i]!,
            `dt=${dtMs}ms blended lum monotonic: ${prevLabel} (${lums[i - 1]!.toFixed(5)}) <= ${currLabel} (${lums[i]!.toFixed(5)})`,
          ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
        }
      }

      s.events.emit('shutdown');
    });

    it('16.2 [P1 Cat 2] Edge-positioned ash-warder, cinder-brood, Bulwark-protected ally, and enraged kiln-ram stay strictly inside [50, 490] x [74, 820] (guardrails & defense line)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();
      s.sim.phase = 'combat';
      s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

      const makeEdgeAsher = (
        id: number,
        overrides: Partial<Asher> & Pick<Asher, 'kind' | 'name' | 'archetype' | 'radius'>,
      ): Asher => ({
        id,
        x: 270,
        y: 360,
        vx: 0,
        vy: 24,
        speed: 24,
        hp: 100,
        maxHp: 100,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0.5,
        contactDamage: 10,
        reward: 20,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        ...overrides,
      });

      const assertStrictlyInsideHighway = (label: string, gfx: RecordingWebGLGraphics): void => {
        expect(gfx.strokePathCount, `${label}: zero WebGL strokePath`).toBe(0);
        expect(gfx.triangles.length, `${label}: emits visible triangles`).toBeGreaterThan(0);
        for (const tri of gfx.triangles) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x, `${label}: tri x=${x} >= ${ROAD_LEFT}`).toBeGreaterThanOrEqual(
              ROAD_LEFT - 1e-6,
            );
            expect(x, `${label}: tri x=${x} <= ${ROAD_RIGHT}`).toBeLessThanOrEqual(
              ROAD_RIGHT + 1e-6,
            );
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y, `${label}: tri y=${y} >= ${TOP_ENGAGE_Y}`).toBeGreaterThanOrEqual(
              TOP_ENGAGE_Y - 1e-6,
            );
            expect(y, `${label}: tri y=${y} <= ${DEFENSE_LINE_Y}`).toBeLessThanOrEqual(
              DEFENSE_LINE_Y + 1e-6,
            );
          }
        }
        for (const rc of gfx.rects) {
          expect(rc.x, `${label}: rect x=${rc.x} >= ${ROAD_LEFT}`).toBeGreaterThanOrEqual(
            ROAD_LEFT - 1e-6,
          );
          expect(
            rc.x + rc.w,
            `${label}: rect right=${rc.x + rc.w} <= ${ROAD_RIGHT}`,
          ).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          expect(rc.y, `${label}: rect y=${rc.y} >= ${TOP_ENGAGE_Y}`).toBeGreaterThanOrEqual(
            TOP_ENGAGE_Y - 1e-6,
          );
          expect(
            rc.y + rc.h,
            `${label}: rect bottom=${rc.y + rc.h} <= ${DEFENSE_LINE_Y}`,
          ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      };

      const templates: ReadonlyArray<{
        readonly label: string;
        readonly asher: Asher;
        readonly needsBulwarkEmitter?: boolean;
      }> = [
        {
          label: '#9 ash-warder',
          asher: makeEdgeAsher(9601, {
            kind: 'ash-warder',
            name: '灰幕护卫',
            archetype: 'armored',
            radius: 20,
            hp: 72,
            maxHp: 72,
            shield: 48,
            maxShield: 48,
            bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
          }),
        },
        {
          label: '#11 cinder-brood',
          asher: makeEdgeAsher(9602, {
            kind: 'cinder-brood',
            name: '灰巢重母',
            archetype: 'splitter',
            radius: 16,
            hp: 76,
            maxHp: 76,
            shield: 55,
            maxShield: 55,
            splitIntoId: 'cinder-dart',
            splitCount: 2,
          }),
        },
        {
          label: 'Bulwark-protected ally',
          asher: makeEdgeAsher(9603, {
            kind: 'ash-dragger',
            name: '拖行灰者',
            archetype: 'crawler',
            radius: 12,
            hp: 40,
            maxHp: 40,
          }),
          needsBulwarkEmitter: true,
        },
        {
          label: 'enraged #12 kiln-ram',
          asher: makeEdgeAsher(9604, {
            kind: 'kiln-ram',
            name: '焦炉撞角',
            archetype: 'crawler',
            radius: 18,
            hp: 100,
            maxHp: 260,
            enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
            enraged: true,
          }),
        },
      ];

      for (const tc of templates) {
        const r = tc.asher.radius;
        const positions: ReadonlyArray<readonly [string, number, number]> = [
          ['left-edge', ROAD_LEFT + r, 360],
          ['right-edge', ROAD_RIGHT - r, 360],
          ['extreme-left', ROAD_LEFT + 1, 360],
          ['extreme-right', ROAD_RIGHT - 1, 360],
          ['top-edge', 270, TOP_ENGAGE_Y + 1],
          ['top-left-corner', ROAD_LEFT + 1, TOP_ENGAGE_Y + 1],
          ['top-right-corner', ROAD_RIGHT - 1, TOP_ENGAGE_Y + 1],
          ['defense-line', 270, DEFENSE_LINE_Y - 2],
          ['bottom-left-corner', ROAD_LEFT + r, DEFENSE_LINE_Y - 2],
          ['bottom-right-corner', ROAD_RIGHT - r, DEFENSE_LINE_Y - 2],
        ];

        for (const lodTier of ['elite', 'swarm_lod'] as const) {
          for (const [posLabel, px, py] of positions) {
            const positioned: Asher = { ...tc.asher, x: px, y: py };
            if (tc.needsBulwarkEmitter) {
              const nearbyWarder = makeEdgeAsher(9699, {
                kind: 'ash-warder',
                name: '灰幕护卫',
                archetype: 'armored',
                radius: 20,
                x: Math.max(ROAD_LEFT + 20, Math.min(ROAD_RIGHT - 20, px + (px < 270 ? 28 : -28))),
                y: Math.max(TOP_ENGAGE_Y + 24, Math.min(DEFENSE_LINE_Y - 24, py - 18)),
                bulwarkAura: { radius: 120, damageReduction: 0.32 },
              });
              s.sim.ashers = [nearbyWarder, positioned];
              // Populate bulwarkEmitterPool & bulwarkToneScratch via real renderWorld pass
              s.worldGfx.clear();
              s.renderWorld(1);
            } else {
              s.sim.ashers = [positioned];
            }

            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, positioned, px, py, 1, lodTier);
            assertStrictlyInsideHighway(`${tc.label} [${lodTier}] @ ${posLabel}`, s.worldGfx);
          }
        }
      }

      // Boss (isWarden === true) parity with main Commit #26 R10-1 Boss Vertical Highway Clipping:
      // tidebringer-ironspine near defense line clips hull, elite brackets & front shield arc strictly inside y <= DEFENSE_LINE_Y (820)
      const bossY = DEFENSE_LINE_Y - 44;
      const ironspineBoss = makeEdgeAsher(9650, {
        kind: 'tidebringer-ironspine',
        name: '铁脊潮主',
        archetype: 'warden',
        radius: 44,
        x: 270,
        y: bossY,
        hp: 1600,
        maxHp: 2400,
        shield: 360,
        maxShield: 360,
        isBoss: true,
        tidebringerId: 'tidebringer-ironspine',
        formIndex: 1,
      });
      s.sim.ashers = [ironspineBoss];
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ironspineBoss, ironspineBoss.x, ironspineBoss.y, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const maxTriY = (tris: readonly RecordedTri[]): number =>
        tris.reduce((acc, t) => Math.max(acc, t.y0, t.y1, t.y2), Number.NEGATIVE_INFINITY);
      const bossHullTris = s.worldGfx.triangles.filter((t) => t.color === 0x3b4a5e);
      const bossBracketTris = s.worldGfx.triangles.filter((t) => t.color === 0xe6e8ec);
      const bossShieldGlowTris = s.worldGfx.triangles.filter((t) => t.color === 0x38bdf8);
      expect(bossHullTris.length).toBeGreaterThan(0);
      expect(bossBracketTris.length).toBeGreaterThan(0);
      expect(bossShieldGlowTris.length).toBeGreaterThan(0);
      expect(maxTriY(bossHullTris)).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
      expect(
        maxTriY(bossBracketTris),
        'Boss elite brackets stay clipped <= DEFENSE_LINE_Y (820) per R10-1',
      ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
      expect(
        maxTriY(bossShieldGlowTris),
        'Boss front shield arc stays clipped <= DEFENSE_LINE_Y (820) per R10-1',
      ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);

      // Direct geometry helper safety: fillTriangleFan & drawPrecomputedArcFast emit 0 geometry on
      // NaN coords/vertices, negative/zero width, non-finite/zero alpha, fractional count, or invalid clipBounds
      // across BOTH WebGL and Canvas2D fallback!
      type SceneGfxParam = Parameters<typeof fillTriangleFan>[0];
      const webglSpy = new RecordingWebGLGraphics();
      const canvasSpy = {
        pathCalls: 0,
        strokeCalls: 0,
        fillCalls: 0,
        lineStyle(): void {},
        fillStyle(): void {},
        beginPath(): void {
          this.pathCalls += 1;
        },
        moveTo(): void {},
        lineTo(): void {},
        closePath(): void {},
        fillPath(): void {
          this.fillCalls += 1;
        },
        strokePath(): void {
          this.strokeCalls += 1;
        },
      };
      const validVerts = new Float64Array([260, 350, 280, 350, 270, 375]);
      const nanVerts = new Float64Array([260, 350, 280, 350, Number.NaN, 375]);
      const arcTable = new Float32Array([1, 0, 0, 1, -1, 0]);
      const validBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
      const invertedBounds = { minX: ROAD_RIGHT, maxX: ROAD_LEFT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
      const nanBounds = { minX: Number.NaN, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };

      for (const spy of [webglSpy, canvasSpy] as const) {
        const gArg = spy as unknown as SceneGfxParam;
        fillTriangleFan(gArg, Number.NaN, 360, validVerts, 3, validBounds);
        fillTriangleFan(gArg, 270, Number.NaN, validVerts, 3);
        fillTriangleFan(gArg, 270, 360, nanVerts, 3, validBounds);
        fillTriangleFan(gArg, 270, 360, nanVerts, 3);
        fillTriangleFan(gArg, 270, 360, validVerts, 3.5, validBounds);
        fillTriangleFan(gArg, 270, 360, validVerts, 4, validBounds);
        fillTriangleFan(gArg, 270, 360, validVerts, 3, invertedBounds);
        fillTriangleFan(gArg, 270, 360, validVerts, 3, nanBounds);

        drawPrecomputedArcFast(gArg, Number.NaN, 360, 20, arcTable, 2.4, 0x38bdf8, 0.9, validBounds);
        drawPrecomputedArcFast(gArg, 270, Number.NaN, 20, arcTable, 2.4, 0x38bdf8, 0.9);
        drawPrecomputedArcFast(gArg, 270, 360, Number.NaN, arcTable, 2.4, 0x38bdf8, 0.9, validBounds);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, -4, 0x38bdf8, 0.9, validBounds);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, 0, 0x38bdf8, 0.9);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, Number.NaN, 0x38bdf8, 0.9);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, 2.4, 0x38bdf8, 0, validBounds);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, 2.4, 0x38bdf8, Number.NaN);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, 2.4, 0x38bdf8, 0.9, invertedBounds);
        drawPrecomputedArcFast(gArg, 270, 360, 20, arcTable, 2.4, 0x38bdf8, 0.9, nanBounds);
      }
      expect(webglSpy.triangles, 'WebGL spy must emit 0 triangles for invalid fan/arc inputs').toHaveLength(0);
      expect(webglSpy.strokePathCount).toBe(0);
      expect(canvasSpy.pathCalls, 'Canvas2D spy must emit 0 paths for invalid fan/arc inputs').toBe(0);
      expect(canvasSpy.fillCalls).toBe(0);
      expect(canvasSpy.strokeCalls).toBe(0);

      s.events.emit('shutdown');
    });

    it('16.3 [P1 Cat 2] #11 cinder-brood rupture FX & dorsal pod count stay in parity with tide-split-harvest (splitterExtraOffspring = 0 -> 2-way/2 pods, 1 -> 3-way/3 pods)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();
      s.sim.phase = 'combat';

      const brood: Asher = {
        id: 9701,
        kind: 'cinder-brood',
        name: '灰巢重母',
        archetype: 'splitter',
        x: 270,
        y: 360,
        vx: 0,
        vy: 27,
        speed: 27,
        radius: 16,
        hp: 76,
        maxHp: 76,
        armor: 0,
        shield: 55,
        maxShield: 55,
        hardness: 0.72,
        contactDamage: 12,
        reward: 31,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        splitIntoId: 'cinder-dart',
        splitCount: 2,
      };
      const killEv = {
        type: 'kill',
        tick: 42,
        targetId: brood.id,
        kind: 'cinder-brood',
        x: brood.x,
        y: brood.y,
        radius: brood.radius,
        angle: -Math.PI / 2,
        overkillDamage: 8,
        isCrit: false,
        isBoss: false,
        isSplit: true,
        reward: 31,
      };

      // Case A: default splitterExtraOffspring = 0 -> exact 2 dorsal amber-gold diamond pods (8 tris: 4 outer + 4 core) & 2-way rupture
      s.sim.cardMods.splitterExtraOffspring = 0;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, brood, brood.x, brood.y, 1, 'standard');
      const isBroodPodTri = (t: RecordedTri): boolean =>
        t.color === CINDER_BROOD_POD_SHIELDED_FLASH_HEX ||
        t.color === CINDER_BROOD_POD_CORE_FLASH_HEX;
      const podsZero = s.worldGfx.triangles.filter(isBroodPodTri);
      expect(podsZero.length).toBe(8); // 2 diamond pods x (2 outer + 2 core tris)

      s.hordeSpecialFx.reset();
      s.sim.ashers = [brood];
      s.capturePreStepAsherSnapshots();
      s.consumeSimEvents([killEv]);
      expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(1);
      expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.splitCount).toBe(2);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      expect(s.fxGfx.strokePathCount).toBe(0);
      const twoWayTriCount = s.fxGfx.triangles.length;
      expect(twoWayTriCount).toBeGreaterThan(10);

      // Case B: tide-split-harvest active (splitterExtraOffspring = 1) -> exact 3 dorsal diamond pods (12 tris) & 3-way rupture (+2 center filament tris)
      s.sim.cardMods.splitterExtraOffspring = 1;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, brood, brood.x, brood.y, 1, 'standard');
      const podsHarvest = s.worldGfx.triangles.filter(isBroodPodTri);
      expect(podsHarvest.length).toBe(12); // 3 diamond pods x (2 outer + 2 core tris)

      s.hordeSpecialFx.reset();
      s.sim.ashers = [brood];
      s.capturePreStepAsherSnapshots();
      s.consumeSimEvents([killEv]);
      expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(1);
      expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.splitCount).toBe(3);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.triangles.length).toBe(twoWayTriCount + 2);

      // Case C: fractional splitCount: 2.4 with splitterExtraOffspring = 0 -> Math.trunc parity => 2 pods & 2-way rupture
      const fractionalBrood: Asher = { ...brood, id: 9703, splitCount: 2.4 };
      const fractionalKillEv = { ...killEv, targetId: fractionalBrood.id };
      s.sim.cardMods.splitterExtraOffspring = 0;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, fractionalBrood, fractionalBrood.x, fractionalBrood.y, 1, 'standard');
      const podsFractional = s.worldGfx.triangles.filter(isBroodPodTri);
      expect(podsFractional.length).toBe(8); // 2 diamond pods matching Math.trunc(2.4) === 2
      s.hordeSpecialFx.reset();
      s.sim.ashers = [fractionalBrood];
      s.capturePreStepAsherSnapshots();
      s.consumeSimEvents([fractionalKillEv]);
      expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(1);
      expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.splitCount).toBe(2);

      // Sim parity confirmation: real stepSim killing cinder-brood with splitterExtraOffspring = 1 spawns exact 3 cinder-darts
      const simHarvest = createSimState(9702, {
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: makePrecisionTurret({ damage: 500 }),
        tideProvider: makeSoloTide([
          {
            spec: {
              ...makeDataAsherSpec('fissure-husk', 1),
              id: 'cinder-brood',
              name: '灰巢重母',
              maxHp: 76,
              maxShield: 0,
              splitIntoId: 'cinder-dart',
              splitCount: 2,
            },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [TURRET_X],
          },
        ]),
      });
      simHarvest.cardMods.splitterExtraOffspring = 1;
      stepSim(simHarvest, { aimX: TURRET_X, aimY: 320, holdFire: false });
      const liveBrood = simHarvest.ashers[0]!;
      liveBrood.y = 320;
      for (let t = 0; t < 15; t += 1) {
        stepSim(simHarvest, { aimX: liveBrood.x, aimY: liveBrood.y, holdFire: t === 0 });
        if (simHarvest.ashers.some((a) => a.kind === 'cinder-dart')) {
          break;
        }
      }
      expect(simHarvest.ashers.filter((a) => a.kind === 'cinder-dart')).toHaveLength(3);

      s.events.emit('shutdown');
    });

    it('16.4 [P2 Cat 1] resolveExpansionTideSpawnGroups per-species Yield-to-SSOT guard supports partial multi-species merge without duplication and full merge returns baseGroups untouched', () => {
      const syntheticTide = 99;
      const multiSpeciesRule: AshlingTideReplacementRule = {
        tideNumber: syntheticTide,
        introducedIds: ['slag-aegis', 'scorch-hexer'],
        reduceCounts: { 'slag-carapace': 2, 'ember-spitter': 3, 'ash-dragger': 5 },
        addGroups: [
          { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
          { ashlingId: 'scorch-hexer', count: 3, startDelaySec: 1.0, intervalSec: 1.15 },
        ],
      };

      Reflect.set(EXPANSION_TIDE_REPLACEMENTS, syntheticTide, multiSpeciesRule);
      try {
        // A. Unmerged baseGroups -> adds both slag-aegis (2) and scorch-hexer (3) with full reductions
        const unmergedBase = [
          { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0.5, intervalSec: 4.0 },
          { ashlingId: 'ember-spitter', count: 6, startDelaySec: 1.0, intervalSec: 2.0 },
          { ashlingId: 'ash-dragger', count: 20, startDelaySec: 0, intervalSec: 0.2 },
        ] as const;
        const resolvedAll = resolveExpansionTideSpawnGroups(syntheticTide, unmergedBase);
        expect(resolvedAll).not.toBe(unmergedBase);
        expect(resolvedAll.filter((g) => g.ashlingId === 'slag-aegis').map((g) => g.count)).toEqual(
          [2],
        );
        expect(
          resolvedAll.filter((g) => g.ashlingId === 'scorch-hexer').map((g) => g.count),
        ).toEqual([3]);
        expect(resolvedAll.find((g) => g.ashlingId === 'slag-carapace')?.count).toBe(2);
        expect(resolvedAll.find((g) => g.ashlingId === 'ember-spitter')?.count).toBe(3);
        expect(resolvedAll.find((g) => g.ashlingId === 'ash-dragger')?.count).toBe(15);

        // B. Partial SSOT merge: slag-aegis already present in baseGroups, scorch-hexer NOT yet present
        //    Must NOT duplicate slag-aegis AND must still introduce scorch-hexer with safe non-negative counts
        const partialMerged = [
          { ashlingId: 'slag-carapace', count: 3, startDelaySec: 0.5, intervalSec: 4.0 },
          { ashlingId: 'slag-aegis', count: 4, startDelaySec: 0.6, intervalSec: 4.2 },
          { ashlingId: 'ember-spitter', count: 5, startDelaySec: 1.0, intervalSec: 2.0 },
          { ashlingId: 'ash-dragger', count: 16, startDelaySec: 0, intervalSec: 0.2 },
        ] as const;
        const resolvedPartial = resolveExpansionTideSpawnGroups(syntheticTide, partialMerged);
        expect(resolvedPartial).not.toBe(partialMerged);
        const aegisGroups = resolvedPartial.filter((g) => g.ashlingId === 'slag-aegis');
        const hexerGroups = resolvedPartial.filter((g) => g.ashlingId === 'scorch-hexer');
        expect(aegisGroups).toHaveLength(1);
        expect(aegisGroups[0]!.count).toBe(4);
        expect(hexerGroups).toHaveLength(1);
        expect(hexerGroups[0]!.count).toBe(3);
        // Safe proportional reduction (not full unmerged deduction; all counts strictly positive)
        for (const g of resolvedPartial) {
          expect(g.count).toBeGreaterThan(0);
        }
        const totalReducedPartial =
          3 -
          (resolvedPartial.find((g) => g.ashlingId === 'slag-carapace')?.count ?? 0) +
          (5 - (resolvedPartial.find((g) => g.ashlingId === 'ember-spitter')?.count ?? 0)) +
          (16 - (resolvedPartial.find((g) => g.ashlingId === 'ash-dragger')?.count ?? 0));
        expect(totalReducedPartial).toBeLessThan(2 + 3 + 5);
        expect(totalReducedPartial).toBeGreaterThan(0);

        // C. Full SSOT merge: BOTH slag-aegis and scorch-hexer already in baseGroups -> returns exact reference untouched
        const fullMerged = [
          { ashlingId: 'slag-aegis', count: 4, startDelaySec: 0.6, intervalSec: 4.2 },
          { ashlingId: 'scorch-hexer', count: 5, startDelaySec: 1.2, intervalSec: 1.5 },
          { ashlingId: 'ash-dragger', count: 16, startDelaySec: 0, intervalSec: 0.2 },
        ] as const;
        const resolvedFull = resolveExpansionTideSpawnGroups(syntheticTide, fullMerged);
        expect(resolvedFull).toBe(fullMerged);

        // D. T8-style multi-species rule: introducedIds only lists newly debuting 'ash-warder' while
        //    addGroups carries carryover species ('slag-aegis', 'scorch-hexer') + 'ash-warder'
        const syntheticTide8 = 98;
        const t8StyleRule: AshlingTideReplacementRule = {
          tideNumber: syntheticTide8,
          introducedIds: ['ash-warder'],
          reduceCounts: { 'slag-carapace': 2, 'ember-spitter': 3, 'ash-dragger': 4 },
          addGroups: [
            { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
            { ashlingId: 'scorch-hexer', count: 3, startDelaySec: 1.0, intervalSec: 1.15 },
            { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.5, intervalSec: 5.0 },
          ],
        };
        const syntheticEmptyIntroTide = 97;
        const emptyIntroRule: AshlingTideReplacementRule = {
          tideNumber: syntheticEmptyIntroTide,
          introducedIds: [],
          reduceCounts: { 'slag-aegis': 2, 'ash-dragger': 4 },
          addGroups: [
            { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
            { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.5, intervalSec: 5.0 },
          ],
        };
        Reflect.set(EXPANSION_TIDE_REPLACEMENTS, syntheticTide8, t8StyleRule);
        Reflect.set(EXPANSION_TIDE_REPLACEMENTS, syntheticEmptyIntroTide, emptyIntroRule);
        try {
          // Case A: baseGroups already has slag-aegis + scorch-hexer (no ash-warder)
          //   -> adds ONLY ash-warder(2), scales reductions proportionally (2/7 instead of 100%), zero duplication
          const t8CaseABase = [
            { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0.5, intervalSec: 4.0 },
            { ashlingId: 'ember-spitter', count: 6, startDelaySec: 1.0, intervalSec: 2.0 },
            { ashlingId: 'ash-dragger', count: 20, startDelaySec: 0, intervalSec: 0.2 },
            { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
            { ashlingId: 'scorch-hexer', count: 3, startDelaySec: 1.0, intervalSec: 1.15 },
          ] as const;
          const t8CaseAResolved = resolveExpansionTideSpawnGroups(syntheticTide8, t8CaseABase);
          expect(t8CaseAResolved).not.toBe(t8CaseABase);
          expect(t8CaseAResolved.filter((g) => g.ashlingId === 'slag-aegis')).toHaveLength(1);
          expect(t8CaseAResolved.filter((g) => g.ashlingId === 'scorch-hexer')).toHaveLength(1);
          expect(t8CaseAResolved.filter((g) => g.ashlingId === 'ash-warder').map((g) => g.count)).toEqual([2]);
          // 2/7 scaling: round(2*2/7)=1, round(3*2/7)=1, round(4*2/7)=1 => total reduced = 3 (NOT 9)
          expect(t8CaseAResolved.find((g) => g.ashlingId === 'slag-carapace')?.count).toBe(3);
          expect(t8CaseAResolved.find((g) => g.ashlingId === 'ember-spitter')?.count).toBe(5);
          expect(t8CaseAResolved.find((g) => g.ashlingId === 'ash-dragger')?.count).toBe(19);

          // Case B: baseGroups already has ash-warder (no slag-aegis / scorch-hexer)
          //   -> MUST NOT early-return; adds slag-aegis(2) + scorch-hexer(3), scales reductions (5/7), zero duplication
          const t8CaseBBase = [
            { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0.5, intervalSec: 4.0 },
            { ashlingId: 'ember-spitter', count: 6, startDelaySec: 1.0, intervalSec: 2.0 },
            { ashlingId: 'ash-dragger', count: 20, startDelaySec: 0, intervalSec: 0.2 },
            { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.5, intervalSec: 5.0 },
          ] as const;
          const t8CaseBResolved = resolveExpansionTideSpawnGroups(syntheticTide8, t8CaseBBase);
          expect(t8CaseBResolved).not.toBe(t8CaseBBase);
          expect(t8CaseBResolved.filter((g) => g.ashlingId === 'ash-warder')).toHaveLength(1);
          expect(t8CaseBResolved.filter((g) => g.ashlingId === 'slag-aegis').map((g) => g.count)).toEqual([2]);
          expect(t8CaseBResolved.filter((g) => g.ashlingId === 'scorch-hexer').map((g) => g.count)).toEqual([3]);
          // 5/7 scaling: round(2*5/7)=1, round(3*5/7)=2, round(4*5/7)=3 => total reduced = 6 (NOT 9, NOT 0)
          expect(t8CaseBResolved.find((g) => g.ashlingId === 'slag-carapace')?.count).toBe(3);
          expect(t8CaseBResolved.find((g) => g.ashlingId === 'ember-spitter')?.count).toBe(4);
          expect(t8CaseBResolved.find((g) => g.ashlingId === 'ash-dragger')?.count).toBe(17);

          // Case C: baseGroups has all 3 -> yields baseGroups by exact reference identity (===)
          const t8CaseCBase = [
            { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
            { ashlingId: 'scorch-hexer', count: 3, startDelaySec: 1.0, intervalSec: 1.15 },
            { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.5, intervalSec: 5.0 },
            { ashlingId: 'ash-dragger', count: 16, startDelaySec: 0, intervalSec: 0.2 },
          ] as const;
          expect(resolveExpansionTideSpawnGroups(syntheticTide8, t8CaseCBase)).toBe(t8CaseCBase);

          // E. introducedIds: [] case -> partial merge shields already-present expansion species & scales reductions;
          //    full merge yields exact reference identity
          const emptyIntroPartialBase = [
            { ashlingId: 'slag-aegis', count: 3, startDelaySec: 0.4, intervalSec: 4.5 },
            { ashlingId: 'ash-dragger', count: 12, startDelaySec: 0, intervalSec: 0.2 },
          ] as const;
          const emptyIntroPartialResolved = resolveExpansionTideSpawnGroups(
            syntheticEmptyIntroTide,
            emptyIntroPartialBase,
          );
          expect(emptyIntroPartialResolved).not.toBe(emptyIntroPartialBase);
          expect(emptyIntroPartialResolved.find((g) => g.ashlingId === 'slag-aegis')?.count).toBe(3);
          expect(emptyIntroPartialResolved.filter((g) => g.ashlingId === 'ash-warder').map((g) => g.count)).toEqual([2]);
          expect(emptyIntroPartialResolved.find((g) => g.ashlingId === 'ash-dragger')?.count).toBe(10); // 2/4 * 4 = 2 reduced
          const emptyIntroFullBase = [
            { ashlingId: 'slag-aegis', count: 3, startDelaySec: 0.4, intervalSec: 4.5 },
            { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.5, intervalSec: 5.0 },
            { ashlingId: 'ash-dragger', count: 10, startDelaySec: 0, intervalSec: 0.2 },
          ] as const;
          expect(resolveExpansionTideSpawnGroups(syntheticEmptyIntroTide, emptyIntroFullBase)).toBe(
            emptyIntroFullBase,
          );

          // F. Zero-count & non-finite stub groups MUST NOT block injection of real ash-warder and MUST NOT be emitted
          const stubBase = [
            { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0.5, intervalSec: 4.0 },
            { ashlingId: 'ember-spitter', count: 6, startDelaySec: 1.0, intervalSec: 2.0 },
            { ashlingId: 'ash-dragger', count: 20, startDelaySec: 0, intervalSec: 0.2 },
            { ashlingId: 'ash-warder', count: 0, startDelaySec: 1.5, intervalSec: 5.0 },
            { ashlingId: 'slag-aegis', count: Number.NaN, startDelaySec: 0.4, intervalSec: 4.5 },
          ] as const;
          const stubResolved = resolveExpansionTideSpawnGroups(syntheticTide8, stubBase);
          expect(stubResolved).not.toBe(stubBase);
          expect(stubResolved.filter((g) => g.ashlingId === 'ash-warder').map((g) => g.count)).toEqual([2]);
          expect(stubResolved.filter((g) => g.ashlingId === 'slag-aegis').map((g) => g.count)).toEqual([2]);
          expect(stubResolved.filter((g) => g.ashlingId === 'scorch-hexer').map((g) => g.count)).toEqual([3]);
          for (const g of stubResolved) {
            expect(Number.isFinite(g.count) && g.count > 0).toBe(true);
          }
        } finally {
          Reflect.deleteProperty(EXPANSION_TIDE_REPLACEMENTS, syntheticTide8);
          Reflect.deleteProperty(EXPANSION_TIDE_REPLACEMENTS, syntheticEmptyIntroTide);
        }
      } finally {
        Reflect.deleteProperty(EXPANSION_TIDE_REPLACEMENTS, syntheticTide);
      }
    });
  });

  describe('Commit 10: 5-Class Independent Audit Closure (#17.1–#17.5)', () => {
    it('17.1 [P1 Cat 1/4] #8 scorch-hexer charge-brace prevents micro-knockback charge-lock across all 6 canonical turrets and eliminates SCORCH_HEXER_STOP_TOLERANCE_PX sim/visual desync', () => {
      // 0. Pure predicate unit assertions for isHeatRangedChargingBraced
      const braceSnap = {
        isBoss: false,
        turretHeatOnHit: 9,
        stopRange: 405,
        rangedAttackIntervalTicks: 159,
        rangedCooldownTicks: 39,
        y: 415,
      };
      expect(isHeatRangedChargingBraced(braceSnap, DEFENSE_LINE_Y)).toBe(true);
      expect(isHeatRangedChargingBraced({ ...braceSnap, rangedCooldownTicks: 1 }, DEFENSE_LINE_Y)).toBe(true);
      expect(isHeatRangedChargingBraced({ ...braceSnap, rangedCooldownTicks: 40 }, DEFENSE_LINE_Y)).toBe(false);
      expect(isHeatRangedChargingBraced({ ...braceSnap, rangedCooldownTicks: 0 }, DEFENSE_LINE_Y)).toBe(false);
      expect(isHeatRangedChargingBraced({ ...braceSnap, y: 413.5 }, DEFENSE_LINE_Y)).toBe(false);
      expect(isHeatRangedChargingBraced({ ...braceSnap, turretHeatOnHit: 0 }, DEFENSE_LINE_Y)).toBe(false);
      expect(isHeatRangedChargingBraced({ ...braceSnap, isBoss: true }, DEFENSE_LINE_Y)).toBe(false);
      expect(isHeatRangedChargingBraced({ ...braceSnap, y: Number.NaN }, DEFENSE_LINE_Y)).toBe(false);

      // A. Stationed T7 scorch-hexer (hp=45) at stopY=415 with cd=25 hit by non-lethal ashrain shot (18 dmg):
      //    y stays at 415, cd is NOT reset to 39, and +9 heat bolt fires within <= 30 ticks.
      const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);
      const braceState = createSimState(17101, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        baseArmorShred: ashrainOpts.baseArmorShred,
        turretSpec: {
          ...ashrainOpts.turretSpec,
          spreadRad: 0,
          heatSpreadRad: 0,
          critChance: 0,
          coolRate: 0,
        },
        tideProvider: makeSoloTide(
          [{ spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
          7,
        ),
      });
      stepSim(braceState, { aimX: TURRET_X, aimY: 415, holdFire: false });
      const hexer = braceState.ashers[0]!;
      const stopY = braceState.world.defenseLineY - hexer.stopRange!;
      expect(stopY).toBeCloseTo(415, 3);
      hexer.hp = 45;
      hexer.maxHp = 45;
      hexer.x = TURRET_X;
      hexer.y = stopY;
      hexer.vy = 0;
      hexer.rangedCooldownTicks = 25;

      // Fire until 1 non-lethal ashrain shot hits, then holdFire = false
      let hitTick = -1;
      for (let t = 1; t <= 40; t += 1) {
        const evs = stepSim(braceState, { aimX: TURRET_X, aimY: stopY, holdFire: hitTick < 0 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === hexer.id)) {
          hitTick = t;
          break;
        }
      }
      expect(hitTick).toBeGreaterThan(0);
      expect(hexer.hp).toBeGreaterThan(0);
      expect(hexer.hp).toBeLessThan(45);
      // Braced against combat knockback during 0.65s charge: stays at stopY=415 and cd is NOT reset to 39
      expect(hexer.y).toBeCloseTo(stopY, 3);
      expect(hexer.rangedCooldownTicks!).toBeLessThanOrEqual(25);

      const heatBeforeSpit = braceState.turret.heat;
      let spitTick = -1;
      for (let t = 1; t <= 30; t += 1) {
        const evs = stepSim(braceState, { aimX: TURRET_X, aimY: stopY, holdFire: false });
        if (
          evs.some(
            (e): e is TurretHitEvent =>
              e.type === 'turret_hit' && e.targetId === hexer.id && e.attackKind === 'spit',
          )
        ) {
          spitTick = t;
          break;
        }
      }
      expect(spitTick).toBeGreaterThan(0);
      expect(spitTick).toBeLessThanOrEqual(30);
      expect(braceState.turret.heat - heatBeforeSpit).toBeGreaterThanOrEqual(9 - 1e-6);

      // B. Non-regression: non-charging scorch-hexer (cd = 100 > 39) is STILL knocked back normally!
      const nonChargeState = createSimState(17102, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        baseArmorShred: ashrainOpts.baseArmorShred,
        turretSpec: {
          ...ashrainOpts.turretSpec,
          spreadRad: 0,
          heatSpreadRad: 0,
          critChance: 0,
        },
        tideProvider: makeSoloTide(
          [{ spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
          7,
        ),
      });
      stepSim(nonChargeState, { aimX: TURRET_X, aimY: 415, holdFire: false });
      const ncHexer = nonChargeState.ashers[0]!;
      ncHexer.hp = 500;
      ncHexer.maxHp = 500;
      ncHexer.x = TURRET_X;
      ncHexer.y = stopY;
      ncHexer.vy = 0;
      ncHexer.rangedCooldownTicks = 100;
      let ncHit = false;
      for (let t = 1; t <= 40; t += 1) {
        const evs = stepSim(nonChargeState, { aimX: TURRET_X, aimY: stopY, holdFire: !ncHit });
        if (evs.some((e) => e.type === 'hit' && e.targetId === ncHexer.id)) {
          ncHit = true;
          break;
        }
      }
      expect(ncHit).toBe(true);
      expect(ncHexer.y).toBeLessThan(stopY - 1);

      // C. High-HP (hp=5000) stationed scorch-hexer under sustained continuous fire across ALL 6 canonical turrets
      //    over 600 ticks MUST fire > 0 heat spits on every single turret!
      const canonicalTurretIds = [
        'ashrain',
        'ridgebreaker',
        'cinderlob',
        'mawbore',
        'ashlance',
        'tidereel',
      ] as const;
      for (const turretId of canonicalTurretIds) {
        const tOpts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const sustainedState = createSimState(17110 + canonicalTurretIds.indexOf(turretId), {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 50_000,
          baseArmorShred: tOpts.baseArmorShred,
          turretSpec: {
            ...tOpts.turretSpec,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 0,
            heatPerShot: 0,
          },
          tideProvider: makeSoloTide(
            [{ spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
            7,
          ),
        });
        stepSim(sustainedState, { aimX: TURRET_X, aimY: stopY, holdFire: false });
        const tankHexer = sustainedState.ashers[0]!;
        tankHexer.hp = 5000;
        tankHexer.maxHp = 5000;
        tankHexer.x = TURRET_X;
        tankHexer.y = stopY;
        tankHexer.vy = 0;

        let spits = 0;
        let hits = 0;
        for (let t = 0; t < 600; t += 1) {
          const evs = stepSim(sustainedState, { aimX: TURRET_X, aimY: stopY, holdFire: true });
          for (const ev of evs) {
            if (ev.type === 'hit' && ev.targetId === tankHexer.id) {
              hits += 1;
            }
            if (ev.type === 'turret_hit' && ev.targetId === tankHexer.id && ev.attackKind === 'spit') {
              spits += 1;
            }
          }
        }
        expect(hits, `${turretId} must actually hit scorch-hexer`).toBeGreaterThan(0);
        expect(
          spits,
          `${turretId} sustained fire must NOT charge-lock scorch-hexer to 0 spits`,
        ).toBeGreaterThan(0);
      }

      // D. Zero visual/sim desync: at y = stopY - 1.5 (413.5) with cd = 2, sim resets cd -> 39,
      //    so computeScorchHexerChargeRatio MUST return 0 (never > 0 while sim resets cd).
      const desyncState = createSimState(17120, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        tideProvider: makeSoloTide(
          [{ spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
          7,
        ),
      });
      stepSim(desyncState, { aimX: TURRET_X, aimY: stopY, holdFire: false });
      const desyncHexer = desyncState.ashers[0]!;
      desyncHexer.x = TURRET_X;
      desyncHexer.y = stopY - 1.5;
      desyncHexer.vy = desyncHexer.speed;
      desyncHexer.rangedCooldownTicks = 2;

      const chargeRatioBeforeStep = computeScorchHexerChargeRatio(
        desyncHexer,
        desyncState.world.defenseLineY,
      );
      stepSim(desyncState, { aimX: TURRET_X, aimY: stopY, holdFire: false });
      expect(desyncHexer.rangedCooldownTicks).toBeGreaterThanOrEqual(SCORCH_HEXER_TELEGRAPH_TICKS);
      expect(
        chargeRatioBeforeStep,
        'computeScorchHexerChargeRatio must agree with engine.ts reentry reset at y = stopY - 1.5',
      ).toBe(0);
    });

    it('17.2 [P1 Cat 3] AshtideScene.asherById uses DenseIntKeyMap with membership fingerprint (zero nextEntityId churn) and buildChildExcludeIds eliminates per-hit new Array allocation', () => {
      // A. Static zero-GC assertions on AshtideScene.ts & src/sim/engine.ts
      const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
      expect(
        /private\s+readonly\s+asherById\s*=\s*new\s+DenseIntKeyMap<Asher>\(/.test(sceneSrc),
        'asherById must use DenseIntKeyMap<Asher>',
      ).toBe(true);
      expect(
        /private\s+readonly\s+asherById\s*=\s*new\s+Map</.test(sceneSrc),
        'asherById must not be a 60Hz V8 Map',
      ).toBe(false);
      const ensureStart = sceneSrc.indexOf('private ensureAsherByIdIndex(');
      const ensureEnd = sceneSrc.indexOf('private findAsherById(', ensureStart + 1);
      expect(ensureStart).toBeGreaterThan(-1);
      expect(ensureEnd).toBeGreaterThan(ensureStart);
      const ensureBody = sceneSrc.slice(ensureStart, ensureEnd);
      expect(
        ensureBody,
        'ensureAsherByIdIndex must not invalidate on sim.nextEntityId',
      ).not.toContain('nextEntityId');

      const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
      const bStart = engineSrc.indexOf('function buildChildExcludeIds(');
      const bEnd = engineSrc.indexOf('function resolveRicochetVelocity(', bStart + 1);
      expect(bStart).toBeGreaterThan(-1);
      expect(bEnd).toBeGreaterThan(bStart);
      const buildExcludeBody = engineSrc.slice(bStart, bEnd);
      expect(
        buildExcludeBody,
        'buildChildExcludeIds must reuse scratch instead of allocating new Array per hit',
      ).not.toContain('new Array');

      // B. Runtime stress test (200 entities, 180 ticks continuous fire):
      //    syncAsherByIdIndex rebuilds ONLY when state.ashers membership actually changes,
      //    every lookup returns the exact live Asher, and synthetic sim.ashers swap refreshes cleanly.
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.sim = createStressSimState(17201, 200);
        // Raise asher HP so most combat ticks fire projectiles without killing an asher every tick
        for (const a of s.sim.ashers) {
          a.hp = 2000;
          a.maxHp = 2000;
          a.shield = 0;
          a.maxShield = 0;
        }

        // Prime initial index
        expect(s.findAsherById(s.sim.ashers[0]!.id)).toBe(s.sim.ashers[0]);

        const clearSpy = vi.spyOn(s.asherById, 'clear');
        let membershipChanges = 0;
        let nextIdMutatedTicks = 0;
        let prevSignature = s.sim.ashers.map((a) => a.id).join(',');

        for (let t = 0; t < 180; t += 1) {
          const nextIdBefore = s.sim.nextEntityId;
          stepSim(s.sim, {
            aimX: ROAD_LEFT + 60 + ((t * 37) % 320),
            aimY: 320,
            holdFire: true,
          });
          if (s.sim.nextEntityId !== nextIdBefore) {
            nextIdMutatedTicks += 1;
          }
          const curSignature = s.sim.ashers.map((a) => a.id).join(',');
          if (curSignature !== prevSignature) {
            membershipChanges += 1;
            prevSignature = curSignature;
          }
          // Verify O(1) lookup exact live identity on first, middle, and last asher each tick
          const live = s.sim.ashers;
          if (live.length > 0) {
            const first = live[0]!;
            const mid = live[live.length >> 1]!;
            const last = live[live.length - 1]!;
            expect(s.findAsherById(first.id)).toBe(first);
            expect(s.findAsherById(mid.id)).toBe(mid);
            expect(s.findAsherById(last.id)).toBe(last);
          }
        }

        expect(nextIdMutatedTicks).toBeGreaterThan(100);
        expect(clearSpy.mock.calls.length).toBeLessThanOrEqual(membershipChanges + 1);
        expect(clearSpy.mock.calls.length).toBeLessThan(nextIdMutatedTicks / 2);

        // Synthetic s.sim.ashers = [...] swap with same length refreshes immediately
        const existing = s.sim.ashers[0]!;
        const swapped: Asher = { ...existing, id: 999_001 };
        s.sim.ashers = [swapped];
        expect(s.findAsherById(999_001)).toBe(swapped);
        expect(s.findAsherById(existing.id)).toBeNull();
        const swappedSameLen: Asher = { ...existing, id: 999_002 };
        s.sim.ashers = [swappedSameLen];
        expect(s.findAsherById(999_002)).toBe(swappedSameLen);
        expect(s.findAsherById(999_001)).toBeNull();
      } finally {
        s.events.emit('shutdown');
      }

      // C. Ricochet + pierce determinism test with multi-child same-tick spawns (verifies zero scratch aliasing)
      const runPierceRicochet = () => {
        const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
        const st = createSimState(17202, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 5000,
          baseArmorShred: lanceOpts.baseArmorShred,
          turretSpec: {
            ...lanceOpts.turretSpec,
            fireRate: 12,
            projectileCount: 3,
            projectileSpeed: 550,
            heatPerShot: 0,
            spreadRad: 0.14,
            critChance: 0,
          },
          tideProvider: makeSoloTide([
            {
              spec: makeDataAsherSpec('ash-dragger', 1),
              count: 24,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270, 210, 330, 170, 370],
            },
            {
              spec: makeDataAsherSpec('slag-aegis', 1),
              count: 4,
              spawnIntervalTicks: 2,
              startDelayTicks: 0,
              laneX: [270, 230, 310],
            },
          ]),
        });
        st.cardMods.ricochetBounces = 2;
        st.cardMods.ricochetSearchRadius = 240;

        // Advance until spawned tide crosses into the engageable highway (y > TOP_ENGAGE_Y = 74)
        for (let t = 0; t < 240; t += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 240, holdFire: false });
        }
        expect(st.ashers.some((a) => a.y > TOP_ENGAGE_Y + 40)).toBe(true);
        const hashes: string[] = [];
        let distinctChildHitArrays = 0;
        for (let t = 0; t < 120; t += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 240, holdFire: true });
          const children = st.projectiles.filter((p) => p.bouncedCount > 0);
          if (children.length >= 2) {
            distinctChildHitArrays += 1;
            // Distinct live child projectiles must NEVER share the same hitIds array reference
            for (let i = 0; i < children.length; i += 1) {
              for (let j = i + 1; j < children.length; j += 1) {
                expect(children[i]!.hitIds).not.toBe(children[j]!.hitIds);
              }
            }
          }
          hashes.push(hashSimState(st));
        }
        return { hashes, kills: st.kills, distinctChildHitArrays };
      };
      const rA = runPierceRicochet();
      const rB = runPierceRicochet();
      expect(rA.hashes).toEqual(rB.hashes);
      expect(rA.kills).toBeGreaterThan(0);
      expect(rA.distinctChildHitArrays).toBeGreaterThan(0);
    });

    it('17.3 [P1 Cat 5] Boss escort_bulwark aura renders top-rim protection sheen/chevron parity in full-detail and swarm_lod without inflating activeBulwarkEmitterCount', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.sim.phase = 'combat';
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
        s.visualTimeMs = 185;

        const bossSpec = makeWardenSpec(5);
        const boss: Asher = {
          id: 17301,
          kind: bossSpec.id,
          name: bossSpec.name,
          archetype: 'warden',
          tidebringerId: bossSpec.tidebringerId,
          x: 270,
          y: 320,
          vx: 0,
          vy: 0,
          speed: bossSpec.speed,
          radius: bossSpec.radius,
          hp: bossSpec.maxHp,
          maxHp: bossSpec.maxHp,
          armor: bossSpec.armor,
          shield: bossSpec.maxShield,
          maxShield: bossSpec.maxShield,
          hardness: bossSpec.hardness ?? 0.65,
          contactDamage: bossSpec.contactDamage,
          reward: bossSpec.reward,
          isBoss: true,
          formIndex: 1,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 150,
          escortDamageReduction: 0.25,
        };
        const escortIn: Asher = {
          id: 17302,
          kind: 'ash-dragger',
          name: '痂灰蠕者',
          archetype: 'crawler',
          x: 330, // 60px from boss (<= 150px)
          y: 320,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 12,
          hp: 30,
          maxHp: 30,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.25,
          contactDamage: 5,
          reward: 7,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const escortOut: Asher = {
          ...escortIn,
          id: 17303,
          x: 470, // 200px from boss (> 150px)
        };

        s.sim.ashers = [boss, escortIn, escortOut];
        s.worldGfx.clear();
        s.renderWorld(1);

        // Boss must NOT inflate activeBulwarkEmitterCount (preserves ash-warder count invariant)
        expect(s.activeBulwarkEmitterCount).toBe(0);
        expect(s.isProtectedByBulwarkEmitter(escortIn)).toBe(true);
        expect(s.isProtectedByBulwarkEmitter(escortOut)).toBe(false);
        expect(s.isProtectedByBulwarkEmitter(boss)).toBe(false);
        expect(s.worldGfx.strokePathCount).toBe(0);

        // Full-detail top-rim sheen/chevron triangles visible above escortIn, ZERO on escortOut
        const findTopRimSheenTris = (target: Asher, tris: readonly RecordedTri[]) =>
          tris.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return (
              Math.abs(cx - target.x) < target.radius + 6 &&
              cy < target.y - target.radius - 1 &&
              cy > target.y - target.radius - 13 &&
              t.alpha >= 0.6 &&
              (t.color === 0x60bcd8 || t.color === 0x7dd3fc || (t.color & 0xff) > 200)
            );
          });

        const fullInSheen = findTopRimSheenTris(escortIn, s.worldGfx.triangles);
        const fullOutSheen = findTopRimSheenTris(escortOut, s.worldGfx.triangles);
        expect(fullInSheen.length).toBeGreaterThanOrEqual(8);
        expect(fullOutSheen.length).toBe(0);
        for (const tri of fullInSheen) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }

        // swarm_lod parity: escortIn renders clipped chevron, escortOut renders zero
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, escortIn, escortIn.x, escortIn.y, 120, 'swarm_lod');
        const lodInSheen = findTopRimSheenTris(escortIn, s.worldGfx.triangles);
        expect(lodInSheen.length).toBeGreaterThanOrEqual(4);

        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, escortOut, escortOut.x, escortOut.y, 120, 'swarm_lod');
        const lodOutSheen = findTopRimSheenTris(escortOut, s.worldGfx.triangles);
        expect(lodOutSheen.length).toBe(0);

        // During Boss entrance (isBossEntering === true): ZERO protection sheen
        boss.entranceComplete = false;
        boss.y = TOP_ENGAGE_Y - 10;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(s.isProtectedByBulwarkEmitter(escortIn)).toBe(false);
        expect(findTopRimSheenTris(escortIn, s.worldGfx.triangles).length).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('17.4 [P1 Cat 4] separateMovingAshers eliminates permanent 0.00px/tick highway deadlocks behind stationary ranged units (4A tight-row creep, 4B gap-leader alignment, natural Tide 8 seed=4)', () => {
      const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);

      // 4A. 11 scorch-hexers across y = 415 (spacing = 41.2px) + 1 r=20 slag-aegis at y = 370 -> aegis.y > 450 within 300 ticks
      const state4A = createSimState(17401, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 50_000,
        tideProvider: makeSoloTide([
          { spec: hexerSpec, count: 11, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
          { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
        ]),
      });
      for (let t = 0; t < 15; t += 1) {
        stepSim(state4A, { aimX: TURRET_X, aimY: 300, holdFire: false });
      }
      const hexers4A = state4A.ashers.filter((a) => a.kind === 'scorch-hexer');
      const aegis4A = state4A.ashers.find((a) => a.kind === 'slag-aegis')!;
      expect(hexers4A.length).toBe(11);
      expect(aegis4A).toBeDefined();
      expect(aegis4A.radius).toBe(20);
      for (let i = 0; i < 11; i += 1) {
        hexers4A[i]!.x = 64 + i * 41.2;
        hexers4A[i]!.y = 415;
        hexers4A[i]!.vy = 0;
      }
      aegis4A.x = 270;
      aegis4A.y = 370;
      aegis4A.vy = aegis4A.speed;

      let aegisCleared4A = false;
      for (let t = 0; t < 300; t += 1) {
        stepSim(state4A, { aimX: TURRET_X, aimY: 300, holdFire: false });
        if (aegis4A.y > 450) {
          aegisCleared4A = true;
          break;
        }
      }
      expect(
        aegisCleared4A,
        `4A slag-aegis stuck at y=${aegis4A.y.toFixed(2)} behind 11 scorch-hexers`,
      ).toBe(true);

      // 4B. 2 scorch-hexers at (412.0, 415) & (451.6, 415) + 2 ash-draggers at (478.0, 390.8) & (465.9, 398.6)
      //     -> BOTH cross y > 450 within 300 ticks
      const state4B = createSimState(17402, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 50_000,
        tideProvider: makeSoloTide([
          { spec: hexerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [412] },
          { spec: draggerSpec, count: 2, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [478] },
        ]),
      });
      for (let t = 0; t < 5; t += 1) {
        stepSim(state4B, { aimX: TURRET_X, aimY: 300, holdFire: false });
      }
      const hexers4B = state4B.ashers.filter((a) => a.kind === 'scorch-hexer');
      const draggers4B = state4B.ashers.filter((a) => a.kind === 'ash-dragger');
      expect(hexers4B.length).toBe(2);
      expect(draggers4B.length).toBe(2);
      hexers4B[0]!.x = 412.0;
      hexers4B[0]!.y = 415;
      hexers4B[0]!.vy = 0;
      hexers4B[1]!.x = 451.6;
      hexers4B[1]!.y = 415;
      hexers4B[1]!.vy = 0;
      const d0 = draggers4B[0]!;
      const d1 = draggers4B[1]!;
      d0.x = 478.0;
      d0.y = 390.8;
      d0.vy = d0.speed;
      d1.x = 465.9;
      d1.y = 398.6;
      d1.vy = d1.speed;

      let d0Cleared = false;
      let d1Cleared = false;
      for (let t = 0; t < 300; t += 1) {
        stepSim(state4B, { aimX: TURRET_X, aimY: 300, holdFire: false });
        if (d0.y > 450 || !state4B.ashers.includes(d0)) d0Cleared = true;
        if (d1.y > 450 || !state4B.ashers.includes(d1)) d1Cleared = true;
        if (d0Cleared && d1Cleared) break;
      }
      expect(d0Cleared, `4B d0 deadlocked at (${d0.x.toFixed(1)}, ${d0.y.toFixed(1)})`).toBe(true);
      expect(d1Cleared, `4B d1 deadlocked at (${d1.x.toFixed(1)}, ${d1.y.toFixed(1)})`).toBe(true);

      // 4C. Natural Tide 8 seed=4: 0 movers frozen >= 10s (600 ticks) behind stationary ranged units
      const t8State = createSimState(4, {
        startTide: 8,
        totalTides: 8,
        enableUpgrades: false,
        maxHp: 50_000,
      });
      const prevYById = new Map<number, number>();
      const stallTicksById = new Map<number, number>();
      let maxStallTicks = 0;
      let worstStallKind = '';
      for (let t = 0; t < 2000 && t8State.phase === 'combat'; t += 1) {
        stepSim(t8State, { aimX: TURRET_X, aimY: 300, holdFire: false });
        for (const a of t8State.ashers) {
          if (a.isBoss || (a.stopRange ?? 0) > 0 || a.speed <= 0 || a.y < TOP_ENGAGE_Y) {
            continue;
          }
          const py = prevYById.get(a.id);
          if (py !== undefined && Math.abs(a.y - py) < 0.02) {
            const nextStall = (stallTicksById.get(a.id) ?? 0) + 1;
            stallTicksById.set(a.id, nextStall);
            if (nextStall > maxStallTicks) {
              maxStallTicks = nextStall;
              worstStallKind = a.kind;
            }
          } else {
            stallTicksById.set(a.id, 0);
          }
          prevYById.set(a.id, a.y);
        }
      }
      expect(
        maxStallTicks,
        `Tide 8 seed=4 mover (${worstStallKind}) stalled for ${maxStallTicks} ticks`,
      ).toBeLessThan(600);

      // D. 4B Wall-merge non-crush boundary: stationary vertical blocker margin (0.58 * uMinDist > 0.55 * sumR)
      //    prevents wall-pinned slag-aegis from shoving ash-dragger into <0.55 sumR overlap with scorch-hexer
      const stBoundary = createSimState(17404, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        tideProvider: makeSoloTide([
          { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [440.64] },
          { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [470] },
          { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [444] },
        ]),
      });
      for (let t = 0; t < 3; t += 1) {
        stepSim(stBoundary, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const bHexer = stBoundary.ashers.find((a) => a.kind === 'scorch-hexer')!;
      const bAegis = stBoundary.ashers.find((a) => a.kind === 'slag-aegis')!;
      const bDragger = stBoundary.ashers.find((a) => a.kind === 'ash-dragger')!;
      bHexer.x = 436.5;
      bHexer.y = 415;
      bHexer.vy = 0;
      bHexer.rangedCooldownTicks = 159;
      bAegis.x = ROAD_RIGHT - bAegis.radius; // wall-pinned right rail (470, dist(a,u)=36.3 > 33.32 -> pinA===0)
      bAegis.y = 400.9;
      bAegis.vy = bAegis.speed;
      bDragger.x = 440.5; // preYB=400.9 -> |b.y - u.y| = 14.10 (0.553 * uMinDist, inside 0.55..0.58)
      bDragger.y = 400.9;
      bDragger.vy = bDragger.speed;
      for (let t = 0; t < 2; t += 1) {
        stepSim(stBoundary, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const bDist = Math.hypot(bDragger.x - bHexer.x, bDragger.y - bHexer.y);
        const bRatio = bDist / (bDragger.radius + bHexer.radius);
        expect(
          bRatio,
          `tick=${t} wall-merge non-crush ratio=${bRatio.toFixed(4)} >= 0.55`,
        ).toBeGreaterThanOrEqual(0.55);
      }
    });

    it('17.5 [P2 Cat 2] Generic isBulwarkWarder armored detail branch enforces Flash-OFF strict monotonicity across {0%, 25%, 50%, 100%}, WCAG >= 3.0:1 vs asphalt & hull, and highway clipping', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.sim.phase = 'combat';

        const warder: Asher = {
          id: 17501,
          kind: 'custom-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 28.5,
          speed: 28.5,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };

        // A. Highway clipping at top edge (270, TOP_ENGAGE_Y + 1) and left rail (ROAD_LEFT + 1, 360)
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
        for (const [ex, ey] of [
          [270, TOP_ENGAGE_Y + 1],
          [ROAD_LEFT + 1, 360],
        ] as const) {
          warder.x = ex;
          warder.y = ey;
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, warder, ex, ey, 1, 'elite');
          expect(s.worldGfx.strokePathCount).toBe(0);
          for (const tri of s.worldGfx.triangles) {
            for (const x of [tri.x0, tri.x1, tri.x2]) {
              expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
              expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            }
            for (const y of [tri.y0, tri.y1, tri.y2]) {
              expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
              expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
          }
          for (const rect of s.worldGfx.rects) {
            expect(rect.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(rect.x + rect.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            expect(rect.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(rect.y + rect.h).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }

        // B. Flash-OFF (0%) vs {25%, 50%, 100%} strict monotonicity & WCAG >= 3.0:1 vs asphalt (#25282f) and hull (#475569)
        const ARMORED_HULL_HEX = 0x475569;
        warder.x = 270;
        warder.y = 360;
        const levels: ReadonlyArray<readonly [boolean, number]> = [
          [false, 0],
          [true, 0.25],
          [true, 0.5],
          [true, 1.0],
        ];
        const emitterLums: number[] = [];
        const outerVisorLums: number[] = [];
        const innerVisorLums: number[] = [];

        for (const [fOn, fInt] of levels) {
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, warder, 270, 360, 1, 'standard');

          // Dorsal emitter diamond triangles have all 3 vertices inside [270 ± 8.0, emitCenterY ± 6.2]
          // (emitR = 20 * 0.28 = 5.6 plus horizontal stride wobble; excludes backing 0x243442 and hull/carapace)
          const emitCenterY = 360 - 20 * 0.14;
          const emitterTris = s.worldGfx.triangles.filter((t) => {
            const xs = [t.x0, t.x1, t.x2];
            const ys = [t.y0, t.y1, t.y2];
            return (
              xs.every((x) => Math.abs(x - 270) <= 8.0) &&
              ys.every((y) => Math.abs(y - emitCenterY) <= 6.2) &&
              t.color !== 0x243442
            );
          });
          expect(emitterTris.length).toBe(2);
          for (const tri of emitterTris) {
            expect(contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            expect(contrastRatioHex(tri.color, tri.alpha, ARMORED_HULL_HEX)).toBeGreaterThanOrEqual(
              3.0,
            );
          }
          emitterLums.push(
            Math.max(...emitterTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
          );

          // Visor rects sit below cy + r*0.25 = 365 with small height (<= 5px)
          const visorRects = s.worldGfx.rects.filter(
            (rc) => rc.y >= 365 && rc.y <= 375 && rc.h <= 5 && rc.w <= 10,
          );
          expect(visorRects.length).toBe(4);
          const outerRects = visorRects.filter((rc) => rc.w > 4);
          const innerRects = visorRects.filter((rc) => rc.w <= 4);
          expect(outerRects.length).toBe(2);
          expect(innerRects.length).toBe(2);
          for (const rc of visorRects) {
            expect(contrastRatioHex(rc.color, rc.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            expect(contrastRatioHex(rc.color, rc.alpha, ARMORED_HULL_HEX)).toBeGreaterThanOrEqual(
              3.0,
            );
          }
          outerVisorLums.push(
            Math.max(...outerRects.map((rc) => hexRelLum(blendOverBg(rc.color, rc.alpha, ASPHALT_HEX)))),
          );
          innerVisorLums.push(
            Math.max(...innerRects.map((rc) => hexRelLum(blendOverBg(rc.color, rc.alpha, ASPHALT_HEX)))),
          );
        }

        for (const series of [emitterLums, outerVisorLums, innerVisorLums]) {
          expect(series[0]!).toBeLessThan(series[series.length - 1]!);
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThanOrEqual(series[i - 1]! - 1e-6);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });
  });


  describe('18. Slice 3: #9 ash-warder (T8)', () => {
    it('18.1 Data contract, T8 exact totals (101->97 raw, 122->118 split, 10===10 ranged), and partial/full Yield-to-SSOT', () => {
      expect(EXPANSION_ASHLING_IDS).toEqual([
        'slag-aegis',
        'scorch-hexer',
        'ash-warder',
        'flare-skitter',
        'cinder-brood',
        'kiln-ram',
      ]);
      expect(EXPANSION_ASHLINGS).toHaveLength(6);

      const warderDef = EXPANSION_ASHLING_BY_ID['ash-warder'];
      expect(warderDef).toBeDefined();
      expect(resolveAshlingDefById('ash-warder')).toBe(warderDef);
      expect(warderDef).toMatchObject({
        id: 'ash-warder',
        name: '灰幕护卫',
        archetype: 'armored',
        hp: 72,
        shield: 48,
        shieldDamageReduction: 0.38,
        speed: 38,
        contactDamage: 6,
        attackRange: 0,
        attackCooldownSec: 1.6,
        bulwarkAura: { radius: 135, damageReduction: 0.32 },
        armorHardness: 0.62,
        knockbackResist: 0.4,
        threatWeight: 2.2,
        visualRadius: 20,
        debutTide: 8,
        debutTitle: '新灰者登场 · 灰幕护卫',
        debutCue: '展开群体护幕令队友减伤32% · 先点杀拆核',
        debutAccentHex: 0x2dd4bf,
        debutSteadyAccentHex: 0x38a89d,
      });
      expect(warderDef!.debutCue.length).toBeLessThanOrEqual(24);
      expect(contrastRatioHex(warderDef!.debutAccentHex, 1, 0x0c0f15)).toBeGreaterThanOrEqual(10.0);
      expect(contrastRatioHex(warderDef!.debutSteadyAccentHex, 1, 0x0c0f15)).toBeGreaterThanOrEqual(
        6.5,
      );

      // Originality terminology guard
      const forbidden =
        /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;
      for (const txt of [
        warderDef!.id,
        warderDef!.name,
        warderDef!.debutTitle,
        warderDef!.debutCue,
      ]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }

      // Debut metadata lookup on T8
      expect(ASHLING_DEBUT_BY_TIDE[8]?.ashlingId).toBe('ash-warder');
      expect(resolveAshlingDebutForTide(8)).toMatchObject({
        ashlingId: 'ash-warder',
        name: '灰幕护卫',
        debutTide: 8,
        title: '新灰者登场 · 灰幕护卫',
        cue: '展开群体护幕令队友减伤32% · 先点杀拆核',
        accentHex: 0x2dd4bf,
        steadyAccentHex: 0x38a89d,
      });

      // Sim spec scales road-space bulwarkAura radius 135 * 0.75 = 101.25px and enforces DR = 0.32
      const spec = makeAsherSpecFromDef(warderDef!);
      expect(spec.radius).toBe(20);
      expect(spec.maxHp).toBe(72);
      expect(spec.maxShield).toBe(48);
      expect(spec.shieldDamageReduction).toBeCloseTo(0.38, 6);
      expect(spec.hardness).toBeCloseTo(0.62, 6);
      expect(spec.kbResist).toBeCloseTo(0.4, 6);
      expect(spec.bulwarkAura).toBeDefined();
      expect(spec.bulwarkAura!.radius).toBeCloseTo(101.25, 4);
      expect(spec.bulwarkAura!.damageReduction).toBeCloseTo(0.32, 6);

      // T8 replacement exact totals vs live src/data/tides.ts T8
      const t8Rule = EXPANSION_TIDE_REPLACEMENTS[8];
      expect(t8Rule).toBeDefined();
      const t8Base = TIDES.find((entry) => entry.tideNumber === 8)!;
      const t8Resolved = resolveExpansionTideSpawnGroups(8, t8Base.groups);
      expect(t8Resolved).not.toBe(t8Base.groups);

      const sumCount = (groups: typeof t8Base.groups): number =>
        groups.reduce((acc, g) => acc + g.count, 0);
      const sumByKind = (groups: typeof t8Base.groups, id: string): number =>
        groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
      const splitAdjusted = (groups: typeof t8Base.groups): number =>
        sumCount(groups) + sumByKind(groups, 'fissure-husk') * 3;
      const rangedCount = (groups: typeof t8Base.groups): number =>
        sumByKind(groups, 'ember-spitter') + sumByKind(groups, 'scorch-hexer');

      expect(sumCount(t8Base.groups)).toBe(101);
      expect(splitAdjusted(t8Base.groups)).toBe(122);
      expect(rangedCount(t8Base.groups)).toBe(10);

      expect(sumCount(t8Resolved)).toBe(97);
      expect(splitAdjusted(t8Resolved)).toBe(118);
      expect(rangedCount(t8Resolved)).toBe(10);

      // Zero unreduced remainder across all reduced species
      expect(sumByKind(t8Resolved, 'slag-carapace')).toBe(
        sumByKind(t8Base.groups, 'slag-carapace') - 2,
      );
      expect(sumByKind(t8Resolved, 'ember-spitter')).toBe(
        sumByKind(t8Base.groups, 'ember-spitter') - 2,
      );
      expect(sumByKind(t8Resolved, 'ash-dragger')).toBe(
        sumByKind(t8Base.groups, 'ash-dragger') - 6,
      );
      expect(sumByKind(t8Resolved, 'slag-aegis')).toBe(2);
      expect(sumByKind(t8Resolved, 'ash-warder')).toBe(2);
      expect(sumByKind(t8Resolved, 'scorch-hexer')).toBe(2);

      // Partial Yield-to-SSOT on real T8: base already includes slag-aegis + scorch-hexer -> injects ONLY ash-warder
      const partialT8Base = [
        ...t8Base.groups,
        { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.2 },
        { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 1.4, intervalSec: 1.8 },
      ] as const;
      const partialT8Resolved = resolveExpansionTideSpawnGroups(8, partialT8Base);
      expect(partialT8Resolved).not.toBe(partialT8Base);
      expect(partialT8Resolved.filter((g) => g.ashlingId === 'slag-aegis')).toHaveLength(1);
      expect(partialT8Resolved.filter((g) => g.ashlingId === 'scorch-hexer')).toHaveLength(1);
      expect(sumByKind(partialT8Resolved, 'ash-warder')).toBe(2);
      // 2/6 proportional Hamilton Largest-Remainder scaling: targetTotal = round(10*2/6) = 3
      // (slag-carapace -1, ember-spitter -0, ash-dragger -2; sum = 3, zero unit-key over-deduction)
      expect(sumByKind(partialT8Resolved, 'slag-carapace')).toBe(
        sumByKind(t8Base.groups, 'slag-carapace') - 1,
      );
      expect(sumByKind(partialT8Resolved, 'ember-spitter')).toBe(
        sumByKind(t8Base.groups, 'ember-spitter'),
      );
      expect(sumByKind(partialT8Resolved, 'ash-dragger')).toBe(
        sumByKind(t8Base.groups, 'ash-dragger') - 2,
      );

      // Full Yield-to-SSOT on real T8: base already includes all 3 -> returns baseGroups by exact reference identity
      const fullT8Base = [
        ...partialT8Base,
        { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.0, intervalSec: 4.4 },
      ] as const;
      expect(resolveExpansionTideSpawnGroups(8, fullT8Base)).toBe(fullT8Base);
    });

    it('18.2 Gameplay feel shift & Bulwark Aura invariants: killing #9 ash-warder first slashes ally shots/TTK, non-stacking max 32% DR, zero self/Boss/offscreen buff', () => {
      const warderSpec = makeDataAsherSpec('ash-warder', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const ashrainOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);

      const measureShotsToKillDragger = (withWarder: boolean): { shots: number; firstHitDmg: number } => {
        const groups: TideConfig['groups'] = [
          {
            spec: { ...draggerSpec, maxHp: 120 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [230],
          },
          ...(withWarder
            ? [
                {
                  spec: warderSpec,
                  count: 1,
                  spawnIntervalTicks: 1,
                  startDelayTicks: 0,
                  laneX: [290],
                },
              ]
            : []),
        ];
        const st = createSimState(18201, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 5000,
          baseArmorShred: ashrainOpts.baseArmorShred,
          turretSpec: makePrecisionTurret({
            ...ashrainOpts.turretSpec,
            damage: 18,
            pierce: 1,
            fireRate: 10,
            heatPerShot: 0,
            spreadRad: 0,
            heatSpreadRad: 0,
            critChance: 0,
          }),
          tideProvider: makeSoloTide(groups, 8),
        });
        stepSim(st, { aimX: 230, aimY: 360, holdFire: false });
        const ally = st.ashers.find((a) => a.kind === 'ash-dragger')!;
        ally.x = 230;
        ally.y = 360;
        ally.hp = 120;
        ally.maxHp = 120;
        const w = st.ashers.find((a) => a.kind === 'ash-warder');
        if (w !== undefined) {
          w.x = 290; // 60px <= 101.25px aura radius
          w.y = 360;
        }

        let shots = 0;
        let firstHitDmg = 0;
        for (let t = 0; t < 300; t += 1) {
          const evs = stepSim(st, { aimX: ally.x, aimY: ally.y, holdFire: true });
          for (const ev of evs) {
            if (ev.type === 'hit' && ev.targetId === ally.id) {
              shots += 1;
              if (firstHitDmg === 0) {
                firstHitDmg = ev.damage;
              }
            }
          }
          if (!st.ashers.some((a) => a.id === ally.id)) {
            break;
          }
        }
        return { shots, firstHitDmg };
      };

      const shielded = measureShotsToKillDragger(true);
      const unshielded = measureShotsToKillDragger(false);
      // 18 * (1 - 0.32) = 12.24 -> 10 shots vs 18.0 -> 7 shots
      expect(shielded.firstHitDmg).toBeCloseTo(18 * 0.68, 2);
      expect(unshielded.firstHitDmg).toBeCloseTo(18, 2);
      expect(shielded.shots).toBe(10);
      expect(unshielded.shots).toBe(7);
      expect(shielded.shots).toBeGreaterThan(unshielded.shots);

      // Killing ash-warder mid-fight immediately drops aura DR on the next hit to surviving ally
      const collapseState = createSimState(18202, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 20, pierce: 1, fireRate: 15 }),
        tideProvider: makeSoloTide(
          [
            {
              spec: { ...draggerSpec, maxHp: 500 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [210],
            },
            {
              spec: warderSpec,
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [275],
            },
          ],
          8,
        ),
      });
      stepSim(collapseState, { aimX: 210, aimY: 360, holdFire: false });
      const cAlly = collapseState.ashers.find((a) => a.kind === 'ash-dragger')!;
      const cWarder = collapseState.ashers.find((a) => a.kind === 'ash-warder')!;
      cAlly.x = 210;
      cAlly.y = 360;
      cWarder.x = 275; // 65px away
      cWarder.y = 360;

      // Hit ally while warder is alive -> 20 * 0.68 = 13.6
      let hitWhileProtected = 0;
      for (let t = 0; t < 30 && hitWhileProtected === 0; t += 1) {
        const evs = stepSim(collapseState, { aimX: cAlly.x, aimY: cAlly.y, holdFire: true });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === cAlly.id);
        if (hit !== undefined) {
          hitWhileProtected = hit.damage;
        }
      }
      expect(hitWhileProtected).toBeCloseTo(13.6, 2);

      // Kill warder first (strip shield/hp low and shoot warder)
      cWarder.shield = 0;
      cWarder.hp = 10;
      let warderDead = false;
      for (let t = 0; t < 30 && !warderDead; t += 1) {
        stepSim(collapseState, { aimX: cWarder.x, aimY: cWarder.y, holdFire: true });
        warderDead = !collapseState.ashers.some((a) => a.id === cWarder.id);
      }
      expect(warderDead).toBe(true);

      // Next hit on ally immediately deals full 20.0 unmitigated damage!
      let hitAfterCollapse = 0;
      for (let t = 0; t < 30 && hitAfterCollapse === 0; t += 1) {
        const evs = stepSim(collapseState, { aimX: cAlly.x, aimY: cAlly.y, holdFire: true });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === cAlly.id);
        if (hit !== undefined) {
          hitAfterCollapse = hit.damage;
        }
      }
      expect(hitAfterCollapse).toBeCloseTo(20, 2);

      // Non-stacking max 32% DR (2 overlapping warders), zero self-buff, zero Boss buff, offscreen TOP_ENGAGE_Y guard
      const invState = createSimState(18203, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 50, pierce: 1, fireRate: 20 }),
        tideProvider: makeSoloTide(
          [
            {
              spec: { ...draggerSpec, maxHp: 500 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270],
            },
            {
              spec: warderSpec,
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [215, 325],
            },
            {
              spec: makeWardenSpec(5),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270],
            },
          ],
          8,
        ),
      });
      for (let t = 0; t < 4; t += 1) {
        stepSim(invState, { aimX: 270, aimY: 360, holdFire: false });
      }
      const invAlly = invState.ashers.find((a) => a.kind === 'ash-dragger')!;
      const invWarders = invState.ashers.filter((a) => a.kind === 'ash-warder');
      const invBoss = invState.ashers.find((a) => a.isBoss)!;
      expect(invWarders).toHaveLength(2);
      const wA = invWarders[0]!;
      const wB = invWarders[1]!;

      // Place both warders within 55px of ally (non-stacking -> STILL exact 32% DR: 50 * 0.68 = 34)
      invAlly.x = 270;
      invAlly.y = 380;
      wA.x = 215;
      wA.y = 380;
      wB.x = 325;
      wB.y = 380;
      invBoss.x = 420;
      invBoss.y = 220;
      invBoss.entranceComplete = true;
      invBoss.shield = 0;
      invBoss.escortAuraRadius = 0;
      invBoss.escortDamageReduction = 0;

      const shootOnce = (target: Asher): number => {
        invState.turret.fireCooldown = 0;
        invState.projectiles = [];
        for (let t = 0; t < 25; t += 1) {
          const evs = stepSim(invState, { aimX: target.x, aimY: target.y, holdFire: t === 0 });
          const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === target.id);
          if (hit !== undefined) {
            return hit.damage;
          }
        }
        return -1;
      };

      expect(shootOnce(invAlly)).toBeCloseTo(50 * 0.68, 2);

      // Move wB far away (> 101.25px): solo wA gets ZERO self-DR (strip shield -> full 50 dmg!)
      wA.shield = 0;
      wA.hp = 500;
      wA.maxHp = 500;
      wB.x = 460;
      wB.y = 380;
      expect(shootOnce(wA)).toBeCloseTo(50, 2);

      // Boss right next to wA receives ZERO DR from ash-warder (full 50 dmg!)
      invBoss.x = wA.x + 40;
      invBoss.y = wA.y;
      invBoss.shield = 0;
      invBoss.armor = 0;
      invBoss.hp = 2000;
      invBoss.maxHp = 2000;
      expect(shootOnce(invBoss)).toBeCloseTo(50, 2);

      // Offscreen guard: move BOTH warders well above engage line (staying y + radius <= TOP_ENGAGE_Y during bullet flight) -> ZERO DR on ally
      wA.x = invAlly.x;
      wA.y = TOP_ENGAGE_Y - wA.radius - 20;
      wB.x = invAlly.x;
      wB.y = TOP_ENGAGE_Y - wB.radius - 25;
      invAlly.y = TOP_ENGAGE_Y + 20;
      expect(shootOnce(invAlly)).toBeCloseTo(50, 2);
    });

    it('18.3 Visuals & AshlingAuraCollapsePool: 8-vert convex CW diamond hull, dual-layer teal hex field, detail overlay (<=34 tris, y>=cy-0.72r), WCAG/monotonicity, clipping, 6-slot collapse pool & scene lifecycle', () => {
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const warderSnap = { kind: 'ash-warder', shield: 48, maxShield: 48, hp: 72, maxHp: 72 };
      const aegisSnap = { kind: 'slag-aegis', shield: 155, maxShield: 155, hp: 42, maxHp: 42 };
      const aegisBrokenSnap = { kind: 'slag-aegis', shield: 0, maxShield: 155, hp: 42, maxHp: 42 };

      // A. 8-vert strictly convex CW diamond beacon-altar hull distinct from #3 slag-carapace & #7 slag-aegis
      const out = new Float64Array(32);
      for (const stride of [-2.5, 0, 2.5]) {
        const count = writeExpansionAshlingHullVerts(warderSnap, 270, 360, 20, stride, out);
        expect(count).toBe(8);
        for (let i = 0; i < count; i += 1) {
          const ax = out[i * 2]!;
          const ay = out[i * 2 + 1]!;
          const bx = out[((i + 1) % count) * 2]!;
          const by = out[((i + 1) % count) * 2 + 1]!;
          const cxp = out[((i + 2) % count) * 2]!;
          const cyp = out[((i + 2) % count) * 2 + 1]!;
          const cross = (bx - ax) * (cyp - by) - (by - ay) * (cxp - bx);
          expect(cross, `vertex ${i} stride=${stride} must be strictly convex CW`).toBeGreaterThan(0);
        }
      }
      // NaN / non-positive radius guard
      expect(writeExpansionAshlingHullVerts(warderSnap, Number.NaN, 360, 20, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(warderSnap, 270, 360, 0, 0, out)).toBe(0);
      // Distinct vertex count/shape vs slag-aegis shielded (6 verts) & slag-aegis unshielded (narrower 8 verts)
      const aegisShieldedOut = new Float64Array(32);
      const aegisBrokenOut = new Float64Array(32);
      expect(writeExpansionAshlingHullVerts(aegisSnap, 270, 360, 20, 0, aegisShieldedOut)).toBe(6);
      expect(writeExpansionAshlingHullVerts(aegisBrokenSnap, 270, 360, 20, 0, aegisBrokenOut)).toBe(8);
      writeExpansionAshlingHullVerts(warderSnap, 270, 360, 20, 0, out);
      // Ash-warder is broader (1.88r vs 1.44r broken aegis) and has taller pointed diamond prow (+1.12r vs +0.92r)
      expect(out[4]! - out[12]!).toBeCloseTo(20 * 1.88, 3);
      expect(aegisBrokenOut[4]! - aegisBrokenOut[12]!).toBeCloseTo(20 * 1.44, 3);
      expect(out[9]!).toBeGreaterThan(aegisBrokenOut[9]! + 3);
      // Distinct from #3 slag-carapace (which has flat top at y=cy-0.92r across ±0.72r, vs ash-warder peaked crown (cx, cy-0.94r))
      expect(out[0]).toBeCloseTo(270, 3);
      expect(out[1]).toBeCloseTo(360 - 20 * 0.94, 3);

      // B. drawAshWarderBulwarkField: 4 layers, alpha <= 0.14 disc, WCAG >= 3.0:1, monotonic 0/25/50/100%, Flash-OFF steady, clipped at all 4 walls, NaN-safe
      expect(ASH_WARDER_AURA_PULSE_HZ).toBeLessThan(2.0);
      expect(ASH_WARDER_AURA_MAX_FILL_ALPHA).toBe(0.14);
      const auraR = 101.25;
      const gfx = new RecordingWebGLGraphics();
      const levels: ReadonlyArray<readonly [boolean, number]> = [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ];
      const discAlphas: number[] = [];
      const ringLums: number[] = [];
      const hexLums: number[] = [];
      const diamondLums: number[] = [];

      for (const [fOn, fInt] of levels) {
        gfx.clear();
        drawAshWarderBulwarkField(gfx, 270, 360, auraR, fOn, fInt, 185, clipBounds);
        expect(gfx.strokePathCount).toBe(0);
        // 24 soft disc + 32 outer ring (16-seg) + 12 hex lattice + 12 vertex diamonds = 80 tris
        expect(gfx.triangles.length).toBe(80);

        const softDiscTris = gfx.triangles.filter((t) => t.alpha > 0.01 && t.alpha <= 0.141);
        expect(softDiscTris.length).toBe(24);
        for (const dt of softDiscTris) {
          expect(dt.alpha).toBeLessThanOrEqual(ASH_WARDER_AURA_MAX_FILL_ALPHA + 1e-6);
        }
        discAlphas.push(softDiscTris[0]!.alpha);

        const nonDiscTris = gfx.triangles.filter((t) => t.alpha >= 0.6);
        expect(nonDiscTris.length).toBe(56);
        for (const nt of nonDiscTris) {
          expect(
            contrastRatioHex(nt.color, nt.alpha, ASPHALT_HEX),
            `bulwark field color=0x${nt.color.toString(16)} alpha=${nt.alpha} must pass WCAG >= 3.0`,
          ).toBeGreaterThanOrEqual(3.0);
        }

        // Outer ring (32 tris) + 6 vertex diamonds (12 tris) = 44 ringTris at radial distance ~auraR
        const ringTris = nonDiscTris.filter((t) => {
          const mx = (t.x0 + t.x1 + t.x2) / 3;
          const my = (t.y0 + t.y1 + t.y2) / 3;
          return Math.abs(Math.hypot(mx - 270, my - 360) - auraR) < 4;
        });
        expect(ringTris.length).toBe(44);

        // Inscribed 6-hex lattice (12 tris) sits inside the circle around ~0.87..0.93 auraR
        const hexTris = nonDiscTris.filter((t) => {
          const mx = (t.x0 + t.x1 + t.x2) / 3;
          const my = (t.y0 + t.y1 + t.y2) / 3;
          const d = Math.hypot(mx - 270, my - 360);
          return d < auraR - 4 && d > auraR * 0.7;
        });
        expect(hexTris.length).toBe(12);

        const outerRingOnly = gfx.triangles.slice(24, 56);
        const vertexDiamondOnly = gfx.triangles.slice(68, 80);
        ringLums.push(
          Math.max(...outerRingOnly.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
        );
        hexLums.push(
          Math.max(...hexTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
        );
        diamondLums.push(
          Math.max(
            ...vertexDiamondOnly.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))),
          ),
        );
      }

      for (const series of [discAlphas, ringLums, hexLums, diamondLums]) {
        expect(series[0]!).toBeLessThan(series[series.length - 1]!);
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!).toBeGreaterThanOrEqual(series[i - 1]! - 1e-6);
        }
      }

      // Flash-OFF strict time-invariance
      gfx.clear();
      drawAshWarderBulwarkField(gfx, 270, 360, auraR, false, 0, 0, clipBounds);
      const offT0 = gfx.triangles.map((t) => `${t.color}:${t.alpha.toFixed(4)}`);
      gfx.clear();
      drawAshWarderBulwarkField(gfx, 270, 360, auraR, false, 0, 185, clipBounds);
      const offT185 = gfx.triangles.map((t) => `${t.color}:${t.alpha.toFixed(4)}`);
      expect(offT185).toEqual(offT0);

      // Highway wall clipping at all 4 walls
      for (const [wx, wy] of [
        [ROAD_LEFT + 8, 360],
        [ROAD_RIGHT - 8, 360],
        [270, TOP_ENGAGE_Y + 8],
        [270, DEFENSE_LINE_Y - 8],
      ] as const) {
        gfx.clear();
        drawAshWarderBulwarkField(gfx, wx, wy, auraR, true, 1, 185, clipBounds);
        expect(gfx.strokePathCount).toBe(0);
        expect(gfx.triangles.length).toBeGreaterThan(0);
        for (const tri of gfx.triangles) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
      }

      // NaN / invalid input guards
      gfx.clear();
      drawAshWarderBulwarkField(gfx, Number.NaN, 360, auraR, true, 1, 185, clipBounds);
      drawAshWarderBulwarkField(gfx, 270, 360, -10, true, 1, 185, clipBounds);
      drawAshWarderBulwarkField(gfx, 270, 360, auraR, true, 1, 185, {
        minX: ROAD_RIGHT,
        maxX: ROAD_LEFT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      });
      expect(gfx.triangles).toHaveLength(0);

      // C. drawAshWarderDetailOverlay: <= 34 tris, all verts y >= cy - 0.72r, twin wings ±1.22..1.28r, clipped visors, steady Flash-OFF, monotonic
      const HULL_HEX = 0x243442;
      for (const testR of [10, 17, 20]) {
        for (const stride of [-1.8, 0, 1.8]) {
          gfx.clear();
          drawAshWarderDetailOverlay(gfx, warderSnap, 270, 360, testR, stride, true, 1, 185, clipBounds);
          expect(gfx.strokePathCount).toBe(0);
          expect(gfx.triangles.length).toBeLessThanOrEqual(34);
          expect(gfx.triangles.length).toBe(28);
          expect(gfx.rects.length).toBe(4);
          const minYLimit = 360 - 0.72 * testR - 1e-6;
          for (const tri of gfx.triangles) {
            for (const y of [tri.y0, tri.y1, tri.y2]) {
              expect(y, `overlay vertex y=${y} must stay >= cy - 0.72r (${minYLimit})`).toBeGreaterThanOrEqual(
                minYLimit,
              );
            }
          }
          const maxWingDx = Math.max(
            ...gfx.triangles.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]),
          );
          expect(maxWingDx).toBeGreaterThanOrEqual(testR * 1.22 - 1e-3);
          expect(maxWingDx).toBeLessThanOrEqual(testR * 1.45);
        }
      }

      const crystalLums: number[] = [];
      const visorLums: number[] = [];
      for (const [fOn, fInt] of levels) {
        gfx.clear();
        drawAshWarderDetailOverlay(gfx, warderSnap, 270, 360, 20, 0, fOn, fInt, 185, clipBounds);
        const brightTris = gfx.triangles.filter(
          (t) => t.color !== 0x16222d && t.color !== HULL_HEX,
        );
        expect(brightTris.length).toBeGreaterThanOrEqual(16);
        for (const bt of brightTris) {
          expect(contrastRatioHex(bt.color, bt.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(contrastRatioHex(bt.color, bt.alpha, HULL_HEX)).toBeGreaterThanOrEqual(3.0);
        }
        for (const rc of gfx.rects) {
          expect(contrastRatioHex(rc.color, rc.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(contrastRatioHex(rc.color, rc.alpha, HULL_HEX)).toBeGreaterThanOrEqual(3.0);
        }
        crystalLums.push(
          Math.max(...brightTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
        );
        visorLums.push(
          Math.max(...gfx.rects.map((rc) => hexRelLum(blendOverBg(rc.color, rc.alpha, ASPHALT_HEX)))),
        );
      }
      for (const series of [crystalLums, visorLums]) {
        expect(series[0]!).toBeLessThan(series[series.length - 1]!);
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!).toBeGreaterThanOrEqual(series[i - 1]! - 1e-6);
        }
      }

      // Flash-OFF steady time-invariance for detail overlay
      gfx.clear();
      drawAshWarderDetailOverlay(gfx, warderSnap, 270, 360, 20, 0, false, 0, 0, clipBounds);
      const ovOff0 = gfx.triangles.map((t) => `${t.x0.toFixed(2)},${t.y0.toFixed(2)}:${t.color}:${t.alpha.toFixed(4)}`);
      gfx.clear();
      drawAshWarderDetailOverlay(gfx, warderSnap, 270, 360, 20, 0, false, 0, 185, clipBounds);
      const ovOff185 = gfx.triangles.map((t) => `${t.x0.toFixed(2)},${t.y0.toFixed(2)}:${t.color}:${t.alpha.toFixed(4)}`);
      expect(ovOff185).toEqual(ovOff0);

      // D. AshlingAuraCollapsePool: 6-slot cap + oldest eviction, inward collapse, clipping, WCAG/monotonicity
      expect(MAX_AURA_COLLAPSE_BURSTS).toBe(6);
      expect(AURA_COLLAPSE_LIFE_MS).toBe(280);
      const pool = new AshlingAuraCollapsePool();
      expect(pool.isActive()).toBe(false);
      // NaN / <=0 guards
      pool.triggerAuraCollapse(Number.NaN, 360, 100);
      pool.triggerAuraCollapse(270, 360, 0);
      expect(pool.getActiveCount()).toBe(0);

      // Fill all 6 slots with staggered ages, then trigger a 7th -> evicts oldest (slot 0)
      for (let i = 0; i < MAX_AURA_COLLAPSE_BURSTS; i += 1) {
        pool.triggerAuraCollapse(120 + i * 50, 300, 101.25);
        pool.update(20);
      }
      expect(pool.getActiveCount()).toBe(6);
      pool.triggerAuraCollapse(440, 400, 101.25);
      expect(pool.getActiveCount()).toBe(6);

      // Single burst inward radius collapse (1.0 -> 0.25) + WCAG/monotonicity + highway clipping
      pool.reset();
      expect(pool.getActiveCount()).toBe(0);
      pool.triggerAuraCollapse(270, 360, 101.25);
      const collapseLums: number[] = [];
      for (const [fOn, fInt] of levels) {
        gfx.clear();
        pool.draw(gfx, fOn, fInt, clipBounds);
        expect(gfx.strokePathCount).toBe(0);
        // 12 hex ring tris + 12 shard tris = 24 tris
        expect(gfx.triangles.length).toBe(24);
        for (const tri of gfx.triangles) {
          expect(contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        }
        collapseLums.push(
          Math.max(...gfx.triangles.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
        );
      }
      expect(collapseLums[0]!).toBeLessThan(collapseLums[collapseLums.length - 1]!);
      for (let i = 1; i < collapseLums.length; i += 1) {
        expect(collapseLums[i]!).toBeGreaterThanOrEqual(collapseLums[i - 1]! - 1e-6);
      }
      // Measure radial spread at t=0 vs t=140ms (must strictly collapse inward!)
      gfx.clear();
      pool.draw(gfx, true, 1, clipBounds);
      const maxDistT0 = Math.max(
        ...gfx.triangles.map((t) => Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 360)),
      );
      pool.update(140);
      gfx.clear();
      pool.draw(gfx, true, 1, clipBounds);
      const maxDistMid = Math.max(
        ...gfx.triangles.map((t) => Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 360)),
      );
      expect(maxDistMid).toBeLessThan(maxDistT0 * 0.65);

      // Edge clipping on collapse pool
      pool.reset();
      pool.triggerAuraCollapse(ROAD_LEFT + 6, TOP_ENGAGE_Y + 6, 101.25);
      gfx.clear();
      pool.draw(gfx, true, 1, clipBounds);
      expect(gfx.strokePathCount).toBe(0);
      expect(gfx.triangles.length).toBeGreaterThan(0);
      for (const tri of gfx.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
      // Expires cleanly after AURA_COLLAPSE_LIFE_MS
      pool.update(AURA_COLLAPSE_LIFE_MS);
      expect(pool.isActive()).toBe(false);
      expect(pool.getActiveCount()).toBe(0);

      // E. AshtideScene integration: triggers collapse on engaged warder kill, skips offscreen kill, resets cleanly on upgrade/run_end/startNewRun/shutdown
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.worldGfx = new RecordingWebGLGraphics();
      s.fxGfx = new RecordingWebGLGraphics();
      s.hudGfx = new RecordingWebGLGraphics();

      const warderSpec = makeDataAsherSpec('ash-warder', 1);
      const bystanderSpec = makeDataAsherSpec('ash-dragger', 1);
      s.sim = createSimState(18301, {
        totalTides: 2,
        enableUpgrades: false,
        turretSpec: makePrecisionTurret({ damage: 500, pierce: 1 }),
        tideProvider: makeSoloTide(
          [
            { spec: warderSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            { spec: bystanderSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [ROAD_LEFT + 60] },
          ],
          8,
        ),
      });
      scene.update(16, FIXED_DT_MS);
      const liveWarder = s.sim.ashers.find((a) => a.kind === 'ash-warder')!;
      expect(liveWarder).toBeDefined();
      liveWarder.y = 320;
      s.aimX = liveWarder.x;
      s.aimY = liveWarder.y;
      s.pointerDownLeft = true;

      let triggeredCollapse = false;
      for (let step = 0; step < 12; step += 1) {
        scene.update(60 + step * 17, FIXED_DT_MS);
        if (s.ashlingAuraCollapsePool.getActiveCount() > 0) {
          triggeredCollapse = true;
          break;
        }
      }
      expect(triggeredCollapse).toBe(true);
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(1);

      // Draw FX layer: zero strokePath & clipped
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(24);
      expect(
        s.fxGfx.triangles.some(
          (t) =>
            t.color === ASH_WARDER_FLASH_TEAL_HEX ||
            t.color === ASH_WARDER_FLASH_CREST_HEX ||
            t.color === ASH_WARDER_STEADY_TEAL_HEX ||
            t.color === ASH_WARDER_STEADY_CREST_HEX,
        ),
      ).toBe(true);

      // Offscreen kill (y + radius <= TOP_ENGAGE_Y) must NOT trigger a collapse burst
      s.ashlingAuraCollapsePool.reset();
      s.sim.ashers = [
        {
          id: 18399,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: TOP_ENGAGE_Y - 25,
          vx: 0,
          vy: 28.5,
          speed: 28.5,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        },
      ];
      s.capturePreStepAsherSnapshots();
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 20,
          targetId: 18399,
          kind: 'ash-warder',
          x: 270,
          y: TOP_ENGAGE_Y - 25,
          radius: 20,
          angle: 0,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 26,
        },
      ]);
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(0);

      // Lifecycle resets: enterUpgradePhase (tide clear -> upgrade), run_end, startNewRun, shutdown
      s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 320, 101.25);
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(1);
      s.enterUpgradePhase();
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(0);

      s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 320, 101.25);
      s.consumeSimEvents([
        { type: 'run_end', tick: 99, outcome: 'victory', tide: 8, kills: 97, scrap: 500 },
      ]);
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(0);

      s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 320, 101.25);
      s.startNewRun(18302);
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(0);

      s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 320, 101.25);
      s.events.emit('shutdown');
      expect(s.ashlingAuraCollapsePool.getActiveCount()).toBe(0);
    });

    it('18.4 ?tide=8 deterministic twin replay + JSON round-trip, T8 crowd separation, and AshtideScene T8 Debut Banner lifecycle', () => {
      // A. ?tide=8 deterministic twin replay + JSON round-trip
      const runTide8Replay = (seed: number) => {
        const state = createSimState(seed, {
          startTide: 8,
          totalTides: 8,
          enableUpgrades: false,
          maxHp: 5000,
        });
        const hashes: string[] = [];
        let sawAshWarder = false;
        let sawSlagAegis = false;
        let sawScorchHexer = false;

        for (let t = 0; t < 420 && state.phase === 'combat'; t += 1) {
          const target = state.ashers
            .filter((a) => a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          stepSim(state, {
            aimX: target?.x ?? TURRET_X,
            aimY: target?.y ?? 260,
            holdFire: target !== undefined && t % 6 !== 0,
          });
          for (const a of state.ashers) {
            if (a.kind === 'ash-warder') sawAshWarder = true;
            if (a.kind === 'slag-aegis') sawSlagAegis = true;
            if (a.kind === 'scorch-hexer') sawScorchHexer = true;
          }
          hashes.push(hashSimState(state));
        }
        const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(roundTripped)).toBe(hashSimState(state));
        return { hashes, sawAshWarder, sawSlagAegis, sawScorchHexer };
      };

      const runA = runTide8Replay(20261202);
      const runB = runTide8Replay(20261202);
      expect(runA.sawAshWarder).toBe(true);
      expect(runA.sawSlagAegis).toBe(true);
      expect(runA.sawScorchHexer).toBe(true);
      expect(runA.hashes).toEqual(runB.hashes);

      // B. Tide 8 crowd-separation invariant (0 crushed pairs < 0.55 sumR, 0 >=3s stalls)
      const sepState = createSimState(20261202, {
        startTide: 8,
        totalTides: 8,
        enableUpgrades: false,
        maxHp: 5000,
      });
      const engagedSinceTick = new Map<number, number>();
      const lastProgressY = new Map<number, { y: number; tick: number }>();
      let crushedCount = 0;
      let stalledCount = 0;
      let sawWarderOnHighway = false;

      for (let tick = 1; tick <= 900 && sepState.phase === 'combat'; tick += 1) {
        stepSim(sepState, { aimX: TURRET_X, aimY: 260, holdFire: false });
        const active = sepState.ashers.filter(
          (a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6,
        );
        for (const a of active) {
          if (a.kind === 'ash-warder') {
            sawWarderOnHighway = true;
          }
          if (a.vy <= 0) {
            continue;
          }
          if (!engagedSinceTick.has(a.id)) {
            engagedSinceTick.set(a.id, tick);
            lastProgressY.set(a.id, { y: a.y, tick });
          } else {
            const prev = lastProgressY.get(a.id)!;
            if (a.y - prev.y >= 1.0) {
              lastProgressY.set(a.id, { y: a.y, tick });
            } else if (tick - prev.tick >= 180) {
              stalledCount += 1;
            }
          }
        }
        for (let i = 0; i < active.length; i += 1) {
          const a = active[i]!;
          if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
          for (let j = i + 1; j < active.length; j += 1) {
            const b = active[j]!;
            if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
            if (Math.hypot(a.x - b.x, a.y - b.y) < 0.55 * (a.radius + b.radius)) {
              crushedCount += 1;
            }
          }
        }
      }
      expect(sawWarderOnHighway).toBe(true);
      expect(crushedCount).toBe(0);
      expect(stalledCount).toBe(0);

      // C. AshtideScene ?tide=8 Debut Banner arrival & lifecycle
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?tide=8&seed=20261202' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const t8Scene = new AshtideScene();
      t8Scene.create();
      const s8 = t8Scene as unknown as SceneProbe;
      s8.worldGfx = new RecordingWebGLGraphics();
      s8.fxGfx = new RecordingWebGLGraphics();
      s8.hudGfx = new RecordingWebGLGraphics();

      expect(s8.sim.tide).toBe(8);
      expect(s8.ashlingDebutBanner.getViewState().active).toBe(false);
      // Hold cooling (right-click) so hands-free auto-fire does not snipe ash-warder #1 before it clears ASHLING_DEBUT_CLEAR_Y
      s8.pointerDownRight = true;

      let t8EmergedTick = -1;
      let firstWarderY = Number.NEGATIVE_INFINITY;
      for (let tick = 1; tick <= 600; tick += 1) {
        t8Scene.update(tick * 17, FIXED_DT_MS);
        const warder = s8.sim.ashers
          .filter((a) => a.kind === 'ash-warder' && a.hp > 0)
          .sort((a, b) => b.y - a.y)[0];
        const active = s8.ashlingDebutBanner.getViewState().active;
        if (
          warder === undefined ||
          warder.y - warder.radius < ASHLING_DEBUT_CLEAR_Y ||
          s8.bannerTimerMs > 0
        ) {
          expect(active).toBe(false);
        } else {
          expect(active).toBe(true);
          t8EmergedTick = tick;
          firstWarderY = warder.y;
          break;
        }
      }
      expect(t8EmergedTick).toBeGreaterThan(100);
      expect(firstWarderY - 20).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
      expect(s8.ashlingDebutTitleLabel.visible).toBe(true);
      expect(s8.ashlingDebutTitleLabel.text).toBe('新灰者登场 · 灰幕护卫');
      expect(s8.ashlingDebutCueLabel.text).toBe('展开群体护幕令队友减伤32% · 先点杀拆核');
      const view = s8.ashlingDebutBanner.getViewState();
      expect(view.accentHex).toBe(0x2dd4bf);
      expect(view.steadyAccentHex).toBe(0x38a89d);

      // Dismiss cleanly on tide_clear and reset cleanly on shutdown
      s8.consumeSimEvents([{ type: 'tide_clear', tick: t8EmergedTick + 1, tide: 8 }]);
      expect(s8.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(s8.ashlingDebutTitleLabel.visible).toBe(false);
      s8.events.emit('shutdown');
    });
  });

  describe('Commit 11: Comprehensive 5-Class Audit Closure (#19.1-#19.8)', () => {
    it('19.1 [P0 Cat 4] separateMovingAshers closes Bug 1A (tookLocalGap reset on sepPass>=1) and Bug 1B (cLen===1 & Step 2 mutual-pin arch jam on Tide 8 seed=16 & seed=2)', () => {
      // Part A: 5-entity Bug 1A action-at-a-distance repro
      // Two halted ember-spitters at (366, 325) & (405, 325) form a passable local gap at x=385.5.
      // One ash-dragger at (385.5, 321.3) (vy=30) enters the gap; two UNRELATED overlapping draggers
      // at (100, 200) & (100, 201) trigger sepPass >= 1. The gap dragger MUST STILL advance deltaY > 0.3!
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const bug1aState = createSimState(19101, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        tideProvider: makeSoloTide(
          [
            {
              spec: spitterSpec,
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [366, 405],
            },
            {
              spec: { ...draggerSpec, speed: 30 },
              count: 3,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [385.5, 100, 100],
            },
          ],
          8,
        ),
      });
      for (let t = 0; t < 4; t += 1) {
        stepSim(bug1aState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const spitters = bug1aState.ashers.filter((a) => a.kind === 'ember-spitter');
      const draggers = bug1aState.ashers.filter((a) => a.kind === 'ash-dragger');
      expect(spitters).toHaveLength(2);
      expect(draggers).toHaveLength(3);

      const sp0 = spitters[0]!;
      const sp1 = spitters[1]!;
      sp0.x = 366;
      sp0.y = 325;
      sp0.vx = 0;
      sp0.vy = 0;
      sp0.stopRange = DEFENSE_LINE_Y - 325;
      sp0.rangedCooldownTicks = 999;

      sp1.x = 405;
      sp1.y = 325;
      sp1.vx = 0;
      sp1.vy = 0;
      sp1.stopRange = DEFENSE_LINE_Y - 325;
      sp1.rangedCooldownTicks = 999;

      const gapDragger = draggers[0]!;
      gapDragger.x = 385.5;
      gapDragger.y = 321.3;
      gapDragger.vx = 0;
      gapDragger.vy = 30;
      gapDragger.speed = 30;

      const farA = draggers[1]!;
      const farB = draggers[2]!;
      farA.x = 100;
      farA.y = 200;
      farA.vx = 0;
      farA.vy = 30;
      farA.speed = 30;
      farB.x = 100;
      farB.y = 201;
      farB.vx = 0;
      farB.vy = 30;
      farB.speed = 30;

      const preGapY = gapDragger.y;
      stepSim(bug1aState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(gapDragger.y - preGapY).toBeGreaterThan(0.3);

      // Part B: Natural Tide 8 seed=16 and seed=2 (1600 ticks, holdFire: false)
      // ZERO movers permanently frozen >= 360 ticks, ZERO crushed pairs < 0.55 sumR,
      // and on seed=16 every engaged #9 ash-warder marches cleanly past y=325!
      for (const seed of [16, 2] as const) {
        const st = createSimState(seed, {
          startTide: 8,
          totalTides: 8,
          enableUpgrades: false,
          maxHp: 50000,
        });
        const engagedSinceTick = new Map<number, number>();
        const lastProgress = new Map<number, { y: number; tick: number }>();
        const frozenIds = new Map<number, { kind: string; y: number; stalledTicks: number }>();
        const warderMaxY = new Map<number, number>();
        let crushedPairs = 0;

        for (let tick = 1; tick <= 1600 && st.phase === 'combat'; tick += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: false });
          const active = st.ashers.filter(
            (a) => a.hp > 0 && a.y > 104 && a.y < DEFENSE_LINE_Y - a.radius - 6,
          );
          for (const a of active) {
            if (a.kind === 'ash-warder') {
              const prevMax = warderMaxY.get(a.id) ?? Number.NEGATIVE_INFINITY;
              if (a.y > prevMax) {
                warderMaxY.set(a.id, a.y);
              }
            }
            if (a.vy <= 0) {
              continue;
            }
            if (!engagedSinceTick.has(a.id)) {
              engagedSinceTick.set(a.id, tick);
              lastProgress.set(a.id, { y: a.y, tick });
            } else {
              const prev = lastProgress.get(a.id)!;
              if (a.y - prev.y >= 1.0) {
                lastProgress.set(a.id, { y: a.y, tick });
              } else {
                const stalledTicks = tick - prev.tick;
                if (stalledTicks >= 360) {
                  frozenIds.set(a.id, { kind: a.kind, y: a.y, stalledTicks });
                }
              }
            }
          }
          for (let i = 0; i < active.length; i += 1) {
            const a = active[i]!;
            if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
            for (let j = i + 1; j < active.length; j += 1) {
              const b = active[j]!;
              if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
              if (Math.hypot(a.x - b.x, a.y - b.y) < 0.55 * (a.radius + b.radius)) {
                crushedPairs += 1;
              }
            }
          }
        }

        expect(
          Array.from(frozenIds.entries()),
          `Tide 8 seed=${seed} must have ZERO movers frozen >= 360 ticks`,
        ).toEqual([]);
        expect(crushedPairs, `Tide 8 seed=${seed} must have ZERO crushed pairs < 0.55 sumR`).toBe(0);
        if (seed === 16) {
          expect(warderMaxY.size).toBeGreaterThanOrEqual(2);
          for (const [id, maxY] of warderMaxY.entries()) {
            expect(maxY, `seed=16 ash-warder#${id} must march cleanly past y=325`).toBeGreaterThan(
              325,
            );
          }
        }
      }
    });

    it('19.2 [P1 Cat 5/2] Boss escort_bulwark excludes #9 ash-warder and AshtideScene paints distinct emerald-teal diamond crest on ash-warder-protected allies vs sky-blue-only on Boss-only allies', () => {
      // Part A: Sim computeEscortBulwarkReduction
      const warderSpec = makeDataAsherSpec('ash-warder', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const bossSpec = makeWardenSpec(5); // Ironspine P1: escort_bulwark 25% DR within 105px
      const simState = createSimState(19201, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100, pierce: 1 }),
        tideProvider: makeSoloTide(
          [
            { spec: bossSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [270] },
            { spec: warderSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [220] },
            {
              spec: { ...draggerSpec, maxHp: 500, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [330],
            },
          ],
          8,
        ),
      });
      for (let t = 0; t < 3; t += 1) {
        stepSim(simState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const boss = simState.ashers.find((a) => a.isBoss)!;
      const soloWarder = simState.ashers.find((a) => a.kind === 'ash-warder')!;
      const ally = simState.ashers.find((a) => a.kind === 'ash-dragger')!;
      expect(boss).toBeDefined();
      expect(soloWarder).toBeDefined();
      expect(ally).toBeDefined();

      boss.x = 270;
      boss.y = 320;
      boss.vy = 0;
      boss.speed = 0;
      boss.entranceComplete = true;

      // Solo ash-warder inside Boss escort_bulwark (dist = 50px <= 105px), strip shield/armor
      soloWarder.x = 220;
      soloWarder.y = 360;
      soloWarder.vy = 0;
      soloWarder.speed = 0;
      soloWarder.shield = 0;
      soloWarder.armor = 0;
      soloWarder.hp = 500;
      soloWarder.maxHp = 500;

      // Regular ally inside Boss escort_bulwark ONLY (dist to boss = 64px <= 105px; dist to warder = 120px > 101.25px)
      ally.x = 330;
      ally.y = 360;
      ally.vy = 0;
      ally.speed = 0;
      ally.armor = 0;
      ally.hp = 500;
      ally.maxHp = 500;

      const shoot = (target: Asher): number => {
        simState.turret.fireCooldown = 0;
        simState.projectiles = [];
        for (let t = 0; t < 25; t += 1) {
          const evs = stepSim(simState, { aimX: target.x, aimY: target.y, holdFire: t === 0 });
          const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === target.id);
          if (hit !== undefined) {
            return hit.damage;
          }
        }
        return -1;
      };

      // Solo #9 ash-warder MUST NOT receive Boss escort_bulwark 25% DR -> full 100 dmg!
      expect(shoot(soloWarder)).toBeCloseTo(100, 3);
      // Regular ally inside Boss-only aura receives 25% DR -> 75 dmg
      expect(shoot(ally)).toBeCloseTo(75, 3);
      // Move regular ally inside BOTH Boss (25%) and #9 ash-warder (32%) -> non-stacking max = 32% -> 68 dmg
      ally.x = 270;
      ally.y = 390;
      expect(shoot(ally)).toBeCloseTo(68, 3);

      // Part B: AshtideScene visual parity & distinct protected-ally crest
      const ROAD_LINE_HEX = 0x333845;
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.visualTimeMs = 185;

        const sceneBoss: Asher = {
          id: 19210,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 270,
          y: 320,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 105,
          escortDamageReduction: 0.25,
        };
        const sceneWarder: Asher = {
          id: 19211,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 220,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };
        const bossOnlyAlly: Asher = {
          id: 19212,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: 345,
          y: 320,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 11,
          hp: 50,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const warderAlly: Asher = {
          id: 19213,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: 165,
          y: 360,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 11,
          hp: 50,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        // Positioned inside BOTH sceneBoss (r=105, dist=41.2) and sceneWarder (r=101.25, dist=40.0)
        const dualAlly: Asher = {
          id: 19214,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: 260,
          y: 360,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 11,
          hp: 50,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };

        const isEmeraldTeal = (hex: number): boolean => {
          const r8 = (hex >>> 16) & 0xff;
          const g8 = (hex >>> 8) & 0xff;
          const b8 = hex & 0xff;
          // Emerald-teal crest interpolates 0x38a89d (56,168,157) -> 0x2dd4bf (45,212,191): g8 > b8!
          return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8;
        };
        const findCrestTris = (allyRef: Asher) =>
          s.worldGfx.triangles.filter((t) => {
            const mx = (t.x0 + t.x1 + t.x2) / 3;
            const my = (t.y0 + t.y1 + t.y2) / 3;
            return (
              Math.abs(mx - allyRef.x) <= 4 &&
              Math.abs(my - (allyRef.y - allyRef.radius - 6)) <= 4 &&
              isEmeraldTeal(t.color)
            );
          });

        s.sim.ashers = [sceneBoss, sceneWarder, bossOnlyAlly, warderAlly, dualAlly];
        const crestLums: number[] = [];
        for (const [flashEnabled, flashIntensity] of [
          [false, 0],
          [true, 0.25],
          [true, 0.5],
          [true, 1.0],
        ] as const) {
          s.accessibility = { ...s.accessibility, flashEnabled, flashIntensity };
          s.worldGfx.clear();
          s.renderWorld(1);
          expect(s.worldGfx.strokePathCount).toBe(0);

          // Solo ash-warder inside Boss aura must NOT report protected (1:1 parity with sim!)
          expect(s.classifyBulwarkProtectionSource(sceneWarder)).toBe(0);
          expect(s.isProtectedByBulwarkEmitter(sceneWarder)).toBe(false);
          expect(s.classifyBulwarkProtectionSource(bossOnlyAlly)).toBe(1);
          expect(s.isProtectedByBulwarkEmitter(bossOnlyAlly)).toBe(true);
          expect(s.classifyBulwarkProtectionSource(warderAlly)).toBe(2);
          expect(s.isProtectedByBulwarkEmitter(warderAlly)).toBe(true);
          // Overlapping ally: #9 ash-warder (0.32) beats Boss (0.25) -> emerald-teal crest (source === 2)
          expect(s.classifyBulwarkProtectionSource(dualAlly)).toBe(2);
          expect(s.isProtectedByBulwarkEmitter(dualAlly)).toBe(true);

          const bossAllyCrest = findCrestTris(bossOnlyAlly);
          const warderAllyCrest = findCrestTris(warderAlly);
          const dualAllyCrest = findCrestTris(dualAlly);
          expect(bossAllyCrest.length).toBe(0);
          expect(warderAllyCrest.length).toBeGreaterThanOrEqual(2);
          expect(dualAllyCrest.length).toBeGreaterThanOrEqual(2);
          for (const ct of [...warderAllyCrest, ...dualAllyCrest]) {
            expect(contrastRatioHex(ct.color, ct.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            expect(contrastRatioHex(ct.color, ct.alpha, ROAD_LINE_HEX)).toBeGreaterThanOrEqual(3.0);
          }
          crestLums.push(
            Math.max(
              ...warderAllyCrest.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))),
            ),
          );
        }
        expect(crestLums[0]!).toBeLessThan(crestLums[crestLums.length - 1]!);
        for (let i = 1; i < crestLums.length; i += 1) {
          expect(crestLums[i]!).toBeGreaterThanOrEqual(crestLums[i - 1]! - 1e-6);
        }

        // Tie-break inversion: when Boss DR (0.40) exceeds #9 ash-warder DR (0.32),
        // dualAlly drops the emerald-teal crest and shows Boss sky-blue protection only (source === 1),
        // while sceneWarder STILL rejects Boss escort protection (source === 0).
        sceneBoss.escortDamageReduction = 0.4;
        for (const [flashEnabled, flashIntensity] of [
          [false, 0],
          [true, 1.0],
        ] as const) {
          s.accessibility = { ...s.accessibility, flashEnabled, flashIntensity };
          s.worldGfx.clear();
          s.renderWorld(1);
          expect(s.classifyBulwarkProtectionSource(sceneWarder)).toBe(0);
          expect(s.classifyBulwarkProtectionSource(bossOnlyAlly)).toBe(1);
          expect(s.classifyBulwarkProtectionSource(warderAlly)).toBe(2);
          expect(s.classifyBulwarkProtectionSource(dualAlly)).toBe(1);
          expect(findCrestTris(dualAlly).length).toBe(0);
          expect(findCrestTris(warderAlly).length).toBeGreaterThanOrEqual(2);
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('19.3 [P1 Cat 2] drawAshWarderBulwarkField clears WCAG >= 3.0:1 over BOTH #25282f asphalt AND #333845 road lines at Flash-OFF (0%) with monotonic 0/25/50/100%', () => {
      const ROAD_LINE_HEX = 0x333845;
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const gfx = new RecordingWebGLGraphics();
      const levels: ReadonlyArray<readonly [boolean, number]> = [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ];
      const roadLineRingLums: number[] = [];
      const roadLineHexLums: number[] = [];
      const roadLineDiamondLums: number[] = [];

      for (const [fOn, fInt] of levels) {
        gfx.clear();
        drawAshWarderBulwarkField(gfx, 270, 360, 101.25, fOn, fInt, 185, clipBounds);
        expect(gfx.strokePathCount).toBe(0);
        expect(gfx.triangles.length).toBe(80);
        const nonDiscTris = gfx.triangles.filter((t) => t.alpha >= 0.6);
        expect(nonDiscTris.length).toBe(56);
        for (const nt of nonDiscTris) {
          expect(
            contrastRatioHex(nt.color, nt.alpha, ROAD_LINE_HEX),
            `fOn=${fOn} fInt=${fInt} color=0x${nt.color.toString(16)} alpha=${nt.alpha} must clear >= 3.0:1 over #333845 road lines`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatioHex(nt.color, nt.alpha, ASPHALT_HEX),
            `fOn=${fOn} fInt=${fInt} color=0x${nt.color.toString(16)} alpha=${nt.alpha} must clear >= 3.0:1 over #25282f asphalt`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        // Slice cleanly by emitted layer (0..24 disc, 24..56 16-seg outer ring, 56..68 hex lattice, 68..80 vertex diamonds)
        // so interpolated vertex-diamond colors at 25%/50% never contaminate outer-ring monotonicity.
        const outerRingTris = gfx.triangles.slice(24, 56);
        const hexTris = gfx.triangles.slice(56, 68);
        const diamondTris = gfx.triangles.slice(68, 80);
        expect(outerRingTris.length).toBe(32);
        expect(hexTris.length).toBe(12);
        expect(diamondTris.length).toBe(12);
        for (const rt of outerRingTris) {
          const mx = (rt.x0 + rt.x1 + rt.x2) / 3;
          const my = (rt.y0 + rt.y1 + rt.y2) / 3;
          expect(Math.abs(Math.hypot(mx - 270, my - 360) - 101.25)).toBeLessThan(4);
        }
        for (const ht of hexTris) {
          const mx = (ht.x0 + ht.x1 + ht.x2) / 3;
          const my = (ht.y0 + ht.y1 + ht.y2) / 3;
          const d = Math.hypot(mx - 270, my - 360);
          expect(d).toBeLessThan(101.25 - 4);
          expect(d).toBeGreaterThan(101.25 * 0.7);
        }
        for (const dt of diamondTris) {
          const mx = (dt.x0 + dt.x1 + dt.x2) / 3;
          const my = (dt.y0 + dt.y1 + dt.y2) / 3;
          expect(Math.abs(Math.hypot(mx - 270, my - 360) - 101.25)).toBeLessThan(4);
        }
        roadLineRingLums.push(
          Math.max(...outerRingTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ROAD_LINE_HEX)))),
        );
        roadLineHexLums.push(
          Math.max(...hexTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ROAD_LINE_HEX)))),
        );
        roadLineDiamondLums.push(
          Math.max(...diamondTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ROAD_LINE_HEX)))),
        );
      }

      for (const series of [roadLineRingLums, roadLineHexLums, roadLineDiamondLums]) {
        expect(series[0]!).toBeLessThan(series[series.length - 1]!);
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!).toBeGreaterThanOrEqual(series[i - 1]! - 1e-6);
        }
      }
    });

    it('19.4 [P1 Cat 2/3] fillTriangleFan early-rejects polygons completely outside clipBounds on both Canvas2D and WebGL without leaking fillPath', () => {
      type SceneGfxParam = Parameters<typeof fillTriangleFan>[0];
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const makeHexFan = (cx: number, cy: number, r: number): Float64Array => {
        const verts = new Float64Array(12);
        for (let i = 0; i < 6; i += 1) {
          const ang = (i * Math.PI * 2) / 6;
          verts[i * 2] = cx + Math.cos(ang) * r;
          verts[i * 2 + 1] = cy + Math.sin(ang) * r;
        }
        return verts;
      };

      const canvasSpy = {
        beginPathCalls: 0,
        fillPathCalls: 0,
        beginPath() {
          this.beginPathCalls += 1;
          return this;
        },
        moveTo() {
          return this;
        },
        lineTo() {
          return this;
        },
        closePath() {
          return this;
        },
        fillPath() {
          this.fillPathCalls += 1;
          return this;
        },
      };
      const webglSpy = new RecordingWebGLGraphics();

      // Completely outside all 4 walls: top (emerging asher), bottom, left, right
      const offHighwayCenters: ReadonlyArray<readonly [number, number]> = [
        [270, TOP_ENGAGE_Y - 30],
        [270, DEFENSE_LINE_Y + 30],
        [ROAD_LEFT - 30, 360],
        [ROAD_RIGHT + 30, 360],
      ];
      for (const [cx, cy] of offHighwayCenters) {
        const verts = makeHexFan(cx, cy, 15);
        fillTriangleFan(canvasSpy as unknown as SceneGfxParam, cx, cy, verts, 6, clipBounds);
        fillTriangleFan(webglSpy as unknown as SceneGfxParam, cx, cy, verts, 6, clipBounds);
      }
      expect(canvasSpy.beginPathCalls).toBe(0);
      expect(canvasSpy.fillPathCalls).toBe(0);
      expect(webglSpy.triangles.length).toBe(0);

      // Boundary-touching zero-area polygons touching each of the 4 edges exactly must also early-reject
      const touchingEdges: ReadonlyArray<readonly [number, number]> = [
        [ROAD_LEFT - 15, 360], // pMaxX === ROAD_LEFT
        [ROAD_RIGHT + 15, 360], // pMinX === ROAD_RIGHT
        [270, TOP_ENGAGE_Y - 15], // pMaxY === TOP_ENGAGE_Y
        [270, DEFENSE_LINE_Y + 15], // pMinY === DEFENSE_LINE_Y
      ];
      for (const [cx, cy] of touchingEdges) {
        const verts = makeHexFan(cx, cy, 15);
        fillTriangleFan(canvasSpy as unknown as SceneGfxParam, cx, cy, verts, 6, clipBounds);
        fillTriangleFan(webglSpy as unknown as SceneGfxParam, cx, cy, verts, 6, clipBounds);
      }
      expect(canvasSpy.beginPathCalls).toBe(0);
      expect(canvasSpy.fillPathCalls).toBe(0);
      expect(webglSpy.triangles.length).toBe(0);

      // Non-finite (NaN) vertex inside highway must early-reject on both Canvas2D and WebGL without drawing
      const nanVerts = makeHexFan(270, 360, 15);
      nanVerts[2] = Number.NaN;
      fillTriangleFan(canvasSpy as unknown as SceneGfxParam, 270, 360, nanVerts, 6, clipBounds);
      fillTriangleFan(webglSpy as unknown as SceneGfxParam, 270, 360, nanVerts, 6, clipBounds);
      expect(canvasSpy.beginPathCalls).toBe(0);
      expect(canvasSpy.fillPathCalls).toBe(0);
      expect(webglSpy.triangles.length).toBe(0);

      // Fully inside polygon still emits exact 6 tris on WebGL and 1 fillPath on Canvas2D
      const insideVerts = makeHexFan(270, 360, 15);
      fillTriangleFan(webglSpy as unknown as SceneGfxParam, 270, 360, insideVerts, 6, clipBounds);
      fillTriangleFan(canvasSpy as unknown as SceneGfxParam, 270, 360, insideVerts, 6, clipBounds);
      expect(webglSpy.triangles.length).toBe(6);
      expect(canvasSpy.fillPathCalls).toBe(1);
    });

    it('19.5 [P2 Cat 2] swarm_lod #9 ash-warder renders dark slate spine (0x121c26 != 0x243442 hull) and flash-modulated emerald-teal emitter diamond & eyes', () => {
      const HULL_HEX = 0x243442;
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();

        const warder: Asher = {
          id: 19501,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };

        const emitLums: number[] = [];
        const eyeLums: number[] = [];
        for (const [flashEnabled, flashIntensity] of [
          [false, 0],
          [true, 0.25],
          [true, 0.5],
          [true, 1.0],
        ] as const) {
          s.accessibility = { ...s.accessibility, flashEnabled, flashIntensity };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, warder, 270, 360, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);

          // Dorsal spine uses 0x121c26 (NOT invisible 0x243442 matching hullFill!)
          expect(s.worldGfx.rects.some((rc) => rc.color === 0x121c26)).toBe(true);
          expect(s.worldGfx.rects.some((rc) => rc.color === HULL_HEX)).toBe(false);

          // Zero unmodulated cyan 0x38bdf8 / 0x67e8f9 on ash-warder swarm_lod
          expect(s.worldGfx.rects.some((rc) => rc.color === 0x38bdf8 || rc.color === 0x67e8f9)).toBe(
            false,
          );
          expect(
            s.worldGfx.triangles.some((t) => t.color === 0x38bdf8 || t.color === 0x67e8f9),
          ).toBe(false);

          // Dorsal emitter diamond: 0x38a89d (0%) -> 0x2dd4bf (100%), CR >= 3.5:1 vs hull & asphalt
          const emitterTris = s.worldGfx.triangles.filter((t) => {
            const r8 = (t.color >>> 16) & 0xff;
            const g8 = (t.color >>> 8) & 0xff;
            const b8 = t.color & 0xff;
            return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8 && t.alpha < 0.99;
          });
          expect(emitterTris.length).toBeGreaterThanOrEqual(2);
          if (!flashEnabled) {
            expect(emitterTris.every((t) => t.color === ASH_WARDER_STEADY_TEAL_HEX)).toBe(true);
          } else if (flashIntensity === 1) {
            expect(emitterTris.every((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(true);
          }
          for (const et of emitterTris) {
            expect(contrastRatioHex(et.color, et.alpha, HULL_HEX)).toBeGreaterThanOrEqual(3.5);
            expect(contrastRatioHex(et.color, et.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.5);
          }
          emitLums.push(
            Math.max(...emitterTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, HULL_HEX)))),
          );

          // Twin eyes: 0x67ccc0 (0%) -> 0x5eead4 (100%), CR >= 5.7:1 vs hull & asphalt
          const eyeRects = s.worldGfx.rects.filter((rc) => rc.color !== 0x121c26 && rc.y > 360);
          expect(eyeRects.length).toBe(2);
          if (!flashEnabled) {
            expect(eyeRects.every((rc) => rc.color === 0x67ccc0)).toBe(true);
          } else if (flashIntensity === 1) {
            expect(eyeRects.every((rc) => rc.color === 0x5eead4)).toBe(true);
          }
          for (const er of eyeRects) {
            expect(contrastRatioHex(er.color, er.alpha, HULL_HEX)).toBeGreaterThanOrEqual(5.7);
            expect(contrastRatioHex(er.color, er.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(5.7);
          }
          eyeLums.push(
            Math.max(...eyeRects.map((rc) => hexRelLum(blendOverBg(rc.color, rc.alpha, HULL_HEX)))),
          );
        }

        for (const series of [emitLums, eyeLums]) {
          expect(series[0]!).toBeLessThan(series[series.length - 1]!);
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThanOrEqual(series[i - 1]! - 1e-6);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('19.6 [P2 Cat 3] collectReservedPierceIds uses tight per-row Y-slab grid sweep across upward (dirY < 0), downward (dirY > 0), and horizontal (absDirY <= 1e-6) rays with full edge-case parity', () => {
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const aegisSpec = makeDataAsherSpec('slag-aegis', 1);
      const lanceOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance);
      const lanceSpec: TurretSpec = {
        ...lanceOpts.turretSpec,
        critChance: 0,
        spreadRad: 0,
        heatSpreadRad: 0,
        pierce: 4,
      };

      // Sub-case A (dirY < 0): upward steep diagonal with overlapping tEntry === 0 target +
      // shielded slag-aegis blocking pierce, where aegis's unspent ricochet (dist=208.8 <= 260) still reaches behindDiag.
      const diagState = createSimState(19601, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        baseArmorShred: lanceOpts.baseArmorShred,
        turretSpec: lanceSpec,
        tideProvider: makeSoloTide(
          [
            { spec: { ...draggerSpec, maxHp: 200, speed: 0 }, count: 3, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [180, 120, 380] },
            { spec: { ...aegisSpec, speed: 0 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [150] },
          ],
          8,
        ),
      });
      diagState.cardMods.ricochetBounces = 1;
      diagState.cardMods.ricochetSearchRadius = 260;
      for (let t = 0; t < 4; t += 1) {
        stepSim(diagState, { aimX: 150, aimY: 400, holdFire: false });
      }
      const draggers = diagState.ashers.filter((a) => a.kind === 'ash-dragger');
      const aegis = diagState.ashers.find((a) => a.kind === 'slag-aegis')!;
      expect(draggers).toHaveLength(3);
      // Place front dragger, overlapping dragger (tEntry === 0), shielded aegis, and behind dragger along diagonal from (270, 820)
      const frontDiag = draggers[0]!;
      const behindDiag = draggers[1]!;
      const overlapDiag = draggers[2]!;
      frontDiag.x = 210;
      frontDiag.y = 620;
      frontDiag.vy = 0;
      overlapDiag.x = 205;
      overlapDiag.y = 612;
      overlapDiag.vy = 0;
      aegis.x = 150;
      aegis.y = 420;
      aegis.vy = 0;
      behindDiag.x = 90;
      behindDiag.y = 220;
      behindDiag.vy = 0;

      stepSim(diagState, { aimX: 150, aimY: 420, holdFire: true });
      for (let t = 0; t < 60 && diagState.projectiles.length > 0; t += 1) {
        stepSim(diagState, { aimX: 150, aimY: 420, holdFire: false });
      }
      expect(frontDiag.hp).toBeLessThan(frontDiag.maxHp);
      expect(overlapDiag.hp).toBeLessThan(overlapDiag.maxHp);
      expect(aegis.shield).toBeLessThan(aegis.maxShield);
      // Shielded slag-aegis stopped the main lance pierce, while its unspent ricochet (208.8px <= 260px) still reached behindDiag.
      expect(behindDiag.hp).toBeLessThan(behindDiag.maxHp);

      // Sub-case B (dirY > 0): downward diagonal returning_blade return leg!
      // Straight chord from (110, 180) to turret (270, 860) with blastRadius=0 gives exact dirY > 0 (+0.9734).
      // inlineDownTarget at t=0.45 (182, 486, dist=139.7px from hitTarget at t=0.25 (150, 350)) is STRICTLY CLOSER
      // than flankDownTarget at (330, 360, dist=180.3px <= 260px): ricochet picks flankDownTarget IFF the dirY > 0
      // Y-slab sweep reserves inlineDownTarget!
      const downState = createSimState(19602, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: lanceSpec,
        tideProvider: makeSoloTide(
          [{ spec: { ...draggerSpec, maxHp: 200, speed: 0 }, count: 3, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [150, 182, 330] }],
          8,
        ),
      });
      downState.cardMods.ricochetBounces = 1;
      downState.cardMods.ricochetSearchRadius = 260;
      for (let t = 0; t < 3; t += 1) {
        stepSim(downState, { aimX: 270, aimY: 400, holdFire: false });
      }
      expect(downState.ashers).toHaveLength(3);
      const hitDown = downState.ashers[0]!;
      const inlineDown = downState.ashers[1]!;
      const flankDown = downState.ashers[2]!;
      hitDown.x = 150;
      hitDown.y = 350;
      hitDown.vy = 0;
      inlineDown.x = 182;
      inlineDown.y = 486;
      inlineDown.vy = 0;
      flankDown.x = 330;
      flankDown.y = 360;
      flankDown.vy = 0;

      const downBladeId = downState.nextEntityId++;
      downState.projectiles.push({
        id: downBladeId,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        bladePhase: 'return',
        returnStartX: 110,
        returnStartY: 180,
        returnProgress: 0.2,
        returnTotalTicks: 40,
        returnFlankSign: 1,
        blastRadius: 0,
        x: 142,
        y: 316,
        prevX: 142,
        prevY: 316,
        vx: 240,
        vy: 1020,
        radius: 7,
        damage: 30,
        baseDamage: 30,
        isCrit: false,
        pierceLeft: 2,
        piercedCount: 0,
        bouncesLeft: 1,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
        knockback: 0,
      });

      let downRicochetTargetedFlank = false;
      for (let t = 0; t < 45 && downState.projectiles.length > 0; t += 1) {
        stepSim(downState, { aimX: 270, aimY: 400, holdFire: false });
        if (downState.projectiles.some((p) => p.bouncedCount > 0 && p.ricochetTargetId === flankDown.id)) {
          downRicochetTargetedFlank = true;
        }
      }
      expect(downRicochetTargetedFlank).toBe(true);
      expect(hitDown.hp).toBeLessThan(hitDown.maxHp);
      expect(inlineDown.hp).toBeLessThan(inlineDown.maxHp);
      expect(flankDown.hp).toBeLessThan(flankDown.maxHp);

      // Sub-case C (absDirY <= 1e-6): pure horizontal piercing projectile (vy = 0, vx > 0)!
      // inlineHoriz at (260, 420, dist=120px from hitHoriz at (140, 420)) is STRICTLY CLOSER than
      // flankHoriz at (170, 580, dist=162.8px <= 260px): ricochet picks flankHoriz IFF the absDirY <= 1e-6
      // branch reserves inlineHoriz across the horizontal row!
      const horizState = createSimState(19603, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: lanceSpec,
        tideProvider: makeSoloTide(
          [{ spec: { ...draggerSpec, maxHp: 200, speed: 0 }, count: 3, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [140, 260, 170] }],
          8,
        ),
      });
      horizState.cardMods.ricochetBounces = 1;
      horizState.cardMods.ricochetSearchRadius = 260;
      for (let t = 0; t < 3; t += 1) {
        stepSim(horizState, { aimX: 270, aimY: 400, holdFire: false });
      }
      expect(horizState.ashers).toHaveLength(3);
      const hitHoriz = horizState.ashers[0]!;
      const inlineHoriz = horizState.ashers[1]!;
      const flankHoriz = horizState.ashers[2]!;
      hitHoriz.x = 140;
      hitHoriz.y = 420;
      hitHoriz.vy = 0;
      inlineHoriz.x = 260;
      inlineHoriz.y = 420;
      inlineHoriz.vy = 0;
      flankHoriz.x = 170;
      flankHoriz.y = 580;
      flankHoriz.vy = 0;

      const horizProjId = horizState.nextEntityId++;
      horizState.projectiles.push({
        id: horizProjId,
        weaponId: 'ashlance',
        delivery: 'escalating_lance',
        x: 115,
        y: 420,
        prevX: 115,
        prevY: 420,
        vx: 720,
        vy: 0,
        radius: 5,
        damage: 30,
        baseDamage: 30,
        isCrit: false,
        pierceLeft: 2,
        piercedCount: 0,
        bouncesLeft: 1,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
        knockback: 0,
      });

      let horizRicochetTargetedFlank = false;
      for (let t = 0; t < 45 && horizState.projectiles.length > 0; t += 1) {
        stepSim(horizState, { aimX: 270, aimY: 400, holdFire: false });
        if (horizState.projectiles.some((p) => p.bouncedCount > 0 && p.ricochetTargetId === flankHoriz.id)) {
          horizRicochetTargetedFlank = true;
        }
      }
      expect(horizRicochetTargetedFlank).toBe(true);
      expect(hitHoriz.hp).toBeLessThan(hitHoriz.maxHp);
      expect(inlineHoriz.hp).toBeLessThan(inlineHoriz.maxHp);
      expect(flankHoriz.hp).toBeLessThan(flankHoriz.maxHp);
    });

    it('19.7 [P2 Cat 1] resolveExpansionTideSpawnGroups uses Largest-Remainder (Hamilton) allocation on partial merges without over-deducting unit keys', () => {
      const syntheticTideUnit = 95;
      const syntheticTideUneven = 94;
      const unitRule: AshlingTideReplacementRule = {
        tideNumber: syntheticTideUnit,
        introducedIds: ['slag-aegis', 'ash-warder'],
        reduceCounts: { 'ash-dragger': 1, 'ember-spitter': 1, 'slag-carapace': 1 },
        addGroups: [
          { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.0 },
          { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.0, intervalSec: 4.0 },
        ],
      };
      const unevenRule: AshlingTideReplacementRule = {
        tideNumber: syntheticTideUneven,
        introducedIds: ['slag-aegis', 'scorch-hexer', 'ash-warder'],
        reduceCounts: { 'ash-dragger': 2, 'ember-spitter': 1, 'slag-carapace': 1 },
        addGroups: [
          { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.0 },
          { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 0.8, intervalSec: 3.0 },
          { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.2, intervalSec: 4.0 },
        ],
      };
      Reflect.set(EXPANSION_TIDE_REPLACEMENTS, syntheticTideUnit, unitRule);
      Reflect.set(EXPANSION_TIDE_REPLACEMENTS, syntheticTideUneven, unevenRule);
      try {
        // Case 1: {1, 1, 1} at reduceRatio = 0.5 -> Hamilton targetTotal = round(3 * 0.5) = 2 (NOT 3!)
        // Deterministic key-order tie-break deducts ash-dragger (1) + ember-spitter (1) + slag-carapace (0)
        const basePartialUnit = [
          { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 0.5 },
          { ashlingId: 'ember-spitter', count: 5, startDelaySec: 0.5, intervalSec: 1.0 },
          { ashlingId: 'slag-carapace', count: 5, startDelaySec: 1.0, intervalSec: 2.0 },
          { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.0 },
        ] as const;
        const resolvedUnit = resolveExpansionTideSpawnGroups(syntheticTideUnit, basePartialUnit);
        const dDragger = 5 - (resolvedUnit.find((g) => g.ashlingId === 'ash-dragger')?.count ?? 0);
        const dSpitter = 5 - (resolvedUnit.find((g) => g.ashlingId === 'ember-spitter')?.count ?? 0);
        const dCarapace = 5 - (resolvedUnit.find((g) => g.ashlingId === 'slag-carapace')?.count ?? 0);
        expect(dDragger + dSpitter + dCarapace).toBe(2);
        expect([dDragger, dSpitter, dCarapace]).toEqual([1, 1, 0]);

        // Case 2: {2, 1, 1} at reduceRatio = 2/6 = 1/3 -> targetTotal = round(4/3) = 1 -> largest remainder (0.667) goes ONLY to ash-dragger!
        const basePartialUneven = [
          { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 0.5 },
          { ashlingId: 'ember-spitter', count: 5, startDelaySec: 0.5, intervalSec: 1.0 },
          { ashlingId: 'slag-carapace', count: 5, startDelaySec: 1.0, intervalSec: 2.0 },
          { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.0 },
          { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 0.8, intervalSec: 3.0 },
        ] as const;
        const resolvedUneven = resolveExpansionTideSpawnGroups(
          syntheticTideUneven,
          basePartialUneven,
        );
        expect(5 - (resolvedUneven.find((g) => g.ashlingId === 'ash-dragger')?.count ?? 0)).toBe(1);
        expect(5 - (resolvedUneven.find((g) => g.ashlingId === 'ember-spitter')?.count ?? 0)).toBe(0);
        expect(5 - (resolvedUneven.find((g) => g.ashlingId === 'slag-carapace')?.count ?? 0)).toBe(0);

        // Case 3: Full merge (!isPartialMerge) still deducts 100% exact baseInt
        const baseFull = [
          { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 0.5 },
          { ashlingId: 'ember-spitter', count: 5, startDelaySec: 0.5, intervalSec: 1.0 },
          { ashlingId: 'slag-carapace', count: 5, startDelaySec: 1.0, intervalSec: 2.0 },
        ] as const;
        const resolvedFull = resolveExpansionTideSpawnGroups(syntheticTideUnit, baseFull);
        expect(resolvedFull.find((g) => g.ashlingId === 'ash-dragger')?.count).toBe(4);
        expect(resolvedFull.find((g) => g.ashlingId === 'ember-spitter')?.count).toBe(4);
        expect(resolvedFull.find((g) => g.ashlingId === 'slag-carapace')?.count).toBe(4);
      } finally {
        Reflect.deleteProperty(EXPANSION_TIDE_REPLACEMENTS, syntheticTideUnit);
        Reflect.deleteProperty(EXPANSION_TIDE_REPLACEMENTS, syntheticTideUneven);
      }
    });

    it('19.8 [P2 Cat 3] separateMovingAshers replaces all 3 linear movingLen scans with gridHead/gridNext queries and drawAshWarderBulwarkField uses 16-seg outer ring (80 tris total)', () => {
      // Part A: Static verification of spatial-grid indexing inside separateMovingAshers
      const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
      const sepStart = engineSrc.indexOf('function separateMovingAshers(');
      const sepEnd = engineSrc.indexOf('function applyTurretHeatFlare(', sepStart + 1);
      expect(sepStart).toBeGreaterThan(-1);
      expect(sepEnd).toBeGreaterThan(sepStart);
      const sepBody = engineSrc.slice(sepStart, sepEnd);
      const linearMoverMatches = sepBody.match(/for\s*\(\s*let\s+mi\s*=\s*0;\s*mi\s*<\s*movingLen/g);
      expect(linearMoverMatches ?? []).toEqual([]);

      // Part B: drawAshWarderBulwarkField uses 16-seg outer containment ring (32 tris) => 80 tris total (24 disc + 32 ring + 12 hex + 12 diamonds)
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const gfx = new RecordingWebGLGraphics();
      drawAshWarderBulwarkField(gfx, 270, 360, 101.25, true, 1, 185, clipBounds);
      expect(gfx.strokePathCount).toBe(0);
      expect(gfx.triangles.length).toBe(80);
      const softDiscTris = gfx.triangles.filter((t) => t.alpha > 0.01 && t.alpha <= 0.141);
      expect(softDiscTris.length).toBe(24);
      const outerRingOnly = gfx.triangles.slice(24, 56);
      expect(outerRingOnly.length).toBe(32);
      const hexOnly = gfx.triangles.slice(56, 68);
      expect(hexOnly.length).toBe(12);
      const diamondsOnly = gfx.triangles.slice(68, 80);
      expect(diamondsOnly.length).toBe(12);
    });
  });

  describe('Commit 12: Post-Slice3 Own-Scope Visual/WCAG/LOD Audit Closure (#20.1-#20.3)', () => {
    it('20.1 [P1 Cat 2 / Defect 4B] #8 scorch-hexer muzzle droplet sparks meet WCAG >= 3.01:1 over #333845 + 1x/2x #9 aura across all 6 flash levels (keeping spawn tag p.color=0xd98632/0xfb923c, rendering 0xd99226->0xfba83c @ 0.88+0.12*effFlash)', () => {
      const DARK_SURFACES = [0x181c23, 0x25282f, 0x2c313c, 0x333845] as const;
      const lerpHexLocal = (a: number, b: number, t: number): number => {
        const k = Math.max(0, Math.min(1, t));
        const r = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
        const g = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
        const bl = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
        return ((r << 16) | (g << 8) | bl) >>> 0;
      };
      const buildAuraBgs = (effFlash: number): readonly number[] => {
        const disc = effFlash > 0 ? lerpHexLocal(0x2ea89a, 0x2dd4bf, effFlash) : 0x2ea89a;
        const aa = 0.06 + 0.08 * effFlash;
        const bg1 = blendOverBg(disc, aa, 0x333845);
        const bg2 = blendOverBg(disc, aa, bg1);
        return [...DARK_SURFACES, bg1, bg2];
      };
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();

        // Part A: Live Flash-OFF launch from #8 scorch-hexer spawns exact p.color=0xd98632 (4 droplets)
        // and renders 0xd99226 @ alpha=0.88 -> CR >= 3.31:1 over ALL 4 dark surfaces + 1x/2x #9 aura!
        for (const p of s.particles) p.active = false;
        s.hordeSpecialFx.reset();
        s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
        const hexer: Asher = {
          id: 20101,
          kind: 'scorch-hexer',
          name: '炙喉热蚀',
          archetype: 'spitter',
          x: 270,
          y: 260,
          vx: 0,
          vy: 0,
          speed: 43.5,
          radius: 14,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.18,
          contactDamage: 3,
          reward: 21,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 9,
          stopRange: 405,
        };
        s.sim.ashers = [hexer];
        s.syncAsherByIdIndex();
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 120,
            targetId: hexer.id,
            damage: 3,
            remainingHp: 497,
            sourceX: hexer.x,
            sourceY: hexer.y,
          },
        ]);

        // Store canonical Flash-ON hue 0xfb923c in pool (R38-B live [B] toggle rescaling), rendered as 0xd98632 @ 0.93 in Flash-OFF!
        const spawnedDroplets = s.particles.filter(
          (p) => p.active && p.kind === 'spark' && (p.color === 0xd98632 || p.color === 0xfb923c),
        );
        expect(spawnedDroplets).toHaveLength(4);

        // Isolate the 4 spawned droplet sparks from the hordeSpecialFx muzzle ring (which also renders in 0xd99226)
        s.hordeSpecialFx.reset();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const flashOffDropletTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === 0xd98632 && Math.hypot(cx - hexer.x, cy - (hexer.y + 8)) < 25;
        });
        expect(flashOffDropletTris).toHaveLength(8);
        for (const tri of flashOffDropletTris) {
          expect(tri.alpha).toBeCloseTo(0.93, 3);
          for (const bg of buildAuraBgs(0)) {
            expect(
              contrastRatioHex(tri.color, tri.alpha, bg),
              `Flash-OFF droplet CR over 0x${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.01);
          }
        }

        // Part B: Both heat-hex spark tags (0xd98632 & 0xfb923c) are strictly monotonic across
        // all 6 flash levels {0%, 5%, 25%, 50%, 75%, 100%} and clear WCAG >= 3.01:1 over #333845 + 1x/2x #9 aura
        s.sim.ashers = [];
        s.hordeSpecialFx.reset();
        const flashLevels = [
          [false, 0],
          [true, 0.05],
          [true, 0.25],
          [true, 0.5],
          [true, 0.75],
          [true, 1.0],
        ] as const;

        for (const seedColor of [0xd98632, 0xfb923c] as const) {
          for (const p of s.particles) p.active = false;
          const sp = s.particles[0]!;
          sp.active = true;
          sp.kind = 'spark';
          sp.x = 270;
          sp.y = 360;
          sp.vx = 90;
          sp.vy = 90;
          sp.size = 3.2;
          sp.color = seedColor;
          sp.alpha = 1;
          sp.elapsedMs = 0;
          sp.lifeMs = 180;

          const samples: Array<{ color: number; alpha: number; effFlash: number }> = [];
          for (const [flashEnabled, flashIntensity] of flashLevels) {
            s.accessibility = { ...s.accessibility, flashEnabled, flashIntensity };
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.fxGfx.strokePathCount).toBe(0);
            const tri = s.fxGfx.triangles.find((t) => {
              const cx = (t.x0 + t.x1 + t.x2) / 3;
              const cy = (t.y0 + t.y1 + t.y2) / 3;
              return Math.hypot(cx - 270, cy - 360) < 25;
            });
            expect(tri).toBeDefined();
            samples.push({
              color: tri!.color,
              alpha: tri!.alpha,
              effFlash: flashEnabled ? flashIntensity : 0,
            });
          }

          // R38-B Bulwark-contrast spark ramp: Flash-OFF steady 0xd98632 @ 0.93 -> Flash-ON 100% 0xfdba74 @ 1.0 (clears WCAG >= 3.01:1 across 2x #9 aura!)
          expect(samples[0]!.color).toBe(0xd98632);
          expect(samples[0]!.alpha).toBeCloseTo(0.93, 4);
          expect(samples[5]!.color).toBe(0xfdba74);
          expect(samples[5]!.alpha).toBeCloseTo(1.0, 4);

          for (let idx = 0; idx < samples.length; idx += 1) {
            const sample = samples[idx]!;
            for (const bg of buildAuraBgs(sample.effFlash)) {
              expect(
                contrastRatioHex(sample.color, sample.alpha, bg),
                `seed=0x${seedColor.toString(16)} levelIdx=${idx} bg=0x${bg.toString(16)} CR >= 3.01`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }
          for (const bg of DARK_SURFACES) {
            const lums = samples.map((sample) =>
              hexRelLum(blendOverBg(sample.color, sample.alpha, bg)),
            );
            for (let i = 1; i < lums.length; i += 1) {
              expect(
                lums[i]!,
                `seed=0x${seedColor.toString(16)} bg=0x${bg.toString(16)} lum[${i}] > lum[${i - 1}]`,
              ).toBeGreaterThan(lums[i - 1]!);
            }
          }
        }

        // Part C: Non-heat sparks (0xa3e635, 0xffffff) honor R38-B Bulwark-contrast Flash-OFF floors (0.85 / 0.87)
        s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
        for (const [nonHeatColor, expectedAlpha] of [
          [0xa3e635, 0.85],
          [0xffffff, 0.87],
        ] as const) {
          for (const p of s.particles) p.active = false;
          const sp = s.particles[0]!;
          sp.active = true;
          sp.kind = 'spark';
          sp.x = 270;
          sp.y = 360;
          sp.vx = 100;
          sp.vy = -100;
          sp.size = 3.2;
          sp.color = nonHeatColor;
          sp.alpha = 1;
          sp.elapsedMs = 0;
          sp.lifeMs = 180;
          s.fxGfx.clear();
          s.renderWorld(1);
          const tri = s.fxGfx.triangles.find((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 270, cy - 360) < 25;
          });
          expect(tri).toBeDefined();
          expect(tri!.alpha).toBeCloseTo(expectedAlpha, 4);
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('20.2 [P2 Cat 2] #9 ash-warder flipped-below shield bar clears lower teal shield arc by >= 2px (belowOffsetPx=12) and uses teal-emerald identity tint (0x38a89d / 0x0c2422 / 0x2dd4bf) without altering slag-aegis or slag-carapace', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

        const warder: Asher = {
          id: 20201,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: 110,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };

        // Part A: Top-entry flipped-below positions (y <= 116.5) clear the lower teal shield arc (cy + 29.7)
        for (const entryY of [85, 110] as const) {
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, { ...warder, y: entryY }, 270, entryY, 1, 'elite');
          expect(s.worldGfx.strokePathCount).toBe(0);

          // #9 ash-warder shield bar uses teal-emerald palette (NOT Boss/Aegis sky-cyan; flash-scaled 0x38a89d->0x2dd4bf)
          const shRim = s.worldGfx.rects.find(
            (rc) => rc.color === 0x2dd4bf && rc.alpha >= 0.88 && rc.h === 6,
          );
          const shTrough = s.worldGfx.rects.find((rc) => rc.color === 0x0c2422 && rc.h === 4);
          const shFill = s.worldGfx.rects.find((rc) => rc.color === 0x2dd4bf && rc.h === 4);
          expect(shRim, `y=${entryY} teal rim`).toBeDefined();
          expect(shTrough, `y=${entryY} dark teal trough`).toBeDefined();
          expect(shFill, `y=${entryY} teal fill`).toBeDefined();

          // Zero sky-cyan shield bar rects on #9 ash-warder
          expect(
            s.worldGfx.rects.some(
              (rc) =>
                rc.color === 0x5ea3cc ||
                rc.color === 0x7dd3fc ||
                rc.color === 0x0c1f2e ||
                rc.color === 0x38bdf8,
            ),
          ).toBe(false);

          // Lower teal shield arc bottom edge vs flipped-below shield bar
          const shieldArcTris = s.worldGfx.triangles.filter(
            (t) =>
              (t.color === 0x2ea89a || t.color === 0x2dd4bf || t.color === 0x38a89d) &&
              Math.max(t.y0, t.y1, t.y2) > entryY + 18,
          );
          expect(shieldArcTris.length).toBeGreaterThanOrEqual(8);
          const lowestArcY = Math.max(...shieldArcTris.map((t) => Math.max(t.y0, t.y1, t.y2)));
          expect(lowestArcY).toBeLessThanOrEqual(entryY + 29.8);

          // belowOffsetPx=12 places shY = entryY + 20 + 12 = entryY + 32 -> clears arc by >= 2.0px
          // and even outer rim top edge (shRim.y = shY - 1 = entryY + 31) clears lowestArcY!
          expect(shFill!.y).toBeCloseTo(entryY + 32, 3);
          expect(shFill!.y - lowestArcY).toBeGreaterThanOrEqual(2.0);
          expect(shRim!.y).toBeGreaterThan(lowestArcY);
        }

        // WCAG >= 3.0:1 for teal-emerald rim & fill over asphalt (#25282f), road lines (#333845), and trough (#0c2422)
        expect(contrastRatioHex(0x38a89d, 0.85, 0x25282f)).toBeGreaterThanOrEqual(3.4);
        expect(contrastRatioHex(0x38a89d, 0.85, 0x333845)).toBeGreaterThanOrEqual(3.3);
        expect(contrastRatioHex(0x2dd4bf, 1.0, 0x25282f)).toBeGreaterThanOrEqual(7.9);
        expect(contrastRatioHex(0x2dd4bf, 1.0, 0x333845)).toBeGreaterThanOrEqual(6.2);
        expect(contrastRatioHex(0x2dd4bf, 1.0, 0x0c2422)).toBeGreaterThanOrEqual(8.0);

        // Part B: Overhead position (y=360) and edge clamping (x=70, x=470) keep teal-emerald bar inside [50, 490]
        for (const edgeX of [70, 470] as const) {
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, { ...warder, x: edgeX, y: 360 }, edgeX, 360, 1, 'elite');
          const shRects = s.worldGfx.rects.filter(
            (rc) =>
              (rc.color === 0x38a89d || rc.color === 0x0c2422 || rc.color === 0x2dd4bf) &&
              rc.y < 360 - 20 &&
              rc.w >= 40,
          );
          expect(shRects).toHaveLength(3);
          for (const rc of shRects) {
            expect(rc.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(rc.x + rc.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
        }

        // Part C: Non-regression on slag-aegis (belowOffsetPx=13, sky-cyan) and slag-carapace (belowOffsetPx=8, sky-cyan)
        const aegis: Asher = {
          ...warder,
          id: 20202,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          hp: 42,
          maxHp: 42,
          shield: 155,
          maxShield: 155,
          bulwarkAura: undefined,
        };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, aegis, 270, 110, 1, 'elite');
        const aegisFill = s.worldGfx.rects.find((rc) => rc.color === 0x38bdf8 && rc.h === 4);
        expect(aegisFill).toBeDefined();
        expect(aegisFill!.y).toBeCloseTo(110 + 20 + 13, 3);
        expect(s.worldGfx.rects.some((rc) => rc.color === 0x7dd3fc && rc.h === 6)).toBe(true);
        expect(s.worldGfx.rects.some((rc) => rc.color === 0x0c1f2e && rc.h === 4)).toBe(true);

        const carapace: Asher = {
          ...warder,
          id: 20203,
          kind: 'slag-carapace',
          name: '熔渣重壳',
          hp: 165,
          maxHp: 165,
          shield: 120,
          maxShield: 155,
          bulwarkAura: undefined,
        };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, carapace, 270, 110, 1, 'elite');
        const carapaceFill = s.worldGfx.rects.find((rc) => rc.color === 0x38bdf8 && rc.h === 4);
        expect(carapaceFill).toBeDefined();
        expect(carapaceFill!.y).toBeCloseTo(110 + 20 + 8, 3);
        expect(s.worldGfx.rects.some((rc) => rc.color === 0x7dd3fc && rc.h === 6)).toBe(true);
        expect(s.worldGfx.rects.some((rc) => rc.color === 0x0c1f2e && rc.h === 4)).toBe(true);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('20.3 [P2 Cat 2] swarm_lod #7 slag-aegis & #8 scorch-hexer render distinct dark dorsal spines (0x111722 / 0x160d0b) and flash-modulated accents & eyes (WCAG >= 3.0:1, strictly monotonic 0%/25%/50%/100%, zero strokePath, highway-clipped)', () => {
      const AEGIS_HULL_HEX = 0x262c36;
      const HEXER_HULL_HEX = 0x291714;
      const ROAD_LINE_HEX = 0x333845;
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();

        const flashSweep = [
          [false, 0],
          [true, 0.25],
          [true, 0.5],
          [true, 1.0],
        ] as const;

        // Sub-test A: #7 slag-aegis swarm_lod
        const aegis: Asher = {
          id: 20301,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 33,
          speed: 33,
          radius: 20,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 155,
          maxShield: 155,
          hardness: 0.95,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };

        const aegisAccentLumsHull: number[] = [];
        const aegisAccentLumsAsphalt: number[] = [];
        const aegisEyeLumsHull: number[] = [];
        const aegisEyeLumsAsphalt: number[] = [];
        const aegisSacSize = Math.max(3, aegis.radius * 0.34);
        const aegisEyeSize = Math.max(2.2, aegis.radius * 0.24);

        for (const [flashEnabled, flashIntensity] of flashSweep) {
          s.accessibility = { ...s.accessibility, flashEnabled, flashIntensity };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, aegis, 270, 360, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);

          // Dark recessed dorsal spine 0x111722 (NOT low-contrast 0x334155!)
          expect(s.worldGfx.rects.some((rc) => rc.color === 0x111722)).toBe(true);
          expect(s.worldGfx.rects.some((rc) => rc.color === 0x334155)).toBe(false);

          // Dorsal accent rect (modulated 0x5ea3cc -> 0x67e8f9, NOT static 0xd4a56a)
          const accentRect = s.worldGfx.rects.find(
            (rc) =>
              Math.abs(rc.w - aegisSacSize) < 0.05 &&
              Math.abs(rc.h - aegisSacSize) < 0.05 &&
              rc.y < 360,
          );
          expect(accentRect).toBeDefined();
          expect(accentRect!.color).not.toBe(0xd4a56a);
          if (!flashEnabled) {
            expect(accentRect!.color).toBe(0x5ea3cc);
          } else if (flashIntensity === 1) {
            expect(accentRect!.color).toBe(0x67e8f9);
          }
          expect(contrastRatioHex(accentRect!.color, accentRect!.alpha, AEGIS_HULL_HEX)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatioHex(accentRect!.color, accentRect!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatioHex(accentRect!.color, accentRect!.alpha, ROAD_LINE_HEX)).toBeGreaterThanOrEqual(3.0);
          aegisAccentLumsHull.push(
            hexRelLum(blendOverBg(accentRect!.color, accentRect!.alpha, AEGIS_HULL_HEX)),
          );
          aegisAccentLumsAsphalt.push(
            hexRelLum(blendOverBg(accentRect!.color, accentRect!.alpha, ASPHALT_HEX)),
          );

          // Twin eyes (modulated 0xd99226 -> 0xfde68a, zero static Flash-OFF neon 0xfde68a!)
          const eyeRects = s.worldGfx.rects.filter(
            (rc) =>
              Math.abs(rc.w - aegisEyeSize) < 0.05 &&
              Math.abs(rc.h - aegisEyeSize) < 0.05 &&
              rc.y > 360,
          );
          expect(eyeRects).toHaveLength(2);
          if (!flashEnabled) {
            expect(eyeRects.every((rc) => rc.color === 0xd99226)).toBe(true);
            expect(eyeRects.some((rc) => rc.color === 0xfde68a)).toBe(false);
          } else if (flashIntensity === 1) {
            expect(eyeRects.every((rc) => rc.color === 0xfde68a)).toBe(true);
          }
          for (const er of eyeRects) {
            expect(contrastRatioHex(er.color, er.alpha, AEGIS_HULL_HEX)).toBeGreaterThanOrEqual(5.0);
            expect(contrastRatioHex(er.color, er.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(5.5);
            expect(contrastRatioHex(er.color, er.alpha, ROAD_LINE_HEX)).toBeGreaterThanOrEqual(4.0);
          }
          aegisEyeLumsHull.push(
            hexRelLum(blendOverBg(eyeRects[0]!.color, eyeRects[0]!.alpha, AEGIS_HULL_HEX)),
          );
          aegisEyeLumsAsphalt.push(
            hexRelLum(blendOverBg(eyeRects[0]!.color, eyeRects[0]!.alpha, ASPHALT_HEX)),
          );
        }

        for (const series of [
          aegisAccentLumsHull,
          aegisAccentLumsAsphalt,
          aegisEyeLumsHull,
          aegisEyeLumsAsphalt,
        ]) {
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThan(series[i - 1]!);
          }
        }

        // Sub-test B: #8 scorch-hexer swarm_lod
        const hexer: Asher = {
          id: 20302,
          kind: 'scorch-hexer',
          name: '炙喉热蚀',
          archetype: 'spitter',
          x: 270,
          y: 360,
          vx: 0,
          vy: 43.5,
          speed: 43.5,
          radius: 14,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.18,
          contactDamage: 3,
          reward: 21,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 9,
          stopRange: 405,
        };

        const hexerAccentLumsHull: number[] = [];
        const hexerAccentLumsAsphalt: number[] = [];
        const hexerEyeLumsHull: number[] = [];
        const hexerEyeLumsAsphalt: number[] = [];
        const hexerSacSize = Math.max(3, hexer.radius * 0.34);
        const hexerEyeSize = Math.max(2.2, hexer.radius * 0.24);

        for (const [flashEnabled, flashIntensity] of flashSweep) {
          s.accessibility = { ...s.accessibility, flashEnabled, flashIntensity };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, hexer, 270, 360, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);

          // Dark soot dorsal channel 0x160d0b (NOT low-contrast 0x3b231e!)
          expect(s.worldGfx.rects.some((rc) => rc.color === 0x160d0b)).toBe(true);
          expect(s.worldGfx.rects.some((rc) => rc.color === 0x3b231e)).toBe(false);

          // Dorsal accent rect (modulated 0xd99226 -> 0xfb923c, NOT static neon 0xf97316!)
          const accentRect = s.worldGfx.rects.find(
            (rc) =>
              Math.abs(rc.w - hexerSacSize) < 0.05 &&
              Math.abs(rc.h - hexerSacSize) < 0.05 &&
              rc.y < 360,
          );
          expect(accentRect).toBeDefined();
          expect(accentRect!.color).not.toBe(0xf97316);
          if (!flashEnabled) {
            expect(accentRect!.color).toBe(0xd99226);
          } else if (flashIntensity === 1) {
            expect(accentRect!.color).toBe(0xfb923c);
          }
          expect(contrastRatioHex(accentRect!.color, accentRect!.alpha, HEXER_HULL_HEX)).toBeGreaterThanOrEqual(5.5);
          expect(contrastRatioHex(accentRect!.color, accentRect!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(5.0);
          expect(contrastRatioHex(accentRect!.color, accentRect!.alpha, ROAD_LINE_HEX)).toBeGreaterThanOrEqual(4.0);
          hexerAccentLumsHull.push(
            hexRelLum(blendOverBg(accentRect!.color, accentRect!.alpha, HEXER_HULL_HEX)),
          );
          hexerAccentLumsAsphalt.push(
            hexRelLum(blendOverBg(accentRect!.color, accentRect!.alpha, ASPHALT_HEX)),
          );

          // Twin eyes (modulated 0xd99226 -> 0xfb923c, zero static Flash-OFF neon 0xfb923c!)
          const eyeRects = s.worldGfx.rects.filter(
            (rc) =>
              Math.abs(rc.w - hexerEyeSize) < 0.05 &&
              Math.abs(rc.h - hexerEyeSize) < 0.05 &&
              rc.y > 360,
          );
          expect(eyeRects).toHaveLength(2);
          if (!flashEnabled) {
            expect(eyeRects.every((rc) => rc.color === 0xd99226)).toBe(true);
            expect(eyeRects.some((rc) => rc.color === 0xfb923c)).toBe(false);
          } else if (flashIntensity === 1) {
            expect(eyeRects.every((rc) => rc.color === 0xfb923c)).toBe(true);
          }
          for (const er of eyeRects) {
            expect(contrastRatioHex(er.color, er.alpha, HEXER_HULL_HEX)).toBeGreaterThanOrEqual(6.0);
            expect(contrastRatioHex(er.color, er.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(5.5);
            expect(contrastRatioHex(er.color, er.alpha, ROAD_LINE_HEX)).toBeGreaterThanOrEqual(4.0);
          }
          hexerEyeLumsHull.push(
            hexRelLum(blendOverBg(eyeRects[0]!.color, eyeRects[0]!.alpha, HEXER_HULL_HEX)),
          );
          hexerEyeLumsAsphalt.push(
            hexRelLum(blendOverBg(eyeRects[0]!.color, eyeRects[0]!.alpha, ASPHALT_HEX)),
          );
        }

        for (const series of [
          hexerAccentLumsHull,
          hexerAccentLumsAsphalt,
          hexerEyeLumsHull,
          hexerEyeLumsAsphalt,
        ]) {
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThan(series[i - 1]!);
          }
        }

        // Sub-test C: Highway clipping — all swarm_lod rects for #7 & #8 at road edges stay inside [50, 490] x [74, 820]
        s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
        for (const unit of [aegis, hexer] as const) {
          for (const [edgeX, edgeY] of [
            [ROAD_LEFT + 2, TOP_ENGAGE_Y + 2],
            [ROAD_RIGHT - 2, TOP_ENGAGE_Y + 2],
          ] as const) {
            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, { ...unit, x: edgeX, y: edgeY }, edgeX, edgeY, 120, 'swarm_lod');
            expect(s.worldGfx.strokePathCount).toBe(0);
            for (const rc of s.worldGfx.rects) {
              expect(rc.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
              expect(rc.x + rc.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
              expect(rc.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
              expect(rc.y + rc.h).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

  describe('Commit 13 Part B: Visual/Clip/LOD Audit Closure (#22.1-#22.6)', () => {
    const SHOULDER_HEX = 0x1e2026;
    const MID_ROAD_HEX = 0x2c303a;
    const ROAD_LINE_HEX = 0x333845;
    const ROAD_LINE_1_AURA_OFF = blendOverBg(0x2ea89a, 0.06, ROAD_LINE_HEX);
    const ROAD_LINE_2_AURA_OFF = blendOverBg(0x2ea89a, 0.06, ROAD_LINE_1_AURA_OFF);

    const isEmeraldTeal = (hex: number): boolean => {
      const r8 = (hex >>> 16) & 0xff;
      const g8 = (hex >>> 8) & 0xff;
      const b8 = hex & 0xff;
      return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8;
    };

    const isSkyBlueBulwark = (hex: number): boolean => {
      const r8 = (hex >>> 16) & 0xff;
      const g8 = (hex >>> 8) & 0xff;
      const b8 = hex & 0xff;
      return r8 >= 90 && r8 <= 140 && g8 >= 180 && b8 >= 210 && b8 > g8;
    };

    it('22.1 [P1 Cat 2] Overhead HP/shield bars strictly clear Bulwark top rim arc, chevron & #9 emerald-teal crest pip across full-HP shielded elites, unshielded elites, damaged grunts, and top-edge flipped bars', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.visualTimeMs = 185;
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

        const warder: Asher = {
          id: 22101,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 220,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 135, damageReduction: 0.32 },
        };
        const boss: Asher = {
          id: 22102,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 380,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 120,
          escortDamageReduction: 0.25,
        };

        // Populate emitter pools via renderWorld
        s.sim.ashers = [warder, boss];
        s.worldGfx.clear();
        s.renderWorld(1);

        const cases: ReadonlyArray<{
          label: string;
          ally: Asher;
          lodTier: 'elite' | 'standard';
          expectedSource: 1 | 2;
        }> = [
          {
            label: 'warder-protected full-HP shielded elite (slag-aegis, mid-road)',
            ally: {
              id: 22110,
              kind: 'slag-aegis',
              name: '炉盾前卫',
              archetype: 'armored',
              x: 200,
              y: 360,
              vx: 0,
              vy: 33,
              speed: 33,
              radius: 20,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 155,
              maxShield: 155,
              hardness: 0.95,
              contactDamage: 11,
              reward: 28,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
            expectedSource: 2,
          },
          {
            label: 'warder-protected full-HP unshielded elite (ember-spitter, mid-road)',
            ally: {
              id: 22111,
              kind: 'ember-spitter',
              name: '余烬喷吐者',
              archetype: 'spitter',
              x: 190,
              y: 360,
              vx: 0,
              vy: 40,
              speed: 40,
              radius: 14,
              hp: 40,
              maxHp: 40,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.2,
              contactDamage: 4,
              reward: 16,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
            expectedSource: 2,
          },
          {
            label: 'warder-protected damaged grunt (ash-dragger, mid-road)',
            ally: {
              id: 22112,
              kind: 'ash-dragger',
              name: '拖行灰者',
              archetype: 'crawler',
              x: 185,
              y: 360,
              vx: 0,
              vy: 30,
              speed: 30,
              radius: 11,
              hp: 20,
              maxHp: 50,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.1,
              contactDamage: 4,
              reward: 5,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'standard',
            expectedSource: 2,
          },
          {
            label: 'boss-protected full-HP shielded elite (slag-aegis, mid-road)',
            ally: {
              id: 22113,
              kind: 'slag-aegis',
              name: '炉盾前卫',
              archetype: 'armored',
              x: 420,
              y: 360,
              vx: 0,
              vy: 33,
              speed: 33,
              radius: 20,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 155,
              maxShield: 155,
              hardness: 0.95,
              contactDamage: 11,
              reward: 28,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
            expectedSource: 1,
          },
          {
            label: 'boss-protected damaged grunt (ash-dragger, mid-road)',
            ally: {
              id: 22114,
              kind: 'ash-dragger',
              name: '拖行灰者',
              archetype: 'crawler',
              x: 430,
              y: 360,
              vx: 0,
              vy: 30,
              speed: 30,
              radius: 11,
              hp: 20,
              maxHp: 50,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.1,
              contactDamage: 4,
              reward: 5,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'standard',
            expectedSource: 1,
          },
        ];

        for (const c of cases) {
          expect(s.classifyBulwarkProtectionSource(c.ally), c.label).toBe(c.expectedSource);
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, c.ally, c.ally.x, c.ally.y, 1, c.lodTier);
          expect(s.worldGfx.strokePathCount).toBe(0);

          const hasShield = c.ally.maxShield > 0 && c.ally.shield > 0;
          const layout = computeAsherBarLayout(
            c.ally.y,
            c.ally.radius,
            false,
            hasShield,
            undefined,
            c.ally.kind === 'slag-aegis' && hasShield ? 13 : 8,
          );
          expect(layout.visible, c.label).toBe(true);
          expect(layout.flippedBelow, c.label).toBe(false);

          // Overhead HP bar outer rim occupies [barY - 1.5, barY + 6 + 1.5]
          const hpRimRect = s.worldGfx.rects.find(
            (rc) =>
              (rc.color === 0x94a3b8 || rc.color === 0xcbd5e1) &&
              Math.abs(rc.y - (layout.barY - 1.5)) < 0.05 &&
              Math.abs(rc.h - 9) < 0.05,
          );
          expect(hpRimRect, `${c.label}: overhead HP bar rim must be drawn`).toBeDefined();
          const hpRimBottomY = hpRimRect!.y + hpRimRect!.h; // cy - r - 7.5

          // Collect ALL Bulwark protection triangles around the upper crown (y < cy - 0.45 * r)
          const bulwarkTopTris = s.worldGfx.triangles.filter((t) => {
            const minY = Math.min(t.y0, t.y1, t.y2);
            const matchColor =
              c.expectedSource === 2 ? isEmeraldTeal(t.color) : isSkyBlueBulwark(t.color);
            return matchColor && minY < c.ally.y - c.ally.radius * 0.45;
          });
          // Top rim arc (12 tris) + chevron (4 tris) + optional #9 diamond crest pip (2 tris)
          expect(
            bulwarkTopTris.length,
            `${c.label}: expected Bulwark top-rim/chevron/crest triangles`,
          ).toBeGreaterThanOrEqual(c.expectedSource === 2 ? 18 : 16);

          // For #9 warder-protected allies, ZERO sky-blue Bulwark triangles above hull (no teal-over-blue clash!)
          if (c.expectedSource === 2) {
            const skyBlueAboveHull = s.worldGfx.triangles.filter(
              (t) => isSkyBlueBulwark(t.color) && Math.min(t.y0, t.y1, t.y2) < c.ally.y - c.ally.radius * 0.45,
            );
            expect(skyBlueAboveHull.length, `${c.label}: zero sky-blue clash on #9 ally`).toBe(0);
          }

          // EVERY vertex of EVERY Bulwark top-rim / chevron / crest-pip triangle MUST strictly clear hpRimBottomY!
          for (const tri of bulwarkTopTris) {
            const triMinY = Math.min(tri.y0, tri.y1, tri.y2);
            expect(
              triMinY,
              `${c.label}: triMinY=${triMinY.toFixed(3)} must clear overhead HP bar rim bottom ${hpRimBottomY.toFixed(3)}`,
            ).toBeGreaterThan(hpRimBottomY + 0.15);
          }
        }

        // Top-edge flipped-below shielded elite inside warder aura (y = 100):
        // bars flip below hull, Bulwark top sheen clips strictly >= TOP_ENGAGE_Y, ZERO overlap with flipped bars!
        const topWarder: Asher = { ...warder, id: 22120, x: 220, y: 110 };
        const topAegis: Asher = {
          id: 22121,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: 200,
          y: 100,
          vx: 0,
          vy: 33,
          speed: 33,
          radius: 20,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 155,
          maxShield: 155,
          hardness: 0.95,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        s.sim.ashers = [topWarder, topAegis];
        s.worldGfx.clear();
        s.renderWorld(1);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, topAegis, topAegis.x, topAegis.y, 1, 'elite');
        const topLayout = computeAsherBarLayout(topAegis.y, topAegis.radius, false, true, undefined, 13);
        expect(topLayout.flippedBelow).toBe(true);
        const topEmeraldTris = s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color));
        expect(topEmeraldTris.length).toBeGreaterThanOrEqual(18);
        for (const tri of topEmeraldTris) {
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThan(topLayout.shY! - 1);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('22.2 [P1 Cat 2] Canvas2D fallback achieves 100% highway clipping parity with WebGL across all 7 ashlingVisuals.ts primitives and 4 AshtideScene.ts primitives (0 off-highway calls, 0 OOB straddling vertices)', () => {
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };

      class RecordingCanvas2DGraphics {
        public vertices: Array<{ x: number; y: number }> = [];
        public rects: Array<{ x: number; y: number; w: number; h: number }> = [];
        public beginPathCalls = 0;
        public fillPathCalls = 0;
        public strokePathCalls = 0;
        public fillStyleCalls = 0;
        public lineStyleCalls = 0;

        public clear(): void {
          this.vertices.length = 0;
          this.rects.length = 0;
          this.beginPathCalls = 0;
          this.fillPathCalls = 0;
          this.strokePathCalls = 0;
          this.fillStyleCalls = 0;
          this.lineStyleCalls = 0;
        }
        public fillStyle(_color: number, _alpha?: number): this {
          this.fillStyleCalls += 1;
          return this;
        }
        public lineStyle(_w: number, _color: number, _alpha?: number): this {
          this.lineStyleCalls += 1;
          return this;
        }
        public fillRect(x: number, y: number, w: number, h: number): this {
          this.rects.push({ x, y, w, h });
          return this;
        }
        public strokeRect(): this {
          return this;
        }
        public beginPath(): this {
          this.beginPathCalls += 1;
          return this;
        }
        public moveTo(x: number, y: number): this {
          this.vertices.push({ x, y });
          return this;
        }
        public lineTo(x: number, y: number): this {
          this.vertices.push({ x, y });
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
      }

      const assertAllInsideClip = (g: RecordingCanvas2DGraphics, label: string): void => {
        for (const v of g.vertices) {
          expect(v.x, `${label}: vx=${v.x} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(v.x, `${label}: vx=${v.x} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          expect(v.y, `${label}: vy=${v.y} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(v.y, `${label}: vy=${v.y} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
        for (const rc of g.rects) {
          expect(rc.x, `${label}: rx >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(rc.x + rc.w, `${label}: rx+rw <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          expect(rc.y, `${label}: ry >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(rc.y + rc.h, `${label}: ry+rh <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      };

      const assertZeroDraws = (g: RecordingCanvas2DGraphics, label: string): void => {
        expect(g.vertices.length, `${label}: 0 off-highway vertices`).toBe(0);
        expect(g.rects.length, `${label}: 0 off-highway rects`).toBe(0);
        expect(g.beginPathCalls, `${label}: 0 off-highway beginPath`).toBe(0);
        expect(g.fillPathCalls, `${label}: 0 off-highway fillPath`).toBe(0);
        expect(g.strokePathCalls, `${label}: 0 off-highway strokePath`).toBe(0);
      };

      const c2d = new RecordingCanvas2DGraphics();
      const webgl = new RecordingWebGLGraphics();
      const c2dAsh = c2d as unknown as AshlingVisualGraphicsLike;
      type SceneGfxParam = Parameters<typeof fillTriangleFan>[0];
      const c2dScene = c2d as unknown as SceneGfxParam;
      const webglScene = webgl as unknown as SceneGfxParam;

      const offPositions: ReadonlyArray<readonly [number, number]> = [
        [-200, 360],
        [700, 360],
        [270, -150],
        [270, 1050],
      ];
      const straddlePositions: ReadonlyArray<readonly [number, number]> = [
        [ROAD_LEFT + 6, 360],
        [ROAD_RIGHT - 6, 360],
        [270, TOP_ENGAGE_Y + 6],
        [270, DEFENSE_LINE_Y - 6],
      ];

      // Part A: All 7 primitives in src/render/ashlingVisuals.ts
      // 1. drawAshWarderBulwarkField (fillDiskFast + drawRingFast + fillQuadFast)
      for (const [ox, oy] of offPositions) {
        c2d.clear();
        webgl.clear();
        drawAshWarderBulwarkField(c2dAsh, ox, oy, 101.25, true, 1, 185, clipBounds);
        drawAshWarderBulwarkField(webgl, ox, oy, 101.25, true, 1, 185, clipBounds);
        assertZeroDraws(c2d, `bulwarkField off (${ox},${oy})`);
        expect(webgl.triangles.length).toBe(0);
      }
      for (const [sx, sy] of straddlePositions) {
        c2d.clear();
        webgl.clear();
        drawAshWarderBulwarkField(c2dAsh, sx, sy, 101.25, true, 1, 185, clipBounds);
        drawAshWarderBulwarkField(webgl, sx, sy, 101.25, true, 1, 185, clipBounds);
        expect(c2d.vertices.length, `bulwarkField straddle (${sx},${sy}) emits clipped geometry`).toBeGreaterThan(0);
        expect(webgl.triangles.length).toBeGreaterThan(0);
        assertAllInsideClip(c2d, `bulwarkField straddle (${sx},${sy})`);
      }

      // 2. drawSlagAegisDetailOverlay shielded & unshielded + hitFlash + nonFlashCue (drawBarricadeStripFast + fillConvexPolyFast + fillDiskFast + fillThickLineFast + fillQuadFast)
      const shieldedAegis = { kind: 'slag-aegis', shield: 155, maxShield: 155, hp: 42, maxHp: 42 };
      const unshieldedAegis = { kind: 'slag-aegis', shield: 0, maxShield: 155, hp: 42, maxHp: 42 };
      const hexerSnap = { kind: 'scorch-hexer', shield: 0, maxShield: 0, hp: 42, maxHp: 42 };
      const warderSnap = { kind: 'ash-warder', shield: 48, maxShield: 48, hp: 72, maxHp: 72 };
      const starVerts = new Float64Array(24);

      for (const [ox, oy] of offPositions) {
        c2d.clear();
        drawSlagAegisDetailOverlay(c2dAsh, shieldedAegis, ox, oy, 20, 0, true, 1, 185, clipBounds);
        drawSlagAegisDetailOverlay(c2dAsh, unshieldedAegis, ox, oy, 20, 0, true, 1, 185, clipBounds);
        drawSlagAegisShieldHitFlash(c2dAsh, ox, oy, 20, 0.85, clipBounds);
        drawSlagAegisShieldNonFlashCue(c2dAsh, ox, oy, 20, 0.85, clipBounds);
        drawScorchHexerDetailOverlay(c2dAsh, hexerSnap, ox, oy, 14, 0, 0.75, true, 1, 185, clipBounds);
        drawAshWarderDetailOverlay(c2dAsh, warderSnap, ox, oy, 20, 0, true, 1, 185, clipBounds);
        writeExpansionAshlingHullVerts(hexerSnap, ox, oy, 14, 0, starVerts);
        fillStarPolyFast(c2dAsh, ox, oy, starVerts, 11, clipBounds);
        assertZeroDraws(c2d, `all ashlingVisuals off (${ox},${oy})`);
      }
      for (const [sx, sy] of straddlePositions) {
        c2d.clear();
        drawSlagAegisDetailOverlay(c2dAsh, shieldedAegis, sx, sy, 20, 0, true, 1, 185, clipBounds);
        drawSlagAegisDetailOverlay(c2dAsh, unshieldedAegis, sx, sy, 20, 0, true, 1, 185, clipBounds);
        drawSlagAegisShieldHitFlash(c2dAsh, sx, sy, 20, 0.85, clipBounds);
        drawSlagAegisShieldNonFlashCue(c2dAsh, sx, sy, 20, 0.85, clipBounds);
        drawScorchHexerDetailOverlay(c2dAsh, hexerSnap, sx, sy, 14, 0, 0.75, true, 1, 185, clipBounds);
        drawAshWarderDetailOverlay(c2dAsh, warderSnap, sx, sy, 20, 0, true, 1, 185, clipBounds);
        writeExpansionAshlingHullVerts(hexerSnap, sx, sy, 14, 0, starVerts);
        fillStarPolyFast(c2dAsh, sx, sy, starVerts, 11, clipBounds);
        expect(c2d.vertices.length, `ashlingVisuals straddle (${sx},${sy}) emits clipped geometry`).toBeGreaterThan(0);
        assertAllInsideClip(c2d, `ashlingVisuals straddle (${sx},${sy})`);
      }

      // 3. Pools: AshlingShieldShatterPool & AshlingAuraCollapsePool on Canvas2D
      const shatterPool = new AshlingShieldShatterPool();
      const collapsePool = new AshlingAuraCollapsePool();
      shatterPool.triggerShieldShatter(-200, 360, 20);
      collapsePool.triggerAuraCollapse(-200, 360, 101.25);
      c2d.clear();
      shatterPool.draw(c2dAsh, true, 1, clipBounds);
      collapsePool.draw(c2dAsh, true, 1, clipBounds);
      assertZeroDraws(c2d, 'pools off-highway');

      shatterPool.reset();
      collapsePool.reset();
      shatterPool.triggerShieldShatter(ROAD_LEFT + 4, 360, 20);
      collapsePool.triggerAuraCollapse(ROAD_LEFT + 4, 360, 101.25);
      c2d.clear();
      shatterPool.draw(c2dAsh, true, 1, clipBounds);
      collapsePool.draw(c2dAsh, true, 1, clipBounds);
      expect(c2d.vertices.length).toBeGreaterThan(0);
      assertAllInsideClip(c2d, 'pools straddling ROAD_LEFT');

      // Part B: All 4 primitives in src/game/AshtideScene.ts (fillTriangleFan, drawPrecomputedArcFast, fillQuadFast, fillThickLineFast)
      const arcTable = new Float32Array(14);
      for (let i = 0; i <= 6; i += 1) {
        const a = -0.82 * Math.PI + (0.64 * Math.PI * i) / 6;
        arcTable[i * 2] = Math.cos(a);
        arcTable[i * 2 + 1] = Math.sin(a);
      }
      for (const [sx, sy] of straddlePositions) {
        // fillTriangleFan straddling with concave star hull
        writeExpansionAshlingHullVerts(hexerSnap, sx, sy, 18, 0, starVerts);
        c2d.clear();
        webgl.clear();
        fillTriangleFan(c2dScene, sx, sy, starVerts, 11, clipBounds);
        fillTriangleFan(webglScene, sx, sy, starVerts, 11, clipBounds);
        expect(c2d.vertices.length, `fillTriangleFan straddle (${sx},${sy})`).toBeGreaterThan(0);
        expect(webgl.triangles.length).toBeGreaterThan(0);
        assertAllInsideClip(c2d, `fillTriangleFan straddle (${sx},${sy})`);

        // drawPrecomputedArcFast straddling
        c2d.clear();
        webgl.clear();
        drawPrecomputedArcFast(c2dScene, sx, sy, 22, arcTable, 2.4, 0x38a89d, 0.9, clipBounds);
        drawPrecomputedArcFast(webglScene, sx, sy, 22, arcTable, 2.4, 0x38a89d, 0.9, clipBounds);
        if (webgl.triangles.length > 0) {
          expect(c2d.vertices.length, `drawPrecomputedArcFast straddle (${sx},${sy})`).toBeGreaterThan(0);
        }
        assertAllInsideClip(c2d, `drawPrecomputedArcFast straddle (${sx},${sy})`);
      }

      // Exercise AshtideScene fillQuadFast & fillThickLineFast via drawAsher (warder-protected ally straddling walls & off-highway) + drawHordeSpecialFx
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.visualTimeMs = 185;
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const edgeWarder: Asher = {
          id: 22201,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: ROAD_LEFT + 30,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 135, damageReduction: 0.32 },
        };
        const straddleAlly: Asher = {
          id: 22202,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: ROAD_LEFT + 2,
          y: 360,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 12,
          hp: 50,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        s.worldGfx = new RecordingWebGLGraphics();
        s.sim.ashers = [edgeWarder, straddleAlly];
        s.renderWorld(1);

        // Canvas2D drawAsher in swarm_lod (outer stroke-expanded wedge + inner fill wedge + spine/eyes + Bulwark chevron & #9 crest pip):
        // ALL emitted vertices & rects must stay strictly inside WORLD_HIGHWAY_CLIP_BOUNDS with ZERO strokePath!
        c2d.clear();
        s.drawAsher(c2d as unknown as RecordingWebGLGraphics, straddleAlly, ROAD_LEFT + 2, 360, 120, 'swarm_lod');
        expect(c2d.vertices.length).toBeGreaterThan(0);
        expect(c2d.strokePathCalls).toBe(0);
        assertAllInsideClip(c2d, 'Canvas2D swarm_lod straddling ROAD_LEFT (hull + overlays)');

        c2d.clear();
        s.drawAsher(c2d as unknown as RecordingWebGLGraphics, straddleAlly, -120, 360, 120, 'swarm_lod');
        assertZeroDraws(c2d, 'Canvas2D swarm_lod off-highway');

        c2d.clear();
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(ROAD_LEFT + 2, TOP_ENGAGE_Y + 2, ROAD_LEFT + 4, DEFENSE_LINE_Y - 1, s.accessibility, 'heat');
        s.hordeSpecialFx.update(175, s.accessibility);
        s.drawHordeSpecialFx(c2d as unknown as RecordingWebGLGraphics, true);
        expect(c2d.vertices.length).toBeGreaterThan(0);
        assertAllInsideClip(c2d, 'Canvas2D drawHordeSpecialFx straddling edge heat bolt');

        // Off-highway drawHordeSpecialFx heat bolt emits 0 vertices on Canvas2D
        c2d.clear();
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(-120, 360, -100, 420, s.accessibility, 'heat');
        s.hordeSpecialFx.update(175, s.accessibility);
        s.drawHordeSpecialFx(c2d as unknown as RecordingWebGLGraphics, true);
        assertZeroDraws(c2d, 'Canvas2D drawHordeSpecialFx off-highway');

        // Part C: NaN bounds, inverted/degenerate bounds & NaN vertex/coord guards -> STRICTLY ZERO Graphics calls!
        const assertZeroGraphicsCalls = (g: RecordingCanvas2DGraphics, label: string): void => {
          assertZeroDraws(g, label);
          expect(g.fillStyleCalls, `${label}: 0 fillStyle`).toBe(0);
          expect(g.lineStyleCalls, `${label}: 0 lineStyle`).toBe(0);
        };
        const badBoundsList: ReadonlyArray<{
          readonly label: string;
          readonly b: { minX: number; maxX: number; minY: number; maxY: number };
        }> = [
          { label: 'minX=NaN', b: { minX: Number.NaN, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y } },
          { label: 'maxX=NaN', b: { minX: ROAD_LEFT, maxX: Number.NaN, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y } },
          { label: 'minY=NaN', b: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: Number.NaN, maxY: DEFENSE_LINE_Y } },
          { label: 'maxY=NaN', b: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: Number.NaN } },
          { label: 'minX===maxX', b: { minX: 270, maxX: 270, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y } },
          { label: 'minX>maxX', b: { minX: 320, maxX: 220, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y } },
          { label: 'minY===maxY', b: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 360, maxY: 360 } },
          { label: 'minY>maxY', b: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 420, maxY: 300 } },
        ];
        const validPoly = new Float64Array([250, 340, 290, 340, 290, 380, 250, 380]);
        const nanPoly = new Float64Array([250, 340, Number.NaN, 340, 290, 380, 250, 380]);

        for (const { label, b } of badBoundsList) {
          c2d.clear();
          expect(fillClippedTriangleCanvas2D(c2dAsh, 250, 340, 290, 340, 270, 380, b.minX, b.maxX, b.minY, b.maxY)).toBe(false);
          expect(fillClippedQuadCanvas2D(c2dAsh, 250, 340, 290, 340, 290, 380, 250, 380, b.minX, b.maxX, b.minY, b.maxY)).toBe(false);
          expect(fillClippedStyledQuadCanvas2D(c2dAsh, 250, 340, 290, 340, 290, 380, 250, 380, b.minX, b.maxX, b.minY, b.maxY, 0x38a89d, 0.9, false)).toBe(false);
          expect(fillClippedConvexPolyCanvas2D(c2dAsh, validPoly, 4, b)).toBe(false);
          fillAshlingThickLineFast(c2dAsh, 250, 340, 290, 380, 2.4, 0x38a89d, 0.9, b);
          fillSceneThickLineFast(c2dScene, 250, 340, 290, 380, 2.4, 0x38a89d, 0.9, b);
          fillPolyDisk(c2dScene, 270, 360, 16, 12, b);
          drawPrecomputedRingFast(c2dScene, 270, 360, 16, 12, 2.4, 0x38a89d, 0.9, b);
          assertZeroGraphicsCalls(c2d, `badBounds(${label})`);
        }

        // NaN vertices / coords / non-integer count / non-positive alpha/width/radius -> 0 Graphics calls
        c2d.clear();
        expect(fillClippedTriangleCanvas2D(c2dAsh, Number.NaN, 340, 290, 340, 270, 380, clipBounds.minX, clipBounds.maxX, clipBounds.minY, clipBounds.maxY)).toBe(false);
        expect(fillClippedTriangleCanvas2D(c2dAsh, 250, 340, 290, Number.NaN, 270, 380, clipBounds.minX, clipBounds.maxX, clipBounds.minY, clipBounds.maxY)).toBe(false);
        expect(fillClippedQuadCanvas2D(c2dAsh, 250, 340, 290, 340, Number.NaN, 380, 250, 380, clipBounds.minX, clipBounds.maxX, clipBounds.minY, clipBounds.maxY)).toBe(false);
        expect(fillClippedStyledQuadCanvas2D(c2dAsh, 250, 340, 290, 340, 290, 380, 250, Number.NaN, clipBounds.minX, clipBounds.maxX, clipBounds.minY, clipBounds.maxY, 0x38a89d, 0.9, false)).toBe(false);
        expect(fillClippedStyledQuadCanvas2D(c2dAsh, 250, 340, 290, 340, 290, 380, 250, 380, clipBounds.minX, clipBounds.maxX, clipBounds.minY, clipBounds.maxY, 0x38a89d, Number.NaN, false)).toBe(false);
        expect(fillClippedStyledQuadCanvas2D(c2dAsh, 250, 340, 290, 340, 290, 380, 250, 380, clipBounds.minX, clipBounds.maxX, clipBounds.minY, clipBounds.maxY, 0x38a89d, 0, false)).toBe(false);
        expect(fillClippedConvexPolyCanvas2D(c2dAsh, nanPoly, 4, clipBounds)).toBe(false);
        expect(fillClippedConvexPolyCanvas2D(c2dAsh, validPoly, 3.5, clipBounds)).toBe(false);
        expect(fillClippedConvexPolyCanvas2D(c2dAsh, validPoly, Number.NaN, clipBounds)).toBe(false);
        fillAshlingThickLineFast(c2dAsh, Number.NaN, 340, 290, 380, 2.4, 0x38a89d, 0.9, clipBounds);
        fillAshlingThickLineFast(c2dAsh, 250, 340, 290, 380, Number.NaN, 0x38a89d, 0.9, clipBounds);
        fillAshlingThickLineFast(c2dAsh, 250, 340, 290, 380, 2.4, 0x38a89d, Number.NaN, clipBounds);
        fillAshlingThickLineFast(c2dAsh, 250, 340, 290, 380, 0, 0x38a89d, 0.9, clipBounds);
        fillAshlingThickLineFast(c2dAsh, 250, 340, 290, 380, 2.4, 0x38a89d, 0, clipBounds);
        fillSceneThickLineFast(c2dScene, Number.NaN, 340, 290, 380, 2.4, 0x38a89d, 0.9, clipBounds);
        fillSceneThickLineFast(c2dScene, 250, 340, 290, 380, Number.NaN, 0x38a89d, 0.9, clipBounds);
        fillSceneThickLineFast(c2dScene, 250, 340, 290, 380, 2.4, 0x38a89d, Number.NaN, clipBounds);
        fillSceneThickLineFast(c2dScene, 250, 340, 290, 380, -1, 0x38a89d, 0.9, clipBounds);
        fillSceneThickLineFast(c2dScene, 250, 340, 290, 380, 2.4, 0x38a89d, 0, clipBounds);
        fillPolyDisk(c2dScene, Number.NaN, 360, 16, 12, clipBounds);
        fillPolyDisk(c2dScene, 270, Number.NaN, 16, 12, clipBounds);
        fillPolyDisk(c2dScene, 270, 360, Number.NaN, 12, clipBounds);
        fillPolyDisk(c2dScene, 270, 360, 0, 12, clipBounds);
        drawPrecomputedRingFast(c2dScene, Number.NaN, 360, 16, 12, 2.4, 0x38a89d, 0.9, clipBounds);
        drawPrecomputedRingFast(c2dScene, 270, Number.NaN, 16, 12, 2.4, 0x38a89d, 0.9, clipBounds);
        drawPrecomputedRingFast(c2dScene, 270, 360, Number.NaN, 12, 2.4, 0x38a89d, 0.9, clipBounds);
        drawPrecomputedRingFast(c2dScene, 270, 360, 16, 12, Number.NaN, 0x38a89d, 0.9, clipBounds);
        drawPrecomputedRingFast(c2dScene, 270, 360, 16, 12, 2.4, 0x38a89d, Number.NaN, clipBounds);
        assertZeroGraphicsCalls(c2d, 'NaN vertices/coords & invalid params');

        // WebGL NaN guards parity for fillThickLineFast, fillPolyDisk & drawPrecomputedRingFast
        webgl.clear();
        fillAshlingThickLineFast(webgl, Number.NaN, 340, 290, 380, 2.4, 0x38a89d, 0.9, clipBounds);
        fillSceneThickLineFast(webglScene, 250, Number.NaN, 290, 380, 2.4, 0x38a89d, 0.9, clipBounds);
        fillPolyDisk(webglScene, 270, 360, Number.NaN, 12, clipBounds);
        drawPrecomputedRingFast(webglScene, 270, Number.NaN, 16, 12, 2.4, 0x38a89d, 0.9, clipBounds);
        expect(webgl.triangles.length).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('22.3 [P2 Cat 5/2] swarm_lod protected allies distinguish #9 ash-warder (emerald-teal diamond crest pip) vs Boss escort_bulwark (sky-blue chevron only) with HP bar clearance, WCAG >= 3.0:1, monotonicity, and highway clipping', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.visualTimeMs = 185;

        const boss: Asher = {
          id: 22301,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 270,
          y: 320,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 110,
          escortDamageReduction: 0.25,
        };
        const warder: Asher = {
          id: 22302,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 210,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };
        const bossOnlyAlly: Asher = {
          id: 22303,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: 345,
          y: 320,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 12,
          hp: 20,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const warderAlly: Asher = {
          id: 22304,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: 155,
          y: 360,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 12,
          hp: 20,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const dualAlly: Asher = {
          ...warderAlly,
          id: 22305,
          x: 255,
          y: 360,
        };
        const smallWarderMite: Asher = {
          id: 22306,
          kind: 'ash-mite',
          name: '裂灰幼体',
          archetype: 'sprinter',
          x: 175,
          y: 360,
          vx: 0,
          vy: 92,
          speed: 92,
          radius: 8,
          hp: 6,
          maxHp: 12,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.05,
          contactDamage: 3,
          reward: 2,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };

        s.sim.ashers = [boss, warder, bossOnlyAlly, warderAlly, dualAlly, smallWarderMite];
        const flashLevels: ReadonlyArray<readonly [boolean, number]> = [
          [false, 0],
          [true, 0.25],
          [true, 0.5],
          [true, 1.0],
        ];
        const warderPipLums: number[] = [];

        for (const [fOn, fInt] of flashLevels) {
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.worldGfx.clear();
          s.renderWorld(1);

          // 1. Boss-only ally in swarm_lod: sky-blue chevron ONLY, ZERO emerald-teal crest, clears HP bar & hull
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, bossOnlyAlly, bossOnlyAlly.x, bossOnlyAlly.y, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);
          const bossChevTris = s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color));
          const bossTealTris = s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color));
          expect(bossChevTris.length).toBeGreaterThanOrEqual(4);
          expect(bossTealTris.length).toBe(0);
          const bossOuterTopY = bossOnlyAlly.y - (bossOnlyAlly.radius + 1.8) * 0.82;
          const bossHpBarRimBottom = bossOnlyAlly.y - bossOnlyAlly.radius - 15 + 4 + 1.5;
          for (const tri of bossChevTris) {
            expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThan(bossHpBarRimBottom);
            expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThan(bossOuterTopY);
          }

          // 2. #9 ash-warder allies (both r=12 ash-dragger AND small r=8 ash-mite) in swarm_lod:
          // BOTH chevron (4 tris) + diamond crest pip (2 tris) tinted emerald-teal, STRICTLY ZERO sky-blue triangles,
          // and ALL Bulwark triangles clear BOTH lodHpBarRimBottom AND outerTopY!
          for (const ally of [warderAlly, smallWarderMite] as const) {
            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, ally, ally.x, ally.y, 120, 'swarm_lod');
            expect(s.worldGfx.strokePathCount).toBe(0);
            const warderTealTris = s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color));
            const warderSkyTris = s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color));
            expect(
              warderTealTris.length,
              `swarm_lod ${ally.kind} (r=${ally.radius}) emerald-teal chevron+pip >= 6 tris @ fOn=${fOn},fInt=${fInt}`,
            ).toBeGreaterThanOrEqual(6);
            expect(
              warderSkyTris.length,
              `swarm_lod ${ally.kind} (r=${ally.radius}) emits ZERO sky-blue tris @ fOn=${fOn},fInt=${fInt}`,
            ).toBe(0);

            const outerTopY = ally.y - (ally.radius + 1.8) * 0.82;
            const lodHpBarRimBottom = ally.y - ally.radius - 15 + 4 + 1.5;
            for (const tri of warderTealTris) {
              const triMinY = Math.min(tri.y0, tri.y1, tri.y2);
              const triMaxY = Math.max(tri.y0, tri.y1, tri.y2);
              expect(triMinY, `${ally.kind} r=${ally.radius} Bulwark tri clears HP bar rim`).toBeGreaterThan(lodHpBarRimBottom);
              expect(triMaxY, `${ally.kind} r=${ally.radius} Bulwark tri clears hull top`).toBeLessThan(outerTopY);
              for (const bg of [SHOULDER_HEX, ASPHALT_HEX, MID_ROAD_HEX, ROAD_LINE_HEX, ROAD_LINE_1_AURA_OFF, ROAD_LINE_2_AURA_OFF]) {
                expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
              }
            }
            if (ally.id === warderAlly.id) {
              warderPipLums.push(
                Math.max(...warderTealTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ROAD_LINE_HEX)))),
              );
            }
          }

          // 3. Dual-protected ally: warder DR 0.32 >= boss DR 0.25 -> emerald-teal chevron+pip (>= 6 tris), ZERO sky-blue!
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, dualAlly, dualAlly.x, dualAlly.y, 120, 'swarm_lod');
          expect(s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color)).length).toBeGreaterThanOrEqual(6);
          expect(s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color)).length).toBe(0);
        }

        expect(warderPipLums[0]!).toBeLessThan(warderPipLums[warderPipLums.length - 1]!);
        for (let i = 1; i < warderPipLums.length; i += 1) {
          expect(warderPipLums[i]!).toBeGreaterThan(warderPipLums[i - 1]!);
        }

        // Tie-break inversion in swarm_lod: Boss DR 0.40 > warder DR 0.32 -> dualAlly drops emerald-teal crest
        boss.escortDamageReduction = 0.4;
        s.worldGfx.clear();
        s.renderWorld(1);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, dualAlly, dualAlly.x, dualAlly.y, 120, 'swarm_lod');
        expect(s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color)).length).toBe(0);
        expect(s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color)).length).toBeGreaterThanOrEqual(4);

        // Highway clipping at top-left edge in swarm_lod
        const edgeWarder: Asher = { ...warder, id: 22310, x: ROAD_LEFT + 20, y: TOP_ENGAGE_Y + 20 };
        const edgeAlly: Asher = { ...warderAlly, id: 22311, x: ROAD_LEFT + 2, y: TOP_ENGAGE_Y + 2 };
        s.sim.ashers = [edgeWarder, edgeAlly];
        s.worldGfx.clear();
        s.renderWorld(1);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, edgeAlly, edgeAlly.x, edgeAlly.y, 120, 'swarm_lod');
        expect(s.worldGfx.strokePathCount).toBe(0);
        for (const tri of s.worldGfx.triangles) {
          for (const x of [tri.x0, tri.x1, tri.x2]) {
            expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          }
          for (const y of [tri.y0, tri.y1, tri.y2]) {
            expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('22.4 [P1 Cat 2] #9 ash-warder Bulwark field, collapse ring, protected member rim, diamond pip & shield bar rim clear WCAG >= 3.0:1 over #333845 blended with 1 AND 2 overlapping #9 teal aura discs (strictly monotonic 0/5/25/50/100%)', () => {
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const auraBgs = [ROAD_LINE_HEX, ROAD_LINE_1_AURA_OFF, ROAD_LINE_2_AURA_OFF] as const;
      const sweep: ReadonlyArray<readonly [boolean, number]> = [
        [false, 0],
        [true, 0.05],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ];

      // 1. drawAshWarderBulwarkField (outer ring >= 0.88, hex lattice >= 0.90, vertex diamonds)
      const fieldGfx = new RecordingWebGLGraphics();
      const fieldRingLums: number[] = [];
      const fieldHexLums: number[] = [];
      for (const [fOn, fInt] of sweep) {
        fieldGfx.clear();
        drawAshWarderBulwarkField(fieldGfx, 270, 360, 101.25, fOn, fInt, 185, clipBounds);
        const outerRingTris = fieldGfx.triangles.slice(24, 56);
        const hexTris = fieldGfx.triangles.slice(56, 68);
        const diamondTris = fieldGfx.triangles.slice(68, 80);
        expect(outerRingTris[0]!.alpha).toBeGreaterThanOrEqual(0.88 - 1e-6);
        expect(hexTris[0]!.alpha).toBeGreaterThanOrEqual(0.9 - 1e-6);
        for (const tri of [...outerRingTris, ...hexTris, ...diamondTris]) {
          for (const bg of auraBgs) {
            expect(
              contrastRatioHex(tri.color, tri.alpha, bg),
              `field fOn=${fOn} fInt=${fInt} color=0x${tri.color.toString(16)} alpha=${tri.alpha} bg=0x${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }
        fieldRingLums.push(hexRelLum(blendOverBg(outerRingTris[0]!.color, outerRingTris[0]!.alpha, ROAD_LINE_2_AURA_OFF)));
        fieldHexLums.push(hexRelLum(blendOverBg(hexTris[0]!.color, hexTris[0]!.alpha, ROAD_LINE_2_AURA_OFF)));
      }
      for (const series of [fieldRingLums, fieldHexLums]) {
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!).toBeGreaterThan(series[i - 1]!);
        }
      }

      // 2. AshlingAuraCollapsePool.draw (collapsing hex ring >= 0.88 at onset & shards)
      const collapsePool = new AshlingAuraCollapsePool();
      const collapseGfx = new RecordingWebGLGraphics();
      const collapseLums: number[] = [];
      for (const [fOn, fInt] of sweep) {
        collapsePool.reset();
        collapsePool.triggerAuraCollapse(270, 360, 101.25);
        collapseGfx.clear();
        collapsePool.draw(collapseGfx, fOn, fInt, clipBounds);
        const ringTris = collapseGfx.triangles.slice(0, 12);
        const shardTris = collapseGfx.triangles.slice(12);
        expect(ringTris[0]!.alpha).toBeGreaterThanOrEqual(0.88 - 1e-6);
        for (const tri of [...ringTris, ...shardTris]) {
          for (const bg of auraBgs) {
            expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
          }
        }
        collapseLums.push(hexRelLum(blendOverBg(ringTris[0]!.color, ringTris[0]!.alpha, ROAD_LINE_2_AURA_OFF)));
      }
      for (let i = 1; i < collapseLums.length; i += 1) {
        expect(collapseLums[i]!).toBeGreaterThan(collapseLums[i - 1]!);
      }

      // 3. AshtideScene: #9 shield bar rim (>= 0.88), protected member rim & diamond pip (full-detail & swarm_lod, Boss & #9)
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.visualTimeMs = 185;
        s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };

        const warder: Asher = {
          id: 22401,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 210,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };
        const boss: Asher = {
          id: 22402,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 370,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 110,
          escortDamageReduction: 0.25,
        };
        const warderAlly: Asher = {
          id: 22403,
          kind: 'ash-dragger',
          name: '拖行灰者',
          archetype: 'crawler',
          x: 165,
          y: 360,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 12,
          hp: 50,
          maxHp: 50,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.1,
          contactDamage: 4,
          reward: 5,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const bossAlly: Asher = { ...warderAlly, id: 22404, x: 430 };

        s.sim.ashers = [warder, boss, warderAlly, bossAlly];
        s.worldGfx.clear();
        s.renderWorld(1);

        // #9 shield bar rim rect at Flash-OFF
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, warder, warder.x, warder.y, 1, 'elite');
        const shRim = s.worldGfx.rects.find((rc) => rc.color === 0x38a89d && rc.h === 6);
        expect(shRim).toBeDefined();
        expect(shRim!.alpha).toBeGreaterThanOrEqual(0.88 - 1e-6);
        for (const bg of auraBgs) {
          expect(contrastRatioHex(shRim!.color, shRim!.alpha, bg)).toBeGreaterThanOrEqual(3.0);
        }

        // Full-detail #9 ally (emerald-teal arc/chevron/pip >= 0.88) & Boss ally (sky-blue arc/chevron >= 0.76)
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, warderAlly, warderAlly.x, warderAlly.y, 1, 'standard');
        const fullWarderTris = s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color));
        expect(fullWarderTris.length).toBeGreaterThanOrEqual(18);
        for (const tri of fullWarderTris) {
          expect(tri.alpha).toBeGreaterThanOrEqual(0.88 - 1e-6);
          for (const bg of auraBgs) {
            expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
          }
        }

        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bossAlly, bossAlly.x, bossAlly.y, 1, 'standard');
        const fullBossTris = s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color));
        expect(fullBossTris.length).toBeGreaterThanOrEqual(16);
        for (const tri of fullBossTris) {
          expect(tri.alpha).toBeGreaterThanOrEqual(0.76 - 1e-6);
          for (const bg of auraBgs) {
            expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
          }
        }

        // swarm_lod Boss ally chevron (>= 0.76) & #9 ally emerald-teal chevron + pip (>= 0.88, ZERO sky-blue)
        // plus strict 0/5/25/50/100% monotonicity sweep for BOTH Boss member rim (full & swarm_lod) and #9 ally (full & swarm_lod)
        const fullBossLums: number[] = [];
        const lodBossLums: number[] = [];
        const lodWarderLums: number[] = [];
        for (const [fOn, fInt] of sweep) {
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.worldGfx.clear();
          s.renderWorld(1);

          // Full-detail Boss ally
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, bossAlly, bossAlly.x, bossAlly.y, 1, 'standard');
          const sweepFullBossTris = s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color));
          expect(sweepFullBossTris.length).toBeGreaterThanOrEqual(16);
          for (const tri of sweepFullBossTris) {
            expect(tri.alpha).toBeGreaterThanOrEqual(0.76 - 1e-6);
            for (const bg of auraBgs) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          fullBossLums.push(
            hexRelLum(blendOverBg(sweepFullBossTris[0]!.color, sweepFullBossTris[0]!.alpha, ROAD_LINE_2_AURA_OFF)),
          );

          // swarm_lod Boss ally
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, bossAlly, bossAlly.x, bossAlly.y, 120, 'swarm_lod');
          const lodBossTris = s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color));
          expect(lodBossTris.length).toBeGreaterThanOrEqual(4);
          expect(s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color)).length).toBe(0);
          for (const tri of lodBossTris) {
            expect(tri.alpha).toBeGreaterThanOrEqual(0.76 - 1e-6);
            for (const bg of auraBgs) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          lodBossLums.push(
            hexRelLum(blendOverBg(lodBossTris[0]!.color, lodBossTris[0]!.alpha, ROAD_LINE_2_AURA_OFF)),
          );

          // swarm_lod #9 ally emerald-teal chevron + diamond pip (>= 6 tris, 0 sky-blue, alpha >= 0.88, WCAG >= 3.0:1 over double-aura #333845)
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, warderAlly, warderAlly.x, warderAlly.y, 120, 'swarm_lod');
          const lodWarderTris = s.worldGfx.triangles.filter((t) => isEmeraldTeal(t.color));
          expect(lodWarderTris.length).toBeGreaterThanOrEqual(6);
          expect(s.worldGfx.triangles.filter((t) => isSkyBlueBulwark(t.color)).length).toBe(0);
          for (const tri of lodWarderTris) {
            expect(tri.alpha).toBeGreaterThanOrEqual(0.88 - 1e-6);
            for (const bg of auraBgs) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          lodWarderLums.push(
            hexRelLum(blendOverBg(lodWarderTris[0]!.color, lodWarderTris[0]!.alpha, ROAD_LINE_2_AURA_OFF)),
          );
        }
        for (const series of [fullBossLums, lodBossLums, lodWarderLums]) {
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThan(series[i - 1]!);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('22.5 [P1 Cat 2] #8 scorch-hexer heat bolt muzzle ring, traveling head disk & impact ring add 0x0d1015 dark backing and clear WCAG >= 3.0:1 over #2c303a, #333845 & #333845 + #9 aura in Flash-OFF with strict 0/5/25/50/75/100% monotonicity', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.fxGfx = new RecordingWebGLGraphics();
        const surfaces = [ASPHALT_HEX, MID_ROAD_HEX, ROAD_LINE_HEX, ROAD_LINE_1_AURA_OFF, ROAD_LINE_2_AURA_OFF] as const;
        const sweep: ReadonlyArray<readonly [boolean, number]> = [
          [false, 0],
          [true, 0.05],
          [true, 0.25],
          [true, 0.5],
          [true, 0.75],
          [true, 1.0],
        ];

        const muzzleLumsByBg: number[][] = surfaces.map(() => []);
        const headLumsByBg: number[][] = surfaces.map(() => []);
        const impactLumsByBg: number[][] = surfaces.map(() => []);
        const diamondLumsByBg: number[][] = surfaces.map(() => []);

        for (const [fOn, fInt] of sweep) {
          const a11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.accessibility = a11y;
          const flashVisible = fOn && fInt > 0;
          const effFlash = flashVisible ? fInt : 0;
          const expectedBoltColor =
            effFlash > 0
              ? (((Math.round(0xd9 + (0xfb - 0xd9) * effFlash) << 16) |
                  (Math.round(0x92 + (0xa8 - 0x92) * effFlash) << 8) |
                  Math.round(0x26 + (0x3c - 0x26) * effFlash)) >>>
                0)
              : 0xd99226;

          // 1. Muzzle onset (dt = 0ms)
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, flashVisible);
          expect(s.fxGfx.strokePathCount).toBe(0);
          const muzzleBacking = s.fxGfx.triangles.filter((t) => {
            const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 415);
            return t.color === 0x0d1015 && d > 7 && d < 20;
          });
          const muzzleColored = s.fxGfx.triangles.filter((t) => {
            const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 415);
            return t.color === expectedBoltColor && d > 7 && d < 20;
          });
          expect(muzzleBacking.length, `heat muzzle dark backing @ fOn=${fOn},fInt=${fInt}`).toBeGreaterThanOrEqual(20);
          expect(muzzleColored.length).toBeGreaterThanOrEqual(20);
          expect(
            Math.max(...muzzleBacking.map((t) => s.fxGfx.triangles.indexOf(t))),
          ).toBeLessThan(Math.min(...muzzleColored.map((t) => s.fxGfx.triangles.indexOf(t))));
          for (const tri of muzzleColored) {
            for (const bg of surfaces) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          for (let bIdx = 0; bIdx < surfaces.length; bIdx += 1) {
            muzzleLumsByBg[bIdx]!.push(
              hexRelLum(blendOverBg(muzzleColored[0]!.color, muzzleColored[0]!.alpha, surfaces[bIdx]!)),
            );
          }

          // 2. Mid-flight traveling head disk (dt = 90ms)
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
          s.hordeSpecialFx.update(90, a11y);
          const bolt = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as {
            readonly headX: number;
            readonly headY: number;
          };
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, flashVisible);
          expect(s.fxGfx.strokePathCount).toBe(0);
          const headBacking = s.fxGfx.triangles.filter(
            (t) => t.color === 0x0d1015 && Math.hypot((t.x0 + t.x1 + t.x2) / 3 - bolt.headX, (t.y0 + t.y1 + t.y2) / 3 - bolt.headY) < 8,
          );
          const headColored = s.fxGfx.triangles.filter(
            (t) => t.color === expectedBoltColor && Math.hypot((t.x0 + t.x1 + t.x2) / 3 - bolt.headX, (t.y0 + t.y1 + t.y2) / 3 - bolt.headY) < 8,
          );
          expect(headBacking.length, `heat head disk dark backing @ fOn=${fOn},fInt=${fInt}`).toBeGreaterThanOrEqual(6);
          expect(headColored.length).toBeGreaterThanOrEqual(6);
          expect(
            Math.max(...headBacking.map((t) => s.fxGfx.triangles.indexOf(t))),
          ).toBeLessThan(Math.min(...headColored.map((t) => s.fxGfx.triangles.indexOf(t))));
          for (const tri of headColored) {
            for (const bg of surfaces) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          for (let bIdx = 0; bIdx < surfaces.length; bIdx += 1) {
            headLumsByBg[bIdx]!.push(
              hexRelLum(blendOverBg(headColored[0]!.color, headColored[0]!.alpha, surfaces[bIdx]!)),
            );
          }

          // 3. Impact onset (dt = 172ms, right at 171ms onset peak): exact draw order is dark backing ring (-64..-40) -> colored ring (-40..-16) -> dark diamond backing (-16..-8) -> 4-edge inner thermal diamond (-8..)
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
          s.hordeSpecialFx.update(172, a11y);
          const impactBolt = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as {
            readonly impactRadius: number;
          };
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, flashVisible);
          expect(s.fxGfx.strokePathCount).toBe(0);
          expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(64);
          const impactBacking = s.fxGfx.triangles.slice(-64, -40);
          const impactColored = s.fxGfx.triangles.slice(-40, -16);
          const impactDiamondBacking = s.fxGfx.triangles.slice(-16, -8);
          const impactDiamond = s.fxGfx.triangles.slice(-8);
          expect(impactBacking.length, `heat impact ring dark backing @ fOn=${fOn},fInt=${fInt}`).toBe(24);
          expect(impactColored.length).toBe(24);
          expect(impactDiamondBacking.length).toBe(8);
          expect(impactDiamondBacking.every((t) => t.color === 0x0d1015)).toBe(true);
          expect(impactDiamond.length).toBe(8);
          for (const tri of impactBacking) {
            expect(tri.color).toBe(0x0d1015);
            const d = Math.hypot((tri.x0 + tri.x1 + tri.x2) / 3 - 270, (tri.y0 + tri.y1 + tri.y2) / 3 - 760);
            expect(Math.abs(d - impactBolt.impactRadius)).toBeLessThan(3.5);
          }
          for (const tri of impactColored) {
            expect(tri.color).toBe(expectedBoltColor);
            const d = Math.hypot((tri.x0 + tri.x1 + tri.x2) / 3 - 270, (tri.y0 + tri.y1 + tri.y2) / 3 - 760);
            expect(Math.abs(d - impactBolt.impactRadius)).toBeLessThan(3.5);
            for (const bg of surfaces) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          for (const tri of impactDiamond) {
            for (const bg of surfaces) {
              expect(contrastRatioHex(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
            }
          }
          for (let bIdx = 0; bIdx < surfaces.length; bIdx += 1) {
            impactLumsByBg[bIdx]!.push(
              hexRelLum(blendOverBg(impactColored[0]!.color, impactColored[0]!.alpha, surfaces[bIdx]!)),
            );
            diamondLumsByBg[bIdx]!.push(
              hexRelLum(blendOverBg(impactDiamond[0]!.color, impactDiamond[0]!.alpha, surfaces[bIdx]!)),
            );
          }
        }

        for (const group of [muzzleLumsByBg, headLumsByBg, impactLumsByBg, diamondLumsByBg]) {
          for (const series of group) {
            expect(series.length).toBe(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('22.6 [P2 Cat 2] #7 slag-aegis swarm_lod gates dorsal accent color on asher.shield > 0: cyan (0x5ea3cc->0x67e8f9) when shielded, warm-gold (0xd99226->0xfde68a) with ZERO cyan when unshielded', () => {
      const AEGIS_HULL_HEX = 0x262c36;
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();

        const baseAegis: Asher = {
          id: 22601,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 33,
          speed: 33,
          radius: 20,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 155,
          maxShield: 155,
          hardness: 0.95,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const unshieldedAegis: Asher = { ...baseAegis, id: 22602, shield: 0 };
        const sacSize = Math.max(3, baseAegis.radius * 0.34);
        const flashSweep: ReadonlyArray<readonly [boolean, number]> = [
          [false, 0],
          [true, 0.25],
          [true, 0.5],
          [true, 1.0],
        ];

        const unshieldedAccentLums: number[] = [];
        for (const [fOn, fInt] of flashSweep) {
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };

          // Shielded: cyan accent + front tower-shield bar
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, baseAegis, 270, 360, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);
          const shieldedAccent = s.worldGfx.rects.find(
            (rc) => Math.abs(rc.w - sacSize) < 0.05 && Math.abs(rc.h - sacSize) < 0.05 && rc.y < 360,
          );
          expect(shieldedAccent).toBeDefined();
          if (!fOn) expect(shieldedAccent!.color).toBe(0x5ea3cc);
          if (fOn && fInt === 1) expect(shieldedAccent!.color).toBe(0x67e8f9);

          // Unshielded (shield <= 0): warm-gold core accent (0xd99226 -> 0xfde68a), STRICTLY ZERO cyan rects/tris!
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, unshieldedAegis, 270, 360, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);
          const unshieldedAccent = s.worldGfx.rects.find(
            (rc) => Math.abs(rc.w - sacSize) < 0.05 && Math.abs(rc.h - sacSize) < 0.05 && rc.y < 360,
          );
          expect(unshieldedAccent).toBeDefined();
          if (!fOn) expect(unshieldedAccent!.color).toBe(0xd99226);
          if (fOn && fInt === 1) expect(unshieldedAccent!.color).toBe(0xfde68a);

          // Zero cyan anywhere in unshielded slag-aegis swarm_lod!
          expect(
            s.worldGfx.rects.some(
              (rc) => rc.color === 0x5ea3cc || rc.color === 0x67e8f9 || rc.color === 0x38bdf8,
            ),
            `unshielded slag-aegis swarm_lod must emit zero cyan rects @ fOn=${fOn},fInt=${fInt}`,
          ).toBe(false);
          expect(
            s.worldGfx.triangles.some(
              (t) => t.color === 0x5ea3cc || t.color === 0x67e8f9 || t.color === 0x38bdf8,
            ),
          ).toBe(false);

          for (const bg of [AEGIS_HULL_HEX, ASPHALT_HEX, ROAD_LINE_HEX]) {
            expect(contrastRatioHex(unshieldedAccent!.color, unshieldedAccent!.alpha, bg)).toBeGreaterThanOrEqual(4.0);
          }
          unshieldedAccentLums.push(
            hexRelLum(blendOverBg(unshieldedAccent!.color, unshieldedAccent!.alpha, AEGIS_HULL_HEX)),
          );
        }

        for (let i = 1; i < unshieldedAccentLums.length; i += 1) {
          expect(unshieldedAccentLums[i]!).toBeGreaterThan(unshieldedAccentLums[i - 1]!);
        }
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

  describe('23. Slice 4: #10 flare-skitter (T11)', () => {
    it('23.1 Data contract, resolveAshlingDefById, resolveAshlingDebutForTide(11), and EXPANSION_TIDE_REPLACEMENTS[11] vs live TIDES[10] + Yield-to-SSOT', () => {
      expect(EXPANSION_ASHLING_IDS).toEqual([
        'slag-aegis',
        'scorch-hexer',
        'ash-warder',
        'flare-skitter',
        'cinder-brood',
        'kiln-ram',
      ]);
      expect(EXPANSION_ASHLINGS).toHaveLength(6);

      const skitterDef = EXPANSION_ASHLING_BY_ID['flare-skitter'];
      expect(skitterDef).toBeDefined();
      expect(resolveAshlingDefById('flare-skitter')).toBe(skitterDef);
      expect(skitterDef).toMatchObject({
        id: 'flare-skitter',
        name: '燃爆疾虫',
        archetype: 'sprinter',
        hp: 26,
        shield: 0,
        shieldDamageReduction: 0,
        speed: 112,
        contactDamage: 14,
        attackRange: 0,
        attackCooldownSec: 0.6,
        turretHeatOnHit: 10,
        selfDestructOnAttack: true,
        armorHardness: 0.12,
        knockbackResist: 0.1,
        threatWeight: 1.55,
        visualRadius: 11,
        debutTide: 11,
        debutTitle: '新灰者登场 · 燃爆疾虫',
        debutCue: '高速触墙自爆14伤+10炮热 · 务必半路拦截',
        debutAccentHex: 0xfbbf24,
        debutSteadyAccentHex: 0xd99226,
      });
      expect(skitterDef!.debutCue.length).toBeLessThanOrEqual(24);
      expect(contrastRatioHex(skitterDef!.debutAccentHex, 1, 0x0c0f15)).toBeGreaterThanOrEqual(11.0);
      expect(
        contrastRatioHex(skitterDef!.debutSteadyAccentHex, 1, 0x0c0f15),
      ).toBeGreaterThanOrEqual(7.0);
      expect(contrastRatioHex(skitterDef!.debutAccentHex, 1, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        7.5,
      );
      expect(
        contrastRatioHex(skitterDef!.debutSteadyAccentHex, 1, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(5.0);

      // Originality terminology guard
      const forbidden =
        /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;
      for (const txt of [
        skitterDef!.id,
        skitterDef!.name,
        skitterDef!.debutTitle,
        skitterDef!.debutCue,
      ]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }

      // Debut metadata lookup on T11
      expect(ASHLING_DEBUT_BY_TIDE[11]?.ashlingId).toBe('flare-skitter');
      expect(resolveAshlingDebutForTide(11)).toEqual({
        ashlingId: 'flare-skitter',
        name: '燃爆疾虫',
        debutTide: 11,
        title: '新灰者登场 · 燃爆疾虫',
        cue: '高速触墙自爆14伤+10炮热 · 务必半路拦截',
        accentHex: 0xfbbf24,
        steadyAccentHex: 0xd99226,
      });

      // Sim spec forwarding via makeDataAsherSpec & makeAsherSpecFromDef
      const spec = makeDataAsherSpec('flare-skitter', 1);
      expect(spec).toEqual(makeAsherSpecFromDef(skitterDef!, 1));
      expect(spec.id).toBe('flare-skitter');
      expect(spec.archetype).toBe('sprinter');
      expect(spec.maxHp).toBe(26);
      expect(spec.maxShield).toBe(0);
      expect(spec.speed).toBe(84);
      expect(spec.radius).toBe(11);
      expect(spec.contactDamage).toBe(14);
      expect(spec.reward).toBe(19);
      expect(spec.hardness).toBeCloseTo(0.12, 6);
      expect(spec.kbResist).toBeCloseTo(0.1, 6);
      expect(spec.stopRange).toBe(0);
      expect(spec.turretHeatOnHit).toBe(10);
      expect(spec.selfDestructOnAttack).toBe(true);

      // Live TIDES[10] (Tide 11) exact replacement totals + zero unreduced remainder
      const t11Rule = EXPANSION_TIDE_REPLACEMENTS[11];
      expect(t11Rule).toBeDefined();
      const t11Base = TIDES[10]!;
      expect(t11Base.tideNumber).toBe(11);
      const t11Resolved = resolveExpansionTideSpawnGroups(11, t11Base.groups);
      expect(t11Resolved).not.toBe(t11Base.groups);

      const sumCount = (groups: typeof t11Base.groups): number =>
        groups.reduce((acc, g) => acc + g.count, 0);
      const sumByKind = (groups: typeof t11Base.groups, id: string): number =>
        groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
      const netSplitTotal = (groups: typeof t11Base.groups): number =>
        sumCount(groups) + sumByKind(groups, 'fissure-husk') * 2;
      const grossSplitTotal = (groups: typeof t11Base.groups): number =>
        sumCount(groups) + sumByKind(groups, 'fissure-husk') * 3;
      const rangedCount = (groups: typeof t11Base.groups): number =>
        sumByKind(groups, 'ember-spitter') + sumByKind(groups, 'scorch-hexer');

      // Live T11 baseline sanity
      expect(sumByKind(t11Base.groups, 'ash-dragger')).toBe(78);
      expect(sumByKind(t11Base.groups, 'cinder-dart')).toBe(18);
      expect(sumByKind(t11Base.groups, 'fissure-husk')).toBe(8);
      expect(sumByKind(t11Base.groups, 'slag-carapace')).toBe(3);
      expect(sumByKind(t11Base.groups, 'ember-spitter')).toBe(8);
      expect(sumCount(t11Base.groups)).toBe(115);
      expect(netSplitTotal(t11Base.groups)).toBe(131);
      expect(rangedCount(t11Base.groups)).toBe(8);

      // Resolved T11 exact per-species counts & ZERO unreduced remainder
      expect(sumByKind(t11Resolved, 'flare-skitter')).toBe(5);
      expect(sumByKind(t11Resolved, 'cinder-dart')).toBe(10);
      expect(sumByKind(t11Resolved, 'ash-dragger')).toBe(70);
      expect(sumByKind(t11Resolved, 'fissure-husk')).toBe(8);
      expect(sumByKind(t11Resolved, 'slag-carapace')).toBe(1);
      expect(sumByKind(t11Resolved, 'slag-aegis')).toBe(2);
      expect(sumByKind(t11Resolved, 'ash-warder')).toBe(2);
      expect(sumByKind(t11Resolved, 'ember-spitter')).toBe(6);
      expect(sumByKind(t11Resolved, 'scorch-hexer')).toBe(2);
      expect(sumCount(t11Resolved)).toBe(106);
      expect(sumCount(t11Resolved)).toBeLessThanOrEqual(sumCount(t11Base.groups));
      expect(netSplitTotal(t11Resolved)).toBe(122);
      expect(netSplitTotal(t11Resolved)).toBeLessThanOrEqual(netSplitTotal(t11Base.groups));
      expect(grossSplitTotal(t11Resolved)).toBe(130);
      expect(grossSplitTotal(t11Resolved)).toBeLessThanOrEqual(grossSplitTotal(t11Base.groups));
      expect(rangedCount(t11Resolved)).toBe(rangedCount(t11Base.groups));

      // getDefaultTideConfig(11) wires flare-skitter with hpScale 1.24 (round(26 * 1.24) = 32)
      const t11Config = getDefaultTideConfig(11);
      const flareGroup = t11Config.groups.find((g) => g.spec.id === 'flare-skitter');
      expect(flareGroup).toBeDefined();
      expect(flareGroup!.count).toBe(5);
      expect(flareGroup!.spec.maxHp).toBe(Math.round(26 * 1.24));
      expect(flareGroup!.spec.selfDestructOnAttack).toBe(true);
      expect(flareGroup!.spec.turretHeatOnHit).toBe(10);

      // Yield-to-SSOT guard on T11: full merge returns exact reference; partial merge injects only missing species
      const fullMergedT11 = [
        ...t11Base.groups,
        { ashlingId: 'flare-skitter', count: 5, startDelaySec: 1.2, intervalSec: 1.35 },
        { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
        { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.0, intervalSec: 4.4 },
        { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 1.4, intervalSec: 1.8 },
      ] as const;
      expect(resolveExpansionTideSpawnGroups(11, fullMergedT11)).toBe(fullMergedT11);

      const partialMergedT11 = [
        ...t11Base.groups,
        { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.5 },
        { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.0, intervalSec: 4.4 },
        { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 1.4, intervalSec: 1.8 },
      ] as const;
      const partialResolved = resolveExpansionTideSpawnGroups(11, partialMergedT11);
      expect(partialResolved).not.toBe(partialMergedT11);
      expect(sumByKind(partialResolved, 'flare-skitter')).toBe(5);
      expect(sumByKind(partialResolved, 'slag-aegis')).toBe(2);
      expect(sumByKind(partialResolved, 'ash-warder')).toBe(2);
      expect(sumByKind(partialResolved, 'scorch-hexer')).toBe(2);
    });

    it('23.2 Dual-outcome behavioral proof (mid-road intercept vs breach self-destruct + overheat clamp), survival-card interactions (#14/#15/#16), & T11 tactical proof', () => {
      const skitterSpec = makeDataAsherSpec('flare-skitter', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const killVentCard = UPGRADE_CARDS.find((c) =>
        c.ruleHook.effects.some((eff) => eff.kind === 'kill_heat_vent'),
      )!;
      const shrapnelCard = UPGRADE_CARDS.find((c) =>
        c.ruleHook.effects.some((eff) => eff.kind === 'corpse_shrapnel_burst'),
      )!;
      const aegisPlateCard = UPGRADE_CARDS.find((c) =>
        c.ruleHook.effects.some((eff) => eff.kind === 'regenerating_aegis_plate'),
      )!;
      const ventBarrierCard = UPGRADE_CARDS.find((c) =>
        c.ruleHook.effects.some((eff) => eff.kind === 'manual_vent_barrier'),
      )!;
      const counterSalvoCard = UPGRADE_CARDS.find((c) =>
        c.ruleHook.effects.some((eff) => eff.kind === 'hit_triggered_counter_salvo'),
      )!;
      expect(killVentCard).toBeDefined();
      expect(shrapnelCard).toBeDefined();
      expect(aegisPlateCard).toBeDefined();
      expect(ventBarrierCard).toBeDefined();
      expect(counterSalvoCard).toBeDefined();

      // -----------------------------------------------------------------------
      // Outcome A: Mid-road intercept / kill before DEFENSE_LINE_Y
      // -----------------------------------------------------------------------
      const interceptSim = createSimState(20201, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ damage: 60, maxHeat: 100, coolRate: 0, heatPerShot: 0 }),
        tideProvider: makeSoloTide(
          [
            { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            {
              spec: { ...draggerSpec, maxHp: 200, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X + 24],
            },
          ],
          11,
        ),
      });
      expect(applyUpgradeCard(interceptSim, killVentCard.id)).toBe(true);
      expect(applyUpgradeCard(interceptSim, shrapnelCard.id)).toBe(true);

      stepSim(interceptSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const skitterA = interceptSim.ashers.find((a) => a.kind === 'flare-skitter')!;
      const bystanderA = interceptSim.ashers.find((a) => a.kind === 'ash-dragger')!;
      skitterA.x = TURRET_X;
      skitterA.y = 400;
      skitterA.vy = 0;
      bystanderA.x = TURRET_X + 24;
      bystanderA.y = 400;
      interceptSim.turret.heat = 50;

      const allInterceptEvs = [
        ...stepSim(interceptSim, { aimX: TURRET_X, aimY: 400, holdFire: true }),
      ];
      for (let t = 0; t < 12 && interceptSim.projectiles.length > 0; t += 1) {
        allInterceptEvs.push(
          ...stepSim(interceptSim, { aimX: TURRET_X, aimY: 400, holdFire: false }),
        );
      }

      const killEvA = allInterceptEvs.find(
        (e): e is KillEvent => e.type === 'kill' && e.targetId === skitterA.id,
      );
      expect(killEvA).toBeDefined();
      expect(killEvA!.reward).toBe(19);
      expect(allInterceptEvs.some((e) => e.type === 'turret_hit')).toBe(false);
      expect(interceptSim.kills).toBe(1);
      expect(interceptSim.tideState.killedInTide).toBe(1);
      expect(interceptSim.tideState.breachedInTide).toBe(0);
      expect(interceptSim.scrap).toBe(19);
      expect(interceptSim.hp).toBe(500);
      expect(interceptSim.turret.heat).toBeLessThan(50); // kill_heat_vent refunded heat; 0 breach heat added
      expect(bystanderA.hp).toBeLessThan(bystanderA.maxHp); // corpse_shrapnel_burst fired cleanly

      // Scene-level Outcome A: mid-road intercept must NEVER fire volatile detonation FX or SFX
      const sceneA = new AshtideScene();
      sceneA.create();
      const sA = sceneA as unknown as SceneProbe;
      try {
        sA.worldGfx = new RecordingWebGLGraphics();
        sA.fxGfx = new RecordingWebGLGraphics();
        sA.hudGfx = new RecordingWebGLGraphics();
        const detFxSpyA = vi.spyOn(sA.hordeSpecialFx, 'triggerVolatileDetonation');
        const skitterDetAudioSpyA = vi.spyOn(sA.soundEngine, 'playFlareSkitterDetonate');
        const genericVolAudioSpyA = vi.spyOn(sA.soundEngine, 'playVolatileDetonate');
        sA.sim = createSimState(20202, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({ damage: 60, maxHeat: 100, coolRate: 0, heatPerShot: 0 }),
          tideProvider: makeSoloTide(
            [
              { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
              {
                spec: { ...draggerSpec, maxHp: 300, speed: 0 },
                count: 1,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [TURRET_X + 120],
              },
            ],
            11,
          ),
        });
        sA.pointerDownLeft = false;
        sA.pointerDownRight = true;
        sceneA.update(16, FIXED_DT_MS);
        const liveSkitterA = sA.sim.ashers.find((a) => a.kind === 'flare-skitter')!;
        liveSkitterA.x = TURRET_X;
        liveSkitterA.y = 420;
        sA.aimX = TURRET_X;
        sA.aimY = 420;
        sA.pointerDownRight = false;
        sA.pointerDownLeft = true;
        for (let f = 2; f <= 16 && sA.sim.ashers.some((a) => a.id === liveSkitterA.id); f += 1) {
          sceneA.update(f * 17, FIXED_DT_MS);
        }
        expect(sA.sim.kills).toBe(1);
        expect(sA.sim.hp).toBe(500);
        expect(sA.sim.turret.heat).toBe(0);
        expect(detFxSpyA).not.toHaveBeenCalled();
        expect(skitterDetAudioSpyA).not.toHaveBeenCalled();
        expect(genericVolAudioSpyA).not.toHaveBeenCalled();
        expect(sA.hordeSpecialFx.getActiveVolatileDetonationsView()).toHaveLength(0);
      } finally {
        sA.events.emit('shutdown');
      }

      // -----------------------------------------------------------------------
      // Outcome B: Breach / self-destruct at DEFENSE_LINE_Y (normal, overheat threshold, already-overheated, breachMult)
      // -----------------------------------------------------------------------
      const breachSim = createSimState(20203, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
        tideProvider: makeSoloTide(
          [
            { spec: skitterSpec, count: 4, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            {
              spec: { ...draggerSpec, maxHp: 200, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X + 20],
            },
          ],
          11,
        ),
      });
      expect(applyUpgradeCard(breachSim, killVentCard.id)).toBe(true);
      expect(applyUpgradeCard(breachSim, shrapnelCard.id)).toBe(true);
      for (let t = 0; t < 5; t += 1) {
        stepSim(breachSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const skittersB = breachSim.ashers.filter((a) => a.kind === 'flare-skitter');
      const bystanderB = breachSim.ashers.find((a) => a.kind === 'ash-dragger')!;
      expect(skittersB).toHaveLength(4);
      for (const s of skittersB) {
        s.y = 200;
      }
      bystanderB.x = TURRET_X + 20;
      bystanderB.y = DEFENSE_LINE_Y - 10;

      // B1. First breach: 14 damage + +10 heat, zero kill / reward / kill_heat_vent / corpse_shrapnel
      skittersB[0]!.y = DEFENSE_LINE_Y - 0.5;
      breachSim.turret.heat = 40;
      const b1Evs = stepSim(breachSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const th1 = b1Evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      expect(th1).toBeDefined();
      expect(th1!.attackKind).toBe('breach');
      expect(th1!.damage).toBe(14);
      expect(skittersB[0]!.hp).toBe(0);
      expect(breachSim.hp).toBe(486);
      expect(breachSim.turret.heat).toBe(50);
      expect(breachSim.turret.overheated).toBe(false);
      expect(b1Evs.some((e) => e.type === 'kill')).toBe(false);
      expect(breachSim.kills).toBe(0);
      expect(breachSim.tideState.killedInTide).toBe(0);
      expect(breachSim.scrap).toBe(0);
      expect(breachSim.tideState.breachedInTide).toBe(1);
      expect(bystanderB.hp).toBe(200);

      // B2. Second breach at heat = 95 -> triggers overheat (clamped to 100)
      skittersB[1]!.y = DEFENSE_LINE_Y - 0.5;
      breachSim.turret.heat = 95;
      const b2Evs = stepSim(breachSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const ov2 = b2Evs.find((e): e is OverheatEvent => e.type === 'overheat');
      expect(ov2?.entered).toBe(true);
      expect(breachSim.turret.heat).toBe(100);
      expect(breachSim.turret.overheated).toBe(true);
      expect(breachSim.hp).toBe(472);
      expect(breachSim.tideState.breachedInTide).toBe(2);

      // B3. Third breach while ALREADY overheated -> does NOT jump heat or reset overheat lock
      breachSim.turret.heat = 60;
      breachSim.turret.overheatExtraLockTicks = 25;
      skittersB[2]!.y = DEFENSE_LINE_Y - 0.5;
      const b3Evs = stepSim(breachSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(b3Evs.some((e) => e.type === 'overheat' && e.entered)).toBe(false);
      expect(breachSim.turret.overheated).toBe(true);
      expect(breachSim.turret.heat).toBeLessThanOrEqual(60);
      expect(breachSim.turret.overheatExtraLockTicks).toBeLessThanOrEqual(25);
      expect(breachSim.hp).toBe(458);
      expect(breachSim.tideState.breachedInTide).toBe(3);

      // B4. Fourth breach with breachDamageMultiplier = 1.5 -> deals round(14 * 1.5) = 21 dmg
      breachSim.cardMods.breachDamageMultiplier = 1.5;
      skittersB[3]!.y = DEFENSE_LINE_Y - 0.5;
      const b4Evs = stepSim(breachSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const th4 = b4Evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      expect(th4?.damage).toBe(21);
      expect(breachSim.hp).toBe(437);
      expect(breachSim.tideState.breachedInTide).toBe(4);

      // Scene-level Outcome B: breach calls triggerVolatileDetonation(..., 10) & playFlareSkitterDetonate(true) once
      const sceneB = new AshtideScene();
      sceneB.create();
      const sB = sceneB as unknown as SceneProbe;
      try {
        sB.worldGfx = new RecordingWebGLGraphics();
        sB.fxGfx = new RecordingWebGLGraphics();
        sB.hudGfx = new RecordingWebGLGraphics();
        const detFxSpyB = vi.spyOn(sB.hordeSpecialFx, 'triggerVolatileDetonation');
        const detAudioSpyB = vi.spyOn(sB.soundEngine, 'playFlareSkitterDetonate');
        sB.sim = createSimState(20204, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
          tideProvider: makeSoloTide(
            [
              { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
              {
                spec: { ...draggerSpec, maxHp: 300, speed: 0 },
                count: 1,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [TURRET_X + 120],
              },
            ],
            11,
          ),
        });
        sB.pointerDownLeft = false;
        sB.pointerDownRight = true;
        sceneB.update(16, FIXED_DT_MS);
        const liveSkitterB = sB.sim.ashers.find((a) => a.kind === 'flare-skitter')!;
        liveSkitterB.y = DEFENSE_LINE_Y - 0.5;
        sceneB.update(33, FIXED_DT_MS);

        expect(detFxSpyB).toHaveBeenCalledTimes(1);
        expect(detFxSpyB.mock.calls[0]![4]).toBe(10);
        expect(detAudioSpyB).toHaveBeenCalledTimes(1);
        expect(sB.sim.hp).toBe(486);
        expect(sB.sim.turret.heat).toBe(10);
        expect(sB.sim.tideState.breachedInTide).toBe(1);
      } finally {
        sB.events.emit('shutdown');
      }

      // -----------------------------------------------------------------------
      // Survival-Card Interactions (#14 regenerating_aegis_plate, #16 manual_vent_barrier, #15 hit_triggered_counter_salvo)
      // -----------------------------------------------------------------------

      // S1. #14 regenerating_aegis_plate: blocks BOTH 14 dmg AND +10 heat, emits turret_hit { damage: 0, blockedByAegis: true }, skitter still self-destructs (hp = 0)
      const aegisSim = createSimState(20205, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
        tideProvider: makeSoloTide(
          [
            { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            {
              spec: { ...draggerSpec, maxHp: 200, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X + 120],
            },
          ],
          11,
        ),
      });
      expect(applyUpgradeCard(aegisSim, aegisPlateCard.id)).toBe(true);
      expect(aegisSim.cardMods.aegisReady).toBe(true);
      const aegisHpBefore = aegisSim.hp;
      stepSim(aegisSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const skitterS1 = aegisSim.ashers.find((a) => a.kind === 'flare-skitter')!;
      skitterS1.y = DEFENSE_LINE_Y - 0.5;
      aegisSim.turret.heat = 40;
      const s1Evs = stepSim(aegisSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const thS1 = s1Evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      expect(thS1).toBeDefined();
      expect(thS1!.targetId).toBe(skitterS1.id);
      expect(thS1!.attackKind).toBe('breach');
      expect(thS1!.damage).toBe(0);
      expect(thS1!.blockedByAegis).toBe(true);
      expect(aegisSim.hp).toBe(aegisHpBefore);
      expect(aegisSim.turret.heat).toBe(40);
      expect(aegisSim.cardMods.aegisReady).toBe(false);
      expect(skitterS1.hp).toBe(0);
      expect(aegisSim.ashers.some((a) => a.id === skitterS1.id)).toBe(false);
      expect(aegisSim.kills).toBe(0);
      expect(aegisSim.scrap).toBe(0);

      // S2. #16 manual_vent_barrier: absorbs 14 hull dmg while STILL applying +10 turret heat
      const barrierSim = createSimState(20206, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
        tideProvider: makeSoloTide(
          [
            { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            {
              spec: { ...draggerSpec, maxHp: 200, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X + 120],
            },
          ],
          11,
        ),
      });
      expect(applyUpgradeCard(barrierSim, ventBarrierCard.id)).toBe(true);
      stepSim(barrierSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const skitterS2 = barrierSim.ashers.find((a) => a.kind === 'flare-skitter')!;
      skitterS2.y = DEFENSE_LINE_Y - 0.5;
      barrierSim.cardMods.ventBarrierHp = 20;
      barrierSim.turret.heat = 40;
      const s2Evs = stepSim(barrierSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const thS2 = s2Evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      expect(thS2).toBeDefined();
      expect(thS2!.targetId).toBe(skitterS2.id);
      expect(thS2!.attackKind).toBe('breach');
      expect(thS2!.damage).toBe(0);
      expect(thS2!.blockedByAegis).toBeUndefined();
      expect(barrierSim.hp).toBe(500);
      expect(barrierSim.cardMods.ventBarrierHp).toBe(6);
      expect(barrierSim.turret.heat).toBe(50); // +10 heat STILL applied despite barrier absorbing all 14 dmg
      expect(skitterS2.hp).toBe(0);
      expect(barrierSim.ashers.some((a) => a.id === skitterS2.id)).toBe(false);

      // S3. #15 hit_triggered_counter_salvo: retargets nearest living enemy in range instead of targeting the self-destructed skitter
      const counterSim = createSimState(20207, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({
          damage: 60,
          maxHeat: 100,
          coolRate: 0,
          heatPerShot: 0,
          range: 900,
          projectileSpeed: 900,
        }),
        tideProvider: makeSoloTide(
          [
            { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            {
              spec: { ...draggerSpec, maxHp: 200, speed: 0 },
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X - 70, TURRET_X + 70],
            },
          ],
          11,
        ),
      });
      expect(applyUpgradeCard(counterSim, counterSalvoCard.id)).toBe(true);
      for (let t = 0; t < 3; t += 1) {
        stepSim(counterSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const skitterS3 = counterSim.ashers.find((a) => a.kind === 'flare-skitter')!;
      const draggersS3 = counterSim.ashers.filter((a) => a.kind === 'ash-dragger');
      expect(draggersS3).toHaveLength(2);
      const nearTarget = draggersS3[0]!;
      const farTarget = draggersS3[1]!;
      nearTarget.x = TURRET_X - 70;
      nearTarget.y = 520;
      farTarget.x = TURRET_X + 70;
      farTarget.y = 260;
      skitterS3.x = TURRET_X;
      skitterS3.y = DEFENSE_LINE_Y - 0.5;
      counterSim.turret.heat = 40;

      const s3Evs = stepSim(counterSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(counterSim.hp).toBe(486);
      expect(skitterS3.hp).toBe(0);
      expect(counterSim.ashers.some((a) => a.id === skitterS3.id)).toBe(false);
      // Counter-salvo resolves immediately against the nearest living enemy in range (nearTarget),
      // NOT the self-destructed skitter and NOT farTarget, and refunds canonical #15 survival-counter-salvo heat (2 in Commit 4I) before +10 breach heat (40 - 2 + 10 = 48).
      const counterHitNear = s3Evs.find(
        (e): e is HitEvent => e.type === 'hit' && e.targetId === nearTarget.id,
      );
      expect(counterHitNear).toBeDefined();
      expect(nearTarget.hp).toBeLessThan(200);
      expect(farTarget.hp).toBe(200);
      expect(s3Evs.some((e) => e.type === 'hit' && e.targetId === skitterS3.id)).toBe(false);
      expect(counterSim.turret.heat).toBe(40 - counterSim.cardMods.counterSalvoHeatRefund + 10);

      // -----------------------------------------------------------------------
      // Tactical proof on live Tide 11: intercepting flare-skitters vs letting them breach
      // -----------------------------------------------------------------------
      const runT11Tactic = (prioritizeSkitter: boolean) => {
        const st = createSimState(202611, {
          startTide: 11,
          totalTides: 11,
          enableUpgrades: false,
          maxHp: 2000,
          turretSpec: {
            ...DEFAULT_TURRET_SPEC,
            damage: 36,
            pierce: 0,
            fireRate: 9,
            heatPerShot: 3.4,
            maxHeat: 100,
            coolRate: 18,
            overheatCoolRate: 24,
            spreadRad: 0,
            critChance: 0,
          },
        });
        let overheatCount = 0;
        let skitterKills = 0;
        let skitterBreaches = 0;
        // Run 1350 ticks so late-spawning flare-skitters weaving cleanly behind slower front
        // ranks under Commit B v11 separation (non-crushing, zero stalls) reach DEFENSE_LINE_Y.
        for (let t = 0; t < 1350 && st.phase === 'combat'; t += 1) {
          const live = st.ashers.filter((a) => a.hp > 0 && a.y > 40);
          const skitters = live
            .filter((a) => a.kind === 'flare-skitter')
            .sort((a, b) => b.y - a.y);
          const hexers = live
            .filter((a) => a.kind === 'scorch-hexer')
            .sort((a, b) => b.y - a.y);
          const others = live
            .filter((a) => a.kind !== 'flare-skitter' && a.kind !== 'scorch-hexer')
            .sort((a, b) => b.y - a.y);
          const safeNonSkitter =
            hexers.find((h) =>
              skitters.every((sk) => Math.abs(sk.x - h.x) > 32 || sk.y < h.y),
            ) ??
            others.find((n) =>
              skitters.every((sk) => Math.abs(sk.x - n.x) > 32 || sk.y < n.y),
            ) ??
            others[0];
          const target = prioritizeSkitter
            ? (skitters[0] ?? hexers[0] ?? others[0])
            : safeNonSkitter;
          const skitterIdsBefore = new Set(skitters.map((a) => a.id));
          const evs = stepSim(st, {
            aimX: target?.x ?? TURRET_X,
            aimY: target?.y ?? 260,
            holdFire: target !== undefined && st.turret.heat < 91,
          });
          for (const ev of evs) {
            if (ev.type === 'overheat' && ev.entered) {
              overheatCount += 1;
            } else if (ev.type === 'kill' && ev.kind === 'flare-skitter') {
              skitterKills += 1;
            } else if (
              ev.type === 'turret_hit' &&
              ev.attackKind === 'breach' &&
              skitterIdsBefore.has(ev.targetId)
            ) {
              skitterBreaches += 1;
            }
          }
        }
        return {
          hullLost: st.maxHp - st.hp,
          overheatCount,
          skitterKills,
          skitterBreaches,
        };
      };

      const interceptRes = runT11Tactic(true);
      const ignoreRes = runT11Tactic(false);
      expect(interceptRes.skitterKills).toBe(5);
      expect(interceptRes.skitterBreaches).toBe(0);
      expect(ignoreRes.skitterBreaches).toBeGreaterThanOrEqual(4);
      expect(ignoreRes.hullLost).toBeGreaterThanOrEqual(interceptRes.hullLost + 56);
      expect(ignoreRes.overheatCount).toBeGreaterThan(interceptRes.overheatCount);
    });

    it('23.3 Silhouette & visual compliance: 8-vert convex CW bulbous hull, detail overlay (===30 tris, exact elite ===42 tris, WCAG >=3.01:1 vs all 4 dark road surfaces + 1x/2x #9 teal aura, Flash-OFF steady, strict per-layer 0/5/25/50/75/100% monotonicity, invalid/degenerate zero-draw guards, WebGL & Canvas2D clipBounds), swarm_lod & hitFlash', () => {
      const ALL_FOUR_ROAD_SURFACES = [0x1e2128, 0x25282f, 0x2c303a, 0x333845] as const;
      const ROAD_LINE_HEX = 0x333845;
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const skitterSnap = { kind: 'flare-skitter', shield: 0, maxShield: 0 };

      const lerpHexLocal = (a: number, b: number, t: number): number => {
        const k = Math.max(0, Math.min(1, t));
        const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
        const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
        const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
        return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
      };

      const buildWcagSurfacesForFlash = (effFlash: number): readonly number[] => {
        const auraDiscHex =
          effFlash > 0 ? lerpHexLocal(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
        const auraPeakAlpha = 0.06 + 0.08 * effFlash;
        const asphalt1 = blendOverBg(auraDiscHex, auraPeakAlpha, ASPHALT_HEX);
        const asphalt2 = blendOverBg(auraDiscHex, auraPeakAlpha, asphalt1);
        const roadLine1 = blendOverBg(auraDiscHex, auraPeakAlpha, ROAD_LINE_HEX);
        const roadLine2 = blendOverBg(auraDiscHex, auraPeakAlpha, roadLine1);
        return [
          ...ALL_FOUR_ROAD_SURFACES,
          asphalt1,
          asphalt2,
          roadLine1,
          roadLine2,
        ];
      };

      // A. 8-vert convex CW bulbous powder-sac beetle hull vs slender concave cinder-dart
      const out = new Float64Array(24);
      expect(writeExpansionAshlingHullVerts(skitterSnap, 270, 360, 0, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(skitterSnap, 270, 360, -4, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(skitterSnap, Number.NaN, 360, 11, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(skitterSnap, 270, 360, 11, 0, new Float64Array(8))).toBe(0);

      for (const stride of [-1.8, 0, 1.8, -99, 99]) {
        const count = writeExpansionAshlingHullVerts(skitterSnap, 270, 360, 11, stride, out);
        expect(count).toBe(8);
        let signedArea2 = 0;
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < count; i += 1) {
          const x0 = out[i * 2]!;
          const y0 = out[i * 2 + 1]!;
          const x1 = out[((i + 1) % count) * 2]!;
          const y1 = out[((i + 1) % count) * 2 + 1]!;
          const x2 = out[((i + 2) % count) * 2]!;
          const y2 = out[((i + 2) % count) * 2 + 1]!;
          signedArea2 += x0 * y1 - x1 * y0;
          const cross = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
          expect(cross).toBeGreaterThan(0); // strictly convex CW in screen coords (+Y down)
          if (x0 < minX) minX = x0;
          if (x0 > maxX) maxX = x0;
          if (y0 < minY) minY = y0;
          if (y0 > maxY) maxY = y0;
        }
        expect(signedArea2).toBeGreaterThan(0);
        const widthRatio = (maxX - minX) / 11;
        const heightRatio = (maxY - minY) / 11;
        expect(widthRatio).toBeCloseTo(2.36, 2);
        expect(heightRatio).toBeCloseTo(1.78, 2);
        expect(widthRatio / heightRatio).toBeGreaterThan(1.25); // clearly bulbous horizontal beetle
        const areaNorm = (signedArea2 * 0.5) / (11 * 11);
        expect(areaNorm).toBeGreaterThan(3.1); // plump carapace vs cinder-dart (~1.75 r^2)
      }

      // Compare silhouette metrics directly against cinder-dart & other expansion species
      const r = 11;
      const cinderVerts = [
        [-0.52, -0.88],
        [0, -0.64],
        [0.52, -0.88],
        [1.14, -0.16],
        [0.54, 0.36],
        [0, 1.26],
        [-0.54, 0.36],
        [-1.14, -0.16],
      ] as const;
      let cinderArea2 = 0;
      for (let i = 0; i < cinderVerts.length; i += 1) {
        const [x0, y0] = cinderVerts[i]!;
        const [x1, y1] = cinderVerts[(i + 1) % cinderVerts.length]!;
        cinderArea2 += x0 * y1 - x1 * y0;
      }
      const cinderAreaNorm = Math.abs(cinderArea2) * 0.5;
      const skitterCount = writeExpansionAshlingHullVerts(skitterSnap, 0, 0, r, 0, out);
      let skitterArea2 = 0;
      for (let i = 0; i < skitterCount; i += 1) {
        skitterArea2 +=
          out[i * 2]! * out[((i + 1) % skitterCount) * 2 + 1]! -
          out[((i + 1) % skitterCount) * 2]! * out[i * 2 + 1]!;
      }
      const skitterAreaNorm = (skitterArea2 * 0.5) / (r * r);
      expect(skitterAreaNorm / cinderAreaNorm).toBeGreaterThan(1.3);
      // cinder-dart is concave (rear notch + swept wings); flare-skitter is strictly convex bulbous beetle
      let cinderHasConcaveCorner = false;
      for (let i = 0; i < cinderVerts.length; i += 1) {
        const [x0, y0] = cinderVerts[i]!;
        const [x1, y1] = cinderVerts[(i + 1) % cinderVerts.length]!;
        const [x2, y2] = cinderVerts[(i + 2) % cinderVerts.length]!;
        if ((x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1) < 0) {
          cinderHasConcaveCorner = true;
        }
      }
      expect(cinderHasConcaveCorner).toBe(true);

      // Distinct from ash-warder (aspect 0.91), scorch-hexer (11 verts), slag-aegis (6/8 verts narrow)
      expect(writeExpansionAshlingHullVerts({ kind: 'scorch-hexer', shield: 0, maxShield: 0 }, 0, 0, 14, 0, out)).toBe(11);
      expect(writeExpansionAshlingHullVerts({ kind: 'slag-aegis', shield: 100, maxShield: 100 }, 0, 0, 20, 0, out)).toBe(6);
      const warderCount = writeExpansionAshlingHullVerts({ kind: 'ash-warder', shield: 48, maxShield: 48 }, 0, 0, 20, 0, out);
      expect(warderCount).toBe(8);
      let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity;
      for (let i = 0; i < warderCount; i += 1) {
        wMinX = Math.min(wMinX, out[i * 2]!);
        wMaxX = Math.max(wMaxX, out[i * 2]!);
        wMinY = Math.min(wMinY, out[i * 2 + 1]!);
        wMaxY = Math.max(wMaxY, out[i * 2 + 1]!);
      }
      expect((wMaxX - wMinX) / (wMaxY - wMinY)).toBeLessThan(1.0); // tall diamond vs wide bulbous beetle (>1.25)

      // B. drawFlareSkitterDetailOverlay: defensive finiteness/clipBounds zero-draw guards (WebGL + Canvas2D),
      //    === 30 tris (<= 32), 0 strokePath, WCAG >= 3.01 vs ALL 4 dark road surfaces + 1x/2x #9 teal aura,
      //    Flash-OFF time-invariant, strict PER-LAYER 0/5/25/50/75/100% monotonicity (at pulse trough AND peak), feature geometry & WebGL/Canvas2D highway clipping
      expect(FLARE_SKITTER_CORE_PULSE_HZ).toBeLessThan(2.0);
      expect(FLARE_SKITTER_STEADY_HEX).toBe(0xd99226);
      expect(FLARE_SKITTER_FLASH_OUTER_HEX).toBe(0xfba83c);
      expect(FLARE_SKITTER_STEADY_EYE_HEX).toBe(0xd99226);
      expect(FLARE_SKITTER_FLASH_EYE_HEX).toBe(0xfdba74);

      // Defensive zero-draw guards on invalid coords, r <= 0, and degenerate/NaN clipBounds (BOTH WebGL and Canvas2D)
      const invalidOverlayInputs: ReadonlyArray<{
        readonly label: string;
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly bounds?: { minX: number; maxX: number; minY: number; maxY: number };
      }> = [
        { label: 'r === 0', cx: 270, cy: 360, r: 0, bounds: clipBounds },
        { label: 'r < 0', cx: 270, cy: 360, r: -5, bounds: clipBounds },
        { label: 'r === NaN', cx: 270, cy: 360, r: Number.NaN, bounds: clipBounds },
        { label: 'cx === NaN', cx: Number.NaN, cy: 360, r: 11, bounds: clipBounds },
        { label: 'cy === Infinity', cx: 270, cy: Number.POSITIVE_INFINITY, r: 11, bounds: clipBounds },
        { label: 'clipBounds minX === maxX', cx: 270, cy: 360, r: 11, bounds: { minX: 270, maxX: 270, minY: 100, maxY: 600 } },
        { label: 'clipBounds minX > maxX', cx: 270, cy: 360, r: 11, bounds: { minX: 300, maxX: 200, minY: 100, maxY: 600 } },
        { label: 'clipBounds minY === maxY', cx: 270, cy: 360, r: 11, bounds: { minX: 100, maxX: 400, minY: 360, maxY: 360 } },
        { label: 'clipBounds minY > maxY', cx: 270, cy: 360, r: 11, bounds: { minX: 100, maxX: 400, minY: 500, maxY: 200 } },
        { label: 'clipBounds minX === NaN', cx: 270, cy: 360, r: 11, bounds: { minX: Number.NaN, maxX: 400, minY: 100, maxY: 600 } },
        { label: 'clipBounds maxX === Infinity', cx: 270, cy: 360, r: 11, bounds: { minX: 100, maxX: Number.POSITIVE_INFINITY, minY: 100, maxY: 600 } },
      ];
      for (const bad of invalidOverlayInputs) {
        const badWebGl = new RecordingWebGLGraphics();
        drawFlareSkitterDetailOverlay(badWebGl, bad.cx, bad.cy, bad.r, true, 1, 138, bad.bounds);
        expect(badWebGl.triangles.length, `WebGL tris for ${bad.label}`).toBe(0);
        expect(badWebGl.rects.length, `WebGL rects for ${bad.label}`).toBe(0);
        expect(badWebGl.strokePathCount, `WebGL strokePath for ${bad.label}`).toBe(0);

        let badCanvasCalls = 0;
        const badCanvas: AshlingVisualGraphicsLike = {
          fillStyle: () => { badCanvasCalls += 1; },
          lineStyle: () => { badCanvasCalls += 1; },
          fillRect: () => { badCanvasCalls += 1; },
          beginPath: () => { badCanvasCalls += 1; },
          moveTo: () => { badCanvasCalls += 1; },
          lineTo: () => { badCanvasCalls += 1; },
          closePath: () => { badCanvasCalls += 1; },
          fillPath: () => { badCanvasCalls += 1; },
          strokePath: () => { badCanvasCalls += 1; },
        };
        drawFlareSkitterDetailOverlay(badCanvas, bad.cx, bad.cy, bad.r, true, 1, 138, bad.bounds);
        expect(badCanvasCalls, `Canvas2D calls for ${bad.label}`).toBe(0);
      }

      const darkStructColors = new Set([0x1b1412, 0x1b1f27, 0x2c313c]);
      const flashSteps = [
        [false, 0],
        [true, 0.05],
        [true, 0.25],
        [true, 0.5],
        [true, 0.75],
        [true, 1.0],
      ] as const;

      // Check per-layer strict monotonicity at BOTH pulse peak (138ms) AND pulse trough (416ms) across all 4 dark road surfaces,
      // AND verify every glowing primitive clears WCAG >= 3.01:1 across ALL 4 dark road surfaces + 1x & 2x #9 ash-warder teal aura!
      for (const sampleTimeMs of [138, 416] as const) {
        const outerSacLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const innerCoreLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const rearVentLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const pincerTipLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const eyeLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);

        for (const [fOn, fInt] of flashSteps) {
          const effFlash = fOn ? fInt : 0;
          const expectedAmber =
            effFlash > 0
              ? lerpHexLocal(FLARE_SKITTER_STEADY_HEX, FLARE_SKITTER_FLASH_OUTER_HEX, effFlash)
              : FLARE_SKITTER_STEADY_HEX;
          const wcagSurfaces = buildWcagSurfacesForFlash(effFlash);

          const gfx = new RecordingWebGLGraphics();
          drawFlareSkitterDetailOverlay(gfx, 270, 360, 11, fOn, fInt, sampleTimeMs, clipBounds);
          expect(gfx.strokePathCount).toBe(0);
          expect(gfx.triangles.length).toBe(30);

          const glowingTris = gfx.triangles.filter((t) => !darkStructColors.has(t.color));
          expect(glowingTris.length).toBe(22); // 2 vent + 2 pincer tips + 12 outer ring + 4 outer hex + 2 inner diamond
          const eyeRects = gfx.rects.filter((rc) => !darkStructColors.has(rc.color));
          expect(eyeRects.length).toBe(2);

          // Separate every glowing layer cleanly (NEVER masking via Math.max across layers!)
          const tailVentTris = glowingTris.filter(
            (t) =>
              t.y0 < 360 - 11 * 0.72 &&
              t.y1 < 360 - 11 * 0.72 &&
              t.y2 < 360 - 11 * 0.72,
          );
          const pincerTipTris = glowingTris.filter(
            (t) =>
              t.y0 > 360 + 11 * 0.55 &&
              t.y1 > 360 + 11 * 0.55 &&
              t.y2 > 360 + 11 * 0.55,
          );
          const outerSacTris = gfx.triangles.slice(12, 28); // 12 hex ring + 4 hex sac
          const innerCoreTris = gfx.triangles.slice(28, 30); // 2 inner core diamond

          expect(tailVentTris.length).toBe(2);
          expect(pincerTipTris.length).toBe(2);
          expect(outerSacTris.length).toBe(16);
          expect(innerCoreTris.length).toBe(2);
          for (const tri of [...tailVentTris, ...pincerTipTris, ...outerSacTris]) {
            expect(tri.color).toBe(expectedAmber);
          }

          if (sampleTimeMs === 138) {
            const pincerDarkTris = gfx.triangles.filter(
              (t) =>
                t.color === 0x1b1f27 &&
                t.y0 > 360 + 11 * 0.55 &&
                t.y1 > 360 + 11 * 0.55 &&
                t.y2 > 360 + 11 * 0.55,
            );
            expect(pincerDarkTris.length).toBe(4);
          }

          for (const bgHex of wcagSurfaces) {
            for (const tri of glowingTris) {
              expect(
                contrastRatioHex(tri.color, tri.alpha, bgHex),
                `overlay tri WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
            for (const eye of eyeRects) {
              expect(
                contrastRatioHex(eye.color, eye.alpha, bgHex),
                `overlay eye WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }

          for (let sIdx = 0; sIdx < ALL_FOUR_ROAD_SURFACES.length; sIdx += 1) {
            const bgHex = ALL_FOUR_ROAD_SURFACES[sIdx]!;
            outerSacLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(outerSacTris[0]!.color, outerSacTris[0]!.alpha, bgHex)),
            );
            innerCoreLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(innerCoreTris[0]!.color, innerCoreTris[0]!.alpha, bgHex)),
            );
            rearVentLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(tailVentTris[0]!.color, tailVentTris[0]!.alpha, bgHex)),
            );
            pincerTipLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(pincerTipTris[0]!.color, pincerTipTris[0]!.alpha, bgHex)),
            );
            eyeLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(eyeRects[0]!.color, eyeRects[0]!.alpha, bgHex)),
            );
          }
        }

        // Assert strict 6-point monotonicity PER LAYER separately
        for (const layerSeriesBySurface of [
          outerSacLumBySurface,
          innerCoreLumBySurface,
          rearVentLumBySurface,
          pincerTipLumBySurface,
          eyeLumBySurface,
        ]) {
          for (const series of layerSeriesBySurface) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }
      }

      // Flash-OFF strict time invariance across multiple visualTimeMs values
      const steadyRef = new RecordingWebGLGraphics();
      drawFlareSkitterDetailOverlay(steadyRef, 270, 360, 11, false, 0, 0, clipBounds);
      for (const tMs of [138, 277, 500, 1234]) {
        const steadyCmp = new RecordingWebGLGraphics();
        drawFlareSkitterDetailOverlay(steadyCmp, 270, 360, 11, false, 0, tMs, clipBounds);
        expect(steadyCmp.triangles).toEqual(steadyRef.triangles);
        expect(steadyCmp.rects).toEqual(steadyRef.rects);
      }

      // Highway clipBounds enforcement on all 4 road borders (WebGL fast path AND Canvas2D fallback)
      for (const [ex, ey] of [
        [ROAD_LEFT + 2, 360],
        [ROAD_RIGHT - 2, 360],
        [270, TOP_ENGAGE_Y + 2],
        [270, DEFENSE_LINE_Y - 2],
      ] as const) {
        const edgeGfx = new RecordingWebGLGraphics();
        drawFlareSkitterDetailOverlay(edgeGfx, ex, ey, 11, true, 1, 138, clipBounds);
        expect(edgeGfx.strokePathCount).toBe(0);
        for (const t of edgeGfx.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
            expect(y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
          }
        }
        for (const rc of edgeGfx.rects) {
          expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }

        // Canvas2D fallback (no fillTriangle) must strictly clip all moveTo/lineTo/fillRect coords to clipBounds
        const pathPts: Array<{ x: number; y: number }> = [];
        const canvasRects: Array<{ x: number; y: number; w: number; h: number }> = [];
        const canvasFallback: AshlingVisualGraphicsLike = {
          fillStyle: () => {},
          lineStyle: () => {},
          fillRect: (x, y, w, h) => {
            canvasRects.push({ x, y, w, h });
          },
          beginPath: () => {},
          moveTo: (x, y) => {
            pathPts.push({ x, y });
          },
          lineTo: (x, y) => {
            pathPts.push({ x, y });
          },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {},
        };
        drawFlareSkitterDetailOverlay(canvasFallback, ex, ey, 11, true, 1, 138, clipBounds);
        expect(pathPts.length).toBeGreaterThan(0);
        for (const pt of pathPts) {
          expect(pt.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(pt.x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(pt.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(pt.y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
        for (const rc of canvasRects) {
          expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
      }

      // Completely outside clipBounds emits 0 draws on Canvas2D fallback
      let outsideCalls = 0;
      const outsideCanvas: AshlingVisualGraphicsLike = {
        fillStyle: () => {
          outsideCalls += 1;
        },
        lineStyle: () => {
          outsideCalls += 1;
        },
        fillRect: () => {
          outsideCalls += 1;
        },
        beginPath: () => {
          outsideCalls += 1;
        },
        moveTo: () => {
          outsideCalls += 1;
        },
        lineTo: () => {
          outsideCalls += 1;
        },
        closePath: () => {
          outsideCalls += 1;
        },
        fillPath: () => {
          outsideCalls += 1;
        },
        strokePath: () => {
          outsideCalls += 1;
        },
      };
      drawFlareSkitterDetailOverlay(outsideCanvas, ROAD_LEFT - 40, 360, 11, true, 1, 138, clipBounds);
      expect(outsideCalls).toBe(0);

      // C. AshtideScene exact elite tri count (===42), swarm_lod per-layer monotonicity & WCAG, & hitFlash compliance
      const sceneVis = new AshtideScene();
      sceneVis.create();
      const sV = sceneVis as unknown as SceneProbe;
      try {
        sV.worldGfx = new RecordingWebGLGraphics();
        const skitterEntity: Asher = {
          id: 9010,
          kind: 'flare-skitter',
          name: '燃爆疾虫',
          archetype: 'sprinter',
          x: 270,
          y: 320,
          vx: 0,
          vy: 84,
          radius: 11,
          hp: 26,
          maxHp: 26,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.12,
          speed: 84,
          contactDamage: 14,
          reward: 19,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 10,
          selfDestructOnAttack: true,
        };
        const dartEntity: Asher = {
          ...skitterEntity,
          id: 9011,
          kind: 'cinder-dart',
          name: '掠灰疾足',
          turretHeatOnHit: undefined,
          selfDestructOnAttack: undefined,
        };

        // Exact no-hitFlash elite triangle count === 42 (6 stroke + 6 fill + 30 overlay: proves fillConvexPolyFan + elite bracket skip + zero generic volatile-core double-draw)
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.visualTimeMs = 138;
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, skitterEntity, 270, 320, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        expect(sV.worldGfx.triangles.length).toBe(42);

        // swarm_lod Flash-OFF invariance, zero unmodulated flash colors, WCAG >= 3.01 vs #1b1412 & ALL 4 dark road surfaces + 1x/2x #9 teal aura,
        // and strict PER-LAYER 6-point monotonicity (hullStroke, outerDiamond, innerDiamond, eyes)
        const lodHullStrokeLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodOuterDiamondLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodInnerDiamondLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodEyeLumBySurface: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        let steadyLodTris: readonly RecordedTri[] = [];
        let steadyLodRects: readonly RecordedRect[] = [];

        for (const [fOn, fInt] of flashSteps) {
          const effFlash = fOn ? fInt : 0;
          const expectedAmber =
            effFlash > 0
              ? lerpHexLocal(FLARE_SKITTER_STEADY_HEX, FLARE_SKITTER_FLASH_OUTER_HEX, effFlash)
              : FLARE_SKITTER_STEADY_HEX;
          const wcagSurfaces = buildWcagSurfacesForFlash(effFlash);

          sV.accessibility = { ...sV.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          sV.visualTimeMs = 138;
          sV.worldGfx.clear();
          sV.drawAsher(sV.worldGfx, skitterEntity, 270, 320, 120, 'swarm_lod');
          expect(sV.worldGfx.strokePathCount).toBe(0);
          expect(sV.worldGfx.triangles.length).toBe(10); // 3 hullStroke + 3 hullFill + 2 outerDiamond + 2 innerDiamond
          expect(sV.worldGfx.rects.length).toBe(3); // 1 spine + 2 eyes

          // Dark shell spine 0x1b1f27 present
          expect(sV.worldGfx.rects[0]!.color).toBe(0x1b1f27);

          const hullStrokeTris = sV.worldGfx.triangles.slice(0, 3);
          const hullFillTris = sV.worldGfx.triangles.slice(3, 6);
          const outerDiamondTris = sV.worldGfx.triangles.slice(6, 8);
          const innerDiamondTris = sV.worldGfx.triangles.slice(8, 10);
          const eyeRects = sV.worldGfx.rects.slice(1, 3);

          for (const tri of hullStrokeTris) {
            expect(tri.color).toBe(expectedAmber);
          }
          for (const tri of hullFillTris) {
            expect(tri.color).toBe(0x1b1412);
          }
          for (const tri of outerDiamondTris) {
            expect(tri.color).toBe(expectedAmber);
          }

          const nonDarkTris = [...hullStrokeTris, ...outerDiamondTris, ...innerDiamondTris];
          for (const tri of nonDarkTris) {
            expect(contrastRatioHex(tri.color, tri.alpha, 0x1b1412)).toBeGreaterThanOrEqual(3.01);
            for (const bgHex of wcagSurfaces) {
              expect(
                contrastRatioHex(tri.color, tri.alpha, bgHex),
                `swarm_lod tri WCAG @ eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }
          for (const eye of eyeRects) {
            expect(contrastRatioHex(eye.color, eye.alpha, 0x1b1412)).toBeGreaterThanOrEqual(3.01);
            for (const bgHex of wcagSurfaces) {
              expect(
                contrastRatioHex(eye.color, eye.alpha, bgHex),
                `swarm_lod eye WCAG @ eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }

          if (!fOn) {
            // Zero unmodulated flash colors when Flash-OFF
            const forbiddenFlashColors = new Set([0xf97316, 0xfdba74, 0xfef08a, 0xf59e0b, 0xfba83c]);
            for (const tri of sV.worldGfx.triangles) {
              expect(forbiddenFlashColors.has(tri.color)).toBe(false);
            }
            for (const rc of sV.worldGfx.rects) {
              expect(forbiddenFlashColors.has(rc.color)).toBe(false);
            }
            steadyLodTris = [...sV.worldGfx.triangles];
            steadyLodRects = [...sV.worldGfx.rects];
            // Time-invariant at Flash-OFF
            sV.visualTimeMs = 555;
            sV.worldGfx.clear();
            sV.drawAsher(sV.worldGfx, skitterEntity, 270, 320, 120, 'swarm_lod');
            expect(sV.worldGfx.triangles).toEqual(steadyLodTris);
            expect(sV.worldGfx.rects).toEqual(steadyLodRects);
          }

          for (let sIdx = 0; sIdx < ALL_FOUR_ROAD_SURFACES.length; sIdx += 1) {
            const bgHex = ALL_FOUR_ROAD_SURFACES[sIdx]!;
            lodHullStrokeLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(hullStrokeTris[0]!.color, hullStrokeTris[0]!.alpha, bgHex)),
            );
            lodOuterDiamondLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(outerDiamondTris[0]!.color, outerDiamondTris[0]!.alpha, bgHex)),
            );
            lodInnerDiamondLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(innerDiamondTris[0]!.color, innerDiamondTris[0]!.alpha, bgHex)),
            );
            lodEyeLumBySurface[sIdx]!.push(
              hexRelLum(blendOverBg(eyeRects[0]!.color, eyeRects[0]!.alpha, bgHex)),
            );
          }
        }
        for (const layerSeriesBySurface of [
          lodHullStrokeLumBySurface,
          lodOuterDiamondLumBySurface,
          lodInnerDiamondLumBySurface,
          lodEyeLumBySurface,
        ]) {
          for (const series of layerSeriesBySurface) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }

        // Distinct from cinder-dart in swarm_lod
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, skitterEntity, 270, 320, 120, 'swarm_lod');
        const skitterLodTris = [...sV.worldGfx.triangles];
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, dartEntity, 270, 320, 120, 'swarm_lod');
        const dartLodTris = [...sV.worldGfx.triangles];
        expect(skitterLodTris.length).toBeGreaterThan(dartLodTris.length); // extra volatile diamond quads
        expect(skitterLodTris.some((t) => t.color === 0x1b1412)).toBe(true);
        expect(dartLodTris.some((t) => t.color === 0x2c313c)).toBe(true);

        // hitFlash on flare-skitter uses 8-vert bulbous hull cleanly clipped inside WORLD_HIGHWAY_CLIP_BOUNDS
        sV.hitFlashController.trigger(sV.getEntityIdKey(skitterEntity.id), 0.12, false);
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, skitterEntity, ROAD_LEFT + 4, 320, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        const flashTris = sV.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(flashTris.length).toBeGreaterThanOrEqual(4);
        for (const t of flashTris) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
        }
        expect(contrastRatioHex(FLARE_SKITTER_STEADY_HEX, 1, ROAD_LINE_HEX)).toBeGreaterThanOrEqual(
          4.5,
        );
      } finally {
        sV.events.emit('shutdown');
      }
    });

    it('23.4 ?tide=11 deterministic twin replay + JSON round-trip (hashSimState), T11 crowd separation, and AshtideScene T11 Debut Banner lifecycle', () => {
      // A. hashSimState sensitivity on pendingSpawns & live asher for selfDestructOnAttack + turretHeatOnHit
      const freshT11 = createSimState(20261211, {
        startTide: 11,
        totalTides: 11,
        enableUpgrades: false,
        maxHp: 5000,
      });
      const pendingIdx = freshT11.tideState.pendingSpawns.findIndex(
        (p) => p.spec.id === 'flare-skitter',
      );
      expect(pendingIdx).toBeGreaterThanOrEqual(0);
      const basePendingHash = hashSimState(freshT11);
      const origPending = freshT11.tideState.pendingSpawns[pendingIdx]!;
      freshT11.tideState.pendingSpawns[pendingIdx] = {
        ...origPending,
        spec: { ...origPending.spec, selfDestructOnAttack: false },
      };
      expect(hashSimState(freshT11)).not.toBe(basePendingHash);
      freshT11.tideState.pendingSpawns[pendingIdx] = {
        ...origPending,
        spec: { ...origPending.spec, turretHeatOnHit: 99 },
      };
      expect(hashSimState(freshT11)).not.toBe(basePendingHash);
      freshT11.tideState.pendingSpawns[pendingIdx] = origPending;
      expect(hashSimState(freshT11)).toBe(basePendingHash);

      // B. ?tide=11 deterministic twin replay + JSON round-trip
      const runTide11Replay = (seed: number) => {
        const state = createSimState(seed, {
          startTide: 11,
          totalTides: 11,
          enableUpgrades: false,
          maxHp: 5000,
        });
        const hashes: string[] = [];
        let sawFlareSkitter = false;
        let sawSlagAegis = false;
        let sawAshWarder = false;
        let sawScorchHexer = false;

        for (let t = 0; t < 420 && state.phase === 'combat'; t += 1) {
          const target = state.ashers
            .filter((a) => a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          stepSim(state, {
            aimX: target?.x ?? TURRET_X,
            aimY: target?.y ?? 260,
            holdFire: target !== undefined && t % 5 !== 0,
          });
          for (const a of state.ashers) {
            if (a.kind === 'flare-skitter') sawFlareSkitter = true;
            if (a.kind === 'slag-aegis') sawSlagAegis = true;
            if (a.kind === 'ash-warder') sawAshWarder = true;
            if (a.kind === 'scorch-hexer') sawScorchHexer = true;
          }
          hashes.push(hashSimState(state));
        }
        const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(roundTripped)).toBe(hashSimState(state));
        return { state, hashes, sawFlareSkitter, sawSlagAegis, sawAshWarder, sawScorchHexer };
      };

      const runA = runTide11Replay(20261211);
      const runB = runTide11Replay(20261211);
      expect(runA.sawFlareSkitter).toBe(true);
      expect(runA.sawSlagAegis).toBe(true);
      expect(runA.sawAshWarder).toBe(true);
      expect(runA.sawScorchHexer).toBe(true);
      expect(runA.hashes).toEqual(runB.hashes);

      // Verify live asher hashSimState sensitivity on flare-skitter unconditionally
      const liveHashProbe = createSimState(20261211, {
        startTide: 11,
        totalTides: 11,
        enableUpgrades: false,
        maxHp: 5000,
      });
      let liveSkitter: Asher | undefined;
      for (let t = 0; t < 180 && liveSkitter === undefined; t += 1) {
        stepSim(liveHashProbe, { aimX: TURRET_X, aimY: 260, holdFire: false });
        liveSkitter = liveHashProbe.ashers.find((a) => a.kind === 'flare-skitter');
      }
      expect(liveSkitter).toBeDefined();
      const h0 = hashSimState(liveHashProbe);
      liveSkitter!.selfDestructOnAttack = false;
      expect(hashSimState(liveHashProbe)).not.toBe(h0);
      liveSkitter!.selfDestructOnAttack = true;
      liveSkitter!.turretHeatOnHit = 42;
      expect(hashSimState(liveHashProbe)).not.toBe(h0);
      liveSkitter!.turretHeatOnHit = 10;
      expect(hashSimState(liveHashProbe)).toBe(h0);

      // C. Tide 11 crowd-separation invariant (0 crushed pairs < 0.55 sumR, 0 >=3s stalls)
      const sepState = createSimState(20261211, {
        startTide: 11,
        totalTides: 11,
        enableUpgrades: false,
        maxHp: 5000,
      });
      const engagedSinceTick = new Map<number, number>();
      const lastProgressY = new Map<number, { y: number; tick: number }>();
      let crushedCount = 0;
      let stalledCount = 0;
      let sawSkitterOnHighway = false;

      for (let tick = 1; tick <= 900 && sepState.phase === 'combat'; tick += 1) {
        stepSim(sepState, { aimX: TURRET_X, aimY: 260, holdFire: false });
        const active = sepState.ashers.filter(
          (a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6,
        );
        for (const a of active) {
          if (a.kind === 'flare-skitter') {
            sawSkitterOnHighway = true;
          }
          if (a.vy <= 0) {
            continue;
          }
          if (!engagedSinceTick.has(a.id)) {
            engagedSinceTick.set(a.id, tick);
            lastProgressY.set(a.id, { y: a.y, tick });
          } else {
            const prev = lastProgressY.get(a.id)!;
            if (a.y - prev.y >= 1.0) {
              lastProgressY.set(a.id, { y: a.y, tick });
            } else if (tick - prev.tick >= 180) {
              stalledCount += 1;
            }
          }
        }
        for (let i = 0; i < active.length; i += 1) {
          const a = active[i]!;
          if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
          for (let j = i + 1; j < active.length; j += 1) {
            const b = active[j]!;
            if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
            if (Math.hypot(a.x - b.x, a.y - b.y) < 0.55 * (a.radius + b.radius)) {
              crushedCount += 1;
            }
          }
        }
      }
      expect(sawSkitterOnHighway).toBe(true);
      expect(crushedCount).toBe(0);
      expect(stalledCount).toBe(0);

      // D. AshtideScene ?tide=11 Debut Banner lifecycle (wrapped in try/finally shutdown)
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?tide=11&seed=20261211' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const t11Scene = new AshtideScene();
      t11Scene.create();
      const s11 = t11Scene as unknown as SceneProbe;
      try {
        s11.worldGfx = new RecordingWebGLGraphics();
        s11.fxGfx = new RecordingWebGLGraphics();
        s11.hudGfx = new RecordingWebGLGraphics();

        expect(s11.sim.tide).toBe(11);
        expect(s11.ashlingDebutBanner.getViewState().active).toBe(false);
        // Hold right-click cooling so hands-free auto-fire does not snipe flare-skitter #1 before emergence
        s11.pointerDownRight = true;

        let t11EmergedTick = -1;
        let firstSkitterY = Number.NEGATIVE_INFINITY;
        for (let tick = 1; tick <= 600; tick += 1) {
          t11Scene.update(tick * 17, FIXED_DT_MS);
          const skitter = s11.sim.ashers
            .filter((a) => a.kind === 'flare-skitter' && a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          const active = s11.ashlingDebutBanner.getViewState().active;
          if (
            skitter === undefined ||
            skitter.y - skitter.radius < ASHLING_DEBUT_CLEAR_Y ||
            s11.bannerTimerMs > 0
          ) {
            expect(active).toBe(false);
          } else {
            expect(active).toBe(true);
            t11EmergedTick = tick;
            firstSkitterY = skitter.y;
            break;
          }
        }
        expect(t11EmergedTick).toBeGreaterThan(70);
        expect(firstSkitterY - 11).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
        expect(s11.ashlingDebutTitleLabel.visible).toBe(true);
        expect(s11.ashlingDebutTitleLabel.text).toBe('新灰者登场 · 燃爆疾虫');
        expect(s11.ashlingDebutCueLabel.text).toBe('高速触墙自爆14伤+10炮热 · 务必半路拦截');

        const view = s11.ashlingDebutBanner.getViewState();
        expect(view.ashlingId).toBe('flare-skitter');
        expect(view.accentHex).toBe(0xfbbf24);
        expect(view.steadyAccentHex).toBe(0xd99226);

        // Plate draws cleanly with zero strokePath
        const plateGfx = new RecordingWebGLGraphics();
        drawAshlingDebutBannerPlate(plateGfx, view, 540, true, 1);
        expect(plateGfx.strokePathCount).toBe(0);
        expect(plateGfx.rects.length).toBeGreaterThanOrEqual(4);

        // Dismiss cleanly on tide_clear
        s11.consumeSimEvents([{ type: 'tide_clear', tick: t11EmergedTick + 1, tide: 11 }]);
        expect(s11.ashlingDebutBanner.getViewState().active).toBe(false);
        expect(s11.ashlingDebutTitleLabel.visible).toBe(false);
      } finally {
        s11.events.emit('shutdown');
      }
    });
  });

  describe('Commit 14: Post-Commit-13 Visual C2-1/C2-2/C2-3 Audit Closure (#24.1-#24.3)', () => {
    const ROAD_LINE_HEX = 0x333845;

    const lerpHexColor = (a: number, b: number, t: number): number => {
      const k = Math.max(0, Math.min(1, t));
      const r1 = (a >>> 16) & 0xff;
      const g1 = (a >>> 8) & 0xff;
      const b1 = a & 0xff;
      const r2 = (b >>> 16) & 0xff;
      const g2 = (b >>> 8) & 0xff;
      const b2 = b & 0xff;
      const r = Math.round(r1 + (r2 - r1) * k);
      const g = Math.round(g1 + (g2 - g1) * k);
      const bl = Math.round(b1 + (b2 - b1) * k);
      return ((r << 16) | (g << 8) | bl) >>> 0;
    };

    const isEmeraldTeal = (hex: number): boolean => {
      const r8 = (hex >>> 16) & 0xff;
      const g8 = (hex >>> 8) & 0xff;
      const b8 = hex & 0xff;
      return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8;
    };

    const isSkyBlueBulwark = (hex: number): boolean => {
      const r8 = (hex >>> 16) & 0xff;
      const g8 = (hex >>> 8) & 0xff;
      const b8 = hex & 0xff;
      return r8 >= 90 && r8 <= 140 && g8 >= 180 && b8 >= 210 && b8 > g8;
    };

    const convexPolysOverlap = (
      a: ReadonlyArray<readonly [number, number]>,
      b: ReadonlyArray<readonly [number, number]>,
    ): boolean => {
      for (const poly of [a, b]) {
        for (let i = 0; i < poly.length; i += 1) {
          const p1 = poly[i]!;
          const p2 = poly[(i + 1) % poly.length]!;
          const nx = -(p2[1] - p1[1]);
          const ny = p2[0] - p1[0];
          let minA = Number.POSITIVE_INFINITY;
          let maxA = Number.NEGATIVE_INFINITY;
          for (const p of a) {
            const d = p[0] * nx + p[1] * ny;
            if (d < minA) minA = d;
            if (d > maxA) maxA = d;
          }
          let minB = Number.POSITIVE_INFINITY;
          let maxB = Number.NEGATIVE_INFINITY;
          for (const p of b) {
            const d = p[0] * nx + p[1] * ny;
            if (d < minB) minB = d;
            if (d > maxB) maxB = d;
          }
          if (maxA <= minB + 1e-6 || maxB <= minA + 1e-6) {
            return false;
          }
        }
      }
      return true;
    };

    it('24.1 [P1 Cat 2 / C2-1] Canvas2D full-detail drawAsher routes non-Boss hulls & elite markers through clipped paths inside [50,490]x[74,820] with ZERO strokePath()', () => {
      class RecordingCanvas2DGraphics {
        public vertices: Array<{ x: number; y: number }> = [];
        public rects: Array<{ x: number; y: number; w: number; h: number }> = [];
        public strokePathCalls = 0;
        public fillPathCalls = 0;

        public clear(): void {
          this.vertices.length = 0;
          this.rects.length = 0;
          this.strokePathCalls = 0;
          this.fillPathCalls = 0;
        }
        public fillStyle(_color: number, _alpha?: number): this {
          return this;
        }
        public lineStyle(_w: number, _color: number, _alpha?: number): this {
          return this;
        }
        public fillRect(x: number, y: number, w: number, h: number): this {
          this.rects.push({ x, y, w, h });
          return this;
        }
        public strokeRect(): this {
          return this;
        }
        public beginPath(): this {
          return this;
        }
        public moveTo(x: number, y: number): this {
          this.vertices.push({ x, y });
          return this;
        }
        public lineTo(x: number, y: number): this {
          this.vertices.push({ x, y });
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
      }

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.visualTimeMs = 185;
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

        const c2d = new RecordingCanvas2DGraphics();
        const c2dAsWorld = c2d as unknown as RecordingWebGLGraphics;

        const cases: ReadonlyArray<{
          label: string;
          asher: Asher;
          lodTier: 'elite' | 'standard';
        }> = [
          {
            label: '#7 slag-aegis shielded left-guardrail (x=70, y=360)',
            asher: {
              id: 24101,
              kind: 'slag-aegis',
              name: '炉盾前卫',
              archetype: 'armored',
              x: 70,
              y: 360,
              vx: 0,
              vy: 33,
              speed: 33,
              radius: 20,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 155,
              maxShield: 155,
              hardness: 0.95,
              contactDamage: 11,
              reward: 28,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
          },
          {
            label: '#7 slag-aegis unshielded right-guardrail (x=476, y=TOP_ENGAGE_Y)',
            asher: {
              id: 24102,
              kind: 'slag-aegis',
              name: '炉盾前卫',
              archetype: 'armored',
              x: 476,
              y: TOP_ENGAGE_Y,
              vx: 0,
              vy: 33,
              speed: 33,
              radius: 20,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 0,
              maxShield: 155,
              hardness: 0.15,
              contactDamage: 11,
              reward: 28,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
          },
          {
            label: '#8 scorch-hexer charging left-guardrail & top HUD (x=58, y=TOP_ENGAGE_Y)',
            asher: {
              id: 24103,
              kind: 'scorch-hexer',
              name: '炙喉热蚀',
              archetype: 'spitter',
              x: 58,
              y: TOP_ENGAGE_Y,
              vx: 0,
              vy: 0,
              speed: 43.5,
              radius: 14,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.18,
              contactDamage: 3,
              reward: 21,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
              turretHeatOnHit: 9,
              stopRange: DEFENSE_LINE_Y - TOP_ENGAGE_Y,
              rangedCooldownTicks: 5,
            },
            lodTier: 'elite',
          },
          {
            label: '#9 ash-warder top HUD edge (x=270, y=TOP_ENGAGE_Y)',
            asher: {
              id: 24104,
              kind: 'ash-warder',
              name: '灰幕护卫',
              archetype: 'armored',
              x: 270,
              y: TOP_ENGAGE_Y,
              vx: 0,
              vy: 28,
              speed: 28,
              radius: 20,
              hp: 72,
              maxHp: 72,
              armor: 0,
              shield: 48,
              maxShield: 48,
              hardness: 0.62,
              contactDamage: 6,
              reward: 26,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
              bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
            },
            lodTier: 'elite',
          },
          {
            label: 'base elite #3 slag-carapace straddling top-left corner (x=64, y=TOP_ENGAGE_Y)',
            asher: {
              id: 24105,
              kind: 'slag-carapace',
              name: '熔渣重壳',
              archetype: 'armored',
              x: 64,
              y: TOP_ENGAGE_Y,
              vx: 0,
              vy: 24,
              speed: 24,
              radius: 20,
              hp: 165,
              maxHp: 165,
              armor: 20,
              shield: 0,
              maxShield: 0,
              hardness: 0.8,
              contactDamage: 14,
              reward: 20,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
          },
          {
            label: 'base elite #4 ember-spitter straddling right guardrail (x=482, y=360)',
            asher: {
              id: 24106,
              kind: 'ember-spitter',
              name: '余烬喷吐者',
              archetype: 'spitter',
              x: 482,
              y: 360,
              vx: 0,
              vy: 40,
              speed: 40,
              radius: 14,
              hp: 40,
              maxHp: 40,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.2,
              contactDamage: 4,
              reward: 16,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
          },
          {
            label: 'base #1 ash-dragger straddling bottom wall (x=56, y=DEFENSE_LINE_Y - 4)',
            asher: {
              id: 24107,
              kind: 'ash-dragger',
              name: '拖行灰者',
              archetype: 'crawler',
              x: 56,
              y: DEFENSE_LINE_Y - 4,
              vx: 0,
              vy: 30,
              speed: 30,
              radius: 12,
              hp: 50,
              maxHp: 50,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.1,
              contactDamage: 4,
              reward: 5,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'standard',
          },
        ];

        for (const c of cases) {
          c2d.clear();
          s.drawAsher(c2dAsWorld, c.asher, c.asher.x, c.asher.y, 1, c.lodTier);
          expect(c2d.strokePathCalls, `${c.label}: ZERO Canvas2D strokePath()`).toBe(0);
          expect(c2d.vertices.length, `${c.label}: emits clipped Canvas2D hull vertices`).toBeGreaterThan(0);
          for (const v of c2d.vertices) {
            expect(v.x, `${c.label}: vx=${v.x.toFixed(2)} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(v.x, `${c.label}: vx=${v.x.toFixed(2)} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            expect(v.y, `${c.label}: vy=${v.y.toFixed(2)} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(v.y, `${c.label}: vy=${v.y.toFixed(2)} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
          for (const rc of c2d.rects) {
            expect(rc.x, `${c.label}: rx >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(rc.x + rc.w, `${c.label}: rx+rw <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            expect(rc.y, `${c.label}: ry >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(rc.y + rc.h, `${c.label}: ry+rh <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('24.2 [P1 Cat 2 / C2-2] Bulwark crown arc, Boss chevron & #9 diamond crest+wing pips NEVER self-collide, NEVER slice into #7/#8/#3/#1 hulls or #8 charging smokestacks, and strictly clear overhead HP bar rim', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

        const warder: Asher = {
          id: 24201,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 200,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 135, damageReduction: 0.32 },
        };
        const boss: Asher = {
          id: 24202,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 380,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 120,
          escortDamageReduction: 0.25,
        };

        s.sim.ashers = [warder, boss];
        s.worldGfx.clear();
        s.renderWorld(1);

        const baseTemplates: ReadonlyArray<{
          label: string;
          ally: Omit<Asher, 'id' | 'x'>;
          lodTier: 'elite' | 'standard';
        }> = [
          {
            label: '#7 slag-aegis shielded',
            ally: {
              kind: 'slag-aegis',
              name: '炉盾前卫',
              archetype: 'armored',
              y: 360,
              vx: 0,
              vy: 33,
              speed: 33,
              radius: 20,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 155,
              maxShield: 155,
              hardness: 0.95,
              contactDamage: 11,
              reward: 28,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
          },
          {
            label: '#7 slag-aegis unshielded',
            ally: {
              kind: 'slag-aegis',
              name: '炉盾前卫',
              archetype: 'armored',
              y: 360,
              vx: 0,
              vy: 33,
              speed: 33,
              radius: 20,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 0,
              maxShield: 155,
              hardness: 0.15,
              contactDamage: 11,
              reward: 28,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'elite',
          },
          {
            label: '#8 scorch-hexer charging (chargeRatio=1)',
            ally: {
              kind: 'scorch-hexer',
              name: '炙喉热蚀',
              archetype: 'spitter',
              y: 415,
              vx: 0,
              vy: 0,
              speed: 43.5,
              radius: 14,
              hp: 42,
              maxHp: 42,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.18,
              contactDamage: 3,
              reward: 21,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
              turretHeatOnHit: 9,
              stopRange: DEFENSE_LINE_Y - 415,
              rangedCooldownTicks: 1,
            },
            lodTier: 'elite',
          },
          {
            label: '#3 slag-carapace',
            ally: {
              kind: 'slag-carapace',
              name: '熔渣重壳',
              archetype: 'armored',
              y: 360,
              vx: 0,
              vy: 24,
              speed: 24,
              radius: 20,
              hp: 100,
              maxHp: 165,
              armor: 20,
              shield: 0,
              maxShield: 0,
              hardness: 0.8,
              contactDamage: 14,
              reward: 20,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'standard',
          },
          {
            label: '#1 ash-dragger',
            ally: {
              kind: 'ash-dragger',
              name: '拖行灰者',
              archetype: 'crawler',
              y: 360,
              vx: 0,
              vy: 30,
              speed: 30,
              radius: 12,
              hp: 20,
              maxHp: 50,
              armor: 0,
              shield: 0,
              maxShield: 0,
              hardness: 0.1,
              contactDamage: 4,
              reward: 5,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
            lodTier: 'standard',
          },
        ];

        // Sweep 3 visualTimeMs phases (covering negative/zero/positive stride) and BOTH sources (1=Boss, 2=#9 warder)
        for (const timeMs of [0, 143, 428] as const) {
          s.visualTimeMs = timeMs;
          for (const expectedSource of [1, 2] as const) {
            const allyX = expectedSource === 2 ? 190 : 410;
            for (let idx = 0; idx < baseTemplates.length; idx += 1) {
              const tpl = baseTemplates[idx]!;
              const ally: Asher = {
                ...tpl.ally,
                id: 24210 + expectedSource * 10 + idx,
                x: allyX,
              };
              const tag = `${tpl.label} src=${expectedSource} t=${timeMs}`;
              expect(s.classifyBulwarkProtectionSource(ally), tag).toBe(expectedSource);

              s.worldGfx.clear();
              s.drawAsher(s.worldGfx, ally, ally.x, ally.y, 1, tpl.lodTier);
              expect(s.worldGfx.strokePathCount, tag).toBe(0);

              // Separate rendered triangles into Bulwark protection indicators vs hull/body triangles
              const matchBulwark = (color: number) =>
                expectedSource === 2 ? isEmeraldTeal(color) : isSkyBlueBulwark(color);
              const bulwarkTris = s.worldGfx.triangles.filter(
                (t) => matchBulwark(t.color) && Math.min(t.y0, t.y1, t.y2) < ally.y - ally.radius * 0.45,
              );
              const expectedCount = expectedSource === 2 ? 18 : 16;
              expect(bulwarkTris.length, `${tag}: exact Bulwark indicator triangle count`).toBe(expectedCount);

              const hullTris = s.worldGfx.triangles.filter((t) => !bulwarkTris.includes(t));
              expect(hullTris.length, `${tag}: hull triangles present`).toBeGreaterThan(0);

              // 1. ZERO intersection between ANY Bulwark indicator triangle and ANY hull/body triangle!
              for (const bt of bulwarkTris) {
                const bPoly: ReadonlyArray<readonly [number, number]> = [
                  [bt.x0, bt.y0],
                  [bt.x1, bt.y1],
                  [bt.x2, bt.y2],
                ];
                for (const ht of hullTris) {
                  const hPoly: ReadonlyArray<readonly [number, number]> = [
                    [ht.x0, ht.y0],
                    [ht.x1, ht.y1],
                    [ht.x2, ht.y2],
                  ];
                  expect(
                    convexPolysOverlap(bPoly, hPoly),
                    `${tag}: Bulwark indicator sliced into entity hull/overlay!`,
                  ).toBe(false);
                }
              }

              // 2. For #8 scorch-hexer, ZERO intersection between ANY Bulwark indicator triangle and ANY smokestack/vent rect!
              if (ally.kind === 'scorch-hexer') {
                const stackRects = s.worldGfx.rects.filter(
                  (rc) => rc.y < ally.y && rc.w < 12 && rc.h < 20,
                );
                expect(stackRects.length, `${tag}: #8 smokestack rects drawn`).toBeGreaterThanOrEqual(6);
                for (const bt of bulwarkTris) {
                  const bPoly: ReadonlyArray<readonly [number, number]> = [
                    [bt.x0, bt.y0],
                    [bt.x1, bt.y1],
                    [bt.x2, bt.y2],
                  ];
                  for (const rc of stackRects) {
                    const rPoly: ReadonlyArray<readonly [number, number]> = [
                      [rc.x, rc.y],
                      [rc.x + rc.w, rc.y],
                      [rc.x + rc.w, rc.y + rc.h],
                      [rc.x, rc.y + rc.h],
                    ];
                    expect(
                      convexPolysOverlap(bPoly, rPoly),
                      `${tag}: Bulwark indicator sliced into #8 charging smokestack!`,
                    ).toBe(false);
                  }
                }
              }

              // 3. ZERO self-collision between Bulwark indicator sub-parts:
              //    - First 12 tris = crown arc
              //    - src=1: next 4 tris = Boss chevron (must NOT overlap crown arc!)
              //    - src=2: next 2 tris = central diamond pip, last 4 tris = left/right flanking wing pips (ALL pairwise disjoint!)
              const arcTris = bulwarkTris.slice(0, 12);
              if (expectedSource === 1) {
                const chevTris = bulwarkTris.slice(12, 16);
                for (const at of arcTris) {
                  const aPoly: ReadonlyArray<readonly [number, number]> = [
                    [at.x0, at.y0],
                    [at.x1, at.y1],
                    [at.x2, at.y2],
                  ];
                  for (const ct of chevTris) {
                    const cPoly: ReadonlyArray<readonly [number, number]> = [
                      [ct.x0, ct.y0],
                      [ct.x1, ct.y1],
                      [ct.x2, ct.y2],
                    ];
                    expect(
                      convexPolysOverlap(aPoly, cPoly),
                      `${tag}: crown arc collided with Boss chevron!`,
                    ).toBe(false);
                  }
                }
              } else {
                const centerPipTris = bulwarkTris.slice(12, 14);
                const leftWingTris = bulwarkTris.slice(14, 16);
                const rightWingTris = bulwarkTris.slice(16, 18);
                const groups = [arcTris, centerPipTris, leftWingTris, rightWingTris] as const;
                for (let gA = 0; gA < groups.length; gA += 1) {
                  for (let gB = gA + 1; gB < groups.length; gB += 1) {
                    for (const ta of groups[gA]!) {
                      const pA: ReadonlyArray<readonly [number, number]> = [
                        [ta.x0, ta.y0],
                        [ta.x1, ta.y1],
                        [ta.x2, ta.y2],
                      ];
                      for (const tb of groups[gB]!) {
                        const pB: ReadonlyArray<readonly [number, number]> = [
                          [tb.x0, tb.y0],
                          [tb.x1, tb.y1],
                          [tb.x2, tb.y2],
                        ];
                        expect(
                          convexPolysOverlap(pA, pB),
                          `${tag}: #9 Bulwark sub-parts (${gA} vs ${gB}) self-collided!`,
                        ).toBe(false);
                      }
                    }
                  }
                }
              }

              // 4. Every Bulwark indicator triangle strictly clears overhead HP bar rim bottom (cy - r - 7.5) by >= 0.25px!
              const hpRimBottomY = ally.y - ally.radius - 7.5;
              for (const bt of bulwarkTris) {
                const triMinY = Math.min(bt.y0, bt.y1, bt.y2);
                expect(
                  triMinY,
                  `${tag}: triMinY=${triMinY.toFixed(3)} must clear HP bar rim bottom ${hpRimBottomY.toFixed(3)} by >= 0.25px`,
                ).toBeGreaterThanOrEqual(hpRimBottomY + 0.25);
              }
            }
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('24.3 [P1 Cat 2 / C2-3] #9 ash-warder and #7 slag-aegis shield bar borders flash-scale with WCAG >= 3.0:1 and strict monotonicity across {0%, 5%, 25%, 50%, 75%, 100%} over tier-matched 1x & 2x #9 aura on #25282f and #333845', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.visualTimeMs = 185; // peak 1.35 Hz aura phase

        const warder: Asher = {
          id: 24301,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };
        const aegis: Asher = {
          id: 24302,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 33,
          speed: 33,
          radius: 20,
          hp: 42,
          maxHp: 42,
          armor: 0,
          shield: 155,
          maxShield: 155,
          hardness: 0.95,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };

        const flashSweep: ReadonlyArray<readonly [boolean, number]> = [
          [false, 0],
          [true, 0.05],
          [true, 0.25],
          [true, 0.5],
          [true, 0.75],
          [true, 1.0],
        ];
        const baseSurfaces = [ASPHALT_HEX, ROAD_LINE_HEX] as const;

        for (const unit of [warder, aegis] as const) {
          const isWarder = unit.kind === 'ash-warder';
          const lumAsphalt: number[] = [];
          const lumRoadLine: number[] = [];
          const lumTier2AuraRoadLine: number[] = [];

          for (const [fOn, fInt] of flashSweep) {
            const effFlash = fOn && fInt > 0 ? fInt : 0;
            s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, unit, unit.x, unit.y, 1, 'elite');
            expect(s.worldGfx.strokePathCount).toBe(0);

            const barLayout = computeAsherBarLayout(
              unit.y,
              unit.radius,
              false,
              true,
              undefined,
              unit.kind === 'slag-aegis' ? 13 : 12,
            );
            expect(barLayout.visible && barLayout.shY !== null).toBe(true);
            const shRim = s.worldGfx.rects.find(
              (rc) =>
                Math.abs(rc.y - (barLayout.shY! - 1)) < 0.05 &&
                Math.abs(rc.h - 6) < 0.05 &&
                rc.w >= 40,
            );
            expect(shRim, `${unit.kind} shield bar border rect @ flash=${effFlash}`).toBeDefined();

            if (effFlash === 0) {
              expect(shRim!.color).toBe(isWarder ? 0x38a89d : 0x5ea3cc);
              expect(shRim!.alpha).toBeCloseTo(isWarder ? 0.88 : 0.85, 5);
            } else if (effFlash === 1) {
              expect(shRim!.color).toBe(isWarder ? 0x2dd4bf : 0x7dd3fc);
              expect(shRim!.alpha).toBeCloseTo(1.0, 5);
            }

            // Tier-matched peak #9 aura disc fill at this exact flash intensity (matches drawAshWarderBulwarkField)
            const auraColor = effFlash > 0 ? lerpHexColor(0x2ea89a, 0x2dd4bf, effFlash) : 0x2ea89a;
            const auraAlpha = Math.min(0.14, 0.06 + 0.08 * effFlash);

            for (const baseBg of baseSurfaces) {
              const bg1Aura = blendOverBg(auraColor, auraAlpha, baseBg);
              const bg2Aura = blendOverBg(auraColor, auraAlpha, bg1Aura);
              for (const [bgLabel, bgHex] of [
                ['base', baseBg],
                ['1x-aura', bg1Aura],
                ['2x-aura', bg2Aura],
              ] as const) {
                const cr = contrastRatioHex(shRim!.color, shRim!.alpha, bgHex);
                expect(
                  cr,
                  `${unit.kind} shield rim @ flash=${effFlash} over ${bgLabel} 0x${bgHex.toString(16)} CR=${cr.toFixed(3)} >= 3.0`,
                ).toBeGreaterThanOrEqual(3.0);
              }
            }

            const roadLine1Aura = blendOverBg(auraColor, auraAlpha, ROAD_LINE_HEX);
            const roadLine2Aura = blendOverBg(auraColor, auraAlpha, roadLine1Aura);
            lumAsphalt.push(hexRelLum(blendOverBg(shRim!.color, shRim!.alpha, ASPHALT_HEX)));
            lumRoadLine.push(hexRelLum(blendOverBg(shRim!.color, shRim!.alpha, ROAD_LINE_HEX)));
            lumTier2AuraRoadLine.push(
              hexRelLum(blendOverBg(shRim!.color, shRim!.alpha, roadLine2Aura)),
            );
          }

          for (const [sLabel, series] of [
            ['asphalt', lumAsphalt],
            ['road-line', lumRoadLine],
            ['tier-matched 2x-aura road-line', lumTier2AuraRoadLine],
          ] as const) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(
                series[i]!,
                `${unit.kind} ${sLabel} lum[${i}] (${series[i]!.toFixed(5)}) > lum[${i - 1}] (${series[i - 1]!.toFixed(5)})`,
              ).toBeGreaterThan(series[i - 1]!);
            }
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

  describe('21. Commit 14 Atomic A1 R2: Highway Pathing Deadlock Closure', () => {
    it('21.1 [P0 Deadlock Audit A1 R2] ZERO permanent highway deadlocks, zero backward Y, and >=0.65 sumR spitter clearance across all 11 audited T6/T7/T8/T10/T20 seeds', () => {
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly tide: number;
        readonly seed: number;
        readonly enableUpgrades?: boolean;
      }> = [
        // Default options (enableUpgrades: true)
        { label: 'default T8 seed=7', tide: 8, seed: 7 },
        { label: 'default T20 seed=6', tide: 20, seed: 6 },
        { label: 'default T6 seed=11', tide: 6, seed: 11 },
        { label: 'default T8 seed=18', tide: 8, seed: 18 },
        { label: 'default T8 seed=6', tide: 8, seed: 6 },
        { label: 'default T10 seed=20', tide: 10, seed: 20 },
        // enableUpgrades: false
        { label: 'noUpg T6 seed=1', tide: 6, seed: 1, enableUpgrades: false },
        { label: 'noUpg T7 seed=7', tide: 7, seed: 7, enableUpgrades: false },
        { label: 'noUpg T8 seed=3', tide: 8, seed: 3, enableUpgrades: false },
        { label: 'noUpg T8 seed=6', tide: 8, seed: 6, enableUpgrades: false },
        { label: 'noUpg T8 seed=13', tide: 8, seed: 13, enableUpgrades: false },
      ];

      const failures: string[] = [];

      for (const tc of cases) {
        const st = createSimState(
          tc.seed,
          tc.enableUpgrades === undefined
            ? { startTide: tc.tide, maxHp: 999999 }
            : { startTide: tc.tide, enableUpgrades: tc.enableUpgrades, maxHp: 999999 },
        );

        const yAt1200 = new Map<number, { kind: string; y: number }>();
        const yAt1800 = new Map<number, { kind: string; y: number }>();
        const lastProgress = new Map<number, { y: number; tick: number }>();
        const stalled300 = new Map<number, { kind: string; y: number; stalledTicks: number }>();
        const prevY = new Map<number, number>();
        let ticksRun = 0;

        for (let tick = 1; tick <= 2400 && st.phase === 'combat' && st.tide === tc.tide; tick += 1) {
          prevY.clear();
          for (const a of st.ashers) {
            if (a.hp > 0) prevY.set(a.id, a.y);
          }
          stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: false });
          ticksRun = tick;

          const haltedRanged = st.ashers.filter(
            (s) => s.hp > 0 && s.vy === 0 && (s.stopRange ?? 0) > 0 && s.y + s.radius > TOP_ENGAGE_Y,
          );

          for (const a of st.ashers) {
            if (a.hp <= 0) continue;
            const py = prevY.get(a.id);
            if (py !== undefined && a.y < py - 1e-9) {
              failures.push(`${tc.label} t=${tick}: ${a.kind}#${a.id} moved backward (${py.toFixed(2)}->${a.y.toFixed(2)})`);
            }
            if (a.vy <= 0 || a.isBoss) continue;

            const highwayCeil = DEFENSE_LINE_Y - a.radius - 6;
            if (a.y > 0 && a.y < highwayCeil) {
              const prev = lastProgress.get(a.id);
              if (prev === undefined || a.y - prev.y >= 1.0) {
                lastProgress.set(a.id, { y: a.y, tick });
              } else {
                const stalledTicks = tick - prev.tick;
                if (stalledTicks >= 300) {
                  const existing = stalled300.get(a.id);
                  if (existing === undefined || stalledTicks > existing.stalledTicks) {
                    stalled300.set(a.id, { kind: a.kind, y: a.y, stalledTicks });
                  }
                }
              }
            }

            if (a.y + a.radius > TOP_ENGAGE_Y) {
              for (const s of haltedRanged) {
                const ratio = Math.hypot(a.x - s.x, a.y - s.y) / (a.radius + s.radius);
                if (ratio < 0.65) {
                  failures.push(
                    `${tc.label} t=${tick} spitter-pen: ${a.kind}#${a.id} vs ${s.kind}#${s.id} ratio=${ratio.toFixed(3)}`,
                  );
                }
              }
            }

            if (tick === 1200 && a.y > 0 && a.y < highwayCeil) {
              yAt1200.set(a.id, { kind: a.kind, y: a.y });
            } else if (tick === 1800 && a.y > 0 && a.y < highwayCeil) {
              yAt1800.set(a.id, { kind: a.kind, y: a.y });
              const start = yAt1200.get(a.id);
              if (start !== undefined && a.y - start.y <= 10) {
                failures.push(
                  `${tc.label} t1200->1800: ${a.kind}#${a.id} stalled at y=${start.y.toFixed(1)}->${a.y.toFixed(1)}`,
                );
              }
            } else if (tick === 2400 && a.y > 0 && a.y < highwayCeil) {
              const mid = yAt1800.get(a.id);
              if (mid !== undefined && a.y - mid.y <= 10) {
                failures.push(
                  `${tc.label} t1800->2400: ${a.kind}#${a.id} stalled at y=${mid.y.toFixed(1)}->${a.y.toFixed(1)}`,
                );
              }
            }
          }
        }

        // Non-vacuous execution guard per audited seed
        expect(ticksRun, `${tc.label} must run at least 1800 ticks`).toBeGreaterThanOrEqual(1800);
        expect(lastProgress.size, `${tc.label} must track moving ashers on the highway`).toBeGreaterThan(0);

        for (const [id, info] of stalled300.entries()) {
          failures.push(
            `${tc.label} stall>=300: ${info.kind}#${id} at y=${info.y.toFixed(1)} (${info.stalledTicks} ticks)`,
          );
        }
      }

      expect(failures, 'All audited P0 deadlock seeds must have ZERO stalls, backward Y, or <0.65 spitter penetration').toEqual([]);
    });

    it('21.2 [P0 Upper-Pocket Unit] 0.56*sumR two-spitter pocket clears from above AND from inside with minDist/sumR >= 0.65 and zero backward Y', () => {
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const expectedStopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);
      const sumR = spitterSpec.radius + draggerSpec.radius;
      const halfSpan = 0.56 * sumR; // localMinRatio = 0.56 < 0.65

      const runPocketCase = (label: string, startY: number, expectSpittersStatic: boolean): void => {
        const tideProvider = (tide: number): TideConfig => ({
          tide,
          name: `a1-r2-${label}`,
          isBossTide: false,
          intermissionTicks: 60,
          groups: [
            {
              spec: { ...spitterSpec, maxHp: 5000 },
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270 - halfSpan, 270 + halfSpan],
            },
            {
              spec: { ...draggerSpec, maxHp: 5000 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [270],
            },
          ],
        });
        const st = createSimState(21201, { totalTides: 1, maxHp: 100_000, enableUpgrades: false, tideProvider });
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });

        const spitters = st.ashers.filter((a) => a.archetype === 'spitter');
        const mover = st.ashers.find((a) => a.archetype !== 'spitter')!;
        expect(spitters).toHaveLength(2);
        const initL = 270 - halfSpan;
        const initR = 270 + halfSpan;
        spitters[0]!.x = initL;
        spitters[0]!.y = expectedStopY;
        spitters[0]!.vy = 0;
        spitters[1]!.x = initR;
        spitters[1]!.y = expectedStopY;
        spitters[1]!.vy = 0;
        mover.x = 270;
        mover.y = startY;

        let minSpitterRatio = 1;
        let stalledTicks = 0;
        let ticksObserved = 0;

        for (let t = 1; t <= 420 && st.ashers.includes(mover); t += 1) {
          const prevY = mover.y;
          stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
          ticksObserved += 1;
          if (st.ashers.includes(mover)) {
            expect(mover.y, `${label} tick ${t} moved backward`).toBeGreaterThanOrEqual(prevY - 1e-9);
            if (mover.y - prevY < 1e-6) stalledTicks += 1;
            else stalledTicks = 0;
            expect(stalledTicks, `${label} deadlocked at y=${mover.y.toFixed(2)}`).toBeLessThan(60);
            for (const s of spitters) {
              const r = Math.hypot(mover.x - s.x, mover.y - s.y) / (mover.radius + s.radius);
              if (r < minSpitterRatio) minSpitterRatio = r;
            }
          }
          for (const s of spitters) {
            expect(s.y).toBe(expectedStopY);
            expect(s.x).toBeGreaterThanOrEqual(ROAD_LEFT + s.radius - 1e-6);
            expect(s.x).toBeLessThanOrEqual(ROAD_RIGHT - s.radius + 1e-6);
          }
        }

        expect(ticksObserved).toBeGreaterThan(20);
        expect(minSpitterRatio, `${label} violated <35% spitter penetration`).toBeGreaterThanOrEqual(0.65);
        if (expectSpittersStatic) {
          expect(Math.abs(spitters[0]!.x - initL)).toBeLessThan(1e-6);
          expect(Math.abs(spitters[1]!.x - initR)).toBeLessThan(1e-6);
        }
        if (st.ashers.includes(mover)) {
          expect(mover.y, `${label} must clear well past spitter pair`).toBeGreaterThan(expectedStopY + 70);
        }
      };

      // A. Approaching from above: pocketTopFloorY holds mover >= 0.666*uMinDist while gliding around flank
      runPocketCase('above-0.56-pocket', expectedStopY - 50, true);
      // B. Caught already inside pocket (y=311 > pocketTopFloorY=308.03): spitters part cleanly to >=0.665 without backward Y
      runPocketCase('inside-0.56-pocket', expectedStopY - 14, false);
    });

    it('21.3 [P1 opposeTieBreak Unit] abreast and front-led opposite-dirX bypass breaks clamp cleanly when front.id < back.id', () => {
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const expectedStopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);

      const runOpposeCase = (label: string, yA: number, yB: number): void => {
        const tideProvider = (tide: number): TideConfig => ({
          tide,
          name: `a1-r2-${label}`,
          isBossTide: false,
          intermissionTicks: 60,
          groups: [
            {
              spec: { ...spitterSpec, maxHp: 5000 },
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [240, 294],
            },
            {
              spec: { ...draggerSpec, maxHp: 5000 },
              count: 2,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [258.5, 275.5],
            },
          ],
        });
        const st = createSimState(21301, { totalTides: 1, maxHp: 100_000, enableUpgrades: false, tideProvider });
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });

        const spitters = st.ashers.filter((a) => a.archetype === 'spitter').sort((a, b) => a.id - b.id);
        const movers = st.ashers.filter((a) => a.archetype !== 'spitter').sort((a, b) => a.id - b.id);
        expect(spitters).toHaveLength(2);
        expect(movers).toHaveLength(2);
        const moverA = movers[0]!; // strictly smaller id (front.id < back.id)
        const moverB = movers[1]!;
        expect(moverA.id).toBeLessThan(moverB.id);

        // Two separate cLen=1 clusters (54px > 51.46px linkDist): A wants dirX=+1, B wants dirX=-1
        spitters[0]!.x = 240;
        spitters[0]!.y = expectedStopY;
        spitters[0]!.vy = 0;
        spitters[1]!.x = 294;
        spitters[1]!.y = expectedStopY;
        spitters[1]!.vy = 0;

        // dx = 17.0px sits right above minClear = 16.934px (safeGap = 0.066px without opposeTieBreak!)
        moverA.x = 258.5;
        moverA.y = yA;
        moverB.x = 275.5;
        moverB.y = yB;

        const initAX = moverA.x;
        let minPairRatio = 1;
        let minSpitterRatio = 1;

        for (let t = 1; t <= 360; t += 1) {
          const prevAY = moverA.y;
          const prevBY = moverB.y;
          stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
          if (t === 1) {
            // Proves opposeTieBreak actually fired for moverA (moverA.id < moverB.id) instead of clamping to 0.066px!
            expect(moverA.x - initAX, `${label} tick 1: front/lower-id moverA must break opposite-dirX clamp`).toBeGreaterThan(0.5);
          }
          if (st.ashers.includes(moverA)) expect(moverA.y).toBeGreaterThanOrEqual(prevAY - 1e-9);
          if (st.ashers.includes(moverB)) expect(moverB.y).toBeGreaterThanOrEqual(prevBY - 1e-9);
          if (st.ashers.includes(moverA) && st.ashers.includes(moverB)) {
            const pairR = Math.hypot(moverA.x - moverB.x, moverA.y - moverB.y) / (moverA.radius + moverB.radius);
            if (pairR < minPairRatio) minPairRatio = pairR;
          }
          for (const m of [moverA, moverB]) {
            if (!st.ashers.includes(m)) continue;
            for (const s of spitters) {
              const r = Math.hypot(m.x - s.x, m.y - s.y) / (m.radius + s.radius);
              if (r < minSpitterRatio) minSpitterRatio = r;
            }
          }
        }

        expect(minPairRatio, `${label} mover pair crush`).toBeGreaterThanOrEqual(0.55);
        expect(minSpitterRatio, `${label} spitter penetration`).toBeGreaterThanOrEqual(0.65);
        if (st.ashers.includes(moverA)) expect(moverA.y).toBeGreaterThan(expectedStopY + 70);
        if (st.ashers.includes(moverB)) expect(moverB.y).toBeGreaterThan(expectedStopY + 70);
      };

      // A. Exact abreast (|dy| <= 0.5) with moverA.id < moverB.id (was 100% dead code in R1!)
      runOpposeCase('abreast-id-tiebreak', expectedStopY - 17, expectedStopY - 17);
      // B. Front-led (dy = -2 < -0.5) with front.id < back.id (also unreachable in R1!)
      runOpposeCase('front-led-lower-id', expectedStopY - 16, expectedStopY - 18);
    });

    it('21.4 [P0 Spitter Tunneling Audit A2] ZERO <0.65 sumR spitter penetrations, zero backward Y, and zero deadlocks across audited 4.3A/4.3B/4.3C seeds and below-equator rail-side unit cases', () => {
      const failures: string[] = [];

      // Part 1: Focused unit test for 4.3B below-equator rail-side clearance (left & right rails)
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const expectedStopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);
      const unitSumR = spitterSpec.radius + draggerSpec.radius;

      for (const side of ['left', 'right'] as const) {
        const minRoadX = ROAD_LEFT + draggerSpec.radius;
        const maxRoadX = ROAD_RIGHT - draggerSpec.radius;
        const spitterX =
          side === 'left' ? minRoadX + unitSumR * 0.69 : maxRoadX - unitSumR * 0.69;
        const moverStartX = side === 'left' ? minRoadX : maxRoadX;
        const tideProvider = (tide: number): TideConfig => ({
          tide,
          name: `a2-below-rail-${side}`,
          isBossTide: false,
          intermissionTicks: 60,
          groups: [
            {
              spec: { ...spitterSpec, maxHp: 5000 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [spitterX],
            },
            {
              spec: { ...draggerSpec, maxHp: 5000 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [moverStartX],
            },
          ],
        });
        const st = createSimState(side === 'left' ? 21401 : 21402, {
          totalTides: 1,
          maxHp: 100_000,
          enableUpgrades: false,
          tideProvider,
        });
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
        stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });

        const spitter = st.ashers.find((a) => a.archetype === 'spitter')!;
        const mover = st.ashers.find((a) => a.archetype !== 'spitter')!;
        expect(spitter).toBeDefined();
        expect(mover).toBeDefined();
        spitter.x = spitterX;
        spitter.y = expectedStopY;
        spitter.vy = 0;
        mover.x = moverStartX;
        mover.y = expectedStopY + 6;

        let minRatio = 1;
        let crossedUnderSpitter = false;
        let ticksObserved = 0;
        for (let t = 1; t <= 120 && st.ashers.includes(mover); t += 1) {
          const prevY = mover.y;
          stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
          ticksObserved += 1;
          if (st.ashers.includes(mover)) {
            if (mover.y < prevY - 1e-9) {
              failures.push(`unit-${side}-rail t=${t}: backward Y (${prevY.toFixed(2)}->${mover.y.toFixed(2)})`);
            }
            const ratio = Math.hypot(mover.x - spitter.x, mover.y - spitter.y) / unitSumR;
            if (ratio < minRatio) minRatio = ratio;
            if (
              mover.y < spitter.y + unitSumR * 0.9 &&
              (side === 'left' ? mover.x > moverStartX + 1 : mover.x < moverStartX - 1)
            ) {
              crossedUnderSpitter = true;
            }
          }
        }
        expect(ticksObserved).toBeGreaterThan(20);
        if (crossedUnderSpitter) {
          failures.push(`unit-${side}-rail: mover cross-dragged under spitter (minRatio=${minRatio.toFixed(4)})`);
        }
        if (minRatio < 0.65) {
          failures.push(`unit-${side}-rail: spitter-pen minRatio=${minRatio.toFixed(4)} < 0.65`);
        }
        if (st.ashers.includes(mover) && mover.y <= expectedStopY + 60) {
          failures.push(`unit-${side}-rail: failed to clear downward (y=${mover.y.toFixed(1)})`);
        }
      }

      // Part 2: Audited tunneling seeds (4.3A / 4.3B / 4.3C + wall-merge upper-arc), holdFire=false, maxHp=999999, 1200 ticks
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly tide: number;
        readonly seed: number;
        readonly enableUpgrades?: boolean;
      }> = [
        { label: '4.3B T7 seed=13', tide: 7, seed: 13 },
        { label: '4.3C T8 seed=8', tide: 8, seed: 8 },
        { label: '4.3A T20 seed=19', tide: 20, seed: 19 },
        { label: '4.3B T20 seed=4', tide: 20, seed: 4 },
        { label: '4.3B T20 seed=2', tide: 20, seed: 2 },
        { label: '4.3C T6 seed=15', tide: 6, seed: 15 },
        { label: '4.3C noUpg T11 seed=18', tide: 11, seed: 18, enableUpgrades: false },
        { label: '4.3A-wall T8 seed=16', tide: 8, seed: 16 },
      ];

      for (const tc of cases) {
        const st = createSimState(
          tc.seed,
          tc.enableUpgrades === undefined
            ? { startTide: tc.tide, maxHp: 999999 }
            : { startTide: tc.tide, enableUpgrades: tc.enableUpgrades, maxHp: 999999 },
        );
        const lastProgress = new Map<number, { y: number; tick: number }>();
        const stalled300 = new Map<number, { kind: string; y: number; stalledTicks: number }>();
        const prevY = new Map<number, number>();
        let worstSpitterPen: {
          tick: number;
          mover: string;
          spitter: string;
          ratio: number;
        } | null = null;
        let ticksRun = 0;

        for (let tick = 1; tick <= 1200 && st.phase === 'combat' && st.tide === tc.tide; tick += 1) {
          prevY.clear();
          for (const a of st.ashers) {
            if (a.hp > 0) prevY.set(a.id, a.y);
          }
          stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: false });
          ticksRun = tick;

          const haltedRanged = st.ashers.filter(
            (s) => s.hp > 0 && s.vy === 0 && (s.stopRange ?? 0) > 0 && s.y + s.radius > TOP_ENGAGE_Y,
          );

          for (const a of st.ashers) {
            if (a.hp <= 0) continue;
            const py = prevY.get(a.id);
            if (py !== undefined && a.y < py - 1e-9) {
              failures.push(
                `${tc.label} t=${tick}: ${a.kind}#${a.id} moved backward (${py.toFixed(2)}->${a.y.toFixed(2)})`,
              );
            }
            if (a.vy <= 0 || a.isBoss) continue;

            const highwayCeil = DEFENSE_LINE_Y - a.radius - 6;
            if (a.y > 0 && a.y < highwayCeil) {
              const prev = lastProgress.get(a.id);
              if (prev === undefined || a.y - prev.y >= 1.0) {
                lastProgress.set(a.id, { y: a.y, tick });
              } else {
                const stalledTicks = tick - prev.tick;
                if (stalledTicks >= 300) {
                  const existing = stalled300.get(a.id);
                  if (existing === undefined || stalledTicks > existing.stalledTicks) {
                    stalled300.set(a.id, { kind: a.kind, y: a.y, stalledTicks });
                  }
                }
              }
            }

            if (a.y + a.radius > TOP_ENGAGE_Y) {
              for (const s of haltedRanged) {
                const ratio = Math.hypot(a.x - s.x, a.y - s.y) / (a.radius + s.radius);
                if (ratio < 0.65 && (worstSpitterPen === null || ratio < worstSpitterPen.ratio)) {
                  worstSpitterPen = {
                    tick,
                    mover: `${a.kind}#${a.id}`,
                    spitter: `${s.kind}#${s.id}`,
                    ratio,
                  };
                }
              }
            }
          }
        }

        expect(ticksRun, `${tc.label} must run 1200 ticks`).toBe(1200);
        expect(lastProgress.size, `${tc.label} must track moving ashers`).toBeGreaterThan(0);

        if (worstSpitterPen !== null) {
          failures.push(
            `${tc.label} t=${worstSpitterPen.tick} spitter-pen: ${worstSpitterPen.mover} vs ${worstSpitterPen.spitter} ratio=${worstSpitterPen.ratio.toFixed(4)}`,
          );
        }
        for (const [id, info] of stalled300.entries()) {
          failures.push(
            `${tc.label} stall>=300: ${info.kind}#${id} at y=${info.y.toFixed(1)} (${info.stalledTicks} ticks)`,
          );
        }
      }

      expect(
        failures,
        'All audited A2 tunneling seeds must have ZERO <0.65 spitter penetrations, backward Y, or stalls',
      ).toEqual([]);
    });

    it('21.5a [P0-2 2nd-Row Rail-Pin] T8 seed=777 has ZERO stalls>=300, zero backward Y, zero OOB, and >=0.65 sumR spitter clearance', () => {
      const label = 'P0-2 2nd-row-warder-pin T8 seed=777';
      const tide = 8;
      const st = createSimState(777, {
        startTide: tide,
        enableUpgrades: false,
        maxHp: 1_000_000,
      });
      const failures: string[] = [];
      const lastProgress = new Map<number, { y: number; tick: number }>();
      const stalled300 = new Map<number, { kind: string; y: number; stalledTicks: number }>();
      const prevY = new Map<number, number>();
      let worstSpitterPen: {
        tick: number;
        mover: string;
        spitter: string;
        ratio: number;
      } | null = null;
      let ticksRun = 0;

      for (let tick = 1; tick <= 1800 && st.phase === 'combat' && st.tide === tide; tick += 1) {
        prevY.clear();
        for (const a of st.ashers) {
          if (a.hp > 0) prevY.set(a.id, a.y);
        }
        stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: false });
        ticksRun = tick;

        const haltedRanged = st.ashers.filter(
          (s) => s.hp > 0 && s.vy === 0 && (s.stopRange ?? 0) > 0 && s.y + s.radius > TOP_ENGAGE_Y,
        );

        for (const a of st.ashers) {
          if (a.hp <= 0) continue;
          const py = prevY.get(a.id);
          if (py !== undefined && a.y < py - 1e-9) {
            failures.push(
              `${label} t=${tick}: ${a.kind}#${a.id} moved backward (${py.toFixed(2)}->${a.y.toFixed(2)})`,
            );
          }
          if (a.y + a.radius > TOP_ENGAGE_Y) {
            if (a.x < ROAD_LEFT + a.radius - 1e-6 || a.x > ROAD_RIGHT - a.radius + 1e-6) {
              failures.push(
                `${label} t=${tick}: ${a.kind}#${a.id} OOB x=${a.x.toFixed(2)} r=${a.radius}`,
              );
            }
          }
          if (a.vy <= 0 || a.isBoss) continue;

          const highwayCeil = DEFENSE_LINE_Y - a.radius - 6;
          if (a.y > 0 && a.y < highwayCeil) {
            const prev = lastProgress.get(a.id);
            if (prev === undefined || a.y - prev.y >= 1.0) {
              lastProgress.set(a.id, { y: a.y, tick });
            } else {
              const stalledTicks = tick - prev.tick;
              if (stalledTicks >= 300) {
                const existing = stalled300.get(a.id);
                if (existing === undefined || stalledTicks > existing.stalledTicks) {
                  stalled300.set(a.id, { kind: a.kind, y: a.y, stalledTicks });
                }
              }
            }
          }

          if (a.y + a.radius > TOP_ENGAGE_Y) {
            for (const s of haltedRanged) {
              const ratio = Math.hypot(a.x - s.x, a.y - s.y) / (a.radius + s.radius);
              if (ratio < 0.65 && (worstSpitterPen === null || ratio < worstSpitterPen.ratio)) {
                worstSpitterPen = {
                  tick,
                  mover: `${a.kind}#${a.id}`,
                  spitter: `${s.kind}#${s.id}`,
                  ratio,
                };
              }
            }
          }
        }
      }

      expect(ticksRun, `${label} must run 1800 ticks`).toBe(1800);
      expect(lastProgress.size, `${label} must track moving ashers`).toBeGreaterThan(0);

      if (worstSpitterPen !== null) {
        failures.push(
          `${label} t=${worstSpitterPen.tick} spitter-pen: ${worstSpitterPen.mover} vs ${worstSpitterPen.spitter} ratio=${worstSpitterPen.ratio.toFixed(4)}`,
        );
      }
      for (const [id, info] of stalled300.entries()) {
        failures.push(
          `${label} stall>=300: ${info.kind}#${id} at y=${info.y.toFixed(1)} (${info.stalledTicks} ticks)`,
        );
      }

      expect(
        failures,
        'P0-2 T8 seed=777 must have ZERO stalls>=300, backward Y, OOB, or <0.65 spitter penetration',
      ).toEqual([]);
    });

    it('21.5b [Part-B R2 Pocket Parting, Monotone Rollback & Shoulder Cascade Guard] ZERO deadlocks, backward Y, OOB, or <0.65 spitter pen on T8/T20 seeds and all equator & shoulder-cascade counterexamples', () => {
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly tide: number;
        readonly seed: number;
      }> = [
        { label: 'P0-1A wall-pocket T8 seed=565', tide: 8, seed: 565 },
        { label: 'P0-1B sub-0.70-pocket T20 seed=195', tide: 20, seed: 195 },
        { label: '2ae5e76b pocket-dy T8 seed=42', tide: 8, seed: 42 },
        { label: '2ae5e76b pocket-dy T8 seed=37', tide: 8, seed: 37 },
      ];

      const failures: string[] = [];

      for (const tc of cases) {
        const st = createSimState(tc.seed, {
          startTide: tc.tide,
          enableUpgrades: false,
          maxHp: 1_000_000,
        });
        const lastProgress = new Map<number, { y: number; tick: number }>();
        const stalled300 = new Map<number, { kind: string; y: number; stalledTicks: number }>();
        const prevY = new Map<number, number>();
        let worstSpitterPen: {
          tick: number;
          mover: string;
          spitter: string;
          ratio: number;
        } | null = null;
        let ticksRun = 0;

        for (let tick = 1; tick <= 1800 && st.phase === 'combat' && st.tide === tc.tide; tick += 1) {
          prevY.clear();
          for (const a of st.ashers) {
            if (a.hp > 0) prevY.set(a.id, a.y);
          }
          stepSim(st, { aimX: TURRET_X, aimY: 260, holdFire: false });
          ticksRun = tick;

          const haltedRanged = st.ashers.filter(
            (s) => s.hp > 0 && s.vy === 0 && (s.stopRange ?? 0) > 0 && s.y + s.radius > TOP_ENGAGE_Y,
          );

          for (const a of st.ashers) {
            if (a.hp <= 0) continue;
            const py = prevY.get(a.id);
            if (py !== undefined && a.y < py - 1e-9) {
              failures.push(
                `${tc.label} t=${tick}: ${a.kind}#${a.id} moved backward (${py.toFixed(2)}->${a.y.toFixed(2)})`,
              );
            }
            if (a.y + a.radius > TOP_ENGAGE_Y) {
              if (a.x < ROAD_LEFT + a.radius - 1e-6 || a.x > ROAD_RIGHT - a.radius + 1e-6) {
                failures.push(
                  `${tc.label} t=${tick}: ${a.kind}#${a.id} OOB x=${a.x.toFixed(2)} r=${a.radius}`,
                );
              }
            }
            if (a.vy <= 0 || a.isBoss) continue;

            const highwayCeil = DEFENSE_LINE_Y - a.radius - 6;
            if (a.y > 0 && a.y < highwayCeil) {
              const prev = lastProgress.get(a.id);
              if (prev === undefined || a.y - prev.y >= 1.0) {
                lastProgress.set(a.id, { y: a.y, tick });
              } else {
                const stalledTicks = tick - prev.tick;
                if (stalledTicks >= 300) {
                  const existing = stalled300.get(a.id);
                  if (existing === undefined || stalledTicks > existing.stalledTicks) {
                    stalled300.set(a.id, { kind: a.kind, y: a.y, stalledTicks });
                  }
                }
              }
            }

            if (a.y + a.radius > TOP_ENGAGE_Y) {
              for (const s of haltedRanged) {
                const ratio = Math.hypot(a.x - s.x, a.y - s.y) / (a.radius + s.radius);
                if (ratio < 0.65 && (worstSpitterPen === null || ratio < worstSpitterPen.ratio)) {
                  worstSpitterPen = {
                    tick,
                    mover: `${a.kind}#${a.id}`,
                    spitter: `${s.kind}#${s.id}`,
                    ratio,
                  };
                }
              }
            }
          }
        }

        expect(ticksRun, `${tc.label} must run 1800 ticks`).toBe(1800);
        expect(lastProgress.size, `${tc.label} must track moving ashers`).toBeGreaterThan(0);

        if (worstSpitterPen !== null) {
          failures.push(
            `${tc.label} t=${worstSpitterPen.tick} spitter-pen: ${worstSpitterPen.mover} vs ${worstSpitterPen.spitter} ratio=${worstSpitterPen.ratio.toFixed(4)}`,
          );
        }
        for (const [id, info] of stalled300.entries()) {
          failures.push(
            `${tc.label} stall>=300: ${info.kind}#${id} at y=${info.y.toFixed(1)} (${info.stalledTicks} ticks)`,
          );
        }
      }

      expect(
        failures,
        'T8 s=565, T20 s=195, T8 s=42, and T8 s=37 must have ZERO stalls>=300, backward Y, OOB, or <0.65 spitter penetration',
      ).toEqual([]);

      // Part 2 [R1 + R2 Option-A + 74d5a6d4 Shoulder-Cascade Counterexamples]
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);
      const warderSpec = makeDataAsherSpec('ash-warder', 1);
      const stopY = DEFENSE_LINE_Y - (spitterSpec.stopRange ?? 0);
      const eqCases: ReadonlyArray<{
        readonly label: string;
        readonly spitters: ReadonlyArray<{ readonly x: number; readonly immovable?: boolean }>;
        readonly movers: ReadonlyArray<{ readonly x: number; readonly y: number }>;
        readonly expectTick1S0X?: number;
      }> = [
        // 4 R1 cases
        { label: 'left-wall-82-130', spitters: [{ x: 82 }, { x: 130 }], movers: [{ x: 106, y: stopY }, { x: 70, y: stopY - 21 }] },
        { label: 'right-wall-458-410', spitters: [{ x: 458 }, { x: 410 }], movers: [{ x: 434, y: stopY }, { x: 470, y: stopY - 21 }] },
        { label: 'tight-left-74-122', spitters: [{ x: 74 }, { x: 122 }], movers: [{ x: 98, y: stopY }, { x: 70, y: stopY - 22 }] },
        { label: 'immovable-s2-82-130', spitters: [{ x: 82 }, { x: 130, immovable: true }], movers: [{ x: 106, y: stopY }, { x: 70, y: stopY - 21 }] },
        // 6 R2 cases (chain m3.id < m2.id, rail rebound + 2-spitter rail-pinned, Y-band |dy|=21.70)
        { label: 'chain-m3-before-m2', spitters: [{ x: 82 }, { x: 130 }, { x: 175.5 }], movers: [{ x: 152.75, y: stopY - 0.5 }, { x: 106, y: stopY + 10 }, { x: 70, y: stopY - 21 }] },
        { label: 'rail-rebound-3spitter', spitters: [{ x: 356 }, { x: 400 }, { x: 446 }], movers: [{ x: 470, y: stopY }, { x: 423, y: stopY + 10 }, { x: 378, y: stopY - 21 }] },
        { label: 'rail-rebound-402-448-476', spitters: [{ x: 356 }, { x: 402 }, { x: 448 }, { x: 476 }], movers: [{ x: 425, y: stopY }, { x: 379, y: stopY - 21 }] },
        { label: 'two-spitter-rail-pinned-m3', spitters: [{ x: 400 }, { x: 446 }], movers: [{ x: 470, y: stopY }, { x: 423, y: stopY - 21 }] },
        { label: 'yband-boundary-21-70-below', spitters: [{ x: 420 }, { x: 465.5 }], movers: [{ x: 470, y: stopY + 21.07 }, { x: 442, y: stopY - 18 }] },
        { label: 'yband-boundary-21-70-above', spitters: [{ x: 420 }, { x: 465.5 }], movers: [{ x: 470, y: stopY - 22.15 }, { x: 442, y: stopY - 18 }] },
        // 4 74d5a6d4 P0 shoulder-to-shoulder separateStationaryRangedAshers cascade cases
        { label: 'shoulder-wall-pocket-46px', spitters: [{ x: 82 }, { x: 110 }, { x: 156 }], movers: [{ x: 70, y: stopY - 21 }, { x: 133, y: stopY }] },
        { label: 'shoulder-wall-pocket-48px-open', spitters: [{ x: 82 }, { x: 110 }, { x: 158 }], movers: [{ x: 70, y: stopY - 21 }, { x: 134, y: stopY }] },
        { label: 'shoulder-two-spitter-left-wall-eq', spitters: [{ x: 93 }, { x: 121 }, { x: 164 }], movers: [{ x: 70, y: stopY }, { x: 142.5, y: stopY - 18 }] },
        { label: 'shoulder-multi-spitter-chain', spitters: [{ x: 82 }, { x: 110 }, { x: 138 }, { x: 184 }], movers: [{ x: 70, y: stopY - 21 }, { x: 161, y: stopY }] },
        // P2-1 genuine multi-pass same-direction cascade (s0 & s1 both shift +X; upstream m_up.id < downstream m_down.id, forcing pass >= 1)
        {
          label: 'multipass-same-dir-cascade',
          spitters: [{ x: 82 }, { x: 128 }, { x: 174 }],
          movers: [
            { x: 105, y: stopY - 12 },
            { x: 70, y: stopY - 21 },
            { x: 151, y: stopY },
          ],
          expectTick1S0X: 82,
        },
      ];
      const eqFailures: string[] = [];
      for (const ec of eqCases) {
        const tideProvider = (tide: number): TideConfig => ({
          tide,
          name: `d23-eq-${ec.label}`,
          isBossTide: false,
          intermissionTicks: 60,
          groups: [
            ...ec.spitters.map((sp) => ({
              spec: { ...spitterSpec, maxHp: 5000, speed: sp.immovable ? 0 : spitterSpec.speed },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [sp.x],
            })),
            {
              spec: { ...warderSpec, maxHp: 5000 },
              count: ec.movers.length,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: ec.movers.map((mv) => mv.x),
            },
          ],
        });
        const st = createSimState(21501, { totalTides: 1, maxHp: 100_000, enableUpgrades: false, tideProvider });
        for (let w = 0; w < ec.movers.length + 1; w += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
        }
        const spitters = st.ashers.filter((a) => a.archetype === 'spitter').sort((a, b) => a.id - b.id);
        const movers = st.ashers.filter((a) => a.archetype !== 'spitter').sort((a, b) => a.id - b.id);
        expect(spitters).toHaveLength(ec.spitters.length);
        expect(movers).toHaveLength(ec.movers.length);
        for (let si = 0; si < ec.spitters.length; si += 1) {
          spitters[si]!.x = ec.spitters[si]!.x;
          spitters[si]!.y = stopY;
          spitters[si]!.vy = 0;
        }
        for (let mi = 0; mi < ec.movers.length; mi += 1) {
          movers[mi]!.x = ec.movers[mi]!.x;
          movers[mi]!.y = ec.movers[mi]!.y;
        }
        let minRatio = 1, worstTick = 0, worstPair = '';
        for (let t = 1; t <= 420 && movers.some((m) => st.ashers.includes(m)); t += 1) {
          const prevYs = movers.map((m) => m.y);
          stepSim(st, { aimX: TURRET_X, aimY: 200, holdFire: false });
          if (t === 1 && ec.expectTick1S0X !== undefined && Math.abs(spitters[0]!.x - ec.expectTick1S0X) > 1e-6) {
            eqFailures.push(
              `${ec.label} t=1: spitter[0]#${spitters[0]!.id} leaked to x=${spitters[0]!.x.toFixed(2)} (expected ${ec.expectTick1S0X.toFixed(2)} via multi-pass rollback)`,
            );
          }
          for (let si = 0; si < spitters.length; si += 1) {
            const s = spitters[si]!;
            if (s.x < ROAD_LEFT + s.radius - 1e-6 || s.x > ROAD_RIGHT - s.radius + 1e-6) {
              eqFailures.push(`${ec.label} t=${t}: spitter#${s.id} OOB x=${s.x.toFixed(2)}`);
            }
            if (Math.abs(s.y - stopY) > 1e-9) {
              eqFailures.push(`${ec.label} t=${t}: spitter#${s.id} moved Y (${stopY.toFixed(2)}->${s.y.toFixed(2)})`);
            }
            if (ec.spitters[si]!.immovable === true && Math.abs(s.x - ec.spitters[si]!.x) > 1e-9) {
              eqFailures.push(`${ec.label} t=${t}: immovable spitter#${s.id} shifted X (${ec.spitters[si]!.x.toFixed(2)}->${s.x.toFixed(2)})`);
            }
          }
          for (let mi = 0; mi < movers.length; mi += 1) {
            const m = movers[mi]!;
            const py = prevYs[mi]!;
            if (!st.ashers.includes(m)) continue;
            if (m.y < py - 1e-9) eqFailures.push(`${ec.label} t=${t}: mover#${m.id} backward Y (${py.toFixed(2)}->${m.y.toFixed(2)})`);
            if (m.x < ROAD_LEFT + m.radius - 1e-6 || m.x > ROAD_RIGHT - m.radius + 1e-6) eqFailures.push(`${ec.label} t=${t}: mover#${m.id} OOB x=${m.x.toFixed(2)}`);
            for (const s of spitters) {
              const ratio = Math.hypot(m.x - s.x, m.y - s.y) / (m.radius + s.radius);
              if (ratio < minRatio) { minRatio = ratio; worstTick = t; worstPair = `m#${m.id}-s#${s.id}`; }
            }
          }
        }
        if (minRatio < 0.65) eqFailures.push(`${ec.label} t=${worstTick}: spitter-pen ${worstPair} minRatio=${minRatio.toFixed(4)} < 0.65`);
        for (let mi = 0; mi < movers.length; mi += 1) {
          const m = movers[mi]!;
          if (st.ashers.includes(m) && m.y <= stopY + 60) eqFailures.push(`${ec.label}: mover[${mi}]#${m.id} stalled y=${m.y.toFixed(1)}`);
        }
      }
      expect(eqFailures, 'Equator-transiting movers and shoulder-cascade chains must never be crushed <0.65 sumR, stall, move backward, or push spitters OOB/off-row').toEqual([]);

      // Part 3 [P2-2]: Phase 2 direct safeR rollback also protects moving Bosses so Phase 1 never fights partStationarySpittersForMovingBosses
      const bossSpec = makeWardenSpec(1);
      const bossTideProvider = (tide: number): TideConfig => ({
        tide,
        name: 'd25-boss-p22',
        isBossTide: true,
        intermissionTicks: 60,
        groups: [
          { spec: { ...spitterSpec, maxHp: 5000 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [92] },
          { spec: { ...warderSpec, maxHp: 5000 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [70] },
          { spec: { ...bossSpec, maxHp: 50_000 }, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [122] },
        ],
      });
      const bossSt = createSimState(21502, { totalTides: 1, maxHp: 100_000, enableUpgrades: false, tideProvider: bossTideProvider });
      for (let w = 0; w < 5; w += 1) {
        stepSim(bossSt, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      const bSpitter = bossSt.ashers.find((a) => a.archetype === 'spitter');
      const bMover = bossSt.ashers.find((a) => a.kind === 'ash-warder');
      const bBoss = bossSt.ashers.find((a) => a.isBoss);
      expect(bSpitter).toBeDefined();
      expect(bMover).toBeDefined();
      expect(bBoss).toBeDefined();
      bSpitter!.x = 88;
      bSpitter!.y = stopY;
      bSpitter!.vy = 0;
      bMover!.x = 70;
      bMover!.y = stopY - 21;
      bBoss!.x = 122;
      bBoss!.y = stopY;
      bBoss!.entranceComplete = true;
      stepSim(bossSt, { aimX: TURRET_X, aimY: 200, holdFire: false });
      // Under main Commit B v11 partStationarySpittersForMovingBosses, bSpitter shifts left by MAX_SEPARATION_X_STEP (88 -> 85.4);
      // bossPartDirScratch + Phase 2 direct safeR check on moving Boss ensure partPocketPinchedSpitters never fights Boss parting back right.
      expect(bSpitter!.x).toBeLessThanOrEqual(85.4 + 1e-6);
      expect(Math.abs(bSpitter!.y - stopY)).toBeLessThanOrEqual(1e-9);
    });
  });

  describe('25. Slice 5: #11 cinder-brood (T12)', () => {
    it('25.1 Data contract (speed 44, hp 76, shield 55 @ 42% DR, splitCount 2 cinder-dart, debutTide 12), T12 exact totals (118->110 raw, 142->131 split, 8===8 ranged), & partial/full Yield-to-SSOT', () => {
      expect(EXPANSION_ASHLING_IDS).toEqual([
        'slag-aegis',
        'scorch-hexer',
        'ash-warder',
        'flare-skitter',
        'cinder-brood',
        'kiln-ram',
      ]);
      expect(EXPANSION_ASHLINGS).toHaveLength(6);

      const broodDef = EXPANSION_ASHLING_BY_ID['cinder-brood'];
      expect(broodDef).toBeDefined();
      expect(resolveAshlingDefById('cinder-brood')).toBe(broodDef);
      expect(broodDef).toMatchObject({
        id: 'cinder-brood',
        name: '灰巢重母',
        archetype: 'splitter',
        hp: 76,
        shield: 55,
        shieldDamageReduction: 0.42,
        speed: 44,
        contactDamage: 12,
        attackRange: 0,
        attackCooldownSec: 1.5,
        splitIntoId: 'cinder-dart',
        splitCount: 2,
        armorHardness: 0.72,
        knockbackResist: 0.5,
        threatWeight: 2.6,
        visualRadius: 16,
        debutTide: 12,
        debutTitle: '新灰者登场 · 灰巢重母',
        debutCue: '厚盾裂巢吐出2只疾足 · 远距破盾早清',
        debutAccentHex: CINDER_BROOD_RIM_FLASH_HEX,
        debutSteadyAccentHex: CINDER_BROOD_RIM_STEADY_HEX,
      });
      expect(broodDef!.debutCue.length).toBeLessThanOrEqual(24);
      expect(contrastRatioHex(broodDef!.debutAccentHex, 1, 0x0c0f15)).toBeGreaterThanOrEqual(10.0);
      expect(contrastRatioHex(broodDef!.debutSteadyAccentHex, 1, 0x0c0f15)).toBeGreaterThanOrEqual(
        6.5,
      );
      expect(contrastRatioHex(broodDef!.debutAccentHex, 1, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        7.5,
      );
      expect(
        contrastRatioHex(broodDef!.debutSteadyAccentHex, 1, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(5.0);

      // Originality terminology guard
      const forbidden =
        /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;
      for (const txt of [
        broodDef!.id,
        broodDef!.name,
        broodDef!.debutTitle,
        broodDef!.debutCue,
      ]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }

      // Debut metadata lookup on T12
      expect(ASHLING_DEBUT_BY_TIDE[12]?.ashlingId).toBe('cinder-brood');
      expect(resolveAshlingDebutForTide(12)).toEqual({
        ashlingId: 'cinder-brood',
        name: '灰巢重母',
        debutTide: 12,
        title: '新灰者登场 · 灰巢重母',
        cue: '厚盾裂巢吐出2只疾足 · 远距破盾早清',
        accentHex: CINDER_BROOD_RIM_FLASH_HEX,
        steadyAccentHex: CINDER_BROOD_RIM_STEADY_HEX,
      });

      // Sim spec forwarding via makeDataAsherSpec & makeAsherSpecFromDef
      const spec = makeDataAsherSpec('cinder-brood', 1);
      expect(spec).toEqual(makeAsherSpecFromDef(broodDef!, 1));
      expect(spec.id).toBe('cinder-brood');
      expect(spec.archetype).toBe('splitter');
      expect(spec.maxHp).toBe(76);
      expect(spec.maxShield).toBe(55);
      expect(spec.shieldDamageReduction).toBeCloseTo(0.42, 6);
      expect(spec.speed).toBe(33); // 44 road u/s * 0.75 ROAD_TO_WORLD_SCALE
      expect(spec.radius).toBe(16);
      expect(spec.contactDamage).toBe(12);
      expect(spec.reward).toBe(31); // Math.round(12 * 2.6)
      expect(spec.hardness).toBeCloseTo(0.72, 6);
      expect(spec.kbResist).toBeCloseTo(0.5, 6);
      expect(spec.stopRange).toBe(0);
      expect(spec.splitIntoId).toBe('cinder-dart');
      expect(spec.splitCount).toBe(2);

      // Live TIDES[11] (Tide 12) exact replacement totals + zero unreduced remainder
      const t12Rule = EXPANSION_TIDE_REPLACEMENTS[12];
      expect(t12Rule).toBeDefined();
      const t12Base = TIDES[11]!;
      expect(t12Base.tideNumber).toBe(12);
      const t12Resolved = resolveExpansionTideSpawnGroups(12, t12Base.groups);
      expect(t12Resolved).not.toBe(t12Base.groups);

      const sumCount = (groups: typeof t12Base.groups): number =>
        groups.reduce((acc, g) => acc + g.count, 0);
      const sumByKind = (groups: typeof t12Base.groups, id: string): number =>
        groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
      const splitTotal = (groups: typeof t12Base.groups): number =>
        sumCount(groups) +
        sumByKind(groups, 'fissure-husk') * 3 +
        sumByKind(groups, 'cinder-brood') * 2;
      const netLivingSplitTotal = (groups: typeof t12Base.groups): number =>
        sumCount(groups) +
        sumByKind(groups, 'fissure-husk') * 2 +
        sumByKind(groups, 'cinder-brood') * 1;
      const rangedCount = (groups: typeof t12Base.groups): number =>
        sumByKind(groups, 'ember-spitter') + sumByKind(groups, 'scorch-hexer');

      // Live T12 baseline sanity
      expect(sumByKind(t12Base.groups, 'slag-carapace')).toBe(4);
      expect(sumByKind(t12Base.groups, 'ash-dragger')).toBe(84);
      expect(sumByKind(t12Base.groups, 'cinder-dart')).toBe(14);
      expect(sumByKind(t12Base.groups, 'fissure-husk')).toBe(8);
      expect(sumByKind(t12Base.groups, 'ember-spitter')).toBe(8);
      expect(sumCount(t12Base.groups)).toBe(118);
      expect(splitTotal(t12Base.groups)).toBe(142);
      expect(rangedCount(t12Base.groups)).toBe(8);

      // Resolved T12 exact per-species counts & ZERO unreduced remainder
      expect(sumByKind(t12Resolved, 'cinder-brood')).toBe(3);
      expect(sumByKind(t12Resolved, 'slag-aegis')).toBe(2);
      expect(sumByKind(t12Resolved, 'ash-warder')).toBe(2);
      expect(sumByKind(t12Resolved, 'flare-skitter')).toBe(3);
      expect(sumByKind(t12Resolved, 'scorch-hexer')).toBe(3);
      expect(sumByKind(t12Resolved, 'slag-carapace')).toBe(2);
      expect(sumByKind(t12Resolved, 'ash-dragger')).toBe(74);
      expect(sumByKind(t12Resolved, 'cinder-dart')).toBe(11);
      expect(sumByKind(t12Resolved, 'fissure-husk')).toBe(5);
      expect(sumByKind(t12Resolved, 'ember-spitter')).toBe(5);
      expect(sumCount(t12Resolved)).toBe(110);
      expect(sumCount(t12Resolved)).toBeLessThanOrEqual(sumCount(t12Base.groups));
      expect(splitTotal(t12Resolved)).toBe(131);
      expect(splitTotal(t12Resolved)).toBeLessThanOrEqual(splitTotal(t12Base.groups));
      expect(netLivingSplitTotal(t12Resolved)).toBe(123);
      expect(netLivingSplitTotal(t12Resolved)).toBeLessThanOrEqual(
        netLivingSplitTotal(t12Base.groups),
      );
      expect(rangedCount(t12Resolved)).toBe(8);
      expect(rangedCount(t12Resolved)).toBe(rangedCount(t12Base.groups));

      // getDefaultTideConfig(12) wires cinder-brood with hpScale 1.28 (round(76*1.28)=97, round(55*1.28)=70)
      const t12Config = getDefaultTideConfig(12);
      const broodGroup = t12Config.groups.find((g) => g.spec.id === 'cinder-brood');
      expect(broodGroup).toBeDefined();
      expect(broodGroup!.count).toBe(3);
      expect(broodGroup!.spec.maxHp).toBe(Math.round(76 * 1.28));
      expect(broodGroup!.spec.maxShield).toBe(Math.round(55 * 1.28));
      expect(broodGroup!.spec.shieldDamageReduction).toBeCloseTo(0.42, 6);
      expect(broodGroup!.spec.speed).toBe(33);
      expect(broodGroup!.spec.splitIntoId).toBe('cinder-dart');
      expect(broodGroup!.spec.splitCount).toBe(2);

      // Yield-to-SSOT guard on T12: full merge returns exact reference; partial merge injects only missing species
      const fullMergedT12 = [
        ...t12Base.groups,
        { ashlingId: 'cinder-brood', count: 3, startDelaySec: 0.9, intervalSec: 3.6 },
        { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.4 },
        { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.1, intervalSec: 4.4 },
        { ashlingId: 'flare-skitter', count: 3, startDelaySec: 1.5, intervalSec: 1.9 },
        { ashlingId: 'scorch-hexer', count: 3, startDelaySec: 1.2, intervalSec: 1.5 },
      ] as const;
      expect(resolveExpansionTideSpawnGroups(12, fullMergedT12)).toBe(fullMergedT12);

      const partialMergedT12 = [
        ...t12Base.groups,
        { ashlingId: 'slag-aegis', count: 2, startDelaySec: 0.4, intervalSec: 4.4 },
        { ashlingId: 'ash-warder', count: 2, startDelaySec: 1.1, intervalSec: 4.4 },
        { ashlingId: 'flare-skitter', count: 3, startDelaySec: 1.5, intervalSec: 1.9 },
        { ashlingId: 'scorch-hexer', count: 3, startDelaySec: 1.2, intervalSec: 1.5 },
      ] as const;
      const partialResolved = resolveExpansionTideSpawnGroups(12, partialMergedT12);
      expect(partialResolved).not.toBe(partialMergedT12);
      expect(sumByKind(partialResolved, 'cinder-brood')).toBe(3);
      expect(sumByKind(partialResolved, 'slag-aegis')).toBe(2);
      expect(sumByKind(partialResolved, 'ash-warder')).toBe(2);
      expect(sumByKind(partialResolved, 'flare-skitter')).toBe(3);
      expect(sumByKind(partialResolved, 'scorch-hexer')).toBe(3);
    });

    it('25.2 Gameplay feel shift proof: (a) early mid-road kill vs close-range defense-line kill spawning 2 fast 124 u/s cinder-darts, (b) tide-split-harvest +1 spawns 3 cinder-darts, (c) shield break transitions brood armor cleanly', () => {
      const broodSpec = makeDataAsherSpec('cinder-brood', 1);

      // (a) Early mid-road kill (y=260) vs close-range defense-line kill (y=DEFENSE_LINE_Y - 30)
      const runSplitKillScenario = (killY: number) => {
        const st = createSimState(202651, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 300,
          turretSpec: makePrecisionTurret({
            damage: 20,
            fireRate: 3,
            projectileSpeed: 900,
            heatPerShot: 0,
            coolRate: 0,
          }),
          tideProvider: makeSoloTide(
            [
              {
                spec: { ...broodSpec, maxHp: 20, maxShield: 0 },
                count: 1,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [TURRET_X],
              },
            ],
            12,
          ),
        });
        stepSim(st, { aimX: TURRET_X, aimY: killY, holdFire: false });
        const brood = st.ashers.find((a) => a.kind === 'cinder-brood')!;
        expect(brood).toBeDefined();
        brood.x = TURRET_X;
        brood.y = killY;

        let spawnedDarts = 0;
        let dartSpeedObserved = 0;
        let dartBreaches = 0;

        for (let t = 0; t < 240 && st.phase === 'combat'; t += 1) {
          const live = st.ashers.filter((a) => a.hp > 0).sort((a, b) => b.y - a.y);
          const target = live[0];
          const evs = stepSim(st, {
            aimX: target?.x ?? TURRET_X,
            aimY: target?.y ?? killY,
            holdFire: target !== undefined,
          });
          for (const a of st.ashers) {
            if (a.kind === 'cinder-dart' && a.isOffspring === true) {
              dartSpeedObserved = Math.max(dartSpeedObserved, a.speed);
            }
          }
          if (spawnedDarts === 0) {
            const dartsNow = st.ashers.filter(
              (a) => a.kind === 'cinder-dart' && a.isOffspring === true,
            );
            if (dartsNow.length > 0) {
              spawnedDarts = dartsNow.length;
            }
          }
          for (const ev of evs) {
            if (ev.type === 'turret_hit' && ev.attackKind === 'breach') {
              dartBreaches += 1;
            }
          }
        }
        return {
          spawnedDarts,
          dartSpeedObserved,
          dartBreaches,
          hullLost: st.maxHp - st.hp,
          kills: st.kills,
        };
      };

      const earlyKill = runSplitKillScenario(260);
      const lateKill = runSplitKillScenario(DEFENSE_LINE_Y - 30);

      // Early mid-road kill spawns 2 fast cinder-darts (93 px/s = 124 road u/s) and intercepts BOTH cleanly
      expect(earlyKill.spawnedDarts).toBe(2);
      expect(earlyKill.dartSpeedObserved).toBeCloseTo(93, 2); // 124 road u/s * 0.75
      expect(earlyKill.dartBreaches).toBe(0);
      expect(earlyKill.hullLost).toBe(0);
      expect(earlyKill.kills).toBe(3); // 1 cinder-brood + 2 cinder-darts

      // Close-range kill at defense line leaves insufficient time to intercept both 124 u/s darts -> immediate breach!
      expect(lateKill.spawnedDarts).toBe(2);
      expect(lateKill.dartSpeedObserved).toBeCloseTo(93, 2);
      expect(lateKill.dartBreaches).toBeGreaterThanOrEqual(1);
      expect(lateKill.hullLost).toBeGreaterThan(earlyKill.hullLost);

      // (b) tide-split-harvest (+1 offspring) spawns exact 3 cinder-darts cleanly
      const splitHarvestCard = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
      expect(splitHarvestCard).toBeDefined();
      const harvestSim = createSimState(202652, {
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: makePrecisionTurret({ damage: 600 }),
        tideProvider: makeSoloTide(
          [{ spec: broodSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
          12,
        ),
      });
      expect(applyUpgradeCard(harvestSim, splitHarvestCard.id)).toBe(true);
      expect(harvestSim.cardMods.splitterExtraOffspring).toBe(1);

      stepSim(harvestSim, { aimX: TURRET_X, aimY: 320, holdFire: false });
      const harvestBrood = harvestSim.ashers.find((a) => a.kind === 'cinder-brood')!;
      harvestBrood.y = 320;
      for (let t = 0; t < 12; t += 1) {
        stepSim(harvestSim, { aimX: harvestBrood.x, aimY: harvestBrood.y, holdFire: t === 0 });
        if (harvestSim.ashers.some((a) => a.kind === 'cinder-dart')) {
          break;
        }
      }
      const harvestDarts = harvestSim.ashers.filter((a) => a.kind === 'cinder-dart');
      expect(harvestDarts).toHaveLength(3);
      for (const dart of harvestDarts) {
        expect(dart.isOffspring).toBe(true);
        expect(dart.speed).toBeCloseTo(93, 2);
      }

      // (c) Shield break transitions brood armor cleanly (42% shield DR while shielded -> full HP damage & hardness drop post-break)
      const armorSim = createSimState(202653, {
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: makePrecisionTurret({
          damage: 30,
          fireRate: 10,
          projectileSpeed: 6000,
          heatPerShot: 0,
          coolRate: 0,
        }),
        tideProvider: makeSoloTide(
          [
            {
              spec: { ...broodSpec, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X],
            },
          ],
          12,
        ),
      });
      stepSim(armorSim, { aimX: TURRET_X, aimY: 360, holdFire: false });
      const armorBrood = armorSim.ashers.find((a) => a.kind === 'cinder-brood')!;
      armorBrood.x = TURRET_X;
      armorBrood.y = 360;
      expect(armorBrood.shield).toBe(55);
      expect(armorBrood.hp).toBe(76);
      expect(armorBrood.hardness).toBeCloseTo(0.72, 6);

      // Shot 1 (shielded): 30 * (1 - 0.42) = 17.4 shield damage, 0 HP loss
      const fireSingleShot = (): HitEvent | undefined => {
        let hitEv: HitEvent | undefined;
        for (let step = 0; step < 12; step += 1) {
          const evs = stepSim(armorSim, { aimX: TURRET_X, aimY: 360, holdFire: step === 0 });
          const found = evs.find(
            (e): e is HitEvent => e.type === 'hit' && e.targetId === armorBrood.id,
          );
          if (found !== undefined) {
            hitEv = found;
            break;
          }
        }
        return hitEv;
      };

      const hit1 = fireSingleShot();
      expect(hit1).toBeDefined();
      expect(armorBrood.shield).toBeCloseTo(55 - 30 * 0.58, 3); // 37.6
      expect(armorBrood.hp).toBe(76);
      expect(computeAshlingEffectiveHardness(armorBrood, computeHardness)).toBeCloseTo(0.72, 6);

      // Advance cooldown and break shield across remaining shots
      for (let shot = 0; shot < 4 && armorBrood.shield > 0; shot += 1) {
        armorSim.turret.fireCooldown = 0;
        fireSingleShot();
      }
      expect(armorBrood.shield).toBe(0);
      expect(armorBrood.hp).toBeGreaterThan(30);
      // Post-shield-break hardness transitions down from 0.72 -> 0.54 (0.72 * 0.75)
      expect(computeAshlingEffectiveHardness(armorBrood, computeHardness)).toBeCloseTo(
        0.72 * 0.75,
        6,
      );

      // Post-break shot deals full unmitigated 30 damage directly to HP (no 42% shield DR)
      const hpBeforeUnshieldedShot = armorBrood.hp;
      armorSim.turret.fireCooldown = 0;
      const postBreakHit = fireSingleShot();
      expect(postBreakHit).toBeDefined();
      expect(hpBeforeUnshieldedShot - armorBrood.hp).toBeCloseTo(30, 3);
    });

    it('25.3 Silhouette, detail overlay, swarm_lod & WebGL/Canvas2D clipping + Bulwark crown SAT compliance: 8-vert convex CW twin-incubator hull, <=34 tris overlay, 2-pod vs 3-pod delta, shield plate present vs broken zero-color, exact no-hitFlash elite tri count, 6-level per-layer monotonicity & WCAG >=3.01:1 over 4 road surfaces + 1x/2x #9 aura, flash-scaled flipped shield bar clearance, C2-1 Canvas2D full-detail clip, C2-2 Bulwark crown SAT zero-overlap, swarm_lod & 11 invalid/degenerate zero-draw guards', () => {
      const ALL_FOUR_ROAD_SURFACES = [0x1e2128, 0x25282f, 0x2c303a, 0x333845] as const;
      const ROAD_LINE_HEX = 0x333845;
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const shieldedBroodSnap = { kind: 'cinder-brood', shield: 55, maxShield: 55 };
      const brokenBroodSnap = { kind: 'cinder-brood', shield: 0, maxShield: 55 };

      const lerpHexLocal = (a: number, b: number, t: number): number => {
        const k = Math.max(0, Math.min(1, t));
        const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
        const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
        const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
        return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
      };

      const isEmeraldTeal = (hex: number): boolean => {
        const r8 = (hex >>> 16) & 0xff;
        const g8 = (hex >>> 8) & 0xff;
        const b8 = hex & 0xff;
        return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8;
      };

      const isSkyBlueBulwark = (hex: number): boolean => {
        const r8 = (hex >>> 16) & 0xff;
        const g8 = (hex >>> 8) & 0xff;
        const b8 = hex & 0xff;
        return r8 >= 90 && r8 <= 140 && g8 >= 180 && b8 >= 210 && b8 > g8;
      };

      const convexPolysOverlap = (
        a: ReadonlyArray<readonly [number, number]>,
        b: ReadonlyArray<readonly [number, number]>,
      ): boolean => {
        for (const poly of [a, b]) {
          for (let i = 0; i < poly.length; i += 1) {
            const p1 = poly[i]!;
            const p2 = poly[(i + 1) % poly.length]!;
            const nx = -(p2[1] - p1[1]);
            const ny = p2[0] - p1[0];
            let minA = Number.POSITIVE_INFINITY;
            let maxA = Number.NEGATIVE_INFINITY;
            for (const p of a) {
              const d = p[0] * nx + p[1] * ny;
              if (d < minA) minA = d;
              if (d > maxA) maxA = d;
            }
            let minB = Number.POSITIVE_INFINITY;
            let maxB = Number.NEGATIVE_INFINITY;
            for (const p of b) {
              const d = p[0] * nx + p[1] * ny;
              if (d < minB) minB = d;
              if (d > maxB) maxB = d;
            }
            if (maxA <= minB + 1e-6 || maxB <= minA + 1e-6) {
              return false;
            }
          }
        }
        return true;
      };

      const buildWcagSurfacesForFlash = (effFlash: number): readonly number[] => {
        const auraDiscHex =
          effFlash > 0 ? lerpHexLocal(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
        const auraPeakAlpha = 0.06 + 0.08 * effFlash;
        const asphalt1 = blendOverBg(auraDiscHex, auraPeakAlpha, ASPHALT_HEX);
        const asphalt2 = blendOverBg(auraDiscHex, auraPeakAlpha, asphalt1);
        const roadLine1 = blendOverBg(auraDiscHex, auraPeakAlpha, ROAD_LINE_HEX);
        const roadLine2 = blendOverBg(auraDiscHex, auraPeakAlpha, roadLine1);
        return [
          ...ALL_FOUR_ROAD_SURFACES,
          asphalt1,
          asphalt2,
          roadLine1,
          roadLine2,
        ];
      };

      // A. 8-vert strictly convex CW twin-incubator heavy brood hull
      const out = new Float64Array(24);
      expect(writeExpansionAshlingHullVerts(shieldedBroodSnap, 270, 360, 0, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(shieldedBroodSnap, 270, 360, -6, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(shieldedBroodSnap, Number.NaN, 360, 16, 0, out)).toBe(0);
      expect(
        writeExpansionAshlingHullVerts(shieldedBroodSnap, 270, 360, 16, 0, new Float64Array(8)),
      ).toBe(0);

      for (const stride of [-99, -1.8, 0, 1.8, 99]) {
        const count = writeExpansionAshlingHullVerts(shieldedBroodSnap, 270, 360, 16, stride, out);
        expect(count).toBe(8);
        let signedArea2 = 0;
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < count; i += 1) {
          const x0 = out[i * 2]!;
          const y0 = out[i * 2 + 1]!;
          const x1 = out[((i + 1) % count) * 2]!;
          const y1 = out[((i + 1) % count) * 2 + 1]!;
          const x2 = out[((i + 2) % count) * 2]!;
          const y2 = out[((i + 2) % count) * 2 + 1]!;
          signedArea2 += x0 * y1 - x1 * y0;
          const cross = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
          expect(cross).toBeGreaterThan(0); // strictly convex CW across full sway range
          if (x0 < minX) minX = x0;
          if (x0 > maxX) maxX = x0;
          if (y0 < minY) minY = y0;
          if (y0 > maxY) maxY = y0;
        }
        expect(signedArea2).toBeGreaterThan(0);
        const widthRatio = (maxX - minX) / 16;
        const heightRatio = (maxY - minY) / 16;
        expect(widthRatio).toBeCloseTo(2.48, 2);
        expect(heightRatio).toBeCloseTo(1.84, 2);
        expect(widthRatio / heightRatio).toBeGreaterThan(1.3); // broad twin-incubator brood vs narrow ash-warder/fissure-husk
        expect((signedArea2 * 0.5) / (16 * 16)).toBeGreaterThan(3.7);
      }

      // B. drawCinderBroodDetailOverlay: pulse < 2Hz, 11 invalid/degenerate zero-draw guards (WebGL + Canvas2D),
      //    <= 34 tris, 2-pod vs 3-pod delta, shielded vs broken shield transition, 6-level per-layer monotonicity + WCAG >= 3.01:1
      expect(CINDER_BROOD_PULSE_HZ).toBe(1.6);
      expect(CINDER_BROOD_PULSE_HZ).toBeLessThan(2.0);
      expect(CINDER_BROOD_POD_STEADY_HEX).toBe(0xd99226);
      expect(CINDER_BROOD_POD_SHIELDED_FLASH_HEX).toBe(0xfbbf24);
      expect(CINDER_BROOD_POD_BROKEN_STEADY_HEX).toBe(0xe5a432);
      expect(CINDER_BROOD_POD_BROKEN_FLASH_HEX).toBe(0xfde047);
      expect(CINDER_BROOD_POD_CORE_STEADY_HEX).toBe(0xead87a);
      expect(CINDER_BROOD_POD_CORE_FLASH_HEX).toBe(0xfef9c3);
      expect(CINDER_BROOD_EYE_STEADY_HEX).toBe(0xd99226);
      expect(CINDER_BROOD_EYE_FLASH_HEX).toBe(0xfde047);

      const invalidOverlayInputs: ReadonlyArray<{
        readonly label: string;
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly bounds?: { minX: number; maxX: number; minY: number; maxY: number };
      }> = [
        { label: 'r === 0', cx: 270, cy: 360, r: 0, bounds: clipBounds },
        { label: 'r < 0', cx: 270, cy: 360, r: -5, bounds: clipBounds },
        { label: 'r === NaN', cx: 270, cy: 360, r: Number.NaN, bounds: clipBounds },
        { label: 'cx === NaN', cx: Number.NaN, cy: 360, r: 16, bounds: clipBounds },
        { label: 'cy === Infinity', cx: 270, cy: Number.POSITIVE_INFINITY, r: 16, bounds: clipBounds },
        { label: 'clipBounds minX === maxX', cx: 270, cy: 360, r: 16, bounds: { minX: 270, maxX: 270, minY: 100, maxY: 600 } },
        { label: 'clipBounds minX > maxX', cx: 270, cy: 360, r: 16, bounds: { minX: 300, maxX: 200, minY: 100, maxY: 600 } },
        { label: 'clipBounds minY === maxY', cx: 270, cy: 360, r: 16, bounds: { minX: 100, maxX: 400, minY: 360, maxY: 360 } },
        { label: 'clipBounds minY > maxY', cx: 270, cy: 360, r: 16, bounds: { minX: 100, maxX: 400, minY: 500, maxY: 200 } },
        { label: 'clipBounds minX === NaN', cx: 270, cy: 360, r: 16, bounds: { minX: Number.NaN, maxX: 400, minY: 100, maxY: 600 } },
        { label: 'clipBounds maxX === Infinity', cx: 270, cy: 360, r: 16, bounds: { minX: 100, maxX: Number.POSITIVE_INFINITY, minY: 100, maxY: 600 } },
      ];
      expect(invalidOverlayInputs).toHaveLength(11);
      for (const bad of invalidOverlayInputs) {
        const badWebGl = new RecordingWebGLGraphics();
        drawCinderBroodDetailOverlay(
          badWebGl,
          shieldedBroodSnap,
          bad.cx,
          bad.cy,
          bad.r,
          0,
          2,
          true,
          1,
          156,
          bad.bounds,
        );
        expect(badWebGl.triangles.length, `WebGL tris for ${bad.label}`).toBe(0);
        expect(badWebGl.rects.length, `WebGL rects for ${bad.label}`).toBe(0);
        expect(badWebGl.strokePathCount, `WebGL strokePath for ${bad.label}`).toBe(0);

        let badCanvasCalls = 0;
        const badCanvas: AshlingVisualGraphicsLike = {
          fillStyle: () => { badCanvasCalls += 1; },
          lineStyle: () => { badCanvasCalls += 1; },
          fillRect: () => { badCanvasCalls += 1; },
          beginPath: () => { badCanvasCalls += 1; },
          moveTo: () => { badCanvasCalls += 1; },
          lineTo: () => { badCanvasCalls += 1; },
          closePath: () => { badCanvasCalls += 1; },
          fillPath: () => { badCanvasCalls += 1; },
          strokePath: () => { badCanvasCalls += 1; },
        };
        drawCinderBroodDetailOverlay(
          badCanvas,
          shieldedBroodSnap,
          bad.cx,
          bad.cy,
          bad.r,
          0,
          2,
          true,
          1,
          156,
          bad.bounds,
        );
        expect(badCanvasCalls, `Canvas2D calls for ${bad.label}`).toBe(0);
      }

      // 2-pod vs 3-pod delta & shielded vs broken shield plate presence/absence
      const gSh2 = new RecordingWebGLGraphics();
      const gSh3 = new RecordingWebGLGraphics();
      const gBr2 = new RecordingWebGLGraphics();
      const gBr3 = new RecordingWebGLGraphics();
      drawCinderBroodDetailOverlay(gSh2, shieldedBroodSnap, 270, 360, 16, 0, 2, true, 1, 156, clipBounds);
      drawCinderBroodDetailOverlay(gSh3, shieldedBroodSnap, 270, 360, 16, 0, 3, true, 1, 156, clipBounds);
      drawCinderBroodDetailOverlay(gBr2, brokenBroodSnap, 270, 360, 16, 0, 2, true, 1, 156, clipBounds);
      drawCinderBroodDetailOverlay(gBr3, brokenBroodSnap, 270, 360, 16, 0, 3, true, 1, 156, clipBounds);
      expect(gSh2.strokePathCount).toBe(0);
      expect(gSh3.strokePathCount).toBe(0);
      expect(gBr2.strokePathCount).toBe(0);
      expect(gBr3.strokePathCount).toBe(0);
      expect(gSh2.triangles.length).toBe(28); // 4 spine + 8 pods (2x4) + 16 4-seg front shield plate
      expect(gSh3.triangles.length).toBe(32); // +4 tris for 3rd brood pod (<= 34!)
      expect(gSh3.triangles.length).toBeLessThanOrEqual(34);
      expect(gBr2.triangles.length).toBe(16); // 4 spine + 8 exposed pods + 4 prow cracks (ZERO shield plate!)
      expect(gBr3.triangles.length).toBe(20); // +4 tris for 3rd brood pod

      // Shielded has 8 backing + 8 rim shield-plate tris; broken has ZERO shield-plate colors!
      expect(gSh2.triangles.filter((t) => t.color === CINDER_BROOD_SHIELD_BACK_HEX)).toHaveLength(8);
      expect(gSh2.triangles.filter((t) => t.color === CINDER_BROOD_SHIELD_FLASH_HEX)).toHaveLength(8);
      const shieldPlateColors = new Set([
        CINDER_BROOD_SHIELD_BACK_HEX,
        CINDER_BROOD_SHIELD_STEADY_HEX,
        CINDER_BROOD_SHIELD_FLASH_HEX,
      ]);
      for (const tri of [...gBr2.triangles, ...gBr3.triangles]) {
        expect(shieldPlateColors.has(tri.color)).toBe(false);
      }

      // Exposed pods swell visibly larger when shield breaks
      const podSpanY = (tris: readonly RecordedTri[]): number => {
        let lo = Number.POSITIVE_INFINITY;
        let hi = Number.NEGATIVE_INFINITY;
        for (const t of tris) {
          lo = Math.min(lo, t.y0, t.y1, t.y2);
          hi = Math.max(hi, t.y0, t.y1, t.y2);
        }
        return hi - lo;
      };
      const shPodSpan = podSpanY(gSh2.triangles.slice(4, 6));
      const brPodSpan = podSpanY(gBr2.triangles.slice(4, 6));
      expect(brPodSpan).toBeGreaterThan(shPodSpan * 1.15);

      // 6-level per-layer strict monotonicity (at BOTH pulse peak 156ms AND trough 469ms)
      // + WCAG >= 3.01:1 over all 4 dark road surfaces + 1x & 2x #9 peak teal aura!
      const darkStructColors = new Set([CINDER_BROOD_SPINE_HEX, CINDER_BROOD_SHIELD_BACK_HEX]);
      const flashSteps = [
        [false, 0],
        [true, 0.05],
        [true, 0.25],
        [true, 0.5],
        [true, 0.75],
        [true, 1.0],
      ] as const;

      for (const sampleTimeMs of [156, 469] as const) {
        // Shielded per-layer series
        const shPodOuterLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const shPodCoreLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const shPlateRimLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const shEyeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        // Broken-shield per-layer series
        const brPodOuterLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const brPodCoreLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const brCrackLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const brEyeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);

        for (const [fOn, fInt] of flashSteps) {
          const effFlash = fOn ? fInt : 0;
          const wcagSurfaces = buildWcagSurfacesForFlash(effFlash);

          // Check hullStroke WCAG >= 3.01:1 at every flash level over all surfaces
          const hullStrokeHex =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_RIM_STEADY_HEX, CINDER_BROOD_RIM_FLASH_HEX, effFlash)
              : CINDER_BROOD_RIM_STEADY_HEX;
          for (const bgHex of wcagSurfaces) {
            expect(
              contrastRatioHex(hullStrokeHex, 1, bgHex),
              `hullStroke WCAG @ eff=${effFlash}, bg=#${bgHex.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.01);
          }

          // Shielded overlay
          const gSh = new RecordingWebGLGraphics();
          drawCinderBroodDetailOverlay(
            gSh,
            shieldedBroodSnap,
            270,
            360,
            16,
            0,
            2,
            fOn,
            fInt,
            sampleTimeMs,
            clipBounds,
          );
          expect(gSh.triangles.length).toBe(28);
          const shPodOuterTris = gSh.triangles.slice(4, 8);
          const shPodCoreTris = gSh.triangles.slice(8, 12);
          const shPlateRimTris = gSh.triangles.slice(20, 28);
          const shEyeRects = gSh.rects.filter((rc) => !darkStructColors.has(rc.color));
          expect(shEyeRects).toHaveLength(2);
          for (const bgHex of wcagSurfaces) {
            for (const tri of [...shPodOuterTris, ...shPodCoreTris, ...shPlateRimTris]) {
              expect(
                contrastRatioHex(tri.color, tri.alpha, bgHex),
                `shielded tri WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
            for (const eye of shEyeRects) {
              expect(
                contrastRatioHex(eye.color, eye.alpha, bgHex),
                `shielded eye WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }

          // Broken-shield overlay
          const gBr = new RecordingWebGLGraphics();
          drawCinderBroodDetailOverlay(
            gBr,
            brokenBroodSnap,
            270,
            360,
            16,
            0,
            2,
            fOn,
            fInt,
            sampleTimeMs,
            clipBounds,
          );
          expect(gBr.triangles.length).toBe(16);
          const expectedShieldRimHex =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, effFlash)
              : CINDER_BROOD_SHIELD_STEADY_HEX;
          expect(
            gBr.triangles.filter(
              (t) =>
                t.color === CINDER_BROOD_SHIELD_BACK_HEX || t.color === expectedShieldRimHex,
            ),
          ).toHaveLength(0);
          const brPodOuterTris = gBr.triangles.slice(4, 8);
          const brPodCoreTris = gBr.triangles.slice(8, 12);
          const brCrackTris = gBr.triangles.slice(12, 16);
          const brEyeRects = gBr.rects.filter((rc) => !darkStructColors.has(rc.color));
          expect(brEyeRects).toHaveLength(2);
          for (const bgHex of wcagSurfaces) {
            for (const tri of [...brPodOuterTris, ...brPodCoreTris, ...brCrackTris]) {
              expect(
                contrastRatioHex(tri.color, tri.alpha, bgHex),
                `broken tri WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
            for (const eye of brEyeRects) {
              expect(
                contrastRatioHex(eye.color, eye.alpha, bgHex),
                `broken eye WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }

          for (let sIdx = 0; sIdx < ALL_FOUR_ROAD_SURFACES.length; sIdx += 1) {
            const bgHex = ALL_FOUR_ROAD_SURFACES[sIdx]!;
            shPodOuterLum[sIdx]!.push(
              hexRelLum(blendOverBg(shPodOuterTris[0]!.color, shPodOuterTris[0]!.alpha, bgHex)),
            );
            shPodCoreLum[sIdx]!.push(
              hexRelLum(blendOverBg(shPodCoreTris[0]!.color, shPodCoreTris[0]!.alpha, bgHex)),
            );
            shPlateRimLum[sIdx]!.push(
              hexRelLum(blendOverBg(shPlateRimTris[0]!.color, shPlateRimTris[0]!.alpha, bgHex)),
            );
            shEyeLum[sIdx]!.push(
              hexRelLum(blendOverBg(shEyeRects[0]!.color, shEyeRects[0]!.alpha, bgHex)),
            );
            brPodOuterLum[sIdx]!.push(
              hexRelLum(blendOverBg(brPodOuterTris[0]!.color, brPodOuterTris[0]!.alpha, bgHex)),
            );
            brPodCoreLum[sIdx]!.push(
              hexRelLum(blendOverBg(brPodCoreTris[0]!.color, brPodCoreTris[0]!.alpha, bgHex)),
            );
            brCrackLum[sIdx]!.push(
              hexRelLum(blendOverBg(brCrackTris[0]!.color, brCrackTris[0]!.alpha, bgHex)),
            );
            brEyeLum[sIdx]!.push(
              hexRelLum(blendOverBg(brEyeRects[0]!.color, brEyeRects[0]!.alpha, bgHex)),
            );
          }
        }

        for (const seriesBySurface of [
          shPodOuterLum,
          shPodCoreLum,
          shPlateRimLum,
          shEyeLum,
          brPodOuterLum,
          brPodCoreLum,
          brCrackLum,
          brEyeLum,
        ]) {
          for (const series of seriesBySurface) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }
      }

      // Flash-OFF strict time invariance (both shielded and broken)
      for (const snap of [shieldedBroodSnap, brokenBroodSnap]) {
        const refG = new RecordingWebGLGraphics();
        drawCinderBroodDetailOverlay(refG, snap, 270, 360, 16, 0, 2, false, 0, 0, clipBounds);
        for (const tMs of [156, 312, 469, 987]) {
          const cmpG = new RecordingWebGLGraphics();
          drawCinderBroodDetailOverlay(cmpG, snap, 270, 360, 16, 0, 2, false, 0, tMs, clipBounds);
          expect(cmpG.triangles).toEqual(refG.triangles);
          expect(cmpG.rects).toEqual(refG.rects);
        }
      }

      // WebGL + Canvas2D clipping on all 4 road borders + completely outside zero-draw
      for (const [ex, ey] of [
        [ROAD_LEFT + 2, 360],
        [ROAD_RIGHT - 2, 360],
        [270, TOP_ENGAGE_Y + 2],
        [270, DEFENSE_LINE_Y - 2],
      ] as const) {
        const edgeGfx = new RecordingWebGLGraphics();
        drawCinderBroodDetailOverlay(
          edgeGfx,
          shieldedBroodSnap,
          ex,
          ey,
          16,
          0,
          2,
          true,
          1,
          156,
          clipBounds,
        );
        expect(edgeGfx.strokePathCount).toBe(0);
        for (const t of edgeGfx.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
            expect(y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
          }
        }
        for (const rc of edgeGfx.rects) {
          expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }

        const pathPts: Array<{ x: number; y: number }> = [];
        const canvasRects: Array<{ x: number; y: number; w: number; h: number }> = [];
        const canvasFallback: AshlingVisualGraphicsLike = {
          fillStyle: () => {},
          lineStyle: () => {},
          fillRect: (x, y, w, h) => {
            canvasRects.push({ x, y, w, h });
          },
          beginPath: () => {},
          moveTo: (x, y) => {
            pathPts.push({ x, y });
          },
          lineTo: (x, y) => {
            pathPts.push({ x, y });
          },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {},
        };
        drawCinderBroodDetailOverlay(
          canvasFallback,
          shieldedBroodSnap,
          ex,
          ey,
          16,
          0,
          2,
          true,
          1,
          156,
          clipBounds,
        );
        expect(pathPts.length).toBeGreaterThan(0);
        for (const pt of pathPts) {
          expect(pt.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(pt.x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(pt.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(pt.y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
        for (const rc of canvasRects) {
          expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
      }

      let outsideCalls = 0;
      const outsideCanvas: AshlingVisualGraphicsLike = {
        fillStyle: () => { outsideCalls += 1; },
        lineStyle: () => { outsideCalls += 1; },
        fillRect: () => { outsideCalls += 1; },
        beginPath: () => { outsideCalls += 1; },
        moveTo: () => { outsideCalls += 1; },
        lineTo: () => { outsideCalls += 1; },
        closePath: () => { outsideCalls += 1; },
        fillPath: () => { outsideCalls += 1; },
        strokePath: () => { outsideCalls += 1; },
      };
      drawCinderBroodDetailOverlay(
        outsideCanvas,
        shieldedBroodSnap,
        ROAD_LEFT - 50,
        360,
        16,
        0,
        2,
        true,
        1,
        156,
        clipBounds,
      );
      expect(outsideCalls).toBe(0);

      // C. AshtideScene: exact no-hitFlash elite tri count (proves elite bracket & generic shield-arc skip + fillConvexPolyFan),
      //    flash-scaled flipped-below shield bar clearance (C2-3), C2-1 full-detail Canvas2D clipping,
      //    C2-2 Bulwark crown SAT zero-overlap, swarm_lod shielded vs broken-shield, and hitFlash/non-flash contour clipping
      const sceneVis = new AshtideScene();
      sceneVis.create();
      const sV = sceneVis as unknown as SceneProbe;
      try {
        sV.worldGfx = new RecordingWebGLGraphics();
        const broodEntity: Asher = {
          id: 9011,
          kind: 'cinder-brood',
          name: '灰巢重母',
          archetype: 'splitter',
          x: 270,
          y: 320,
          vx: 0,
          vy: 33,
          radius: 16,
          hp: 76,
          maxHp: 76,
          shield: 55,
          maxShield: 55,
          armor: 0,
          hardness: 0.72,
          speed: 33,
          contactDamage: 12,
          reward: 31,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          splitIntoId: 'cinder-dart',
          splitCount: 2,
        };
        const brokenBroodEntity: Asher = { ...broodEntity, id: 9012, shield: 0 };

        // Exact no-hitFlash elite tri count:
        // 6 (hullStroke via fillConvexPolyFan) + 6 (hullFill via fillConvexPolyFan) + 28 (shielded 2-pod overlay) = 40!
        // Proves BOTH elite bracket skip (0 bracket tris) AND generic shield-arc skip (0 0x38bdf8/0x7dd3fc arc tris)!
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.visualTimeMs = 156;
        sV.sim.cardMods.splitterExtraOffspring = 0;
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, 270, 320, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        expect(sV.worldGfx.triangles.length).toBe(40);
        expect(
          sV.worldGfx.triangles.filter((t) => t.color === 0x38bdf8 || t.color === 0x7dd3fc),
        ).toHaveLength(0);

        // With tide-split-harvest (+1 offspring): exact 44 tris (6 + 6 + 32)
        sV.sim.cardMods.splitterExtraOffspring = 1;
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, 270, 320, 1, 'elite');
        expect(sV.worldGfx.triangles.length).toBe(44);
        sV.sim.cardMods.splitterExtraOffspring = 0;

        // Broken-shield elite: exact 28 tris (6 + 6 + 16), zero shield-plate color!
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, brokenBroodEntity, 270, 320, 1, 'elite');
        expect(sV.worldGfx.triangles.length).toBe(28);
        expect(
          sV.worldGfx.triangles.filter(
            (t) =>
              t.color === CINDER_BROOD_SHIELD_BACK_HEX ||
              t.color === CINDER_BROOD_SHIELD_FLASH_HEX,
          ),
        ).toHaveLength(0);

        // Flipped-below shield bar (near top edge y=92, belowOffsetPx=12): species-matched violet carapace border
        // (Flash-ON 1.0 -> 0xf5c2ff @ alpha 1.0; Flash-OFF 0 -> 0xd482ec @ alpha 0.88) & >= 2px clearance below front shield plate
        const flippedBarLayout = computeAsherBarLayout(92, 16, false, true, undefined, 12);
        expect(flippedBarLayout.visible).toBe(true);
        expect(flippedBarLayout.flippedBelow).toBe(true);
        expect(flippedBarLayout.shY).not.toBeNull();

        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, 270, 92, 1, 'elite');
        const shieldPlateTrisOn = sV.worldGfx.triangles.filter(
          (t) =>
            t.color === CINDER_BROOD_SHIELD_BACK_HEX ||
            t.color === CINDER_BROOD_SHIELD_FLASH_HEX,
        );
        expect(shieldPlateTrisOn.length).toBe(16);
        const shieldPlateMaxYOn = Math.max(
          ...shieldPlateTrisOn.flatMap((t) => [t.y0, t.y1, t.y2]),
        );
        const shieldBarRimOn = sV.worldGfx.rects.filter(
          (rc) =>
            Math.abs(rc.y - (flippedBarLayout.shY! - 1)) < 0.05 &&
            Math.abs(rc.h - 6) < 0.05 &&
            rc.w >= 36,
        );
        expect(shieldBarRimOn).toHaveLength(1);
        expect(shieldBarRimOn[0]!.color).toBe(CINDER_BROOD_SHIELD_FLASH_HEX);
        expect(shieldBarRimOn[0]!.alpha).toBeCloseTo(1.0, 5);
        expect(shieldBarRimOn[0]!.y - shieldPlateMaxYOn).toBeGreaterThanOrEqual(2);

        sV.accessibility = { ...sV.accessibility, flashEnabled: false, flashIntensity: 0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, 270, 92, 1, 'elite');
        const shieldPlateTrisOff = sV.worldGfx.triangles.filter(
          (t) =>
            t.color === CINDER_BROOD_SHIELD_BACK_HEX ||
            t.color === CINDER_BROOD_SHIELD_STEADY_HEX,
        );
        expect(shieldPlateTrisOff.length).toBe(16);
        const shieldPlateMaxYOff = Math.max(
          ...shieldPlateTrisOff.flatMap((t) => [t.y0, t.y1, t.y2]),
        );
        const shieldBarRimOff = sV.worldGfx.rects.filter(
          (rc) =>
            Math.abs(rc.y - (flippedBarLayout.shY! - 1)) < 0.05 &&
            Math.abs(rc.h - 6) < 0.05 &&
            rc.w >= 36,
        );
        expect(shieldBarRimOff).toHaveLength(1);
        expect(shieldBarRimOff[0]!.color).toBe(CINDER_BROOD_SHIELD_STEADY_HEX);
        expect(shieldBarRimOff[0]!.alpha).toBeCloseTo(0.88, 5);
        expect(shieldBarRimOff[0]!.y - shieldPlateMaxYOff).toBeGreaterThanOrEqual(2);

        // swarm_lod shielded vs broken-shield: dark violet spine 0x1b1222, Flash-modulated shield accent vs exposed amber pod diamond,
        // Flash-modulated eyes, WCAG >= 3.01:1, strict 6-point per-layer monotonicity, Flash-OFF time-invariance, clipped on WebGL + Canvas2D
        const lodHullStrokeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodShieldAccentLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodBrokenPodOuterLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodBrokenPodCoreLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodEyeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);

        for (const [fOn, fInt] of flashSteps) {
          const effFlash = fOn ? fInt : 0;
          const wcagSurfaces = buildWcagSurfacesForFlash(effFlash);
          const expectedRim =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_RIM_STEADY_HEX, CINDER_BROOD_RIM_FLASH_HEX, effFlash)
              : CINDER_BROOD_RIM_STEADY_HEX;
          const expectedShieldAccent =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, effFlash)
              : CINDER_BROOD_SHIELD_STEADY_HEX;
          const expectedLodEye =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_EYE_STEADY_HEX, CINDER_BROOD_EYE_FLASH_HEX, effFlash)
              : CINDER_BROOD_EYE_STEADY_HEX;

          sV.accessibility = { ...sV.accessibility, flashEnabled: fOn, flashIntensity: fInt };

          // Shielded swarm_lod
          sV.worldGfx.clear();
          sV.drawAsher(sV.worldGfx, broodEntity, 270, 320, 120, 'swarm_lod');
          expect(sV.worldGfx.strokePathCount).toBe(0);
          expect(sV.worldGfx.triangles.length).toBe(6); // 3 hullStroke + 3 hullFill (NO exposed pod diamond!)
          expect(sV.worldGfx.rects[0]!.color).toBe(CINDER_BROOD_SPINE_HEX);
          const shLodHullStroke = sV.worldGfx.triangles.slice(0, 3);
          const shLodHullFill = sV.worldGfx.triangles.slice(3, 6);
          expect(shLodHullStroke[0]!.color).toBe(expectedRim);
          expect(shLodHullFill[0]!.color).toBe(CINDER_BROOD_HULL_FILL_HEX);
          const shAccentRects = sV.worldGfx.rects.filter((rc) => rc.color === expectedShieldAccent);
          expect(shAccentRects).toHaveLength(2);
          const shLodEyes = sV.worldGfx.rects.filter((rc) => rc.color === expectedLodEye);
          expect(shLodEyes).toHaveLength(2);

          // Broken-shield swarm_lod
          sV.worldGfx.clear();
          sV.drawAsher(sV.worldGfx, brokenBroodEntity, 270, 320, 120, 'swarm_lod');
          expect(sV.worldGfx.strokePathCount).toBe(0);
          expect(sV.worldGfx.triangles.length).toBe(10); // 3 hullStroke + 3 hullFill + 2 podOuter + 2 podCore
          expect(sV.worldGfx.rects[0]!.color).toBe(CINDER_BROOD_SPINE_HEX);
          expect(
            sV.worldGfx.rects.filter(
              (rc) =>
                rc.color === CINDER_BROOD_SHIELD_BACK_HEX || rc.color === expectedShieldAccent,
            ),
          ).toHaveLength(0);
          const brLodPodOuter = sV.worldGfx.triangles.slice(6, 8);
          const brLodPodCore = sV.worldGfx.triangles.slice(8, 10);

          if (!fOn) {
            const forbiddenFlash = new Set([
              CINDER_BROOD_RIM_FLASH_HEX,
              CINDER_BROOD_SHIELD_FLASH_HEX,
              CINDER_BROOD_POD_BROKEN_FLASH_HEX,
              CINDER_BROOD_POD_CORE_FLASH_HEX,
              CINDER_BROOD_EYE_FLASH_HEX,
            ]);
            for (const tri of sV.worldGfx.triangles) {
              expect(forbiddenFlash.has(tri.color)).toBe(false);
            }
            for (const rc of sV.worldGfx.rects) {
              expect(forbiddenFlash.has(rc.color)).toBe(false);
            }
            const refLodTris = [...sV.worldGfx.triangles];
            const refLodRects = [...sV.worldGfx.rects];
            sV.visualTimeMs = 777;
            sV.worldGfx.clear();
            sV.drawAsher(sV.worldGfx, brokenBroodEntity, 270, 320, 120, 'swarm_lod');
            expect(sV.worldGfx.triangles).toEqual(refLodTris);
            expect(sV.worldGfx.rects).toEqual(refLodRects);
          }

          for (const bgHex of [...wcagSurfaces, CINDER_BROOD_HULL_FILL_HEX]) {
            expect(contrastRatioHex(shLodHullStroke[0]!.color, 1, bgHex)).toBeGreaterThanOrEqual(
              3.01,
            );
            expect(
              contrastRatioHex(shAccentRects[0]!.color, shAccentRects[0]!.alpha, bgHex),
            ).toBeGreaterThanOrEqual(3.01);
            expect(
              contrastRatioHex(brLodPodOuter[0]!.color, brLodPodOuter[0]!.alpha, bgHex),
            ).toBeGreaterThanOrEqual(3.01);
            expect(
              contrastRatioHex(brLodPodCore[0]!.color, brLodPodCore[0]!.alpha, bgHex),
            ).toBeGreaterThanOrEqual(3.01);
            expect(contrastRatioHex(shLodEyes[0]!.color, 1, bgHex)).toBeGreaterThanOrEqual(3.01);
          }

          for (let sIdx = 0; sIdx < ALL_FOUR_ROAD_SURFACES.length; sIdx += 1) {
            const bgHex = ALL_FOUR_ROAD_SURFACES[sIdx]!;
            lodHullStrokeLum[sIdx]!.push(
              hexRelLum(blendOverBg(shLodHullStroke[0]!.color, 1, bgHex)),
            );
            lodShieldAccentLum[sIdx]!.push(
              hexRelLum(blendOverBg(shAccentRects[0]!.color, shAccentRects[0]!.alpha, bgHex)),
            );
            lodBrokenPodOuterLum[sIdx]!.push(
              hexRelLum(blendOverBg(brLodPodOuter[0]!.color, brLodPodOuter[0]!.alpha, bgHex)),
            );
            lodBrokenPodCoreLum[sIdx]!.push(
              hexRelLum(blendOverBg(brLodPodCore[0]!.color, brLodPodCore[0]!.alpha, bgHex)),
            );
            lodEyeLum[sIdx]!.push(hexRelLum(blendOverBg(shLodEyes[0]!.color, 1, bgHex)));
          }
        }

        for (const seriesBySurface of [
          lodHullStrokeLum,
          lodShieldAccentLum,
          lodBrokenPodOuterLum,
          lodBrokenPodCoreLum,
          lodEyeLum,
        ]) {
          for (const series of seriesBySurface) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }

        // swarm_lod Canvas2D clipping check at road edge (both shielded and broken)
        for (const entity of [broodEntity, brokenBroodEntity]) {
          const pts: Array<{ x: number; y: number }> = [];
          const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
          const c2d: AshlingVisualGraphicsLike & { strokeRect: () => void } = {
            fillStyle: () => {},
            lineStyle: () => {},
            fillRect: (x, y, w, h) => { rects.push({ x, y, w, h }); },
            strokeRect: () => {},
            beginPath: () => {},
            moveTo: (x, y) => { pts.push({ x, y }); },
            lineTo: (x, y) => { pts.push({ x, y }); },
            closePath: () => {},
            fillPath: () => {},
            strokePath: () => {},
          };
          sV.drawAsher(
            c2d as unknown as RecordingWebGLGraphics,
            entity,
            ROAD_LEFT + 3,
            320,
            120,
            'swarm_lod',
          );
          expect(pts.length).toBeGreaterThan(0);
          for (const pt of pts) {
            expect(pt.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(pt.x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
          for (const rc of rects) {
            expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
        }

        // C2-1 Full-detail Canvas2D drawAsher clipping for #11 cinder-brood (shielded & broken)
        // straddling left guardrail (x=66) & top HUD (y=74), plus right guardrail & bottom defense wall
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.visualTimeMs = 156;
        for (const [label, entity] of [
          ['shielded #11 cinder-brood', broodEntity],
          ['broken #11 cinder-brood', brokenBroodEntity],
        ] as const) {
          for (const [posLabel, px, py] of [
            ['top-left guardrail/HUD (66, 74)', 66, TOP_ENGAGE_Y],
            ['right guardrail (474, 360)', 474, 360],
            ['bottom defense wall (66, 816)', 66, DEFENSE_LINE_Y - 4],
          ] as const) {
            const c2dVerts: Array<{ x: number; y: number }> = [];
            const c2dRects: Array<{ x: number; y: number; w: number; h: number }> = [];
            let c2dStrokePathCount = 0;
            const canvas2D: AshlingVisualGraphicsLike & { strokeRect: () => void } = {
              fillStyle: () => {},
              lineStyle: () => {},
              fillRect: (x, y, w, h) => {
                c2dRects.push({ x, y, w, h });
              },
              strokeRect: () => {},
              beginPath: () => {},
              moveTo: (x, y) => {
                c2dVerts.push({ x, y });
              },
              lineTo: (x, y) => {
                c2dVerts.push({ x, y });
              },
              closePath: () => {},
              fillPath: () => {},
              strokePath: () => {
                c2dStrokePathCount += 1;
              },
            };
            const placed: Asher = { ...entity, x: px, y: py };
            sV.drawAsher(
              canvas2D as unknown as RecordingWebGLGraphics,
              placed,
              px,
              py,
              1,
              'elite',
            );
            expect(c2dStrokePathCount, `${label} ${posLabel}: strokePathCount === 0`).toBe(0);
            expect(c2dVerts.length, `${label} ${posLabel}: emits clipped vertices`).toBeGreaterThan(
              0,
            );
            for (const v of c2dVerts) {
              expect(
                v.x,
                `${label} ${posLabel}: vx=${v.x.toFixed(2)} >= ${ROAD_LEFT}`,
              ).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
              expect(
                v.x,
                `${label} ${posLabel}: vx=${v.x.toFixed(2)} <= ${ROAD_RIGHT}`,
              ).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
              expect(
                v.y,
                `${label} ${posLabel}: vy=${v.y.toFixed(2)} >= ${TOP_ENGAGE_Y}`,
              ).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
              expect(
                v.y,
                `${label} ${posLabel}: vy=${v.y.toFixed(2)} <= ${DEFENSE_LINE_Y}`,
              ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
            for (const rc of c2dRects) {
              expect(rc.x, `${label} ${posLabel}: rx >= ${ROAD_LEFT}`).toBeGreaterThanOrEqual(
                ROAD_LEFT - 1e-6,
              );
              expect(rc.x + rc.w, `${label} ${posLabel}: rx+rw <= ${ROAD_RIGHT}`).toBeLessThanOrEqual(
                ROAD_RIGHT + 1e-6,
              );
              expect(rc.y, `${label} ${posLabel}: ry >= ${TOP_ENGAGE_Y}`).toBeGreaterThanOrEqual(
                TOP_ENGAGE_Y - 1e-6,
              );
              expect(
                rc.y + rc.h,
                `${label} ${posLabel}: ry+rh <= ${DEFENSE_LINE_Y}`,
              ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
          }
        }

        // White hit-flash (6-tri fillConvexPolyFan + 8-tri protruding shield prow) + Flash-OFF non-flash contour both clip inside WORLD_HIGHWAY_CLIP_BOUNDS
        sV.hitFlashController.trigger(sV.getEntityIdKey(broodEntity.id), 0.72, false);
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, 270, 320, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        const centerFlashTris = sV.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(centerFlashTris).toHaveLength(14); // 6 hull (fillConvexPolyFan) + 8 protruding prow shield plate!

        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, ROAD_LEFT + 4, 320, 1, 'elite');
        const edgeFlashTris = sV.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(edgeFlashTris.length).toBeGreaterThanOrEqual(4);
        for (const t of edgeFlashTris) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
        }

        // Flash-OFF non-flash contour clips cleanly inside WORLD_HIGHWAY_CLIP_BOUNDS
        sV.accessibility = { ...sV.accessibility, flashEnabled: false, flashIntensity: 0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, broodEntity, ROAD_LEFT + 4, 320, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        const cueTris = sV.worldGfx.triangles.filter(
          (t) => t.color === 0x9fd4e8 || t.color === 0xe6e8ec,
        );
        expect(cueTris.length).toBeGreaterThan(8);
        for (const t of cueTris) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
        }

        // C2-2 Bulwark Crown SAT zero-overlap for #11 cinder-brood (shielded & broken):
        // BULWARK_CROWN_ARC_UNIT_6 + Boss chevron (source=1) AND #9 emerald-teal triad crest (source=2)
        // must have ZERO overlap with brood hull/overlay, ZERO self-overlap, and >= 0.25px clearance below overhead HP bar rim
        sV.fxGfx = new RecordingWebGLGraphics();
        sV.hudGfx = new RecordingWebGLGraphics();
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const warderEmitter: Asher = {
          id: 25301,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 200,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 135, damageReduction: 0.32 },
        };
        const bossEmitter: Asher = {
          id: 25302,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 380,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 120,
          escortDamageReduction: 0.25,
        };
        sV.sim.ashers = [warderEmitter, bossEmitter];
        sV.worldGfx.clear();
        sV.renderWorld(1);

        const broodSatVariants: ReadonlyArray<{
          readonly label: string;
          readonly base: Asher;
          readonly expectedHullTris: number;
        }> = [
          { label: '#11 cinder-brood shielded', base: broodEntity, expectedHullTris: 40 },
          { label: '#11 cinder-brood broken', base: brokenBroodEntity, expectedHullTris: 28 },
        ];

        for (const timeMs of [0, 143, 428] as const) {
          sV.visualTimeMs = timeMs;
          for (const expectedSource of [1, 2] as const) {
            const allyX = expectedSource === 2 ? 190 : 410;
            for (let vIdx = 0; vIdx < broodSatVariants.length; vIdx += 1) {
              const variant = broodSatVariants[vIdx]!;
              const ally: Asher = {
                ...variant.base,
                id: 25310 + expectedSource * 10 + vIdx,
                x: allyX,
                y: 360,
              };
              const tag = `${variant.label} src=${expectedSource} t=${timeMs}`;
              expect(sV.classifyBulwarkProtectionSource(ally), tag).toBe(expectedSource);

              sV.worldGfx.clear();
              sV.drawAsher(sV.worldGfx, ally, ally.x, ally.y, 1, 'elite');
              expect(sV.worldGfx.strokePathCount, tag).toBe(0);

              const matchBulwark = (color: number) =>
                expectedSource === 2 ? isEmeraldTeal(color) : isSkyBlueBulwark(color);
              const bulwarkTris = sV.worldGfx.triangles.filter(
                (t) =>
                  matchBulwark(t.color) &&
                  Math.min(t.y0, t.y1, t.y2) < ally.y - ally.radius * 0.45,
              );
              const expectedBulwarkCount = expectedSource === 2 ? 18 : 16;
              expect(bulwarkTris.length, `${tag}: Bulwark tri count`).toBe(expectedBulwarkCount);

              const hullTris = sV.worldGfx.triangles.filter((t) => !bulwarkTris.includes(t));
              expect(hullTris.length, `${tag}: brood hull+overlay tri count`).toBe(
                variant.expectedHullTris,
              );

              // 1. ZERO SAT overlap between Bulwark crown/emblem and #11 cinder-brood hull/overlay
              for (const bt of bulwarkTris) {
                const bPoly: ReadonlyArray<readonly [number, number]> = [
                  [bt.x0, bt.y0],
                  [bt.x1, bt.y1],
                  [bt.x2, bt.y2],
                ];
                for (const ht of hullTris) {
                  const hPoly: ReadonlyArray<readonly [number, number]> = [
                    [ht.x0, ht.y0],
                    [ht.x1, ht.y1],
                    [ht.x2, ht.y2],
                  ];
                  expect(
                    convexPolysOverlap(bPoly, hPoly),
                    `${tag}: Bulwark indicator overlapped #11 cinder-brood hull/overlay!`,
                  ).toBe(false);
                }
              }

              // 2. ZERO self-overlap among Bulwark sub-parts (arc vs Boss chevron, or arc vs #9 triad pips)
              const arcTris = bulwarkTris.slice(0, 12);
              if (expectedSource === 1) {
                const chevTris = bulwarkTris.slice(12, 16);
                for (const at of arcTris) {
                  const aPoly: ReadonlyArray<readonly [number, number]> = [
                    [at.x0, at.y0],
                    [at.x1, at.y1],
                    [at.x2, at.y2],
                  ];
                  for (const ct of chevTris) {
                    const cPoly: ReadonlyArray<readonly [number, number]> = [
                      [ct.x0, ct.y0],
                      [ct.x1, ct.y1],
                      [ct.x2, ct.y2],
                    ];
                    expect(
                      convexPolysOverlap(aPoly, cPoly),
                      `${tag}: Bulwark crown arc overlapped Boss chevron!`,
                    ).toBe(false);
                  }
                }
              } else {
                const centerPipTris = bulwarkTris.slice(12, 14);
                const leftWingTris = bulwarkTris.slice(14, 16);
                const rightWingTris = bulwarkTris.slice(16, 18);
                const groups = [arcTris, centerPipTris, leftWingTris, rightWingTris] as const;
                for (let gA = 0; gA < groups.length; gA += 1) {
                  for (let gB = gA + 1; gB < groups.length; gB += 1) {
                    for (const ta of groups[gA]!) {
                      const pA: ReadonlyArray<readonly [number, number]> = [
                        [ta.x0, ta.y0],
                        [ta.x1, ta.y1],
                        [ta.x2, ta.y2],
                      ];
                      for (const tb of groups[gB]!) {
                        const pB: ReadonlyArray<readonly [number, number]> = [
                          [tb.x0, tb.y0],
                          [tb.x1, tb.y1],
                          [tb.x2, tb.y2],
                        ];
                        expect(
                          convexPolysOverlap(pA, pB),
                          `${tag}: #9 triad sub-parts (${gA} vs ${gB}) self-overlapped!`,
                        ).toBe(false);
                      }
                    }
                  }
                }
              }

              // 3. >= 0.25px vertical clearance below overhead HP bar rim bottom (cy - r - 7.5)
              const hpRimBottomY = ally.y - ally.radius - 7.5;
              for (const bt of bulwarkTris) {
                const triMinY = Math.min(bt.y0, bt.y1, bt.y2);
                expect(
                  triMinY,
                  `${tag}: triMinY=${triMinY.toFixed(3)} must clear HP bar rim bottom ${hpRimBottomY.toFixed(3)} by >= 0.25px`,
                ).toBeGreaterThanOrEqual(hpRimBottomY + 0.25);
              }
            }
          }
        }
      } finally {
        sV.events.emit('shutdown');
      }
    });

    it('25.4 ?tide=12 deterministic twin replay + JSON round-trip (hashSimState), T12 crowd separation smoke, and AshtideScene T12 Debut Banner lifecycle', () => {
      // A. hashSimState sensitivity on pendingSpawns & live cinder-brood
      const freshT12 = createSimState(20261212, {
        startTide: 12,
        totalTides: 12,
        enableUpgrades: false,
        maxHp: 5000,
      });
      const pendingIdx = freshT12.tideState.pendingSpawns.findIndex(
        (p) => p.spec.id === 'cinder-brood',
      );
      expect(pendingIdx).toBeGreaterThanOrEqual(0);
      const basePendingHash = hashSimState(freshT12);
      const origPending = freshT12.tideState.pendingSpawns[pendingIdx]!;
      freshT12.tideState.pendingSpawns[pendingIdx] = {
        ...origPending,
        spec: { ...origPending.spec, splitCount: 3 },
      };
      expect(hashSimState(freshT12)).not.toBe(basePendingHash);
      freshT12.tideState.pendingSpawns[pendingIdx] = {
        ...origPending,
        spec: { ...origPending.spec, shieldDamageReduction: 0.1 },
      };
      expect(hashSimState(freshT12)).not.toBe(basePendingHash);
      freshT12.tideState.pendingSpawns[pendingIdx] = origPending;
      expect(hashSimState(freshT12)).toBe(basePendingHash);

      // B. ?tide=12 deterministic twin replay + JSON round-trip
      const runTide12Replay = (seed: number) => {
        const state = createSimState(seed, {
          startTide: 12,
          totalTides: 12,
          enableUpgrades: false,
          maxHp: 5000,
        });
        const hashes: string[] = [];
        let sawCinderBrood = false;
        let sawSlagAegis = false;
        let sawAshWarder = false;
        let sawFlareSkitter = false;
        let sawScorchHexer = false;

        for (let t = 0; t < 420 && state.phase === 'combat'; t += 1) {
          const target = state.ashers
            .filter((a) => a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          stepSim(state, {
            aimX: target?.x ?? TURRET_X,
            aimY: target?.y ?? 260,
            holdFire: target !== undefined && t % 5 !== 0,
          });
          for (const a of state.ashers) {
            if (a.kind === 'cinder-brood') sawCinderBrood = true;
            if (a.kind === 'slag-aegis') sawSlagAegis = true;
            if (a.kind === 'ash-warder') sawAshWarder = true;
            if (a.kind === 'flare-skitter') sawFlareSkitter = true;
            if (a.kind === 'scorch-hexer') sawScorchHexer = true;
          }
          hashes.push(hashSimState(state));
        }
        const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(roundTripped)).toBe(hashSimState(state));
        return {
          hashes,
          sawCinderBrood,
          sawSlagAegis,
          sawAshWarder,
          sawFlareSkitter,
          sawScorchHexer,
        };
      };

      const runA = runTide12Replay(20261212);
      const runB = runTide12Replay(20261212);
      expect(runA.sawCinderBrood).toBe(true);
      expect(runA.sawSlagAegis).toBe(true);
      expect(runA.sawAshWarder).toBe(true);
      expect(runA.sawFlareSkitter).toBe(true);
      expect(runA.sawScorchHexer).toBe(true);
      expect(runA.hashes).toEqual(runB.hashes);

      // Verify live asher hashSimState sensitivity on cinder-brood
      const liveHashProbe = createSimState(20261212, {
        startTide: 12,
        totalTides: 12,
        enableUpgrades: false,
        maxHp: 5000,
      });
      let liveBrood: Asher | undefined;
      for (let t = 0; t < 180 && liveBrood === undefined; t += 1) {
        stepSim(liveHashProbe, { aimX: TURRET_X, aimY: 260, holdFire: false });
        liveBrood = liveHashProbe.ashers.find((a) => a.kind === 'cinder-brood');
      }
      expect(liveBrood).toBeDefined();
      const h0 = hashSimState(liveHashProbe);
      const origSplitCount = liveBrood!.splitCount;
      const origShield = liveBrood!.shield;
      liveBrood!.splitCount = 3;
      expect(hashSimState(liveHashProbe)).not.toBe(h0);
      liveBrood!.splitCount = origSplitCount;
      liveBrood!.shield = 0;
      expect(hashSimState(liveHashProbe)).not.toBe(h0);
      liveBrood!.shield = origShield;
      expect(hashSimState(liveHashProbe)).toBe(h0);

      // C. Tide 12 crowd-separation smoke (0 crushed pairs < 0.55 sumR, 0 >=3s stalls)
      const sepState = createSimState(20261212, {
        startTide: 12,
        totalTides: 12,
        enableUpgrades: false,
        maxHp: 5000,
      });
      const engagedSinceTick = new Map<number, number>();
      const lastProgressY = new Map<number, { y: number; tick: number }>();
      let crushedCount = 0;
      let stalledCount = 0;
      let sawBroodOnHighway = false;

      for (let tick = 1; tick <= 900 && sepState.phase === 'combat'; tick += 1) {
        stepSim(sepState, { aimX: TURRET_X, aimY: 260, holdFire: false });
        const active = sepState.ashers.filter(
          (a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6,
        );
        for (const a of active) {
          if (a.kind === 'cinder-brood') {
            sawBroodOnHighway = true;
          }
          if (a.vy <= 0) {
            continue;
          }
          if (!engagedSinceTick.has(a.id)) {
            engagedSinceTick.set(a.id, tick);
            lastProgressY.set(a.id, { y: a.y, tick });
          } else {
            const prev = lastProgressY.get(a.id)!;
            if (a.y - prev.y >= 1.0) {
              lastProgressY.set(a.id, { y: a.y, tick });
            } else if (tick - prev.tick >= 180) {
              stalledCount += 1;
            }
          }
        }
        for (let i = 0; i < active.length; i += 1) {
          const a = active[i]!;
          if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
          for (let j = i + 1; j < active.length; j += 1) {
            const b = active[j]!;
            if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
            if (Math.hypot(a.x - b.x, a.y - b.y) < 0.55 * (a.radius + b.radius)) {
              crushedCount += 1;
            }
          }
        }
      }
      expect(sawBroodOnHighway).toBe(true);
      expect(crushedCount).toBe(0);
      expect(stalledCount).toBe(0);

      // D. AshtideScene ?tide=12 Debut Banner lifecycle (wrapped in try/finally shutdown)
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?tide=12&seed=20261212' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const t12Scene = new AshtideScene();
      t12Scene.create();
      const s12 = t12Scene as unknown as SceneProbe;
      try {
        s12.worldGfx = new RecordingWebGLGraphics();
        s12.fxGfx = new RecordingWebGLGraphics();
        s12.hudGfx = new RecordingWebGLGraphics();

        expect(s12.sim.tide).toBe(12);
        expect(s12.ashlingDebutBanner.getViewState().active).toBe(false);
        // Hold right-click cooling so hands-free auto-fire does not snipe cinder-brood #1 before emergence
        s12.pointerDownRight = true;

        let t12EmergedTick = -1;
        let firstBroodY = Number.NEGATIVE_INFINITY;
        for (let tick = 1; tick <= 600; tick += 1) {
          t12Scene.update(tick * 17, FIXED_DT_MS);
          const brood = s12.sim.ashers
            .filter((a) => a.kind === 'cinder-brood' && a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          const active = s12.ashlingDebutBanner.getViewState().active;
          if (
            brood === undefined ||
            brood.y - brood.radius < ASHLING_DEBUT_CLEAR_Y ||
            s12.bannerTimerMs > 0
          ) {
            expect(active).toBe(false);
          } else {
            expect(active).toBe(true);
            t12EmergedTick = tick;
            firstBroodY = brood.y;
            break;
          }
        }
        expect(t12EmergedTick).toBeGreaterThan(50);
        expect(firstBroodY - 16).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
        expect(s12.ashlingDebutTitleLabel.visible).toBe(true);
        expect(s12.ashlingDebutTitleLabel.text).toBe('新灰者登场 · 灰巢重母');
        expect(s12.ashlingDebutCueLabel.text).toBe('厚盾裂巢吐出2只疾足 · 远距破盾早清');

        const view = s12.ashlingDebutBanner.getViewState();
        expect(view.ashlingId).toBe('cinder-brood');
        expect(view.accentHex).toBe(CINDER_BROOD_RIM_FLASH_HEX);
        expect(view.steadyAccentHex).toBe(CINDER_BROOD_RIM_STEADY_HEX);

        // Plate draws cleanly with zero strokePath
        const plateGfx = new RecordingWebGLGraphics();
        drawAshlingDebutBannerPlate(plateGfx, view, 540, true, 1);
        expect(plateGfx.strokePathCount).toBe(0);
        expect(plateGfx.rects.length).toBeGreaterThanOrEqual(4);

        // Dismiss cleanly on tide_clear
        s12.consumeSimEvents([{ type: 'tide_clear', tick: t12EmergedTick + 1, tide: 12 }]);
        expect(s12.ashlingDebutBanner.getViewState().active).toBe(false);
        expect(s12.ashlingDebutTitleLabel.visible).toBe(false);
      } finally {
        s12.events.emit('shutdown');
      }
    });
  });

  describe('Commit 16: Post-Slice4 5-Class Audit Visual/Perf Closure (#26.1-#26.4)', () => {
    const ROAD_LINE_HEX = 0x333845;
    const BOTTOM_BAR_TOP_Y = 906;
    const SIX_FLASH_LEVELS: ReadonlyArray<readonly [boolean, number]> = [
      [false, 0],
      [true, 0.05],
      [true, 0.25],
      [true, 0.5],
      [true, 0.75],
      [true, 1.0],
    ];

    const lerpHexColor = (a: number, b: number, t: number): number => {
      const k = Math.max(0, Math.min(1, t));
      const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
      const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
      const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
      return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
    };

    const buildRoadAndDoubleAuraBgs = (effFlash: number): readonly [number, number, number] => {
      const discHex = effFlash > 0 ? lerpHexColor(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
      const auraAlpha = 0.06 + 0.08 * effFlash;
      const bg1 = blendOverBg(discHex, auraAlpha, ROAD_LINE_HEX);
      const bg2 = blendOverBg(discHex, auraAlpha, bg1);
      return [ROAD_LINE_HEX, bg1, bg2];
    };

    const isEmeraldTealC16 = (hex: number): boolean => {
      const r8 = (hex >>> 16) & 0xff;
      const g8 = (hex >>> 8) & 0xff;
      const b8 = hex & 0xff;
      return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8;
    };

    const isSkyBlueBulwarkC16 = (hex: number): boolean => {
      const r8 = (hex >>> 16) & 0xff;
      const g8 = (hex >>> 8) & 0xff;
      const b8 = hex & 0xff;
      return r8 >= 90 && r8 <= 140 && g8 >= 180 && b8 >= 210 && b8 > g8;
    };

    it('26.1 [Defect 1] #8 heat-bolt impact & #10 volatile detonation un-shear at DEFENSE_LINE_Y (<= BOTTOM_BAR_TOP_Y), clear WCAG >= 3.01:1 over bare/1x/2x #9 aura across all 6 flash levels, and suppress false heat-spike rings when overheated or destroyed', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.fxGfx = new RecordingWebGLGraphics();
        const fullFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

        // A1. #8 heat-bolt impact at DEFENSE_LINE_Y (820) expands cleanly below 820 while staying <= 906
        s.accessibility = fullFlash;
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, DEFENSE_LINE_Y, fullFlash, 'heat');
        s.hordeSpecialFx.update(220, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const heatMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(heatMaxY, '#8 defense-line heat impact must not shear at y=820').toBeGreaterThan(DEFENSE_LINE_Y + 8);
        expect(heatMaxY, '#8 defense-line heat impact must stay above bottom bar y=906').toBeLessThanOrEqual(
          BOTTOM_BAR_TOP_Y + 1e-6,
        );

        // Mid-highway #8 heat impact (targetY < DEFENSE_LINE_Y) still clips strictly <= DEFENSE_LINE_Y
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, DEFENSE_LINE_Y - 12, fullFlash, 'heat');
        s.hordeSpecialFx.update(220, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const midHeatMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(midHeatMaxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);

        // A2. #10 volatile detonation at DEFENSE_LINE_Y & DEFENSE_LINE_Y + 1.4 expands below 820, <= 906
        for (const detY of [DEFENSE_LINE_Y, DEFENSE_LINE_Y + 1.4] as const) {
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerVolatileDetonation(270, detY, 11, fullFlash, 10);
          s.hordeSpecialFx.update(100, fullFlash);
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          expect(s.fxGfx.strokePathCount).toBe(0);
          const detMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
          expect(detMaxY, `#10 detonation at y=${detY} must not shear at y=820`).toBeGreaterThan(
            DEFENSE_LINE_Y + 12,
          );
          expect(detMaxY, `#10 detonation at y=${detY} must stay <= BOTTOM_BAR_TOP_Y`).toBeLessThanOrEqual(
            BOTTOM_BAR_TOP_Y + 1e-6,
          );
        }
        // Mid-highway #10 detonation (y < DEFENSE_LINE_Y) still clips strictly <= DEFENSE_LINE_Y
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y - 8, 11, fullFlash, 10);
        s.hordeSpecialFx.update(100, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeLessThanOrEqual(
          DEFENSE_LINE_Y + 1e-6,
        );

        // B. #10 volatile detonation WCAG >= 3.01:1 over bare #333845, 1x & 2x #9 peak teal aura across all 6 flash levels,
        //    with Flash-ON outer ring lifted to 0xfba83c and strictly monotonic luminance (both with & without heat spike)
        for (const heatAdded of [10, 0] as const) {
          const outerLums: number[] = [];
          const heatLums: number[] = [];
          for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
            const effFlash = fOn ? fInt : 0;
            const a11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
            s.accessibility = a11y;
            s.hordeSpecialFx.reset();
            s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y, 11, a11y, heatAdded);
            s.fxGfx.clear();
            s.drawHordeSpecialFx(s.fxGfx, effFlash > 0);
            expect(s.fxGfx.strokePathCount).toBe(0);

            const bgs = buildRoadAndDoubleAuraBgs(effFlash);
            const expectedOuterColor = effFlash > 0 ? lerpHexColor(0xd99226, 0xfba83c, effFlash) : 0xd99226;
            const expectedHeatColor = effFlash > 0 ? lerpHexColor(0xd9a838, 0xfde047, effFlash) : 0xd9a838;
            // R39-C dark backing ring (0x0d1015, 32 tris) precedes 16-seg colored outer ring (32 tris)
            const outerRingTris = s.fxGfx.triangles
              .filter((t) => t.color === expectedOuterColor)
              .slice(0, 32);
            expect(outerRingTris).toHaveLength(32);
            expect(outerRingTris.every((t) => t.color === expectedOuterColor)).toBe(true);
            for (const tri of outerRingTris) {
              for (const bg of bgs) {
                expect(
                  contrastRatioHex(tri.color, tri.alpha, bg),
                  `#10 outer ring heat=${heatAdded} f=${effFlash} bg=#${bg.toString(16)}`,
                ).toBeGreaterThanOrEqual(3.01);
              }
            }
            outerLums.push(hexRelLum(blendOverBg(outerRingTris[0]!.color, outerRingTris[0]!.alpha, ROAD_LINE_HEX)));

            // Colored primary ring + shard triangles (excluding 0x0d1015 dark backing & soft core glow alpha < 0.55) all clear >= 3.01:1
            const primaryTris = s.fxGfx.triangles.filter((t) => t.color !== 0x0d1015 && t.alpha >= 0.55);
            expect(primaryTris.length).toBeGreaterThanOrEqual(heatAdded > 0 ? 32 + 24 + 12 : 32 + 12);
            for (const tri of primaryTris) {
              for (const bg of bgs) {
                expect(
                  contrastRatioHex(tri.color, tri.alpha, bg),
                  `#10 primary tri color=#${tri.color.toString(16)} a=${tri.alpha.toFixed(3)} f=${effFlash} bg=#${bg.toString(16)}`,
                ).toBeGreaterThanOrEqual(3.01);
              }
            }
            if (heatAdded > 0) {
              const heatRingTris = s.fxGfx.triangles
                .filter((t) => t.color === expectedHeatColor && t.alpha >= 0.55)
                .slice(0, 24);
              expect(heatRingTris).toHaveLength(24);
              expect(heatRingTris.every((t) => t.color === expectedHeatColor)).toBe(true);
              heatLums.push(hexRelLum(blendOverBg(heatRingTris[0]!.color, heatRingTris[0]!.alpha, ROAD_LINE_HEX)));
            }
          }
          for (let i = 1; i < outerLums.length; i += 1) {
            expect(outerLums[i]!).toBeGreaterThan(outerLums[i - 1]!);
          }
          if (heatAdded > 0) {
            for (let i = 1; i < heatLums.length; i += 1) {
              expect(heatLums[i]!).toBeGreaterThan(heatLums[i - 1]!);
            }
          }
        }

        // C. Overheated & destroyed turret suppress false golden heat-spike ring on #10 breach
        const makeSkitterAtLine = (id: number): Asher => ({
          id,
          kind: 'flare-skitter',
          name: '燃爆疾虫',
          archetype: 'sprinter',
          x: 270,
          y: DEFENSE_LINE_Y - 0.5,
          vx: 0,
          vy: 84,
          speed: 84,
          radius: 11,
          hp: 26,
          maxHp: 26,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.12,
          contactDamage: 14,
          reward: 19,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 10,
          selfDestructOnAttack: true,
        });

        // C1. Already overheated before breach (real scene.update): turret stays overheated & hasHeatSpike MUST be false
        s.sim.phase = 'combat';
        s.sim.hp = 100;
        s.sim.turret.overheated = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat;
        s.sim.ashers = [makeSkitterAtLine(26101)];
        s.hordeSpecialFx.reset();
        scene.update(50, FIXED_DT_MS);
        expect(s.sim.turret.overheated).toBe(true);
        expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()).toHaveLength(1);
        expect(
          s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.hasHeatSpike,
          'already-overheated turret must NOT show false golden heat-spike ring',
        ).toBe(false);

        // C2. Fatal breach (remainingHp <= 0, turret NOT overheated): real scene.update passes heatAdded === 0
        //     (before freezeEndPhaseVisuals clears defeat FX) AND direct consumeSimEvents yields hasHeatSpike === false
        const sceneFatal = new AshtideScene();
        sceneFatal.create();
        const sFatal = sceneFatal as unknown as SceneProbe;
        try {
          sFatal.sim.phase = 'combat';
          sFatal.sim.hp = 10; // < 14 contactDamage -> remainingHp <= 0
          sFatal.sim.turret.overheated = false;
          sFatal.sim.turret.heat = 10;
          sFatal.sim.turret.fireCooldown = 10;
          sFatal.sim.ashers = [makeSkitterAtLine(26102)];
          sFatal.hordeSpecialFx.reset();
          const fatalDetSpy = vi.spyOn(sFatal.hordeSpecialFx, 'triggerVolatileDetonation');
          sceneFatal.update(50, FIXED_DT_MS);
          expect(fatalDetSpy).toHaveBeenCalledTimes(1);
          expect(
            fatalDetSpy.mock.calls[0]![4],
            'destroyed turret (remainingHp <= 0) must pass heatAdded === 0 (no false golden heat-spike ring)',
          ).toBe(0);

          // Direct consumeSimEvents verification before defeat cleanup
          sFatal.sim.phase = 'combat';
          sFatal.sim.turret.overheated = false;
          const skFatal = makeSkitterAtLine(26105);
          sFatal.sim.ashers = [skFatal];
          sFatal.capturePreStepAsherSnapshots();
          sFatal.sim.ashers = [];
          sFatal.hordeSpecialFx.reset();
          sFatal.consumeSimEvents(
            [
              {
                type: 'turret_hit',
                tick: 101,
                damage: 14,
                remainingHp: 0,
                sourceX: 270,
                sourceY: DEFENSE_LINE_Y,
                targetId: skFatal.id,
              } satisfies TurretHitEvent,
            ],
            false,
          );
          expect(sFatal.hordeSpecialFx.getActiveVolatileDetonationsView()).toHaveLength(1);
          expect(sFatal.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.hasHeatSpike).toBe(false);
        } finally {
          sFatal.events.emit('shutdown');
        }

        // C3. Direct consumeSimEvents with overheatedBeforeTick=true vs surviving non-overheated breach
        s.sim.phase = 'combat';
        s.sim.hp = 100;
        s.sim.turret.overheated = false;
        const skA = makeSkitterAtLine(26103);
        const skB = makeSkitterAtLine(26104);
        s.sim.ashers = [skA, skB];
        s.capturePreStepAsherSnapshots();
        s.sim.ashers = [];
        s.hordeSpecialFx.reset();
        s.consumeSimEvents(
          [
            {
              type: 'turret_hit',
              tick: 100,
              damage: 14,
              remainingHp: 86,
              sourceX: 270,
              sourceY: DEFENSE_LINE_Y,
              targetId: skA.id,
            } satisfies TurretHitEvent,
            {
              type: 'overheat',
              tick: 100,
              entered: true,
            } satisfies OverheatEvent,
            {
              type: 'turret_hit',
              tick: 100,
              damage: 14,
              remainingHp: 72,
              sourceX: 270,
              sourceY: DEFENSE_LINE_Y,
              targetId: skB.id,
            } satisfies TurretHitEvent,
          ],
          false,
        );
        const sameTickDets = s.hordeSpecialFx.getActiveVolatileDetonationsView();
        expect(sameTickDets).toHaveLength(2);
        expect(sameTickDets[0]!.hasHeatSpike).toBe(true);
        expect(sameTickDets[1]!.hasHeatSpike).toBe(false);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('26.2 [Defect 2 + R42-X1] #8 charging ring, #9 wing antennas & swarm_lod emitter, overhead HP bar rim, #7 hull rim, and Shield Shatter clear WCAG >= 3.01:1 over 2x #9 peak teal aura across all 6 flash levels monotonically', () => {
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();

        const aegisAsher: Asher = {
          id: 26201,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 33,
          speed: 33,
          radius: 20,
          hp: 25,
          maxHp: 42,
          shield: 155,
          maxShield: 155,
          armor: 0,
          hardness: 0.95,
          baseHardness: 0.95,
          unshieldedHardness: 0.15,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const warderAsher: Asher = {
          id: 26202,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 40,
          maxHp: 72,
          shield: 48,
          maxShield: 48,
          armor: 0,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };
        const damagedDragger: Asher = {
          id: 26203,
          kind: 'ash-dragger',
          name: '痂灰蠕者',
          archetype: 'crawler',
          x: 270,
          y: 360,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 12,
          hp: 15,
          maxHp: 30,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.25,
          contactDamage: 5,
          reward: 7,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };

        const hexerRingLums: number[] = [];
        const warderWingLums: number[] = [];
        const warderLodEmitLums: number[] = [];
        const hpRimFullLums: number[] = [];
        const hpRimLodLums: number[] = [];
        const aegisHullRimLums: number[] = [];
        const shatterRingLums: number[] = [];
        const shatterEdgeLums: number[] = [];

        const shatterPool = new AshlingShieldShatterPool();
        shatterPool.triggerShieldShatter(270, 360, 20);

        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const bgs = buildRoadAndDoubleAuraBgs(effFlash);
          const bg2x = bgs[2];
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };

          // (a) #8 scorch-hexer charging convergence ring: 0xd99226 -> 0xfba83c @ 0.86 + 0.14 * effFlash
          const hexGfx = new RecordingWebGLGraphics();
          drawScorchHexerDetailOverlay(
            hexGfx,
            { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
            270,
            360,
            14,
            0,
            0.7,
            fOn,
            fInt,
            200,
            clipBounds,
          );
          expect(hexGfx.strokePathCount).toBe(0);
          // Charging convergence ring is the final 12 triangles (6 segs * 2 tris)
          const chargeRingTris = hexGfx.triangles.slice(-12);
          expect(chargeRingTris).toHaveLength(12);
          const expectedHexRingColor = effFlash > 0 ? lerpHexColor(0xd99226, 0xfba83c, effFlash) : 0xd99226;
          expect(chargeRingTris.every((t) => t.color === expectedHexRingColor)).toBe(true);
          expect(chargeRingTris[0]!.alpha).toBeCloseTo(0.86 + 0.14 * effFlash, 5);
          for (const bg of bgs) {
            expect(
              contrastRatioHex(chargeRingTris[0]!.color, chargeRingTris[0]!.alpha, bg),
              `#8 charging ring f=${effFlash} bg=#${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.15);
          }
          hexerRingLums.push(hexRelLum(blendOverBg(chargeRingTris[0]!.color, chargeRingTris[0]!.alpha, ROAD_LINE_HEX)));

          // (b1) #9 ash-warder protruding wing antennas (drawAshWarderDetailOverlay): alpha 0.88 + 0.12 * effFlash
          const warderGfx = new RecordingWebGLGraphics();
          drawAshWarderDetailOverlay(
            warderGfx,
            { kind: 'ash-warder', shield: 48, maxShield: 48 },
            270,
            360,
            20,
            0,
            fOn,
            fInt,
            200,
            clipBounds,
          );
          const expectedTeal = effFlash > 0 ? lerpHexColor(0x38a89d, 0x2dd4bf, effFlash) : 0x38a89d;
          const wingTris = warderGfx.triangles.filter((t) => t.color === expectedTeal);
          expect(wingTris.length).toBeGreaterThanOrEqual(8);
          expect(wingTris[0]!.alpha).toBeCloseTo(0.88 + 0.12 * effFlash, 5);
          expect(
            contrastRatioHex(wingTris[0]!.color, wingTris[0]!.alpha, bg2x),
            `#9 wing antenna f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.01);
          warderWingLums.push(hexRelLum(blendOverBg(wingTris[0]!.color, wingTris[0]!.alpha, ROAD_LINE_HEX)));

          // (b2) #9 ash-warder swarm_lod emitter diamond: alpha 0.88 + 0.10 * effFlash (< 0.99 so #19.5 emitter filter stays distinct from hull)
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, warderAsher, 270, 360, 120, 'swarm_lod');
          const lodEmitTris = s.worldGfx.triangles.filter((t) => t.color === expectedTeal && t.alpha < 0.99);
          // Emitter diamond is emitted after the 6 hull tris (3 outline + 3 fill)
          const emitDiamondTri = s.worldGfx.triangles[6]!;
          expect(emitDiamondTri.color).toBe(expectedTeal);
          expect(emitDiamondTri.alpha).toBeCloseTo(0.88 + 0.1 * effFlash, 5);
          expect(lodEmitTris.length).toBeGreaterThanOrEqual(2);
          expect(
            contrastRatioHex(emitDiamondTri.color, emitDiamondTri.alpha, bg2x),
            `#9 swarm_lod emitter f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.01);
          warderLodEmitLums.push(hexRelLum(blendOverBg(emitDiamondTri.color, emitDiamondTri.alpha, ROAD_LINE_HEX)));

          // (c1) Overhead HP bar rim (full-detail WebGL & swarm_lod WebGL)
          const expectedSlate = effFlash > 0 ? lerpHexColor(0x94a3b8, 0xcbd5e1, effFlash) : 0x94a3b8;
          const expectedHpRimAlpha = 0.9 + 0.1 * effFlash;
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, damagedDragger, 270, 360, 1, 'standard');
          const fullHpRim = s.worldGfx.rects.find((rc) => rc.color === expectedSlate && rc.y < 360 - 12 && rc.w >= 36);
          expect(fullHpRim, `full-detail HP bar rim @ f=${effFlash}`).toBeDefined();
          expect(fullHpRim!.alpha).toBeCloseTo(expectedHpRimAlpha, 5);
          expect(
            contrastRatioHex(fullHpRim!.color, fullHpRim!.alpha, bg2x),
            `full-detail HP rim f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.4);
          hpRimFullLums.push(hexRelLum(blendOverBg(fullHpRim!.color, fullHpRim!.alpha, ROAD_LINE_HEX)));

          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, damagedDragger, 270, 360, 120, 'swarm_lod');
          const lodHpRim = s.worldGfx.rects.find((rc) => rc.color === expectedSlate && rc.y < 360 - 12 && rc.w >= 28);
          expect(lodHpRim, `swarm_lod HP bar rim @ f=${effFlash}`).toBeDefined();
          expect(lodHpRim!.alpha).toBeCloseTo(expectedHpRimAlpha, 5);
          expect(
            contrastRatioHex(lodHpRim!.color, lodHpRim!.alpha, bg2x),
            `swarm_lod HP rim f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.4);
          hpRimLodLums.push(hexRelLum(blendOverBg(lodHpRim!.color, lodHpRim!.alpha, ROAD_LINE_HEX)));

          // (c2) #7 slag-aegis hull rim (lerpColor(0x94a3b8, 0xcbd5e1, effFlash) @ 1.0)
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, aegisAsher, 270, 360, 1, 'elite');
          const aegisHullRimTris = s.worldGfx.triangles.filter((t) => t.color === expectedSlate && t.alpha === 1);
          expect(aegisHullRimTris.length, `#7 hull rim tris @ f=${effFlash}`).toBeGreaterThanOrEqual(4);
          expect(
            contrastRatioHex(aegisHullRimTris[0]!.color, aegisHullRimTris[0]!.alpha, bg2x),
            `#7 hull rim f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.8);
          aegisHullRimLums.push(
            hexRelLum(blendOverBg(aegisHullRimTris[0]!.color, aegisHullRimTris[0]!.alpha, ROAD_LINE_HEX)),
          );

          // (e) @tide-juice [R42-X1]: AshlingShieldShatterPool ring & shard edge clear >= 3.10:1 over 2x aura
          const shatterGfx = new RecordingWebGLGraphics();
          shatterPool.draw(shatterGfx, fOn, fInt, clipBounds);
          expect(shatterGfx.strokePathCount).toBe(0);
          const expectedShatterColor = effFlash > 0 ? lerpHexColor(0x5ea3cc, 0x67e8f9, effFlash) : 0x5ea3cc;
          const shatterRingTris = shatterGfx.triangles.slice(0, 32);
          const shatterShardEdgeTris = shatterGfx.triangles.slice(-8);
          expect(shatterRingTris.every((t) => t.color === expectedShatterColor)).toBe(true);
          expect(shatterShardEdgeTris.every((t) => t.color === expectedShatterColor)).toBe(true);
          expect(shatterRingTris[0]!.alpha).toBeCloseTo(0.88 + 0.1 * effFlash, 5);
          expect(shatterShardEdgeTris[0]!.alpha).toBeCloseTo(0.88 + 0.08 * effFlash, 5);
          expect(
            contrastRatioHex(shatterRingTris[0]!.color, shatterRingTris[0]!.alpha, bg2x),
            `shatter ring f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.1);
          expect(
            contrastRatioHex(shatterShardEdgeTris[0]!.color, shatterShardEdgeTris[0]!.alpha, bg2x),
            `shatter shard edge f=${effFlash} over 2x aura`,
          ).toBeGreaterThanOrEqual(3.1);
          shatterRingLums.push(
            hexRelLum(blendOverBg(shatterRingTris[0]!.color, shatterRingTris[0]!.alpha, ROAD_LINE_HEX)),
          );
          shatterEdgeLums.push(
            hexRelLum(blendOverBg(shatterShardEdgeTris[0]!.color, shatterShardEdgeTris[0]!.alpha, ROAD_LINE_HEX)),
          );
        }

        // Strict 6-level monotonicity across EVERY audited primitive
        for (const series of [
          hexerRingLums,
          warderWingLums,
          warderLodEmitLums,
          hpRimFullLums,
          hpRimLodLums,
          aegisHullRimLums,
          shatterRingLums,
          shatterEdgeLums,
        ]) {
          expect(series).toHaveLength(6);
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThan(series[i - 1]!);
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('26.3 [Defect 3] swarm_lod Bulwark C2-2 parity: #9 ash-warder renders chevron-free 3-diamond triad crest (6 tris, pairwise disjoint, 0 sky-blue) & Boss chevron clears ash-mite HP bar rim by >= 1.5px', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.visualTimeMs = 185;

        const boss: Asher = {
          id: 26301,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 340,
          y: 340,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 110,
          escortDamageReduction: 0.25,
        };
        const warder: Asher = {
          id: 26302,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 190,
          y: 340,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 101.25, damageReduction: 0.32 },
        };

        const radii = [8, 10, 12, 14, 20] as const;
        for (const r of radii) {
          const bossAlly: Asher = {
            id: 26310 + r,
            kind: r <= 10 ? 'ash-mite' : 'ash-dragger',
            name: r <= 10 ? '裂灰幼体' : '拖行灰者',
            archetype: r <= 10 ? 'sprinter' : 'crawler',
            x: 395, // inside Boss aura (55px <= 110), outside Warder aura (205px > 101.25)
            y: 340,
            vx: 0,
            vy: 30,
            speed: 30,
            radius: r,
            hp: 10,
            maxHp: 30,
            armor: 0,
            shield: 0,
            maxShield: 0,
            hardness: 0.1,
            contactDamage: 4,
            reward: 5,
            isBoss: false,
            formIndex: 0,
            hitFlashMs: 0,
          };
          const warderAlly: Asher = {
            ...bossAlly,
            id: 26350 + r,
            x: 140, // inside Warder aura (50px <= 101.25), outside Boss aura (200px > 110)
          };

          s.sim.ashers = [boss, warder, bossAlly, warderAlly];
          s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
          s.worldGfx.clear();
          s.renderWorld(1);

          const outerTopY = 340 - (r + 1.8) * 0.82;
          const lodHpBarRimBottom = 340 - r - 15 + 4 + 1.5;

          // 1. Boss escort_bulwark in swarm_lod: ONLY 4 sky-blue chevron tris, >= 1.5px HP bar rim clearance, < outerTopY
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, bossAlly, bossAlly.x, bossAlly.y, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);
          const bossTris = s.worldGfx.triangles.filter((t) => isSkyBlueBulwarkC16(t.color));
          expect(bossTris, `Boss swarm_lod chevron r=${r} === 4 tris`).toHaveLength(4);
          expect(s.worldGfx.triangles.filter((t) => isEmeraldTealC16(t.color))).toHaveLength(0);
          for (const tri of bossTris) {
            const triMinY = Math.min(tri.y0, tri.y1, tri.y2);
            const triMaxY = Math.max(tri.y0, tri.y1, tri.y2);
            expect(
              triMinY - lodHpBarRimBottom,
              `Boss swarm_lod chevron r=${r} HP bar clearance >= 1.5px`,
            ).toBeGreaterThanOrEqual(1.5);
            expect(triMaxY, `Boss swarm_lod chevron r=${r} clears hull outerTopY`).toBeLessThan(outerTopY);
          }

          // 2. #9 ash-warder in swarm_lod: chevron-free 3-diamond triad crest (exact 6 tris = 3 disjoint diamonds)
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, warderAlly, warderAlly.x, warderAlly.y, 120, 'swarm_lod');
          expect(s.worldGfx.strokePathCount).toBe(0);
          const warderTris = s.worldGfx.triangles.filter((t) => isEmeraldTealC16(t.color));
          expect(warderTris, `#9 swarm_lod triad crest r=${r} === 6 tris`).toHaveLength(6);
          expect(s.worldGfx.triangles.filter((t) => isSkyBlueBulwarkC16(t.color))).toHaveLength(0);

          // Split into 3 diamonds (2 tris each) and verify pairwise disjoint X-boxes & vertical clearances
          const boxes = [0, 2, 4].map((idx) => {
            const tA = warderTris[idx]!;
            const tB = warderTris[idx + 1]!;
            const xs = [tA.x0, tA.x1, tA.x2, tB.x0, tB.x1, tB.x2];
            const ys = [tA.y0, tA.y1, tA.y2, tB.y0, tB.y1, tB.y2];
            return {
              minX: Math.min(...xs),
              maxX: Math.max(...xs),
              minY: Math.min(...ys),
              maxY: Math.max(...ys),
            };
          });
          boxes.sort((a, b) => a.minX - b.minX);
          // Left micro-diamond strictly left of center diamond, center strictly left of right micro-diamond (gap >= 0.9px)
          expect(boxes[1]!.minX - boxes[0]!.maxX, `#9 triad left-center gap r=${r}`).toBeGreaterThanOrEqual(0.9);
          expect(boxes[2]!.minX - boxes[1]!.maxX, `#9 triad center-right gap r=${r}`).toBeGreaterThanOrEqual(0.9);
          // Center diamond taller (pipR=2.0 -> 4.0px) than flanking micro-diamonds (wingR=1.25 -> 2.5px) — proves chevron-free triad!
          expect(boxes[1]!.maxY - boxes[1]!.minY).toBeCloseTo(4.0, 4);
          expect(boxes[0]!.maxY - boxes[0]!.minY).toBeCloseTo(2.5, 4);
          expect(boxes[2]!.maxY - boxes[2]!.minY).toBeCloseTo(2.5, 4);
          for (const b of boxes) {
            expect(b.minY - lodHpBarRimBottom, `#9 triad r=${r} HP bar clearance >= 1.5px`).toBeGreaterThanOrEqual(1.5);
            expect(outerTopY - b.maxY, `#9 triad r=${r} hull clearance >= 1.5px`).toBeGreaterThanOrEqual(1.5);
          }
        }

        // 3. #9 triad crest clears WCAG >= 3.01:1 over 2x #9 peak teal aura across all 6 flash levels monotonically
        const miteAlly: Asher = {
          id: 26399,
          kind: 'ash-mite',
          name: '裂灰幼体',
          archetype: 'sprinter',
          x: 140,
          y: 340,
          vx: 0,
          vy: 92,
          speed: 92,
          radius: 8,
          hp: 6,
          maxHp: 12,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.05,
          contactDamage: 3,
          reward: 2,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        s.sim.ashers = [warder, miteAlly];
        const triadLums: number[] = [];
        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const bgs = buildRoadAndDoubleAuraBgs(effFlash);
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.worldGfx.clear();
          s.renderWorld(1);
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, miteAlly, miteAlly.x, miteAlly.y, 120, 'swarm_lod');
          const triadTris = s.worldGfx.triangles.filter((t) => isEmeraldTealC16(t.color));
          expect(triadTris).toHaveLength(6);
          for (const bg of bgs) {
            expect(contrastRatioHex(triadTris[0]!.color, triadTris[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
          }
          triadLums.push(hexRelLum(blendOverBg(triadTris[0]!.color, triadTris[0]!.alpha, ROAD_LINE_HEX)));
        }
        for (let i = 1; i < triadLums.length; i += 1) {
          expect(triadLums[i]!).toBeGreaterThan(triadLums[i - 1]!);
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('26.4 [Defect 5] #10 flare-skitter hull uses fillConvexPolyFan (6 tris/pass on outline, fill, and hit-flash, cutting elite total 46 -> 42 and hit-flash 54 -> 48)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        const skitter: Asher = {
          id: 26401,
          kind: 'flare-skitter',
          name: '燃爆疾虫',
          archetype: 'sprinter',
          x: 270,
          y: 320,
          vx: 0,
          vy: 84,
          radius: 11,
          hp: 26,
          maxHp: 26,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.12,
          speed: 84,
          contactDamage: 14,
          reward: 19,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 10,
          selfDestructOnAttack: true,
        };

        // 1. No hitFlash: 6 outline + 6 fill + 30 overlay === 42 tris (25% hull reduction vs 8+8)
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        s.visualTimeMs = 138;
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, skitter, 270, 320, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const outlineTris = s.worldGfx.triangles.slice(0, 6);
        const fillTris = s.worldGfx.triangles.slice(6, 12);
        expect(outlineTris.every((t) => t.color === 0xfba83c)).toBe(true);
        expect(fillTris.every((t) => t.color === 0x1b1412)).toBe(true);
        expect(s.worldGfx.triangles.length).toBe(42);

        // 2. Active hitFlash: white hit-flash pass also emits exactly 6 tris (total === 48 vs 54)
        s.hitFlashController.trigger(s.getEntityIdKey(skitter.id), skitter.hardness, false);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, skitter, 270, 320, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const whiteFlashTris = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(whiteFlashTris).toHaveLength(6);
        expect(s.worldGfx.triangles.length).toBe(48);
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

  describe('28. Post-Slice-5 Audit P1-3: Split Local Clustering & Congestion Fallback', () => {
    it('28.1 [P1-3] cinder-brood & fissure-husk keep split offspring locally clustered across candidate rows (no 100px+ cross-road teleport) and fall back cleanly when all 3 rows are locally saturated', () => {
      const parentX = TURRET_X;
      const parentY = 360;
      const blockerSpec = {
        ...makeDataAsherSpec('ash-dragger', 1),
        id: 'split-row-blocker',
        maxHp: 5000,
        maxShield: 0,
        armor: 0,
        speed: 0,
        radius: 15,
      };

      const checkOffspringGeometry = (
        state: SimState,
        offspring: readonly Asher[],
        label: string,
      ): number => {
        let minPairRatio = Number.POSITIVE_INFINITY;
        const live = state.ashers.filter((a) => a.hp > 0);
        for (const child of offspring) {
          expect(child.x, `${label} left road bound`).toBeGreaterThanOrEqual(
            ROAD_LEFT + child.radius - 1e-6,
          );
          expect(child.x, `${label} right road bound`).toBeLessThanOrEqual(
            ROAD_RIGHT - child.radius + 1e-6,
          );
          expect(child.y, `${label} top engage bound`).toBeGreaterThanOrEqual(
            TOP_ENGAGE_Y + child.radius - 1e-6,
          );
          expect(child.y, `${label} defense line bound`).toBeLessThanOrEqual(
            DEFENSE_LINE_Y - child.radius + 1e-6,
          );
          for (const other of live) {
            if (other.id === child.id) {
              continue;
            }
            const ratio = Math.hypot(child.x - other.x, child.y - other.y) / (child.radius + other.radius);
            if (ratio < minPairRatio) {
              minPairRatio = ratio;
            }
          }
        }
        return minPairRatio;
      };

      const runSplitScenario = (
        seed: number,
        parentKind: 'cinder-brood' | 'fissure-husk',
        childKind: 'cinder-dart' | 'ash-mite',
        blockerCoords: ReadonlyArray<readonly [number, number]>,
      ) => {
        const parentSpec = {
          ...makeDataAsherSpec(parentKind, 1),
          maxHp: 20,
          maxShield: 0,
          armor: 0,
          speed: 0,
        };
        const st = createSimState(seed, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({
            damage: 200,
            pierce: 8,
            fireRate: 10,
            projectileSpeed: 6000,
            heatPerShot: 0,
            coolRate: 0,
          }),
          tideProvider: makeSoloTide(
            [
              {
                spec: parentSpec,
                count: 1,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [parentX],
              },
              {
                spec: blockerSpec,
                count: blockerCoords.length,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: blockerCoords.map(([bx]) => bx),
              },
            ],
            12,
          ),
        });

        // Spawn parent + all stationary blockers
        for (let t = 0; t < blockerCoords.length + 2; t += 1) {
          stepSim(st, { aimX: parentX, aimY: parentY, holdFire: false });
        }

        const parent = st.ashers.find((a) => a.kind === parentKind)!;
        const blockers = st.ashers.filter((a) => a.kind === 'split-row-blocker');
        expect(parent).toBeDefined();
        expect(blockers).toHaveLength(blockerCoords.length);

        parent.x = parentX;
        parent.y = parentY;
        parent.vy = 0;
        for (let i = 0; i < blockerCoords.length; i += 1) {
          const [bx, by] = blockerCoords[i]!;
          blockers[i]!.x = bx;
          blockers[i]!.y = by;
          blockers[i]!.vy = 0;
        }

        // Kill parent in one shot and immediately capture offspring positions on kill tick
        st.turret.fireCooldown = 0;
        let killed = false;
        for (let t = 0; t < 15 && !killed; t += 1) {
          const evs = stepSim(st, { aimX: parentX, aimY: parentY, holdFire: t === 0 });
          if (evs.some((e) => e.type === 'kill' && e.targetId === parent.id)) {
            killed = true;
          }
        }
        expect(killed).toBe(true);
        const offspring = st.ashers.filter((a) => a.kind === childKind && a.isOffspring === true);
        return { state: st, offspring, hash: hashSimState(st) };
      };

      // A. Crowded Row 0 around parent.x while Row ±24.2 is open:
      //    Outer road edges remain free (~176px away), so single-pass Infinity search teleports
      //    cinder-dart offspring across the road instead of using adjacent Row ±24.2!
      const row0Crowd: Array<readonly [number, number]> = [
        [parentX - 152, parentY],
        [parentX - 122, parentY],
        [parentX - 92, parentY],
        [parentX - 62, parentY],
        [parentX - 32, parentY],
        [parentX + 32, parentY],
        [parentX + 62, parentY],
        [parentX + 92, parentY],
        [parentX + 122, parentY],
        [parentX + 152, parentY],
      ];
      const broodLocal = runSplitScenario(280101, 'cinder-brood', 'cinder-dart', row0Crowd);
      expect(broodLocal.offspring).toHaveLength(2);
      const dartSpreadStep = 11 * 2.4;
      const dartLocalLimit = Math.max(dartSpreadStep * 2.5, 64) + 12;
      for (const dart of broodLocal.offspring) {
        expect(Math.abs(dart.x - parentX)).toBeLessThanOrEqual(dartLocalLimit);
        expect(Math.abs(dart.x - parentX)).toBeLessThan(100);
      }
      expect(checkOffspringGeometry(broodLocal.state, broodLocal.offspring, 'brood-local')).toBeGreaterThanOrEqual(
        0.55,
      );

      // Determinism parity on identical seed
      const broodLocalReplay = runSplitScenario(280101, 'cinder-brood', 'cinder-dart', row0Crowd);
      expect(broodLocalReplay.hash).toBe(broodLocal.hash);
      expect(broodLocalReplay.offspring.map((a) => [a.x, a.y])).toEqual(
        broodLocal.offspring.map((a) => [a.x, a.y]),
      );

      // B. fissure-husk (3x ash-mite, r=8) also clusters locally on crowded Row 0 without teleporting
      const huskLocal = runSplitScenario(280102, 'fissure-husk', 'ash-mite', row0Crowd);
      expect(huskLocal.offspring).toHaveLength(3);
      const miteSpreadStep = 8 * 2.4;
      const miteLocalLimit = Math.max(miteSpreadStep * 2.5, 64) + 12;
      for (const mite of huskLocal.offspring) {
        expect(Math.abs(mite.x - parentX)).toBeLessThanOrEqual(miteLocalLimit);
        expect(Math.abs(mite.x - parentX)).toBeLessThan(100);
      }
      expect(checkOffspringGeometry(huskLocal.state, huskLocal.offspring, 'husk-local')).toBeGreaterThanOrEqual(
        0.55,
      );

      // C. Pass-2 fallback: all 3 candidate rows locally saturated within [-105, +105], outer lanes open ->
      //    zero dropped spawns, zero OOB, minPairRatio >= 0.55!
      const all3RowsLocallySaturated: Array<readonly [number, number]> = [
        // Row 1 (baseY - 24.2)
        [parentX - 90, parentY - 24],
        [parentX - 60, parentY - 24],
        [parentX - 30, parentY - 24],
        [parentX, parentY - 24],
        [parentX + 30, parentY - 24],
        [parentX + 60, parentY - 24],
        [parentX + 90, parentY - 24],
        // Row 0 (baseY)
        [parentX - 92, parentY],
        [parentX - 62, parentY],
        [parentX - 32, parentY],
        [parentX + 32, parentY],
        [parentX + 62, parentY],
        [parentX + 92, parentY],
        // Row 2 (baseY + 24.2)
        [parentX - 90, parentY + 24],
        [parentX - 60, parentY + 24],
        [parentX - 30, parentY + 24],
        [parentX, parentY + 24],
        [parentX + 30, parentY + 24],
        [parentX + 60, parentY + 24],
        [parentX + 90, parentY + 24],
      ];
      const broodFallback = runSplitScenario(280103, 'cinder-brood', 'cinder-dart', all3RowsLocallySaturated);
      expect(broodFallback.offspring).toHaveLength(2);
      expect(
        Math.max(...broodFallback.offspring.map((d) => Math.abs(d.x - parentX))),
      ).toBeGreaterThan(Math.max(dartSpreadStep * 2.5, 64));
      expect(
        checkOffspringGeometry(broodFallback.state, broodFallback.offspring, 'brood-fallback'),
      ).toBeGreaterThanOrEqual(0.55);
    });
  });

  describe('27. Audit Defect 4a/4b: #14 Aegis Spit Event & #15 Cold-Turret Heat Refund', () => {
    it('27.1 [Defect 4a] #14 Aegis blocking #8 scorch-hexer ranged heat bolt emits blockedByAegis spit event with 0 heat/hull loss and clean Aegis deflection visuals (zero shake, breach flash, false heat-surge ring, or heat audio)', () => {
      const hexerDef = EXPANSION_ASHLING_BY_ID['scorch-hexer']!;
      expect(hexerDef).toBeDefined();
      const hexerSpec = makeAsherSpecFromDef(hexerDef);
      const aegisCard = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
      expect(aegisCard).toBeDefined();

      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.pointerDownLeft = false;
        s.pointerDownRight = false;

        s.sim = createSimState(27041, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0, heatPerShot: 0 }),
          tideProvider: makeSoloTide([
            {
              spec: hexerSpec,
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X],
            },
          ]),
        });
        expect(applyUpgradeCard(s.sim, aegisCard.id)).toBe(true);
        expect(s.sim.cardMods.aegisReady).toBe(true);
        const hpBefore = s.sim.hp;

        // Tick 1: spawn scorch-hexer
        s.sim.turret.fireCooldown = 10;
        scene.update(100, FIXED_DT_MS);
        const hexer = s.sim.ashers.find((a) => a.kind === 'scorch-hexer')!;
        expect(hexer).toBeDefined();
        hexer.y = s.sim.world.defenseLineY - (hexer.stopRange ?? 0);
        hexer.vy = 0;
        hexer.rangedCooldownTicks = 1;
        s.sim.turret.heat = 0;
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 10;
        s.breachFlashMs = 0;
        s.defenseHpTrailHoldMs = 0;
        s.cameraShake.reset();
        s.hordeSpecialFx.reset();

        const playHeatHexSpy = vi.spyOn(s.soundEngine, 'playHeatHexBolt');
        const playAcidSpitSpy = vi.spyOn(s.soundEngine, 'playSpitterAcidSpit');
        const playTurretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit');

        // Tick 2: #8 scorch-hexer fires ranged heat bolt into Aegis-ready turret
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        scene.update(120, FIXED_DT_MS);

        // 1. Sim emits turret_hit { damage: 0, blockedByAegis: true, attackKind: 'spit' } with 0 hull loss & 0 heat
        const hitEv = s.sim.lastEvents.find(
          (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === hexer.id,
        );
        expect(hitEv).toBeDefined();
        expect(hitEv!.damage).toBe(0);
        expect(hitEv!.blockedByAegis).toBe(true);
        expect(hitEv!.attackKind).toBe('spit');
        expect(s.sim.cardMods.aegisReady).toBe(false);
        expect(s.sim.hp).toBe(hpBefore);
        expect(s.sim.turret.heat).toBe(0);
        expect(s.sim.tideState.breachedInTide).toBe(0);
        expect(s.sim.tideState.hullLossInTide).toBe(0);

        // 2. Scene routes Aegis-blocked #8 spit into AshtideScene's own 6-slot zero-GC pool
        //    (zero false heat-surge spit in hordeSpecialFx) with ZERO shake, ZERO breach flash, ZERO heat/hit audio
        expect(s.hordeSpecialFx.getActiveSpitsView().length).toBe(0);
        expect(s.aegisDeflectedBoltActiveCount).toBe(1);
        const activeDeflected = s.aegisDeflectedBolts.find((b) => b.active);
        expect(activeDeflected).toBeDefined();
        expect(activeDeflected!.targetY).toBe(DEFENSE_LINE_Y);

        const shakeOffset = s.cameraShake.sample(0, false);
        expect(Math.hypot(shakeOffset.x, shakeOffset.y)).toBe(0);
        expect(s.breachFlashMs).toBe(0);
        expect(s.defenseHpTrailHoldMs).toBe(0);
        expect(playHeatHexSpy).not.toHaveBeenCalled();
        expect(playAcidSpitSpy).not.toHaveBeenCalled();
        expect(playTurretHitSpy).not.toHaveBeenCalled();

        // 3. On arrival (t=175ms), drawAegisDeflectedBolts renders full un-sheared 12-seg sky-cyan Aegis deflection ring
        //    (clipped to WORLD_PROJECTILE_CLIP_BOUNDS [50,490]x[74,906]), zero false heat-surge ring/diamond,
        //    WCAG >= 3.01:1 over #25282f, #333845 & #333845 + 2x #9 aura, and strictly monotonic across {0,5,25,50,75,100}%
        const lerpHex = (a: number, b: number, t: number): number => {
          const ar = (a >> 16) & 0xff;
          const ag = (a >> 8) & 0xff;
          const ab = a & 0xff;
          const br = (b >> 16) & 0xff;
          const bg = (b >> 8) & 0xff;
          const bb = b & 0xff;
          return (
            (Math.round(ar + (br - ar) * t) << 16) |
            (Math.round(ag + (bg - ag) * t) << 8) |
            Math.round(ab + (bb - ab) * t)
          );
        };
        const ROAD_LINE_HEX = 0x333845;
        const BOTTOM_BAR_TOP_Y = 906;
        s.updateAegisDeflectedBolts(175);

        const flashSweep: ReadonlyArray<readonly [boolean, number]> = [
          [false, 0],
          [true, 0.05],
          [true, 0.25],
          [true, 0.5],
          [true, 0.75],
          [true, 1.0],
        ];
        const lumAsphalt: number[] = [];
        const lumDoubleAuraRoadLine: number[] = [];

        for (const [fOn, fInt] of flashSweep) {
          const effFlash = fOn && fInt > 0 ? fInt : 0;
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.fxGfx.clear();
          s.drawAegisDeflectedBolts(s.fxGfx, effFlash > 0);
          expect(s.fxGfx.strokePathCount).toBe(0);

          // Zero false thermal heat-surge diamond or orange impact ring radially around defense line (clear of r=4.4 bolt head)
          const nearDefenseRadial = s.fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.abs(cx - TURRET_X) > 5 && cy >= DEFENSE_LINE_Y - 45;
          });
          const expectedBoltColor = effFlash > 0 ? lerpHex(0xd99226, 0xfb923c, effFlash) : 0xd99226;
          const falseHeatRingTris = nearDefenseRadial.filter(
            (t) =>
              t.color === 0xfef08a ||
              t.color === 0xeab34c ||
              t.color === expectedBoltColor,
          );
          expect(falseHeatRingTris.length).toBe(0);

          const expectedAegisColor = effFlash > 0 ? lerpHex(0x67b8de, 0x7dd3fc, effFlash) : 0x67b8de;
          const aegisRingTris = s.fxGfx.triangles.filter(
            (t) => t.color === expectedAegisColor,
          );
          // Full 12-segment un-sheared ring (24 tris) clipped strictly inside WORLD_PROJECTILE_CLIP_BOUNDS
          expect(aegisRingTris.length).toBe(24);
          let hasBelowDefenseLine = false;
          for (const tri of aegisRingTris) {
            expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
            expect(Math.min(tri.y0, tri.y1, tri.y2)).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect(Math.max(tri.y0, tri.y1, tri.y2)).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y + 1e-4);
            if (Math.max(tri.y0, tri.y1, tri.y2) > DEFENSE_LINE_Y + 1) {
              hasBelowDefenseLine = true;
            }
          }
          expect(hasBelowDefenseLine).toBe(true); // Not sheared flat at y=820!

          // Tier-matched 1x & 2x #9 ash-warder aura backgrounds on asphalt & road line
          const auraColor = effFlash > 0 ? lerpHex(0x2ea89a, 0x2dd4bf, effFlash) : 0x2ea89a;
          const auraAlpha = Math.min(0.14, 0.06 + 0.08 * effFlash);
          const bg1RoadLine = blendOverBg(auraColor, auraAlpha, ROAD_LINE_HEX);
          const bg2RoadLine = blendOverBg(auraColor, auraAlpha, bg1RoadLine);
          const ringAlpha = aegisRingTris[0]!.alpha;
          for (const bg of [ASHLING_VISUALS_ASPHALT_HEX, ROAD_LINE_HEX, bg1RoadLine, bg2RoadLine]) {
            expect(contrastRatioHex(expectedAegisColor, ringAlpha, bg)).toBeGreaterThanOrEqual(3.01);
          }
          lumAsphalt.push(hexRelLum(blendOverBg(expectedAegisColor, ringAlpha, ASHLING_VISUALS_ASPHALT_HEX)));
          lumDoubleAuraRoadLine.push(hexRelLum(blendOverBg(expectedAegisColor, ringAlpha, bg2RoadLine)));
        }

        for (let i = 1; i < flashSweep.length; i += 1) {
          expect(lumAsphalt[i]!).toBeGreaterThanOrEqual(lumAsphalt[i - 1]! - 1e-6);
          expect(lumDoubleAuraRoadLine[i]!).toBeGreaterThanOrEqual(lumDoubleAuraRoadLine[i - 1]! - 1e-6);
        }

        // Post-arrival fade (t=310ms): bolt head finished; ring at defense line is ONLY sky-cyan (zero orange/yellow)
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        s.updateAegisDeflectedBolts(135);
        s.fxGfx.clear();
        s.drawAegisDeflectedBolts(s.fxGfx, true);
        const postArrivalRingTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.abs(cx - TURRET_X) > 4 && cy >= DEFENSE_LINE_Y - 45;
        });
        expect(postArrivalRingTris.some((t) => t.color === 0x7dd3fc)).toBe(true);
        expect(
          postArrivalRingTris.some(
            (t) =>
              t.color === 0xfb923c ||
              t.color === 0xd99226 ||
              t.color === 0xfef08a ||
              t.color === 0xeab34c,
          ),
        ).toBe(false);

        // Lifecycle reset cleanly clears the pool
        s.startNewRun(27041);
        expect(s.aegisDeflectedBoltActiveCount).toBe(0);
        expect(s.aegisDeflectedBolts.some((b) => b.active)).toBe(false);

        playHeatHexSpy.mockRestore();
        playAcidSpitSpy.mockRestore();
        playTurretHitSpy.mockRestore();
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('27.2 [Defect 4b] #15 Reactive Counterbarrage preserves full -2 heat refund on cold turret (heat=0/1) for #10 flare-skitter & #8 scorch-hexer, keeps warm parity (heat=20 -> 28), and skips refund while overheated', () => {
      const skitterSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['flare-skitter']!);
      const hexerSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['scorch-hexer']!);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
      expect(counterCard).toBeDefined();

      const runSkitterCase = (seed: number, initHeat: number, overheated = false) => {
        const sim = createSimState(seed, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({
            damage: 60,
            maxHeat: 100,
            coolRate: 0,
            overheatCoolRate: 0,
            heatPerShot: 0,
            range: 900,
          }),
          tideProvider: makeSoloTide([
            { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            {
              spec: { ...draggerSpec, maxHp: 300, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X + 60],
            },
          ]),
        });
        expect(applyUpgradeCard(sim, counterCard.id)).toBe(true);
        stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const skitter = sim.ashers.find((a) => a.kind === 'flare-skitter')!;
        const target = sim.ashers.find((a) => a.kind === 'ash-dragger')!;
        expect(skitter).toBeDefined();
        expect(target).toBeDefined();
        target.y = 480;
        skitter.y = DEFENSE_LINE_Y - 0.5;
        sim.turret.heat = initHeat;
        sim.turret.overheated = overheated;
        sim.cardMods.counterSalvoCooldownTicks = 0;
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        return { sim, evs, target };
      };

      const runHexerCase = (seed: number, initHeat: number, overheated = false) => {
        const sim = createSimState(seed, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({
            damage: 10,
            maxHeat: 100,
            coolRate: 0,
            overheatCoolRate: 0,
            overheatUnlockRatio: 0,
            heatPerShot: 0,
            range: 900,
          }),
          tideProvider: makeSoloTide([
            { spec: hexerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
          ]),
        });
        expect(applyUpgradeCard(sim, counterCard.id)).toBe(true);
        stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const hexer = sim.ashers.find((a) => a.kind === 'scorch-hexer')!;
        expect(hexer).toBeDefined();
        hexer.y = DEFENSE_LINE_Y - (hexer.stopRange ?? 0);
        hexer.vy = 0;
        hexer.rangedCooldownTicks = 1;
        sim.turret.heat = initHeat;
        sim.turret.overheated = overheated;
        sim.cardMods.counterSalvoCooldownTicks = 0;
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        return { sim, evs, hexer };
      };

      // A. Cold turret (heat = 0) + #10 flare-skitter (+10 heat) -> 8 (full -2 refund preserved!)
      const skitterCold0 = runSkitterCase(27042, 0);
      expect(skitterCold0.sim.hp).toBe(500 - 14);
      expect(skitterCold0.sim.turret.heat).toBeCloseTo(8, 5);
      expect(skitterCold0.evs.some((e) => e.type === 'hit' && e.targetId === skitterCold0.target.id)).toBe(true);

      // B. Cold turret (heat = 0) + #8 scorch-hexer (+9 heat) -> 7 (full -2 refund preserved!)
      const hexerCold0 = runHexerCase(27043, 0);
      expect(hexerCold0.sim.hp).toBe(500 - 3);
      expect(hexerCold0.sim.turret.heat).toBeCloseTo(7, 5);
      expect(hexerCold0.evs.some((e) => e.type === 'hit' && e.targetId === hexerCold0.hexer.id)).toBe(true);

      // C. Partially warm turret (heat = 1) + #10 (+10 heat) -> 9; + #8 (+9 heat) -> 8
      const skitterCold1 = runSkitterCase(27044, 1);
      expect(skitterCold1.sim.turret.heat).toBeCloseTo(9, 5);
      const hexerCold1 = runHexerCase(27045, 1);
      expect(hexerCold1.sim.turret.heat).toBeCloseTo(8, 5);

      // D. Warm turret (heat = 20) + #10 (+10 heat) -> exact parity 28 (20 - 2 + 10)
      const skitterWarm20 = runSkitterCase(27046, 20);
      expect(skitterWarm20.sim.turret.heat).toBeCloseTo(28, 5);

      // E. Overheated turret does NOT refund heat (stays overheated at initial heat)
      const skitterOverheated = runSkitterCase(27047, 60, true);
      expect(skitterOverheated.sim.turret.overheated).toBe(true);
      expect(skitterOverheated.sim.turret.heat).toBeCloseTo(60, 5);
      const hexerOverheatedLow = runHexerCase(27048, 1, true);
      expect(hexerOverheatedLow.sim.turret.overheated).toBe(true);
      expect(hexerOverheatedLow.sim.turret.heat).toBeCloseTo(1, 5);

      // F. Zero-heat attacker (ash-dragger) at heat = 0 -> stays 0 cleanly
      const draggerSim = createSimState(27049, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0, heatPerShot: 0 }),
        tideProvider: makeSoloTide([
          { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ]),
      });
      expect(applyUpgradeCard(draggerSim, counterCard.id)).toBe(true);
      stepSim(draggerSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      draggerSim.ashers[0]!.y = DEFENSE_LINE_Y - 0.5;
      draggerSim.turret.heat = 0;
      stepSim(draggerSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(draggerSim.turret.heat).toBe(0);

      // G. Bit-exact determinism on cold-turret #15 refund path
      const skitterCold0Replay = runSkitterCase(27042, 0);
      expect(hashSimState(skitterCold0Replay.sim)).toBe(hashSimState(skitterCold0.sim));
    });
  });

  describe('26. Slice 6: #12 kiln-ram (T13) & Full T9-T20 Schedule', () => {
    it('26.1 Canonical data contract (hp 260, speed 26, enrage 0.50/2.2, hardness 0.80, kbr 0.92, weight 3.10, r 18, debutTide 13), ALL 6/6 expansion IDs, full T1-T20 schedule invariants (T10 zero heavy armor redline & >=50, T1-T20 raw/split/ranged/pre-debut/remainder, T20 peak <=200), & partial/full Yield-to-SSOT', () => {
      expect(EXPANSION_ASHLING_IDS).toEqual([
        'slag-aegis',
        'scorch-hexer',
        'ash-warder',
        'flare-skitter',
        'cinder-brood',
        'kiln-ram',
      ]);
      expect(EXPANSION_ASHLINGS).toHaveLength(6);

      const ramDef = EXPANSION_ASHLING_BY_ID['kiln-ram'];
      expect(ramDef).toBeDefined();
      expect(resolveAshlingDefById('kiln-ram')).toBe(ramDef);
      expect(ramDef).toMatchObject({
        id: 'kiln-ram',
        name: '焦炉撞角',
        archetype: 'crawler',
        hp: 260,
        shield: 0,
        shieldDamageReduction: 0,
        speed: 26,
        contactDamage: 24,
        attackRange: 0,
        attackCooldownSec: 2.1,
        enrage: {
          hpThresholdRatio: 0.5,
          speedMultiplier: 2.2,
        },
        armorHardness: 0.8,
        knockbackResist: 0.92,
        threatWeight: 3.1,
        visualRadius: 18,
        debutTide: 13,
        debutTitle: '新灰者登场 · 焦炉撞角',
        debutCue: '高抗击退重锤 · 半血狂暴2.2×冲线，集火收尾勿留残',
        debutAccentHex: 0xfba83c,
        debutSteadyAccentHex: 0xe5a432,
      });

      // Debut banner accent WCAG >= 3.01:1 on banner dark plate (0x0c0f15) & asphalt (0x25282f) + strict monotonicity
      expect(contrastRatioHex(ramDef!.debutAccentHex, 0.96, 0x0c0f15)).toBeGreaterThanOrEqual(3.01);
      expect(contrastRatioHex(ramDef!.debutSteadyAccentHex, 0.78, 0x0c0f15)).toBeGreaterThanOrEqual(
        3.01,
      );
      expect(contrastRatioHex(ramDef!.debutAccentHex, 0.96, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.01,
      );
      expect(
        contrastRatioHex(ramDef!.debutSteadyAccentHex, 0.78, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.01);
      expect(hexRelLum(ramDef!.debutAccentHex)).toBeGreaterThan(
        hexRelLum(ramDef!.debutSteadyAccentHex),
      );

      // Originality terminology guard
      const forbidden =
        /僵尸|丧尸|波次|(?<![a-z])(?:zombies?|plants?|zergs?|waves?|boss(?:es)?)(?![a-z])/iu;
      for (const txt of [ramDef!.id, ramDef!.name, ramDef!.debutTitle, ramDef!.debutCue]) {
        expect(forbidden.test(txt), `forbidden term in "${txt}"`).toBe(false);
      }

      // Debut metadata lookup on T13
      expect(ASHLING_DEBUT_BY_TIDE[13]?.ashlingId).toBe('kiln-ram');
      expect(resolveAshlingDebutForTide(13)).toEqual({
        ashlingId: 'kiln-ram',
        name: '焦炉撞角',
        debutTide: 13,
        title: '新灰者登场 · 焦炉撞角',
        cue: '高抗击退重锤 · 半血狂暴2.2×冲线，集火收尾勿留残',
        accentHex: 0xfba83c,
        steadyAccentHex: 0xe5a432,
      });

      // Sim spec forwarding via makeDataAsherSpec & makeAsherSpecFromDef
      const spec = makeDataAsherSpec('kiln-ram', 1);
      expect(spec).toEqual(makeAsherSpecFromDef(ramDef!, 1));
      expect(spec.id).toBe('kiln-ram');
      expect(spec.archetype).toBe('crawler');
      expect(spec.maxHp).toBe(260);
      expect(spec.maxShield).toBe(0);
      expect(spec.speed).toBe(19.5); // 26 road u/s * 0.75 ROAD_TO_WORLD_SCALE
      expect(spec.radius).toBe(18);
      expect(spec.contactDamage).toBe(24);
      expect(spec.reward).toBe(37); // Math.round(12 * 3.1)
      expect(spec.hardness).toBeCloseTo(0.8, 6);
      expect(spec.kbResist).toBeCloseTo(0.92, 6);
      expect(spec.stopRange).toBe(0);
      expect(spec.enrage).toEqual({ hpThresholdRatio: 0.5, speedMultiplier: 2.2 });

      const sumCount = (groups: readonly { readonly ashlingId: string; readonly count: number }[]): number =>
        groups.reduce((acc, g) => acc + g.count, 0);
      const sumByKind = (
        groups: readonly { readonly ashlingId: string; readonly count: number }[],
        id: string,
      ): number => groups.filter((g) => g.ashlingId === id).reduce((acc, g) => acc + g.count, 0);
      const splitTotal = (
        groups: readonly { readonly ashlingId: string; readonly count: number }[],
      ): number =>
        sumCount(groups) +
        sumByKind(groups, 'fissure-husk') * 3 +
        sumByKind(groups, 'cinder-brood') * 2;
      const rangedCount = (
        groups: readonly { readonly ashlingId: string; readonly count: number }[],
      ): number => sumByKind(groups, 'ember-spitter') + sumByKind(groups, 'scorch-hexer');

      // Full T1..T20 schedule invariant verification
      expect(TIDES).toHaveLength(20);
      for (const tideDef of TIDES) {
        const tideNum = tideDef.tideNumber;
        const resolved = resolveExpansionTideSpawnGroups(tideNum, tideDef.groups);
        const rule = EXPANSION_TIDE_REPLACEMENTS[tideNum];

        if (tideNum <= 5) {
          expect(rule).toBeUndefined();
          expect(resolved).toBe(tideDef.groups);
        } else {
          expect(rule, `T${tideNum} must define an expansion replacement rule`).toBeDefined();
          expect(resolved).not.toBe(tideDef.groups);
        }

        // 1. Every reduceCounts[id] <= live TIDES count of id on that tide (0 unreduced remainders!)
        if (rule?.reduceCounts !== undefined) {
          for (const [id, reduceAmt] of Object.entries(rule.reduceCounts)) {
            const liveCount = sumByKind(tideDef.groups, id);
            expect(
              reduceAmt,
              `T${tideNum} reduceCounts['${id}']=${reduceAmt} exceeds live count ${liveCount}`,
            ).toBeLessThanOrEqual(liveCount);
            expect(sumByKind(resolved, id), `T${tideNum} post-reduce '${id}'`).toBe(
              liveCount - reduceAmt,
            );
          }
        }

        // 2. Never spawn any expansion Ashling before its debutTide
        for (const grp of resolved) {
          const expDef = EXPANSION_ASHLING_BY_ID[grp.ashlingId];
          if (expDef !== undefined) {
            expect(
              tideNum,
              `T${tideNum} spawned ${grp.ashlingId} before debutTide ${expDef.debutTide}`,
            ).toBeGreaterThanOrEqual(expDef.debutTide);
          }
        }

        // 3. resolvedRaw <= liveRaw, resolvedSplit <= liveSplit, resolvedRanged === liveRanged
        expect(sumCount(resolved), `T${tideNum} raw`).toBeLessThanOrEqual(sumCount(tideDef.groups));
        expect(splitTotal(resolved), `T${tideNum} split`).toBeLessThanOrEqual(
          splitTotal(tideDef.groups),
        );
        expect(rangedCount(resolved), `T${tideNum} ranged`).toBe(rangedCount(tideDef.groups));
      }

      // T9: introduces ONLY #7/#8/#9 (ZERO #10/#11/#12 before debut)
      const t9Resolved = resolveExpansionTideSpawnGroups(9, TIDES[8]!.groups);
      expect(sumByKind(t9Resolved, 'slag-aegis')).toBeGreaterThan(0);
      expect(sumByKind(t9Resolved, 'ash-warder')).toBeGreaterThan(0);
      expect(sumByKind(t9Resolved, 'scorch-hexer')).toBeGreaterThan(0);
      expect(sumByKind(t9Resolved, 'flare-skitter')).toBe(0);
      expect(sumByKind(t9Resolved, 'cinder-brood')).toBe(0);
      expect(sumByKind(t9Resolved, 'kiln-ram')).toBe(0);

      // T10 HARD REDLINE (Veilcaster Boss tide): ONLY ember-spitter:2 -> scorch-hexer:2, ZERO heavy armor, total >= 50
      const t10Rule = EXPANSION_TIDE_REPLACEMENTS[10]!;
      expect(t10Rule.introducedIds).toEqual(['scorch-hexer']);
      expect(t10Rule.reduceCounts).toEqual({ 'ember-spitter': 2 });
      expect(t10Rule.addGroups).toEqual([
        { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 1.4, intervalSec: 2.2 },
      ]);
      const t10Resolved = resolveExpansionTideSpawnGroups(10, TIDES[9]!.groups);
      expect(sumByKind(t10Resolved, 'scorch-hexer')).toBe(2);
      expect(sumByKind(t10Resolved, 'ember-spitter')).toBe(3);
      for (const forbiddenHeavy of ['slag-carapace', 'slag-aegis', 'ash-warder', 'kiln-ram'] as const) {
        expect(sumByKind(t10Resolved, forbiddenHeavy), `T10 heavy armor ${forbiddenHeavy}`).toBe(0);
      }
      expect(sumCount(t10Resolved)).toBeGreaterThanOrEqual(50);
      expect(splitTotal(t10Resolved)).toBeGreaterThanOrEqual(50);

      // T13 (#12 kiln-ram debut): exact kiln-ram group + all 6 expansion species present
      const t13Resolved = resolveExpansionTideSpawnGroups(13, TIDES[12]!.groups);
      const t13RamGroup = t13Resolved.find((g) => g.ashlingId === 'kiln-ram');
      expect(t13RamGroup).toEqual({
        ashlingId: 'kiln-ram',
        count: 2,
        startDelaySec: 0.8,
        intervalSec: 5.2,
      });
      for (const expId of EXPANSION_ASHLING_IDS) {
        expect(sumByKind(t13Resolved, expId), `T13 includes ${expId}`).toBeGreaterThan(0);
      }
      const t13Config = getDefaultTideConfig(13);
      const t13SimRam = t13Config.groups.find((g) => g.spec.id === 'kiln-ram');
      expect(t13SimRam).toBeDefined();
      expect(t13SimRam!.count).toBe(2);
      expect(t13SimRam!.spec.maxHp).toBe(Math.round(260 * 1.32)); // hpScale 1.32
      expect(t13SimRam!.spec.enrage).toEqual({ hpThresholdRatio: 0.5, speedMultiplier: 2.2 });

      // T20 (Ashencrown finale): all 6 expansion species present, dense & exciting, raw & split strictly <= 200 (even +1 Boss!)
      const t20Resolved = resolveExpansionTideSpawnGroups(20, TIDES[19]!.groups);
      for (const expId of EXPANSION_ASHLING_IDS) {
        expect(sumByKind(t20Resolved, expId), `T20 includes ${expId}`).toBeGreaterThan(0);
      }
      expect(sumCount(t20Resolved)).toBeGreaterThanOrEqual(150);
      expect(sumCount(t20Resolved)).toBeLessThanOrEqual(200);
      expect(splitTotal(t20Resolved)).toBeLessThanOrEqual(200);
      expect(splitTotal(t20Resolved) + 1).toBeLessThanOrEqual(200); // including Ashencrown Boss

      // Partial & full Yield-to-SSOT on T10, T13, and T20
      const fullMergedT10 = [
        ...TIDES[9]!.groups,
        { ashlingId: 'scorch-hexer', count: 2, startDelaySec: 1.4, intervalSec: 2.2 },
      ] as const;
      expect(resolveExpansionTideSpawnGroups(10, fullMergedT10)).toBe(fullMergedT10);

      const fullMergedT13 = [
        ...TIDES[12]!.groups,
        ...EXPANSION_TIDE_REPLACEMENTS[13]!.addGroups,
      ] as const;
      expect(resolveExpansionTideSpawnGroups(13, fullMergedT13)).toBe(fullMergedT13);

      const partialMergedT13 = [
        ...TIDES[12]!.groups,
        ...EXPANSION_TIDE_REPLACEMENTS[13]!.addGroups.filter((g) => g.ashlingId !== 'kiln-ram'),
      ] as const;
      const partialT13Resolved = resolveExpansionTideSpawnGroups(13, partialMergedT13);
      expect(partialT13Resolved).not.toBe(partialMergedT13);
      expect(sumByKind(partialT13Resolved, 'kiln-ram')).toBe(2);
      expect(sumByKind(partialT13Resolved, 'slag-aegis')).toBe(2);

      const fullMergedT20 = [
        ...TIDES[19]!.groups,
        ...EXPANSION_TIDE_REPLACEMENTS[20]!.addGroups,
      ] as const;
      expect(resolveExpansionTideSpawnGroups(20, fullMergedT20)).toBe(fullMergedT20);

      const partialMergedT20 = [
        ...TIDES[19]!.groups,
        { ashlingId: 'kiln-ram', count: 4, startDelaySec: 3.4, intervalSec: 3.8 },
        { ashlingId: 'slag-aegis', count: 4, startDelaySec: 2.2, intervalSec: 3.8 },
      ] as const;
      const partialT20Resolved = resolveExpansionTideSpawnGroups(20, partialMergedT20);
      expect(partialT20Resolved).not.toBe(partialMergedT20);
      expect(sumByKind(partialT20Resolved, 'kiln-ram')).toBe(4); // zero duplicate!
      expect(sumByKind(partialT20Resolved, 'slag-aegis')).toBe(4); // zero duplicate!
      expect(sumByKind(partialT20Resolved, 'ash-warder')).toBe(3);
      expect(sumByKind(partialT20Resolved, 'cinder-brood')).toBe(4);
      expect(sumByKind(partialT20Resolved, 'flare-skitter')).toBe(6);
      expect(sumByKind(partialT20Resolved, 'scorch-hexer')).toBe(3);
    });

    it('26.2 Gameplay feel shift proof: (a) calm speed 26 vs enraged <50% HP speed 57.2 (2.2x) burst race to defense line, (b) 0.92 knockbackResist + 0.80 hardness vs high-KB weapons, (c) single-fire enrage transition on <=50% HP', () => {
      const ramSpec = makeDataAsherSpec('kiln-ram', 1);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);

      // (a) Calm vs Enraged burst race to defense line from y = 240:
      //     leaving a kiln-ram at <=50% HP triggers 2.2x speed (19.5 -> 42.9 px/s) and hits defense line >2x sooner!
      const runRaceToDefenseLine = (damageToEnrage: boolean) => {
        const st = createSimState(202661, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 300,
          turretSpec: makePrecisionTurret({
            damage: 135, // single shot takes 260 -> 125 (48.1% <= 50%)
            fireRate: 1,
            projectileSpeed: 6000,
            heatPerShot: 0,
            coolRate: 0,
          }),
          tideProvider: makeSoloTide(
            [{ spec: ramSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
            13,
          ),
        });
        stepSim(st, { aimX: TURRET_X, aimY: 240, holdFire: false });
        const ram = st.ashers.find((a) => a.kind === 'kiln-ram')!;
        expect(ram).toBeDefined();
        ram.x = TURRET_X;
        ram.y = 240;

        let breachTick = -1;
        let peakSpeed = ram.speed;
        let enragedSeen = false;

        for (let t = 1; t <= 2200 && st.phase === 'combat'; t += 1) {
          const evs = stepSim(st, {
            aimX: TURRET_X,
            aimY: ram.y,
            holdFire: damageToEnrage && t === 1,
          });
          if (ram.enraged === true) {
            enragedSeen = true;
          }
          if (ram.speed > peakSpeed) {
            peakSpeed = ram.speed;
          }
          if (evs.some((e) => e.type === 'turret_hit' && e.attackKind === 'breach')) {
            breachTick = t;
            break;
          }
        }
        return {
          breachTick,
          peakSpeed,
          enragedSeen,
          hullLost: st.maxHp - st.hp,
        };
      };

      const calmRace = runRaceToDefenseLine(false);
      const enragedRace = runRaceToDefenseLine(true);

      expect(calmRace.enragedSeen).toBe(false);
      expect(calmRace.peakSpeed).toBeCloseTo(19.5, 2); // 26 * 0.75
      expect(enragedRace.enragedSeen).toBe(true);
      expect(enragedRace.peakSpeed).toBeCloseTo(42.9, 2); // 57.2 * 0.75 = 2.2x
      expect(calmRace.breachTick).toBeGreaterThan(1500);
      expect(enragedRace.breachTick).toBeGreaterThan(0);
      expect(enragedRace.breachTick).toBeLessThan(calmRace.breachTick * 0.5); // >2x faster breach!
      expect(calmRace.hullLost).toBe(24);
      expect(enragedRace.hullLost).toBe(24);

      // (b) 0.92 knockbackResist + 0.80 armorHardness vs high-KB weapon (120 px knockback):
      //     kiln-ram resists 92% of knockback while ash-dragger (0.20 kbr) flies back ~10x further!
      const measureKnockbackShift = (
        spec: typeof ramSpec,
      ): { shiftY: number; baseHardness: number; effectiveHardness: number } => {
        const st = createSimState(202662, {
          totalTides: 1,
          enableUpgrades: false,
          turretSpec: makePrecisionTurret({
            damage: 10,
            knockback: 120,
            projectileSpeed: 6000,
            heatPerShot: 0,
            coolRate: 0,
          }),
          tideProvider: makeSoloTide(
            [
              {
                spec: { ...spec, maxHp: 500, speed: 0 },
                count: 1,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [TURRET_X],
              },
            ],
            13,
          ),
        });
        stepSim(st, { aimX: TURRET_X, aimY: 420, holdFire: false });
        const target = st.ashers[0]!;
        target.x = TURRET_X;
        target.y = 420;
        const startY = target.y;
        for (let t = 0; t < 6; t += 1) {
          stepSim(st, { aimX: TURRET_X, aimY: 420, holdFire: t === 0 });
        }
        return {
          shiftY: startY - target.y,
          baseHardness: target.baseHardness ?? target.hardness,
          effectiveHardness: computeAshlingEffectiveHardness(target, computeHardness),
        };
      };

      const ramKb = measureKnockbackShift(ramSpec);
      const draggerKb = measureKnockbackShift(draggerSpec);
      expect(ramKb.baseHardness).toBeCloseTo(0.8, 6);
      expect(ramKb.effectiveHardness).toBeCloseTo(0.8 * 0.75, 6);
      expect(ramKb.effectiveHardness).toBeGreaterThan(draggerKb.effectiveHardness * 3);
      expect(ramKb.shiftY).toBeCloseTo(120 * (1 - 0.92), 2); // 9.6px
      expect(draggerKb.shiftY).toBeCloseTo(120 * (1 - 0.2), 2); // 96px
      expect(ramKb.shiftY).toBeLessThan(draggerKb.shiftY * 0.12);

      // (c) Single-fire enrage transition on <= 50% HP: calm at 51%, flips ONCE at <= 50%, never stacks again
      const enrageSim = createSimState(202663, {
        totalTides: 1,
        enableUpgrades: false,
        turretSpec: makePrecisionTurret({
          damage: 60,
          fireRate: 10,
          projectileSpeed: 6000,
          heatPerShot: 0,
          coolRate: 0,
        }),
        tideProvider: makeSoloTide(
          [{ spec: ramSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] }],
          13,
        ),
      });
      stepSim(enrageSim, { aimX: TURRET_X, aimY: 360, holdFire: false });
      const targetRam = enrageSim.ashers[0]!;
      targetRam.x = TURRET_X;
      targetRam.y = 360;

      const fireOneHit = (): void => {
        enrageSim.turret.fireCooldown = 0;
        for (let t = 0; t < 8; t += 1) {
          const evs = stepSim(enrageSim, { aimX: TURRET_X, aimY: targetRam.y, holdFire: t === 0 });
          if (evs.some((e) => e.type === 'hit' && e.targetId === targetRam.id)) {
            break;
          }
        }
      };

      // Hit 1: 260 -> 200 (76.9% > 50%) -> calm
      fireOneHit();
      expect(targetRam.hp).toBeCloseTo(200, 3);
      expect(targetRam.enraged).not.toBe(true);
      expect(targetRam.speed).toBeCloseTo(19.5, 2);

      // Hit 2: 200 -> 140 (53.8% > 50%) -> still calm
      fireOneHit();
      expect(targetRam.hp).toBeCloseTo(140, 3);
      expect(targetRam.enraged).not.toBe(true);
      expect(targetRam.speed).toBeCloseTo(19.5, 2);

      // Hit 3: 140 -> 80 (30.8% <= 50%) -> enrages ONCE to 2.2x speed (42.9 px/s)
      fireOneHit();
      expect(targetRam.hp).toBeCloseTo(80, 3);
      expect(targetRam.enraged).toBe(true);
      expect(targetRam.speed).toBeCloseTo(42.9, 2);

      // Hit 4: 80 -> 20 -> stays enraged at exact 42.9 px/s (never stacks 2.2x a second time!)
      fireOneHit();
      expect(targetRam.hp).toBeCloseTo(20, 3);
      expect(targetRam.enraged).toBe(true);
      expect(targetRam.speed).toBeCloseTo(42.9, 2);
    });

    it('26.3 Silhouette, drawKilnRamDetailOverlay (calm vs enraged delta, <=34 tris, minY/r > -1.05 & wake chevron isolation, exact no-hitFlash elite tri count), 6-level per-layer monotonicity & WCAG >=3.01:1 over 4 road surfaces + 1x/2x #9 aura, C2-1 Canvas2D clip, C2-2 Bulwark crown SAT zero-overlap, swarm_lod calm vs enraged modulation, & 11 invalid/degenerate zero-draw guards', () => {
      const ALL_FOUR_ROAD_SURFACES = [0x1b1f27, 0x25282f, 0x2c303a, 0x333845] as const;
      const ROAD_LINE_HEX = 0x333845;
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const calmRamSnap = { kind: 'kiln-ram', shield: 0, maxShield: 0, hp: 260, maxHp: 260, enraged: false };
      const enragedRamSnap = { kind: 'kiln-ram', shield: 0, maxShield: 0, hp: 120, maxHp: 260, enraged: true };

      const lerpHexLocal = (a: number, b: number, t: number): number => {
        const k = Math.max(0, Math.min(1, t));
        const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
        const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
        const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
        return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
      };

      const isEmeraldTeal = (hex: number): boolean => {
        const r8 = (hex >>> 16) & 0xff;
        const g8 = (hex >>> 8) & 0xff;
        const b8 = hex & 0xff;
        return r8 <= 64 && g8 >= 160 && b8 >= 150 && g8 > b8;
      };

      const isSkyBlueBulwark = (hex: number): boolean => {
        const r8 = (hex >>> 16) & 0xff;
        const g8 = (hex >>> 8) & 0xff;
        const b8 = hex & 0xff;
        return r8 >= 90 && r8 <= 140 && g8 >= 180 && b8 >= 210 && b8 > g8;
      };

      const isCyanOrPurple = (hex: number): boolean => {
        const r8 = (hex >>> 16) & 0xff;
        const g8 = (hex >>> 8) & 0xff;
        const b8 = hex & 0xff;
        const cyanOrTeal = g8 - r8 >= 45 && b8 - r8 >= 45;
        const purpleOrMagenta = r8 - g8 >= 35 && b8 - g8 >= 35;
        return cyanOrTeal || purpleOrMagenta;
      };

      const convexPolysOverlap = (
        a: ReadonlyArray<readonly [number, number]>,
        b: ReadonlyArray<readonly [number, number]>,
      ): boolean => {
        for (const poly of [a, b]) {
          for (let i = 0; i < poly.length; i += 1) {
            const p1 = poly[i]!;
            const p2 = poly[(i + 1) % poly.length]!;
            const nx = -(p2[1] - p1[1]);
            const ny = p2[0] - p1[0];
            let minA = Number.POSITIVE_INFINITY;
            let maxA = Number.NEGATIVE_INFINITY;
            for (const p of a) {
              const d = p[0] * nx + p[1] * ny;
              if (d < minA) minA = d;
              if (d > maxA) maxA = d;
            }
            let minB = Number.POSITIVE_INFINITY;
            let maxB = Number.NEGATIVE_INFINITY;
            for (const p of b) {
              const d = p[0] * nx + p[1] * ny;
              if (d < minB) minB = d;
              if (d > maxB) maxB = d;
            }
            if (maxA <= minB + 1e-6 || maxB <= minA + 1e-6) {
              return false;
            }
          }
        }
        return true;
      };

      const buildWcagSurfacesForFlash = (effFlash: number): readonly number[] => {
        const auraDiscHex =
          effFlash > 0 ? lerpHexLocal(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
        const auraPeakAlpha = 0.06 + 0.08 * effFlash;
        const asphalt1 = blendOverBg(auraDiscHex, auraPeakAlpha, ASPHALT_HEX);
        const asphalt2 = blendOverBg(auraDiscHex, auraPeakAlpha, asphalt1);
        const roadLine1 = blendOverBg(auraDiscHex, auraPeakAlpha, ROAD_LINE_HEX);
        const roadLine2 = blendOverBg(auraDiscHex, auraPeakAlpha, roadLine1);
        return [
          ...ALL_FOUR_ROAD_SURFACES,
          asphalt1,
          asphalt2,
          roadLine1,
          roadLine2,
        ];
      };

      // A. KILN_RAM_HULL_UNIT_8: 8-vert strictly convex CW blunt anvil hull, minY/r > -1.00 (and stroke > -1.05)
      expect(KILN_RAM_HULL_UNIT_8.length).toBe(16);
      const out = new Float64Array(24);
      expect(writeExpansionAshlingHullVerts(calmRamSnap, 270, 360, 0, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(calmRamSnap, 270, 360, -6, 0, out)).toBe(0);
      expect(writeExpansionAshlingHullVerts(calmRamSnap, Number.NaN, 360, 18, 0, out)).toBe(0);
      expect(
        writeExpansionAshlingHullVerts(calmRamSnap, 270, 360, 18, 0, new Float64Array(8)),
      ).toBe(0);

      for (const stride of [-99, -1.8, 0, 1.8, 99]) {
        const count = writeExpansionAshlingHullVerts(calmRamSnap, 270, 360, 18, stride, out);
        expect(count).toBe(8);
        let signedArea2 = 0;
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < count; i += 1) {
          const x0 = out[i * 2]!;
          const y0 = out[i * 2 + 1]!;
          const x1 = out[((i + 1) % count) * 2]!;
          const y1 = out[((i + 1) % count) * 2 + 1]!;
          const x2 = out[((i + 2) % count) * 2]!;
          const y2 = out[((i + 2) % count) * 2 + 1]!;
          signedArea2 += x0 * y1 - x1 * y0;
          const cross = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
          expect(cross).toBeGreaterThan(0);
          if (x0 < minX) minX = x0;
          if (x0 > maxX) maxX = x0;
          if (y0 < minY) minY = y0;
          if (y0 > maxY) maxY = y0;
        }
        expect(signedArea2).toBeGreaterThan(0);
        expect((maxX - minX) / 18).toBeCloseTo(2.36, 2);
        expect((maxY - minY) / 18).toBeCloseTo(2.02, 2);
        expect((maxY - 360) / 18).toBeCloseTo(1.14, 2);
        expect((minY - 360) / 18).toBeGreaterThanOrEqual(-1.0); // strictly > -1.05 wake zone!
        expect((minY - 360) / 18).toBeCloseTo(-0.88, 2);
        // Flat wide blunt ram face width ~1.56r (v4.x - v5.x)
        expect((out[8]! - out[10]!) / 18).toBeCloseTo(1.56, 2);
      }

      // B. drawKilnRamDetailOverlay: pulse < 2.0Hz, 11 invalid/degenerate guards, calm vs enraged delta,
      //    <= 34 tris, rear vent strict y >= cy - 0.82r, 6-level monotonicity & WCAG >= 3.01:1
      expect(KILN_RAM_ENRAGE_PULSE_HZ).toBe(1.8);
      expect(KILN_RAM_ENRAGE_PULSE_HZ).toBeLessThan(2.0);
      expect(KILN_RAM_PROW_BEVEL_CALM_STEADY_HEX).toBe(0x94a3b8);
      expect(KILN_RAM_PROW_BEVEL_CALM_FLASH_HEX).toBe(0xcbd5e1);
      expect(KILN_RAM_PROW_BEVEL_ENRAGED_STEADY_HEX).toBe(0xe5a432);
      expect(KILN_RAM_PROW_BEVEL_ENRAGED_FLASH_HEX).toBe(0xfde68a);
      expect(KILN_RAM_VENT_CALM_STEADY_HEX).toBe(0xd99226);
      expect(KILN_RAM_VENT_CALM_FLASH_HEX).toBe(0xfba83c);
      expect(KILN_RAM_VENT_ENRAGED_STEADY_HEX).toBe(0xe5a432);
      expect(KILN_RAM_VENT_ENRAGED_FLASH_HEX).toBe(0xfde68a);
      expect(KILN_RAM_EYE_CALM_STEADY_HEX).toBe(0xd99226);
      expect(KILN_RAM_EYE_CALM_FLASH_HEX).toBe(0xfb923c);

      const invalidOverlayInputs: ReadonlyArray<{
        readonly label: string;
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly bounds?: { minX: number; maxX: number; minY: number; maxY: number };
      }> = [
        { label: 'r === 0', cx: 270, cy: 360, r: 0, bounds: clipBounds },
        { label: 'r < 0', cx: 270, cy: 360, r: -5, bounds: clipBounds },
        { label: 'r === NaN', cx: 270, cy: 360, r: Number.NaN, bounds: clipBounds },
        { label: 'cx === NaN', cx: Number.NaN, cy: 360, r: 18, bounds: clipBounds },
        { label: 'cy === Infinity', cx: 270, cy: Number.POSITIVE_INFINITY, r: 18, bounds: clipBounds },
        { label: 'clipBounds minX === maxX', cx: 270, cy: 360, r: 18, bounds: { minX: 270, maxX: 270, minY: 100, maxY: 600 } },
        { label: 'clipBounds minX > maxX', cx: 270, cy: 360, r: 18, bounds: { minX: 300, maxX: 200, minY: 100, maxY: 600 } },
        { label: 'clipBounds minY === maxY', cx: 270, cy: 360, r: 18, bounds: { minX: 100, maxX: 400, minY: 360, maxY: 360 } },
        { label: 'clipBounds minY > maxY', cx: 270, cy: 360, r: 18, bounds: { minX: 100, maxX: 400, minY: 500, maxY: 200 } },
        { label: 'clipBounds minX === NaN', cx: 270, cy: 360, r: 18, bounds: { minX: Number.NaN, maxX: 400, minY: 100, maxY: 600 } },
        { label: 'clipBounds maxX === Infinity', cx: 270, cy: 360, r: 18, bounds: { minX: 100, maxX: Number.POSITIVE_INFINITY, minY: 100, maxY: 600 } },
      ];
      expect(invalidOverlayInputs).toHaveLength(11);
      for (const bad of invalidOverlayInputs) {
        const badWebGl = new RecordingWebGLGraphics();
        drawKilnRamDetailOverlay(
          badWebGl,
          enragedRamSnap,
          bad.cx,
          bad.cy,
          bad.r,
          0,
          true,
          1,
          139,
          bad.bounds,
        );
        expect(badWebGl.triangles.length, `WebGL tris for ${bad.label}`).toBe(0);
        expect(badWebGl.rects.length, `WebGL rects for ${bad.label}`).toBe(0);
        expect(badWebGl.strokePathCount, `WebGL strokePath for ${bad.label}`).toBe(0);

        let badCanvasCalls = 0;
        const badCanvas: AshlingVisualGraphicsLike = {
          fillStyle: () => { badCanvasCalls += 1; },
          lineStyle: () => { badCanvasCalls += 1; },
          fillRect: () => { badCanvasCalls += 1; },
          beginPath: () => { badCanvasCalls += 1; },
          moveTo: () => { badCanvasCalls += 1; },
          lineTo: () => { badCanvasCalls += 1; },
          closePath: () => { badCanvasCalls += 1; },
          fillPath: () => { badCanvasCalls += 1; },
          strokePath: () => { badCanvasCalls += 1; },
        };
        drawKilnRamDetailOverlay(
          badCanvas,
          enragedRamSnap,
          bad.cx,
          bad.cy,
          bad.r,
          0,
          true,
          1,
          139,
          bad.bounds,
        );
        expect(badCanvasCalls, `Canvas2D calls for ${bad.label}`).toBe(0);
      }

      // Calm vs enraged tri/luminance delta & strict rear y >= cy - 0.82 * r isolation
      const gCalm = new RecordingWebGLGraphics();
      const gEnraged = new RecordingWebGLGraphics();
      drawKilnRamDetailOverlay(gCalm, calmRamSnap, 270, 360, 18, 0, true, 1, 139, clipBounds);
      drawKilnRamDetailOverlay(gEnraged, enragedRamSnap, 270, 360, 18, 0, true, 1, 139, clipBounds);
      expect(gCalm.strokePathCount).toBe(0);
      expect(gEnraged.strokePathCount).toBe(0);
      expect(gCalm.triangles.length).toBe(26); // 6 prow back + 6 prow bevel + 4 cheeks + 6 grates + 4 vents
      expect(gEnraged.triangles.length).toBe(32); // +6 white-hot incandescent core grate bars (<= 34!)
      expect(gEnraged.triangles.length).toBeLessThanOrEqual(34);
      expect(gEnraged.triangles.length).toBeGreaterThan(gCalm.triangles.length);

      for (const tri of [...gCalm.triangles, ...gEnraged.triangles]) {
        const minTriY = Math.min(tri.y0, tri.y1, tri.y2);
        const centroidY = (tri.y0 + tri.y1 + tri.y2) / 3;
        expect(minTriY).toBeGreaterThanOrEqual(360 - 18 * 0.82 - 1e-4);
        expect(centroidY).toBeGreaterThanOrEqual(360 - 18 * 1.02);
      }
      const calmMaxLum = Math.max(
        ...gCalm.triangles.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))),
      );
      const enragedMaxLum = Math.max(
        ...gEnraged.triangles.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))),
      );
      expect(enragedMaxLum).toBeGreaterThan(calmMaxLum + 0.1);

      // 6-level per-layer strict monotonicity (at BOTH pulse peak 139ms & trough 417ms) + WCAG >= 3.01:1
      const darkStructColors = new Set([KILN_RAM_PROW_BACK_HEX]);
      const flashSteps = [
        [false, 0],
        [true, 0.05],
        [true, 0.25],
        [true, 0.5],
        [true, 0.75],
        [true, 1.0],
      ] as const;

      for (const sampleTimeMs of [139, 417] as const) {
        const calmBevelLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const calmGrateLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const calmVentLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const calmEyeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const enrageBevelLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const enrageGrateOuterLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const enrageGrateCoreLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const enrageVentLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const enrageEyeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);

        for (const [fOn, fInt] of flashSteps) {
          const effFlash = fOn ? fInt : 0;
          const wcagSurfaces = buildWcagSurfacesForFlash(effFlash);

          const calmRimHex =
            effFlash > 0
              ? lerpHexLocal(KILN_RAM_RIM_CALM_STEADY_HEX, KILN_RAM_RIM_CALM_FLASH_HEX, effFlash)
              : KILN_RAM_RIM_CALM_STEADY_HEX;
          const enrageRimHex =
            effFlash > 0
              ? lerpHexLocal(
                  KILN_RAM_RIM_ENRAGED_STEADY_HEX,
                  KILN_RAM_RIM_ENRAGED_FLASH_HEX,
                  effFlash,
                )
              : KILN_RAM_RIM_ENRAGED_STEADY_HEX;
          for (const bgHex of wcagSurfaces) {
            expect(contrastRatioHex(calmRimHex, 1, bgHex)).toBeGreaterThanOrEqual(3.01);
            expect(contrastRatioHex(enrageRimHex, 1, bgHex)).toBeGreaterThanOrEqual(3.01);
          }

          const gC = new RecordingWebGLGraphics();
          drawKilnRamDetailOverlay(
            gC,
            calmRamSnap,
            270,
            360,
            18,
            0,
            fOn,
            fInt,
            sampleTimeMs,
            clipBounds,
          );
          expect(gC.triangles.length).toBe(26);
          const cBevel = gC.triangles.slice(6, 12);
          const cGrate = gC.triangles.slice(16, 22);
          const cVent = gC.triangles.slice(22, 26);
          const cEyes = gC.rects.filter((rc) => !darkStructColors.has(rc.color));
          expect(cEyes).toHaveLength(2);

          const gE = new RecordingWebGLGraphics();
          drawKilnRamDetailOverlay(
            gE,
            enragedRamSnap,
            270,
            360,
            18,
            0,
            fOn,
            fInt,
            sampleTimeMs,
            clipBounds,
          );
          expect(gE.triangles.length).toBe(32);
          const eBevel = gE.triangles.slice(6, 12);
          const eGrateOuter = gE.triangles.slice(16, 22);
          const eGrateCore = gE.triangles.slice(22, 28);
          const eVent = gE.triangles.slice(28, 32);
          const eEyes = gE.rects.filter((rc) => !darkStructColors.has(rc.color));
          expect(eEyes).toHaveLength(2);

          for (const bgHex of wcagSurfaces) {
            for (const tri of [
              ...cBevel,
              ...cGrate,
              ...cVent,
              ...eBevel,
              ...eGrateOuter,
              ...eGrateCore,
              ...eVent,
            ]) {
              expect(
                contrastRatioHex(tri.color, tri.alpha, bgHex),
                `kiln-ram tri WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
            for (const eye of [...cEyes, ...eEyes]) {
              expect(
                contrastRatioHex(eye.color, eye.alpha, bgHex),
                `kiln-ram eye WCAG @ t=${sampleTimeMs}, eff=${effFlash}, bg=#${bgHex.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }

          for (let sIdx = 0; sIdx < ALL_FOUR_ROAD_SURFACES.length; sIdx += 1) {
            const bgHex = ALL_FOUR_ROAD_SURFACES[sIdx]!;
            calmBevelLum[sIdx]!.push(
              hexRelLum(blendOverBg(cBevel[0]!.color, cBevel[0]!.alpha, bgHex)),
            );
            calmGrateLum[sIdx]!.push(
              hexRelLum(blendOverBg(cGrate[0]!.color, cGrate[0]!.alpha, bgHex)),
            );
            calmVentLum[sIdx]!.push(
              hexRelLum(blendOverBg(cVent[0]!.color, cVent[0]!.alpha, bgHex)),
            );
            calmEyeLum[sIdx]!.push(hexRelLum(blendOverBg(cEyes[0]!.color, cEyes[0]!.alpha, bgHex)));
            enrageBevelLum[sIdx]!.push(
              hexRelLum(blendOverBg(eBevel[0]!.color, eBevel[0]!.alpha, bgHex)),
            );
            enrageGrateOuterLum[sIdx]!.push(
              hexRelLum(blendOverBg(eGrateOuter[0]!.color, eGrateOuter[0]!.alpha, bgHex)),
            );
            enrageGrateCoreLum[sIdx]!.push(
              hexRelLum(blendOverBg(eGrateCore[0]!.color, eGrateCore[0]!.alpha, bgHex)),
            );
            enrageVentLum[sIdx]!.push(
              hexRelLum(blendOverBg(eVent[0]!.color, eVent[0]!.alpha, bgHex)),
            );
            enrageEyeLum[sIdx]!.push(
              hexRelLum(blendOverBg(eEyes[0]!.color, eEyes[0]!.alpha, bgHex)),
            );
          }
        }

        for (const seriesBySurface of [
          calmBevelLum,
          calmGrateLum,
          calmVentLum,
          calmEyeLum,
          enrageBevelLum,
          enrageGrateOuterLum,
          enrageGrateCoreLum,
          enrageVentLum,
          enrageEyeLum,
        ]) {
          for (const series of seriesBySurface) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }
      }

      // Flash-OFF strict time invariance (both calm & enraged)
      for (const snap of [calmRamSnap, enragedRamSnap]) {
        const refG = new RecordingWebGLGraphics();
        drawKilnRamDetailOverlay(refG, snap, 270, 360, 18, 0, false, 0, 0, clipBounds);
        for (const tMs of [139, 278, 417, 987]) {
          const cmpG = new RecordingWebGLGraphics();
          drawKilnRamDetailOverlay(cmpG, snap, 270, 360, 18, 0, false, 0, tMs, clipBounds);
          expect(cmpG.triangles).toEqual(refG.triangles);
          expect(cmpG.rects).toEqual(refG.rects);
        }
      }

      // WebGL + Canvas2D clipping on all 4 road borders + completely outside zero-draw
      for (const [ex, ey] of [
        [ROAD_LEFT + 2, 360],
        [ROAD_RIGHT - 2, 360],
        [270, TOP_ENGAGE_Y + 2],
        [270, DEFENSE_LINE_Y - 2],
      ] as const) {
        const edgeGfx = new RecordingWebGLGraphics();
        drawKilnRamDetailOverlay(edgeGfx, enragedRamSnap, ex, ey, 18, 0, true, 1, 139, clipBounds);
        expect(edgeGfx.strokePathCount).toBe(0);
        for (const t of edgeGfx.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
            expect(y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
          }
        }
        for (const rc of edgeGfx.rects) {
          expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }

        const pathPts: Array<{ x: number; y: number }> = [];
        const canvasRects: Array<{ x: number; y: number; w: number; h: number }> = [];
        const canvasFallback: AshlingVisualGraphicsLike = {
          fillStyle: () => {},
          lineStyle: () => {},
          fillRect: (x, y, w, h) => { canvasRects.push({ x, y, w, h }); },
          beginPath: () => {},
          moveTo: (x, y) => { pathPts.push({ x, y }); },
          lineTo: (x, y) => { pathPts.push({ x, y }); },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {},
        };
        drawKilnRamDetailOverlay(
          canvasFallback,
          enragedRamSnap,
          ex,
          ey,
          18,
          0,
          true,
          1,
          139,
          clipBounds,
        );
        expect(pathPts.length).toBeGreaterThan(0);
        for (const pt of pathPts) {
          expect(pt.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(pt.x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(pt.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(pt.y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
        for (const rc of canvasRects) {
          expect(rc.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(rc.x + rc.w).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(rc.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(rc.y + rc.h).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
      }

      let outsideCalls = 0;
      const outsideCanvas: AshlingVisualGraphicsLike = {
        fillStyle: () => { outsideCalls += 1; },
        lineStyle: () => { outsideCalls += 1; },
        fillRect: () => { outsideCalls += 1; },
        beginPath: () => { outsideCalls += 1; },
        moveTo: () => { outsideCalls += 1; },
        lineTo: () => { outsideCalls += 1; },
        closePath: () => { outsideCalls += 1; },
        fillPath: () => { outsideCalls += 1; },
        strokePath: () => { outsideCalls += 1; },
      };
      drawKilnRamDetailOverlay(
        outsideCanvas,
        enragedRamSnap,
        ROAD_LEFT - 50,
        360,
        18,
        0,
        true,
        1,
        139,
        clipBounds,
      );
      expect(outsideCalls).toBe(0);

      // C. AshtideScene: exact no-hitFlash elite tri counts, wake chevron isolation, C2-1 Canvas2D clip,
      //    C2-2 Bulwark crown SAT zero-overlap, swarm_lod calm vs enraged, & hitFlash clipping
      const sceneVis = new AshtideScene();
      sceneVis.create();
      const sV = sceneVis as unknown as SceneProbe;
      try {
        sV.worldGfx = new RecordingWebGLGraphics();
        const calmEntity: Asher = {
          id: 9120,
          kind: 'kiln-ram',
          name: '焦炉撞角',
          archetype: 'crawler',
          x: 270,
          y: 360,
          vx: 0,
          vy: 19.5,
          radius: 18,
          hp: 260,
          maxHp: 260,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.8,
          speed: 19.5,
          contactDamage: 24,
          reward: 37,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
          enraged: false,
        };
        const enragedEntity: Asher = {
          ...calmEntity,
          id: 9121,
          hp: 110,
          vy: 42.9,
          speed: 42.9,
          enraged: true,
        };

        // Exact no-hitFlash elite tri counts:
        // Calm: 6 (hullStroke) + 6 (hullFill) + 26 (overlay) = 38 tris (proves elite brackets skipped!)
        // Enraged: 8 (wake chevrons) + 6 (hullStroke) + 6 (hullFill) + 32 (overlay) = 52 tris (proves generic furnace vents skipped!)
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.visualTimeMs = 139;
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, calmEntity, 270, 360, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        expect(sV.worldGfx.triangles.length).toBe(38);
        expect(
          sV.worldGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 < 360 - 18 * 1.05),
        ).toHaveLength(0);

        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, enragedEntity, 270, 360, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        expect(sV.worldGfx.triangles.length).toBe(52);
        // Wake chevron isolation: EXACTLY 8 wake tris strictly above cy - 1.05*r, ALL WCAG >= 3.0:1!
        const wakeTris = sV.worldGfx.triangles.filter(
          (t) => (t.y0 + t.y1 + t.y2) / 3 < 360 - 18 * 1.05,
        );
        expect(wakeTris).toHaveLength(8);
        for (const wt of wakeTris) {
          expect(contrastRatioHex(wt.color, wt.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        }

        // swarm_lod calm vs enraged: distinct 6-vert blunt anvil wedge (4+4=8 hull tris), Flash-modulated horizontal grates,
        // enraged brighter orange-gold + exact 0xfde047 enraged eyes @ 1.0, ZERO cyan/purple confusion, strict 6-level monotonicity & WCAG >= 3.01:1
        const lodCalmGrateLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodEnragedGrateLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodEnragedCoreLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);
        const lodEnragedEyeLum: number[][] = ALL_FOUR_ROAD_SURFACES.map(() => []);

        for (const [fOn, fInt] of flashSteps) {
          const effFlash = fOn ? fInt : 0;
          const wcagSurfaces = buildWcagSurfacesForFlash(effFlash);
          const expectedCalmGrate =
            effFlash > 0
              ? lerpHexLocal(KILN_RAM_GRATE_CALM_STEADY_HEX, KILN_RAM_GRATE_CALM_FLASH_HEX, effFlash)
              : KILN_RAM_GRATE_CALM_STEADY_HEX;
          const expectedEnragedGrate =
            effFlash > 0
              ? lerpHexLocal(
                  KILN_RAM_GRATE_ENRAGED_OUTER_STEADY_HEX,
                  KILN_RAM_GRATE_ENRAGED_OUTER_FLASH_HEX,
                  effFlash,
                )
              : KILN_RAM_GRATE_ENRAGED_OUTER_STEADY_HEX;
          const expectedEnragedCore =
            effFlash > 0
              ? lerpHexLocal(
                  KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX,
                  KILN_RAM_GRATE_ENRAGED_CORE_FLASH_HEX,
                  effFlash,
                )
              : KILN_RAM_GRATE_ENRAGED_CORE_STEADY_HEX;
          const expectedEnragedEye =
            effFlash > 0
              ? lerpHexLocal(
                  KILN_RAM_EYE_ENRAGED_STEADY_HEX,
                  KILN_RAM_EYE_ENRAGED_FLASH_HEX,
                  effFlash,
                )
              : KILN_RAM_EYE_ENRAGED_STEADY_HEX;

          sV.accessibility = { ...sV.accessibility, flashEnabled: fOn, flashIntensity: fInt };

          // Calm swarm_lod
          sV.worldGfx.clear();
          sV.drawAsher(sV.worldGfx, calmEntity, 270, 320, 120, 'swarm_lod');
          expect(sV.worldGfx.strokePathCount).toBe(0);
          expect(sV.worldGfx.triangles.length).toBe(8); // 4 hullStroke + 4 hullFill (6-vert blunt anvil wedge!)
          expect(sV.worldGfx.triangles[4]!.color).toBe(KILN_RAM_HULL_CALM_HEX);
          for (const tri of sV.worldGfx.triangles) {
            expect(isCyanOrPurple(tri.color)).toBe(false);
          }
          for (const rc of sV.worldGfx.rects) {
            expect(isCyanOrPurple(rc.color)).toBe(false);
          }
          const calmGrateRects = sV.worldGfx.rects.filter((rc) => rc.color === expectedCalmGrate);
          expect(calmGrateRects.length).toBeGreaterThanOrEqual(2);

          // Enraged swarm_lod
          sV.worldGfx.clear();
          sV.drawAsher(sV.worldGfx, enragedEntity, 270, 320, 120, 'swarm_lod');
          expect(sV.worldGfx.strokePathCount).toBe(0);
          expect(sV.worldGfx.triangles.length).toBe(8); // 4 hullStroke + 4 hullFill
          expect(sV.worldGfx.triangles[4]!.color).toBe(KILN_RAM_HULL_ENRAGED_HEX);
          for (const tri of sV.worldGfx.triangles) {
            expect(isCyanOrPurple(tri.color)).toBe(false);
          }
          for (const rc of sV.worldGfx.rects) {
            expect(isCyanOrPurple(rc.color)).toBe(false);
          }
          const enrGrateRects = sV.worldGfx.rects.slice(3, 5);
          const enrCoreRects = sV.worldGfx.rects.slice(5, 7);
          const enrEyeRects = sV.worldGfx.rects.slice(7, 9);
          expect(enrGrateRects).toHaveLength(2);
          expect(enrCoreRects).toHaveLength(2);
          expect(enrEyeRects).toHaveLength(2);
          expect(enrGrateRects[0]!.color).toBe(expectedEnragedGrate);
          expect(enrGrateRects[1]!.color).toBe(expectedEnragedGrate);
          expect(enrCoreRects[0]!.color).toBe(expectedEnragedCore);
          expect(enrCoreRects[1]!.color).toBe(expectedEnragedCore);
          expect(enrEyeRects[0]!.color).toBe(expectedEnragedEye);
          expect(enrEyeRects[1]!.color).toBe(expectedEnragedEye);
          if (effFlash === 1) {
            expect(enrEyeRects[0]!.color).toBe(0xfde047);
          }

          for (const bgHex of wcagSurfaces) {
            expect(
              contrastRatioHex(calmGrateRects[0]!.color, calmGrateRects[0]!.alpha, bgHex),
            ).toBeGreaterThanOrEqual(3.01);
            expect(
              contrastRatioHex(enrGrateRects[0]!.color, enrGrateRects[0]!.alpha, bgHex),
            ).toBeGreaterThanOrEqual(3.01);
            expect(
              contrastRatioHex(enrCoreRects[0]!.color, enrCoreRects[0]!.alpha, bgHex),
            ).toBeGreaterThanOrEqual(3.01);
            expect(contrastRatioHex(enrEyeRects[0]!.color, 1, bgHex)).toBeGreaterThanOrEqual(3.01);
          }

          for (let sIdx = 0; sIdx < ALL_FOUR_ROAD_SURFACES.length; sIdx += 1) {
            const bgHex = ALL_FOUR_ROAD_SURFACES[sIdx]!;
            lodCalmGrateLum[sIdx]!.push(
              hexRelLum(blendOverBg(calmGrateRects[0]!.color, calmGrateRects[0]!.alpha, bgHex)),
            );
            lodEnragedGrateLum[sIdx]!.push(
              hexRelLum(blendOverBg(enrGrateRects[0]!.color, enrGrateRects[0]!.alpha, bgHex)),
            );
            lodEnragedCoreLum[sIdx]!.push(
              hexRelLum(blendOverBg(enrCoreRects[0]!.color, enrCoreRects[0]!.alpha, bgHex)),
            );
            lodEnragedEyeLum[sIdx]!.push(hexRelLum(blendOverBg(enrEyeRects[0]!.color, 1, bgHex)));
          }
        }

        for (const seriesBySurface of [
          lodCalmGrateLum,
          lodEnragedGrateLum,
          lodEnragedCoreLum,
          lodEnragedEyeLum,
        ]) {
          for (const series of seriesBySurface) {
            expect(series).toHaveLength(6);
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }

        // swarm_lod & C2-1 full-detail Canvas2D clipping checks at highway edges & corners (calm & enraged)
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.visualTimeMs = 139;
        for (const [label, entity] of [
          ['calm #12 kiln-ram', calmEntity],
          ['enraged #12 kiln-ram', enragedEntity],
        ] as const) {
          for (const lodTier of ['swarm_lod', 'elite'] as const) {
            for (const [posLabel, px, py] of [
              ['top-left guardrail/HUD (66, 74)', 66, TOP_ENGAGE_Y],
              ['right guardrail (474, 360)', 474, 360],
              ['bottom defense wall (66, 816)', 66, DEFENSE_LINE_Y - 4],
            ] as const) {
              const c2dVerts: Array<{ x: number; y: number }> = [];
              const c2dRects: Array<{ x: number; y: number; w: number; h: number }> = [];
              let c2dStrokePathCount = 0;
              const canvas2D: AshlingVisualGraphicsLike & { strokeRect: () => void } = {
                fillStyle: () => {},
                lineStyle: () => {},
                fillRect: (x, y, w, h) => { c2dRects.push({ x, y, w, h }); },
                strokeRect: () => {},
                beginPath: () => {},
                moveTo: (x, y) => { c2dVerts.push({ x, y }); },
                lineTo: (x, y) => { c2dVerts.push({ x, y }); },
                closePath: () => {},
                fillPath: () => {},
                strokePath: () => { c2dStrokePathCount += 1; },
              };
              const placed: Asher = { ...entity, x: px, y: py };
              sV.drawAsher(
                canvas2D as unknown as RecordingWebGLGraphics,
                placed,
                px,
                py,
                lodTier === 'swarm_lod' ? 120 : 1,
                lodTier,
              );
              expect(c2dStrokePathCount, `${label} ${lodTier} ${posLabel}`).toBe(0);
              expect(c2dVerts.length, `${label} ${lodTier} ${posLabel}`).toBeGreaterThan(0);
              for (const v of c2dVerts) {
                expect(v.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
                expect(v.x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
                expect(v.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
                expect(v.y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
              }
              for (const rc of c2dRects) {
                expect(rc.x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
                expect(rc.x + rc.w).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
                expect(rc.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
                expect(rc.y + rc.h).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
              }
            }
          }
        }

        // White hitFlash (6-tri elite / 4-tri swarm_lod) + Flash-OFF non-flash contour both clip inside highway
        sV.hitFlashController.trigger(sV.getEntityIdKey(calmEntity.id), 0.8, false);
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, calmEntity, 270, 320, 1, 'elite');
        expect(sV.worldGfx.triangles.filter((t) => t.color === 0xfffdf7)).toHaveLength(6);

        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, calmEntity, 270, 320, 120, 'swarm_lod');
        expect(sV.worldGfx.triangles.filter((t) => t.color === 0xfffdf7)).toHaveLength(4);

        sV.accessibility = { ...sV.accessibility, flashEnabled: false, flashIntensity: 0 };
        sV.worldGfx.clear();
        sV.drawAsher(sV.worldGfx, calmEntity, ROAD_LEFT + 4, 320, 1, 'elite');
        expect(sV.worldGfx.strokePathCount).toBe(0);
        const cueTris = sV.worldGfx.triangles.filter(
          (t) => t.color === 0x9fd4e8 || t.color === 0xe6e8ec,
        );
        expect(cueTris.length).toBeGreaterThan(8);
        for (const t of cueTris) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
        }

        // C2-2 Bulwark Crown SAT zero-overlap for #12 kiln-ram (calm):
        // BULWARK_CROWN_ARC_UNIT_6 + Boss chevron (source=1) AND #9 emerald-teal triad crest (source=2)
        // must have ZERO overlap with kiln-ram hull/overlay, ZERO self-overlap, and >= 0.25px clearance below HP bar rim
        sV.hitFlashController.clearTarget(sV.getEntityIdKey(calmEntity.id));
        sV.fxGfx = new RecordingWebGLGraphics();
        sV.hudGfx = new RecordingWebGLGraphics();
        sV.accessibility = { ...sV.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const warderEmitter: Asher = {
          id: 26301,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 200,
          y: 360,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 135, damageReduction: 0.32 },
        };
        const bossEmitter: Asher = {
          id: 26302,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          archetype: 'warden',
          x: 380,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 38,
          hp: 1200,
          maxHp: 1200,
          armor: 0,
          shield: 0,
          maxShield: 0,
          hardness: 0.3,
          contactDamage: 20,
          reward: 150,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          escortAuraRadius: 120,
          escortDamageReduction: 0.25,
        };
        sV.sim.ashers = [warderEmitter, bossEmitter];
        sV.worldGfx.clear();
        sV.renderWorld(1);

        for (const timeMs of [0, 143, 428] as const) {
          sV.visualTimeMs = timeMs;
          for (const expectedSource of [1, 2] as const) {
            const allyX = expectedSource === 2 ? 190 : 410;
            const ally: Asher = {
              ...calmEntity,
              id: 26310 + expectedSource,
              x: allyX,
              y: 360,
            };
            const tag = `#12 kiln-ram src=${expectedSource} t=${timeMs}`;
            expect(sV.classifyBulwarkProtectionSource(ally), tag).toBe(expectedSource);

            sV.worldGfx.clear();
            sV.drawAsher(sV.worldGfx, ally, ally.x, ally.y, 1, 'elite');
            expect(sV.worldGfx.strokePathCount, tag).toBe(0);

            const matchBulwark = (color: number) =>
              expectedSource === 2 ? isEmeraldTeal(color) : isSkyBlueBulwark(color);
            const bulwarkTris = sV.worldGfx.triangles.filter(
              (t) =>
                matchBulwark(t.color) &&
                Math.min(t.y0, t.y1, t.y2) < ally.y - ally.radius * 0.45,
            );
            expect(bulwarkTris.length, `${tag}: Bulwark tri count`).toBe(
              expectedSource === 2 ? 18 : 16,
            );

            const hullTris = sV.worldGfx.triangles.filter((t) => !bulwarkTris.includes(t));
            expect(hullTris.length, `${tag}: kiln-ram hull+overlay tri count`).toBe(38);

            for (const bt of bulwarkTris) {
              const bPoly: ReadonlyArray<readonly [number, number]> = [
                [bt.x0, bt.y0],
                [bt.x1, bt.y1],
                [bt.x2, bt.y2],
              ];
              for (const ht of hullTris) {
                const hPoly: ReadonlyArray<readonly [number, number]> = [
                  [ht.x0, ht.y0],
                  [ht.x1, ht.y1],
                  [ht.x2, ht.y2],
                ];
                expect(
                  convexPolysOverlap(bPoly, hPoly),
                  `${tag}: Bulwark indicator overlapped #12 kiln-ram hull/overlay!`,
                ).toBe(false);
              }
            }

            const hpRimBottomY = ally.y - ally.radius - 7.5;
            for (const bt of bulwarkTris) {
              const triMinY = Math.min(bt.y0, bt.y1, bt.y2);
              expect(
                triMinY,
                `${tag}: triMinY=${triMinY.toFixed(3)} must clear HP bar rim bottom ${hpRimBottomY.toFixed(3)} by >= 0.25px`,
              ).toBeGreaterThanOrEqual(hpRimBottomY + 0.25);
            }
          }
        }
      } finally {
        sV.events.emit('shutdown');
      }
    });

    it('26.4 ?tide=13 deterministic twin replay + JSON round-trip (hashSimState), T13 & T20 crowd separation smoke (0 crushes <0.55, 0 spitter pen <0.65, 0 stalls), and AshtideScene T13 Debut Banner lifecycle', () => {
      // A. hashSimState sensitivity on pendingSpawns & live kiln-ram
      const freshT13 = createSimState(20261313, {
        startTide: 13,
        totalTides: 13,
        enableUpgrades: false,
        maxHp: 5000,
      });
      const pendingIdx = freshT13.tideState.pendingSpawns.findIndex(
        (p) => p.spec.id === 'kiln-ram',
      );
      expect(pendingIdx).toBeGreaterThanOrEqual(0);
      const basePendingHash = hashSimState(freshT13);
      const origPending = freshT13.tideState.pendingSpawns[pendingIdx]!;
      freshT13.tideState.pendingSpawns[pendingIdx] = {
        ...origPending,
        spec: { ...origPending.spec, enrage: { hpThresholdRatio: 0.4, speedMultiplier: 2.2 } },
      };
      expect(hashSimState(freshT13)).not.toBe(basePendingHash);
      freshT13.tideState.pendingSpawns[pendingIdx] = {
        ...origPending,
        spec: { ...origPending.spec, enrage: { hpThresholdRatio: 0.5, speedMultiplier: 1.8 } },
      };
      expect(hashSimState(freshT13)).not.toBe(basePendingHash);
      freshT13.tideState.pendingSpawns[pendingIdx] = origPending;
      expect(hashSimState(freshT13)).toBe(basePendingHash);

      // B. ?tide=13 deterministic twin replay + JSON round-trip (verifies ALL 6/6 expansion species emerge!)
      const runTide13Replay = (seed: number) => {
        const state = createSimState(seed, {
          startTide: 13,
          totalTides: 13,
          enableUpgrades: false,
          maxHp: 5000,
        });
        const hashes: string[] = [];
        const seenExpansion = new Set<string>();

        for (let t = 0; t < 480 && state.phase === 'combat'; t += 1) {
          const target = state.ashers
            .filter((a) => a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          stepSim(state, {
            aimX: target?.x ?? TURRET_X,
            aimY: target?.y ?? 260,
            holdFire: target !== undefined && t % 5 !== 0,
          });
          for (const a of state.ashers) {
            if (EXPANSION_ASHLING_BY_ID[a.kind] !== undefined) {
              seenExpansion.add(a.kind);
            }
          }
          hashes.push(hashSimState(state));
        }
        const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
        expect(hashSimState(roundTripped)).toBe(hashSimState(state));
        return { hashes, seenExpansion };
      };

      const runA = runTide13Replay(20261313);
      const runB = runTide13Replay(20261313);
      for (const expId of EXPANSION_ASHLING_IDS) {
        expect(runA.seenExpansion.has(expId), `T13 replay saw ${expId}`).toBe(true);
      }
      expect(runA.hashes).toEqual(runB.hashes);

      // Verify live asher hashSimState sensitivity on kiln-ram enraged flag
      const liveHashProbe = createSimState(20261313, {
        startTide: 13,
        totalTides: 13,
        enableUpgrades: false,
        maxHp: 5000,
      });
      let liveRam: Asher | undefined;
      for (let t = 0; t < 180 && liveRam === undefined; t += 1) {
        stepSim(liveHashProbe, { aimX: TURRET_X, aimY: 260, holdFire: false });
        liveRam = liveHashProbe.ashers.find((a) => a.kind === 'kiln-ram');
      }
      expect(liveRam).toBeDefined();
      const h0 = hashSimState(liveHashProbe);
      liveRam!.enraged = true;
      expect(hashSimState(liveHashProbe)).not.toBe(h0);
      liveRam!.enraged = false;
      expect(hashSimState(liveHashProbe)).toBe(h0);

      // C. T13 & T20 crowd-separation smoke: 0 crushes (< 0.55 sumR), 0 spitter pen (< 0.65 sumR), 0 >=3s stalls
      for (const [tideNum, seed] of [
        [13, 20261313],
        [20, 42],
      ] as const) {
        const sepState = createSimState(seed, {
          startTide: tideNum,
          totalTides: tideNum,
          enableUpgrades: false,
          maxHp: 50000,
        });
        const engagedSinceTick = new Map<number, number>();
        const lastProgressY = new Map<number, { y: number; tick: number }>();
        let crushedCount = 0;
        let spitterPenCount = 0;
        let stalledCount = 0;
        let sawRamOnHighway = false;

        for (let tick = 1; tick <= 960 && sepState.phase === 'combat'; tick += 1) {
          stepSim(sepState, { aimX: TURRET_X, aimY: 260, holdFire: false });
          const active = sepState.ashers.filter(
            (a) => a.hp > 0 && a.y > 104 && a.y < 820 - a.radius - 6,
          );
          for (const a of active) {
            if (a.kind === 'kiln-ram') {
              sawRamOnHighway = true;
            }
            if (a.vy <= 0 || a.isBoss) {
              continue;
            }
            if (!engagedSinceTick.has(a.id)) {
              engagedSinceTick.set(a.id, tick);
              lastProgressY.set(a.id, { y: a.y, tick });
            } else {
              const prev = lastProgressY.get(a.id)!;
              if (a.y - prev.y >= 1.0) {
                lastProgressY.set(a.id, { y: a.y, tick });
              } else if (tick - prev.tick >= 180) {
                stalledCount += 1;
              }
            }
          }
          for (let i = 0; i < active.length; i += 1) {
            const a = active[i]!;
            if (tick - (engagedSinceTick.get(a.id) ?? tick) < 15) continue;
            for (let j = i + 1; j < active.length; j += 1) {
              const b = active[j]!;
              if (tick - (engagedSinceTick.get(b.id) ?? tick) < 15) continue;
              const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (a.radius + b.radius);
              if (ratio < 0.55) {
                crushedCount += 1;
              }
              const isSpitterPair =
                (a.archetype === 'spitter' && a.vy === 0) ||
                (b.archetype === 'spitter' && b.vy === 0);
              if (isSpitterPair && ratio < 0.65) {
                spitterPenCount += 1;
              }
            }
          }
        }
        expect(sawRamOnHighway, `T${tideNum} saw kiln-ram`).toBe(true);
        expect(crushedCount, `T${tideNum} crushes < 0.55`).toBe(0);
        expect(spitterPenCount, `T${tideNum} spitter pen < 0.65`).toBe(0);
        expect(stalledCount, `T${tideNum} stalls >= 3s`).toBe(0);
      }

      // D. AshtideScene ?tide=13 Debut Banner lifecycle (wrapped in try/finally shutdown)
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        location: { search: '?tide=13&seed=20261313' },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const t13Scene = new AshtideScene();
      t13Scene.create();
      const s13 = t13Scene as unknown as SceneProbe;
      try {
        s13.worldGfx = new RecordingWebGLGraphics();
        s13.fxGfx = new RecordingWebGLGraphics();
        s13.hudGfx = new RecordingWebGLGraphics();

        expect(s13.sim.tide).toBe(13);
        expect(s13.ashlingDebutBanner.getViewState().active).toBe(false);
        // Hold right-click cooling so hands-free auto-fire does not snipe kiln-ram #1 before emergence
        s13.pointerDownRight = true;

        let t13EmergedTick = -1;
        let firstRamY = Number.NEGATIVE_INFINITY;
        for (let tick = 1; tick <= 900; tick += 1) {
          t13Scene.update(tick * 17, FIXED_DT_MS);
          const ram = s13.sim.ashers
            .filter((a) => a.kind === 'kiln-ram' && a.hp > 0)
            .sort((a, b) => b.y - a.y)[0];
          const active = s13.ashlingDebutBanner.getViewState().active;
          if (
            ram === undefined ||
            ram.y - ram.radius < ASHLING_DEBUT_CLEAR_Y ||
            s13.bannerTimerMs > 0
          ) {
            expect(active).toBe(false);
          } else {
            expect(active).toBe(true);
            t13EmergedTick = tick;
            firstRamY = ram.y;
            break;
          }
        }
        expect(t13EmergedTick).toBeGreaterThan(50);
        expect(firstRamY - 18).toBeGreaterThanOrEqual(ASHLING_DEBUT_CLEAR_Y);
        expect(s13.ashlingDebutTitleLabel.visible).toBe(true);
        expect(s13.ashlingDebutTitleLabel.text).toBe('新灰者登场 · 焦炉撞角');
        expect(s13.ashlingDebutCueLabel.text).toBe('高抗击退重锤 · 半血狂暴2.2×冲线，集火收尾勿留残');

        const view = s13.ashlingDebutBanner.getViewState();
        expect(view.ashlingId).toBe('kiln-ram');
        expect(view.accentHex).toBe(0xfba83c);
        expect(view.steadyAccentHex).toBe(0xe5a432);

        // Plate draws cleanly with zero strokePath
        const plateGfx = new RecordingWebGLGraphics();
        drawAshlingDebutBannerPlate(plateGfx, view, 540, true, 1);
        expect(plateGfx.strokePathCount).toBe(0);
        expect(plateGfx.rects.length).toBeGreaterThanOrEqual(4);

        // Dismiss cleanly on tide_clear
        s13.consumeSimEvents([{ type: 'tide_clear', tick: t13EmergedTick + 1, tide: 13 }]);
        expect(s13.ashlingDebutBanner.getViewState().active).toBe(false);
        expect(s13.ashlingDebutTitleLabel.visible).toBe(false);
      } finally {
        s13.events.emit('shutdown');
      }
    });
  });

describe('30. Post-Commit-17 Audit (212b4707): P1-1..P1-5 & P2-1/P2-2 Closure', () => {
    const BOTTOM_BAR_TOP_Y = 906;
    const ROAD_LINE_HEX = 0x333845;
    const DEFENSE_HAZARD_HEX = 0xbc8025;
    const SIX_FLASH_LEVELS: ReadonlyArray<readonly [boolean, number]> = [
      [false, 0],
      [true, 0.05],
      [true, 0.25],
      [true, 0.5],
      [true, 0.75],
      [true, 1.0],
    ];

    const lerpHexColor = (a: number, b: number, t: number): number => {
      const k = Math.max(0, Math.min(1, t));
      const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
      const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
      const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
      return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
    };

    const buildPairedAuraBgs = (effFlash: number): readonly [number, number, number] => {
      const discHex = effFlash > 0 ? lerpHexColor(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
      const auraAlpha = 0.06 + 0.08 * effFlash;
      const bg1 = blendOverBg(discHex, auraAlpha, ROAD_LINE_HEX);
      const bg2 = blendOverBg(discHex, auraAlpha, bg1);
      return [ROAD_LINE_HEX, bg1, bg2];
    };

    it('30.1 [P1-1 & P1-2] Multi-breach lethal tick suppresses #10 volatile heat spike when sim.hp <= 0; one-shot break+kill on shielded #7 slag-aegis triggers ashlingShatterPool (active === 1)', () => {
      // A. P1-1: #10 flare-skitter breaches 1st (remainingHp = 6 > 0), 2nd enemy deals lethal blow on same tick (sim.hp === 0, phase === 'defeat')
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        const skitterSpec = makeDataAsherSpec('flare-skitter', 1);
        const draggerSpec = { ...makeDataAsherSpec('ash-dragger', 1), contactDamage: 10 };
        s.sim = createSimState(30101, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 20,
          turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
          tideProvider: makeSoloTide([
            { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X - 24] },
            { spec: draggerSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X + 24] },
          ]),
        });
        s.pointerDownLeft = false;
        scene.update(16, FIXED_DT_MS);
        scene.update(33, FIXED_DT_MS);
        const skitter = s.sim.ashers.find((a) => a.kind === 'flare-skitter')!;
        const dragger = s.sim.ashers.find((a) => a.kind === 'ash-dragger')!;
        expect(skitter).toBeDefined();
        expect(dragger).toBeDefined();
        skitter.y = DEFENSE_LINE_Y - 0.2;
        dragger.y = DEFENSE_LINE_Y - 0.2;
        s.sim.hp = 20;
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 10;
        s.hordeSpecialFx.reset();

        const detSpy = vi.spyOn(s.hordeSpecialFx, 'triggerVolatileDetonation');
        scene.update(50, FIXED_DT_MS);
        expect(s.sim.hp).toBe(0);
        expect(s.sim.phase).toBe('defeat');
        expect(detSpy).toHaveBeenCalledTimes(1);
        expect(
          detSpy.mock.calls[0]![4],
          'multi-breach lethal tick must pass heatAdded === 0 even though skitter breached 1st with remainingHp > 0',
        ).toBe(0);

        // Direct consumeSimEvents verification before defeat FX reset: hasHeatSpike MUST be false
        s.sim.phase = 'defeat';
        s.sim.hp = 0;
        s.sim.turret.overheated = false;
        const directSkitter: Asher = {
          id: 30111,
          kind: 'flare-skitter',
          name: '燃爆疾虫',
          archetype: 'sprinter',
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 0.2,
          vx: 0,
          vy: 84,
          speed: 84,
          radius: 11,
          hp: 26,
          maxHp: 26,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.12,
          contactDamage: 14,
          reward: 19,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 10,
          selfDestructOnAttack: true,
        };
        s.sim.ashers = [directSkitter];
        s.capturePreStepAsherSnapshots();
        s.sim.ashers = [];
        s.hordeSpecialFx.reset();
        s.consumeSimEvents(
          [
            {
              type: 'turret_hit',
              tick: 120,
              damage: 14,
              remainingHp: 6, // breached 1st before 2nd fatal blow on same tick!
              sourceX: TURRET_X,
              sourceY: DEFENSE_LINE_Y,
              targetId: directSkitter.id,
            } satisfies TurretHitEvent,
            {
              type: 'turret_hit',
              tick: 120,
              damage: 10,
              remainingHp: 0,
              sourceX: TURRET_X + 24,
              sourceY: DEFENSE_LINE_Y,
              targetId: 30112,
            } satisfies TurretHitEvent,
          ],
          false,
        );
        const directDets = s.hordeSpecialFx.getActiveVolatileDetonationsView();
        expect(directDets).toHaveLength(1);
        expect(directDets[0]!.hasHeatSpike).toBe(false);
      } finally {
        s.events.emit('shutdown');
      }

      // B. P1-2: Same-tick break+kill one-shot on shielded #7 slag-aegis triggers ashlingShatterPool (active === 1)
      const sceneB = new AshtideScene();
      sceneB.create();
      const sB = sceneB as unknown as SceneProbe;
      try {
        const aegisSpec = { ...makeDataAsherSpec('slag-aegis', 1), maxShield: 20, maxHp: 20, speed: 0 };
        const bystanderSpec = { ...makeDataAsherSpec('ash-dragger', 1), maxHp: 500, speed: 0 };
        sB.sim = createSimState(30102, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          turretSpec: makePrecisionTurret({ damage: 450, projectileSpeed: 6000, fireRate: 12 }),
          tideProvider: makeSoloTide([
            { spec: aegisSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
            { spec: bystanderSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X + 120] },
          ]),
        });
        sB.pointerDownLeft = false;
        sceneB.update(16, FIXED_DT_MS);
        sceneB.update(33, FIXED_DT_MS);
        const aegis = sB.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
        const bystander = sB.sim.ashers.find((a) => a.kind === 'ash-dragger')!;
        expect(aegis).toBeDefined();
        expect(bystander).toBeDefined();
        aegis.y = 420;
        bystander.y = 260;
        expect(aegis.shield).toBeGreaterThan(0);

        sB.ashlingShatterPool.reset();
        sB.aimX = aegis.x;
        sB.aimY = aegis.y;
        sB.pointerDownLeft = true;
        let killed = false;
        for (let step = 0; step < 12; step += 1) {
          sceneB.update(60 + step * 17, FIXED_DT_MS);
          if (!sB.sim.ashers.some((a) => a.id === aegis.id)) {
            killed = true;
            break;
          }
        }
        expect(killed).toBe(true);
        expect(sB.sim.phase).toBe('combat');
        expect(sB.ashlingShatterPool.getActiveCount()).toBe(1);
        expect(sB.ashlingShatterPool.isActive()).toBe(true);

        // Also verify direct kill-only consumeSimEvents (no preceding hit event) triggers shatter once
        sB.ashlingShatterPool.reset();
        const directAegis: Asher = {
          id: 30121,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: TURRET_X,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 0,
          radius: 20,
          hp: 20,
          maxHp: 42,
          shield: 20,
          maxShield: 155,
          armor: 0,
          hardness: 0.95,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        sB.sim.ashers = [directAegis, bystander];
        sB.capturePreStepAsherSnapshots();
        sB.sim.ashers = [bystander];
        sB.consumeSimEvents(
          [
            {
              type: 'kill',
              tick: 150,
              targetId: directAegis.id,
              kind: 'slag-aegis',
              x: directAegis.x,
              y: directAegis.y,
              radius: directAegis.radius,
              angle: -Math.PI / 2,
              overkillDamage: 80,
              isCrit: false,
              isBoss: false,
              isSplit: false,
              reward: 28,
            },
          ],
          false,
        );
        expect(sB.ashlingShatterPool.getActiveCount()).toBe(1);
      } finally {
        sB.events.emit('shutdown');
      }
    });

    it('30.2 [P1-3 & P1-4] Smooth 0%->5% flash ramp (<=25%) on #10 detonation & #8 heat bolt, #8 impact diamond dark backing, #8 outerColor >= 3.01:1 over 2x #9 aura, and #8 defense-line bolt-head clip', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();

        // A. #10 volatile detonation: smooth 0%->5% ramp (<= 25%), monotonic across 6 levels, >= 3.065:1 over 2x #9 aura, 0 dark tris
        const detRingLums: number[] = [];
        const detHeatLums: number[] = [];
        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const a11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.accessibility = a11y;
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y, 11, a11y, 10);
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, effFlash > 0);
          expect(s.fxGfx.strokePathCount).toBe(0);

          const expectedRingColor = effFlash > 0 ? lerpHexColor(0xd99226, 0xfba83c, effFlash) : 0xd99226;
          const expectedHeatColor = effFlash > 0 ? lerpHexColor(0xd9a838, 0xfde047, effFlash) : 0xd9a838;
          // R39-C dark 0x0d1015 backing precedes colored rings & shards for >= 4.0:1 WCAG over #bc8025 defense hazard stripe
          const darkBackingTris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
          expect(darkBackingTris.length).toBeGreaterThanOrEqual(32);
          const ringTris = s.fxGfx.triangles.filter((t) => t.color === expectedRingColor).slice(0, 32);
          const heatTris = s.fxGfx.triangles.filter((t) => t.color === expectedHeatColor && t.alpha >= 0.55).slice(0, 24);
          expect(ringTris).toHaveLength(32);
          expect(heatTris).toHaveLength(24);
          expect(ringTris.every((t) => t.color === expectedRingColor)).toBe(true);
          expect(heatTris.every((t) => t.color === expectedHeatColor)).toBe(true);
          for (const bg of buildPairedAuraBgs(effFlash)) {
            expect(contrastRatioHex(ringTris[0]!.color, ringTris[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.06);
            expect(contrastRatioHex(heatTris[0]!.color, heatTris[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.06);
          }
          detRingLums.push(hexRelLum(blendOverBg(ringTris[0]!.color, ringTris[0]!.alpha, ROAD_LINE_HEX)));
          detHeatLums.push(hexRelLum(blendOverBg(heatTris[0]!.color, heatTris[0]!.alpha, ROAD_LINE_HEX)));
        }
        for (let i = 1; i < SIX_FLASH_LEVELS.length; i += 1) {
          expect(detRingLums[i]!).toBeGreaterThan(detRingLums[i - 1]!);
          expect(detHeatLums[i]!).toBeGreaterThan(detHeatLums[i - 1]!);
        }
        const detRingJump = (detRingLums[1]! - detRingLums[0]!) / (detRingLums[5]! - detRingLums[0]!);
        const detHeatJump = (detHeatLums[1]! - detHeatLums[0]!) / (detHeatLums[5]! - detHeatLums[0]!);
        expect(detRingJump, '#10 detRing 0%->5% jump <= 25%').toBeLessThanOrEqual(0.25);
        expect(detHeatJump, '#10 detHeat 0%->5% jump <= 25%').toBeLessThanOrEqual(0.25);

        // B. #8 heat bolt smooth 0%->5% ramp (<= 25%) + 3.6px 0x0d1015 dark backing behind impact diamond (>= 3.0:1 over #bc8025 hazard)
        const boltImpactLums: number[] = [];
        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const a11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.accessibility = a11y;
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
          s.hordeSpecialFx.update(172, a11y);
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, effFlash > 0);
          expect(s.fxGfx.strokePathCount).toBe(0);

          const expectedBoltColor = effFlash > 0 ? lerpHexColor(0xd99226, 0xfba83c, effFlash) : 0xd99226;
          const impactColored = s.fxGfx.triangles.slice(-40, -16);
          const diamondBacking = s.fxGfx.triangles.slice(-16, -8);
          const diamondColored = s.fxGfx.triangles.slice(-8);
          expect(impactColored).toHaveLength(24);
          expect(impactColored.every((t) => t.color === expectedBoltColor)).toBe(true);
          expect(diamondBacking).toHaveLength(8);
          expect(diamondBacking.every((t) => t.color === 0x0d1015)).toBe(true);
          expect(diamondBacking[0]!.alpha).toBeCloseTo(diamondColored[0]!.alpha * 0.72, 5);

          // Diamond over #bc8025 defense-line hazard stripe backed by 0x0d1015 clears >= 3.0:1 at every flash level
          const backedHazard = blendOverBg(0x0d1015, diamondBacking[0]!.alpha, DEFENSE_HAZARD_HEX);
          expect(contrastRatioHex(diamondColored[0]!.color, diamondColored[0]!.alpha, backedHazard)).toBeGreaterThanOrEqual(
            3.0,
          );
          for (const bg of buildPairedAuraBgs(effFlash)) {
            expect(contrastRatioHex(impactColored[0]!.color, impactColored[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
          }
          boltImpactLums.push(hexRelLum(blendOverBg(impactColored[0]!.color, impactColored[0]!.alpha, ROAD_LINE_HEX)));
        }
        for (let i = 1; i < SIX_FLASH_LEVELS.length; i += 1) {
          expect(boltImpactLums[i]!).toBeGreaterThan(boltImpactLums[i - 1]!);
        }
        const boltJump = (boltImpactLums[1]! - boltImpactLums[0]!) / (boltImpactLums[5]! - boltImpactLums[0]!);
        expect(boltJump, '#8 heat bolt 0%->5% jump <= 25%').toBeLessThanOrEqual(0.25);

        // C. P1-4a: #8 scorch-hexer outerColor (0xd99226 -> 0xfba83c) hullStroke / ventLip / sacOuter >= 3.01:1 over paired 2x #9 aura across all 6 levels
        expect(SCORCH_HEXER_FLASH_OUTER_HEX).toBe(0xfba83c);
        const hexer: Asher = {
          id: 30201,
          kind: 'scorch-hexer',
          name: '炙喉热蚀',
          archetype: 'spitter',
          x: 270,
          y: 360,
          vx: 0,
          vy: 0,
          speed: 43.5,
          radius: 14,
          hp: 42,
          maxHp: 42,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.18,
          contactDamage: 3,
          reward: 21,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          turretHeatOnHit: 9,
          stopRange: 405,
        };
        const clipBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
        const hullStrokeLums: number[] = [];
        const ventLipLums: number[] = [];
        const sacOuterLums: number[] = [];
        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const expectedOuter = effFlash > 0 ? lerpHexColor(0xd99226, 0xfba83c, effFlash) : 0xd99226;
          const bgs = buildPairedAuraBgs(effFlash);

          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, hexer, 270, 360, 1, 'standard');
          const hullOutlineTri = s.worldGfx.triangles[0]!;
          expect(hullOutlineTri.color).toBe(expectedOuter);
          for (const bg of bgs) {
            expect(contrastRatioHex(hullOutlineTri.color, hullOutlineTri.alpha, bg)).toBeGreaterThanOrEqual(3.01);
          }
          hullStrokeLums.push(hexRelLum(blendOverBg(hullOutlineTri.color, hullOutlineTri.alpha, ROAD_LINE_HEX)));

          const ovGfx = new RecordingWebGLGraphics();
          drawScorchHexerDetailOverlay(ovGfx, hexer, 270, 360, 14, 0, 0.5, fOn, fInt, 200, clipBounds);
          const ventRects = ovGfx.rects.filter((rc) => rc.color === expectedOuter && rc.y < 360);
          expect(ventRects).toHaveLength(2);
          expect(ventRects[0]!.alpha).toBeCloseTo(0.88 + 0.1 * effFlash, 5);
          const sacOuterTris = ovGfx.triangles.filter((t) => t.color === expectedOuter);
          expect(sacOuterTris.length).toBeGreaterThanOrEqual(12);
          for (const bg of bgs) {
            expect(contrastRatioHex(ventRects[0]!.color, ventRects[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
            expect(contrastRatioHex(sacOuterTris[0]!.color, sacOuterTris[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
          }
          ventLipLums.push(hexRelLum(blendOverBg(ventRects[0]!.color, ventRects[0]!.alpha, ROAD_LINE_HEX)));
          sacOuterLums.push(hexRelLum(blendOverBg(sacOuterTris[0]!.color, sacOuterTris[0]!.alpha, ROAD_LINE_HEX)));
        }
        for (const series of [hullStrokeLums, ventLipLums, sacOuterLums]) {
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThan(series[i - 1]!);
          }
        }

        // D. P1-4b: #8 defense-line bolt head disk uses WORLD_PROJECTILE_CLIP_BOUNDS (maxY > 820, <= 906) while 'acid' stays <= 820
        const fullFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        s.accessibility = fullFlash;
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, DEFENSE_LINE_Y, fullFlash, 'heat');
        s.hordeSpecialFx.update(186, fullFlash); // travelProgress = 186/190 < 1, headY right at ~817 -> 5.8px backing reaches ~823
        const heatBolt = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as {
          readonly travelProgress: number;
          readonly headX: number;
          readonly headY: number;
        };
        expect(heatBolt.travelProgress).toBeLessThan(1);
        expect(heatBolt.headY).toBeGreaterThan(DEFENSE_LINE_Y - 5);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const headDiskTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === 0x0d1015 && Math.hypot(cx - heatBolt.headX, cy - heatBolt.headY) < 6;
        });
        expect(headDiskTris.length).toBeGreaterThanOrEqual(6);
        const headMaxY = Math.max(...headDiskTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(headMaxY, '#8 defense-line bolt head must extend un-sheared past y=820').toBeGreaterThan(
          DEFENSE_LINE_Y + 0.5,
        );
        expect(headMaxY).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y + 1e-6);

        // 'acid' bolt to DEFENSE_LINE_Y at same dt=186ms stays strictly <= DEFENSE_LINE_Y (R28-1 preserved!)
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, DEFENSE_LINE_Y, fullFlash, 'acid');
        s.hordeSpecialFx.update(186, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const acidMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(acidMaxY, 'acid bolt must stay strictly <= DEFENSE_LINE_Y').toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('30.3 [P1-5] #7 slag-aegis (shielded & unshielded) and #8 scorch-hexer full-detail eyes modulate monotonically with effFlash matching swarm_lod and clearing WCAG >= 3.01:1', () => {
      const clipBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
      const AEGIS_HULLS = [0x1b1f27, 0x262c36] as const;
      const HEXER_HULLS = [0x291714, 0x3b231e] as const;

      const aegisShieldedLums: number[] = [];
      const aegisBrokenMainLums: number[] = [];
      const aegisBrokenHiLums: number[] = [];
      const hexerMainLums: number[] = [];
      const hexerHiLums: number[] = [];

      for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
        const effFlash = fOn ? fInt : 0;
        const auraBgs = buildPairedAuraBgs(effFlash);
        const expectedAegisEye = effFlash > 0 ? lerpHexColor(0xd99226, 0xfde68a, effFlash) : 0xd99226;
        const expectedAegisHi = effFlash > 0 ? lerpHexColor(0xeab34c, 0xfffbeb, effFlash) : 0xeab34c;
        const expectedHexerEye = effFlash > 0 ? lerpHexColor(0xd99226, 0xfb923c, effFlash) : 0xd99226;
        const expectedHexerHi = effFlash > 0 ? lerpHexColor(0xeab34c, 0xffedd5, effFlash) : 0xeab34c;

        // 1. #7 slag-aegis shielded full-detail eyes (last 2 rects emitted by shielded branch)
        const gAegisSh = new RecordingWebGLGraphics();
        drawSlagAegisDetailOverlay(
          gAegisSh,
          { kind: 'slag-aegis', shield: 155, maxShield: 155 },
          270,
          360,
          20,
          0,
          fOn,
          fInt,
          200,
          clipBounds,
        );
        const shEyes = gAegisSh.rects.slice(-2);
        expect(shEyes).toHaveLength(2);
        expect(shEyes.every((rc) => rc.color === expectedAegisEye)).toBe(true);
        for (const bg of [...AEGIS_HULLS, ...auraBgs]) {
          expect(contrastRatioHex(shEyes[0]!.color, shEyes[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
        }
        aegisShieldedLums.push(hexRelLum(blendOverBg(shEyes[0]!.color, shEyes[0]!.alpha, ROAD_LINE_HEX)));

        // 2. #7 slag-aegis unshielded full-detail eyes (2 main + 2 highlight rects)
        const gAegisBr = new RecordingWebGLGraphics();
        drawSlagAegisDetailOverlay(
          gAegisBr,
          { kind: 'slag-aegis', shield: 0, maxShield: 155 },
          270,
          360,
          20,
          0,
          fOn,
          fInt,
          200,
          clipBounds,
        );
        expect(gAegisBr.rects).toHaveLength(4);
        const brMain = gAegisBr.rects.slice(0, 2);
        const brHi = gAegisBr.rects.slice(2, 4);
        expect(brMain.every((rc) => rc.color === expectedAegisEye)).toBe(true);
        expect(brHi.every((rc) => rc.color === expectedAegisHi)).toBe(true);
        for (const bg of [...AEGIS_HULLS, ...auraBgs]) {
          expect(contrastRatioHex(brMain[0]!.color, brMain[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
          expect(contrastRatioHex(brHi[0]!.color, brHi[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
        }
        aegisBrokenMainLums.push(hexRelLum(blendOverBg(brMain[0]!.color, brMain[0]!.alpha, ROAD_LINE_HEX)));
        aegisBrokenHiLums.push(hexRelLum(blendOverBg(brHi[0]!.color, brHi[0]!.alpha, ROAD_LINE_HEX)));

        // 3. #8 scorch-hexer full-detail eyes (last 4 rects: 2 main + 2 highlight)
        const gHex = new RecordingWebGLGraphics();
        drawScorchHexerDetailOverlay(
          gHex,
          { kind: 'scorch-hexer', shield: 0, maxShield: 0 },
          270,
          360,
          14,
          0,
          0,
          fOn,
          fInt,
          200,
          clipBounds,
        );
        const hexMain = gHex.rects.slice(-4, -2);
        const hexHi = gHex.rects.slice(-2);
        expect(hexMain).toHaveLength(2);
        expect(hexHi).toHaveLength(2);
        expect(hexMain.every((rc) => rc.color === expectedHexerEye)).toBe(true);
        expect(hexHi.every((rc) => rc.color === expectedHexerHi)).toBe(true);
        for (const bg of [...HEXER_HULLS, ...auraBgs]) {
          expect(contrastRatioHex(hexMain[0]!.color, hexMain[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
          expect(contrastRatioHex(hexHi[0]!.color, hexHi[0]!.alpha, bg)).toBeGreaterThanOrEqual(3.01);
        }
        hexerMainLums.push(hexRelLum(blendOverBg(hexMain[0]!.color, hexMain[0]!.alpha, ROAD_LINE_HEX)));
        hexerHiLums.push(hexRelLum(blendOverBg(hexHi[0]!.color, hexHi[0]!.alpha, ROAD_LINE_HEX)));
      }

      for (const series of [
        aegisShieldedLums,
        aegisBrokenMainLums,
        aegisBrokenHiLums,
        hexerMainLums,
        hexerHiLums,
      ]) {
        expect(series).toHaveLength(6);
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!).toBeGreaterThan(series[i - 1]!);
        }
      }
    });

    it('30.4 [P2-1 & P2-2] fillConvexPolyFan + #7/#8/#9 overlays emit 0 draw calls for completely offscreen units while cleanly clipping straddling units; Boss non-flash hit contour does not clip at TOP_ENGAGE_Y or DEFENSE_LINE_Y', () => {
      const clipBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
      const offscreenCoords: ReadonlyArray<readonly [number, number]> = [
        [270, TOP_ENGAGE_Y - 120],
        [270, DEFENSE_LINE_Y + 120],
        [ROAD_LEFT - 120, 360],
        [ROAD_RIGHT + 120, 360],
      ];

      // A. P2-1a: #7/#8/#9 detail overlays emit 0 graphics calls (including 0 fillStyle!) when completely offscreen
      const makeCallCountingGfx = () => {
        let totalCalls = 0;
        const rec = {
          get totalCalls() {
            return totalCalls;
          },
          fillStyle: () => { totalCalls += 1; return rec; },
          lineStyle: () => { totalCalls += 1; return rec; },
          fillRect: () => { totalCalls += 1; return rec; },
          fillTriangle: () => { totalCalls += 1; return rec; },
          beginPath: () => { totalCalls += 1; return rec; },
          moveTo: () => { totalCalls += 1; return rec; },
          lineTo: () => { totalCalls += 1; return rec; },
          closePath: () => { totalCalls += 1; return rec; },
          fillPath: () => { totalCalls += 1; return rec; },
          strokePath: () => { totalCalls += 1; return rec; },
        };
        return rec;
      };
      for (const [ox, oy] of offscreenCoords) {
        const g7s = makeCallCountingGfx();
        drawSlagAegisDetailOverlay(g7s, { kind: 'slag-aegis', shield: 155, maxShield: 155 }, ox, oy, 20, 0, true, 1, 200, clipBounds);
        expect(g7s.totalCalls, `#7 shielded offscreen (${ox},${oy}) zero gfx calls`).toBe(0);

        const g7b = makeCallCountingGfx();
        drawSlagAegisDetailOverlay(g7b, { kind: 'slag-aegis', shield: 0, maxShield: 155 }, ox, oy, 20, 0, true, 1, 200, clipBounds);
        expect(g7b.totalCalls, `#7 unshielded offscreen (${ox},${oy}) zero gfx calls`).toBe(0);

        const g8 = makeCallCountingGfx();
        drawScorchHexerDetailOverlay(g8, { kind: 'scorch-hexer', shield: 0, maxShield: 0 }, ox, oy, 14, 0, 0.8, true, 1, 200, clipBounds);
        expect(g8.totalCalls, `#8 offscreen (${ox},${oy}) zero gfx calls`).toBe(0);

        const g9 = makeCallCountingGfx();
        drawAshWarderDetailOverlay(g9, { kind: 'ash-warder', shield: 48, maxShield: 48 }, ox, oy, 20, 0, true, 1, 200, clipBounds);
        expect(g9.totalCalls, `#9 offscreen (${ox},${oy}) zero gfx calls`).toBe(0);
      }

      // P2-1b: Straddling #7 (wide 1.36r prow) & #9 (wide 1.45r wings) are NOT culled prematurely and clip cleanly
      const g7Edge = new RecordingWebGLGraphics();
      drawSlagAegisDetailOverlay(
        g7Edge,
        { kind: 'slag-aegis', shield: 155, maxShield: 155 },
        ROAD_LEFT - 22, // center outside left wall, but 1.36*20+5.2 = 32.4px prow extends inside!
        360,
        20,
        0,
        true,
        1,
        200,
        clipBounds,
      );
      expect(g7Edge.triangles.length).toBeGreaterThan(0);
      for (const tri of g7Edge.triangles) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
      }

      const g9Edge = new RecordingWebGLGraphics();
      drawAshWarderDetailOverlay(
        g9Edge,
        { kind: 'ash-warder', shield: 48, maxShield: 48 },
        ROAD_RIGHT + 22, // center outside right wall, but 1.44*20 = 28.8px wing tip extends inside!
        360,
        20,
        0,
        true,
        1,
        200,
        clipBounds,
      );
      expect(g9Edge.triangles.length).toBeGreaterThan(0);
      for (const tri of g9Edge.triangles) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
      }

      // P2-1c: fillConvexPolyFan inside drawAsher emits 0 draw calls for completely offscreen convex hulls (WebGL & Canvas2D)
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        const offscreenAegis: Asher = {
          id: 30401,
          kind: 'slag-aegis',
          name: '炉盾前卫',
          archetype: 'armored',
          x: 270,
          y: TOP_ENGAGE_Y - 120,
          vx: 0,
          vy: 30,
          speed: 30,
          radius: 20,
          hp: 42,
          maxHp: 42,
          shield: 155,
          maxShield: 155,
          armor: 0,
          hardness: 0.95,
          contactDamage: 11,
          reward: 28,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        };
        const offscreenSkitter: Asher = {
          ...offscreenAegis,
          id: 30402,
          kind: 'flare-skitter',
          archetype: 'sprinter',
          radius: 11,
          shield: 0,
          maxShield: 0,
        };
        for (const unit of [offscreenAegis, offscreenSkitter]) {
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, unit, unit.x, unit.y, 1, 'standard');
          expect(s.worldGfx.triangles.length, `${unit.kind} offscreen WebGL 0 tris`).toBe(0);
          expect(s.worldGfx.rects.length, `${unit.kind} offscreen WebGL 0 rects`).toBe(0);

          let c2dCalls = 0;
          const c2dStub = {
            fillStyle: () => c2dStub,
            lineStyle: () => c2dStub,
            fillRect: () => { c2dCalls += 1; return c2dStub; },
            strokeRect: () => { c2dCalls += 1; return c2dStub; },
            beginPath: () => c2dStub,
            moveTo: () => c2dStub,
            lineTo: () => c2dStub,
            closePath: () => c2dStub,
            fillPath: () => { c2dCalls += 1; return c2dStub; },
            strokePath: () => { c2dCalls += 1; return c2dStub; },
          };
          s.drawAsher(c2dStub as unknown as RecordingWebGLGraphics, unit, unit.x, unit.y, 1, 'standard');
          expect(c2dCalls, `${unit.kind} offscreen Canvas2D 0 draw calls`).toBe(0);
        }

        // B. P2-2: Boss non-flash hit contour does NOT clip at y = TOP_ENGAGE_Y or y = DEFENSE_LINE_Y
        s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
        const bossTop: Asher = {
          id: 30410,
          kind: 'tidebringer-ironspine',
          name: '潮汐领主·铁脊',
          archetype: 'warden',
          x: 270,
          y: TOP_ENGAGE_Y + 8,
          vx: 0,
          vy: 14,
          speed: 14,
          radius: 26,
          hp: 900,
          maxHp: 1200,
          shield: 0,
          maxShield: 0,
          armor: 0.4,
          hardness: 0.8,
          contactDamage: 25,
          reward: 0,
          isBoss: true,
          formIndex: 0,
          hitFlashMs: 0,
        };
        // Capture exact non-flash hit cue triangles by diffing against baseline draw without hitFlash
        s.hitFlashController.clearTarget(s.getEntityIdKey(bossTop.id));
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bossTop, bossTop.x, bossTop.y, 1, 'elite');
        const bossTopBaseCount = s.worldGfx.triangles.length;

        s.hitFlashController.trigger(s.getEntityIdKey(bossTop.id), bossTop.hardness, true);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...bossTop, hitFlashMs: 120 }, bossTop.x, bossTop.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const topCueTris = s.worldGfx.triangles.slice(bossTopBaseCount).filter((t) => t.color === 0x9fd4e8 || t.color === 0xe6e8ec);
        expect(topCueTris.length).toBeGreaterThan(0);
        const topCueMinY = Math.min(...topCueTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        // Parity with main Commit #26 R10-1 Boss Vertical Highway Clipping: Boss non-flash hit contour clips strictly inside [TOP_ENGAGE_Y, DEFENSE_LINE_Y]
        expect(topCueMinY, 'entering Boss non-flash hit contour stays clipped >= TOP_ENGAGE_Y per R10-1').toBeGreaterThanOrEqual(
          TOP_ENGAGE_Y - 1e-6,
        );

        const bossBottom: Asher = { ...bossTop, id: 30411, y: DEFENSE_LINE_Y - 8 };
        s.hitFlashController.clearTarget(s.getEntityIdKey(bossBottom.id));
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bossBottom, bossBottom.x, bossBottom.y, 1, 'elite');
        const bossBottomBaseCount = s.worldGfx.triangles.length;

        s.hitFlashController.trigger(s.getEntityIdKey(bossBottom.id), bossBottom.hardness, true);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...bossBottom, hitFlashMs: 120 }, bossBottom.x, bossBottom.y, 1, 'elite');
        const bottomCueTris = s.worldGfx.triangles
          .slice(bossBottomBaseCount)
          .filter((t) => t.color === 0x9fd4e8 || t.color === 0xe6e8ec);
        expect(bottomCueTris.length).toBeGreaterThan(0);
        const bottomCueMaxY = Math.max(...bottomCueTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(bottomCueMaxY, 'bottom Boss non-flash hit contour stays clipped <= DEFENSE_LINE_Y per R10-1').toBeLessThanOrEqual(
          DEFENSE_LINE_Y + 1e-6,
        );

        // Non-Boss at TOP_ENGAGE_Y + 8 MUST still clip non-flash hit contour strictly >= TOP_ENGAGE_Y
        const gruntTop: Asher = {
          ...bossTop,
          id: 30412,
          kind: 'ash-dragger',
          archetype: 'crawler',
          radius: 15,
          isBoss: false,
        };
        s.hitFlashController.clearTarget(s.getEntityIdKey(gruntTop.id));
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, gruntTop, gruntTop.x, gruntTop.y, 1, 'standard');
        const gruntBaseCount = s.worldGfx.triangles.length;
        s.hitFlashController.trigger(s.getEntityIdKey(gruntTop.id), gruntTop.hardness, true);
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, { ...gruntTop, hitFlashMs: 120 }, gruntTop.x, gruntTop.y, 1, 'standard');
        const gruntCueTris = s.worldGfx.triangles
          .slice(gruntBaseCount)
          .filter((t) => t.color === 0x9fd4e8 || t.color === 0xe6e8ec);
        expect(gruntCueTris.length).toBeGreaterThan(0);
        const gruntCueMinY = Math.min(...gruntCueTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(gruntCueMinY, 'non-Boss non-flash hit contour stays clipped >= TOP_ENGAGE_Y').toBeGreaterThanOrEqual(
          TOP_ENGAGE_Y - 1e-6,
        );
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

  describe('31. Defect 3: Cold-Turret #15 Counter-Salvo + chassis-kill-vent Heat Refund Parity', () => {
    const FIXED_DT_SEC = FIXED_DT_MS / 1000;

    const createComboSim = (
      seed: number,
      groups: Parameters<typeof makeSoloTide>[0],
      turretOverrides: Partial<TurretSpec> = {},
    ) => {
      const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
      const killVentCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
      expect(counterCard).toBeDefined();
      expect(killVentCard).toBeDefined();
      const keeperSpec = makeDataAsherSpec('ash-dragger', 1);

      const sim = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({
          damage: 200,
          critChance: 0,
          maxHeat: 100,
          coolRate: 0,
          overheatCoolRate: 0,
          overheatUnlockRatio: 0,
          heatPerShot: 0,
          range: 900,
          ...turretOverrides,
        }),
        // Keep a delayed reinforcement in pendingSpawns so [R8 C5-1] does not treat tick-2 kills as a cleared final tide
        tideProvider: makeSoloTide([
          ...groups,
          { spec: keeperSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 600, laneX: [TURRET_X] },
        ]),
      });
      expect(applyUpgradeCard(sim, counterCard.id)).toBe(true);
      expect(applyUpgradeCard(sim, killVentCard.id)).toBe(true);
      expect(sim.cardMods.counterSalvoHeatRefund).toBeGreaterThan(0);
      expect(sim.killHeatRefund).toBeGreaterThan(0);
      expect(sim.cardMods.killHeatRefundMaxPerSec).toBeGreaterThan(sim.killHeatRefund);
      return sim;
    };

    const runHexerKillCase = (
      seed: number,
      initHeat: number,
      opts?: {
        readonly availableBudgetAtAttack?: number;
        readonly overheated?: boolean;
        readonly turretOverrides?: Partial<TurretSpec>;
        readonly withRicochetVictim?: boolean;
      },
    ) => {
      const hexerSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['scorch-hexer']!);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const hexerGroup = {
        spec: hexerSpec,
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [TURRET_X],
      };
      const groups: Parameters<typeof makeSoloTide>[0] = opts?.withRicochetVictim
        ? [
            hexerGroup,
            {
              spec: { ...draggerSpec, maxHp: 40, speed: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X + 40],
            },
          ]
        : [hexerGroup];
      const sim = createComboSim(seed, groups, opts?.turretOverrides);
      // Tick 1: spawn units
      stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hexer = sim.ashers.find((a) => a.kind === 'scorch-hexer')!;
      expect(hexer).toBeDefined();
      hexer.y = DEFENSE_LINE_Y - (hexer.stopRange ?? 0);
      hexer.vy = 0;
      hexer.rangedCooldownTicks = 1;
      if (opts?.withRicochetVictim) {
        const victim = sim.ashers.find((a) => a.kind === 'ash-dragger')!;
        expect(victim).toBeDefined();
        victim.y = hexer.y;
        sim.cardMods.ricochetBounces = 1;
        sim.cardMods.ricochetSearchRadius = 200;
        sim.cardMods.ricochetBouncedDamageMult = 1;
      }
      sim.turret.heat = initHeat;
      sim.turret.overheated = opts?.overheated === true;
      sim.cardMods.counterSalvoCooldownTicks = 0;
      const maxPerSec = sim.cardMods.killHeatRefundMaxPerSec;
      if (opts?.availableBudgetAtAttack !== undefined) {
        // Compensate for the single-tick leaky-bucket refill inside stepTurret before stepAshersAndBreaches
        sim.cardMods.killHeatRefundBudget = Math.max(
          0,
          opts.availableBudgetAtAttack - maxPerSec * FIXED_DT_SEC,
        );
      } else {
        sim.cardMods.killHeatRefundBudget = maxPerSec;
      }
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      return { sim, evs, hexer };
    };

    const runSkitterBreachKillCase = (seed: number, initHeat: number) => {
      const skitterSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['flare-skitter']!);
      const draggerSpec = makeDataAsherSpec('ash-dragger', 1);
      const sim = createComboSim(seed, [
        { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        {
          spec: { ...draggerSpec, maxHp: 40, speed: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 60],
        },
      ]);
      // Tick 1: spawn skitter + nearby dragger
      stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const skitter = sim.ashers.find((a) => a.kind === 'flare-skitter')!;
      const victim = sim.ashers.find((a) => a.kind === 'ash-dragger')!;
      expect(skitter).toBeDefined();
      expect(victim).toBeDefined();
      victim.y = 480;
      skitter.y = DEFENSE_LINE_Y - 0.5;
      sim.turret.heat = initHeat;
      sim.turret.overheated = false;
      sim.cardMods.counterSalvoCooldownTicks = 0;
      sim.cardMods.killHeatRefundBudget = sim.cardMods.killHeatRefundMaxPerSec;
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      return { sim, evs, victim };
    };

    it('31.1 Cold turret (heat=0) + #15 + chassis-kill-vent killing #8 scorch-hexer (+9 heat) finishes at SSOT net heat with exact kill-vent budget debit, matching warm & partial parity', () => {
      const cold = runHexerKillCase(31001, 0);
      const partial = runHexerKillCase(31002, 3);
      const warm = runHexerKillCase(31003, 10);

      for (const res of [cold, partial, warm]) {
        expect(res.sim.kills).toBe(1);
        expect(res.evs.some((e) => e.type === 'kill' && e.targetId === res.hexer.id)).toBe(true);
        expect(res.sim.hp).toBe(500 - 3);
      }

      const cs = cold.sim.cardMods.counterSalvoHeatRefund;
      const kv = cold.sim.killHeatRefund;
      const cap = cold.sim.cardMods.killHeatRefundMaxPerSec;
      const expectedNet = 9 - cs - kv;
      const expectedBudget = cap - kv;

      // Cold: 0 - cs (#15) - kv (kill-vent) + 9 (#8) = expectedNet
      expect(cold.sim.turret.heat).toBeCloseTo(expectedNet, 5);
      expect(cold.sim.cardMods.killHeatRefundBudget).toBeCloseTo(expectedBudget, 5);

      // Partial: 3 - cs - immediate - deferred + 9 = 3 + expectedNet
      expect(partial.sim.turret.heat).toBeCloseTo(3 + expectedNet, 5);
      expect(partial.sim.turret.heat - 3).toBeCloseTo(expectedNet, 5);
      expect(partial.sim.cardMods.killHeatRefundBudget).toBeCloseTo(expectedBudget, 5);

      // Warm: 10 - cs - kv + 9 = 10 + expectedNet
      expect(warm.sim.turret.heat).toBeCloseTo(10 + expectedNet, 5);
      expect(warm.sim.turret.heat - 10).toBeCloseTo(expectedNet, 5);
      expect(warm.sim.cardMods.killHeatRefundBudget).toBeCloseTo(expectedBudget, 5);
    });

    it('31.2 Cold turret (heat=0) + #15 + chassis-kill-vent killing nearby foe on #10 flare-skitter breach (+10 heat) finishes at SSOT net heat with exact kill-vent budget debit, matching warm parity', () => {
      const cold = runSkitterBreachKillCase(31011, 0);
      const warm = runSkitterBreachKillCase(31012, 10);

      for (const res of [cold, warm]) {
        expect(res.sim.kills).toBe(1);
        expect(res.evs.some((e) => e.type === 'kill' && e.targetId === res.victim.id)).toBe(true);
        expect(res.sim.hp).toBe(500 - 14);
      }

      const cs = cold.sim.cardMods.counterSalvoHeatRefund;
      const kv = cold.sim.killHeatRefund;
      const cap = cold.sim.cardMods.killHeatRefundMaxPerSec;
      const expectedNet = 10 - cs - kv;
      const expectedBudget = cap - kv;

      // Cold: 0 - cs (#15) - kv (kill-vent) + 10 (#10) = expectedNet
      expect(cold.sim.turret.heat).toBeCloseTo(expectedNet, 5);
      expect(cold.sim.cardMods.killHeatRefundBudget).toBeCloseTo(expectedBudget, 5);

      // Warm: 10 - cs - kv + 10 = 10 + expectedNet
      expect(warm.sim.turret.heat).toBeCloseTo(10 + expectedNet, 5);
      expect(warm.sim.turret.heat - 10).toBeCloseTo(expectedNet, 5);
      expect(warm.sim.cardMods.killHeatRefundBudget).toBeCloseTo(expectedBudget, 5);
    });

    it('31.3 Leaky-bucket cap: single kill with budget=1.5 caps deferredKillVent at 1.5 (heat=5.5, budget=0); multi-kill (2 kills via ricochet) with budget=4.5 caps total deferredKillVent at 4.5 (heat=2.5, budget=0)', () => {
      // Single kill capped at 1.5 < SSOT killHeatRefund
      const coldCapped = runHexerKillCase(31021, 0, { availableBudgetAtAttack: 1.5 });
      const warmCapped = runHexerKillCase(31022, 10, { availableBudgetAtAttack: 1.5 });
      const cs = coldCapped.sim.cardMods.counterSalvoHeatRefund;
      expect(coldCapped.sim.kills).toBe(1);
      expect(coldCapped.sim.turret.heat).toBeCloseTo(9 - cs - 1.5, 5);
      expect(coldCapped.sim.cardMods.killHeatRefundBudget).toBeCloseTo(0, 5);
      expect(warmCapped.sim.turret.heat - 10).toBeCloseTo(9 - cs - 1.5, 5);
      expect(warmCapped.sim.cardMods.killHeatRefundBudget).toBeCloseTo(0, 5);

      // Multi-kill (2 kills in 1 tick via counter-salvo ricochet) capped at 4.5 < 2 * SSOT killHeatRefund
      const coldMulti = runHexerKillCase(31023, 0, {
        availableBudgetAtAttack: 4.5,
        withRicochetVictim: true,
      });
      const warmMulti = runHexerKillCase(31024, 10, {
        availableBudgetAtAttack: 4.5,
        withRicochetVictim: true,
      });
      expect(coldMulti.sim.kills).toBe(2);
      expect(warmMulti.sim.kills).toBe(2);
      // Cold: 9 - cs (#15) - 4.5 (2 kills capped by budget) = 2.5; budget = 0
      expect(coldMulti.sim.turret.heat).toBeCloseTo(9 - cs - 4.5, 5);
      expect(coldMulti.sim.cardMods.killHeatRefundBudget).toBeCloseTo(0, 5);
      // Warm parity: 10 - cs - 4.5 + 9 = 12.5 (net +2.5); budget = 0
      expect(warmMulti.sim.turret.heat - 10).toBeCloseTo(9 - cs - 4.5, 5);
      expect(warmMulti.sim.cardMods.killHeatRefundBudget).toBeCloseTo(0, 5);
    });

    it('31.4 Zero-heat kill-vent budget invariant: cold turret killing ember-spitter (heatOnHit=0) via #15 counter-salvo leaves killHeatRefundBudget untouched (0 debit)', () => {
      const spitterSpec = makeDataAsherSpec('ember-spitter', 1);

      const runZeroHeatKill = (seed: number, startBudget: number) => {
        const sim = createComboSim(seed, [
          { spec: spitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        ]);
        stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const spitter = sim.ashers.find((a) => a.kind === 'ember-spitter')!;
        expect(spitter).toBeDefined();
        expect(spitter.turretHeatOnHit ?? 0).toBe(0);
        spitter.y = DEFENSE_LINE_Y - (spitter.stopRange ?? 0);
        spitter.vy = 0;
        spitter.rangedCooldownTicks = 1;
        sim.turret.heat = 0;
        sim.turret.overheated = false;
        sim.cardMods.counterSalvoCooldownTicks = 0;
        sim.cardMods.killHeatRefundBudget = startBudget;
        const evs = stepSim(sim, { aimX: TURRET_X, aimY: 200, holdFire: false });
        return { sim, evs, spitter };
      };

      // Full bucket (SSOT cap): stays exact cap (zero debit!)
      const fullRes = runZeroHeatKill(31031, 100);
      const cap = fullRes.sim.cardMods.killHeatRefundMaxPerSec;
      expect(fullRes.sim.kills).toBe(1);
      expect(fullRes.evs.some((e) => e.type === 'kill' && e.targetId === fullRes.spitter.id)).toBe(true);
      expect(fullRes.sim.turret.heat).toBe(0);
      expect(fullRes.sim.cardMods.killHeatRefundBudget).toBeCloseTo(cap, 6);

      // Mid bucket (5.0): only gains the normal 1-tick stepTurret refill, ZERO kill-vent debit!
      const midRes = runZeroHeatKill(31032, 5.0);
      expect(midRes.sim.kills).toBe(1);
      expect(midRes.sim.turret.heat).toBe(0);
      expect(midRes.sim.cardMods.killHeatRefundBudget).toBeCloseTo(
        5.0 + midRes.sim.cardMods.killHeatRefundMaxPerSec * FIXED_DT_SEC,
        6,
      );
    });

    it('31.5 Overheated turret does NOT accumulate pendingKillVentRemainder (even when kill unlocks overheat at heat=1) and never leaks scratch state into subsequent ticks', () => {
      // A. Overheated turret at heat=60 with unlockThreshold=40 (overheatUnlockRatio=0.4, overheatCoolRate=20)
      // Per main [C4-2] (0beb904), killing #8 while overheated applies ONLY overheatLockCutSec (cutSec * overheatCoolRate)
      // decoupled from killHeatRefundBudget; no deferred non-overheat kill-vent remainder is produced.
      const overheatedRes = runHexerKillCase(31041, 60, {
        overheated: true,
        turretOverrides: { overheatUnlockRatio: 0.4, overheatCoolRate: 20 },
      });
      const cutSec = overheatedRes.sim.cardMods.killOverheatCutSec;
      expect(overheatedRes.sim.kills).toBe(1);
      expect(overheatedRes.sim.turret.overheated).toBe(true);
      // 1 tick overheat cool (20/60) + cutSec * 20
      expect(overheatedRes.sim.turret.heat).toBeCloseTo(60 - 20 * FIXED_DT_SEC - cutSec * 20, 4);

      // B. Overheated turret at heat=1 (unlockRatio=0, overheatCoolRate=20, extraLockTicks=0):
      // Kill enters the overheated branch (unlocks overheated=false via cutSec * 20 without touching killHeatRefundBudget),
      // MUST NOT accumulate pendingKillVentRemainder -> subsequent #8 flare (+9) lands at exact 9.0 (NOT 9.0 - killHeatRefund)!
      const overheatedUnlock = runHexerKillCase(31042, 1, {
        overheated: true,
        turretOverrides: { overheatUnlockRatio: 0, overheatCoolRate: 20 },
      });
      expect(overheatedUnlock.sim.kills).toBe(1);
      expect(overheatedUnlock.sim.turret.overheated).toBe(false);
      expect(overheatedUnlock.sim.turret.heat).toBeCloseTo(9.0, 5);
      expect(overheatedUnlock.sim.cardMods.killHeatRefundBudget).toBeCloseTo(
        overheatedUnlock.sim.cardMods.killHeatRefundMaxPerSec,
        5,
      );

      // C. Immediate subsequent cold run with #8 must still compute exact SSOT net heat (zero stale scratch!)
      const followUpCold = runHexerKillCase(31043, 0);
      const cs = followUpCold.sim.cardMods.counterSalvoHeatRefund;
      const kv = followUpCold.sim.killHeatRefund;
      const cap = followUpCold.sim.cardMods.killHeatRefundMaxPerSec;
      expect(followUpCold.sim.turret.heat).toBeCloseTo(9 - cs - kv, 5);
      expect(followUpCold.sim.cardMods.killHeatRefundBudget).toBeCloseTo(cap - kv, 5);
    });

    it('31.6 Twin deterministic replay (hashSimState) matches bit-for-bit across all cold-turret kill-vent paths', () => {
      const hexerA = runHexerKillCase(31051, 0);
      const hexerB = runHexerKillCase(31051, 0);
      expect(hashSimState(hexerA.sim)).toBe(hashSimState(hexerB.sim));

      const skitterA = runSkitterBreachKillCase(31052, 0);
      const skitterB = runSkitterBreachKillCase(31052, 0);
      expect(hashSimState(skitterA.sim)).toBe(hashSimState(skitterB.sim));

      const cappedA = runHexerKillCase(31053, 0, { availableBudgetAtAttack: 1.5 });
      const cappedB = runHexerKillCase(31053, 0, { availableBudgetAtAttack: 1.5 });
      expect(hashSimState(cappedA.sim)).toBe(hashSimState(cappedB.sim));

      const multiA = runHexerKillCase(31054, 0, {
        availableBudgetAtAttack: 4.5,
        withRicochetVictim: true,
      });
      const multiB = runHexerKillCase(31054, 0, {
        availableBudgetAtAttack: 4.5,
        withRicochetVictim: true,
      });
      expect(hashSimState(multiA.sim)).toBe(hashSimState(multiB.sim));
    });
  });

  describe('33. Commit 28: AshlingAuraCollapsePool 340ms WCAG 2.3.1 Anti-Strobe Gating', () => {
    const ASPHALT_HEX = ASHLING_VISUALS_ASPHALT_HEX;
    const SHOULDER_HEX = 0x1e2128;
    const MID_ROAD_HEX = 0x2c303a;
    const LANE_STRIPE_HEX = 0x333845;
    const CENTERLINE_HEX = 0x685434;
    const DEFENSE_HAZARD_HEX = 0xbc8025;
    const CLIP_BOUNDS = {
      minX: ROAD_LEFT,
      maxX: ROAD_RIGHT,
      minY: TOP_ENGAGE_Y,
      maxY: DEFENSE_LINE_Y,
    };
    const SIX_FLASH_LEVELS: ReadonlyArray<readonly [boolean, number]> = [
      [false, 0],
      [true, 0.05],
      [true, 0.25],
      [true, 0.5],
      [true, 0.75],
      [true, 1.0],
    ];

    const lerpHexColor = (a: number, b: number, t: number): number => {
      const k = Math.max(0, Math.min(1, t));
      const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
      const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
      const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
      return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
    };

    const buildAuditSurfaces = (effFlash: number): ReadonlyArray<readonly [string, number]> => {
      const discHex = effFlash > 0 ? lerpHexColor(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
      const auraAlpha = 0.06 + 0.08 * effFlash;
      const twoAuraOver = (baseHex: number): number =>
        blendOverBg(discHex, auraAlpha, blendOverBg(discHex, auraAlpha, baseHex));
      const peakStatic2xAura = blendOverBg(
        ASH_WARDER_FLASH_TEAL_HEX,
        0.14,
        blendOverBg(ASH_WARDER_FLASH_TEAL_HEX, 0.14, LANE_STRIPE_HEX),
      );
      return [
        ['shoulder #1e2128', SHOULDER_HEX],
        ['asphalt #25282f', ASPHALT_HEX],
        ['midroad #2c303a', MID_ROAD_HEX],
        ['lane #333845', LANE_STRIPE_HEX],
        ['centerline #685434', CENTERLINE_HEX],
        ['hazard #bc8025', DEFENSE_HAZARD_HEX],
        ['2x#9(asphalt)', twoAuraOver(ASPHALT_HEX)],
        ['2x#9(lane)', twoAuraOver(LANE_STRIPE_HEX)],
        ['2x#9(centerline)', twoAuraOver(CENTERLINE_HEX)],
        ['2x#9(hazard)', twoAuraOver(DEFENSE_HAZARD_HEX)],
        ['2x#9(peak-static)', peakStatic2xAura],
      ];
    };

    it('33.1 Rapid burst (0/100/200/300/340ms): gates bright rings to >= 340ms (< 3Hz), preserves bit-identical full-bright WCAG >= 3.01:1, and keeps throttled ring/shards/stack strictly |ΔL| <= 0.085 & monotonic across all surfaces and 6 flash levels', () => {
      expect(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS).toBe(340);
      const pool = new AshlingAuraCollapsePool();
      const gfx = new RecordingWebGLGraphics();

      // 1. Rapid staggered spawns at 0, 100, 200, 300, 340ms
      const spawnTimestamps = [0, 100, 200, 300, 340];
      const spawnMaxAsphaltDeltas: number[] = [];
      const brightCountsAtSpawn: number[] = [];
      let prevT = 0;

      for (const t of spawnTimestamps) {
        if (t > prevT) {
          pool.update(t - prevT);
        }
        prevT = t;
        const countBefore = pool.getActiveCount();
        pool.triggerAuraCollapse(270, 360, 101.25);
        expect(pool.getActiveCount()).toBe(Math.min(MAX_AURA_COLLAPSE_BURSTS, countBefore + 1));
        brightCountsAtSpawn.push(pool.getBrightActiveCount());

        // Identify the freshly spawned burst (elapsedMs === 0 -> ring radius 101.25, centroid distance > 75)
        gfx.clear();
        pool.draw(gfx, true, 1, CLIP_BOUNDS);
        expect(gfx.strokePathCount).toBe(0);
        const burstCount = gfx.triangles.length / 24;
        let freshBurstStart = -1;
        for (let b = 0; b < burstCount; b += 1) {
          const tri0 = gfx.triangles[b * 24]!;
          const dist = Math.hypot((tri0.x0 + tri0.x1 + tri0.x2) / 3 - 270, (tri0.y0 + tri0.y1 + tri0.y2) / 3 - 360);
          if (dist > 75) {
            freshBurstStart = b * 24;
            break;
          }
        }
        expect(freshBurstStart).toBeGreaterThanOrEqual(0);
        const freshTris = gfx.triangles.slice(freshBurstStart, freshBurstStart + 24);
        const bgLum = hexRelLum(ASPHALT_HEX);
        const maxDL = Math.max(
          ...freshTris.map((tri) => Math.abs(hexRelLum(blendOverBg(tri.color, tri.alpha, ASPHALT_HEX)) - bgLum)),
        );
        spawnMaxAsphaltDeltas.push(maxDL);
      }

      // 0ms (bright), 100/200ms (still 1 active bright from t=0), 300ms (t=0 expired at 280ms -> 0 bright!), 340ms (new bright -> 1!)
      expect(brightCountsAtSpawn).toEqual([1, 1, 1, 0, 1]);
      // 0ms & 340ms MUST be full-bright (ΔL >= 0.45); 100/200/300ms MUST be throttled (|ΔL| <= 0.085 < 0.09)
      expect(spawnMaxAsphaltDeltas[0]!).toBeGreaterThanOrEqual(0.45);
      expect(spawnMaxAsphaltDeltas[1]!).toBeLessThanOrEqual(0.085);
      expect(spawnMaxAsphaltDeltas[2]!).toBeLessThanOrEqual(0.085);
      expect(spawnMaxAsphaltDeltas[3]!).toBeLessThanOrEqual(0.085);
      expect(spawnMaxAsphaltDeltas[4]!).toBeGreaterThanOrEqual(0.45);

      // 2. Simultaneous same-tick AoE multi-kill (3 warders at t=0): strictly 1 bright + 2 throttled
      pool.reset();
      pool.triggerAuraCollapse(200, 320, 101.25);
      pool.triggerAuraCollapse(270, 360, 101.25);
      pool.triggerAuraCollapse(340, 400, 101.25);
      expect(pool.getActiveCount()).toBe(3);
      expect(pool.getBrightActiveCount()).toBe(1);
      expect(pool.hasActiveBrightCooldown()).toBe(true);
      expect(pool.getBrightCooldownMs()).toBe(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS);

      // 3. Unthrottled spawn (at t=0 and t=340ms) preserves exact original bright colors, alphas, WCAG >= 3.01:1 & monotonicity
      for (const waitMs of [0, ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS]) {
        pool.reset();
        if (waitMs > 0) {
          pool.triggerAuraCollapse(270, 360, 101.25);
          pool.update(waitMs);
        }
        pool.triggerAuraCollapse(270, 360, 101.25);
        expect(pool.getBrightActiveCount()).toBe(1);
        const brightRingLums: number[] = [];
        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          gfx.clear();
          pool.draw(gfx, fOn, fInt, CLIP_BOUNDS);
          expect(gfx.strokePathCount).toBe(0);
          expect(gfx.triangles.length).toBe(24);
          const ringTri = gfx.triangles[0]!;
          const shardTri = gfx.triangles[12]!;
          expect(ringTri.alpha).toBeCloseTo(0.88 + 0.08 * effFlash, 6);
          expect(shardTri.alpha).toBeCloseTo(0.8 + 0.16 * effFlash, 6);
          if (effFlash === 0) {
            expect(ringTri.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
            expect(shardTri.color).toBe(ASH_WARDER_STEADY_CREST_HEX);
          } else if (effFlash === 1) {
            expect(ringTri.color).toBe(ASH_WARDER_FLASH_TEAL_HEX);
            expect(shardTri.color).toBe(ASH_WARDER_FLASH_CREST_HEX);
          }
          for (const tri of gfx.triangles) {
            expect(contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.01);
            expect(contrastRatioHex(tri.color, tri.alpha, LANE_STRIPE_HEX)).toBeGreaterThanOrEqual(3.01);
          }
          brightRingLums.push(hexRelLum(blendOverBg(ringTri.color, ringTri.alpha, ASPHALT_HEX)));
        }
        for (let i = 1; i < brightRingLums.length; i += 1) {
          expect(brightRingLums[i]!).toBeGreaterThan(brightRingLums[i - 1]!);
        }
      }

      // 4. Isolated throttled burst: exact |ΔL| <= 0.085 (< 0.09 < 0.10 WCAG 2.3.1) for ring, shard, AND vertex stack
      // across ALL 11 surfaces & ALL 6 flash levels, strictly monotonic (zero Flash-OFF inversion), and highway-clipped
      pool.reset();
      pool.triggerAuraCollapse(-300, 360, 101.25); // offscreen arms 340ms cooldown so draw emits ONLY the throttled burst
      pool.update(100);
      pool.triggerAuraCollapse(270, 360, 101.25);
      expect(pool.getBrightActiveCount()).toBe(1); // offscreen slot 0 is still active & bright; slot 1 at (270,360) is throttled

      const surfaceLumsRing = new Map<string, number[]>();
      const surfaceLumsShard = new Map<string, number[]>();
      const surfaceLumsStack = new Map<string, number[]>();

      for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
        const effFlash = fOn ? fInt : 0;
        gfx.clear();
        pool.draw(gfx, fOn, fInt, CLIP_BOUNDS);
        expect(gfx.strokePathCount).toBe(0);
        expect(gfx.triangles.length).toBe(24);
        const ringTri = gfx.triangles[0]!;
        const shardTri = gfx.triangles[12]!;

        if (effFlash === 0) {
          expect(ringTri.color).toBe(AURA_COLLAPSE_THROTTLED_RING_STEADY_HEX);
          expect(shardTri.color).toBe(AURA_COLLAPSE_THROTTLED_SHARD_STEADY_HEX);
        } else if (effFlash === 1) {
          expect(ringTri.color).toBe(AURA_COLLAPSE_THROTTLED_RING_FLASH_HEX);
          expect(shardTri.color).toBe(AURA_COLLAPSE_THROTTLED_SHARD_FLASH_HEX);
        }

        for (const [sName, bgHex] of buildAuditSurfaces(effFlash)) {
          const bgLum = hexRelLum(bgHex);
          const outRing = blendOverBg(ringTri.color, ringTri.alpha, bgHex);
          const outShard = blendOverBg(shardTri.color, shardTri.alpha, bgHex);
          const outStack = blendOverBg(shardTri.color, shardTri.alpha, outRing);
          const lRing = hexRelLum(outRing);
          const lShard = hexRelLum(outShard);
          const lStack = hexRelLum(outStack);

          expect(Math.abs(lRing - bgLum), `throttled ring |ΔL| over ${sName} @f=${effFlash}`).toBeLessThanOrEqual(0.085);
          expect(Math.abs(lShard - bgLum), `throttled shard |ΔL| over ${sName} @f=${effFlash}`).toBeLessThanOrEqual(0.085);
          expect(Math.abs(lStack - bgLum), `throttled vertex stack |ΔL| over ${sName} @f=${effFlash}`).toBeLessThanOrEqual(0.085);

          if (!surfaceLumsRing.has(sName)) {
            surfaceLumsRing.set(sName, []);
            surfaceLumsShard.set(sName, []);
            surfaceLumsStack.set(sName, []);
          }
          surfaceLumsRing.get(sName)!.push(lRing);
          surfaceLumsShard.get(sName)!.push(lShard);
          surfaceLumsStack.get(sName)!.push(lStack);
        }

        // Still visibly present on asphalt
        const asphaltRingDL = hexRelLum(blendOverBg(ringTri.color, ringTri.alpha, ASPHALT_HEX)) - hexRelLum(ASPHALT_HEX);
        expect(asphaltRingDL).toBeGreaterThan(0.008);
      }

      // Monotonicity across ALL 11 surfaces & strict increase over asphalt
      for (const [sName, series] of surfaceLumsRing) {
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!, `ring monotonic on ${sName}`).toBeGreaterThanOrEqual(series[i - 1]! - 1e-9);
        }
      }
      for (const [sName, series] of surfaceLumsShard) {
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!, `shard monotonic on ${sName}`).toBeGreaterThanOrEqual(series[i - 1]! - 1e-9);
        }
      }
      for (const [sName, series] of surfaceLumsStack) {
        for (let i = 1; i < series.length; i += 1) {
          expect(series[i]!, `stack monotonic on ${sName}`).toBeGreaterThanOrEqual(series[i - 1]! - 1e-9);
        }
      }
      const asphaltRingSeries = surfaceLumsRing.get('asphalt #25282f')!;
      const asphaltShardSeries = surfaceLumsShard.get('asphalt #25282f')!;
      for (let i = 1; i < asphaltRingSeries.length; i += 1) {
        expect(asphaltRingSeries[i]!).toBeGreaterThan(asphaltRingSeries[i - 1]!);
        expect(asphaltShardSeries[i]!).toBeGreaterThan(asphaltShardSeries[i - 1]!);
      }

      // Edge highway clipping on throttled burst
      pool.reset();
      pool.triggerAuraCollapse(-300, 360, 101.25);
      pool.triggerAuraCollapse(ROAD_LEFT + 6, TOP_ENGAGE_Y + 6, 101.25);
      gfx.clear();
      pool.draw(gfx, true, 1, CLIP_BOUNDS);
      expect(gfx.strokePathCount).toBe(0);
      expect(gfx.triangles.length).toBeGreaterThan(0);
      for (const tri of gfx.triangles) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    });

    it('33.2 Cooldown tail drain ([R46-D1] anti-regression): 280ms expiry drains remaining 60ms while activeCount === 0 (standalone pool & AshtideScene), with NaN/negative guards', () => {
      const pool = new AshlingAuraCollapsePool();
      const gfx = new RecordingWebGLGraphics();

      // Invalid trigger inputs must NOT arm bright cooldown
      pool.triggerAuraCollapse(Number.NaN, 360, 101.25);
      pool.triggerAuraCollapse(270, 360, 0);
      pool.triggerAuraCollapse(270, Number.POSITIVE_INFINITY, 101.25);
      expect(pool.hasActiveBrightCooldown()).toBe(false);
      expect(pool.getBrightCooldownMs()).toBe(0);

      // Spawn 1 collapse (280ms lifetime, 340ms bright cooldown)
      pool.triggerAuraCollapse(270, 360, 101.25);
      expect(pool.getBrightActiveCount()).toBe(1);
      expect(pool.hasActiveBrightCooldown()).toBe(true);
      expect(pool.getBrightCooldownMs()).toBe(340);

      // Non-finite / negative dtMs must NOT corrupt brightCooldownMs
      pool.update(Number.NaN);
      pool.update(-100);
      expect(pool.getBrightCooldownMs()).toBe(340);

      // Advance 300ms: burst expired (activeCount === 0, isActive() === false), 40ms remains on bright cooldown
      pool.update(300);
      expect(pool.getActiveCount()).toBe(0);
      expect(pool.isActive()).toBe(false);
      expect(pool.hasActiveBrightCooldown()).toBe(true);
      expect(pool.getBrightCooldownMs()).toBe(40);

      // Spawning at 300ms MUST STILL be throttled (40ms cooldown remaining!)
      pool.triggerAuraCollapse(270, 360, 101.25);
      expect(pool.getBrightActiveCount()).toBe(0);
      gfx.clear();
      pool.draw(gfx, true, 1, CLIP_BOUNDS);
      const throttledDelta = Math.abs(
        hexRelLum(blendOverBg(gfx.triangles[0]!.color, gfx.triangles[0]!.alpha, ASPHALT_HEX)) - hexRelLum(ASPHALT_HEX),
      );
      expect(throttledDelta).toBeLessThanOrEqual(0.085);

      // Exact [R46-D1] tail drain: reset -> spawn -> update(300) [activeCount=0, 40ms left] -> update(50) [total 350ms >= 340ms] -> spawn MUST be full-bright!
      pool.reset();
      pool.triggerAuraCollapse(270, 360, 101.25);
      pool.update(300);
      expect(pool.getActiveCount()).toBe(0);
      expect(pool.isActive()).toBe(false);
      expect(pool.hasActiveBrightCooldown()).toBe(true);
      expect(pool.getBrightCooldownMs()).toBe(40);
      pool.update(50);
      expect(pool.hasActiveBrightCooldown()).toBe(false);
      expect(pool.getBrightCooldownMs()).toBe(0);

      pool.triggerAuraCollapse(270, 360, 101.25);
      expect(pool.getBrightActiveCount()).toBe(1);
      expect(pool.getBrightCooldownMs()).toBe(340);
      gfx.clear();
      pool.draw(gfx, true, 1, CLIP_BOUNDS);
      expect(gfx.triangles.length).toBe(24);
      expect(gfx.triangles[0]!.alpha).toBeGreaterThanOrEqual(0.95);
      expect(contrastRatioHex(gfx.triangles[0]!.color, gfx.triangles[0]!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.01);

      // End-to-end AshtideScene [R46-D1] verification: scene.update keeps draining remaining 60ms cooldown after 280ms burst expires
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.pointerDownLeft = false;
        s.ashlingAuraCollapsePool.reset();
        s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 360, 101.25);
        expect(s.ashlingAuraCollapsePool.isActive()).toBe(true);
        expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown()).toBe(true);

        // Step 18 frames (~300ms > 280ms lifetime, < 340ms cooldown): burst expired while cooldown tail stays active
        for (let step = 0; step < 18; step += 1) {
          scene.update(100 + step * FIXED_DT_MS, FIXED_DT_MS);
        }
        expect(s.ashlingAuraCollapsePool.isActive()).toBe(false);
        expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown()).toBe(true);

        // Step 6 more frames (~100ms, total ~400ms > 340ms): AshtideScene MUST drain tail to 0 (NOT freeze at 60ms!)
        for (let step = 18; step < 24; step += 1) {
          scene.update(100 + step * FIXED_DT_MS, FIXED_DT_MS);
        }
        expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown()).toBe(false);
        expect(s.ashlingAuraCollapsePool.getBrightCooldownMs()).toBe(0);

        // Next isolated kill after tail drain fires full-bright
        s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 360, 101.25);
        expect(s.ashlingAuraCollapsePool.getBrightActiveCount()).toBe(1);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('33.3 reset() immediately clears brightCooldownMs and slot bright state so next spawn fires full-bright', () => {
      const pool = new AshlingAuraCollapsePool();
      const gfx = new RecordingWebGLGraphics();

      pool.triggerAuraCollapse(270, 360, 101.25);
      pool.triggerAuraCollapse(310, 360, 101.25); // throttled slot
      expect(pool.getActiveCount()).toBe(2);
      expect(pool.getBrightActiveCount()).toBe(1);
      expect(pool.hasActiveBrightCooldown()).toBe(true);

      pool.reset();
      expect(pool.getActiveCount()).toBe(0);
      expect(pool.getBrightActiveCount()).toBe(0);
      expect(pool.isActive()).toBe(false);
      expect(pool.hasActiveBrightCooldown()).toBe(false);
      expect(pool.getBrightCooldownMs()).toBe(0);

      // Immediate spawn after reset() MUST fire full-bright even at Flash-OFF
      pool.triggerAuraCollapse(270, 360, 101.25);
      expect(pool.getBrightActiveCount()).toBe(1);
      expect(pool.getBrightCooldownMs()).toBe(ASHLING_AURA_COLLAPSE_BRIGHT_COOLDOWN_MS);
      gfx.clear();
      pool.draw(gfx, false, 0, CLIP_BOUNDS);
      expect(gfx.triangles.length).toBe(24);
      expect(gfx.triangles[0]!.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
      expect(gfx.triangles[0]!.alpha).toBeCloseTo(0.88, 6);
      expect(contrastRatioHex(gfx.triangles[0]!.color, gfx.triangles[0]!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.01);
    });
  });

describe('29. Commit 23: #11 Cinder-Brood Visual Parity R2 (P1-1/P1-2/P2-1/P2-2) + R46-D2 bolt.bright Gate + Defect 5 Culls', () => {
    const SIX_FLASH_LEVELS: ReadonlyArray<readonly [boolean, number]> = [
      [false, 0],
      [true, 0.05],
      [true, 0.25],
      [true, 0.5],
      [true, 0.75],
      [true, 1.0],
    ];
    const FOUR_DARK_ROAD_SURFACES = [0x1e2128, ASPHALT_HEX, 0x2c303a, 0x333845] as const;
    const ROAD_LINE_HEX = 0x333845;
    const BOTTOM_BAR_TOP_Y = 906;

    const lerpHexLocal = (a: number, b: number, t: number): number => {
      const k = Math.max(0, Math.min(1, t));
      const r = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
      const g = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
      const bl = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
      return ((r << 16) | (g << 8) | bl) >>> 0;
    };

    const buildRoadAndDoubleAuraBgs = (effFlash: number): readonly number[] => {
      const discHex = effFlash > 0 ? lerpHexLocal(0x2ea89a, 0x2dd4bf, effFlash) : 0x2ea89a;
      const auraAlpha = 0.06 + 0.08 * effFlash;
      const bg1 = blendOverBg(discHex, auraAlpha, ROAD_LINE_HEX);
      const bg2 = blendOverBg(discHex, auraAlpha, bg1);
      return [...FOUR_DARK_ROAD_SURFACES, bg1, bg2];
    };

    const makeBroodEntity = (id: number, overrides: Partial<Asher> = {}): Asher => ({
      id,
      kind: 'cinder-brood',
      name: '灰巢重母',
      archetype: 'splitter',
      x: 270,
      y: 340,
      vx: 0,
      vy: 33,
      speed: 33,
      radius: 16,
      hp: 76,
      maxHp: 76,
      armor: 0,
      shield: 55,
      maxShield: 55,
      hardness: 0.72,
      contactDamage: 12,
      reward: 31,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      splitIntoId: 'cinder-dart',
      splitCount: 2,
      ...overrides,
    });

    it('29.1 [P1-4a/b/c + P2-1/P2-2] #11 cinder-brood protruding prow hit-flash & Flash-OFF contour (clipped WebGL & Canvas2D, NaN guard), violet carapace shatter + simultaneous slag-aegis swap-remove alignment, and guarded violet overhead shield bar (WCAG >= 3.01:1, 6-level monotonic)', () => {
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();

        const shieldedBrood = makeBroodEntity(29101, { shield: 55, maxShield: 55 });
        const brokenBrood = makeBroodEntity(29102, { shield: 0, maxShield: 55 });

        // A. P1-4a: Protruding prow white hit-flash & Flash-OFF non-flash contour in AshtideScene
        s.hitFlashController.trigger(s.getEntityIdKey(shieldedBrood.id), shieldedBrood.hardness, false);
        s.hitFlashController.trigger(s.getEntityIdKey(brokenBrood.id), brokenBrood.hardness, false);
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };

        // Mid-road shielded #11 flashes BOTH 6-tri hull AND 8-tri protruding front prow plate = 14 tris
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, shieldedBrood, 270, 340, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const shieldedFlashTris = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(shieldedFlashTris).toHaveLength(14);
        const flashMaxY = Math.max(...shieldedFlashTris.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(flashMaxY).toBeGreaterThanOrEqual(340 + shieldedBrood.radius * 1.04 + 4.0);

        // Broken-shield #11 flashes ONLY 6-tri hull (zero prow plate flash)
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, brokenBrood, 270, 340, 1, 'elite');
        expect(s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7)).toHaveLength(6);

        // Edge-straddling Flash-ON prow hit-flash clips cleanly on WebGL
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, shieldedBrood, ROAD_LEFT + 3, DEFENSE_LINE_Y - 6, 1, 'elite');
        const edgeFlashTris = s.worldGfx.triangles.filter((t) => t.color === 0xfffdf7);
        expect(edgeFlashTris.length).toBeGreaterThan(0);
        for (const t of edgeFlashTris) {
          for (const vx of [t.x0, t.x1, t.x2]) {
            expect(vx).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(vx).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
          for (const vy of [t.y0, t.y1, t.y2]) {
            expect(vy).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
            expect(vy).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
          }
        }

        // Flash-OFF non-flash contour outlines the protruding prow plate with SLAG_AEGIS_NON_FLASH_CUE_HEX (8 amber-ivory tris)
        s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, shieldedBrood, 270, 340, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const prowCueTris = s.worldGfx.triangles.filter((t) => t.color === SLAG_AEGIS_NON_FLASH_CUE_HEX);
        expect(prowCueTris).toHaveLength(8);
        expect(Math.max(...prowCueTris.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeGreaterThanOrEqual(
          340 + shieldedBrood.radius * 1.04 + 5.0,
        );

        // Broken-shield #11 emits 0 prow non-flash cue triangles
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, brokenBrood, 270, 340, 1, 'elite');
        expect(s.worldGfx.triangles.filter((t) => t.color === SLAG_AEGIS_NON_FLASH_CUE_HEX)).toHaveLength(0);

        s.hitFlashController.clearTarget(s.getEntityIdKey(shieldedBrood.id));
        s.hitFlashController.clearTarget(s.getEntityIdKey(brokenBrood.id));

        // Direct unit tests for drawCinderBroodShieldHitFlash & drawCinderBroodShieldNonFlashCue:
        // NaN/degenerate/inverted-clipBounds 0-draw guards + WebGL & Canvas2D edge-straddling & OOB clipping parity
        const invalidClip = { minX: 200, maxX: 100, minY: 74, maxY: 820 };
        const guardGfx = new RecordingWebGLGraphics();
        drawCinderBroodShieldHitFlash(guardGfx, Number.NaN, 340, 16, 0.9, clipBounds);
        drawCinderBroodShieldHitFlash(guardGfx, 270, Number.POSITIVE_INFINITY, 16, 0.9, clipBounds);
        drawCinderBroodShieldHitFlash(guardGfx, 270, 340, 0, 0.9, clipBounds);
        drawCinderBroodShieldHitFlash(guardGfx, 270, 340, 16, 0.01, clipBounds);
        drawCinderBroodShieldHitFlash(guardGfx, 270, 340, 16, 0.9, invalidClip);
        drawCinderBroodShieldNonFlashCue(guardGfx, Number.NaN, 340, 16, 0.85, clipBounds);
        drawCinderBroodShieldNonFlashCue(guardGfx, 270, 340, -5, 0.85, clipBounds);
        drawCinderBroodShieldNonFlashCue(guardGfx, 270, 340, 16, 0.01, clipBounds);
        drawCinderBroodShieldNonFlashCue(guardGfx, 270, 340, 16, 0.85, invalidClip);
        expect(guardGfx.triangles).toHaveLength(0);
        expect(guardGfx.fillStyleCallCount).toBe(0);

        const directGfx = new RecordingWebGLGraphics();
        drawCinderBroodShieldHitFlash(directGfx, 270, 340, 16, 0.9, clipBounds);
        expect(directGfx.strokePathCount).toBe(0);
        expect(directGfx.triangles).toHaveLength(8);
        expect(directGfx.triangles.every((t) => t.color === 0xfffdf7)).toBe(true);
        directGfx.clear();
        drawCinderBroodShieldNonFlashCue(directGfx, 270, 340, 16, 0.88, clipBounds);
        expect(directGfx.strokePathCount).toBe(0);
        expect(directGfx.triangles).toHaveLength(16);
        expect(directGfx.triangles.filter((t) => t.color === 0x0d1015)).toHaveLength(8);
        expect(directGfx.triangles.filter((t) => t.color === SLAG_AEGIS_NON_FLASH_CUE_HEX)).toHaveLength(8);

        // Canvas2D clipping parity for both helpers (edge-straddling & OOB)
        const c2dPts: Array<{ x: number; y: number }> = [];
        let c2dStrokes = 0;
        const c2dSpy: AshlingVisualGraphicsLike = {
          fillStyle: () => {},
          lineStyle: () => {},
          fillRect: () => {},
          beginPath: () => {},
          moveTo: (x, y) => {
            c2dPts.push({ x, y });
          },
          lineTo: (x, y) => {
            c2dPts.push({ x, y });
          },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {
            c2dStrokes += 1;
          },
        };
        drawCinderBroodShieldHitFlash(c2dSpy, ROAD_LEFT + 3, DEFENSE_LINE_Y - 12, 16, 0.9, clipBounds);
        drawCinderBroodShieldNonFlashCue(c2dSpy, ROAD_RIGHT - 3, DEFENSE_LINE_Y - 12, 16, 0.88, clipBounds);
        expect(c2dStrokes).toBe(0);
        expect(c2dPts.length).toBeGreaterThan(0);
        for (const pt of c2dPts) {
          expect(pt.x).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(pt.x).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(pt.y).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(pt.y).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
        let c2dOobCalls = 0;
        const c2dOobSpy: AshlingVisualGraphicsLike = {
          fillStyle: () => {
            c2dOobCalls += 1;
          },
          lineStyle: () => {
            c2dOobCalls += 1;
          },
          fillRect: () => {
            c2dOobCalls += 1;
          },
          beginPath: () => {
            c2dOobCalls += 1;
          },
          moveTo: () => {
            c2dOobCalls += 1;
          },
          lineTo: () => {
            c2dOobCalls += 1;
          },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {
            c2dOobCalls += 1;
          },
        };
        drawCinderBroodShieldHitFlash(c2dOobSpy, 270, DEFENSE_LINE_Y + 20, 16, 0.9, clipBounds);
        drawCinderBroodShieldNonFlashCue(c2dOobSpy, 270, DEFENSE_LINE_Y + 20, 16, 0.88, clipBounds);
        expect(c2dOobCalls).toBe(0);

        // B. P1-4b: Breaking #11's 55-HP carapace triggers metallic-violet shatter ring + shards
        s.sim.phase = 'combat';
        s.ashlingShatterPool.reset();
        const breakingBrood = makeBroodEntity(29103, { shield: 55, maxShield: 55, hp: 76, maxHp: 76 });
        s.sim.ashers = [breakingBrood];
        s.capturePreStepAsherSnapshots();
        breakingBrood.shield = 0;
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 12,
            targetId: breakingBrood.id,
            x: breakingBrood.x,
            y: breakingBrood.y,
            damage: 55,
            shieldDamage: 55,
            hpDamage: 0,
            armorMitigated: 0,
            isCrit: false,
            angle: -Math.PI / 2,
          },
        ]);
        s.detectAshlingShieldShatters();
        expect(s.ashlingShatterPool.getActiveCount()).toBe(1);

        // Sweep all 6 flash levels on violet shatter burst: WCAG >= 3.01:1 over 2x #9 aura, strictly monotonic, zero cyan leak
        const shatterLumBySurface: number[][] = FOUR_DARK_ROAD_SURFACES.map(() => []);
        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const bgs = buildRoadAndDoubleAuraBgs(effFlash);
          const expectedEdge =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, effFlash)
              : CINDER_BROOD_SHIELD_STEADY_HEX;
          s.fxGfx.clear();
          s.ashlingShatterPool.draw(s.fxGfx, fOn, fInt, clipBounds);
          expect(s.fxGfx.strokePathCount).toBe(0);
          expect(
            s.fxGfx.triangles.filter((t) => t.color === 0x5ea3cc || t.color === 0x67e8f9),
          ).toHaveLength(0);
          const violetTris = s.fxGfx.triangles.filter((t) => t.color === expectedEdge);
          expect(violetTris.length).toBeGreaterThanOrEqual(40);
          const backingTris = s.fxGfx.triangles.filter((t) => t.color === CINDER_BROOD_SHIELD_BACK_HEX);
          const midTris = s.fxGfx.triangles.filter((t) => t.color === CINDER_BROOD_HULL_FILL_HEX);
          expect(backingTris).toHaveLength(8);
          expect(midTris).toHaveLength(8);
          for (const tri of violetTris) {
            for (const bg of bgs) {
              expect(
                contrastRatioHex(tri.color, tri.alpha, bg),
                `brood shatter f=${effFlash} bg=0x${bg.toString(16)}`,
              ).toBeGreaterThanOrEqual(3.01);
            }
          }
          const shardBevelTri = violetTris[violetTris.length - 1]!;
          for (let si = 0; si < FOUR_DARK_ROAD_SURFACES.length; si += 1) {
            shatterLumBySurface[si]!.push(
              hexRelLum(blendOverBg(shardBevelTri.color, shardBevelTri.alpha, FOUR_DARK_ROAD_SURFACES[si]!)),
            );
          }
        }
        for (const series of shatterLumBySurface) {
          for (let i = 1; i < series.length; i += 1) {
            expect(series[i]!).toBeGreaterThan(series[i - 1]!);
          }
        }

        // B2. [42b3e093 P2-2] Simultaneous slag-aegis (index 0) + cinder-brood (index 1) swap-remove alignment:
        // breaking slag-aegis first swap-moves cinder-brood from index 1 -> 0 in BOTH preShieldedAegisIds & preShieldedAegisVariants;
        // breaking cinder-brood next MUST still emit the metallic-violet 'brood' shatter (zero cyan leak)!
        s.ashlingShatterPool.reset();
        const swapAegis: Asher = {
          ...makeBroodEntity(29110, { x: 210, y: 340 }),
          kind: 'slag-aegis',
          archetype: 'armored',
          radius: 20,
          shield: 100,
          maxShield: 190,
        };
        const swapBrood = makeBroodEntity(29111, { x: 330, y: 340, shield: 55, maxShield: 55 });
        s.sim.ashers = [swapAegis, swapBrood];
        s.capturePreStepAsherSnapshots();
        expect(s.preShieldedAegisCount).toBe(2);
        expect(s.preShieldedAegisIds[0]).toBe(swapAegis.id);
        expect(s.preShieldedAegisVariants[0]).toBe(0);
        expect(s.preShieldedAegisIds[1]).toBe(swapBrood.id);
        expect(s.preShieldedAegisVariants[1]).toBe(1);

        // Break index 0 (slag-aegis) first -> swap-removes index 1 (cinder-brood) into index 0
        swapAegis.shield = 0;
        s.detectAshlingShieldShatters();
        expect(s.ashlingShatterPool.getActiveCount()).toBe(1);
        expect(s.preShieldedAegisCount).toBe(1);
        expect(s.preShieldedAegisIds[0]).toBe(swapBrood.id);
        expect(s.preShieldedAegisVariants[0]).toBe(1);
        s.fxGfx.clear();
        s.ashlingShatterPool.draw(s.fxGfx, true, 1.0, clipBounds);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0x67e8f9).length).toBeGreaterThanOrEqual(40);
        expect(s.fxGfx.triangles.filter((t) => t.color === CINDER_BROOD_SHIELD_FLASH_HEX)).toHaveLength(0);

        // Now break cinder-brood (now seated at index 0) -> MUST emit violet 'brood' shatter!
        s.ashlingShatterPool.reset();
        swapBrood.shield = 0;
        s.detectAshlingShieldShatters();
        expect(s.ashlingShatterPool.getActiveCount()).toBe(1);
        expect(s.preShieldedAegisCount).toBe(0);
        s.fxGfx.clear();
        s.ashlingShatterPool.draw(s.fxGfx, true, 1.0, clipBounds);
        expect(
          s.fxGfx.triangles.filter((t) => t.color === CINDER_BROOD_SHIELD_FLASH_HEX).length,
        ).toBeGreaterThanOrEqual(40);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0x67e8f9)).toHaveLength(0);

        // C. P1-4c + [42b3e093 P2-1]: Violet-matched #11 overhead shield bar (guarded behind isCinderBroodShieldBar)
        const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
        expect(sceneSrc).toMatch(/const broodShieldViolet = isCinderBroodShieldBar\s*\?/);

        const barBrood = makeBroodEntity(29106, { x: 270, y: 340, shield: 55, maxShield: 55 });
        const barLayout = computeAsherBarLayout(barBrood.y, barBrood.radius, false, true, undefined, 12);
        expect(barLayout.visible && barLayout.shY !== null).toBe(true);
        const borderLumBySurface: number[][] = FOUR_DARK_ROAD_SURFACES.map(() => []);
        const fillLumBySurface: number[][] = FOUR_DARK_ROAD_SURFACES.map(() => []);

        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const bgs = buildRoadAndDoubleAuraBgs(effFlash);
          const expectedViolet =
            effFlash > 0
              ? lerpHexLocal(CINDER_BROOD_SHIELD_STEADY_HEX, CINDER_BROOD_SHIELD_FLASH_HEX, effFlash)
              : CINDER_BROOD_SHIELD_STEADY_HEX;
          s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, barBrood, barBrood.x, barBrood.y, 1, 'elite');
          expect(s.worldGfx.strokePathCount).toBe(0);

          expect(
            s.worldGfx.rects.filter(
              (rc) => rc.color === 0x38bdf8 || rc.color === 0x5ea3cc || rc.color === 0x7dd3fc,
            ),
          ).toHaveLength(0);

          const rimRect = s.worldGfx.rects.find(
            (rc) => Math.abs(rc.y - (barLayout.shY! - 1)) < 0.05 && Math.abs(rc.h - 6) < 0.05 && rc.w >= 36,
          );
          const troughRect = s.worldGfx.rects.find(
            (rc) =>
              Math.abs(rc.y - barLayout.shY!) < 0.05 &&
              Math.abs(rc.h - 4) < 0.05 &&
              rc.color === CINDER_BROOD_SHIELD_BACK_HEX,
          );
          const fillRect = s.worldGfx.rects.find(
            (rc) =>
              Math.abs(rc.y - barLayout.shY!) < 0.05 &&
              Math.abs(rc.h - 4) < 0.05 &&
              rc.color === expectedViolet,
          );
          expect(rimRect, `#11 violet shield border @ f=${effFlash}`).toBeDefined();
          expect(troughRect, `#11 violet shield trough @ f=${effFlash}`).toBeDefined();
          expect(fillRect, `#11 violet shield fill @ f=${effFlash}`).toBeDefined();
          expect(rimRect!.color).toBe(expectedViolet);
          expect(rimRect!.alpha).toBeCloseTo(0.88 + 0.12 * effFlash, 5);
          expect(fillRect!.alpha).toBeCloseTo(1, 5);

          for (const bg of bgs) {
            expect(
              contrastRatioHex(rimRect!.color, rimRect!.alpha, bg),
              `#11 shield border f=${effFlash} bg=0x${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.01);
            expect(
              contrastRatioHex(fillRect!.color, fillRect!.alpha, bg),
              `#11 shield fill f=${effFlash} bg=0x${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.01);
          }
          expect(contrastRatioHex(fillRect!.color, fillRect!.alpha, CINDER_BROOD_SHIELD_BACK_HEX)).toBeGreaterThanOrEqual(
            3.01,
          );
          for (let si = 0; si < FOUR_DARK_ROAD_SURFACES.length; si += 1) {
            borderLumBySurface[si]!.push(
              hexRelLum(blendOverBg(rimRect!.color, rimRect!.alpha, FOUR_DARK_ROAD_SURFACES[si]!)),
            );
            fillLumBySurface[si]!.push(
              hexRelLum(blendOverBg(fillRect!.color, fillRect!.alpha, FOUR_DARK_ROAD_SURFACES[si]!)),
            );
          }
        }
        for (const seriesBySurface of [borderLumBySurface, fillLumBySurface]) {
          for (const series of seriesBySurface) {
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('29.2 [P1-4d/P1-5 + 42b3e093 P1-1/P1-2] Splitter rupture clears Flash-OFF WCAG >= 3.01:1, handles consecutive-tick identical-(x,y) kills in both orders + 13-burst full-pool wraparound, preserves live #11 amber color across enterUpgradePhase, and prunes stale metadata on expiry/startNewRun/shutdown', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.fxGfx = new RecordingWebGLGraphics();
        s.sim.phase = 'combat';
        s.sim.cardMods.splitterExtraOffspring = 1;

        const triggerKillRupture = (
          kind: 'fissure-husk' | 'cinder-brood',
          id: number,
          x: number,
          y: number,
          a11y: AccessibilitySettings,
          tickOverride?: number,
        ) => {
          s.accessibility = a11y;
          if (tickOverride !== undefined) {
            s.sim.tick = tickOverride;
          }
          const unit: Asher =
            kind === 'cinder-brood'
              ? makeBroodEntity(id, { x, y, shield: 0 })
              : {
                  ...makeBroodEntity(id, {
                    x,
                    y,
                    kind: 'fissure-husk',
                    name: '裂囊灰母',
                    shield: 0,
                    maxShield: 0,
                    splitIntoId: 'ash-mite',
                    splitCount: 3,
                  }),
                };
          s.sim.ashers = [unit];
          s.capturePreStepAsherSnapshots();
          s.consumeSimEvents([
            {
              type: 'kill',
              tick: tickOverride ?? 50 + id,
              targetId: id,
              kind,
              x,
              y,
              radius: 16,
              angle: -Math.PI / 2,
              overkillDamage: 5,
              isCrit: false,
              isBoss: false,
              isSplit: true,
              reward: 20,
            },
          ]);
        };

        // 1. 6-level WCAG >= 3.01:1 & strict monotonicity for BOTH fissure-husk and cinder-brood (splitCount === 3)
        for (const kind of ['fissure-husk', 'cinder-brood'] as const) {
          const ringLumsBySurface: number[][] = FOUR_DARK_ROAD_SURFACES.map(() => []);
          const filLumsBySurface: number[][] = FOUR_DARK_ROAD_SURFACES.map(() => []);

          for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
            const effFlash = fOn ? fInt : 0;
            const a11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
            s.hordeSpecialFx.reset();
            triggerKillRupture(kind, 29200 + Math.round(effFlash * 100), 270, 340, a11y);
            expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(1);
            expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.splitCount).toBe(3);

            s.fxGfx.clear();
            s.drawHordeSpecialFx(s.fxGfx, effFlash > 0);
            expect(s.fxGfx.strokePathCount).toBe(0);

            const primaryTris = s.fxGfx.triangles.filter((t) => t.alpha >= 0.55);
            const coreTris = s.fxGfx.triangles.filter((t) => t.alpha < 0.55);
            expect(primaryTris).toHaveLength(34);
            expect(coreTris).toHaveLength(effFlash > 0 ? 6 : 0);
            for (const ct of coreTris) {
              expect(ct.alpha).toBeLessThanOrEqual(0.55 + 1e-6);
            }

            const ringTris = primaryTris.slice(0, 28);
            const filTris = primaryTris.slice(28, 34);
            const expectedRingColor = effFlash > 0 ? 0xf0abfc : 0xccb2e6;
            const expectedFilColor =
              kind === 'cinder-brood'
                ? effFlash > 0
                  ? lerpHexLocal(0xd99226, 0xfba83c, effFlash)
                  : 0xd99226
                : effFlash > 0
                  ? 0xf0abfc
                  : 0xccb2e6;
            expect(ringTris.every((t) => t.color === expectedRingColor)).toBe(true);
            expect(filTris.every((t) => t.color === expectedFilColor)).toBe(true);
            if (effFlash > 0) {
              expect(coreTris.every((t) => t.color === expectedFilColor)).toBe(true);
            }

            const bgs = buildRoadAndDoubleAuraBgs(effFlash);
            for (const tri of primaryTris) {
              for (const bg of bgs) {
                expect(
                  contrastRatioHex(tri.color, tri.alpha, bg),
                  `splitter rupture kind=${kind} f=${effFlash} col=0x${tri.color.toString(16)} a=${tri.alpha.toFixed(3)} bg=0x${bg.toString(16)}`,
                ).toBeGreaterThanOrEqual(3.01);
              }
            }
            for (let si = 0; si < FOUR_DARK_ROAD_SURFACES.length; si += 1) {
              const surf = FOUR_DARK_ROAD_SURFACES[si]!;
              ringLumsBySurface[si]!.push(hexRelLum(blendOverBg(ringTris[0]!.color, ringTris[0]!.alpha, surf)));
              filLumsBySurface[si]!.push(hexRelLum(blendOverBg(filTris[0]!.color, filTris[0]!.alpha, surf)));
            }
          }

          for (const seriesBySurface of [ringLumsBySurface, filLumsBySurface]) {
            for (const series of seriesBySurface) {
              for (let i = 1; i < series.length; i += 1) {
                expect(series[i]!).toBeGreaterThan(series[i - 1]!);
              }
            }
          }
        }

        const fullFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        // Exclude bright core disk tris (alpha <= 0.54 when bright, 0 tris when !bright throttled at alpha <= 0.22);
        // R40-E unified SPLIT_POD ring & filament hues (0xf0abfc bright / 0xccb2e6 !bright), so each active burst contributes 28 violet ring tris.
        const isSplitPrimaryTri = (t: { alpha: number }) => t.alpha >= 0.55 || t.alpha <= 0.35;
        const isVioletSplitColor = (c: number) => c === 0xf0abfc || c === 0xccb2e6;

        // 2. [42b3e093 P1-1] Consecutive ticks (sim.tick = 100, 101) at IDENTICAL (x, y) without intervening hordeSpecialFx.update()
        //    in BOTH orders: (a) fissure-husk -> cinder-brood, and (b) cinder-brood -> fissure-husk!
        //    Note: R41-D1/R49-D3 omits filaments on !bright throttled splits (single 28-tri ring); we verify that first,
        //    then lift bright=true across the active pool to verify exact per-slot amber vs violet filament tagging!
        const liftAllActiveSplitsBright = (): void => {
          for (const sp of s.hordeSpecialFx.getActiveSplitsView()) {
            const mutSp = sp as unknown as { bright?: boolean; alpha: number };
            mutSp.bright = true;
            if (mutSp.alpha < 0.55) {
              mutSp.alpha = 0.96;
            }
          }
        };
        for (const [firstKind, secondKind] of [
          ['fissure-husk', 'cinder-brood'],
          ['cinder-brood', 'fissure-husk'],
        ] as const) {
          s.startNewRun(29210);
          s.sim.phase = 'combat';
          s.sim.cardMods.splitterExtraOffspring = 1;
          triggerKillRupture(firstKind, 29221, 270, 340, fullFlash, 100);
          triggerKillRupture(secondKind, 29222, 270, 340, fullFlash, 101);
          expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(2);
          liftAllActiveSplitsBright();
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          const amberFil = s.fxGfx.triangles.filter((t) => t.color === 0xfba83c && isSplitPrimaryTri(t));
          const violetPrimary = s.fxGfx.triangles.filter(
            (t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t),
          );
          expect(amberFil, `order ${firstKind}->${secondKind} amber`).toHaveLength(6);
          expect(violetPrimary.length - 2 * 28, `order ${firstKind}->${secondKind} violet`).toBe(6);
        }

        // 3. [42b3e093 P1-1] 13-burst (MAX_SPLIT_POD_BURSTS + 1) full-pool wraparound:
        //    (a) All 12 bursts at progress===0 (all fissure-husk), then 13th burst (cinder-brood) evicts oldest slot 0 -> receives amber tag!
        s.startNewRun(29230);
        s.sim.phase = 'combat';
        s.sim.cardMods.splitterExtraOffspring = 1;
        for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
          triggerKillRupture('fissure-husk', 29240 + i, 180 + i * 15, 340, fullFlash, 200 + i);
        }
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(MAX_SPLIT_POD_BURSTS);
        triggerKillRupture('cinder-brood', 29299, 270, 340, fullFlash, 200 + MAX_SPLIT_POD_BURSTS);
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(MAX_SPLIT_POD_BURSTS);
        liftAllActiveSplitsBright();
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(
          s.fxGfx.triangles.filter((t) => t.color === 0xfba83c && isSplitPrimaryTri(t)),
        ).toHaveLength(6);
        expect(
          s.fxGfx.triangles.filter((t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t)).length -
            MAX_SPLIT_POD_BURSTS * 28,
        ).toBe((MAX_SPLIT_POD_BURSTS - 1) * 6);

        //    (b) Aged wraparound: 1st burst is cinder-brood, aged 40ms (progress > 0), then 11 fissure-husk at progress=0,
        //        then 13th burst is fissure-husk -> evicts aged slot 0 and clears its brood tag!
        s.startNewRun(29231);
        s.sim.phase = 'combat';
        s.sim.cardMods.splitterExtraOffspring = 1;
        triggerKillRupture('cinder-brood', 29300, 270, 340, fullFlash, 300);
        s.hordeSpecialFx.update(40, fullFlash);
        for (let i = 1; i < MAX_SPLIT_POD_BURSTS; i += 1) {
          triggerKillRupture('fissure-husk', 29300 + i, 180 + i * 15, 340, fullFlash, 300 + i);
        }
        triggerKillRupture('fissure-husk', 29350, 270, 340, fullFlash, 300 + MAX_SPLIT_POD_BURSTS);
        liftAllActiveSplitsBright();
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0xfba83c)).toHaveLength(0);
        expect(
          s.fxGfx.triangles.filter((t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t)).length -
            MAX_SPLIT_POD_BURSTS * 28,
        ).toBe(MAX_SPLIT_POD_BURSTS * 6);

        //    (c) [715d50e4 P1-1] 53-bit Float64Array seq + untagged direct rupture tie-breaker guard:
        //        11 tagged fissure-husk ruptures + 1 direct untagged rupture at (400, 500, splitCount=3)
        //        + 13th triggerTaggedSplitterRupture(270, 340, 16, 2, true) eviction ->
        //        ONLY (270, 340) #11 gets amber-ember, while untagged (400, 500) stays violet!
        expect(s.splitBurstMetaSeq).toBeInstanceOf(Float64Array);
        s.startNewRun(29232);
        s.sim.phase = 'combat';
        s.sim.cardMods.splitterExtraOffspring = 1;
        for (let i = 0; i < MAX_SPLIT_POD_BURSTS - 1; i += 1) {
          triggerKillRupture('fissure-husk', 29360 + i, 120 + i * 14, 240, fullFlash, 360 + i);
        }
        s.hordeSpecialFx.triggerSplitterRupture(400, 500, 14, fullFlash, 3);
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(MAX_SPLIT_POD_BURSTS);
        s.accessibility = fullFlash;
        s.triggerTaggedSplitterRupture(270, 340, 16, 2, true);
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(MAX_SPLIT_POD_BURSTS);
        liftAllActiveSplitsBright();
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const mixedAmberAll = s.fxGfx.triangles.filter((t) => t.color === 0xfba83c);
        const mixedAmberFil = mixedAmberAll.filter((t) => isSplitPrimaryTri(t));
        const mixedVioletPrimary = s.fxGfx.triangles.filter(
          (t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t),
        );
        expect(mixedAmberFil).toHaveLength(4); // single 2-way #11 rupture -> 2 filaments * 2 tris
        expect(mixedVioletPrimary.length - MAX_SPLIT_POD_BURSTS * 28).toBe(
          (MAX_SPLIT_POD_BURSTS - 1) * 6,
        ); // 11 remaining 3-way violet bursts
        for (const t of mixedAmberAll) {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          expect(Math.hypot(cx - 270, cy - 340)).toBeLessThan(60);
          expect(Math.hypot(cx - 400, cy - 500)).toBeGreaterThan(80);
        }
        const untaggedVioletAt400 = mixedVioletPrimary.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 400, cy - 500) < 60;
        });
        expect(untaggedVioletAt400).toHaveLength(28 + 6);

        // 4. [42b3e093 P1-2] pruneInactiveSplitBurstMeta lifecycle:
        //    (a) Live #11 rupture retains amber-ember color while active across partial updateVisualEffects(40ms),
        //        and enterUpgradePhase resets hordeSpecialFx AND prunes splitBurstMeta so subsequent direct rupture stays violet!
        s.startNewRun(29260);
        s.sim.phase = 'combat';
        s.sim.cardMods.splitterExtraOffspring = 1;
        triggerKillRupture('cinder-brood', 29261, 210, 340, fullFlash, 400);
        s.updateVisualEffects(40, 40, 0);
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(1);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(
          s.fxGfx.triangles.filter((t) => t.color === 0xfba83c && isSplitPrimaryTri(t)),
        ).toHaveLength(6);
        expect(
          s.fxGfx.triangles.filter((t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t)).length - 28,
        ).toBe(0);

        s.enterUpgradePhase();
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(0);
        s.accessibility = fullFlash;
        s.hordeSpecialFx.triggerSplitterRupture(210, 340, 16, fullFlash, 3);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0xfba83c)).toHaveLength(0);
        expect(
          s.fxGfx.triangles.filter((t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t)).length - 28,
        ).toBe(6);

        //    (b) After expiry via updateVisualEffects (splits.length === 0), stale metadata is pruned so direct rupture at exact (210, 340) stays violet!
        s.startNewRun(29265);
        s.sim.phase = 'combat';
        s.sim.cardMods.splitterExtraOffspring = 1;
        triggerKillRupture('cinder-brood', 29266, 210, 340, fullFlash, 405);
        s.updateVisualEffects(400, 400, 0);
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(0);
        s.accessibility = fullFlash;
        s.hordeSpecialFx.triggerSplitterRupture(210, 340, 16, fullFlash, 3);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0xfba83c)).toHaveLength(0);
        expect(
          s.fxGfx.triangles.filter((t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t)).length - 28,
        ).toBe(6);

        //    (c) startNewRun & shutdown also clear metadata unconditionally so direct rupture at same (210, 340) stays violet
        triggerKillRupture('cinder-brood', 29262, 210, 340, fullFlash, 410);
        s.startNewRun(29269);
        s.accessibility = fullFlash;
        s.hordeSpecialFx.triggerSplitterRupture(210, 340, 16, fullFlash, 3);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles.filter((t) => t.color === 0xfba83c)).toHaveLength(0);
        expect(
          s.fxGfx.triangles.filter((t) => isVioletSplitColor(t.color) && isSplitPrimaryTri(t)).length - 28,
        ).toBe(6);

        // 5. Defense-line clipping parity: y >= DEFENSE_LINE_Y un-shears below 820 (<= 906), y < DEFENSE_LINE_Y clips <= 820
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSplitterRupture(270, DEFENSE_LINE_Y, 16, fullFlash, 2);
        s.hordeSpecialFx.update(90, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const lineMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(lineMaxY).toBeGreaterThan(DEFENSE_LINE_Y + 8);
        expect(lineMaxY).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y + 1e-6);

        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSplitterRupture(270, DEFENSE_LINE_Y - 8, 16, fullFlash, 2);
        s.hordeSpecialFx.update(90, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeLessThanOrEqual(
          DEFENSE_LINE_Y + 1e-6,
        );
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('29.3 [P2-8 + Defect 5] drawBarricadeStripFast CINDER_BROOD_PROW_POS_5 fast-path, #11 entry AABB cull (0 fillStyle OOB), Pass-2 offscreen cull (zero straddling clip), and O(1) preShieldedAegisIds append + 2x growth lockstep', () => {
      const clipBounds = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };
      const shieldedSnap = { kind: 'cinder-brood', shield: 55, maxShield: 55 };

      // 1. Source contract: drawBarricadeStripFast explicitly handles CINDER_BROOD_PROW_POS_5 in BOTH WebGL & Canvas2D fast-paths
      const visualsSrc = readFileSync(resolve(process.cwd(), 'src/render/ashlingVisuals.ts'), 'utf8');
      const stripStart = visualsSrc.indexOf('function drawBarricadeStripFast(');
      const stripEnd = visualsSrc.indexOf('function drawRingFast(', stripStart);
      expect(stripStart).toBeGreaterThan(0);
      expect(stripEnd).toBeGreaterThan(stripStart);
      const stripBody = visualsSrc.slice(stripStart, stripEnd);
      const broodFastMatches = stripBody.match(/posTable === CINDER_BROOD_PROW_POS_5/g) ?? [];
      expect(broodFastMatches.length).toBeGreaterThanOrEqual(2);

      // 2. Mid-road WebGL fast-path: exact 16 prow shield triangles (8 backing + 8 bevel), total 28 tris
      const midGfx = new RecordingWebGLGraphics();
      drawCinderBroodDetailOverlay(midGfx, shieldedSnap, 270, 360, 16, 0, 2, true, 1, 156, clipBounds);
      expect(midGfx.strokePathCount).toBe(0);
      const midProwTris = midGfx.triangles.filter(
        (t) => t.color === CINDER_BROOD_SHIELD_BACK_HEX || t.color === CINDER_BROOD_SHIELD_FLASH_HEX,
      );
      expect(midProwTris).toHaveLength(16);
      expect(midGfx.triangles).toHaveLength(28);

      // 3. OOB prow fast-reject: at cy = DEFENSE_LINE_Y + 4 (r=16), hull top intersects highway while prow strip fast-rejects
      const oobProwGfx = new RecordingWebGLGraphics();
      drawCinderBroodDetailOverlay(
        oobProwGfx,
        shieldedSnap,
        270,
        DEFENSE_LINE_Y + 4,
        16,
        0,
        2,
        true,
        1,
        156,
        clipBounds,
      );
      expect(oobProwGfx.strokePathCount).toBe(0);
      expect(
        oobProwGfx.triangles.filter(
          (t) => t.color === CINDER_BROOD_SHIELD_BACK_HEX || t.color === CINDER_BROOD_SHIELD_FLASH_HEX,
        ),
      ).toHaveLength(0);
      expect(oobProwGfx.fillStyleCallCount).toBeLessThan(midGfx.fillStyleCallCount - 1);

      // 4. Edge-straddling on ALL 4 highway boundaries strictly clips EVERY vertex on BOTH WebGL & Canvas2D
      const edgeCases: ReadonlyArray<readonly [string, number, number, number]> = [
        ['left guardrail', ROAD_LEFT + 4, 360, 16],
        ['right guardrail', ROAD_RIGHT - 4, 360, 16],
        ['top edge r=24 vertex-0 boundary', 270, TOP_ENGAGE_Y - 24 * 0.44 + 0.5, 24],
        ['bottom defense wall', 270, DEFENSE_LINE_Y - 12, 16],
      ];
      for (const [label, cx, cy, r] of edgeCases) {
        const wGfx = new RecordingWebGLGraphics();
        drawCinderBroodDetailOverlay(wGfx, shieldedSnap, cx, cy, r, 0, 2, true, 1, 156, clipBounds);
        expect(wGfx.strokePathCount, `WebGL ${label}`).toBe(0);
        expect(wGfx.triangles.length, `WebGL ${label} emits clipped tris`).toBeGreaterThan(0);
        for (const t of wGfx.triangles) {
          for (const vx of [t.x0, t.x1, t.x2]) {
            expect(vx, `WebGL ${label} vx=${vx}`).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
            expect(vx, `WebGL ${label} vx=${vx}`).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          }
          for (const vy of [t.y0, t.y1, t.y2]) {
            expect(vy, `WebGL ${label} vy=${vy}`).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
            expect(vy, `WebGL ${label} vy=${vy}`).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
          }
        }

        const c2dVerts: Array<{ x: number; y: number }> = [];
        let c2dStrokeCount = 0;
        const c2dGfx: AshlingVisualGraphicsLike = {
          fillStyle: () => {},
          lineStyle: () => {},
          fillRect: () => {},
          beginPath: () => {},
          moveTo: (x, y) => {
            c2dVerts.push({ x, y });
          },
          lineTo: (x, y) => {
            c2dVerts.push({ x, y });
          },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {
            c2dStrokeCount += 1;
          },
        };
        drawCinderBroodDetailOverlay(c2dGfx, shieldedSnap, cx, cy, r, 0, 2, true, 1, 156, clipBounds);
        expect(c2dStrokeCount, `Canvas2D ${label}`).toBe(0);
        expect(c2dVerts.length, `Canvas2D ${label} emits clipped verts`).toBeGreaterThan(0);
        for (const v of c2dVerts) {
          expect(v.x, `Canvas2D ${label} vx=${v.x}`).toBeGreaterThanOrEqual(clipBounds.minX - 1e-6);
          expect(v.x, `Canvas2D ${label} vx=${v.x}`).toBeLessThanOrEqual(clipBounds.maxX + 1e-6);
          expect(v.y, `Canvas2D ${label} vy=${v.y}`).toBeGreaterThanOrEqual(clipBounds.minY - 1e-6);
          expect(v.y, `Canvas2D ${label} vy=${v.y}`).toBeLessThanOrEqual(clipBounds.maxY + 1e-6);
        }
      }

      // 5. Completely OOB emits 0 draws AND 0 fillStyle calls (proves entry AABB early-return) on BOTH WebGL & Canvas2D
      for (const [ox, oy] of [
        [ROAD_LEFT - 40, 360],
        [ROAD_RIGHT + 40, 360],
        [270, TOP_ENGAGE_Y - 40],
        [270, DEFENSE_LINE_Y + 40],
      ] as const) {
        const wOob = new RecordingWebGLGraphics();
        drawCinderBroodDetailOverlay(wOob, shieldedSnap, ox, oy, 16, 0, 2, true, 1, 156, clipBounds);
        expect(wOob.triangles).toHaveLength(0);
        expect(wOob.rects).toHaveLength(0);
        expect(wOob.fillStyleCallCount).toBe(0);
        let c2dCalls = 0;
        const c2dOob: AshlingVisualGraphicsLike = {
          fillStyle: () => {
            c2dCalls += 1;
          },
          lineStyle: () => {
            c2dCalls += 1;
          },
          fillRect: () => {
            c2dCalls += 1;
          },
          beginPath: () => {
            c2dCalls += 1;
          },
          moveTo: () => {
            c2dCalls += 1;
          },
          lineTo: () => {
            c2dCalls += 1;
          },
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {
            c2dCalls += 1;
          },
        };
        drawCinderBroodDetailOverlay(c2dOob, shieldedSnap, ox, oy, 16, 0, 2, true, 1, 156, clipBounds);
        expect(c2dCalls).toBe(0);
      }

      // 6. [Defect 5] Pass-2 offscreen cull & O(1) preShieldedAegisIds append + 2x growth lockstep
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();
        s.sim.phase = 'combat';

        // Baseline renderWorld with 0 ashers
        const countSmallBarRects = (): number =>
          s.worldGfx.rects.filter((rc) => rc.h <= 6 && rc.w >= 20 && rc.w <= 64).length;
        s.sim.ashers = [];
        s.worldGfx.clear();
        s.renderWorld(1);
        const baselineTriCount = s.worldGfx.triangles.length;
        const baselineBarRectCount = countSmallBarRects();

        // Place 5 distinct non-boss species strictly above Pass-2 cull threshold (drawY + r*1.55 + 16 <= TOP_ENGAGE_Y)
        const drawAsherSpy = vi.spyOn(s, 'drawAsher');
        const offscreenAshers: Asher[] = [
          makeBroodEntity(29311, { x: 200, y: TOP_ENGAGE_Y - 16 * 1.55 - 18, radius: 16 }),
          {
            ...makeBroodEntity(29312, { x: 240, y: TOP_ENGAGE_Y - 20 * 1.55 - 18, radius: 20 }),
            kind: 'slag-aegis',
            archetype: 'armored',
            shield: 190,
            maxShield: 190,
          },
          {
            ...makeBroodEntity(29313, { x: 280, y: TOP_ENGAGE_Y - 14 * 1.55 - 18, radius: 14 }),
            kind: 'scorch-hexer',
            archetype: 'spitter',
            shield: 0,
            maxShield: 0,
            stopRange: 405,
            rangedCooldownTicks: 5,
          },
          {
            ...makeBroodEntity(29314, { x: 320, y: TOP_ENGAGE_Y - 19 * 1.55 - 18, radius: 19 }),
            kind: 'ash-warder',
            archetype: 'armored',
            shield: 80,
            maxShield: 80,
          },
          {
            ...makeBroodEntity(29315, { x: 360, y: TOP_ENGAGE_Y - 18 * 1.55 - 18, radius: 18 }),
            kind: 'kiln-ram',
            archetype: 'armored',
            shield: 0,
            maxShield: 0,
            enraged: true,
          },
        ];
        s.sim.ashers = offscreenAshers;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(drawAsherSpy).toHaveBeenCalledTimes(0);
        expect(countSmallBarRects()).toBe(baselineBarRectCount);

        // Straddling #11 cinder-brood (including inside the [10, 16) flipped-bar/ring margin) & #7 slag-aegis MUST still draw cleanly!
        s.sim.ashers = [
          makeBroodEntity(29321, { x: 220, y: TOP_ENGAGE_Y - 14, radius: 16 }),
          {
            ...makeBroodEntity(29322, { x: 320, y: TOP_ENGAGE_Y - 18, radius: 20 }),
            kind: 'slag-aegis',
            archetype: 'armored',
            shield: 190,
            maxShield: 190,
          },
          makeBroodEntity(29323, { x: 270, y: TOP_ENGAGE_Y - 16 * 1.55 - 12, radius: 16 }),
        ];
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(drawAsherSpy).toHaveBeenCalledTimes(3);
        expect(s.worldGfx.triangles.length).toBeGreaterThan(baselineTriCount + 10);
        drawAsherSpy.mockRestore();

        // O(1) append in capturePreStepAsherSnapshots with 80 mixed shielded #7/#11 (exceeds initial capacity 64 -> grows to 128 in lockstep)
        const manyShielded: Asher[] = [];
        for (let i = 0; i < 80; i += 1) {
          const isBrood = i % 2 === 1;
          manyShielded.push(
            isBrood
              ? makeBroodEntity(29400 + i, { x: 270, y: 300, shield: 55, maxShield: 55 })
              : {
                  ...makeBroodEntity(29400 + i, { x: 270, y: 300 }),
                  kind: 'slag-aegis',
                  archetype: 'armored',
                  radius: 20,
                  shield: 190,
                  maxShield: 190,
                },
          );
        }
        s.sim.ashers = manyShielded;
        s.capturePreStepAsherSnapshots();
        expect(s.preShieldedAegisCount).toBe(80);
        expect(s.preShieldedAegisIds.length).toBeGreaterThanOrEqual(128);
        expect(s.preShieldedAegisVariants.length).toBe(s.preShieldedAegisIds.length);
        for (let i = 0; i < 80; i += 1) {
          expect(s.preShieldedAegisIds[i]).toBe(29400 + i);
          expect(s.preShieldedAegisVariants[i]).toBe(i % 2 === 1 ? 1 : 0);
        }
        // Direct recordPreShieldedAegisId (default skipDedupe=false) still deduplicates existing IDs
        s.recordPreShieldedAegisId(29400, 0);
        expect(s.preShieldedAegisCount).toBe(80);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('29.4 [@tide-core R46-D2] drawHordeSpecialFx bolt.bright forward gate keeps bright:false heat bolts un-boosted (DeltaL < 0.09, zero Flash-OFF inversion, no diamond dark backing) while preserving bright:true/undefined parity', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.fxGfx = new RecordingWebGLGraphics();
        const fullFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const offFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };

        // Generate a real heat bolt snapshot at impact stage via hordeSpecialFx, then clone with bright: false
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 420, 270, DEFENSE_LINE_Y, fullFlash, 'heat');
        s.hordeSpecialFx.update(180, fullFlash);
        const liveBolts = s.hordeSpecialFx.getActiveSpitsView();
        expect(liveBolts).toHaveLength(1);
        const baseBolt = liveBolts[0]!;

        const throttledAlpha = 0.24;
        const nonZeroCoreAlpha = Math.max(0.6, baseBolt.coreAlpha);
        expect(baseBolt.coreColor).toBe(0xfef08a);
        const dimmedBolt = {
          ...baseBolt,
          bright: false as const,
          muzzleAlpha: throttledAlpha,
          trailAlpha: throttledAlpha,
          impactAlpha: throttledAlpha,
          coreAlpha: nonZeroCoreAlpha,
          travelProgress: 0.92,
        };
        const brightBolt = {
          ...baseBolt,
          bright: true as const,
          muzzleAlpha: throttledAlpha,
          trailAlpha: throttledAlpha,
          impactAlpha: throttledAlpha,
          coreAlpha: nonZeroCoreAlpha,
          travelProgress: 0.92,
        };
        const undefBrightBolt = {
          ...baseBolt,
          muzzleAlpha: throttledAlpha,
          trailAlpha: throttledAlpha,
          impactAlpha: throttledAlpha,
          coreAlpha: nonZeroCoreAlpha,
          travelProgress: 0.92,
        };

        const origGetActiveSpits = s.hordeSpecialFx.getActiveSpitsView.bind(s.hordeSpecialFx);
        try {
          // 1. bright: false across Flash-OFF and Flash-ON (even with non-zero coreAlpha >= 0.6):
          //    raw throttled alpha (no boostHeatBoltAlpha), zero bolt.coreColor (0xfef08a) trail/head/diamond leak,
          //    no 0x0d1015 diamond backing, diamond drawn in drawBoltColor, DeltaL < 0.09, strictly monotonic!
          s.hordeSpecialFx.getActiveSpitsView = () => [dimmedBolt];

          s.accessibility = offFlash;
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, false);
          expect(s.fxGfx.strokePathCount).toBe(0);
          const dimOffColorTris = s.fxGfx.triangles.filter((t) => t.color !== 0x0d1015);
          const dimOffBackTris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
          expect(dimOffColorTris.length).toBeGreaterThan(0);
          expect(dimOffColorTris.every((t) => t.color === 0xd99226)).toBe(true);
          expect(dimOffColorTris.every((t) => Math.abs(t.alpha - throttledAlpha) < 1e-6)).toBe(true);
          // Zero 0xeab34c bright-diamond Flash-OFF color or 0xfef08a bright core on throttled bolts
          expect(dimOffColorTris.some((t) => t.color === 0xeab34c || t.color === baseBolt.coreColor)).toBe(false);

          s.accessibility = fullFlash;
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          expect(s.fxGfx.strokePathCount).toBe(0);
          const dimOnColorTris = s.fxGfx.triangles.filter((t) => t.color !== 0x0d1015);
          expect(dimOnColorTris.length).toBe(dimOffColorTris.length);
          expect(dimOnColorTris.some((t) => t.color === baseBolt.coreColor)).toBe(false);
          expect(dimOnColorTris.every((t) => t.color === 0xfba83c)).toBe(true);
          expect(dimOnColorTris.every((t) => Math.abs(t.alpha - throttledAlpha) < 1e-6)).toBe(true);

          const bgLum = hexRelLum(ASPHALT_HEX);
          const dimOffLum = hexRelLum(blendOverBg(dimOffColorTris[0]!.color, dimOffColorTris[0]!.alpha, ASPHALT_HEX));
          const dimOnLum = hexRelLum(blendOverBg(dimOnColorTris[0]!.color, dimOnColorTris[0]!.alpha, ASPHALT_HEX));
          expect(dimOffLum - bgLum).toBeLessThan(0.09);
          expect(dimOnLum - bgLum).toBeLessThan(0.09);
          expect(dimOnLum).toBeGreaterThan(dimOffLum);

          // 2. bright: true restores boosted alpha + 0x0d1015 impact diamond backing (+8 dark backing tris)
          //    + 0xeab34c Flash-OFF diamond + 0xfef08a Flash-ON trail/head/diamond cores
          s.hordeSpecialFx.getActiveSpitsView = () => [brightBolt];
          s.accessibility = offFlash;
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, false);
          const brightOffTris = [...s.fxGfx.triangles];
          const brightOffBackTris = brightOffTris.filter((t) => t.color === 0x0d1015);
          const brightOffDiamondTris = brightOffTris.filter((t) => t.color === 0xeab34c);
          // R44-J3 gates ALL 0x0d1015 dark backings (muzzle/trail/head/impact ring + 8 diamond tris) behind boltBright:
          // dim (!bright) emits 0 dark backing tris, bright restores full 60 dark backing tris (52 + 8 diamond).
          expect(dimOffBackTris).toHaveLength(0);
          expect(brightOffBackTris.length).toBeGreaterThanOrEqual(dimOffBackTris.length + 8);
          expect(brightOffDiamondTris).toHaveLength(8);
          expect(brightOffDiamondTris[0]!.alpha).toBeGreaterThan(throttledAlpha + 0.1);

          s.accessibility = fullFlash;
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          const brightOnTris = [...s.fxGfx.triangles];
          expect(brightOnTris.filter((t) => t.color === baseBolt.coreColor).length).toBeGreaterThanOrEqual(6);

          // 3. bright: undefined matches bright: true with exact triangle-for-triangle parity in Flash-OFF & Flash-ON
          s.hordeSpecialFx.getActiveSpitsView = () => [undefBrightBolt];
          s.accessibility = offFlash;
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, false);
          expect(s.fxGfx.triangles).toEqual(brightOffTris);

          s.accessibility = fullFlash;
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          expect(s.fxGfx.triangles).toEqual(brightOnTris);
        } finally {
          s.hordeSpecialFx.getActiveSpitsView = origGetActiveSpits;
        }
      } finally {
        s.events.emit('shutdown');
      }
    });
  });

describe('32. Post-2241358 Audit (b439fef0): #12 Kiln-Ram Visuals/WCAG/Layout & T8 Metadata Parity', () => {
    const BOTTOM_BAR_TOP_Y = 906;
    const ROAD_LINE_HEX = 0x333845;
    const SIX_FLASH_LEVELS: ReadonlyArray<readonly [boolean, number]> = [
      [false, 0],
      [true, 0.05],
      [true, 0.25],
      [true, 0.5],
      [true, 0.75],
      [true, 1.0],
    ];

    const lerpHexColor = (a: number, b: number, t: number): number => {
      const k = Math.max(0, Math.min(1, t));
      const r8 = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
      const g8 = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
      const b8 = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
      return ((r8 << 16) | (g8 << 8) | b8) >>> 0;
    };

    const buildFourAuditSurfaces = (effFlash: number): readonly [number, number, number, number] => {
      const discHex = effFlash > 0 ? lerpHexColor(0x2ea89a, ASH_WARDER_FLASH_TEAL_HEX, effFlash) : 0x2ea89a;
      const auraAlpha = 0.06 + 0.08 * effFlash;
      const bg1 = blendOverBg(discHex, auraAlpha, ROAD_LINE_HEX);
      const bg2 = blendOverBg(discHex, auraAlpha, bg1);
      return [ASPHALT_HEX, ROAD_LINE_HEX, bg1, bg2];
    };

    const makeKilnRam = (overrides: Partial<Asher> = {}): Asher => ({
      id: 32001,
      kind: 'kiln-ram',
      name: '焦炉撞角',
      archetype: 'crawler',
      x: 270,
      y: 300,
      vx: 0,
      vy: 42.9,
      radius: 18,
      hp: 110,
      maxHp: 260,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0.8,
      speed: 42.9,
      contactDamage: 24,
      reward: 37,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
      enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
      enraged: true,
      ...overrides,
    });

    it('32.1 [Bug 1 · P1 Class 2] Enraged #12 kiln-ram wake chevrons clear WCAG >= 3.01:1 across 6 flash levels x 4 surfaces, smooth 0%->5% ramp (<=25%), Flash-OFF time-invariant, clear HP bar & Bulwark crown, and clip cleanly inside highway', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.worldGfx = new RecordingWebGLGraphics();
        s.fxGfx = new RecordingWebGLGraphics();
        s.hudGfx = new RecordingWebGLGraphics();

        const ram = makeKilnRam({ x: 270, y: 300 });
        const warderEmitter: Asher = {
          id: 32002,
          kind: 'ash-warder',
          name: '灰幕护卫',
          archetype: 'armored',
          x: 270,
          y: 300,
          vx: 0,
          vy: 28,
          speed: 28,
          radius: 20,
          hp: 72,
          maxHp: 72,
          armor: 0,
          shield: 48,
          maxShield: 48,
          hardness: 0.62,
          contactDamage: 6,
          reward: 26,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
          bulwarkAura: { radius: 135, damageReduction: 0.32 },
        };
        s.sim.ashers = [warderEmitter];
        s.renderWorld(1);

        // A. 6 flash levels x 4 surfaces x 3 pulse phases (trough / mid / peak) + Flash-OFF time invariance
        const offSnapshots: Array<{ color: number; alpha: number }> = [];
        for (const timeMs of [0, 143, 428] as const) {
          s.visualTimeMs = timeMs;
          const lumsOnStripe: number[] = [];
          const lumsOnAsphalt: number[] = [];
          for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
            const effFlash = fOn ? fInt : 0;
            s.accessibility = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, ram, 270, 300, 1, 'elite');
            expect(s.worldGfx.strokePathCount).toBe(0);

            // Wake chevrons are the first 8 triangles emitted (2 chevrons x 2 arms x 2 tris), all above cy - 1.05*r
            const wakeTris = s.worldGfx.triangles.slice(0, 8);
            expect(wakeTris).toHaveLength(8);
            const expectedColor = effFlash > 0 ? lerpHexColor(0xe5a432, 0xfde047, effFlash) : 0xe5a432;
            const bgs = buildFourAuditSurfaces(effFlash);

            for (const wt of wakeTris) {
              expect(wt.color).toBe(expectedColor);
              const centroidY = (wt.y0 + wt.y1 + wt.y2) / 3;
              expect(centroidY).toBeLessThan(300 - ram.radius * 1.05);

              // Strict clearance above overhead HP bar [cy - 34.5, cy - 25.5] AND Bulwark crown [cy - 25.0, cy - 20.45]
              const triMaxY = Math.max(wt.y0, wt.y1, wt.y2);
              expect(
                triMaxY,
                `wake triMaxY=${triMaxY.toFixed(3)} must clear HP bar top ${300 - 34.5} at t=${timeMs} f=${effFlash}`,
              ).toBeLessThan(300 - 34.5);
              expect(triMaxY).toBeLessThan(300 - 25.0);

              for (const bg of bgs) {
                expect(
                  contrastRatioHex(wt.color, wt.alpha, bg),
                  `wake WCAG @ t=${timeMs} f=${effFlash} bg=#${bg.toString(16)}`,
                ).toBeGreaterThanOrEqual(3.01);
              }
            }

            if (!fOn) {
              offSnapshots.push({ color: wakeTris[0]!.color, alpha: wakeTris[0]!.alpha });
            }
            lumsOnAsphalt.push(hexRelLum(blendOverBg(wakeTris[0]!.color, wakeTris[0]!.alpha, ASPHALT_HEX)));
            lumsOnStripe.push(hexRelLum(blendOverBg(wakeTris[0]!.color, wakeTris[0]!.alpha, ROAD_LINE_HEX)));
          }

          for (const series of [lumsOnAsphalt, lumsOnStripe]) {
            for (let i = 1; i < series.length; i += 1) {
              expect(series[i]!).toBeGreaterThan(series[i - 1]!);
            }
            const jump = (series[1]! - series[0]!) / (series[5]! - series[0]!);
            expect(jump, `wake 0%->5% jump <= 25% at t=${timeMs}`).toBeLessThanOrEqual(0.25);
          }
        }

        // Flash-OFF strictly time-invariant across t = 0, 143, 428
        expect(offSnapshots).toHaveLength(3);
        expect(offSnapshots[1]).toEqual(offSnapshots[0]);
        expect(offSnapshots[2]).toEqual(offSnapshots[0]);

        // B. Non-finite flashIntensity degrades safely to Flash-OFF steady tone (zero NaN)
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: Number.NaN };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, ram, 270, 300, 1, 'elite');
        const nanWakeTris = s.worldGfx.triangles.slice(0, 8);
        expect(nanWakeTris).toHaveLength(8);
        expect(nanWakeTris[0]!.color).toBe(0xe5a432);
        expect(Number.isFinite(nanWakeTris[0]!.alpha)).toBe(true);
        expect(nanWakeTris[0]!.alpha).toBeCloseTo(0.86, 6);

        // C. Top-border HP-bar flip below (y = 104 < 108) keeps wake chevrons above hull, clears Bulwark crown, and clips cleanly inside WORLD_HIGHWAY_CLIP_BOUNDS
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const topWarder: Asher = { ...warderEmitter, id: 32003, x: 270, y: 104 };
        s.sim.ashers = [topWarder];
        s.renderWorld(1);
        for (const [px, py] of [
          [270, 104],
          [ROAD_LEFT + 4, 104],
          [ROAD_RIGHT - 4, 300],
          [270, TOP_ENGAGE_Y],
        ] as const) {
          const edgeRam = makeKilnRam({ id: 32010, x: px, y: py });
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, edgeRam, px, py, 1, 'elite');
          expect(s.worldGfx.strokePathCount).toBe(0);
          for (const tri of s.worldGfx.triangles) {
            for (const vx of [tri.x0, tri.x1, tri.x2]) {
              expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
              expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            }
            for (const vy of [tri.y0, tri.y1, tri.y2]) {
              expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
              expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
          }
          if (px === 270 && py === 104) {
            const topWakeTris = s.worldGfx.triangles.filter((t) => t.color === 0xfde047 && Math.max(t.y0, t.y1, t.y2) < 104 - 18);
            expect(topWakeTris.length).toBeGreaterThanOrEqual(4);
            for (const wt of topWakeTris) {
              // Strictly clears Bulwark crown top (104 - 25.0 = 79.0)
              expect(Math.max(wt.y0, wt.y1, wt.y2)).toBeLessThan(104 - 25.0);
            }
          }
        }
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('32.2 [Bug 2 · P1 Class 2] Enrage ignition pulse clears WCAG >= 3.01:1 across 6 flash levels x 4 surfaces, smooth 0%->5% ramp (<=25%), monotonic, !bright skips boost & core-flash disk, non-finite flash degrades cleanly, and clips cleanly', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.fxGfx = new RecordingWebGLGraphics();
        const ringLums: number[] = [];
        const sparkLums: number[] = [];

        for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
          const effFlash = fOn ? fInt : 0;
          const a11y: AccessibilitySettings = { ...s.accessibility, flashEnabled: fOn, flashIntensity: fInt };
          s.accessibility = a11y;
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerEnrageIgnition(270, 320, 18, a11y);
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, effFlash > 0);
          expect(s.fxGfx.strokePathCount).toBe(0);

          const expectedRingColor = effFlash > 0 ? lerpHexColor(0xe5a432, 0xfba83c, effFlash) : 0xe5a432;
          const expectedSparkColor = effFlash > 0 ? lerpHexColor(0xd9a838, 0xfde047, effFlash) : 0xd9a838;
          const ringTris = s.fxGfx.triangles.slice(0, 32);
          const sparkTris = s.fxGfx.triangles.slice(32, 40);
          expect(ringTris).toHaveLength(32);
          expect(sparkTris).toHaveLength(8);
          expect(ringTris.every((t) => t.color === expectedRingColor)).toBe(true);
          expect(sparkTris.every((t) => t.color === expectedSparkColor)).toBe(true);
          expect(ringTris[0]!.alpha).toBeGreaterThanOrEqual(0.86);

          const bgs = buildFourAuditSurfaces(effFlash);
          for (const bg of bgs) {
            expect(
              contrastRatioHex(ringTris[0]!.color, ringTris[0]!.alpha, bg),
              `enrage ring WCAG @ f=${effFlash} bg=#${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.01);
            expect(
              contrastRatioHex(sparkTris[0]!.color, sparkTris[0]!.alpha, bg),
              `enrage spark WCAG @ f=${effFlash} bg=#${bg.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.01);
          }

          ringLums.push(hexRelLum(blendOverBg(ringTris[0]!.color, ringTris[0]!.alpha, ROAD_LINE_HEX)));
          sparkLums.push(hexRelLum(blendOverBg(sparkTris[0]!.color, sparkTris[0]!.alpha, ROAD_LINE_HEX)));
        }

        for (let i = 1; i < SIX_FLASH_LEVELS.length; i += 1) {
          expect(ringLums[i]!).toBeGreaterThan(ringLums[i - 1]!);
          expect(sparkLums[i]!).toBeGreaterThan(sparkLums[i - 1]!);
        }
        const ringJump = (ringLums[1]! - ringLums[0]!) / (ringLums[5]! - ringLums[0]!);
        const sparkJump = (sparkLums[1]! - sparkLums[0]!) / (sparkLums[5]! - sparkLums[0]!);
        expect(ringJump, 'enrage ring 0%->5% jump <= 25%').toBeLessThanOrEqual(0.25);
        expect(sparkJump, 'enrage spark 0%->5% jump <= 25%').toBeLessThanOrEqual(0.25);

        // Forward-compatible !bright throttled pulse MUST NOT boost raw pulse.alpha AND MUST suppress core-flash disk
        const fullFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const offFlash: AccessibilitySettings = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
        s.accessibility = fullFlash;
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerEnrageIgnition(270, 320, 18, fullFlash);
        s.hordeSpecialFx.update(120, fullFlash);
        const activePulse = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!;
        const rawAlpha = activePulse.alpha;
        expect(rawAlpha).toBeGreaterThan(0.2);
        expect(rawAlpha).toBeLessThan(0.8);
        expect(activePulse.coreAlpha).toBeGreaterThan(0.01);

        // Default (bright undefined => true): boosted above rawAlpha + emits 6-tri 8-gon core-flash disk (32 + 8 + 6 = 46)
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles).toHaveLength(46);
        expect(s.fxGfx.triangles[0]!.alpha).toBeGreaterThan(rawAlpha + 0.05);

        // Throttled bright=false (R41-D1 / R49-D3): preserves exact rawAlpha without boost AND renders single unbacked outer ring (32 tris, 0 overlapping vents/core disk)
        activePulse.bright = false;
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles).toHaveLength(32);
        expect(s.fxGfx.triangles[0]!.alpha).toBeCloseTo(rawAlpha, 6);

        // Low-alpha throttled !bright pulse (alpha = 0.25): stays delta-L < 0.09 with zero Flash-OFF inversion (L(f=1) > L(f=0))
        activePulse.alpha = 0.25;
        s.accessibility = fullFlash;
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        expect(s.fxGfx.triangles).toHaveLength(32);
        const throttledRingF1 = s.fxGfx.triangles[0]!;
        expect(throttledRingF1.alpha).toBeCloseTo(0.25, 6);

        s.accessibility = offFlash;
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, false);
        expect(s.fxGfx.triangles).toHaveLength(32);
        const throttledRingF0 = s.fxGfx.triangles[0]!;

        for (const bg of [ASPHALT_HEX, ROAD_LINE_HEX] as const) {
          const bgLum = hexRelLum(bg);
          const ringLumF1 = hexRelLum(blendOverBg(throttledRingF1.color, throttledRingF1.alpha, bg));
          const ringLumF0 = hexRelLum(blendOverBg(throttledRingF0.color, throttledRingF0.alpha, bg));
          expect(ringLumF1 - bgLum, `throttled !bright ring delta-L < 0.09 over #${bg.toString(16)}`).toBeLessThan(0.09);
          expect(ringLumF1, `throttled !bright ring L(f=1) > L(f=0) over #${bg.toString(16)}`).toBeGreaterThan(ringLumF0);
        }
        delete activePulse.bright;

        // Non-finite flashIntensity (NaN & +Infinity) with drawHordeSpecialFx(fx, true): steady Flash-OFF colors & zero core-flash disk (40 tris)
        for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY] as const) {
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerEnrageIgnition(270, 320, 18, fullFlash);
          expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!.coreAlpha).toBeGreaterThan(0.01);
          s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: badFlash };
          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, true);
          expect(s.fxGfx.strokePathCount).toBe(0);
          expect(s.fxGfx.triangles).toHaveLength(40);
          expect(s.fxGfx.triangles.slice(0, 32).every((t) => t.color === 0xe5a432)).toBe(true);
          expect(s.fxGfx.triangles.slice(32, 40).every((t) => t.color === 0xd9a838)).toBe(true);
        }

        // Highway vs defense-line clipping parity: y < DEFENSE_LINE_Y stays <= 820, y >= DEFENSE_LINE_Y clips to <= 906
        s.accessibility = fullFlash;
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerEnrageIgnition(270, DEFENSE_LINE_Y - 4, 18, fullFlash);
        s.hordeSpecialFx.update(100, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const highwayMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(highwayMaxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);

        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerEnrageIgnition(270, DEFENSE_LINE_Y, 18, fullFlash);
        s.hordeSpecialFx.update(100, fullFlash);
        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, true);
        const breachMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        expect(breachMaxY).toBeGreaterThan(DEFENSE_LINE_Y + 1);
        expect(breachMaxY).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y + 1e-6);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('32.3 [Bug 3 · P2 Class 2] #12 kiln-ram debut banner (ASHLING_DEBUT_BY_TIDE[13]) border & left bar clear WCAG >= 3.01:1 across #0c0f15/#25282f/#333845 + 1x/2x #9 peak teal aura and stay strictly monotonic across 6 levels', () => {
      const meta = ASHLING_DEBUT_BY_TIDE[13];
      expect(meta).toBeDefined();
      expect(meta!.ashlingId).toBe('kiln-ram');
      expect(meta!.accentHex).toBe(0xfba83c);
      expect(meta!.steadyAccentHex).toBe(0xe5a432);

      const ctrl = new AshlingDebutBannerController();
      expect(
        ctrl.onSpeciesEmerged(
          13,
          [{ kind: 'kiln-ram', hp: 260, y: 200, radius: 18 }],
          ASHLING_DEBUT_CLEAR_Y,
          false,
        ),
      ).toBe(true);
      ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
      const view = ctrl.getViewState();
      expect(view.active).toBe(true);
      expect(view.alpha).toBeCloseTo(1, 6);

      const borderLums: number[] = [];
      const barLums: number[] = [];
      for (const [fOn, fInt] of SIX_FLASH_LEVELS) {
        const g = new RecordingWebGLGraphics();
        drawAshlingDebutBannerPlate(g, view, 540, fOn && fInt > 0, fInt);
        expect(g.strokePathCount).toBe(0);
        // rects: [0]=backdrop, [1]=5px left bar, [2..4]=1.5px top/bottom border & 2px right cap
        expect(g.rects.length).toBeGreaterThanOrEqual(5);
        const leftBar = g.rects[1]!;
        const topBorder = g.rects[2]!;
        expect(leftBar.w).toBe(5);
        expect(topBorder.h).toBe(1.5);

        for (const bg of [0x0c0f15, ...buildFourAuditSurfaces(fOn ? fInt : 0)] as const) {
          expect(
            contrastRatioHex(topBorder.color, topBorder.alpha, bg),
            `debut border WCAG @ f=${fOn ? fInt : 0} bg=#${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(3.01);
          expect(
            contrastRatioHex(leftBar.color, leftBar.alpha, bg),
            `debut bar WCAG @ f=${fOn ? fInt : 0} bg=#${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(3.01);
        }
        borderLums.push(hexRelLum(blendOverBg(topBorder.color, topBorder.alpha, ROAD_LINE_HEX)));
        barLums.push(hexRelLum(blendOverBg(leftBar.color, leftBar.alpha, ROAD_LINE_HEX)));
      }

      for (let i = 1; i < SIX_FLASH_LEVELS.length; i += 1) {
        expect(borderLums[i]!).toBeGreaterThan(borderLums[i - 1]!);
        expect(barLums[i]!).toBeGreaterThan(barLums[i - 1]!);
      }
    });

    it('32.4 [Bug 4 · P2 Class 1] Every EXPANSION_TIDE_REPLACEMENTS rule satisfies Set(introducedIds) === Set(addGroups.map(g => g.ashlingId)), including T8', () => {
      const entries = Object.entries(EXPANSION_TIDE_REPLACEMENTS);
      expect(entries.length).toBeGreaterThanOrEqual(15);

      for (const [tideKey, rule] of entries) {
        const introSet = new Set(rule.introducedIds);
        const addSet = new Set(rule.addGroups.map((g) => g.ashlingId));
        expect(
          [...introSet].sort(),
          `Tide ${tideKey} introducedIds must match addGroups species set`,
        ).toEqual([...addSet].sort());
      }

      expect(EXPANSION_TIDE_REPLACEMENTS[8]!.introducedIds).toEqual([
        'ash-warder',
        'slag-aegis',
        'scorch-hexer',
      ]);
    });

    it('32.5 [Bug 5 · P2 Class 2] swarm_lod #12 kiln-ram HP bar uses belowOffsetPx=10 near top edge, emits 1.5px 0x06080c 50% enrage threshold notch, and suppresses notch on invalid/boundary ratios', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      try {
        s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1.0 };
        const kilnRam80 = makeKilnRam({
          id: 32501,
          x: 270,
          y: 300,
          hp: 208,
          maxHp: 260,
          enraged: false,
        });

        // A. Mid-highway (renderY = 300): WebGL swarm_lod draws 1.5px x 4px 0x06080c @ 0.92 enrage notch at 50%
        const webglGfx = new RecordingWebGLGraphics();
        s.drawAsher(webglGfx, kilnRam80, 270, 300, 150, 'swarm_lod');
        expect(webglGfx.strokePathCount).toBe(0);

        const expectedBarW = Math.max(28, kilnRam80.radius * 2); // 36
        const expectedBarX = 270 - expectedBarW * 0.5; // 252
        const expectedBarY = 300 - kilnRam80.radius - 15; // 267
        const notchRect = webglGfx.rects.find(
          (rc) =>
            rc.color === 0x06080c &&
            Math.abs(rc.w - 1.5) < 1e-6 &&
            Math.abs(rc.h - 4) < 1e-6 &&
            Math.abs(rc.y - expectedBarY) < 1e-6,
        );
        expect(notchRect, 'swarm_lod kiln-ram must emit 1.5px 50% enrage notch rect').toBeDefined();
        expect(notchRect!.x).toBeCloseTo(expectedBarX + expectedBarW * 0.5 - 0.75, 6);
        expect(notchRect!.alpha).toBeCloseTo(0.92, 6);

        // B. Canvas2D fallback swarm_lod also emits the 1.5px enrage notch rect cleanly
        const c2dRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
        let curColor = 0;
        let curAlpha = 1;
        const c2dGfx: AshlingVisualGraphicsLike & { strokeRect: () => void } = {
          fillStyle: (c: number, a = 1) => {
            curColor = c;
            curAlpha = a;
          },
          lineStyle: () => {},
          fillRect: (x, y, w, h) => {
            c2dRects.push({ x, y, w, h, color: curColor, alpha: curAlpha });
          },
          strokeRect: () => {},
          beginPath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          closePath: () => {},
          fillPath: () => {},
          strokePath: () => {},
        };
        s.drawAsher(c2dGfx as unknown as RecordingWebGLGraphics, kilnRam80, 270, 300, 150, 'swarm_lod');
        const c2dNotch = c2dRects.find(
          (rc) =>
            rc.color === 0x06080c &&
            Math.abs(rc.w - 1.5) < 1e-6 &&
            Math.abs(rc.h - 4) < 1e-6 &&
            Math.abs(rc.y - expectedBarY) < 1e-6,
        );
        expect(c2dNotch, 'Canvas2D swarm_lod kiln-ram must emit 1.5px 50% enrage notch rect').toBeDefined();
        expect(c2dNotch!.x).toBeCloseTo(expectedBarX + expectedBarW * 0.5 - 0.75, 6);
        expect(c2dNotch!.alpha).toBeCloseTo(0.92, 6);

        // C. Near top edge (renderY = 95, kilnRam.y = 150 >= SWARM_LOD_HP_BAR_MIN_Y): flips below with belowOffsetPx = 10 (y = 95 + 18 + 10 = 123) vs non-kiln-ram belowOffsetPx = 8 (y = 121)
        const topKilnRam = makeKilnRam({
          id: 32502,
          x: 270,
          y: 150,
          hp: 208,
          maxHp: 260,
          enraged: false,
        });
        const topDragger: Asher = {
          ...topKilnRam,
          id: 32503,
          kind: 'ash-dragger',
          enrage: undefined,
        };

        const ramTopGfx = new RecordingWebGLGraphics();
        s.drawAsher(ramTopGfx, topKilnRam, 270, 95, 150, 'swarm_lod');
        const ramTopTrough = ramTopGfx.rects.find(
          (rc) => rc.color === 0x06080c && Math.abs(rc.w - expectedBarW) < 1e-6 && Math.abs(rc.h - 4) < 1e-6,
        );
        expect(ramTopTrough).toBeDefined();
        expect(ramTopTrough!.y).toBe(95 + 18 + 10); // 123 (belowOffsetPx = 10 parity)

        const ramTopNotch = ramTopGfx.rects.find(
          (rc) =>
            rc.color === 0x06080c &&
            Math.abs(rc.w - 1.5) < 1e-6 &&
            Math.abs(rc.h - 4) < 1e-6 &&
            Math.abs(rc.y - 123) < 1e-6,
        );
        expect(ramTopNotch).toBeDefined();

        const draggerTopGfx = new RecordingWebGLGraphics();
        s.drawAsher(draggerTopGfx, topDragger, 270, 95, 150, 'swarm_lod');
        const draggerTopTrough = draggerTopGfx.rects.find(
          (rc) => rc.color === 0x06080c && Math.abs(rc.w - expectedBarW) < 1e-6 && Math.abs(rc.h - 4) < 1e-6,
        );
        expect(draggerTopTrough).toBeDefined();
        expect(draggerTopTrough!.y).toBe(95 + 18 + 8); // 121 (baseline belowOffsetPx = 8)

        // D. Invalid & boundary enrage.hpThresholdRatio values emit zero 1.5px notch rects (WebGL & Canvas2D)
        for (const badRatio of [Number.NaN, 0, 1, -0.5] as const) {
          const badRatioRam = makeKilnRam({
            id: 32510,
            x: 270,
            y: 300,
            hp: 208,
            maxHp: 260,
            enraged: false,
            enrage: { hpThresholdRatio: badRatio, speedMultiplier: 2.2 },
          });
          const badWebglGfx = new RecordingWebGLGraphics();
          s.drawAsher(badWebglGfx, badRatioRam, 270, 300, 150, 'swarm_lod');
          expect(badWebglGfx.strokePathCount).toBe(0);
          const badWebglNotches = badWebglGfx.rects.filter(
            (rc) => rc.color === 0x06080c && Math.abs(rc.w - 1.5) < 1e-6 && Math.abs(rc.h - 4) < 1e-6,
          );
          expect(
            badWebglNotches,
            `WebGL hpThresholdRatio=${String(badRatio)} must emit zero 1.5px notch rects`,
          ).toHaveLength(0);

          c2dRects.length = 0;
          s.drawAsher(c2dGfx as unknown as RecordingWebGLGraphics, badRatioRam, 270, 300, 150, 'swarm_lod');
          const badC2dNotches = c2dRects.filter(
            (rc) => rc.color === 0x06080c && Math.abs(rc.w - 1.5) < 1e-6 && Math.abs(rc.h - 4) < 1e-6,
          );
          expect(
            badC2dNotches,
            `Canvas2D hpThresholdRatio=${String(badRatio)} must emit zero 1.5px notch rects`,
          ).toHaveLength(0);
        }
      } finally {
        s.events.emit('shutdown');
      }
    });
  });
});
