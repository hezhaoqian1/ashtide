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
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class RecordingWebGLGraphics extends RecordingCanvas2DGraphics {
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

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

describe('[M2-2] Canvas2D Breach-Strip strokePath === 0 Parity & Telegraph Readability Hardening', () => {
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

  it('1. emits 0 breach-strip strokePath calls on Canvas2D (no fillTriangle) with exact WebGL fillRect parity, WCAG >= 5.0:1 over #bc8025 & #25282f, 8-tier monotonicity, and Flash-OFF invariance', () => {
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

          // 0 strokePath calls contributed by the defense-line breach cue on Canvas2D!
          expect(
            c2dFx.strokePathCalls - baselineStrokeCalls,
            `Canvas2D breach strip strokePath delta (ps=${peakScale}, sr=${stripRatio}, ${tier.label}) must be 0`,
          ).toBe(0);
          expect(c2dFx.nonFiniteArgs).toBe(0);

          // Exact WebGL parity: compare emitted breach fillRects against RecordingWebGLGraphics
          const webglFx = new RecordingWebGLGraphics();
          s.fxGfx = webglFx;
          s.renderWorld(1);
          const pickBreachRects = (rects: readonly RecordedRect[]) =>
            rects
              .filter(
                (r) =>
                  r.color === BREACH_GLOW_HEX ||
                  r.color === BREACH_BACK_HEX ||
                  r.color === BREACH_FLASH_CORE_HEX ||
                  r.color === BREACH_STEADY_CORE_HEX,
              )
              .map(({ x, y, w, h, color, alpha }) => ({ x, y, w, h, color, alpha }));
          expect(
            pickBreachRects(c2dFx.fillRects),
            `Canvas2D vs WebGL breach fillRect parity (ps=${peakScale}, sr=${stripRatio}, ${tier.label})`,
          ).toEqual(pickBreachRects(webglFx.fillRects));

          const backRect = c2dFx.fillRects.find(
            (r) =>
              r.color === BREACH_BACK_HEX &&
              Math.abs(r.h - 5) < 0.01 &&
              Math.abs(r.y - (DEFENSE_LINE_Y - 2.5)) < 0.01,
          );
          const coreRect = c2dFx.fillRects.find(
            (r) =>
              (r.color === BREACH_FLASH_CORE_HEX || r.color === BREACH_STEADY_CORE_HEX) &&
              Math.abs(r.h - 3) < 0.01 &&
              Math.abs(r.y - (DEFENSE_LINE_Y - 1.5)) < 0.01,
          );
          expect(backRect, `Canvas2D backRect @ ${tier.label}`).toBeDefined();
          expect(coreRect, `Canvas2D coreRect @ ${tier.label}`).toBeDefined();
          expect(backRect!.order).toBeLessThan(coreRect!.order);
          expect(backRect!.x).toBe(ROAD_LEFT);
          expect(backRect!.x + backRect!.w).toBe(ROAD_RIGHT);
          expect(coreRect!.x).toBe(ROAD_LEFT);
          expect(coreRect!.x + coreRect!.w).toBe(ROAD_RIGHT);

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

    // 1B. Total fxGfx.strokePathCalls === 0 when overlayActive (no reticle)
    s.sim.phase = 'upgrade';
    s.fxGfx = c2dFx;
    s.breachFlashMs = 190;
    s.breachFlashTotalMs = 190;
    s.breachFlashPeakScale = 1;
    for (const flashEnabled of [true, false] as const) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled,
        flashIntensity: flashEnabled ? 1 : 0,
      };
      c2dFx.clear();
      s.renderWorld(1);
      expect(c2dFx.strokePathCalls, `overlayActive Canvas2D fxGfx strokePath === 0 (flash=${flashEnabled})`).toBe(0);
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
      c2dFx.clear();
      s.renderWorld(1);
      return c2dFx.fillRects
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
    expect(clippedWide.length).toBe(3);
    expect(c2dFx.strokePathCalls).toBe(0);
    for (const r of clippedWide) {
      expect(r.x).toBe(ROAD_LEFT);
      expect(r.x + r.w).toBe(ROAD_RIGHT);
      expect(r.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
      expect(r.y + r.h).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y);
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

    // defenseLineY at TOP_ENGAGE_Y (74) clips top of glow & strips at >= 74 (never enters top HUD)
    mutableWorld.roadLeft = ROAD_LEFT;
    mutableWorld.roadRight = ROAD_RIGHT;
    mutableWorld.defenseLineY = TOP_ENGAGE_Y;
    c2dFx.clear();
    s.renderWorld(1);
    expect(getBreachRects().length).toBe(3);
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
        expect(c2dFx.strokePathCalls).toBe(0);
        for (const r of getBreachRects()) {
          expect(r.alpha).toBeGreaterThanOrEqual(0);
          expect(r.alpha).toBeLessThanOrEqual(1);
        }
      }
    }

    // 2B. Canvas2D Boss lunge_surge chevrons: 0 chevron strokePath & strict [50,490]x[74,820] clip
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

    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossNoTele, bossNoTele.x, bossNoTele.y, 1, 'elite');
    const baseBossStrokes = c2dWorld.strokePathCalls;

    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossAtWall, bossAtWall.x, bossAtWall.y, 1, 'elite');
    // Wall-hugging lunge_surge chevrons + clipped interrupt/progress arcs emit 0 extra strokePath calls
    expect(c2dWorld.strokePathCalls - baseBossStrokes).toBe(0);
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

    // 2B-2. Custom defenseLineY < 820 (e.g. 600) clips lunge_surge chevrons strictly <= 600; NaN defenseLineY fails closed (0 chevrons)
    const bossMid = makeBossAsher({
      x: 270,
      y: 470,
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
        expect(vy, 'lunge_surge chevron clips strictly <= custom defenseLineY=600').toBeLessThanOrEqual(600 + 1e-4);
      }
    }
    const polysAtValidDefY = c2dWorld.fillPolys.length;

    mutableWorld.defenseLineY = Number.NaN;
    c2dWorld.clear();
    s.drawAsher(c2dWorld, bossMid, bossMid.x, bossMid.y, 1, 'elite');
    expect(c2dWorld.nonFiniteArgs).toBe(0);
    expect(
      c2dWorld.fillPolys.length,
      'NaN defenseLineY fails closed and suppresses lunge_surge chevrons',
    ).toBeLessThan(polysAtValidDefY);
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
});
