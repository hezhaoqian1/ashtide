import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_FEEL_CONFIG } from '../src/render/config.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  PhaserDamageNumberRenderer,
  resolveCrispDamageNumberAlpha,
  resolveCritPlateInteriorFillScale,
} from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// Shared Constants & Geometry Helpers
// ---------------------------------------------------------------------------

const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16); // 0x0e1116
const COLOR_CRIT_PLATE_BG = Number.parseInt(PALETTE.damageNumber.critPlateBg.slice(1), 16); // 0x120d0a
const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16); // 0xffe066
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16); // 0xff6b2b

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
  readonly key: string;
}

interface RecordedPathOp {
  readonly order: number;
  readonly kind: 'fillPath' | 'stroke';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pts: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly key: string;
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function compositeOverHex(
  bgHex: number,
  layers: ReadonlyArray<{ readonly color: number; readonly alpha: number }>,
): { readonly opacity: number; readonly lumFloat: number; readonly lum8: number } {
  let r = (bgHex >>> 16) & 0xff;
  let g = (bgHex >>> 8) & 0xff;
  let b = bgHex & 0xff;
  let remain = 1;
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i]!;
    const a = Math.max(0, Math.min(1, layer.alpha));
    const fr = (layer.color >>> 16) & 0xff;
    const fg = (layer.color >>> 8) & 0xff;
    const fb = layer.color & 0xff;
    r = r * (1 - a) + fr * a;
    g = g * (1 - a) + fg * a;
    b = b * (1 - a) + fb * a;
    remain *= 1 - a;
  }
  return {
    opacity: 1 - remain,
    lumFloat: rgbLuminance(r, g, b),
    lum8: rgbLuminance(Math.round(r), Math.round(g), Math.round(b)),
  };
}

function pointInPolygon(
  px: number,
  py: number,
  pts: ReadonlyArray<{ readonly x: number; readonly y: number }>,
): boolean {
  if (pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x;
    const yi = pts[i]!.y;
    const xj = pts[j]!.x;
    const yj = pts[j]!.y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInTriangle(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  const d1 = (px - x1) * (y0 - y1) - (x0 - x1) * (py - y1);
  const d2 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
  const d3 = (px - x0) * (y2 - y0) - (x2 - x0) * (py - y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function isCritDarkColor(color: number): boolean {
  return color === COLOR_STROKE || color === COLOR_CRIT_PLATE_BG;
}

// ---------------------------------------------------------------------------
// Damage Number Mock Scene (WebGL + Canvas2D)
// ---------------------------------------------------------------------------

class RecordingCritGfx {
  readonly tris: RecordedTri[] = [];
  readonly pathOps: RecordedPathOp[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeWidth = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private pathPts: Array<{ readonly x: number; readonly y: number }> = [];
  private seq = 0;

  constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.check(x0, y0, x1, y1, x2, y2, this.fillColor, this.fillAlpha);
        this.tris.push({
          order: this.seq++,
          color: this.fillColor,
          alpha: this.fillAlpha,
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          key: [
            'tri',
            this.fillColor.toString(16),
            this.fillAlpha.toFixed(6),
            x0.toFixed(4),
            y0.toFixed(4),
            x1.toFixed(4),
            y1.toFixed(4),
            x2.toFixed(4),
            y2.toFixed(4),
          ].join('|'),
        });
        return this;
      };
    }
  }

  private check(...vals: readonly number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  clear(): this {
    this.tris.length = 0;
    this.pathOps.length = 0;
    this.pathPts.length = 0;
    this.seq = 0;
    return this;
  }

  setDepth(depth: number): this {
    this.check(depth);
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.strokeWidth = lineWidth;
    this.strokeColor = color;
    this.strokeAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.pathPts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.pathPts.push({ x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.pathPts.push({ x, y });
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.check(this.fillColor, this.fillAlpha);
    const pts = this.pathPts.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';');
    this.pathOps.push({
      order: this.seq++,
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      pts: [...this.pathPts],
      key: `fillPath|${this.fillColor.toString(16)}|${this.fillAlpha.toFixed(6)}|${pts}`,
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.check(this.strokeWidth, this.strokeColor, this.strokeAlpha);
    const pts = this.pathPts.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';');
    this.pathOps.push({
      order: this.seq++,
      kind: 'stroke',
      color: this.strokeColor,
      alpha: this.strokeAlpha,
      lineWidth: this.strokeWidth,
      pts: [...this.pathPts],
      key: `stroke|${this.strokeWidth.toFixed(4)}|${this.strokeColor.toString(16)}|${this.strokeAlpha.toFixed(6)}|${pts}`,
    });
    return this;
  }

  destroy(): void {
    // no-op
  }
}

interface MockDamageText {
  x: number;
  y: number;
  alpha: number;
  visible: boolean;
  text: string;
}

function createMockDamageScene(withFastTriangle: boolean): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingCritGfx;
  readonly critGfx: RecordingCritGfx;
  readonly texts: MockDamageText[];
} {
  const baseGfx = new RecordingCritGfx(withFastTriangle);
  const critGfx = new RecordingCritGfx(withFastTriangle);
  const texts: MockDamageText[] = [];
  let gfxIndex = 0;

  const scene = {
    time: { now: 0 },
    add: {
      graphics: () => (gfxIndex++ === 0 ? baseGfx : critGfx),
      text: (x: number, y: number, text: string) => {
        const state: MockDamageText = { x, y, alpha: 1, visible: true, text };
        texts.push(state);
        const obj = {
          get text() {
            return state.text;
          },
          setOrigin: () => obj,
          setDepth: () => obj,
          setVisible: (v: boolean) => {
            state.visible = v;
            return obj;
          },
          setPosition: (nx: number, ny: number) => {
            state.x = nx;
            state.y = ny;
            return obj;
          },
          setRotation: () => obj,
          setScale: () => obj,
          setAlpha: (a: number) => {
            state.alpha = a;
            return obj;
          },
          setText: (t: string) => {
            state.text = t;
            return obj;
          },
          setStyle: () => obj,
          setResolution: () => obj,
          destroy: () => {},
        };
        return obj;
      },
    },
  } as unknown as Phaser.Scene;

  return { scene, baseGfx, critGfx, texts };
}

function makeCritItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '320',
    damage: 320,
    tier: 'crit',
    x: 270,
    y: 360,
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    scale: 1,
    alpha: 1,
    ageMs: 20,
    lifetimeMs: 720,
    targetId: `e-${id}`,
    originX: 252,
    originY: 384,
    comboIndex: 0,
    boxWidth: 80,
    boxHeight: 40,
    tiltRad: -0.04,
    slashAlpha: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Hoisted Phaser Scene Mock for AshtideScene Target-2 Overheat Label Clamp
// ---------------------------------------------------------------------------

type ListenerFn = (...args: readonly unknown[]) => void;

const { MockSceneBase } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();

    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }

    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }

    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public exists(key: string): boolean {
      return this.keys.has(key);
    }
    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class MockGraphics {
    public depth = 0;
    public visible = true;
    public destroyed = false;
    private readonly textures: MockTextureManager;
    public constructor(textures: MockTextureManager) {
      this.textures = textures;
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
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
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
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  function estimateGlyphWidth(text: string): number {
    if (text.length === 0) return 0;
    let px = 4; // 4px stroke contribution
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      // CJK glyphs ~13px at 13px bold, ASCII digits/letters ~9px, spaces ~4px
      if (code >= 0x4e00 && code <= 0x9fff) px += 14;
      else if (code === 0x20) px += 4;
      else px += 10;
    }
    return px;
  }

  class MockDynamicWidthText {
    public x: number;
    public y: number;
    public text: string;
    public width: number;
    public height = 18;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockDynamicWidthText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: estimateGlyphWidth(s) }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.width = estimateGlyphWidth(text);
      const initialRes = style.resolution ?? 1;
      this.frame = { source: { resolution: initialRes } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: initialRes,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 14, descent: 4, fontSize: 18 };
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
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(next: string): this {
      this.text = next;
      this.width = estimateGlyphWidth(next);
      return this;
    }
    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }
    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') {
        this.style.strokeThickness = style.strokeThickness;
      }
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();
    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }
    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) set.delete(fn);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = new MockTextureManager();
    public readonly canvasTarget = new MockDomTarget();
    public readonly time = { now: 1000 };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        setBackgroundColor: (): void => {},
        setViewport: (): void => {},
        setOrigin: (): void => {},
        setZoom: (): void => {},
        setScroll: (x: number, y: number): void => {
          this.cameras.main.scrollX = x;
          this.cameras.main.scrollY = y;
        },
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => new MockGraphics(this.textures),
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockDynamicWidthText =>
        new MockDynamicWidthText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      activePointer: { x: TURRET_X, y: 360, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget, renderer: { type: 2 } };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    CANVAS: 1,
    WEBGL: 2,
    HEADLESS: 3,
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
  },
}));

import {
  AshtideScene,
  computeOverheatReticleLabelX,
  computeOverheatReticleLabelY,
} from '../src/game/AshtideScene.ts';

interface DynamicLabelLike {
  x: number;
  y: number;
  width: number;
  visible: boolean;
  text: string;
}

interface SceneInternals {
  sim: SimState;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible(v: boolean): void };
  onboardingFlow: { syncExternalProgress(p: { completed: boolean }): void };
  overheatReticleLabel: DynamicLabelLike;
  renderInterp: { snap(sim: SimState): void };
  renderWorld(alpha: number): void;
  events: { emit(ev: string): void };
}

const activeScenes: SceneInternals[] = [];

function createSceneHarness(): SceneInternals {
  vi.stubGlobal('window', {
    devicePixelRatio: 1,
    innerWidth: WORLD_WIDTH,
    innerHeight: WORLD_HEIGHT,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
  vi.stubGlobal('document', {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneInternals;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  activeScenes.push(s);
  return s;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    s.events.emit('destroy');
  }
  vi.unstubAllGlobals();
});

// ===========================================================================
// Target 1: Eliminate Muddy Dark-Brown Crit Plate Ghost in 0.32..0.65 Fade Window
// ===========================================================================

describe('R113 Target 1: Crit plate interior slab vanishes cleanly in 0.32..0.65 fade tail', () => {
  it('1A. resolveCritPlateInteriorFillScale holds 1.0 at alpha >= 0.75, eases monotonically across (0.65, 0.75), snaps cleanly to 0 for alpha <= 0.65, and fails safe on non-finite inputs', () => {
    expect(resolveCritPlateInteriorFillScale(1)).toBe(1);
    expect(resolveCritPlateInteriorFillScale(0.85)).toBe(1);
    expect(resolveCritPlateInteriorFillScale(0.75)).toBe(1);

    let prev = 1;
    for (let step = 75; step >= 65; step -= 1) {
      const a = step / 100;
      const s = resolveCritPlateInteriorFillScale(a);
      expect(Number.isFinite(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
      expect(s).toBeLessThanOrEqual(prev + 1e-12);
      if (step > 65 && step < 75) {
        expect(s).toBeGreaterThan(0);
        expect(s).toBeLessThan(1);
      }
      prev = s;
    }

    for (const tailAlpha of [0.65, 0.6, 0.55, 0.456, 0.36, 0.32, 0.1, 0] as const) {
      expect(resolveCritPlateInteriorFillScale(tailAlpha), `alpha=${tailAlpha}`).toBe(0);
    }

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const res = resolveCritPlateInteriorFillScale(bad);
      expect(Number.isFinite(res)).toBe(true);
      expect(res).toBeGreaterThanOrEqual(0);
      expect(res).toBeLessThanOrEqual(1);
    }
  });

  it('1B. emits ZERO muddy #120D0A plate fills and ZERO center-covering slab triangles across the entire 0.32..0.65 fade tail (p=0.80, 0.81, 0.83) while keeping strict 2-Pass hollow frame, badge, digits, and hold-window parity', () => {
    const critFadeStart = Math.min(1, DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio + 0.03);

    // 1. WebGL & Canvas2D checks across fade tail points inside [0.32, 0.65]
    for (const progress of [0.80, 0.81, 0.83] as const) {
      const rawAlpha = (1 - progress) / (1 - critFadeStart);
      const effectiveAlpha = resolveCrispDamageNumberAlpha(rawAlpha, 720 * progress, 720, 'crit');
      expect(effectiveAlpha).toBeGreaterThanOrEqual(0.32);
      expect(effectiveAlpha).toBeLessThanOrEqual(0.65);

      // WebGL fast-triangle path
      const wMock = createMockDamageScene(true);
      const wRenderer = new PhaserDamageNumberRenderer(wMock.scene, 4);
      const crit = makeCritItem(1131, {
        x: 270,
        y: 360,
        ageMs: 720 * progress,
        lifetimeMs: 720,
        alpha: rawAlpha,
      });
      wRenderer.render([crit], [], 1, 16);

      expect(wMock.critGfx.strokePathCalls, `WebGL p=${progress}: 0 strokePath`).toBe(0);
      expect(wMock.critGfx.nonFiniteArgs, `WebGL p=${progress}: 0 non-finite args`).toBe(0);

      // ZERO muddy #120D0A interior obsidian plate fill triangles in 0.32..0.65!
      const plateBgTris = wMock.critGfx.tris.filter((t) => t.color === COLOR_CRIT_PLATE_BG);
      expect(
        plateBgTris.length,
        `WebGL p=${progress} (alpha=${effectiveAlpha.toFixed(3)}): 0 muddy #120D0A plate fill tris`,
      ).toBe(0);

      // ZERO solid interior slab triangles covering the crit center (cx, cy) over the reticle/asphalt!
      const centerCoveringTris = wMock.critGfx.tris.filter((t) =>
        pointInTriangle(270, 360, t.x0, t.y0, t.x1, t.y1, t.x2, t.y2),
      );
      expect(
        centerCoveringTris.length,
        `WebGL p=${progress}: 0 solid slab tris covering plate center (270,360)`,
      ).toBe(0);

      // Hollow perimeter frame + badge + crisp digits remain visible and strictly 2-Pass!
      const darkTris = wMock.critGfx.tris.filter((t) => isCritDarkColor(t.color));
      const brightTris = wMock.critGfx.tris.filter((t) => !isCritDarkColor(t.color));
      // Pass 2 gold border (16) + TR gleam (2) + tab top edge (2) = 20 gold tris;
      // Pass 2 accent tab fill (2) + BL gleam (2) = 4 accent tris (0 unbacked left orange bar!)
      expect(brightTris.filter((t) => t.color === COLOR_CRIT_GOLD).length).toBe(20);
      expect(brightTris.filter((t) => t.color === COLOR_CRIT_ACCENT).length).toBe(4);
      expect(darkTris.length, `WebGL p=${progress}: hollow dark backing tris > 0`).toBeGreaterThan(0);
      expect(brightTris.length, `WebGL p=${progress}: bright gold/tab tris > 0`).toBeGreaterThan(0);
      expect(Math.max(...darkTris.map((t) => t.order))).toBeLessThan(
        Math.min(...brightTris.map((t) => t.order)),
      );
      expect(wMock.texts.filter((t) => t.visible && t.text === '320').length).toBe(1);
      expect(wMock.texts.filter((t) => t.visible && t.text === '暴击').length).toBe(1);
      wRenderer.destroy();

      // Canvas2D fallback path
      const cMock = createMockDamageScene(false);
      const cRenderer = new PhaserDamageNumberRenderer(cMock.scene, 4);
      cRenderer.render([crit], [], 1, 16);
      expect(cMock.critGfx.nonFiniteArgs, `Canvas2D p=${progress}: 0 non-finite`).toBe(0);
      expect(
        cMock.critGfx.pathOps.filter((op) => op.color === COLOR_CRIT_PLATE_BG).length,
        `Canvas2D p=${progress}: 0 muddy #120D0A plate fills`,
      ).toBe(0);
      // Pass 1A uses hollow stroke instead of solid interior fillPath (only tab dark contour uses fillPath)
      const pass1DarkFillPaths = cMock.critGfx.pathOps.filter(
        (op) => op.kind === 'fillPath' && op.color === COLOR_STROKE,
      );
      expect(
        pass1DarkFillPaths.length,
        `Canvas2D p=${progress}: only small tab contour fillPath (0 giant plate solid fillPath)`,
      ).toBe(1);
      const cDark = cMock.critGfx.pathOps.filter((op) => isCritDarkColor(op.color));
      const cBright = cMock.critGfx.pathOps.filter((op) => !isCritDarkColor(op.color));
      expect(cDark.length).toBeGreaterThan(0);
      expect(cBright.length).toBeGreaterThan(0);
      expect(Math.max(...cDark.map((op) => op.order))).toBeLessThan(
        Math.min(...cBright.map((op) => op.order)),
      );
      cRenderer.destroy();
    }

    // 2. Smooth dissolve band (0.65 < alpha < 0.75) + hold plateau (alpha >= 0.75) + 'both' vs split parity
    for (const webgl of [true, false] as const) {
      for (const testAlpha of [0.456, 0.65, 0.70, 0.75, 1.0] as const) {
        const mockBoth = createMockDamageScene(webgl);
        const rBoth = new PhaserDamageNumberRenderer(mockBoth.scene, 4);
        const mockSplit = createMockDamageScene(webgl);
        const rSplit = new PhaserDamageNumberRenderer(mockSplit.scene, 4);
        const crit = makeCritItem(1132, { ageMs: 0, lifetimeMs: 720, alpha: testAlpha });

        type DrawInternals = {
          critBadges: unknown[];
          drawCritBackdrop(
            item: DamageNumberItem,
            fontSizePx: number,
            cx: number,
            cy: number,
            scale: number,
            alpha: number,
            tiltRad: number,
            badgeSlot: unknown,
            outTextPos: { x: number; y: number },
            pass?: 'both' | 'backing' | 'foreground',
          ): void;
        };

        const outBoth = { x: 0, y: 0 };
        const outSplit = { x: 0, y: 0 };
        const iBoth = rBoth as unknown as DrawInternals;
        const iSplit = rSplit as unknown as DrawInternals;

        iBoth.drawCritBackdrop(crit, 28, crit.x, crit.y, 1, testAlpha, crit.tiltRad, iBoth.critBadges[0], outBoth, 'both');
        iSplit.drawCritBackdrop(crit, 28, crit.x, crit.y, 1, testAlpha, crit.tiltRad, iSplit.critBadges[0], outSplit, 'backing');
        iSplit.drawCritBackdrop(crit, 28, crit.x, crit.y, 1, testAlpha, crit.tiltRad, iSplit.critBadges[0], outSplit, 'foreground');

        if (webgl) {
          expect(mockSplit.critGfx.tris.map((t) => t.key).sort(), `WebGL alpha=${testAlpha} split===both`).toEqual(
            mockBoth.critGfx.tris.map((t) => t.key).sort(),
          );
          if (testAlpha === 0.70) {
            const bgTris = mockBoth.critGfx.tris.filter((t) => t.color === COLOR_CRIT_PLATE_BG);
            expect(bgTris.length).toBe(6);
            expect(bgTris[0]!.alpha).toBeCloseTo(0.72 * 0.70 * 0.25, 5);
          } else if (testAlpha >= 0.75) {
            expect(mockBoth.critGfx.tris.length).toBe(44);
          }
        } else {
          expect(mockSplit.critGfx.pathOps.map((o) => o.key).sort(), `Canvas2D alpha=${testAlpha} split===both`).toEqual(
            mockBoth.critGfx.pathOps.map((o) => o.key).sort(),
          );
        }

        rBoth.destroy();
        rSplit.destroy();
      }
    }

    // 3. Multi-crit pool-level strict 2-Pass when mixing hold-window + dissolve + hollow fade-tail crits
    {
      const mock = createMockDamageScene(true);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 8);
      const holdCrit = makeCritItem(201, { x: 210, y: 340, ageMs: 100, lifetimeMs: 720, alpha: 1 });
      const midDissolveCrit = makeCritItem(202, {
        x: 270,
        y: 350,
        ageMs: 720 * 0.785,
        lifetimeMs: 720,
        alpha: (1 - 0.785) / (1 - critFadeStart),
      });
      const tailCrit = makeCritItem(203, {
        x: 330,
        y: 360,
        ageMs: 720 * 0.82,
        lifetimeMs: 720,
        alpha: (1 - 0.82) / (1 - critFadeStart),
      });
      renderer.render([holdCrit, midDissolveCrit, tailCrit], [], 1, 16);

      expect(mock.critGfx.strokePathCalls).toBe(0);
      expect(mock.critGfx.nonFiniteArgs).toBe(0);
      const darkOrders = mock.critGfx.tris.filter((t) => isCritDarkColor(t.color)).map((t) => t.order);
      const brightOrders = mock.critGfx.tris.filter((t) => !isCritDarkColor(t.color)).map((t) => t.order);
      expect(Math.max(...darkOrders)).toBeLessThan(Math.min(...brightOrders));
      // Tail crit center (330, 360) has 0 slab triangles covering it!
      expect(
        mock.critGfx.tris.filter((t) => pointInTriangle(330, 360, t.x0, t.y0, t.x1, t.y1, t.x2, t.y2)).length,
      ).toBe(0);
      renderer.destroy();
    }
  });

  it('1C. [R113-R2] maintains C0-continuous center & inner-skirt composited opacity and sRGB luminance across alpha=0.750->0.749 and 1% steps over 0.32..1.0 on both WebGL and Canvas2D (0 luminance cliff)', () => {
    type DrawInternals = {
      critBadges: unknown[];
      drawCritBackdrop(
        item: DamageNumberItem,
        fontSizePx: number,
        cx: number,
        cy: number,
        scale: number,
        alpha: number,
        tiltRad: number,
        badgeSlot: unknown,
        outTextPos: { x: number; y: number },
        pass?: 'both' | 'backing' | 'foreground',
      ): void;
    };

    const sampleCenterLayers = (
      webgl: boolean,
      testAlpha: number,
      sampleX: number,
      sampleY: number,
    ): Array<{ readonly color: number; readonly alpha: number }> => {
      const mock = createMockDamageScene(webgl);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
      const crit = makeCritItem(1133, { x: 270, y: 360, ageMs: 0, lifetimeMs: 720, alpha: testAlpha });
      const internals = renderer as unknown as DrawInternals;
      const out = { x: 0, y: 0 };
      internals.drawCritBackdrop(crit, 28, 270, 360, 1, testAlpha, 0, internals.critBadges[0], out, 'both');
      const layers: Array<{ readonly color: number; readonly alpha: number }> = [];
      if (webgl) {
        for (const t of mock.critGfx.tris) {
          if (pointInTriangle(sampleX, sampleY, t.x0, t.y0, t.x1, t.y1, t.x2, t.y2)) {
            layers.push({ color: t.color, alpha: t.alpha });
          }
        }
      } else {
        for (const op of mock.critGfx.pathOps) {
          if (op.kind === 'fillPath' && pointInPolygon(sampleX, sampleY, op.pts)) {
            layers.push({ color: op.color, alpha: op.alpha });
          }
        }
      }
      renderer.destroy();
      return layers;
    };

    const surfaces = [0xfffdf7, 0xd99226, 0x5cc2e2, 0x25282f] as const;

    for (const webgl of [true, false] as const) {
      const tag = webgl ? 'WebGL' : 'Canvas2D';
      const layers750 = sampleCenterLayers(webgl, 0.75, 270.37, 360.73);
      const layers749 = sampleCenterLayers(webgl, 0.749, 270.37, 360.73);
      expect(layers750.length, `${tag}: alpha=0.750 has 2 interior dark layers`).toBe(2);
      expect(layers749.length, `${tag}: alpha=0.749 retains 2 smooth dissolving interior layers`).toBe(2);

      for (const bg of surfaces) {
        const c750 = compositeOverHex(bg, layers750);
        const c749 = compositeOverHex(bg, layers749);
        expect(
          Math.abs(c750.opacity - c749.opacity),
          `${tag} bg=0x${bg.toString(16)}: 0.750->0.749 opacity step <= 0.015 (was 0.322 cliff!)`,
        ).toBeLessThanOrEqual(0.015);
        expect(
          Math.abs(c749.lumFloat - c750.lumFloat),
          `${tag} bg=0x${bg.toString(16)}: 0.750->0.749 float ΔL <= 0.01 (was 0.1786 cliff!)`,
        ).toBeLessThanOrEqual(0.01);
        expect(
          Math.abs(c749.lum8 - c750.lum8),
          `${tag} bg=0x${bg.toString(16)}: 0.750->0.749 8-bit ΔL <= 0.01`,
        ).toBeLessThanOrEqual(0.01);
      }

      if (webgl) {
        const skirt750 = compositeOverHex(0xfffdf7, sampleCenterLayers(true, 0.75, 270.37, 346.45));
        const skirt749 = compositeOverHex(0xfffdf7, sampleCenterLayers(true, 0.749, 270.37, 346.45));
        expect(
          Math.abs(skirt750.opacity - skirt749.opacity),
          'WebGL inner skirt [iHalf..half] 0.750->0.749 opacity step <= 0.015',
        ).toBeLessThanOrEqual(0.015);
      }

      let prevOpacity = 1;
      for (let pct = 100; pct >= 32; pct -= 1) {
        const a = pct / 100;
        const c = compositeOverHex(0xfffdf7, sampleCenterLayers(webgl, a, 270.37, 360.73));
        expect(c.opacity, `${tag} alpha=${a}: non-increasing center opacity`).toBeLessThanOrEqual(
          prevOpacity + 1e-9,
        );
        if (pct < 100) {
          expect(
            prevOpacity - c.opacity,
            `${tag} alpha=${(pct + 1) / 100}->${a}: smooth 1% opacity drop <= 0.13`,
          ).toBeLessThanOrEqual(0.13);
        }
        if (pct <= 65) {
          expect(c.opacity, `${tag} alpha=${a}: exact 0 center opacity for <= 0.65`).toBe(0);
        }
        prevOpacity = c.opacity;
      }
    }
  });
});

// ===========================================================================
// Target 2: Overheat Edge Reticle Label Guardrail Clamp
// ===========================================================================

describe('R113 Target 2: Overheat reticle label stays 100% inside highway guardrails', () => {
  it('2A. computeOverheatReticleLabelX clamps edge aim strictly inside [roadLeft + halfW + 2, roadRight - halfW - 2], guards narrow/non-finite roads, and preserves interior tracking', () => {
    // 80px wide label (halfW=40) on standard highway [50, 490]: valid center range [92, 448]
    expect(computeOverheatReticleLabelX(488, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(448);
    expect(computeOverheatReticleLabelX(490, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(448);
    expect(computeOverheatReticleLabelX(535, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(448);
    expect(computeOverheatReticleLabelX(52, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(92);
    expect(computeOverheatReticleLabelX(50, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(92);
    expect(computeOverheatReticleLabelX(5, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(92);

    // Interior aim stays untruncated
    expect(computeOverheatReticleLabelX(270, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(270);
    expect(computeOverheatReticleLabelX(150, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(150);
    expect(computeOverheatReticleLabelX(410, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(410);

    // Wider lock countdown label (halfW=48) -> [100, 440]
    expect(computeOverheatReticleLabelX(488, 48, ROAD_LEFT, ROAD_RIGHT)).toBe(440);
    expect(computeOverheatReticleLabelX(52, 48, ROAD_LEFT, ROAD_RIGHT)).toBe(100);

    // Narrow road where roadLeft + halfW + 2 > roadRight - halfW - 2 -> clean road center fallback
    expect(computeOverheatReticleLabelX(285, 40, 240, 300)).toBe(270);
    expect(computeOverheatReticleLabelX(245, 40, 240, 300)).toBe(270);

    // Non-finite & reversed bounds fail safe without NaN
    expect(computeOverheatReticleLabelX(Number.NaN, 40, ROAD_LEFT, ROAD_RIGHT)).toBe(270);
    expect(computeOverheatReticleLabelX(488, Number.NaN, ROAD_LEFT, ROAD_RIGHT)).toBeLessThanOrEqual(
      ROAD_RIGHT - 34,
    );
    expect(computeOverheatReticleLabelX(488, 40, ROAD_RIGHT, ROAD_LEFT)).toBe(448);
    expect(computeOverheatReticleLabelX(488, 40, Number.NaN, Number.POSITIVE_INFINITY)).toBe(448);
  });

  it('2B. real AshtideScene keeps 待冷 XX% and 锁死 Xs 100% inside highway guardrails on Frame 0 and edge curb aims, respects dynamic sim.world.roadLeft/roadRight, and keeps Boss vertical dodge aligned to clamped labelX', () => {
    const s = createSceneHarness();

    // Frame-0 overheat at extreme right curb (aimX=488): label text starts empty (''), updates to '待冷 ...%'
    // BEFORE reading .width, so Frame 0 already clamps inside [ROAD_LEFT, ROAD_RIGHT]!
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.76;
    s.sim.turret.overheatExtraLockTicks = 0;
    s.aimX = 488;
    s.aimY = 380;
    s.sim.turret.aimAngle = Math.atan2(380 - s.sim.turret.y, 488 - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.text).toContain('待冷');
    const coolHalfW = Math.ceil(s.overheatReticleLabel.width * 0.5);
    expect(coolHalfW).toBeGreaterThanOrEqual(32);
    expect(
      s.overheatReticleLabel.x + coolHalfW,
      `right curb 待冷 right edge (${s.overheatReticleLabel.x + coolHalfW}) <= ROAD_RIGHT - 2 (${ROAD_RIGHT - 2})`,
    ).toBeLessThanOrEqual(ROAD_RIGHT - 2);
    expect(s.overheatReticleLabel.x - coolHalfW).toBeGreaterThanOrEqual(ROAD_LEFT + 2);

    // Extreme left curb (aimX=52) with wider extra-lock label '锁死 X.Xs'
    s.sim.turret.overheatExtraLockTicks = 90;
    s.aimX = 52;
    s.aimY = 380;
    s.sim.turret.aimAngle = Math.atan2(380 - s.sim.turret.y, 52 - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.text).toContain('锁死');
    const lockHalfW = Math.ceil(s.overheatReticleLabel.width * 0.5);
    expect(
      s.overheatReticleLabel.x - lockHalfW,
      `left curb 锁死 left edge (${s.overheatReticleLabel.x - lockHalfW}) >= ROAD_LEFT + 2 (${ROAD_LEFT + 2})`,
    ).toBeGreaterThanOrEqual(ROAD_LEFT + 2);
    expect(s.overheatReticleLabel.x + lockHalfW).toBeLessThanOrEqual(ROAD_RIGHT - 2);

    // Extreme right curb with '锁死 X.Xs'
    s.aimX = 489;
    s.sim.turret.aimAngle = Math.atan2(380 - s.sim.turret.y, 489 - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(s.overheatReticleLabel.x + lockHalfW).toBeLessThanOrEqual(ROAD_RIGHT - 2);
    expect(s.overheatReticleLabel.x - lockHalfW).toBeGreaterThanOrEqual(ROAD_LEFT + 2);

    // Custom narrow sim.world.roadLeft / roadRight (both tight and ultra-narrow minX > maxX guard)
    const mutableWorld = s.sim.world as { roadLeft: number; roadRight: number };
    const origLeft = mutableWorld.roadLeft;
    const origRight = mutableWorld.roadRight;
    mutableWorld.roadLeft = 120;
    mutableWorld.roadRight = 420;
    s.aimX = 418;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.x + lockHalfW).toBeLessThanOrEqual(420 - 2);
    expect(s.overheatReticleLabel.x - lockHalfW).toBeGreaterThanOrEqual(120 + 2);

    mutableWorld.roadLeft = 248;
    mutableWorld.roadRight = 292;
    s.aimX = 290;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.x).toBe(270);

    mutableWorld.roadLeft = origLeft;
    mutableWorld.roadRight = origRight;

    // Pure computeOverheatReticleLabelY agrees with guardrail-clamped labelX when edge-clamped label
    // shifts inward into a live Boss hull horizontal span (reticleX=488 clamps to 448, bossX=370, r=48)
    const dodgedY = computeOverheatReticleLabelY({
      reticleX: 488,
      reticleY: 380,
      roadLeft: ROAD_LEFT,
      roadRight: ROAD_RIGHT,
      labelHalfW: 40,
      minY: 124,
      maxY: DEFENSE_LINE_Y - 6,
      bossMaxY: DEFENSE_LINE_Y - 18,
      bossWarnVisible: false,
      warnAvoidTop: 202,
      hintActive: false,
      hintY: 772,
      calloutActive: false,
      calloutX: 270,
      calloutY: 318,
      calloutHalfW: 52,
      bossActive: true,
      bossX: 370,
      bossY: 380,
      bossVisualRadius: 48,
    });
    expect(Math.abs(dodgedY - 380), 'clamped edge label dodges adjacent Boss hull vertically').toBeGreaterThanOrEqual(
      48 + 16,
    );

    // Unused type guard check for Asher import parity
    const emptyAshers: readonly Asher[] = s.sim.ashers;
    expect(Array.isArray(emptyAshers)).toBe(true);
  });
});

// ===========================================================================
// Zero-GC & Hygiene Invariants
// ===========================================================================

describe('R113 Zero-GC & Hygiene Invariants', () => {
  it('keeps resolveCritPlateInteriorFillScale and computeOverheatReticleLabelX strictly zero-allocation', () => {
    const pdnSrc = readFileSync(resolve(process.cwd(), 'src/render/phaserDamageNumbers.ts'), 'utf8');
    const sStart = pdnSrc.indexOf('export function resolveCritPlateInteriorFillScale(');
    expect(sStart).toBeGreaterThan(-1);
    const sEnd = pdnSrc.indexOf('\n}', sStart);
    expect(sEnd).toBeGreaterThan(sStart);
    const sSlice = pdnSrc.slice(sStart, sEnd + 2);
    expect(sSlice).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(sSlice).not.toContain('=>');
    expect(sSlice).not.toMatch(/[=:(,]\s*\[/);

    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const xStart = sceneSrc.indexOf('export function computeOverheatReticleLabelX(');
    expect(xStart).toBeGreaterThan(-1);
    const xEnd = sceneSrc.indexOf('\n}', xStart);
    expect(xEnd).toBeGreaterThan(xStart);
    const xSlice = sceneSrc.slice(xStart, xEnd + 2);
    expect(xSlice).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(xSlice).not.toContain('=>');
    expect(xSlice).not.toMatch(/[=:(,]\s*\[/);
  });
});
