import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';
import type { BossPresentationState } from '../src/render/bossPresentation.ts';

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

interface RecordedStrokeOp {
  readonly order: number;
  readonly kind: 'path' | 'rect';
  readonly lineWidth: number;
  readonly color: number;
  readonly alpha: number;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly points?: ReadonlyArray<readonly [number, number]>;
}

const DARK_BACKING_COLORS = new Set<number>([0x0d1015, 0x11151d]);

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

function measureRingRadialWidth(
  tris: readonly RecordedTri[],
  cx: number,
  cy: number,
): number {
  let minR = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    const r0 = Math.hypot(t.x0 - cx, t.y0 - cy);
    const r1 = Math.hypot(t.x1 - cx, t.y1 - cy);
    const r2 = Math.hypot(t.x2 - cx, t.y2 - cy);
    minR = Math.min(minR, r0, r1, r2);
    maxR = Math.max(maxR, r0, r1, r2);
  }
  return maxR - minR;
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
    public readonly strokeOps: RecordedStrokeOp[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public arcCalls = 0;
    public nanCount = 0;
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathPoints: Array<readonly [number, number]> = [];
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
      this.strokeOps.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.arcCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      this.pathPoints = [];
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
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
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
      this.strokeOps.push({
        order: this.orderCounter++,
        kind: 'rect',
        lineWidth: this.currentLineWidth,
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        x,
        y,
        w,
        h,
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
      this.arcCalls += 1;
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
      this.pathPoints = [];
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPoints.push([x, y]);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPoints.push([x, y]);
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
      this.strokeOps.push({
        order: this.orderCounter++,
        kind: 'path',
        lineWidth: this.currentLineWidth,
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        points: [...this.pathPoints],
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
      this.triangles.push({
        order: this.orderCounter++,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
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
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  breachFlashMs: number;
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
  worldGfx: MockGraphicsInst;
  fxGfx: MockGraphicsInst;
  hudGfx: MockGraphicsInst;
  bossPresentation: {
    getState: () => BossPresentationState;
  };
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
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.breachFlashMs = 0;
  s.redlineEnterFlashMs = 9999;
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.prefersReducedMotion = false;
  s.resetExpansionFxPools();
  return { scene, s };
}

function makeCanvas2DGraphics(scene: AshtideScene): MockCanvas2DGraphicsInst {
  const textures = (scene as unknown as { textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0] }).textures;
  return new MockCanvas2DGraphics(textures);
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

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// Overheat sine wave timestamps near sin(t * 0.0115) = +1 (136ms) vs -1 (410ms)
const T_OVERHEAT_PEAK = 136;
const T_OVERHEAT_TROUGH = 410;

describe('R98 AshtideScene Turret & Overheat Pure-Quality Closure (R98-P1-2, R98-P1-3, R98-P2-1)', () => {
  it('[R98-P1-2 · 1A] redline flanking brackets smoothly ramp 0%..100% (WebGL & Canvas2D) with 0 float/8-bit inversions, |ΔL(0%->1%)| < 0.015, WCAG >= 3.0:1, and lock to 0xd99226 under reducedMotion', () => {
    const { scene, s } = mountCleanScene();
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.redlineMinRatio = 0.7;
    s.sim.turret.redlineMaxRatio = 0.9;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.visualTimeMs = 143;

    const webglSamples: Array<{ readonly color: number; readonly alpha: number }> = [];
    const canvasSamples: Array<{ readonly color: number; readonly alpha: number }> = [];

    for (let pct = 0; pct <= 100; pct += 1) {
      s.prefersReducedMotion = false;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: pct > 0,
        flashIntensity: pct / 100,
        reducedMotion: false,
      };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);

      // Outer redline bracket sits at arcRadius + 3.6 = 37.6px (r in [36.4, 38.8])
      const outerBracketTri = s.worldGfx.triangles.find((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const r = Math.hypot(cx - TURRET_X, cy - TURRET_Y);
        return r >= 36.4 && r <= 38.8 && cy < TURRET_Y && t.alpha >= 0.8 && t.alpha <= 0.9;
      });
      expect(outerBracketTri, `WebGL redline outer bracket drawn at pct=${pct}`).toBeDefined();
      webglSamples.push({ color: outerBracketTri!.color, alpha: outerBracketTri!.alpha });

      // Canvas2D fallback path
      const c2dWorld = makeCanvas2DGraphics(scene);
      const c2dFx = makeCanvas2DGraphics(scene);
      s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
      expect(c2dWorld.nanCount).toBe(0);
      const c2dBracket = c2dWorld.strokeOps.find(
        (op) => op.kind === 'path' && Math.abs(op.lineWidth - 6.5) < 1e-4,
      );
      expect(c2dBracket, `Canvas2D redline bracket drawn at pct=${pct}`).toBeDefined();
      canvasSamples.push({ color: c2dBracket!.color, alpha: c2dBracket!.alpha });
    }

    // Exact 0% and 100% endpoints
    expect(webglSamples[0]!.color).toBe(0xd99226);
    expect(webglSamples[0]!.alpha).toBeCloseTo(0.82, 6);
    expect(webglSamples[100]!.color).toBe(0xfbbf24);
    expect(webglSamples[100]!.alpha).toBeCloseTo(0.88, 6);
    expect(canvasSamples[0]!.color).toBe(0xd99226);
    expect(canvasSamples[0]!.alpha).toBeCloseTo(0.78, 6);
    expect(canvasSamples[100]!.color).toBe(0xfbbf24);
    expect(canvasSamples[100]!.alpha).toBeCloseTo(0.82, 6);

    const surfaces = [0x0d1015, 0x181c23, 0x1c212b, 0x25282f, 0x2f343e] as const;
    for (const [label, samples] of [
      ['WebGL redline bracket', webglSamples],
      ['Canvas2D redline bracket', canvasSamples],
    ] as const) {
      for (const bgHex of surfaces) {
        const bg = unpackHex(bgHex);
        const bgL = rgbLum(bg);
        let prevF = -1;
        let prev8 = -1;
        let invF = 0;
        let inv8 = 0;
        for (let pct = 0; pct <= 100; pct += 1) {
          const cur = samples[pct]!;
          const lf = rgbLum(blendFloat(unpackHex(cur.color), cur.alpha, bg));
          const l8 = rgbLum(blend8Bit(unpackHex(cur.color), cur.alpha, bg));
          expect(contrastRatio(lf, bgL), `${label} float CR >= 3.0 over #${bgHex.toString(16)} @${pct}%`).toBeGreaterThanOrEqual(3.0);
          expect(contrastRatio(l8, bgL), `${label} 8-bit CR >= 3.0 over #${bgHex.toString(16)} @${pct}%`).toBeGreaterThanOrEqual(3.0);
          if (pct === 1) {
            expect(Math.abs(lf - prevF), `${label} 0%->1% float |ΔL| < 0.015 over #${bgHex.toString(16)}`).toBeLessThan(0.015);
            expect(Math.abs(l8 - prev8), `${label} 0%->1% 8-bit |ΔL| < 0.015 over #${bgHex.toString(16)}`).toBeLessThan(0.015);
          }
          if (pct > 0) {
            if (lf < prevF - 1e-12) invF += 1;
            if (l8 < prev8 - 1e-12) inv8 += 1;
          }
          prevF = lf;
          prev8 = l8;
        }
        expect(invF, `${label} 0 float inversions over #${bgHex.toString(16)}`).toBe(0);
        expect(inv8, `${label} 0 8-bit inversions over #${bgHex.toString(16)}`).toBe(0);
      }
    }

    // reducedMotion locks both WebGL & Canvas2D brackets strictly to calm steady 0xd99226
    for (const [osRm, a11yRm] of [
      [true, false],
      [false, true],
    ] as const) {
      s.prefersReducedMotion = osRm;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: a11yRm,
      };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      const rmTri = s.worldGfx.triangles.find((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const r = Math.hypot(cx - TURRET_X, cy - TURRET_Y);
        return r >= 36.4 && r <= 38.8 && cy < TURRET_Y && t.alpha >= 0.8 && t.alpha <= 0.9;
      });
      expect(rmTri?.color).toBe(0xd99226);
      expect(rmTri?.alpha).toBeCloseTo(0.82, 6);

      const c2dWorld = makeCanvas2DGraphics(scene);
      const c2dFx = makeCanvas2DGraphics(scene);
      s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
      const c2dRm = c2dWorld.strokeOps.find(
        (op) => op.kind === 'path' && Math.abs(op.lineWidth - 6.5) < 1e-4,
      );
      expect(c2dRm?.color).toBe(0xd99226);
      expect(c2dRm?.alpha).toBeCloseTo(0.78, 6);
    }
  });

  it('[R98-P1-2 · 1B] turret overheat outer ring & halo disk ramp smoothly 0%..100% with 0 inversions, |ΔL(0%->1%)| < 0.01, strict 8-bit L(0%) < L(1%), WCAG >= 3.0:1, and 0Hz RM steady visibility', () => {
    const { s } = mountCleanScene();
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;

    const darkSurfaces = [0x181c23, 0x1c212b, 0x25282f, 0x2f343e] as const;

    for (const [phaseLabel, tMs, expected100Alpha] of [
      ['trough', T_OVERHEAT_TROUGH, 0.865],
      ['peak', T_OVERHEAT_PEAK, 0.95],
    ] as const) {
      s.visualTimeMs = tMs;
      const samples: Array<{
        readonly color: number;
        readonly alpha: number;
        readonly ringW: number;
        readonly backW: number;
        readonly haloAlpha: number;
      }> = [];

      for (let pct = 0; pct <= 100; pct += 1) {
        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          reducedMotion: false,
        };
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);

        const fgRingTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          const r = Math.hypot(cx - TURRET_X, cy - TURRET_Y);
          return r >= 36 && r <= 47;
        });
        expect(fgRingTris.length, `overheat ring tris (${phaseLabel} pct=${pct})`).toBe(40);
        const backRingTris = s.worldGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          const r = Math.hypot(cx - TURRET_X, cy - TURRET_Y);
          return t.color === 0x0d1015 && r >= 36 && r <= 47;
        });
        expect(backRingTris.length, `overheat back ring tris (${phaseLabel} pct=${pct})`).toBe(40);
        const haloTris = s.worldGfx.triangles.filter((t) => t.color === 0xef4444);

        samples.push({
          color: fgRingTris[0]!.color,
          alpha: fgRingTris[0]!.alpha,
          ringW: measureRingRadialWidth(fgRingTris, TURRET_X, TURRET_Y),
          backW: measureRingRadialWidth(backRingTris, TURRET_X, TURRET_Y),
          haloAlpha: haloTris.length > 0 ? haloTris[0]!.alpha : 0,
        });
      }

      // Exact endpoints & continuous 0% -> 1% width/halo scaling
      expect(samples[0]!.color).toBe(0xf47070);
      expect(samples[0]!.alpha).toBeCloseTo(0.74, 6);
      expect(samples[0]!.ringW).toBeCloseTo(2.2, 1);
      expect(samples[0]!.backW).toBeCloseTo(4.2, 1);
      expect(samples[0]!.haloAlpha).toBe(0);

      expect(samples[1]!.ringW - samples[0]!.ringW, `${phaseLabel} ringW 0%->1% smooth`).toBeLessThan(0.02);
      expect(samples[1]!.backW - samples[0]!.backW, `${phaseLabel} backW 0%->1% smooth`).toBeLessThan(0.02);
      expect(samples[1]!.haloAlpha, `${phaseLabel} halo disk 0%->1% smooth`).toBeGreaterThan(0);
      expect(samples[1]!.haloAlpha, `${phaseLabel} halo disk 0%->1% < 0.005`).toBeLessThan(0.005);

      expect(samples[100]!.color).toBe(0xf87171);
      expect(samples[100]!.alpha).toBeCloseTo(expected100Alpha, 3);
      expect(samples[100]!.ringW).toBeCloseTo(2.5, 1);
      expect(samples[100]!.backW).toBeCloseTo(4.5, 1);

      for (const bgHex of darkSurfaces) {
        const bg = unpackHex(bgHex);
        const bgL = rgbLum(bg);
        let prevF = -1;
        let prev8 = -1;
        let invF = 0;
        let inv8 = 0;
        for (let pct = 0; pct <= 100; pct += 1) {
          const cur = samples[pct]!;
          const lf = rgbLum(blendFloat(unpackHex(cur.color), cur.alpha, bg));
          const l8 = rgbLum(blend8Bit(unpackHex(cur.color), cur.alpha, bg));
          expect(contrastRatio(l8, bgL), `${phaseLabel} CR >= 3.0 over #${bgHex.toString(16)} @${pct}%`).toBeGreaterThanOrEqual(3.0);
          if (pct === 1) {
            expect(Math.abs(lf - prevF), `${phaseLabel} 0%->1% float |ΔL| < 0.01`).toBeLessThan(0.01);
            expect(Math.abs(l8 - prev8), `${phaseLabel} 0%->1% 8-bit |ΔL| < 0.01`).toBeLessThan(0.01);
            // Matches visual-polish-r26 R28-4 strict 8-bit L(0%) < L(1%)
            expect(l8, `${phaseLabel} 8-bit L(0%) < L(1%) over #${bgHex.toString(16)}`).toBeGreaterThan(prev8);
          }
          if (pct > 0) {
            if (lf < prevF - 1e-12) invF += 1;
            if (l8 < prev8 - 1e-12) inv8 += 1;
          }
          prevF = lf;
          prev8 = l8;
        }
        expect(invF, `${phaseLabel} 0 float inversions over #${bgHex.toString(16)}`).toBe(0);
        expect(inv8, `${phaseLabel} 0 8-bit inversions over #${bgHex.toString(16)}`).toBe(0);
      }
    }

    // RM=true, flash=1.0: 0Hz frozen & steady overheat halo + ring visible (audit-r92 compatible)
    s.prefersReducedMotion = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.visualTimeMs = T_OVERHEAT_PEAK;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const rmPeakWorld = serializeGraphics(s.worldGfx);
    const rmPeakFx = serializeGraphics(s.fxGfx);
    expect(s.worldGfx.triangles.filter((t) => t.color === 0xef4444).length).toBeGreaterThan(0);

    s.visualTimeMs = T_OVERHEAT_TROUGH;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    expect(serializeGraphics(s.worldGfx)).toBe(rmPeakWorld);
    expect(serializeGraphics(s.fxGfx)).toBe(rmPeakFx);

    // NaN flashIntensity produces 0 NaN primitives
    s.prefersReducedMotion = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN };
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    expect(s.worldGfx.nanCount).toBe(0);
    expect(s.fxGfx.nanCount).toBe(0);
  });

  it('[R98-P1-2 · 1C/1D] redline-entry ring width/alpha/RM, danger outer ring RM/monotonicity, and barrel hot aura (0xd95326->0xff4d1f) eliminate binary cliffs & RM leaks', () => {
    const { s } = mountCleanScene();

    // 1C. Redline-entry ring: smooth width (2.6->3.2) & backing width (4.6->5.2), 101-step 0 inversions, RM locks to 0xd99226 @ 0.70 & suppresses worldGfx radial disk
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.78;
    s.redlineEnterFlashMs = 40;
    s.visualTimeMs = 143;

    const enterSamples: Array<{
      readonly color: number;
      readonly alpha: number;
      readonly ringW: number;
      readonly backW: number;
    }> = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: pct / 100 };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      const backTris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
      const fgTris = s.fxGfx.triangles.filter(
        (t) => (t.color === 0xfde047 || t.color === 0xd99226) && t.alpha >= 0.45,
      );
      expect(backTris.length, `redline-enter back tris @${pct}%`).toBe(36);
      expect(fgTris.length, `redline-enter fg tris @${pct}%`).toBe(36);
      enterSamples.push({
        color: fgTris[0]!.color,
        alpha: fgTris[0]!.alpha,
        ringW: measureRingRadialWidth(fgTris, TURRET_X, TURRET_Y),
        backW: measureRingRadialWidth(backTris, TURRET_X, TURRET_Y),
      });
    }
    expect(enterSamples[0]!.ringW).toBeCloseTo(2.6, 1);
    expect(enterSamples[0]!.backW).toBeCloseTo(4.6, 1);
    expect(enterSamples[1]!.ringW - enterSamples[0]!.ringW, 'enter ringW 0%->1% smooth').toBeLessThan(0.03);
    expect(enterSamples[1]!.backW - enterSamples[0]!.backW, 'enter backW 0%->1% smooth').toBeLessThan(0.03);
    expect(enterSamples[100]!.ringW).toBeCloseTo(3.2, 1);
    expect(enterSamples[100]!.backW).toBeCloseTo(5.2, 1);

    for (const bgHex of [0x0d1015, 0x181c23, 0x1c212b, 0x25282f, 0x2f343e] as const) {
      const bg = unpackHex(bgHex);
      const bgL = rgbLum(bg);
      let prevF = -1;
      let prev8 = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const cur = enterSamples[pct]!;
        const lf = rgbLum(blendFloat(unpackHex(cur.color), cur.alpha, bg));
        const l8 = rgbLum(blend8Bit(unpackHex(cur.color), cur.alpha, bg));
        expect(contrastRatio(l8, bgL), `redline-enter CR >= 3.0 over #${bgHex.toString(16)} @${pct}%`).toBeGreaterThanOrEqual(3.0);
        if (pct > 0) {
          expect(lf, `redline-enter float monotonic #${bgHex.toString(16)} @${pct}%`).toBeGreaterThanOrEqual(prevF - 1e-12);
          expect(l8, `redline-enter 8-bit monotonic #${bgHex.toString(16)} @${pct}%`).toBeGreaterThanOrEqual(prev8 - 1e-12);
        }
        prevF = lf;
        prev8 = l8;
      }
    }

    // RM=true locks redline-entry ring to calm steady 0xd99226 @ 0.70 (2.6px / 4.6px) & omits worldGfx radial disk
    s.prefersReducedMotion = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const rmEnterFg = s.fxGfx.triangles.filter(
      (t) => (t.color === 0xfde047 || t.color === 0xd99226) && t.alpha >= 0.45,
    );
    expect(rmEnterFg.length).toBe(36);
    expect(rmEnterFg[0]!.color).toBe(0xd99226);
    expect(rmEnterFg[0]!.alpha).toBeCloseTo(0.7, 6);
    expect(measureRingRadialWidth(rmEnterFg, TURRET_X, TURRET_Y)).toBeCloseTo(2.6, 1);
    expect(s.worldGfx.triangles.some((t) => t.color === 0xff7c48 && t.alpha < 0.45)).toBe(false);

    // 1D-1. Danger (>=90%) urgent outer ring: RM=true locks to calm steady 0xf47070 @ 0.74 + 101-step smooth
    s.redlineEnterFlashMs = 9999;
    s.sim.turret.inRedlineZone = false;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
    s.visualTimeMs = 98;

    s.prefersReducedMotion = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const rmUrgent = s.fxGfx.triangles.filter((t) => {
      const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
      return r > 35;
    });
    expect(rmUrgent.length).toBe(36);
    expect(rmUrgent[0]!.color, 'danger urgent ring under RM locks to calm steady 0xf47070').toBe(0xf47070);
    expect(rmUrgent[0]!.alpha).toBeCloseTo(0.74, 6);

    const urgentSamples: Array<{ readonly color: number; readonly alpha: number }> = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: pct / 100 };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      const uTris = s.fxGfx.triangles.filter((t) => {
        const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
        return r > 35;
      });
      expect(uTris.length).toBe(36);
      urgentSamples.push({ color: uTris[0]!.color, alpha: uTris[0]!.alpha });
    }
    expect(urgentSamples[0]!.color).toBe(0xf47070);
    expect(urgentSamples[100]!.color).toBe(0xf87171);
    for (const bgHex of [0x181c23, 0x1c212b, 0x25282f, 0x2f343e] as const) {
      const bg = unpackHex(bgHex);
      const bgL = rgbLum(bg);
      let prevF = -1;
      let prev8 = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const cur = urgentSamples[pct]!;
        const lf = rgbLum(blendFloat(unpackHex(cur.color), cur.alpha, bg));
        const l8 = rgbLum(blend8Bit(unpackHex(cur.color), cur.alpha, bg));
        expect(contrastRatio(l8, bgL)).toBeGreaterThanOrEqual(3.0);
        if (pct === 1) {
          expect(Math.abs(lf - prevF)).toBeLessThan(0.015);
          expect(Math.abs(l8 - prev8)).toBeLessThan(0.015);
        }
        if (pct > 0) {
          expect(lf).toBeGreaterThanOrEqual(prevF - 1e-12);
          expect(l8).toBeGreaterThanOrEqual(prev8 - 1e-12);
        }
        prevF = lf;
        prev8 = l8;
      }
    }

    // 1D-2. Barrel hot aura (0xd95326 -> 0xff4d1f): smooth 101-step monotonic color + RM locks to 0xd95326
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.visualTimeMs = 143;

    const findBarrelHotAuraTri = (): RecordedTri | undefined =>
      s.worldGfx.triangles.find(
        (t) =>
          t.alpha >= 0.18 &&
          t.alpha <= 0.55 &&
          Math.min(t.y0, t.y1, t.y2) < TURRET_Y - 20 &&
          Math.max(Math.abs(t.x0 - TURRET_X), Math.abs(t.x1 - TURRET_X), Math.abs(t.x2 - TURRET_X)) <= 14 &&
          ((t.color >>> 16) & 0xff) >= 0xd9 &&
          ((t.color >>> 8) & 0xff) <= 0x55,
      );

    const auraBackgrounds = [0x0d1015, 0x181c23, 0x1c212b, 0x25282f, 0x2f343e] as const;
    const thermalRegimes = [
      { label: 'redline-peak', heatRatio: 0.8, overheated: false, tMs: 143 },
      { label: 'redline-trough', heatRatio: 0.8, overheated: false, tMs: 429 },
      { label: 'danger-trough', heatRatio: 0.95, overheated: false, tMs: 294 },
      { label: 'overheated', heatRatio: 1.0, overheated: true, tMs: 143 },
    ] as const;

    for (const regime of thermalRegimes) {
      s.sim.turret.overheated = regime.overheated;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * regime.heatRatio;
      s.sim.turret.inRedlineZone = !regime.overheated && regime.heatRatio < 0.9;
      s.visualTimeMs = regime.tMs;

      const auraSamples: Array<{ readonly color: number; readonly alpha: number }> = [];
      for (let pct = 0; pct <= 100; pct += 1) {
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: pct / 100 };
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        expect(s.worldGfx.nanCount, `${regime.label} nanCount @${pct}%`).toBe(0);
        const tri = findBarrelHotAuraTri();
        expect(tri, `barrelHotAura drawn (${regime.label}) @${pct}%`).toBeDefined();
        auraSamples.push({ color: tri!.color, alpha: tri!.alpha });
      }
      expect(auraSamples[0]!.color, `${regime.label} 0%`).toBe(0xd95326);
      expect(auraSamples[100]!.color, `${regime.label} 100%`).toBe(0xff4d1f);
      // Eliminates the old +0.0559 raw luminance cliff at 0% -> 1%
      expect(Math.abs(hexLum(auraSamples[1]!.color) - hexLum(auraSamples[0]!.color))).toBeLessThan(0.01);

      let prevRaw = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const rl = hexLum(auraSamples[pct]!.color);
        if (pct > 0) {
          expect(rl, `barrelHotAura (${regime.label}) raw lum monotonic @${pct}%`).toBeGreaterThanOrEqual(
            prevRaw - 1e-12,
          );
        }
        prevRaw = rl;
      }
      for (const bgHex of auraBackgrounds) {
        const bg = unpackHex(bgHex);
        let prevF = -1;
        let prev8 = -1;
        for (let pct = 0; pct <= 100; pct += 1) {
          const cur = auraSamples[pct]!;
          const rgb = unpackHex(cur.color);
          const lf = rgbLum(blendFloat(rgb, cur.alpha, bg));
          const l8 = rgbLum(blend8Bit(rgb, cur.alpha, bg));
          if (pct === 1) expect(Math.abs(lf - prevF)).toBeLessThan(0.005);
          if (pct > 0) {
            expect(
              lf,
              `barrelHotAura (${regime.label}) float monotonic over #${bgHex.toString(16)} @${pct}%`,
            ).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(
              l8,
              `barrelHotAura (${regime.label}) 8-bit monotonic over #${bgHex.toString(16)} @${pct}%`,
            ).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }
          prevF = lf;
          prev8 = l8;
        }
      }

      // RM=true locks barrel hot aura strictly to 0xd95326
      s.prefersReducedMotion = true;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(findBarrelHotAuraTri()?.color, `${regime.label} RM=true`).toBe(0xd95326);
    }
  });

  it('[R98-P1-3 · P1] full-screen 4-edge overheat alert border ramps width (2.5->5px), color (0xe0665c->0xf87171), alpha (0.70->0.845/0.95) and feather bands smoothly across 0%..100% with 0 inversions, WCAG >= 3.0:1, Canvas2D parity, and 0Hz RM steady visibility', () => {
    const { scene, s } = mountCleanScene();
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;

    const warn = s.bossPresentation.getState().warning as unknown as { warningActive: boolean };
    warn.warningActive = false;

    const hudSurfaces = [0x0d1015, 0x181a1f, 0x181c23] as const;

    for (const [phaseLabel, tMs, expected100Alpha] of [
      ['trough', T_OVERHEAT_TROUGH, 0.845],
      ['peak', T_OVERHEAT_PEAK, 0.95],
    ] as const) {
      s.visualTimeMs = tMs;
      const samples: Array<{
        readonly frameW: number;
        readonly color: number;
        readonly alpha: number;
        readonly vignetteCount: number;
        readonly outerAlpha: number;
        readonly softAlpha: number;
      }> = [];

      for (let pct = 0; pct <= 100; pct += 1) {
        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
          reducedMotion: false,
        };
        s.hudGfx.clear();
        s.renderHud();
        expect(s.hudGfx.strokePathCalls).toBe(0);
        expect(s.hudGfx.nanCount).toBe(0);

        // Top full-width border trim strip sits at x=0, y=0, w=WORLD_WIDTH, h in [2.5, 5.0]
        const topFrame = s.hudGfx.fillRects.find(
          (r) => r.x === 0 && r.y === 0 && r.w === WORLD_WIDTH && r.h >= 2.0 && r.h <= 6.0 && r.color !== 0x0d1015,
        );
        expect(topFrame, `overheat top frame rect (${phaseLabel} pct=${pct})`).toBeDefined();

        const outerBand = s.hudGfx.fillRects.find(
          (r) => r.x === 0 && r.y === 0 && r.w === WORLD_WIDTH && r.h === 18 && r.color === 0xef4444,
        );
        const softBand = s.hudGfx.fillRects.find(
          (r) => r.x === 18 && r.y === 18 && r.w === WORLD_WIDTH - 36 && r.h === 10 && r.color === 0xef4444,
        );
        const vignetteRects = s.hudGfx.fillRects.filter(
          (r) => r.color === 0xef4444 && (r.h === 18 || r.w === 18 || r.h === 10 || r.w === 10),
        );

        samples.push({
          frameW: topFrame!.h,
          color: topFrame!.color,
          alpha: topFrame!.alpha,
          vignetteCount: vignetteRects.length,
          outerAlpha: outerBand?.alpha ?? 0,
          softAlpha: softBand?.alpha ?? 0,
        });
      }

      // Exact endpoints & continuous 0% -> 1% width (eliminates 2.5px -> 5.0px instant doubling!)
      expect(samples[0]!.frameW).toBeCloseTo(2.5, 5);
      expect(samples[0]!.color).toBe(0xe0665c);
      expect(samples[0]!.alpha).toBeCloseTo(0.7, 6);
      expect(samples[0]!.vignetteCount).toBe(0);

      expect(samples[1]!.frameW).toBeCloseTo(2.525, 4);
      expect(samples[1]!.vignetteCount).toBe(8);
      expect(samples[1]!.outerAlpha).toBeGreaterThan(0);
      expect(samples[1]!.outerAlpha).toBeLessThan(0.005);
      expect(samples[1]!.softAlpha).toBeGreaterThan(0);
      expect(samples[1]!.softAlpha).toBeLessThan(0.003);

      expect(samples[100]!.frameW).toBeCloseTo(5.0, 5);
      expect(samples[100]!.color).toBe(0xf87171);
      expect(samples[100]!.alpha).toBeCloseTo(expected100Alpha, 3);
      expect(samples[100]!.vignetteCount).toBe(8);

      for (const bgHex of hudSurfaces) {
        const bg = unpackHex(bgHex);
        const bgL = rgbLum(bg);
        let prevF = -1;
        let prev8 = -1;
        let invF = 0;
        let inv8 = 0;
        for (let pct = 0; pct <= 100; pct += 1) {
          const cur = samples[pct]!;
          const lf = rgbLum(blendFloat(unpackHex(cur.color), cur.alpha, bg));
          const l8 = rgbLum(blend8Bit(unpackHex(cur.color), cur.alpha, bg));
          expect(contrastRatio(l8, bgL), `HUD overheat border CR >= 3.0 over #${bgHex.toString(16)} (${phaseLabel} @${pct}%)`).toBeGreaterThanOrEqual(3.0);
          if (pct === 1) {
            expect(Math.abs(lf - prevF), `HUD overheat border 0%->1% float |ΔL| < 0.005`).toBeLessThan(0.005);
            expect(Math.abs(l8 - prev8), `HUD overheat border 0%->1% 8-bit |ΔL| < 0.005`).toBeLessThan(0.005);
          }
          if (pct > 0) {
            if (lf < prevF - 1e-12) invF += 1;
            if (l8 < prev8 - 1e-12) inv8 += 1;
          }
          prevF = lf;
          prev8 = l8;
        }
        expect(invF, `HUD overheat border 0 float inversions over #${bgHex.toString(16)} (${phaseLabel})`).toBe(0);
        expect(inv8, `HUD overheat border 0 8-bit inversions over #${bgHex.toString(16)} (${phaseLabel})`).toBe(0);
      }
    }

    // Canvas2D fallback parity: strokeRect width ramps 2.5 -> 2.525 -> 5.0
    const origHud = s.hudGfx;
    const c2dHud = makeCanvas2DGraphics(scene);
    s.hudGfx = c2dHud as unknown as MockGraphicsInst;
    for (const [pct, expectedW] of [
      [0, 2.5],
      [1, 2.525],
      [100, 5.0],
    ] as const) {
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: pct / 100 };
      c2dHud.clear();
      s.renderHud();
      expect(c2dHud.nanCount).toBe(0);
      const frameStroke = c2dHud.strokeOps.find(
        (op) => op.kind === 'rect' && (op.w ?? 0) > WORLD_WIDTH - 10 && (op.h ?? 0) > WORLD_HEIGHT - 10,
      );
      expect(frameStroke, `Canvas2D overheat border stroke @${pct}%`).toBeDefined();
      expect(frameStroke!.lineWidth).toBeCloseTo(expectedW, 4);
    }
    s.hudGfx = origHud;

    // Boss warning perimeter arbitration suppresses the 8 vignette bands while preserving 4-edge frame
    warn.warningActive = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.hudGfx.clear();
    s.renderHud();
    expect(
      s.hudGfx.fillRects.filter(
        (r) => r.color === 0xef4444 && (r.h === 18 || r.w === 18 || r.h === 10 || r.w === 10),
      ).length,
    ).toBe(0);
    expect(
      s.hudGfx.fillRects.some((r) => r.x === 0 && r.y === 0 && r.w === WORLD_WIDTH && r.h === 5 && r.color === 0xf87171),
    ).toBe(true);
    warn.warningActive = false;

    // RM=true, flash=1.0: 0Hz frozen & retains >= 8 calm steady 0xf87171/0xef4444 border rects (audit-r92 compatible)
    s.prefersReducedMotion = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.visualTimeMs = T_OVERHEAT_PEAK;
    s.hudGfx.clear();
    s.renderHud();
    const rmPeakSnap = serializeGraphics(s.hudGfx);
    const rmBorderRects = s.hudGfx.fillRects.filter((r) => r.color === 0xf87171 || r.color === 0xef4444);
    expect(rmBorderRects.length).toBeGreaterThanOrEqual(8);

    s.visualTimeMs = T_OVERHEAT_TROUGH;
    s.hudGfx.clear();
    s.renderHud();
    expect(serializeGraphics(s.hudGfx)).toBe(rmPeakSnap);

    // NaN & out-of-bounds flashIntensity clamping safety
    s.prefersReducedMotion = false;
    for (const badFi of [Number.NaN, -0.5, 2.5] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: badFi };
      s.hudGfx.clear();
      s.renderHud();
      expect(s.hudGfx.nanCount, `HUD nanCount === 0 for flashIntensity=${badFi}`).toBe(0);
    }
  });

  it('[R98-P2-1 · P2] drawTurret() enforces strict 2-Pass dark-before-bright ordering on fxGfx (darkAfterBright === 0) across WebGL & Canvas2D for overlapping redline/overdrive/danger/overheat rings', () => {
    const { scene, s } = mountCleanScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.prefersReducedMotion = false;
    s.visualTimeMs = 143;

    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly setup: () => void;
      readonly expectWebglDarkOnFx: boolean;
      readonly expectWebglDeferredOnWorld: boolean;
    }> = [
      {
        label: 'redline + overdrive T3 + redlineEnter (r=38.4 glow, r=39.5 shimmer, r=37.4 enter backing)',
        setup: () => {
          s.sim.turret.overheated = false;
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.throttleTier = 3;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
          s.redlineEnterFlashMs = 80;
        },
        expectWebglDarkOnFx: true,
        expectWebglDeferredOnWorld: false,
      },
      {
        label: 'danger >=90% + overdrive T3 + redlineEnter (0x11151d collar, 0x0d1015 enter, urgent outer ring)',
        setup: () => {
          s.sim.turret.overheated = false;
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.throttleTier = 3;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
          s.redlineEnterFlashMs = 80;
        },
        expectWebglDarkOnFx: true,
        expectWebglDeferredOnWorld: true,
      },
      {
        label: 'overheated + redlineEnter (overheat ring r=40..43 + redlineEnter 0x0d1015 backing)',
        setup: () => {
          s.sim.turret.overheated = true;
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.throttleTier = 3;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat;
          s.redlineEnterFlashMs = 80;
        },
        expectWebglDarkOnFx: true,
        expectWebglDeferredOnWorld: true,
      },
    ];

    for (const sc of scenarios) {
      sc.setup();

      // 1. WebGL path (fillTriangle)
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);

      const fxDarkTris = s.fxGfx.triangles.filter((t) => DARK_BACKING_COLORS.has(t.color));
      const fxBrightTris = s.fxGfx.triangles.filter((t) => !DARK_BACKING_COLORS.has(t.color));
      expect(fxBrightTris.length, `${sc.label} WebGL bright fx tris > 0`).toBeGreaterThan(0);
      if (sc.expectWebglDarkOnFx) {
        expect(fxDarkTris.length, `${sc.label} WebGL dark fx tris > 0`).toBeGreaterThan(0);
        let seenBright = false;
        let darkAfterBright = 0;
        for (let i = 0; i < s.fxGfx.triangles.length; i += 1) {
          const tri = s.fxGfx.triangles[i]!;
          if (DARK_BACKING_COLORS.has(tri.color)) {
            if (seenBright) darkAfterBright += 1;
          } else {
            seenBright = true;
          }
        }
        expect(darkAfterBright, `${sc.label} WebGL fx darkAfterBright === 0`).toBe(0);
        expect(
          Math.max(...fxDarkTris.map((t) => t.order)),
          `${sc.label} WebGL maxDarkOrder < minBrightOrder`,
        ).toBeLessThan(Math.min(...fxBrightTris.map((t) => t.order)));
      }
      if (sc.expectWebglDeferredOnWorld) {
        const worldDeferredDark = s.worldGfx.triangles.filter((t) => {
          const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - TURRET_X, (t.y0 + t.y1 + t.y2) / 3 - TURRET_Y);
          return t.color === 0x0d1015 && Math.abs(t.alpha - 0.88) < 1e-4 && r > 35;
        });
        const nonDeferredWorld = s.worldGfx.triangles.filter((t) => !worldDeferredDark.includes(t));
        expect(worldDeferredDark.length, `${sc.label} WebGL deferred worldGfx dark backing present`).toBeGreaterThan(0);
        expect(
          Math.min(...worldDeferredDark.map((t) => t.order)),
          `${sc.label} WebGL deferred worldGfx dark backing at very end of worldGfx`,
        ).toBeGreaterThan(Math.max(...nonDeferredWorld.map((t) => t.order)));
      }

      // 2. Canvas2D fallback path (!fillTriangle)
      const c2dWorld = makeCanvas2DGraphics(scene);
      const c2dFx = makeCanvas2DGraphics(scene);
      s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
      expect(c2dWorld.nanCount).toBe(0);
      expect(c2dFx.nanCount).toBe(0);

      const c2dDarkOps = c2dFx.strokeOps.filter((op) => DARK_BACKING_COLORS.has(op.color));
      const c2dBrightOps = c2dFx.strokeOps.filter((op) => !DARK_BACKING_COLORS.has(op.color));
      expect(c2dDarkOps.length, `${sc.label} Canvas2D dark fx ops > 0`).toBeGreaterThan(0);
      expect(c2dBrightOps.length, `${sc.label} Canvas2D bright fx ops > 0`).toBeGreaterThan(0);
      let c2dSeenBright = false;
      let c2dDarkAfterBright = 0;
      for (let i = 0; i < c2dFx.strokeOps.length; i += 1) {
        const op = c2dFx.strokeOps[i]!;
        if (DARK_BACKING_COLORS.has(op.color)) {
          if (c2dSeenBright) c2dDarkAfterBright += 1;
        } else {
          c2dSeenBright = true;
        }
      }
      expect(c2dDarkAfterBright, `${sc.label} Canvas2D fx darkAfterBright === 0`).toBe(0);
      expect(
        Math.max(...c2dDarkOps.map((op) => op.order)),
        `${sc.label} Canvas2D maxDarkOrder < minBrightOrder`,
      ).toBeLessThan(Math.min(...c2dBrightOps.map((op) => op.order)));
    }
  });
});
