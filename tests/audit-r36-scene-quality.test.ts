import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONBOARDING_PROGRESS, OnboardingFlowController } from '../src/game/onboardingFlow.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  createEnragedVisualToneScratch,
  fillEnragedVisualTone,
  type AccessibilitySettings,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  getOrCreateExpansionMods,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

const SURFACE_OBSIDIAN = 0x181c23;
const SURFACE_ASPHALT = 0x25282f;
const SURFACE_BUNKER = 0x2f343e;
const SURFACE_LANE = 0x333845;
const SURFACE_SHOULDER = 0x464b56;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const SURFACE_WARN_RAIL_ON = 0xfb923c;
const SURFACE_WARN_RAIL_MID = 0xf97316;
const SURFACE_WARN_RAIL_OFF = 0xd97706;

const DARK_SURFACES_4 = [
  { name: '#181c23', hex: SURFACE_OBSIDIAN },
  { name: '#25282f', hex: SURFACE_ASPHALT },
  { name: '#2f343e', hex: SURFACE_BUNKER },
  { name: '#333845', hex: SURFACE_LANE },
] as const;

const FLASH_TIERS_7 = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function hexToRgb(hex: number): readonly [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function blendOverRgb(
  fgHex: number,
  alpha: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const a = Math.max(0, Math.min(1, alpha));
  const [fr, fg, fb] = hexToRgb(fgHex);
  return [
    fr * a + bg[0] * (1 - a),
    fg * a + bg[1] * (1 - a),
    fb * a + bg[2] * (1 - a),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function directCompositeMetrics(
  fgHex: number,
  alpha: number,
  bgHex: number,
): {
  readonly crFloat: number;
  readonly cr8Bit: number;
  readonly lumFloat: number;
  readonly lum8Bit: number;
  readonly deltaLumFloat: number;
  readonly deltaLum8Bit: number;
} {
  const bg = hexToRgb(bgHex);
  const fg = blendOverRgb(fgHex, alpha, bg);
  const lBg = rgbLum(bg[0], bg[1], bg[2]);
  const lFg = rgbLum(fg[0], fg[1], fg[2]);
  const lFg8 = rgbLum(Math.round(fg[0]), Math.round(fg[1]), Math.round(fg[2]));
  return {
    crFloat: contrastRatio(lFg, lBg),
    cr8Bit: contrastRatio(lFg8, lBg),
    lumFloat: lFg,
    lum8Bit: lFg8,
    deltaLumFloat: Math.abs(lFg - lBg),
    deltaLum8Bit: Math.abs(lFg8 - lBg),
  };
}

function backedCompositeMetrics(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  surfaceHex: number,
): {
  readonly crFloat: number;
  readonly cr8Bit: number;
  readonly lumFloat: number;
  readonly lum8Bit: number;
} {
  const surf = hexToRgb(surfaceHex);
  const back = blendOverRgb(backHex, backAlpha, surf);
  const fg = blendOverRgb(fgHex, fgAlpha, back);
  const lBack = rgbLum(back[0], back[1], back[2]);
  const lBack8 = rgbLum(Math.round(back[0]), Math.round(back[1]), Math.round(back[2]));
  const lFg = rgbLum(fg[0], fg[1], fg[2]);
  const lFg8 = rgbLum(Math.round(fg[0]), Math.round(fg[1]), Math.round(fg[2]));
  return {
    crFloat: contrastRatio(lFg, lBack),
    cr8Bit: contrastRatio(lFg8, lBack8),
    lumFloat: lFg,
    lum8Bit: lFg8,
  };
}

interface RecordedTri {
  readonly order: number;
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
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedStrokePath {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly segCount: number;
}

class R36MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public strokePaths: RecordedStrokePath[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public arcCalls = 0;
  private pathMoves = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.strokePaths.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.arcCalls = 0;
    this.pathMoves = 0;
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({
      order: this.opSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public strokeRect(): this {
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
      order: this.opSeq++,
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
  public arc(): this {
    this.arcCalls += 1;
    return this;
  }
  public beginPath(): this {
    this.pathMoves = 0;
    return this;
  }
  public moveTo(): this {
    return this;
  }
  public lineTo(): this {
    this.pathMoves += 1;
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
    this.strokePaths.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      segCount: this.pathMoves,
    });
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

function makeCanvasFallbackGraphics(): R36MockGraphics {
  const gfx = new R36MockGraphics();
  (gfx as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
  return gfx;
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
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 64;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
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
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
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
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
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
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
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
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface BrightSlotAccess {
  active: boolean;
  bright?: boolean;
  remainingMs?: number;
  elapsedMs?: number;
  color?: number;
}

interface ParticleSlotAccess {
  active: boolean;
  kind: 'spark' | 'shard' | 'steam';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  clipToHighway?: boolean;
}

interface LabelAccess {
  x: number;
  y: number;
  visible: boolean;
  alpha: number;
  text: string;
  setVisible: (v: boolean) => void;
  setAlpha: (a: number) => void;
  setPosition: (x: number, y: number) => void;
}

interface R36SceneAccess {
  sim: SimState;
  worldGfx: R36MockGraphics;
  fxGfx: R36MockGraphics;
  hudGfx: R36MockGraphics;
  cameras: { main: { scrollX: number; scrollY: number; setScroll: (x: number, y: number) => void } };
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  visualTimeMs: number;
  bannerTimerMs: number;
  bannerLabel: LabelAccess;
  overheatReticleLabel: LabelAccess;
  armoryOpen: boolean;
  bossLawBadgeVisible: boolean;
  bossBarBoundsApplied: boolean;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  muzzleFlash: {
    remainingMs: number;
    totalMs: number;
    x: number;
    y: number;
    angle: number;
    inRedline: boolean;
    bright: boolean;
  };
  aegisDischargeFlashMs: number;
  aegisDischargeBrightCooldownMs: number;
  aegisDischargeFlashBright: boolean;
  bankshotBrightCooldownMs: number;
  overkillBrightCooldownMs: number;
  emberBurstBrightCooldownMs: number;
  fuelAirBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  bankshotSparkFxPool: BrightSlotAccess[];
  overkillRingFxPool: BrightSlotAccess[];
  emberBurstFxPool: BrightSlotAccess[];
  fuelAirFxPool: BrightSlotAccess[];
  impactRings: BrightSlotAccess[];
  blastBands: Array<{
    active: boolean;
    leftX: number;
    rightX: number;
    startY: number;
    endY: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  chainSweeps: Array<{
    active: boolean;
    tier: 'sweep' | 'collapse';
    x: number;
    y: number;
    spanRadius: number;
    ringAlpha: number;
    pointCount: number;
    xs: Float64Array;
    ys: Float64Array;
    elapsedMs: number;
    lifeMs: number;
  }>;
  particles: ParticleSlotAccess[];
  touchTracker: {
    getActiveAimFinger: (out: unknown) => { x: number; y: number; aimX: number; aimY: number } | null;
  };
  touchFingerScratch: {
    active: boolean;
    pointerId: number;
    x: number;
    y: number;
    aimX: number;
    aimY: number;
    heldMs: number;
  };
  hordeSpecialFx: {
    reset: () => void;
    syncAccessibility: (a: AccessibilitySettings) => void;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      a: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ) => void;
    update: (dtMs: number, a: AccessibilitySettings) => void;
    getActiveSpitsView: () => ReadonlyArray<{ impactAlpha: number; boltColor: number }>;
  };
  ashlingDebutBanner: {
    onSpeciesEmerged: (tide: number, ashers: readonly Asher[], clearY: number, isStress: boolean) => boolean;
    step: (dtMs: number) => void;
    dismiss: () => void;
    getViewState: () => { active: boolean; alpha: number; plateY: number; plateHeight: number };
  };
  bossPresentation: {
    getState: () => {
      bar: { visible: boolean; alpha: number };
      warning: {
        warningActive: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
      };
    };
  };
  renderInterp: { snap: (sim: SimState) => void };
  onboardingFlow: OnboardingFlowController;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha?: number) => void;
  renderHud: () => void;
  drawTurret: (g: R36MockGraphics, fx: R36MockGraphics, renderAngle: number, renderRecoil: number) => void;
  drawAsher: (
    g: R36MockGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ) => void;
  drawHordeSpecialFx: (fx: R36MockGraphics, flashVisible: boolean) => void;
  showBanner: (message: string, durationMs: number, subtitle?: string) => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R36SceneAccess;
  readonly worldGfx: R36MockGraphics;
  readonly fxGfx: R36MockGraphics;
  readonly hudGfx: R36MockGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R36SceneAccess;
  const worldGfx = new R36MockGraphics();
  const fxGfx = new R36MockGraphics();
  const hudGfx = new R36MockGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.armoryOpen = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9501,
    kind: 'kiln-ram',
    name: '窑撞者',
    archetype: 'armored',
    x: 270,
    y: 200,
    vx: 0,
    vy: 30,
    radius: 19,
    hp: 60,
    maxHp: 140,
    shield: 0,
    maxShield: 0,
    armor: 2,
    hardness: 1,
    speed: 64,
    contactDamage: 14,
    reward: 12,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    enraged: false,
    ...overrides,
  };
}

function extractReticleCenter(gfx: R36MockGraphics): { readonly x: number; readonly y: number } {
  const horiz = gfx.fillRects.filter(
    (r) => Math.abs(r.w - 9) < 0.05 && Math.abs(r.h - 1.6) < 0.05,
  );
  const vert = gfx.fillRects.filter(
    (r) => Math.abs(r.w - 1.6) < 0.05 && Math.abs(r.h - 9) < 0.05,
  );
  expect(horiz.length, '2 horizontal reticle ticks').toBe(2);
  expect(vert.length, '2 vertical reticle ticks').toBe(2);
  const minX = Math.min(horiz[0]!.x, horiz[1]!.x);
  const maxX = Math.max(horiz[0]!.x + horiz[0]!.w, horiz[1]!.x + horiz[1]!.w);
  const minY = Math.min(vert[0]!.y, vert[1]!.y);
  const maxY = Math.max(vert[0]!.y + vert[0]!.h, vert[1]!.y + vert[1]!.h);
  return { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };
}

describe('R36-B1 Scene Quality Audit Regressions (R36-F1, R37-2/3a/4/D2/D3, R38-2/3/4/7/8, R39-X1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[R38-2 & R39-X1 · P0/P1] enforces <= 2.94 Hz (340ms) bright-flash cooldown gates across guardrail_bounce, overkill_blast, ember_detonate, and fuel_air_blast with steady throttled rendering, zero-GC pools, and full lifecycle resets', () => {
    const { scene, s, fxGfx } = createHarness();
    const bankPoolRef = s.bankshotSparkFxPool;
    const overPoolRef = s.overkillRingFxPool;
    const emberPoolRef = s.emberBurstFxPool;
    const fuelPoolRef = s.fuelAirFxPool;

    // 1. Initial burst -> all 4 pools acquire bright = true and arm 340ms cooldowns
    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 10, x: ROAD_LEFT + 2, y: 360, side: 'left' },
      { type: 'overkill_blast', tick: 10, x: 240, y: 360, radiusPx: 54, damage: 25, hitCount: 2, angle: -Math.PI * 0.5 },
      { type: 'ember_detonate', tick: 10, x: 300, y: 340, radiusPx: 58, charges: 3, damage: 30, hitCount: 2 },
      { type: 'fuel_air_blast', tick: 10, x: 270, y: 300, radiusPx: 76, damage: 60 },
    ]);

    expect(s.bankshotBrightCooldownMs).toBe(340);
    expect(s.overkillBrightCooldownMs).toBe(340);
    expect(s.emberBurstBrightCooldownMs).toBe(340);
    expect(s.fuelAirBrightCooldownMs).toBe(340);
    expect(s.bankshotSparkFxPool.find((e) => e.active)?.bright).toBe(true);
    expect(s.overkillRingFxPool.find((e) => e.active)?.bright).toBe(true);
    expect(s.emberBurstFxPool.find((e) => e.active)?.bright).toBe(true);
    expect(s.fuelAirFxPool.find((e) => e.active)?.bright).toBe(true);

    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.strokePathCalls).toBe(0);
    // Unthrottled Flash-ON peak hues rendered (synced with bcc469e [R42-X2] Bulwark contrast lift)
    expect(fxGfx.triangles.some((t) => t.color === 0xdff4ff)).toBe(true); // bankshot bright core
    expect(fxGfx.triangles.some((t) => t.color === 0xffb4ba)).toBe(true); // overkill & ember bright outer/ring
    expect(fxGfx.triangles.some((t) => t.color === 0xffd596)).toBe(true); // overkill bright inner
    expect(fxGfx.triangles.some((t) => t.color === 0xffb86e)).toBe(true); // fuel_air bright outer ring
    expect(fxGfx.triangles.some((t) => t.color === 0xffe082)).toBe(true); // fuel_air bright inner glow

    // 2. Advance 200ms (5 Hz cadence < 340ms): cooldowns still 140ms > 0
    for (let i = 0; i < 10; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    expect(s.bankshotBrightCooldownMs).toBeGreaterThan(0);
    expect(s.overkillBrightCooldownMs).toBeGreaterThan(0);
    expect(s.emberBurstBrightCooldownMs).toBeGreaterThan(0);
    expect(s.fuelAirBrightCooldownMs).toBeGreaterThan(0);

    // Clear active entries from burst 1 to isolate burst 2 rendering cleanly
    for (const e of s.bankshotSparkFxPool) e.active = false;
    for (const e of s.overkillRingFxPool) e.active = false;
    for (const e of s.emberBurstFxPool) e.active = false;
    for (const e of s.fuelAirFxPool) e.active = false;

    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 22, x: ROAD_RIGHT - 2, y: 380, side: 'right' },
      { type: 'overkill_blast', tick: 22, x: 250, y: 380, radiusPx: 54, damage: 25, hitCount: 2, angle: -Math.PI * 0.5 },
      { type: 'ember_detonate', tick: 22, x: 310, y: 360, radiusPx: 58, charges: 3, damage: 30, hitCount: 2 },
      { type: 'fuel_air_blast', tick: 22, x: 270, y: 320, radiusPx: 76, damage: 60 },
    ]);

    expect(s.bankshotSparkFxPool.find((e) => e.active)?.bright).toBe(false);
    expect(s.overkillRingFxPool.find((e) => e.active)?.bright).toBe(false);
    expect(s.emberBurstFxPool.find((e) => e.active)?.bright).toBe(false);
    expect(s.fuelAirFxPool.find((e) => e.active)?.bright).toBe(false);

    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.strokePathCalls).toBe(0);
    // Throttled entries stay visibly rendered in single-layer Flash-OFF colors with ZERO overlapping inner/core or Flash-ON peak strobe hues!
    expect(fxGfx.triangles.some((t) => t.color === 0x72b8de)).toBe(true); // bankshot single-layer Flash-OFF rays ([R84-F1])
    expect(fxGfx.triangles.some((t) => t.color === 0x8ac4e3)).toBe(false); // bankshot overlapping core omitted when throttled
    expect(fxGfx.triangles.some((t) => t.color === 0xdff4ff)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xf88c92)).toBe(true); // overkill/ember steady ring
    expect(fxGfx.triangles.some((t) => t.color === 0xffb4ba)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xffd596)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xf69248)).toBe(true); // fuel_air steady outer ring
    expect(fxGfx.triangles.some((t) => t.color === 0xffb86e)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xdca244)).toBe(false); // fuel_air overlapping inner glow omitted when throttled ([R82-F3])
    expect(fxGfx.triangles.some((t) => t.color === 0xffe082)).toBe(false);

    // 3. Advance another 200ms (total 400ms >= 340ms): cooldowns hit 0 -> recover bright = true
    for (let i = 0; i < 10; i += 1) {
      scene.update(320 + i * 20, 20);
    }
    expect(s.bankshotBrightCooldownMs).toBe(0);
    expect(s.overkillBrightCooldownMs).toBe(0);
    expect(s.emberBurstBrightCooldownMs).toBe(0);
    expect(s.fuelAirBrightCooldownMs).toBe(0);

    for (const e of s.bankshotSparkFxPool) e.active = false;
    for (const e of s.overkillRingFxPool) e.active = false;
    for (const e of s.emberBurstFxPool) e.active = false;
    for (const e of s.fuelAirFxPool) e.active = false;

    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 36, x: ROAD_LEFT + 2, y: 360, side: 'left' },
      { type: 'overkill_blast', tick: 36, x: 240, y: 360, radiusPx: 54, damage: 25, hitCount: 2, angle: -Math.PI * 0.5 },
      { type: 'ember_detonate', tick: 36, x: 300, y: 340, radiusPx: 58, charges: 2, damage: 20, hitCount: 2 },
      { type: 'fuel_air_blast', tick: 36, x: 270, y: 300, radiusPx: 76, damage: 60 },
    ]);
    expect(s.bankshotSparkFxPool.find((e) => e.active)?.bright).toBe(true);
    expect(s.overkillRingFxPool.find((e) => e.active)?.bright).toBe(true);
    expect(s.emberBurstFxPool.find((e) => e.active)?.bright).toBe(true);
    expect(s.fuelAirFxPool.find((e) => e.active)?.bright).toBe(true);

    // Zero-GC pool references preserved
    expect(s.bankshotSparkFxPool).toBe(bankPoolRef);
    expect(s.overkillRingFxPool).toBe(overPoolRef);
    expect(s.emberBurstFxPool).toBe(emberPoolRef);
    expect(s.fuelAirFxPool).toBe(fuelPoolRef);

    // 4. Lifecycle hooks reset all 4 cooldowns cleanly
    const rearmAll = (tick: number) => {
      s.sim.phase = 'combat';
      s.consumeSimEvents([
        { type: 'guardrail_bounce', tick, x: ROAD_LEFT + 2, y: 360, side: 'left' },
        { type: 'overkill_blast', tick, x: 240, y: 360, radiusPx: 54, damage: 25, hitCount: 2, angle: -Math.PI * 0.5 },
        { type: 'ember_detonate', tick, x: 300, y: 340, radiusPx: 58, charges: 2, damage: 20, hitCount: 2 },
        { type: 'fuel_air_blast', tick, x: 270, y: 300, radiusPx: 76, damage: 60 },
      ]);
      expect(s.bankshotBrightCooldownMs).toBe(340);
      expect(s.overkillBrightCooldownMs).toBe(340);
      expect(s.emberBurstBrightCooldownMs).toBe(340);
      expect(s.fuelAirBrightCooldownMs).toBe(340);
    };
    const expectAll = (ctx: string, expected: number) => {
      expect(s.bankshotBrightCooldownMs, `${ctx}: bankshot`).toBe(expected);
      expect(s.overkillBrightCooldownMs, `${ctx}: overkill`).toBe(expected);
      expect(s.emberBurstBrightCooldownMs, `${ctx}: ember`).toBe(expected);
      expect(s.fuelAirBrightCooldownMs, `${ctx}: fuelAir`).toBe(expected);
    };

    // [R68-P1-1] Live transitions preserve active 340ms cooldowns; direct reset & shutdown zero all
    s.enterUpgradePhase();
    expectAll('enterUpgradePhase', 340);

    s.bankshotBrightCooldownMs = 0;
    s.overkillBrightCooldownMs = 0;
    s.emberBurstBrightCooldownMs = 0;
    s.fuelAirBrightCooldownMs = 0;
    rearmAll(42);
    s.freezeEndPhaseVisuals('victory');
    expectAll('freezeEndPhaseVisuals', 340);

    s.bankshotBrightCooldownMs = 0;
    s.overkillBrightCooldownMs = 0;
    s.emberBurstBrightCooldownMs = 0;
    s.fuelAirBrightCooldownMs = 0;
    rearmAll(48);
    s.startNewRun(4242);
    expectAll('startNewRun', 340);

    s.bankshotBrightCooldownMs = 0;
    s.overkillBrightCooldownMs = 0;
    s.emberBurstBrightCooldownMs = 0;
    s.fuelAirBrightCooldownMs = 0;
    rearmAll(54);
    s.events.emit('shutdown');
    expectAll('shutdown', 0);
  });

  it('[R38-2 · P0] clamps hit/redline/shield-block impactRings and shield_discharge repeats to <= 2.94 Hz (340ms) with calm ΔL < 0.09 throttled rendering and no mid-decay flashMs re-snap', () => {
    const { scene, s, fxGfx } = createHarness();
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;

    // --- Part A: Rapid hit/redline impactRings ---
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 10,
        targetId: 1,
        x: 270,
        y: 380,
        damage: 30,
        hpDamage: 30,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0.4,
        flashMs: 80,
        isCrit: false,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    expect(s.hitImpactRingBrightCooldownMs).toBe(340);
    const firstRing = s.impactRings.find((r) => r.active);
    expect(firstRing).toBeDefined();
    expect(firstRing?.bright).toBe(true);

    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.triangles.some((t) => t.color === 0xfdba74)).toBe(true);

    // Advance 100ms (10 Hz rapid-fire): cooldown still 240ms > 0
    for (let i = 0; i < 5; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThan(0);
    for (const r of s.impactRings) r.active = false;

    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 16,
        targetId: 1,
        x: 270,
        y: 380,
        damage: 30,
        hpDamage: 30,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0.4,
        flashMs: 80,
        isCrit: false,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    const throttledRing = s.impactRings.find((r) => r.active);
    expect(throttledRing).toBeDefined();
    expect(throttledRing?.bright).toBe(false);

    // Isolate the throttled ring from hit sparks
    for (const p of s.particles) p.active = false;
    fxGfx.clear();
    s.renderWorld(1);
    // Throttled hit ring renders in calm ochre 0xd4a56a with ΔL < 0.09 (zero 0xfdba74 strobe!)
    expect(fxGfx.triangles.some((t) => t.color === 0xfdba74 || t.color === 0xff6b2b)).toBe(false);
    const calmRingTris = fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
    expect(calmRingTris.length).toBeGreaterThanOrEqual(20);
    for (const surf of DARK_SURFACES_4) {
      const m = directCompositeMetrics(calmRingTris[0]!.color, calmRingTris[0]!.alpha, surf.hex);
      expect(
        m.deltaLumFloat,
        `throttled impactRing ΔL=${m.deltaLumFloat.toFixed(4)} < 0.09 over ${surf.name}`,
      ).toBeLessThan(0.09);
      // R49-J2 lowered !ringBright alpha 0.36 -> 0.15 so even 2x-stacked rings stay |ΔL| <= 0.075 < 0.09 (CR ~1.30..1.33)
      expect(m.crFloat, `throttled impactRing remains subtly visible over ${surf.name}`).toBeGreaterThan(1.25);
    }

    // Advance 260ms (total 360ms >= 340ms) -> recovers bright = true
    for (let i = 0; i < 13; i += 1) {
      scene.update(220 + i * 20, 20);
    }
    expect(s.hitImpactRingBrightCooldownMs).toBe(0);
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 32,
        targetId: 1,
        x: 270,
        y: 380,
        damage: 30,
        hpDamage: 30,
        shieldDamage: 0,
        armorMitigated: 0,
        hardness: 0.4,
        flashMs: 80,
        isCrit: false,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    expect(s.impactRings.find((r) => r.active)?.bright).toBe(true);

    // --- Part B: shield_discharge mid-decay & 3.33 Hz repeat ---
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 40, shieldSpent: 6, shieldRemaining: 24 }]);
    expect(s.aegisDischargeFlashMs).toBe(220);
    expect(s.aegisDischargeFlashBright).toBe(true);
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);

    // Advance 100ms: ring is mid-decay (aegisDischargeFlashMs = 120), cooldown = 240 > 0
    for (let i = 0; i < 5; i += 1) {
      scene.update(500 + i * 20, 20);
    }
    const midDecayMs = s.aegisDischargeFlashMs;
    expect(midDecayMs).toBeGreaterThan(0);
    expect(midDecayMs).toBeLessThan(220);
    // Repeat discharge mid-decay must NOT re-snap aegisDischargeFlashMs back up to 220 or cut bright mid-decay (Core R42-D2)!
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 46, shieldSpent: 6, shieldRemaining: 18 }]);
    expect(s.aegisDischargeFlashMs).toBe(midDecayMs);
    expect(s.aegisDischargeFlashBright).toBe(true);

    // Advance 200ms (total 300ms = 3.33 Hz < 340ms): ring expired, cooldown = 40 > 0
    for (let i = 0; i < 10; i += 1) {
      scene.update(620 + i * 20, 20);
    }
    expect(s.aegisDischargeFlashMs).toBe(0);
    expect(s.aegisDischargeBrightCooldownMs).toBeGreaterThan(0);

    s.consumeSimEvents([{ type: 'shield_discharge', tick: 58, shieldSpent: 6, shieldRemaining: 12 }]);
    expect(s.aegisDischargeFlashBright).toBe(false);
    fxGfx.clear();
    s.renderWorld(1);
    const dischargeTris = fxGfx.triangles.filter(
      (t) => t.color === 0x38d9c4 || t.color === 0xeab34c || t.color === 0x5ee0bd,
    );
    // R44-J2: throttled repeats render ONLY single calm outerTeal ring (20 segs * 2 tris = 40), zero overlapping innerGold/muzzleTeal
    expect(dischargeTris.length).toBe(40);
    expect(dischargeTris.some((t) => t.color === 0xeab34c || t.color === 0x5ee0bd)).toBe(false);
    // Single throttled outerTeal ring triangle keeps ΔL < 0.09 (strictly non-flashing < WCAG 0.10 general flash threshold!)
    for (const col of [0x38d9c4] as const) {
      const sample = dischargeTris.find((t) => t.color === col)!;
      expect(sample).toBeDefined();
      for (const surf of DARK_SURFACES_4) {
        const m = directCompositeMetrics(sample.color, sample.alpha, surf.hex);
        expect(
          m.deltaLumFloat,
          `throttled shield_discharge 0x${col.toString(16)} ΔL=${m.deltaLumFloat.toFixed(4)} < 0.09 over ${surf.name}`,
        ).toBeLessThan(0.09);
        // [R60-F1] stricter throttled outerAlphaBase cap (0.26 -> 0.14 * expansionThrottledInv) keeps stacked ΔL < 0.09 while preserving calm visibility (CR >= 1.33)
        expect(m.crFloat).toBeGreaterThan(1.3);
      }
    }

    // [R68-P1-1] Live transitions preserve hitImpactRingBrightCooldownMs; shutdown zeroes it
    s.hitImpactRingBrightCooldownMs = 200;
    s.enterUpgradePhase();
    expect(s.hitImpactRingBrightCooldownMs).toBe(200);
    s.hitImpactRingBrightCooldownMs = 200;
    s.freezeEndPhaseVisuals('defeat');
    expect(s.hitImpactRingBrightCooldownMs).toBe(200);
    s.hitImpactRingBrightCooldownMs = 200;
    s.startNewRun(888);
    expect(s.hitImpactRingBrightCooldownMs).toBe(200);
    s.hitImpactRingBrightCooldownMs = 200;
    s.events.emit('shutdown');
    expect(s.hitImpactRingBrightCooldownMs).toBe(0);
  });

  it('[R36-F1 · P2] caps 0xe0f2fe ice-cyan spark luminance (50% <= 0.45, 100% <= 0.71) with Flash-OFF >= 3.016:1 and strict 7-tier float & 8-bit monotonicity while leaving 0x7dd3fc unchanged', () => {
    const { s, fxGfx } = createHarness();
    const iceSamples: Array<{ label: string; color: number; alpha: number }> = [];
    const cyanSamples: Array<{ label: string; color: number; alpha: number }> = [];

    for (const tier of FLASH_TIERS_7) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      for (const p of s.particles) p.active = false;
      const pIce = s.particles[0]!;
      pIce.active = true;
      pIce.kind = 'spark';
      pIce.x = 200;
      pIce.y = 420;
      pIce.vx = 120;
      pIce.vy = -80;
      pIce.size = 4;
      pIce.color = 0xe0f2fe;
      pIce.alpha = 1;
      pIce.elapsedMs = 0;
      pIce.lifeMs = 200;

      const pCyan = s.particles[1]!;
      pCyan.active = true;
      pCyan.kind = 'spark';
      pCyan.x = 340;
      pCyan.y = 420;
      pCyan.vx = 120;
      pCyan.vy = -80;
      pCyan.size = 4;
      pCyan.color = 0x7dd3fc;
      pCyan.alpha = 1;
      pCyan.elapsedMs = 0;
      pCyan.lifeMs = 200;

      fxGfx.clear();
      s.renderWorld(1);
      const iceTri = fxGfx.triangles.find((t) => Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 200, (t.y0 + t.y1 + t.y2) / 3 - 420) < 25)!;
      const cyanTri = fxGfx.triangles.find((t) => Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 340, (t.y0 + t.y1 + t.y2) / 3 - 420) < 25)!;
      expect(iceTri, `ice-cyan spark @ ${tier.label}`).toBeDefined();
      expect(cyanTri, `0x7dd3fc spark @ ${tier.label}`).toBeDefined();
      iceSamples.push({ label: tier.label, color: iceTri.color, alpha: iceTri.alpha });
      cyanSamples.push({ label: tier.label, color: cyanTri.color, alpha: cyanTri.alpha });
    }

    // Verify Bulwark-safe split alpha: 0xe0f2fe uses 0.90 + 0.01*fi (0.91 at 100%, curved t^1.5 keeping 50% <= 0.4066 / 100% <= 0.6971), while 0x7dd3fc reaches 1.00 at 100%
    expect(iceSamples[0]!.color).toBe(0x5ea3cc);
    expect(iceSamples[0]!.alpha).toBeCloseTo(0.9, 6);
    expect(iceSamples[iceSamples.length - 1]!.alpha).toBeCloseTo(0.91, 6);
    expect(cyanSamples[cyanSamples.length - 1]!.alpha).toBeCloseTo(1.0, 6);

    for (const surf of DARK_SURFACES_4) {
      let prevF = -1;
      let prev8 = -1;
      for (const sample of iceSamples) {
        const m = directCompositeMetrics(sample.color, sample.alpha, surf.hex);
        expect(m.crFloat, `0xe0f2fe ${sample.label} vs ${surf.name} float CR >= 3.016`).toBeGreaterThanOrEqual(3.016);
        expect(m.cr8Bit, `0xe0f2fe ${sample.label} vs ${surf.name} 8-bit CR >= 3.016`).toBeGreaterThanOrEqual(3.016);
        if (sample.label === '50%') {
          expect(m.lumFloat, `0xe0f2fe 50% lum <= 0.45 on ${surf.name}`).toBeLessThanOrEqual(0.45);
          expect(m.lum8Bit, `0xe0f2fe 50% 8-bit lum <= 0.45 on ${surf.name}`).toBeLessThanOrEqual(0.45);
        }
        if (sample.label === '100%') {
          expect(m.lumFloat, `0xe0f2fe 100% lum <= 0.71 on ${surf.name}`).toBeLessThanOrEqual(0.71);
          expect(m.lum8Bit, `0xe0f2fe 100% 8-bit lum <= 0.71 on ${surf.name}`).toBeLessThanOrEqual(0.71);
        }
        if (prevF >= 0) {
          expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
          expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
        }
        prevF = m.lumFloat;
        prev8 = m.lum8Bit;
      }
    }

    s.events.emit('shutdown');
  });

  it('[R37-D2/3a & R38-4 · P1/P2] enforces bare 85/90 top-bar reticle floor, banner/debut clearance for both world & touch reticles, and shared worldAimClipTopY across sightline, aim preview & #29 bankshot', () => {
    const { s, worldGfx, fxGfx, hudGfx } = createHarness();
    const ridgeSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec;
    s.sim.turret.spec = { ...ridgeSpec };
    const em = getOrCreateExpansionMods(s.sim);
    em.guardrailMaxWallBounces = 1;
    em.guardrailBankedRangeMult = 1.5;

    // 1. Bare top-bar reticle floor: 85 normal, 90 overheated (when aiming at y = 20)
    s.aimX = 270;
    s.aimY = 20;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.sim.turret.overheated = false;
    s.renderInterp.snap(s.sim);
    fxGfx.clear();
    s.renderWorld(1);
    expect(extractReticleCenter(fxGfx).y).toBeCloseTo(85, 3);

    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    fxGfx.clear();
    s.renderWorld(1);
    expect(extractReticleCenter(fxGfx).y).toBeCloseTo(90, 3);

    // 2. Active routine banner (y=79..113): pushes world reticle & touch tether to >= 113 + 20 = 133 (normal) / 138 (overheated), AND clips sightline/aimPreview/bankshot below 115!
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.showBanner('第 2 潮 来袭', 1500);
    s.aimX = ROAD_LEFT;
    s.aimY = 80;
    s.sim.turret.aimAngle = Math.atan2(240 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
    s.renderInterp.snap(s.sim);

    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);
    expect(extractReticleCenter(fxGfx).y, 'world reticle clears routine banner bottom 113 + 20 = 133').toBeGreaterThanOrEqual(133);

    // Check sightline + #29 bankshot clip >= 115 (bannerBottom + 2)
    const sightTris = worldGfx.triangles.filter((t) => t.color === 0x60a5fa && Math.abs(t.alpha - 0.72) < 1e-4);
    expect(sightTris.length).toBeGreaterThan(0);
    for (const tri of sightTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, 'sightline clears routine banner (y >= 115)').toBeGreaterThanOrEqual(115 - 1e-3);
      }
    }
    const bankTris = worldGfx.triangles.filter((t) => t.color === 0x90cbeb || t.color === 0x7bb9db);
    expect(bankTris.length).toBeGreaterThan(4);
    for (const tri of bankTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, '#29 bankshot clears routine banner (y >= 115)').toBeGreaterThanOrEqual(115 - 1e-3);
      }
    }

    // Touch tether also clears routine banner bottom (minTouchReticleY >= 133)
    vi.spyOn(s.touchTracker, 'getActiveAimFinger').mockImplementation((out: unknown) => {
      const f = out as R36SceneAccess['touchFingerScratch'];
      f.active = true;
      f.pointerId = 1;
      f.x = 270;
      f.y = 80;
      f.aimX = 270;
      f.aimY = 80;
      f.heldMs = 200;
      return f;
    });
    hudGfx.clear();
    s.renderHud();
    expect(s.touchFingerScratch.aimY, 'touch tether clears routine banner bottom >= 133').toBeGreaterThanOrEqual(133);

    // 3. Active onboarding banner (y=74..104) clips sightline >= 106 (onboardingBannerBottomY + 2)
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.onboardingFlow = new OnboardingFlowController({
      disabled: false,
      initialProgress: { ...DEFAULT_ONBOARDING_PROGRESS },
    });
    s.onboardingFlow.resetForNewRun();
    s.aimX = 270;
    s.aimY = 80;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);
    worldGfx.clear();
    s.renderWorld(1);
    const obSightTris = worldGfx.triangles.filter((t) => t.color === 0x60a5fa && Math.abs(t.alpha - 0.72) < 1e-4);
    expect(obSightTris.length).toBeGreaterThan(0);
    for (const tri of obSightTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, 'sightline clears onboarding banner bottom 104 + 2 = 106').toBeGreaterThanOrEqual(106 - 1e-3);
      }
    }

    s.events.emit('shutdown');
  });

  it('[R37-2/4/D3 · P1] syncs Boss Warning HUD ghost reticle to camera scroll, restricts bounds to plate, backs all 4 ticks (>= 4.5:1 over hazard rails in WebGL & Canvas), mirrors overheated cooldown arc & lock X, and shifts overheatReticleLabel during slide-in', () => {
    const { s, fxGfx, hudGfx } = createHarness();
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;

    // 1. Camera scroll compensation + 4 dark-backed crosshair ticks (>= 4.5:1 over orange warning hazard rails) across all 4 reticle states
    s.cameras.main.setScroll(4, -3);
    s.aimX = 270;
    s.aimY = 250;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);

    const reticleStates = [
      { label: 'standby-cool', overheated: false, pointerDownLeft: false, pointerDownRight: true, flashOn: true, expectedColor: 0x60a5fa },
      { label: 'firing-flash-on', overheated: false, pointerDownLeft: true, pointerDownRight: false, flashOn: true, expectedColor: 0xfde047 },
      { label: 'firing-flash-off', overheated: false, pointerDownLeft: true, pointerDownRight: false, flashOn: false, expectedColor: 0xf0ba45 },
      { label: 'idle-autofire', overheated: false, pointerDownLeft: false, pointerDownRight: false, flashOn: true, expectedColor: 0xe2e8f0 },
      { label: 'overheated', overheated: true, pointerDownLeft: false, pointerDownRight: false, flashOn: true, expectedColor: 0xf87171 },
    ] as const;

    for (const st of reticleStates) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: st.flashOn,
        flashIntensity: st.flashOn ? 1 : 0,
      };
      s.sim.ashers = st.label === 'idle-autofire' ? [makeTestAsher({ id: 9599, x: 270, y: 460 })] : [];
      s.pointerDownLeft = st.pointerDownLeft;
      s.pointerDownRight = st.pointerDownRight;
      s.sim.turret.overheated = st.overheated;
      s.sim.turret.heat = st.overheated ? s.sim.turret.spec.maxHeat * 0.72 : 0;
      fxGfx.clear();
      hudGfx.clear();
      s.renderWorld(1);
      s.renderHud();

      expect(hudGfx.strokePathCalls, `${st.label}: 0 WebGL strokePath`).toBe(0);
      expect(hudGfx.arcCalls, `${st.label}: 0 WebGL arc`).toBe(0);

      const plateRect = hudGfx.fillRects.find((r) => r.color === 0x11070a && r.y === 216 && r.h === 68)!;
      expect(plateRect).toBeDefined();

      // Expected screen-space HUD coordinates = (270 - 4, 250 - (-3)) = (266, 253)
      const expectedHudRx = 266;
      const expectedHudRy = 253;

      const tickBackRects = hudGfx.fillRects.filter(
        (r) =>
          r.order > plateRect.order &&
          r.color === 0x090b10 &&
          Math.abs(r.alpha - 0.88) < 1e-4 &&
          ((Math.abs(r.w - 10) < 0.1 && Math.abs(r.h - 3.2) < 0.1) ||
            (Math.abs(r.w - 3.2) < 0.1 && Math.abs(r.h - 10) < 0.1)),
      );
      expect(tickBackRects, `${st.label}: 4 dark tick backing rects`).toHaveLength(4);

      const tickFgRects = hudGfx.fillRects.filter(
        (r) =>
          r.order > plateRect.order &&
          r.color === st.expectedColor &&
          ((Math.abs(r.w - 9) < 0.1 && Math.abs(r.h - 1.6) < 0.1) ||
            (Math.abs(r.w - 1.6) < 0.1 && Math.abs(r.h - 9) < 0.1)),
      );
      expect(tickFgRects, `${st.label}: 4 fg crosshair ticks matching main ±15..±6`).toHaveLength(4);
      expect(Math.max(...tickBackRects.map((r) => r.order))).toBeLessThan(Math.min(...tickFgRects.map((r) => r.order)));

      // Verify exact camera-scroll-compensated center (266, 253)
      const hTicks = tickFgRects.filter((r) => r.w > r.h);
      const centerX = (Math.min(hTicks[0]!.x, hTicks[1]!.x) + Math.max(hTicks[0]!.x + hTicks[0]!.w, hTicks[1]!.x + hTicks[1]!.w)) * 0.5;
      const centerY = hTicks[0]!.y + hTicks[0]!.h * 0.5;
      expect(centerX, `${st.label}: hudRx synced to scrollX`).toBeCloseTo(expectedHudRx, 3);
      expect(centerY, `${st.label}: hudRy synced to scrollY`).toBeCloseTo(expectedHudRy, 3);

      // WCAG >= 4.5:1 contrast over all 3 warning orange hazard rails
      for (const railHex of [SURFACE_WARN_RAIL_ON, SURFACE_WARN_RAIL_MID, SURFACE_WARN_RAIL_OFF]) {
        const m = backedCompositeMetrics(
          tickFgRects[0]!.color,
          tickFgRects[0]!.alpha,
          tickBackRects[0]!.color,
          tickBackRects[0]!.alpha,
          railHex,
        );
        expect(m.crFloat, `${st.label} over rail 0x${railHex.toString(16)} float CR >= 4.5`).toBeGreaterThanOrEqual(4.5);
        expect(m.cr8Bit, `${st.label} over rail 0x${railHex.toString(16)} 8-bit CR >= 4.5`).toBeGreaterThanOrEqual(4.5);
      }

      if (st.overheated) {
        // Mirrored r=18px dark-backed shrinking cooldown progress arc + inner lock X on hudGfx
        const arcBackTris = hudGfx.triangles.filter((t) => {
          if (t.order <= plateRect.order || t.color !== 0x090b10) return false;
          const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - expectedHudRx, (t.y0 + t.y1 + t.y2) / 3 - expectedHudRy);
          return Math.abs(r - 18) < 2.6;
        });
        const arcFgTris = hudGfx.triangles.filter((t) => {
          if (t.order <= plateRect.order || t.color === 0x090b10 || t.color === st.expectedColor) return false;
          const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - expectedHudRx, (t.y0 + t.y1 + t.y2) / 3 - expectedHudRy);
          return Math.abs(r - 18) < 2.2;
        });
        const lockXTris = hudGfx.triangles.filter((t) => {
          if (t.order <= plateRect.order || t.color === 0x090b10) return false;
          const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - expectedHudRx, (t.y0 + t.y1 + t.y2) / 3 - expectedHudRy);
          return r < 6;
        });
        expect(arcBackTris.length, 'overheated HUD ghost mirrors r=18 dark backing ring').toBeGreaterThanOrEqual(24);
        expect(arcFgTris.length, 'overheated HUD ghost mirrors r=18 shrinking red cooldown arc').toBeGreaterThanOrEqual(8);
        expect(lockXTris.length, 'overheated HUD ghost mirrors inner lock X').toBeGreaterThanOrEqual(4);
      }
    }

    // 2. Canvas fallback (!hudFastPath) includes dark backing + 4 crosshair ticks + overheated cooldown arc & lock X
    const canvasHud = makeCanvasFallbackGraphics();
    s.hudGfx = canvasHud;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.72;
    s.renderWorld(1);
    s.renderHud();
    expect(
      canvasHud.strokePaths.some((p) => p.color === 0x090b10 && p.width >= 3.0 && p.segCount >= 4),
      'Canvas fallback draws dark-backed 4 crosshair ticks',
    ).toBe(true);
    expect(
      canvasHud.strokePaths.some((p) => p.color === 0xf87171 && p.width <= 1.7 && p.segCount >= 4),
      'Canvas fallback draws 4 foreground crosshair ticks',
    ).toBe(true);
    expect(
      canvasHud.strokePaths.some((p) => p.color === 0x090b10 && Math.abs(p.width - 5) < 0.1),
      'Canvas fallback mirrors r=18 overheated ring backing',
    ).toBe(true);

    // 3. Tight plate intersection: aiming just outside left plate boundary (hudRx = 56 - 15 - 2 = 39) emits 0 ghost reticle
    s.hudGfx = hudGfx;
    s.cameras.main.setScroll(0, 0);
    s.sim.turret.overheated = false;
    s.aimX = 39;
    s.aimY = 250;
    s.renderWorld(1);
    hudGfx.clear();
    s.renderHud();
    const plateRect2 = hudGfx.fillRects.find((r) => r.color === 0x11070a && r.y === 216 && r.h === 68)!;
    const outsideGhost = hudGfx.fillRects.filter((r) => r.order > plateRect2.order && r.color === 0x090b10);
    expect(outsideGhost).toHaveLength(0);

    // 4. Slide-in overheatReticleLabel avoidance: at bannerSlideOffsetY = -18 (plate top = 198), warnAvoidTop = 184 -> label clears y = 198!
    warn.bannerSlideOffsetY = -18;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.aimX = 270;
    s.aimY = 170; // clampedReticleY + 28 = 198, which previously passed <= 202 and collided dead-on with the sliding hazard rail!
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y <= 184 || s.overheatReticleLabel.y >= 298,
      `slide-in labelY=${s.overheatReticleLabel.y} must clear sliding warning plate [184..298]`,
    ).toBe(true);

    s.events.emit('shutdown');
  });

  it('[R38-3 · P1] clips drawAsher enraged wake chevrons & bulwark rim/chevrons inside highway + Boss/Law top bounds and unconditionally clamps non-Boss & swarm-LOD HP bars inside [ROAD_LEFT+2, ROAD_RIGHT-w-2]', () => {
    const { s, worldGfx } = createHarness();

    // 1. Enraged non-Boss near top-left edge under Law Badge (minY = 130)
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    const edgeEnraged = makeTestAsher({
      id: 9601,
      x: ROAD_LEFT + 1,
      y: 166,
      radius: 19,
      hp: 50,
      maxHp: 140,
      enraged: true,
    });
    s.sim.ashers = [edgeEnraged];
    worldGfx.clear();
    s.drawAsher(worldGfx, edgeEnraged, edgeEnraged.x, edgeEnraged.y, 1, 'standard');

    // Enraged wake chevron triangles must stay strictly inside [ROAD_LEFT, ROAD_RIGHT] x [130, DEFENSE_LINE_Y]
    const expectedEnragedTone = fillEnragedVisualTone(
      createEnragedVisualToneScratch(),
      s.accessibility.flashEnabled && s.accessibility.flashIntensity > 0,
      s.accessibility.flashIntensity,
      s.visualTimeMs,
    );
    const wakeTris = worldGfx.triangles.filter(
      (t) =>
        t.color === 0xfde047 ||
        t.color === 0xe5a432 ||
        t.color === expectedEnragedTone.wakeColor,
    );
    expect(wakeTris.length).toBeGreaterThan(0);
    for (const tri of wakeTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx, `enraged wake vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(vx, `enraged wake vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `enraged wake vy=${vy} >= 130 (Law Badge)`).toBeGreaterThanOrEqual(130 - 1e-3);
      }
    }

    // Standard non-Boss HP bar X unconditionally clamped to >= ROAD_LEFT + 2 (even trough at x = hpX)
    const hpTrough = worldGfx.fillRects.find((r) => r.color === 0x0c0e13 && r.h === 6)!;
    expect(hpTrough, 'non-Boss HP bar trough rendered').toBeDefined();
    expect(hpTrough.x, 'left-edge non-Boss HP bar clamped >= ROAD_LEFT + 2').toBeGreaterThanOrEqual(ROAD_LEFT + 2 - 1e-3);

    // 2. Right-edge swarm_lod non-Boss with Bulwark emitter aura -> chevron clipped >= 130 AND swarm_lod HP bar clamped <= ROAD_RIGHT - 2!
    const emitter = makeTestAsher({
      id: 9602,
      kind: 'ash-warder',
      archetype: 'armored',
      x: ROAD_RIGHT - 20,
      y: 150,
      bulwarkAura: { radius: 140, damageReduction: 0.4 },
    });
    const rightSwarm = makeTestAsher({
      id: 9603,
      kind: 'crawler',
      archetype: 'crawler',
      x: ROAD_RIGHT - 1,
      y: 152,
      radius: 17,
      hp: 40,
      maxHp: 100,
    });
    s.sim.ashers = [emitter, rightSwarm];
    s.renderInterp.snap(s.sim);
    // Run renderWorld once to populate activeBulwarkEmitterCount cache, then inspect swarm_lod directly
    worldGfx.clear();
    s.renderWorld(1);
    worldGfx.clear();
    s.drawAsher(worldGfx, rightSwarm, rightSwarm.x, rightSwarm.y, 12, 'swarm_lod');

    // Every Bulwark chevron triangle stays strictly inside [ROAD_LEFT, ROAD_RIGHT] x [130, DEFENSE_LINE_Y]
    // (accepts both Boss sky-blue escort_bulwark and #9 ash-warder emerald-teal 0x38a89d/0x2dd4bf)
    const bulwarkTris = worldGfx.triangles.filter(
      (t) =>
        t.color === 0x7dd3fc ||
        t.color === 0x67e8f9 ||
        t.color === 0x38bdf8 ||
        t.color === 0x5ea3cc ||
        t.color === 0x38a89d ||
        t.color === 0x2dd4bf,
    );
    expect(bulwarkTris.length, 'swarm_lod bulwark chevron rendered').toBeGreaterThan(0);
    for (const tri of bulwarkTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `swarm_lod bulwark chevron vy=${vy} >= 130`).toBeGreaterThanOrEqual(130 - 1e-3);
      }
    }
    // Check right-edge swarm_lod HP bar clamp at y = 200 (clearly below Law Badge so barLayout.visible === true)
    worldGfx.clear();
    s.drawAsher(worldGfx, rightSwarm, rightSwarm.x, 200, 12, 'swarm_lod');
    const lodTrough = worldGfx.fillRects.find((r) => r.color === 0x06080c && r.h === 4)!;
    expect(lodTrough, 'swarm_lod HP bar trough rendered').toBeDefined();
    expect(lodTrough.x + lodTrough.w, 'right-edge swarm_lod HP bar clamped <= ROAD_RIGHT - 2').toBeLessThanOrEqual(ROAD_RIGHT - 2 + 1e-3);

    s.events.emit('shutdown');
  });

  it('[R38-7 & R38-8 · P1] lifts blastBands Flash-OFF edge ticks (>= 3.83:1 vs #464b56), chainSweeps (>= 3.30:1 vs #333845), muzzleFlash ember plumes (>= 3.1:1 vs #333845), backs breachFlash strip (>= 5.0:1 vs #bc8025 & #25282f) and heat/acid spit impact rings (>= 4.1:1 vs #bc8025) with strict 7-tier monotonicity', () => {
    const { s, worldGfx, fxGfx } = createHarness();

    // --- 1. blastBands road-edge containment ticks ---
    const blastSamples: Array<{ label: string; color: number; alpha: number }> = [];
    for (const tier of FLASH_TIERS_7) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      for (const b of s.blastBands) b.active = false;
      const band = s.blastBands[0]!;
      band.active = true;
      band.leftX = ROAD_LEFT;
      band.rightX = ROAD_RIGHT;
      band.startY = DEFENSE_LINE_Y;
      band.endY = TOP_ENGAGE_Y;
      band.elapsedMs = 80;
      band.lifeMs = 340;
      fxGfx.clear();
      s.renderWorld(1);
      const tick = fxGfx.fillRects.find((r) => r.x === ROAD_LEFT && r.w <= 4.1 && r.h >= 10)!;
      expect(tick, `blastBand edge tick @ ${tier.label}`).toBeDefined();
      blastSamples.push({ label: tier.label, color: tick.color, alpha: tick.alpha });
    }
    expect(blastSamples[0]!.color).toBe(0xfbbf24);
    expect(blastSamples[0]!.alpha).toBeCloseTo(0.78, 5);
    const blastShoulder = directCompositeMetrics(blastSamples[0]!.color, blastSamples[0]!.alpha, SURFACE_SHOULDER);
    expect(blastShoulder.crFloat).toBeGreaterThanOrEqual(3.82);
    expect(blastShoulder.cr8Bit).toBeGreaterThanOrEqual(3.82);
    for (const bg of [SURFACE_ASPHALT, SURFACE_LANE, SURFACE_SHOULDER]) {
      let prevF = -1;
      let prev8 = -1;
      for (const sample of blastSamples) {
        const m = directCompositeMetrics(sample.color, sample.alpha, bg);
        if (prevF >= 0) {
          expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
          expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
        }
        prevF = m.lumFloat;
        prev8 = m.lum8Bit;
      }
    }
    for (const b of s.blastBands) b.active = false;

    // --- 2. chainSweeps outer fracture arcs (peak + mid/late fade monotonicity across 8 flash tiers) ---
    const SWEEP_TIERS_8 = [
      ...FLASH_TIERS_7.slice(0, 6),
      { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
      FLASH_TIERS_7[6]!,
    ] as const;
    const SWEEP_FADES = [1.0, 0.75, 0.6, 0.5, 0.4, 0.3, 0.25] as const;
    // Bulwark aura steady fill (0x38bdf8 @ 0.06 over #333845 -> 0x334050)
    const SURFACE_BW33_OFF = 0x334050;
    for (const fade of SWEEP_FADES) {
      const sweepSamples: Array<{ label: string; color: number; alpha: number }> = [];
      for (const tier of SWEEP_TIERS_8) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
        for (const sw of s.chainSweeps) sw.active = false;
        const sw = s.chainSweeps[0]!;
        sw.active = true;
        sw.tier = 'sweep';
        sw.x = 270;
        sw.y = 400;
        sw.spanRadius = 50;
        sw.ringAlpha = 0.8;
        sw.pointCount = 2;
        sw.xs[0] = 220;
        sw.ys[0] = 400;
        sw.xs[1] = 320;
        sw.ys[1] = 380;
        sw.lifeMs = 240;
        sw.elapsedMs = Math.round((1 - fade) * sw.lifeMs * 1000) / 1000;
        fxGfx.clear();
        s.renderWorld(1);
        const tri = fxGfx.triangles.find((t) => {
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return cy >= 360 && cy <= 420 && t.color !== 0x1f242d && t.color !== 0x0d1015 && t.color !== 0xfef3c7;
        })!;
        expect(tri, `chainSweep arc fade=${fade} @ ${tier.label}`).toBeDefined();
        sweepSamples.push({ label: tier.label, color: tri.color, alpha: tri.alpha });
      }
      if (fade === 1.0) {
        expect(sweepSamples[0]!.color).toBe(0xb6c5d6);
        expect(sweepSamples[0]!.alpha).toBeCloseTo(0.74, 5);
        expect(sweepSamples[sweepSamples.length - 1]!.color).toBe(0xfbbf24);
        const bwMetrics = directCompositeMetrics(sweepSamples[0]!.color, sweepSamples[0]!.alpha, SURFACE_BW33_OFF);
        expect(bwMetrics.crFloat, 'chainSweep 0% vs bw#33 float CR >= 3.05').toBeGreaterThanOrEqual(3.05);
        expect(bwMetrics.cr8Bit, 'chainSweep 0% vs bw#33 8-bit CR >= 3.05').toBeGreaterThanOrEqual(3.05);
      }
      for (const surf of [...DARK_SURFACES_4, { name: 'bw#33', hex: SURFACE_BW33_OFF }]) {
        let prevF = -1;
        let prev8 = -1;
        for (const sample of sweepSamples) {
          const m = directCompositeMetrics(sample.color, sample.alpha, surf.hex);
          if (fade === 1.0 && surf.hex !== SURFACE_BW33_OFF) {
            expect(m.crFloat, `chainSweep ${sample.label} vs ${surf.name} CR >= 3.30`).toBeGreaterThanOrEqual(3.3);
            expect(m.cr8Bit, `chainSweep ${sample.label} vs ${surf.name} 8-bit CR >= 3.30`).toBeGreaterThanOrEqual(3.3);
          }
          if (prevF >= 0) {
            expect(m.lumFloat, `chainSweep fade=${fade} ${sample.label} vs ${surf.name} float lum monotonic`).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(m.lum8Bit, `chainSweep fade=${fade} ${sample.label} vs ${surf.name} 8-bit lum monotonic`).toBeGreaterThanOrEqual(prev8 - 1e-9);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
    }
    for (const sw of s.chainSweeps) sw.active = false;

    // --- 3. muzzleFlash non-bright ember plume (normal & redline) ---
    for (const inRedline of [false, true]) {
      const mSamples: Array<{ label: string; color: number; alpha: number }> = [];
      for (const tier of FLASH_TIERS_7) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
        s.muzzleFlash = {
          remainingMs: 52,
          totalMs: 52,
          x: TURRET_X,
          y: TURRET_Y - 34,
          angle: -Math.PI / 2,
          inRedline,
          bright: true,
        };
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        const redlineFlashHex =
          (((Math.round(0xe8 + (0xff - 0xe8) * tier.flashIntensity) << 16) |
            (Math.round(0x7a + (0x8c - 0x7a) * tier.flashIntensity) << 8) |
            Math.round(0x38 + (0x3a - 0x38) * tier.flashIntensity)) >>>
          0);
        const normalFlashHex =
          (((Math.round(0xd9 + (0xf5 - 0xd9) * tier.flashIntensity) << 16) |
            (Math.round(0x92 + (0x9e - 0x92) * tier.flashIntensity) << 8) |
            Math.round(0x26 + (0x0b - 0x26) * tier.flashIntensity)) >>>
          0);
        const expected = tier.flashEnabled ? (inRedline ? redlineFlashHex : normalFlashHex) : (inRedline ? 0xe87a38 : 0xd99226);
        const tri = fxGfx.triangles.find((t) => t.color === expected)!;
        expect(tri, `muzzleFlash redline=${inRedline} @ ${tier.label}`).toBeDefined();
        mSamples.push({ label: tier.label, color: tri.color, alpha: tri.alpha });
      }
      for (const surf of DARK_SURFACES_4) {
        let prevF = -1;
        let prev8 = -1;
        for (const sample of mSamples) {
          const m = directCompositeMetrics(sample.color, sample.alpha, surf.hex);
          expect(m.crFloat, `muzzle redline=${inRedline} ${sample.label} vs ${surf.name} CR >= 3.1`).toBeGreaterThanOrEqual(3.1);
          expect(m.cr8Bit, `muzzle redline=${inRedline} ${sample.label} vs ${surf.name} 8-bit CR >= 3.1`).toBeGreaterThanOrEqual(3.1);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
    }
    s.muzzleFlash.remainingMs = 0;

    // --- 4. breachFlash defense-line backed strip over #bc8025 hazard stripes & #25282f asphalt ---
    let full100Alpha = 0;
    let spit100Alpha = 0;
    for (const peakScale of [0.28, 0.42, 1.0] as const) {
      for (const stripRatio of [1.0, 0.6, 0.4, 0.25] as const) {
        const breachSamples: Array<{ label: string; backAlpha: number; fgColor: number; fgAlpha: number }> = [];
        for (const tier of FLASH_TIERS_7) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
          s.breachFlashTotalMs = 190;
          s.breachFlashMs = 190 * stripRatio;
          s.breachFlashPeakScale = peakScale;
          fxGfx.clear();
          s.renderWorld(1);
          const backRect = fxGfx.fillRects.find(
            (r) => r.color === 0x0d1015 && Math.abs(r.h - 5) < 0.1 && Math.abs(r.y - (DEFENSE_LINE_Y - 2.5)) < 0.1,
          )!;
          const coreRect = fxGfx.fillRects.find(
            (r) => (r.color === 0xf46060 || r.color === 0xfb923c) && Math.abs(r.h - 3) < 0.1 && Math.abs(r.y - (DEFENSE_LINE_Y - 1.5)) < 0.1,
          )!;
          expect(backRect, `breachFlash 5px dark backing ps=${peakScale} sr=${stripRatio} @ ${tier.label}`).toBeDefined();
          expect(coreRect, `breachFlash 3px core ps=${peakScale} sr=${stripRatio} @ ${tier.label}`).toBeDefined();
          expect(backRect.order, `breachFlash backing precedes core @ ${tier.label}`).toBeLessThan(coreRect.order);
          breachSamples.push({ label: tier.label, backAlpha: backRect.alpha, fgColor: coreRect.color, fgAlpha: coreRect.alpha });
        }
        expect(breachSamples[0]!.fgColor).toBe(0xf46060);
        if (stripRatio === 1.0 && peakScale === 1.0) {
          full100Alpha = breachSamples[breachSamples.length - 1]!.fgAlpha;
        } else if (stripRatio === 1.0 && peakScale === 0.42) {
          spit100Alpha = breachSamples[breachSamples.length - 1]!.fgAlpha;
        }
        for (const bg of [SURFACE_HAZARD_STRIPE, SURFACE_ASPHALT, SURFACE_LANE]) {
          let prevF = -1;
          let prev8 = -1;
          for (const sample of breachSamples) {
            const m = backedCompositeMetrics(sample.fgColor, sample.fgAlpha, 0x0d1015, sample.backAlpha, bg);
            if (stripRatio === 1.0) {
              expect(m.crFloat, `breachFlash ps=${peakScale} ${sample.label} backed vs 0x${bg.toString(16)} float CR >= 5.12`).toBeGreaterThanOrEqual(5.12);
              expect(m.cr8Bit, `breachFlash ps=${peakScale} ${sample.label} backed vs 0x${bg.toString(16)} 8-bit CR >= 5.12`).toBeGreaterThanOrEqual(5.12);
            }
            if (prevF >= 0) {
              expect(m.lumFloat, `breachFlash ps=${peakScale} sr=${stripRatio} ${sample.label} vs 0x${bg.toString(16)} float monotonic`).toBeGreaterThanOrEqual(prevF - 1e-9);
              expect(m.lum8Bit, `breachFlash ps=${peakScale} sr=${stripRatio} ${sample.label} vs 0x${bg.toString(16)} 8-bit monotonic`).toBeGreaterThanOrEqual(prev8 - 1e-9);
            }
            prevF = m.lumFloat;
            prev8 = m.lum8Bit;
          }
        }
      }
    }
    expect(full100Alpha).toBeCloseTo(0.96, 5);
    expect(full100Alpha - spit100Alpha).toBeGreaterThan(0.1);
    s.breachFlashMs = 0;

    // --- 5. scorch-hexer heat-spit impact ring dark backing over #bc8025 defense hazard stripes ---
    const spitSamples: Array<{ label: string; backAlpha: number; fgColor: number; fgAlpha: number }> = [];
    for (const tier of FLASH_TIERS_7) {
      const a11y = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      s.accessibility = a11y;
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 320, 270, DEFENSE_LINE_Y, a11y, 'heat');
      // Advance 171ms (exact impact onset: 190 * 0.90 = 171ms) where impact ring is at peak alpha
      s.hordeSpecialFx.update(171, a11y);
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, tier.flashEnabled && tier.flashIntensity > 0);
      expect(fxGfx.strokePathCalls, `heat-spit impact ring 0 strokePath @ ${tier.label}`).toBe(0);

      // Find ring triangles centered near (270, DEFENSE_LINE_Y)
      const nearImpact = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= DEFENSE_LINE_Y - 40 && cy <= DEFENSE_LINE_Y + 40;
      });
      const effFlash = tier.flashEnabled && tier.flashIntensity > 0 ? tier.flashIntensity : 0;
      const expectedHeatBoltColor =
        effFlash > 0
          ? (((Math.round(0xd9 + (0xfb - 0xd9) * effFlash) << 16) |
              (Math.round(0x92 + (0xa8 - 0x92) * effFlash) << 8) |
              Math.round(0x26 + (0x3c - 0x26) * effFlash)) >>>
            0)
          : 0xd99226;
      const backRingTris = nearImpact.filter((t) => t.color === 0x0d1015);
      const fgRingTris = nearImpact.filter(
        (t) =>
          t.color === expectedHeatBoltColor ||
          t.color === HEAT_SPIT_NON_FLASH_BOLT_COLOR ||
          t.color === HEAT_SPIT_FLASH_BOLT_COLOR,
      );
      // Upper semicircle of 12-seg impact ring clipped at DEFENSE_LINE_Y emits >= 12 tris strictly before foreground ring
      expect(backRingTris.length, `heat-spit impact dark backing ring tris @ ${tier.label}`).toBeGreaterThanOrEqual(12);
      expect(fgRingTris.length, `heat-spit impact fg ring tris @ ${tier.label}`).toBeGreaterThanOrEqual(12);
      // Compare specifically the impact backing ring (drawn immediately before fgRingSample; Commit 22 adds bolt-head backing before fgRingTris[0] and diamond backing after fgRingSample)
      const fgRingSample = fgRingTris[fgRingTris.length - 1]!;
      const ringBackTris = backRingTris.filter((t) => t.order < fgRingSample.order);
      expect(ringBackTris.length, `heat-spit impact dark backing ring tris preceding fg ring @ ${tier.label}`).toBeGreaterThanOrEqual(12);
      const backRingSample = ringBackTris[ringBackTris.length - 1]!;
      expect(backRingSample.order).toBeLessThan(fgRingSample.order);
      spitSamples.push({
        label: tier.label,
        backAlpha: backRingSample.alpha,
        fgColor: fgRingSample.color,
        fgAlpha: fgRingSample.alpha,
      });
    }
    for (const bg of [SURFACE_HAZARD_STRIPE, SURFACE_ASPHALT]) {
      let prevF = -1;
      let prev8 = -1;
      for (const sample of spitSamples) {
        const m = backedCompositeMetrics(sample.fgColor, sample.fgAlpha, 0x0d1015, sample.backAlpha, bg);
        expect(m.crFloat, `heat-spit impact ${sample.label} backed vs 0x${bg.toString(16)} float CR >= 4.1`).toBeGreaterThanOrEqual(4.1);
        expect(m.cr8Bit, `heat-spit impact ${sample.label} backed vs 0x${bg.toString(16)} 8-bit CR >= 4.1`).toBeGreaterThanOrEqual(4.1);
        if (prevF >= 0) {
          expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
          expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
        }
        prevF = m.lumFloat;
        prev8 = m.lum8Bit;
      }
    }

    s.events.emit('shutdown');
  });
});
