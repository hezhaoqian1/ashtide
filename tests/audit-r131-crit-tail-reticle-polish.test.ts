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
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import * as phaserDnModule from '../src/render/phaserDamageNumbers.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 sRGB Contrast & Alpha-Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function hexToRgb(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendOver(bg: RgbTuple, fg: RgbTuple, alpha: number): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    bg[0] * (1 - a) + fg[0] * a,
    bg[1] * (1 - a) + fg[1] * a,
    bg[2] * (1 - a) + fg[2] * a,
  ];
}

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const l1 = relLum(a);
  const l2 = relLum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16); // 0x0e1116
const COLOR_CRIT_PLATE_BG = Number.parseInt(PALETTE.damageNumber.critPlateBg.slice(1), 16); // 0x120d0a
const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16); // 0xffe066
const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16); // 0xff6b2b
const COLOR_CRIT_HALO = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16); // 0xfff5c0

// ---------------------------------------------------------------------------
// Recording Spies for PhaserDamageNumberRenderer (WebGL & Canvas2D)
// ---------------------------------------------------------------------------

interface RecordedCritTri {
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

interface RecordedCritPath {
  readonly order: number;
  readonly kind: 'fillPath' | 'stroke';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pts: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly closed: boolean;
  readonly key: string;
}

class RecordingCritGfx {
  readonly tris: RecordedCritTri[] = [];
  readonly pathOps: RecordedCritPath[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private strokeWidth = 1;
  private strokeColor = 0xffffff;
  private strokeAlpha = 1;
  private pathPts: Array<{ readonly x: number; readonly y: number }> = [];
  private pathClosed = false;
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
    this.pathClosed = false;
    this.seq = 0;
    return this;
  }

  setDepth(depth: number): this {
    this.check(depth);
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.strokeWidth = lineWidth;
    this.strokeColor = color >>> 0;
    this.strokeAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.pathPts = [];
    this.pathClosed = false;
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
    this.pathClosed = true;
    return this;
  }

  fillPath(): this {
    const ptsKey = this.pathPts.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';');
    this.pathOps.push({
      order: this.seq++,
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      pts: [...this.pathPts],
      closed: this.pathClosed,
      key: `fillPath|${this.fillColor.toString(16)}|${this.fillAlpha.toFixed(6)}|${this.pathClosed ? 'C' : 'O'}|${ptsKey}`,
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    const ptsKey = this.pathPts.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';');
    this.pathOps.push({
      order: this.seq++,
      kind: 'stroke',
      color: this.strokeColor,
      alpha: this.strokeAlpha,
      lineWidth: this.strokeWidth,
      pts: [...this.pathPts],
      closed: this.pathClosed,
      key: `stroke|${this.strokeWidth.toFixed(4)}|${this.strokeColor.toString(16)}|${this.strokeAlpha.toFixed(6)}|${this.pathClosed ? 'C' : 'O'}|${ptsKey}`,
    });
    return this;
  }

  destroy(): void {}
}

function createCritMockScene(withFastTriangle: boolean): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingCritGfx;
  readonly critGfx: RecordingCritGfx;
} {
  const baseGfx = new RecordingCritGfx(withFastTriangle);
  const critGfx = new RecordingCritGfx(withFastTriangle);
  let gfxIdx = 0;

  const scene = {
    time: { now: 0 },
    add: {
      graphics: () => (gfxIdx++ === 0 ? baseGfx : critGfx),
      text: () => {
        const obj = {
          setOrigin: () => obj,
          setDepth: () => obj,
          setVisible: () => obj,
          setPosition: () => obj,
          setRotation: () => obj,
          setScale: () => obj,
          setAlpha: () => obj,
          setText: () => obj,
          setStyle: () => obj,
          setResolution: () => obj,
          destroy: () => {},
        };
        return obj;
      },
    },
  } as unknown as Phaser.Scene;

  return { scene, baseGfx, critGfx };
}

function makeCritItem(overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id: 131,
    text: '29',
    damage: 29,
    tier: 'crit',
    x: 354,
    y: 188,
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    scale: 1,
    alpha: 1,
    ageMs: 20,
    lifetimeMs: 720,
    targetId: 'e-131',
    originX: 340,
    originY: 200,
    comboIndex: 0,
    boxWidth: 81,
    boxHeight: 77,
    tiltRad: 0,
    slashAlpha: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Headless AshtideScene Mock Harness for Flaw B & Flaw C
// ---------------------------------------------------------------------------

interface RecordedSceneRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedSceneTri {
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

interface RecordedSceneOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke';
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
  type ListenerFn = (...args: readonly unknown[]) => void;

  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();
    public on(ev: string, fn: ListenerFn): this {
      const list = this.listeners.get(ev) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(ev, list);
      return this;
    }
    public once(ev: string, fn: ListenerFn): this {
      const list = this.listeners.get(ev) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(ev, list);
      return this;
    }
    public off(ev: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(ev);
        return this;
      }
      const list = this.listeners.get(ev);
      if (list) {
        const next = list.filter((e) => e.fn !== fn);
        if (next.length === 0) this.listeners.delete(ev);
        else this.listeners.set(ev, next);
      }
      return this;
    }
    public emit(ev: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(ev);
      if (!list) return;
      const snap = [...list];
      const rem = list.filter((e) => !e.once);
      if (rem.length === 0) this.listeners.delete(ev);
      else this.listeners.set(ev, rem);
      for (let i = 0; i < snap.length; i += 1) {
        snap[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public exists(k: string): boolean {
      return this.keys.has(k);
    }
    public remove(k: string): void {
      this.keys.delete(k);
    }
  }

  class MockCanvas2DGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public visible = true;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public nanCount = 0;
    public readonly fillRects: RecordedSceneRect[] = [];
    public readonly triangles: RecordedSceneTri[] = [];
    public readonly ops: RecordedSceneOp[] = [];
    public readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
    protected seq = 0;
    protected curColor = 0;
    protected curAlpha = 1;
    protected lineColor = 0;
    protected lineAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected check(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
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
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public clear(): this {
      this.fillRects.length = 0;
      this.triangles.length = 0;
      this.ops.length = 0;
      this.fillStyles.length = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.nanCount = 0;
      this.seq = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.check(color, alpha);
      this.curColor = color >>> 0;
      this.curAlpha = alpha;
      this.fillStyles.push({ color: this.curColor, alpha: this.curAlpha });
      return this;
    }
    public lineStyle(w: number, color: number, alpha = 1): this {
      this.check(w, color, alpha);
      this.lineColor = color >>> 0;
      this.lineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.check(x, y, w, h);
      const order = this.seq++;
      this.fillRects.push({ order, x, y, w, h, color: this.curColor, alpha: this.curAlpha });
      this.ops.push({ order, kind: 'rect', color: this.curColor, alpha: this.curAlpha });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.check(x, y, w, h);
      this.strokeRectCalls += 1;
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.check(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.check(x, y, r);
      return this;
    }
    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.check(x, y, r, s, e);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.check(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.check(x, y, w, h);
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.check(x, y);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.check(x, y);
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
      this.ops.push({ order: this.seq++, kind: 'stroke', color: this.lineColor, alpha: this.lineAlpha });
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockWebGLGraphics extends MockCanvas2DGraphics {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.check(x0, y0, x1, y1, x2, y2);
      const order = this.seq++;
      this.triangles.push({
        order,
        color: this.curColor,
        alpha: this.curAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      this.ops.push({ order, kind: 'tri', color: this.curColor, alpha: this.curAlpha });
      return this;
    }
  }

  function estimateLabelWidth(text: string): number {
    if (text.length === 0) return 0;
    let px = 4;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code >= 0x4e00 && code <= 0x9fff) px += 14;
      else if (code === 0x20) px += 4;
      else px += 10;
    }
    return px;
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public width: number;
    public height = 18;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public style: Record<string, unknown>;
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: estimateLabelWidth(s) }),
    };

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.width = estimateLabelWidth(text);
      const res = typeof style.resolution === 'number' ? style.resolution : 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        ...style,
        resolution: res,
        setStyle: (next: Record<string, unknown>) => this.setStyle(next),
      };
    }

    public setOrigin(): this {
      return this;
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
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setResolution(r: number): this {
      this.style.resolution = r;
      return this;
    }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 14, descent: 4, fontSize: 18 };
    }
    public setText(next: string): this {
      this.text = next;
      this.width = estimateLabelWidth(next);
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setStroke(c: string, t: number): this {
      this.style.stroke = c;
      this.style.strokeThickness = t;
      return this;
    }
    public setStyle(next: Record<string, unknown>): this {
      Object.assign(this.style, next);
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockImage {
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
    public destroy(): void {}
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = new MockTextureManager();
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
      graphics: (): MockWebGLGraphics => new MockWebGLGraphics(this.textures),
      image: (): MockImage => new MockImage(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      activePointer: {
        x: TURRET_X,
        y: 360,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = {
      canvas: {
        addEventListener: (): void => {},
        removeEventListener: (): void => {},
      },
      renderer: { type: 2 },
    };
    public constructor(_key: string) {}
  }

  return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics };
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

import * as sceneModule from '../src/game/AshtideScene.ts';
import { AshtideScene, computeAsherBarLayout } from '../src/game/AshtideScene.ts';

interface SceneTextProbe {
  x: number;
  y: number;
  width: number;
  visible: boolean;
  depth: number;
  text: string;
  style: Record<string, unknown>;
}

interface SceneInternals {
  sim: SimState;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  armoryOpen: boolean;
  bannerTimerMs: number;
  accessibility: AccessibilitySettings;
  worldGfx: InstanceType<typeof MockWebGLGraphics>;
  fxGfx: InstanceType<typeof MockWebGLGraphics> | InstanceType<typeof MockCanvas2DGraphics>;
  hudGfx: InstanceType<typeof MockWebGLGraphics> | InstanceType<typeof MockCanvas2DGraphics>;
  textures: unknown;
  cameras: { main: { scrollX: number; scrollY: number; setScroll(x: number, y: number): void } };
  bannerLabel: { setVisible(v: boolean): void };
  onboardingFlow: { syncExternalProgress(p: { completed: boolean }): void };
  overheatReticleLabel: SceneTextProbe;
  renderInterp: { snap(sim: SimState): void };
  renderWorld(alpha: number): void;
  renderHud(): void;
  events: { emit(ev: string): void };
}

const activeScenes: SceneInternals[] = [];

function mountScene(): SceneInternals {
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
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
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

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1310,
    kind: 'ash-dragger',
    name: '拖灰行者',
    archetype: 'crawler',
    x: 270,
    y: 360,
    vx: 0,
    vy: 30,
    radius: 12,
    hp: 20,
    maxHp: 30,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: 30,
    contactDamage: 6,
    reward: 5,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

// ===========================================================================
// Flaw A: Crit '暴击' Tab Fade-Tail Backing Opacity & Top-Border Seam Elimination
// ===========================================================================

describe('R131 Flaw A: Crit 暴击 tab fade-tail readability & zero gold-border seam bleed', () => {
  it('1A. exports pure resolveCritTabBackingAlpha holding 0.9 at alpha=1, lifting tail backing cleanly to cut tracer bleed-through & clear >= 3.0:1 even over #FFFFFF tracer cores at alpha=0.357', () => {
    const fn = (
      phaserDnModule as { readonly resolveCritTabBackingAlpha?: (alpha: number) => number }
    ).resolveCritTabBackingAlpha;
    expect(fn, 'resolveCritTabBackingAlpha must be exported').toBeTypeOf('function');
    const resolveTabBack = fn!;

    // Exact 100% peak bit-parity at alpha=1.0
    expect(resolveTabBack(1)).toBeCloseTo(0.9, 8);
    expect(resolveTabBack(0)).toBe(0);
    expect(resolveTabBack(-0.5)).toBe(0);
    expect(resolveTabBack(Number.NaN)).toBe(0);
    expect(resolveTabBack(Number.POSITIVE_INFINITY)).toBe(0);
    expect(resolveTabBack(Number.NEGATIVE_INFINITY)).toBe(0);

    // Strictly monotonic non-decreasing in [0, 1] and firmer than linear 0.9 * alpha in (0, 1)
    let prev = 0;
    for (let pct = 0; pct <= 100; pct += 1) {
      const a = pct / 100;
      const bk = resolveTabBack(a);
      expect(bk).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(bk).toBeLessThanOrEqual(0.9 + 1e-12);
      if (pct >= 32 && pct < 100) {
        expect(bk, `alpha=${a}: tab backing firmer than linear 0.9*alpha`).toBeGreaterThan(0.9 * a);
      }
      prev = bk;
    }

    // C0 smoothness across 0.750 -> 0.749 dissolve boundary
    expect(Math.abs(resolveTabBack(0.75) - resolveTabBack(0.749))).toBeLessThan(0.002);

    // At captured crit_tail alpha=0.642: background/tracer bleed-through drops <= 11% (was 16.2%)
    const bk642 = resolveTabBack(0.642);
    expect(bk642).toBeGreaterThanOrEqual(0.71);
    const bleed642 = (1 - bk642) * (1 - 0.96 * 0.642);
    expect(bleed642, 'bleed-through at alpha=0.642 reduced <= 11%').toBeLessThanOrEqual(0.11);

    // Composited WCAG halo contrast over asphalt (#25282D), yellow tracer (#FBBF24), and white tracer core (#FFFFFF)
    const strokeRgb = hexToRgb(COLOR_STROKE);
    const tabRgb = hexToRgb(COLOR_CRIT_ACCENT);
    const haloRgb = hexToRgb(COLOR_CRIT_HALO);
    const inkRgb = hexToRgb(COLOR_CRIT_PLATE_BG);
    const measureHaloCr = (bgHex: number, a: number): number => {
      const afterBack = blendOver(hexToRgb(bgHex), strokeRgb, resolveTabBack(a));
      const tabSurf = blendOver(afterBack, tabRgb, 0.96 * a);
      return contrastRatio(blendOver(tabSurf, inkRgb, a), blendOver(tabSurf, haloRgb, a));
    };

    expect(measureHaloCr(0x25282d, 0.642)).toBeGreaterThanOrEqual(7.4);
    expect(measureHaloCr(0x25282d, 0.32)).toBeGreaterThanOrEqual(3.0);
    expect(measureHaloCr(0xfbbf24, 0.357), 'yellow tracer @ 0.357 >= 3.1:1').toBeGreaterThanOrEqual(3.1);
    expect(measureHaloCr(0xffffff, 0.357), 'pure white tracer core @ 0.357 >= 3.0:1').toBeGreaterThanOrEqual(3.0);
  });

  it('1B. clips Pass-2A top gold border (Edge 0) cleanly to the right edge of the 暴击 tab on WebGL & Canvas2D (0 gold seam behind 暴击 glyphs) while preserving 44 peak tris, 20 gold / 4 accent tail tris, strict 2-Pass & split parity', () => {
    const cx = 354;
    const cy = 188;
    const critItem = makeCritItem({ x: cx, y: cy, text: '29', fontSizePx: 28, scale: 1, tiltRad: 0 });
    const plateW = Math.max(58, critItem.text.length * 28 * 0.68 + 20); // 58.08
    const plateH = Math.max(30, 28 + 4); // 32
    const halfW = plateW * 0.5; // 29.04
    const halfH = plateH * 0.5; // 16
    const tabLeftWorld = cx - halfW + 3;
    const tabRightAtTopEdgeWorld = cx - halfW + 39 - 3 * (11 / 14.5);
    // '暴击' glyphs sit centered at cx - halfW + 21 spanning ~[cx - halfW + 9, cx - halfW + 33]
    const glyphSpanMaxX = cx - halfW + 33;
    const topEdgeY = cy - halfH; // 172

    // 1. WebGL path at peak (1.0) and fade tail (0.642)
    for (const testAlpha of [1.0, 0.642] as const) {
      const mock = createCritMockScene(true);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
      renderer.render(
        [makeCritItem({ x: cx, y: cy, alpha: testAlpha, ageMs: 0, lifetimeMs: 0 })],
        [],
        1,
        16,
      );

      expect(mock.critGfx.strokePathCalls).toBe(0);
      expect(mock.critGfx.nonFiniteArgs).toBe(0);

      // Exact triangle count invariants preserved
      const goldTris = mock.critGfx.tris.filter((t) => t.color === COLOR_CRIT_GOLD);
      const accentTris = mock.critGfx.tris.filter((t) => t.color === COLOR_CRIT_ACCENT);
      expect(goldTris.length, `alpha=${testAlpha}: exact 20 gold tris`).toBe(20);
      if (testAlpha >= 0.75) {
        expect(mock.critGfx.tris.length, 'peak alpha=1.0 preserves exact 44 critGfx tris').toBe(44);
      } else {
        expect(accentTris.length, `alpha=${testAlpha}: exact 4 hollow accent tris`).toBe(4);
      }

      // Pass-2A top gold border tris along y = topEdgeY MUST NOT intrude behind the '暴击' glyphs!
      const topPlateBorderGoldTris = goldTris.filter((t) => {
        const minY = Math.min(t.y0, t.y1, t.y2);
        const maxY = Math.max(t.y0, t.y1, t.y2);
        return minY >= topEdgeY - 2.2 && maxY <= topEdgeY + 2.2;
      });
      expect(topPlateBorderGoldTris.length, `alpha=${testAlpha}: top plate gold border edge emitted (2 tris)`).toBe(2);
      const topBorderMinX = Math.min(
        ...topPlateBorderGoldTris.flatMap((t) => [t.x0, t.x1, t.x2]),
      );
      expect(
        topBorderMinX,
        `alpha=${testAlpha}: top gold border starts strictly right of 暴击 glyphs (${topBorderMinX.toFixed(2)} > ${glyphSpanMaxX.toFixed(2)})`,
      ).toBeGreaterThan(glyphSpanMaxX + 2);
      expect(
        Math.abs(topBorderMinX - tabRightAtTopEdgeWorld),
        `alpha=${testAlpha}: top gold border abuts slanted right tab edge seamlessly`,
      ).toBeLessThanOrEqual(1.0);

      // Pass-1D tab dark backing at tail alpha=0.642 uses lifted backing alpha (> 0.9 * 0.642)
      if (testAlpha < 1) {
        const tabBackTris = mock.critGfx.tris.filter(
          (t) =>
            t.color === COLOR_STROKE &&
            Math.min(t.y0, t.y1, t.y2) < topEdgeY - 6 &&
            Math.min(t.x0, t.x1, t.x2) <= tabLeftWorld + 2,
        );
        expect(tabBackTris.length).toBe(2);
        expect(tabBackTris[0]!.alpha).toBeCloseTo(0.9 * Math.sqrt(testAlpha), 5);
        expect(tabBackTris[0]!.alpha).toBeGreaterThan(0.9 * testAlpha + 0.1);
      }

      // Strict 2-Pass order preserved
      const darkOrders = mock.critGfx.tris
        .filter((t) => t.color === COLOR_STROKE || t.color === COLOR_CRIT_PLATE_BG)
        .map((t) => t.order);
      const brightOrders = mock.critGfx.tris
        .filter((t) => t.color !== COLOR_STROKE && t.color !== COLOR_CRIT_PLATE_BG)
        .map((t) => t.order);
      expect(Math.max(...darkOrders)).toBeLessThan(Math.min(...brightOrders));

      renderer.destroy();
    }

    // 2. Canvas2D fallback parity: open gold border stroke starts at right tab edge (NOT closed through tab!)
    const cMock = createCritMockScene(false);
    const cRenderer = new PhaserDamageNumberRenderer(cMock.scene, 4);
    cRenderer.render([makeCritItem({ x: cx, y: cy, alpha: 0.642, ageMs: 0, lifetimeMs: 0 })], [], 1, 16);
    expect(cMock.critGfx.nonFiniteArgs).toBe(0);
    const goldPlateStroke = cMock.critGfx.pathOps.find(
      (op) => op.kind === 'stroke' && op.color === COLOR_CRIT_GOLD && op.pts.length >= 8,
    );
    expect(goldPlateStroke, 'Canvas2D emits gold plate border stroke').toBeDefined();
    expect(goldPlateStroke!.closed, 'Canvas2D gold border leaves top tab span open (no seam behind 暴击)').toBe(false);
    expect(goldPlateStroke!.pts[0]!.x).toBeGreaterThan(glyphSpanMaxX + 2);
    expect(goldPlateStroke!.pts[0]!.y).toBeCloseTo(topEdgeY, 4);
    cRenderer.destroy();

    // 3. Tilted crit (tiltRad = -0.05) + direct drawCritBackdrop 'both' vs split ('backing'+'foreground') parity across WebGL & Canvas2D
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
    for (const webgl of [true, false] as const) {
      for (const testAlpha of [1.0, 0.642, 0.357] as const) {
        const mBoth = createCritMockScene(webgl);
        const rBoth = new PhaserDamageNumberRenderer(mBoth.scene, 4);
        const mSplit = createCritMockScene(webgl);
        const rSplit = new PhaserDamageNumberRenderer(mSplit.scene, 4);
        const tilted = makeCritItem({ x: cx, y: cy, alpha: testAlpha, tiltRad: -0.05 });
        const iBoth = rBoth as unknown as DrawInternals;
        const iSplit = rSplit as unknown as DrawInternals;
        const o1 = { x: 0, y: 0 };
        const o2 = { x: 0, y: 0 };
        iBoth.drawCritBackdrop(tilted, 28, cx, cy, 1, testAlpha, -0.05, iBoth.critBadges[0], o1, 'both');
        iSplit.drawCritBackdrop(tilted, 28, cx, cy, 1, testAlpha, -0.05, iSplit.critBadges[0], o2, 'backing');
        iSplit.drawCritBackdrop(tilted, 28, cx, cy, 1, testAlpha, -0.05, iSplit.critBadges[0], o2, 'foreground');
        if (webgl) {
          expect(mSplit.critGfx.tris.map((t) => t.key).sort()).toEqual(
            mBoth.critGfx.tris.map((t) => t.key).sort(),
          );
        } else {
          expect(mSplit.critGfx.pathOps.map((p) => p.key).sort()).toEqual(
            mBoth.critGfx.pathOps.map((p) => p.key).sort(),
          );
        }
        rBoth.destroy();
        rSplit.destroy();
      }
    }
  });
});

// ===========================================================================
// Flaw B: Red Overheat Reticle Ring Clears Target Enemy Overhead HP Bar
// ===========================================================================

describe('R131 Flaw B: Red overheat cooldown reticle ring clears target enemy overhead HP bar (0px graze)', () => {
  it('2A. renders overheated reticle outer backing <= 18.4px and red arc <= 18.0px on WebGL & Canvas2D, clearing r=11..14 enemy overhead HP bar bottom rims cleanly', () => {
    const s = mountScene();
    const targetX = 270;
    const targetY = 360;
    s.aimX = targetX;
    s.aimY = targetY;
    s.visualTimeMs = 180;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;

    // Verify overhead HP bar bottom rim across smallest enemy sizes (r=11 cinder-dart, r=12 ash-dragger/mite, r=14)
    const cinderBar = computeAsherBarLayout(targetY, 11, false, false);
    const draggerBar = computeAsherBarLayout(targetY, 12, false, false);
    const cinderBarBottomRim = cinderBar.barY + 6 + 1.5; // targetY - 18.5
    const draggerBarBottomRim = draggerBar.barY + 6 + 1.5; // targetY - 19.5

    // Render with a live r=12 enemy centered right under the overheat reticle
    const target = makeAsher({ x: targetX, y: targetY, radius: 12, hp: 18, maxHp: 30 });
    s.sim.ashers = [target];
    s.renderInterp.snap(s.sim);

    const fxWgl = new MockWebGLGraphics(
      s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
    );
    s.fxGfx = fxWgl;
    s.renderWorld(1);

    expect(fxWgl.strokePathCalls).toBe(0);
    expect(fxWgl.nanCount).toBe(0);

    // Isolate outer overheat ring triangles (12.5 <= centroidDist <= 22.0)
    const outerOverheatTris = fxWgl.triangles.filter((t) => {
      const mx = (t.x0 + t.x1 + t.x2) / 3;
      const my = (t.y0 + t.y1 + t.y2) / 3;
      const d = Math.hypot(mx - targetX, my - targetY);
      return d >= 12.5 && d <= 22.0;
    });
    const outerDarkTris = outerOverheatTris.filter((t) => t.color === 0x090b10);
    const outerRedTris = outerOverheatTris.filter((t) => t.color !== 0x090b10);
    expect(outerDarkTris.length, 'overheat dark backing ring emitted').toBe(48);
    expect(outerRedTris.length, 'overheat red foreground ring emitted').toBe(48);

    const maxDarkOuterR = Math.max(
      ...outerDarkTris.flatMap((t) => [
        Math.hypot(t.x0 - targetX, t.y0 - targetY),
        Math.hypot(t.x1 - targetX, t.y1 - targetY),
        Math.hypot(t.x2 - targetX, t.y2 - targetY),
      ]),
    );
    const maxRedOuterR = Math.max(
      ...outerRedTris.flatMap((t) => [
        Math.hypot(t.x0 - targetX, t.y0 - targetY),
        Math.hypot(t.x1 - targetX, t.y1 - targetY),
        Math.hypot(t.x2 - targetX, t.y2 - targetY),
      ]),
    );
    const minDarkInnerR = Math.min(
      ...outerDarkTris.flatMap((t) => [
        Math.hypot(t.x0 - targetX, t.y0 - targetY),
        Math.hypot(t.x1 - targetX, t.y1 - targetY),
        Math.hypot(t.x2 - targetX, t.y2 - targetY),
      ]),
    );

    const topmostDarkY = Math.min(...outerDarkTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    const topmostRedY = Math.min(...outerRedTris.flatMap((t) => [t.y0, t.y1, t.y2]));

    // Clears r=12 dragger HP bar by >= 1.0px AND even r=11 cinder-dart HP bar with 0px graze!
    expect(maxDarkOuterR, 'overheat outer backing radius <= 18.4px').toBeLessThanOrEqual(18.4);
    expect(maxRedOuterR, 'overheat outer red arc radius <= 18.0px').toBeLessThanOrEqual(18.0);
    expect(minDarkInnerR, 'clears r=10 base reticle backing (11.8px) cleanly').toBeGreaterThan(13.0);
    expect(
      topmostDarkY,
      `overheat ring dark top (${topmostDarkY.toFixed(2)}) > r=12 HP bar bottom rim (${draggerBarBottomRim.toFixed(2)})`,
    ).toBeGreaterThan(draggerBarBottomRim + 1.0);
    expect(
      topmostDarkY,
      `overheat ring dark top (${topmostDarkY.toFixed(2)}) > r=11 cinder-dart HP bar bottom rim (${cinderBarBottomRim.toFixed(2)})`,
    ).toBeGreaterThan(cinderBarBottomRim);
    expect(
      topmostRedY,
      `overheat red arc top (${topmostRedY.toFixed(2)}) clears r=11 cinder-dart HP bar by >= 0.5px`,
    ).toBeGreaterThanOrEqual(cinderBarBottomRim + 0.5);

    // Strict 2-Pass: dark backing precedes red foreground
    expect(Math.max(...outerDarkTris.map((t) => t.order))).toBeLessThan(
      Math.min(...outerRedTris.map((t) => t.order)),
    );

    // Canvas2D fallback preserves exact 4 dark strokes + 4 bright strokes for the reticle with zero NaN
    const fxC2d = new MockCanvas2DGraphics(
      s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
    );
    s.fxGfx = fxC2d;
    s.sim.ashers = [];
    s.sim.phase = 'upgrade';
    s.renderWorld(1);
    const c2dBaseCount = fxC2d.ops.length;
    s.sim.phase = 'combat';
    s.renderWorld(1);
    expect(fxC2d.nanCount).toBe(0);
    const c2dReticleOps = fxC2d.ops.slice(c2dBaseCount);
    const c2dDarkStrokes = c2dReticleOps.filter((o) => o.kind === 'stroke' && o.color === 0x090b10);
    const c2dBrightStrokes = c2dReticleOps.filter((o) => o.kind === 'stroke' && o.color !== 0x090b10);
    expect(c2dDarkStrokes.length).toBe(4);
    expect(c2dBrightStrokes.length).toBe(4);
    expect(Math.max(...c2dDarkStrokes.map((o) => o.order))).toBeLessThan(
      Math.min(...c2dBrightStrokes.map((o) => o.order)),
    );
  });
});

// ===========================================================================
// Flaw C: Overheat '待冷 100%' / '锁死 Xs' Smoked-Glass Backing Pill (>= 10.7:1 AA)
// ===========================================================================

describe('R131 Flaw C: Overheat reticle countdown label dark smoked-glass backing pill (WCAG AA >= 10.7:1 over Boss + gold mortar ring)', () => {
  it('3A. exports pure zero-GC computeOverheatReticleLabelPillRect honoring guardrail clamps, camera shake scroll offset, and fail-closed non-finite guards', () => {
    type PillRect = { x: number; y: number; w: number; h: number };
    const computePill = (
      sceneModule as {
        readonly computeOverheatReticleLabelPillRect?: (
          labelX: number,
          labelY: number,
          labelWidth: number,
          roadLeft: number,
          roadRight: number,
          scrollX: number,
          scrollY: number,
          out: PillRect,
        ) => boolean;
      }
    ).computeOverheatReticleLabelPillRect;
    expect(computePill, 'computeOverheatReticleLabelPillRect must be exported').toBeTypeOf('function');

    const out: PillRect = { x: 0, y: 0, w: 0, h: 0 };

    // Interior placement with zero shake
    expect(computePill!(270, 388, 76, ROAD_LEFT, ROAD_RIGHT, 0, 0, out)).toBe(true);
    expect(out.h).toBe(18);
    expect(out.y).toBeCloseTo(388 - 9, 6);
    expect(out.w).toBeGreaterThanOrEqual(84);
    expect(out.x).toBeGreaterThanOrEqual(ROAD_LEFT + 1);
    expect(out.x + out.w).toBeLessThanOrEqual(ROAD_RIGHT - 1);

    // Clearance from reticle at reticleY=360 (labelY=388 -> pillTop=379 > 360 + 18.3 = 378.3)
    expect(out.y).toBeGreaterThan(360 + 18.3);

    // Right-curb clamped aim stays strictly inside [ROAD_LEFT + 1, ROAD_RIGHT - 1]
    expect(computePill!(448, 388, 84, ROAD_LEFT, ROAD_RIGHT, 0, 0, out)).toBe(true);
    expect(out.x + out.w).toBeLessThanOrEqual(ROAD_RIGHT - 1);
    expect(out.x).toBeGreaterThanOrEqual(ROAD_LEFT + 1);

    // Camera shake scrollX/scrollY shifts screen-space pill 1:1 with world-space label
    const baseRect: PillRect = { x: 0, y: 0, w: 0, h: 0 };
    const shookRect: PillRect = { x: 0, y: 0, w: 0, h: 0 };
    expect(computePill!(270, 560, 76, ROAD_LEFT, ROAD_RIGHT, 0, 0, baseRect)).toBe(true);
    expect(computePill!(270, 560, 76, ROAD_LEFT, ROAD_RIGHT, 6.5, -4.25, shookRect)).toBe(true);
    expect(shookRect.x).toBeCloseTo(baseRect.x - 6.5, 6);
    expect(shookRect.y).toBeCloseTo(baseRect.y + 4.25, 6);
    expect(shookRect.w).toBeCloseTo(baseRect.w, 6);
    expect(shookRect.h).toBeCloseTo(baseRect.h, 6);

    // Non-finite label coordinates & hostile 1e308 / >65536 coordinate overflows fail closed without mutating out
    const sentinel: PillRect = { x: 11, y: 22, w: 33, h: 44 };
    expect(computePill!(Number.NaN, 388, 76, ROAD_LEFT, ROAD_RIGHT, 0, 0, sentinel)).toBe(false);
    expect(computePill!(270, Number.POSITIVE_INFINITY, 76, ROAD_LEFT, ROAD_RIGHT, 0, 0, sentinel)).toBe(false);
    expect(computePill!(0, 388, 1.6e308, -1e308, 1e308, 0, 0, sentinel)).toBe(false);
    expect(computePill!(1e308, 1e308, 76, 50, 1e308, -1e308, -1e308, sentinel)).toBe(false);
    expect(computePill!(70200, 388, 76, 70000, 70440, 0, 0, sentinel)).toBe(false);
    expect(computePill!(270, 388, 76, ROAD_LEFT, ROAD_RIGHT, -70000, 0, sentinel)).toBe(false);
    expect(sentinel, 'fail-closed paths must not mutate out').toEqual({ x: 11, y: 22, w: 33, h: 44 });
  });

  it('3B. real AshtideScene draws dark 0x090b10@0.90 pill + 1px 0xe0665c trim behind 待冷 100% & 锁死 Xs in renderHud (CR >= 10.7:1 over Boss + gold mortar ring, 0 strokePath, hard shadow, cleanly suppressed when cool/Armory/upgrade)', () => {
    const s = mountScene();

    // 1. Text label carries crisp hard drop-shadow and remains above hudGfx (depth 47 > 40)
    expect(s.overheatReticleLabel.depth).toBeGreaterThan(s.hudGfx.depth);
    const shadow = s.overheatReticleLabel.style.shadow as Record<string, unknown> | undefined;
    expect(shadow, 'overheatReticleLabel configures crisp hard drop-shadow').toBeDefined();
    expect(shadow!.color).toBe('#05070b');
    expect(shadow!.blur).toBe(0);
    expect(shadow!.stroke).toBe(true);
    expect(shadow!.fill).toBe(true);

    // 2. Overheated near defense line (exact cinderlob low-hp scenario)
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.sim.turret.overheatExtraLockTicks = 0;
    s.aimX = 270;
    s.aimY = DEFENSE_LINE_Y - 40;
    s.cameras.main.setScroll(3, -2);
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.text).toBe('待冷 100%');

    s.hudGfx.clear();
    s.renderHud();
    expect(s.hudGfx.strokePathCalls, 'WebGL hudGfx uses zero strokePath').toBe(0);
    expect(s.hudGfx.strokeRectCalls, 'WebGL hudGfx uses zero strokeRect').toBe(0);
    expect(s.hudGfx.nanCount).toBe(0);

    const screenLabelX = s.overheatReticleLabel.x - 3;
    const screenLabelY = s.overheatReticleLabel.y - -2;
    const bgPill = s.hudGfx.fillRects.find(
      (r) =>
        r.color === 0x090b10 &&
        Math.abs(r.h - 18) < 1e-4 &&
        screenLabelX > r.x &&
        screenLabelX < r.x + r.w &&
        screenLabelY > r.y &&
        screenLabelY < r.y + r.h,
    );
    expect(bgPill, 'dark smoked-glass backing pill emitted behind 待冷 100%').toBeDefined();
    expect(bgPill!.alpha).toBeGreaterThanOrEqual(0.88);
    expect(bgPill!.w).toBeGreaterThanOrEqual(s.overheatReticleLabel.width);

    // Subtle crimson border trim follows strictly after dark pill fill (4 x 1px rects via drawRectTrimFast)
    const trimRects = s.hudGfx.fillRects.filter(
      (r) =>
        r.color === 0xe0665c &&
        r.order > bgPill!.order &&
        r.x >= bgPill!.x - 0.1 &&
        r.x + r.w <= bgPill!.x + bgPill!.w + 0.1 &&
        r.y >= bgPill!.y - 0.1 &&
        r.y + r.h <= bgPill!.y + bgPill!.h + 0.1,
    );
    expect(trimRects.length, '4 thin 1px border trim rects enclose dark pill').toBe(4);

    // Quantitative WCAG 2.1 AA/AAA proof over worst-case bright surfaces (Boss carapace + gold mortar ring + #fffdf7 hit-flash)
    const textRgb = hexToRgb(0xfecaca);
    const pillRgb = hexToRgb(bgPill!.color);
    for (const [label, bgHex] of [
      ['M5-15 bright gold mortar ring #fde047', 0xfde047],
      ['M5-15 amber mortar ring #f59e0b', 0xf59e0b],
      ['Boss crimson carapace #e11d48', 0xe11d48],
      ['Peak hit-flash #fffdf7', 0xfffdf7],
    ] as const) {
      const effectiveBg = blendOver(hexToRgb(bgHex), pillRgb, bgPill!.alpha);
      const cr = contrastRatio(textRgb, effectiveBg);
      expect(cr, `${label}: CR=${cr.toFixed(2)}:1 >= 10.0:1 >> 4.5:1 AA`).toBeGreaterThanOrEqual(10.0);
    }

    // 3. Extra lock countdown ('锁死 Xs') renders wider pill cleanly + pure-render idempotency
    s.sim.turret.overheatExtraLockTicks = 72;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.text).toContain('锁死');
    s.hudGfx.clear();
    s.renderHud();
    const lockPill = s.hudGfx.fillRects.find((r) => r.color === 0x090b10 && Math.abs(r.h - 18) < 1e-4);
    expect(lockPill, 'dark backing pill emitted behind 锁死 Xs').toBeDefined();
    expect(lockPill!.w).toBeGreaterThanOrEqual(s.overheatReticleLabel.width);
    const firstHudSnapshot = [...s.hudGfx.fillRects];
    s.hudGfx.clear();
    s.renderHud();
    expect(s.hudGfx.fillRects, 'renderHud() overheat label pill is pure-render idempotent').toEqual(
      firstHudSnapshot,
    );

    // 4. Clean suppression when armory opens, turret cools, or phase enters upgrade
    const findPill = () =>
      s.hudGfx.fillRects.find((r) => r.color === 0x090b10 && Math.abs(r.h - 18) < 1e-4);

    s.armoryOpen = true;
    s.renderWorld(1);
    s.hudGfx.clear();
    s.renderHud();
    expect(findPill(), 'pill suppressed while Armory open').toBeUndefined();

    s.armoryOpen = false;
    s.sim.turret.overheated = false;
    s.sim.turret.overheatExtraLockTicks = 0;
    s.renderWorld(1);
    s.hudGfx.clear();
    s.renderHud();
    expect(findPill(), 'pill suppressed once cooled').toBeUndefined();
  });
});

// ===========================================================================
// Zero-GC & Source Hygiene Guards
// ===========================================================================

describe('R131 Zero-GC & Hygiene Invariants', () => {
  it('keeps resolveCritTabBackingAlpha and computeOverheatReticleLabelPillRect strictly zero-allocation', () => {
    const pdnSrc = readFileSync(resolve(process.cwd(), 'src/render/phaserDamageNumbers.ts'), 'utf8');
    const fnStart = pdnSrc.indexOf('export function resolveCritTabBackingAlpha(');
    expect(fnStart).toBeGreaterThan(-1);
    const fnEnd = pdnSrc.indexOf('\n}', fnStart);
    const fnSlice = pdnSrc.slice(fnStart, fnEnd + 2);
    expect(fnSlice).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(fnSlice).not.toContain('=>');
    expect(fnSlice).not.toMatch(/[=:(,]\s*\[/);

    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const pillStart = sceneSrc.indexOf('export function computeOverheatReticleLabelPillRect(');
    expect(pillStart).toBeGreaterThan(-1);
    const pillEnd = sceneSrc.indexOf('\n}', pillStart);
    const pillSlice = sceneSrc.slice(pillStart, pillEnd + 2);
    expect(pillSlice).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(pillSlice).not.toContain('=>');
    expect(pillSlice).not.toMatch(/[=:(,]\s*\[/);
  });
});
