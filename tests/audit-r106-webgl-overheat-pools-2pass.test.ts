import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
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
  currentBatch: MockBatch | null;
  currentUnit: number;
  onBatch: () => void;
  shouldFlush(amount?: number): boolean;
  flush(): MockPipeline;
  setTexture2D(): number;
}

function createMockPipeline(vertexCapacity = 4096): MockPipeline {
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

      public renderWebGL(): void {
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

interface BlastBandSlot {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright: boolean;
}

interface SlagMineBlastSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  remainingMs: number;
  lifeMs: number;
  empowered: boolean;
  seed: number;
  bright: boolean;
}

interface BarrageBoltSlot {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

interface BossFlankCueSlot {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  targetRadius: number;
  isWarder: boolean;
  cueKind: 0 | 1 | 2 | 3;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: MutableAccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  bannerTimerMs: number;
  aimX: number;
  aimY: number;
  lastReticleValid: boolean;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleColor: number;
  lastReticleRecoilKickPx: number;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  fxGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  hudGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst;
  textures: { keys: Map<string, { width: number; height: number }> };
  blastBands: BlastBandSlot[];
  slagMineBlastFxPool: SlagMineBlastSlot[];
  barrageBoltPool: BarrageBoltSlot[];
  bossFlankCuePool: BossFlankCueSlot[];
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
  renderHud: () => void;
  drawBarrageBolts: (
    fx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst,
    flashVisible: boolean,
    flashIntensity: number,
  ) => boolean;
  drawBossFlankCues: (
    fx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst | MockFastBatchGraphicsInst,
    flashVisible: boolean,
    flashIntensity: number,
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
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.throttleTier = 1;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.bannerTimerMs = 0;
  s.bossBarBoundsApplied = false;
  s.bossLawBadgeVisible = false;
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

function makeCanvas2D(s: SceneInternals): MockCanvas2DGraphicsInst {
  const g = new MockCanvas2DGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
  );
  expect(typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');
  return g;
}

function makeInstalledFastBatchGraphics(): {
  gfx: MockFastBatchGraphicsInst;
  pipeline: MockPipeline;
} {
  const pipeline = createMockPipeline(8192);
  const gfx = new MockFastBatchGraphics(pipeline);
  expect(installFastWebGLGraphicsBatch(gfx as unknown as Parameters<typeof installFastWebGLGraphicsBatch>[0])).toBe(
    true,
  );
  return { gfx, pipeline };
}

function setActiveBossWarning(s: SceneInternals): void {
  const warn = s.bossPresentation.getState().warning as unknown as MutableBossWarning;
  warn.warningActive = true;
  warn.bannerAlpha = 1;
  warn.bannerSlideOffsetY = 0;
  warn.edgePulseAlpha = 0.6;
  warn.corridorAlpha = 0.5;
  warn.corridorLineY = 216;
  warn.countdownText = '3.0s';
  warn.bossName = '终烬执潮者';
  warn.tideNumber = 20;
}

function diffAddedOps(baseOps: readonly RecordedOp[], fullOps: readonly RecordedOp[]): readonly RecordedOp[] {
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
    Math.abs(baseStyles[prefixLen]!.alpha - fullStyles[prefixLen]!.alpha) < 1e-9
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
    ) < 1e-9
  ) {
    suffixLen += 1;
  }
  return fullStyles.slice(prefixLen, fullStyles.length - suffixLen);
}

function captureWorldFxReticleOps(s: SceneInternals): {
  readonly ops: readonly RecordedOp[];
  readonly styles: readonly RecordedFillStyle[];
  readonly strokePathCalls: number;
  readonly nanCount: number;
} {
  const fx = s.fxGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  const prevPhase = s.sim.phase;

  s.sim.phase = 'upgrade';
  s.renderWorld(1);
  const baseOps = fx.ops.slice();
  const baseStyles = fx.fillStyles.slice();

  s.sim.phase = prevPhase;
  s.renderWorld(1);
  const fullOps = fx.ops.slice();
  const fullStyles = fx.fillStyles.slice();

  return {
    ops: diffAddedOps(baseOps, fullOps),
    styles: diffAddedFillStyles(baseStyles, fullStyles),
    strokePathCalls: fx.strokePathCalls,
    nanCount: fx.nanCount,
  };
}

function captureHudGhostReticleOps(s: SceneInternals): {
  readonly ops: readonly RecordedOp[];
  readonly styles: readonly RecordedFillStyle[];
  readonly strokePathCalls: number;
  readonly nanCount: number;
} {
  const hud = s.hudGfx as MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  s.lastReticleValid = false;
  s.renderHud();
  const baseOps = hud.ops.slice();
  const baseStyles = hud.fillStyles.slice();

  s.lastReticleValid = true;
  s.renderHud();
  const fullOps = hud.ops.slice();
  const fullStyles = hud.fillStyles.slice();

  return {
    ops: diffAddedOps(baseOps, fullOps),
    styles: diffAddedFillStyles(baseStyles, fullStyles),
    strokePathCalls: hud.strokePathCalls,
    nanCount: hud.nanCount,
  };
}

function captureIsolatedWorldFxOps(
  s: SceneInternals,
  setupActive: () => void,
  clearActive: () => void,
): {
  readonly ops: readonly RecordedOp[];
  readonly strokePathCalls: number;
  readonly nanCount: number;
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
    strokePathCalls: fx.strokePathCalls,
    nanCount: fx.nanCount,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

describe('[R106 Item 1 · 47a88261 #2] WebGL overheat lock-X zero SEG_LEGACY + strict 2-Pass (fxGfx & hudGfx)', () => {
  it('fxGfx overheated main reticle enforces strict 2-Pass (darkAfterBright === 0, zero dup fillStyle) on both WebGL and Canvas2D across partial arc & full ring', () => {
    const { s } = mountCleanScene();
    s.aimX = 270;
    s.aimY = 360;
    s.visualTimeMs = 180;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.overheated = true;

    for (const [flashLabel, flashEnabled, flashIntensity, reducedMotion] of [
      ['Flash-ON 100%', true, 1.0, false],
      ['Flash-50%', true, 0.5, false],
      ['Flash-OFF', false, 0, false],
      ['ReducedMotion', true, 1.0, true],
    ] as const) {
      s.accessibility.flashEnabled = flashEnabled;
      s.accessibility.flashIntensity = flashIntensity;
      s.accessibility.reducedMotion = reducedMotion;

      for (const [heatLabel, heatVal] of [
        ['partial-arc', 75],
        ['full-ring', 100],
      ] as const) {
        s.sim.turret.heat = heatVal;

        // WebGL fast path
        s.fxGfx = new MockWebGLGraphics(
          s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
        );
        const wgl = captureWorldFxReticleOps(s);
        const wglStats = countDarkAfterBright(wgl.ops);
        expect(wgl.strokePathCalls, `fxGfx WebGL ${flashLabel} ${heatLabel}: 0 strokePath`).toBe(0);
        expect(wgl.nanCount, `fxGfx WebGL ${flashLabel} ${heatLabel}: 0 NaN`).toBe(0);
        expect(wglStats.darkCount, `fxGfx WebGL ${flashLabel} ${heatLabel}: has dark ops`).toBeGreaterThan(40);
        expect(wglStats.brightCount, `fxGfx WebGL ${flashLabel} ${heatLabel}: has bright ops`).toBeGreaterThan(40);
        expect(
          wglStats.darkAfterBright,
          `fxGfx WebGL ${flashLabel} ${heatLabel}: strict 2-Pass darkAfterBright === 0`,
        ).toBe(0);
        expect(
          countConsecutiveDuplicateFillStyles(wgl.styles),
          `fxGfx WebGL ${flashLabel} ${heatLabel}: zero consecutive duplicate fillStyle`,
        ).toBe(0);

        // Verify lock-X emits exactly 4 dark backing tris + 4 bright foreground tris (8 tris / 4 quads) inside r <= 8px
        const innerLockTris = wgl.ops.filter(
          (op) =>
            op.kind === 'tri' &&
            op.minX >= 270 - 8.5 &&
            op.maxX <= 270 + 8.5 &&
            op.minY >= 360 - 8.5 &&
            op.maxY <= 360 + 8.5,
        );
        const darkLockTris = innerLockTris.filter((op) => op.color === 0x090b10);
        const brightLockTris = innerLockTris.filter((op) => op.color !== 0x090b10);
        expect(darkLockTris.length, `fxGfx WebGL ${flashLabel} ${heatLabel}: 4 dark lock-X tris`).toBe(4);
        expect(brightLockTris.length, `fxGfx WebGL ${flashLabel} ${heatLabel}: 4 bright lock-X tris`).toBe(4);
        expect(
          Math.max(...darkLockTris.map((t) => t.order)),
          `fxGfx WebGL ${flashLabel} ${heatLabel}: lock-X dark precedes lock-X bright`,
        ).toBeLessThan(Math.min(...brightLockTris.map((t) => t.order)));

        // Canvas2D fallback path
        s.fxGfx = makeCanvas2D(s);
        const c2d = captureWorldFxReticleOps(s);
        const c2dStats = countDarkAfterBright(c2d.ops);
        expect(c2d.nanCount, `fxGfx Canvas2D ${flashLabel} ${heatLabel}: 0 NaN`).toBe(0);
        expect(c2dStats.darkCount, `fxGfx Canvas2D ${flashLabel} ${heatLabel}: 4 dark strokes`).toBe(4);
        expect(c2dStats.brightCount, `fxGfx Canvas2D ${flashLabel} ${heatLabel}: 4 bright strokes`).toBe(4);
        expect(
          c2dStats.darkAfterBright,
          `fxGfx Canvas2D ${flashLabel} ${heatLabel}: strict 2-Pass darkAfterBright === 0`,
        ).toBe(0);
      }
    }
  });

  it('installFastWebGLGraphicsBatch keeps BOTH fxGfx and hudGfx 100% in SEG_FAST (0 SEG_LEGACY, 0 strokePath, 0 commandBuffer growth) while overheated with Boss warning ghost reticle', () => {
    const { s } = mountCleanScene();
    const { gfx: fastFx } = makeInstalledFastBatchGraphics();
    const { gfx: fastHud } = makeInstalledFastBatchGraphics();
    s.fxGfx = fastFx;
    s.hudGfx = fastHud;

    s.aimX = 270;
    s.aimY = 250;
    s.visualTimeMs = 240;
    s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100, overheatUnlockRatio: 0.25 };
    s.sim.turret.overheated = true;
    s.lastReticleX = 270;
    s.lastReticleY = 250;
    s.lastReticleColor = 0xf87171;
    s.lastReticleRecoilKickPx = 0;
    s.lastReticleValid = true;
    setActiveBossWarning(s);

    for (const heatVal of [75, 100] as const) {
      s.sim.turret.heat = heatVal;
      s.renderWorld(1);
      s.renderHud();

      const fxStats = getFastWebGLGraphicsBatchStats(fastFx);
      expect(fxStats).not.toBeNull();
      expect(fxStats!.hasFastSeg, `fxGfx heat=${heatVal}: uses SEG_FAST`).toBe(true);
      expect(fxStats!.hasLegacySeg, `fxGfx heat=${heatVal}: 0 SEG_LEGACY`).toBe(false);
      expect(fxStats!.triCount, `fxGfx heat=${heatVal}: emits fast triangles`).toBeGreaterThan(80);
      expect(fastFx.strokePathCalls, `fxGfx heat=${heatVal}: 0 strokePath`).toBe(0);
      expect(fastFx.commandBuffer.length, `fxGfx heat=${heatVal}: 0 legacy commandBuffer growth`).toBe(0);

      const hudStats = getFastWebGLGraphicsBatchStats(fastHud);
      expect(hudStats).not.toBeNull();
      expect(hudStats!.hasFastSeg, `hudGfx heat=${heatVal}: uses SEG_FAST`).toBe(true);
      expect(hudStats!.hasLegacySeg, `hudGfx heat=${heatVal}: 0 SEG_LEGACY`).toBe(false);
      expect(hudStats!.triCount, `hudGfx heat=${heatVal}: emits fast triangles`).toBeGreaterThan(80);
      expect(fastHud.strokePathCalls, `hudGfx heat=${heatVal}: 0 strokePath`).toBe(0);
      expect(fastHud.commandBuffer.length, `hudGfx heat=${heatVal}: 0 legacy commandBuffer growth`).toBe(0);
    }

    // Also confirm hudGfx ghost reticle has zero consecutive duplicate fillStyle & darkAfterBright === 0
    s.hudGfx = new MockWebGLGraphics(
      s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
    );
    s.sim.turret.heat = 75;
    const hudGhost = captureHudGhostReticleOps(s);
    const hudStats = countDarkAfterBright(hudGhost.ops);
    expect(hudGhost.strokePathCalls).toBe(0);
    expect(hudStats.darkAfterBright).toBe(0);
    expect(countConsecutiveDuplicateFillStyles(hudGhost.styles)).toBe(0);
  });
});

describe('[R106 Item 2 · R103-P1-3] Pool-level strict 2-Pass for drawBarrageBolts, drawBossFlankCues & slagMineBlastFxPool', () => {
  it('slagMineBlastFxPool enforces pool-level strict 2-Pass (darkAfterBright === 0, 0 SEG_LEGACY, 0 strokePath) across concurrent mixed bright + throttled empowered/normal slots on WebGL and Canvas2D', () => {
    const { s } = mountCleanScene();

    const clearPool = (): void => {
      for (let i = 0; i < s.slagMineBlastFxPool.length; i += 1) {
        s.slagMineBlastFxPool[i]!.active = false;
      }
    };

    const seedMixedPool = (): void => {
      clearPool();
      // Slot 0: throttled (!bright) BEFORE bright slots -> catches single-loop dark-after-throttled bug!
      const slot0 = s.slagMineBlastFxPool[0]!;
      slot0.active = true;
      slot0.x = 260;
      slot0.y = 420;
      slot0.radiusPx = 76;
      slot0.remainingMs = 260;
      slot0.lifeMs = 340;
      slot0.empowered = false;
      slot0.seed = 11;
      slot0.bright = false;

      // Slot 1: bright empowered blast
      const slot1 = s.slagMineBlastFxPool[1]!;
      slot1.active = true;
      slot1.x = 270;
      slot1.y = 430;
      slot1.radiusPx = 88;
      slot1.remainingMs = 280;
      slot1.lifeMs = 340;
      slot1.empowered = true;
      slot1.seed = 42;
      slot1.bright = true;

      // Slot 2: throttled empowered
      const slot2 = s.slagMineBlastFxPool[2]!;
      slot2.active = true;
      slot2.x = 280;
      slot2.y = 440;
      slot2.radiusPx = 82;
      slot2.remainingMs = 240;
      slot2.lifeMs = 340;
      slot2.empowered = true;
      slot2.seed = 77;
      slot2.bright = false;

      // Slot 3: second bright normal blast overlapping slot 1 -> catches dark-after-bright across bright slots!
      const slot3 = s.slagMineBlastFxPool[3]!;
      slot3.active = true;
      slot3.x = 275;
      slot3.y = 435;
      slot3.radiusPx = 80;
      slot3.remainingMs = 220;
      slot3.lifeMs = 340;
      slot3.empowered = false;
      slot3.seed = 133;
      slot3.bright = true;
    };

    for (const [fLabel, fOn, fInt] of [
      ['Flash-ON', true, 1.0],
      ['Flash-OFF', false, 0],
    ] as const) {
      s.accessibility.flashEnabled = fOn;
      s.accessibility.flashIntensity = fInt;

      // WebGL recording check
      s.fxGfx = new MockWebGLGraphics(
        s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
      );
      const wgl = captureIsolatedWorldFxOps(s, seedMixedPool, clearPool);
      const wglStats = countDarkAfterBright(wgl.ops);
      expect(wgl.strokePathCalls, `slagMineBlastFxPool WebGL ${fLabel}: 0 strokePath`).toBe(0);
      expect(wgl.nanCount, `slagMineBlastFxPool WebGL ${fLabel}: 0 NaN`).toBe(0);
      // Slot 1 (empowered): 24 + 20 + 6*2 = 56 dark tris; Slot 3 (normal): 24 + 4*2 = 32 dark tris -> 88 dark tris
      expect(wglStats.darkCount, `slagMineBlastFxPool WebGL ${fLabel}: exact 88 dark tris`).toBe(88);
      // Pass 2: Slot 0 (24) + Slot 1 (56) + Slot 2 (24) + Slot 3 (32) = 136 bright tris
      expect(wglStats.brightCount, `slagMineBlastFxPool WebGL ${fLabel}: exact 136 bright tris`).toBe(136);
      expect(
        wglStats.darkAfterBright,
        `slagMineBlastFxPool WebGL ${fLabel}: strict pool-level 2-Pass darkAfterBright === 0`,
      ).toBe(0);

      // Canvas2D recording check (highway-clipped near edge -> clipped quads + unclipped rings)
      s.fxGfx = makeCanvas2D(s);
      const c2d = captureIsolatedWorldFxOps(s, seedMixedPool, clearPool);
      const c2dStats = countDarkAfterBright(c2d.ops);
      expect(c2d.nanCount, `slagMineBlastFxPool Canvas2D ${fLabel}: 0 NaN`).toBe(0);
      expect(c2dStats.darkCount, `slagMineBlastFxPool Canvas2D ${fLabel}: dark ops > 0`).toBeGreaterThan(0);
      expect(c2dStats.brightCount, `slagMineBlastFxPool Canvas2D ${fLabel}: bright ops > 0`).toBeGreaterThan(0);
      expect(
        c2dStats.darkAfterBright,
        `slagMineBlastFxPool Canvas2D ${fLabel}: strict pool-level 2-Pass darkAfterBright === 0`,
      ).toBe(0);
    }

    // FastWebGLGraphicsBatch verification: 0 SEG_LEGACY & 0 strokePath
    const { gfx: fastFx } = makeInstalledFastBatchGraphics();
    s.fxGfx = fastFx;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1.0;
    seedMixedPool();
    s.renderWorld(1);
    const batchStats = getFastWebGLGraphicsBatchStats(fastFx);
    expect(batchStats).not.toBeNull();
    expect(batchStats!.hasFastSeg).toBe(true);
    expect(batchStats!.hasLegacySeg).toBe(false);
    expect(fastFx.strokePathCalls).toBe(0);
  });

  it('drawBarrageBolts enforces pool-level strict 2-Pass across 4 concurrent bolts (WebGL 0 SEG_LEGACY + Canvas2D)', () => {
    const { s } = mountCleanScene();
    for (let i = 0; i < 4; i += 1) {
      const slot = s.barrageBoltPool[i]!;
      slot.active = true;
      slot.bossId = 1001;
      slot.sx = 210 + i * 40;
      slot.sy = 180;
      slot.tx = 230 + i * 30;
      slot.ty = 520;
      slot.elapsedMs = 70 + i * 20;
      slot.lifeMs = 280;
    }

    for (const [fLabel, fOn, fInt] of [
      ['Flash-ON', true, 1.0],
      ['Flash-OFF', false, 0],
    ] as const) {
      const wglGfx = new MockWebGLGraphics(
        s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
      );
      expect(s.drawBarrageBolts(wglGfx, fOn, fInt)).toBe(true);
      const wglStats = countDarkAfterBright(wglGfx.ops);
      expect(wglGfx.strokePathCalls, `drawBarrageBolts WebGL ${fLabel}: 0 strokePath`).toBe(0);
      expect(wglGfx.nanCount, `drawBarrageBolts WebGL ${fLabel}: 0 NaN`).toBe(0);
      expect(wglStats.darkCount).toBeGreaterThan(20);
      expect(wglStats.brightCount).toBeGreaterThan(20);
      expect(
        wglStats.darkAfterBright,
        `drawBarrageBolts WebGL ${fLabel}: strict pool-level 2-Pass darkAfterBright === 0`,
      ).toBe(0);

      const c2dGfx = makeCanvas2D(s);
      expect(s.drawBarrageBolts(c2dGfx, fOn, fInt)).toBe(true);
      const c2dStats = countDarkAfterBright(c2dGfx.ops);
      expect(c2dGfx.strokePathCalls, `drawBarrageBolts Canvas2D ${fLabel}: 0 strokePath`).toBe(0);
      expect(c2dStats.darkCount).toBeGreaterThan(4);
      expect(c2dStats.brightCount).toBeGreaterThan(4);
      expect(
        c2dStats.darkAfterBright,
        `drawBarrageBolts Canvas2D ${fLabel}: strict pool-level 2-Pass darkAfterBright === 0`,
      ).toBe(0);
    }

    const { gfx: fastFx } = makeInstalledFastBatchGraphics();
    expect(s.drawBarrageBolts(fastFx, true, 1.0)).toBe(true);
    const stats = getFastWebGLGraphicsBatchStats(fastFx);
    expect(stats).not.toBeNull();
    expect(stats!.hasFastSeg).toBe(true);
    expect(stats!.hasLegacySeg).toBe(false);
    expect(fastFx.strokePathCalls).toBe(0);
  });

  it('drawBossFlankCues enforces pool-level strict 2-Pass across mixed throttled-first & multi-bright cues (WebGL 0 SEG_LEGACY + Canvas2D)', () => {
    const { s } = mountCleanScene();
    const configs: ReadonlyArray<{ readonly bright: boolean; readonly cueKind: 0 | 1 | 2 | 3; readonly tx: number }> = [
      { bright: false, cueKind: 0, tx: 160 },
      { bright: true, cueKind: 1, tx: 220 },
      { bright: false, cueKind: 2, tx: 320 },
      { bright: true, cueKind: 3, tx: 380 },
    ];
    for (let i = 0; i < configs.length; i += 1) {
      const cfg = configs[i]!;
      const slot = s.bossFlankCuePool[i]!;
      slot.active = true;
      slot.bossId = 2001;
      slot.sx = 270;
      slot.sy = 240;
      slot.cx = (270 + cfg.tx) * 0.5;
      slot.cy = 210;
      slot.tx = cfg.tx;
      slot.ty = 420;
      slot.targetRadius = 16;
      slot.isWarder = cfg.cueKind === 0;
      slot.cueKind = cfg.cueKind;
      slot.bright = cfg.bright;
      slot.elapsedMs = 110;
      slot.lifeMs = 420;
    }

    for (const [fLabel, fOn, fInt] of [
      ['Flash-ON', true, 1.0],
      ['Flash-OFF', false, 0],
    ] as const) {
      const wglGfx = new MockWebGLGraphics(
        s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
      );
      expect(s.drawBossFlankCues(wglGfx, fOn, fInt)).toBe(true);
      const wglStats = countDarkAfterBright(wglGfx.ops);
      expect(wglGfx.strokePathCalls, `drawBossFlankCues WebGL ${fLabel}: 0 strokePath`).toBe(0);
      expect(wglGfx.nanCount, `drawBossFlankCues WebGL ${fLabel}: 0 NaN`).toBe(0);
      expect(wglStats.darkCount).toBeGreaterThan(40);
      expect(wglStats.brightCount).toBeGreaterThan(80);
      expect(
        wglStats.darkAfterBright,
        `drawBossFlankCues WebGL ${fLabel}: strict pool-level 2-Pass darkAfterBright === 0`,
      ).toBe(0);

      const c2dGfx = makeCanvas2D(s);
      expect(s.drawBossFlankCues(c2dGfx, fOn, fInt)).toBe(true);
      const c2dStats = countDarkAfterBright(c2dGfx.ops);
      expect(c2dStats.darkCount).toBeGreaterThan(4);
      expect(c2dStats.brightCount).toBeGreaterThan(4);
      expect(
        c2dStats.darkAfterBright,
        `drawBossFlankCues Canvas2D ${fLabel}: strict pool-level 2-Pass darkAfterBright === 0`,
      ).toBe(0);
    }

    const { gfx: fastFx } = makeInstalledFastBatchGraphics();
    expect(s.drawBossFlankCues(fastFx, true, 1.0)).toBe(true);
    const stats = getFastWebGLGraphicsBatchStats(fastFx);
    expect(stats).not.toBeNull();
    expect(stats!.hasFastSeg).toBe(true);
    expect(stats!.hasLegacySeg).toBe(false);
    expect(fastFx.strokePathCalls).toBe(0);
  });
});

describe('[R106 Item 3 · R104-P2-1] blastBands pool-level strict 3-Pass (trails -> dark backings -> bright foregrounds) & 0%->1% continuity', () => {
  it('blastBands enforces strict 3-Pass (maxOrder(trails) < minOrder(0x0d1015) <= maxOrder(0x0d1015) < minOrder(foregrounds), 0 SEG_LEGACY, 0 strokePath) for single bright band, mixed 3-slot, AND crossing-wake overlap (WebGL + Canvas2D)', () => {
    const { s } = mountCleanScene();

    const clearBands = (): void => {
      for (let i = 0; i < s.blastBands.length; i += 1) {
        s.blastBands[i]!.active = false;
      }
    };

    const seedSingleBrightBand = (): void => {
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

    const seedMultiMixedBands = (): void => {
      clearBands();
      // Slot 0: throttled (!bright) BEFORE bright slots
      const b0 = s.blastBands[0]!;
      b0.active = true;
      b0.leftX = ROAD_LEFT;
      b0.rightX = ROAD_RIGHT;
      b0.startY = DEFENSE_LINE_Y;
      b0.endY = 480;
      b0.elapsedMs = 90;
      b0.lifeMs = 340;
      b0.bright = false;

      // Slot 1: bright upward thermal band (frontY ≈ 383.35)
      const b1 = s.blastBands[1]!;
      b1.active = true;
      b1.leftX = ROAD_LEFT;
      b1.rightX = ROAD_RIGHT;
      b1.startY = DEFENSE_LINE_Y;
      b1.endY = 320;
      b1.elapsedMs = 110;
      b1.lifeMs = 340;
      b1.bright = true;

      // Slot 2: bright downward thermal band whose curtain/wake directly crosses Slot 1's frontY ≈ 383.35 (frontY ≈ 405)
      const b2 = s.blastBands[2]!;
      b2.active = true;
      b2.leftX = ROAD_LEFT;
      b2.rightX = ROAD_RIGHT;
      b2.startY = TOP_ENGAGE_Y + 40;
      b2.endY = 420;
      b2.elapsedMs = 140;
      b2.lifeMs = 340;
      b2.bright = true;
    };

    const classifyBlastBandPasses = (ops: readonly RecordedOp[]) => {
      const trailOrders: number[] = [];
      const darkOrders: number[] = [];
      const fgOrders: number[] = [];
      for (const op of ops) {
        if (op.color === 0xff5a1f || op.color === 0xf97316) {
          trailOrders.push(op.order);
        } else if (op.color === 0x0d1015) {
          darkOrders.push(op.order);
        } else {
          fgOrders.push(op.order);
        }
      }
      return { trailOrders, darkOrders, fgOrders };
    };

    for (const [caseLabel, seedFn, expectedDarkRects, expectedTrailRects] of [
      ['single-bright', seedSingleBrightBand, 3, 2],
      ['multi-mixed-crossing-wake', seedMultiMixedBands, 6, 4],
    ] as const) {
      for (const [fLabel, fOn, fInt] of [
        ['Flash-ON 100%', true, 1.0],
        ['Flash-1%', true, 0.01],
        ['Flash-OFF 0%', false, 0],
      ] as const) {
        s.accessibility.flashEnabled = fOn;
        s.accessibility.flashIntensity = fInt;

        // WebGL
        s.fxGfx = new MockWebGLGraphics(
          s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
        );
        const wgl = captureIsolatedWorldFxOps(s, seedFn, clearBands);
        const wglPass = classifyBlastBandPasses(wgl.ops);
        expect(wgl.strokePathCalls, `blastBands ${caseLabel} WebGL ${fLabel}: 0 strokePath`).toBe(0);
        expect(wgl.nanCount, `blastBands ${caseLabel} WebGL ${fLabel}: 0 NaN`).toBe(0);
        expect(wglPass.trailOrders.length, `blastBands ${caseLabel} WebGL ${fLabel}: trail rects`).toBe(
          expectedTrailRects,
        );
        expect(wglPass.darkOrders.length, `blastBands ${caseLabel} WebGL ${fLabel}: dark backing rects`).toBe(
          expectedDarkRects,
        );
        expect(wglPass.fgOrders.length, `blastBands ${caseLabel} WebGL ${fLabel}: bright foreground rects`).toBeGreaterThanOrEqual(
          expectedDarkRects,
        );
        expect(
          Math.max(...wglPass.trailOrders),
          `blastBands ${caseLabel} WebGL ${fLabel}: Pass-0 trails strictly BEFORE Pass-1 dark backings`,
        ).toBeLessThan(Math.min(...wglPass.darkOrders));
        expect(
          Math.max(...wglPass.darkOrders),
          `blastBands ${caseLabel} WebGL ${fLabel}: Pass-1 dark backings strictly BEFORE Pass-2 bright foregrounds`,
        ).toBeLessThan(Math.min(...wglPass.fgOrders));

        // Canvas2D
        s.fxGfx = makeCanvas2D(s);
        const c2d = captureIsolatedWorldFxOps(s, seedFn, clearBands);
        const c2dPass = classifyBlastBandPasses(c2d.ops);
        expect(c2d.nanCount, `blastBands ${caseLabel} Canvas2D ${fLabel}: 0 NaN`).toBe(0);
        expect(c2dPass.trailOrders.length, `blastBands ${caseLabel} Canvas2D ${fLabel}: trail rects`).toBe(
          expectedTrailRects,
        );
        expect(c2dPass.darkOrders.length, `blastBands ${caseLabel} Canvas2D ${fLabel}: dark backing rects`).toBe(
          expectedDarkRects,
        );
        expect(
          Math.max(...c2dPass.trailOrders),
          `blastBands ${caseLabel} Canvas2D ${fLabel}: Pass-0 trails strictly BEFORE Pass-1 dark backings`,
        ).toBeLessThan(Math.min(...c2dPass.darkOrders));
        expect(
          Math.max(...c2dPass.darkOrders),
          `blastBands ${caseLabel} Canvas2D ${fLabel}: Pass-1 dark backings strictly BEFORE Pass-2 bright foregrounds`,
        ).toBeLessThan(Math.min(...c2dPass.fgOrders));
      }
    }

    // FastWebGLGraphicsBatch verification: 0 SEG_LEGACY & 0 strokePath
    const { gfx: fastFx } = makeInstalledFastBatchGraphics();
    s.fxGfx = fastFx;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1.0;
    seedMultiMixedBands();
    s.renderWorld(1);
    const batchStats = getFastWebGLGraphicsBatchStats(fastFx);
    expect(batchStats).not.toBeNull();
    expect(batchStats!.hasFastSeg).toBe(true);
    expect(batchStats!.hasLegacySeg).toBe(false);
    expect(fastFx.strokePathCalls).toBe(0);
  });

  it('preserves smooth 0%->1%->100% expansion and non-finite worldFlashIntensity fail-closed parity in blastBands', () => {
    const { s } = mountCleanScene();

    const clearBands = (): void => {
      for (let i = 0; i < s.blastBands.length; i += 1) {
        s.blastBands[i]!.active = false;
      }
    };
    const seedBand = (): void => {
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

    const readWallBackH = (fi: number, enabled: boolean): { readonly wallBackH: number; readonly ops: readonly RecordedOp[] } => {
      s.accessibility.flashEnabled = enabled;
      s.accessibility.flashIntensity = fi;
      s.fxGfx = new MockWebGLGraphics(
        s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
      );
      const res = captureIsolatedWorldFxOps(s, seedBand, clearBands);
      expect(res.nanCount).toBe(0);
      const wallBack = res.ops.find(
        (op) => op.color === 0x0d1015 && op.maxX - op.minX === ROAD_RIGHT - ROAD_LEFT,
      );
      expect(wallBack, `wallBack found for fi=${String(fi)}`).toBeDefined();
      return { wallBackH: wallBack!.maxY - wallBack!.minY, ops: res.ops };
    };

    const at0 = readWallBackH(0, false);
    const at1 = readWallBackH(0.01, true);
    const at50 = readWallBackH(0.5, true);
    const at100 = readWallBackH(1.0, true);

    expect(at0.wallBackH).toBeCloseTo(6.2, 5);
    expect(at1.wallBackH).toBeCloseTo(6.2 + 7.8 * 0.01, 5);
    expect(at1.wallBackH - at0.wallBackH).toBeLessThan(0.1);
    expect(at50.wallBackH).toBeCloseTo(6.2 + 7.8 * 0.5, 5);
    expect(at100.wallBackH).toBeCloseTo(14.0, 5);

    // Non-finite / negative flashIntensity fails closed to exact 0% Flash-OFF parity
    for (const badFi of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5] as const) {
      const badRes = readWallBackH(badFi, true);
      expect(badRes.wallBackH, `bad fi=${String(badFi)} matches 0% wallBackH`).toBeCloseTo(at0.wallBackH, 5);
      expect(badRes.ops.length, `bad fi=${String(badFi)} matches 0% op count`).toBe(at0.ops.length);
    }
  });
});
