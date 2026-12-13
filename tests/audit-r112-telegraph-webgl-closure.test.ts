import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  HordeSpecialFxController,
  TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
  TELEGRAPH_AREA_STANDARD_STEADY_HEX,
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DROP_CRITICAL_FLASH_HEX,
  TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
  TELEGRAPH_DROP_STANDARD_FLASH_HEX,
  TELEGRAPH_DROP_STANDARD_STEADY_HEX,
  collectCombatTelegraphCues,
  createCombatTelegraphScratch,
  drawTelegraphCueBatch,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import { computePartingVisualOffsetX } from '../src/render/bossPresentation.ts';
import { WebGLTextTextureCache } from '../src/render/cachedWebGLText.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import type { DamageNumberItem } from '../src/render/damageNumbers.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 sRGB Relative Luminance Helpers
// ---------------------------------------------------------------------------

function srgbChannelToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminanceRgb(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function hexToRgb(hex: number): readonly [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function compositeDeltaL(bgHex: number, fgHex: number, alpha: number): number {
  const [br, bg, bb] = hexToRgb(bgHex);
  const [fr, fg, fb] = hexToRgb(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  const cr = br + (fr - br) * a;
  const cg = bg + (fg - bg) * a;
  const cb = bb + (fb - bb) * a;
  return Math.abs(relativeLuminanceRgb(cr, cg, cb) - relativeLuminanceRgb(br, bg, bb));
}

// ---------------------------------------------------------------------------
// Minimal Scene / Graphics Mocks (WebGL + Canvas2D)
// ---------------------------------------------------------------------------

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

const { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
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
    public strokePathCalls = 0;
    public nanCount = 0;
    public readonly ops: RecordedOp[] = [];
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathMinX = Number.POSITIVE_INFINITY;
    private pathMaxX = Number.NEGATIVE_INFINITY;
    private pathMinY = Number.POSITIVE_INFINITY;
    private pathMaxY = Number.NEGATIVE_INFINITY;
    private pathPoints = 0;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
      }
    }

    private resetPath(): void {
      this.pathMinX = Number.POSITIVE_INFINITY;
      this.pathMaxX = Number.NEGATIVE_INFINITY;
      this.pathMinY = Number.POSITIVE_INFINITY;
      this.pathMaxY = Number.NEGATIVE_INFINITY;
      this.pathPoints = 0;
    }

    private pushPt(x: number, y: number): void {
      this.checkFinite(x, y);
      if (x < this.pathMinX) this.pathMinX = x;
      if (x > this.pathMaxX) this.pathMaxX = x;
      if (y < this.pathMinY) this.pathMinY = y;
      if (y > this.pathMaxY) this.pathMaxY = y;
      this.pathPoints += 1;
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
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      this.resetPath();
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.currentColor = color >>> 0;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      this.currentLineColor = color >>> 0;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
      });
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

    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkFinite(x0, y0, x1, y1);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        minX: Math.min(x0, x1),
        maxX: Math.max(x0, x1),
        minY: Math.min(y0, y1),
        maxY: Math.max(y0, y1),
      });
      return this;
    }

    public beginPath(): this {
      this.resetPath();
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.pushPt(x, y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.pushPt(x, y);
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      if (this.pathPoints > 0) {
        this.ops.push({
          order: this.orderCounter++,
          kind: 'fillPath',
          color: this.currentColor,
          alpha: this.currentAlpha,
          minX: this.pathMinX,
          maxX: this.pathMaxX,
          minY: this.pathMinY,
          maxY: this.pathMaxY,
        });
      }
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      if (this.pathPoints > 0) {
        this.ops.push({
          order: this.orderCounter++,
          kind: 'stroke',
          color: this.currentLineColor,
          alpha: this.currentLineAlpha,
          minX: this.pathMinX,
          maxX: this.pathMaxX,
          minY: this.pathMinY,
          maxY: this.pathMaxY,
        });
      }
      return this;
    }

    public generateTexture(key: string, width: number, height: number): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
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
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: Math.min(x0, x1, x2),
        maxX: Math.max(x0, x1, x2),
        minY: Math.min(y0, y1, y2),
        maxY: Math.max(y0, y1, y2),
      });
      return this;
    }
  }

  class MockImage {
    public x: number;
    public y: number;
    public textureKey: string;
    public originX = 0.5;
    public originY = 0.5;
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public scaleX = 1;
    public scaleY = 1;
    public rotation = 0;
    public destroyed = false;

    public constructor(x: number, y: number, key: string) {
      this.x = x;
      this.y = y;
      this.textureKey = key;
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

    public setScale(x: number, y?: number): this {
      this.scaleX = x;
      this.scaleY = y ?? x;
      return this;
    }

    public setRotation(r: number): this {
      this.rotation = r;
      return this;
    }

    public setTexture(key: string): this {
      this.textureKey = key;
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
    public scaleX = 1;
    public scaleY = 1;
    public rotation = 0;
    public originX = 0;
    public originY = 0;
    public destroyed = false;
    public width = 0;
    public height = 16;
    public style: Record<string, unknown>;

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = {
        ...style,
        setStyle: (next: Record<string, unknown>) => {
          Object.assign(this.style, next);
          return this.style;
        },
        setWordWrapWidth: (w: number) => {
          this.style.wordWrapWidth = w;
          return this.style;
        },
        setFontSize: (s: string | number) => {
          this.style.fontSize = s;
          return this.style;
        },
        setColor: (c: string) => {
          this.style.color = c;
          return this.style;
        },
        setStroke: (c: string, t: number) => {
          this.style.stroke = c;
          this.style.strokeThickness = t;
          return this.style;
        },
        setResolution: (r: number) => {
          this.style.resolution = r;
          return this.style;
        },
      };
      this.width = text.length * 8;
    }

    public setText(text: string): this {
      this.text = text;
      this.width = text.length * 8;
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setX(x: number): this {
      this.x = x;
      return this;
    }

    public setY(y: number): this {
      this.y = y;
      return this;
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

    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }

    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }

    public setScale(x: number, y?: number): this {
      this.scaleX = x;
      this.scaleY = y ?? x;
      return this;
    }

    public setRotation(r: number): this {
      this.rotation = r;
      return this;
    }

    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }

    public setStroke(c: string, t: number): this {
      this.style.stroke = c;
      this.style.strokeThickness = t;
      return this;
    }

    public setFontSize(s: string | number): this {
      this.style.fontSize = s;
      return this;
    }

    public setStyle(next: Record<string, unknown>): this {
      Object.assign(this.style, next);
      return this;
    }

    public setWordWrapWidth(w: number): this {
      this.style.wordWrapWidth = w;
      return this;
    }

    public setResolution(r: number): this {
      this.style.resolution = r;
      return this;
    }

    public setScrollFactor(): this {
      return this;
    }

    public setAlign(): this {
      return this;
    }

    public setShadow(): this {
      return this;
    }

    public setInteractive(): this {
      return this;
    }

    public on(): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockZone {
    public x: number;
    public y: number;
    public width: number;
    public height: number;
    public active = true;
    public destroyed = false;

    public constructor(x: number, y: number, w: number, h: number) {
      this.x = x;
      this.y = y;
      this.width = w;
      this.height = h;
    }

    public setOrigin(): this {
      return this;
    }

    public setDepth(): this {
      return this;
    }

    public setScrollFactor(): this {
      return this;
    }

    public setInteractive(): this {
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setSize(w: number, h: number): this {
      this.width = w;
      this.height = h;
      return this;
    }

    public setActive(v: boolean): this {
      this.active = v;
      return this;
    }

    public on(): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      displaySize: { width: WORLD_WIDTH, height: WORLD_HEIGHT },
    });
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        setViewport() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new MockEventEmitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: WORLD_WIDTH,
          height: WORLD_HEIGHT,
        }),
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      keyboard: Object.assign(new MockEventEmitter(), {
        addKey: () => ({ isDown: false, on() {} }),
        createCursorKeys: () => ({}),
      }),
      activePointer: {
        x: TURRET_X,
        y: 360,
        worldX: TURRET_X,
        worldY: 360,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
        pointerType: 'mouse',
      },
      mouse: { disableContextMenu() {} },
      setDefaultCursor() {},
      addPointer() {},
    });
    public readonly add = {
      graphics: () => new MockWebGLGraphics(this.textures),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: (x: number, y: number, key: string) => new MockImage(x, y, key),
      zone: (x: number, y: number, w: number, h: number) => new MockZone(x, y, w, h),
    };
    public readonly make = {
      graphics: () => new MockWebGLGraphics(this.textures),
    };
  }

  return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Geom: {
      Rectangle: class {
        public x: number;
        public y: number;
        public width: number;
        public height: number;
        public constructor(x: number, y: number, w: number, h: number) {
          this.x = x;
          this.y = y;
          this.width = w;
          this.height = h;
        }
        public static Contains(
          rect: { x: number; y: number; width: number; height: number },
          px: number,
          py: number,
        ): boolean {
          return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
        }
      },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: { KeyCodes: { SPACE: 32, R: 82, ESC: 27, ONE: 49, TWO: 50, THREE: 51, P: 80 } },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;

interface SceneTestInternals {
  create(): void;
  shutdown(): void;
  renderWorld(renderAlpha: number): void;
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  textures: unknown;
  hordeSpecialFx: HordeSpecialFxController;
  renderInterp: { snap(sim: SimState): void; captureBeforeTick(sim: SimState): void };
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        warningIntensity: number;
        corridorLaneX: number;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
      };
      walkIn: { active: boolean };
    };
  };
}

const activeScenes: SceneTestInternals[] = [];

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      sc.shutdown();
    } catch {
      // ignore teardown errors
    }
  }
});

function mountCleanScene(): SceneTestInternals {
  const scene = new AshtideScene() as unknown as SceneTestInternals;
  scene.create();
  activeScenes.push(scene);
  scene.armoryOpen = false;
  scene.sim.phase = 'combat';
  scene.sim.ashers = [];
  scene.sim.projectiles = [];
  scene.sim.cinderlets = [];
  scene.sim.burnZones = [];
  scene.sim.tideState.bossWarningTicksLeft = 0;
  scene.sim.tideState.bossWarningEmitted = false;
  scene.sim.tideState.bossWarningName = '';
  scene.hordeSpecialFx.reset();
  scene.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: false,
    flashIntensity: 0,
    reducedMotion: false,
  };
  scene.prefersReducedMotion = false;
  scene.visualTimeMs = 120;
  scene.renderInterp.snap(scene.sim);
  return scene;
}

function makeBaseAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1001,
    kind: 'crawler',
    archetype: 'crawler',
    x: 240,
    y: 520,
    vx: 0,
    vy: 60,
    radius: 16,
    hp: 60,
    maxHp: 60,
    armor: 0,
    shield: 0,
    maxShield: 0,
    speed: 60,
    damage: 12,
    attackCooldown: 30,
    attackInterval: 60,
    stopRange: 10,
    isBoss: false,
    bossKind: undefined,
    enraged: false,
    selfDestructOnAttack: false,
    ...overrides,
  } as Asher;
}

// ---------------------------------------------------------------------------
// Mock WebGL Damage-Number Harness (supports null-handle wrappers & no deleteTexture)
// ---------------------------------------------------------------------------

interface FakeWebGLTex {
  id: number;
  webGLTexture: { readonly handle: number } | null;
  destroyed: boolean;
}

function createWebGLNullHandleHarness(opts: { readonly includeDeleteTexture?: boolean } = {}) {
  const includeDeleteTexture = opts.includeDeleteTexture ?? true;
  let nextTexId = 1;
  let produceNullHandle = false;
  let doubleDeletes = 0;
  let updateTextCalls = 0;
  const liveTextures = new Set<FakeWebGLTex>();

  const makeTex = (nullHandle: boolean): FakeWebGLTex => {
    const id = nextTexId++;
    const tex: FakeWebGLTex = {
      id,
      webGLTexture: nullHandle ? null : { handle: id },
      destroyed: false,
    };
    liveTextures.add(tex);
    return tex;
  };

  const renderer: {
    gl: { isContextLost: () => boolean };
    deleteTexture?: (tex: FakeWebGLTex) => void;
    on: (ev: string, fn: () => void) => void;
    off: (ev: string, fn: () => void) => void;
  } = {
    gl: { isContextLost: () => false },
    on() {},
    off() {},
  };
  if (includeDeleteTexture) {
    renderer.deleteTexture = (tex: FakeWebGLTex) => {
      if (tex.destroyed) doubleDeletes += 1;
      tex.destroyed = true;
      tex.webGLTexture = null;
      liveTextures.delete(tex);
    };
  }

  class SpyGfx {
    public depth = 0;
    public primCount = 0;
    public clear(): this {
      this.primCount = 0;
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public fillTriangle(): this {
      this.primCount += 1;
      return this;
    }
    public fillRect(): this {
      this.primCount += 1;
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
      this.primCount += 1;
      return this;
    }
    public destroy(): void {}
  }

  class FakeWebGLTextObj {
    public x: number;
    public y: number;
    public text: string;
    public _text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 28;
    public height = 22;
    public displayOriginX = 14;
    public displayOriginY = 11;
    public originX = 0.5;
    public originY = 0.5;
    public active = true;
    public destroyed = false;
    public renderer = renderer;
    public canvas = { width: 56, height: 44 };
    public style: Record<string, unknown>;
    public frame: {
      width: number;
      height: number;
      realWidth: number;
      realHeight: number;
      glTexture: FakeWebGLTex | null;
      source: {
        width: number;
        height: number;
        resolution: number;
        glTexture: FakeWebGLTex | null;
      };
      setSize: (w: number, h: number) => void;
    };

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this._text = text;
      const initialTex = makeTex(false);
      const source = {
        width: 56,
        height: 44,
        resolution: 2,
        glTexture: initialTex as FakeWebGLTex | null,
      };
      this.frame = {
        width: 56,
        height: 44,
        realWidth: 56,
        realHeight: 44,
        get glTexture() {
          return source.glTexture;
        },
        set glTexture(v: FakeWebGLTex | null) {
          source.glTexture = v;
        },
        source,
        setSize: (w: number, h: number) => {
          this.frame.width = w;
          this.frame.height = h;
          this.frame.realWidth = w;
          this.frame.realHeight = h;
        },
      };
      this.style = {
        resolution: 2,
        metrics: { ascent: 18, descent: 4, fontSize: 22 },
        ...style,
        setStyle: (next: Record<string, unknown>, update = true) => {
          Object.assign(this.style, next);
          if (update) this.updateText();
          return this.style;
        },
        setResolution: (r: number) => {
          this.style.resolution = r;
          this.frame.source.resolution = r;
        },
      };
    }

    public updateText(): this {
      updateTextCalls += 1;
      // Mirrors Phaser 3.90 Text.updateText() -> canvasToTexture(canvas, source.glTexture):
      // ONLY allocates a fresh WebGL texture when source.glTexture === null!
      // If source.glTexture is still a non-null dead { webGLTexture: null } wrapper, Phaser reuses it!
      if (this.frame.source.glTexture === null) {
        this.frame.source.glTexture = makeTex(produceNullHandle);
      } else if (produceNullHandle) {
        this.frame.source.glTexture.webGLTexture = null;
      }
      return this;
    }

    public setText(t: string): this {
      this.text = t;
      this._text = t;
      this.updateText();
      return this;
    }

    public setStyle(next: Record<string, unknown>): this {
      Object.assign(this.style, next);
      this.updateText();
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

    public setRotation(): this {
      return this;
    }

    public setScale(): this {
      return this;
    }

    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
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

    public setScrollFactor(): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
      if (this.frame.source.glTexture && renderer.deleteTexture) {
        renderer.deleteTexture(this.frame.source.glTexture);
      }
      this.frame.source.glTexture = null;
    }
  }

  const baseGfx = new SpyGfx();
  const critGfx = new SpyGfx();
  let gfxIdx = 0;
  const createdTexts: FakeWebGLTextObj[] = [];
  const badgeTexts: FakeWebGLTextObj[] = [];

  const scene = {
    time: { now: 0 },
    game: { renderer },
    textures: { exists: () => false, remove() {} },
    cameras: { main: { width: WORLD_WIDTH, height: WORLD_HEIGHT, scrollX: 0, scrollY: 0, zoom: 1 } },
    add: {
      graphics: () => (gfxIdx++ === 0 ? baseGfx : critGfx),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) => {
        const obj = new FakeWebGLTextObj(x, y, text, style);
        if (text === '暴击') badgeTexts.push(obj);
        else createdTexts.push(obj);
        return obj;
      },
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    renderer,
    baseGfx,
    critGfx,
    createdTexts,
    badgeTexts,
    liveTextures,
    makeDeadWrapper: () => makeTex(true),
    setProduceNullHandle: (v: boolean) => {
      produceNullHandle = v;
    },
    getDoubleDeletes: () => doubleDeletes,
    getUpdateTextCalls: () => updateTextCalls,
  };
}

function makeDamageItem(
  id: number,
  tier: 'normal' | 'armored' | 'crit',
  overrides: Partial<DamageNumberItem> = {},
): DamageNumberItem {
  return {
    id,
    text: tier === 'crit' ? '128' : '42',
    damage: tier === 'crit' ? 128 : 42,
    tier,
    x: 270,
    y: 320,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    fontSizePx: tier === 'crit' ? 30 : 24,
    color: tier === 'crit' ? '#fef08a' : '#f8fafc',
    strokeColor: '#090b10',
    ageMs: 16,
    lifetimeMs: 700,
    targetId: null,
    originX: 270,
    originY: 320,
    comboIndex: 0,
    boxWidth: 64,
    boxHeight: 28,
    slashAlpha: 0,
    ...overrides,
  };
}

// ===========================================================================
// R112 Audit Closure Tests (All 4 Findings: R112-1, R112-2, R112-3, R112-4)
// ===========================================================================

describe('R112 5-Axis Red-Team Audit Closure (R112-1..R112-4)', () => {
  // -------------------------------------------------------------------------
  // R112-1 [P1 · 闪白刺眼]: ranged_drop honors HordeSpecialFx 340ms bright gate
  // -------------------------------------------------------------------------
  it('1. [R112-1 · P1] throttles cooldown-gated (bright===false) ranged_drop telegraphs to calm |ΔL| < 0.09 (single & 2x-stacked) while preserving full alpha for bright & synthetic bolts', () => {
    const fx = new HordeSpecialFxController();
    const scratch = createCombatTelegraphScratch();
    const flashOnA11y: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };

    // Shot 1 at t=0ms -> bright=true (full alpha=1.0)
    fx.triggerSpitterAttack(210, 260, TURRET_X, DEFENSE_LINE_Y, flashOnA11y, 'heat');
    expect(fx.getActiveSpitsView()[0]!.bright).toBe(true);
    let count = collectCombatTelegraphCues(
      scratch,
      fx.getActiveSpitsView(),
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(count).toBe(1);
    expect(scratch[0]!.alpha).toBe(1);

    // Advance 200ms (past 190ms travel -> Shot 1 retired, STILL inside 340ms bright cooldown!)
    // Shot 2 at t=200ms -> bright=false (simulating 5 Hz staggered Scorch-Hexer volley at (270, 820))
    fx.update(200, flashOnA11y);
    fx.triggerSpitterAttack(330, 260, TURRET_X, DEFENSE_LINE_Y, flashOnA11y, 'heat');
    const activeAt200 = fx.getActiveSpitsView();
    const shot2 = activeAt200.find((b) => b.travelProgress < 0.5)!;
    expect(shot2.bright).toBe(false);

    count = collectCombatTelegraphCues(scratch, activeAt200, [], TOP_ENGAGE_Y, DEFENSE_LINE_Y);
    expect(count).toBe(1);
    const throttledAlpha = scratch[0]!.alpha ?? 1;
    expect(throttledAlpha, 'R112-1: throttled ranged_drop cue must be > 0 and <= 0.12').toBeGreaterThan(0);
    expect(throttledAlpha, 'R112-1: throttled ranged_drop cue must be <= 0.12').toBeLessThanOrEqual(0.12);

    // Verify ACTUAL rendered WebGL fill alphas keep single & 2x-stacked |ΔL| strictly < 0.09 across all surfaces!
    const drawnAlphas: Array<{ color: number; alpha: number }> = [];
    const spyGfx = {
      color: 0,
      alpha: 1,
      fillStyle(color: number, alpha = 1) {
        this.color = color >>> 0;
        this.alpha = alpha;
      },
      fillTriangle() {
        drawnAlphas.push({ color: this.color, alpha: this.alpha });
      },
    };
    const drawn = drawTelegraphCueBatch(
      spyGfx,
      scratch,
      count,
      { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
      true,
      1,
      166.6667, // peak pulse
      false,
    );
    expect(drawn).toBe(1);
    expect(drawnAlphas.length).toBeGreaterThan(0);

    const surfaces = [0x181c23, 0x25282f, 0x333845, 0x4e5460, 0xbc8025] as const;
    for (const op of drawnAlphas) {
      for (const bg of surfaces) {
        const dL1 = compositeDeltaL(bg, op.color, op.alpha);
        const stackedA = 1 - (1 - op.alpha) * (1 - op.alpha);
        const dL2 = compositeDeltaL(bg, op.color, stackedA);
        expect(dL1, `R112-1 single |ΔL| bg=0x${bg.toString(16)} fg=0x${op.color.toString(16)} a=${op.alpha}`).toBeLessThan(0.09);
        expect(dL2, `R112-1 2x-stacked |ΔL| bg=0x${bg.toString(16)} fg=0x${op.color.toString(16)} a=${op.alpha}`).toBeLessThan(0.09);
      }
    }

    // Advance 360ms past Shot 1's impact bright cooldown (171ms + 340ms = 511ms): Shot 3 recovers full bright=true alpha=1
    fx.update(360, flashOnA11y);
    fx.triggerSpitterAttack(270, 240, TURRET_X, DEFENSE_LINE_Y, flashOnA11y, 'acid');
    const shot3List = fx.getActiveSpitsView();
    const shot3 = shot3List.find((b) => b.variant === 'acid')!;
    expect(shot3.bright).toBe(true);
    count = collectCombatTelegraphCues(scratch, [shot3], [], TOP_ENGAGE_Y, DEFENSE_LINE_Y);
    expect(count).toBe(1);
    expect(scratch[0]!.alpha).toBe(1);

    // Synthetic bolt with omitted bright field preserves backward-compatible alpha=1
    count = collectCombatTelegraphCues(
      scratch,
      [{ sourceX: 200, sourceY: 220, targetX: 200, targetY: DEFENSE_LINE_Y, travelProgress: 0.3, variant: 'heat' }],
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(count).toBe(1);
    expect(scratch[0]!.alpha).toBe(1);
  });

  // -------------------------------------------------------------------------
  // R112-2 [P1 · Plan-A Global 2-Pass]: combat telegraphs unified with #9/#8/Boss ground passes
  // -------------------------------------------------------------------------
  it('2. [R112-2 · P1] emits ALL combat telegraph #0d1015 dark backings strictly BEFORE ANY #9 Bulwark, #8 Scorch-Hexer sightline, Boss ground core, or telegraph foreground on WebGL and Canvas2D', () => {
    for (const backend of ['webgl', 'canvas2d'] as const) {
      const s = mountCleanScene();
      const gfx =
        backend === 'webgl'
          ? (s.worldGfx as MockWebGLGraphicsInst)
          : new MockCanvas2DGraphics(s.textures as never);
      s.worldGfx = gfx;

      // Capture road + defense-line prefix with silent lookalike ashers at identical positions
      // so defense-line threat glow matches 1:1 and prefix-stripping starts cleanly at the ground-emitter layer!
      const silentWarder = makeBaseAsher({
        id: 201,
        kind: 'ash-warder',
        archetype: 'crawler',
        x: 220,
        y: 660,
        radius: 18,
        hp: 120,
        maxHp: 120,
        bulwarkAura: undefined,
      });
      const silentHexer = makeBaseAsher({
        id: 202,
        kind: 'scorch-hexer',
        archetype: 'spitter',
        x: 320,
        y: 540,
        radius: 16,
        hp: 80,
        maxHp: 80,
        stopRange: 420,
        rangedAttackIntervalTicks: 60,
        rangedCooldownTicks: 60, // not charging
        turretHeatOnHit: 18,
      });
      const silentVolatile = makeBaseAsher({
        id: 203,
        kind: 'flare-skitter',
        archetype: 'sprinter',
        x: 245,
        y: DEFENSE_LINE_Y - 55,
        radius: 16,
        hp: 30,
        maxHp: 30,
        selfDestructOnAttack: false,
      });
      s.sim.ashers = [silentWarder, silentHexer, silentVolatile];
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      const calmOps = [...gfx.ops];

      // Simultaneous ground-layer emitters:
      // 1) #9 ash-warder with Bulwark aura
      // 2) #8 scorch-hexer actively charging thermal sightline
      // 3) Imminent volatile #10 flare-skitter (area_blast)
      // 4) In-flight Scorch-Hexer heat bolt (ranged_drop)
      const warder = makeBaseAsher({
        id: 201,
        kind: 'ash-warder',
        archetype: 'crawler',
        x: 220,
        y: 660,
        radius: 18,
        hp: 120,
        maxHp: 120,
        bulwarkAura: { radius: 95, damageReduction: 0.35 },
      });
      const hexer = makeBaseAsher({
        id: 202,
        kind: 'scorch-hexer',
        archetype: 'spitter',
        x: 320,
        y: 540,
        radius: 16,
        hp: 80,
        maxHp: 80,
        stopRange: 420,
        rangedAttackIntervalTicks: 60,
        rangedCooldownTicks: 10, // charging sightline!
        turretHeatOnHit: 18,
      });
      const volatile = makeBaseAsher({
        id: 203,
        kind: 'flare-skitter',
        archetype: 'sprinter',
        x: 245,
        y: DEFENSE_LINE_Y - 55, // imminent area_blast overlapping warder aura + sightline
        radius: 16,
        hp: 30,
        maxHp: 30,
        selfDestructOnAttack: true,
      });
      s.sim.ashers = [warder, hexer, volatile];
      s.renderInterp.snap(s.sim);
      s.hordeSpecialFx.triggerSpitterAttack(320, 540, TURRET_X, DEFENSE_LINE_Y, s.accessibility, 'heat');
      s.hordeSpecialFx.update(75, s.accessibility);

      s.renderWorld(1);

      expect(gfx.nanCount, `${backend}: 0 NaN`).toBe(0);
      if (backend === 'webgl') {
        expect(gfx.strokePathCalls, `${backend}: 0 WebGL strokePath`).toBe(0);
      }

      // Identify the unified ground-layer span: from first #9/#8/telegraph dark backing
      // through the last telegraph bright foreground (strictly before Asher hulls!).
      const telegraphFgHexes = new Set<number>([
        TELEGRAPH_AREA_STANDARD_STEADY_HEX,
        TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
        TELEGRAPH_DROP_STANDARD_STEADY_HEX,
        TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
        TELEGRAPH_DROP_STANDARD_FLASH_HEX,
        TELEGRAPH_DROP_CRITICAL_FLASH_HEX,
      ]);

      const telegraphFgOps = gfx.ops.filter((op) => telegraphFgHexes.has(op.color));
      expect(telegraphFgOps.length, `${backend}: telegraph foregrounds rendered`).toBeGreaterThan(10);
      const lastTelegraphFgOrder = telegraphFgOps[telegraphFgOps.length - 1]!.order;

      // Strip identical static road prefix shared with calm frame
      let prefixLen = 0;
      const maxPrefix = Math.min(calmOps.length, gfx.ops.length);
      while (
        prefixLen < maxPrefix &&
        calmOps[prefixLen]!.kind === gfx.ops[prefixLen]!.kind &&
        calmOps[prefixLen]!.color === gfx.ops[prefixLen]!.color &&
        Math.abs(calmOps[prefixLen]!.alpha - gfx.ops[prefixLen]!.alpha) < 1e-6 &&
        Math.abs(calmOps[prefixLen]!.minX - gfx.ops[prefixLen]!.minX) < 1e-6 &&
        Math.abs(calmOps[prefixLen]!.minY - gfx.ops[prefixLen]!.minY) < 1e-6
      ) {
        prefixLen += 1;
      }
      const dynamicStartOrder = prefixLen < gfx.ops.length ? gfx.ops[prefixLen]!.order : 0;

      // Inspect every #0d1015 dark backing inside the dynamic ground emitter span (dynamicStartOrder..lastTelegraphFgOrder):
      // EVERY non-backing op with alpha >= 0.45 is a bright ground core (#9 Bulwark, #8 sightline, Boss, or telegraph;
      // Pass-1 soft Bulwark fill discs stay <= 0.14 alpha). NONE of the #0d1015 backings may appear AFTER ANY bright core!
      const groundSpan = gfx.ops.filter(
        (op) =>
          op.order >= dynamicStartOrder &&
          op.order <= lastTelegraphFgOrder &&
          op.minY >= TOP_ENGAGE_Y - 40 &&
          op.maxY <= DEFENSE_LINE_Y + 40,
      );
      const groundCores = groundSpan.filter(
        (op) => op.color !== TELEGRAPH_BACKING_HEX && op.alpha >= 0.45,
      );
      const nonTelegraphGroundCores = groundCores.filter((op) => !telegraphFgHexes.has(op.color));
      expect(
        nonTelegraphGroundCores.length,
        `${backend}: #9 Bulwark / #8 sightline bright ground cores actually rendered`,
      ).toBeGreaterThan(20);
      const firstGroundCoreOrder = groundCores[0]!.order;

      const darkBackingBeforeCore = groundSpan.filter(
        (op) =>
          op.color === TELEGRAPH_BACKING_HEX &&
          op.alpha >= 0.7 &&
          op.order < firstGroundCoreOrder,
      );
      expect(
        darkBackingBeforeCore.length,
        `${backend} [R112-2]: telegraph & ground #0d1015 dark backings emitted in Global Pass-1 before bright cores`,
      ).toBeGreaterThan(20);

      const darkBackingAfterCore = groundSpan.filter(
        (op) =>
          op.color === TELEGRAPH_BACKING_HEX &&
          op.alpha >= 0.7 &&
          op.order > firstGroundCoreOrder,
      );
      expect(
        darkBackingAfterCore.length,
        `${backend} [R112-2]: 0 telegraph #0d1015 dark backings may draw after #9/#8 ground cores`,
      ).toBe(0);
    }
  });

  // -------------------------------------------------------------------------
  // R112-3 [P1 · 幽灵铭牌与死纹理未重置]: PhaserDamageNumberRenderer & CachedWebGLText
  // -------------------------------------------------------------------------
  it('3A. [R112-3A · P1] emits 0 crit plates, 0 orphan 暴击 badges, 0 armored //, and burns 0 normal-baseline 340ms cooldown when main WebGL texture is missing (fresh & Frame N-1->N transition)', () => {
    const h = createWebGLNullHandleHarness({ includeDeleteTexture: true });
    const dmgr = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);

    // Case 1: Fresh Frame-0 crit + armored + normal while WebGL produces { webGLTexture: null }
    h.setProduceNullHandle(true);
    dmgr.render(
      [
        makeDamageItem(1, 'crit', { text: '240' }),
        makeDamageItem(2, 'armored', { text: '18' }),
        makeDamageItem(3, 'normal', { text: '42', ageMs: 10 }),
      ],
      [],
      1,
      16,
    );
    expect(h.createdTexts.filter((t) => t.visible).length, 'R112-3A: 0 visible broken main texts').toBe(0);
    expect(h.critGfx.primCount, 'R112-3A: 0 empty crit plate prims when main texture missing').toBe(0);
    expect(h.badgeTexts.filter((t) => t.visible).length, 'R112-3A: 0 orphan 暴击 badges').toBe(0);
    expect(h.baseGfx.primCount, 'R112-3A: 0 orphan armored // or normal baseline prims').toBe(0);

    // Recover GPU on next frame (+16ms << 340ms): normal item #4 MUST still receive bright baseline
    // proving broken item #3 did NOT burn the 340ms bright cooldown!
    h.setProduceNullHandle(false);
    dmgr.render([makeDamageItem(4, 'normal', { text: '55', ageMs: 10 })], [], 1, 16);
    expect(h.createdTexts.filter((t) => t.visible).length).toBe(1);
    expect(
      h.baseGfx.primCount,
      'R112-3A: healthy normal item still gets bright baseline (cooldown not burned by hidden broken item)',
    ).toBeGreaterThan(0);

    // Case 2: Frame N-1 healthy crit (badge visible) -> Frame N texture becomes null-handle wrapper:
    // the previously visible 暴击 badge MUST also be hidden immediately (0 floating orphan badge)!
    dmgr.render([makeDamageItem(10, 'crit', { text: '310' })], [], 1, 400);
    expect(h.badgeTexts.filter((t) => t.visible).length).toBe(1);
    expect(h.critGfx.primCount).toBeGreaterThan(0);

    // Corrupt slot's WebGL texture handle and force failure on Frame N
    const critMain = h.createdTexts.find((t) => t.text === '310')!;
    critMain.frame.source.glTexture = h.makeDeadWrapper();
    h.setProduceNullHandle(true);
    dmgr.render([makeDamageItem(10, 'crit', { text: '320' })], [], 1, 16);
    expect(critMain.visible, 'R112-3A Frame N-1->N: main crit hidden').toBe(false);
    expect(h.critGfx.primCount, 'R112-3A Frame N-1->N: 0 empty crit plate prims').toBe(0);
    expect(h.badgeTexts.filter((t) => t.visible).length, 'R112-3A Frame N-1->N: existing 暴击 badge hidden').toBe(0);

    dmgr.destroy();
    expect(h.getDoubleDeletes()).toBe(0);
  });

  it('3B. [R112-3B · P1] nulls dead { webGLTexture: null } wrappers before updateText() in PhaserDamageNumberRenderer fallback path AND CachedWebGLText.clear(false) so Phaser creates a fresh live GPU texture', () => {
    // 1. PhaserDamageNumberRenderer fallback path (renderer lacks deleteTexture -> isEligibleWebGLText=false)
    {
      const h = createWebGLNullHandleHarness({ includeDeleteTexture: false });
      const dmgr = new PhaserDamageNumberRenderer(h.scene, 4, 2, 2);

      // Frame 1: healthy render populates slot 0
      dmgr.render([makeDamageItem(1, 'normal', { text: '77' })], [], 1, 16);
      const slot0 = h.createdTexts[0]!;
      expect(slot0.visible).toBe(true);
      expect(slot0.frame.source.glTexture?.webGLTexture).not.toBeNull();

      // Corrupt slot 0's glTexture to a non-null dead wrapper ({ webGLTexture: null }), while GPU is now healthy!
      slot0.frame.source.glTexture = h.makeDeadWrapper();
      expect(slot0.frame.source.glTexture.webGLTexture).toBeNull();

      // Frame 2: fallback path MUST null out dead source.glTexture before updateText()/setText()
      // so FakeWebGLTextObj.updateText() allocates a fresh live handle and re-shows slot 0!
      dmgr.render([makeDamageItem(1, 'normal', { text: '77' })], [], 1, 16);
      expect(
        slot0.frame.source.glTexture?.webGLTexture,
        'R112-3B fallback: dead wrapper cleared & fresh live webGLTexture created',
      ).not.toBeNull();
      expect(slot0.visible, 'R112-3B fallback: slot recovered & visible').toBe(true);

      dmgr.destroy();
    }

    // 2. CachedWebGLText.clear(false) when active !== lastCanvasEntry and active.glTexture.webGLTexture === null
    {
      let nextId = 100;
      let deletedDead = 0;
      const makeTex = (alive: boolean): FakeWebGLTex => {
        const id = nextId++;
        return { id, webGLTexture: alive ? { handle: id } : null, destroyed: false };
      };
      const renderer = {
        gl: { isContextLost: () => false },
        deleteTexture: (tex: FakeWebGLTex) => {
          if (tex.webGLTexture === null) deletedDead += 1;
          tex.destroyed = true;
          tex.webGLTexture = null;
        },
        on() {},
        off() {},
      };
      const source = { width: 64, height: 32, resolution: 2, glTexture: makeTex(true) as FakeWebGLTex | null };
      const label = {
        active: true,
        scene: {},
        renderer,
        text: 'A',
        _text: 'A',
        width: 32,
        height: 16,
        displayOriginX: 16,
        displayOriginY: 8,
        originX: 0.5,
        originY: 0.5,
        canvas: { width: 64, height: 32 },
        style: { resolution: 2, fontFamily: 'sans-serif', fontSize: '16px', color: '#fff' },
        frame: {
          width: 64,
          height: 32,
          realWidth: 64,
          realHeight: 32,
          get glTexture() {
            return source.glTexture;
          },
          set glTexture(v: FakeWebGLTex | null) {
            source.glTexture = v;
          },
          source,
          setSize(w: number, h: number) {
            this.width = w;
            this.height = h;
            this.realWidth = w;
            this.realHeight = h;
          },
        },
        updateText() {
          // Only allocates fresh texture if source.glTexture === null!
          if (source.glTexture === null) {
            source.glTexture = makeTex(true);
          }
          return this;
        },
        setText(t: string) {
          this.text = t;
          this._text = t;
          return this.updateText();
        },
      };

      const cache = new WebGLTextTextureCache(4);
      cache.apply(label as unknown as Phaser.GameObjects.Text, 'T1', '#ffffff');
      cache.apply(label as unknown as Phaser.GameObjects.Text, 'T2', '#ffffff');
      // Cache hit back to 'T1' -> now active ('T1') !== lastRenderedCanvasEntry ('T2')!
      cache.apply(label as unknown as Phaser.GameObjects.Text, 'T1', '#ffffff');
      expect(cache.size, 'positive control: WebGLTextTextureCache populated both T1 & T2').toBe(2);
      expect(source.glTexture?.webGLTexture).not.toBeNull();

      // Simulate GPU handle going null while wrapper remains non-null, then clear(false)
      source.glTexture!.webGLTexture = null;
      cache.clear(false);

      expect(
        source.glTexture?.webGLTexture,
        'R112-3B CachedWebGLText.clear(false): dead wrapper nulled so updateText() produces live handle',
      ).not.toBeNull();
      expect(deletedDead, 'R112-3B: dead wrapper cleaned via deleteTexture before nulling').toBe(1);
    }
  });

  // -------------------------------------------------------------------------
  // R112-4 [P2 · 自爆预警圈插值与 Boss 分道同步]
  // -------------------------------------------------------------------------
  it('4. [R112-4 · P2] aligns volatile area_blast telegraph center with interpolated + Boss-parted Asher visual position (0 lag, 0 parting detach)', () => {
    const s = mountCleanScene();
    const gfx = s.worldGfx as MockWebGLGraphicsInst;

    // Place a fast #10 flare-skitter at prev=(260, 700), curr=(260, 740) -> at renderAlpha=0.25, interp=(260, 710)
    const volatile = makeBaseAsher({
      id: 401,
      kind: 'flare-skitter',
      archetype: 'sprinter',
      x: 260,
      y: 700,
      radius: 16,
      hp: 30,
      maxHp: 30,
      selfDestructOnAttack: true,
    });
    s.sim.ashers = [volatile];
    s.renderInterp.snap(s.sim);
    s.renderInterp.captureBeforeTick(s.sim);
    volatile.y = 740; // moved +40px in sim tick!

    // Activate Boss corridor parting at corridorLaneX = 270 with intensity = 0.85
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.warningIntensity = 0.85;
    warn.corridorLaneX = 270;

    const expectedInterpY = 700 + (740 - 700) * 0.25; // 710 (30px above raw sim y=740!)
    const expectedPartX =
      260 +
      computePartingVisualOffsetX(
        260,
        expectedInterpY,
        false,
        270,
        0.85,
        s.sim.world.roadLeft,
        s.sim.world.roadRight,
        16,
      );
    expect(Math.abs(expectedPartX - 260), 'positive control: Boss parting shifts X meaningfully').toBeGreaterThan(10);

    s.renderWorld(0.25);

    const areaFgOps = gfx.ops.filter(
      (op) =>
        op.color === TELEGRAPH_AREA_STANDARD_STEADY_HEX ||
        op.color === TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
    );
    expect(areaFgOps.length, 'R112-4: area_blast foreground rendered').toBeGreaterThan(10);

    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const op of areaFgOps) {
      if (op.minX < minX) minX = op.minX;
      if (op.maxX > maxX) maxX = op.maxX;
      if (op.minY < minY) minY = op.minY;
      if (op.maxY > maxY) maxY = op.maxY;
    }
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;

    expect(centerX, 'R112-4: area_blast centerX matches parted visual X (not raw 260)').toBeCloseTo(
      expectedPartX,
      0,
    );
    expect(centerY, 'R112-4: area_blast centerY matches interpolated visual Y=710 (not raw 740)').toBeCloseTo(
      expectedInterpY,
      0,
    );
  });
});
