import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  HORDE_FX_ASPHALT_HEX,
  HORDE_THROTTLED_PEAK_ALPHA,
  HordeSpecialFxController,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import { WORLD_HEIGHT, WORLD_WIDTH, type SimState } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Hoisted Minimal Phaser Mock for AshtideScene.drawHordeSpecialFx Verification
// ---------------------------------------------------------------------------

interface SceneRecordedTri {
  readonly order: number;
  readonly styleSeq: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const { MockSceneBase, SceneRecordingGraphics } = vi.hoisted(() => {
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
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class SceneRecordingGraphics {
    public curFillColor = 0;
    public curFillAlpha = 1;
    public styleSeq = 0;
    public seq = 0;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public triangles: SceneRecordedTri[] = [];

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.seq = 0;
      this.styleSeq = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.triangles.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.styleSeq += 1;
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { this.strokeRectCalls += 1; return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.triangles.push({
        order: this.seq++,
        styleSeq: this.styleSeq,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPath(): this { this.fillPathCalls += 1; return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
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
      graphics: () => new SceneRecordingGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, SceneRecordingGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type SceneRecordingGfx = InstanceType<typeof SceneRecordingGraphics>;

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  fxGfx: SceneRecordingGfx;
  hordeSpecialFx: HordeSpecialFxController;
  create: () => void;
  startNewRun: (seed?: number) => void;
  resetTransientWorldFxPools: () => void;
  drawHordeSpecialFx: (fx: unknown, flashVisible: boolean) => void;
  events: { emit: (event: string) => void };
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 86001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  scene.startNewRun(seed);
  scene.sim.phase = 'combat';
  scene.sim.ashers.length = 0;
  scene.armoryOpen = false;
  scene.resetTransientWorldFxPools();
  activeScenes.push(scene);
  return scene;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    try {
      s.events.emit('shutdown');
    } catch {
      // ignore teardown noise
    }
  }
});

// ---------------------------------------------------------------------------
// Shared Color, Luminance & Geometry Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const MAX_THROTTLED_DELTA_L = 0.09;

const DARK_CASING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const CHASSIS_OUTLINE_HEX = 0x181c24;
const MORTAR_CASING_HEX = 0x687382;
const DART_ALLOY_HEX = 0xb6c0ce;
const CHASSIS_TRIM_HEX = 0xd9cbb5;

function makeA11y(flashEnabled: boolean, flashIntensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled,
    flashIntensity,
  };
}

const FLASH_OFF = makeA11y(false, 0);
const FLASH_ON_100 = makeA11y(true, 1.0);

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

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildDoubleBulwarkSurface(
  label: string,
  baseHex: number,
  flashVisible: boolean,
  flashIntensity: number,
): AuditSurface {
  const tone = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    flashVisible,
    flashIntensity,
    185.185,
  );
  const fill = unpackHex(tone.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < 2; i += 1) {
    f = blendFloat(fill, tone.fillAlpha, f);
    b8 = blend8Bit(fill, tone.fillAlpha, b8);
  }
  return { label, f, b8 };
}

function buildAuditSurfaces(): readonly AuditSurface[] {
  const bases: readonly (readonly [string, number])[] = [
    ['#181c23', 0x181c23],
    ['#25282f', HORDE_FX_ASPHALT_HEX],
    ['#2f343e', 0x2f343e],
    ['#333845', 0x333845],
    ['#4e5460', 0x4e5460],
    ['#bc8025', 0xbc8025],
  ];
  return [
    ...bases.map(([label, hex]) => ({ label, f: unpackHex(hex), b8: unpackHex(hex) })),
    buildDoubleBulwarkSurface('2xBulwarkSteady#333845', 0x333845, false, 0),
    buildDoubleBulwarkSurface('2xBulwarkPeak#333845', 0x333845, true, 1),
    buildDoubleBulwarkSurface('2xBulwarkSteady#4e5460', 0x4e5460, false, 0),
    buildDoubleBulwarkSurface('2xBulwarkPeak#4e5460', 0x4e5460, true, 1),
  ];
}

interface LayerSpec {
  readonly color: number;
  readonly alpha: number;
}

function assertStackedDeltaL(
  label: string,
  layers: readonly LayerSpec[],
  surfaces: readonly AuditSurface[],
): void {
  for (const surf of surfaces) {
    let curF = surf.f;
    let cur8 = surf.b8;
    for (const layer of layers) {
      if (layer.alpha <= 0) {
        continue;
      }
      const fg = unpackHex(layer.color);
      curF = blendFloat(fg, layer.alpha, curF);
      cur8 = blend8Bit(fg, layer.alpha, cur8);
    }
    const dF = Math.abs(rgbLum(curF) - rgbLum(surf.f));
    const d8 = Math.abs(rgbLum(cur8) - rgbLum(surf.b8));
    expect(
      dF,
      `${label} stacked float |ΔL|=${dF.toFixed(4)} over ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      d8,
      `${label} stacked 8-bit |ΔL|=${d8.toFixed(4)} over ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
  }
}

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class ProjectileGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  fillRectCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(): this {
    this.fillRectCalls += 1;
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  assertClean(label: string): void {
    expect(this.strokePathCalls, `${label}: zero strokePath`).toBe(0);
    expect(this.fillRectCalls, `${label}: zero fillRect`).toBe(0);
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: finite triangle data`).toBe(true);
      }
    }
  }
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-7 || d2 < -1e-7 || d3 < -1e-7;
  const hasPos = d1 > 1e-7 || d2 > 1e-7 || d3 > 1e-7;
  return !(hasNeg && hasPos);
}

function minInwardEdgeDistance(tri: RecordedTri, px: number, py: number): number {
  const verts: readonly (readonly [number, number])[] = [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ];
  const area2 =
    (verts[1]![0] - verts[0]![0]) * (verts[2]![1] - verts[0]![1]) -
    (verts[1]![1] - verts[0]![1]) * (verts[2]![0] - verts[0]![0]);
  const sign = area2 >= 0 ? 1 : -1;
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % 3]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * sign;
    minDist = Math.min(minDist, cross / len);
  }
  return minDist;
}

// ===========================================================================
// 1. [R86-F3 · P1] Volatile !bright Single-Ring Suppression & Unified Scene 1/K Amortization
// ===========================================================================

describe('[R86-F3 · P1] Volatile !bright secondary heatAlpha suppression & unified AshtideScene drawHordeSpecialFx 1/K amortization', () => {
  const surfaces = buildAuditSurfaces();

  it('1A. preserves exact bright===true volatile heatAlpha (0.63 OFF / 0.94 ON) while suppressing !bright heatAlpha to 0 immediately, across update(), and across syncAccessibility() without controller double-amortization', () => {
    // Bright volatile detonation keeps full secondary heatAlpha (0.63 OFF / 0.94 ON)
    const fxOff = new HordeSpecialFxController();
    const fxOn = new HordeSpecialFxController();
    fxOff.triggerVolatileDetonation(260, 380, 16, FLASH_OFF, 14);
    fxOn.triggerVolatileDetonation(260, 380, 16, FLASH_ON_100, 14);
    const brightOff = fxOff.getActiveVolatileDetonationsView()[0]!;
    const brightOn = fxOn.getActiveVolatileDetonationsView()[0]!;
    expect(brightOff.bright).toBe(true);
    expect(brightOff.hasHeatSpike).toBe(true);
    expect(brightOff.heatAlpha).toBeCloseTo(0.63, 9);
    expect(brightOn.bright).toBe(true);
    expect(brightOn.hasHeatSpike).toBe(true);
    expect(brightOn.heatAlpha).toBeCloseTo(0.94, 9);

    // Throttled (!bright) volatile detonations with hasHeatSpike === true MUST emit heatAlpha === 0
    // while keeping per-slot alpha at HORDE_THROTTLED_PEAK_ALPHA (0.14; unified 1/K lives in drawHordeSpecialFx).
    for (const count of [1, 2, 3, 5, 10] as const) {
      for (const a11y of [FLASH_OFF, FLASH_ON_100] as const) {
        const fx = new HordeSpecialFxController();
        fx.notifyExternalBrightBurst();

        for (let i = 0; i < count; i += 1) {
          fx.triggerVolatileDetonation(270, 380, 16, a11y, 14);
        }

        const throttled = fx.getActiveVolatileDetonationsView().filter((v) => !v.bright);
        expect(throttled).toHaveLength(count);
        for (const v of throttled) {
          expect(v.hasHeatSpike).toBe(true);
          expect(v.ringColor).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
          expect(v.coreAlpha).toBe(0);
          expect(v.alpha, `volatile(K=${count}) controller alpha stays 0.14 (no 1/K^2 double-amortization)`).toBeCloseTo(
            HORDE_THROTTLED_PEAK_ALPHA,
            9,
          );
          expect(v.heatAlpha, `volatile(K=${count}) !bright secondary heatAlpha MUST be 0`).toBe(0);
        }

        // Survives update() and syncAccessibility() with heatAlpha strictly 0
        fx.update(40, a11y);
        for (const v of throttled) {
          expect(v.heatAlpha, `volatile(K=${count}) post-update heatAlpha MUST stay 0`).toBe(0);
          expect(v.alpha).toBeGreaterThan(0);
          expect(v.alpha).toBeLessThan(HORDE_THROTTLED_PEAK_ALPHA);
        }

        fx.syncAccessibility(a11y === FLASH_ON_100 ? FLASH_OFF : FLASH_ON_100);
        for (const v of throttled) {
          expect(v.heatAlpha, `volatile(K=${count}) post-syncAccessibility heatAlpha MUST stay 0`).toBe(0);
        }
      }
    }
  });

  it('1B. AshtideScene.drawHordeSpecialFx renders K = 1, 2, 3, 5, 10 concurrent !bright volatiles (hasHeatSpike===true) as single outer ring per slot scaled by 1/K (zero heat ring, zero dark backing) with stacked |ΔL| < 0.09 across all surfaces', () => {
    const s = createTestScene(86102);

    for (const count of [1, 2, 3, 5, 10] as const) {
      for (const tier of [
        { label: '0%', a11y: FLASH_OFF },
        { label: '100%', a11y: FLASH_ON_100 },
      ] as const) {
        s.accessibility = tier.a11y;
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.notifyExternalBrightBurst();

        for (let i = 0; i < count; i += 1) {
          s.hordeSpecialFx.triggerVolatileDetonation(270, 380, 16, tier.a11y, 14);
        }

        const active = s.hordeSpecialFx.getActiveVolatileDetonationsView();
        expect(active).toHaveLength(count);
        for (const v of active) {
          expect(v.bright).toBe(false);
          expect(v.hasHeatSpike).toBe(true);
          expect(v.heatAlpha).toBe(0);
        }

        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, tier.a11y.flashEnabled);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokeRectCalls).toBe(0);
        expect(s.fxGfx.fillPathCalls).toBe(0);

        // Exactly 1 outer 16-segment ring (32 tris) per !bright volatile slot: zero dark backing, zero heat ring, zero shards
        expect(
          s.fxGfx.triangles.some((t) => t.color === DARK_CASING_HEX),
          `volatile(K=${count}, ${tier.label}): zero dark backing`,
        ).toBe(false);
        expect(
          s.fxGfx.triangles.length,
          `volatile(K=${count}, ${tier.label}): exact single 16-seg outer ring per slot (${count * 32} tris)`,
        ).toBe(count * 32);

        const expectedRenderedAlpha = HORDE_THROTTLED_PEAK_ALPHA / count;
        for (const tri of s.fxGfx.triangles) {
          expect(tri.color).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
          expect(
            tri.alpha,
            `volatile(K=${count}, ${tier.label}): single 1/${count} amortization (no 1/K^2)`,
          ).toBeCloseTo(expectedRenderedAlpha, 9);
        }

        // Verify stacked composite over every audit surface including #bc8025 & 2xBulwarkPeak#4e5460
        const layers: LayerSpec[] = [];
        for (let i = 0; i < count; i += 1) {
          layers.push({
            color: VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
            alpha: expectedRenderedAlpha,
          });
        }
        assertStackedDeltaL(`scene_volatile(K=${count}, ${tier.label})`, layers, surfaces);
      }
    }

    // Cross-pool parity check: 1 !bright slot in each of the 4 pools shares 1/4 in drawHordeSpecialFx (no double-amortization)
    s.accessibility = FLASH_ON_100;
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.notifyExternalBrightBurst();
    s.hordeSpecialFx.triggerSpitterAttack(200, 180, 200, 620, FLASH_ON_100, 'acid');
    s.hordeSpecialFx.triggerSplitterRupture(250, 340, 15, FLASH_ON_100, 2);
    s.hordeSpecialFx.triggerVolatileDetonation(300, 380, 16, FLASH_ON_100, 14);
    s.hordeSpecialFx.triggerEnrageIgnition(350, 420, 18, FLASH_ON_100);

    s.fxGfx.clear();
    s.drawHordeSpecialFx(s.fxGfx, true);
    const volRingTris = s.fxGfx.triangles.filter(
      (t) => t.color === VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
    );
    expect(volRingTris).toHaveLength(32);
    for (const tri of volRingTris) {
      expect(tri.alpha).toBeCloseTo(HORDE_THROTTLED_PEAK_ALPHA / 4, 9);
    }
  });
});

// ===========================================================================
// 2. [R86-F4 · P1] drawDeliveryProjectile Pass-1 Dark Casing Ordering
// ===========================================================================

describe('[R86-F4 · P1] drawDeliveryProjectile moves outer dark casing to Pass-1 before all bright foreground across pierce_slug, delayed_mortar, and returning_blade', () => {
  const headings: readonly (readonly [string, number, number])[] = [
    ['vertical', 0, -900],
    ['diagonal', 636, -636],
    ['horizontal', 900, 0],
  ];

  const flashTiers: readonly (readonly [string, boolean, number])[] = [
    ['0%', false, 0],
    ['50%', true, 0.5],
    ['100%', true, 1.0],
  ];

  it('2A. pierce_slug emits 0x0d1015 outer dart casing strictly in Pass-1 BEFORE molten wakeColor (zero dark slicing of wake) while preserving alloy/channel/nose/spine layering', () => {
    for (const [hLabel, vx, vy] of headings) {
      const inv = 1 / Math.hypot(vx, vy);
      const dirX = vx * inv;
      const dirY = vy * inv;
      for (const radius of [4, 6, 8] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of flashTiers) {
          const g = new ProjectileGraphicsSpy();
          const px = 270;
          const py = 440;
          const proj: DeliveryProjectileSnapshot = {
            x: px,
            y: py,
            vx,
            vy,
            radius,
            delivery: 'pierce_slug',
            inRedline: radius === 8,
            isCrit: radius === 8,
          };
          drawDeliveryProjectile(g, proj, flashVisible, flashIntensity, 250);
          g.assertClean(`pierce_slug(${hLabel}, r=${radius}, ${fLabel})`);

          const allDarkOuterTris = g.triangles.filter((t) => t.color === DARK_CASING_HEX);
          const casingTris = g.triangles.filter(
            (t) => t.color === DARK_CASING_HEX && Math.abs(t.alpha - 1) < 1e-6,
          );
          const wakeTris = g.triangles.filter(
            (t) =>
              t.color !== DARK_CASING_HEX &&
              t.color !== DART_ALLOY_HEX &&
              t.color !== CHASSIS_DARK_HEX &&
              Math.max(
                -(t.x0 - px) * dirX - (t.y0 - py) * dirY,
                -(t.x1 - px) * dirX - (t.y1 - py) * dirY,
                -(t.x2 - px) * dirX - (t.y2 - py) * dirY,
              ) > 40,
          );
          const alloyTris = g.triangles.filter((t) => t.color === DART_ALLOY_HEX);
          const channelTris = g.triangles.filter((t) => t.color === CHASSIS_DARK_HEX);

          expect(casingTris.length, 'pierce_slug opaque 0x0d1015 casing trapezoid = 2 tris').toBe(2);
          expect(wakeTris.length, 'pierce_slug molten wake triangle = 1 tri').toBe(1);
          expect(alloyTris.length, 'pierce_slug alloy dart body = 2 tris').toBe(2);
          expect(channelTris.length, 'pierce_slug recessed accelerator channel = 2 tris').toBe(2);

          const wakeOrder = wakeTris[0]!.order;
          const maxDarkOuterOrder = Math.max(...allDarkOuterTris.map((t) => t.order));
          const maxCasingOrder = Math.max(...casingTris.map((t) => t.order));
          const minAlloyOrder = Math.min(...alloyTris.map((t) => t.order));
          const minChannelOrder = Math.min(...channelTris.map((t) => t.order));

          // Strict Pass-1 ordering: ALL 0x0d1015 outer backing & dart casing precede molten wake
          expect(
            maxDarkOuterOrder,
            `pierce_slug(${hLabel}, r=${radius}, ${fLabel}): all 0x0d1015 backing+casing (${maxDarkOuterOrder}) < wake (${wakeOrder})`,
          ).toBeLessThan(wakeOrder);
          expect(maxCasingOrder).toBeLessThan(wakeOrder);
          expect(wakeOrder).toBeLessThan(minAlloyOrder);
          expect(minAlloyOrder).toBeLessThan(minChannelOrder);

          // Core nosecone & spine stay strictly ABOVE recessed dark channel
          const coreTris = g.triangles.filter((t) => t.order > Math.max(...channelTris.map((c) => c.order)));
          expect(coreTris.length, 'nosecone (1) + blazing spine (2) above channel').toBe(3);

          // Geometric non-slicing check along overlap region [-9.5, -4.5] behind dart center
          for (const d of [-9.5, -7.0, -5.0] as const) {
            const sx = px + dirX * d;
            const sy = py + dirY * d;
            const lateDarkHits = allDarkOuterTris.filter(
              (t) => t.order > wakeOrder && pointInTri(sx, sy, t),
            );
            expect(
              lateDarkHits,
              `pierce_slug(${hLabel}, r=${radius}) d=${d}: zero 0x0d1015 casing triangles slicing wake`,
            ).toHaveLength(0);
          }
        }
      }
    }

    // Clip bounds compliance after Pass-1 casing move
    const clip: TurretClipBounds = { minX: 254, maxX: 286, minY: 424, maxY: 458 };
    const gClip = new ProjectileGraphicsSpy();
    drawDeliveryProjectile(
      gClip,
      { x: 270, y: 440, vx: 0, vy: -900, radius: 7, delivery: 'pierce_slug', inRedline: true },
      true,
      1.0,
      250,
      clip,
    );
    gClip.assertClean('pierce_slug clipped');
    expect(gClip.triangles.length).toBeGreaterThan(0);
    for (const tri of gClip.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-4);
        expect(x).toBeLessThanOrEqual(clip.maxX + 1e-4);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-4);
        expect(y).toBeLessThanOrEqual(clip.maxY + 1e-4);
      }
    }
  });

  it('2B. delayed_mortar emits 0x0d1015 bomb outer disk strictly in Pass-1 BEFORE COLOR_CHASSIS_TRIM rear stabilizer fin (preserving fin backing at finIdx-1 and warhead collar layering)', () => {
    for (const [hLabel, vx, vy] of headings) {
      const inv = 1 / Math.hypot(vx, vy);
      const dirX = vx * inv;
      const dirY = vy * inv;
      for (const spec of [
        { radius: 4, fuseProgress: 0 },
        { radius: 6, fuseProgress: 0.5 },
        { radius: 7, fuseProgress: 0.9 },
      ] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of flashTiers) {
          const g = new ProjectileGraphicsSpy();
          const px = 270;
          const py = 440;
          const proj: DeliveryProjectileSnapshot = {
            x: px,
            y: py,
            vx,
            vy,
            radius: spec.radius,
            delivery: 'delayed_mortar',
            targetX: 270,
            targetY: 220,
            blastRadius: 68,
            fuseProgress: spec.fuseProgress,
          };
          drawDeliveryProjectile(g, proj, flashVisible, flashIntensity, 250);
          g.assertClean(`delayed_mortar(${hLabel}, r=${spec.radius}, p=${spec.fuseProgress}, ${fLabel})`);

          const finIdx = g.triangles.findIndex(
            (t) => t.color === CHASSIS_TRIM_HEX && Math.abs(t.alpha - 1) < 1e-6,
          );
          expect(finIdx, 'delayed_mortar stabilizer fin 0xd9cbb5 must exist').toBeGreaterThan(0);
          const finTri = g.triangles[finIdx]!;
          const finBkTri = g.triangles[finIdx - 1]!;

          // Preserve audit-r75 invariant: triangle immediately before fin is fin's +1.2px 0x0d1015 backing
          expect(finBkTri.color).toBe(DARK_CASING_HEX);
          expect(finBkTri.alpha).toBe(1);
          for (const [vxPt, vyPt] of [
            [finTri.x0, finTri.y0],
            [finTri.x1, finTri.y1],
            [finTri.x2, finTri.y2],
          ] as const) {
            expect(minInwardEdgeDistance(finBkTri, vxPt, vyPt)).toBeGreaterThanOrEqual(1.19);
          }

          // ALL opaque 0x0d1015 shell triangles (10-tri bomb outline disk + 1-tri fin backing = 11 tris) MUST precede finTri!
          const opaqueShellDarkTris = g.triangles.filter(
            (t) => t.color === DARK_CASING_HEX && Math.abs(t.alpha - 1) < 1e-6,
          );
          expect(opaqueShellDarkTris.length, 'bomb outline disk (10) + fin backing (1) = 11 tris').toBe(11);
          const maxOpaqueDarkOrder = Math.max(...opaqueShellDarkTris.map((t) => t.order));
          expect(
            maxOpaqueDarkOrder,
            `delayed_mortar(${hLabel}, r=${spec.radius}, p=${spec.fuseProgress}, ${fLabel}): all 0x0d1015 shell casing (${maxOpaqueDarkOrder}) < fin (${finTri.order})`,
          ).toBeLessThan(finTri.order);

          // Metallic bomb body (0x687382), recessed nose collar (0x11151d), and glowing warhead cap preserve exact order
          const mortarBodyTris = g.triangles.filter((t) => t.color === MORTAR_CASING_HEX);
          const noseCollarTris = g.triangles.filter(
            (t) => t.color === CHASSIS_DARK_HEX && Math.abs(t.alpha - 1) < 1e-6,
          );
          expect(mortarBodyTris.length).toBe(10);
          expect(noseCollarTris.length).toBe(6);
          expect(finTri.order).toBeLessThan(Math.min(...mortarBodyTris.map((t) => t.order)));
          expect(Math.max(...mortarBodyTris.map((t) => t.order))).toBeLessThan(
            Math.min(...noseCollarTris.map((t) => t.order)),
          );
          const warheadCapTris = g.triangles.filter(
            (t) => t.order > Math.max(...noseCollarTris.map((c) => c.order)),
          );
          expect(warheadCapTris.length).toBe(6);

          // Geometric non-slicing check inside the fin-vs-outline overlap zone
          const shellScale = 1 + 0.48 * Math.sin(Math.PI * spec.fuseProgress);
          const shellR = Math.max(5.5, spec.radius * 0.95) * shellScale;
          for (const frac of [0.55, 0.85, 1.05] as const) {
            const sx = px - dirX * (shellR * frac);
            const sy = py - dirY * (shellR * frac);
            const lateDarkHits = opaqueShellDarkTris.filter(
              (t) => t.order > finTri.order && pointInTri(sx, sy, t),
            );
            expect(
              lateDarkHits,
              `delayed_mortar(${hLabel}, r=${spec.radius}) frac=${frac}: zero 0x0d1015 outline slicing fin`,
            ).toHaveLength(0);
          }
        }
      }
    }

    // Clip bounds compliance after Pass-1 shell casing move
    const clip: TurretClipBounds = { minX: 254, maxX: 286, minY: 424, maxY: 458 };
    const gClip = new ProjectileGraphicsSpy();
    drawDeliveryProjectile(
      gClip,
      {
        x: 270,
        y: 440,
        vx: 0,
        vy: -500,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 430,
        blastRadius: 48,
        fuseProgress: 0.5,
      },
      true,
      1.0,
      250,
      clip,
    );
    gClip.assertClean('delayed_mortar clipped');
    expect(gClip.triangles.length).toBeGreaterThan(0);
    for (const tri of gClip.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-4);
        expect(x).toBeLessThanOrEqual(clip.maxX + 1e-4);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-4);
        expect(y).toBeLessThanOrEqual(clip.maxY + 1e-4);
      }
    }
  });

  it('2C. returning_blade emits hub outer dark casing octagon strictly in Pass-1 BEFORE outer cutting ring & all 4 bright sawblade teeth while preserving hub/groove/arbor layering', () => {
    for (const bladePhase of ['outbound', 'hover', 'return'] as const) {
      const isHot = bladePhase === 'hover' || bladePhase === 'return';
      for (const radius of [6, 9.5, 12] as const) {
        const bladeR = Math.max(9.5, radius * (isHot ? 1.24 : 1.05));
        const toothOuterR = bladeR + (isHot ? 5.2 : 3.8);
        for (const timeMs of [0, 75, 250] as const) {
          for (const [fLabel, flashVisible, flashIntensity] of flashTiers) {
            const g = new ProjectileGraphicsSpy();
            const px = 270;
            const py = 440;
            const proj: DeliveryProjectileSnapshot = {
              x: px,
              y: py,
              vx: 0,
              vy: -420,
              radius,
              delivery: 'returning_blade',
              bladePhase,
            };
            drawDeliveryProjectile(g, proj, flashVisible, flashIntensity, timeMs);
            g.assertClean(`returning_blade(${bladePhase}, r=${radius}, t=${timeMs}, ${fLabel})`);

            // Pass-1 dark outer backings (0x0d1015 @ 0.85) + hub outer casing disk (0x0d1015 @ 1.0, 6 tris)
            const pass1GlowBks = g.triangles.filter(
              (t) => t.color === DARK_CASING_HEX && Math.abs(t.alpha - 0.85) < 1e-4,
            );
            const hubOuterCasingTris = g.triangles.filter(
              (t) =>
                (t.color === DARK_CASING_HEX || t.color === CHASSIS_OUTLINE_HEX) &&
                Math.abs(t.alpha - 1) < 1e-6,
            );
            expect(pass1GlowBks.length, 'outer ring (32) + 4 teeth (4) glow backings = 36 tris').toBe(36);
            expect(hubOuterCasingTris.length, 'octagonal hub outer dark casing = 6 tris').toBe(6);

            // First non-0x0d1015 triangle MUST be rimColor (preserving audit-r40-turret-bulwark-contrast contract)
            const firstFg = g.triangles.find((t) => t.color !== DARK_CASING_HEX)!;
            expect(firstFg).toBeDefined();
            expect(firstFg.alpha, 'first non-0x0d1015 tri must be translucent rimColor, not opaque outline').toBeLessThan(0.99);

            // Identify the 4 bright sawblade teeth (rimColor triangles reaching toothOuterR)
            const rimColor = firstFg.color;
            const teethTris = g.triangles.filter(
              (t) =>
                t.color === rimColor &&
                Math.abs(
                  Math.max(
                    Math.hypot(t.x0 - px, t.y0 - py),
                    Math.hypot(t.x1 - px, t.y1 - py),
                    Math.hypot(t.x2 - px, t.y2 - py),
                  ) - toothOuterR,
                ) < 0.2,
            );
            expect(teethTris.length, '4 sawblade teeth triangles').toBe(4);

            // ALL hub outer dark casing triangles MUST precede BOTH outer rim ring AND all 4 sawblade teeth!
            const maxHubCasingOrder = Math.max(...hubOuterCasingTris.map((t) => t.order));
            const minToothOrder = Math.min(...teethTris.map((t) => t.order));
            expect(
              maxHubCasingOrder,
              `returning_blade(${bladePhase}, r=${radius}, ${fLabel}): hub dark casing (${maxHubCasingOrder}) < first rim fg (${firstFg.order})`,
            ).toBeLessThan(firstFg.order);
            expect(maxHubCasingOrder).toBeLessThan(minToothOrder);

            // Geometric proof: ZERO dark outer outline triangles (0x0d1015 or 0x181c24) drawn AFTER a tooth at the tooth root zone
            const spinAngle = timeMs * (isHot ? 0.028 : 0.016);
            for (let tIdx = 0; tIdx < 4; tIdx += 1) {
              const midAngle = spinAngle + tIdx * (Math.PI * 0.5) + 0.32;
              for (const sampleR of [bladeR * 0.7, bladeR * 0.78 + 0.5] as const) {
                const sx = px + Math.cos(midAngle) * sampleR;
                const sy = py + Math.sin(midAngle) * sampleR;
                const lateOutlineHits = hubOuterCasingTris.filter(
                  (t) => t.order > minToothOrder && pointInTri(sx, sy, t),
                );
                expect(
                  lateOutlineHits,
                  `returning_blade(${bladePhase}, r=${radius}) tooth[${tIdx}] r=${sampleR.toFixed(2)}: zero late dark outline slicing tooth root`,
                ).toHaveLength(0);
              }
            }

            // Internal recessed thermal groove (0x11151d, 16 tris), inner rimColor ring (16 tris), and arbor cutout (0x11151d, 6 tris) stay intact after teeth
            const maxToothOrder = Math.max(...teethTris.map((t) => t.order));
            const internalDarkTris = g.triangles.filter(
              (t) => t.color === CHASSIS_DARK_HEX && t.order > maxToothOrder,
            );
            expect(internalDarkTris.length, 'thermal groove (16) + central arbor (6) = 22 tris').toBe(22);
          }
        }
      }
    }

    // Clip bounds compliance after Pass-1 hub casing move
    const clip: TurretClipBounds = { minX: 254, maxX: 286, minY: 424, maxY: 458 };
    const gClip = new ProjectileGraphicsSpy();
    drawDeliveryProjectile(
      gClip,
      { x: 270, y: 440, vx: 0, vy: -420, radius: 10, delivery: 'returning_blade', bladePhase: 'return' },
      true,
      1.0,
      250,
      clip,
    );
    gClip.assertClean('returning_blade clipped');
    expect(gClip.triangles.length).toBeGreaterThan(0);
    for (const tri of gClip.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-4);
        expect(x).toBeLessThanOrEqual(clip.maxX + 1e-4);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-4);
        expect(y).toBeLessThanOrEqual(clip.maxY + 1e-4);
      }
    }
  });
});
