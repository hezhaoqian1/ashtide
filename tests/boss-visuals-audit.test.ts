import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_ASPHALT_HEX,
  BOSS_BAR_TROUGH_HEX,
  BOSS_CLIMAX_KILL_HITSTOP_MS,
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_DEATH_MAX_SHAKE_PX,
  BOSS_DEATH_POOL_BLAST_CAPACITY,
  BOSS_DEATH_POOL_RING_CAPACITY,
  BOSS_DEATH_POOL_SCRAP_CAPACITY,
  BOSS_DEATH_POOL_SMOKE_CAPACITY,
  BOSS_FIXED_DT_MS,
  BOSS_KILL_HITSTOP_MS,
  BossDeathFxController,
  BossPresentationController,
  CLIMAX_OUTRO_BANNER_SUBTITLE,
  CLIMAX_OUTRO_BANNER_TITLE,
  CLIMAX_OUTRO_CREST_BOUNDS,
  CLIMAX_OUTRO_DAWN_STEADY_HEX,
  CLIMAX_OUTRO_DETONATION_END_MS,
  CLIMAX_OUTRO_TOTAL_MS,
  ClimaxVictoryOutroController,
  DEFAULT_ACCESSIBILITY,
  HitstopController,
  MAX_SCRAP_PIECES,
  MAX_SMOKE_PUFFS,
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  computePartingVisualOffsetX,
  formatBossDisplayName,
  formatBossWarningSubtitle,
  getBossFormVisualProfile,
  normalizeBossFormIndex,
  type AccessibilitySettings,
  type BossDeathRoadBounds,
  type BossFormIndex,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/index';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers';
import {
  PHASE_FLASH_DURATION_MS,
  PHASE_FLASH_MAX_ALPHA,
} from '../src/render/bossPresentation';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/constants';
import { hashSimState } from '../src/sim/hash';
import { createSimState, stepSim } from '../src/sim/engine';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion';
import {
  BARRAGE_CORE_EXPOSED_HARDNESS,
  DEFAULT_INTERRUPT_STAGGER_TICKS,
  TETHER_BREAK_STAGGER_TICKS,
  computeHeatFlareVentCoolAmount,
  isTurretHeatFlareVentReady,
  maybeTriggerTidebringerChargeInterrupt,
} from '../src/sim/tidebringer';
import {
  CLIMAX_VICTORY_SUBTITLE_TEXT,
  CLIMAX_VICTORY_TITLE_TEXT,
} from '../src/game/settlementFlow';
import {
  ASHENCROWN_BUNDLE,
  BREACHFANG_BUNDLE,
  TIDEBRINGER_VISUAL_BUNDLES,
  VEILCASTER_BUNDLE,
  createBossAbilityTelegraphScratch,
  getTidebringerFormProfile,
  getTidebringerVisualBundle,
  resolveBossAbilityVisual,
  resolveTidebringerTier,
} from '../src/render/tidebringerRegistry';
import type { Asher, Projectile, SimEvent, SimState } from '../src/sim/types';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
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
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import {
  AshtideScene,
  BOSS_HIGH_CONTRAST_BACKING_ALPHA,
  BOSS_INTERRUPT_RECOIL_DURATION_MS,
  BOSS_INTERRUPT_RECOIL_POOL_SIZE,
  BOSS_RING_BACKING_ALPHA,
  BOSS_RING_BACKING_COLOR,
  BOSS_RING_BACKING_EXTRA_W,
  computeAsherBarLayout,
  computeBossInterruptRecoilEchoY,
  computeBossInterruptRecoilTrailAlpha,
  computeBossLungeSnareMult,
  computeBossLungeTerminusY,
  computeBossRingBackingAlpha,
  isBossBarrageCoreExposed,
} from '../src/game/AshtideScene';

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

function srgbChannelToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  return wcagContrastRatio(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

interface DrawRecord {
  op: 'tri' | 'rect' | 'strokeRect' | 'strokePath';
  color: number;
  alpha: number;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  w?: number;
  h?: number;
}

class AuditMockGraphics {
  public ops: DrawRecord[] = [];
  public strokePathCount = 0;
  public strokeRectCount = 0;
  public pathYs: number[] = [];
  public pathXs: number[] = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public fillPathCalls: Array<{ color: number; alpha: number }> = [];
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => AuditMockGraphics;

  public constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.ops.push({
          op: 'tri',
          color: this.lastFillColor,
          alpha: this.lastFillAlpha,
          x: x0,
          y: y0,
          x1,
          y1,
          x2,
          y2,
        });
        return this;
      };
    }
  }

  public clear(): this {
    this.ops = [];
    this.strokePathCount = 0;
    this.strokeRectCount = 0;
    this.pathYs = [];
    this.pathXs = [];
    this.lineCalls = [];
    this.fillPathCalls = [];
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lastLineWidth = width;
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    this.lineCalls.push({ width, color, alpha });
    return this;
  }

  public fillRect(x: number, y: number, w?: number, h?: number): this {
    this.ops.push({ op: 'rect', color: this.lastFillColor, alpha: this.lastFillAlpha, x, y, w, h });
    return this;
  }

  public strokeRect(x: number, y: number): this {
    this.strokeRectCount += 1;
    this.ops.push({ op: 'strokeRect', color: this.lastLineColor, alpha: this.lastLineAlpha, x, y });
    return this;
  }

  public beginPath(): this {
    return this;
  }
  public moveTo(x?: number, y?: number): this {
    if (x !== undefined) {
      this.pathXs.push(x);
    }
    if (y !== undefined) {
      this.pathYs.push(y);
    }
    return this;
  }
  public lineTo(x?: number, y?: number): this {
    if (x !== undefined) {
      this.pathXs.push(x);
    }
    if (y !== undefined) {
      this.pathYs.push(y);
    }
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCalls.push({ color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
    this.ops.push({ op: 'strokePath', color: this.lastLineColor, alpha: this.lastLineAlpha });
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

class AuditMockText {
  public text: string;
  public x: number;
  public y: number;
  public visible = true;
  public alpha = 1;
  public scaleX = 1;
  public scaleY = 1;
  public style = { color: '#ffffff', resolution: 2 };
  public context = { measureText: (s: string) => ({ width: s.length * 8 }) };

  public constructor(x: number, y: number, text: string) {
    this.x = x;
    this.y = y;
    this.text = text;
  }

  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setColor(c: string): this {
    this.style.color = c;
    return this;
  }
  public setScale(x = 1, y = x): this {
    this.scaleX = x;
    this.scaleY = y;
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setResolution(r: number): this {
    this.style.resolution = r;
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setWordWrapWidth(): this {
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public destroy(): void {}
}

class AuditMockImage {
  public visible = true;
  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setAlpha(): this {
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

interface SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: AuditMockGraphics;
  fxGfx: AuditMockGraphics;
  hudGfx: AuditMockGraphics;
  overlayGfx: AuditMockGraphics;
  bossDeathFx: BossDeathFxController;
  bossPresentation: BossPresentationController;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  climaxVictoryTriggeredThisRun: boolean;
  banishedAsherPhantoms: Array<{ active: boolean; x: number; y: number; radius: number; alpha: number }>;
  activeBanishedPhantomCount: number;
  overlayTitle: AuditMockText;
  settlementClimaxSubtitleLabel: AuditMockText;
  climaxBannerTitleLabel: AuditMockText;
  climaxBannerSubLabel: AuditMockText;
  settlementRollMs: number;
  endCooldownMs: number;
  devStartTide: number | null;
  bossBarNameLabel: AuditMockText;
  bossBarFormLabel: AuditMockText;
  bossBarHpLabel: AuditMockText;
  bossLawBadgeLabel: AuditMockText;
  bossWarningTitleLabel: AuditMockText;
  bossLawBadgeVisible: boolean;
  lastBossLawBadgeKey: number;
  damageNumberTopBound: number;
  bannerTimerMs: number;
  bannerLabel: AuditMockText;
  aimX: number;
  aimY: number;
  aimPreviewScratch: { aimY: number; topEngageY: number; clipTopY?: number };
  getBannerCenterY: () => number;
  hitstopController: {
    remainingMs: number;
    reset: () => void;
  };
  hitFlashController: {
    trigger: (targetId: string, kind: 'normal' | 'crit' | 'armored') => void;
    getFlashState: (targetId: string, a11y: AccessibilitySettings) => { active: boolean };
  };
  hordeSpecialFx: {
    isActive: () => boolean;
    triggerSpitterAttack: (...args: unknown[]) => void;
  };
  touchTracker: {
    onPointerDown: (ev: {
      pointerId: number;
      x: number;
      y: number;
      wasTouch: boolean;
      role: 'aim' | 'cool' | 'ui';
      nowMs: number;
    }) => void;
  };
  input: {
    emit: (event: string, ...args: unknown[]) => void;
  };
  keysByCode: Map<number, { emit: (event: string, ...args: unknown[]) => void }>;
  getMetaStore: () => {
    getState: () => {
      ash: number;
      totalAshEarned: number;
      stats: { runsCompleted: number; victories: number; bestTide: number };
    };
  };
  cycleFlashAccessibility: () => void;
  renderHud: () => void;
  renderOverlays: () => void;
  update: (time: number, delta: number) => void;
  soundEngine: {
    playSpitterAcidSpit: () => void;
    playHeatHexBolt: () => void;
    playBossAbility: (abilityKind: string, phase: string, value?: number) => boolean;
    playBossClimaxDeath: () => boolean;
    playBossDeathExplosion: () => boolean;
    playShieldBlockClang: () => boolean;
    consumeSimEvents: (events: readonly SimEvent[]) => void;
  };
  cameraShake: {
    addImpulse: (...args: unknown[]) => number;
  };
  bossInputScratch: {
    activeBoss: Asher | null;
  };
  bossCacheAshersRef: readonly Asher[] | null;
  tetheredEscortScratch: Asher[];
  tetheredEscortDrawXScratch: number[];
  tetheredEscortDrawYScratch: number[];
  filteredAudioEventsScratch: SimEvent[];
  bossWarningPlateBottomY: number;
  lastBossBarHpCeil: number;
  lastBossBarMaxHpCeil: number;
  lastBossBarShieldCeil: number;
  lastBossBarTetherCount: number;
  lastBossBarInterruptStagger: boolean;
  lastBossBarTrimHex: number;
  preStepAsherById: Map<number, { kind?: string; turretHeatOnHit: number }>;
  particles: Array<{
    active: boolean;
    kind: string;
    color: number;
    alpha: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    elapsedMs: number;
    lifeMs: number;
    rotation: number;
    vRot: number;
  }>;
  impactRings: Array<{ active: boolean; color: number; x: number; y: number; alpha: number; elapsedMs: number; lifeMs: number }>;
  pendingFrameShakeMag: number;
  idStringCache: Map<number, string>;
  hpTrailMap: Map<number, unknown>;
  cleanupSceneLifecycle: (() => void) | null;
  startNewRun: (seed: number) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  capturePreStepAsherSnapshots: () => void;
  findActiveLivingBoss: () => Asher | null;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ) => void;
  renderWorld: (alpha?: number) => void;
  drawBossGroundLayer: (
    g: unknown,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
  ) => void;
  drawAsher: (
    g: unknown,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  drawBossHudAndWarning: (g: unknown) => void;
}

function attachSceneMocks(scene: AshtideScene, fastWebGL = true): SceneAccess {
  const textures = new Map<string, unknown>();
  const ctxMock = {
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillText() {},
    setLineDash() {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  };

  const inputListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const keysByCode = new Map<
    number,
    {
      isDown: boolean;
      on: (ev: string, fn: (...args: unknown[]) => void) => void;
      off: (ev: string, fn: (...args: unknown[]) => void) => void;
      emit: (ev: string, ...args: unknown[]) => void;
    }
  >();

  Object.assign(scene as unknown as Record<string, unknown>, {
    keysByCode,
    add: {
      graphics: () => new AuditMockGraphics(fastWebGL),
      text: (x: number, y: number, text: string) => new AuditMockText(x, y, text),
      image: () => new AuditMockImage(),
    },
    make: {
      graphics: () => new AuditMockGraphics(false),
    },
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string) => {
        const obj = { getContext: () => ctxMock, refresh() {} };
        textures.set(key, obj);
        return obj;
      },
      remove: (key: string) => {
        textures.delete(key);
      },
    },
    cameras: {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setViewport() {},
        setOrigin() {
          return this;
        },
        setZoom() {
          return this;
        },
        setScroll(x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
      },
    },
    scale: {
      width: 540,
      height: 960,
      parentSize: { width: 1280, height: 720 },
      resize() {},
      setZoom() {},
      getParentBounds() {},
      on() {},
      off() {},
    },
    input: {
      activePointer: { x: 270, y: 360 },
      mouse: { disableContextMenu() {} },
      on(ev: string, fn: (...args: unknown[]) => void) {
        let set = inputListeners.get(ev);
        if (!set) {
          set = new Set();
          inputListeners.set(ev, set);
        }
        set.add(fn);
      },
      off(ev: string, fn: (...args: unknown[]) => void) {
        inputListeners.get(ev)?.delete(fn);
      },
      emit(ev: string, ...args: unknown[]) {
        inputListeners.get(ev)?.forEach((fn) => fn(...args));
      },
      keyboard: {
        addKey: (code: number) => {
          const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
          const keyObj = {
            isDown: false,
            on(ev: string, fn: (...args: unknown[]) => void) {
              let set = listeners.get(ev);
              if (!set) {
                set = new Set();
                listeners.set(ev, set);
              }
              set.add(fn);
            },
            off(ev: string, fn: (...args: unknown[]) => void) {
              listeners.get(ev)?.delete(fn);
            },
            emit(ev: string, ...args: unknown[]) {
              listeners.get(ev)?.forEach((fn) => fn(...args));
            },
          };
          keysByCode.set(code, keyObj);
          return keyObj;
        },
        on() {},
        off() {},
        resetKeys() {},
      },
    },
    events: { on() {}, once() {}, off() {} },
    game: {
      canvas: {
        style: { width: '', height: '' },
        width: 540,
        height: 960,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });

  scene.create();
  return scene as unknown as SceneAccess;
}

function makeVeilcasterAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1001,
    kind: 'tidebringer-veilcaster',
    name: '灰幕铸潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 26,
    speed: 26,
    radius: 40,
    hp: 420,
    maxHp: 420,
    shield: 67,
    maxShield: 67,
    armor: 10,
    hardness: 0.82,
    contactDamage: 26,
    reward: 95,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-veilcaster',
    escortAuraRadius: 170,
    shieldTetherReduction: 0.45,
    shieldTetherMaxLinks: 2,
    activeTetherCount: 2,
    ...overrides,
  };
}

function makeIronspineAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 501,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 30,
    speed: 30,
    radius: 38,
    hp: 560,
    maxHp: 560,
    shield: 156,
    maxShield: 156,
    armor: 15,
    hardness: 0.9,
    contactDamage: 35,
    reward: 65,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 140,
    ...overrides,
  };
}

function makeBreachfangAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1501,
    kind: 'tidebringer-breachfang',
    name: '蚀壁冲潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 38,
    speed: 38,
    radius: 42,
    hp: 600,
    maxHp: 600,
    shield: 108,
    maxShield: 108,
    armor: 14,
    hardness: 0.82,
    contactDamage: 38,
    reward: 130,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-breachfang',
    telegraphKind: null,
    telegraphTicksLeft: 0,
    telegraphTotalTicks: 0,
    telegraphDamageTaken: 0,
    chargeInterruptThresholdRatio: 0.06,
    chargeInterruptStaggerTicks: 0,
    chargeInterruptPushbackPx: 95,
    ...overrides,
  };
}

function makeAshencrownAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 2001,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 38,
    speed: 38,
    radius: 51,
    hp: 672,
    maxHp: 672,
    shield: 34,
    maxShield: 34,
    armor: 0,
    hardness: 0.65,
    contactDamage: 24,
    reward: 220,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ashencrown',
    ...overrides,
  };
}

function makeTetheredHusk(id: number, summonerBossId: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'fissure-husk',
    name: '裂壳灰者',
    archetype: 'splitter',
    x,
    y,
    vx: 0,
    vy: 20,
    speed: 20,
    radius: 19,
    hp: 80,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.3,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    summonerBossId,
  };
}

function makeBossSnapshot(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 501,
    name: '铁脊执潮者',
    x: 270,
    y: 160,
    radius: 38,
    hp: 560,
    maxHp: 560,
    shield: 156,
    maxShield: 156,
    formIndex: 1,
    tidebringerId: 'tidebringer-ironspine',
    ...overrides,
  };
}

function makePresInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 0,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

describe('Commit #5: Veilcaster #2 Visuals & Render/HUD/Perf Boss Audit Fixes', () => {
  let savedWindow: unknown;
  let savedDocument: unknown;

  beforeEach(() => {
    savedWindow = (globalThis as unknown as { window?: unknown }).window;
    savedDocument = (globalThis as unknown as { document?: unknown }).document;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as unknown as { document: unknown }).document = {
      documentElement: { clientWidth: 1280, clientHeight: 720 },
      addEventListener() {},
      removeEventListener() {},
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  describe('1. BossPresentation audit fixes ([P1-1, P1-4, P1-5, P1-7] + walk-in banner early taper)', () => {
    it('[P1-4] normalizeBossFormIndex truncates fractional form indices monotonically (1.5 -> 1, 2.9 -> 2, 3.1 -> 3)', () => {
      expect(normalizeBossFormIndex(1.5)).toBe(1);
      expect(normalizeBossFormIndex(1.99)).toBe(1);
      expect(normalizeBossFormIndex(2.0)).toBe(2);
      expect(normalizeBossFormIndex(2.9)).toBe(2);
      expect(normalizeBossFormIndex(3.1)).toBe(3);
      expect(normalizeBossFormIndex(0)).toBe(1);
      expect(normalizeBossFormIndex(-3)).toBe(1);
      expect(normalizeBossFormIndex(Number.NaN)).toBe(1);
      expect(normalizeBossFormIndex(Number.POSITIVE_INFINITY)).toBe(1);
    });

    it('[P1-5] resetForNewTide resets cached boss identity, banner title/subtitle, bar displayName, and chevronPhase', () => {
      const ctrl = new BossPresentationController();
      const s5 = ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 80,
          visualTimeMs: 400,
          pendingSpawns: [
            {
              spawnAtTick: 180,
              laneX: 270,
              spec: { isBoss: true, name: '铁脊执潮者', tidebringerId: 'tidebringer-ironspine' },
            },
          ],
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(s5.warning.bannerTitle).toBe('执潮者 · 铁脊');
      expect(s5.warning.bannerSubtitle).toBe('铁脊重甲单位压境 · 清理中路防线');
      expect(s5.warning.chevronPhase).toBeGreaterThan(0);

      // Advance to Tide 6 (no boss): cached identity & chevronPhase must reset cleanly
      const s6 = ctrl.update(makePresInput({ tide: 6, tideTick: 0, visualTimeMs: 416 }), BOSS_FIXED_DT_MS);
      expect(s6.warning.bannerTitle).toBe('执潮者');
      expect(s6.warning.bannerSubtitle).toBe('重甲执潮单位压境 · 清理中路防线');
      expect(s6.warning.chevronPhase).toBe(0);
      expect(s6.bar.displayName).toBe('执潮者');
    });

    it('[P1-1] latches walk-in completion per Boss ID so mid-fight knockback never re-triggers pre-arrival warning', () => {
      const ctrl = new BossPresentationController();
      // Boss walks in and crosses full-frame Y (108 + computeBossVisualRadius(38)=59 => 167)
      const inFrame = ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 220,
          activeBoss: makeBossSnapshot({ id: 501, y: 170, radius: 38 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(inFrame.walkIn.fullyInFrame).toBe(true);
      expect(inFrame.warning.warningActive).toBe(false);

      // Mid-fight knockback pushes Boss back up to y = 148 (< fullFrameY)
      const knockedBack = ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 221,
          activeBoss: makeBossSnapshot({ id: 501, y: 148, radius: 38 }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(knockedBack.walkIn.fullyInFrame).toBe(false);
      expect(knockedBack.warning.warningActive).toBe(false);
      expect(knockedBack.warning.corridorAlpha).toBe(0);
      expect(knockedBack.warning.edgePulseAlpha).toBe(0);

      // A brand-new Boss on Tide 10 still gets walk-in warning before reaching fullFrameY
      const nextBoss = ctrl.update(
        makePresInput({
          tide: 10,
          tideTick: 185,
          activeBoss: makeBossSnapshot({
            id: 1001,
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            y: 40,
            radius: 40,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(nextBoss.warning.warningActive).toBe(true);
    });

    it('[tide-qa P2] tapers mid-screen warning banner early across entryProgress 0.15..0.55 while preserving corridor taper', () => {
      const ctrl = new BossPresentationController();
      // Seed pending warning so warningElapsedMs is warmed up
      ctrl.update(
        makePresInput({
          tide: 5,
          tideTick: 179,
          pendingSpawns: [
            {
              spawnAtTick: 180,
              laneX: 270,
              spec: { isBoss: true, name: '铁脊执潮者', tidebringerId: 'tidebringer-ironspine' },
            },
          ],
        }),
        200,
      );

      // Walk-in start: y = 24 -> entryProgress = 0 (banner fully visible)
      const startWalk = ctrl.update(
        makePresInput({ tide: 5, tideTick: 180, activeBoss: makeBossSnapshot({ y: 24, radius: 28.5 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(startWalk.walkIn.entryProgress).toBeCloseTo(0, 5);
      expect(startWalk.warning.bannerAlpha).toBeGreaterThan(0.95);

      // Mid-taper: entryProgress = 0.35 -> y = 24 + 0.35 * 128 = 68.8 -> bannerAlpha ~ 0.5 while corridor stays strong
      const midWalk = ctrl.update(
        makePresInput({ tide: 5, tideTick: 195, activeBoss: makeBossSnapshot({ y: 68.8, radius: 28.5 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(midWalk.walkIn.entryProgress).toBeCloseTo(0.35, 2);
      expect(midWalk.warning.bannerAlpha).toBeGreaterThan(0.35);
      expect(midWalk.warning.bannerAlpha).toBeLessThan(0.65);
      expect(midWalk.warning.corridorAlpha).toBeGreaterThan(0.8);

      // By entryProgress = 0.58 (y = 24 + 0.58 * 128 = 98.24): banner has cleanly exited while corridor/edge remain active
      const lateWalk = ctrl.update(
        makePresInput({ tide: 5, tideTick: 210, activeBoss: makeBossSnapshot({ y: 98.24, radius: 28.5 }) }),
        BOSS_FIXED_DT_MS,
      );
      expect(lateWalk.walkIn.entryProgress).toBeGreaterThan(0.55);
      expect(lateWalk.warning.bannerAlpha).toBe(0);
      expect(lateWalk.warning.corridorAlpha).toBeGreaterThan(0.8);
      expect(lateWalk.warning.warningIntensity).toBe(1);
    });

    it('[P1-7] formats Veilcaster name/subtitle/profiles/phase changes cleanly with WCAG >= 3.0:1 & steady <= flash luminance', () => {
      expect(formatBossDisplayName('灰幕铸潮者')).toBe('执潮者 · 灰幕');
      expect(formatBossDisplayName('蚀壁冲潮者')).toBe('执潮者 · 蚀壁');
      expect(formatBossDisplayName(undefined, 'tidebringer-veilcaster')).toBe('执潮者 · 灰幕');
      expect(formatBossDisplayName('铁脊执潮者')).toBe('执潮者 · 铁脊');

      expect(formatBossWarningSubtitle('灰幕铸潮者', 'tidebringer-veilcaster')).toBe(
        '织盾链结展开 · 优先转火斩断侧翼护盾随从',
      );
      expect(formatBossWarningSubtitle('铁脊执潮者', 'tidebringer-ironspine')).toBe(
        '铁脊重甲单位压境 · 清理中路防线',
      );

      // Veilcaster form visual profiles have distinct Tier-2 palette & Veilcaster phase names, cached & WCAG-safe
      const forms: readonly BossFormIndex[] = [1, 2, 3];
      const expectedBanners = ['Ⅰ 灰幕织盾', 'Ⅱ 交叉火力', 'Ⅲ 孤幕崩压'] as const;
      for (const f of forms) {
        const flash = getBossFormVisualProfile(f, true, 'tidebringer-veilcaster');
        const steady = getBossFormVisualProfile(f, false, 'tidebringer-veilcaster');
        const ironspine = getBossFormVisualProfile(f, true, 'tidebringer-ironspine');
        expect(flash).toBe(getBossFormVisualProfile(f, true, 'tidebringer-veilcaster'));
        expect(steady).toBe(getBossFormVisualProfile(f, false, 'tidebringer-veilcaster'));
        expect(flash.phaseBanner).toBe(expectedBanners[f - 1]);
        expect(steady.phaseBanner).toBe(expectedBanners[f - 1]);
        expect(flash.barFill).not.toBe(ironspine.barFill);

        for (const key of ['barFill', 'barTrim', 'hullRim', 'coreColor', 'shieldColor', 'flashBurstColor'] as const) {
          expect(wcagContrastRatio(flash[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(flash[key], BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(relativeLuminance(steady[key])).toBeLessThanOrEqual(relativeLuminance(flash[key]) + 1e-12);
        }
      }

      // Explicit onPhaseChange with 4th param tidebringerId='tidebringer-veilcaster' uses Veilcaster notches [0.65, 0.32] & labels
      const ctrl = new BossPresentationController();
      const b2 = ctrl.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      expect(b2.formLabel).toBe('Ⅱ 交叉火力');
      expect(b2.phaseCalloutText).toBe('形态二 · 交叉火力');
      expect(b2.shatteredNotchRatio).toBe(0.65);
      expect(b2.profile.phaseBanner).toBe('Ⅱ 交叉火力');

      const b3 = ctrl.onPhaseChange(2, 3, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      expect(b3.formLabel).toBe('Ⅲ 孤幕崩压');
      expect(b3.phaseCalloutText).toBe('形态三 · 孤幕崩压');
      expect(b3.shatteredNotchRatio).toBe(0.32);
      expect(b3.profile.phaseBanner).toBe('Ⅲ 孤幕崩压');
    });
  });

  describe('2. tidebringerRegistry additive Veilcaster/Breachfang/Ashencrown & sim ability mappings', () => {
    it('maps veilcaster (T2), breachfang (T3), ashencrown (T4) exact IDs & tokens regardless of tide fallback', () => {
      expect(resolveTidebringerTier(5, 'tidebringer-veilcaster')).toBe(2);
      expect(resolveTidebringerTier(5, 'tidebringer-breachfang')).toBe(3);
      expect(resolveTidebringerTier(5, 'tidebringer-ashencrown')).toBe(4);
      expect(resolveTidebringerTier(5, 'VEIL-weaver')).toBe(2);
      expect(resolveTidebringerTier(5, 'BREACH-hound')).toBe(3);
      expect(resolveTidebringerTier(5, 'ASHENCROWN-rex')).toBe(4);
    });

    it('maps summon, ranged_barrage, shield_tether, charge_interrupt, rule_override to WCAG-safe monotonic presets', () => {
      const cases = [
        ['summon', 'flank_portals'],
        ['SUMMON', 'flank_portals'],
        ['ranged_barrage', 'salvo_cones'],
        ['RANGED_BARRAGE', 'salvo_cones'],
        ['shield_tether', 'hex_aegis'],
        ['SHIELD_TETHER', 'hex_aegis'],
        ['charge_interrupt', 'lane_arrow'],
        ['CHARGE_INTERRUPT', 'lane_arrow'],
        ['rule_override', 'nova_rings'],
        ['RULE_OVERRIDE', 'nova_rings'],
      ] as const;

      const s0 = createBossAbilityTelegraphScratch();
      const s50 = createBossAbilityTelegraphScratch();
      const s100 = createBossAbilityTelegraphScratch();

      for (const [kind, expectedShape] of cases) {
        const v0 = resolveBossAbilityVisual(kind, 0.4, 0.6, false, 0, s0);
        const v50 = resolveBossAbilityVisual(kind, 0.4, 0.6, true, 0.5, s50);
        const v100 = resolveBossAbilityVisual(kind, 0.4, 0.6, true, 1.0, s100);

        expect(v0.shape, kind).toBe(expectedShape);
        expect(v50.shape, kind).toBe(expectedShape);
        expect(v100.shape, kind).toBe(expectedShape);
        expect(blendedContrastRatio(v0.ringColor, v0.ringAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(v50.ringColor, v50.ringAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(v100.ringColor, v100.ringAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);

        const l0 = relativeLuminance(blendOverBg(v0.ringColor, v0.ringAlpha, BOSS_ASPHALT_HEX));
        const l50 = relativeLuminance(blendOverBg(v50.ringColor, v50.ringAlpha, BOSS_ASPHALT_HEX));
        const l100 = relativeLuminance(blendOverBg(v100.ringColor, v100.ringAlpha, BOSS_ASPHALT_HEX));
        expect(l50).toBeGreaterThanOrEqual(l0);
        expect(l100).toBeGreaterThanOrEqual(l50);
      }
    });
  });

  describe('3. BossDeathFxController [P1-12] multi-tier pool capacity & TidebringerDeathProfile support', () => {
    it('keeps MAX_SCRAP_PIECES=40 & MAX_SMOKE_PUFFS=16 while supporting T2/T3/T4 death profiles with zero dropped scrap/smoke or stages', () => {
      expect(MAX_SCRAP_PIECES).toBe(40);
      expect(MAX_SMOKE_PUFFS).toBe(16);
      expect(BOSS_DEATH_POOL_SCRAP_CAPACITY).toBe(60);
      expect(BOSS_DEATH_POOL_SMOKE_CAPACITY).toBe(24);
      expect(BOSS_DEATH_POOL_BLAST_CAPACITY).toBe(10);
      expect(BOSS_DEATH_POOL_RING_CAPACITY).toBe(10);

      const tiers = [
        { tide: 10, id: 'tidebringer-veilcaster', expectedScrap: 42, expectedSmoke: 16, expectedStages: 4 },
        { tide: 15, id: 'tidebringer-breachfang', expectedScrap: 46, expectedSmoke: 18, expectedStages: 5 },
        { tide: 20, id: 'tidebringer-ashencrown', expectedScrap: 56, expectedSmoke: 22, expectedStages: 6 },
      ] as const;

      const reusableFx = new BossDeathFxController();
      for (const t of tiers) {
        const profile = getTidebringerVisualBundle(t.tide, t.id).death;
        reusableFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202611, DEFAULT_ACCESSIBILITY, profile);

        expect(reusableFx.getActiveScrapView().length, `tier ${t.tide} scrap`).toBe(t.expectedScrap);

        const firedStages: number[] = [];
        let maxSmoke = reusableFx.getActiveSmokeView().length;
        const firstFb = reusableFx.update(0, DEFAULT_ACCESSIBILITY);
        if (firstFb.secondaryBlastTriggered) {
          firedStages.push(firstFb.triggeredStageIndex);
        }
        expect(firstFb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
        expect(firstFb.shakeImpulse).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX + 1e-9);

        for (let ms = 5; ms <= 1000; ms += 5) {
          const fb = reusableFx.update(5, DEFAULT_ACCESSIBILITY);
          if (fb.secondaryBlastTriggered) {
            firedStages.push(fb.triggeredStageIndex);
          }
          maxSmoke = Math.max(maxSmoke, reusableFx.getActiveSmokeView().length);
          expect(fb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
          expect(fb.shakeImpulse).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX + 1e-9);
        }

        expect(firedStages.length, `tier ${t.tide} stages`).toBe(t.expectedStages);
        expect(maxSmoke, `tier ${t.tide} smoke`).toBe(t.expectedSmoke);

        // Verify Flash-OFF (0%), 50%, and 100% WCAG >= 3.0:1 contrast & strict luminance monotonicity for shock rings & nonFlashCue
        const sampleTierRingLum = (
          a11y: AccessibilitySettings,
          sampleDtMs: number,
        ): { readonly ringLum: number; readonly ringCr: number; readonly cueCr: number | null } => {
          const ctrl = new BossDeathFxController();
          ctrl.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202611, a11y, profile);
          const fb = ctrl.update(sampleDtMs, a11y);
          const ring = ctrl.getActiveRingsView()[0];
          expect(ring, `tier ${t.tide} active ring at dt=${sampleDtMs}`).toBeDefined();
          const ringCr = blendedContrastRatio(ring!.color, ring!.alpha, BOSS_ASPHALT_HEX);
          const ringLum = relativeLuminance(blendOverBg(ring!.color, ring!.alpha, BOSS_ASPHALT_HEX));
          const cueCr = !a11y.flashEnabled
            ? blendedContrastRatio(
                fb.nonFlashCueColor,
                Math.min(0.62, fb.nonFlashCueAlpha * (0.62 / 0.72)),
                BOSS_ASPHALT_HEX,
              )
            : null;
          return { ringLum, ringCr, cueCr };
        };

        for (const dtSample of [0, 16] as const) {
          const r0 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 }, dtSample);
          const r25 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 }, dtSample);
          const r50 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 }, dtSample);
          const r100 = sampleTierRingLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 }, dtSample);

          expect(r0.ringCr, `tier ${t.tide} 0% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r25.ringCr, `tier ${t.tide} 25% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r50.ringCr, `tier ${t.tide} 50% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r100.ringCr, `tier ${t.tide} 100% ring CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r0.cueCr!, `tier ${t.tide} 0% cue CR at dt=${dtSample}`).toBeGreaterThanOrEqual(3.0);
          expect(r25.ringLum, `tier ${t.tide} 0%<=25% at dt=${dtSample}`).toBeGreaterThanOrEqual(r0.ringLum - 1e-6);
          expect(r50.ringLum, `tier ${t.tide} 25%<=50% at dt=${dtSample}`).toBeGreaterThanOrEqual(r25.ringLum - 1e-6);
          expect(r100.ringLum, `tier ${t.tide} 50%<=100% at dt=${dtSample}`).toBeGreaterThanOrEqual(r50.ringLum - 1e-6);
        }
      }

      // After running T4 on reusableFx, omitting deathProfile must restore bit-identical Tier 1 defaults
      const freshT1 = new BossDeathFxController();
      reusableFx.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 777);
      freshT1.triggerBossDeath(270, 380, 42, ROAD_BOUNDS, 777);
      for (let ms = 0; ms <= 500; ms += 25) {
        const a = reusableFx.update(ms === 0 ? 0 : 25, DEFAULT_ACCESSIBILITY);
        const b = freshT1.update(ms === 0 ? 0 : 25, DEFAULT_ACCESSIBILITY);
        expect({ ...a }).toEqual({ ...b });
      }
      expect(reusableFx.getActiveScrapView().map((p) => ({ ...p }))).toEqual(
        freshT1.getActiveScrapView().map((p) => ({ ...p })),
      );
    });
  });

  describe('4. AshtideScene [P0-2, P0-3, P0-5, P1-6, P1-9] Boss draw order, Veilcaster visuals, event routing, reset & WebGL zero-stroke', () => {
    it('[P0-2] renders Boss ground aura + tether beams BEFORE grunts, anchor halo ON tethered escorts, and Boss hull AFTER overlapping grunts', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);
      const boss = makeVeilcasterAsher({ id: 1001, x: 270, y: 260, formIndex: 1 });
      const husk = makeTetheredHusk(2001, 1001, 210, 290);
      // Place Boss FIRST in sim.ashers to prove 3-pass ordering (not array order!) draws Boss hull AFTER husk!
      s.sim.ashers = [boss, husk];
      s.worldGfx.clear();
      s.renderWorld(1);

      const ops = s.worldGfx.ops;
      // Pass 1: Ground aura fill (0x38bdf8 alpha 0.06) then tether beam backing rail (0x0b1622) & midpoint diamond (0x0b1220)
      const auraIdx = ops.findIndex((o) => o.color === 0x38bdf8 && Math.abs(o.alpha - 0.06) < 0.01);
      const beamIdx = ops.findIndex((o) => o.color === 0x0b1622);
      const midpointDiamondIdx = ops.findIndex((o) => o.color === 0x0b1220);
      // Pass 2: Fissure-husk body fill (0x574c66 or carapace 0x32263d) then anchor lock halo (0x0b1220 diamond AFTER husk body)
      const huskIdx = ops.findIndex((o) => o.color === 0x574c66 || o.color === 0x32263d);
      const anchorHaloIdx = ops.findIndex((o, idx) => idx > huskIdx && o.color === 0x0b1220);
      // Pass 3: Veilcaster Form 1 indigo-slate hull fill (0x26203d) AFTER husk & anchor halo!
      const veilHullIdx = ops.findIndex((o) => o.color === 0x26203d);

      expect(auraIdx).toBeGreaterThanOrEqual(0);
      expect(beamIdx).toBeGreaterThan(auraIdx);
      expect(midpointDiamondIdx).toBeGreaterThan(beamIdx);
      expect(huskIdx).toBeGreaterThan(midpointDiamondIdx);
      expect(anchorHaloIdx).toBeGreaterThan(huskIdx);
      expect(veilHullIdx).toBeGreaterThan(anchorHaloIdx);
      // Zero strokePath / strokeRect on WebGL fast path
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.strokeRectCount).toBe(0);

      // Consistent 3-pass tether guard: activeTetherCount === 0 suppresses beams, anchor halo, and hex-aegis
      boss.activeTetherCount = 0;
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.ops.some((o) => o.color === 0x0b1622)).toBe(false);
      expect(s.worldGfx.ops.some((o) => o.color === 0x0b1220)).toBe(false);

      // Anchor diamond sits cleanly BELOW damaged escort (zero overlap with overhead HP bar) and beams strictly respect shieldTetherMaxLinks
      boss.activeTetherCount = 2;
      boss.shieldTetherMaxLinks = 2;
      const husk1 = makeTetheredHusk(2001, 1001, 200, 300);
      husk1.hp = 30;
      const husk2 = makeTetheredHusk(2002, 1001, 340, 300);
      husk2.hp = 30;
      const husk3 = makeTetheredHusk(2003, 1001, 270, 360);
      husk3.hp = 30;
      s.sim.ashers = [boss, husk1, husk2, husk3];
      s.worldGfx.clear();
      s.renderWorld(1);

      // With shieldTetherMaxLinks = 2 -> capped strictly at 2 Pass-1 tether beam rails (4 tris)
      expect(s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622).length).toBe(4);

      // Raising shieldTetherMaxLinks = 3 -> all 3 living tethered escorts get Pass-1 tether beam rails (2 triangles each = 6 ops with 0x0b1622)
      boss.shieldTetherMaxLinks = 3;
      boss.activeTetherCount = 3;
      s.worldGfx.clear();
      s.renderWorld(1);
      const beamRailTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622);
      expect(beamRailTris.length).toBe(6);

      // Damaged husk1's anchor lock diamond (0x0b1220 tris near x=200) sits strictly below husk1.y + husk1.radius (never over overhead HP bar)
      const husk1Diamonds = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.color === 0x0b1220 &&
          o.x !== undefined &&
          Math.abs(o.x - husk1.x) <= 10 &&
          o.y !== undefined &&
          o.y > husk1.y,
      );
      expect(husk1Diamonds.length).toBeGreaterThanOrEqual(2);
      for (const tri of husk1Diamonds) {
        const minY = Math.min(tri.y!, tri.y1!, tri.y2!);
        expect(minY).toBeGreaterThan(husk1.y + husk1.radius);
      }
    });

    it('[P0-3] renders Veilcaster Forms 1/2/3 bespoke palettes, ranged_barrage 3-laser sightlines to defenseLineY, and routes Boss turret_hit without spitter acid', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);

      // 1. Forms 1, 2, 3 distinct bespoke hull fills (0x26203d, 0x3e1c3a, 0x56162a) with 0 strokePath
      const expectedFills = [0x26203d, 0x3e1c3a, 0x56162a] as const;
      for (let f = 1; f <= 3; f += 1) {
        const veil = makeVeilcasterAsher({
          formIndex: f,
          telegraphKind: f >= 2 ? 'ranged_barrage' : null,
          telegraphTicksLeft: f >= 2 ? 20 : 0,
          telegraphTotalTicks: f >= 2 ? 50 : 0,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, veil, 270, 260, 1, 'elite');
        expect(s.worldGfx.ops.some((o) => o.color === expectedFills[f - 1])).toBe(true);
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);

        if (f === 2) {
          // Verify ranged_barrage 3-laser sightlines reach defenseLineY
          const defY = s.sim.world.defenseLineY;
          const laserAtWall = s.worldGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              ((o.y !== undefined && Math.abs(o.y - defY) <= 8) ||
                (o.y1 !== undefined && Math.abs(o.y1 - defY) <= 8) ||
                (o.y2 !== undefined && Math.abs(o.y2 - defY) <= 8)),
          );
          expect(laserAtWall.length).toBeGreaterThanOrEqual(6);
        }
      }

      // 2. ranged_barrage laser sightlines maintain WCAG >= 3.0:1 and strict [B] monotonicity (0% <= 50% <= 100%)
      const sampleBarrageLum = (flashEnabled: boolean, flashIntensity: number) => {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        const veil = makeVeilcasterAsher({
          formIndex: 2,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 25,
          telegraphTotalTicks: 50,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, veil, 270, 260, 1, 'elite');
        const defY = s.sim.world.defenseLineY;
        const laserOp = s.worldGfx.ops.find(
          (o) =>
            o.op === 'tri' &&
            o.color !== 0x0b0e14 &&
            ((o.y !== undefined && Math.abs(o.y - defY) <= 4) ||
              (o.y1 !== undefined && Math.abs(o.y1 - defY) <= 4) ||
              (o.y2 !== undefined && Math.abs(o.y2 - defY) <= 4)),
        );
        expect(laserOp).toBeDefined();
        const cr = blendedContrastRatio(laserOp!.color, laserOp!.alpha, BOSS_ASPHALT_HEX);
        expect(cr).toBeGreaterThanOrEqual(3.0);
        return relativeLuminance(blendOverBg(laserOp!.color, laserOp!.alpha, BOSS_ASPHALT_HEX));
      };
      const lum0 = sampleBarrageLum(false, 0);
      const lum50 = sampleBarrageLum(true, 0.5);
      const lum100 = sampleBarrageLum(true, 1.0);
      expect(lum50).toBeGreaterThanOrEqual(lum0);
      expect(lum100).toBeGreaterThanOrEqual(lum50);

      // 3. boss_ability trigger events (shield_tether & ranged_barrage) emit shatter/launch FX cleanly without errors
      s.accessibility = { ...DEFAULT_ACCESSIBILITY };
      expect(() =>
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 580,
            targetId: 1001,
            kind: 'tidebringer-veilcaster',
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: 270,
            y: 260,
            value: 0,
          },
          {
            type: 'boss_ability',
            tick: 590,
            targetId: 1001,
            kind: 'tidebringer-veilcaster',
            abilityKind: 'ranged_barrage',
            phase: 'trigger',
            x: 270,
            y: 380,
            value: 3,
          },
        ]),
      ).not.toThrow();

      // 4. Boss turret_hit (barrage AND melee) must NEVER trigger spitter acid FX or SFX
      const spitterFxSpy = vi.spyOn(s.hordeSpecialFx, 'triggerSpitterAttack');
      const spitterSfxSpy = vi.spyOn(s.soundEngine, 'playSpitterAcidSpit');
      const veilRanged = makeVeilcasterAsher({ id: 1001, y: 380 });
      const veilMelee = makeVeilcasterAsher({ id: 1002, y: s.sim.world.defenseLineY });
      s.sim.ashers = [veilRanged, veilMelee];

      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 600,
          targetId: 1001,
          damage: 6,
          remainingHp: 94,
          sourceX: 270,
          sourceY: 380,
        },
        {
          type: 'turret_hit',
          tick: 601,
          targetId: 1002,
          damage: 26,
          remainingHp: 68,
          sourceX: 270,
          sourceY: s.sim.world.defenseLineY,
        },
      ]);

      expect(spitterFxSpy).not.toHaveBeenCalled();
      expect(spitterSfxSpy).not.toHaveBeenCalled();

      // 5. Boss turret_hit (barrage & melee) sparks and rings meet WCAG >= 3.0:1 & [B] monotonicity (0% <= 50% <= 100%, incl. OFF -> ON mid-ring toggle)
      for (const hitKind of ['barrage', 'melee'] as const) {
        const sampleTurretHitFx = (
          spawnA11y: AccessibilitySettings,
          renderA11y: AccessibilitySettings = spawnA11y,
        ) => {
          const fresh = attachSceneMocks(new AshtideScene(), true);
          fresh.accessibility = spawnA11y;
          const attacker = makeVeilcasterAsher({
            id: 2100,
            y: hitKind === 'melee' ? fresh.sim.world.defenseLineY : 380,
          });
          fresh.sim.ashers = [attacker];
          fresh.consumeSimEvents([
            {
              type: 'turret_hit',
              tick: 610,
              targetId: attacker.id,
              damage: hitKind === 'melee' ? 26 : 6,
              remainingHp: 80,
              sourceX: 270,
              sourceY: attacker.y,
            },
          ]);
          fresh.accessibility = renderA11y;
          fresh.fxGfx.clear();
          fresh.renderWorld(1);
          const fxTris = fresh.fxGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              o.y !== undefined &&
              Math.abs(o.y - fresh.sim.world.defenseLineY) <= 40,
          );
          const expectedTriCount = hitKind === 'melee' ? 48 : 108;
          expect(fxTris.length, `${hitKind} exact rendered ring+spark tris`).toBe(expectedTriCount);
          let minCr = Number.POSITIVE_INFINITY;
          let minLum = Number.POSITIVE_INFINITY;
          let maxLum = 0;
          for (const op of fxTris) {
            const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
            if (cr < minCr) minCr = cr;
            const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
            if (lum < minLum) minLum = lum;
            if (lum > maxLum) maxLum = lum;
          }
          return { minCr, minLum, maxLum };
        };

        const a0 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        const a50 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
        const a100 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

        const h0 = sampleTurretHitFx(a0);
        const h50 = sampleTurretHitFx(a50);
        const h100 = sampleTurretHitFx(a100);
        const hOffThenOn50 = sampleTurretHitFx(a0, a50);
        const hOnThenOff = sampleTurretHitFx(a100, a0);

        expect(h0.minCr, `${hitKind} 0% min CR`).toBeGreaterThanOrEqual(3.0);
        expect(h50.minCr, `${hitKind} 50% min CR`).toBeGreaterThanOrEqual(3.0);
        expect(h100.minCr, `${hitKind} 100% min CR`).toBeGreaterThanOrEqual(3.0);
        expect(hOffThenOn50.minCr, `${hitKind} OFF->50% toggle min CR`).toBeGreaterThanOrEqual(3.0);
        expect(hOnThenOff.minCr, `${hitKind} ON->OFF toggle min CR`).toBeGreaterThanOrEqual(3.0);
        expect(h50.minLum, `${hitKind} minLum 0%<=50%`).toBeGreaterThanOrEqual(h0.minLum - 1e-6);
        expect(h100.minLum, `${hitKind} minLum 50%<=100%`).toBeGreaterThanOrEqual(h50.minLum - 1e-6);
        expect(hOffThenOn50.minLum, `${hitKind} minLum OFF->50% >= 0%`).toBeGreaterThanOrEqual(
          h0.minLum - 1e-6,
        );
        expect(hOnThenOff.minLum, `${hitKind} minLum ON->OFF <= 100%`).toBeLessThanOrEqual(
          h100.minLum + 1e-6,
        );
        expect(h50.maxLum, `${hitKind} maxLum 0%<=50%`).toBeGreaterThanOrEqual(h0.maxLum - 1e-6);
        expect(h100.maxLum, `${hitKind} maxLum 50%<=100%`).toBeGreaterThanOrEqual(h50.maxLum - 1e-6);
        expect(hOffThenOn50.maxLum, `${hitKind} maxLum OFF->50% >= 0%`).toBeGreaterThanOrEqual(
          h0.maxLum - 1e-6,
        );
        expect(hOnThenOff.maxLum, `${hitKind} maxLum ON->OFF <= 100%`).toBeLessThanOrEqual(
          h100.maxLum + 1e-6,
        );
      }
    });

    it('[P0-5 & P1-6] preserves BossDeathFx across victory (advancing without shake), clears on upgrade/defeat/new tide, and resets BossPresentation on run end', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);
      const boss = makeVeilcasterAsher({ id: 1001, y: 340 });
      s.sim.ashers = [boss];
      s.sim.tide = 10;

      // Seed active BossPresentation bar
      s.bossPresentation.update(
        { tide: 10, tideTick: 300, pendingSpawns: [], activeBoss: boss },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      expect(s.bossPresentation.getState().bar.visible).toBe(true);

      // Trigger Boss death via kill event
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 500,
          targetId: 1001,
          kind: 'tidebringer-veilcaster',
          x: 270,
          y: 340,
          radius: 40,
          angle: -Math.PI / 2,
          overkillDamage: 10,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 95,
        },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossDeathFx.getActiveScrapView().length).toBe(42);

      // Victory run_end must preserve BossDeathFx while resetting BossPresentation & hiding Boss labels
      const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');
      s.sim.phase = 'victory';
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 501,
          outcome: 'victory',
          finalTide: 20,
          kills: 150,
          score: 5000,
        },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
      expect(s.bossPresentation.getState().warning.warningActive).toBe(false);
      expect(s.bossBarNameLabel.visible).toBe(false);
      expect(s.bossWarningTitleLabel.visible).toBe(false);

      // Advancing during victory animates BossDeathFx smoothly without camera shake
      const elapsedBeforeVictory = s.bossDeathFx.getSequenceElapsedMs();
      s.updateVisualEffects(16, 0, 0);
      expect(s.bossDeathFx.getSequenceElapsedMs()).toBeGreaterThan(elapsedBeforeVictory);
      expect(shakeSpy).not.toHaveBeenCalled();

      // Entering upgrade phase clears BOTH BossDeathFx (quality-scene P2-2) and BossPresentation (no stale bar/callout leak)
      s.bossPresentation.onPhaseChange(2, 3, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      expect(s.bossPresentation.getState().bar.phaseCalloutAlpha).toBeGreaterThan(0);
      s.sim.phase = 'upgrade';
      s.enterUpgradePhase();
      expect(s.bossDeathFx.isActive()).toBe(false);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
      expect(s.bossPresentation.getState().bar.phaseCalloutAlpha).toBe(0);

      // Starting next tide (tide > 1) resets BossDeathFx cleanly
      s.bossDeathFx.triggerBossDeath(270, 340, 44, ROAD_BOUNDS, 88, DEFAULT_ACCESSIBILITY);
      expect(s.bossDeathFx.isActive()).toBe(true);
      s.sim.phase = 'combat';
      s.consumeSimEvents([
        { type: 'tide_start', tick: 520, tide: 11, totalTides: 20, isBossTide: false },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(false);

      // Defeat run_end resets BOTH BossDeathFx and BossPresentation
      s.bossDeathFx.triggerBossDeath(270, 340, 44, ROAD_BOUNDS, 99, DEFAULT_ACCESSIBILITY);
      expect(s.bossDeathFx.isActive()).toBe(true);
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 600, outcome: 'defeat', finalTide: 11, kills: 160, score: 5200 },
      ]);
      expect(s.bossDeathFx.isActive()).toBe(false);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
    });

    it('[P1-9] emits ZERO strokePath on WebGL fast path across Boss walk-in, stagger, heat_flare, Veilcaster 3 forms & ranged_barrage (and zero strokePath on steady HUD)', () => {
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);

      // 1. Ironspine walk-in, phase stagger, heat_flare -> strict 0 strokePath & 0 strokeRect
      const zeroStrokeStates: Asher[] = [
        makeIronspineAsher({ formIndex: 1, y: 110, entranceComplete: false }),
        makeIronspineAsher({ formIndex: 2, phaseTransitionTicks: 20 }),
        makeIronspineAsher({
          formIndex: 2,
          telegraphKind: 'heat_flare',
          telegraphTicksLeft: 20,
          telegraphTotalTicks: 54,
        }),
      ];
      for (const b of zeroStrokeStates) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, b, b.x, b.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);
      }

      // 2. Ironspine lunge_surge progress ring & chevrons use WebGL triangle fast path (0 strokePath, [C4-1])
      const lungeBoss = makeIronspineAsher({
        formIndex: 3,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 18,
        telegraphTotalTicks: 45,
        surgeTicksLeft: 20,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, lungeBoss, lungeBoss.x, lungeBoss.y, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.strokeRectCount).toBe(0);

      // 3. Steady-state Boss HP bar (no warning / no phase-switch border) emits 0 strokePath & 0 strokeRect
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const steadyVeil = makeVeilcasterAsher({ y: 260, formIndex: 2 });
      s.bossPresentation.update(
        { tide: 10, tideTick: 260, pendingSpawns: [], activeBoss: steadyVeil, visualTimeMs: 300 },
        16,
        s.accessibility,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.hudGfx.strokePathCount).toBe(0);
      expect(s.hudGfx.strokeRectCount).toBe(0);
    });
  });

  describe('5. Commit #8 (Round 3 5-Class Audit Visual/HUD/Readability Fixes)', () => {
    const BG_1B_HEX = 0x1b1f27;

    function makeCrawlerFodder(id: number, x: number, y: number): Asher {
      return {
        id,
        kind: 'ash-crawler',
        name: '灰行者',
        archetype: 'crawler',
        x,
        y,
        vx: 0,
        vy: 30,
        speed: 30,
        radius: 17,
        hp: 40,
        maxHp: 40,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.2,
        contactDamage: 10,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
    }

    it('[R3 P1-4] returns dedicated frozen VEILCASTER_BUNDLE while preserving TIER2_BUNDLE for omitted ID, and appends [织盾×N] in Boss HP bar', () => {
      // Locked contract: omitted tidebringerId on Tide 10 MUST still return TIER2_BUNDLE (slagcore_colossus)
      const tier2 = getTidebringerVisualBundle(10);
      expect(tier2.silhouette).toBe('slagcore_colossus');
      expect(tier2.defaultNotches).toEqual([0.65, 0.3]);
      expect(resolveTidebringerTier(10, 'tidebringer-veilcaster')).toBe(2);

      // Dedicated VEILCASTER_BUNDLE for canonical ID (case-insensitive, zero-GC frozen reference)
      const veil = getTidebringerVisualBundle(10, 'tidebringer-veilcaster');
      const veilUpper = getTidebringerVisualBundle(5, 'TIDEBRINGER-VEILCASTER');
      expect(veil).not.toBe(tier2);
      expect(veilUpper).toBe(veil);
      expect(Object.isFrozen(veil)).toBe(true);
      expect(Object.isFrozen(veil.warning)).toBe(true);
      expect(Object.isFrozen(veil.death)).toBe(true);
      expect(Object.isFrozen(veil.formsFlash)).toBe(true);
      expect(Object.isFrozen(veil.formsSteady)).toBe(true);
      expect(Object.isFrozen(veil.defaultNotches)).toBe(true);

      // Warning palette WCAG >= 3.0:1 vs #25282f & #1b1f27 and steady <= flash luminance monotonicity
      for (const [steadyColor, flashColor] of [
        [veil.warning.edgeSteadyColor, veil.warning.edgeFlashColor],
        [veil.warning.corridorSteadyColor, veil.warning.corridorFlashColor],
      ] as const) {
        expect(wcagContrastRatio(steadyColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(flashColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(steadyColor, BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(flashColor, BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(relativeLuminance(steadyColor)).toBeLessThanOrEqual(
          relativeLuminance(flashColor) + 1e-12,
        );
      }

      expect(veil.tier).toBe(2);
      expect(veil.idPattern).toBe('tidebringer-veilcaster');
      expect(veil.defaultDisplayName).toBe('执潮者 · 灰幕');
      expect(veil.warning.defaultBannerTitle).toBe('执潮者 · 灰幕');
      expect(veil.warning.defaultBannerSubtitle).toBe('灰幕压境 · 先斩双锚破盾');
      expect(veil.visualRadiusMultiplier).toBe(1.06);
      expect(veil.defaultNotches).toEqual([0.65, 0.32]);
      expect(veil.warning.warningLeadTicks).toBe(tier2.warning.warningLeadTicks);
      expect(veil.warning.pulseHz).toBe(tier2.warning.pulseHz);
      expect(veil.warning.pulseHz).toBeLessThan(2.0);
      expect(veil.death.killHitstopMs).toBe(tier2.death.killHitstopMs);
      expect(veil.death.ashfallCurtainDurationMs).toBe(tier2.death.ashfallCurtainDurationMs);
      expect(veil.death.maxCoreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
      expect(veil.death.maxShakePx).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);

      // Distinct Veilcaster 3-form Flash palettes (icy-cyan -> amber-gold -> crimson-rose)
      expect(veil.formsFlash[1].phaseBanner).toBe('Ⅰ 灰幕织盾');
      expect(veil.formsFlash[1].barFill).toBe(0x38bdf8);
      expect(veil.formsFlash[1].barTrim).toBe(0x7dd3fc);
      expect(veil.formsFlash[1].hullFill).toBe(0x26203d);
      expect(veil.formsFlash[1].hullRim).toBe(0x7dd3fc);
      expect(veil.formsFlash[1].coreColor).toBe(0xbae6fd);

      expect(veil.formsFlash[2].phaseBanner).toBe('Ⅱ 交叉火力');
      expect(veil.formsFlash[2].barFill).toBe(0xf59e0b);
      expect(veil.formsFlash[2].barTrim).toBe(0xfbbf24);
      expect(veil.formsFlash[2].hullFill).toBe(0x351e42);
      expect(veil.formsFlash[2].hullRim).toBe(0xfbbf24);
      expect(veil.formsFlash[2].coreColor).toBe(0xfde68a);

      expect(veil.formsFlash[3].phaseBanner).toBe('Ⅲ 孤幕崩压');
      expect(veil.formsFlash[3].barFill).toBe(0xf43f5e);
      expect(veil.formsFlash[3].barTrim).toBe(0xfb7185);
      expect(veil.formsFlash[3].hullFill).toBe(0x43182e);
      expect(veil.formsFlash[3].hullRim).toBe(0xfb7185);
      expect(veil.formsFlash[3].coreColor).toBe(0xfecdd3);

      // BossPresentation zero-GC profile maps pick up VEILCASTER_BUNDLE directly
      const forms: readonly BossFormIndex[] = [1, 2, 3];
      for (const f of forms) {
        const flash = getBossFormVisualProfile(f, true, 'tidebringer-veilcaster');
        const steady = getBossFormVisualProfile(f, false, 'tidebringer-veilcaster');
        expect(flash).toBe(veil.formsFlash[f]);
        expect(steady).toBe(veil.formsSteady[f]);
        for (const key of ['barFill', 'barTrim', 'hullRim', 'coreColor', 'shieldColor', 'flashBurstColor'] as const) {
          expect(wcagContrastRatio(flash[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(flash[key], BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(relativeLuminance(steady[key])).toBeLessThanOrEqual(relativeLuminance(flash[key]) + 1e-12);
        }
      }

      // Override profile cache must NOT collide between TIER2_BUNDLE & VEILCASTER_BUNDLE
      const tier2Custom = getTidebringerFormProfile(tier2, 2, true, '自定义阶段');
      const veilCustom = getTidebringerFormProfile(veil, 2, true, '自定义阶段');
      expect(veilCustom).not.toBe(tier2Custom);
      expect(veilCustom.barFill).toBe(veil.formsFlash[2].barFill);
      expect(tier2Custom.barFill).toBe(tier2.formsFlash[2].barFill);

      // Bespoke prism death palette keeps WCAG-safe icy-cyan Flash-OFF rings
      expect(veil.death.primaryCoreColorFlash).not.toBe(tier2.death.primaryCoreColorFlash);
      expect(veil.death.secondaryShockColorFlash).not.toBe(tier2.death.secondaryShockColorFlash);
      const deathFx = new BossDeathFxController();
      deathFx.triggerBossDeath(
        270,
        360,
        44,
        ROAD_BOUNDS,
        1010,
        { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 },
        veil.death,
      );
      const offFb = deathFx.update(0, { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
      expect(offFb.nonFlashCueColor).toBe(veil.death.secondaryShockColorSteady);

      // Top Boss HP Bar readout appends [织盾×N] when shield tether is visually active
      const scene = new AshtideScene();
      const s = attachSceneMocks(scene, true);
      const boss = makeVeilcasterAsher({
        id: 1001,
        hp: 504,
        maxHp: 504,
        shield: 81,
        maxShield: 81,
        activeTetherCount: 2,
        shieldTetherReduction: 0.45,
        entranceComplete: true,
        phaseTransitionTicks: 0,
      });
      s.sim.ashers = [boss];
      s.bossPresentation.update(
        { tide: 10, tideTick: 260, pendingSpawns: [], activeBoss: boss, visualTimeMs: 300 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).toBe('504 / 504  [盾 81]  [织盾×2]');

      // Shield depleted but 1 tether still active -> still appends [织盾×1]
      boss.shield = 0;
      boss.activeTetherCount = 1;
      s.bossPresentation.update(
        { tide: 10, tideTick: 261, pendingSpawns: [], activeBoss: boss, visualTimeMs: 316 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).toBe('504 / 504  [织盾×1]');

      // Tether broken (0) -> omits [织盾×N]
      boss.activeTetherCount = 0;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).toBe('504 / 504');
    });

    it('[R3 P1-2] dispatches explicit ev.attackKind, clamps ranged_barrage laser startY at defenseLineY, and renders WCAG-safe monotonic charge_interrupt burst', () => {
      // 1. Explicit attackKind: 'barrage' at defenseLineY dispatches 3-lane barrage (108 fx tris), NOT melee (48)
      const sBarrageAtWall = attachSceneMocks(new AshtideScene(), true);
      const spitterFxSpy = vi.spyOn(sBarrageAtWall.hordeSpecialFx, 'triggerSpitterAttack');
      const spitterSfxSpy = vi.spyOn(sBarrageAtWall.soundEngine, 'playSpitterAcidSpit');
      const veilAtWall = makeVeilcasterAsher({ id: 3001, formIndex: 3, y: sBarrageAtWall.sim.world.defenseLineY });
      sBarrageAtWall.sim.ashers = [veilAtWall];
      sBarrageAtWall.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 700,
          targetId: veilAtWall.id,
          damage: 9,
          remainingHp: 91,
          sourceX: 270,
          sourceY: veilAtWall.y,
          attackKind: 'barrage',
        },
      ]);
      sBarrageAtWall.fxGfx.clear();
      sBarrageAtWall.renderWorld(1);
      const barrageTris = sBarrageAtWall.fxGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.y !== undefined &&
          Math.abs(o.y - sBarrageAtWall.sim.world.defenseLineY) <= 40,
      );
      expect(barrageTris.length).toBe(108);
      expect(spitterFxSpy).not.toHaveBeenCalled();
      expect(spitterSfxSpy).not.toHaveBeenCalled();

      // 2. Explicit attackKind: 'melee' even if knocked back above defenseLineY dispatches melee (48 fx tris), NOT barrage (108)
      const sMeleeKnockedBack = attachSceneMocks(new AshtideScene(), true);
      const bossKnocked = makeVeilcasterAsher({
        id: 3002,
        formIndex: 3,
        y: sMeleeKnockedBack.sim.world.defenseLineY - 40,
      });
      sMeleeKnockedBack.sim.ashers = [bossKnocked];
      sMeleeKnockedBack.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 701,
          targetId: bossKnocked.id,
          damage: 26,
          remainingHp: 65,
          sourceX: 270,
          sourceY: bossKnocked.y,
          attackKind: 'melee',
        },
      ]);
      sMeleeKnockedBack.fxGfx.clear();
      sMeleeKnockedBack.renderWorld(1);
      const meleeTris = sMeleeKnockedBack.fxGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.y !== undefined &&
          Math.abs(o.y - sMeleeKnockedBack.sim.world.defenseLineY) <= 40,
      );
      expect(meleeTris.length).toBe(48);

      // 2b. Explicit attackKind: 'spit' respects explicit kind even if livingAttacker is a Boss AND cleans up dead self-destruct spitters
      const sSpit = attachSceneMocks(new AshtideScene(), true);
      const spitFxSpy = vi.spyOn(sSpit.hordeSpecialFx, 'triggerSpitterAttack');
      const spitSfxSpy = vi.spyOn(sSpit.soundEngine, 'playSpitterAcidSpit');
      const spitBoss = makeVeilcasterAsher({ id: 3005, formIndex: 2, y: 400 });
      sSpit.sim.ashers = [spitBoss];
      sSpit.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 702,
          targetId: spitBoss.id,
          damage: 8,
          remainingHp: 57,
          sourceX: 270,
          sourceY: 400,
          attackKind: 'spit',
        },
      ]);
      expect(spitFxSpy).toHaveBeenCalledTimes(1);
      expect(spitSfxSpy).toHaveBeenCalledTimes(1);

      // Dead self-destruct spitter (livingAttacker === null with attackKind: 'spit') cleans up per-entity caches
      sSpit.idStringCache.set(3006, '3006');
      sSpit.hpTrailMap.set(3006, { hp: 20 });
      sSpit.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 703,
          targetId: 3006,
          damage: 12,
          remainingHp: 45,
          sourceX: 270,
          sourceY: 600,
          attackKind: 'spit',
        },
      ]);
      expect(sSpit.idStringCache.has(3006)).toBe(false);
      expect(sSpit.hpTrailMap.has(3006)).toBe(false);

      // Explicit attackKind: 'breach' clears caches and never invokes spitter FX/SFX
      const sBreach = attachSceneMocks(new AshtideScene(), true);
      const breachSpitFxSpy = vi.spyOn(sBreach.hordeSpecialFx, 'triggerSpitterAttack');
      const breachSpitSfxSpy = vi.spyOn(sBreach.soundEngine, 'playSpitterAcidSpit');
      sBreach.idStringCache.set(3007, '3007');
      sBreach.hpTrailMap.set(3007, { hp: 10 });
      sBreach.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 704,
          targetId: 3007,
          damage: 10,
          remainingHp: 35,
          sourceX: 270,
          sourceY: sBreach.sim.world.defenseLineY,
          attackKind: 'breach',
        },
      ]);
      expect(sBreach.idStringCache.has(3007)).toBe(false);
      expect(sBreach.hpTrailMap.has(3007)).toBe(false);
      expect(breachSpitFxSpy).not.toHaveBeenCalled();
      expect(breachSpitSfxSpy).not.toHaveBeenCalled();

      // 3. ranged_barrage laser sightlines NEVER invert upward when Veilcaster stands at y === defenseLineY
      const sLaser = attachSceneMocks(new AshtideScene(), true);
      const defY = sLaser.sim.world.defenseLineY;
      const veilBarrageAtWall = makeVeilcasterAsher({
        id: 3003,
        formIndex: 3,
        x: 270,
        y: defY,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 50,
      });
      sLaser.worldGfx.clear();
      sLaser.drawAsher(sLaser.worldGfx, veilBarrageAtWall, 270, defY, 1, 'elite');
      // Backing laser rails (0x0b0e14) connect (startX, startY) -> (targetX, defY); startY must be clamped <= defY - 12
      const laserRailOps = sLaser.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b0e14);
      expect(laserRailOps.length).toBe(6);
      for (const tri of laserRailOps) {
        const maxTriY = Math.max(tri.y!, tri.y1!, tri.y2!);
        const minTriY = Math.min(tri.y!, tri.y1!, tri.y2!);
        expect(maxTriY).toBeLessThanOrEqual(defY + 3);
        expect(minTriY).toBeLessThanOrEqual(defY - 10);
      }

      // 4. boss_ability 'charge_interrupt' trigger emits expanding stagger rings + sparks with WCAG >= 3.0:1 & strict [B] monotonicity
      const sampleInterruptFx = (
        spawnA11y: AccessibilitySettings,
        renderA11y: AccessibilitySettings = spawnA11y,
      ) => {
        const fresh = attachSceneMocks(new AshtideScene(), true);
        const shakeSpy = vi.spyOn(fresh.cameraShake, 'addImpulse');
        fresh.accessibility = spawnA11y;
        fresh.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 710,
            targetId: 3004,
            kind: 'tidebringer-ironspine',
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 420,
            value: 1,
          },
        ]);
        fresh.accessibility = renderA11y;
        fresh.fxGfx.clear();
        fresh.renderWorld(1);
        expect(fresh.fxGfx.strokePathCount).toBe(0);
        const fxTris = fresh.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 420) <= 60,
        );
        // Exact triangle count: 2 shock rings (28 + 28) + 10 radial sparks (20) = 76 tris
        expect(fxTris.length).toBe(76);
        let minCr = Number.POSITIVE_INFINITY;
        let minLum = Number.POSITIVE_INFINITY;
        let maxLum = 0;
        for (const op of fxTris) {
          const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
          if (cr < minCr) minCr = cr;
          const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
          if (lum < minLum) minLum = lum;
          if (lum > maxLum) maxLum = lum;
        }
        const shakeCall = shakeSpy.mock.calls[0];
        const shakeMag = typeof shakeCall?.[0] === 'number' ? shakeCall[0] : 0;
        return {
          minCr,
          minLum,
          maxLum,
          colors: new Set(fxTris.map((o) => o.color)),
          shakeMag,
        };
      };

      const a0 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const a25 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 };
      const a50 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
      const a100 = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      const i0 = sampleInterruptFx(a0);
      const i25 = sampleInterruptFx(a25);
      const i50 = sampleInterruptFx(a50);
      const i100 = sampleInterruptFx(a100);
      const iOffTo25 = sampleInterruptFx(a0, a25);
      const iOffTo50 = sampleInterruptFx(a0, a50);
      const iOnToOff = sampleInterruptFx(a100, a0);

      expect(i0.minCr).toBeGreaterThanOrEqual(3.0);
      expect(i25.minCr).toBeGreaterThanOrEqual(3.0);
      expect(i50.minCr).toBeGreaterThanOrEqual(3.0);
      expect(i100.minCr).toBeGreaterThanOrEqual(3.0);
      expect(iOffTo25.minCr).toBeGreaterThanOrEqual(3.0);
      expect(iOffTo50.minCr).toBeGreaterThanOrEqual(3.0);
      expect(iOnToOff.minCr).toBeGreaterThanOrEqual(3.0);
      expect(i0.shakeMag).toBeGreaterThan(0);
      expect(i0.shakeMag).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);
      expect(i100.shakeMag).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);
      // Verify canonical ring & spark colors in Flash-OFF (0xd4a56a rings, steady 0x5ea3cc & 0xd99226 sparks — zero raw 0x7dd3fc leak per R25-5) & Flash-ON (0x7dd3fc & 0xfbbf24)
      expect(i0.colors.has(0xd4a56a)).toBe(true);
      expect(i0.colors.has(0x5ea3cc)).toBe(true);
      expect(i0.colors.has(0x7dd3fc)).toBe(false);
      expect(i0.colors.has(0xd99226)).toBe(true);
      expect(i100.colors.has(0x7dd3fc)).toBe(true);
      expect(i100.colors.has(0xfbbf24)).toBe(true);
      // Strict [B] monotonicity: 0% <= 25% <= 50% <= 100% + mid-ring toggle bounds on BOTH minLum & maxLum
      expect(i25.minLum).toBeGreaterThanOrEqual(i0.minLum - 1e-6);
      expect(i50.minLum).toBeGreaterThanOrEqual(i25.minLum - 1e-6);
      expect(i100.minLum).toBeGreaterThanOrEqual(i50.minLum - 1e-6);
      expect(i25.maxLum).toBeGreaterThanOrEqual(i0.maxLum - 1e-6);
      expect(i50.maxLum).toBeGreaterThanOrEqual(i25.maxLum - 1e-6);
      expect(i100.maxLum).toBeGreaterThanOrEqual(i50.maxLum - 1e-6);
      expect(iOffTo25.minLum).toBeGreaterThanOrEqual(i0.minLum - 1e-6);
      expect(iOffTo25.maxLum).toBeGreaterThanOrEqual(i0.maxLum - 1e-6);
      expect(iOffTo50.minLum).toBeGreaterThanOrEqual(i0.minLum - 1e-6);
      expect(iOffTo50.maxLum).toBeGreaterThanOrEqual(i0.maxLum - 1e-6);
      expect(iOnToOff.minLum).toBeLessThanOrEqual(i100.minLum + 1e-6);
      expect(iOnToOff.maxLum).toBeLessThanOrEqual(i100.maxLum + 1e-6);
    });

    it('[R3 P1-3] unifies visual-sim guards for entering/staggering tether, escort aura, TOP_ENGAGE_Y, and corridor-parted tether beams', () => {
      // 1. Entering Boss (entranceComplete: false, y < 148): suppresses escort bulwark aura, tether beams, anchor halos, hex-aegis, and HUD [织盾×N]
      const sEnter = attachSceneMocks(new AshtideScene(), true);
      const enteringBoss = makeVeilcasterAsher({
        id: 4001,
        x: 270,
        y: 110,
        entranceComplete: false,
        escortAuraRadius: 170,
        shieldTetherReduction: 0.45,
        activeTetherCount: 2,
      });
      const husk = makeTetheredHusk(4101, 4001, 210, 290);
      sEnter.sim.ashers = [enteringBoss, husk];
      sEnter.bossPresentation.update(
        { tide: 10, tideTick: 190, pendingSpawns: [], activeBoss: enteringBoss, visualTimeMs: 200 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      sEnter.worldGfx.clear();
      sEnter.renderWorld(1);
      // Escort bulwark aura fill (0x38bdf8 alpha 0.06) suppressed while entering
      expect(sEnter.worldGfx.ops.some((o) => o.color === 0x38bdf8 && Math.abs(o.alpha - 0.06) < 0.01)).toBe(false);
      // Tether beams (0x0b1622) and midpoint/anchor diamonds (0x0b1220) suppressed
      expect(sEnter.worldGfx.ops.some((o) => o.color === 0x0b1622)).toBe(false);
      expect(sEnter.worldGfx.ops.some((o) => o.color === 0x0b1220)).toBe(false);
      // Pass 3 hex-aegis rings MUST also be suppressed while entering (identical draw count to activeTetherCount: 0)
      const enteringTetheredOps = sEnter.worldGfx.ops.length;
      const enteringTetheredCyanTris = sEnter.worldGfx.ops.filter((o) => o.color === 0x7dd3fc).length;
      enteringBoss.activeTetherCount = 0;
      sEnter.worldGfx.clear();
      sEnter.renderWorld(1);
      expect(enteringTetheredOps).toBe(sEnter.worldGfx.ops.length);
      expect(enteringTetheredCyanTris).toBe(
        sEnter.worldGfx.ops.filter((o) => o.color === 0x7dd3fc).length,
      );
      enteringBoss.activeTetherCount = 2;
      // HUD readout must NOT append [织盾×N] while entering
      sEnter.hudGfx.clear();
      sEnter.drawBossHudAndWarning(sEnter.hudGfx);
      expect(sEnter.bossBarHpLabel.text).not.toContain('织盾');

      // 2. Phase transition stagger (phaseTransitionTicks > 0): suppresses tether beams, anchor halos, hex-aegis, and HUD [织盾×N], while keeping escort aura
      const sStagger = attachSceneMocks(new AshtideScene(), true);
      const staggeringBoss = makeVeilcasterAsher({
        id: 4002,
        x: 270,
        y: 260,
        entranceComplete: true,
        phaseTransitionTicks: 24,
        escortAuraRadius: 170,
        shieldTetherReduction: 0.45,
        activeTetherCount: 2,
      });
      const staggerHusk = makeTetheredHusk(4102, 4002, 210, 290);
      sStagger.sim.ashers = [staggeringBoss, staggerHusk];
      sStagger.bossPresentation.update(
        { tide: 10, tideTick: 300, pendingSpawns: [], activeBoss: staggeringBoss, visualTimeMs: 400 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      sStagger.worldGfx.clear();
      sStagger.renderWorld(1);
      expect(sStagger.worldGfx.ops.some((o) => o.color === 0x38bdf8 && Math.abs(o.alpha - 0.06) < 0.01)).toBe(true);
      expect(sStagger.worldGfx.ops.some((o) => o.color === 0x0b1622)).toBe(false);
      expect(sStagger.worldGfx.ops.some((o) => o.color === 0x0b1220)).toBe(false);
      // Pass 3 hex-aegis rings MUST also be suppressed during phase-transition stagger
      const staggerTetheredOps = sStagger.worldGfx.ops.length;
      const staggerTetheredCyanTris = sStagger.worldGfx.ops.filter((o) => o.color === 0x7dd3fc).length;
      staggeringBoss.activeTetherCount = 0;
      sStagger.worldGfx.clear();
      sStagger.renderWorld(1);
      expect(staggerTetheredOps).toBe(sStagger.worldGfx.ops.length);
      expect(staggerTetheredCyanTris).toBe(
        sStagger.worldGfx.ops.filter((o) => o.color === 0x7dd3fc).length,
      );
      staggeringBoss.activeTetherCount = 2;
      sStagger.hudGfx.clear();
      sStagger.drawBossHudAndWarning(sStagger.hudGfx);
      expect(sStagger.bossBarHpLabel.text).not.toContain('织盾');

      // 3. Escort above TOP_ENGAGE_Y (y + radius <= 66): no tether beam pointing into Top HUD and no anchor halo
      const sTop = attachSceneMocks(new AshtideScene(), true);
      const activeBoss = makeVeilcasterAsher({ id: 4003, x: 270, y: 260, activeTetherCount: 1 });
      const aboveHudHusk = makeTetheredHusk(4103, 4003, 210, 40); // 40 + 19 = 59 <= TOP_ENGAGE_Y (66)
      sTop.sim.ashers = [activeBoss, aboveHudHusk];
      sTop.worldGfx.clear();
      sTop.renderWorld(1);
      expect(sTop.worldGfx.ops.some((o) => o.color === 0x0b1622)).toBe(false);
      expect(sTop.worldGfx.ops.some((o) => o.color === 0x0b1220)).toBe(false);

      // 4. Tether beam endpoint applies the EXACT same partingVisualOffsetX as Pass 2 when partingIntensity > 0
      const sPart = attachSceneMocks(new AshtideScene(), true);
      const partedBoss = makeVeilcasterAsher({ id: 4004, x: 270, y: 260, activeTetherCount: 1 });
      const partedHusk = makeTetheredHusk(4104, 4004, 240, 300);
      sPart.sim.ashers = [partedBoss, partedHusk];
      sPart.sim.tideState.bossWarningTicksLeft = 0;
      sPart.sim.tideState.bossWarningName = '';
      // Activate warning presentation (pending future boss) with activeBoss = null so walkIn.active = false -> partingIntensity > 0
      const presState = sPart.bossPresentation.update(
        {
          tide: 10,
          tideTick: 100,
          pendingSpawns: [
            {
              spawnAtTick: 160,
              laneX: 270,
              spec: { isBoss: true, name: '灰幕铸潮者', tidebringerId: 'tidebringer-veilcaster' },
            },
          ],
          activeBoss: null,
          visualTimeMs: 250,
        },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      const expectedOffset = computePartingVisualOffsetX(
        partedHusk.x,
        partedHusk.y,
        false,
        presState.warning.corridorLaneX,
        presState.warning.warningIntensity,
        sPart.sim.world.roadLeft,
        sPart.sim.world.roadRight,
        partedHusk.radius,
      );
      expect(Math.abs(expectedOffset)).toBeGreaterThan(15);
      const expectedPartedX = partedHusk.x + expectedOffset;

      sPart.worldGfx.clear();
      sPart.renderWorld(1);
      // Tether beam rail (0x0b1622) endpoints at y ~ partedHusk.y must match expectedPartedX (not unparted 240)
      const beamRails = sPart.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622);
      expect(beamRails.length).toBe(2);
      const escortEndVerticesX: number[] = [];
      for (const tri of beamRails) {
        const pts: ReadonlyArray<readonly [number, number]> = [
          [tri.x!, tri.y!],
          [tri.x1!, tri.y1!],
          [tri.x2!, tri.y2!],
        ];
        for (const [px, py] of pts) {
          if (Math.abs(py - partedHusk.y) <= 8) {
            escortEndVerticesX.push(px);
          }
        }
      }
      expect(escortEndVerticesX.length).toBeGreaterThan(0);
      const avgEscortBeamX =
        escortEndVerticesX.reduce((acc, v) => acc + v, 0) / escortEndVerticesX.length;
      expect(Math.abs(avgEscortBeamX - expectedPartedX)).toBeLessThan(4);
    });

    it('[R3 P2-2] skips generic white elite brackets/amber chevron on Veilcaster (keeping Ironspine intact) and draws tether anchor halos AFTER Pass 2 fodder', () => {
      // 1. Veilcaster Form 1 at lodTier='elite' emits ZERO white elite brackets (0xe6e8ec) & ZERO hardcoded amber chevron (0xf59e0b)
      const sVeil = attachSceneMocks(new AshtideScene(), true);
      const veilByKind = makeVeilcasterAsher({ id: 5001, formIndex: 1 });
      sVeil.worldGfx.clear();
      sVeil.drawAsher(sVeil.worldGfx, veilByKind, 270, 260, 1, 'elite');
      expect(sVeil.worldGfx.ops.some((o) => o.color === 0xe6e8ec)).toBe(false);
      expect(sVeil.worldGfx.ops.some((o) => o.color === 0xf59e0b)).toBe(false);

      // Also skips when identified by tidebringerId even if kind differs
      const veilById = makeVeilcasterAsher({
        id: 5002,
        kind: 'custom-veil-boss',
        tidebringerId: 'tidebringer-veilcaster',
        formIndex: 1,
      });
      sVeil.worldGfx.clear();
      sVeil.drawAsher(sVeil.worldGfx, veilById, 270, 260, 1, 'elite');
      expect(sVeil.worldGfx.ops.some((o) => o.color === 0xe6e8ec)).toBe(false);
      expect(sVeil.worldGfx.ops.some((o) => o.color === 0xf59e0b)).toBe(false);

      // Ironspine at lodTier='elite' remains UNCHANGED (still draws 0xe6e8ec brackets & 0xf59e0b chevron)
      const iron = makeIronspineAsher({ id: 5003, formIndex: 1 });
      sVeil.worldGfx.clear();
      sVeil.drawAsher(sVeil.worldGfx, iron, 270, 260, 1, 'elite');
      expect(sVeil.worldGfx.ops.some((o) => o.color === 0xe6e8ec)).toBe(true);
      expect(sVeil.worldGfx.ops.some((o) => o.color === 0xf59e0b)).toBe(true);

      // 2. Pass 2.5 Tether Anchor Halos draw AFTER Pass 2 fodder placed later in sim.ashers and BEFORE Pass 3 Boss body
      const sOrder = attachSceneMocks(new AshtideScene(), true);
      const boss = makeVeilcasterAsher({ id: 5010, x: 270, y: 260, formIndex: 1, activeTetherCount: 1 });
      const husk = makeTetheredHusk(5011, 5010, 210, 290);
      const fodderAfterHusk = makeCrawlerFodder(5012, 212, 292);
      sOrder.sim.ashers = [boss, husk, fodderAfterHusk];
      sOrder.worldGfx.clear();
      sOrder.renderWorld(1);

      const ops = sOrder.worldGfx.ops;
      const huskIdx = ops.findIndex((o) => o.color === 0x574c66 || o.color === 0x32263d);
      const fodderIdx = ops.findIndex((o, idx) => idx > huskIdx && o.color === 0x4e5460);
      const anchorHaloIdx = ops.findIndex((o, idx) => idx > fodderIdx && o.color === 0x0b1220);
      const veilHullIdx = ops.findIndex((o) => o.color === 0x26203d);

      expect(huskIdx).toBeGreaterThanOrEqual(0);
      expect(fodderIdx).toBeGreaterThan(huskIdx);
      expect(anchorHaloIdx).toBeGreaterThan(fodderIdx);
      expect(veilHullIdx).toBeGreaterThan(anchorHaloIdx);
      expect(sOrder.worldGfx.strokePathCount).toBe(0);
      // Pass 2.5 scratch arrays must be emptied after renderWorld AND cleared on handleSceneCleanup teardown
      expect(sOrder.tetheredEscortScratch.length).toBe(0);
      expect(sOrder.tetheredEscortDrawXScratch.length).toBe(0);
      expect(sOrder.tetheredEscortDrawYScratch.length).toBe(0);
      sOrder.tetheredEscortScratch.push(husk);
      sOrder.tetheredEscortDrawXScratch.push(210);
      sOrder.tetheredEscortDrawYScratch.push(290);
      sOrder.lastBossBarTetherCount = 2;
      expect(typeof sOrder.cleanupSceneLifecycle).toBe('function');
      sOrder.cleanupSceneLifecycle?.();
      expect(sOrder.tetheredEscortScratch.length).toBe(0);
      expect(sOrder.tetheredEscortDrawXScratch.length).toBe(0);
      expect(sOrder.tetheredEscortDrawYScratch.length).toBe(0);
      expect(sOrder.lastBossBarTetherCount).toBe(-1);
    });
  });

  describe('6. Commit #11: Breachfang #3 Visuals, Charge-Interrupt Progress Arc & R24-4 / R24-5 Fixes', () => {
    const BG_1B_HEX = 0x1b1f27;
    const FLASH_LEVELS = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;

    function lerpRgbHex(fromHex: number, toHex: number, t: number): number {
      const u = Math.max(0, Math.min(1, t));
      const r = Math.round(((fromHex >>> 16) & 0xff) + (((toHex >>> 16) & 0xff) - ((fromHex >>> 16) & 0xff)) * u);
      const g = Math.round(((fromHex >>> 8) & 0xff) + (((toHex >>> 8) & 0xff) - ((fromHex >>> 8) & 0xff)) * u);
      const b = Math.round((fromHex & 0xff) + ((toHex & 0xff) - (fromHex & 0xff)) * u);
      return ((r << 16) | (g << 8) | b) >>> 0;
    }

    function makeFlashA11y(fi: number): AccessibilitySettings {
      return {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: fi > 0,
        flashIntensity: fi,
      };
    }

    it('1. returns dedicated frozen BREACHFANG_BUNDLE (preserving TIER3_BUNDLE for omitted ID), WCAG >= 3.0:1 & monotonic across forms/warning/death, and BossPresentation parity', () => {
      // Locked contract: omitted tidebringerId on Tide 15 MUST still return TIER3_BUNDLE (abyssal_broodlord)
      const tier3 = getTidebringerVisualBundle(15);
      expect(tier3.silhouette).toBe('abyssal_broodlord');
      expect(tier3.defaultNotches).toEqual([0.65, 0.3]);
      expect(resolveTidebringerTier(15, 'tidebringer-breachfang')).toBe(3);

      // Dedicated BREACHFANG_BUNDLE for canonical ID (case-insensitive, zero-GC frozen reference)
      const breach = getTidebringerVisualBundle(15, 'tidebringer-breachfang');
      const breachUpper = getTidebringerVisualBundle(5, 'TIDEBRINGER-BREACHFANG');
      expect(breach).toBe(BREACHFANG_BUNDLE);
      expect(breach).not.toBe(tier3);
      expect(breachUpper).toBe(breach);
      expect(Object.isFrozen(breach)).toBe(true);
      expect(Object.isFrozen(breach.warning)).toBe(true);
      expect(Object.isFrozen(breach.death)).toBe(true);
      expect(Object.isFrozen(breach.formsFlash)).toBe(true);
      expect(Object.isFrozen(breach.formsSteady)).toBe(true);
      expect(Object.isFrozen(breach.defaultNotches)).toBe(true);

      expect(breach.tier).toBe(3);
      expect(breach.idPattern).toBe('tidebringer-breachfang');
      expect(breach.silhouette).toBe('breachfang_ram');
      expect(breach.defaultDisplayName).toBe('执潮者 · 蚀壁');
      expect(breach.warning.defaultBannerTitle).toBe('执潮者 · 蚀壁');
      expect(breach.warning.defaultBannerSubtitle).toBe('熔牙高频冲锋 · 趁蓄力前摇红线集火打断');
      expect(breach.visualRadiusMultiplier).toBe(1.12);
      expect(breach.defaultNotches).toEqual([0.65, 0.3]);

      // Tier 3 warning/hitstop/ashfall/5-stage death pool counts (46 scrap / 18 smoke)
      expect(breach.warning.warningLeadTicks).toBe(tier3.warning.warningLeadTicks);
      expect(breach.warning.pulseHz).toBe(tier3.warning.pulseHz);
      expect(breach.warning.pulseHz).toBeLessThan(2.0);
      expect(breach.warning.doubleCorridorRails).toBe(true);
      expect(breach.death.killHitstopMs).toBe(tier3.death.killHitstopMs);
      expect(breach.death.totalDurationMs).toBe(tier3.death.totalDurationMs);
      expect(breach.death.detonationTimestampsMs.length).toBe(5);
      expect(breach.death.detonationStageKinds.length).toBe(5);
      expect(breach.death.scrapCount).toBe(46);
      expect(breach.death.smokeCount).toBe(18);
      expect(breach.death.ashfallCurtainDurationMs).toBe(tier3.death.ashfallCurtainDurationMs);
      expect(breach.death.maxCoreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
      expect(breach.death.maxShakePx).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);
      expect(breach.death.primaryCoreColorFlash).not.toBe(tier3.death.primaryCoreColorFlash);
      expect(breach.death.secondaryShockColorFlash).not.toBe(tier3.death.secondaryShockColorFlash);

      // Exact §4.3 phase banners & molten siege-ram Flash palettes
      expect(breach.formsFlash[1].phaseBanner).toBe('Ⅰ 锋牙突进');
      expect(breach.formsFlash[1].barFill).toBe(0xf97316);
      expect(breach.formsFlash[1].barTrim).toBe(0xfb923c);
      expect(breach.formsFlash[1].hullFill).toBe(0x3a2018);
      expect(breach.formsFlash[1].hullRim).toBe(0xfb923c);
      expect(breach.formsFlash[1].coreColor).toBe(0xfed7aa);

      expect(breach.formsFlash[2].phaseBanner).toBe('Ⅱ 炽喉裂锋');
      expect(breach.formsFlash[2].barFill).toBe(0xf59e0b);
      expect(breach.formsFlash[2].barTrim).toBe(0xfde047);
      expect(breach.formsFlash[2].hullFill).toBe(0x451a14);
      expect(breach.formsFlash[2].hullRim).toBe(0xfbbf24);
      expect(breach.formsFlash[2].coreColor).toBe(0xffedd5);

      expect(breach.formsFlash[3].phaseBanner).toBe('Ⅲ 终段碾壁');
      expect(breach.formsFlash[3].barFill).toBe(0xef4444);
      expect(breach.formsFlash[3].barTrim).toBe(0xfde047);
      expect(breach.formsFlash[3].hullFill).toBe(0x4c1414);
      expect(breach.formsFlash[3].hullRim).toBe(0xfde047);
      expect(breach.formsFlash[3].coreColor).toBe(0xfef08a);

      // WCAG >= 3.0:1 vs #25282f / #1b1f27 / #0b0e14 AND strict 0% <= 5% <= 10% <= 25% <= 50% <= 100% monotonicity across warning, forms, and death
      const checkMonotonicPair = (label: string, steadyColor: number, flashColor: number) => {
        let prevLum = -1;
        for (const fi of FLASH_LEVELS) {
          const c = lerpRgbHex(steadyColor, flashColor, fi);
          expect(wcagContrastRatio(c, BOSS_ASPHALT_HEX), `${label} fi=${fi} vs asphalt`).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(c, BG_1B_HEX), `${label} fi=${fi} vs #1b1f27`).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(c, BOSS_BAR_TROUGH_HEX), `${label} fi=${fi} vs trough`).toBeGreaterThanOrEqual(3.0);
          const lum = relativeLuminance(c);
          expect(lum, `${label} lum monotonic at fi=${fi}`).toBeGreaterThanOrEqual(prevLum - 1e-12);
          prevLum = lum;
        }
      };

      checkMonotonicPair('warning.edge', breach.warning.edgeSteadyColor, breach.warning.edgeFlashColor);
      checkMonotonicPair('warning.corridor', breach.warning.corridorSteadyColor, breach.warning.corridorFlashColor);
      checkMonotonicPair('death.primaryCore', breach.death.primaryCoreColorSteady, breach.death.primaryCoreColorFlash);
      checkMonotonicPair('death.secondaryShock', breach.death.secondaryShockColorSteady, breach.death.secondaryShockColorFlash);

      const forms: readonly BossFormIndex[] = [1, 2, 3];
      for (const f of forms) {
        const flash = getBossFormVisualProfile(f, true, 'tidebringer-breachfang');
        const steady = getBossFormVisualProfile(f, false, 'tidebringer-breachfang');
        expect(flash).toBe(breach.formsFlash[f]);
        expect(steady).toBe(breach.formsSteady[f]);
        expect(relativeLuminance(steady.hullFill)).toBeLessThanOrEqual(relativeLuminance(flash.hullFill) + 1e-12);
        for (const key of ['barFill', 'barTrim', 'hullRim', 'coreColor', 'shieldColor', 'flashBurstColor'] as const) {
          checkMonotonicPair(`form${f}.${key}`, steady[key], flash[key]);
        }
      }

      // Override profile cache must NOT collide between TIER3_BUNDLE & BREACHFANG_BUNDLE
      const tier3Custom = getTidebringerFormProfile(tier3, 2, true, '自定义阶段');
      const breachCustom = getTidebringerFormProfile(breach, 2, true, '自定义阶段');
      expect(breachCustom).not.toBe(tier3Custom);
      expect(breachCustom.barFill).toBe(breach.formsFlash[2].barFill);

      // BossPresentation identity, subtitle, onPhaseChange, and resetForNewTide parity
      expect(formatBossDisplayName('蚀壁冲潮者', 'tidebringer-breachfang')).toBe('执潮者 · 蚀壁');
      expect(formatBossDisplayName(undefined, 'tidebringer-breachfang')).toBe('执潮者 · 蚀壁');
      expect(formatBossWarningSubtitle('蚀壁冲潮者', 'tidebringer-breachfang')).toBe(
        '熔牙高频冲锋 · 趁蓄力前摇红线集火打断',
      );
      expect(formatBossWarningSubtitle('蚀壁冲潮者')).toBe('熔牙高频冲锋 · 趁蓄力前摇红线集火打断');

      const ctrl = new BossPresentationController();
      const b2 = ctrl.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, 'tidebringer-breachfang');
      expect(b2.formLabel).toBe('Ⅱ 炽喉裂锋');
      expect(b2.phaseCalloutText).toBe('形态二 · 炽喉裂锋');
      expect(b2.shatteredNotchRatio).toBe(0.65);
      expect(b2.profile).toBe(breach.formsFlash[2]);

      const b3 = ctrl.onPhaseChange(2, 3, DEFAULT_ACCESSIBILITY, 'tidebringer-breachfang');
      expect(b3.formLabel).toBe('Ⅲ 终段碾壁');
      expect(b3.phaseCalloutText).toBe('形态三 · 终段碾壁');
      expect(b3.shatteredNotchRatio).toBe(0.3);
      expect(b3.profile).toBe(breach.formsFlash[3]);

      const warnState = ctrl.update(
        makePresInput({
          tide: 15,
          tideTick: 80,
          visualTimeMs: 400,
          pendingSpawns: [
            {
              spawnAtTick: 180,
              laneX: 270,
              spec: { isBoss: true, name: '蚀壁冲潮者', tidebringerId: 'tidebringer-breachfang' },
            },
          ],
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(warnState.warning.bannerTitle).toBe('执潮者 · 蚀壁');
      expect(warnState.warning.bannerSubtitle).toBe('熔牙高频冲锋 · 趁蓄力前摇红线集火打断');

      const resetState = ctrl.update(
        makePresInput({ tide: 16, tideTick: 0, visualTimeMs: 416 }),
        BOSS_FIXED_DT_MS,
      );
      expect(resetState.warning.bannerTitle).toBe('执潮者');
      expect(resetState.bar.displayName).toBe('执潮者');
    });

    it('2. [R24-4] BossDeathFxController secondary shock rings across ALL tiers T1-T4 + VEILCASTER + BREACHFANG are strictly monotonic (0%<=5%<=10%<=25%<=50%<=100%) & WCAG >= 3.0:1 at dt=0, 16, 150ms', () => {
      const breachBundle = getTidebringerVisualBundle(15, 'tidebringer-breachfang');
      const cases = [
        { label: 'T1-default', profile: undefined },
        { label: 'T1-ironspine', profile: TIDEBRINGER_VISUAL_BUNDLES[1].death },
        { label: 'T2-slagcore', profile: TIDEBRINGER_VISUAL_BUNDLES[2].death },
        { label: 'T2-veilcaster', profile: VEILCASTER_BUNDLE.death },
        { label: 'T3-abyssal', profile: TIDEBRINGER_VISUAL_BUNDLES[3].death },
        { label: 'T3-breachfang', profile: breachBundle.death },
        { label: 'T4-sovereign', profile: TIDEBRINGER_VISUAL_BUNDLES[4].death },
      ] as const;

      for (const c of cases) {
        for (const dtSample of [0, 16, 150] as const) {
          const ringsByLevel: Array<Array<{ stageIndex: number; lum: number; cr: number; elapsedMs: number }>> = [];
          for (const fi of FLASH_LEVELS) {
            const a11y = makeFlashA11y(fi);
            const fx = new BossDeathFxController();
            fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202615, a11y, c.profile);
            const fb = fx.update(dtSample, a11y);
            if (fi === 0 && dtSample <= 16) {
              const cueCr = blendedContrastRatio(
                fb.nonFlashCueColor,
                Math.min(0.62, fb.nonFlashCueAlpha * (0.62 / 0.72)),
                BOSS_ASPHALT_HEX,
              );
              expect(cueCr, `${c.label} dt=${dtSample} 0% cue CR`).toBeGreaterThanOrEqual(3.0);
            }
            const activeRings = fx.getActiveRingsView();
            expect(activeRings.length, `${c.label} dt=${dtSample} fi=${fi} active rings`).toBeGreaterThan(0);
            ringsByLevel.push(
              activeRings.map((ring) => ({
                stageIndex: ring.stageIndex,
                lum: relativeLuminance(blendOverBg(ring.color, ring.alpha, BOSS_ASPHALT_HEX)),
                cr: blendedContrastRatio(ring.color, ring.alpha, BOSS_ASPHALT_HEX),
                elapsedMs: ring.elapsedMs,
              })),
            );
          }

          const ringCount = ringsByLevel[0]!.length;
          for (let rIdx = 0; rIdx < ringCount; rIdx += 1) {
            let prevLum = -1;
            for (let lvl = 0; lvl < FLASH_LEVELS.length; lvl += 1) {
              const sample = ringsByLevel[lvl]![rIdx]!;
              const fi = FLASH_LEVELS[lvl]!;
              if (sample.elapsedMs <= 16) {
                expect(
                  sample.cr,
                  `${c.label} dt=${dtSample} stage=${sample.stageIndex} fi=${fi} WCAG CR`,
                ).toBeGreaterThanOrEqual(3.0);
              }
              expect(
                sample.lum,
                `${c.label} dt=${dtSample} stage=${sample.stageIndex} lum monotonic at fi=${fi}`,
              ).toBeGreaterThanOrEqual(prevLum - 1e-6);
              prevLum = sample.lum;
            }
          }
        }
      }
    });

    it('3. [R24-5] Boss turret_hit (melee & barrage) sparks satisfy 0%<=5%<=10%<=25%<=50%<=100% min/max luminance monotonicity, WCAG >= 3.0:1, and Flash-OFF 0xf87171 remap', () => {
      for (const hitKind of ['melee', 'barrage'] as const) {
        const sampleSparks = (
          spawnA11y: AccessibilitySettings,
          renderA11y: AccessibilitySettings = spawnA11y,
          isolateSparksOnly = true,
        ) => {
          const fresh = attachSceneMocks(new AshtideScene(), true);
          fresh.accessibility = spawnA11y;
          const attacker = makeBreachfangAsher({
            id: 6100,
            y: hitKind === 'melee' ? fresh.sim.world.defenseLineY : 380,
          });
          fresh.sim.ashers = [attacker];
          fresh.consumeSimEvents([
            {
              type: 'turret_hit',
              tick: 800,
              targetId: attacker.id,
              damage: hitKind === 'melee' ? 38 : 6,
              remainingHp: 62,
              sourceX: 270,
              sourceY: attacker.y,
              attackKind: hitKind,
            },
          ]);
          if (isolateSparksOnly) {
            for (const ring of fresh.impactRings) {
              ring.active = false;
            }
          }
          fresh.accessibility = renderA11y;
          fresh.fxGfx.clear();
          fresh.renderWorld(1);
          const tris = fresh.fxGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              o.y !== undefined &&
              Math.abs(o.y - fresh.sim.world.defenseLineY) <= 40,
          );
          const expectedMin = isolateSparksOnly ? (hitKind === 'melee' ? 20 : 24) : hitKind === 'melee' ? 48 : 108;
          expect(tris.length, `${hitKind} (sparksOnly=${isolateSparksOnly}) tri count`).toBe(expectedMin);
          let minCr = Number.POSITIVE_INFINITY;
          let minLum = Number.POSITIVE_INFINITY;
          let maxLum = 0;
          for (const op of tris) {
            const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
            if (cr < minCr) minCr = cr;
            const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
            if (lum < minLum) minLum = lum;
            if (lum > maxLum) maxLum = lum;
          }
          return { minCr, minLum, maxLum };
        };

        for (const sparksOnly of [true, false] as const) {
          let prevMin = -1;
          let prevMax = -1;
          for (const fi of FLASH_LEVELS) {
            const res = sampleSparks(makeFlashA11y(fi), makeFlashA11y(fi), sparksOnly);
            expect(res.minCr, `${hitKind} sparksOnly=${sparksOnly} fi=${fi} CR`).toBeGreaterThanOrEqual(3.0);
            expect(
              res.minLum,
              `${hitKind} sparksOnly=${sparksOnly} minLum monotonic at fi=${fi}`,
            ).toBeGreaterThanOrEqual(prevMin - 1e-6);
            expect(
              res.maxLum,
              `${hitKind} sparksOnly=${sparksOnly} maxLum monotonic at fi=${fi}`,
            ).toBeGreaterThanOrEqual(prevMax - 1e-6);
            prevMin = res.minLum;
            prevMax = res.maxLum;
          }
        }

        // Mid-flight toggles: 0% -> 5%, 0% -> 50%, 100% -> 0%
        const s0 = sampleSparks(makeFlashA11y(0), makeFlashA11y(0), true);
        const s100 = sampleSparks(makeFlashA11y(1), makeFlashA11y(1), true);
        const sOffTo05 = sampleSparks(makeFlashA11y(0), makeFlashA11y(0.05), true);
        const sOnToOff = sampleSparks(makeFlashA11y(1), makeFlashA11y(0), true);
        expect(sOffTo05.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOnToOff.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOffTo05.minLum).toBeGreaterThanOrEqual(s0.minLum - 1e-6);
        expect(sOnToOff.maxLum).toBeLessThanOrEqual(s100.maxLum + 1e-6);
      }

      // Direct renderParticles Flash-OFF remap + full 0%..100% WCAG & monotonicity check for legacy 0xf87171 spark particles
      const sRemap = attachSceneMocks(new AshtideScene(), true);
      let prevLegacyLum = -1;
      for (const fi of FLASH_LEVELS) {
        for (const p of sRemap.particles) {
          p.active = false;
        }
        const slot = sRemap.particles[0]!;
        slot.active = true;
        slot.kind = 'spark';
        slot.color = 0xf87171;
        slot.alpha = 1;
        slot.x = 270;
        slot.y = 400;
        slot.vx = 0;
        slot.vy = -120;
        slot.size = 4;
        sRemap.accessibility = makeFlashA11y(fi);
        sRemap.fxGfx.clear();
        sRemap.renderWorld(1);
        const remappedTris = sRemap.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 400) <= 30,
        );
        expect(remappedTris.length, `0xf87171 spark tris at fi=${fi}`).toBeGreaterThanOrEqual(2);
        if (fi === 0) {
          expect(remappedTris.every((o) => o.color === 0xf47070)).toBe(true);
          expect(remappedTris.some((o) => o.color === 0xf87171 || o.color === 0xfca5a5)).toBe(false);
        } else if (fi === 1) {
          expect(remappedTris.every((o) => o.color === 0xfca5a5)).toBe(true);
        }
        const op = remappedTris[0]!;
        expect(
          blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX),
          `0xf87171 spark WCAG at fi=${fi}`,
        ).toBeGreaterThanOrEqual(3.0);
        const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
        expect(lum, `0xf87171 spark lum monotonic at fi=${fi}`).toBeGreaterThanOrEqual(
          prevLegacyLum - 1e-6,
        );
        prevLegacyLum = lum;
      }
    });

    it('4. renders Breachfang 3-form silhouette (zero white brackets, zero WebGL strokePath), monotonic semicircular charge-interrupt arc (0%->50%->90%), stagger halo + [破招僵直] HUD, and wires charge_interrupt SFX', () => {
      const s = attachSceneMocks(new AshtideScene(), true);

      // 4A. Forms 1/2/3 bespoke Breachfang hulls, zero white elite brackets (0xe6e8ec), zero generic chevron (0xf59e0b), zero WebGL strokePath/strokeRect
      const expectedFills = [0x3a2018, 0x451a14, 0x4c1414] as const;
      for (let f = 1; f <= 3; f += 1) {
        const bf = makeBreachfangAsher({
          formIndex: f,
          telegraphKind: f !== 2 ? 'lunge_surge' : 'heat_flare',
          telegraphTicksLeft: 24,
          telegraphTotalTicks: 50,
          telegraphDamageTaken: f !== 2 ? 18 : 0,
          chargeInterruptThresholdRatio: f === 3 ? 0.08 : f === 1 ? 0.06 : 0,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bf, 270, 260, 1, 'elite');
        expect(s.worldGfx.ops.some((o) => o.color === expectedFills[f - 1]), `Form ${f} hullFill`).toBe(true);
        expect(s.worldGfx.ops.some((o) => o.color === 0xe6e8ec), `Form ${f} no white elite brackets`).toBe(false);
        expect(s.worldGfx.ops.some((o) => o.color === 0xf59e0b), `Form ${f} no generic amber chevron`).toBe(false);
        expect(s.worldGfx.strokePathCount, `Form ${f} zero WebGL strokePath`).toBe(0);
        expect(s.worldGfx.strokeRectCount, `Form ${f} zero WebGL strokeRect`).toBe(0);
      }

      // Also verify Breachfang identified via tidebringerId skips generic brackets
      const bfById = makeBreachfangAsher({
        kind: 'custom-breach-boss',
        tidebringerId: 'tidebringer-breachfang',
        formIndex: 1,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bfById, 270, 260, 1, 'elite');
      expect(s.worldGfx.ops.some((o) => o.color === 0xe6e8ec)).toBe(false);

      // 4B. Semicircular charge-interrupt progress arc grows monotonically 0% -> 50% -> 90% telegraphDamageTaken
      const sampleInterruptArc = (damagePct: number, formIndex: 1 | 3, a11y: AccessibilitySettings) => {
        s.accessibility = a11y;
        const thresholdRatio = formIndex === 3 ? 0.08 : 0.06;
        const maxHp = 600;
        const thresholdHp = maxHp * thresholdRatio;
        const bf = makeBreachfangAsher({
          formIndex,
          maxHp,
          hp: maxHp,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 25,
          telegraphTotalTicks: 51,
          telegraphDamageTaken: thresholdHp * damagePct,
          chargeInterruptThresholdRatio: thresholdRatio,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bf, 270, 260, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const troughTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b0e14);
        const rimTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x94a3b8);
        const fillColor = a11y.flashEnabled && a11y.flashIntensity > 0 ? 0xfde047 : 0xd99226;
        // Isolate arc fill triangles sitting along the prow arc radius (dist from (270, 260) >= r + 10)
        const r = 44;
        const fillTris = s.worldGfx.ops.filter((o) => {
          if (o.op !== 'tri' || o.color !== fillColor || o.x === undefined || o.y === undefined) {
            return false;
          }
          const d = Math.hypot(o.x - 270, o.y - 260);
          return d >= r + 11 && o.y > 260;
        });
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const t of troughTris) {
          minY = Math.min(minY, t.y!, t.y1!, t.y2!);
          maxY = Math.max(maxY, t.y!, t.y1!, t.y2!);
        }
        return { troughTris, rimTris, fillTris, troughSpanY: maxY - minY };
      };

      const arc0 = sampleInterruptArc(0, 1, DEFAULT_ACCESSIBILITY);
      const arc50 = sampleInterruptArc(0.5, 1, DEFAULT_ACCESSIBILITY);
      const arc90 = sampleInterruptArc(0.9, 1, DEFAULT_ACCESSIBILITY);
      const arc90Form3 = sampleInterruptArc(0.9, 3, DEFAULT_ACCESSIBILITY);

      expect(arc0.troughTris.length).toBeGreaterThanOrEqual(16);
      expect(arc0.rimTris.length).toBeGreaterThanOrEqual(16);
      expect(arc0.fillTris.length).toBe(0);
      expect(arc50.fillTris.length).toBeGreaterThan(0);
      expect(arc90.fillTris.length).toBeGreaterThan(arc50.fillTris.length);
      // Form 3 (8% threshold) arc trough is thicker than Form 1 (6% threshold)
      expect(arc90Form3.troughSpanY).toBeGreaterThan(arc90.troughSpanY);

      // Interrupt progress arc fill WCAG >= 3.0:1 & monotonic 0% <= 5% <= 10% <= 25% <= 50% <= 100%
      let prevArcLum = -1;
      for (const fi of FLASH_LEVELS) {
        const res = sampleInterruptArc(0.75, 1, makeFlashA11y(fi));
        expect(res.fillTris.length).toBeGreaterThan(0);
        const op = res.fillTris[0]!;
        expect(blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
        expect(lum, `interrupt arc fill lum monotonic at fi=${fi}`).toBeGreaterThanOrEqual(prevArcLum - 1e-6);
        prevArcLum = lum;
      }

      // 4C. Vulnerable interrupt stagger visual (chargeInterruptStaggerTicks > 0, shield=0 to isolate halo from shield arc):
      // cyan-gold fracture halo + recoil skids, WCAG & monotonic, plus HUD [破招僵直] & teardown cleanup
      let prevStaggerLum = -1;
      for (const fi of FLASH_LEVELS) {
        s.accessibility = makeFlashA11y(fi);
        const staggered = makeBreachfangAsher({
          formIndex: 1,
          shield: 0,
          maxShield: 108,
          chargeInterruptStaggerTicks: 42,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, staggered, 270, 260, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const cyanHex = fi > 0 ? 0x7dd3fc : 0x5ea3cc;
        const goldHex = fi > 0 ? 0xfbbf24 : 0xd99226;
        const skidHex = fi > 0 ? 0xcbd5e1 : 0x94a3b8;
        const cyanOp = s.worldGfx.ops.find((o) => o.op === 'tri' && o.color === cyanHex);
        const goldOp = s.worldGfx.ops.find((o) => o.op === 'tri' && o.color === goldHex);
        const skidOp = s.worldGfx.ops.find((o) => o.op === 'tri' && o.color === skidHex);
        expect(cyanOp, `stagger cyan halo at fi=${fi}`).toBeDefined();
        expect(goldOp, `stagger gold fracture halo/spikes at fi=${fi}`).toBeDefined();
        expect(skidOp, `stagger recoil skid marks at fi=${fi}`).toBeDefined();
        expect(blendedContrastRatio(cyanOp!.color, cyanOp!.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        const lum = relativeLuminance(blendOverBg(cyanOp!.color, cyanOp!.alpha, BOSS_ASPHALT_HEX));
        expect(lum, `stagger halo lum monotonic at fi=${fi}`).toBeGreaterThanOrEqual(prevStaggerLum - 1e-6);
        prevStaggerLum = lum;
      }

      // Top Boss HP Bar readout appends [破招僵直] while staggered, clears when stagger ends, and resets on scene cleanup
      s.accessibility = DEFAULT_ACCESSIBILITY;
      const bossStaggerHud = makeBreachfangAsher({
        id: 1505,
        hp: 540,
        maxHp: 600,
        shield: 0,
        maxShield: 108,
        chargeInterruptStaggerTicks: 30,
      });
      s.sim.ashers = [bossStaggerHud];
      s.bossPresentation.update(
        { tide: 15, tideTick: 320, pendingSpawns: [], activeBoss: bossStaggerHud, visualTimeMs: 500 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).toBe('540 / 600  [破招僵直]');
      expect(s.lastBossBarInterruptStagger).toBe(true);

      bossStaggerHud.chargeInterruptStaggerTicks = 0;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).toBe('540 / 600');
      expect(s.lastBossBarInterruptStagger).toBe(false);

      // Re-latch stagger and verify handleSceneCleanup resets lastBossBarInterruptStagger cleanly
      bossStaggerHud.chargeInterruptStaggerTicks = 20;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.lastBossBarInterruptStagger).toBe(true);
      expect(typeof s.cleanupSceneLifecycle).toBe('function');
      s.cleanupSceneLifecycle?.();
      expect(s.lastBossBarInterruptStagger).toBe(false);

      // 4D. boss_ability 'charge_interrupt' trigger calls soundEngine.playBossAbility('charge_interrupt', 'trigger') once
      // AND dispatchAudioEvents filters out charge_interrupt:trigger while forwarding sibling events to soundEngine.consumeSimEvents
      const sAudio = attachSceneMocks(new AshtideScene(), true);
      const abilitySfxSpy = vi.spyOn(sAudio.soundEngine, 'playBossAbility');
      const consumeAudioSpy = vi.spyOn(sAudio.soundEngine, 'consumeSimEvents');
      const chargeInterruptEv: SimEvent = {
        type: 'boss_ability',
        tick: 850,
        targetId: 1505,
        kind: 'tidebringer-breachfang',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 270,
        y: 340,
        value: 95,
      };
      const siblingEv: SimEvent = {
        type: 'boss_ability',
        tick: 850,
        targetId: 1505,
        kind: 'tidebringer-breachfang',
        abilityKind: 'lunge_surge',
        phase: 'telegraph',
        x: 270,
        y: 340,
        value: 51,
      };
      sAudio.consumeSimEvents([chargeInterruptEv, siblingEv]);
      expect(abilitySfxSpy).toHaveBeenCalledTimes(1);
      expect(abilitySfxSpy).toHaveBeenCalledWith('charge_interrupt', 'trigger');
      expect(consumeAudioSpy).toHaveBeenCalledTimes(1);
      const forwardedEvents = consumeAudioSpy.mock.calls[0]![0];
      expect(
        forwardedEvents.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        ),
      ).toBe(false);
      expect(forwardedEvents).toContainEqual(siblingEv);
    });
  });

  describe('7. Commit #13: R25-5 / R25-7 & 5-Class Render/HUD/Perf Audit Fixes ([P1-3, P2-1, P2-2, P2-4])', () => {
    const FLASH_LEVELS = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;

    function makeFlashA11y(fi: number): AccessibilitySettings {
      return {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: fi > 0,
        flashIntensity: fi,
      };
    }

    it('1. [R25-5] charge_interrupt sparks/rings & shield_tether shards/rings are strictly WCAG >= 3.0:1 & monotonic across 0%..100% and mid-flight [B] toggles (preserving 0xffd84a crit shards)', () => {
      // 1A. charge_interrupt sparks & impact rings
      const sampleChargeInterrupt = (
        spawnA11y: AccessibilitySettings,
        renderA11y: AccessibilitySettings = spawnA11y,
        isolateParticlesOnly = true,
      ) => {
        const fresh = attachSceneMocks(new AshtideScene(), true);
        fresh.accessibility = spawnA11y;
        fresh.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 910,
            targetId: 1501,
            kind: 'tidebringer-breachfang',
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 500,
            value: 95,
          },
        ]);
        if (isolateParticlesOnly) {
          for (const ring of fresh.impactRings) {
            ring.active = false;
          }
        }
        fresh.accessibility = renderA11y;
        fresh.fxGfx.clear();
        fresh.renderWorld(1);
        const tris = fresh.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 500) <= 60,
        );
        expect(tris.length, `charge_interrupt tri count (particlesOnly=${isolateParticlesOnly})`).toBe(
          isolateParticlesOnly ? 20 : 76,
        );
        let minCr = Number.POSITIVE_INFINITY;
        let minLum = Number.POSITIVE_INFINITY;
        let maxLum = 0;
        for (const op of tris) {
          const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
          if (cr < minCr) minCr = cr;
          const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
          if (lum < minLum) minLum = lum;
          if (lum > maxLum) maxLum = lum;
        }
        return { minCr, minLum, maxLum, tris };
      };

      for (const particlesOnly of [true, false] as const) {
        let prevMin = -1;
        let prevMax = -1;
        for (const fi of FLASH_LEVELS) {
          const res = sampleChargeInterrupt(makeFlashA11y(fi), makeFlashA11y(fi), particlesOnly);
          expect(res.minCr, `charge_interrupt particlesOnly=${particlesOnly} fi=${fi} CR`).toBeGreaterThanOrEqual(3.0);
          expect(
            res.minLum,
            `charge_interrupt particlesOnly=${particlesOnly} minLum monotonic at fi=${fi}`,
          ).toBeGreaterThanOrEqual(prevMin - 1e-6);
          expect(
            res.maxLum,
            `charge_interrupt particlesOnly=${particlesOnly} maxLum monotonic at fi=${fi}`,
          ).toBeGreaterThanOrEqual(prevMax - 1e-6);
          if (fi === 0 && particlesOnly) {
            expect(res.tris.some((t) => t.color === 0x7dd3fc), 'Flash-OFF must not emit raw 0x7dd3fc sparks').toBe(false);
            expect(res.tris.some((t) => t.color === 0x5ea3cc), 'Flash-OFF emits steady 0x5ea3cc cyan sparks').toBe(true);
          }
          prevMin = res.minLum;
          prevMax = res.maxLum;
        }
      }

      // Mid-flight [B] toggles for charge_interrupt (both sparks alone and sparks + impactRings)
      for (const particlesOnly of [true, false] as const) {
        const s0 = sampleChargeInterrupt(makeFlashA11y(0), makeFlashA11y(0), particlesOnly);
        const s100 = sampleChargeInterrupt(makeFlashA11y(1), makeFlashA11y(1), particlesOnly);
        const sOffTo05 = sampleChargeInterrupt(makeFlashA11y(0), makeFlashA11y(0.05), particlesOnly);
        const sOffTo50 = sampleChargeInterrupt(makeFlashA11y(0), makeFlashA11y(0.5), particlesOnly);
        const sOnToOff = sampleChargeInterrupt(makeFlashA11y(1), makeFlashA11y(0), particlesOnly);
        expect(sOffTo05.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOffTo50.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOnToOff.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOffTo05.minLum).toBeGreaterThanOrEqual(s0.minLum - 1e-6);
        expect(sOffTo50.minLum).toBeGreaterThanOrEqual(sOffTo05.minLum - 1e-6);
        expect(sOnToOff.maxLum).toBeLessThanOrEqual(s100.maxLum + 1e-6);
        expect(sOnToOff.maxLum).toBeLessThanOrEqual(s0.maxLum + 1e-6);
      }

      // 1B. shield_tether shards & impact ring
      const sampleShieldTether = (
        spawnA11y: AccessibilitySettings,
        renderA11y: AccessibilitySettings = spawnA11y,
        isolateParticlesOnly = true,
      ) => {
        const fresh = attachSceneMocks(new AshtideScene(), true);
        fresh.accessibility = spawnA11y;
        fresh.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 920,
            targetId: 1001,
            kind: 'tidebringer-veilcaster',
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: 270,
            y: 500,
            value: 0,
          },
        ]);
        if (isolateParticlesOnly) {
          for (const ring of fresh.impactRings) {
            ring.active = false;
          }
        }
        fresh.accessibility = renderA11y;
        fresh.fxGfx.clear();
        fresh.renderWorld(1);
        const tris = fresh.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 500) <= 60,
        );
        expect(tris.length, `shield_tether tri count (particlesOnly=${isolateParticlesOnly})`).toBe(
          isolateParticlesOnly ? 20 : 48,
        );
        let minCr = Number.POSITIVE_INFINITY;
        let minLum = Number.POSITIVE_INFINITY;
        let maxLum = 0;
        for (const op of tris) {
          const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
          if (cr < minCr) minCr = cr;
          const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
          if (lum < minLum) minLum = lum;
          if (lum > maxLum) maxLum = lum;
        }
        return { minCr, minLum, maxLum, tris };
      };

      for (const particlesOnly of [true, false] as const) {
        let prevMin = -1;
        let prevMax = -1;
        for (const fi of FLASH_LEVELS) {
          const res = sampleShieldTether(makeFlashA11y(fi), makeFlashA11y(fi), particlesOnly);
          expect(res.minCr, `shield_tether particlesOnly=${particlesOnly} fi=${fi} CR`).toBeGreaterThanOrEqual(3.0);
          expect(
            res.minLum,
            `shield_tether particlesOnly=${particlesOnly} minLum monotonic at fi=${fi}`,
          ).toBeGreaterThanOrEqual(prevMin - 1e-6);
          expect(
            res.maxLum,
            `shield_tether particlesOnly=${particlesOnly} maxLum monotonic at fi=${fi}`,
          ).toBeGreaterThanOrEqual(prevMax - 1e-6);
          if (fi === 0 && particlesOnly) {
            expect(res.tris.some((t) => t.color === 0x38bdf8), 'Flash-OFF must not emit un-attenuated 0x38bdf8 shards').toBe(false);
            expect(res.tris.every((t) => t.color === 0x7cc7e8 && Math.abs(t.alpha - 0.78) < 1e-4)).toBe(true);
          }
          prevMin = res.minLum;
          prevMax = res.maxLum;
        }
      }

      // Mid-flight [B] toggles for shield_tether (shards alone & shards + ring)
      for (const particlesOnly of [true, false] as const) {
        const s0 = sampleShieldTether(makeFlashA11y(0), makeFlashA11y(0), particlesOnly);
        const s100 = sampleShieldTether(makeFlashA11y(1), makeFlashA11y(1), particlesOnly);
        const sOffTo05 = sampleShieldTether(makeFlashA11y(0), makeFlashA11y(0.05), particlesOnly);
        const sOffTo50 = sampleShieldTether(makeFlashA11y(0), makeFlashA11y(0.5), particlesOnly);
        const sOnToOff = sampleShieldTether(makeFlashA11y(1), makeFlashA11y(0), particlesOnly);
        expect(sOffTo05.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOffTo50.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOnToOff.minCr).toBeGreaterThanOrEqual(3.0);
        expect(sOffTo05.minLum).toBeGreaterThanOrEqual(s0.minLum - 1e-6);
        expect(sOffTo50.minLum).toBeGreaterThanOrEqual(sOffTo05.minLum - 1e-6);
        expect(sOnToOff.maxLum).toBeLessThanOrEqual(s100.maxLum + 1e-6);
        expect(sOnToOff.maxLum).toBeLessThanOrEqual(s0.maxLum + 1e-6);
      }

      // 1C. Verify 0xffd84a crit shatter shard behavior remains intact (0xc98a3a @ 0.78 Flash-OFF -> 0xffd84a @ 1.0 Flash-100%)
      const sCrit = attachSceneMocks(new AshtideScene(), true);
      for (const p of sCrit.particles) p.active = false;
      const critSlot = sCrit.particles[0]!;
      critSlot.active = true;
      critSlot.kind = 'shard';
      critSlot.color = 0xffd84a;
      critSlot.alpha = 1;
      critSlot.x = 270;
      critSlot.y = 400;
      critSlot.size = 6;
      critSlot.rotation = 0;
      sCrit.accessibility = makeFlashA11y(0);
      sCrit.fxGfx.clear();
      sCrit.renderWorld(1);
      const critOffTris = sCrit.fxGfx.ops.filter((o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 400) <= 20);
      expect(critOffTris.length).toBe(2);
      expect(critOffTris[0]!.color).toBe(0xc98a3a);
      expect(critOffTris[0]!.alpha).toBeCloseTo(0.95, 5);
    });

    it('2. [R25-7] resolves isHeatHex from PreStepAsherSnap (turretHeatOnHit & kind) when a ranged scorch-hexer self-destructs before spit event handling', () => {
      // Case A: scorch-hexer with turretHeatOnHit > 0 removed from sim.ashers before spit event
      const sA = attachSceneMocks(new AshtideScene(), true);
      const hexerA: Asher = {
        id: 8101,
        kind: 'scorch-hexer',
        name: '焦热咒灰',
        archetype: 'spitter',
        x: 220,
        y: 340,
        vx: 0,
        vy: 12,
        speed: 12,
        radius: 17,
        hp: 30,
        maxHp: 30,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0.2,
        contactDamage: 8,
        reward: 10,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        turretHeatOnHit: 12,
        selfDestructOnAttack: true,
      };
      sA.sim.ashers = [hexerA];
      sA.capturePreStepAsherSnapshots();
      expect(sA.preStepAsherById.get(hexerA.id)?.kind).toBe('scorch-hexer');
      // Self-destructed before consumeSimEvents runs: livingAttacker === null
      sA.sim.ashers = [];
      const spitterFxSpyA = vi.spyOn(sA.hordeSpecialFx, 'triggerSpitterAttack');
      const heatSfxSpyA = vi.spyOn(sA.soundEngine, 'playHeatHexBolt');
      const acidSfxSpyA = vi.spyOn(sA.soundEngine, 'playSpitterAcidSpit');

      sA.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 930,
          targetId: hexerA.id,
          damage: 8,
          remainingHp: 92,
          sourceX: hexerA.x,
          sourceY: hexerA.y,
          attackKind: 'spit',
        },
      ]);
      expect(spitterFxSpyA).toHaveBeenCalledTimes(1);
      expect(spitterFxSpyA.mock.calls[0]![5]).toBe('heat');
      expect(heatSfxSpyA).toHaveBeenCalledTimes(1);
      expect(acidSfxSpyA).toHaveBeenCalledTimes(0);

      // Case B: scorch-hexer identified strictly by preSnap.kind === 'scorch-hexer' (even when turretHeatOnHit === 0)
      const sB = attachSceneMocks(new AshtideScene(), true);
      const hexerB: Asher = {
        ...hexerA,
        id: 8102,
        turretHeatOnHit: 0,
        selfDestructOnAttack: true,
      };
      sB.sim.ashers = [hexerB];
      sB.capturePreStepAsherSnapshots();
      expect(sB.preStepAsherById.get(hexerB.id)?.kind).toBe('scorch-hexer');
      sB.sim.ashers = [];
      const spitterFxSpyB = vi.spyOn(sB.hordeSpecialFx, 'triggerSpitterAttack');
      const heatSfxSpyB = vi.spyOn(sB.soundEngine, 'playHeatHexBolt');
      const acidSfxSpyB = vi.spyOn(sB.soundEngine, 'playSpitterAcidSpit');

      sB.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 931,
          targetId: hexerB.id,
          damage: 8,
          remainingHp: 92,
          sourceX: hexerB.x,
          sourceY: hexerB.y,
          attackKind: 'spit',
        },
      ]);
      expect(spitterFxSpyB).toHaveBeenCalledTimes(1);
      expect(spitterFxSpyB.mock.calls[0]![5]).toBe('heat');
      expect(heatSfxSpyB).toHaveBeenCalledTimes(1);
      expect(acidSfxSpyB).toHaveBeenCalledTimes(0);

      // Case C: non-heat ember-spitter self-destructing before spit still triggers acid FX & SFX
      const sC = attachSceneMocks(new AshtideScene(), true);
      const spitterC: Asher = {
        ...hexerA,
        id: 8103,
        kind: 'ember-spitter',
        name: '余烬喷吐者',
        turretHeatOnHit: 0,
        selfDestructOnAttack: true,
      };
      sC.sim.ashers = [spitterC];
      sC.capturePreStepAsherSnapshots();
      sC.sim.ashers = [];
      const spitterFxSpyC = vi.spyOn(sC.hordeSpecialFx, 'triggerSpitterAttack');
      const heatSfxSpyC = vi.spyOn(sC.soundEngine, 'playHeatHexBolt');
      const acidSfxSpyC = vi.spyOn(sC.soundEngine, 'playSpitterAcidSpit');

      sC.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 932,
          targetId: spitterC.id,
          damage: 6,
          remainingHp: 94,
          sourceX: spitterC.x,
          sourceY: spitterC.y,
          attackKind: 'spit',
        },
      ]);
      expect(spitterFxSpyC).toHaveBeenCalledTimes(1);
      expect(spitterFxSpyC.mock.calls[0]![5]).toBe('acid');
      expect(heatSfxSpyC).toHaveBeenCalledTimes(0);
      expect(acidSfxSpyC).toHaveBeenCalledTimes(1);
    });

    it('3. [P1-3] Breachfang semicircular charge-interrupt arc clears molten pincer fangs AND Chevron 0 clears the arc across Forms 1 & 3 (Ironspine chevrons untouched)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const cx = 270;
      const cy = 260;

      for (const simRadius of [42, 49] as const) {
        const r = computeBossVisualRadius(simRadius);
        for (const formIndex of [1, 3] as const) {
          const bf = makeBreachfangAsher({
            id: 8200 + formIndex,
            radius: simRadius,
            // Legacy small-radius mock (42 -> visual r=65, interruptArcR=104) needs speed=54 so physical rush extends past its own arc after [R68-D5]; canonical 49 keeps speed=38
            speed: simRadius < 44 ? 54 : 38,
            formIndex,
            telegraphKind: 'lunge_surge',
            telegraphTicksLeft: 25,
            telegraphTotalTicks: 50,
            telegraphDamageTaken: 30,
            chargeInterruptThresholdRatio: formIndex === 3 ? 0.08 : 0.06,
          });
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, bf, cx, cy, 1, 'elite');
          expect(s.worldGfx.strokePathCount).toBe(0);

          // Exact rendered fang tip polar distance & max Y from drawAsher geometry
          const fangTipSpread = formIndex === 1 ? 0.34 : 0.48;
          const fangTipFactorY = formIndex === 3 ? 1.38 : 1.3;
          const fangTipPolarDist = r * Math.hypot(fangTipSpread, fangTipFactorY);
          const fangTipY = cy + r * fangTipFactorY;

          // Collect progress arc trough + inner/outer rim triangles (0x0b0e14 & 0x94a3b8)
          const arcTris = s.worldGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              (o.color === 0x0b0e14 || o.color === 0x94a3b8) &&
              o.x !== undefined &&
              o.y !== undefined,
          );
          expect(arcTris.length).toBeGreaterThanOrEqual(48);
          let arcInnerMinDist = Number.POSITIVE_INFINITY;
          let arcOuterMaxY = Number.NEGATIVE_INFINITY;
          let arcMinY = Number.POSITIVE_INFINITY;
          for (const tri of arcTris) {
            const pts: ReadonlyArray<readonly [number, number]> = [
              [tri.x!, tri.y!],
              [tri.x1!, tri.y1!],
              [tri.x2!, tri.y2!],
            ];
            for (const [px, py] of pts) {
              const d = Math.hypot(px - cx, py - cy);
              if (d < arcInnerMinDist) arcInnerMinDist = d;
              if (py > arcOuterMaxY) arcOuterMaxY = py;
              if (py < arcMinY) arcMinY = py;
            }
          }
          // Arc MUST sit strictly outside Form 1 & Form 3 molten pincer fang tips (zero fang overlap)
          expect(
            arcInnerMinDist,
            `Breachfang r=${r} form=${formIndex} arcInnerMinDist > fangTipPolarDist`,
          ).toBeGreaterThan(fangTipPolarDist);
          expect(
            arcInnerMinDist,
            `Breachfang r=${r} form=${formIndex} arcInnerMinDist > fangTipY - cy`,
          ).toBeGreaterThan(fangTipY - cy);
          // Arc span uses 0.14*PI..0.86*PI (sin(0.14*PI) ~ 0.4258)
          expect(arcMinY - cy).toBeGreaterThan(arcInnerMinDist * 0.4);

          // Collect Breachfang lunge_surge chevron triangles (rendered below the arc in chargeColor)
          // Note: lunge_surge ring sits at r + 10; chevrons sit outside the progress arc
          const chevTris = s.worldGfx.ops.filter((o) => {
            if (o.op !== 'tri' || o.x === undefined || o.y === undefined) return false;
            if (o.color === 0x0b0e14 || o.color === 0x94a3b8 || o.color === 0xfde047 || o.color === 0xd99226) {
              return false;
            }
            // Exclude boss body / telegraph ring (radius <= r + 15) and fangs (y <= fangTipY + 2)
            return Math.min(o.y, o.y1!, o.y2!) > fangTipY + 2;
          });
          // [Commit #74B / R35-C3-1] Chevrons clamp inside physical terminus bar (speed=38 emits >= 1 chevron cleanly inside terminus)
          expect(chevTris.length, `Breachfang r=${r} form=${formIndex} chevron tris`).toBeGreaterThanOrEqual(4);
          let chev0MinY = Number.POSITIVE_INFINITY;
          for (const tri of chevTris) {
            chev0MinY = Math.min(chev0MinY, tri.y!, tri.y1!, tri.y2!);
          }
          // Chevron 0 MUST sit strictly below the progress arc's outer rim (zero chevron overlap)
          expect(
            chev0MinY,
            `Breachfang r=${r} form=${formIndex} chev0MinY > arcOuterMaxY`,
          ).toBeGreaterThan(arcOuterMaxY);
        }
      }

      // Ironspine lunge_surge chevrons shift cleanly below the universal Charge-Interrupt Progress Arc ([R9-1]: cy + (ironR + 24) + 18 + c * 18)
      const iron = makeIronspineAsher({
        id: 8250,
        radius: 44,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 45,
      });
      const ironR = computeBossVisualRadius(iron.radius);
      const ironChev0Y = cy + (ironR + 24) + 18;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, iron, cx, cy, 1, 'elite');
      // First chevron sits around ironChev0Y - 8 to ironChev0Y + 4, strictly below the progress arc outer rim
      const ironChevVertYs = s.worldGfx.ops
        .filter((o) => o.op === 'tri' && o.color !== 0x0b0e14 && o.color !== 0x94a3b8)
        .flatMap((o) => [o.y, o.y1, o.y2].filter((v): v is number => v !== undefined));
      expect(ironChevVertYs.some((vy) => Math.abs(vy - (ironChev0Y - 8)) <= 2)).toBe(true);
      expect(ironChevVertYs.some((vy) => Math.abs(vy - (ironChev0Y + 4)) <= 2)).toBe(true);
    });

    it('4. [P2-1] caps rendered Veilcaster tether beams & Pass 2.5 anchor halos strictly at shieldTetherMaxLinks in array order', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const boss = makeVeilcasterAsher({
        id: 8300,
        x: 270,
        y: 240,
        shieldTetherMaxLinks: 2,
        activeTetherCount: 2,
      });
      // 4 living summoned escorts at distinct coordinates: ONLY the first 2 (8301, 8302) may receive beams & halos
      const e1 = makeTetheredHusk(8301, boss.id, 130, 320);
      const e2 = makeTetheredHusk(8302, boss.id, 410, 320);
      const e3 = makeTetheredHusk(8303, boss.id, 130, 520);
      const e4 = makeTetheredHusk(8304, boss.id, 410, 520);
      s.sim.ashers = [boss, e1, e2, e3, e4];
      s.worldGfx.clear();
      s.renderWorld(1);

      // Tether beam dark rails (0x0b1622): 2 tris per beam => EXACTLY 4 tris for maxLinks=2 (NOT 8)
      const beamRails = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622);
      expect(beamRails.length).toBe(4);
      // None of the beam rails may extend down to e3/e4 (y = 520)
      for (const tri of beamRails) {
        expect(Math.max(tri.y!, tri.y1!, tri.y2!)).toBeLessThan(420);
      }

      // Dark diamond bases (0x0b1220): 2 per beam midpoint + 2 per Pass 2.5 anchor halo = 4 diamonds = 8 tris (NOT 12)
      const diamondBases = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1220);
      expect(diamondBases.length).toBe(8);
      // Anchor halo diamonds sit below escort at dy = y + radius + 10:
      // e1/e2 anchor diamonds are around y = 349; ZERO diamonds near e3/e4 (y = 549)
      const nearLowerEscorts = diamondBases.filter((o) => o.y !== undefined && o.y > 450);
      expect(nearLowerEscorts.length).toBe(0);
      const nearUpperEscorts = diamondBases.filter((o) => o.y !== undefined && Math.abs(o.y - 349) <= 12);
      expect(nearUpperEscorts.length).toBe(4); // 2 escorts * 2 tris per quad

      // Pass 3 hex-aegis rings & HUD [织盾×N] clamp when activeTetherCount exceeds shieldTetherMaxLinks
      boss.activeTetherCount = 3;
      s.sim.phase = 'combat';
      s.updateVisualEffects(16, 16, 0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).toContain('[织盾×2]');
      expect(s.bossBarHpLabel.text).not.toContain('[织盾×3]');

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);
      const cyanTrisWithAegis = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x7dd3fc).length;

      // Also verify shieldTetherMaxLinks === 0 suppresses Pass 1 beams, Pass 2.5 anchor halos, Pass 3 hex-aegis rings, AND HUD [织盾×N]
      boss.shieldTetherMaxLinks = 0;
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.ops.some((o) => o.color === 0x0b1622)).toBe(false);
      expect(s.worldGfx.ops.some((o) => o.color === 0x0b1220)).toBe(false);

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);
      const cyanTrisWithoutAegis = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x7dd3fc).length;
      // 2 Pass-3 hex-aegis rings (6 segments * 2 tris each = 24 tris) must vanish completely when maxLinks === 0
      expect(cyanTrisWithAegis - cyanTrisWithoutAegis).toBe(24);

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossBarHpLabel.text).not.toContain('[织盾×');
    });

    it('5. [P2-2] resetBossHudCache & filteredAudioEventsScratch uniformly clear across enterUpgradePhase, startNewRun, handleSceneCleanup, and freezeEndPhaseVisuals', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const dummyHusk = makeTetheredHusk(8401, 8400, 200, 300);
      const dummyEvent: SimEvent = {
        type: 'tide_start',
        tick: 1,
        tide: 1,
        totalTides: 20,
        isBossTide: false,
      };

      const dirtyAll = () => {
        s.bossCacheAshersRef = s.sim.ashers;
        s.bossWarningPlateBottomY = 284;
        s.lastBossBarHpCeil = 420;
        s.lastBossBarMaxHpCeil = 600;
        s.lastBossBarShieldCeil = 80;
        s.lastBossBarTetherCount = 2;
        s.lastBossBarInterruptStagger = true;
        s.lastBossBarTrimHex = 0xfb923c;
        s.tetheredEscortScratch.push(dummyHusk);
        s.tetheredEscortDrawXScratch.push(200);
        s.tetheredEscortDrawYScratch.push(300);
        s.filteredAudioEventsScratch.push(dummyEvent);
      };

      const expectAllReset = (context: string) => {
        expect(s.bossCacheAshersRef, `${context}: bossCacheAshersRef`).toBeNull();
        expect(s.bossWarningPlateBottomY, `${context}: bossWarningPlateBottomY`).toBe(0);
        expect(s.lastBossBarHpCeil, `${context}: lastBossBarHpCeil`).toBe(-1);
        expect(s.lastBossBarMaxHpCeil, `${context}: lastBossBarMaxHpCeil`).toBe(-1);
        expect(s.lastBossBarShieldCeil, `${context}: lastBossBarShieldCeil`).toBe(-1);
        expect(s.lastBossBarTetherCount, `${context}: lastBossBarTetherCount`).toBe(-1);
        expect(s.lastBossBarInterruptStagger, `${context}: lastBossBarInterruptStagger`).toBe(false);
        expect(s.lastBossBarTrimHex, `${context}: lastBossBarTrimHex`).toBe(-1);
        expect(s.tetheredEscortScratch.length, `${context}: tetheredEscortScratch`).toBe(0);
        expect(s.tetheredEscortDrawXScratch.length, `${context}: tetheredEscortDrawXScratch`).toBe(0);
        expect(s.tetheredEscortDrawYScratch.length, `${context}: tetheredEscortDrawYScratch`).toBe(0);
        expect(s.filteredAudioEventsScratch.length, `${context}: filteredAudioEventsScratch`).toBe(0);
      };

      // 1. enterUpgradePhase
      dirtyAll();
      s.enterUpgradePhase();
      expectAllReset('enterUpgradePhase');

      // 2. startNewRun
      dirtyAll();
      s.startNewRun(202613);
      expectAllReset('startNewRun');

      // 3. handleSceneCleanup
      dirtyAll();
      expect(typeof s.cleanupSceneLifecycle).toBe('function');
      s.cleanupSceneLifecycle?.();
      expectAllReset('handleSceneCleanup');

      // 4. freezeEndPhaseVisuals (defeat & victory)
      dirtyAll();
      s.freezeEndPhaseVisuals('defeat');
      expectAllReset('freezeEndPhaseVisuals(defeat)');

      dirtyAll();
      s.freezeEndPhaseVisuals('victory');
      expectAllReset('freezeEndPhaseVisuals(victory)');
    });

    it('6. [P2-4] reuses filteredAudioEventsScratch in dispatchAudioEvents (zero 60Hz array alloc) and skips redundant 200-asher Boss scan in drawBossHudAndWarning', () => {
      // 6A. dispatchAudioEvents reuses filteredAudioEventsScratch across calls with zero per-call array allocation
      const sAudio = attachSceneMocks(new AshtideScene(), true);
      const consumeAudioSpy = vi.spyOn(sAudio.soundEngine, 'consumeSimEvents');
      const ciEv: SimEvent = {
        type: 'boss_ability',
        tick: 950,
        targetId: 1505,
        kind: 'tidebringer-breachfang',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 270,
        y: 340,
        value: 95,
      };
      const sibEv: SimEvent = {
        type: 'boss_ability',
        tick: 950,
        targetId: 1505,
        kind: 'tidebringer-breachfang',
        abilityKind: 'lunge_surge',
        phase: 'telegraph',
        x: 270,
        y: 340,
        value: 51,
      };
      sAudio.consumeSimEvents([ciEv, sibEv]);
      const firstRef = consumeAudioSpy.mock.calls[0]![0];
      expect(firstRef).toBe(sAudio.filteredAudioEventsScratch);
      expect(firstRef).toEqual([sibEv]);

      const pickEv: SimEvent = {
        type: 'upgrade_picked',
        tick: 951,
        tide: 5,
        cardId: 'chassis-kill-vent',
        cardName: '杀烬急冷',
        choiceIndex: 0,
        draftKind: 'rule_card',
      };
      const startEv: SimEvent = {
        type: 'tide_start',
        tick: 951,
        tide: 6,
        totalTides: 20,
        isBossTide: false,
      };
      sAudio.consumeSimEvents([pickEv, startEv]);
      const secondRef = consumeAudioSpy.mock.calls[1]![0];
      expect(secondRef).toBe(firstRef);
      expect(secondRef).toBe(sAudio.filteredAudioEventsScratch);
      expect(secondRef).toEqual([pickEv]);

      // Subsequent unfiltered batch releases stale scratch refs cleanly
      sAudio.consumeSimEvents([sibEv]);
      expect(sAudio.filteredAudioEventsScratch.length).toBe(0);

      // 6B. drawBossHudAndWarning uses cached bossInputScratch.activeBoss instead of rescanning 200 ashers
      const sHud = attachSceneMocks(new AshtideScene(), true);
      const boss = makeBreachfangAsher({
        id: 8500,
        hp: 480,
        maxHp: 600,
        shield: 0,
        maxShield: 108,
        chargeInterruptStaggerTicks: 24,
      });
      const fillers: Asher[] = [];
      for (let i = 0; i < 199; i += 1) {
        fillers.push(makeTetheredHusk(9000 + i, 99999, 100 + (i % 8) * 40, 200 + (i % 5) * 40));
      }
      sHud.sim.ashers = [...fillers, boss];
      sHud.sim.phase = 'combat';
      // updateVisualEffects populates bossInputScratch.activeBoss once per frame
      sHud.updateVisualEffects(16, 16, 0);
      expect(sHud.bossInputScratch.activeBoss).toBe(boss);

      const scanSpy = vi.spyOn(sHud, 'findActiveLivingBoss');
      sHud.hudGfx.clear();
      sHud.drawBossHudAndWarning(sHud.hudGfx);
      expect(scanSpy).toHaveBeenCalledTimes(0);
      expect(sHud.bossBarHpLabel.text).toBe('480 / 600  [破招僵直]');

      // Fallback still works when a unit test calls drawBossHudAndWarning without updateVisualEffects
      sHud.bossInputScratch.activeBoss = null;
      boss.chargeInterruptStaggerTicks = 0;
      sHud.hudGfx.clear();
      sHud.drawBossHudAndWarning(sHud.hudGfx);
      expect(scanSpy).toHaveBeenCalledTimes(1);
      expect(sHud.bossBarHpLabel.text).toBe('480 / 600');

      // Stale-cache fallback 1: sim.ashers array swapped while cachedBoss.hp > 0
      boss.chargeInterruptStaggerTicks = 24;
      sHud.updateVisualEffects(16, 16, 0);
      expect(sHud.bossInputScratch.activeBoss).toBe(boss);
      expect(sHud.bossCacheAshersRef).toBe(sHud.sim.ashers);
      sHud.sim.ashers = [];
      sHud.hudGfx.clear();
      sHud.drawBossHudAndWarning(sHud.hudGfx);
      expect(scanSpy).toHaveBeenCalledTimes(2);
      expect(sHud.bossBarHpLabel.text).toBe('480 / 600');

      // Stale-cache fallback 2: sim.ashers emptied in-place (same array reference)
      sHud.sim.ashers = [boss];
      sHud.updateVisualEffects(16, 16, 0);
      expect(sHud.bossCacheAshersRef).toBe(sHud.sim.ashers);
      sHud.sim.ashers.length = 0;
      sHud.hudGfx.clear();
      sHud.drawBossHudAndWarning(sHud.hudGfx);
      expect(scanSpy).toHaveBeenCalledTimes(3);
      expect(sHud.bossBarHpLabel.text).toBe('480 / 600');

      // Stale-cache fallback 3: sim.tide changed without updateVisualEffects
      sHud.sim.ashers = [boss];
      sHud.updateVisualEffects(16, 16, 0);
      sHud.sim.tide += 1;
      sHud.hudGfx.clear();
      sHud.drawBossHudAndWarning(sHud.hudGfx);
      expect(scanSpy).toHaveBeenCalledTimes(4);
      expect(sHud.bossBarHpLabel.text).toBe('480 / 600  [破招僵直]');
    });

    it('7. [R26-5 P0] dims Ironspine/Warden eyes, cores, crown/hull, Veilcaster F1 visor, Boss shield arc, and escort bulwark ground aura in Flash-OFF with WCAG >= 3.0:1 and 6-level monotonicity', () => {
      // 7A. Escort bulwark ground aura (isolated via drawBossGroundLayer): fill, ring, and 4 cardinal ticks
      const auraFillAlphas: number[] = [];
      const auraRingLums: number[] = [];
      const auraTickLums: number[] = [];
      const auraBoss = makeIronspineAsher({
        id: 8601,
        formIndex: 1,
        escortAuraRadius: 105,
        shield: 0,
      });
      for (const fi of FLASH_LEVELS) {
        const s = attachSceneMocks(new AshtideScene(), true);
        s.accessibility = makeFlashA11y(fi);
        s.sim.ashers = [auraBoss];
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, auraBoss, 270, 260, fi > 0);
        expect(s.worldGfx.strokePathCount).toBe(0);

        const fillTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x38bdf8);
        const ringTris = s.worldGfx.ops.filter(
          (o) => o.op === 'tri' && (o.color === 0x5cc2e2 || o.color === 0x7dd3fc),
        );
        const tickRects = s.worldGfx.ops.filter((o) => o.op === 'rect');
        expect(fillTris.length).toBe(22); // 24-gon convex fan = N - 2 tris
        expect(ringTris.length).toBe(48); // 24 segments * 2 tris
        expect(tickRects.length).toBe(4);
        if (fi === 0) {
          expect(fillTris[0]!.alpha).toBeCloseTo(0.04, 6);
          expect(ringTris[0]!.color).toBe(0x5cc2e2);
          expect(ringTris[0]!.alpha).toBeCloseTo(0.86, 6);
          expect(tickRects[0]!.color).toBe(0x5cc2e2);
          expect(tickRects[0]!.alpha).toBeCloseTo(0.9, 6);
          expect(s.worldGfx.ops.some((o) => o.color === 0x7dd3fc || o.color === 0xa5f3fc)).toBe(false);
        } else {
          expect(fillTris[0]!.alpha).toBeCloseTo(0.06, 6);
          expect(ringTris[0]!.color).toBe(0x7dd3fc);
          expect(tickRects[0]!.color).toBe(0xa5f3fc);
        }
        expect(blendedContrastRatio(ringTris[0]!.color, ringTris[0]!.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(tickRects[0]!.color, tickRects[0]!.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        auraFillAlphas.push(fillTris[0]!.alpha);
        auraRingLums.push(relativeLuminance(blendOverBg(ringTris[0]!.color, ringTris[0]!.alpha, BOSS_ASPHALT_HEX)));
        auraTickLums.push(relativeLuminance(blendOverBg(tickRects[0]!.color, tickRects[0]!.alpha, BOSS_ASPHALT_HEX)));
      }
      for (let i = 1; i < FLASH_LEVELS.length; i += 1) {
        expect(auraFillAlphas[i]!).toBeGreaterThanOrEqual(auraFillAlphas[i - 1]! - 1e-6);
        expect(auraRingLums[i]!).toBeGreaterThanOrEqual(auraRingLums[i - 1]! - 1e-6);
        expect(auraTickLums[i]!).toBeGreaterThanOrEqual(auraTickLums[i - 1]! - 1e-6);
      }
      expect(auraRingLums[5]!).toBeGreaterThan(auraRingLums[0]!);
      expect(auraTickLums[5]!).toBeGreaterThan(auraTickLums[0]!);

      // 7B. Per-feature Boss dimming across Ironspine F1/F2/F3, real generic Warden (kind: 'warden'), Veilcaster F1 visor, & shield arc
      const bossCases: Array<{
        label: string;
        boss: Asher;
        hasEyes: boolean;
        hasCore: boolean;
        isIronF1: boolean;
        isVeilF1: boolean;
      }> = [
        {
          label: 'Ironspine F1',
          boss: makeIronspineAsher({ id: 8611, formIndex: 1, escortAuraRadius: 0, shield: 240, maxShield: 240 }),
          hasEyes: true,
          hasCore: false,
          isIronF1: true,
          isVeilF1: false,
        },
        {
          label: 'Ironspine F2',
          boss: makeIronspineAsher({ id: 8612, formIndex: 2, escortAuraRadius: 0, shield: 0, maxShield: 0 }),
          hasEyes: true,
          hasCore: true,
          isIronF1: false,
          isVeilF1: false,
        },
        {
          label: 'Ironspine F3',
          boss: makeIronspineAsher({ id: 8613, formIndex: 3, escortAuraRadius: 0, shield: 0, maxShield: 0 }),
          hasEyes: true,
          hasCore: true,
          isIronF1: false,
          isVeilF1: false,
        },
        {
          label: 'Generic Warden',
          boss: makeIronspineAsher({
            id: 8614,
            kind: 'warden',
            tidebringerId: undefined,
            formIndex: 1,
            escortAuraRadius: 0,
            shield: 0,
            maxShield: 0,
          }),
          hasEyes: true,
          hasCore: true,
          isIronF1: false,
          isVeilF1: false,
        },
        {
          label: 'Veilcaster F1',
          boss: makeVeilcasterAsher({
            id: 8615,
            formIndex: 1,
            activeTetherCount: 0,
            shieldTetherMaxLinks: 0,
            shield: 0,
            maxShield: 0,
          }),
          hasEyes: false,
          hasCore: false,
          isIronF1: false,
          isVeilF1: true,
        },
      ];

      for (const tc of bossCases) {
        const eyeLums: number[] = [];
        const hiLums: number[] = [];
        const coreLums: number[] = [];
        const visorLums: number[] = [];
        const shieldRimLums: number[] = [];
        for (const fi of FLASH_LEVELS) {
          const s = attachSceneMocks(new AshtideScene(), true);
          s.accessibility = makeFlashA11y(fi);
          s.sim.ashers = [tc.boss];
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, tc.boss, 270, 260, 1, 'elite', true);
          expect(s.worldGfx.strokePathCount, `${tc.label} fi=${fi} zero strokePath`).toBe(0);

          if (fi === 0) {
            expect(
              s.worldGfx.ops.some(
                (o) =>
                  o.color === 0xfde047 ||
                  o.color === 0x7dd3fc ||
                  o.color === 0xffffff ||
                  o.color === 0xfef08a ||
                  o.color === 0xfbbf24 ||
                  o.color === 0xe0f2fe,
              ),
              `${tc.label} Flash-OFF bright leak`,
            ).toBe(false);
          }

          if (tc.hasEyes) {
            const expectedEyeColor = fi > 0 ? (tc.isIronF1 ? 0x7dd3fc : 0xfde047) : (tc.isIronF1 ? 0x5ea3cc : 0xd99226);
            // Eye disks are 6-seg poly fans below cy=260 (4 tris each * 2 eyes = exact 8 tris, unmasked by hullStroke at y=260)
            const eyeDiskTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === expectedEyeColor && o.alpha === 1 && o.y !== undefined && o.y > 260,
            );
            expect(eyeDiskTris.length, `${tc.label} fi=${fi} eye disks`).toBe(8);
            // Eye specular highlights are 2 square fillRects at alpha=1 near cy + r * 0.45 (well below top hull / overhead bars)
            const eyeHiRects = s.worldGfx.ops.filter(
              (o) => o.op === 'rect' && o.alpha === 1 && o.y !== undefined && o.y > 260,
            );
            expect(eyeHiRects.length, `${tc.label} fi=${fi} eye highlight rects`).toBe(2);
            const eyeLum = relativeLuminance(blendOverBg(expectedEyeColor, 1, BOSS_ASPHALT_HEX));
            const hiOp = eyeHiRects[0]!;
            const hiLum = relativeLuminance(blendOverBg(hiOp.color, hiOp.alpha, BOSS_ASPHALT_HEX));
            expect(blendedContrastRatio(expectedEyeColor, 1, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            expect(blendedContrastRatio(hiOp.color, hiOp.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            // Highlight MUST never be darker than the eye disk underneath it across 0%..100%
            expect(hiLum, `${tc.label} fi=${fi} highlight >= eye disk`).toBeGreaterThanOrEqual(eyeLum - 1e-6);
            if (fi === 0) {
              expect(hiOp.color, `${tc.label} fi=0 highlight === steadyEyeColor`).toBe(expectedEyeColor);
            } else if (fi === 1.0) {
              expect(hiOp.color).toBe(0xffffff);
            }
            eyeLums.push(eyeLum);
            hiLums.push(hiLum);
          }

          if (tc.hasCore) {
            const expectedCoreColor = fi > 0 ? 0xfef08a : 0xd99226;
            const coreTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === expectedCoreColor && Math.abs(o.alpha - 0.95) < 1e-4,
            );
            expect(coreTris.length, `${tc.label} fi=${fi} inner core`).toBe(6); // 8-gon convex fan = N - 2 tris
            expect(blendedContrastRatio(expectedCoreColor, 0.95, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            coreLums.push(relativeLuminance(blendOverBg(expectedCoreColor, 0.95, BOSS_ASPHALT_HEX)));
          }

          if (tc.isIronF1) {
            const expectedRim = fi > 0 ? 0x7dd3fc : 0x5ea3cc;
            // Ironspine F1 hullStroke emits exact 11 fan tris anchored at y=260; crownStroke emits 3 closed 3-edge spikes * 2 tris = 18 tris
            const hullTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === expectedRim && o.alpha === 1 && o.y === 260,
            );
            expect(hullTris.length, `${tc.label} fi=${fi} hullStroke`).toBe(11);
            expect(blendedContrastRatio(expectedRim, 1, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            const crownTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === expectedRim && Math.abs(o.alpha - 0.85) < 1e-4,
            );
            expect(crownTris.length, `${tc.label} fi=${fi} crownStroke`).toBe(18);
            expect(blendedContrastRatio(expectedRim, 0.85, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            const expectedShieldAlpha = fi > 0 ? 0.96 : 0.92;
            const shieldRimTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === expectedRim && Math.abs(o.alpha - expectedShieldAlpha) < 1e-4,
            );
            expect(shieldRimTris.length, `${tc.label} fi=${fi} Boss shield rim`).toBe(20); // 10-seg arc * 2 tris
            expect(blendedContrastRatio(expectedRim, expectedShieldAlpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            shieldRimLums.push(relativeLuminance(blendOverBg(expectedRim, expectedShieldAlpha, BOSS_ASPHALT_HEX)));
            const shieldGlowTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === 0x38bdf8 && Math.abs(o.alpha - (fi > 0 ? 0.3 : 0.22)) < 1e-4,
            );
            expect(shieldGlowTris.length, `${tc.label} fi=${fi} Boss shield glow`).toBe(20);
          }

          if (tc.isVeilF1) {
            const expectedVisorColor = fi > 0 ? 0xe0f2fe : 0x5ea3cc;
            const visorTris = s.worldGfx.ops.filter(
              (o) => o.op === 'tri' && o.color === expectedVisorColor && Math.abs(o.alpha - 0.98) < 1e-4,
            );
            expect(visorTris.length, `${tc.label} fi=${fi} visor`).toBe(4); // 2 slanted visor quads * 2 tris
            expect(blendedContrastRatio(expectedVisorColor, 0.98, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
            visorLums.push(relativeLuminance(blendOverBg(expectedVisorColor, 0.98, BOSS_ASPHALT_HEX)));
          }
        }

        const assertMonotonic = (vals: number[], name: string) => {
          if (vals.length === 0) return;
          for (let i = 1; i < vals.length; i += 1) {
            expect(vals[i]!, `${tc.label} ${name} step ${i}`).toBeGreaterThanOrEqual(vals[i - 1]! - 1e-6);
          }
          expect(vals[vals.length - 1]!, `${tc.label} ${name} 100% > 0%`).toBeGreaterThan(vals[0]!);
        };
        assertMonotonic(eyeLums, 'eye');
        for (let i = 1; i < hiLums.length; i += 1) {
          expect(hiLums[i]!, `${tc.label} eyeHighlight strict step ${i}`).toBeGreaterThan(hiLums[i - 1]!);
        }
        assertMonotonic(coreLums, 'innerCore');
        assertMonotonic(visorLums, 'visor');
        assertMonotonic(shieldRimLums, 'shieldRim');
      }

      // 7C. Non-Boss shielded unit Flash-OFF parity (R42-J4 + R44-J4): uses steady 0x5ea3cc @ 0.92 over 0x0d1015 @ 0.78 dark casing in Flash-OFF (zero raw 0x7dd3fc leak)
      const sNonBoss = attachSceneMocks(new AshtideScene(), true);
      sNonBoss.accessibility = makeFlashA11y(0);
      const shieldedGrunt: Asher = {
        ...makeTetheredHusk(8699, 99999, 270, 320),
        shield: 50,
        maxShield: 50,
      };
      sNonBoss.sim.ashers = [shieldedGrunt];
      sNonBoss.worldGfx.clear();
      sNonBoss.drawAsher(sNonBoss.worldGfx, shieldedGrunt, 270, 320, 1, 'standard', true);
      expect(
        sNonBoss.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x5ea3cc && Math.abs(o.alpha - 0.92) < 1e-4).length,
      ).toBe(12); // 6-seg arc * 2 tris
      expect(
        sNonBoss.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0d1015 && Math.abs(o.alpha - 0.78) < 1e-4).length,
      ).toBe(12);
    });
  });

  describe('8. Commit #16: Ashencrown #4 Visuals, Live Law Badge, Climax 6-Stage Death & 145ms Hitstop', () => {
    const BG_1B_HEX = 0x1b1f27;

    it('1. returns dedicated frozen ASHENCROWN_BUNDLE (preserving TIER4_BUNDLE for omitted ID), WCAG >= 3.0:1 & monotonic across forms/warning/death, and BossPresentation parity', () => {
      // Locked contract: omitted tidebringerId on Tide 20 still returns TIER4_BUNDLE (tidebringer-sovereign)
      const tier4 = getTidebringerVisualBundle(20);
      expect(tier4).toBe(TIDEBRINGER_VISUAL_BUNDLES[4]);
      expect(tier4.idPattern).toBe('tidebringer-sovereign');
      expect(tier4.defaultNotches).toEqual([0.75, 0.5, 0.25]);
      expect(resolveTidebringerTier(20, 'tidebringer-ashencrown')).toBe(4);

      // Dedicated frozen ASHENCROWN_BUNDLE (case-insensitive, zero-GC reference)
      const crown = getTidebringerVisualBundle(20, 'tidebringer-ashencrown');
      const crownUpper = getTidebringerVisualBundle(5, 'TIDEBRINGER-ASHENCROWN');
      expect(crown).toBe(ASHENCROWN_BUNDLE);
      expect(crownUpper).toBe(ASHENCROWN_BUNDLE);
      expect(crown).not.toBe(tier4);
      expect(Object.isFrozen(crown)).toBe(true);
      expect(Object.isFrozen(crown.warning)).toBe(true);
      expect(Object.isFrozen(crown.death)).toBe(true);
      expect(Object.isFrozen(crown.formsFlash)).toBe(true);
      expect(Object.isFrozen(crown.formsSteady)).toBe(true);
      expect(Object.isFrozen(crown.defaultNotches)).toBe(true);

      expect(crown.tier).toBe(4);
      expect(crown.silhouette).toBe('ashen_sovereign');
      expect(crown.defaultNotches).toEqual([0.66, 0.33]);
      expect(crown.warning.pulseHz).toBeLessThan(2.0);
      expect(crown.death.isGrandFinale).toBe(true);
      expect(crown.death.killHitstopMs).toBe(BOSS_CLIMAX_KILL_HITSTOP_MS);
      expect(crown.death.detonationTimestampsMs.length).toBe(6);
      expect(crown.death.scrapCount).toBe(56);
      expect(crown.death.smokeCount).toBe(22);
      expect(crown.death.maxCoreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
      expect(crown.death.maxShakePx).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);
      expect(crown.death.audioFinaleKind).toBe('grand_finale');

      // BossPresentation name/subtitle/profile parity
      expect(formatBossDisplayName('终烬执潮者', 'tidebringer-ashencrown')).toBe('执潮者 · 终烬');
      expect(formatBossWarningSubtitle('终烬执潮者', 'tidebringer-ashencrown')).toBe(
        '终潮降临 · 三律改写全局规则',
      );
      expect(crown.formsFlash[1].phaseBanner).toBe('Ⅰ 一律·熄冷压膛');
      expect(crown.formsFlash[2].phaseBanner).toBe('Ⅱ 二律·灰潮沸腾');
      expect(crown.formsFlash[3].phaseBanner).toBe('Ⅲ 三律·红线死斗');

      // WCAG >= 3.0:1 vs #25282f, #1b1f27, #0b0e14 & steady <= flash luminance across all 3 forms & warning
      for (const [steadyColor, flashColor] of [
        [crown.warning.edgeSteadyColor, crown.warning.edgeFlashColor],
        [crown.warning.corridorSteadyColor, crown.warning.corridorFlashColor],
      ] as const) {
        expect(wcagContrastRatio(steadyColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(flashColor, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(steadyColor, BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(relativeLuminance(steadyColor)).toBeLessThanOrEqual(
          relativeLuminance(flashColor) + 1e-12,
        );
      }

      const forms: readonly BossFormIndex[] = [1, 2, 3];
      for (const f of forms) {
        const flash = getBossFormVisualProfile(f, true, 'tidebringer-ashencrown');
        const steady = getBossFormVisualProfile(f, false, 'tidebringer-ashencrown');
        expect(flash).toBe(crown.formsFlash[f]);
        expect(steady).toBe(crown.formsSteady[f]);
        for (const key of ['barFill', 'barTrim', 'hullRim', 'coreColor', 'shieldColor', 'flashBurstColor'] as const) {
          expect(wcagContrastRatio(flash[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(flash[key], BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BG_1B_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(wcagContrastRatio(steady[key], BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(relativeLuminance(steady[key])).toBeLessThanOrEqual(
            relativeLuminance(flash[key]) + 1e-12,
          );
        }
      }

      // 6-level [B] monotonicity on BossDeathFxController with ASHENCROWN_BUNDLE.death
      const levels = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;
      for (const dt of [0, 16, 150] as const) {
        let prevLum = -1;
        for (const fi of levels) {
          const fx = new BossDeathFxController();
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: fi > 0,
            flashIntensity: fi,
          };
          fx.triggerBossDeath(270, 340, 51, ROAD_BOUNDS, 202612, a11y, crown.death);
          const fb = fx.update(dt, a11y);
          expect(fb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-9);
          expect(fb.shakeImpulse).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX + 1e-9);
          const rings = fx.getActiveRingsView();
          expect(rings.length).toBeGreaterThan(0);
          const r0 = rings[rings.length - 1]!;
          if (r0.elapsedMs <= 16) {
            expect(blendedContrastRatio(r0.color, r0.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          }
          const lum = relativeLuminance(blendOverBg(r0.color, r0.alpha, BOSS_ASPHALT_HEX));
          expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-6);
          prevLum = lum;
        }
      }
    });

    it('2. renders Ashencrown 3-form sovereign crown + rotating astral rings with ZERO WebGL strokePath, core glow <= 0.62, and 6-level [B] dimming monotonicity', () => {
      const levels = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;

      for (const formIndex of [1, 2, 3] as const) {
        const s = attachSceneMocks(new AshtideScene(), true);
        const teleKind =
          formIndex === 1 ? 'heat_flare' : formIndex === 2 ? 'ranged_barrage' : 'lunge_surge';
        const boss = makeAshencrownAsher({
          formIndex,
          telegraphKind: teleKind,
          telegraphTicksLeft: 24,
          telegraphTotalTicks: 54,
        });
        s.sim.ashers = [boss];

        // 0 strokePath & 0 strokeRect across all 3 forms + active telegraphs on WebGL fast path
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, 270, 260, 1, 'elite', true);
        expect(s.worldGfx.strokePathCount, `Ashencrown F${formIndex} strokePath`).toBe(0);
        expect(s.worldGfx.strokeRectCount, `Ashencrown F${formIndex} strokeRect`).toBe(0);
        // Zero generic white elite brackets (0xf8fafc)
        expect(
          s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xf8fafc).length,
          `Ashencrown F${formIndex} generic brackets`,
        ).toBe(0);

        // 6-level [B] monotonicity & per-element outer astral ring WCAG >= 3.0:1 vs #25282f asphalt
        const steadyBoss = makeAshencrownAsher({ formIndex, shield: 0, maxShield: 0 });
        s.sim.ashers = [steadyBoss];
        const expectedRingSteadyHex =
          formIndex === 1 ? 0x5ea3cc : formIndex === 2 ? 0xd96b1f : 0xdc566a;
        const expectedRingFlashHex =
          formIndex === 1 ? 0x7dd3fc : formIndex === 2 ? 0xf97316 : 0xfb7185;
        const lerpHex = (a: number, b: number, t: number) => {
          const ar = (a >>> 16) & 0xff;
          const ag = (a >>> 8) & 0xff;
          const ab = a & 0xff;
          const br = (b >>> 16) & 0xff;
          const bg = (b >>> 8) & 0xff;
          const bb = b & 0xff;
          const r = Math.round(ar + (br - ar) * t);
          const g = Math.round(ag + (bg - ag) * t);
          const bl = Math.round(ab + (bb - ab) * t);
          return (r << 16) | (g << 8) | bl;
        };
        let prevMaxLum = -1;
        let prevRingLum = -1;
        for (const fi of levels) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, steadyBoss, 270, 260, 1, 'elite', true);
          expect(s.worldGfx.strokePathCount).toBe(0);
          let maxLum = 0;
          // Outer astral ring is drawn with primaryLawColor and alpha = 0.82 (0%) or 0.84 + 0.12*fi (>0%)
          const expectedRingAlpha = fi > 0 ? 0.84 + 0.12 * fi : 0.82;
          const expectedRingHex =
            fi > 0 ? lerpHex(expectedRingSteadyHex, expectedRingFlashHex, fi) : expectedRingSteadyHex;
          const ringTris = s.worldGfx.ops.filter(
            (o) =>
              o.op === 'tri' &&
              o.color === expectedRingHex &&
              Math.abs(o.alpha - expectedRingAlpha) < 1e-4,
          );
          expect(ringTris.length, `Ashencrown F${formIndex} fi=${fi} outer astral ring tris`).toBeGreaterThanOrEqual(60); // 3 arcs * 10 segs * 2 tris (+ matching emitter/spire accents at fi=1)
          const rOp = ringTris[0]!;
          expect(
            blendedContrastRatio(rOp.color, rOp.alpha, BOSS_ASPHALT_HEX),
            `Ashencrown F${formIndex} fi=${fi} outer astral ring WCAG >= 3.0`,
          ).toBeGreaterThanOrEqual(3.0);
          const ringLum = relativeLuminance(blendOverBg(rOp.color, rOp.alpha, BOSS_ASPHALT_HEX));
          expect(ringLum, `Ashencrown F${formIndex} fi=${fi} outer astral ring monotonic`).toBeGreaterThanOrEqual(
            prevRingLum - 1e-6,
          );
          prevRingLum = ringLum;

          for (const op of s.worldGfx.ops) {
            if (op.op === 'tri') {
              const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
              if (lum > maxLum) maxLum = lum;
            }
          }
          expect(maxLum, `Ashencrown F${formIndex} fi=${fi} monotonic maxLum`).toBeGreaterThanOrEqual(
            prevMaxLum - 1e-6,
          );
          prevMaxLum = maxLum;
        }
      }
    });

    it('3. renders Live Law Badge at y=109..129 (flush 436px), syncs damageNumberTopBound=140 before renderWorld (0-frame lag), shifts banner/reticle cleanly, dims badge text in Flash-OFF, and resets cleanly', () => {
      const rawScene = new AshtideScene();
      // Tide 20 players have long finished Tide 1-2 onboarding; isolate Boss Bar (118) vs Law Badge (140) top bounds cleanly
      rawScene.getMetaStore().resetForTesting({
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const s = attachSceneMocks(rawScene, true);
      s.sim.tide = 20;
      // Clear initial 1.5s tide-start toast banner so Boss Bar (118) vs Law Badge (140) top bounds are isolated
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);

      // While Boss is still entering (y < 148, entranceComplete = false): NO Law Badge, damageNumberTopBound = 118
      const enteringBoss = makeAshencrownAsher({ formIndex: 1, y: 110, entranceComplete: false });
      s.sim.ashers = [enteringBoss];
      s.updateVisualEffects(16, 16, 0);
      expect(s.bossLawBadgeVisible).toBe(false);
      expect(s.damageNumberTopBound).toBe(118);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.visible).toBe(false);

      // Law 1 engaged: updateVisualEffects() IMMEDIATELY sets damageNumberTopBound = 140 BEFORE renderWorld() (zero 1-frame lag!)
      const p1Boss = makeAshencrownAsher({ formIndex: 1, y: 260, entranceComplete: true });
      s.sim.ashers = [p1Boss];
      s.updateVisualEffects(16, 16, 0);
      expect(s.bossLawBadgeVisible).toBe(true);
      expect(s.damageNumberTopBound).toBe(140);
      // Phase-change banner & reticle aim preview clear y=109..129 cleanly
      expect(s.getBannerCenterY()).toBe(153); // plateY = 136..170 (>= 7px below 129)
      s.aimX = 270;
      s.aimY = 90;
      s.renderWorld(1);
      expect(s.aimPreviewScratch.aimY).toBeGreaterThanOrEqual(146);
      expect(s.aimPreviewScratch.clipTopY).toBeGreaterThanOrEqual(134);

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.visible).toBe(true);
      expect(s.bossLawBadgeLabel.text).toContain('【热律封锁】');
      expect(s.hudGfx.strokePathCount).toBe(0);
      expect(s.hudGfx.strokeRectCount).toBe(0);
      // Flush 436px width aligned with Top Boss HP Bar (x=52)
      expect(s.hudGfx.ops.some((o) => o.op === 'rect' && o.x === 52 && o.y === 109)).toBe(true);

      // Law 2 engaged: badge updates cleanly to 【灰潮沸腾】
      p1Boss.formIndex = 2;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('【灰潮沸腾】');
      expect(s.damageNumberTopBound).toBe(140);

      // Law 3 engaged: dynamically reflects [未触发] (<50% heat) -> [+35% 生效] (>=50% heat) -> [过热] (overheated)
      p1Boss.formIndex = 3;
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.35;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('【红线死斗】');
      expect(s.bossLawBadgeLabel.text).toContain('[未触发]');

      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.6;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('[+50% 生效]');

      s.sim.turret.overheated = true;
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('[过热]');
      s.sim.turret.overheated = false;

      // 6-level [B] monotonicity on Law Badge border trim + R26-5 Flash-OFF text dimming (WCAG AA >= 4.5:1)
      const parseCssHex = (css: string) => Number.parseInt(css.replace('#', ''), 16);
      const levels = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;
      let prevBadgeLum = -1;
      let steadyTextHex = 0;
      let flashTextHex = 0;
      for (const fi of levels) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const capOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === 52 && o.y === 109 && o.color !== 0x0b0e14,
        );
        expect(capOp).toBeDefined();
        expect(blendedContrastRatio(capOp!.color, capOp!.alpha, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.0);
        const lum = relativeLuminance(blendOverBg(capOp!.color, capOp!.alpha, BOSS_BAR_TROUGH_HEX));
        expect(lum).toBeGreaterThanOrEqual(prevBadgeLum - 1e-6);
        prevBadgeLum = lum;
        if (fi === 0) steadyTextHex = parseCssHex(s.bossLawBadgeLabel.style.color);
        if (fi === 1) flashTextHex = parseCssHex(s.bossLawBadgeLabel.style.color);
      }
      expect(wcagContrastRatio(steadyTextHex, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(4.5);
      expect(relativeLuminance(steadyTextHex)).toBeLessThan(relativeLuminance(flashTextHex));

      // Boss death clears Live Law Badge immediately & reverts damageNumberTopBound
      s.sim.ashers = [];
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeVisible).toBe(false);
      expect(s.bossLawBadgeLabel.visible).toBe(false);
      expect(s.damageNumberTopBound).toBe(118);

      // enterUpgradePhase clears integer badge cache cleanly
      s.enterUpgradePhase();
      expect(s.lastBossLawBadgeKey).toBe(-1);
      expect(s.bossLawBadgeVisible).toBe(false);
    });

    it('4. triggers 145ms climax kill hitstop (preserving 145ms across setConfig), 6-stage collapse, playBossClimaxDeath SFX, and WCAG-monotonic Law 1/2/3 decree rings incl. OFF->ON toggle', () => {
      // Standard Boss kill -> 115ms hitstop + standard explosion SFX
      const sStd = attachSceneMocks(new AshtideScene(), true);
      vi.spyOn(sStd.soundEngine as unknown as { canSynthesize: () => boolean }, 'canSynthesize').mockReturnValue(true);
      const stdSfxSpy = vi.spyOn(sStd.soundEngine, 'playBossDeathExplosion').mockReturnValue(true);
      const climaxOnStdSpy = vi.spyOn(sStd.soundEngine, 'playBossClimaxDeath').mockReturnValue(true);
      sStd.sim.tide = 15;
      sStd.consumeSimEvents([
        {
          type: 'kill',
          tick: 400,
          targetId: 1501,
          kind: 'tidebringer-breachfang',
          x: 270,
          y: 340,
          radius: 49,
          angle: -Math.PI / 2,
          overkillDamage: 12,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 130,
        },
      ]);
      expect(sStd.hitstopController.remainingMs).toBeCloseTo(BOSS_KILL_HITSTOP_MS, 4);
      expect(stdSfxSpy).toHaveBeenCalledTimes(1);
      expect(climaxOnStdSpy).not.toHaveBeenCalled();

      // Law 1/2/3 rule_override decree shock rings: WCAG >= 3.0:1 & 6-level [B] monotonicity (incl. OFF->ON mid-ring toggle)
      const levels = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;
      for (const lawIdx of [1, 2, 3] as const) {
        const sampleDecreeRings = (spawnFi: number, renderFi: number) => {
          const fresh = attachSceneMocks(new AshtideScene(), true);
          fresh.aimX = 270;
          fresh.aimY = 650; // Keep turret aim reticle well away from Boss decree ring at y=300
          fresh.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: spawnFi > 0, flashIntensity: spawnFi };
          fresh.consumeSimEvents([
            {
              type: 'boss_ability',
              tick: 490,
              targetId: 2001,
              kind: 'tidebringer-ashencrown',
              abilityKind: 'rule_override',
              phase: 'trigger',
              x: 270,
              y: 300,
              value: lawIdx,
            },
          ]);
          fresh.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: renderFi > 0, flashIntensity: renderFi };
          fresh.fxGfx.clear();
          fresh.renderWorld(1);
          const ringTris = fresh.fxGfx.ops.filter(
            (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 300) <= 60,
          );
          expect(ringTris.length, `Law ${lawIdx} decree ring tris`).toBe(56); // 2 rings * 14 segs * 2 tris
          let minCr = Number.POSITIVE_INFINITY;
          let minLum = Number.POSITIVE_INFINITY;
          for (const op of ringTris) {
            const cr = blendedContrastRatio(op.color, op.alpha, BOSS_ASPHALT_HEX);
            if (cr < minCr) minCr = cr;
            const lum = relativeLuminance(blendOverBg(op.color, op.alpha, BOSS_ASPHALT_HEX));
            if (lum < minLum) minLum = lum;
          }
          return { minCr, minLum };
        };

        let prevMinLum = -1;
        const r0 = sampleDecreeRings(0, 0);
        for (const fi of levels) {
          const r = sampleDecreeRings(fi, fi);
          expect(r.minCr, `Law ${lawIdx} fi=${fi} decree ring WCAG >= 3.0`).toBeGreaterThanOrEqual(3.0);
          expect(r.minLum, `Law ${lawIdx} fi=${fi} decree ring monotonic`).toBeGreaterThanOrEqual(prevMinLum - 1e-6);
          prevMinLum = r.minLum;
        }
        // Spawned Flash-OFF, then toggled Flash-ON mid-ring at 5% & 50%
        const offTo5 = sampleDecreeRings(0, 0.05);
        expect(offTo5.minCr, `Law ${lawIdx} OFF->5% WCAG >= 3.0`).toBeGreaterThanOrEqual(3.0);
        expect(offTo5.minLum, `Law ${lawIdx} OFF->5% >= 0%`).toBeGreaterThanOrEqual(r0.minLum - 1e-6);
      }

      // Ashencrown climax Boss kill -> 145ms hitstop + 56 scrap + playBossClimaxDeath SFX
      const sClimax = attachSceneMocks(new AshtideScene(), true);
      vi.spyOn(sClimax.soundEngine as unknown as { canSynthesize: () => boolean }, 'canSynthesize').mockReturnValue(true);
      const climaxSfxSpy = vi.spyOn(sClimax.soundEngine, 'playBossClimaxDeath').mockReturnValue(true);
      const stdOnClimaxSpy = vi.spyOn(sClimax.soundEngine, 'playBossDeathExplosion').mockReturnValue(true);
      sClimax.sim.tide = 20;
      sClimax.consumeSimEvents([
        {
          type: 'kill',
          tick: 500,
          targetId: 2001,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 51,
          angle: -Math.PI / 2,
          overkillDamage: 25,
          isCrit: true,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
      ]);
      expect(sClimax.hitstopController.remainingMs).toBeCloseTo(BOSS_CLIMAX_KILL_HITSTOP_MS, 4);
      expect(sClimax.hitstopController.remainingMs).toBeGreaterThan(BOSS_KILL_HITSTOP_MS);
      expect(sClimax.bossDeathFx.isActive()).toBe(true);
      expect(sClimax.bossDeathFx.getActiveScrapView().length).toBe(56);
      expect(climaxSfxSpy).toHaveBeenCalledTimes(1);
      expect(stdOnClimaxSpy).not.toHaveBeenCalled();

      // HitstopController.setConfig preserves active 145ms climax hitstop (never truncates to 115ms)
      const hs = new HitstopController({ bossKillMs: BOSS_KILL_HITSTOP_MS });
      expect(hs.trigger('boss_kill', BOSS_CLIMAX_KILL_HITSTOP_MS)).toBe(true);
      expect(hs.remainingMs).toBeCloseTo(145, 4);
      hs.setConfig({ enabled: true });
      expect(hs.remainingMs).toBeCloseTo(145, 4);
      hs.setConfig({ scale: 0.5 });
      expect(hs.remainingMs).toBeCloseTo(72.5, 4);
      hs.setConfig({ scale: 0 });
      expect(hs.remainingMs).toBe(0);
      expect(hs.trigger('boss_kill', BOSS_CLIMAX_KILL_HITSTOP_MS)).toBe(false);
      hs.setConfig({ enabled: false, scale: 1 });
      expect(hs.trigger('boss_kill', BOSS_CLIMAX_KILL_HITSTOP_MS)).toBe(false);
    });
  });

  describe('9. R5 Grand Climax Victory Outro & Render/HUD Audit Fixes', () => {
    it('1. executes full 3-act Tide 20 Grand Climax Victory Outro (zero save loss, preserved 145ms hitstop & collapse shake, banished phantoms, Act 2 banner, Act 3 crest/subtitle, ?tide=20 parity, skip & [R] reset)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.tide = 20;

      // Seed living Ashencrown + 4 non-boss ashers pre-step so banished phantoms are captured cleanly
      const ashen = makeAshencrownAsher({ id: 2001, formIndex: 3, x: 270, y: 340 });
      const escort1: Asher = {
        ...makeIronspineAsher({ id: 2101, isBoss: false, kind: 'cinder-dart', name: '炭镖', x: 180, y: 380, radius: 14 }),
        tidebringerId: undefined,
      };
      const escort2: Asher = {
        ...makeIronspineAsher({ id: 2102, isBoss: false, kind: 'ember-spitter', name: '烬吐者', x: 360, y: 420, radius: 16 }),
        tidebringerId: undefined,
      };
      s.sim.ashers = [ashen, escort1, escort2];
      s.bossPresentation.update(
        { tide: 20, tideTick: 900, pendingSpawns: [], activeBoss: ashen },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.capturePreStepAsherSnapshots();

      const ashBefore = s.getMetaStore().getState().ash;
      const runsBefore = s.getMetaStore().getState().stats.runsCompleted;
      const victoriesBefore = s.getMetaStore().getState().stats.victories;
      const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');

      // Climax kill + victory run_end arrive on the same tick
      s.sim.ashers = [];
      s.sim.phase = 'victory';
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 901,
          targetId: 2001,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 44,
          angle: -Math.PI / 2,
          overkillDamage: 40,
          isCrit: true,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        {
          type: 'run_end',
          tick: 901,
          outcome: 'victory',
          finalTide: 20,
          kills: 240,
          score: 7200,
        },
      ]);
      s.freezeEndPhaseVisuals('victory');

      // ZERO SAVE LOSS: meta store settled IMMEDIATELY on run_end before Act 3 opens
      expect(s.getMetaStore().getState().stats.runsCompleted).toBe(runsBefore + 1);
      expect(s.getMetaStore().getState().stats.victories).toBe(victoriesBefore + 1);
      expect(s.getMetaStore().getState().ash).toBeGreaterThan(ashBefore);

      // Act 1 (detonation): 145ms hitstop, BossDeathFx, BossPresentation drain & banished phantoms all preserved!
      expect(s.climaxVictoryTriggeredThisRun).toBe(true);
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
      expect(s.hitstopController.remainingMs).toBeCloseTo(BOSS_CLIMAX_KILL_HITSTOP_MS, 4);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossPresentation.getState().bar.visible).toBe(true);
      expect(s.activeBanishedPhantomCount).toBe(2);
      expect(s.settlementRollMs).toBe(0);

      // Telemetry exposes climaxOutroAct & climaxOutroHoldingSettlement
      const telemAct1 = (window as unknown as { __ashtideTelemetry?: () => Record<string, unknown> }).__ashtideTelemetry?.();
      expect(telemAct1?.climaxOutroAct).toBe('detonation');
      expect(telemAct1?.climaxOutroHoldingSettlement).toBe(true);
      expect((telemAct1?.meta as { settlementOpen: boolean }).settlementOpen).toBe(false);

      // Act 1 overlay stays 100% unobstructed; banished phantoms render on fxGfx with 0 strokePath
      s.overlayGfx.clear();
      s.renderOverlays();
      expect(s.overlayGfx.ops.length).toBe(0);
      expect(s.overlayTitle.visible).toBe(false);
      expect(s.climaxBannerTitleLabel.visible).toBe(false);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.strokeRectCount).toBe(0);

      // Advance past 145ms climax hitstop through Act 1 collapse stages -> camera shake fires cleanly!
      for (let step = 0; step < 25; step += 1) {
        s.update(1000 + step * 30, 30);
      }
      expect(s.hitstopController.remainingMs).toBe(0);
      expect(shakeSpy).toHaveBeenCalled();
      expect(s.settlementRollMs).toBe(0);

      // Advance into Act 2 (tide_recede: 1500..3500ms)
      let tMs = 1750;
      while (s.climaxVictoryOutro.getSnapshot().elapsedMs < CLIMAX_OUTRO_DETONATION_END_MS + 500) {
        s.update(tMs, 50);
        tMs += 50;
      }
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('tide_recede');
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
      expect(s.settlementRollMs).toBe(0);
      expect(s.overlayTitle.visible).toBe(false);
      expect(s.climaxBannerTitleLabel.visible).toBe(true);
      expect(s.climaxBannerTitleLabel.text).toBe(CLIMAX_OUTRO_BANNER_TITLE);
      expect(s.climaxBannerSubLabel.visible).toBe(true);
      expect(s.climaxBannerSubLabel.text).toBe(CLIMAX_OUTRO_BANNER_SUBTITLE);
      expect(s.overlayGfx.strokePathCount).toBe(0);
      expect(s.overlayGfx.strokeRectCount).toBe(0);

      // Step cleanly onto the exact natural Act 2 -> Act 3 boundary (elapsedMs = 3500ms, fadeAlpha = 0):
      // (a) natural transition MUST arm a >= 150ms input cooldown to prevent late skip-click click-through;
      // (b) milestone extras (green bar / new-best badge) MUST NOT float naked while card fadeAlpha < 0.35!
      while (s.climaxVictoryOutro.getSnapshot().elapsedMs < CLIMAX_OUTRO_TOTAL_MS) {
        const rem = CLIMAX_OUTRO_TOTAL_MS - s.climaxVictoryOutro.getSnapshot().elapsedMs;
        const stepDt = Math.min(50, rem);
        s.update(tMs, stepDt);
        tMs += stepDt;
      }
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      expect(s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha).toBeCloseTo(0, 6);
      expect((s as unknown as { endCooldownMs: number }).endCooldownMs).toBeGreaterThanOrEqual(150);
      const orphanMilestoneOps = s.overlayGfx.ops.filter(
        (o) => o.op === 'rect' && o.y !== undefined && o.y >= 525 && o.y <= 555,
      );
      expect(orphanMilestoneOps.length).toBe(0);

      // Advance past 3500ms -> Act 3 (settlement) unlocks with crest, molten-gold double border, title & subtitle
      while (s.climaxVictoryOutro.getSnapshot().elapsedMs < CLIMAX_OUTRO_TOTAL_MS + 300) {
        s.update(tMs, 50);
        tMs += 50;
      }
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
      expect(s.bossPresentation.getState().bar.visible).toBe(false);
      expect(s.climaxBannerTitleLabel.visible).toBe(false);
      expect(s.settlementRollMs).toBeGreaterThan(0);
      expect(s.overlayTitle.visible).toBe(true);
      expect(s.overlayTitle.text).toBe(CLIMAX_VICTORY_TITLE_TEXT);
      expect(s.overlayTitle.y).toBe(322);
      expect(s.settlementClimaxSubtitleLabel.visible).toBe(true);
      expect(s.settlementClimaxSubtitleLabel.text).toBe(CLIMAX_VICTORY_SUBTITLE_TEXT);
      expect(s.settlementClimaxSubtitleLabel.y).toBe(355);
      // Crest rendered cleanly in y=156..204 above the settlement card with zero strokePath/strokeRect
      const crestOps = s.overlayGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          o.y !== undefined &&
          o.y >= CLIMAX_OUTRO_CREST_BOUNDS.y - 1 &&
          o.y <= CLIMAX_OUTRO_CREST_BOUNDS.y + CLIMAX_OUTRO_CREST_BOUNDS.h + 1,
      );
      expect(crestOps.length).toBeGreaterThan(10);
      expect(s.overlayGfx.strokePathCount).toBe(0);
      expect(s.overlayGfx.strokeRectCount).toBe(0);

      // [R] resets outro, phantom pool, and ceremonial labels immediately
      s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(s.climaxVictoryTriggeredThisRun).toBe(false);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('idle');
      expect(s.activeBanishedPhantomCount).toBe(0);
      expect(s.climaxBannerTitleLabel.visible).toBe(false);
      expect(s.settlementClimaxSubtitleLabel.visible).toBe(false);

      // Instant skip via [Space] & ?tide=20 dev-jump parity (lastRunSettlement === null still shows Grand Victory visuals!)
      const sJump = attachSceneMocks(new AshtideScene(), true);
      sJump.devStartTide = 20;
      sJump.sim.tide = 20;
      sJump.sim.phase = 'victory';
      sJump.consumeSimEvents([
        {
          type: 'kill',
          tick: 910,
          targetId: 2002,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 44,
          angle: -Math.PI / 2,
          overkillDamage: 20,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        {
          type: 'run_end',
          tick: 910,
          outcome: 'victory',
          finalTide: 20,
          kills: 30,
          score: 1800,
        },
      ]);
      expect(sJump.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
      sJump.endCooldownMs = 0;
      sJump.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(sJump.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
      expect(sJump.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      sJump.overlayGfx.clear();
      sJump.renderOverlays();
      expect(sJump.overlayTitle.visible).toBe(true);
      expect(sJump.overlayTitle.text).toBe(CLIMAX_VICTORY_TITLE_TEXT);
      expect(sJump.settlementClimaxSubtitleLabel.visible).toBe(true);
      expect(sJump.settlementClimaxSubtitleLabel.text).toBe(CLIMAX_VICTORY_SUBTITLE_TEXT);
      sJump.cleanupSceneLifecycle?.();
      expect(sJump.climaxVictoryOutro.getSnapshot().act).toBe('idle');
    });

    it('2. [Audit #4] dynamically distributes ranged_barrage sightlines, muzzle sparks & defense-line impact rings for count=3 and count=5, and aligns Breachfang F3 interrupt fallback to 0.07', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const defY = s.sim.world.defenseLineY;

      // Helper: count distinct lock-on crossbar centers at defenseLineY (each beam has vertical crossbar from defY-6..defY+6)
      const collectCrossbarXs = (ops: DrawRecord[]): number[] => {
        const xs = new Set<number>();
        for (const op of ops) {
          if (
            op.op === 'tri' &&
            op.color !== 0x0b0e14 &&
            op.x !== undefined &&
            op.x1 !== undefined &&
            op.x2 !== undefined &&
            op.y !== undefined &&
            op.y1 !== undefined &&
            op.y2 !== undefined
          ) {
            const minY = Math.min(op.y, op.y1, op.y2);
            const maxY = Math.max(op.y, op.y1, op.y2);
            if (Math.abs(minY - (defY - 12)) <= 1.5 && Math.abs(maxY - defY) <= 1.5) {
              const minX = Math.min(op.x, op.x1, op.x2);
              const maxX = Math.max(op.x, op.x1, op.x2);
              xs.add(Math.round((minX + maxX) * 0.5));
            }
          }
        }
        return Array.from(xs).sort((a, b) => a - b);
      };

      // A. Veilcaster 3-bolt sightlines -> exact 3 evenly spaced crossbars [-36, 0, +36] around stride-shifted cx
      const veil = makeVeilcasterAsher({
        formIndex: 2,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, veil, 270, 260, 1, 'elite');
      const veilXs = collectCrossbarXs(s.worldGfx.ops);
      expect(veilXs.length).toBe(3);
      expect(Math.abs(veilXs[1]! - 270)).toBeLessThanOrEqual(2);
      expect(veilXs[1]! - veilXs[0]!).toBe(36);
      expect(veilXs[2]! - veilXs[1]!).toBe(36);
      expect(s.worldGfx.strokePathCount).toBe(0);

      // B. Ashencrown dynamic 5-bolt sightlines (driven by bossDef phase pressure.projectileCount -> [-52, -26, 0, +26, +52])
      const ashenPhase2Pressure = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1].pressure as {
        projectileCount: number;
      };
      const origCount = ashenPhase2Pressure.projectileCount;
      try {
        ashenPhase2Pressure.projectileCount = 5;
        const ashen = makeAshencrownAsher({
          formIndex: 2,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 25,
          telegraphTotalTicks: 50,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, ashen, 270, 260, 1, 'elite');
        const ashenXs = collectCrossbarXs(s.worldGfx.ops);
        expect(ashenXs.length).toBe(5);
        expect(Math.abs(ashenXs[2]! - 270)).toBeLessThanOrEqual(2);
        for (let k = 1; k < ashenXs.length; k += 1) {
          expect(ashenXs[k]! - ashenXs[k - 1]!).toBe(26);
        }
        expect(s.worldGfx.strokePathCount).toBe(0);
      } finally {
        ashenPhase2Pressure.projectileCount = origCount;
      }

      // C. Trigger muzzle sparks (ev.value=3 vs ev.value=5) & defense-line impact rings (count=3 vs count=5)
      for (const p of s.particles) p.active = false;
      for (const r of s.impactRings) r.active = false;
      const bossAshen = makeAshencrownAsher({ id: 2201, formIndex: 2, x: 270, y: 340 });
      s.sim.ashers = [bossAshen];
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 700,
          targetId: 2201,
          kind: 'tidebringer-ashencrown',
          abilityKind: 'ranged_barrage',
          phase: 'trigger',
          x: 270,
          y: 340,
          value: 5,
        },
        {
          type: 'turret_hit',
          tick: 700,
          targetId: 2201,
          damage: 10,
          remainingHp: 90,
          sourceX: 270,
          sourceY: 340,
          attackKind: 'barrage',
        },
      ]);
      const muzzleXs = Array.from(
        new Set(
          s.particles
            .filter((p) => p.active && Math.abs(p.y - 365) < 12)
            .map((p) => Math.round(p.x)),
        ),
      ).sort((a, b) => a - b);
      expect(muzzleXs).toEqual([246, 258, 270, 282, 294]);
      const wallRingXs = s.impactRings
        .filter((r) => r.active && Math.abs(r.y - defY) <= 1)
        .map((r) => Math.round(r.x))
        .sort((a, b) => a - b);
      expect(wallRingXs).toEqual([218, 244, 270, 296, 322]);

      // D. Breachfang Form 3 interrupt threshold fallback: 0.07 (not 0.08) reaches 100% fill at 7% maxHp damage
      const bf7 = makeBreachfangAsher({
        formIndex: 3,
        maxHp: 1000,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 54,
        chargeInterruptThresholdRatio: undefined,
        telegraphDamageTaken: 70, // exact 0.07 * 1000
      });
      const bf8 = makeBreachfangAsher({
        formIndex: 3,
        maxHp: 1000,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 54,
        chargeInterruptThresholdRatio: undefined,
        telegraphDamageTaken: 80, // 0.08 * 1000 -> clamped to same 100% fill if threshold is 0.07
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bf7, 270, 320, 1, 'elite');
      const ops7 = s.worldGfx.ops.length;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bf8, 270, 320, 1, 'elite');
      const ops8 = s.worldGfx.ops.length;
      expect(ops7).toBe(ops8);
    });

    it('3. [Audit #5] retains Boss formIndex & formLabel across kill-frame and 350ms drain in BossPresentationController and clears hordeSpecialFx/hitFlashController in freezeEndPhaseVisuals', () => {
      // A. Veilcaster & Ashencrown Form 3 kill-frame + 350ms drain NEVER flash back to 'Ⅰ 铁脊坚壁'
      for (const [id, name, expectedLabel] of [
        ['tidebringer-veilcaster', '灰幕铸潮者', 'Ⅲ 孤幕崩压'],
        ['tidebringer-ashencrown', '终烬执潮者', 'Ⅲ 三律·红线死斗'],
      ] as const) {
        const ctrl = new BossPresentationController();
        const bossSnap: BossSnapshot = {
          id: 500,
          name,
          x: 270,
          y: 340,
          radius: 44,
          hp: 100,
          maxHp: 1000,
          shield: 0,
          maxShield: 0,
          formIndex: 3,
          tidebringerId: id,
        };
        const alive = ctrl.update(
          { tide: 20, tideTick: 300, pendingSpawns: [], activeBoss: bossSnap },
          16,
          DEFAULT_ACCESSIBILITY,
        );
        expect(alive.bar.formIndex).toBe(3);
        expect(alive.bar.formLabel).toBe(expectedLabel);

        // Kill tick (activeBoss = null)
        const killTick = ctrl.update(
          { tide: 20, tideTick: 301, pendingSpawns: [], activeBoss: null },
          16,
          DEFAULT_ACCESSIBILITY,
        );
        expect(killTick.bar.visible).toBe(true);
        expect(killTick.bar.formIndex).toBe(3);
        expect(killTick.bar.formLabel).toBe(expectedLabel);

        // Mid 350ms drain
        const midDrain = ctrl.update(
          { tide: 20, tideTick: 310, pendingSpawns: [], activeBoss: null },
          150,
          DEFAULT_ACCESSIBILITY,
        );
        expect(midDrain.bar.visible).toBe(true);
        expect(midDrain.bar.formIndex).toBe(3);
        expect(midDrain.bar.formLabel).toBe(expectedLabel);
        expect(midDrain.bar.formLabel).not.toBe('Ⅰ 铁脊坚壁');
      }

      // B. freezeEndPhaseVisuals resets active hordeSpecialFx & hitFlashController so spits/flashes never linger over victory
      const s = attachSceneMocks(new AshtideScene(), true);
      s.hordeSpecialFx.triggerSpitterAttack(270, 300, 270, DEFENSE_LINE_Y, DEFAULT_ACCESSIBILITY, 'acid');
      s.hitFlashController.trigger('9001', 'crit');
      expect(s.hordeSpecialFx.isActive()).toBe(true);
      expect(s.hitFlashController.getFlashState('9001', DEFAULT_ACCESSIBILITY).active).toBe(true);
      s.sim.phase = 'victory';
      s.freezeEndPhaseVisuals('victory');
      expect(s.hordeSpecialFx.isActive()).toBe(false);
      expect(s.hitFlashController.getFlashState('9001', DEFAULT_ACCESSIBILITY).active).toBe(false);
    });

    it('4. [R29-D5, R4-B P1-2/P1-3, @tide-juice 06:04] enforces Law 3 Flash-OFF WCAG >= 3.2:1, immediate cycleFlashAccessibility sync, touch aim tether Boss clamp, and highway clipping on aura/lunge/death FX', () => {
      const s = attachSceneMocks(new AshtideScene(), true);

      // A. [R29-D5] Ashencrown Law 3 non-hot Flash-OFF border (0xe8677a @ 0.88): WCAG >= 3.2:1 vs BOTH trough & asphalt + 6-level monotonicity
      s.sim.tide = 20;
      const ashenL3 = makeAshencrownAsher({ id: 2301, formIndex: 3, y: 260, entranceComplete: true });
      s.sim.ashers = [ashenL3];
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 0; // non-hot Law 3 state
      s.bossPresentation.update(
        { tide: 20, tideTick: 500, pendingSpawns: [], activeBoss: ashenL3 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      let prevLum = -1;
      for (const fi of [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const capOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === 52 && o.y === 109 && o.color !== 0x0b0e14,
        );
        expect(capOp).toBeDefined();
        if (fi === 0) {
          expect(capOp!.color).toBe(0xe8677a);
          expect(capOp!.alpha).toBeCloseTo(0.88, 3);
        }
        expect(blendedContrastRatio(capOp!.color, capOp!.alpha, BOSS_BAR_TROUGH_HEX)).toBeGreaterThanOrEqual(3.2);
        expect(blendedContrastRatio(capOp!.color, capOp!.alpha, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(3.2);
        const lum = relativeLuminance(blendOverBg(capOp!.color, capOp!.alpha, BOSS_BAR_TROUGH_HEX));
        expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-6);
        prevLum = lum;
      }

      // B. [R4-B P1-2] cycleFlashAccessibility immediately syncs active bossDeathFx & bossPresentation
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.bossDeathFx.triggerBossDeath(270, 340, 44, ROAD_BOUNDS, 77, s.accessibility);
      s.bossPresentation.update(
        { tide: 20, tideTick: 501, pendingSpawns: [], activeBoss: ashenL3 },
        16,
        s.accessibility,
      );
      const flashTrim = s.bossPresentation.getState().bar.profile.barTrim;
      s.cycleFlashAccessibility(); // 100% -> 50%
      s.cycleFlashAccessibility(); // 50% -> OFF
      expect(s.accessibility.flashEnabled).toBe(false);
      expect(s.bossPresentation.getState().bar.profile.barTrim).not.toBe(flashTrim);
      expect(s.bossDeathFx.getActiveRingsView().every((r) => r.isNonFlashSilhouette)).toBe(true);
      s.bossDeathFx.reset();

      // C. [R4-B P1-3] Touch aim tether Y clamped to bossBarMinReticleY (never pierces Boss HP bar / Law Badge)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY };
      s.bossLawBadgeVisible = true;
      s.sim.turret.overheated = false;
      s.touchTracker.onPointerDown({
        pointerId: 7,
        x: 270,
        y: 120,
        wasTouch: true,
        role: 'aim',
        nowMs: 100,
      });
      s.hudGfx.clear();
      s.renderHud();
      const tetherTris = s.hudGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xbae6fd);
      expect(tetherTris.length).toBeGreaterThanOrEqual(2);
      for (const op of tetherTris) {
        const minY = Math.min(op.y ?? 999, op.y1 ?? 999, op.y2 ?? 999);
        expect(minY).toBeGreaterThanOrEqual(146 - 5 - 1e-3);
      }

      // D. [@tide-juice 06:04] 3 Boss Boundary Clips strictly inside WORLD_HIGHWAY_CLIP_BOUNDS ([50, 490] x [74, 820])
      const assertAllOpsInsideHighway = (ops: DrawRecord[], label: string): void => {
        for (const op of ops) {
          if (op.op === 'tri') {
            for (const x of [op.x, op.x1, op.x2]) {
              expect(x, `${label} tri x`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
              expect(x, `${label} tri x`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
            }
            for (const y of [op.y, op.y1, op.y2]) {
              expect(y, `${label} tri y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
              expect(y, `${label} tri y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
            }
          } else if (op.op === 'rect') {
            expect(op.x, `${label} rect x`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect((op.x ?? 0) + (op.w ?? 0), `${label} rect right`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
            expect(op.y, `${label} rect y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect((op.y ?? 0) + (op.h ?? 0), `${label} rect bottom`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        }
      };

      // D1: Escort bulwark ground aura clipped near left wall & top engage boundary
      const wallVeil = makeVeilcasterAsher({
        id: 2401,
        x: 90,
        y: 120,
        escortAuraRadius: 170,
        entranceComplete: true,
      });
      s.sim.ashers = [wallVeil];
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, wallVeil, 90, 120, true);
      expect(s.worldGfx.ops.length).toBeGreaterThan(20);
      assertAllOpsInsideHighway(s.worldGfx.ops, 'drawBossGroundLayer aura');

      // D2: Boss lunge_surge chevrons clipped/skipped cleanly past DEFENSE_LINE_Y=820
      // At y=710 (r=44, interruptArcR=58), Boss hull/arcs end <= 774 while Chevron 2 straddles y=814..826 -> clipped <= 820!
      const wallBreach = makeBreachfangAsher({
        id: 2402,
        formIndex: 3,
        x: 270,
        y: 710,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 54,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, wallBreach, 270, 710, 1, 'elite');
      const breachChevTris = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          Math.max(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0) >= 780,
      );
      expect(breachChevTris.length).toBeGreaterThan(0);
      for (const op of breachChevTris) {
        const maxY = Math.max(op.y ?? 0, op.y1 ?? 0, op.y2 ?? 0);
        expect(maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }

      // Also verify Ironspine strokePath chevrons skip any chevron extending past DEFENSE_LINE_Y=820
      const wallIron = makeIronspineAsher({
        id: 2403,
        formIndex: 3,
        x: 270,
        y: 745,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 45,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, wallIron, 270, 745, 1, 'elite');
      for (const py of s.worldGfx.pathYs) {
        expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }

      // D3: Boss death explosions / shockwave rings / spark rays clipped to WORLD_HIGHWAY_CLIP_BOUNDS
      s.bossDeathFx.triggerBossDeath(95, 130, 44, ROAD_BOUNDS, 123, DEFAULT_ACCESSIBILITY);
      s.bossDeathFx.update(180, DEFAULT_ACCESSIBILITY);
      s.fxGfx.clear();
      s.renderWorld(1);
      // Filter Boss death ops via dedicated call on fresh fxGfx
      s.fxGfx.clear();
      (s as unknown as { drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void }).drawBossDeathExplosions(
        s.fxGfx,
        true,
      );
      expect(s.fxGfx.ops.length).toBeGreaterThan(30);
      assertAllOpsInsideHighway(s.fxGfx.ops, 'drawBossDeathExplosions');
    });
  });

  describe('Commit #21 — Boss Counterplay Callouts, Pushback Drag Streaks, Highway Clipping, Act 3 Zero-GC & AUDIT-01', () => {
    it('1. [R6 P2-1 & Red-Team A3] clips Breachfang interrupt arc, stagger halo/skids, heat_flare ring, ranged_barrage crossbars, Ashencrown F3 astral rings, and lunge_surge streaks strictly inside WORLD_HIGHWAY_CLIP_BOUNDS', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const assertOpsInsideHighway = (ops: DrawRecord[], label: string): void => {
        for (const op of ops) {
          if (op.op === 'tri') {
            const xs = [op.x, op.x1, op.x2].filter((v): v is number => v !== undefined);
            const ys = [op.y, op.y1, op.y2].filter((v): v is number => v !== undefined);
            for (const vx of xs) {
              expect(vx, `${label} tri X >= ROAD_LEFT`).toBeGreaterThanOrEqual(50 - 1e-4);
              expect(vx, `${label} tri X <= ROAD_RIGHT`).toBeLessThanOrEqual(490 + 1e-4);
            }
            for (const vy of ys) {
              expect(vy, `${label} tri Y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(74 - 1e-4);
              expect(vy, `${label} tri Y <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
            }
          } else if (op.op === 'rect' && op.x !== undefined && op.y !== undefined && op.w !== undefined && op.h !== undefined) {
            expect(op.x, `${label} rect X >= ROAD_LEFT`).toBeGreaterThanOrEqual(50 - 1e-4);
            expect(op.x + op.w, `${label} rect X+W <= ROAD_RIGHT`).toBeLessThanOrEqual(490 + 1e-4);
            expect(op.y, `${label} rect Y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(74 - 1e-4);
            expect(op.y + op.h, `${label} rect Y+H <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        }
      };

      // A. Breachfang lunge_surge + semicircular chargeInterrupt arc clipped near defenseLineY and guardrails
      const positions: ReadonlyArray<{ label: string; x: number; y: number }> = [
        { label: 'near-defense-line-center', x: 270, y: 760 },
        { label: 'near-left-guardrail-and-wall', x: 96, y: 758 },
        { label: 'near-right-guardrail-and-wall', x: 444, y: 758 },
      ];
      for (const pos of positions) {
        const baseBreach = makeBreachfangAsher({
          id: 2501,
          formIndex: 3,
          x: pos.x,
          y: pos.y,
          maxHp: 2100,
          hp: 2100,
          shield: 0,
          maxShield: 0,
          telegraphKind: null,
          telegraphTicksLeft: 0,
          telegraphTotalTicks: 0,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, baseBreach, pos.x, pos.y, 1, 'elite');
        const baseOpCount = s.worldGfx.ops.length;

        const breach = makeBreachfangAsher({
          id: 2501,
          formIndex: 3,
          x: pos.x,
          y: pos.y,
          maxHp: 2100,
          hp: 2100,
          shield: 0,
          maxShield: 0,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 63,
          telegraphDamageTaken: 90,
          chargeInterruptThresholdRatio: 0.07,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, breach, pos.x, pos.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount, `${pos.label}: zero strokePath`).toBe(0);
        const telegraphOps = s.worldGfx.ops.slice(baseOpCount).filter((o) => o.op === 'tri');
        const arcOps = telegraphOps.filter(
          (o) => o.color === 0x0b0e14 || o.color === 0x94a3b8 || o.color === 0xfde047,
        );
        expect(telegraphOps.length, `${pos.label}: telegraph emitted ops`).toBeGreaterThan(20);
        expect(arcOps.length, `${pos.label}: clipped interrupt arc emitted triangles`).toBeGreaterThanOrEqual(8);
        assertOpsInsideHighway(telegraphOps, pos.label);
      }

      // B. Breachfang stagger halo + fracture lines + skid marks at y=770, x=96
      const staggerBase = makeBreachfangAsher({ id: 2502, formIndex: 1, x: 96, y: 770, shield: 0, maxShield: 0, chargeInterruptStaggerTicks: 0 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, staggerBase, 96, 770, 1, 'elite');
      const staggerBaseCount = s.worldGfx.ops.length;
      const staggerActive = makeBreachfangAsher({ id: 2502, formIndex: 1, x: 96, y: 770, shield: 0, maxShield: 0, chargeInterruptStaggerTicks: 40 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, staggerActive, 96, 770, 1, 'elite');
      const staggerOps = s.worldGfx.ops.slice(staggerBaseCount).filter((o) => o.op === 'tri');
      expect(staggerOps.length).toBeGreaterThan(20);
      assertOpsInsideHighway(staggerOps, 'Breachfang stagger halo/skids');

      // C. heat_flare outer shrinking ring at y=780 (ringR = r+30 = 81 -> unclipped 861 > 820)
      const flareBase = makeAshencrownAsher({ id: 2503, formIndex: 1, x: 270, y: 780, shield: 0, maxShield: 0, telegraphKind: null });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, flareBase, 270, 780, 1, 'elite');
      const flareBaseCount = s.worldGfx.ops.length;
      const flareActive = makeAshencrownAsher({ id: 2503, formIndex: 1, x: 270, y: 780, shield: 0, maxShield: 0, telegraphKind: 'heat_flare', telegraphTicksLeft: 45, telegraphTotalTicks: 54 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, flareActive, 270, 780, 1, 'elite');
      const flareOps = s.worldGfx.ops.slice(flareBaseCount).filter((o) => o.op === 'tri');
      expect(flareOps.length).toBeGreaterThan(20);
      assertOpsInsideHighway(flareOps, 'Ashencrown heat_flare outer ring');

      // D. ranged_barrage sightlines + crossbars strictly <= DEFENSE_LINE_Y=820
      const barBase = makeAshencrownAsher({ id: 2504, formIndex: 2, x: 270, y: 565, shield: 0, maxShield: 0, telegraphKind: null });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, barBase, 270, 565, 1, 'elite');
      const barBaseCount = s.worldGfx.ops.length;
      const barActive = makeAshencrownAsher({ id: 2504, formIndex: 2, x: 270, y: 565, shield: 0, maxShield: 0, telegraphKind: 'ranged_barrage', telegraphTicksLeft: 30, telegraphTotalTicks: 60 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, barActive, 270, 565, 1, 'elite');
      const barOps = s.worldGfx.ops.slice(barBaseCount).filter((o) => o.op === 'tri');
      expect(barOps.length).toBeGreaterThan(20);
      assertOpsInsideHighway(barOps, 'Ashencrown ranged_barrage crossbars');

      // E. Ashencrown Form 3 rotating astral rings & nodes at y=758 (r=51 prow <= 819; unclipped midRingR=67 -> y=825 > 820 over turret)
      const crownNearWall = makeAshencrownAsher({ id: 2505, formIndex: 3, x: 270, y: 758, shield: 0, maxShield: 0 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, crownNearWall, 270, 758, 1, 'elite');
      const astralRingOps = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          (o.color === 0xfb7185 || o.color === 0xfbbf24 || o.color === 0xfde047) &&
          Math.max(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0) > 812,
      );
      expect(astralRingOps.length).toBeGreaterThan(6);
      for (const op of astralRingOps) {
        const ys = [op.y, op.y1, op.y2].filter((v): v is number => v !== undefined);
        for (const vy of ys) {
          expect(vy, 'Ashencrown F3 astral ring Y <= DEFENSE_LINE_Y').toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }

      // F. lunge_surge speed streaks at y=160 (unclipped cy - r*2.95 = 15 < TOP_ENGAGE_Y=74)
      const surgeTop = makeBreachfangAsher({ id: 2506, formIndex: 1, x: 270, y: 160, shield: 0, maxShield: 0, surgeTicksLeft: 30 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, surgeTop, 270, 160, 1, 'elite');
      const surgeRects = s.worldGfx.ops.filter((o) => o.op === 'rect' && (o.color === 0xfb923c || o.color === 0xfbbf24));
      expect(surgeRects.length).toBeGreaterThanOrEqual(5);
      assertOpsInsideHighway(surgeRects, 'lunge_surge speed streaks near top HUD');
    });

    it('2. [Red-Team A1 & A6] captures all Bosses in capturePreStepAsherSnapshots (0 phantom shards on top-pinned interrupt, accurate same-tick P2->P3 & lethal 齐射打断!), resyncs [B] Flash-OFF callout color, enforces Law Badge floor 152, and clears on openArmory()', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const makeA11y = (fi: number): AccessibilitySettings => ({
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: fi > 0,
        flashIntensity: fi,
      });
      const internals = s as unknown as {
        sweepCalloutLabel: AuditMockText;
        sweepCalloutTimerMs: number;
        sweepCalloutIsBossPriority: boolean;
        sweepCalloutBossKind: 'interrupt' | 'tether' | null;
        bossLawBadgeVisible: boolean;
        relocateSweepCalloutFromPopups: (popups: readonly unknown[]) => void;
        openArmory: (lockMs?: number) => void;
      };

      // A. Top-pinned Breachfang interrupt (pre-step y=152 -> post-step y=148, actual pushback 4px < 12px) MUST spawn 0 drag shards via real capturePreStepAsherSnapshots()
      const topBreach = makeBreachfangAsher({
        id: 2600,
        formIndex: 1,
        x: 270,
        y: 152,
        radius: 49,
        telegraphKind: 'lunge_surge',
        chargeInterruptPushbackPx: 78.75,
      });
      s.sim.ashers = [topBreach];
      s.capturePreStepAsherSnapshots();
      topBreach.y = 148;
      s.accessibility = makeA11y(1);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1190,
          targetId: 2600,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 148,
          value: 132,
        },
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('冲锋打断!');
      const topDragShards = s.particles.filter((p) => p.active && p.kind === 'shard' && p.vy < -100);
      expect(topDragShards.length, 'top-pinned 4px pushback must spawn 0 phantom drag shards').toBe(0);

      // B. Mid-road Breachfang P1 lunge interrupt via real capturePreStepAsherSnapshots() (78.75px pushback) -> 冲锋打断! + 6 drag shards + priority lock
      for (const p of s.particles) {
        p.active = false;
      }
      const breach = makeBreachfangAsher({
        id: 2601,
        formIndex: 1,
        x: 270,
        y: 518.75,
        radius: 49,
        telegraphKind: 'lunge_surge',
        chargeInterruptPushbackPx: 78.75,
      });
      s.sim.ashers = [breach];
      s.capturePreStepAsherSnapshots();
      breach.y = 440;
      s.accessibility = makeA11y(1);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1200,
          targetId: 2601,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 440,
          value: 132,
        },
      ]);
      expect(internals.sweepCalloutLabel.visible).toBe(true);
      expect(internals.sweepCalloutLabel.text).toBe('冲锋打断!');
      expect(internals.sweepCalloutLabel.style.color).toBe('#fde047');
      expect(internals.sweepCalloutIsBossPriority).toBe(true);
      expect(internals.sweepCalloutBossKind).toBe('interrupt');

      const dragShards = s.particles.filter((p) => p.active && p.kind === 'shard' && p.vy < -100);
      expect(dragShards.length).toBe(6);
      for (const p of dragShards) {
        expect(p.x).toBeGreaterThanOrEqual(50);
        expect(p.x).toBeLessThanOrEqual(490);
        expect(p.y).toBeGreaterThanOrEqual(74);
        expect(p.y).toBeLessThanOrEqual(DEFENSE_LINE_Y);
      }

      // [A6] Live [B] Flash-OFF toggle immediately dims active interrupt callout color (#fde047 -> #e0c98a)
      s.accessibility = makeA11y(0.5);
      s.cycleFlashAccessibility(); // 50% -> 0% Flash-OFF
      expect(internals.sweepCalloutLabel.style.color).toBe('#e0c98a');
      expect(relativeLuminance(0xe0c98a)).toBeLessThan(relativeLuminance(0xfde047));

      // Generic killClusterer sweep MUST NOT clobber active high-priority Boss callout
      s.consumeSimEvents([
        { type: 'kill', tick: 1201, targetId: 11, kind: 'ash-dragger', x: 200, y: 400, radius: 12, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false, isSplit: false, reward: 2 },
        { type: 'kill', tick: 1201, targetId: 12, kind: 'ash-dragger', x: 210, y: 405, radius: 12, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false, isSplit: false, reward: 2 },
        { type: 'kill', tick: 1201, targetId: 13, kind: 'ash-dragger', x: 220, y: 410, radius: 12, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false, isSplit: false, reward: 2 },
        { type: 'kill', tick: 1201, targetId: 14, kind: 'ash-dragger', x: 230, y: 415, radius: 12, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false, isSplit: false, reward: 2 },
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('冲锋打断!');
      expect(internals.sweepCalloutIsBossPriority).toBe(true);

      // C. [A1] Same-tick Ashencrown P2 (ranged_barrage) -> P3 (lunge_surge) transition STILL outputs '齐射打断!'
      const crownP2ToP3 = makeAshencrownAsher({
        id: 2602,
        formIndex: 2,
        x: 270,
        y: 565,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [crownP2ToP3];
      s.capturePreStepAsherSnapshots();
      crownP2ToP3.formIndex = 3; // mutated mid-tick into Form 3 (lunge_surge)
      crownP2ToP3.telegraphKind = null;
      s.accessibility = makeA11y(1);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1210,
          targetId: 2602,
          kind: 'tidebringer-ashencrown',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 565,
          value: 730,
        },
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('齐射打断!');

      // D. [A1] Lethal same-tick Veilcaster P2 barrage interrupt (livingBoss removed) STILL outputs '齐射打断!'
      const veilLethal = makeVeilcasterAsher({
        id: 2603,
        formIndex: 2,
        x: 270,
        y: 535,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [veilLethal];
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = []; // boss died on same tick
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1215,
          targetId: 2603,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 535,
          value: 140,
        },
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('齐射打断!');

      // E. Veilcaster P1 shield_tether break -> 链结全破! + live [B] Flash-OFF dimming + Law Badge floor 152 + openArmory() clear
      s.accessibility = makeA11y(1);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1220,
          targetId: 2603,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 160,
          value: 0,
        },
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('链结全破!');
      expect(internals.sweepCalloutLabel.style.color).toBe('#7dd3fc');
      expect(internals.sweepCalloutBossKind).toBe('tether');
      s.accessibility = makeA11y(0.5);
      s.cycleFlashAccessibility(); // 50% -> 0% Flash-OFF
      expect(internals.sweepCalloutLabel.style.color).toBe('#9ccce3');
      expect(relativeLuminance(0x9ccce3)).toBeLessThan(relativeLuminance(0x7dd3fc));

      // [A6] relocateSweepCalloutFromPopups respects bossLawBadgeVisible floor 152
      internals.bossLawBadgeVisible = true;
      internals.sweepCalloutLabel.setPosition(270, 148);
      internals.relocateSweepCalloutFromPopups([]);
      expect(internals.sweepCalloutLabel.y).toBeGreaterThanOrEqual(152);

      // [A6] openArmory() clears callout cleanly so resuming combat never flashes stale text
      internals.openArmory(0);
      expect(internals.sweepCalloutLabel.visible).toBe(false);
      expect(internals.sweepCalloutTimerMs).toBe(0);
      expect(internals.sweepCalloutIsBossPriority).toBe(false);
      expect(internals.sweepCalloutBossKind).toBeNull();
    });

    it('3. [R6 P2-2 & Red-Team A4] caches RunSettlementViewState & formatted stats string across 60Hz Act 3 breathing frames (zero view/string/scratch rebuild) and clears on restart', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastSettlementViewRef: unknown;
        lastSettlementStatsViewRef: unknown;
        lastSettlementStatsText: string;
        climaxCrestInputScratch: object;
        settlementMilestoneScratch: object;
        visualTimeMs: number;
      };
      s.sim.tide = 20;
      s.sim.phase = 'victory';
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1500,
          targetId: 2701,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 350,
          radius: 51,
          angle: -Math.PI / 2,
          overkillDamage: 30,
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
          kills: 2800,
          score: 99000,
        },
      ]);
      s.endCooldownMs = 0;
      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      s.settlementRollMs = 2000;
      s.climaxVictoryOutro.update(600, s.accessibility);

      s.overlayGfx.clear();
      s.renderOverlays();
      const cachedView = internals.lastSettlementViewRef;
      const cachedStatsText = internals.lastSettlementStatsText;
      const crestScratchRef = internals.climaxCrestInputScratch;
      const msScratchRef = internals.settlementMilestoneScratch;
      expect(cachedView).not.toBeNull();
      expect(internals.lastSettlementStatsViewRef).toBe(cachedView);
      expect(cachedStatsText.length).toBeGreaterThan(20);

      for (let i = 1; i <= 10; i += 1) {
        internals.visualTimeMs += 16.67;
        s.climaxVictoryOutro.update(16.67, s.accessibility);
        s.overlayGfx.clear();
        s.renderOverlays();
        expect(internals.lastSettlementViewRef, `Act 3 idle frame #${i} reuses cached view`).toBe(cachedView);
        expect(internals.lastSettlementStatsViewRef, `Act 3 idle frame #${i} reuses stats ref`).toBe(cachedView);
        expect(internals.lastSettlementStatsText, `Act 3 idle frame #${i} reuses stats text`).toBe(cachedStatsText);
        expect(internals.climaxCrestInputScratch).toBe(crestScratchRef);
        expect(internals.settlementMilestoneScratch).toBe(msScratchRef);
        expect(s.overlayGfx.ops.length).toBeGreaterThan(20);
        expect(s.overlayGfx.strokePathCount).toBe(0);
      }

      // Act 3 breathing loop above ticked climaxVictoryOutro directly without scene.update(); clear expired post-skip cooldown before [R]
      s.endCooldownMs = 0;
      s.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(internals.lastSettlementViewRef).toBeNull();
      expect(internals.lastSettlementStatsViewRef).toBeNull();
      expect(internals.lastSettlementStatsText).toBe('');
    });

    it('4. [@tide-juice 13:21 AUDIT-01] drawBossDeathExplosions central composite flash is strictly <= 0.62, CR >= 3.0:1 vs #25282f, and monotonically brighter across {0%, 1%, 5%, 25%, 50%, 100%}', () => {
      const sampleCenterComposite = (fi: number): { lum: number; cr: number; compositeAlpha: number; hasCoreGlow: boolean } => {
        const s = attachSceneMocks(new AshtideScene(), true);
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        s.accessibility = a11y;
        s.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 20261201, a11y);
        const fbOut = s.bossDeathFx.update(0, a11y);
        (s as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = fbOut;
        s.fxGfx.clear();
        (s as unknown as { drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void }).drawBossDeathExplosions(
          s.fxGfx,
          fi > 0,
        );

        if (fi === 0) {
          // Non-flash cue ring at 0xd4a56a @ 0.62 over #25282f asphalt (isolated from 0.72 Step-1/2 shock & core rings)
          const nonFlashRing = s.fxGfx.ops.find(
            (o) => o.op === 'tri' && o.color === 0xd4a56a && o.alpha > 0.59 && o.alpha <= 0.63,
          );
          expect(nonFlashRing, 'Flash-OFF nonFlashCue ring drawn').toBeDefined();
          const blended = blendOverBg(nonFlashRing!.color, nonFlashRing!.alpha, BOSS_ASPHALT_HEX);
          const lum = relativeLuminance(blended);
          return {
            lum,
            cr: blendedContrastRatio(nonFlashRing!.color, nonFlashRing!.alpha, BOSS_ASPHALT_HEX),
            compositeAlpha: nonFlashRing!.alpha,
            hasCoreGlow: false,
          };
        }

        // Composite Stage 0 coreFlash (0xffb454) + central 0xfef08a coreGlow over #25282f
        const coreDiskOps = s.fxGfx.ops.filter(
          (o) =>
            o.op === 'tri' &&
            (o.color === 0xffb454 || o.color === 0xfef08a) &&
            o.x !== undefined &&
            Math.abs(o.x - 270) <= 60,
        );
        // Distinct (color, alpha) layers drawn over center
        const layers: Array<{ color: number; alpha: number }> = [];
        for (const op of coreDiskOps) {
          if (!layers.some((l) => l.color === op.color && Math.abs(l.alpha - op.alpha) < 1e-4)) {
            layers.push({ color: op.color, alpha: op.alpha });
          }
        }
        expect(layers.length, `fi=${fi}: both Stage 0 coreFlash and central 0xfef08a coreGlow must draw`).toBeGreaterThanOrEqual(2);
        let curBg = BOSS_ASPHALT_HEX;
        let trans = 1;
        for (const l of layers) {
          curBg = blendOverBg(l.color, l.alpha, curBg);
          trans *= 1 - l.alpha;
        }
        const lum = relativeLuminance(curBg);
        const lBg = relativeLuminance(BOSS_ASPHALT_HEX);
        return {
          lum,
          cr: (Math.max(lum, lBg) + 0.05) / (Math.min(lum, lBg) + 0.05),
          compositeAlpha: 1 - trans,
          hasCoreGlow: layers.some((l) => l.color === 0xfef08a),
        };
      };

      const levels = [0, 0.005, 0.01, 0.05, 0.25, 0.5, 1.0] as const;
      let prevLum = -1;
      let offLum = 0;
      for (const fi of levels) {
        const res = sampleCenterComposite(fi);
        expect(res.compositeAlpha, `fi=${fi} composite flash <= 0.62`).toBeLessThanOrEqual(0.6205);
        expect(res.cr, `fi=${fi} WCAG CR >= 3.0:1`).toBeGreaterThanOrEqual(3.0);
        if (fi === 0) {
          offLum = res.lum;
        } else {
          expect(res.hasCoreGlow, `fi=${fi} central 0xfef08a glow active`).toBe(true);
          expect(res.lum, `fi=${fi} strictly brighter than Flash-OFF`).toBeGreaterThan(offLum);
          if (fi >= 0.05) {
            expect(res.lum, `fi=${fi} strictly > previous level`).toBeGreaterThan(prevLum);
          } else {
            expect(res.lum, `fi=${fi} monotonic >= previous level`).toBeGreaterThanOrEqual(prevLum);
          }
        }
        prevLum = res.lum;
      }

      // Also verify mid-decay t=100ms at fi=0.01 still reserves central 0xfef08a coreGlow (normalized alpha > 0.004)
      const sMid = attachSceneMocks(new AshtideScene(), true);
      const a11y01: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.01 };
      sMid.accessibility = a11y01;
      sMid.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 20261201, a11y01);
      sMid.bossDeathFx.update(0, a11y01);
      (sMid as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = sMid.bossDeathFx.update(100, a11y01);
      sMid.fxGfx.clear();
      (sMid as unknown as { drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void }).drawBossDeathExplosions(
        sMid.fxGfx,
        true,
      );
      expect(sMid.fxGfx.ops.some((o) => o.op === 'tri' && o.color === 0xfef08a && o.alpha > 0.01)).toBe(true);
    });
  });

  describe('Commit #24 — R8 Render/HUD/Outro/Perf Quality Hardening', () => {
    const assertOpsInHighway = (ops: DrawRecord[], label: string): void => {
      for (const op of ops) {
        if (op.op === 'tri') {
          const xs = [op.x, op.x1, op.x2].filter((v): v is number => v !== undefined);
          const ys = [op.y, op.y1, op.y2].filter((v): v is number => v !== undefined);
          for (const vx of xs) {
            expect(vx, `${label} tri X >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(vx, `${label} tri X <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
          for (const vy of ys) {
            expect(vy, `${label} tri Y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect(vy, `${label} tri Y <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        } else if (
          op.op === 'rect' &&
          op.x !== undefined &&
          op.y !== undefined &&
          op.w !== undefined &&
          op.h !== undefined
        ) {
          expect(op.x, `${label} rect X >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(op.x + op.w, `${label} rect X+W <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(op.y, `${label} rect Y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(op.y + op.h, `${label} rect Y+H <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }
    };

    const makeTestProjectile = (id: number, overrides: Partial<Projectile> = {}): Projectile => ({
      id,
      weaponId: 'ash-gatling',
      x: 270,
      y: 420,
      prevX: 270,
      prevY: 440,
      vx: 0,
      vy: -600,
      radius: 5,
      damage: 20,
      baseDamage: 20,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 60,
      ...overrides,
    });

    it('1. [C2-1 · P1] suppresses frozen mid-flight projectiles and delayed_mortar landing rings during T20 Climax Victory Outro while preserving non-climax rendering', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.tide = 20;
      s.sim.ashers = [];
      s.sim.projectiles = [
        makeTestProjectile(9101, { delivery: 'rapid_stream', x: 240, y: 460, prevX: 240, prevY: 480 }),
        makeTestProjectile(9102, {
          weaponId: 'saw-boomerang',
          delivery: 'returning_blade',
          x: 310,
          y: 380,
          prevX: 310,
          prevY: 400,
          bladePhase: 'outbound',
        }),
        makeTestProjectile(9103, {
          weaponId: 'cinderlob-mortar',
          delivery: 'delayed_mortar',
          x: 270,
          y: 520,
          prevX: 270,
          prevY: 530,
          targetX: 270,
          targetY: 360,
          blastRadius: 72,
          mortarProgress: 0.55,
          fuseRemainingTicks: 18,
          fuseTicks: 40,
        }),
      ];

      // During T20 Climax Victory Outro: ZERO frozen mid-flight projectile / mortar-ring ops on fxGfx
      s.sim.phase = 'victory';
      s.climaxVictoryTriggeredThisRun = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.ops.length, 'T20 climax victory outro must suppress frozen projectiles & mortar rings').toBe(0);

      // During normal combat (or non-climax victory), projectiles & mortar rings still render
      s.climaxVictoryTriggeredThisRun = false;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.ops.length, 'non-climax victory still renders projectiles').toBeGreaterThan(20);
    });

    it('2. [C2-2 · P1] guards [R] on victory/defeat and [H] on victory with endCooldownMs + Act 1/2 skip, and resets bossDeathFx & banished phantoms on openArmory', () => {
      // 2A. [R] on defeat respects endCooldownMs > 0
      const sDef = attachSceneMocks(new AshtideScene(), true);
      const defeatSim = sDef.sim;
      sDef.sim.phase = 'defeat';
      sDef.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 7, kills: 80, score: 1200 },
      ]);
      expect(sDef.endCooldownMs).toBe(300);
      sDef.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(sDef.sim, '[R] during defeat endCooldownMs > 0 must NOT restart').toBe(defeatSim);
      expect(sDef.sim.phase).toBe('defeat');
      sDef.endCooldownMs = 0;
      sDef.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(sDef.sim, '[R] after defeat endCooldownMs === 0 restarts cleanly').not.toBe(defeatSim);
      expect(sDef.sim.phase).toBe('combat');

      // 2B. [R] during T20 Climax Outro Act 1/2: blocked during endCooldownMs > 0, skips to Settlement when cooled, respects post-skip 200ms cooldown, then restarts
      const sVicR = attachSceneMocks(new AshtideScene(), true);
      const vicSimR = sVicR.sim;
      sVicR.sim.tide = 20;
      sVicR.sim.phase = 'victory';
      sVicR.consumeSimEvents([
        {
          type: 'kill',
          tick: 1200,
          targetId: 2401,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 44,
          angle: -Math.PI / 2,
          overkillDamage: 30,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        { type: 'run_end', tick: 1200, outcome: 'victory', finalTide: 20, kills: 300, score: 12000 },
      ]);
      expect(sVicR.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
      expect(sVicR.endCooldownMs).toBe(300);

      sVicR.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(sVicR.sim, '[R] during Act 1 endCooldownMs > 0 stays in run').toBe(vicSimR);
      expect(sVicR.climaxVictoryOutro.isHoldingSettlement(), '[R] during Act 1 endCooldownMs > 0 does NOT skip').toBe(true);

      sVicR.endCooldownMs = 0;
      sVicR.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(sVicR.sim, '[R] during Act 1/2 skips to Settlement instead of instant restart').toBe(vicSimR);
      expect(sVicR.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
      expect(sVicR.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      expect(sVicR.endCooldownMs).toBe(200);

      sVicR.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(sVicR.sim, '[R] during post-skip 200ms cooldown must NOT restart').toBe(vicSimR);

      sVicR.endCooldownMs = 0;
      sVicR.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(sVicR.sim, '[R] on cooled Act 3 Settlement restarts cleanly').not.toBe(vicSimR);
      expect(sVicR.sim.phase).toBe('combat');

      // 2C. [H] during T20 Climax Outro Act 1/2 & Act 3 + openArmory FX cleanup
      const sVicH = attachSceneMocks(new AshtideScene(), true);
      const internalsH = sVicH as unknown as {
        armoryOpen: boolean;
        lastBossDeathFeedback: unknown;
      };
      const ashenH = makeAshencrownAsher({ id: 2402, x: 270, y: 340 });
      const escortH = makeIronspineAsher({ id: 2403, isBoss: false, kind: 'crawler', x: 220, y: 400, radius: 16 });
      sVicH.sim.tide = 20;
      sVicH.sim.ashers = [ashenH, escortH];
      sVicH.capturePreStepAsherSnapshots();
      sVicH.sim.ashers = [];
      sVicH.sim.phase = 'victory';
      sVicH.consumeSimEvents([
        {
          type: 'kill',
          tick: 1210,
          targetId: 2402,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 44,
          angle: -Math.PI / 2,
          overkillDamage: 30,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        { type: 'run_end', tick: 1210, outcome: 'victory', finalTide: 20, kills: 300, score: 12000 },
      ]);
      expect(sVicH.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
      expect(sVicH.bossDeathFx.isActive()).toBe(true);
      expect(sVicH.activeBanishedPhantomCount).toBe(1);
      expect(internalsH.lastBossDeathFeedback).not.toBeNull();

      // [H] during endCooldownMs > 0 in Act 1: ignored
      sVicH.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(internalsH.armoryOpen).toBe(false);
      expect(sVicH.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

      // [H] after cooldown in Act 1/2: skips to Act 3 Settlement (does NOT jump straight into Armory)
      sVicH.endCooldownMs = 0;
      sVicH.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(internalsH.armoryOpen).toBe(false);
      expect(sVicH.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
      expect(sVicH.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      expect(sVicH.endCooldownMs).toBe(200);

      // [H] during post-skip 200ms cooldown: still blocked
      sVicH.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(internalsH.armoryOpen).toBe(false);

      // [H] after post-skip cooldown: opens Armory AND clears bossDeathFx, lastBossDeathFeedback, and banished phantoms!
      sVicH.endCooldownMs = 0;
      sVicH.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(internalsH.armoryOpen).toBe(true);
      expect(sVicH.bossDeathFx.isActive(), 'openArmory must reset active bossDeathFx').toBe(false);
      expect(internalsH.lastBossDeathFeedback, 'openArmory must null lastBossDeathFeedback').toBeNull();
      expect(sVicH.activeBanishedPhantomCount, 'openArmory must clear activeBanishedPhantomCount').toBe(0);
      expect(sVicH.banishedAsherPhantoms.some((p) => p.active)).toBe(false);
    });

    it('3. [C3-1 · P1] clips drawBossScrapDebrisAndSmoke (smoke, embers, ground shadows, cogs, spines, plates) strictly inside WORLD_HIGHWAY_CLIP_BOUNDS', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const drawScrap = (s as unknown as {
        drawBossScrapDebrisAndSmoke: (g: AuditMockGraphics, flashVisible: boolean) => void;
      }).drawBossScrapDebrisAndSmoke.bind(s);

      const corners: ReadonlyArray<{ label: string; x: number; y: number }> = [
        { label: 'top-left', x: 56, y: 82 },
        { label: 'top-right', x: 484, y: 82 },
        { label: 'bottom-left', x: 56, y: 812 },
        { label: 'bottom-right', x: 484, y: 812 },
      ];
      for (const corner of corners) {
        s.bossDeathFx.reset();
        s.bossDeathFx.triggerBossDeath(corner.x, corner.y, 44, ROAD_BOUNDS, 20261202, DEFAULT_ACCESSIBILITY);
        for (const dt of [80, 140, 220] as const) {
          s.bossDeathFx.update(dt, DEFAULT_ACCESSIBILITY);
          s.worldGfx.clear();
          drawScrap(s.worldGfx, true);
          expect(s.worldGfx.ops.length, `${corner.label} dt=${dt} must emit smoke/scrap ops`).toBeGreaterThan(20);
          expect(s.worldGfx.strokePathCount, `${corner.label} dt=${dt} zero strokePath`).toBe(0);
          assertOpsInHighway(s.worldGfx.ops, `drawBossScrapDebrisAndSmoke ${corner.label} dt=${dt}`);
        }
      }
    });

    it('4. [C4-1 · P1] emits ZERO WebGL strokePath on Ironspine P3 lunge_surge chevrons, clips them strictly inside WORLD_HIGHWAY_CLIP_BOUNDS, and preserves Canvas fallback', () => {
      // WebGL fast path (fillTriangle present): 0 strokePath, clipped triangles inside highway
      const sWebGL = attachSceneMocks(new AshtideScene(), true);
      for (const pos of [
        { label: 'mid-road', x: 270, y: 260 },
        { label: 'near-wall', x: 270, y: 745 },
        { label: 'near-left-wall', x: 74, y: 745 },
        { label: 'near-right-wall', x: 466, y: 745 },
      ] as const) {
        const iron = makeIronspineAsher({
          id: 2410,
          formIndex: 3,
          x: pos.x,
          y: pos.y,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 20,
          telegraphTotalTicks: 45,
        });
        sWebGL.worldGfx.clear();
        sWebGL.drawAsher(sWebGL.worldGfx, iron, pos.x, pos.y, 1, 'elite');
        expect(sWebGL.worldGfx.strokePathCount, `Ironspine P3 ${pos.label} zero WebGL strokePath`).toBe(0);
        expect(sWebGL.worldGfx.strokeRectCount, `Ironspine P3 ${pos.label} zero WebGL strokeRect`).toBe(0);
        const ironR = computeBossVisualRadius(iron.radius);
        const chevTris = sWebGL.worldGfx.ops.filter(
          (o) =>
            o.op === 'tri' &&
            o.color !== 0x0b0e14 &&
            o.color !== 0x94a3b8 &&
            o.y !== undefined &&
            Math.max(o.y, o.y1 ?? o.y, o.y2 ?? o.y) > pos.y + ironR + 14,
        );
        expect(chevTris.length, `Ironspine P3 ${pos.label} emits chevron triangles`).toBeGreaterThanOrEqual(4);
        assertOpsInHighway(chevTris, `Ironspine P3 chevrons ${pos.label}`);
      }

      // Non-fillTriangle Canvas mock fallback stays intact
      const sCanvas = attachSceneMocks(new AshtideScene(), false);
      const ironCanvas = makeIronspineAsher({
        id: 2411,
        formIndex: 3,
        x: 270,
        y: 260,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 45,
      });
      sCanvas.worldGfx.clear();
      sCanvas.drawAsher(sCanvas.worldGfx, ironCanvas, 270, 260, 1, 'elite');
      expect(sCanvas.worldGfx.strokePathCount).toBeGreaterThanOrEqual(3);
    });

    it('5. [C5-2 · P1] draws universal Charge-Interrupt Progress Arc across all 4 Bosses (default 0.1 threshold) and reflects cumulative shield-shatter proximity', () => {
      const s = attachSceneMocks(new AshtideScene(), true);

      const countInterruptFillTris = (ops: DrawRecord[]): number =>
        ops.filter((o) => o.op === 'tri' && o.color === 0xfde047 && Math.abs(o.alpha - 0.98) < 0.02).length;
      const countInterruptTroughTris = (ops: DrawRecord[]): number =>
        ops.filter((o) => o.op === 'tri' && o.color === 0x0b0e14 && Math.abs(o.alpha - 0.9) < 0.02).length;

      // 5A. Explicit phaseCi thresholds (Ironspine P3 0.06, Ashencrown P3 0.045) + universal 0.1 fallback (Veilcaster P2, Ashencrown P2, synthetic non-phaseCi Boss)
      const bosses: ReadonlyArray<{ label: string; thresholdDmg: number; make: (dmg: number) => Asher }> = [
        {
          label: 'Ironspine P3 lunge_surge',
          thresholdDmg: 60, // Commit #74B explicit phase.chargeInterrupt.damageThresholdRatio = 0.06 * 1000
          make: (dmg) =>
            makeIronspineAsher({
              formIndex: 3,
              maxHp: 1000,
              shield: 0,
              maxShield: 0,
              telegraphKind: 'lunge_surge',
              telegraphTicksLeft: 25,
              telegraphTotalTicks: 60,
              chargeInterruptThresholdRatio: undefined,
              telegraphDamageTaken: dmg,
            }),
        },
        {
          label: 'Synthetic non-phaseCi lunge_surge',
          thresholdDmg: 100, // Universal 0.1 fallback when tidebringerId is unconfigured
          make: (dmg) =>
            makeIronspineAsher({
              formIndex: 3,
              kind: 'synthetic-warden',
              tidebringerId: undefined,
              maxHp: 1000,
              shield: 0,
              maxShield: 0,
              telegraphKind: 'lunge_surge',
              telegraphTicksLeft: 25,
              telegraphTotalTicks: 45,
              chargeInterruptThresholdRatio: undefined,
              telegraphDamageTaken: dmg,
            }),
        },
        {
          label: 'Veilcaster P2 ranged_barrage',
          thresholdDmg: 100,
          make: (dmg) =>
            makeVeilcasterAsher({
              formIndex: 2,
              maxHp: 1000,
              shield: 0,
              maxShield: 0,
              telegraphKind: 'ranged_barrage',
              telegraphTicksLeft: 25,
              telegraphTotalTicks: 50,
              chargeInterruptThresholdRatio: undefined,
              telegraphDamageTaken: dmg,
            }),
        },
        {
          label: 'Ashencrown P2 ranged_barrage',
          thresholdDmg: 100,
          make: (dmg) =>
            makeAshencrownAsher({
              formIndex: 2,
              maxHp: 1000,
              shield: 0,
              maxShield: 0,
              telegraphKind: 'ranged_barrage',
              telegraphTicksLeft: 25,
              telegraphTotalTicks: 54,
              chargeInterruptThresholdRatio: undefined,
              telegraphDamageTaken: dmg,
            }),
        },
        {
          label: 'Ashencrown P3 lunge_surge',
          thresholdDmg: 45, // Commit #68 explicit phase.chargeInterrupt.damageThresholdRatio = 0.045 * 1000
          make: (dmg) =>
            makeAshencrownAsher({
              formIndex: 3,
              maxHp: 1000,
              shield: 0,
              maxShield: 0,
              telegraphKind: 'lunge_surge',
              telegraphTicksLeft: 25,
              telegraphTotalTicks: 54,
              chargeInterruptThresholdRatio: undefined,
              telegraphDamageTaken: dmg,
            }),
        },
      ];

      for (const entry of bosses) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, entry.make(0), 270, 320, 1, 'elite');
        expect(countInterruptTroughTris(s.worldGfx.ops), `${entry.label} renders trough at 0%`).toBeGreaterThanOrEqual(32);
        const fill0 = countInterruptFillTris(s.worldGfx.ops);
        expect(fill0, `${entry.label} 0 damage -> 0% fill`).toBe(0);

        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, entry.make(entry.thresholdDmg * 0.5), 270, 320, 1, 'elite');
        const fill50 = countInterruptFillTris(s.worldGfx.ops);
        expect(fill50, `${entry.label} 50% damage fills half arc`).toBe(16);

        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, entry.make(entry.thresholdDmg), 270, 320, 1, 'elite');
        const fill100 = countInterruptFillTris(s.worldGfx.ops);
        expect(fill100, `${entry.label} 100% damage fills full arc`).toBe(32);
        expect(fill100).toBeGreaterThan(fill50);
      }

      // 5B. Cumulative shield-shatter proximity (maxHp=2000, synthetic fallback threshold=0.1 -> thresholdHp=200, minMeaningfulShield=40)
      const makeShieldedBoss = (shield: number, shieldTaken: number, dmgTaken = 0): Asher =>
        makeIronspineAsher({
          formIndex: 3,
          kind: 'synthetic-warden',
          tidebringerId: undefined,
          maxHp: 2000,
          hp: 1200,
          shield,
          maxShield: 200,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 25,
          telegraphTotalTicks: 45,
          chargeInterruptThresholdRatio: undefined,
          telegraphDamageTaken: dmgTaken,
          telegraphShieldDamageTaken: shieldTaken,
        });

      // Untouched shield (0 damage taken) still shows 0%
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, makeShieldedBoss(120, 0, 0), 270, 320, 1, 'elite');
      expect(countInterruptFillTris(s.worldGfx.ops), 'untouched shield stays at 0%').toBe(0);

      // Meaningful shield half broken (60 / 120 = 50%, total 120 >= 40) -> 50% fill (16 tris)
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, makeShieldedBoss(60, 60, 0), 270, 320, 1, 'elite');
      const shieldFill50 = countInterruptFillTris(s.worldGfx.ops);
      expect(shieldFill50, '50% meaningful shield break shows 50% arc').toBe(16);

      // Near-shatter (108 / 120 = 90%) -> > 50% fill
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, makeShieldedBoss(12, 108, 0), 270, 320, 1, 'elite');
      const shieldFill90 = countInterruptFillTris(s.worldGfx.ops);
      expect(shieldFill90, '90% meaningful shield break grows arc monotonically').toBeGreaterThan(shieldFill50);

      // Trivial sub-threshold shield (10 + 10 = 20 < minMeaningfulShield=40) does NOT falsely inflate arc
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, makeShieldedBoss(10, 10, 0), 270, 320, 1, 'elite');
      expect(countInterruptFillTris(s.worldGfx.ops), 'non-meaningful tiny shield stays at 0%').toBe(0);

      // Math.max(damageRatio, shieldBreakRatio): 75% damageRatio beats 25% shieldBreakRatio
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, makeShieldedBoss(90, 30, 150), 270, 320, 1, 'elite');
      expect(countInterruptFillTris(s.worldGfx.ops), 'higher damageRatio overrides lower shieldBreakRatio').toBe(24);
    });

    it('6. [b763fbac #3 · P1 & C1-2 visual] clears Top Boss HP Bar (110px) & Live Law Badge (131px) for escort overhead HP bars, #42 markers, and Boss walk-in fullyInFrame', () => {
      // 6A. computeAsherBarLayout optional safeTopY parameter
      const defaultLayout = computeAsherBarLayout(136, 17, false, false);
      expect(defaultLayout.flippedBelow).toBe(false);
      const bossBarLayout = computeAsherBarLayout(136, 17, false, false, undefined, 8, 110);
      expect(bossBarLayout.flippedBelow, 'escort at y=136 flips below Boss HP bar (safeTopY=110)').toBe(true);
      expect(bossBarLayout.topEdge).toBeGreaterThanOrEqual(110);

      const underBossBarOnly = computeAsherBarLayout(152, 17, false, false, undefined, 8, 110);
      expect(underBossBarOnly.flippedBelow).toBe(false);
      const lawBadgeLayout = computeAsherBarLayout(152, 17, false, false, undefined, 8, 131);
      expect(lawBadgeLayout.flippedBelow, 'escort at y=152 flips below Law Badge (safeTopY=131)').toBe(true);
      expect(lawBadgeLayout.topEdge).toBeGreaterThanOrEqual(131);

      // Live drawAsher honors bossLawBadgeVisible -> 131 in BOTH full-detail & swarm_lod
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
        asherMarkerClipScratch: { minX: number; maxX: number; minY: number; maxY: number };
        bossWalkInScratch: { renderY: number; entryProgress: number; fullyInFrame: boolean };
      };
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = true;
      const topEscort = makeIronspineAsher({
        id: 2420,
        isBoss: false,
        kind: 'cinder-dart',
        archetype: 'sprinter',
        x: 270,
        y: 152,
        radius: 17,
        hp: 40,
        maxHp: 100,
        shield: 0,
        maxShield: 0,
        emberChargeCount: 3,
        ruptureMarkTicksLeft: 30,
      });

      for (const lod of ['standard', 'swarm_lod'] as const) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, topEscort, 270, 152, 1, lod);
        const barRects = s.worldGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            (o.color === 0x94a3b8 || o.color === 0xcbd5e1) &&
            o.alpha >= 0.83 &&
            o.y !== undefined,
        );
        expect(barRects.length, `escort HP bar drawn in ${lod}`).toBeGreaterThan(0);
        for (const br of barRects) {
          expect(br.y!, `escort HP bar in ${lod} clears Law Badge y=131`).toBeGreaterThanOrEqual(131);
        }
      }

      // 6B. #42 expansion marker clip minY raises to 131 under Live Law Badge (drawn on worldGfx in Pass 2 so Pass 3 Boss stays strictly on top)
      s.aimX = 270;
      s.aimY = 760;
      s.sim.ashers = [topEscort];
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(internals.asherMarkerClipScratch.minY, 'marker clip minY clears Law Badge (131)').toBe(131);
      const leakedEscortFxTris = s.fxGfx.ops.filter(
        (o) => o.op === 'tri' && Math.abs((o.y ?? -999) - topEscort.y) <= 45,
      );
      expect(leakedEscortFxTris.length, '[R20-3] non-Boss grunt markers must not leak onto depth-20 fxGfx').toBe(0);
      const markerTris = s.worldGfx.ops.filter(
        (o) => o.op === 'tri' && (o.y ?? 0) >= 130 && Math.abs((o.y ?? -999) - topEscort.y) <= 45,
      );
      expect(markerTris.length).toBeGreaterThan(0);
      for (const tri of markerTris) {
        for (const vy of [tri.y, tri.y1, tri.y2].filter((v): v is number => v !== undefined)) {
          expect(vy, 'expansion marker tri Y >= 131 under Law Badge').toBeGreaterThanOrEqual(131 - 1e-4);
        }
      }

      // 6C. computeBossWalkInRenderY aligns Ashencrown fullyInFrame with Law Badge bottom (130 + visualRadius)
      const sWalk = attachSceneMocks(new AshtideScene(), true);
      const walkInternals = sWalk as unknown as {
        bossWalkInScratch: { renderY: number; entryProgress: number; fullyInFrame: boolean };
      };
      const ashenWalkIn = makeAshencrownAsher({ id: 2425, formIndex: 1, x: 270, y: 165, radius: 44, entranceComplete: false });
      sWalk.sim.tide = 20;
      sWalk.sim.ashers = [ashenWalkIn];
      sWalk.updateVisualEffects(16, 16, 0);
      sWalk.renderWorld(1);
      // visualRadius = 44: 108 + 44 = 152 < 165 < 174 = 130 + 44 -> MUST NOT be fullyInFrame yet!
      expect(sWalk.bossPresentation.getState().walkIn.fullyInFrame, 'Ashencrown at y=165 not yet clear of Law Badge (174)').toBe(false);
      expect(walkInternals.bossWalkInScratch.fullyInFrame, 'renderWorld walkInScratch matches Law Badge floor (174)').toBe(false);

      ashenWalkIn.y = 175;
      sWalk.updateVisualEffects(16, 16, 0);
      sWalk.renderWorld(1);
      expect(sWalk.bossPresentation.getState().walkIn.fullyInFrame, 'Ashencrown at y=175 clears Law Badge').toBe(true);
      expect(walkInternals.bossWalkInScratch.fullyInFrame, 'renderWorld walkInScratch at y=175 clears Law Badge').toBe(true);
    });

    it('7. [C3-2, C3-4, b763fbac #5, C4-3 · P2] clips Veilcaster tethers & charge_interrupt sparks, rescales amber drag shards live on [B] toggle, and eliminates 200-entry T20 preStepAsherById churn', () => {
      // 7A. [C3-2] Veilcaster tether beams & lock emblems clipped inside WORLD_HIGHWAY_CLIP_BOUNDS
      const sTether = attachSceneMocks(new AshtideScene(), true);
      const veilEdge = makeVeilcasterAsher({
        id: 2430,
        formIndex: 2,
        x: 56,
        y: 790,
        shield: 180,
        maxShield: 180,
        shieldTetherMaxLinks: 2,
      });
      const anchorEdge = makeIronspineAsher({
        id: 2431,
        isBoss: false,
        kind: 'cinder-dart',
        x: 52,
        y: 816,
        radius: 16,
        summonerBossId: 2430,
      });
      sTether.sim.ashers = [veilEdge, anchorEdge];
      sTether.worldGfx.clear();
      sTether.drawBossGroundLayer(sTether.worldGfx, veilEdge, 56, 790, true);
      expect(sTether.worldGfx.ops.length).toBeGreaterThan(10);
      expect(sTether.worldGfx.strokePathCount).toBe(0);
      assertOpsInHighway(sTether.worldGfx.ops, 'Veilcaster edge tether beams & lock emblems');

      // 7B. [C3-4] Boss charge_interrupt radial sparks clipped strictly inside WORLD_HIGHWAY_CLIP_BOUNDS
      const sSpark = attachSceneMocks(new AshtideScene(), true);
      sSpark.sim.ashers = [];
      sSpark.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1250,
          targetId: 2435,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 814,
          value: 130,
        },
      ]);
      // Advance 60ms so downward radial sparks travel past DEFENSE_LINE_Y = 820
      sSpark.updateVisualEffects(60, 60, 0);
      for (const ring of sSpark.impactRings) {
        ring.active = false;
      }
      sSpark.fxGfx.clear();
      sSpark.renderWorld(1);
      expect(sSpark.fxGfx.ops.length, 'charge_interrupt radial sparks render near wall').toBeGreaterThan(0);
      assertOpsInHighway(sSpark.fxGfx.ops, 'charge_interrupt radial sparks near defenseLineY');

      // 7C. [b763fbac #5] Amber drag shards (0xfbbf24 & 0xd99226) rescale live on [B] Flash toggle with WCAG >= 3.0:1 & strict monotonicity
      const sShard = attachSceneMocks(new AshtideScene(), true);
      for (const p of sShard.particles) p.active = false;
      const pOn = sShard.particles[0]!;
      pOn.active = true;
      pOn.kind = 'shard';
      pOn.x = 250;
      pOn.y = 400;
      pOn.vx = 0;
      pOn.vy = -120;
      pOn.size = 5;
      pOn.color = 0xfbbf24;
      pOn.alpha = 1;
      pOn.elapsedMs = 0;
      pOn.lifeMs = 240;
      pOn.rotation = 0;
      pOn.vRot = 0;

      const pOff = sShard.particles[1]!;
      pOff.active = true;
      pOff.kind = 'shard';
      pOff.x = 290;
      pOff.y = 400;
      pOff.vx = 0;
      pOff.vy = -120;
      pOff.size = 5;
      pOff.color = 0xd99226;
      pOff.alpha = 1;
      pOff.elapsedMs = 0;
      pOff.lifeMs = 240;
      pOff.rotation = 0;
      pOff.vRot = 0;

      const flashLevels = [0, 0.05, 0.25, 0.5, 1.0] as const;
      let prevShardLum = -1;
      for (const fi of flashLevels) {
        sShard.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        sShard.fxGfx.clear();
        sShard.renderWorld(1);
        const tris = sShard.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 400) < 25,
        );
        expect(tris.length, `fi=${fi} emits 2 quads (4 tris) for both amber shards`).toBe(4);
        const onTri = tris[0]!;
        const offTri = tris[2]!;
        expect(onTri.color, `fi=${fi} 0xfbbf24 & 0xd99226 shards match live color`).toBe(offTri.color);
        expect(onTri.alpha, `fi=${fi} 0xfbbf24 & 0xd99226 shards match live alpha`).toBeCloseTo(offTri.alpha, 5);
        if (fi === 0) {
          expect(onTri.color).toBe(0xedb424);
          expect(onTri.alpha).toBeCloseTo(0.78, 5);
        } else if (fi === 1) {
          expect(onTri.color).toBe(0xfbbf24);
          expect(onTri.alpha).toBeCloseTo(1.0, 5);
        }
        const cr = blendedContrastRatio(onTri.color, onTri.alpha, BOSS_ASPHALT_HEX);
        expect(cr, `fi=${fi} amber drag shard WCAG >= 3.0:1`).toBeGreaterThanOrEqual(3.0);
        const lum = relativeLuminance(blendOverBg(onTri.color, onTri.alpha, BOSS_ASPHALT_HEX));
        expect(lum, `fi=${fi} amber drag shard monotonic lum`).toBeGreaterThanOrEqual(prevShardLum - 1e-6);
        if (fi > 0) {
          expect(lum, `fi=${fi} strictly brighter than previous tier`).toBeGreaterThan(prevShardLum);
        }
        prevShardLum = lum;
      }

      // 7D. [C4-3] T20 Climax Boss + 4 specials + 200 ordinary crawlers: ONLY Boss + 4 specials enter preStepAsherById (size === 5), linear pool capped at 48 routine crawlers, phantoms still capture 48!
      const sPerf = attachSceneMocks(new AshtideScene(), true);
      const perfInternals = sPerf as unknown as {
        preStepAsherCount: number;
      };
      const climaxBoss = makeAshencrownAsher({ id: 3000, x: 270, y: 340 });
      const specials: Asher[] = [
        makeIronspineAsher({ id: 3001, isBoss: false, kind: 'fissure-husk', splitIntoId: 'ash-mite', splitCount: 3, x: 180, y: 360, radius: 18 }),
        makeIronspineAsher({ id: 3002, isBoss: false, kind: 'scorch-hexer', turretHeatOnHit: 18, x: 220, y: 380, radius: 16 }),
        makeIronspineAsher({ id: 3003, isBoss: false, kind: 'kiln-ram', enraged: false, enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2 }, x: 320, y: 380, radius: 20 }),
        makeIronspineAsher({ id: 3004, isBoss: false, kind: 'cinder-brood', splitIntoId: 'ash-mite', splitCount: 2, x: 360, y: 360, radius: 18 }),
      ];
      const ordinaryCrawlers: Asher[] = [];
      for (let i = 0; i < 200; i += 1) {
        ordinaryCrawlers.push(
          makeIronspineAsher({
            id: 4000 + i,
            isBoss: false,
            kind: 'crawler',
            archetype: 'crawler',
            x: 80 + (i % 10) * 38,
            y: 200 + Math.floor(i / 10) * 24,
            radius: 14,
          }),
        );
      }
      sPerf.sim.tide = 20;
      sPerf.sim.ashers = [climaxBoss, ...specials, ...ordinaryCrawlers];
      sPerf.capturePreStepAsherSnapshots();

      expect(sPerf.preStepAsherById.size, 'ONLY Boss + 4 specials enter preStepAsherById on T20 (zero 200-entry Map churn)').toBe(5);
      expect(sPerf.preStepAsherById.has(3000)).toBe(true);
      for (const sp of specials) {
        expect(sPerf.preStepAsherById.has(sp.id)).toBe(true);
      }
      expect(perfInternals.preStepAsherCount, 'linear pool holds Boss + 4 specials + 48 capped climax crawlers').toBe(53);

      // Killing Ashencrown still captures full 48 banished phantoms from linear preStepAsherPool
      sPerf.sim.ashers = [];
      sPerf.sim.phase = 'victory';
      sPerf.consumeSimEvents([
        {
          type: 'kill',
          tick: 1300,
          targetId: 3000,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 44,
          angle: -Math.PI / 2,
          overkillDamage: 40,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        { type: 'run_end', tick: 1300, outcome: 'victory', finalTide: 20, kills: 400, score: 15000 },
      ]);
      expect(sPerf.activeBanishedPhantomCount, 'captureBanishedAsherPhantoms still captures full 48 phantoms').toBe(48);
    });
  });

  describe('Commit #25 — R9 Boss Geometry, Highway Clipping & preStepAsherCount Fixes', () => {
    it('1. [R9-1 · P1] clears Charge-Interrupt Progress Arc outer rim for Ironspine P3 & Ashencrown P3 lunge_surge Chevron 0 (zero arc piercing)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const cx = 270;
      const cy = 320;
      const cases = [
        {
          label: 'Ironspine P3',
          boss: makeIronspineAsher({
            id: 2501,
            formIndex: 3,
            x: cx,
            y: cy,
            telegraphKind: 'lunge_surge',
            telegraphTicksLeft: 20,
            telegraphTotalTicks: 45,
          }),
        },
        {
          label: 'Ashencrown P3',
          boss: makeAshencrownAsher({
            id: 2502,
            formIndex: 3,
            x: cx,
            y: cy,
            telegraphKind: 'lunge_surge',
            telegraphTicksLeft: 20,
            telegraphTotalTicks: 60,
          }),
        },
      ];

      for (const tc of cases) {
        const r = computeBossVisualRadius(tc.boss.radius);
        const arcR = r + 24;
        const arcOuterMaxY = cy + arcR + 8.5 * 0.5 + 0.8 + 0.8; // outer rim outer edge
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, tc.boss, cx, cy, 1, 'elite');
        expect(s.worldGfx.strokePathCount, `${tc.label} zero WebGL strokePath`).toBe(0);
        // Chevron tris sit below body & use exact lunge_surge chargeColor (lerpColor(0xfb923c, 0xf87171, 0.35 + teleProgress * 0.65))
        const teleProgress = Math.max(
          0,
          Math.min(1, 1 - (tc.boss.telegraphTicksLeft ?? 0) / Math.max(1, tc.boss.telegraphTotalTicks ?? 1)),
        );
        const ct = 0.35 + teleProgress * 0.65;
        const chargeR = Math.round(0xfb + (0xf8 - 0xfb) * ct);
        const chargeG = Math.round(0x92 + (0x71 - 0x92) * ct);
        const chargeB = Math.round(0x3c + (0x71 - 0x3c) * ct);
        const expectedChargeColor = (chargeR << 16) | (chargeG << 8) | chargeB;
        const chevTris = s.worldGfx.ops.filter((o) => {
          if (o.op !== 'tri' || o.color !== expectedChargeColor) {
            return false;
          }
          const maxY = Math.max(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0);
          const minY = Math.min(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0);
          return maxY > cy + r + 14 && minY > cy + r + 4;
        });
        expect(chevTris.length, `${tc.label} emits lunge_surge chevron tris`).toBeGreaterThanOrEqual(4);
        let chev0MinY = Infinity;
        for (const tri of chevTris) {
          chev0MinY = Math.min(chev0MinY, tri.y!, tri.y1!, tri.y2!);
        }
        expect(chev0MinY, `${tc.label} Chevron 0 minY > arcOuterMaxY (${arcOuterMaxY.toFixed(2)})`).toBeGreaterThan(
          arcOuterMaxY,
        );
      }
    });

    it('2. [R9-2 · P2] clips Veilcaster floating prism wings & Breachfang/Ashencrown outer pauldrons strictly inside [ROAD_LEFT, ROAD_RIGHT]', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const flankCases = [
        {
          label: 'Veilcaster F2 left flank',
          boss: makeVeilcasterAsher({ id: 2510, formIndex: 2, x: ROAD_LEFT + 46, y: 340 }),
        },
        {
          label: 'Veilcaster F2 right flank',
          boss: makeVeilcasterAsher({ id: 2511, formIndex: 2, x: ROAD_RIGHT - 46, y: 340 }),
        },
        {
          label: 'Breachfang F1 left flank',
          boss: makeBreachfangAsher({ id: 2512, formIndex: 1, x: ROAD_LEFT + 49, y: 340 }),
        },
        {
          label: 'Breachfang F2 right flank',
          boss: makeBreachfangAsher({ id: 2514, formIndex: 2, x: ROAD_RIGHT - 49, y: 340 }),
        },
        {
          label: 'Ashencrown F1 left flank',
          boss: makeAshencrownAsher({ id: 2513, formIndex: 1, x: ROAD_LEFT + 51, y: 340 }),
        },
        {
          label: 'Ironspine F1 left flank',
          boss: makeIronspineAsher({ id: 2515, formIndex: 1, x: ROAD_LEFT + 44, y: 340, radius: 28.5 }),
        },
      ];

      for (const fc of flankCases) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, fc.boss, fc.boss.x, fc.boss.y, 1, 'elite', true);
        expect(s.worldGfx.strokePathCount, `${fc.label} zero WebGL strokePath`).toBe(0);
        for (const op of s.worldGfx.ops) {
          if (op.op === 'tri') {
            for (const vx of [op.x, op.x1, op.x2].filter((v): v is number => v !== undefined)) {
              expect(vx, `${fc.label} tri X >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
              expect(vx, `${fc.label} tri X <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
            }
          } else if (op.op === 'rect' && op.x !== undefined && op.w !== undefined && op.w > 0) {
            expect(op.x, `${fc.label} rect X >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(op.x + op.w, `${fc.label} rect X+W <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
        }
      }
    });

    it('3. [R9-3 · P2] resets preStepAsherCount to 0 on startNewRun so stale previous-run snapshots never leak into captureBanishedAsherPhantoms', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        preStepAsherCount: number;
        captureBanishedAsherPhantoms: (killed: ReadonlyMap<number, unknown>) => void;
      };
      s.sim.tide = 20;
      s.sim.ashers = [
        makeAshencrownAsher({ id: 2520, x: 270, y: 340 }),
        makeIronspineAsher({ id: 2521, isBoss: false, kind: 'crawler', x: 200, y: 360, radius: 14 }),
      ];
      s.capturePreStepAsherSnapshots();
      expect(internals.preStepAsherCount).toBe(2);

      s.startNewRun(20261205);
      expect(internals.preStepAsherCount, 'startNewRun must reset preStepAsherCount to 0').toBe(0);
      internals.captureBanishedAsherPhantoms(new Map());
      expect(s.activeBanishedPhantomCount, 'no stale previous-run phantoms after startNewRun').toBe(0);
    });

    it('4. [@tide-core 18:03 · P3] pre-hydrates hidden Boss bar identity & formLabel on T10/T15/T20 pre-spawn ticks (no stale Ironspine residue)', () => {
      const ctrl = new BossPresentationController();
      const bossTides = [
        {
          tide: 10,
          id: 'tidebringer-veilcaster',
          name: '灰幕铸潮者',
          expectedDisplay: '执潮者 · 灰幕',
          expectedForm: 'Ⅰ 灰幕织盾',
        },
        {
          tide: 15,
          id: 'tidebringer-breachfang',
          name: '蚀壁冲潮者',
          expectedDisplay: '执潮者 · 蚀壁',
          expectedForm: 'Ⅰ 锋牙突进',
        },
        {
          tide: 20,
          id: 'tidebringer-ashencrown',
          name: '终烬王冠',
          expectedDisplay: '执潮者 · 终烬王冠',
          expectedForm: 'Ⅰ 一律·熄冷压膛',
        },
      ] as const;

      for (const bt of bossTides) {
        const pending = [
          {
            spawnAtTick: 180,
            laneX: 270,
            spec: { isBoss: true, name: bt.name, tidebringerId: bt.id },
          },
        ];
        // Both early pre-warning (tick=10) and active 2s warning (tick=90) must expose upcoming Boss identity
        for (const tideTick of [10, 90]) {
          const st = ctrl.update({
            tide: bt.tide,
            tideTick,
            pendingSpawns: pending,
            activeBoss: null,
            dtMs: 16,
          });
          expect(st.bar.visible, `T${bt.tide} tick=${tideTick} bar stays hidden before spawn`).toBe(false);
          expect(st.bar.displayName, `T${bt.tide} tick=${tideTick} bar.displayName`).toBe(bt.expectedDisplay);
          expect(st.bar.formLabel, `T${bt.tide} tick=${tideTick} bar.formLabel`).toBe(bt.expectedForm);
          expect(st.bar.formLabel).not.toBe('Ⅰ 铁脊坚壁');
        }
      }
    });

    it('5. [R36-D3 · P1] scales computeAsherBarLayout visibility cull with effectiveSafeTopY so HUD-occluded enemies under Boss HP Bar (110) and Law Badge (131) never spawn detached phantom bars', () => {
      // Default safeTopY (70) preserves TOP_BAR_VISIBLE_CULL_Y = 62
      expect(computeAsherBarLayout(46, 16, false, false).visible).toBe(false); // 46 + 16 = 62 <= 62
      expect(computeAsherBarLayout(47, 16, false, false).visible).toBe(true); // 47 + 16 = 63 > 62

      // Under Boss HP Bar (safeTopY = 110 -> visibleCullY = 102)
      const occludedBossUnshielded = computeAsherBarLayout(48, 16, false, false, undefined, 8, 110);
      expect(occludedBossUnshielded.visible, 'occluded enemy (bottom=64 <= 102) hidden under Boss HP bar').toBe(false);
      const occludedBossShielded = computeAsherBarLayout(85, 17, false, true, undefined, 13, 110);
      expect(occludedBossShielded.visible, 'boundary enemy (bottom=102 <= 102) hidden under Boss HP bar').toBe(false);
      const emergingBoss = computeAsherBarLayout(86, 17, false, false, undefined, 8, 110);
      expect(emergingBoss.visible, 'emerging enemy (bottom=103 > 102) visible under Boss HP bar').toBe(true);
      expect(emergingBoss.flippedBelow).toBe(true);
      expect(emergingBoss.topEdge).toBeGreaterThanOrEqual(110);
      expect(emergingBoss.barY - (86 + 17 + 8)).toBeLessThanOrEqual(1.5);

      // Under Boss Law Badge (safeTopY = 131 -> visibleCullY = 123)
      const occludedLawUnshielded = computeAsherBarLayout(48, 16, false, false, undefined, 8, 131);
      expect(occludedLawUnshielded.visible, 'occluded enemy (bottom=64 <= 123) hidden under Law Badge').toBe(false);
      const occludedLawBoundary = computeAsherBarLayout(106, 17, false, true, undefined, 13, 131);
      expect(occludedLawBoundary.visible, 'boundary enemy (bottom=123 <= 123) hidden under Law Badge').toBe(false);
      const emergingLaw = computeAsherBarLayout(107, 17, false, false, undefined, 8, 131);
      expect(emergingLaw.visible, 'emerging enemy (bottom=124 > 123) visible under Law Badge').toBe(true);
      expect(emergingLaw.flippedBelow).toBe(true);
      expect(emergingLaw.topEdge).toBeGreaterThanOrEqual(131);
      expect(emergingLaw.barY - (107 + 17 + 8)).toBeLessThanOrEqual(1.5);

      // Live drawAsher (standard + swarm_lod) draws 0 phantom HP/shield bar rects for occluded enemies
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
      };
      const occludedEscort = makeIronspineAsher({
        id: 2601,
        isBoss: false,
        kind: 'slag-aegis',
        archetype: 'armored',
        x: 270,
        y: 56,
        radius: 16,
        hp: 40,
        maxHp: 100,
        shield: 50,
        maxShield: 80,
      });

      for (const hudMode of [
        { label: 'bossBar(110)', bar: true, law: false },
        { label: 'lawBadge(131)', bar: true, law: true },
      ]) {
        internals.bossBarBoundsApplied = hudMode.bar;
        internals.bossLawBadgeVisible = hudMode.law;
        for (const lod of ['standard', 'swarm_lod'] as const) {
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, occludedEscort, 270, 56, 1, lod);
          const barRects = s.worldGfx.ops.filter(
            (o) => o.op === 'rect' && o.color === 0x94a3b8 && Math.abs(o.alpha - 0.85) < 0.02,
          );
          expect(barRects.length, `0 phantom bars in ${lod} under ${hudMode.label}`).toBe(0);
        }
      }
    });

    it('6. [R36-D4 · P1] guards [H] Armory hotkey against endCooldownMs > 0 on defeat settlement (preventing premature skip of defeat summary & Ash roll-up)', () => {
      const sDef = attachSceneMocks(new AshtideScene(), true);
      const internalsDef = sDef as unknown as {
        armoryOpen: boolean;
      };
      sDef.sim.phase = 'defeat';
      sDef.consumeSimEvents([
        { type: 'run_end', tick: 320, outcome: 'defeat', finalTide: 6, kills: 72, score: 1100 },
      ]);
      expect(sDef.endCooldownMs).toBe(300);
      expect(internalsDef.armoryOpen).toBe(false);

      // [H] during endCooldownMs > 0 on defeat MUST be ignored
      sDef.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(internalsDef.armoryOpen, '[H] during defeat endCooldownMs > 0 must NOT open Armory').toBe(false);
      expect(sDef.sim.phase).toBe('defeat');

      // OS key repeat MUST still be ignored after cooldown expires
      sDef.endCooldownMs = 0;
      sDef.keysByCode.get(72)?.emit('down', {}, { repeat: true });
      expect(internalsDef.armoryOpen, '[H] OS repeat on defeat must NOT open Armory').toBe(false);

      // Fresh [H] after endCooldownMs === 0 opens Armory cleanly from defeat settlement
      sDef.keysByCode.get(72)?.emit('down', {}, { repeat: false });
      expect(internalsDef.armoryOpen, '[H] after defeat endCooldownMs === 0 opens Armory cleanly').toBe(true);
    });
  });

  describe('Commit #26 — R10 Boss Vertical Highway Clipping (TOP_ENGAGE_Y=74 & DEFENSE_LINE_Y=820)', () => {
    it('1. [R10-1 · P1] clips ALL 4 Bosses across Forms 1-3 strictly inside [TOP_ENGAGE_Y, DEFENSE_LINE_Y] during walk-in and wall contact (0 WebGL strokePath)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const factories = [
        {
          label: 'Ironspine',
          tide: 5,
          make: (formIndex: 1 | 2 | 3, y: number) =>
            makeIronspineAsher({ id: 2600 + formIndex, formIndex, x: 270, y, radius: 28.5 }),
        },
        {
          label: 'Veilcaster',
          tide: 10,
          make: (formIndex: 1 | 2 | 3, y: number) =>
            makeVeilcasterAsher({ id: 2610 + formIndex, formIndex, x: 270, y }),
        },
        {
          label: 'Breachfang',
          tide: 15,
          make: (formIndex: 1 | 2 | 3, y: number) =>
            makeBreachfangAsher({ id: 2620 + formIndex, formIndex, x: 270, y }),
        },
        {
          label: 'Ashencrown',
          tide: 20,
          make: (formIndex: 1 | 2 | 3, y: number) =>
            makeAshencrownAsher({ id: 2630 + formIndex, formIndex, x: 270, y }),
        },
      ] as const;

      const yCases = [
        { posLabel: 'walk-in-top', y: TOP_ENGAGE_Y + 12 },
        { posLabel: 'wall-contact', y: DEFENSE_LINE_Y },
      ] as const;

      for (const f of factories) {
        for (const formIndex of [1, 2, 3] as const) {
          for (const yc of yCases) {
            const boss = f.make(formIndex, yc.y);
            // Activate Top Boss HP Bar as in live gameplay so fallback overhead bar is suppressed
            s.bossPresentation.update({
              tide: f.tide,
              tideTick: 200,
              pendingSpawns: [],
              activeBoss: {
                id: boss.id,
                name: boss.name,
                x: boss.x,
                y: boss.y,
                radius: boss.radius,
                hp: boss.hp,
                maxHp: boss.maxHp,
                shield: boss.shield,
                maxShield: boss.maxShield,
                formIndex: boss.formIndex,
                tidebringerId: boss.tidebringerId,
              },
              dtMs: 16,
            });
            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite', true);
            const tag = `${f.label} F${formIndex} ${yc.posLabel}`;
            expect(s.worldGfx.strokePathCount, `${tag} zero WebGL strokePath`).toBe(0);
            for (const op of s.worldGfx.ops) {
              if (op.op === 'tri') {
                for (const vy of [op.y, op.y1, op.y2].filter((v): v is number => v !== undefined)) {
                  expect(vy, `${tag} tri Y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
                  expect(vy, `${tag} tri Y <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
                }
              } else if (op.op === 'rect' && op.y !== undefined && op.h !== undefined && op.h > 0) {
                expect(op.y, `${tag} rect Y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
                expect(op.y + op.h, `${tag} rect Y+H <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(
                  DEFENSE_LINE_Y + 1e-4,
                );
              }
            }
          }
        }
      }
    });
  });

  describe('Commit #27 — R11 Audit Fixes ([R11-3, R11-4, R11-5, R11-6])', () => {
    it('1. [R11-3 · P1] renders protection cues on Boss escort_bulwark & Law-2 swarm_tempo_surge grunts without double-drawing Boss ground aura (WCAG >= 3.0:1 vs #333845, 0 strokePath)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const renderWorld = (s as unknown as { renderWorld: (a: number) => void }).renderWorld.bind(s);

      // A. Ironspine P1 escort_bulwark marks nearby grunts with cyan protection rim/chevron (entering Boss does NOT)
      const ironP1 = makeIronspineAsher({
        id: 2701,
        formIndex: 1,
        x: 270,
        y: 260,
        radius: 28.5,
        entranceComplete: true,
        escortAuraRadius: 105,
        escortDamageReduction: 0.25,
      });
      const nearGrunt = makeIronspineAsher({
        id: 2702,
        isBoss: false,
        kind: 'ash-dragger',
        archetype: 'crawler',
        x: 220,
        y: 290,
        radius: 17,
        hp: 30,
        maxHp: 30,
        shield: 0,
        maxShield: 0,
        tidebringerId: undefined,
        escortAuraRadius: 0,
      });
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [ironP1, nearGrunt];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.worldGfx.clear();
      renderWorld(1);
      expect(s.worldGfx.strokePathCount, 'Ironspine bulwark render emits 0 strokePath').toBe(0);
      // Verify grunt draws cyan bulwark protection rim (BULWARK_MEMBER_RIM_STEADY_COLOR = 0x68c4e4 / 0x7dd3fc after dev-juice R36-D)
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, nearGrunt, nearGrunt.x, nearGrunt.y, 2, 'standard');
      const cyanProtectedTris = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          (o.color === 0x68c4e4 || o.color === 0x72d0ee || o.color === 0x7dd3fc),
      );
      expect(
        cyanProtectedTris.length,
        'grunt inside Ironspine P1 escort_bulwark renders cyan protection rim/chevron',
      ).toBeGreaterThanOrEqual(4);

      // Entering Boss must NOT protect grunts
      ironP1.entranceComplete = false;
      ironP1.y = 110;
      renderWorld(1);
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, nearGrunt, nearGrunt.x, nearGrunt.y, 2, 'standard');
      const enteringCyanTris = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          (o.color === 0x68c4e4 || o.color === 0x72d0ee || o.color === 0x7dd3fc),
      );
      expect(enteringCyanTris.length, 'entering Boss must NOT grant escort_bulwark cue').toBe(0);

      // B. Ashencrown P2 Law-2 swarm_tempo_surge marks buffed grunts in standard & swarm_lod tiers
      const ashenF2 = makeAshencrownAsher({ id: 2703, formIndex: 2, x: 270, y: 260 });
      s.sim.tide = 20;
      s.sim.ashers = [ashenF2, nearGrunt];
      for (const tier of ['standard', 'swarm_lod'] as const) {
        let prevLum = -1;
        for (const lv of [
          { enabled: false, intensity: 0 },
          { enabled: true, intensity: 0.05 },
          { enabled: true, intensity: 0.5 },
          { enabled: true, intensity: 1.0 },
        ]) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: lv.enabled, flashIntensity: lv.intensity };
          renderWorld(1);
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, nearGrunt, nearGrunt.x, nearGrunt.y, 80, tier);
          expect(s.worldGfx.strokePathCount, `Law-2 ${tier} grunt 0 strokePath`).toBe(0);
          const lawTris = s.worldGfx.ops.filter(
            (o) => o.op === 'tri' && (o.color === 0xd99226 || ((o.color ?? 0) >= 0xd99226 && (o.color ?? 0) <= 0xfbbf24)),
          );
          expect(lawTris.length, `Law-2 ${tier} grunt renders amber haste rim/chevron`).toBeGreaterThanOrEqual(4);
          const sample = lawTris[0]!;
          const lum = relativeLuminance(blendOverBg(sample.color ?? 0, sample.alpha ?? 1, 0x333845));
          const crDash = blendedContrastRatio(sample.color ?? 0, sample.alpha ?? 1, 0x333845);
          expect(crDash, `Law-2 ${tier} haste rim CR >= 3.0:1 vs #333845`).toBeGreaterThanOrEqual(3.0);
          expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-5);
          prevLum = lum;
        }
      }

      // Law 1 does NOT draw Law-2 haste rim
      ashenF2.formIndex = 1;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      renderWorld(1);
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, nearGrunt, nearGrunt.x, nearGrunt.y, 80, 'swarm_lod');
      expect(s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xd99226).length).toBe(0);
    });

    it('2. [R11-4 · P1] exempts rank-4 boss_kill hitstop from priorityCooldownMs after crit/kill freezes and fires 48ms mini-hitstop on boss_phase_change & charge_interrupt', () => {
      const hs = new HitstopController();
      expect(hs.trigger('crit')).toBe(true);
      hs.advance(48); // freeze ends; cooldownSinceFreezeEndMs = 0 < 45ms priorityCooldownMs
      expect(hs.trigger('crit'), 'second rank-2 crit within 45ms remains gated').toBe(false);
      expect(
        hs.trigger('boss_kill', BOSS_CLIMAX_KILL_HITSTOP_MS),
        'rank-4 climax boss_kill immediately after crit freeze MUST NOT be dropped',
      ).toBe(true);
      expect(hs.remainingMs).toBe(BOSS_CLIMAX_KILL_HITSTOP_MS);

      const s = attachSceneMocks(new AshtideScene(), true);
      const boss = makeIronspineAsher({ id: 2710, formIndex: 2, x: 270, y: 260 });
      s.sim.ashers = [boss];
      s.hitstopController.reset();
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 600,
          targetId: boss.id,
          kind: boss.kind,
          name: boss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '裂脊召潮',
        } as SimEvent,
      ]);
      expect(s.hitstopController.remainingMs, 'boss_phase_change fires 48ms mini-hitstop').toBe(48);

      s.hitstopController.reset();
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 660,
          targetId: boss.id,
          kind: boss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: boss.x,
          y: boss.y,
        } as SimEvent,
      ]);
      expect(s.hitstopController.remainingMs, 'charge_interrupt fires 48ms mini-hitstop').toBe(48);
    });

    it('3. [R11-5 · P2] raises Boss march-in outer amber ring Flash-OFF CR >= 3.05:1 over #333845 lane dashes with 6-level monotonicity', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const enteringBoss = makeIronspineAsher({
        id: 2720,
        x: 270,
        y: 120,
        radius: 28.5,
        entranceComplete: false,
      });
      const levels = [
        { enabled: false, intensity: 0 },
        { enabled: true, intensity: 0.01 },
        { enabled: true, intensity: 0.05 },
        { enabled: true, intensity: 0.25 },
        { enabled: true, intensity: 0.5 },
        { enabled: true, intensity: 1.0 },
      ];
      let prevLum = -1;
      for (const lv of levels) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: lv.enabled, flashIntensity: lv.intensity };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, enteringBoss, enteringBoss.x, enteringBoss.y, 1, 'elite', true);
        expect(s.worldGfx.strokePathCount).toBe(0);
        // March-in outer ring uses amber color interpolated 0xd99226 -> 0xfbbf24 (radius r+13, drawn at end of isWarden)
        const outerTris = s.worldGfx.ops.filter((o) => {
          if (o.op !== 'tri') return false;
          const c = o.color ?? 0;
          const cr = (c >> 16) & 0xff;
          const cg = (c >> 8) & 0xff;
          const cb = c & 0xff;
          return cr >= 0xd8 && cg >= 0x90 && cg <= 0xc0 && cb <= 0x2a && (o.alpha ?? 1) < 0.85;
        });
        expect(outerTris.length, `entering Boss outer ring tris at intensity=${lv.intensity}`).toBeGreaterThanOrEqual(16);
        const tri = outerTris[outerTris.length - 1]!;
        const lum = relativeLuminance(blendOverBg(tri.color ?? 0, tri.alpha ?? 1, 0x333845));
        const crDash = blendedContrastRatio(tri.color ?? 0, tri.alpha ?? 1, 0x333845);
        expect(crDash, `march-in outer ring CR >= 3.05:1 vs #333845 at intensity=${lv.intensity}`).toBeGreaterThanOrEqual(
          3.05,
        );
        expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-5);
        prevLum = lum;
      }
    });

    it('4. [R11-6 · P2] spawns traveling ranged_barrage bolts (12-slot zero-GC) and renders downward heat_flare highway wave + projected turret heat-gauge surge preview', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        blastBands: Array<{
          active: boolean;
          leftX: number;
          rightX: number;
          startY: number;
          endY: number;
          elapsedMs: number;
          lifeMs: number;
        }>;
        barrageBoltPool: Array<{
          active: boolean;
          sx: number;
          sy: number;
          tx: number;
          ty: number;
          elapsedMs: number;
          lifeMs: number;
        }>;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        renderWorld: (alpha: number) => void;
        renderHud: () => void;
        resetExpansionFxPools: () => void;
      };

      // A. Traveling ranged_barrage bolts
      const veil = makeVeilcasterAsher({ id: 2730, formIndex: 2, x: 270, y: 240 });
      s.sim.ashers = [veil];
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 500,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'ranged_barrage',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 3,
        } as SimEvent,
      ]);
      expect(internals.barrageBoltPool.length, 'fixed 12-slot barrageBoltPool').toBe(12);
      expect(internals.barrageBoltPool.filter((b) => b.active).length).toBe(3);

      internals.updateVisualEffects(80, 80, 0);
      let prevBoltLum = -1;
      for (const lv of [
        { enabled: false, intensity: 0 },
        { enabled: true, intensity: 0.05 },
        { enabled: true, intensity: 0.5 },
        { enabled: true, intensity: 1.0 },
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: lv.enabled, flashIntensity: lv.intensity };
        s.fxGfx.clear();
        internals.renderWorld(1);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const boltTris = s.fxGfx.ops.filter((o) => o.op === 'tri' && o.color !== 0x0d1015);
        expect(boltTris.length, 'barrage bolts emit triangles on fxGfx').toBeGreaterThanOrEqual(6);
        let maxLum = 0;
        for (const tri of boltTris) {
          for (const vx of [tri.x, tri.x1, tri.x2].filter((v): v is number => v !== undefined)) {
            expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
          for (const vy of [tri.y, tri.y1, tri.y2].filter((v): v is number => v !== undefined)) {
            expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
          const lum = relativeLuminance(blendOverBg(tri.color ?? 0, tri.alpha ?? 1, 0x333845));
          if (lum > maxLum) maxLum = lum;
        }
        const crDash = (maxLum + 0.05) / (relativeLuminance(0x333845) + 0.05);
        expect(crDash, 'barrage bolt CR >= 3.0:1 vs #333845').toBeGreaterThanOrEqual(3.0);
        expect(maxLum).toBeGreaterThanOrEqual(prevBoltLum - 1e-5);
        prevBoltLum = maxLum;
      }
      internals.resetExpansionFxPools();
      expect(internals.barrageBoltPool.filter((b) => b.active).length).toBe(0);

      // B. Downward heat_flare highway thermal sweep
      const ironP2 = makeIronspineAsher({ id: 2731, formIndex: 2, x: 270, y: 260, telegraphKind: null });
      s.sim.ashers = [ironP2];
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 520,
          targetId: ironP2.id,
          kind: ironP2.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: ironP2.x,
          y: ironP2.y,
        } as SimEvent,
      ]);
      const band = internals.blastBands.find((b) => b.active);
      expect(band, 'heat_flare trigger spawns downward highway blastBand').toBeDefined();
      expect(band!.startY).toBeLessThan(band!.endY);
      expect(band!.endY).toBe(DEFENSE_LINE_Y);

      internals.updateVisualEffects(120, 120, 0);
      s.fxGfx.clear();
      internals.renderWorld(1);
      expect(s.fxGfx.strokePathCount).toBe(0);
      const downCurtains = s.fxGfx.ops.filter(
        (o) =>
          o.op === 'rect' &&
          Math.abs((o.w ?? 0) - (ROAD_RIGHT - ROAD_LEFT)) < 1 &&
          (o.h ?? 0) >= 20 &&
          (o.y ?? 0) >= 260 &&
          (o.y ?? 0) + (o.h ?? 0) <= DEFENSE_LINE_Y + 8,
      );
      expect(downCurtains.length, 'downward heat_flare band renders curtain & wake rects').toBeGreaterThanOrEqual(2);
      band!.active = false;

      // C. Projected heat_flare surge preview on turret arc & bottom heat bar during telegraph
      ironP2.telegraphKind = 'heat_flare';
      ironP2.telegraphTicksLeft = 30;
      ironP2.telegraphTotalTicks = 54;
      s.sim.phase = 'combat';
      s.sim.turret.heat = 86;
      s.sim.turret.overheated = false;

      const sampleSurgeRect = (flashEnabled: boolean, flashIntensity: number) => {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        s.worldGfx.clear();
        s.hudGfx.clear();
        internals.renderWorld(1);
        internals.renderHud();
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.hudGfx.strokePathCount).toBe(0);
        const expectedStartX = 18 + 206 * 0.86;
        return s.hudGfx.ops.find(
          (o) =>
            o.op === 'rect' &&
            Math.abs((o.x ?? 0) - expectedStartX) < 2 &&
            Math.abs((o.y ?? 0) - 939) < 1 &&
            (o.w ?? 0) > 10 &&
            (o.h ?? 0) === 5,
        );
      };

      const offSurge = sampleSurgeRect(false, 0);
      expect(offSurge, 'Flash-OFF bottom heat bar draws projected heat_flare surge segment').toBeDefined();
      expect(offSurge!.color).toBe(0xf59e0b);
      expect(sampleSurgeRect(true, 1), 'Flash-ON draws projected surge segment').toBeDefined();

      ironP2.telegraphKind = null;
      ironP2.telegraphTicksLeft = 0;
      expect(sampleSurgeRect(true, 1), 'clears projected surge segment once telegraph ends').toBeUndefined();
    });
  });

  describe('Commit #28 — Boss Phase-Change Tactical Counterplay Subtitle Banner', () => {
    it('1. renders 2nd-line tactical counterplay & Law subtitle inside downward-expanded drawBannerPlate (+14px) while preserving canonical bannerLabel.text and Top HUD/Law clearance', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossPhaseSubLabel: AuditMockText;
        showBanner: (message: string, durationMs: number, subtitle?: string) => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        getBannerCenterY: () => number;
        getBannerPlateBottomY: () => number;
        renderHud: () => void;
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
      };
      s.sim.phase = 'combat';

      // Regular banner keeps single-line 34px plate and bossPhaseSubLabel hidden
      const iron = makeIronspineAsher({ id: 2801, formIndex: 1, x: 270, y: 260 });
      s.sim.tide = 5;
      s.sim.ashers = [iron];
      internals.showBanner('第 5 潮 来袭', 1400);
      internals.renderHud();
      expect(internals.bossPhaseSubLabel.visible, 'regular banner hides bossPhaseSubLabel').toBe(false);
      const baseBottomY = internals.getBannerPlateBottomY();
      expect(baseBottomY).toBe(internals.getBannerCenterY() + 17);

      // Boss phase changes across all 4 Tidebringers display concise tactical cue / Law summary
      const phaseCases = [
        {
          boss: makeIronspineAsher({ id: 2802, formIndex: 2, x: 270, y: 260 }),
          tide: 5,
          fromForm: 1 as const,
          toForm: 2 as const,
          phaseName: '裂脊召潮',
          expectedTitle: '铁脊执潮者 · 形态二：裂脊召潮',
          expectedSubContains: '热浪',
          minPlateTopY: 112,
        },
        {
          boss: makeVeilcasterAsher({ id: 2803, formIndex: 2, x: 270, y: 260 }),
          tide: 10,
          fromForm: 1 as const,
          toForm: 2 as const,
          phaseName: '交叉火力',
          expectedTitle: '灰幕铸潮者 · 形态二：交叉火力',
          expectedSubContains: '齐射',
          minPlateTopY: 112,
        },
        {
          boss: makeBreachfangAsher({ id: 2804, formIndex: 3, x: 270, y: 260 }),
          tide: 15,
          fromForm: 2 as const,
          toForm: 3 as const,
          phaseName: '终段碾壁',
          expectedTitle: '蚀壁冲潮者 · 形态三：终段碾壁',
          expectedSubContains: '冲锋',
          minPlateTopY: 112,
        },
        {
          boss: makeAshencrownAsher({ id: 2805, formIndex: 2, x: 270, y: 260 }),
          tide: 20,
          fromForm: 1 as const,
          toForm: 2 as const,
          phaseName: '二律·灰潮沸腾',
          expectedTitle: '终烬执潮者 · 形态二：二律·灰潮沸腾',
          expectedSubContains: '15%',
          minPlateTopY: 133, // clears Live Law Badge (y=109..129)
        },
      ];

      for (const pc of phaseCases) {
        s.sim.tide = pc.tide;
        s.sim.ashers = [pc.boss];
        internals.updateVisualEffects(16, 16, 0);
        s.consumeSimEvents([
          {
            type: 'boss_phase_change',
            tick: 700,
            targetId: pc.boss.id,
            kind: pc.boss.kind,
            name: pc.boss.name,
            fromForm: pc.fromForm,
            toForm: pc.toForm,
            phaseName: pc.phaseName,
          } as SimEvent,
        ]);
        s.hudGfx.clear();
        internals.renderHud();
        expect(s.hudGfx.strokePathCount, `${pc.phaseName} zero WebGL strokePath`).toBe(0);
        expect(s.bannerLabel.text, `${pc.phaseName} preserves canonical bannerLabel.text`).toBe(pc.expectedTitle);
        expect(internals.bossPhaseSubLabel.visible, `${pc.phaseName} shows bossPhaseSubLabel`).toBe(true);
        expect(internals.bossPhaseSubLabel.text).toContain(pc.expectedSubContains);
        expect(internals.getBannerPlateBottomY()).toBe(internals.getBannerCenterY() + 37);
        const plateRect = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.color === 0x0c0e13 && (o.h ?? 0) === 54 && (o.w ?? 0) >= 240,
        );
        expect(plateRect, `${pc.phaseName} draws 54px expanded dark plate`).toBeDefined();
        expect(plateRect!.y, `${pc.phaseName} plate top clears Boss HP bar / Law Badge`).toBeGreaterThanOrEqual(
          pc.minPlateTopY,
        );
        expect(internals.bossPhaseSubLabel.y).toBeGreaterThan(s.bannerLabel.y + 14);
      }
    });

    it('2. clears bossPhaseSubLabel with zero residue across regular banner overwrite, timer expiry, upgrade, warning takeover, and restart', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossPhaseSubLabel: AuditMockText;
        showBanner: (message: string, durationMs: number, subtitle?: string) => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        renderHud: () => void;
        enterUpgradePhase: () => void;
        startNewRun: (seed?: number) => void;
        getBannerCenterY: () => number;
        getBannerPlateBottomY: () => number;
      };
      const iron = makeIronspineAsher({ id: 2810, formIndex: 2, x: 270, y: 260 });
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [iron];

      const firePhase = () => {
        s.consumeSimEvents([
          {
            type: 'boss_phase_change',
            tick: 750,
            targetId: iron.id,
            kind: iron.kind,
            name: iron.name,
            fromForm: 1,
            toForm: 2,
            phaseName: '裂脊召潮',
          } as SimEvent,
        ]);
        internals.renderHud();
        expect(internals.bossPhaseSubLabel.visible).toBe(true);
      };

      // A. Regular banner overwrite clears subtitle and restores +17 bottomY
      firePhase();
      internals.showBanner('已装配 · 熔芯泄爆 · 第 5 潮', 1500);
      internals.renderHud();
      expect(internals.bossPhaseSubLabel.visible, 'regular banner clears bossPhaseSubLabel').toBe(false);
      expect(internals.getBannerPlateBottomY()).toBe(internals.getBannerCenterY() + 17);

      // B. Timer expiry fades & hides bossPhaseSubLabel
      firePhase();
      internals.updateVisualEffects(2500, 2500, 0);
      expect(internals.bossPhaseSubLabel.visible, 'timer expiry hides bossPhaseSubLabel').toBe(false);

      // C. enterUpgradePhase & startNewRun clear bossPhaseSubLabel
      firePhase();
      internals.enterUpgradePhase();
      expect(internals.bossPhaseSubLabel.visible, 'enterUpgradePhase hides bossPhaseSubLabel').toBe(false);

      s.sim.phase = 'combat';
      s.sim.ashers = [iron];
      firePhase();
      internals.startNewRun(20261206);
      expect(internals.bossPhaseSubLabel.visible, 'startNewRun hides bossPhaseSubLabel').toBe(false);
    });
  });

  describe('Commit #29 — R12 & R38 Audit Fixes ([R12-1..R12-3, R38-D1..R38-D3])', () => {
    it('1. [R12-1 · P1] clears transient world FX pools (blastBands, impactRings, particles, chainSweeps) & hordeSpecialFx across enterUpgradePhase and freezeEndPhaseVisuals', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        blastBands: Array<{ active: boolean }>;
        impactRings: Array<{ active: boolean }>;
        particles: Array<{ active: boolean }>;
        chainSweeps: Array<{ active: boolean; x0: number; y0: number; x1: number; y1: number; elapsedMs: number; lifeMs: number }>;
        hordeSpecialFx: {
          triggerSpitterAttack: (
            sx: number,
            sy: number,
            tx: number,
            ty: number,
            a11y: { flashEnabled: boolean; flashIntensity: number; shakeEnabled: boolean; shakeIntensity: number },
            variant?: 'acid' | 'heat_hex',
          ) => void;
          isActive: () => boolean;
        };
        bossDeathFx: { isActive: () => boolean };
        enterUpgradePhase: () => void;
        freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
      };

      const populateAllTransientFx = () => {
        const iron = makeIronspineAsher({ id: 2901, formIndex: 2, x: 270, y: 260 });
        s.sim.tide = 5;
        s.sim.phase = 'combat';
        s.sim.ashers = [iron];
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 900,
            targetId: iron.id,
            kind: iron.kind,
            abilityKind: 'heat_flare',
            phase: 'trigger',
            x: iron.x,
            y: iron.y,
          } as SimEvent,
          {
            type: 'hit',
            tick: 900,
            targetId: iron.id,
            x: iron.x,
            y: iron.y,
            damage: 25,
            isCrit: false,
            shieldDamage: 0,
            hpDamage: 25,
            armorMitigated: 0,
            hardness: 0.4,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 80,
          },
        ]);
        const sweep = internals.chainSweeps[0];
        if (sweep) {
          sweep.active = true;
          sweep.x0 = 200;
          sweep.y0 = 300;
          sweep.x1 = 340;
          sweep.y1 = 360;
          sweep.elapsedMs = 10;
          sweep.lifeMs = 200;
        }
        internals.hordeSpecialFx.triggerSpitterAttack(270, 300, 270, DEFENSE_LINE_Y, DEFAULT_ACCESSIBILITY, 'acid');
        expect(internals.blastBands.some((b) => b.active), 'precondition: blastBand active').toBe(true);
        expect(internals.impactRings.some((r) => r.active), 'precondition: impactRing active').toBe(true);
        expect(internals.particles.some((p) => p.active), 'precondition: particle active').toBe(true);
        expect(internals.chainSweeps.some((c) => c.active), 'precondition: chainSweep active').toBe(true);
        expect(internals.hordeSpecialFx.isActive(), 'precondition: hordeSpecialFx active').toBe(true);
      };

      const expectAllTransientCleared = (ctx: string) => {
        expect(internals.blastBands.some((b) => b.active), `${ctx}: blastBands cleared`).toBe(false);
        expect(internals.impactRings.some((r) => r.active), `${ctx}: impactRings cleared`).toBe(false);
        expect(internals.particles.some((p) => p.active), `${ctx}: particles cleared`).toBe(false);
        expect(internals.chainSweeps.some((c) => c.active), `${ctx}: chainSweeps cleared`).toBe(false);
        expect(internals.hordeSpecialFx.isActive(), `${ctx}: hordeSpecialFx reset`).toBe(false);
      };

      // A. enterUpgradePhase clears all 4 transient FX pools & hordeSpecialFx
      populateAllTransientFx();
      internals.enterUpgradePhase();
      expectAllTransientCleared('enterUpgradePhase');

      // B. freezeEndPhaseVisuals('defeat') clears all 4 transient FX pools & hordeSpecialFx
      populateAllTransientFx();
      internals.freezeEndPhaseVisuals('defeat');
      expectAllTransientCleared('freezeEndPhaseVisuals(defeat)');

      // C. freezeEndPhaseVisuals('victory') clears all 4 transient FX pools while preserving active bossDeathFx
      populateAllTransientFx();
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 901,
          targetId: 2901,
          kind: 'tidebringer-ironspine',
          x: 270,
          y: 260,
          radius: 40,
          angle: -Math.PI / 2,
          overkillDamage: 10,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 95,
        },
      ]);
      expect(internals.bossDeathFx.isActive(), 'precondition: bossDeathFx active').toBe(true);
      internals.freezeEndPhaseVisuals('victory');
      expectAllTransientCleared('freezeEndPhaseVisuals(victory)');
      expect(internals.bossDeathFx.isActive(), 'freezeEndPhaseVisuals(victory) preserves bossDeathFx').toBe(true);
    });

    it('2. [R12-2 · P2] clips downward heat_flare and upward overheat blastBands strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        blastBands: Array<{
          active: boolean;
          startY: number;
          endY: number;
          leftX: number;
          rightX: number;
          elapsedMs: number;
          lifeMs: number;
        }>;
        renderWorld: (alpha: number) => void;
      };
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [];

      const cases: Array<{ label: string; startY: number; endY: number; elapsedFrac: number; flashEnabled: boolean }> = [
        { label: 'downward heat_flare at defenseLineY (Flash-ON)', startY: 260, endY: 820, elapsedFrac: 0.65, flashEnabled: true },
        { label: 'downward heat_flare at defenseLineY (Flash-OFF)', startY: 260, endY: 820, elapsedFrac: 0.65, flashEnabled: false },
        { label: 'upward overheat at defenseLineY start (Flash-ON)', startY: 820, endY: 74, elapsedFrac: 0, flashEnabled: true },
        { label: 'upward overheat at TOP_ENGAGE_Y arrival (Flash-ON)', startY: 820, endY: 74, elapsedFrac: 0.65, flashEnabled: true },
        { label: 'upward overheat at TOP_ENGAGE_Y arrival (Flash-OFF)', startY: 820, endY: 74, elapsedFrac: 0.65, flashEnabled: false },
      ];

      for (const tc of cases) {
        for (const b of internals.blastBands) b.active = false;
        const band = internals.blastBands[0]!;
        band.active = true;
        band.startY = tc.startY;
        band.endY = tc.endY;
        band.leftX = s.sim.world.roadLeft;
        band.rightX = s.sim.world.roadRight;
        band.lifeMs = 340;
        band.elapsedMs = Math.round(band.lifeMs * tc.elapsedFrac);
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tc.flashEnabled,
          flashIntensity: tc.flashEnabled ? 1 : 0,
        };
        s.fxGfx.clear();
        internals.renderWorld(1);
        expect(s.fxGfx.strokePathCount, `${tc.label}: 0 WebGL strokePath`).toBe(0);
        const bandRects = s.fxGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            (o.color === 0xff5a1f ||
              o.color === 0xf97316 ||
              o.color === 0xff6b1a ||
              o.color === 0xfef08a ||
              o.color === 0xfff7ed ||
              o.color === 0xfef3c7 ||
              o.color === 0xfbbf24 ||
              o.color === 0xf59e0b),
        );
        expect(bandRects.length, `${tc.label}: draws blastBand rects`).toBeGreaterThan(0);
        for (const r of bandRects) {
          const rx0 = r.x ?? 0;
          const ry0 = r.y ?? 0;
          const rx1 = rx0 + (r.w ?? 0);
          const ry1 = ry0 + (r.h ?? 0);
          expect(rx0, `${tc.label}: minX >= 50`).toBeGreaterThanOrEqual(50 - 1e-6);
          expect(rx1, `${tc.label}: maxX <= 490`).toBeLessThanOrEqual(490 + 1e-6);
          expect(ry0, `${tc.label}: minY >= 74`).toBeGreaterThanOrEqual(74 - 1e-6);
          expect(ry1, `${tc.label}: maxY <= 820`).toBeLessThanOrEqual(820 + 1e-6);
        }
      }
    });

    it('3. [R12-3 · P2] syncs bossLawBadgeVisible & damageNumberTopBound immediately after stepSim BEFORE renderWorld() on T20 Law activation and Boss kill frames (0-frame lag)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossLawBadgeVisible: boolean;
        damageNumberTopBound: number;
        update: (time: number, delta: number) => void;
        renderWorld: (alpha: number) => void;
        climaxVictoryOutro: { isHoldingSettlement: () => boolean };
      };

      // Setup T20 Ashencrown hovering at y=180.65 (just above getBossEngageY=181, still entering)
      const crown = makeAshencrownAsher({ id: 2910, formIndex: 1, x: 270, y: 180.65, entranceComplete: false });
      crown.speed = 30; // 0.5 px per 1/60s tick -> crosses 181 on the very next sim tick
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 200;
      s.sim.tideState.pendingSpawns = [];
      s.sim.ashers = [crown];

      // Frame 0 (small dt < FIXED_DT_MS so no sim tick runs yet, but bossPresentation shows Boss HP bar while y < 181)
      internals.update(0, 8);
      expect(internals.bossLawBadgeVisible, 'pre-crossing frame: Law badge inactive while y < 181').toBe(false);

      // Intercept renderWorld() to observe state DURING renderWorld() BEFORE renderHud() runs
      let observedLawDuringRenderWorld: boolean | null = null;
      let observedTopBoundDuringRenderWorld: number | null = null;
      const origRenderWorld = internals.renderWorld.bind(s);
      internals.renderWorld = (alpha: number) => {
        observedLawDuringRenderWorld = internals.bossLawBadgeVisible;
        observedTopBoundDuringRenderWorld = internals.damageNumberTopBound;
        origRenderWorld(alpha);
      };

      // Frame 1: crosses y=181 inside stepSim() -> renderWorld() MUST see bossLawBadgeVisible===true on THAT SAME FRAME
      internals.update(16, 17);
      expect(crown.y, 'precondition: Ashencrown crossed y=181 during stepSim').toBeGreaterThanOrEqual(181);
      expect(
        observedLawDuringRenderWorld,
        'Law activation frame: renderWorld() sees bossLawBadgeVisible=true with 0-frame lag',
      ).toBe(true);
      expect(
        observedTopBoundDuringRenderWorld,
        'Law activation frame: damageNumberTopBound raised >= 140 before renderWorld()',
      ).toBeGreaterThanOrEqual(140);

      // Now kill final-form Ashencrown via lethal hit -> renderWorld() MUST see bossLawBadgeVisible===false on kill frame
      crown.formIndex = 3;
      crown.hp = 1;
      crown.shield = 0;
      s.sim.projectiles.push({
        id: 9901,
        weaponId: s.sim.turret.spec.id,
        x: crown.x,
        y: crown.y + crown.radius * 0.5,
        prevX: crown.x,
        prevY: crown.y + crown.radius * 0.5,
        vx: 0,
        vy: -900,
        radius: 12,
        damage: 999,
        baseDamage: 999,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 60,
        delivery: 'rapid_stream',
      });
      observedLawDuringRenderWorld = null;
      internals.update(34, 17);
      expect(s.sim.phase, 'precondition: lethal shot ended T20 in victory').toBe('victory');
      expect(
        observedLawDuringRenderWorld,
        'Boss kill frame: renderWorld() sees bossLawBadgeVisible=false with 0-frame lag',
      ).toBe(false);
    });

    it('4. [R38-D1 · P1] upgrades same-tick armor hitstop (30ms) to 48ms crit hitstop on boss_phase_change & charge_interrupt(trigger) without downgrading kill/boss_kill', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        hitstopController: { remainingMs: number; reset: () => void };
      };
      const iron = makeIronspineAsher({ id: 2920, formIndex: 2, x: 270, y: 260 });
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [iron];

      const armorHitEvent: SimEvent = {
        type: 'hit',
        tick: 920,
        targetId: iron.id,
        x: iron.x,
        y: iron.y,
        damage: 18,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 18,
        armorMitigated: 12,
        hardness: 0.55,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      };

      // A. Same-tick armor hit (30ms) -> boss_phase_change MUST upgrade to 48ms
      internals.hitstopController.reset();
      s.consumeSimEvents([
        armorHitEvent,
        {
          type: 'boss_phase_change',
          tick: 920,
          targetId: iron.id,
          kind: iron.kind,
          name: iron.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '裂脊召潮',
        } as SimEvent,
      ]);
      expect(
        internals.hitstopController.remainingMs,
        'boss_phase_change upgrades same-tick armor hitstop from 30ms to 48ms',
      ).toBe(48);

      // B. Same-tick armor hit (30ms) -> charge_interrupt(trigger) MUST upgrade to 48ms
      internals.hitstopController.reset();
      s.consumeSimEvents([
        armorHitEvent,
        {
          type: 'boss_ability',
          tick: 921,
          targetId: iron.id,
          kind: iron.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: iron.x,
          y: iron.y,
        } as SimEvent,
      ]);
      expect(
        internals.hitstopController.remainingMs,
        'charge_interrupt(trigger) upgrades same-tick armor hitstop from 30ms to 48ms',
      ).toBe(48);

      // C. Same-tick rank-4 boss_kill (115ms) MUST NOT be downgraded to 48ms by charge_interrupt
      internals.hitstopController.reset();
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 922,
          targetId: iron.id,
          kind: iron.kind,
          x: iron.x,
          y: iron.y,
          radius: 40,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 95,
        },
        {
          type: 'boss_ability',
          tick: 922,
          targetId: iron.id,
          kind: iron.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: iron.x,
          y: iron.y,
        } as SimEvent,
      ]);
      expect(
        internals.hitstopController.remainingMs,
        'rank-4 boss_kill (115ms) is never downgraded by rank-2 charge_interrupt',
      ).toBeGreaterThanOrEqual(115);
    });

    it('5. [R38-D2 · P1] raises heat_flare surge preview on turret arc & bottom heat bar >= 3.9:1 over active redline trough 0x5c3a0f with 6-level monotonicity', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        renderWorld: (alpha: number) => void;
        renderHud: () => void;
      };
      const ironP2 = makeIronspineAsher({
        id: 2930,
        formIndex: 2,
        x: 270,
        y: 260,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 54,
      });
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [ironP2];
      s.sim.turret.heat = 82;
      s.sim.turret.overheated = false;

      const REDLINE_TROUGH_BG = 0x5c3a0f;
      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.1 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ];
      let prevBarLum = -1;
      let prevArcLum = -1;
      for (const lv of levels) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lv };
        s.worldGfx.clear();
        s.hudGfx.clear();
        internals.renderWorld(1);
        internals.renderHud();
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.hudGfx.strokePathCount).toBe(0);

        const expectedStartX = 18 + 206 * 0.82;
        const barRect = s.hudGfx.ops.find(
          (o) =>
            o.op === 'rect' &&
            Math.abs((o.x ?? 0) - expectedStartX) < 2 &&
            Math.abs((o.y ?? 0) - 939) < 1 &&
            (o.w ?? 0) > 10 &&
            (o.h ?? 0) === 5,
        );
        expect(barRect, `bottom bar surge drawn at fi=${lv.flashIntensity}`).toBeDefined();
        const barCr = blendedContrastRatio(barRect!.color ?? 0, barRect!.alpha ?? 1, REDLINE_TROUGH_BG);
        const barLum = relativeLuminance(blendOverBg(barRect!.color ?? 0, barRect!.alpha ?? 1, REDLINE_TROUGH_BG));
        expect(barCr, `bottom bar CR >= 3.9:1 over 0x5c3a0f at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(3.9);
        expect(barLum, `bottom bar monotonic lum at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(prevBarLum - 1e-6);
        prevBarLum = barLum;

        const arcTri = s.worldGfx.ops.find(
          (o) =>
            o.op === 'tri' &&
            o.color === barRect!.color &&
            (o.y1 ?? 0) >= 820 &&
            (o.y1 ?? 0) <= 910,
        );
        expect(arcTri, `turret arc surge drawn at fi=${lv.flashIntensity}`).toBeDefined();
        const arcCr = blendedContrastRatio(arcTri!.color ?? 0, arcTri!.alpha ?? 1, REDLINE_TROUGH_BG);
        const arcLum = relativeLuminance(blendOverBg(arcTri!.color ?? 0, arcTri!.alpha ?? 1, REDLINE_TROUGH_BG));
        expect(arcCr, `turret arc CR >= 3.9:1 over 0x5c3a0f at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(3.9);
        expect(arcLum, `turret arc monotonic lum at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(prevArcLum - 1e-6);
        prevArcLum = arcLum;
      }
    });
  });

  describe('Commit #30 — T10 Veilcaster Tether-Snap & T20 Ashencrown Law 3 Active Counterplay Payoff', () => {
    it('1. emits Boss-to-escort snap arc, escort shatter burst, honest partial callout (链结击破 · 余1链), and metallic snap SFX on Veilcaster 2->1 tether drop while respecting interrupt priority', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        arcChainFxPool: Array<{ active: boolean; fromX: number; fromY: number; toX: number; toY: number }>;
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; kind: string; color: number }>;
        sweepCalloutLabel: AuditMockText;
        sweepCalloutBossKind: string | null;
        sweepCalloutIsBossPriority: boolean;
        sweepCalloutTimerMs: number;
        showBossCounterplayCallout: (
          text: string,
          x: number,
          y: number,
          color: string,
          durationMs: number,
          bossKind: 'interrupt' | 'tether',
        ) => void;
      };
      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

      // Setup T10 Veilcaster P1 with 2 tethered flank husks
      const veil = makeVeilcasterAsher({
        id: 3001,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 2,
        shieldTetherReduction: 0.45,
        shieldTetherMaxLinks: 2,
      });
      const huskA = makeTetheredHusk(3002, veil.id, 175, 290);
      const huskB = makeTetheredHusk(3003, veil.id, 365, 290);
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.ashers = [veil, huskA, huskB];

      // Capture pre-step snapshot before huskA dies (2 -> 1 partial drop)
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, huskB];

      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1000,
          targetId: huskA.id,
          kind: huskA.kind,
          x: huskA.x,
          y: huskA.y,
          radius: huskA.radius,
          angle: -Math.PI / 2,
          overkillDamage: 4,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 12,
        },
      ]);

      const snapArc = internals.arcChainFxPool.find(
        (b) => b.active && Math.abs(b.fromX - veil.x) < 1 && Math.abs(b.toX - huskA.x) < 1,
      );
      expect(snapArc, '2->1 tether snap emits electric arc from Veilcaster to killed flank escort').toBeDefined();
      const escortRing = internals.impactRings.find(
        (r) => r.active && Math.abs(r.x - huskA.x) < 1 && Math.abs(r.y - huskA.y) < 1,
      );
      expect(escortRing, '2->1 tether snap emits cyan shatter ring at killed escort position').toBeDefined();
      const escortShards = internals.particles.filter(
        (p) => p.active && p.kind === 'shard' && Math.abs(p.x - huskA.x) < 1 && Math.abs(p.y - huskA.y) < 1,
      );
      expect(escortShards.length, '2->1 tether snap emits cyan shatter shards at killed escort').toBeGreaterThanOrEqual(6);
      expect(internals.sweepCalloutLabel.visible, '2->1 tether snap displays tactical callout').toBe(true);
      expect(internals.sweepCalloutLabel.text).toBe('链结击破 · 余1链');
      expect(internals.sweepCalloutBossKind).toBe('tether');
      expect(clangSpy, '2->1 tether snap plays crisp metallic snap SFX').toHaveBeenCalledTimes(1);

      // Interrupt priority guard: active 'interrupt' callout must NOT be overwritten by partial tether callout
      internals.showBossCounterplayCallout('冲锋打断!', 270, 260, '#fde047', 900, 'interrupt');
      for (const b of internals.arcChainFxPool) b.active = false;
      veil.activeTetherCount = 2;
      s.sim.ashers = [veil, huskA, huskB];
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, huskB];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1002,
          targetId: huskA.id,
          kind: huskA.kind,
          x: huskA.x,
          y: huskA.y,
          radius: huskA.radius,
          angle: -Math.PI / 2,
          overkillDamage: 4,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 12,
        },
      ]);
      expect(internals.sweepCalloutLabel.text, 'active interrupt callout is never overwritten by partial tether snap').toBe('冲锋打断!');
      expect(internals.sweepCalloutBossKind).toBe('interrupt');

      // 1 -> 0 full break adds Boss-to-escort arc while keeping canonical '链结全破!' callout
      for (const b of internals.arcChainFxPool) b.active = false;
      internals.sweepCalloutTimerMs = 0;
      internals.sweepCalloutBossKind = null;
      internals.sweepCalloutIsBossPriority = false;
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 0;
      s.sim.ashers = [veil];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1005,
          targetId: huskB.id,
          kind: huskB.kind,
          x: huskB.x,
          y: huskB.y,
          radius: huskB.radius,
          angle: -Math.PI / 2,
          overkillDamage: 4,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 12,
        },
        {
          type: 'boss_ability',
          tick: 1005,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 0,
        } as SimEvent,
      ]);
      const finalArc = internals.arcChainFxPool.find(
        (b) => b.active && Math.abs(b.fromX - veil.x) < 1 && Math.abs(b.toX - huskB.x) < 1,
      );
      expect(finalArc, '1->0 full tether break emits Boss-to-escort snap arc').toBeDefined();
      expect(internals.sweepCalloutLabel.text, '1->0 keeps canonical full-break callout').toBe('链结全破!');
    });

    it('2. enhances T20 Ashencrown Law 3 active counterplay with stronger Live Law Badge glow/pips (>=4.5:1 text & 6-level monotonic) and golden Boss hit sparks/resonance ring across [50%, 90%]', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        renderHud: () => void;
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; kind: string; color: number }>;
        bossLawBadgeLabel: AuditMockText;
      };
      const crownL3 = makeAshencrownAsher({ id: 3010, formIndex: 3, x: 270, y: 260, entranceComplete: true });
      const grunt = makeTetheredHusk(3011, 0, 200, 360);
      grunt.summonerBossId = undefined;
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.ashers = [crownL3, grunt];
      s.sim.turret.overheated = false;

      // A. Live Law Badge: active Law 3 (heat=55%) renders inner golden boost wash & stronger trim alpha (>=0.90)
      //    and native redline double-stack (heat=80%) adds inner resonance pips while keeping y=109..129 & capOp monotonic
      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.1 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ];
      s.sim.turret.heat = 55;
      s.sim.turret.inRedlineZone = false;
      let prevCapLum = -1;
      let prevWashLum = -1;
      for (const lv of levels) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lv };
        internals.updateVisualEffects(16, 16, 0);
        s.hudGfx.clear();
        internals.renderHud();
        expect(s.hudGfx.strokePathCount).toBe(0);
        expect(internals.bossLawBadgeLabel.text).toContain('【红线死斗】');
        expect(internals.bossLawBadgeLabel.text).toContain('[+50% 生效]');

        const capOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === 52 && o.y === 109 && o.w === 4 && o.h === 20 && o.color !== 0x0b0e14,
        );
        expect(capOp, `capOp drawn at fi=${lv.flashIntensity}`).toBeDefined();
        expect(capOp!.alpha ?? 0, `law3HotActive trim alpha >= 0.90 at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(0.9 - 1e-6);
        const capLum = relativeLuminance(blendOverBg(capOp!.color ?? 0, capOp!.alpha ?? 1, 0x0b0e14));
        expect(capLum).toBeGreaterThanOrEqual(prevCapLum - 1e-6);
        prevCapLum = capLum;

        const washOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === 56 && o.y === 110 && o.w === 428 && o.h === 18 && o.color === capOp!.color,
        );
        expect(washOp, `active Law 3 golden inner wash drawn at fi=${lv.flashIntensity}`).toBeDefined();
        const blendedPlate = blendOverBg(washOp!.color ?? 0, washOp!.alpha ?? 0, 0x0b0e14);
        const washLum = relativeLuminance(blendedPlate);
        expect(washLum).toBeGreaterThanOrEqual(prevWashLum - 1e-6);
        prevWashLum = washLum;

        // Text contrast over the inner active wash must stay well above WCAG AA >= 4.5:1
        const textHex = parseInt(String(internals.bossLawBadgeLabel.style.color).replace('#', ''), 16);
        const textCr = blendedContrastRatio(textHex, 1, blendedPlate);
        expect(textCr, `Law 3 text CR >= 4.5:1 over inner wash at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(4.5);
      }

      // Native redline + Law 3 stack (heat=80%, inRedlineZone=true) draws inner resonance pips at x=58 & x=479
      s.sim.turret.heat = 80;
      s.sim.turret.inRedlineZone = true;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.hudGfx.clear();
      internals.renderHud();
      const leftPip = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.x === 58 && o.y === 112 && o.w === 3 && o.h === 14,
      );
      const rightPip = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.x === 479 && o.y === 112 && o.w === 3 && o.h === 14,
      );
      expect(leftPip, 'Law 3 + native redline stack renders left inner resonance pip').toBeDefined();
      expect(rightPip, 'Law 3 + native redline stack renders right inner resonance pip').toBeDefined();

      // B. Boss hit at heat=55% (Law 3 active, NOT native redline) spawns golden 0xdcb93a counter ring & boosted golden sparks
      const clearFx = () => {
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;
      };
      s.sim.turret.heat = 55;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      clearFx();
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 1100,
          targetId: crownL3.id,
          x: crownL3.x,
          y: crownL3.y,
          damage: 45,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 45,
          armorMitigated: 0,
          hardness: 0.4,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 80,
        },
      ]);
      const lawRing = internals.impactRings.find(
        (r) => r.active && r.color === 0xdcb93a && Math.abs(r.x - crownL3.x) < 1,
      );
      expect(lawRing, 'Law 3 Boss hit at 55% heat spawns golden 0xdcb93a counter-resonance ring').toBeDefined();
      const bossSparks = internals.particles.filter(
        (p) => p.active && p.kind === 'spark' && Math.abs(p.x - crownL3.x) < 1,
      );
      expect(bossSparks.length, 'Law 3 Boss hit boosts spark burst (>= 9 vs standard 6)').toBeGreaterThanOrEqual(9);
      expect(bossSparks.some((p) => p.color === 0xfde047), 'Law 3 Boss sparks include canonical solar gold 0xfde047').toBe(true);

      // Non-Boss grunt hit at 55% heat does NOT spawn golden Boss Law-3 resonance ring
      clearFx();
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 1101,
          targetId: grunt.id,
          x: grunt.x,
          y: grunt.y,
          damage: 30,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 30,
          armorMitigated: 0,
          hardness: 0,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 80,
        },
      ]);
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'grunt hit does NOT spawn Boss Law-3 counter ring',
      ).toBe(false);

      // Overheated turret hitting Boss does NOT trigger Law-3 counter ring
      s.sim.turret.overheated = true;
      clearFx();
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 1102,
          targetId: crownL3.id,
          x: crownL3.x,
          y: crownL3.y,
          damage: 30,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 30,
          armorMitigated: 0,
          hardness: 0.4,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 80,
        },
      ]);
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'overheated Boss hit does NOT spawn Law-3 counter ring',
      ).toBe(false);
    });
  });

  describe('Commit #31 — R13 Audit Fixes ([R13-1..R13-4])', () => {
    it('1. [R13-2 · P1] tracks Law 3 +35% hot-shot state at projectile launch time (ignoring impact-time heat drift) and excludes secondary counter-salvo hits', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        law3HotProjectileIds?: Set<number>;
        syncRedlineProjectiles: (redlineBoostNow: boolean, emitBladeAudio?: boolean, law3HotNow?: boolean) => void;
        update: (time: number, delta: number) => void;
        hitstopController: { reset: () => void };
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
      };
      const crownL3 = makeAshencrownAsher({ id: 3101, formIndex: 3, x: 270, y: 260, entranceComplete: true });
      crownL3.hp = 2000;
      crownL3.maxHp = 2200;
      crownL3.summonCooldownTicks = 999;
      crownL3.pressureCooldownTicks = 999;
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.tideState.pendingSpawns = [];
      s.sim.ashers = [crownL3];
      s.sim.turret.overheated = false;

      const clearRings = () => {
        for (const r of internals.impactRings) r.active = false;
      };

      // Case A: Cold bullet launched at 25% heat (law3HotNow=false), then turret heats to 60% before impact -> NO 0xdcb93a ring
      const coldProj = {
        id: 8801,
        weaponId: s.sim.turret.spec.id,
        x: crownL3.x,
        y: crownL3.y + crownL3.radius + 8,
        prevX: crownL3.x,
        prevY: crownL3.y + crownL3.radius + 20,
        vx: 0,
        vy: -900,
        radius: 10,
        damage: 30,
        baseDamage: 30,
        isCrit: false,
        inRedline: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [] as number[],
        lifeTicks: 5,
        delivery: 'rapid_stream' as const,
      };
      s.sim.projectiles = [coldProj];
      s.sim.turret.heat = 25;
      internals.syncRedlineProjectiles(false, false, false);
      // Now turret heats to 60% BEFORE impact tick
      s.sim.turret.heat = 60;
      s.sim.turret.overheated = false;
      clearRings();
      internals.hitstopController.reset();
      internals.update(16, 17);
      expect(
        s.sim.projectiles.some((p) => p.id === coldProj.id),
        'Case A precondition: cold bullet impacted Boss',
      ).toBe(false);
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'cold bullet launched at 25% heat must NOT emit Law 3 golden ring even if turret is 60% on impact',
      ).toBe(false);

      // Case B: Hot bullet launched at 55% heat (law3HotNow=true), then turret cools to 25% AND overheats before impact -> MUST emit 0xdcb93a ring
      s.sim.ashers = [crownL3];
      const hotProj = {
        ...coldProj,
        id: 8802,
        x: crownL3.x,
        y: crownL3.y + crownL3.radius * 0.5,
        prevX: crownL3.x,
        prevY: crownL3.y + crownL3.radius * 0.5 + 12,
        hitIds: [] as number[],
      };
      s.sim.projectiles = [hotProj];
      s.sim.turret.heat = 55;
      s.sim.turret.overheated = false;
      internals.syncRedlineProjectiles(false, false, true);
      // Turret cools below 50% and overheats in flight
      s.sim.turret.heat = 25;
      s.sim.turret.overheated = true;
      clearRings();
      internals.hitstopController.reset();
      const bossTotalBeforeCaseB = crownL3.hp + crownL3.shield;
      internals.update(34, 17);
      expect(
        s.sim.projectiles.some((p) => p.id === hotProj.id),
        'Case B precondition: hot bullet impacted Boss',
      ).toBe(false);
      expect(crownL3.hp + crownL3.shield, 'Case B precondition: Boss took damage from hot bullet').toBeLessThan(
        bossTotalBeforeCaseB,
      );
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'hot bullet launched at 55% heat MUST emit Law 3 golden ring even if turret cooled/overheated before impact',
      ).toBe(true);

      // Case C: Secondary counter-salvo hit while turret is at 65% heat -> NO 0xdcb93a ring
      s.sim.projectiles = [];
      s.sim.turret.heat = 65;
      s.sim.turret.overheated = false;
      clearRings();
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 1200,
          targetId: crownL3.id,
          x: crownL3.x,
          y: crownL3.y,
          damage: 25,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 25,
          armorMitigated: 0,
          hardness: 0.4,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 80,
          isCounterSalvo: true,
        },
      ]);
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'secondary counter-salvo hit must NEVER emit Law 3 golden ring',
      ).toBe(false);
    });

    it('2. [R13-3 · P1] clamps close-range ranged_barrage muzzles & sparks and clips Boss tether/interrupt shard particles strictly inside DEFENSE_LINE_Y=820', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        barrageBoltPool: Array<{ active: boolean; sy: number; ey: number }>;
        particles: Array<{ active: boolean; x: number; y: number; kind: string; clipToHighway?: boolean }>;
        renderWorld: (alpha: number) => void;
        capturePreStepAsherSnapshots: () => void;
      };
      const veilNearWall = makeVeilcasterAsher({
        id: 3110,
        formIndex: 3,
        x: 270,
        y: 810,
        activeTetherCount: 1,
        shieldTetherReduction: 0.45,
      });
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.ashers = [veilNearWall];

      // A. Close-range ranged_barrage at y=810 clamps muzzle Y <= 808 and clips muzzle sparks inside maxY=820
      for (const b of internals.barrageBoltPool) b.active = false;
      for (const p of internals.particles) p.active = false;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1210,
          targetId: veilNearWall.id,
          kind: veilNearWall.kind,
          abilityKind: 'ranged_barrage',
          phase: 'trigger',
          x: veilNearWall.x,
          y: veilNearWall.y,
          value: 5,
        } as SimEvent,
      ]);
      const activeBolts = internals.barrageBoltPool.filter((b) => b.active);
      expect(activeBolts.length).toBeGreaterThanOrEqual(3);
      for (const b of activeBolts) {
        expect(b.sy, 'barrage bolt sy clamped <= DEFENSE_LINE_Y - 12 (808)').toBeLessThanOrEqual(DEFENSE_LINE_Y - 12);
      }
      const barrageSparks = internals.particles.filter((p) => p.active && p.kind === 'spark');
      expect(barrageSparks.length).toBeGreaterThan(0);
      for (const p of barrageSparks) {
        expect(p.y, 'barrage muzzle spark origin clamped <= 808').toBeLessThanOrEqual(DEFENSE_LINE_Y - 12);
        expect(p.clipToHighway, 'barrage muzzle spark clipped to highway').toBe(true);
      }

      // B. Tether shatter shards near y=816 strictly clip to DEFENSE_LINE_Y=820 when rendered on fxGfx
      for (const p of internals.particles) p.active = false;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1212,
          targetId: veilNearWall.id,
          kind: veilNearWall.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 816,
          value: 0,
        } as SimEvent,
      ]);
      // Advance a shard slightly past y=820 to prove drawParticles clips shards with clipToHighway=true
      const activeShards = internals.particles.filter((p) => p.active && p.kind === 'shard');
      expect(activeShards.length).toBeGreaterThanOrEqual(10);
      for (const sh of activeShards) {
        expect(sh.clipToHighway, 'Boss tether shard marked clipToHighway=true').toBe(true);
        sh.y = 821;
      }
      s.fxGfx.clear();
      internals.renderWorld(1);
      expect(s.fxGfx.strokePathCount).toBe(0);
      const shardTris = s.fxGfx.ops.filter(
        (o) =>
          o.op === 'tri' &&
          (o.color === 0x7dd3fc || o.color === 0x38bdf8 || o.color === 0x5ea3cc),
      );
      for (const t of shardTris) {
        expect(Math.max(t.y ?? 0, t.y1 ?? 0, t.y2 ?? 0), 'tether shard clipped strictly <= DEFENSE_LINE_Y (820)').toBeLessThanOrEqual(
          DEFENSE_LINE_Y + 1e-6,
        );
      }
    });

    it('3. [R13-4 · P2] preserves tether-snap arc/callout/SFX on same-tick periodic summon replenishment and suppresses celebratory 链结全破! when last escort breaches', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        arcChainFxPool: Array<{ active: boolean; fromX: number; fromY: number; toX: number; toY: number }>;
        sweepCalloutLabel: AuditMockText;
        sweepCalloutBossKind: string | null;
        sweepCalloutTimerMs: number;
      };
      const clangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');

      // Case A: Same-tick escort kill + periodic summon replenishment keeps activeTetherCount at 2 (2 -> 1 -> 2)
      const veil = makeVeilcasterAsher({
        id: 3120,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 2,
        shieldTetherReduction: 0.45,
        shieldTetherMaxLinks: 2,
      });
      const huskA = makeTetheredHusk(3121, veil.id, 170, 295);
      const huskB = makeTetheredHusk(3122, veil.id, 370, 295);
      const huskC = makeTetheredHusk(3123, veil.id, 180, 250);
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.ashers = [veil, huskA, huskB];
      internals.capturePreStepAsherSnapshots();

      // Same-tick: huskA killed, huskC spawned -> veil.activeTetherCount remains 2!
      veil.activeTetherCount = 2;
      s.sim.ashers = [veil, huskB, huskC];
      for (const b of internals.arcChainFxPool) b.active = false;
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1220,
          targetId: huskA.id,
          kind: huskA.kind,
          x: huskA.x,
          y: huskA.y,
          radius: huskA.radius,
          angle: -Math.PI / 2,
          overkillDamage: 4,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 12,
        },
      ]);
      expect(
        internals.arcChainFxPool.some((b) => b.active && Math.abs(b.toX - huskA.x) < 1),
        'same-tick summon replenishment still emits Boss->killed-escort snap arc',
      ).toBe(true);
      expect(clangSpy, 'same-tick summon replenishment still plays snap clang').toHaveBeenCalledTimes(1);
      expect(internals.sweepCalloutLabel.text).toBe('链结击破 · 余2链');

      // Case B: Last tethered escort breaches defense line -> suppresses celebratory '链结全破!' callout
      internals.sweepCalloutTimerMs = 0;
      internals.sweepCalloutBossKind = null;
      internals.sweepCalloutLabel.setVisible(false);
      internals.sweepCalloutLabel.setText('');
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, huskB];
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 0;
      s.sim.ashers = [veil];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 1225,
          targetId: huskB.id,
          damage: 14,
          remainingHp: 100,
          sourceX: huskB.x,
          sourceY: DEFENSE_LINE_Y,
          attackKind: 'breach',
        },
        {
          type: 'boss_ability',
          tick: 1225,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 0,
        } as SimEvent,
      ]);
      expect(
        internals.sweepCalloutLabel.visible,
        'escort defense-line breach must NOT celebrate with 链结全破! callout',
      ).toBe(false);
    });

    it('4. [R13-1 / Commit #74B] reflects Breachfang & Ironspine P3 explicit chargeInterrupt stagger-punish accurately in phase-change tactical subtitles', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
      };
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-breachfang', 1)).toBe(
        '蓄力冲锋：集火破招致僵直',
      );
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-breachfang', 3)).toBe(
        '终段高压冲锋：突进+31%·集火破招致僵直',
      );
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-ironspine', 3)).toBe(
        '蓄力冲锋：集火破招致僵直',
      );
    });
  });

  describe('Commit #32 — T15 Breachfang Vulnerable Stagger Countdown Arc & Top-Bar Drain', () => {
    it('1. renders molten-fang-clearing clockwise-shrinking stagger countdown arc normalized per phase (P1 54t / P3 48t), clipped inside highway, WCAG >= 3.1:1 & 6-level monotonic', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        renderWorld: (alpha: number) => void;
      };
      s.sim.tide = 15;
      s.sim.phase = 'combat';

      const sampleStaggerOuterGoldTris = (
        formIndex: 1 | 3,
        staggerTicks: number,
        flashEnabled: boolean,
        flashIntensity: number,
        x = 270,
        y = 320,
      ) => {
        const bf = makeBreachfangAsher({
          id: 3201,
          formIndex,
          x,
          y,
          shield: 0,
          maxShield: 108,
          chargeInterruptStaggerTicks: staggerTicks,
        });
        s.sim.ashers = [bf];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        s.worldGfx.clear();
        internals.renderWorld(1);
        expect(s.worldGfx.strokePathCount, '0 WebGL strokePath on Breachfang stagger arc').toBe(0);
        const goldHex = flashEnabled && flashIntensity > 0 ? 0xfbbf24 : 0xd99226;
        // Filter outer countdown arc triangles (radial distance from (x, y) > 66px, excluding inner r+5..r+22 fracture ticks)
        return s.worldGfx.ops.filter((o) => {
          if (o.op !== 'tri' || o.color !== goldHex) return false;
          const dist = Math.hypot((o.x ?? 0) - x, (o.y ?? 0) - y);
          return dist >= 66;
        });
      };

      // A. P1 (staggerSec=0.9s -> 54 ticks): golden outer arc triangle count shrinks strictly monotonically (54 > 27 > 6 > 0)
      const p1Full = sampleStaggerOuterGoldTris(1, 54, true, 1);
      const p1Half = sampleStaggerOuterGoldTris(1, 27, true, 1);
      const p1Low = sampleStaggerOuterGoldTris(1, 6, true, 1);
      expect(p1Full.length, 'P1 full 54t draws full 24-segment countdown arc (48 tris)').toBeGreaterThanOrEqual(44);
      expect(p1Half.length, 'P1 half 27t shrinks strictly below 54t').toBeLessThan(p1Full.length);
      expect(p1Low.length, 'P1 low 6t shrinks strictly below 27t').toBeLessThan(p1Half.length);
      expect(p1Low.length, 'P1 low 6t still visible (> 0 tris)').toBeGreaterThanOrEqual(6);

      // B. P3 (staggerSec=0.8s -> 48 ticks): 48t normalizes to full 100% arc just like P1 54t
      const p3Full = sampleStaggerOuterGoldTris(3, 48, true, 1);
      const p3Half = sampleStaggerOuterGoldTris(3, 24, true, 1);
      expect(p3Full.length, 'P3 full 48t normalizes to 100% arc (matching P1 54t)').toBe(p1Full.length);
      expect(p3Half.length, 'P3 half 24t normalizes to 50% arc (matching P1 27t)').toBe(p1Half.length);

      // C. Dark backing trough ring (0x0b0e14) at staggerArcR (~71px) present & highway-clipped near wall (x=96, y=770)
      const nearWallTris = sampleStaggerOuterGoldTris(1, 40, false, 0, 96, 770);
      expect(nearWallTris.length).toBeGreaterThan(0);
      const backingTroughTris = s.worldGfx.ops.filter((o) => {
        if (o.op !== 'tri' || o.color !== 0x0b0e14) return false;
        const dist = Math.hypot((o.x ?? 0) - 96, (o.y ?? 0) - 770);
        return dist >= 65;
      });
      expect(backingTroughTris.length, 'dark backing trough ring rendered at staggerArcR').toBeGreaterThanOrEqual(10);
      for (const t of [...nearWallTris, ...backingTroughTris]) {
        expect(Math.min(t.x ?? 999, t.x1 ?? 999, t.x2 ?? 999)).toBeGreaterThanOrEqual(50 - 1e-6);
        expect(Math.max(t.x ?? 0, t.x1 ?? 0, t.x2 ?? 0)).toBeLessThanOrEqual(490 + 1e-6);
        expect(Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999)).toBeGreaterThanOrEqual(74 - 1e-6);
        expect(Math.max(t.y ?? 0, t.y1 ?? 0, t.y2 ?? 0)).toBeLessThanOrEqual(820 + 1e-6);
      }

      // D. 6-level [B] Flash monotonicity & WCAG >= 3.1:1 over #333845 lane dashes
      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.1 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ];
      let prevLum = -1;
      for (const lv of levels) {
        const tris = sampleStaggerOuterGoldTris(1, 42, lv.flashEnabled, lv.flashIntensity);
        expect(tris.length).toBeGreaterThan(0);
        const tri = tris[0]!;
        const cr = blendedContrastRatio(tri.color ?? 0, tri.alpha ?? 1, 0x333845);
        const lum = relativeLuminance(blendOverBg(tri.color ?? 0, tri.alpha ?? 1, 0x333845));
        expect(cr, `stagger arc CR >= 3.1:1 vs #333845 at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(3.1);
        expect(lum, `stagger arc monotonic lum at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(prevLum - 1e-6);
        prevLum = lum;
      }
    });

    it('2. renders zero-GC 3px stagger countdown drain bar inside top Boss HP trough while preserving canonical [破招僵直] text', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        renderHud: () => void;
      };
      const bf = makeBreachfangAsher({
        id: 3202,
        formIndex: 1,
        x: 270,
        y: 300,
        hp: 540,
        maxHp: 600,
        shield: 0,
        maxShield: 0,
        chargeInterruptStaggerTicks: 54,
      });
      s.sim.tide = 15;
      s.sim.phase = 'combat';
      s.sim.ashers = [bf];

      const sampleTopStaggerBar = (ticks: number, flashEnabled: boolean, flashIntensity: number) => {
        bf.chargeInterruptStaggerTicks = ticks;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        internals.updateVisualEffects(16, 16, 0);
        s.hudGfx.clear();
        internals.renderHud();
        expect(s.hudGfx.strokePathCount).toBe(0);
        const goldHex = flashEnabled && flashIntensity > 0 ? 0xfbbf24 : 0xd99226;
        return s.hudGfx.ops.find(
          (o) =>
            o.op === 'rect' &&
            o.color === goldHex &&
            o.h === 3 &&
            (o.y ?? 0) >= 88 &&
            (o.y ?? 0) <= 104 &&
            (o.w ?? 0) >= 2,
        );
      };

      const fullBar = sampleTopStaggerBar(54, false, 0);
      expect(fullBar, 'top Boss HP bar draws 3px golden stagger drain bar at 54t').toBeDefined();
      expect(s.bossBarHpLabel.text, 'preserves canonical [破招僵直] text unchanged').toBe('540 / 600  [破招僵直]');

      const halfBar = sampleTopStaggerBar(27, false, 0);
      expect(halfBar, 'top Boss HP bar draws 3px golden stagger drain bar at 27t').toBeDefined();
      expect(halfBar!.w ?? 0, '27t stagger bar width is half of 54t width').toBeCloseTo((fullBar!.w ?? 0) * 0.5, 1);

      const zeroBar = sampleTopStaggerBar(0, false, 0);
      expect(zeroBar, 'stagger bar disappears cleanly once stagger ticks reach 0').toBeUndefined();
      expect(s.bossBarHpLabel.text).toBe('540 / 600');
    });
  });

  describe('Commit #33 — R14 Audit Fixes ([R14-1..R14-4])', () => {
    it('1. [R14-1 · P0] backs top Boss HP bar 3px stagger strip with a full-width dark sub-track (CR >= 5.0:1) and carves phase notches on top of it', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        renderHud: () => void;
      };
      s.sim.tide = 15;
      s.sim.phase = 'combat';

      for (const formIndex of [1, 2, 3] as const) {
        for (const flashOn of [false, true] as const) {
          const bf = makeBreachfangAsher({
            id: 3301,
            formIndex,
            x: 270,
            y: 300,
            hp: 420,
            maxHp: 600,
            shield: 0,
            maxShield: 0,
            chargeInterruptStaggerTicks: formIndex === 3 ? 36 : 40,
          });
          s.sim.ashers = [bf];
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
          };
          internals.updateVisualEffects(16, 16, 0);
          s.hudGfx.clear();
          internals.renderHud();
          expect(s.hudGfx.strokePathCount).toBe(0);

          const goldHex = flashOn ? 0xfbbf24 : 0xd99226;
          const staggerIdx = s.hudGfx.ops.findIndex(
            (o) =>
              o.op === 'rect' &&
              o.color === goldHex &&
              o.h === 3 &&
              (o.y ?? 0) >= 88 &&
              (o.y ?? 0) <= 104 &&
              (o.w ?? 0) >= 2,
          );
          expect(staggerIdx, `F${formIndex} flash=${flashOn}: stagger strip drawn`).toBeGreaterThanOrEqual(0);
          const staggerOp = s.hudGfx.ops[staggerIdx]!;

          // Full-width dark sub-track (0x0b0e14, h=4, y = staggerOp.y - 1) MUST be drawn directly BEFORE the 3px golden strip
          const subTrackIdx = s.hudGfx.ops.findIndex(
            (o, idx) =>
              idx < staggerIdx &&
              o.op === 'rect' &&
              o.color === 0x0b0e14 &&
              o.h === 4 &&
              o.y === (staggerOp.y ?? 0) - 1 &&
              (o.w ?? 0) >= 350,
          );
          expect(
            subTrackIdx,
            `F${formIndex} flash=${flashOn}: opaque 0x0b0e14 dark sub-track precedes 3px stagger strip`,
          ).toBeGreaterThanOrEqual(0);
          const subTrackOp = s.hudGfx.ops[subTrackIdx]!;
          const crVsSubTrack = blendedContrastRatio(
            staggerOp.color ?? 0,
            staggerOp.alpha ?? 1,
            subTrackOp.color ?? 0x0b0e14,
          );
          expect(
            crVsSubTrack,
            `F${formIndex} flash=${flashOn}: stagger strip CR vs 0x0b0e14 sub-track >= 5.0:1`,
          ).toBeGreaterThanOrEqual(5.0);

          // Carved phase notches (0x06080c, h = bh + 4 = 16) MUST be drawn AFTER the stagger strip so they cleanly carve across it
          const notchIndices = s.hudGfx.ops
            .map((o, idx) => ({ o, idx }))
            .filter(({ o }) => o.op === 'rect' && o.color === 0x06080c && o.h === 16 && o.w === 3)
            .map(({ idx }) => idx);
          expect(notchIndices.length, `F${formIndex}: 2 carved phase notches (65%/30%) present`).toBe(2);
          for (const nIdx of notchIndices) {
            expect(
              nIdx,
              `F${formIndex} flash=${flashOn}: carved phase notch (${nIdx}) drawn AFTER stagger strip (${staggerIdx})`,
            ).toBeGreaterThan(staggerIdx);
          }
        }
      }
    });

    it('2. [R14-2 · P1] clips Breachfang stagger arc strictly below top Boss HP bar (y >= 110), anchors countdown around 6 oclock, and clears r+7 shield arc with fracture ticks', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        renderWorld: (alpha: number) => void;
      };
      s.sim.tide = 15;
      s.sim.phase = 'combat';

      const renderAtTopPushback = (staggerTicks: number) => {
        const bf = makeBreachfangAsher({
          id: 3302,
          formIndex: 1,
          x: 270,
          y: 157, // exact pushback floor: 108 + 49
          radius: 49, // real Breachfang world radius
          shield: 60,
          maxShield: 108,
          chargeInterruptStaggerTicks: staggerTicks,
        });
        s.sim.ashers = [bf];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.worldGfx.clear();
        internals.renderWorld(1);
        expect(s.worldGfx.strokePathCount).toBe(0);
        return s.worldGfx.ops.filter((o) => o.op === 'tri');
      };

      // A. At full stagger (54t) pushed back to y=157, ZERO outer stagger trough/arc/tick triangles may intrude behind Top Boss HP Bar (y < 110)
      const fullTris = renderAtTopPushback(54);
      const outerStaggerTris = fullTris.filter((t) => {
        if (t.color !== 0x0b0e14 && t.color !== 0xfbbf24 && t.color !== 0x7dd3fc) return false;
        const d0 = Math.hypot((t.x ?? 0) - 270, (t.y ?? 0) - 157);
        const d1 = Math.hypot((t.x1 ?? 0) - 270, (t.y1 ?? 0) - 157);
        const d2 = Math.hypot((t.x2 ?? 0) - 270, (t.y2 ?? 0) - 157);
        return Math.max(d0, d1, d2) >= 59; // outside body & shield arc
      });
      expect(outerStaggerTris.length).toBeGreaterThan(20);
      for (const t of outerStaggerTris) {
        const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
        expect(minY, 'every stagger arc/trough/tick vertex must stay >= 110 below Top Boss HP Bar').toBeGreaterThanOrEqual(
          110 - 1e-6,
        );
      }

      // B. At 15% remaining stagger (8/54t), the golden countdown arc is anchored symmetrically around 6 oclock (y > cy + 50), 100% unobstructed!
      const lowTris = renderAtTopPushback(8);
      const lowGoldArcTris = lowTris.filter((t) => {
        if (t.color !== 0xfbbf24) return false;
        const d = Math.hypot((t.x ?? 0) - 270, (t.y ?? 0) - 157);
        return d >= 72; // outer staggerArcR (~78px)
      });
      expect(lowGoldArcTris.length, '15% stagger arc visible at outer staggerArcR').toBeGreaterThanOrEqual(6);
      for (const t of lowGoldArcTris) {
        const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
        expect(minY, '15% remaining countdown arc anchored at 6 oclock (facing player, y > cy + 50)').toBeGreaterThan(
          157 + 50,
        );
      }

      // C. All 4 diagonal golden fracture ticks clear the r+7 Boss shield arc (outer rim r+8.6 = 57.6px)
      const midTris = renderAtTopPushback(27);
      const midBf = makeBreachfangAsher({
        id: 3303,
        formIndex: 1,
        x: 270,
        y: 360,
        radius: 49,
        shield: 60,
        maxShield: 108,
        chargeInterruptStaggerTicks: 27,
      });
      s.sim.ashers = [midBf];
      s.worldGfx.clear();
      internals.renderWorld(1);
      const tickGoldTris = s.worldGfx.ops.filter((t) => {
        if (t.op !== 'tri' || t.color !== 0xfbbf24) return false;
        const maxD = Math.max(
          Math.hypot((t.x ?? 0) - 270, (t.y ?? 0) - 360),
          Math.hypot((t.x1 ?? 0) - 270, (t.y1 ?? 0) - 360),
          Math.hypot((t.x2 ?? 0) - 270, (t.y2 ?? 0) - 360),
        );
        const minD = Math.min(
          Math.hypot((t.x ?? 0) - 270, (t.y ?? 0) - 360),
          Math.hypot((t.x1 ?? 0) - 270, (t.y1 ?? 0) - 360),
          Math.hypot((t.x2 ?? 0) - 270, (t.y2 ?? 0) - 360),
        );
        // Select diagonal fracture ticks between shield rim (50px) and outer countdown trough (74px)
        return maxD < 73 && minD > 50;
      });
      expect(tickGoldTris.length, '4 diagonal fracture ticks rendered (8 tris)').toBe(8);
      for (const t of tickGoldTris) {
        const minD = Math.min(
          Math.hypot((t.x ?? 0) - 270, (t.y ?? 0) - 360),
          Math.hypot((t.x1 ?? 0) - 270, (t.y1 ?? 0) - 360),
          Math.hypot((t.x2 ?? 0) - 270, (t.y2 ?? 0) - 360),
        );
        expect(minD, 'fracture tick inner edge clears r+7 shield arc outer rim (49+8.6=57.6px)').toBeGreaterThanOrEqual(
          59,
        );
      }
      expect(midTris.length).toBeGreaterThan(0);
    });

    it('3. [R14-3 · P1] stamps exact sim-authored inLaw3Hot on same-tick multi-shot threshold crossing AND inherits it onto ricochet children', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        update: (time: number, delta: number) => void;
        hitstopController: { reset: () => void };
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
        pointerDown: boolean;
        aimWorldX: number;
        aimWorldY: number;
      };
      const crownL3 = makeAshencrownAsher({ id: 3310, formIndex: 3, x: 270, y: 260, entranceComplete: true });
      crownL3.hp = 2200;
      crownL3.maxHp = 2200;
      crownL3.shield = 0;
      crownL3.maxShield = 0;
      crownL3.summonCooldownTicks = 999;
      crownL3.pressureCooldownTicks = 999;
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.tideState.tideTick = 300;
      s.sim.tideState.pendingSpawns = [];
      s.sim.ashers = [crownL3];
      s.sim.projectiles = [];

      // Case A: Turret starts at 47% heat (< 50%), high fireRate allows 2 shots in 1 tick:
      // shot #1 fires at 47% (cold, raises heat > 50%), shot #2 fires in the SAME tick at >= 50% (HOT +35%!)
      s.sim.turret.spec = {
        ...s.sim.turret.spec,
        critChance: 0,
        fireRate: 120, // 2 shots per 1/60s tick
        heatPerShot: 5,
        maxHeat: 100,
        coolRate: 0,
        projectileCount: 1,
        projectileSpeed: 600,
        spreadRad: 0,
        heatSpreadRad: 0,
        delivery: 'rapid_stream',
      };
      s.sim.turret.heat = 47;
      s.sim.turret.overheated = false;
      s.sim.turret.throttleTier = 2;
      s.sim.turret.fireCooldown = 0.001; // 0.001 - 1/60 = -0.01567s -> fires 2 shots at 120/s (0.00833s each) in 1 tick!
      internals.pointerDown = true;
      internals.aimWorldX = 270;
      internals.aimWorldY = 260;
      internals.hitstopController.reset();
      internals.update(16, 17);

      expect(s.sim.projectiles.length, 'Case A precondition: >= 2 shots fired in same tick').toBeGreaterThanOrEqual(2);
      const [shot1, shot2] = s.sim.projectiles;
      expect(shot1!.inLaw3Hot, 'shot #1 fired below 50% heat has inLaw3Hot === false').toBe(false);
      expect(shot2!.inLaw3Hot, 'shot #2 fired in same tick after crossing 50% has inLaw3Hot === true').toBe(true);
      expect(shot2!.baseDamage, 'shot #2 actually received +35% Law 3 damage bonus').toBeGreaterThan(
        shot1!.baseDamage * 1.25,
      );
      // Verify hashSimState sensitivity for inLaw3Hot while preserving legacy undefined === false parity
      const hHot = hashSimState(s.sim);
      shot2!.inLaw3Hot = false;
      const hFalse = hashSimState(s.sim);
      delete shot2!.inLaw3Hot;
      const hUndef = hashSimState(s.sim);
      expect(hHot, 'hashSimState diverges when projectile.inLaw3Hot === true').not.toBe(hFalse);
      expect(hUndef, 'hashSimState treats undefined === false for legacy golden hash compatibility').toBe(hFalse);
      shot2!.inLaw3Hot = true;

      // Deliver ONLY shot2 to Ashencrown after turret cools to 10% -> MUST emit 0xdcb93a Law 3 ring!
      shot2!.x = crownL3.x;
      shot2!.y = crownL3.y + crownL3.radius * 0.5;
      shot2!.prevX = crownL3.x;
      shot2!.prevY = crownL3.y + crownL3.radius * 0.5 + 10;
      shot2!.vx = 0;
      shot2!.vy = -600;
      s.sim.projectiles = [shot2!];
      s.sim.turret.heat = 10;
      s.sim.turret.fireCooldown = 99;
      for (const r of internals.impactRings) r.active = false;
      internals.hitstopController.reset();
      internals.update(34, 17);
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'same-tick threshold-crossing shot #2 emits 0xdcb93a Law 3 golden ring on Boss hit',
      ).toBe(true);

      // Case B: Hot projectile hits an escort husk and spawns a ricochet child onto Ashencrown -> child inherits inLaw3Hot === true & emits 0xdcb93a ring!
      const husk: Asher = {
        id: 3311,
        kind: 'ash-husk',
        name: '余灰躯壳',
        archetype: 'crawler',
        x: 270,
        y: 360,
        vx: 0,
        vy: 0,
        speed: 0,
        radius: 16,
        hp: 400,
        maxHp: 400,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        contactDamage: 5,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      };
      s.sim.ashers = [crownL3, husk];
      s.sim.cardMods.ricochetBounces = 1;
      s.sim.cardMods.ricochetSearchRadius = 260;
      s.sim.cardMods.ricochetBouncedDamageMult = 0.85;
      const parentHotProj: Projectile = {
        id: 9331,
        weaponId: s.sim.turret.spec.id,
        x: husk.x,
        y: husk.y + 4,
        prevX: husk.x,
        prevY: husk.y + 20,
        vx: 0,
        vy: -900,
        radius: 8,
        damage: 40,
        baseDamage: 40,
        isCrit: false,
        inRedline: false,
        inLaw3Hot: true,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 1,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 3,
        delivery: 'rapid_stream',
      };
      s.sim.projectiles = [parentHotProj];
      s.sim.turret.heat = 0;
      s.sim.turret.fireCooldown = 99;
      for (const r of internals.impactRings) r.active = false;
      internals.hitstopController.reset();
      internals.update(51, 17);

      const ricochetChild = s.sim.projectiles.find((p) => p.bouncedCount >= 1);
      expect(ricochetChild, 'Case B precondition: hot projectile spawned ricochet child').toBeDefined();
      expect(ricochetChild!.inLaw3Hot, 'ricochet child inherits inLaw3Hot === true from hot parent').toBe(true);

      // Deliver ricochet child into Ashencrown while turret is at 0% heat
      ricochetChild!.x = crownL3.x;
      ricochetChild!.y = crownL3.y + crownL3.radius * 0.5;
      ricochetChild!.prevX = crownL3.x;
      ricochetChild!.prevY = crownL3.y + crownL3.radius * 0.5 + 10;
      ricochetChild!.vx = 0;
      ricochetChild!.vy = -900;
      s.sim.turret.heat = 0;
      s.sim.turret.fireCooldown = 99;
      for (const r of internals.impactRings) r.active = false;
      internals.hitstopController.reset();
      internals.update(68, 17);
      expect(
        internals.impactRings.some((r) => r.active && r.color === 0xdcb93a),
        'ricochet child from Law 3 hot shot emits 0xdcb93a Law 3 golden ring on Boss hit',
      ).toBe(true);
    });

    it('4. [R14-4 · P1] does not rebuild the 166-entry asherById Map when bullets increment sim.nextEntityId, while still rebuilding immediately on Asher spawn/death', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        syncAsherByIdIndex: () => void;
        ensureAsherByIdIndex: () => void;
        findAsherById: (id: number) => Asher | null;
      };
      const horde: Asher[] = Array.from({ length: 166 }, (_, i) => ({
        id: 5000 + i,
        kind: 'ash-husk',
        name: '余灰躯壳',
        archetype: 'crawler',
        x: 100 + (i % 10) * 34,
        y: 160 + Math.floor(i / 10) * 26,
        vx: 0,
        vy: 15,
        speed: 15,
        radius: 12,
        hp: 80,
        maxHp: 80,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        contactDamage: 5,
        reward: 5,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
      }));
      s.sim.ashers = horde;
      internals.ensureAsherByIdIndex(); // initial warm build
      expect(internals.findAsherById(5000)?.id).toBe(5000);
      expect(internals.findAsherById(5165)?.id).toBe(5165);

      const syncSpy = vi.spyOn(internals, 'syncAsherByIdIndex');
      // Simulate 20 projectile fires / ricochets incrementing sim.nextEntityId without mutating sim.ashers
      for (let shot = 0; shot < 20; shot += 1) {
        s.sim.nextEntityId += 1;
        internals.ensureAsherByIdIndex();
        expect(internals.findAsherById(5080)?.id).toBe(5080);
      }
      expect(
        syncSpy,
        '20 bullet spawns (nextEntityId increments) must cause 0 asherById Map rebuilds',
      ).toHaveBeenCalledTimes(0);

      // Spawning a new Asher into sim.ashers MUST immediately rebuild the index
      const spawned: Asher = { ...horde[0]!, id: 9999 };
      horde.push(spawned);
      s.sim.nextEntityId += 1;
      expect(internals.findAsherById(9999)?.id).toBe(9999);
      expect(syncSpy).toHaveBeenCalledTimes(1);

      // Same-tick kill + spawn (net length unchanged) MUST also rebuild via kills + lastId
      horde.shift();
      horde.push({ ...horde[0]!, id: 10000 });
      s.sim.kills += 1;
      expect(internals.findAsherById(10000)?.id).toBe(10000);
      expect(internals.findAsherById(5000)).toBeNull();
      expect(syncSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('Commit #34 — Cross-Team Audit Clues ([R40-X2, R40-X1/D4, R40-X3, R40-D5, R39-D5, R39-D6])', () => {
    it('1. [R40-X2 · P0] gates Veilcaster tether-snap bright arcs with shared 340ms arcChainBrightCooldownMs (<= 2.94Hz anti-strobe)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        arcChainFxPool: Array<{ active: boolean; bright: boolean; toX: number }>;
        arcChainBrightCooldownMs: number;
        capturePreStepAsherSnapshots: () => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
      };
      const veil = makeVeilcasterAsher({
        id: 3401,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 2,
        shieldTetherReduction: 0.45,
      });
      const huskA = makeTetheredHusk(3402, veil.id, 180, 340);
      const huskB = makeTetheredHusk(3403, veil.id, 360, 340);
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.tick = 1400;
      s.sim.ashers = [veil, huskA, huskB];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      internals.arcChainBrightCooldownMs = 0;

      // Snap #1 at tick 1400: arms 340ms bright cooldown & spawns bright arc
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, huskB];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1400,
          targetId: huskA.id,
          kind: huskA.kind,
          x: huskA.x,
          y: huskA.y,
          radius: huskA.radius,
          angle: -Math.PI / 2,
          overkillDamage: 2,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
      ]);
      const arc1 = internals.arcChainFxPool.find((b) => b.active && Math.abs(b.toX - huskA.x) < 1);
      expect(arc1, 'first tether-snap arc spawned').toBeDefined();
      expect(arc1!.bright, 'first tether-snap arc allowed bright when cooldown is 0').toBe(true);
      expect(
        internals.arcChainBrightCooldownMs,
        'first tether-snap arms shared 340ms bright-arc anti-strobe cooldown',
      ).toBeGreaterThanOrEqual(340);

      // Snap #2 staggered 100ms later (tick 1406, cooldown still 240ms > 0) MUST NOT emit a second bright strobe arc
      internals.updateVisualEffects(100, 100, 0);
      s.sim.tick = 1406;
      for (const b of internals.arcChainFxPool) b.active = false;
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 0;
      s.sim.ashers = [veil];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1406,
          targetId: huskB.id,
          kind: huskB.kind,
          x: huskB.x,
          y: huskB.y,
          radius: huskB.radius,
          angle: -Math.PI / 2,
          overkillDamage: 2,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
      ]);
      const arc2 = internals.arcChainFxPool.find((b) => b.active && Math.abs(b.toX - huskB.x) < 1);
      expect(arc2, 'second staggered tether-snap arc spawned').toBeDefined();
      expect(arc2!.bright, 'second tether-snap within 340ms cooldown MUST suppress bright flash').toBe(false);
    });

    it('2. [R40-X1 / R40-D4 · P1] flushes Veilcaster partial tether-snap micro-shake (1.6px) into recordFrameShake on the same tick', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        recordFrameShake: (mag: number, angle: number, durationMs: number, fromBossDeath: boolean) => void;
      };
      const veil = makeVeilcasterAsher({
        id: 3410,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 2,
        shieldTetherReduction: 0.45,
      });
      const huskA = makeTetheredHusk(3411, veil.id, 180, 340);
      const huskB = makeTetheredHusk(3412, veil.id, 360, 340);
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.ashers = [veil, huskA, huskB];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true };

      const shakeSpy = vi.spyOn(internals, 'recordFrameShake');
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, huskB];
      // 2-kill tick (tethered escort + nearby grunt) buffers into 55ms KillClusterer window (0 immediate kill shake),
      // so tether-snap considerCustomShake(1.6, PI/2, 90) MUST flush into recordFrameShake on the same tick!
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1410,
          targetId: huskA.id,
          kind: huskA.kind,
          x: huskA.x,
          y: huskA.y,
          radius: huskA.radius,
          angle: -Math.PI / 2,
          overkillDamage: 1,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
        {
          type: 'kill',
          tick: 1410,
          targetId: 3419,
          kind: 'ash-dragger',
          x: huskA.x + 24,
          y: huskA.y + 8,
          radius: 12,
          angle: -Math.PI / 2,
          overkillDamage: 1,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 5,
        },
      ]);
      const snapShakeCalls = shakeSpy.mock.calls.filter(
        ([mag, angle, dur]) =>
          Math.abs(mag - 1.6) < 0.05 && Math.abs(angle - Math.PI / 2) < 0.05 && dur === 90,
      );
      expect(
        snapShakeCalls.length,
        'partial tether-snap micro-shake (1.6px, PI/2, 90ms) MUST reach recordFrameShake before tick flush',
      ).toBe(1);
    });

    it('3. [R40-X3 · P2] emits ONLY the solar-gold Law 3 impact ring (not stacked orange redline + golden double ring) when hitting T20 Ashencrown P3 in native redline', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
      };
      const crownL3 = makeAshencrownAsher({ id: 3420, formIndex: 3, x: 270, y: 260, entranceComplete: true });
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.ashers = [crownL3];
      s.sim.turret.heat = 82;
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.overheated = false;
      for (const r of internals.impactRings) r.active = false;

      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 1420,
          targetId: crownL3.id,
          x: crownL3.x,
          y: crownL3.y,
          damage: 55,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 55,
          armorMitigated: 0,
          hardness: 0.4,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 80,
        },
      ]);
      const activeAtBoss = internals.impactRings.filter(
        (r) => r.active && Math.abs(r.x - crownL3.x) < 1 && Math.abs(r.y - crownL3.y) < 1,
      );
      expect(activeAtBoss.some((r) => r.color === 0xdcb93a), 'Law 3 golden ring emitted').toBe(true);
      expect(
        activeAtBoss.some((r) => r.color === 0xff6b2b),
        'ordinary orange redline ring MUST NOT double-stack on same pixel as Law 3 golden ring',
      ).toBe(false);
    });

    it('4. [R40-D5 · P2] suppresses celebratory 链结全破! callout when #14 Aegis shield absorbs last tethered escort breach without emitting turret_hit(breach)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        sweepCalloutLabel: AuditMockText;
        sweepCalloutTimerMs: number;
        sweepCalloutBossKind: string | null;
      };
      const veil = makeVeilcasterAsher({
        id: 3430,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 1,
        shieldTetherReduction: 0.45,
      });
      const huskAegis = makeTetheredHusk(3431, veil.id, 270, DEFENSE_LINE_Y - 2);
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.ashers = [veil, huskAegis];
      internals.sweepCalloutTimerMs = 0;
      internals.sweepCalloutBossKind = null;
      internals.sweepCalloutLabel.setVisible(false);
      internals.sweepCalloutLabel.setText('');

      internals.capturePreStepAsherSnapshots();
      // Escort vanished via #14 Aegis breach absorption: removed from sim.ashers, NO kill event, NO turret_hit(breach)
      veil.activeTetherCount = 0;
      s.sim.ashers = [veil];
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1430,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 0,
        } as SimEvent,
      ]);
      expect(
        internals.sweepCalloutLabel.visible,
        'Aegis-absorbed tethered escort breach (no kill event) must NOT show celebratory 链结全破!',
      ).toBe(false);
    });

    it('5. [R39-D5 · P2] expands 2-line phase banner plate to 54px with titleY=bannerY-1 so 20px bold+4px stroke title clears top gold trim without clipping', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossPhaseSubLabel: AuditMockText;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
        renderHud: () => void;
        getBannerCenterY: () => number;
        getBannerPlateBottomY: () => number;
      };
      const crown = makeAshencrownAsher({ id: 3440, formIndex: 2, x: 270, y: 260, entranceComplete: true });
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.ashers = [crown];
      internals.updateVisualEffects(16, 16, 0);
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 1440,
          targetId: crown.id,
          kind: crown.kind,
          name: crown.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '二律·灰潮沸腾',
        } as SimEvent,
      ]);
      s.hudGfx.clear();
      internals.renderHud();

      const bannerY = internals.getBannerCenterY();
      const plateY = bannerY - 17;
      const plateRect = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.color === 0x0c0e13 && (o.w ?? 0) >= 240 && o.y === plateY,
      );
      expect(plateRect, 'dark 2-line banner plate drawn at pinned plateY = bannerY - 17').toBeDefined();
      expect(plateRect!.h, '2-line phase banner plateH expanded to 54px').toBe(54);
      expect(internals.getBannerPlateBottomY()).toBe(bannerY + 37);
      // 20px bold + 4px stroke => ~12px half-height; titleY - plateY must be >= 15px to clear 1.5px top gold trim!
      expect(s.bannerLabel.y - plateY, 'title center clears top gold trim by >= 15px').toBeGreaterThanOrEqual(15);
      // Bottom subtitle center leaves >= 12px to plate bottom (plateY + 54)
      expect(plateY + 54 - internals.bossPhaseSubLabel.y, 'subtitle clears bottom trim by >= 12px').toBeGreaterThanOrEqual(
        12,
      );
    });

    it('6. [R39-D6 · P2] skips out-of-bounds blastBands front line in non-WebGL Canvas2D fallback instead of clamping onto highway border', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        blastBands: Array<{
          active: boolean;
          startY: number;
          endY: number;
          leftX: number;
          rightX: number;
          elapsedMs: number;
          lifeMs: number;
        }>;
        renderWorld: (alpha: number) => void;
      };
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [];
      // Force non-WebGL fallback by removing fillTriangle on fxGfx
      (s.fxGfx as unknown as { fillTriangle?: unknown }).fillTriangle = undefined;

      for (const flashEnabled of [true, false] as const) {
        for (const b of internals.blastBands) b.active = false;
        const band = internals.blastBands[0]!;
        band.active = true;
        band.startY = 820;
        band.endY = 40; // out of bounds above TOP_ENGAGE_Y (74)
        band.leftX = ROAD_LEFT;
        band.rightX = ROAD_RIGHT;
        band.lifeMs = 340;
        band.elapsedMs = 300; // frontY = 40 < TOP_ENGAGE_Y (74)
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled,
          flashIntensity: flashEnabled ? 1 : 0,
        };
        s.fxGfx.clear();
        internals.renderWorld(1);
        const bandFrontColor = flashEnabled ? 0xfff7ed : 0xf59e0b;
        const clampedFrontStrokes = s.fxGfx.ops.filter(
          (o) => o.op === 'strokePath' && o.color === bandFrontColor,
        );
        expect(
          clampedFrontStrokes.length,
          `flash=${flashEnabled}: out-of-bounds frontY=40 must NOT clamp-stroke along TOP_ENGAGE_Y border`,
        ).toBe(0);
        expect(
          s.fxGfx.pathYs.some((y) => Math.abs(y - TOP_ENGAGE_Y) < 1e-3),
          `flash=${flashEnabled}: no clamped front line path at TOP_ENGAGE_Y (74)`,
        ).toBe(false);
      }
    });
  });

  describe('Commit #36 — Boss Counterplay Payoff (Barrage Shield Backfire & Disciplined Heat-Flare Relief)', () => {
    it('1. upgrades ranged_barrage interrupt with shield drop to 齐射反噬! + shatter ring/8 shards + shield clang (WCAG >= 3.0:1, 6-level monotonic, 0 strokePath) while preserving 齐射打断!/冲锋打断! controls', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        renderWorld: (alpha: number) => void;
        sweepCalloutLabel: AuditMockText;
        impactRings: Array<{ active: boolean; x: number; y: number; endRadius: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; kind: string; color: number; clipToHighway?: boolean }>;
        soundEngine: {
          playBossAbility: (ability: string, phase: string) => void;
          playShieldBlockClang: () => void;
        };
      };

      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.1 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ];

      let prevShardLum = -1;
      for (const lv of levels) {
        const crown = makeAshencrownAsher({
          id: 3601,
          formIndex: 2,
          x: 270,
          y: 440,
          shield: 720,
          maxShield: 720,
          entranceComplete: true,
        });
        crown.telegraphKind = 'ranged_barrage';
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.ashers = [crown];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lv };
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;
        const clangSpy = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');

        internals.capturePreStepAsherSnapshots();
        // Simulate Commit #35 barrage interrupt 30% shield backfire dropping shield 720 -> 124
        crown.shield = 124;
        crown.telegraphKind = null;
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 1600,
            targetId: crown.id,
            kind: crown.kind,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: crown.x,
            y: crown.y,
            value: 0,
            backfireShieldDamage: 216,
          } as SimEvent,
        ]);

        expect(internals.sweepCalloutLabel.text, `fi=${lv.flashIntensity}: upgrades callout to 齐射反噬!`).toBe(
          '齐射反噬!',
        );
        expect(clangSpy, `fi=${lv.flashIntensity}: layers shield shatter clang SFX`).toHaveBeenCalledTimes(1);
        clangSpy.mockRestore();

        // Extra wide cyan shield-shatter ring (endRadius > 110 vs standard 96)
        const shatterRing = internals.impactRings.find(
          (r) => r.active && r.endRadius > 110 && (r.color === 0x7dd3fc || r.color === 0x5ea3cc),
        );
        expect(shatterRing, `fi=${lv.flashIntensity}: emits wide cyan shield-shatter outer ring`).toBeDefined();

        // 8 radial highway-clipped shatter shards
        const shards = internals.particles.filter((p) => p.active && p.kind === 'shard');
        expect(shards.length, `fi=${lv.flashIntensity}: emits 8 radial backfire shatter shards`).toBe(8);
        for (const sh of shards) {
          expect(sh.clipToHighway).toBe(true);
        }

        // Render shards & verify 0 strokePath, WCAG >= 3.0:1 vs #25282f, and 6-level monotonicity
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) {
          if (p.kind !== 'shard') p.active = false;
        }
        s.fxGfx.clear();
        internals.renderWorld(1);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const shardTris = s.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.y !== undefined && Math.abs(o.y - 440) <= 60,
        );
        expect(shardTris.length).toBe(16); // 8 quad shards = 16 tris
        let minLum = Number.POSITIVE_INFINITY;
        for (const tri of shardTris) {
          const cr = blendedContrastRatio(tri.color ?? 0, tri.alpha ?? 1, BOSS_ASPHALT_HEX);
          expect(cr, `shard CR >= 3.0:1 at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(3.0);
          const lum = relativeLuminance(blendOverBg(tri.color ?? 0, tri.alpha ?? 1, BOSS_ASPHALT_HEX));
          if (lum < minLum) minLum = lum;
        }
        expect(minLum, `shard luminance monotonic at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(
          prevShardLum - 1e-6,
        );
        prevShardLum = minLum;
      }

      // Control A: Unshielded ranged_barrage interrupt (shield 0 -> 0) preserves canonical 齐射打断! & 0 shatter shards/clang
      const crownUnshielded = makeAshencrownAsher({
        id: 3602,
        formIndex: 2,
        x: 270,
        y: 440,
        shield: 0,
        maxShield: 720,
        entranceComplete: true,
      });
      crownUnshielded.telegraphKind = 'ranged_barrage';
      s.sim.ashers = [crownUnshielded];
      for (const p of internals.particles) p.active = false;
      const ctrlClangA = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
      internals.capturePreStepAsherSnapshots();
      crownUnshielded.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1605,
          targetId: crownUnshielded.id,
          kind: crownUnshielded.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: crownUnshielded.x,
          y: crownUnshielded.y,
          value: 0,
        } as SimEvent,
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('齐射打断!');
      expect(ctrlClangA).toHaveBeenCalledTimes(0);
      expect(internals.particles.filter((p) => p.active && p.kind === 'shard').length).toBe(0);
      ctrlClangA.mockRestore();

      // Control B: Shielded lunge_surge interrupt (Breachfang) preserves 冲锋打断! & 0 shield clang
      const bf = makeBreachfangAsher({
        id: 3603,
        formIndex: 1,
        x: 270,
        y: 360,
        shield: 100,
        maxShield: 108,
      });
      bf.telegraphKind = 'lunge_surge';
      s.sim.tide = 15;
      s.sim.ashers = [bf];
      for (const p of internals.particles) p.active = false;
      const ctrlClangB = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
      internals.capturePreStepAsherSnapshots();
      bf.shield = 20;
      bf.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1610,
          targetId: bf.id,
          kind: bf.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bf.x,
          y: bf.y,
          value: 0,
        } as SimEvent,
      ]);
      expect(internals.sweepCalloutLabel.text).toBe('冲锋打断!');
      expect(ctrlClangB).toHaveBeenCalledTimes(0);
      ctrlClangB.mockRestore();
    });

    it('2. rewards disciplined non-overheated heat_flare defense on T5 Ironspine with cool-cyan turret relief ring, 6 upward vent sparks (WCAG >= 3.0:1, 6-level monotonic), and playHeatVent(false), keeping crimson penalty on overheat', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        renderWorld: (alpha: number) => void;
        sweepCalloutLabel: AuditMockText;
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; vy: number; kind: string; color: number }>;
        soundEngine: {
          playHeatVent: (overheated?: boolean) => void;
        };
      };
      const iron = makeIronspineAsher({ id: 3610, formIndex: 2, x: 270, y: 280 });
      s.sim.tide = 5;
      s.sim.phase = 'combat';
      s.sim.ashers = [iron];

      const levels = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.1 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ];

      // Case A: Disciplined cooling (overheated === false) -> cool-cyan relief ring + 6 upward sparks + playHeatVent(false), 0 callout clutter
      let prevSparkLum = -1;
      for (const lv of levels) {
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 52;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lv };
        internals.sweepCalloutLabel.setVisible(false);
        internals.sweepCalloutLabel.setText('');
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;
        const ventSpy = vi.spyOn(internals.soundEngine, 'playHeatVent');

        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 1620,
            targetId: iron.id,
            kind: iron.kind,
            abilityKind: 'heat_flare',
            phase: 'trigger',
            x: iron.x,
            y: iron.y,
            value: 15,
          } as SimEvent,
        ]);

        expect(ventSpy, `fi=${lv.flashIntensity}: plays cool relief vent SFX`).toHaveBeenCalledWith(false);
        ventSpy.mockRestore();
        expect(internals.sweepCalloutLabel.visible, 'heat_flare relief adds 0 callout clutter').toBe(false);

        const expectedCyan = lv.flashEnabled && lv.flashIntensity > 0 ? 0x7dd3fc : 0x5ea3cc;
        const turretRing = internals.impactRings.find(
          (r) => r.active && Math.abs(r.x - s.sim.turret.x) < 1 && Math.abs(r.y - s.sim.turret.y) < 1,
        );
        expect(turretRing, `fi=${lv.flashIntensity}: turret bay spawns relief ring`).toBeDefined();
        expect(turretRing!.color, `fi=${lv.flashIntensity}: non-overheated turret ring is cool-cyan, not punitive red`).toBe(
          expectedCyan,
        );

        const ventSparks = internals.particles.filter(
          (p) => p.active && p.kind === 'spark' && p.color === expectedCyan,
        );
        expect(ventSparks.length, `fi=${lv.flashIntensity}: spawns 6 upward relief-vent sparks`).toBe(6);
        for (const sp of ventSparks) {
          expect(sp.vy, 'relief-vent spark travels upward').toBeLessThan(0);
        }

        // Verify spark rendering: 0 strokePath, WCAG >= 3.0:1 vs bunker (#2f343e), monotonic across all 6 Flash levels
        for (const r of internals.impactRings) r.active = false;
        s.fxGfx.clear();
        internals.renderWorld(1);
        expect(s.fxGfx.strokePathCount).toBe(0);
        const sparkTris = s.fxGfx.ops.filter((o) => {
          if (o.op !== 'tri' || (o.y ?? 0) < 820 || (o.y ?? 0) > 906) return false;
          const c = o.color ?? 0;
          const rCh = (c >> 16) & 0xff;
          const bCh = c & 0xff;
          return bCh > rCh + 40; // isolate cool-cyan relief sparks (0x5ea3cc..0x7dd3fc), excluding turret heat-arc chrome
        });
        expect(sparkTris.length, `6 upward relief sparks = 12 tris at fi=${lv.flashIntensity}`).toBe(12);
        let minLum = Number.POSITIVE_INFINITY;
        for (const tri of sparkTris) {
          const cr = blendedContrastRatio(tri.color ?? 0, tri.alpha ?? 1, 0x2f343e);
          expect(cr, `relief spark CR >= 3.0:1 vs #2f343e bunker at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(3.0);
          const lum = relativeLuminance(blendOverBg(tri.color ?? 0, tri.alpha ?? 1, 0x2f343e));
          if (lum < minLum) minLum = lum;
        }
        expect(minLum, `relief spark luminance monotonic at fi=${lv.flashIntensity}`).toBeGreaterThanOrEqual(
          prevSparkLum - 1e-6,
        );
        prevSparkLum = minLum;
      }

      // Case B: Overheated penalty (overheated === true) -> preserves crimson ring, 0 relief sparks, 0 playHeatVent
      s.sim.turret.overheated = true;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;
      const ventSpyOver = vi.spyOn(internals.soundEngine, 'playHeatVent');
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1625,
          targetId: iron.id,
          kind: iron.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: iron.x,
          y: iron.y,
          value: 15,
        } as SimEvent,
      ]);
      const penaltyRing = internals.impactRings.find(
        (r) => r.active && Math.abs(r.x - s.sim.turret.x) < 1 && Math.abs(r.y - s.sim.turret.y) < 1,
      );
      expect(penaltyRing?.color, 'overheated turret keeps punitive 0xef4444 crimson ring').toBe(0xef4444);
      expect(internals.particles.filter((p) => p.active && p.kind === 'spark').length).toBe(0);
      expect(ventSpyOver).toHaveBeenCalledTimes(0);
      ventSpyOver.mockRestore();
    });
  });

  describe('Commit #37 — R16 Barrage Backfire Event SSOT & Dynamic Law 3 Badge', () => {
    it('1. [R16 C2-2] gates 齐射反噬! strictly on sim-authored backfireShieldDamage (0 false positives on direct-break or P2->P3 drop, 0 false negatives on same-tick P2->P3 jump or lethal kill)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        sweepCalloutLabel: AuditMockText;
        impactRings: Array<{ active: boolean; x: number; y: number; endRadius: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; kind: string; color: number; clipToHighway?: boolean }>;
        soundEngine: {
          playShieldBlockClang: () => void;
        };
      };
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.sim.tide = 20;
      s.sim.phase = 'combat';

      // Case 1 (False Positive Guard A): Boss had 20 shield, direct hit dropped it to 0 BEFORE interrupt -> backfireShieldDamage omitted -> MUST NOT trigger 齐射反噬!
      const crownA = makeAshencrownAsher({
        id: 3701,
        formIndex: 2,
        x: 270,
        y: 440,
        shield: 20,
        maxShield: 720,
        entranceComplete: true,
      });
      crownA.telegraphKind = 'ranged_barrage';
      s.sim.ashers = [crownA];
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;
      const clangA = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
      internals.capturePreStepAsherSnapshots();
      crownA.shield = 0;
      crownA.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1700,
          targetId: crownA.id,
          kind: crownA.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: crownA.x,
          y: crownA.y,
          value: 250,
        } as SimEvent,
      ]);
      expect(internals.sweepCalloutLabel.text, 'direct shield break before interrupt keeps 齐射打断!').toBe('齐射打断!');
      expect(clangA, 'no false shield clang without sim backfire').toHaveBeenCalledTimes(0);
      expect(internals.particles.filter((p) => p.active && p.kind === 'shard').length).toBe(0);
      clangA.mockRestore();

      // Case 2 (False Positive Guard B): Veilcaster P2 (114 shield) -> same-tick P3 (91 shield) with NO sim backfire -> MUST NOT trigger 齐射反噬!
      const veil = makeVeilcasterAsher({
        id: 3702,
        formIndex: 2,
        x: 270,
        y: 420,
        shield: 114,
        maxShield: 114,
        entranceComplete: true,
      });
      veil.telegraphKind = 'ranged_barrage';
      s.sim.tide = 10;
      s.sim.ashers = [veil];
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;
      const clangB = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
      internals.capturePreStepAsherSnapshots();
      veil.formIndex = 3;
      veil.shield = 91;
      veil.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1710,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 140,
        } as SimEvent,
      ]);
      expect(internals.sweepCalloutLabel.text, 'same-tick Veilcaster P2->P3 drop without backfire keeps 齐射打断!').toBe(
        '齐射打断!',
      );
      expect(clangB).toHaveBeenCalledTimes(0);
      clangB.mockRestore();

      // Case 3 (False Negative Guard A): Ashencrown P2 (720 shield) backfired 216, then same-tick hit transitioned P2->P3 (shield=864 > 720) -> MUST STILL trigger 齐射反噬!
      const crownC = makeAshencrownAsher({
        id: 3703,
        formIndex: 2,
        x: 270,
        y: 440,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
      });
      crownC.telegraphKind = 'ranged_barrage';
      s.sim.tide = 20;
      s.sim.ashers = [crownC];
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;
      const clangC = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
      internals.capturePreStepAsherSnapshots();
      crownC.formIndex = 3;
      crownC.shield = 864; // > preStep 720!
      crownC.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1720,
          targetId: crownC.id,
          kind: crownC.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: crownC.x,
          y: crownC.y,
          value: 240,
          backfireShieldDamage: 216,
        } as SimEvent,
      ]);
      expect(internals.sweepCalloutLabel.text, 'same-tick P2->P3 jump preserves 齐射反噬!').toBe('齐射反噬!');
      expect(clangC).toHaveBeenCalledTimes(1);
      expect(internals.particles.filter((p) => p.active && p.kind === 'shard').length).toBe(8);
      clangC.mockRestore();

      // Case 4 (False Negative Guard B): Same-tick lethal kill (livingBoss === null) with backfireShieldDamage=216 -> STILL triggers 齐射反噬! + ring/shards
      const crownD = makeAshencrownAsher({
        id: 3704,
        formIndex: 2,
        x: 270,
        y: 440,
        shield: 300,
        maxShield: 720,
        entranceComplete: true,
      });
      crownD.telegraphKind = 'ranged_barrage';
      s.sim.ashers = [crownD];
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;
      const clangD = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
      internals.capturePreStepAsherSnapshots();
      s.sim.ashers = []; // Boss died later in the same tick!
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1730,
          targetId: crownD.id,
          kind: crownD.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: crownD.x,
          y: crownD.y,
          value: 240,
          backfireShieldDamage: 216,
        } as SimEvent,
      ]);
      expect(internals.sweepCalloutLabel.text, 'same-tick lethal backfire preserves 齐射反噬!').toBe('齐射反噬!');
      expect(clangD).toHaveBeenCalledTimes(1);
      expect(internals.particles.filter((p) => p.active && p.kind === 'shard').length).toBe(8);
      clangD.mockRestore();
    });

    it('2. [R16 C5-1] dynamically formats Law 3 hot-damage badge from activeLaw.hotDamageBonusRatio ([+50% 生效])', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        drawBossHudAndWarning: (g: unknown) => void;
        bossLawBadgeLabel: AuditMockText;
      };
      const crown = makeAshencrownAsher({
        id: 3710,
        formIndex: 3,
        x: 270,
        y: 340,
        entranceComplete: true,
      });
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.ashers = [crown];
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.72;
      s.bossPresentation.update({
        tide: 20,
        tideTick: 240,
        pendingSpawns: [],
        activeBoss: crown,
        dtMs: 16,
      });
      s.hudGfx.clear();
      internals.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawBadgeLabel.text).toContain('[+50% 生效]');
    });
  });

  describe('Commit #38 — R17 Audit Closure (R42-J5 Ground Aura Contrast, R42-D1 Tether Ring Strobe Gate, T20 P2 Counterplay Banner)', () => {
    it('1. [R17-1 / R42-J5 · P1] lifts drawBossGroundLayer escort bulwark ring & 4-way ticks to WCAG >= 3.10:1 over #333845 + self disc + 1x/2x Bulwark aura across all 6 Flash levels with strict monotonicity', () => {
      const auraBoss = makeIronspineAsher({
        id: 3801,
        formIndex: 1,
        x: 270,
        y: 260,
        entranceComplete: true,
        escortAuraRadius: 105,
        escortDamageReduction: 0.25,
      });
      const flashLevels = [0, 0.05, 0.1, 0.25, 0.5, 1.0] as const;
      const laneDashHex = 0x333845;
      let prevRingLum = -1;
      let prevTickLum = -1;

      for (const fi of flashLevels) {
        const s = attachSceneMocks(new AshtideScene(), true);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.sim.ashers = [auraBoss];
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, auraBoss, 270, 260, fi > 0);
        expect(s.worldGfx.strokePathCount).toBe(0);

        const fillTri = s.worldGfx.ops.find((o) => o.op === 'tri' && o.color === 0x38bdf8);
        const ringTri = s.worldGfx.ops.find(
          (o) => o.op === 'tri' && o.color !== 0x38bdf8 && o.color !== 0x0d1015,
        );
        const tickRect = s.worldGfx.ops.find((o) => o.op === 'rect');
        expect(fillTri, `fi=${fi} self glow disc`).toBeDefined();
        expect(ringTri, `fi=${fi} aura ring`).toBeDefined();
        expect(tickRect, `fi=${fi} cardinal tick`).toBeDefined();

        // Composite backgrounds: lane-dash (#333845) -> +self disc -> +1x Bulwark -> +2x Bulwark (peak 0x67e8f9 @ 0.07..0.14)
        const bulwarkA = fi > 0 ? 0.14 * (0.5 + 0.5 * fi) : 0.07;
        const bgSelf = blendOverBg(0x38bdf8, fillTri!.alpha ?? 0.04, laneDashHex);
        const bg1x = blendOverBg(0x67e8f9, bulwarkA, bgSelf);
        const bg2x = blendOverBg(0x67e8f9, bulwarkA, bg1x);

        for (const [bgLabel, bgHex] of [
          ['lane-dash', laneDashHex],
          ['self-disc', bgSelf],
          ['self+1x-bulwark', bg1x],
          ['self+2x-bulwark', bg2x],
        ] as const) {
          expect(
            blendedContrastRatio(ringTri!.color ?? 0, ringTri!.alpha ?? 1, bgHex),
            `fi=${fi} aura ring CR >= 3.10:1 over ${bgLabel}`,
          ).toBeGreaterThanOrEqual(3.1);
          expect(
            blendedContrastRatio(tickRect!.color ?? 0, tickRect!.alpha ?? 1, bgHex),
            `fi=${fi} aura tick CR >= 3.10:1 over ${bgLabel}`,
          ).toBeGreaterThanOrEqual(3.1);
        }

        const ringLum = relativeLuminance(blendOverBg(ringTri!.color ?? 0, ringTri!.alpha ?? 1, BOSS_ASPHALT_HEX));
        const tickLum = relativeLuminance(blendOverBg(tickRect!.color ?? 0, tickRect!.alpha ?? 1, BOSS_ASPHALT_HEX));
        expect(ringLum, `fi=${fi} ring monotonic lum`).toBeGreaterThanOrEqual(prevRingLum - 1e-6);
        expect(tickLum, `fi=${fi} tick monotonic lum`).toBeGreaterThanOrEqual(prevTickLum - 1e-6);
        if (fi > 0) {
          expect(ringLum).toBeGreaterThan(prevRingLum);
          expect(tickLum).toBeGreaterThan(prevTickLum);
        }
        prevRingLum = ringLum;
        prevTickLum = tickLum;
      }
    });

    it('2. [R17-2 / R42-D1 Part 2 · P0] gates detectBossShieldTetherSnaps spawnImpactRing with acquireHitImpactRingBright (<= 2.94 Hz) while keeping cold Flash-OFF ring WCAG >= 3.05:1', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        updateVisualEffects: (dtMs: number, scaledDtMs: number, alpha: number) => void;
        impactRings: Array<{ active: boolean; x: number; y: number; color: number; bright?: boolean }>;
      };
      const veil = makeVeilcasterAsher({
        id: 3810,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 3,
      });
      const e1 = makeIronspineAsher({ id: 3811, isBoss: false, kind: 'fissure-husk', x: 180, y: 310, summonerBossId: veil.id });
      const e2 = makeIronspineAsher({ id: 3812, isBoss: false, kind: 'fissure-husk', x: 360, y: 310, summonerBossId: veil.id });
      const e3 = makeIronspineAsher({ id: 3813, isBoss: false, kind: 'fissure-husk', x: 220, y: 340, summonerBossId: veil.id });
      const e4 = makeIronspineAsher({ id: 3814, isBoss: false, kind: 'fissure-husk', x: 320, y: 340, summonerBossId: veil.id });

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.sim.tide = 10;
      s.sim.phase = 'combat';

      // Snap #1 (tick 1000, cold cooldown) -> bright ring allowed
      s.sim.tick = 1000;
      s.sim.ashers = [veil, e1, e2, e3, e4];
      for (const r of internals.impactRings) r.active = false;
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 2;
      s.sim.ashers = [veil, e2, e3, e4];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1000,
          targetId: e1.id,
          kind: e1.kind,
          x: e1.x,
          y: e1.y,
          radius: e1.radius,
          angle: -Math.PI / 2,
          overkillDamage: 10,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 8,
        } as SimEvent,
      ]);
      const ring1 = internals.impactRings.find(
        (r) => r.active && Math.abs(r.x - e1.x) < 1 && (r.color === 0x7dd3fc || r.color === 0x5ea3cc),
      );
      expect(ring1, '1st tether snap spawns impact ring').toBeDefined();
      expect(ring1?.bright, '1st cold tether snap ring is bright').toBe(true);

      // Snap #2 (100ms later, tick 1006, inside 340ms cooldown) -> MUST be throttled (bright === false)
      internals.updateVisualEffects(100, 100, 0);
      s.sim.tick = 1006;
      for (const r of internals.impactRings) r.active = false;
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, e3, e4];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1006,
          targetId: e2.id,
          kind: e2.kind,
          x: e2.x,
          y: e2.y,
          radius: e2.radius,
          angle: -Math.PI / 2,
          overkillDamage: 10,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 8,
        } as SimEvent,
      ]);
      const ring2 = internals.impactRings.find(
        (r) => r.active && Math.abs(r.x - e2.x) < 1 && (r.color === 0x7dd3fc || r.color === 0x5ea3cc),
      );
      expect(ring2, '2nd rapid tether snap still spawns throttled ring').toBeDefined();
      expect(ring2?.bright, '2nd rapid tether snap inside 340ms MUST throttle bright=false (<= 2.94 Hz)').toBe(false);

      // Snap #3 (350ms later, tick 1027, cooldown expired, Flash-OFF) -> bright=true so Flash-OFF renders calm WCAG 0.78 ochre (NOT 0.36 dim)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      internals.updateVisualEffects(350, 350, 0);
      s.sim.tick = 1027;
      for (const r of internals.impactRings) r.active = false;
      internals.capturePreStepAsherSnapshots();
      veil.activeTetherCount = 1;
      s.sim.ashers = [veil, e4];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 1027,
          targetId: e3.id,
          kind: e3.kind,
          x: e3.x,
          y: e3.y,
          radius: e3.radius,
          angle: -Math.PI / 2,
          overkillDamage: 10,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 8,
        } as SimEvent,
      ]);
      const ring3 = internals.impactRings.find(
        (r) => r.active && Math.abs(r.x - e3.x) < 1 && (r.color === 0x7dd3fc || r.color === 0x5ea3cc),
      );
      expect(ring3?.bright, 'after 340ms cooldown expires, cold Flash-OFF snap ring keeps bright=true (0.78 WCAG ochre)').toBe(true);
    });

    it('3. [R17-3 / R32 #2 · P1] surfaces 30% barrage shield-backfire counterplay cue in Tide 20 Ashencrown P2 phase banner subtitle without clipping 540px width', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
      };
      const t20P2 = internals.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 2);
      expect(t20P2, 'T20 P2 phase banner teaches barrage interrupt 30% shield backfire').toContain('蓄力打断反噬30%护盾');
      expect(t20P2.length, 'T20 P2 subtitle stays concise (<= 24 chars, zero portrait wrap/clip)').toBeLessThanOrEqual(24);
      // T20 P1 & P3 Law summaries and T10 Veilcaster P2 remain intact
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 1)).toContain('82%');
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toContain('+50%');
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-veilcaster', 2)).toBe('远程齐射：蓄力打断反噬30%护盾');
    });
  });

  describe('Commit #39 — R43-J3 Boss Death Contrast, R43-J4 Barrage Bolt Head Backing & Shield-Backfire Arc Cue', () => {
    it('1. [R43-J3 · P1] lifts BossDeathFx shock rings, core silhouette rim, spark rays & backed nonFlashCue to WCAG >= 3.40:1 over #333845 lane dash across all 7 Flash tiers with strict monotonicity', () => {
      const laneDashHex = 0x333845;
      const levels = [0, 0.01, 0.05, 0.1, 0.25, 0.5, 1.0] as const;
      let prevShockLum = -1;
      let prevCoreRimLum = -1;
      let prevRayLum = -1;

      for (const fi of levels) {
        const s = attachSceneMocks(new AshtideScene(), true);
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        s.accessibility = a11y;
        s.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 20261202, a11y);
        const fbOut = s.bossDeathFx.update(0, a11y);
        (s as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = fbOut;

        // A. BossDeathFx shock ring CR >= 3.40:1 over #333845 + strict 7-tier monotonicity
        const shockRing = s.bossDeathFx.getActiveRingsView()[0]!;
        expect(shockRing, `fi=${fi} shock ring active`).toBeDefined();
        expect(
          blendedContrastRatio(shockRing.color, shockRing.alpha, laneDashHex),
          `fi=${fi} shock ring CR >= 3.40:1 vs #333845`,
        ).toBeGreaterThanOrEqual(3.4);
        const shockLum = relativeLuminance(blendOverBg(shockRing.color, shockRing.alpha, BOSS_ASPHALT_HEX));
        expect(shockLum).toBeGreaterThanOrEqual(prevShockLum - 1e-6);
        if (fi > 0) expect(shockLum).toBeGreaterThan(prevShockLum);
        prevShockLum = shockLum;

        // B. drawBossDeathExplosions: core silhouette rim, radial spark rays & Flash-OFF dark-backed nonFlashCue
        s.fxGfx.clear();
        (s as unknown as { drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void }).drawBossDeathExplosions(
          s.fxGfx,
          fi > 0,
        );
        expect(s.fxGfx.strokePathCount).toBe(0);

        const coreRimColor = fi > 0 ? 0xfbbf24 : 0xd4a56a;
        const rayColor = fi > 0 ? 0xfde047 : 0xd4a56a;
        const coreRimOp = s.fxGfx.ops.find(
          (o) =>
            o.op === 'tri' &&
            o.color === coreRimColor &&
            (o.alpha ?? 0) >= (fi > 0 ? 0.65 : 0.61) &&
            (fi > 0 || (o.alpha ?? 0) <= 0.63),
        );
        expect(coreRimOp, `fi=${fi} core silhouette rim drawn cleanly`).toBeDefined();
        const coreRimBg = fi === 0 ? blendOverBg(0x0d1015, 0.8, laneDashHex) : laneDashHex;
        expect(
          blendedContrastRatio(coreRimOp!.color, coreRimOp!.alpha, coreRimBg),
          `fi=${fi} core rim CR >= 3.40:1 vs ${fi === 0 ? 'backed ' : ''}#333845`,
        ).toBeGreaterThanOrEqual(3.4);
        const coreRimLum = relativeLuminance(blendOverBg(coreRimOp!.color, coreRimOp!.alpha, BOSS_ASPHALT_HEX));
        expect(coreRimLum).toBeGreaterThanOrEqual(prevCoreRimLum - 1e-6);
        if (fi > 0) expect(coreRimLum).toBeGreaterThan(prevCoreRimLum);
        prevCoreRimLum = coreRimLum;

        const rayOp = s.fxGfx.ops.find(
          (o) => o.op === 'tri' && o.color === rayColor && (o.alpha ?? 0) >= (fi > 0 ? 0.58 : 0.7),
        );
        expect(rayOp, `fi=${fi} spark ray drawn with elevated alpha`).toBeDefined();
        expect(
          blendedContrastRatio(rayOp!.color, rayOp!.alpha, laneDashHex),
          `fi=${fi} spark ray CR >= 3.40:1 vs #333845`,
        ).toBeGreaterThanOrEqual(3.4);
        const rayLum = relativeLuminance(blendOverBg(rayOp!.color, rayOp!.alpha, BOSS_ASPHALT_HEX));
        expect(rayLum).toBeGreaterThanOrEqual(prevRayLum - 1e-6);
        if (fi > 0) expect(rayLum).toBeGreaterThan(prevRayLum);
        prevRayLum = rayLum;

        if (fi === 0) {
          // Dark backing ring (0x0d1015) behind 0xd4a56a nonFlashCue lifts contrast over #333845 & #685434 centerline while keeping 0xd4a56a alpha <= 0.62
          const backingOp = s.fxGfx.ops.find((o) => o.op === 'tri' && o.color === 0x0d1015 && (o.alpha ?? 0) >= 0.5);
          expect(backingOp, 'Flash-OFF nonFlashCue renders dark 0x0d1015 backing ring').toBeDefined();
        }
      }
    });

    it('2. [R43-J4 · P1] backs drawBarrageBolts r=4.2 bolt head with r=5.4 dark 0x0d1015 disc for >= 4.5:1 contrast over #bc8025 defense zebra (0 strokePath)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        spawnBarrageBoltFx: (sx: number, sy: number, tx: number, ty: number) => void;
        drawBarrageBolts: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
      };
      internals.spawnBarrageBoltFx(270, 500, 270, 820);
      for (const fi of [0, 0.5, 1.0]) {
        s.fxGfx.clear();
        internals.drawBarrageBolts(s.fxGfx, fi > 0, fi);
        expect(s.fxGfx.strokePathCount).toBe(0);
        // 8-gon poly disk = 6 triangles; dark backing disc (0x0d1015 @ 0.82) must precede the bolt head disc
        const darkBackingHeadTris = s.fxGfx.ops.filter(
          (o) => o.op === 'tri' && o.color === 0x0d1015 && Math.abs((o.alpha ?? 0) - 0.82) < 1e-4,
        );
        expect(
          darkBackingHeadTris.length,
          `fi=${fi}: 8-gon dark 0x0d1015 @ 0.82 backing disc (6 tris) behind barrage bolt head`,
        ).toBe(6);
        const zebraHex = 0xbc8025;
        const backedBg = blendOverBg(0x0d1015, 0.82, zebraHex);
        expect(blendedContrastRatio(0x0d1015, 0.82, zebraHex), 'dark backing vs #bc8025 zebra >= 4.5:1').toBeGreaterThanOrEqual(4.5);
        const headColor = fi === 0 ? 0xd99226 : fi === 1 ? 0xfbbf24 : 0xeaa925;
        const headAlpha = 0.84 + 0.14 * fi;
        expect(
          blendedContrastRatio(headColor, headAlpha, backedBg),
          `fi=${fi} bolt head over dark backing >= 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('3. tints interrupt progress arc rim cyan on shielded ranged_barrage (T20 Ashencrown P2) while preserving neutral steel rim on lunge_surge (Breachfang)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const crownP2 = makeAshencrownAsher({
        id: 3901,
        formIndex: 2,
        x: 270,
        y: 440,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 45,
        telegraphTotalTicks: 75,
        chargeInterruptThresholdRatio: 0.03,
        telegraphDamageTaken: 108,
      });
      for (const fi of [0, 1]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, crownP2, crownP2.x, crownP2.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const expectedCyanRim = fi > 0 ? 0x7dd3fc : 0x5cc2e2;
        const cyanArcTris = s.worldGfx.ops.filter(
          (o) => o.op === 'tri' && o.color === expectedCyanRim && (o.y ?? 0) > crownP2.y + 40,
        );
        expect(
          cyanArcTris.length,
          `fi=${fi}: shielded ranged_barrage interrupt arc rim uses shield-backfire cyan (${expectedCyanRim.toString(16)})`,
        ).toBeGreaterThanOrEqual(16);
      }

      // Control: Breachfang lunge_surge keeps neutral 0x94a3b8 steel rim
      const bf = makeBreachfangAsher({
        id: 3902,
        formIndex: 1,
        x: 270,
        y: 360,
        shield: 100,
        maxShield: 108,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: 0.06,
      });
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bf, bf.x, bf.y, 1, 'elite');
      const steelArcTris = s.worldGfx.ops.filter(
        (o) => o.op === 'tri' && o.color === 0x94a3b8 && (o.y ?? 0) > bf.y + 40,
      );
      expect(steelArcTris.length, 'Breachfang lunge_surge keeps neutral 0x94a3b8 arc rim').toBeGreaterThanOrEqual(16);
    });
  });

  describe('Commit #41: T20 P3 dual-cue subtitle, heat_flare Boss overheat-danger ring, >=75% near-break tip & non-pushback lunge arc-snap', () => {
    it('1. T20 Ashencrown P3 banner subtitle surfaces both Law 3 (+50% dmg) and interruptible lunge_surge within 24 chars', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
      };
      const subP3 = internals.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3);
      expect(subP3).toBe('产热+18%·≥50%伤+50%｜可断冲锋');
      expect(subP3.length).toBeLessThanOrEqual(24);
      expect(subP3).toContain('+50%');
      expect(subP3).toContain('冲锋');
    });

    it('2. renders WCAG >= 3.5:1 6-level monotonic coral-rose danger ring + downward chevrons on Boss during imminent-overheat heat_flare (0 strokePath, safe control clean)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const bfP2 = makeBreachfangAsher({
        id: 4101,
        formIndex: 2,
        x: 270,
        y: 380,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 54,
      });
      s.sim.ashers = [bfP2];
      s.sim.phase = 'combat';
      s.sim.turret.overheated = false;
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };

      // Safe control: 40 + 16 = 56 < 100 -> ZERO coral-rose danger ring
      s.sim.turret.heat = 40;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bfP2, bfP2.x, bfP2.y, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const safeDangerTris = s.worldGfx.ops.filter(
        (o) => o.op === 'tri' && (o.color === 0xff9494 || o.color === 0xffb4be || o.color === 0xfc8181 || o.color === 0xfda4af),
      );
      expect(safeDangerTris.length, 'safe heat_flare renders zero overheat-danger coral geometry').toBe(0);

      // Imminent overheat: 88 + 16 = 104 >= 100 -> renders dark 0x0d1015@0.88 backing + coral-rose ring + 2 downward chevrons
      // strictly outside Breachfang P2 molten pincer fangs (71.89px) & shrinking amber ring (r+31.25=80.25px),
      // WCAG >= 3.0:1 raw AND >= 6.5:1 over dark backing against #685434 highway centerline across all 6 Flash levels
      s.sim.turret.heat = 88;
      let prevLum = -1;
      for (const fi of [0, 0.25, 0.5, 0.75, 0.9, 1.0]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        (s as unknown as { visualTimeMs: number }).visualTimeMs = 180;
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bfP2, bfP2.x, bfP2.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        // [R19-1] Dark 0x0d1015 @ 0.88 backing ring + 2 chevron backings (>= 44 tris)
        const darkBackingTris = s.worldGfx.ops.filter(
          (o) => o.op === 'tri' && o.color === 0x0d1015 && Math.abs((o.alpha ?? 0) - 0.88) < 1e-4,
        );
        expect(darkBackingTris.length, `fi=${fi}: [R19-1] dark 0x0d1015@0.88 backing >= 44 tris`).toBeGreaterThanOrEqual(44);
        // Coral-rose lerps strictly from 0xff9494 (fi=0) to 0xffb4be (fi=1)
        const coralTris = s.worldGfx.ops.filter((o) => {
          if (o.op !== 'tri' || o.color === undefined) return false;
          const rCh = (o.color >> 16) & 255;
          const gCh = (o.color >> 8) & 255;
          const bCh = o.color & 255;
          return rCh === 255 && gCh >= 148 && gCh <= 180 && bCh >= 148 && bCh <= 190;
        });
        expect(coralTris.length, `fi=${fi}: danger ring + 2 chevrons >= 44 tris`).toBeGreaterThanOrEqual(44);
        // [R19-2] Every danger ring / chevron vertex clears Breachfang P2 fangs (71.89px) & shrinking amber ring (r+31.25=80.25px)
        const minPolarDist = Math.min(
          ...coralTris.map((o) => Math.hypot((o.x ?? bfP2.x) - bfP2.x, (o.y ?? bfP2.y) - bfP2.y)),
        );
        expect(minPolarDist, `fi=${fi}: [R19-2] danger ring clears Breachfang P2 fangs (71.89px) & amber ring (80.25px)`).toBeGreaterThanOrEqual(81.5);
        const sample = coralTris[0]!;
        const backedStripe = blendOverBg(0x0d1015, 0.88, 0x685434);
        expect(blendedContrastRatio(sample.color!, sample.alpha ?? 1, backedStripe), `fi=${fi}: [R19-1] backed CR vs #685434 >= 6.5:1`).toBeGreaterThanOrEqual(6.5);
        expect(blendedContrastRatio(sample.color!, sample.alpha ?? 1, 0x685434), `fi=${fi}: [R19-1] raw CR vs #685434 >= 3.0:1`).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(sample.color!, sample.alpha ?? 1, 0x333845), `fi=${fi}: CR vs #333845 >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
        expect(blendedContrastRatio(sample.color!, sample.alpha ?? 1, 0x3d4252), `fi=${fi}: CR vs #3d4252 >= 4.0:1`).toBeGreaterThanOrEqual(4.0);
        const curLum = relativeLuminance(blendOverBg(sample.color!, sample.alpha ?? 1, backedStripe));
        if (prevLum >= 0) {
          expect(curLum, `fi=${fi}: strictly monotonic luminance`).toBeGreaterThan(prevLum);
        }
        prevLum = curLum;
      }

      // Redline Governor (#22) cap respect: T20 P1 heat_flare (+8) at heat=83 with cap=0.90 triggers danger ring
      const crownP1 = makeAshencrownAsher({
        id: 4102,
        formIndex: 1,
        x: 270,
        y: 380,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 54,
      });
      s.sim.ashers = [crownP1];
      s.sim.turret.heat = 83;
      if (s.sim.expansionMods) {
        s.sim.expansionMods.hasRedlineGovernor = true;
        s.sim.expansionMods.redlineGovForcedOverheatRatio = 0.9;
      }
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, crownP1, crownP1.x, crownP1.y, 1, 'elite');
      const govDangerTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xff9494);
      expect(govDangerTris.length, 'T20 P1 +8 flare crossing #22 90% governor cap triggers Flash-OFF danger ring').toBeGreaterThanOrEqual(44);
    });

    it('3. renders >=75% near-break perpendicular leading tip on interrupt progress arc (cyan on shielded barrage, white-gold on lunge) without affecting 50% or 100% states', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const bf = makeBreachfangAsher({
        id: 4103,
        formIndex: 1,
        x: 270,
        y: 380,
        maxHp: 2000,
        hp: 2000,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: 0.06, // Breachfang P1 SSOT threshold = 120
        telegraphDamageTaken: 60, // 50%
      });

      // Control @ 50%: zero near-break tip on prow arc (y > bf.y + 40)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bf, bf.x, bf.y, 1, 'elite');
      expect(
        s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xfef08a && (o.y ?? 0) > bf.y + 40).length,
      ).toBe(0);

      // Near-break @ 85%: white-gold tip (0xfef08a Flash-ON / 0xe5c87b Flash-OFF)
      bf.telegraphDamageTaken = 102;
      for (const fi of [0, 1]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bf, bf.x, bf.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const expectedTip = fi > 0 ? 0xfef08a : 0xe5c87b;
        const tipTris = s.worldGfx.ops.filter(
          (o) => o.op === 'tri' && o.color === expectedTip && (o.y ?? 0) > bf.y + 40,
        );
        expect(tipTris.length, `fi=${fi}: lunge near-break tip renders 2 tris`).toBe(2);
      }

      // Control @ 100%: zero near-break tip on prow arc (arc full)
      bf.telegraphDamageTaken = 120;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bf, bf.x, bf.y, 1, 'elite');
      expect(
        s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xfef08a && (o.y ?? 0) > bf.y + 40).length,
      ).toBe(0);

      // Shielded barrage near-break @ 85%: bright ice-cyan tip (0xbae6fd Flash-ON / 0x7dd3fc Flash-OFF)
      const crownP2 = makeAshencrownAsher({
        id: 4104,
        formIndex: 2,
        x: 270,
        y: 440,
        maxHp: 7200,
        hp: 4000,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 75,
        chargeInterruptThresholdRatio: 0.03, // threshold = 216
        telegraphDamageTaken: 184, // ~85%
      });
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, crownP2, crownP2.x, crownP2.y, 1, 'elite');
      const cyanTipTris = s.worldGfx.ops.filter(
        (o) => o.op === 'tri' && o.color === 0xbae6fd && (o.y ?? 0) > crownP2.y + 40,
      );
      expect(cyanTipTris.length, 'shielded barrage near-break tip renders bright 0xbae6fd 2 tris').toBe(2);
    });

    it('4. emits extra forward-arc shatter ring + 4 recoil sparks (0 shards, 0 clang) on non-pushback lunge_surge interrupt (T20 P3 / T5 P3) without changing pushback Breachfang', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        consumeSimEvents: (events: readonly SimEvent[]) => void;
        preStepAsherById: Map<number, { kind: string; x: number; y: number; radius: number; hp: number; maxHp: number; formIndex: number; telegraphKind: string | null }>;
        impactRings: Array<{ active: boolean; color: number; maxR: number; alpha: number }>;
        particles: Array<{ active: boolean; kind: string; color: number }>;
        soundEngine: { playShieldBlockClang: () => void };
      };
      let clangCalls = 0;
      internals.soundEngine.playShieldBlockClang = () => {
        clangCalls += 1;
      };

      const crownP3 = makeAshencrownAsher({
        id: 4105,
        formIndex: 3,
        x: 270,
        y: 460,
        shield: 0,
        maxShield: 864,
        chargeInterruptPushbackPx: 0,
      });
      s.sim.ashers = [crownP3];
      internals.preStepAsherById.set(crownP3.id, {
        kind: crownP3.kind,
        x: crownP3.x,
        y: crownP3.y,
        radius: crownP3.radius,
        hp: crownP3.hp,
        maxHp: crownP3.maxHp,
        formIndex: 3,
        telegraphKind: 'lunge_surge',
      });
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;

      internals.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 240,
          targetId: crownP3.id,
          kind: crownP3.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: crownP3.x,
          y: crownP3.y,
        } as SimEvent,
      ]);

      expect(internals.impactRings.filter((r) => r.active).length, 'non-pushback T20 P3 lunge interrupt emits 3 rings (2 base + 1 forward arc-snap)').toBe(3);
      expect(internals.particles.filter((p) => p.active && p.kind === 'spark').length, '10 base + 4 forward recoil sparks = 14').toBe(14);
      expect(internals.particles.filter((p) => p.active && p.kind === 'shard').length, 'zero shards on non-pushback non-backfire lunge interrupt').toBe(0);
      expect(clangCalls, 'zero shield clang SFX on non-backfire lunge interrupt').toBe(0);

      // Control: Breachfang pushback interrupt keeps exactly 2 base rings + 10 sparks + 6 drag shards
      const bf = makeBreachfangAsher({
        id: 4106,
        formIndex: 1,
        x: 270,
        y: 320,
        chargeInterruptPushbackPx: 78.75,
      });
      s.sim.ashers = [bf];
      internals.preStepAsherById.set(bf.id, {
        kind: bf.kind,
        x: bf.x,
        y: 398,
        radius: bf.radius,
        hp: bf.hp,
        maxHp: bf.maxHp,
        formIndex: 1,
        telegraphKind: 'lunge_surge',
      });
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;

      internals.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 300,
          targetId: bf.id,
          kind: bf.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bf.x,
          y: bf.y,
        } as SimEvent,
      ]);
      expect(internals.impactRings.filter((r) => r.active).length, 'Breachfang pushback interrupt preserves exact 2 base rings').toBe(2);
      expect(internals.particles.filter((p) => p.active && p.kind === 'spark').length, 'Breachfang pushback preserves exact 10 sparks').toBe(10);
      expect(internals.particles.filter((p) => p.active && p.kind === 'shard').length, 'Breachfang pushback preserves exact 6 drag shards').toBe(6);
    });
  });

  describe('Commit #43: [R44-J5 Boss 侧] lunge_surge speed streaks 8-tier WCAG >= 3.2:1 over 2x Bulwark & centerline', () => {
    it('1. lifts outer & inner lunge_surge speed streaks to CR >= 3.2:1 over #333845, 2x Bulwark cyan/gold, and #685434 across all 8 Flash levels with strict monotonicity (0 strokePath)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const boss = makeBreachfangAsher({
        id: 4301,
        formIndex: 3,
        x: 270,
        y: 360,
        shield: 0,
        maxShield: 0,
        surgeTicksLeft: 30,
      });
      const road = 0x333845;
      const bulwCyan2 = blendOverBg(0x38bdf8, 0.12, blendOverBg(0x38bdf8, 0.12, road));
      const bulwGold2 = blendOverBg(0xfbbf24, 0.12, blendOverBg(0xfbbf24, 0.12, road));
      const stripe = 0x685434;
      const worstBgs = [road, bulwCyan2, bulwGold2, stripe];

      let prevOuterLum = -1;
      let prevInnerLum = -1;
      for (const fi of [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, boss.x, boss.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        const streakRects = s.worldGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            (o.y ?? 999) < boss.y - boss.radius &&
            (Math.abs((o.w ?? 0) - 3.2) < 0.05 || Math.abs((o.w ?? 0) - 1.8) < 0.05),
        );
        const outerRect = streakRects.find((o) => Math.abs((o.w ?? 0) - 3.2) < 0.05);
        const innerRect = streakRects.find((o) => Math.abs((o.w ?? 0) - 1.8) < 0.05);
        expect(outerRect, `fi=${fi}: outer 3.2px surge streak exists`).toBeDefined();
        expect(innerRect, `fi=${fi}: inner 1.8px surge streak exists`).toBeDefined();
        for (const bg of worstBgs) {
          expect(
            blendedContrastRatio(outerRect!.color!, outerRect!.alpha ?? 1, bg),
            `fi=${fi} outer CR vs 0x${bg.toString(16)} >= 3.2:1`,
          ).toBeGreaterThanOrEqual(3.2);
          expect(
            blendedContrastRatio(innerRect!.color!, innerRect!.alpha ?? 1, bg),
            `fi=${fi} inner CR vs 0x${bg.toString(16)} >= 3.5:1`,
          ).toBeGreaterThanOrEqual(3.5);
        }
        const outerLum = relativeLuminance(blendOverBg(outerRect!.color!, outerRect!.alpha ?? 1, road));
        const innerLum = relativeLuminance(blendOverBg(innerRect!.color!, innerRect!.alpha ?? 1, road));
        if (prevOuterLum >= 0) {
          expect(outerLum, `fi=${fi}: outer luminance monotonic`).toBeGreaterThanOrEqual(prevOuterLum - 1e-6);
          expect(innerLum, `fi=${fi}: inner luminance monotonic`).toBeGreaterThanOrEqual(prevInnerLum - 1e-6);
        }
        prevOuterLum = outerLum;
        prevInnerLum = innerLum;
      }
    });
  });

  describe('Commit #44 (R20 Audit Closure): Pass 2/3 z-order separation & Canvas2D highway clipping', () => {
    it('1. [R20-3] renders non-Boss expansion markers on depth-10 worldGfx BEFORE Pass 3 Boss (0 grunt marker leak onto depth-20 fxGfx), while Boss markers render on fxGfx', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const taggedGrunt = makeIronspineAsher({
        id: 4401,
        isBoss: false,
        kind: 'cinder-dart',
        archetype: 'sprinter',
        x: 270,
        y: 360,
        radius: 17,
        emberChargeCount: 3,
        ruptureMarkTicksLeft: 30,
        arcAnchorTicksLeft: 30,
      });
      const overlappingBoss = makeBreachfangAsher({
        id: 4402,
        formIndex: 1,
        x: 270,
        y: 360,
        entranceComplete: true,
        emberChargeCount: 0,
        ruptureMarkTicksLeft: 0,
        arcAnchorTicksLeft: 0,
      });
      s.aimX = 270;
      s.aimY = 760;
      s.sim.ashers = [taggedGrunt, overlappingBoss];
      (s as unknown as { renderInterp: { snap: (sim: unknown) => void } }).renderInterp.snap(s.sim);
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);

      const gruntFxTrisNearBoss = s.fxGfx.ops.filter(
        (o) => o.op === 'tri' && Math.abs((o.y ?? -999) - overlappingBoss.y) <= 60,
      );
      expect(
        gruntFxTrisNearBoss.length,
        '[R20-3] overlapping tagged grunt emits ZERO depth-20 fxGfx triangles above Boss',
      ).toBe(0);

      // Control: when Boss itself carries expansion markers, Boss's own markers still render on depth-20 fxGfx
      overlappingBoss.emberChargeCount = 2;
      overlappingBoss.ruptureMarkTicksLeft = 30;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const bossOwnFxTris = s.fxGfx.ops.filter(
        (o) => o.op === 'tri' && Math.abs((o.y ?? -999) - overlappingBoss.y) <= 75,
      );
      expect(
        bossOwnFxTris.length,
        'Boss own expansion markers still render cleanly on depth-20 fxGfx',
      ).toBeGreaterThan(0);
    });

    it('2. [R20-4] clips Canvas2D fallback lunge_surge streaks, dorsal spikes, and lunge chevrons strictly inside WORLD_HIGHWAY_CLIP_BOUNDS', () => {
      const s = attachSceneMocks(new AshtideScene(), false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // 2A. lunge_surge speed streaks near top highway edge (y = 155 -> cy - r*2.95 would be ~10 without clipping!)
      const surgeTop = makeBreachfangAsher({
        id: 4403,
        formIndex: 3,
        x: 270,
        y: 155,
        shield: 0,
        maxShield: 0,
        surgeTicksLeft: 25,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, surgeTop, 270, 155, 1, 'elite');
      expect(s.worldGfx.pathYs.length).toBeGreaterThan(0);
      for (const py of s.worldGfx.pathYs) {
        expect(py, 'Canvas2D lunge_surge streak & crown spike Y >= TOP_ENGAGE_Y').toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(py, 'Canvas2D lunge_surge streak & crown spike Y <= DEFENSE_LINE_Y').toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
      for (const px of s.worldGfx.pathXs) {
        expect(px, 'Canvas2D lunge_surge streak X >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px, 'Canvas2D lunge_surge streak X <= ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }

      // 2B. lunge_surge chevrons hugging left highway wall (cx = ROAD_LEFT + 12 -> cx - r*0.58 would exit left guardrail!)
      const wallLunge = makeIronspineAsher({
        id: 4404,
        formIndex: 3,
        x: ROAD_LEFT + 12,
        y: 155,
        shield: 0,
        maxShield: 0,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 45,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, wallLunge, ROAD_LEFT + 12, 155, 1, 'elite');
      expect(s.worldGfx.pathXs.length).toBeGreaterThan(0);
      for (const px of s.worldGfx.pathXs) {
        expect(px, 'Canvas2D lunge_surge chevron & dorsal spike X >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px, 'Canvas2D lunge_surge chevron & dorsal spike X <= ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
      for (const py of s.worldGfx.pathYs) {
        expect(py, 'Canvas2D lunge_surge chevron & dorsal spike Y >= TOP_ENGAGE_Y').toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(py, 'Canvas2D lunge_surge chevron & dorsal spike Y <= DEFENSE_LINE_Y').toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    });
  });

  describe('Commit #45: R21 Canvas2D Breachfang fangs & Ashencrown spires highway clipping', () => {
    it('1. [R21-1] clips Breachfang Canvas2D molten pincer fang blades strictly <= DEFENSE_LINE_Y at melee contact (y = 820)', () => {
      const s = attachSceneMocks(new AshtideScene(), false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const meleeBreachfang = makeBreachfangAsher({
        id: 4501,
        formIndex: 3,
        x: 270,
        y: DEFENSE_LINE_Y,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, meleeBreachfang, 270, DEFENSE_LINE_Y, 1, 'elite');
      expect(s.worldGfx.pathYs.length).toBeGreaterThan(0);
      for (const py of s.worldGfx.pathYs) {
        expect(py, '[R21-1] Canvas2D Breachfang fang Y <= DEFENSE_LINE_Y').toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        expect(py, '[R21-1] Canvas2D Breachfang fang Y >= TOP_ENGAGE_Y').toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      }
      for (const px of s.worldGfx.pathXs) {
        expect(px, '[R21-1] Canvas2D Breachfang fang X >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px, '[R21-1] Canvas2D Breachfang fang X <= ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
    });

    it('2. [R21-2] clips Ashencrown Canvas2D drawAshencrownSpire crown petals strictly >= TOP_ENGAGE_Y during walk-in (y = 128)', () => {
      const s = attachSceneMocks(new AshtideScene(), false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const walkInAshen = makeAshencrownAsher({
        id: 4502,
        formIndex: 3,
        x: 270,
        y: 128,
        shield: 0,
        maxShield: 0,
        entranceComplete: false,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, walkInAshen, 270, 128, 1, 'elite');
      expect(s.worldGfx.pathYs.length).toBeGreaterThan(0);
      for (const py of s.worldGfx.pathYs) {
        expect(py, '[R21-2] Canvas2D Ashencrown spire Y >= TOP_ENGAGE_Y').toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(py, '[R21-2] Canvas2D Ashencrown spire Y <= DEFENSE_LINE_Y').toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
      for (const px of s.worldGfx.pathXs) {
        expect(px, '[R21-2] Canvas2D Ashencrown spire X >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px, '[R21-2] Canvas2D Ashencrown spire X <= ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
    });
  });

  describe('Commit #48: R23 Canvas2D Ironspine spikes / lunge_surge chevrons parity & Boss HUD/Law-Badge telegraph top clip', () => {
    it('1. [R23-4a] Canvas2D Ironspine dorsal crown spikes use Sutherland-Hodgman fillClippedTriangleCanvas2D (exact y=66 intersection width, not vertex-clamped apex) and generic warden omits extra spike strokePath', () => {
      const s = attachSceneMocks(new AshtideScene(), false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      // Generic non-Ironspine warden near top edge (y=112, r=44): WebGL emits NO spike stroke; Canvas2D must match
      const genericWarden = makeIronspineAsher({
        id: 4801,
        kind: 'warden',
        tidebringerId: undefined,
        formIndex: 1,
        x: 270,
        y: 112,
        radius: 44,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, genericWarden, 270, 112, 1, 'elite');
      // Generic warden uses crownStroke=0xf97316; WebGL omits spike strokes when !isIronspine -> Canvas2D must match (0 spike strokes of 0xf97316)
      const genericSpikeStrokes = s.worldGfx.ops.filter(
        (op) => op.op === 'strokePath' && op.color === 0xf97316,
      );
      expect(
        genericSpikeStrokes.length,
        '[R23-4a] generic warden Canvas2D crown spikes must match WebGL (zero 0xf97316 spike strokePath)',
      ).toBe(0);

      // Ironspine Form 3 near TOP_ENGAGE_Y=74 (y=123, r=44, crownLift=1.28 -> tipY=66.68 < 74, baseY=85.16 > 74):
      // True clipped spike at y=74 has TWO distinct intersection X coords (sx ± ~2.61), NOT a single vertex-clamped apex sx!
      const ironP3 = makeIronspineAsher({
        id: 4802,
        kind: 'tidebringer-ironspine',
        tidebringerId: 'tidebringer-ironspine',
        formIndex: 3,
        x: 270,
        y: 123,
        radius: 44,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ironP3, 270, 123, 1, 'elite');
      // Center spike sx=270: check path points sitting on clip edge y≈TOP_ENGAGE_Y near x=270
      const topClipXsNearCenter: number[] = [];
      for (let i = 0; i < s.worldGfx.pathXs.length; i += 1) {
        const px = s.worldGfx.pathXs[i]!;
        const py = s.worldGfx.pathYs[i]!;
        if (Math.abs(py - TOP_ENGAGE_Y) < 0.05 && Math.abs(px - 270) < 6) {
          topClipXsNearCenter.push(px);
        }
      }
      // True Sutherland-Hodgman clip produces sx - dx and sx + dx (both != 270), NEVER the raw clamped apex x=270
      expect(
        topClipXsNearCenter.some((x) => Math.abs(x - 270) > 1.5),
        '[R23-4a] clipped Ironspine center crown spike must intersect TOP_ENGAGE_Y at true sloped edges, not clamped apex x=270',
      ).toBe(true);
    });

    it('2. [R23-4b] Canvas2D lunge_surge chevrons route through Liang-Barsky fillThickLineFast (zero bent guardrail vertices and clips partially-visible bottom chevron instead of dropping)', () => {
      const s = attachSceneMocks(new AshtideScene(), false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      // Canonical colossal Breachfang (radius=49, r=49, interruptArcR=80) at y=710 (lungeTerminusCenterY=786.95 < 820, lungeTerminusFrontY=820):
      // Chevron 0 sits at 800..812 (<= maxChevTipY=814) and left leg lx=47.58 clips cleanly at ROAD_LEFT via Liang-Barsky!
      const breachLunge = makeBreachfangAsher({
        id: 4803,
        formIndex: 3,
        radius: 49,
        x: 76,
        y: 710,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, breachLunge, 76, 710, 1, 'elite');
      for (const px of s.worldGfx.pathXs) {
        expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
      for (const py of s.worldGfx.pathYs) {
        expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
      const hasChevronNearWall = s.worldGfx.pathYs.some((py) => py >= 811 && py <= DEFENSE_LINE_Y + 1e-4);
      expect(
        hasChevronNearWall,
        '[R23-4b] Canvas2D lunge_surge chevron straddling y=820 must clip cleanly via fillThickLineFast instead of dropping',
      ).toBe(true);
    });

    it('3. [R23-4c] clips Boss heat_flare / ranged_barrage / lunge_surge telegraph rings strictly below active Top Boss HP Bar (y>=110) and Live Law Badge (y>=131)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      (s as unknown as { bossBarBoundsApplied: boolean }).bossBarBoundsApplied = true;
      (s as unknown as { bossLawBadgeVisible: boolean }).bossLawBadgeVisible = true;
      // Place T20 Ashencrown at engage floor y=181 with heat_flare overheat danger ring (dangerRingR = 51+36 = 87 -> top y = 94 < 131!)
      s.sim.turret.heat = s.sim.turret.spec.maxHeat - 4;
      const ashenFlare = makeAshencrownAsher({
        id: 4804,
        formIndex: 1,
        x: 270,
        y: 181,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 54,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ashenFlare, 270, 181, 1, 'elite');
      // Filter triangles drawn by the heat_flare danger ring (0xff9494..0xffb4be) and shrinking amber ring (0xf59e0b..0xfef08a)
      const flareRingTris = s.worldGfx.ops.filter(
        (op) => op.op === 'tri' && (op.color === 0xffb4be || op.color === 0xff9494),
      );
      expect(flareRingTris.length).toBeGreaterThan(0);
      for (const tri of flareRingTris) {
        const minTriY = Math.min(tri.y ?? 999, tri.y1 ?? 999, tri.y2 ?? 999);
        expect(
          minTriY,
          '[R23-4c] Ashencrown heat_flare overheat ring must clip cleanly below Live Law Badge (y>=131)',
        ).toBeGreaterThanOrEqual(131 - 1e-4);
      }

      // Also verify ranged_barrage ring with Boss HP bar active (no Law Badge -> y>=110) by diffing ops vs non-telegraphing baseline
      (s as unknown as { bossLawBadgeVisible: boolean }).bossLawBadgeVisible = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const veilBase = makeVeilcasterAsher({
        id: 4805,
        formIndex: 2,
        x: 270,
        y: 154,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: null,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, veilBase, 270, 154, 1, 'elite');
      const baseOpCount = s.worldGfx.ops.length;

      const veilBarrage = makeVeilcasterAsher({
        id: 4805,
        formIndex: 2,
        x: 270,
        y: 154, // r~50, barrage ring R~60 -> top y~94 < 110!
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 57,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, veilBarrage, 270, 154, 1, 'elite');
      // Inspect exclusively the telegraph ops emitted AFTER the Boss hull/body baseline
      const barrageTeleOps = s.worldGfx.ops.slice(baseOpCount).filter((op) => op.op === 'tri');
      expect(barrageTeleOps.length).toBeGreaterThan(0);
      for (const tri of barrageTeleOps) {
        const minTriY = Math.min(tri.y ?? 999, tri.y1 ?? 999, tri.y2 ?? 999);
        expect(
          minTriY,
          '[R23-4c] Veilcaster ranged_barrage telegraph ring must clip cleanly below Top Boss HP Bar (y>=110)',
        ).toBeGreaterThanOrEqual(110 - 1e-4);
      }
    });
  });

  describe('Commit #49: Boss Flank-Escort Deployment Cue (#9 ash-warder & #10 flare-skitter)', () => {
    interface FlankCuePoolEntry {
      active: boolean;
      sx: number;
      sy: number;
      tx: number;
      ty: number;
      targetRadius: number;
      isWarder: boolean;
      bright: boolean;
      elapsedMs: number;
      lifeMs: number;
    }

    it('1. emits flank deployment cues exclusively for newly spawned #9/#10 escorts, expires at 360ms, resets cleanly, and clips below active Boss HUD / Live Law Badge on WebGL & Canvas2D', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCuePool: FlankCuePoolEntry[];
        capturePreStepAsherSnapshots: () => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, hitstop: number) => void;
        drawBossFlankCues: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
        resetExpansionFxPools: () => void;
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
      };
      expect(internals.bossFlankCuePool.length, 'fixed 8-slot bossFlankCuePool').toBe(8);

      const ashen = makeAshencrownAsher({ id: 4900, formIndex: 2, x: 270, y: 181, radius: 51 });
      const oldWarder: Asher = {
        ...makeTetheredHusk(4901, 4900, 166, 187),
        kind: 'ash-warder',
        archetype: 'armored',
        radius: 20,
      };
      const ignoredSpitter: Asher = {
        ...makeTetheredHusk(4902, 4900, 270, 220),
        kind: 'ember-spitter',
        archetype: 'spitter',
        radius: 13,
      };
      s.sim.ashers = [ashen, oldWarder, ignoredSpitter];
      // Snapshot pre-step ashers so oldWarder is recognized as pre-existing
      internals.capturePreStepAsherSnapshots();

      // Append freshly summoned right-flank #9 ash-warder on tick 100
      const newWarder: Asher = {
        ...makeTetheredHusk(4903, 4900, 374, 187),
        kind: 'ash-warder',
        archetype: 'armored',
        radius: 20,
      };
      s.sim.ashers.push(newWarder);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 100,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 1,
        },
      ]);

      const activeAfterWarder = internals.bossFlankCuePool.filter((e) => e.active);
      expect(activeAfterWarder.length, 'only the newly spawned #9 ash-warder spawns a flank cue').toBe(1);
      expect(activeAfterWarder[0]!.isWarder).toBe(true);
      expect(activeAfterWarder[0]!.tx).toBe(374);
      expect(activeAfterWarder[0]!.sx).toBeGreaterThan(ashen.x);
      expect(activeAfterWarder[0]!.bright).toBe(true);

      // Draw near Live Law Badge (y=131): every WebGL triangle must stay >= 131 & inside highway bounds, with 0 strokePath
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = true;
      activeAfterWarder[0]!.sy = 140;
      activeAfterWarder[0]!.ty = 140;
      internals.updateVisualEffects(100, 100, 0);
      expect(activeAfterWarder[0]!.active).toBe(true);
      s.fxGfx.clear();
      internals.drawBossFlankCues(s.fxGfx, true, 1);
      expect(s.fxGfx.strokePathCount, 'WebGL zero strokePath on flank deploy cue').toBe(0);
      const cueTris = s.fxGfx.ops.filter((op) => op.op === 'tri');
      expect(cueTris.length).toBeGreaterThan(0);
      for (const tri of cueTris) {
        const minY = Math.min(tri.y ?? 999, tri.y1 ?? 999, tri.y2 ?? 999);
        const maxY = Math.max(tri.y ?? -999, tri.y1 ?? -999, tri.y2 ?? -999);
        const minX = Math.min(tri.x ?? 999, tri.x1 ?? 999, tri.x2 ?? 999);
        const maxX = Math.max(tri.x ?? -999, tri.x1 ?? -999, tri.x2 ?? -999);
        expect(minY, 'flank cue clips strictly below Live Law Badge (y>=131)').toBeGreaterThanOrEqual(131 - 1e-4);
        expect(maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        expect(minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }

      // Canvas2D fallback also clips strictly inside bounds
      const c2dGfx = new AuditMockGraphics(false);
      internals.drawBossFlankCues(c2dGfx, true, 1);
      expect(c2dGfx.pathYs.length).toBeGreaterThan(0);
      for (const py of c2dGfx.pathYs) {
        expect(py).toBeGreaterThanOrEqual(131 - 1e-4);
        expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
      for (const px of c2dGfx.pathXs) {
        expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }

      // Advancing past 360ms life expires the cue cleanly
      internals.updateVisualEffects(265, 265, 0);
      expect(internals.bossFlankCuePool.filter((e) => e.active).length).toBe(0);

      // Re-spawn and verify resetExpansionFxPools clears active cues immediately
      activeAfterWarder[0]!.active = true;
      internals.resetExpansionFxPools();
      expect(internals.bossFlankCuePool.filter((e) => e.active).length).toBe(0);
    });

    it('2. satisfies WCAG >= 3.0:1 and strict 8-tier Flash monotonicity across all 7 highway/aura surfaces for both #9 cyan-steel & #10 ember-amber cues', () => {
      const surfaces = [
        0x181c23, // dark edge
        0x25282f, // asphalt
        0x333845, // lane dash
        0x685434, // centerline
        0x34566d, // 2x Bulwark cyan
        0x60563e, // 2x Bulwark gold
        0x316165, // 2x Warder aura
      ];
      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0];
      const lerpHex = (a: number, b: number, t: number): number => {
        const ar = (a >>> 16) & 0xff;
        const ag = (a >>> 8) & 0xff;
        const ab = a & 0xff;
        const br = (b >>> 16) & 0xff;
        const bg = (b >>> 8) & 0xff;
        const bb = b & 0xff;
        return (
          (Math.round(ar + (br - ar) * t) << 16) |
          (Math.round(ag + (bg - ag) * t) << 8) |
          Math.round(ab + (bb - ab) * t)
        );
      };

      const palettes = [
        { label: '#9 ash-warder', low: 0x7be0f2, high: 0xcffafe },
        { label: '#10 flare-skitter', low: 0xf5b342, high: 0xfde047 },
      ];
      for (const pal of palettes) {
        for (const bg of surfaces) {
          let prevLum = -1;
          const backedBg = blendOverBg(0x0d1015, 0.78, bg);
          for (const fi of tiers) {
            const color = fi > 0 ? lerpHex(pal.low, pal.high, fi) : pal.low;
            const alpha = 0.9 + 0.08 * fi;
            const blendedBare = blendOverBg(color, alpha, bg);
            const blendedBacked = blendOverBg(color, alpha, backedBg);
            const crBare = wcagContrastRatio(blendedBare, bg);
            const crBacked = wcagContrastRatio(blendedBacked, bg);
            expect(crBare, `${pal.label} bare CR >= 3.0 at fi=${fi} over 0x${bg.toString(16)}`).toBeGreaterThanOrEqual(3.0);
            expect(crBacked, `${pal.label} backed CR >= 3.0 at fi=${fi} over 0x${bg.toString(16)}`).toBeGreaterThanOrEqual(3.0);
            const lum = relativeLuminance(blendedBare);
            expect(lum, `${pal.label} monotonic luminance at fi=${fi}`).toBeGreaterThanOrEqual(prevLum - 1e-6);
            prevLum = lum;
          }
        }
      }
    });

    it('3. shares 340ms anti-strobe bright window across same-tick dual escorts (T15 P2) while throttling <340ms repeats to calm trim (|dL| < 0.09, zero dark backing)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCuePool: FlankCuePoolEntry[];
        bossFlankCueBrightCooldownMs: number;
        capturePreStepAsherSnapshots: () => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, hitstop: number) => void;
        drawBossFlankCues: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
      };
      const breach = makeBreachfangAsher({ id: 4910, formIndex: 2, x: 270, y: 360, radius: 49 });
      s.sim.ashers = [breach];
      internals.capturePreStepAsherSnapshots();

      // Same-tick dual flare-skitter summon (T15 P2 onEnterCount: 2) -> BOTH share bright=true!
      const skL: Asher = { ...makeTetheredHusk(4911, 4910, 172, 366), kind: 'flare-skitter', archetype: 'sprinter', radius: 11 };
      const skR: Asher = { ...makeTetheredHusk(4912, 4910, 368, 366), kind: 'flare-skitter', archetype: 'sprinter', radius: 11 };
      s.sim.ashers.push(skL, skR);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 200,
          targetId: breach.id,
          kind: breach.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: breach.x,
          y: breach.y,
          value: 2,
        },
      ]);
      const dualCues = internals.bossFlankCuePool.filter((e) => e.active);
      expect(dualCues.length).toBe(2);
      expect(dualCues.every((e) => e.bright), 'same-tick dual flank escorts share bright=true').toBe(true);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(340);

      // Repeat summon 100ms later (< 340ms cooldown via real updateVisualEffects decay) -> throttled to bright=false with ZERO 0x0d1015 dark backing
      internals.updateVisualEffects(100, 100, 0);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(240);
      for (const e of internals.bossFlankCuePool) e.active = false;
      internals.capturePreStepAsherSnapshots();
      const sk3: Asher = { ...makeTetheredHusk(4913, 4910, 172, 366), kind: 'flare-skitter', archetype: 'sprinter', radius: 11 };
      s.sim.ashers.push(sk3);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 206,
          targetId: breach.id,
          kind: breach.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: breach.x,
          y: breach.y,
          value: 1,
        },
      ]);
      const throttledCues = internals.bossFlankCuePool.filter((e) => e.active);
      expect(throttledCues.length).toBe(1);
      expect(throttledCues[0]!.bright, '<340ms repeat throttles to bright=false').toBe(false);
      s.fxGfx.clear();
      internals.drawBossFlankCues(s.fxGfx, true, 1);
      const darkBackingOps = s.fxGfx.ops.filter((op) => op.color === 0x0d1015);
      expect(darkBackingOps.length, 'throttled flank cue omits 0x0d1015 dark backing').toBe(0);

      // Verify throttled trim |ΔL| < 0.09 across all 7 surfaces for both #9 and #10
      const surfaces = [0x181c23, 0x25282f, 0x333845, 0x685434, 0x34566d, 0x60563e, 0x316165];
      for (const bg of surfaces) {
        const bgLum = relativeLuminance(bg);
        const wDelta = Math.abs(relativeLuminance(blendOverBg(0x60bcd8, 0.3, bg)) - bgLum);
        const sDelta = Math.abs(relativeLuminance(blendOverBg(0xd4a56a, 0.32, bg)) - bgLum);
        expect(wDelta, '#9 throttled |dL| < 0.09').toBeLessThan(0.09);
        expect(sDelta, '#10 throttled |dL| < 0.09').toBeLessThan(0.09);
      }

      // After remaining 240ms cooldown expires via real updateVisualEffects, next summon re-arms bright=true
      internals.updateVisualEffects(245, 245, 0);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(0);
      for (const e of internals.bossFlankCuePool) e.active = false;
      internals.capturePreStepAsherSnapshots();
      const sk4: Asher = { ...makeTetheredHusk(4914, 4910, 368, 366), kind: 'flare-skitter', archetype: 'sprinter', radius: 11 };
      s.sim.ashers.push(sk4);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 230,
          targetId: breach.id,
          kind: breach.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: breach.x,
          y: breach.y,
          value: 1,
        },
      ]);
      const rearmedCues = internals.bossFlankCuePool.filter((e) => e.active);
      expect(rearmedCues.length).toBe(1);
      expect(rearmedCues[0]!.bright, '>=340ms re-arms bright=true').toBe(true);
    });
  });

  describe('Commit #50: [R24-1] Enraged #12 kiln-ram wake chevrons under Boss HP Bar / Live Law Badge', () => {
    it('passes Boss HUD barSafeTopY into computeAsherBarLayout for enraged #12 kiln-ram wake chevrons so flipped-below HP bars keep chevrons visible below y=109 / y=130', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const internals = s as unknown as {
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
      };

      // Case A: T15 Boss HP Bar active (overlayClip.minY=109, barSafeTopY=110), enraged kiln-ram (r=18) at y=144
      // Real HP bar flips below hull (barY=172), freeing y=114 above hull -> wake chevrons MUST emit visible 0xe5a432 triangles!
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = false;
      const ramT15: Asher = {
        ...makeTetheredHusk(5001, 0, 270, 144),
        kind: 'kiln-ram',
        archetype: 'armored',
        radius: 18,
        hp: 80,
        maxHp: 200,
        shield: 0,
        maxShield: 0,
        enraged: true,
        summonerBossId: undefined,
      };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ramT15, 270, 144, 1, 'normal');
      const t15WakeTris = s.worldGfx.ops.filter(
        (op) =>
          op.op === 'tri' &&
          op.color === 0xe5a432 &&
          Math.max(op.y ?? -999, op.y1 ?? -999, op.y2 ?? -999) < 144 - 18,
      );
      expect(
        t15WakeTris.length,
        '[R24-1] enraged kiln-ram wake chevrons must remain visible below T15 Boss HP Bar (y>=109) when HP bar flips below',
      ).toBeGreaterThan(0);

      // Case B: T20 Live Law Badge active (overlayClip.minY=130, barSafeTopY=131), enraged kiln-ram (r=18) at y=165
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = true;
      const ramT20: Asher = { ...ramT15, id: 5002, y: 165 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ramT20, 270, 165, 1, 'normal');
      const t20WakeTris = s.worldGfx.ops.filter(
        (op) =>
          op.op === 'tri' &&
          op.color === 0xe5a432 &&
          Math.max(op.y ?? -999, op.y1 ?? -999, op.y2 ?? -999) < 165 - 18,
      );
      expect(
        t20WakeTris.length,
        '[R24-1] enraged kiln-ram wake chevrons must remain visible below T20 Live Law Badge (y>=130) when HP bar flips below',
      ).toBeGreaterThan(0);
    });
  });

  describe('Commit #51: T10 Veilcaster flank deploy cues & T20 Live Law Badge decree sweep', () => {
    interface FlankCuePoolEntryV2 {
      active: boolean;
      sx: number;
      sy: number;
      tx: number;
      ty: number;
      targetRadius: number;
      isWarder: boolean;
      cueKind: 0 | 1 | 2 | 3;
      bright: boolean;
      elapsedMs: number;
      lifeMs: number;
    }

    it('1. extends bossFlankCuePool to T10 Veilcaster fissure-husk (cueKind=2 ice-cyan) & ember-spitter (cueKind=3 amber-gold) with WebGL zero-strokePath, Canvas2D HUD clip, and non-Veilcaster scoping', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCuePool: FlankCuePoolEntryV2[];
        capturePreStepAsherSnapshots: () => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, hitstop: number) => void;
        drawBossFlankCues: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
      };
      expect(internals.bossFlankCuePool.length, 'fixed 8-slot pool').toBe(8);

      const veil = makeVeilcasterAsher({ id: 5100, formIndex: 1, x: 270, y: 185, radius: 40 });
      const oldHusk = makeTetheredHusk(5101, 5100, 194, 190);
      s.sim.ashers = [veil, oldHusk];
      internals.capturePreStepAsherSnapshots();

      // Newly summoned Veilcaster P1 tethered fissure-husk -> cueKind=2 (ice-cyan 0x7dd3fc->0xe0f2fe)
      const newHusk = makeTetheredHusk(5102, 5100, 346, 190);
      s.sim.ashers.push(newHusk);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 100,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 1,
        },
      ]);

      const huskCues = internals.bossFlankCuePool.filter((e) => e.active);
      expect(huskCues.length, 'only newly summoned fissure-husk activates cue').toBe(1);
      expect(huskCues[0]!.cueKind).toBe(2);
      expect(huskCues[0]!.isWarder).toBe(false);
      expect(huskCues[0]!.bright).toBe(true);
      expect(huskCues[0]!.tx).toBe(346);

      // Draw near T10 Boss HP Bar (y=110) on WebGL & Canvas2D: zero strokePath, clipped inside bounds, ice-cyan color
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = false;
      huskCues[0]!.sy = 118;
      huskCues[0]!.ty = 118;
      internals.updateVisualEffects(100, 100, 0);
      s.fxGfx.clear();
      internals.drawBossFlankCues(s.fxGfx, false, 0);
      expect(s.fxGfx.strokePathCount, 'WebGL zero strokePath for T10 husk cue').toBe(0);
      const huskTris = s.fxGfx.ops.filter((op) => op.op === 'tri');
      expect(huskTris.length).toBeGreaterThan(0);
      expect(huskTris.some((op) => op.color === 0x7dd3fc), 'uses ice-cyan 0x7dd3fc at fi=0').toBe(true);
      for (const tri of huskTris) {
        const minY = Math.min(tri.y ?? 999, tri.y1 ?? 999, tri.y2 ?? 999);
        const maxY = Math.max(tri.y ?? -999, tri.y1 ?? -999, tri.y2 ?? -999);
        const minX = Math.min(tri.x ?? 999, tri.x1 ?? 999, tri.x2 ?? 999);
        const maxX = Math.max(tri.x ?? -999, tri.x1 ?? -999, tri.x2 ?? -999);
        expect(minY).toBeGreaterThanOrEqual(110 - 1e-4);
        expect(maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        expect(minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
      const c2dGfx = new AuditMockGraphics(false);
      internals.drawBossFlankCues(c2dGfx, true, 1);
      expect(c2dGfx.pathYs.length).toBeGreaterThan(0);
      for (const py of c2dGfx.pathYs) {
        expect(py).toBeGreaterThanOrEqual(110 - 1e-4);
        expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
      for (const px of c2dGfx.pathXs) {
        expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }

      // Advance past 360ms expiry + 340ms cooldown, then Veilcaster P2 ember-spitter summon -> cueKind=3 (amber-gold)
      internals.updateVisualEffects(300, 300, 0);
      expect(internals.bossFlankCuePool.filter((e) => e.active).length).toBe(0);
      veil.formIndex = 2;
      internals.capturePreStepAsherSnapshots();
      const newSpitter: Asher = {
        ...makeTetheredHusk(5103, 5100, 186, 195),
        kind: 'ember-spitter',
        archetype: 'spitter',
        radius: 13,
      };
      s.sim.ashers.push(newSpitter);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 200,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 1,
        },
      ]);
      const spitterCues = internals.bossFlankCuePool.filter((e) => e.active);
      expect(spitterCues.length).toBe(1);
      expect(spitterCues[0]!.cueKind).toBe(3);
      expect(spitterCues[0]!.bright).toBe(true);
      s.fxGfx.clear();
      internals.drawBossFlankCues(s.fxGfx, false, 0);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(
        s.fxGfx.ops.some((op) => op.op === 'tri' && op.color === 0xfbbf24),
        'uses amber-gold 0xfbbf24 at fi=0',
      ).toBe(true);

      // Scoping guard: non-Veilcaster (T5 Ironspine) summoning fissure-husk or ember-spitter does NOT emit flank cue
      for (const e of internals.bossFlankCuePool) e.active = false;
      const iron = makeIronspineAsher({ id: 5110, formIndex: 2, x: 270, y: 240, radius: 38 });
      s.sim.ashers = [iron];
      internals.capturePreStepAsherSnapshots();
      s.sim.ashers.push(
        makeTetheredHusk(5111, 5110, 190, 245),
        { ...makeTetheredHusk(5112, 5110, 350, 245), kind: 'ember-spitter', archetype: 'spitter', radius: 13 },
      );
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 300,
          targetId: iron.id,
          kind: iron.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: iron.x,
          y: iron.y,
          value: 2,
        },
      ]);
      expect(
        internals.bossFlankCuePool.filter((e) => e.active).length,
        'non-Veilcaster fissure-husk/ember-spitter summons do not trigger bossFlankCuePool',
      ).toBe(0);
    });

    it('2. satisfies WCAG >= 3.0:1, 8-tier Flash monotonicity, and 340ms anti-strobe (|dL| < 0.09, zero dark backing / zero bright tip dot) for T10 cues across all 7 surfaces', () => {
      const surfaces = [0x181c23, 0x25282f, 0x333845, 0x685434, 0x34566d, 0x60563e, 0x316165];
      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0];
      const lerpHex = (a: number, b: number, t: number): number => {
        const ar = (a >>> 16) & 0xff;
        const ag = (a >>> 8) & 0xff;
        const ab = a & 0xff;
        const br = (b >>> 16) & 0xff;
        const bg = (b >>> 8) & 0xff;
        const bb = b & 0xff;
        return (
          (Math.round(ar + (br - ar) * t) << 16) |
          (Math.round(ag + (bg - ag) * t) << 8) |
          Math.round(ab + (bb - ab) * t)
        );
      };

      const t10Palettes = [
        { label: 'T10 fissure-husk ice-cyan', low: 0x7dd3fc, high: 0xe0f2fe, calm: 0x5ea3cc, calmA: 0.3 },
        { label: 'T10 ember-spitter amber-gold', low: 0xfbbf24, high: 0xfef08a, calm: 0xd99a24, calmA: 0.3 },
      ];
      for (const pal of t10Palettes) {
        for (const bg of surfaces) {
          let prevLum = -1;
          const backedBg = blendOverBg(0x0d1015, 0.78, bg);
          for (const fi of tiers) {
            const color = fi > 0 ? lerpHex(pal.low, pal.high, fi) : pal.low;
            const alpha = 0.9 + 0.08 * fi;
            const blendedBare = blendOverBg(color, alpha, bg);
            const blendedBacked = blendOverBg(color, alpha, backedBg);
            expect(wcagContrastRatio(blendedBare, bg), `${pal.label} bare CR >= 3.0 at fi=${fi}`).toBeGreaterThanOrEqual(3.0);
            expect(wcagContrastRatio(blendedBacked, bg), `${pal.label} backed CR >= 3.0 at fi=${fi}`).toBeGreaterThanOrEqual(3.0);
            const lum = relativeLuminance(blendedBare);
            expect(lum, `${pal.label} monotonic lum at fi=${fi}`).toBeGreaterThanOrEqual(prevLum - 1e-6);
            prevLum = lum;
          }
          const calmDL = Math.abs(relativeLuminance(blendOverBg(pal.calm, pal.calmA, bg)) - relativeLuminance(bg));
          expect(calmDL, `${pal.label} calm |dL| < 0.09`).toBeLessThan(0.09);
        }
      }

      // Live 340ms anti-strobe check on Veilcaster dual P1 husks -> <340ms P2 spitter -> >=340ms re-arm
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCuePool: FlankCuePoolEntryV2[];
        bossFlankCueBrightCooldownMs: number;
        capturePreStepAsherSnapshots: () => void;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, hitstop: number) => void;
        drawBossFlankCues: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
      };
      const veil = makeVeilcasterAsher({ id: 5120, formIndex: 1, x: 270, y: 240, radius: 40 });
      s.sim.ashers = [veil];
      internals.capturePreStepAsherSnapshots();
      s.sim.ashers.push(makeTetheredHusk(5121, 5120, 194, 246), makeTetheredHusk(5122, 5120, 346, 246));
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 400,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 2,
        },
      ]);
      const p1Dual = internals.bossFlankCuePool.filter((e) => e.active);
      expect(p1Dual.length).toBe(2);
      expect(p1Dual.every((e) => e.bright && e.cueKind === 2)).toBe(true);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(340);

      // 110ms later (< 340ms) -> throttled spitter cue has bright=false, zero dark backing, zero bright tip dot
      internals.updateVisualEffects(110, 110, 0);
      for (const e of internals.bossFlankCuePool) e.active = false;
      internals.capturePreStepAsherSnapshots();
      s.sim.ashers.push({
        ...makeTetheredHusk(5123, 5120, 186, 250),
        kind: 'ember-spitter',
        archetype: 'spitter',
        radius: 13,
      });
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 407,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'summon',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 1,
        },
      ]);
      const throttled = internals.bossFlankCuePool.filter((e) => e.active);
      expect(throttled.length).toBe(1);
      expect(throttled[0]!.cueKind).toBe(3);
      expect(throttled[0]!.bright).toBe(false);
      s.fxGfx.clear();
      internals.drawBossFlankCues(s.fxGfx, true, 1);
      expect(s.fxGfx.ops.filter((op) => op.color === 0x0d1015).length, 'zero dark backing when !bright').toBe(0);
      expect(s.fxGfx.ops.some((op) => op.color === 0xd99a24), 'uses calm amber 0xd99a24 when !bright').toBe(true);
      // [R50-D2] Single non-overlapping 14-seg arrival ring = 28 tris (0 Bezier arc tris, 0 bright tip dot)
      expect(s.fxGfx.ops.filter((op) => op.op === 'tri').length).toBe(28);
    });

    it('3. arms T20 Ashencrown Live Law Badge decree sweep on rule_override (Law 1/2/3), sweeps left-to-right inside [lawX+4, lawX+lawW-4], passes 8-tier monotonicity and >= 7:1 text contrast', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossLawSweepMs: number;
        bossLawSweepBrightCooldownMs: number;
        bossLawSweepBright: boolean;
        bossLawSweepLawKind: 1 | 2 | 3;
      };
      s.sim.tide = 20;
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);
      const ashen = makeAshencrownAsher({ id: 5130, formIndex: 1, x: 270, y: 260, entranceComplete: true });
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      expect(s.bossLawBadgeVisible).toBe(true);

      const findSweepRect = (ops: DrawRecord[]): DrawRecord | undefined =>
        ops.find(
          (o) =>
            o.op === 'rect' &&
            o.y === 110 &&
            o.h === 18 &&
            (o.w ?? 0) > 0 &&
            (o.w ?? 0) < 420 &&
            o.color !== 0x0b0e14,
        );

      // Arm Law 1 decree sweep
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 500,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 1,
        },
      ]);
      expect(internals.bossLawSweepMs).toBe(480);
      expect(internals.bossLawSweepBright).toBe(true);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(340);
      expect(internals.bossLawSweepLawKind).toBe(1);

      // Verify left-to-right progress & strict [56, 484] x [110, 128] clipping across p=0.25, 0.50, 0.75
      const xs: number[] = [];
      for (const stepDt of [120, 120, 120]) {
        s.updateVisualEffects(stepDt, stepDt, 0);
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.hudGfx.strokePathCount).toBe(0);
        expect(s.hudGfx.strokeRectCount).toBe(0);
        const sweep = findSweepRect(s.hudGfx.ops);
        expect(sweep, `sweep rect drawn after +${stepDt}ms`).toBeDefined();
        expect(sweep!.x!).toBeGreaterThanOrEqual(56 - 1e-4);
        expect(sweep!.x! + sweep!.w!).toBeLessThanOrEqual(484 + 1e-4);
        xs.push(sweep!.x!);
      }
      expect(xs[0]!).toBeLessThan(xs[1]!);
      expect(xs[1]!).toBeLessThan(xs[2]!);

      // Expires cleanly after remaining 120ms (total 480ms)
      s.updateVisualEffects(125, 125, 0);
      expect(internals.bossLawSweepMs).toBe(0);
      expect(internals.bossLawSweepBright).toBe(false);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(findSweepRect(s.hudGfx.ops)).toBeUndefined();

      // Verify 8-tier Flash monotonicity & WCAG AAA >= 7:1 contrast for Law 1, Law 2, Law 3 (cold & hot) at peak (p=0.5)
      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0];
      const lawCases: Array<{ formIndex: 1 | 2 | 3; heatRatio: number; label: string }> = [
        { formIndex: 1, heatRatio: 0.2, label: 'Law 1' },
        { formIndex: 2, heatRatio: 0.2, label: 'Law 2' },
        { formIndex: 3, heatRatio: 0.2, label: 'Law 3 cold' },
        { formIndex: 3, heatRatio: 0.65, label: 'Law 3 hot' },
      ];
      for (const lc of lawCases) {
        ashen.formIndex = lc.formIndex;
        s.sim.turret.overheated = false;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * lc.heatRatio;
        let prevLum = -1;
        for (const fi of tiers) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
          internals.bossLawSweepMs = 240; // exact peak p=0.5 -> sin(pi/2)=1
          internals.bossLawSweepBright = true;
          internals.bossLawSweepLawKind = lc.formIndex;
          s.hudGfx.clear();
          s.drawBossHudAndWarning(s.hudGfx);
          const sweep = findSweepRect(s.hudGfx.ops);
          expect(sweep, `${lc.label} sweep present at fi=${fi}`).toBeDefined();
          expect(sweep!.x!).toBeGreaterThanOrEqual(56 - 1e-4);
          expect(sweep!.x! + sweep!.w!).toBeLessThanOrEqual(484 + 1e-4);
          if (fi === 0) {
            expect(sweep!.alpha, `${lc.label} Flash-OFF sweep alpha <= 0.16`).toBeLessThanOrEqual(0.16 + 1e-4);
          } else {
            expect(sweep!.alpha, `${lc.label} sweep alpha <= 0.30`).toBeLessThanOrEqual(0.30 + 1e-4);
          }
          const hotTint = s.hudGfx.ops.find((o) => o.op === 'rect' && o.x === 56 && o.y === 110 && o.w === 428);
          const baseUnderSweep = hotTint
            ? blendOverBg(hotTint.color, hotTint.alpha, BOSS_BAR_TROUGH_HEX)
            : BOSS_BAR_TROUGH_HEX;
          const sweptSurface = blendOverBg(sweep!.color, sweep!.alpha, baseUnderSweep);
          const lum = relativeLuminance(sweptSurface);
          expect(lum, `${lc.label} monotonic lum at fi=${fi}`).toBeGreaterThanOrEqual(prevLum - 1e-6);
          prevLum = lum;
          const crWhite = wcagContrastRatio(0xf4efe6, sweptSurface);
          expect(crWhite, `${lc.label} #f4efe6 CR >= 7.0 at fi=${fi}`).toBeGreaterThanOrEqual(7.0);
          if (lc.label !== 'Law 3 hot') {
            expect(crWhite, `${lc.label} #f4efe6 CR >= 8.0 at fi=${fi}`).toBeGreaterThanOrEqual(8.0);
          }
          const labelCssHex = Number.parseInt(s.bossLawBadgeLabel.style.color.replace('#', ''), 16);
          expect(wcagContrastRatio(labelCssHex, sweptSurface), `${lc.label} live text CR >= 7.0 at fi=${fi}`).toBeGreaterThanOrEqual(7.0);
        }
      }
    });

    it('4. enforces 340ms anti-strobe bright cooldown (<=0.12 alpha, |dL| < 0.09) and resets all 4 sweep fields on law exit, startNewRun(), and handleSceneCleanup()', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossLawSweepMs: number;
        bossLawSweepBrightCooldownMs: number;
        bossLawSweepBright: boolean;
        bossLawSweepLawKind: 1 | 2 | 3;
      };
      s.sim.tide = 20;
      const ashen = makeAshencrownAsher({ id: 5140, formIndex: 1, x: 270, y: 260, entranceComplete: true });
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);

      // First rule_override -> bright=true, cooldown=340ms
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 600,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 1,
        },
      ]);
      expect(internals.bossLawSweepBright).toBe(true);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(340);

      // Second rule_override 100ms later (< 340ms) -> throttled to bright=false, alpha <= 0.12, |dL| < 0.09
      s.updateVisualEffects(100, 100, 0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(240);
      ashen.formIndex = 2;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 606,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 2,
        },
      ]);
      expect(internals.bossLawSweepMs).toBe(480);
      expect(internals.bossLawSweepLawKind).toBe(2);
      expect(internals.bossLawSweepBright).toBe(false);

      // Sample throttled sweep at peak p=0.5 under 100% Flash
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      internals.bossLawSweepMs = 240;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const throttledSweep = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.y === 110 && o.h === 18 && (o.w ?? 0) > 0 && (o.w ?? 0) < 420 && o.color !== 0x0b0e14,
      );
      expect(throttledSweep).toBeDefined();
      expect(throttledSweep!.alpha).toBeLessThanOrEqual(0.12 + 1e-4);
      const throttledDL = Math.abs(
        relativeLuminance(blendOverBg(throttledSweep!.color, throttledSweep!.alpha, BOSS_BAR_TROUGH_HEX)) -
          relativeLuminance(BOSS_BAR_TROUGH_HEX),
      );
      expect(throttledDL, 'throttled law sweep |dL| < 0.09').toBeLessThan(0.09);

      // After remaining 240ms cooldown decays, Law 3 re-arms bright=true
      s.updateVisualEffects(245, 245, 0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(0);
      ashen.formIndex = 3;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 630,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 3,
        },
      ]);
      expect(internals.bossLawSweepBright).toBe(true);
      expect(internals.bossLawSweepLawKind).toBe(3);

      // Law exit (Boss dies -> !liveLawActive) clears active sweep while preserving anti-strobe bright cooldown ([R29-R3])
      s.sim.ashers = [];
      s.updateVisualEffects(16, 16, 0);
      expect(internals.bossLawSweepMs).toBe(0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(324);
      expect(internals.bossLawSweepBright).toBe(false);
      expect(internals.bossLawSweepLawKind).toBe(1);
      // Cooldown continues draining monotonically to 0 even with bossLawSweepMs === 0
      s.updateVisualEffects(324, 324, 0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(0);

      // startNewRun() clears all 4 fields cleanly
      internals.bossLawSweepMs = 300;
      internals.bossLawSweepBrightCooldownMs = 200;
      internals.bossLawSweepBright = true;
      internals.bossLawSweepLawKind = 3;
      s.startNewRun(12345);
      expect(internals.bossLawSweepMs).toBe(0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(0);
      expect(internals.bossLawSweepBright).toBe(false);
      expect(internals.bossLawSweepLawKind).toBe(1);

      // handleSceneCleanup() clears all 4 fields cleanly
      internals.bossLawSweepMs = 300;
      internals.bossLawSweepBrightCooldownMs = 200;
      internals.bossLawSweepBright = true;
      internals.bossLawSweepLawKind = 2;
      s.cleanupSceneLifecycle?.();
      expect(internals.bossLawSweepMs).toBe(0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(0);
      expect(internals.bossLawSweepBright).toBe(false);
      expect(internals.bossLawSweepLawKind).toBe(1);
    });
  });

  describe('R39 Bug #2: Stress-mode warden HUD Top-Clearance Clipping (WebGL & Canvas2D)', () => {
    it('clips Stress-mode warden hull, dorsal crown spikes, elite brackets, shield arc & hit-flash strictly below active Top Boss HP Bar (>= 108px) and Live Law Badge (>= 130px) with 0 visual-vs-hitbox offset', () => {
      for (const enableFastTri of [true, false] as const) {
        const modeLabel = enableFastTri ? 'WebGL' : 'Canvas2D';
        const s = attachSceneMocks(new AshtideScene(), enableFastTri);
        const internals = s as unknown as {
          bossBarBoundsApplied: boolean;
          bossLawBadgeVisible: boolean;
          hitFlashController: { trigger(id: string, hardness: number, armored: boolean): number };
        };
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        internals.bossBarBoundsApplied = true;
        internals.bossLawBadgeVisible = false;

        // Test both at engage floor y=152 (topEdge=108, crown reaches 99.2, elite chevron reaches 95.7!)
        // and aggressive overlap stress y=94.4 (exact R39 Seg 6 minBossY)
        for (const testY of [152, 94.4] as const) {
          const stressWarden = makeIronspineAsher({
            id: 5001,
            kind: 'warden',
            name: '重甲执潮者',
            tidebringerId: undefined,
            formIndex: 1,
            x: 270,
            y: testY,
            radius: 44,
            hp: 900,
            maxHp: 900,
            shield: 240,
            maxShield: 240,
            escortAuraRadius: 0,
            entranceComplete: true,
          });
          s.sim.ashers = [stressWarden];
          internals.hitFlashController.trigger(String(stressWarden.id), 0.72, true);

          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, stressWarden, stressWarden.x, stressWarden.y, 150, 'elite');

          expect(s.worldGfx.ops.length, `${modeLabel} y=${testY} must draw warden`).toBeGreaterThan(0);
          for (const op of s.worldGfx.ops) {
            if (op.op === 'tri') {
              const minTriY = Math.min(op.y ?? 999, op.y1 ?? 999, op.y2 ?? 999);
              expect(
                minTriY,
                `${modeLabel} y=${testY} triangle minY=${minTriY.toFixed(2)} intruded above Top Boss HP Bar (108px)`,
              ).toBeGreaterThanOrEqual(108 - 1e-4);
            } else if (op.op === 'rect' && op.y !== undefined) {
              expect(
                op.y,
                `${modeLabel} y=${testY} rect y=${op.y.toFixed(2)} intruded above Top Boss HP Bar (108px)`,
              ).toBeGreaterThanOrEqual(108 - 1e-4);
            }
          }
          for (const py of s.worldGfx.pathYs) {
            expect(
              py,
              `${modeLabel} y=${testY} pathY=${py.toFixed(2)} intruded above Top Boss HP Bar (108px)`,
            ).toBeGreaterThanOrEqual(108 - 1e-4);
          }
        }

        // Verify 1:1 visual-to-hitbox fidelity & immediate fullyInFrame at engage floor y=152 (0px mismatch, no spurious warning)
        const floorWalk = computeBossWalkInRenderY(152, computeBossVisualRadius(44));
        expect(floorWalk.renderY).toBe(152);
        expect(floorWalk.fullyInFrame).toBe(true);

        // Also verify Law Badge active clips strictly >= 130px
        internals.bossLawBadgeVisible = true;
        const lawWarden = makeIronspineAsher({
          id: 5002,
          kind: 'warden',
          name: '重甲执潮者',
          tidebringerId: undefined,
          formIndex: 1,
          x: 270,
          y: 174,
          radius: 44,
          hp: 900,
          maxHp: 900,
          shield: 240,
          maxShield: 240,
          entranceComplete: true,
        });
        s.sim.ashers = [lawWarden];
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, lawWarden, lawWarden.x, lawWarden.y, 150, 'elite');
        for (const op of s.worldGfx.ops) {
          if (op.op === 'tri') {
            const minTriY = Math.min(op.y ?? 999, op.y1 ?? 999, op.y2 ?? 999);
            expect(
              minTriY,
              `${modeLabel} Law Badge tri minY=${minTriY.toFixed(2)} intruded above 130px`,
            ).toBeGreaterThanOrEqual(130 - 1e-4);
          } else if (op.op === 'rect' && op.y !== undefined) {
            expect(
              op.y,
              `${modeLabel} Law Badge rect y=${op.y.toFixed(2)} intruded above 130px`,
            ).toBeGreaterThanOrEqual(130 - 1e-4);
          }
        }
        for (const py of s.worldGfx.pathYs) {
          expect(
            py,
            `${modeLabel} Law Badge pathY=${py.toFixed(2)} intruded above 130px`,
          ).toBeGreaterThanOrEqual(130 - 1e-4);
        }
      }
    });
  });

  describe('Commit #53: [R50-D2] Throttled (!bright) bossFlankCuePool single-primitive anti-strobe closure', () => {
    interface FlankCuePoolEntryR50 {
      active: boolean;
      sx: number;
      sy: number;
      cx: number;
      cy: number;
      tx: number;
      ty: number;
      targetRadius: number;
      isWarder: boolean;
      cueKind: 0 | 1 | 2 | 3;
      bright: boolean;
      elapsedMs: number;
      lifeMs: number;
    }

    it('[R50-D2] throttled (!bright) flank cues skip the 3-seg Bezier arc, draw strictly 1 non-overlapping arrival ring (maxLayers=1), and keep 1x/2x composite |dL| < 0.09 across all 4 cueKinds & 7 surfaces', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCuePool: FlankCuePoolEntryR50[];
        drawBossFlankCues: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
      };
      // Strict interior test (top-left/interior rule: shared edges between adjacent ring quad triangles are not double-rasterized)
      const pointInTriInterior = (
        px: number,
        py: number,
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        x2: number,
        y2: number,
      ): boolean => {
        const d1 = (px - x1) * (y0 - y1) - (x0 - x1) * (py - y1);
        const d2 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
        const d3 = (px - x0) * (y2 - y0) - (x2 - x0) * (py - y0);
        return (d1 > 1e-6 && d2 > 1e-6 && d3 > 1e-6) || (d1 < -1e-6 && d2 < -1e-6 && d3 < -1e-6);
      };

      const surfaces = [0x181c23, 0x25282f, 0x333845, 0x685434, 0x34566d, 0x60563e, 0x316165];
      for (const cueKind of [0, 1, 2, 3] as const) {
        for (const e of internals.bossFlankCuePool) e.active = false;
        const slot = internals.bossFlankCuePool[0]!;
        slot.active = true;
        slot.sx = 220;
        slot.sy = 340;
        slot.cx = 180;
        slot.cy = 318;
        slot.tx = 166;
        slot.ty = 346;
        slot.targetRadius = 12;
        slot.isWarder = cueKind === 0;
        slot.cueKind = cueKind;
        slot.bright = false;
        // Exact R50-D2 worst window: t=210ms -> p=0.5833 -> fade=1.0 AND headT=1.0
        slot.elapsedMs = 210;
        slot.lifeMs = 360;

        s.fxGfx.clear();
        internals.drawBossFlankCues(s.fxGfx, true, 1);
        const tris = s.fxGfx.ops.filter((op) => op.op === 'tri');
        // Single 14-segment arrival ring = strictly 28 triangles (0 Bezier arc tris, 0 dark backing tris)
        expect(tris.length, `[R50-D2] cueKind=${cueKind} !bright draws only 28-tri single ring`).toBe(28);
        expect(tris.some((op) => op.color === 0x0d1015), `[R50-D2] cueKind=${cueKind} !bright has 0 dark backing`).toBe(false);

        // Rasterize cue bounding box on 0.5px grid: verify maxLayers <= 1 and exact stacked |dL| < 0.09
        let maxLayers = 0;
        let maxSingleAlpha = 0;
        for (const tri of tris) {
          maxSingleAlpha = Math.max(maxSingleAlpha, tri.alpha);
        }
        for (let py = 315; py <= 375; py += 0.5) {
          for (let px = 140; px <= 225; px += 0.5) {
            let layers = 0;
            for (const tri of tris) {
              if (
                pointInTriInterior(
                  px,
                  py,
                  tri.x ?? 0,
                  tri.y ?? 0,
                  tri.x1 ?? 0,
                  tri.y1 ?? 0,
                  tri.x2 ?? 0,
                  tri.y2 ?? 0,
                )
              ) {
                layers += 1;
              }
            }
            if (layers > maxLayers) maxLayers = layers;
          }
        }
        expect(maxLayers, `[R50-D2] cueKind=${cueKind} !bright single cue maxLayers <= 1`).toBeLessThanOrEqual(1);
        expect(maxSingleAlpha, `[R50-D2] cueKind=${cueKind} !bright alpha <= 0.16`).toBeLessThanOrEqual(0.16 + 1e-4);

        const calmColor = tris[0]!.color;
        for (const bg of surfaces) {
          const bgLum = relativeLuminance(bg);
          const oneLayer = blendOverBg(calmColor, maxSingleAlpha, bg);
          const twoLayer = blendOverBg(calmColor, maxSingleAlpha, oneLayer);
          expect(
            Math.abs(relativeLuminance(oneLayer) - bgLum),
            `[R50-D2] cueKind=${cueKind} 1-layer |dL| < 0.09`,
          ).toBeLessThan(0.09);
          expect(
            Math.abs(relativeLuminance(twoLayer) - bgLum),
            `[R50-D2] cueKind=${cueKind} 2-overlapping-cues |dL| < 0.09`,
          ).toBeLessThan(0.09);
        }
      }
    });
  });

  describe('Commit #55: R26-Render 4-Defect Closure', () => {
    const TIERS_8 = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] as const;

    it('1. [R26-R1 · P1] keeps dark-backed Boss death origin silhouette ring active across all 8 Flash tiers (0%..100%) at t=0ms & t=240ms with strict monotonicity, WCAG >= 3.0:1, and <= 0.62 composite flash', () => {
      for (const sampleMs of [0, 240] as const) {
        let prevOriginRingLum = -1;
        let prevCompositeLum = -1;

        for (const fi of TIERS_8) {
          const s = attachSceneMocks(new AshtideScene(), true);
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: fi > 0,
            flashIntensity: fi,
          };
          s.accessibility = a11y;
          s.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202655, a11y);
          let fb = s.bossDeathFx.update(0, a11y);
          for (let elapsed = 0; elapsed < sampleMs; elapsed += 16) {
            fb = s.bossDeathFx.update(Math.min(16, sampleMs - elapsed), a11y);
          }

          // Preserve legacy contract while exposing monotonic originCue across ALL 8 tiers
          if (fi === 0) {
            expect(fb.coreGlowAlpha).toBe(0);
            expect(fb.nonFlashCueAlpha).toBeGreaterThan(0.01);
          } else {
            expect(fb.coreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA * fi + 1e-9);
            if (fi === 1) {
              expect(fb.nonFlashCueAlpha).toBe(0);
            }
          }
          const originFb = fb as unknown as {
            originCueAlpha?: number;
            originCueColor?: number;
            originCueRadius?: number;
          };
          expect(
            originFb.originCueAlpha ?? 0,
            `t=${sampleMs}ms fi=${fi} originCueAlpha active`,
          ).toBeGreaterThan(0.05);
          expect(
            originFb.originCueRadius ?? 0,
            `t=${sampleMs}ms fi=${fi} originCueRadius > 2`,
          ).toBeGreaterThan(2);

          (s as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = fb;
          s.fxGfx.clear();
          (
            s as unknown as {
              drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void;
            }
          ).drawBossDeathExplosions(s.fxGfx, fi > 0);
          expect(s.fxGfx.strokePathCount).toBe(0);

          // Step 3 dark backing ring (0x0d1015) MUST be rendered across ALL 8 tiers (never disappearing at 5%..50%)
          const step3BackingOps = s.fxGfx.ops.filter(
            (o) => o.op === 'tri' && o.color === 0x0d1015 && o.alpha > 0.05,
          );
          expect(
            step3BackingOps.length,
            `t=${sampleMs}ms fi=${fi} dark 0x0d1015 backing ring present`,
          ).toBeGreaterThanOrEqual(36); // 18-seg ring = 36 tris

          // Step 3 origin silhouette ring drawn immediately after backing ring with exact originCueColor
          const originColor = originFb.originCueColor ?? 0xd4a56a;
          const originRingOps = s.fxGfx.ops.filter(
            (o) => o.op === 'tri' && o.color === originColor && o.alpha > 0.05,
          );
          expect(
            originRingOps.length,
            `t=${sampleMs}ms fi=${fi} origin silhouette ring drawn`,
          ).toBeGreaterThanOrEqual(36);
          const originRingAlpha = originRingOps[originRingOps.length - 1]!.alpha;
          const backingAlpha = step3BackingOps[step3BackingOps.length - 1]!.alpha;
          const underRing = blendOverBg(0x0d1015, backingAlpha, BOSS_ASPHALT_HEX);
          const originRingHex = blendOverBg(originColor, originRingAlpha, underRing);
          const originRingLum = relativeLuminance(originRingHex);
          expect(
            originRingLum,
            `t=${sampleMs}ms fi=${fi} origin ring lum monotonic >= prev`,
          ).toBeGreaterThanOrEqual(prevOriginRingLum - 1e-6);
          prevOriginRingLum = originRingLum;

          // Composite central luminance: origin ring + optional 0xfef08a coreGlow layered on top
          const glowOp = s.fxGfx.ops.find((o) => o.op === 'tri' && o.color === 0xfef08a);
          if (fi > 0) {
            expect(glowOp, `t=${sampleMs}ms fi=${fi} coreGlow disk layered on top`).toBeDefined();
          }
          const compHex = glowOp
            ? blendOverBg(glowOp.color, glowOp.alpha, originRingHex)
            : originRingHex;
          const compLum = relativeLuminance(compHex);
          expect(
            compLum,
            `t=${sampleMs}ms fi=${fi} composite lum monotonic >= prev`,
          ).toBeGreaterThanOrEqual(prevCompositeLum - 1e-6);
          prevCompositeLum = compLum;

          if (sampleMs === 0) {
            expect(
              wcagContrastRatio(originRingHex, BOSS_ASPHALT_HEX),
              `t=0ms fi=${fi} origin ring CR >= 3.0:1 vs asphalt`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(compHex, BOSS_ASPHALT_HEX),
              `t=0ms fi=${fi} composite CR >= 3.0:1 vs asphalt`,
            ).toBeGreaterThanOrEqual(3.0);
          } else {
            // At t=240ms Stage 1 shock ring + origin cue are both active and >= 3.0:1 vs asphalt
            const shockRings = s.bossDeathFx.getActiveRingsView();
            expect(shockRings.length).toBeGreaterThanOrEqual(1);
            const brightestRing = shockRings.reduce((best, r) => (r.alpha > best.alpha ? r : best), shockRings[0]!);
            expect(
              blendedContrastRatio(brightestRing.color, brightestRing.alpha, BOSS_ASPHALT_HEX),
              `t=240ms fi=${fi} active death shock ring CR >= 3.0:1`,
            ).toBeGreaterThanOrEqual(3.0);
          }
        }
      }
    });

    it('2. [R26-R2 · P1] eliminates 415ms tail dropout at 5% Flash and renders monotonic 3px outer HP panel border + screen edge border across all 8 Flash tiers (WebGL & Canvas2D)', () => {
      for (const elapsedMs of [0, 210, 400, 415] as const) {
        let prevScreenLum = -1;
        let prevPanelLum = -1;

        for (const fi of TIERS_8) {
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: fi > 0,
            flashIntensity: fi,
          };

          // Verify both WebGL fast-path (hasFastTri=true) and Canvas2D fallback (hasFastTri=false)
          for (const useWebGl of [true, false] as const) {
            const s = attachSceneMocks(new AshtideScene(), useWebGl);
            s.sim.phase = 'combat';
            s.accessibility = a11y;
            const boss = makeIronspineAsher({ id: 5520, formIndex: 1, hp: 700, y: 240 });
            s.sim.ashers = [boss];
            s.bossPresentation.update(
              { tide: 5, tideTick: 200, pendingSpawns: [], activeBoss: boss },
              16,
              a11y,
            );
            boss.hp = 450;
            boss.formIndex = 2;
            s.bossPresentation.update(
              { tide: 5, tideTick: 201, pendingSpawns: [], activeBoss: boss },
              16,
              a11y,
            );
            if (elapsedMs > 0) {
              s.bossPresentation.update(
                { tide: 5, tideTick: 226, pendingSpawns: [], activeBoss: boss },
                elapsedMs,
                a11y,
              );
            }

            const bar = s.bossPresentation.getState().bar;
            if (fi > 0) {
              expect(
                bar.phaseFlashAlpha,
                `t=${elapsedMs}ms fi=${fi} phaseFlashAlpha floored >= 0.002`,
              ).toBeGreaterThanOrEqual(0.002);
            }

            s.hudGfx.clear();
            s.drawBossHudAndWarning(s.hudGfx);
            if (useWebGl) {
              expect(s.hudGfx.strokeRectCount).toBe(0);
              expect(s.hudGfx.strokePathCount).toBe(0);
            }

            const panelX = 52;
            const panelY = bar.panelY;
            const panelW = 540 - 104;

            // Top Boss HP Panel 3px outer border at (panelX - 2, panelY - 2, panelW + 4, panelH + 4)
            const panelOuterBorder =
              s.hudGfx.ops.find(
                (o) =>
                  o.op === 'rect' &&
                  o.x === panelX - 2 &&
                  o.y === panelY - 2 &&
                  o.w === panelW + 4 &&
                  o.h === 3,
              ) ??
              s.hudGfx.ops.find(
                (o) =>
                  o.op === 'strokeRect' &&
                  o.x === panelX - 2 &&
                  o.y === panelY - 2,
              );
            expect(
              panelOuterBorder,
              `t=${elapsedMs}ms fi=${fi} webgl=${useWebGl} panel outer border drawn`,
            ).toBeDefined();

            // Screen edge border
            const screenBorder = s.hudGfx.ops.find(
              (o) =>
                ((o.op === 'rect' && (o.w ?? 0) > 500) ||
                  (o.op === 'strokeRect' && (o.x === 2 || o.x === 3))) &&
                (o.color === 0xd97706 || o.color === 0xfbbf24),
            );
            expect(
              screenBorder,
              `t=${elapsedMs}ms fi=${fi} webgl=${useWebGl} screen edge border drawn`,
            ).toBeDefined();

            if (useWebGl) {
              const screenLum = relativeLuminance(
                blendOverBg(screenBorder!.color, screenBorder!.alpha, BOSS_ASPHALT_HEX),
              );
              const panelLum = relativeLuminance(
                blendOverBg(panelOuterBorder!.color, panelOuterBorder!.alpha, BOSS_BAR_TROUGH_HEX),
              );
              expect(
                blendedContrastRatio(screenBorder!.color, screenBorder!.alpha, BOSS_ASPHALT_HEX),
                `t=${elapsedMs}ms fi=${fi} screen border CR >= 3.0:1`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                blendedContrastRatio(panelOuterBorder!.color, panelOuterBorder!.alpha, BOSS_BAR_TROUGH_HEX),
                `t=${elapsedMs}ms fi=${fi} panel outer border CR >= 3.0:1`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                screenLum,
                `t=${elapsedMs}ms fi=${fi} screen border lum monotonic`,
              ).toBeGreaterThanOrEqual(prevScreenLum - 1e-6);
              expect(
                panelLum,
                `t=${elapsedMs}ms fi=${fi} panel outer border lum monotonic`,
              ).toBeGreaterThanOrEqual(prevPanelLum - 1e-6);
              prevScreenLum = screenLum;
              prevPanelLum = panelLum;
            }
          }
        }
      }
    });

    it('3. [R26-R3 · P1 + R49-X3 · P2] clips Bulwark aura, ranged_barrage sightlines, Charge-Interrupt Arcs, and Boss death explosions below Top Boss HP Bar (y>=110) / Live Law Badge (y>=131), and backs Bulwark aura with 0x0d1015 for >= 3.05:1 over burn zone & 2x Warder', () => {
      const assertMinY = (ops: DrawRecord[], minY: number, label: string): void => {
        let checked = 0;
        for (const op of ops) {
          if (op.op === 'tri') {
            for (const vy of [op.y, op.y1, op.y2]) {
              if (vy !== undefined) {
                expect(vy, `${label} tri Y >= ${minY}`).toBeGreaterThanOrEqual(minY - 1e-4);
                checked += 1;
              }
            }
            for (const vx of [op.x, op.x1, op.x2]) {
              if (vx !== undefined) {
                expect(vx, `${label} tri X in [ROAD_LEFT, ROAD_RIGHT]`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
                expect(vx, `${label} tri X in [ROAD_LEFT, ROAD_RIGHT]`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
              }
            }
          } else if (op.op === 'rect' && op.y !== undefined && op.h !== undefined) {
            expect(op.y, `${label} rect Y >= ${minY}`).toBeGreaterThanOrEqual(minY - 1e-4);
            checked += 1;
          }
        }
        expect(checked, `${label} emitted clipped geometry`).toBeGreaterThan(0);
      };

      const setHudClipFlags = (
        s: ReturnType<typeof attachSceneMocks>,
        barApplied: boolean,
        lawBadgeVisible: boolean,
      ): void => {
        const flags = s as unknown as {
          bossBarBoundsApplied: boolean;
          bossLawBadgeVisible: boolean;
        };
        flags.bossBarBoundsApplied = barApplied;
        flags.bossLawBadgeVisible = lawBadgeVisible;
      };

      // Site 1: drawBossGroundLayer Bulwark aura (plus R49-X3 dark backing contrast)
      for (const [lawVisible, expectedMinY] of [
        [false, 110],
        [true, 131],
      ] as const) {
        const s = attachSceneMocks(new AshtideScene(), true);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        setHudClipFlags(s, true, lawVisible);
        const auraBoss = makeIronspineAsher({
          id: 5531,
          x: 92,
          y: 142,
          escortAuraRadius: 130,
          entranceComplete: true,
        });
        s.sim.ashers = [auraBoss];
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, auraBoss, 92, 142, false);
        expect(s.worldGfx.strokePathCount).toBe(0);
        assertMinY(s.worldGfx.ops, expectedMinY, `Bulwark aura law=${lawVisible}`);

        // [R49-X3] Dark 0x0d1015 backing ring under 0x5cc2e2 @ 0.86 lifts CR >= 3.05:1 over burn zone (#bc8025) & 2x Warder ON
        const backingTri = s.worldGfx.ops.find((o) => o.op === 'tri' && o.color === 0x0d1015);
        const ringTri = s.worldGfx.ops.find((o) => o.op === 'tri' && o.color === 0x5cc2e2);
        expect(backingTri, 'R49-X3 Bulwark aura 0x0d1015 dark backing ring drawn').toBeDefined();
        expect(ringTri, 'R49-X3 Bulwark aura 0x5cc2e2 ring drawn').toBeDefined();
        const warder2xBg = blendOverBg(0x67e8f9, 0.22, blendOverBg(0x67e8f9, 0.22, 0x333845));
        for (const [bgName, bgHex] of [
          ['burnZone #bc8025', 0xbc8025],
          ['2xWarder ON', warder2xBg],
        ] as const) {
          const backedBg = blendOverBg(0x0d1015, backingTri!.alpha, bgHex);
          const fgHex = blendOverBg(ringTri!.color, ringTri!.alpha, backedBg);
          expect(
            wcagContrastRatio(fgHex, backedBg),
            `R49-X3 ring vs backed ${bgName} CR >= 3.05:1`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            wcagContrastRatio(backedBg, bgHex),
            `R49-X3 dark halo vs ${bgName} CR >= 3.05:1`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }

      // Site 2 & Site 3: ranged_barrage sightlines + all 5 Charge-Interrupt Progress Arc calls on high Boss
      for (const [lawVisible, expectedMinY] of [
        [false, 110],
        [true, 131],
      ] as const) {
        const s = attachSceneMocks(new AshtideScene(), true);
        setHudClipFlags(s, true, lawVisible);
        const highBoss = makeVeilcasterAsher({
          id: 5532,
          formIndex: 2,
          x: 270,
          y: 86,
          hp: 900,
          maxHp: 1000,
          shield: 120,
          maxShield: 240,
          entranceComplete: true,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 18,
          telegraphTotalTicks: 48,
          chargeInterruptThresholdRatio: 0.1,
          telegraphDamageTaken: 82, // 82% -> draws backing trough, outer/inner rims, progress fill, AND >=75% leading tip!
        });
        s.sim.ashers = [highBoss];
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, highBoss, 270, 86, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);

        // Extract ranged_barrage sightlines (0x0b0e14 backing / amber beams) & interrupt arc/tip ops (0x0b0e14 trough, 0x7dd3fc rim, 0xfde047 fill, 0xbae6fd tip)
        const arcAndBeamOps = s.worldGfx.ops.filter(
          (o) =>
            o.op === 'tri' &&
            (o.color === 0x0b0e14 ||
              o.color === 0xfde047 ||
              o.color === 0xbae6fd ||
              o.color === 0x94a3b8),
        );
        assertMinY(arcAndBeamOps, expectedMinY, `ranged_barrage + interrupt arc law=${lawVisible}`);
      }

      // Site 4: drawBossDeathExplosions clips below 110 during active/draining Boss bar & 131 with Law Badge
      for (const [barApplied, barVisible, barAlpha, lawVisible, expectedMinY] of [
        [true, true, 1.0, false, 110],
        [false, true, 0.5, false, 110], // Kill-drain window: bar.visible && bar.alpha > 0.01
        [true, true, 0.8, true, 131], // Ashencrown Live Law Badge visible
      ] as const) {
        const s = attachSceneMocks(new AshtideScene(), true);
        setHudClipFlags(s, barApplied, lawVisible);
        const bar = s.bossPresentation.getState().bar;
        bar.visible = barVisible;
        bar.alpha = barAlpha;
        s.bossDeathFx.triggerBossDeath(95, 135, 44, ROAD_BOUNDS, 5534, DEFAULT_ACCESSIBILITY);
        const fb = s.bossDeathFx.update(180, DEFAULT_ACCESSIBILITY);
        (s as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = fb;
        s.fxGfx.clear();
        (
          s as unknown as {
            drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void;
          }
        ).drawBossDeathExplosions(s.fxGfx, true);
        expect(s.fxGfx.strokePathCount).toBe(0);
        assertMinY(
          s.fxGfx.ops,
          expectedMinY,
          `drawBossDeathExplosions barApplied=${barApplied} barAlpha=${barAlpha} law=${lawVisible}`,
        );
      }
    });

    it('4. [R26-R4 · P2] fixes BossPresentationController kill-drain phase clear/fade, onPhaseChange dedup, and frame-0 double-decay', () => {
      // Fix A1: Boss death kill-drain clears residual phase flash, callout, shattered notch, & justShiftedPhase immediately
      const ctrlA = new BossPresentationController();
      const fullA11y = { flashEnabled: true, flashIntensity: 1 };
      const bossA: BossSnapshot = {
        id: 5541,
        name: '铁脊执潮者',
        x: 270,
        y: 220,
        radius: 28.5,
        hp: 780,
        maxHp: 780,
        shield: 0,
        maxShield: 218,
        formIndex: 1,
        tidebringerId: 'tidebringer-ironspine',
      };
      ctrlA.update({ tide: 5, tideTick: 200, pendingSpawns: [], activeBoss: bossA }, 16, fullA11y);
      ctrlA.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine');
      expect(ctrlA.getState().bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(ctrlA.getState().bar.phaseCalloutAlpha).toBeGreaterThan(0);

      // Boss killed on next tick -> 350ms kill-drain starts with ALL phase flash/callout/notch cleared
      const killed = ctrlA.update({ tide: 5, tideTick: 201, pendingSpawns: [], activeBoss: null }, 16, fullA11y);
      expect(killed.bar.visible).toBe(true);
      expect(killed.bar.phaseFlashAlpha).toBe(0);
      expect(killed.bar.phaseCalloutAlpha).toBe(0);
      expect(killed.bar.phaseCalloutText).toBe('');
      expect(killed.bar.shatteredNotchAlpha).toBe(0);
      expect(killed.bar.justShiftedPhase).toBe(false);

      // Fix A2: drawBossHudAndWarning scales phase flash panel fill & borders by bar.alpha (a) during fade
      for (const flashOn of [false, true] as const) {
        const s = attachSceneMocks(new AshtideScene(), true);
        s.sim.phase = 'combat';
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0 };
        const bar = s.bossPresentation.getState().bar;
        bar.visible = true;
        bar.alpha = 0.25;
        bar.phaseFlashAlpha = 0.85;
        bar.phaseFlashIsSteady = !flashOn;
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const screenBorder = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && (o.w ?? 0) > 500 && (o.color === 0xd97706 || o.color === 0xfbbf24),
        );
        expect(screenBorder, `flashOn=${flashOn} faded screen border drawn`).toBeDefined();
        expect(screenBorder!.alpha, `flashOn=${flashOn} screen border multiplied by bar.alpha=0.25`).toBeLessThanOrEqual(
          0.25 + 1e-6,
        );
        if (flashOn) {
          const panelFill = s.hudGfx.ops.find(
            (o) => o.op === 'rect' && o.color === 0xfbbf24 && o.w === 540 - 104 && o.h === bar.panelHeight,
          );
          expect(panelFill, 'Flash-ON panel fill drawn').toBeDefined();
          expect(panelFill!.alpha).toBeCloseTo(0.85 * 0.24 * 0.25, 5);
        }
      }

      // Fix B: onPhaseChange deduplicates repeat transitions & blocks phase regressions
      const ctrlB = new BossPresentationController();
      ctrlB.update({ tide: 5, tideTick: 200, pendingSpawns: [], activeBoss: bossA }, 16, fullA11y);
      ctrlB.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine');
      ctrlB.update(
        { tide: 5, tideTick: 201, pendingSpawns: [], activeBoss: { ...bossA, hp: 500, formIndex: 2 } },
        16,
        fullA11y,
      );
      // Advance 210ms (halfway through 420ms flash -> alpha = 0.425)
      const mid = ctrlB.update(
        { tide: 5, tideTick: 214, pendingSpawns: [], activeBoss: { ...bossA, hp: 480, formIndex: 2 } },
        PHASE_FLASH_DURATION_MS / 2,
        fullA11y,
      );
      expect(mid.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      // Duplicate onPhaseChange(1, 2) MUST NOT reset phaseFlashAlpha back to 0.85
      const dupBar = ctrlB.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine');
      expect(dupBar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);
      // Regressive onPhaseChange(2, 1) MUST NOT reset phaseFlashAlpha either
      const regBar = ctrlB.onPhaseChange(2, 1, fullA11y, 'tidebringer-ironspine');
      expect(regBar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      // Auto-detected Form 3 via update -> advance 210ms -> late duplicate onPhaseChange(2, 3) MUST NOT re-trigger
      ctrlB.update(
        { tide: 5, tideTick: 240, pendingSpawns: [], activeBoss: { ...bossA, hp: 220, formIndex: 3 } },
        16,
        fullA11y,
      );
      const mid3 = ctrlB.update(
        { tide: 5, tideTick: 253, pendingSpawns: [], activeBoss: { ...bossA, hp: 200, formIndex: 3 } },
        PHASE_FLASH_DURATION_MS / 2,
        fullA11y,
      );
      expect(mid3.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);
      const lateDup3 = ctrlB.onPhaseChange(2, 3, fullA11y, 'tidebringer-ironspine');
      expect(lateDup3.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);

      // Fix C: Frame-0 onPhaseChange + same-frame update(16.67) preserves peak flash/callout/notch (no frame-0 double-decay)
      const ctrlC = new BossPresentationController();
      ctrlC.update({ tide: 5, tideTick: 200, pendingSpawns: [], activeBoss: bossA }, 16, fullA11y);
      ctrlC.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine');
      const frame0 = ctrlC.update(
        { tide: 5, tideTick: 201, pendingSpawns: [], activeBoss: { ...bossA, hp: 500, formIndex: 2 } },
        BOSS_FIXED_DT_MS,
        fullA11y,
      );
      expect(frame0.bar.justShiftedPhase).toBe(true);
      expect(frame0.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);
      expect(frame0.bar.phaseBarFlashT).toBeCloseTo(1, 6);
      expect(frame0.bar.shatteredNotchAlpha).toBeCloseTo(1, 6);

      // Frame 1 decays cleanly from the preserved peak
      const frame1 = ctrlC.update(
        { tide: 5, tideTick: 214, pendingSpawns: [], activeBoss: { ...bossA, hp: 480, formIndex: 2 } },
        PHASE_FLASH_DURATION_MS / 2,
        fullA11y,
      );
      expect(frame1.bar.justShiftedPhase).toBe(false);
      expect(frame1.bar.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA * 0.5, 4);
    });
  });

  describe('Commit #56: Top Boss HP Bar Live Counterplay Telegraph Prompts & Canvas2D lunge_surge Chevron Parity', () => {
    const measureBossBarLabelPx = (text: string, fontSize: number): number => {
      let px = 0;
      for (const ch of text) {
        px += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? fontSize : fontSize * 0.58;
      }
      return px;
    };

    it('1. renders all 4 live counterplay prompt tags across all 4 Tidebringers, suppresses while entering/staggered, transitions shield drop mid-barrage, and guarantees zero overlap & zero 60Hz rebuilds', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarTelegraphTagCode: number;
        lastBossBarHpX: number;
        resetBossHudCache: () => void;
        startNewRun: () => void;
        setTextIfChanged: (label: AuditMockText, next: string) => void;
      };

      const renderBossBarCase = (tide: number, boss: Asher): string => {
        s.sim.phase = 'combat';
        s.sim.tide = tide;
        s.sim.ashers = [boss];
        s.bossPresentation.update(
          { tide, tideTick: 300, pendingSpawns: [], activeBoss: boss, visualTimeMs: 600 },
          16,
          DEFAULT_ACCESSIBILITY,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        return s.bossBarHpLabel.text;
      };

      const assertNoHeaderCollision = (label: string): void => {
        const nameRight = s.bossBarNameLabel.x + measureBossBarLabelPx(s.bossBarNameLabel.text, 12);
        const formLeft = s.bossBarFormLabel.x - measureBossBarLabelPx(s.bossBarFormLabel.text, 11);
        const hpW = measureBossBarLabelPx(s.bossBarHpLabel.text, 11);
        const hpLeft = s.bossBarHpLabel.x - hpW * 0.5;
        const hpRight = s.bossBarHpLabel.x + hpW * 0.5;
        expect(s.bossBarHpLabel.text.length, `${label}: concise safe char length`).toBeLessThanOrEqual(36);
        expect(hpLeft - nameRight, `${label}: clearance from bossBarNameLabel`).toBeGreaterThanOrEqual(8);
        expect(formLeft - hpRight, `${label}: clearance from bossBarFormLabel`).toBeGreaterThanOrEqual(8);
      };

      // Case 1: lunge_surge across T5 Ironspine P3, T15 Breachfang P1, and T20 Ashencrown P3 -> [蓄力可断]
      const ironLunge = makeIronspineAsher({
        id: 5601,
        formIndex: 3,
        hp: 560,
        maxHp: 560,
        shield: 78,
        maxShield: 78,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 45,
      });
      expect(renderBossBarCase(5, ironLunge)).toBe('560 / 560  [盾 78]  [蓄力可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(1);
      assertNoHeaderCollision('T5 Ironspine P3 lunge_surge');

      const breachLunge = makeBreachfangAsher({
        id: 5602,
        formIndex: 1,
        hp: 1500,
        maxHp: 1500,
        shield: 210,
        maxShield: 210,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 40,
        telegraphTotalTicks: 69,
      });
      expect(renderBossBarCase(15, breachLunge)).toBe('1500 / 1500  [盾 210]  [蓄力可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(1);
      assertNoHeaderCollision('T15 Breachfang P1 lunge_surge');

      // Case 2 & 3: ranged_barrage shielded ([可反噬盾]) -> unshielded ([齐射可断]) mid-telegraph on T10 Veilcaster & T20 Ashencrown
      const veilBarrage = makeVeilcasterAsher({
        id: 5603,
        formIndex: 2,
        hp: 950,
        maxHp: 950,
        shield: 95,
        maxShield: 95,
        activeTetherCount: 0,
        shieldTetherReduction: 0,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 42,
        telegraphTotalTicks: 57,
      });
      expect(renderBossBarCase(10, veilBarrage)).toBe('950 / 950  [盾 95]  [可反噬盾]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(2);
      assertNoHeaderCollision('T10 Veilcaster P2 shielded ranged_barrage');

      // Synthetic worst-case T10: shield + 2 tethers + shielded barrage still clears both left & right labels
      veilBarrage.shield = 152;
      veilBarrage.maxShield = 152;
      veilBarrage.activeTetherCount = 2;
      veilBarrage.shieldTetherReduction = 0.45;
      expect(renderBossBarCase(10, veilBarrage)).toBe('950 / 950  [盾 152]  [织盾×2]  [可反噬盾]');
      assertNoHeaderCollision('T10 Veilcaster worst-case shield + tether + barrage');

      // Shield breaks mid-barrage -> switches cleanly from [可反噬盾] to [齐射可断]
      veilBarrage.activeTetherCount = 0;
      veilBarrage.shield = 0;
      expect(renderBossBarCase(10, veilBarrage)).toBe('950 / 950  [齐射可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(3);
      assertNoHeaderCollision('T10 Veilcaster P2 unshielded ranged_barrage');

      // Case 4 + T20 worst-case width safety: 7200 / 7200 [盾 720] across all 4 tags with 'Ⅲ 三律·红线死斗' on right
      const ashenBoss = makeAshencrownAsher({
        id: 5604,
        formIndex: 3,
        hp: 7200,
        maxHp: 7200,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 35,
        telegraphTotalTicks: 54,
      });
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]  [热浪控温]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(4);
      assertNoHeaderCollision('T20 Ashencrown 7200/7200 [盾 720] heat_flare');

      ashenBoss.telegraphKind = 'ranged_barrage';
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]  [可反噬盾]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(2);
      assertNoHeaderCollision('T20 Ashencrown 7200/7200 [盾 720] shielded ranged_barrage');

      ashenBoss.telegraphKind = 'lunge_surge';
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]  [蓄力可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(1);
      assertNoHeaderCollision('T20 Ashencrown 7200/7200 [盾 720] lunge_surge');

      // Zero 60Hz string rebuild / zero redundant setText or setPosition across 60 steady frames
      const setTextSpy = vi.spyOn(s.bossBarHpLabel, 'setText');
      const setPosSpy = vi.spyOn(s.bossBarHpLabel, 'setPosition');
      for (let f = 0; f < 60; f += 1) {
        ashenBoss.telegraphTicksLeft = Math.max(1, 35 - (f % 20));
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(setTextSpy).toHaveBeenCalledTimes(0);
      expect(setPosSpy).toHaveBeenCalledTimes(0);
      setTextSpy.mockRestore();
      setPosSpy.mockRestore();

      // Suppression 1: entering Boss suppresses telegraph prompt
      ashenBoss.entranceComplete = false;
      ashenBoss.y = 90;
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(0);

      // Suppression 2: interruptStaggered suppresses telegraph prompt and preserves canonical [破招僵直]
      ashenBoss.entranceComplete = true;
      ashenBoss.y = 260;
      ashenBoss.chargeInterruptStaggerTicks = 30;
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]  [破招僵直]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(0);

      // Suppression 3: telegraphTicksLeft === 0 clears prompt
      ashenBoss.chargeInterruptStaggerTicks = 0;
      ashenBoss.telegraphTicksLeft = 0;
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(0);

      // Clean cache reset on resetBossHudCache() and startNewRun()
      ashenBoss.telegraphTicksLeft = 24;
      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]  [蓄力可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(1);
      internals.resetBossHudCache();
      expect(internals.lastBossBarTelegraphTagCode).toBe(-1);
      expect(internals.lastBossBarHpX).toBe(-1);

      expect(renderBossBarCase(20, ashenBoss)).toBe('7200 / 7200  [盾 720]  [蓄力可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(1);
      internals.startNewRun();
      expect(internals.lastBossBarTelegraphTagCode).toBe(-1);
      expect(internals.lastBossBarHpX).toBe(-1);
    });

    it('2. preserves Canvas2D lunge_surge 2.8px chevron lineStyle parity (audit-r10) while keeping exact Liang-Barsky wall & defenseLineY clipping ([R23-4b])', () => {
      const s = attachSceneMocks(new AshtideScene(), false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // A. Mid-road onset Ironspine F3 (real P3 speed=48, r=44) emits 3 width=2.8 chevron lineStyle calls with WCAG >= 3.0:1 vs asphalt
      const ironOnset = makeIronspineAsher({
        id: 5610,
        formIndex: 3,
        x: 270,
        y: 260,
        radius: 44,
        speed: 48,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 60,
        telegraphTotalTicks: 60,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ironOnset, 270, 260, 1, 'elite');
      const chevLines = s.worldGfx.lineCalls.filter((l) => Math.abs(l.width - 2.8) < 0.05);
      expect(chevLines.length).toBeGreaterThanOrEqual(3);
      for (const c of chevLines) {
        expect(blendedContrastRatio(c.color, c.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
      }

      // B. Left-edge & bottom-wall canonical Breachfang (radius=49, r=49, interruptArcR=80) clips at exact Liang-Barsky boundary and stops cleanly before terminus bar ([Commit #74B / R35-C3-1 / R68-D5])
      const breachWall = makeBreachfangAsher({
        id: 5611,
        formIndex: 3,
        radius: 49,
        x: 68,
        y: 710,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, breachWall, 68, 710, 1, 'elite');
      // Chevron 0 (800..812) fits inside maxChevTipY=814; Chevron 1 (818..830) & 2 stop cleanly before wall-danger terminus bar
      expect(s.worldGfx.lineCalls.filter((l) => Math.abs(l.width - 2.8) < 0.05).length).toBe(1);
      for (const px of s.worldGfx.pathXs) {
        expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
      for (const py of s.worldGfx.pathYs) {
        expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
      expect(s.worldGfx.pathYs.some((py) => py >= 811 && py <= DEFENSE_LINE_Y + 1e-4)).toBe(true);
      // Verify exact Liang-Barsky left-wall slope intersection (at x=ROAD_LEFT, y is strictly sloped > topY=800, not clamped to 800)
      const leftWallClipYs = s.worldGfx.pathXs
        .map((px, idx) => ({ px, py: s.worldGfx.pathYs[idx]! }))
        .filter((pt) => Math.abs(pt.px - ROAD_LEFT) < 0.1 && pt.py >= 800 && pt.py <= 812);
      expect(leftWallClipYs.some((pt) => pt.py > 801 && pt.py < 811)).toBe(true);
    });
  });

  describe('Commit #58: [R28-1] bossFlankCueBrightBurstTick cross-frame strobe latch clear (R50-Strobe parity)', () => {
    it('[R28-1] updateVisualEffects(rawDtMs > 0) clears bossFlankCueBrightBurstTick & bossFlankCueBrightBurstState so sub-tick/hitstop frames cannot bypass 340ms cooldown or spuriously suppress re-arming', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCueBrightCooldownMs: number;
        bossFlankCueBrightBurstTick: number;
        bossFlankCueBrightBurstState: boolean;
        acquireBossFlankCueBright: (tick: number) => boolean;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, hitstop: number, strobeDtMs?: number) => void;
      };

      // Case A: Frame 1 on sim.tick=42 arms bright=true + 340ms cooldown; same-tick second escort shares bright=true
      expect(internals.acquireBossFlankCueBright(42)).toBe(true);
      expect(internals.acquireBossFlankCueBright(42), 'same-tick dual summon shares bright=true').toBe(true);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(340);
      expect(internals.bossFlankCueBrightBurstTick).toBe(42);
      expect(internals.bossFlankCueBrightBurstState).toBe(true);

      // Next render frame advances rawDtMs=16 before sim.tick increments -> MUST clear burst latch so tick=42 cannot bypass active cooldown!
      internals.updateVisualEffects(16, 16, 0, 16);
      expect(internals.bossFlankCueBrightBurstTick, '[R28-1] cleared on rawDtMs > 0').toBe(-1);
      expect(internals.bossFlankCueBrightBurstState, '[R28-1] state cleared on rawDtMs > 0').toBe(false);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(324);
      expect(
        internals.acquireBossFlankCueBright(42),
        '[R28-1] cross-frame same tick must respect active cooldown (no strobe bypass)',
      ).toBe(false);

      // Case B: While false was latched on tick=42, remaining cooldown expires across frames before sim.tick increments -> MUST re-arm bright=true!
      internals.updateVisualEffects(340, 340, 0, 340);
      expect(internals.bossFlankCueBrightCooldownMs).toBe(0);
      expect(internals.bossFlankCueBrightBurstTick).toBe(-1);
      expect(
        internals.acquireBossFlankCueBright(42),
        '[R28-1] after cooldown expires across frames, same tick re-arms bright=true instead of staying spuriously suppressed',
      ).toBe(true);
    });

    it('[R53-D4] drawBossFlankCues divides throttled (!bright) alpha by activeThrottledCues so 1..8 overlapping throttled rings keep stacked |dL| < 0.09 across all 4 cueKinds & 7 surfaces', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossFlankCuePool: Array<{
          active: boolean;
          sx: number;
          sy: number;
          cx: number;
          cy: number;
          tx: number;
          ty: number;
          targetRadius: number;
          isWarder: boolean;
          cueKind: 0 | 1 | 2 | 3;
          bright: boolean;
          elapsedMs: number;
          lifeMs: number;
        }>;
        drawBossFlankCues: (fx: AuditMockGraphics, flashVisible: boolean, flashIntensity: number) => void;
      };
      const surfaces = [0x181c23, 0x25282f, 0x333845, 0x685434, 0x34566d, 0x60563e, 0x316165];

      for (const cueKind of [0, 1, 2, 3] as const) {
        for (const overlapCount of [3, 4, 8]) {
          for (let i = 0; i < internals.bossFlankCuePool.length; i += 1) {
            const slot = internals.bossFlankCuePool[i]!;
            slot.active = i < overlapCount;
            slot.sx = 220;
            slot.sy = 340;
            slot.cx = 180;
            slot.cy = 318;
            slot.tx = 166;
            slot.ty = 346;
            slot.targetRadius = 12;
            slot.isWarder = cueKind === 0;
            slot.cueKind = cueKind;
            slot.bright = false;
            slot.elapsedMs = 120; // fade = 1.0
            slot.lifeMs = 360;
          }
          s.fxGfx.clear();
          internals.drawBossFlankCues(s.fxGfx, true, 1);
          const tris = s.fxGfx.ops.filter((op) => op.op === 'tri');
          expect(tris.length).toBe(overlapCount * 28);
          const perRingAlpha = tris[0]!.alpha;
          const ringColor = tris[0]!.color;
          expect(perRingAlpha).toBeLessThanOrEqual(0.16 / overlapCount + 1e-4);

          for (const bg of surfaces) {
            let composited = bg;
            for (let k = 0; k < overlapCount; k += 1) {
              composited = blendOverBg(ringColor, perRingAlpha, composited);
            }
            const dL = Math.abs(relativeLuminance(composited) - relativeLuminance(bg));
            expect(
              dL,
              `[R53-D4] cueKind=${cueKind} overlap=${overlapCount} bg=0x${bg.toString(16)} stacked |dL| < 0.09`,
            ).toBeLessThan(0.09);
          }
        }
      }
    });
  });

  describe('Commit #59: Top Boss HP Bar Semantic Counterplay Text Color, Live Telegraph/Interrupt Sub-Track & Shared Interrupt Ratio SSOT', () => {
    const parseCssHex = (css: string): number => parseInt(css.replace('#', ''), 16);

    const renderHudFrame = (
      s: SceneAccess,
      tide: number,
      boss: Asher,
      flashEnabled: boolean,
      flashIntensity: number,
    ): void => {
      s.sim.phase = 'combat';
      s.sim.tide = tide;
      s.sim.ashers = [boss];
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled,
        flashIntensity,
      };
      s.bossPresentation.update(
        { tide, tideTick: 300, pendingSpawns: [], activeBoss: boss, visualTimeMs: 600 },
        16,
        s.accessibility,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
    };

    it('1. extracts shared zero-GC resolveBossTelegraphInterruptRatio(asher) matching damageRatio / shieldBreakRatio formulas and world-space Charge-Interrupt Arc SSOT', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossTelegraphInterruptRatio: (asher: Asher) => number;
      };

      // Non-interruptible telegraphs always return 0
      const flareBoss = makeAshencrownAsher({
        id: 5901,
        formIndex: 1,
        hp: 2400,
        maxHp: 2400,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 54,
        telegraphDamageTaken: 500,
      });
      expect(internals.resolveBossTelegraphInterruptRatio(flareBoss)).toBe(0);

      const idleBoss = makeIronspineAsher({
        id: 5902,
        formIndex: 1,
        hp: 560,
        maxHp: 560,
        telegraphKind: undefined,
        telegraphDamageTaken: 200,
      });
      expect(internals.resolveBossTelegraphInterruptRatio(idleBoss)).toBe(0);

      // T15 Breachfang F1 fallback threshold (0.06 -> 90 HP on 1500 maxHp) & F3 fallback threshold (0.07 -> 105 HP)
      const bfF1 = makeBreachfangAsher({
        id: 5903,
        formIndex: 1,
        hp: 1500,
        maxHp: 1500,
        shield: 0,
        maxShield: 0,
        chargeInterruptThresholdRatio: undefined,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 40,
        telegraphTotalTicks: 69,
        telegraphDamageTaken: 45,
        telegraphShieldDamageTaken: 0,
      });
      expect(internals.resolveBossTelegraphInterruptRatio(bfF1)).toBeCloseTo(45 / (1500 * 0.06), 6);

      const bfF3 = makeBreachfangAsher({
        id: 5904,
        formIndex: 3,
        hp: 1500,
        maxHp: 1500,
        shield: 0,
        maxShield: 0,
        chargeInterruptThresholdRatio: undefined,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 40,
        telegraphTotalTicks: 69,
        telegraphDamageTaken: 52.5,
        telegraphShieldDamageTaken: 0,
      });
      expect(internals.resolveBossTelegraphInterruptRatio(bfF3)).toBeCloseTo(52.5 / (1500 * 0.07), 6);

      // Explicit threshold + clamping to [0, 1]
      bfF3.chargeInterruptThresholdRatio = 0.08;
      bfF3.telegraphDamageTaken = 999;
      expect(internals.resolveBossTelegraphInterruptRatio(bfF3)).toBe(1);
      bfF3.telegraphDamageTaken = -15;
      expect(internals.resolveBossTelegraphInterruptRatio(bfF3)).toBe(0);

      // T10 Veilcaster shielded ranged_barrage: returns Math.max(damageRatio, shieldBreakRatio)
      const veilShielded = makeVeilcasterAsher({
        id: 5905,
        formIndex: 2,
        hp: 1000,
        maxHp: 1000,
        shield: 40,
        maxShield: 100,
        chargeInterruptThresholdRatio: 0.1,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        telegraphDamageTaken: 10, // damageRatio = 0.10
        telegraphShieldDamageTaken: 60, // totalTelegraphShield = 100 >= minMeaningfulShield(20) -> shieldBreakRatio = 0.60
      });
      expect(internals.resolveBossTelegraphInterruptRatio(veilShielded)).toBeCloseTo(0.6, 6);

      // Trivial shield below minMeaningfulShield = max(10, thresholdHp * 0.2) = 20 falls back to damageRatio
      veilShielded.shield = 5;
      veilShielded.telegraphShieldDamageTaken = 10; // total = 15 < 20
      expect(internals.resolveBossTelegraphInterruptRatio(veilShielded)).toBeCloseTo(0.1, 6);

      // World-space Semicircular Charge-Interrupt Arc uses resolveBossTelegraphInterruptRatio SSOT (zero strokePath)
      const ratioSpy = vi.spyOn(internals, 'resolveBossTelegraphInterruptRatio');
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bfF1, 270, 320, 1, 'elite');
      expect(ratioSpy).toHaveBeenCalledWith(bfF1);
      expect(s.worldGfx.strokePathCount).toBe(0);
      ratioSpy.mockRestore();
    });

    it('2. applies WCAG AAA (>= 8.0:1) monotonic semantic counterplay colors to bossBarHpLabel with integer dirty-key caching and clean resets', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarHpColorKey: number;
        resetBossHudCache: () => void;
        startNewRun: () => void;
      };

      const boss = makeAshencrownAsher({
        id: 5910,
        formIndex: 3,
        hp: 3600,
        maxHp: 4800,
        shield: 320,
        maxShield: 480,
        entranceComplete: true,
        chargeInterruptStaggerTicks: 0,
        telegraphKind: undefined,
        telegraphTicksLeft: 0,
        telegraphTotalTicks: 0,
      });

      const cases: ReadonlyArray<{
        label: string;
        stateCode: number;
        offHex: string;
        onHex: string;
        configure: () => void;
      }> = [
        {
          label: 'default (state 0)',
          stateCode: 0,
          offHex: '#f4efe6',
          onHex: '#f4efe6',
          configure: () => {
            boss.entranceComplete = true;
            boss.chargeInterruptStaggerTicks = 0;
            boss.telegraphKind = undefined;
            boss.telegraphTicksLeft = 0;
            boss.telegraphTotalTicks = 0;
          },
        },
        {
          label: 'lunge_surge [蓄力可断] (state 1)',
          stateCode: 1,
          offHex: '#e2b687',
          onHex: '#fed7aa',
          configure: () => {
            boss.entranceComplete = true;
            boss.chargeInterruptStaggerTicks = 0;
            boss.telegraphKind = 'lunge_surge';
            boss.telegraphTicksLeft = 36;
            boss.telegraphTotalTicks = 60;
          },
        },
        {
          label: 'shielded ranged_barrage [可反噬盾] (state 2)',
          stateCode: 2,
          offHex: '#8ec5df',
          onHex: '#bae6fd',
          configure: () => {
            boss.entranceComplete = true;
            boss.chargeInterruptStaggerTicks = 0;
            boss.shield = 320;
            boss.telegraphKind = 'ranged_barrage';
            boss.telegraphTicksLeft = 36;
            boss.telegraphTotalTicks = 60;
          },
        },
        {
          label: 'unshielded ranged_barrage [齐射可断] (state 3)',
          stateCode: 3,
          offHex: '#dbc26b',
          onHex: '#fde68a',
          configure: () => {
            boss.entranceComplete = true;
            boss.chargeInterruptStaggerTicks = 0;
            boss.shield = 0;
            boss.telegraphKind = 'ranged_barrage';
            boss.telegraphTicksLeft = 36;
            boss.telegraphTotalTicks = 60;
          },
        },
        {
          label: 'heat_flare [热浪控温] (state 4)',
          stateCode: 4,
          offHex: '#de9fa8',
          onHex: '#fecdd3',
          configure: () => {
            boss.entranceComplete = true;
            boss.chargeInterruptStaggerTicks = 0;
            boss.telegraphKind = 'heat_flare';
            boss.telegraphTicksLeft = 36;
            boss.telegraphTotalTicks = 54;
          },
        },
        {
          label: 'interruptStaggered [破招僵直] (state 5)',
          stateCode: 5,
          offHex: '#dec85e',
          onHex: '#fef08a',
          configure: () => {
            boss.entranceComplete = true;
            boss.chargeInterruptStaggerTicks = 30;
            boss.telegraphKind = 'lunge_surge';
            boss.telegraphTicksLeft = 20;
            boss.telegraphTotalTicks = 60;
          },
        },
      ];

      for (const c of cases) {
        c.configure();

        // Flash-OFF
        renderHudFrame(s, 20, boss, false, 0);
        expect(s.bossBarHpLabel.style.color, `${c.label} Flash-OFF color`).toBe(c.offHex);
        expect(internals.lastBossBarHpColorKey, `${c.label} Flash-OFF key`).toBe((c.stateCode << 1) | 0);
        const offCr = wcagContrastRatio(parseCssHex(c.offHex), 0x0b0e14);
        expect(offCr, `${c.label} Flash-OFF WCAG AAA >= 8.0:1`).toBeGreaterThanOrEqual(8.0);

        // Flash-ON
        renderHudFrame(s, 20, boss, true, 1);
        expect(s.bossBarHpLabel.style.color, `${c.label} Flash-ON color`).toBe(c.onHex);
        expect(internals.lastBossBarHpColorKey, `${c.label} Flash-ON key`).toBe((c.stateCode << 1) | 1);
        const onCr = wcagContrastRatio(parseCssHex(c.onHex), 0x0b0e14);
        expect(onCr, `${c.label} Flash-ON WCAG AAA >= 8.0:1`).toBeGreaterThanOrEqual(8.0);

        // Strict Flash-OFF < Flash-ON luminance monotonicity for active states 1..5
        if (c.stateCode >= 1) {
          expect(
            relativeLuminance(parseCssHex(c.offHex)),
            `${c.label}: L(Flash-OFF) < L(Flash-ON)`,
          ).toBeLessThan(relativeLuminance(parseCssHex(c.onHex)));
        }
      }

      // Zero redundant setColor across 60 steady frames while telegraph ticks down
      boss.chargeInterruptStaggerTicks = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 50;
      boss.telegraphTotalTicks = 60;
      renderHudFrame(s, 20, boss, true, 1);
      const setColorSpy = vi.spyOn(s.bossBarHpLabel, 'setColor');
      for (let f = 0; f < 60; f += 1) {
        boss.telegraphTicksLeft = Math.max(1, 50 - (f % 30));
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(setColorSpy).toHaveBeenCalledTimes(0);
      setColorSpy.mockRestore();

      // Clean reset back to #f4efe6 when telegraph ends & when entering
      boss.telegraphTicksLeft = 0;
      renderHudFrame(s, 20, boss, true, 1);
      expect(s.bossBarHpLabel.style.color).toBe('#f4efe6');
      expect(internals.lastBossBarHpColorKey).toBe(1);

      boss.telegraphTicksLeft = 30;
      boss.entranceComplete = false;
      boss.y = 90;
      renderHudFrame(s, 20, boss, true, 1);
      expect(s.bossBarHpLabel.style.color).toBe('#f4efe6');
      expect(internals.lastBossBarHpColorKey).toBe(1);

      // Clean cache reset to -1 on resetBossHudCache() & startNewRun()
      boss.entranceComplete = true;
      boss.y = 260;
      renderHudFrame(s, 20, boss, true, 1);
      expect(internals.lastBossBarHpColorKey).toBe((1 << 1) | 1);
      internals.resetBossHudCache();
      expect(internals.lastBossBarHpColorKey).toBe(-1);

      renderHudFrame(s, 20, boss, true, 1);
      expect(internals.lastBossBarHpColorKey).toBe((1 << 1) | 1);
      internals.startNewRun();
      expect(internals.lastBossBarHpColorKey).toBe(-1);
    });

    it('3. renders live 4px counterplay telegraph & 2px interrupt sub-track before phase notches with monotonic 8-tier Flash (WCAG >= 4.5:1), exact ratio widths, and clean entering/stagger suppression', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossTelegraphInterruptRatio: (asher: Asher) => number;
      };
      const flashTiers = [
        { flashEnabled: false, flashIntensity: 0 },
        { flashEnabled: true, flashIntensity: 0.05 },
        { flashEnabled: true, flashIntensity: 0.1 },
        { flashEnabled: true, flashIntensity: 0.25 },
        { flashEnabled: true, flashIntensity: 0.5 },
        { flashEnabled: true, flashIntensity: 0.75 },
        { flashEnabled: true, flashIntensity: 0.9 },
        { flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      const telegraphCases: ReadonlyArray<{
        label: string;
        tide: number;
        tagCode: 1 | 2 | 3 | 4;
        makeBoss: () => Asher;
        expectOverlay: boolean;
      }> = [
        {
          label: 'T15 Breachfang lunge_surge (damageRatio)',
          tide: 15,
          tagCode: 1,
          makeBoss: () =>
            makeBreachfangAsher({
              id: 5921,
              formIndex: 1,
              hp: 1200,
              maxHp: 1500,
              shield: 0,
              maxShield: 0,
              entranceComplete: true,
              chargeInterruptThresholdRatio: 0.06, // thresholdHp = 90
              telegraphKind: 'lunge_surge',
              telegraphTicksLeft: 24,
              telegraphTotalTicks: 60, // teleProgress = 0.60
              telegraphDamageTaken: 54, // damageRatio = 0.60
              telegraphShieldDamageTaken: 0,
            }),
          expectOverlay: true,
        },
        {
          label: 'T10 Veilcaster shielded ranged_barrage (shieldBreakRatio)',
          tide: 10,
          tagCode: 2,
          makeBoss: () =>
            makeVeilcasterAsher({
              id: 5922,
              formIndex: 2,
              hp: 900,
              maxHp: 1000,
              shield: 45,
              maxShield: 100,
              entranceComplete: true,
              chargeInterruptThresholdRatio: 0.1,
              telegraphKind: 'ranged_barrage',
              telegraphTicksLeft: 18,
              telegraphTotalTicks: 60, // teleProgress = 0.70
              telegraphDamageTaken: 0,
              telegraphShieldDamageTaken: 55, // shieldBreakRatio = 55 / 100 = 0.55
            }),
          expectOverlay: true,
        },
        {
          label: 'T10 Veilcaster unshielded ranged_barrage (damageRatio)',
          tide: 10,
          tagCode: 3,
          makeBoss: () =>
            makeVeilcasterAsher({
              id: 5923,
              formIndex: 2,
              hp: 900,
              maxHp: 1000,
              shield: 0,
              maxShield: 0,
              entranceComplete: true,
              chargeInterruptThresholdRatio: 0.1, // thresholdHp = 100
              telegraphKind: 'ranged_barrage',
              telegraphTicksLeft: 30,
              telegraphTotalTicks: 60, // teleProgress = 0.50
              telegraphDamageTaken: 42, // damageRatio = 0.42
              telegraphShieldDamageTaken: 0,
            }),
          expectOverlay: true,
        },
        {
          label: 'T20 Ashencrown heat_flare (non-interruptible)',
          tide: 20,
          tagCode: 4,
          makeBoss: () =>
            makeAshencrownAsher({
              id: 5924,
              formIndex: 1,
              hp: 2200,
              maxHp: 2400,
              shield: 0,
              maxShield: 0,
              entranceComplete: true,
              telegraphKind: 'heat_flare',
              telegraphTicksLeft: 27,
              telegraphTotalTicks: 54, // teleProgress = 0.50
              telegraphDamageTaken: 120,
              telegraphShieldDamageTaken: 0,
            }),
          expectOverlay: false,
        },
      ];

      for (const tc of telegraphCases) {
        let prevCastLum = -1;
        let prevOverlayLum = -1;

        for (const tier of flashTiers) {
          const boss = tc.makeBoss();
          renderHudFrame(s, tc.tide, boss, tier.flashEnabled, tier.flashIntensity);
          expect(s.hudGfx.strokePathCount, `${tc.label}: zero strokePath`).toBe(0);
          expect(s.hudGfx.strokeRectCount, `${tc.label}: zero strokeRect`).toBe(0);

          const bar = s.bossPresentation.getState().bar;
          expect(bar.panelY, `${tc.label}: panelY fixed at 66`).toBe(66);
          expect(bar.panelY + bar.panelHeight, `${tc.label}: panel bottom fixed at 108`).toBe(108);
          const bx = bar.x;
          const by = bar.panelY + 24;
          const bw = bar.width;
          const bh = 12;
          const subTrackY = by + bh - 4;
          const fillY = by + bh - 3;

          // Backdrop (4px, 0x0b0e14) + top divider (1px, 0x06080c)
          const backdropIdx = s.hudGfx.ops.findIndex(
            (o) =>
              o.op === 'rect' &&
              o.color === 0x0b0e14 &&
              o.x === bx &&
              o.y === subTrackY &&
              o.w === bw &&
              o.h === 4,
          );
          expect(backdropIdx, `${tc.label} tier=${tier.flashIntensity}: 4px backdrop present`).toBeGreaterThanOrEqual(0);

          const dividerIdx = s.hudGfx.ops.findIndex(
            (o, idx) =>
              idx > backdropIdx &&
              o.op === 'rect' &&
              o.color === 0x06080c &&
              o.x === bx &&
              o.y === subTrackY &&
              o.w === bw &&
              o.h === 1,
          );
          expect(dividerIdx, `${tc.label} tier=${tier.flashIntensity}: 1px top divider present`).toBeGreaterThan(backdropIdx);

          // Left-to-right 3px telegraph cast fill
          const teleProgress = 1 - (boss.telegraphTicksLeft ?? 0) / Math.max(1, boss.telegraphTotalTicks ?? 1);
          const expectedCastW = Math.max(2, bw * teleProgress);
          const castIdx = s.hudGfx.ops.findIndex(
            (o, idx) =>
              idx > dividerIdx &&
              o.op === 'rect' &&
              o.x === bx &&
              o.y === fillY &&
              o.h === 3,
          );
          expect(castIdx, `${tc.label} tier=${tier.flashIntensity}: 3px cast fill present`).toBeGreaterThan(dividerIdx);
          const castOp = s.hudGfx.ops[castIdx]!;
          expect(castOp.w ?? 0, `${tc.label}: cast fill width matches teleProgress`).toBeCloseTo(expectedCastW, 3);

          const castBlended = blendOverBg(castOp.color, castOp.alpha, 0x0b0e14);
          const castCr = wcagContrastRatio(castBlended, 0x0b0e14);
          const castLum = relativeLuminance(castBlended);
          expect(castCr, `${tc.label} tier=${tier.flashIntensity}: cast fill CR >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
          expect(castLum, `${tc.label} tier=${tier.flashIntensity}: cast fill 8-tier monotonic`).toBeGreaterThan(prevCastLum);
          prevCastLum = castLum;

          // 2px interrupt-break overlay for interruptible telegraphs (1|2|3), never for heat_flare (4)
          const overlayIdx = s.hudGfx.ops.findIndex(
            (o, idx) =>
              idx > castIdx &&
              o.op === 'rect' &&
              o.x === bx &&
              o.y === fillY &&
              o.h === 2,
          );
          if (tc.expectOverlay) {
            expect(overlayIdx, `${tc.label} tier=${tier.flashIntensity}: 2px interrupt overlay present`).toBeGreaterThan(castIdx);
            const overlayOp = s.hudGfx.ops[overlayIdx]!;
            const expectedRatio = internals.resolveBossTelegraphInterruptRatio(boss);
            expect(overlayOp.w ?? 0, `${tc.label}: interrupt overlay width matches SSOT ratio`).toBeCloseTo(
              Math.max(2, bw * expectedRatio),
              3,
            );
            const overlayBlended = blendOverBg(overlayOp.color, overlayOp.alpha, 0x0b0e14);
            const overlayCr = wcagContrastRatio(overlayBlended, 0x0b0e14);
            const overlayLum = relativeLuminance(overlayBlended);
            expect(overlayCr, `${tc.label} tier=${tier.flashIntensity}: overlay CR >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
            expect(overlayLum, `${tc.label} tier=${tier.flashIntensity}: overlay brighter than cast fill`).toBeGreaterThan(castLum);
            expect(overlayLum, `${tc.label} tier=${tier.flashIntensity}: overlay 8-tier monotonic`).toBeGreaterThan(prevOverlayLum);
            prevOverlayLum = overlayLum;
          } else {
            expect(overlayIdx, `${tc.label}: no interrupt overlay for heat_flare`).toBe(-1);
          }

          // Carved phase notches (0x06080c, h = 16, w = 3) MUST be drawn AFTER sub-track & overlay
          const notchIndices = s.hudGfx.ops
            .map((o, idx) => ({ o, idx }))
            .filter(({ o }) => o.op === 'rect' && o.color === 0x06080c && o.h === 16 && o.w === 3)
            .map(({ idx }) => idx);
          expect(notchIndices.length, `${tc.label}: 2 carved phase notches present`).toBe(2);
          const lastSubTrackIdx = overlayIdx >= 0 ? overlayIdx : castIdx;
          for (const nIdx of notchIndices) {
            expect(nIdx, `${tc.label}: carved phase notch drawn AFTER sub-track`).toBeGreaterThan(lastSubTrackIdx);
          }
        }
      }

      // Zero interrupt progress (<= 0.01) omits the 2px interrupt overlay while keeping the 3px cast fill
      const zeroDmgBf = makeBreachfangAsher({
        id: 5925,
        formIndex: 1,
        hp: 1500,
        maxHp: 1500,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        telegraphDamageTaken: 0,
        telegraphShieldDamageTaken: 0,
      });
      renderHudFrame(s, 15, zeroDmgBf, true, 1);
      const barZero = s.bossPresentation.getState().bar;
      const fillYZero = barZero.panelY + 24 + 12 - 3;
      expect(s.hudGfx.ops.some((o) => o.op === 'rect' && o.x === barZero.x && o.y === fillYZero && o.h === 3)).toBe(true);
      expect(s.hudGfx.ops.some((o) => o.op === 'rect' && o.x === barZero.x && o.y === fillYZero && o.h === 2)).toBe(false);

      // Suppression 1: suppressed completely during isBossEntering
      zeroDmgBf.entranceComplete = false;
      zeroDmgBf.y = 90;
      zeroDmgBf.telegraphDamageTaken = 50;
      renderHudFrame(s, 15, zeroDmgBf, true, 1);
      expect(
        s.hudGfx.ops.some((o) => o.op === 'rect' && o.x === barZero.x && o.y === fillYZero - 1 && o.h === 4),
        'entering Boss suppresses telegraph sub-track backdrop',
      ).toBe(false);
      expect(
        s.hudGfx.ops.some((o) => o.op === 'rect' && o.x === barZero.x && o.y === fillYZero && (o.h === 3 || o.h === 2)),
        'entering Boss suppresses telegraph cast fill & interrupt overlay',
      ).toBe(false);

      // Suppression 2: yields cleanly to stagger sub-track when interruptStaggered activates
      zeroDmgBf.entranceComplete = true;
      zeroDmgBf.y = 300;
      zeroDmgBf.chargeInterruptStaggerTicks = 30;
      renderHudFrame(s, 15, zeroDmgBf, true, 1);
      const staggerRects = s.hudGfx.ops.filter(
        (o) => o.op === 'rect' && o.x === barZero.x && o.y === fillYZero && o.h === 3,
      );
      expect(staggerRects.length, 'strictly 1 stagger 3px strip drawn when interruptStaggered').toBe(1);
      expect(staggerRects[0]!.color, 'stagger strip uses canonical golden 0xfbbf24').toBe(0xfbbf24);
      expect(
        s.hudGfx.ops.some((o) => o.op === 'rect' && o.x === barZero.x && o.y === fillYZero && o.h === 2),
        'no 2px interrupt overlay drawn during interruptStaggered',
      ).toBe(false);
    });
  });

  describe('Commit #61: R29-Render Audit Fixes ([R29-R1], [R29-R2], [R29-R3], [R29-R4])', () => {
    it('1. [R29-R1] gates world-space Boss telegraphs + Charge-Interrupt Arc on entering/morphing/staggered/expired ticks and unifies Boss HUD clip across tether halos, stagger arc, chevrons & painShackles', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
        drawTetherAnchorHalo: (
          g: AuditMockGraphics,
          asher: Asher,
          drawX: number,
          drawY: number,
          flashVisible: boolean,
        ) => void;
        lastBossBarTelegraphTagCode: number;
      };
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // 1A. World-space Boss telegraph & Charge-Interrupt Arc MUST NOT render when entering, morphing, staggered, or expired
      const suppressedStates: ReadonlyArray<{
        label: string;
        patch: Partial<Asher>;
      }> = [
        {
          label: 'isBossEntering (entranceComplete=false, y=110)',
          patch: { entranceComplete: false, y: 110, telegraphTicksLeft: 30, telegraphTotalTicks: 60 },
        },
        {
          label: 'phaseTransitionTicks > 0 (morph shield active)',
          patch: { entranceComplete: true, y: 260, phaseTransitionTicks: 18, telegraphTicksLeft: 30, telegraphTotalTicks: 60 },
        },
        {
          label: 'chargeInterruptStaggerTicks > 0 (interrupt stagger active)',
          patch: { entranceComplete: true, y: 260, chargeInterruptStaggerTicks: 24, telegraphTicksLeft: 30, telegraphTotalTicks: 60 },
        },
        {
          label: 'expired telegraphTicksLeft === 0 with residual telegraphKind & telegraphTotalTicks > 0',
          patch: { entranceComplete: true, y: 260, telegraphTicksLeft: 0, telegraphTotalTicks: 60 },
        },
      ];

      for (const sc of suppressedStates) {
        const baseline = makeVeilcasterAsher({
          id: 6101,
          formIndex: 2,
          x: 270,
          y: sc.patch.y ?? 260,
          shield: 120,
          maxShield: 120,
          activeTetherCount: 0,
          shieldTetherReduction: 0,
          entranceComplete: sc.patch.entranceComplete ?? true,
          phaseTransitionTicks: sc.patch.phaseTransitionTicks ?? 0,
          chargeInterruptStaggerTicks: sc.patch.chargeInterruptStaggerTicks ?? 0,
          telegraphKind: null,
          telegraphTicksLeft: 0,
          telegraphTotalTicks: 0,
          telegraphDamageTaken: 40,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, baseline, baseline.x, baseline.y, 1, 'elite');
        const baseTriCount = s.worldGfx.ops.length;

        const withStaleTele = makeVeilcasterAsher({
          ...baseline,
          telegraphKind: 'ranged_barrage',
          ...sc.patch,
        });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, withStaleTele, withStaleTele.x, withStaleTele.y, 1, 'elite');
        expect(
          s.worldGfx.ops.length,
          `[R29-R1] ${sc.label}: world-space ranged_barrage sightlines & interrupt arc strictly suppressed`,
        ).toBe(baseTriCount);
        expect(s.worldGfx.strokePathCount).toBe(0);

        // HUD drawBossHudAndWarning must ALSO suppress telegraph tag/sub-track in all 4 states
        s.sim.phase = 'combat';
        s.sim.tide = 10;
        s.sim.ashers = [withStaleTele];
        s.bossPresentation.update(
          { tide: 10, tideTick: 300, pendingSpawns: [], activeBoss: withStaleTele, visualTimeMs: 600 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(
          internals.lastBossBarTelegraphTagCode,
          `[R29-R1] ${sc.label}: HUD telegraphTagCode suppressed to 0`,
        ).toBe(0);
      }

      // 1B. drawTetherAnchorHalo clips escort halo (r + 6.5) strictly below Boss HP Bar (>= 110) and Live Law Badge (>= 131)
      const topEscort = makeTetheredHusk(6102, 6101, 220, 129); // minY = 108 + 19 + 2 = 129 -> r+6.5 halo reaches y=103.5 < 110!
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = false;
      s.worldGfx.clear();
      internals.drawTetherAnchorHalo(s.worldGfx, topEscort, topEscort.x, topEscort.y, true);
      expect(s.worldGfx.ops.length).toBeGreaterThan(8);
      for (const op of s.worldGfx.ops) {
        if (op.op === 'tri') {
          expect(
            Math.min(op.y!, op.y1!, op.y2!),
            '[R29-R1] tether anchor halo clips >= 110 under Top Boss HP Bar',
          ).toBeGreaterThanOrEqual(110 - 1e-4);
        }
      }

      internals.bossLawBadgeVisible = true;
      s.worldGfx.clear();
      internals.drawTetherAnchorHalo(s.worldGfx, topEscort, topEscort.x, topEscort.y, true);
      expect(s.worldGfx.ops.length).toBeGreaterThan(8);
      for (const op of s.worldGfx.ops) {
        if (op.op === 'tri') {
          expect(
            Math.min(op.y!, op.y1!, op.y2!),
            '[R29-R1] tether anchor halo clips >= 131 under Live Law Badge',
          ).toBeGreaterThanOrEqual(131 - 1e-4);
        }
      }

      // 1C. drawAsher stagger arc respects TOP_ENGAGE_Y when non-Boss & HUD inactive, 110 under Boss bar, 131 under Law badge
      const nonBossStagger: Asher = {
        ...makeBreachfangAsher({
          id: 6103,
          x: 270,
          y: 157,
          radius: 49,
          shield: 0,
          maxShield: 0,
          chargeInterruptStaggerTicks: 40,
        }),
        isBoss: false,
      };
      internals.bossBarBoundsApplied = false;
      internals.bossLawBadgeVisible = false;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, nonBossStagger, 270, 157, 1, 'elite');
      const staggerAbove110 = s.worldGfx.ops.some(
        (o) =>
          o.op === 'tri' &&
          (o.color === 0x0b0e14 || o.color === 0xfbbf24) &&
          Math.min(o.y!, o.y1!, o.y2!) < 108 &&
          Math.min(o.y!, o.y1!, o.y2!) >= TOP_ENGAGE_Y - 1e-4,
      );
      expect(
        staggerAbove110,
        '[R29-R1] stagger arc uses TOP_ENGAGE_Y (not hardcoded 110) when Boss HUD is inactive on non-Boss',
      ).toBe(true);

      // 1D. heat_flare danger chevrons & lunge_surge chevrons (WebGL + Canvas2D) clip to Boss HUD minY (110/131)
      for (const fastWebGL of [true, false] as const) {
        const scMode = attachSceneMocks(new AshtideScene(), fastWebGL);
        const modeInt = scMode as unknown as {
          bossBarBoundsApplied: boolean;
          bossLawBadgeVisible: boolean;
        };
        scMode.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        scMode.sim.phase = 'combat';
        scMode.sim.turret.heat = 95;
        scMode.sim.turret.overheated = false;
        modeInt.bossBarBoundsApplied = true;
        modeInt.bossLawBadgeVisible = true;

        // Place Boss high enough that heat_flare chevrons (cy + dangerRingR + 10 = cy + 97) straddle y=131
        const highFlare = makeAshencrownAsher({
          id: 6104,
          formIndex: 1,
          x: 270,
          y: 36,
          radius: 51,
          shield: 0,
          maxShield: 0,
          entranceComplete: true,
          telegraphKind: 'heat_flare',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 54,
        });
        scMode.worldGfx.clear();
        scMode.drawAsher(scMode.worldGfx, highFlare, highFlare.x, highFlare.y, 1, 'elite');
        for (const op of scMode.worldGfx.ops) {
          if (op.op === 'tri' && op.color === 0xffb4be) {
            expect(
              Math.min(op.y!, op.y1!, op.y2!),
              `[R29-R1] fast=${fastWebGL} heat_flare danger chevrons clip >= 131`,
            ).toBeGreaterThanOrEqual(131 - 1e-4);
          }
        }

        // lunge_surge chevrons straddling y=131 (cy + interruptArcR + 18 = cy + 96 -> topY = 126 < 131 when cy=38)
        const highLunge = makeBreachfangAsher({
          id: 6105,
          formIndex: 3,
          x: 270,
          y: 38,
          radius: 49,
          shield: 0,
          maxShield: 0,
          entranceComplete: true,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
        });
        scMode.worldGfx.clear();
        scMode.drawAsher(scMode.worldGfx, highLunge, highLunge.x, highLunge.y, 1, 'elite');
        if (fastWebGL) {
          for (const op of scMode.worldGfx.ops) {
            if (op.op === 'tri') {
              expect(
                Math.min(op.y!, op.y1!, op.y2!),
                '[R29-R1] WebGL lunge_surge chevrons clip >= 131 under Law Badge',
              ).toBeGreaterThanOrEqual(131 - 1e-4);
            }
          }
        } else {
          expect(scMode.worldGfx.pathYs.length).toBeGreaterThan(0);
          for (const py of scMode.worldGfx.pathYs) {
            expect(
              py,
              '[R29-R1] Canvas2D lunge_surge chevrons clip >= 131 under Law Badge',
            ).toBeGreaterThanOrEqual(131 - 1e-4);
          }
        }
      }

      // 1E. Boss-linked #43 painShackles clip strictly below Boss HP Bar (>= 110) and Live Law Badge (>= 131)
      const shackleBoss = makeAshencrownAsher({
        id: 6106,
        formIndex: 1,
        x: 270,
        y: 165,
        entranceComplete: true,
      });
      const highGrunt = makeTetheredHusk(6107, 6106, 170, 95); // y=95 is above 110 & 131 but engageable (95+19=114 > 74)
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      s.sim.ashers = [shackleBoss, highGrunt];
      s.sim.painShackles = [
        { id: 6108, aId: shackleBoss.id, bId: highGrunt.id, remainingTicks: 120, maxTicks: 180 },
      ];
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = true;
      s.fxGfx.clear();
      s.renderWorld(1);
      const shackleTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
      expect(shackleTris.length, '[R29-R1] Boss-linked painShackle drew clipped geometry').toBeGreaterThan(4);
      for (const tri of shackleTris) {
        expect(
          Math.min(tri.y!, tri.y1!, tri.y2!),
          '[R29-R1] Boss-linked #43 painShackle clips >= 131 under Live Law Badge',
        ).toBeGreaterThanOrEqual(131 - 1e-4);
      }
      s.sim.painShackles = [];
    });

    it('2. [R29-R2] counts Roman numerals as 1.0em, compacts/scales extreme Boss HP bar strings to fit strictly inside [nameRight+4, formLeft-4], and unifies meaningful shield-backfire parity between HUD & world arc', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarAvailW: number;
        lastBossBarHpScale: number;
        lastBossBarTelegraphTagCode: number;
        isMeaningfulBarrageBackfireShield: (asher: Asher) => boolean;
        resetBossHudCache: () => void;
      };

      const measureWithRomanPx = (text: string, fontSize: number): number => {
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
        return units * fontSize;
      };

      const renderBar = (tide: number, boss: Asher): void => {
        s.sim.phase = 'combat';
        s.sim.tide = tide;
        s.sim.ashers = [boss];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.bossPresentation.update(
          { tide, tideTick: 300, pendingSpawns: [], activeBoss: boss, visualTimeMs: 600 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      };

      // 2A. T20 extreme long case: 5-digit HP + 4-digit shield + tether + [可反噬盾] with Roman 'Ⅲ 三律·红线死斗' compacts cleanly & never overlaps
      const extremeT20 = makeAshencrownAsher({
        id: 6120,
        formIndex: 3,
        hp: 12800,
        maxHp: 12800,
        shield: 1280,
        maxShield: 1280,
        shieldTetherReduction: 0.45,
        shieldTetherMaxLinks: 2,
        activeTetherCount: 2,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      renderBar(20, extremeT20);
      const nameRight20 = 62 + measureWithRomanPx(s.bossBarNameLabel.text, 12);
      const formLeft20 = 478 - measureWithRomanPx(s.bossBarFormLabel.text, 11);
      const availW20 = Math.max(80, formLeft20 - nameRight20 - 8);
      expect(internals.lastBossBarAvailW).toBeCloseTo(availW20, 2);
      // Roman 'Ⅲ' counted as 1.0em shifts center slightly left vs old 0.58em estimate
      expect(s.bossBarHpLabel.x).toBe(Math.round((nameRight20 + formLeft20) * 0.5));
      expect(s.bossBarHpLabel.text).toBe('12800/12800 盾1280 织盾×2 [可反噬盾]');
      const compactW20 = measureWithRomanPx(s.bossBarHpLabel.text, 11) * s.bossBarHpLabel.scaleX;
      expect(compactW20).toBeLessThanOrEqual(availW20 + 0.5);
      expect(s.bossBarHpLabel.x - compactW20 * 0.5).toBeGreaterThanOrEqual(nameRight20 + 3.5);
      expect(s.bossBarHpLabel.x + compactW20 * 0.5).toBeLessThanOrEqual(formLeft20 - 3.5);

      // 2B. Ultra-long case exceeding availW even after compaction -> scales smoothly within [0.72, 1] and resets cleanly on normal text / resetBossHudCache
      extremeT20.hp = 9999999;
      extremeT20.maxHp = 9999999;
      extremeT20.shield = 999999;
      extremeT20.maxShield = 999999;
      renderBar(20, extremeT20);
      const ultraRawW = measureWithRomanPx(s.bossBarHpLabel.text, 11);
      expect(ultraRawW).toBeGreaterThan(availW20);
      expect(s.bossBarHpLabel.scaleX).toBeLessThan(1);
      expect(s.bossBarHpLabel.scaleX).toBeGreaterThanOrEqual(0.72);
      expect(internals.lastBossBarHpScale).toBeCloseTo(s.bossBarHpLabel.scaleX, 4);
      const scaledW = ultraRawW * s.bossBarHpLabel.scaleX;
      expect(scaledW).toBeLessThanOrEqual(availW20 + 0.5);

      // Returning to normal HP restores scaleX cleanly back to 1
      extremeT20.hp = 500;
      extremeT20.maxHp = 500;
      extremeT20.shield = 0;
      extremeT20.maxShield = 0;
      extremeT20.activeTetherCount = 0;
      extremeT20.telegraphKind = null;
      extremeT20.telegraphTicksLeft = 0;
      renderBar(20, extremeT20);
      expect(s.bossBarHpLabel.scaleX).toBe(1);
      expect(internals.lastBossBarHpScale).toBe(1);

      // And resetBossHudCache restores scale even when called while shrunk
      extremeT20.hp = 9999999;
      extremeT20.maxHp = 9999999;
      extremeT20.shield = 999999;
      extremeT20.maxShield = 999999;
      extremeT20.activeTetherCount = 2;
      extremeT20.telegraphKind = 'ranged_barrage';
      extremeT20.telegraphTicksLeft = 30;
      extremeT20.telegraphTotalTicks = 60;
      renderBar(20, extremeT20);
      expect(s.bossBarHpLabel.scaleX).toBeLessThan(1);
      internals.resetBossHudCache();
      expect(internals.lastBossBarHpScale).toBe(1);
      expect(s.bossBarHpLabel.scaleX).toBe(1);

      // 2C. Meaningful shield-backfire parity between drawBossHudAndWarning and drawAsher world-space arc
      const veil = makeVeilcasterAsher({
        id: 6121,
        formIndex: 2,
        x: 270,
        y: 360,
        hp: 1000,
        maxHp: 1000,
        shield: 5, // thresholdHp=100, minMeaningfulShield=20 -> trivial shield 5 < 20!
        maxShield: 100,
        escortAuraRadius: 0,
        activeTetherCount: 0,
        shieldTetherReduction: 0,
        chargeInterruptThresholdRatio: 0.1,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        telegraphDamageTaken: 20,
        telegraphShieldDamageTaken: 0,
      });
      const expectedArcR = computeBossVisualRadius(veil.radius) + 24;
      const isAtInterruptArcBand = (o: DrawRecord): boolean => {
        if (o.op !== 'tri' || o.x === undefined || o.y === undefined) return false;
        const d = Math.hypot(o.x - veil.x, o.y - veil.y);
        return o.y > veil.y + 30 && d >= expectedArcR - 10 && d <= expectedArcR + 10;
      };
      expect(internals.isMeaningfulBarrageBackfireShield(veil)).toBe(false);
      renderBar(10, veil);
      expect(internals.lastBossBarTelegraphTagCode, 'trivial shield shows [齐射可断] (3), NOT [可反噬盾] (2)').toBe(3);
      expect(s.bossBarHpLabel.text).toContain('[齐射可断]');
      expect(s.bossBarHpLabel.text).not.toContain('[可反噬盾]');
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, veil, veil.x, veil.y, 1, 'elite', true);
      const trivialSteelTris = s.worldGfx.ops.filter(
        (o) => isAtInterruptArcBand(o) && o.color === 0x94a3b8,
      );
      const trivialCyanTris = s.worldGfx.ops.filter(
        (o) => isAtInterruptArcBand(o) && (o.color === 0x7dd3fc || o.color === 0x5cc2e2),
      );
      expect(trivialSteelTris.length, 'trivial shield world arc uses neutral steel rim').toBeGreaterThanOrEqual(16);
      expect(trivialCyanTris.length, 'trivial shield world arc suppresses cyan backfire rim').toBe(0);

      // Cumulative shield + telegraphShieldDamageTaken = 5 + 15 = 20 >= minMeaningfulShield(20) -> BOTH HUD & world arc flip to backfire!
      veil.telegraphShieldDamageTaken = 15;
      expect(internals.isMeaningfulBarrageBackfireShield(veil)).toBe(true);
      renderBar(10, veil);
      expect(internals.lastBossBarTelegraphTagCode, 'meaningful cumulative shield shows [可反噬盾] (2)').toBe(2);
      expect(s.bossBarHpLabel.text).toContain('[可反噬盾]');
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, veil, veil.x, veil.y, 1, 'elite', true);
      const meaningfulCyanTris = s.worldGfx.ops.filter(
        (o) => isAtInterruptArcBand(o) && o.color === 0x7dd3fc,
      );
      expect(meaningfulCyanTris.length, 'meaningful cumulative shield world arc uses cyan backfire rim').toBeGreaterThanOrEqual(16);
    });

    it('3. [R29-R3] clears residual BossPresentation phase/walk-in state across kill-drain & new Boss spawn, resets bossBarBoundsApplied in resetBossHudCache, and preserves law-sweep 340ms anti-strobe cooldown across !lawBadgeActive gaps', () => {
      // 3A. BossPresentationController: kill-drain completion + stale onPhaseChange NEVER bleeds onto Boss B frame 0
      const ctrl = new BossPresentationController();
      const bossA = makeBossSnapshot({ id: 6131, hp: 560, maxHp: 560, formIndex: 1, y: 200 });
      ctrl.update(makePresInput({ tide: 5, tideTick: 200, activeBoss: bossA }), 16, DEFAULT_ACCESSIBILITY);
      ctrl.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, 'tidebringer-ironspine');
      ctrl.update(
        makePresInput({ tide: 5, tideTick: 210, activeBoss: { ...bossA, hp: 300, formIndex: 2 } }),
        16,
        DEFAULT_ACCESSIBILITY,
      );
      // Boss A dies -> complete 350ms kill-drain (trackedBossId -> null)
      ctrl.update(makePresInput({ tide: 5, tideTick: 220, activeBoss: null }), 16, DEFAULT_ACCESSIBILITY);
      const drained = ctrl.update(makePresInput({ tide: 5, tideTick: 250, activeBoss: null }), 400, DEFAULT_ACCESSIBILITY);
      expect(drained.bar.visible).toBe(false);

      // Late/stale onPhaseChange fires while trackedBossId === null before Boss B spawns on the same tide
      ctrl.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, 'tidebringer-ironspine');
      const bossB = makeBossSnapshot({
        id: 6132,
        name: '灰幕铸潮者',
        tidebringerId: 'tidebringer-veilcaster',
        hp: 900,
        maxHp: 900,
        formIndex: 1,
        y: 40,
      });
      const bossBFrame0 = ctrl.update(
        makePresInput({ tide: 5, tideTick: 260, activeBoss: bossB }),
        16,
        DEFAULT_ACCESSIBILITY,
      );
      expect(bossBFrame0.bar.justShiftedPhase, 'stale latch after kill-drain must NOT bleed onto Boss B frame 0').toBe(false);
      expect(bossBFrame0.bar.phaseFlashAlpha, 'stale phase flash must NOT bleed onto Boss B frame 0').toBe(0);
      expect(bossBFrame0.bar.phaseCalloutAlpha, 'stale phase callout must NOT bleed onto Boss B frame 0').toBe(0);
      expect(bossBFrame0.bar.shatteredNotchRatio, 'stale shattered notch must NOT bleed onto Boss B frame 0').toBeNull();
      expect(bossBFrame0.warning.warningActive, 'Boss B gets fresh walk-in warning').toBe(true);

      // Direct Boss B -> Boss C replacement with pending onPhaseChange ALSO clears frame 0 cleanly
      ctrl.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, 'tidebringer-veilcaster');
      const bossC = makeBossSnapshot({ id: 6133, hp: 1200, maxHp: 1200, formIndex: 1, y: 200 });
      const bossCFrame0 = ctrl.update(
        makePresInput({ tide: 5, tideTick: 270, activeBoss: bossC }),
        16,
        DEFAULT_ACCESSIBILITY,
      );
      expect(bossCFrame0.bar.justShiftedPhase, 'Boss B->C direct replacement clears explicitShiftLatch').toBe(false);
      expect(bossCFrame0.bar.phaseFlashAlpha).toBe(0);
      expect(bossCFrame0.bar.phaseCalloutAlpha).toBe(0);
      expect(bossCFrame0.bar.shatteredNotchRatio).toBeNull();

      // 3B. resetBossHudCache() resets bossBarBoundsApplied, lastBossBarHpScale, and lastBossBarHpTextUpdateMs
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossBarBoundsApplied: boolean;
        lastBossBarHpScale: number;
        lastBossBarHpTextUpdateMs: number;
        bossLawSweepMs: number;
        bossLawSweepBrightCooldownMs: number;
        bossLawSweepBright: boolean;
        resetBossHudCache: () => void;
      };
      internals.bossBarBoundsApplied = true;
      internals.lastBossBarHpScale = 0.8;
      internals.lastBossBarHpTextUpdateMs = 1234;
      internals.resetBossHudCache();
      expect(internals.bossBarBoundsApplied).toBe(false);
      expect(internals.lastBossBarHpScale).toBe(1);
      expect(internals.lastBossBarHpTextUpdateMs).toBe(-1);

      // 3C. Law-sweep anti-strobe 340ms cooldown is PRESERVED across brief !lawBadgeActive gaps (no strobe bypass!)
      s.sim.tide = 20;
      const ashen = makeAshencrownAsher({ id: 6134, formIndex: 1, x: 270, y: 260, entranceComplete: true });
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 700,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 1,
        },
      ]);
      expect(internals.bossLawSweepBright).toBe(true);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(340);

      // Brief !lawBadgeActive gap (e.g., boss momentarily absent / drawBossHudAndWarning non-law frame)
      s.sim.ashers = [];
      s.updateVisualEffects(16, 16, 0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawSweepMs, 'active sweep clears during !lawBadgeActive').toBe(0);
      expect(internals.bossLawSweepBright, 'active bright flag clears during !lawBadgeActive').toBe(false);
      expect(
        internals.bossLawSweepBrightCooldownMs,
        '[R29-R3] 340ms anti-strobe cooldown MUST be preserved & drained monotonically across !lawBadgeActive gap',
      ).toBe(324);

      // Law re-engages 32ms later (still well inside 340ms window!) -> MUST stay throttled (bright=false)!
      ashen.formIndex = 2;
      s.sim.ashers = [ashen];
      s.updateVisualEffects(32, 32, 0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(292);
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 703,
          targetId: ashen.id,
          kind: ashen.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: ashen.x,
          y: ashen.y,
          value: 2,
        },
      ]);
      expect(internals.bossLawSweepMs).toBe(480);
      expect(
        internals.bossLawSweepBright,
        '[R29-R3] re-trigger within 340ms after brief !lawBadgeActive gap stays throttled (bright=false)',
      ).toBe(false);

      // Cooldown still drains cleanly to 0 even when bossLawSweepMs === 0
      s.sim.ashers = [];
      s.updateVisualEffects(300, 300, 0);
      expect(internals.bossLawSweepMs).toBe(0);
      expect(internals.bossLawSweepBrightCooldownMs).toBe(0);
    });

    it('4. [R29-R4] throttles 60Hz routine Boss HP text re-uploads (<=16/sec) with instant semantic bypass and eliminates redundant Pass 1/3 250-Asher scans via activeBossScratch', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        visualTimeMs: number;
        activeBossScratch: Asher[];
        lastBossBarHpTextUpdateMs: number;
      };

      // 4A. 250-Asher zero-Boss frame: Pass 1 & Pass 3 must NOT rescan all 250 ashers (only Pass 0 + Pass 2 = 2 scans, not 4!)
      const horde: Asher[] = [];
      for (let i = 0; i < 250; i += 1) {
        horde.push({
          id: 7000 + i,
          kind: 'ash-crawler',
          name: '灰爬者',
          archetype: 'crawler',
          x: 80 + ((i * 37) % 380),
          y: 160 + ((i * 23) % 580),
          vx: 0,
          vy: 18,
          speed: 18,
          radius: 12,
          hp: 40,
          maxHp: 40,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.2,
          contactDamage: 5,
          reward: 4,
          isBoss: false,
          formIndex: 0,
          hitFlashMs: 0,
        });
      }
      let indexedReads = 0;
      const proxiedHorde = new Proxy(horde, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            indexedReads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      s.sim.phase = 'combat';
      s.sim.ashers = proxiedHorde;
      s.worldGfx.clear();
      s.renderWorld(1);
      // Eliminates Pass 1 (250) + Pass 3 (250) + Law 2 rule override (250) redundant scans: drops from 2001 reads down to 1251 reads (-750 reads/frame!)
      expect(
        indexedReads,
        '[R29-R4] Pass 1 & Pass 3 skip 250-Asher scans when activeBossScratch is used',
      ).toBeLessThanOrEqual(1300);
      expect(
        internals.activeBossScratch.length,
        '[R29-R4] activeBossScratch cleared after renderWorld (no stale refs)',
      ).toBe(0);

      // Living Boss walking in above TOP_ENGAGE_Y (y=24, r=38 -> y+r=62 <= 74) is STILL collected & rendered in Pass 1/3
      const walkInBoss = makeIronspineAsher({ id: 6140, x: 270, y: 24, radius: 38, entranceComplete: false });
      s.sim.ashers = [walkInBoss, ...horde.slice(0, 10)];
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(internals.activeBossScratch.length).toBe(0);
      expect(s.bossInputScratch.activeBoss).toBe(walkInBoss);

      // 4B. 60Hz continuous damage throttles routine Boss HP text re-uploads to <=16/sec while bar fill stays 60Hz, and semantic changes bypass immediately
      const boss = makeAshencrownAsher({
        id: 6141,
        formIndex: 2,
        hp: 5000,
        maxHp: 5000,
        shield: 400,
        maxShield: 400,
        entranceComplete: true,
        telegraphKind: null,
        telegraphTicksLeft: 0,
        telegraphTotalTicks: 0,
      });
      s.sim.tide = 20;
      s.sim.ashers = [boss];
      internals.visualTimeMs = 1000;
      s.bossPresentation.update(
        { tide: 20, tideTick: 300, pendingSpawns: [], activeBoss: boss, visualTimeMs: 1000 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const setTextSpy = vi.spyOn(s.bossBarHpLabel, 'setText');
      for (let frame = 1; frame <= 60; frame += 1) {
        internals.visualTimeMs = 1000 + frame * (1000 / 60);
        boss.hp = Math.max(100, 5000 - frame * 10);
        s.bossPresentation.update(
          { tide: 20, tideTick: 300 + frame, pendingSpawns: [], activeBoss: boss, visualTimeMs: internals.visualTimeMs },
          1000 / 60,
          DEFAULT_ACCESSIBILITY,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(
        setTextSpy.mock.calls.length,
        '[R29-R4] 60Hz continuous Boss damage throttles HP label setText from 60/sec to <= 16/sec',
      ).toBeLessThanOrEqual(16);
      expect(setTextSpy.mock.calls.length).toBeGreaterThanOrEqual(12);

      // Semantic bypass 1: telegraph start 16ms after last update MUST update text IMMEDIATELY
      setTextSpy.mockClear();
      internals.visualTimeMs = internals.lastBossBarHpTextUpdateMs + 16;
      boss.telegraphKind = 'ranged_barrage';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 60;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(setTextSpy).toHaveBeenCalledTimes(1);
      expect(s.bossBarHpLabel.text).toContain('[可反噬盾]');

      // Semantic bypass 2: shield break (>0 -> 0) 16ms later MUST update text IMMEDIATELY
      setTextSpy.mockClear();
      internals.visualTimeMs = internals.lastBossBarHpTextUpdateMs + 16;
      boss.shield = 0;
      s.bossPresentation.update(
        { tide: 20, tideTick: 370, pendingSpawns: [], activeBoss: boss, visualTimeMs: internals.visualTimeMs },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(setTextSpy).toHaveBeenCalledTimes(1);
      expect(s.bossBarHpLabel.text).toContain('[齐射可断]');

      // Semantic bypass 3: HP hitting 0 (death) 16ms later MUST update text IMMEDIATELY
      setTextSpy.mockClear();
      internals.visualTimeMs = internals.lastBossBarHpTextUpdateMs + 16;
      boss.hp = 0;
      s.sim.ashers = [];
      s.bossPresentation.update(
        { tide: 20, tideTick: 371, pendingSpawns: [], activeBoss: null, visualTimeMs: internals.visualTimeMs },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(setTextSpy).toHaveBeenCalledTimes(1);
      expect(s.bossBarHpLabel.text).toBe('0 / 5000');
      setTextSpy.mockRestore();
    });
  });

  describe('Commit #62: [R30-P2-1] resolveBossStaggerRatio SSOT alignment with DEFAULT_INTERRUPT_STAGGER_TICKS (27)', () => {
    it('[R30-P2-1] non-phaseCi Boss interrupts (Veilcaster P2/P3, Ironspine P3, Ashencrown P2/P3) start at 100% full stagger bar/ratio at DEFAULT_INTERRUPT_STAGGER_TICKS (27) while preserving Breachfang 54t/45t', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossStaggerRatio: (asher: Asher) => number;
        updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
      };

      const nonPhaseCiCases = [
        {
          label: 'T10 Veilcaster P2',
          tide: 10,
          boss: makeVeilcasterAsher({
            id: 6201,
            formIndex: 2,
            hp: 900,
            maxHp: 1500,
            shield: 0,
            maxShield: 0,
            chargeInterruptStaggerTicks: DEFAULT_INTERRUPT_STAGGER_TICKS,
          }),
        },
        {
          label: 'T10 Veilcaster P3',
          tide: 10,
          boss: makeVeilcasterAsher({
            id: 6202,
            formIndex: 3,
            hp: 400,
            maxHp: 1500,
            shield: 0,
            maxShield: 0,
            chargeInterruptStaggerTicks: DEFAULT_INTERRUPT_STAGGER_TICKS,
          }),
        },
        {
          label: 'Synthetic non-phaseCi Warden',
          tide: 5,
          boss: makeIronspineAsher({
            id: 6203,
            kind: 'synthetic-warden',
            tidebringerId: undefined,
            formIndex: 3,
            hp: 160,
            maxHp: 560,
            shield: 0,
            maxShield: 0,
            chargeInterruptStaggerTicks: DEFAULT_INTERRUPT_STAGGER_TICKS,
          }),
        },
        {
          label: 'T20 Ashencrown P2',
          tide: 20,
          boss: makeAshencrownAsher({
            id: 6204,
            formIndex: 2,
            hp: 4200,
            maxHp: 7200,
            shield: 0,
            maxShield: 0,
            chargeInterruptStaggerTicks: DEFAULT_INTERRUPT_STAGGER_TICKS,
          }),
        },
      ];

      for (const tc of nonPhaseCiCases) {
        expect(
          internals.resolveBossStaggerRatio(tc.boss),
          `${tc.label} tick-0 stagger ratio must be 1.0 (not 27/54 = 0.5)`,
        ).toBeCloseTo(1, 6);

        // Verify Top Boss HP Bar 3px golden stagger drain bar spans full trough width at tick 0
        s.sim.phase = 'combat';
        s.sim.tide = tc.tide;
        s.sim.ashers = [tc.boss];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.bossPresentation.update(
          { tide: tc.tide, tideTick: 300, pendingSpawns: [], activeBoss: tc.boss, visualTimeMs: 600 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        const staggerBarRect = s.hudGfx.ops.find(
          (o) =>
            o.op === 'rect' &&
            o.color === 0xfbbf24 &&
            o.h === 3 &&
            (o.y ?? 0) >= 88 &&
            (o.y ?? 0) <= 104,
        );
        expect(staggerBarRect, `${tc.label} draws 3px golden stagger sub-track`).toBeDefined();
        expect(
          staggerBarRect!.w,
          `${tc.label} golden stagger sub-track starts at 100% trough width (416px)`,
        ).toBeCloseTo(s.bossPresentation.getState().bar.width, 1);

        // Mid-drain (half of 27 ticks -> ~0.481)
        tc.boss.chargeInterruptStaggerTicks = Math.floor(DEFAULT_INTERRUPT_STAGGER_TICKS / 2);
        expect(internals.resolveBossStaggerRatio(tc.boss)).toBeCloseTo(
          Math.floor(DEFAULT_INTERRUPT_STAGGER_TICKS / 2) / DEFAULT_INTERRUPT_STAGGER_TICKS,
          6,
        );
      }

      // Preserve explicit phase.chargeInterrupt.staggerSec denominators for T15 Breachfang P1 & P3 from SSOT
      const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
      const bfP1Total = Math.round(bfDef.phases[0]!.chargeInterrupt!.staggerSec * 60);
      const bfP3Total = Math.round(bfDef.phases[2]!.chargeInterrupt!.staggerSec * 60);
      const bfP1 = makeBreachfangAsher({
        id: 6206,
        formIndex: 1,
        chargeInterruptStaggerTicks: Math.floor(bfP1Total / 2),
      });
      expect(internals.resolveBossStaggerRatio(bfP1), 'Breachfang P1 half stagger').toBeCloseTo(
        Math.floor(bfP1Total / 2) / bfP1Total,
        6,
      );
      const bfP3 = makeBreachfangAsher({
        id: 6207,
        formIndex: 3,
        chargeInterruptStaggerTicks: bfP3Total,
      });
      expect(internals.resolveBossStaggerRatio(bfP3), 'Breachfang P3 full stagger').toBeCloseTo(1, 6);

      // Commit #74B: T5 Ironspine P3 uses explicit phase.chargeInterrupt.staggerSec (0.75s = 45 ticks) from SSOT
      const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
      const ironP3Total = Math.round(ironDef.phases[2]!.chargeInterrupt!.staggerSec * 60);
      const ironP3 = makeIronspineAsher({
        id: 6208,
        formIndex: 3,
        hp: 160,
        maxHp: 560,
        shield: 0,
        maxShield: 0,
        chargeInterruptStaggerTicks: ironP3Total,
      });
      expect(internals.resolveBossStaggerRatio(ironP3), 'Ironspine P3 full stagger (45t)').toBeCloseTo(1, 6);
      ironP3.chargeInterruptStaggerTicks = Math.floor(ironP3Total / 2);
      expect(internals.resolveBossStaggerRatio(ironP3), 'Ironspine P3 half stagger').toBeCloseTo(
        Math.floor(ironP3Total / 2) / ironP3Total,
        6,
      );

      // Commit #68: T20 Ashencrown P3 uses explicit phase.chargeInterrupt.staggerSec (0.85s = 51 ticks) from SSOT
      const crownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
      const crownP3Total = Math.round(crownDef.phases[2]!.chargeInterrupt!.staggerSec * 60);
      const crownP3 = makeAshencrownAsher({
        id: 6205,
        formIndex: 3,
        hp: 2000,
        maxHp: 7200,
        shield: 0,
        maxShield: 0,
        chargeInterruptStaggerTicks: crownP3Total,
      });
      expect(internals.resolveBossStaggerRatio(crownP3), 'Ashencrown P3 full stagger (51t)').toBeCloseTo(1, 6);
      crownP3.chargeInterruptStaggerTicks = Math.floor(crownP3Total / 2);
      expect(internals.resolveBossStaggerRatio(crownP3), 'Ashencrown P3 half stagger').toBeCloseTo(
        Math.floor(crownP3Total / 2) / crownP3Total,
        6,
      );
    });
  });

  describe('Commit #65: R31-Render/Outro Audit Fixes ([R31-R1..R4])', () => {
    it('1. [R31-R1] aligns resolveBossEffectiveInterruptThreshold 1:1 with Sim maybeTriggerTidebringerChargeInterrupt (phaseCi precedence, finite/0.35 clamp, fallback parity)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossEffectiveInterruptThreshold: (asher: Asher) => number;
        resolveBossTelegraphInterruptRatio: (asher: Asher) => number;
        isMeaningfulBarrageBackfireShield: (asher: Asher) => boolean;
      };

      // 1A. Authoritative phase.chargeInterrupt takes precedence over stale/overridden/Infinity asher.chargeInterruptThresholdRatio
      const bfP1Stale = makeBreachfangAsher({
        id: 6501,
        formIndex: 1,
        hp: 1000,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: 0.1,
        telegraphDamageTaken: 30,
      });
      expect(
        internals.resolveBossEffectiveInterruptThreshold(bfP1Stale),
        'Breachfang P1 phaseCi (0.06) overrides stale 0.1 chargeInterruptThresholdRatio',
      ).toBeCloseTo(0.06, 6);
      expect(
        internals.resolveBossTelegraphInterruptRatio(bfP1Stale),
        'Breachfang P1 interrupt ratio uses 0.06 (30/60 = 0.5)',
      ).toBeCloseTo(0.5, 6);

      // Direct live Sim 1:1 proof against maybeTriggerTidebringerChargeInterrupt
      const simState = createSimState(6501);
      const simBfP1 = makeBreachfangAsher({
        id: 6502,
        formIndex: 1,
        hp: 1000,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: 0.1,
        telegraphDamageTaken: 0,
      });
      const events: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(simState, simBfP1, 0, 59, events)).toBe(false);
      expect(internals.resolveBossTelegraphInterruptRatio(simBfP1)).toBeCloseTo(59 / 60, 6);
      expect(maybeTriggerTidebringerChargeInterrupt(simState, simBfP1, 0, 1, events)).toBe(true);

      const bfP1Inf = makeBreachfangAsher({
        id: 6503,
        formIndex: 1,
        hp: 1000,
        maxHp: 1000,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: Number.POSITIVE_INFINITY,
      });
      expect(
        internals.resolveBossEffectiveInterruptThreshold(bfP1Inf),
        'Breachfang P1 ignores Infinity chargeInterruptThresholdRatio via phaseCi SSOT',
      ).toBeCloseTo(0.06, 6);

      const bfP3Stale = makeBreachfangAsher({
        id: 6504,
        formIndex: 3,
        hp: 1500,
        maxHp: 1500,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: 0.25,
      });
      expect(
        internals.resolveBossEffectiveInterruptThreshold(bfP3Stale),
        'Breachfang P3 phaseCi (0.07) overrides stale 0.25 chargeInterruptThresholdRatio',
      ).toBeCloseTo(0.07, 6);

      // 1B. Non-phaseCi Bosses: sanitize Infinity/NaN and clamp > 0.35 to 0.35 (exact parity with sim clamp(raw, 0, 0.35))
      const veilOverCap = makeVeilcasterAsher({
        id: 6505,
        formIndex: 2,
        hp: 1000,
        maxHp: 1000,
        shield: 70,
        maxShield: 100,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: 0.9,
        telegraphDamageTaken: 175,
        telegraphShieldDamageTaken: 0,
      });
      expect(
        internals.resolveBossEffectiveInterruptThreshold(veilOverCap),
        'non-phaseCi ratio > 0.35 clamps to 0.35',
      ).toBeCloseTo(0.35, 6);
      expect(internals.resolveBossTelegraphInterruptRatio(veilOverCap)).toBeCloseTo(0.5, 6);
      expect(
        internals.isMeaningfulBarrageBackfireShield(veilOverCap),
        'thresholdHp=350 -> minMeaningfulShield=70 -> shield=70 is meaningful',
      ).toBe(true);

      const veilInf = makeVeilcasterAsher({
        id: 6506,
        formIndex: 2,
        hp: 1000,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: Number.POSITIVE_INFINITY,
        telegraphDamageTaken: 50,
      });
      expect(
        internals.resolveBossEffectiveInterruptThreshold(veilInf),
        'non-phaseCi Infinity falls back to 0.1 matching sim',
      ).toBeCloseTo(0.1, 6);
      expect(internals.resolveBossTelegraphInterruptRatio(veilInf)).toBeCloseTo(0.5, 6);

      // Verify Sim agrees on Veilcaster P2 undefined/Infinity fallback (0.1 -> 100 dmg threshold)
      const simVeilInf = makeVeilcasterAsher({
        id: 6507,
        formIndex: 2,
        hp: 1000,
        maxHp: 1000,
        shield: 0,
        maxShield: 0,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
        chargeInterruptThresholdRatio: Number.POSITIVE_INFINITY,
        telegraphDamageTaken: 0,
      });
      expect(maybeTriggerTidebringerChargeInterrupt(simState, simVeilInf, 0, 50, events)).toBe(false);
      expect(maybeTriggerTidebringerChargeInterrupt(simState, simVeilInf, 0, 50, events)).toBe(true);

      // 1C. Live sim-stamped ratios (Veilcaster P2/P3 0.04, Ashencrown P2 0.03) and universal 0.1 fallback (Ironspine P3, Ashencrown P3)
      const veilStamped = makeVeilcasterAsher({
        id: 6508,
        formIndex: 2,
        chargeInterruptThresholdRatio: 0.04,
      });
      expect(internals.resolveBossEffectiveInterruptThreshold(veilStamped)).toBeCloseTo(0.04, 6);

      const crownP2Stamped = makeAshencrownAsher({
        id: 6509,
        formIndex: 2,
        chargeInterruptThresholdRatio: 0.03,
      });
      expect(internals.resolveBossEffectiveInterruptThreshold(crownP2Stamped)).toBeCloseTo(0.03, 6);

      const ironP3 = makeIronspineAsher({
        id: 6510,
        formIndex: 3,
        chargeInterruptThresholdRatio: 0,
      });
      // Commit #74B: Ironspine P3 has explicit phase.chargeInterrupt.damageThresholdRatio = 0.06 (overrides stale 0)
      expect(internals.resolveBossEffectiveInterruptThreshold(ironP3)).toBeCloseTo(0.06, 6);

      const synthFallback = makeIronspineAsher({
        id: 6512,
        kind: 'synthetic-warden',
        tidebringerId: undefined,
        formIndex: 3,
        chargeInterruptThresholdRatio: 0,
      });
      expect(internals.resolveBossEffectiveInterruptThreshold(synthFallback)).toBeCloseTo(0.1, 6);

      const crownP3 = makeAshencrownAsher({
        id: 6511,
        formIndex: 3,
        chargeInterruptThresholdRatio: 0,
      });
      // Commit #68: Ashencrown P3 has explicit phase.chargeInterrupt.damageThresholdRatio = 0.045 (overrides stale 0)
      expect(internals.resolveBossEffectiveInterruptThreshold(crownP3)).toBeCloseTo(0.045, 6);
    });

    it('2. [R31-R2] clamps climaxVictoryOutro.update with safeStrobeDtMs in both effDtMs > 0 and effDtMs === 0 hitstop branches', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'victory';

      // 2A. effDtMs > 0 branch: huge rawDtMs (4000ms) with strobeCooldownDtMs=0 MUST NOT skip Act 1/2 into settlement
      s.climaxVictoryOutro.start(true);
      s.updateVisualEffects(4000, 16, 0, 0);
      expect(s.climaxVictoryOutro.getSnapshot().elapsedMs, 'effDtMs>0 strobe freeze holds at 0ms').toBe(0);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

      // Wall-clamped strobeCooldownDtMs=50ms advances by exact 50ms despite 4000ms rawDtMs hitch
      s.updateVisualEffects(4000, 16, 0, 50);
      expect(s.climaxVictoryOutro.getSnapshot().elapsedMs, 'effDtMs>0 clamps to safeStrobeDtMs=50ms').toBe(50);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

      // 2B. effDtMs === 0 hitstop branch: huge rawDtMs (4000ms) with strobeCooldownDtMs=0 MUST NOT skip Act 1/2 into settlement
      s.climaxVictoryOutro.reset();
      s.climaxVictoryOutro.start(true);
      s.updateVisualEffects(4000, 0, 4000, 0);
      expect(s.climaxVictoryOutro.getSnapshot().elapsedMs, 'effDtMs===0 strobe freeze holds at 0ms').toBe(0);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

      // Wall-clamped strobeCooldownDtMs=60ms advances by exact 60ms during hitstop
      s.updateVisualEffects(4000, 0, 4000, 60);
      expect(s.climaxVictoryOutro.getSnapshot().elapsedMs, 'effDtMs===0 clamps to safeStrobeDtMs=60ms').toBe(60);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);

      // Normal 3-arg call (strobeCooldownDtMs defaults to rawDtMs) still advances cleanly
      s.updateVisualEffects(100, 0, 100);
      expect(s.climaxVictoryOutro.getSnapshot().elapsedMs).toBe(160);
    });

    it('3. [R31-R3] eliminates Climax Outro stale lastFlashFactor leak across reset()/start(a11y)/[B] inactive toggle and clears bossPresentation.bar.visible on early skip', () => {
      const offA11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: false,
        flashIntensity: 0,
      };

      // 3A. ClimaxVictoryOutroController.reset() resets lastFlashFactor back to 1 (zero cross-run leak)
      const ctrl = new ClimaxVictoryOutroController();
      const baseSnap = ctrl.getSnapshot();
      ctrl.start(true);
      ctrl.update(2000, offA11y);
      expect(ctrl.getSnapshot().flashFactor).toBe(0);
      ctrl.reset();
      expect(ctrl.getSnapshot().flashFactor, 'reset() restores lastFlashFactor to 1').toBe(1);
      // 1-arg start(true) remains backwards-compatible
      const compatSnap = ctrl.start(true);
      expect(compatSnap).toBe(baseSnap);
      expect(compatSnap.flashFactor).toBe(1);

      // 3B. ClimaxVictoryOutroController.start(true, accessibility) applies Flash-OFF on frame 0 with zero GC
      ctrl.reset();
      const frame0OffSnap = ctrl.start(true, offA11y);
      expect(frame0OffSnap).toBe(baseSnap);
      expect(frame0OffSnap.flashFactor, 'start(true, offA11y) sets flashFactor=0 immediately').toBe(0);
      expect(
        frame0OffSnap.dawnWashColor,
        'start(true, offA11y) uses steady dawn color on frame 0',
      ).toBe(CLIMAX_OUTRO_DAWN_STEADY_HEX);

      // 3C. AshtideScene [B] Flash toggle syncs climaxVictoryOutro even when inactive
      const s = attachSceneMocks(new AshtideScene(), true);
      expect(s.climaxVictoryOutro.getSnapshot().active).toBe(false);
      expect(s.climaxVictoryOutro.getSnapshot().flashFactor).toBe(1);
      // Cycle 100% -> 50% -> OFF
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
      s.cycleFlashAccessibility();
      expect(s.accessibility.flashEnabled).toBe(false);
      expect(
        s.climaxVictoryOutro.getSnapshot().flashFactor,
        '[B] Flash-OFF syncs climaxVictoryOutro even while inactive',
      ).toBe(0);

      // 3D. Climax run_end passes this.accessibility to climaxVictoryOutro.start(true, this.accessibility)
      // and early skip clears bossPresentation.getState().bar.visible immediately
      const ashen = makeAshencrownAsher({ id: 6531, formIndex: 3, hp: 100, maxHp: 4500 });
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.ashers = [ashen];
      s.bossPresentation.update(
        { tide: 20, tideTick: 300, pendingSpawns: [], activeBoss: ashen, visualTimeMs: 1000 },
        16,
        s.accessibility,
      );
      expect(s.bossPresentation.getState().bar.visible).toBe(true);

      const startSpy = vi.spyOn(s.climaxVictoryOutro, 'start');
      s.sim.phase = 'victory';
      s.sim.ashers = [];
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 900,
          targetId: ashen.id,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 340,
          radius: 44,
          angle: -Math.PI / 2,
          overkillDamage: 20,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        {
          type: 'run_end',
          tick: 900,
          outcome: 'victory',
          finalTide: 20,
          kills: 40,
          score: 2400,
        },
      ]);
      expect(startSpy).toHaveBeenCalledWith(true, s.accessibility);
      expect(s.climaxVictoryOutro.getSnapshot().flashFactor).toBe(0);
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
      expect(s.bossPresentation.getState().bar.visible, 'bar stays visible during Act 1 kill-drain before skip').toBe(true);
      startSpy.mockRestore();

      // Early skip during Act 1 (before 350ms drain completes) MUST immediately clear bossPresentation.bar.visible
      s.endCooldownMs = 0;
      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
      expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
      expect(
        s.bossPresentation.getState().bar.visible,
        'early skip resets bossPresentation so bar.visible is immediately false behind settlement modal',
      ).toBe(false);
      expect(s.bossPresentation.getState().bar.alpha).toBe(0);
    });

    it('4. [R31-R4] preserves Live Law Badge top clearance on Boss Warning toast suppression in drawBossHudAndWarning', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        syncDamageNumberTopBound: (
          bossBarVisible: boolean,
          bossWarningPlateBottomY?: number,
          bossLawBadgeVisible?: boolean,
        ) => void;
      };

      // Ashencrown Form 1 live Law 1 (thermal_suppression) + Boss HP bar visible + Warning Banner visible + active routine toast
      const ashen = makeAshencrownAsher({
        id: 6541,
        formIndex: 1,
        hp: 4500,
        maxHp: 4500,
        y: 260,
        entranceComplete: true,
      });
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      s.sim.ashers = [ashen];
      s.bossPresentation.update(
        { tide: 20, tideTick: 240, pendingSpawns: [], activeBoss: ashen, visualTimeMs: 800 },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      const presState = s.bossPresentation.getState() as {
        warning: { warningActive: boolean; bannerAlpha: number; bannerSlideOffsetY: number };
        bar: { visible: boolean; alpha: number };
      };
      presState.bar.visible = true;
      presState.bar.alpha = 1;
      presState.warning.warningActive = true;
      presState.warning.bannerAlpha = 1;
      presState.warning.bannerSlideOffsetY = 0;

      s.bannerTimerMs = 1200;
      s.bannerLabel.setVisible(true);

      const syncSpy = vi.spyOn(internals, 'syncDamageNumberTopBound');
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.bannerLabel.visible, 'routine toast suppressed while Boss Warning plate owns top corridor').toBe(false);
      expect(syncSpy).toHaveBeenCalledTimes(2);
      const suppressionCall = syncSpy.mock.calls[1]!;
      expect(suppressionCall[0]).toBe(true);
      expect(suppressionCall[1]).toBe(284);
      expect(
        suppressionCall[2],
        '[R31-R4] toast suppression syncDamageNumberTopBound explicitly passes activeLaw !== null (true)',
      ).toBe(true);
      expect(s.bossLawBadgeVisible).toBe(true);
      syncSpy.mockRestore();

      // Once warning plate fades out, damage-number top bound stays at 140 (Live Law Badge clearance, not 118)
      presState.warning.warningActive = false;
      presState.warning.bannerAlpha = 0;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeVisible).toBe(true);
      expect(s.damageNumberTopBound).toBe(140);
    });

    it('5. [R31-S3 scene parity] gates 链结全破! callout strictly to value <= 0 non-phase-transition breaks (never on value > 0 tether links)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        showBossCounterplayCallout: (
          text: string,
          x: number,
          y: number,
          colorCss: string,
          durationMs: number,
          kind?: string,
        ) => void;
      };
      const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');

      // Case A: tether link established / re-linked (value > 0) MUST NOT flash 链结全破!
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 120,
          targetId: 901,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 2,
        },
      ]);
      expect(calloutSpy).not.toHaveBeenCalled();

      // Case B: brute-force P1->P2 forced tether break (boss_phase_change + shield_tether value=0) MUST NOT flash 链结全破!
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 180,
          targetId: 901,
          kind: 'tidebringer-veilcaster',
          name: '灰幕铸潮者',
          fromForm: 1,
          toForm: 2,
          phaseName: '灰幕压境',
          shieldGranted: 150,
        },
        {
          type: 'boss_ability',
          tick: 180,
          targetId: 901,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
        },
      ]);
      expect(calloutSpy).not.toHaveBeenCalled();

      // Case C: true escort-kill tether break (value = 0, no phase change) MUST show 链结全破!
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 240,
          targetId: 901,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
        },
      ]);
      expect(calloutSpy).toHaveBeenCalledTimes(1);
      expect(calloutSpy.mock.calls[0]![0]).toBe('链结全破!');
      calloutSpy.mockRestore();
    });
  });

  describe('Commit #66: T20 Ashencrown Imminent Law-Switch Telegraph & R56-F5 4 Boss Rings Dark Backing', () => {
    it('1. renders T20 imminent law-switch pre-warning at both next phase notch & Live Law Badge with 0x0d1015@0.85 backing, 8-tier monotonicity, WCAG >= 3.0:1, zero strokePath/strokeRect, and zero 60Hz setText churn', () => {
      const rawScene = new AshtideScene();
      rawScene.getMetaStore().resetForTesting({
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      });
      const s = attachSceneMocks(rawScene, true);
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);

      // Phase 1 far from 66% threshold (hpRatio = 0.85) -> normal Law 1 badge, NO imminent beacon
      const ashen = makeAshencrownAsher({
        id: 6601,
        formIndex: 1,
        hp: 850,
        maxHp: 1000,
        y: 260,
        entranceComplete: true,
      });
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeVisible).toBe(true);
      expect(s.bossLawBadgeLabel.text).toContain('【热律封锁】');
      expect(s.bossLawBadgeLabel.text).not.toContain('临近变相');
      expect(s.bossLawBadgeLabel.text).not.toContain('即将换律');
      expect(s.hudGfx.ops.some((o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 56 && o.y === 110.5)).toBe(false);

      // Phase 1 approaching 66% threshold (hpRatio = 0.68 -> 2% above 0.66, urgency ~0.667) -> Law 2 imminent telegraph!
      ashen.hp = 680;
      s.updateVisualEffects(16, 16, 0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.hudGfx.strokePathCount).toBe(0);
      expect(s.hudGfx.strokeRectCount).toBe(0);
      expect(s.bossLawBadgeLabel.text).toContain('【热律封锁】');
      expect(s.bossLawBadgeLabel.text).toContain('[临近变相 · 灰潮沸腾]');

      // [Commit #69B / R33-4] All Live Law Badge rects stay strictly inside [51, 489] (zero guardrail crossing at x=50/490)
      const lawBadgeRects = s.hudGfx.ops.filter(
        (o) => o.op === 'rect' && (o.y ?? 0) >= 109 && (o.y ?? 0) <= 135,
      );
      expect(lawBadgeRects.length).toBeGreaterThan(0);
      for (const r of lawBadgeRects) {
        expect(r.x ?? 0, `Law Badge rect x=${r.x} must stay >= 51 (zero left guardrail crossing)`).toBeGreaterThanOrEqual(51);
        expect(
          (r.x ?? 0) + (r.w ?? 0),
          `Law Badge rect right=${(r.x ?? 0) + (r.w ?? 0)} must stay <= 489 (zero right guardrail crossing)`,
        ).toBeLessThanOrEqual(489);
      }

      // Dark 0x0d1015 @ 0.85 backing at inset Law Badge tabs (x=56..61 & 479..484, y=110.5), bottom countdown rail (x=62, y=125), top hairline channel (x=62, y=110.5), and 0.66 phase notch
      const leftFlankBacking = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 56 && o.y === 110.5 && o.w === 5,
      );
      expect(leftFlankBacking, 'left inset Law Badge beacon backing present').toBeDefined();
      expect(leftFlankBacking!.alpha).toBeCloseTo(0.85, 3);

      const rightFlankBacking = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 479 && o.y === 110.5 && o.w === 5,
      );
      expect(rightFlankBacking, 'right inset Law Badge beacon backing present').toBeDefined();
      expect(rightFlankBacking!.alpha).toBeCloseTo(0.85, 3);

      const bottomRailBacking = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 62 && o.y === 125 && o.w === 416,
      );
      expect(bottomRailBacking, 'bottom Law Badge urgency rail backing present').toBeDefined();
      expect(bottomRailBacking!.alpha).toBeCloseTo(0.85, 3);

      const topHairlineBacking = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 62 && o.y === 110.5 && o.w === 416 && o.h === 2.5,
      );
      expect(topHairlineBacking, 'top Law Badge hairline 0x0d1015 @ 0.85 dark backing present below 1.4px top trim').toBeDefined();
      expect(topHairlineBacking!.alpha).toBeCloseTo(0.85, 3);
      expect(topHairlineBacking!.y!).toBeGreaterThanOrEqual(109 + 1.4);

      const topHairlineFill = s.hudGfx.ops.find(
        (o) => o.op === 'rect' && o.x === 62 && o.y === 111 && o.h === 1.5 && o.color !== 0x0d1015,
      );
      expect(topHairlineFill, 'top Law Badge hairline accent sits inside dark channel strictly below 1.4px outer trim').toBeDefined();
      expect(topHairlineFill!.y!).toBeGreaterThanOrEqual(109 + 1.4);

      const notchX = 60 + 420 * 0.66;
      const notchBacking = s.hudGfx.ops.find(
        (o) =>
          o.op === 'rect' &&
          o.color === 0x0d1015 &&
          o.x !== undefined &&
          Math.abs(o.x - (notchX - 5)) < 0.2 &&
          o.y === 86,
      );
      expect(notchBacking, '0.66 phase notch dark backing plate present').toBeDefined();
      expect(notchBacking!.alpha).toBeCloseTo(0.85, 3);

      // Zero 60Hz setText churn while state remains within the same imminent band
      const setTextSpy = vi.spyOn(s.bossLawBadgeLabel, 'setText');
      for (let f = 0; f < 10; f += 1) {
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(setTextSpy, 'zero redundant setText calls at 60Hz').not.toHaveBeenCalled();
      setTextSpy.mockRestore();

      // Strict 8-tier Flash monotonicity & WCAG >= 3.0:1 on Law 2 & Law 3 imminent accent over 0x0d1015 @ 0.85
      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] as const;
      for (const tc of [
        { formIndex: 1 as const, hp: 680, expectedTag: '[临近变相 · 灰潮沸腾]' },
        { formIndex: 2 as const, hp: 350, expectedTag: '[临近变相 · 红线死斗]' },
      ]) {
        ashen.formIndex = tc.formIndex;
        ashen.hp = tc.hp;
        s.updateVisualEffects(16, 16, 0);
        let prevLum = -1;
        for (const fi of tiers) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
          s.hudGfx.clear();
          s.drawBossHudAndWarning(s.hudGfx);
          expect(s.bossLawBadgeLabel.text).toContain(tc.expectedTag);
          const railFill = s.hudGfx.ops.find(
            (o) => o.op === 'rect' && o.x === 62 && o.y === 126 && o.h === 2 && o.color !== 0x0d1015,
          );
          expect(railFill, `form=${tc.formIndex} fi=${fi} rail fill present`).toBeDefined();
          const backedBg = blendOverBg(0x0d1015, 0.85, BOSS_BAR_TROUGH_HEX);
          const cr = blendedContrastRatio(railFill!.color, railFill!.alpha, backedBg);
          expect(cr, `form=${tc.formIndex} fi=${fi} CR >= 3.0`).toBeGreaterThanOrEqual(3.0);
          const lum = relativeLuminance(blendOverBg(railFill!.color, railFill!.alpha, backedBg));
          expect(lum, `form=${tc.formIndex} fi=${fi} monotonic lum`).toBeGreaterThanOrEqual(prevLum - 1e-6);
          prevLum = lum;
        }
      }

      // Live Law Badge vertical clearance remains strictly <= 129 (damageNumberTopBound stays 140)
      expect(s.damageNumberTopBound).toBe(140);
      const maxLawRectBottom = s.hudGfx.ops
        .filter((o) => o.op === 'rect' && (o.y ?? 0) >= 109 && (o.y ?? 0) <= 135)
        .reduce((acc, o) => Math.max(acc, (o.y ?? 0) + (o.h ?? 0)), 0);
      expect(maxLawRectBottom).toBeLessThanOrEqual(129.5);

      // Periodic cycle window (<= 1.5s via bossPresentation.update) also renders [即将换律 · ...] cleanly
      ashen.formIndex = 1;
      ashen.hp = 900; // far above 66% threshold
      s.bossPresentation.update(
        {
          tide: 20,
          tideTick: 500,
          pendingSpawns: [],
          activeBoss: { ...ashen, lawCycleTicksLeft: 45 },
          visualTimeMs: 1200,
        },
        16,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(s.bossLawBadgeLabel.text).toContain('[即将换律 · 灰潮沸腾]');
    });

    it('2. clears T20 imminent law-switch telegraph 100% cleanly on phase shift, boss swap, boss death, upgrade phase, restart, and scene cleanup', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossLawTelegraphScratch: { active: boolean; imminentLawKind: string | null; urgency01: number };
        startNewRun: () => void;
      };
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      const ashen = makeAshencrownAsher({
        id: 6602,
        formIndex: 1,
        hp: 680,
        maxHp: 1000,
        y: 260,
        entranceComplete: true,
      });
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(true);
      expect(s.bossPresentation.getState().bar.lawTelegraph.active).toBe(true);

      // A. Phase transition to Form 2 clears immediately
      ashen.formIndex = 2;
      ashen.hp = 660;
      ashen.phaseTransitionTicks = 30;
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(false);
      expect(s.bossLawBadgeLabel.text).not.toContain('临近变相');

      // B. Re-arm near Form 3 (35%) then swap to Ironspine -> clears 100%
      ashen.phaseTransitionTicks = 0;
      ashen.hp = 350;
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(true);

      s.sim.ashers = [makeIronspineAsher({ id: 6603, hp: 350, maxHp: 1000, formIndex: 2, y: 260, entranceComplete: true })];
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(false);
      expect(s.bossPresentation.getState().bar.lawTelegraph.active).toBe(false);

      // C. Re-arm then enterUpgradePhase() -> clears 100%
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(true);
      s.enterUpgradePhase();
      expect(internals.bossLawTelegraphScratch.active).toBe(false);
      expect(s.lastBossLawBadgeKey).toBe(-1);

      // D. Re-arm then boss death / settlement victory -> clears 100%
      s.sim.phase = 'combat';
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(true);
      s.sim.phase = 'victory';
      s.sim.ashers = [];
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(false);

      // E. Re-arm then startNewRun() and handleSceneCleanup() -> clears 100%
      s.sim.phase = 'combat';
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(true);
      internals.startNewRun();
      expect(internals.bossLawTelegraphScratch.active).toBe(false);
      expect(s.bossPresentation.getState().bar.lawTelegraph.active).toBe(false);

      s.sim.phase = 'combat';
      s.sim.ashers = [ashen];
      s.updateVisualEffects(16, 16, 0);
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawTelegraphScratch.active).toBe(true);
      expect(typeof s.cleanupSceneLifecycle).toBe('function');
      s.cleanupSceneLifecycle?.();
      expect(internals.bossLawTelegraphScratch.active).toBe(false);
    });

    it('3. [@tide-juice R56-F5 P2] adds +2.2px 0x0d1015 @ 0.85 concentric dark backing strictly beneath all 4 Boss rings (Veilcaster hex-aegis, phase/march invuln, stagger cyan, heat_flare) with zero orphan fade, zero strokePath, and lifted WCAG contrast', () => {
      // Pure helper contract: alpha >= 0.4 -> full 0.85; low alpha fades smoothly to 0 (zero orphan black rings)
      expect(BOSS_RING_BACKING_COLOR).toBe(0x0d1015);
      expect(BOSS_RING_BACKING_ALPHA).toBe(0.85);
      expect(BOSS_RING_BACKING_EXTRA_W).toBeCloseTo(2.2, 6);
      expect(computeBossRingBackingAlpha(0)).toBe(0);
      expect(computeBossRingBackingAlpha(-0.2)).toBe(0);
      expect(computeBossRingBackingAlpha(Number.NaN)).toBe(0);
      expect(computeBossRingBackingAlpha(0.2)).toBeCloseTo(0.425, 6);
      expect(computeBossRingBackingAlpha(0.4)).toBeCloseTo(0.85, 6);
      expect(computeBossRingBackingAlpha(0.85)).toBeCloseTo(0.85, 6);

      // Verify exact +2.2px width & 0x0d1015 @ 0.85 ordering on Canvas2D lineCalls AND WebGL zero-strokePath triangles for all 4 sites!
      const assertBackedRingSite = (
        label: string,
        setupBoss: () => Asher,
        expectedPairs: ReadonlyArray<{ readonly brightWidth: number; readonly brightColor: number }>,
      ) => {
        // Canvas2D path exposes exact (width, color, alpha) in draw order via lineCalls
        const s2d = attachSceneMocks(new AshtideScene(), false);
        s2d.sim.phase = 'combat';
        s2d.sim.ashers = [setupBoss()];
        s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s2d.worldGfx.clear();
        s2d.renderWorld(1);

        const calls = s2d.worldGfx.lineCalls;
        for (const pair of expectedPairs) {
          const brightIdx = calls.findIndex(
            (c) =>
              c.color === pair.brightColor &&
              Math.abs(c.width - pair.brightWidth) < 0.05 &&
              c.alpha >= 0.5,
          );
          expect(brightIdx, `${label}: bright ring w=${pair.brightWidth} present`).toBeGreaterThan(0);
          const backingBefore = calls[brightIdx - 1];
          expect(backingBefore, `${label}: dark backing strictly precedes bright ring w=${pair.brightWidth}`).toBeDefined();
          expect(backingBefore!.color, `${label}: backing color 0x0d1015`).toBe(0x0d1015);
          expect(backingBefore!.alpha, `${label}: backing alpha 0.85`).toBeCloseTo(0.85, 4);
          expect(backingBefore!.width, `${label}: backing width = bright + 2.2px`).toBeCloseTo(
            pair.brightWidth + 2.2,
            4,
          );
        }

        // WebGL fast path: zero strokePath, zero strokeRect, dark 0x0d1015 @ 0.85 triangles drawn before bright triangles
        const sgl = attachSceneMocks(new AshtideScene(), true);
        sgl.sim.phase = 'combat';
        sgl.sim.ashers = [setupBoss()];
        sgl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        sgl.worldGfx.clear();
        sgl.renderWorld(1);
        expect(sgl.worldGfx.strokePathCount, `${label}: WebGL 0 strokePath`).toBe(0);
        expect(sgl.worldGfx.strokeRectCount, `${label}: WebGL 0 strokeRect`).toBe(0);
        for (const pair of expectedPairs) {
          const firstBrightIdx = sgl.worldGfx.ops.findIndex(
            (o) => o.op === 'tri' && o.color === pair.brightColor && o.alpha >= 0.5,
          );
          expect(firstBrightIdx, `${label}: WebGL bright tri present`).toBeGreaterThan(0);
          const hasDarkBefore = sgl.worldGfx.ops
            .slice(0, firstBrightIdx)
            .some((o) => o.op === 'tri' && o.color === 0x0d1015 && Math.abs(o.alpha - 0.85) < 1e-4);
          expect(hasDarkBefore, `${label}: WebGL 0x0d1015@0.85 backing tri strictly precedes bright ring`).toBe(true);
        }
      };

      // Site 1: Veilcaster hex-aegis halo (r+10.5 w=2.8 & r+15.5 w=1.6)
      assertBackedRingSite(
        'Site 1 Veilcaster hex-aegis',
        () =>
          makeVeilcasterAsher({
            id: 6611,
            formIndex: 1,
            y: 260,
            entranceComplete: true,
            shieldTetherReduction: 0.45,
            shieldTetherMaxLinks: 2,
            activeTetherCount: 2,
          }),
        [
          { brightWidth: 2.8, brightColor: 0x7dd3fc },
          { brightWidth: 1.6, brightColor: 0x7dd3fc },
        ],
      );

      // Site 2A: Boss phase-transition invulnerability rings (r+9 w=3.0 & r+14 w=1.6)
      assertBackedRingSite(
        'Site 2A Phase transition invuln rings',
        () =>
          makeIronspineAsher({
            id: 6612,
            formIndex: 2,
            y: 260,
            entranceComplete: true,
            phaseTransitionTicks: 24,
          }),
        [
          { brightWidth: 3.0, brightColor: 0xfbbf24 },
          { brightWidth: 1.6, brightColor: 0x94a3b8 },
        ],
      );

      // Site 2B: Boss march-in invulnerability rings (r+8 w=2.6 & r+13 w=1.4; always straddles bossHudClip.minY while entering -> clipped WebGL triangle geometry & radial thickness audit)
      {
        const sEnter = attachSceneMocks(new AshtideScene(), true);
        sEnter.sim.phase = 'combat';
        const enteringBoss = makeIronspineAsher({
          id: 6613,
          formIndex: 1,
          x: 270,
          y: 132,
          radius: 44,
          entranceComplete: false,
        });
        sEnter.sim.ashers = [enteringBoss];
        sEnter.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        sEnter.worldGfx.clear();
        sEnter.renderWorld(1);
        expect(sEnter.worldGfx.strokePathCount).toBe(0);
        expect(sEnter.worldGfx.strokeRectCount).toBe(0);

        const tris = sEnter.worldGfx.ops.filter((o) => o.op === 'tri');
        const cyanIdx = tris.findIndex(
          (o) => o.color === 0x7dd3fc && Math.abs(o.alpha - 0.78) < 1e-4,
        );
        const amberIdx = tris.findIndex(
          (o) => o.color === 0xfbbf24 && Math.abs(o.alpha - 0.82) < 1e-4,
        );
        expect(cyanIdx, 'Site 2B: inner cyan march-in ring emitted').toBeGreaterThan(0);
        expect(amberIdx, 'Site 2B: outer amber march-in ring emitted after cyan ring').toBeGreaterThan(cyanIdx);

        // Collect the exact contiguous 0x0d1015@0.85 dark backing ring triangles immediately preceding each bright ring
        const collectContiguousDarkBefore = (idx: number): DrawRecord[] => {
          const out: DrawRecord[] = [];
          for (let i = idx - 1; i >= 0; i -= 1) {
            const t = tris[i]!;
            if (t.color === 0x0d1015 && Math.abs(t.alpha - 0.85) < 1e-4) {
              out.push(t);
            } else {
              break;
            }
          }
          return out;
        };
        const innerDarkTris = collectContiguousDarkBefore(cyanIdx);
        const outerDarkTris = collectContiguousDarkBefore(amberIdx);
        expect(innerDarkTris.length, 'Site 2B: inner cyan ring immediately preceded by 0x0d1015@0.85 backing').toBeGreaterThanOrEqual(8);
        expect(outerDarkTris.length, 'Site 2B: outer amber ring immediately preceded by 0x0d1015@0.85 backing').toBeGreaterThanOrEqual(8);

        // Compare contiguous bright rings vs immediately-preceding dark backing rings (invariant to walk sway/bob):
        // dark outer diameter exceeds bright outer diameter by exact +2.2px (and bottom edge extends +1.1px)!
        const collectContiguousColorFrom = (startIdx: number, color: number): DrawRecord[] => {
          const out: DrawRecord[] = [];
          for (let i = startIdx; i < tris.length; i += 1) {
            const t = tris[i]!;
            if (t.color === color) {
              out.push(t);
            } else {
              break;
            }
          }
          return out;
        };
        const ringBounds = (slice: DrawRecord[]) => {
          let minX = Number.POSITIVE_INFINITY;
          let maxX = Number.NEGATIVE_INFINITY;
          let maxY = Number.NEGATIVE_INFINITY;
          for (const t of slice) {
            minX = Math.min(minX, t.x!, t.x1!, t.x2!);
            maxX = Math.max(maxX, t.x!, t.x1!, t.x2!);
            maxY = Math.max(maxY, t.y!, t.y1!, t.y2!);
          }
          return { width: maxX - minX, maxY };
        };
        const innerCyanB = ringBounds(collectContiguousColorFrom(cyanIdx, 0x7dd3fc));
        const innerDarkB = ringBounds(innerDarkTris);
        expect(innerDarkB.width - innerCyanB.width).toBeCloseTo(2.2, 4);
        expect(innerDarkB.maxY - innerCyanB.maxY).toBeCloseTo(1.1, 4);

        const outerAmberB = ringBounds(collectContiguousColorFrom(amberIdx, 0xfbbf24));
        const outerDarkB = ringBounds(outerDarkTris);
        expect(outerDarkB.width - outerAmberB.width).toBeCloseTo(2.2, 4);
        expect(outerDarkB.maxY - outerAmberB.maxY).toBeCloseTo(1.1, 4);
      }

      // Site 3: Boss interrupt-stagger inner cyan ring (r+11 w=2.8)
      assertBackedRingSite(
        'Site 3 Interrupt stagger inner cyan ring',
        () =>
          makeBreachfangAsher({
            id: 6614,
            formIndex: 1,
            y: 280,
            entranceComplete: true,
            shield: 0,
            maxShield: 0,
            chargeInterruptStaggerTicks: 30,
          }),
        [{ brightWidth: 2.8, brightColor: 0x7dd3fc }],
      );

      // Site 4: Boss heat_flare shrinking charge ring (ringR w=2.5, drawn after Boss hull)
      {
        const s2d = attachSceneMocks(new AshtideScene(), false);
        s2d.sim.phase = 'combat';
        s2d.sim.ashers = [
          makeIronspineAsher({
            id: 6615,
            formIndex: 2,
            y: 280,
            entranceComplete: true,
            telegraphKind: 'heat_flare',
            telegraphTicksLeft: 30,
            telegraphTotalTicks: 54,
          }),
        ];
        s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s2d.worldGfx.clear();
        s2d.renderWorld(1);
        const calls = s2d.worldGfx.lineCalls;
        let flareIdx = -1;
        for (let i = calls.length - 1; i >= 0; i -= 1) {
          const c = calls[i]!;
          if (Math.abs(c.width - 2.5) < 0.05 && c.color !== 0x0d1015 && c.alpha >= 0.6) {
            flareIdx = i;
            break;
          }
        }
        expect(flareIdx, 'Site 4 heat_flare bright shrinking ring present').toBeGreaterThan(0);
        const flareColor = calls[flareIdx]!.color;
        const flareBacking = calls[flareIdx - 1]!;
        expect(flareBacking.color, 'Site 4 heat_flare backing color 0x0d1015').toBe(0x0d1015);
        expect(flareBacking.alpha, 'Site 4 heat_flare backing alpha 0.85').toBeCloseTo(0.85, 4);
        expect(flareBacking.width, 'Site 4 heat_flare backing width = 2.5 + 2.2px').toBeCloseTo(2.5 + 2.2, 4);

        const sgl = attachSceneMocks(new AshtideScene(), true);
        sgl.sim.phase = 'combat';
        sgl.sim.ashers = [
          makeIronspineAsher({
            id: 6615,
            formIndex: 2,
            y: 280,
            entranceComplete: true,
            telegraphKind: 'heat_flare',
            telegraphTicksLeft: 30,
            telegraphTotalTicks: 54,
          }),
        ];
        sgl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        sgl.worldGfx.clear();
        sgl.renderWorld(1);
        expect(sgl.worldGfx.strokePathCount, 'Site 4 WebGL 0 strokePath').toBe(0);
        expect(sgl.worldGfx.strokeRectCount, 'Site 4 WebGL 0 strokeRect').toBe(0);
        const glTris = sgl.worldGfx.ops.filter((o) => o.op === 'tri');
        let glFlareIdx = -1;
        for (let i = glTris.length - 1; i >= 0; i -= 1) {
          if (glTris[i]!.color === flareColor) {
            glFlareIdx = i;
          } else if (glFlareIdx !== -1 && glTris[i]!.color === 0x0d1015) {
            break;
          }
        }
        expect(glFlareIdx, 'Site 4 WebGL bright heat_flare ring tris present').toBeGreaterThan(0);
        expect(glTris[glFlareIdx - 1]!.color, 'Site 4 WebGL 0x0d1015 backing strictly precedes heat_flare ring').toBe(0x0d1015);
        expect(glTris[glFlareIdx - 1]!.alpha, 'Site 4 WebGL backing alpha 0.85').toBeCloseTo(0.85, 4);
      }

      // Verify effective WCAG contrast lift across bright surfaces (#4e5460, #bc8025 scorch, 2x Bulwark)
      const brightRoad = 0x4e5460;
      const scorchBg = 0xbc8025;
      const bulwark2x = blendOverBg(0x38bdf8, 0.14, blendOverBg(0x38bdf8, 0.14, brightRoad));
      for (const bg of [brightRoad, scorchBg, bulwark2x]) {
        const backed = blendOverBg(0x0d1015, 0.85, bg);
        // Flash-ON rings strictly >= 4.5:1 over all bright surfaces
        expect(blendedContrastRatio(0x7dd3fc, 0.76, backed)).toBeGreaterThanOrEqual(4.5);
        expect(blendedContrastRatio(0xfbbf24, 0.85, backed)).toBeGreaterThanOrEqual(4.5);
        expect(blendedContrastRatio(0x7dd3fc, 0.80, backed)).toBeGreaterThanOrEqual(4.5);
        expect(blendedContrastRatio(0xfde047, 0.84, backed)).toBeGreaterThanOrEqual(4.5);
        // Flash-OFF worst-case rings strictly >= 3.25:1 over all bright surfaces (lifted from ~1.1:1 raw!)
        expect(blendedContrastRatio(0x5ea3cc, 0.66, backed)).toBeGreaterThanOrEqual(3.25);
        expect(blendedContrastRatio(0xd99226, 0.74, backed)).toBeGreaterThanOrEqual(3.25);
        expect(blendedContrastRatio(0xf59e0b, 0.60, backed)).toBeGreaterThanOrEqual(3.25);
      }

      // Veilcaster with tether inactive (activeTetherCount = 0) MUST NOT emit orphan hex-aegis dark backing rings
      const sNoTether = attachSceneMocks(new AshtideScene(), false);
      sNoTether.sim.phase = 'combat';
      sNoTether.sim.ashers = [
        makeVeilcasterAsher({
          id: 6616,
          formIndex: 1,
          y: 260,
          entranceComplete: true,
          shieldTetherReduction: 0.45,
          shieldTetherMaxLinks: 2,
          activeTetherCount: 0,
        }),
      ];
      sNoTether.worldGfx.clear();
      sNoTether.renderWorld(1);
      expect(
        sNoTether.worldGfx.lineCalls.some(
          (c) =>
            c.color === 0x0d1015 &&
            Math.abs(c.alpha - 0.85) < 1e-4 &&
            (Math.abs(c.width - 5.0) < 0.05 || Math.abs(c.width - 3.8) < 0.05),
        ),
        'no orphan hex-aegis dark backing when tether is inactive',
      ).toBe(false);
    });
  });

  describe('Commit #69B: R60-D1 Shield Tether Shatter Gate, R33-4 Law Badge Inset & Top Hairline Backing, R33-7 Law-2 Crown Clearance & Backing', () => {
    it('1. [R60-D1 · P1] gates shield_tether shatter shake, 98px cyan ring, 10 shards, preStep scan, and 链结全破! strictly to true value <= 0 non-phase-change counterplay breaks', () => {
      type TetherInternals = {
        considerCustomShake: (mag: number, angle: number, durationMs: number) => void;
        showBossCounterplayCallout: (
          text: string,
          x: number,
          y: number,
          colorCss: string,
          durationMs: number,
          kind?: string,
        ) => void;
        capturePreStepAsherSnapshots: () => void;
        findAsherById: (id: number) => Asher | null;
        impactRings: Array<{ active: boolean; endRadius: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; kind: string; color: number }>;
      };

      const countActive98Rings = (inst: TetherInternals) =>
        inst.impactRings.filter((r) => r.active && Math.abs(r.endRadius - 98) < 1e-4).length;
      const countActiveTetherShards = (inst: TetherInternals, originX?: number, originY?: number) =>
        inst.particles.filter(
          (p) =>
            p.active &&
            p.kind === 'shard' &&
            (p.color === 0x7dd3fc || p.color === 0x38bdf8 || p.color === 0x5ea3cc) &&
            (originX === undefined || Math.abs(p.x - originX) < 1) &&
            (originY === undefined || Math.abs(p.y - originY) < 1),
        ).length;

      // Case A: tether establishment (value = 2 > 0) MUST NOT shake, spawn 98px ring, spawn 10 shards, scan preStepAsherPool, or callout
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 6901, formIndex: 1, x: 270, y: 260, activeTetherCount: 2 });
        const husk = makeTetheredHusk(6902, veil.id, 180, 290);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');
        const findSpy = vi.spyOn(internals, 'findAsherById');
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;

        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 120,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 2,
          },
        ]);
        expect(shakeSpy, 'value=2 link establish must NOT emit shatter custom shake').not.toHaveBeenCalled();
        expect(countActive98Rings(internals), 'value=2 link establish must NOT spawn 98px shatter ring').toBe(0);
        expect(countActiveTetherShards(internals), 'value=2 link establish must NOT spawn 10 tether shards').toBe(0);
        expect(calloutSpy, 'value=2 link establish must NOT flash 链结全破!').not.toHaveBeenCalled();
        expect(findSpy, 'value=2 link establish skips preStepAsherById/Pool breach scan').not.toHaveBeenCalled();
      }

      // Case B: same-tick boss_phase_change + shield_tether(value=0) in BOTH event orders MUST NOT emit tether shatter FX
      for (const order of ['phaseFirst', 'tetherFirst'] as const) {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 6903, formIndex: 2, x: 270, y: 260, activeTetherCount: 0 });
        s.sim.ashers = [veil];
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;

        const phaseEv: SimEvent = {
          type: 'boss_phase_change',
          tick: 180,
          targetId: veil.id,
          kind: veil.kind,
          name: '灰幕铸潮者',
          fromForm: 1,
          toForm: 2,
          phaseName: '灰幕压境',
          shieldGranted: 150,
        };
        const tetherEv: SimEvent = {
          type: 'boss_ability',
          tick: 180,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 0,
        };
        s.consumeSimEvents(order === 'phaseFirst' ? [phaseEv, tetherEv] : [tetherEv, phaseEv]);
        // Only the boss_phase_change shake (5px, 200ms) may fire; shield_tether shatter shake (2.6px, 130ms) MUST NOT fire
        expect(
          shakeSpy,
          `${order}: same-tick phase change must NOT emit tether shatter shake (2.6px, 130ms)`,
        ).not.toHaveBeenCalledWith(2.6, Math.PI / 2, 130);
        expect(shakeSpy, `${order}: only boss_phase_change shake fires`).toHaveBeenCalledTimes(1);
        expect(countActive98Rings(internals), `${order}: same-tick phase change must NOT spawn 98px tether ring`).toBe(0);
        expect(countActiveTetherShards(internals), `${order}: same-tick phase change must NOT spawn 10 tether shards`).toBe(0);
        expect(calloutSpy, `${order}: same-tick phase change must NOT flash 链结全破!`).not.toHaveBeenCalled();
      }

      // Case C: last tethered escort breaches defense line (not killed) -> suppresses shatter shake, 98px ring, shards, and callout
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 6904, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(6905, veil.id, 210, DEFENSE_LINE_Y - 4);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;

        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 210,
            targetId: husk.id,
            damage: 14,
            remainingHp: 100,
            sourceX: husk.x,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'breach',
          },
          {
            type: 'boss_ability',
            tick: 210,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 0,
          },
        ]);
        // Only turret_hit(breach) hull-damage shake fires; celebratory tether shatter shake (2.6px, 130ms) MUST NOT fire
        expect(
          shakeSpy,
          'escort breach must NOT trigger celebratory tether shatter shake (2.6px, 130ms)',
        ).not.toHaveBeenCalledWith(2.6, Math.PI / 2, 130);
        expect(shakeSpy, 'only turret_hit(breach) shake fires').toHaveBeenCalledTimes(1);
        expect(countActive98Rings(internals), 'escort breach must NOT spawn 98px shatter ring').toBe(0);
        expect(countActiveTetherShards(internals), 'escort breach must NOT spawn 10 shatter shards').toBe(0);
        expect(calloutSpy, 'escort breach must NOT flash 链结全破!').not.toHaveBeenCalled();
      }

      // Case C2: #14 Aegis silent breach absorption (escort vanishes with no kill & no turret_hit) -> 0 shakes, 0 rings, 0 shards, 0 callouts
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 6908, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(6909, veil.id, 210, DEFENSE_LINE_Y - 4);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;

        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 215,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 0,
          },
        ]);
        expect(shakeSpy, 'Aegis-absorbed breach must emit zero shatter shake').not.toHaveBeenCalled();
        expect(countActive98Rings(internals), 'Aegis-absorbed breach must NOT spawn 98px shatter ring').toBe(0);
        expect(countActiveTetherShards(internals), 'Aegis-absorbed breach must NOT spawn 10 shatter shards').toBe(0);
        expect(calloutSpy, 'Aegis-absorbed breach must NOT flash 链结全破!').not.toHaveBeenCalled();
      }

      // Case D: true counterplay tether break (value = 0, escort killed, no phase change) MUST emit full shatter FX + callout
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 6906, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(6907, veil.id, 210, 320);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;

        s.consumeSimEvents([
          {
            type: 'kill',
            tick: 240,
            targetId: husk.id,
            kind: husk.kind,
            x: husk.x,
            y: husk.y,
            radius: husk.radius,
            angle: -Math.PI / 2,
            overkillDamage: 4,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 12,
          },
          {
            type: 'boss_ability',
            tick: 240,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 0,
          },
        ]);
        expect(shakeSpy).toHaveBeenCalledWith(2.6, Math.PI / 2, 130);
        expect(countActive98Rings(internals)).toBe(1);
        expect(countActiveTetherShards(internals, veil.x, veil.y)).toBe(10);
        expect(calloutSpy).toHaveBeenCalledWith('链结全破!', veil.x, veil.y, '#7dd3fc', 860, 'tether');
      }
    });

    it('2. [R33-4 · P2] insets T20 Live Law Badge telegraph beacons inside [52, 488] (zero x=50/490 guardrail crossing) and places top hairline inside 0x0d1015@0.85 dark slot strictly below 1.4px top trim', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);

      const ashen = makeAshencrownAsher({
        id: 6910,
        formIndex: 1,
        hp: 680,
        maxHp: 1000,
        y: 260,
        entranceComplete: true,
      });
      s.sim.ashers = [ashen];

      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] as const;
      for (const tc of [
        { formIndex: 1 as const, hp: 680 },
        { formIndex: 2 as const, hp: 350 },
      ]) {
        ashen.formIndex = tc.formIndex;
        ashen.hp = tc.hp;
        s.updateVisualEffects(16, 16, 0);

        let prevTopLum = -1;
        for (const fi of tiers) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
          s.hudGfx.clear();
          s.drawBossHudAndWarning(s.hudGfx);
          expect(s.hudGfx.strokePathCount).toBe(0);
          expect(s.hudGfx.strokeRectCount).toBe(0);

          const lawRects = s.hudGfx.ops.filter(
            (o) => o.op === 'rect' && (o.y ?? 0) >= 109 && (o.y ?? 0) <= 135,
          );
          expect(lawRects.length).toBeGreaterThan(6);
          for (const rc of lawRects) {
            expect(rc.x ?? 0, `form=${tc.formIndex} fi=${fi} rect x=${rc.x} >= 51`).toBeGreaterThanOrEqual(51);
            expect((rc.x ?? 0) + (rc.w ?? 0), `form=${tc.formIndex} fi=${fi} rect right <= 489`).toBeLessThanOrEqual(489);
          }

          // Preserve original Law end-caps at x=52..56 & x=484..488
          expect(lawRects.some((r) => r.x === 52 && r.y === 109 && r.w === 4 && r.h === 20 && r.color !== 0x0b0e14)).toBe(true);
          expect(lawRects.some((r) => r.x === 484 && r.y === 109 && r.w === 4 && r.h === 20 && r.color !== 0x0b0e14)).toBe(true);

          // Inset dark-backed beacon tabs at x=56..61 & 479..484 (with 3px accent inside at x=57..60 & 480..483), clearing 1.4px top & bottom trim
          const leftBackIdx = s.hudGfx.ops.findIndex(
            (o) => o.op === 'rect' && o.color === 0x0d1015 && Math.abs(o.alpha - 0.85) < 1e-4 && o.x === 56 && o.y === 110.5 && o.w === 5 && o.h === 17,
          );
          const rightBackIdx = s.hudGfx.ops.findIndex(
            (o) => o.op === 'rect' && o.color === 0x0d1015 && Math.abs(o.alpha - 0.85) < 1e-4 && o.x === 479 && o.y === 110.5 && o.w === 5 && o.h === 17,
          );
          const leftBarIdx = s.hudGfx.ops.findIndex(
            (o) => o.op === 'rect' && o.color !== 0x0d1015 && o.x === 57 && o.y === 111.5 && o.w === 3 && o.h === 15,
          );
          const rightBarIdx = s.hudGfx.ops.findIndex(
            (o) => o.op === 'rect' && o.color !== 0x0d1015 && o.x === 480 && o.y === 111.5 && o.w === 3 && o.h === 15,
          );
          expect(leftBackIdx).toBeGreaterThan(-1);
          expect(rightBackIdx).toBeGreaterThan(-1);
          expect(leftBarIdx).toBeGreaterThan(leftBackIdx);
          expect(rightBarIdx).toBeGreaterThan(rightBackIdx);

          // Top hairline dark slot strictly below 1.4px top trim (lawY + 1.4 = 110.4) & precedes bright 1.5px hairline
          const topBackIdx = s.hudGfx.ops.findIndex(
            (o) => o.op === 'rect' && o.color === 0x0d1015 && Math.abs(o.alpha - 0.85) < 1e-4 && o.x === 62 && o.y === 110.5 && o.w === 416 && o.h === 2.5,
          );
          const topFillIdx = s.hudGfx.ops.findIndex(
            (o) => o.op === 'rect' && o.color !== 0x0d1015 && o.x === 62 && o.y === 111 && o.h === 1.5,
          );
          expect(topBackIdx, `form=${tc.formIndex} fi=${fi} top hairline dark backing present`).toBeGreaterThan(-1);
          expect(topFillIdx, `form=${tc.formIndex} fi=${fi} top hairline bright line drawn after dark backing`).toBeGreaterThan(topBackIdx);
          const topFill = s.hudGfx.ops[topFillIdx]!;
          expect(topFill.y!, 'top hairline must NOT overlap 1.4px outer top trim (109..110.4)').toBeGreaterThanOrEqual(109 + 1.4);

          const backedBg = blendOverBg(0x0d1015, 0.85, BOSS_BAR_TROUGH_HEX);
          const cr = blendedContrastRatio(topFill.color, topFill.alpha, backedBg);
          expect(cr, `form=${tc.formIndex} fi=${fi} top hairline CR >= 3.0:1`).toBeGreaterThanOrEqual(3.0);
          const lum = relativeLuminance(blendOverBg(topFill.color, topFill.alpha, backedBg));
          expect(lum, `form=${tc.formIndex} fi=${fi} top hairline monotonic lum`).toBeGreaterThanOrEqual(prevTopLum - 1e-6);
          prevTopLum = lum;
        }
      }
    });

    it('3. [R33-7 · P2] backs T20 Law-2 swarm_tempo_surge non-Boss gold crown with 0x0d1015@0.59, keeps chevron strictly inside [cy-r-7.10, cy-r-4.30] below HP bar bottom (cy-r-7.5), and achieves WCAG >= 3.0:1 over #bc8025 yellow road stripe', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const renderWorld = (s as unknown as { renderWorld: (a: number) => void }).renderWorld.bind(s);
      const ashenF2 = makeAshencrownAsher({ id: 6920, formIndex: 2, x: 270, y: 260, entranceComplete: true });
      const YELLOW_ROAD_STRIPE_HEX = 0xbc8025;
      const tiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] as const;

      for (const radius of [14, 17, 22] as const) {
        const grunt = makeIronspineAsher({
          id: 6921 + radius,
          isBoss: false,
          kind: 'ash-dragger',
          archetype: 'crawler',
          x: 270,
          y: 360,
          radius,
          hp: 20,
          maxHp: 30,
          shield: 0,
          maxShield: 0,
          tidebringerId: undefined,
          escortAuraRadius: 0,
        });
        s.sim.tide = 20;
        s.sim.phase = 'combat';
        s.sim.ashers = [ashenF2, grunt];
        const hpBarBottomY = grunt.y - radius - 7.5; // barY = y - r - 15, barH = 6, outer rim pad = 1.5 -> bottom = y - r - 7.5

        for (const lod of ['standard', 'swarm_lod'] as const) {
          let prevBackedLum = -1;
          for (const fi of tiers) {
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
            renderWorld(1);
            s.worldGfx.clear();
            s.drawAsher(s.worldGfx, grunt, grunt.x, grunt.y, lod === 'swarm_lod' ? 80 : 2, lod);
            expect(s.worldGfx.strokePathCount).toBe(0);
            expect(s.worldGfx.strokeRectCount).toBe(0);

            const allTris = s.worldGfx.ops.filter((o) => o.op === 'tri');
            const firstGoldIdx = allTris.findIndex(
              (t) => t.color >= 0xf2a824 && t.color <= 0xfbbf24 && t.alpha >= 0.85,
            );
            expect(firstGoldIdx, `r=${radius} ${lod} fi=${fi} gold Law-2 crown tris emitted`).toBeGreaterThan(0);

            // Pass-1 dark 0x0d1015 @ 0.59 contour backing strictly precedes gold Law-2 crown
            const darkBackingBefore = allTris
              .slice(0, firstGoldIdx)
              .filter(
                (t) =>
                  t.color === 0x0d1015 &&
                  Math.abs(t.alpha - 0.59) < 1e-4 &&
                  Math.min(t.y!, t.y1!, t.y2!) < grunt.y - radius - 1.5,
              );
            expect(
              darkBackingBefore.length,
              `r=${radius} ${lod} fi=${fi} 0x0d1015 @ 0.59 crown dark backing precedes gold crown`,
            ).toBeGreaterThanOrEqual(lod === 'standard' ? 16 : 4);

            const goldCrownTris = allTris.filter(
              (t) => t.color >= 0xf2a824 && t.color <= 0xfbbf24 && t.alpha >= 0.85,
            );
            expect(goldCrownTris.length).toBeGreaterThanOrEqual(lod === 'standard' ? 16 : 4);

            // Every gold crown vertex strictly clears overhead HP bar bottom (cy - r - 7.5)
            let minGoldY = Number.POSITIVE_INFINITY;
            for (const gt of goldCrownTris) {
              const triMinY = Math.min(gt.y!, gt.y1!, gt.y2!);
              if (triMinY < minGoldY) minGoldY = triMinY;
              expect(
                triMinY,
                `r=${radius} ${lod} fi=${fi} gold crown minY=${triMinY.toFixed(2)} must stay strictly below HP bar bottom ${hpBarBottomY.toFixed(2)}`,
              ).toBeGreaterThan(hpBarBottomY);
            }
            if (lod === 'standard') {
              // Last 4 gold tris are the 2-segment apex chevron: strictly inside [cy - r - 7.10, cy - r - 4.30]
              const chevTris = goldCrownTris.slice(-4);
              const chevMinY = Math.min(...chevTris.flatMap((t) => [t.y!, t.y1!, t.y2!]));
              const chevMaxY = Math.max(...chevTris.flatMap((t) => [t.y!, t.y1!, t.y2!]));
              expect(chevMinY).toBeGreaterThanOrEqual(grunt.y - radius - 7.1);
              expect(chevMaxY).toBeLessThanOrEqual(grunt.y - radius - 4.3);
            }

            // Over #bc8025 yellow road center line, dark-backed gold achieves WCAG >= 3.0:1 & monotonic luminance
            const sample = goldCrownTris[0]!;
            const backedStripe = blendOverBg(0x0d1015, 0.59, YELLOW_ROAD_STRIPE_HEX);
            const crBacked = blendedContrastRatio(sample.color, sample.alpha, backedStripe);
            expect(crBacked, `r=${radius} ${lod} fi=${fi} CR >= 3.0:1 over dark-backed #bc8025`).toBeGreaterThanOrEqual(3.0);
            const lumBacked = relativeLuminance(blendOverBg(sample.color, sample.alpha, backedStripe));
            expect(lumBacked, `r=${radius} ${lod} fi=${fi} monotonic lum`).toBeGreaterThanOrEqual(prevBackedLum - 1e-6);
            prevBackedLum = lumBacked;
          }
        }
      }
    });
  });

  describe('Commit #70 — R34 5-Class Quality Closure ([R34-1, R34-2, R34-3])', () => {
    it('1. [R34-1 · P1] keeps BOTH dark backing and gold foreground of Law-2 crown strictly below HP bar bottom (cy - r - 7.5) across small & large radii (r=8..22) in standard & swarm_lod', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const ashenF2 = makeAshencrownAsher({ id: 7001, formIndex: 2, y: 260, entranceComplete: true });
      s.sim.tide = 20;
      s.sim.phase = 'combat';

      for (const radius of [8, 9, 10, 12, 14, 17, 22]) {
        for (const lod of ['standard', 'swarm_lod'] as const) {
          const grunt: Asher = {
            id: 7010 + radius,
            kind: radius <= 9 ? 'ash-mite' : 'ash-dragger',
            name: radius <= 9 ? '灰螨' : '蠕灰',
            archetype: radius <= 9 ? 'sprinter' : 'crawler',
            x: 270,
            y: 360,
            vx: 0,
            vy: 30,
            radius,
            hp: 40,
            maxHp: 50,
            shield: 0,
            maxShield: 0,
            shieldDamageReduction: 0,
            armor: 0,
            hardness: 0,
            baseHardness: 0,
            speed: 30,
            contactDamage: 5,
            reward: 5,
            isBoss: false,
            formIndex: 0,
            kbResist: 0,
            splitCount: 0,
            hitFlashMs: 0,
          };
          s.sim.ashers = [ashenF2, grunt];
          s.renderWorld(1);
          s.worldGfx.clear();
          s.drawAsher(s.worldGfx, grunt, grunt.x, grunt.y, lod === 'swarm_lod' ? 80 : 1, lod);

          const hpBarBottomY = grunt.y - radius - 7.5;
          const allTris = s.worldGfx.ops.filter((o) => o.op === 'tri');
          const crownTris = allTris.filter(
            (t) =>
              (t.color === 0x0d1015 &&
                Math.abs(t.alpha - 0.59) < 1e-4 &&
                Math.min(t.y!, t.y1!, t.y2!) < grunt.y - radius - 1.5) ||
              (t.color >= 0xf2a824 && t.color <= 0xfbbf24 && t.alpha >= 0.85),
          );
          expect(crownTris.length, `r=${radius} ${lod} renders dark-backed Law-2 crown`).toBeGreaterThanOrEqual(8);
          for (const ct of crownTris) {
            const triMinY = Math.min(ct.y!, ct.y1!, ct.y2!);
            expect(
              triMinY,
              `r=${radius} ${lod} color=0x${ct.color.toString(16)} crown minY=${triMinY.toFixed(3)} must clear HP bar bottom ${hpBarBottomY.toFixed(2)}`,
            ).toBeGreaterThan(hpBarBottomY);
          }
        }
      }
    });

    it('2. [R34-2 · P2] clamps long P3+cycle Live Law Badge label strictly inside inset flanking tabs [61, 479] with >= 5px clearance', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const ashenF3 = makeAshencrownAsher({
        id: 7020,
        formIndex: 3,
        hp: 1800,
        maxHp: 7200,
        y: 260,
        entranceComplete: true,
      });
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.sim.ashers = [ashenF3];
      s.sim.turret.heat = 75;
      s.sim.turret.overheated = false;
      s.updateVisualEffects(16, 16, 0);
      // Force active cycle telegraph on Form 3 (longest possible Law Badge text)
      const bpState = s.bossPresentation.getState();
      bpState.bar.lawTelegraph.active = true;
      bpState.bar.lawTelegraph.imminentLawKind = 'thermal_suppression';
      bpState.bar.lawTelegraph.imminentLawIndex = 1;
      bpState.bar.lawTelegraph.imminentReason = 'cycle';
      bpState.bar.lawTelegraph.remainingSec = 0.4;
      bpState.bar.lawTelegraph.urgency01 = 0.75;
      bpState.bar.lawTelegraph.badgeTagText = '[即将换律 · 热律封锁]';
      s.lastBossLawBadgeKey = -1;

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const text = s.bossLawBadgeLabel.text;
      expect(text).toContain('【红线死斗】');
      expect(text).toContain('[+50% 生效]');
      expect(text).toContain('[即将换律 · 热律封锁]');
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
      const badgeInternals = s as unknown as { lastBossLawBadgeScale: number };
      const scaledWidth = units * 11 * badgeInternals.lastBossLawBadgeScale;
      const halfW = scaledWidth * 0.5;
      expect(
        270 - halfW,
        `left edge ${(270 - halfW).toFixed(2)} must clear left inset tab right edge (61) by >= 5px`,
      ).toBeGreaterThanOrEqual(66 - 1e-3);
      expect(
        270 + halfW,
        `right edge ${(270 + halfW).toFixed(2)} must clear right inset tab left edge (479) by >= 5px`,
      ).toBeLessThanOrEqual(474 + 1e-3);
    });

    it('3. [R34-3 · P2] scopes shield_tether phase-change suppression by targetId and preserves true escort-kill shatter on same-tick Boss phase shift', () => {
      type R34TetherInternals = {
        considerCustomShake: (mag: number, angle: number, durationMs: number) => void;
        showBossCounterplayCallout: (
          text: string,
          x: number,
          y: number,
          colorCss: string,
          durationMs: number,
          kind?: string,
        ) => void;
        capturePreStepAsherSnapshots: () => void;
      };
      const makeEscort = (id: number, summonerBossId: number, x: number, y: number): Asher => ({
        id,
        kind: 'fissure-husk',
        name: '裂壳灰者',
        archetype: 'splitter',
        x,
        y,
        vx: 0,
        vy: 20,
        radius: 14,
        hp: 40,
        maxHp: 40,
        shield: 0,
        maxShield: 0,
        shieldDamageReduction: 0,
        armor: 0,
        hardness: 0,
        baseHardness: 0,
        speed: 20,
        contactDamage: 8,
        reward: 12,
        isBoss: false,
        formIndex: 0,
        kbResist: 0,
        splitCount: 0,
        hitFlashMs: 0,
        summonerBossId,
      });

      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as R34TetherInternals;
      const veilA = makeVeilcasterAsher({ id: 7030, formIndex: 1, x: 200, y: 260, entranceComplete: true });
      const veilB = makeVeilcasterAsher({ id: 7031, formIndex: 1, x: 340, y: 260, entranceComplete: true });
      const escortB = makeEscort(7040, veilB.id, 320, 270);
      s.sim.tide = 10;
      s.sim.phase = 'combat';
      s.sim.ashers = [veilA, veilB, escortB];
      internals.capturePreStepAsherSnapshots();
      s.sim.ashers = [veilA, veilB];

      // Case A: Multi-Boss — Boss A shifts phase on the same tick Boss B genuinely breaks tether -> Boss B VFX MUST fire
      const shakeSpyA = vi.spyOn(internals, 'considerCustomShake');
      const calloutSpyA = vi.spyOn(internals, 'showBossCounterplayCallout');
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 500,
          targetId: veilA.id,
          kind: veilA.kind,
          fromForm: 1,
          toForm: 2,
          name: veilA.name,
          phaseName: '灰幕压境',
          shieldGranted: 150,
        },
        {
          type: 'kill',
          tick: 500,
          targetId: escortB.id,
          kind: 'fissure-husk',
          x: 320,
          y: 270,
          radius: 14,
          angle: 0,
          overkillDamage: 5,
          isBoss: false,
          isSplit: false,
          isCrit: false,
          reward: 12,
        },
        {
          type: 'boss_ability',
          tick: 500,
          targetId: veilB.id,
          kind: veilB.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veilB.x,
          y: veilB.y,
          value: 0,
        },
      ]);
      expect(shakeSpyA, 'Boss B true break must NOT be suppressed by Boss A phase shift').toHaveBeenCalledWith(2.6, Math.PI / 2, 130);
      expect(calloutSpyA, 'Boss B callout must fire despite Boss A phase shift').toHaveBeenCalledWith(
        '链结全破!',
        veilB.x,
        veilB.y,
        expect.any(String),
        860,
        'tether',
      );
      shakeSpyA.mockRestore();
      calloutSpyA.mockRestore();

      // Case B: Single Boss — same-tick AOE kills last linked escort AND pushes SAME Boss into P2 -> true break VFX MUST still fire
      const escortA = makeEscort(7041, veilA.id, 220, 270);
      s.sim.ashers = [veilA, escortA];
      internals.capturePreStepAsherSnapshots();
      s.sim.ashers = [veilA];
      const shakeSpyB = vi.spyOn(internals, 'considerCustomShake');
      const calloutSpyB = vi.spyOn(internals, 'showBossCounterplayCallout');
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 501,
          targetId: escortA.id,
          kind: 'fissure-husk',
          x: 220,
          y: 270,
          radius: 14,
          angle: 0,
          overkillDamage: 8,
          isBoss: false,
          isSplit: false,
          isCrit: false,
          reward: 12,
        },
        {
          type: 'boss_phase_change',
          tick: 501,
          targetId: veilA.id,
          kind: veilA.kind,
          fromForm: 1,
          toForm: 2,
          name: veilA.name,
          phaseName: '灰幕压境',
          shieldGranted: 150,
        },
        {
          type: 'boss_ability',
          tick: 501,
          targetId: veilA.id,
          kind: veilA.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veilA.x,
          y: veilA.y,
          value: 0,
        },
      ]);
      expect(shakeSpyB, 'Same-tick player escort kill + Boss phase shift must preserve true break shake').toHaveBeenCalledWith(2.6, Math.PI / 2, 130);
      expect(calloutSpyB, 'Same-tick player escort kill + Boss phase shift must preserve 链结全破! callout').toHaveBeenCalledWith(
        '链结全破!',
        veilA.x,
        veilA.y,
        expect.any(String),
        860,
        'tether',
      );
      shakeSpyB.mockRestore();
      calloutSpyB.mockRestore();
    });
  });

  describe('Commit #70B: [R33-6b · P2] T15 Breachfang Lunge Terminus Intercept Line & P3 High-Pressure Crimson Double-Rail / HUD Escalation', () => {
    it('1. [R33-6b / Commit #75B R36-C3-1 & R65-D4] computeBossLungeTerminusY computes exact P1 vs P3 (+31.5%) physical rush terminus, clamps Boss center to defenseLineY with snareMult support, and sanitizes non-finite inputs', () => {
      const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
      const p1 = bfDef.phases[0]!;
      const p3 = bfDef.phases[2]!;
      expect(p1.pressure?.kind).toBe('lunge_surge');
      expect(p3.pressure?.kind).toBe('lunge_surge');
      if (p1.pressure?.kind !== 'lunge_surge' || p3.pressure?.kind !== 'lunge_surge') {
        throw new Error('Expected Breachfang P1 & P3 lunge_surge SSOT pressure defs');
      }

      const bossY = 260;
      const bossRadius = bfDef.bodyRadius; // 42
      const defY = DEFENSE_LINE_Y; // 820

      const p1TerminusY = computeBossLungeTerminusY(
        bossY,
        bossRadius,
        p1.speed,
        p1.pressure.speedMultiplier,
        p1.pressure.durationSec,
        defY,
      );
      const p3TerminusY = computeBossLungeTerminusY(
        bossY,
        bossRadius,
        p3.speed,
        p3.pressure.speedMultiplier,
        p3.pressure.durationSec,
        defY,
      );

      // P1: 28 * 2.2 * 0.9 = 55.44; P3: 36 * 2.25 * 0.9 = 72.90 (+31.49% ≈ +31.5%)
      const p1Delta = p1TerminusY - bossY;
      const p3Delta = p3TerminusY - bossY;
      expect(p1Delta).toBeCloseTo(55.44, 4);
      expect(p3Delta).toBeCloseTo(72.9, 4);
      expect(((p3Delta - p1Delta) / p1Delta) * 100).toBeCloseTo(31.5, 1);

      // Defense-line clamping (sim wall contact at asher.y >= defenseLineY = 820):
      // at y=755, P1 lands before wall (810.44 < 820) while P3 clamps flush to wall (820)
      const nearWallY = 755;
      const p1NearWall = computeBossLungeTerminusY(
        nearWallY,
        bossRadius,
        p1.speed,
        p1.pressure.speedMultiplier,
        p1.pressure.durationSec,
        defY,
      );
      const p3NearWall = computeBossLungeTerminusY(
        nearWallY,
        bossRadius,
        p3.speed,
        p3.pressure.speedMultiplier,
        p3.pressure.durationSec,
        defY,
      );
      expect(p1NearWall).toBeCloseTo(810.44, 4);
      expect(p1NearWall).toBeLessThan(defY);
      expect(p3NearWall).toBe(defY);

      // Non-finite & negative input sanitization (zero NaN/Infinity, never exceeds defenseLineY)
      expect(computeBossLungeTerminusY(Number.NaN, 42, 36, 2.25, 0.9, 820)).toBeCloseTo(72.9, 4);
      expect(computeBossLungeTerminusY(260, Number.NaN, 36, 2.25, 0.9, 820)).toBeCloseTo(332.9, 4);
      expect(computeBossLungeTerminusY(260, 42, Number.POSITIVE_INFINITY, 2.25, 0.9, 820)).toBe(260);
      expect(computeBossLungeTerminusY(260, 42, -50, 2.25, 0.9, 820)).toBe(260);
      expect(computeBossLungeTerminusY(260, 42, 36, -2, Number.NaN, 820)).toBe(260);
      expect(computeBossLungeTerminusY(900, 42, 36, 2.25, 0.9, Number.NaN)).toBe(DEFENSE_LINE_Y);
    });

    it('2. [R33-6b] draws dark-backed terminus intercept bar (0x0d1015@0.85 h=4.5, 2.2px line, dark-backed end-posts) via pure fillRect inside [roadLeft+2, roadRight-2] & <= defenseLineY with wall-danger escalation', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.tide = 15;
      s.sim.phase = 'combat';
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const roadMinX = ROAD_LEFT + 2; // 52
      const roadMaxX = ROAD_RIGHT - 2; // 488

      const renderGround = (boss: Asher, x = boss.x, y = boss.y, flashVisible = true) => {
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, boss, x, y, flashVisible);
        expect(s.worldGfx.strokePathCount, '0 strokePath on lunge_surge ground danger zone').toBe(0);
        expect(s.worldGfx.strokeRectCount, '0 strokeRect on lunge_surge ground danger zone').toBe(0);
        const rects = s.worldGfx.ops.filter((o) => o.op === 'rect');
        for (const rc of rects) {
          expect(rc.x ?? 0, `rect x=${rc.x} >= roadLeft+2 (${roadMinX})`).toBeGreaterThanOrEqual(roadMinX - 1e-4);
          expect((rc.x ?? 0) + (rc.w ?? 0), `rect right <= roadRight-2 (${roadMaxX})`).toBeLessThanOrEqual(
            roadMaxX + 1e-4,
          );
          expect(rc.y ?? 0, `rect y >= TOP_ENGAGE_Y (${TOP_ENGAGE_Y})`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect((rc.y ?? 0) + (rc.h ?? 0), `rect bottom <= defenseLineY (${DEFENSE_LINE_Y})`).toBeLessThanOrEqual(
            DEFENSE_LINE_Y + 1e-4,
          );
        }
        return rects;
      };

      // A. Mid-road T15 P1 vs P3: P3 terminus intercept line extends +17.46px (+31.5% rush distance) further forward than P1
      const p1Mid = makeBreachfangAsher({
        id: 7001,
        formIndex: 1,
        x: 270,
        y: 260,
        speed: 28,
        radius: 42,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 36,
        telegraphTotalTicks: 69,
      });
      const p3Mid = makeBreachfangAsher({
        id: 7002,
        formIndex: 3,
        x: 270,
        y: 260,
        speed: 36,
        radius: 42,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 32,
        telegraphTotalTicks: 63,
      });

      const p1Rects = renderGround(p1Mid);
      const p3Rects = renderGround(p3Mid);

      const findTerminusPair = (rects: DrawRecord[], label: string) => {
        const backIdx = rects.findIndex(
          (r) =>
            r.color === 0x0d1015 &&
            Math.abs(r.alpha - 0.85) < 1e-4 &&
            Math.abs((r.h ?? 0) - 4.5) < 1e-4 &&
            (r.w ?? 0) >= 40,
        );
        expect(backIdx, `${label}: 0x0d1015@0.85 h=4.5px dark terminus bar present`).toBeGreaterThanOrEqual(0);
        const backRect = rects[backIdx]!;
        const lineIdx = rects.findIndex(
          (r, idx) =>
            idx > backIdx &&
            r.color !== 0x0d1015 &&
            Math.abs((r.h ?? 0) - 2.2) < 1e-4 &&
            (r.w ?? 0) >= 36,
        );
        expect(lineIdx, `${label}: 2.2px high-contrast terminus line drawn AFTER dark backing`).toBeGreaterThan(
          backIdx,
        );
        const lineRect = rects[lineIdx]!;
        // Two-side dark-backed end-posts flanking the terminus bar
        const postBacks = rects.filter(
          (r) =>
            r.color === 0x0d1015 &&
            Math.abs(r.alpha - 0.85) < 1e-4 &&
            (r.w ?? 0) >= 4.5 &&
            (r.w ?? 0) <= 6.5 &&
            (r.h ?? 0) >= 9.5 &&
            (r.h ?? 0) <= 14.5,
        );
        const postFills = rects.filter(
          (r, idx) =>
            idx > backIdx &&
            r.color !== 0x0d1015 &&
            Math.abs((r.w ?? 0) - 2.6) < 1e-4 &&
            (r.h ?? 0) >= 6.0 &&
            (r.h ?? 0) <= 10.5,
        );
        expect(postBacks.length, `${label}: left & right dark end-post backings`).toBe(2);
        expect(postFills.length, `${label}: left & right bright end-post fills`).toBe(2);
        return { backRect, lineRect, postBacks, postFills };
      };

      const p1Term = findTerminusPair(p1Rects, 'T15 P1 mid-road');
      const p3Term = findTerminusPair(p3Rects, 'T15 P3 mid-road');

      const expectedP1FrontY = computeBossLungeTerminusY(260, 42, 28, 2.2, 0.9, DEFENSE_LINE_Y) + 42;
      const expectedP3FrontY = computeBossLungeTerminusY(260, 42, 36, 2.25, 0.9, DEFENSE_LINE_Y) + 42;
      expect((p1Term.backRect.y ?? 0) + (p1Term.backRect.h ?? 0)).toBeCloseTo(expectedP1FrontY, 3);
      expect((p3Term.backRect.y ?? 0) + (p3Term.backRect.h ?? 0)).toBeCloseTo(expectedP3FrontY, 3);
      expect(p3Term.lineRect.y! - p1Term.lineRect.y!).toBeCloseTo(72.9 - 55.44, 3);

      // B. Extreme left & right guardrail clamping (x=68, x=472) & true near-wall defense-line clamping (y=755 -> 755+72.9=827.9 -> 820)
      for (const ex of [68, 472] as const) {
        const edgeBoss = makeBreachfangAsher({
          id: 7003,
          formIndex: 3,
          x: ex,
          y: 755,
          speed: 36,
          radius: 42,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 63,
        });
        const edgeRects = renderGround(edgeBoss);
        const edgeTerm = findTerminusPair(edgeRects, `T15 P3 guardrail x=${ex} wall-danger`);
        // Wall-danger terminus sits flush against defenseLineY (820) without exceeding it
        expect((edgeTerm.backRect.y ?? 0) + (edgeTerm.backRect.h ?? 0)).toBeCloseTo(DEFENSE_LINE_Y, 3);
        // Wall-danger escalates end-post height (14px vs 10px) and bright alert tone (> normal P3 crimson)
        expect(edgeTerm.postBacks[0]!.h).toBeCloseTo(14, 3);
        expect(p3Term.postBacks[0]!.h).toBeCloseTo(10, 3);
        expect(relativeLuminance(edgeTerm.lineRect.color)).toBeGreaterThan(relativeLuminance(p3Term.lineRect.color));
        // Secondary inner wall-danger warning bar (1.6px) rendered above main terminus bar
        expect(
          edgeRects.some(
            (r) =>
              r.color === edgeTerm.lineRect.color &&
              Math.abs((r.h ?? 0) - 1.6) < 1e-4 &&
              (r.y ?? 0) < (edgeTerm.backRect.y ?? 0),
          ),
          `x=${ex}: secondary wall-danger alert bar emitted above terminus`,
        ).toBe(true);
      }

      // C. Clean suppression when entering, staggered, or phase-transitioning
      for (const suppressed of [
        makeBreachfangAsher({ id: 7004, formIndex: 3, y: 120, entranceComplete: false, telegraphKind: 'lunge_surge', telegraphTicksLeft: 30, telegraphTotalTicks: 63 }),
        makeBreachfangAsher({ id: 7005, formIndex: 3, y: 300, chargeInterruptStaggerTicks: 24, telegraphKind: 'lunge_surge', telegraphTicksLeft: 30, telegraphTotalTicks: 63 }),
        makeBreachfangAsher({ id: 7006, formIndex: 3, y: 300, phaseTransitionTicks: 15, telegraphKind: 'lunge_surge', telegraphTicksLeft: 30, telegraphTotalTicks: 63 }),
      ]) {
        const rects = renderGround(suppressed);
        expect(rects.length, 'suppressed state emits 0 lunge danger zone rects').toBe(0);
      }
    });

    it('3. [R33-6b] escalates T15 P3 to dark-backed crimson double edge rails (0xfb7185/0xe8677a, WCAG >= 4.5:1, 8-tier strict monotonic), crimson HUD sub-track + [高压可断], and distinct P3 hint copy while preserving T5/T15-P1/T20 parity', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarTelegraphTagCode: number;
        resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
      };
      const flashTiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] as const;
      const backedAsphalt = blendOverBg(0x0d1015, 0.85, 0x25282f);
      const backedRoadHi = blendOverBg(0x0d1015, 0.85, 0x4e5460);
      const backedStripe = blendOverBg(0x0d1015, 0.85, 0xbc8025);

      const p1Boss = makeBreachfangAsher({
        id: 7011,
        formIndex: 1,
        x: 270,
        y: 260,
        speed: 28,
        hp: 1500,
        maxHp: 1500,
        shield: 210,
        maxShield: 210,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 34,
        telegraphTotalTicks: 69,
        telegraphDamageTaken: 45,
      });
      const p3Boss = makeBreachfangAsher({
        id: 7012,
        formIndex: 3,
        x: 270,
        y: 260,
        speed: 36,
        hp: 420,
        maxHp: 1500,
        shield: 120,
        maxShield: 120,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 31,
        telegraphTotalTicks: 63,
        telegraphDamageTaken: 52,
      });

      // 3A. Ground danger zone: P1 has 2 single orange vertical edge rails; T15 P3 upgrades to 4 crimson double edge rails (2 outer + 2 inner)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, p1Boss, 270, 260, true);
      const p1VertRails = s.worldGfx.ops.filter(
        (o) => o.op === 'rect' && o.color !== 0x0d1015 && (o.h ?? 0) > 40 && (o.w ?? 0) <= 3,
      );
      expect(p1VertRails.length, 'T15 P1 has 2 single orange edge rails (1 per side)').toBe(2);
      expect(p1VertRails[0]!.color).toBe(0xfb923c);

      let prevRailLumAsphalt = -1;
      let prevRailLumStripe = -1;
      for (const fi of flashTiers) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, p3Boss, 270, 260, fi > 0);
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);

        const p3VertRails = s.worldGfx.ops.filter(
          (o) => o.op === 'rect' && o.color !== 0x0d1015 && (o.h ?? 0) > 40 && (o.w ?? 0) <= 3,
        );
        expect(p3VertRails.length, `T15 P3 fi=${fi}: 4 double crimson edge rails (2 per side)`).toBe(4);
        const railDarkBacks = s.worldGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            o.color === 0x0d1015 &&
            Math.abs(o.alpha - 0.85) < 1e-4 &&
            (o.h ?? 0) > 40 &&
            (o.w ?? 0) >= 8,
        );
        expect(railDarkBacks.length, `T15 P3 fi=${fi}: left & right 0x0d1015@0.85 double-rail backings`).toBe(2);

        const sampleRail = p3VertRails[0]!;
        if (fi === 0) {
          expect(sampleRail.color, 'T15 P3 Flash-OFF rail exact 0xe8677a').toBe(0xe8677a);
        } else if (fi === 1) {
          expect(sampleRail.color, 'T15 P3 Flash-ON 100% rail exact 0xfb7185').toBe(0xfb7185);
        }

        for (const bg of [0x0d1015, backedAsphalt, backedRoadHi, backedStripe]) {
          expect(
            blendedContrastRatio(sampleRail.color, sampleRail.alpha, bg),
            `T15 P3 rail fi=${fi} WCAG >= 4.5:1 on backed surface 0x${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        const lumAsphalt = relativeLuminance(blendOverBg(sampleRail.color, sampleRail.alpha, backedAsphalt));
        const lumStripe = relativeLuminance(blendOverBg(sampleRail.color, sampleRail.alpha, backedStripe));
        expect(lumAsphalt, `T15 P3 rail fi=${fi} strictly monotonic on asphalt`).toBeGreaterThan(prevRailLumAsphalt);
        expect(lumStripe, `T15 P3 rail fi=${fi} strictly monotonic on stripe`).toBeGreaterThan(prevRailLumStripe);
        prevRailLumAsphalt = lumAsphalt;
        prevRailLumStripe = lumStripe;
      }

      // 3B. Top Boss HP bar lunge_surge sub-track: T15 P3 upgrades to crimson (distinct from P1 orange), 8-tier monotonic, WCAG >= 4.5:1, + [高压可断] label
      s.sim.phase = 'combat';
      s.sim.tide = 15;
      const renderBarSubTrack = (boss: Asher, fi: number) => {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.sim.ashers = [boss];
        s.bossPresentation.update(
          { tide: 15, tideTick: 360, pendingSpawns: [], activeBoss: boss, visualTimeMs: 900 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.hudGfx.strokePathCount).toBe(0);
        expect(s.hudGfx.strokeRectCount).toBe(0);
        const bar = s.bossPresentation.getState().bar;
        const fillY = bar.panelY + 24 + 12 - 3;
        const castOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === bar.x && o.y === fillY && o.h === 3,
        );
        const overlayOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === bar.x && o.y === fillY && o.h === 2,
        );
        return { castOp, overlayOp };
      };

      const p1HudOn = renderBarSubTrack(p1Boss, 1);
      expect(p1HudOn.castOp?.color, 'T15 P1 HUD cast fill keeps orange').toBe(0xfb923c);
      expect(s.bossBarHpLabel.text).toBe('1500 / 1500  [盾 210]  [蓄力可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(1);

      let prevHudCastLum = -1;
      for (const fi of flashTiers) {
        const { castOp, overlayOp } = renderBarSubTrack(p3Boss, fi);
        expect(castOp, `T15 P3 HUD cast fill present @ fi=${fi}`).toBeDefined();
        expect(overlayOp, `T15 P3 HUD 2px interrupt overlay present @ fi=${fi}`).toBeDefined();
        if (fi === 0) {
          expect(castOp!.color).toBe(0xe8677a);
        } else if (fi === 1) {
          expect(castOp!.color).toBe(0xfb7185);
          expect(castOp!.color).not.toBe(p1HudOn.castOp!.color);
        }
        const castBlended = blendOverBg(castOp!.color, castOp!.alpha, 0x0b0e14);
        const castCr = wcagContrastRatio(castBlended, 0x0b0e14);
        const castLum = relativeLuminance(castBlended);
        const ovLum = relativeLuminance(blendOverBg(overlayOp!.color, overlayOp!.alpha, 0x0b0e14));
        expect(castCr, `T15 P3 HUD cast CR >= 4.5:1 @ fi=${fi}`).toBeGreaterThanOrEqual(4.5);
        expect(castLum, `T15 P3 HUD cast strictly monotonic @ fi=${fi}`).toBeGreaterThan(prevHudCastLum);
        expect(ovLum, `T15 P3 HUD interrupt overlay brighter than cast @ fi=${fi}`).toBeGreaterThan(castLum);
        prevHudCastLum = castLum;
      }
      expect(s.bossBarHpLabel.text).toBe('420 / 1500  [盾 120]  [高压可断]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(6);

      // Zero 60Hz rebuilds while T15 P3 telegraph ticks down
      const setTextSpy = vi.spyOn(s.bossBarHpLabel, 'setText');
      const setColorSpy = vi.spyOn(s.bossBarHpLabel, 'setColor');
      for (let f = 0; f < 60; f += 1) {
        p3Boss.telegraphTicksLeft = Math.max(1, 31 - (f % 20));
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(setTextSpy).toHaveBeenCalledTimes(0);
      expect(setColorSpy).toHaveBeenCalledTimes(0);
      setTextSpy.mockRestore();
      setColorSpy.mockRestore();

      // 3C. Distinct P1 vs T15 P3 mechanic hint copy + untouched T5 Ironspine & T20 Ashencrown parity
      const p1Hint = internals.resolveBossPhaseBannerSubtitle('tidebringer-breachfang', 1);
      const p3Hint = internals.resolveBossPhaseBannerSubtitle('tidebringer-breachfang', 3);
      expect(p1Hint).toBe('蓄力冲锋：集火破招致僵直');
      expect(p3Hint).toBe('终段高压冲锋：突进+31%·集火破招致僵直');
      expect(p3Hint).not.toBe(p1Hint);
      expect(p3Hint).not.toMatch(/wave|zombie|僵尸/i);
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-ironspine', 3)).toBe(
        '蓄力冲锋：集火破招致僵直',
      );
      expect(internals.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
        '产热+18%·≥50%伤+50%｜可断冲锋',
      );

      // T5 Ironspine P3 & T20 Ashencrown P3 stay single orange edge rails (NOT T15 P3 double crimson)
      for (const other of [
        makeIronspineAsher({ id: 7013, formIndex: 3, x: 270, y: 260, speed: 48, telegraphKind: 'lunge_surge', telegraphTicksLeft: 20, telegraphTotalTicks: 45 }),
        makeAshencrownAsher({ id: 7014, formIndex: 3, x: 270, y: 260, speed: 14, telegraphKind: 'lunge_surge', telegraphTicksLeft: 30, telegraphTotalTicks: 60 }),
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, other, 270, 260, true);
        const rails = s.worldGfx.ops.filter(
          (o) => o.op === 'rect' && o.color !== 0x0d1015 && (o.h ?? 0) > 40 && (o.w ?? 0) <= 3,
        );
        expect(rails.length, `${other.kind} keeps 2 single orange edge rails`).toBe(2);
        expect(rails[0]!.color).toBe(0xfb923c);
      }
    });
  });

  describe('Commit #73: T20 P2 Barrage Core-Exposed Cue, Charge-Interrupt Knockback Recoil Afterimage & R63-D6a Law-3 Redline Suppression', () => {
    const FLASH_8_TIERS = [0, 0.05, 0.15, 0.25, 0.35, 0.5, 0.75, 1.0] as const;

    function hexCssToNum(css: string): number {
      return Number.parseInt(css.replace('#', ''), 16);
    }

    it('1. isBossBarrageCoreExposed returns true ONLY for live shielded T20 Ashencrown in ranged_barrage with hardness <= 0.12 + 1e-6', () => {
      // Positive cases: live shielded T20 Ashencrown in ranged_barrage with exposed hardness
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 2,
            hp: 4200,
            shield: 720,
            telegraphKind: 'ranged_barrage',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
      ).toBe(true);
      expect(
        isBossBarrageCoreExposed({
          isBoss: true,
          tidebringerId: 'tidebringer-ashencrown',
          telegraphKind: 'ranged_barrage',
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS + 5e-7,
          hp: 1,
          shield: 5,
        }),
      ).toBe(true);
      expect(
        isBossBarrageCoreExposed({
          isBoss: true,
          kind: 'tidebringer-ashencrown',
          telegraphKind: 'ranged_barrage',
          hardness: 0.05,
          hp: 100,
          shield: 120,
        }),
      ).toBe(true);

      // Negative cases: stripped shield (shield <= 0 / NaN), T10 Veilcaster barrage (even with low hardness), T20 non-exposed hardness, non-barrage telegraphs, dead Boss, non-Boss, nullish, non-finite
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 2,
            hp: 4200,
            shield: 0,
            telegraphKind: 'ranged_barrage',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'T20 P2 shield=0 is NOT core-exposed (0% HP dmg bonus)',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed({
          isBoss: true,
          tidebringerId: 'tidebringer-ashencrown',
          telegraphKind: 'ranged_barrage',
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          hp: 4200,
          shield: Number.NaN,
        }),
        'non-finite shield returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeVeilcasterAsher({
            formIndex: 2,
            hp: 950,
            shield: 95,
            telegraphKind: 'ranged_barrage',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'T10 Veilcaster ranged_barrage is NEVER core-exposed',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 2,
            hp: 4200,
            shield: 720,
            telegraphKind: 'ranged_barrage',
            hardness: 0.38,
          }),
        ),
        'T20 P2 non-exposed hardness=0.38 returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 2,
            hp: 4200,
            shield: 720,
            telegraphKind: null,
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'T20 P2 non-barrage returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 3,
            hp: 2000,
            shield: 400,
            telegraphKind: 'lunge_surge',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'T20 P3 lunge_surge returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 1,
            hp: 6000,
            shield: 600,
            telegraphKind: 'heat_flare',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'T20 P1 heat_flare returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            formIndex: 2,
            hp: 0,
            shield: 720,
            telegraphKind: 'ranged_barrage',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'dead Boss returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed(
          makeAshencrownAsher({
            isBoss: false,
            formIndex: 2,
            hp: 100,
            shield: 100,
            telegraphKind: 'ranged_barrage',
            hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          }),
        ),
        'non-Boss returns false',
      ).toBe(false);
      expect(
        isBossBarrageCoreExposed({
          isBoss: true,
          tidebringerId: 'tidebringer-ashencrown',
          telegraphKind: 'ranged_barrage',
          hardness: Number.NaN,
          hp: 500,
          shield: 500,
        }),
        'non-finite hardness returns false',
      ).toBe(false);
      expect(isBossBarrageCoreExposed(null)).toBe(false);
      expect(isBossBarrageCoreExposed(undefined)).toBe(false);
    });

    it('2. renders T20 P2 Core-Exposed dark-backed aperture ring + 4 weakpoint V-brackets strictly inside bossHudClip (0 strokePath/strokeRect/fillCircle, WCAG >= 4.5:1, 8-tier monotonic) and Top Boss HP Bar [核露·反噬]/[核露可断] with zero 60Hz churn & T10 parity', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarTelegraphTagCode: number;
        bossLawBadgeVisible: boolean;
        bossBarBoundsApplied: boolean;
      };
      s.sim.tide = 20;
      s.sim.phase = 'combat';

      const backedSurfaces = [
        0x0d1015,
        blendOverBg(0x0d1015, 0.85, 0x25282f),
        blendOverBg(0x0d1015, 0.85, 0x4e5460),
        blendOverBg(0x0d1015, 0.85, 0xbc8025),
      ] as const;

      const makeExposedCrown = (overrides: Partial<Asher> = {}): Asher =>
        makeAshencrownAsher({
          id: 7301,
          formIndex: 2,
          x: 270,
          y: 360,
          hp: 4200,
          maxHp: 7200,
          shield: 720,
          maxShield: 720,
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          entranceComplete: true,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 38,
          telegraphTotalTicks: 75,
          chargeInterruptThresholdRatio: 0.03,
          telegraphDamageTaken: 108,
          ...overrides,
        });

      // 2A. World telegraph cue: diff exposed (hardness=0.12) vs unexposed (hardness=0.38) across all 8 Flash tiers
      let prevRingLum = -1;
      let prevBracketLum = -1;
      for (const fi of FLASH_8_TIERS) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        internals.bossLawBadgeVisible = true;
        internals.bossBarBoundsApplied = true;

        const unexposed = makeExposedCrown({ hardness: 0.38 });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, unexposed, unexposed.x, unexposed.y, 1, 'elite');
        const baseOps = s.worldGfx.ops.slice();

        const exposed = makeExposedCrown({ hardness: BARRAGE_CORE_EXPOSED_HARDNESS });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, exposed, exposed.x, exposed.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount, `fi=${fi}: 0 strokePath`).toBe(0);
        expect(s.worldGfx.strokeRectCount, `fi=${fi}: 0 strokeRect`).toBe(0);
        expect((s.worldGfx as unknown as { fillCircle?: unknown }).fillCircle).toBeUndefined();

        // Extract the exact inserted core-exposed cue slice (emitted inside ranged_barrage right before the interrupt arc)
        const deltaCount = s.worldGfx.ops.length - baseOps.length;
        expect(deltaCount, `fi=${fi}: exact 96 core-exposed tris inserted (48 backing + 32 ring + 16 brackets)`).toBe(96);
        let diffStart = 0;
        while (
          diffStart < baseOps.length &&
          s.worldGfx.ops[diffStart]!.color === baseOps[diffStart]!.color &&
          Math.abs(s.worldGfx.ops[diffStart]!.alpha - baseOps[diffStart]!.alpha) < 1e-6
        ) {
          diffStart += 1;
        }
        const extraOps = s.worldGfx.ops.slice(diffStart, diffStart + deltaCount);
        const darkBackTris = extraOps.filter(
          (o) => o.op === 'tri' && o.color === 0x0d1015 && Math.abs(o.alpha - 0.85) < 1e-4,
        );
        expect(darkBackTris.length, `fi=${fi}: 48 dark 0x0d1015@0.85 backing tris (32 ring + 16 brackets)`).toBe(48);
        // Dark backing pass strictly precedes foreground aperture ring & V-brackets
        expect(extraOps.slice(0, 48).every((o) => o.op === 'tri' && o.color === 0x0d1015), `fi=${fi}: all 48 dark backings precede foreground`).toBe(true);

        // Identify foreground ring tris (cyan range) and foreground bracket tris (amber-gold range)
        const expectedMinAlpha = fi === 0 ? 0.86 : 0.86 + 0.12 * fi;
        const ringTris = extraOps.slice(48).filter(
          (o) =>
            o.op === 'tri' &&
            o.color !== 0x0d1015 &&
            Math.abs(o.alpha - expectedMinAlpha) < 1e-4 &&
            ((o.color & 0xff) > ((o.color >>> 16) & 0xff)),
        );
        const bracketTris = extraOps.slice(48).filter(
          (o) =>
            o.op === 'tri' &&
            o.color !== 0x0d1015 &&
            Math.abs(o.alpha - expectedMinAlpha) < 1e-4 &&
            (((o.color >>> 16) & 0xff) > (o.color & 0xff)),
        );
        expect(ringTris.length, `fi=${fi}: 32 aperture ring tris (16 segs)`).toBe(32);
        expect(bracketTris.length, `fi=${fi}: 16 diagonal V-bracket tris (4 brackets × 2 legs)`).toBe(16);

        if (fi === 1) {
          // Verify exact radial geometry: aperture ring around r * 0.56 (centered on boss draw center cx,cy) and 4 V-brackets spanning r * 0.62 .. r * 0.82
          const bossVisR = computeBossVisualRadius(exposed.radius);
          const expectedApertureR = bossVisR * 0.56;
          let sumX = 0;
          let sumY = 0;
          let vCount = 0;
          for (const rt of ringTris) {
            sumX += rt.x! + rt.x1! + rt.x2!;
            sumY += rt.y! + rt.y1! + rt.y2!;
            vCount += 3;
          }
          const ringCx = sumX / vCount;
          const ringCy = sumY / vCount;
          expect(Math.hypot(ringCx - exposed.x, ringCy - exposed.y)).toBeLessThanOrEqual(2.5);
          for (const rt of ringTris) {
            for (const [vx, vy] of [
              [rt.x!, rt.y!],
              [rt.x1!, rt.y1!],
              [rt.x2!, rt.y2!],
            ] as const) {
              const dist = Math.hypot(vx - ringCx, vy - ringCy);
              expect(dist, 'aperture ring vertex sits at coreApertureR ± 1.3px').toBeGreaterThanOrEqual(expectedApertureR - 1.35);
              expect(dist, 'aperture ring vertex sits at coreApertureR ± 1.3px').toBeLessThanOrEqual(expectedApertureR + 1.35);
            }
          }
          const bracketDists = bracketTris.flatMap((bt) => [
            Math.hypot(bt.x! - ringCx, bt.y! - ringCy),
            Math.hypot(bt.x1! - ringCx, bt.y1! - ringCy),
            Math.hypot(bt.x2! - ringCx, bt.y2! - ringCy),
          ]);
          expect(Math.min(...bracketDists)).toBeGreaterThanOrEqual(bossVisR * 0.62 - 1.5);
          expect(Math.max(...bracketDists)).toBeLessThanOrEqual(bossVisR * 0.82 + 1.5);
        }

        const sampleRing = ringTris[0]!;
        const sampleBracket = bracketTris[0]!;
        if (fi === 0) {
          expect(sampleRing.color, 'Flash-OFF aperture ring exact 0x5cc2e2').toBe(0x5cc2e2);
          expect(sampleBracket.color, 'Flash-OFF V-brackets exact 0xd99226').toBe(0xd99226);
        } else if (fi === 1) {
          expect(sampleRing.color, 'Flash-ON 100% aperture ring exact 0xbae6fd').toBe(0xbae6fd);
          expect(sampleBracket.color, 'Flash-ON 100% V-brackets exact 0xfef08a').toBe(0xfef08a);
        }

        for (const bg of backedSurfaces) {
          expect(
            blendedContrastRatio(sampleRing.color, sampleRing.alpha, bg),
            `fi=${fi}: aperture ring CR >= 4.5:1 on 0x${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            blendedContrastRatio(sampleBracket.color, sampleBracket.alpha, bg),
            `fi=${fi}: V-brackets CR >= 4.5:1 on 0x${bg.toString(16)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        const backedStripe = backedSurfaces[3];
        const ringLum = relativeLuminance(blendOverBg(sampleRing.color, sampleRing.alpha, backedStripe));
        const bracketLum = relativeLuminance(blendOverBg(sampleBracket.color, sampleBracket.alpha, backedStripe));
        expect(ringLum, `fi=${fi}: aperture ring strictly monotonic`).toBeGreaterThan(prevRingLum);
        expect(bracketLum, `fi=${fi}: V-brackets strictly monotonic`).toBeGreaterThan(prevBracketLum);
        prevRingLum = ringLum;
        prevBracketLum = bracketLum;
      }

      // 2B. Strict bossHudClip boundary clamping: high Boss under Live Law Badge (y >= 131), guardrail x ∈ [50, 490], defense wall y <= 820
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      internals.bossLawBadgeVisible = true;
      internals.bossBarBoundsApplied = true;
      for (const pos of [
        { label: 'high under Law Badge', x: 270, y: 140 },
        { label: 'left guardrail', x: 56, y: 360 },
        { label: 'right guardrail', x: 484, y: 360 },
        { label: 'near defense wall', x: 270, y: 805 },
      ]) {
        const unexposed = makeExposedCrown({ x: pos.x, y: pos.y, hardness: 0.38 });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, unexposed, unexposed.x, unexposed.y, 1, 'elite');
        const baseLen = s.worldGfx.ops.length;

        const exposed = makeExposedCrown({ x: pos.x, y: pos.y, hardness: BARRAGE_CORE_EXPOSED_HARDNESS });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, exposed, exposed.x, exposed.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);

        // Diff the core-exposed cue triangles (inserted right before the interrupt arc)
        // Check ALL ops with color 0x0d1015@0.85, 0xbae6fd@0.98, 0xfef08a@0.98 stay strictly within bossHudClip
        expect(s.worldGfx.ops.length).toBeGreaterThan(baseLen);
        const cueTris = s.worldGfx.ops.filter(
          (o) =>
            o.op === 'tri' &&
            ((o.color === 0x0d1015 && Math.abs(o.alpha - 0.85) < 1e-4) ||
              ((o.color === 0xbae6fd || o.color === 0xfef08a) && Math.abs(o.alpha - 0.98) < 1e-4)),
        );
        expect(cueTris.length, `${pos.label}: core-exposed cue emits clipped tris`).toBeGreaterThan(0);
        for (const t of cueTris) {
          for (const vx of [t.x!, t.x1!, t.x2!]) {
            expect(vx, `${pos.label}: x=${vx} >= ROAD_LEFT (50)`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(vx, `${pos.label}: x=${vx} <= ROAD_RIGHT (490)`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
          for (const vy of [t.y!, t.y1!, t.y2!]) {
            expect(vy, `${pos.label}: y=${vy} >= 131 under Law Badge`).toBeGreaterThanOrEqual(131 - 1e-4);
            expect(vy, `${pos.label}: y=${vy} <= DEFENSE_LINE_Y (820)`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        }
      }

      // 2C. Top Boss HP Bar readout: [核露·反噬] (code 7) / [核露可断] (code 8), WCAG >= 7:1 label, 8-tier monotonic sub-track, zero 60Hz churn, clean revert, T10 parity
      const renderBar = (tide: number, boss: Asher, fi: number) => {
        s.sim.tide = tide;
        s.sim.phase = 'combat';
        s.sim.ashers = [boss];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        s.bossPresentation.update(
          { tide, tideTick: 360, pendingSpawns: [], activeBoss: boss, visualTimeMs: 900 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
        expect(s.hudGfx.strokePathCount).toBe(0);
        expect(s.hudGfx.strokeRectCount).toBe(0);
        const bar = s.bossPresentation.getState().bar;
        const fillY = bar.panelY + 24 + 12 - 3;
        const castOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === bar.x && o.y === fillY && o.h === 3,
        );
        const overlayOp = s.hudGfx.ops.find(
          (o) => o.op === 'rect' && o.x === bar.x && o.y === fillY && o.h === 2,
        );
        return { castOp, overlayOp };
      };

      const shieldedExposed = makeExposedCrown({ shield: 720, maxShield: 720, telegraphDamageTaken: 108 });
      const subBackfireShieldedExposed = makeExposedCrown({ shield: 5, maxShield: 720, telegraphDamageTaken: 108 });

      for (const tc of [
        {
          label: 'T20 exposed shielded [核露·反噬]',
          boss: shieldedExposed,
          expectedCode: 7,
          expectedTag: '[核露·反噬]',
          labelOff: '#8ec5df',
          labelOn: '#bae6fd',
        },
        {
          label: 'T20 exposed sub-backfire shielded [核露可断]',
          boss: subBackfireShieldedExposed,
          expectedCode: 8,
          expectedTag: '[核露可断]',
          labelOff: '#dec85e',
          labelOn: '#fef08a',
        },
      ]) {
        let prevSubLum = -1;
        for (const fi of FLASH_8_TIERS) {
          const { castOp, overlayOp } = renderBar(20, tc.boss, fi);
          expect(internals.lastBossBarTelegraphTagCode, `${tc.label} fi=${fi} code`).toBe(tc.expectedCode);
          expect(s.bossBarHpLabel.text, `${tc.label} fi=${fi} text`).toContain(tc.expectedTag);
          const expectedCss = fi > 0 ? tc.labelOn : tc.labelOff;
          expect(s.bossBarHpLabel.style.color, `${tc.label} fi=${fi} label CSS`).toBe(expectedCss);
          expect(
            wcagContrastRatio(hexCssToNum(expectedCss), 0x161a22),
            `${tc.label} fi=${fi} label WCAG >= 7:1 on dark Boss bar`,
          ).toBeGreaterThanOrEqual(7.0);
          expect(castOp, `${tc.label} fi=${fi} cast sub-track present`).toBeDefined();
          expect(overlayOp, `${tc.label} fi=${fi} 2px interrupt overlay present`).toBeDefined();
          const castBlended = blendOverBg(castOp!.color, castOp!.alpha, 0x0b0e14);
          expect(wcagContrastRatio(castBlended, 0x0b0e14), `${tc.label} fi=${fi} sub-track CR >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
          const castLum = relativeLuminance(castBlended);
          expect(castLum, `${tc.label} fi=${fi} sub-track strictly monotonic`).toBeGreaterThan(prevSubLum);
          prevSubLum = castLum;
        }
      }

      // Zero 60Hz setText / setColor churn while exposed barrage ticks down
      renderBar(20, shieldedExposed, 1);
      const setTextSpy = vi.spyOn(s.bossBarHpLabel, 'setText');
      const setColorSpy = vi.spyOn(s.bossBarHpLabel, 'setColor');
      for (let f = 0; f < 60; f += 1) {
        shieldedExposed.telegraphTicksLeft = Math.max(1, 38 - (f % 20));
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(setTextSpy, 'zero 60Hz setText churn during exposed barrage').toHaveBeenCalledTimes(0);
      expect(setColorSpy, 'zero 60Hz setColor churn during exposed barrage').toHaveBeenCalledTimes(0);
      setTextSpy.mockRestore();
      setColorSpy.mockRestore();

      // Clean revert when hardness restores or telegraph clears (zero residue)
      shieldedExposed.hardness = 0.38;
      renderBar(20, shieldedExposed, 1);
      expect(internals.lastBossBarTelegraphTagCode).toBe(2);
      expect(s.bossBarHpLabel.text).toContain('[可反噬盾]');
      expect(s.bossBarHpLabel.text).not.toContain('[核露·反噬]');

      shieldedExposed.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
      shieldedExposed.telegraphKind = null;
      shieldedExposed.telegraphTicksLeft = 0;
      renderBar(20, shieldedExposed, 1);
      expect(internals.lastBossBarTelegraphTagCode).toBe(0);
      expect(s.bossBarHpLabel.text).not.toContain('[核露');

      // T10 Veilcaster parity: retains [可反噬盾] (2) / [齐射可断] (3) unchanged even if hardness <= 0.12
      const veil = makeVeilcasterAsher({
        id: 7302,
        formIndex: 2,
        hp: 950,
        maxHp: 950,
        shield: 95,
        maxShield: 95,
        hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 57,
      });
      renderBar(10, veil, 1);
      expect(internals.lastBossBarTelegraphTagCode).toBe(2);
      expect(s.bossBarHpLabel.text).toContain('[可反噬盾]');
      veil.shield = 0;
      renderBar(10, veil, 1);
      expect(internals.lastBossBarTelegraphTagCode).toBe(3);
      expect(s.bossBarHpLabel.text).toContain('[齐射可断]');
    });

    it('3. spawns & renders charge_interrupt knockback recoil afterimage (twin dark-backed skid rails + 2 echo arcs, WCAG >= 3.0:1, 8-tier monotonic, strict bossHudClip, 220ms expiry, zero residue on reset/death/phase-change & fixed 4-slot pool)', () => {
      // 3A. Pure helper contracts: ease-out fade, 8-tier monotonicity, echo Y interpolation, non-finite sanitization
      expect(computeBossInterruptRecoilEchoY(420, 315, 0.18)).toBeCloseTo(420 + (315 - 420) * 0.18, 5);
      expect(computeBossInterruptRecoilEchoY(420, 315, 0.52)).toBeCloseTo(420 + (315 - 420) * 0.52, 5);
      expect(computeBossInterruptRecoilEchoY(Number.NaN, 300, 0.5)).toBe(300);
      expect(computeBossInterruptRecoilTrailAlpha(220, 220, true, 1)).toBe(0);
      expect(computeBossInterruptRecoilTrailAlpha(250, 220, true, 1)).toBe(0);
      expect(computeBossInterruptRecoilTrailAlpha(Number.NaN, 220, true, 1)).toBe(0);
      expect(computeBossInterruptRecoilTrailAlpha(0, 220, false, 0)).toBeCloseTo(0.78, 5);
      expect(computeBossInterruptRecoilTrailAlpha(0, 220, true, 1)).toBeCloseTo(0.94, 5);
      expect(computeBossInterruptRecoilTrailAlpha(110, 220, true, 1)).toBeCloseTo(0.94 * 0.25, 5);

      type RecoilSlot = {
        active: boolean;
        bossId: number;
        x: number;
        fromY: number;
        toY: number;
        radius: number;
        accentHex: number;
        elapsedMs: number;
        durationMs: number;
      };
      type RecoilInternals = {
        bossInterruptRecoilTrails: RecoilSlot[];
        capturePreStepAsherSnapshots: () => void;
        bossLawBadgeVisible: boolean;
        bossBarBoundsApplied: boolean;
        startNewRun: () => void;
        drawBossInterruptRecoilTrails: (
          g: unknown,
          flashVisible: boolean,
          flashIntensity: number,
          assumeBossBar?: boolean,
        ) => void;
      };

      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as RecoilInternals;
      expect(internals.bossInterruptRecoilTrails.length, 'fixed pre-allocated 4-slot pool').toBe(
        BOSS_INTERRUPT_RECOIL_POOL_SIZE,
      );

      // 3B. Pushback < 12 does NOT spawn; pushback >= 12 (T15 105u & T20 P3 85u) DOES spawn
      const bfNoPush = makeBreachfangAsher({ id: 7310, formIndex: 1, x: 270, y: 380, chargeInterruptPushbackPx: 0 });
      s.sim.ashers = [bfNoPush];
      internals.capturePreStepAsherSnapshots();
      bfNoPush.y = 370; // 10px < 12
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 100,
          targetId: bfNoPush.id,
          kind: bfNoPush.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfNoPush.x,
          y: bfNoPush.y,
          value: 100,
        },
      ]);
      expect(
        internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length,
        'pushback 10px < 12 must NOT spawn recoil afterimage',
      ).toBe(0);

      // T15 Breachfang 105u pushback spawns amber trail
      const bfPush = makeBreachfangAsher({ id: 7311, formIndex: 1, x: 270, y: 460, chargeInterruptPushbackPx: 105 });
      s.sim.ashers = [bfPush];
      internals.capturePreStepAsherSnapshots();
      bfPush.y = 355; // 105px pushback
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 120,
          targetId: bfPush.id,
          kind: bfPush.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfPush.x,
          y: bfPush.y,
          value: 120,
        },
      ]);
      const activeBf = internals.bossInterruptRecoilTrails.filter((sl) => sl.active);
      expect(activeBf.length, 'T15 105px pushback spawns 1 recoil trail').toBe(1);
      expect(activeBf[0]!.bossId).toBe(bfPush.id);
      expect(activeBf[0]!.fromY).toBeCloseTo(460, 4);
      expect(activeBf[0]!.toY).toBeCloseTo(355, 4);
      expect(activeBf[0]!.durationMs).toBe(BOSS_INTERRUPT_RECOIL_DURATION_MS);

      // T20 Ashencrown P3 85u pushback spawns trail cleanly as well
      const crownPush = makeAshencrownAsher({ id: 7312, formIndex: 3, x: 270, y: 485, chargeInterruptPushbackPx: 85 });
      s.sim.ashers = [bfPush, crownPush];
      internals.capturePreStepAsherSnapshots();
      crownPush.y = 400; // 85px pushback
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 125,
          targetId: crownPush.id,
          kind: crownPush.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: crownPush.x,
          y: crownPush.y,
          value: 180,
          backfireShieldDamage: 216, // cyan shield-backfire variant
        },
      ]);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length).toBe(2);

      // 3C. Rendering: twin dark-backed skid rails + 2 echo half-arcs, WCAG >= 3.0:1 across road surfaces, 8-tier strict monotonicity, 0 strokePath/strokeRect/fillCircle
      const roadSurfaces = [0x25282f, 0x333845, 0x4e5460, 0xbc8025] as const;
      for (const variant of [
        { label: 'amber recoil', keepBossId: bfPush.id, expectCyan: false },
        { label: 'cyan backfire recoil', keepBossId: crownPush.id, expectCyan: true },
      ]) {
        // Isolate one slot at a time for crisp per-variant WCAG & monotonicity audit
        for (const sl of internals.bossInterruptRecoilTrails) {
          sl.active = sl.bossId === variant.keepBossId;
          sl.elapsedMs = 0;
        }
        let prevRailLum = -1;
        let prevEcho0Lum = -1;
        for (const fi of FLASH_8_TIERS) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
          s.worldGfx.clear();
          internals.drawBossInterruptRecoilTrails(s.worldGfx, fi > 0, fi, true);
          expect(s.worldGfx.strokePathCount, `${variant.label} fi=${fi}: 0 strokePath`).toBe(0);
          expect(s.worldGfx.strokeRectCount, `${variant.label} fi=${fi}: 0 strokeRect`).toBe(0);
          expect((s.worldGfx as unknown as { fillCircle?: unknown }).fillCircle).toBeUndefined();

          // 2 rails (4 tris) + 2 12-seg echo arcs (48 tris) = 52 dark backing tris + 52 foreground accent tris = 104 tris
          const darkTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0d1015);
          const fgTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color !== 0x0d1015);
          expect(darkTris.length, `${variant.label} fi=${fi}: 52 dark backing tris`).toBe(52);
          expect(fgTris.length, `${variant.label} fi=${fi}: 52 foreground accent tris`).toBe(52);

          // First 4 fg tris are twin skid rails (full alpha), next 24 are echo0 (0.88x alpha), last 24 are echo1 (1.0x alpha)
          const railSample = fgTris[0]!;
          const echo0Sample = fgTris[4]!;
          const echo0Back = darkTris[4]!;
          if (fi === 0) {
            expect(railSample.color).toBe(variant.expectCyan ? 0x5cc2e2 : 0xd99226);
          } else if (fi === 1) {
            expect(railSample.color).toBe(variant.expectCyan ? 0xbae6fd : 0xfef08a);
          }

          for (const road of roadSurfaces) {
            const railBacked = blendOverBg(0x0d1015, 0.85, road);
            const echo0Backed = blendOverBg(0x0d1015, echo0Back.alpha, road);
            expect(
              blendedContrastRatio(railSample.color, railSample.alpha, railBacked),
              `${variant.label} fi=${fi}: rail CR >= 3.0:1 over backed 0x${road.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              blendedContrastRatio(echo0Sample.color, echo0Sample.alpha, echo0Backed),
              `${variant.label} fi=${fi}: echo0 CR >= 3.0:1 over backed 0x${road.toString(16)}`,
            ).toBeGreaterThanOrEqual(3.0);
          }

          const backedStripe = blendOverBg(0x0d1015, 0.85, 0xbc8025);
          const echo0BackedStripe = blendOverBg(0x0d1015, echo0Back.alpha, 0xbc8025);
          const railLum = relativeLuminance(blendOverBg(railSample.color, railSample.alpha, backedStripe));
          const echo0Lum = relativeLuminance(blendOverBg(echo0Sample.color, echo0Sample.alpha, echo0BackedStripe));
          expect(railLum, `${variant.label} fi=${fi}: rail strictly monotonic`).toBeGreaterThan(prevRailLum);
          expect(echo0Lum, `${variant.label} fi=${fi}: echo0 strictly monotonic`).toBeGreaterThan(prevEcho0Lum);
          prevRailLum = railLum;
          prevEcho0Lum = echo0Lum;
        }
      }

      // 3D. Strict bossHudClip bounds even at extreme guardrails, high Boss under Law Badge, and near defense wall
      internals.bossLawBadgeVisible = true;
      internals.bossBarBoundsApplied = true;
      for (const edge of [
        { label: 'high under Law Badge', x: 270, fromY: 205, toY: 100 },
        { label: 'left guardrail', x: 54, fromY: 460, toY: 355 },
        { label: 'right guardrail', x: 486, fromY: 460, toY: 355 },
        { label: 'near defense wall', x: 270, fromY: 810, toY: 705 },
      ]) {
        for (const sl of internals.bossInterruptRecoilTrails) sl.active = false;
        const sl0 = internals.bossInterruptRecoilTrails[0]!;
        sl0.active = true;
        sl0.bossId = 7399;
        sl0.x = edge.x;
        sl0.fromY = edge.fromY;
        sl0.toY = edge.toY;
        sl0.radius = 52;
        sl0.accentHex = 0xfbbf24;
        sl0.elapsedMs = 0;
        sl0.durationMs = BOSS_INTERRUPT_RECOIL_DURATION_MS;

        s.worldGfx.clear();
        internals.drawBossInterruptRecoilTrails(s.worldGfx, true, 1, true);
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(s.worldGfx.strokeRectCount).toBe(0);
        expect(s.worldGfx.ops.length, `${edge.label}: emits clipped recoil tris`).toBeGreaterThan(0);
        for (const op of s.worldGfx.ops) {
          expect(op.op).toBe('tri');
          for (const vx of [op.x!, op.x1!, op.x2!]) {
            expect(vx, `${edge.label}: x=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(vx, `${edge.label}: x=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
          for (const vy of [op.y!, op.y1!, op.y2!]) {
            expect(vy, `${edge.label}: y=${vy} >= 131 under Law Badge`).toBeGreaterThanOrEqual(131 - 1e-4);
            expect(vy, `${edge.label}: y=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        }
      }

      // 3E. Clean 220ms expiry via updateVisualEffects
      s.updateVisualEffects(110, 110, 1);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length).toBe(1);
      s.updateVisualEffects(110, 110, 1);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length, 'expires cleanly at 220ms').toBe(0);
      s.worldGfx.clear();
      internals.drawBossInterruptRecoilTrails(s.worldGfx, true, 1, true);
      expect(s.worldGfx.ops.length, 'expired trail emits 0 ops').toBe(0);

      // 3F. Immediate zero-residue cleanup on Boss death (targeted by bossId), phase change, battle reset, and fixed 4-slot GC cap
      const spawnPush = (boss: Asher, fromY: number, toY: number, tick: number) => {
        boss.y = fromY;
        s.sim.ashers = [boss];
        internals.capturePreStepAsherSnapshots();
        boss.y = toY;
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick,
            targetId: boss.id,
            kind: boss.kind,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: boss.x,
            y: toY,
            value: 100,
          },
        ]);
      };

      const bossA = makeBreachfangAsher({ id: 7321, formIndex: 1, x: 240, y: 450 });
      const bossB = makeAshencrownAsher({ id: 7322, formIndex: 3, x: 300, y: 450 });
      spawnPush(bossA, 450, 350, 200);
      spawnPush(bossB, 460, 375, 205);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length).toBe(2);

      // Boss A dies -> ONLY Boss A's slot clears; Boss B stays active
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 210,
          targetId: bossA.id,
          kind: bossA.kind,
          x: bossA.x,
          y: bossA.y,
          radius: bossA.radius,
          angle: -Math.PI / 2,
          overkillDamage: 20,
          isBoss: true,
          isSplit: false,
          isCrit: false,
          reward: 130,
        },
      ]);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).map((sl) => sl.bossId)).toEqual([bossB.id]);

      // Boss B phase changes -> Boss B's slot clears immediately
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 215,
          targetId: bossB.id,
          kind: bossB.kind,
          name: bossB.name,
          fromForm: 2,
          toForm: 3,
          phaseName: '三律·红线死斗',
          shieldGranted: 864,
        },
      ]);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length).toBe(0);

      // Fixed 4-slot zero-GC pool cap across 10 rapid pushback spawns + clean battle reset
      const initialSlotRefs = internals.bossInterruptRecoilTrails.slice();
      for (let i = 0; i < 10; i += 1) {
        const b = makeBreachfangAsher({ id: 7330 + i, formIndex: 1, x: 270, y: 460 });
        spawnPush(b, 460, 355, 300 + i);
        s.updateVisualEffects(10, 10, 1);
      }
      expect(internals.bossInterruptRecoilTrails.length, 'pool never grows past 4 slots').toBe(4);
      for (let i = 0; i < 4; i += 1) {
        expect(internals.bossInterruptRecoilTrails[i], `slot ${i} reused in-place (zero GC)`).toBe(initialSlotRefs[i]);
      }
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length).toBe(4);

      internals.startNewRun();
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length, 'startNewRun clears all recoil trails').toBe(0);

      // Same-tick charge_interrupt + kill / boss_phase_change (in BOTH event orders) leaves zero residue, and run_end clears active trails
      const sameTickBoss = makeBreachfangAsher({ id: 7350, formIndex: 1, x: 270, y: 460 });
      for (const order of ['interruptFirst', 'phaseFirst'] as const) {
        sameTickBoss.y = 460;
        s.sim.ashers = [sameTickBoss];
        internals.capturePreStepAsherSnapshots();
        sameTickBoss.y = 355;
        const interruptEv: SimEvent = {
          type: 'boss_ability',
          tick: 400,
          targetId: sameTickBoss.id,
          kind: sameTickBoss.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: sameTickBoss.x,
          y: 355,
          value: 120,
        };
        const phaseEv: SimEvent = {
          type: 'boss_phase_change',
          tick: 400,
          targetId: sameTickBoss.id,
          kind: sameTickBoss.kind,
          name: sameTickBoss.name,
          fromForm: 1,
          toForm: 2,
          phaseName: '烈焰倾泻',
          shieldGranted: 210,
        };
        s.consumeSimEvents(order === 'interruptFirst' ? [interruptEv, phaseEv] : [phaseEv, interruptEv]);
        expect(
          internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length,
          `same-tick ${order}: zero recoil trail residue`,
        ).toBe(0);
      }

      spawnPush(sameTickBoss, 460, 355, 420);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length).toBe(1);
      // End-to-end renderWorld(1) Pass 2.75 emits the recoil trail on worldGfx with 0 strokePath/strokeRect and rescales live on [B] Flash toggle
      s.sim.phase = 'combat';
      s.sim.ashers = [sameTickBoss];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.strokeRectCount).toBe(0);
      expect(
        s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xd99226 && Math.abs(o.alpha - 0.78) < 1e-4).length,
        'renderWorld Pass 2.75 renders Flash-OFF amber recoil trail live',
      ).toBeGreaterThanOrEqual(28);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(
        s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0xfef08a && Math.abs(o.alpha - 0.94) < 1e-4).length,
        'renderWorld Pass 2.75 rescales same trail live to Flash-ON 100% on [B] toggle',
      ).toBeGreaterThanOrEqual(28);

      s.consumeSimEvents([
        { type: 'run_end', tick: 425, outcome: 'victory', finalTide: 20, kills: 300, score: 9000 },
      ]);
      expect(internals.bossInterruptRecoilTrails.filter((sl) => sl.active).length, 'run_end clears recoil trails').toBe(0);
    });

    it('4. [R63-D6a · P2] suppresses redundant Law-3 inner redline bars ([58..61] & [479..482]) while lawTelegraph.active is true, while preserving them when lawTelegraph.active is false', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.bannerTimerMs = 0;
      s.bannerLabel.setVisible(false);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const crownP3 = makeAshencrownAsher({
        id: 7340,
        formIndex: 3,
        hp: 1800,
        maxHp: 7200,
        y: 260,
        entranceComplete: true,
      });
      s.sim.ashers = [crownP3];
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.82;
      s.sim.turret.inRedlineZone = true;

      // Helper to find the Law-3 inner redline bars drawn at (lawX+6, lawY+3, 3, lawH-6) = (58, 112, 3, 14) & (479, 112, 3, 14)
      const findLaw3InnerRedlineBars = () =>
        s.hudGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            (o.x === 58 || o.x === 479) &&
            o.y === 112 &&
            o.w === 3 &&
            o.h === 14,
        );

      // Case A: lawTelegraph.active === false -> BOTH inner redline bars MUST render
      s.bossPresentation.update(
        { tide: 20, tideTick: 400, pendingSpawns: [], activeBoss: crownP3, visualTimeMs: 1000 },
        16,
        s.accessibility,
      );
      expect(s.bossPresentation.getState().bar.lawTelegraph.active).toBe(false);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(
        findLaw3InnerRedlineBars().length,
        'lawTelegraph inactive + turret inRedlineZone renders both Law-3 inner redline bars',
      ).toBe(2);

      // Case B: lawTelegraph.active === true (cycle pre-warning) -> BOTH inner redline bars MUST be suppressed
      const mutableBarLawTelegraph = s.bossPresentation.getState().bar.lawTelegraph as {
        active: boolean;
        imminentReason: 'cycle' | 'threshold' | null;
        remainingSec: number | null;
        imminentLawKind: 'thermal_suppression' | 'swarm_tempo_surge' | 'redline_brinkmanship' | null;
      };
      mutableBarLawTelegraph.active = true;
      mutableBarLawTelegraph.imminentReason = 'cycle';
      mutableBarLawTelegraph.remainingSec = 0.6;
      mutableBarLawTelegraph.imminentLawKind = 'thermal_suppression';

      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(
        findLaw3InnerRedlineBars().length,
        '[R63-D6a] lawTelegraph.active suppresses redundant Law-3 inner redline bars at [58..61] & [479..482]',
      ).toBe(0);
      // Confirm the inset lawTelegraph beacon tabs themselves ARE rendered cleanly
      expect(
        s.hudGfx.ops.some(
          (o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 56 && o.y === 110.5 && o.w === 5 && o.h === 17,
        ),
        'left inset lawTelegraph dark-backed beacon renders cleanly',
      ).toBe(true);
      expect(
        s.hudGfx.ops.some(
          (o) => o.op === 'rect' && o.color === 0x0d1015 && o.x === 479 && o.y === 110.5 && o.w === 5 && o.h === 17,
        ),
        'right inset lawTelegraph dark-backed beacon renders cleanly',
      ).toBe(true);
    });
  });

  describe('Commit #74B: R64-D2 Tether Audio Gate, R35 Stagger/Backfire/Chevron/Scan Fixes & T5 Ironspine P3 Counterplay', () => {
    it('1. [@tide-core R64-D2 · P1] suppresses soundEngine.consumeSimEvents forwarding of suppressed shield_tether(value:0) on #14 Aegis breach, wall breach & phase shift while preserving genuine player-kill break audio', () => {
      type AudioGateInternals = {
        capturePreStepAsherSnapshots: () => void;
        soundEngine: { consumeSimEvents: (events: readonly SimEvent[]) => void };
        considerCustomShake: (mag: number, angle: number, durationMs: number) => void;
        showBossCounterplayCallout: (
          text: string,
          x: number,
          y: number,
          colorCss: string,
          durationMs: number,
          kind?: string,
        ) => void;
        suppressedBossAbilityAudioEventsScratch: SimEvent[];
      };

      const makeTetherBreakEv = (boss: Asher, tick: number): SimEvent => ({
        type: 'boss_ability',
        tick,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 0,
      });

      // Case A: #14 Aegis silent breach absorption (no kill, no turret_hit, no boss_phase_change)
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as AudioGateInternals;
        const veil = makeVeilcasterAsher({ id: 7401, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(7402, veil.id, 210, DEFENSE_LINE_Y - 4);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];

        const audioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');

        s.consumeSimEvents([makeTetherBreakEv(veil, 310)]);

        expect(shakeSpy, 'Aegis breach emits 0 visual shake').not.toHaveBeenCalled();
        expect(calloutSpy, 'Aegis breach emits 0 callout').not.toHaveBeenCalled();
        expect(audioSpy).toHaveBeenCalledTimes(1);
        const forwarded = audioSpy.mock.calls[0]![0]!;
        expect(
          forwarded.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
          'Aegis-absorbed breach MUST NOT forward shield_tether(value:0) to soundEngine.consumeSimEvents',
        ).toBe(false);
        expect(internals.suppressedBossAbilityAudioEventsScratch.length).toBe(0);
      }

      // Case B: Tethered escort breaches defense line on same tick as an unrelated crawler kill
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as AudioGateInternals;
        const veil = makeVeilcasterAsher({ id: 7403, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(7404, veil.id, 210, DEFENSE_LINE_Y - 4);
        const crawler: Asher = {
          ...makeTetheredHusk(7405, veil.id, 330, 400),
          kind: 'ash-dragger',
          archetype: 'crawler',
          summonerBossId: undefined,
        };
        s.sim.ashers = [veil, husk, crawler];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];

        const audioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: 320,
            targetId: crawler.id,
            kind: crawler.kind,
            x: crawler.x,
            y: crawler.y,
            radius: crawler.radius,
            angle: -Math.PI / 2,
            overkillDamage: 5,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 5,
          },
          {
            type: 'turret_hit',
            tick: 320,
            targetId: husk.id,
            damage: 14,
            remainingHp: 100,
            sourceX: husk.x,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'breach',
          },
          makeTetherBreakEv(veil, 320),
        ]);

        const forwarded = audioSpy.mock.calls[0]![0]!;
        expect(
          forwarded.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
          'Breached tether escort MUST NOT forward shield_tether audio even with same-tick unrelated kill',
        ).toBe(false);
        expect(
          forwarded.some((e) => e.type === 'kill' && e.targetId === crawler.id),
          'Unrelated kill event still forwards cleanly to soundEngine',
        ).toBe(true);
      }

      // Case C: Genuine player escort-kill break MUST STILL forward shield_tether(value:0) to soundEngine
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as AudioGateInternals;
        const veil = makeVeilcasterAsher({ id: 7406, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(7407, veil.id, 210, 320);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];

        const audioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
        s.consumeSimEvents([
          {
            type: 'kill',
            tick: 330,
            targetId: husk.id,
            kind: husk.kind,
            x: husk.x,
            y: husk.y,
            radius: husk.radius,
            angle: -Math.PI / 2,
            overkillDamage: 4,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 12,
          },
          makeTetherBreakEv(veil, 330),
        ]);

        const forwarded = audioSpy.mock.calls[0]![0]!;
        expect(
          forwarded.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
          'Genuine player-kill tether break MUST still forward shield_tether(value:0) to soundEngine',
        ).toBe(true);
      }
    });

    it('2. [R35-C2-1 · P1] normalizes T10 Veilcaster P1 tether-break stagger against TETHER_BREAK_STAGGER_TICKS (18) while keeping P2/P3 (27t), T5 P3 (45t), T15 (54t/48t) & T20 P3 (51t) exact', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveBossStaggerRatio: (asher: Asher) => number;
      };

      const veilP1 = makeVeilcasterAsher({
        id: 7410,
        formIndex: 1,
        hp: 1000,
        maxHp: 1140,
        shield: 136,
        maxShield: 182,
        activeTetherCount: 0,
        chargeInterruptStaggerTicks: TETHER_BREAK_STAGGER_TICKS,
      });
      expect(
        internals.resolveBossStaggerRatio(veilP1),
        'T10 Veilcaster P1 full tether-break stagger (18t) must start at 1.0 (not 18/27 = 0.6667)',
      ).toBeCloseTo(1, 6);

      // Verify Top Boss HP Bar 3px golden stagger track starts at 100% full width for Veilcaster P1
      s.sim.phase = 'combat';
      s.sim.tide = 10;
      s.sim.ashers = [veilP1];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.bossPresentation.update(
        { tide: 10, tideTick: 300, pendingSpawns: [], activeBoss: veilP1, visualTimeMs: 600 },
        16,
        s.accessibility,
      );
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const staggerBarRect = s.hudGfx.ops.find(
        (o) =>
          o.op === 'rect' &&
          o.color === 0xfbbf24 &&
          o.h === 3 &&
          (o.y ?? 0) >= 88 &&
          (o.y ?? 0) <= 104,
      );
      expect(staggerBarRect, 'Veilcaster P1 draws 3px golden stagger track').toBeDefined();
      expect(staggerBarRect!.w, 'Veilcaster P1 stagger track starts at 100% full bar width').toBeCloseTo(
        s.bossPresentation.getState().bar.width,
        1,
      );

      // Linear mid-drain: 9 / 18 = 0.5
      veilP1.chargeInterruptStaggerTicks = 9;
      expect(internals.resolveBossStaggerRatio(veilP1)).toBeCloseTo(0.5, 6);

      // Non-shieldTether non-phaseCi phases (Veilcaster P2/P3) stay at 27t
      const veilP2 = makeVeilcasterAsher({ id: 7411, formIndex: 2, chargeInterruptStaggerTicks: 27 });
      expect(internals.resolveBossStaggerRatio(veilP2)).toBeCloseTo(1, 6);
      veilP2.chargeInterruptStaggerTicks = 18;
      expect(internals.resolveBossStaggerRatio(veilP2)).toBeCloseTo(18 / 27, 6);

      // T5 Ironspine P3 explicit 0.75s (45t), Breachfang P1/P3 (54t/48t), Ashencrown P3 (51t)
      const ironP3 = makeIronspineAsher({ id: 7412, formIndex: 3, chargeInterruptStaggerTicks: 45 });
      expect(internals.resolveBossStaggerRatio(ironP3)).toBeCloseTo(1, 6);
      ironP3.chargeInterruptStaggerTicks = 22;
      expect(internals.resolveBossStaggerRatio(ironP3)).toBeCloseTo(22 / 45, 6);

      const bfP1 = makeBreachfangAsher({ id: 7413, formIndex: 1, chargeInterruptStaggerTicks: 54 });
      expect(internals.resolveBossStaggerRatio(bfP1)).toBeCloseTo(1, 6);
      const bfP3 = makeBreachfangAsher({ id: 7414, formIndex: 3, chargeInterruptStaggerTicks: 48 });
      expect(internals.resolveBossStaggerRatio(bfP3)).toBeCloseTo(1, 6);
      const crownP3 = makeAshencrownAsher({ id: 7415, formIndex: 3, chargeInterruptStaggerTicks: 51 });
      expect(internals.resolveBossStaggerRatio(crownP3)).toBeCloseTo(1, 6);
    });

    it('3. [R35-C2-2 · P1] plays playShieldBlockClang() and shows 链结反噬! when genuine shield_tether break carries backfireShieldDamage > 0 while preserving 链结全破! without backfire', () => {
      type BackfireInternals = {
        capturePreStepAsherSnapshots: () => void;
        soundEngine: { playShieldBlockClang: () => boolean };
        showBossCounterplayCallout: (
          text: string,
          x: number,
          y: number,
          colorCss: string,
          durationMs: number,
          kind?: string,
        ) => void;
      };

      const runTetherBreak = (backfireShieldDamage: number | undefined, isAegisBreach = false) => {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as BackfireInternals;
        const veil = makeVeilcasterAsher({ id: 7420, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        const husk = makeTetheredHusk(7421, veil.id, 210, isAegisBreach ? DEFENSE_LINE_Y - 4 : 320);
        s.sim.ashers = [veil, husk];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];

        const clangSpy = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');
        const evs: SimEvent[] = [];
        if (!isAegisBreach) {
          evs.push({
            type: 'kill',
            tick: 350,
            targetId: husk.id,
            kind: husk.kind,
            x: husk.x,
            y: husk.y,
            radius: husk.radius,
            angle: -Math.PI / 2,
            overkillDamage: 4,
            isCrit: false,
            isBoss: false,
            isSplit: false,
            reward: 12,
          });
        }
        evs.push({
          type: 'boss_ability',
          tick: 350,
          targetId: veil.id,
          kind: veil.kind,
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: veil.x,
          y: veil.y,
          value: 0,
          ...(backfireShieldDamage !== undefined ? { backfireShieldDamage } : {}),
        });
        s.consumeSimEvents(evs);
        return { clangSpy, calloutSpy, veil };
      };

      // Backfire > 0 -> playShieldBlockClang() + '链结反噬!'
      const withBackfire = runTetherBreak(162);
      expect(withBackfire.clangSpy, 'shield_tether backfire plays shield clang SFX').toHaveBeenCalledTimes(1);
      expect(withBackfire.calloutSpy).toHaveBeenCalledWith(
        '链结反噬!',
        withBackfire.veil.x,
        withBackfire.veil.y,
        '#7dd3fc',
        860,
        'tether',
      );

      // Backfire === 0 & omitted -> no clang + canonical '链结全破!'
      for (const bfVal of [0, undefined] as const) {
        const plain = runTetherBreak(bfVal);
        expect(plain.clangSpy, `backfire=${bfVal} must NOT play shield clang`).not.toHaveBeenCalled();
        expect(plain.calloutSpy).toHaveBeenCalledWith(
          '链结全破!',
          plain.veil.x,
          plain.veil.y,
          '#7dd3fc',
          860,
          'tether',
        );
      }

      // Suppressed Aegis breach even if event carries backfireShieldDamage -> 0 clang & 0 callout
      const suppressed = runTetherBreak(162, true);
      expect(suppressed.clangSpy).not.toHaveBeenCalled();
      expect(suppressed.calloutSpy).not.toHaveBeenCalled();
    });

    it('4. [R35-C3-1 · P1] clamps Pass-3 lunge_surge chevrons strictly inside terminusFrontY - 4 on T15 P1/P3 & T20 P3 and widens T20 P3 Pass-1 terminus end-posts cleanly outside interruptArcR', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const cx = 270;
      const cy = 280;

      const extractLungeChevTris = (boss: Asher, ops: DrawRecord[]) => {
        const r = computeBossVisualRadius(boss.radius);
        const teleProgress = Math.max(
          0,
          Math.min(1, 1 - (boss.telegraphTicksLeft ?? 0) / Math.max(1, boss.telegraphTotalTicks ?? 1)),
        );
        const ct = 0.35 + teleProgress * 0.65;
        const cR = Math.round(0xfb + (0xf8 - 0xfb) * ct);
        const cG = Math.round(0x92 + (0x71 - 0x92) * ct);
        const cB = Math.round(0x3c + (0x71 - 0x3c) * ct);
        const expectedChargeColor = (cR << 16) | (cG << 8) | cB;
        return ops.filter((o) => {
          if (o.op !== 'tri' || o.color !== expectedChargeColor) return false;
          const minY = Math.min(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0);
          return minY > cy + r + 16;
        });
      };

      // 4A. Real T15 Breachfang P1 (r=49, speed=28 -> rush=55.44) & P3 (r=49, speed=36 -> rush=72.90)
      const bfCases = [
        { label: 'T15 Breachfang P1', formIndex: 1 as const, speed: 28, mult: 2.2, dur: 0.9, troughW: 6.5 },
        { label: 'T15 Breachfang P3', formIndex: 3 as const, speed: 36, mult: 2.25, dur: 0.9, troughW: 8.5 },
      ];
      for (const tc of bfCases) {
        const boss = makeBreachfangAsher({
          id: 7430 + tc.formIndex,
          formIndex: tc.formIndex,
          x: cx,
          y: cy,
          radius: 49,
          speed: tc.speed,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
        });
        const r = computeBossVisualRadius(boss.radius);
        const interruptArcR = Math.max(r + 24, Math.ceil(r * 1.48 + 7));
        const arcOuterMaxY = cy + interruptArcR + tc.troughW * 0.5 + 1.6;
        const terminusFrontY =
          computeBossLungeTerminusY(cy, boss.radius, tc.speed, tc.mult, tc.dur, DEFENSE_LINE_Y) + r;

        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, boss, cx, cy, 1, 'elite', true);
        const chevTris = extractLungeChevTris(boss, s.worldGfx.ops);
        expect(chevTris.length, `${tc.label} emits >= 1 clamped chevron`).toBeGreaterThanOrEqual(4);
        for (const tri of chevTris) {
          const minY = Math.min(tri.y!, tri.y1!, tri.y2!);
          const maxY = Math.max(tri.y!, tri.y1!, tri.y2!);
          expect(minY, `${tc.label} chevron clears Charge-Interrupt Arc outer rim`).toBeGreaterThan(arcOuterMaxY);
          expect(maxY, `${tc.label} chevron has ZERO vertices past terminusFrontY - 4`).toBeLessThanOrEqual(
            terminusFrontY - 4 + 1e-4,
          );
        }
      }

      // 4B. Real T5 Ironspine P3 (r=44, speed=48 -> rush=116.16): all 3 chevrons fit cleanly <= terminusFrontY - 4
      const ironP3 = makeIronspineAsher({
        id: 7435,
        formIndex: 3,
        x: cx,
        y: cy,
        radius: 44,
        speed: 48,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      const ironTerminusFrontY =
        computeBossLungeTerminusY(cy, 44, 48, 2.2, 1.1, DEFENSE_LINE_Y) + 44;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ironP3, cx, cy, 1, 'elite', true);
      const ironChevs = extractLungeChevTris(ironP3, s.worldGfx.ops);
      expect(ironChevs.length, 'Real T5 Ironspine P3 keeps all 3 chevrons (12 tris)').toBe(12);
      for (const tri of ironChevs) {
        expect(Math.max(tri.y!, tri.y1!, tri.y2!)).toBeLessThanOrEqual(ironTerminusFrontY - 4 + 1e-4);
      }

      // 4C. Real T20 Ashencrown P3 (r=51, speed=14 -> rush=30.8, terminusFrontY=cy+81.8, interruptArcR=75):
      //     Pass-3 emits ZERO chevrons punching past terminusFrontY;
      //     Pass-1 widens terminus bar & BOTH end-posts strictly outside [cx - 75, cx + 75] while staying in [52, 488]!
      const crownP3 = makeAshencrownAsher({
        id: 7436,
        formIndex: 3,
        x: cx,
        y: cy,
        radius: 51,
        speed: 14,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      const crownArcR = 51 + 24;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, crownP3, cx, cy, 1, 'elite', true);
      const crownChevs = extractLungeChevTris(crownP3, s.worldGfx.ops);
      expect(crownChevs.length, 'Real T20 Ashencrown P3 short rush emits 0 chevrons past terminus bar').toBe(0);

      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, crownP3, cx, cy, true);
      const postBacks = s.worldGfx.ops.filter(
        (o) =>
          o.op === 'rect' &&
          o.color === 0x0d1015 &&
          Math.abs(o.alpha - 0.85) < 1e-4 &&
          (o.w ?? 0) >= 4.5 &&
          (o.w ?? 0) <= 6.5 &&
          (o.h ?? 0) >= 9.5 &&
          (o.h ?? 0) <= 14.5,
      );
      expect(postBacks.length, 'T20 Ashencrown P3 draws left & right dark end-post backings').toBe(2);
      const leftPost = postBacks.reduce((a, b) => ((a.x ?? 0) < (b.x ?? 0) ? a : b));
      const rightPost = postBacks.reduce((a, b) => ((a.x ?? 0) > (b.x ?? 0) ? a : b));
      expect(
        (leftPost.x ?? 0) + (leftPost.w ?? 0),
        'T20 P3 left end-post clears cx - interruptArcR',
      ).toBeLessThanOrEqual(cx - crownArcR);
      expect(
        rightPost.x ?? 0,
        'T20 P3 right end-post clears cx + interruptArcR',
      ).toBeGreaterThanOrEqual(cx + crownArcR);

      // Extreme left & right flanks stay clamped inside [ROAD_LEFT + 2, ROAD_RIGHT - 2]
      for (const fx of [70, 470] as const) {
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, crownP3, fx, cy, true);
        for (const rc of s.worldGfx.ops.filter((o) => o.op === 'rect')) {
          expect(rc.x ?? 0, `T20 P3 x=${fx} rect left >= roadLeft+2`).toBeGreaterThanOrEqual(ROAD_LEFT + 2 - 1e-4);
          expect((rc.x ?? 0) + (rc.w ?? 0), `T20 P3 x=${fx} rect right <= roadRight-2`).toBeLessThanOrEqual(
            ROAD_RIGHT - 2 + 1e-4,
          );
        }
      }
    });

    it('5. [R35-C4-2 · P2] eliminates redundant 200-asher full scans in Pass-1 tether beams and overheat reticle Boss dodge during renderWorld while keeping isolated drawBossGroundLayer intact', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 10;
      s.sim.turret.overheated = true;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.aimX = 270;
      s.aimY = 300;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const boss = makeVeilcasterAsher({
        id: 7440,
        formIndex: 1,
        x: 270,
        y: 260,
        radius: 46,
        shieldTetherMaxLinks: 2,
        activeTetherCount: 2,
      });
      const crawlers: Asher[] = Array.from({ length: 197 }, (_, idx) => ({
        ...makeTetheredHusk(7450 + idx, boss.id, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      // Put both tethered escorts at the VERY END (indices 198, 199) so a naive full scan hits all 200 elements!
      const e1 = makeTetheredHusk(7701, boss.id, 150, 320);
      const e2 = makeTetheredHusk(7702, boss.id, 390, 320);
      const rawAshers: Asher[] = [boss, ...crawlers, e1, e2];
      expect(rawAshers.length).toBe(200);

      let indexReads = 0;
      const trackedAshers = new Proxy(rawAshers, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            indexReads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      s.sim.ashers = trackedAshers;

      // Warm asherByIdIndex on frame 1 so steady-frame scan count isolates renderWorld loops
      s.renderWorld(1);

      // Measure Pass-1 drawBossGroundLayer sim.ashers index reads directly during renderWorld
      let groundLayerReads = 0;
      const origDrawGround = (
        s as unknown as {
          drawBossGroundLayer: (...args: unknown[]) => void;
        }
      ).drawBossGroundLayer.bind(s);
      const groundSpy = vi
        .spyOn(
          s as unknown as { drawBossGroundLayer: (...args: unknown[]) => void },
          'drawBossGroundLayer',
        )
        .mockImplementation((...args: unknown[]) => {
          const before = indexReads;
          origDrawGround(...args);
          groundLayerReads += indexReads - before;
        });

      // Frame A: overheated = true
      s.sim.turret.overheated = true;
      indexReads = 0;
      groundLayerReads = 0;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const readsOverheated = indexReads;
      const groundReadsOverheated = groundLayerReads;

      // Verify both tether beams still rendered (2 beams * 2 tris = 4 dark rail tris 0x0b1622)
      const beamRails = s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622);
      expect(beamRails.length, 'Both Veilcaster tether beams render from Pass-0 scratch').toBe(4);
      // Verify overheat reticle Boss-hull dodge still active and clear of Boss center (y=260, visR=46)
      const reticleLabel = (
        s as unknown as { overheatReticleLabel: { visible: boolean; y: number } }
      ).overheatReticleLabel;
      expect(reticleLabel.visible).toBe(true);
      expect(Math.abs(reticleLabel.y - 260)).toBeGreaterThanOrEqual(46 + 16);

      // Frame B: overheated = false (delta vs overheated=true MUST be 0, proving overheat reticle reads activeBossScratch instead of scanning 200 ashers!)
      s.sim.turret.overheated = false;
      indexReads = 0;
      groundLayerReads = 0;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const readsNormal = indexReads;
      groundSpy.mockRestore();

      expect(
        groundReadsOverheated,
        'Pass-1 drawBossGroundLayer during renderWorld must incur ZERO sim.ashers scans (uses Pass-0 summonedEscortScratch)',
      ).toBe(0);
      expect(
        readsOverheated,
        'Overheated renderWorld must incur ZERO extra sim.ashers scans vs non-overheated (reads activeBossScratch instead of scanning 200 ashers)',
      ).toBeLessThanOrEqual(readsNormal);
      expect(
        readsOverheated,
        'Total renderWorld steady-frame sim.ashers index reads drop by >= 400 (<= 1015 vs old 1407)',
      ).toBeLessThanOrEqual(1015);

      // Direct isolated drawBossGroundLayer call (without renderWorld Pass 0) still draws both beams via fallback
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, boss, boss.x, boss.y, true);
      expect(
        s.worldGfx.ops.filter((o) => o.op === 'tri' && o.color === 0x0b1622).length,
        'Isolated drawBossGroundLayer fallback still draws both tether beams',
      ).toBe(4);
    });
  });

  describe('Commit #75B: R36-C2-2/C3-1/C4-1/C5-1 & @tide-core R65-D4 Scene Closure', () => {
    it('1. [R36-C2-2 · P1] trusts authoritative ev.counterplayBreak in O(1) on shield_tether(value:0), suppressing false VFX/callout/audio on same-tick kill(E1)+phase_change or kill(E1)+E2 breach while celebrating counterplayBreak:true', () => {
      type TetherInternals = {
        capturePreStepAsherSnapshots: () => void;
        soundEngine: { consumeSimEvents: (events: readonly SimEvent[]) => void; playShieldBlockClang: () => void };
        considerCustomShake: (mag: number, angle: number, durationMs: number) => void;
        spawnImpactRing: (...args: unknown[]) => void;
        spawnParticle: (...args: unknown[]) => void;
        showBossCounterplayCallout: (...args: unknown[]) => void;
        suppressedBossAbilityAudioEventsScratch: SimEvent[];
      };

      const makeKillEv = (escort: Asher, tick: number): SimEvent => ({
        type: 'kill',
        tick,
        targetId: escort.id,
        kind: escort.kind,
        x: escort.x,
        y: escort.y,
        radius: escort.radius,
        angle: -Math.PI / 2,
        overkillDamage: 8,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      });

      // Case A: Same-tick kill(E1) + boss_phase_change (auto-unlink E2) + shield_tether(value:0, counterplayBreak:false)
      // MUST suppress 100% of shake, 98px cyan ring, shards, callout, AND soundEngine forwarding!
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 7501, formIndex: 1, x: 270, y: 260, activeTetherCount: 2 });
        const e1 = makeTetheredHusk(7502, veil.id, 180, 320);
        const e2 = makeTetheredHusk(7503, veil.id, 360, 320);
        s.sim.ashers = [veil, e1, e2];
        internals.capturePreStepAsherSnapshots();
        veil.formIndex = 2;
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];

        const audioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const ringSpy = vi.spyOn(internals, 'spawnImpactRing');
        const particleSpy = vi.spyOn(internals, 'spawnParticle');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');

        s.consumeSimEvents([
          makeKillEv(e1, 410),
          {
            type: 'boss_phase_change',
            tick: 410,
            targetId: veil.id,
            kind: veil.kind,
            name: '帷幕织者',
            fromForm: 1,
            toForm: 2,
            phaseName: '二阶',
            shieldGranted: 120,
          },
          {
            type: 'boss_ability',
            tick: 410,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 0,
            counterplayBreak: false,
          },
        ]);

        expect(
          shakeSpy.mock.calls.filter((c) => c[0] === 2.6 && c[2] === 130).length,
          'Case A: 0 tether-shatter shake',
        ).toBe(0);
        expect(
          ringSpy.mock.calls.filter((c) => c[2] === 26 && c[3] === 98).length,
          'Case A: 0 98px cyan shatter rings',
        ).toBe(0);
        expect(
          particleSpy.mock.calls.filter((c) => c[7] === 'shard' && (c[5] === 0x7dd3fc || c[5] === 0x38bdf8 || c[5] === 0x5ea3cc)).length,
          'Case A: 0 cyan tether shards',
        ).toBe(0);
        expect(calloutSpy, 'Case A: 0 tether break callout').not.toHaveBeenCalled();
        const forwarded = audioSpy.mock.calls[0]![0]!;
        expect(
          forwarded.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
          'Case A: suppressed shield_tether(counterplayBreak:false) MUST NOT reach soundEngine',
        ).toBe(false);
      }

      // Case B: Same-tick kill(E1) + E2 wall breach + shield_tether(value:0, counterplayBreak:false)
      // MUST suppress 100% of tether shatter VFX, callout, AND soundEngine forwarding!
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 7504, formIndex: 1, x: 270, y: 260, activeTetherCount: 2 });
        const e1 = makeTetheredHusk(7505, veil.id, 180, 320);
        const e2 = makeTetheredHusk(7506, veil.id, 360, DEFENSE_LINE_Y - 4);
        s.sim.ashers = [veil, e1, e2];
        internals.capturePreStepAsherSnapshots();
        veil.activeTetherCount = 0;
        s.sim.ashers = [veil];

        const audioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const ringSpy = vi.spyOn(internals, 'spawnImpactRing');
        const particleSpy = vi.spyOn(internals, 'spawnParticle');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');

        s.consumeSimEvents([
          makeKillEv(e1, 420),
          {
            type: 'turret_hit',
            tick: 420,
            targetId: e2.id,
            damage: 14,
            remainingHp: 100,
            sourceX: e2.x,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'breach',
          },
          {
            type: 'boss_ability',
            tick: 420,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 0,
            counterplayBreak: false,
          },
        ]);

        expect(shakeSpy.mock.calls.filter((c) => c[0] === 2.6 && c[2] === 130).length, 'Case B: 0 tether-shatter shake').toBe(0);
        expect(ringSpy.mock.calls.filter((c) => c[2] === 26 && c[3] === 98).length, 'Case B: 0 98px cyan shatter rings').toBe(0);
        expect(
          particleSpy.mock.calls.filter(
            (c) =>
              c[0] === veil.x &&
              c[1] === veil.y &&
              c[7] === 'shard' &&
              (c[5] === 0x7dd3fc || c[5] === 0x38bdf8 || c[5] === 0x5ea3cc),
          ).length,
          'Case B: 0 Boss full-break cyan tether shards at Boss origin',
        ).toBe(0);
        expect(calloutSpy, 'Case B: 0 tether break callout').not.toHaveBeenCalled();
        const forwarded = audioSpy.mock.calls[0]![0]!;
        expect(
          forwarded.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
          'Case B: suppressed shield_tether(counterplayBreak:false) MUST NOT reach soundEngine',
        ).toBe(false);
      }

      // Case C: Authoritative counterplayBreak:true triggers full celebration VFX, callout & audio in O(1) even with boss_phase_change in batch
      {
        const s = attachSceneMocks(new AshtideScene(), true);
        const internals = s as unknown as TetherInternals;
        const veil = makeVeilcasterAsher({ id: 7507, formIndex: 1, x: 270, y: 260, activeTetherCount: 1 });
        s.sim.ashers = [veil];

        const audioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
        const clangSpy = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');
        const shakeSpy = vi.spyOn(internals, 'considerCustomShake');
        const ringSpy = vi.spyOn(internals, 'spawnImpactRing');
        const particleSpy = vi.spyOn(internals, 'spawnParticle');
        const calloutSpy = vi.spyOn(internals, 'showBossCounterplayCallout');

        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 430,
            targetId: veil.id,
            kind: veil.kind,
            abilityKind: 'shield_tether',
            phase: 'trigger',
            x: veil.x,
            y: veil.y,
            value: 0,
            backfireShieldDamage: 48,
            counterplayBreak: true,
          },
        ]);

        expect(shakeSpy.mock.calls.filter((c) => c[0] === 2.6 && c[2] === 130).length, 'Case C: 1 shatter shake').toBe(1);
        expect(ringSpy.mock.calls.filter((c) => c[2] === 26 && c[3] === 98).length, 'Case C: 1 98px cyan ring').toBe(1);
        expect(
          particleSpy.mock.calls.filter((c) => c[7] === 'shard' && (c[5] === 0x7dd3fc || c[5] === 0x38bdf8 || c[5] === 0x5ea3cc)).length,
          'Case C: 10 cyan shards',
        ).toBe(10);
        expect(clangSpy, 'Case C: backfire clang plays').toHaveBeenCalledTimes(1);
        expect(calloutSpy).toHaveBeenCalledWith('链结反噬!', veil.x, veil.y, '#7dd3fc', 860, 'tether');
        const forwarded = audioSpy.mock.calls[0]![0]!;
        expect(
          forwarded.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether'),
          'Case C: counterplayBreak:true forwards shield_tether audio',
        ).toBe(true);
      }
    });

    it('2. [R36-C3-1 & @tide-core R65-D4 · P1] aligns lunge_surge terminus to sim wall contact (defenseLineY), prevents behind-Boss inversion, applies #13 Snare slowdown, and draws ALL dark backings strictly BEFORE bright rails/bars/posts', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.tide = 15;
      s.sim.phase = 'combat';
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // 2A. T15 Breachfang P3 (r=49, speed=36, mult=2.25, dur=0.9 -> +72.9px):
      //     At cy=700 -> terminusCenterY=772.9 < 820 => isWallDanger MUST be FALSE (no 14px end-posts, no secondary alert bar)!
      //     At cy=755 -> terminusCenterY=820 => isWallDanger MUST be TRUE (14px end-posts + secondary alert bar)!
      const bf700 = makeBreachfangAsher({
        id: 7510,
        formIndex: 3,
        x: 270,
        y: 700,
        radius: 49,
        speed: 36,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 63,
      });
      const bf755 = makeBreachfangAsher({
        id: 7511,
        formIndex: 3,
        x: 270,
        y: 755,
        radius: 49,
        speed: 36,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 63,
      });
      expect(computeBossLungeTerminusY(700, 49, 36, 2.25, 0.9, DEFENSE_LINE_Y)).toBeCloseTo(772.9, 4);
      expect(computeBossLungeTerminusY(755, 49, 36, 2.25, 0.9, DEFENSE_LINE_Y)).toBe(DEFENSE_LINE_Y);

      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, bf700, 270, 700, true);
      const rects700 = s.worldGfx.ops.filter((o) => o.op === 'rect');
      const posts700 = rects700.filter(
        (r) => r.color === 0x0d1015 && (r.w ?? 0) >= 4.5 && (r.w ?? 0) <= 6.5 && (r.h ?? 0) >= 9.5,
      );
      expect(posts700.length).toBe(2);
      expect(posts700[0]!.h, 'T15 P3 cy=700 (terminusCenterY=772.9 < 820) MUST NOT trigger wall-danger 14px posts').toBeCloseTo(10, 3);
      expect(
        rects700.some((r) => r.color !== 0x0d1015 && Math.abs((r.h ?? 0) - 1.6) < 1e-4),
        'T15 P3 cy=700 MUST NOT emit wall-danger secondary alert bar',
      ).toBe(false);

      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, bf755, 270, 755, true);
      const rects755 = s.worldGfx.ops.filter((o) => o.op === 'rect');
      const posts755 = rects755.filter(
        (r) => r.color === 0x0d1015 && (r.w ?? 0) >= 4.5 && (r.w ?? 0) <= 6.5 && (r.h ?? 0) >= 9.5,
      );
      expect(posts755.length).toBe(2);
      expect(posts755[0]!.h, 'T15 P3 cy=755 (terminusCenterY=820) MUST trigger wall-danger 14px posts').toBeCloseTo(14, 3);
      expect(
        rects755.some((r) => r.color !== 0x0d1015 && Math.abs((r.h ?? 0) - 1.6) < 1e-4),
        'T15 P3 cy=755 MUST emit wall-danger secondary alert bar',
      ).toBe(true);

      // 2B. T20 Ashencrown P3 at cy=780 (r=51, speed=14, mult=2.2, dur=1.0 -> +30.8px): returns 810.8 > 780 (NEVER inverted behind Boss!)
      const crownTerm780 = computeBossLungeTerminusY(780, 51, 14, 2.2, 1.0, DEFENSE_LINE_Y);
      expect(crownTerm780, 'T20 Ashencrown P3 cy=780 lands at 810.8 > 780 (never behind Boss)').toBeCloseTo(810.8, 4);
      expect(crownTerm780).toBeGreaterThan(780);

      // 2C. Active #13 Snare (snareTicksLeft: 90, snareSpeedMult: 0.45) reduces terminus distance identically to sim computeEffectiveSnareMult
      //     T15 P3 surgeKnockbackResist = 0.96 -> effSnare = 1 - (1 - 0.45) * (1 - 0.5 * 0.96) = 0.714 -> delta = 72.9 * 0.714 = 52.0506px
      //     T5 P3 surgeKnockbackResist = 0.95 -> effSnare = 1 - (1 - 0.45) * (1 - 0.5 * 0.95) = 0.71125 (33.54px shorter rush)
      const expectedEffSnare = 1 - (1 - 0.45) * (1 - 0.5 * 0.96);
      const expectedT5EffSnare = 1 - (1 - 0.45) * (1 - 0.5 * 0.95);
      expect(
        computeBossLungeSnareMult({ snareTicksLeft: 0, snareSpeedMult: 0.45, kbResist: 0.96 }, 0.96),
        'unsnared fast-path returns 1',
      ).toBe(1);
      expect(
        computeBossLungeSnareMult({ snareTicksLeft: 90, snareSpeedMult: 0.45, kbResist: 0.7 }, 0.96),
        'T15 P3 snare mult uses surgeKnockbackResist=0.96 matching sim computeEffectiveSnareMult',
      ).toBeCloseTo(expectedEffSnare, 6);
      expect(
        computeBossLungeSnareMult({ snareTicksLeft: 90, snareSpeedMult: 0.45, kbResist: 0.7 }, 0.95),
        'T5 P3 snare mult uses surgeKnockbackResist=0.95 matching sim computeEffectiveSnareMult',
      ).toBeCloseTo(expectedT5EffSnare, 6);
      const expectedSnaredCenterY = 260 + 36 * expectedEffSnare * 2.25 * 0.9;
      expect(
        computeBossLungeTerminusY(260, 49, 36, 2.25, 0.9, DEFENSE_LINE_Y, expectedEffSnare),
      ).toBeCloseTo(expectedSnaredCenterY, 4);

      const bfSnared = makeBreachfangAsher({
        id: 7512,
        formIndex: 3,
        x: 270,
        y: 260,
        radius: 49,
        speed: 36,
        snareTicksLeft: 90,
        snareSpeedMult: 0.45,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 63,
      });
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, bfSnared, 270, 260, true);
      const snaredBackBar = s.worldGfx.ops.find(
        (o) =>
          o.op === 'rect' &&
          o.color === 0x0d1015 &&
          Math.abs(o.alpha - 0.85) < 1e-4 &&
          Math.abs((o.h ?? 0) - 4.5) < 1e-4 &&
          (o.w ?? 0) >= 40,
      );
      expect(snaredBackBar, 'snared T15 P3 renders terminus bar').toBeDefined();
      expect((snaredBackBar!.y ?? 0) + (snaredBackBar!.h ?? 0)).toBeCloseTo(expectedSnaredCenterY + 49, 3);

      // Verify Pass-3 lunge_surge chevrons also respect snared terminus (0 vertices past snaredTerminusFrontY - 4)
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, bfSnared, 270, 260, 1, 'elite', true);
      const snaredFrontY = expectedSnaredCenterY + computeBossVisualRadius(49);
      const teleP = 1 - 30 / 63;
      const ct = 0.35 + teleP * 0.65;
      const snaredChevColor =
        (Math.round(0xfb + (0xf8 - 0xfb) * ct) << 16) |
        (Math.round(0x92 + (0x71 - 0x92) * ct) << 8) |
        Math.round(0x3c + (0x71 - 0x3c) * ct);
      const snaredChevTris = s.worldGfx.ops.filter(
        (o) => o.op === 'tri' && o.color === snaredChevColor && Math.min(o.y!, o.y1!, o.y2!) > 260 + 49 + 16,
      );
      for (const tri of snaredChevTris) {
        expect(
          Math.max(tri.y!, tri.y1!, tri.y2!),
          'snared Pass-3 lunge_surge chevron stays <= snaredTerminusFrontY - 4',
        ).toBeLessThanOrEqual(snaredFrontY - 4 + 1e-4);
      }

      // 2D. Strict Pass-1 Backing-Before-Foreground order: on T15 P3 (BOTH mid-road & isWallDanger),
      //     EVERY 0x0d1015 dark-backing rect index MUST be strictly < EVERY bright foreground rail/bar/post/alert rect index (0 dark notches over rails!)
      const bfMid = makeBreachfangAsher({
        id: 7513,
        formIndex: 3,
        x: 270,
        y: 260,
        radius: 49,
        speed: 36,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 63,
      });
      for (const tc of [
        { label: 'T15 P3 mid-road', boss: bfMid },
        { label: 'T15 P3 wall-danger', boss: bf755 },
      ]) {
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, tc.boss, tc.boss.x, tc.boss.y, true);
        const rects = s.worldGfx.ops.filter((o) => o.op === 'rect');
        let lastBackingIdx = -1;
        let firstForegroundIdx = Number.POSITIVE_INFINITY;
        for (let i = 0; i < rects.length; i += 1) {
          const rc = rects[i]!;
          if (rc.color === 0x0d1015) {
            lastBackingIdx = i;
          } else if (rc.alpha >= 0.85) {
            // Bright foreground rails / terminus bar / end-post cores / alert bar (excludes low-alpha road wash <= 0.25)
            firstForegroundIdx = Math.min(firstForegroundIdx, i);
          }
        }
        expect(lastBackingIdx, `${tc.label}: dark backings present`).toBeGreaterThanOrEqual(0);
        expect(firstForegroundIdx, `${tc.label}: bright foreground rects present`).toBeLessThan(Number.POSITIVE_INFINITY);
        expect(
          lastBackingIdx,
          `${tc.label}: ALL 0x0d1015 backings (last=${lastBackingIdx}) MUST precede ALL bright rails/bars/posts (first=${firstForegroundIdx})`,
        ).toBeLessThan(firstForegroundIdx);
      }
    });

    it('3. [R36-C5-1 · P1] gates T20 P2 core-exposed aperture/V-brackets & HUD [核露·反噬]/[核露可断] strictly on shield > 0, reverting honestly to [齐射可断] with 0 weakpoint cue when shield === 0', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarTelegraphTagCode: number;
        bossLawBadgeVisible: boolean;
        bossBarBoundsApplied: boolean;
      };
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      internals.bossLawBadgeVisible = true;
      internals.bossBarBoundsApplied = true;

      const makeP2Crown = (overrides: Partial<Asher>): Asher =>
        makeAshencrownAsher({
          id: 7520,
          formIndex: 2,
          x: 270,
          y: 360,
          hp: 4200,
          maxHp: 7200,
          maxShield: 720,
          hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
          entranceComplete: true,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 38,
          telegraphTotalTicks: 75,
          chargeInterruptThresholdRatio: 0.03,
          telegraphDamageTaken: 108,
          ...overrides,
        });

      const unshielded = makeP2Crown({ shield: 0 });
      const unexposedUnshielded = makeP2Crown({ shield: 0, hardness: 0.38 });
      const subBackfireShielded = makeP2Crown({ shield: 5 });
      const meaningfulShielded = makeP2Crown({ shield: 720 });

      expect(isBossBarrageCoreExposed(unshielded), 'shield=0 -> isBossBarrageCoreExposed=false').toBe(false);
      expect(isBossBarrageCoreExposed(subBackfireShielded), 'shield=5 -> isBossBarrageCoreExposed=true').toBe(true);
      expect(isBossBarrageCoreExposed(meaningfulShielded), 'shield=720 -> isBossBarrageCoreExposed=true').toBe(true);

      // World cue: shield===0 emits ZERO weakpoint aperture/V-brackets (exact same op count as unexposed hardness=0.38!)
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, unexposedUnshielded, 270, 360, 1, 'elite');
      const unexposedCount = s.worldGfx.ops.length;

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, unshielded, 270, 360, 1, 'elite');
      expect(
        s.worldGfx.ops.length,
        'T20 P2 shield===0 emits 0 core-exposed aperture/V-bracket ops',
      ).toBe(unexposedCount);

      // World cue: shield=5 & shield=720 both emit the full 96-tri weakpoint aperture/V-bracket cue
      for (const shieldedBoss of [subBackfireShielded, meaningfulShielded]) {
        const unexp = makeP2Crown({ shield: shieldedBoss.shield, hardness: 0.38 });
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, unexp, 270, 360, 1, 'elite');
        const baseLen = s.worldGfx.ops.length;
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, shieldedBoss, 270, 360, 1, 'elite');
        expect(s.worldGfx.ops.length - baseLen, `shield=${shieldedBoss.shield} emits 96 core-exposed tris`).toBe(96);
      }

      // Top Boss HP Bar HUD readout:
      // shield===0 -> code 3 [齐射可断]; shield===5 -> code 8 [核露可断]; shield===720 -> code 7 [核露·反噬]
      const syncHud = (boss: Asher) => {
        s.sim.ashers = [boss];
        s.bossPresentation.update(
          { tide: 20, tideTick: 360, pendingSpawns: [], activeBoss: boss, visualTimeMs: 900 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      };

      syncHud(unshielded);
      expect(internals.lastBossBarTelegraphTagCode, 'shield=0 -> code 3 [齐射可断]').toBe(3);
      expect(s.bossBarHpLabel.text).toContain('[齐射可断]');
      expect(s.bossBarHpLabel.text).not.toContain('[核露');

      syncHud(subBackfireShielded);
      expect(internals.lastBossBarTelegraphTagCode, 'shield=5 -> code 8 [核露可断]').toBe(8);
      expect(s.bossBarHpLabel.text).toContain('[核露可断]');

      syncHud(meaningfulShielded);
      expect(internals.lastBossBarTelegraphTagCode, 'shield=720 -> code 7 [核露·反噬]').toBe(7);
      expect(s.bossBarHpLabel.text).toContain('[核露·反噬]');
    });

    it('4. [R36-C4-1 · P2] avoids syncAsherByIdIndex rebuilds and redundant 200-asher full scans in renderWorld Pass-0/Pass-2 & drawBossHudAndWarning on 200-asher non-tether Boss frames', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // Put T20 Ashencrown (non-tether Boss) at index 197 + 2 summoned escorts at 198, 199 so naive scans hit ALL 200 elements!
      const crown = makeAshencrownAsher({
        id: 7530,
        formIndex: 2,
        x: 270,
        y: 280,
        hp: 4200,
        maxHp: 7200,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
      });
      const crawlers: Asher[] = Array.from({ length: 197 }, (_, idx) => ({
        ...makeTetheredHusk(7540 + idx, crown.id, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const escort1 = makeTetheredHusk(7801, crown.id, 160, 340);
      const escort2 = makeTetheredHusk(7802, crown.id, 380, 340);
      const rawAshers: Asher[] = [...crawlers, crown, escort1, escort2];
      expect(rawAshers.length).toBe(200);

      let indexReads = 0;
      const trackedAshers = new Proxy(rawAshers, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            indexReads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      s.sim.ashers = trackedAshers;

      const syncIndexSpy = vi.spyOn(
        s as unknown as { syncAsherByIdIndex: () => void },
        'syncAsherByIdIndex',
      );
      const findAsherSpy = vi.spyOn(
        s as unknown as { findAsherById: (id: number) => Asher | null },
        'findAsherById',
      );

      // Cold frame renderWorld (asherByIdIndex NOT pre-warmed!): MUST trigger 0 syncAsherByIdIndex & 0 findAsherById!
      indexReads = 0;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const renderReads = indexReads;

      expect(
        syncIndexSpy,
        'renderWorld on 200-asher non-tether Boss + summoned escorts MUST incur 0 syncAsherByIdIndex rebuilds',
      ).toHaveBeenCalledTimes(0);
      expect(
        findAsherSpy,
        'renderWorld Pass-2 MUST NOT call findAsherById for non-tether Boss escorts',
      ).toHaveBeenCalledTimes(0);
      expect(
        (s as unknown as { activeLaw2TempoSurge: boolean }).activeLaw2TempoSurge,
        'activeLaw2TempoSurge still accurately reflects T20 P2 Law 2 from Pass-0 activeBossScratch',
      ).toBe(true);
      // Pass 0 (200) + Pass 2 (200) + interpolation/other <= 850 (strictly drops the extra 200-asher Law2 scan + 200-asher syncAsherByIdIndex scan)
      expect(renderReads, 'renderWorld avoids redundant 200-asher Law2 & index-rebuild scans').toBeLessThanOrEqual(850);

      // Immediately following drawBossHudAndWarning MUST reuse cached boss at index 197 (<= 4 array reads, NEVER scanning 200+200=400!)
      s.bossPresentation.update(
        { tide: 20, tideTick: 360, pendingSpawns: [], activeBoss: crown, visualTimeMs: 900 },
        16,
        s.accessibility,
      );
      indexReads = 0;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const hudReads = indexReads;
      expect(
        hudReads,
        'drawBossHudAndWarning after renderWorld resolves activeBoss & activeLaw in O(1) (<= 4 reads vs 200..400)',
      ).toBeLessThanOrEqual(4);

      // Live in-place mutation freshness check: mutating crown.formIndex = 3 without advancing sim.tick immediately reflects Law 3!
      crown.formIndex = 3;
      indexReads = 0;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(indexReads, 'in-place formIndex mutation still O(1)').toBeLessThanOrEqual(4);
      expect(
        (s as unknown as { bossLawBadgeLabel: { text: string } }).bossLawBadgeLabel.text,
        'in-place formIndex=3 immediately updates Law Badge to Law 3 【红线死斗】 (zero stale cache)',
      ).toContain('红线死斗');

      syncIndexSpy.mockRestore();
      findAsherSpy.mockRestore();
    });
  });

  describe('Commit #77B: R37-1 O(1) 0-boss/compaction/multi-boss cache & R37-3/R37-4(R68-D5) lunge chevron clearance', () => {
    interface R37CacheInternals {
      bossCacheAshersRef: readonly Asher[] | null;
      bossCacheAsherIndex: number;
      bossCacheSimTick: number;
      bossCacheAsherLen: number;
      bossCacheLivingBossCount: number;
      bossLawBadgeVisible: boolean;
      bossLawSweepMs: number;
      bossLawSweepLawKind: 1 | 2 | 3;
      damageNumberTopBound: number;
      bossInputScratch: {
        activeBoss: Asher | null;
        tide: number;
        topHudBottomY?: number;
      };
      bossLawBadgeLabel: { text: string };
      resolveActiveRuleOverrideCached: () => { kind: string } | null;
      getActiveBossHeatFlareAdd: () => number;
      clearActiveBossLawSweep: () => void;
    }

    const makeCountingAsherProxy = (raw: Asher[]): { proxy: Asher[]; getReads: () => number; resetReads: () => void } => {
      let reads = 0;
      const proxy = new Proxy(raw, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            reads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return {
        proxy,
        getReads: () => reads,
        resetReads: () => {
          reads = 0;
        },
      };
    };

    const extractLungeChevTris = (boss: Asher, cy: number, ops: DrawRecord[]): DrawRecord[] => {
      const r = computeBossVisualRadius(boss.radius);
      const teleProgress = Math.max(
        0,
        Math.min(1, 1 - (boss.telegraphTicksLeft ?? 0) / Math.max(1, boss.telegraphTotalTicks ?? 1)),
      );
      const ct = 0.35 + teleProgress * 0.65;
      const cR = Math.round(0xfb + (0xf8 - 0xfb) * ct);
      const cG = Math.round(0x92 + (0x71 - 0x92) * ct);
      const cB = Math.round(0x3c + (0x71 - 0x3c) * ct);
      const expectedChargeColor = (cR << 16) | (cG << 8) | cB;
      return ops.filter((o) => {
        if (o.op !== 'tri' || o.color !== expectedChargeColor) return false;
        const minY = Math.min(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0);
        return minY > cy + r + 16;
      });
    };

    it('1. [R37-1 · P1] eliminates 4 redundant 200-asher scans on 0-boss frames across resolveActiveRuleOverrideCached, updateVisualEffects, renderWorld, and renderHud', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as R37CacheInternals;
      s.sim.phase = 'combat';
      s.sim.tide = 16;
      s.sim.tick = 420;
      s.sim.turret.overheated = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const rawAshers: Asher[] = Array.from({ length: 200 }, (_, idx) => ({
        ...makeTetheredHusk(7700 + idx, 99999, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const tracked = makeCountingAsherProxy(rawAshers);
      s.sim.ashers = tracked.proxy;

      // First same-tick call scans once (200 reads) and caches livingBossCount === 0
      tracked.resetReads();
      expect(internals.resolveActiveRuleOverrideCached()).toBeNull();
      expect(tracked.getReads(), 'cold 0-boss scan reads 200 elements once').toBe(200);
      expect(internals.bossCacheLivingBossCount).toBe(0);
      expect(internals.bossCacheSimTick).toBe(420);
      expect(internals.bossCacheAsherLen).toBe(200);

      // Subsequent same-tick Boss lookups (including hitstop updateVisualEffects(16, 0, 0) + drawBossHudAndWarning) MUST perform 0 linear scans!
      tracked.resetReads();
      expect(internals.resolveActiveRuleOverrideCached()).toBeNull();
      expect(tracked.getReads(), 'resolveActiveRuleOverrideCached 0-boss hit').toBe(0);
      s.updateVisualEffects(16, 0, 0);
      expect(tracked.getReads(), 'updateVisualEffects(hitstop) 0-boss hit').toBe(0);
      expect(internals.getActiveBossHeatFlareAdd()).toBe(0);
      expect(tracked.getReads(), 'getActiveBossHeatFlareAdd 0-boss hit').toBe(0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(
        tracked.getReads(),
        'same-tick resolveActiveRuleOverrideCached + updateVisualEffects(hitstop) + getActiveBossHeatFlareAdd + drawBossHudAndWarning do 0 array scans on 0-boss frame',
      ).toBe(0);
      // Full renderHud() stays O(1) (at most 1 read for computeHoldFire auto-standby check, 0 linear Boss scans)
      s.hudGfx.clear();
      s.renderHud();
      expect(
        tracked.getReads(),
        'same-tick renderHud stays O(1) on 0-boss frame (<= 2 reads vs 200+ pre-R37-1)',
      ).toBeLessThanOrEqual(2);

      // Active effDtMs > 0 frame: updateVisualEffects runs ONLY the single mandatory 200-asher hpTrailMap pass (piggybacking Boss cache, 0 extra Boss scans!)
      tracked.resetReads();
      s.updateVisualEffects(16, 16, 0);
      expect(internals.resolveActiveRuleOverrideCached()).toBeNull();
      expect(internals.getActiveBossHeatFlareAdd()).toBe(0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(
        tracked.getReads(),
        'active 0-boss frame reads 200 elements once (hpTrailMap pass only, zero redundant Boss scans vs 800+ pre-R37-1)',
      ).toBe(200);

      // Next tick: renderWorld Pass-0 refreshes 0-boss cache so post-renderWorld Boss lookups + drawBossHudAndWarning do 0 Boss scans!
      s.sim.tick = 421;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(internals.bossCacheLivingBossCount).toBe(0);
      expect(internals.bossCacheSimTick).toBe(421);

      tracked.resetReads();
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.getActiveBossHeatFlareAdd()).toBe(0);
      expect(internals.resolveActiveRuleOverrideCached()).toBeNull();
      s.updateVisualEffects(16, 0, 0);
      expect(
        tracked.getReads(),
        'post-renderWorld drawBossHudAndWarning + getActiveBossHeatFlareAdd + resolveActiveRuleOverrideCached + updateVisualEffects(hitstop) do 0 scans on 0-boss tide',
      ).toBe(0);
      s.hudGfx.clear();
      s.renderHud();
      expect(
        tracked.getReads(),
        'post-renderWorld renderHud stays O(1) on 0-boss tide (<= 2 reads)',
      ).toBeLessThanOrEqual(2);
    });

    it('2. [R37-1 · P1] refreshes bossCacheAsherIndex on kill-compaction shift (180 -> 179) so subsequent same-tick calls stay O(1)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as R37CacheInternals;
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      s.sim.tick = 500;
      s.sim.turret.overheated = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const crown = makeAshencrownAsher({
        id: 7710,
        formIndex: 2,
        x: 270,
        y: 280,
        hp: 4200,
        maxHp: 7200,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
      });
      const fillers: Asher[] = Array.from({ length: 180 }, (_, idx) => ({
        ...makeTetheredHusk(7720 + idx, crown.id, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const rawAshers: Asher[] = [...fillers, crown];
      expect(rawAshers[180]).toBe(crown);
      const tracked = makeCountingAsherProxy(rawAshers);
      s.sim.ashers = tracked.proxy;

      // Prime cache at index 180
      s.updateVisualEffects(16, 16, 0);
      expect(internals.bossCacheAsherIndex).toBe(180);
      expect(internals.bossCacheLivingBossCount).toBe(1);

      // Fodder dies -> compaction shifts Boss from ashers[180] to ashers[179] on tick 501
      rawAshers.splice(0, 1);
      expect(rawAshers[179]).toBe(crown);
      s.sim.tick = 501;

      // First call refreshes index 180 -> 179 in a single scan
      tracked.resetReads();
      const firstRule = internals.resolveActiveRuleOverrideCached();
      expect(firstRule?.kind).toBe('swarm_tempo_surge');
      expect(internals.bossCacheAsherIndex, 'compaction miss updates bossCacheAsherIndex to 179').toBe(179);
      expect(internals.bossCacheLivingBossCount).toBe(1);
      expect(tracked.getReads(), 'single compaction rescan reads <= 180 elements').toBeLessThanOrEqual(180);

      // All subsequent same-tick Boss calls MUST hit cached index 179 in O(1) (no extra 180-asher rescans!)
      tracked.resetReads();
      expect(internals.resolveActiveRuleOverrideCached()?.kind).toBe('swarm_tempo_surge');
      s.updateVisualEffects(16, 0, 0);
      expect(internals.getActiveBossHeatFlareAdd()).toBe(0);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(
        tracked.getReads(),
        'post-compaction same-tick override + updateVisualEffects(hitstop) + heatFlare + drawBossHudAndWarning stay O(1) (<= 6 reads)',
      ).toBeLessThanOrEqual(6);
      expect(internals.bossCacheAsherIndex).toBe(179);
    });

    it('3. [R37-1 · P1] multi-boss [Ironspine (idx 0, no Law), Ashencrown (idx 1, active Law)] preserves active Law sweep, 130px/140px clearance, and bossCacheAsherIndex === -1', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as R37CacheInternals;
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      s.sim.tick = 600;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const ironspine = makeIronspineAsher({
        id: 7730,
        formIndex: 1,
        x: 210,
        y: 260,
        hp: 560,
        maxHp: 560,
        entranceComplete: true,
      });
      const ashencrown = makeAshencrownAsher({
        id: 7731,
        formIndex: 2,
        x: 330,
        y: 280,
        hp: 4200,
        maxHp: 7200,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
      });
      s.sim.ashers = [ironspine, ashencrown];

      // Arm an active Law 2 sweep before updateVisualEffects
      internals.bossLawSweepMs = 420;
      internals.bossLawSweepLawKind = 2;
      const clearLawSweepSpy = vi.spyOn(internals, 'clearActiveBossLawSweep');

      s.updateVisualEffects(16, 16, 0);

      expect(
        clearLawSweepSpy,
        'multi-boss [Ironspine, Ashencrown] MUST NOT call clearActiveBossLawSweep()',
      ).toHaveBeenCalledTimes(0);
      expect(internals.bossLawSweepMs, 'active Law sweep timer preserved (not wiped to 0)').toBeGreaterThan(0);
      expect(internals.bossCacheLivingBossCount, 'counts all living bosses (no early break)').toBe(2);
      expect(internals.bossCacheAsherIndex, 'multi-boss keeps bossCacheAsherIndex === -1 matching Pass-0').toBe(-1);
      expect(internals.bossInputScratch.topHudBottomY, 'multi-boss keeps 130px Boss HUD clearance').toBe(130);
      expect(internals.bossLawBadgeVisible, 'multi-boss keeps Law badge active').toBe(true);
      expect(internals.damageNumberTopBound, 'damage-number top bound stays >= 140px (not shrunk to 118px)').toBeGreaterThanOrEqual(140);
      expect(internals.resolveActiveRuleOverrideCached()?.kind).toBe('swarm_tempo_surge');

      // drawBossHudAndWarning outside renderWorld also preserves Law 2 badge & clearance on multi-boss
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossLawBadgeVisible).toBe(true);
      expect(internals.bossLawBadgeLabel.text).toContain('灰潮沸腾');
      expect(internals.damageNumberTopBound).toBeGreaterThanOrEqual(140);

      // Verify resetBossHudCache clears new scalar cache fields across lifecycle resets
      s.enterUpgradePhase();
      expect(internals.bossCacheAshersRef).toBeNull();
      expect(internals.bossCacheAsherIndex).toBe(-1);
      expect(internals.bossCacheSimTick).toBe(-1);
      expect(internals.bossCacheAsherLen).toBe(-1);
      expect(internals.bossCacheLivingBossCount).toBe(-1);

      clearLawSweepSpy.mockRestore();
    });

    it('4. [R37-3 · P2] canonical T5 Ironspine P3 wall-danger lunge_surge chevrons stay strictly above Pass-1 crimson alert bar (y < 810.0 < 811.0)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const cx = 270;

      // Pass-1 alert bar sits at [811.0, 814.6] when terminusCenterY === 820 (isWallDanger === true)
      for (const cy of [716, 718, 720, 722, 724, 726] as const) {
        const ironP3 = makeIronspineAsher({
          id: 7740 + cy,
          formIndex: 3,
          x: cx,
          y: cy,
          radius: 44,
          speed: 48,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
        });

        // Confirm Pass-1 emits the crimson alert bar at alertBackY === 811.0
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, ironP3, cx, cy, true);
        const alertBackRect = s.worldGfx.ops.find(
          (o) =>
            o.op === 'rect' &&
            o.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(o.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            Math.abs((o.y ?? 0) - 811.0) < 0.2 &&
            Math.abs((o.h ?? 0) - 3.6) < 0.2,
        );
        expect(alertBackRect, `cy=${cy}: Pass-1 renders wall-danger alert bar at y=811.0`).toBeDefined();

        // Pass-3 chevrons MUST NEVER enter y >= 810.0 (>= 1.0px clearance above 811.0 alert bar!)
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, ironP3, cx, cy, 1, 'elite', true);
        const chevTris = extractLungeChevTris(ironP3, cy, s.worldGfx.ops);
        if (cy <= 720) {
          expect(chevTris.length, `cy=${cy}: still renders >= 1 clear chevron above alert bar`).toBeGreaterThanOrEqual(4);
        }
        for (const tri of chevTris) {
          const maxY = Math.max(tri.y!, tri.y1!, tri.y2!);
          expect(
            maxY,
            `T5 Ironspine P3 cy=${cy}: Pass-3 chevron vertex (${maxY.toFixed(2)}) clears Pass-1 alert bar y=811.0 (< 810.0)`,
          ).toBeLessThan(810.0);
        }
      }
    });

    it('5. [R37-4 / R68-D5 · P2] small-radius Boss (radius < 44) Pass-3 lunge chevrons use physical radius so vertices stay strictly above Pass-1 stop bar', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const cx = 270;
      const cy = 300;

      const cases = [
        { label: 'radius=28.5 (visual r=44, +15.5px gap)', radius: 28.5, speed: 30, expectChevTris: 4 },
        { label: 'radius=24.5 (visual r=44, +19.5px gap)', radius: 24.5, speed: 26, expectChevTris: 0 },
      ] as const;

      for (const tc of cases) {
        expect(computeBossVisualRadius(tc.radius)).toBe(44);
        const smallBoss = makeIronspineAsher({
          id: 7750 + Math.round(tc.radius),
          formIndex: 3,
          x: cx,
          y: cy,
          radius: tc.radius,
          speed: tc.speed,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
        });
        const terminusCenterY = computeBossLungeTerminusY(cy, tc.radius, tc.speed, 2.2, 1.1, DEFENSE_LINE_Y);
        const physFrontY = Math.min(DEFENSE_LINE_Y, terminusCenterY + tc.radius);
        const pass1BarBackY = physFrontY - 4.5;

        // Confirm Pass-1 stop bar sits at exact physical barBackY
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, smallBoss, cx, cy, true);
        const stopBarBack = s.worldGfx.ops.find(
          (o) =>
            o.op === 'rect' &&
            o.color === BOSS_RING_BACKING_COLOR &&
            Math.abs((o.y ?? 0) - pass1BarBackY) < 0.2 &&
            Math.abs((o.h ?? 0) - 4.5) < 0.2,
        );
        expect(stopBarBack, `${tc.label}: Pass-1 stop bar backing sits at physical barBackY=${pass1BarBackY.toFixed(2)}`).toBeDefined();

        // Pass-3 chevrons MUST stay strictly above pass1BarBackY (zero +15.5..19.5px visual-radius overshoot!)
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, smallBoss, cx, cy, 1, 'elite', true);
        const chevTris = extractLungeChevTris(smallBoss, cy, s.worldGfx.ops);
        expect(chevTris.length, `${tc.label}: exact physical-clamped chevron count`).toBe(tc.expectChevTris);
        for (const tri of chevTris) {
          const maxY = Math.max(tri.y!, tri.y1!, tri.y2!);
          expect(
            maxY,
            `${tc.label}: Pass-3 chevron vertex (${maxY.toFixed(2)}) stays strictly above Pass-1 barBackY=${pass1BarBackY.toFixed(2)}`,
          ).toBeLessThan(pass1BarBackY);
        }
      }
    });
  });

  describe('Commit #78A: [@tide-core R70-D1 · P1] Piecewise Time-Averaged Lunge Snare Terminus Prediction', () => {
    const extractLungeChevTrisR70 = (boss: Asher, cy: number, ops: DrawRecord[]): DrawRecord[] => {
      const r = computeBossVisualRadius(boss.radius);
      const teleProgress = Math.max(
        0,
        Math.min(1, 1 - (boss.telegraphTicksLeft ?? 0) / Math.max(1, boss.telegraphTotalTicks ?? 1)),
      );
      const ct = 0.35 + teleProgress * 0.65;
      const cR = Math.round(0xfb + (0xf8 - 0xfb) * ct);
      const cG = Math.round(0x92 + (0x71 - 0x92) * ct);
      const cB = Math.round(0x3c + (0x71 - 0x3c) * ct);
      const expectedChargeColor = (cR << 16) | (cG << 8) | cB;
      return ops.filter((o) => {
        if (o.op !== 'tri' || o.color !== expectedChargeColor) return false;
        const minY = Math.min(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0);
        return minY > cy + r + 16;
      });
    };

    it('1. [R70-D1 · P1] T5 Ironspine P3 (#11 slow 54t <= tele 60t) resolves mult=1, full 116.16px rush, isWallDanger=true at y=708 (Pass-1 crimson alert bar + Pass-3 chevrons < 810.0)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // T5 Ironspine P3 SSOT: speed=48, mult=2.2, dur=1.1 (surgeTicks=66), tele=60, surgeKbResist=0.95
      // #11 snare (54t @ 0.35) expires completely during stationary telegraph -> surge runs unslowed (1.0x, 116.16px).
      const multExpired = computeBossLungeSnareMult(
        { snareTicksLeft: 54, snareSpeedMult: 0.35, kbResist: 0.75 },
        0.95,
        60,
        1.1,
      );
      expect(multExpired, '#11 54t slow <= 60t telegraph leaves 0 slowed surge ticks -> mult === 1').toBe(1);

      const midTerminus = computeBossLungeTerminusY(300, 38, 48, 2.2, 1.1, DEFENSE_LINE_Y, multExpired);
      expect(midTerminus, 'full 116.16px rush from y=300 lands at 416.16 (closes -39.64px error)').toBeCloseTo(
        416.16,
        4,
      );

      const wallTerminus708 = computeBossLungeTerminusY(708, 38, 48, 2.2, 1.1, DEFENSE_LINE_Y, multExpired);
      expect(wallTerminus708, 'from y=708, 708 + 116.16 = 824.16 clamps to defenseLineY=820 (isWallDanger=true)').toBe(
        DEFENSE_LINE_Y,
      );

      for (const cy of [708, 716, 720] as const) {
        const ironExpired = makeIronspineAsher({
          id: 7800 + cy,
          formIndex: 3,
          x: 270,
          y: cy,
          radius: 38,
          speed: 48,
          kbResist: 0.75,
          snareTicksLeft: 54,
          snareSpeedMult: 0.35,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 60,
          telegraphTotalTicks: 60,
        });

        // Pass-1 MUST escalate to isWallDanger=true: 14px end-posts + crimson secondary alert bar at y=811.0
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, ironExpired, 270, cy, true);
        const rects = s.worldGfx.ops.filter((o) => o.op === 'rect');
        const posts = rects.filter(
          (r) => r.color === BOSS_RING_BACKING_COLOR && (r.w ?? 0) >= 4.5 && (r.w ?? 0) <= 6.5 && (r.h ?? 0) >= 9.5,
        );
        expect(posts.length, `cy=${cy}: Pass-1 emits 2 end-posts`).toBe(2);
        expect(posts[0]!.h, `cy=${cy}: wall-danger end-posts are 14px (not 10px)`).toBeCloseTo(14, 3);
        const alertBack = rects.find(
          (r) =>
            r.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(r.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            Math.abs((r.y ?? 0) - 811.0) < 0.2 &&
            Math.abs((r.h ?? 0) - 3.6) < 0.2,
        );
        expect(alertBack, `cy=${cy}: Pass-1 emits crimson alert bar backing at y=811.0`).toBeDefined();
        expect(
          rects.some((r) => r.color !== BOSS_RING_BACKING_COLOR && Math.abs((r.h ?? 0) - 1.6) < 1e-4),
          `cy=${cy}: Pass-1 emits crimson alert foreground bar`,
        ).toBe(true);

        // Pass-3 chevrons MUST recognize isWallDanger=true and clamp strictly < 810.0
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, ironExpired, 270, cy, 1, 'elite', true);
        const chevTris = extractLungeChevTrisR70(ironExpired, cy, s.worldGfx.ops);
        if (cy <= 708) {
          expect(chevTris.length, `cy=${cy}: Pass-3 still renders >= 1 clear compacted chevron`).toBeGreaterThanOrEqual(4);
        }
        for (const tri of chevTris) {
          const maxY = Math.max(tri.y!, tri.y1!, tri.y2!);
          expect(
            maxY,
            `cy=${cy}: Pass-3 chevron vertex (${maxY.toFixed(2)}) stays strictly < 810.0 above crimson alert bar`,
          ).toBeLessThan(810.0);
        }
      }
    });

    it('2. [R70-D1 · P1] partial-surge #23 quench (96t at tele=60t -> 36t slowed + 30t unslowed) & dual overlapping snare+quench compute exact 3-segment piecewise average', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // T5 Ironspine P3 surgeKbResist = 0.95
      const mSnare = 1 - (1 - 0.35) * (1 - 0.5 * 0.95); // 0.65875
      const mQuench = 1 - (1 - 0.62) * (1 - 0.5 * 0.95); // 0.8005

      // 2A. #23 Quench 96t at tele=60t, dur=1.1 (surgeTicks=66): 36t slowed @ 0.8005 + 30t unslowed @ 1.0
      const expectedQuench96Mult = (36 * mQuench + 30 * 1.0) / 66;
      const actualQuench96Mult = computeBossLungeSnareMult(
        { quenchSlowTicksLeft: 96, quenchSlowSpeedMult: 0.62, kbResist: 0.75 },
        0.95,
        60,
        1.1,
      );
      expect(actualQuench96Mult, '#23 96t at tele=60t averages 36t slowed + 30t free').toBeCloseTo(
        expectedQuench96Mult,
        8,
      );
      const expectedQuench96Terminus = 300 + 48 * actualQuench96Mult * 2.2 * 1.1; // 403.51968
      expect(
        computeBossLungeTerminusY(300, 38, 48, 2.2, 1.1, DEFENSE_LINE_Y, actualQuench96Mult),
      ).toBeCloseTo(403.51968, 5);

      // #23 Quench 54t at tele=60t -> fully expired -> mult === 1 (closes -23.17px error)
      expect(
        computeBossLungeSnareMult(
          { quenchSlowTicksLeft: 54, quenchSlowSpeedMult: 0.62, kbResist: 0.75 },
          0.95,
          60,
          1.1,
        ),
      ).toBe(1);

      // Confirm Pass-1 renders terminus bar at exact piecewise-averaged front Y (403.51968 + 38 = 441.51968)
      const ironQuench96 = makeIronspineAsher({
        id: 7820,
        formIndex: 3,
        x: 270,
        y: 300,
        radius: 38,
        speed: 48,
        kbResist: 0.75,
        quenchSlowTicksLeft: 96,
        quenchSlowSpeedMult: 0.62,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 60,
        telegraphTotalTicks: 60,
      });
      s.worldGfx.clear();
      s.drawBossGroundLayer(s.worldGfx, ironQuench96, 270, 300, true);
      const quenchBackBar = s.worldGfx.ops.find(
        (o) =>
          o.op === 'rect' &&
          o.color === BOSS_RING_BACKING_COLOR &&
          Math.abs(o.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
          Math.abs((o.h ?? 0) - 4.5) < 1e-4 &&
          (o.w ?? 0) >= 40,
      );
      expect(quenchBackBar, 'Pass-1 renders terminus bar for partial #23 quench').toBeDefined();
      expect((quenchBackBar!.y ?? 0) + (quenchBackBar!.h ?? 0)).toBeCloseTo(
        expectedQuench96Terminus + 38,
        3,
      );

      // 2B. Dual overlapping slows (snare 90t @ 0.35 + quench 110t @ 0.62, tele=60, dur=1.1 -> surgeTicks=66):
      //     remSnare = 90 - 59 = 31, remQuench = 110 - 60 = 50
      //     both=31 @ min(mSnare, mQuench)=0.65875, onlyQuench=19 @ 0.8005, free=16 @ 1.0
      const expectedDualA = (31 * Math.min(mSnare, mQuench) + 19 * mQuench + 16 * 1.0) / 66;
      const actualDualA = computeBossLungeSnareMult(
        {
          snareTicksLeft: 90,
          snareSpeedMult: 0.35,
          quenchSlowTicksLeft: 110,
          quenchSlowSpeedMult: 0.62,
          kbResist: 0.75,
        },
        0.95,
        60,
        1.1,
      );
      expect(actualDualA, 'dual slow (quench outlasts stronger snare) exact 3-segment average').toBeCloseTo(
        expectedDualA,
        8,
      );

      // 2C. Reverse dual overlap (weaker snare 110t @ 0.62 outlasts stronger quench 90t @ 0.35):
      //     remSnare = 110 - 59 = 51, remQuench = 90 - 60 = 30
      //     both=30 @ 0.65875, onlySnare=21 @ 0.8005, free=15 @ 1.0
      const expectedDualB = (30 * mSnare + 21 * mQuench + 15 * 1.0) / 66;
      const actualDualB = computeBossLungeSnareMult(
        {
          snareTicksLeft: 110,
          snareSpeedMult: 0.62,
          quenchSlowTicksLeft: 90,
          quenchSlowSpeedMult: 0.35,
          kbResist: 0.75,
        },
        0.95,
        60,
        1.1,
      );
      expect(actualDualB, 'dual slow (weaker snare outlasts stronger quench) exact 3-segment average').toBeCloseTo(
        expectedDualB,
        8,
      );

      // 2D. One expired + one surviving slow: expired stronger snare (40t @ 0.35) MUST NOT pollute surviving quench (96t @ 0.62)
      const actualExpiredSnareActiveQuench = computeBossLungeSnareMult(
        {
          snareTicksLeft: 40,
          snareSpeedMult: 0.35,
          quenchSlowTicksLeft: 96,
          quenchSlowSpeedMult: 0.62,
          kbResist: 0.75,
        },
        0.95,
        60,
        1.1,
      );
      expect(
        actualExpiredSnareActiveQuench,
        'expired stronger snare contributes 0 ticks to surviving quench average',
      ).toBeCloseTo(expectedQuench96Mult, 8);
    });

    it('3. [R70-D1 · P1] real stepSim ground-truth parity across expired, partial-snare, partial-quench, dual-overlap, and full-surge slows (< 0.2px delta vs old -39.64px)', () => {
      const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
      const p3 = ironDef.phases[2]!;
      const p3Pressure = p3.pressure?.kind === 'lunge_surge' ? p3.pressure : null;
      expect(p3Pressure).not.toBeNull();

      const runRealSimLunge = (opts: {
        readonly startY: number;
        readonly teleTicks: number;
        readonly snareTicksLeft?: number;
        readonly snareSpeedMult?: number;
        readonly quenchSlowTicksLeft?: number;
        readonly quenchSlowSpeedMult?: number;
      }): { readonly predictedY: number; readonly actualY: number; readonly deltaPx: number } => {
        const state = createSimState(42);
        getOrCreateExpansionMods(state);
        state.phase = 'combat';
        state.tide = 5;
        state.tideState.pendingSpawns = [];
        state.tideState.totalToSpawn = 1;
        state.tideState.spawnedCount = 1;

        const boss: Asher = {
          ...makeIronspineAsher({
            id: 7830,
            formIndex: 3,
            x: 270,
            y: opts.startY,
            vx: 0,
            vy: 0,
            radius: ironDef.bodyRadius,
            hp: 100,
            maxHp: ironDef.baseHp,
            shield: 0,
            maxShield: 100,
            shieldDamageReduction: p3.shieldDamageReduction,
            armor: 0,
            hardness: p3.armorHardness,
            baseHardness: p3.armorHardness,
            speed: p3.speed,
            contactDamage: ironDef.contactDamage,
            kbResist: p3.knockbackResist,
            entranceComplete: true,
            telegraphKind: 'lunge_surge',
            telegraphTicksLeft: opts.teleTicks,
            telegraphTotalTicks: 60,
            telegraphDamageTaken: 0,
            telegraphShieldDamageTaken: 0,
            surgeTicksLeft: 0,
            pressureCooldownTicks: 270,
            snareTicksLeft: opts.snareTicksLeft ?? 0,
            snareSpeedMult: opts.snareSpeedMult ?? 1,
            quenchSlowTicksLeft: opts.quenchSlowTicksLeft ?? 0,
            quenchSlowSpeedMult: opts.quenchSlowSpeedMult ?? 1,
          }),
        };

        const predMult = computeBossLungeSnareMult(
          boss,
          p3Pressure!.surgeKnockbackResist,
          boss.telegraphTicksLeft,
          p3Pressure!.durationSec,
        );
        const predictedY = computeBossLungeTerminusY(
          opts.startY,
          boss.radius,
          boss.speed,
          p3Pressure!.speedMultiplier,
          p3Pressure!.durationSec,
          state.world.defenseLineY,
          predMult,
        );

        state.ashers.push(boss);
        const idleInput = { aimX: 270, aimY: 100, holdFire: false, throttleTier: 0 as const };
        let triggered = false;
        let surgeFinished = false;
        for (let t = 1; t <= 200; t += 1) {
          const prevSurge = boss.surgeTicksLeft ?? 0;
          const prevTele = boss.telegraphKind;
          const evs = stepSim(state, idleInput);
          if (
            evs.some(
              (e) =>
                e.type === 'boss_ability' &&
                e.abilityKind === 'lunge_surge' &&
                e.phase === 'trigger',
            )
          ) {
            triggered = true;
          }
          if (
            triggered &&
            (boss.surgeTicksLeft ?? 0) === 0 &&
            (prevSurge > 0 || (prevTele === 'lunge_surge' && boss.telegraphKind === null))
          ) {
            surgeFinished = true;
            break;
          }
        }
        expect(triggered, 'stepSim triggered lunge_surge').toBe(true);
        expect(surgeFinished, 'stepSim completed full lunge_surge').toBe(true);
        return {
          predictedY,
          actualY: boss.y,
          deltaPx: Math.abs(predictedY - boss.y),
        };
      };

      const parityCases = [
        { label: '#11 snare expired (54t @ 0.35, tele=60)', startY: 300, teleTicks: 60, snareTicksLeft: 54, snareSpeedMult: 0.35, maxDelta: 1e-4 },
        { label: '#11 snare boundary (60t @ 0.35, tele=60 -> 1t slowed)', startY: 300, teleTicks: 60, snareTicksLeft: 60, snareSpeedMult: 0.35, maxDelta: 1e-4 },
        { label: '#11 snare partial (96t @ 0.35, tele=60 -> 37t slowed)', startY: 300, teleTicks: 60, snareTicksLeft: 96, snareSpeedMult: 0.35, maxDelta: 1e-4 },
        { label: '#23 quench expired (54t @ 0.62, tele=60)', startY: 300, teleTicks: 60, quenchSlowTicksLeft: 54, quenchSlowSpeedMult: 0.62, maxDelta: 1e-4 },
        { label: '#23 quench boundary (60t @ 0.62, tele=60 -> 0t slowed)', startY: 300, teleTicks: 60, quenchSlowTicksLeft: 60, quenchSlowSpeedMult: 0.62, maxDelta: 1e-4 },
        { label: '#23 quench partial (96t @ 0.62, tele=60 -> 36t slowed)', startY: 300, teleTicks: 60, quenchSlowTicksLeft: 96, quenchSlowSpeedMult: 0.62, maxDelta: 1e-4 },
        { label: 'dual overlap (snare 90t @ 0.35 + quench 110t @ 0.62, tele=60)', startY: 300, teleTicks: 60, snareTicksLeft: 90, snareSpeedMult: 0.35, quenchSlowTicksLeft: 110, quenchSlowSpeedMult: 0.62, maxDelta: 1e-4 },
        { label: 'full-surge snare (200t @ 0.35, tele=60)', startY: 300, teleTicks: 60, snareTicksLeft: 200, snareSpeedMult: 0.35, maxDelta: 0.2 },
        { label: 'wall breach parity (y=708, #11 snare 54t @ 0.35, tele=60)', startY: 708, teleTicks: 60, snareTicksLeft: 54, snareSpeedMult: 0.35, maxDelta: 1e-4 },
      ] as const;

      for (const tc of parityCases) {
        const res = runRealSimLunge(tc);
        expect(
          res.deltaPx,
          `${tc.label}: pred=${res.predictedY.toFixed(5)} vs actual=${res.actualY.toFixed(5)} (delta=${res.deltaPx.toFixed(5)}px)`,
        ).toBeLessThanOrEqual(tc.maxDelta);
        if (tc.startY === 708) {
          expect(res.actualY, 'real stepSim reaches wall at y=820').toBe(DEFENSE_LINE_Y);
          expect(res.predictedY, 'predicted terminus matches wall at y=820').toBe(DEFENSE_LINE_Y);
        }
      }
    });

    it('4. [R70-D1 · P1] preserves 2-arg backward compatibility and sanitizes negative / zero / NaN / Infinity inputs cleanly', () => {
      const mSnare = 1 - (1 - 0.35) * (1 - 0.5 * 0.95);
      const mQuench = 1 - (1 - 0.62) * (1 - 0.5 * 0.95);

      // 2-arg backward-compatible constant-mult behavior (omitting telegraphTicksLeft & durationSec)
      expect(computeBossLungeSnareMult(null, 0.95)).toBe(1);
      expect(computeBossLungeSnareMult(undefined, 0.95)).toBe(1);
      expect(computeBossLungeSnareMult({ snareTicksLeft: 0, snareSpeedMult: 0.35, kbResist: 0.75 }, 0.95)).toBe(1);
      expect(
        computeBossLungeSnareMult({ snareTicksLeft: 12, snareSpeedMult: 0.35, kbResist: 0.75 }, 0.95),
      ).toBeCloseTo(mSnare, 8);
      expect(
        computeBossLungeSnareMult({ quenchSlowTicksLeft: 12, quenchSlowSpeedMult: 0.62, kbResist: 0.75 }, 0.95),
      ).toBeCloseTo(mQuench, 8);
      expect(
        computeBossLungeSnareMult(
          {
            snareTicksLeft: 12,
            snareSpeedMult: 0.35,
            quenchSlowTicksLeft: 12,
            quenchSlowSpeedMult: 0.62,
            kbResist: 0.75,
          },
          0.95,
        ),
      ).toBeCloseTo(Math.min(mSnare, mQuench), 8);

      // Non-finite, negative, zero, and overflow inputs MUST stay finite in [0.01, 1]
      const sampleAsher = {
        snareTicksLeft: 40,
        snareSpeedMult: 0.35,
        quenchSlowTicksLeft: 50,
        quenchSlowSpeedMult: 0.62,
        kbResist: 0.75,
      };
      const edgeResults = [
        computeBossLungeSnareMult(sampleAsher, 0.95, Number.NaN, 1.1),
        computeBossLungeSnareMult(sampleAsher, 0.95, Number.POSITIVE_INFINITY, 1.1),
        computeBossLungeSnareMult(sampleAsher, 0.95, Number.NEGATIVE_INFINITY, 1.1),
        computeBossLungeSnareMult(sampleAsher, 0.95, -20, 1.1),
        computeBossLungeSnareMult(sampleAsher, 0.95, 60, Number.NaN),
        computeBossLungeSnareMult(sampleAsher, 0.95, 60, 0),
        computeBossLungeSnareMult(sampleAsher, 0.95, 60, -1.5),
        computeBossLungeSnareMult(sampleAsher, 0.95, 60, Number.POSITIVE_INFINITY),
        computeBossLungeSnareMult(sampleAsher, 0.95, 60, 1e308),
        computeBossLungeSnareMult(
          {
            snareTicksLeft: Number.NaN,
            snareSpeedMult: Number.NaN,
            quenchSlowTicksLeft: Number.POSITIVE_INFINITY,
            quenchSlowSpeedMult: -3,
            kbResist: Number.NaN,
          },
          Number.NaN,
          60,
          1.1,
        ),
      ];
      for (const val of edgeResults) {
        expect(Number.isFinite(val), `sanitized mult (${String(val)}) must be finite`).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0.01);
        expect(val).toBeLessThanOrEqual(1);
      }

      // Negative finite telegraphTicksLeft clamps to 0 -> 40t snare + 49t quench over 66t surge
      const expectedNegTele = (40 * mSnare + 9 * mQuench + 17 * 1.0) / 66;
      expect(computeBossLungeSnareMult(sampleAsher, 0.95, -20, 1.1)).toBeCloseTo(expectedNegTele, 8);
    });
  });

  describe('Commit #78B: R38-2/4/5/6/7 Scene Quality, WCAG Backing & O(1) Hot-Path Closure', () => {
    const makeCountingAsherProxyR38 = (
      raw: Asher[],
    ): { proxy: Asher[]; getReads: () => number; resetReads: () => void } => {
      let reads = 0;
      const proxy = new Proxy(raw, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            reads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return {
        proxy,
        getReads: () => reads,
        resetReads: () => {
          reads = 0;
        },
      };
    };

    const makeDirectHitProjectile = (id: number, x: number, y: number, damage: number): Projectile => ({
      id,
      weaponId: 'rapid-cannon',
      x,
      y,
      prevX: x,
      prevY: y + 6,
      vx: 0,
      vy: -240,
      radius: 10,
      damage,
      baseDamage: damage,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 10,
      delivery: 'rapid_stream',
    });

    const compositeOverHex = (fgHex: number, alpha: number, bgHex: number): number => {
      const a = Math.max(0, Math.min(1, alpha));
      const fr = (fgHex >> 16) & 0xff;
      const fg = (fgHex >> 8) & 0xff;
      const fb = fgHex & 0xff;
      const br = (bgHex >> 16) & 0xff;
      const bg = (bgHex >> 8) & 0xff;
      const bb = bgHex & 0xff;
      const r = Math.round(fr * a + br * (1 - a));
      const g = Math.round(fg * a + bg * (1 - a));
      const b = Math.round(fb * a + bb * (1 - a));
      return (r << 16) | (g << 8) | b;
    };

    const contrastBetweenHex = (hexA: number, hexB: number): number => {
      const la = relativeLuminance(hexA);
      const lb = relativeLuminance(hexB);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    it('1. [R38-2 · P2] resyncs Top Boss HP Bar HP/shield/kill-drain on Frame 0 during phase-transition crit hitstop, standard Boss-kill 115ms hitstop, and climax Boss-kill 145ms hitstop without double warning horn', () => {
      // 1A. Phase transition (T20 Ashencrown F1 -> F2 grants shield + crit hitstop) updates bar HP & shield on Frame 0
      const sPhase = attachSceneMocks(new AshtideScene(), true);
      const phaseInternals = sPhase as unknown as {
        soundEngine: { playBossWarningHorn: (tide?: number) => boolean };
        bossBarHpLabel: { text: string };
        hitstopController: { isFrozen: boolean; remainingMs: number };
      };
      sPhase.sim.phase = 'combat';
      sPhase.sim.tide = 20;
      sPhase.sim.tideState.pendingSpawns = [];
      sPhase.sim.tideState.totalToSpawn = 1;
      sPhase.sim.tideState.spawnedCount = 1;
      sPhase.sim.tideState.bossWarningEmitted = true;
      sPhase.sim.turret.fireCooldown = 9999;
      sPhase.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const crownDef = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
      const p1 = crownDef.phases[0]!;
      const crown = makeAshencrownAsher({
        id: 7851,
        formIndex: 1,
        x: 270,
        y: 260,
        hp: 4770,
        maxHp: 7200,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: p1.armorHardness,
        baseHardness: p1.armorHardness,
        entranceComplete: true,
        phaseTransitionTicks: 0,
      });
      sPhase.sim.ashers = [crown];

      // Establish baseline Frame -1 (no impact yet)
      sPhase.update(1000, 16);
      const barBeforePhase = sPhase.bossPresentation.getState().bar;
      expect(barBeforePhase.formIndex).toBe(1);
      expect(barBeforePhase.hpCurrent).toBe(4770);
      expect(barBeforePhase.shieldCurrent).toBe(0);

      const hornSpy = vi.spyOn(phaseInternals.soundEngine, 'playBossWarningHorn');

      // Frame 0: bullet crosses 66% phase threshold (4752) -> boss_phase_change + crit hitstop
      sPhase.sim.turret.fireCooldown = 9999;
      sPhase.sim.projectiles = [makeDirectHitProjectile(9851, crown.x, crown.y, 120)];
      sPhase.update(1017, 17);

      expect(crown.formIndex, 'stepSim transitioned Ashencrown to Form 2').toBe(2);
      expect(crown.hp, 'stepSim clamped Ashencrown HP to <= 4752 phase floor').toBeLessThanOrEqual(4752);
      expect(crown.hp, 'stepSim reduced Ashencrown HP below pre-step 4770').toBeLessThan(4770);
      expect(crown.shield, 'stepSim granted Form 2 phase shield').toBeGreaterThan(0);
      expect(phaseInternals.hitstopController.isFrozen, 'Frame 0 entered crit hitstop').toBe(true);

      const barFrame0Phase = sPhase.bossPresentation.getState().bar;
      expect(barFrame0Phase.formIndex, 'Frame 0 formIndex === 2').toBe(2);
      expect(barFrame0Phase.hpCurrent, 'Frame 0 bar.hpCurrent synced to post-step HP (not stale 4770)').toBeCloseTo(
        crown.hp,
        3,
      );
      expect(barFrame0Phase.hpRatio, 'Frame 0 bar.hpRatio synced to post-step HP ratio').toBeCloseTo(
        crown.hp / crown.maxHp,
        5,
      );
      expect(barFrame0Phase.shieldCurrent, 'Frame 0 bar.shieldCurrent synced to granted shield (not stale 0)').toBeCloseTo(
        crown.shield,
        3,
      );
      expect(barFrame0Phase.shieldMax, 'Frame 0 bar.shieldMax synced to post-step maxShield').toBeCloseTo(
        crown.maxShield,
        3,
      );
      expect(barFrame0Phase.shieldRatio, 'Frame 0 bar.shieldRatio synced to 1.0').toBeCloseTo(1, 5);
      expect(barFrame0Phase.phaseFlashAlpha, 'Frame 0 preserves full phase-flash peak (dt=0)').toBeCloseTo(
        PHASE_FLASH_MAX_ALPHA,
        5,
      );
      expect(phaseInternals.bossBarHpLabel.text, 'Frame 0 HUD label renders granted shield immediately').toContain(
        `[盾 ${Math.ceil(crown.shield)}]`,
      );
      expect(hornSpy, 'zero-dt post-step resync MUST NOT double-play warning horn').not.toHaveBeenCalled();
      hornSpy.mockRestore();

      // 1B. Standard Boss kill (T5 Ironspine + surviving crawler keeps phase === combat) enters kill-drain at 0 HP on Frame 0
      const sKill = attachSceneMocks(new AshtideScene(), true);
      const killInternals = sKill as unknown as {
        hitstopController: { isFrozen: boolean; remainingMs: number };
      };
      sKill.sim.phase = 'combat';
      sKill.sim.tide = 5;
      sKill.sim.tideState.pendingSpawns = [];
      sKill.sim.tideState.totalToSpawn = 2;
      sKill.sim.tideState.spawnedCount = 2;
      sKill.sim.tideState.bossWarningEmitted = true;
      sKill.sim.turret.fireCooldown = 9999;
      sKill.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const iron = makeIronspineAsher({
        id: 7852,
        formIndex: 3,
        x: 270,
        y: 260,
        hp: 25,
        maxHp: 560,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        baseHardness: 0,
        entranceComplete: true,
        phaseTransitionTicks: 0,
      });
      const survivingCrawler: Asher = {
        ...makeTetheredHusk(7853, 99999, 140, 340),
        kind: 'ash-dragger',
        archetype: 'crawler',
        hp: 100,
        maxHp: 100,
        summonerBossId: undefined,
      };
      sKill.sim.ashers = [iron, survivingCrawler];

      sKill.update(2000, 16);
      expect(sKill.bossPresentation.getState().bar.hpCurrent).toBe(25);

      sKill.sim.turret.fireCooldown = 9999;
      sKill.sim.projectiles = [makeDirectHitProjectile(9852, iron.x, iron.y, 120)];
      sKill.update(2017, 17);

      expect(sKill.sim.phase, 'tide stays combat with surviving crawler').toBe('combat');
      expect(killInternals.hitstopController.isFrozen, 'Frame 0 entered 115ms boss_kill hitstop').toBe(true);
      expect(killInternals.hitstopController.remainingMs).toBeCloseTo(BOSS_KILL_HITSTOP_MS, 2);

      const barFrame0Kill = sKill.bossPresentation.getState().bar;
      expect(barFrame0Kill.visible, 'Frame 0 kill-drain keeps bar visible').toBe(true);
      expect(barFrame0Kill.alpha, 'Frame 0 kill-drain starts at full alpha=1 (zero-dt resync)').toBeCloseTo(1, 5);
      expect(barFrame0Kill.hpCurrent, 'Frame 0 bar.hpCurrent drops to 0 (not stale 25)').toBe(0);
      expect(barFrame0Kill.hpRatio, 'Frame 0 bar.hpRatio drops to 0').toBe(0);
      expect(barFrame0Kill.hpTrailRatio, 'Frame 0 preserves pre-kill HP trail').toBeGreaterThan(0);
      expect(barFrame0Kill.shieldCurrent, 'Frame 0 shieldCurrent === 0').toBe(0);

      // 1C. Climax Boss kill (T20 Ashencrown -> victory holdingClimaxOutro + 145ms hitstop) resyncs to 0 HP & clears Law badge on Frame 0
      const sClimax = attachSceneMocks(new AshtideScene(), true);
      const climaxInternals = sClimax as unknown as {
        bossLawBadgeVisible: boolean;
        hitstopController: { isFrozen: boolean; remainingMs: number };
      };
      sClimax.sim.phase = 'combat';
      sClimax.sim.tide = 20;
      sClimax.sim.totalTides = 20;
      sClimax.sim.tideState.pendingSpawns = [];
      sClimax.sim.tideState.totalToSpawn = 1;
      sClimax.sim.tideState.spawnedCount = 1;
      sClimax.sim.tideState.bossWarningEmitted = true;
      sClimax.sim.turret.fireCooldown = 9999;
      sClimax.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const climaxCrown = makeAshencrownAsher({
        id: 7854,
        formIndex: 3,
        x: 270,
        y: 260,
        hp: 25,
        maxHp: 7200,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        baseHardness: 0,
        entranceComplete: true,
        phaseTransitionTicks: 0,
      });
      sClimax.sim.ashers = [climaxCrown];

      sClimax.update(3000, 16);
      expect(sClimax.bossPresentation.getState().bar.hpCurrent).toBe(25);
      expect(climaxInternals.bossLawBadgeVisible).toBe(true);

      sClimax.sim.turret.fireCooldown = 9999;
      sClimax.sim.projectiles = [makeDirectHitProjectile(9854, climaxCrown.x, climaxCrown.y, 120)];
      sClimax.update(3017, 17);

      expect(sClimax.sim.phase, 'T20 Ashencrown kill enters victory phase').toBe('victory');
      expect(sClimax.climaxVictoryOutro.isHoldingSettlement(), 'Climax victory holds settlement for 3-act outro').toBe(
        true,
      );
      expect(climaxInternals.hitstopController.isFrozen, 'Frame 0 entered 145ms climax hitstop').toBe(true);
      expect(climaxInternals.hitstopController.remainingMs).toBeCloseTo(BOSS_CLIMAX_KILL_HITSTOP_MS, 2);

      const barFrame0Climax = sClimax.bossPresentation.getState().bar;
      expect(barFrame0Climax.visible, 'Climax Frame 0 kill-drain keeps bar visible').toBe(true);
      expect(barFrame0Climax.alpha, 'Climax Frame 0 kill-drain starts at alpha=1').toBeCloseTo(1, 5);
      expect(barFrame0Climax.hpCurrent, 'Climax Frame 0 bar.hpCurrent drops to 0 (not stale 25)').toBe(0);
      expect(barFrame0Climax.hpRatio, 'Climax Frame 0 bar.hpRatio drops to 0').toBe(0);
      expect(climaxInternals.bossLawBadgeVisible, 'Climax Frame 0 clears Live Law Badge').toBe(false);
    });

    it('2. [R38-4 · P1] backs lunge_surge chevrons with 0x0d1015@0.85 on WebGL & Canvas2D for WCAG >= 3.0:1 across asphalt/centerline/burn+wash, 8-tier monotonic luminance, and strict top/bottom clearance', () => {
      const cx = 270;
      const cy = 260;

      // 2A. WebGL: zero strokePath/strokeRect; 0x0d1015@0.85 dark backing triangles emitted strictly BEFORE bright chevron triangles
      const sGl = attachSceneMocks(new AshtideScene(), true);
      sGl.sim.phase = 'combat';
      sGl.sim.tide = 5;
      sGl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const ironGl = makeIronspineAsher({
        id: 7860,
        formIndex: 3,
        x: cx,
        y: cy,
        radius: 44,
        speed: 48,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      const rGl = computeBossVisualRadius(ironGl.radius);
      const expectedChargeColorGl = (() => {
        const ct = 0.35 + 0.5 * 0.65;
        const cr = Math.round(0xfb + (0xf8 - 0xfb) * ct);
        const cg = Math.round(0x92 + (0x71 - 0x92) * ct);
        const cb = Math.round(0x3c + (0x71 - 0x3c) * ct);
        return (cr << 16) | (cg << 8) | cb;
      })();

      sGl.worldGfx.clear();
      sGl.drawAsher(sGl.worldGfx, ironGl, cx, cy, 1, 'elite', true);
      expect(sGl.worldGfx.strokePathCount, 'WebGL lunge_surge chevrons emit 0 strokePath').toBe(0);
      expect(sGl.worldGfx.strokeRectCount, 'WebGL lunge_surge chevrons emit 0 strokeRect').toBe(0);

      const indexedChevBackTris = sGl.worldGfx.ops
        .map((op, idx) => ({ op, idx }))
        .filter(
          ({ op }) =>
            op.op === 'tri' &&
            op.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(op.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            Math.min(op.y ?? 0, op.y1 ?? 0, op.y2 ?? 0) > cy + rGl + 16,
        );
      const indexedChevBrightTris = sGl.worldGfx.ops
        .map((op, idx) => ({ op, idx }))
        .filter(
          ({ op }) =>
            op.op === 'tri' &&
            op.color === expectedChargeColorGl &&
            Math.min(op.y ?? 0, op.y1 ?? 0, op.y2 ?? 0) > cy + rGl + 16,
        );
      expect(indexedChevBrightTris.length, '3 chevrons -> 12 bright triangles').toBe(12);
      expect(indexedChevBackTris.length, '3 chevrons -> 12 dark 0x0d1015@0.85 backing triangles').toBe(12);

      // Verify per-chevron backing-before-bright ordering (4 dark tris strictly before 4 bright tris for each chevron)
      for (let c = 0; c < 3; c += 1) {
        const lastBackIdx = indexedChevBackTris[c * 4 + 3]!.idx;
        const firstBrightIdx = indexedChevBrightTris[c * 4]!.idx;
        expect(
          lastBackIdx,
          `WebGL chevron ${c}: all 4 dark backing tris precede bright foreground tris`,
        ).toBeLessThan(firstBrightIdx);
      }

      // 2B. Canvas2D: dark backing lineStyle (width > 2.8, 0x0d1015 @ 0.85) strictly BEFORE each 2.8px bright chevron stroke
      const s2d = attachSceneMocks(new AshtideScene(), false);
      s2d.sim.phase = 'combat';
      s2d.sim.tide = 5;
      s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s2d.worldGfx.clear();
      s2d.drawAsher(s2d.worldGfx, ironGl, cx, cy, 1, 'elite', true);

      const indexed2dBack = s2d.worldGfx.lineCalls
        .map((call, idx) => ({ call, idx }))
        .filter(
          ({ call }) =>
            call.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(call.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            call.width >= 4.4 &&
            call.width <= 5.2,
        );
      const indexed2dBright = s2d.worldGfx.lineCalls
        .map((call, idx) => ({ call, idx }))
        .filter(({ call }) => Math.abs(call.width - 2.8) < 0.05 && call.color === expectedChargeColorGl);
      expect(indexed2dBright.length, 'Canvas2D emits 3 bright 2.8px chevrons').toBe(3);
      expect(indexed2dBack.length, 'Canvas2D emits 3 matching dark backing chevrons').toBe(3);
      for (let c = 0; c < 3; c += 1) {
        expect(
          indexed2dBack[c]!.idx,
          `Canvas2D chevron ${c}: dark backing precedes 2.8px bright stroke`,
        ).toBeLessThan(indexed2dBright[c]!.idx);
      }

      // 2C. WCAG 1.4.11 >= 3.0:1 across asphalt (#25282f), centerline (#685434), burn zone (#bc8025) + wash AND 8-tier monotonicity
      const surfaces = [
        { name: 'asphalt', hex: 0x25282f },
        { name: 'centerline', hex: 0x685434 },
        { name: 'burn', hex: 0xbc8025 },
      ] as const;
      const flashTiers = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1] as const;
      const observedByTier = new Map<number, Array<{ color: number; alpha: number }>>();
      for (const tier of flashTiers) {
        s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier > 0, flashIntensity: tier };
        s2d.worldGfx.clear();
        const onsetBoss = makeIronspineAsher({
          id: 7861,
          formIndex: 3,
          x: cx,
          y: cy,
          radius: 44,
          speed: 48,
          entranceComplete: true,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 60,
          telegraphTotalTicks: 60,
        });
        s2d.drawAsher(s2d.worldGfx, onsetBoss, cx, cy, 1, 'elite', true);
        const brightCalls = s2d.worldGfx.lineCalls.filter((l) => Math.abs(l.width - 2.8) < 0.05);
        const backCalls = s2d.worldGfx.lineCalls.filter(
          (l) =>
            l.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(l.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            l.width >= 4.4 &&
            l.width <= 5.2,
        );
        expect(brightCalls.length, `tier=${tier}: 3 bright chevrons`).toBe(3);
        expect(backCalls.length, `tier=${tier}: 3 dark backing chevrons`).toBe(3);
        observedByTier.set(tier, brightCalls.map((l) => ({ color: l.color, alpha: l.alpha })));
      }
      for (const surf of surfaces) {
        for (const washHex of [0xf97316, 0xfb7185] as const) {
          for (let c = 0; c < 3; c += 1) {
            let prevLum = -1;
            for (const tier of flashTiers) {
              const washAlpha =
                washHex === 0xfb7185
                  ? tier > 0
                    ? 0.16 + 0.03 * tier
                    : 0.13
                  : tier > 0
                    ? 0.13 + 0.03 * tier
                    : 0.11;
              const surfWithWash = compositeOverHex(washHex, washAlpha, surf.hex);
              const backedBg = compositeOverHex(BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA, surfWithWash);
              const sample = observedByTier.get(tier)![c]!;
              const fgComposite = compositeOverHex(sample.color, sample.alpha, backedBg);
              const cr = contrastBetweenHex(fgComposite, backedBg);
              expect(
                cr,
                `${surf.name}+wash(${washHex.toString(16)}) chev=${c} tier=${tier}: backed CR (${cr.toFixed(2)}) >= 3.0`,
              ).toBeGreaterThanOrEqual(3.0);
              const lum = relativeLuminance(fgComposite);
              expect(
                lum,
                `${surf.name}+wash(${washHex.toString(16)}) chev=${c} tier=${tier}: monotonic luminance`,
              ).toBeGreaterThanOrEqual(prevLum - 1e-6);
              prevLum = lum;
            }
          }
        }
      }

      // 2D. Strict vertical clearance of BOTH dark backing & bright triangles:
      //     (i) Top clears Charge-Interrupt Arc outer rim; (ii) Wall-danger clears alertBackY=811.0; (iii) Non-wall clears barBackY=frontY-4.5
      sGl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      for (const wallCy of [716, 718, 720, 722, 724] as const) {
        const wallBoss = makeIronspineAsher({
          id: 7862 + wallCy,
          formIndex: 3,
          x: cx,
          y: wallCy,
          radius: 44,
          speed: 48,
          entranceComplete: true,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
        });
        const arcOuterMaxY = wallCy + (44 + 24) + 8.5 * 0.5 + 1.6;
        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, wallBoss, cx, wallCy, 1, 'elite', true);
        const backTris = sGl.worldGfx.ops.filter(
          (o) =>
            o.op === 'tri' &&
            o.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(o.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            Math.min(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0) > wallCy + 44 + 16,
        );
        expect(backTris.length, `wallCy=${wallCy}: renders backed chevron`).toBeGreaterThanOrEqual(4);
        for (const tri of backTris) {
          expect(Math.min(tri.y!, tri.y1!, tri.y2!), `wallCy=${wallCy}: dark backing clears arcOuterMaxY`).toBeGreaterThan(
            arcOuterMaxY,
          );
          expect(Math.max(tri.y!, tri.y1!, tri.y2!), `wallCy=${wallCy}: dark backing clears alertBackY=811.0`).toBeLessThan(
            811.0,
          );
        }
      }

      // Non-wall worst-case sweep: dark backing stays strictly above Pass-1 barBackY = terminusFrontY - 4.5
      for (const speed of [28, 30, 34, 36, 40] as const) {
        const bfNonWall = makeBreachfangAsher({
          id: 7880 + speed,
          formIndex: 1,
          x: cx,
          y: 280,
          radius: 49,
          speed,
          entranceComplete: true,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: 30,
          telegraphTotalTicks: 60,
        });
        const termC = computeBossLungeTerminusY(280, 49, speed, 2.2, 0.9, DEFENSE_LINE_Y);
        const barBackY = Math.min(DEFENSE_LINE_Y, termC + 49) - 4.5;
        const arcOuterMaxY = 280 + Math.max(49 + 24, Math.ceil(49 * 1.48 + 7)) + 6.5 * 0.5 + 1.6;
        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, bfNonWall, cx, 280, 1, 'elite', true);
        const backTris = sGl.worldGfx.ops.filter(
          (o) =>
            o.op === 'tri' &&
            o.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(o.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
            Math.min(o.y ?? 0, o.y1 ?? 0, o.y2 ?? 0) > 280 + 49 + 16,
        );
        expect(backTris.length, `BfP1 speed=${speed}: renders backed chevron`).toBeGreaterThanOrEqual(4);
        for (const tri of backTris) {
          expect(Math.min(tri.y!, tri.y1!, tri.y2!), `BfP1 speed=${speed}: dark backing clears arcOuterMaxY`).toBeGreaterThan(
            arcOuterMaxY,
          );
          expect(Math.max(tri.y!, tri.y1!, tri.y2!), `BfP1 speed=${speed}: dark backing clears barBackY`).toBeLessThan(
            barBackY,
          );
        }
      }
    });

    it('3. [R38-5 · P1] renderWorld() short-circuits isBossCorridorActive(this.sim) when bossWarn.warningActive is false (0 redundant 200-asher scans)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      s.sim.phase = 'combat';
      s.sim.tide = 16;
      s.sim.tick = 600;
      s.sim.tideState.bossWarningTicksLeft = 0;
      s.sim.tideState.bossWarningName = '';
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const rawAshers: Asher[] = Array.from({ length: 200 }, (_, idx) => ({
        ...makeTetheredHusk(7890 + idx, 99999, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const tracked = makeCountingAsherProxyR38(rawAshers);
      s.sim.ashers = tracked.proxy;

      // Ensure bossWarn.warningActive === false
      s.updateVisualEffects(16, 0, 0);
      expect(s.bossPresentation.getState().warning.warningActive).toBe(false);

      // Baseline with bossWarningEmitted = true (already skips isBossCorridorActive)
      s.sim.tideState.bossWarningEmitted = true;
      tracked.resetReads();
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const readsWithShortCircuit = tracked.getReads();

      // Normal 0-boss frame (bossWarningEmitted = false, bossWarn.warningActive = false): MUST NOT pay +200 isBossCorridorActive scan!
      s.sim.tideState.bossWarningEmitted = false;
      tracked.resetReads();
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const readsNormalZeroBoss = tracked.getReads();

      expect(
        readsNormalZeroBoss - readsWithShortCircuit,
        'renderWorld() performs 0 extra isBossCorridorActive element reads when bossWarn.warningActive === false',
      ).toBe(0);
    });

    it('4. [R38-6 · P1] detectBossShieldTetherSnaps does 0 scans on 0-kill ticks, 0 scans on 0-boss kill ticks (warm cache), and O(1) check on single-Boss kill ticks while preserving Veilcaster snap VFX & multi-boss fallback', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveActiveRuleOverrideCached: () => { kind: string } | null;
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
        sweepCalloutLabel: { text: string; visible: boolean };
      };
      s.sim.phase = 'combat';
      s.sim.tide = 16;
      s.sim.tick = 700;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // 4A & 4B: 200 non-boss ashers (including 1 special fissure-husk so preStepAsherById.size > 0)
      const rawNonBoss: Asher[] = Array.from({ length: 200 }, (_, idx) => ({
        ...makeTetheredHusk(7900 + idx, 99999, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: idx === 0 ? 'fissure-husk' : 'ash-dragger',
        archetype: idx === 0 ? 'splitter' : 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const trackedNonBoss = makeCountingAsherProxyR38(rawNonBoss);
      s.sim.ashers = trackedNonBoss.proxy;
      s.capturePreStepAsherSnapshots();
      expect(s.preStepAsherById.size).toBeGreaterThan(0);

      // 4A. 0-kill combat tick with non-kill event: detectBossShieldTetherSnaps MUST NOT scan 200 ashers (0 reads!)
      internals.resolveActiveRuleOverrideCached();
      trackedNonBoss.resetReads();
      s.consumeSimEvents([
        {
          type: 'fire',
          tick: 700,
          weaponId: 'rapid-cannon',
          muzzleX: 270,
          muzzleY: 820,
          angle: -Math.PI / 2,
          heatRatio: 0.06,
        },
      ]);
      expect(trackedNonBoss.getReads(), '0-kill combat tick performs 0 ashers reads in detectBossShieldTetherSnaps').toBe(0);

      // 4B. 0-boss kill tick with warm boss cache: 0 linear scans!
      internals.resolveActiveRuleOverrideCached();
      trackedNonBoss.resetReads();
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 700,
          targetId: 7901,
          kind: 'ash-dragger',
          x: 128,
          y: 180,
          radius: 12,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 4,
        } as SimEvent,
      ]);
      expect(
        trackedNonBoss.getReads(),
        '0-boss kill tick with warm cache performs 0 linear scans in detectBossShieldTetherSnaps',
      ).toBe(0);

      // 4C. Single-Boss Veilcaster at tail of 200-asher array: O(1) tether-snap check + full snap VFX & callout
      s.sim.tide = 10;
      s.sim.tick = 701;
      const veil = makeVeilcasterAsher({
        id: 7950,
        formIndex: 1,
        x: 270,
        y: 260,
        activeTetherCount: 2,
      });
      const escort1 = makeTetheredHusk(7951, veil.id, 180, 310);
      const escort2 = makeTetheredHusk(7952, veil.id, 360, 310);
      const fodder: Asher[] = Array.from({ length: 197 }, (_, idx) => ({
        ...makeTetheredHusk(7960 + idx, 99999, 90 + (idx % 10) * 38, 220 + Math.floor(idx / 10) * 24),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const rawSingleBoss: Asher[] = [...fodder, escort1, escort2, veil];
      s.sim.ashers = rawSingleBoss;
      s.capturePreStepAsherSnapshots();

      // Simulate escort1 killed & compacted; prime warm boss cache at tick 702
      s.sim.tick = 702;
      veil.activeTetherCount = 1;
      const postKillRaw: Asher[] = [...fodder, escort2, veil];
      const trackedSingleBoss = makeCountingAsherProxyR38(postKillRaw);
      s.sim.ashers = trackedSingleBoss.proxy;
      internals.resolveActiveRuleOverrideCached();
      for (const ring of internals.impactRings) ring.active = false;

      trackedSingleBoss.resetReads();
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 702,
          targetId: escort1.id,
          kind: escort1.kind,
          x: escort1.x,
          y: escort1.y,
          radius: escort1.radius,
          angle: -Math.PI / 2,
          overkillDamage: 8,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 8,
        } as SimEvent,
      ]);
      expect(
        trackedSingleBoss.getReads(),
        'single-Boss kill tick with warm cache stays O(1) (<= 3 reads vs 200+ pre-R38-6)',
      ).toBeLessThanOrEqual(3);
      expect(
        internals.impactRings.some((r) => r.active && Math.abs(r.x - escort1.x) < 1 && r.color === 0x7dd3fc),
        'single-Boss O(1) path still spawns tether snap shatter ring',
      ).toBe(true);
      expect(internals.sweepCalloutLabel.text, 'single-Boss O(1) path still shows tether break callout').toBe(
        '链结击破 · 余1链',
      );

      // 4D. Multi-Boss [Ironspine (no tether, idx 0), Veilcaster (2 -> 1 tether, idx 1)] still snaps Veilcaster tether
      s.sim.tick = 703;
      const ironOther = makeIronspineAsher({ id: 7990, x: 180, y: 250 });
      veil.activeTetherCount = 2;
      const escort3 = makeTetheredHusk(7991, veil.id, 340, 320);
      s.sim.ashers = [ironOther, veil, escort2, escort3];
      s.capturePreStepAsherSnapshots();
      s.sim.tick = 704;
      veil.activeTetherCount = 1;
      s.sim.ashers = [ironOther, veil, escort2];
      internals.resolveActiveRuleOverrideCached();
      for (const ring of internals.impactRings) ring.active = false;
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 704,
          targetId: escort3.id,
          kind: escort3.kind,
          x: escort3.x,
          y: escort3.y,
          radius: escort3.radius,
          angle: -Math.PI / 2,
          overkillDamage: 8,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 8,
        } as SimEvent,
      ]);
      expect(
        internals.impactRings.some((r) => r.active && Math.abs(r.x - escort3.x) < 1 && r.color === 0x7dd3fc),
        'multi-Boss fallback still detects Veilcaster tether snap when Veilcaster is Boss #2',
      ).toBe(true);
    });

    it('5. [R38-7 · P2] capturePreStepAsherSnapshots eliminates redundant 200-asher hasClimaxBoss Loop 1 on 0-boss & 1-boss ticks while preserving climax phantom capture on single & multi-boss tides', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        resolveActiveRuleOverrideCached: () => { kind: string } | null;
        preStepAsherCount: number;
      };
      s.sim.phase = 'combat';
      s.sim.tide = 16;
      s.sim.tick = 800;

      // 5A. 0-boss 200 crawlers with warm cache -> single 200-element pass (0 Loop 1 reads!)
      const rawZeroBoss: Asher[] = Array.from({ length: 200 }, (_, idx) => ({
        ...makeTetheredHusk(8100 + idx, 99999, 90 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 26),
        kind: 'ash-dragger',
        archetype: 'crawler',
        radius: 12,
        summonerBossId: undefined,
      }));
      const trackedZero = makeCountingAsherProxyR38(rawZeroBoss);
      s.sim.ashers = trackedZero.proxy;
      internals.resolveActiveRuleOverrideCached();

      trackedZero.resetReads();
      s.capturePreStepAsherSnapshots();
      expect(
        trackedZero.getReads(),
        '0-boss warm capturePreStepAsherSnapshots reads 200 elements ONCE (not 400 with redundant Loop 1)',
      ).toBe(200);
      expect(internals.preStepAsherCount, '0-boss skips ordinary crawlers in preStepAsherPool').toBe(0);

      // 5B. 1-boss non-climax Ironspine + 199 crawlers with warm cache -> 201 reads (1 O(1) cache check + 200 Loop 2)
      s.sim.tide = 5;
      s.sim.tick = 801;
      const iron = makeIronspineAsher({ id: 8199, x: 270, y: 260 });
      const rawOneNonClimax: Asher[] = [...rawZeroBoss.slice(0, 199), iron];
      const trackedOneNonClimax = makeCountingAsherProxyR38(rawOneNonClimax);
      s.sim.ashers = trackedOneNonClimax.proxy;
      internals.resolveActiveRuleOverrideCached();

      trackedOneNonClimax.resetReads();
      s.capturePreStepAsherSnapshots();
      expect(
        trackedOneNonClimax.getReads(),
        '1-boss non-climax warm capturePreStepAsherSnapshots reads <= 201 elements (not 400)',
      ).toBeLessThanOrEqual(201);
      expect(internals.preStepAsherCount, 'non-climax Boss captures only the Boss (not routine crawlers)').toBe(1);

      // 5C. 1-boss climax Ashencrown + 60 crawlers with warm cache -> <= 62 reads AND captures capped 48 routine crawlers for climax phantoms
      s.sim.tide = 20;
      s.sim.tick = 802;
      const crown = makeAshencrownAsher({ id: 8200, x: 270, y: 260 });
      const rawOneClimax: Asher[] = [...rawZeroBoss.slice(0, 60), crown];
      const trackedOneClimax = makeCountingAsherProxyR38(rawOneClimax);
      s.sim.ashers = trackedOneClimax.proxy;
      internals.resolveActiveRuleOverrideCached();

      trackedOneClimax.resetReads();
      s.capturePreStepAsherSnapshots();
      expect(
        trackedOneClimax.getReads(),
        '1-boss climax warm capturePreStepAsherSnapshots reads <= 62 elements (not 122)',
      ).toBeLessThanOrEqual(62);
      expect(internals.preStepAsherCount, 'climax Boss captures Boss + 48 capped routine crawlers for banished phantoms').toBe(49);

      // 5D. Multi-Boss [Ironspine (idx 0), Ashencrown (idx 1)] + 10 crawlers -> detects Ashencrown & captures all 10 routine crawlers
      s.sim.tick = 803;
      s.sim.ashers = [iron, crown, ...rawZeroBoss.slice(0, 10)];
      internals.resolveActiveRuleOverrideCached();
      s.capturePreStepAsherSnapshots();
      expect(
        internals.preStepAsherCount,
        'multi-boss [Ironspine, Ashencrown] detects climax Boss #2 and captures 2 bosses + 10 routine crawlers',
      ).toBe(12);
    });
  });

  describe('Commit #79A — @tide-juice [R70-F3] 5 Boss FX Dark Backings & heat_flare Cease-Fire Vent-Deflect HUD/FX', () => {
    const TIERS_8 = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1] as const;
    const R70_WORST_SURFACES = [
      { name: 'burn(#bc8025)', hex: 0xbc8025 },
      { name: 'flashWhite(#FFFDF7)', hex: 0xfffdf7 },
      { name: 'asphalt(#25282f)', hex: 0x25282f },
    ] as const;

    const assertBackedContrast = (
      label: string,
      fgHex: number,
      fgAlpha: number,
      backHex: number,
      backAlpha: number,
    ): void => {
      for (const surf of R70_WORST_SURFACES) {
        const backedBg = blendOverBg(backHex, backAlpha, surf.hex);
        const fgComp = blendOverBg(fgHex, fgAlpha, backedBg);
        const crFgVsBack = wcagContrastRatio(fgComp, backedBg);
        expect(
          crFgVsBack,
          `${label} on ${surf.name}: fg-over-backing CR (${crFgVsBack.toFixed(2)}) >= 3.0`,
        ).toBeGreaterThanOrEqual(3.0);
        if (surf.hex === 0xbc8025 || surf.hex === 0xfffdf7) {
          const crBackVsSurf = wcagContrastRatio(backedBg, surf.hex);
          expect(
            crBackVsSurf,
            `${label} on ${surf.name}: dark-backing-vs-surface CR (${crBackVsSurf.toFixed(2)}) >= 3.0`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    };

    it('1. [R70-F3 #1] Ashencrown 3-Law rotating astral rings (F1/F2/F3), orbital nodes, mid arcs & F3 inner halo render 0x0d1015 dark backing on WebGL & Canvas2D, pass WCAG >= 3.0:1 over #bc8025 & #FFFDF7, and stay 8-tier monotonic', () => {
      const cx = 270;
      const cy = 320;
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      sGl.sim.tide = 20;
      s2d.sim.phase = 'combat';
      s2d.sim.tide = 20;

      for (const formIndex of [1, 2, 3] as const) {
        const prevLumBySurf = new Map<string, number>();
        let prevNodeLum = -1;
        let prevMidLum = -1;
        let prevInnerLum = -1;

        for (const fi of TIERS_8) {
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: fi > 0,
            flashIntensity: fi,
          };
          const crown = makeAshencrownAsher({
            id: 7900 + formIndex * 10,
            formIndex,
            x: cx,
            y: cy,
            shield: 0,
            maxShield: 0,
            entranceComplete: true,
          });
          sGl.accessibility = a11y;
          s2d.accessibility = a11y;
          (sGl as unknown as { visualTimeMs: number }).visualTimeMs = 1000;
          (s2d as unknown as { visualTimeMs: number }).visualTimeMs = 1000;

          // WebGL: 0 strokePath/strokeRect; dark backing strictly precedes outer arcs, orbital nodes, mid arcs (F2+), and F3 inner halo
          sGl.worldGfx.clear();
          sGl.drawAsher(sGl.worldGfx, crown, cx, cy, 1, 'elite', true);
          expect(sGl.worldGfx.strokePathCount, `F${formIndex} fi=${fi} WebGL 0 strokePath`).toBe(0);
          expect(sGl.worldGfx.strokeRectCount, `F${formIndex} fi=${fi} WebGL 0 strokeRect`).toBe(0);

          const r = computeBossVisualRadius(crown.radius);
          const outerRingR = r + 10;
          const darkAstralTris = sGl.worldGfx.ops
            .map((op, idx) => ({ op, idx }))
            .filter(
              ({ op }) =>
                op.op === 'tri' &&
                op.color === BOSS_RING_BACKING_COLOR &&
                op.alpha >= 0.85 - 1e-4 &&
                Math.hypot(
                  ((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3 - cx,
                  ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3 - cy,
                ) >=
                  r + 2.0,
            );
          // Expected minimum dark backing tris:
          // F1: 3 outer arcs (3*20=60) + 3 orbital nodes (3*4=12) = 72
          // F2: + 4 mid arcs (4*16=64) = 136
          // F3: + 12-seg inner halo (24) = 160
          const expectedMinDarkTris = formIndex === 1 ? 72 : formIndex === 2 ? 136 : 160;
          expect(
            darkAstralTris.length,
            `F${formIndex} fi=${fi}: Ashencrown astral dark backing tris >= ${expectedMinDarkTris}`,
          ).toBeGreaterThanOrEqual(expectedMinDarkTris);

          // Sample outer arc, orbital node, F2+ mid arc, and F3 inner halo directly from WebGL ops and verify ordering + WCAG + monotonicity
          const expectedLawColor = (() => {
            const lerpHex = (c0: number, c1: number, t: number) => {
              const rC = Math.round(((c0 >>> 16) & 255) * (1 - t) + ((c1 >>> 16) & 255) * t);
              const gC = Math.round(((c0 >>> 8) & 255) * (1 - t) + ((c1 >>> 8) & 255) * t);
              const bC = Math.round((c0 & 255) * (1 - t) + (c1 & 255) * t);
              return ((rC << 16) | (gC << 8) | bC) >>> 0;
            };
            if (formIndex === 1) return fi > 0 ? lerpHex(0x5ea3cc, 0x7dd3fc, fi) : 0x5ea3cc;
            if (formIndex === 2) return fi > 0 ? lerpHex(0xd96b1f, 0xf97316, fi) : 0xd96b1f;
            return fi > 0 ? lerpHex(0xdc566a, 0xfb7185, fi) : 0xdc566a;
          })();
          const expectedCrownGold = (() => {
            const rC = Math.round(0xd9 + (0xfb - 0xd9) * fi);
            const gC = Math.round(0x9a + (0xbf - 0x9a) * fi);
            const bC = Math.round(0x24 + (0x24 - 0x24) * fi);
            return fi > 0 ? (((rC << 16) | (gC << 8) | bC) >>> 0) : 0xd99a24;
          })();
          const expectedGoldFlare = (() => {
            const rC = Math.round(0xdc + (0xfd - 0xdc) * fi);
            const gC = Math.round(0xb9 + (0xe0 - 0xb9) * fi);
            const bC = Math.round(0x3a + (0x47 - 0x3a) * fi);
            return fi > 0 ? (((rC << 16) | (gC << 8) | bC) >>> 0) : 0xdcb93a;
          })();

          const firstOuterArcIdx = sGl.worldGfx.ops.findIndex(
            (op) =>
              op.op === 'tri' &&
              op.color === expectedLawColor &&
              Math.abs(
                Math.hypot(((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3 - cx, ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3 - cy) -
                  outerRingR,
              ) < 4,
          );
          expect(firstOuterArcIdx, `F${formIndex} fi=${fi}: outer law arc present`).toBeGreaterThan(0);
          const outerBackOp = sGl.worldGfx.ops[firstOuterArcIdx - 1]!;
          expect(outerBackOp.color, `F${formIndex} fi=${fi}: dark backing immediately precedes outer law arc`).toBe(
            BOSS_RING_BACKING_COLOR,
          );
          const outerArcOp = sGl.worldGfx.ops[firstOuterArcIdx]!;
          assertBackedContrast(
            `Ashencrown F${formIndex} outer arc fi=${fi}`,
            outerArcOp.color,
            outerArcOp.alpha,
            outerBackOp.color,
            outerBackOp.alpha,
          );
          for (const surf of R70_WORST_SURFACES) {
            const backed = blendOverBg(outerBackOp.color, outerBackOp.alpha, surf.hex);
            const lum = relativeLuminance(blendOverBg(outerArcOp.color, outerArcOp.alpha, backed));
            const prev = prevLumBySurf.get(surf.name) ?? -1;
            expect(lum, `F${formIndex} outer arc monotonic on ${surf.name} fi=${fi}`).toBeGreaterThanOrEqual(
              prev - 1e-6,
            );
            prevLumBySurf.set(surf.name, lum);
          }

          // Orbital node check (6-gon disk at outerRingR with crownGold)
          const firstNodeIdx = sGl.worldGfx.ops.findIndex(
            (op) =>
              op.op === 'tri' &&
              op.color === expectedCrownGold &&
              Math.abs(
                Math.hypot(((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3 - cx, ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3 - cy) -
                  outerRingR,
              ) < 4.5,
          );
          expect(firstNodeIdx, `F${formIndex} fi=${fi}: orbital node present`).toBeGreaterThan(0);
          const nodeBackOp = sGl.worldGfx.ops[firstNodeIdx - 1]!;
          expect(nodeBackOp.color, `F${formIndex} fi=${fi}: dark backing immediately precedes orbital node`).toBe(
            BOSS_RING_BACKING_COLOR,
          );
          const nodeOp = sGl.worldGfx.ops[firstNodeIdx]!;
          assertBackedContrast(
            `Ashencrown F${formIndex} orbital node fi=${fi}`,
            nodeOp.color,
            nodeOp.alpha,
            nodeBackOp.color,
            nodeBackOp.alpha,
          );
          const nodeLum = relativeLuminance(
            blendOverBg(nodeOp.color, nodeOp.alpha, blendOverBg(nodeBackOp.color, nodeBackOp.alpha, 0xfffdf7)),
          );
          expect(nodeLum, `F${formIndex} orbital node monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevNodeLum - 1e-6);
          prevNodeLum = nodeLum;

          if (formIndex >= 2) {
            const midRingR = r + 16;
            // Advance past all 3 orbital nodes (3 * (4 back + 4 bright) = 24 tris) before locating the F2+ mid astral arcs
            const firstMidIdx = sGl.worldGfx.ops.findIndex(
              (op, idx) =>
                idx > firstNodeIdx + 20 &&
                op.op === 'tri' &&
                op.color === expectedCrownGold &&
                Math.abs(
                  Math.hypot(((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3 - cx, ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3 - cy) -
                    midRingR,
                ) < 3.0,
            );
            expect(firstMidIdx, `F${formIndex} fi=${fi}: mid astral arc present`).toBeGreaterThan(0);
            const midBackOp = sGl.worldGfx.ops[firstMidIdx - 1]!;
            expect(midBackOp.color, `F${formIndex} fi=${fi}: dark backing immediately precedes mid arc`).toBe(
              BOSS_RING_BACKING_COLOR,
            );
            const midOp = sGl.worldGfx.ops[firstMidIdx]!;
            assertBackedContrast(
              `Ashencrown F${formIndex} mid arc fi=${fi}`,
              midOp.color,
              midOp.alpha,
              midBackOp.color,
              midBackOp.alpha,
            );
            const midLum = relativeLuminance(
              blendOverBg(midOp.color, midOp.alpha, blendOverBg(midBackOp.color, midBackOp.alpha, 0xfffdf7)),
            );
            expect(midLum, `F${formIndex} mid arc monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevMidLum - 1e-6);
            prevMidLum = midLum;
          }

          if (formIndex === 3) {
            const innerHaloR = r + 5.5;
            const firstInnerIdx = sGl.worldGfx.ops.findIndex(
              (op) =>
                op.op === 'tri' &&
                op.color === expectedGoldFlare &&
                Math.abs(
                  Math.hypot(((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3 - cx, ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3 - cy) -
                    innerHaloR,
                ) < 3.5,
            );
            expect(firstInnerIdx, `F3 fi=${fi}: inner halo ring present`).toBeGreaterThan(0);
            const innerBackOp = sGl.worldGfx.ops[firstInnerIdx - 1]!;
            expect(innerBackOp.color, `F3 fi=${fi}: dark backing immediately precedes inner halo`).toBe(
              BOSS_RING_BACKING_COLOR,
            );
            const innerOp = sGl.worldGfx.ops[firstInnerIdx]!;
            assertBackedContrast(
              `Ashencrown F3 inner halo fi=${fi}`,
              innerOp.color,
              innerOp.alpha,
              innerBackOp.color,
              innerBackOp.alpha,
            );
            const innerLum = relativeLuminance(
              blendOverBg(innerOp.color, innerOp.alpha, blendOverBg(innerBackOp.color, innerBackOp.alpha, 0xfffdf7)),
            );
            expect(innerLum, `F3 inner halo monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevInnerLum - 1e-6);
            prevInnerLum = innerLum;
          }

          // Canvas2D parity at fi=0 & fi=1: dark backing lineCalls + node fillPathCalls precede bright strokes/fills
          if (fi === 0 || fi === 1) {
            s2d.worldGfx.clear();
            s2d.drawAsher(s2d.worldGfx, crown, cx, cy, 1, 'elite', true);
            const darkLineBackings = s2d.worldGfx.lineCalls.filter(
              (l) => l.color === BOSS_RING_BACKING_COLOR && l.alpha >= 0.85 - 1e-4 && l.width >= 4.3,
            );
            const expectedMinLineBackings = formIndex === 1 ? 3 : formIndex === 2 ? 7 : 8;
            expect(
              darkLineBackings.length,
              `Canvas2D F${formIndex} fi=${fi}: dark backing ring/arc strokes >= ${expectedMinLineBackings}`,
            ).toBeGreaterThanOrEqual(expectedMinLineBackings);
            const darkNodeFills = s2d.worldGfx.fillPathCalls.filter(
              (f) => f.color === BOSS_RING_BACKING_COLOR && f.alpha >= 0.85 - 1e-4,
            );
            expect(
              darkNodeFills.length,
              `Canvas2D F${formIndex} fi=${fi}: 3 orbital node dark backing disks`,
            ).toBeGreaterThanOrEqual(3);
          }
        }
      }
    });

    it('2. [R70-F3 #2] Breachfang Form 3 molten furnace outer ring renders 0x0d1015 dark backing before goldRim on WebGL & Canvas2D, passes WCAG >= 3.0:1 over #bc8025 & #FFFDF7, and stays 8-tier monotonic', () => {
      const cx = 270;
      const cy = 340;
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      sGl.sim.tide = 15;
      s2d.sim.phase = 'combat';
      s2d.sim.tide = 15;

      let prevLumBurn = -1;
      let prevLumWhite = -1;
      for (const fi of TIERS_8) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        const bf3 = makeBreachfangAsher({
          id: 7920,
          formIndex: 3,
          x: cx,
          y: cy,
          shield: 0,
          maxShield: 0,
          entranceComplete: true,
        });
        const r = computeBossVisualRadius(bf3.radius);
        const furnaceR = r + 5.5;
        const expectedGoldRim = fi > 0 ? 0xfde047 : 0xdcb93a;

        sGl.accessibility = a11y;
        s2d.accessibility = a11y;
        (sGl as unknown as { visualTimeMs: number }).visualTimeMs = 240;
        (s2d as unknown as { visualTimeMs: number }).visualTimeMs = 240;

        // WebGL: 0 strokePath; 10-seg dark backing ring (20 tris) strictly precedes 10-seg goldRim ring
        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, bf3, cx, cy, 1, 'elite', true);
        expect(sGl.worldGfx.strokePathCount, `Breachfang F3 fi=${fi} WebGL 0 strokePath`).toBe(0);

        // Breachfang Form 3 furnace rim (10-seg = 20 tris) is the final goldRim group at r + 5.5, immediately preceded by its 20-tri 0x0d1015 dark backing ring
        const furnaceRingTriIndices: number[] = [];
        for (let oi = 0; oi < sGl.worldGfx.ops.length; oi += 1) {
          const op = sGl.worldGfx.ops[oi]!;
          if (
            op.op === 'tri' &&
            op.color === expectedGoldRim &&
            op.alpha <= 0.945 &&
            Math.abs(
              Math.hypot(((op.x ?? cx) + (op.x1 ?? cx) + (op.x2 ?? cx)) / 3 - cx, ((op.y ?? cy) + (op.y1 ?? cy) + (op.y2 ?? cy)) / 3 - cy) -
                furnaceR,
            ) < 4.5
          ) {
            furnaceRingTriIndices.push(oi);
          }
        }
        expect(furnaceRingTriIndices.length, `Breachfang F3 fi=${fi}: 10-seg furnace goldRim ring = 20 tris`).toBeGreaterThanOrEqual(20);
        const furnaceIdx = furnaceRingTriIndices[furnaceRingTriIndices.length - 20]!;
        expect(furnaceIdx, `Breachfang F3 fi=${fi}: furnace goldRim ring drawn`).toBeGreaterThan(20);
        const backOp = sGl.worldGfx.ops[furnaceIdx - 1]!;
        expect(backOp.color, `Breachfang F3 fi=${fi}: 0x0d1015 dark backing precedes furnace ring`).toBe(
          BOSS_RING_BACKING_COLOR,
        );
        expect(backOp.alpha, `Breachfang F3 fi=${fi}: backing alpha >= 0.85`).toBeGreaterThanOrEqual(
          BOSS_RING_BACKING_ALPHA - 1e-4,
        );
        const fgOp = sGl.worldGfx.ops[furnaceIdx]!;
        assertBackedContrast(`Breachfang F3 furnace fi=${fi}`, fgOp.color, fgOp.alpha, backOp.color, backOp.alpha);

        const lumBurn = relativeLuminance(
          blendOverBg(fgOp.color, fgOp.alpha, blendOverBg(backOp.color, backOp.alpha, 0xbc8025)),
        );
        const lumWhite = relativeLuminance(
          blendOverBg(fgOp.color, fgOp.alpha, blendOverBg(backOp.color, backOp.alpha, 0xfffdf7)),
        );
        expect(lumBurn, `Breachfang F3 furnace monotonic on #bc8025 fi=${fi}`).toBeGreaterThanOrEqual(
          prevLumBurn - 1e-6,
        );
        expect(lumWhite, `Breachfang F3 furnace monotonic on #FFFDF7 fi=${fi}`).toBeGreaterThanOrEqual(
          prevLumWhite - 1e-6,
        );
        prevLumBurn = lumBurn;
        prevLumWhite = lumWhite;

        // Canvas2D: dark backing lineStyle (w=4.4, 0x0d1015@0.85) immediately before goldRim (w=2.2)
        if (fi === 0 || fi === 1) {
          s2d.worldGfx.clear();
          s2d.drawAsher(s2d.worldGfx, bf3, cx, cy, 1, 'elite', true);
          const goldLineIdx = s2d.worldGfx.lineCalls.findIndex(
            (l) => l.color === expectedGoldRim && Math.abs(l.width - 2.2) < 0.05,
          );
          expect(goldLineIdx, `Canvas2D Breachfang F3 fi=${fi}: 2.2px goldRim ring`).toBeGreaterThan(0);
          const backLine = s2d.worldGfx.lineCalls[goldLineIdx - 1]!;
          expect(backLine.color, `Canvas2D Breachfang F3 fi=${fi}: dark backing color`).toBe(
            BOSS_RING_BACKING_COLOR,
          );
          expect(backLine.width, `Canvas2D Breachfang F3 fi=${fi}: dark backing width = 4.4`).toBeCloseTo(
            2.2 + BOSS_RING_BACKING_EXTRA_W,
            4,
          );
          expect(backLine.alpha, `Canvas2D Breachfang F3 fi=${fi}: dark backing alpha >= 0.85`).toBeGreaterThanOrEqual(
            BOSS_RING_BACKING_ALPHA - 1e-4,
          );
        }
      }
    });

    it('3. [R70-F3 #3] Boss P3 lunge_surge speed streaks render Pass-1 0x0d1015 dark backing on WebGL (fillThickLineFast, 0 strokePath) & Canvas2D (strictly highway-clipped), pass WCAG >= 3.0:1 over #bc8025 & #FFFDF7, and stay 8-tier monotonic', () => {
      const cx = 270;
      const cy = 360;
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      sGl.sim.tide = 15;
      s2d.sim.phase = 'combat';
      s2d.sim.tide = 15;

      let prevOuterLum = -1;
      let prevInnerLum = -1;
      for (const fi of TIERS_8) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        const surgeBoss = makeBreachfangAsher({
          id: 7930,
          formIndex: 3,
          x: cx,
          y: cy,
          shield: 0,
          maxShield: 0,
          surgeTicksLeft: 24,
          entranceComplete: true,
        });
        sGl.accessibility = a11y;
        s2d.accessibility = a11y;

        // WebGL: Pass-1 fillThickLineFast dark backing (5 streaks * 2 tris = 10 tris) strictly precedes Pass-2 5 bright rects
        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, surgeBoss, cx, cy, 1, 'elite', true);
        expect(sGl.worldGfx.strokePathCount, `surge WebGL fi=${fi} 0 strokePath`).toBe(0);
        expect(sGl.worldGfx.strokeRectCount, `surge WebGL fi=${fi} 0 strokeRect`).toBe(0);

        const brightRects = sGl.worldGfx.ops
          .map((op, idx) => ({ op, idx }))
          .filter(
            ({ op }) =>
              op.op === 'rect' &&
              (op.y ?? 999) < cy - surgeBoss.radius &&
              (Math.abs((op.w ?? 0) - 3.2) < 0.05 || Math.abs((op.w ?? 0) - 1.8) < 0.05),
          );
        expect(brightRects.length, `surge WebGL fi=${fi}: 5 bright streak rects`).toBe(5);
        const firstBrightIdx = brightRects[0]!.idx;
        const backTris = sGl.worldGfx.ops
          .map((op, idx) => ({ op, idx }))
          .filter(
            ({ op, idx }) =>
              idx < firstBrightIdx &&
              op.op === 'tri' &&
              op.color === BOSS_RING_BACKING_COLOR &&
              Math.abs(op.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4 &&
              Math.max(op.y ?? 0, op.y1 ?? 0, op.y2 ?? 0) < cy - 30,
          );
        expect(backTris.length, `surge WebGL fi=${fi}: 5 streaks = 10 dark backing tris`).toBe(10);
        expect(
          backTris[backTris.length - 1]!.idx,
          `surge WebGL fi=${fi}: all dark backing tris precede bright rects`,
        ).toBeLessThan(firstBrightIdx);

        const outerRect = brightRects.find(({ op }) => Math.abs((op.w ?? 0) - 3.2) < 0.05)!.op;
        const innerRect = brightRects.find(({ op }) => Math.abs((op.w ?? 0) - 1.8) < 0.05)!.op;
        const backSample = backTris[0]!.op;
        assertBackedContrast(`surge outer fi=${fi}`, outerRect.color, outerRect.alpha, backSample.color, backSample.alpha);
        assertBackedContrast(`surge inner fi=${fi}`, innerRect.color, innerRect.alpha, backSample.color, backSample.alpha);

        const backedWhite = blendOverBg(backSample.color, backSample.alpha, 0xfffdf7);
        const outerLum = relativeLuminance(blendOverBg(outerRect.color, outerRect.alpha, backedWhite));
        const innerLum = relativeLuminance(blendOverBg(innerRect.color, innerRect.alpha, backedWhite));
        expect(outerLum, `surge outer monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevOuterLum - 1e-6);
        expect(innerLum, `surge inner monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevInnerLum - 1e-6);
        prevOuterLum = outerLum;
        prevInnerLum = innerLum;

        // Canvas2D: dark backing lineStyle (w=5.4 & 4.0) precedes bright lineStyle (w=3.2 & 1.8) & clips strictly inside highway
        if (fi === 0 || fi === 1) {
          s2d.worldGfx.clear();
          const nearTopBoss = makeBreachfangAsher({
            id: 7931,
            formIndex: 3,
            x: cx,
            y: 155,
            shield: 0,
            maxShield: 0,
            surgeTicksLeft: 24,
            entranceComplete: true,
          });
          s2d.drawAsher(s2d.worldGfx, nearTopBoss, cx, 155, 1, 'elite', true);
          const backOuterIdx = s2d.worldGfx.lineCalls.findIndex(
            (l) => l.color === BOSS_RING_BACKING_COLOR && Math.abs(l.width - 5.4) < 0.05,
          );
          const backInnerIdx = s2d.worldGfx.lineCalls.findIndex(
            (l) => l.color === BOSS_RING_BACKING_COLOR && Math.abs(l.width - 4.0) < 0.05,
          );
          const brightOuterIdx = s2d.worldGfx.lineCalls.findIndex((l) => Math.abs(l.width - 3.2) < 0.05);
          const brightInnerIdx = s2d.worldGfx.lineCalls.findIndex((l) => Math.abs(l.width - 1.8) < 0.05);
          expect(backOuterIdx, `Canvas2D surge fi=${fi}: 5.4px dark outer backing`).toBeGreaterThanOrEqual(0);
          expect(backInnerIdx, `Canvas2D surge fi=${fi}: 4.0px dark inner backing`).toBeGreaterThanOrEqual(0);
          expect(backOuterIdx, `Canvas2D surge fi=${fi}: dark outer precedes bright outer`).toBeLessThan(brightOuterIdx);
          expect(backInnerIdx, `Canvas2D surge fi=${fi}: dark inner precedes bright inner`).toBeLessThan(brightInnerIdx);
          for (const py of s2d.worldGfx.pathYs) {
            expect(py, `Canvas2D surge fi=${fi}: clipped >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect(py, `Canvas2D surge fi=${fi}: clipped <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
          for (const px of s2d.worldGfx.pathXs) {
            expect(px, `Canvas2D surge fi=${fi}: clipped >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(px, `Canvas2D surge fi=${fi}: clipped <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
        }
      }
    });

    it('4. [R70-F3 #4] Boss charge_interrupt radial ticks & twin recoil skids render 0x0d1015 dark backing on WebGL & Canvas2D, pass WCAG >= 3.0:1 over #bc8025 & #FFFDF7, and stay 8-tier monotonic', () => {
      const cx = 270;
      const cy = 320;
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      sGl.sim.tide = 15;
      s2d.sim.phase = 'combat';
      s2d.sim.tide = 15;

      let prevTickLum = -1;
      let prevSkidSteelLum = -1;
      let prevSkidCyanLum = -1;

      for (const fi of TIERS_8) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        const baseBoss = makeBreachfangAsher({
          id: 7940,
          formIndex: 1,
          x: cx,
          y: cy,
          shield: 0,
          maxShield: 0,
          entranceComplete: true,
          chargeInterruptStaggerTicks: 0,
        });
        const stagBoss = makeBreachfangAsher({
          id: 7940,
          formIndex: 1,
          x: cx,
          y: cy,
          shield: 0,
          maxShield: 0,
          entranceComplete: true,
          chargeInterruptStaggerTicks: 24,
        });
        sGl.accessibility = a11y;
        s2d.accessibility = a11y;

        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, baseBoss, cx, cy, 1, 'elite', true);
        const baseOpCount = sGl.worldGfx.ops.length;

        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, stagBoss, cx, cy, 1, 'elite', true);
        expect(sGl.worldGfx.strokePathCount, `interrupt stagger fi=${fi} WebGL 0 strokePath`).toBe(0);

        const stagOps = sGl.worldGfx.ops.slice(baseOpCount);
        const expectedGold = fi > 0 ? 0xfbbf24 : 0xd99226;
        const expectedSteel = fi > 0 ? 0xcbd5e1 : 0x94a3b8;
        const expectedCyan = fi > 0 ? 0x7dd3fc : 0x5ea3cc;

        // First skid op (steel) & second skid op (cyan) must be preceded by 0x0d1015@0.85 dark backing triangles
        const firstSteelIdx = stagOps.findIndex((o) => o.op === 'tri' && o.color === expectedSteel);
        expect(firstSteelIdx, `stagger fi=${fi}: steel skid present`).toBeGreaterThan(0);
        const skidBackOp = stagOps[firstSteelIdx - 1]!;
        expect(skidBackOp.color, `stagger fi=${fi}: dark backing immediately precedes steel skid`).toBe(
          BOSS_RING_BACKING_COLOR,
        );
        expect(skidBackOp.alpha, `stagger fi=${fi}: skid backing alpha >= 0.85`).toBeGreaterThanOrEqual(
          BOSS_RING_BACKING_ALPHA - 1e-4,
        );

        // Count dark backing triangles emitted AFTER the countdown arc (specifically for 4 ticks [8 tris] + 4 skids [8 tris] = 16 tris)
        const lastArcTroughIdx = stagOps.findIndex((o) => o.op === 'tri' && o.color === 0x0b0e14);
        const postArcBackTris = stagOps
          .slice(Math.max(0, lastArcTroughIdx))
          .filter((o) => o.op === 'tri' && o.color === BOSS_RING_BACKING_COLOR && o.alpha >= 0.85 - 1e-4);
        expect(
          postArcBackTris.length,
          `stagger fi=${fi}: 4 radial ticks (8 tris) + 4 recoil skids (8 tris) = 16 dark backing tris`,
        ).toBe(16);

        // Find the last radial tick gold op (preceding the skids) and confirm its backing precedes it
        const goldTickIdx = stagOps.findIndex(
          (o, idx) => idx > lastArcTroughIdx && idx < firstSteelIdx && o.op === 'tri' && o.color === expectedGold && stagOps[idx - 1]?.color === BOSS_RING_BACKING_COLOR,
        );
        expect(goldTickIdx, `stagger fi=${fi}: dark backing precedes radial gold ticks`).toBeGreaterThan(0);

        const tickOp = stagOps[goldTickIdx]!;
        const steelOp = stagOps[firstSteelIdx]!;
        const cyanSkidOp = stagOps.slice(firstSteelIdx).find((o) => o.op === 'tri' && o.color === expectedCyan)!;
        expect(cyanSkidOp, `stagger fi=${fi}: cyan skid present`).toBeDefined();

        assertBackedContrast(`stagger tick fi=${fi}`, tickOp.color, tickOp.alpha, skidBackOp.color, skidBackOp.alpha);
        assertBackedContrast(`stagger steel skid fi=${fi}`, steelOp.color, steelOp.alpha, skidBackOp.color, skidBackOp.alpha);
        assertBackedContrast(`stagger cyan skid fi=${fi}`, cyanSkidOp.color, cyanSkidOp.alpha, skidBackOp.color, skidBackOp.alpha);

        const backedWhite = blendOverBg(skidBackOp.color, skidBackOp.alpha, 0xfffdf7);
        const tickLum = relativeLuminance(blendOverBg(tickOp.color, tickOp.alpha, backedWhite));
        const steelLum = relativeLuminance(blendOverBg(steelOp.color, steelOp.alpha, backedWhite));
        const cyanLum = relativeLuminance(blendOverBg(cyanSkidOp.color, cyanSkidOp.alpha, backedWhite));
        expect(tickLum, `stagger tick monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevTickLum - 1e-6);
        expect(steelLum, `stagger steel skid monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevSkidSteelLum - 1e-6);
        expect(cyanLum, `stagger cyan skid monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevSkidCyanLum - 1e-6);
        prevTickLum = tickLum;
        prevSkidSteelLum = steelLum;
        prevSkidCyanLum = cyanLum;

        // Canvas2D: fillThickLineFast with staggerClip emits clipped filled quads (fillPathCalls) with 8 dark backings before ticks/skids
        if (fi === 0 || fi === 1) {
          s2d.worldGfx.clear();
          s2d.drawAsher(s2d.worldGfx, baseBoss, cx, cy, 1, 'elite', true);
          const base2dFillCount = s2d.worldGfx.fillPathCalls.length;
          s2d.worldGfx.clear();
          s2d.drawAsher(s2d.worldGfx, stagBoss, cx, cy, 1, 'elite', true);
          const stag2dFills = s2d.worldGfx.fillPathCalls.slice(base2dFillCount);
          const dark2dBackFills = stag2dFills.filter(
            (f) => f.color === BOSS_RING_BACKING_COLOR && f.alpha >= 0.85 - 1e-4,
          );
          expect(
            dark2dBackFills.length,
            `Canvas2D stagger fi=${fi}: 4 ticks + 4 skids emit >= 8 dark backing filled quads`,
          ).toBeGreaterThanOrEqual(8);
        }
      }
    });

    it('5. [R70-F3 #5] Boss death dual shock rings, radial spark rays & Flash-ON core outer rim render 0x0d1015 dark backing on WebGL & Canvas2D, pass WCAG >= 3.0:1 over #bc8025 & #FFFDF7, and stay 8-tier monotonic', () => {
      let prevRimLum = -1;
      let prevRayLum = -1;
      let prevOuterShockLum = -1;
      let prevInnerShockLum = -1;

      for (const fi of TIERS_8) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fi > 0,
          flashIntensity: fi,
        };
        const sGl = attachSceneMocks(new AshtideScene(), true);
        sGl.accessibility = a11y;
        sGl.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202679, a11y);
        const fbOut = sGl.bossDeathFx.update(0, a11y);
        (sGl as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = fbOut;

        sGl.fxGfx.clear();
        (sGl as unknown as { drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void }).drawBossDeathExplosions(
          sGl.fxGfx,
          fi > 0,
        );
        expect(sGl.fxGfx.strokePathCount, `Boss death WebGL fi=${fi}: 0 strokePath`).toBe(0);
        expect(sGl.fxGfx.strokeRectCount, `Boss death WebGL fi=${fi}: 0 strokeRect`).toBe(0);

        // 5A. Core silhouette outer rim (BOTH Flash-OFF and Flash-ON!) preceded by 0x0d1015 dark backing ring
        const rimColor = fi > 0 ? 0xfbbf24 : 0xd4a56a;
        const rimIdx = sGl.fxGfx.ops.findIndex(
          (o) => o.op === 'tri' && o.color === rimColor && o.alpha >= (fi > 0 ? 0.65 : 0.61) && (fi > 0 || o.alpha <= 0.63),
        );
        expect(rimIdx, `Boss death fi=${fi}: core outer rim present`).toBeGreaterThan(0);
        const rimBackOp = sGl.fxGfx.ops[rimIdx - 1]!;
        expect(rimBackOp.color, `Boss death fi=${fi}: 0x0d1015 dark backing immediately precedes core outer rim`).toBe(
          BOSS_RING_BACKING_COLOR,
        );
        const rimOp = sGl.fxGfx.ops[rimIdx]!;
        assertBackedContrast(`Boss death core rim fi=${fi}`, rimOp.color, rimOp.alpha, rimBackOp.color, rimBackOp.alpha);
        const rimLum = relativeLuminance(
          blendOverBg(rimOp.color, rimOp.alpha, blendOverBg(rimBackOp.color, rimBackOp.alpha, 0xfffdf7)),
        );
        expect(rimLum, `Boss death core rim monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevRimLum - 1e-6);
        prevRimLum = rimLum;

        // 5B. Radial shrapnel spark rays preceded by 0x0d1015 dark backing rays
        const rayColor = fi > 0 ? 0xfde047 : 0xd4a56a;
        const rayIdx = sGl.fxGfx.ops.findIndex(
          (o, idx) => idx > rimIdx && o.op === 'tri' && o.color === rayColor && o.alpha >= (fi > 0 ? 0.58 : 0.7),
        );
        expect(rayIdx, `Boss death fi=${fi}: radial spark rays present`).toBeGreaterThan(rimIdx);
        const rayBackOp = sGl.fxGfx.ops[rayIdx - 1]!;
        expect(rayBackOp.color, `Boss death fi=${fi}: 0x0d1015 dark backing immediately precedes spark rays`).toBe(
          BOSS_RING_BACKING_COLOR,
        );
        const rayOp = sGl.fxGfx.ops[rayIdx]!;
        assertBackedContrast(`Boss death spark ray fi=${fi}`, rayOp.color, rayOp.alpha, rayBackOp.color, rayBackOp.alpha);
        const rayLum = relativeLuminance(
          blendOverBg(rayOp.color, rayOp.alpha, blendOverBg(rayBackOp.color, rayBackOp.alpha, 0xfffdf7)),
        );
        expect(rayLum, `Boss death spark ray monotonic fi=${fi}`).toBeGreaterThanOrEqual(prevRayLum - 1e-6);
        prevRayLum = rayLum;

        // 5C. Dual colossal shock rings (outer + Flash-ON inner) preceded by 0x0d1015 dark backing rings
        // Advance past all bright spark ray triangles emitted for Stage 0 blast before locating Step 2 shock rings
        const stage0Blast = sGl.bossDeathFx.getActiveExplosionsView()[0]!;
        const sparkRayTriCount = Math.min(10, stage0Blast.sparkCount) * 2;
        const postSparkStartIdx = rayIdx + sparkRayTriCount;
        const ringData = sGl.bossDeathFx.getActiveRingsView()[0]!;
        expect(ringData, `Boss death fi=${fi}: shock ring active`).toBeDefined();
        const outerShockIdx = sGl.fxGfx.ops.findIndex(
          (o, idx) =>
            idx >= postSparkStartIdx &&
            o.op === 'tri' &&
            o.color === ringData.color &&
            Math.abs(o.alpha - ringData.alpha) < 1e-4,
        );
        expect(outerShockIdx, `Boss death fi=${fi}: outer shock ring drawn`).toBeGreaterThan(postSparkStartIdx);
        const outerShockBack = sGl.fxGfx.ops[outerShockIdx - 1]!;
        expect(
          outerShockBack.color,
          `Boss death fi=${fi}: 0x0d1015 dark backing immediately precedes outer shock ring`,
        ).toBe(BOSS_RING_BACKING_COLOR);
        const outerShockOp = sGl.fxGfx.ops[outerShockIdx]!;
        assertBackedContrast(
          `Boss death outer shock ring fi=${fi}`,
          outerShockOp.color,
          outerShockOp.alpha,
          outerShockBack.color,
          outerShockBack.alpha,
        );
        const outerShockLum = relativeLuminance(
          blendOverBg(
            outerShockOp.color,
            outerShockOp.alpha,
            blendOverBg(outerShockBack.color, outerShockBack.alpha, 0xfffdf7),
          ),
        );
        expect(outerShockLum, `Boss death outer shock ring monotonic fi=${fi}`).toBeGreaterThanOrEqual(
          prevOuterShockLum - 1e-6,
        );
        prevOuterShockLum = outerShockLum;

        if (!ringData.isNonFlashSilhouette && ringData.radius > 14) {
          const innerShockIdx = sGl.fxGfx.ops.findIndex(
            (o, idx) =>
              idx > outerShockIdx &&
              o.op === 'tri' &&
              o.color === ringData.innerColor &&
              Math.abs(o.alpha - ringData.alpha * 0.75) < 1e-4,
          );
          expect(innerShockIdx, `Boss death fi=${fi}: inner shock ring drawn`).toBeGreaterThan(outerShockIdx);
          const innerShockBack = sGl.fxGfx.ops[innerShockIdx - 1]!;
          expect(
            innerShockBack.color,
            `Boss death fi=${fi}: 0x0d1015 dark backing immediately precedes inner shock ring`,
          ).toBe(BOSS_RING_BACKING_COLOR);
          const innerShockOp = sGl.fxGfx.ops[innerShockIdx]!;
          assertBackedContrast(
            `Boss death inner shock ring fi=${fi}`,
            innerShockOp.color,
            innerShockOp.alpha,
            innerShockBack.color,
            innerShockBack.alpha,
          );
          const innerShockLum = relativeLuminance(
            blendOverBg(
              innerShockOp.color,
              innerShockOp.alpha,
              blendOverBg(innerShockBack.color, innerShockBack.alpha, 0xfffdf7),
            ),
          );
          expect(innerShockLum, `Boss death inner shock ring monotonic fi=${fi}`).toBeGreaterThanOrEqual(
            prevInnerShockLum - 1e-6,
          );
          prevInnerShockLum = innerShockLum;
        }

        // Canvas2D parity at fi=0 & fi=1: dark backing lines precede core rim, spark rays & shock rings, clipped to highway
        if (fi === 0 || fi === 1) {
          const s2d = attachSceneMocks(new AshtideScene(), false);
          s2d.accessibility = a11y;
          s2d.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202679, a11y);
          (s2d as unknown as { lastBossDeathFeedback: unknown }).lastBossDeathFeedback = s2d.bossDeathFx.update(0, a11y);
          s2d.fxGfx.clear();
          (s2d as unknown as { drawBossDeathExplosions: (g: AuditMockGraphics, fv: boolean) => void }).drawBossDeathExplosions(
            s2d.fxGfx,
            fi > 0,
          );
          const rayBack2dIdx = s2d.fxGfx.lineCalls.findIndex(
            (l) => l.color === BOSS_RING_BACKING_COLOR && Math.abs(l.width - 4.4) < 0.05,
          );
          const rayBright2dIdx = s2d.fxGfx.lineCalls.findIndex(
            (l) => l.color === rayColor && Math.abs(l.width - 2.2) < 0.05,
          );
          expect(rayBack2dIdx, `Canvas2D death fi=${fi}: 4.4px dark spark backing`).toBeGreaterThanOrEqual(0);
          expect(rayBack2dIdx, `Canvas2D death fi=${fi}: dark spark backing precedes 2.2px rays`).toBeLessThan(
            rayBright2dIdx,
          );
          const rimBright2dIdx = s2d.fxGfx.lineCalls.findIndex(
            (l) => l.color === rimColor && Math.abs(l.width - (fi > 0 ? 2.4 : 2.2)) < 0.05,
          );
          expect(rimBright2dIdx, `Canvas2D death fi=${fi}: core rim line present`).toBeGreaterThan(0);
          expect(
            s2d.fxGfx.lineCalls[rimBright2dIdx - 1]!.color,
            `Canvas2D death fi=${fi}: dark backing immediately precedes core rim`,
          ).toBe(BOSS_RING_BACKING_COLOR);
        }
      }
    });

    it('6. [heat_flare HUD] Top Boss HP bar guides cease-fire vent-deflect during heat_flare telegraph ([停火泄压] when warm & firing -> [泄压就绪] in cool cyan when ceased firing -> [热浪控温] when cold/overheated) with WCAG >= 7:1, zero collision & zero 60Hz churn', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        lastBossBarTelegraphTagCode: number;
        resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
      };
      const parseCssHex = (css: string): number => Number.parseInt(css.replace('#', ''), 16);
      const measureLabelPx = (text: string, fontSize: number): number => {
        let px = 0;
        for (const ch of text) {
          px += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? fontSize : fontSize * 0.58;
        }
        return px;
      };

      const renderBar = (tide: number, boss: Asher, flashOn: boolean): void => {
        s.sim.phase = 'combat';
        s.sim.tide = tide;
        s.sim.ashers = [boss];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0 };
        s.bossPresentation.update(
          { tide, tideTick: 400, pendingSpawns: [], activeBoss: boss, visualTimeMs: 800 },
          16,
          s.accessibility,
        );
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      };

      // Worst-case T20 Ashencrown with shield + heat_flare telegraph
      const crown = makeAshencrownAsher({
        id: 7960,
        formIndex: 1,
        hp: 7200,
        maxHp: 7200,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 36,
        telegraphTotalTicks: 54,
      });

      // 6A. Warm barrel actively firing (recoil > 0) -> prompts [停火泄压] (code 10), CR >= 7.0:1, zero overlap
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 12;
      s.sim.turret.heat = 48;
      s.sim.turret.recoil = 0.4;
      s.sim.turret.fireCooldown = 0.1;
      expect(isTurretHeatFlareVentReady(s.sim.turret)).toBe(false);

      for (const flashOn of [false, true] as const) {
        renderBar(20, crown, flashOn);
        expect(s.bossBarHpLabel.text, `warm firing flash=${flashOn}: shows [停火泄压]`).toBe(
          '7200 / 7200  [盾 720]  [停火泄压]',
        );
        expect(internals.lastBossBarTelegraphTagCode).toBe(10);
        const cr = wcagContrastRatio(parseCssHex(s.bossBarHpLabel.style.color), 0x0b0e14);
        expect(cr, `warm firing flash=${flashOn}: label CR >= 7.0:1`).toBeGreaterThanOrEqual(7.0);
        const nameRight = s.bossBarNameLabel.x + measureLabelPx(s.bossBarNameLabel.text, 12);
        const formLeft = s.bossBarFormLabel.x - measureLabelPx(s.bossBarFormLabel.text, 11);
        const hpW = measureLabelPx(s.bossBarHpLabel.text, 11);
        expect(s.bossBarHpLabel.x - hpW * 0.5 - nameRight, 'clears bossBarNameLabel').toBeGreaterThanOrEqual(8);
        expect(formLeft - (s.bossBarHpLabel.x + hpW * 0.5), 'clears bossBarFormLabel').toBeGreaterThanOrEqual(8);
      }

      // 6B. Ceased firing on warm barrel (recoil=0, fireCooldown=0) -> flips immediately to [泄压就绪] (code 9) in cool cyan, CR >= 7.0:1
      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      expect(isTurretHeatFlareVentReady(s.sim.turret)).toBe(true);

      let offCyanLum = 0;
      let onCyanLum = 0;
      for (const flashOn of [false, true] as const) {
        renderBar(20, crown, flashOn);
        expect(s.bossBarHpLabel.text, `vent ready flash=${flashOn}: shows [泄压就绪]`).toBe(
          '7200 / 7200  [盾 720]  [泄压就绪]',
        );
        expect(internals.lastBossBarTelegraphTagCode).toBe(9);
        const hex = parseCssHex(s.bossBarHpLabel.style.color);
        const cr = wcagContrastRatio(hex, 0x0b0e14);
        expect(cr, `vent ready flash=${flashOn}: label CR >= 7.0:1`).toBeGreaterThanOrEqual(7.0);
        if (flashOn) onCyanLum = relativeLuminance(hex);
        else offCyanLum = relativeLuminance(hex);
      }
      expect(onCyanLum, '[泄压就绪] Flash-ON strictly brighter than Flash-OFF').toBeGreaterThan(offCyanLum);

      // 6C. Zero 60Hz string/position rebuilds across 60 steady frames while [泄压就绪] holds
      const setTextSpy = vi.spyOn(s.bossBarHpLabel, 'setText');
      const setPosSpy = vi.spyOn(s.bossBarHpLabel, 'setPosition');
      for (let f = 0; f < 60; f += 1) {
        crown.telegraphTicksLeft = Math.max(1, 36 - (f % 20));
        s.hudGfx.clear();
        s.drawBossHudAndWarning(s.hudGfx);
      }
      expect(setTextSpy, '0 redundant setText across 60 steady vent-ready frames').toHaveBeenCalledTimes(0);
      expect(setPosSpy, '0 redundant setPosition across 60 steady vent-ready frames').toHaveBeenCalledTimes(0);
      setTextSpy.mockRestore();
      setPosSpy.mockRestore();

      // 6D. Overheated, unfired, or non-finite recoil/cooldown reverts honestly to [热浪控温] (code 4),
      // while fired zero-heat settled barrel strictly tracks SSOT isTurretHeatFlareVentReady (code 9 vs 4).
      s.sim.turret.overheated = true;
      s.sim.turret.heat = 100;
      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      renderBar(20, crown, true);
      expect(s.bossBarHpLabel.text).toBe('7200 / 7200  [盾 720]  [热浪控温]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(4);

      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 0;
      s.sim.turret.heat = 28;
      renderBar(20, crown, true);
      expect(s.bossBarHpLabel.text).toBe('7200 / 7200  [盾 720]  [热浪控温]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(4);

      s.sim.turret.shotsFired = 12;
      s.sim.turret.heat = 28;
      s.sim.turret.recoil = Number.NaN;
      s.sim.turret.fireCooldown = 0;
      renderBar(20, crown, true);
      expect(s.bossBarHpLabel.text).toBe('7200 / 7200  [盾 720]  [热浪控温]');
      expect(internals.lastBossBarTelegraphTagCode).toBe(4);

      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.heat = 0;
      const expectedZeroHeatReady = isTurretHeatFlareVentReady(s.sim.turret);
      renderBar(20, crown, true);
      expect(internals.lastBossBarTelegraphTagCode).toBe(expectedZeroHeatReady ? 9 : 4);
      expect(s.bossBarHpLabel.text).toBe(
        expectedZeroHeatReady
          ? '7200 / 7200  [盾 720]  [泄压就绪]'
          : '7200 / 7200  [盾 720]  [热浪控温]',
      );

      // 6E. Phase transition banner subtitle for T5 P2 & T15 P2 heat_flare teaches cease-fire vent-deflect
      const subT5 = internals.resolveBossPhaseBannerSubtitle('tidebringer-ironspine', 2);
      const subT15 = internals.resolveBossPhaseBannerSubtitle('tidebringer-breachfang', 2);
      expect(subT5, 'T5 P2 phase banner teaches cease-fire vent').toContain('停火');
      expect(subT5, 'T5 P2 phase banner mentions vent cooling').toContain('泄压');
      expect(subT5, 'T5 P2 phase banner avoids restricting vent to hot-only barrels').not.toContain('热枪');
      expect(subT15, 'T15 P2 phase banner matches cease-fire vent hint').toBe(subT5);
    });

    it('7. [heat_flare counterplayBreak] distinguishes counterplayBreak=true (cool-cyan vent rings, 8 upward sparks, 停火泄压 -12/-8 callout, playHeatVent(true), suppresses punitive scorch blastBand & SFX) vs counterplayBreak=false (unchanged hit feedback)', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        sweepCalloutLabel: AuditMockText;
        sweepCalloutBossKind: string | null;
        impactRings: Array<{ active: boolean; x: number; y: number; color: number }>;
        particles: Array<{ active: boolean; x: number; y: number; vy: number; kind: string; color: number }>;
        blastBands: Array<{ active: boolean }>;
        soundEngine: {
          playHeatVent: (isKillVent?: boolean) => boolean;
          playBossAbility: (abilityKind: string, phase: string, value?: number) => boolean;
          consumeSimEvents: (events: readonly SimEvent[]) => void;
        };
      };

      // 7A. T5 Ironspine P2 (+16 -> -12 vent-deflect) & T15 Breachfang P2 (+16 -> -12) & T20 Ashencrown P1 (+8 -> -8)
      const counterplayCases = [
        {
          label: 'T5 Ironspine P2',
          tide: 5,
          boss: makeIronspineAsher({ id: 7970, formIndex: 2, x: 270, y: 280 }),
          expectedCool: computeHeatFlareVentCoolAmount(16),
          expectedCallout: '停火泄压 -12',
        },
        {
          label: 'T15 Breachfang P2',
          tide: 15,
          boss: makeBreachfangAsher({ id: 7971, formIndex: 2, x: 270, y: 280 }),
          expectedCool: computeHeatFlareVentCoolAmount(16),
          expectedCallout: '停火泄压 -12',
        },
        {
          label: 'T20 Ashencrown P1',
          tide: 20,
          boss: makeAshencrownAsher({ id: 7972, formIndex: 1, x: 270, y: 280 }),
          expectedCool: computeHeatFlareVentCoolAmount(8),
          expectedCallout: '停火泄压 -8',
        },
      ] as const;

      for (const tc of counterplayCases) {
        s.sim.phase = 'combat';
        s.sim.tide = tc.tide;
        s.sim.ashers = [tc.boss];
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 28;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        internals.sweepCalloutLabel.setVisible(false);
        internals.sweepCalloutLabel.setText('');
        internals.sweepCalloutBossKind = null;
        for (const r of internals.impactRings) r.active = false;
        for (const p of internals.particles) p.active = false;
        for (const b of internals.blastBands) b.active = false;

        const ventSpy = vi.spyOn(internals.soundEngine, 'playHeatVent');
        const consumeAudioSpy = vi.spyOn(internals.soundEngine, 'consumeSimEvents');

        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 2100,
            targetId: tc.boss.id,
            kind: tc.boss.kind,
            abilityKind: 'heat_flare',
            phase: 'trigger',
            x: tc.boss.x,
            y: tc.boss.y,
            value: 0,
            counterplayBreak: true,
          } as SimEvent,
        ]);

        // Positive crisp vent audio + suppressed punitive scorch audio (filtered out of soundEngine.consumeSimEvents)
        expect(ventSpy, `${tc.label}: plays bright positive playHeatVent(true)`).toHaveBeenCalledWith(true);
        const passedToAudio = consumeAudioSpy.mock.calls.flatMap((call) => call[0] ?? []);
        expect(
          passedToAudio.some(
            (e) => e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
          ),
          `${tc.label}: suppresses punitive heat_flare scorch event from soundEngine.consumeSimEvents`,
        ).toBe(false);
        ventSpy.mockRestore();
        consumeAudioSpy.mockRestore();

        // Positive callout text matches SSOT computeHeatFlareVentCoolAmount
        expect(tc.expectedCool).toBeGreaterThan(0);
        expect(internals.sweepCalloutLabel.visible, `${tc.label}: shows vent callout`).toBe(true);
        expect(internals.sweepCalloutLabel.text, `${tc.label}: exact callout text`).toBe(tc.expectedCallout);
        expect(internals.sweepCalloutLabel.y, `${tc.label}: callout stays above defenseLineY`).toBeLessThan(
          DEFENSE_LINE_Y,
        );

        // ZERO punitive scorch orange ring, ZERO punitive crimson ring, ZERO punitive downward blastBand
        const activeRings = internals.impactRings.filter((r) => r.active);
        expect(
          activeRings.some((r) => r.color === 0xf97316 || r.color === 0xef4444),
          `${tc.label}: zero punitive orange/crimson impact rings on vent-deflect`,
        ).toBe(false);
        expect(
          activeRings.some(
            (r) =>
              Math.abs(r.x - s.sim.turret.x) < 1 &&
              Math.abs(r.y - s.sim.turret.y) < 1 &&
              (r.color === 0x7dd3fc || r.color === 0xbae6fd),
          ),
          `${tc.label}: spawns cool-cyan vent ring at turret`,
        ).toBe(true);
        expect(
          internals.blastBands.some((b) => b.active),
          `${tc.label}: suppresses punitive downward scorch blastBand`,
        ).toBe(false);

        const ventSparks = internals.particles.filter(
          (p) => p.active && p.kind === 'spark' && (p.color === 0x7dd3fc || p.color === 0xbae6fd),
        );
        expect(ventSparks.length, `${tc.label}: spawns 8 upward cool-cyan vent sparks`).toBe(8);
        for (const sp of ventSparks) {
          expect(sp.vy, `${tc.label}: spark travels upward`).toBeLessThan(0);
        }
      }

      // 7B. Negative control: counterplayBreak=false & overheated=true preserves 100% existing punitive feedback (orange boss ring + crimson turret ring + downward blastBand + scorch SFX, 0 vent callout)
      const iron = makeIronspineAsher({ id: 7975, formIndex: 2, x: 270, y: 280 });
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.ashers = [iron];
      s.sim.turret.overheated = true;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      internals.sweepCalloutLabel.setVisible(false);
      internals.sweepCalloutLabel.setText('');
      for (const r of internals.impactRings) r.active = false;
      for (const p of internals.particles) p.active = false;
      for (const b of internals.blastBands) b.active = false;

      const ventSpyFail = vi.spyOn(internals.soundEngine, 'playHeatVent');
      const consumeAudioSpyFail = vi.spyOn(internals.soundEngine, 'consumeSimEvents');
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 2105,
          targetId: iron.id,
          kind: iron.kind,
          abilityKind: 'heat_flare',
          phase: 'trigger',
          x: iron.x,
          y: iron.y,
          value: 16,
          counterplayBreak: false,
        } as SimEvent,
      ]);
      expect(ventSpyFail, 'counterplayBreak=false overheated: 0 playHeatVent').toHaveBeenCalledTimes(0);
      const passedToAudioFail = consumeAudioSpyFail.mock.calls.flatMap((call) => call[0] ?? []);
      expect(
        passedToAudioFail.some(
          (e) =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'heat_flare' &&
            e.phase === 'trigger' &&
            e.value === 16,
        ),
        'counterplayBreak=false: forwards punitive heat_flare event to soundEngine.consumeSimEvents',
      ).toBe(true);
      ventSpyFail.mockRestore();
      consumeAudioSpyFail.mockRestore();
      expect(internals.sweepCalloutLabel.visible, 'counterplayBreak=false: 0 vent callout').toBe(false);
      expect(internals.impactRings.some((r) => r.active && r.color === 0xf97316), 'preserves Boss orange ring').toBe(
        true,
      );
      expect(internals.impactRings.some((r) => r.active && r.color === 0xef4444), 'preserves turret crimson ring').toBe(
        true,
      );
      expect(internals.blastBands.some((b) => b.active), 'preserves downward scorch blastBand').toBe(true);
    });
  });

  describe('Commit #80A — R39 Scene Audit Closure (R39-F3 Backings & Weakpoint Z-Order, R39-F4 Frame-0 Resync & Phase-Shift Throttle Bypass, R39-F2 heat_flare Vent-Ready Telegraphs)', () => {
    const TIERS_8 = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1] as const;
    const WORST_SURFACES = [
      { name: 'asphalt(#25282f)', hex: 0x25282f },
      { name: 'stripe(#685434)', hex: 0x685434 },
      { name: 'burn(#bc8025)', hex: 0xbc8025 },
      { name: 'flashWhite(#FFFDF7)', hex: 0xfffdf7 },
    ] as const;

    const assertBackedWcag = (
      label: string,
      fgHex: number,
      fgAlpha: number,
      backHex: number,
      backAlpha: number,
    ): void => {
      for (const surf of WORST_SURFACES) {
        const backedBg = blendOverBg(backHex, backAlpha, surf.hex);
        const fgComp = blendOverBg(fgHex, fgAlpha, backedBg);
        const crFg = wcagContrastRatio(fgComp, backedBg);
        expect(
          crFg,
          `${label} on ${surf.name}: fg-over-backing CR (${crFg.toFixed(2)}) >= 3.0`,
        ).toBeGreaterThanOrEqual(3.0);
        if (surf.hex === 0xbc8025 || surf.hex === 0xfffdf7) {
          const crBack = wcagContrastRatio(backedBg, surf.hex);
          expect(
            crBack,
            `${label} on ${surf.name}: backing-vs-surface CR (${crBack.toFixed(2)}) >= 3.0`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    };

    it('1. [R39-F3 #1] renders T20 Ashencrown P2 exposed barrage weakpoint (r*0.56 aperture + r*0.62..0.82 V-brackets) strictly AFTER 0xfffdf7 hit-flash overlay, clipped to bossHudClip & WCAG >= 3.0:1', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        bossBarBoundsApplied: boolean;
        bossLawBadgeVisible: boolean;
        visualTimeMs: number;
      };
      s.sim.phase = 'combat';
      s.sim.tide = 20;
      internals.bossBarBoundsApplied = true;
      internals.bossLawBadgeVisible = true;
      internals.visualTimeMs = 420;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      const crownExposed = makeAshencrownAsher({
        id: 8001,
        formIndex: 2,
        x: 270,
        y: 300,
        shield: 720,
        maxShield: 720,
        hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      expect(isBossBarrageCoreExposed(crownExposed)).toBe(true);
      s.sim.ashers = [crownExposed];
      s.hitFlashController.trigger('8001', 'crit');

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, crownExposed, crownExposed.x, crownExposed.y, 1, 'elite');
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.strokeRectCount).toBe(0);

      let lastWhiteFlashIdx = -1;
      for (let i = 0; i < s.worldGfx.ops.length; i += 1) {
        const op = s.worldGfx.ops[i]!;
        if (op.op === 'tri' && op.color === 0xfffdf7 && op.alpha > 0.01) {
          lastWhiteFlashIdx = i;
        }
      }
      expect(lastWhiteFlashIdx, 'Boss hit-flash 0xfffdf7 overlay rendered').toBeGreaterThan(-1);

      const postFlashOps = s.worldGfx.ops.slice(lastWhiteFlashIdx + 1);
      const postBackTris = postFlashOps.filter(
        (o) => o.op === 'tri' && o.color === BOSS_RING_BACKING_COLOR && Math.abs(o.alpha - BOSS_RING_BACKING_ALPHA) < 1e-4,
      );
      const postRingTris = postFlashOps.filter(
        (o) => o.op === 'tri' && o.color === 0xbae6fd && Math.abs(o.alpha - 0.98) < 1e-4,
      );
      const postBracketTris = postFlashOps.filter(
        (o) => o.op === 'tri' && o.color === 0xfef08a && Math.abs(o.alpha - 0.98) < 1e-4,
      );
      expect(postBackTris.length, '48 dark backing tris drawn AFTER 0xfffdf7 hit flash').toBe(48);
      expect(postRingTris.length, '32 exposed aperture ring tris drawn AFTER 0xfffdf7 hit flash').toBe(32);
      expect(postBracketTris.length, '16 V-bracket tris drawn AFTER 0xfffdf7 hit flash').toBe(16);

      assertBackedWcag('T20 coreRing ON over hitFlash', 0xbae6fd, 0.98, BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA);
      assertBackedWcag('T20 coreBracket ON over hitFlash', 0xfef08a, 0.98, BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA);
      assertBackedWcag('T20 coreRing OFF over hitFlash', 0x5cc2e2, 0.86, BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA);
      assertBackedWcag('T20 coreBracket OFF over hitFlash', 0xd99226, 0.86, BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA);

      // Clipping verification near Law Badge & left wall during active hit flash
      const highExposed = makeAshencrownAsher({
        id: 8002,
        formIndex: 2,
        x: 62,
        y: 142,
        shield: 720,
        maxShield: 720,
        hardness: BARRAGE_CORE_EXPOSED_HARDNESS,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      s.hitFlashController.trigger('8002', 'crit');
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, highExposed, highExposed.x, highExposed.y, 1, 'elite');
      let highLastFlash = -1;
      for (let i = 0; i < s.worldGfx.ops.length; i += 1) {
        if (s.worldGfx.ops[i]!.op === 'tri' && s.worldGfx.ops[i]!.color === 0xfffdf7) {
          highLastFlash = i;
        }
      }
      const highPostOps = s.worldGfx.ops.slice(highLastFlash + 1).filter((o) => o.op === 'tri');
      expect(highPostOps.length, 'clipped exposed core emits tris after hit flash').toBeGreaterThan(0);
      for (const t of highPostOps) {
        expect(Math.min(t.x!, t.x1!, t.x2!)).toBeGreaterThanOrEqual(50 - 1e-4);
        expect(Math.max(t.x!, t.x1!, t.x2!)).toBeLessThanOrEqual(490 + 1e-4);
        expect(Math.min(t.y!, t.y1!, t.y2!)).toBeGreaterThanOrEqual(131 - 1e-4);
        expect(Math.max(t.y!, t.y1!, t.y2!)).toBeLessThanOrEqual(820 + 1e-4);
      }

      // Unexposed control emits 0 post-flash weakpoint triangles
      const crownUnexposed = makeAshencrownAsher({
        id: 8003,
        formIndex: 2,
        x: 270,
        y: 300,
        shield: 720,
        maxShield: 720,
        hardness: 0.38,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 60,
      });
      s.hitFlashController.trigger('8003', 'crit');
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, crownUnexposed, crownUnexposed.x, crownUnexposed.y, 1, 'elite');
      let unexpFlashIdx = -1;
      for (let i = 0; i < s.worldGfx.ops.length; i += 1) {
        if (s.worldGfx.ops[i]!.op === 'tri' && s.worldGfx.ops[i]!.color === 0xfffdf7) {
          unexpFlashIdx = i;
        }
      }
      const unexpPost = s.worldGfx.ops
        .slice(unexpFlashIdx + 1)
        .filter((o) => o.op === 'tri' && (o.color === 0xbae6fd || o.color === 0xfef08a));
      expect(unexpPost.length, 'unexposed barrage emits 0 post-flash weakpoint tris').toBe(0);
    });

    it('2. [R39-F3 #2] backs Boss outer shield arc with 0x0d1015@0.92 between soft 0x38bdf8 glow and bright rim on WebGL & Canvas2D (WCAG >= 3.0:1 over #bc8025/#FFFDF7, 8-tier monotonic)', () => {
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      s2d.sim.phase = 'combat';
      const cases = [
        { label: 'Ironspine F1', boss: makeIronspineAsher({ id: 8011, formIndex: 1, shield: 320, maxShield: 320, entranceComplete: true }) },
        { label: 'Veilcaster F1', boss: makeVeilcasterAsher({ id: 8012, formIndex: 1, shield: 480, maxShield: 480, entranceComplete: true }) },
        { label: 'Ashencrown F2', boss: makeAshencrownAsher({ id: 8013, formIndex: 2, shield: 720, maxShield: 720, entranceComplete: true }) },
      ];

      for (const tc of cases) {
        let prevBurn = -1;
        let prevWhite = -1;
        let lum0 = -1;
        let lum100 = -1;
        for (const fi of TIERS_8) {
          sGl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
          sGl.sim.ashers = [tc.boss];
          sGl.worldGfx.clear();
          sGl.drawAsher(sGl.worldGfx, tc.boss, 270, 320, 1, 'elite');
          expect(sGl.worldGfx.strokePathCount).toBe(0);

          const expectedRim = fi > 0 ? 0x7dd3fc : 0x5ea3cc;
          const expectedRimA = fi > 0 ? 0.96 : 0.92;
          const expectedGlowA = fi > 0 ? 0.3 : 0.22;

          let rimEnd = -1;
          for (let i = sGl.worldGfx.ops.length - 1; i >= 0; i -= 1) {
            const o = sGl.worldGfx.ops[i]!;
            if (o.op === 'tri' && o.color === expectedRim && Math.abs(o.alpha - expectedRimA) < 1e-4) {
              rimEnd = i;
              break;
            }
          }
          const rimStart = rimEnd - 19;
          expect(rimStart, `${tc.label} fi=${fi}: Boss shield rim rendered`).toBeGreaterThanOrEqual(40);
          // 20 dark backing tris immediately precede the 20 bright shield rim tris
          const backSlice = sGl.worldGfx.ops.slice(rimStart - 20, rimStart);
          expect(
            backSlice.every(
              (o) =>
                o.op === 'tri' &&
                o.color === BOSS_RING_BACKING_COLOR &&
                Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4,
            ),
            `${tc.label} fi=${fi}: 20 dark 0x0d1015@0.92 backing tris immediately precede Boss shield rim`,
          ).toBe(true);
          // Soft 0x38bdf8 outer blue glow precedes the dark backing
          const glowSlice = sGl.worldGfx.ops.slice(rimStart - 40, rimStart - 20);
          expect(
            glowSlice.every(
              (o) => o.op === 'tri' && o.color === 0x38bdf8 && Math.abs(o.alpha - expectedGlowA) < 1e-4,
            ),
            `${tc.label} fi=${fi}: soft 0x38bdf8 glow preserved behind dark backing`,
          ).toBe(true);

          assertBackedWcag(
            `${tc.label} shield fi=${fi}`,
            expectedRim,
            expectedRimA,
            BOSS_RING_BACKING_COLOR,
            BOSS_HIGH_CONTRAST_BACKING_ALPHA,
          );
          const lBurn = relativeLuminance(
            blendOverBg(
              expectedRim,
              expectedRimA,
              blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_HIGH_CONTRAST_BACKING_ALPHA, blendOverBg(0x38bdf8, expectedGlowA, 0xbc8025)),
            ),
          );
          const lWhite = relativeLuminance(
            blendOverBg(
              expectedRim,
              expectedRimA,
              blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_HIGH_CONTRAST_BACKING_ALPHA, blendOverBg(0x38bdf8, expectedGlowA, 0xfffdf7)),
            ),
          );
          expect(lBurn, `${tc.label} fi=${fi} monotonic burn`).toBeGreaterThanOrEqual(prevBurn - 1e-6);
          expect(lWhite, `${tc.label} fi=${fi} monotonic white`).toBeGreaterThanOrEqual(prevWhite - 1e-6);
          prevBurn = lBurn;
          prevWhite = lWhite;
          if (fi === 0) lum0 = lWhite;
          if (fi === 1) lum100 = lWhite;
        }
        expect(lum100, `${tc.label} shield 100% > 0%`).toBeGreaterThan(lum0);

        // Canvas2D backing check (drawPrecomputedArcFast uses clipped fillPath quads when clipBounds is set)
        s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        s2d.sim.ashers = [tc.boss];
        s2d.worldGfx.clear();
        s2d.drawAsher(s2d.worldGfx, tc.boss, 270, 320, 1, 'elite');
        let rimFillEnd = -1;
        for (let i = s2d.worldGfx.fillPathCalls.length - 1; i >= 0; i -= 1) {
          const f = s2d.worldGfx.fillPathCalls[i]!;
          if (f.color === 0x5ea3cc && Math.abs(f.alpha - 0.92) < 1e-4) {
            rimFillEnd = i;
            break;
          }
        }
        const rimFillIdx = rimFillEnd - 9;
        expect(rimFillIdx, `${tc.label} Canvas2D clipped shield rim fillPath`).toBeGreaterThanOrEqual(10);
        const backFills = s2d.worldGfx.fillPathCalls.slice(rimFillIdx - 10, rimFillIdx);
        expect(
          backFills.every(
            (f) =>
              f.color === BOSS_RING_BACKING_COLOR &&
              Math.abs(f.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4,
          ),
          `${tc.label} Canvas2D: 10 dark 0x0d1015@0.92 backing quads precede shield rim`,
        ).toBe(true);
      }
    });

    it('3. [R39-F3 #3] backs all 3 Boss telegraph progress arcs (heat_flare/lunge_surge/ranged_barrage) and barrage sightline beams & lock-on crossbars with >=0.85/0.92 dark backing across t=0..1 (WCAG >= 3.0:1)', () => {
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      s2d.sim.phase = 'combat';
      sGl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

      // 3A. heat_flare progress arc (18 segs = 36 tris, width 3.5 -> backing width 5.7)
      const hfBoss = makeIronspineAsher({
        id: 8021,
        formIndex: 2,
        x: 270,
        y: 340,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 54, // t = 0 worst case
        telegraphTotalTicks: 54,
      });
      sGl.worldGfx.clear();
      sGl.drawAsher(sGl.worldGfx, hfBoss, 270, 340, 1, 'elite');
      expect(sGl.worldGfx.strokePathCount).toBe(0);
      const hfArcIdx = sGl.worldGfx.ops.findIndex(
        (o) => o.op === 'tri' && o.color === 0xf59e0b && Math.abs(o.alpha - 0.84) < 1e-4,
      );
      expect(hfArcIdx, 'heat_flare progress arc found').toBeGreaterThanOrEqual(36);
      expect(
        sGl.worldGfx.ops
          .slice(hfArcIdx - 36, hfArcIdx)
          .every((o) => o.op === 'tri' && o.color === BOSS_RING_BACKING_COLOR && o.alpha >= 0.85 - 1e-4),
        'heat_flare progress arc preceded by 36 dark 0x0d1015 backing tris',
      ).toBe(true);
      assertBackedWcag('heat_flare arc OFF t=0', 0xf59e0b, 0.84, BOSS_RING_BACKING_COLOR, sGl.worldGfx.ops[hfArcIdx - 1]!.alpha);

      s2d.worldGfx.clear();
      s2d.drawAsher(s2d.worldGfx, hfBoss, 270, 340, 1, 'elite');
      const hfLineIdx = s2d.worldGfx.lineCalls.findIndex((l) => Math.abs(l.width - 3.5) < 1e-4);
      expect(hfLineIdx).toBeGreaterThan(0);
      expect(s2d.worldGfx.lineCalls[hfLineIdx - 1]!.color).toBe(BOSS_RING_BACKING_COLOR);
      expect(s2d.worldGfx.lineCalls[hfLineIdx - 1]!.width).toBeCloseTo(3.5 + BOSS_RING_BACKING_EXTRA_W, 4);

      // 3B. lunge_surge progress arc (18 segs = 36 tris, width 3 -> backing width 5.2)
      const lsBoss = makeIronspineAsher({
        id: 8022,
        formIndex: 3,
        x: 270,
        y: 340,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 45,
        telegraphTotalTicks: 45,
      });
      sGl.worldGfx.clear();
      sGl.drawAsher(sGl.worldGfx, lsBoss, 270, 340, 1, 'elite');
      expect(sGl.worldGfx.strokePathCount).toBe(0);
      const lsArcIdx = sGl.worldGfx.ops.findIndex(
        (o) => o.op === 'tri' && o.color === 0xe87a3e && Math.abs(o.alpha - 0.78) < 1e-4,
      );
      expect(lsArcIdx, 'lunge_surge progress arc found').toBeGreaterThanOrEqual(36);
      expect(
        sGl.worldGfx.ops
          .slice(lsArcIdx - 36, lsArcIdx)
          .every((o) => o.op === 'tri' && o.color === BOSS_RING_BACKING_COLOR && o.alpha >= 0.85 - 1e-4),
        'lunge_surge progress arc preceded by 36 dark 0x0d1015 backing tris',
      ).toBe(true);
      assertBackedWcag('lunge_surge arc OFF t=0', 0xe87a3e, 0.78, BOSS_RING_BACKING_COLOR, sGl.worldGfx.ops[lsArcIdx - 1]!.alpha);

      s2d.worldGfx.clear();
      s2d.drawAsher(s2d.worldGfx, lsBoss, 270, 340, 1, 'elite');
      const lsLineIdx = s2d.worldGfx.lineCalls.findIndex(
        (l) => l.color === 0xe87a3e && Math.abs(l.width - 3) < 1e-4,
      );
      expect(lsLineIdx).toBeGreaterThan(0);
      expect(s2d.worldGfx.lineCalls[lsLineIdx - 1]!.color).toBe(BOSS_RING_BACKING_COLOR);
      expect(s2d.worldGfx.lineCalls[lsLineIdx - 1]!.width).toBeCloseTo(3 + BOSS_RING_BACKING_EXTRA_W, 4);

      // 3C. ranged_barrage progress arc + sightline beams (t=0..1) + lock-on crossbars (strictly clipped <= 820)
      for (const ticksLeft of [50, 25, 1]) {
        const rbBoss = makeVeilcasterAsher({
          id: 8023,
          formIndex: 2,
          x: 270,
          y: 340,
          shield: 0,
          maxShield: 0,
          entranceComplete: true,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: ticksLeft,
          telegraphTotalTicks: 50,
        });
        sGl.worldGfx.clear();
        sGl.drawAsher(sGl.worldGfx, rbBoss, 270, 340, 1, 'elite');
        expect(sGl.worldGfx.strokePathCount).toBe(0);

        const rbArcIdx = sGl.worldGfx.ops.findIndex(
          (o) => o.op === 'tri' && o.color === 0xd99226 && Math.abs(o.alpha - 0.78) < 1e-4,
        );
        expect(rbArcIdx, `barrage tLeft=${ticksLeft}: progress arc found`).toBeGreaterThanOrEqual(36);
        expect(
          sGl.worldGfx.ops
            .slice(rbArcIdx - 36, rbArcIdx)
            .every((o) => o.op === 'tri' && o.color === BOSS_RING_BACKING_COLOR && o.alpha >= 0.85 - 1e-4),
          `barrage tLeft=${ticksLeft}: progress arc preceded by 36 dark 0x0d1015 backing tris`,
        ).toBe(true);

        // Sightline beam backings (0x0b0e14): alpha raised to >= 0.85 even at t=0 (was 0.374!)
        const beamBackOps = sGl.worldGfx.ops.filter(
          (o) => o.op === 'tri' && o.color === 0x0b0e14 && Math.max(o.y!, o.y1!, o.y2!) >= 815,
        );
        expect(beamBackOps.length, `barrage tLeft=${ticksLeft}: 3 sightline beam backings = 6 tris`).toBe(6);
        for (const bo of beamBackOps) {
          expect(bo.alpha, `barrage tLeft=${ticksLeft}: beam backing alpha >= 0.85`).toBeGreaterThanOrEqual(0.85 - 1e-4);
        }
        const teleProgress = 1 - ticksLeft / 50;
        const beamAlpha = Math.min(0.82, Math.max(0.68, 0.68 + teleProgress * 0.12));
        assertBackedWcag(`barrage beam OFF tLeft=${ticksLeft}`, 0xd99226, beamAlpha, 0x0b0e14, beamBackOps[0]!.alpha);

        // Lock-on crossbar backings (0x0d1015 near y=820, 3 bolts * 2 legs * 2 tris = 12 tris, strictly clipped <= 820)
        const crossBackIndices: number[] = [];
        const crossFgIndices: number[] = [];
        for (let i = rbArcIdx + 36; i < sGl.worldGfx.ops.length; i += 1) {
          const o = sGl.worldGfx.ops[i]!;
          if (o.op !== 'tri') continue;
          const minY = Math.min(o.y!, o.y1!, o.y2!);
          const maxY = Math.max(o.y!, o.y1!, o.y2!);
          if (minY >= 805 && maxY <= 820 + 1e-4) {
            if (o.color === BOSS_RING_BACKING_COLOR && o.alpha >= 0.85 - 1e-4) {
              crossBackIndices.push(i);
            } else if (o.color === 0xd99226 && Math.abs(o.alpha - 0.78) < 1e-4) {
              crossFgIndices.push(i);
            }
          }
          expect(maxY, `barrage tLeft=${ticksLeft}: zero bleed past defenseLineY=820`).toBeLessThanOrEqual(820 + 1e-4);
        }
        // Each horizontal crossbar backing clips cleanly at y=820 (pentagon -> 3 tris + 2 vertical tris = 5 tris/bolt -> 15 tris total)
        expect(crossBackIndices.length, `barrage tLeft=${ticksLeft}: >=12 clipped crossbar dark backing tris`).toBeGreaterThanOrEqual(12);
        expect(crossFgIndices.length, `barrage tLeft=${ticksLeft}: 12 crossbar fg tris`).toBe(12);
        expect(Math.max(...crossBackIndices)).toBeLessThan(Math.min(...crossFgIndices));
        assertBackedWcag(
          `barrage crossbar OFF tLeft=${ticksLeft}`,
          0xd99226,
          0.78,
          BOSS_RING_BACKING_COLOR,
          sGl.worldGfx.ops[crossBackIndices[0]!]!.alpha,
        );
      }
    });

    it('4. [R39-F3 #4] backs Veilcaster tether anchor escort outer halo ring via drawBackedBossRingFast on WebGL & Canvas2D (WCAG >= 3.0:1 over #bc8025/#FFFDF7, 8-tier monotonic)', () => {
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      const glInt = sGl as unknown as {
        drawTetherAnchorHalo: (g: AuditMockGraphics, a: Asher, x: number, y: number, flashVisible: boolean) => void;
        visualTimeMs: number;
      };
      const d2Int = s2d as unknown as {
        drawTetherAnchorHalo: (g: AuditMockGraphics, a: Asher, x: number, y: number, flashVisible: boolean) => void;
        visualTimeMs: number;
      };
      const escort = makeTetheredHusk(8031, 9001, 270, 360);
      glInt.visualTimeMs = 136; // sin > 0
      d2Int.visualTimeMs = 136;

      let prevBurn = -1;
      let prevWhite = -1;
      for (const fi of TIERS_8) {
        sGl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };
        sGl.worldGfx.clear();
        glInt.drawTetherAnchorHalo(sGl.worldGfx, escort, escort.x, escort.y, fi > 0);
        expect(sGl.worldGfx.strokePathCount).toBe(0);
        // 16-seg backing ring (32 tris) strictly precedes 16-seg foreground ring (32 tris)
        const backTris = sGl.worldGfx.ops.slice(0, 32);
        const fgTris = sGl.worldGfx.ops.slice(32, 64);
        expect(
          backTris.every(
            (o) =>
              o.op === 'tri' &&
              o.color === BOSS_RING_BACKING_COLOR &&
              Math.abs(o.alpha - 0.88) <= 1e-4,
          ),
          `tether halo fi=${fi}: 32 dark 0x0d1015@0.88 backing tris first (R67-F5 parity)`,
        ).toBe(true);
        const expectedColor = fi > 0 ? 0x7dd3fc : 0x5ea3cc;
        expect(fgTris.every((o) => o.op === 'tri' && o.color === expectedColor)).toBe(true);
        assertBackedWcag(`tether halo fi=${fi}`, fgTris[0]!.color, fgTris[0]!.alpha, backTris[0]!.color, backTris[0]!.alpha);

        const lBurn = relativeLuminance(
          blendOverBg(fgTris[0]!.color, fgTris[0]!.alpha, blendOverBg(backTris[0]!.color, backTris[0]!.alpha, 0xbc8025)),
        );
        const lWhite = relativeLuminance(
          blendOverBg(fgTris[0]!.color, fgTris[0]!.alpha, blendOverBg(backTris[0]!.color, backTris[0]!.alpha, 0xfffdf7)),
        );
        expect(lBurn).toBeGreaterThanOrEqual(prevBurn - 1e-6);
        expect(lWhite).toBeGreaterThanOrEqual(prevWhite - 1e-6);
        prevBurn = lBurn;
        prevWhite = lWhite;
      }

      // Canvas2D backing check
      s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s2d.worldGfx.clear();
      d2Int.drawTetherAnchorHalo(s2d.worldGfx, escort, escort.x, escort.y, false);
      expect(s2d.worldGfx.lineCalls.length).toBeGreaterThanOrEqual(2);
      expect(s2d.worldGfx.lineCalls[0]!.color).toBe(BOSS_RING_BACKING_COLOR);
      expect(s2d.worldGfx.lineCalls[0]!.alpha).toBeCloseTo(0.88, 4);
      expect(s2d.worldGfx.lineCalls[0]!.width).toBeCloseTo(2.4 + BOSS_RING_BACKING_EXTRA_W, 4);
      expect(s2d.worldGfx.lineCalls[1]!.color).toBe(0x5ea3cc);
    });

    it('5. [R39-F3 #5] enables 0x0d1015@0.92 hull outline dark backing for Boss hulls (warm-gold/bright contours across Ironspine/Veilcaster/Breachfang/Ashencrown) on WebGL (0 strokePath) & Canvas2D', () => {
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      sGl.sim.phase = 'combat';
      s2d.sim.phase = 'combat';
      const bossCases = [
        { label: 'Ironspine F2 amber', boss: makeIronspineAsher({ id: 8041, formIndex: 2, entranceComplete: true }), strokeOff: 0xf59e0b, strokeOn: 0xf59e0b },
        { label: 'Veilcaster F2 gold', boss: makeVeilcasterAsher({ id: 8042, formIndex: 2, entranceComplete: true }), strokeOff: 0xd99226, strokeOn: 0xfbbf24 },
        { label: 'Breachfang F1 orange', boss: makeBreachfangAsher({ id: 8043, formIndex: 1, entranceComplete: true }), strokeOff: 0xd98632, strokeOn: 0xfb923c },
        { label: 'Breachfang F3 gold', boss: makeBreachfangAsher({ id: 8044, formIndex: 3, entranceComplete: true }), strokeOff: 0xdcb93a, strokeOn: 0xfde047 },
        { label: 'Ashencrown F2 gold', boss: makeAshencrownAsher({ id: 8045, formIndex: 2, entranceComplete: true }), strokeOff: 0xd99a24, strokeOn: 0xfbbf24 },
        { label: 'Ashencrown F3 gold', boss: makeAshencrownAsher({ id: 8046, formIndex: 3, entranceComplete: true }), strokeOff: 0xdcb93a, strokeOn: 0xfde047 },
      ];

      for (const tc of bossCases) {
        for (const flashOn of [false, true]) {
          sGl.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: flashOn, flashIntensity: flashOn ? 1 : 0 };
          sGl.sim.ashers = [tc.boss];
          sGl.worldGfx.clear();
          sGl.drawAsher(sGl.worldGfx, tc.boss, 270, 340, 1, 'elite');
          expect(sGl.worldGfx.strokePathCount, `${tc.label} WebGL 0 strokePath`).toBe(0);
          expect(sGl.worldGfx.strokeRectCount, `${tc.label} WebGL 0 strokeRect`).toBe(0);

          const expectedStroke = flashOn ? tc.strokeOn : tc.strokeOff;
          // Star fan hullStroke triangles have apex (x, y) centered at (cx, 340) with alpha === 1
          const hullStrokeStart = sGl.worldGfx.ops.findIndex(
            (o) =>
              o.op === 'tri' &&
              o.color === expectedStroke &&
              o.alpha === 1 &&
              o.y !== undefined &&
              Math.abs(o.y - 340) < 1e-4,
          );
          expect(hullStrokeStart, `${tc.label} flash=${flashOn}: hullStroke fan found`).toBeGreaterThan(0);
          const preceding = sGl.worldGfx.ops[hullStrokeStart - 1]!;
          expect(
            preceding.op === 'tri' &&
              preceding.color === BOSS_RING_BACKING_COLOR &&
              Math.abs(preceding.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4,
            `${tc.label} flash=${flashOn}: 0x0d1015@0.92 hull dark backing immediately precedes hullStroke`,
          ).toBe(true);
          assertBackedWcag(
            `${tc.label} hull flash=${flashOn}`,
            expectedStroke,
            1,
            BOSS_RING_BACKING_COLOR,
            BOSS_HIGH_CONTRAST_BACKING_ALPHA,
          );
        }

        // Canvas2D unclipped path: dark contour lineStyle strictly precedes 2.5px hullStroke
        s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        s2d.sim.ashers = [tc.boss];
        s2d.worldGfx.clear();
        s2d.drawAsher(s2d.worldGfx, tc.boss, 270, 340, 1, 'elite');
        const hullLineIdx = s2d.worldGfx.lineCalls.findIndex(
          (l) => l.color === tc.strokeOff && Math.abs(l.width - 2.5) < 1e-4 && l.alpha === 1,
        );
        expect(hullLineIdx, `${tc.label} Canvas2D hull stroke found`).toBeGreaterThan(0);
        const backLine = s2d.worldGfx.lineCalls[hullLineIdx - 1]!;
        expect(backLine.color).toBe(BOSS_RING_BACKING_COLOR);
        expect(backLine.alpha).toBeCloseTo(BOSS_HIGH_CONTRAST_BACKING_ALPHA, 4);
        expect(backLine.width).toBeGreaterThan(2.5);
      }
    });

    it('6. [R39-F4 #1] marks bossHudNeedsPostStepResync on boss_warning (without double horn) and rule_override (T20 Law 1 walkIn.fullyInFrame synced on Frame 0)', () => {
      // 6A. boss_warning triggers Frame-0 post-step resync & horn never double-plays
      const sWarn = attachSceneMocks(new AshtideScene(), true);
      const warnInt = sWarn as unknown as {
        bossHudNeedsPostStepResync: boolean;
        soundEngine: { playBossWarningHorn: (tide?: number | string) => boolean };
        syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
      };
      sWarn.sim.phase = 'combat';
      sWarn.sim.tide = 5;
      sWarn.sim.tideState.tideTick = 100;
      sWarn.sim.tideState.bossWarningEmitted = true;
      sWarn.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 205, // 105 ticks left (<= 120 lead ticks, warningProgress > 0.08 -> bannerAlpha = 1)
          laneX: 270,
          spec: {
            kind: 'tidebringer-ironspine',
            name: '铁脊执潮者',
            isBoss: true,
            tidebringerId: 'tidebringer-ironspine',
            archetype: 'warden',
            hp: 1000,
            maxHp: 1000,
            radius: 44,
            speed: 36,
            armor: 0,
            hardness: 0.25,
            shield: 200,
            maxShield: 200,
          },
        } as unknown as (typeof sWarn.sim.tideState.pendingSpawns)[number],
      ];
      warnInt.bossHudNeedsPostStepResync = false;
      const hornSpy = vi.spyOn(warnInt.soundEngine, 'playBossWarningHorn');
      sWarn.consumeSimEvents([
        {
          type: 'boss_warning',
          tick: 100,
          tide: 5,
          name: '铁脊执潮者',
          leadTicks: 105,
          corridorCenterX: 270,
          corridorHalfWidth: 70,
        } as SimEvent,
      ]);
      expect(warnInt.bossHudNeedsPostStepResync, 'boss_warning sets bossHudNeedsPostStepResync = true').toBe(true);
      const hornsAfterConsume = hornSpy.mock.calls.length;
      // Post-step resync calls syncBossPresentationSnapshot(0, false) — warning active on Frame 0, zero extra horn
      warnInt.syncBossPresentationSnapshot(0, false);
      const warnState = sWarn.bossPresentation.getState().warning;
      expect(warnState.warningActive, 'Frame-0 warningActive = true').toBe(true);
      expect(warnState.edgePulseAlpha, 'Frame-0 red vignette edgePulseAlpha > 0').toBeGreaterThan(0);
      expect(warnState.bannerAlpha, 'Frame-0 warning bannerAlpha > 0').toBeGreaterThan(0);
      expect(hornSpy.mock.calls.length, 'post-step resync adds 0 extra warning horn calls').toBe(hornsAfterConsume);
      // Next frame normal sync(16.6, true) also never replays horn
      warnInt.syncBossPresentationSnapshot(16.6, true);
      expect(hornSpy.mock.calls.length, 'Frame-1 normal sync adds 0 duplicate horn calls').toBe(hornsAfterConsume);
      expect(hornSpy.mock.calls.length, 'total warning horns <= 1').toBeLessThanOrEqual(1);
      hornSpy.mockRestore();

      // 6B. rule_override (T20 Ashencrown Law 1 entrance completion) triggers Frame-0 post-step resync
      const sLaw = attachSceneMocks(new AshtideScene(), true);
      const lawInt = sLaw as unknown as {
        bossHudNeedsPostStepResync: boolean;
        syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
      };
      sLaw.sim.phase = 'combat';
      sLaw.sim.tide = 20;
      const crownEntering = makeAshencrownAsher({
        id: 8051,
        formIndex: 1,
        x: 270,
        y: 120,
        entranceComplete: false,
      });
      sLaw.sim.ashers = [crownEntering];
      lawInt.syncBossPresentationSnapshot(16.6, false);
      expect(sLaw.bossPresentation.getState().walkIn.fullyInFrame).toBe(false);

      // Tick where Ashencrown completes entrance and triggers rule_override Law 1
      crownEntering.y = 181;
      crownEntering.entranceComplete = true;
      sLaw.sim.tick += 1;
      lawInt.bossHudNeedsPostStepResync = false;
      sLaw.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: sLaw.sim.tick,
          targetId: crownEntering.id,
          kind: crownEntering.kind,
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: crownEntering.x,
          y: crownEntering.y,
          value: 1,
        } as SimEvent,
      ]);
      expect(lawInt.bossHudNeedsPostStepResync, 'rule_override sets bossHudNeedsPostStepResync = true').toBe(true);
      lawInt.syncBossPresentationSnapshot(0, false);
      expect(sLaw.bossPresentation.getState().walkIn.fullyInFrame, 'Frame-0 walkIn.fullyInFrame = true after rule_override').toBe(true);
    });

    it('7. [R39-F4 #2] bypasses 66ms numeric Boss HP text throttle on phase shift even when shield>0 both before & after and form width matches, and resets lastBossBarFormIndex in resetBossHudCache()', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        visualTimeMs: number;
        lastBossBarFormIndex: number;
        bossBarHpLabel: { text: string };
        drawBossHudAndWarning: (g: AuditMockGraphics) => void;
        resetBossHudCache: () => void;
      };
      s.sim.phase = 'combat';
      s.sim.tide = 10;
      const veil = makeVeilcasterAsher({
        id: 8061,
        formIndex: 1,
        hp: 3000,
        maxHp: 4500,
        shield: 120,
        maxShield: 600,
        entranceComplete: true,
      });
      s.sim.ashers = [veil];
      internals.visualTimeMs = 1000;
      s.bossPresentation.update(
        { tide: 10, tideTick: 400, pendingSpawns: [], activeBoss: veil, visualTimeMs: 1000 },
        16.6,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      internals.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossBarHpLabel.text).toContain('3000');
      expect(internals.bossBarHpLabel.text).toContain('120');
      expect(internals.lastBossBarFormIndex).toBe(1);

      // Control inside 66ms on SAME form: numeric text stays throttled
      veil.hp = 2980;
      veil.shield = 110;
      internals.visualTimeMs = 1016;
      s.bossPresentation.update(
        { tide: 10, tideTick: 401, pendingSpawns: [], activeBoss: veil, visualTimeMs: 1016 },
        16.6,
        DEFAULT_ACCESSIBILITY,
      );
      s.hudGfx.clear();
      internals.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossBarHpLabel.text, 'same-form <66ms stays throttled').toContain('3000');

      // Phase shift F1 -> F2 only 32ms after last text refresh (< 66ms!), shield > 0 BOTH before (120) and after (750), same maxHp!
      veil.formIndex = 2;
      veil.hp = 2925;
      veil.shield = 750;
      veil.maxShield = 750;
      internals.visualTimeMs = 1032;
      s.bossPresentation.onPhaseChange(1, 2, DEFAULT_ACCESSIBILITY, veil.kind);
      s.bossPresentation.update(
        { tide: 10, tideTick: 402, pendingSpawns: [], activeBoss: veil, visualTimeMs: 1032 },
        16.6,
        DEFAULT_ACCESSIBILITY,
      );
      // Force equal formLabel width so availWChanged stays false (isolates formIndex / justShiftedPhase bypass!)
      s.bossPresentation.getState().bar.formLabel = '形态二';
      (s as unknown as { lastBossBarFormText: string }).lastBossBarFormText = '形态二';
      s.hudGfx.clear();
      internals.drawBossHudAndWarning(s.hudGfx);
      expect(internals.bossBarHpLabel.text, 'phase-shift <66ms immediately shows new HP 2925').toContain('2925');
      expect(internals.bossBarHpLabel.text, 'phase-shift <66ms immediately shows new shield 750').toContain('750');
      expect(internals.lastBossBarFormIndex).toBe(2);

      // resetBossHudCache clears lastBossBarFormIndex back to -1
      internals.resetBossHudCache();
      expect(internals.lastBossBarFormIndex).toBe(-1);
    });

    it('8. [R39-F2] switches heat_flare telegraph preview to cool-cyan vent-ready posture across Boss danger ring, turret arc & bottom heat bar when isTurretHeatFlareVentReady=true (WCAG >= 3.0:1, strict 8-tier monotonic), while preserving warm amber/coral when not ready', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      const internals = s as unknown as {
        visualTimeMs: number;
        fxGfx: AuditMockGraphics;
        drawTurret: (g: AuditMockGraphics, fx: AuditMockGraphics, ang: number, recoil: number) => void;
        renderHud: () => void;
      };
      const d2Int = s2d as unknown as {
        visualTimeMs: number;
        fxGfx: AuditMockGraphics;
        drawTurret: (g: AuditMockGraphics, fx: AuditMockGraphics, ang: number, recoil: number) => void;
        renderHud: () => void;
      };

      const bfFlare = makeBreachfangAsher({
        id: 8071,
        formIndex: 2,
        x: 270,
        y: 360,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 54,
      });
      s.sim.phase = 'combat';
      s.sim.tide = 15;
      s.sim.ashers = [bfFlare];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 6;
      s.sim.turret.heat = 88; // 88 + 16 = 104 >= 100 (would trigger coral-rose danger ring if NOT vent-ready!)
      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      expect(isTurretHeatFlareVentReady(s.sim.turret)).toBe(true);
      internals.visualTimeMs = 150;

      const isCoolCyan = (hex: number): boolean => {
        const r = (hex >>> 16) & 0xff;
        const g = (hex >>> 8) & 0xff;
        const b = hex & 0xff;
        return b >= 200 && g >= 160 && b - r >= 65;
      };
      const isCoralDanger = (hex: number): boolean => {
        const r = (hex >>> 16) & 0xff;
        const g = (hex >>> 8) & 0xff;
        const b = hex & 0xff;
        return r === 255 && g >= 148 && g <= 180 && b >= 148 && b <= 190;
      };

      // 8A. Vent-ready across all 8 Flash tiers: strict monotonic luminance + WCAG >= 3.0:1 + 0 coral/amber surge
      let prevBossOuterLum = -1;
      let prevBossArcLum = -1;
      let prevTurretLum = -1;
      let prevBarLum = -1;
      for (const fi of TIERS_8) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fi > 0, flashIntensity: fi };

        // Site 1: Boss telegraph shrinking ring, progress arc & outer ring
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bfFlare, bfFlare.x, bfFlare.y, 1, 'elite');
        expect(s.worldGfx.strokePathCount).toBe(0);
        expect(
          s.worldGfx.ops.some((o) => o.op === 'tri' && isCoralDanger(o.color)),
          `fi=${fi}: zero coral-rose danger ring while vent-ready`,
        ).toBe(false);
        const bossCyanTris = s.worldGfx.ops.filter((o) => o.op === 'tri' && isCoolCyan(o.color));
        // 40 (outer ring) + 36 (progress arc) + 40 (overheat-averted outer ring) = >= 116 cyan tris
        expect(bossCyanTris.length, `fi=${fi}: Boss vent-ready cool-cyan rings >= 116 tris`).toBeGreaterThanOrEqual(116);
        const arcCyanIdx = s.worldGfx.ops.findIndex(
          (o) => o.op === 'tri' && isCoolCyan(o.color) && o.alpha >= 0.83 && o.alpha <= 0.985,
        );
        expect(arcCyanIdx).toBeGreaterThan(0);
        const outerCyanOp = bossCyanTris[bossCyanTris.length - 1]!;
        const arcCyanOp = s.worldGfx.ops[arcCyanIdx]!;
        assertBackedWcag(`boss vent arc fi=${fi}`, arcCyanOp.color, arcCyanOp.alpha, BOSS_RING_BACKING_COLOR, BOSS_RING_BACKING_ALPHA);
        assertBackedWcag(`boss vent outer fi=${fi}`, outerCyanOp.color, outerCyanOp.alpha, BOSS_RING_BACKING_COLOR, BOSS_HIGH_CONTRAST_BACKING_ALPHA);
        const backedBurn = blendOverBg(BOSS_RING_BACKING_COLOR, BOSS_HIGH_CONTRAST_BACKING_ALPHA, 0xbc8025);
        const curArcLum = relativeLuminance(blendOverBg(arcCyanOp.color, arcCyanOp.alpha, backedBurn));
        const curOuterLum = relativeLuminance(blendOverBg(outerCyanOp.color, outerCyanOp.alpha, backedBurn));
        expect(curArcLum, `fi=${fi}: Boss vent arc strictly monotonic`).toBeGreaterThan(prevBossArcLum);
        expect(curOuterLum, `fi=${fi}: Boss vent outer ring strictly monotonic`).toBeGreaterThan(prevBossOuterLum);
        prevBossArcLum = curArcLum;
        prevBossOuterLum = curOuterLum;

        // Site 2: Turret projected cooling arc (cool cyan with 0x0d1015@0.92 backing, zero crimson cap tick)
        s.worldGfx.clear();
        internals.fxGfx.clear();
        internals.drawTurret(s.worldGfx, internals.fxGfx, -Math.PI / 2, 0);
        expect(s.worldGfx.strokePathCount).toBe(0);
        const turretBackIdx = s.worldGfx.ops.findIndex(
          (o) =>
            o.op === 'tri' &&
            o.color === BOSS_RING_BACKING_COLOR &&
            Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4,
        );
        expect(turretBackIdx, `fi=${fi}: turret vent arc dark backing present`).toBeGreaterThan(-1);
        const turretCyanAfter = s.worldGfx.ops
          .slice(turretBackIdx)
          .find((o) => o.op === 'tri' && isCoolCyan(o.color));
        expect(turretCyanAfter, `fi=${fi}: turret vent cool-cyan arc present`).toBeDefined();
        assertBackedWcag(
          `turret vent arc fi=${fi}`,
          turretCyanAfter!.color,
          turretCyanAfter!.alpha,
          BOSS_RING_BACKING_COLOR,
          BOSS_HIGH_CONTRAST_BACKING_ALPHA,
        );
        const curTurretLum = relativeLuminance(
          blendOverBg(turretCyanAfter!.color, turretCyanAfter!.alpha, backedBurn),
        );
        expect(curTurretLum, `fi=${fi}: turret vent arc strictly monotonic`).toBeGreaterThan(prevTurretLum);
        prevTurretLum = curTurretLum;

        // Site 3: Bottom heat bar projected cooling band (cool cyan fillRect inside y=939 bar, zero amber surge / crimson cap)
        s.hudGfx.clear();
        internals.renderHud();
        expect(s.hudGfx.strokeRectCount).toBe(0);
        const barCyanRects = s.hudGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            isCoolCyan(o.color) &&
            o.y !== undefined &&
            Math.abs(o.y - 939) < 0.1 &&
            o.h !== undefined &&
            Math.abs(o.h - 5) < 0.1,
        );
        expect(barCyanRects.length, `fi=${fi}: bottom heat bar cool-cyan vent rect rendered`).toBe(1);
        const barAmberSurge = s.hudGfx.ops.filter(
          (o) =>
            o.op === 'rect' &&
            o.y !== undefined &&
            Math.abs(o.y - 939) < 0.1 &&
            o.h !== undefined &&
            Math.abs(o.h - 5) < 0.1 &&
            o.x !== undefined &&
            o.x > 18 + 206 * 0.85 &&
            ((o.color >>> 16) & 0xff) >= 240 &&
            (o.color & 0xff) <= 60,
        );
        expect(barAmberSurge.length, `fi=${fi}: zero amber +heat surge rect while vent-ready`).toBe(0);
        const barCyan = barCyanRects[0]!;
        assertBackedWcag(
          `bottom bar vent fi=${fi}`,
          barCyan.color,
          barCyan.alpha,
          BOSS_RING_BACKING_COLOR,
          BOSS_HIGH_CONTRAST_BACKING_ALPHA,
        );
        const curBarLum = relativeLuminance(blendOverBg(barCyan.color, barCyan.alpha, backedBurn));
        expect(curBarLum, `fi=${fi}: bottom bar vent strictly monotonic`).toBeGreaterThan(prevBarLum);
        prevBarLum = curBarLum;
      }

      // 8B. Canvas2D parity on turret arc while vent-ready
      s2d.sim.phase = 'combat';
      s2d.sim.tide = 15;
      s2d.sim.ashers = [bfFlare];
      s2d.sim.turret.spec = { ...s2d.sim.turret.spec, maxHeat: 100 };
      s2d.sim.turret.overheated = false;
      s2d.sim.turret.shotsFired = 6;
      s2d.sim.turret.heat = 88;
      s2d.sim.turret.recoil = 0;
      s2d.sim.turret.fireCooldown = 0;
      s2d.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      d2Int.visualTimeMs = 150;
      s2d.worldGfx.clear();
      d2Int.fxGfx.clear();
      d2Int.drawTurret(s2d.worldGfx, d2Int.fxGfx, -Math.PI / 2, 0);
      expect(
        s2d.worldGfx.lineCalls.some((l) => l.color === 0x5ea3cc),
        'Canvas2D turret renders cool-cyan vent arc when ready',
      ).toBe(true);

      // 8C. Control states where isTurretHeatFlareVentReady === false MUST preserve warm amber/coral warning
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      for (const ctrl of [
        { label: 'actively firing (fireCooldown>0)', shotsFired: 6, heat: 88, fireCooldown: 0.08, recoil: 0 },
        { label: 'recoil active (recoil>0)', shotsFired: 6, heat: 88, fireCooldown: 0, recoil: 0.25 },
        { label: 'unfired barrel (shotsFired=0)', shotsFired: 0, heat: 88, fireCooldown: 0, recoil: 0 },
      ]) {
        s.sim.turret.overheated = false;
        s.sim.turret.shotsFired = ctrl.shotsFired;
        s.sim.turret.heat = ctrl.heat;
        s.sim.turret.fireCooldown = ctrl.fireCooldown;
        s.sim.turret.recoil = ctrl.recoil;
        expect(isTurretHeatFlareVentReady(s.sim.turret), ctrl.label).toBe(false);

        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, bfFlare, bfFlare.x, bfFlare.y, 1, 'elite');
        expect(
          s.worldGfx.ops.some((o) => o.op === 'tri' && isCoralDanger(o.color)),
          `${ctrl.label}: preserves coral-rose overheat danger ring`,
        ).toBe(true);

        s.hudGfx.clear();
        internals.renderHud();
        expect(
          s.hudGfx.ops.some(
            (o) =>
              o.op === 'rect' &&
              isCoolCyan(o.color) &&
              o.y !== undefined &&
              Math.abs(o.y - 939) < 0.1 &&
              o.h !== undefined &&
              Math.abs(o.h - 5) < 0.1,
          ),
          `${ctrl.label}: zero cool-cyan vent rect on bottom bar`,
        ).toBe(false);
        expect(
          s.hudGfx.ops.some(
            (o) =>
              o.op === 'rect' &&
              o.color === 0xfbbf24 &&
              o.y !== undefined &&
              Math.abs(o.y - 939) < 0.1 &&
              o.h !== undefined &&
              Math.abs(o.h - 5) < 0.1,
          ),
          `${ctrl.label}: preserves warm amber +heat surge rect on bottom bar`,
        ).toBe(true);
      }
    });
  });

  describe('Commit #80B — Boss Counterplay Callouts & Zero-Heat Vent-Ready Closure', () => {
    it('1. [Commit #80B] resolves all 5 charge_interrupt callout priority routes (齐射反噬! > 裸核反噬! > 齐射打断! > 破甲崩裂! > 冲锋打断!), handles no-preStep synthetic events & Ironspine P3 lunge_surge controls, preserves Core Feel Rank #5 & [B] Flash-ON/OFF CR >= 7:1', () => {
      const s = attachSceneMocks(new AshtideScene(), true);
      const internals = s as unknown as {
        capturePreStepAsherSnapshots: () => void;
        preStepAsherById: Map<number, unknown>;
        sweepCalloutLabel: AuditMockText;
        sweepCalloutIsBossPriority: boolean;
        sweepCalloutBossKind: 'interrupt' | 'tether' | 'vent' | null;
        particles: Array<{ active: boolean; kind: string }>;
        soundEngine: { playShieldBlockClang: () => void };
        armReticleCounterplayBreakCue: (kind: 1 | 2) => void;
      };
      s.sim.phase = 'combat';
      const resetState = (flashOn: boolean) => {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
        };
        internals.preStepAsherById.clear();
        for (const p of internals.particles) p.active = false;
        internals.sweepCalloutLabel.setText('');
        internals.sweepCalloutLabel.setVisible(false);
        internals.sweepCalloutBossKind = null;
      };

      const makeInterruptEv = (
        targetId: number,
        kind: string,
        tick: number,
        extra: Partial<{ backfireShieldDamage: number; counterplayBreak: boolean; value: number }> = {},
      ): SimEvent =>
        ({
          type: 'boss_ability',
          tick,
          targetId,
          kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 380,
          value: extra.value ?? 180,
          ...(extra.backfireShieldDamage !== undefined
            ? { backfireShieldDamage: extra.backfireShieldDamage }
            : {}),
          ...(extra.counterplayBreak !== undefined
            ? { counterplayBreak: extra.counterplayBreak }
            : {}),
        }) as SimEvent;

      const reticleSpy = vi.spyOn(internals, 'armReticleCounterplayBreakCue');
      const clangSpy = vi.spyOn(internals.soundEngine, 'playShieldBlockClang');

      // Route 1: 齐射反噬! wins highest priority even when counterplayBreak === true is also set
      resetState(true);
      const crownShield = makeAshencrownAsher({
        id: 8081,
        formIndex: 2,
        x: 270,
        y: 380,
        shield: 720,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.tide = 20;
      s.sim.ashers = [crownShield];
      internals.capturePreStepAsherSnapshots();
      crownShield.shield = 504;
      crownShield.telegraphKind = null;
      s.consumeSimEvents([
        makeInterruptEv(crownShield.id, crownShield.kind, 2001, {
          backfireShieldDamage: 216,
          counterplayBreak: true,
        }),
      ]);
      expect(internals.sweepCalloutLabel.text, 'Route 1: shieldBackfired > bareCoreBackfired').toBe('齐射反噬!');
      expect(internals.sweepCalloutBossKind).toBe('interrupt');
      expect(reticleSpy).toHaveBeenLastCalledWith(1);
      expect(clangSpy).toHaveBeenCalledTimes(1);

      // Route 2a: 裸核反噬! — T20 Ashencrown P2 bare-core overload with preStep captured (0 shield backfire, counterplayBreak: true)
      clangSpy.mockClear();
      resetState(true);
      const crownBare = makeAshencrownAsher({
        id: 8082,
        formIndex: 2,
        x: 270,
        y: 380,
        shield: 0,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [crownBare];
      internals.capturePreStepAsherSnapshots();
      crownBare.telegraphKind = null;
      s.consumeSimEvents([
        makeInterruptEv(crownBare.id, crownBare.kind, 2002, { counterplayBreak: true }),
      ]);
      expect(internals.sweepCalloutLabel.text, 'Route 2a: Ashencrown P2 bare core -> 裸核反噬!').toBe('裸核反噬!');
      expect(internals.sweepCalloutLabel.style.color).toBe('#fde047');
      expect(internals.sweepCalloutBossKind).toBe('interrupt');
      expect(reticleSpy).toHaveBeenLastCalledWith(1);
      expect(clangSpy, 'bare core backfire plays 0 shield clang').toHaveBeenCalledTimes(0);
      expect(
        internals.particles.filter((p) => p.active && p.kind === 'shard').length,
        'bare core backfire emits 0 shield shatter shards',
      ).toBe(0);

      // Live [B] Flash-OFF toggle dims 裸核反噬! from #fde047 -> #e0c98a with CR >= 7:1
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
      s.cycleFlashAccessibility();
      expect(internals.sweepCalloutLabel.style.color).toBe('#e0c98a');

      // Route 2b: 裸核反噬! — same-tick P2 -> P3 transition preserves ranged_barrage from preStep
      resetState(false);
      const crownShift = makeAshencrownAsher({
        id: 8083,
        formIndex: 2,
        x: 270,
        y: 380,
        shield: 0,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [crownShift];
      internals.capturePreStepAsherSnapshots();
      crownShift.formIndex = 3;
      crownShift.telegraphKind = null;
      s.consumeSimEvents([
        makeInterruptEv(crownShift.id, crownShift.kind, 2003, { counterplayBreak: true }),
      ]);
      expect(internals.sweepCalloutLabel.text, 'Route 2b: same-tick P2->P3 preserves 裸核反噬!').toBe('裸核反噬!');
      expect(internals.sweepCalloutLabel.style.color).toBe('#e0c98a');

      // Route 2c: 裸核反噬! — synthetic event with NO preStep (falls back to livingBoss P2 pressure.kind)
      resetState(true);
      const crownNoPre = makeAshencrownAsher({
        id: 8084,
        formIndex: 2,
        x: 270,
        y: 380,
        shield: 0,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: null,
      });
      s.sim.ashers = [crownNoPre];
      s.consumeSimEvents([
        makeInterruptEv(crownNoPre.id, crownNoPre.kind, 2004, { counterplayBreak: true }),
      ]);
      expect(internals.sweepCalloutLabel.text, 'Route 2c: no-preStep Ashencrown P2 synthetic -> 裸核反噬!').toBe(
        '裸核反噬!',
      );

      // Route 3a: 齐射打断! — Ashencrown P2 unshielded ranged_barrage without counterplayBreak (e.g. clamped at minHpFloor)
      resetState(true);
      const crownPlain = makeAshencrownAsher({
        id: 8085,
        formIndex: 2,
        x: 270,
        y: 380,
        shield: 0,
        maxShield: 720,
        entranceComplete: true,
        telegraphKind: 'ranged_barrage',
      });
      s.sim.ashers = [crownPlain];
      internals.capturePreStepAsherSnapshots();
      crownPlain.telegraphKind = null;
      s.consumeSimEvents([makeInterruptEv(crownPlain.id, crownPlain.kind, 2005)]);
      expect(internals.sweepCalloutLabel.text, 'Route 3a: Ashencrown P2 no counterplayBreak -> 齐射打断!').toBe(
        '齐射打断!',
      );
      expect(reticleSpy).toHaveBeenLastCalledWith(1);

      // Route 3b: 齐射打断! — Veilcaster P2 synthetic no-preStep without counterplayBreak
      resetState(true);
      const veilNoPre = makeVeilcasterAsher({
        id: 8086,
        formIndex: 2,
        x: 270,
        y: 380,
        shield: 0,
        maxShield: 600,
        entranceComplete: true,
        telegraphKind: null,
      });
      s.sim.tide = 10;
      s.sim.ashers = [veilNoPre];
      s.consumeSimEvents([
        makeInterruptEv(veilNoPre.id, veilNoPre.kind, 2006, { counterplayBreak: false }),
      ]);
      expect(internals.sweepCalloutLabel.text, 'Route 3b: Veilcaster P2 synthetic -> 齐射打断!').toBe('齐射打断!');

      // Route 4a: 破甲崩裂! — T5 Ironspine P1 shield shatter with preStep captured
      resetState(true);
      const ironP1 = makeIronspineAsher({
        id: 8087,
        formIndex: 1,
        x: 270,
        y: 380,
        shield: 120,
        maxShield: 260,
        entranceComplete: true,
        telegraphKind: null,
      });
      s.sim.tide = 5;
      s.sim.ashers = [ironP1];
      internals.capturePreStepAsherSnapshots();
      ironP1.shield = 0;
      s.consumeSimEvents([makeInterruptEv(ironP1.id, ironP1.kind, 2007)]);
      expect(internals.sweepCalloutLabel.text, 'Route 4a: Ironspine P1 shatter -> 破甲崩裂!').toBe('破甲崩裂!');
      expect(internals.sweepCalloutLabel.style.color).toBe('#fde047');
      expect(internals.sweepCalloutBossKind).toBe('interrupt');
      expect(internals.sweepCalloutIsBossPriority).toBe(true);
      expect(reticleSpy).toHaveBeenLastCalledWith(1);

      // Live [B] Flash-OFF toggle dims 破甲崩裂! from #fde047 -> #e0c98a
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
      s.cycleFlashAccessibility();
      expect(internals.sweepCalloutLabel.style.color).toBe('#e0c98a');

      // Route 4b: 破甲崩裂! — same-tick Ironspine P1 -> P2 transition preserves formIndex=1 from preStep
      resetState(false);
      const ironP1Shift = makeIronspineAsher({
        id: 8088,
        formIndex: 1,
        x: 270,
        y: 380,
        shield: 80,
        maxShield: 260,
        entranceComplete: true,
        telegraphKind: null,
      });
      s.sim.ashers = [ironP1Shift];
      internals.capturePreStepAsherSnapshots();
      ironP1Shift.formIndex = 2;
      ironP1Shift.shield = 0;
      s.consumeSimEvents([makeInterruptEv(ironP1Shift.id, ironP1Shift.kind, 2008)]);
      expect(internals.sweepCalloutLabel.text, 'Route 4b: Ironspine P1->P2 preserves 破甲崩裂!').toBe('破甲崩裂!');
      expect(internals.sweepCalloutLabel.style.color).toBe('#e0c98a');

      // Route 4c: 破甲崩裂! — synthetic event with NO preStep and NO livingBoss (ev.kind fallback)
      resetState(true);
      s.sim.ashers = [];
      s.consumeSimEvents([makeInterruptEv(8089, 'tidebringer-ironspine', 2009)]);
      expect(internals.sweepCalloutLabel.text, 'Route 4c: no-preStep synthetic Ironspine -> 破甲崩裂!').toBe(
        '破甲崩裂!',
      );

      // Route 5a: 冲锋打断! — Ironspine P3 lunge_surge with preStep MUST remain 冲锋打断!
      resetState(true);
      const ironP3 = makeIronspineAsher({
        id: 8090,
        formIndex: 3,
        x: 270,
        y: 380,
        shield: 0,
        maxShield: 0,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
      });
      s.sim.ashers = [ironP3];
      internals.capturePreStepAsherSnapshots();
      ironP3.telegraphKind = null;
      s.consumeSimEvents([makeInterruptEv(ironP3.id, ironP3.kind, 2010)]);
      expect(internals.sweepCalloutLabel.text, 'Route 5a: Ironspine P3 lunge_surge -> 冲锋打断!').toBe('冲锋打断!');
      expect(reticleSpy).toHaveBeenLastCalledWith(1);

      // Route 5b: 冲锋打断! — Ironspine P3 synthetic NO preStep (livingBoss.formIndex === 3)
      resetState(true);
      s.sim.ashers = [ironP3];
      s.consumeSimEvents([makeInterruptEv(ironP3.id, ironP3.kind, 2011)]);
      expect(internals.sweepCalloutLabel.text, 'Route 5b: Ironspine P3 no-preStep -> 冲锋打断!').toBe('冲锋打断!');

      // Route 5c: 冲锋打断! — Ironspine P1 with synthetic lunge_surge telegraph blocked by preStep guard
      resetState(true);
      const ironP1Lunge = makeIronspineAsher({
        id: 8091,
        formIndex: 1,
        x: 270,
        y: 380,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
      });
      s.sim.ashers = [ironP1Lunge];
      internals.capturePreStepAsherSnapshots();
      ironP1Lunge.telegraphKind = null;
      s.consumeSimEvents([makeInterruptEv(ironP1Lunge.id, ironP1Lunge.kind, 2012)]);
      expect(internals.sweepCalloutLabel.text, 'Route 5c: Ironspine P1 lunge_surge -> 冲锋打断!').toBe('冲锋打断!');

      // Route 5d: 冲锋打断! — Breachfang P1 lunge_surge even with synthetic counterplayBreak: true
      resetState(true);
      const bfP1 = makeBreachfangAsher({
        id: 8092,
        formIndex: 1,
        x: 270,
        y: 380,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
      });
      s.sim.tide = 15;
      s.sim.ashers = [bfP1];
      internals.capturePreStepAsherSnapshots();
      bfP1.telegraphKind = null;
      s.consumeSimEvents([makeInterruptEv(bfP1.id, bfP1.kind, 2013, { counterplayBreak: true })]);
      expect(internals.sweepCalloutLabel.text, 'Route 5d: Breachfang P1 lunge_surge -> 冲锋打断!').toBe('冲锋打断!');

      // Route 5e: 冲锋打断! — synthetic event with NO preStep and NO livingBoss (non-Ironspine)
      resetState(true);
      s.sim.ashers = [];
      s.consumeSimEvents([makeInterruptEv(8093, 'tidebringer-breachfang', 2014)]);
      expect(internals.sweepCalloutLabel.text, 'Route 5e: no-preStep synthetic Breachfang -> 冲锋打断!').toBe(
        '冲锋打断!',
      );

      // Contrast >= 7:1 for BOTH Flash-ON (#fde047) & Flash-OFF (#e0c98a) over 4px dark stroke (#0d1015) and highway asphalt (#25282f)
      expect(wcagContrastRatio(0xfde047, 0x0d1015)).toBeGreaterThanOrEqual(7.0);
      expect(wcagContrastRatio(0xe0c98a, 0x0d1015)).toBeGreaterThanOrEqual(7.0);
      expect(wcagContrastRatio(0xfde047, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(7.0);
      expect(wcagContrastRatio(0xe0c98a, BOSS_ASPHALT_HEX)).toBeGreaterThanOrEqual(7.0);
      expect(relativeLuminance(0xfde047)).toBeGreaterThan(relativeLuminance(0xe0c98a));

      reticleSpy.mockRestore();
      clangSpy.mockRestore();
    });

    it('2. [Commit #80B / #79B + #80A R39-F2] switches Boss heat_flare ring to cool-cyan at zero heat (heat=0, shotsFired=6, overheated=false, recoil=0, fireCooldown=0) with ZERO degenerate [0,0] dark backing dots, ZERO orphan ticks, and ZERO warm surge segments on turret arc & bottom heat bar', () => {
      const sGl = attachSceneMocks(new AshtideScene(), true);
      const s2d = attachSceneMocks(new AshtideScene(), false);
      const glInt = sGl as unknown as {
        visualTimeMs: number;
        fxGfx: AuditMockGraphics;
        drawTurret: (g: AuditMockGraphics, fx: AuditMockGraphics, ang: number, recoil: number) => void;
        renderHud: () => void;
      };
      const d2Int = s2d as unknown as {
        visualTimeMs: number;
        fxGfx: AuditMockGraphics;
        drawTurret: (g: AuditMockGraphics, fx: AuditMockGraphics, ang: number, recoil: number) => void;
        renderHud: () => void;
      };

      const isCoolCyan = (hex: number): boolean => {
        const r = (hex >>> 16) & 0xff;
        const g = (hex >>> 8) & 0xff;
        const b = hex & 0xff;
        return b >= 200 && g >= 160 && b - r >= 65;
      };
      const isWarmSurgeOrRed = (hex: number): boolean =>
        hex === 0xf59e0b ||
        hex === 0xfbbf24 ||
        hex === 0xf4685e ||
        hex === 0xfda4af ||
        (((hex >>> 16) & 0xff) >= 240 && ((hex >>> 8) & 0xff) <= 195 && (hex & 0xff) <= 115);

      const configureZeroHeatReady = (scene: typeof sGl, boss: Asher, tide: number, flashOn: boolean) => {
        scene.sim.phase = 'combat';
        scene.sim.tide = tide;
        scene.sim.ashers = [boss];
        scene.sim.turret.spec = { ...scene.sim.turret.spec, maxHeat: 100 };
        scene.sim.turret.heat = 0;
        scene.sim.turret.shotsFired = 6;
        scene.sim.turret.overheated = false;
        scene.sim.turret.recoil = 0;
        scene.sim.turret.fireCooldown = 0;
        scene.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
        };
      };

      const bossCases = [
        {
          label: 'T5 Ironspine P2',
          tide: 5,
          makeBoss: (tele: 'heat_flare' | null) =>
            makeIronspineAsher({
              id: 8095,
              formIndex: 2,
              x: 270,
              y: 350,
              shield: 0,
              maxShield: 0,
              entranceComplete: true,
              telegraphKind: tele,
              telegraphTicksLeft: tele ? 30 : 0,
              telegraphTotalTicks: tele ? 54 : 0,
            }),
        },
        {
          label: 'T15 Breachfang P2',
          tide: 15,
          makeBoss: (tele: 'heat_flare' | null) =>
            makeBreachfangAsher({
              id: 8096,
              formIndex: 2,
              x: 270,
              y: 350,
              shield: 0,
              maxShield: 0,
              entranceComplete: true,
              telegraphKind: tele,
              telegraphTicksLeft: tele ? 30 : 0,
              telegraphTotalTicks: tele ? 54 : 0,
            }),
        },
      ] as const;

      for (const tc of bossCases) {
        for (const flashOn of [false, true]) {
          const bossFlare = tc.makeBoss('heat_flare');
          const bossIdle = tc.makeBoss(null);
          configureZeroHeatReady(sGl, bossFlare, tc.tide, flashOn);
          glInt.visualTimeMs = 150;
          expect(isTurretHeatFlareVentReady(sGl.sim.turret), `${tc.label} heat=0 vent-ready`).toBe(true);

          // 1. Boss heat_flare shrinking ring (40 tris) + progress arc (36 tris) switch to cool-cyan
          sGl.worldGfx.clear();
          sGl.drawAsher(sGl.worldGfx, bossFlare, bossFlare.x, bossFlare.y, 1, 'elite');
          expect(sGl.worldGfx.strokePathCount).toBe(0);
          const bossCyanTris = sGl.worldGfx.ops.filter((o) => o.op === 'tri' && isCoolCyan(o.color));
          expect(
            bossCyanTris.length,
            `${tc.label} flash=${flashOn}: Boss heat_flare switches to cool-cyan (>=76 tris)`,
          ).toBeGreaterThanOrEqual(76);

          // 2. Turret projected arc: ZERO degenerate [0,0] dark backing dot, ZERO orphan ticks, ZERO warm surge (exact match vs idle)
          sGl.worldGfx.clear();
          glInt.fxGfx.clear();
          glInt.drawTurret(sGl.worldGfx, glInt.fxGfx, -Math.PI / 2, 0);
          const flareTurretOps = [...sGl.worldGfx.ops];
          expect(sGl.worldGfx.strokePathCount).toBe(0);
          expect(
            flareTurretOps.some(
              (o) =>
                o.op === 'tri' &&
                o.color === BOSS_RING_BACKING_COLOR &&
                Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4,
            ),
            `${tc.label} flash=${flashOn}: turret arc emits 0 degenerate [0,0] dark backing tris`,
          ).toBe(false);
          expect(
            flareTurretOps.some((o) => o.op === 'tri' && isWarmSurgeOrRed(o.color)),
            `${tc.label} flash=${flashOn}: turret arc emits 0 warm orange/red surge tris`,
          ).toBe(false);

          sGl.sim.ashers = [bossIdle];
          sGl.worldGfx.clear();
          glInt.fxGfx.clear();
          glInt.drawTurret(sGl.worldGfx, glInt.fxGfx, -Math.PI / 2, 0);
          expect(
            flareTurretOps.length,
            `${tc.label} flash=${flashOn}: turret arc op count identical to idle (0 orphan ticks/dots)`,
          ).toBe(sGl.worldGfx.ops.length);

          // 3. Bottom heat bar (y=939, h=5): ZERO degenerate [0,0] dark backing rect, ZERO cyan tick, ZERO warm surge rect
          sGl.sim.ashers = [bossFlare];
          sGl.hudGfx.clear();
          glInt.renderHud();
          expect(sGl.hudGfx.strokeRectCount).toBe(0);
          const barBandFilter = (o: (typeof sGl.hudGfx.ops)[number]) =>
            o.op === 'rect' && o.y !== undefined && o.y >= 935 && o.y <= 945;
          const flareBarOps = sGl.hudGfx.ops.filter(barBandFilter);
          expect(
            flareBarOps.some(
              (o) =>
                o.color === BOSS_RING_BACKING_COLOR &&
                Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 1e-4,
            ),
            `${tc.label} flash=${flashOn}: bottom heat bar emits 0 degenerate [0,0] dark backing rects`,
          ).toBe(false);
          expect(
            flareBarOps.some((o) => isCoolCyan(o.color)),
            `${tc.label} flash=${flashOn}: bottom heat bar emits 0 orphan cyan band/tick rects`,
          ).toBe(false);
          expect(
            flareBarOps.some((o) => isWarmSurgeOrRed(o.color)),
            `${tc.label} flash=${flashOn}: bottom heat bar emits 0 warm orange/red surge rects`,
          ).toBe(false);

          sGl.sim.ashers = [bossIdle];
          sGl.hudGfx.clear();
          glInt.renderHud();
          const idleBarOps = sGl.hudGfx.ops.filter(barBandFilter);
          expect(
            flareBarOps.length,
            `${tc.label} flash=${flashOn}: bottom heat bar rect count identical to idle`,
          ).toBe(idleBarOps.length);
        }
      }

      // 4. Canvas2D parity on turret arc at heat=0 vent-ready: 0 dark backing lines, 0 cyan arc lines, 0 amber surge lines
      const bfFlare2d = bossCases[1].makeBoss('heat_flare');
      const bfIdle2d = bossCases[1].makeBoss(null);
      configureZeroHeatReady(s2d, bfFlare2d, 15, false);
      d2Int.visualTimeMs = 150;
      s2d.worldGfx.clear();
      d2Int.fxGfx.clear();
      d2Int.drawTurret(s2d.worldGfx, d2Int.fxGfx, -Math.PI / 2, 0);
      const flareLineCount = s2d.worldGfx.lineCalls.length;
      expect(
        s2d.worldGfx.lineCalls.some((l) => l.color === 0x5ea3cc || isWarmSurgeOrRed(l.color)),
        'Canvas2D heat=0 vent-ready: zero vent/surge lines',
      ).toBe(false);
      s2d.sim.ashers = [bfIdle2d];
      s2d.worldGfx.clear();
      d2Int.fxGfx.clear();
      d2Int.drawTurret(s2d.worldGfx, d2Int.fxGfx, -Math.PI / 2, 0);
      expect(flareLineCount, 'Canvas2D heat=0 vent-ready matches idle line count').toBe(
        s2d.worldGfx.lineCalls.length,
      );

      // 5. Non-ready control at heat=0 (shotsFired=0, unfired barrel): MUST draw warm amber +heat surge on bottom bar
      const bfCtrl = bossCases[1].makeBoss('heat_flare');
      configureZeroHeatReady(sGl, bfCtrl, 15, true);
      sGl.sim.turret.shotsFired = 0;
      expect(isTurretHeatFlareVentReady(sGl.sim.turret)).toBe(false);
      sGl.hudGfx.clear();
      glInt.renderHud();
      expect(
        sGl.hudGfx.ops.some(
          (o) =>
            o.op === 'rect' &&
            o.color === 0xfbbf24 &&
            o.y !== undefined &&
            Math.abs(o.y - 939) < 0.1 &&
            o.h !== undefined &&
            Math.abs(o.h - 5) < 0.1,
        ),
        'heat=0 unfired control still previews warm amber +heat surge on bottom bar',
      ).toBe(true);
    });
  });
});
