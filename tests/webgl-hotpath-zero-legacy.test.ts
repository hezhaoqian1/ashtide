import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossPresentationState,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath';
  readonly color: number;
  readonly alpha: number;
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
  totalFlushedVertices: number;
  nonFiniteVertexCount: number;
  currentBatch: MockBatch | null;
  currentUnit: number;
  onBatch: () => void;
  shouldFlush(amount?: number): boolean;
  flush(): MockPipeline;
  setTexture2D(): number;
}

function createMockPipeline(vertexCapacity = 16384): MockPipeline {
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const scanVertices = (pipeline: MockPipeline): void => {
    const count = pipeline.vertexCount;
    pipeline.totalFlushedVertices += count;
    for (let i = 0; i < count; i += 1) {
      const base = i * 7;
      const x = f32[base]!;
      const y = f32[base + 1]!;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        pipeline.nonFiniteVertexCount += 1;
      }
    }
  };
  return {
    vertexCapacity,
    vertexViewF32: f32,
    vertexViewU32: u32,
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    },
    topology: 4,
    vertexCount: 0,
    totalFlushedVertices: 0,
    nonFiniteVertexCount: 0,
    currentBatch: null,
    currentUnit: 0,
    onBatch() {},
    shouldFlush(amount = 0): boolean {
      return this.vertexCount + amount > this.vertexCapacity;
    },
    flush(): MockPipeline {
      scanVertices(this);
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

function countConsecutiveDuplicateFillStyles(styles: readonly RecordedFillStyle[]): number {
  let dupCount = 0;
  for (let i = 1; i < styles.length; i += 1) {
    const prev = styles[i - 1]!;
    const cur = styles[i]!;
    if (prev.color === cur.color && Math.abs(prev.alpha - cur.alpha) < 1e-9) {
      dupCount += 1;
    }
  }
  return dupCount;
}

function countOrphanFillStyles(styles: readonly RecordedFillStyle[]): number {
  let orphans = 0;
  for (let i = 0; i < styles.length; i += 1) {
    if (styles[i]!.drawCount === 0) {
      orphans += 1;
    }
  }
  return orphans;
}

function sameOp(a: RecordedOp, b: RecordedOp): boolean {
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

function diffAddedFillStyles(
  baseStyles: readonly RecordedFillStyle[],
  fullStyles: readonly RecordedFillStyle[],
): readonly RecordedFillStyle[] {
  let prefixLen = 0;
  const maxPrefix = Math.min(baseStyles.length, fullStyles.length);
  while (
    prefixLen < maxPrefix &&
    baseStyles[prefixLen]!.color === fullStyles[prefixLen]!.color &&
    Math.abs(baseStyles[prefixLen]!.alpha - fullStyles[prefixLen]!.alpha) < 1e-9 &&
    baseStyles[prefixLen]!.drawCount === fullStyles[prefixLen]!.drawCount
  ) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  const maxSuffix = Math.min(baseStyles.length - prefixLen, fullStyles.length - prefixLen);
  while (
    suffixLen < maxSuffix &&
    baseStyles[baseStyles.length - 1 - suffixLen]!.color ===
      fullStyles[fullStyles.length - 1 - suffixLen]!.color &&
    Math.abs(
      baseStyles[baseStyles.length - 1 - suffixLen]!.alpha -
        fullStyles[fullStyles.length - 1 - suffixLen]!.alpha,
    ) < 1e-9 &&
    baseStyles[baseStyles.length - 1 - suffixLen]!.drawCount ===
      fullStyles[fullStyles.length - 1 - suffixLen]!.drawCount
  ) {
    suffixLen += 1;
  }
  return fullStyles.slice(prefixLen, fullStyles.length - suffixLen);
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
      public fillPathCalls = 0;
      public nanCount = 0;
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

      protected markFill(): void {
        if (this.activeStyle !== null) {
          this.activeStyle.drawCount += 1;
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
        this.fillPathCalls = 0;
        this.nanCount = 0;
        this.orderCounter = 0;
        this.resetPath();
        return this;
      }

      public fillStyle(color: number, alpha = 1): this {
        this.checkFinite(color, alpha);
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
        this.checkFinite(width, color, alpha);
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
        const order = this.orderCounter++;
        this.ops.push({
          order,
          kind: 'stroke',
          color: this.currentLineColor,
          alpha: this.currentLineAlpha,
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
        this.commandBuffer.push(7, color, alpha);
        return this;
      }

      public lineStyle(lineWidth: number, color: number, alpha = 1): this {
        this.commandBuffer.push(6, lineWidth, color, alpha);
        this._lineWidth = lineWidth;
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

      public fillRect(x: number, y: number, w: number, h: number): this {
        this.commandBuffer.push(3, x, y, w, h);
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

      public strokeRect(): this {
        return this;
      }

      public fillCircle(): this {
        return this;
      }

      public strokeCircle(): this {
        return this;
      }

      public arc(): this {
        return this;
      }

      public fillRoundedRect(): this {
        return this;
      }

      public strokeRoundedRect(): this {
        return this;
      }

      public renderWebGL(_renderer?: unknown, _src?: unknown, _camera?: unknown): void {
        this.origWebGLCalls += 1;
      }

      public renderCanvas(): void {}

      public preDestroy(): void {
        this.commandBuffer = [];
      }

      public destroy(): void {
        this.preDestroy();
      }
    }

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

      public setOrigin(): this {
        return this;
      }
      public setDepth(): this {
        return this;
      }
      public setDisplaySize(): this {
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

      public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
        this.x = x;
        this.y = y;
        this.text = text;
        const res = typeof style.resolution === 'number' ? style.resolution : 1;
        this.frame = { source: { resolution: res } };
        this.style = {
          color: typeof style.color === 'string' ? style.color : '#ffffff',
          fontSize: typeof style.fontSize === 'string' ? style.fontSize : '16px',
          stroke: typeof style.stroke === 'string' ? style.stroke : '#000000',
          strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 0,
          resolution: res,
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
      public setVisible(v: boolean): this {
        this.visible = v;
        return this;
      }
      public setAlpha(a: number): this {
        this.alpha = a;
        return this;
      }
      public setScale(): this {
        return this;
      }
      public setRotation(): this {
        return this;
      }
      public setPosition(x: number, y: number): this {
        this.x = x;
        this.y = y;
        return this;
      }
      public setText(next: string): this {
        this.text = next;
        this.width = next.length * 10;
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
        return this;
      }
      public setLineSpacing(): this {
        return this;
      }
      public setWordWrapWidth(): this {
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
      public readonly canvasTarget = new MockDomTarget();
      public readonly cameras = {
        main: {
          scrollX: 0,
          scrollY: 0,
          setBackgroundColor: (): void => {},
          setViewport: (): void => {},
          setOrigin: (): void => {},
          setZoom: (): void => {},
          setScroll: (): void => {},
        },
      };
      public readonly add = {
        graphics: (): MockWebGLGraphics => new MockWebGLGraphics(this.textures),
        image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
        text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
          new MockText(x, y, text, style),
      };
      public readonly input = Object.assign(new MockEventEmitter(), {
        mouse: { disableContextMenu: (): void => {} },
        keyboard: {
          addKey: (): MockKey => new MockKey(),
          resetKeys: (): void => {},
        },
      });
      public readonly game = { canvas: this.canvasTarget };

      public constructor(_key: string) {}
      public update(_time: number, _delta: number): void {}
    }

    return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics, MockFastBatchGraphics };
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;
type MockFastBatchGraphicsInst = InstanceType<typeof MockFastBatchGraphics>;

type MutableAccessibilitySettings = {
  -readonly [K in keyof AccessibilitySettings]: AccessibilitySettings[K];
};

interface SceneInternals {
  sim: SimState;
  accessibility: MutableAccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  bannerTimerMs: number;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: number;
  reticleCounterplayBreakMs: number;
  reticleCounterplayBreakKind: number;
  reticleCounterplayBreakCooldownMs: number;
  reticleCounterplayBreakVisualActive: boolean;
  reticleChamberReadyMs: number;
  reticleChamberBackingCooldownMs: number;
  reticleChamberVisualActive: boolean;
  overheatUnlockReticleMs: number;
  manualCoolEngageMs: number;
  spaceKey?: { isDown: boolean };
  lastReticleValid: boolean;
  lastReticleX: number;
  lastReticleY: number;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  fxGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  hudGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  textures: { keys: Map<string, { width: number; height: number }> };
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossPresentation: {
    getState: () => BossPresentationState;
  };
  renderInterp: {
    snap: (sim: SimState) => void;
  };
  resetTransientWorldFxPools: () => void;
  resetExpansionFxPools: () => void;
  renderWorld: (alpha: number) => void;
}

const activeScenes: AshtideScene[] = [];

function mountCombatScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.getMetaStore().resetForTesting({
    ash: 0,
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.ashers = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.vacuumLanes = [];
  s.sim.painShackles = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.turret.spec = {
    ...s.sim.turret.spec,
    id: 'rail-bolt',
    delivery: 'pierce_slug',
    fireRate: 2.0,
    maxHeat: 100,
    overheatUnlockRatio: 0.25,
    range: 900,
  };
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 50;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.throttleTier = 1;
  s.sim.turret.fireCooldown = 0.22;
  s.sim.turret.recoil = 0.4;
  s.sim.turret.aimAngle = -Math.PI / 2 - 0.55;
  s.sim.expansionMods!.guardrailMaxWallBounces = 1;
  s.sim.expansionMods!.guardrailBankedRangeMult = 1.0;
  s.aimX = 180;
  s.aimY = 380;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.bannerTimerMs = 0;
  s.bossBarBoundsApplied = false;
  s.bossLawBadgeVisible = false;
  s.breachFlashMs = 0;
  s.breachFlashTotalMs = 240;
  s.breachFlashPeakScale = 1.0;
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

function makeInstalledFastBatchGraphics(): {
  gfx: MockFastBatchGraphicsInst;
  pipeline: MockPipeline;
} {
  const pipeline = createMockPipeline(16384);
  const gfx = new MockFastBatchGraphics(pipeline);
  expect(
    installFastWebGLGraphicsBatch(
      gfx as unknown as Parameters<typeof installFastWebGLGraphicsBatch>[0],
    ),
  ).toBe(true);
  return { gfx, pipeline };
}

function flushFastBatchLayer(gfx: MockFastBatchGraphicsInst, pipeline: MockPipeline): void {
  const renderer = {
    pipelines: {
      set: () => pipeline,
      preBatch: () => {},
      postBatch: () => {},
    },
  };
  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    addToRenderList: () => {},
  };
  gfx.renderWebGL(renderer, gfx, camera);
  pipeline.flush();
}

function makeWebGLRecording(s: SceneInternals): MockWebGLGraphicsInst {
  return new MockWebGLGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
  );
}

function makeCanvas2DRecording(s: SceneInternals): MockCanvas2DGraphicsInst {
  const g = new MockCanvas2DGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
  );
  expect(typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');
  return g;
}

function activateAllReticleSubCues(s: SceneInternals, overheated: boolean): void {
  s.sim.turret.overheated = overheated;
  s.sim.turret.heat = overheated ? 75 : 82;
  s.sim.turret.fireCooldown = overheated ? 0 : 0.22;
  s.reticleChamberReadyMs = 0;
  s.reticleChamberBackingCooldownMs = 0;
  s.reticleChamberVisualActive = false;
  s.reticleHitConfirmKind = 5;
  s.reticleHitConfirmTotalMs = 110;
  s.reticleHitConfirmMs = 110;
  s.reticleThrottleShiftMs = 140;
  s.reticleThrottleShiftDir = 1;
  s.reticleCounterplayBreakKind = 1;
  s.reticleCounterplayBreakMs = 200;
  s.reticleCounterplayBreakCooldownMs = 0;
  s.reticleCounterplayBreakVisualActive = false;
  s.overheatUnlockReticleMs = overheated ? 0 : 120;
  if (s.spaceKey) {
    s.spaceKey.isDown = true;
  }
  s.manualCoolEngageMs = 120;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

describe('WebGL combat hot-path zero SEG_LEGACY / zero strokePath (Sightline, Bankshot, Breach Flash, Reticle)', () => {
  it('installFastWebGLGraphicsBatch keeps worldGfx & fxGfx 100% in SEG_FAST (0 strokePath, 0 SEG_LEGACY, 0 NaN vertices) with Sightline + Bankshot + Breach Flash + ALL Reticle cues active', () => {
    const { s } = mountCombatScene();
    const { gfx: fastWorld, pipeline: worldPipe } = makeInstalledFastBatchGraphics();
    const { gfx: fastFx, pipeline: fxPipe } = makeInstalledFastBatchGraphics();
    s.worldGfx = fastWorld;
    s.fxGfx = fastFx;

    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly aimAngle: number;
      readonly overheated: boolean;
      readonly flashEnabled: boolean;
      readonly flashIntensity: number;
      readonly reducedMotion: boolean;
      readonly shiftDir: number;
      readonly breakKind: number;
    }> = [
      {
        label: 'left-bankshot + active-reticle-all-cues + Flash-ON',
        aimAngle: -Math.PI / 2 - 0.65,
        overheated: false,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
        shiftDir: 1,
        breakKind: 1,
      },
      {
        label: 'right-bankshot + active-reticle-all-cues + Flash-OFF',
        aimAngle: -Math.PI / 2 + 0.65,
        overheated: false,
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: false,
        shiftDir: -1,
        breakKind: 2,
      },
      {
        label: 'overheated-lockX + bankshot + breachFlash + ReducedMotion',
        aimAngle: -Math.PI / 2 - 0.55,
        overheated: true,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: true,
        shiftDir: 1,
        breakKind: 1,
      },
    ];

    for (const sc of scenarios) {
      s.accessibility.flashEnabled = sc.flashEnabled;
      s.accessibility.flashIntensity = sc.flashIntensity;
      s.accessibility.reducedMotion = sc.reducedMotion;
      s.prefersReducedMotion = sc.reducedMotion;
      s.sim.turret.aimAngle = sc.aimAngle;
      s.breachFlashMs = 160;
      s.breachFlashTotalMs = 240;
      s.breachFlashPeakScale = 1.0;
      activateAllReticleSubCues(s, sc.overheated);
      s.reticleThrottleShiftDir = sc.shiftDir;
      s.reticleCounterplayBreakKind = sc.breakKind;
      s.renderInterp.snap(s.sim);

      s.renderWorld(1);

      const worldStats = getFastWebGLGraphicsBatchStats(fastWorld);
      const fxStats = getFastWebGLGraphicsBatchStats(fastFx);
      expect(worldStats, `${sc.label}: worldGfx batch installed`).not.toBeNull();
      expect(fxStats, `${sc.label}: fxGfx batch installed`).not.toBeNull();

      expect(fastWorld.strokePathCalls, `${sc.label}: worldGfx 0 strokePath`).toBe(0);
      expect(fastFx.strokePathCalls, `${sc.label}: fxGfx 0 strokePath`).toBe(0);
      expect(worldStats!.hasFastSeg, `${sc.label}: worldGfx uses SEG_FAST`).toBe(true);
      expect(worldStats!.hasLegacySeg, `${sc.label}: worldGfx 0 SEG_LEGACY`).toBe(false);
      expect(worldStats!.legacyCmdCount, `${sc.label}: worldGfx 0 legacyCmds`).toBe(0);
      expect(fastWorld.commandBuffer.length, `${sc.label}: worldGfx 0 commandBuffer growth`).toBe(0);

      expect(fxStats!.hasFastSeg, `${sc.label}: fxGfx uses SEG_FAST`).toBe(true);
      expect(fxStats!.hasLegacySeg, `${sc.label}: fxGfx 0 SEG_LEGACY`).toBe(false);
      expect(fxStats!.legacyCmdCount, `${sc.label}: fxGfx 0 legacyCmds`).toBe(0);
      expect(fastFx.commandBuffer.length, `${sc.label}: fxGfx 0 commandBuffer growth`).toBe(0);

      worldPipe.totalFlushedVertices = 0;
      worldPipe.nonFiniteVertexCount = 0;
      fxPipe.totalFlushedVertices = 0;
      fxPipe.nonFiniteVertexCount = 0;
      flushFastBatchLayer(fastWorld, worldPipe);
      flushFastBatchLayer(fastFx, fxPipe);

      expect(worldPipe.totalFlushedVertices, `${sc.label}: worldGfx flushed vertices > 0`).toBeGreaterThan(100);
      expect(fxPipe.totalFlushedVertices, `${sc.label}: fxGfx flushed vertices > 0`).toBeGreaterThan(100);
      expect(worldPipe.nonFiniteVertexCount, `${sc.label}: worldGfx 0 NaN vertices`).toBe(0);
      expect(fxPipe.nonFiniteVertexCount, `${sc.label}: fxGfx 0 NaN vertices`).toBe(0);
      expect(fastWorld.origWebGLCalls, `${sc.label}: worldGfx never fell back to orig renderWebGL`).toBe(0);
      expect(fastFx.origWebGLCalls, `${sc.label}: fxGfx never fell back to orig renderWebGL`).toBe(0);
    }
  });

  it('enforces strict 2-Pass ordering, exact highway/HUD top-clip bounds, and 0 orphan fillStyle on Sightline, Bankshot, Breach Flash, and unified Player Aim Reticle on WebGL', () => {
    const { s } = mountCombatScene();

    // 1. Sightline isolated: strict 2-Pass (0x0d1015 before fg), 0 strokePath, 0 orphan fillStyle,
    //    AND strict top-clipping at worldAimClipTopY (114 Boss HP Bar / 134 Live Law Badge) with zero corner bleed!
    for (const [label, bossVisible, lawVisible, expectedMinY] of [
      ['normal highway', false, false, TOP_ENGAGE_Y],
      ['Boss HP Bar active', true, false, 114],
      ['Boss HP Bar + Live Law Badge active', true, true, 134],
    ] as const) {
      const world = makeWebGLRecording(s);
      s.worldGfx = world;
      s.fxGfx = makeWebGLRecording(s);
      s.sim.expansionMods!.guardrailMaxWallBounces = 0;
      s.sim.turret.aimAngle = -Math.PI / 2 - 0.25;
      s.renderInterp.snap(s.sim);
      const bp = s.bossPresentation.getState();
      (bp.bar as { visible: boolean; alpha: number }).visible = bossVisible;
      (bp.bar as { visible: boolean; alpha: number }).alpha = bossVisible ? 1 : 0;
      s.bossLawBadgeVisible = lawVisible;

      // Capture baseline without sightline (victory hides sightline); 'upgrade' draws sightline
      // while keeping aim-preview, bankshot, and combat-only turret cues identical to 'victory'.
      s.sim.phase = 'victory';
      s.renderWorld(1);
      const baseOps = world.ops.slice();
      const baseStyles = world.fillStyles.slice();

      s.sim.phase = 'upgrade';
      s.renderWorld(1);
      s.sim.phase = 'combat';

      const sightOps = diffAddedOps(baseOps, world.ops);
      const sightStyles = diffAddedFillStyles(baseStyles, world.fillStyles);
      const sightOrder = countDarkAfterBright(sightOps);
      expect(world.strokePathCalls, `Sightline ${label}: 0 strokePath`).toBe(0);
      expect(world.nanCount, `Sightline ${label}: 0 NaN`).toBe(0);
      expect(sightOrder.darkCount, `Sightline ${label}: has dark backing tris`).toBeGreaterThan(10);
      expect(sightOrder.brightCount, `Sightline ${label}: has foreground tris`).toBeGreaterThan(10);
      expect(sightOrder.darkAfterBright, `Sightline ${label}: strict 2-Pass dark before fg`).toBe(0);
      expect(sightStyles.length, `Sightline ${label}: exact 2 batched fillStyle calls (dark + fg)`).toBe(2);
      expect(countOrphanFillStyles(sightStyles), `Sightline ${label}: 0 orphan fillStyle`).toBe(0);
      expect(countConsecutiveDuplicateFillStyles(sightStyles), `Sightline ${label}: 0 dup fillStyle`).toBe(0);
      for (const op of sightOps) {
        expect(op.minX, `Sightline ${label}: minX >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(op.maxX, `Sightline ${label}: maxX <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(op.minY, `Sightline ${label}: minY >= ${expectedMinY}`).toBeGreaterThanOrEqual(expectedMinY - 1e-4);
      }
    }

    // 1b. Sightline degenerate/sub-threshold sightLen emits 0 orphan fillStyle
    {
      const world = makeWebGLRecording(s);
      s.worldGfx = world;
      s.fxGfx = makeWebGLRecording(s);
      const bp = s.bossPresentation.getState();
      (bp.bar as { visible: boolean; alpha: number }).visible = false;
      (bp.bar as { visible: boolean; alpha: number }).alpha = 0;
      s.bossLawBadgeVisible = false;
      const savedDelivery = s.sim.turret.spec.delivery;
      const savedX = s.sim.turret.x;
      s.sim.turret.spec = { ...s.sim.turret.spec, delivery: undefined };
      // Position turret so sightStartX is 1.5e-5 inside roadRight - 1, giving sightLen = 1.5e-5 (>1e-6, <=3.16e-5)
      s.sim.turret.aimAngle = 0;
      s.sim.turret.x = ROAD_RIGHT - 1 - 42 - 1.5e-5;
      s.renderInterp.snap(s.sim);
      s.sim.phase = 'combat';
      s.renderWorld(1);
      expect(countOrphanFillStyles(world.fillStyles), 'Sub-threshold sightLen emits 0 orphan fillStyle').toBe(0);
      expect(world.strokePathCalls).toBe(0);
      s.sim.turret.x = savedX;
      s.sim.turret.spec = { ...s.sim.turret.spec, delivery: savedDelivery };
    }

    // 2. Bankshot ricochet preview isolated: strict 2-Pass, highway-clipped, 2 fillStyles, 0 orphan fillStyle
    for (const [sideLabel, aimAngle] of [
      ['left-wall', -Math.PI / 2 - 0.68],
      ['right-wall', -Math.PI / 2 + 0.68],
    ] as const) {
      const world = makeWebGLRecording(s);
      s.worldGfx = world;
      s.fxGfx = makeWebGLRecording(s);
      s.sim.turret.aimAngle = aimAngle;
      s.renderInterp.snap(s.sim);

      s.sim.expansionMods!.guardrailMaxWallBounces = 0;
      s.renderWorld(1);
      const baseOps = world.ops.slice();
      const baseStyles = world.fillStyles.slice();

      s.sim.expansionMods!.guardrailMaxWallBounces = 1;
      s.renderWorld(1);
      const bankOps = diffAddedOps(baseOps, world.ops);
      const bankStyles = diffAddedFillStyles(baseStyles, world.fillStyles);
      const bankOrder = countDarkAfterBright(bankOps);

      expect(world.strokePathCalls, `Bankshot ${sideLabel}: 0 strokePath`).toBe(0);
      expect(world.nanCount, `Bankshot ${sideLabel}: 0 NaN`).toBe(0);
      expect(bankOrder.darkCount, `Bankshot ${sideLabel}: has dark backing tris`).toBeGreaterThan(6);
      expect(bankOrder.brightCount, `Bankshot ${sideLabel}: has fg tris`).toBeGreaterThan(6);
      expect(bankOrder.darkAfterBright, `Bankshot ${sideLabel}: strict 2-Pass dark before fg`).toBe(0);
      expect(bankStyles.length, `Bankshot ${sideLabel}: exact 2 batched fillStyle calls`).toBe(2);
      expect(countOrphanFillStyles(bankStyles), `Bankshot ${sideLabel}: 0 orphan fillStyle`).toBe(0);
      for (const op of bankOps) {
        expect(op.minX, `Bankshot ${sideLabel}: minX >= ROAD_LEFT + 1`).toBeGreaterThanOrEqual(ROAD_LEFT + 1 - 1e-4);
        expect(op.maxX, `Bankshot ${sideLabel}: maxX <= ROAD_RIGHT - 1`).toBeLessThanOrEqual(ROAD_RIGHT - 1 + 1e-4);
        expect(op.minY, `Bankshot ${sideLabel}: minY >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(op.maxY, `Bankshot ${sideLabel}: maxY <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    // 2b. Bankshot with collapsed clip rect (defenseLineY <= clipTopY) emits 0 orphan fillStyle
    {
      const world = makeWebGLRecording(s);
      s.worldGfx = world;
      s.fxGfx = makeWebGLRecording(s);
      s.sim.turret.aimAngle = -Math.PI / 2 - 0.68;
      s.renderInterp.snap(s.sim);
      const mutableWorld = s.sim.world as { roadLeft: number; roadRight: number; defenseLineY: number };
      const savedDefY = mutableWorld.defenseLineY;
      mutableWorld.defenseLineY = TOP_ENGAGE_Y;

      s.sim.expansionMods!.guardrailMaxWallBounces = 0;
      s.renderWorld(1);
      const baseStyles = world.fillStyles.slice();

      s.sim.expansionMods!.guardrailMaxWallBounces = 1;
      s.renderWorld(1);
      const addedBankStyles = diffAddedFillStyles(baseStyles, world.fillStyles);
      expect(addedBankStyles.length, 'Bankshot collapsed clip rect emits 0 fillStyle calls').toBe(0);
      expect(countOrphanFillStyles(addedBankStyles), 'Bankshot collapsed clip rect emits 0 orphan fillStyle').toBe(0);
      expect(world.strokePathCalls).toBe(0);
      mutableWorld.defenseLineY = savedDefY;
    }

    // 3. Defense-line breach flash isolated: 0 strokePath, 0x0d1015 5px backing before 3px fg rect
    for (const [fLabel, fOn, fInt, expectedFg] of [
      ['Flash-ON', true, 1.0, 0xfb923c],
      ['Flash-OFF', false, 0, 0xf46060],
    ] as const) {
      const fx = makeWebGLRecording(s);
      s.worldGfx = makeWebGLRecording(s);
      s.fxGfx = fx;
      s.accessibility.flashEnabled = fOn;
      s.accessibility.flashIntensity = fInt;
      s.breachFlashMs = 0;
      s.renderWorld(1);
      const baseOps = fx.ops.slice();

      s.breachFlashMs = 150;
      s.breachFlashTotalMs = 240;
      s.breachFlashPeakScale = 1.0;
      s.renderWorld(1);
      const breachOps = diffAddedOps(baseOps, fx.ops);
      expect(fx.strokePathCalls, `Breach ${fLabel}: 0 strokePath`).toBe(0);
      expect(fx.nanCount, `Breach ${fLabel}: 0 NaN`).toBe(0);

      const darkStrip = breachOps.find((o) => o.kind === 'rect' && o.color === 0x0d1015);
      const fgStrip = breachOps.find((o) => o.kind === 'rect' && o.color === expectedFg);
      expect(darkStrip, `Breach ${fLabel}: dark backing rect present`).toBeDefined();
      expect(fgStrip, `Breach ${fLabel}: fg rect present`).toBeDefined();
      expect(darkStrip!.order, `Breach ${fLabel}: dark strip strictly before fg strip`).toBeLessThan(fgStrip!.order);
      expect(darkStrip!.minX).toBe(ROAD_LEFT);
      expect(darkStrip!.maxX).toBe(ROAD_RIGHT);
      expect(darkStrip!.maxY - darkStrip!.minY).toBeCloseTo(5, 5);
      expect(fgStrip!.maxY - fgStrip!.minY).toBeCloseTo(3, 5);
      s.breachFlashMs = 0;
    }

    // 4. Unified Player Aim Reticle: ALL reticle sub-cues active simultaneously (base crosshair +
    //    thermal arc + chambering disk/arc + hit-confirm + throttle-shift + manual-cool +
    //    counterplay-break + overheat-unlock snap ring) MUST emit strict darkAfterBright === 0,
    //    0 strokePath, 0 consecutive duplicate fillStyle, and 0 orphan fillStyle!
    {
      const fx = makeWebGLRecording(s);
      s.worldGfx = makeWebGLRecording(s);
      s.fxGfx = fx;
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1.0;
      s.breachFlashMs = 0;
      s.aimX = 270;
      s.aimY = 380;
      activateAllReticleSubCues(s, false);

      s.sim.phase = 'upgrade';
      s.renderWorld(1);
      const baseOps = fx.ops.slice();
      const baseStyles = fx.fillStyles.slice();

      s.sim.phase = 'combat';
      activateAllReticleSubCues(s, false);
      s.renderWorld(1);
      const retOps = diffAddedOps(baseOps, fx.ops);
      const retStyles = diffAddedFillStyles(baseStyles, fx.fillStyles);
      const retOrder = countDarkAfterBright(retOps);

      expect(fx.strokePathCalls, 'Unified Reticle: 0 strokePath').toBe(0);
      expect(fx.nanCount, 'Unified Reticle: 0 NaN').toBe(0);
      expect(retOrder.darkCount, 'Unified Reticle: dark backings present (base + chamber + break + unlock)').toBeGreaterThan(80);
      expect(retOrder.brightCount, 'Unified Reticle: bright foregrounds present').toBeGreaterThan(80);
      expect(
        retOrder.darkAfterBright,
        'Unified Reticle: ALL dark backings strictly before ALL bright foregrounds (darkAfterBright === 0)',
      ).toBe(0);
      expect(
        countConsecutiveDuplicateFillStyles(retStyles),
        'Unified Reticle: 0 consecutive duplicate fillStyle (shared 0x090b10@0.92 batch)',
      ).toBe(0);
      expect(countOrphanFillStyles(retStyles), 'Unified Reticle: 0 orphan fillStyle').toBe(0);

      // [R5 Part B #5]: Also cover WebGL isolated overheated=true (lock-X + r=18@0.88 + counterplayBreak)
      // AND chamberDrawMode === 2 (fireCooldown = 0, reticleChamberReadyMs = 50 ready-pip fillPolyDisk)
      for (const variant of ['overheated-true', 'chamber-ready-mode2'] as const) {
        const fxVar = makeWebGLRecording(s);
        s.worldGfx = makeWebGLRecording(s);
        s.fxGfx = fxVar;
        s.sim.phase = 'upgrade';
        activateAllReticleSubCues(s, variant === 'overheated-true');
        if (variant === 'chamber-ready-mode2') {
          s.sim.turret.fireCooldown = 0;
          s.reticleChamberReadyMs = 50;
        }
        s.renderWorld(1);
        const varBaseOps = fxVar.ops.slice();
        const varBaseStyles = fxVar.fillStyles.slice();

        s.sim.phase = 'combat';
        activateAllReticleSubCues(s, variant === 'overheated-true');
        if (variant === 'chamber-ready-mode2') {
          s.sim.turret.fireCooldown = 0;
          s.reticleChamberReadyMs = 50;
        }
        s.renderWorld(1);
        const varOps = diffAddedOps(varBaseOps, fxVar.ops);
        const varStyles = diffAddedFillStyles(varBaseStyles, fxVar.fillStyles);
        const varOrder = countDarkAfterBright(varOps);
        expect(fxVar.strokePathCalls, `Unified Reticle (${variant}): 0 strokePath`).toBe(0);
        expect(fxVar.nanCount, `Unified Reticle (${variant}): 0 NaN`).toBe(0);
        expect(varOrder.darkCount, `Unified Reticle (${variant}): dark backings present`).toBeGreaterThan(60);
        expect(varOrder.brightCount, `Unified Reticle (${variant}): bright foregrounds present`).toBeGreaterThan(60);
        expect(
          varOrder.darkAfterBright,
          `Unified Reticle (${variant}): strict 2-Pass darkAfterBright === 0`,
        ).toBe(0);
        expect(
          countConsecutiveDuplicateFillStyles(varStyles),
          `Unified Reticle (${variant}): 0 consecutive duplicate fillStyle`,
        ).toBe(0);
        expect(countOrphanFillStyles(varStyles), `Unified Reticle (${variant}): 0 orphan fillStyle`).toBe(0);
      }
      s.reticleChamberReadyMs = 0;
    }
  });

  it('fails closed with 0 NaN vertices and 0 SEG_LEGACY when aim, turret angle, or breach road coordinates are non-finite', () => {
    const { s } = mountCombatScene();
    const { gfx: fastWorld, pipeline: worldPipe } = makeInstalledFastBatchGraphics();
    const { gfx: fastFx, pipeline: fxPipe } = makeInstalledFastBatchGraphics();
    s.worldGfx = fastWorld;
    s.fxGfx = fastFx;

    const mutableWorld = s.sim.world as { roadLeft: number; roadRight: number; defenseLineY: number };
    const savedRoadLeft = mutableWorld.roadLeft;
    const savedRoadRight = mutableWorld.roadRight;
    const savedDefY = mutableWorld.defenseLineY;

    try {
      // Corrupt aimX/aimY (NaN / +Infinity) + active breach flash with non-finite roadLeft + non-finite aimAngle
      s.aimX = Number.NaN;
      s.aimY = Number.POSITIVE_INFINITY;
      s.sim.turret.aimAngle = Number.NaN;
      s.breachFlashMs = 140;
      s.breachFlashTotalMs = 240;
      s.breachFlashPeakScale = 1.0;
      mutableWorld.roadLeft = Number.NaN;
      s.renderInterp.snap(s.sim);
      activateAllReticleSubCues(s, true);

      s.renderWorld(1);

      const worldStats = getFastWebGLGraphicsBatchStats(fastWorld)!;
      const fxStats = getFastWebGLGraphicsBatchStats(fastFx)!;
      expect(fastWorld.strokePathCalls, 'corrupt worldGfx: 0 strokePath').toBe(0);
      expect(fastFx.strokePathCalls, 'corrupt fxGfx: 0 strokePath').toBe(0);
      expect(worldStats.hasLegacySeg, 'corrupt worldGfx: 0 SEG_LEGACY').toBe(false);
      expect(fxStats.hasLegacySeg, 'corrupt fxGfx: 0 SEG_LEGACY').toBe(false);

      flushFastBatchLayer(fastWorld, worldPipe);
      flushFastBatchLayer(fastFx, fxPipe);
      expect(worldPipe.nonFiniteVertexCount, 'corrupt worldGfx: 0 NaN vertices').toBe(0);
      expect(fxPipe.nonFiniteVertexCount, 'corrupt fxGfx: 0 NaN vertices').toBe(0);
      expect(Number.isFinite(s.lastReticleX), 'lastReticleX remains finite').toBe(true);
      expect(Number.isFinite(s.lastReticleY), 'lastReticleY remains finite').toBe(true);
      expect(s.lastReticleX).toBe(TURRET_X);

      // Also verify recording WebGL graphics sees 0 NaN on same corrupt state
      const recWorld = makeWebGLRecording(s);
      const recFx = makeWebGLRecording(s);
      s.worldGfx = recWorld;
      s.fxGfx = recFx;
      s.renderWorld(1);
      expect(recWorld.nanCount, 'recording worldGfx: 0 NaN').toBe(0);
      expect(recFx.nanCount, 'recording fxGfx: 0 NaN').toBe(0);

      // [R5 Part B #2 (P1) & #5]: Breach flash MUST fail closed with 0 SEG_LEGACY & 0 non-finite rects on
      // roadSpan overflow (-1e308..1e308 -> Infinity), >65536 coords, and float32 sub-ULP width (50..50+1e-6)
      for (const [caseLabel, rLeft, rRight] of [
        ['roadSpan-overflow-Infinity', -1e308, 1e308],
        ['sub-ULP-float32-width', 50, 50 + 1e-6],
        ['exceeds-FAST_RECT_MAX_COORD', 70000, 70440],
        ['wide-span-exceeds-65536', -50000, 50000],
      ] as const) {
        const { gfx: fw, pipeline: wp } = makeInstalledFastBatchGraphics();
        const { gfx: ff, pipeline: fp } = makeInstalledFastBatchGraphics();
        s.worldGfx = fw;
        s.fxGfx = ff;
        s.aimX = 270;
        s.aimY = 380;
        s.sim.turret.aimAngle = -Math.PI * 0.5;
        s.breachFlashMs = 140;
        s.breachFlashTotalMs = 240;
        s.breachFlashPeakScale = 1.0;
        mutableWorld.roadLeft = rLeft;
        mutableWorld.roadRight = rRight;
        mutableWorld.defenseLineY = savedDefY;
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);

        const fxCaseStats = getFastWebGLGraphicsBatchStats(ff)!;
        expect(ff.strokePathCalls, `R5-B#2 ${caseLabel}: fxGfx 0 strokePath`).toBe(0);
        expect(fxCaseStats.hasLegacySeg, `R5-B#2 ${caseLabel}: fxGfx 0 SEG_LEGACY`).toBe(false);
        expect(fxCaseStats.legacyCmdCount, `R5-B#2 ${caseLabel}: fxGfx 0 legacyCmdCount`).toBe(0);
        flushFastBatchLayer(fw, wp);
        flushFastBatchLayer(ff, fp);
        expect(fp.nonFiniteVertexCount, `R5-B#2 ${caseLabel}: fxGfx 0 non-finite vertices`).toBe(0);
      }
    } finally {
      mutableWorld.roadLeft = savedRoadLeft;
      mutableWorld.roadRight = savedRoadRight;
      mutableWorld.defenseLineY = savedDefY;
    }
  });

  it('preserves 100% Canvas2D strokePath() fallback parity across Sightline, Bankshot, Breach Flash, and Reticle (normal + overheated) with 0 NaN and strict 2-Pass order', () => {
    const { s } = mountCombatScene();

    for (const [modeLabel, overheated] of [
      ['active-all-cues', false],
      ['overheated-lockX', true],
    ] as const) {
      const c2dWorld = makeCanvas2DRecording(s);
      const c2dFx = makeCanvas2DRecording(s);
      s.worldGfx = c2dWorld;
      s.fxGfx = c2dFx;
      s.sim.turret.aimAngle = -Math.PI / 2 - 0.65;
      s.sim.expansionMods!.guardrailMaxWallBounces = 1;
      s.breachFlashMs = 150;
      s.breachFlashTotalMs = 240;
      s.breachFlashPeakScale = 1.0;
      s.aimX = 270;
      s.aimY = 380;
      activateAllReticleSubCues(s, overheated);
      s.renderInterp.snap(s.sim);

      s.renderWorld(1);

      expect(c2dWorld.nanCount, `Canvas2D ${modeLabel} worldGfx: 0 NaN`).toBe(0);
      expect(c2dFx.nanCount, `Canvas2D ${modeLabel} fxGfx: 0 NaN`).toBe(0);
      // Sightline (2 strokePath) + Bankshot (2 strokePath) + Turret rings/arcs emit Canvas2D strokePath()
      expect(c2dWorld.strokePathCalls, `Canvas2D ${modeLabel} worldGfx emits strokePath`).toBeGreaterThanOrEqual(4);
      // Breach flash (2 strokePath) + Reticle crosshair/lock-X/ticks/chevrons/rings emit Canvas2D strokePath()
      expect(c2dFx.strokePathCalls, `Canvas2D ${modeLabel} fxGfx emits strokePath`).toBeGreaterThanOrEqual(8);

      // Isolate Canvas2D reticle alone to confirm strict 2-Pass darkAfterBright === 0 parity!
      s.breachFlashMs = 0;
      s.sim.phase = 'upgrade';
      s.renderWorld(1);
      const baseFxOps = c2dFx.ops.slice();

      s.sim.phase = 'combat';
      activateAllReticleSubCues(s, overheated);
      s.renderWorld(1);
      const retOps = diffAddedOps(baseFxOps, c2dFx.ops);
      const retOrder = countDarkAfterBright(retOps);
      expect(retOrder.darkCount, `Canvas2D ${modeLabel} reticle has dark backings`).toBeGreaterThan(0);
      expect(retOrder.brightCount, `Canvas2D ${modeLabel} reticle has bright foregrounds`).toBeGreaterThan(0);
      expect(
        retOrder.darkAfterBright,
        `Canvas2D ${modeLabel} reticle preserves strict 2-Pass darkAfterBright === 0`,
      ).toBe(0);
    }
  });
});
