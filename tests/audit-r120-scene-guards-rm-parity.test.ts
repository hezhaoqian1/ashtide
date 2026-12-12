import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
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
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth?: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface RecordedFillStyle {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  drawCount: number;
}

interface MockBatch {
  start: number;
  count: number;
}

interface MockPipelineShaderAttribute {
  readonly name: string;
  readonly size: number;
  readonly type: number;
  readonly normalized: boolean;
  readonly offset: number;
}

const PHASER_MULTI_PIPELINE_ATTRIBUTES: ReadonlyArray<MockPipelineShaderAttribute> = [
  { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
  { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
  { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
  { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
  { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
];

interface MockPipeline {
  readonly vertexCapacity: number;
  readonly vertexViewF32: Float32Array;
  readonly vertexViewU32: Uint32Array;
  readonly currentShader: {
    vertexComponentCount: number;
    vertexSize: number;
    attributes: ReadonlyArray<MockPipelineShaderAttribute>;
  };
  readonly topology: number;
  vertexCount: number;
  currentBatch: MockBatch | null;
  currentUnit: number;
  onBatch: () => void;
  shouldFlush(amount?: number): boolean;
  flush(): MockPipeline;
  setTexture2D(): number;
}

function createMockPipeline(vertexCapacity = 8192): MockPipeline {
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  return {
    vertexCapacity,
    vertexViewF32: new Float32Array(buf),
    vertexViewU32: new Uint32Array(buf),
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    },
    topology: 4,
    vertexCount: 0,
    currentBatch: null,
    currentUnit: 0,
    onBatch() {},
    shouldFlush(amount = 0): boolean {
      return this.vertexCount + amount > this.vertexCapacity;
    },
    flush(): MockPipeline {
      this.vertexCount = 0;
      this.currentBatch = null;
      this.currentUnit = 0;
      return this;
    },
    setTexture2D(): number {
      this.currentBatch = { start: this.vertexCount, count: 0 };
      this.currentUnit = 0;
      return 0;
    },
  };
}

const DARK_BACKING_HEXES = new Set<number>([0x090b10, 0x0d1015, 0x11151d]);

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
    if (DARK_BACKING_HEXES.has(op.color)) {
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

function sameOp(a: RecordedOp, b: RecordedOp): boolean {
  return (
    a.kind === b.kind &&
    a.color === b.color &&
    Math.abs(a.alpha - b.alpha) < 1e-9 &&
    a.lineWidth === b.lineWidth &&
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
        `${op.kind}:${op.color.toString(16)}:${op.alpha.toFixed(6)}:${op.lineWidth !== undefined ? op.lineWidth.toFixed(4) : ''}:${op.minX.toFixed(3)},${op.minY.toFixed(3)},${op.maxX.toFixed(3)},${op.maxY.toFixed(3)}`,
    )
    .join('|');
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

const { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics, MockFastBatchGraphics } =
  vi.hoisted(() => {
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
      public zeroAlphaDrawCount = 0;
      public readonly ops: RecordedOp[] = [];
      public readonly fillStyles: RecordedFillStyle[] = [];
      protected orderCounter = 0;
      protected currentColor = 0;
      protected currentAlpha = 1;
      protected currentLineWidth = 1;
      protected currentLineColor = 0;
      protected currentLineAlpha = 1;
      private activeStyle: RecordedFillStyle | null = null;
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

      protected markFill(): void {
        if (this.activeStyle !== null) {
          this.activeStyle.drawCount += 1;
        }
        if (this.currentAlpha <= 0) {
          this.zeroAlphaDrawCount += 1;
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
        this.fillStyles.length = 0;
        this.activeStyle = null;
        this.strokePathCalls = 0;
        this.strokeRectCalls = 0;
        this.fillPathCalls = 0;
        this.nanCount = 0;
        this.outOfRangeAlphaCount = 0;
        this.zeroAlphaDrawCount = 0;
        this.orderCounter = 0;
        this.resetPath();
        return this;
      }

      public fillStyle(color: number, alpha = 1): this {
        this.checkColorAlpha(color, alpha);
        this.currentColor = color;
        this.currentAlpha = alpha;
        const rec: RecordedFillStyle = {
          order: this.orderCounter++,
          color,
          alpha,
          drawCount: 0,
        };
        this.fillStyles.push(rec);
        this.activeStyle = rec;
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
        this.markFill();
        const order = this.orderCounter++;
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
        if (this.currentLineAlpha <= 0) {
          this.zeroAlphaDrawCount += 1;
        }
        const order = this.orderCounter++;
        this.ops.push({
          order,
          kind: 'strokeRect',
          color: this.currentLineColor,
          alpha: this.currentLineAlpha,
          lineWidth: this.currentLineWidth,
          minX: Math.min(x, x + w),
          maxX: Math.max(x, x + w),
          minY: Math.min(y, y + h),
          maxY: Math.max(y, y + h),
        });
        return this;
      }

      public fillCircle(x: number, y: number, r: number): this {
        this.checkFinite(x, y, r);
        this.markFill();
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
        this.markFill();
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
        this.markFill();
        const order = this.orderCounter++;
        this.ops.push({
          order,
          kind: 'fillPath',
          color: this.currentColor,
          alpha: this.currentAlpha,
          minX: this.pathPoints > 0 ? this.pathMinX : 0,
          maxX: this.pathPoints > 0 ? this.pathMaxX : 0,
          minY: this.pathPoints > 0 ? this.pathMinY : 0,
          maxY: this.pathPoints > 0 ? this.pathMaxY : 0,
        });
        return this;
      }

      public strokePath(): this {
        this.strokePathCalls += 1;
        if (this.currentLineAlpha <= 0) {
          this.zeroAlphaDrawCount += 1;
        }
        const order = this.orderCounter++;
        this.ops.push({
          order,
          kind: 'stroke',
          color: this.currentLineColor,
          alpha: this.currentLineAlpha,
          lineWidth: this.currentLineWidth,
          minX: this.pathPoints > 0 ? this.pathMinX : 0,
          maxX: this.pathPoints > 0 ? this.pathMaxX : 0,
          minY: this.pathPoints > 0 ? this.pathMinY : 0,
          maxY: this.pathPoints > 0 ? this.pathMaxY : 0,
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
        this.markFill();
        const order = this.orderCounter++;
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

    class MockFastBatchGraphics {
      public commandBuffer: Array<number | boolean> = [];
      public x = 0;
      public y = 0;
      public rotation = 0;
      public scaleX = 1;
      public scaleY = 1;
      public scrollFactorX = 1;
      public scrollFactorY = 1;
      public alpha = 1;
      public depth = 0;
      public pipeline: MockPipeline;
      public hasPostPipeline = false;
      public defaultFillColor = -1;
      public defaultFillAlpha = 1;
      public defaultStrokeWidth = 1;
      public defaultStrokeColor = -1;
      public defaultStrokeAlpha = 1;
      public _lineWidth = 1;
      public strokePathCalls = 0;
      public origWebGLCalls = 0;

      public constructor(pipeline: MockPipeline) {
        this.pipeline = pipeline;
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
        this.commandBuffer.length = 0;
        this.strokePathCalls = 0;
        return this;
      }

      public fillStyle(color: number, alpha = 1): this {
        this.defaultFillColor = color;
        this.defaultFillAlpha = alpha;
        this.commandBuffer.push(4, color, alpha);
        return this;
      }

      public lineStyle(width: number, color: number, alpha = 1): this {
        this.defaultStrokeWidth = width;
        this.defaultStrokeColor = color;
        this.defaultStrokeAlpha = alpha;
        this._lineWidth = width;
        this.commandBuffer.push(5, width, color, alpha);
        return this;
      }

      public fillRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(8, x, y, w, h);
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
        this.commandBuffer.push(20, x0, y0, x1, y1, x2, y2);
        return this;
      }

      public strokeRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(9, x, y, w, h);
        return this;
      }

      public fillCircle(x: number, y: number, r: number): this {
        this.commandBuffer.push(21, x, y, r);
        return this;
      }

      public strokeCircle(x: number, y: number, r: number): this {
        this.commandBuffer.push(22, x, y, r);
        return this;
      }

      public fillRoundedRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(23, x, y, w, h);
        return this;
      }

      public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(24, x, y, w, h);
        return this;
      }

      public beginPath(): this {
        this.commandBuffer.push(1);
        return this;
      }

      public moveTo(x: number, y: number): this {
        this.commandBuffer.push(10, x, y);
        return this;
      }

      public lineTo(x: number, y: number): this {
        this.commandBuffer.push(11, x, y);
        return this;
      }

      public closePath(): this {
        this.commandBuffer.push(2);
        return this;
      }

      public fillPath(): this {
        this.commandBuffer.push(3);
        return this;
      }

      public strokePath(): this {
        this.strokePathCalls += 1;
        this.commandBuffer.push(6);
        return this;
      }

      public arc(x: number, y: number, r: number, s: number, e: number): this {
        this.commandBuffer.push(0, x, y, r, s, e, false, 0);
        return this;
      }

      public renderWebGL(): void {
        this.origWebGLCalls += 1;
      }

      public destroy(): void {}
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

    return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics, MockFastBatchGraphics };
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
type MockFastBatchGraphicsInst = InstanceType<typeof MockFastBatchGraphics>;

interface SlagMineBlastSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  empowered: boolean;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface BlastBandSlot {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface SceneInternals {
  sim: SimState;
  textures: unknown;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  fxGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  hudGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  visualTimeMs: number;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  aegisDischargeFlashMs: number;
  defenseLineThreatScratch: { count: number; maxUrgency: number; hasBossThreat: boolean };
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  slagMineBlastFxPool: SlagMineBlastSlot[];
  blastBands: BlastBandSlot[];
  renderInterp: { snap: (sim: SimState) => void };
  resetTransientWorldFxPools: () => void;
  resetExpansionFxPools: () => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  drawTurret: (
    g: unknown,
    fx: unknown,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
  ) => boolean;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.getMetaStore().resetForTesting({
    ash: 0,
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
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
  s.sim.hp = 85;
  s.sim.maxHp = 100;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.throttleTier = 1;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.breachFlashMs = 0;
  s.breachFlashTotalMs = 260;
  s.breachFlashPeakScale = 1;
  s.aegisDischargeFlashMs = 0;
  s.muzzleFlash.remainingMs = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  s.resetTransientWorldFxPools();
  s.resetExpansionFxPools();
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeWebGL(s: SceneInternals): MockWebGLGraphicsInst {
  return new MockWebGLGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
  );
}

function makeCanvas2D(s: SceneInternals): MockCanvas2DGraphicsInst {
  const g = new MockCanvas2DGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
  );
  expect(typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');
  return g;
}

function makeInstalledFastBatch(): MockFastBatchGraphicsInst {
  const pipeline = createMockPipeline(8192);
  const gfx = new MockFastBatchGraphics(pipeline);
  expect(
    installFastWebGLGraphicsBatch(
      gfx as unknown as Parameters<typeof installFastWebGLGraphicsBatch>[0],
    ),
  ).toBe(true);
  return gfx;
}

function captureIsolatedWorldFx(
  s: SceneInternals,
  setupActive: () => void,
  clearActive: () => void,
): {
  readonly ops: readonly RecordedOp[];
  readonly orphanFillStyles: number;
  readonly strokePathCalls: number;
  readonly nanCount: number;
  readonly outOfRangeAlphaCount: number;
  readonly zeroAlphaDrawCount: number;
} {
  const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  clearActive();
  s.renderWorld(1);
  const baseOps = fx.ops.slice();

  setupActive();
  s.renderWorld(1);
  const fullOps = fx.ops.slice();

  return {
    ops: diffAddedOps(baseOps, fullOps),
    orphanFillStyles: fx.fillStyles.filter((st) => st.drawCount === 0).length,
    strokePathCalls: fx.strokePathCalls,
    nanCount: fx.nanCount,
    outOfRangeAlphaCount: fx.outOfRangeAlphaCount,
    zeroAlphaDrawCount: fx.zeroAlphaDrawCount,
  };
}

function classifyBlastBandPasses(ops: readonly RecordedOp[]): {
  readonly trailOrders: number[];
  readonly darkOrders: number[];
  readonly fgOrders: number[];
} {
  const trailOrders: number[] = [];
  const darkOrders: number[] = [];
  const fgOrders: number[] = [];
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (op.color === 0xff5a1f || op.color === 0xf97316) {
      trailOrders.push(op.order);
    } else if (op.color === 0x0d1015) {
      darkOrders.push(op.order);
    } else {
      fgOrders.push(op.order);
    }
  }
  return { trailOrders, darkOrders, fgOrders };
}

function makeCloseThreatAsher(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'runner',
    x,
    y,
    vx: 0,
    vy: 60,
    hp: 40,
    maxHp: 40,
    armor: 0,
    radius: 14,
    speed: 60,
    reward: 1,
    contactDamage: 10,
    isBoss: false,
    alive: true,
    hitFlashTicks: 0,
    burnTicks: 0,
    burnDps: 0,
    slowTicks: 0,
    slowFactor: 1,
    shredStacks: 0,
    shredTicks: 0,
    markTicks: 0,
    shieldHp: 0,
    shieldMax: 0,
  } as unknown as Asher;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

describe('[#63O-4 / R120] Scene Guard Symmetry, Reduced-Motion Parity & Breach-Proximity Fallthrough', () => {
  describe('[R120-2 · P1] Symmetric Zero-GC Guard Predicates in slagMineBlastFxPool & blastBands', () => {
    it('slagMineBlastFxPool skips corrupted slots symmetrically in Pass 1 & Pass 2 (zero unbacked bright FX, zero NaN, zero alpha===0, zero SEG_LEGACY, WebGL + Canvas2D)', () => {
      const { s } = mountCleanScene();

      const clearPool = (): void => {
        for (let i = 0; i < s.slagMineBlastFxPool.length; i += 1) {
          s.slagMineBlastFxPool[i]!.active = false;
        }
      };

      const seedValidOnly = (): void => {
        clearPool();
        const s0 = s.slagMineBlastFxPool[0]!;
        s0.active = true;
        s0.x = 270;
        s0.y = 430;
        s0.radiusPx = 84;
        s0.empowered = true;
        s0.seed = 42;
        s0.bright = true;
        s0.remainingMs = 260;
        s0.lifeMs = 340;
      };

      const seedValidPlusAdversarial = (): void => {
        seedValidOnly();
        const adversarialConfigs: ReadonlyArray<Partial<SlagMineBlastSlot>> = [
          // Pass 1 skipped, Pass 2 previously evaluated clamp(1 - Inf/340, 0, 1) === 0 => fade=1.0 unbacked bright FX!
          { x: 220, y: 400, radiusPx: 80, remainingMs: Number.POSITIVE_INFINITY, lifeMs: 340, bright: true, empowered: true },
          // Pass 1 skipped, Pass 2 previously evaluated Math.max(1, 0) => clamp(1 - 200/1) === 0 => fade=1.0 unbacked bright FX!
          { x: 240, y: 410, radiusPx: 80, remainingMs: 200, lifeMs: 0, bright: true, empowered: false },
          // Negative lifeMs -> Math.max(1, -100) => fade=1.0 unbacked bright FX!
          { x: 260, y: 420, radiusPx: 80, remainingMs: 180, lifeMs: -100, bright: true, empowered: true },
          // Non-finite coords -> previously leaked NaN into Pass 1 & Pass 2!
          { x: Number.NaN, y: 430, radiusPx: 80, remainingMs: 220, lifeMs: 340, bright: true, empowered: false },
          { x: 280, y: Number.POSITIVE_INFINITY, radiusPx: 80, remainingMs: 220, lifeMs: 340, bright: true, empowered: false },
          // NaN remainingMs & NaN lifeMs & non-positive / non-finite radiusPx
          { x: 300, y: 440, radiusPx: 80, remainingMs: Number.NaN, lifeMs: 340, bright: true, empowered: false },
          { x: 310, y: 450, radiusPx: 80, remainingMs: 200, lifeMs: Number.NaN, bright: true, empowered: false },
          { x: 320, y: 460, radiusPx: Number.POSITIVE_INFINITY, remainingMs: 200, lifeMs: 340, bright: true, empowered: false },
          { x: 330, y: 470, radiusPx: 0, remainingMs: 200, lifeMs: 340, bright: true, empowered: false },
          { x: 340, y: 480, radiusPx: -12, remainingMs: 200, lifeMs: 340, bright: false, empowered: false },
          // Expired / negative remainingMs
          { x: 350, y: 490, radiusPx: 80, remainingMs: 0, lifeMs: 340, bright: true, empowered: false },
          { x: 360, y: 500, radiusPx: 80, remainingMs: -50, lifeMs: 340, bright: true, empowered: false },
        ];
        for (let i = 0; i < adversarialConfigs.length && i + 1 < s.slagMineBlastFxPool.length; i += 1) {
          const slot = s.slagMineBlastFxPool[i + 1]!;
          const cfg = adversarialConfigs[i]!;
          slot.active = true;
          slot.x = cfg.x ?? 270;
          slot.y = cfg.y ?? 430;
          slot.radiusPx = cfg.radiusPx ?? 80;
          slot.empowered = cfg.empowered ?? false;
          slot.seed = 17 + i;
          slot.bright = cfg.bright ?? true;
          slot.remainingMs = cfg.remainingMs ?? 200;
          slot.lifeMs = cfg.lifeMs ?? 340;
        }
      };

      // WebGL parity: corrupted slots add ZERO ops, ZERO NaN, ZERO darkAfterBright
      s.fxGfx = makeWebGL(s);
      const wglClean = captureIsolatedWorldFx(s, seedValidOnly, clearPool);
      const wglMixed = captureIsolatedWorldFx(s, seedValidPlusAdversarial, clearPool);
      const wglStats = countDarkAfterBright(wglMixed.ops);
      expect(wglMixed.nanCount, 'slagMineBlast WebGL: 0 NaN').toBe(0);
      expect(wglMixed.outOfRangeAlphaCount, 'slagMineBlast WebGL: alpha in [0,1]').toBe(0);
      expect(wglMixed.zeroAlphaDrawCount, 'slagMineBlast WebGL: 0 alpha===0 draws').toBe(0);
      expect(wglMixed.orphanFillStyles, 'slagMineBlast WebGL: 0 orphan fillStyle').toBe(0);
      expect(wglMixed.strokePathCalls, 'slagMineBlast WebGL: 0 strokePath').toBe(0);
      expect(wglStats.darkAfterBright, 'slagMineBlast WebGL: strict 2-Pass darkAfterBright === 0').toBe(0);
      expect(
        serializeOps(wglMixed.ops),
        'slagMineBlast WebGL: adversarial corrupted slots emit ZERO extra ops vs clean slot',
      ).toBe(serializeOps(wglClean.ops));

      // Canvas2D parity
      s.fxGfx = makeCanvas2D(s);
      const c2dClean = captureIsolatedWorldFx(s, seedValidOnly, clearPool);
      const c2dMixed = captureIsolatedWorldFx(s, seedValidPlusAdversarial, clearPool);
      const c2dStats = countDarkAfterBright(c2dMixed.ops);
      expect(c2dMixed.nanCount, 'slagMineBlast Canvas2D: 0 NaN').toBe(0);
      expect(c2dMixed.outOfRangeAlphaCount, 'slagMineBlast Canvas2D: alpha in [0,1]').toBe(0);
      expect(c2dMixed.zeroAlphaDrawCount, 'slagMineBlast Canvas2D: 0 alpha===0 draws').toBe(0);
      expect(c2dMixed.orphanFillStyles, 'slagMineBlast Canvas2D: 0 orphan fillStyle').toBe(0);
      expect(c2dStats.darkAfterBright, 'slagMineBlast Canvas2D: strict 2-Pass darkAfterBright === 0').toBe(0);
      expect(
        serializeOps(c2dMixed.ops),
        'slagMineBlast Canvas2D: adversarial corrupted slots emit ZERO extra ops vs clean slot',
      ).toBe(serializeOps(c2dClean.ops));

      // Corrupted-only pool emits 0 ops & 0 NaN
      const seedCorruptedOnly = (): void => {
        clearPool();
        const s0 = s.slagMineBlastFxPool[0]!;
        s0.active = true;
        s0.x = Number.NaN;
        s0.y = 430;
        s0.radiusPx = 80;
        s0.empowered = true;
        s0.seed = 9;
        s0.bright = true;
        s0.remainingMs = 240;
        s0.lifeMs = 340;
      };
      s.fxGfx = makeWebGL(s);
      const wglOnlyBad = captureIsolatedWorldFx(s, seedCorruptedOnly, clearPool);
      expect(wglOnlyBad.ops.length, 'slagMineBlast corrupted-only emits 0 ops').toBe(0);
      expect(wglOnlyBad.nanCount, 'slagMineBlast corrupted-only emits 0 NaN').toBe(0);

      // FastWebGLGraphicsBatch: 0 SEG_LEGACY & 0 strokePath
      const fastFx = makeInstalledFastBatch();
      s.fxGfx = fastFx;
      seedValidPlusAdversarial();
      s.renderWorld(1);
      const batchStats = getFastWebGLGraphicsBatchStats(fastFx);
      expect(batchStats).not.toBeNull();
      expect(batchStats!.hasFastSeg).toBe(true);
      expect(batchStats!.hasLegacySeg).toBe(false);
      expect(fastFx.strokePathCalls).toBe(0);
    });

    it('blastBands skips corrupted slots symmetrically across Pass 0, Pass 1 & Pass 2 (zero unbacked bright FX, zero stray edge ticks, zero NaN, strict 3-Pass, WebGL + Canvas2D)', () => {
      const { s } = mountCleanScene();

      const clearBands = (): void => {
        for (let i = 0; i < s.blastBands.length; i += 1) {
          s.blastBands[i]!.active = false;
        }
      };

      const seedValidOnly = (): void => {
        clearBands();
        const b0 = s.blastBands[0]!;
        b0.active = true;
        b0.leftX = ROAD_LEFT;
        b0.rightX = ROAD_RIGHT;
        b0.startY = DEFENSE_LINE_Y;
        b0.endY = 360;
        b0.elapsedMs = 120;
        b0.lifeMs = 340;
        b0.bright = true;
      };

      const seedValidPlusAdversarial = (): void => {
        seedValidOnly();
        const badBands: ReadonlyArray<Partial<BlastBandSlot>> = [
          // Negative elapsedMs -> Pass 0 skipped, Pass 1 & 2 previously clamped t=0, fade=1 & emitted without Pass 0!
          { elapsedMs: -25, lifeMs: 340, bright: true },
          // Sub-1ms lifeMs with elapsedMs >= lifeMs -> Pass 0 skipped, Pass 1 & 2 previously used Math.max(1, 0.5) => t=0.6!
          { elapsedMs: 0.6, lifeMs: 0.5, bright: true },
          // Non-positive lifeMs with elapsedMs=0 -> Pass 0 skipped, Pass 1 & 2 previously used Math.max(1, 0) => fade=1!
          { elapsedMs: 0, lifeMs: 0, bright: true },
          { elapsedMs: 0, lifeMs: -50, bright: true },
          // Non-finite rightX with finite leftX -> Pass 1 & 2 previously emitted stray left edge tick!
          { leftX: ROAD_LEFT, rightX: Number.NaN, elapsedMs: 100, lifeMs: 340, bright: true },
          // Non-finite leftX / startY / endY / elapsedMs / lifeMs
          { leftX: Number.NEGATIVE_INFINITY, rightX: ROAD_RIGHT, elapsedMs: 100, lifeMs: 340, bright: true },
          { startY: Number.NaN, endY: 360, elapsedMs: 100, lifeMs: 340, bright: true },
          { startY: DEFENSE_LINE_Y, endY: Number.POSITIVE_INFINITY, elapsedMs: 100, lifeMs: 340, bright: true },
          { elapsedMs: Number.NaN, lifeMs: 340, bright: true },
          { elapsedMs: 100, lifeMs: Number.NaN, bright: true },
          // Zero / inverted width -> no stray edge ticks
          { leftX: 250, rightX: 250, elapsedMs: 100, lifeMs: 340, bright: true },
          { leftX: 300, rightX: 200, elapsedMs: 100, lifeMs: 340, bright: true },
        ];
        while (s.blastBands.length < badBands.length + 1) {
          s.blastBands.push({
            active: false,
            leftX: ROAD_LEFT,
            rightX: ROAD_RIGHT,
            startY: DEFENSE_LINE_Y,
            endY: 360,
            elapsedMs: 0,
            lifeMs: 340,
            bright: true,
          });
        }
        for (let i = 0; i < badBands.length; i += 1) {
          const slot = s.blastBands[i + 1]!;
          const cfg = badBands[i]!;
          slot.active = true;
          slot.leftX = cfg.leftX ?? ROAD_LEFT;
          slot.rightX = cfg.rightX ?? ROAD_RIGHT;
          slot.startY = cfg.startY ?? DEFENSE_LINE_Y;
          slot.endY = cfg.endY ?? 360;
          slot.elapsedMs = cfg.elapsedMs ?? 100;
          slot.lifeMs = cfg.lifeMs ?? 340;
          slot.bright = cfg.bright ?? true;
        }
      };

      // WebGL parity
      s.fxGfx = makeWebGL(s);
      const wglClean = captureIsolatedWorldFx(s, seedValidOnly, clearBands);
      const wglMixed = captureIsolatedWorldFx(s, seedValidPlusAdversarial, clearBands);
      const wglPass = classifyBlastBandPasses(wglMixed.ops);
      expect(wglMixed.nanCount, 'blastBands WebGL: 0 NaN').toBe(0);
      expect(wglMixed.outOfRangeAlphaCount, 'blastBands WebGL: alpha in [0,1]').toBe(0);
      expect(wglMixed.zeroAlphaDrawCount, 'blastBands WebGL: 0 alpha===0 draws').toBe(0);
      expect(wglMixed.orphanFillStyles, 'blastBands WebGL: 0 orphan fillStyle').toBe(0);
      expect(wglMixed.strokePathCalls, 'blastBands WebGL: 0 strokePath').toBe(0);
      expect(Math.max(...wglPass.trailOrders)).toBeLessThan(Math.min(...wglPass.darkOrders));
      expect(Math.max(...wglPass.darkOrders)).toBeLessThan(Math.min(...wglPass.fgOrders));
      expect(
        serializeOps(wglMixed.ops),
        'blastBands WebGL: adversarial corrupted bands emit ZERO extra ops vs clean band',
      ).toBe(serializeOps(wglClean.ops));

      // Canvas2D parity
      s.fxGfx = makeCanvas2D(s);
      const c2dClean = captureIsolatedWorldFx(s, seedValidOnly, clearBands);
      const c2dMixed = captureIsolatedWorldFx(s, seedValidPlusAdversarial, clearBands);
      const c2dPass = classifyBlastBandPasses(c2dMixed.ops);
      expect(c2dMixed.nanCount, 'blastBands Canvas2D: 0 NaN').toBe(0);
      expect(c2dMixed.outOfRangeAlphaCount, 'blastBands Canvas2D: alpha in [0,1]').toBe(0);
      expect(c2dMixed.zeroAlphaDrawCount, 'blastBands Canvas2D: 0 alpha===0 draws').toBe(0);
      expect(c2dMixed.orphanFillStyles, 'blastBands Canvas2D: 0 orphan fillStyle').toBe(0);
      expect(Math.max(...c2dPass.trailOrders)).toBeLessThan(Math.min(...c2dPass.darkOrders));
      expect(Math.max(...c2dPass.darkOrders)).toBeLessThan(Math.min(...c2dPass.fgOrders));
      expect(
        serializeOps(c2dMixed.ops),
        'blastBands Canvas2D: adversarial corrupted bands emit ZERO extra ops vs clean band',
      ).toBe(serializeOps(c2dClean.ops));

      // FastWebGLGraphicsBatch: 0 SEG_LEGACY & 0 strokePath
      const fastFx = makeInstalledFastBatch();
      s.fxGfx = fastFx;
      seedValidPlusAdversarial();
      s.renderWorld(1);
      const batchStats = getFastWebGLGraphicsBatchStats(fastFx);
      expect(batchStats).not.toBeNull();
      expect(batchStats!.hasFastSeg).toBe(true);
      expect(batchStats!.hasLegacySeg).toBe(false);
      expect(fastFx.strokePathCalls).toBe(0);
    });
  });

  describe('[R120-3 · P1] reducedMotion Fail-Closed Parity across blastBands, slagMineBlastFxPool & drawTurretMuzzleFlash', () => {
    it('(a) blastBands matches exact Flash-OFF calm parity under accessibility.reducedMotion, prefersReducedMotion, flashEnabled=false, and non-finite flashIntensity (WebGL + Canvas2D)', () => {
      const { s } = mountCleanScene();

      const clearBands = (): void => {
        for (let i = 0; i < s.blastBands.length; i += 1) {
          s.blastBands[i]!.active = false;
        }
      };
      const seedBands = (): void => {
        clearBands();
        const b0 = s.blastBands[0]!;
        b0.active = true;
        b0.leftX = ROAD_LEFT;
        b0.rightX = ROAD_RIGHT;
        b0.startY = DEFENSE_LINE_Y;
        b0.endY = 360;
        b0.elapsedMs = 120;
        b0.lifeMs = 340;
        b0.bright = true;

        const b1 = s.blastBands[1]!;
        b1.active = true;
        b1.leftX = ROAD_LEFT;
        b1.rightX = ROAD_RIGHT;
        b1.startY = TOP_ENGAGE_Y + 30;
        b1.endY = 440;
        b1.elapsedMs = 95;
        b1.lifeMs = 340;
        b1.bright = false;
      };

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
      ];

      for (const modeName of ['WebGL', 'Canvas2D'] as const) {
        const makeGfx = () => (modeName === 'WebGL' ? makeWebGL(s) : makeCanvas2D(s));

        // Baseline: Flash-OFF calm
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
        s.fxGfx = makeGfx();
        const offRes = captureIsolatedWorldFx(s, seedBands, clearBands);
        const offSnap = serializeOps(offRes.ops);
        expect(offRes.ops.some((op) => op.color === 0xfff7ed || op.color === 0xfef08a || op.color === 0xff6b1a)).toBe(false);

        // Positive control: Flash-ON 100% emits incandescent orange/yellow/white flash layers
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.fxGfx = makeGfx();
        const onRes = captureIsolatedWorldFx(s, seedBands, clearBands);
        expect(onRes.ops.some((op) => op.color === 0xfff7ed), `${modeName} Flash-ON emits white front`).toBe(true);
        expect(onRes.ops.some((op) => op.color === 0xfef08a), `${modeName} Flash-ON emits yellow core`).toBe(true);
        expect(onRes.ops.some((op) => op.color === 0xff6b1a), `${modeName} Flash-ON emits orange flare`).toBe(true);

        // All fail-closed modes MUST match Flash-OFF calm parity bit-for-bit
        for (const fc of failClosedModes) {
          fc.apply();
          s.fxGfx = makeGfx();
          const res = captureIsolatedWorldFx(s, seedBands, clearBands);
          const pass = classifyBlastBandPasses(res.ops);
          expect(res.nanCount, `blastBands ${modeName} ${fc.label}: 0 NaN`).toBe(0);
          expect(res.orphanFillStyles, `blastBands ${modeName} ${fc.label}: 0 orphan fillStyle`).toBe(0);
          if (modeName === 'WebGL') {
            expect(res.strokePathCalls, `blastBands WebGL ${fc.label}: 0 strokePath`).toBe(0);
          }
          expect(
            res.ops.some((op) => op.color === 0xfff7ed || op.color === 0xfef08a || op.color === 0xff6b1a),
            `blastBands ${modeName} ${fc.label}: 0 incandescent flash layers`,
          ).toBe(false);
          expect(Math.max(...pass.trailOrders)).toBeLessThan(Math.min(...pass.darkOrders));
          expect(Math.max(...pass.darkOrders)).toBeLessThan(Math.min(...pass.fgOrders));
          expect(
            serializeOps(res.ops),
            `blastBands ${modeName} ${fc.label}: exact Flash-OFF parity`,
          ).toBe(offSnap);
        }
      }
    });

    it('(b) slagMineBlastFxPool matches exact Flash-OFF steady calm parity under accessibility.reducedMotion, prefersReducedMotion, flashEnabled=false, and non-finite flashIntensity (WebGL + Canvas2D)', () => {
      const { s } = mountCleanScene();

      const clearPool = (): void => {
        for (let i = 0; i < s.slagMineBlastFxPool.length; i += 1) {
          s.slagMineBlastFxPool[i]!.active = false;
        }
      };
      const seedMixed = (): void => {
        clearPool();
        const s0 = s.slagMineBlastFxPool[0]!;
        s0.active = true;
        s0.x = 260;
        s0.y = 420;
        s0.radiusPx = 76;
        s0.remainingMs = 260;
        s0.lifeMs = 340;
        s0.empowered = false;
        s0.seed = 11;
        s0.bright = false;

        const s1 = s.slagMineBlastFxPool[1]!;
        s1.active = true;
        s1.x = 270;
        s1.y = 430;
        s1.radiusPx = 88;
        s1.remainingMs = 280;
        s1.lifeMs = 340;
        s1.empowered = true;
        s1.seed = 42;
        s1.bright = true;

        const s2 = s.slagMineBlastFxPool[2]!;
        s2.active = true;
        s2.x = 275;
        s2.y = 435;
        s2.radiusPx = 80;
        s2.remainingMs = 220;
        s2.lifeMs = 340;
        s2.empowered = false;
        s2.seed = 133;
        s2.bright = true;
      };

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
      ];

      for (const modeName of ['WebGL', 'Canvas2D'] as const) {
        const makeGfx = () => (modeName === 'WebGL' ? makeWebGL(s) : makeCanvas2D(s));

        // Baseline: Flash-OFF calm steady colors (0xe89c44 / 0xed943c / 0xf0a848)
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
        s.fxGfx = makeGfx();
        const offRes = captureIsolatedWorldFx(s, seedMixed, clearPool);
        const offSnap = serializeOps(offRes.ops);
        expect(offRes.ops.some((op) => op.color === 0xffd47a || op.color === 0xffbe5c || op.color === 0xffe8a0)).toBe(false);

        // Positive control: Flash-ON 100% emits high-flash boosted colors
        s.prefersReducedMotion = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
        s.fxGfx = makeGfx();
        const onRes = captureIsolatedWorldFx(s, seedMixed, clearPool);
        expect(onRes.ops.some((op) => op.color === 0xffd47a), `${modeName} Flash-ON emits 0xffd47a ring`).toBe(true);
        expect(onRes.ops.some((op) => op.color === 0xffe8a0), `${modeName} Flash-ON emits 0xffe8a0 sparks`).toBe(true);

        for (const fc of failClosedModes) {
          fc.apply();
          s.fxGfx = makeGfx();
          const res = captureIsolatedWorldFx(s, seedMixed, clearPool);
          const stats = countDarkAfterBright(res.ops);
          expect(res.nanCount, `slagMineBlast ${modeName} ${fc.label}: 0 NaN`).toBe(0);
          expect(res.orphanFillStyles, `slagMineBlast ${modeName} ${fc.label}: 0 orphan fillStyle`).toBe(0);
          if (modeName === 'WebGL') {
            expect(res.strokePathCalls, `slagMineBlast WebGL ${fc.label}: 0 strokePath`).toBe(0);
          }
          expect(stats.darkAfterBright, `slagMineBlast ${modeName} ${fc.label}: darkAfterBright === 0`).toBe(0);
          expect(
            res.ops.some((op) => op.color === 0xffd47a || op.color === 0xffbe5c || op.color === 0xffe8a0),
            `slagMineBlast ${modeName} ${fc.label}: 0 high-flash colors`,
          ).toBe(false);
          expect(
            serializeOps(res.ops),
            `slagMineBlast ${modeName} ${fc.label}: exact Flash-OFF parity`,
          ).toBe(offSnap);
        }
      }
    });

    it('(c) drawTurret muzzle flash routes through turretFi/!reducedMotion so RM never emits 0xffffff@0.96 / 0xfde047 bursts and matches Flash-OFF parity across all 6 deliveries (normal + redline, WebGL + Canvas2D)', () => {
      const { s } = mountCleanScene();

      const renderMuzzle = (
        delivery: TurretDelivery,
        inRedline: boolean,
        bright: boolean,
        modeName: 'WebGL' | 'Canvas2D',
      ) => {
        (s.sim.turret.spec as { delivery: TurretDelivery }).delivery = delivery;
        s.muzzleFlash = {
          x: TURRET_X,
          y: s.sim.turret.y - 34,
          angle: -Math.PI / 2,
          remainingMs: 52,
          totalMs: 52,
          inRedline,
          bright,
        };
        const wg = modeName === 'WebGL' ? makeWebGL(s) : makeCanvas2D(s);
        const fg = modeName === 'WebGL' ? makeWebGL(s) : makeCanvas2D(s);
        s.drawTurret(wg, fg, -Math.PI / 2, 0, 1, false);
        return { wg, fg };
      };

      const rmModes: ReadonlyArray<{ readonly label: string; readonly apply: () => void }> = [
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
      ];

      for (const delivery of TURRET_DELIVERIES) {
        for (const inRedline of [false, true] as const) {
          for (const modeName of ['WebGL', 'Canvas2D'] as const) {
            // Baseline Flash-OFF
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
            const off = renderMuzzle(delivery, inRedline, true, modeName);
            const offSnap = serializeOps(off.fg.ops);
            const offStats = countDarkAfterBright(off.fg.ops);
            expect(offStats.darkCount, `${delivery} rl=${inRedline} ${modeName} Flash-OFF has backing`).toBeGreaterThan(0);
            expect(offStats.brightCount, `${delivery} rl=${inRedline} ${modeName} Flash-OFF has ember`).toBeGreaterThan(0);
            expect(offStats.darkAfterBright, `${delivery} rl=${inRedline} ${modeName} Flash-OFF 2-Pass`).toBe(0);

            // Positive control Flash-ON 100% emits core burst (0xffffff normal, 0xfde047 redline)
            s.prefersReducedMotion = false;
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
            const on = renderMuzzle(delivery, inRedline, true, modeName);
            const coreHex = inRedline ? 0xfde047 : 0xffffff;
            expect(
              on.fg.ops.some((op) => op.color === coreHex && op.alpha > 0.9),
              `${delivery} rl=${inRedline} ${modeName} Flash-ON positive control emits ${coreHex.toString(16)}@0.96 core`,
            ).toBe(true);

            // ReducedMotion & non-finite modes MUST suppress core burst and match Flash-OFF bit-for-bit
            for (const rm of rmModes) {
              rm.apply();
              const res = renderMuzzle(delivery, inRedline, true, modeName);
              const stats = countDarkAfterBright(res.fg.ops);
              expect(res.fg.nanCount, `${delivery} rl=${inRedline} ${modeName} ${rm.label}: 0 NaN`).toBe(0);
              expect(res.fg.outOfRangeAlphaCount, `${delivery} rl=${inRedline} ${modeName} ${rm.label}: alpha in [0,1]`).toBe(0);
              expect(res.fg.zeroAlphaDrawCount, `${delivery} rl=${inRedline} ${modeName} ${rm.label}: 0 alpha===0`).toBe(0);
              expect(
                res.fg.fillStyles.filter((st) => st.drawCount === 0).length,
                `${delivery} rl=${inRedline} ${modeName} ${rm.label}: 0 orphan fillStyle`,
              ).toBe(0);
              if (modeName === 'WebGL') {
                expect(res.fg.strokePathCalls, `${delivery} rl=${inRedline} WebGL ${rm.label}: 0 strokePath`).toBe(0);
              }
              expect(
                res.fg.ops.some((op) => op.color === 0xffffff || op.color === 0xfde047),
                `${delivery} rl=${inRedline} ${modeName} ${rm.label}: 0 full-white/redline flash core burst`,
              ).toBe(false);
              expect(stats.darkAfterBright, `${delivery} rl=${inRedline} ${modeName} ${rm.label}: darkAfterBright === 0`).toBe(0);
              expect(
                serializeOps(res.fg.ops),
                `${delivery} rl=${inRedline} ${modeName} ${rm.label}: exact Flash-OFF parity`,
              ).toBe(offSnap);
            }
          }
        }
      }

      // Throttled (!bright) under RM keeps unbacked <= 0.14 parity
      s.prefersReducedMotion = true;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
      const thr = renderMuzzle('rapid_stream', false, false, 'WebGL');
      expect(thr.fg.ops.some((op) => op.color === 0x0d1015)).toBe(false);
      expect(thr.fg.ops.some((op) => op.color === 0xffffff)).toBe(false);
      expect(thr.fg.ops.every((op) => op.color === 0xd99226 && op.alpha <= 0.14 + 1e-6)).toBe(true);
    });
  });

  describe('[R120-4 · P2] World breachFlash breachFlashPeakScale > 0 Symmetry with HUD & Defense-Line Proximity Cue', () => {
    it('falls through cleanly to defense-line proximity cue when breachFlashMs > 0 but breachFlashPeakScale <= 0 / NaN / Infinity (WebGL + Canvas2D + FastBatch)', () => {
      const { s } = mountCleanScene();
      s.sim.phase = 'combat';
      s.sim.ashers = [makeCloseThreatAsher(901, 270, DEFENSE_LINE_Y - 28)];
      s.renderInterp.snap(s.sim);
      s.visualTimeMs = 150;

      for (const [a11yLabel, fOn, fInt, a11yRm, prefRm] of [
        ['Flash-ON 100%', true, 1.0, false, false],
        ['Flash-OFF 0%', false, 0, false, false],
        ['ReducedMotion (a11y)', true, 1.0, true, false],
        ['ReducedMotion (pref)', true, 1.0, false, true],
      ] as const) {
        s.prefersReducedMotion = prefRm;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: fOn,
          flashIntensity: fInt,
          reducedMotion: a11yRm,
        };

        for (const modeName of ['WebGL', 'Canvas2D'] as const) {
          const makeGfx = () => (modeName === 'WebGL' ? makeWebGL(s) : makeCanvas2D(s));

          // Baseline: breachFlashMs = 0 -> proximity cue active, no breach overlays
          s.breachFlashMs = 0;
          s.breachFlashTotalMs = 260;
          s.breachFlashPeakScale = 1;
          s.fxGfx = makeGfx();
          s.hudGfx = makeGfx();
          s.renderWorld(1);
          s.renderHud();
          const baseFx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          const baseHud = s.hudGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          expect(
            s.defenseLineThreatScratch.count,
            `${a11yLabel} ${modeName} baseline: proximity cue detects close asher`,
          ).toBeGreaterThan(0);
          expect(baseFx.ops.length, `${a11yLabel} ${modeName} baseline: proximity cue emits ops`).toBeGreaterThan(0);
          const baseFxSnap = serializeOps(baseFx.ops);
          const baseHudSnap = serializeOps(baseHud.ops);

          // Positive control: breachFlashMs = 260, breachFlashPeakScale = 1 -> world + HUD breach active, proximity cue yielded
          s.breachFlashMs = 260;
          s.breachFlashTotalMs = 260;
          s.breachFlashPeakScale = 1;
          s.fxGfx = makeGfx();
          s.hudGfx = makeGfx();
          s.renderWorld(1);
          s.renderHud();
          const posFx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          const posHud = s.hudGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          expect(s.defenseLineThreatScratch.count, `${a11yLabel} ${modeName} positive breach resets threats`).toBe(0);
          expect(
            posFx.ops.some((op) => op.color === 0xfb923c || op.color === 0xf46060),
            `${a11yLabel} ${modeName} positive breach emits world defense-line strip`,
          ).toBe(true);
          expect(
            posHud.ops.some((op) => op.color === 0xf87171),
            `${a11yLabel} ${modeName} positive breach emits HUD breach frame`,
          ).toBe(true);

          // Symmetry check: breachFlashMs = 260 with non-positive / non-finite breachFlashPeakScale
          for (const badPeak of [0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
            s.breachFlashMs = 260;
            s.breachFlashTotalMs = 260;
            s.breachFlashPeakScale = badPeak;
            s.fxGfx = makeGfx();
            s.hudGfx = makeGfx();
            s.renderWorld(1);
            s.renderHud();
            const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
            const hud = s.hudGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;

            expect(fx.nanCount + hud.nanCount, `${a11yLabel} ${modeName} peak=${String(badPeak)}: 0 NaN`).toBe(0);
            expect(
              fx.outOfRangeAlphaCount + hud.outOfRangeAlphaCount,
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: alpha in [0,1]`,
            ).toBe(0);
            expect(
              fx.zeroAlphaDrawCount + hud.zeroAlphaDrawCount,
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: 0 alpha===0 draws`,
            ).toBe(0);
            expect(
              fx.fillStyles.filter((st) => st.drawCount === 0).length,
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: 0 orphan fx fillStyle`,
            ).toBe(0);
            if (modeName === 'WebGL') {
              expect(fx.strokePathCalls, `${a11yLabel} WebGL peak=${String(badPeak)}: 0 strokePath`).toBe(0);
            }
            expect(
              s.defenseLineThreatScratch.count,
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: proximity cue NOT swallowed`,
            ).toBeGreaterThan(0);
            expect(
              fx.ops.some((op) => op.color === 0xef4444 || op.color === 0xfb923c || op.color === 0xf46060),
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: 0 leaked world breach wash/strip`,
            ).toBe(false);
            expect(
              hud.ops.some((op) => op.color === 0xf87171 || op.color === 0xfca5a5),
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: 0 leaked HUD breach frame`,
            ).toBe(false);
            expect(
              serializeOps(fx.ops),
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: world fxGfx matches proximity-cue baseline`,
            ).toBe(baseFxSnap);
            expect(
              serializeOps(hud.ops),
              `${a11yLabel} ${modeName} peak=${String(badPeak)}: hudGfx matches non-breach baseline`,
            ).toBe(baseHudSnap);
          }
        }
      }

      // FastWebGLGraphicsBatch check when falling through to proximity cue
      s.prefersReducedMotion = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
      s.breachFlashMs = 260;
      s.breachFlashPeakScale = 0;
      const fastFx = makeInstalledFastBatch();
      s.fxGfx = fastFx;
      s.renderWorld(1);
      const batchStats = getFastWebGLGraphicsBatchStats(fastFx);
      expect(batchStats).not.toBeNull();
      expect(batchStats!.hasFastSeg).toBe(true);
      expect(batchStats!.hasLegacySeg).toBe(false);
      expect(fastFx.strokePathCalls).toBe(0);
    });
  });
});
