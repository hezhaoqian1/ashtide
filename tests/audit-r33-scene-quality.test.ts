import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONBOARDING_PROGRESS, OnboardingFlowController } from '../src/game/onboardingFlow.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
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

const SURFACE_ASPHALT = 0x25282f;
const SURFACE_BUNKER = 0x2f343e;
const SURFACE_LANE = 0x333845;
const SURFACE_STEEL = 0x374151;
const SURFACE_STRIPE = 0x685434;
const SURFACE_HP_FULL = 0xd9cbb5;
const SURFACE_HP_LOW = 0xf25c2a;
const SURFACE_HP_EMPTY = 0x1f242d;

const DARK_SURFACES = [
  { name: 'asphalt', hex: SURFACE_ASPHALT },
  { name: 'bunker', hex: SURFACE_BUNKER },
  { name: 'lane', hex: SURFACE_LANE },
  { name: 'steel', hex: SURFACE_STEEL },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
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

function lerpColorHex(c1: number, c2: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = hexToRgb(c1);
  const [r2, g2, b2] = hexToRgb(c2);
  return (
    (Math.round(r1 + (r2 - r1) * k) << 16) |
    (Math.round(g1 + (g2 - g1) * k) << 8) |
    Math.round(b1 + (b2 - b1) * k)
  );
}

function perpDistToRay(
  px: number,
  py: number,
  ox: number,
  oy: number,
  angle: number,
): number {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  return Math.abs((px - ox) * dy - (py - oy) * dx);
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

interface RecordedStyleCall {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
}

class R33MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public fillStyleCalls: RecordedStyleCall[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public arcCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.fillStyleCalls.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.arcCalls = 0;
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
    this.fillStyleCalls.push({ order: this.opSeq++, color, alpha });
    return this;
  }
  public lineStyle(): this {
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
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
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

interface ArcChainSlotAccess {
  active: boolean;
  bright?: boolean;
  remainingMs: number;
}

interface R33SceneAccess {
  sim: SimState;
  worldGfx: R33MockGraphics;
  fxGfx: R33MockGraphics;
  hudGfx: R33MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  armoryOpen: boolean;
  bossLawBadgeVisible: boolean;
  bossBarBoundsApplied: boolean;
  aegisDischargeFlashMs: number;
  aegisDischargeBrightCooldownMs: number;
  aegisDischargeFlashBright: boolean;
  arcChainBrightCooldownMs: number;
  arcChainBrightBurstTick: number;
  arcChainBrightBurstState: boolean;
  arcChainFxPool: ArcChainSlotAccess[];
  asherMarkerClipScratch: { minX: number; maxX: number; minY: number; maxY: number };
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
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R33SceneAccess;
  readonly worldGfx: R33MockGraphics;
  readonly fxGfx: R33MockGraphics;
  readonly hudGfx: R33MockGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R33SceneAccess;
  const worldGfx = new R33MockGraphics();
  const fxGfx = new R33MockGraphics();
  const hudGfx = new R33MockGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.armoryOpen = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9101,
    kind: 'ash_crawler',
    name: '蠕行灰者',
    archetype: 'crawler',
    x: 270,
    y: 124,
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
    emberChargeCount: 3,
    ruptureMarkTicksLeft: 30,
    ...overrides,
  };
}

function extractReticleCenter(gfx: R33MockGraphics): { readonly x: number; readonly y: number } {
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

describe('R33-A Scene Quality Audit Regressions (R35-1..R35-10)', () => {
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

  it('[R35-1 · P0 · Cat 2] clamps #42 arc_chain high-luminance surges to <= 2.94 Hz (340ms cooldown), preserves same-tick multi-hop parity, keeps throttled bolts visible, and resets cleanly', () => {
    const { scene, s, fxGfx } = createHarness();
    const initialPoolRef = s.arcChainFxPool;
    const initialPoolLen = s.arcChainFxPool.length;
    expect(initialPoolLen).toBe(24);

    // 1. First burst (tick 10, 2 hops): BOTH hops share bright = true and draw Flash-ON arc core (0xf7eda0)
    s.consumeSimEvents([
      { type: 'arc_chain', tick: 10, fromX: 160, fromY: 400, toX: 250, toY: 360, viaPylon: false, damage: 20 },
      { type: 'arc_chain', tick: 10, fromX: 250, fromY: 360, toX: 340, toY: 330, viaPylon: false, damage: 15 },
    ]);
    const burst1Active = s.arcChainFxPool.filter((e) => e.active);
    expect(burst1Active).toHaveLength(2);
    expect(burst1Active[0]!.bright).toBe(true);
    expect(burst1Active[1]!.bright).toBe(true);
    expect(s.arcChainBrightCooldownMs).toBe(340);
    expect(s.arcChainBrightBurstTick).toBe(10);

    fxGfx.clear();
    s.renderWorld(1);
    expect(
      fxGfx.triangles.some((t) => t.color === 0xf7eda0),
      'unthrottled arc_chain renders Flash-ON bright core (0xf7eda0)',
    ).toBe(true);

    // 2. Advance 200ms (5.0 Hz cadence < 340ms): prior 180ms bolts expire, cooldown still 140ms > 0
    for (let i = 0; i < 10; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    expect(s.arcChainBrightCooldownMs).toBeGreaterThan(0);
    expect(s.arcChainFxPool.some((e) => e.active)).toBe(false);

    // Fire 2nd multi-hop chain (tick 22): BOTH hops throttled (bright = false) -> Flash-OFF steady core (0xb9a83a), zero 0xf7eda0 strobe!
    s.consumeSimEvents([
      { type: 'arc_chain', tick: 22, fromX: 170, fromY: 420, toX: 270, toY: 390, viaPylon: false, damage: 20 },
      { type: 'arc_chain', tick: 22, fromX: 270, fromY: 390, toX: 360, toY: 350, viaPylon: false, damage: 15 },
    ]);
    const burst2Active = s.arcChainFxPool.filter((e) => e.active);
    expect(burst2Active).toHaveLength(2);
    expect(burst2Active[0]!.bright).toBe(false);
    expect(burst2Active[1]!.bright).toBe(false);

    fxGfx.clear();
    s.renderWorld(1);
    expect(
      fxGfx.triangles.some((t) => t.color === 0xb9a83a),
      'throttled arc_chain stays visibly drawn with steady Flash-OFF core (0xb9a83a)',
    ).toBe(true);
    expect(
      fxGfx.triangles.some((t) => t.color === 0xf7eda0),
      'throttled 5Hz arc_chain must NOT emit high-luminance Flash-ON strobe (0xf7eda0)',
    ).toBe(false);

    // 3. Advance another 200ms (total 400ms >= 340ms): cooldown reaches 0 -> next chain recovers bright = true
    for (let i = 0; i < 10; i += 1) {
      scene.update(320 + i * 20, 20);
    }
    expect(s.arcChainBrightCooldownMs).toBe(0);
    s.consumeSimEvents([
      { type: 'arc_chain', tick: 35, fromX: 180, fromY: 380, toX: 300, toY: 340, viaPylon: true, damage: 20 },
    ]);
    const burst3Active = s.arcChainFxPool.filter((e) => e.active);
    expect(burst3Active).toHaveLength(1);
    expect(burst3Active[0]!.bright).toBe(true);
    expect(s.arcChainFxPool).toBe(initialPoolRef);
    expect(s.arcChainFxPool.length).toBe(initialPoolLen);

    // 4. [R68-P1-1] Live transitions preserve active cooldown while clearing burst state; shutdown clears both
    s.enterUpgradePhase();
    expect(s.arcChainBrightCooldownMs).toBe(340);
    expect(s.arcChainBrightBurstTick).toBe(-1);
    expect(s.arcChainBrightBurstState).toBe(false);

    s.sim.phase = 'combat';
    s.arcChainBrightCooldownMs = 0;
    s.consumeSimEvents([{ type: 'arc_chain', tick: 40, fromX: 200, fromY: 400, toX: 300, toY: 360, viaPylon: false, damage: 10 }]);
    s.freezeEndPhaseVisuals('victory');
    expect(s.arcChainBrightCooldownMs).toBe(340);
    expect(s.arcChainBrightBurstTick).toBe(-1);

    s.sim.phase = 'combat';
    s.arcChainBrightCooldownMs = 0;
    s.consumeSimEvents([{ type: 'arc_chain', tick: 45, fromX: 200, fromY: 400, toX: 300, toY: 360, viaPylon: false, damage: 10 }]);
    s.startNewRun(777);
    expect(s.arcChainBrightCooldownMs).toBe(340);
    expect(s.arcChainBrightBurstTick).toBe(-1);

    s.sim.phase = 'combat';
    s.consumeSimEvents([{ type: 'arc_chain', tick: 50, fromX: 200, fromY: 400, toX: 300, toY: 360, viaPylon: false, damage: 10 }]);
    s.events.emit('shutdown');
    expect(s.arcChainBrightCooldownMs).toBe(0);
    expect(s.arcChainBrightBurstTick).toBe(-1);
  });

  it('[R35-2 · P0 · Cat 2] clamps #49 shield_discharge bright shock rings to <= 2.94 Hz (340ms cooldown), keeps throttled rings readable, and resets cleanly', () => {
    const { scene, s, fxGfx } = createHarness();

    // 1. First discharge -> bright = true, cooldown = 340 -> Flash-ON peak colors (0x7efce8 / 0xfde047 / 0x99f6e4)
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 10, shieldSpent: 6, shieldRemaining: 18 }]);
    expect(s.aegisDischargeFlashMs).toBe(220);
    expect(s.aegisDischargeFlashBright).toBe(true);
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);

    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.triangles.some((t) => t.color === 0x7efce8)).toBe(true);
    expect(fxGfx.triangles.some((t) => t.color === 0xfde047)).toBe(true);
    expect(fxGfx.triangles.some((t) => t.color === 0x99f6e4)).toBe(true);

    // 2. Advance 300ms (3.33 Hz cadence < 340ms): cooldown = 40ms > 0
    for (let i = 0; i < 15; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    expect(s.aegisDischargeBrightCooldownMs).toBeGreaterThan(0);

    s.consumeSimEvents([{ type: 'shield_discharge', tick: 28, shieldSpent: 6, shieldRemaining: 12 }]);
    expect(s.aegisDischargeFlashMs).toBe(220);
    expect(s.aegisDischargeFlashBright).toBe(false);

    fxGfx.clear();
    s.renderWorld(1);
    // Throttled discharge renders ONLY single calm outerTeal ring (0x38d9c4) with ZERO innerGold/muzzleTeal overlap or Flash-ON peak strobe (R44-J2)
    expect(fxGfx.triangles.some((t) => t.color === 0x38d9c4)).toBe(true);
    expect(fxGfx.triangles.some((t) => t.color === 0xeab34c)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0x5ee0bd)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0x7efce8)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xfde047)).toBe(false);

    // 3. Advance 60ms (total 360ms >= 340ms): cooldown reaches 0 -> recovers bright = true
    for (let i = 0; i < 3; i += 1) {
      scene.update(420 + i * 20, 20);
    }
    expect(s.aegisDischargeBrightCooldownMs).toBe(0);
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 34, shieldSpent: 6, shieldRemaining: 6 }]);
    expect(s.aegisDischargeFlashBright).toBe(true);

    // 4. [R68-P1-1] Live transitions preserve active cooldown while clearing active flash; shutdown zeroes both
    s.enterUpgradePhase();
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);
    expect(s.aegisDischargeFlashBright).toBe(false);

    s.sim.phase = 'combat';
    s.aegisDischargeBrightCooldownMs = 0;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 40, shieldSpent: 6, shieldRemaining: 6 }]);
    s.freezeEndPhaseVisuals('defeat');
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);
    expect(s.aegisDischargeFlashBright).toBe(false);

    s.sim.phase = 'combat';
    s.aegisDischargeBrightCooldownMs = 0;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 45, shieldSpent: 6, shieldRemaining: 6 }]);
    s.startNewRun(999);
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);
    expect(s.aegisDischargeFlashBright).toBe(false);

    s.sim.phase = 'combat';
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 50, shieldSpent: 6, shieldRemaining: 6 }]);
    s.events.emit('shutdown');
    expect(s.aegisDischargeBrightCooldownMs).toBe(0);
    expect(s.aegisDischargeFlashBright).toBe(false);
  });

  it('[R35-3 · P1 · Cat 5] backs #49/#16 top HUD shield bar with a dark recessed rail achieving >= 7.0:1 WCAG float & 8-bit contrast over #d9cbb5 & #f25c2a HP fills across all 6 Flash tiers', () => {
    const { s, hudGfx } = createHarness();
    s.sim.hp = s.sim.maxHp;
    s.sim.cardMods.ventBarrierMax = 36;
    s.sim.cardMods.ventBarrierHp = 18;

    const samples: Array<{
      readonly label: string;
      readonly topRect: RecordedRect;
      readonly botRect: RecordedRect;
      readonly capRect: RecordedRect;
      readonly backRects: readonly RecordedRect[];
    }> = [];

    for (const tier of FLASH_TIERS) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
      };
      hudGfx.clear();
      s.renderHud();

      const hpFillIdx = hudGfx.fillRects.findIndex(
        (r) => r.x === 240 && r.y === 53 && r.color === SURFACE_HP_FULL,
      );
      expect(hpFillIdx, `${tier.label}: HP fill rect drawn`).toBeGreaterThanOrEqual(0);
      const hpFillOrder = hudGfx.fillRects[hpFillIdx]!.order;

      // Shield backing rects must be painted AFTER HP fill and BEFORE teal shield rects
      const tealRects = hudGfx.fillRects.filter(
        (r) =>
          r.order > hpFillOrder &&
          r.x >= 240 &&
          r.x + r.w <= 524 &&
          r.y >= 53 &&
          r.y + r.h <= 60 &&
          r.color !== SURFACE_HP_EMPTY &&
          r.color !== 0x64748b,
      );
      expect(tealRects, `${tier.label}: 3 teal shield rects`).toHaveLength(3);

      const minTealOrder = Math.min(...tealRects.map((r) => r.order));
      const backRects = hudGfx.fillRects.filter(
        (r) =>
          r.order > hpFillOrder &&
          r.order < minTealOrder &&
          r.x >= 240 &&
          r.x + r.w <= 524 &&
          r.y >= 53 &&
          r.y + r.h <= 60 &&
          r.color === SURFACE_HP_EMPTY &&
          r.alpha >= 0.96,
      );
      expect(
        backRects.length,
        `${tier.label}: dark backing rail rects painted between HP fill and teal shield strip`,
      ).toBeGreaterThanOrEqual(2);

      const topRect = tealRects.find((r) => r.x === 240 && r.y === 53 && r.h === 3)!;
      const botRect = tealRects.find((r) => r.x === 240 && r.y === 59 && r.h === 1)!;
      const capRect = tealRects.find((r) => Math.abs(r.w - 1.5) < 1e-4 && r.h === 7)!;
      expect(topRect).toBeDefined();
      expect(botRect).toBeDefined();
      expect(capRect).toBeDefined();

      // Confirm backing strictly covers top strip, bottom hairline, and right cap
      expect(
        backRects.some((b) => b.x <= topRect.x && b.x + b.w >= topRect.x + topRect.w && b.y <= topRect.y && b.y + b.h >= topRect.y + topRect.h),
        `${tier.label}: backing covers top shield strip`,
      ).toBe(true);
      expect(
        backRects.some((b) => b.x <= botRect.x && b.x + b.w >= botRect.x + botRect.w && b.y <= botRect.y && b.y + b.h >= botRect.y + botRect.h),
        `${tier.label}: backing covers bottom shield hairline`,
      ).toBe(true);
      expect(
        backRects.some((b) => b.x <= capRect.x && b.x + b.w >= capRect.x + capRect.w && b.y <= capRect.y && b.y + b.h >= capRect.y + capRect.h),
        `${tier.label}: backing covers right cap`,
      ).toBe(true);

      samples.push({ label: tier.label, topRect, botRect, capRect, backRects });
    }

    for (const surface of [SURFACE_HP_FULL, SURFACE_HP_LOW, SURFACE_HP_EMPTY]) {
      for (const part of ['topRect', 'botRect', 'capRect'] as const) {
        let prevF = -1;
        let prev8 = -1;
        for (const sSample of samples) {
          const rect = sSample[part];
          const back = sSample.backRects[0]!;
          const m = backedCompositeMetrics(rect.color, rect.alpha, back.color, back.alpha, surface);
          expect(
            m.crFloat,
            `${part} ${sSample.label} over 0x${surface.toString(16)} float CR=${m.crFloat.toFixed(3)} >= 7.0`,
          ).toBeGreaterThanOrEqual(7.0);
          expect(
            m.cr8Bit,
            `${part} ${sSample.label} over 0x${surface.toString(16)} 8-bit CR=${m.cr8Bit.toFixed(3)} >= 7.0`,
          ).toBeGreaterThanOrEqual(7.0);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R35-4 · P1 · Cat 5] lifts #49 turret 0-shield vulnerability rim (>= 3.1:1 backed), low-ratio shield arc (>= 3.05:1), and all 3 discharge shock rings (>= 3.0:1) across all 4 surfaces & 6 Flash tiers', () => {
    const { s, worldGfx, fxGfx } = createHarness();
    const em = getOrCreateExpansionMods(s.sim);
    em.hasAegisDischarge = true;

    // 1. 0-shield vulnerability rim: dark 0x11151d backing arc strictly before 0xd9603b..0xf87171 foreground arc
    s.sim.cardMods.ventBarrierMax = 36;
    s.sim.cardMods.ventBarrierHp = 0;
    const vulnSamples: Array<{ label: string; fgColor: number; fgAlpha: number; backAlpha: number }> = [];
    for (const tier of FLASH_TIERS) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      worldGfx.clear();
      s.renderWorld(1);
      const radiusOf = (t: RecordedTri) =>
        Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
      const backTris = worldGfx.triangles.filter(
        (t) => t.color === 0x11151d && Math.abs(radiusOf(t) - 28.2) < 2.2,
      );
      const fgTris = worldGfx.triangles.filter(
        (t) =>
          Math.abs(radiusOf(t) - 28.2) < 2.2 &&
          t.color !== 0x11151d &&
          t.color !== 0x111827 &&
          t.color !== 0x374151,
      );
      expect(backTris.length, `${tier.label}: 0-shield vuln rim dark backing tris`).toBeGreaterThanOrEqual(16);
      expect(fgTris.length, `${tier.label}: 0-shield vuln rim fg tris`).toBeGreaterThanOrEqual(16);
      expect(backTris[0]!.order, `${tier.label}: vuln backing precedes fg`).toBeLessThan(fgTris[0]!.order);
      vulnSamples.push({
        label: tier.label,
        fgColor: fgTris[0]!.color,
        fgAlpha: fgTris[0]!.alpha,
        backAlpha: backTris[0]!.alpha,
      });
    }
    for (const surf of DARK_SURFACES) {
      let prevF = -1;
      let prev8 = -1;
      for (const sample of vulnSamples) {
        const m = backedCompositeMetrics(sample.fgColor, sample.fgAlpha, 0x11151d, sample.backAlpha, surf.hex);
        expect(m.crFloat, `vulnRim ${sample.label} vs ${surf.name} float CR`).toBeGreaterThanOrEqual(3.1);
        expect(m.cr8Bit, `vulnRim ${sample.label} vs ${surf.name} 8-bit CR`).toBeGreaterThanOrEqual(3.1);
        if (prevF >= 0) {
          expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
          expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
        }
        prevF = m.lumFloat;
        prev8 = m.lum8Bit;
      }
    }

    // 2. Low-ratio shield chassis arc (ratio = 0.01)
    s.sim.cardMods.ventBarrierHp = 0.36;
    const shieldSamples: Array<{ label: string; color: number; alpha: number }> = [];
    for (const tier of FLASH_TIERS) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      worldGfx.clear();
      s.renderWorld(1);
      const radiusOf = (t: RecordedTri) =>
        Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
      const ringTris = worldGfx.triangles.filter(
        (t) => Math.abs(radiusOf(t) - 28.2) < 1.8 && ((t.color >>> 8) & 0xff) > 0xb0,
      );
      expect(ringTris.length, `${tier.label}: chassis shield ring tris`).toBeGreaterThanOrEqual(20);
      shieldSamples.push({ label: tier.label, color: ringTris[0]!.color, alpha: ringTris[0]!.alpha });
    }
    for (const surf of DARK_SURFACES) {
      let prevF = -1;
      let prev8 = -1;
      for (const sample of shieldSamples) {
        const m = directCompositeMetrics(sample.color, sample.alpha, surf.hex);
        expect(m.crFloat, `shieldArc(0.01) ${sample.label} vs ${surf.name} float CR`).toBeGreaterThanOrEqual(3.05);
        expect(m.cr8Bit, `shieldArc(0.01) ${sample.label} vs ${surf.name} 8-bit CR`).toBeGreaterThanOrEqual(3.05);
        if (prevF >= 0) {
          expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
          expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
        }
        prevF = m.lumFloat;
        prev8 = m.lum8Bit;
      }
    }

    // 3. All 3 shield_discharge shock rings at t = 0
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 15, shieldSpent: 6, shieldRemaining: 6 }]);
    const ringKeys = ['outer', 'inner', 'muzzle'] as const;
    const dischargeByTier: Array<{
      label: string;
      outer: { color: number; alpha: number };
      inner: { color: number; alpha: number };
      muzzle: { color: number; alpha: number };
    }> = [];
    for (const tier of FLASH_TIERS) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      fxGfx.clear();
      s.renderWorld(1);
      // Separate the 3 shock rings by draw order: outer (40 tris), inner (32 tris), muzzle (24 tris)
      const uniqueStyles: Array<{ color: number; alpha: number }> = [];
      for (const tri of fxGfx.triangles) {
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        if (cy < 780) continue; // exclude reticle at y=400
        if (
          uniqueStyles.length === 0 ||
          uniqueStyles[uniqueStyles.length - 1]!.color !== tri.color ||
          Math.abs(uniqueStyles[uniqueStyles.length - 1]!.alpha - tri.alpha) > 1e-5
        ) {
          uniqueStyles.push({ color: tri.color, alpha: tri.alpha });
        }
      }
      expect(uniqueStyles.length, `${tier.label}: 3 discharge shock rings`).toBeGreaterThanOrEqual(3);
      dischargeByTier.push({
        label: tier.label,
        outer: uniqueStyles[0]!,
        inner: uniqueStyles[1]!,
        muzzle: uniqueStyles[2]!,
      });
    }
    for (const surf of DARK_SURFACES) {
      for (const key of ringKeys) {
        let prevF = -1;
        let prev8 = -1;
        for (const entry of dischargeByTier) {
          const st = entry[key];
          const m = directCompositeMetrics(st.color, st.alpha, surf.hex);
          expect(m.crFloat, `discharge ${key} ${entry.label} vs ${surf.name} float CR`).toBeGreaterThanOrEqual(3.0);
          expect(m.cr8Bit, `discharge ${key} ${entry.label} vs ${surf.name} 8-bit CR`).toBeGreaterThanOrEqual(3.0);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R35-5 · P1 · Cat 5] lifts #22 90% hard-lock HUD & turret arc marks to >= 3.2:1 float & 8-bit over dead-zone & bunker/lane across all 6 Flash tiers', () => {
    const { s, worldGfx, hudGfx } = createHarness();
    const em = getOrCreateExpansionMods(s.sim);
    em.hasRedlineGovernor = true;
    em.redlineGovForcedOverheatRatio = 0.9;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.78;
    s.sim.turret.overheated = false;

    const lockBgs = [
      { name: 'deadzone-dark', hex: 0x3b1018 },
      { name: 'deadzone-crimson', hex: 0x5c1922 },
      { name: 'bunker', hex: SURFACE_BUNKER },
      { name: 'lane', hex: SURFACE_LANE },
    ] as const;

    const hudSamples: Array<{
      label: string;
      hatch: { color: number; alpha: number };
      rail: { color: number; alpha: number };
      marker: { color: number; alpha: number };
    }> = [];
    const arcSamples: Array<{
      label: string;
      outerRim: { color: number; alpha: number };
      innerRim: { color: number; alpha: number };
      marker: { color: number; alpha: number };
      hatch: { color: number; alpha: number };
    }> = [];

    for (const tier of FLASH_TIERS) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      hudGfx.clear();
      worldGfx.clear();
      s.renderHud();
      s.renderWorld(1);

      expect(hudGfx.arcCalls).toBe(0);
      expect(hudGfx.fillPathCalls).toBe(0);
      expect(hudGfx.strokePathCalls).toBe(0);
      expect(worldGfx.arcCalls).toBe(0);
      expect(worldGfx.fillPathCalls).toBe(0);

      // HUD lock band around x=203.4..224, y=933..947
      const hudDeadCore = hudGfx.fillRects.find((r) => r.color === 0x3b1018 && r.x >= 200);
      expect(hudDeadCore, `${tier.label}: HUD recessed 0x3b1018 dead-zone`).toBeDefined();

      const hatchRect = hudGfx.fillRects.find(
        (r) => r.x > 204 && r.x < 223 && Math.abs(r.w - 2) < 0.05 && Math.abs(r.h - 4) < 0.05,
      )!;
      const railRect = hudGfx.fillRects.find(
        (r) => Math.abs(r.x - 203.4) < 0.2 && Math.abs(r.y - 937.5) < 0.2 && Math.abs(r.h - 1.5) < 0.05,
      )!;
      const markerRect = hudGfx.fillRects.find(
        (r) => Math.abs(r.w - 2.2) < 0.05 && Math.abs(r.h - 12) < 0.05,
      )!;
      expect(hatchRect).toBeDefined();
      expect(railRect).toBeDefined();
      expect(markerRect).toBeDefined();
      hudSamples.push({
        label: tier.label,
        hatch: { color: hatchRect.color, alpha: hatchRect.alpha },
        rail: { color: railRect.color, alpha: railRect.alpha },
        marker: { color: markerRect.color, alpha: markerRect.alpha },
      });

      // Turret arc lock band (r ≈ 34, right end of arc)
      const arcDeadCore = worldGfx.triangles.some((t) => t.color === 0x3b1018);
      expect(arcDeadCore, `${tier.label}: turret arc recessed 0x3b1018 dead-zone`).toBe(true);

      const lockTris = worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const r = Math.hypot(cx - TURRET_X, cy - TURRET_Y);
        return r >= 26 && r <= 46 && cx > TURRET_X + 18 && cy < TURRET_Y;
      });
      // Outer rim sits around r ≈ 37.2, inner rim around r ≈ 30.8
      const outerRimTri = lockTris.find((t) => {
        const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
        return r >= 35.8 && r <= 38.6 && t.color !== 0x3b1018 && t.color !== 0x5c1922;
      })!;
      const innerRimTri = lockTris.find((t) => {
        const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
        return r >= 29.4 && r <= 32.2 && t.color === outerRimTri.color && t.alpha <= outerRimTri.alpha;
      })!;
      // Chevron triangle sits outside r >= 38.8
      const markerTri = lockTris.find((t) => {
        const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
        return r >= 39.0;
      })!;
      // Mid-band notch uses lockHatchColor (distinct warmer amber-orange hue)
      const hatchTri = lockTris.find((t) => t.color === hatchRect.color)!;
      expect(outerRimTri).toBeDefined();
      expect(innerRimTri).toBeDefined();
      expect(markerTri).toBeDefined();
      expect(hatchTri).toBeDefined();

      arcSamples.push({
        label: tier.label,
        outerRim: { color: outerRimTri.color, alpha: outerRimTri.alpha },
        innerRim: { color: innerRimTri.color, alpha: innerRimTri.alpha },
        marker: { color: markerTri.color, alpha: markerTri.alpha },
        hatch: { color: hatchTri.color, alpha: hatchTri.alpha },
      });
    }

    for (const bg of lockBgs) {
      for (const part of ['hatch', 'rail', 'marker'] as const) {
        let prevF = -1;
        let prev8 = -1;
        for (const sSample of hudSamples) {
          const st = sSample[part];
          const m = directCompositeMetrics(st.color, st.alpha, bg.hex);
          expect(m.crFloat, `HUD #22 ${part} ${sSample.label} vs ${bg.name}`).toBeGreaterThanOrEqual(3.2);
          expect(m.cr8Bit, `HUD #22 ${part} ${sSample.label} vs ${bg.name} 8-bit`).toBeGreaterThanOrEqual(3.2);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
      for (const part of ['outerRim', 'innerRim', 'marker', 'hatch'] as const) {
        let prevF = -1;
        let prev8 = -1;
        for (const sSample of arcSamples) {
          const st = sSample[part];
          const m = directCompositeMetrics(st.color, st.alpha, bg.hex);
          expect(m.crFloat, `Arc #22 ${part} ${sSample.label} vs ${bg.name}`).toBeGreaterThanOrEqual(3.2);
          expect(m.cr8Bit, `Arc #22 ${part} ${sSample.label} vs ${bg.name} 8-bit`).toBeGreaterThanOrEqual(3.2);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
            expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R35-7 · P1 · Cat 3] clips #29 bankshot preview & asherMarkerClipScratch strictly below Live Law Badge (y >= 134) when Boss Bar + Law Badge are active', () => {
    const { s, worldGfx, fxGfx } = createHarness();
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.onboardingFlow.syncExternalProgress({ completed: true });
    const ridgeSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec;
    s.sim.turret.spec = { ...ridgeSpec };
    const em = getOrCreateExpansionMods(s.sim);
    em.guardrailMaxWallBounces = 1;
    em.guardrailBankedRangeMult = 1.5;

    // Aim high-left so reflected ray reaches top of highway (crossing y = 114..134)
    const highLeftAngle = Math.atan2(260 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
    s.aimX = ROAD_LEFT;
    s.aimY = 260;
    s.sim.turret.aimAngle = highLeftAngle;
    s.sim.ashers = [makeTestAsher({ id: 9102, x: 270, y: 126 })];
    s.renderInterp.snap(s.sim);

    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;

    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);

    expect(s.asherMarkerClipScratch.minY, 'asherMarkerClipScratch.minY clears Law Badge at 134').toBe(134);

    const bankTris = worldGfx.triangles.filter(
      (t) => t.color === 0x90cbeb || t.color === 0x7bb9db,
    );
    expect(bankTris.length, '#29 bankshot triangles rendered under Law Badge').toBeGreaterThan(4);
    for (const tri of bankTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, '#29 bankshot vertex Y >= 134 (0 bleed into Law Badge)').toBeGreaterThanOrEqual(134 - 1e-4);
      }
    }

    // With Law Badge hidden and Boss Bar visible -> 114
    s.bossLawBadgeVisible = false;
    worldGfx.clear();
    s.renderWorld(1);
    expect(s.asherMarkerClipScratch.minY).toBe(114);
    const bossOnlyBankTris = worldGfx.triangles.filter(
      (t) => t.color === 0x90cbeb || t.color === 0x7bb9db,
    );
    expect(Math.min(...bossOnlyBankTris.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeLessThan(134);
    expect(Math.min(...bossOnlyBankTris.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeGreaterThanOrEqual(114 - 1e-4);

    s.events.emit('shutdown');
  });

  it('[R35-8 · P1 · Cat 3] extends aim sightline across full upper highway, keeps reticle clear of Top HUD & Onboarding Banner along renderAimAngle, and renders HUD reticle over Boss Warning plate', () => {
    const { s, worldGfx, fxGfx, hudGfx } = createHarness();
    const ashrainSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec;
    s.sim.turret.spec = { ...ashrainSpec };
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.pointerDownLeft = false;
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.onboardingFlow.syncExternalProgress({ completed: true }); // bare highway for Part 1 & 2

    // 1. Upper sightline reach: straight up reaches near TOP_ENGAGE_Y (well above old 460px cutoff y = 358!)
    s.aimX = 270;
    s.aimY = 120;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);
    worldGfx.clear();
    s.renderWorld(1);

    const fgSightTris = worldGfx.triangles.filter(
      (t) => t.color === 0x60a5fa && Math.abs(t.alpha - 0.72) < 1e-4,
    );
    const topMostSightY = Math.min(...fgSightTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(topMostSightY, 'sightline reaches upper highway (y < 100, no 460px cutoff at y=358)').toBeLessThan(100);
    expect(topMostSightY, 'sightline strictly clips inside TOP_ENGAGE_Y').toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);

    // Boss Bar + Law Badge clips sightline strictly below y = 134
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    s.bossLawBadgeVisible = true;
    worldGfx.clear();
    s.renderWorld(1);
    const lawSightTris = worldGfx.triangles.filter(
      (t) => t.color === 0x60a5fa && Math.abs(t.alpha - 0.72) < 1e-4,
    );
    expect(Math.min(...lawSightTris.flatMap((t) => [t.y0, t.y1, t.y2]))).toBeGreaterThanOrEqual(134 - 1e-3);
    bar.visible = false;
    bar.alpha = 0;
    s.bossLawBadgeVisible = false;

    // 2. Top HUD clearance: aiming inside y=0..66 (e.g. (120, 30)) clamps reticle to y >= 85 & stays collinear with firing ray
    s.aimX = 120;
    s.aimY = 30;
    const topAimAngle = Math.atan2(30 - s.sim.turret.y, 120 - s.sim.turret.x);
    s.sim.turret.aimAngle = topAimAngle;
    s.renderInterp.snap(s.sim);
    fxGfx.clear();
    s.renderWorld(1);
    const topReticle = extractReticleCenter(fxGfx);
    expect(topReticle.y, 'reticle clears opaque top HUD y=0..66').toBeGreaterThanOrEqual(85);
    expect(perpDistToRay(topReticle.x, topReticle.y, s.sim.turret.x, s.sim.turret.y, topAimAngle)).toBeLessThanOrEqual(1e-4);

    // 3. Onboarding banner clearance (ONBOARDING_BANNER_RECT y=74..104): banner visible when bannerTimerMs = 0
    s.onboardingFlow = new OnboardingFlowController({
      disabled: false,
      initialProgress: { ...DEFAULT_ONBOARDING_PROGRESS },
    });
    s.bannerTimerMs = 0;
    s.aimX = 150;
    s.aimY = 90;
    const obAimAngle = Math.atan2(90 - s.sim.turret.y, 150 - s.sim.turret.x);
    s.sim.turret.aimAngle = obAimAngle;
    s.renderInterp.snap(s.sim);
    fxGfx.clear();
    s.renderWorld(1);
    const obReticle = extractReticleCenter(fxGfx);
    expect(obReticle.y, 'reticle clears onboarding banner (y=74..104) at y >= 124').toBeGreaterThanOrEqual(124);
    expect(perpDistToRay(obReticle.x, obReticle.y, s.sim.turret.x, s.sim.turret.y, obAimAngle)).toBeLessThanOrEqual(1e-4);

    // 4. Opaque Boss Warning plate (y=216..284): aiming at (270, 250) renders HUD-layer reticle indicator AFTER the warning plate!
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;
    s.aimX = 270;
    s.aimY = 250;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);
    fxGfx.clear();
    hudGfx.clear();
    s.renderWorld(1);
    s.renderHud();

    expect(hudGfx.strokePathCalls).toBe(0);
    expect(hudGfx.arcCalls).toBe(0);
    const plateRect = hudGfx.fillRects.find((r) => r.color === 0x11070a && r.y === 216 && r.h === 68);
    expect(plateRect, 'opaque Boss Warning plate rendered on hudGfx').toBeDefined();
    const hudGhostTicks = hudGfx.fillRects.filter(
      (r) =>
        r.order > plateRect!.order &&
        r.color === 0x60a5fa &&
        ((Math.abs(r.w - 9) < 0.1 && Math.abs(r.h - 1.6) < 0.1) ||
          (Math.abs(r.w - 1.6) < 0.1 && Math.abs(r.h - 9) < 0.1)),
    );
    expect(hudGhostTicks.length, '4 HUD reticle ghost ticks painted above Boss Warning plate').toBe(4);

    // Aiming outside Boss Warning band (y=420) emits 0 HUD ghost ticks
    s.aimY = 420;
    hudGfx.clear();
    s.renderWorld(1);
    s.renderHud();
    const outsideGhostTicks = hudGfx.fillRects.filter(
      (r) =>
        r.color === 0x60a5fa &&
        ((Math.abs(r.w - 9) < 0.1 && Math.abs(r.h - 1.6) < 0.1) ||
          (Math.abs(r.w - 1.6) < 0.1 && Math.abs(r.h - 9) < 0.1)),
    );
    expect(outsideGhostTicks).toHaveLength(0);

    s.events.emit('shutdown');
  });

  it('[R35-9 · P2 · Cat 4+5] batches #29 bankshot preview into 2 fillStyle calls with 3.4px dark backing (>= 3.8:1 over #685434), 0 WebGL strokePath, and clean Canvas fallback', () => {
    const { s, worldGfx } = createHarness();
    const ridgeSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec;
    s.sim.turret.spec = { ...ridgeSpec };
    const em = getOrCreateExpansionMods(s.sim);
    em.guardrailMaxWallBounces = 1;
    em.guardrailBankedRangeMult = 1.25;

    const diagLeftAngle = Math.atan2(420 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
    s.aimX = ROAD_LEFT;
    s.aimY = 420;
    s.sim.turret.aimAngle = diagLeftAngle;
    s.renderInterp.snap(s.sim);

    const bankSamples: Array<{ label: string; color: number; alpha: number }> = [];
    for (const tier of FLASH_TIERS) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      worldGfx.clear();
      s.renderWorld(1);

      expect(worldGfx.strokePathCalls, `${tier.label}: 0 WebGL strokePath`).toBe(0);

      const expectedFgColor = tier.flashEnabled
        ? lerpColorHex(0x7bb9db, 0x90cbeb, tier.flashIntensity)
        : 0x7bb9db;
      const expectedFgAlpha = tier.flashEnabled ? 0.74 + 0.16 * tier.flashIntensity : 0.74;
      const bankBackStyleCalls = worldGfx.fillStyleCalls.filter(
        (c) => c.color === 0x0d1015 && Math.abs(c.alpha - 0.58) < 1e-4,
      );
      const bankBackTris = worldGfx.triangles.filter(
        (t) => t.color === 0x0d1015 && Math.abs(t.alpha - 0.58) < 1e-4,
      );
      const bankFgTris = worldGfx.triangles.filter(
        (t) => t.color === expectedFgColor && Math.abs(t.alpha - expectedFgAlpha) < 1e-4,
      );
      expect(bankBackStyleCalls.length, `${tier.label}: exactly 1 bankshot backing fillStyle call`).toBe(1);
      expect(bankBackTris.length, `${tier.label}: backing tris emitted`).toBeGreaterThanOrEqual(8);
      expect(bankFgTris.length, `${tier.label}: fg tris emitted`).toBeGreaterThanOrEqual(8);
      expect(bankBackTris.length, `${tier.label}: backing tris cover every fg dash & anchor`).toBeGreaterThanOrEqual(
        bankFgTris.length,
      );
      for (const tri of [...bankBackTris, ...bankFgTris]) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT + 1 - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT - 1 + 1e-4);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }

      const fgColor = bankFgTris[0]!.color;
      const fgAlpha = bankFgTris[0]!.alpha;
      const bankFgStyleCalls = worldGfx.fillStyleCalls.filter(
        (c) => c.color === fgColor && Math.abs(c.alpha - fgAlpha) < 1e-4,
      );
      expect(bankFgStyleCalls.length, `${tier.label}: exactly 1 bankshot fg fillStyle call (total 2)`).toBe(1);

      // Every backing triangle strictly precedes every foreground triangle
      const maxBackOrder = Math.max(...bankBackTris.map((t) => t.order));
      const minFgOrder = Math.min(...bankFgTris.map((t) => t.order));
      expect(maxBackOrder, `${tier.label}: all bankshot backing before fg`).toBeLessThan(minFgOrder);

      bankSamples.push({ label: tier.label, color: fgColor, alpha: fgAlpha });
    }

    // Backed contrast over #685434 center hazard stripe >= 3.8:1 float & 8-bit, strictly monotonic
    let prevF = -1;
    let prev8 = -1;
    for (const sample of bankSamples) {
      const m = backedCompositeMetrics(sample.color, sample.alpha, 0x0d1015, 0.58, SURFACE_STRIPE);
      expect(m.crFloat, `bankshot ${sample.label} backed vs #685434 float CR`).toBeGreaterThanOrEqual(3.8);
      expect(m.cr8Bit, `bankshot ${sample.label} backed vs #685434 8-bit CR`).toBeGreaterThanOrEqual(3.8);
      if (prevF >= 0) {
        expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-9);
        expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-9);
      }
      prevF = m.lumFloat;
      prev8 = m.lum8Bit;
    }

    // Canvas fallback (no fillTriangle): draws clean single-path bankshot stroke
    let fallbackBankStrokes = 0;
    const canvasGfx = {
      clear: () => canvasGfx,
      setDepth: () => canvasGfx,
      setScrollFactor: () => canvasGfx,
      fillStyle: () => canvasGfx,
      lineStyle: (_w: number, color: number) => {
        if (color === 0x90cbeb || color === 0x7bb9db) {
          canvasGfx._inBank = true;
        } else {
          canvasGfx._inBank = false;
        }
        return canvasGfx;
      },
      _inBank: false,
      fillRect: () => canvasGfx,
      strokeRect: () => canvasGfx,
      beginPath: () => canvasGfx,
      moveTo: () => canvasGfx,
      lineTo: () => canvasGfx,
      closePath: () => canvasGfx,
      fillPath: () => canvasGfx,
      strokePath: () => {
        if (canvasGfx._inBank) {
          fallbackBankStrokes += 1;
        }
        return canvasGfx;
      },
      generateTexture: () => canvasGfx,
      destroy: () => {},
    };
    s.worldGfx = canvasGfx as unknown as R33MockGraphics;
    s.renderWorld(1);
    expect(fallbackBankStrokes, 'Canvas fallback emits single-path bankshot strokePath').toBe(1);

    s.events.emit('shutdown');
  });

  it('[R35-10 · P2 · Cat 5] lifts #21 unlit surge ticks (>= 3.4:1 over #141820) and idle stale-buildup track border & fill (>= 4.1:1 over #181c23)', () => {
    const { s, hudGfx } = createHarness();
    const em = getOrCreateExpansionMods(s.sim);
    em.hasGearshiftSurge = true;
    em.gearshiftMinShots = 1;
    em.gearshiftMaxShots = 4;
    em.gearshiftStaleThresholdTicks = 132;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    // 1. Surge active with 1 lit / 3 unlit ticks
    em.gearshiftSurgeActive = true;
    em.gearshiftSurgeExpireTicks = 90;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeShotsUsed = 0;
    em.sameTierFiringTicks = 0;

    hudGfx.clear();
    s.renderHud();

    const unlitHighContrastTicks = hudGfx.fillRects.filter(
      (r) => r.x >= 373 && r.x <= 381 && r.y >= 916 && r.y <= 950 && r.color === 0x7c8a9e,
    );
    expect(unlitHighContrastTicks, '3 high-contrast unlit surge ticks (0x7c8a9e)').toHaveLength(3);
    const unlitM = directCompositeMetrics(unlitHighContrastTicks[0]!.color, unlitHighContrastTicks[0]!.alpha, 0x141820);
    expect(unlitM.crFloat, 'unlit surge tick float CR >= 3.4').toBeGreaterThanOrEqual(3.4);
    expect(unlitM.cr8Bit, 'unlit surge tick 8-bit CR >= 3.4').toBeGreaterThanOrEqual(3.4);

    // 2. Idle stale-buildup track: 1px crisp border trim + lifted 0x8292a8 @ 0.86 fill (>= 4.1:1 over #181c23)
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeExpireTicks = 0;
    em.sameTierFiringTicks = 66;

    hudGfx.clear();
    s.renderHud();

    const trimTris = hudGfx.triangles.filter(
      (t) =>
        t.color === 0x707e94 &&
        Math.min(t.x0, t.x1, t.x2) >= 372 &&
        Math.max(t.x0, t.x1, t.x2) <= 382 &&
        Math.min(t.y0, t.y1, t.y2) >= 915 &&
        Math.max(t.y0, t.y1, t.y2) <= 952,
    );
    expect(trimTris.length, 'idle buildup track has crisp 1px border trim (8 tris)').toBe(8);
    const trimM = directCompositeMetrics(trimTris[0]!.color, trimTris[0]!.alpha, 0x181c23);
    expect(trimM.crFloat, 'idle buildup border float CR >= 3.0').toBeGreaterThanOrEqual(3.0);

    const buildupFill = hudGfx.fillRects.find(
      (r) => r.x >= 373 && r.x <= 381 && r.y >= 916 && r.y <= 950 && r.color === 0x8292a8,
    );
    expect(buildupFill, 'idle stale-buildup fill lifted to 0x8292a8').toBeDefined();
    const fillM = directCompositeMetrics(buildupFill!.color, buildupFill!.alpha, 0x181c23);
    expect(fillM.crFloat, 'idle buildup fill float CR >= 4.1').toBeGreaterThanOrEqual(4.1);
    expect(fillM.cr8Bit, 'idle buildup fill 8-bit CR >= 4.1').toBeGreaterThanOrEqual(4.1);

    s.events.emit('shutdown');
  });
});
