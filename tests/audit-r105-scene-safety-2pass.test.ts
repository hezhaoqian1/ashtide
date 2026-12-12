import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type BurnZone,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';
import {
  LOW_HP_BACKING_ALPHA,
  LOW_HP_BACKING_COLOR,
  LOW_HP_CORNER_INSET_PX,
  LOW_HP_VIGNETTE_COLOR,
  LOW_HP_WARNING_PULSE_HZ,
  drawLowHpCornerBrackets,
  resolveLowHpWarningState,
} from '../src/render/lowHpWarning.ts';
import type { BossPresentationState } from '../src/render/bossPresentation.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedFillStyleCall {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  drawCountAfter: number;
}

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

interface RecordedDrawOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'fillPath' | 'strokePath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth?: number;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
}

interface BoxRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface ChainSweepSlot {
  active: boolean;
  tier: 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  pointCount: number;
  xs: number[];
  ys: number[];
  elapsedMs: number;
  lifeMs: number;
  bright: boolean;
  spawnSeq: number;
}

const BOSS_BACKING_HEX = 0x0d1015;
const BURN_DARK_HEXES = new Set<number>([0x141316, 0x221714, 0x0d1015]);
const TURRET_ARC_DARK_HEXES = new Set<number>([0x161920, 0x5c3a0f, 0x5c1922, 0x3b1018, 0x0d1015, 0x11151d]);
const CHAIN_SWEEP_DARK_HEXES = new Set<number>([0x1f242d, 0x0d1015]);
const PROTECTED_HUD_ZONES: ReadonlyArray<{ readonly label: string; readonly rect: BoxRect }> = [
  { label: 'TOP_HUD_BAR', rect: { x: 0, y: 0, w: WORLD_WIDTH, h: 70 } },
  { label: 'DEFENSE_LINE_AND_BELOW', rect: { x: 0, y: DEFENSE_LINE_Y, w: WORLD_WIDTH, h: WORLD_HEIGHT - DEFENSE_LINE_Y } },
  { label: 'BOSS_HP_BAR', rect: { x: 52, y: 72, w: 436, h: 78 } },
  { label: 'ONBOARDING_BAR', rect: { x: 86, y: 74, w: 368, h: 66 } },
  { label: 'ARMORY_PILL', rect: { x: 14, y: 852, w: 94, h: 28 } },
  { label: 'TOUCH_COOL_PAD', rect: { x: 420, y: 854, w: 106, h: 42 } },
];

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
    public readonly drawOps: RecordedDrawOp[] = [];
    public readonly fillStyleCalls: RecordedFillStyleCall[] = [];
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private activeFillStyleRecord: RecordedFillStyleCall | null = null;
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

    protected checkColorAlpha(color: number, alpha: number): void {
      this.checkFinite(color, alpha);
      if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) {
        this.outOfRangeAlphaCount += 1;
      }
    }

    protected markFillDraw(): void {
      if (this.activeFillStyleRecord !== null) {
        this.activeFillStyleRecord.drawCountAfter += 1;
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
      this.drawOps.length = 0;
      this.fillStyleCalls.length = 0;
      this.activeFillStyleRecord = null;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      const rec: RecordedFillStyleCall = {
        order: this.orderCounter++,
        color,
        alpha,
        drawCountAfter: 0,
      };
      this.fillStyleCalls.push(rec);
      this.activeFillStyleRecord = rec;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.markFillDraw();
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
      this.drawOps.push({
        order,
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRectCalls += 1;
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        x,
        y,
        w,
        h,
      });
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.markFillDraw();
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
      this.markFillDraw();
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
      this.markFillDraw();
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'strokePath',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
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

  class MockGraphics extends MockCanvas2DGraphics {
    public readonly triangles: RecordedTri[] = [];

    public override clear(): this {
      super.clear();
      this.triangles.length = 0;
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
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.markFillDraw();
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
      this.drawOps.push({
        order,
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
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
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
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
        rotation: 0,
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
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  redlineEnterFlashMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  aegisDischargeFlashMs: number;
  aegisDischargeFlashBright: boolean;
  chainSweeps: ChainSweepSlot[];
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  worldGfx: MockGraphicsInst;
  fxGfx: MockGraphicsInst;
  hudGfx: MockGraphicsInst;
  renderWorld: (renderAlpha?: number) => void;
  renderHud: () => void;
  drawTurret: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    fx: MockGraphicsInst | MockCanvas2DGraphicsInst,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
  ) => boolean;
  resetExpansionFxPools: () => void;
  resetTransientWorldFxPools: () => void;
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
  s.sim.maxHp = 100;
  s.sim.hp = 100;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.breachFlashMs = 0;
  s.breachFlashTotalMs = 260;
  s.breachFlashPeakScale = 1;
  s.redlineEnterFlashMs = 9999;
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeFlashBright = false;
  s.prefersReducedMotion = false;
  s.visualTimeMs = 0;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  const warn = s.bossPresentation.getState().warning as unknown as { warningActive: boolean };
  warn.warningActive = false;
  s.resetExpansionFxPools();
  s.resetTransientWorldFxPools();
  return { scene, s };
}

function makeCanvas2DGraphics(scene: AshtideScene): MockCanvas2DGraphicsInst {
  const textures = (
    scene as unknown as { textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0] }
  ).textures;
  return new MockCanvas2DGraphics(textures);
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
  const inVerticalCorridor = r.y >= 70 && r.y + r.h <= 906;
  const inHorizontalMargin = r.x + r.w <= 50 || r.x >= WORLD_WIDTH - 50;
  const isCornerSized = r.w <= 40 && r.h <= 40;
  return inVerticalCorridor && inHorizontalMargin && isCornerSized;
}

function isLowHpBracketColor(color: number): boolean {
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return r >= 0xe0 && r <= 0xf8 && g >= 0x66 && g <= 0x71 && b >= 0x5c && b <= 0x71;
}

function collectLowHpRects(rects: readonly RecordedRect[]): RecordedRect[] {
  return rects.filter(
    (r) =>
      isCornerMarginRect(r) &&
      ((r.color === LOW_HP_BACKING_COLOR && Math.abs(r.alpha - LOW_HP_BACKING_ALPHA) < 1e-4) ||
        r.color === LOW_HP_VIGNETTE_COLOR ||
        isLowHpBracketColor(r.color)),
  );
}

function collectBreachFrameRects(rects: readonly RecordedRect[]): RecordedRect[] {
  return rects.filter(
    (r) =>
      (r.color === 0xf87171 || r.color === 0xfca5a5) &&
      (r.w > 400 || r.h > 800),
  );
}

function serializeGraphics(g: MockGraphicsInst): string {
  const rects = g.fillRects.map(
    (r) =>
      `R:${r.x.toFixed(4)},${r.y.toFixed(4)},${r.w.toFixed(4)},${r.h.toFixed(4)},${r.color},${r.alpha.toFixed(6)}`,
  );
  const tris = g.triangles.map(
    (t) =>
      `T:${t.x0.toFixed(4)},${t.y0.toFixed(4)},${t.x1.toFixed(4)},${t.y1.toFixed(4)},${t.x2.toFixed(4)},${t.y2.toFixed(4)},${t.color},${t.alpha.toFixed(6)}`,
  );
  return `${rects.join('|')}##${tris.join('|')}`;
}

function countDarkAfterBright(ops: readonly { readonly order: number; readonly color: number }[], darkColors: ReadonlySet<number>): number {
  let seenBright = false;
  let darkAfterBright = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (darkColors.has(op.color)) {
      if (seenBright) {
        darkAfterBright += 1;
      }
    } else {
      seenBright = true;
    }
  }
  return darkAfterBright;
}

function triKey(t: RecordedTri): string {
  return `${t.color}|${t.alpha.toFixed(6)}|${t.x0.toFixed(4)}|${t.y0.toFixed(4)}|${t.x1.toFixed(4)}|${t.y1.toFixed(4)}|${t.x2.toFixed(4)}|${t.y2.toFixed(4)}`;
}

function diffAddedTris(baseline: readonly RecordedTri[], full: readonly RecordedTri[]): RecordedTri[] {
  const counts = new Map<string, number>();
  for (const t of baseline) {
    const k = triKey(t);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const added: RecordedTri[] = [];
  for (const t of full) {
    const k = triKey(t);
    const rem = counts.get(k) ?? 0;
    if (rem > 0) counts.set(k, rem - 1);
    else added.push(t);
  }
  return added;
}

function opKey(o: RecordedDrawOp): string {
  return `${o.kind}|${o.color}|${o.alpha.toFixed(6)}|${o.lineWidth ?? ''}|${o.x ?? ''}|${o.y ?? ''}|${o.w ?? ''}|${o.h ?? ''}`;
}

function diffAddedOps(baseline: readonly RecordedDrawOp[], full: readonly RecordedDrawOp[]): RecordedDrawOp[] {
  const counts = new Map<string, number>();
  for (const o of baseline) {
    const k = opKey(o);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const added: RecordedDrawOp[] = [];
  for (const o of full) {
    const k = opKey(o);
    const rem = counts.get(k) ?? 0;
    if (rem > 0) counts.set(k, rem - 1);
    else added.push(o);
  }
  return added;
}

function makeHeatFlareBoss(): Asher {
  return {
    id: 9501,
    kind: 'breachfang',
    name: '裂锋吞灰者',
    archetype: 'warden',
    x: 270,
    y: 360,
    vx: 0,
    vy: 0,
    radius: 36,
    hp: 1300,
    maxHp: 2100,
    shield: 0,
    maxShield: 0,
    armor: 6,
    hardness: 0.42,
    speed: 24,
    contactDamage: 25,
    reward: 200,
    isBoss: true,
    formIndex: 2,
    hitFlashMs: 0,
    entranceComplete: true,
    tidebringerId: 'tidebringer-breachfang',
    telegraphKind: 'heat_flare',
    telegraphTicksLeft: 30,
    telegraphTotalTicks: 54,
  };
}

function isCoolCyan(hex: number): boolean {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return b >= 200 && g >= 160 && b - r >= 65;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('[#63O-1 / R105] Scene Safety & Pool-Level 2-Pass Closure', () => {
  describe('[Item 1 · @tide-core R116-3 & R104-P1-1] breachFlash reducedMotion fail-closed + lowHpCornerBrackets layering & clearance', () => {
    it('gates both renderWorld and renderHud breachFlash to exact Flash-OFF calm parity under accessibility.reducedMotion, prefersReducedMotion, flashEnabled=false, and non-finite flashIntensity (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.hp = 80;
      s.sim.maxHp = 100;
      s.breachFlashMs = 260;
      s.breachFlashTotalMs = 260;
      s.breachFlashPeakScale = 1;

      // Baseline Flash-OFF (calm steady 2.5px HUD rim + calm 3px defense-line strip, zero 0xef4444 red wash)
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
      s.renderWorld(1);
      s.renderHud();
      expect(s.fxGfx.nanCount + s.hudGfx.nanCount).toBe(0);
      const offFxSnap = serializeGraphics(s.fxGfx);
      const offHudSnap = serializeGraphics(s.hudGfx);
      expect(s.fxGfx.fillRects.some((r) => r.color === 0xef4444)).toBe(false);
      expect(s.fxGfx.fillRects.some((r) => r.color === 0xf46060)).toBe(true);
      const offBreachOuter = s.hudGfx.fillRects.find((r) => r.color === 0xf87171 && r.w === WORLD_WIDTH)!;
      expect(offBreachOuter).toBeDefined();
      expect(offBreachOuter.h).toBeCloseTo(2.5, 6);
      expect(offBreachOuter.alpha).toBeCloseTo(0.64, 6);

      // Positive control: Flash-ON 100% with reducedMotion=false emits 24px 0xef4444 wash & 6px 0.92 HUD edge flash
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.renderWorld(1);
      s.renderHud();
      expect(s.fxGfx.fillRects.some((r) => r.color === 0xef4444 && r.h === 24 && r.alpha > 0.4)).toBe(true);
      expect(s.fxGfx.fillRects.some((r) => r.color === 0xfb923c)).toBe(true);
      const onBreachOuter = s.hudGfx.fillRects.find((r) => r.color === 0xf87171 && r.w === WORLD_WIDTH)!;
      expect(onBreachOuter.h).toBeCloseTo(6, 6);
      expect(onBreachOuter.alpha).toBeCloseTo(0.92, 6);

      // Fail-closed suppression cases: BOTH reducedMotion flags, Flash-OFF, and non-finite/non-positive flashIntensity
      const failClosedModes: ReadonlyArray<{ readonly label: string; readonly apply: () => void }> = [
        {
          label: 'accessibility.reducedMotion=true + flash=100%',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
          },
        },
        {
          label: 'prefersReducedMotion=true + flash=100%',
          apply: () => {
            s.prefersReducedMotion = true;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
          },
        },
        {
          label: 'flashEnabled=false + intensity=1.0',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 1.0, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=NaN',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=+Infinity',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.POSITIVE_INFINITY, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=-Infinity',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NEGATIVE_INFINITY, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=-0.5',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -0.5, reducedMotion: false };
          },
        },
      ];

      for (const mode of failClosedModes) {
        mode.apply();
        s.renderWorld(1);
        s.renderHud();
        expect(s.fxGfx.nanCount + s.hudGfx.nanCount, `${mode.label}: zero NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount + s.hudGfx.outOfRangeAlphaCount, `${mode.label}: alpha in [0,1]`).toBe(0);
        expect(
          s.fxGfx.fillRects.some((r) => r.color === 0xef4444),
          `${mode.label}: zero 0xef4444 world breach wash`,
        ).toBe(false);
        expect(
          s.fxGfx.fillRects.some((r) => r.color === 0xfb923c),
          `${mode.label}: zero 0xfb923c world breach flare`,
        ).toBe(false);
        expect(serializeGraphics(s.fxGfx), `${mode.label}: world breach matches Flash-OFF parity`).toBe(offFxSnap);
        expect(serializeGraphics(s.hudGfx), `${mode.label}: HUD breach matches Flash-OFF parity`).toBe(offHudSnap);
      }

      // Canvas2D parity under accessibility.reducedMotion=true
      const origHud = s.hudGfx;
      const c2dHud = makeCanvas2DGraphics(scene);
      s.hudGfx = c2dHud as unknown as MockGraphicsInst;
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
      s.renderHud();
      expect(c2dHud.nanCount).toBe(0);
      const c2dOuter = c2dHud.drawOps.find((op) => op.kind === 'strokeRect' && op.color === 0xf87171)!;
      expect(c2dOuter).toBeDefined();
      expect(c2dOuter.lineWidth).toBeCloseTo(2.5, 6);
      expect(c2dOuter.alpha).toBeCloseTo(0.64, 6);
      s.hudGfx = origHud;
    });

    it('fails closed cleanly when breachFlashMs = NaN (zero alpha===0 red wash, zero 0xf87171/0xfca5a5 HUD frame, low-HP corners stay at LOW_HP_CORNER_INSET_PX)', () => {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.hp = 10;
      s.sim.maxHp = 100;
      s.visualTimeMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.breachFlashMs = Number.NaN;
      s.breachFlashTotalMs = 260;
      s.breachFlashPeakScale = 1;

      s.renderWorld(1);
      s.renderHud();
      expect(s.fxGfx.nanCount + s.hudGfx.nanCount).toBe(0);
      expect(s.fxGfx.outOfRangeAlphaCount + s.hudGfx.outOfRangeAlphaCount).toBe(0);
      expect(s.fxGfx.fillRects.filter((r) => r.color === 0xef4444).length).toBe(0);
      expect(s.fxGfx.fillRects.filter((r) => r.color === 0xef4444 && r.alpha === 0).length).toBe(0);
      expect(collectBreachFrameRects(s.hudGfx.fillRects).length).toBe(0);
      const lowHpRects = collectLowHpRects(s.hudGfx.fillRects);
      expect(lowHpRects.length).toBe(24);
      expect(Math.min(...lowHpRects.map((r) => r.x))).toBeCloseTo(LOW_HP_CORNER_INSET_PX, 6);
      expect(Math.max(...lowHpRects.map((r) => r.x + r.w))).toBeCloseTo(WORLD_WIDTH - LOW_HP_CORNER_INSET_PX, 6);

      // Canvas2D parity
      const origHud = s.hudGfx;
      const c2dHud = makeCanvas2DGraphics(scene);
      s.hudGfx = c2dHud as unknown as MockGraphicsInst;
      s.renderHud();
      expect(c2dHud.nanCount).toBe(0);
      expect(c2dHud.outOfRangeAlphaCount).toBe(0);
      expect(
        c2dHud.drawOps.filter((op) => op.color === 0xf87171 || op.color === 0xfca5a5).filter((op) => op.kind === 'strokeRect').length,
      ).toBe(0);
      s.hudGfx = origHud;
    });

    it('sanitizes breachFlashTotalMs = NaN and 0 independently without NaN or alpha===0 red wash (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.hp = 10;
      s.sim.maxHp = 100;
      s.visualTimeMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.breachFlashMs = 260;
      s.breachFlashPeakScale = 1;

      for (const badTotal of [Number.NaN, 0] as const) {
        s.breachFlashTotalMs = badTotal;
        s.renderWorld(1);
        s.renderHud();
        expect(s.fxGfx.nanCount + s.hudGfx.nanCount, `totalMs=${badTotal}: 0 NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount + s.hudGfx.outOfRangeAlphaCount, `totalMs=${badTotal}: alpha in [0,1]`).toBe(0);
        expect(
          s.fxGfx.fillRects.filter((r) => r.color === 0xef4444 && r.alpha === 0).length,
          `totalMs=${badTotal}: 0 alpha===0 red wash`,
        ).toBe(0);
        const redWash = s.fxGfx.fillRects.find((r) => r.color === 0xef4444 && r.h === 24);
        expect(redWash, `totalMs=${badTotal}: active red wash finite`).toBeDefined();
        expect(redWash!.alpha).toBeCloseTo(0.45, 6);

        const breachRects = collectBreachFrameRects(s.hudGfx.fillRects);
        expect(breachRects.length, `totalMs=${badTotal}: 8 finite breach rects`).toBe(8);
        expect(breachRects.every((r) => r.alpha > 0 && Number.isFinite(r.alpha))).toBe(true);

        const origHud = s.hudGfx;
        const c2dHud = makeCanvas2DGraphics(scene);
        s.hudGfx = c2dHud as unknown as MockGraphicsInst;
        s.renderHud();
        expect(c2dHud.nanCount, `totalMs=${badTotal} Canvas2D: 0 NaN`).toBe(0);
        expect(c2dHud.outOfRangeAlphaCount, `totalMs=${badTotal} Canvas2D: alpha in [0,1]`).toBe(0);
        expect(
          c2dHud.drawOps.filter((op) => op.kind === 'strokeRect' && op.alpha === 0).length,
          `totalMs=${badTotal} Canvas2D: 0 alpha===0 strokeRect`,
        ).toBe(0);
        s.hudGfx = origHud;
      }
    });

    it('fails closed whole-block when breachFlashPeakScale = NaN, 0, or -0.5 (zero alpha===0 red wash in renderWorld, zero 0xf87171/0xfca5a5 HUD frame, low-HP corners stay at LOW_HP_CORNER_INSET_PX)', () => {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.hp = 10;
      s.sim.maxHp = 100;
      s.visualTimeMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.breachFlashMs = 260;
      s.breachFlashTotalMs = 260;

      for (const badPeak of [Number.NaN, 0, -0.5] as const) {
        s.breachFlashPeakScale = badPeak;
        s.renderWorld(1);
        s.renderHud();
        expect(s.fxGfx.nanCount + s.hudGfx.nanCount, `peakScale=${badPeak}: 0 NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount + s.hudGfx.outOfRangeAlphaCount, `peakScale=${badPeak}: alpha in [0,1]`).toBe(0);
        expect(
          s.fxGfx.fillRects.filter((r) => r.color === 0xef4444).length,
          `peakScale=${badPeak}: 0 red wash fillRect (incl. 0 alpha===0)`,
        ).toBe(0);
        expect(
          s.fxGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `peakScale=${badPeak}: 0 orphan fx fillStyle`,
        ).toBe(0);

        const breachRects = collectBreachFrameRects(s.hudGfx.fillRects);
        expect(
          breachRects.length,
          `peakScale=${badPeak}: 0 0xf87171 outer / 0 orphaned 0xfca5a5 inner HUD breach rects`,
        ).toBe(0);
        const lowHpRects = collectLowHpRects(s.hudGfx.fillRects);
        expect(lowHpRects.length, `peakScale=${badPeak}: low-HP corners remain active`).toBe(24);
        expect(
          Math.min(...lowHpRects.map((r) => r.x)),
          `peakScale=${badPeak}: low-HP corners keep default LOW_HP_CORNER_INSET_PX (not pushed to 10px)`,
        ).toBeCloseTo(LOW_HP_CORNER_INSET_PX, 6);
        expect(Math.max(...lowHpRects.map((r) => r.x + r.w))).toBeCloseTo(WORLD_WIDTH - LOW_HP_CORNER_INSET_PX, 6);

        // Canvas2D parity
        const origHud = s.hudGfx;
        const c2dHud = makeCanvas2DGraphics(scene);
        s.hudGfx = c2dHud as unknown as MockGraphicsInst;
        s.renderHud();
        expect(c2dHud.nanCount, `peakScale=${badPeak} Canvas2D: 0 NaN`).toBe(0);
        expect(c2dHud.outOfRangeAlphaCount, `peakScale=${badPeak} Canvas2D: alpha in [0,1]`).toBe(0);
        expect(
          c2dHud.drawOps.filter((op) => op.kind === 'strokeRect' && (op.color === 0xf87171 || op.color === 0xfca5a5)).length,
          `peakScale=${badPeak} Canvas2D: 0 breach strokeRects`,
        ).toBe(0);
        const c2dLowHp = collectLowHpRects(c2dHud.fillRects);
        expect(Math.min(...c2dLowHp.map((r) => r.x))).toBeCloseTo(LOW_HP_CORNER_INSET_PX, 6);
        s.hudGfx = origHud;
      }
    });

    it('renders drawLowHpCornerBrackets strictly BEFORE breachFlash frame (darkAfterBright === 0) with zero pixel overlap and clean horizontal clearance across 0%..100% flash & reducedMotion', () => {
      const { s } = mountCleanScene();
      const peakMs = (0.25 / LOW_HP_WARNING_PULSE_HZ) * 1000;
      s.sim.phase = 'combat';
      s.sim.hp = 10;
      s.sim.maxHp = 100;
      s.visualTimeMs = peakMs;
      s.breachFlashMs = 260;
      s.breachFlashTotalMs = 260;
      s.breachFlashPeakScale = 1;

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly a11y: AccessibilitySettings & { reducedMotion?: boolean };
        readonly expectedLowHpRects: number;
      }> = [
        {
          label: 'Flash-ON 100% (outerW=6, innerRim=8)',
          a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
          expectedLowHpRects: 24,
        },
        {
          label: 'Flash-ON 50%',
          a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5, reducedMotion: false },
          expectedLowHpRects: 24,
        },
        {
          label: 'Flash-OFF 0%',
          a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false },
          expectedLowHpRects: 16,
        },
        {
          label: 'reducedMotion=true + Flash=100%',
          a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
          expectedLowHpRects: 16,
        },
      ];

      for (const tc of cases) {
        s.accessibility = tc.a11y;
        s.hudGfx.clear();
        s.renderHud();
        expect(s.hudGfx.strokePathCalls, `${tc.label}: 0 strokePath`).toBe(0);
        expect(s.hudGfx.nanCount, `${tc.label}: 0 NaN`).toBe(0);

        const lowHpRects = collectLowHpRects(s.hudGfx.fillRects);
        const breachRects = collectBreachFrameRects(s.hudGfx.fillRects);
        expect(lowHpRects.length, `${tc.label}: low-HP rect count`).toBe(tc.expectedLowHpRects);
        expect(breachRects.length, `${tc.label}: 8 breach perimeter rects (4 outer + 4 inner)`).toBe(8);

        // 1. Strict draw order: ALL low-HP rects (including Pass-1 dark backings) strictly BEFORE ALL breachFlash rects
        const lastLowHpOrder = Math.max(...lowHpRects.map((r) => r.order));
        const firstBreachOrder = Math.min(...breachRects.map((r) => r.order));
        expect(
          lastLowHpOrder,
          `${tc.label}: drawLowHpCornerBrackets must complete strictly BEFORE breachFlash perimeter`,
        ).toBeLessThan(firstBreachOrder);

        // Combined perimeter ops have darkAfterBright === 0
        const combined = [...lowHpRects, ...breachRects].sort((a, b) => a.order - b.order);
        expect(
          countDarkAfterBright(combined, new Set([LOW_HP_BACKING_COLOR])),
          `${tc.label}: combined (lowHp + breachFlash) darkAfterBright === 0`,
        ).toBe(0);

        // 2. Spatial separation: ZERO overlap between ANY low-HP rect and ANY breachFlash rect, and clear of all protected HUD zones
        for (const lr of lowHpRects) {
          for (const br of breachRects) {
            expect(
              rectsStrictlyOverlap(lr, br),
              `${tc.label}: low-HP rect (${lr.x},${lr.y},${lr.w},${lr.h}) must NOT overlap breach rect (${br.x},${br.y},${br.w},${br.h})`,
            ).toBe(false);
          }
          for (const zone of PROTECTED_HUD_ZONES) {
            expect(
              rectsStrictlyOverlap(lr, zone.rect),
              `${tc.label}: low-HP rect (${lr.x},${lr.y},${lr.w},${lr.h}) must clear ${zone.label}`,
            ).toBe(false);
          }
        }
      }

      // Direct drawLowHpCornerBrackets guard check for non-finite sideInsetPx
      const st = resolveLowHpWarningState(
        { hp: 15, maxHp: 100, phase: 'combat', visualTimeMs: peakMs },
        { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
      );
      s.hudGfx.clear();
      expect(drawLowHpCornerBrackets(s.hudGfx, WORLD_WIDTH, WORLD_HEIGHT, st, 72, 142, Number.NaN)).toBe(false);
      expect(s.hudGfx.fillRects.length).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);
      expect(LOW_HP_CORNER_INSET_PX).toBe(6);
    });
  });

  describe('[Item 2 · R103-P1-4] AshtideScene multi-burnZone pool-wide 2-Pass', () => {
    it('renders all overlapping sim.burnZones via cross-zone backing -> foreground 2-Pass (darkAfterBright === 0, 0 orphan fillStyle, 0 strokePath, RM time-invariance)', () => {
      const { s } = mountCleanScene();
      const overlappingZones: BurnZone[] = [
        { id: 1, x: 244, y: 360, radius: 60, dps: 22, remainingTicks: 140, maxTicks: 156 },
        { id: 2, x: 288, y: 376, radius: 60, dps: 22, remainingTicks: 112, maxTicks: 156 },
        { id: 3, x: 266, y: 334, radius: 52, dps: 22, remainingTicks: 84, maxTicks: 156 },
      ];

      for (const reducedMotion of [false, true] as const) {
        for (const tier of [
          { label: '0%', flashEnabled: false, flashIntensity: 0 },
          { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
          { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
        ] as const) {
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            reducedMotion,
          };
          s.visualTimeMs = 420;
          s.sim.burnZones = [];
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.renderWorld(1);
          const baseWorldTris = [...s.worldGfx.triangles];

          s.sim.burnZones = overlappingZones;
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.renderWorld(1);

          expect(s.worldGfx.strokePathCalls, `rm=${reducedMotion} ${tier.label}: 0 strokePath`).toBe(0);
          expect(s.worldGfx.nanCount, `rm=${reducedMotion} ${tier.label}: 0 NaN`).toBe(0);

          const burnTris = diffAddedTris(baseWorldTris, s.worldGfx.triangles);
          expect(burnTris.length, `rm=${reducedMotion} ${tier.label}: isolated 600 burnZone tris`).toBe(600);

          const burnDark = burnTris.filter((t) => BURN_DARK_HEXES.has(t.color));
          const burnBright = burnTris.filter((t) => !BURN_DARK_HEXES.has(t.color));
          expect(burnDark.length, `rm=${reducedMotion} ${tier.label}: 88 * 3 dark backing tris`).toBe(264);
          expect(burnBright.length, `rm=${reducedMotion} ${tier.label}: 112 * 3 bright fg tris`).toBe(336);
          expect(
            countDarkAfterBright(burnTris, BURN_DARK_HEXES),
            `rm=${reducedMotion} ${tier.label}: cross-zone burnZones darkAfterBright === 0`,
          ).toBe(0);
          expect(Math.max(...burnDark.map((t) => t.order))).toBeLessThan(
            Math.min(...burnBright.map((t) => t.order)),
          );

          // Zero orphan fillStyle in worldGfx
          const orphanStyles = s.worldGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0);
          expect(orphanStyles.length, `rm=${reducedMotion} ${tier.label}: 0 orphan fillStyle`).toBe(0);
        }
      }

      // Partially clipped edge burn zones (left & right highway curbs) also maintain darkAfterBright === 0 & 0 orphan fillStyle
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.sim.burnZones = [];
      s.worldGfx.clear();
      s.renderWorld(1);
      const edgeBaseTris = [...s.worldGfx.triangles];
      s.sim.burnZones = [
        { id: 11, x: ROAD_LEFT + 8, y: 360, radius: 64, dps: 22, remainingTicks: 120, maxTicks: 156 },
        { id: 12, x: ROAD_LEFT + 34, y: 372, radius: 64, dps: 22, remainingTicks: 100, maxTicks: 156 },
        { id: 13, x: ROAD_RIGHT - 10, y: 365, radius: 64, dps: 22, remainingTicks: 90, maxTicks: 156 },
      ];
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.worldGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length).toBe(0);
      const edgeBurnTris = diffAddedTris(edgeBaseTris, s.worldGfx.triangles);
      expect(edgeBurnTris.length).toBeGreaterThan(0);
      expect(countDarkAfterBright(edgeBurnTris, BURN_DARK_HEXES)).toBe(0);
    });
  });

  describe('[Item 3 · R104-P2-2] drawTurret() Boss heat_flare turret arc strict 2-Pass', () => {
    it('emits ALL dark turret-arc channels/floors/vent-backings strictly BEFORE ALL bright rims/fills/vent-arcs/ticks (darkAfterBright === 0, 0 duplicate backing fillStyle, WebGL + Canvas2D) while keeping #63K R2 Plan A & idle 96-tri contract intact', () => {
      const { scene, s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.tide = 15;
      s.sim.ashers = [makeHeatFlareBoss()];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 6;
      s.sim.turret.heat = 86;
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      s.visualTimeMs = 150;

      // Enable redline governor as well to test worst-case overlapping dark/bright gauge arc layers
      if (s.sim.expansionMods) {
        s.sim.expansionMods.hasRedlineGovernor = true;
        s.sim.expansionMods.redlineGovForcedOverheatRatio = 0.9;
      }

      for (const tier of [
        { label: 'Flash-OFF 0%', flashEnabled: false, flashIntensity: 0, reducedMotion: false },
        { label: 'Flash-ON 100%', flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
        { label: 'reducedMotion=true', flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
      ] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...tier };
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);

        expect(s.worldGfx.strokePathCalls, `${tier.label}: 0 WebGL strokePath`).toBe(0);
        expect(s.fxGfx.strokePathCalls, `${tier.label}: 0 fxGfx strokePath`).toBe(0);
        expect(s.worldGfx.nanCount + s.fxGfx.nanCount, `${tier.label}: 0 NaN`).toBe(0);

        // Slice all worldGfx draw ops emitted for the turret gauge arc (everything BEFORE the 0x374151 swivel base)
        const swivelIdx = s.worldGfx.drawOps.findIndex((op) => op.color === 0x374151);
        expect(swivelIdx, `${tier.label}: swivel base present`).toBeGreaterThan(0);
        const arcOps = s.worldGfx.drawOps.slice(0, swivelIdx);

        const ventBackOps = arcOps.filter(
          (op) => op.color === BOSS_BACKING_HEX && Math.abs(op.alpha - 0.92) < 1e-4,
        );
        const ventCyanOps = arcOps.filter((op) => isCoolCyan(op.color));
        expect(ventBackOps.length, `${tier.label}: heat_flare vent dark backing tris emitted`).toBeGreaterThanOrEqual(16);
        expect(ventCyanOps.length, `${tier.label}: heat_flare cool-cyan vent tris emitted`).toBeGreaterThanOrEqual(16);

        // Strict 2-Pass across the ENTIRE turret gauge arc: darkAfterBright === 0!
        expect(
          countDarkAfterBright(arcOps, TURRET_ARC_DARK_HEXES),
          `${tier.label}: turret gauge arc (incl. heat_flare vent backing + redline + governor) darkAfterBright === 0`,
        ).toBe(0);
        expect(Math.max(...ventBackOps.map((o) => o.order))).toBeLessThan(
          Math.min(...ventCyanOps.map((o) => o.order)),
        );

        // Zero consecutive duplicate fillStyle(0x0d1015, 0.92) calls for vent arc + tick backing
        const ventBackingStyles = s.worldGfx.fillStyleCalls.filter(
          (c) => c.color === BOSS_BACKING_HEX && Math.abs(c.alpha - 0.92) < 1e-4,
        );
        expect(ventBackingStyles.length, `${tier.label}: single batched Pass-1 fillStyle for vent backing`).toBe(1);

        // Canvas2D parity
        const c2dWorld = makeCanvas2DGraphics(scene);
        const c2dFx = makeCanvas2DGraphics(scene);
        s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
        expect(c2dWorld.nanCount + c2dFx.nanCount, `${tier.label} Canvas2D: 0 NaN`).toBe(0);
        const c2dSwivelIdx = c2dWorld.drawOps.findIndex((op) => op.color === 0x374151);
        expect(c2dSwivelIdx).toBeGreaterThan(0);
        const c2dArcOps = c2dWorld.drawOps.slice(0, c2dSwivelIdx);
        expect(
          countDarkAfterBright(c2dArcOps, TURRET_ARC_DARK_HEXES),
          `${tier.label} Canvas2D: turret gauge arc darkAfterBright === 0`,
        ).toBe(0);
      }

      // Non-vent-ready heat_flare amber surge + crimson cap tick also maintains turret gauge arc darkAfterBright === 0
      s.sim.turret.fireCooldown = 0.2;
      s.sim.turret.recoil = 0.4;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      const surgeSwivelIdx = s.worldGfx.drawOps.findIndex((op) => op.color === 0x374151);
      expect(surgeSwivelIdx).toBeGreaterThan(0);
      const surgeArcOps = s.worldGfx.drawOps.slice(0, surgeSwivelIdx);
      expect(countDarkAfterBright(surgeArcOps, TURRET_ARC_DARK_HEXES)).toBe(0);
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.recoil = 0;

      // Preserve #63K R2 Plan A 2-Pass on fxGfx even with concurrent heat_flare + muzzleFlash + #49 aegisDischarge
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.muzzleFlash = {
        x: TURRET_X,
        y: TURRET_Y - 34,
        angle: -Math.PI / 2,
        remainingMs: 52,
        totalMs: 52,
        inRedline: true,
        bright: true,
      };
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = true;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      const aegisBackOps = s.fxGfx.drawOps.filter(
        (op) => op.color === BOSS_BACKING_HEX && Math.abs(op.alpha - 0.88) < 1e-4,
      );
      expect(aegisBackOps.length).toBe(96);
      const firstAegisOrder = Math.min(...aegisBackOps.map((o) => o.order));
      expect(
        countDarkAfterBright(
          s.fxGfx.drawOps.filter((o) => o.order < firstAegisOrder),
          new Set([0x0d1015, 0x11151d]),
        ),
      ).toBe(0);
      expect(
        countDarkAfterBright(
          s.fxGfx.drawOps.filter((o) => o.order >= firstAegisOrder),
          new Set([0x0d1015, 0x11151d]),
        ),
      ).toBe(0);

      // Preserve isolated cool/idle turret 96-tri #49 contract on worldGfx
      s.sim.ashers = [];
      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.throttleTier = 0;
      s.muzzleFlash.remainingMs = 0;
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = true;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.triangles.filter((t) => t.color === BOSS_BACKING_HEX).length).toBe(96);
      expect(s.fxGfx.triangles.length).toBe(96);
    });
  });

  describe('[Item 4 · R105-P2-2] chainSweeps 6-slot pool-wide 2-Pass', () => {
    it('paints ALL 6 active slots Pass-1 dark clouds & 0x0d1015 fracture backings strictly BEFORE ALL Pass-2 bright fracture arcs & white-gold cores (darkAfterBright === 0, 0 strokePath, 0 orphan fillStyle, WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      expect(s.chainSweeps.length).toBeGreaterThanOrEqual(6);

      const populateSixOverlappingSlots = (): void => {
        for (let i = 0; i < 6; i += 1) {
          const sw = s.chainSweeps[i]!;
          sw.active = true;
          sw.tier = i % 2 === 0 ? 'collapse' : 'sweep';
          sw.bright = i !== 2 && i !== 5;
          sw.x = 245 + i * 10;
          sw.y = 380 + (i % 3) * 14;
          sw.spanRadius = 46 + i * 4;
          sw.ringAlpha = 0.92;
          sw.pointCount = 3;
          sw.xs[0] = sw.x - 36;
          sw.ys[0] = sw.y - 12;
          sw.xs[1] = sw.x;
          sw.ys[1] = sw.y + 8;
          sw.xs[2] = sw.x + 36;
          sw.ys[2] = sw.y - 10;
          sw.elapsedMs = i * 20;
          sw.lifeMs = 260;
          sw.spawnSeq = i + 1;
        }
      };

      for (const tier of [
        { label: '0%', flashEnabled: false, flashIntensity: 0 },
        { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
        { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
      ] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          reducedMotion: false,
        };

        // WebGL baseline (0 active chainSweeps)
        for (const sw of s.chainSweeps) sw.active = false;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        const baseFxTris = [...s.fxGfx.triangles];

        populateSixOverlappingSlots();
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls, `${tier.label} WebGL: 0 strokePath`).toBe(0);
        expect(s.fxGfx.nanCount, `${tier.label} WebGL: 0 NaN`).toBe(0);
        expect(
          s.fxGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${tier.label} WebGL: 0 orphan fillStyle`,
        ).toBe(0);

        const sweepTris = diffAddedTris(baseFxTris, s.fxGfx.triangles);
        const darkClouds = sweepTris.filter((t) => t.color === 0x1f242d);
        const darkBackings = sweepTris.filter((t) => t.color === BOSS_BACKING_HEX);
        const brightOuter = sweepTris.filter(
          (t) => !CHAIN_SWEEP_DARK_HEXES.has(t.color) && t.color !== 0xfef3c7,
        );
        const brightInner = sweepTris.filter((t) => t.color === 0xfef3c7);

        expect(darkClouds.length, `${tier.label}: all 6 cloud disks emitted`).toBe(6 * 10);
        expect(darkBackings.length, `${tier.label}: 4 bright slots * 2 segs * 2 tris = 16 dark backings`).toBe(16);
        expect(brightOuter.length, `${tier.label}: 4*4 + 2*2 = 20 bright outer tris`).toBe(20);
        if (tier.flashEnabled) {
          expect(brightInner.length, `${tier.label}: 4 bright slots * 4 inner core tris = 16`).toBe(16);
        } else {
          expect(brightInner.length, `${tier.label}: 0 inner core tris when Flash-OFF`).toBe(0);
        }

        // Strict pool-wide 2-Pass order across all 6 slots:
        // Pass 1a (clouds) < Pass 1b (0x0d1015 backings) < Pass 2a (bright outer) < Pass 2b (0xfef3c7 inner)
        expect(
          countDarkAfterBright(sweepTris, CHAIN_SWEEP_DARK_HEXES),
          `${tier.label} WebGL: 6-slot chainSweeps darkAfterBright === 0`,
        ).toBe(0);
        expect(Math.max(...darkClouds.map((t) => t.order))).toBeLessThan(
          Math.min(...darkBackings.map((t) => t.order)),
        );
        expect(Math.max(...darkBackings.map((t) => t.order))).toBeLessThan(
          Math.min(...brightOuter.map((t) => t.order)),
        );
        if (brightInner.length > 0) {
          expect(Math.max(...brightOuter.map((t) => t.order))).toBeLessThan(
            Math.min(...brightInner.map((t) => t.order)),
          );
        }

        // Canvas2D parity: ALL dark clouds & dark backing strokes strictly before ALL bright strokes
        const origFx = s.fxGfx;
        const c2dFx = makeCanvas2DGraphics(scene);
        s.fxGfx = c2dFx as unknown as MockGraphicsInst;
        for (const sw of s.chainSweeps) sw.active = false;
        s.worldGfx.clear();
        s.renderWorld(1);
        const baseC2dOps = [...c2dFx.drawOps];

        populateSixOverlappingSlots();
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(c2dFx.nanCount, `${tier.label} Canvas2D: 0 NaN`).toBe(0);
        const sweepC2dOps = diffAddedOps(baseC2dOps, c2dFx.drawOps);
        const c2dDarkOps = sweepC2dOps.filter((op) => CHAIN_SWEEP_DARK_HEXES.has(op.color));
        const c2dBrightOps = sweepC2dOps.filter((op) => !CHAIN_SWEEP_DARK_HEXES.has(op.color));
        expect(c2dDarkOps.length, `${tier.label} Canvas2D: dark ops emitted`).toBeGreaterThanOrEqual(10);
        expect(c2dBrightOps.length, `${tier.label} Canvas2D: bright ops emitted`).toBeGreaterThanOrEqual(6);
        expect(
          countDarkAfterBright(sweepC2dOps, CHAIN_SWEEP_DARK_HEXES),
          `${tier.label} Canvas2D: 6-slot chainSweeps darkAfterBright === 0`,
        ).toBe(0);
        s.fxGfx = origFx;
      }

      // Off-highway clipped chainSweep emits zero orphan fillStyle
      for (const sw of s.chainSweeps) sw.active = false;
      const clippedSw = s.chainSweeps[0]!;
      clippedSw.active = true;
      clippedSw.tier = 'collapse';
      clippedSw.bright = true;
      clippedSw.x = ROAD_LEFT - 200;
      clippedSw.y = 360;
      clippedSw.spanRadius = 30;
      clippedSw.pointCount = 2;
      clippedSw.xs[0] = ROAD_LEFT - 220;
      clippedSw.ys[0] = 350;
      clippedSw.xs[1] = ROAD_LEFT - 180;
      clippedSw.ys[1] = 370;
      clippedSw.elapsedMs = 10;
      clippedSw.lifeMs = 240;
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length).toBe(0);
    });

    it('gates chainSweeps to exact Flash-OFF steel-blue parity under accessibility.reducedMotion, prefersReducedMotion, and non-finite/negative flashIntensity (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      const populateSixSlots = (): void => {
        for (let i = 0; i < 6; i += 1) {
          const sw = s.chainSweeps[i]!;
          sw.active = true;
          sw.tier = i % 2 === 0 ? 'collapse' : 'sweep';
          sw.bright = i !== 2 && i !== 5;
          sw.x = 245 + i * 10;
          sw.y = 380 + (i % 3) * 14;
          sw.spanRadius = 46 + i * 4;
          sw.ringAlpha = 0.92;
          sw.pointCount = 3;
          sw.xs[0] = sw.x - 36;
          sw.ys[0] = sw.y - 12;
          sw.xs[1] = sw.x;
          sw.ys[1] = sw.y + 8;
          sw.xs[2] = sw.x + 36;
          sw.ys[2] = sw.y - 10;
          sw.elapsedMs = i * 20;
          sw.lifeMs = 260;
          sw.spawnSeq = i + 1;
        }
      };

      const serializeOps = (ops: readonly RecordedDrawOp[]): string =>
        ops.map((o) => `${o.kind}:${o.color}:${o.alpha.toFixed(6)}:${o.lineWidth ?? ''}`).join('|');

      // Capture WebGL & Canvas2D Flash-OFF baselines
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
      for (const sw of s.chainSweeps) sw.active = false;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const baseOffTris = [...s.fxGfx.triangles];

      populateSixSlots();
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const offFxSnap = serializeGraphics(s.fxGfx);
      const offSweepTris = diffAddedTris(baseOffTris, s.fxGfx.triangles);
      const offOuterTris = offSweepTris.filter((t) => !CHAIN_SWEEP_DARK_HEXES.has(t.color));
      expect(offOuterTris.length).toBe(20);
      expect(offOuterTris.every((t) => t.color === 0xb6c5d6)).toBe(true);
      expect(offSweepTris.some((t) => t.color === 0xfbbf24 || t.color === 0xfef3c7)).toBe(false);

      const origFx = s.fxGfx;
      const c2dOff = makeCanvas2DGraphics(scene);
      s.fxGfx = c2dOff as unknown as MockGraphicsInst;
      s.worldGfx.clear();
      s.renderWorld(1);
      const offC2dSnap = serializeOps(c2dOff.drawOps);
      s.fxGfx = origFx;

      // Positive control: Flash-ON 100% with reducedMotion=false emits 0xfbbf24 outer arcs & 16 0xfef3c7 bright inner cores
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const onSweepTris = diffAddedTris(baseOffTris, s.fxGfx.triangles);
      expect(onSweepTris.filter((t) => t.color === 0xfbbf24).length).toBe(16);
      expect(onSweepTris.filter((t) => t.color === 0xfef3c7).length).toBe(16);

      const failClosedModes: ReadonlyArray<{ readonly label: string; readonly apply: () => void }> = [
        {
          label: 'accessibility.reducedMotion=true + flash=100%',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
          },
        },
        {
          label: 'prefersReducedMotion=true + flash=100%',
          apply: () => {
            s.prefersReducedMotion = true;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=NaN',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=+Infinity',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.POSITIVE_INFINITY, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=-Infinity',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NEGATIVE_INFINITY, reducedMotion: false };
          },
        },
        {
          label: 'flashIntensity=-0.5',
          apply: () => {
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -0.5, reducedMotion: false };
          },
        },
      ];

      for (const mode of failClosedModes) {
        mode.apply();
        // WebGL check
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `${mode.label} WebGL: 0 NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `${mode.label} WebGL: alpha in [0,1]`).toBe(0);
        expect(s.fxGfx.strokePathCalls, `${mode.label} WebGL: 0 strokePath`).toBe(0);
        expect(
          s.fxGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${mode.label} WebGL: 0 orphan fillStyle`,
        ).toBe(0);
        const modeSweepTris = diffAddedTris(baseOffTris, s.fxGfx.triangles);
        const modeOuterTris = modeSweepTris.filter((t) => !CHAIN_SWEEP_DARK_HEXES.has(t.color));
        expect(modeOuterTris.length, `${mode.label} WebGL: 20 steady outer tris`).toBe(20);
        expect(
          modeOuterTris.every((t) => t.color === 0xb6c5d6),
          `${mode.label} WebGL: all outer arcs steady steel blue 0xb6c5d6`,
        ).toBe(true);
        expect(
          modeSweepTris.filter((t) => t.color === 0xfbbf24 || t.color === 0xfef3c7).length,
          `${mode.label} WebGL: 0 amber / white-gold flash tris`,
        ).toBe(0);
        expect(countDarkAfterBright(modeSweepTris, CHAIN_SWEEP_DARK_HEXES), `${mode.label} WebGL: darkAfterBright === 0`).toBe(0);
        expect(serializeGraphics(s.fxGfx), `${mode.label} WebGL: exact Flash-OFF parity`).toBe(offFxSnap);

        // Canvas2D parity
        const c2dMode = makeCanvas2DGraphics(scene);
        s.fxGfx = c2dMode as unknown as MockGraphicsInst;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(c2dMode.nanCount, `${mode.label} Canvas2D: 0 NaN`).toBe(0);
        expect(c2dMode.outOfRangeAlphaCount, `${mode.label} Canvas2D: alpha in [0,1]`).toBe(0);
        expect(
          c2dMode.drawOps.filter((op) => op.color === 0xfbbf24 || op.color === 0xfef3c7).length,
          `${mode.label} Canvas2D: 0 amber / white-gold flash ops`,
        ).toBe(0);
        expect(serializeOps(c2dMode.drawOps), `${mode.label} Canvas2D: exact Flash-OFF parity`).toBe(offC2dSnap);
        s.fxGfx = origFx;
      }
    });

    it('eliminates Pass-1a corner AABB false-positive orphan fillStyle on both WebGL and Canvas2D', () => {
      const { scene, s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };

      // Top-left corner AABB false positive:
      // highway corner = (ROAD_LEFT=50, TOP_ENGAGE_Y=74); sweep at (26, 50), spanRadius = 66.67, elapsedMs = 0 -> cloudR = 30.0015
      // AABB [ -4.0015, 56.0015 ] x [ 19.9985, 80.0015 ] overlaps (50, 74), yet center-to-corner distance = 33.941 > 30.0015!
      const cloudR = 66.67 * 0.45;
      expect(26 + cloudR).toBeGreaterThan(ROAD_LEFT);
      expect(50 + cloudR).toBeGreaterThan(TOP_ENGAGE_Y);
      expect(Math.hypot(ROAD_LEFT - 26, TOP_ENGAGE_Y - 50)).toBeGreaterThan(cloudR);

      const cornerCases: ReadonlyArray<{ readonly label: string; readonly x: number; readonly y: number }> = [
        { label: 'top-left corner (26, 50)', x: 26, y: 50 },
        { label: 'bottom-right corner (514, 844)', x: ROAD_RIGHT + 24, y: DEFENSE_LINE_Y + 24 },
      ];

      for (const cc of cornerCases) {
        for (const sw of s.chainSweeps) sw.active = false;
        const slot = s.chainSweeps[0]!;
        slot.active = true;
        slot.tier = 'collapse';
        slot.bright = true;
        slot.x = cc.x;
        slot.y = cc.y;
        slot.spanRadius = 66.67;
        slot.ringAlpha = 0.92;
        slot.pointCount = 0;
        slot.elapsedMs = 0;
        slot.lifeMs = 260;

        // WebGL check
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `${cc.label} WebGL: 0 NaN`).toBe(0);
        expect(
          s.fxGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${cc.label} WebGL: 0 orphan fillStyle`,
        ).toBe(0);
        expect(
          s.fxGfx.triangles.filter((t) => t.color === 0x1f242d).length,
          `${cc.label} WebGL: 0 leaked cloud tris`,
        ).toBe(0);

        // Canvas2D check
        const origFx = s.fxGfx;
        const c2dFx = makeCanvas2DGraphics(scene);
        s.fxGfx = c2dFx as unknown as MockGraphicsInst;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(c2dFx.nanCount, `${cc.label} Canvas2D: 0 NaN`).toBe(0);
        expect(
          c2dFx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${cc.label} Canvas2D: 0 orphan fillStyle`,
        ).toBe(0);
        expect(
          c2dFx.drawOps.filter((op) => op.color === 0x1f242d).length,
          `${cc.label} Canvas2D: 0 leaked cloud fillPaths`,
        ).toBe(0);
        s.fxGfx = origFx;
      }
    });

    it('guards fade === 0 (elapsedMs === lifeMs) and non-finite elapsedMs / lifeMs / coords / ringAlpha / polyline points with zero NaN and zero alpha===0 strokes on both WebGL and Canvas2D', () => {
      const { scene, s } = mountCleanScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };

      // Capture clean empty baselines for WebGL & Canvas2D
      for (const sw of s.chainSweeps) sw.active = false;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const baseWebglTris = [...s.fxGfx.triangles];

      const origFx = s.fxGfx;
      const baseC2dFx = makeCanvas2DGraphics(scene);
      s.fxGfx = baseC2dFx as unknown as MockGraphicsInst;
      s.worldGfx.clear();
      s.renderWorld(1);
      const baseC2dOps = [...baseC2dFx.drawOps];
      s.fxGfx = origFx;

      const resetValidSlot0 = (): ChainSweepSlot => {
        for (const sw of s.chainSweeps) sw.active = false;
        const sw = s.chainSweeps[0]!;
        sw.active = true;
        sw.tier = 'collapse';
        sw.bright = true;
        sw.x = 270;
        sw.y = 380;
        sw.spanRadius = 50;
        sw.ringAlpha = 0.92;
        sw.pointCount = 3;
        sw.xs[0] = 230;
        sw.ys[0] = 368;
        sw.xs[1] = 270;
        sw.ys[1] = 388;
        sw.xs[2] = 310;
        sw.ys[2] = 370;
        sw.elapsedMs = 40;
        sw.lifeMs = 260;
        return sw;
      };

      const fullySkippedCases: ReadonlyArray<{ readonly label: string; readonly mutate: (sw: ChainSweepSlot) => void }> = [
        { label: 'elapsedMs === lifeMs (fade = 0)', mutate: (sw) => { sw.elapsedMs = sw.lifeMs; } },
        { label: 'elapsedMs > lifeMs (fade = 0)', mutate: (sw) => { sw.elapsedMs = sw.lifeMs + 50; } },
        { label: 'elapsedMs = NaN', mutate: (sw) => { sw.elapsedMs = Number.NaN; } },
        { label: 'lifeMs = NaN', mutate: (sw) => { sw.lifeMs = Number.NaN; } },
        { label: 'lifeMs = 0', mutate: (sw) => { sw.lifeMs = 0; } },
        { label: 'lifeMs = -10', mutate: (sw) => { sw.lifeMs = -10; } },
        { label: 'x = NaN', mutate: (sw) => { sw.x = Number.NaN; } },
        { label: 'y = NaN', mutate: (sw) => { sw.y = Number.NaN; } },
        { label: 'spanRadius = NaN', mutate: (sw) => { sw.spanRadius = Number.NaN; } },
      ];

      for (const tc of fullySkippedCases) {
        const sw = resetValidSlot0();
        tc.mutate(sw);

        // WebGL
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `${tc.label} WebGL: 0 NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `${tc.label} WebGL: alpha in [0,1]`).toBe(0);
        expect(
          s.fxGfx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${tc.label} WebGL: 0 orphan fillStyle`,
        ).toBe(0);
        expect(diffAddedTris(baseWebglTris, s.fxGfx.triangles).length, `${tc.label} WebGL: 0 added tris`).toBe(0);

        // Canvas2D
        const c2dFx = makeCanvas2DGraphics(scene);
        s.fxGfx = c2dFx as unknown as MockGraphicsInst;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(c2dFx.nanCount, `${tc.label} Canvas2D: 0 NaN`).toBe(0);
        expect(c2dFx.outOfRangeAlphaCount, `${tc.label} Canvas2D: alpha in [0,1]`).toBe(0);
        expect(
          c2dFx.drawOps.filter((op) => op.kind === 'strokePath' && op.alpha === 0).length,
          `${tc.label} Canvas2D: 0 alpha===0 strokePath`,
        ).toBe(0);
        expect(
          c2dFx.fillStyleCalls.filter((c) => c.drawCountAfter === 0).length,
          `${tc.label} Canvas2D: 0 orphan fillStyle`,
        ).toBe(0);
        expect(diffAddedOps(baseC2dOps, c2dFx.drawOps).length, `${tc.label} Canvas2D: 0 added ops`).toBe(0);
        s.fxGfx = origFx;
      }

      // ringAlpha = NaN / Infinity / >1 sanitized cleanly without NaN or out-of-range alpha (WebGL + Canvas2D)
      for (const badRingAlpha of [Number.NaN, Number.POSITIVE_INFINITY, 2.5] as const) {
        const sw = resetValidSlot0();
        sw.ringAlpha = badRingAlpha;

        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `ringAlpha=${badRingAlpha} WebGL: 0 NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `ringAlpha=${badRingAlpha} WebGL: alpha in [0,1]`).toBe(0);
        const addedTris = diffAddedTris(baseWebglTris, s.fxGfx.triangles);
        expect(addedTris.filter((t) => t.color === 0xfbbf24).length, `ringAlpha=${badRingAlpha} WebGL: outer arcs emitted`).toBe(4);
        expect(countDarkAfterBright(addedTris, CHAIN_SWEEP_DARK_HEXES)).toBe(0);

        const c2dFx = makeCanvas2DGraphics(scene);
        s.fxGfx = c2dFx as unknown as MockGraphicsInst;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(c2dFx.nanCount, `ringAlpha=${badRingAlpha} Canvas2D: 0 NaN`).toBe(0);
        expect(c2dFx.outOfRangeAlphaCount, `ringAlpha=${badRingAlpha} Canvas2D: alpha in [0,1]`).toBe(0);
        const addedOps = diffAddedOps(baseC2dOps, c2dFx.drawOps);
        expect(addedOps.filter((op) => op.kind === 'strokePath' && op.alpha === 0).length).toBe(0);
        expect(addedOps.filter((op) => op.kind === 'strokePath' && op.color === 0xfbbf24).length).toBe(1);
        expect(countDarkAfterBright(addedOps, CHAIN_SWEEP_DARK_HEXES)).toBe(0);
        s.fxGfx = origFx;
      }

      // Non-finite polyline vertex (xs[1] = NaN / ys[2] = +Infinity): arc passes skipped identically on WebGL + Canvas2D with 0 NaN & 0 alpha===0 strokes
      for (const vertexCase of [
        { label: 'xs[1] = NaN', mutate: (sw: ChainSweepSlot) => { sw.xs[1] = Number.NaN; } },
        { label: 'ys[2] = +Infinity', mutate: (sw: ChainSweepSlot) => { sw.ys[2] = Number.POSITIVE_INFINITY; } },
      ] as const) {
        const sw = resetValidSlot0();
        vertexCase.mutate(sw);

        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `${vertexCase.label} WebGL: 0 NaN`).toBe(0);
        expect(s.fxGfx.outOfRangeAlphaCount, `${vertexCase.label} WebGL: alpha in [0,1]`).toBe(0);
        const wAdded = diffAddedTris(baseWebglTris, s.fxGfx.triangles);
        // Cloud disk (valid x/y/spanRadius) may emit, but ALL fracture arc passes (0x0d1015 backing, outer, 0xfef3c7 inner) skip identically
        expect(wAdded.filter((t) => t.color !== 0x1f242d).length, `${vertexCase.label} WebGL: 0 fracture arc tris`).toBe(0);

        const c2dFx = makeCanvas2DGraphics(scene);
        s.fxGfx = c2dFx as unknown as MockGraphicsInst;
        s.worldGfx.clear();
        s.renderWorld(1);
        expect(c2dFx.nanCount, `${vertexCase.label} Canvas2D: 0 NaN`).toBe(0);
        expect(c2dFx.outOfRangeAlphaCount, `${vertexCase.label} Canvas2D: alpha in [0,1]`).toBe(0);
        const cAdded = diffAddedOps(baseC2dOps, c2dFx.drawOps);
        expect(cAdded.filter((op) => op.kind === 'strokePath').length, `${vertexCase.label} Canvas2D: 0 fracture strokePath ops`).toBe(0);
        expect(cAdded.filter((op) => op.kind === 'strokePath' && op.alpha === 0).length).toBe(0);
        s.fxGfx = origFx;
      }
    });
  });

  describe('[Static Hygiene] Zero-GC, zero forbidden terms & zero suppressors in touched code', () => {
    it('keeps lowHpWarning.ts clean and enforces pool-level 2-Pass burnZone wiring in AshtideScene.ts', () => {
      const lowHpSrc = readFileSync(resolve(process.cwd(), 'src/render/lowHpWarning.ts'), 'utf8');
      expect(lowHpSrc).not.toMatch(/\bany\b/);
      expect(lowHpSrc).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
      expect(lowHpSrc).not.toMatch(/\bMath\s*\.\s*random\b/);
      expect(lowHpSrc).not.toMatch(/\bconsole\s*\.\s*log\b/);

      const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
      const burnIdx = sceneSrc.indexOf('const burnZones = this.sim.burnZones;');
      expect(burnIdx).toBeGreaterThan(-1);
      const burnSlice = sceneSrc.slice(burnIdx, burnIdx + 900);
      expect(burnSlice).toContain("'backing'");
      expect(burnSlice).toContain("'foreground'");
      expect(burnSlice).not.toMatch(/\bnew\s+[A-Z]/);
    });
  });
});
