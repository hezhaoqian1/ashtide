import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BossDeathFxController,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossDeathProfileOverride,
  type BossDeathRoadBounds,
  type BossDeathStepFeedback,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import type {
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
} from '../src/render/ashlingVisuals.ts';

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

function createMockPipeline(vertexCapacity = 16384): MockPipeline {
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

function opCenterX(op: RecordedOp): number {
  return (op.minX + op.maxX) * 0.5;
}

function opCenterY(op: RecordedOp): number {
  return (op.minY + op.maxY) * 0.5;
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

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  bright: boolean;
  highPriority: boolean;
  elapsedMs: number;
  lifeMs: number;
  spawnSeq: number;
  renderColorHint?: number;
}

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
  clipToHighway?: boolean;
  bright?: boolean;
  renderColorHint?: number;
}

interface OverkillRingSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  angle: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface EmberBurstSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  charges: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface BankshotSparkSlot {
  active: boolean;
  x: number;
  y: number;
  side: 'left' | 'right';
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface ArcChainSlot {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  viaPylon: boolean;
  stormPylon: boolean;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface BulwarkSlamSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface FuelAirSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface QuenchConeSlot {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  rangePx: number;
  halfAngleRad: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface FurnaceBlastSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  stacks: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface ResonanceCraterSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface CapacitorStrikeSlot {
  active: boolean;
  x: number;
  y: number;
  groundRadiusPx: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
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
  aimX: number;
  aimY: number;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  aegisDischargeFlashMs: number;
  aegisDischargeFlashBright: boolean;
  overheatUnlockReticleMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  bossDeathFx: BossDeathFxController;
  bossDeathFxSecondary: BossDeathFxController;
  lastBossDeathFeedback: BossDeathStepFeedback | null;
  lastBossDeathFeedbackSecondary: BossDeathStepFeedback | null;
  bossDeathCompositeFlashAlpha: number;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  overkillRingFxPool: OverkillRingSlot[];
  emberBurstFxPool: EmberBurstSlot[];
  bankshotSparkFxPool: BankshotSparkSlot[];
  arcChainFxPool: ArcChainSlot[];
  bulwarkSlamFxPool: BulwarkSlamSlot[];
  fuelAirFxPool: FuelAirSlot[];
  quenchConeFxPool: QuenchConeSlot[];
  furnaceBlastFxPool: FurnaceBlastSlot[];
  resonanceCraterFxPool: ResonanceCraterSlot[];
  capacitorStrikeFxPool: CapacitorStrikeSlot[];
  ashlingShatterPool: AshlingShieldShatterPool;
  ashlingAuraCollapsePool: AshlingAuraCollapsePool;
  renderInterp: { snap: (sim: SimState) => void };
  resetTransientWorldFxPools: () => void;
  resetExpansionFxPools: () => void;
  resetBossDeathFxState: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    effDtMs: number,
    rawDtMs: number,
    rawHitstopDeltaMs: number,
    safeStrobeDtMs: number,
    controllerStrobeDtMs: number,
  ) => void;
  cycleFlashAccessibility: () => void;
  recordFrameShake: (
    magnitude: number,
    angleRad: number,
    durationMs: number,
    heavy?: boolean,
  ) => void;
  drawBossDeathExplosions: (
    fx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst,
    flashVisible: boolean,
  ) => void;
  spawnBossInterruptRecoilTrail: (
    bossId: number,
    x: number,
    fromY: number,
    toY: number,
    radius: number,
    accentHex: number,
    durationMs?: number,
  ) => void;
  clearBossInterruptRecoilTrails: () => void;
  drawBossInterruptRecoilTrails: (
    g: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst,
    flashVisible: boolean,
    flashIntensity: number,
    assumeBossBar?: boolean,
  ) => void;
  renderWorld: (alpha: number) => void;
}

const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: TOP_ENGAGE_Y,
  bottom: DEFENSE_LINE_Y,
};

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
  s.aimX = 270;
  s.aimY = 360;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.breachFlashMs = 0;
  s.breachFlashTotalMs = 260;
  s.breachFlashPeakScale = 1;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeFlashBright = false;
  s.overheatUnlockReticleMs = 0;
  s.muzzleFlash.remainingMs = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: true,
    shakeIntensity: 1.0,
    reducedMotion: false,
  };
  s.resetTransientWorldFxPools();
  s.resetExpansionFxPools();
  s.resetBossDeathFxState();
  s.ashlingShatterPool.reset();
  s.ashlingAuraCollapsePool.reset();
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
  const pipeline = createMockPipeline(16384);
  const gfx = new MockFastBatchGraphics(pipeline);
  expect(
    installFastWebGLGraphicsBatch(
      gfx as unknown as Parameters<typeof installFastWebGLGraphicsBatch>[0],
    ),
  ).toBe(true);
  return gfx;
}

function makeBossKillEvent(
  id: number,
  kind: 'tidebringer-breachfang' | 'tidebringer-veilcaster' | 'tidebringer-ashencrown',
  x: number,
  y: number,
  radius: number,
): SimEvent {
  return {
    type: 'kill',
    targetId: id,
    kind,
    x,
    y,
    radius,
    isBoss: true,
    isElite: false,
    ashDrop: 50,
    overkillDamage: 0,
  } as unknown as SimEvent;
}

function captureIsolatedWorldFx(
  s: SceneInternals,
  setupActive: () => void,
  clearActive: () => void,
): {
  readonly ops: readonly RecordedOp[];
  readonly strokePathCalls: number;
  readonly nanCount: number;
  readonly outOfRangeAlphaCount: number;
} {
  const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  const world = s.worldGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  clearActive();
  world.clear();
  fx.clear();
  s.renderWorld(1);
  const baseOps = [...fx.ops];

  setupActive();
  world.clear();
  fx.clear();
  s.renderWorld(1);
  const fullOps = [...fx.ops];
  const strokePathCalls = fx.strokePathCalls;
  const nanCount = fx.nanCount;
  const outOfRangeAlphaCount = fx.outOfRangeAlphaCount;
  clearActive();

  return {
    ops: diffAddedOps(baseOps, fullOps),
    strokePathCalls,
    nanCount,
    outOfRangeAlphaCount,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('[#63O-6 R2 / R109 + R122-3] Lean RM Fail-Closed Parity (BossDeathFX + Scene Combat FX) & Reticle Pass-1 Hoist', () => {
  describe('[R109-P1-1A] BossDeathFxController reducedMotion fail-closed parity', () => {
    it('suppresses detonation flash, coreGlow, and shake identically to Flash-OFF + Shake-OFF across triggerBossDeath (default & profile), update stages, and syncAccessibility', () => {
      const rmA11y: AccessibilitySettings = {
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: true,
        shakeIntensity: 1.0,
        reducedMotion: true,
      };
      const offA11y: AccessibilitySettings = {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      const onA11y: AccessibilitySettings = {
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: true,
        shakeIntensity: 1.0,
        reducedMotion: false,
      };

      const profiles: ReadonlyArray<BossDeathProfileOverride | undefined> = [
        undefined,
        {
          detonationTimestampsMs: [0, 120, 240, 360, 480],
          scrapCount: 44,
          smokeCount: 18,
          primaryCoreColorFlash: 0xfef08a,
          secondaryShockColorFlash: 0xffb454,
        },
      ];

      for (let pIdx = 0; pIdx < profiles.length; pIdx += 1) {
        const profile = profiles[pIdx];
        const tag = profile === undefined ? 'default' : 'profile';
        const fxRm = new BossDeathFxController();
        const fxOff = new BossDeathFxController();
        const fxOn = new BossDeathFxController();

        fxRm.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 109001 + pIdx, rmA11y, profile);
        fxOff.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 109001 + pIdx, offA11y, profile);
        fxOn.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 109001 + pIdx, onA11y, profile);

        // Immediate Stage 0 spawn (t=0ms) must already be RM fail-closed
        const rmBlasts0 = fxRm.getActiveExplosionsView();
        const offBlasts0 = fxOff.getActiveExplosionsView();
        const onBlasts0 = fxOn.getActiveExplosionsView();
        expect(rmBlasts0.length, `${tag}: Stage 0 blast active`).toBeGreaterThan(0);
        expect(rmBlasts0[0]!.flashAlpha, `${tag}: Stage 0 RM flashAlpha === 0`).toBe(0);
        expect(rmBlasts0[0]!.coreColor, `${tag}: Stage 0 RM coreColor matches Flash-OFF`).toBe(
          offBlasts0[0]!.coreColor,
        );
        expect(rmBlasts0[0]!.outerColor, `${tag}: Stage 0 RM outerColor matches Flash-OFF`).toBe(
          offBlasts0[0]!.outerColor,
        );
        expect(onBlasts0[0]!.flashAlpha, `${tag}: non-RM negative control > 0`).toBeGreaterThan(0);

        const rmRings0 = fxRm.getActiveRingsView();
        const onRings0 = fxOn.getActiveRingsView();
        expect(rmRings0[0]!.isNonFlashSilhouette, `${tag}: Stage 0 ring non-flash under RM`).toBe(
          true,
        );
        expect(rmRings0[0]!.color).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
        expect(onRings0[0]!.isNonFlashSilhouette).toBe(false);

        // Step through all staggered detonation stages (0..640ms)
        let maxRmShake = 0;
        let maxOnShake = 0;
        let maxRmCoreGlow = 0;
        let maxOnCoreGlow = 0;
        for (let step = 0; step < 40; step += 1) {
          const fbRm = fxRm.update(16, rmA11y);
          const fbOff = fxOff.update(16, offA11y);
          const fbOn = fxOn.update(16, onA11y);

          maxRmShake = Math.max(maxRmShake, fbRm.shakeMagnitude, fbRm.shakeImpulse);
          maxOnShake = Math.max(maxOnShake, fbOn.shakeMagnitude, fbOn.shakeImpulse);
          maxRmCoreGlow = Math.max(maxRmCoreGlow, fbRm.coreGlowAlpha);
          maxOnCoreGlow = Math.max(maxOnCoreGlow, fbOn.coreGlowAlpha);

          expect(fbRm.coreGlowAlpha, `${tag} step=${step}: RM coreGlowAlpha === 0`).toBe(0);
          expect(fbRm.shakeMagnitude, `${tag} step=${step}: RM shakeMagnitude === 0`).toBe(0);
          expect(fbRm.shakeImpulse, `${tag} step=${step}: RM shakeImpulse === 0`).toBe(0);
          expect(fbRm.nonFlashCueAlpha).toBeCloseTo(fbOff.nonFlashCueAlpha, 6);
          expect(fbRm.originCueColor).toBe(fbOff.originCueColor);

          for (const b of fxRm.getActiveExplosionsView()) {
            expect(b.flashAlpha, `${tag} step=${step}: blast flashAlpha === 0 under RM`).toBe(0);
          }
          for (const r of fxRm.getActiveRingsView()) {
            expect(r.isNonFlashSilhouette, `${tag} step=${step}: ring non-flash under RM`).toBe(
              true,
            );
          }
          for (const sm of fxRm.getActiveSmokeView()) {
            expect(
              sm.emberAlpha,
              `${tag} step=${step}: smoke emberAlpha <= 0.30 under RM`,
            ).toBeLessThanOrEqual(0.3 + 1e-6);
          }
        }
        expect(maxRmShake).toBe(0);
        expect(maxRmCoreGlow).toBe(0);
        expect(maxOnShake).toBeGreaterThan(0);
        expect(maxOnCoreGlow).toBeGreaterThan(0);
      }

      // syncAccessibility(rmA11y) mid-sequence clamps live Flash-ON visuals immediately
      const fxMid = new BossDeathFxController();
      fxMid.triggerBossDeath(270, 360, 44, ROAD_BOUNDS, 109002, onA11y);
      const fbBefore = fxMid.update(20, onA11y);
      expect(fbBefore.coreGlowAlpha).toBeGreaterThan(0.1);
      const fbAfter = fxMid.syncAccessibility(rmA11y);
      expect(fbAfter.coreGlowAlpha).toBe(0);
      expect(fbAfter.nonFlashCueAlpha).toBeGreaterThan(0.1);
      expect(fxMid.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
      expect(fxMid.getActiveRingsView()[0]!.isNonFlashSilhouette).toBe(true);
    });
  });

  describe('[R109-P1-1B] AshtideScene BossDeathFx & #412 drawBossDeathExplosions RM parity integration', () => {
    it('keeps Boss death trigger/update/hitstop/cycleFlash and #412 drawBossDeathExplosions RM fail-closed via BOTH RM pathways (WebGL + Canvas2D)', () => {
      const rmModes = [
        { label: 'accessibility.reducedMotion', prefers: false, a11yRm: true },
        { label: 'prefersReducedMotion', prefers: true, a11yRm: false },
      ] as const;

      for (const backend of ['webgl', 'canvas2d'] as const) {
        for (const rm of rmModes) {
          const { s } = mountCleanScene();
          s.worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
          s.fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
          s.sim.tide = 10;
          s.sim.phase = 'combat';
          s.prefersReducedMotion = rm.prefers;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1.0,
            shakeEnabled: true,
            shakeIntensity: 1.0,
            reducedMotion: rm.a11yRm,
          };

          const shakeSpy = vi.spyOn(s, 'recordFrameShake');
          s.consumeSimEvents([makeBossKillEvent(109101, 'tidebringer-breachfang', 270, 360, 44)]);
          expect(s.bossDeathFx.isActive()).toBe(true);
          expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
          expect(s.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);

          // Advance through all secondary detonation triggers (combat + hitstop sync)
          shakeSpy.mockClear();
          for (let step = 0; step < 12; step += 1) {
            s.updateVisualEffects(40, 40, 0, 40, 40);
          }
          // Hitstop freeze (effDtMs === 0) resync must also keep coreGlowAlpha === 0
          s.updateVisualEffects(0, 16, 16, 16, 16);
          expect(
            shakeSpy,
            `${backend}/${rm.label}: 0 secondary Boss death shakes under RM`,
          ).toHaveBeenCalledTimes(0);
          expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
          expect(s.bossDeathFx.getActiveExplosionsView().every((b) => b.flashAlpha === 0)).toBe(
            true,
          );

          // Direct drawBossDeathExplosions(fx, true) under RM must emit ZERO 0xfef08a coreGlow & ZERO 0xfbbf24 Flash-ON rim
          const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          fx.clear();
          s.drawBossDeathExplosions(fx, true);
          expect(
            fx.ops.some((op) => op.color === 0xfef08a),
            `${backend}/${rm.label}: 0 supernova coreGlow`,
          ).toBe(false);
          expect(
            fx.ops.some((op) => op.color === 0xfbbf24),
            `${backend}/${rm.label}: 0 Flash-ON gold rim`,
          ).toBe(false);
          expect(
            fx.ops.some((op) => op.color === 0x3b2f26),
            `${backend}/${rm.label}: Flash-OFF char base drawn`,
          ).toBe(true);
          expect(s.bossDeathCompositeFlashAlpha).toBe(0);
          expect(fx.nanCount).toBe(0);
          expect(fx.outOfRangeAlphaCount).toBe(0);
          if (backend === 'webgl') {
            expect(fx.strokePathCalls).toBe(0);
          }

          // cycleFlashAccessibility() under RM must never leak coreGlowAlpha > 0
          s.cycleFlashAccessibility();
          expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
        }
      }

      // Negative control (non-RM Flash-ON): supernova coreGlow, gold rim & secondary shake all active
      const { s: sCtrl } = mountCleanScene();
      sCtrl.sim.tide = 10;
      sCtrl.sim.phase = 'combat';
      sCtrl.prefersReducedMotion = false;
      sCtrl.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: true,
        shakeIntensity: 1.0,
        reducedMotion: false,
      };
      const ctrlShakeSpy = vi.spyOn(sCtrl, 'recordFrameShake');
      sCtrl.consumeSimEvents([makeBossKillEvent(109102, 'tidebringer-breachfang', 270, 360, 44)]);
      ctrlShakeSpy.mockClear();
      sCtrl.updateVisualEffects(150, 150, 0, 150, 150);
      expect(ctrlShakeSpy.mock.calls.length).toBeGreaterThan(0);
      const ctrlFx = sCtrl.fxGfx as MockWebGLGraphicsInst;
      ctrlFx.clear();
      sCtrl.drawBossDeathExplosions(ctrlFx, true);
      expect(ctrlFx.ops.some((op) => op.color === 0xfef08a)).toBe(true);
      expect(ctrlFx.ops.some((op) => op.color === 0xfbbf24)).toBe(true);
    });
  });

  describe('[R109-P1-1C + R122-3] renderWorld 14 combat FX pools & #49 aegisDischarge RM fail-closed parity', () => {
    it('routes impactRings, all 10 Batch 1/2A/2B pools, ashlingShatterPool, ashlingAuraCollapsePool, particles (spark/steam/shard) & #49 aegisDischarge to exact Flash-OFF parity under BOTH RM pathways (WebGL + Canvas2D)', () => {
      interface PoolSpec {
        readonly name: string;
        readonly setup: (s: SceneInternals) => void;
        readonly clear: (s: SceneInternals) => void;
      }

      const poolSpecs: readonly PoolSpec[] = [
        {
          name: 'impactRings',
          setup: (s) => {
            const r = s.impactRings[0]!;
            r.active = true;
            r.x = 270;
            r.y = 360;
            r.startRadius = 10;
            r.endRadius = 48;
            r.color = 0xef4444;
            r.alpha = 0.9;
            r.bright = true;
            r.highPriority = true;
            r.elapsedMs = 40;
            r.lifeMs = 240;
            r.spawnSeq = 1;
            r.renderColorHint = undefined;
          },
          clear: (s) => {
            for (const r of s.impactRings) r.active = false;
          },
        },
        {
          name: 'overkillRingFxPool',
          setup: (s) => {
            const e = s.overkillRingFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 360;
            e.radius = 52;
            e.angle = 0.4;
            e.bright = true;
            e.remainingMs = 180;
            e.lifeMs = 260;
          },
          clear: (s) => {
            for (const e of s.overkillRingFxPool) e.active = false;
          },
        },
        {
          name: 'emberBurstFxPool',
          setup: (s) => {
            const e = s.emberBurstFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 360;
            e.radius = 58;
            e.charges = 3;
            e.bright = true;
            e.seed = 42;
            e.remainingMs = 190;
            e.lifeMs = 280;
          },
          clear: (s) => {
            for (const e of s.emberBurstFxPool) e.active = false;
          },
        },
        {
          name: 'bankshotSparkFxPool',
          setup: (s) => {
            const e = s.bankshotSparkFxPool[0]!;
            e.active = true;
            e.x = ROAD_LEFT + 6;
            e.y = 360;
            e.side = 'left';
            e.bright = true;
            e.seed = 17;
            e.remainingMs = 160;
            e.lifeMs = 220;
          },
          clear: (s) => {
            for (const e of s.bankshotSparkFxPool) e.active = false;
          },
        },
        {
          name: 'arcChainFxPool',
          setup: (s) => {
            const e = s.arcChainFxPool[0]!;
            e.active = true;
            e.fromX = 220;
            e.fromY = 340;
            e.toX = 330;
            e.toY = 410;
            e.viaPylon = false;
            e.stormPylon = false;
            e.bright = true;
            e.seed = 23;
            e.remainingMs = 170;
            e.lifeMs = 240;
          },
          clear: (s) => {
            for (const e of s.arcChainFxPool) e.active = false;
          },
        },
        {
          name: 'bulwarkSlamFxPool',
          setup: (s) => {
            const e = s.bulwarkSlamFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 420;
            e.radiusPx = 68;
            e.bright = true;
            e.remainingMs = 200;
            e.lifeMs = 280;
          },
          clear: (s) => {
            for (const e of s.bulwarkSlamFxPool) e.active = false;
          },
        },
        {
          name: 'fuelAirFxPool',
          setup: (s) => {
            const e = s.fuelAirFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 380;
            e.radiusPx = 74;
            e.bright = true;
            e.seed = 31;
            e.remainingMs = 210;
            e.lifeMs = 300;
          },
          clear: (s) => {
            for (const e of s.fuelAirFxPool) e.active = false;
          },
        },
        {
          name: 'quenchConeFxPool',
          setup: (s) => {
            const e = s.quenchConeFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 460;
            e.angle = -Math.PI * 0.5;
            e.rangePx = 120;
            e.halfAngleRad = 0.45;
            e.bright = true;
            e.seed = 19;
            e.remainingMs = 180;
            e.lifeMs = 260;
          },
          clear: (s) => {
            for (const e of s.quenchConeFxPool) e.active = false;
          },
        },
        {
          name: 'furnaceBlastFxPool',
          setup: (s) => {
            const e = s.furnaceBlastFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 360;
            e.radiusPx = 72;
            e.stacks = 4;
            e.seed = 55;
            e.bright = true;
            e.remainingMs = 200;
            e.lifeMs = 280;
          },
          clear: (s) => {
            for (const e of s.furnaceBlastFxPool) e.active = false;
          },
        },
        {
          name: 'resonanceCraterFxPool',
          setup: (s) => {
            const e = s.resonanceCraterFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 360;
            e.radiusPx = 76;
            e.seed = 67;
            e.bright = true;
            e.remainingMs = 210;
            e.lifeMs = 300;
          },
          clear: (s) => {
            for (const e of s.resonanceCraterFxPool) e.active = false;
          },
        },
        {
          name: 'capacitorStrikeFxPool',
          setup: (s) => {
            const e = s.capacitorStrikeFxPool[0]!;
            e.active = true;
            e.x = 270;
            e.y = 380;
            e.groundRadiusPx = 64;
            e.seed = 73;
            e.bright = true;
            e.remainingMs = 190;
            e.lifeMs = 280;
          },
          clear: (s) => {
            for (const e of s.capacitorStrikeFxPool) e.active = false;
          },
        },
        {
          name: 'ashlingShatterPool',
          setup: (s) => {
            s.ashlingShatterPool.reset();
            s.ashlingShatterPool.triggerShieldShatter(270, 360, 26);
          },
          clear: (s) => {
            s.ashlingShatterPool.reset();
          },
        },
        {
          name: 'ashlingAuraCollapsePool',
          setup: (s) => {
            s.ashlingAuraCollapsePool.reset();
            s.ashlingAuraCollapsePool.triggerAuraCollapse(270, 360, 96);
          },
          clear: (s) => {
            s.ashlingAuraCollapsePool.reset();
          },
        },
        {
          name: 'ashlingShatter+CollapseConcurrent',
          setup: (s) => {
            s.ashlingShatterPool.reset();
            s.ashlingAuraCollapsePool.reset();
            s.ashlingShatterPool.triggerShieldShatter(250, 360, 26);
            s.ashlingAuraCollapsePool.triggerAuraCollapse(290, 360, 96);
          },
          clear: (s) => {
            s.ashlingShatterPool.reset();
            s.ashlingAuraCollapsePool.reset();
          },
        },
        {
          name: 'particles(spark)',
          setup: (s) => {
            const p0 = s.particles[0]!;
            p0.active = true;
            p0.kind = 'spark';
            p0.x = 260;
            p0.y = 360;
            p0.vx = 140;
            p0.vy = -80;
            p0.size = 5;
            p0.color = 0xffffff;
            p0.alpha = 0.95;
            p0.elapsedMs = 30;
            p0.lifeMs = 220;
            p0.rotation = 0;
            p0.vRot = 0;
            p0.bright = true;
            p0.clipToHighway = true;
            p0.renderColorHint = undefined;
          },
          clear: (s) => {
            for (const p of s.particles) p.active = false;
          },
        },
        {
          name: 'particles(steam)',
          setup: (s) => {
            const p1 = s.particles[1]!;
            p1.active = true;
            p1.kind = 'steam';
            p1.x = 280;
            p1.y = 370;
            p1.vx = 0;
            p1.vy = -40;
            p1.size = 10;
            p1.color = 0xe2e8f0;
            p1.alpha = 0.85;
            p1.elapsedMs = 40;
            p1.lifeMs = 300;
            p1.rotation = 0;
            p1.vRot = 0;
            p1.bright = true;
            p1.renderColorHint = undefined;
          },
          clear: (s) => {
            for (const p of s.particles) p.active = false;
          },
        },
        {
          name: 'particles(shard)',
          setup: (s) => {
            const p2 = s.particles[2]!;
            p2.active = true;
            p2.kind = 'shard';
            p2.x = 300;
            p2.y = 360;
            p2.vx = 60;
            p2.vy = 40;
            p2.size = 8;
            p2.color = 0xffd84a;
            p2.alpha = 0.9;
            p2.elapsedMs = 30;
            p2.lifeMs = 260;
            p2.rotation = 0.4;
            p2.vRot = 2;
            p2.bright = true;
            p2.clipToHighway = true;
            p2.renderColorHint = undefined;
          },
          clear: (s) => {
            for (const p of s.particles) p.active = false;
          },
        },
        {
          name: 'drawTurret:#49 aegisDischarge',
          setup: (s) => {
            s.aegisDischargeFlashMs = 180;
            s.aegisDischargeFlashBright = true;
          },
          clear: (s) => {
            s.aegisDischargeFlashMs = 0;
            s.aegisDischargeFlashBright = false;
          },
        },
      ];

      const { s } = mountCleanScene();
      for (const backend of ['webgl', 'canvas2d'] as const) {
        s.worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);

        for (const spec of poolSpecs) {
          // 1. Flash-OFF baseline (reducedMotion = false)
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: false,
            flashIntensity: 0,
            reducedMotion: false,
          };
          const offCap = captureIsolatedWorldFx(
            s,
            () => spec.setup(s),
            () => spec.clear(s),
          );
          expect(offCap.ops.length, `${backend}/${spec.name}: Flash-OFF draws ops`).toBeGreaterThan(
            0,
          );

          // 2. Non-RM Flash-ON negative control must differ from Flash-OFF
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1.0,
            reducedMotion: false,
          };
          const onCap = captureIsolatedWorldFx(
            s,
            () => spec.setup(s),
            () => spec.clear(s),
          );
          expect(
            serializeOps(onCap.ops),
            `${backend}/${spec.name}: non-RM Flash-ON negative control differs from Flash-OFF`,
          ).not.toBe(serializeOps(offCap.ops));

          // 3. BOTH RM pathways with Flash-ON 100% must match Flash-OFF bit-for-bit
          for (const rm of [
            { label: 'accessibility.reducedMotion', prefers: false, a11yRm: true },
            { label: 'prefersReducedMotion', prefers: true, a11yRm: false },
          ] as const) {
            s.prefersReducedMotion = rm.prefers;
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: rm.a11yRm,
            };
            const rmCap = captureIsolatedWorldFx(
              s,
              () => spec.setup(s),
              () => spec.clear(s),
            );
            expect(rmCap.nanCount, `${backend}/${spec.name}/${rm.label}: 0 NaN`).toBe(0);
            expect(
              rmCap.outOfRangeAlphaCount,
              `${backend}/${spec.name}/${rm.label}: 0 out-of-range alpha`,
            ).toBe(0);
            if (backend === 'webgl') {
              expect(
                rmCap.strokePathCalls,
                `${backend}/${spec.name}/${rm.label}: 0 WebGL strokePath`,
              ).toBe(0);
            }
            expect(
              serializeOps(rmCap.ops),
              `${backend}/${spec.name}/${rm.label}: RM Flash-ON === Flash-OFF exact parity`,
            ).toBe(serializeOps(offCap.ops));
          }
        }
      }
    });
  });

  describe('[R109-P1-5] overheatUnlockReticleMs dark backing hoisted into reticle Pass-1', () => {
    it('emits 0 darkAfterBright across progress=0.15..0.90 & reducedMotion (WebGL, Canvas2D & FastBatch 0 SEG_LEGACY) with thermal arc active and fails closed on NaN/0', () => {
      const OVERHEAT_UNLOCK_MS = 180;
      const progresses = [0.15, 0.4, 0.65, 0.9] as const;

      for (const backend of ['webgl', 'canvas2d'] as const) {
        const { s } = mountCleanScene();
        s.worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.sim.phase = 'combat';
        s.sim.turret.overheated = false;
        // Heat in redline band so thermal arc + redline tick draw alongside base reticle & unlock ring
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.78;
        s.sim.turret.inRedlineZone = true;
        s.renderInterp.snap(s.sim);

        for (const rm of [false, true] as const) {
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1.0,
            reducedMotion: rm,
          };

          for (const prog of progresses) {
            s.overheatUnlockReticleMs = OVERHEAT_UNLOCK_MS * (1 - prog);
            const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
            (s.worldGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst).clear();
            fx.clear();
            s.renderWorld(1);

            const reticleOps = fx.ops.filter(
              (op) => Math.hypot(opCenterX(op) - 270, opCenterY(op) - 360) <= 45,
            );
            const stats = countDarkAfterBright(reticleOps);
            expect(
              stats.darkCount,
              `${backend}/rm=${rm}/prog=${prog}: Pass-1 dark ops present`,
            ).toBeGreaterThan(0);
            expect(
              stats.brightCount,
              `${backend}/rm=${rm}/prog=${prog}: Pass-2 bright ops present`,
            ).toBeGreaterThan(0);
            expect(
              stats.darkAfterBright,
              `${backend}/rm=${rm}/prog=${prog}: strict 0 darkAfterBright across reticle + thermal arc + unlock ring`,
            ).toBe(0);
            expect(fx.nanCount).toBe(0);
            expect(fx.outOfRangeAlphaCount).toBe(0);

            const expectedUnlockColor = rm ? 0x5ea3cc : 0x7dd3fc;
            expect(
              reticleOps.some((op) => op.color === expectedUnlockColor),
              `${backend}/rm=${rm}/prog=${prog}: bright cyan unlock ring drawn`,
            ).toBe(true);
            if (backend === 'webgl') {
              expect(fx.strokePathCalls).toBe(0);
              expect(fx.strokeRectCalls).toBe(0);
            }
          }
        }

        // Non-finite / zero fail-closed guards
        for (const badMs of [Number.NaN, Number.POSITIVE_INFINITY, -15, 0] as const) {
          s.overheatUnlockReticleMs = badMs;
          const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          (s.worldGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst).clear();
          fx.clear();
          s.renderWorld(1);
          expect(fx.nanCount, `${backend}/badMs=${String(badMs)}: 0 NaN`).toBe(0);
          expect(
            fx.ops.some((op) => op.color === 0x5ea3cc || op.color === 0x7dd3fc),
            `${backend}/badMs=${String(badMs)}: 0 unlock cyan ring drawn`,
          ).toBe(false);
        }
      }

      // WebGL FastBatch verification: 0 SEG_LEGACY, 0 strokePath, 0 commandBuffer growth
      const { s: sFast } = mountCleanScene();
      const fastWorld = makeInstalledFastBatch();
      const fastFx = makeInstalledFastBatch();
      sFast.worldGfx = fastWorld;
      sFast.fxGfx = fastFx;
      sFast.sim.phase = 'combat';
      sFast.sim.turret.overheated = false;
      sFast.sim.turret.heat = sFast.sim.turret.spec.maxHeat * 0.78;
      sFast.sim.turret.inRedlineZone = true;
      sFast.renderInterp.snap(sFast.sim);
      sFast.overheatUnlockReticleMs = OVERHEAT_UNLOCK_MS * 0.6;
      sFast.renderWorld(1);

      const fxStats = getFastWebGLGraphicsBatchStats(
        fastFx as unknown as Parameters<typeof getFastWebGLGraphicsBatchStats>[0],
      );
      expect(fxStats).not.toBeNull();
      expect(fxStats!.hasFastSeg).toBe(true);
      expect(fxStats!.triCount).toBeGreaterThan(0);
      expect(fxStats!.hasLegacySeg).toBe(false);
      expect(fxStats!.legacyCmdCount).toBe(0);
      expect(fastFx.strokePathCalls).toBe(0);
      expect(fastFx.origWebGLCalls).toBe(0);
      expect(fastFx.commandBuffer.length).toBe(0);
    });
  });

  describe('[R122-3 · P1] drawBossInterruptRecoilTrails reducedMotion fail-closed parity in renderWorld & direct draw', () => {
    it('routes Boss interrupt recoil trails through combatTransientFlashVisible / combatTransientFi under BOTH RM pathways (WebGL + Canvas2D)', () => {
      const { s } = mountCleanScene();
      for (const backend of ['webgl', 'canvas2d'] as const) {
        s.worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);

        const captureTrailWorldOps = (): readonly RecordedOp[] => {
          const wg = s.worldGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          const fg = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          s.clearBossInterruptRecoilTrails();
          wg.clear();
          fg.clear();
          s.renderWorld(1);
          const baseOps = [...wg.ops];

          s.spawnBossInterruptRecoilTrail(12201, 270, 380, 290, 44, 0xfbbf24, 240);
          s.spawnBossInterruptRecoilTrail(12202, 220, 400, 320, 40, 0x7dd3fc, 240);
          wg.clear();
          fg.clear();
          s.renderWorld(1);
          const fullOps = [...wg.ops];
          expect(wg.nanCount).toBe(0);
          expect(wg.outOfRangeAlphaCount).toBe(0);
          if (backend === 'webgl') {
            expect(wg.strokePathCalls).toBe(0);
          }
          s.clearBossInterruptRecoilTrails();
          return diffAddedOps(baseOps, fullOps);
        };

        // Flash-OFF baseline
        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: false,
          flashIntensity: 0,
          reducedMotion: false,
        };
        const offOps = captureTrailWorldOps();
        expect(offOps.length).toBeGreaterThan(0);

        // Non-RM Flash-ON negative control differs from Flash-OFF
        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion: false,
        };
        const onOps = captureTrailWorldOps();
        expect(serializeOps(onOps)).not.toBe(serializeOps(offOps));

        // BOTH RM pathways match Flash-OFF bit-for-bit (renderWorld + direct drawBossInterruptRecoilTrails)
        for (const rm of [
          { label: 'accessibility.reducedMotion', prefers: false, a11yRm: true },
          { label: 'prefersReducedMotion', prefers: true, a11yRm: false },
        ] as const) {
          s.prefersReducedMotion = rm.prefers;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1.0,
            reducedMotion: rm.a11yRm,
          };
          const rmOps = captureTrailWorldOps();
          expect(
            serializeOps(rmOps),
            `${backend}/${rm.label}: renderWorld recoil trails match Flash-OFF parity`,
          ).toBe(serializeOps(offOps));

          // Direct drawBossInterruptRecoilTrails(g, true, 1.0) under RM also clamps to steady 0xd99226 / 0x5cc2e2
          const wg = s.worldGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
          s.clearBossInterruptRecoilTrails();
          s.spawnBossInterruptRecoilTrail(12203, 270, 380, 290, 44, 0xfbbf24, 240);
          wg.clear();
          s.drawBossInterruptRecoilTrails(wg, true, 1.0, false);
          expect(
            wg.ops.some((op) => op.color === 0xfef08a),
            `${backend}/${rm.label}: direct draw emits zero 0xfef08a flash peak`,
          ).toBe(false);
          expect(
            wg.ops.some((op) => op.color === 0xd99226),
            `${backend}/${rm.label}: direct draw clamps to steady 0xd99226`,
          ).toBe(true);
          s.clearBossInterruptRecoilTrails();
        }
      }
    });
  });
});
