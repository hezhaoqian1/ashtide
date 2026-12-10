import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import { SHOWCASE_CLOSE_BTN, SHOWCASE_LANE_RECT } from '../src/game/turretShowcase.ts';
import type { StorageLike } from '../src/meta/index.ts';
import {
  ASH_WARDER_AURA_PULSE_HZ,
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_CREST_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  AshlingAuraCollapsePool,
  DEFAULT_ACCESSIBILITY,
  drawAshWarderBulwarkField,
  drawAshWarderDetailOverlay,
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretAimPreview,
  resolveBurnZoneVisualTone,
  type AshlingVisualGraphicsLike,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Float & 8-Bit Contrast Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const ASPHALT_HEX = 0x25282f;
const ROAD_LINE_HEX = 0x333845;
const CENTERLINE_HEX = 0x685434;
const BULWARK_2X_OFF_HEX = 0x33485a;
const BULWARK_2X_ON_HEX = 0x416674;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

interface DualBg {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function solidBg(label: string, hex: number): DualBg {
  const rgb = unpackHex(hex);
  return { label, f: rgb, b8: rgb };
}

function stackedAuraBg(label: string, baseHex: number, auraHex: number, alpha: number, layers: number): DualBg {
  const aRgb = unpackHex(auraHex);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(aRgb, alpha, f);
    b8 = blend8Bit(aRgb, alpha, b8);
  }
  return { label, f, b8 };
}

function computeDualCr(
  fgHex: number,
  fgAlpha: number,
  bg: DualBg,
): { readonly crFloat: number; readonly cr8Bit: number; readonly lumFloat: number; readonly lum8Bit: number } {
  const fg = unpackHex(fgHex);
  const outF = blendFloat(fg, fgAlpha, bg.f);
  const out8 = blend8Bit(fg, fgAlpha, bg.b8);
  const lumFloat = rgbLum(outF);
  const lum8Bit = rgbLum(out8);
  return {
    crFloat: contrastRatio(lumFloat, rgbLum(bg.f)),
    cr8Bit: contrastRatio(lum8Bit, rgbLum(bg.b8)),
    lumFloat,
    lum8Bit,
  };
}

function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy (WebGL-compliant)
// ---------------------------------------------------------------------------

interface RecordedPrimitive {
  readonly color: number;
  readonly alpha: number;
}

class SpyGraphics implements GraphicsLike, AshlingVisualGraphicsLike {
  public readonly triangles: Array<{
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
    readonly color: number;
    readonly alpha: number;
  }> = [];
  public readonly rects: Array<{
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly color: number;
    readonly alpha: number;
  }> = [];
  public readonly fillStyles: RecordedPrimitive[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  private curColor = 0xffffff;
  private curAlpha = 1;

  public clear(): this {
    this.triangles.length = 0;
    this.rects.length = 0;
    this.fillStyles.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color;
    this.curAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }
  public lineStyle(): this {
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.curColor, alpha: this.curAlpha });
    return this;
  }
  public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({ x0, y0, x1, y1, x2, y2, color: this.curColor, alpha: this.curAlpha });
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
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock for AshtideScene P1-1 / P1-3 / P2-1 / P2-2 Tests
// ---------------------------------------------------------------------------

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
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

  class StubGraphics {
    public readonly rects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public strokePathCalls = 0;
    private fillColor = 0xffffff;
    private fillAlpha = 1;

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.rects.length = 0;
      this.triangles.length = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public fillTriangle(x0 = 0, y0 = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0): this {
      this.triangles.push({ x0, y0, x1, y1, x2, y2, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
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

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 80;
    public context = {
      measureText: (s: string) => ({ width: s.length * 10 }),
    };
    public readonly style: {
      color: string;
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: {
        color?: string;
        wordWrap?: {
          readonly width?: number;
          readonly callback?: (text: string, textObj: unknown) => string;
        };
      },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = {
        color: style?.color ?? '#ffffff',
        wordWrap: style?.wordWrap,
      };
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
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setY(y: number): this {
      this.y = y;
      return this;
    }
    public setText(next: string): this {
      this.text = next;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly input = Object.assign(new Emitter(), {
      keyboard: {
        addKey: (code: number) => {
          let key = this.keysByCode.get(code);
          if (!key) {
            key = new StubKey();
            this.keysByCode.set(code, key);
          }
          return key;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) k.isDown = false;
        },
      },
    });
    public readonly textures = { exists: () => false, remove: () => {} };
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: () => {},
      },
    };
    public readonly canvasListeners = new Map<string, Set<(ev?: unknown) => void>>();
    public readonly game = {
      canvas: {
        addEventListener: (ev: string, fn: (e?: unknown) => void) => {
          let set = this.canvasListeners.get(ev);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(ev, set);
          }
          set.add(fn);
        },
        removeEventListener: (ev: string, fn: (e?: unknown) => void) => {
          this.canvasListeners.get(ev)?.delete(fn);
        },
      },
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      image: () => new StubImage(),
      text: (
        x: number,
        y: number,
        text: string,
        style?: {
          color?: string;
          wordWrap?: {
            readonly width?: number;
            readonly callback?: (text: string, textObj: unknown) => string;
          };
        },
      ) => new StubText(x, y, text, style),
    };
    public readonly make = {
      graphics: () => new StubGraphics(),
    };
  }

  return { MockSceneBase };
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
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import {
  AshtideScene,
  SETTLEMENT_CTA_BTN,
  SETTLEMENT_QUICK_RESTART_BTN,
} from '../src/game/AshtideScene.ts';

interface SceneProbe {
  sim: SimState;
  armoryOpen: boolean;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  leftClickBuffered: boolean;
  pillPointerCaptured: boolean;
  suppressLeftFireUntilRelease: boolean;
  activePointerIds: Set<number>;
  canvasListeners: Map<string, Set<(ev?: unknown) => void>>;
  touchUpgradeDownPointerId: number | null;
  touchArmoryDownPointerId: number | null;
  touchArmoryDownTargetId: string | null;
  touchArmoryPressedTargetId: string | null;
  touchShowcaseAimPointerId: number | null;
  touchSettlementDownPointerId: number | null;
  touchSettlementDownTargetId: 'cta' | 'restart' | 'climax_skip' | null;
  touchSettlementPressedTargetId: 'cta' | 'restart' | null;
  consumeSimEvents(events: readonly unknown[]): void;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  worldGfx: {
    clear(): void;
    rects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }>;
    strokePathCalls: number;
  };
  upgradeDetailBody: {
    context: { measureText: (s: string) => { width: number } };
    style: {
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };
  };
  touchTracker: {
    isTouchModeActive(): boolean;
    isUiPointerCaptured(pointerId: number): boolean;
    isPointerSuppressed(pointerId: number): boolean;
    beginModalSession(nowMs: number): void;
    isAimPointerActive(): boolean;
    getAimPointerId(): number | null;
    getLastAimPoint(): { readonly x: number; readonly y: number };
  };
  events: { emit(event: string, ...args: unknown[]): void };
  input: { emit(event: string, ...args: unknown[]): void };
  openArmory(lockMs?: number): void;
  openTurretShowcase(turretId: string): void;
  startNewRun(seed?: number): void;
  drawAsher(
    g: unknown,
    asher: Asher,
    renderX: number,
    renderY: number,
    count: number,
    lodTier: 'elite' | 'standard' | 'swarm_lod',
  ): void;
  renderWorld(alpha: number): void;
}

function makePointer(
  id: number,
  x: number,
  y: number,
  wasTouch: boolean,
  isDown: boolean,
  eventPointerId?: number,
) {
  return {
    id,
    x,
    y,
    button: 0,
    wasTouch,
    wasCanceled: false,
    pointerType: wasTouch ? 'touch' : 'mouse',
    ...(eventPointerId !== undefined
      ? { event: { pointerId: eventPointerId, pointerType: wasTouch ? 'touch' : 'mouse' } }
      : {}),
    isDown,
    leftButtonDown: () => isDown,
    rightButtonDown: () => false,
  };
}

let savedWindow: unknown;
let savedDocument: unknown;
let savedTouchEvent: unknown;
let nowClockMs = 1000;
let perfNowSpy: ReturnType<typeof vi.spyOn> | null = null;
let windowListeners = new Map<string, Set<(ev?: unknown) => void>>();

function emitWindowEvent(eventName: string, ev?: unknown): void {
  const set = windowListeners.get(eventName);
  if (!set) return;
  for (const fn of [...set]) {
    fn(ev);
  }
}

beforeEach(() => {
  savedWindow = (globalThis as Record<string, unknown>).window;
  savedDocument = (globalThis as Record<string, unknown>).document;
  savedTouchEvent = (globalThis as Record<string, unknown>).TouchEvent;
  nowClockMs = 1000;
  perfNowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowClockMs);
  windowListeners = new Map();
  const storage = createMemoryStorage();
  (globalThis as Record<string, unknown>).window = {
    location: { search: '' },
    localStorage: storage,
    addEventListener: (ev: string, fn: (e?: unknown) => void) => {
      let set = windowListeners.get(ev);
      if (!set) {
        set = new Set();
        windowListeners.set(ev, set);
      }
      set.add(fn);
    },
    removeEventListener: (ev: string, fn: (e?: unknown) => void) => {
      windowListeners.get(ev)?.delete(fn);
    },
  };
  (globalThis as Record<string, unknown>).document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
});

afterEach(() => {
  perfNowSpy?.mockRestore();
  perfNowSpy = null;
  (globalThis as Record<string, unknown>).window = savedWindow;
  (globalThis as Record<string, unknown>).document = savedDocument;
  if (savedTouchEvent === undefined) {
    delete (globalThis as Record<string, unknown>).TouchEvent;
  } else {
    (globalThis as Record<string, unknown>).TouchEvent = savedTouchEvent;
  }
});

describe('Recent Render Commits Audit — 5 Live Defect Fixes (P1-1..P2-2)', () => {
  it('P1-1: #9 ash-warder steady teal & vertex diamonds clear >= 3.05:1 (>= 3.10:1 diamonds) float & 8-bit over #685434, 2x Boss/Aegis Bulwark OFF, #33485a, 2x Warder OFF, #333845, #25282f with strict RGB/lum monotonicity & synced AshtideScene strokes', () => {
    // 1. Emerald-teal hue identity (distinct from #7 slag-aegis sky-blue 0x5ea3cc/0x7dd3fc) & componentwise RGB monotonicity
    const sRgb = unpackHex(ASH_WARDER_STEADY_TEAL_HEX);
    const fRgb = unpackHex(ASH_WARDER_FLASH_TEAL_HEX);
    expect(sRgb[0]).toBeLessThanOrEqual(64);
    expect(fRgb[0]).toBeLessThanOrEqual(64);
    expect(sRgb[1]).toBeGreaterThan(sRgb[2]); // emerald-teal G > B
    expect(fRgb[1]).toBeGreaterThan(fRgb[2]);
    expect(sRgb[0]).toBeLessThanOrEqual(fRgb[0]);
    expect(sRgb[1]).toBeLessThanOrEqual(fRgb[1]);
    expect(sRgb[2]).toBeLessThanOrEqual(fRgb[2]);
    expect(rgbLum(sRgb)).toBeLessThan(rgbLum(fRgb));
    expect(rgbLum(unpackHex(ASH_WARDER_STEADY_CREST_HEX))).toBeLessThan(
      rgbLum(unpackHex(ASH_WARDER_FLASH_CREST_HEX)),
    );
    expect(ASH_WARDER_AURA_PULSE_HZ).toBeLessThan(2.0);

    const bgs: readonly DualBg[] = [
      solidBg('#25282f', ASPHALT_HEX),
      solidBg('#333845', ROAD_LINE_HEX),
      solidBg('#685434', CENTERLINE_HEX),
      stackedAuraBg('2x Boss Bulwark OFF over #333845', ROAD_LINE_HEX, 0x38bdf8, 0.06, 2),
      solidBg('#33485a', BULWARK_2X_OFF_HEX),
      stackedAuraBg('2x Warder Bulwark OFF over #333845', ROAD_LINE_HEX, 0x2ea89a, 0.06, 2),
    ];

    // 2. drawAshWarderBulwarkField Flash-OFF steady rings, hex lattice & vertex diamonds + Flash-OFF time invariance
    const gFieldA = new SpyGraphics();
    const gFieldB = new SpyGraphics();
    drawAshWarderBulwarkField(gFieldA, 270, 360, 100, false, 0, 0);
    drawAshWarderBulwarkField(gFieldB, 270, 360, 100, false, 0, 370);
    expect(gFieldA.strokePathCalls).toBe(0);
    expect(gFieldB.triangles).toEqual(gFieldA.triangles); // zero Flash-OFF strobe / ΔL = 0

    const steadyRingStyles = gFieldA.fillStyles.filter((fs) => fs.color === ASH_WARDER_STEADY_TEAL_HEX);
    const steadyDiamondStyles = gFieldA.fillStyles.filter((fs) => fs.color === ASH_WARDER_STEADY_CREST_HEX);
    expect(steadyRingStyles.length).toBeGreaterThanOrEqual(2);
    expect(steadyDiamondStyles.length).toBeGreaterThanOrEqual(1);

    for (const bg of bgs) {
      for (const fs of steadyRingStyles) {
        const m = computeDualCr(fs.color, fs.alpha, bg);
        expect(m.crFloat, `ring 0x${fs.color.toString(16)}@${fs.alpha} over ${bg.label} (float)`).toBeGreaterThanOrEqual(3.05);
        expect(m.cr8Bit, `ring 0x${fs.color.toString(16)}@${fs.alpha} over ${bg.label} (8-bit)`).toBeGreaterThanOrEqual(3.05);
      }
      for (const fs of steadyDiamondStyles) {
        const m = computeDualCr(fs.color, fs.alpha, bg);
        expect(m.crFloat, `diamond 0x${fs.color.toString(16)}@${fs.alpha} over ${bg.label} (float)`).toBeGreaterThanOrEqual(3.1);
        expect(m.cr8Bit, `diamond 0x${fs.color.toString(16)}@${fs.alpha} over ${bg.label} (8-bit)`).toBeGreaterThanOrEqual(3.1);
      }
    }

    // 3. drawAshWarderDetailOverlay + AshlingAuraCollapsePool steady strokes
    const gDetail = new SpyGraphics();
    drawAshWarderDetailOverlay(gDetail, { kind: 'ash-warder', shield: 48, maxShield: 48 }, 270, 360, 20, 0, false, 0, 0);
    const detailTeal = gDetail.fillStyles.filter((fs) => fs.color === ASH_WARDER_STEADY_TEAL_HEX);
    expect(detailTeal.length).toBeGreaterThan(0);
    for (const bg of bgs) {
      for (const fs of detailTeal) {
        const m = computeDualCr(fs.color, fs.alpha, bg);
        expect(m.crFloat).toBeGreaterThanOrEqual(3.05);
        expect(m.cr8Bit).toBeGreaterThanOrEqual(3.05);
      }
    }

    const collapsePool = new AshlingAuraCollapsePool();
    collapsePool.triggerAuraCollapse(270, 360, 100);
    const gCollapse = new SpyGraphics();
    collapsePool.draw(gCollapse, false, 0);
    const collapseRing = gCollapse.fillStyles.find((fs) => fs.color === ASH_WARDER_STEADY_TEAL_HEX);
    const collapseShard = gCollapse.fillStyles.find((fs) => fs.color === ASH_WARDER_STEADY_CREST_HEX);
    expect(collapseRing).toBeDefined();
    expect(collapseShard).toBeDefined();
    expect(collapseShard!.alpha).toBeCloseTo(0.8, 6);
    expect(gCollapse.triangles.length).toBe(24);
    const collapseBgs: readonly DualBg[] = [...bgs, solidBg('#416674', BULWARK_2X_ON_HEX)];
    for (const bg of collapseBgs) {
      for (const fs of [collapseRing!, collapseShard!]) {
        const m = computeDualCr(fs.color, fs.alpha, bg);
        expect(
          m.crFloat,
          `collapse 0x${fs.color.toString(16)}@${fs.alpha} over ${bg.label} (float)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          m.cr8Bit,
          `collapse 0x${fs.color.toString(16)}@${fs.alpha} over ${bg.label} (8-bit)`,
        ).toBeGreaterThanOrEqual(3.05);
      }
      for (const tri of gCollapse.triangles) {
        const m = computeDualCr(tri.color, tri.alpha, bg);
        expect(
          m.crFloat,
          `collapse tri 0x${tri.color.toString(16)}@${tri.alpha} over ${bg.label} (float)`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          m.cr8Bit,
          `collapse tri 0x${tri.color.toString(16)}@${tri.alpha} over ${bg.label} (8-bit)`,
        ).toBeGreaterThanOrEqual(3.05);
      }
    }

    // 4. AshtideScene synced #9 ash-warder hull, shield rim, shield bar border, and protected ally crowns (full & swarm_lod)
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    try {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const warder: Asher = {
        id: 9001,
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
        bulwarkAura: { radius: 110, damageReduction: 0.32 },
      };
      const ally: Asher = {
        ...warder,
        id: 9002,
        kind: 'ash-dragger',
        name: '灰拖者',
        archetype: 'crawler',
        x: 290,
        y: 380,
        radius: 13,
        shield: 0,
        maxShield: 0,
        bulwarkAura: undefined,
      };
      s.sim.ashers = [warder, ally];
      s.renderWorld(1);

      // Full-detail warder shield bar rim & teal strokes use ASH_WARDER_STEADY_TEAL_HEX (never legacy 0x38a89d)
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, warder, warder.x, warder.y, 1, 'elite');
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.rects.some((r) => r.color === 0x38a89d)).toBe(false);
      expect(s.worldGfx.triangles.some((t) => t.color === 0x38a89d)).toBe(false);
      const shRim = s.worldGfx.rects.find((r) => r.color === ASH_WARDER_STEADY_TEAL_HEX && r.h === 6);
      expect(shRim).toBeDefined();
      for (const bg of bgs) {
        const m = computeDualCr(shRim!.color, shRim!.alpha, bg);
        expect(m.crFloat).toBeGreaterThanOrEqual(3.05);
        expect(m.cr8Bit).toBeGreaterThanOrEqual(3.05);
      }

      // Protected ally crown arc (full-detail) & chevron (swarm_lod) use ASH_WARDER_STEADY_TEAL_HEX
      for (const lod of ['standard', 'swarm_lod'] as const) {
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, ally, ally.x, ally.y, 12, lod);
        const warderTris = s.worldGfx.triangles.filter((t) => t.color === ASH_WARDER_STEADY_TEAL_HEX);
        expect(warderTris.length, `${lod} protected ally steady teal tris`).toBeGreaterThan(0);
        for (const t of warderTris) {
          for (const bg of bgs) {
            const m = computeDualCr(t.color, t.alpha, bg);
            expect(m.crFloat).toBeGreaterThanOrEqual(3.05);
            expect(m.cr8Bit).toBeGreaterThanOrEqual(3.05);
          }
        }
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('P1-2: all 9 R40-C unbacked steady wake & aim-preview strokes clear >= 3.05:1 (float & 8-bit) over #685434, 2x Bulwark OFF (#33485a), and 2x Bulwark ON (#416674) with strict flash monotonicity', () => {
    const surfaces: readonly DualBg[] = [
      solidBg('#25282f', ASPHALT_HEX),
      solidBg('#685434', CENTERLINE_HEX),
      stackedAuraBg('2x Boss Bulwark OFF over #333845', ROAD_LINE_HEX, 0x38bdf8, 0.06, 2),
      solidBg('#33485a', BULWARK_2X_OFF_HEX),
      solidBg('#416674', BULWARK_2X_ON_HEX),
    ];

    // 1. All turretVisuals steady wakes & projectiles (lance 0/2/5, blade outbound/hover/return, scatter, rapid normal/redline, pierce_slug, delayed_mortar outer/inner reticles) + drawBurnZone rim/flecks
    const wakeProjs = [
      { label: 'lance_steady_p0', proj: { x: 270, y: 420, vx: 0, vy: -960, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 0 } },
      { label: 'lance_steady_p2', proj: { x: 270, y: 420, vx: 0, vy: -960, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 2 } },
      { label: 'lance_steady_p5', proj: { x: 270, y: 420, vx: 0, vy: -960, radius: 5, delivery: 'escalating_lance' as const, piercedCount: 5 } },
      { label: 'blade_outbound_steady', proj: { x: 270, y: 420, vx: 0, vy: -420, radius: 10, delivery: 'returning_blade' as const, bladePhase: 'outbound' as const } },
      { label: 'blade_hover_steady', proj: { x: 270, y: 420, vx: 0, vy: 0, radius: 10, delivery: 'returning_blade' as const, bladePhase: 'hover' as const } },
      { label: 'blade_return_steady', proj: { x: 270, y: 420, vx: 0, vy: 420, radius: 10, delivery: 'returning_blade' as const, bladePhase: 'return' as const } },
      { label: 'scatter_glow_steady', proj: { x: 270, y: 420, vx: 0, vy: -760, radius: 5, delivery: 'breach_scatter' as const } },
      { label: 'rapid_normal_steady', proj: { x: 270, y: 420, vx: 0, vy: -880, radius: 4, delivery: 'rapid_stream' as const, inRedline: false } },
      { label: 'rapid_redline_steady', proj: { x: 270, y: 420, vx: 0, vy: -880, radius: 4, delivery: 'rapid_stream' as const, inRedline: true } },
      { label: 'pierce_slug_wake_steady', proj: { x: 270, y: 420, vx: 0, vy: -920, radius: 6, delivery: 'pierce_slug' as const } },
      {
        label: 'delayed_mortar_reticle_steady',
        proj: {
          x: 270,
          y: 420,
          vx: 0,
          vy: -300,
          radius: 7,
          delivery: 'delayed_mortar' as const,
          targetX: 270,
          targetY: 340,
          blastRadius: 68,
          fuseProgress: 0.4,
        },
      },
    ] as const;

    // Exact documented dark-backing / structural-outline / opaque-metallic-chassis hexes from src/render/turretVisuals.ts:
    // - 0x11151d (COLOR_CHASSIS_DARK): recessed dark accelerator channel, nose collar, thermal groove, arbor hole, mortar drop shadow
    // - 0x181c24 (COLOR_CHASSIS_OUTLINE): dark structural casing outline around mortar shell & sawblade disc
    // - 0x5d6775 (COLOR_CHASSIS_MID): opaque cast-iron mortar shell body wrapped inside 0x181c24 outline
    // - 0x7e8896 (COLOR_CHASSIS_STEEL) & 0xb7a87a (lerp 45% heated steel): opaque sawblade disc hub wrapped inside 0x181c24 outline
    // - 0x9aa4b2 (COLOR_CHASSIS_BRIGHT): opaque tungsten dart body flanking recessed 0x11151d channel
    const STRUCTURAL_PROJECTILE_HEXES = new Set<number>([
      0x11151d,
      0x181c24,
      0x5d6775,
      0x7e8896,
      0x9aa4b2,
      0xb7a87a,
    ]);
    const ZERO_BACKING_DELIVERIES = new Set<TurretDelivery>([
      'rapid_stream',
      'breach_scatter',
      'escalating_lance',
    ]);

    let rapidNormalSteadyLum = -1;
    let rapidRedlineSteadyLum = -1;
    for (const c of wakeProjs) {
      const g0 = new SpyGraphics();
      const g50 = new SpyGraphics();
      const g100 = new SpyGraphics();
      drawDeliveryProjectile(g0, c.proj, false, 0, 250);
      drawDeliveryProjectile(g50, c.proj, true, 0.5, 250);
      drawDeliveryProjectile(g100, c.proj, true, 1.0, 250);

      expect(g0.triangles.length).toBeGreaterThan(0);
      expect(g50.triangles.length).toBe(g0.triangles.length);
      expect(g100.triangles.length).toBe(g0.triangles.length);

      const t0 = g0.triangles[0]!;
      if (c.label === 'rapid_normal_steady') {
        rapidNormalSteadyLum = rgbLum(unpackHex(t0.color));
      } else if (c.label === 'rapid_redline_steady') {
        rapidRedlineSteadyLum = rgbLum(unpackHex(t0.color));
      }

      // Inspect ALL drawn triangles (not only triangles[0]) across all 6 deliveries:
      // exclude ONLY exact documented dark-backing/outline/metallic-chassis hexes above; NEVER skip luminous/accent primitives.
      let checkedLuminousTris = 0;
      for (let i = 0; i < g0.triangles.length; i += 1) {
        const tri0 = g0.triangles[i]!;
        const tri50 = g50.triangles[i]!;
        const tri100 = g100.triangles[i]!;
        if (STRUCTURAL_PROJECTILE_HEXES.has(tri0.color)) {
          // Only mortar ground drop-shadow (0x11151d @ 0.42) is semi-transparent; all other structural fills are opaque (alpha === 1)
          if (tri0.color !== 0x11151d) {
            expect(tri0.alpha).toBe(1);
          }
          continue;
        }
        checkedLuminousTris += 1;
        for (const bg of surfaces) {
          const m0 = computeDualCr(tri0.color, tri0.alpha, bg);
          const m50 = computeDualCr(tri50.color, tri50.alpha, bg);
          const m100 = computeDualCr(tri100.color, tri100.alpha, bg);
          expect(
            m0.crFloat,
            `${c.label} tri[${i}] 0% 0x${tri0.color.toString(16)}@${tri0.alpha} over ${bg.label} float`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            m0.cr8Bit,
            `${c.label} tri[${i}] 0% 0x${tri0.color.toString(16)}@${tri0.alpha} over ${bg.label} 8-bit`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(m0.lumFloat).toBeLessThanOrEqual(m50.lumFloat + 1e-9);
          expect(m50.lumFloat).toBeLessThanOrEqual(m100.lumFloat + 1e-9);
          expect(m0.lum8Bit).toBeLessThanOrEqual(m50.lum8Bit + 1e-9);
          expect(m50.lum8Bit).toBeLessThanOrEqual(m100.lum8Bit + 1e-9);
        }
      }
      expect(checkedLuminousTris, `${c.label} luminous triangle count`).toBeGreaterThan(0);
      if (ZERO_BACKING_DELIVERIES.has(c.proj.delivery)) {
        expect(checkedLuminousTris, `${c.label} must verify 100% of triangles`).toBe(g0.triangles.length);
      }
    }

    // Flash-OFF redline rapid_stream bolt must be strictly brighter than normal warm bolt
    expect(rapidRedlineSteadyLum).toBeGreaterThan(rapidNormalSteadyLum);

    // drawBurnZone actual rendered gBurn.fillStyles & gBurn.triangles (not just resolver constants)
    // must clear >= 3.05:1 over #25282f, #685434, #33485a & #416674 across timestamps (including low-env rising flecks).
    // Documented exclusions: dark charred crater backing (BURN_CHAR_OUTER 0x141316, BURN_CHAR_INNER 0x221714)
    // and the low-alpha soft inner molten wash ring (rimColor @ <= 0.14 Flash-OFF, explicitly capped by R24 Flaw #3).
    const BURN_DARK_CHAR_HEXES = new Set<number>([0x141316, 0x221714]);
    for (const sampleTimeMs of [0, 320, 740, 1280]) {
      const burnTone0 = resolveBurnZoneVisualTone(100, 156, false, 0, sampleTimeMs);
      const gBurn = new SpyGraphics();
      drawBurnZone(
        gBurn,
        { x: 270, y: 380, radius: 70, remainingTicks: 100, maxTicks: 156 },
        false,
        0,
        sampleTimeMs,
      );
      expect(gBurn.triangles.length).toBeGreaterThan(20);
      const luminousBurnStyles = gBurn.fillStyles.filter(
        (fs) =>
          !BURN_DARK_CHAR_HEXES.has(fs.color) &&
          !(fs.color === burnTone0.rimColor && fs.alpha <= 0.14 + 1e-6),
      );
      // 4 vein cores + 4 vein tips + outer rim + inner rim + 5 orbiting sparks + 6 rising flecks = 21 luminous fillStyles
      expect(luminousBurnStyles.length).toBeGreaterThanOrEqual(21);
      for (const bg of surfaces) {
        const mRim = computeDualCr(burnTone0.rimColor, burnTone0.rimAlpha, bg);
        const mFleck = computeDualCr(burnTone0.fleckColor, burnTone0.fleckAlpha, bg);
        expect(mRim.crFloat, `burnZone rim over ${bg.label} float`).toBeGreaterThanOrEqual(3.05);
        expect(mRim.cr8Bit, `burnZone rim over ${bg.label} 8-bit`).toBeGreaterThanOrEqual(3.05);
        expect(mFleck.crFloat, `burnZone fleck over ${bg.label} float`).toBeGreaterThanOrEqual(3.05);
        expect(mFleck.cr8Bit, `burnZone fleck over ${bg.label} 8-bit`).toBeGreaterThanOrEqual(3.05);
        for (const fs of luminousBurnStyles) {
          const m = computeDualCr(fs.color, fs.alpha, bg);
          expect(
            m.crFloat,
            `burnZone t=${sampleTimeMs} fillStyle 0x${fs.color.toString(16)}@${fs.alpha.toFixed(4)} over ${bg.label} float`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            m.cr8Bit,
            `burnZone t=${sampleTimeMs} fillStyle 0x${fs.color.toString(16)}@${fs.alpha.toFixed(4)} over ${bg.label} 8-bit`,
          ).toBeGreaterThanOrEqual(3.05);
        }
        for (const tri of gBurn.triangles) {
          if (
            BURN_DARK_CHAR_HEXES.has(tri.color) ||
            (tri.color === burnTone0.rimColor && tri.alpha <= 0.14 + 1e-6)
          ) {
            continue;
          }
          const m = computeDualCr(tri.color, tri.alpha, bg);
          expect(
            m.crFloat,
            `burnZone t=${sampleTimeMs} tri 0x${tri.color.toString(16)}@${tri.alpha.toFixed(4)} over ${bg.label} float`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            m.cr8Bit,
            `burnZone t=${sampleTimeMs} tri 0x${tri.color.toString(16)}@${tri.alpha.toFixed(4)} over ${bg.label} 8-bit`,
          ).toBeGreaterThanOrEqual(3.05);
        }
      }
    }

    // 2. All 6 turretAimPreview deliveries across cool / warm / redline / overheated states
    const makeAimInput = (delivery: TurretDelivery, overrides: Partial<TurretAimPreviewInput>): TurretAimPreviewInput => {
      const def = Object.values(TURRET_BY_ID).find((d) => d.delivery === delivery)!;
      return {
        delivery,
        turretX: TURRET_X,
        turretY: TURRET_Y,
        aimX: 270,
        aimY: 420,
        aimAngle: -Math.PI / 2,
        roadLeft: ROAD_LEFT,
        roadRight: ROAD_RIGHT,
        topEngageY: TOP_ENGAGE_Y,
        defenseLineY: DEFENSE_LINE_Y,
        heatRatio: 0.1,
        heatSpreadRad: (def.stats.heatSpreadDeg * Math.PI) / 360,
        range: def.stats.range,
        optimalRangeMax: def.stats.optimalRangeMax,
        blastRadius: def.stats.blastRadius,
        inRedline: false,
        overheated: false,
        flashVisible: false,
        flashIntensity: 0,
        timeMs: 0,
        ...overrides,
      };
    };

    const states = [
      { label: 'cool', heatRatio: 0.1, inRedline: false, overheated: false },
      { label: 'warm', heatRatio: 0.55, inRedline: false, overheated: false },
      { label: 'redline', heatRatio: 0.8, inRedline: true, overheated: false },
      { label: 'overheated', heatRatio: 1.0, inRedline: false, overheated: true },
    ] as const;

    for (const delivery of TURRET_DELIVERIES) {
      for (const st of states) {
        const g0 = new SpyGraphics();
        drawTurretAimPreview(g0, makeAimInput(delivery, st));
        expect(g0.triangles.length).toBeGreaterThan(0);
        for (const tri of g0.triangles) {
          for (const bg of surfaces) {
            const m = computeDualCr(tri.color, tri.alpha, bg);
            expect(
              m.crFloat,
              `${delivery}:${st.label} 0x${tri.color.toString(16)}@${tri.alpha} over ${bg.label} float`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m.cr8Bit,
              `${delivery}:${st.label} 0x${tri.color.toString(16)}@${tri.alpha} over ${bg.label} 8-bit`,
            ).toBeGreaterThanOrEqual(3.05);
          }
        }
      }
    }
  });

  it('P1-3: wrapCjkText() never splits UTF-16 surrogate pairs (emoji 🔥 or CJK Ext B 𠀀) across line wrap boundaries', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    try {
      const wrapCb = s.upgradeDetailBody.style.wordWrap?.callback;
      const wrapW = s.upgradeDetailBody.style.wordWrap?.width ?? 420;
      expect(typeof wrapCb).toBe('function');

      // Measure 10px per UTF-16 code unit so padding to (wrapW - 10) lands the wrap boundary
      // right between the high surrogate (\uD83D / \uD840) and low surrogate (\uDD25 / \uDC00).
      const fakeTextObj = {
        context: {
          measureText: (str: string) => ({ width: str.length * 10 }),
        },
      };
      const prefixChars = Math.max(1, Math.floor(wrapW / 10) - 1);
      const prefix = '灰'.repeat(prefixChars);

      const cases = [
        `${prefix}🔥高热弹幕`,
        `${prefix}\uD840\uDC00扩展汉字`,
        `${prefix}🔥🔥双火焰测试`,
      ];

      for (const input of cases) {
        const wrapped = wrapCb!(input, fakeTextObj);
        const lines = wrapped.split('\n');
        expect(lines.length).toBeGreaterThanOrEqual(2);
        for (const line of lines) {
          expect(hasLoneSurrogate(line), `lone surrogate in line: ${JSON.stringify(line)}`).toBe(false);
        }
        // Round-trip removing inserted newlines preserves every astral character intact
        expect(wrapped.replace(/\n/g, '')).toBe(input);
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('P2-1: drag-cancelling a touch button in Showcase or Armory clears touchArmoryDownPointerId so Finger 2 can immediately aim or press buttons while Finger 1 stays down', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 250,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneProbe;
    try {
      // --- Part A: Turret Showcase ---
      s.openArmory(0);
      s.openTurretShowcase('ridgebreaker');
      expect(scene.getTurretShowcaseState().open).toBe(true);

      const closeCx = SHOWCASE_CLOSE_BTN.x + SHOWCASE_CLOSE_BTN.w * 0.5;
      const closeCy = SHOWCASE_CLOSE_BTN.y + SHOWCASE_CLOSE_BTN.h * 0.5;
      const laneRightX = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w * 0.82;
      const laneMidY = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h * 0.45;
      const aimBefore = scene.getTurretShowcaseState().aimAngle;

      // Finger #1 presses SHOWCASE_CLOSE_BTN, then drags > 28px off while remaining held down
      s.input.emit('pointerdown', makePointer(1, closeCx, closeCy, true, true, 1));
      expect(s.touchArmoryDownPointerId).toBe(1);
      expect(s.touchArmoryPressedTargetId).toBe('showcase_close');

      s.input.emit('pointermove', makePointer(1, closeCx - 60, closeCy - 60, true, true, 1));
      expect(s.touchArmoryDownPointerId).toBeNull();
      expect(s.touchArmoryDownTargetId).toBeNull();
      expect(s.touchArmoryPressedTargetId).toBeNull();

      // While Finger #1 stays down, Finger #2 touches SHOWCASE_LANE_RECT and immediately acquires manual aim
      s.input.emit('pointerdown', makePointer(2, laneRightX, laneMidY, true, true, 2));
      expect(s.touchShowcaseAimPointerId).toBe(2);
      expect(scene.getTurretShowcaseState().aimAngle).not.toBeCloseTo(aimBefore, 3);
      s.input.emit('pointerup', makePointer(2, laneRightX, laneMidY, true, false, 2));
      expect(s.touchShowcaseAimPointerId).toBeNull();

      // Finger #1 drifting back onto SHOWCASE_CLOSE_BTN and releasing MUST STILL NOT close Showcase!
      s.input.emit('pointermove', makePointer(1, closeCx, closeCy, true, true, 1));
      s.input.emit('pointerup', makePointer(1, closeCx, closeCy, true, false, 1));
      expect(scene.getTurretShowcaseState().open).toBe(true);

      // Cleanly close Showcase via Finger #3
      s.input.emit('pointerdown', makePointer(3, closeCx, closeCy, true, true, 3));
      s.input.emit('pointerup', makePointer(3, closeCx, closeCy, true, false, 3));
      expect(scene.getTurretShowcaseState().open).toBe(false);

      // --- Part B: Normal Armory ---
      // Clear post-close anti-misclick lock (ARMORY_POINTER_INPUT_LOCK_MS) via clamped 50ms ticks
      for (let i = 0; i < 8; i += 1) {
        nowClockMs += 50;
        scene.update(nowClockMs, 50);
      }
      expect(s.armoryOpen).toBe(true);
      const ashBefore = scene.getMetaStore().getState().ash;

      // Finger #10 presses bonus:0 (147, 634, cost 20), drags > 28px off while staying down
      s.input.emit('pointerdown', makePointer(10, 147, 634, true, true, 10));
      expect(s.touchArmoryDownPointerId).toBe(10);
      expect(s.touchArmoryDownTargetId).toBe('bonus:0');

      s.input.emit('pointermove', makePointer(10, 210, 634, true, true, 10));
      expect(s.touchArmoryDownPointerId).toBeNull();
      expect(s.touchArmoryDownTargetId).toBeNull();
      expect(s.touchArmoryPressedTargetId).toBeNull();

      // While Finger #10 stays down, Finger #11 immediately presses & confirms bonus:0 cleanly
      s.input.emit('pointerdown', makePointer(11, 147, 634, true, true, 11));
      expect(s.touchArmoryDownPointerId).toBe(11);
      expect(s.touchArmoryPressedTargetId).toBe('bonus:0');
      s.input.emit('pointerup', makePointer(11, 147, 634, true, false, 11));
      expect(scene.getMetaStore().getState().ash).toBe(ashBefore - 20);

      // Finger #10 drifting back onto (147, 634) & lifting MUST NOT spend Ash a second time
      s.input.emit('pointermove', makePointer(10, 147, 634, true, true, 10));
      s.input.emit('pointerup', makePointer(10, 147, 634, true, false, 10));
      expect(scene.getMetaStore().getState().ash).toBe(ashBefore - 20);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('P2-2 / P1-A: stray non-touch pen/mouse pointercancel does NOT abort active desktop mouse fire, while genuine desktop mouse pointercancel (W3C pointerId=1 vs Phaser MouseEvent id=0) ALWAYS clears fire cleanly both with & without canvas DOM pointerdown', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const emitCanvasEvent = (eventName: string, ev?: unknown): void => {
      const set = s.canvasListeners.get(eventName);
      if (!set) return;
      for (const fn of [...set]) {
        fn(ev);
      }
    };
    try {
      s.startNewRun(20261209);
      expect(s.touchTracker.isTouchModeActive()).toBe(false);

      // Case A: Real Phaser 3.90 browser flow — canvas receives W3C DOM pointerdown(mouse, pointerId=1),
      // while Phaser MouseManager delivers a MouseEvent (event.pointerId === undefined -> pointer.id === 0).
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 1 });
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true)); // no event.pointerId -> id=0
      expect(s.touchTracker.isTouchModeActive()).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(true);
      expect(s.pointerDownLeft).toBe(true);

      // Stray pen pointercancel (7) and stray mouse pointercancel (9) must be ignored
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 7 });
      expect(s.pointerDownLeft).toBe(true);
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 9 });
      expect(s.pointerDownLeft).toBe(true);

      // Genuine desktop mouse pointercancel (pointerId=1) MUST clear fire & Phaser fallback id=0 cleanly
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // Case B: Headless MouseEvent flow WITHOUT canvas DOM pointerdown (activePointerIds={0}, no tracked DOM pointer IDs):
      // stray pen pointercancel (7) must be ignored, while genuine mouse pointercancel (1) MUST NOT get stuck!
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      expect(s.activePointerIds.has(0)).toBe(true);
      expect(s.pointerDownLeft).toBe(true);

      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 7 });
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);

      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // Case C: Headless test passing synthetic event.pointerId=1 directly on Phaser pointerdown
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true, 1));
      expect(s.activePointerIds.has(1)).toBe(true);
      expect(s.pointerDownLeft).toBe(true);
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 7 });
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 9 });
      expect(s.pointerDownLeft).toBe(true);
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(1)).toBe(false);

      // Case D: Normal DOM pointerup removes tracked DOM pointerId so stale ID cannot linger
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 12 });
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      emitWindowEvent('pointerup', { pointerType: 'mouse', pointerId: 12 });
      s.input.emit('pointerup', makePointer(0, 270, 420, false, false));
      expect(s.pointerDownLeft).toBe(false);
    } finally {
      s.events.emit('shutdown');
    }

    // Listener cleanup check: shutdown removes both canvas pointerdown & window pointerup cleanly
    expect(s.canvasListeners.get('pointerdown')?.size ?? 0).toBe(0);
    expect(windowListeners.get('pointerup')?.size ?? 0).toBe(0);
  });

  it('Audit P1-1: unaccepted mouse/pen canvas pointerdown during active touch mode or pending touch taps cannot let window.pointercancel bypass touch guards or wipe pillPointerCaptured / suppressLeftFireUntilRelease', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const emitCanvasEvent = (eventName: string, ev?: unknown): void => {
      const set = s.canvasListeners.get(eventName);
      if (!set) return;
      for (const fn of [...set]) {
        fn(ev);
      }
    };
    try {
      s.startNewRun(20261210);

      // 1a. Active touch UI capture on top HUD band (y < 66) -> pillPointerCaptured=true, touchMode=true
      s.input.emit('pointerdown', makePointer(10, 270, 30, true, true, 10));
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      expect(s.pillPointerCaptured).toBe(true);

      // Stray pen/mouse canvas pointerdown + window pointercancel while touch is active MUST NOT wipe pillPointerCaptured
      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 5 });
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 5 });
      expect(s.pillPointerCaptured).toBe(true);

      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 1 });
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true)); // ignored by touch mode
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pillPointerCaptured).toBe(true);

      s.input.emit('pointerup', makePointer(10, 270, 30, true, false, 10));

      // 1b. Pending touch tap on Upgrade card -> suppressLeftFireUntilRelease=true, touchUpgradeDownPointerId=11
      s.sim.phase = 'upgrade';
      s.sim.upgradeChoices = [
        {
          id: 'u1',
          name: '热熔膛线',
          category: '炮体改造',
          summary: '提升伤害',
          kind: 'rule_card',
        },
      ] as unknown as SimState['upgradeChoices'];
      for (let i = 0; i < 8; i += 1) {
        nowClockMs += 50;
        scene.update(nowClockMs, 50);
      }
      s.input.emit('pointerdown', makePointer(11, 270, 280, true, true, 11));
      expect(s.touchUpgradeDownPointerId).toBe(11);
      expect(s.suppressLeftFireUntilRelease).toBe(true);

      // Stray mouse canvas pointerdown (rejected by hasPendingTouchTap) + window pointercancel MUST NOT wipe suppressLeftFireUntilRelease
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 2 });
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 2 });
      expect(s.suppressLeftFireUntilRelease).toBe(true);
      expect(s.touchUpgradeDownPointerId).toBe(11);

      // Cleanly cancel pending upgrade touch
      s.input.emit('pointerup', makePointer(11, 480, 280, true, false, 11));

      // 1c. Quiet-window touch mode (no finger down, no pending tap, touchTracker.isTouchModeActive() === true):
      // unaccepted canvas mouse pointerdown + window pointercancel MUST NOT bypass touch guards or wipe flags
      s.pillPointerCaptured = true;
      s.suppressLeftFireUntilRelease = true;
      expect(s.touchTracker.isTouchModeActive()).toBe(true);
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 3 });
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 3 });
      expect(s.pillPointerCaptured).toBe(true);
      expect(s.suppressLeftFireUntilRelease).toBe(true);

      // 1d. Active touch aim firing in combat: stray mouse/pen canvas pointerdown + window pointercancel MUST NOT stop touch fire
      s.sim.phase = 'combat';
      s.pillPointerCaptured = false;
      s.suppressLeftFireUntilRelease = false;
      s.input.emit('pointerdown', makePointer(12, 270, 420, true, true, 12));
      expect(s.pointerDownLeft).toBe(true);
      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 4 });
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 4 });
      expect(s.pointerDownLeft).toBe(true);
      s.input.emit('pointerup', makePointer(12, 270, 420, true, false, 12));
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('Audit P1-2: genuine desktop mouse pointercancel (pointerId=1) is NEVER dropped when a 2nd unaccepted non-touch pointer (letterbox pen 5 or stale canvas pointerdown) is present', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const emitCanvasEvent = (eventName: string, ev?: unknown): void => {
      const set = s.canvasListeners.get(eventName);
      if (!set) return;
      for (const fn of [...set]) {
        fn(ev);
      }
    };
    try {
      s.startNewRun(20261211);
      expect(s.touchTracker.isTouchModeActive()).toBe(false);

      // Subcase A: Active desktop mouse (canvas pointerId=1, Phaser MouseEvent id=0),
      // then letterbox pen (pointerId=5) hits canvas out-of-bounds and is rejected by Phaser.
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 1 });
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);

      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 5 });
      s.input.emit('pointerdown', makePointer(0, -40, 420, false, true, 5)); // letterbox -> rejected

      // Unaccepted pen 5 cancelling MUST NOT interrupt desktop mouse fire
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 5 });
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);

      // Another unaccepted pen 6 sits down on letterbox (no cancel/up yet) while genuine mouse 1 cancels
      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 6 });
      s.input.emit('pointerdown', makePointer(0, -40, 420, false, true, 6));
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // Subcase B: Stale unaccepted canvas DOM pointerdown (pen 8) precedes desktop mouse 1,
      // then mouse 1 cancels — MUST clear fire cleanly without getting stuck
      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 8 });
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 1 });
      s.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);

      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('Audit P1-4: drag-cancelling a touch tap on Settlement modal (defeat/victory) clears touchSettlementDownPointerId so Finger 2 can immediately tap buttons while Finger 1 stays down', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({
      ash: 100,
      unlockedTurretIds: ['ashrain'],
      selectedTurretId: 'ashrain',
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    scene.create();
    const s = scene as unknown as SceneProbe;
    try {
      const ctaCx = SETTLEMENT_CTA_BTN.x + SETTLEMENT_CTA_BTN.w * 0.5;
      const ctaCy = SETTLEMENT_CTA_BTN.y + SETTLEMENT_CTA_BTN.h * 0.5;
      const restartCx = SETTLEMENT_QUICK_RESTART_BTN.x + SETTLEMENT_QUICK_RESTART_BTN.w * 0.5;
      const restartCy = SETTLEMENT_QUICK_RESTART_BTN.y + SETTLEMENT_QUICK_RESTART_BTN.h * 0.5;

      // --- Part A: defeat settlement — Finger 1 drags off CTA, Finger 2 immediately taps Quick Restart ---
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 4, kills: 100, score: 1200 },
      ]);
      for (let i = 0; i < 8; i += 1) {
        nowClockMs += 50;
        scene.update(nowClockMs, 50);
      }
      const simBefore = s.sim;

      s.input.emit('pointerdown', makePointer(1, ctaCx, ctaCy, true, true, 1));
      expect(s.touchSettlementDownPointerId).toBe(1);
      expect(s.touchSettlementDownTargetId).toBe('cta');
      expect(s.touchSettlementPressedTargetId).toBe('cta');

      // Drag > 28px off while remaining held down -> MUST clear pointerId too
      s.input.emit('pointermove', makePointer(1, ctaCx + 60, ctaCy, true, true, 1));
      expect(s.touchSettlementDownPointerId).toBeNull();
      expect(s.touchSettlementDownTargetId).toBeNull();
      expect(s.touchSettlementPressedTargetId).toBeNull();

      // While Finger 1 stays held, Finger 2 taps Quick Restart and immediately restarts
      s.input.emit('pointerdown', makePointer(2, restartCx, restartCy, true, true, 2));
      expect(s.touchSettlementDownPointerId).toBe(2);
      expect(s.touchSettlementDownTargetId).toBe('restart');
      s.input.emit('pointerup', makePointer(2, restartCx, restartCy, true, false, 2));
      expect(s.sim).not.toBe(simBefore);
      expect(s.sim.phase).toBe('combat');

      // Finger 1 drifting back & lifting must not open Armory
      s.input.emit('pointermove', makePointer(1, ctaCx, ctaCy, true, true, 1));
      s.input.emit('pointerup', makePointer(1, ctaCx, ctaCy, true, false, 1));
      expect(s.armoryOpen).toBe(false);

      // --- Part B: victory settlement — Finger 3 drags off Quick Restart, Finger 4 taps CTA to open Armory ---
      s.sim.phase = 'victory';
      s.consumeSimEvents([
        { type: 'run_end', tick: 600, outcome: 'victory', finalTide: 8, kills: 240, score: 4200 },
      ]);
      // Skip climax victory outro hold into interactive settlement
      for (let i = 0; i < 80; i += 1) {
        nowClockMs += 50;
        scene.update(nowClockMs, 50);
      }
      const simVictory = s.sim;

      s.input.emit('pointerdown', makePointer(3, restartCx, restartCy, true, true, 3));
      expect(s.touchSettlementDownPointerId).toBe(3);
      expect(s.touchSettlementDownTargetId).toBe('restart');

      s.input.emit('pointermove', makePointer(3, restartCx + 60, restartCy, true, true, 3));
      expect(s.touchSettlementDownPointerId).toBeNull();
      expect(s.touchSettlementDownTargetId).toBeNull();
      expect(s.touchSettlementPressedTargetId).toBeNull();

      s.input.emit('pointerdown', makePointer(4, ctaCx, ctaCy, true, true, 4));
      expect(s.touchSettlementDownPointerId).toBe(4);
      expect(s.touchSettlementDownTargetId).toBe('cta');
      s.input.emit('pointerup', makePointer(4, ctaCx, ctaCy, true, false, 4));
      expect(s.armoryOpen).toBe(true);
      expect(s.sim).toBe(simVictory);

      // Finger 3 drifting back & lifting must not restart
      s.input.emit('pointermove', makePointer(3, restartCx, restartCy, true, true, 3));
      s.input.emit('pointerup', makePointer(3, restartCx, restartCy, true, false, 3));
      expect(s.sim).toBe(simVictory);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('Audit P2-2: wrapCjkText() preserves emoji variation selectors (⚠️/🛡️), combining marks, skin-tone modifiers, ZWJ sequences, and atomic ASCII runs in both Intl.Segmenter and fallback modes', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    try {
      const wrapCb = s.upgradeDetailBody.style.wordWrap?.callback;
      const wrapW = s.upgradeDetailBody.style.wordWrap?.width ?? 420;
      expect(typeof wrapCb).toBe('function');

      const fakeTextObj = {
        context: {
          measureText: (str: string) => ({ width: str.length * 10 }),
        },
      };

      const runCases = (modeLabel: string): void => {
        const makePrefix = (leaveCodeUnits: number) =>
          '灰'.repeat(Math.max(1, Math.floor(wrapW / 10) - leaveCodeUnits));

        const graphemeCases: ReadonlyArray<{ readonly label: string; readonly cluster: string; readonly input: string }> = [
          { label: 'VS16 warning ⚠️', cluster: '\u26A0\uFE0F', input: `${makePrefix(1)}\u26A0\uFE0F警告触发` },
          { label: 'astral VS16 shield 🛡️', cluster: '\uD83D\uDEE1\uFE0F', input: `${makePrefix(2)}\uD83D\uDEE1\uFE0F护盾强化` },
          { label: 'Latin combining mark é', cluster: 'e\u0301', input: `${makePrefix(1)}e\u0301组合音标` },
          { label: 'CJK combining mark あ゙', cluster: 'あ\u3099', input: `${makePrefix(1)}あ\u3099浊点测试` },
          { label: 'skin-tone modifier 👍🏽', cluster: '\u{1F44D}\u{1F3FD}', input: `${makePrefix(2)}\u{1F44D}\u{1F3FD}肤色测试` },
          { label: 'ZWJ sequence 👨‍🚀 (pre-ZWJ boundary)', cluster: '\u{1F468}\u200D\u{1F680}', input: `${makePrefix(2)}\u{1F468}\u200D\u{1F680}太空人` },
          { label: 'ZWJ sequence 👨‍🚀 (post-ZWJ boundary)', cluster: '\u{1F468}\u200D\u{1F680}', input: `${makePrefix(3)}\u{1F468}\u200D\u{1F680}太空人` },
          { label: 'VS16+ZWJ rainbow flag 🏳️‍🌈', cluster: '\u{1F3F3}\uFE0F\u200D\u{1F308}', input: `${makePrefix(3)}\u{1F3F3}\uFE0F\u200D\u{1F308}旗帜` },
        ];

        for (const c of graphemeCases) {
          const wrapped = wrapCb!(c.input, fakeTextObj);
          const lines = wrapped.split('\n');
          expect(lines.length, `${modeLabel} ${c.label} should wrap`).toBeGreaterThanOrEqual(2);
          expect(wrapped.replace(/\n/g, ''), `${modeLabel} ${c.label} round-trip`).toBe(c.input);
          expect(
            lines.some((line) => line.includes(c.cluster)),
            `${modeLabel} ${c.label} split cluster across lines: ${JSON.stringify(lines)}`,
          ).toBe(true);
          for (const line of lines) {
            expect(hasLoneSurrogate(line), `${modeLabel} ${c.label} lone surrogate`).toBe(false);
            expect(line.startsWith('\uFE0F'), `${modeLabel} ${c.label} orphan VS16`).toBe(false);
            expect(line.startsWith('\u200D'), `${modeLabel} ${c.label} leading ZWJ`).toBe(false);
            expect(line.endsWith('\u200D'), `${modeLabel} ${c.label} trailing ZWJ`).toBe(false);
          }
        }

        // Verify atomic ASCII runs (+30%, 1.12x, -1, 12°) remain unbroken across wrap boundary
        const asciiRuns = ['+30%', '1.12x', '-1', '12°'] as const;
        for (const run of asciiRuns) {
          const input = `${makePrefix(Math.max(1, run.length - 1))}${run}射速`;
          const wrapped = wrapCb!(input, fakeTextObj);
          const lines = wrapped.split('\n');
          expect(lines.length, `${modeLabel} ASCII ${run} should wrap`).toBeGreaterThanOrEqual(2);
          expect(
            lines.some((line) => line.includes(run)),
            `${modeLabel} ASCII ${run} split across lines: ${JSON.stringify(lines)}`,
          ).toBe(true);
        }
      };

      // Mode 1: Native Intl.Segmenter
      runCases('Intl.Segmenter');

      // Mode 2: Fallback path when Intl.Segmenter is unavailable
      const intlObj = Intl as unknown as { Segmenter?: typeof Intl.Segmenter };
      const savedSegmenter = intlObj.Segmenter;
      try {
        intlObj.Segmenter = undefined;
        runCases('Fallback');
      } finally {
        intlObj.Segmenter = savedSegmenter;
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('R1 P1-A / P1-B / P2-1: chorded LMB+RMB mouse flows preserve fallbackMouseDomPointerId & activePointerIds across stray pen canvas pointerdown, RMB release, and touch/buttons!=0 DOM pointerup', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const emitCanvasEvent = (eventName: string, ev?: unknown): void => {
      const set = s.canvasListeners.get(eventName);
      if (!set) return;
      for (const fn of [...set]) {
        fn(ev);
      }
    };
    const makeChordPointer = (
      id: number,
      x: number,
      y: number,
      button: 0 | 2,
      leftDown: boolean,
      rightDown: boolean,
      eventPointerId?: number,
    ) => ({
      id,
      x,
      y,
      button,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      ...(eventPointerId !== undefined
        ? { event: { pointerId: eventPointerId, pointerType: 'mouse' } }
        : {}),
      isDown: leftDown || rightDown,
      leftButtonDown: () => leftDown,
      rightButtonDown: () => rightDown,
    });
    try {
      s.startNewRun(20261210);

      // --- Part A (P1-A): LMB held (DOM id=1) + stray pen canvas pointerdown (id=5) + chorded RMB press ---
      emitCanvasEvent('pointerdown', { pointerType: 'mouse', pointerId: 1, isPrimary: true });
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 0, true, false));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);

      // Stray pen hits canvas while LMB stays held (even if primary), followed by chorded RMB press (no new DOM pointerdown)
      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 5, isPrimary: true });
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 2, true, true));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.pointerDownRight).toBe(true);

      // Stray pen pointercancel(5) MUST NOT abort active LMB/RMB chord
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 5 });
      expect(s.pointerDownLeft).toBe(true);
      expect(s.pointerDownRight).toBe(true);

      // --- Part C (P2-1): touch pointerup or buttons !== 0 pointerup with id=1 MUST NOT wipe tracked mouse id=1 ---
      emitWindowEvent('pointerup', { pointerType: 'touch', pointerId: 1, buttons: 0 });
      emitWindowEvent('pointerup', { pointerType: 'mouse', pointerId: 1, buttons: 1 });

      // Genuine mouse pointercancel(1) MUST STILL match and clear both LMB & RMB cleanly!
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
      expect(s.pointerDownRight).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // --- Part B (P1-B): Headless LMB held -> RMB down -> RMB up (LMB still held!) preserves activePointerIds(0) ---
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 0, true, false));
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 2, true, true));
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 2, true, false));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.pointerDownRight).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(true);

      // Stray pen pointercancel(7) in headless flow MUST be ignored because activePointerIds still has 0
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 7 });
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);

      // Releasing final LMB clears activePointerIds(0)
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 0, false, false));
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // Non-primary canvas pointerdown (isPrimary === false) must not even prime pendingCanvasDomPointerId
      emitCanvasEvent('pointerdown', { pointerType: 'pen', pointerId: 9, isPrimary: false });
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 0, true, false));
      emitWindowEvent('pointercancel', { pointerType: 'pen', pointerId: 9 });
      expect(s.pointerDownLeft).toBe(true);
      emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 1 });
      expect(s.pointerDownLeft).toBe(false);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('Audit F2: partial chorded RMB click+release while LMB is held preserves HUD pill / Top HUD UI capture (no live fire or aim-snap) AND keeps combat touchTracker aim tracking intact', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const makeChordPointer = (
      id: number,
      x: number,
      y: number,
      button: 0 | 2,
      leftDown: boolean,
      rightDown: boolean,
    ) => ({
      id,
      x,
      y,
      button,
      wasTouch: false,
      wasCanceled: false,
      pointerType: 'mouse',
      isDown: leftDown || rightDown,
      leftButtonDown: () => leftDown,
      rightButtonDown: () => rightDown,
    });
    try {
      s.startNewRun(20261210);
      expect(s.touchTracker.isTouchModeActive()).toBe(false);

      // --- Case A: Hold LMB on FLASH_PILL (509, 933), click+release RMB while LMB stays held ---
      s.input.emit('pointermove', makeChordPointer(0, 270, 420, 0, false, false));
      expect(s.aimX).toBe(270);
      expect(s.aimY).toBe(420);

      s.input.emit('pointerdown', makeChordPointer(0, 509, 933, 0, true, false));
      expect(s.pillPointerCaptured).toBe(true);
      expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
      expect(s.pointerDownLeft).toBe(false);

      // Click & release RMB while LMB stays held on FLASH_PILL
      s.input.emit('pointerdown', makeChordPointer(0, 509, 933, 2, true, true));
      s.input.emit('pointerup', makeChordPointer(0, 509, 933, 2, true, false));
      expect(s.pillPointerCaptured, 'FLASH_PILL: pillPointerCaptured stays true on RMB release').toBe(true);
      expect(s.touchTracker.isUiPointerCaptured(0), 'FLASH_PILL: UI capture stays true on RMB release').toBe(true);
      expect(s.pointerDownLeft, 'FLASH_PILL: must NOT hijack into live turret fire').toBe(false);
      expect(s.pointerDownRight).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(true);

      // Hover/drag move while LMB stays held MUST NOT aim-snap to pill or start firing
      s.input.emit('pointermove', makeChordPointer(0, 509, 933, 0, true, false));
      s.input.emit('pointermove', makeChordPointer(0, 460, 880, 0, true, false));
      expect(s.aimX, 'FLASH_PILL: no aimX snap').toBe(270);
      expect(s.aimY, 'FLASH_PILL: no aimY snap').toBe(420);
      expect(s.pointerDownLeft, 'FLASH_PILL: still no fire during held drag').toBe(false);
      expect(s.pillPointerCaptured).toBe(true);

      // Final LMB release cleanly clears UI capture
      s.input.emit('pointerup', makeChordPointer(0, 460, 880, 0, false, false));
      expect(s.pillPointerCaptured).toBe(false);
      expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
      expect(s.pointerDownLeft).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // --- Case B: Hold LMB on Top HUD (200, 30), click+release RMB while LMB stays held ---
      s.input.emit('pointermove', makeChordPointer(0, 270, 420, 0, false, false));
      expect(s.aimX).toBe(270);
      expect(s.aimY).toBe(420);

      s.input.emit('pointerdown', makeChordPointer(0, 200, 30, 0, true, false));
      expect(s.pillPointerCaptured).toBe(true);
      expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
      expect(s.pointerDownLeft).toBe(false);

      s.input.emit('pointerdown', makeChordPointer(0, 200, 30, 2, true, true));
      s.input.emit('pointerup', makeChordPointer(0, 200, 30, 2, true, false));
      expect(s.pillPointerCaptured, 'Top HUD: pillPointerCaptured stays true on RMB release').toBe(true);
      expect(s.touchTracker.isUiPointerCaptured(0), 'Top HUD: UI capture stays true on RMB release').toBe(true);
      expect(s.pointerDownLeft, 'Top HUD: must NOT hijack into live turret fire').toBe(false);
      expect(s.activePointerIds.has(0)).toBe(true);

      s.input.emit('pointermove', makeChordPointer(0, 200, 30, 0, true, false));
      s.input.emit('pointermove', makeChordPointer(0, 220, 48, 0, true, false));
      expect(s.aimX, 'Top HUD: no aimX snap').toBe(270);
      expect(s.aimY, 'Top HUD: no aimY snap').toBe(420);
      expect(s.pointerDownLeft).toBe(false);

      s.input.emit('pointerup', makeChordPointer(0, 220, 48, 0, false, false));
      expect(s.pillPointerCaptured).toBe(false);
      expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);

      // --- Case C: Hold LMB in combat (270, 420), click+release RMB while LMB stays held ---
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 0, true, false));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.touchTracker.getAimPointerId()).toBe(0);

      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 2, true, true));
      expect(s.pointerDownRight).toBe(true);
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 2, true, false));
      expect(s.pointerDownLeft, 'Combat chord RMB release keeps LMB fire active').toBe(true);
      expect(s.pointerDownRight).toBe(false);
      expect(s.activePointerIds.has(0), 'Combat chord RMB release keeps activePointerIds(0)').toBe(true);
      expect(s.touchTracker.isAimPointerActive(), 'Combat chord RMB release keeps touchTracker aim active').toBe(true);
      expect(s.touchTracker.getAimPointerId(), 'Combat chord RMB release keeps touchTracker aimPointerId=0').toBe(0);

      // Subsequent combat drag updates touchTracker aim point smoothly
      s.input.emit('pointermove', makeChordPointer(0, 315, 360, 0, true, false));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.touchTracker.getAimPointerId()).toBe(0);
      expect(s.touchTracker.getLastAimPoint()).toEqual({ x: 315, y: 360 });
      expect(s.aimX).toBe(315);
      expect(s.aimY).toBe(360);

      // Releasing LMB FIRST while holding RMB must stop firing and NOT phantom-refire on subsequent RMB drag
      s.input.emit('pointerdown', makeChordPointer(0, 315, 360, 2, true, true));
      s.input.emit('pointerup', makeChordPointer(0, 315, 360, 0, false, true));
      expect(s.pointerDownLeft).toBe(false);
      expect(s.pointerDownRight).toBe(true);
      expect(s.activePointerIds.has(0)).toBe(true);
      s.input.emit('pointermove', makeChordPointer(0, 330, 350, 2, false, true));
      expect(s.pointerDownLeft, 'RMB-only drag after LMB release must stay non-firing').toBe(false);
      expect(s.pointerDownRight).toBe(true);

      // Final RMB release clears all state
      s.input.emit('pointerup', makeChordPointer(0, 330, 350, 2, false, false));
      expect(s.pointerDownLeft).toBe(false);
      expect(s.pointerDownRight).toBe(false);
      expect(s.activePointerIds.has(0)).toBe(false);
      expect(s.touchTracker.isAimPointerActive()).toBe(false);

      // --- Case D (R1 P1-2): Modal-suppressed chorded LMB+RMB MUST stay suppressed on partial RMB release ---
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 0, true, false));
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 2, true, true));
      expect(s.pointerDownLeft).toBe(true);
      expect(s.pointerDownRight).toBe(true);
      s.touchTracker.beginModalSession(nowClockMs);
      s.pointerDownLeft = false;
      expect(s.touchTracker.isPointerSuppressed(0)).toBe(true);
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 2, true, false));
      expect(s.pointerDownLeft, 'R1 P1-2: partial RMB release must respect isPointerSuppressed(0)').toBe(false);
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 0, false, false));
      expect(s.touchTracker.isPointerSuppressed(0)).toBe(false);

      // --- Case E (R1 P2-1): Hybrid mouse LMB+RMB + Touch Finger #1 -> releasing mouse LMB while holding RMB promotes Touch Finger #1 aim & keeps firing ---
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 0, true, false));
      s.input.emit('pointerdown', makeChordPointer(0, 270, 420, 2, true, true));
      s.input.emit('pointerdown', makePointer(11, 180, 390, true, true, 11));
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 0, false, true));
      expect(s.touchTracker.getAimPointerId(), 'R1 P2-1: touch finger 11 promoted to aim').toBe(11);
      expect(s.pointerDownLeft, 'R1 P2-1: promoted touch aim keeps firing').toBe(true);
      const promotedPt = s.touchTracker.getLastAimPoint();
      expect(s.aimX).toBe(promotedPt.x);
      expect(s.aimY).toBe(promotedPt.y);
      expect(s.aimX).toBe(180);
      expect(s.aimY).toBeLessThan(390);
      s.input.emit('pointerup', makePointer(11, 180, 390, true, false, 11));
      s.input.emit('pointerup', makeChordPointer(0, 270, 420, 2, false, false));

      // --- Case F (Stack Audit P1-1): Pen (id=1, non-touch) primary aim + Mouse (id=0, non-touch) secondary aim + chorded LMB release while RMB stays held ---
      nowClockMs += 600; // clear touch quiet window after Case E
      s.input.emit('pointerdown', makeChordPointer(1, 220, 400, 0, true, false));
      expect(s.touchTracker.getAimPointerId()).toBe(1);
      s.input.emit('pointerdown', makeChordPointer(0, 290, 420, 0, true, false));
      s.input.emit('pointerdown', makeChordPointer(0, 290, 420, 2, true, true));
      // Mouse releases LMB while holding RMB -> MUST leave secondaryAimPointers cleanly!
      s.input.emit('pointerup', makeChordPointer(0, 290, 420, 0, false, true));
      expect(s.pointerDownRight).toBe(true);
      // Pen lifts -> stale mouse (with LMB already up!) MUST NOT be promoted to phantom fire!
      s.input.emit('pointerup', makeChordPointer(1, 220, 400, 0, false, false));
      expect(s.touchTracker.getAimPointerId(), 'Stack Audit P1-1: stale RMB-only mouse must not be promoted to aim').toBeNull();
      expect(s.pointerDownLeft, 'Stack Audit P1-1: must NOT phantom-fire when mouse LMB is already up').toBe(false);
      s.input.emit('pointerup', makeChordPointer(0, 290, 420, 2, false, false));
    } finally {
      s.events.emit('shutdown');
    }
  });
});
