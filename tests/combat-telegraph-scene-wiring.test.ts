import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  MAX_COMBAT_TELEGRAPH_CUES,
  RANGED_DROP_ACID_RADIUS_PX,
  RANGED_DROP_HEAT_RADIUS_PX,
  TELEGRAPH_AREA_CRITICAL_FLASH_HEX,
  TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
  TELEGRAPH_AREA_STANDARD_STEADY_HEX,
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
  TELEGRAPH_DROP_STANDARD_STEADY_HEX,
  VOLATILE_TELEGRAPH_ENGAGE_DIST_PX,
  collectCombatTelegraphCues,
  createCombatTelegraphScratch,
  drawTelegraphCue,
  type AccessibilitySettings,
  type CombatTelegraphAsherLike,
  type CombatTelegraphSpitBoltLike,
  type MutableCombatTelegraphCue,
  type MutableTelegraphDrawOptions,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

// ---------------------------------------------------------------------------
// Headless Phaser + WebGL / Canvas2D / FastBatch Graphics Mocks
// ---------------------------------------------------------------------------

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
    if (op.color === TELEGRAPH_BACKING_HEX) {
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
        this.commandBuffer.push(7, color, alpha);
        return this;
      }

      public lineStyle(width: number, color: number, alpha = 1): this {
        this.defaultStrokeWidth = width;
        this.defaultStrokeColor = color;
        this.defaultStrokeAlpha = alpha;
        this._lineWidth = width;
        this.commandBuffer.push(6, width, color, alpha);
        return this;
      }

      public fillRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(3, x, y, w, h);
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
        this.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
        return this;
      }

      public strokeRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(11, x, y, w, h);
        return this;
      }

      public fillCircle(x: number, y: number, r: number): this {
        this.commandBuffer.push(0, x, y, r, 0, Math.PI * 2, false, 0);
        return this;
      }

      public strokeCircle(x: number, y: number, r: number): this {
        this.commandBuffer.push(0, x, y, r, 0, Math.PI * 2, false, 0);
        return this;
      }

      public fillRoundedRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(3, x, y, w, h);
        return this;
      }

      public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(11, x, y, w, h);
        return this;
      }

      public beginPath(): this {
        this.commandBuffer.push(1);
        return this;
      }

      public moveTo(x: number, y: number): this {
        this.commandBuffer.push(5, x, y);
        return this;
      }

      public lineTo(x: number, y: number): this {
        this.commandBuffer.push(4, x, y);
        return this;
      }

      public closePath(): this {
        this.commandBuffer.push(2);
        return this;
      }

      public fillPath(): this {
        this.commandBuffer.push(8);
        return this;
      }

      public strokePath(): this {
        this.strokePathCalls += 1;
        this.commandBuffer.push(9);
        return this;
      }

      public renderWebGL(): void {
        this.origWebGLCalls += 1;
      }

      public preDestroy(): void {}

      public destroy(): void {}
    }

    class MockImage {
      public x: number;
      public y: number;
      public key: string;
      public depth = 0;
      public alpha = 1;
      public visible = true;
      public destroyed = false;

      public constructor(x: number, y: number, key: string) {
        this.x = x;
        this.y = y;
        this.key = key;
      }

      public setOrigin(): this {
        return this;
      }
      public setDepth(d: number): this {
        this.depth = d;
        return this;
      }
      public setScrollFactor(): this {
        return this;
      }
      public setAlpha(a: number): this {
        this.alpha = a;
        return this;
      }
      public setVisible(v: boolean): this {
        this.visible = v;
        return this;
      }
      public setTexture(key: string): this {
        this.key = key;
        return this;
      }
      public setPosition(x: number, y: number): this {
        this.x = x;
        this.y = y;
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
      public readonly style: {
        color: string;
        fontSize: string;
        stroke: string;
        strokeThickness: number;
        resolution: number;
      };

      public constructor(
        x: number,
        y: number,
        text: string,
        style?: {
          color?: string;
          fontSize?: string;
          stroke?: string;
          strokeThickness?: number;
          resolution?: number;
        },
      ) {
        this.x = x;
        this.y = y;
        this.text = text;
        this.style = {
          color: style?.color ?? '#ffffff',
          fontSize: style?.fontSize ?? '14px',
          stroke: style?.stroke ?? '#000000',
          strokeThickness: style?.strokeThickness ?? 0,
          resolution: style?.resolution ?? 1,
        };
      }

      public get width(): number {
        return Math.max(8, this.text.length * 7);
      }

      public get height(): number {
        return 16;
      }

      public setOrigin(): this {
        return this;
      }
      public setDepth(d: number): this {
        this.depth = d;
        return this;
      }
      public setScrollFactor(): this {
        return this;
      }
      public setResolution(r: number): this {
        this.style.resolution = r;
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

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  hordeSpecialFx: HordeSpecialFxController;
  combatTelegraphCuesScratch: MutableCombatTelegraphCue[];
  combatTelegraphOptionsScratch: MutableTelegraphDrawOptions;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  fxGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  renderInterp: { snap: (sim: SimState) => void };
  renderWorld: (renderAlpha?: number) => void;
  events: { emit: (event: string) => void };
  textures: { keys: Map<string, { width: number; height: number }>; exists: (k: string) => boolean; remove: (k: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.filaments = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.hordeSpecialFx.reset();
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  s.prefersReducedMotion = false;
  s.visualTimeMs = 166;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeVolatileAsher(overrides?: Partial<Asher>): Asher {
  return {
    id: 501,
    kind: 'flare-skitter',
    name: 'Flare Skitter',
    archetype: 'sprinter',
    x: TURRET_X,
    y: DEFENSE_LINE_Y - 80,
    vx: 0,
    vy: 60,
    radius: 16,
    hp: 32,
    maxHp: 32,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 60,
    contactDamage: 12,
    reward: 6,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    selfDestructOnAttack: true,
    turretHeatOnHit: 10,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

// ===========================================================================
// 1. Pure Collector Unit & Contract Tests (Zero-GC, Zero src/sim Coupling)
// ===========================================================================

describe('combatTelegraphCollector — Pure Collector Contract', () => {
  it('exports canonical caps, distances, and pure zero-sim/zero-DOM isolation', () => {
    expect(MAX_COMBAT_TELEGRAPH_CUES).toBe(12);
    expect(VOLATILE_TELEGRAPH_ENGAGE_DIST_PX).toBe(190);
    expect(createCombatTelegraphScratch()).toHaveLength(12);
    expect(createCombatTelegraphScratch(5)).toHaveLength(5);
    expect(createCombatTelegraphScratch(0)).toHaveLength(0);
    expect(createCombatTelegraphScratch(-4)).toHaveLength(0);
    expect(createCombatTelegraphScratch(Number.NaN)).toHaveLength(0);
    expect(createCombatTelegraphScratch(Number.POSITIVE_INFINITY)).toHaveLength(0);

    const src = readFileSync(
      resolve(process.cwd(), 'src/render/combatTelegraphCollector.ts'),
      'utf8',
    );
    expect(src).not.toMatch(/from\s+['"][^'"]*sim/);
    expect(src).not.toMatch(/\bphaser\b/i);
    expect(src).not.toMatch(/\bwindow\b|\bdocument\b/);
  });

  it('collects Spitter acid (standard, r=26) vs Scorch-Hexer heat (critical, r=30) ranged_drop cues with exact directional angle & 0.96 cutoff', () => {
    const scratch = createCombatTelegraphScratch();
    const bolts: CombatTelegraphSpitBoltLike[] = [
      {
        sourceX: 160,
        sourceY: 240,
        targetX: 160,
        targetY: DEFENSE_LINE_Y,
        travelProgress: 0.45,
        variant: 'acid',
        impactRadius: 8,
      },
      {
        sourceX: 380,
        sourceY: 320,
        targetX: TURRET_X,
        targetY: DEFENSE_LINE_Y,
        travelProgress: 0.25,
        variant: 'heat',
        impactRadius: 8,
      },
      // At exact 0.96 cutoff -> must be excluded
      {
        sourceX: 220,
        sourceY: 300,
        targetX: 220,
        targetY: DEFENSE_LINE_Y,
        travelProgress: 0.96,
        variant: 'heat',
      },
      // Post-impact 1.0 -> must be excluded
      {
        sourceX: 300,
        sourceY: 300,
        targetX: 300,
        targetY: DEFENSE_LINE_Y,
        travelProgress: 1.0,
        variant: 'acid',
      },
      // Negative progress -> must be excluded
      {
        sourceX: 300,
        sourceY: 300,
        targetX: 300,
        targetY: DEFENSE_LINE_Y,
        travelProgress: -0.01,
        variant: 'acid',
      },
      // Coincident source === target at progress 0 -> valid, fallback angle -PI/2
      {
        sourceX: 250,
        sourceY: 600,
        targetX: 250,
        targetY: 600,
        travelProgress: 0,
        variant: 'acid',
      },
    ];

    const count = collectCombatTelegraphCues(scratch, bolts, [], TOP_ENGAGE_Y, DEFENSE_LINE_Y);
    expect(count).toBe(3);

    // Priority order: critical heat (0.25) -> standard acid (0.45) -> standard acid (0.0)
    const heatCue = scratch[0]!;
    expect(heatCue.kind).toBe('ranged_drop');
    expect(heatCue.urgency).toBe('critical');
    expect(heatCue.x).toBe(TURRET_X);
    expect(heatCue.y).toBe(DEFENSE_LINE_Y);
    expect(heatCue.sourceX).toBe(380);
    expect(heatCue.sourceY).toBe(320);
    expect(heatCue.radius).toBe(RANGED_DROP_HEAT_RADIUS_PX);
    expect(heatCue.progress).toBeCloseTo(0.25, 9);
    expect(heatCue.incomingAngleRad).toBeCloseTo(
      Math.atan2(320 - DEFENSE_LINE_Y, 380 - TURRET_X),
      9,
    );

    const acidCue = scratch[1]!;
    expect(acidCue.kind).toBe('ranged_drop');
    expect(acidCue.urgency).toBe('standard');
    expect(acidCue.x).toBe(160);
    expect(acidCue.y).toBe(DEFENSE_LINE_Y);
    expect(acidCue.sourceX).toBe(160);
    expect(acidCue.sourceY).toBe(240);
    expect(acidCue.radius).toBe(RANGED_DROP_ACID_RADIUS_PX);
    expect(acidCue.progress).toBeCloseTo(0.45, 9);
    expect(acidCue.incomingAngleRad).toBeCloseTo(-Math.PI / 2, 9);

    const zeroCue = scratch[2]!;
    expect(zeroCue.kind).toBe('ranged_drop');
    expect(zeroCue.urgency).toBe('standard');
    expect(zeroCue.progress).toBe(0);
    expect(zeroCue.incomingAngleRad).toBeCloseTo(-Math.PI / 2, 9);
  });

  it('integrates cleanly with live HordeSpecialFxController.getActiveSpitsView() across launch -> flight -> impact cutoff', () => {
    const fx = new HordeSpecialFxController();
    const scratch = createCombatTelegraphScratch();

    fx.triggerSpitterAttack(180, 260, 180, DEFENSE_LINE_Y, DEFAULT_ACCESSIBILITY, 'acid');
    fx.triggerSpitterAttack(360, 300, TURRET_X, DEFENSE_LINE_Y, DEFAULT_ACCESSIBILITY, 'heat');

    // Launch frame (elapsed 0ms, travelProgress = 0): both emitted, heat prioritized first
    let count = collectCombatTelegraphCues(
      scratch,
      fx.getActiveSpitsView(),
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(count).toBe(2);
    expect(scratch[0]!.urgency).toBe('critical');
    expect(scratch[1]!.urgency).toBe('standard');

    // Mid-flight (95ms / 190ms = 0.5): both still active with progress 0.5
    fx.update(95, DEFAULT_ACCESSIBILITY);
    count = collectCombatTelegraphCues(
      scratch,
      fx.getActiveSpitsView(),
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(count).toBe(2);
    expect(scratch[0]!.progress).toBeCloseTo(0.5, 6);
    expect(scratch[1]!.progress).toBeCloseTo(0.5, 6);

    // Just before 0.96 cutoff (182ms / 190ms = 0.95789): still active
    fx.update(87, DEFAULT_ACCESSIBILITY);
    count = collectCombatTelegraphCues(
      scratch,
      fx.getActiveSpitsView(),
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(count).toBe(2);
    expect(scratch[0]!.progress).toBeLessThan(0.96);

    // Past 0.96 cutoff (185ms / 190ms = 0.97368): telegraph retires cleanly while impact splash plays
    fx.update(3, DEFAULT_ACCESSIBILITY);
    count = collectCombatTelegraphCues(
      scratch,
      fx.getActiveSpitsView(),
      [],
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(count).toBe(0);
  });

  it('collects imminent Volatile self-destruct Ashlings with exact progress, clamped radius [34, 62], urgency escalation at 0.65, and <0.999 ceiling', () => {
    const scratch = createCombatTelegraphScratch();
    const ashers: CombatTelegraphAsherLike[] = [
      // Exact outer engage edge: dist = 190 -> progress = 0 -> standard, radius 10*2.4=24 -> clamped 34
      { x: 140, y: DEFENSE_LINE_Y - 190, radius: 10, hp: 20, isBoss: false, selfDestructOnAttack: true },
      // Mid approach: dist = 95 -> progress = 0.5 -> standard, radius 18*2.4=43.2
      { x: 220, y: DEFENSE_LINE_Y - 95, radius: 18, hp: 20, isBoss: false, selfDestructOnAttack: true },
      // Critical threshold: dist = 66.5 -> progress = 0.65 -> critical, radius 30*2.4=72 -> clamped 62
      { x: 300, y: DEFENSE_LINE_Y - 66.5, radius: 30, hp: 20, isBoss: false, selfDestructOnAttack: true },
      // Hairline from defense line: dist = 1e-12 -> progress clamped strictly < 0.999 so drawTelegraphCue accepts it
      { x: 380, y: DEFENSE_LINE_Y - 1e-12, radius: 16, hp: 1, isBoss: false, selfDestructOnAttack: true },
      // Excluded: too far (dist = 190.1)
      { x: 200, y: DEFENSE_LINE_Y - 190.1, radius: 16, hp: 20, isBoss: false, selfDestructOnAttack: true },
      // Excluded: at/past defense line (dist <= 0)
      { x: 200, y: DEFENSE_LINE_Y, radius: 16, hp: 20, isBoss: false, selfDestructOnAttack: true },
      { x: 200, y: DEFENSE_LINE_Y + 5, radius: 16, hp: 20, isBoss: false, selfDestructOnAttack: true },
      // Excluded: dead
      { x: 200, y: DEFENSE_LINE_Y - 40, radius: 16, hp: 0, isBoss: false, selfDestructOnAttack: true },
      // Excluded: Boss even if flag set
      { x: 270, y: DEFENSE_LINE_Y - 40, radius: 36, hp: 500, isBoss: true, selfDestructOnAttack: true },
      // Excluded: non-volatile (false & omitted)
      { x: 200, y: DEFENSE_LINE_Y - 40, radius: 16, hp: 20, isBoss: false, selfDestructOnAttack: false },
      { x: 200, y: DEFENSE_LINE_Y - 40, radius: 16, hp: 20, isBoss: false },
      // Excluded: above topEngageY (test with small defenseLineY or explicit y < topEngageY)
      { x: 200, y: TOP_ENGAGE_Y - 1, radius: 16, hp: 20, isBoss: false, selfDestructOnAttack: true },
    ];

    const count = collectCombatTelegraphCues(scratch, [], ashers, TOP_ENGAGE_Y, DEFENSE_LINE_Y);
    expect(count).toBe(4);

    // 0: hairline critical
    expect(scratch[0]!.kind).toBe('area_blast');
    expect(scratch[0]!.x).toBe(380);
    expect(scratch[0]!.urgency).toBe('critical');
    expect(scratch[0]!.progress).toBeGreaterThan(0.99);
    expect(scratch[0]!.progress).toBeLessThan(0.999);
    expect(scratch[0]!.radius).toBeCloseTo(16 * 2.4, 6);

    // Verify drawTelegraphCue accepts the hairline progress cue (never rejects progress >= 1)
    let emittedTris = 0;
    const ok = drawTelegraphCue(
      {
        fillStyle() {},
        fillTriangle() {
          emittedTris += 1;
        },
      },
      scratch[0]!,
      {
        clipBounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
        flashVisible: false,
        flashIntensity: 0,
        timeMs: 0,
      },
    );
    expect(ok).toBe(true);
    expect(emittedTris).toBeGreaterThan(0);

    // 1: exact 0.65 critical threshold, radius clamped to 62
    expect(scratch[1]!.x).toBe(300);
    expect(scratch[1]!.urgency).toBe('critical');
    expect(scratch[1]!.progress).toBeCloseTo(0.65, 9);
    expect(scratch[1]!.radius).toBe(62);

    // 2: mid approach 0.5 standard, radius 43.2
    expect(scratch[2]!.x).toBe(220);
    expect(scratch[2]!.urgency).toBe('standard');
    expect(scratch[2]!.progress).toBeCloseTo(0.5, 9);
    expect(scratch[2]!.radius).toBeCloseTo(43.2, 6);

    // 3: engage edge 0.0 standard, radius clamped to 34
    expect(scratch[3]!.x).toBe(140);
    expect(scratch[3]!.urgency).toBe('standard');
    expect(scratch[3]!.progress).toBe(0);
    expect(scratch[3]!.radius).toBe(34);

    // Also verify topEngageY gate when defenseLineY - topEngageY < 190
    const tightCount = collectCombatTelegraphCues(
      scratch,
      [],
      [{ x: 200, y: 149, radius: 16, hp: 20, selfDestructOnAttack: true }],
      150,
      250,
    );
    expect(tightCount).toBe(0);
  });

  it('hard-caps at MAX_COMBAT_TELEGRAPH_CUES (12), prioritizing critical & highest progress deterministically regardless of input order', () => {
    const bolts: CombatTelegraphSpitBoltLike[] = [];
    const ashers: CombatTelegraphAsherLike[] = [];

    // 5 critical heat bolts (progress 0.10..0.90)
    for (let i = 0; i < 5; i += 1) {
      bolts.push({
        sourceX: 100 + i * 70,
        sourceY: 220,
        targetX: 100 + i * 70,
        targetY: DEFENSE_LINE_Y,
        travelProgress: 0.1 + i * 0.2,
        variant: 'heat',
      });
    }
    // 8 standard acid bolts (progress 0.05..0.75)
    for (let i = 0; i < 8; i += 1) {
      bolts.push({
        sourceX: 80 + i * 45,
        sourceY: 260,
        targetX: 80 + i * 45,
        targetY: DEFENSE_LINE_Y,
        travelProgress: 0.05 + i * 0.1,
        variant: 'acid',
      });
    }
    // 4 critical volatiles (progress 0.70, 0.78, 0.86, 0.94)
    for (let i = 0; i < 4; i += 1) {
      const p = 0.7 + i * 0.08;
      ashers.push({
        x: 120 + i * 80,
        y: DEFENSE_LINE_Y - (1 - p) * VOLATILE_TELEGRAPH_ENGAGE_DIST_PX,
        radius: 16,
        hp: 30,
        selfDestructOnAttack: true,
      });
    }
    // 6 standard volatiles (progress 0.10..0.60)
    for (let i = 0; i < 6; i += 1) {
      const p = 0.1 + i * 0.1;
      ashers.push({
        x: 90 + i * 65,
        y: DEFENSE_LINE_Y - (1 - p) * VOLATILE_TELEGRAPH_ENGAGE_DIST_PX,
        radius: 15,
        hp: 30,
        selfDestructOnAttack: true,
      });
    }

    // Total 23 valid threats (9 critical + 14 standard) -> top 12 must hold ALL 9 critical + top 3 standard!
    const scratchA = createCombatTelegraphScratch();
    const countA = collectCombatTelegraphCues(scratchA, bolts, ashers, TOP_ENGAGE_Y, DEFENSE_LINE_Y);
    expect(countA).toBe(MAX_COMBAT_TELEGRAPH_CUES);

    const criticalCount = scratchA.slice(0, countA).filter((c) => c.urgency === 'critical').length;
    const standardCount = scratchA.slice(0, countA).filter((c) => c.urgency === 'standard').length;
    expect(criticalCount).toBe(9);
    expect(standardCount).toBe(3);

    // Strictly monotonic: all critical first (progress desc), then all standard (progress desc)
    for (let i = 0; i < 9; i += 1) {
      expect(scratchA[i]!.urgency).toBe('critical');
      if (i > 0) {
        expect(scratchA[i - 1]!.progress).toBeGreaterThanOrEqual(scratchA[i]!.progress);
      }
    }
    for (let i = 9; i < 12; i += 1) {
      expect(scratchA[i]!.urgency).toBe('standard');
      if (i > 9) {
        expect(scratchA[i - 1]!.progress).toBeGreaterThanOrEqual(scratchA[i]!.progress);
      }
    }
    // Top 3 standard cues are the 3 highest-progress acid bolts: 0.75, 0.65, 0.60 (volatile 0.60 or acid 0.55)
    expect(scratchA[9]!.progress).toBeCloseTo(0.75, 6);
    expect(scratchA[10]!.progress).toBeCloseTo(0.65, 6);
    expect(scratchA[11]!.progress).toBeCloseTo(0.6, 6);

    // Determinism under reversed input order
    const scratchB = createCombatTelegraphScratch();
    const countB = collectCombatTelegraphCues(
      scratchB,
      [...bolts].reverse(),
      [...ashers].reverse(),
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(countB).toBe(countA);
    expect(scratchB.slice(0, countB)).toEqual(scratchA.slice(0, countA));

    // Explicit maxCues cap respected
    const countSmall = collectCombatTelegraphCues(
      scratchB,
      bolts,
      ashers,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
      4,
    );
    expect(countSmall).toBe(4);
    expect(scratchB.slice(0, 4)).toEqual(scratchA.slice(0, 4));
  });

  it('fails closed (0 cues, 0 throws) on non-finite inputs, inverted highway bounds, negative radius, and empty/null collections', () => {
    const scratch = createCombatTelegraphScratch();
    const validBolt: CombatTelegraphSpitBoltLike = {
      sourceX: 200,
      sourceY: 200,
      targetX: 200,
      targetY: DEFENSE_LINE_Y,
      travelProgress: 0.5,
      variant: 'acid',
    };
    const validAsher: CombatTelegraphAsherLike = {
      x: 200,
      y: DEFENSE_LINE_Y - 50,
      radius: 16,
      hp: 20,
      selfDestructOnAttack: true,
    };

    // Inverted / equal / non-finite bounds
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], 820, 820)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], 900, 820)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], Number.NaN, 820)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], 74, Number.POSITIVE_INFINITY)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], Number.NEGATIVE_INFINITY, 820)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], 74, 820, 0)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], 74, 820, -3)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [validBolt], [validAsher], 74, 820, Number.NaN)).toBe(0);
    expect(collectCombatTelegraphCues([], [validBolt], [validAsher], 74, 820)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, null, undefined, 74, 820)).toBe(0);
    expect(collectCombatTelegraphCues(scratch, [], [], 74, 820)).toBe(0);

    // Malformed / non-finite / negative-radius individual entries
    const hostileBolts: CombatTelegraphSpitBoltLike[] = [
      { sourceX: Number.NaN, sourceY: 200, targetX: 200, targetY: 820, travelProgress: 0.5, variant: 'acid' },
      { sourceX: 200, sourceY: Number.POSITIVE_INFINITY, targetX: 200, targetY: 820, travelProgress: 0.5, variant: 'acid' },
      { sourceX: 200, sourceY: 200, targetX: Number.NEGATIVE_INFINITY, targetY: 820, travelProgress: 0.5, variant: 'heat' },
      { sourceX: 200, sourceY: 200, targetX: 200, targetY: Number.NaN, travelProgress: 0.5, variant: 'heat' },
      { sourceX: 200, sourceY: 200, targetX: 200, targetY: 820, travelProgress: Number.NaN, variant: 'heat' },
      { sourceX: 200, sourceY: 200, targetX: 200, targetY: 820, travelProgress: 0.5, variant: 'acid', impactRadius: -5 },
      { sourceX: 200, sourceY: 200, targetX: 200, targetY: 820, travelProgress: 0.5, variant: 'acid', impactRadius: Number.NaN },
    ];
    const hostileAshers: CombatTelegraphAsherLike[] = [
      { x: Number.NaN, y: 760, radius: 16, hp: 20, selfDestructOnAttack: true },
      { x: 200, y: Number.POSITIVE_INFINITY, radius: 16, hp: 20, selfDestructOnAttack: true },
      { x: 200, y: 760, radius: -10, hp: 20, selfDestructOnAttack: true },
      { x: 200, y: 760, radius: 0, hp: 20, selfDestructOnAttack: true },
      { x: 200, y: 760, radius: Number.NaN, hp: 20, selfDestructOnAttack: true },
      { x: 200, y: 760, radius: 16, hp: Number.NaN, selfDestructOnAttack: true },
      { x: 200, y: 760, radius: 16, hp: -5, selfDestructOnAttack: true },
    ];

    expect(
      collectCombatTelegraphCues(scratch, hostileBolts, hostileAshers, TOP_ENGAGE_Y, DEFENSE_LINE_Y),
    ).toBe(0);
  });

  it('reuses preallocated scratch slot identities with strictly 0 Array.prototype allocations across 60 frames', () => {
    const scratch = createCombatTelegraphScratch();
    const origRefs = scratch.map((slot) => slot);

    const bolts: CombatTelegraphSpitBoltLike[] = Array.from({ length: 10 }, (_, i) => ({
      sourceX: 90 + i * 38,
      sourceY: 240 + (i % 3) * 40,
      targetX: 90 + i * 38,
      targetY: DEFENSE_LINE_Y,
      travelProgress: 0.1 + i * 0.08,
      variant: i % 2 === 0 ? 'heat' : 'acid',
    }));
    const ashers: CombatTelegraphAsherLike[] = Array.from({ length: 10 }, (_, i) => ({
      x: 110 + i * 35,
      y: DEFENSE_LINE_Y - 20 - i * 16,
      radius: 14 + (i % 5),
      hp: 25,
      selfDestructOnAttack: true,
    }));

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const concatSpy = vi.spyOn(Array.prototype, 'concat');

    for (let frame = 0; frame < 60; frame += 1) {
      const count = collectCombatTelegraphCues(scratch, bolts, ashers, TOP_ENGAGE_Y, DEFENSE_LINE_Y);
      expect(count).toBe(MAX_COMBAT_TELEGRAPH_CUES);
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
    expect(concatSpy).toHaveBeenCalledTimes(0);

    for (let i = 0; i < origRefs.length; i += 1) {
      expect(scratch[i]).toBe(origRefs[i]);
    }
  });
});

// ===========================================================================
// 2. Live AshtideScene Integration Tests (WebGL, FastBatch, Canvas2D, A11y)
// ===========================================================================

describe('AshtideScene — Live Combat Telegraph Ground Layer Wiring', () => {
  it('emits 0 extra telegraph draws and 0 extra fillStyle calls on calm frames (and when armory is open or phase is non-combat)', () => {
    const { s } = mountCleanScene();
    const g = s.worldGfx as MockWebGLGraphicsInst;

    // 1. Calm baseline: 0 spits & 0 ashers
    s.renderWorld(1);
    const calmOps = [...g.ops];
    const calmFillStyles = g.fillStyles.length;

    // 2. Re-render calm frame with an expired spit bolt (travelProgress >= 0.96 -> 0 ranged_drop cues)
    //    and non-volatile / out-of-range volatile asher check via pure collector & scene wiring
    s.hordeSpecialFx.triggerSpitterAttack(200, 220, 200, DEFENSE_LINE_Y, s.accessibility, 'acid');
    s.hordeSpecialFx.update(186, s.accessibility); // travelProgress = 186 / 190 = 0.9789 >= 0.96
    expect(s.hordeSpecialFx.getActiveSpitsView().length).toBe(1);
    expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.travelProgress).toBeGreaterThanOrEqual(0.96);

    s.renderWorld(1);
    expect(g.ops.length).toBe(calmOps.length);
    expect(g.fillStyles.length).toBe(calmFillStyles);
    expect(serializeOps(g.ops)).toBe(serializeOps(calmOps));

    // 3. Active threats suppressed cleanly when armory is open or phase is 'upgrade' / 'defeat'
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerSpitterAttack(200, 220, 200, DEFENSE_LINE_Y, s.accessibility, 'heat');
    s.hordeSpecialFx.update(80, s.accessibility);

    s.armoryOpen = true;
    s.renderWorld(1);
    const armoryOps = [...g.ops];
    const armoryFillStyles = g.fillStyles.length;

    s.hordeSpecialFx.reset();
    s.renderWorld(1);
    expect(g.ops.length).toBe(armoryOps.length);
    expect(g.fillStyles.length).toBe(armoryFillStyles);

    // Same for non-combat phase ('upgrade')
    s.armoryOpen = false;
    s.sim.phase = 'upgrade';
    s.hordeSpecialFx.triggerSpitterAttack(200, 220, 200, DEFENSE_LINE_Y, s.accessibility, 'heat');
    s.hordeSpecialFx.update(80, s.accessibility);
    s.renderWorld(1);
    const upgradeActiveCount = g.ops.length;
    const upgradeActiveStyles = g.fillStyles.length;
    s.hordeSpecialFx.reset();
    s.renderWorld(1);
    expect(g.ops.length).toBe(upgradeActiveCount);
    expect(g.fillStyles.length).toBe(upgradeActiveStyles);

    // Zero-GC scratch fields are preallocated class fields with fixed identity
    expect(s.combatTelegraphCuesScratch).toHaveLength(MAX_COMBAT_TELEGRAPH_CUES);
    expect(s.combatTelegraphOptionsScratch).toBeDefined();
  });

  it('draws Spitter/Hexer ranged_drop + imminent Volatile area_blast on WebGL in strict Plan-A 2-Pass order BEFORE Ashers, clipped to WORLD_HIGHWAY_CLIP_BOUNDS, with 0 strokePath', () => {
    const { s } = mountCleanScene();
    const g = s.worldGfx as MockWebGLGraphicsInst;

    // Baseline frame with a non-volatile lookalike at the exact same spot so diffAddedOps isolates ONLY the telegraph layer!
    const calmSkitter = makeVolatileAsher({
      id: 701,
      x: 220,
      y: DEFENSE_LINE_Y - 55, // progress = 1 - 55/190 = 0.7105 >= 0.65 (critical)
      radius: 16,
      selfDestructOnAttack: false,
    });
    s.sim.ashers = [calmSkitter];
    s.renderInterp.snap(s.sim);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
    s.renderWorld(1);
    const baseOps = [...g.ops];

    // Now add active Spitter acid bolt + Scorch-Hexer heat bolt (no asher changes yet) to isolate ranged_drop telegraph
    s.hordeSpecialFx.triggerSpitterAttack(140, 260, 140, DEFENSE_LINE_Y, s.accessibility, 'acid');
    s.hordeSpecialFx.triggerSpitterAttack(380, 300, TURRET_X, DEFENSE_LINE_Y, s.accessibility, 'heat');
    s.hordeSpecialFx.update(80, s.accessibility); // travelProgress ~ 0.421
    s.renderWorld(1);
    const dropOps = diffAddedOps(baseOps, g.ops);

    expect(g.strokePathCalls).toBe(0);
    expect(g.nanCount).toBe(0);
    expect(g.outOfRangeAlphaCount).toBe(0);
    expect(g.zeroAlphaDrawCount).toBe(0);
    expect(dropOps.length).toBeGreaterThan(20);

    // Strict Plan-A 2-Pass on WebGL: ALL #0d1015 dark backing strictly BEFORE ANY bright foreground
    const dropPass = countDarkAfterBright(dropOps);
    expect(dropPass.darkCount).toBeGreaterThan(0);
    expect(dropPass.brightCount).toBeGreaterThan(0);
    expect(dropPass.darkAfterBright).toBe(0);

    // Verify both standard acid and critical heat foreground colors appear
    const dropColors = new Set(dropOps.map((op) => op.color));
    expect(dropColors.has(TELEGRAPH_BACKING_HEX)).toBe(true);
    expect(dropColors.has(TELEGRAPH_DROP_STANDARD_STEADY_HEX)).toBe(true);
    expect(dropColors.has(TELEGRAPH_DROP_CRITICAL_STEADY_HEX)).toBe(true);

    // Verify ALL telegraph ops are drawn STRICTLY BEFORE the Asher body ops on worldGfx!
    // (In baseOps, the asher draws at the end of worldGfx; diffAddedOps removes the matching suffix,
    //  so every op in dropOps must have order strictly less than the first op of the matching Asher suffix!)
    const firstDropOrder = dropOps[0]!.order;
    const lastDropOrder = dropOps[dropOps.length - 1]!.order;
    const suffixStartIdx = g.ops.findIndex((op) => op.order === lastDropOrder) + 1;
    expect(suffixStartIdx).toBeGreaterThan(0);
    expect(suffixStartIdx).toBeLessThan(g.ops.length);
    const asherSuffixOps = g.ops.slice(suffixStartIdx);
    const hasAsherBodyOpAfterTelegraph = asherSuffixOps.some(
      (op) =>
        op.minX <= calmSkitter.x + calmSkitter.radius &&
        op.maxX >= calmSkitter.x - calmSkitter.radius &&
        op.minY <= calmSkitter.y + calmSkitter.radius &&
        op.maxY >= calmSkitter.y - calmSkitter.radius,
    );
    expect(hasAsherBodyOpAfterTelegraph).toBe(true);
    expect(firstDropOrder).toBeLessThan(asherSuffixOps[0]!.order);

    // Strict WORLD_HIGHWAY_CLIP_BOUNDS check across all added telegraph ops (even at y === DEFENSE_LINE_Y)
    for (const op of dropOps) {
      expect(op.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(op.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(op.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(op.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }

    // Now test combined active Spitter/Hexer bolts + imminent Volatile asher (edge-hugging near ROAD_LEFT & DEFENSE_LINE_Y)
    const edgeVolatile = makeVolatileAsher({
      id: 702,
      x: ROAD_LEFT + 6,
      y: DEFENSE_LINE_Y - 8, // critical progress ~ 0.958, blasts beyond left curb & below defense line if unclipped!
      radius: 16,
      selfDestructOnAttack: true,
    });
    const midVolatile = makeVolatileAsher({
      id: 703,
      x: 340,
      y: DEFENSE_LINE_Y - 140, // standard progress ~ 0.263
      radius: 16,
      selfDestructOnAttack: true,
    });
    s.sim.ashers = [edgeVolatile, midVolatile];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    expect(g.strokePathCalls).toBe(0);
    expect(g.nanCount).toBe(0);

    // Extract telegraph ops using the exact steady telegraph palette hexes
    const telegraphFgColors = new Set([
      TELEGRAPH_AREA_STANDARD_STEADY_HEX,
      TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
      TELEGRAPH_DROP_STANDARD_STEADY_HEX,
      TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
    ]);
    const fgTelegraphOps = g.ops.filter((op) => telegraphFgColors.has(op.color));
    expect(fgTelegraphOps.length).toBeGreaterThan(40);
    const seenFgColors = new Set(fgTelegraphOps.map((op) => op.color));
    expect(seenFgColors.has(TELEGRAPH_AREA_STANDARD_STEADY_HEX)).toBe(true);
    expect(seenFgColors.has(TELEGRAPH_AREA_CRITICAL_STEADY_HEX)).toBe(true);
    expect(seenFgColors.has(TELEGRAPH_DROP_STANDARD_STEADY_HEX)).toBe(true);
    expect(seenFgColors.has(TELEGRAPH_DROP_CRITICAL_STEADY_HEX)).toBe(true);

    // Every single telegraph foreground triangle is clipped strictly within WORLD_HIGHWAY_CLIP_BOUNDS
    for (const op of fgTelegraphOps) {
      expect(op.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(op.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(op.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(op.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }

    // Confirm dark backing ops exist immediately before the first foreground telegraph op
    // and ZERO dark backing ops appear inside the foreground telegraph span [firstFgOrder..lastFgOrder]!
    const firstFgOrder = fgTelegraphOps[0]!.order;
    const lastFgOrder = fgTelegraphOps[fgTelegraphOps.length - 1]!.order;
    const backingBeforeFg = g.ops.filter(
      (op) => op.color === TELEGRAPH_BACKING_HEX && op.order < firstFgOrder,
    );
    const backingInsideFgSpan = g.ops.filter(
      (op) => op.color === TELEGRAPH_BACKING_HEX && op.order > firstFgOrder && op.order < lastFgOrder,
    );
    expect(backingBeforeFg.length).toBeGreaterThan(20);
    expect(backingInsideFgSpan.length).toBe(0);
  });

  it('keeps WebGL worldGfx 100% in SEG_FAST under installFastWebGLGraphicsBatch (hasLegacySeg === false, 0 strokePath) with active bolts + volatile asher', () => {
    const { s } = mountCleanScene();
    const pipeline = createMockPipeline(16384);
    const fastGfx = new MockFastBatchGraphics(pipeline);
    expect(installFastWebGLGraphicsBatch(fastGfx)).toBe(true);
    s.worldGfx = fastGfx;

    // Active Spitter acid bolt + Scorch-Hexer heat bolt + imminent Volatile asher
    s.hordeSpecialFx.triggerSpitterAttack(150, 260, 150, DEFENSE_LINE_Y, s.accessibility, 'acid');
    s.hordeSpecialFx.triggerSpitterAttack(370, 280, TURRET_X, DEFENSE_LINE_Y, s.accessibility, 'heat');
    s.hordeSpecialFx.update(75, s.accessibility);
    s.sim.ashers = [
      makeVolatileAsher({
        id: 801,
        x: 240,
        y: DEFENSE_LINE_Y - 45,
        radius: 16,
        selfDestructOnAttack: true,
      }),
    ];
    s.renderInterp.snap(s.sim);

    s.renderWorld(1);

    const stats = getFastWebGLGraphicsBatchStats(fastGfx);
    expect(stats).not.toBeNull();
    expect(stats!.hasFastSeg).toBe(true);
    expect(stats!.hasLegacySeg).toBe(false);
    expect(stats!.legacyCmdCount).toBe(0);
    expect(stats!.triCount).toBeGreaterThan(0);
    expect(fastGfx.strokePathCalls).toBe(0);
  });

  it('emits Plan-A 2-Pass filled polygons with 0 telegraph strokePath on Canvas2D fallback (no fillTriangle)', () => {
    const { s } = mountCleanScene();
    const c2d = new MockCanvas2DGraphics(s.textures as never);
    expect('fillTriangle' in c2d).toBe(false);
    s.worldGfx = c2d;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };

    // Calm baseline on Canvas2D
    s.renderWorld(1);
    const baseOps = [...c2d.ops];
    const baseStrokeCalls = c2d.strokePathCalls;

    // Active Spitter acid + Scorch-Hexer heat bolts on Canvas2D
    s.hordeSpecialFx.triggerSpitterAttack(160, 260, 160, DEFENSE_LINE_Y, s.accessibility, 'acid');
    s.hordeSpecialFx.triggerSpitterAttack(360, 280, TURRET_X, DEFENSE_LINE_Y, s.accessibility, 'heat');
    s.hordeSpecialFx.update(75, s.accessibility);
    s.renderWorld(1);

    const addedOps = diffAddedOps(baseOps, c2d.ops);
    expect(c2d.strokePathCalls).toBe(baseStrokeCalls); // 0 strokePath added by telegraph layer!
    expect(c2d.nanCount).toBe(0);
    expect(addedOps.length).toBeGreaterThan(10);
    expect(addedOps.every((op) => op.kind === 'fillPath')).toBe(true);

    // Strict Plan-A 2-Pass on Canvas2D: all #0d1015 backing fillPaths strictly BEFORE bright foreground fillPaths
    const c2dPass = countDarkAfterBright(addedOps);
    expect(c2dPass.darkCount).toBeGreaterThan(0);
    expect(c2dPass.brightCount).toBeGreaterThan(0);
    expect(c2dPass.darkAfterBright).toBe(0);

    // Clipped strictly inside WORLD_HIGHWAY_CLIP_BOUNDS
    for (const op of addedOps) {
      expect(op.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(op.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(op.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(op.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }

    // Add imminent Volatile asher on Canvas2D as well and verify area_blast foreground + clipping
    s.sim.ashers = [
      makeVolatileAsher({
        id: 805,
        x: ROAD_RIGHT - 6,
        y: DEFENSE_LINE_Y - 12,
        radius: 16,
        selfDestructOnAttack: true,
      }),
    ];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    const volatileAreaOps = c2d.ops.filter(
      (op) => op.kind === 'fillPath' && op.color === TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
    );
    expect(volatileAreaOps.length).toBeGreaterThan(8);
    for (const op of volatileAreaOps) {
      expect(op.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(op.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(op.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(op.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }
  });

  it('is 100% time-invariant (0 Hz) under reducedMotion: true and flashVisible: false, while modulating cleanly when Flash-ON + reducedMotion: false', () => {
    const { s } = mountCleanScene();
    const g = s.worldGfx as MockWebGLGraphicsInst;

    const sampleTimesMs = [0, 111, 166.666, 333.333, 500, 777, 1337] as const;

    const extractTelegraphLayerOps = (tMs: number): readonly RecordedOp[] => {
      // 1. Render identical frame with telegraphs inactive (no spits + non-volatile lookalike with same hull)
      s.visualTimeMs = tMs;
      s.hordeSpecialFx.reset();
      s.sim.ashers = [];
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      const calmOps = [...g.ops];

      // 2. Render frame with Spitter acid + Scorch-Hexer heat bolts (0 ashers so diff isolates exact ranged_drop batch)
      s.hordeSpecialFx.triggerSpitterAttack(170, 260, 170, DEFENSE_LINE_Y, s.accessibility, 'acid');
      s.hordeSpecialFx.triggerSpitterAttack(360, 290, TURRET_X, DEFENSE_LINE_Y, s.accessibility, 'heat');
      s.hordeSpecialFx.update(75, s.accessibility);
      s.renderWorld(1);
      return diffAddedOps(calmOps, g.ops);
    };

    const extractVolatileTelegraphFgOps = (tMs: number): readonly RecordedOp[] => {
      s.visualTimeMs = tMs;
      s.hordeSpecialFx.reset();
      s.sim.ashers = [
        makeVolatileAsher({
          id: 901,
          x: 240,
          y: DEFENSE_LINE_Y - 40,
          radius: 16,
          selfDestructOnAttack: true,
        }),
      ];
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      return g.ops.filter(
        (op) =>
          op.color === TELEGRAPH_AREA_CRITICAL_STEADY_HEX ||
          op.color === TELEGRAPH_AREA_CRITICAL_FLASH_HEX,
      );
    };

    const assertClippedInsideHighway = (ops: readonly RecordedOp[], label: string): void => {
      expect(ops.length, `${label}: emits telegraph ops`).toBeGreaterThan(0);
      for (const op of ops) {
        expect(op.minX, `${label}: minX`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(op.maxX, `${label}: maxX`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(op.minY, `${label}: minY`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(op.maxY, `${label}: maxY`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    };

    // Case A: reducedMotion: true (even with flashEnabled: true & flashIntensity: 1.0) -> 0 Hz bit-identical!
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: true };
    s.prefersReducedMotion = false;
    let firstRmDropSnap = '';
    let firstRmAreaSnap = '';
    for (const tMs of sampleTimesMs) {
      const dropOps = extractTelegraphLayerOps(tMs);
      assertClippedInsideHighway(dropOps, `reducedMotion drop t=${tMs}`);
      const dropSnap = serializeOps(dropOps);
      if (firstRmDropSnap === '') firstRmDropSnap = dropSnap;
      else expect(dropSnap, `reducedMotion=true ranged_drop at t=${tMs}ms`).toBe(firstRmDropSnap);

      const areaOps = extractVolatileTelegraphFgOps(tMs);
      assertClippedInsideHighway(areaOps, `reducedMotion area t=${tMs}`);
      expect(areaOps.every((op) => op.color === TELEGRAPH_AREA_CRITICAL_STEADY_HEX)).toBe(true);
      const areaSnap = serializeOps(areaOps);
      if (firstRmAreaSnap === '') firstRmAreaSnap = areaSnap;
      else expect(areaSnap, `reducedMotion=true area_blast at t=${tMs}ms`).toBe(firstRmAreaSnap);
    }

    // Case B: flashVisible: false (flashEnabled: false) -> 0 Hz bit-identical across ALL timestamps!
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
    let firstOffDropSnap = '';
    let firstOffAreaSnap = '';
    for (const tMs of sampleTimesMs) {
      const dropOps = extractTelegraphLayerOps(tMs);
      assertClippedInsideHighway(dropOps, `flashVisible=false drop t=${tMs}`);
      const dropSnap = serializeOps(dropOps);
      if (firstOffDropSnap === '') firstOffDropSnap = dropSnap;
      else expect(dropSnap, `flashVisible=false ranged_drop at t=${tMs}ms`).toBe(firstOffDropSnap);

      const areaOps = extractVolatileTelegraphFgOps(tMs);
      assertClippedInsideHighway(areaOps, `flashVisible=false area t=${tMs}`);
      expect(areaOps.every((op) => op.color === TELEGRAPH_AREA_CRITICAL_STEADY_HEX)).toBe(true);
      const areaSnap = serializeOps(areaOps);
      if (firstOffAreaSnap === '') firstOffAreaSnap = areaSnap;
      else expect(areaSnap, `flashVisible=false area_blast at t=${tMs}ms`).toBe(firstOffAreaSnap);
    }

    // Case C: Flash-ON + reducedMotion: false -> pulse modulates smoothly between peak (166.667ms) & trough (500ms)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    const peakDropSnap = serializeOps(extractTelegraphLayerOps(166.6667));
    const troughDropSnap = serializeOps(extractTelegraphLayerOps(500));
    expect(peakDropSnap).not.toBe(troughDropSnap);

    const peakAreaOps = extractVolatileTelegraphFgOps(166.6667);
    expect(peakAreaOps.some((op) => op.color === TELEGRAPH_AREA_CRITICAL_FLASH_HEX)).toBe(true);
  });
});
