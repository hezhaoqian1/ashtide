import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  hashSimState,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Backed-Surface Contrast & 8-Tier Monotonicity Helpers
// ---------------------------------------------------------------------------

const SURFACE_ASPHALT = 0x25282f;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const BREACH_BACK_HEX = 0x0d1015;
const BREACH_FLASH_CORE_HEX = 0xfb923c;
const BREACH_STEADY_CORE_HEX = 0xf46060;
const BREACH_GLOW_HEX = 0xef4444;

const FLASH_TIERS_8 = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function backedCompositeMetrics(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  bgHex: number,
): { crFloat: number; cr8Bit: number; lumFloat: number; lum8Bit: number } {
  const bg = unpackHex(bgHex);
  const backRgb = unpackHex(backHex);
  const fgRgb = unpackHex(fgHex);

  const backedF = blendFloat(backRgb, backAlpha, bg);
  const finalF = blendFloat(fgRgb, fgAlpha, backedF);
  const lumF = rgbLum(finalF);
  const lumBackF = rgbLum(backedF);
  const crFloat = (Math.max(lumF, lumBackF) + 0.05) / (Math.min(lumF, lumBackF) + 0.05);

  const backed8 = blend8Bit(backRgb, backAlpha, bg);
  const final8 = blend8Bit(fgRgb, fgAlpha, backed8);
  const lum8 = rgbLum(final8);
  const lumBack8 = rgbLum(backed8);
  const cr8Bit = (Math.max(lum8, lumBack8) + 0.05) / (Math.min(lum8, lumBack8) + 0.05);

  return { crFloat, cr8Bit, lumFloat: lumF, lum8Bit: lum8 };
}

// ---------------------------------------------------------------------------
// Recording Canvas2D (no fillTriangle) & WebGL Graphics Mocks
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedPoly {
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class RecordingCanvas2DGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public fillRects: RecordedRect[] = [];
  public fillPolys: RecordedPoly[] = [];
  public strokes: Array<{
    readonly order: number;
    readonly width: number;
    readonly color: number;
    readonly alpha: number;
    readonly points: ReadonlyArray<readonly [number, number]>;
  }> = [];
  public strokePathCalls = 0;
  public nonFiniteArgs = 0;
  private opSeq = 0;
  private curPoints: Array<readonly [number, number]> = [];

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  public clear(): this {
    this.fillRects.length = 0;
    this.fillPolys.length = 0;
    this.strokes.length = 0;
    this.strokePathCalls = 0;
    this.nonFiniteArgs = 0;
    this.opSeq = 0;
    this.curPoints = [];
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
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
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }
  public beginPath(): this {
    this.curPoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPoints.push([x, y]);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPolys.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    this.strokes.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class RecordingWebGLGraphics extends RecordingCanvas2DGraphics {
  public fillTriangleCalls = 0;

  public override clear(): this {
    super.clear();
    this.fillTriangleCalls = 0;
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
    this.fillTriangleCalls += 1;
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nonFiniteArgs += 1;
    }
    return this;
  }
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock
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
    public setColor(): this {
      return this;
    }
    public setAlpha(a = 1): this {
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
    public setStroke(): this {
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
      activePointer: {
        x: 270,
        y: 420,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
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
  drawPrecomputedArcFast,
  drawPrecomputedRingFast,
  fillPolyDisk,
  fillThickLineFast,
  strokeClosedPolyFast,
} from '../src/game/AshtideScene.ts';

interface BreachSceneAccess {
  sim: SimState;
  worldGfx: unknown;
  fxGfx: unknown;
  hudGfx: unknown;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  renderInterp: { snap: (sim: SimState) => void };
  renderWorld: (alpha?: number) => void;
  drawTetherAnchorHalo: (
    g: unknown,
    asher: Asher,
    drawX: number,
    drawY: number,
    flashVisible: boolean,
  ) => void;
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
    cx: number,
    cy: number,
    alpha: number,
    lodTier: 'elite' | 'standard' | 'swarm',
  ) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly s: BreachSceneAccess;
  readonly c2dWorld: RecordingCanvas2DGraphics;
  readonly c2dFx: RecordingCanvas2DGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as BreachSceneAccess;
  const c2dWorld = new RecordingCanvas2DGraphics();
  const c2dFx = new RecordingCanvas2DGraphics();
  s.worldGfx = c2dWorld;
  s.fxGfx = c2dFx;
  s.hudGfx = new RecordingCanvas2DGraphics();
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.aimX = 270;
  s.aimY = 420;
  s.breachFlashMs = 0;
  s.breachFlashTotalMs = 260;
  s.breachFlashPeakScale = 1;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  s.renderInterp.snap(s.sim);
  return { s, c2dWorld, c2dFx };
}

function makeBossAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-breachfang',
    name: '蚀壁冲潮者',
    archetype: 'warden',
    x: 270,
    y: 340,
    vx: 0,
    vy: 0,
    radius: 28.5,
    hp: 900,
    maxHp: 1200,
    shield: 0,
    maxShield: 0,
    armor: 0.25,
    speed: 24,
    contactDamage: 18,
    bountyAsh: 80,
    isBoss: true,
    tidebringerId: 'tidebringer-breachfang',
    formIndex: 3,
    ...overrides,
  } as Asher;
}

describe('[M2-2] Canvas2D Breach-Strip Parity & Telegraph Readability Hardening', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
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

  it('1. renders breach-strip on Canvas2D (no fillTriangle) with clipped fillRect + main stroke parity, WCAG >= 5.0:1 over #bc8025 & #25282f, 8-tier monotonicity, and Flash-OFF invariance', () => {
    const { s, c2dFx } = createHarness();
    expect('fillTriangle' in c2dFx).toBe(false);

    // Baseline strokePath count on fxGfx with breachFlashMs === 0 (reticle only)
    s.breachFlashMs = 0;
    c2dFx.clear();
    s.renderWorld(1);
    const baselineStrokeCalls = c2dFx.strokePathCalls;

    // 1A. Full 8-tier Flash sweep across physical breach (1.0), spitter (0.42), repeat anti-strobe (0.28)
    for (const peakScale of [0.28, 0.42, 1.0] as const) {
      for (const stripRatio of [1.0, 0.6, 0.25] as const) {
        const samples: Array<{
          label: string;
          backAlpha: number;
          fgColor: number;
          fgAlpha: number;
        }> = [];

        for (const tier of FLASH_TIERS_8) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.breachFlashTotalMs = 190;
          s.breachFlashMs = 190 * stripRatio;
          s.breachFlashPeakScale = peakScale;

          // Render on strict Canvas2D mock (no fillTriangle)
          s.fxGfx = c2dFx;
          c2dFx.clear();
          const hashBefore = hashSimState(s.sim);
          s.renderWorld(1);
          expect(hashSimState(s.sim), 'renderWorld must never mutate SimState').toBe(hashBefore);

          // Canvas2D breach strip uses main's 2-pass lineStyle(5, 0x0d1015) + lineStyle(3, coreColor) while WebGL emits 0 strokePath fillRects
          expect(
            c2dFx.strokePathCalls - baselineStrokeCalls,
            `Canvas2D breach strip emits exact 2-pass strokePath (ps=${peakScale}, sr=${stripRatio}, ${tier.label})`,
          ).toBe(2);
          expect(c2dFx.nonFiniteArgs).toBe(0);

          // WebGL emits 0 strokePath & exact 2-pass fillRect parity
          const webglFx = new RecordingWebGLGraphics();
          s.fxGfx = webglFx;
          s.renderWorld(1);
          expect(webglFx.strokePathCalls).toBe(0);

          const backRect = webglFx.fillRects.find(
            (r) =>
              r.color === BREACH_BACK_HEX &&
              Math.abs(r.h - 5) < 0.01 &&
              Math.abs(r.y - (DEFENSE_LINE_Y - 2.5)) < 0.01,
          );
          const coreRect = webglFx.fillRects.find(
            (r) =>
              (r.color === BREACH_FLASH_CORE_HEX || r.color === BREACH_STEADY_CORE_HEX) &&
              Math.abs(r.h - 3) < 0.01 &&
              Math.abs(r.y - (DEFENSE_LINE_Y - 1.5)) < 0.01,
          );
          expect(backRect, `WebGL backRect @ ${tier.label}`).toBeDefined();
          expect(coreRect, `WebGL coreRect @ ${tier.label}`).toBeDefined();
          expect(backRect!.order).toBeLessThan(coreRect!.order);
          expect(backRect!.x).toBe(ROAD_LEFT);
          expect(backRect!.x + backRect!.w).toBe(ROAD_RIGHT);
          expect(coreRect!.x).toBe(ROAD_LEFT);
          expect(coreRect!.x + coreRect!.w).toBe(ROAD_RIGHT);

          // Canvas2D 2-pass stroke backing + core matches WebGL colors, alphas, order, and [ROAD_LEFT, ROAD_RIGHT] span
          const backStroke = c2dFx.strokes.find((st) => st.color === BREACH_BACK_HEX && st.width === 5);
          const coreStroke = c2dFx.strokes.find(
            (st) =>
              (st.color === BREACH_FLASH_CORE_HEX || st.color === BREACH_STEADY_CORE_HEX) &&
              st.width === 3,
          );
          expect(backStroke, `Canvas2D backStroke @ ${tier.label}`).toBeDefined();
          expect(coreStroke, `Canvas2D coreStroke @ ${tier.label}`).toBeDefined();
          expect(backStroke!.order).toBeLessThan(coreStroke!.order);
          expect(backStroke!.alpha).toBeCloseTo(backRect!.alpha, 6);
          expect(coreStroke!.color).toBe(coreRect!.color);
          expect(coreStroke!.alpha).toBeCloseTo(coreRect!.alpha, 6);
          expect(backStroke!.points[0]![0]).toBe(ROAD_LEFT);
          expect(backStroke!.points[1]![0]).toBe(ROAD_RIGHT);
          expect(coreStroke!.points[0]![0]).toBe(ROAD_LEFT);
          expect(coreStroke!.points[1]![0]).toBe(ROAD_RIGHT);

          samples.push({
            label: tier.label,
            backAlpha: backRect!.alpha,
            fgColor: coreRect!.color,
            fgAlpha: coreRect!.alpha,
          });
        }

        // Strict 8-tier monotonicity & WCAG >= 5.0:1 over BOTH #bc8025 hazard stripes & #25282f asphalt
        expect(samples[0]!.fgColor).toBe(BREACH_STEADY_CORE_HEX);
        for (const bg of [SURFACE_HAZARD_STRIPE, SURFACE_ASPHALT] as const) {
          let prevFloat = -1;
          let prev8Bit = -1;
          for (const sample of samples) {
            const m = backedCompositeMetrics(
              sample.fgColor,
              sample.fgAlpha,
              BREACH_BACK_HEX,
              sample.backAlpha,
              bg,
            );
            if (stripRatio === 1.0) {
              expect(
                m.crFloat,
                `Canvas2D breach CR float >= 5.0 (ps=${peakScale} ${sample.label} vs 0x${bg.toString(16)})`,
              ).toBeGreaterThanOrEqual(5.0);
              expect(
                m.cr8Bit,
                `Canvas2D breach CR 8-bit >= 5.0 (ps=${peakScale} ${sample.label} vs 0x${bg.toString(16)})`,
              ).toBeGreaterThanOrEqual(5.0);
            }
            if (prevFloat >= 0) {
              expect(
                m.lumFloat,
                `Canvas2D 8-tier float monotonic (ps=${peakScale} sr=${stripRatio} ${sample.label} vs 0x${bg.toString(16)})`,
              ).toBeGreaterThanOrEqual(prevFloat - 1e-9);
              expect(
                m.lum8Bit,
                `Canvas2D 8-tier 8-bit monotonic (ps=${peakScale} sr=${stripRatio} ${sample.label} vs 0x${bg.toString(16)})`,
              ).toBeGreaterThanOrEqual(prev8Bit - 1e-9);
            }
            prevFloat = m.lumFloat;
            prev8Bit = m.lum8Bit;
          }
        }
      }
    }

    // 1B. WebGL emits 0 strokePath & Canvas2D emits exact 2-pass strip strokes when overlayActive (no reticle)
    s.sim.phase = 'upgrade';
    const wglOverlayFx = new RecordingWebGLGraphics();
    s.breachFlashMs = 190;
    s.breachFlashTotalMs = 190;
    s.breachFlashPeakScale = 1;
    for (const flashEnabled of [true, false] as const) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled,
        flashIntensity: flashEnabled ? 1 : 0,
      };
      s.fxGfx = wglOverlayFx;
      wglOverlayFx.clear();
      s.renderWorld(1);
      expect(wglOverlayFx.strokePathCalls, `overlayActive WebGL fxGfx strokePath === 0 (flash=${flashEnabled})`).toBe(0);
      s.fxGfx = c2dFx;
      c2dFx.clear();
      s.renderWorld(1);
      expect(c2dFx.strokePathCalls, `overlayActive Canvas2D fxGfx emits 2-pass breach strokes (flash=${flashEnabled})`).toBe(2);
    }

    // 1C. Flash-OFF steady invariance across visualTimeMs, peakScale & non-finite flashIntensity
    s.sim.phase = 'combat';
    s.breachFlashMs = 190;
    s.breachFlashTotalMs = 260;
    const captureOffStrip = (
      visualTimeMs: number,
      peakScale: number,
      a11y: AccessibilitySettings,
    ) => {
      s.visualTimeMs = visualTimeMs;
      s.breachFlashPeakScale = peakScale;
      s.accessibility = a11y;
      s.fxGfx = wglOverlayFx;
      wglOverlayFx.clear();
      s.renderWorld(1);
      return wglOverlayFx.fillRects
        .filter(
          (r) =>
            r.color === BREACH_GLOW_HEX ||
            r.color === BREACH_BACK_HEX ||
            r.color === BREACH_FLASH_CORE_HEX ||
            r.color === BREACH_STEADY_CORE_HEX,
        )
        .map(({ x, y, w, h, color, alpha }) => ({ x, y, w, h, color, alpha }));
    };

    const refOff = captureOffStrip(0, 1.0, {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 0,
    });
    expect(refOff.some((r) => r.color === BREACH_GLOW_HEX)).toBe(false);
    expect(refOff.some((r) => r.color === BREACH_STEADY_CORE_HEX)).toBe(true);
    expect(
      captureOffStrip(1234, 0.42, {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: false,
        flashIntensity: 1.0,
      }),
    ).toEqual(refOff);
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        captureOffStrip(777, 1.0, {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: badFlash,
        }),
        `non-finite flashIntensity=${String(badFlash)} fails closed to exact Flash-OFF steady strip`,
      ).toEqual(refOff);
    }

    s.events.emit('shutdown');
  });

  it('2. clips Canvas2D breach strip strictly inside [50, 490] x [74, 906] (straddling defenseLineY=820) and Boss lunge_surge chevrons inside [50, 490] x [74, min(820, defenseLineY)] with fail-closed NaN/±Infinity safety', () => {
    const { s, c2dWorld, c2dFx } = createHarness();
    const BOTTOM_BAR_TOP_Y = 906;
    s.sim.phase = 'upgrade'; // isolates fxGfx from reticle strokes
    s.fxGfx = c2dFx;
    s.worldGfx = c2dWorld;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    const getBreachRects = () =>
      c2dFx.fillRects.filter(
        (r) =>
          r.color === BREACH_GLOW_HEX ||
          r.color === BREACH_BACK_HEX ||
          r.color === BREACH_FLASH_CORE_HEX ||
          r.color === BREACH_STEADY_CORE_HEX,
      );

    const mutableWorld = s.sim.world as unknown as {
      roadLeft: number;
      roadRight: number;
      defenseLineY: number;
    };

    // 2A. Highway X-clip: oversized sim road bounds [-40, 620] clip strictly to [50, 490] x [74, 906]
    mutableWorld.roadLeft = -40;
    mutableWorld.roadRight = 620;
    mutableWorld.defenseLineY = DEFENSE_LINE_Y;
    s.breachFlashMs = 190;
    s.breachFlashTotalMs = 190;
    s.breachFlashPeakScale = 1;
    c2dFx.clear();
    s.renderWorld(1);
    const clippedWide = getBreachRects();
    expect(clippedWide.length).toBe(1); // Flash glow fillRect + 2 clipped Canvas2D strip strokes
    expect(c2dFx.strokePathCalls).toBe(2);
    for (const r of clippedWide) {
      expect(r.x).toBe(ROAD_LEFT);
      expect(r.x + r.w).toBe(ROAD_RIGHT);
      expect(r.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
      expect(r.y + r.h).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y);
    }
    for (const st of c2dFx.strokes) {
      expect(st.points[0]![0]).toBe(ROAD_LEFT);
      expect(st.points[1]![0]).toBe(ROAD_RIGHT);
    }

    // Sub-road [90, 450] honors narrower [roadLeft, roadRight]
    mutableWorld.roadLeft = 90;
    mutableWorld.roadRight = 450;
    c2dFx.clear();
    s.renderWorld(1);
    for (const r of getBreachRects()) {
      expect(r.x).toBe(90);
      expect(r.x + r.w).toBe(450);
    }
    for (const st of c2dFx.strokes) {
      expect(st.points[0]![0]).toBe(90);
      expect(st.points[1]![0]).toBe(450);
    }

    // defenseLineY at TOP_ENGAGE_Y (74) switches Canvas2D to exact clipped fillRects (3 rects, 0 strokePath, never bleeds above y=74)
    mutableWorld.roadLeft = ROAD_LEFT;
    mutableWorld.roadRight = ROAD_RIGHT;
    mutableWorld.defenseLineY = TOP_ENGAGE_Y;
    c2dFx.clear();
    s.renderWorld(1);
    expect(getBreachRects().length).toBe(3);
    expect(c2dFx.strokePathCalls).toBe(0);
    for (const r of getBreachRects()) {
      expect(r.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
      expect(r.y + r.h).toBeLessThanOrEqual(DEFENSE_LINE_Y);
    }

    // defenseLineY outside [74, 820] or inverted roadLeft >= roadRight fails closed (0 draws)
    for (const [rl, rr, dy] of [
      [ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y - 1],
      [ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y + 1],
      [ROAD_RIGHT, ROAD_LEFT, DEFENSE_LINE_Y],
      [Number.NaN, ROAD_RIGHT, DEFENSE_LINE_Y],
      [ROAD_LEFT, Number.POSITIVE_INFINITY, DEFENSE_LINE_Y],
      [ROAD_LEFT, ROAD_RIGHT, Number.NaN],
      [ROAD_LEFT, ROAD_RIGHT, Number.NEGATIVE_INFINITY],
    ] as const) {
      mutableWorld.roadLeft = rl;
      mutableWorld.roadRight = rr;
      mutableWorld.defenseLineY = dy;
      c2dFx.clear();
      s.renderWorld(1);
      expect(getBreachRects().length, `invalid world (${rl},${rr},${dy}) emits 0 breach rects`).toBe(0);
      expect(c2dFx.strokePathCalls, `invalid world (${rl},${rr},${dy}) emits 0 breach strokes`).toBe(0);
      expect(c2dFx.nonFiniteArgs).toBe(0);
    }

    // Restore valid world bounds and test corrupted breachFlashMs / TotalMs / PeakScale
    mutableWorld.roadLeft = ROAD_LEFT;
    mutableWorld.roadRight = ROAD_RIGHT;
    mutableWorld.defenseLineY = DEFENSE_LINE_Y;
    for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -50]) {
      s.breachFlashMs = badMs;
      c2dFx.clear();
      s.renderWorld(1);
      expect(getBreachRects().length, `bad breachFlashMs=${String(badMs)} emits 0 breach rects`).toBe(0);
      expect(c2dFx.strokePathCalls).toBe(0);
      expect(c2dFx.nonFiniteArgs).toBe(0);
    }
    s.breachFlashMs = 190;
    for (const badTotal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -10]) {
      for (const badPeak of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
        s.breachFlashTotalMs = badTotal;
        s.breachFlashPeakScale = badPeak;
        c2dFx.clear();
        s.renderWorld(1);
        expect(c2dFx.nonFiniteArgs).toBe(0);
        for (const r of getBreachRects()) {
          expect(r.alpha).toBeGreaterThanOrEqual(0);
          expect(r.alpha).toBeLessThanOrEqual(1);
        }
        for (const st of c2dFx.strokes) {
          expect(st.alpha).toBeGreaterThanOrEqual(0);
          expect(st.alpha).toBeLessThanOrEqual(1);
        }
      }
    }

    // 2B. Boss lunge_surge chevrons: WebGL emits 0 strokePath & Canvas2D clips strictly inside [50,490]x[74,820]
    s.sim.phase = 'combat';
    s.breachFlashMs = 0;
    const bossAtWall = makeBossAsher({
      x: ROAD_LEFT + 10,
      y: DEFENSE_LINE_Y - 70,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 40,
    });
    const bossNoTele = makeBossAsher({
      x: ROAD_LEFT + 10,
      y: DEFENSE_LINE_Y - 70,
      telegraphKind: null,
      telegraphTicksLeft: 0,
      telegraphTotalTicks: 0,
    });

    const wglWorld = new RecordingWebGLGraphics();
    s.drawAsher(wglWorld, bossAtWall, bossAtWall.x, bossAtWall.y, 1, 'elite');
    expect(wglWorld.strokePathCalls).toBe(0);
    expect(wglWorld.nonFiniteArgs).toBe(0);

    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossNoTele, bossNoTele.x, bossNoTele.y, 1, 'elite');
    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossAtWall, bossAtWall.x, bossAtWall.y, 1, 'elite');
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(c2dWorld.fillPolys.length).toBeGreaterThan(0);
    for (const poly of c2dWorld.fillPolys) {
      for (const [vx, vy] of poly.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }
    for (const st of c2dWorld.strokes) {
      for (const [vx, vy] of st.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    // 2B-2. Custom defenseLineY < 820 (e.g. 600) clips lunge_surge chevrons strictly <= 600; NaN defenseLineY fails closed (0 chevrons)
    const bossMid = makeBossAsher({
      x: 270,
      y: 470,
      speed: 48,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 40,
    });
    mutableWorld.defenseLineY = 600;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossMid, bossMid.x, bossMid.y, 1, 'elite');
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    for (const poly of c2dWorld.fillPolys) {
      for (const [, vy] of poly.points) {
        expect(vy, 'lunge_surge poly clips strictly <= custom defenseLineY=600').toBeLessThanOrEqual(600 + 1e-4);
      }
    }
    for (const st of c2dWorld.strokes) {
      for (const [, vy] of st.points) {
        expect(vy, 'lunge_surge stroke clips strictly <= custom defenseLineY=600').toBeLessThanOrEqual(600 + 1e-4);
      }
    }
    const strokesAtValidDefY = c2dWorld.strokes.length;

    mutableWorld.defenseLineY = Number.NaN;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossMid, bossMid.x, bossMid.y, 1, 'elite');
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(
      c2dWorld.strokes.length,
      'NaN defenseLineY fails closed and suppresses lunge_surge chevrons',
    ).toBeLessThan(strokesAtValidDefY);
    mutableWorld.defenseLineY = DEFENSE_LINE_Y;

    // 2C. Fail-closed NaN / ±Infinity Boss telegraph inputs across heat_flare, lunge_surge, ranged_barrage
    const corruptedBosses: Asher[] = [
      makeBossAsher({
        telegraphKind: 'heat_flare',
        telegraphTotalTicks: Number.POSITIVE_INFINITY,
        telegraphTicksLeft: 20,
      }),
      makeBossAsher({
        telegraphKind: 'lunge_surge',
        telegraphTotalTicks: 45,
        telegraphTicksLeft: Number.NaN,
      }),
      makeBossAsher({
        telegraphKind: 'ranged_barrage',
        telegraphTotalTicks: 60,
        telegraphTicksLeft: 30,
        telegraphDamageTaken: Number.NaN,
        telegraphShieldDamageTaken: Number.POSITIVE_INFINITY,
        chargeInterruptThresholdRatio: Number.POSITIVE_INFINITY,
        maxHp: Number.NaN,
      }),
    ];
    s.visualTimeMs = Number.NaN;
    for (const badBoss of corruptedBosses) {
      c2dWorld.clear();
      s.drawAsher(c2dWorld, badBoss, 270, 340, 1, 'elite');
      expect(c2dWorld.nonFiniteArgs, `corrupted ${String(badBoss.telegraphKind)} emits 0 non-finite args`).toBe(0);
    }

    s.events.emit('shutdown');
  });

  it('3. [Audit R7 P1] guards all 5 fast-draw primitives against huge finite (±1e308) coords, radii, lineWidths, clipBounds, and huge segs across WebGL & Canvas2D', () => {
    type SceneGfx = Parameters<typeof fillThickLineFast>[0];
    const clip = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
    const hugeClip = { minX: -1e308, maxX: 1e308, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
    const arcTable = new Float32Array([1, 0, 0, 1, -1, 0]);
    const badArcTable = new Float32Array([1e38, 0, Number.NaN, 1, -1, 0]);
    const hugePoly = new Float64Array([-1e308, 0, 1e308, 0, 0, 100]);
    const validPoly = new Float64Array([240, 320, 300, 320, 270, 380]);

    const assertZeroDraws = (
      label: string,
      gWebGL: RecordingWebGLGraphics,
      gC2D: RecordingCanvas2DGraphics,
    ): void => {
      expect(gWebGL.fillTriangleCalls, `${label} WebGL fillTriangleCalls`).toBe(0);
      expect(gWebGL.fillRects.length, `${label} WebGL fillRects`).toBe(0);
      expect(gWebGL.fillPolys.length, `${label} WebGL fillPolys`).toBe(0);
      expect(gWebGL.strokePathCalls, `${label} WebGL strokePathCalls`).toBe(0);
      expect(gWebGL.nonFiniteArgs, `${label} WebGL nonFiniteArgs`).toBe(0);

      expect(gC2D.fillRects.length, `${label} C2D fillRects`).toBe(0);
      expect(gC2D.fillPolys.length, `${label} C2D fillPolys`).toBe(0);
      expect(gC2D.strokePathCalls, `${label} C2D strokePathCalls`).toBe(0);
      expect(gC2D.nonFiniteArgs, `${label} C2D nonFiniteArgs`).toBe(0);
    };

    const runBoth = (label: string, fn: (g: SceneGfx) => void): void => {
      const gWebGL = new RecordingWebGLGraphics();
      const gC2D = new RecordingCanvas2DGraphics();
      fn(gWebGL as unknown as SceneGfx);
      fn(gC2D as unknown as SceneGfx);
      assertZeroDraws(label, gWebGL, gC2D);
    };

    // 1. fillThickLineFast
    runBoth('fillThickLineFast huge coords', (g) => {
      fillThickLineFast(g, -1e308, 0, 1e308, 0, 4, 0xffffff, 0.9);
      fillThickLineFast(g, -1e308, 0, 1e308, 0, 4, 0xffffff, 0.9, clip);
      fillThickLineFast(g, 200, 300, 300, 300, 1e308, 0xffffff, 0.9);
      fillThickLineFast(g, 200, 300, 300, 300, 1e308, 0xffffff, 0.9, clip);
      fillThickLineFast(g, 200, 300, 300, 300, 4, 0xffffff, 0.9, hugeClip);
    });

    // 2. drawPrecomputedArcFast
    runBoth('drawPrecomputedArcFast huge coords/r/w/clip/table', (g) => {
      drawPrecomputedArcFast(g, 1e308, 300, 40, arcTable, 4, 0x38bdf8, 0.9);
      drawPrecomputedArcFast(g, 270, 300, 1.2e308, arcTable, 1.2e308, 0x38bdf8, 0.9);
      drawPrecomputedArcFast(g, 270, 300, 1.2e308, arcTable, 4, 0x38bdf8, 0.9, clip);
      drawPrecomputedArcFast(g, 270, 300, 40, arcTable, 4, 0x38bdf8, 0.9, hugeClip);
      drawPrecomputedArcFast(g, 270, 300, 40, badArcTable, 4, 0x38bdf8, 0.9);
      drawPrecomputedArcFast(g, 270, 300, 40, badArcTable, 4, 0x38bdf8, 0.9, clip);
    });

    // 3. drawPrecomputedRingFast
    runBoth('drawPrecomputedRingFast huge coords/r/w/clip', (g) => {
      drawPrecomputedRingFast(g, 270, 300, 1.2e308, 12, 1.2e308, 0x38bdf8, 0.9);
      drawPrecomputedRingFast(g, 270, 300, 1.2e308, 12, 1.2e308, 0x38bdf8, 0.9, clip);
      drawPrecomputedRingFast(g, 1e308, 300, 40, 12, 4, 0x38bdf8, 0.9);
      drawPrecomputedRingFast(g, 270, 300, 40, 12, 4, 0x38bdf8, 0.9, hugeClip);
    });
    // Huge finite segs must clamp cleanly to <= 256 without OOM
    const segWebGL = new RecordingWebGLGraphics();
    drawPrecomputedRingFast(segWebGL as unknown as SceneGfx, 270, 300, 20, 1e9, 2, 0x38bdf8, 0.9, clip);
    expect(segWebGL.fillTriangleCalls).toBeLessThanOrEqual(512);
    expect(segWebGL.nonFiniteArgs).toBe(0);

    // 4. strokeClosedPolyFast (exported and rejects huge vertices/width/clipBounds)
    runBoth('strokeClosedPolyFast huge verts/w/clip', (g) => {
      strokeClosedPolyFast(g, hugePoly, 3, 4, 0x38bdf8, 0.9);
      strokeClosedPolyFast(g, hugePoly, 3, 4, 0x38bdf8, 0.9, clip);
      strokeClosedPolyFast(g, validPoly, 3, 1e308, 0x38bdf8, 0.9);
      strokeClosedPolyFast(g, validPoly, 3, 4, 0x38bdf8, 0.9, hugeClip);
    });

    // 5. fillPolyDisk
    runBoth('fillPolyDisk huge coords/r/clip', (g) => {
      fillPolyDisk(g, 1e308, 200, 1e308, 12, clip);
      fillPolyDisk(g, 1e308, 200, 1e308, 12);
      fillPolyDisk(g, 270, 200, 1.2e308, 12, clip);
      fillPolyDisk(g, 270, 200, 24, 12, hugeClip);
    });
    const diskSegWebGL = new RecordingWebGLGraphics();
    fillPolyDisk(diskSegWebGL as unknown as SceneGfx, 270, 300, 20, 1e9, clip);
    expect(diskSegWebGL.fillTriangleCalls).toBeLessThanOrEqual(256);
    expect(diskSegWebGL.nonFiniteArgs).toBe(0);
  });

  it('4. [Audit R7 P2] sanitizes visualTimeMs and asher.id / strideArg in drawTetherAnchorHalo, drawBossGroundLayer, and drawAsher', () => {
    const { s, c2dWorld } = createHarness();
    const wglWorld = new RecordingWebGLGraphics();

    const veilBoss = makeBossAsher({
      id: 9100,
      kind: 'tidebringer-veilcaster',
      name: '织幕圣使',
      tidebringerId: 'tidebringer-veilcaster',
      x: 270,
      y: 260,
      shield: 400,
      maxShield: 400,
      shieldTetherReduction: 0.4,
      activeTetherCount: 1,
      shieldTetherMaxLinks: 2,
    });
    const escort = {
      ...makeBossAsher({
        id: 9101,
        kind: 'ember-hound',
        name: '燃烬猎犬',
        archetype: 'sprinter',
        x: 190,
        y: 340,
        radius: 14,
        hp: 100,
        maxHp: 100,
        isBoss: false,
        tidebringerId: undefined,
        summonerBossId: 9100,
      }),
    } as Asher;

    s.sim.ashers = [veilBoss, escort];
    s.renderInterp.snap(s.sim);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // A. Non-finite visualTimeMs in drawBossGroundLayer (Veilcaster tether beams + traveling nodes) & drawTetherAnchorHalo
    for (const badTime of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      s.visualTimeMs = badTime;
      for (const gfx of [wglWorld, c2dWorld]) {
        gfx.clear();
        s.drawBossGroundLayer(gfx, veilBoss, veilBoss.x, veilBoss.y, true);
        expect(
          gfx.nonFiniteArgs,
          `drawBossGroundLayer with visualTimeMs=${String(badTime)} emits 0 non-finite args`,
        ).toBe(0);

        gfx.clear();
        s.drawTetherAnchorHalo(gfx, escort, escort.x, escort.y, true);
        expect(
          gfx.nonFiniteArgs,
          `drawTetherAnchorHalo with visualTimeMs=${String(badTime)} emits 0 non-finite args`,
        ).toBe(0);
      }
    }

    // B. Corrupted/overflowing asher.id (NaN, ±Infinity, 1e308) in drawTetherAnchorHalo, drawBossGroundLayer, drawAsher
    s.visualTimeMs = 1e308;
    for (const badId of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e308]) {
      const badEscort = { ...escort, id: badId } as Asher;
      const badBoss = { ...veilBoss, id: badId } as Asher;
      for (const gfx of [wglWorld, c2dWorld]) {
        gfx.clear();
        s.drawTetherAnchorHalo(gfx, badEscort, badEscort.x, badEscort.y, true);
        expect(
          gfx.nonFiniteArgs,
          `drawTetherAnchorHalo with asher.id=${String(badId)} emits 0 non-finite args`,
        ).toBe(0);

        gfx.clear();
        s.drawBossGroundLayer(gfx, badBoss, badBoss.x, badBoss.y, true);
        expect(
          gfx.nonFiniteArgs,
          `drawBossGroundLayer with asher.id=${String(badId)} emits 0 non-finite args`,
        ).toBe(0);

        gfx.clear();
        s.drawAsher(gfx, badBoss, badBoss.x, badBoss.y, 1, 'elite');
        expect(
          gfx.nonFiniteArgs,
          `drawAsher with asher.id=${String(badId)} emits 0 non-finite args`,
        ).toBe(0);
      }
    }

    s.events.emit('shutdown');
  });

  it('5. [Audit R8 P2-1] Ashencrown 3-Law Astral Rings stay visible at huge finite visualTimeMs (1e10)', () => {
    const { s, c2dWorld } = createHarness();
    const wglWorld = new RecordingWebGLGraphics();
    const ashencrown = makeBossAsher({
      id: 9200,
      kind: 'tidebringer-ashencrown',
      name: '灰冠主宰',
      tidebringerId: 'tidebringer-ashencrown',
      x: 270,
      y: 260,
      radius: 34,
      hp: 4000,
      maxHp: 4000,
      formIndex: 3,
    });
    s.sim.ashers = [ashencrown];
    s.renderInterp.snap(s.sim);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // Baseline triangle / fillPoly count at normal visualTimeMs (3-Law Astral Rings drawn)
    s.visualTimeMs = 1000;
    wglWorld.clear();
    c2dWorld.clear();
    s.drawAsher(wglWorld, ashencrown, ashencrown.x, ashencrown.y, 1, 'elite');
    s.drawAsher(c2dWorld, ashencrown, ashencrown.x, ashencrown.y, 1, 'elite');
    const baselineWglTris = wglWorld.fillTriangleCalls;
    const baselineC2dPolys =
      c2dWorld.fillPolys.length + c2dWorld.fillRects.length + c2dWorld.strokes.length;
    expect(baselineWglTris).toBeGreaterThan(80);
    expect(baselineC2dPolys).toBeGreaterThanOrEqual(40);

    // At huge finite visualTimeMs = 1e10 (where un-wrapped rotPhase = 1.4e7 > 1e6), 3-Law Astral Rings MUST NOT silently vanish
    s.visualTimeMs = 1e10;
    wglWorld.clear();
    c2dWorld.clear();
    s.drawAsher(wglWorld, ashencrown, ashencrown.x, ashencrown.y, 1, 'elite');
    s.drawAsher(c2dWorld, ashencrown, ashencrown.x, ashencrown.y, 1, 'elite');
    expect(wglWorld.nonFiniteArgs).toBe(0);
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(
      wglWorld.fillTriangleCalls,
      'WebGL Ashencrown at visualTimeMs=1e10 must retain 3-Law Astral Rings geometry',
    ).toBeGreaterThanOrEqual(baselineWglTris - 12);
    expect(
      c2dWorld.fillPolys.length + c2dWorld.fillRects.length + c2dWorld.strokes.length,
      'Canvas2D Ashencrown at visualTimeMs=1e10 must retain 3-Law Astral Rings geometry',
    ).toBeGreaterThanOrEqual(baselineC2dPolys - 12);

    s.events.emit('shutdown');
  });

  it('6. [Audit R9 P1-2] drawPrecomputedRingFast forceFilledCanvas2D and WebGL mid-road Boss telegraphs emit 0 strokePath calls with finite Canvas2D parity', () => {
    const { s, c2dWorld } = createHarness();
    const wglWorld = new RecordingWebGLGraphics();
    const clip = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y };
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // Direct mid-road drawPrecomputedRingFast with forceFilledCanvas2D=true MUST emit 0 strokePath
    c2dWorld.clear();
    drawPrecomputedRingFast(
      c2dWorld as unknown as Parameters<typeof drawPrecomputedRingFast>[0],
      270,
      470,
      30,
      16,
      3,
      0xffe14d,
      0.85,
      clip,
      true,
    );
    expect(c2dWorld.strokePathCalls, 'Canvas2D mid-road forceFilledCanvas2D ring emits 0 strokePath').toBe(0);
    expect(c2dWorld.fillPolys.length, 'Canvas2D mid-road forceFilledCanvas2D ring renders filled ribbon quads').toBeGreaterThan(0);

    // Mid-road Boss heat_flare + interrupt bar AND lunge_surge MUST emit 0 strokePath on WebGL and 0 nonFiniteArgs on Canvas2D
    const bossMidHeat = makeBossAsher({
      x: 270,
      y: 470,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 40,
      chargeInterruptThresholdRatio: 0.1,
    });
    const bossMidLunge = makeBossAsher({
      x: 270,
      y: 470,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 45,
      telegraphDamageTaken: 40,
      chargeInterruptThresholdRatio: 0.1,
    });

    wglWorld.clear();
    s.drawAsher(wglWorld, bossMidHeat, bossMidHeat.x, bossMidHeat.y, 1, 'elite');
    expect(wglWorld.strokePathCalls, 'WebGL mid-road Boss heat_flare emits 0 strokePath').toBe(0);
    expect(wglWorld.nonFiniteArgs).toBe(0);

    wglWorld.clear();
    s.drawAsher(wglWorld, bossMidLunge, bossMidLunge.x, bossMidLunge.y, 1, 'elite');
    expect(wglWorld.strokePathCalls, 'WebGL mid-road Boss lunge_surge emits 0 strokePath').toBe(0);
    expect(wglWorld.nonFiniteArgs).toBe(0);

    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossMidHeat, bossMidHeat.x, bossMidHeat.y, 1, 'elite');
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(
      c2dWorld.fillPolys.length + c2dWorld.strokes.length,
      'Canvas2D mid-road Boss heat_flare emits visible clipped geometry',
    ).toBeGreaterThan(0);
    for (const poly of c2dWorld.fillPolys) {
      for (const [vx, vy] of poly.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }
    for (const st of c2dWorld.strokes) {
      for (const [vx, vy] of st.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossMidLunge, bossMidLunge.x, bossMidLunge.y, 1, 'elite');
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(
      c2dWorld.fillPolys.length + c2dWorld.strokes.length,
      'Canvas2D mid-road Boss lunge_surge emits visible clipped geometry',
    ).toBeGreaterThan(0);
    for (const poly of c2dWorld.fillPolys) {
      for (const [vx, vy] of poly.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }
    for (const st of c2dWorld.strokes) {
      for (const [vx, vy] of st.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    s.events.emit('shutdown');
  });

  it('7. [Audit R9 P2-1 & P1-3] drawBossGroundLayer escort ticks stay clipped (WebGL 0 strokePath, Canvas2D Liang-Barsky) & drawHorizonHordePresence emits 0 strokePath and rejects ±1e308 roadWidth=Infinity', () => {
    const { s, c2dWorld } = createHarness();
    const wglWorld = new RecordingWebGLGraphics();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // P2-1a: Boss escort aura tick aligned right at ROAD_LEFT (x=160, auraRadius=110 => lx=50) stays clipped on WebGL & Canvas2D
    const auraBoss = makeBossAsher({
      id: 9301,
      x: 160,
      y: 340,
      escortAuraRadius: 110,
    });
    s.sim.ashers = [auraBoss];
    s.renderInterp.snap(s.sim);
    wglWorld.clear();
    s.drawBossGroundLayer(wglWorld, auraBoss, auraBoss.x, auraBoss.y, true);
    expect(wglWorld.strokePathCalls, 'WebGL drawBossGroundLayer escort aura emits 0 strokePath').toBe(0);
    expect(wglWorld.nonFiniteArgs).toBe(0);
    expect(wglWorld.fillRects.length, 'P2-1a: WebGL escort aura ticks rendered as clipped fillRects').toBeGreaterThanOrEqual(4);
    for (const r of wglWorld.fillRects) {
      expect(r.x, 'escort aura tick rect never bleeds left of ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(r.x + r.w, 'escort aura tick rect never bleeds right of ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
    }

    c2dWorld.clear();
    s.drawBossGroundLayer(c2dWorld, auraBoss, auraBoss.x, auraBoss.y, true);
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    for (const st of c2dWorld.strokes) {
      for (const [vx] of st.points) {
        expect(vx, 'Canvas2D escort aura tick never bleeds left of ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx, 'Canvas2D escort aura tick never bleeds right of ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
    }

    // P2-1b: Canvas2D drawHorizonHordePresence emits 0 strokePath under full reserve pressure (80 pending spawns)
    (s.sim.tideState as unknown as { pendingSpawns: Array<unknown> }).pendingSpawns = new Array(80).fill({});
    c2dWorld.clear();
    (
      s as unknown as {
        drawHorizonHordePresence(g: unknown, farFieldActiveCount: number, flashVisible: boolean): void;
      }
    ).drawHorizonHordePresence(c2dWorld, 0, true);
    expect(c2dWorld.strokePathCalls, 'Canvas2D drawHorizonHordePresence emits 0 strokePath').toBe(0);
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(c2dWorld.fillRects.length, 'P2-1b: draws 3 haze bands + eye glow rects').toBeGreaterThanOrEqual(3);
    expect(
      c2dWorld.fillPolys.length,
      'P2-1b: draws >= 28 dust-puff + silhouette + rim filled polys under full reserve pressure',
    ).toBeGreaterThanOrEqual(28);

    // P1-3 scene: ±1e308 sim.world roadLeft/roadRight must NOT pass width=Infinity to fillRect
    const mutableWorld = s.sim.world as unknown as { roadLeft: number; roadRight: number };
    mutableWorld.roadLeft = -1e308;
    mutableWorld.roadRight = 1e308;
    c2dWorld.clear();
    (
      s as unknown as {
        drawHorizonHordePresence(g: unknown, farFieldActiveCount: number, flashVisible: boolean): void;
      }
    ).drawHorizonHordePresence(c2dWorld, 0, true);
    expect(c2dWorld.nonFiniteArgs, 'drawHorizonHordePresence with ±1e308 road bounds emits 0 non-finite args').toBe(0);
    expect(c2dWorld.fillRects.length, 'P1-3: falls back cleanly and still draws 3 finite haze bands').toBeGreaterThanOrEqual(3);
    expect(c2dWorld.fillPolys.length, 'P1-3: falls back cleanly and still draws finite dust/silhouettes').toBeGreaterThan(0);
    mutableWorld.roadLeft = ROAD_LEFT;
    mutableWorld.roadRight = ROAD_RIGHT;

    s.events.emit('shutdown');
  });

  it('8. [M2-3] AshtideScene draws read-only 2.2s breach-proximity countdown telegraph for approaching flare-skitter with 0 strokePath on WebGL & Canvas2D, strict clip, and zero SimState mutation', () => {
    const { s, c2dWorld } = createHarness();
    const wglWorld = new RecordingWebGLGraphics();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    const mutableWorld = s.sim.world as unknown as { defenseLineY: number };
    const skitterFar = {
      ...makeBossAsher({
        id: 9401,
        kind: 'flare-skitter',
        name: '燃爆疾虫',
        archetype: 'sprinter',
        x: 270,
        y: 300,
        radius: 11,
        hp: 32,
        maxHp: 32,
        speed: 112,
        isBoss: false,
        tidebringerId: undefined,
        selfDestructOnAttack: true,
      }),
    } as Asher;
    // Place custom defenseLineY=630 so y=585 (< 600 35U pounce handoff) tests full M2-3 urgency ~0.82 on real flare-skitter
    mutableWorld.defenseLineY = 630;
    const skitterImminent = {
      ...skitterFar,
      id: 9402,
      y: 585, // dist=45px <= 246px window -> urgency ~0.82 (imminent + forward dashes + landing diamond)
    } as Asher;

    const snapBefore = JSON.stringify(skitterImminent);
    wglWorld.clear();
    c2dWorld.clear();
    s.drawAsher(wglWorld, skitterFar, skitterFar.x, skitterFar.y, 1, 'elite');
    s.drawAsher(c2dWorld, skitterFar, skitterFar.x, skitterFar.y, 1, 'elite');
    const farWglTris = wglWorld.fillTriangleCalls;
    const farC2dPolys = c2dWorld.fillPolys.length;

    // Approaching imminent flare-skitter adds countdown brackets + lane dashes + landing diamond + imminent ring with 0 strokePath
    wglWorld.clear();
    c2dWorld.clear();
    s.drawAsher(wglWorld, skitterImminent, skitterImminent.x, skitterImminent.y, 1, 'elite');
    s.drawAsher(c2dWorld, skitterImminent, skitterImminent.x, skitterImminent.y, 1, 'elite');
    expect(JSON.stringify(skitterImminent), 'M2-3 must be 100% read-only (zero SimState mutation)').toBe(snapBefore);
    expect(wglWorld.strokePathCalls, 'WebGL flare-skitter breach telegraph emits 0 strokePath').toBe(0);
    expect(c2dWorld.strokePathCalls, 'Canvas2D flare-skitter breach telegraph emits 0 strokePath').toBe(0);
    expect(wglWorld.nonFiniteArgs).toBe(0);
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(wglWorld.fillTriangleCalls, 'WebGL imminent skitter emits countdown telegraph triangles beyond base beetle').toBeGreaterThan(farWglTris + 20);
    expect(c2dWorld.fillPolys.length, 'Canvas2D imminent skitter emits countdown telegraph polys beyond base beetle').toBeGreaterThan(farC2dPolys + 10);

    // Every Canvas2D vertex stays strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]
    for (const poly of c2dWorld.fillPolys) {
      for (const [vx, vy] of poly.points) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    // Flash-OFF color/alpha invariance across timestamps (stride shifts cx only) & exact NaN fail-closed parity
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.visualTimeMs = 100;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterImminent, skitterImminent.x, skitterImminent.y, 1, 'elite');
    const offPolysAt100 = JSON.stringify(c2dWorld.fillPolys);
    const offStylesAt100 = c2dWorld.fillPolys.map((p) => [p.color, Math.round(p.alpha * 1e6)]);

    s.visualTimeMs = 735;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterImminent, skitterImminent.x, skitterImminent.y, 1, 'elite');
    const offStylesAt735 = c2dWorld.fillPolys.map((p) => [p.color, Math.round(p.alpha * 1e6)]);
    expect(offStylesAt735, 'M2-3 Flash-OFF colors & alphas are strictly time-invariant').toEqual(offStylesAt100);

    s.visualTimeMs = 100;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN };
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterImminent, skitterImminent.x, skitterImminent.y, 1, 'elite');
    expect(JSON.stringify(c2dWorld.fillPolys), 'M2-3 NaN flashIntensity fails closed to Flash-OFF').toBe(offPolysAt100);

    // [Audit R10 P2-2] Real scene-level wall-edge clipping, custom defenseLineY, Boss HP bar (114) / Law badge (134) clearance, and renderWorld + hashSimState immutability
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    const skitterLeftWall = { ...skitterImminent, id: 9403, x: ROAD_LEFT + 2, y: 595 } as Asher;
    const skitterRightWall = { ...skitterImminent, id: 9404, x: ROAD_RIGHT - 2, y: 595 } as Asher;
    for (const wallSkitter of [skitterLeftWall, skitterRightWall]) {
      c2dWorld.clear();
      s.drawAsher(c2dWorld, wallSkitter, wallSkitter.x, wallSkitter.y, 1, 'elite');
      expect(c2dWorld.strokePathCalls).toBe(0);
      expect(c2dWorld.nonFiniteArgs).toBe(0);
      expect(c2dWorld.fillPolys.length).toBeGreaterThan(10);
      for (const poly of c2dWorld.fillPolys) {
        for (const [vx, vy] of poly.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }
    }

    // Custom defenseLineY=300 + Boss HP Bar (114) & Law Badge (134) clearance clip telegraph strictly inside [114/134, 300]
    const skitterTopHud = { ...skitterImminent, id: 9405, x: 270, y: 122 } as Asher;
    const sceneHud = s as unknown as {
      bossBarBoundsApplied: boolean;
      bossLawBadgeVisible: boolean;
    };
    for (const [barOn, badgeOn, expectedMinY] of [
      [true, false, 114],
      [true, true, 134],
    ] as const) {
      sceneHud.bossBarBoundsApplied = barOn;
      sceneHud.bossLawBadgeVisible = badgeOn;
      // Measure beetle-only poly count under the SAME Boss HUD clip when out of breach window (defY=820)
      mutableWorld.defenseLineY = DEFENSE_LINE_Y;
      c2dWorld.clear();
      s.drawAsher(c2dWorld, skitterTopHud, skitterTopHud.x, skitterTopHud.y, 1, 'elite');
      const baseSkitterPolyCount = c2dWorld.fillPolys.length;

      mutableWorld.defenseLineY = 300;
      c2dWorld.clear();
      s.drawAsher(c2dWorld, skitterTopHud, skitterTopHud.x, skitterTopHud.y, 1, 'elite');
      expect(c2dWorld.strokePathCalls).toBe(0);
      expect(c2dWorld.nonFiniteArgs).toBe(0);
      // Slice strictly the M2-3 countdown telegraph polys appended after drawFlareSkitterDetailOverlay
      const telePolys = c2dWorld.fillPolys.slice(baseSkitterPolyCount);
      expect(telePolys.length, `M2-3 telegraph emitted for HUD minY=${expectedMinY}`).toBeGreaterThan(0);
      for (const poly of telePolys) {
        for (const [, vy] of poly.points) {
          expect(vy, `M2-3 telegraph clears HUD minY=${expectedMinY}`).toBeGreaterThanOrEqual(expectedMinY - 1e-4);
          expect(vy, 'M2-3 telegraph clips <= custom defY=300').toBeLessThanOrEqual(300 + 1e-4);
        }
      }
    }
    sceneHud.bossBarBoundsApplied = false;
    sceneHud.bossLawBadgeVisible = false;
    mutableWorld.defenseLineY = DEFENSE_LINE_Y;

    // [Merge Audit P2 #5] Zero dead-zone gap when flare-skitter sim y=599 (< 600) renders at interpolated cy=600.5 (>= 600):
    // since 35U pounce arc is gated on isFlareSkitterPounceActive(asher) (false at y=599), M2-3 MUST still render!
    mutableWorld.defenseLineY = DEFENSE_LINE_Y;
    const skitterThresholdRef = { ...skitterFar, id: 9408, y: 300 } as Asher;
    const skitterCrossBorder = { ...skitterFar, id: 9409, y: 599 } as Asher;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterThresholdRef, 270, 600.5, 1, 'elite');
    const borderBasePolys = c2dWorld.fillPolys.length;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterCrossBorder, 270, 600.5, 1, 'elite');
    expect(
      c2dWorld.fillPolys.length,
      'Merge Audit P2 #5: flare-skitter at sim y=599 rendered at cy=600.5 must NOT hit telegraph dead-zone',
    ).toBeGreaterThan(borderBasePolys + 8);

    // Full renderWorld(1) with live flare-skitter leaves hashSimState(s.sim) bit-identical
    s.sim.phase = 'combat';
    s.sim.ashers = [skitterImminent];
    s.renderInterp.snap(s.sim);
    s.worldGfx = c2dWorld;
    const hashBefore = hashSimState(s.sim);
    c2dWorld.clear();
    s.renderWorld(1);
    expect(hashSimState(s.sim), 'M2-3 renderWorld(1) never mutates SimState').toBe(hashBefore);
    expect(c2dWorld.nonFiniteArgs).toBe(0);

    s.events.emit('shutdown');
  });

  it('9. [Audit R12 P1-1, P2-2 & P2-3] wires Law-2 speed mult into M2-3 scene telegraph, renders Canvas2D rings & blastBands cleanly inside highway bounds, and preserves clamp(+Infinity) === max', () => {
    const { s, c2dWorld, c2dFx } = createHarness();
    const sAny = s as unknown as {
      sim: {
        phase: string;
        ashers: Asher[];
        world: { defenseLineY: number; roadLeft: number; roadRight: number };
      };
      blastBands: Array<{
        active: boolean;
        leftX: number;
        rightX: number;
        startY: number;
        endY: number;
        elapsedMs: number;
        lifeMs: number;
      }>;
      impactRings: Array<{
        active: boolean;
        x: number;
        y: number;
        startRadius: number;
        endRadius: number;
        color: number;
        alpha: number;
        bright: boolean;
        elapsedMs: number;
        lifeMs: number;
      }>;
    };

    // 1. P1-1 scene wiring: real Ashencrown Form 2 Law-2 swarm_tempo_surge (1.15x -> window=283.36px)
    //    activates M2-3 telegraph at dist=270px (outside normal 246.4px window!)
    const skitterFar: Asher = {
      id: 9501,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      name: '燃爆疾虫',
      x: 270,
      y: DEFENSE_LINE_Y - 270,
      vx: 0,
      vy: 112,
      speed: 112,
      radius: 12,
      hp: 26,
      maxHp: 26,
      armor: 0,
      shield: 0,
      maxShield: 0,
      hardness: 0.1,
      contactDamage: 12,
      reward: 11,
      isBoss: false,
      formIndex: 1,
      hitFlashMs: 0,
      selfDestructOnAttack: true,
    };
    const law2Boss: Asher = {
      id: 9502,
      kind: 'tidebringer-ashencrown',
      archetype: 'warden',
      name: '终烬执潮者',
      x: 270,
      y: 220,
      vx: 0,
      vy: 0,
      speed: 24,
      radius: 32,
      hp: 500,
      maxHp: 1000,
      armor: 20,
      shield: 0,
      maxShield: 0,
      hardness: 0.9,
      contactDamage: 40,
      reward: 200,
      isBoss: true,
      formIndex: 2,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-ashencrown',
    };

    sAny.sim.phase = 'combat';
    sAny.sim.ashers = [skitterFar];
    s.renderInterp.snap(s.sim);
    s.worldGfx = c2dWorld;
    s.fxGfx = c2dFx;
    c2dWorld.clear();
    s.renderWorld(1);
    const baseDrawCount = c2dWorld.fillPolys.length;

    sAny.sim.ashers = [law2Boss, skitterFar];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterFar, skitterFar.x, skitterFar.y, 1, 'standard');
    const law2SkitterPolys = c2dWorld.fillPolys.length;

    sAny.sim.ashers = [skitterFar];
    s.renderWorld(1);
    c2dWorld.clear();
    s.drawAsher(c2dWorld, skitterFar, skitterFar.x, skitterFar.y, 1, 'standard');
    const normalSkitterPolys = c2dWorld.fillPolys.length;

    expect(baseDrawCount).toBeGreaterThan(0);
    expect(
      law2SkitterPolys,
      'R12 P1-1: real Ashencrown Law-2 1.15x surge emits M2-3 countdown telegraph at dist=270px beyond normal beetle',
    ).toBeGreaterThan(normalSkitterPolys + 8);

    // 2. P2-3a: blastBands emits 0 WebGL strokePath and clipped Canvas2D fillRects + clipped lineStyle cores in Flash-ON and Flash-OFF
    const wglBandFx = new RecordingWebGLGraphics();
    for (const [flashEnabled, flashIntensity] of [
      [true, 1],
      [false, 0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      sAny.sim.ashers = [];
      const band = sAny.blastBands[0]!;
      band.active = false;
      s.fxGfx = c2dFx;
      c2dFx.clear();
      s.renderWorld(1);
      const baseFillRects = c2dFx.fillRects.length;

      band.active = true;
      band.leftX = ROAD_LEFT;
      band.rightX = ROAD_RIGHT;
      band.startY = DEFENSE_LINE_Y;
      band.endY = 260;
      band.elapsedMs = 100;
      band.lifeMs = 340;
      c2dFx.clear();
      s.renderWorld(1);
      expect(
        c2dFx.fillRects.length - baseFillRects,
        `R12 P2-3a: blastBands Canvas2D emits clipped fillRects (flash=${flashEnabled})`,
      ).toBeGreaterThanOrEqual(3);
      expect(c2dFx.nonFiniteArgs).toBe(0);

      s.fxGfx = wglBandFx;
      wglBandFx.clear();
      s.renderWorld(1);
      band.active = false;
      expect(wglBandFx.strokePathCalls, `R12 P2-3a: blastBands WebGL strokePath === 0 (flash=${flashEnabled})`).toBe(0);
      expect(wglBandFx.nonFiniteArgs).toBe(0);
    }

    // 3. P2-3b: unclipped impactRing renders cleanly on WebGL (0 strokePath) and Canvas2D (0 nonFiniteArgs)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    const ring = sAny.impactRings[0]!;
    ring.active = true;
    ring.x = 270;
    ring.y = 420;
    ring.startRadius = 10;
    ring.endRadius = 40;
    ring.color = 0xf59e0b; // maps to 0xfbbf24 when flashVisible === true
    ring.alpha = 0.8;
    ring.bright = true;
    ring.elapsedMs = 50;
    ring.lifeMs = 200;
    s.fxGfx = wglBandFx;
    wglBandFx.clear();
    s.renderWorld(1);
    expect(wglBandFx.strokePathCalls, 'R12 P2-3b: WebGL impactRing emits 0 strokePath').toBe(0);
    expect(wglBandFx.fillTriangleCalls, 'R12 P2-3b: WebGL impactRing emits triangles').toBeGreaterThan(0);

    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    expect(c2dFx.nonFiniteArgs).toBe(0);
    const activeRingStrokeCount = c2dFx.strokes.filter((st) => st.color === 0xfbbf24).length;
    expect(activeRingStrokeCount, 'R12 P2-3b: Canvas2D unclipped impactRing emits ring stroke').toBeGreaterThanOrEqual(1);

    // 4. P2-2: clamp(+Infinity, 0, 1) === 1 (saturates progress, never wraps back to 0 peak alpha)
    ring.elapsedMs = Number.MAX_VALUE;
    ring.lifeMs = Number.MIN_VALUE;
    c2dFx.clear();
    s.renderWorld(1);
    ring.active = false;
    const expiredRingStrokes = c2dFx.strokes.filter((st) => st.color === 0xfbbf24).length;
    expect(
      expiredRingStrokes,
      'R12 P2-2: +Infinity ring progress clamps to 1 (fade=0, not drawn) instead of wrapping to 0',
    ).toBe(0);

    s.events.emit('shutdown');
  });

  it('10. [Audit R13 P2] Canvas2D Boss dorsal crown spikes use exact fillClippedTriangleCanvas2D (no clamped-vertex distortion) and emit 0 strokePath with WebGL parity', () => {
    const { s, c2dWorld } = createHarness();
    // Both generic Warden Boss (!isIronspine) and Ironspine Form 1 route through the dorsal crown spike branch.
    // With radius=28.5 (rVis = computeBossVisualRadius(28.5) ≈ 49), placing cx at x=69.5 puts left spike s=-1
    // right across ROAD_LEFT=50 (x0 < 50, x1 ≈ 48.9 < 50, x2 ≈ 56.2 > 50).
    // Legacy per-vertex clamp produced a vertical fake edge at x=50 reaching y1 AND called g.strokePath() 3 times!
    const edgeWarden: Asher = {
      id: 9601,
      kind: 'tide-warden',
      archetype: 'warden',
      name: '灰潮守望者',
      x: 69.5,
      y: 260,
      vx: 0,
      vy: 0,
      speed: 24,
      radius: 28.5,
      hp: 800,
      maxHp: 1000,
      armor: 20,
      shield: 0,
      maxShield: 0,
      hardness: 0.9,
      contactDamage: 40,
      reward: 200,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
    };
    const edgeIronspine: Asher = {
      ...edgeWarden,
      id: 9602,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      tidebringerId: 'tidebringer-ironspine',
    };

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.visualTimeMs = 0;

    const wglWorld = new RecordingWebGLGraphics();
    for (const boss of [edgeWarden, edgeIronspine]) {
      wglWorld.clear();
      s.drawAsher(wglWorld, boss, boss.x, boss.y, 1, 'elite');
      expect(wglWorld.strokePathCalls, `R13 P2: ${boss.kind} wall-edge WebGL emits 0 strokePath`).toBe(0);
      expect(wglWorld.nonFiniteArgs).toBe(0);

      c2dWorld.clear();
      s.drawAsher(c2dWorld, boss, boss.x, boss.y, 1, 'elite');
      // [da1e88e7] Clipped wall-straddling spikes emit 0 strokePath; unclipped interior armor plates may use strokePath strictly inside highway bounds
      expect(c2dWorld.strokePathCalls, `R13 P2: ${boss.kind} wall-edge Canvas2D strokePath bounded`).toBeLessThanOrEqual(2);
      for (const st of c2dWorld.strokes) {
        for (const [vx, vy] of st.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }
      expect(c2dWorld.nonFiniteArgs).toBe(0);

      // Crown spikes: 0x1e293b (Ironspine Form 1) / 0x3f0c0c (generic Warden Form 1)
      const crownFillHex = boss.kind === 'tidebringer-ironspine' ? 0x1e293b : 0x3f0c0c;
      const crownPolys = c2dWorld.fillPolys.filter((p) => p.color === crownFillHex);
      expect(crownPolys.length, `R13 P2: ${boss.kind} draws visible crown polys`).toBeGreaterThanOrEqual(2);
      // Find true unclipped tip Y from the center/right crown spikes (strictly inside road, x > 60)
      let unclippedTipY = Number.POSITIVE_INFINITY;
      for (const poly of crownPolys) {
        for (const [vx, vy] of poly.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          if (vx > ROAD_LEFT + 5 && vy < unclippedTipY) {
            unclippedTipY = vy;
          }
        }
      }
      // Verify the straddling left spike clipped at x=ROAD_LEFT does NOT have a distorted vertex flattened up to unclippedTipY
      const hasFakeClampedTipAtWall = crownPolys.some((p) =>
        p.points.some(([vx, vy]) => Math.abs(vx - ROAD_LEFT) < 0.05 && Math.abs(vy - unclippedTipY) < 0.5),
      );
      expect(hasFakeClampedTipAtWall, `R13 P2: ${boss.kind} has no distorted clamped tip at x=ROAD_LEFT`).toBe(false);
    }

    s.events.emit('shutdown');
  });

  it('11. [Audit R14-3b P2] mid-road Boss (tide-warden & Ironspine) keeps WebGL at 0 strokePath and Canvas2D geometry strictly clipped inside highway', () => {
    const { s, c2dWorld } = createHarness();
    const midWarden: Asher = {
      id: 9701,
      kind: 'tide-warden',
      archetype: 'warden',
      name: '灰潮守望者',
      x: 270,
      y: 260,
      vx: 0,
      vy: 0,
      speed: 24,
      radius: 28.5,
      hp: 800,
      maxHp: 1000,
      armor: 20,
      shield: 0,
      maxShield: 0,
      hardness: 0.9,
      contactDamage: 40,
      reward: 200,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
    };
    const midIronspine: Asher = {
      ...midWarden,
      id: 9702,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 3,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 45,
    };

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.visualTimeMs = 120;

    const wglMidWorld = new RecordingWebGLGraphics();
    for (const boss of [midWarden, midIronspine]) {
      wglMidWorld.clear();
      s.drawAsher(wglMidWorld, boss, boss.x, boss.y, 1, 'elite');
      expect(
        wglMidWorld.strokePathCalls,
        `R14-3b: mid-road WebGL ${boss.kind} must emit 0 strokePath calls`,
      ).toBe(0);
      expect(wglMidWorld.nonFiniteArgs).toBe(0);

      c2dWorld.clear();
      s.drawAsher(c2dWorld, boss, boss.x, boss.y, 1, 'elite');
      expect(c2dWorld.nonFiniteArgs).toBe(0);
      expect(
        c2dWorld.fillPolys.length + c2dWorld.strokes.length,
        `R14-3b: mid-road Canvas2D ${boss.kind} emits full hull/brackets/crown geometry inside highway`,
      ).toBeGreaterThanOrEqual(16);
      for (const poly of c2dWorld.fillPolys) {
        for (const [vx, vy] of poly.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }
      for (const st of c2dWorld.strokes) {
        for (const [vx, vy] of st.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('12. [Audit R15-1 & R15-5] sanitizes updateVisualEffects dtMs (protecting all 11 scene WCAG cooldowns, NaN deadlock, and overheat steam cap) and guards drawTurret visualTimeMs against NaN/Infinity', () => {
    const { s, c2dWorld, c2dFx } = createHarness();
    const sAny = s as unknown as {
      sim: { phase: string; turret: { overheated: boolean; x: number; y: number } };
      breachFlashCooldownMs: number;
      redlineEnterCooldownMs: number;
      muzzleFlashBrightCooldownMs: number;
      arcChainBrightCooldownMs: number;
      bankshotBrightCooldownMs: number;
      overkillBrightCooldownMs: number;
      emberBurstBrightCooldownMs: number;
      fuelAirBrightCooldownMs: number;
      hitImpactRingBrightCooldownMs: number;
      chainSweepBrightCooldownMs: number;
      aegisDischargeBrightCooldownMs: number;
      overheatMisfireCooldownMs: number;
      heavyFireShakeCooldownMs: number;
      overheatSteamTimerMs: number;
      particles: Array<{ active: boolean; kind: string }>;
      emitOverheatSteam(): void;
      updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
      drawTurret(g: unknown, fx: unknown, angle: number, recoil: number): void;
    };

    const cdKeys = [
      'breachFlashCooldownMs',
      'redlineEnterCooldownMs',
      'muzzleFlashBrightCooldownMs',
      'arcChainBrightCooldownMs',
      'bankshotBrightCooldownMs',
      'overkillBrightCooldownMs',
      'emberBurstBrightCooldownMs',
      'fuelAirBrightCooldownMs',
      'hitImpactRingBrightCooldownMs',
      'chainSweepBrightCooldownMs',
      'aegisDischargeBrightCooldownMs',
    ] as const;

    const armAll = () => {
      for (const k of cdKeys) {
        sAny[k] = 340;
      }
      sAny.overheatMisfireCooldownMs = 240;
      sAny.heavyFireShakeCooldownMs = 220;
    };

    // 1. R15-1a: rawDtMs & effDtMs = 1e308 / MAX_VALUE / NaN / -500 must NOT wipe, NaN-lock, or inflate any cooldown
    sAny.sim.phase = 'combat';
    sAny.sim.turret.overheated = true;
    for (const badDt of [1e6 + 1, 1e308, Number.MAX_VALUE, Number.NaN, -500]) {
      armAll();
      sAny.updateVisualEffects(badDt, 0, 0);
      for (const k of cdKeys) {
        expect(sAny[k], `R15-1: ${k} preserved on rawDtMs=${badDt}`).toBe(340);
      }
      sAny.updateVisualEffects(0, badDt, 0);
      expect(sAny.overheatMisfireCooldownMs, `R15-1: overheatMisfireCooldownMs preserved on effDtMs=${badDt}`).toBe(240);
      expect(sAny.heavyFireShakeCooldownMs, `R15-1: heavyFireShakeCooldownMs preserved on effDtMs=${badDt}`).toBe(220);
    }

    // 2. R15-1b: overheat steam loop caps emissions per frame (<= 4 bursts) even on huge valid effDtMs,
    //    and returns immediately with 0 bursts on corrupted effDtMs = 1e308 / Infinity (no P0 infinite loop hang!)
    sAny.sim.phase = 'combat';
    sAny.sim.turret.overheated = true;
    const steamSpy = vi.spyOn(sAny, 'emitOverheatSteam');
    sAny.overheatSteamTimerMs = 0;
    sAny.updateVisualEffects(16, 1e308, 0);
    sAny.updateVisualEffects(16, Number.POSITIVE_INFINITY, 0);
    expect(steamSpy, 'R15-1: corrupted effDtMs=1e308/Infinity emits 0 steam bursts without hanging').toHaveBeenCalledTimes(0);

    sAny.updateVisualEffects(16, 10_000, 0);
    expect(steamSpy, 'R15-1: valid large effDtMs caps overheat steam loop to 4 bursts/frame').toHaveBeenCalledTimes(4);
    steamSpy.mockRestore();

    // 3. R15-5: drawTurret with overheated=true & visualTimeMs = NaN / Infinity / 1e308 must emit 0 nonFiniteArgs
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    for (const badTime of [Number.NaN, Number.POSITIVE_INFINITY, 1e308]) {
      s.visualTimeMs = badTime;
      c2dWorld.clear();
      c2dFx.clear();
      sAny.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
      expect(c2dWorld.nonFiniteArgs, `R15-5: worldGfx nonFiniteArgs=0 at visualTimeMs=${badTime}`).toBe(0);
      expect(c2dFx.nonFiniteArgs, `R15-5: fxGfx nonFiniteArgs=0 at visualTimeMs=${badTime}`).toBe(0);
    }

    s.events.emit('shutdown');
  });

  it('13. [Audit R16-1] Canvas2D renderWorld renders all 5 non-rapid_stream delivery projectiles without TypeError: g.fillTriangle is not a function and with 0 strokePath', () => {
    const { s, c2dFx } = createHarness();
    const sAny = s as unknown as {
      sim: {
        phase: string;
        projectiles: Array<Record<string, unknown>>;
      };
      fxGfx: unknown;
      renderInterp: { snap(sim: unknown): void };
      renderWorld(alpha: number): void;
    };

    sAny.sim.phase = 'combat';
    sAny.fxGfx = c2dFx;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // Baseline strokePathCalls on fxGfx with empty projectiles (aim reticle ticks only)
    sAny.sim.projectiles = [];
    sAny.renderInterp.snap(sAny.sim);
    c2dFx.clear();
    sAny.renderWorld(1);
    const baseStrokes = c2dFx.strokePathCalls;
    const basePolys = c2dFx.fillPolys.length;

    const deliveries = [
      'pierce_slug',
      'delayed_mortar',
      'breach_scatter',
      'escalating_lance',
      'returning_blade',
    ] as const;

    for (let idx = 0; idx < deliveries.length; idx += 1) {
      const delivery = deliveries[idx]!;
      sAny.sim.projectiles = [
        {
          id: 9800 + idx,
          x: 270,
          y: 440,
          vx: 0,
          vy: -900,
          radius: 6,
          damage: 50,
          pierceLeft: 2,
          piercedCount: 0,
          bouncedCount: 0,
          delivery,
          weaponId: delivery,
          isCrit: false,
          inRedline: false,
          targetX: 270,
          targetY: 320,
          blastRadius: 68,
          fuseTicks: 30,
          fuseRemainingTicks: 15,
          bladePhase: 'outbound',
          hitIds: [],
        },
      ];
      sAny.renderInterp.snap(sAny.sim);
      c2dFx.clear();
      expect(
        () => sAny.renderWorld(1),
        `R16-1: Canvas2D renderWorld must not throw for delivery=${delivery}`,
      ).not.toThrow();
      expect(
        c2dFx.strokePathCalls - baseStrokes,
        `R16-1: Canvas2D ${delivery} contributes 0 strokePath`,
      ).toBe(0);
      expect(c2dFx.nonFiniteArgs, `R16-1: Canvas2D ${delivery} emits 0 nonFiniteArgs`).toBe(0);
      expect(
        c2dFx.fillPolys.length - basePolys,
        `R16-1: Canvas2D ${delivery} renders visible filled polygons`,
      ).toBeGreaterThan(0);
    }

    s.events.emit('shutdown');
  });
});
