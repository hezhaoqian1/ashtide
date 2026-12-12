import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLD_HEIGHT, WORLD_WIDTH, type SimState } from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';
import type { BossPresentationState } from '../src/render/bossPresentation.ts';
import {
  LOW_HP_BACKING_ALPHA,
  LOW_HP_BACKING_COLOR,
  LOW_HP_BRACKET_FLASH_COLOR,
  LOW_HP_BRACKET_STEADY_COLOR,
  LOW_HP_VIGNETTE_COLOR,
  LOW_HP_VIGNETTE_MAX_ALPHA,
  LOW_HP_WARNING_PULSE_HZ,
  resolveLowHpWarningState,
  type MutableLowHpWarningState,
} from '../src/render/lowHpWarning.ts';

type ListenerFn = (...args: readonly unknown[]) => void;
type RgbTuple = readonly [number, number, number];

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface BoxRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const TOP_HUD_SAFE_FLOOR_Y = 70;
const DEFENSE_LINE_Y_GUARD = 820;
const BOTTOM_HUD_BAR_TOP_Y = 906;
const TOP_HUD_BAR_RECT: BoxRect = { x: 0, y: 0, w: WORLD_WIDTH, h: TOP_HUD_SAFE_FLOOR_Y };
const DEFENSE_LINE_AND_BELOW_RECT: BoxRect = {
  x: 0,
  y: DEFENSE_LINE_Y_GUARD,
  w: WORLD_WIDTH,
  h: WORLD_HEIGHT - DEFENSE_LINE_Y_GUARD,
};
const ARMORY_PILL_RECT: BoxRect = { x: 14, y: 852, w: 94, h: 28 };
const TOUCH_COOL_PAD_GUARD_RECT: BoxRect = { x: 420, y: 854, w: 106, h: 42 };
const BOSS_HP_BAR_RECT: BoxRect = { x: 52, y: 72, w: 436, h: 78 }; // x∈[52,488], y∈[72,150]
const ONBOARDING_BAR_RECT: BoxRect = { x: 86, y: 74, w: 368, h: 66 }; // x∈[86,454], y∈[74,140]
const PROTECTED_HUD_ZONES: ReadonlyArray<{ readonly label: string; readonly rect: BoxRect }> = [
  { label: 'TOP_HUD_BAR (y<=70)', rect: TOP_HUD_BAR_RECT },
  { label: 'DEFENSE_LINE_Y (y>=820)', rect: DEFENSE_LINE_AND_BELOW_RECT },
  { label: 'ARMORY_PILL (x∈[14,108], y∈[852,880])', rect: ARMORY_PILL_RECT },
  { label: 'TOUCH_COOL_PAD_RECT (x∈[420,526], y∈[854,896])', rect: TOUCH_COOL_PAD_GUARD_RECT },
  { label: 'BOSS_HP_BAR (x∈[52,488], y∈[72,150])', rect: BOSS_HP_BAR_RECT },
  { label: 'ONBOARDING_BAR (x∈[86,454], y∈[74,140])', rect: ONBOARDING_BAR_RECT },
];
const AUDIT_SURFACES: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbByteToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbByteToLinear(rgb[0]) +
    0.7152 * srgbByteToLinear(rgb[1]) +
    0.0722 * srgbByteToLinear(rgb[2])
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

function contrastRatio(lumA: number, lumB: number): number {
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

function rectsStrictlyOverlap(a: BoxRect, b: BoxRect): boolean {
  const eps = 1e-6;
  return (
    a.x < b.x + b.w - eps &&
    a.x + a.w > b.x + eps &&
    a.y < b.y + b.h - eps &&
    a.y + a.h > b.y + eps
  );
}

function isCornerMarginRect(r: RecordedRect): boolean {
  const inVerticalCorridor = r.y >= TOP_HUD_SAFE_FLOOR_Y && r.y + r.h <= BOTTOM_HUD_BAR_TOP_Y;
  const inHorizontalMargin = r.x + r.w <= 50 || r.x >= WORLD_WIDTH - 50;
  const isCornerSized = r.w <= 40 && r.h <= 40;
  return inVerticalCorridor && inHorizontalMargin && isCornerSized;
}

function isLowHpBracketColor(color: number): boolean {
  const [r, g, b] = unpackHex(color);
  return r >= 0xe0 && r <= 0xf8 && g >= 0x66 && g <= 0x71 && b >= 0x5c && b <= 0x71;
}

const { MockSceneBase, MockGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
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

  class MockCanvas2DGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly fillRects: RecordedRect[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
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
      this.fillPathCalls = 0;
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
      this.fillPathCalls += 1;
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

  class MockGraphics extends MockCanvas2DGraphics {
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

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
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
    public text: string;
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
    public setOrigin(_x: number, _y?: number): this {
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
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly canvasTarget = new MockDomTarget();
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (x: number, y: number): void => {
          this.cameras.main.scrollX = x;
          this.cameras.main.scrollY = y;
        },
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => {
        const g = new MockGraphics(this.textures);
        this.createdGraphics.push(g);
        return g;
      },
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

  return { MockSceneBase, MockGraphics, MockCanvas2DGraphics };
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

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  breachFlashMs: number;
  hudGfx: MockGraphicsInst;
  turretShowcase: {
    isOpen: () => boolean;
    open: (turretId: string, mode: 'unlocked' | 'locked') => void;
    close: () => void;
  };
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  cameraShake: {
    trigger: (kind: string, dirAngleRad?: number) => number;
    getActivePulseCount: () => number;
    getTraumaBudgetUsed: () => number;
  };
  cameras: {
    main: {
      scrollX: number;
      scrollY: number;
      setScroll: (x: number, y: number) => void;
    };
  };
  climaxVictoryOutro: {
    start: (
      isClimax: boolean,
      accessibility?: {
        flashEnabled?: boolean;
        flashIntensity?: number;
        reducedMotion?: boolean;
      },
    ) => {
      readonly active: boolean;
      readonly act: string;
      readonly reducedMotion: boolean;
      readonly flashFactor: number;
      readonly dawnWashAlpha: number;
    };
    update: (
      dtMs: number,
      accessibility?: {
        flashEnabled?: boolean;
        flashIntensity?: number;
        reducedMotion?: boolean;
      },
    ) => {
      readonly active: boolean;
      readonly act: string;
      readonly reducedMotion: boolean;
      readonly flashFactor: number;
      readonly dawnWashAlpha: number;
    };
    getSnapshot: () => {
      readonly active: boolean;
      readonly act: string;
      readonly reducedMotion: boolean;
      readonly flashFactor: number;
      readonly dawnWashAlpha: number;
    };
    reset: () => void;
  };
  events: {
    emit: (event: string, ...args: readonly unknown[]) => void;
  };
  lowHpWarningScratch: MutableLowHpWarningState;
  lowHpWarningInputScratch: {
    hp: number;
    maxHp: number;
    phase: string;
    visualTimeMs: number;
    overheatBorderActive: boolean;
    bossWarningPerimeterActive: boolean;
  };
  lowHpWarningA11yScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    reducedMotion: boolean;
  };
  renderHud: () => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  resetExpansionFxPools: () => void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.vacuumLanes = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.maxHp = 100;
  s.sim.hp = 100;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.armoryOpen = false;
  s.breachFlashMs = 0;
  s.prefersReducedMotion = false;
  s.visualTimeMs = 0;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  const warn = s.bossPresentation.getState().warning as unknown as { warningActive: boolean };
  warn.warningActive = false;
  s.resetExpansionFxPools();
  return { scene, s };
}

function collectLowHpRects(g: { readonly fillRects: readonly RecordedRect[] }): {
  readonly all: readonly RecordedRect[];
  readonly dark: readonly RecordedRect[];
  readonly vignette: readonly RecordedRect[];
  readonly foreground: readonly RecordedRect[];
} {
  const cornerRects = g.fillRects.filter(isCornerMarginRect);
  const dark = cornerRects.filter(
    (r) =>
      r.color === LOW_HP_BACKING_COLOR && Math.abs(r.alpha - LOW_HP_BACKING_ALPHA) < 1e-4,
  );
  const vignette = cornerRects.filter((r) => r.color === LOW_HP_VIGNETTE_COLOR);
  const foreground = cornerRects.filter((r) => isLowHpBracketColor(r.color));
  const all = cornerRects.filter(
    (r) =>
      (r.color === LOW_HP_BACKING_COLOR && Math.abs(r.alpha - LOW_HP_BACKING_ALPHA) < 1e-4) ||
      r.color === LOW_HP_VIGNETTE_COLOR ||
      isLowHpBracketColor(r.color),
  );
  return { all, dark, vignette, foreground };
}

function serializeCornerRects(rects: readonly RecordedRect[]): string {
  return rects
    .map(
      (r) =>
        `${r.x.toFixed(4)},${r.y.toFixed(4)},${r.w.toFixed(4)},${r.h.toFixed(4)},${r.color},${r.alpha.toFixed(6)}`,
    )
    .join('|');
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('[#64B-2 / R101] AshtideScene LowHpWarning renderHud() wiring', () => {
  it('activates <= 35% HP in combat with strict 2-Pass order (darkAfterBright === 0), 4-corner coverage, safe-zone clearance above DEFENSE_LINE_Y (zero overlap with ARMORY_PILL / TOUCH_COOL_PAD_RECT / top bar / Boss bar / onboarding bar), and WebGL/Canvas2D parity', () => {
    const { scene, s } = mountCleanScene();
    const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
    s.sim.hp = 20;
    s.sim.maxHp = 100;
    s.visualTimeMs = peakMs;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    const expected = resolveLowHpWarningState(
      {
        hp: 20,
        maxHp: 100,
        phase: 'combat',
        visualTimeMs: peakMs,
        overheatBorderActive: false,
        bossWarningPerimeterActive: false,
      },
      { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
    );
    expect(expected.active).toBe(true);

    // WebGL path
    s.renderHud();
    expect(s.hudGfx.strokePathCalls).toBe(0);
    expect(s.hudGfx.nanCount).toBe(0);

    const lowHp = collectLowHpRects(s.hudGfx);
    expect(lowHp.dark.length).toBe(8);
    expect(lowHp.vignette.length).toBe(8);
    expect(lowHp.foreground.length).toBe(8);
    expect(lowHp.all.length).toBe(24);

    // Strict 2-Pass order: ALL Pass-1 dark backing rects strictly before every non-dark low-HP rect
    const firstNonDarkOrder = Math.min(
      ...lowHp.vignette.map((r) => r.order),
      ...lowHp.foreground.map((r) => r.order),
    );
    const darkAfterBright = lowHp.dark.filter((r) => r.order > firstNonDarkOrder).length;
    expect(darkAfterBright).toBe(0);

    // Pass-2b foreground brackets strictly after Pass-2a corner vignette
    const lastVignetteOrder = Math.max(...lowHp.vignette.map((r) => r.order));
    const firstFgOrder = Math.min(...lowHp.foreground.map((r) => r.order));
    expect(firstFgOrder).toBeGreaterThan(lastVignetteOrder);

    // Vignette alpha cap & foreground color/alpha parity with pure module
    for (const vr of lowHp.vignette) {
      expect(vr.alpha).toBeCloseTo(expected.cornerVignetteAlpha, 6);
      expect(vr.alpha).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);
      for (const dr of lowHp.dark) {
        expect(rectsStrictlyOverlap(vr, dr)).toBe(false);
      }
    }
    for (const fr of lowHp.foreground) {
      expect(fr.color).toBe(LOW_HP_BRACKET_FLASH_COLOR);
      expect(fr.alpha).toBeCloseTo(expected.bracketAlpha, 6);
    }

    // Strict viewport & safe-zone bounds clearing top bar (0..70) and DEFENSE_LINE_Y (820..960)
    const assertZeroProtectedOverlap = (rects: readonly RecordedRect[], tag: string): void => {
      for (const r of rects) {
        expect(r.w, `${tag} w>0`).toBeGreaterThan(0);
        expect(r.h, `${tag} h>0`).toBeGreaterThan(0);
        expect(r.x, `${tag} x>=0`).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w, `${tag} x+w<=WORLD_WIDTH`).toBeLessThanOrEqual(WORLD_WIDTH);
        expect(r.y, `${tag} y>=70`).toBeGreaterThanOrEqual(TOP_HUD_SAFE_FLOOR_Y);
        expect(r.y + r.h, `${tag} y+h<=DEFENSE_LINE_Y(820)`).toBeLessThanOrEqual(
          DEFENSE_LINE_Y_GUARD,
        );
        for (const zone of PROTECTED_HUD_ZONES) {
          expect(
            rectsStrictlyOverlap(r, zone.rect),
            `${tag} rect (${r.x},${r.y},${r.w},${r.h}) must not overlap ${zone.label}`,
          ).toBe(false);
        }
      }
    };
    assertZeroProtectedOverlap(lowHp.all, 'hp=20%');

    // All 4 quadrants (TL, TR, BL, BR) covered by foreground L-brackets inside [70, 820]
    const midX = WORLD_WIDTH * 0.5;
    const midY = (TOP_HUD_SAFE_FLOOR_Y + DEFENSE_LINE_Y_GUARD) * 0.5;
    expect(lowHp.foreground.some((r) => r.x < midX && r.y < midY)).toBe(true);
    expect(lowHp.foreground.some((r) => r.x + r.w > midX && r.y < midY)).toBe(true);
    expect(lowHp.foreground.some((r) => r.x < midX && r.y + r.h > midY)).toBe(true);
    expect(lowHp.foreground.some((r) => r.x + r.w > midX && r.y + r.h > midY)).toBe(true);

    // Peak severity (1% HP Flash-ON) and exact threshold boundary (35% HP Flash-ON): 0 overlap with all protected HUD zones
    for (const checkHp of [1, 35]) {
      s.sim.hp = checkHp;
      s.sim.maxHp = 100;
      s.visualTimeMs = peakMs;
      s.renderHud();
      const checkLowHp = collectLowHpRects(s.hudGfx);
      expect(checkLowHp.all.length, `hp=${checkHp}% draws 24 rects`).toBe(24);
      assertZeroProtectedOverlap(checkLowHp.all, `hp=${checkHp}%`);
    }

    // Canvas2D fallback parity (zero strokePath, identical 24 fillRects)
    const origHud = s.hudGfx;
    const textures = (
      scene as unknown as { textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0] }
    ).textures;
    const c2dHud: MockCanvas2DGraphicsInst = new MockCanvas2DGraphics(textures);
    s.hudGfx = c2dHud as unknown as MockGraphicsInst;
    s.sim.hp = 20;
    s.renderHud();
    expect(c2dHud.nanCount).toBe(0);
    expect(serializeCornerRects(collectLowHpRects(c2dHud).all)).toBe(
      serializeCornerRects(lowHp.all),
    );
    s.hudGfx = origHud;
  });

  it('draws zero low-HP corner brackets for hp > 35%, hp <= 0, non-combat phases, armoryOpen, and turretShowcase open without stale scratch leaks', () => {
    const { s } = mountCleanScene();

    const inactiveCases: ReadonlyArray<{ readonly label: string; readonly setup: () => void }> = [
      {
        label: 'hp=35.01%',
        setup: () => {
          s.sim.phase = 'combat';
          s.sim.hp = 35.01;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'hp=100%',
        setup: () => {
          s.sim.phase = 'combat';
          s.sim.hp = 100;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'hp=0',
        setup: () => {
          s.sim.phase = 'combat';
          s.sim.hp = 0;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'hp=-5',
        setup: () => {
          s.sim.phase = 'combat';
          s.sim.hp = -5;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'phase=upgrade',
        setup: () => {
          s.sim.phase = 'upgrade';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'phase=victory',
        setup: () => {
          s.sim.phase = 'victory';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'phase=defeat',
        setup: () => {
          s.sim.phase = 'defeat';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'phase=intermission',
        setup: () => {
          s.sim.phase = 'intermission';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'phase=boss_intro',
        setup: () => {
          s.sim.phase = 'boss_intro';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
        },
      },
      {
        label: 'armoryOpen=true',
        setup: () => {
          s.sim.phase = 'combat';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
          s.armoryOpen = true;
        },
      },
      {
        label: 'turretShowcase.isOpen()=true',
        setup: () => {
          s.sim.phase = 'combat';
          s.sim.hp = 15;
          s.sim.maxHp = 100;
          s.turretShowcase.open('ridgebreaker', 'unlocked');
        },
      },
    ];

    for (const tc of inactiveCases) {
      // Prime active frame first so stale-scratch bugs are caught immediately
      s.armoryOpen = false;
      s.turretShowcase.close();
      s.sim.phase = 'combat';
      s.sim.hp = 15;
      s.sim.maxHp = 100;
      s.renderHud();
      expect(collectLowHpRects(s.hudGfx).all.length, `prime before ${tc.label}`).toBe(24);
      expect(s.lowHpWarningScratch.active).toBe(true);

      tc.setup();
      s.renderHud();
      expect(s.hudGfx.nanCount, `${tc.label}: nanCount === 0`).toBe(0);
      expect(collectLowHpRects(s.hudGfx).all.length, `${tc.label}: 0 low-HP rects`).toBe(0);
      expect(s.lowHpWarningScratch.active, `${tc.label}: scratch.active === false`).toBe(false);
    }
  });

  it('yields completely to turret.overheated and bossPresentation.warning.warningActive (and both) with zero overlap, verifies real Boss/overheat perimeter strips are drawn, and recovers cleanly', () => {
    const { s } = mountCleanScene();
    const warn = s.bossPresentation.getState().warning;
    s.sim.phase = 'combat';
    s.sim.hp = 12;
    s.sim.maxHp = 100;
    s.visualTimeMs = 172;

    // Baseline active
    s.renderHud();
    expect(collectLowHpRects(s.hudGfx).all.length).toBe(24);
    expect(s.lowHpWarningScratch.active).toBe(true);
    expect(s.lowHpWarningScratch.yieldedToHigherPriority).toBe(false);

    // Yield to overheat 4-edge border
    s.sim.turret.overheated = true;
    warn.warningActive = false;
    warn.warningIntensity = 0;
    warn.edgePulseAlpha = 0;
    s.renderHud();
    expect(s.hudGfx.nanCount).toBe(0);
    const overheatSideStrips = s.hudGfx.fillRects.filter(
      (r) => r.color === 0xf87171 && r.h > 400 && r.alpha > 0.1,
    );
    expect(overheatSideStrips.length).toBeGreaterThanOrEqual(2);
    const overheatLowHp = collectLowHpRects(s.hudGfx);
    expect(overheatLowHp.dark).toHaveLength(0);
    expect(overheatLowHp.vignette).toHaveLength(0);
    expect(overheatLowHp.foreground).toHaveLength(0);
    expect(overheatLowHp.all).toHaveLength(0);
    expect(s.lowHpWarningScratch.active).toBe(false);
    expect(s.lowHpWarningScratch.yieldedToHigherPriority).toBe(true);
    expect(s.lowHpWarningScratch.yieldReason).toBe('overheat_border');

    // Yield to real Boss warning perimeter (real BossWarningState fields!)
    s.sim.turret.overheated = false;
    warn.warningActive = true;
    warn.warningProgress = 0.5;
    warn.warningIntensity = 1;
    warn.edgePulseAlpha = 0.55;
    warn.edgeColor = 0xf87171;
    warn.edgeIsSteady = false;
    s.renderHud();
    expect(s.hudGfx.nanCount).toBe(0);
    const bossSideStrips = s.hudGfx.fillRects.filter(
      (r) => r.color === 0xf87171 && r.h > 400 && r.alpha > 0.1,
    );
    expect(bossSideStrips.length).toBeGreaterThanOrEqual(2);
    const bossLowHp = collectLowHpRects(s.hudGfx);
    expect(bossLowHp.dark).toHaveLength(0);
    expect(bossLowHp.vignette).toHaveLength(0);
    expect(bossLowHp.foreground).toHaveLength(0);
    expect(bossLowHp.all).toHaveLength(0);
    expect(s.lowHpWarningScratch.active).toBe(false);
    expect(s.lowHpWarningScratch.yieldedToHigherPriority).toBe(true);
    expect(s.lowHpWarningScratch.yieldReason).toBe('boss_warning_perimeter');

    // Yield when both active simultaneously
    s.sim.turret.overheated = true;
    warn.warningActive = true;
    warn.warningIntensity = 1;
    warn.edgePulseAlpha = 0.55;
    warn.edgeColor = 0xf87171;
    warn.edgeIsSteady = false;
    s.renderHud();
    expect(s.hudGfx.nanCount).toBe(0);
    const bothSideStrips = s.hudGfx.fillRects.filter(
      (r) => r.color === 0xf87171 && r.h > 400 && r.alpha > 0.1,
    );
    expect(bothSideStrips.length).toBeGreaterThanOrEqual(2);
    const bothLowHp = collectLowHpRects(s.hudGfx);
    expect(bothLowHp.dark).toHaveLength(0);
    expect(bothLowHp.vignette).toHaveLength(0);
    expect(bothLowHp.foreground).toHaveLength(0);
    expect(bothLowHp.all).toHaveLength(0);
    expect(s.lowHpWarningScratch.active).toBe(false);
    expect(s.lowHpWarningScratch.yieldedToHigherPriority).toBe(true);
    expect(s.lowHpWarningScratch.yieldReason).toBe('both');

    // Immediate clean recovery once both higher-priority edge owners clear
    s.sim.turret.overheated = false;
    warn.warningActive = false;
    warn.warningIntensity = 0;
    warn.edgePulseAlpha = 0;
    s.renderHud();
    expect(collectLowHpRects(s.hudGfx).all.length).toBe(24);
    expect(s.lowHpWarningScratch.active).toBe(true);
    expect(s.lowHpWarningScratch.yieldedToHigherPriority).toBe(false);
    expect(s.lowHpWarningScratch.yieldReason).toBe('none');
  });

  it('locks to 0Hz static brackets (0xe0665c, 0 vignette rects, 16 total rects) under reducedMotion and Flash-OFF across 60Hz timestamps', () => {
    const { s } = mountCleanScene();
    s.sim.phase = 'combat';
    s.sim.hp = 14;
    s.sim.maxHp = 100;

    const calmModes: ReadonlyArray<{ readonly label: string; readonly apply: () => void }> = [
      {
        label: 'prefersReducedMotion=true + Flash=100%',
        apply: () => {
          s.prefersReducedMotion = true;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: false,
          };
        },
      },
      {
        label: 'accessibility.reducedMotion=true + Flash=100%',
        apply: () => {
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: true,
          };
        },
      },
      {
        label: 'Flash-OFF (flashEnabled=false)',
        apply: () => {
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: false,
            flashIntensity: 1,
            reducedMotion: false,
          };
        },
      },
      {
        label: 'Flash-ON with intensity=0',
        apply: () => {
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 0,
            reducedMotion: false,
          };
        },
      },
    ];

    const periodMs = 1000 / LOW_HP_WARNING_PULSE_HZ;
    const sampleTimes = [0, periodMs * 0.25, periodMs * 0.5, periodMs * 0.75, 1337];

    let canonicalSnap = '';
    for (const mode of calmModes) {
      mode.apply();
      for (const tMs of sampleTimes) {
        s.visualTimeMs = tMs;
        s.renderHud();
        expect(s.hudGfx.nanCount, `${mode.label} @${tMs}ms`).toBe(0);
        const lowHp = collectLowHpRects(s.hudGfx);
        expect(lowHp.dark.length, `${mode.label} dark=8`).toBe(8);
        expect(lowHp.vignette.length, `${mode.label} vignette=0`).toBe(0);
        expect(lowHp.foreground.length, `${mode.label} fg=8`).toBe(8);
        expect(lowHp.all.length, `${mode.label} total=16`).toBe(16);
        for (const fr of lowHp.foreground) {
          expect(fr.color, `${mode.label} steady color`).toBe(LOW_HP_BRACKET_STEADY_COLOR);
        }
        const snap = serializeCornerRects(lowHp.all);
        if (canonicalSnap.length === 0) {
          canonicalSnap = snap;
        } else {
          expect(snap, `${mode.label} @${tMs}ms exact 0Hz invariance`).toBe(canonicalSnap);
        }
      }
    }
  });

  it('fails closed with zero NaN on non-finite flashIntensity and invalid sim HP/time inputs', () => {
    const { s } = mountCleanScene();
    s.sim.phase = 'combat';
    s.sim.hp = 15;
    s.sim.maxHp = 100;
    s.visualTimeMs = 172;

    // Non-finite flashIntensity: fails closed on flash (calm steady brackets, 0 vignette, 0 NaN)
    for (const badFi of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      s.prefersReducedMotion = false;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: badFi,
      };
      s.renderHud();
      expect(s.hudGfx.nanCount, `flashIntensity=${String(badFi)} nanCount === 0`).toBe(0);
      const lowHp = collectLowHpRects(s.hudGfx);
      expect(lowHp.all.length, `flashIntensity=${String(badFi)} steady 16 rects`).toBe(16);
      expect(lowHp.vignette.length, `flashIntensity=${String(badFi)} 0 vignette`).toBe(0);
      for (const fr of lowHp.foreground) {
        expect(fr.color).toBe(LOW_HP_BRACKET_STEADY_COLOR);
      }
    }

    // Non-finite hp / maxHp / visualTimeMs: fails closed completely (0 low-HP rects, 0 NaN)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    const badSimCases: ReadonlyArray<{ readonly label: string; readonly apply: () => void }> = [
      { label: 'hp=NaN', apply: () => { s.sim.hp = Number.NaN; s.sim.maxHp = 100; s.visualTimeMs = 100; } },
      { label: 'hp=Infinity', apply: () => { s.sim.hp = Number.POSITIVE_INFINITY; s.sim.maxHp = 100; s.visualTimeMs = 100; } },
      { label: 'maxHp=0', apply: () => { s.sim.hp = 10; s.sim.maxHp = 0; s.visualTimeMs = 100; } },
      { label: 'maxHp=NaN', apply: () => { s.sim.hp = 10; s.sim.maxHp = Number.NaN; s.visualTimeMs = 100; } },
      { label: 'visualTimeMs=NaN', apply: () => { s.sim.hp = 10; s.sim.maxHp = 100; s.visualTimeMs = Number.NaN; } },
    ];
    for (const tc of badSimCases) {
      tc.apply();
      s.renderHud();
      expect(s.hudGfx.nanCount, `${tc.label}: nanCount === 0`).toBe(0);
      expect(collectLowHpRects(s.hudGfx).all.length, `${tc.label}: 0 low-HP rects`).toBe(0);
      expect(s.lowHpWarningScratch.active, `${tc.label}: active === false`).toBe(false);
    }
  });

  it('ramps monotonically across all 101 flashIntensity steps (0%..100%) on rendered hudGfx rects with 0 float/8-bit inversions, smooth 0%->1%, and WCAG >= 3.05:1', () => {
    const { s } = mountCleanScene();
    const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
    s.sim.phase = 'combat';
    s.sim.hp = 15;
    s.sim.maxHp = 100;
    s.visualTimeMs = peakMs;

    const samples: Array<{
      readonly color: number;
      readonly alpha: number;
      readonly thick: number;
      readonly vigAlpha: number;
    }> = [];

    for (let pct = 0; pct <= 100; pct += 1) {
      s.prefersReducedMotion = false;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: pct > 0,
        flashIntensity: pct / 100,
      };
      s.renderHud();
      expect(s.hudGfx.nanCount).toBe(0);
      const lowHp = collectLowHpRects(s.hudGfx);
      expect(lowHp.dark.length).toBe(8);
      expect(lowHp.foreground.length).toBe(8);
      const topLeftFgH = lowHp.foreground[0]!;
      const vigAlpha = lowHp.vignette.length > 0 ? lowHp.vignette[0]!.alpha : 0;
      samples.push({
        color: topLeftFgH.color,
        alpha: topLeftFgH.alpha,
        thick: topLeftFgH.h,
        vigAlpha,
      });
    }

    expect(samples[0]!.color).toBe(LOW_HP_BRACKET_STEADY_COLOR);
    expect(samples[100]!.color).toBe(LOW_HP_BRACKET_FLASH_COLOR);
    expect(samples[0]!.vigAlpha).toBe(0);
    expect(samples[100]!.vigAlpha).toBeLessThanOrEqual(LOW_HP_VIGNETTE_MAX_ALPHA);
    expect(Math.abs(samples[1]!.alpha - samples[0]!.alpha)).toBeLessThan(0.005);
    expect(Math.abs(samples[1]!.thick - samples[0]!.thick)).toBeLessThan(0.01);
    expect(Math.abs(samples[1]!.vigAlpha - samples[0]!.vigAlpha)).toBeLessThan(0.005);

    const backingRgb = unpackHex(LOW_HP_BACKING_COLOR);
    for (const surf of AUDIT_SURFACES) {
      const bgRgb = unpackHex(surf.hex);
      const backedF = blendFloat(backingRgb, LOW_HP_BACKING_ALPHA, bgRgb);
      const backed8 = blend8Bit(backingRgb, LOW_HP_BACKING_ALPHA, bgRgb);
      const backedLumF = rgbLum(backedF);
      const backedLum8 = rgbLum(backed8);
      let prevF = -1;
      let prev8 = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const cur = samples[pct]!;
        const fgRgb = unpackHex(cur.color);
        const compF = rgbLum(blendFloat(fgRgb, cur.alpha, backedF));
        const comp8 = rgbLum(blend8Bit(fgRgb, cur.alpha, backed8));
        expect(
          contrastRatio(compF, backedLumF),
          `float WCAG >= 3.05 over ${surf.label} @${pct}%`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          contrastRatio(comp8, backedLum8),
          `8-bit WCAG >= 3.05 over ${surf.label} @${pct}%`,
        ).toBeGreaterThanOrEqual(3.05);
        if (pct > 0) {
          expect(compF, `float mono ${surf.label} @${pct}%`).toBeGreaterThanOrEqual(prevF - 1e-12);
          expect(comp8, `8-bit mono ${surf.label} @${pct}%`).toBeGreaterThanOrEqual(prev8 - 1e-12);
        }
        prevF = compF;
        prev8 = comp8;
      }
    }
  });

  it('reuses preallocated scratch objects across 120 60Hz frames (zero hot-path allocations) and enforces scene wiring hygiene', () => {
    const { s } = mountCleanScene();
    s.sim.phase = 'combat';
    s.sim.hp = 18;
    s.sim.maxHp = 100;

    const initialStateScratch = s.lowHpWarningScratch;
    const initialInputScratch = s.lowHpWarningInputScratch;
    const initialA11yScratch = s.lowHpWarningA11yScratch;
    expect(initialStateScratch).toBeDefined();
    expect(initialInputScratch).toBeDefined();
    expect(initialA11yScratch).toBeDefined();

    for (let frame = 0; frame < 120; frame += 1) {
      s.visualTimeMs = frame * (1000 / 60);
      s.renderHud();
      expect(Object.is(s.lowHpWarningScratch, initialStateScratch)).toBe(true);
      expect(Object.is(s.lowHpWarningInputScratch, initialInputScratch)).toBe(true);
      expect(Object.is(s.lowHpWarningA11yScratch, initialA11yScratch)).toBe(true);
      expect(s.hudGfx.nanCount).toBe(0);
    }

    // Static check: renderHud() wiring calls resolveLowHpWarningState with preallocated scratches (no inline object literals anywhere)
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const drawIdx = sceneSrc.indexOf('drawLowHpCornerBrackets(');
    expect(drawIdx).toBeGreaterThan(0);
    const snippet = sceneSrc.slice(Math.max(0, drawIdx - 1200), drawIdx + 300);
    expect(snippet).toContain('this.lowHpWarningInputScratch');
    expect(snippet).toContain('this.lowHpWarningA11yScratch');
    expect(snippet).toContain('this.lowHpWarningScratch');
    expect(snippet).toContain('resolveLowHpWarningState(');
    expect(snippet).toContain('DEFENSE_LINE_Y');
    expect(sceneSrc).not.toMatch(/resolveLowHpWarningState\(\s*\{/);
  });

  it('resets lowHpWarningScratch in-place (active === false, cornerVignetteAlpha === 0) on startNewRun() and SHUTDOWN (handleSceneCleanup)', () => {
    const { s } = mountCleanScene();
    const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
    const initialStateScratch = s.lowHpWarningScratch;
    const initialInputScratch = s.lowHpWarningInputScratch;
    const initialA11yScratch = s.lowHpWarningA11yScratch;

    // 1. Prime active Flash-ON low-HP state -> startNewRun() must immediately reset scratch in-place
    s.sim.phase = 'combat';
    s.sim.hp = 12;
    s.sim.maxHp = 100;
    s.visualTimeMs = peakMs;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.prefersReducedMotion = false;
    s.renderHud();
    expect(s.lowHpWarningScratch.active).toBe(true);
    expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBeGreaterThan(0);
    expect(s.lowHpWarningScratch.pulse01).toBeGreaterThan(0.9);

    s.startNewRun(20261211);
    expect(Object.is(s.lowHpWarningScratch, initialStateScratch)).toBe(true);
    expect(Object.is(s.lowHpWarningInputScratch, initialInputScratch)).toBe(true);
    expect(Object.is(s.lowHpWarningA11yScratch, initialA11yScratch)).toBe(true);
    expect(s.lowHpWarningScratch.active).toBe(false);
    expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBe(0);
    expect(s.lowHpWarningScratch.pulse01).toBe(0);
    expect(s.lowHpWarningScratch.bracketAlpha).toBe(0);

    // 2. Re-prime active Flash-ON low-HP state + latched prefersReducedMotion -> SHUTDOWN must reset both
    s.sim.phase = 'combat';
    s.sim.hp = 10;
    s.sim.maxHp = 100;
    s.visualTimeMs = peakMs;
    s.prefersReducedMotion = false;
    s.renderHud();
    expect(s.lowHpWarningScratch.active).toBe(true);
    expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBeGreaterThan(0);

    s.prefersReducedMotion = true;
    s.events.emit('shutdown');
    expect(s.prefersReducedMotion).toBe(false);
    expect(Object.is(s.lowHpWarningScratch, initialStateScratch)).toBe(true);
    expect(Object.is(s.lowHpWarningInputScratch, initialInputScratch)).toBe(true);
    expect(Object.is(s.lowHpWarningA11yScratch, initialA11yScratch)).toBe(true);
    expect(s.lowHpWarningScratch.active).toBe(false);
    expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBe(0);
    expect(s.lowHpWarningScratch.pulse01).toBe(0);
    expect(s.lowHpWarningScratch.bracketAlpha).toBe(0);
    expect(s.lowHpWarningA11yScratch.reducedMotion).toBe(false);
  });

  it('[R102-P2-2] live matchMedia(prefers-reduced-motion) false -> true immediately clamps lowHpWarningScratch to steady 0-vignette, resets cameraShake + cameras.main scroll, and syncs climaxVictoryOutro to low-flash (flashFactor === 0, dawnWashAlpha === 0.18)', () => {
    const savedWindow = (globalThis as Record<string, unknown>).window;
    let reducedMotionMatches = false;
    const mqlListeners = new Set<(ev: { matches: boolean }) => void>();
    const emitReducedMotion = (matches: boolean): void => {
      reducedMotionMatches = matches;
      for (const fn of mqlListeners) {
        fn({ matches });
      }
    };

    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: (query: string) => {
        if (query === '(prefers-reduced-motion: reduce)') {
          return {
            get matches() {
              return reducedMotionMatches;
            },
            addEventListener: (_type: string, fn: (ev: { matches: boolean }) => void) => {
              mqlListeners.add(fn);
            },
            removeEventListener: (_type: string, fn: (ev: { matches: boolean }) => void) => {
              mqlListeners.delete(fn);
            },
          };
        }
        return { matches: false };
      },
    };

    try {
      const { s } = mountCleanScene();
      const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
      const initialStateScratch = s.lowHpWarningScratch;

      expect(mqlListeners.size).toBe(1);
      expect(s.prefersReducedMotion).toBe(false);

      // 1. Seed active Flash-ON low-HP warning at peak pulse
      s.sim.phase = 'combat';
      s.sim.hp = 12;
      s.sim.maxHp = 100;
      s.visualTimeMs = peakMs;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.renderHud();
      expect(s.lowHpWarningScratch.active).toBe(true);
      expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBeGreaterThan(0);
      expect(s.lowHpWarningScratch.pulse01).toBeGreaterThan(0.9);
      expect(s.lowHpWarningScratch.bracketColor).toBe(LOW_HP_BRACKET_FLASH_COLOR);

      // 2. Seed active camera shake + non-zero camera scroll
      s.cameraShake.trigger('turret_hit');
      s.cameras.main.setScroll(4.2, -3.5);
      expect(s.cameraShake.getActivePulseCount()).toBeGreaterThan(0);
      expect(s.cameraShake.getTraumaBudgetUsed()).toBeGreaterThan(0);
      expect(s.cameras.main.scrollX).toBe(4.2);
      expect(s.cameras.main.scrollY).toBe(-3.5);

      // 3. Seed active climaxVictoryOutro in tide_recede peak plateau (elapsed = 2200ms)
      s.climaxVictoryOutro.start(true, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      });
      const preOutro = s.climaxVictoryOutro.update(2200, {
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      });
      expect(preOutro.active).toBe(true);
      expect(preOutro.act).toBe('tide_recede');
      expect(preOutro.reducedMotion).toBe(false);
      expect(preOutro.flashFactor).toBe(1);
      expect(preOutro.dawnWashAlpha).toBeGreaterThanOrEqual(0.38);

      // Live OS toggle: reducedMotion false -> true (NO renderHud / update called afterward!)
      emitReducedMotion(true);

      // Verify lowHpWarningScratch updated in-place to steady 0-vignette state
      expect(Object.is(s.lowHpWarningScratch, initialStateScratch)).toBe(true);
      expect(s.lowHpWarningScratch.active).toBe(true);
      expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBe(0);
      expect(s.lowHpWarningScratch.pulse01).toBe(0);
      expect(s.lowHpWarningScratch.bracketColor).toBe(LOW_HP_BRACKET_STEADY_COLOR);

      // Verify cameraShake & cameras.main scroll immediately zeroed
      expect(s.cameraShake.getActivePulseCount()).toBe(0);
      expect(s.cameraShake.getTraumaBudgetUsed()).toBe(0);
      expect(s.cameras.main.scrollX).toBe(0);
      expect(s.cameras.main.scrollY).toBe(0);

      // Verify climaxVictoryOutro snapshot immediately synced to low-flash steady state
      const postOutro = s.climaxVictoryOutro.getSnapshot();
      expect(postOutro.active).toBe(true);
      expect(postOutro.reducedMotion).toBe(true);
      expect(postOutro.flashFactor).toBe(0);
      expect(postOutro.dawnWashAlpha).toBeCloseTo(0.18, 6);

      // Live toggle back true -> false restores Flash-ON low-HP & climaxVictoryOutro states cleanly
      emitReducedMotion(false);
      expect(s.lowHpWarningScratch.active).toBe(true);
      expect(s.lowHpWarningScratch.cornerVignetteAlpha).toBeGreaterThan(0);
      expect(s.lowHpWarningScratch.bracketColor).toBe(LOW_HP_BRACKET_FLASH_COLOR);
      const restoredOutro = s.climaxVictoryOutro.getSnapshot();
      expect(restoredOutro.reducedMotion).toBe(false);
      expect(restoredOutro.flashFactor).toBe(1);
      expect(restoredOutro.dawnWashAlpha).toBeGreaterThanOrEqual(0.38);

      s.climaxVictoryOutro.reset();
    } finally {
      while (activeScenes.length > 0) {
        const sc = activeScenes.pop()!;
        (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
      }
      if (savedWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = savedWindow;
      }
    }
  });
});
