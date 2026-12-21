import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLD_HEIGHT, WORLD_WIDTH, type SimState } from '../src/sim/index.ts';
import {
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  THROTTLE_TIER_LABELS,
  type AccessibilitySettings,
} from '../src/render/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;
type RgbTuple = readonly [number, number, number];

const LANDSCAPE_844X390_FIT_SCALE = 390 / WORLD_HEIGHT; // 0.40625
const TOP_BAR_VISIBLE_CULL_Y = 62;
const TOP_BAR_SAFE_Y = 70;
const TOP_BAR_HEIGHT = 66;
const HP_BAR_X = 240;
const HP_BAR_Y = 53;
const PRESSED_TRIM_W = 1.8;

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function cssHexToInt(css: string): number {
  expect(css).toMatch(/^#[0-9a-f]{6}$/i);
  return Number.parseInt(css.slice(1), 16);
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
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

function contrastRatioRgb(fg: RgbTuple, bg: RgbTuple): number {
  const l1 = rgbLum(fg);
  const l2 = rgbLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parsePx(fontSize: string): number {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(fontSize.trim());
  expect(m, `valid CSS px fontSize: "${fontSize}"`).not.toBeNull();
  return Number.parseFloat(m![1]!);
}

/**
 * Conservative CJK + ASCII text width estimator (with extra bold safety factor)
 * so clearance assertions hold even on wider fallback system fonts.
 */
function estimateWorstCaseTextWidthPx(text: string, fontSizePx: number, bold: boolean): number {
  let ems = 0;
  for (const ch of text) {
    if (ch === ' ') {
      ems += 0.35;
    } else if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) {
      ems += 1.02;
    } else if (/[0-9]/.test(ch)) {
      ems += 0.64;
    } else {
      ems += 0.52;
    }
  }
  return ems * fontSizePx * (bold ? 1.15 : 1.0);
}

const { MockSceneBase, MockGraphics, MockCanvas2DGraphics, MockText } = vi.hoisted(() => {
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
        if (next.length === 0) {
          this.listeners.delete(event);
        } else {
          this.listeners.set(event, next);
        }
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) {
        this.listeners.delete(event);
      } else {
        this.listeners.set(event, remaining);
      }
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

  class MockGraphicsBase {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public strokePathCalls = 0;
    public readonly fillRects: RecordedRect[] = [];
    public nanCount = 0;
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
      }
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }

    public clear(): this {
      this.fillRects.length = 0;
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRects.push({
        order: this.orderCounter++,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public beginPath(): this {
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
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

    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }

    public setScale(_x: number, _y?: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockGraphics extends MockGraphicsBase {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      return this;
    }
  }

  class MockCanvas2DGraphics extends MockGraphicsBase {}

  class MockImage {
    public readonly x: number;
    public readonly y: number;
    public readonly textureKey: string;
    public destroyed = false;

    public constructor(x: number, y: number, textureKey: string) {
      this.x = x;
      this.y = y;
      this.textureKey = textureKey;
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(_d: number): this {
      return this;
    }

    public setDisplaySize(_w: number, _h: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public originX = 0;
    public originY = 0;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 60;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      fontStyle: string;
      fontFamily: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        fontStyle?: string;
        fontFamily?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const initialRes = style.resolution ?? 1;
      this.frame = { source: { resolution: initialRes } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        fontStyle: style.fontStyle ?? '',
        fontFamily: style.fontFamily ?? 'sans-serif',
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
      return { ascent: 16, descent: 4, fontSize: 20 };
    }

    public setOrigin(x: number, y?: number): this {
      this.originX = x;
      this.originY = y ?? x;
      return this;
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(_x: number, _y?: number): this {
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

    public setScale(_s: number): this {
      return this;
    }

    public setRotation(_r: number): this {
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setText(next: string): this {
      this.text = next;
      this.width = next.length * 10;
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
      if (typeof style.fontStyle === 'string') this.style.fontStyle = style.fontStyle;
      if (typeof style.fontFamily === 'string') this.style.fontFamily = style.fontFamily;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') {
        this.style.strokeThickness = style.strokeThickness;
      }
      return this;
    }

    public setLineSpacing(_v: number): this {
      return this;
    }

    public setWordWrapWidth(_w: number): this {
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
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (_x: number, _y: number): void => {},
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => new MockGraphics(this.textures),
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (_code: number): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, MockGraphics, MockCanvas2DGraphics, MockText };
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockGraphicsInst = InstanceType<typeof MockGraphics>;
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;
type MockTextInst = InstanceType<typeof MockText>;

type MutableAccessibilitySettings = {
  -readonly [K in keyof AccessibilitySettings]: AccessibilitySettings[K];
};

interface SceneInternals {
  sim: SimState;
  accessibility: MutableAccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  hudGfx: MockGraphicsInst | MockCanvas2DGraphicsInst;
  textures: { keys: Map<string, { width: number; height: number }> };
  throttleSwitchFlashMs: number;
  touchThrottleDownPointerId: number | null;
  touchThrottleDownDir: 'down' | 'up' | 'cycle' | null;
  tideLabel: MockTextInst;
  remainLabel: MockTextInst;
  statsLabel: MockTextInst;
  hpLabel: MockTextInst;
  throttleTierLabel: MockTextInst;
  renderHud(): void;
  sampleThrottleRedlineState(): unknown;
  drawBottomBarThrottleControls(
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    state: unknown,
  ): void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  activeScenes.push(scene);
  scene.create();
  const s = scene as unknown as SceneInternals;
  s.accessibility.flashEnabled = false;
  s.accessibility.flashIntensity = 0;
  s.prefersReducedMotion = false;
  s.armoryOpen = false;
  s.throttleSwitchFlashMs = 9999;
  s.touchThrottleDownPointerId = null;
  s.touchThrottleDownDir = null;
  return { scene, s };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

describe('[R169Play-2 · P3] Mobile landscape 844x390 FIT HUD legibility', () => {
  it('lifts top-bar remainLabel to >=15px bold with >=10:1 contrast over #0d1015, clean vertical/horizontal clearance, and balanced hpLabel >=14px bold', () => {
    const { s } = mountCleanScene();
    s.renderHud();

    // Verify top bar backdrop color emitted by renderHud() is #0d1015 covering y=0..66
    const topBarBg = s.hudGfx.fillRects.find(
      (r) => r.x === 0 && r.y === 0 && r.w === WORLD_WIDTH && r.h === TOP_BAR_HEIGHT,
    );
    expect(topBarBg, 'top bar backdrop rect emitted by renderHud()').toBeDefined();
    expect(topBarBg!.color).toBe(0x0d1015);
    const bgRgb = unpackHex(topBarBg!.color);

    // 1. remainLabel typography & contrast
    const remainPx = parsePx(s.remainLabel.style.fontSize);
    expect(remainPx, 'remainLabel fontSize >= 15px for 844x390 FIT legibility').toBeGreaterThanOrEqual(15);
    expect(
      remainPx * LANDSCAPE_844X390_FIT_SCALE,
      'remainLabel rendered CSS height >= 6.0px at 844x390 FIT (0.40625x)',
    ).toBeGreaterThanOrEqual(6.0);
    expect(s.remainLabel.style.fontStyle.toLowerCase()).toContain('bold');

    const remainRgb = unpackHex(cssHexToInt(s.remainLabel.style.color));
    const remainCr = contrastRatioRgb(remainRgb, bgRgb);
    expect(remainCr, 'remainLabel WCAG 1.4.3 contrast >= 10:1 over #0d1015').toBeGreaterThanOrEqual(10);
    expect(remainCr, 'remainLabel contrast > 12:1 (#cbd5e1 target)').toBeGreaterThan(12);

    // 2. Vertical clearance: tideLabel < remainLabel < TOP_BAR_VISIBLE_CULL_Y (62) < TOP_BAR_SAFE_Y (70)
    const tidePx = parsePx(s.tideLabel.style.fontSize);
    const tideBottomConservative = s.tideLabel.y + tidePx * 1.25;
    expect(
      s.remainLabel.y - tideBottomConservative,
      'remainLabel clears tideLabel bottom even at 1.25x line height',
    ).toBeGreaterThanOrEqual(1.0);

    const remainBottomConservative = s.remainLabel.y + remainPx * 1.25;
    expect(
      remainBottomConservative,
      'remainLabel bottom strictly inside TOP_BAR_VISIBLE_CULL_Y (62)',
    ).toBeLessThan(TOP_BAR_VISIBLE_CULL_Y);
    expect(remainBottomConservative).toBeLessThan(TOP_BAR_SAFE_Y);

    // 3. hpLabel balance: >=14px bold, clears statsLabel & hpBarY = 53, >= 10:1 normal contrast
    const hpPx = parsePx(s.hpLabel.style.fontSize);
    expect(hpPx, 'hpLabel fontSize >= 14px').toBeGreaterThanOrEqual(14);
    expect(s.hpLabel.style.fontStyle.toLowerCase()).toContain('bold');
    const statsPx = parsePx(s.statsLabel.style.fontSize);
    expect(
      s.hpLabel.y - (s.statsLabel.y + statsPx * 1.25),
      'hpLabel clears statsLabel bottom',
    ).toBeGreaterThanOrEqual(2.0);
    expect(
      s.hpLabel.y + hpPx * 1.25,
      'hpLabel bottom clears defense HP bar at y=53',
    ).toBeLessThanOrEqual(HP_BAR_Y);
    expect(
      contrastRatioRgb(unpackHex(cssHexToInt(s.hpLabel.style.color)), bgRgb),
      'hpLabel normal contrast >= 10:1 over #0d1015',
    ).toBeGreaterThanOrEqual(10);

    // 4. Horizontal clearance between worst-case remainLabel and hpLabel / hpBarX
    const longestRemainSamples = [
      '下一潮：第 20 / 20 潮',
      '正在准备战利品强化...',
      '剩余灰者：999',
    ];
    const worstCaseHpText = '危急 · 防线耐久 100 / 100 · 盾 99';
    const hpWidthWorst = estimateWorstCaseTextWidthPx(worstCaseHpText, hpPx, true);
    expect(s.hpLabel.originX).toBe(1);
    const hpLeftWorst = s.hpLabel.x - hpWidthWorst;

    for (const sample of longestRemainSamples) {
      const remainRightWorst =
        s.remainLabel.x + estimateWorstCaseTextWidthPx(sample, remainPx, true);
      expect(
        hpLeftWorst - remainRightWorst,
        `remainLabel "${sample}" clears worst-case hpLabel horizontally`,
      ).toBeGreaterThanOrEqual(40);
      expect(
        HP_BAR_X - remainRightWorst,
        `remainLabel "${sample}" clears hpBarX=${HP_BAR_X} horizontally`,
      ).toBeGreaterThanOrEqual(30);
    }
  });

  it('draws throttle "-" and "+" glyphs at 14x3 / 3x14 with >=3px clearance from 1.8px pressed trim, >=3.0:1 WCAG 1.4.11 contrast, and 0 strokePath across normal/pressed & WebGL/Canvas2D', () => {
    const { s } = mountCleanScene();
    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const downCx = layout.down.x + layout.down.w * 0.5;
    const downCy = layout.down.y + layout.down.h * 0.5;
    const upCx = layout.up.x + layout.up.w * 0.5;
    const upCy = layout.up.y + layout.up.h * 0.5;
    const barBgRgb = unpackHex(0x0d1015);

    const tiers: readonly (0 | 1 | 2 | 3)[] = [0, 1, 2, 3];
    const pressModes: readonly (null | 'down' | 'up' | 'cycle')[] = [null, 'down', 'up', 'cycle'];

    const assertThrottleGlyphs = (
      gfx: MockGraphicsInst | MockCanvas2DGraphicsInst,
      isWebGl: boolean,
      tag: string,
    ): void => {
      if (isWebGl) {
        expect(gfx.strokePathCalls, `${tag}: 0 strokePath on WebGL renderHud()`).toBe(0);
      }
      expect(gfx.nanCount, `${tag}: 0 NaN`).toBe(0);

      // Down '-' bar: exactly 14 x 3 centered in layout.down
      const downBar = gfx.fillRects.find(
        (r) =>
          Math.abs(r.w - 14) < 1e-4 &&
          Math.abs(r.h - 3) < 1e-4 &&
          Math.abs(r.x - (downCx - 7)) < 1e-4 &&
          Math.abs(r.y - (downCy - 1.5)) < 1e-4,
      );
      expect(downBar, `${tag}: down '-' bar 14x3 centered in layout.down`).toBeDefined();

      // Up '+' cross: horizontal 14 x 3 and vertical 3 x 14 centered in layout.up
      const upHoriz = gfx.fillRects.find(
        (r) =>
          Math.abs(r.w - 14) < 1e-4 &&
          Math.abs(r.h - 3) < 1e-4 &&
          Math.abs(r.x - (upCx - 7)) < 1e-4 &&
          Math.abs(r.y - (upCy - 1.5)) < 1e-4,
      );
      const upVert = gfx.fillRects.find(
        (r) =>
          Math.abs(r.w - 3) < 1e-4 &&
          Math.abs(r.h - 14) < 1e-4 &&
          Math.abs(r.x - (upCx - 1.5)) < 1e-4 &&
          Math.abs(r.y - (upCy - 7)) < 1e-4,
      );
      expect(upHoriz, `${tag}: up '+' horiz bar 14x3 centered in layout.up`).toBeDefined();
      expect(upVert, `${tag}: up '+' vert bar 3x14 centered in layout.up`).toBeDefined();
      expect(upVert!.color, `${tag}: up '+' cross bars share color`).toBe(upHoriz!.color);

      // Rendered CSS legibility at 844x390 FIT scale (0.40625x)
      expect(downBar!.h * LANDSCAPE_844X390_FIT_SCALE).toBeGreaterThanOrEqual(1.2);
      expect(downBar!.w * LANDSCAPE_844X390_FIT_SCALE).toBeGreaterThanOrEqual(5.5);

      // Strict containment inside layout.down & layout.up with >= 3px clearance from 1.8px pressed trim
      const checkInnerClearance = (
        glyph: RecordedRect,
        plate: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
        label: string,
      ): void => {
        const innerLeft = plate.x + PRESSED_TRIM_W;
        const innerRight = plate.x + plate.w - PRESSED_TRIM_W;
        const innerTop = plate.y + PRESSED_TRIM_W;
        const innerBottom = plate.y + plate.h - PRESSED_TRIM_W;
        expect(glyph.x - innerLeft, `${tag} ${label}: left clearance >= 3px`).toBeGreaterThanOrEqual(3);
        expect(innerRight - (glyph.x + glyph.w), `${tag} ${label}: right clearance >= 3px`).toBeGreaterThanOrEqual(3);
        expect(glyph.y - innerTop, `${tag} ${label}: top clearance >= 3px`).toBeGreaterThanOrEqual(3);
        expect(innerBottom - (glyph.y + glyph.h), `${tag} ${label}: bottom clearance >= 3px`).toBeGreaterThanOrEqual(3);
      };
      checkInnerClearance(downBar!, layout.down, 'down -');
      checkInnerClearance(upHoriz!, layout.up, 'up + horiz');
      checkInnerClearance(upVert!, layout.up, 'up + vert');

      // WCAG 1.4.11 >= 3.0:1 contrast of glyph fill over actual composited plate fill
      const downPlateFill = gfx.fillRects.find(
        (r) =>
          Math.abs(r.x - layout.down.x) < 1e-4 &&
          Math.abs(r.y - layout.down.y) < 1e-4 &&
          Math.abs(r.w - layout.down.w) < 1e-4 &&
          Math.abs(r.h - layout.down.h) < 1e-4,
      );
      const upPlateFill = gfx.fillRects.find(
        (r) =>
          Math.abs(r.x - layout.up.x) < 1e-4 &&
          Math.abs(r.y - layout.up.y) < 1e-4 &&
          Math.abs(r.w - layout.up.w) < 1e-4 &&
          Math.abs(r.h - layout.up.h) < 1e-4,
      );
      expect(downPlateFill, `${tag}: down plate fill emitted`).toBeDefined();
      expect(upPlateFill, `${tag}: up plate fill emitted`).toBeDefined();

      const downBgComp = blendFloat(unpackHex(downPlateFill!.color), downPlateFill!.alpha, barBgRgb);
      const upBgComp = blendFloat(unpackHex(upPlateFill!.color), upPlateFill!.alpha, barBgRgb);
      expect(
        contrastRatioRgb(unpackHex(downBar!.color), downBgComp),
        `${tag}: down '-' WCAG 1.4.11 >= 3.0:1`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatioRgb(unpackHex(upHoriz!.color), upBgComp),
        `${tag}: up '+' WCAG 1.4.11 >= 3.0:1`,
      ).toBeGreaterThanOrEqual(3.0);
    };

    const origHudGfx = s.hudGfx;
    const c2dHudGfx = new MockCanvas2DGraphics(
      s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
    );

    try {
      for (const tier of tiers) {
        s.sim.turret.throttleTier = tier;
        for (const pressMode of pressModes) {
          s.touchThrottleDownPointerId = pressMode === null ? null : 7;
          s.touchThrottleDownDir = pressMode;

          // WebGL fast path
          s.hudGfx = origHudGfx;
          s.renderHud();
          assertThrottleGlyphs(origHudGfx, true, `WebGL tier=${tier} press=${String(pressMode)}`);

          // Canvas2D fallback path
          s.hudGfx = c2dHudGfx;
          s.renderHud();
          assertThrottleGlyphs(c2dHudGfx, false, `Canvas2D tier=${tier} press=${String(pressMode)}`);

          // Direct drawBottomBarThrottleControls check: strictly 0 strokePath on Canvas2D too
          c2dHudGfx.clear();
          s.drawBottomBarThrottleControls(c2dHudGfx, s.sampleThrottleRedlineState());
          expect(
            c2dHudGfx.strokePathCalls,
            `Canvas2D direct drawBottomBarThrottleControls tier=${tier} press=${String(pressMode)}: 0 strokePath`,
          ).toBe(0);
          assertThrottleGlyphs(
            c2dHudGfx,
            true,
            `Canvas2D direct tier=${tier} press=${String(pressMode)}`,
          );
        }
      }
    } finally {
      s.hudGfx = origHudGfx;
    }
  });

  it('lifts center throttleTierLabel to 12px bold with >=2px vertical clearance above the 4 pips and clean fit inside layout.badge', () => {
    const { s } = mountCleanScene();
    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const pipY = layout.badge.y + layout.badge.h - 8;
    s.sim.turret.throttleTier = 2;
    s.renderHud();

    // Verify the 4 pips actually render at pipY
    const pips = s.hudGfx.fillRects.filter(
      (r) =>
        Math.abs(r.w - 7) < 1e-4 &&
        Math.abs(r.h - 4) < 1e-4 &&
        Math.abs(r.y - pipY) < 1e-4 &&
        r.x >= layout.badge.x &&
        r.x <= layout.badge.x + layout.badge.w,
    );
    expect(pips.length, '4 throttle tier pips rendered at pipY').toBe(4);

    // Font size & bold styling
    const tierPx = parsePx(s.throttleTierLabel.style.fontSize);
    expect(tierPx, 'throttleTierLabel fontSize >= 12px').toBeGreaterThanOrEqual(12);
    expect(s.throttleTierLabel.style.fontStyle.toLowerCase()).toContain('bold');
    expect(s.throttleTierLabel.originX).toBe(0.5);
    expect(s.throttleTierLabel.originY).toBe(0.5);
    expect(s.throttleTierLabel.x).toBeCloseTo(layout.badge.x + layout.badge.w * 0.5, 4);

    // Vertical clearance: strictly below normal (1.2px) & pressed (2px + 2px accent = 4px) top trim, and >= 2px above pipY
    const halfLineBox12x = tierPx * 0.6;
    const halfLineBox13x = tierPx * 0.65;
    const labelTop12x = s.throttleTierLabel.y - halfLineBox12x;
    const labelBottom12x = s.throttleTierLabel.y + halfLineBox12x;
    const labelTop13x = s.throttleTierLabel.y - halfLineBox13x;
    const labelBottom13x = s.throttleTierLabel.y + halfLineBox13x;

    const pressedTopAccentBottom = layout.badge.y + 4; // 2px trim + 2px top highlight bar when pressed
    expect(
      labelTop12x,
      'throttleTierLabel 1.2x line-box top clears pressed top highlight bar',
    ).toBeGreaterThan(pressedTopAccentBottom);
    expect(
      labelTop13x,
      'throttleTierLabel 1.3x line-box top still clears pressed top highlight bar',
    ).toBeGreaterThan(pressedTopAccentBottom);
    expect(
      pipY - labelBottom12x,
      'throttleTierLabel clears pipY by >= 2px at 1.2x line height',
    ).toBeGreaterThanOrEqual(2.0);
    expect(
      pipY - labelBottom13x,
      'throttleTierLabel clears pipY by >= 2px even at 1.3x line height',
    ).toBeGreaterThanOrEqual(2.0);

    // Horizontal fit inside badge inner width (badge.w - 4 for 2px pressed border on both sides)
    const innerBadgeW = layout.badge.w - 4;
    for (const lbl of THROTTLE_TIER_LABELS) {
      const estW = estimateWorstCaseTextWidthPx(lbl, tierPx, true);
      expect(estW, `tier label "${lbl}" fits cleanly inside badge inner width ${innerBadgeW}px`).toBeLessThan(
        innerBadgeW - 4,
      );
    }

    // WCAG 1.4.3 contrast >= 7.0:1 over both resting and pressed badge background across all 4 tiers
    const tierRgb = unpackHex(cssHexToInt(s.throttleTierLabel.style.color));
    const barBgRgb = unpackHex(0x0d1015);
    const restingBadgeRgb = blendFloat(unpackHex(0x141820), 0.94, barBgRgb);
    expect(contrastRatioRgb(tierRgb, restingBadgeRgb)).toBeGreaterThanOrEqual(7.0);

    const tierColors = [0x7dd3fc, 0xe2e8f0, 0xfbbf24, 0xf87171];
    const pressedBadgeBase = blendFloat(unpackHex(0x1e2634), 0.98, barBgRgb);
    for (const tc of tierColors) {
      const pressedWithTint = blendFloat(unpackHex(tc), 0.14, pressedBadgeBase);
      expect(
        contrastRatioRgb(tierRgb, pressedWithTint),
        `throttleTierLabel contrast >= 7.0:1 over pressed badge with tier tint 0x${tc.toString(16)}`,
      ).toBeGreaterThanOrEqual(7.0);
    }
  });
});
