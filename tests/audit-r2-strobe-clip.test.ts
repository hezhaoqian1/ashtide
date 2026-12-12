import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_FLASH_TEAL_HEX,
  AURA_COLLAPSE_LIFE_MS,
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
  DEFAULT_ACCESSIBILITY,
  HORDE_BRIGHT_COOLDOWN_MS,
  HordeSpecialFxController,
  SHIELD_SHATTER_FLASH_EDGE_COLOR,
  SHIELD_SHATTER_LIFE_MS,
  SPLIT_POD_LIFE_MS,
  VOLATILE_DETONATE_LIFE_MS,
  type AccessibilitySettings,
  type AshlingVisualGraphicsLike,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & WCAG 2.1 SC 2.3.1 (ΔL < 0.09) Luminance Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = 0x25282f;
const MAX_THROTTLED_DELTA_L = 0.09;
const MIN_WCAG_CR = 3.0;

const ROAD_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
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

function contrastRatioOver(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const fg = blendFloat(unpackHex(fgHex), alpha, bg);
  const lFg = rgbLum(fg);
  const lBg = rgbLum(bg);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function deltaLumOver(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const fg = blendFloat(unpackHex(fgHex), alpha, bg);
  return Math.abs(rgbLum(fg) - rgbLum(bg));
}

// ---------------------------------------------------------------------------
// Recording WebGL & Canvas2D Graphics Mocks
// ---------------------------------------------------------------------------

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

interface RecordedPoly {
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedStroke {
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class RecordingWebGLGraphics implements GraphicsLike, AshlingVisualGraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public triangles: RecordedTriangle[] = [];
  public strokePathCalls = 0;

  public clear(): this {
    this.triangles.length = 0;
    this.strokePathCalls = 0;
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
  public fillRect(): this {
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
    this.strokePathCalls += 1;
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

/** Strict Canvas2D fallback mock (no fillTriangle method). */
class RecordingCanvas2DGraphics implements AshlingVisualGraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public fillPolys: RecordedPoly[] = [];
  public strokes: RecordedStroke[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  private curPoints: Array<readonly [number, number]> = [];

  public clear(): this {
    this.fillPolys.length = 0;
    this.strokes.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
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
  public fillRect(): this {
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public beginPath(): this {
    this.curPoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCalls += 1;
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

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock Harness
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

interface ChainSweepAccess {
  active: boolean;
  tier: 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright?: boolean;
  pointCount: number;
  xs: Float64Array;
  ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
}

interface SceneAuditAccess {
  sim: SimState;
  worldGfx: unknown;
  fxGfx: unknown;
  hudGfx: unknown;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  hordeSpecialFx: HordeSpecialFxController;
  ashlingShatterPool: AshlingShieldShatterPool;
  ashlingAuraCollapsePool: AshlingAuraCollapsePool;
  chainSweeps: ChainSweepAccess[];
  renderInterp: { snap: (sim: SimState) => void };
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha?: number) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createSceneHarness(): {
  readonly scene: AshtideScene;
  readonly s: SceneAuditAccess;
  readonly worldGfx: RecordingWebGLGraphics;
  readonly fxGfx: RecordingWebGLGraphics;
  readonly hudGfx: RecordingWebGLGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAuditAccess;
  const worldGfx = new RecordingWebGLGraphics();
  const fxGfx = new RecordingWebGLGraphics();
  const hudGfx = new RecordingWebGLGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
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
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

describe('Audit R2 Strobe & Canvas2D Clip Closure (R2-P1-1, R2-P1-3, Audit1-P1-3 / R2-P2-1)', () => {
  const flashOn100: AccessibilitySettings = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
  };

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

  // -------------------------------------------------------------------------
  // 1. [R2-P1-1] HordeSpecialFxController 340ms bright cooldown wall-clock ticking
  // -------------------------------------------------------------------------
  it('[R2-P1-1] drains HordeSpecialFxController 340ms bright cooldown by wall-clock even after pool empties at 280ms and during hitstop freeze (without double-deducting)', () => {
    const { s } = createSceneHarness();

    // 1A. Isolated fissure-husk splitter rupture: burst dies at 280ms (< 340ms cooldown),
    // leaving hordeSpecialFx.isActive() === false with 60ms remaining on splitBrightCdMs.
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerSplitterRupture(270, 320, 16, flashOn100, 3);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]?.bright).toBe(true);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

    // Advance 280ms (14 x 20ms) so the burst expires cleanly -> pool is now empty!
    for (let i = 0; i < 14; i += 1) {
      s.updateVisualEffects(20, 20, 0);
    }
    expect(SPLIT_POD_LIFE_MS).toBe(280);
    expect(s.hordeSpecialFx.isActive()).toBe(false);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

    // Wait 5000ms (250 x 20ms) while pool remains empty -> cooldown MUST NOT stay frozen!
    for (let i = 0; i < 250; i += 1) {
      s.updateVisualEffects(20, 20, 0);
    }
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(false);

    // Next isolated splitter rupture MUST recover full bright === true
    s.hordeSpecialFx.triggerSplitterRupture(270, 340, 16, flashOn100, 3);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]?.bright).toBe(true);

    // 1B. No double-deduction when active & effDtMs > 0:
    // Advancing 200ms (< 340ms) MUST keep cooldown armed (if double-ticked, 400ms >= 340ms would wrongly clear it!)
    for (let i = 0; i < 10; i += 1) {
      s.updateVisualEffects(20, 20, 0);
    }
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);
    s.hordeSpecialFx.triggerSplitterRupture(310, 340, 16, flashOn100, 3);
    const secondSplit = s.hordeSpecialFx.getActiveSplitsView().find((b) => b.x === 310);
    expect(secondSplit?.bright).toBe(false);

    // 1C. Hitstop freeze (rawDtMs > 0, effDtMs === 0): wall-clock 340ms MUST still drain cooldown!
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerVolatileDetonation(240, 360, 18, flashOn100, 10);
    expect(VOLATILE_DETONATE_LIFE_MS).toBe(320);
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]?.bright).toBe(true);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

    // Hold full hitstop freeze for 340ms (17 x 20ms with effDtMs === 0)
    for (let i = 0; i < 17; i += 1) {
      s.updateVisualEffects(20, 0, 20);
    }
    // Burst animation itself stayed frozen (progress === 0), while 340ms per-pool cooldown drained so next trigger is bright === true!
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]?.progress).toBe(0);

    // Next trigger after 340ms wall-clock hitstop MUST be bright === true
    s.hordeSpecialFx.triggerVolatileDetonation(300, 360, 18, flashOn100, 10);
    const postFreezeVol = s.hordeSpecialFx
      .getActiveVolatileDetonationsView()
      .find((b) => b.x === 300);
    expect(postFreezeVol?.bright).toBe(true);

    // After full 1000ms+eps wall-clock sliding window drains, hasActiveBrightCooldown() returns false
    for (let i = 0; i < 51; i += 1) {
      s.updateVisualEffects(20, 0, 20);
    }
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(false);

    // 1D. Direct unit contract: tickBrightCooldowns + update(..., tickCooldowns = false | default true)
    const ctrl = new HordeSpecialFxController();
    ctrl.triggerSpitterAttack(200, 180, 270, 820, flashOn100, 'acid');
    ctrl.triggerSplitterRupture(220, 300, 16, flashOn100, 3);
    ctrl.triggerVolatileDetonation(260, 320, 18, flashOn100, 10);
    ctrl.triggerEnrageIgnition(300, 340, 20, flashOn100);
    expect(ctrl.hasActiveBrightCooldown()).toBe(true);

    // update(..., false) advances bursts WITHOUT ticking bright cooldowns
    ctrl.update(HORDE_BRIGHT_COOLDOWN_MS, flashOn100, false);
    expect(ctrl.hasActiveBrightCooldown()).toBe(true);

    // tickBrightCooldowns ignores non-finite / non-positive dt and drains all 4 pools + 1000ms+eps sliding window on wall-clock dt
    ctrl.tickBrightCooldowns(Number.NaN);
    ctrl.tickBrightCooldowns(-100);
    ctrl.tickBrightCooldowns(0);
    expect(ctrl.hasActiveBrightCooldown()).toBe(true);
    ctrl.tickBrightCooldowns(1020);
    expect(ctrl.hasActiveBrightCooldown()).toBe(false);

    // Backward-compatible default update(dt, acc) still ticks cooldowns & 1000ms+eps sliding window
    ctrl.triggerSplitterRupture(250, 300, 16, flashOn100, 3);
    expect(ctrl.hasActiveBrightCooldown()).toBe(true);
    ctrl.update(1020, flashOn100);
    expect(ctrl.hasActiveBrightCooldown()).toBe(false);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 2. [R2-P1-3] AshlingShieldShatterPool & AshlingAuraCollapsePool 340ms gate + NaN guard
  // -------------------------------------------------------------------------
  it('[R2-P1-3] guards NaN/non-finite coords in triggerShieldShatter and enforces 340ms bright gate (ΔL < 0.09 throttled, WCAG >= 3.0 bright, wall-clock & hitstop drain) on both shatter & aura-collapse pools', () => {
    const gfx = new RecordingWebGLGraphics();

    // 2A. triggerShieldShatter NaN / Infinity guard (no (0, 0) ghost, no cooldown arm)
    const shatter = new AshlingShieldShatterPool();
    shatter.triggerShieldShatter(Number.NaN, 300, 20);
    shatter.triggerShieldShatter(270, Number.NaN, 20);
    shatter.triggerShieldShatter(Number.POSITIVE_INFINITY, 300, 20);
    shatter.triggerShieldShatter(270, Number.NEGATIVE_INFINITY, 20);
    expect(shatter.getActiveCount()).toBe(0);
    expect(shatter.isActive()).toBe(false);

    // 2B. AshlingShieldShatterPool: 1st trigger bright (WCAG >= 3.0), <340ms throttled (ΔL < 0.09), >=340ms re-armed
    shatter.triggerShieldShatter(270, 360, 20);
    expect(shatter.getActiveCount()).toBe(1);
    gfx.clear();
    shatter.draw(gfx, true, 1.0);
    const brightShatterHighlights = gfx.triangles.filter(
      (t) => t.color === SHIELD_SHATTER_FLASH_EDGE_COLOR,
    );
    expect(brightShatterHighlights.length).toBeGreaterThanOrEqual(32);
    for (const tri of brightShatterHighlights) {
      expect(contrastRatioOver(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        MIN_WCAG_CR,
      );
    }

    // Advance 310ms: slot #1 expired (>= 300ms life), cooldown STILL has 30ms left (< 340ms)!
    shatter.update(SHIELD_SHATTER_LIFE_MS + 10);
    expect(shatter.getActiveCount()).toBe(0);

    // Trigger #2 within 340ms cooldown -> MUST be throttled (!bright): unbacked soft ring + bevel rims <= 0.13 => ΔL < 0.09
    shatter.triggerShieldShatter(270, 360, 20);
    expect(shatter.getActiveCount()).toBe(1);
    for (const [fOn, fInt] of [
      [true, 1.0],
      [false, 0],
    ] as const) {
      gfx.clear();
      shatter.draw(gfx, fOn, fInt);
      expect(gfx.strokePathCalls).toBe(0);
      // Main unbacked throttled cue emits 32 ring tris + 8 bevel shard rim tris = 40 tris (zero 0x0d1015 backing)
      expect(gfx.triangles.length).toBeGreaterThanOrEqual(40);
      expect(gfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
      for (const tri of gfx.triangles) {
        expect(tri.alpha).toBeLessThanOrEqual(0.13 + 1e-6);
        for (const surf of ROAD_SURFACES) {
          const dl = deltaLumOver(tri.color, tri.alpha, surf.hex);
          expect(
            dl,
            `throttled shatter (flash=${fOn}) 0x${tri.color.toString(16)} @ ${tri.alpha.toFixed(4)} ΔL=${dl.toFixed(4)} < 0.09 over ${surf.label}`,
          ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        }
      }
    }

    // Advance remaining cooldown (>= 340ms total since trigger #1) and expire slot #2 -> trigger #3 restores bright!
    shatter.update(SHIELD_SHATTER_LIFE_MS + 10);
    expect(shatter.getActiveCount()).toBe(0);
    shatter.triggerShieldShatter(270, 360, 20);
    gfx.clear();
    shatter.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === SHIELD_SHATTER_FLASH_EDGE_COLOR)).toBe(true);
    for (const tri of gfx.triangles.filter((t) => t.color === SHIELD_SHATTER_FLASH_EDGE_COLOR)) {
      expect(contrastRatioOver(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        MIN_WCAG_CR,
      );
    }

    // reset() clears bright cooldown -> immediate next trigger is bright
    shatter.reset();
    shatter.triggerShieldShatter(270, 360, 20);
    gfx.clear();
    shatter.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === SHIELD_SHATTER_FLASH_EDGE_COLOR)).toBe(true);

    // 2C. AshlingAuraCollapsePool: 1st trigger bright (WCAG >= 3.0), <340ms throttled (ΔL < 0.09), >=340ms re-armed
    const collapse = new AshlingAuraCollapsePool();
    collapse.triggerAuraCollapse(270, 360, 101.25);
    expect(collapse.getActiveCount()).toBe(1);
    gfx.clear();
    collapse.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === 0x0d1015)).toBe(true);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(true);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_CREST_HEX)).toBe(true);
    for (const tri of gfx.triangles.filter((t) => t.color !== 0x0d1015)) {
      expect(contrastRatioOver(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        MIN_WCAG_CR,
      );
    }

    // Advance 300ms: slot #1 expired (>= 280ms life), cooldown STILL has 40ms left (< 340ms)!
    collapse.update(AURA_COLLAPSE_LIFE_MS + 20);
    expect(collapse.getActiveCount()).toBe(0);

    // Trigger #2 within 340ms cooldown -> MUST be throttled (!bright): unbacked <= 0.14 soft palette => ΔL < 0.09
    collapse.triggerAuraCollapse(270, 360, 101.25);
    expect(collapse.getActiveCount()).toBe(1);
    for (const [fOn, fInt] of [
      [true, 1.0],
      [false, 0],
    ] as const) {
      gfx.clear();
      collapse.draw(gfx, fOn, fInt);
      expect(gfx.strokePathCalls).toBe(0);
      expect(gfx.triangles.length).toBe(24);
      expect(gfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
      expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(false);
      expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_CREST_HEX)).toBe(false);
      for (const tri of gfx.triangles) {
        expect(tri.alpha).toBeLessThanOrEqual(0.14 + 1e-6);
        for (const surf of ROAD_SURFACES) {
          const dl = deltaLumOver(tri.color, tri.alpha, surf.hex);
          expect(
            dl,
            `throttled collapse (flash=${fOn}) 0x${tri.color.toString(16)} @ ${tri.alpha.toFixed(4)} ΔL=${dl.toFixed(4)} < 0.09 over ${surf.label}`,
          ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        }
      }
    }

    // Advance past 340ms & expire slot #2 -> trigger #3 restores bright!
    collapse.update(AURA_COLLAPSE_LIFE_MS + 20);
    expect(collapse.getActiveCount()).toBe(0);
    collapse.triggerAuraCollapse(270, 360, 101.25);
    gfx.clear();
    collapse.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(true);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_CREST_HEX)).toBe(true);

    // reset() clears bright cooldown -> immediate next trigger is bright
    collapse.reset();
    collapse.triggerAuraCollapse(270, 360, 101.25);
    gfx.clear();
    collapse.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(true);

    // 2D. AshtideScene wall-clock cooldown drain (pool-empty & hitstop) + no double-deduction
    const { s } = createSceneHarness();
    s.ashlingShatterPool.reset();
    s.ashlingAuraCollapsePool.reset();

    s.ashlingShatterPool.triggerShieldShatter(270, 360, 20);
    s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 360, 101.25);

    // Advance 200ms (< 340ms): MUST NOT double-deduct to 400ms!
    for (let i = 0; i < 10; i += 1) {
      s.updateVisualEffects(20, 20, 0);
    }
    // Wait another 100ms (total 300ms -> both slots expired, 40ms cooldown remaining)
    for (let i = 0; i < 5; i += 1) {
      s.updateVisualEffects(20, 20, 0);
    }
    expect(s.ashlingShatterPool.isActive()).toBe(false);
    expect(s.ashlingAuraCollapsePool.isActive()).toBe(false);

    // Trigger at 300ms -> MUST still be throttled (proving no double-deduction: unbacked <= 0.13/0.14!)
    s.ashlingShatterPool.triggerShieldShatter(270, 360, 20);
    s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 360, 101.25);
    gfx.clear();
    s.ashlingShatterPool.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
    expect(gfx.triangles.every((t) => t.alpha <= 0.13 + 1e-6)).toBe(true);
    gfx.clear();
    s.ashlingAuraCollapsePool.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(false);

    // Advance 300ms to expire both slots, then wait 1000ms while pools are EMPTY -> cooldown drains cleanly!
    for (let i = 0; i < 65; i += 1) {
      s.updateVisualEffects(20, 20, 0);
    }
    expect(s.ashlingShatterPool.isActive()).toBe(false);
    expect(s.ashlingAuraCollapsePool.isActive()).toBe(false);

    // Trigger again -> MUST be bright!
    s.ashlingShatterPool.triggerShieldShatter(270, 360, 20);
    s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 360, 101.25);
    gfx.clear();
    s.ashlingShatterPool.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === SHIELD_SHATTER_FLASH_EDGE_COLOR)).toBe(true);
    gfx.clear();
    s.ashlingAuraCollapsePool.draw(gfx, true, 1.0);
    expect(gfx.triangles.some((t) => t.color === ASH_WARDER_FLASH_TEAL_HEX)).toBe(true);

    // Hitstop freeze (effDtMs === 0, rawDtMs = 20 x 17 = 340ms) drains cooldown even while frozen
    for (let i = 0; i < 17; i += 1) {
      s.updateVisualEffects(20, 0, 20);
    }
    expect(s.ashlingShatterPool.hasActiveBrightCooldown()).toBe(false);
    expect(s.ashlingAuraCollapsePool.hasActiveBrightCooldown()).toBe(false);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 3. [Audit1-P1-3 / R2-P2-1] chainSweeps Canvas2D fallback clips to WORLD_HIGHWAY_CLIP_BOUNDS
  // -------------------------------------------------------------------------
  it('[Audit1-P1-3 / R2-P2-1] clips chainSweeps strictly inside WORLD_HIGHWAY_CLIP_BOUNDS [50,490]x[74,820] on Canvas2D (with throttled single-chord anti-strobe cap) and WebGL (0 strokePath)', () => {
    const { s } = createSceneHarness();
    const c2dFx = new RecordingCanvas2DGraphics();
    s.fxGfx = c2dFx;

    // Baseline render with 0 active chainSweeps (captures any non-sweep reticle strokes on Canvas2D)
    for (const sw of s.chainSweeps) sw.active = false;
    c2dFx.clear();
    s.renderWorld(1);
    const baselineStrokeCalls = c2dFx.strokePathCalls;
    const baselineFillPolys = c2dFx.fillPolys.length;

    // Activate 2 chainSweeps crossing y=74 (TOP_ENGAGE_Y), x=50 (ROAD_LEFT), x=490 (ROAD_RIGHT), y=820 (DEFENSE_LINE_Y)
    const sw0 = s.chainSweeps[0]!;
    sw0.active = true;
    sw0.tier = 'collapse';
    sw0.x = ROAD_LEFT + 8;
    sw0.y = TOP_ENGAGE_Y + 8;
    sw0.spanRadius = 70;
    sw0.ringAlpha = 0.96;
    sw0.bright = true;
    sw0.pointCount = 4;
    sw0.xs[0] = 10; // crosses ROAD_LEFT (50)
    sw0.ys[0] = 20; // crosses TOP_ENGAGE_Y (74)
    sw0.xs[1] = 95;
    sw0.ys[1] = 115;
    sw0.xs[2] = 18; // crosses ROAD_LEFT (50) again
    sw0.ys[2] = 260;
    sw0.xs[3] = 130;
    sw0.ys[3] = 310;
    sw0.elapsedMs = 0;
    sw0.lifeMs = 260;

    const sw1 = s.chainSweeps[1]!;
    sw1.active = true;
    sw1.tier = 'sweep';
    sw1.x = ROAD_RIGHT - 8;
    sw1.y = DEFENSE_LINE_Y - 8;
    sw1.spanRadius = 64;
    sw1.ringAlpha = 0.96;
    sw1.bright = true;
    sw1.pointCount = 3;
    sw1.xs[0] = 430;
    sw1.ys[0] = 780;
    sw1.xs[1] = 525; // crosses ROAD_RIGHT (490)
    sw1.ys[1] = 860; // crosses DEFENSE_LINE_Y (820)
    sw1.xs[2] = 320;
    sw1.ys[2] = 795;
    sw1.elapsedMs = 0;
    sw1.lifeMs = 240;

    // Test BOTH Flash-ON (outer 0xfbbf24 + inner core 0xfef3c7) and Flash-OFF (steady 0xb6c5d6)
    for (const acc of [
      flashOn100,
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 },
    ] as const) {
      s.accessibility = acc;
      c2dFx.clear();
      s.renderWorld(1);

      // Clipped ash-cloud polys + Liang-Barsky clipped fracture strokes MUST be emitted strictly inside [50,490]x[74,820]
      expect(c2dFx.fillPolys.length).toBeGreaterThan(baselineFillPolys);
      expect(c2dFx.strokePathCalls).toBeGreaterThan(baselineStrokeCalls);
      const sweepCloudPolys = c2dFx.fillPolys.filter((p) => p.color === 0x1f242d);
      expect(sweepCloudPolys.length).toBeGreaterThanOrEqual(2);
      expect(c2dFx.strokes.some((st) => st.color === 0x0d1015)).toBe(true);
      if (acc.flashEnabled) {
        expect(c2dFx.strokes.some((st) => st.color === 0xfbbf24)).toBe(true);
        expect(c2dFx.strokes.some((st) => st.color === 0xfef3c7)).toBe(true);
      } else {
        expect(c2dFx.strokes.some((st) => st.color === 0xb6c5d6)).toBe(true);
      }

      // Every vertex of every emitted sweep cloud polygon AND every clipped stroke MUST be strictly inside [50,490]x[74,820]
      for (const poly of sweepCloudPolys) {
        expect(poly.points.length).toBeGreaterThanOrEqual(3);
        for (const [vx, vy] of poly.points) {
          expect(Number.isFinite(vx)).toBe(true);
          expect(Number.isFinite(vy)).toBe(true);
          expect(vx, `Canvas2D sweep vx=${vx} >= ROAD_LEFT(${ROAD_LEFT})`).toBeGreaterThanOrEqual(
            ROAD_LEFT - 1e-6,
          );
          expect(vx, `Canvas2D sweep vx=${vx} <= ROAD_RIGHT(${ROAD_RIGHT})`).toBeLessThanOrEqual(
            ROAD_RIGHT + 1e-6,
          );
          expect(
            vy,
            `Canvas2D sweep vy=${vy} >= TOP_ENGAGE_Y(${TOP_ENGAGE_Y})`,
          ).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(
            vy,
            `Canvas2D sweep vy=${vy} <= DEFENSE_LINE_Y(${DEFENSE_LINE_Y})`,
          ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
      for (const st of c2dFx.strokes) {
        for (const [vx, vy] of st.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }
    }

    // Also verify WebGL path emits exact 0 strokePath calls for the exact same 2 bright boundary-crossing chainSweeps
    const wglFx = new RecordingWebGLGraphics();
    s.fxGfx = wglFx as unknown as typeof s.fxGfx;
    s.sim.phase = 'upgrade';
    s.accessibility = flashOn100;
    wglFx.clear();
    s.renderWorld(1);
    expect(wglFx.strokePathCalls).toBe(0);
    expect(wglFx.triangles.length).toBeGreaterThan(0);

    // [Merge Audit P2 #6] Throttled (!bright) 5-point chainSweep on Canvas2D MUST collapse to a single non-overlapping chord (2 points) with 0 dark-backing / 0 white-core strokes, matching WebGL anti-strobe cap
    sw1.active = false;
    sw0.active = true;
    sw0.bright = false;
    sw0.pointCount = 5;
    sw0.xs[0] = 120;
    sw0.ys[0] = 180;
    sw0.xs[1] = 200;
    sw0.ys[1] = 240;
    sw0.xs[2] = 150;
    sw0.ys[2] = 310;
    sw0.xs[3] = 260;
    sw0.ys[3] = 380;
    sw0.xs[4] = 220;
    sw0.ys[4] = 440;
    s.fxGfx = c2dFx;
    s.accessibility = flashOn100;
    c2dFx.clear();
    s.renderWorld(1);
    const throttledSweepStrokes = c2dFx.strokes.filter((st) => st.color === 0xb6c5d6 || st.color === 0xfbbf24);
    expect(throttledSweepStrokes.length, 'Merge Audit P2 #6: throttled Canvas2D chainSweep emits 1 chord stroke').toBe(1);
    expect(
      throttledSweepStrokes[0]!.points,
      'Merge Audit P2 #6: throttled Canvas2D chainSweep collapses 5-point polyline to exact [120,180]->[220,440] chord',
    ).toEqual([
      [120, 180],
      [220, 440],
    ]);
    expect(
      c2dFx.strokes.filter((st) => st.color === 0x0d1015 || st.color === 0xfef3c7).length,
      'Merge Audit P2 #6: throttled Canvas2D chainSweep emits 0 dark-backing & 0 white-core strokes',
    ).toBe(0);

    s.events.emit('shutdown');
  });
});
