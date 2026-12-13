import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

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

interface RecordedPath {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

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

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const inv = 1 - alpha;
  return [
    fg[0] * alpha + bg[0] * inv,
    fg[1] * alpha + bg[1] * inv,
    fg[2] * alpha + bg[2] * inv,
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a8 = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
  const inv = 255 - a8;
  return [
    Math.round((fg[0] * a8 + bg[0] * inv) / 255),
    Math.round((fg[1] * a8 + bg[1] * inv) / 255),
    Math.round((fg[2] * a8 + bg[2] * inv) / 255),
  ];
}

function srgbToLinear(c: number): number {
  const v = Math.max(0, Math.min(1, c / 255));
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function sameOp(a: RecordedOp, b: RecordedOp): boolean {
  return (
    a.kind === b.kind &&
    a.color === b.color &&
    Math.abs(a.alpha - b.alpha) < 1e-9 &&
    Math.abs(a.minX - b.minX) < 1e-9 &&
    Math.abs(a.maxX - b.maxX) < 1e-9 &&
    Math.abs(a.minY - b.minY) < 1e-9 &&
    Math.abs(a.maxY - b.maxY) < 1e-9
  );
}

function serializeOps(ops: readonly RecordedOp[]): string {
  return ops
    .map(
      (op) =>
        `${op.kind}:${op.color.toString(16)}:${op.alpha.toFixed(6)}:${op.minX.toFixed(3)},${op.minY.toFixed(3)},${op.maxX.toFixed(3)},${op.maxY.toFixed(3)}`,
    )
    .join('|');
}

function sameTri(a: RecordedTri, b: RecordedTri): boolean {
  return (
    a.color === b.color &&
    Math.abs(a.alpha - b.alpha) < 1e-9 &&
    Math.abs(a.x0 - b.x0) < 1e-9 &&
    Math.abs(a.y0 - b.y0) < 1e-9 &&
    Math.abs(a.x1 - b.x1) < 1e-9 &&
    Math.abs(a.y1 - b.y1) < 1e-9 &&
    Math.abs(a.x2 - b.x2) < 1e-9 &&
    Math.abs(a.y2 - b.y2) < 1e-9
  );
}

function diffAddedTris(
  baseTris: readonly RecordedTri[],
  fullTris: readonly RecordedTri[],
): readonly RecordedTri[] {
  let prefixLen = 0;
  const maxPrefix = Math.min(baseTris.length, fullTris.length);
  while (prefixLen < maxPrefix && sameTri(baseTris[prefixLen]!, fullTris[prefixLen]!)) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  const maxSuffix = Math.min(baseTris.length - prefixLen, fullTris.length - prefixLen);
  while (
    suffixLen < maxSuffix &&
    sameTri(baseTris[baseTris.length - 1 - suffixLen]!, fullTris[fullTris.length - 1 - suffixLen]!)
  ) {
    suffixLen += 1;
  }
  return fullTris.slice(prefixLen, fullTris.length - suffixLen);
}

function samePath(a: RecordedPath, b: RecordedPath): boolean {
  if (
    a.color !== b.color ||
    Math.abs(a.alpha - b.alpha) >= 1e-9 ||
    a.points.length !== b.points.length
  ) {
    return false;
  }
  for (let i = 0; i < a.points.length; i += 1) {
    const pa = a.points[i]!;
    const pb = b.points[i]!;
    if (Math.abs(pa[0] - pb[0]) >= 1e-9 || Math.abs(pa[1] - pb[1]) >= 1e-9) {
      return false;
    }
  }
  return true;
}

function diffAddedPaths(
  basePaths: readonly RecordedPath[],
  fullPaths: readonly RecordedPath[],
): readonly RecordedPath[] {
  let prefixLen = 0;
  const maxPrefix = Math.min(basePaths.length, fullPaths.length);
  while (prefixLen < maxPrefix && samePath(basePaths[prefixLen]!, fullPaths[prefixLen]!)) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  const maxSuffix = Math.min(basePaths.length - prefixLen, fullPaths.length - prefixLen);
  while (
    suffixLen < maxSuffix &&
    samePath(
      basePaths[basePaths.length - 1 - suffixLen]!,
      fullPaths[fullPaths.length - 1 - suffixLen]!,
    )
  ) {
    suffixLen += 1;
  }
  return fullPaths.slice(prefixLen, fullPaths.length - suffixLen);
}

function diffAddedOps(
  baseOps: readonly RecordedOp[],
  fullOps: readonly RecordedOp[],
): readonly RecordedOp[] {
  let prefixLen = 0;
  const maxPrefix = Math.min(baseOps.length, fullOps.length);
  while (prefixLen < maxPrefix && sameOp(baseOps[prefixLen]!, fullOps[prefixLen]!)) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  const maxSuffix = Math.min(baseOps.length - prefixLen, fullOps.length - prefixLen);
  while (
    suffixLen < maxSuffix &&
    sameOp(baseOps[baseOps.length - 1 - suffixLen]!, fullOps[fullOps.length - 1 - suffixLen]!)
  ) {
    suffixLen += 1;
  }
  return fullOps.slice(prefixLen, fullOps.length - suffixLen);
}

function measureProjectedExtents(
  points: ReadonlyArray<readonly [number, number]>,
  ux: number,
  uy: number,
): { readonly alongSpan: number; readonly perpSpan: number; readonly aspect: number } {
  const px = -uy;
  const py = ux;
  let minU = Number.POSITIVE_INFINITY;
  let maxU = Number.NEGATIVE_INFINITY;
  let minP = Number.POSITIVE_INFINITY;
  let maxP = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    const u = pt[0] * ux + pt[1] * uy;
    const p = pt[0] * px + pt[1] * py;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }
  const alongSpan = maxU - minU;
  const perpSpan = maxP - minP;
  return {
    alongSpan,
    perpSpan,
    aspect: perpSpan > 1e-6 ? alongSpan / perpSpan : 0,
  };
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
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    public readonly ops: RecordedOp[] = [];
    public readonly triangles: RecordedTri[] = [];
    public readonly paths: RecordedPath[] = [];
    public readonly fillRects: RecordedRect[] = [];
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathPts: Array<readonly [number, number]> = [];
    private pathMinX = Number.POSITIVE_INFINITY;
    private pathMaxX = Number.NEGATIVE_INFINITY;
    private pathMinY = Number.POSITIVE_INFINITY;
    private pathMaxY = Number.NEGATIVE_INFINITY;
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

    private resetPath(): void {
      this.pathPts = [];
      this.pathMinX = Number.POSITIVE_INFINITY;
      this.pathMaxX = Number.NEGATIVE_INFINITY;
      this.pathMinY = Number.POSITIVE_INFINITY;
      this.pathMaxY = Number.NEGATIVE_INFINITY;
    }

    private pushPt(x: number, y: number): void {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      if (x < this.pathMinX) this.pathMinX = x;
      if (x > this.pathMaxX) this.pathMaxX = x;
      if (y < this.pathMinY) this.pathMinY = y;
      if (y > this.pathMaxY) this.pathMaxY = y;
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
      this.triangles.length = 0;
      this.paths.length = 0;
      this.fillRects.length = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      this.resetPath();
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      const order = this.orderCounter++;
      this.fillRects.push({ order, color: this.currentColor, alpha: this.currentAlpha, x, y, w, h });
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
      this.strokeRectCalls += 1;
      const order = this.orderCounter++;
      this.ops.push({
        order,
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
      this.fillPathCalls += 1;
      const order = this.orderCounter++;
      this.paths.push({
        order,
        color: this.currentColor,
        alpha: this.currentAlpha,
        points: [...this.pathPts],
      });
      this.ops.push({
        order,
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: this.pathPts.length > 0 ? this.pathMinX : 0,
        maxX: this.pathPts.length > 0 ? this.pathMaxX : 0,
        minY: this.pathPts.length > 0 ? this.pathMinY : 0,
        maxY: this.pathPts.length > 0 ? this.pathMaxY : 0,
      });
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      const order = this.orderCounter++;
      this.ops.push({
        order,
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        minX: this.pathPts.length > 0 ? this.pathMinX : 0,
        maxX: this.pathPts.length > 0 ? this.pathMaxX : 0,
        minY: this.pathPts.length > 0 ? this.pathMinY : 0,
        maxY: this.pathPts.length > 0 ? this.pathMaxY : 0,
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
      const order = this.orderCounter++;
      this.triangles.push({
        order,
        color: this.currentColor,
        alpha: this.currentAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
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
    public setText(text: string): this {
      this.text = text;
      return this;
    }
    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(_x: number, _y?: number): this {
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
    public setStyle(next: Record<string, unknown>): this {
      if (typeof next.color === 'string') this.style.color = next.color;
      if (typeof next.fontSize === 'string') this.style.fontSize = next.fontSize;
      if (typeof next.stroke === 'string') this.style.stroke = next.stroke;
      if (typeof next.strokeThickness === 'number') {
        this.style.strokeThickness = next.strokeThickness;
      }
      return this;
    }
    public setWordWrapWidth(_w: number): this {
      return this;
    }
    public setLineSpacing(_s: number): this {
      return this;
    }
    public setFontSize(size: string | number): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setPadding(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockCamera {
    public scrollX = 0;
    public scrollY = 0;
    public width = WORLD_WIDTH;
    public height = WORLD_HEIGHT;
    public setBackgroundColor(_c: string): this {
      return this;
    }
    public setScroll(x: number, y: number): this {
      this.scrollX = x;
      this.scrollY = y;
      return this;
    }
    public setZoom(_z: number): this {
      return this;
    }
    public setViewport(_x: number, _y: number, _w: number, _h: number): this {
      return this;
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly cameras = { main: new MockCamera() };
    public readonly time = { now: 0 };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on: (_ev: string, _fn: ListenerFn) => {},
      off: (_ev: string, _fn: ListenerFn) => {},
    };
    public readonly game = {
      canvas: {
        addEventListener: (_ev: string, _fn: ListenerFn) => {},
        removeEventListener: (_ev: string, _fn: ListenerFn) => {},
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: WORLD_WIDTH,
          height: WORLD_HEIGHT,
        }),
      },
      renderer: { type: 2 },
    };
    public readonly input = {
      activePointer: {
        x: WORLD_WIDTH * 0.5,
        y: WORLD_HEIGHT * 0.5,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu: () => {} },
      on: (_ev: string, _fn: ListenerFn) => {},
      off: (_ev: string, _fn: ListenerFn) => {},
      keyboard: {
        addKey: (_code: number) => new MockKey(),
        resetKeys: () => {},
      },
    };
    public readonly add = {
      graphics: () => new MockWebGLGraphics(this.textures),
      image: (x: number, y: number, key: string) => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(
          x,
          y,
          text,
          style as {
            color?: string;
            fontSize?: string;
            stroke?: string;
            strokeThickness?: number;
            resolution?: number;
          },
        ),
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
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
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  rotation: number;
  vRot: number;
  kind: 'spark' | 'shard' | 'steam';
  priority: 1 | 2 | 3;
  clipToHighway?: boolean;
  bright?: boolean;
  renderColorHint?: number;
  ventPlume?: boolean;
}

interface TextHandle {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  setVisible(v: boolean): void;
  setPosition(x: number, y: number): void;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  fxGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  hudGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  textures: InstanceType<typeof MockSceneBase>['textures'];
  events: InstanceType<typeof MockSceneBase>['events'];
  particles: ParticleSlot[];
  onboardingHintMs: number;
  onboardingHintLabel: TextHandle;
  resetTransientWorldFxPools(preserveCooldown?: boolean): void;
  emitOverheatSteam(): void;
  emitOverheatSteamBurst(): void;
  emitOverheatMisfirePuff(): void;
  emitManualCoolSteamPuff(): void;
  spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: number,
    lifeMs: number,
    kind: 'spark' | 'shard' | 'steam',
    clipToHighway?: boolean,
    bright?: boolean,
    renderColorHint?: number,
    priority?: 1 | 2 | 3,
    knownActiveCombat?: number,
    ventPlume?: boolean,
  ): boolean;
  consumeSimEvents(events: readonly SimEvent[]): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(renderAlpha?: number): void;
  renderHud(): void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { readonly scene: AshtideScene; readonly s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY };
  s.resetTransientWorldFxPools();
  return { scene, s };
}

function captureIsolatedSteam(
  s: SceneInternals,
  setup: () => void,
): {
  readonly addedOps: readonly RecordedOp[];
  readonly addedTris: readonly RecordedTri[];
  readonly addedPaths: readonly RecordedPath[];
  readonly strokePathCalls: number;
  readonly addedStrokePathCalls: number;
  readonly nanCount: number;
  readonly outOfRangeAlphaCount: number;
} {
  for (let i = 0; i < s.particles.length; i += 1) {
    s.particles[i]!.active = false;
  }
  s.fxGfx.clear();
  s.renderWorld(1);
  const baseOps = [...s.fxGfx.ops];
  const baseTris = [...s.fxGfx.triangles];
  const basePaths = [...s.fxGfx.paths];
  const baseStrokePathCalls = s.fxGfx.strokePathCalls;

  setup();
  s.fxGfx.clear();
  s.renderWorld(1);
  const fullOps = [...s.fxGfx.ops];
  const addedOps = diffAddedOps(baseOps, fullOps);
  const addedTris = diffAddedTris(baseTris, s.fxGfx.triangles);
  const addedPaths = diffAddedPaths(basePaths, s.fxGfx.paths);
  const addedStrokePathCalls = s.fxGfx.strokePathCalls - baseStrokePathCalls;

  for (let i = 0; i < s.particles.length; i += 1) {
    s.particles[i]!.active = false;
  }
  return {
    addedOps,
    addedTris,
    addedPaths,
    strokePathCalls: s.fxGfx.strokePathCalls,
    addedStrokePathCalls,
    nanCount: s.fxGfx.nanCount,
    outOfRangeAlphaCount: s.fxGfx.outOfRangeAlphaCount,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

describe('R110 Visual Polish (#63O-7): Industrial Vent Steam Plumes & Overheat Hint Unclutter', () => {
  describe('1. Live turret steam emitters render 4-triangle directional industrial exhaust plumes (>= 2.0:1 aspect, WebGL + Canvas2D)', () => {
    it('tags all 4 live emitters with ventPlume=true and renders 2+2=4 tapered directional plume triangles (aspect >= 2.0:1, 0 strokePath, 0 NaN) across directions & clip bounds', () => {
      const { s } = mountCleanScene();

      // 1a. Every live turret steam emitter sets ventPlume === true
      const emitterChecks: ReadonlyArray<{ readonly label: string; readonly emit: () => void }> = [
        { label: 'emitOverheatSteam', emit: () => s.emitOverheatSteam() },
        { label: 'emitOverheatSteamBurst', emit: () => s.emitOverheatSteamBurst() },
        { label: 'emitOverheatMisfirePuff', emit: () => s.emitOverheatMisfirePuff() },
        { label: 'emitManualCoolSteamPuff', emit: () => s.emitManualCoolSteamPuff() },
      ];
      for (const ec of emitterChecks) {
        s.resetTransientWorldFxPools();
        ec.emit();
        const activeSteam = s.particles.filter((p) => p.active && p.kind === 'steam');
        expect(activeSteam.length, `${ec.label} emits active steam`).toBeGreaterThan(0);
        for (const p of activeSteam) {
          expect(p.ventPlume, `${ec.label} sets ventPlume=true`).toBe(true);
        }
      }

      // 1b. Isolate a single live emitted steam particle across 4 velocity vectors (incl. zero-speed fallback (0,-1))
      const directions: ReadonlyArray<{
        readonly label: string;
        readonly vx: number;
        readonly vy: number;
        readonly ux: number;
        readonly uy: number;
      }> = [
        { label: 'vertical-up', vx: 0, vy: -60, ux: 0, uy: -1 },
        { label: 'diagonal-right-up', vx: 60, vy: -80, ux: 0.6, uy: -0.8 },
        { label: 'diagonal-left-up', vx: -90, vy: -45, ux: -2 / Math.sqrt(5), uy: -1 / Math.sqrt(5) },
        { label: 'zero-speed-fallback', vx: 0, vy: 0, ux: 0, uy: -1 },
      ];

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      for (const dir of directions) {
        // WebGL backend
        s.worldGfx = new MockWebGLGraphics(s.textures);
        s.fxGfx = new MockWebGLGraphics(s.textures);
        const glCap = captureIsolatedSteam(s, () => {
          s.resetTransientWorldFxPools();
          s.emitOverheatSteam();
          const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
          for (const p of s.particles) {
            if (p !== live) p.active = false;
          }
          live.x = 270;
          live.y = 420;
          live.vx = dir.vx;
          live.vy = dir.vy;
          live.size = 10;
          live.color = 0xe2e8f0;
          live.alpha = 1;
          live.elapsedMs = 300;
          live.lifeMs = 600;
        });

        expect(glCap.strokePathCalls, `WebGL ${dir.label}: 0 strokePath`).toBe(0);
        expect(glCap.nanCount, `WebGL ${dir.label}: 0 NaN`).toBe(0);
        expect(glCap.outOfRangeAlphaCount, `WebGL ${dir.label}: valid alpha`).toBe(0);
        // 2 outer + 2 inner = 4 triangles (vs legacy 24 circular fillPolyDisk triangles)
        expect(glCap.addedTris.length, `WebGL ${dir.label}: 4 plume tris`).toBe(4);

        const outerPts: Array<readonly [number, number]> = [];
        for (const t of glCap.addedTris.slice(0, 2)) {
          outerPts.push([t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]);
        }
        const innerPts: Array<readonly [number, number]> = [];
        for (const t of glCap.addedTris.slice(2, 4)) {
          innerPts.push([t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]);
        }
        const outerExt = measureProjectedExtents(outerPts, dir.ux, dir.uy);
        const innerExt = measureProjectedExtents(innerPts, dir.ux, dir.uy);

        // Aspect ratio elongated along velocity >= 2.0:1 (NOT isotropic circle ~1.0:1)
        expect(outerExt.aspect, `WebGL ${dir.label}: outer aspect >= 2.0`).toBeGreaterThanOrEqual(
          2.0,
        );
        expect(innerExt.aspect, `WebGL ${dir.label}: inner aspect >= 2.5`).toBeGreaterThanOrEqual(
          2.5,
        );
        // Tighter expansion curve (lifeT=0.5 -> 1 + 0.5*1.15 = 1.575; total length = 2.20 * 15.75 = 34.65px)
        const expectedRadius = 10 * (1 + 0.5 * 1.15);
        expect(outerExt.alongSpan).toBeCloseTo(expectedRadius * 2.2, 2);
        expect(outerExt.perpSpan).toBeCloseTo(expectedRadius * 0.88, 2);

        // Canvas2D backend parity
        s.worldGfx = new MockCanvas2DGraphics(s.textures);
        s.fxGfx = new MockCanvas2DGraphics(s.textures);
        const c2dCap = captureIsolatedSteam(s, () => {
          s.resetTransientWorldFxPools();
          s.emitOverheatSteam();
          const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
          for (const p of s.particles) {
            if (p !== live) p.active = false;
          }
          live.x = 270;
          live.y = 420;
          live.vx = dir.vx;
          live.vy = dir.vy;
          live.size = 10;
          live.color = 0xe2e8f0;
          live.alpha = 1;
          live.elapsedMs = 300;
          live.lifeMs = 600;
        });

        expect(c2dCap.addedStrokePathCalls, `Canvas2D ${dir.label}: 0 added strokePath`).toBe(0);
        expect(c2dCap.nanCount, `Canvas2D ${dir.label}: 0 NaN`).toBe(0);
        expect(c2dCap.addedPaths.length, `Canvas2D ${dir.label}: 2 tapered quad paths`).toBe(2);
        const c2dOuterExt = measureProjectedExtents(c2dCap.addedPaths[0]!.points, dir.ux, dir.uy);
        const c2dInnerExt = measureProjectedExtents(c2dCap.addedPaths[1]!.points, dir.ux, dir.uy);
        expect(c2dOuterExt.alongSpan).toBeCloseTo(outerExt.alongSpan, 2);
        expect(c2dOuterExt.perpSpan).toBeCloseTo(outerExt.perpSpan, 2);
        expect(c2dOuterExt.aspect).toBeGreaterThanOrEqual(2.0);
        expect(c2dInnerExt.aspect).toBeGreaterThanOrEqual(2.5);
      }

      // 1c. Clipping guard: plume straddling bottom bar (y=906) or road curb stays strictly inside bounds
      s.worldGfx = new MockWebGLGraphics(s.textures);
      s.fxGfx = new MockWebGLGraphics(s.textures);
      const clipCap = captureIsolatedSteam(s, () => {
        s.resetTransientWorldFxPools();
        s.emitOverheatSteam();
        const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
        for (const p of s.particles) {
          if (p !== live) p.active = false;
        }
        live.x = ROAD_LEFT + 3;
        live.y = 902;
        live.vx = -20;
        live.vy = -40;
        live.size = 12;
        live.elapsedMs = 200;
        live.lifeMs = 600;
      });
      expect(clipCap.nanCount).toBe(0);
      expect(clipCap.addedTris.length).toBeGreaterThan(0);
      for (const t of clipCap.addedTris) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(906 + 1e-6);
        }
      }
    });
  });

  describe('2. RM === Flash-OFF exact parity, monotonic 0%->100% luminance & zero bright cores on soot puffs', () => {
    it('enforces bit-for-bit RM===Flash-OFF parity (WebGL & Canvas2D), monotonic 1%-step luminance & zero 0xf8fafc on manual-cool/misfire soot plumes', () => {
      const { s } = mountCleanScene();

      // 2a. RM parity (both accessibility.reducedMotion and prefersReducedMotion) across WebGL & Canvas2D
      for (const backend of ['webgl', 'canvas2d'] as const) {
        s.worldGfx =
          backend === 'webgl'
            ? new MockWebGLGraphics(s.textures)
            : new MockCanvas2DGraphics(s.textures);
        s.fxGfx =
          backend === 'webgl'
            ? new MockWebGLGraphics(s.textures)
            : new MockCanvas2DGraphics(s.textures);

        const seedLivePlume = () => {
          s.resetTransientWorldFxPools();
          s.emitOverheatSteam();
          const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
          for (const p of s.particles) {
            if (p !== live) p.active = false;
          }
          live.x = 270;
          live.y = 420;
          live.vx = 45;
          live.vy = -75;
          live.size = 10;
          live.color = 0xe2e8f0;
          live.alpha = 0.85;
          live.elapsedMs = 120;
          live.lifeMs = 600;
        };

        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: false,
          flashIntensity: 0,
          reducedMotion: false,
        };
        const offCap = captureIsolatedSteam(s, seedLivePlume);
        expect(offCap.addedOps.length, `${backend}: Flash-OFF draws plume`).toBeGreaterThan(0);
        for (const op of offCap.addedOps) {
          expect(op.color, `${backend}: Flash-OFF uses calm 0x94a3b8`).toBe(0x94a3b8);
        }

        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1,
          reducedMotion: true,
        };
        const rmAccCap = captureIsolatedSteam(s, seedLivePlume);
        expect(serializeOps(rmAccCap.addedOps), `${backend}: accessibility.RM === Flash-OFF`).toBe(
          serializeOps(offCap.addedOps),
        );

        s.prefersReducedMotion = true;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1,
          reducedMotion: false,
        };
        const rmPrefCap = captureIsolatedSteam(s, seedLivePlume);
        expect(
          serializeOps(rmPrefCap.addedOps),
          `${backend}: prefersReducedMotion === Flash-OFF`,
        ).toBe(serializeOps(offCap.addedOps));
      }

      // 2b. Monotonic 0%..100% 1%-step luminance (float + 8-bit) and |ΔL(0%->1%)| < 0.03
      s.prefersReducedMotion = false;
      s.worldGfx = new MockWebGLGraphics(s.textures);
      s.fxGfx = new MockWebGLGraphics(s.textures);
      const surfaces = [
        { label: '#181c23', rgb: unpackHex(0x181c23) },
        { label: '#333845', rgb: unpackHex(0x333845) },
      ] as const;

      for (const cfg of [
        { label: 'vent-plume', emit: () => s.emitOverheatSteam(), color: 0xe2e8f0, innerOn: 0xf8fafc, innerPeak: 0.4 },
        { label: 'soot-plume', emit: () => s.emitManualCoolSteamPuff(), color: 0xa1aebf, innerOn: 0xa1aebf, innerPeak: 0.32 },
      ] as const) {
        const prev = new Map<string, { f: number; b8: number }>();
        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: fi,
            reducedMotion: false,
          };
          const cap = captureIsolatedSteam(s, () => {
            s.resetTransientWorldFxPools();
            cfg.emit();
            const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
            for (const p of s.particles) {
              if (p !== live) p.active = false;
            }
            live.x = 270;
            live.y = 420;
            live.vx = 0;
            live.vy = -50;
            live.size = 10;
            live.color = cfg.color;
            live.alpha = 1;
            live.elapsedMs = 0;
            live.lifeMs = 600;
          });
          expect(cap.addedTris.length).toBe(4);
          const outerTri = cap.addedTris[0]!;
          const innerTri = cap.addedTris[2]!;
          if (pct === 0) {
            expect(outerTri.color).toBe(0x94a3b8);
            expect(outerTri.alpha).toBeCloseTo(0.28, 5);
            expect(innerTri.color).toBe(0x94a3b8);
            expect(innerTri.alpha).toBeCloseTo(0.18, 5);
          } else if (pct === 100) {
            expect(outerTri.color).toBe(cfg.color);
            expect(outerTri.alpha).toBeCloseTo(0.54, 5);
            expect(innerTri.color).toBe(cfg.innerOn);
            expect(innerTri.alpha).toBeCloseTo(cfg.innerPeak, 5);
          }
          const outerRgb = unpackHex(outerTri.color);
          const innerRgb = unpackHex(innerTri.color);
          for (const surf of surfaces) {
            const lf = relLum(
              blendFloat(innerRgb, innerTri.alpha, blendFloat(outerRgb, outerTri.alpha, surf.rgb)),
            );
            const l8 = relLum(
              blend8Bit(innerRgb, innerTri.alpha, blend8Bit(outerRgb, outerTri.alpha, surf.rgb)),
            );
            const last = prev.get(surf.label);
            if (last !== undefined) {
              expect(lf, `${cfg.label} ${pct - 1}%->${pct}% ${surf.label} float`).toBeGreaterThanOrEqual(
                last.f - 1e-9,
              );
              expect(l8, `${cfg.label} ${pct - 1}%->${pct}% ${surf.label} 8-bit`).toBeGreaterThanOrEqual(
                last.b8 - 1e-9,
              );
              if (pct === 1 || pct === 100) {
                expect(Math.abs(lf - last.f)).toBeLessThan(0.03);
                expect(Math.abs(l8 - last.b8)).toBeLessThan(0.03);
              }
            }
            prev.set(surf.label, { f: lf, b8: l8 });
          }
        }
      }

      // 2c. Soot emitters (manual cool & misfire) emit ZERO 0xf8fafc cores even at Flash 100%
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      for (const emitSoot of [() => s.emitManualCoolSteamPuff(), () => s.emitOverheatMisfirePuff()]) {
        const cap = captureIsolatedSteam(s, () => {
          s.resetTransientWorldFxPools();
          emitSoot();
        });
        expect(cap.addedTris.length).toBeGreaterThan(0);
        expect(cap.addedTris.filter((t) => t.color === 0xf8fafc)).toHaveLength(0);
      }
    });
  });

  describe('3. Non-finite fail-closed guards & zero pool-slot ventPlume leakage', () => {
    it('emits 0 triangles & 0 NaN on corrupted ventPlume inputs, guards overflow speeds, and clears ventPlume on reset/expiry/slot reuse', () => {
      const { s } = mountCleanScene();
      s.worldGfx = new MockWebGLGraphics(s.textures);
      s.fxGfx = new MockWebGLGraphics(s.textures);

      // 3a. Non-finite fields fail closed with 0 triangles & 0 NaN
      const corruptions: ReadonlyArray<(p: ParticleSlot) => void> = [
        (p) => {
          p.vx = Number.NaN;
        },
        (p) => {
          p.vy = Number.POSITIVE_INFINITY;
        },
        (p) => {
          p.size = Number.NaN;
        },
        (p) => {
          p.size = 0;
        },
        (p) => {
          p.alpha = Number.NaN;
        },
        (p) => {
          p.elapsedMs = Number.NaN;
        },
        (p) => {
          p.lifeMs = Number.POSITIVE_INFINITY;
        },
      ];
      for (const corrupt of corruptions) {
        const cap = captureIsolatedSteam(s, () => {
          s.resetTransientWorldFxPools();
          s.emitOverheatSteam();
          const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
          for (const p of s.particles) {
            if (p !== live) p.active = false;
          }
          live.x = 270;
          live.y = 420;
          corrupt(live);
        });
        expect(cap.addedTris.length).toBe(0);
        expect(cap.nanCount).toBe(0);
      }

      // 3b. Huge finite velocity (1e308 where hypot overflows to Infinity) falls back cleanly to (0,-1) with 0 NaN
      const overflowCap = captureIsolatedSteam(s, () => {
        s.resetTransientWorldFxPools();
        s.emitOverheatSteam();
        const live = s.particles.find((p) => p.active && p.kind === 'steam')!;
        for (const p of s.particles) {
          if (p !== live) p.active = false;
        }
        live.x = 270;
        live.y = 420;
        live.vx = 1e308;
        live.vy = -1e308;
        live.size = 10;
        live.elapsedMs = 0;
        live.lifeMs = 600;
      });
      expect(overflowCap.addedTris.length).toBe(4);
      expect(overflowCap.nanCount).toBe(0);

      // 3c. Pool reset clears ventPlume on every slot
      s.resetTransientWorldFxPools();
      s.emitOverheatSteamBurst();
      expect(s.particles.some((p) => p.active && p.ventPlume === true)).toBe(true);
      s.resetTransientWorldFxPools();
      expect(s.particles.every((p) => p.ventPlume === false)).toBe(true);

      // 3d. Particle expiry clears ventPlume cleanly
      s.emitOverheatSteam();
      const emittedSlots = s.particles.filter((p) => p.active && p.kind === 'steam');
      expect(emittedSlots.length).toBeGreaterThan(0);
      expect(emittedSlots.every((p) => p.ventPlume === true)).toBe(true);
      s.updateVisualEffects(1000, 1000, 0);
      for (const p of emittedSlots) {
        expect(p.active).toBe(false);
        expect(p.ventPlume).toBe(false);
      }

      // 3e. Slot reuse by non-plume spawnParticle clears ventPlume (never leaks to sparks or legacy non-plume steam)
      s.resetTransientWorldFxPools();
      s.emitOverheatSteamBurst();
      const plumeSlots = s.particles.filter((p) => p.active && p.ventPlume === true);
      expect(plumeSlots.length).toBeGreaterThan(0);
      // Mark all active slots inactive while keeping ventPlume=true, then cycle sparks & non-plume steam through every slot
      for (let i = 0; i < s.particles.length; i += 1) {
        s.particles[i]!.active = false;
      }
      for (let i = 0; i < s.particles.length; i += 1) {
        const ok = s.spawnParticle(
          270,
          420,
          40,
          -40,
          4,
          0xfbbf24,
          200,
          i % 2 === 0 ? 'spark' : 'steam',
          false,
          true,
        );
        expect(ok).toBe(true);
        // Keep active combat count below COMBAT_PARTICLE_HARD_CAP so cursor visits every single pool slot
        for (let j = 0; j < s.particles.length; j += 1) {
          s.particles[j]!.active = false;
        }
      }
      expect(s.particles.every((p) => p.ventPlume === false)).toBe(true);

      // 3f. Non-ventPlume synthetic steam preserves 24-triangle fillPolyDisk fallback for legacy tests
      const legacyCap = captureIsolatedSteam(s, () => {
        s.resetTransientWorldFxPools();
        const p = s.particles[0]!;
        p.active = true;
        p.kind = 'steam';
        p.x = 270;
        p.y = 420;
        p.vx = 0;
        p.vy = -40;
        p.size = 10;
        p.color = 0xe2e8f0;
        p.alpha = 1;
        p.elapsedMs = 0;
        p.lifeMs = 600;
      });
      expect(legacyCap.addedTris.length).toBe(24);
    });
  });

  describe('4. Item 2 (Live Visual #4): Overheat suppresses hotkey hint bar (y=772) & micro-pill backdrop (y=762) cleanly', () => {
    it('hides onboardingHintLabel immediately on overheat enter, suppresses backdrop & resurrection while overheated, and restores cleanly if remaining time persists on unlock', () => {
      const { s } = mountCleanScene();

      const hintBackdropRects = () =>
        s.hudGfx.fillRects.filter((r) => r.y === 762 && r.h === 20 && r.color === 0x0d1015);

      // 1. Fresh desktop combat boot (overheated === false): hint & micro-pill backdrop are visible
      expect(s.onboardingHintMs).toBeGreaterThan(0);
      expect(s.onboardingHintLabel.y).toBe(772);
      expect(s.onboardingHintLabel.visible).toBe(true);
      s.hudGfx.clear();
      s.renderHud();
      expect(hintBackdropRects()).toHaveLength(1);
      expect(s.onboardingHintLabel.visible).toBe(true);

      // 2. Entering overheat hides onboardingHintLabel immediately (0-frame lag on steam burst)
      s.sim.turret.overheated = true;
      s.consumeSimEvents([{ type: 'overheat', tick: 10, entered: true }]);
      expect(s.onboardingHintLabel.visible).toBe(false);

      // 3. renderHud() while overheated draws ZERO y=762, h=20 micro-pill backdrop and keeps label hidden
      s.hudGfx.clear();
      s.renderHud();
      expect(s.onboardingHintLabel.visible).toBe(false);
      expect(hintBackdropRects()).toHaveLength(0);

      // 4. updateVisualEffects() while overheated with onboardingHintMs > 0 MUST NOT resurrect label
      expect(s.onboardingHintMs).toBeGreaterThan(0);
      s.updateVisualEffects(16.67, 16.67, 0);
      expect(s.onboardingHintLabel.visible).toBe(false);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.onboardingHintLabel.visible).toBe(false);
      expect(hintBackdropRects()).toHaveLength(0);

      // 5. Exiting overheat while onboardingHintMs > 0 cleanly restores BOTH label and y=762 backdrop
      s.sim.turret.overheated = false;
      expect(s.onboardingHintMs).toBeGreaterThan(0);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.onboardingHintLabel.visible).toBe(true);
      expect(hintBackdropRects()).toHaveLength(1);

      // 6. If onboardingHintMs expires while overheated, exiting overheat keeps label & backdrop hidden
      s.sim.turret.overheated = true;
      s.consumeSimEvents([{ type: 'overheat', tick: 40, entered: true }]);
      s.updateVisualEffects(5000, 5000, 0);
      expect(s.onboardingHintMs).toBe(0);
      s.sim.turret.overheated = false;
      s.hudGfx.clear();
      s.renderHud();
      expect(s.onboardingHintLabel.visible).toBe(false);
      expect(hintBackdropRects()).toHaveLength(0);
    });
  });
});
