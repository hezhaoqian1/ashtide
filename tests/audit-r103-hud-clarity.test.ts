import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/index.ts';
import {
  WORLD_HEIGHT,
  WORLD_WIDTH,
  applyUpgradeCard,
  createSimState,
  getOrCreateExpansionMods,
  stepSim,
  type Asher,
  type SimInput,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  type AccessibilitySettings,
  type BossPresentationState,
} from '../src/render/index.ts';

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

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedStroke {
  readonly order: number;
  readonly lineWidth: number;
  readonly color: number;
  readonly alpha: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly pointCount: number;
}

interface RecordedOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke';
  readonly color: number;
  readonly alpha: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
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

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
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
    public clearCalls = 0;
    public strokePathCalls = 0;
    public readonly fillRects: RecordedRect[] = [];
    public readonly triangles: RecordedTri[] = [];
    public readonly strokes: RecordedStroke[] = [];
    public readonly ops: RecordedOp[] = [];
    public nanCount = 0;
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathMinX = Number.POSITIVE_INFINITY;
    private pathMaxX = Number.NEGATIVE_INFINITY;
    private pathMinY = Number.POSITIVE_INFINITY;
    private pathMaxY = Number.NEGATIVE_INFINITY;
    private pathPointCount = 0;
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
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.triangles.length = 0;
      this.strokes.length = 0;
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      this.resetPathBounds();
      return this;
    }

    private resetPathBounds(): void {
      this.pathMinX = Number.POSITIVE_INFINITY;
      this.pathMaxX = Number.NEGATIVE_INFINITY;
      this.pathMinY = Number.POSITIVE_INFINITY;
      this.pathMaxY = Number.NEGATIVE_INFINITY;
      this.pathPointCount = 0;
    }

    private pushPathPoint(x: number, y: number): void {
      this.checkFinite(x, y);
      if (x < this.pathMinX) this.pathMinX = x;
      if (x > this.pathMaxX) this.pathMaxX = x;
      if (y < this.pathMinY) this.pathMinY = y;
      if (y > this.pathMaxY) this.pathMaxY = y;
      this.pathPointCount += 1;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      const order = this.orderCounter++;
      this.fillRects.push({
        order,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      this.ops.push({
        order,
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
      this.resetPathBounds();
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.pushPathPoint(x, y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.pushPathPoint(x, y);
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
      const order = this.orderCounter++;
      const minX = this.pathPointCount > 0 ? this.pathMinX : 0;
      const maxX = this.pathPointCount > 0 ? this.pathMaxX : 0;
      const minY = this.pathPointCount > 0 ? this.pathMinY : 0;
      const maxY = this.pathPointCount > 0 ? this.pathMaxY : 0;
      this.strokes.push({
        order,
        lineWidth: this.currentLineWidth,
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        minX,
        maxX,
        minY,
        maxY,
        pointCount: this.pathPointCount,
      });
      this.ops.push({
        order,
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        minX,
        maxX,
        minY,
        maxY,
      });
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
      const order = this.orderCounter++;
      this.triangles.push({
        order,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      this.ops.push({
        order,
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
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 60;
    public destroyed = false;
    public setColorCalls = 0;
    public setTextCalls = 0;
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
      this.setTextCalls += 1;
      this.text = next;
      this.width = next.length * 10;
      return this;
    }

    public setColor(color: string): this {
      this.setColorCalls += 1;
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
        setScroll: (_x: number, _y: number): void => {},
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

interface MutableBossWarning {
  warningActive: boolean;
  bannerAlpha: number;
  bannerSlideOffsetY: number;
  edgePulseAlpha: number;
  corridorAlpha: number;
  corridorLineY: number;
  countdownText: string;
  bossName: string;
  tideNumber: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: MutableAccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  hudGfx: MockGraphicsInst | MockCanvas2DGraphicsInst;
  fxGfx: MockGraphicsInst;
  textures: { keys: Map<string, { width: number; height: number }> };
  throttleSwitchFlashMs: number;
  touchThrottleDownPointerId: number | null;
  touchThrottleDownDir: 'down' | 'up' | 'cycle' | null;
  bannerTimerMs: number;
  aimX: number;
  aimY: number;
  lastReticleValid: boolean;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleColor: number;
  lastReticleRecoilKickPx: number;
  overheatReticleLabel: MockTextInst;
  sweepCalloutLabel: MockTextInst;
  sweepCalloutTimerMs: number;
  bossLawBadgeLabel: MockTextInst;
  lastBossLawBadgeKey: number;
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  renderInterp: {
    snap: (sim: SimState) => void;
  };
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  drawBossHudAndWarning: (g: MockGraphicsInst) => void;
  relocateSweepCalloutFromPopups: (popups: readonly unknown[]) => void;
  isLaw3RedlineBrinkmanshipHot: (heatRatio: number, thresholdRatio: number) => boolean;
  resolveBossPhaseBannerSubtitle: (kind: string, toForm: number) => string;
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
  s.sim.painShackles = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.bannerTimerMs = 0;
  s.throttleSwitchFlashMs = 9999;
  s.resetExpansionFxPools();
  return { scene, s };
}

function makeAshencrownP3(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 92001,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'boss',
    tidebringerId: 'tidebringer-ashencrown',
    isBoss: true,
    entranceComplete: true,
    formIndex: 3,
    x: 270,
    y: 340,
    vx: 0,
    vy: 0,
    radius: 44,
    hp: 2000,
    maxHp: 7200,
    shield: 0,
    maxShield: 0,
    armor: 0.25,
    speed: 38,
    damage: 18,
    attackRange: 64,
    attackCooldown: 0,
    attackInterval: 1.4,
    knockbackResist: 0.9,
    goldReward: 0,
    xpReward: 0,
    scoreValue: 5000,
    hitFlashTicks: 0,
    slowTicks: 0,
    slowFactor: 1,
    burnTicks: 0,
    burnDps: 0,
    stunTicks: 0,
    vulnTicks: 0,
    vulnMult: 1,
    markStacks: 0,
    markTicks: 0,
    ...overrides,
  } as Asher;
}

function setActiveBossWarning(s: SceneInternals, slideOffsetY: number): void {
  const warn = s.bossPresentation.getState().warning as unknown as MutableBossWarning;
  warn.warningActive = true;
  warn.bannerAlpha = 1;
  warn.bannerSlideOffsetY = slideOffsetY;
  warn.edgePulseAlpha = 0.6;
  warn.corridorAlpha = 0.5;
  warn.corridorLineY = 216;
  warn.countdownText = '3.0s';
  warn.bossName = '终烬执潮者';
  warn.tideNumber = 20;
}

function sameRecordedOp(a: RecordedOp, b: RecordedOp): boolean {
  return (
    a.kind === b.kind &&
    a.color === b.color &&
    a.alpha === b.alpha &&
    a.minX === b.minX &&
    a.maxX === b.maxX &&
    a.minY === b.minY &&
    a.maxY === b.maxY
  );
}

function captureGhostReticleOps(s: SceneInternals): readonly RecordedOp[] {
  s.lastReticleValid = false;
  s.renderHud();
  const baseOps = s.hudGfx.ops.slice();

  s.lastReticleValid = true;
  s.renderHud();
  const fullOps = s.hudGfx.ops;

  let prefixLen = 0;
  const maxPrefix = Math.min(baseOps.length, fullOps.length);
  while (prefixLen < maxPrefix && sameRecordedOp(baseOps[prefixLen]!, fullOps[prefixLen]!)) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  const maxSuffix = Math.min(baseOps.length - prefixLen, fullOps.length - prefixLen);
  while (
    suffixLen < maxSuffix &&
    sameRecordedOp(
      baseOps[baseOps.length - 1 - suffixLen]!,
      fullOps[fullOps.length - 1 - suffixLen]!,
    )
  ) {
    suffixLen += 1;
  }

  return fullOps.slice(prefixLen, fullOps.length - suffixLen);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

describe('[R102-P1-1] Throttle center badge unlit pips WCAG >= 3.0:1 during switch flash', () => {
  const TIER_CASES: readonly { readonly tier: 0 | 1 | 2; readonly tierColor: number }[] = [
    { tier: 0, tierColor: 0x7dd3fc },
    { tier: 1, tierColor: 0xe2e8f0 },
    { tier: 2, tierColor: 0xfbbf24 },
  ];

  it('monotonically brightens unlit pips 0x606c80 -> 0x8896ad across Flash 0%..100% with WCAG >= 3.0:1 for Tiers 0/1/2', () => {
    const { s } = mountCleanScene();
    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const pipY = layout.badge.y + layout.badge.h - 8;
    const barBg = unpackHex(0x0d1015);
    const badgeBaseDirect = unpackHex(0x141820);
    const badgeBaseOnBar = blendFloat(badgeBaseDirect, 0.94, barBg);

    s.throttleSwitchFlashMs = 0; // Peak switchFlashAlpha = 0.65 * fi
    s.touchThrottleDownPointerId = null;
    s.touchThrottleDownDir = null;

    const readPips = (): readonly RecordedRect[] => {
      const pips = s.hudGfx.fillRects.filter(
        (r) =>
          Math.abs(r.w - 7) < 1e-4 &&
          Math.abs(r.h - 4) < 1e-4 &&
          Math.abs(r.y - pipY) < 1e-4 &&
          r.x >= layout.badge.x &&
          r.x <= layout.badge.x + layout.badge.w,
      );
      expect(pips.length, '4 throttle tier pips drawn').toBe(4);
      return pips;
    };

    for (const tc of TIER_CASES) {
      s.sim.turret.throttleTier = tc.tier;
      const tierRgb = unpackHex(tc.tierColor);

      // Flash OFF -> steady 0x606c80 baseline
      s.accessibility.flashEnabled = false;
      s.accessibility.flashIntensity = 1;
      s.accessibility.reducedMotion = false;
      s.renderHud();
      const offPips = readPips();
      for (let i = 0; i < 4; i += 1) {
        expect(offPips[i]!.color, `Tier ${tc.tier} pip ${i} Flash-OFF`).toBe(
          i <= tc.tier ? tc.tierColor : 0x606c80,
        );
      }

      // reducedMotion=true -> steady 0x606c80 baseline
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      s.accessibility.reducedMotion = true;
      s.renderHud();
      const rmPips = readPips();
      for (let i = tc.tier + 1; i < 4; i += 1) {
        expect(rmPips[i]!.color, `Tier ${tc.tier} pip ${i} RM=true`).toBe(0x606c80);
      }

      // NaN flashIntensity -> fail closed to 0x606c80
      s.accessibility.reducedMotion = false;
      s.accessibility.flashIntensity = Number.NaN;
      s.renderHud();
      const nanPips = readPips();
      for (let i = tc.tier + 1; i < 4; i += 1) {
        expect(nanPips[i]!.color, `Tier ${tc.tier} pip ${i} NaN fail-closed`).toBe(0x606c80);
      }

      // Full 0%..100% sweep: WCAG >= 3.0:1 + monotonic luminance + exact endpoints
      let prevLum = -1;
      let lumAt0 = 0;
      let lumAt100 = 0;
      for (let step = 0; step <= 100; step += 1) {
        const fi = step / 100;
        s.accessibility.flashEnabled = true;
        s.accessibility.flashIntensity = fi;
        s.accessibility.reducedMotion = false;
        s.renderHud();
        expect(s.hudGfx.nanCount, `Tier ${tc.tier} @${step}% zero NaN`).toBe(0);

        const pips = readPips();
        const unlitColor = pips[tc.tier + 1]!.color;
        for (let i = 0; i < 4; i += 1) {
          if (i <= tc.tier) {
            expect(pips[i]!.color, `Tier ${tc.tier} lit pip ${i} @${step}%`).toBe(tc.tierColor);
          } else {
            expect(pips[i]!.color, `Tier ${tc.tier} unlit pip ${i} @${step}% uniform`).toBe(
              unlitColor,
            );
          }
        }

        if (step === 0) {
          expect(unlitColor, `Tier ${tc.tier} unlit pip @0%`).toBe(0x606c80);
          lumAt0 = hexLum(unlitColor);
        }
        if (step === 100) {
          expect(unlitColor, `Tier ${tc.tier} unlit pip @100%`).toBe(0x8896ad);
          lumAt100 = hexLum(unlitColor);
        }

        const overlayAlpha = fi * 0.65 * 0.32;
        const compDirect = blendFloat(tierRgb, overlayAlpha, badgeBaseDirect);
        const compOnBar = blendFloat(tierRgb, overlayAlpha, badgeBaseOnBar);
        const pipRgb = unpackHex(unlitColor);
        const crDirect = contrastRatioRgb(pipRgb, compDirect);
        const crBar = contrastRatioRgb(pipRgb, compOnBar);

        expect(
          crDirect,
          `Tier ${tc.tier} unlit pip WCAG >= 3.0:1 (direct #141820+tint) @${step}%`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          crBar,
          `Tier ${tc.tier} unlit pip WCAG >= 3.0:1 (bar-composited) @${step}%`,
        ).toBeGreaterThanOrEqual(3.0);

        if (tc.tier === 1 && step === 100) {
          expect(crBar, 'Tier 1 peak flash unlit pip contrast reaches >= 3.30:1').toBeGreaterThanOrEqual(
            3.3,
          );
        }

        const lum = hexLum(unlitColor);
        if (prevLum >= 0) {
          expect(lum, `Tier ${tc.tier} unlit pip luminance monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevLum - 1e-12,
          );
          expect(lum - prevLum, `Tier ${tc.tier} no cliff ${step - 1}%->${step}%`).toBeLessThan(0.01);
        }
        prevLum = lum;
      }
      expect(lumAt100, `Tier ${tc.tier} unlit pip strictly brighter at 100% vs 0%`).toBeGreaterThan(
        lumAt0 + 0.1,
      );
    }

    // Pressed badge keeps steady 0x8896ad unlit pips even at Flash 0%
    s.sim.turret.throttleTier = 1;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    s.touchThrottleDownPointerId = 1;
    s.touchThrottleDownDir = 'cycle';
    s.renderHud();
    const pressedPips = readPips();
    expect(pressedPips[2]!.color).toBe(0x8896ad);
    expect(pressedPips[3]!.color).toBe(0x8896ad);
  });
});

describe('[R102-P1-4A] Boss warning banner overheated ghost reticle strict 2-Pass', () => {
  function countDarkAfterBright(ops: readonly RecordedOp[]): {
    readonly darkCount: number;
    readonly brightCount: number;
    readonly darkAfterBright: number;
  } {
    let seenBright = false;
    let darkCount = 0;
    let brightCount = 0;
    let darkAfterBright = 0;
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!;
      const isDark = op.color === 0x090b10;
      if (isDark) {
        darkCount += 1;
        if (seenBright) {
          darkAfterBright += 1;
        }
      } else {
        brightCount += 1;
        seenBright = true;
      }
    }
    return { darkCount, brightCount, darkAfterBright };
  }

  it('draws ALL 0x090b10 dark backings strictly before ALL bright foregrounds on WebGL fast path (0 strokePath, darkAfterBright === 0)', () => {
    const { s } = mountCleanScene();
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.accessibility.reducedMotion = false;
    setActiveBossWarning(s, 0);

    s.sim.turret.overheated = true;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.heat = 75; // partial arc (coolProgress ~ 0.667)
    s.lastReticleX = 270;
    s.lastReticleY = 250;
    s.lastReticleColor = 0xf87171;
    s.lastReticleRecoilKickPx = 0;

    const partialOps = captureGhostReticleOps(s);
    const partialStats = countDarkAfterBright(partialOps);
    expect(partialStats.darkCount, 'WebGL partial arc has dark backing ops').toBeGreaterThan(20);
    expect(partialStats.brightCount, 'WebGL partial arc has bright foreground ops').toBeGreaterThan(20);
    expect(partialStats.darkAfterBright, 'WebGL partial arc strict 2-pass darkAfterBright === 0').toBe(0);
    expect(s.hudGfx.strokePathCalls, 'WebGL HUD uses zero strokePath / earcut').toBe(0);
    expect(s.hudGfx.nanCount, 'WebGL HUD zero NaN').toBe(0);

    // Full coolProgress >= 0.995 branch (ring instead of arc)
    s.sim.turret.heat = 100;
    const fullOps = captureGhostReticleOps(s);
    const fullStats = countDarkAfterBright(fullOps);
    expect(fullStats.darkCount, 'WebGL full ring has dark backing ops').toBeGreaterThan(20);
    expect(fullStats.brightCount, 'WebGL full ring has bright foreground ops').toBeGreaterThan(20);
    expect(fullStats.darkAfterBright, 'WebGL full ring strict 2-pass darkAfterBright === 0').toBe(0);
    expect(s.hudGfx.strokePathCalls, 'WebGL full ring zero strokePath').toBe(0);

    // Non-overheated ghost reticle also remains strict 2-pass
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 20;
    const normalOps = captureGhostReticleOps(s);
    const normalStats = countDarkAfterBright(normalOps);
    expect(normalStats.darkCount).toBeGreaterThan(4);
    expect(normalStats.brightCount).toBeGreaterThan(4);
    expect(normalStats.darkAfterBright).toBe(0);
  });

  it('draws ALL 0x090b10 dark backings strictly before ALL bright foregrounds on Canvas2D fallback path (darkAfterBright === 0)', () => {
    const { s } = mountCleanScene();
    const canvasGfx = new MockCanvas2DGraphics(
      s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
    );
    expect(typeof (canvasGfx as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');
    s.hudGfx = canvasGfx;

    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.accessibility.reducedMotion = false;
    setActiveBossWarning(s, 0);

    s.sim.turret.overheated = true;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.heat = 75;
    s.lastReticleX = 270;
    s.lastReticleY = 250;
    s.lastReticleColor = 0xf87171;
    s.lastReticleRecoilKickPx = 0;

    const c2dPartialOps = captureGhostReticleOps(s);
    const c2dPartialStats = countDarkAfterBright(c2dPartialOps);
    // 4 dark strokes (r=10 ring, crosshair, r=18 ring, lock cross) + 4 bright strokes (r=10 ring, crosshair, overheat arc, lock cross)
    expect(c2dPartialStats.darkCount, 'Canvas2D dark strokes count').toBe(4);
    expect(c2dPartialStats.brightCount, 'Canvas2D bright strokes count').toBe(4);
    expect(c2dPartialStats.darkAfterBright, 'Canvas2D partial arc darkAfterBright === 0').toBe(0);
    expect(canvasGfx.nanCount, 'Canvas2D zero NaN').toBe(0);

    // Full coolProgress >= 0.995 branch on Canvas2D
    s.sim.turret.heat = 100;
    const c2dFullOps = captureGhostReticleOps(s);
    const c2dFullStats = countDarkAfterBright(c2dFullOps);
    expect(c2dFullStats.darkCount).toBe(4);
    expect(c2dFullStats.brightCount).toBe(4);
    expect(c2dFullStats.darkAfterBright, 'Canvas2D full ring darkAfterBright === 0').toBe(0);
  });
});

describe('[R103-P2-2] reducedMotion gates Boss warning bannerSlideOffsetY across all 3 collision/hitbox sites', () => {
  it('Site 1 (renderHud ghost reticle warnBoxY): aligns 100% with stationary banner y=216..284 under reducedMotion=true despite slideOffsetY=-28', () => {
    const { s } = mountCleanScene();
    s.accessibility.reducedMotion = true;
    s.accessibility.flashEnabled = false;
    s.sim.turret.overheated = false;
    s.lastReticleX = 270;
    s.lastReticleColor = 0xf4efe6;
    s.lastReticleRecoilKickPx = 0;
    setActiveBossWarning(s, -28);

    // y=200 is in blank space above stationary banner (y=216..284, trigger band [201, 299]): MUST NOT falsely trigger!
    s.lastReticleY = 200;
    expect(
      captureGhostReticleOps(s).length,
      'RM=true + slide=-28: blank space y=200 must NOT draw ghost reticle',
    ).toBe(0);

    // y=270 is inside stationary banner y=216..284: MUST trigger!
    s.lastReticleY = 270;
    expect(
      captureGhostReticleOps(s).length,
      'RM=true + slide=-28: y=270 inside stationary banner MUST draw ghost reticle',
    ).toBeGreaterThan(0);

    // y=280 is near bottom of stationary banner y=216..284 (outside drifted 188+68+15=271): MUST trigger!
    s.lastReticleY = 280;
    expect(
      captureGhostReticleOps(s).length,
      'RM=true + slide=-28: y=280 inside stationary banner MUST draw ghost reticle',
    ).toBeGreaterThan(0);

    // Control check: reducedMotion=false follows live slideOffsetY=-28 (banner at 188..256, trigger band [173, 271])
    s.accessibility.reducedMotion = false;
    s.lastReticleY = 200;
    expect(
      captureGhostReticleOps(s).length,
      'RM=false + slide=-28: y=200 follows live sliding banner and draws ghost reticle',
    ).toBeGreaterThan(0);
    s.lastReticleY = 280;
    expect(
      captureGhostReticleOps(s).length,
      'RM=false + slide=-28: y=280 is below sliding banner and does NOT draw ghost reticle',
    ).toBe(0);
  });

  it('Site 2 (renderWorld overheat reticle label warnAvoidTop): ignores bannerSlideOffsetY=-28 under reducedMotion=true', () => {
    const { s } = mountCleanScene();
    s.accessibility.reducedMotion = true;
    s.accessibility.flashEnabled = false;
    s.sim.turret.overheated = true;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
    s.sim.turret.heat = 75;
    s.aimX = 270;
    s.aimY = 170; // Default labelY = 170 + 28 = 198 (< 202 stationary warnAvoidTop, > 174 drifted warnAvoidTop)
    setActiveBossWarning(s, -28);

    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y,
      'RM=true + slide=-28: overheat label at y=198 clears stationary plate y=216 and stays at 198',
    ).toBe(198);

    // Control check: reducedMotion=false follows live slide=-28 (warnAvoidTop=174), flipping label above reticle (142)
    s.accessibility.reducedMotion = false;
    s.renderWorld(1);
    expect(
      s.overheatReticleLabel.y,
      'RM=false + slide=-28: overheat label dodges sliding plate top (174) to y=142',
    ).toBe(142);
  });

  it('Site 3 (relocateSweepCalloutFromPopups): ignores bannerSlideOffsetY under reducedMotion=true', () => {
    const { s } = mountCleanScene();
    s.accessibility.reducedMotion = true;
    s.accessibility.flashEnabled = false;
    s.sweepCalloutTimerMs = 1200;
    s.sweepCalloutLabel.setText('破招成功');
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutLabel.setPosition(270, 298);
    // Positive slide offset (+28) would inflate warnPlateBottom to 312 (minCalloutY=326) if ungated
    setActiveBossWarning(s, 28);

    s.relocateSweepCalloutFromPopups([]);
    expect(
      s.sweepCalloutLabel.y,
      'RM=true + slide=+28: sweep callout keeps stationary minCalloutY=298 instead of drifting to 326',
    ).toBe(298);

    // Negative slide offset (-28) must still push callout placed on stationary plate (y=270) to y=298
    setActiveBossWarning(s, -28);
    s.sweepCalloutLabel.setPosition(270, 270);
    s.relocateSweepCalloutFromPopups([]);
    expect(
      s.sweepCalloutLabel.y,
      'RM=true + slide=-28: callout at y=270 is pushed below stationary plate to y=298',
    ).toBe(298);

    // Control check: reducedMotion=false honors live slide=+28 -> pushes to 326
    s.accessibility.reducedMotion = false;
    setActiveBossWarning(s, 28);
    s.sweepCalloutLabel.setPosition(270, 298);
    s.relocateSweepCalloutFromPopups([]);
    expect(
      s.sweepCalloutLabel.y,
      'RM=false + slide=+28: callout dodges live shifted plate to 326',
    ).toBe(326);
  });
});

describe('[Core Slice J #07] Cold Bore Burst T20 P3 Law 3 (redline_brinkmanship) HUD lighting & sim parity', () => {
  it('lights up Law 3 Live Badge (gold trim, inner fill, [+50% 生效], <=28%/ >=50% copy) in #07 cold window and matches sim 1:1', () => {
    const { s } = mountCleanScene();
    s.sim.tide = 20;
    const boss = makeAshencrownP3();
    s.sim.ashers = [boss];
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
    s.sim.turret.overheated = false;
    s.sim.cardMods.coldBoreColdThreshold = 28;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.accessibility.reducedMotion = false;

    const renderLaw3AtHeat = (heat: number, overheated = false): void => {
      s.sim.turret.overheated = overheated;
      s.sim.turret.heat = heat;
      s.renderInterp.snap(s.sim);
      s.syncBossPresentationSnapshot(16.67, false);
      s.renderWorld(1);
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    };

    // 1. Inside #07 cold window (0%, 14%, 28%): Law 3 MUST light up active (+50% 生效, gold trim & inner fill)
    for (const coldHeat of [0, 14, 28]) {
      expect(
        s.isLaw3RedlineBrinkmanshipHot(coldHeat / 100, 0.5),
        `#07 heat=${coldHeat}% qualifies for Law 3`,
      ).toBe(true);
      renderLaw3AtHeat(coldHeat, false);
      expect(s.bossLawBadgeLabel.visible).toBe(true);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤28%/≥50% 伤害 +50% [+50% 生效]',
      );
      expect(cssHexToInt(s.bossLawBadgeLabel.style.color)).toBe(0xfef08a);
      expect(s.lastBossLawBadgeKey).toBeGreaterThanOrEqual(0);
      // Inner hot highlight rect drawn at (56, 110, 428, 18) with gold hex 0xfef08a
      const innerHotGlow = s.hudGfx.fillRects.find(
        (r) => r.x === 56 && r.y === 110 && r.w === 428 && r.h === 18 && r.color === 0xfef08a,
      );
      expect(innerHotGlow, `#07 heat=${coldHeat}% draws gold inner hot highlight`).toBeDefined();
    }

    // 2. Neutral band between 28% and 50% (29%, 40%, 49%): inactive [未触发], rose trim
    for (const midHeat of [29, 40, 49]) {
      expect(
        s.isLaw3RedlineBrinkmanshipHot(midHeat / 100, 0.5),
        `#07 heat=${midHeat}% does NOT qualify for Law 3`,
      ).toBe(false);
      renderLaw3AtHeat(midHeat, false);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤28%/≥50% 伤害 +50% [未触发]',
      );
      expect(cssHexToInt(s.bossLawBadgeLabel.style.color)).toBe(0xffe4e6);
    }

    // 3. High heat >= 50% (50%, 75%): STILL qualifies for Law 3 (+50% 生效)
    for (const highHeat of [50, 75]) {
      expect(
        s.isLaw3RedlineBrinkmanshipHot(highHeat / 100, 0.5),
        `#07 heat=${highHeat}% still qualifies via >=50% threshold`,
      ).toBe(true);
      renderLaw3AtHeat(highHeat, false);
      expect(s.bossLawBadgeLabel.text).toBe(
        '【红线死斗】单发产热 +18%，热量≤28%/≥50% 伤害 +50% [+50% 生效]',
      );
      expect(cssHexToInt(s.bossLawBadgeLabel.style.color)).toBe(0xfef08a);
    }

    // 4. Overheated: NEVER active, shows [过热]
    renderLaw3AtHeat(15, true);
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≤28%/≥50% 伤害 +50% [过热]',
    );
    expect(cssHexToInt(s.bossLawBadgeLabel.style.color)).toBe(0xffe4e6);

    // 5. Phase 3 banner subtitle shows both cold & hot windows
    expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
      '产热+18%·≤28%/≥50%伤+50%｜可断冲锋',
    );
  });

  it('invalidates lawKey on #07 threshold mutations, preserves #26 Cryo precedence and baseline copy, and fails closed on NaN', () => {
    const { s } = mountCleanScene();
    s.sim.tide = 20;
    s.sim.ashers = [makeAshencrownP3()];
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
    s.sim.turret.overheated = false;
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16.67, false);
    s.renderWorld(1);

    // Start at 42% heat with neither #07 nor #26 -> baseline [未触发]
    s.sim.turret.heat = 42;
    s.sim.cardMods.coldBoreColdThreshold = 0;
    s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≥50% 伤害 +50% [未触发]',
    );
    expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
      '产热+18%·≥50%伤+50%｜可断冲锋',
    );
    const baselineKey = s.lastBossLawBadgeKey;

    // Enable #07 at the SAME 42% heat (law3StateCode stays 0): lawKey MUST change and show <=28%/ >=50%
    s.sim.cardMods.coldBoreColdThreshold = 28;
    s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    expect(s.lastBossLawBadgeKey).not.toBe(baselineKey);
    expect(s.lastBossLawBadgeKey).toBeGreaterThanOrEqual(0);
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≤28%/≥50% 伤害 +50% [未触发]',
    );

    // Drop to 10% heat (active) and mutate coldBoreColdThreshold 28 -> 25 (law3StateCode stays 1)
    s.sim.turret.heat = 10;
    s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    const key28 = s.lastBossLawBadgeKey;
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≤28%/≥50% 伤害 +50% [+50% 生效]',
    );

    s.sim.cardMods.coldBoreColdThreshold = 25;
    s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    expect(s.lastBossLawBadgeKey).not.toBe(key28);
    expect(s.lastBossLawBadgeKey).toBeGreaterThanOrEqual(0);
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≤25%/≥50% 伤害 +50% [+50% 生效]',
    );

    // Non-finite coldBoreColdThreshold fails closed to baseline (10% heat -> inactive)
    s.sim.cardMods.coldBoreColdThreshold = Number.NaN;
    s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    expect(Number.isInteger(s.lastBossLawBadgeKey)).toBe(true);
    expect(s.lastBossLawBadgeKey).toBeGreaterThanOrEqual(0);
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≥50% 伤害 +50% [未触发]',
    );

    // #26 Cryo Inversion takes precedence over #07 (matching src/sim/engine.ts:6892)
    s.sim.cardMods.coldBoreColdThreshold = 28;
    const mods = getOrCreateExpansionMods(s.sim);
    mods.hasCryoInversion = true;
    s.sim.turret.redlineMaxRatio = 0.35;
    s.sim.turret.heat = 60; // > 35% Cryo cap -> inactive despite >= 50%
    s.drawBossHudAndWarning(s.hudGfx as MockGraphicsInst);
    expect(s.isLaw3RedlineBrinkmanshipHot(0.6, 0.5)).toBe(false);
    expect(s.bossLawBadgeLabel.text).toBe(
      '【红线死斗】单发产热 +18%，热量≤35% 伤害 +50% [未触发]',
    );
    expect(s.resolveBossPhaseBannerSubtitle('tidebringer-ashencrown', 3)).toBe(
      '产热+18%·≤35%伤+50%｜可断冲锋',
    );
  });

  it('maintains exact 1:1 parity between real stepSim fireTurretVolley inLaw3Hot and AshtideScene.isLaw3RedlineBrinkmanshipHot under #07', () => {
    const { s } = mountCleanScene();
    s.sim.tide = 5;
    expect(applyUpgradeCard(s.sim, 'chassis-cold-bore-chamber', UPGRADE_CARDS)).toBe(true);
    s.sim.tide = 20;
    expect(s.sim.cardMods.coldBoreColdThreshold).toBe(28);

    const sim = createSimState(202607, { upgradeCards: UPGRADE_CARDS });
    sim.tide = 5;
    expect(applyUpgradeCard(sim, 'chassis-cold-bore-chamber', UPGRADE_CARDS)).toBe(true);
    sim.tide = 20;
    sim.phase = 'combat';
    sim.ashers = [makeAshencrownP3()];

    const fireInput: SimInput = {
      aimX: 270,
      aimY: 340,
      holdFire: true,
      throttleDelta: 0,
    };

    for (const heatPct of [0, 15, 28, 30, 42, 50, 75]) {
      sim.projectiles = [];
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.turret.heat = (sim.turret.spec.maxHeat * heatPct) / 100;
      stepSim(sim, fireInput);
      const fired = sim.projectiles[0];
      expect(fired, `shot fired at ${heatPct}% heat`).toBeDefined();
      const simLaw3Hot = fired!.inLaw3Hot === true;
      const hudLaw3Hot = s.isLaw3RedlineBrinkmanshipHot(heatPct / 100, 0.5);
      expect(hudLaw3Hot, `HUD vs Sim Law 3 parity at ${heatPct}% heat`).toBe(simLaw3Hot);
    }
  });
});
